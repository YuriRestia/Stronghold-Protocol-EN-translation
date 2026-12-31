## 2026-12-30

### Add SPA-CC leaderboard classifier, persistent store, read API, and backfill

- Add pure `shared/ccLeaderboard.js` classifier (3×4 player-count × rule-tier matrix with superset inclusion), entry extraction from match end and historical records, privacy filtering (`publicName` only), and deterministic ranking.
- Add `server/ccLeaderboard.js` persistent JSON store (survives `logs/records/` pruning), wire `lobby.onMatchEnd` + `GET /api/cc-leaderboard` (+ `?bucket=`, `ETag`/`304`) + `GET /api/cc-leaderboard/preview`, and add `tools/backfill-cc-leaderboard.mjs`.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0.0001 / 0 MB/s (0.008 / 0 GB/day) [unverified] | 0.002 / 0 MB/s [unverified] |
| Bandwidth out / in, per room (4 players) | 0.0004 / 0 MB/s [unverified] | 0.008 / 0 MB/s [unverified] |
| Bandwidth out / in, 300 players | 0.03 / 0 MB/s (2.4 / 0 GB/day) [unverified] | 0.6 / 0 MB/s [unverified] |
| Server CPU | 0.05 % of one core [unverified] | 0.5 % [unverified] |
| Memory | 1 MB [unverified] | 4 MB [unverified] |
| Disk | 0.05 MB/day [unverified] | 0.5 MB/day [unverified] |
| Bot budget | 0 ms/round [src: server/ccLeaderboard.js:1] | 0 ms/round |

- Cap: at most 100 entries per bucket across 12 buckets (1200 entries max, configurable 1–1000 via `SP_CC_LEADERBOARD_LIMIT`), ETag/304 caching on full snapshot, and atomic writes only on qualifying ABYSS victories [src: server/ccLeaderboard.js:24].
- Estimated from JSON snapshot size (~200 KB full, ~2 KB preview) and read-only HTTP caching; no WebSocket traffic added [unverified].
