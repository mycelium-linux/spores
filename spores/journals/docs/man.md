# Journals

Journals is a portable reading room for executed Soil notebooks. The package
carries curated `.ipynb` journals as plain JSON together with a small offline
reader. There is no module, no evaluator, and no ambient filesystem or socket
access: the Spore is a composition whose web surface renders the notebooks that
were verified and packed with it. A small Lua status view is declared only as a
default launcher fallback for hosts that open a Canvas surface.

## Lifecycle

Install from the Spore Store or directly from a checkout:

```sh
loam install spores/journals --root ~/.local/share/fungos/spores --allow-unsigned-dev
loamd serve --root ~/.local/share/fungos/spores --web-listen 127.0.0.1:8799
```

When the package is installed, `loamd` discovers its `journals` web surface,
serves it on the shared web listener, and publishes the `journals` anycast
lease. Mycelium derives the `journals.myc` name and route from that lease; no
nginx map, host unit, or hand-written per-app route is required.

Check the local listener and the published name:

```sh
curl -sS -D- -H 'Host: journals.myc' http://127.0.0.1:8799/
mycelium services --json
mycelium frontdoor status --json
curl -ksS https://journals.myc/
```

Updates replace the package tree and its notebooks atomically while keeping the
previous generation for rollback. Disabling or uninstalling removes the web
surface; the lease expires with its TTL, and `loamd` refreshes the listener and
catalog without a restart. Use the Store's updates/rollback/uninstall actions or
the standard `loam` lifecycle commands.

## Reading a journal

Open `https://journals.myc/` (or the host URL printed by the Store). The shelf
groups the notebooks by category; `/` focuses search and `Esc` clears it. Each
journal opens into a cell-by-cell view with code, markdown, tables, SVG and PNG
plots, JSON disclosure, stream/error output, and audio playback where present.
The reader is dark/light aware and works offline from the package bytes.

The `Run live` button is a link to the JupyterLab workbench where the
same journal can execute against the live kernels. Cached output in this Spore
is a reading surface, not an execution claim: `code_cells` and `outputs` in the
catalog are facts about the packed notebooks, not a kernel session.

## Package contract

- **Surface:** `journals` (`web`, entry `web/index.html`).
- **Anycast:** `journals` / kind `journals`, ALPN `soil/http/1`, TTL 240s.
- **Network / host grants:** none. Transport and host capabilities are denied;
  the reader only fetches its own packaged assets.
- **Artifacts:** the manifest declares the stylesheet, reader script, catalog,
  and every notebook JSON. `spore.lock` covers them, and the store listing's
  screenshot and icon references are content-addressed `ipfs://` CIDs.

## Store publication

```sh
soil-spore check spores/journals --publish
soil-store add --media ~/.local/share/fungos/media spores/journals/web/icon.svg
soil-store listing spores/journals --media ~/.local/share/fungos/media
soil-store publish --spores-root <shelf> --packages <packages> \
  --publisher mycelium:fungos/release --key <publisher-key> \
  --delegation <delegation.json> --operator-key <operator-key> \
  --operator-public <operator.pub.asc> --index <index.json> --write
```

The store listing requires a description, homepage, synopsis, manual, icon,
category, keywords, and at least two screenshots. Screenshots and the logo are
stored as raw CIDv1 blobs, never paths inside the package.

## Source and license

The notebooks are the executed Soil Journals workbench artifacts; the reader
is a dependency-free HTML/CSS/JS composition shipped with the Spore. License:
MIT.
