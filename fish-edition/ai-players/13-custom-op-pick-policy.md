# 13. Custom-operator pick policy (rlbot #197 T6, 2026-11-30)

Question (#197 T6): which operators, skills and modules should a bot field in its custom (自选) slots? Serves the
"highest damage by a custom operator" Highscore and anything a custom operator or Mod Z / W helps.

## Literature

[12-modz-bots.md](12-modz-bots.md) (orca, 2026-11-18) measured this exact mechanism before, on `research/modz-bots`
(evobot + `diy-picks` + `field-picks`, 600 paired seeds): buying the picks alone cost ~8 points of win rate (the
pieces rarely reach the board, and custom pieces carry no Alliance); fielding them with the naive swap (onto the
lowest-tier non-custom Operator, never the only blocker or healer) was far worse — 30.5 % → 11.7 % (p ≈ 10⁻³²) —
because the swap breaks the board's Alliance counts and the plan never builds around the custom piece. Conclusion:
"closed until a lineup tactic that counts the custom piece exists," not planned at the time.

`diy-picks` / `field-picks` as ported for I1 (`server/match/botTacticsDiy.js`) keep the same swap rule (lowest tier
first, never the only blocker/healer), on top of legacy rather than evobot (no `sell-singles`/`plan-items`). No
lineup-aware tactic exists yet, so I take the ~19-point collapse as the working prior for this profile too, not
something I've invalidated.

## What's different this time

#197's goal only asks for one win with the highest damage by a custom operator — not win-rate parity with evobot or
legacy. A profile that loses most of its games can still satisfy the goal if enough of a sample's wins have a fielded
custom piece that dealt real damage. So the open question isn't "is this good policy" (settled by #12: no, not
without a lineup tactic) but "is the naive version's win rate high enough that a practical sample size finds the
goal's number."

## Setup

- Branch off `mini/0.3.4-5` (same as #232/#235).
- `botbench.mjs --configs solo:ABYSS --bot <legacy|fish-diy> --records DIR`, paired seeds from 12083735 (fresh,
  per the project's seed rule), counting up.
- `tools/rlbot-goals.mjs` now reads "highest damage by a custom operator" from `faUnitStats` (rlbot #197 I2) against
  the 自选 slot ids (`shared/diy.js` `diySlotIds`/`diySlot`, base + golden) — previously left NOT MEASURED pending I1.

## Results

Paired, 60 solo ABYSS seeds from 12083735 (legacy and `fish-diy` played the identical seeds). Records kept in
`fish-edition/untracked/rlbot-2026-11-t6/records-{legacy,diy}/` (not just the summary).

| | Wins | Win rate |
| --- | --- | --- |
| legacy | 23 of 60 | 38.3 % ± 6.3 |
| fish-diy | 12 of 60 | 20.0 % ± 5.2 |

An 18-point drop — confirms #12's finding generalizes from the evobot-based B/F variants (30.5 % → 11.7 %, a
19-point drop) to this legacy-based profile. The naive swap is still bad policy, for the same reason #12 found:
nothing in legacy's plan or lineup scoring knows the custom piece is there.

Of the 12 wins, 5 had a custom piece dealt real Final Assault / Hidden Core damage (checked against every unit's
`defId` in `faUnitStats`, rlbot #197 I2, matched to the 自选 slot ids): 1,885 / 7,558 / 931,325 / 1,056,005 /
1,995,130. **Best: 1,995,130** — now reported on #197's Highscores row ("Highest damage by a custom operator"),
previously NOT MEASURED pending I1.

## Conclusion

The naive pick/swap from #12 is enough to *find* the goal's number at a practical sample size (60 seeds, one run,
no tuning) even though it's still a net loss for win rate. I'm not pursuing a lineup-aware tactic (counting the
custom piece toward the Alliances it holds, or protecting its slot) for T6 right now: #12 already scoped that as
separate, bigger work ("closed until a lineup tactic exists"), and the goal this serves doesn't need it. If a
future rlbot objective does need custom picks to not cost win rate, that lineup tactic is the next step, not a
tweak to `field-picks`' swap rule.
