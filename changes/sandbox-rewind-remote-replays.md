## 2026-12-15

### Sandbox Instant Timeline Rewind & Remote Server Replay Pull

- Added `public/dev/sandbox-rewind.js` (`createRewindTape`, bounded 5,400-tick ring buffer of simulation snapshots, events, spawn metadata, spawn timestamps, and Battle Meter readings) and upgraded `view.seekSnapshot` (`public/js/render/app.js`, `public/js/render/spine.js`, `public/js/render/units.js`) for instant frame/time scrubbing with deterministic VFX/particle preroll, phase-locked reverse animation, and parked-view reuse so scrubbing/resuming never flashes diamonds or fades units out and in.
- Added shared 3D board hardware depth pre-pass and `ZTest LEqual` Spine plane testing scoped strictly to enemy preview pen figures (`inPen: true` in `public/js/render/app.js`, `public/js/render/board3d/scene.js`, `public/js/render/spinegpu.js`, `public/js/render/units.js`) so pen enemies occlude cleanly behind foreground pipes/vents without clipping bench operators or combat units against raised 3D props.
- Upgraded Operator Palette drag (`public/js/render/app.js` `startExternalDrag`, `public/dev/sandbox.js` `startPaletteDrag`, `public/dev/sandbox-panel.css`) from a DOM text pill to a live lifted Spine chibi drag matching bench drag snapping and tile highlights.
- Added `-10` / `-1` rewind buttons (`,` / `<` keyboard shortcuts), live drag scrubbing on the `#tl` timeline bar, seamless forward re-sync on `Resume`, and a `Scan Markers` button (`#tl-scan`) that deterministically pre-scans ally skill/summon timeline markers upfront.
- Added authenticated read-only `GET /admin/api/records` and `GET /admin/api/record` endpoints to `server/admin/index.js`, loopback-only `/dev/remote-servers` & `/dev/remote-records` (with automatic ZIP download fallback on servers without `/admin/api/records`) to `server/http/devReplay.js`, and a Local vs. Server (US / SGP / Staging) selector + inline Server Manager in the Replay tab.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:304 session cookie required; 0 match traffic] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:34 loopback dev-only] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:304 admin pull only, never per room] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:304] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:34 off in production; admin endpoints require SP_ADMIN_TOKENS] | 0.5 / 0.001 MB/s (0.1 / 0.001 GB/day) on admin host only during manual admin fetch [src: server/admin/index.js:75 RECORD_GET_MAX_BYTES = 32 MB] |
| Server CPU | 0 % of one core idle [src: server/admin/index.js:231 only on explicit admin request] | Brief < 5 % single-core burst peeking <= 100 headers (<= 4 MB each) during `/admin/api/records?peek=1` [src: server/admin/index.js:73-74] |
| Memory | 0 MB idle [src: server/admin/index.js:228 streams/frees per request] | 32 MB transient buffer for one `/admin/api/record` read [src: server/admin/index.js:75] |
| Disk | 0 MB/day on production server [src: server/admin/index.js:226 read-only]; dev localhost cache <= 100 MB [src: server/http/devReplay.js:27] | 0 MB/day on production server; dev `.cache/remote-records` pruned at 100 MB [src: server/http/devReplay.js:27] |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: `/admin/api/records` gated behind `sessionOf(req)` and `transportAllowed` (`HTTPS` or local IP) [src: server/admin/index.js:295,313], capped at `RECORDS_LIST_MAX = 100` entries and `RECORDS_PEEK_MAX_BYTES = 4 MB` per gunzip peek [src: server/admin/index.js:73-74]; `/admin/api/record` capped at `RECORD_GET_MAX_BYTES = 32 MB` [src: server/admin/index.js:75]; localhost dev proxy disabled when `NODE_ENV=production` or `SP_GEN` [src: server/http/devReplay.js:40] and bounded by `MAX_REMOTE_SERVERS = 10`, `MAX_REMOTE_ZIP_BYTES = 25 MB`, and `MAX_REMOTE_CACHE_BYTES = 100 MB` [src: server/http/devReplay.js:24-27].
- Bandwidth, CPU, and memory impact estimated from read-only admin-session gating and explicit payload/list caps.
