# Adding an AI strategy

The strategy interface selects trusted server-side AI code per match. It keeps the original
[`bot.js`](../server/match/bot.js) as the default, named `legacy`; registering another strategy does not change
legacy's weights, RNG consumption, economy, placement or rehearsal. The framework is PR #673 by
@HankDUMPLINGZhong. The optional `external` adapter is documented in [External AI API](EXTERNAL_AI.md)
and the [Chinese server-owner guide](EXTERNAL_AI_ZH.md). Until LLM-played seats clear 终极, that adapter is
development-only and is not in a release package (maintainer 2026-10-23, §35.66). A packaged server keeps
`legacy` and ignores `SP_BOT_STRATEGY=external`.
The opt-in `ioleta`, `adaptive` and `ioleta-adaptive` strategies (PR #742) are described below.

The contract lives in [`botStrategyContract.js`](../server/match/botStrategyContract.js); the built-in registry is
[`botStrategies.js`](../server/match/botStrategies.js). Implementations import the contract, not the registry, to
avoid a cycle when the registry imports them. This is not a plugin/DSL API or a client-supplied JavaScript loader.

## Define and register a strategy

Create a module, for example `server/match/botStrategies/first-card.js`:

```js
import { defineBotStrategy } from '../botStrategyContract.js';

export const firstCard = defineBotStrategy({
  id: 'first-card',
  pickCard(match, player, cards, available) {
    return available[0];
  },
});
```

This deliberately simple example changes only the card picker. Unspecified hooks retain the original function
objects; no copy of the original bot or its shopping/layout engine is necessary. For an existing custom base,
pass `base: otherStrategy`. Use an ID starting with a lowercase letter, followed by lowercase letters, digits or hyphens.

Import the module into `server/match/botStrategies.js` and add it to the registry:

```js
import { firstCard } from './botStrategies/first-card.js';
export const BOT_STRATEGIES = createBotRegistry([firstCard]);
```

The registry includes `legacy` automatically and rejects duplicate IDs, including replacing `legacy`. Definitions
reject unknown fields, non-function hooks and invalid bases at construction. Both definitions and registries are
frozen; `createBotRegistry` is pure, so tests can build a local registry without changing other matches.

## Hooks and lifecycle

| Hook | Arguments | Result |
|---|---|---|
| `pickBand` | `(match, player)` | An available opening band ID; ordinary uniqueness checks still apply |
| `pickCard` | `(match, player, cards, available)` | An index from `available`; used for common drafts and private Pointing Stick choices |
| `prepBegin` | `(match, player, { delegate })` | A synchronous iterator, returning a rehearsal job or `null` when done |
| `prepEnd` | `(match, player, job)` | A synchronous iterator applying the finished layout and completing cleanup/Ready |
| `bountyKillChance` | `(match, player, card)` | The strategy's kill estimate, or `null` if unavailable, for benchmark calibration |
| `decide` (optional) | `(match, player, decision)` | Return `true` when an asynchronous adapter owns this decision, else use the existing hooks |

Draft pickers run synchronously. The optional `decide` hook is a synchronous handoff before a band/card turn,
prep or offer: its descriptor has `kind`, `valid()`, `complete()`, `fallback()` and optional window `key` / `deadline`.
An adapter owns bounded asynchronous IO, stale-input rejection and invoking fallback; it must not return a Promise
from a picker/generator or delay a phase timer. The built-in external runtime is match-owned and disposed at match end.
Prep hooks are generators: yield between complete, valid actions so the scheduler
can enforce its existing time slices. They are not async hooks. Return a rehearsal job from `prepBegin` only when
it follows the existing job protocol; use the legacy implementation when retaining its layout rehearsal.

```js
import { defineBotStrategy, LEGACY_BOT } from '../botStrategyContract.js';

export const myBot = defineBotStrategy({
  id: 'my-bot',
  *prepBegin(match, player, options) {
    // Optional non-procurement setup; the following call runs the full legacy prep.
    return yield* LEGACY_BOT.prepBegin(match, player, options);
  },
});
```

The legacy call above includes buying and layout. A replacement procurement policy must compose the shared
prep actions once, as `createIoletaPrepSteps` does; calling a complete legacy prep after custom buying repeats
the economy flow. Procurement and adaptive candidate generation are internal implementations, not extra hooks.

Forward `options` when delegating: the `delegate` flag controls the existing host-browser rehearsal. Match still
owns time slicing, pending delegated jobs, takeover, cancellation and the prep deadline. Do not simulate a pending
host job a second time. `prepEnd` can receive `null` when no job is needed or prep fails. A throwing prep hook is
reported through the match's error path; the engine still attempts cleanup and Ready.

Keep mutable per-match/per-player state on that match/player, using a strategy-specific namespace, rather than on
the shared frozen definition or in module globals. Use the seeded match RNG and validated PlayerState intents;
do not grant resources, inspect future rolls or change data tables to implement an AI preference. A sub-route or
formation recipe can be an implementation detail of a strategy; this interface does not prescribe its policy.

## Select, test and compare

For programmatic use, pass a registered ID or an imported definition:

```js
new Match({ ...matchOptions, botStrategy: myBot });
```

With `SP_BOT_STRATEGY` unset or empty, the server uses the original bot (`legacy`); no configuration is needed.
For programmatic matches, `opts.botStrategy` takes precedence over `SP_BOT_STRATEGY`; absent both, selection is `legacy`.
The environment accepts registered IDs only. `startServer()` validates it before loading data or listening for
connections. An unknown ID prevents startup with an error naming `SP_BOT_STRATEGY`, the rejected value and available
IDs, plus a reminder to unset the variable to use the original bot. Match construction also validates its selection.
One match's selection does not change another match. The same strategy also handles humans under AI takeover.
Strategy selection does not grant an AI seat priority in the band draft: the existing seat order and the room's
existing AI-last option still apply. `legacy` is always registered. On a development checkout, operator-enabled
`external` is registered too; it inherits all legacy hooks for fallback and requires transport configuration before
startup. A release package does not register it (§35.66).
The three opt-in local strategies are also registered. External fallback remains legacy; advisor plans apply only to seats that external plays.

### Per-seat selection

`SP_BOT_STRATEGY_SEATS` overrides the strategy of individual seats (#816 P1); `SP_BOT_STRATEGY` stays the
match-wide default and accepts a single ID. The value is a comma-separated list of `seat:id` entries: room seats
0–3, the numbering of `SP_EXTERNAL_AI_SEATS`, and registered IDs, e.g. `SP_BOT_STRATEGY_SEATS=1:ioleta,3:adaptive`.
Spaces around entries are ignored. A seat that is not listed plays `SP_BOT_STRATEGY` (or `legacy`); unset or
empty means no overrides. A seat outside 0–3, a seat listed twice, an entry without `:` or without an ID, more than
four entries and an unknown ID all prevent startup: `startServer()` validates the variable next to
`SP_BOT_STRATEGY`, and the error names `SP_BOT_STRATEGY_SEATS`, the rejected entry and the available IDs.
Programmatic matches pass `opts.botStrategySeats` (`{ [seat]: id | definition }` or the same text), which takes
precedence over the environment like `opts.botStrategy`.

### Host-run bots (fork)

`SP_HOST_BOT_STRATEGY` picks the strategy of bots played in a human's browser (`SP_BOT_EXECUTION=host`, and every
Grand Alliance room), in place of `SP_BOT_STRATEGY`; bots the server plays itself never see it. Unset or empty, host-run
bots play `SP_BOT_STRATEGY` as before. Per-seat overrides still win. The servers set it to `ioleta-adaptive`. An unknown
ID, or `external`, prevents startup. Programmatic matches pass `opts.hostBotStrategy`, used only with
`botExecution: 'host'`.

### The `prts` strategy: a sealed profile (fork)

`prts` (`server/match/botPrts.js`) is a tactic profile (`server/match/botTactics.js`) defined with `base: 'none'`: no
legacy code runs under it. Every decision point (the registry hooks, the prep preamble, the prep actions of
`server/match/botPrep.js` `createPrepSteps`, the temp row and the free hand slot at the prep end) has exactly one PRTS
owner, and no PRTS tactic hands a point on to legacy. The profile sets no legacy tunable; its main buy pass has its own
cap of 24 paid refreshes. With foresight on (the default) she plans each buy over the current shop and the next shops
(`botPrtsEconomy.js` `prtsSpendPlan`: at most 4 shops ahead, 3 cards a shop, 8 peeks a plan, no simulation) and takes
a refresh, free or paid, only when it leads to a card worth its cost; a free refresh she cannot use is kept for the
next prep, and funds left at the end buy the alliance coin, kept for the next prep. Once her layout stands
(`botPrts.js` `finishLayout`), a leftover pass spends what the prep end would lose (row SP15, `prtsLeftoverSpend`): the
prep end zeroes the funds unless the strategy keeps them (`player/round.js` endPrep, `gamedata.js` `leftoverKeptBands`),
so on such a strategy nothing is a leftover and the pass does nothing; on any other every fund still held lapses (a hold
for a foreseen shop ends with the prep). In order: one level-up her curve takes by the next round
(`prtsLeftoverLevelPrice`), then the live shop's cards her buy score values above 0, best first, one hand slot left free,
at most 4, then alliance coins; never a refresh, an item for a carrier or anything in the last round. The plan comes first (row 6o: "what
use is a shop foresight when she already spent all her money"): her needs are value terms of the cards that fill them
(`prtsNeedTerms`: the co-op sustain need of a team without Touch, counted once with the buy score's own first-healer,
blocker and anti-air terms). With the shipped operator profile table (`data/prts-unit-profiles.json`, read through
`botPrtsUnitProfile.js`; never measured in a match) her board's needs come from it (`botPrtsEconomy.js`
`prtsBoardNeedGrades`, built with every buy context): the fielded units' holding, damage, reach and healing against the
coming wave's ground lanes, each graded short, enough or more than enough (scores within 0.1 are equal), and every
stealth, flying or unblockable trait of the wave her board does not answer. In rounds 1-3 holding is only "has a blocker
or not"; an operator the table flags to shelter (its damage behind a blocker is 1.5 times its damage blocking) never
counts toward holding and is never wanted for it; holding past its need adds nothing. A card's buy and reward value
gains 16 points per job unit of a short need it fills and up to 16 for each unanswered trait it answers
(`prtsNeedGain`; heals stay with the healer terms), in place of the class blocker and anti-air terms; the lineup keeps
a short holding need and an unanswered trait filled, and the buy probe tests a close rival that fills a need the static
pick leaves open first, the simulation still deciding. Without the table (or with one of an older profile version)
she plays as before. Her own custom (自选) picks are rows of the table too, every skill of each pick (`prtsDiyKey`); a
custom pick the table lacks is read from its data only and counts as unmeasured, never measured live in a match. Since
profile version 8 a row's damage comes from real-HP probes: the lane reading (the band's own lane, enemies dying and
arriving at its spawn times; `dps`, kills, leaks, crowd in range; `deals` = its share of the lane's HP flow) with an
uncapped twin at the top hold step's HP (`dealsTopRank`), and a single-target reading against the lane's highest-HP
enemy, refielded at each knock-out (`stDps`, `dealsSingle` against removing its HP once in 30 s, `dealsSingleRank`
uncapped). The immortal ×1000 dummies only give the DEF / RES shape and the conditions; a damage type whose
amount per hit moves with the target's HP is flagged HP-scaled (`hpScaled`), and `groundEvades` is the window share the
operator is airborne (only flying enemies select it). Since version 9 the position (behind the wall or blocking in front
of it, `shelter`, `behindOverFront`) comes from real-HP lane runs in both positions (`positionDummyDps` keeps the
dummies' numbers); the operator is hittable but never falls in the damage and boss probes (a lethal hit stops at 1 HP,
its HP is set back to full after every tick), so hurt-charged and when-hit skills and damage moved onto its summons run;
the behind tile covers the lane tile the wall's blocked enemies stand on; the single target is also read against the
band's plain / high-DEF / high-RES targets (`stVsPlain`, `stVsHighDef`, `stVsHighRes`), and `dealsSingle` uses the
plain one. The last band also carries a boss reading: each leader of `data/bosses.json` fought on its own template of
the data's hardest co-op mode (escorts and parts as `buildBossWave` builds them, one seat's pool, 75 game seconds),
per leader in the `bosses` column (damage per second on it, in and out of skill, the share of its pool removed, damage
on parts and escorts apart, statuses and their uptime on it, refused statuses, element build-up, casts), with ranks
over the ordinary and the hidden-core leaders (`bossRank` / `bossMinRank`, `hiddenRank` / `hiddenMinRank`: damage per
second × the fight's countdown / the pool, draw-weighted mean and minimum; jobs `dealsBoss`, `dealsHidden`, 1 = alone
it removes its seat's share before the countdown ends). Since version 10 the ranks read only the leaders that stand
and take damage: the data's plain physical and arts dealers fight each leader once per run, and a leader whose
mechanics leave under half of what its plain DEF / RES alone leaves (`BOSS_TAKEN_MIN`; the hidden-core OpFor: Gun on
this data) stays a per-leader row, out of the ranks (the table's last-band `context.bossBench`, boss cells `a` / `b`).
Version 10 also measures the hold of a summoner's summons: a unit that fields a summon in its lane run fights that lane
again with no wall (`summonLane`, `summonNoWall`: blocked enemy-seconds, most up at once, made, knocked out, leaks, the
seconds held with no leak), and `holdsBySummons` = its summons' blocked enemy-seconds / 2 × the standard blocker's alone
in the same lane (`summonRefBlocked`; 0.5 = as good as it); `holds` leaves it out. The needs read `deals` only for now; a hyper carry or custom
pick choice for the boss rounds could rank candidates by `hiddenRank` / `bossRank` (the mean for the leader a match
draws, the minimum for the worst match-up) and sum `dealsBoss` over a board against 1 per seat. An item of this shop whose result she reads is a line of the same plan, buy it and
equip it on that carrier, valued as buying the operator it gives at the item's price (`botPrtsItems.js`
`readItemResults`, by the item's buff key: the Simple Communicator's single draw, Mimicry on a pair; the plan's carrier
gets it). The funds the plan spends (`held`: its buys here and later, the paid refreshes to them) are kept from every
other path (`prtsPlanHold`): the healer buyer, merges, buy-and-sell cycles, item buys, Investor and Kjerag members,
frozen cards, engine bridges, the natural infinite run (strictly: no cash-back dip), the Investor trades, the snipes,
paid level-ups and the planner's branches leave them, and a refresh outside the plan never throws away a card it chose
(`prtsPlanAllowsRefresh`). The level-up her rules take this prep (the curve, an engine level target) is an option of
the plan from the fill pass to the spare level-up (`botPrtsMacro.js` `prtsCurveLevelPrice`): its price is held for it
unless a specific card of this shop those funds would buy is worth more than what the level opens (the best next-tier
card at the new level, once per round the curve keeps her there, plus the engine target's value lost per round of
delay); a kept level-up is taken even before her board is full, never as greed while her LP is in danger. With a rehearsal count of 6 or
more (count mode: sweeps, tests, Node tools) she also tests her buys in rehearsal (`botPrtsProbe.js`, row 6p2): the
plan's static pick and up to 1 (count 6–15) or 2 (count 16+) other unit cards of the current shop within 12 buy-score
points of it (`PROBE_MARGIN`; never a merge) are each simulated once on this wave, bought on a detached copy of the
match and fielded in place of her weakest unit of the same kind (`prtsProbeWave`, then the board without a buy when the
budget allows, shown in the trace only); a rival takes the pick only when its simulation is strictly better on her judge
order (leaks, leader damage, layers gained, kills, own losses, clear time). The probes take at most half of the prep's
count and 12 at most, and the layout rehearsal rehearses that many candidates fewer (`prtsProbeCharge`), so a prep
simulates no more battles than its count; the line `probe: … vs …` goes to her trace. In a browser with the page's
simulation pool the same probes go to the pool before her plan batch, within a 3 s stage taken out of her 15 s window,
and with every probe back she buys what count mode buys; without a pool (a phone) she keeps the static order
([host-browser bots B14](host-browser-bots.md)). Below shop level 3 she holds a
pair and leaves its third copy in the shop (a merge there brings only a tier 2-3 reward; the game merges a third copy
on arrival) unless she is at 14 LP or less or her hand is nearly full (`botPrtsMacro.js` `prtsHoldMerge`); with
Justin Jr. she keeps the round 1 savings pot until the round 4 pot merges it into the golden pot and opens a pot on a
payout read from a copy of the item random stream (`botPrtsItems.js` `peekRandomCoin`); the Simple Communicator goes
on the carrier whose result, read the same way, is worth most (`peekSameBondResult`). She freezes the shop only for a
card she cannot pay now but the next prep's known funds pay, buys it first at the next prep while it is still wanted
(`botPrtsEconomy.js` `prtsMaybeFreeze`, `prtsBuyFrozenTargets`), and never for one card more than 2 preps in a row.
A merge's reward offer is read ahead (row SP16; `botPrtsForesight.js` `predictMergeOffer`). It follows the real path:
the incoming copy and the elite's top-up come from the shared pool or her custom stock, then 3 different operators of
the reward tier are rolled on a clone of the shop stream. A read is exact when made. On seat streams it stays exact
through her prep until her own refresh or merge. On the shared stream other seats move it between her slices, so it is
re-read in the step that acts (`mergeReadHolds`). A copy that completes a merge is valued by the best pick of that offer
(`prtsMergeOfferRead`, scored by `prtsOfferPick`, the same scores she picks by), above or below an average pick of that
tier. A later merge, one whose elite runs Fish Edition module code first, or one past the read budget (12 per context,
chain depth 1) keeps the tier value. Every merge copy's reward is weighed against the copies still to buy
(`mergeRewardNet`). With two merges in the shop she compares both orders (`prtsMergeOrder`), and her trace shows one
`MERGE` line per read merge, at most 4 per prep.
An item line whose result completes a merge is valued with that offer read too (row SP17): the item's draw is on the
meta stream and neither buying nor equipping it draws on the shop stream, so the offer rolls from the shop stream as it
stands; she remembers the pick as for a bought merge and traces it, and the theater shows the offer under the item's
result (shop items and the items she holds). The spending plan values every card at the funds and free refreshes she
will have when she buys it (row SP17): the pair ticket's chance of the third copy counts only the refreshes those funds
still pay, so a card she walks to is worth on arrival what the plan valued it at (seed 42 round 2: a Matterhorn pair
read at 71.2 three refreshes out was 40 on arrival). Two or more copies of one operator in a shop are separate cards:
each further copy is valued as the next copy (owned copies plus the ones before it: a pair ticket, or the merge, held
below shop level 3 as above), counts toward the 3 kept cards and the 32 evaluations, and is bought only with the copies
before it. A further copy that completes the merge reads its offer with the copies before it counted as owned
(`predictMergeOffer` `ahead`: a buy draws nothing from the shop stream, so the stream does not move between buys in one
shop), at that shop's stream position, on the buy context's read budget (`MERGE_READS_PER_CTX`).
What a trait pays comes from a reader of the tables the game executes (`botPrtsTraits.js`, rows 6h2, 6h3, 6j, 6j2):
every operator's garrisons (`data/garrisons.json` eventType / effectKey / bb / bbStr, run by
`server/sim/content/garrisons/meta.js`) are read as rewards per event (obtain, sale, prep start, prep end, refresh,
price, battle: funds next prep, free refreshes, alliance stacks fixed or per counter of operators obtained, funds spent
or refreshes, operators, items, offers, re-triggers), and the alliances' own buffs (`data/bonds.json`: the obtain
repeat of an active Investor, Foresight's 2 funds per 10 stacks and its 150-stack discount, Marvel's coins). A buy is
valued by what those events pay on her board, in funds: a stack at the game's own fund price of a stack (2 / 10), times
the fielded units it reaches (members and units whose stats scale with that alliance) over the alliance's first
threshold, doubled once the sources she holds reach its next milestone, 0 on an inactive alliance; Foresight's discount
adds its share of what it would save on her buys at her own buy rate. A buy-and-sell (`findCycleCandidate`, the
Investor trade loop, the natural cycle `botPrtsEngine.js` `scoreCycleShopSlot`, which no longer keeps a list of
operators) is taken only when obtain + sale − price is above 0; break-even is refused (Greyy at 2 even under Investor:
Investor repeats obtain traits only, `effectsMeta.js` investRepeat). A unit that supplies stacks every prep
(`stackSupplyPoints`) adds, in buy-score points, those stacks over the preps left at that worth, fully when no other
owned operator supplies the alliance and at 0.35 otherwise, plus the stacks already banked on an alliance it turns on;
the Simple Communicator's read result is valued by the same function, and the Communicator is bought when its best line
beats every operator card she can pay for, net of price (`compareSupplyLines`; with foresight the spending plan's item
line decides, against the same operator's card and the later shops). A battle stack trait counts too (playbook
UV1): one with a per-battle cap and no chance per event at its cap (Degenbrecher's deploy +8, at most 24); any other (no
cap, a chance per event, or a trait handed to the operator in front, `give_garrison_id`) at what one such source gained
in her latest battle (the planner's first rehearsal of this round, else her last real battle; the gain per alliance less
the capped sources' caps, split evenly over the sources that fought: the battle result has no per-unit split), and
before any such battle at one event per freeze supplier on her board (profile table `suppliesStatus`) or one deploy,
times the chance (`botPrtsTraits.js` `recurringSupply`; skill, kill, knock-out and ammo events count 0 until a battle
measures them). `allianceEffectValues` / `allianceGainFor` read an alliance's stack-dependent numbers for a member at her
stack level (`bb` base + per stack × L). Who an effect reaches, its condition and what grows the alliance's own stacks
are not in the data, so they are written down by hand in `botPrtsAllianceTable.js` (one row per alliance of
`data/bonds.json`, each effect with its reach, kind, value form, condition and the sim lines it was read from; a test
keeps the rows, the bb field names and the cited files in step), the one place where per-alliance facts are keyed by id.
`allianceReceived` / `allianceDamageMul` turn a row into the multiplier a unit receives on her board: ATK +% summed,
attack speed over a base of 100, damage multipliers and the arts-taken debuff on its arts share, each effect weighted by
the share its condition holds (a status condition holds when a fielded unit's profile row supplies the status, an item
condition by what the receiving member itself carries). Her board's damage need and a card's damage line take the
measured deals × that multiplier (the table measures operators alone, so this is a first-order correction). A card
that meets a condition for others adds the deals it switches on to the same line (`enablerDeals`: a status gain split
among its suppliers, an item condition by the members its next granted items cover; never its own deals), and as the
first supplier of a status the stacks other units' traits make only then (`stackSupplyPoints` `enables`). Timed effects
(skill start, deploy, ammo, hits) and Kjerag's cold wind are recorded but not valued. Aegir's devour chain (LAY1,
`botPrtsDevour.js`) is read as the sim runs it (members by board position, the column from the left then the higher
row, each marking the operator in front and, through every marked member, the next; a marker gains the marked base ATK
after its percentages and their block counts; each mark costs 5000 less the target's DEF; from 5 members the first 3
members knocked out come back at once: `server/sim/content/bonds/core.js` 402-417, 470-549, 593-637) on the line her
layout copy builds, the most measured deals at the back and a knock-out stacker at the front: a marker's damage factor
× (ATK + gained base ATK) / ATK, a member left down × the share of the battle it is back; her multiplier and the
centerpiece's carriers carry it. Not read: HP a kit gives and a kit's own answer to a lethal loss. Her second alliances are chosen by value (playbook UV19, `botPrtsSecondAlliance.js`; the fixed order and the
owned-count pick are gone): she reads her core alliance's centerpiece (the members she can field, owned or with copies
in the pool, as many by measured deals as the core's highest threshold that fits the board; their arts and skill share
of damage; and what the core itself gives them, read at face value, a stacking buff at its data maximum), then values
each live alliance by what its table effects do for those carriers at the stacks she can make for it. An alliance is an
investment (UV29, `botPrtsStackProjection.js`, arithmetic only): its stacks are projected battle by battle to the boss
round from her stacks now, what her held operators make (board traits only when fielded), the members she would field
(from this prep), their elite forms and the copies she still obtains at the shop odds she models (one roll a prep plus
her own refresh rate, `shopRollChance`, levels to come by `prtsLevelRounds`), the obtain traits on those copies (times
the seat's obtain repeat, the alliance's own repeat once its projection passes the step), stack makers left in the pool
that work off the board (one copy each, by the chance she has seen one), an active alliance's stacks to every active
alliance, and counter traits at her income and her own refresh and buy rates; every stack effect is read at each
battle's projected stacks, each battle left (the boss round's included) weighing the same, and a milestone counts for
the battles past it. A neighbour stack trait (UV30, `botPrtsTraits.js` `neighbourStackTraits`, `SERVER_ADD_BOND_POSITION`:
at the prep start or end, its holder on the board and the operator one tile in front of it, or behind it, along its
facing each add the amount to their own active alliances) also counts for this alliance a prep when another fielded
unit is a member that can stand next to the holder on her deploy map; her layout refinements include one that stands
such a member on the fed tile (`refineNeighbour`). Not projected: strategy and card grants, items that add stacks,
battle traits with no measured gain. ATK and attack speed over what the core already
gives of the same kind, multipliers as they are, the arts-taken debuff on the arts share, SP refunded on skill end as
skill uptime (UV28, `botPrtsSkillUptime.js`: the refund rolls that reach a carrier, Swift's own members below its
40-stack milestone and every operator at it, shorten the charge after each cast; the sim gains no SP while a timed
skill runs and stops at the cost, so a refund of the cost keeps the skill up all the time; the extra share of time in
skill is worth the gap between the carrier's measured damage in skill and out of it, a cast skill's extra casts its
damage per cast less the attack it replaces; passive, toggle and free skills gain nothing; the skill's kind, SP cost,
seconds per cast and natural SP rate come from the profile table's `skillCycle` cell, version 11, and on a table without
it the old reading stands, extra casts on the skill share; the same reading is the `spMul` part of the multiplier a
unit receives, `botPrtsTraits.js` `allianceReceived`, so a Swift member's own buy worth carries it), and, when the core
grows on its members' skill starts, that effect in proportion to the extra casts; DEF / RES ignore as the ratio of each carrier's measured damage curve (profile `vsDef` / `vsRes`) at the lowered
armour of the coming wave and the match's boss leader; an effect whose condition her board cannot meet (a milestone out
of reach, a timed effect) adds nothing. A redeploy is a deploy (UV23): Raid's jump, Resilient's immediate redeploy and
Aegir's free revive are counted in one probe battle per candidate (`botPrtsRedeploy.js`, cached; only when her board
has an effect on deploy). Since UV30 the probe is the round's real battle: built as her rehearsal builds a candidate
(`botPrtsPlacement.js` `prtsLineupBattleOpts`: the field seed, wave and bounties of the round and seat, start effects,
the layers and funds the prep end leaves) with the candidate's lineup laid out by her own layout planner (the base
plan, ties broken without drawing from her decision stream; an operator she does not hold fields a bare copy). It
runs where she runs, on the server or in the host browser's bot Worker, with no frame added; the count is taken from
that base plan, not from the rehearsal's pick. A redeploy the code rolls a chance for is read from the operator's
measured knock-outs and retreats at the projected stacks (UV31, below), and each measurement is kept in her memo (3 preps) so an operator or a prep the
probe did not cover reads the mean. Each redeploy fires what is on deploy again, read at the projected stacks battle by
battle: operator traits that gain stacks a deploy up to their cap (the trait reader reads them by deploys × gain, not
at the cap), the core's ATK per deploy up to its cap at that battle's core stacks plus what these redeploys add it
(Kazimierz: 50% + 1% a stack, so the opening deploys fill it below 110 stacks and only redeploys fill it past), a timed
buff of the core each member deploy restarts only for the part of the battle it would not already cover (Siracusa's
duration grows with its stacks and outlasts the battle at endgame stacks), and Raid's own buff from a jump's landing.
The with/without comparison of UV22 is gone (UV30, the owner's ruling "drop the pair, fix the layout"): a candidate is
worth its structural benefit only (deploy effects and stacks at projected values, the landing buff, the measured
redeploy count). What a jump costs on her board is her layout's job: on her real layouts Raid's members stood on the
lanes' shared tiles near the objective, jumped forward and were knocked out there, and the lanes leaked (Ægir seed 42:
6 leaks against 0 without Raid). The probe runs at most 3 battles per seat and prep (`PROBE_BATTLES_PER_PREP`); a
cached result costs none. With room for two
candidates' outsiders together, neither displaces the other (opportunity cost applies only when they compete for the
slots). The stacks its members make for the core, an obtain-trait repeat on the obtain traits she
will still fire (Investor), and the funds an economy alliance pays on the stacks her sources make (Foresight's discount
at its stack milestone too, read with its 2 members, UV27) count in buy-score points; an economy payout counts its funds
a prep for an anchor and over the preps left for a hyper (UV24). Each outsider (a member that is not a core member)
costs what its own worth falls short of the weakest carrier, its full slot when none of the core's members belongs to
the alliance; a core member of the alliance may take a weak carrier's place for the deals it gives up (UV22). Before the
picks, a benefit of one kind bought with outsider slots that another candidate's outsiders buy more of per slot is
worth nothing (UV22). Every alliance worth more than 0 whose outsiders fit the board slots the core leaves is played,
best first (`seconds` in her state, `second` the first), an anchor's economy-only candidates after the combat ones its
carriers use, last round's picks kept against a challenger within the pivot margin (the funds lost selling the
outsiders of it she owns: shop price less sale price; 0 when she owns none, UV25); the assembling Investor seat still
plays Investor first. Not valued: HP, DEF and revives as survival other than the measured comparison, summons,
control, true damage, a trait granted to another operator (refresh economy and refresh-stacking garrisons are valued since AN4: `e.kind === 'refresh' && e.reach === 'economy'` projects the geometric free-refresh chain `p / (1 - p)` capped at `6x` per refresh and credits refresh-stack garrisons into `kinds.stacks`, keeping pure-economy alliances blocked for leaking anchors under UV32). A `SECOND` trace line states the
centerpiece and each alliance's worth, and the theater lists every second alliance; the best 4 with their worth are
kept for the theater's "her plan" card (`secondWorth`). That card (`public/js/replay/theaterApp.js` `PlanPanel`, data
from `server/match/replayMatchEnv.js` `planCardOf` and the aim's `values` / `funds`, theater only) shows per step her
role and judge order with the leak reading it follows, her core and second alliances, her board needs and the healing
need's source, each card of the shop now with her buy score, the plan's value, the needs it fills and its reason, the
funds her plan holds and for what, the leftover pass and her custom picks. Not valued by this reading:
`valued: false` effects, timed effects other than SP on skill end, DEF / RES ignore, HP and DEF, redeploys and revives,
price-discount economy, Investor's obtain repeat, and alliances counted on elites or on exactly one member.

Since the Slice 1–3b updates (`LAY3`, `UV9`/`HY8`, `UV7`, `SP14`, `AN1`–`AN5`, and `mateClaims`), `prts` also applies the
following native mechanics with zero hard-coded operator, item, alliance, or strategy ids in logic:
- **Native exposure & boss layout (`LAY3`, `botPrtsExposure.js`, `botPrtsPlacement.js`):** all `planLayoutSteps` and boss-helper imports (`leaderChainPlan`, `leaderHoldPlansSteps`, `devourFeedSteps`) are replaced with native `'lay2-soft'`/`'lay2'` route-exposure candidates and native boss hold/chain/devour generators.
- **Immigrant counting (`UV9`/`HY8`, `botPrtsMacro.js`, `botPrtsSecondAlliance.js`, `botPrtsItems.js`, `botPrtsEconomy.js`):** effective membership uses `pieceBonds` with deduplicated native/emblem counts, capped `+1` `MANI` harmony, morph/emblem bridge guarding in `equipDamaztiBridges`, and focus-emblem freezing.
- **Focus discipline (`UV7`, `botPrtsEconomy.js`):** from R5 onward, off-plan splash units pay a slot cost and damped lineup tier score while preserving live engines, needed healers, `saleLockedUids`, morphed immigrants, and `MANI`.
- **Carry-over reserve (`SP14`, `botPrtsMacro.js` `fundsReserveOf`):** returns `0` on R1 (`4g < 5g` capital earns no interest) and past `bossRound`, and flat `1x` interest capital (`5`) across R2–`bossRound`.
- **Anchor core rules (`AN1`–`AN5`, `botPrtsMacro.js`, `botPrtsJudge.js`, `botPrtsAllianceTable.js`, `botPrtsPlacement.js`, `botPrtsEconomy.js`):** `fieldControlSuppressorThreshold` enables conditional `'anchor'` tie-breaks and alternate `supTh - 1` / `supTh` layouts with 1 protected swap-partner outsider (`AN3`); `anchorCoreProfile` reads v11 `prtsUnitRow(gd, id, { round: 7 })` non-`shelter` holders, healers, field control, and unconditional tier-1 survival into a capped `frontlineBonus <= 6` (`AN2`); item-gated cores take a gentle `-6` early anchor nudge unless `bandGrantsMorph`/`hasOwnedMorph` or `>= 3` owned (`AN5`); shared `prtsStabilizeHold` holds expensive `nextLv >= 4` upgrades for `eco1c` (`lp <= 14 && elite < 2`), the R7 `0`-elite L4 anchor trap (`funds - price < 4`), and leaking teammate-risk anchors (`lp <= 20 && elite < 2`), alongside an R5–R10 anchor board-first gate requiring `ownedN >= deployCap` when `prtsTeammateMayLeak` is true (`AN1`).
- **Teammate core claims (`collectPublicTeammateClaims`, `botPrtsMacro.js`):** non-`bandCore` claims require actual commitment (`stripActive || stripCount >= 3 || mateBasesCount >= 3`, ignoring 2-unit filler pairs), give early hyper seats (`m.round < 7`) priority over non-hyper claims unless `stripCount >= 4 || mateLayers >= 25`, and soften R1–R4 `conflictPenalty` from `38` to `14`. A spending plan that
passes a needed new main-alliance member (one she would field, so it raises her count toward the next threshold, or one
that fills a board need the needs reading names), at any price, counts a merge valued by the tier value (no reward read),
in the live shop or a later one, only at what she knows of it: the elite, without the reward points the tier value
assumes (a read merge is the elite plus the pick she read, so an unread one is a read one whose pick is unknown). A
merge she read is compared by its full value (playbook SP18). A strategy whose first qualifying buy of the round is
cheaper (`data/bands.json` `first_buy_in_round_char_price_change`, `prtsPriceToken`) is a token in the plan: its cards
are valued at their price without it, the plan gives it to the picked card it saves most on and buys that card first,
and carries it unused into the shops it peeks. While it is unspent the buy probe (`botPrtsProbe.js` `prtsProbeBuyPick`)
tests no rival of the token's alliance, so a probe never moves the discount off that card; rivals outside the alliance
are tested as before. The same reader finds her re-trigger
engine (rows 8c, 8d; `botPrtsTraits.js` `seatEngine`, `engineBuyValue`, new `botPrtsRetrigger.js`): a re-trigger
source fires other operators' when-obtained traits again, a strategy buff (Suzuran's strategy, `data/bands.json`
`round_start_activate_char_chess_effect_in_board`: at each round start, one fielded operator with an obtain trait, the
rightmost then the lowest) or an operator trait (Suzuran, `garrison_60_a`: at the prep start, the operator one tile in
front; her elite `60_b` the two tiles in front). A target is worth the average firing of the stream its sources give
over the rounds left (`obtainTriggerFunds`): its other obtain rewards as read, and its granted units (× the obtain
repeat, an elite's 2 counted 2, a random grant by the pool's weights, `choices.json` `pools[].weighted`) worth their
shop price plus half a refresh of saved search (bot tuning) while useful: copies that, with the ones she owns, make
whole merges within the stream (each merge also pays a reward offer of tier shop level + 1 at that tier's mean price),
every copy while a per-obtain stack trait on her board counts it, or the first copy of a focus-alliance operator she
lacks; other copies are worth their sale, raised by her funds-spent stack traits. Every owned operator with an obtain
reward is a target (one worth 0 now still beats an empty trigger tile). The engine is each source firing its best
targets every round until the boss round. A buy adds the engine with it less without, in buy-score points, at most the
income she still earns before the boss round: a when-obtained operator better than her current target, a re-trigger
operator by what it would fire on her board, nothing on a seat without a source (there only the one-time obtain reward
counts). A granted item is valued per copy by what it changes on her board (`itemWorthOnBoard`, from the item's
data): an alliance item while that alliance she plays still needs a member per copy, an item that adds the carrier's
other item's alliance while a paired alliance item and a carrier slot wait for it, combat equipment while a fielded
operator has a free slot, economy items by their funds; a copy past that is worth 0 (items cannot be sold). On a seat
with a source the operator she does not own with the highest engine value, among those this match's pool holds, is her
target (`engineTarget`) when she can reach it within 3 rounds (bot tuning): the rounds to level to its tier at her
affordable pace plus the rounds until a shop shows it at the pool's copy-weighted odds with 3 refreshes a round (the
top human seats' hunt rate); a when-obtained operator that would become the engine comes before any re-trigger
operator, which counts only what it would fire today. The target is a snipe in every shop she sees or foresees
(`botPrtsForesight.js` `scoreForesightSlot`, score 104) and, above her shop level and unless a merge she is about to
finish brings that tier as its reward offer, her level target (`engineLevelTarget`, one level a prep, within the
level-up's reserve checks); none while her LP is in danger. A further one is only a later goal (`engineGoal`). The engine's pieces are sale-locked while
it runs (`botPrtsRoles.js` `engineKeepUids`), count in the lineup
(`engineLineupPoints`), and stand where the rules pick them: a constrained layout goes first among the rehearsal
candidates (the engine on the strategy's tile with the tiles its rule would pick earlier left free, each re-trigger
operator one tile behind it facing it), and after the rehearsal role-safe swaps put them there unless her LP is in
danger (`prtsLpDanger`, the hyper demotion's 14 / team 16), when the rehearsed layout stays. The free units are kept at
the prep start when they are merge progress toward an elite she plays and a hand slot is free, else sold before the
buys. Her trace shows one `ENGINE` line per seat and prep. A point no owner took would reach a no-op that only counts the miss
(`m._botSealedMisses`, opt-in for tools and tests); the tests require zero misses. What is still shared with
`bot.js` is neutral: the field model, ranges, DPS maths, layer arithmetic, the layout container, applying a layout and
the layout rehearsal, plus a few layout candidate generators that later packages copy into PRTS's own code
(`crew-docs/PRTS-split-design.md` is the plan). Her focus bond and second alliances come from her own round plan, built
once per prep, never from legacy's `bondPlan`. A human seat handed to the AI (AI 托管) or left behind in a `prts` room is played by
PRTS like a bot seat: the prep preamble builds her plan and protection from the seat as it stands before anything is
sold, and an item a human owns is never destroyed: not to make room, and not by an equip on a full carrier, which
replaces (destroys) one of its items (every PRTS equip goes through `botPrtsHumanItems.js` `prtsEquip`, which refuses
that on a human seat under AI control; there every item of the seat counts as the human's, so the new piece waits in the
hand). Only the game's own rule may still remove one, as the prep deadline would (the temp row resolved before Ready
when no hand slot can be made). The other profiles (`legacy-layered`, `evobot`,
`rlbot`, …) keep legacy underneath and are unchanged.

On wave rounds she reads the coming wave per route and from the sim (`botPrtsWave.js`; DESIGN §6.6): which enemies come
on which lane and when (`prtsWaveRoutes`), and what each does (`prtsEnemyTraits`: one cached probe battle per enemy key,
stage and route records its ranged reach, flying, armour, stealth, unblockable, the areas its attacks and its knock-out
leave with the sim kit's own radius and duration, the statuses it puts on operators, what it spawns; a handbook line
the probe did not show is reported as no geometry and not used). `prtsRefinedPlans` turns it into at most 2 + 5 extra
rehearsal candidates (frail units out of the ranged lanes' reach and off the areas, anti-air on the flyers' lane, the
units behind the blockers off the death areas, stealth coverage, the dealers facing the area enemies' approach); the
rehearsal decides. Her trace shows the read as one `WAVE` line per seat and round. On every board with a fielded
neighbour stack trait one more refined copy (UV30, `refineNeighbour`, right after the first refined copy and the wave
steps) stands the operator of the plan whose alliances active on that board count most (her focus and second
alliances first) on the tile the trait feeds, when it can legally stand there, the displaced operator taking its tile;
with no legal move the holder turns to a better neighbour. It takes the place of a later copy: no candidate count is
raised, and the rehearsal still picks by her judge order. On a board where an active alliance relocates operators by a
jump (a table row with `redeploys.cause` 'jump': Raid) one more copy (UV30, `refineRedeployers`, ahead of the
neighbour copy) applies the owner's rule for such boards: every lane keeps a holder who does not jump, and a jumper
enters the fight by jumping (the sim jumps a member only with no ground enemy in its range, after its skill is ready or
it has not attacked for its idle seconds, and lands it next to one of the most advanced ground enemies wherever it
stands: `server/sim/content/bonds/addon/battle.js` 414-468). LAY1, traced on five real battles: where a jumper stands
does not change its first jump, which comes at its idle time from any tile the wave has not reached by then and lands
at the head of the wave, so only the lane tile it leaves matters. A jumper on a lane whose range the wave reaches no
sooner than its trigger (the spawn times plus the tiles over the enemies' speed × the sim's 0.5 tiles a second per
speed point, `server/sim/ai.js` 891; the idle time, or a measured first cast of a time-charged skill) trades that tile
with a staying blocker off the lanes, the one reaching the lanes least first; a jumper the wave reaches first fights
where it stands like a holder and stays; with no such trade there is no copy (too few staying blockers for the lanes
the jumpers leave). A redeploy after a knock-out or a revive (`cause` 'exit', 'revive': Resilient,
Ægir) is left where her layout puts it: those operators must be in the fight to redeploy at all. UV31 goes further for
the operators whose own knock-out gives stacks (`botPrtsTraits.js` `defeatStackTraits`: an IN_BATTLE trait on
`act1autochess_gar_event_selfdead`, `server/sim/content/garrisons/battle.js` 305-326, no cap per battle in the data):
when an alliance that redeploys a knocked-out ground operator (`cause` 'exit') is active on the plan's board or in her
round plan, one more copy (`refineDefeatStackers`, right after the jumpers' copy) moves each such ground operator
forward on its own lane (else onto the busiest lane no such operator took; routes with the same tiles are one lane) to
the legal tile nearest the spawn, trading places with an operator who then stays behind it; one on a tile several lanes
cross moves only by trading with a blocker, who holds that tile, and with the devour active the devour members stay
(their tiles are the chain). One more copy (LAY1, `refineDevour`, right after it) has the devour members trade member
tiles, each taking its new tile's facing, so the chain ends on the member gaining most and starts with those whose
knock-out costs least or pays, kept only when the devour's worth grows past the profile table's two-decimal
resolution. On a board whose devour is active any refined copy whose devour leaves more operators down at battle start
than the plan's is not offered. The rehearsal judges them all, and no candidate count is raised.

Knock-outs as a resource (UV31, `botPrtsKnockouts.js`). The owner's rule: an operator that gains stacks when knocked
out wants to be knocked out as often as possible, and Resilient brings it back to be knocked out again. Resilient's
immediate redeploy reaches every ground operator of its owner (a melee-position operator, `support` `isGroundOp`) at
`base_prob` + `prob_per_stack` · L, certain from 205 stacks, and from its 3-member tier every operator on the field gains
`sp` on each ground knock-out (`server/sim/content/bonds/addon/battle.js` 592-611); without the roll the game redeploys
a knocked-out operator after its redeploy time (`server/sim/battle/deploy.js` 138, 238-251). The redeploy probe counts
each operator's knock-outs and the mean length of a life that ended in one; the reading fits those lives into the
battle's measured length with the immediate redeploy at each projected battle's chance and the game's own after the
redeploy time (the DP a natural redeploy costs, healing and the HP alliances add are not read). Resilient's redeploys
are that chance × (knock-outs + measured retreats); its SP on a knock-out is SP a second more while each skill charges
(`botPrtsSkillUptime.js` `rate`), read as skill uptime like Swift's refund; the knock-out traits' stacks to Resilient
enter its projection, and those to the core count the knock-outs Resilient adds. A core member whose knock-out feeds the
candidate or the core is fielded in that candidate's probe in place of the weakest carrier that is not a member. Her
own operators lost, in every PRTS order of the layout rehearsal (`losses`, `anchor`, `hyper`, `unite`: the key `lost`
in `server/sim/rehearsal.js` ORDER_KEYS, which used `deaths`), in the pool's ranking, in her buy probes and in her
planner, are one count (`operatorsLost`): her operators still down at the end of the battle (knocked out and not back:
any redeploy brings one back), less her exemption (`botPrtsKnockouts.js` `prtsLossExempt`, sent as `limits.lossExempt`):
every ground operator she holds whose knock-out trait feeds alliances, exempt on a candidate where Resilient is active
at its tier and one of those alliances is active. It is read off the battle itself (`downAtEnd`, `activeTiers`), and a
pooled outcome carries the same two lists, so the server's run, the pool workers and the host's `b.rehearsal` task rank
alike; `perPlayer.deaths` (every knock-out) and the legacy order are untouched. The item
that drains its carrier (`periodic_damage`, `server/sim/content/items/battle.js` 420-424) goes on the stacker it adds the
most stacks to: its maximum HP against the drain over the battle's length gives the knock-outs it adds (with the
carrier's measured life when a probe kept one), with no HP cost counted, and the shop buys it for one at priority 60 +
its tier (`botPrtsItems.js` `drainStackCarrier`).

Her rehearsals are judged by her role (playbook RH2, `botPrtsJudge.js` `prtsJudgeOrder`; `server/sim/rehearsal.js`
orders `anchor`, `hyper`, `boss`). A co-op anchor (support included) ranks fewer counted leaks, then more stacks gained,
then fewer own operators lost (since UV31: still down at the end, less her exemption, above), then the quicker clear; a
hyper (her designated role, before the LP demotion: no LP floor)
ranks more stacks first, then leaks, losses and clear time; a boss round (its round record in the mode data says
`isBoss` or `isHidden`) ranks only the boss pool emptied soonest, then the most leader damage, for either role; solo keeps
the `losses` order. Leader damage and kills rank below those keys, and only an order that ranks leaks first stops a
leaking candidate early, so a hyper's candidates run to their cap. The layout rehearsal, the page's pool, the buy probes
(`prtsProbeCompare`) and the planner use the same order. The planner keeps its weighted score: the criterion an order
ranks first keeps today's weight (a layer 1.4, a leak 12 to 45 by LP), each one below gets a weight whose whole range
stays under one step of the one above, bounded by the battle's enemies and the deploy cap (`prtsCombatWeights`); a hyper
alternative that gains more stacks this round passes the leak gates and needs only the +5 margin, an anchor alternative
never leaks more than the base this round. Her main alliance one member below a threshold she reaches is one lineup candidate (row RH4,
`botPrtsPlacement.js` `buildOneShortLineup`: only when its fielded count is exactly a threshold of `data/bonds.json`, one
member out and her best benched non-member in by her lineup score), on the default and sustain paths, kept among the
candidates the prep's count simulates (`keepCandidate`): no extra battle. When the planner's first rehearsal of the round
(rounds 6 to the boss round) shows her operators knocked out, the damage they took less the healing her units did, per
second, over the profile table's reference healing demand (the band's median of `hps / jobs.heals`) is added to that
round's healing need (`prtsNoteBleed`, `prtsBoardNeedGrades` `bleed`); the part of the heals deficit above the base need
is a buy value (`prtsNeedGain`) and a lineup value (`needLineupPoints`), the base need staying with the healer terms.
Only the HP of the operators that fell counts (`botPrtsPlanner.js` `fallenOperatorHp`: a fallen operator took its HP plus
every heal it received, `sim/attack/health.js` clamps `taken` at the HP left), at most the board's damage taken less its
healing done; the board total alone also counted what the survivors lost and kept standing. A reading carries into the
next rounds at half its weight per round (`BLEED_DECAY`, at most `BLEED_CARRY_ROUNDS` 2 back, bot tuning), so one clean
rehearsal does not bench or sell a healer bought for it; the planner's lookahead battle of the base branch one round on
(no extra battle; a wave the planner builds itself from the next round's composition, so an estimate) adds a reading of
the next round, also at half weight. The need is the largest of those readings. Each reading is one battle, totals over
the board, not per lane; a calm board changes nothing.

PRTS seats tell each other before the battle whether they expect to leak (row RH5, `botPrtsLeakSignal.js`). The
planner's first rehearsal of her board (rounds 6 to the boss round) is her forecast, `ps._botLeakSignal = { round,
leak }`; in a browser-run room her plan batch carries it to the server (about 40 bytes, `botWorld.js`
`encodePlanMemo` / `applyPlanMemo`), before the next seat's snapshot is built. A seat reads a teammate's forecast of this
round only when that teammate is earlier in the seat order, since every run mode plans the seats one at a time in that
order; any other teammate (a later seat, a human, another strategy's bot, an earlier seat that published nothing)
counts by whether its last real battle leaked (`lastResults`), and with no battle yet (round 1) it may leak. So the
reading is the same on the server, in the host's Worker and on its pool, whatever order the seats finish thinking in.
The layout rehearsal's own result is not published: in a browser-run room it ends after the next seat's snapshot. A
designated hyper judges by the stacks-first order only while every anchor teammate (an alive seat that is not a hyper,
a human included) is taken to clear without a leak, else by the anchor order (row RH2). She prepares both layouts from
one rehearsal: it runs every candidate to its end under the hyper order (no early stop, as before) and keeps each
outcome (`RehearsalRun` `outcomes`, the pooled job's `outcomes`), and the layout committed is the pick of the order the
signal calls for when `prepEnd` reads `job.best` (`botPrtsPlacement.js` `prtsPrepareTwoPicks`): a forecast that changes
after her rehearsal switches her to the other prepared layout with no battle more. In a server-run room her rehearsal
stays on the server's thread instead of the host's browser or the room pool, which answer only an index. Her planner and
buy probes read the order when they run. An anchor that hears a teammate will leak expects a unite phase and judges by
the `unite` order: fewer leaks, then fewer own operators lost, then more stacks, then the quicker clear (the planner:
every loss of a full board weighs less than one leak, and an alternative that loses more operators than the base at
equal leaks does not take its place). A boss round keeps the boss order.

Her custom (自选) loadout is drawn per match and seat from one pool (`botPrtsMacro.js` `PRTS_DIY_POOL`, playbook DR7 /
DR7b): her eight picks (Logos left the pool on the owner's decision of 2026-12-20), each with its module and the skill
agreed with the owner (one fixed skill, or two drawn at even odds from the match seed on the pick's own stream,
`deriveSeed(seed, 'prts-diy:<operator>')`, so no shop, meta or bot stream moves), and the slots the profile table
measures it in (every pick at least one tier 6 slot; Talulah, Kal'tsit Esperanta, Clementia and Angelina the Mellow
Wish both). `prtsDiyRanked` orders the picks by the profile table's lane damage at the skill drawn (`jobs.dealsRank`,
last band, elite form, the row of the pick's highest-tier measured slot that the table holds; single target breaks
ties; the pool order without a table), and `prtsDiyLoadout` lets the team's PRTS seats (the bot seats of a squad
playing the same strategy) draft them in a snake order from a seed-drawn first seat over the tactic's slots (`prts`:
the two tier 6 slots): never an operator twice in a loadout (one owned operator fills one slot, shared/diy.js
`validateDiyPicks`), at most one pick per core alliance. The match's bans steer the draft (the owner's decision of
2026-12-20: the bans come from the seed). `MatchCore.js` draws them from the seed's setup stream (`pool.js`
`drawDisabledBonds` on `rngSetup`) just before it asks the bot seats for their loadouts, and `prtsDiyPicksFor` passes
`disabledBonds` + `staticInactiveBonds` on. A pick is banned when every core alliance it has is off, or every
alliance it has (the game then gives it no stock, `player/diy.js` `buildDiyStock`); a pick of 协防 alone is never
banned. A seat takes the best fitting pick that is neither banned nor held by a teammate, then a pick with no core
alliance a teammate holds (the game allows a shared pick: each player has a stock of its own), then any pick that is
not banned, then what is left. With nothing banned this is the draft of before on the `prts` slots. A pick goes to a
slot the table measured it in when one is free, since the table keys a pick by its slot. The same seed, seat, team and
bans give the same loadout. A setup reroll in the briefing (`setupVote.js` `completeSetupReroll`) draws new bans but
keeps every loadout, a human's as well. A human seat, under AI 托管 or not, keeps the picks it brought (only bot seats
are asked at setup, `MatchCore.js`). The skill in use is in the record (`setup.diy`), the theater's seat table
("S2" / "S3"), the botbench rows (`diy`) and the sweep summary's custom pick table (`botbench-earlymid.mjs`
`renderDiyPicks`).

Her co-op role follows the strategy each seat holds, not the seat number or the pick order (`botPrtsRoles.js`
`prtsTeamRoles`). Each strategy has a hyper affinity, the share of top 10% human teams' seats holding it that played
hyper (`HYPER_AFFINITY`: Jessica 84, Muelsyse 77, Suzuran and Du Yaoye 73, Cannot 67, Justin Jr. 50, Paganini and
Emperor 40; Touch 0; an unlisted strategy 10). Touch seats play support; the other AI seats are ranked by affinity,
then by whether the strategy's own alliance is a hyper focus (Yan, Kjerag, Arcane: +1; Sargon, Laterano, Siracusa: -1),
then by the lower seat, and the first N of them play hyper, the rest anchor. The hyper count is not fixed (the owner's
call, 2026-12-19): by default (`prtsHyperMode` 'auto', `prtsAutoHyperSlots`) it is how many strategies in the team
are really suited to carry, at least one, at most two. A seat is carry-suited when its affinity × its worth under the
bans reaches `CARRY_SUITED_AFFINITY`, the two-thirds line (bot tuning: at least two in three top 10% seats holding the
strategy played hyper; unbanned that keeps exactly Jessica, Muelsyse, Suzuran, Du Yaoye and Cannot, since no strategy
with 4 seats or more lies between Justin Jr. 50 and Cannot 67). The carry-suited AI seats play hyper, at most 2 in all
with the humans holding a hyper-leaning strategy (affinity 60 or more, each assumed to play hyper); with no such human
the best-ranked AI seat plays hyper even below the line, as a team needs a carry. A lone AI seat beside humans plays
hyper only when no human holds a hyper-leaning strategy; two AI seats or more always keep an anchor (a Touch seat counts
as it). With the forced switch (`prtsHypers` 1 or 2, `prtsHyperSlots`) the count is that target with no human or one
human, with two humans or more the target less the hyper-leaning humans, and the same lone-seat and anchor rules. The
map reads public state only (strategies, who plays each seat, alive, bans), so every seat's view computes the same one,
and a seat handed to the AI changes it. With Investor and Visionary both banned every seat anchors; the LP demotion of
`effectivePrtsRole` still applies. Her own strategy pick (`pickPrtsBand`, `prtsPickWantsHyper`) follows the same rule:
in the auto mode she takes a hyper-leaning strategy (Suzuran, Jessica, Muelsyse, Du Yaoye, Cannot) only while no
strategy the team holds, human or AI, is carry-suited, else an anchor pick, so her own 4-PRTS draft ends with one
carry, Touch and two anchors, while a lineup that already holds two carry strategies plays two hypers; with a forced
target she fills its hyper slots with hyper-leaning strategies first. With two PRTS seats or more the team's first anchor pick takes Touch when it is
selectable and no seat (human or AI) holds it (`shouldDraftTeamMedic`; the owner's call, 2026-12-19, after the team
without it cleared the first area in 48 % of the lead's sweep matches against 75 % with it [unverified]): the hyper picks always come
first, so Touch never takes a hyper slot, and the shuffled draft order, not the seat number, decides which seat it is;
the later anchor picks take the best anchor-leaning strategy. A lone AI seat beside humans takes Touch only beside
fragile human strategies, and a seat gone before its pick still drafts Touch while nobody holds it.

She reads the match's bans before she picks (`botPrtsDraft.js` `prtsBandWorth`). The drawn bans are public by then:
they are drawn at match setup and shown in the briefing (`m.public.drawnDisabledBonds`) before the strategy draft. A
strategy's worth under the bans has two parts, half each (bot tuning). The effect part comes from the data. A buff
that names an alliance the bans remove (`bbStr.bond` / `bond_id`, `gd.bandBondIds`) makes the strategy worth 0, and
she does not draft it (Sciurus with Kjerag banned). A chess-pool grant is worth what the pool still gives over what it
gives unbanned: price × the copies an elite stands for, plus a hyper seat's engine-bridge bonus while an economy
alliance of the operator stays open. A ban can raise this: with Laterano, Durable, Arcane and Precision banned,
Paganini's tier 4+ Laterano grant can only be Executor the Ex Foedere. Laterano alone leaves four operators,
copy-weighted. An empty pool grants nothing (`rollPool` returns null). A re-trigger strategy is worth the engine stream
it can still run from an empty early seat: each round, the best when-obtained operator her reachability rule reaches by
then (Suzuran: Flametail is Kazimierz only, so with Kazimierz banned the stream falls to x0.72). The alliance part is the
share of the alliances top-10% human seats played the strategy with, round-13 focus (`BAND_FOCUS_PRIOR`, shrunk by 4
pseudo-seats, plus 4 for each alliance its effect names), that the bans leave. It is compared with what an ordinary draw
of the difficulty leaves and capped at 1, so only a draw that hits those alliances harder than usual lowers it. Her
pick score loses (1 − worth) × 100 within its role class, and the team's hyper ranking (`prtsTeamRoles` option
`bandFactor`, used by `prtsRoleOf`) multiplies each strategy's affinity by its worth, so a crippled strategy does not
keep a hyper slot ahead of a healthy one. With no ban touching a strategy, its score is as before. Her trace shows one
`draft:` line listing the strategies the bans moved.

Tuning switch for sweeps: the Match option `prtsHypers` (1 or 2 forces the team's hyper target that both the role map
and her pick read; `tools/botbench.mjs --prts-hypers 1|2|auto`, the `botbench-matrix` workflow's `prts_hypers` input;
`botPrtsRoles.js` `prtsHyperMode`). Absent, `auto` or any other value plays the default auto mode: live rooms, the
host-browser copy of a match and the theater never set it.
A measurement switch beside it: the Match option `prtsHyperJudge` (`tools/botbench.mjs --prts-hyper-judge
signal|anchor|always`, the workflow's `prts_hyper_judge` input) judges a designated hyper by the anchor order
(`'anchor'`) or by the stacks-first order whatever her anchors signal (`'always'`, the default before row RH5)
everywhere the order is read (the layout rehearsal and the page's pool, the buy probes, the planner's weights and leak
gates; `botPrtsJudge.js` `prtsHyperJudge`); her role, picks and every other hyper rule stay, and only the default keeps
two prepared layouts. It travels in the bot world (`botWorld.js` `MATCH_FIELDS`), so the planner's shadow reads it too.
Absent, `'signal'` or any other value plays the default (the signal decides); live rooms never set it.

An override belongs to the seat number, not to who sits there: an AI teammate and a human under AI takeover on that
seat both play it, as both play `SP_BOT_STRATEGY` on a seat without one. Every hook of a seat (band and card
picks, private bounty choices, both prep stages, plugin offers and the bounty estimate shown to an advisor) comes
from the same strategy. Without overrides, every seat uses the one match strategy object, as before.

When the default or any seat selects `external`, the match creates one external host with the one `SP_EXTERNAL_AI_*`
configuration, shared by every external seat. Only seats whose strategy is `external` ask it, and
`SP_EXTERNAL_AI_SEATS`, when set, still narrows them: an external seat outside that list plays the legacy hooks
`external` inherits. Startup validates the external configuration when any seat selects it. A release package maps
`external` back to `legacy` for each seat and logs the one ignore line (§35.66).

Test input journals record the resolved strategy ID as `init.options.botStrategy`, rather than serializing hooks.
Replay uses that ID, or `legacy` for older journals without it, regardless of the replay host's environment.
A match with seat overrides also records `init.options.botStrategySeats` (`{ "1": "ioleta" }`, resolved IDs); a
journal without the field, including every older one, replays without overrides.
An unavailable recorded ID fails explicitly. A custom definition must be registered under the same ID and run
with the same code to be replayed. Prep generators and rehearsal jobs retain the journal's slice step counts.
External journals additionally record replies / failure outcomes and non-secret adapter limits; replay disables
transport IO and feeds the recorded intents through the same validation path.

```powershell
$env:SP_BOT_STRATEGY = 'my-bot'
$env:SP_BOT_STRATEGY_SEATS = '1:ioleta'   # optional: seat 1 plays ioleta, the other seats my-bot
npm start
node tools/matchrun.mjs --bot my-bot --mode coop --players 4 --seed 7 --check
node tools/botbench.mjs --bot legacy --configs solo:HARD --seed 7 --seeds 10 --json .cache/legacy.json
node tools/botbench.mjs --bot my-bot --configs solo:HARD --seed 7 --seeds 10 --json .cache/my-bot.json
node tools/botbench.mjs --compare .cache/legacy.json .cache/my-bot.json
```

Create `.cache/` first. The tools explicitly default to `legacy`; their `--bot` option chooses a registered ID.
They read neither `SP_BOT_STRATEGY` nor `SP_BOT_STRATEGY_SEATS` and have no per-seat option.
Botbench records the implementation ID and uses its bounty estimator. Its solo `--band ID` option overrides only
the opening `pickBand` hook; it leaves `gd.bandIds()` and `gd.bandBondIds()` unchanged, including the bands available
to later game effects. Previously, `--band` replaced `gd.bandIds()` with `[ID]` and `gd.bandBondIds()` with `[]`,
restricting the entire match's band catalogue and bypassing the picker's inactive-bond filtering. These are different
experiments: old and new `--band` results are not directly comparable, even with the same seed (the forced hook also
skips the original picker's RNG draw). Regenerate both comparison runs with this version.
Keep seeds, difficulty and rehearsal counts
identical in comparisons; use `--jobs 1` for timing, since parallel load inflates the timings.

终极 (ABYSS) is the hard target for both kinds of seat (history §35.62): compare with
`node tools/botbench.mjs --configs solo:ABYSS,coop4:ABYSS --seeds 20 --seed 1 --json …`, and keep FUNNY / NORMAL /
HARD from getting worse (`--configs solo:FUNNY,solo:NORMAL,solo:HARD,coop4:FUNNY,coop4:NORMAL,coop4:HARD --seeds 10`).
A win is clearing the round-14 Final Assault (`victory`); round 15 is the optional Hidden Core. An `external` seat in
plan mode runs the legacy executor with the plan's weights, so a legacy change moves plan seats too: since §35.62 the
plan's primary core bond is legacy's focus, and legacy lineups can field a 6-member core bond.
Since §35.63 legacy also levels to L5 at R9 and L6 at R11, trades 获得时 layer units (`tradeOnce`), commits to a
6-member core (`coreGap`), values a healer from R5 and spends expiring funds on refreshes (`spendDown`). Since §35.64
a boss round rehearses the same layout variants against the already-planned wave, on `deriveSeed(0xA11CE, fa:round:seat)`,
for the visible countdown (`faRehearsalTicks`); counted leaks still rank first. 终极 needs 100
seeds per mode to separate such rules from noise (seeds 1–40 to develop, the rest to check), and a per-match "share of
the leader pool" (0 before the Final Assault, 1 for a win) moves long before the win count does.

The match harness accepts `botStrategy` objects, so an implementation can be tested before registration. See
[`bot-strategies.test.js`](../test/match/bot-strategies.test.js) for real draft, sliced prep, personal-choice and
failure-cleanup tests; the existing delegated-rehearsal tests exercise the unchanged default path. Test legal actions
and actual effects as well as scores. Follow [CONTRIBUTING](../CONTRIBUTING.md): run related tests, full CI and Golden
before a PR; a framework-only change must leave all legacy Golden scenarios unchanged.

## Opt-in Russell procurement

`ioleta` prefers available `band_ioleta` at the opening; its other-band prep is legacy. It adds no exclusions for
Goliath or Dobermann. Procurement uses the shared prep executor once, with an explicit policy passed through
economic contexts. Placement scoring and the rehearsal budget retain their existing defaults.

[ASSUMED] The policy targets staged core merges, substitutes available Arcane/Swift bonds when core bonds are
disabled, and stops pursuing completed elites. L1 relaxes at R6 and exits at R7; L2 exits at R9 and L3 at R11.
Every upgrade still requires the actual price. Affordable core merges and their rewards precede upgrades.
Equipment yields to search only with room, a remaining refresh and enough money for refresh plus a target.
Shown cards retain the engine's overdraw semantics; future searches read public stock. Real PlayerState return
values govern success, and equipment uses the room's morph-slot rules.

The committed plan is JSON-safe `player.botStrategyState.ioleta.plan`, recomputed at prep entry using that seat's
previous plan. A fresh match/player has fresh state. Offline journal replay records the registered strategy ID
and regenerates the state from inputs; pre-framework journals select legacy explicitly. A journal recorded with a
`botStrategy` object replays through the strategy registered under its ID, so it replays only when that ID is
registered with the same code (see above). Snapshot consumers must copy the namespace
alongside player state when restoring mid-match.

For independent local placement comparisons, compose the explicit actions:

```js
import { arrangeSteps, contactCandidatePlansSteps } from '../server/match/bot.js';
import { createIoletaPrepSteps } from '../server/match/botIoleta.js';
import { getBotStrategy } from '../server/match/botStrategies.js';

const combined = {
  id: 'ioleta-contact', base: getBotStrategy('ioleta'),
  ...createIoletaPrepSteps({
    arrangeSteps: (m, ps, options = {}) => arrangeSteps(m, ps,
      { ...options, candidatePlans: contactCandidatePlansSteps }),
  }),
};
// new Match({ ...matchOptions, botStrategy: combined });
```

The registered `ioleta` strategy selects procurement alone; measurements are in the
[strategy summary](research/bot-strategies-summary.md).

## #673 compatibility audit (2026-10-18)

The registered Russell definition passes through createBotRegistry → defineBotStrategy. The resulting frozen
object has exactly the five hooks above; pickCard and bountyKillChance inherit the legacy function references.
Match resolves one strategy object for all AI and autoplay seats. Russell procurement branches on each player's
bandId inside the prep hooks; mutable plans live on that player. Per-seat strategy selection is a proposal.

The current contact implementation enters arrangeSteps → createRehearsalSteps and uses the existing job and
scheduler lifecycle. The optional adaptive strategy retains synchronous iterators, delegate forwarding,
job.run(budget, control), pending/done handling, takeover, cancellation and prepEnd cleanup. Apply identical
deterministic stopping rules in server and browser rehearsal. The current protocol accepts candidate indices
0–7. Any expansion must respect that limit or explicitly update and test the protocol.

Audit coverage includes registered hook inheritance, a single Match containing AI and human takeover seats,
one pair of purchasing passes per prep, non-Russell fallback, replay, contact delegation and real Worker
completion/timeout/cancellation.

Audit validation: targeted integration and documentation tests 67/67; real Chrome rehearsal Worker tests 3/3
with zero skipped; changed tests pass lint. Runtime code is unchanged by this audit.

## Optional adaptive strategies (P4)

Two registered strategies share one map-independent placement search (`botAdaptive.js`):

| ID | Opening band | Procurement | Placement |
|---|---|---|---|
| `adaptive` | legacy picker | legacy | adaptive search |
| `ioleta-adaptive` | prefers Russell (as `ioleta`) | Russell procurement for Russell seats, legacy otherwise | adaptive search |

Select `SP_BOT_STRATEGY=adaptive` (or `ioleta-adaptive`) or `opts.botStrategy`. `adaptive` is placement-only: its
base is legacy, so it inherits the legacy band picker, pickCard and bountyKillChance and builds its prep from legacy
procurement with the adaptive `arrangeSteps`. `ioleta-adaptive` takes ioleta as base and composes Russell procurement
once with the same placement. A Match still shares one frozen strategy across AI and autoplay seats; the shared
executor runs one procurement sequence (the usual two purchasing passes), then rehearses and finishes.

[ASSUMED] Candidate order: the fixed-three contact list as a prefix, remaining legacy geometry variants, then contact
repairs of the remaining variants, deduplicated by unit/tile/direction and capped at eight. Every candidate uses
current routes, legal tiles and attack ranges. No taught map profile participates. Rehearsal disabled/one candidate
keeps the configured off/single behavior. Boss and hidden geometry retain their existing fallback.

[ASSUMED] Search always considers the initial three distinct candidates when available. It expands while none of
the completed, error-free, non-synthetic `cleared` results has zero counted personal leaks. Natural timeout,
forced/capped, failed, missing and synthetic results cannot certify zero. A total of six per-candidate tick caps is
a strict bound, checked on every tick; a partially evaluated candidate cannot displace a completed candidate.
The usual beaten-candidate pruning and score/tie ordering remain. The old taught implementation used twelve caps
of total tick allowance, checked between candidates; twelve was not its candidate count. This version deliberately
registers six strict caps and at most eight candidates, within the existing choice 0–7 protocol.

Optional `limits: { stage, tickBudget }` travels with b.rehearsal to the production Worker. Both paths construct
RehearsalRun with the same limits. A takeover starts the same deterministic run from the same specs. Job state,
synchronous generators, delegate forwarding, run(budget, control), per-call replay counts (`spent`), pending/done,
cancellation and prepEnd remain on the existing lifecycle. Total ticks use a separate `totalTicks` counter.
Worker diagnostic stats stay inside the page; the C2S response remains taskId plus choice/error.

`test/match/ioleta-adaptive-ws-delegation.browser.test.js` (`SIM_E2E=1`, `CHROME_PATH`) runs this path over a real
websocket: startServer configured only by `SP_BOT_STRATEGY=ioleta-adaptive` and `SP_BOT_REHEARSAL=host`, a co-op
room with three AI seats, and the production Worker in headless Chrome answering, staying silent (timeout takeover) or
holding its result back (cancellation of a running task). The host's socket is a Node ws client bridged to the page;
the game UI is not part of it.

`test/match/bot-strategies-scenarios.test.js` runs every registered strategy through a four-seat co-op match to its
end under the engine audit (联防 helpers, shared pool and equipment stock, AI 托管, boss round, Final Assault) and
through a gameplay-plugin room, whose rehearsal stays on the server. Measured strength and compute cost, with the
configuration, seeds, version and commands to reproduce them, are in the
[strategy summary](research/bot-strategies-summary.md).

Legacy and adaptive prep retain §35.63 `spendDown` between advisor spending and freezing, without another yield.
[ASSUMED] Ioleta procurement owns its refresh budget and omits that legacy sweep. Framework by @HankDUMPLINGZhong; strategies by @Lidong1793.
