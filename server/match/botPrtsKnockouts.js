// server/match/botPrtsKnockouts.js — PRTS reads knock-outs as a resource (playbook UV31).
//
// The owner's rule (2026-12-20): an operator that gains alliance stacks when it is knocked out wants to be knocked out as
// often as possible, and an alliance that redeploys a knocked-out operator at once brings it back to be knocked out
// again; with enough stacks the chance is certain. The mechanics, from the sim and the data:
//   - stacks on the holder's own knock-out: an IN_BATTLE trait with key act1autochess_gar_event_selfdead
//     (server/sim/content/garrisons/battle.js:305-326: `death` with reason 'killed'), bond_add_count stacks to each listed
//     alliance that is active, no cap per battle in the data (botPrtsTraits.js defeatStackTraits);
//   - the immediate redeploy: an alliance table row whose `redeploys.cause` is 'exit' (botPrtsAllianceTable.js): every
//     ground operator of the owner (support isGroundOp: a MELEE-position operator, server/sim/content/support/index.js:257)
//     knocked out or retreating is redeployed at once, free, where it lies, with the chance min(1, bb[base] +
//     bb[perStack] · L) (server/sim/content/bonds/addon/battle.js:593-611);
//   - an item that drains its carrier: the `periodic_damage` buff, bb.damage true damage a second to the carrier while it
//     is deployed (server/sim/content/items/battle.js:420-424); a carrier it finishes is knocked out ('killed').
//
// The knock-out count of one battle is read from the real-battle probe (botPrtsRedeploy.js: the game second of an
// operator's lives, `life`). A first-order reading of the battles to come (expectedKnockouts): every life of the operator
// lasts that long, a knock-out is followed by the immediate redeploy with the chance p and otherwise by the game's own
// redeploy after the operator's redeploy time (deploy.js:138, :238-251), and the battle (its measured length) holds the
// lives that fit; E[redeploys the alliance makes] = p · E[knock-outs]. Healing on the operator, the HP an alliance adds,
// the DP a natural redeploy costs and a wave thinned by earlier lives are not in it.
//
// No alliance, operator or item is named in this file. Pure ESM (browser Worker safe), arithmetic only.

import { ALLIANCE_TABLE, allianceRow } from './botPrtsAllianceTable.js';
import { prtsState } from './botPrtsMacro.js';
import { defeatStackTraits } from './botPrtsTraits.js';
import {
  activeTiers,
  downAtEnd,
  LOSS_EXEMPT_GATES_MAX,
  LOSS_EXEMPT_UNITS_MAX,
  operatorsLost,
} from '../sim/rehearsal.js';

/** The item buff that drains its carrier (server/sim/content/items/battle.js:420 BY_BUFF.periodic_damage). */
const DRAIN_BUFF = 'periodic_damage';

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * Expected knock-outs of one operator in a battle of `seconds` when each of its lives lasts `life` seconds and a
 * knock-out is followed by an immediate redeploy with chance `p` (header). With `respawn` (its redeploy time, record
 * stats.respawnTime: server/sim/battle/deploy.js:138 starts that timer on every knock-out and :238-251 redeploys it on
 * its rest tile when the timer is done) the operator also comes back without the roll, after that wait: the k-th
 * knock-out falls at k · life + (k − 1) · (1 − p) · respawn on average, so E = floor((seconds + g) / (life + g)) with
 * g = (1 − p) · respawn (the DP a natural redeploy costs is not read). Without `respawn` (null) a knock-out the roll
 * misses ends the operator's battle: Σ_{i<n} p^i with n = floor(seconds / life). 0 when a life outlasts the battle or
 * no life is known.
 */
export function expectedKnockouts(life, seconds, p, respawn = null) {
  if (!(life > 0) || !(seconds > 0) || life > seconds) return 0;
  const n = Math.floor(seconds / life);
  const q = Math.max(0, Math.min(1, num(p)));
  if (q >= 1) return n;
  if (respawn != null && Number.isFinite(respawn) && respawn >= 0) {
    const g = (1 - q) * respawn;
    return Math.max(1, Math.floor((seconds + g) / (life + g)));
  }
  // a geometric sum: (1 − q^n) / (1 − q)
  let s = 0;
  let t = 1;
  for (let i = 0; i < n; i++) { // loop-cap: n = floor(seconds / life), a battle's lives
    s += t;
    t *= q;
    if (t < 1e-9) break;
  }
  return s;
}

/**
 * The redeploy chance of an 'exit' alliance `bondId` at `layers` stacks (its table row's base + perStack · L, at most
 * 1), or 0 when its row has no exit redeploy.
 */
export function exitChance(gd, bondId, layers) {
  const rd = allianceRow(bondId)?.redeploys;
  if (!rd || rd.cause !== 'exit' || !rd.base) return 0;
  const bb = gd.bond(bondId)?.bb || {};
  return Math.min(1, num(bb[rd.base]) + (rd.perStack ? num(bb[rd.perStack]) * Math.max(0, num(layers)) : 0));
}

/**
 * The alliance of `bonds` (a computeBonds result or ps.bonds) that redeploys a knocked-out ground operator ('exit'),
 * active at the tier its row needs: { id, tier, layers } or null. Ties: the higher tier, then the id (deterministic).
 */
export function activeExitAlliance(bonds) {
  let best = null;
  for (const [id, b] of Object.entries(bonds || {})) {
    if (!b?.active) continue;
    const rd = allianceRow(id)?.redeploys;
    if (!rd || rd.cause !== 'exit' || num(b.tier) < num(rd.tier, 1)) continue;
    if (!best || num(b.tier) > best.tier || (num(b.tier) === best.tier && id < best.id)) {
      best = { id, tier: num(b.tier), layers: num(b.layers) };
    }
  }
  return best;
}

/**
 * Stacks one knock-out of `rec` gives, per alliance it lists that is active in `active` (a Set or a predicate): Map<bond
 * id, stacks>. Empty without a knock-out trait.
 */
export function defeatGains(gd, rec, active) {
  const has = typeof active === 'function' ? active : (id) => !!active?.has?.(id);
  const out = new Map();
  for (const t of defeatStackTraits(gd, rec)) {
    for (const b of t.bonds) if (has(b)) out.set(b, (out.get(b) || 0) + t.perKo);
  }
  return out;
}

/** True when `rec` holds a knock-out stack trait (any alliance). */
export function isDefeatStacker(gd, rec) {
  return defeatStackTraits(gd, rec).length > 0;
}

/** The HP a second item `itemRec` drains from its carrier (its periodic_damage buff's bb.damage), 0 for none. */
export function drainPerSecond(itemRec) {
  let d = 0;
  for (const b of Array.isArray(itemRec?.buffs) ? itemRec.buffs : []) {
    if (b?.bbStr?.key === DRAIN_BUFF) d += Math.max(0, num(b.bb?.damage));
  }
  return d;
}

/**
 * The knock-outs a drain of `drain` HP a second adds to an operator of `hp` maximum HP in a battle of `seconds` with
 * redeploy chance `p` (header): its lives last at most hp / drain (and at most `life`, its measured life without the
 * item, when it has one), so E[knock-outs](min) − E[knock-outs](life). { with, without, added }.
 */
export function drainKnockouts({ hp, drain, seconds, p, life = null, respawn = null }) {
  const without = life != null ? expectedKnockouts(life, seconds, p, respawn) : 0;
  if (!(hp > 0) || !(drain > 0)) return { with: without, without, added: 0 };
  const drained = hp / drain;
  const w = expectedKnockouts(life != null ? Math.min(life, drained) : drained, seconds, p, respawn);
  return { with: w, without, added: Math.max(0, w - without) };
}

/** The alliances whose table row redeploys a knocked-out ground operator ('exit'), with the tier the row needs. */
function exitGates() {
  return Object.keys(ALLIANCE_TABLE).sort()
    .filter((id) => ALLIANCE_TABLE[id]?.redeploys?.cause === 'exit')
    .map((id) => [id, Math.max(1, Number(ALLIANCE_TABLE[id].redeploys.tier) || 1)])
    .slice(0, LOSS_EXEMPT_GATES_MAX);
}

/**
 * UV31: seat `ps`'s loss exemption for her rehearsals and her planner (server/sim/rehearsal.js isLossExempt, read by
 * operatorsLost): `gate` the exit alliances with their tier; `units` every operator she holds (board, hand, temp: a
 * candidate may field any of them) that such an alliance brings back (a ground operator, support isGroundOp: MELEE
 * position) and whose knock-out trait feeds alliances (defeatStackTraits), with those alliances. The battle decides the
 * rest per candidate: the exemption holds where a gate alliance is active at its tier and one of the operator's fed
 * alliances is active, the rule of her layout copy (planDefeatStackers). By uid, at most LOSS_EXEMPT_UNITS_MAX; null
 * when she holds no such operator (nothing to send).
 */
export function prtsLossExempt(gd, ps) {
  const gate = exitGates();
  if (!gate.length) return null;
  const pieces = [
    ...(ps?.board?.values?.() || []),
    ...(Array.isArray(ps?.hand) ? ps.hand : []),
    ...(Array.isArray(ps?.temp) ? ps.temp : []),
  ];
  const units = new Map();
  for (const p of pieces) {
    if (p?.kind !== 'chess' || !Number.isSafeInteger(p.uid)) continue;
    const rec = gd.chess(p.id);
    if (rec?.position !== 'MELEE') continue;
    const feeds = [...new Set(defeatStackTraits(gd, rec).flatMap((t) => t.bonds))].sort();
    if (feeds.length) units.set(p.uid, feeds);
  }
  if (!units.size) return null;
  const list = [...units].sort((a, b) => a[0] - b[0]).slice(0, LOSS_EXEMPT_UNITS_MAX);
  return { gate, units: list };
}

/**
 * UV31: her own operators lost in a finished `battle` (`playerId`'s): the rehearsal's own count (server/sim/rehearsal.js
 * operatorsLost over downAtEnd and activeTiers) with her exemption (prtsLossExempt), so her planner and her rehearsals
 * count by one function.
 */
export function prtsOperatorsLost(battle, playerId, exempt) {
  return operatorsLost(downAtEnd(battle, playerId), activeTiers(battle, playerId), exempt);
}

/** Bot tuning: the measured lives a seat keeps (one per operator base, the latest probe's). */
const LIVES_KEEP = 16;

/**
 * Keeps the measured life of each operator base of `lives` (Map<chess id, life seconds>) in the seat's memo
 * (prtsState `koLives`: { [base]: life }), the oldest dropped past LIVES_KEEP: what an item reading may read without a
 * battle of its own (drainStackGain).
 */
export function noteKnockoutLives(gd, ps, lives) {
  const st = prtsState(ps);
  const keep = st.koLives && typeof st.koLives === 'object' ? st.koLives : {};
  for (const [id, life] of lives) {
    if (!(life > 0)) continue;
    const base = gd.baseIdOf(id);
    delete keep[base];
    keep[base] = life;
  }
  const keys = Object.keys(keep);
  for (let i = 0; i < keys.length - LIVES_KEEP; i++) delete keep[keys[i]];
  st.koLives = keep;
}

/**
 * UV31, step 5: the alliance stacks a battle a drain item `itemRec` (drainPerSecond) adds on carrier `piece` of seat
 * `ps`: the knock-outs it adds (drainKnockouts: the drain against the record's maximum HP, stats.maxHp, over the battle's
 * length, at the exit alliance's chance at its stacks now, with the carrier's measured life when a probe kept one) ×
 * the stacks a knock-out gives (defeatGains, to the alliances active on her board and the exit alliance). Only while an
 * exit alliance is active (activeExitAlliance) or in her round plan, and for a ground operator it brings back; 0
 * otherwise. The battle's length: the mean of the exit alliance's measured battles (her redeploy memo `s`), else the
 * round's time limit (m.wave.timeLimit, waves.js gd.combatTimeLimit). The HP the drain costs is the point here, so
 * nothing is taken off for it. { stacks, added, seconds }.
 */
export function drainStackGain(m, ps, gd, piece, itemRec) {
  const zero = { stacks: 0, added: 0, seconds: 0 };
  const drain = drainPerSecond(itemRec);
  if (!(drain > 0) || piece?.kind !== 'chess') return zero;
  const rec = gd.chess(piece.id);
  if (!rec || rec.position !== 'MELEE') return zero;
  const st = prtsState(ps);
  const bonds = ps.bonds || {};
  const active = activeExitAlliance(bonds);
  const planned = [st.focus, ...(Array.isArray(st.seconds) ? st.seconds : [])]
    .find((id) => id && allianceRow(id)?.redeploys?.cause === 'exit') || null;
  const exitId = active?.id || planned;
  if (!exitId) return zero;
  const gains = defeatGains(gd, rec, (b) => !!bonds[b]?.active || b === exitId);
  let per = 0;
  for (const v of gains.values()) per += v;
  if (!(per > 0)) return zero;
  const kept = (st.redeployMemo?.[exitId]?.w || []).map((x) => x?.s).filter((s) => s > 0);
  const seconds = kept.length ? kept.reduce((s, x) => s + x, 0) / kept.length : num(m?.wave?.timeLimit);
  const life = num(st.koLives?.[gd.baseIdOf(piece.id)], 0) || null;
  const p = exitChance(gd, exitId, num(ps.layers?.[exitId]));
  const k = drainKnockouts({ hp: num(rec.stats?.maxHp), drain, seconds, p, life, respawn: respawnSeconds(rec) });
  return { stacks: k.added * per, added: k.added, seconds };
}

/** An operator record's redeploy time in seconds (stats.respawnTime, deploy.js:138), or null without one. */
export function respawnSeconds(rec) {
  const v = rec?.stats?.respawnTime;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
