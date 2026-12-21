#!/bin/sh
# hydranos-acquire — the acquire IPC verbs for the Hydranos service Spore.
#
#   hydranos-acquire.sh acquire.add    MAGNET|TORRENT_URL|FILE.torrent [options]
#   hydranos-acquire.sh acquire.list   [options]
#   hydranos-acquire.sh acquire.commit INFO_HASH --vfs-root DIR [options]
#
# `add`, `list` and `commit` are accepted as aliases. Every verb prints one
# JSON object on stdout and exits non-zero with a JSON error on stderr, so a
# Spore, a director or a shell script can consume it without scraping prose.
#
# Authority: this is a host-side adapter, not guest code. It reads the
# Hydranos API key from the service config (or HYDRANOS_API_KEY) and never
# prints it. Magnet tracker parameters — passkeys included — are stripped
# from every record, dry-run and error this tool writes; only the info-hash,
# display name and tracker count are kept. Commit copies payload into the
# VFS and leaves the seeding copy untouched.
#
# The implementation is Python 3 (standard library only) embedded below,
# because JSON, multipart upload, hashing and path validation are exactly
# the things a shell one-liner gets wrong.
set -eu
command -v python3 >/dev/null 2>&1 || {
  printf '{"ok":false,"error":"python3 is required by hydranos-acquire"}\n' >&2
  exit 1
}
exec python3 - "$@" <<'PYEOF'
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

SPORE_ID = "dev.fungos.hydranos"
SPORE_VERSION = "0.1.0"
IMAGE = "ghcr.io/kheopsian/hydranos@sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc"
HASH_RE = re.compile(r"^[0-9a-f]{40}$")


def env(name, default):
    return os.environ.get(name) or default


def base_url():
    return env("HYDRANOS_URL", "http://127.0.0.1:8199").rstrip("/")


def state_dir():
    return env("HYDRANOS_STATE_DIR",
               os.path.join(env("XDG_STATE_HOME", os.path.expanduser("~/.local/state")),
                            "loam", "hydranos"))


def data_dir_default():
    return env("HYDRANOS_DATA_DIR",
               os.path.join(env("XDG_DATA_HOME", os.path.expanduser("~/.local/share")),
                            "fungos", "hydranos", "data"))


def config_path():
    return env("HYDRANOS_CONFIG",
               os.path.join(env("XDG_DATA_HOME", os.path.expanduser("~/.local/share")),
                            "fungos", "hydranos", "config", "default.toml"))


def api_key():
    key = os.environ.get("HYDRANOS_API_KEY")
    if key:
        return key
    try:
        with open(config_path(), "r", encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        return None
    match = re.search(r'api_key\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else None


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def fail(verb, message, code=1):
    print(json.dumps({"ok": False, "verb": verb, "error": message},
                     sort_keys=True), file=sys.stderr)
    raise SystemExit(code)


def emit(obj):
    print(json.dumps(obj, sort_keys=True))


class HttpResult:
    def __init__(self, status, body):
        self.status = status
        self.body = body

    def json(self):
        try:
            return json.loads(self.body) if self.body else {}
        except ValueError:
            return {"raw": self.body[:500]}


def http(verb, method, path, payload=None, multipart=None):
    url = base_url() + path
    headers = {}
    key = api_key()
    if key:
        headers["X-Api-Key"] = key
    data = None
    if multipart is not None:
        boundary = "hydranos-" + uuid.uuid4().hex
        chunks = []
        for name, value in multipart["fields"].items():
            if value is None:
                continue
            chunks.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n"
                           % (boundary, name, value)).encode())
        filename, blob = multipart["file"]
        chunks.append(("--%s\r\nContent-Disposition: form-data; name=\"torrents\"; "
                       "filename=\"%s\"\r\nContent-Type: application/x-bittorrent\r\n\r\n"
                       % (boundary, filename)).encode())
        chunks.append(blob)
        chunks.append(("\r\n--%s--\r\n" % boundary).encode())
        data = b"".join(chunks)
        headers["Content-Type"] = "multipart/form-data; boundary=" + boundary
    elif payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return HttpResult(response.status, response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as err:
        return HttpResult(err.code, err.read().decode("utf-8", "replace"))
    except (urllib.error.URLError, OSError) as err:
        fail(verb, "Hydranos API unreachable at %s (%s); is the service installed "
                   "and healthy? (hydranos-service.sh health)" % (base_url(), err))


def redact_magnet(magnet):
    """Keep xt + dn only. Tracker URLs can carry passkeys: count, never keep."""
    query = urllib.parse.urlparse(magnet).query
    params = urllib.parse.parse_qsl(query, keep_blank_values=True)
    kept = [(k, v) for k, v in params if k in ("xt", "dn")]
    trackers = sum(1 for k, _ in params if k == "tr")
    redacted = "magnet:?" + urllib.parse.urlencode(kept)
    return redacted, trackers


def magnet_info_hash(magnet):
    query = urllib.parse.urlparse(magnet).query
    for key, value in urllib.parse.parse_qsl(query):
        if key == "xt" and value.lower().startswith("urn:btih:"):
            candidate = value[len("urn:btih:"):].strip().lower()
            if HASH_RE.match(candidate):
                return candidate
            return None  # base32 v1 hash: valid magnet, hash resolved by Hydranos
    return None


def redact_url(url):
    parsed = urllib.parse.urlparse(url)
    return urllib.parse.urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", "", ""))


def record_intent(record):
    directory = os.path.join(state_dir(), "acquire")
    os.makedirs(directory, exist_ok=True)
    name = record.get("info_hash") or hashlib.sha256(
        record["source_redacted"].encode()).hexdigest()[:16]
    path = os.path.join(directory, name + ".json")
    tmp = path + ".tmp-%d" % os.getpid()
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(record, fh, indent=2, sort_keys=True)
        fh.write("\n")
    os.replace(tmp, path)
    return path


def load_intent(info_hash):
    path = os.path.join(state_dir(), "acquire", info_hash + ".json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def cmd_add(args):
    verb = "acquire.add"
    source = args.source
    info_hash = None
    if source.startswith("magnet:"):
        if "xt=urn:btih:" not in source:
            fail(verb, "magnet link has no xt=urn:btih: info-hash", 2)
        info_hash = magnet_info_hash(source)
        redacted, trackers = redact_magnet(source)
        source_kind = "magnet"
        payload = {"magnet_uri": source, "category": args.category,
                   "save_path": args.save_path, "mode": args.mode}
        if args.tag:
            payload["tags"] = args.tag
        if args.stopped:
            payload["stopped"] = True
        request_desc = {"method": "POST", "path": "/api/torrents",
                        "body": dict(payload, magnet_uri=redacted)}
        multipart = None
    elif source.startswith("https://") or source.startswith("http://"):
        redacted, trackers = redact_url(source), 0
        source_kind = "torrent_url"
        payload = {"torrent_url": source, "category": args.category,
                   "save_path": args.save_path, "mode": args.mode}
        if args.tag:
            payload["tags"] = args.tag
        if args.stopped:
            payload["stopped"] = True
        request_desc = {"method": "POST", "path": "/api/torrents",
                        "body": dict(payload, torrent_url=redacted)}
        multipart = None
    elif os.path.isfile(source):
        with open(source, "rb") as fh:
            blob = fh.read()
        redacted = os.path.basename(source)
        trackers = 0
        source_kind = "torrent_file"
        payload = None
        multipart = {"fields": {"category": args.category, "save_path": args.save_path,
                                "mode": args.mode,
                                "tags": ",".join(args.tag) if args.tag else None,
                                "stopped": "true" if args.stopped else None},
                     "file": (os.path.basename(source), blob)}
        request_desc = {"method": "POST", "path": "/api/torrents/upload",
                        "file": redacted, "sha256": hashlib.sha256(blob).hexdigest(),
                        "fields": {k: v for k, v in multipart["fields"].items() if v}}
    else:
        fail(verb, "source must be a magnet link, an http(s) .torrent URL, or a "
                   ".torrent file on this host", 2)

    if args.dry_run:
        emit({"ok": True, "verb": verb, "dry_run": True, "info_hash": info_hash,
              "source_kind": source_kind, "source_redacted": redacted,
              "tracker_count": trackers, "request": request_desc})
        return

    if multipart is not None:
        result = http(verb, "POST", "/api/torrents/upload", multipart=multipart)
    else:
        result = http(verb, "POST", "/api/torrents", payload=payload)
    body = result.json()
    if result.status == 409:
        status = "present"  # idempotent IPC: already acquired is not an error
    elif 200 <= result.status < 300:
        status = body.get("status") or "added"
    else:
        fail(verb, "Hydranos refused the add (HTTP %d): %s"
             % (result.status, body.get("error") or result.body[:300]))
    info_hash = (body.get("info_hash") or info_hash or "").lower() or None
    record = {
        "schema": "fungos.hydranos.acquire-intent/1",
        "verb": verb,
        "info_hash": info_hash,
        "source_kind": source_kind,
        "source_redacted": redacted,
        "tracker_count": trackers,
        "category": args.category,
        "mode": args.mode,
        "save_path": args.save_path,
        "tags": args.tag,
        "requested_by": args.requested_by,
        "image": IMAGE,
        "recorded_at": now_iso(),
    }
    intent_path = record_intent(record)
    emit({"ok": True, "verb": verb, "info_hash": info_hash, "status": status,
          "category": args.category, "mode": args.mode,
          "intent_record": intent_path, "result": body})


def cmd_list(args):
    verb = "acquire.list"
    params = {"limit": str(args.limit), "offset": str(args.offset)}
    if args.category:
        params["category"] = args.category
    if args.state:
        params["state"] = args.state
    if args.search:
        params["search"] = args.search
    path = "/api/%s/page?%s" % (args.mode, urllib.parse.urlencode(params))
    if args.dry_run:
        emit({"ok": True, "verb": verb, "dry_run": True,
              "request": {"method": "GET", "path": path}})
        return
    result = http(verb, "GET", path)
    body = result.json()
    if not 200 <= result.status < 300:
        fail(verb, "Hydranos list failed (HTTP %d): %s"
             % (result.status, body.get("error") or result.body[:300]))
    rows = []
    for row in body.get("rows") or []:
        rows.append({
            "info_hash": (row.get("info_hash") or row.get("hash") or "").lower() or None,
            "name": row.get("name"),
            "state": row.get("state"),
            "progress": row.get("progress"),
            "category": row.get("category"),
            "save_path": row.get("save_path"),
            "content_path": row.get("content_path"),
            "size": row.get("size") or row.get("total_size"),
            "added_time": row.get("added_time"),
            "agent": row.get("agent"),
        })
    emit({"ok": True, "verb": verb, "mode": args.mode,
          "total": body.get("total"), "filtered": body.get("filtered"),
          "offset": body.get("offset"), "limit": body.get("limit"),
          "rows": rows})


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def safe_relpath(verb, rel):
    if not rel or os.path.isabs(rel):
        fail(verb, "refusing unsafe payload path: %r" % rel)
    parts = rel.replace("\\", "/").split("/")
    if any(part in ("", ".", "..") for part in parts):
        fail(verb, "refusing unsafe payload path: %r" % rel)
    return os.path.join(*parts)


def cmd_commit(args):
    verb = "acquire.commit"
    info_hash = args.info_hash.lower()
    if not HASH_RE.match(info_hash):
        fail(verb, "info-hash must be 40 hex characters", 2)
    vfs_root = args.vfs_root or os.environ.get("HYDRANOS_VFS_ROOT")
    if not vfs_root:
        fail(verb, "--vfs-root DIR is required (or HYDRANOS_VFS_ROOT): commit "
                   "never guesses where the VFS lives", 2)
    data_dir = os.path.abspath(args.data_dir or data_dir_default())
    dest = os.path.join(os.path.abspath(vfs_root), "hydranos", info_hash)
    provenance_path = os.path.join(dest, "provenance.json")

    if os.path.isfile(provenance_path):
        with open(provenance_path, "r", encoding="utf-8") as fh:
            existing = json.load(fh)
        if existing.get("info_hash") != info_hash:
            fail(verb, "destination %s holds provenance for a different torrent" % dest)
        emit({"ok": True, "verb": verb, "info_hash": info_hash,
              "status": "already-committed", "destination": dest,
              "provenance": provenance_path,
              "files": len(existing.get("files") or []),
              "bytes": sum(f.get("size") or 0 for f in existing.get("files") or [])})
        return
    if os.path.exists(dest):
        fail(verb, "destination %s exists without provenance.json; refusing to "
                   "overwrite or merge into it" % dest)

    name = args.name
    category = args.category
    api_files = None
    content_path = args.content_path
    if not args.offline:
        files_result = http(verb, "GET", "/api/torrents/%s/files" % info_hash)
        files_body = files_result.json()
        if files_result.status == 404:
            fail(verb, "torrent %s not found in Hydranos" % info_hash)
        if not 200 <= files_result.status < 300:
            fail(verb, "Hydranos file list failed (HTTP %d): %s"
                 % (files_result.status, files_body.get("error") or files_result.body[:300]))
        api_files = files_body.get("files") or []
        complete = files_body.get("complete")
        if complete is None:
            complete = bool(api_files) and all(
                (f.get("progress") == 1) or
                (f.get("size") is not None and f.get("done") == f.get("size"))
                for f in api_files)
        if not complete:
            fail(verb, "torrent %s is not complete; commit refuses partial payload "
                       "(check acquire.list)" % info_hash)
        for mode in ("hoard", "race"):
            detail = http(verb, "GET", "/api/%s/torrents/%s" % (mode, info_hash))
            if 200 <= detail.status < 300:
                row = detail.json()
                name = name or row.get("name")
                category = category or row.get("category")
                content_path = content_path or row.get("content_path")
                break

    # Resolve the payload root on this host. Container paths (/data/...) map
    # onto the host data directory; anything else must already be under it,
    # unless the operator named --content-path explicitly.
    if content_path and (content_path == "/data" or content_path.startswith("/data/")):
        content_path = os.path.join(data_dir, content_path[len("/data/"):])
    if not content_path:
        if name and os.path.exists(os.path.join(data_dir, name)):
            content_path = os.path.join(data_dir, name)
        else:
            fail(verb, "cannot locate payload under %s; pass --content-path with "
                       "the completed file or directory on this host" % data_dir)
    content_path = os.path.abspath(content_path)
    if not args.content_path and os.path.commonpath([content_path, data_dir]) != data_dir:
        fail(verb, "payload path %s is outside the data directory %s; pass "
                   "--content-path explicitly if that is intended"
             % (content_path, data_dir))
    if not os.path.exists(content_path):
        fail(verb, "payload path does not exist: %s" % content_path)
    if os.path.islink(content_path):
        fail(verb, "payload path is a symlink; refusing to follow it: %s" % content_path)
    name = name or os.path.basename(content_path)

    # Build the file list: (relative path in payload/, absolute source, size).
    entries = []
    if api_files:
        for entry in api_files:
            rel = entry.get("path") or ""
            folder = entry.get("folder")
            if folder:
                rel = folder.rstrip("/") + "/" + rel
            # API paths are relative to the save path; the content root may
            # already be the torrent folder, so strip a leading name segment
            # when the unstripped path does not exist under it.
            candidates = [rel]
            if name and rel.startswith(name + "/"):
                candidates.append(rel[len(name) + 1:])
            source = None
            chosen = None
            for candidate in candidates:
                probe = os.path.join(content_path, safe_relpath(verb, candidate))
                if os.path.isfile(probe):
                    source, chosen = probe, candidate
                    break
            if source is None and os.path.isfile(content_path) and len(api_files) == 1:
                source, chosen = content_path, os.path.basename(rel)
            if source is None:
                fail(verb, "payload file from Hydranos not found on disk: %s "
                           "(looked under %s)" % (rel, content_path))
            entries.append((chosen, source, entry.get("size")))
    elif os.path.isfile(content_path):
        entries.append((os.path.basename(content_path), content_path, None))
    else:
        for root, dirs, files in os.walk(content_path):
            dirs.sort()
            for filename in sorted(files):
                source = os.path.join(root, filename)
                if os.path.islink(source):
                    fail(verb, "payload contains a symlink; refusing: %s" % source)
                entries.append((os.path.relpath(source, content_path), source, None))
    if not entries:
        fail(verb, "no payload files found under %s" % content_path)

    parent = os.path.dirname(dest)
    os.makedirs(parent, exist_ok=True)
    stage = os.path.join(parent, ".tmp-%s-%d" % (info_hash, os.getpid()))
    if os.path.exists(stage):
        shutil.rmtree(stage)
    payload_root = os.path.join(stage, "payload")
    os.makedirs(payload_root)
    committed_files = []
    total = 0
    try:
        for rel, source, expected_size in entries:
            if os.path.islink(source):
                fail(verb, "payload file is a symlink; refusing: %s" % source)
            size = os.path.getsize(source)
            if expected_size is not None and size != expected_size:
                fail(verb, "payload size mismatch for %s: Hydranos says %d, disk "
                           "says %d" % (rel, expected_size, size))
            target = os.path.join(payload_root, safe_relpath(verb, rel))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            if args.link == "hardlink":
                try:
                    os.link(source, target)
                except OSError:
                    shutil.copyfile(source, target)
            else:
                shutil.copyfile(source, target)
            committed_files.append({"path": rel.replace(os.sep, "/"), "size": size,
                                    "sha256": sha256_file(target)})
            total += size
        provenance = {
            "schema": "fungos.hydranos.acquire-commit/1",
            "spore": {"id": SPORE_ID, "version": SPORE_VERSION},
            "image": IMAGE,
            "info_hash": info_hash,
            "name": name,
            "category": category,
            "requested_by": args.requested_by,
            "committed_at": now_iso(),
            "api_checked": not args.offline,
            "complete": True,
            "link": args.link,
            "source": {"kind": "hydranos-data",
                       "content_basename": os.path.basename(content_path)},
            "intent": load_intent(info_hash),
            "files": sorted(committed_files, key=lambda f: f["path"]),
            "bytes": total,
        }
        with open(os.path.join(stage, "provenance.json"), "w", encoding="utf-8") as fh:
            json.dump(provenance, fh, indent=2, sort_keys=True)
            fh.write("\n")
        os.rename(stage, dest)
    except BaseException:
        if os.path.exists(stage):
            shutil.rmtree(stage, ignore_errors=True)
        raise
    emit({"ok": True, "verb": verb, "info_hash": info_hash, "status": "committed",
          "destination": dest, "provenance": provenance_path,
          "files": len(committed_files), "bytes": total})


def main(argv):
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__ or "usage: hydranos-acquire.sh acquire.add|acquire.list|acquire.commit ...")
        print("usage: hydranos-acquire.sh acquire.add MAGNET|URL|FILE [--category C] "
              "[--mode hoard|race] [--save-path /data] [--tag T]... [--stopped] "
              "[--requested-by WHO] [--dry-run]")
        print("       hydranos-acquire.sh acquire.list [--mode hoard|race] "
              "[--category C] [--state S] [--search Q] [--limit N] [--offset N] [--dry-run]")
        print("       hydranos-acquire.sh acquire.commit INFO_HASH --vfs-root DIR "
              "[--data-dir DIR] [--content-path PATH] [--name NAME] "
              "[--link copy|hardlink] [--requested-by WHO] [--offline]")
        return 0
    verb = argv[0]
    rest = argv[1:]
    aliases = {"add": "acquire.add", "list": "acquire.list", "commit": "acquire.commit"}
    verb = aliases.get(verb, verb)

    if verb == "acquire.add":
        parser = argparse.ArgumentParser(prog="hydranos-acquire.sh acquire.add")
        parser.add_argument("source")
        parser.add_argument("--category", default="acquire")
        parser.add_argument("--mode", choices=("hoard", "race"), default="hoard")
        parser.add_argument("--save-path", default="/data")
        parser.add_argument("--tag", action="append", default=[])
        parser.add_argument("--stopped", action="store_true")
        parser.add_argument("--requested-by", default=None)
        parser.add_argument("--dry-run", action="store_true",
                            default=bool(os.environ.get("HYDRANOS_DRY_RUN")))
        cmd_add(parser.parse_args(rest))
    elif verb == "acquire.list":
        parser = argparse.ArgumentParser(prog="hydranos-acquire.sh acquire.list")
        parser.add_argument("--mode", choices=("hoard", "race"), default="hoard")
        parser.add_argument("--category", default=None)
        parser.add_argument("--state", default=None)
        parser.add_argument("--search", default=None)
        parser.add_argument("--limit", type=int, default=100)
        parser.add_argument("--offset", type=int, default=0)
        parser.add_argument("--dry-run", action="store_true",
                            default=bool(os.environ.get("HYDRANOS_DRY_RUN")))
        cmd_list(parser.parse_args(rest))
    elif verb == "acquire.commit":
        parser = argparse.ArgumentParser(prog="hydranos-acquire.sh acquire.commit")
        parser.add_argument("info_hash")
        parser.add_argument("--vfs-root", default=None)
        parser.add_argument("--data-dir", default=None)
        parser.add_argument("--content-path", default=None)
        parser.add_argument("--name", default=None)
        parser.add_argument("--category", default=None)
        parser.add_argument("--link", choices=("copy", "hardlink"), default="copy")
        parser.add_argument("--requested-by", default=None)
        parser.add_argument("--offline", action="store_true",
                            help="skip the Hydranos completeness check; recorded "
                                 "as api_checked=false in provenance")
        cmd_commit(parser.parse_args(rest))
    else:
        fail(verb, "unknown verb %r; expected acquire.add, acquire.list or "
                   "acquire.commit" % verb, 2)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
PYEOF
