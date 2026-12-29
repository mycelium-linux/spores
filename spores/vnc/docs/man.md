# VNC

Secure VNC to any of your Mycelium machines. Install this Spore on a node and
run the shipped node adapter; the node advertises a per-machine lease
(`kind=vnc`, capabilities `vnc.view`/`vnc.control`, `acl=owner-only`) and
Canvas lists it under Personal. Clicking a machine opens its desktop.

## Security model

- RFB (x11vnc on X11, wayvnc on Wayland) binds loopback only.
- The noVNC/websockify gateway binds only the node's Mycelium overlay
  address (`mycelium0`), never LAN, tailnet, or a public interface. Only
  enrolled fleet peers can route to it; that is the identity boundary.
- RFB additionally requires an ephemeral per-session password minted with
  `vnc-node.sh session` (rotates on every mint; no shared static secret,
  never embedded in a published URL).
- Sessions are audit-logged on the node
  (`~/.local/state/fungos-vnc/audit.log`).
- The Canvas surface is tier 3 (pixels) / tier 4 (control): owner audience
  only, absent from share/guest layouts, no glance variant leaks content.
- Preferred browser path is frontdoor/Palisade TLS in front of the gateway;
  direct overlay HTTP is fleet-internal only.

## Install and lifecycle

```sh
soil install --id dev.fungos.vnc --json
# adapter ships as an asset in the installed spore:
~/.local/share/fungos/spores/vnc/tools/vnc-node.sh install --display :0 --node-id <mycelium-node-id>
~/.local/share/fungos/spores/vnc/tools/vnc-node.sh session
~/.local/share/fungos/spores/vnc/tools/vnc-node.sh status
```

Units: `fungos-vnc-rfb`, `fungos-vnc-web`, `fungos-vnc-health` (loopback
`/healthz` RFB-banner probe for lease health), `fungos-vnc-lease`.

## Platforms

Linux X11 first; Wayland via wayvnc where the compositor supports it;
headless nodes use a virtual display (e.g. the Sunshine Xorg session).
macOS is scoped, not shipped: Screen Recording TCC and the built-in
Screen Sharing RFB server need a native adapter. Windows later.

## What it cannot do

The component holds no socket/process/secrets grants. The native backend is
the operator-installed adapter supervising system x11vnc/wayvnc/websockify,
the same identity+adapter shape as `dev.fungos.prometheus`. Fleet selection /
enrollment auto-install does not exist yet, so install is per node until the
selection substrate lands.
