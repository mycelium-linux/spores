# Mush POSIX and fungOS Alpine readiness

Status: **bounded increment 1 implemented; not a login-shell change.**
Canonical source: `fungOS/spores/spores/mush` (Spore owns shell semantics).
Host: `soil`/`mush` (authority, VFS mount, deadlines, host-tool bridge).

## Decision

Mush is not made `/bin/sh` and is not made the default login shell in this
increment. BusyBox `ash` remains the rescue and fallback login shell until the
conformance gates below pass.

The VFS is an authorized home/workspace mount, not a raw CAS endpoint and not a
second host filesystem. Protected paths must fail closed when the mount or
identity is unavailable. Local fallback is allowed only for explicitly
non-protected paths, and must be reported, never silently used for protected
data.

## Increment 1: parser, expansion and quoting

Implemented in the Mush Spore tokenizer:

- empty quoted words are preserved (`''` is an argument, not nothing);
- single quotes suppress expansion for that segment only;
- double quotes allow expansion, while preserving POSIX backslash behavior:
  only `$`, `` ` ``, `"`, `\` and newline are special;
- unquoted backslash escapes the next character;
- mixed quoted/unquoted segments expand independently;
- existing `$VAR`, `${VAR}`, `$?`, positional and command/arithmetic expansion
  paths remain in the Spore;
- background jobs remain explicitly unsupported (`&` is rejected).

Evidence:

```text
cargo test (spores/mush) -> 2 passed

HOME=/home/avery X=expanded /bin/sh -c \
  'printf "<%s>\n" "" "a b" a\ b '\''$HOME'\'' "$HOME" \$HOME "a\qb" "$X"'\''$X'\'''
<>
<a b>
<a b>
<$HOME>
</home/avery>
<$HOME>
<a\qb>
<expanded$X>
```

Mush tokenizer/expand tests assert the same argument values.

## Remaining POSIX roadmap

1. **Pipelines and redirections**: conformance tests for `|`, `>`, `>>`, `<`,
   `2>`, `2>&1`, multi-stage pipelines, last-command status, and explicit
   refusal for unsupported operators.
2. **Exit status and chains**: `&&`, `||`, `;`, `!`, `$?`, pipeline status,
   `set -e`-free semantics first; no silent status loss at host bridge.
3. **Builtins**: `cd`, `export`, `unset`, `read`, `test`, `printf`, `set`,
   `shift`, `true`/`false`; type/error/status parity against `/bin/sh`.
4. **Scripts**: non-interactive script execution, shebang handling, arguments,
   positional parameters, nested source limits.
5. **Jobs and signals**: job table, `&`, `wait`, `kill`, SIGINT/SIGTERM and
   terminal process-group behavior; not enabled until the job model has a
   bounded VFS/authority story.
6. **Login/default**: only after the gates, an explicit opt-in switch; BusyBox
   ash remains rescue. No `/bin/sh` replacement in this roadmap.

Each gate records reference-shell output, unsupported cases, and the exact
Mush behavior. A passing parser test is not a login-shell acceptance.

## VFS mount and service ordering

Required order for an Alpine/fungOS session:

1. Mycelium identity/authority and VFS service are available.
2. `fungos-vfs-fuse` (or the existing native mount interface) mounts the
   authorized home/workspace for the session's principal.
3. `mush` starts with the mounted root; the VFS is the home/workspace.
4. Login scripts run only after mount health is confirmed.
5. If the mount fails or drops, protected paths fail closed; the session reports
   the outage and may fall back to BusyBox ash. It must not silently expose an
   unprotected host directory as the protected workspace.

The mount adapter is a view, not a second authority: paths, content IDs,
versions, leases, hydration and eviction remain `fungos-vfs` state. No raw CAS
path, object-store key, or unrestricted host filesystem is exposed to the shell.

UID/GID and principal context come from the signed principal/Desktop binding;
they are not inferred from a host username. One session has one effective
principal; copied data/revocation semantics remain the authority model, not a
shell-local ACL.

## Buildroot / S22 audit

No actual Buildroot tree was found in the inspected workspaces; only S22
guest-frame/Canvas documentation and `fungos` base/installer shell scripts.
Therefore no Buildroot S22 service-ordering or login integration was changed.
The S22 runtime/Canvas work remains owned by its existing worktree; this
increment does not touch it.

## Evidence and boundaries

- No production mount, `/bin/sh` change, login-shell change, service restart, or
  Alpine image deployment.
- BusyBox ash rescue preserved.
- No new filesystem, CAS exposure, or duplicate shell engine.
- VFS worker coordination is required before mount/service changes; the interface
  remains `fungos-vfs-fuse`/existing mount docs.
