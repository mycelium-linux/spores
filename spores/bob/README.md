# bob — elastic build worker (wrapper, not rebuild)

Wraps existing fpl-bob (`FuturePresentLabs/bob`): registry TTL
lease (`serve`/`register --every`), elastic boat provider
(`serve --scale --provider boat`), changeset artifact store,
existing bob spore/dashboard. VFS is source namespace via mush
materialize; artifact + receipt commit to VFS after remote
readback, then ack, then lease release. See
`../../bob-vfs-ttl-lease-reuse-map.md`.
