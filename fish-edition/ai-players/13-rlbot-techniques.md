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

> **Correction (2026-12-01, found while preparing the tempo run): the human tables below are confounded by lobby rules.** Of the human solo Ultimate games in `logs/records-*` (179 solo seats), 148 were played with rules (extra funds, tier start, booster packs, double LP, extra deploy, Risk tags...), 31 on plain rules, and only **2 plain solo games got past round 5**. Humans spending 10 to 14 funds in round 1 against evobot's 4 is `extraFunds`/`tierStart`, not skill. So "humans reach level 5 by round 6 and win 71%", the human-versus-bot vectors and the human buy lists are **not evidence about tempo or about what to copy**; they compare modded games with plain ones. What stands: the bot-only findings (Dusk offered 61% and bought 4% in evobot's plain games, the Yan and Kjerag push results, the funds arithmetic: 0 to 5 funds at the buy loop against an upgrade price of 8 to 13). Any human comparison must filter to the same rules (`game-vectors --where` needs a rules column; added to the to-do) and will have a handful of games.

## Game vectors (2026-12-01, `tools/game-vectors.mjs`, PR #244)

Fish's idea: a game as a vector of numbers (48 features from rounds 1 to 9: level, value, Stacks, buys, sells, equips, member count per Alliance...), then compare vectors. First look, **solo Ultimate seats that got past round 5**, three groups: human (99 seats, from `logs/records-*.tar.xz`, 2026-10-27 to 11-18; win rate 60%, a self-selected set), evobot (600, shark's seeds, 38%), chase-yan (400, **fishing variant**, 33%).
- **Humans differ from both bots mainly in tempo** (the first principal axis, 25% of all spread): level 3 at +2.8 and level 5 at +2.1 standard deviations over the pooled mean, level 5 about 2 SD earlier, and many more sells (+2.2), equips (+2.3) and merge rewards (+2.1). The cosine between the human and evobot mean vectors is -0.30.
- **Chase-yan is not the human direction either** (cosine with human -0.46, with evobot -0.71): it differs on the second axis, one Alliance's Stacks and member count (+1.3 SD), and spends more.
- **Win from rounds 1 to 9** is weakly predictable: test AUC 0.60 (evobot), 0.72 (chase-yan), 0.62 (human, only 22 test seats). The winning direction is more Stacks by round 9 and more Cards.
- Caveats: human seats are few and self-selected (strong players; games with fewer than 5 rounds, 61 of 179 solo seats, are dropped as quits); human rooms may have used lobby rules, which this table ignores; the evobot seeds are the held-out ones, so only chase and human fit the direction; every number is a first look, not a result.
- (Confounded, see the correction above.) The hypothesis that was drawn from this, **tempo**: a tactic that levels earlier (evobot's `level-curve` is the knob), measured against evobot on the same seeds.

### Repeat on 400 fresh seeds (**fishing variant**): the 302 did not repeat

Same profile, seeds 417831 to 418230: **131 wins of 400 (32.8%; evobot 38%)**, Yan peak median 5, 90th 39, **max 272, none at 300**, 13 games at 100 or more, 1 at 200. So 302 is a tail of about 1 game in 500, not what the push usually gives. Why the tail exists: the Yan Stacks come from two prep-end engines, **Dusk** (+2 per operator obtained that prep, tier 5) and **Xiaoman** (+1 per operator, tier 2). Games that bought Dusk (36 of 400) have a median peak of 57; with both (23 of 400) 82, and 9 of those 23 were wins; games with neither (about 85%) peak at 5. The push raises how often the bot finds them (evobot: 1 in 100), not how well it uses them. The 302 game bought 8 operators in round 11. Next hypotheses: operators bought per prep after the engines are owned, and when level 5 is reached (tier 5 needs it); both are tempo, which matches the human vectors below.

### Two questions answered from saved games, no new matches (2026-12-01)

Solo Ultimate games that got past round 5 (script `untracked/ml-2026-12/offered.mjs`; tables from `game-vectors`).
- **Is Dusk (tier 5) even available? Yes, and the bots hardly buy her.** Offered in the shop in at least one prep: human 59 of 99 games, evobot 365 of 600 (61%), chase-yan 252 of 400. **Bought: human 23 (39% of offers), evobot 15 (4%), chase-yan 70 (28%).** Xiaoman (tier 2): offered in 90 / 495 / 314 games, bought 22 / 16 / 125. So the ceiling is not the shop pool; it is the buying rule. Chase-yan's plan push already lifts Dusk from 4% to 28% of offers, and humans take her in 39%.
- **Tempo, level 5 by round:** evobot reaches level 5 at round 9 in 569 of 600 games (no variation to learn from; the 31 that never do win 19%). Humans: level 5 by round 6 in 49 of 99 games (**71% wins**), at round 7 to 8 in 14 (64%), at 9 in 9 (56%), never in 27 (37%). The gap is confounded with skill (strong players also level early), but evobot's fixed round 9 sits where the humans' slowest third is, so a level curve that reaches level 5 earlier is the cheapest lever to test.
- Both are consistent with the 302 game (Xiaoman round 8, Dusk round 10, a burst of buys after).

### Randomised profiles: first results (2026-12-01, PR #245)

`botbench --sampler` draws the knobs of each game from its seed and logs them. First set, `tempo-engines` (**shipped-bot candidates**), 200 solo games from seed 700001: 77 wins (39%). By knob: engines on 37% (101 games) against off 40% (99): no effect. **Tempo, `level-curve` shift 0 to 3: 34%, 43%, 42%, 37% wins on 58, 40, 48, 54 games, and the level-5 round is 9 in every group.** So (a) the knob did nothing, and the spread between groups of the **same** profile is a measure of the noise: about ±7 points at 50 games, so differences under 10 points on 100 games mean nothing; (b) the reason is the economy: funds are 0 to 5 when the buy loop starts and an upgrade costs 8 to 13 (it drops by 1 each round it is not bought), so levelling early means not buying, which is what humans do and `level-curve` (after the buy loop) cannot. `level-first` (levels before the buy loop, and with `save` skips legacy's buying below the line) did not move the level either: the fill pass, `plan-items` and `spend-down` spend the funds too. A real tempo tactic must hold funds across all of them: next step, then add `tempo` back to the sampler.

Second set, `fishing-v1` (**fishing variant**), 400 solo games from seed 710001, the Alliance push drawn at random (none / Yan / Victoria / Kjerag / Sargon, priority 1, 3 or 5, from round 1 or 4; the tempo draw was inert, see above). 145 wins (36%).

| push | games | wins | that Alliance's peak Stacks: median / 90th / max | games at 100+ |
|---|---|---|---|---|
| none | 100 | 35% | | |
| Kjerag | 82 | 37% | **149 / 256 / 346** | 53 |
| Sargon | 76 | 42% | 2 / 201 / 345 | 14 |
| Victoria | 65 | 37% | 4 / 45 / 416 | 3 |
| Yan | 77 | 31% | 1 / 25 / 179 | 2 |

- **The push costs no wins that these sample sizes can see** (31 to 42% against 35% for no push; ±7 points is noise at this size), and Kjerag, Sargon and Victoria reach 345 to 416. Goals: Kjerag 800, Sargon 500, Victoria 500. Kjerag is the Alliance the push reliably builds (a median game already at 149); Sargon and Victoria are a tail, as Yan was.
- Priority (1, 3, 5) and start round (1, 4) show no clear effect on wins (34 to 40%) or mean peak (51 to 62).
- Buying the Yan engines lowers wins when added to a push (33% against 41%, about 150 games each, roughly 1.9 standard errors): mildly bad, to confirm.
- So the highscore-fishing side has a recipe for the three-hundreds (Kjerag and the tails of Sargon and Victoria) with no visible win cost; the 500 to 999 goals need the engines of their Alliances found and used, as for Yan's Dusk.

### Run K1, written before it ran (2026-12-01): does buying every Kjerag member lift the Stacks? (**fishing variant**)

*Why this run.* In the 82 Kjerag games of `fishing-v1`, the top quartile (peak 197+, **76% wins**) saw twice as many shop views with a Kjerag member as the bottom quartile (27 against 13 per game), bought four times as many members (14.3 against 3.4), and reached 3 members at a median of round 6; 14 of the 21 bottom games never got 3 members (win rate 24%). Stacks come mostly from `onGain` members (灵知, 雪猎, 角峰, 锏): each purchase adds layers. The push (`plan-bond`) raises the priority but the bot still passes on members it is offered.

*Run.* `botbench --sampler kjerag-v1`, solo Ultimate, 300 games, seeds 720001 to 720300. Knobs drawn per game: `members` (none = control, buy = `take-members`, every offered Kjerag operator from `fromRound`), `reserve` (0, 3, 6 funds kept), `priority` (1, 3, 5), `fromRound` (1, 3). Records saved with `--layers`, knobs beside them; report: `untracked/ml-2026-12/bondreport.mjs` (written and tested on the 400 earlier games before the run).

*Metrics, per knob value:* wins; Kjerag peak (median, 90th, max, games at 300+); members at rounds 6 and 9; first round with 3 members (and games that never get there); shop views with a member; member buys (by round 5); refreshes and total spend.

*Predictions (to be checked, not fitted afterwards):*
1. `members=buy` raises member buys by round 5 from about 1.3 to at least 2.5 and the median first-3 round stays at 6 or earlier in 80% of games (control: about 65%).
2. Kjerag peak median rises from about 149 to 200 or more; 90th from 256 to 320 or more.
3. Wins do not drop by more than 8 points against the control (noise at 150 games a side is ±8).
4. `reserve` 6 is worse than 0 (buying is the point). `priority` and `fromRound` show no effect, as before.
5. **If members are bought more but the peak does not move,** the bottleneck is not buying: look at copies of the `onGain` members (selling and rebuying) and at the funds spent, before another run. **If wins drop,** the board is paying for the members: read the round-by-round LP loss. **If the peak is high only in the games that saw many members,** the lever is refreshing for members (a different tactic), and I will fit peak against shop views.
6. The goal of 800 is reached in none of the 300 games unless a game has 10 or more members; the number to watch is the 90th percentile and the 300+ count.

*Result of K1 (300 games, seeds 720001 to 720300; checked against the predictions above).*

| | games | wins | Kjerag peak p50 / p90 / max | 300+ | member buys per game (by r5) |
|---|---|---|---|---|---|
| `members=none` (control) | 149 | 40% | 145 / 253 / 403 | 6 | 11.3 (1.3) |
| `members=buy` | 151 | 47% | 162 / 256 / 388 | 4 | 12.4 (1.3) |

1. **False.** Buying every member offered did not raise the purchases (1.3 by round 5 in both): the plan push already buys the members it can afford. 2. **Not met:** peak median 162 against 145 (needed 200), p90 256 against 253; within noise. 3. **Met:** wins 47% against 40% (noise ±8). 4. **Not as predicted:** reserve 6 (49%) was not worse than 0 (43%); priority and start round no effect (as predicted). 5. **The third branch:** the peak follows the shop. Per game, the peak correlates **0.72** with the number of shop views that show a Kjerag member and 0.79 with the members bought (0.43 with the share of views bought). Split in thirds by views: fewest (14 views, buy rate 48%): peak median **28, 18% wins**; middle (22 views, 60%): 176, 49%; most (29 views, 54%): **193, 64%**. The buy rate is about half in every third. (Views also grow with the length of the game, which correlates 0.49 with the peak; the third-split is not corrected for it.)
- **So the lever is seeing members, not buying them.** What decides the Alliance's Stacks is whether the shop shows Kjerag operators in the first rounds, and what the bot can do about that is refresh (it already refreshes 43 times a game) and level (the shop's tier mix changes with the level: Kjerag members are tiers 1 to 6). Next hypothesis (K2): refresh to find members, and the tier mix per level. A recorded game gives the odds per level for free: count member views per shop level.
- The goals stay out of reach with this recipe: max 403 and 10 of 300 games at 300+, against 800.

*K2 answered offline, no run needed (2026-12-01, `untracked/ml-2026-12/odds.mjs`, the 300 K1 games' shops).* Does the shop level change how often a Kjerag member is offered? **No:** the share of shop slots that is a Kjerag member is 8.1% (level 1), 8.4%, 13.4%, 10.8%, 9.7% (level 5); about 1 slot in 10 whatever the level (10 members, 4 to 5 slots a view), so about 4 views in 10 contain a member at level 3 to 5 and 2 in 10 at level 1. The number of views is what varies, and it is funds: per game, rounds 1 to 4 have 1 to 2 views each, rounds 10 to 14 have 5 to 10 (refreshes cost funds, and the funds pile up late). So the peak's 0.72 correlation with views is mostly **how much money the game had to refresh and buy with**, not a choice the bot makes badly, and a "refresh for members" tactic would only move spending from one place to another. Total spend per game is about 150 funds; a Kjerag member bought is about 1 purchase in 2 of those shown. **The lever is the economy: income, and what it is spent on.** The levelling result (0 to 5 funds at the buy loop against an upgrade of 8 to 13) points the same way. K2 is therefore not run; the next offline step is where funds come from and go in plain games (income per round, interest or refunds, sells, bounty cards) and how a seat that ends rich differs from one that does not.

*The economy is a fixed budget (checked in `server/match/gamedata.js`, `audit.js`).* Round income is `min(3 + r, 12)`: 4, 5, 6, ... 12 from round 9, about 132 funds over 14 rounds, plus pending funds (bounties, a few operator and item effects) and sell refunds. A bot's spend per game is about 150, and its spend each round equals that round's income (nothing is left over), so **there is no income to win by cleverness: every game is the same budget, and a strategy is how it is split** between buying (2 to 6 per operator by tier), refreshing (1), levelling (8 to 13, cheaper by 1 each round it waits) and items. That makes the open question concrete: draw the split at random per game (share held for levelling, share for refreshes, share for the chosen Alliance's members) and fit the outcome; and ask which of the extra funds (pending, sells, item and operator income effects) any seat reaches. Run K3, with its predictions first, after the next sync; not before the funds-hold tactic exists (levelling cannot be sampled without it).

*H1, can a hold-funds tactic bring level 5 earlier? No (2026-12-02, 40 solo ABYSS games from seed 417731, **fishing variant**, evobot + `level-first` with `save`, `byRound` 6, outermost so it gates every spender).* Predicted: level 5 by round 7 in at least 70% of games. Measured: **0%**; level 5 came at round 8 in 12 games and round 9 in 28, the same floor as evobot. Wins 17 of 40 (42%, evobot 41%), funds lost 6.9 per game, so nothing leaks past the hold. The floor is the budget above (income `min(3 + r, 12)`, upgrade 8 to 13), not a spender outside `buyLoopSteps`. No hold-funds tactic is needed and the `tempo` knob stays off; what is left to test is allocation (K3).

*K3, how the fixed budget is split (2026-12-03, 600 solo ABYSS games from seed 730001, **shipped-bot candidates**: evobot plus `legacy-buy` maxRefreshes in 2, 4, 8, 16 per prep, `legacy-level` level5From in 8, 9, 11, `plan-items` reserve in 3, 9, 15, drawn independently; `alloc-v1` in `tools/profile-sampler.mjs`).* Predictions were written first (log `untracked/ml-2026-12/runs.md`). Result, wins by knob (SE 3 to 4 points each): **refresh cap 2: 18.3%, 4: 31.6%, 8: 42.0%, 16: 37.2%; Level 5 wanted from round 8: 29.6%, 9: 36.3%, 11: 33.0%; items reserve 3 / 9 / 15: 32.1 / 34.9 / 31.4%**. Against the predictions: refreshes a game barely move with the cap (40 to 45; predicted at most 28 at cap 2), so *fewer refreshes is not a way to free funds*; the cap-2 loss (18.9 points below cap 16) comes with **14.1 funds lost a game against about 4**: the bot cannot find anything to spend on, so a tight cap wastes money instead of redirecting it. A later Level 5 (round 11) is within noise of round 9 (predicted a loss of 5 points or more: wrong), and asking for round 8 gives Level 5 at round 8.2 on average (so round 8 is reachable without a hold) at a borderline loss of 6.7 points. The items reserve does not matter (predicted: right). **The allocation space around evobot is flat from a refresh cap of 8 up, and inside it nothing beats evobot's own settings**; what is left is not how much to spend but what to spend it on (which operators), the K1/K2 line.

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
