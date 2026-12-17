## 2026-12-16

### PRTS AI strategy and sharded benchmark tooling (`feature/bot-prts`)

- Adds the native `prts` bot strategy (`server/match/botPrts.js` plus pure-ESM modules `botPrtsMacro.js`, `botPrtsEngine.js`, `botPrtsEconomy.js`, `botPrtsItems.js`, `botPrtsPlacement.js`, `botPrtsNnue.js`) registered in `BUILTIN_BOTS` / `BOT_STRATEGIES` (browser Worker safe via `botModuleFiles()`; `legacy`, `evobot`, `rlbot`, `fish-diy`, and `legacy-layered` stay unchanged, and `ROOM_BOTS` is untouched pending CI benchmarks).
- Adds per-seat `diyPicksForSeat` hook support on `defineTactic` / `profileOf` (`server/match/botTactics.js`, `server/match/Match.js`) so co-op PRTS seats draft complementary 5★/6★ DIY carries cleanly without cross-seat overlap.
- Layers `prts` cleanly atop `evobot`'s proven high-merge economy (`SELL_SINGLES` + `PLAN_ITEMS`) on the clean standard shop pool (keeping per-seat `PRTS_DIY` / `PRTS_DIY_T5` rosters exported without default Shop-L5 dilution), unified high-ceiling co-op Band & SP_DRAFT deconfliction (`band_amedic` guarantee plus `band_sarkazb` 45-LP anchor, `band_amiya`, adaptive `band_sciurus` / `band_mlyss` Seat 3 scaling slot with `band_justin` / `band_damaztic` fallbacks, plus role-safe `optimizeLisaGainTrigger` post-rehearsal swap), `PRTS_ENGINE` (`ENGINE_BONUS: 18`, `TRADE_MIN: 2.2`, `MAX_REFRESHES: 28`, immediate consumable cracking, natural infinite cycle bursts with 999-cap bond rotation, `prtsInvestorTradeLoop` R4–R13 trades and pre/post-buy R14 near-1200 Hidden Core threshold pushes, priority `Damazti Isomorph` / T5+ `Doctor's Projection` pre-buys while keeping `legacy.takeOffers` synchronized, and dedicated R15 merge-or-gear preservation without random R15 chess roll waste), compact 70-feature NNUE value network + Bayes-shrunk empirical unit priors (`botPrtsNnue.js`, `< 0.05 ms/eval`) guiding boss projections/gear and R15 Hidden Core bench swaps plus native R15 leader-chain/body/strike `prtsHiddenCoreArrangeSteps` (up to 12 candidates) and zero-reserve R15 boss-armor-aware combat gear liquidation/hunt (`prtsBossItemHunt`).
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

- Cap: `PRTS_ENGINE` priority pre-buy runs at most 3 actions per pass (`guard < 3`) and `prtsInvestorTradeLoop` caps at `maxSteps = 6` (`guard < 30` in `prtsBossItemHunt`), natural infinite burst loop is bounded (`maxActions = 180`, `dry < 14`, max 2 passes/prep) [src: server/match/botPrtsEngine.js:295], consumable/offer loops are bounded (`guard < 6` / `guard < 12`) [src: server/match/botPrtsItems.js:239], R15 Hidden Core rehearsal caps at `Math.min(12, Math.max(m.botRehearsal || 0, 8) + 4)` candidates (`maxCandidates: 16`) [src: server/match/botPrtsPlacement.js:735], and only seats explicitly selecting `prts` run its hooks (`legacy` and `ROOM_BOTS` defaults unchanged).
- Not measured with the dev traffic meter: adds no WebSocket message types, timers, or filesystem writes.
