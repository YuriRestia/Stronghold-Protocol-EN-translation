// server/match/botPrtsSkillUptime.js — what SP refunded on skill end is worth to one operator, as skill uptime
// (PRTS playbook UV28).
//
// The owner's reading (2026-12-20): most of an operator's power sits in the seconds its skill is active, followed by a
// long recharge; SP refunded when the skill ends brings the next cast sooner, and with enough of it the skill is up
// nearly all the time. So the worth is the extra share of time in skill times the gap between the operator's output
// with the skill active and without it.
//
// The sim rules this reads (server/sim/skills.js):
//   - SP is not gained while a duration / ammo / toggle skill runs (gainSp: `this.active && this.isTimed`), so a timed
//     skill's cycle is its duration plus the charge time after it; a refund on skill end shortens the charge only;
//   - SP stops at the cost once every charge is full (gainSp: the surplus is lost), so a refund counts up to the cost;
//     with more than one charge each cast still spends the cost, so the long-run refund a cast can use is the cost too;
//   - a skill with no SP cost never recharges, a passive one has no SP, a toggle one ends only on death (no refund);
//   - an instant / charge cast with no attack of its own waits one attack interval before the next (activate,
//     `nextCastAt`, GitHub #298), and a cast that is the next attack waits for that attack: one attack interval at least;
//   - automatic casts of an official MANUAL skill wait AUTO_OP_COOLDOWN after the previous cast (skills.js `manual`,
//     `opReadyAt`; server/sim/constants.js).
// The refund rolls are the alliance table's (botPrtsAllianceTable.js kind 'sp', form 'prob': a chance of SP on each
// skill end), independent of each other (server/sim/content/bonds/addon/battle.js: one rng roll per effect).
//
// The cycle facts are measured (data/prts-unit-profiles.json version 11 `skillCycle`, botPrtsUnitProfile.js
// skillCycleOf: the kind, SP cost, charges, seconds active per cast and the natural SP rate the damage probe saw,
// whatever the SP type). A row without them returns null here: the caller keeps its reading without the model.
// Steady state (renewal): uptime = E[active seconds] / E[cycle]; casts per second = 1 / E[cycle]. The opening charge
// (initial SP, first cast) is the same with or without the refund and is left out.
//
// No alliance, operator or skill is named in this file.

import { AUTO_OP_COOLDOWN } from '../sim/constants.js';

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Sim kinds a refund on skill end can shorten the cycle of (skills.js `isTimed` and the instant family). */
const TIMED_KINDS = Object.freeze(['duration', 'ammo']);
const CAST_KINDS = Object.freeze(['instant', 'charges']);
/** The most refund rolls enumerated (2^n outcomes); a table row has two at most. */
const MAX_ROLLS = 6;

/**
 * The outcomes of independent refund rolls `rolls` ([{ p, sp }]: chance p of sp SP on one skill end) for a skill of SP
 * cost `cost`: [{ prob, sp }] with sp the SP the cast can use, min(Σ hits, cost). Rolls with no chance or no SP are
 * dropped; beyond MAX_ROLLS the rest are ignored.
 */
export function refundOutcomes(rolls, cost) {
  const live = (rolls || [])
    .map((r) => ({ p: Math.max(0, Math.min(1, num(r?.p))), sp: Math.max(0, num(r?.sp)) }))
    .filter((r) => r.p > 0 && r.sp > 0)
    .slice(0, MAX_ROLLS);
  let out = [{ prob: 1, sp: 0 }];
  for (const r of live) {
    const next = [];
    for (const o of out) {
      next.push({ prob: o.prob * (1 - r.p), sp: o.sp });
      next.push({ prob: o.prob * r.p, sp: o.sp + r.sp });
    }
    out = next;
  }
  return out
    .filter((o) => o.prob > 0)
    .map((o) => ({ prob: o.prob, sp: Math.min(Math.max(0, num(cost)), o.sp) }));
}

/** Expected SP a cast can use from `rolls` (E[min(Σ hits, cost)]). */
export function expectedRefund(rolls, cost) {
  return refundOutcomes(rolls, cost).reduce((s, o) => s + o.prob * o.sp, 0);
}

/**
 * The cycle facts of a profile row (data/prts-unit-profiles.json through botPrtsUnitProfile.js prtsUnitRow), or null
 * when the row has no `skillCycle` cell (a table older than version 11, or a unit with no skill). When a `duration`
 * skill row omits a measured `dur`, falls back to `rec.skill.duration` when available.
 */
export function skillCycleFacts(row, rec = null) {
  const c = row?.skillCycle;
  if (!c || typeof c !== 'object') return null;
  const kind = String(c.kind ?? '');
  const rawDur = num(c.dur);
  const dur = rawDur > 0
    ? rawDur
    : (kind === 'duration' && num(rec?.skill?.duration) > 0 ? num(rec.skill.duration) : 0);
  return {
    kind,
    spType: String(c.spType ?? ''),
    cost: num(c.cost),
    charges: Math.max(1, num(c.charges, 1)),
    manual: !!c.manual,
    castAttack: !!c.castAttack,
    dur,
    spRate: num(c.spRate),
    atkRate: num(c.atkRate),
    dps: num(row.dps),
    dpsIn: num(row.dpsInSkill),
    dpsOut: num(row.dpsOutSkill),
    perCast: num(row.skillDmgPerCast),
    hps: num(row.hps),
    hpsIn: num(row.hpsInSkill),
    hpsOut: num(row.hpsOutSkill),
  };
}

/**
 * The steady cycle of a skill with facts `f` under refund `rolls`: { timed, cycle (expected seconds per cast), uptime
 * (share of time in skill, timed kinds), castsPerSec }, or null when a refund cannot change it (passive, toggle, no
 * SP cost, no measured charge rate or duration, a kind the sim does not refund). UV31: `rate` SP a second more while the
 * skill charges (SP an event of the battle gives every operator on the field; gainSp drops it while a timed skill runs,
 * skills.js:373, so it adds to the charge rate only).
 */
export function skillCycle(f, rolls = [], { rate = 0 } = {}) {
  if (!f || !(f.cost > 0) || !(f.spRate > 0)) return null;
  const timed = TIMED_KINDS.includes(f.kind);
  if (!timed && !CAST_KINDS.includes(f.kind)) return null;
  if (timed && !(f.dur > 0)) return null;
  const active = timed ? f.dur : 0;
  // the shortest cycle the sim allows: a timed skill's own duration; a cast one attack interval; a MANUAL skill's
  // automatic operation cooldown
  let floor = active;
  if (!timed && f.atkRate > 0) floor = Math.max(floor, 1 / f.atkRate);
  if (f.manual) floor = Math.max(floor, AUTO_OP_COOLDOWN);
  let cycle = 0;
  const charge = f.spRate + Math.max(0, num(rate));
  for (const o of refundOutcomes(rolls, f.cost)) {
    cycle += o.prob * Math.max(floor, active + (f.cost - o.sp) / charge);
  }
  if (!(cycle > 0)) return null;
  return { timed, cycle, uptime: timed ? active / cycle : 0, castsPerSec: 1 / cycle };
}

/**
 * What refund `rolls` add to a unit with cycle facts `f`, relative to its measured steady-state output: { damage (extra
 * damage over its steady-state damage per second, falling back to `dps`), heal (extra healing over steady-state
 * healing for timed skills, or cast share for charge/instant skills), utility (relative uptime or cast gain for
 * non-DPS support/control skills), casts (extra casts over the casts without), uptime: [without, with], refund
 * (expected SP a cast uses) }.
 * Timed: (uptime with − without) × (output in skill − out of it); a skill whose output in skill is lower adds nothing.
 * Cast kinds: extra casts per second × the damage per cast, less the normal attack the cast takes the place of (a cast
 * that is the next attack). Null without facts (the caller's reading without the model); zeros when the refund cannot
 * change the cycle. UV31: `rate`, SP a second more while charging (skillCycle), read the same way.
 */
export function skillUptimeGain(f, rolls, { rate = 0 } = {}) {
  if (!f) return null;
  const zero = { damage: 0, heal: 0, utility: 0, casts: 0, uptime: [0, 0], refund: 0 };
  const before = skillCycle(f, []);
  const after = skillCycle(f, rolls, { rate });
  if (!before || !after) return zero;
  const out = {
    ...zero,
    casts: Math.max(0, before.cycle / after.cycle - 1),
    uptime: [before.uptime, after.uptime],
    refund: expectedRefund(rolls, f.cost),
  };
  if (before.timed) {
    const more = Math.max(0, after.uptime - before.uptime);
    const baseDps = before.uptime * f.dpsIn + (1 - before.uptime) * f.dpsOut;
    const dpsDenom = baseDps > 0 ? baseDps : f.dps;
    if (dpsDenom > 0) out.damage = (more * Math.max(0, f.dpsIn - f.dpsOut)) / dpsDenom;
    const baseHps = before.uptime * f.hpsIn + (1 - before.uptime) * f.hpsOut;
    const hpsDenom = baseHps > 0 ? baseHps : f.hps;
    if (hpsDenom > 0) out.heal = (more * Math.max(0, f.hpsIn - f.hpsOut)) / hpsDenom;
  } else {
    if (f.dps > 0) {
      const attack = f.castAttack && f.atkRate > 0 ? f.dpsOut / f.atkRate : 0;
      const net = Math.max(0, f.perCast - attack);
      out.damage = (Math.max(0, after.castsPerSec - before.castsPerSec) * net) / f.dps;
    }
    if (f.hps > 0 && f.hpsIn > f.hpsOut) {
      const skillHealShare = Math.max(0, Math.min(1, (f.hps - f.hpsOut) / f.hps));
      out.heal = out.casts * skillHealShare;
    }
  }
  out.utility = before.timed
    ? (before.uptime > 0 ? Math.max(0, after.uptime / before.uptime - 1) : 0)
    : out.casts;
  return out;
}

/**
 * The refund rolls of the table effects `effects` that reach a unit: [{ p, sp }] from each effect of kind 'sp', form
 * 'prob' with its share `share` (reach × condition, 0..1) folded into the chance. `valueOf(e)` is the effect's chance
 * at the stacks read (bb base + perStack · L), `spOf(e)` its SP (bb[e.params.sp]).
 */
export function refundRolls(effects, { shareOf, valueOf, spOf }) {
  const out = [];
  for (const e of effects || []) {
    if (e?.kind !== 'sp' || e.form !== 'prob') continue;
    const share = Math.max(0, Math.min(1, num(shareOf(e))));
    const p = Math.max(0, Math.min(1, num(valueOf(e))));
    const sp = num(spOf(e));
    if (share > 0 && p > 0 && sp > 0) out.push({ p: p * share, sp });
  }
  return out;
}
