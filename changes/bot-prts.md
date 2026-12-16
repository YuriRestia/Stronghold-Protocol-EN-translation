## 2026-12-16

### PRTS AI strategy and sharded benchmark tooling (`feature/bot-prts`)

- Adds the native `prts` bot strategy (`server/match/botPrts.js` plus pure-ESM modules `botPrtsMacro.js`, `botPrtsEngine.js`, `botPrtsEconomy.js`, `botPrtsItems.js`, `botPrtsPlacement.js`) registered in `BUILTIN_BOTS` / `BOT_STRATEGIES` (browser Worker safe via `botModuleFiles()`; `legacy`, `evobot`, `rlbot`, `fish-diy`, and `legacy-layered` stay unchanged, and `ROOM_BOTS` is untouched pending CI benchmarks).
- Adds per-seat `diyPicksForSeat` hook support on `defineTactic` / `profileOf` (`server/match/botTactics.js`, `server/match/Match.js`) so co-op PRTS seats draft complementary 5★/6★ DIY carries cleanly without cross-seat overlap.
- Replaces legacy macro/economy/placement hooks with native public-state co-op Band & Alliance deconfliction (`band_amedic` guarantee plus `band_sarkazb` 45-LP anchor, `band_mlyss`, `band_amiya`, `band_damaztic` priority; stronger core `focus` lock & tier-2 layer scaling), `botPrtsEngine.js` natural-start Investor/Foresight/Marvel cycle bursts & positional multiplier helpers, runtime garrison `estLayersPerRound` / `estGoldPerRound` valuation with R13+ carry transition and boss-round DPS scaling, calibrated `refreshMergeEv` (`36/8/20` compound `coreGap` with pair/DIY bypasses), pre-emptive bench shedding, tightened `forceBuy`, reserve-aware item purchasing (`6–8g` floor), R9+ off-focus low-tier single liquidation (preserving stack/refresh engines), dynamic Shop-L5/L6 leveling, immediate consumable cracking, fixed `Damazti Isomorph` bridge scoring, multi-start + fast-climb squad optimization, strict-dominance positional rehearsal priority (`lisaCombined` / `pos` ahead of base combat up to `Math.min(m.botRehearsal, 8)`), and R14/R15 Hidden Core boss item hunting.
- Extends `tools/botbench.mjs` (`HC unlock`, `HC win`, `boss layers`) and updates `.github/workflows/botbench-matrix.yml` (`1-20` shards, tag or manual `workflow_dispatch`, `--rehearsal` input defaulting to `6`, true R14/R15 final-layer diagnostics).

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day; no new WebSocket frames) [src: server/match/botPrts.js:1] | estimated: < 0.0001 MB/s (< 0.01 GB/day) from < 512 B `botStrategyState.prts` in `b.botTask` memo [src: server/match/botPrtsMacro.js:146] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: server/match/botPrts.js:1] | estimated: < 0.0004 MB/s [src: server/match/botPrtsMacro.js:146] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/botPrts.js:1] | estimated: < 0.03 MB/s (< 2.6 GB/day) across 300 active seats [src: server/match/botPrtsMacro.js:146] |
| Server CPU | 0 % added when running `legacy` default [src: shared/botProfiles.js:1]; with `SP_BOT_EXECUTION=host`, prep runs in host browser Worker [src: server/match/botWorld.js:68]; local server-mode `coop4:ABYSS` seeds `10001–10003` (`--rehearsal 6 --jobs 1`): heuristics CPU `p50 203.9 ms` (`236.9 ms` wall) [unverified] | bounded by rehearsal-6 synchronous `coop4:ABYSS` seeds `10001–10003` (`p50 2750 ms/prep`, `p95 7907 ms/prep` CPU across 4-bot rehearsals; `p95 813 ms/round` CPU at `--rehearsal 0`) [unverified] |
| Memory | 0 MB added (`ps.botStrategyState.prts` < 512 B per `prts` seat) [src: server/match/botPrtsMacro.js:146] | estimated: < 1 MB across 300 concurrent seats [src: server/match/botPrtsMacro.js:146] |
| Disk | 0 MB/day [src: server/match/botPrts.js:1] | 0 MB/day |
| Bot budget | `236.9 ms` heuristics p50 / `3152.1 ms` prep p50 (`--rehearsal 6 --jobs 1`) across 3-seed `coop4:ABYSS` smoke [unverified] | `9433.5 ms` p95 wall (`--rehearsal 6 --jobs 1`) across 3-seed `coop4:ABYSS` smoke (`185.2 s` per-match prep CPU) [unverified] |

- Cap: economy buy/refresh loop is bounded (`guard < 85`, `maxRefreshes = 24`, `freeRefreshesTaken < 24`) [src: server/match/botPrtsEconomy.js:973], natural infinite burst loop is bounded (`maxActions = 160`, `dry < 28`, max 2 passes/prep) [src: server/match/botPrtsEngine.js:295], consumable/offer loops are bounded (`guard < 6` / `guard < 12`) [src: server/match/botPrtsItems.js:241], layout rehearsal caps at `Math.min(8, m.botRehearsal)` (`candidateLimit: budget, maxCandidates: 8`) [src: server/match/botPrtsPlacement.js:566-567], and only seats explicitly selecting `prts` run its hooks (`legacy` and `ROOM_BOTS` defaults unchanged).
- Not measured with the dev traffic meter: adds no WebSocket message types, timers, or filesystem writes.
