# Journals

A portable reading room for executed Soil notebooks, delivered as a Spore.

![Journals library](docs/library.png)

- **Spore id:** `dev.fungos.journals`
- **Surface:** `journals` (`web`)
- **Anycast:** `journals.myc`
- **Store:** Spore Store listing with the Journal mark, description, manual and
  screenshots
- **Offline reader:** all notebooks and assets are declared package artifacts;
  no module, network grant, or host process is involved; a tiny Lua status view is included only as a Canvas launcher fallback

## Try it

```sh
loam install spores/journals --root ~/.local/share/fungos/spores --allow-unsigned-dev
loamd serve --root ~/.local/share/fungos/spores --web-listen 127.0.0.1:8799
curl -sS -D- -H 'Host: journals.myc' http://127.0.0.1:8799/
```

Once installed, Loam serves the surface and publishes the `journals` lease;
Mycelium derives the `journals.myc` name and route. No nginx map or host unit is
needed.

## Reading room

The shelf previews eleven executed journals from the Soil Journals workbench:
Start Here, Showcase, Signal Lab, Math Lab, Chaos Lab, Wave Lab, Mu Gallery,
Project Analytics, FPL Scrum, Engineering Provider Lab and Live Image. Open a
journal to read cells in place: markdown, code, typed tables, SVG and PNG plots,
JSON disclosure, stream/error output, and audio. The live JupyterLab link runs
the same journal against the kernels; cached outputs are a reading surface.

## Lifecycle

```sh
soil-spore check spores/journals --publish
soil-spore pack spores/journals -o /tmp/journals.spore
soil-spore verify /tmp/journals.spore
```

Store install / update / rollback / uninstall follow the standard Spore Store
lifecycle; the package owns only presentation and notebook data, so updates are
restart-class and remove cleanly. See [`docs/man.md`](docs/man.md) for the full
manual and store publication notes.

## License

MIT.
