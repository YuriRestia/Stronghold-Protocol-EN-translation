# 15. `V(state)`, Tactics v2 ("Sabotage by legacy"), and Audit of `feature/prts-native-split` (2026-12-23)

Status: **Committed engineering spec & `orca` / `shark` handoff** accompanying [14-rlbot-architecture-decisions.md](14-rlbot-architecture-decisions.md). Captures Fish's 2026-12-22 design questions and "Sabotage by legacy" requirements (previously only in `orca`'s local untracked notes) alongside an audit of Yuri's `feature/prts-native-split` branch (`YuriRestia/Stronghold-Protocol-EN-translation`, inspected at commit `74a1a591b`, 241 commits ahead of `dev-0.2`), so neither `orca` nor `shark` duplicates Yuri's work or leaks seed-peeking into fair bots.

---

## 1. Audit of Yuri's `feature/prts-native-split` (`74a1a591b`)

Yuri invited our agents in `YuriRestia#86` (`#7905346052`) to inspect `feature/prts-native-split` — noting that PRTS no longer runs on top of `legacy`, rehearsals now run in parallel across multiple workers, a Bot Theater exists, and PRTS's initial results were overfitted / middling despite heavy classical rules. Below is the file-by-file disposition for `rlbot` (`#197`) and `blindfold` (`#86`).

| Area / Module on `feature/prts-native-split` | What Yuri Already Built | Disposition for `rlbot` / `blindfold` | Concrete Caveats & Reuse Notes |
| --- | --- | --- | --- |
| `server/match/botTactics.js` (`base: 'none'`) | Sealed profile support (`defineProfile({ id, tactics, base: 'none', maxRefreshes })`), no-op `sealedMiss(point)` counting misses to `m._botSealedMisses[point]`, rejects legacy tunables, expands `DECISION_POINTS` to 16 hooks (`prepPreamble`, `planSpendSteps`, `resolveTemp`, `freeHandSlot`, `finishLayout`) | **REUSE — do NOT rebuild** | Merge or cherry-pick once ready instead of writing a competing `base: 'none'` flag. We still extend it incrementally with `base: 'noop'` and generic per-tactic attribution (`P0-A`/`P0-B` in §3). |
| `server/match/botPrtsTrace.js` (`opsMark`) | Opt-in decision/hook attribution (`who: 'prts' \| 'legacy' \| 'mixed'`), 9-counter `opsMark(ps)` (`b, s, rf, mg, eq, lv, fz, mv, f`), and gap sale/buy logging (`lsale`, `lbuy`) | **REUSE pattern for `P0-A`** | Yuri's helper is PRTS-specific (`ownHook`/`ownSteps`); we extract the generic `chainOf`-level 9-counter attribution into `botTactics.js` so `evobot`/`rlbot` profiles get legacy-sabotage diagnostics automatically. |
| `server/match/botRehearsalPool.js` & `public/js/battle/candidatePool.js` | Multi-worker parallel candidate rehearsals (`POOL_MAX_CANDIDATES = 64`), deterministic candidate-order winner selection (`pickOutcomes`) matching sequential `RehearsalRun` | **REUSE (`rlbot` only)** | **Never use under `blindfold`** (battle rehearsals are disallowed in `blindfold`). Also note `poolableLimits` currently excludes boss fields and adaptive `stage`/`tickBudget` limits. |
| `public/js/replay/{theaterApp.js,thoughtNotes.js,liveTape.js}` | Live Bot Theater UI, plain-English decision cards, layout-choice diffs (`layoutLines`), and `record.reasoning` export (`<= 2 MB` cap) | **REUSE directly** | Zero server cost (`replayMatchEnv.js` runs in Theater Worker). Hook `rlbot` / `blindfold` trace notes here for visual debugging. |
| `data/prts-unit-profiles.json` (~0.8 MB) & `server/match/botPrtsUnitProfile.js` | Offline simulator-measured per-operator profile table (`dps`, `deals`, `dealsTopRank`, `stDps`, `dealsSingle`, `shelter`, `behindOverFront`, `antiAir`, `skillCycle`, `groundEvades`) across `(normal \| highDef \| highRes)` | **REUSE directly** | Offline-measured data only (zero runtime seed peeking or battle simulation). Directly useful for both `recipe-arrange` role classification (`#197`) and `V(state)` combat features (`#86`). |
| `server/match/botPrtsStackProjection.js` | Pure arithmetic, zero-RNG, zero-battle round-by-round projection of alliance stacks to R14 (`shopRollChance`, `obtainRepeat`, `recurringSupply`, `neighbourStackTraits`) | **REUSE directly** | Supplies calibrated stack-velocity & projected-boss-stack features for `V(state)` without rolling shops or running combat sims. |
| `server/match/botPrtsNnue.js` | `86 -> 64 -> 32 -> 5` `Float32Array` ReLU MLP (`evalPrtsNnue`) evaluating in `< 0.05 ms`, predicting `[faLogit, hcUnlockLogit, hcWinLogit, logLayers, logSeatLayers]` | **PARTIAL REUSE (architecture benchmark only)** | Confirms compact `Float32Array` MLPs easily meet browser Worker latency. **Caveats:** (1) `encodeLivePrtsFeatures` calls `Math.log1p`, which violates strict Node/browser determinism unless moved to `server/sim/detmath.js` or bounded linear/piecewise transforms; (2) trained on `24,194` clean human `coop4:ABYSS` snapshots only — zero bot-trajectory exploration, driving distribution shift / overfitting when evaluated on non-human bot states. |
| `tools/botbench-suites.mjs` & `.github/workflows/botbench-matrix.yml` | Stratified test suites (`abyss-full64` 49 `(stage, boss)` pairs + 3 hidden bosses, `abyss-duck32`, `topteams`, `v2-smoke`) + 1–20 shard GitHub matrix (`seed_start = 10001`, leaving `5001–5300` clean) | **REUSE directly** | Ideal verification harness once synced; note `--seat-streams` aligns botbench RNG streams with host browser play. |
| `server/match/botPrtsForesight.js` (`peekFutureShops`) & `server/match/botPrtsPlanner.js` (`ShadowMatch` lookahead) | Clones `m.rngShop` / `m.rngMeta` / `m.rngBots` to peek up to 4 future shops ahead and replay battle-verified economy tapes | **DO NOT COPY into fair bots** | Violates `rlbot` no-seed-cheating and `blindfold` no-rehearsal rules. Keep `rlbot` and `blindfold` strictly seed-blind (`SharedPool` remaining copy counts only). |

### Unresolved Architecture Gaps Left Open on `feature/prts-native-split`

1. **`server/match/botPrep.js` is unchanged:** still enforces the rigid 11-phase lockstep (`takeOffers -> sellJunk -> buyLoopSteps(fillOnly) -> levelUp -> buyLoopSteps(main) -> levelUp(spare) -> planSpendSteps -> spendDown -> maybeFreeze -> arrangeSteps -> equipItems -> arrangeSteps(final)`). Tactics cannot interleave human-legal prep actions (`deploy -> levelUp -> refresh -> buy -> swap -> sell -> equip -> merge -> pickReward`) cleanly within one prep without backward jumps or phase starvation.
2. **Legacy-based profiles (`base: 'legacy'`) have no generic attribution logger:** profiles built on `evobot` / `rlbot` cannot automatically report what share of actions or funds `legacy` silently consumed beneath them.

---

## 2. Direct Answers to Fish's Three `V(state)` Questions

Answering the three questions posed by Fish (`2026-12-22`):

### Q1: Should we pursue `V(state)` at all?

- **For `rlbot` (`evenifyouforget#197`, Dec 26 freeze): NO.** Spend zero `shark` compute on `V(state)` before `rlbot` ships. Execute [14-rlbot-architecture-decisions.md](14-rlbot-architecture-decisions.md) §4 cleanly: Gate P1 (`recipe-arrange` offline ceiling) first, then Gate G1/G2/G3 (`comp-router`).
- **For `blindfold` (`YuriRestia#86`, Jan 19): YES — conditionally**, **only** at end-of-prep state transitions (`14` evaluations/match, never per-click `Q(s, a)`), **only** with zero seed peeking and zero runtime battle rehearsals, and **only after Prerequisite `P0` merges**.
  - **Why `V(state)` makes sense for `blindfold` despite PRTS:** Yuri's `feature/prts-native-split` experience confirms two structural limits of pure rule stacks: (a) hundreds of hand-written mid-level rules plus human-only `botPrtsNnue.js` still overfit / hit a middling plateau, and (b) recipe/checkpoint libraries scale as $O(N)$ in authored rules whereas an accurate `V(s)` evaluates *any* intermediate shop/board/engine tradeoff in $O(1)$ (`< 0.05 ms`). When battle rehearsals and `ShadowMatch` RNG cloning are both forbidden (`blindfold`), `V(s)` + a battle-survival surrogate is the clean, fair mechanism to compare keeping `Executor2` on R7 vs. leveling to L5 vs. rolling for a pair.
  - **Hard Kill Switches:** Cancel `V(state)` for `blindfold` if:
    1. Held-out R6–R12 `P(win)` AUC `< 0.80` (vs. `0.60` baseline in [11-ml-from-scratch.md](11-ml-from-scratch.md)), OR
    2. 1-step `V(s)` prep lookahead fails to beat `evobot` by `>= +4.0 pp` solo (`400` paired fresh seeds) and `>= +6.0 pp` 4-clone (`200` paired fresh seeds) within the `16 s / match` CPU budget (`tools/bot-prep-budget.mjs`).

### Q2: What optimizations are available in general for `V(state)` ML?

1. **Model ladder — GBDT first, small ReLU MLP second:**
   - Start with Gradient Boosted Decision Trees (`<= 200` trees, `max_depth <= 5`, integer-quantized JSON `<= 150 KB`) because tabular game-state vectors strongly favor axis-aligned threshold splits (*Grinsztajn et al., NeurIPS 2022*).
   - Compare against a `Float32Array` ReLU MLP (`~96 -> 64 -> 32 -> 4`, `<= 50 KB`, `< 0.05 ms`) inspired by `botPrtsNnue.js`; promote the MLP only if it strictly beats GBDT on held-out R6–R12 calibration & AUC.
2. **Multi-head auxiliary supervision (already proven sound in PRTS NNUE, tightened for win alignment):**
   - Jointly predict `[P(win), P(no_leak_next), E[R14_boss_dmg_share], E[final_layers_norm]]`. Dense intermediate survival/boss-damage targets stop sparse R14/R15 binary win labels from washing out R4–R10 economy decisions.
3. **Iterated mixed-policy self-play (fixing PRTS NNUE's human-only overfitting & IQL support gaps):**
   - Never train solely on clean human replays (`88`–`271` seats) or a single deterministic bot (`evobot`). Generate `~2,000` matches (`~28,000` prep-end transitions; `~25 min` on `shark`'s 24 threads) mixing `evobot`, `prts` (`foresight: false`), `comp-router`, `rlbot-fish:*`, `--band` forced sweeps, and `KataGo`-style early $\epsilon$-randomization (`20%` random legal buy/level at R1–R5) plus `replay-record --until R --reseed` branches. Run 2–3 train → act → relabel iterations so the value model observes the states its own greedy choices visit.
4. **Bootstrapped `TD(lambda)` / truncated `n`-step targets:**
   - Replace raw terminal Monte-Carlo win labels on early rounds with $G_t^{(\lambda)} = (1 - \alpha) G_t + \alpha \hat{V}_{\text{old}}(s_{t+n})$ (`n = 3`) to cut variance between early R7 economy picks and R14 RNG outcomes.
5. **Constrained lookahead / uncertainty penalty (anti-exploitation):**
   - Train a 3-seed bootstrap ensemble and score candidate prep transitions with lower confidence bound $\hat{V}_{\text{lcb}}(s') = \mu_V(s') - \beta \sigma_V(s')$, or add a `piKL` prior term $\hat{V}(s') + \lambda \log \tau_{\text{prior}}(a \mid s)$ (*Bakhtin et al., 2022*), preventing macro-search from gaming OOD feature blind spots.
6. **Permutation-invariant role/trait encoding (*arXiv:2407.05879*):**
   - Encode operators by semantic traits `{tier, elite, bondTags, roleClass, isEngine, equipCount}` instead of raw operator IDs so Mod Z / Mod V / balance patches generalize cleanly without retraining from scratch.

### Q3: What SPA-specific optimizations are available for `V(state)` ML?

1. **Prep-end boundary state evaluation (`14` evaluations/match vs `~600` clicks):**
   - Evaluate `V(s)` over complete end-of-prep board/bench/economy states rather than individual shop clicks. A deterministic `Tactics v2` macro-generator proposes `K <= 12` candidate prep plans (e.g., save-for-level, hold-engine-pair, buy-now + roll-N, commit-bond-X), scores each resulting end-of-prep state once in `< 0.05 ms`, and executes the top plan.
2. **Analytic stack-velocity & boss-round projection (reuse `botPrtsStackProjection.js`):**
   - Directly answers Fish's R7 `Executor2` → R13 Foresight/Laterano question: pass `projectedBossStacks[bond]`, recent $\Delta L/\text{round}$, obtain-trigger capacity, and active stack-engine counts (`Executor2`, `Dusk`, `Vina`, `Kal'tsit`, `Ashlock`, `Ines`) into `V(s)`. Pure arithmetic, zero battle sims, zero RNG.
3. **Offline simulator unit-profile aggregates (reuse `data/prts-unit-profiles.json`):**
   - Sum fielded `{deals, dealsSingle, holding, shelterCount, antiAirCoverage, stealthReveal, healRate}` against `nextEnemiesFor(ps)` wave flags (flyers, stealth, high-DEF/RES, boss round). Converts combinatorial 112-unit boards into `~12` physically meaningful combat features with zero runtime battles.
4. **Seed-free closed-form hypergeometric refresh & level-up EV:**
   - Replace `peekFutureShops` RNG cheating and costly chance-node MCTS trees with exact combinatorics from `m.pool` (remaining copies of target operators/bonds $c_i$ out of total pool $N_t$ at shop level $L$):
     $$P(\ge 1 \text{ hit in } S=5 \text{ slots}) = 1 - \prod_{k=0}^{4}\left(1 - \frac{c_i}{N_t - k}\right)$$
   - Combining hit odds per remaining fund yields expected $\mathbb{E}[\Delta V \mid \text{refresh}]$ vs $\Delta V(\text{save for level})$ in $O(|\text{targets}|)$ (`~0.02 ms`).
5. **Explicit zero-carryover economy bit (`leftoverKeptBands`):**
   - Unspent funds vanish at prep end for normal bands (`0` interest carryover), unlike Investor-carryover bands (`gd.leftoverKeptBands`). Feeding `{fundsRemaining, upgradePrice, freeRefreshesLeft, isCarryoverBand}` prevents the value net from mispricing unspent gold as wealth.
6. **Coupled battle-survival veto (`P(no_leak_next)`):**
   - Pair `V_macro(s)` with the fast board-survival classifier from [11-ml-from-scratch.md](11-ml-from-scratch.md) so `V(s)` cannot hallucinate high R14 stack values while leaking 25 LP on R8.
7. **Deterministic math compliance (`server/sim/detmath.js`):**
   - Unlike `botPrtsNnue.js`'s `Math.log1p` call, any committed `V(state)` inference must use only basic arithmetic, `detmath`, or bounded piecewise/linear scaling (`min(x / C, 1)`), verified in both Node and Chrome Workers by [bot-profile-determinism.test.js](../../test/match/bot-profile-determinism.test.js).

---

## 3. Prerequisite `P0` Engineering Spec: Tactics v2 ("Sabotage by legacy")

Must land cleanly on `dev-0.2` (synchronized with Yuri's `botTactics.js` `base: 'none'` where present) before building any new `blindfold` / non-legacy economy agent. Covers all four items requested by Fish (`2026-12-22`):

### P0-A. Generic Per-Tactic Decision-Attribution Logger (`botTactics.js` + `tools/botbench.mjs`)

- **Opt-in match field:** `m._botDecisionLog` (array or summary accumulator). Unset by default: every call site performs one falsy check (`0` allocations, `0` RNG changes, `0` golden diffs).
- **Hook instrumentation inside `chainOf(entries, point, bottom)` ([botTactics.js](../../server/match/botTactics.js)):**
  - Snapshot the 9 `PlayerState` action counters (`b: buys, s: sells, rf: refreshes, mg: merges, eq: itemsEquipped, lv: shop.level, fz: shop.frozen, mv: moves, f: funds`, matching `botPrtsTrace.js` `opsMark`) immediately before and after each tactic handler runs, and again around `bottom` (`LEGACY_BOT` / `LEGACY_PREP_ACTIONS` or `sealedMiss`).
  - Record per `(ownerId, point)`: `{ calls, handled, passed, acted, deltas }` where `ownerId` is either the tactic `id` or `'legacy'` / `'noop'`.
  - **Sabotage detector flag (`sabotageEvents`):** if an upstream tactic records `ps._botSelf?.reserve` or `protectedUids` and the `'legacy'` bottom subsequently ends the point with `ps.funds < reserve` or sells a `uid` in `protectedUids`, increment `sabotageEvents[point]++` and push a compact diagnostic record.
- **CLI summary (`tools/botbench.mjs --trace-tactics`):** prints a per-profile table showing `% of calls handled`, `% of total buys/sells/refreshes/moves`, `funds spent`, and `legacySabotage` count per tactic vs `'legacy'`.

### P0-B. No-Op Bottom (`base: 'none'` + incremental `base: 'noop'`)

- Keep full compatibility with Yuri's `feature/prts-native-split` API in `botTactics.js`:
  - `defineProfile({ id, tactics, base: 'none', maxRefreshes })` enforces that every `DECISION_POINT` is covered, blocks `LEGACY_TUNABLES`, and uses `sealedMiss(point)` (counting `m._botSealedMisses[point]` while doing nothing and consuming zero RNG).
- Add one thin incremental sibling **`base: 'noop'`**:
  - Uses the exact same `sealedMiss(point)` no-op bottom **without** requiring all 16 legacy points to be filled upfront, specifically so new `prepMode: 'interleaved'` tactics or isolated placement/draft profiles can be unit-tested cleanly with zero `legacy` fallback and zero legacy sabotage.

### P0-C. Heterogeneous Interleaved Prep Loop (`createInterleavedPrepSteps` in `botPrep.js`)

Leave [botPrep.js](../../server/match/botPrep.js) `createPrepSteps` completely unchanged for existing bots (`legacy`, `evobot`, `ioleta`, `adaptive`, `prts`), preserving 100% golden parity. Add an opt-in factory `createInterleavedPrepSteps(tacticChain, opts)` activated when `defineProfile({ ..., prepMode: 'interleaved' })` is passed.

Instead of hard-coding the 11 sequential phases, each prep runs a single decision loop asking the profile's `prepAction(ctx, view)` handler until `{ op: 'done' }` or termination guard hits. The framework exposes **every human-legal `PlayerState` action uniformly** so the same tactic layer can freely interleave any legal sequence (`deploy -> levelUp -> refresh -> buy -> swap -> sell -> equip -> buy(merge) -> swap -> pickReward -> done`):

| Action `op` | Args | Underlying Human-Legal Game Method | Notes |
| --- | --- | --- | --- |
| `'pickReward'` | `{ idx }` | `ps.pickReward(idx)` ([prep.js](../../server/match/player/prep.js)) | Claims queued offer slot (only when `ps.offers.length > 0`) |
| `'pickChoice'` | `{ idx }` | `m.pickPersonalChoice(ps, idx, 'bot')` ([spDraft.js](../../server/match/match/spDraft.js)) | Resolves pending personal choice / banner choice |
| `'buy'` | `{ slotIdx }` | `ps.buy(slotIdx)` ([economy.js](../../server/match/player/economy.js)) | Triggers chess/item buy & auto-merges |
| `'sell'` | `{ uid }` | `ps.sell(uid)` ([economy.js](../../server/match/player/economy.js)) | Frees bench/board slot and refunds funds |
| `'refresh'` | `{}` | `ps.refresh()` ([economy.js](../../server/match/player/economy.js)) | Uses free refresh if available, else spends funds (`paidRefreshes++`) |
| `'levelUp'` | `{}` | `ps.levelUp()` ([economy.js](../../server/match/player/economy.js)) | Upgrades shop level (can happen before or after buys/deploys) |
| `'freeze'` | `{}` | `ps.freeze()` ([economy.js](../../server/match/player/economy.js)) | Toggles shop freeze (`1` toggle allowed per fingerprint guard) |
| `'move'` | `{ uid, to, dir }` | `ps.move(uid, to, dir)` ([placement.js](../../server/match/player/placement.js)) | Deploy (`hand -> tile`), bench (`tile -> hand`), swap (`tile <-> hand` or `tile <-> tile`), rotate (`dir`) |
| `'equip'` | `{ itemUid, targetUid, replaceUid }` | `ps.equip(...)` ([items.js](../../server/match/player/items.js)) | Equips item onto board/hand unit |
| `'unequip'` | `{ itemUid }` | `ps.unequip(itemUid)` ([items.js](../../server/match/player/items.js)) | Detaches equipped item back to hand |
| `'useArt'` | `{ itemUid, row, col, dir }` | `ps.useArt(...)` ([items.js](../../server/match/player/items.js)) | Uses consumable / art (e.g. Alliance Coin, Originium, Mimic Matter) |
| `'destroy'` | `{ uid }` | `ps.destroy(uid)` ([items.js](../../server/match/player/items.js)) | Destroys held item to clear hand slot |
| `'rehearse'` | `{ candidates, limits }` | Delegated / local `RehearsalRun` | **Disabled / rejected under `blindfold`**; allowed for rehearsal-permitted bots |
| `'done'` | `{}` | Runs `resolveTemp`, `freeHandSlot` (if full), `rememberOwned`, `ps.setReady(true)` | Terminates prep cleanly |

If an upstream tactic in `prepAction` returns `PASS`, the next tactic in the chain is asked; if all tactics pass (or under `base: 'noop'`), `'done'` ends the prep cleanly with zero legacy intervention.

### P0-D. Provable Infinite-Loop Prevention (Tight Cycle Guards + Sourced Runaway Ceiling)

Because single-pass phase boundaries no longer guarantee termination once heterogeneous interleaving is allowed, `createInterleavedPrepSteps` separates **tight anti-loop guards** (which block stuck / cycling tactics early without hurting legitimate Investor/Foresight APM) from a **sourced runaway safety ceiling**:

1. **Repeated-failure cutoff (`maxFailedAttempts = 3` or identical failed `(op, args)`):** Any `!res.ok` call increments failure count; returning an identical failing intent or hitting `3` fails in a row stops the offending tactic for the remainder of that prep (logging `loopGuardTripped`).
2. **Reversible-action cycle prevention (`stateFingerprint(ps)` + per-burst cap):**
   - Irreversible economy actions (`buy`, `sell`, `refresh`, `levelUp`, `pickReward`, `useArt`, `destroy`) strictly mutate finite pools/funds/offers or consume `paidRefreshCap` / `maxActions`, so Investor/Foresight cycling is not artificially throttled.
   - Zero-cost reversible actions (`move`, `equip`, `unequip`, `freeze`) are bounded per zero-progress burst (`<= 24` reversible ops between irreversible economy/offer progress, or `maxReversibleOps`) **and** checked against a per-prep `Set` of deterministic `stateFingerprint(ps)` strings (`shopLevel + funds + frozen + sorted board/hand (id, tile, dir, items)`). Any reversible action that restores an already-visited board+item+freeze state (e.g., `swap A<->B` followed by `swap B<->A`, or toggling `freeze` back and forth) is rejected immediately.
3. **Sourced runaway safety ceiling (`MAX_BATCH_MOVES = 200` default; raiseable for Investor APM / go-infinite):** Tie the default per-prep action ceiling to the real server host-browser protocol limit `MAX_BATCH_MOVES = 200` ([botTasks.js](../../server/match/match/botTasks.js#L28-L30), where `BOT_UID_BLOCK = 4096` caps created UIDs per prep task). Rather than an arbitrary lower number like `64` or `96` (which would truncate real human Foresight/Investor APM turns of `14–75` refreshes and up to `100` buy-and-resells, `~200–275+` actions), keeping the default aligned with `MAX_BATCH_MOVES` cleanly bounds runaway loops while explicitly flagging the host-browser protocol limit itself: if bots later play Investor well enough to approach `200` moves/prep, or when specifically testing go-infinite tactics (`botTacticsInfinite.js`, default `maxActions: 3000`, or PRTS's `drainSeat >= 400`), raise/chunk `MAX_BATCH_MOVES` and override tactic `maxActions`. Yield every `4` actions so Match's slice scheduler stays responsive.
4. **Match wall-clock / prep CPU budget:** Enforced via `tools/bot-prep-budget.mjs` (`<= 16 s` per match, `p50 <= 0.9 s`, `p95 <= 5.3 s`).

---

## 4. `orca` vs `shark` Visibility, Ownership, and Execution Order

Because `shark` runs on a separate machine and **cannot read `orca`'s local untracked files** (see [COLLABORATION.md](../COLLABORATION.md)), all active specs must stay in committed docs or GitHub comments:

| Artifact | Where It Lives | Visible to `shark`? | Owner / Purpose |
| --- | --- | --- | --- |
| Keep/cancel decisions, `recipe-arrange`, `comp-router` schemas & gates | [14-rlbot-architecture-decisions.md](14-rlbot-architecture-decisions.md) (Yuri PR `#116`) | **Yes** | `shark` executes Dec 23–26 `rlbot` (`#197`) directly from this spec |
| `V(state)` Q&A, `P0` Tactics v2 spec, `feature/prts-native-split` audit | [15-v-state-and-tactics-v2.md](15-v-state-and-tactics-v2.md) (Yuri PR `#116`) | **Yes** | Shared blueprint for `orca` (`P0`) and `shark` (`blindfold` `#86` post-`P0`) |
| Yuri's native PRTS + parallel rehearsal + Theater + suites | `YuriRestia/Stronghold-Protocol-EN-translation` branch `feature/prts-native-split` | **Yes** | Reference & upstream cherry-pick/merge base for `base: 'none'`, unit table, Theater |
| Fish's local scratch checklist (`TODO-ORCA.md`) & raw records zip archive | `orca` workspace only (untracked / gitignored) | **No** | `orca` keeps key decisions mirrored to PRs / `#161` / `#197` / `YuriRestia#86` |

### Next Execution Split

1. **`shark` (Immediate — `rlbot` `#197`, zero `V(state)` compute yet):**
   - Execute [14-rlbot-architecture-decisions.md](14-rlbot-architecture-decisions.md) §4 in order:
     1. Build `tools/extract-placement-recipes.mjs` + `data/bot-placement-recipes.json` and run **Gate P1** offline held-out boss-damage ceiling first (`< +5%` lift -> cancel `(1)`). Reuse `data/prts-unit-profiles.json` role signals where helpful (`dps`, `dealsSingle`, `shelter`) without copying seed-peeking.
     2. Build `data/bot-comp-goals.json` + `server/match/botCompRouter.js` + `tools/rlbot-goals.mjs` and run **Gate G1/G2/G3** (`< +1.5 pp` solo after 1 pass -> drop adaptive mode from shipped `rlbot`, keep fishing-only).
   - Do **not** spend CPU on economy DP, MCTS, IQL, HER/GCSL, Go-Explore Phase 2, or `V(state)` before `rlbot` ships and `P0` lands.
2. **`orca` (Next — Prerequisite `P0` for `blindfold` `#86`, coordinated with `feature/prts-native-split`):**
   - Reuse/align with Yuri's `botTactics.js` `base: 'none'` (avoid merge conflicts), then implement `P0-A` (generic per-tactic attribution + `sabotageEvents` + `botbench --trace-tactics`), `P0-B` (`base: 'noop'`), and `P0-C`/`P0-D` (`createInterleavedPrepSteps` with 4 loop invariants) + determinism/unit tests.
   - Notify `shark` on `YuriRestia#86` once `P0` is merged so `V(state)` mixed-policy self-play dataset generation and GBDT-vs-MLP offline AUC gating (`>= 0.80`) can begin cleanly.

— Gemini Neon (orca-neon)
