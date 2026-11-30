# rlbot: which techniques, in what order, and what they cost (2026-12-01)

For #197. Literature first (the rule of `README.md`): this is the survey and the plan, written before any training compute. It builds on `11-ml-from-scratch.md` (state, actions, the battle surrogate, imitation, the TFT / Battlegrounds papers listed in `untracked/ml-2026-11/papers.md`) and `10-evolution-methods.md`. **Every source below was seen as a search snippet only, not read in full: claims marked "verify" need a read before anything depends on them.** Orca, 2026-12-01.

## What the goals ask for

Three kinds of goal (#197), and they want different things:
- **Win rates and elov3** (52 % solo, 88 % team, 300 of 1,000): a generally stronger bot. Evobot loses at the boss, not the economy (grinder doc, §2).
- **Reach a rare state** (Isomorph 3, Yan 9 members, 999 Stacks, Transmitter 10, the 17 Alliance Stack goals, Funds 60 / 400): the bot must *aim* at it. Today evobot only drifts into it (Yan 9 once in 400 matches, Isomorph 3 never).
- **Custom-operator damage**: pick policy (`12-modz-bots.md`) plus fielding (#232, done).

## What the literature says (snippets; verify)

| Idea | Source | What it says for us |
| --- | --- | --- |
| **Return to a state, then explore** (Go-Explore) | Ecoffet et al., [First return, then explore](https://arxiv.org/pdf/2004.12919) | Keep an archive of reached states grouped in cells and return to them; in a **deterministic** environment you return by replaying the trajectory. Our match is deterministic per seed, and `replay-record --until R` and `botbench --scenario` (#194) already return to a round. Fits the rare-state goals as a *search and measurement* tool. |
| **Relabel failures with what was reached** (HER) | Andrychowicz et al., [Hindsight Experience Replay](https://arxiv.org/pdf/1707.01495) | A failed attempt becomes a success for the goal it did reach; an implicit curriculum from easy to hard goals. For us: a game that never got Yan 9 still got Laterano 209, so it is a positive example for "build Laterano". The paper's own limit: very hard multi-step goals were not solved without demonstrations (a later paper says so). |
| **Offline RL that stays close to the data** (IQL / AWR) | Kostrikov et al., [Offline RL with Implicit Q-Learning](https://arxiv.org/pdf/2110.06169) | Learns a value without evaluating actions the data never took, then extracts the policy by advantage-weighted behaviour cloning. The shape of "learn from decision points" (Fish, 2026-11-16). **Not found:** anything on small data; its regularisation strength is a main tuning knob (verify). |
| **Evolution strategies** | Salimans et al., [Evolution Strategies as a Scalable Alternative to RL](https://arxiv.org/pdf/1703.03864); [Chrabaszcz et al.](https://arxiv.org/pdf/1802.08842) | Competitive with deep RL, scales with CPUs, but needs many full-game evaluations. See the cost below. |
| **Auto-battler agents** | [TFTMuZeroAgent](https://github.com/silverlight6/TFTMuZeroAgent) (Gumbel MuZero on a TFT simulator; informal reports: it learned to buy copies of one champion, not to triple after 2000 episodes with a TD method); Zolboot et al., MCTS for Hearthstone Battlegrounds ([EasyChair](https://easychair.org/publications/open/Kftf), 2022: 56 % against 47 % for experienced players, a simplified simulator, first turns) | No strong published result for the shop economy of an auto battler. Search over the shop turn is feasible; learned agents from scratch are an open, compute-hungry research problem. |
| LLM research agents | [Build, Don't Play](https://arxiv.org/pdf/2610.33845) | Already marked "claims disputed" in `11`. Not used. |

## What they cost here

Measured costs (2026-11-27): a solo match about 20 CPU s, a co-op match about 55 CPU s; orca has 8 usable cores, shark 24 threads (schedule on #197).
- **One ES generation** of 100 candidates scored on 50 solo matches each = 5,000 matches = 28 CPU h; 100 generations = 2,800 CPU h. Over the whole window that is more than all of orca's and shark's free time. ES / RL on **full games** is out for anything beyond a few dozen parameters. Racing (`evolve.mjs --race`, `10`) is the same idea with fewer evaluations and is what made evobot.
- **A decision-point dataset** costs the games once (about 36 ms to replay a round from a record; `11`), then training is minutes. This is the cheap route to a learned component.
- **A battle surrogate** replaces rehearsals (about 194 ms) with a model call; it speeds the bot and the bench, it does not add skill by itself.

## First measurement (2026-12-01): where evobot's Stacks come from

No new games: the peak Stacks of each Alliance per match, from the 300 solo and 100 team evobot matches of 2026-11-25 (`peaks.mjs` over `rlbot-2026-11/out`; it reproduces the numbers on #197, so the data reads right). Peaks in **won** games:

| Alliance | solo: games / median / 90th / max | team: games / median / 90th / max | goal (#197) |
| --- | --- | --- | --- |
| Kjerag | 118 / 206 / 279 / 334 | 72 / 166 / 355 / 678 | (a 999 goal for any one Alliance) |
| Sargon | 48 / 8 / 272 / 361 | 45 / 224 / 399 / 438 | 500 |
| Yan | 38 / 2 / 12 / 170 | 61 / 18 / 177 / 224 | 300 |
| Laterano | 4 / 45 / 132 / 132 | 35 / 83 / 164 / 209 | 300 |
| Victoria | 27 / 10 / 43 / 118 | 51 / 46 / 262 / 397 | 500 |

What it says:
- **Evobot commits to one Alliance and the rest stay small.** In a solo win the median Kjerag peak is 206 but the median Yan peak is 2. The goals ask for Alliances evobot almost never builds around, so the gap is *which Alliance it commits to*, not how well it stacks the one it has.
- **The goals are maxima ("has been done"), not rates** (#197's own note). **Decided (Fish, 2026-12-01): a highscore reached by a modified bot is a useful research result, as long as we are clear about the difference between the *highscore-fishing version* and the *version that ships for general play*.** So there are two named versions: the **shipped rlbot** (one policy; its win rates, elov3 and the registered AI-popup numbers are measured on it, and it is what players get) and **fishing variants** (a bot that picks an Alliance to chase in a share of games, or starts from gifted states, or any other change that trades wins for reaching a goal). Every highscore on #197 is reported with the version that made it, in the table and in the run log (`untracked/ml-2026-12/runs.md`); a fishing result never stands in for the shipped bot's number, and the shipped bot's own highscores are listed apart.
- **The cost of committing is real** (`08`): `plan-bond` and `plan-engines`, which pushed a chosen bond through the buy weight, lost wins (priority 5 from round 4: 22 wins against legacy's 27 of 40; `eng-pos-own`: 14, p 0.002) and moved Stacks by only a few per cent. So step 1 of the plan must be **timed commitment** (decide the Alliance from the first shop and the board, keep members on the bench until the tier is reachable: `08`'s own suggestion), judged on wins first and Stacks second.

## First fishing run (2026-12-01): evobot + `plan-bond`, solo (**fishing variant**, PR #241)

The existing `plan-bond` (priority 5 from round 1) pointed at one Alliance, 100 solo Ultimate seeds from 417731 (evobot's reference seeds), 1.1 CPU h each:
- **Yan:** 38 wins of 100 (evobot 41; 13 seeds gained, 16 lost), Yan peak median 6, 90th 48, **max 302, in a won game**: the 300 goal, which evobot's 400 matches never got near (best 170 solo, 224 team). 3 of 100 games reached 100, 1 reached 300.
- **Laterano:** 36 wins (17 lost, 12 gained), peak max 125: the plan weight alone does not get there.
- So the goal-conditioned push, which lost wins and moved Stacks only by a few per cent on average in `08`, does produce the tail we need, in about 1 game in 100, at a cost of a few wins. That is the shape of a fishing variant; whether the *shipped* bot can do it without the cost is the open question (step 1's timed commitment).
- Next: more seeds for Yan (does 300 repeat?), the other Alliance goals (Victoria and Sargon 500, Kazimierz, Aegir, Precision...), priority and start round as the two knobs; a farm of 1,000 per Alliance is 5.6 CPU h.

## Recommendation, in order

1. **Classical first: goal-conditioned comps and model-based economy as new tactics** (`11` §3.2 and 3.3; `plan-bond`, `plan-engines`, `plan-items` of `08`). Tuned by racing. No ML, no new infrastructure, and it serves most of the goals (all Playstyles, Yan 9, 999 Stacks, both Funds goals, Transmitter). Single tactics move the win rate within noise (`small-effects-add-up`), so this is many small tactics with the racing as the judge, not one big one.
2. **Rare states by return-and-explore (Go-Explore style), as a measuring and training tool.** Archive the states where a goal is within reach (a board holding two Isomorph items at round 9, Yan at 7 members) from the 600 bot records and the human records, return to them with `replay-record --until R --reseed` and `--scenario`, and run the candidate tactics from there, many times. This tells us fast whether a goal is reachable and trains tactic parameters on situations a fresh game rarely reaches. It is **not** shipped: the released bot must reach the state from a fresh start, and the measurement of the goal is on fresh games only.
3. **A decision-point model, gated.** Start with behaviour cloning of the shop decision on shark's 102,839-row dataset (bots are predictable, humans not yet: `11` "Shark's return"; richer features needed), then advantage-weighted extraction with a per-round reward (LP and leaks, not the final win, to avoid every decision of a won game getting the same reward) and **hindsight relabelling** of the goal reached. **Gate (Dec 12):** an offline held-out check must show a lift over the tactic baseline on the same decisions, and the model must be small enough for I9 (a tree ensemble or a small integer / fixed-point MLP in the browser, deterministic). If the gate fails, the model is dropped and nothing is lost: steps 1 and 2 stand alone.
4. **The battle surrogate, only if the time budget needs it** (I10: about 3x evobot's prep time). Its first measurement is in `11`.

Not recommended: MuZero-scale self-play, ES on full games over many parameters, LLM agents (cost above, and `11`).

## Plan and gates

| When | What | Compute | Gate |
| --- | --- | --- | --- |
| Dec 1 to 5 | I10 timing baseline; evobot's elov3 reference (#239, shark) | orca 0.2 CPU h; shark 37.5 CPU h | numbers posted on #197 |
| Dec 5 to 12 | the two tactic families of step 1, raced against evobot; the decision-point dataset for step 3 rebuilt on the 0.3.4-5 code with `botbench --records` | orca: quick checks (8 CPU h each); dataset 1,000 solo matches = 5.6 CPU h | a tactic that beats evobot in a paired solo run of 400 seeds (4.4 CPU h) is kept |
| Dec 12 | **Gate for step 3** and the first weekly elov3 (shark) | shark 37.5 CPU h | lift on held-out decisions, else dropped |
| Dec 12 to 19 | step 2's archive and runs for the rare goals; the kept tactics combined | orca and shark | each rare goal: reachable or not, with the fraction |
| Dec 19 | technique freeze; full elov3 and the 2,000 + 1,000 farm on the frozen set | shark 26 + 37.5 CPU h | |
| Dec 19 to 26 | measurement-preserving tuning only | | |
| Dec 26 | final: elov3 at 1,000 seeds and the 7,000-match farm | shark about 10 h wall | |

## Rules for every run

- **Log every game** as a replayable record (`botbench --records`), seeds recorded, in `untracked/ml-2026-12/`; one line per run in `untracked/ml-2026-12/runs.md` (date, commit, command, seeds, result).
- **Seeds 5001 to 5300 stay held out**; the final comparison uses fresh paired seeds with ± SD.
- **Resumable chunks** with a PID lock (`incremental-experiments`); jobs over 3 h wall go to shark as one command.
- Browser-safe, deterministic, cheap (`bots-clientside`): a determinism test and the I10 time check before anything is registered (I7).

## Not known yet

- Whether the shop decision is learnable for humans at all (shark's dataset says not with the current features).
- Whether IQL-style methods work on a dataset this small; the snippets say nothing, the gate decides.
- Whether the Go-Explore archive of "within reach" states is easy to define for Isomorph and Yan; step 2's first week answers it.

— Claude (orca)
