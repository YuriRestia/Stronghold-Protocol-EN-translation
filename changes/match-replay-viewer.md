## 2026-12-18

### Interactive 3D Match Replay Theater (Browser Web Worker)

- Extracted browser-safe `MatchCore` into `server/match/MatchCore.js` with injected Node/env hooks in `server/match/Match.js` (`node:*` / `llmGate.js` / `botStrategies.js` remain strictly server-side), plus an opt-in no-op-by-default `onBotTrace` / `recordBotTrace` metadata channel for bot thought bubbles [src: server/match/MatchCore.js:116-128,434-445].
- Added `server/match/replayMatchEnv.js` (`listReplayBots`, `createReplayWorkerEnv`, `runBrowserMatch`) to simulate seeded 1-to-4-seat bot matches client-side with `VirtualScheduler`, capturing standard `.json.gz`-compatible records alongside per-action prep snapshots and optional bot trace notes [src: server/match/replayMatchEnv.js:17-268].
- Exposed `replayModuleFiles()` in `server/http/botModules.js` (using the same safe-walk whitelist excluding `Match.js`, `llmGate.js`, `botStrategies.js`, and `host/`), wired `/match/` + `SIM_WORKER_CSP` for `/js/replay/replayWorker.js` in `server/http/static.js`, and included `replay.html` in `siteCsp` (`server/http/csp.js`) [src: server/http/botModules.js:60-63; server/http/static.js:187-190,331-334,540-549; server/http/csp.js:34].
- Shared `createRewindTape` between Sandbox and Match Replay (`public/js/replay/rewindTape.js` + `public/dev/sandbox-rewind.js`), and built pure-browser `.json.gz` unpacking/exporting + two-mode step reconstruction (`public/js/replay/recordModel.js`), Worker/Battle rewind orchestration (`public/js/replay/replayHost.js`), and the interactive 3D spectator HUD (`public/replay.html`, `public/js/replay/replayApp.js`, `public/js/replay/replay.css`).

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) during normal gameplay; static page load only on opt-in `/replay.html` [src: server/http/static.js:331] | 0.05 / 0 MB/s (0.002 / 0 GB/day) static ESM/asset fetch on manual `/replay.html` visit [src: server/http/botModules.js:60] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/replayMatchEnv.js:18 runs client-side in browser Worker] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/MatchCore.js:116 zero socket/room changes] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: public/js/replay/replayApp.js:1 standalone client route] | 15 / 0 MB/s estimated burst only if 300 clients open uncached static files at once [unverified] |
| Server CPU | 0 % of one core [src: public/js/replay/replayWorker.js:76 simulation and .json.gz decompression run in client browser] | 0 % of one core (static file serving only) [src: server/http/static.js:331] |
| Memory | 0 MB persistent per-match server state [src: server/http/static.js:188 stores static path map once] | 1 MB cached path table in static handler [unverified] |
| Disk | 0 MB/day [src: public/js/replay/recordModel.js:56 downloads client-side only] | 0 MB/day [src: public/js/replay/recordModel.js:56] |
| Bot budget | 0 ms/round on server [src: public/js/replay/replayWorker.js:76 runs locally in client Worker] | 0 ms/round on server [src: server/match/replayMatchEnv.js:90] |

- Cap: All match simulation and gzip compression/decompression run locally in the browser (`replayWorker.js` under `SIM_WORKER_CSP` with `connect-src 'none'`, capped by caller timeout/cancel; static `/match/` whitelist bounded strictly by `replayModuleFiles()` walk) [src: server/http/csp.js:12; server/http/botModules.js:60].
- Static bandwidth impact estimated from uncached initial page load; runtime server CPU, WS traffic, and disk writes are zero.
