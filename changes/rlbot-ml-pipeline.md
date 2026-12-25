## 2026-12-22

### rlbot (#197) ML/tactics pipeline and compute loop

- Added the end-to-end `rlbot` (`evenifyouforget#197`) training and inference pipeline (`mlp`, `modelRegistry`, `SurrogateBattle`, `surrogate-arrange`, `dp-*` decision-point tactics, `diy-picks` presets, `inject-random`/`force-band`/`steer-playstyle`, `recipe-arrange`, `comp-router`), anti-sabotage decision metrics (`test/match/bot-no-legacy-sabotage.test.js`), `tools/ml/*` init/train/snapshot/dashboard scripts, and `tools/compute.mjs` throttling (`maxConcurrent`, `minIntervalMs`, `maxCpuShare`, live config reload, `--boost-cpu`/`--boost-hours`, safe `renameSync`). Synced `yuri/feature/prts-native-split` and added Cycle 1 `PRTS` pivot infrastructure: `Tactics v2` (`level-curve-v2`, `econ-guard-v2`), budget-aware MAP-Elites evolutionary search (`tools/ml/evo-tactics-search.mjs`), and pure-ESM tabular `GBDT` `V(state)` (`server/match/ml/gbdt.js`, `stateFeatures.js`, `botTacticsVState.js`, `tools/ml/vstate-train.mjs`). Opt-in offline/benchmark only; not wired into live room bots.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day; opt-in benchmark/offline tactics only) [src: shared/botProfiles.js:1] | estimated: 0 / 0 MB/s (0 / 0 GB/day; not in `ROOM_BOTS`) |
| Bandwidth out / in, per room | 0 / 0 MB/s (0 / 0 GB/day) [src: shared/botProfiles.js:1] | estimated: 0 / 0 MB/s (0 / 0 GB/day) |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: shared/botProfiles.js:1] | estimated: 0 / 0 MB/s (0 / 0 GB/day) |
| Server CPU | 0 % of one core [src: shared/botProfiles.js:1] | estimated: 0 % of one core |
| Memory | 0 MB [src: shared/botProfiles.js:1] | estimated: 0 MB (no live-room state) |
| Disk | 0 MB/day [src: shared/botProfiles.js:1] | estimated: 0 MB/day |
| Bot budget | 0 ms/round [src: shared/botProfiles.js:1] | estimated: < 1 ms/round (`[unverified]`, 1–64 MLP passes when explicitly selected via `botbench`) |

- Cap: 16 s prep CPU/match [src: tools/bot-prep-budget.mjs:1], 0 ms/round when unset [src: shared/botProfiles.js:1].
- Estimated from code inspection (no live-room bot profile changes; `ROOM_BOTS` unchanged).
