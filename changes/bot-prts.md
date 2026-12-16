## 2026-12-16

### PRTS AI strategy and sharded benchmark tooling (`feature/bot-prts`)

- Adds the `prts` bot strategy (`server/match/botPrts.js` and pure-ESM helpers `botPrtsMacro.js`, `botPrtsItems.js`, `botPrtsPlacement.js`) registered in `BUILTIN_BOTS` / `BOT_STRATEGIES` (browser Worker safe via `botModuleFiles()`; `legacy` and `evobot` stay untouched, and `ROOM_BOTS` is unchanged pending CI benchmarks).
- Implements public-state co-op Band & Alliance deconfliction (`band_amedic` guarantee, teammate bond-strip & board checks), dynamic Shop-L6 leveling, immediate consumable cracking (`Piggy Bank` / `ID Tag` / `Simple Communicator` / `Paging Module`), `Damazti Isomorph` bridge pairing, curated `diyPicks`, Suzuran bottom-right / leak-responsive candidate layouts, core-bond-safe DIY fielding, and R15 Hidden Core item hunting.
- Extends `tools/botbench.mjs` (`HC unlock`, `HC win`, `boss layers`) and adds manual `.github/workflows/botbench-matrix.yml` for sharded CI benchmark sweeps.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day; no new WebSocket frames) [src: server/match/botPrts.js:1] | estimated: < 0.0001 MB/s (< 0.01 GB/day) from < 512 B `botStrategyState.prts` in `b.botTask` memo [src: server/match/botPrtsMacro.js:128] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: server/match/botPrts.js:1] | estimated: < 0.0004 MB/s [src: server/match/botPrtsMacro.js:128] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/botPrts.js:1] | estimated: < 0.03 MB/s (< 2.6 GB/day) across 300 active seats [src: server/match/botPrtsMacro.js:128] |
| Server CPU | 0 % added when running `legacy` default; when `prts` is selected, prep heuristics p50 238 ms/prep (12–18 % faster than `evobot` on `coop4:ABYSS` seed 10001) [unverified] | estimated: bounded by `botbench` R1–R14 prep p95 18516 ms in synchronous virtual bench [unverified] |
| Memory | 0 MB added (`ps.botStrategyState.prts` < 512 B per `prts` seat) [src: server/match/botPrtsMacro.js:128] | estimated: < 1 MB across 300 concurrent seats [src: server/match/botPrtsMacro.js:128] |
| Disk | 0 MB/day [src: server/match/botPrts.js:1 writes no files] | 0 MB/day |
| Bot budget | 2734 ms/round p50 in 1-seed `coop4:ABYSS` (`evobot` 3251 ms/round) [unverified] | 18516 ms/round p95 in 1-seed `coop4:ABYSS` (`evobot` 19015 ms/round) [unverified] |

- Cap: item buy and consumable loops are bounded (`guard < 6` / `guard < 12` / `guard < 30`) [src: server/match/botPrtsItems.js:230], candidate generation adds at most 2 layouts within existing `m.botRehearsal` bounds [src: server/match/botPrtsPlacement.js:76], and only seats explicitly selecting `prts` run its hooks (`legacy` and `ROOM_BOTS` defaults unchanged).
- Not measured with the dev traffic meter: adds no WebSocket message types, timers, or filesystem writes.
