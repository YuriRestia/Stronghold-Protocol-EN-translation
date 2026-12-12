## 2026-12-12

### The release's art step can fill another folder on the art server

- `scripts/release.mjs` exports `artSync(o, runner, target)`: the art step (upload what the server lacks, replace the
  shared lists that differ, the gate, the clip bounds) for a target folder, owner, backup folder and git ref.
  `LIVE_ART` is the default, so a release does exactly what it did.
- `tools/setup.mjs` (its state file) and `tools/crop-board-atlas.mjs` (`tiles.json`) now write a new file and rename it
  over the old one instead of writing into it, as the other art writers already did.
- Before: the art step always wrote live's folder, and those two files were rewritten in place.

Kind: internal

Server cost: none (deploy tooling and setup scripts; no game server, network or bot code)

Operator notes:

- Used by the private staging test server's deploy (stronghold-en-private `tools/staging.mjs`), which gives staging its
  own art folder, a hard-linked copy of live's. A file that is written into instead of replaced would change live's
  copy too: GNU tar's default extraction (no `--overwrite`) replaces, and so do fetch-assets, the downloader, the fonts
  and the clip bounds.
