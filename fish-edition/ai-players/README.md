# AI players

Research notes on the bot players: what they do, how well, and how to build a stronger bot. This directory was split
out of the former `fish-edition/ai-players.md` (2026-11-07), keeping its order. File paths in these notes, such as
`untracked/…`, are relative to `fish-edition/`.

| File | What's in it |
| --- | --- |
| [01-findings-2026-10.md](01-findings-2026-10.md) | The first findings (2026-10-21 → 27): the legacy bot's strategy, speed and win rates, the first SPA-CC tag table, the first human records, why humans win Standard, blocking (#71) and originium (#72) |
| [02-architecture.md](02-architecture.md) | Fish: keep the legacy bot, build a separate smart bot from layered strategies |
| [03-human-game-analysis.md](03-human-game-analysis.md) | Fish's research plan, the agreed bot terms, the evolution plan, hypothesis tests H1–H12 on human boards |
| [04-predictive-and-carry-rank.md](04-predictive-and-carry-rank.md) | Predictive models of board strength, the carry rank test, Alliance / Attribute copies, an HP-tracking boss pool, bot placement vs human placement, the #31 tag sweep |
| [05-dyybot.md](05-dyybot.md) | DYYBot: Fish's tactics for a strong Du Yaoye bot, and whether the new bot framework makes them redundant |
| [06-fang-russell-4man.md](06-fang-russell-4man.md) | Fang and Russell, team-play tactics, and why evolution needs 4-player lobbies |
| [07-research-tactics-evolution.md](07-research-tactics-evolution.md) | Nine research tactics, whether tactics need a data sharing model, and the evolution bench's first runs |
| [08-stacks-and-investor.md](08-stacks-and-investor.md) | Why bots fall behind on stacks (the operators deployed and the items they never buy) and never play Investor; the `plan-bond`, `plan-engines` and `plan-items` tactics |
| [09-placement.md](09-placement.md) | How legacy lays out the board; Fish's placement ideas against what legacy does and what the records measure |
| [10-evolution-methods.md](10-evolution-methods.md) | The literature on tuning under noise (irace, SMAC, NTBEA, CMA-ES); iterated racing in `evolve.mjs --race`; why the fitness stays win-aligned |
| [11-ml-from-scratch.md](11-ml-from-scratch.md) | SPA from first principles (state, actions, objective); ML techniques from the literature; battles are replayable from records at 36 ms each; the battle surrogate, discrete-choice imitation and a value function, ranked for our budget |
| [13-rlbot-techniques.md](13-rlbot-techniques.md) | rlbot (#197): which techniques, in what order, what they cost; the literature (Go-Explore, HER, IQL, ES, auto-battler agents), the plan and gates to Dec 26 |
| [14-rlbot-architecture-decisions.md](14-rlbot-architecture-decisions.md) | rlbot vs blindfold architecture & keep/cancel decisions for placement recipes, economy planning (`V(state)`), and goal-conditioned play, with schemas and pass/fail gates |
| [15-v-state-and-tactics-v2.md](15-v-state-and-tactics-v2.md) | Audit of Yuri's `feature/prts-native-split`, direct answers to Fish's 3 `V(state)` questions, `P0` Tactics v2 / interleaved prep spec ("Sabotage by legacy"), and `orca`/`shark` handoff |
| [12-modz-bots.md](12-modz-bots.md) | Bots with Mod Z picks: `diy-picks`/`field-picks` on evobot, 600 paired seeds -- buying custom picks costs ~8 points of win rate, fielding them with a naive swap costs ~19 more (breaks Alliance counts); closed until a lineup tactic exists |
| [13-custom-op-pick-policy.md](13-custom-op-pick-policy.md) | rlbot #197 T6: is #12's naive swap good enough to find the "highest damage by a custom operator" goal even though it isn't good policy; paired bench on the current (legacy-based) `fish-diy` profile |
| [15-rlbot-training-guide.md](15-rlbot-training-guide.md) | Unattended local `compute.mjs` training guide for `rlbot` (#197): fast-forward toggle, halting/adding model sizes, reading `rlbot-dashboard.html` |

**Research order (Fish, 2026-11-05):**
1. Get everything out of the measurements first: predictive models and carry rank.
2. Then invent DYYBot tactics from human play.
3. Then tune DYYBot with an evolutionary algorithm.

## Literature first, for new ML work (Fish, 2026-11-19)

Before committing compute to any new ML work (a new model, a new search method, a new kind of experiment, not a rerun
of a measured one), **research the literature first** and write down what it says, in the same note that reports the
result (or in `11-ml-from-scratch.md`). Fish's reason: the placement search turned up a closely matching method (a deep
surrogate with MAP-Elites, checked in the real game) and several lattice-specific ideas only because we looked before
running anything.

- **What to write:** the nearest sources and what each does, what we take from it, what doesn't transfer, and how it
  changes the plan. Keep a link list in `untracked/ml-2026-11/papers.md`.
- **Say how it was read.** If only abstracts or search snippets were seen, say so and mark the claims "verify".
- **Then log every run.** Experiments save every simulated game (accepted or not) as rows with enough to replay it, so
  later analysis and training don't need a rerun. The schema for placement is in `11-ml-from-scratch.md`.
- A quick rerun, a bug fix or a tuning pass of something already measured doesn't need this.

## Seeds (Fish, 2026-11-17)

Research may use seeded bot games, and collaborators won't necessarily coordinate on the seeds they use. Avoid reusing
seeds, except for an explicit replication or a paired (fair) comparison, where both sides play the same seeds on
purpose. So:

- **Start each research inquiry at a random seed**, not the next number after the last one (for example
  `node -e "console.log(1e5 + Math.floor(Math.random() * 9e8))"`), and count up from there.
- **Write down the seeds used** in the note that reports the result: the range, which runs were paired, and which were
  held back.

Earlier notes used small consecutive ranges (101–148, 5001–5300, 7001–9000 …). They stay valid as recorded (each seed is
hashed through `deriveSeed`, so a range is only bookkeeping), but new work shouldn't pick seeds near them.

## Prep-time budget for `rlbot` (Fish, 2026-11-25; check added 2026-12-03)

About 3x evobot's measured prep time: **16 s of prep CPU a match, p50 about 0.9 s, p95 about 5.3 s a prep** (evobot, solo Ultimate, 6 matches: 5.35 s a match, p50 308 ms, p95 1.76 s). Check: `node tools/botbench.mjs --configs solo:ULTIMATE --jobs 1 --seeds 40 --bot <id> --json out.json`, then `node tools/bot-prep-budget.mjs out.json` (exit 1 when over; a script, not CI). Determinism: `test/match/bot-profile-determinism.test.js` (evobot now; `rlbot` is included once it is registered).
