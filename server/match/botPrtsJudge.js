// server/match/botPrtsJudge.js — (fork) PRTS's judge order by role (crew-docs/PRTS-playbook.md row RH2): which order
// ranks the outcomes of her rehearsals this prep, for the layout rehearsal (server/sim/rehearsal.js RehearsalScore), the
// buy probes (botPrtsProbe.js) and the planner's combat term (botPrtsPlanner.js).
//
//   boss round (the round's data flag isBoss / isHidden, data/config.json modes[].rounds): 'boss', either role: the
//            boss pool emptied soonest, then the most leader damage, nothing else;
//   co-op hyper (her designated role, before the LP demotion: "Trust the anchors", no LP floor): 'hyper', more layers
//            gained, then fewer leaks, fewer own operators lost, the quicker clear;
//   co-op anchor (and support): 'anchor', fewer leaks, then more layers gained, fewer own operators lost, the quicker
//            clear;
//   solo: 'losses', the order every PRTS seat had before (nobody else holds the lane in solo).
//
// Measurement switch for sweeps: the Match option `prtsHyperJudge` 'anchor' (tools/botbench.mjs --prts-hyper-judge) judges
// a designated hyper by the 'anchor' order (prtsHyperJudge below); everything else about her hyper role stays. Default
// 'hyper' (absent, or any other value: live rooms never set it).
//
// The anchor's "fewest own losses when a unite phase is coming" (above the layers) is not split out: a unite phase (联防,
// server/match/unite.js planUnite) runs after the normal combats only when an alive seat leaked and another was perfect,
// which depends on the teammates' battles of this round; she cannot know it at prep time.
//
// Pure ESM (browser Worker safe): no Node APIs.

import { designatedPrtsRole } from './botPrtsRoles.js';

/** Frozen rehearsal limits per order: no adaptive stop, no tick budget (the pool takes them, botRehearsalPool.js). */
const LIMITS = Object.freeze(Object.fromEntries(['losses', 'anchor', 'hyper', 'boss']
  .map((order) => [order, Object.freeze({ stage: 0, tickBudget: 0, order })])));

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
 * The order a designated hyper is judged by in this match: the measurement switch `m.prtsHyperJudge` (Match option
 * `prtsHyperJudge`, set by sweeps) 'anchor', else 'hyper' (the default; absent or any other value).
 * @param {any} m
 * @returns {'hyper' | 'anchor'}
 */
export function prtsHyperJudge(m) {
  return m?.prtsHyperJudge === 'anchor' ? 'anchor' : 'hyper';
}

/**
 * The judge order of this seat this prep (see the header): 'boss' | 'hyper' | 'anchor' | 'losses'.
 * @param {any} m @param {any} ps
 */
export function prtsJudgeOrder(m, ps) {
  if (prtsBossRound(m, ps)) return 'boss';
  if (m?.isSolo) return 'losses';
  return designatedPrtsRole(m, ps) === 'hyper' ? prtsHyperJudge(m) : 'anchor';
}

/**
 * The rehearsal limits of a PRTS rehearsal of this seat this prep: the judge order by role (prtsJudgeOrder).
 * @param {any} m @param {any} ps
 * @returns {{ stage: number, tickBudget: number, order: string }}
 */
export function prtsRehearsalLimits(m, ps) {
  return LIMITS[prtsJudgeOrder(m, ps)];
}

/**
 * The weights of the planner's combat term per judge order (botPrtsPlanner.js computeBranchTotal), for one rehearsed
 * battle: per layer gained, per counted leak, per own operator lost, for the quicker clear (times the share of the time
 * limit left unused, 0..1) and per kill. The criterion an order ranks first keeps today's weight (`layer`: the planner's
 * own per-layer weight; `lpPenalty`: its per-leak penalty by LP); each criterion below it gets a weight whose whole range
 * stays under one step of the criterion above, from the battle's own bounds: counted leaks and kills at most the
 * battle's enemies (`enemies`), losses at most the deploy cap (`deployCap`), the unused share at most 1. So inside the
 * combat term the order is strict; the planner's economy terms still add to it (its gates keep the first criterion
 * strict against the base branch). 'losses' returns today's weights (kills 0.5, no losses or clear-time term).
 * @param {string} order
 * @param {{ layer: number, lpPenalty: number, enemies: number, deployCap: number }} bounds
 * @returns {{ layer: number, leak: number, death: number, quick: number, kill: number }}
 */
export function prtsCombatWeights(order, { layer, lpPenalty, enemies, deployCap }) {
  if (order !== 'anchor' && order !== 'hyper') return { layer, leak: lpPenalty, death: 0, quick: 0, kill: 0.5 };
  const foes = Math.max(0, Number(enemies) || 0);
  const cap = Math.max(0, Number(deployCap) || 0);
  // hyper: every counted leak of the battle together weighs less than one layer
  const leak = order === 'hyper' ? layer / (foes + 2) : lpPenalty;
  // the criterion above the losses: the leaks for a hyper, the layers for an anchor
  const above = order === 'hyper' ? leak : layer;
  // every loss of a full board together weighs less than one step of the criterion above, one more step left for the rest
  const death = above / (cap + 2);
  // the quicker clear and the kills share that last step: the clear up to half of it, all kills under the other half
  const quick = death / 2;
  const kill = death / (2 * (foes + 1));
  return { layer, leak, death, quick, kill };
}
