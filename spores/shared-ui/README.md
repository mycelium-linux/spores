# fungos-shared-ui

Canonical web header component for Mycelium Spores. The same contract is
represented natively by `fungos.ui/header` in `fungos-sdk`.

Props:

```text
active: Desktop id from the host
desktops: authorized [{ id, name, kind }] from the host
account: host-visible account label
role: host-visible role label
home_url: existing Mycelium Home surface
```

The desktop switcher is a list of ordinary links. The host resolves and
authorizes `?desktop=` on the next request; the client cannot grant itself a
Desktop. The account menu links only to an existing surface and states the
read-only data relationship; it does not invent settings or sign-out.
