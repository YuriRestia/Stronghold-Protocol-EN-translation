// server/match/botPrtsJudge.js — (fork) PRTS's judge order by role (crew-docs/PRTS-playbook.md row RH2): which order
// ranks the outcomes of her rehearsals this prep, for the layout rehearsal (server/sim/rehearsal.js RehearsalScore), the
// buy probes (botPrtsProbe.js) and the planner's combat term (botPrtsPlanner.js).
//
//   boss round (the round's data flag isBoss / isHidden, data/config.json modes[].rounds): 'boss', either role: the
//            boss pool emptied soonest, then the most leader damage, nothing else;
//   co-op hyper (her designated role, before the LP demotion: "Trust the anchors", no LP floor): 'hyper', more layers
//            gained, then fewer leaks, fewer own operators lost, the quicker clear, only while every anchor teammate is
//            taken to clear without a leak (row RH5's signal, botPrtsLeakSignal.js prtsAnchorsQuiet); otherwise 'anchor';
//   co-op anchor (and support): 'anchor', fewer leaks, then more layers gained, fewer own operators lost, the quicker
//            clear; when a teammate is taken to leak (a unite phase may come: 联防, server/match/unite.js planUnite runs
//            when an alive seat leaked and another was perfect) 'unite', fewer leaks, then fewer own operators lost, more
//            layers gained, the quicker clear;
//   solo: 'losses', the order every PRTS seat had before (nobody else holds the lane in solo).
//
// The hyper prepares both layouts from one set of rehearsals (prtsTwoPicks): her layout rehearsal runs every candidate to
// its end under the 'hyper' order and keeps each outcome, and the layout committed is the pick of the order the signal
// calls for at that moment (botPrtsPlacement.js prtsPrepareTwoPicks). Her planner and buy probes read the order when they
// run.
//
// Measurement switch for sweeps: the Match option `prtsHyperJudge` (tools/botbench.mjs --prts-hyper-judge) 'anchor'
// judges a designated hyper by the 'anchor' order, 'always' by the 'hyper' order whatever the signal (the stacks-first
// order before row RH5); everything else about her hyper role stays. Default: the signal decides (absent, or any other
// value: live rooms never set it).
//
// Pure ESM (browser Worker safe): no Node APIs.

import { pieceBonds } from './bondsMeta.js';
import { fieldControlSuppressorThreshold } from './botPrtsAllianceTable.js';
import { prtsLossExempt } from './botPrtsKnockouts.js';
import { gdOf, prtsState } from './botPrtsMacro.js';
import { designatedPrtsRole } from './botPrtsRoles.js';
import { prtsAnchorsQuiet, prtsTeammateMayLeak } from './botPrtsLeakSignal.js';

/** Frozen rehearsal limits per order: no adaptive stop, no tick budget (the pool takes them, botRehearsalPool.js). */
const LIMITS = Object.freeze(Object.fromEntries(['losses', 'anchor', 'hyper', 'boss', 'unite']
  .map((order) => [order, Object.freeze({ stage: 0, tickBudget: 0, order })])));

/**
 * The planner's penalty per counted leak by her LP (bot tuning, unchanged: botPrtsPlanner.js planner gate; the second
 * alliance reading converts a measured leak with it too, botPrtsSecondAlliance.js survivalPoints).
 * @param {any} ps
 */
export function prtsLpPenalty(ps) {
  const lp = Number(ps?.lp) || 0;
  return lp <= 16 ? 45 : lp <= 22 ? 25 : 12;
}

/**
 * Whether this round is a boss round: its round record in the mode data says isBoss or isHidden (the Final Assault and the
 * Hidden Core); without a record, the mode's bossRound / hiddenRound.
 * @param {any} m @param {any} [ps]
 */
export function prtsBossRound(m, ps = null) {
  const gd = ps?.gd || m?.gd;
  if (!gd || !Number.isInteger(m?.round)) return false;
  const cfg = typeof gd.roundCfg === 'function' ? gd.roundCfg(m.round) : null;
  if (cfg) return !!(cfg.isBoss || cfg.isHidden);
  return m.round === gd.bossRound || m.round === gd.hiddenRound;
}

/**
 * How a designated hyper is judged in this match, the measurement switch `m.prtsHyperJudge` (Match option
 * `prtsHyperJudge`, set by sweeps): 'anchor' (always the anchor order), 'always' (always the hyper order), else 'signal'
 * (the default; absent or any other value): the hyper order while her anchors are taken to clear without a leak.
 * @param {any} m
 * @returns {'signal' | 'anchor' | 'always'}
 */
export function prtsHyperJudge(m) {
  const v = m?.prtsHyperJudge;
  return v === 'anchor' || v === 'always' ? v : 'signal';
}

/**
 * The judge order of this seat this prep (see the header): 'boss' | 'hyper' | 'anchor' | 'unite' | 'losses'. A seat's
 * signal is read at the moment of the call (botPrtsLeakSignal.js).
 * @param {any} m @param {any} ps
 */
export function prtsJudgeOrder(m, ps) {
  if (prtsBossRound(m, ps)) return 'boss';
  if (m?.isSolo) return 'losses';
  if (designatedPrtsRole(m, ps) === 'hyper') {
    const judge = prtsHyperJudge(m);
    if (judge === 'anchor') return 'anchor';
    if (judge === 'always') return 'hyper';
    return prtsAnchorsQuiet(m, ps) ? 'hyper' : 'anchor';
  }
  if (prtsTeammateMayLeak(m, ps)) {
    // AN3: a seat focused on a field-control suppressor (e.g. cold/freeze storm at tier 2) with at least th - 1 unique
    // members keeps 'anchor' so leaks remain #1 while 0-leak clears break ties by stack gain rather than own losses.
    const gd = gdOf(m, ps);
    const focus = prtsState(ps)?.focus;
    const supTh = focus ? fieldControlSuppressorThreshold(gd, focus) : 0;
    if (supTh >= 2) {
      const ownedBases = new Set();
      for (const p of (typeof ps?.allChess === 'function' ? ps.allChess() : [])) {
        if (p?.kind !== 'chess') continue;
        if (ps.find?.(p.uid)?.area === 'temp') continue;
        if (pieceBonds(gd, p, m.rules).includes(focus)) {
          ownedBases.add(gd.baseIdOf(p.id));
        }
      }
      if (ownedBases.size >= supTh - 1) return 'anchor';
    }
    return 'unite';
  }
  return 'anchor';
}

/**
 * Whether this seat prepares two layouts from one rehearsal this prep (row RH2): a designated co-op hyper on a wave round
 * whose order follows the signal (the switch at its default).
 * @param {any} m @param {any} ps
 */
export function prtsTwoPicks(m, ps) {
  return !!m?.wave && !m.isSolo && !prtsBossRound(m, ps) && designatedPrtsRole(m, ps) === 'hyper'
    && prtsHyperJudge(m) === 'signal';
}

/**
 * The rehearsal limits of a PRTS rehearsal of this seat this prep: the judge order by role (prtsJudgeOrder). A seat with
 * two prepared layouts (prtsTwoPicks) rehearses under the 'hyper' order, which stops no candidate early, and keeps every
 * outcome (`outcomes`, a fresh array per rehearsal: RehearsalRun fills it, a pooled job keeps its own).
 * @param {any} m @param {any} ps
 * @returns {{ stage: number, tickBudget: number, order: string, outcomes?: any[] }}
 */
export function prtsRehearsalLimits(m, ps) {
  // UV31: her loss exemption (botPrtsKnockouts.js prtsLossExempt) rides with the limits on every route a rehearsal
  // takes (the server's run, the pool, the host's b.rehearsal task); absent when she holds no knock-out stacker
  const exempt = prtsLossExempt(gdOf(m, ps), ps);
  if (prtsTwoPicks(m, ps)) {
    return { stage: 0, tickBudget: 0, order: 'hyper', outcomes: [], ...(exempt ? { lossExempt: exempt } : {}) };
  }
  const base = LIMITS[prtsJudgeOrder(m, ps)];
  return exempt ? Object.freeze({ ...base, lossExempt: exempt }) : base;
}

/**
 * The weights of the planner's combat term per judge order (botPrtsPlanner.js computeBranchTotal), for one rehearsed
 * battle: per layer gained, per counted leak, per own operator lost, for the quicker clear (times the share of the time
 * limit left unused, 0..1) and per kill. The criterion an order ranks first keeps today's weight (`layer`: the planner's
 * own per-layer weight; `lpPenalty`: its per-leak penalty by LP); each criterion below it gets a weight whose whole range
 * stays under one step of the criterion above, from the battle's own bounds: counted leaks and kills at most the
 * battle's enemies (`enemies`), losses at most the deploy cap (`deployCap`), the unused share at most 1. So inside the
 * combat term the order is strict; the planner's economy terms still add to it (its gates keep the first criterion
 * strict against the base branch). 'losses' returns today's weights (kills 0.5, no losses or clear-time term). 'unite'
 * (leaks, own losses, layers, clear time): the leak keeps today's penalty, every loss of a full board together weighs less
 * than one leak, the layers keep the planner's weight and the clear and kills share one step under a layer, as for an
 * anchor; the layers' range has no bound from the battle, so own losses outrank them through the planner's gate (an
 * alternative that loses more operators than the base at equal leaks does not take its place), not through the weights.
 * @param {string} order
 * @param {{ layer: number, lpPenalty: number, enemies: number, deployCap: number }} bounds
 * @returns {{ layer: number, leak: number, death: number, quick: number, kill: number }}
 */
export function prtsCombatWeights(order, { layer, lpPenalty, enemies, deployCap }) {
  if (order !== 'anchor' && order !== 'hyper' && order !== 'unite') return { layer, leak: lpPenalty, death: 0, quick: 0, kill: 0.5 };
  const foes = Math.max(0, Number(enemies) || 0);
  const cap = Math.max(0, Number(deployCap) || 0);
  // hyper: every counted leak of the battle together weighs less than one layer
  const leak = order === 'hyper' ? layer / (foes + 2) : lpPenalty;
  // the criterion above the clear time: the leaks for a hyper (the losses between them), the layers otherwise
  const above = order === 'hyper' ? leak : layer;
  // every loss of a full board together weighs less than one step of the criterion above it (unite: one leak), one more
  // step left for the rest
  const step = above / (cap + 2);
  const death = order === 'unite' ? lpPenalty / (cap + 2) : step;
  // the quicker clear and the kills share that last step: the clear up to half of it, all kills under the other half
  const quick = step / 2;
  const kill = step / (2 * (foes + 1));
  return { layer, leak, death, quick, kill };
}
