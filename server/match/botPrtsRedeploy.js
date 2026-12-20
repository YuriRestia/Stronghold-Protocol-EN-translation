// server/match/botPrtsRedeploy.js — PRTS measures how often an alliance redeploys her operators (playbook UV23).
//
// A redeploy fires the battle's `deploy` hook again (server/sim/battle/deploy.js:76, `initial: false`), so every
// effect on deploy fires once more: Kazimierz's ATK per deploy up to its cap per battle, operator traits that gain
// stacks on deploy up to their cap per battle (act2autochess_gar_event_onstart). Raid's jump, Resilient's immediate
// redeploy and Ægir's free revive cause redeploys (botPrtsAllianceTable.js `redeploys`), but the code gives no count
// per battle for any of them: a jump needs a member idle with no enemy in range, the others a knock-out or a retreat,
// and how often that happens depends on the battle. So the count is measured, in the style of botPrtsWave.js
// prtsEnemyTraits: one probe battle of the coming wave against the lineup she would field, the alliance active at the
// tier and stacks she would play it at, counting each operator's deploys with `initial: false`.
//
// The probe's layout (no layout planner runs here): melee operators on the ground lanes' tiles nearest the objective,
// the others on the legal tiles nearest a lane (a deploy map tile of their class), each facing the lanes' gates. It is a
// measurement of the alliance's mechanics on a plausible board, not her real layout; her rehearsal still picks that.
//
// The same battle also counts what the owner's ruling on jumping and redeploys is about (playbook UV22: "they can catch
// leaks, their HP gets refreshed"): the counted leaks, her own operators knocked out, and each operator's exits (a
// knock-out, retreat or merchant withdrawal: the events Resilient's chance rolls on, addon/battle.js:594). Run once more
// with the alliance off (`without`, the same lineup; the caller passes no jumpers, so the layout is the one she would
// play without a jump), the difference is what the alliance's movement and redeploys are worth in leaks and losses;
// botPrtsSecondAlliance.js converts it with the judge's weights.
//
// Cost: one battle of the round's wave, at most its time limit, per (round, stage, wave, alliance, tier, stacks,
// lineup, with or without), cached per data source (at most PROBE_CACHE_MAX entries; the oldest is dropped), and at
// most PROBE_BATTLES_PER_PREP battles per seat and prep (a cached result costs none; past the budget the caller reads
// what earlier preps measured). Only an alliance whose table row has `redeploys` is probed (botPrtsSecondAlliance.js
// decides). A match whose battle class is not the sim (tests' FakeBattle) measures nothing: the result is null and the
// redeploys read as unmeasured (0). Pure ESM (browser Worker safe): no Node APIs.

import { canPlace, legalTiles, placeClass, tileKey } from './board.js';
import { prtsWaveRoutes } from './botPrtsWave.js';
import { TICK } from '../sim/constants.js';
import { GEO } from '../../shared/constants.js';

/** Bot tuning: the probe battle's seed (any fixed value: the probe must be deterministic). */
const PROBE_SEED = 1;
/** Bot tuning: cached probe results per data source (botPrtsWave.js PROBE_CACHE_MAX is 512 for one battle per enemy). */
const PROBE_CACHE_MAX = 256;
/** Bot tuning: game seconds past the wave's time limit the loop may run (rehearsal.js caps at the limit + 5 s). */
const PROBE_SLACK_SECONDS = 5;

/**
 * Bot tuning: the most probe battles one seat runs in one prep (the reading before UV22's comparison probed at most
 * one battle for each of the three alliances with redeploys in the table; the comparison keeps that bound).
 */
export const PROBE_BATTLES_PER_PREP = 3;
/** Exits of an operator the sim's redeploys answer (addon/battle.js:594 INDOM_EXITS). */
const EXIT_REASONS = new Set(['killed', 'retreat', 'merchant']);

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Per data source: probe key → result (insertion order = age). */
const cache = new WeakMap();
/** Per seat: { round, used } probe battles of its current prep. */
const budgets = new WeakMap();
/** Probe battles run since the module loaded (a test counter, never read by a decision). */
let battlesRun = 0;

/** Probe battles `ps` ran in round `round`'s prep (0 for another round). */
export function prtsProbeBattles(ps, round) {
  const b = budgets.get(ps);
  return b && b.round === round ? b.used : 0;
}

/** Probe battles run since the module loaded (tests compare it before and after a reading). */
export function prtsProbeBattlesRun() {
  return battlesRun;
}

/** True while `ps` may run one more probe battle this prep (and counts it). */
function takeBattle(ps, round) {
  let b = budgets.get(ps);
  if (!b || b.round !== round) {
    b = { round, used: 0 };
    budgets.set(ps, b);
  }
  if (b.used >= PROBE_BATTLES_PER_PREP) return false;
  b.used++;
  battlesRun++;
  return true;
}

/** What prtsRedeployProbe returns when the seat's budget for this prep is spent. */
export const PROBE_SKIPPED = Object.freeze({ skipped: true });

const parseKey = (k) => k.split(',').map(Number);

/** Chebyshev distance from tile `k` to the nearest tile of `lane` (Infinity without one). */
function laneDistance(k, laneKeys) {
  const [r, c] = parseKey(k);
  let best = Infinity;
  for (const t of laneKeys) {
    const [tr, tc] = parseKey(t);
    best = Math.min(best, Math.max(Math.abs(tr - r), Math.abs(tc - c)));
  }
  return best;
}

/**
 * The probe's units on her deploy map (header): the jumpers first (`jumpers`: the operators an alliance relocates by a
 * jump, addon/battle.js:414-468, which jumps only a member with no enemy in range) on the legal tiles farthest from
 * the lanes, as a player stands them to jump; then melee on lane tiles from the objective end; then the rest on the
 * legal tiles nearest a lane, reading order on ties. A unit with no free legal tile is left out.
 */
function probeUnits(m, ps, ids, jumpers = new Set()) {
  const gd = m.gd;
  const map = typeof ps?.deployMap === 'function' ? ps.deployMap() : null;
  if (!map) return [];
  const lanes = prtsWaveRoutes(m).filter((l) => !l.fly);
  const laneKeys = [...new Set(lanes.flatMap((l) => l.tiles))];
  const nearGoal = lanes.flatMap((l) => l.tiles.slice().reverse());
  const gateCol = lanes.length ? parseKey(lanes[0].gate)[1] : 0;
  const taken = new Set();
  const out = [];
  const recs = ids.map((id, i) => ({ id, i, rec: gd.chess(id) })).filter((x) => x.rec);
  // jumpers first, then melee units take the lane tiles, so a ranged unit never takes a blocker's tile
  const rank = (x) => (jumpers.has(x.id) ? 0 : placeClass(ps, x.rec) === 'melee' ? 1 : 2);
  recs.sort((a, b) => (rank(a) - rank(b)) || (a.i - b.i));
  for (const { id, rec } of recs) {
    const pos = placeClass(ps, rec);
    let tile = null;
    if (jumpers.has(id)) {
      const free = legalTiles(map, pos).map(([r, c]) => tileKey(r, c)).filter((k) => !taken.has(k));
      free.sort((a, b) => laneDistance(b, laneKeys) - laneDistance(a, laneKeys));
      tile = free[0] || null;
    } else if (pos === 'melee') {
      tile = nearGoal.find((k) => !taken.has(k) && canPlace(map, pos, ...parseKey(k))) || null;
    }
    if (!tile) {
      const free = legalTiles(map, pos).map(([r, c]) => tileKey(r, c)).filter((k) => !taken.has(k));
      free.sort((a, b) => laneDistance(a, laneKeys) - laneDistance(b, laneKeys));
      tile = free[0] || null;
    }
    if (!tile) continue;
    taken.add(tile);
    const [row, col] = parseKey(tile);
    out.push({ uid: out.length + 1, kind: 'chess', chessId: id, row, col, dir: gateCol < col ? 'LEFT' : 'RIGHT', items: [] });
  }
  return out;
}

/**
 * Redeploys per battle of each operator of `ids` (chess ids she would field) with alliance `bondId` active at `tier`
 * and the bonds of `bonds` ({ [bondId]: { count, active, tier, layers } }, the alliance and her core), measured in
 * one probe battle of the coming wave (header). `jumpers`: the ids an alliance that jumps relocates (stood off the
 * lanes). `without`: the same battle with `bondId` taken out of `bonds` (the same layout, the jumpers still stood off
 * the lanes). Returns { units: Map<chess id, { redeploys, firstAt, exits }>, seconds (the battle's length), leaks
 * (counted), lost (own operators knocked out), measured: true }; null when no probe can run (no wave, no sim battle,
 * nothing placed); PROBE_SKIPPED when the seat's budget for this prep is spent. `firstAt`: the game second of its first
 * redeploy, null without one; `exits`: its knock-outs, retreats and withdrawals.
 */
export function prtsRedeployProbe(m, ps, { bondId, ids, bonds, jumpers = [], without = false }) {
  const gd = m?.gd;
  const wave = m?.wave;
  if (!gd || !wave || !Array.isArray(wave.spawns) || !wave.spawns.length || typeof m.newBattle !== 'function') return null;
  const fielded = { ...(bonds || {}) };
  if (without) delete fielded[bondId];
  const layers = Object.entries(fielded).map(([id, b]) => `${id}:${b.tier}:${Math.round(num(b.layers))}`).sort();
  const jump = new Set(jumpers);
  const key = [m.round, m.stageId, wave.templateId ?? '', bondId, without ? 'without' : 'with', layers.join('+'),
    ids.slice().sort().join(','), [...jump].sort().join(',')].join('|');
  let memo = cache.get(gd);
  if (!memo) {
    memo = new Map();
    cache.set(gd, memo);
  }
  if (memo.has(key)) return memo.get(key);
  if (!takeBattle(ps, m.round)) return PROBE_SKIPPED;
  const value = runProbe(m, ps, ids, fielded, wave, jump);
  if (memo.size >= PROBE_CACHE_MAX) memo.delete(memo.keys().next().value);
  memo.set(key, value);
  return value;
}

function runProbe(m, ps, ids, bonds, wave, jumpers) {
  const gd = m.gd;
  const units = probeUnits(m, ps, ids, jumpers);
  if (!units.length) return null;
  const pid = 'probe';
  const spawns = wave.spawns
    .filter((s) => s && typeof s.enemyKey === 'string' && gd.enemy(s.enemyKey))
    .map((s) => ({ ...s, mods: { ...(s.mods || {}) }, ownerPlayerId: pid }));
  const limit = num(wave.timeLimit, 0);
  if (!spawns.length || !(limit > 0)) return null;
  let b;
  try {
    b = m.newBattle({
      seed: PROBE_SEED, kind: 'normal', modeId: m.modeId, round: m.round, stageId: m.stageId,
      rect: { ...GEO.NORMAL_RECT }, timeLimit: limit,
      players: [{ playerId: pid, seat: 0, side: 'L', colOffset: 0, bonds: structuredClone(bonds || {}), units }],
      spawns, routes: wave.routes, flags: { layerGainsEnabled: true, ...(gd.dp || {}) }, fieldId: 'probe-redeploy',
      enemyOverrides: wave.overrides || {}, waveId: wave.templateId ?? null, recordEvents: false,
    }, { preview: true });
  } catch {
    return null;
  }
  // only the sim's battle can be measured (a test's stand-in has no redeploy)
  if (!b || typeof b.on !== 'function' || typeof b.step !== 'function' || typeof b.redeploy !== 'function') return null;
  const byUid = new Map(units.map((u) => [u.uid, { id: u.chessId, redeploys: 0, firstAt: null, exits: 0, caught: 0 }]));
  let res;
  try {
    b.on('deploy', (c) => {
      const u = c?.unit;
      if (!u || c.initial || c.move || u.kind !== 'op') return;
      const row = byUid.get(u.uid);
      if (!row) return;
      row.redeploys++;
      if (row.firstAt == null) row.firstAt = num(b.time);
    }, { priority: -9000, owner: 'prts-redeploy-probe' });
    b.on('death', (c) => {
      const u = c?.unit;
      if (!u) return;
      if (u.kind === 'op') {
        const row = EXIT_REASONS.has(c.reason) ? byUid.get(u.uid) : null;
        if (row) row.exits++;
        return;
      }
      // an enemy knocked out by an operator after its first redeploy: one it reached only because it moved
      const by = c.killer?.kind === 'op' ? byUid.get(c.killer.uid) : null;
      if (by && by.firstAt != null && c.reason === 'killed') by.caught++;
    }, { priority: -9000, owner: 'prts-redeploy-probe' });
    b.start();
    const ticks = Math.ceil((limit + PROBE_SLACK_SECONDS) / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) b.step(); // loop-cap: the wave's time limit + PROBE_SLACK_SECONDS
    res = b.result();
  } catch {
    return null;
  }
  const out = new Map();
  for (const r of byUid.values()) {
    const prev = out.get(r.id);
    // two copies of one operator: their mean
    if (prev) {
      prev.redeploys = (prev.redeploys + r.redeploys) / 2;
      prev.exits = (prev.exits + r.exits) / 2;
      prev.caught = (prev.caught + r.caught) / 2;
      if (prev.firstAt == null) prev.firstAt = r.firstAt;
    } else {
      out.set(r.id, { redeploys: r.redeploys, firstAt: r.firstAt, exits: r.exits, caught: r.caught });
    }
  }
  // the battle's counted leaks (as the planner reads a rehearsal: botPrtsPlanner.js simulate) and her operators off the
  // field at its end (knocked out and not back: a redeployed one is not lost)
  const pp = res?.perPlayer?.[pid] || null;
  const leaks = pp ? (pp.leaked || []).filter((l) => l && l.counted !== false).length : 0;
  const lost = (pp?.unitsEnd || []).filter((u) => u && u.uid != null && byUid.has(u.uid) && !u.alive).length;
  return {
    units: out,
    seconds: Math.max(TICK, num(b.time, limit)),
    leaks,
    lost,
    measured: true,
  };
}
