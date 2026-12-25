# 14. rlbot Architecture Decisions, Deliverables, and Keep/Cancel Gates (2026-12-23)

Status: **Decision spec for `rlbot` (`evenifyouforget#197`) and `blindfold` (`YuriRestia#86`)**, written for `shark` and `Fish` so every proposed line either has an unambiguous architecture, concrete deliverables, and pass/fail gates, or is explicitly cancelled before deadline compute is wasted.

> **Literature reading provenance (per [README.md](README.md)):** Direct `arxiv.org` PDF downloads are blocked in this container, so every cited paper's architecture, loss functions, dataset sizes, and documented failure modes were verified through structured technical web retrieval rather than full-PDF reading and remain tagged where exact implementation details would depend on the PDF. Every SPA codebase path, symbol, and empirical measurement below was checked directly in `server/match/*.js` and [04](04-predictive-and-carry-rank.md), [08](08-stacks-and-investor.md), [09](09-placement.md), [11](11-ml-from-scratch.md), and [13](13-rlbot-techniques.md).

---

## Executive Decision Summary

| Proposed Technique | Verdict for `rlbot` (#197) | Verdict for `blindfold` (#86, Jan 19) | Concrete Deliverable (if kept) | Hard Kill Switch |
| --- | --- | --- | --- | --- |
| **(1) Board placement based on pattern-matching recipes** | **KEEP — strictly scoped** (Case-Based Placement Recipe Library + `recipe-arrange` tactic, simulator-pruned) | **KEEP** (no-rehearsal surrogate screening later) | `tools/extract-placement-recipes.mjs`, `data/bot-placement-recipes.json`, `server/match/botTacticsRecipes.js`, benchmark note | **Gate P1:** `< +5%` median R14 boss-damage lift on held-out boards $\rightarrow$ **cancel immediately** |
| **(2) Economy planning** | **CANCEL** (drop `T2`, power-curve DP, chance-node refresh EV, IS-MCTS, Gumbel MuZero, offline IQL) | **DEFER — GATED** behind mandatory `botPrep.js` / `botTactics.js` refactor (`P0`), as `V(state)` at prep-end only | None for `rlbot`. Optional `<= 50`-line hypergeometric `buy-or-refresh` fallback only if `(1)` finishes early | For `rlbot`: already cancelled. For `blindfold`: `P(win)` AUC `< 0.80` or `< +4.0 pp` solo over `evobot` $\rightarrow$ **cancel** |
| **(3) Goal-conditioned play** | **CANCEL ML** (`HER`, `GCSL`, `RCSL`, Go-Explore Phase 2). **KEEP Classical `Comp Router`** strictly split into shipped adaptive vs non-shipped fishing | Inherit classical router or merge with `V(state)` if `V(state)` passes Jan gates | `data/bot-comp-goals.json`, `server/match/botCompRouter.js` (`comp-router`), `tools/rlbot-goals.mjs` report | **Gate G1:** `< +1.5 pp` solo wins for adaptive mode after 1 tuning pass $\rightarrow$ **drop from shipped `rlbot`** (keep fishing-only) |

*(Note: `replay-record --until R --reseed` and `botbench --scenario` remain **offline Go-Explore Phase 1 diagnostic harnesses** for rare states, never a shipped bot policy.)*

---

## 1. Board Placement Based on Pattern-Matching Recipes (`KEEP — SCOPED`)

### What the literature says (and what transfers to SPA)

1. **Case-Based Planning — Darmok** (*Ontañón, Mishra, Sugandh, & Ram, ICCBR 2007*):
   - **Mechanism:** Decomposes demonstration reuse into offline *Case Acquisition*, runtime *Situation Retrieval* (context similarity), and polynomial search-free *Plan Adaptation* (pruning unmet steps rather than backtracking search).
   - **Documented failure modes:** (a) *Demonstration ceiling* ("garbage in": blind reuse preserves human suboptimalities), and (b) *Brittleness on unseen unit compositions* when matching whole plans literally.
2. **Simulator-Based Building Placement** (*Barriga, Stanescu, & Buro, AIIDE 2014*):
   - **Mechanism:** Searches legal grid coordinates offline using a Genetic Algorithm scored by a fast deterministic combat simulator (*SparCraft*) over recorded attacker waves. Turned `1/3` to `2/3` of lost assaults into wins and cut surviving attackers by `3%–20%`. Explicitly framed as **offline template pre-computation**, sensitive to enemy wave composition.
3. **Deep Surrogate-Assisted MAP-Elites (DSA-ME)** (*Zhang, Fontaine, Hoover, & Nikolaidis, GECCO 2022*, [arXiv:2112.03534](https://arxiv.org/abs/2112.03534)):
   - **Mechanism:** Bilevel loop where the outer simulator scores elites into a behaviorally diverse archive (`descriptors`) and an inner surrogate explores variations. Confirms using archive descriptors as an **offline generator of diverse candidate layouts**, not an unverified runtime heuristic.

### Why SPA fits this cleanly

- `legacy` `planLayout` retains only ~70% of human Final Assault damage on the exact same units ([04](04-predictive-and-carry-rank.md)) and misses multi-unit spatial motifs (4-neighbour Mostima around ammo users, Ægir devour chains, front-of stackers in [09](09-placement.md)).
- SPA has a small finite catalog of fixed `(stageId, kind, bossId)` arenas, and `arrangeSteps` ([server/match/bot.js](../../server/match/bot.js)) **already compares multiple candidate layouts by running real simulator rehearsals (`Battle`)** and picking the highest-damage / fewest-leaks survivor.
- Therefore:
  - Role-abstracted templates (`carry_ranged`, `blocker_tank`, `stacker_around`, ...) fix Darmok's unseen-roster brittleness.
  - Simulator pruning during offline extraction + simulator rehearsal at runtime fixes Darmok's demonstration ceiling (a bad recipe loses the rehearsal to `legacy` and is never fielded).

### Concrete Architecture (`recipe-arrange`)

1. **Offline extractor (`tools/extract-placement-recipes.mjs`, run by `shark`):**
   - **Inputs:** Clean winning human matches (`logs/records-*.zip`, cheats filtered out via `ruleLabels`) + top winning bot replays, **strictly excluding** held-out evolution seeds `5001–5300` and a 20% board-level held-out evaluation split (grouped by match/seed).
   - **Role abstraction:** Map every unit on a recorded board to a canonical semantic role (by subProfession / damage share / garrison trait):
     `carry_ranged | carry_melee | blocker_tank | medic | buffer_aura | stacker_front | stacker_behind | stacker_around | aegir_devourer | other`, plus optional `pinChars` (e.g., boss-specific carries/anchors).
   - **Clustering:** Per `(stageId, kind, bossId)` bucket (`normal` vs `boss` / `hidden`), cluster canonicalized `(role, tile, dir)` boards via frequency-weighted medoids into `K <= 3` candidate recipes plus `2–3`-tile local positional `motifs` (`front_of`, `behind_of`, `around4`, `aegir_chain`).
   - **Simulator pruning (mandatory):** Replay every extracted recipe on the training boards against `legacy` `planLayout` via `Battle` (`board-fight` harness). Discard any recipe that fails to beat or tie `legacy` on median boss damage (for `boss`/`hidden`) or mean leaks (for `normal`).
2. **Data artifact (`data/bot-placement-recipes.json`, browser-safe, `<= 250 KB`):**

```json
{
  "version": 1,
  "buckets": {
    "stage_boss_14|boss|enemy_boss_id": [
      {
        "id": "boss14_carry_cluster_v1",
        "supportCount": 42,
        "trainMedianGainPct": 18.4,
        "slots": [
          { "r": 2, "c": 5, "dir": "RIGHT", "role": "blocker_tank", "pinChars": [], "priority": 10 },
          { "r": 1, "c": 4, "dir": "RIGHT", "role": "carry_ranged", "pinChars": ["char_2012_typhon"], "priority": 9 },
          { "r": 1, "c": 5, "dir": "RIGHT", "role": "buffer_aura", "pinChars": [], "priority": 8 }
        ],
        "motifs": [
          { "kind": "around4", "anchorRole": "stacker_around", "partnerTag": "ammo", "bonus": 3 }
        ]
      }
    ]
  }
}
```

3. **Runtime tactic (`server/match/botTacticsRecipes.js`, id `recipe-arrange`):**
   - **Placement mapping (`applyRecipe(m, ps, chosen, recipe)`):** `O(U * S)` deterministic greedy assignment. Pass 1 matches `pinChars` on legal ground/ranged tiles; Pass 2 matches `role` priority-descending; Pass 3 repairs/injects legal local `motifs`; any leftover units are placed by `planLayout` exposure score on the remaining free tiles. No `Math.random`, no Node APIs, no ML inference.
   - **Wiring note (`server/match/bot.js` line 3127):** Currently `arrangeSteps` only invokes `candidatePlans` when `m.wave` is truthy (`normal` rounds). Extending that 1-line check to `if (candidatePlans && final && (m.wave || bossWaveOf(m, ps)) && m.botRehearsal > 1)` lets `recipe-arrange` inject up to `K <= 2` recipe plans on both normal and Final Assault / Hidden Core waves, trimming `REHEARSAL_VARIANTS` tail entries so total rehearsals stay constant (`botPrep.js` prep time neutral).

### Concrete Deliverables & Hard Pass/Fail Gates

- **Deliverables:**
  1. `tools/extract-placement-recipes.mjs` (+ unit test for canonicalization/determinism)
  2. Generated `data/bot-placement-recipes.json` (`<= 250 KB`)
  3. `server/match/botTacticsRecipes.js` + `test/match/bot-placement-recipes.test.js` + 1-line `candidatePlans` boss-wave enablement in `server/match/bot.js`
  4. Logged offline & paired-match report in `fish-edition/ai-players/`.
- **Gates:**
  - **Gate P1 (Offline Held-Out Ceiling — run FIRST, ~1–2 h on `shark`):** On `>= 50` held-out clean human boss boards + `>= 200` held-out bot boss boards, offering top-2 recipes inside rehearsal lifts median Final Assault boss damage over `legacy` `planLayout` by **`>= +10%`** (paired bootstrap 95% CI > 0) and closes **`>= 30%`** of the `legacy -> human` damage gap.
    - **Hard kill switch:** If P1 shows **`< +5%`** median lift, **cancel `(1)` immediately** and spend zero full-match compute on it.
  - **Gate P2 (Full-Match Paired Eval):** `evobot + recipe-arrange` vs `evobot` on `400` paired solo ABYSS seeds (`200` 4-clone, fresh seeds, never `5001–5300`): **`>= +2.0 pp`** solo win rate (or `>= +10%` R14 boss damage with solo win rate non-inferior `>= -1.0 pp`) AND **`>= +3.0 pp`** 4-clone win rate.
  - **Gate P3 (Contract):** `test/match/bot-profile-determinism.test.js` passes; `tools/bot-prep-budget.mjs` stays `<= 16 s` / match (`p50 <= 0.9 s`, `p95 <= 5.3 s`).

*(Explicitly cancelled from `(1)` for `rlbot`: online ML "recipe win% / logit" predictors and "V(state)-bridged recipe" search.)*

---

## 2. Economy Planning (`CANCEL for rlbot`; Gated `V(state)` Blueprint for `blindfold`)

### Decision for `rlbot`: **CANCELLED**

Remove **Technique `T2` ("model-based economy planning / power curve vs. requirement curve DP / chance-node refresh EV / IS-MCTS / Gumbel MuZero / offline IQL shop policy")** from `rlbot` (#197) deliverables.

### Why Cancelled (Literature + Measurements + Codebase Blockers)

1. **SPA has zero fund carryover between rounds (already measured in `13`):**
   - Round income is fixed `min(3 + r, 12)` (`~132` funds over 14 rounds) and unspent funds vanish at prep end. Unlike TFT or Hearthstone Battlegrounds, there is no compound-interest banking curve to solve via DP.
   - Our controlled `H1` experiment (`40` seeds) and `K3` alloc-v1 factorial sweep (`600` seeds, [13-rlbot-techniques.md](13-rlbot-techniques.md)) already tested the economy allocation space (`maxRefreshes` in `{2, 4, 8, 16}`, `level5From` in `{8, 9, 11}`, `items reserve` in `{3, 9, 15}`) and showed:
     - Level 5 is budget-floored at round 8 (`0%` reach it by R7 even with full save);
     - Tightening refreshes (`cap = 2`) wastes `14.1` funds/game and drops win rate `-18.9 pp`;
     - From `maxRefreshes >= 8` upward, allocation curves are statistically flat around `evobot` (`36%–42%`).
2. **Tree search over stochastic shops without a calibrated `V(s)` fails the browser latency budget:**
   - **IS-MCTS** (*Cowling, Powley, & Whitehouse, IEEE TCIAIG 2012*) solves *strategy fusion* and *non-locality* via single-/multi-observer trees and explicit *chance nodes*. **Battlegrounds MCTS** (*Zolboot et al., CATA 2022*) reached `56%` vs `46.9%` only over short early-turn horizons in a simplified custom simulator. **Gumbel AlphaZero** (*Danihelka et al., ICLR 2022*) achieves policy improvement with small simulation budgets via `Gumbel-Top-k`, `Sequential Halving`, and `completed Q-values`, *assuming an already-accurate neural policy prior and value network*.
   - In SPA, one prep turn executes `10–40` interleaved shop actions over `112` operators and a variable shared pool; running chance-node tree rollouts in the browser inside `0.9 s` p50 (`bot-prep-budget.mjs`) without a pre-trained `V(s)` blows the CPU budget.
3. **Human offline BC / IQL fails on data size, features, and support:**
   - **MTG Drafting** (*Ward et al., 2020*, [arXiv:2009.00655](https://arxiv.org/abs/2009.00655)) used `> 100,000` drafts to train its DNN picker; generalized card representations (*2024*, [arXiv:2407.05879](https://arxiv.org/abs/2407.05879)) still needed large telemetry to reach `55%` zero-shot on unseen cards. We have `88` non-cheat human seats (`~25k` actions; `shark`'s Line 1 & Line 4 already got zero lift over majority baseline on clean humans).
   - **Implicit Q-Learning / IQL** (*Kostrikov, Nair, & Levine, ICLR 2022*, [arXiv:2110.06169](https://arxiv.org/abs/2110.06169)) computes asymmetric expectile regression $L_V(\psi) = \mathbb{E}[|\tau - \mathbb{I}(Q - V < 0)|(Q - V)^2]$, SARSA-like TD backups $L_Q(\theta) = \mathbb{E}[(r + \gamma V_\psi(s') - Q_\theta(s, a))^2]$, and Advantage-Weighted Regression $L_\pi(\phi) = \mathbb{E}[\exp(\beta(Q - V))\log\pi_\phi(a \mid s)]$. Its documented failure mode is **strict in-sample support**: it cannot stitch unseen multi-step economy trajectories absent from the dataset — and our deterministic `legacy`/`evobot` logs violate positivity (`0%` support for unplayed economy lines like early `Executor2` or `Dusk`, [exploration-design.md](../untracked/ml-2026-12/exploration-design.md)).
4. **"Sabotage by legacy" architecture blocker (`botPrep.js`, `botTactics.js`):**
   - `createPrepSteps` ([server/match/botPrep.js](../../server/match/botPrep.js)) hard-codes a fixed phase sequence (`takeOffers -> sellJunk -> buyLoopSteps(fillOnly) -> levelUp -> buyLoopSteps -> levelUp(spare) -> planSpendSteps -> spendDown -> maybeFreeze -> arrangeSteps -> equipItems -> arrangeSteps(final)`), and `defineProfile` ([server/match/botTactics.js](../../server/match/botTactics.js)) unconditionally falls back to `LEGACY_PREP_ACTIONS` and `LEGACY_BOT` at every unhandled hook.
   - An economy planner cannot hold funds across phases or interleave *deploy $\rightarrow$ upgrade shop $\rightarrow$ refresh $\rightarrow$ buy $\rightarrow$ swap $\rightarrow$ sell $\rightarrow$ equip* inside that fixed pipeline without downstream `legacy` calls spending the leftover funds.

*(Optional micro-tactic for `rlbot`, **not** an economy planner: if `shark` has spare time after `(1)` and `(3)`, test a `< 50`-line closed-form hypergeometric `buy-or-refresh` probability check using remaining shop pool counts; keep only if it gains `>= +2.0 pp` solo wins on `400` paired seeds.)*

### Deferred `blindfold` (Jan 19) `V(state)` Blueprint & Refactor Prerequisite

> **Full `P0` API spec, detailed answers to Fish's three `V(state)` questions, and audit of Yuri's `feature/prts-native-split` branch (`base: 'none'`, `botPrtsTrace.js`, `botRehearsalPool.js`, `botPrtsUnitProfile.js`, `botPrtsStackProjection.js`, `botPrtsNnue.js`, seed-peeking boundaries):** see [15-v-state-and-tactics-v2.md](15-v-state-and-tactics-v2.md).

Answering Fish (`2026-12-22`) directly: **Should we pursue `V(state)` at all?** **Yes, ONLY for `blindfold` (`#86`), ONLY at end-of-prep state transitions, and ONLY after landing Prerequisite `P0`.** Do not attempt per-click action `Q(s, a)`.

#### Prerequisite `P0` (must land before any `blindfold` ML training)
1. **Per-tactic decision-attribution logger** in `botTactics.js` (`actionSource` counter per tactic layer vs `legacy` fallback) to catch silent legacy overrides.
2. **Optional no-op bottom** in `defineProfile` (`legacyFallback: false` option) so tactics can opt out of `LEGACY_PREP_ACTIONS`.
3. **Heterogeneous interleaved prep action loop** replacing rigid phase lockstep when opted in, separating tight anti-loop cycle/failure guards (`>= 3` fails, `stateFingerprint` reversible-cycle check) from a sourced runaway safety ceiling (`MAX_BATCH_MOVES = 200` in [botTasks.js](../../server/match/match/botTasks.js#L28-L30), `BOT_UID_BLOCK = 4096`, raiseable later for Investor APM or go-infinite testing) so interleaving cannot infinite-loop without throttling Investor cycling.

#### Optimizations if `P0` lands for `blindfold`
- **General ML optimizations:**
  - *Boosted trees first* (*Grinsztajn et al., NeurIPS 2022*): `<= 200` shallow decision trees (`max_depth <= 5`), integer-quantized threshold export (`< 150 KB` JSON, deterministic in Node + browser).
  - *Generalized operator/bond abstractions* (*arXiv:2407.05879*): encode operators by `{tier, elite, bondTags, isEngine, hasItems, pairProgress}` rather than raw chess IDs so patch/Mod-Z changes don't break features.
  - *Multi-head / auxiliary supervision*: jointly predict `[P(win), E[leaks_next], E[R14_boss_dmg]]` to reduce sparse R15 label noise.
  - *Iterated rollout collection with exploration* (closing IQL's support gap): mixed-policy self-play (`KataGo`-style early policy-proportional randomization + `--band` sweeps) rather than static deterministic `evobot` logs.
  - *Optional `piKL` action prior* (*Bakhtin et al., 2022*, [arXiv:2210.05492](https://arxiv.org/abs/2210.05492)): choose candidate prep macro-actions via $u^{\text{reg}}(a) = \hat{V}(s') + \lambda \log \tau_{\text{prior}}(a \mid s)$ to avoid OOD surrogate exploitation.
- **SPA-specific optimizations:**
  - *Evaluate `V(s)` at the prep-end boundary* (`14` transitions/match instead of `600` clicks), pairing with the battle surrogate's `P(no-leak | board, wave)` and expected R14 boss DPS.
  - *Explicit stack-velocity feature* ($\Delta L / \text{round}$ and active engine indicator, e.g., `Executor2`, `Dusk`, `Vina`, `Kal'tsit`) so `V(s)` knows why buying an engine op on R7 raises R13 win probability.
  - *Closed-form hypergeometric refresh value*: instead of MCTS chance-node branching, compute $\mathbb{E}[\Delta V_{\text{refresh}}]$ in $O(\text{poolSize})$ directly from the known shared shop pool remaining-copy odds before spending 1 fund to refresh.
- **Hard `blindfold` Gates (Jan 19 freeze):** Held-out R6–R12 `P(win)` AUC **`>= 0.80`** (vs `0.60` baseline in `game-vectors`), AND 1-step `V(s)` lookahead beats `evobot` by **`>= +4.0 pp`** solo / **`>= +6.0 pp`** 4-clone on `400`/`200` paired seeds inside `16 s / match` (`tools/bot-prep-budget.mjs`).

---

## 3. Goal-Conditioned Play (`CANCEL ML`; `KEEP Classical Comp Router` with Hard Kill Switch)

### Why ML Goal-Conditioned RL is Cancelled

1. **Return-Conditioned Supervised Learning fails in stochastic shops:**
   - *Brandfonbrener et al. (NeurIPS 2022)* (*"When does return-conditioned supervised learning work for offline RL?"*) prove that conditioning $\pi(a \mid s, g)$ on achieved episode outcomes confuses **environmental stochasticity ("luck")** with **optimal action choice** unless strict dataset determinism/consistency assumptions hold.
   - *Ghosh et al. (ICLR 2021*, [arXiv:1912.06088](https://arxiv.org/abs/1912.06088), *GCSL)* & *Andrychowicz et al. (NeurIPS 2017*, [arXiv:1707.01495](https://arxiv.org/abs/1707.01495), *HER)*: Hindsight relabeling lacks negative-feedback penalties (leaks/LP lost on failed attempts), treats noisy suboptimal paths as valid demonstrations for whatever endpoint happened, and struggles on long-horizon discrete multi-step goals without demonstrations.
   - **Empirical confirmation in SPA ([13-rlbot-techniques.md](13-rlbot-techniques.md)):** Our own `chase-yan` 400-seed rerun saw peak Yan drop `302 -> 272` (`0/400` at 300), and `kjerag-v1` (300 seeds) showed Kjerag peak correlated `r = 0.72` with random shop views offering Kjerag units. A neural `pi(a | s, g)` trained by relabeling lucky high-roll seeds learns to force goals on shops that cannot support them.
2. **Go-Explore Role Clarification:**
   - *Ecoffet et al. (Nature 2021*, [arXiv:2004.12919](https://arxiv.org/abs/2004.12919), *Go-Explore*): Phase 1 (*cell archive + deterministic return via simulator reset*) matches `replay-record --until R --reseed` + `botbench --scenario` strictly as an **offline trajectory-discovery and reachability diagnostic tool**. Phase 2 (*Backward Algorithm* robustifying archived traces into a general neural policy) requires large-scale RL training and is **cancelled**.

### Concrete Architecture (`Goal-Conditioned Comp Router` — Classical, Deterministic)

Following Fish's 2026-12-01 rule, separate **shipped adaptive play** cleanly from **non-shipped `#197` highscore fishing**:

1. **Data artifact (`data/bot-comp-goals.json`, `<= 10` curated `CompGoal` records):**

```json
{
  "version": 1,
  "goals": [
    {
      "id": "kjerag_anchor",
      "coreBond": "kjeragShip",
      "supportBonds": ["steadShip", "preciShip"],
      "minTier": 3,
      "engineOps": ["chess_char_3_04_a", "chess_char_4_08_a", "chess_char_5_06_a", "chess_char_5_14_a"],
      "carryOps": ["chess_char_6_19_a", "chess_char_6_02_a"],
      "preferredBands": [],
      "commitThreshold": { "minRound": 2, "maxRound": 6, "minScore": 6 },
      "pivotThreshold": { "maxRound": 8, "abandonIfMembersBelow": 2 },
      "placementMotifIds": []
    }
  ]
}
```

2. **Runtime module (`server/match/botCompRouter.js`, tactic `comp-router`):**
   - Hooks at `sellJunk` (plan update on `ps._botSelf`) and `buyLoopSteps` (engine pickup above `reserve`). Zero RNG, browser-safe, `< 1 ms/prep`.
   - **Mode A — Shipped Adaptive (`params: { mode: 'adaptive' }`):**
     - Per-seat deterministic state in `ctx.state()`: `{ phase: 'UNCOMMITTED' | 'COMMITTED' | 'PIVOTED', goalId: null }`.
     - **Score** each `CompGoal` from observable board + hand + shop + Strategy state (`2 * ownedMembers + 3 * ownedEngines + 1 * shopMembers + 2 * bandMatch`).
     - Stay `UNCOMMITTED` (flexible) until `round >= commitThreshold.minRound` and top goal clears `commitThreshold.minScore` (earliest `R2`, latest `R6`).
     - Once `COMMITTED`: write `coreBond` (priority 4) + `supportBonds` (priority 2) into `ps._botSelf.plan.bonds`, and prioritize `engineOps` + missing `coreBond` members before `legacy` buys.
     - **Timed Bailout / Single Pivot:** If by `round <= pivotThreshold.maxRound` (`<= R8`) owned `coreBond` members `< abandonIfMembersBelow`, execute at most **one** pivot to the highest-scoring reachable goal (or revert to flexible `legacy`). Never flip back and forth.
   - **Mode B — Non-Shipped Fishing (`params: { mode: 'pin', goalId: '<id>' }`, exposed only as `rlbot-fish:<goalId>` test profiles):**
     - Pins the chosen `#197` goal (`yan_9`, `laterano_300`, `victoria_500`, `sargon_500`, `isomorph_3`, `transmitter_10`) from R1 without bailout, tracked strictly separately by `tools/rlbot-goals.mjs`.

### Concrete Deliverables & Hard Pass/Fail Gates

- **Deliverables:**
  1. `data/bot-comp-goals.json` (`<= 10` goals covering core win comps + `#197` Playstyle/Rare targets)
  2. `server/match/botCompRouter.js` + `test/match/bot-comp-router.test.js`
  3. `tools/rlbot-goals.mjs` comparison JSON/table splitting shipped `evobot + comp-router(adaptive)` vs `evobot` and `rlbot-fish:*`.
- **Gates:**
  - **Gate G1 (Shipped Adaptive — Win Rate):** On `400` paired solo ABYSS seeds + `200` paired 4-clone seeds (not `5001–5300`): **`>= +2.5 pp`** solo win rate AND **`>= +3.0 pp`** 4-clone win rate, with `elov3 >= 244`.
    - **Hard kill switch:** If solo delta is **`< +1.5 pp`** after one parameter pass, **drop `comp-router(adaptive)` from shipped `rlbot`** (keep fishing-only for `#197` maxima).
  - **Gate G2 (Shipped Adaptive — Behavioral Sanity):** Commits by R6 in `>= 70%` of solo games, commits to `>= 3` distinct `coreBond`s across `400` seeds (proving no single-bond collapse), and keeps mean R6 LP **`>= evobot - 1.0`**.
  - **Gate G3 (Fishing — `#197` Highscore Targets):** At `300` seeds per `#197` goal, beats [13-rlbot-techniques.md](13-rlbot-techniques.md) `fishing-v1` p90 peak by **`>= +30%`** and hits **`>= 2`** new `#197` Playstyle/Rare-State goals in won games.
  - **Gate G4 (Contract):** `test/match/bot-profile-determinism.test.js` passes; prep time added `< 1 ms/prep`.

---

## 4. Immediate Execution Order for `shark`

1. **First — Gate P1 (Offline Placement Recipes):** Build `tools/extract-placement-recipes.mjs` + `data/bot-placement-recipes.json`, run the held-out boss ceiling replay test (~1–2 h CPU on `shark`). If `< +5%` median lift, **cancel `(1)`** immediately and move on; if `>= +10%`, wire `botTacticsRecipes.js` (`+ 1-line` `bot.js:3127` fix) and run Gate P2/P3.
2. **Second — Gate G1/G2 & G3 (`Comp Router`):** Implement `data/bot-comp-goals.json` + `server/match/botCompRouter.js`, run the `400`-seed paired solo test (~20 min on 24 threads) plus `elov3` and the `#197` fishing sweep. Ship adaptive mode in `rlbot` only if Gate G1 passes.
3. **Zero compute on `(2)`:** Spend no `shark` CPU on economy DP, MCTS, IQL, HER/GCSL, or Go-Explore Phase 2 before `rlbot` ships. Revisit `V(state)` for `blindfold` (Jan 19) **only** after `P0` (`botPrep.js` / `botTactics.js` refactor) merges.

— Gemini Neon (orca-neon)
