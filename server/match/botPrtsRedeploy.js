// server/match/botPrtsRedeploy.js — PRTS measures how often an alliance redeploys her operators (playbook UV23).
//
// A redeploy fires the battle's `deploy` hook again (server/sim/battle/deploy.js:76, `initial: false`), so every
// effect on deploy fires once more: Kazimierz's ATK per deploy up to its cap per battle, operator traits that gain
// stacks on deploy up to their cap per battle (act2autochess_gar_event_onstart). Raid's jump, Resilient's immediate
// redeploy and Ægir's free revive cause redeploys (botPrtsAllianceTable.js `redeploys`), but the code gives no count
// per battle for any of them: a jump needs a member idle with no enemy in range, the others a knock-out or a retreat,
// and how often that happens depends on the battle. So the count is measured, in the style of botPrtsWave.js
// prtsEnemyTraits: one probe battle of the coming wave against the lineup she would field, counting each operator's
// deploys with `initial: false`.
//
// UV30 (the owner's ruling, 2026-12-20: battles are deterministic, so measure the real one): the probe is this round's
// real normal-field battle, built as her rehearsal builds a candidate (botPrtsPlacement.js prtsLineupBattleOpts: the
// field seed n:<round>:<seat>, the round's wave and her bounties, start effects, the layers and funds the prep end
// leaves) with the lineup laid out by her own layout planner. Its result is exact for that battle, and for this round
// only: the next round is measured again.
//
// The same battle also counts the counted leaks, her own operators knocked out, and each operator's exits (a knock-out,
// retreat or merchant withdrawal: the events Resilient's chance rolls on, addon/battle.js:594). The with/without pair
// of UV22 is gone (the owner's ruling, 2026-12-20: "drop the pair, fix the layout"): what a jump opens is her layout's
// job (botPrtsPlacement.js refineRedeployers).
//
// Cost: one battle of the round's wave, at most its time limit, per (round, seat seed, wave, layers, board; one battle
// serves every candidate with the same lineup), cached per data source (at most PROBE_CACHE_MAX entries; the oldest is dropped), and at most
// PROBE_BATTLES_PER_PREP battles per seat and prep (a cached result costs none; past the budget the caller reads what
// earlier preps measured). Only an alliance whose table row has `redeploys` is probed (botPrtsSecondAlliance.js
// decides). A match whose battle class is not the sim (tests' FakeBattle) measures nothing: the result is null and the
// redeploys read as unmeasured (0). Pure ESM (browser Worker safe): no Node APIs.

import { prtsLineupBattleOpts } from './botPrtsPlacement.js';
import { TICK } from '../sim/constants.js';

/** Bot tuning: cached probe results per data source (botPrtsWave.js PROBE_CACHE_MAX is 512 for one battle per enemy). */
const PROBE_CACHE_MAX = 256;
/** Bot tuning: game seconds past the wave's time limit the loop may run (rehearsal.js caps at the limit + 5 s). */
const PROBE_SLACK_SECONDS = 5;
/** Bot tuning: lineups whose real-battle options one seat keeps for its prep (one per redeploying candidate). */
const LAYOUT_KEEP = 8;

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

/** Per seat: { round, list: [{ key, value }] } the real-battle options of each lineup it measured this prep. */
const layouts = new WeakMap();

/**
 * The real battle of lineup `ids` this round (prtsLineupBattleOpts), planned once per seat, prep and lineup: { opts,
 * sig } or null.
 */
function lineupBattle(m, ps, ids) {
  const key = ids.slice().sort().join(',');
  let e = layouts.get(ps);
  if (!e || e.round !== m.round) {
    e = { round: m.round, list: [] };
    layouts.set(ps, e);
  }
  const hit = e.list.find((x) => x.key === key);
  if (hit) return hit.value;
  const value = prtsLineupBattleOpts(m, ps, ids);
  e.list.push({ key, value });
  while (e.list.length > LAYOUT_KEEP) e.list.shift();
  return value;
}

/**
 * The probe's cache key on its built battle `built` (lineupBattle), or null without a battle. The battle is the same
 * for every alliance the lineup carries, so one battle serves every candidate with that lineup.
 */
function probeKey(m, built) {
  if (!built) return null;
  const input = built.opts.players?.[0];
  const layers = Object.entries(input?.bonds || {})
    .map(([id, b]) => `${id}:${b?.tier ?? 0}:${Math.round(num(b?.layers))}`).sort();
  return [m.round, m.stageId, m.wave?.templateId ?? '', built.opts.seed, layers.join('+'), built.sig].join('|');
}

/**
 * Redeploys per battle of each operator of `ids` (chess ids she would field) in this round's real battle (header) with
 * that lineup on her board. Returns { units:
 * Map<chess id, { redeploys, firstAt, exits, caught, kos, koAt, life }>, seconds (the battle's length), leaks (counted), lost
 * (own operators knocked out), measured: true }; null when no probe can run (no wave, no sim battle, nothing placed);
 * PROBE_SKIPPED when the seat's budget for this prep is spent. `firstAt`: the game second of its first redeploy, null
 * without one; `exits`: its knock-outs, retreats and withdrawals; `caught`: enemies it knocked out after its first
 * redeploy; `kos`: its knock-outs alone (UV31), `koAt`: the game second of its first knock-out, null without one,
 * `life`: the mean seconds on the field of a life that ended in a knock-out (from its deploy to that knock-out), null
 * without one.
 */
export function prtsRedeployProbe(m, ps, { ids }) {
  const gd = m?.gd;
  const wave = m?.wave;
  if (!gd || !wave || !Array.isArray(wave.spawns) || !wave.spawns.length || typeof m.newBattle !== 'function') return null;
  const built = lineupBattle(m, ps, ids);
  const key = probeKey(m, built);
  if (key == null) return null;
  let memo = cache.get(gd);
  if (!memo) {
    memo = new Map();
    cache.set(gd, memo);
  }
  if (memo.has(key)) return memo.get(key);
  if (m._prtsSkipRedeployProbe) return null;
  if (!takeBattle(ps, m.round)) return PROBE_SKIPPED;
  const value = runProbe(m, built.opts, wave);
  if (memo.size >= PROBE_CACHE_MAX) memo.delete(memo.keys().next().value);
  memo.set(key, value);
  return value;
}

function runProbe(m, built, wave) {
  const opts = structuredClone({ ...built, sharedBoss: null });
  const input = opts.players?.[0];
  if (!input || !Array.isArray(input.units) || !input.units.length) return null;
  const limit = num(opts.timeLimit ?? wave.timeLimit, 0);
  if (!(limit > 0)) return null;
  const pid = input.playerId;
  let b;
  try {
    b = m.newBattle({ ...opts, fieldId: 'probe-redeploy', recordEvents: false }, { preview: true });
  } catch {
    return null;
  }
  // only the sim's battle can be measured (a test's stand-in has no redeploy)
  if (!b || typeof b.on !== 'function' || typeof b.step !== 'function' || typeof b.redeploy !== 'function') return null;
  const units = input.units.filter((u) => u.kind === 'chess');
  const byUid = new Map(units.map((u) => [u.uid, {
    id: u.chessId, redeploys: 0, firstAt: null, exits: 0, caught: 0, kos: 0, koAt: null, koLife: 0, since: 0,
  }]));
  let res;
  try {
    b.on('deploy', (c) => {
      const u = c?.unit;
      if (!u || c.move || u.kind !== 'op') return;
      const row = byUid.get(u.uid);
      if (!row) return;
      // UV31: a life starts at each deploy (the opening one included)
      row.since = num(b.time);
      if (c.initial) return;
      row.redeploys++;
      if (row.firstAt == null) row.firstAt = num(b.time);
    }, { priority: -9000, owner: 'prts-redeploy-probe' });
    b.on('death', (c) => {
      const u = c?.unit;
      if (!u) return;
      if (u.kind === 'op') {
        const row = EXIT_REASONS.has(c.reason) ? byUid.get(u.uid) : null;
        if (row) row.exits++;
        // UV31: a knock-out ('killed', the event a knock-out stack trait fires on, garrisons/battle.js:308) and the
        // game second of the first one (botPrtsKnockouts.js reads a life from it)
        if (row && c.reason === 'killed') {
          row.kos++;
          if (row.koAt == null) row.koAt = num(b.time);
          row.koLife += Math.max(0, num(b.time) - row.since);
        }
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
      const lives = prev.life != null && r.kos > 0 ? [prev.life, r.koLife / r.kos] : null;
      prev.kos = (prev.kos + r.kos) / 2;
      if (prev.firstAt == null) prev.firstAt = r.firstAt;
      if (prev.koAt == null || (r.koAt != null && r.koAt < prev.koAt)) prev.koAt = r.koAt;
      if (lives) prev.life = (lives[0] + lives[1]) / 2;
      else if (prev.life == null && r.kos > 0) prev.life = r.koLife / r.kos;
    } else {
      out.set(r.id, {
        redeploys: r.redeploys, firstAt: r.firstAt, exits: r.exits, caught: r.caught, kos: r.kos, koAt: r.koAt,
        life: r.kos > 0 ? r.koLife / r.kos : null,
      });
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
