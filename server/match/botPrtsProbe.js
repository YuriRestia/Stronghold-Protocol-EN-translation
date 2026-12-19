// server/match/botPrtsProbe.js — (fork) PRTS tests her buys in rehearsal (crew-docs/PRTS-playbook.md row 6p2): for the
// few best purchases of a prep she simulates the coming wave with the unit added and lets the simulation break ties and
// promote a buy the static score (botPrtsEconomy.js prtsSpendPlan) ranked a little lower.
//
// A probe (prtsProbeWave) is one simulation of this seat's wave on a detached copy of the match
// (botPrtsPlanner.js cloneShadowForPlan: its own random streams, nothing live is read back or written): the shop card is
// bought on the copy, the seat's lineup is chosen there (the bought unit forced in, on a free deploy slot or in place of
// her weakest fielded unit), one default layout is planned and applied, the prep end runs (onPrepEnd effects and endPrep:
// the layers and funds the battle starts with, as prtsPrepEndState does) and the battle is stepped to its cap with PRTS's
// judge (server/sim/rehearsal.js RehearsalRun, PRTS_REHEARSAL_LIMITS). Deterministic for the same state.
//
// Budget: in count mode (Node runs: sweeps, tests, tools; m.botRehearsal is a count) every simulated probe is taken out
// of the prep's rehearsal count (prtsProbeCharge, read by botPrtsPlacement.js prtsRehearsalBudget), so a prep never
// simulates more battles than its count. The timed path (the host browser's bot Worker, ShadowMatch, and a server
// simulation pool) probes nothing: its buys are made during the plan stage, before the 15 s rehearsal window
// (docs/host-browser-bots.md B14), so the static order stands there.
//
// Pure ESM (browser Worker safe): no Node APIs; the only clock reading is the CPU meter around a simulation.

import { RehearsalRun, rehearsalCap } from '../sim/rehearsal.js';
import { LEGACY_PREP_ACTIONS, runSteps } from './bot.js';
import { freeSlot } from './board.js';
import { POOL_MAX_CANDIDATES } from './botRehearsalPool.js';
import { emitPrtsTrace, gdOf, isHealerRec, tryAction } from './botPrtsMacro.js';
import { buildContext, isBlockerRec, prtsChooseLineup } from './botPrtsEconomy.js';
import { PRTS_REHEARSAL_LIMITS, prtsPlanLayoutSteps } from './botPrtsPlacement.js';
import { cloneShadowForPlan } from './botPrtsPlanner.js';
import { simMeter } from './simMeter.js';

// Bot tuning (not game values), row 6p2.
/** Buy options probed per buy decision (the static best included) at a count of PROBE_WIDE_COUNT or more. */
export const PROBE_WIDTH_WIDE = 3;
/** Buy options probed per buy decision at a count of PROBE_MIN_COUNT or more. */
export const PROBE_WIDTH_NARROW = 2;
export const PROBE_WIDE_COUNT = 16;
export const PROBE_MIN_COUNT = 6;
/**
 * Share of the prep's rehearsal count the probes may take, and the most they take in one prep: the layout rehearsal keeps
 * at least half of its count (at 6: 3 probes, 3 layouts; at 40: 12 probes, 28 layouts).
 */
export const PROBE_SHARE = 0.5;
export const PROBE_PREP_MAX = 12;
/**
 * The most buy-score points (prtsSpendPlan's `v`: one fund = one point) an alternative may trail the static best by and
 * still take its place when its probe is strictly better. 12 is a bit more than two tier steps of the score's tier
 * power (botPrtsEconomy.js TIER_POWER 13 → 16 → 20 → 25) and the +10 of an empty deploy slot: two plain units of a
 * similar worth. A completed merge (MERGE_DONE_LOOSE 55 / KEEP 98) or a missing focus member (+30) stays far beyond
 * it, so a buy kept for the future (a stack source, a pair, an economy unit, a foresight target) is never dropped for
 * this wave's sake unless its rival is about as good on paper.
 */
export const PROBE_MARGIN = 12;

/**
 * Per match: the probe ledger of the current prep, shared with the planner's copies of the match (inheritPrtsProbe), so
 * the budget and the memo hold across every branch the planner tries.
 * { root, timed, round, used: Map<seat, sims>, ms: Map<seat, ms>, memo: Map<key, result>, lines: Set<string> }
 */
const LEDGERS = new WeakMap();

/** The host browser's executor (ShadowMatch, not one of the planner's copies) or a server simulation pool: timed. */
function timedMode(m) {
  return (Object.prototype.hasOwnProperty.call(m, 'candidatePool') && !m._botPrtsPlanning) || !!m.simPool;
}

function ledgerOf(m) {
  let l = LEDGERS.get(m);
  if (!l) {
    l = { root: m, timed: timedMode(m), round: null, used: new Map(), ms: new Map(), memo: new Map(), lines: new Set() };
    LEDGERS.set(m, l);
  }
  if (l.round !== m.round) {
    l.round = m.round;
    l.used.clear();
    l.ms.clear();
    l.memo.clear();
    l.lines.clear();
  }
  return l;
}

/** A copy of the match (botPrtsPlanner.js instantiateShadow) shares its original's ledger. */
export function inheritPrtsProbe(from, to) {
  if (from && to && from !== to) LEDGERS.set(to, ledgerOf(from));
}

/** The rehearsal count of a prep: m.botRehearsal within 0…POOL_MAX_CANDIDATES. */
function countOf(m) {
  return Math.max(0, Math.min(POOL_MAX_CANDIDATES, Number(m.botRehearsal) || 0));
}

/** Options one buy decision probes (the static best included): 0 in the timed path and below PROBE_MIN_COUNT. */
export function prtsProbeWidth(m) {
  if (!m?.wave || ledgerOf(m).timed) return 0;
  const n = countOf(m);
  if (n >= PROBE_WIDE_COUNT) return PROBE_WIDTH_WIDE;
  if (n >= PROBE_MIN_COUNT) return PROBE_WIDTH_NARROW;
  return 0;
}

/** Simulations the probes of one prep may take: PROBE_SHARE of the count, at most PROBE_PREP_MAX (0 when timed). */
export function prtsProbeAllowance(m) {
  if (!prtsProbeWidth(m)) return 0;
  return Math.min(PROBE_PREP_MAX, Math.floor(countOf(m) * PROBE_SHARE));
}

/** Simulations this seat's probes took this prep: taken out of its layout rehearsal count. */
export function prtsProbeCharge(m, ps) {
  if (!m || !ps) return 0;
  const l = LEDGERS.get(m);
  if (!l || l.round !== m.round) return 0;
  return l.used.get(ps.seat) || 0;
}

/** Probe statistics of a seat this prep (tests and measurements): simulations and their CPU ms. */
export function prtsProbeStats(m, ps) {
  const l = LEDGERS.get(m);
  if (!l || l.round !== m.round) return { sims: 0, ms: 0 };
  return { sims: l.used.get(ps.seat) || 0, ms: l.ms.get(ps.seat) || 0 };
}

/** What a probe depends on: the seat's pieces, funds, layers and shop, and the round. */
function seatSignature(m, ps) {
  const piece = (p) => (p ? `${p.uid}:${p.id}:${(p.items || []).map((it) => it.id).join('+')}` : '-');
  return [
    m.round,
    ps.funds,
    ps.shop?.level,
    Object.entries(ps.layers || {}).map(([b, n]) => `${b}:${n}`).join(','),
    [...ps.board].map(([k, p]) => `${k}=${piece(p)}:${p.dir || ''}`).join(','),
    ps.hand.map(piece).join(','),
    (ps.temp || []).map(piece).join(','),
    (ps.shop?.slots || []).map((s) => (s ? `${s.kind}:${s.id}:${s.sold ? 1 : 0}` : '-')).join(','),
  ].join('#');
}

function planSignature(plan) {
  if (!plan) return '';
  return [...plan.entries()].sort((a, b) => a[0] - b[0]).map(([u, k]) => `${u}@${k}:${plan.dirs?.get?.(u) || ''}`).join(' ');
}

/** The fielded unit a forced buy replaces: the weakest of its own kind (blocker, healer, other), else the weakest. */
function weakestOf(gd, set, standalone, fresh) {
  const kind = (p) => {
    const rec = gd.chess(p.id);
    if (isBlockerRec(rec)) return 'block';
    return isHealerRec(rec) ? 'heal' : 'other';
  };
  const value = (p) => standalone?.get(p.uid) ?? (gd.tierOf(p.id) || 0);
  const pool = set.filter((p) => p.uid !== fresh.uid);
  const same = pool.filter((p) => kind(p) === kind(fresh));
  const from = same.length ? same : pool;
  let worst = null;
  for (const p of from) {
    if (!worst || value(p) < value(worst) - 1e-9 || (Math.abs(value(p) - value(worst)) <= 1e-9 && p.uid < worst.uid)) worst = p;
  }
  return worst;
}

/**
 * One simulation of this seat's coming wave on a detached copy of the match: `add` (a shop slot index) bought first,
 * `drop` (a piece uid) benched for it when the deploy slots are full (absent: her weakest fielded unit of the bought
 * unit's kind), the layout `plan` when given (uid → tile, `dirs`), else one default layout (prtsPlanLayoutSteps).
 * Memoised per prep by (seat state, add, drop, plan). Each simulation is charged to the seat's probe budget; past the
 * budget (prtsProbeAllowance) nothing is simulated.
 * @returns {null | { leaks: number, boss: number, gain: number, kills: number, deaths: number, time: number,
 *   added: string|null, dropped: string|null, plan: Map<number, string> }} null: no wave, no budget, or the copy
 *   could not be built or bought
 */
export function prtsProbeWave(m, ps, { add = null, drop = null, plan = null } = {}) {
  if (!m?.wave || !ps || typeof m.botFor !== 'function') return null;
  const l = ledgerOf(m);
  const key = `${ps.seat}|${seatSignature(m, ps)}|${add}|${drop}|${planSignature(plan)}`;
  if (l.memo.has(key)) return l.memo.get(key);
  const used = l.used.get(ps.seat) || 0;
  if (used >= prtsProbeAllowance(m)) return null;
  l.used.set(ps.seat, used + 1);
  const t0 = performance.now();
  let out = null;
  try {
    out = probeOnCopy(m, ps, { add, drop, plan });
  } catch {
    // a copy that cannot be built or bought is no probe (out stays null)
  } finally {
    const ms = performance.now() - t0;
    l.ms.set(ps.seat, (l.ms.get(ps.seat) || 0) + ms);
    simMeter.add('rehearsal', ms);
  }
  l.memo.set(key, out);
  return out;
}

function probeOnCopy(m, ps, { add, drop, plan }) {
  const { sm, sps } = cloneShadowForPlan(m, ps);
  const gd = gdOf(sm, sps);
  let fresh = null;
  if (add != null) {
    const slot = sps.shop.slots[add];
    if (!slot || slot.sold || slot.kind !== 'chess') return null;
    const before = new Set(sps.allChess().map((p) => p.uid));
    if (!tryAction(() => sps.buy(add))) return null;
    fresh = sps.allChess().find((p) => !before.has(p.uid)) || null;
  }
  const lineup = prtsChooseLineup(sm, sps, buildContext(sm, sps), { fast: true });
  const set = lineup.set.slice();
  let dropped = null;
  if (fresh && !set.some((p) => p.uid === fresh.uid)) {
    if (set.length < sps.deployCap) {
      set.push(fresh);
    } else {
      const out = (drop != null && set.find((p) => p.uid === drop)) || weakestOf(gd, set, lineup.standalone, fresh);
      if (out) {
        set[set.indexOf(out)] = fresh;
        dropped = out.id;
      }
    }
  }
  // the copy's board: the chosen pieces only (the rest to the hand), on the plan's tiles
  const chosen = new Set(set.map((p) => p.uid));
  for (const [, p] of [...sps.board]) {
    if (p.kind !== 'chess' || chosen.has(p.uid)) continue;
    const idx = freeSlot(sps.hand);
    if (idx >= 0) tryAction(() => sps.move(p.uid, { area: 'hand', idx }));
  }
  const layout = plan || runSteps(prtsPlanLayoutSteps(sm, sps, set));
  runSteps(LEGACY_PREP_ACTIONS.applyPlanSteps(sm, sps, set, layout));
  // the prep end as the battle sees it (Match.endPrep: onPrepEnd effects, then PlayerState.endPrep)
  sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
  sps.endPrep();
  const opts = { ...sm._normalOpts(sps, { preview: true }), fieldId: `p:${sps.playerId}` };
  const run = new RehearsalRun([() => sm.newBattle(opts, { preview: true })], sps.playerId,
    rehearsalCap(sm.wave.timeLimit), PRTS_REHEARSAL_LIMITS);
  run.run();
  const s = run.score;
  if (!Number.isFinite(s.leaks)) return null;
  return {
    leaks: s.leaks, boss: s.boss, gain: s.gain, kills: s.kills, deaths: s.deaths, time: s.time,
    added: fresh ? fresh.id : null, dropped, plan: layout,
  };
}

/**
 * PRTS's judge order on two probes (server/sim/rehearsal.js RehearsalScore 'losses'): fewer leaks, more leader damage,
 * more layers gained, more kills, fewer own losses, the quicker clear. Negative when `a` is better, 0 when equal.
 */
export function prtsProbeCompare(a, b) {
  if (a.leaks !== b.leaks) return a.leaks - b.leaks;
  if (a.boss !== b.boss) return b.boss - a.boss;
  if (a.gain !== b.gain) return b.gain - a.gain;
  if (a.kills !== b.kills) return b.kills - a.kills;
  if (a.deaths !== b.deaths) return a.deaths - b.deaths;
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  return 0;
}

const nameOf = (gd, id) => gd.chess(id)?.appellation || id;
const probeText = (p) => (p ? `${p.leaks} leaks ${p.kills} kills ${p.deaths} lost` : 'not tested');
/** A trace line is cut to this many characters (the theater cuts again: replayMatchEnv.js cutText). */
const LINE_MAX = 200;

/**
 * Row 6p2: the buy the simulation prefers among the spending plan's best unit purchases of this shop. `plan` is
 * prtsSpendPlan's (its `options`: the current shop's kept cards, best static value first; `buys[0]`: the static pick).
 * Up to prtsProbeWidth options are probed: the static pick and the cards within PROBE_MARGIN points of it that cost no
 * more than the funds now, none a merge (step 0 of the buy loop takes merges first) and the static pick not a merge
 * itself; then the board without a buy, when the budget still allows (shown in the trace only). An alternative takes
 * the static pick's place only when its probe is strictly better on the judge order (prtsProbeCompare); equal probes
 * keep the static order. Nothing is probed without a rival within the margin.
 * @returns {null | { slot: number, changed: boolean, line: string }} null: the static pick stands untested
 */
export function prtsProbeBuyPick(m, ps, plan) {
  const width = prtsProbeWidth(m);
  if (width < 2 || !plan?.buys?.length || !Array.isArray(plan.options)) return null;
  const gd = gdOf(m, ps);
  const slotOf = (o) => ps.shop.slots[o.idx];
  const unit = (o) => o.kind === 'chess' && !!slotOf(o) && !slotOf(o).sold && o.price <= ps.funds;
  const best = plan.options.find((o) => o.idx === plan.buys[0]);
  if (!best || !unit(best) || ps.completesChessMerge(slotOf(best).id)) return null;
  const rivals = plan.options
    .filter((o) => o !== best && unit(o) && best.v - o.v <= PROBE_MARGIN && !ps.completesChessMerge(slotOf(o).id))
    .slice(0, width - 1);
  if (!rivals.length) return null;
  if (prtsProbeAllowance(m) - prtsProbeCharge(m, ps) < 2) return null;
  const bestProbe = prtsProbeWave(m, ps, { add: best.idx });
  if (!bestProbe) return null;
  let pick = best;
  let pickProbe = bestProbe;
  const tested = [[best, bestProbe]];
  for (const o of rivals) {
    const probe = prtsProbeWave(m, ps, { add: o.idx });
    if (!probe) break;
    tested.push([o, probe]);
    if (prtsProbeCompare(probe, pickProbe) < 0) {
      pick = o;
      pickProbe = probe;
    }
  }
  if (tested.length < 2) return null;
  const none = prtsProbeWave(m, ps, {});
  const parts = tested.map(([o, p]) => `${nameOf(gd, slotOf(o).id)} ${probeText(p)}`);
  let line = `probe: ${parts.join(' vs ')}; no buy ${probeText(none)} -> ${nameOf(gd, slotOf(pick).id)}`;
  if (line.length > LINE_MAX) line = `${line.slice(0, LINE_MAX - 1)}…`;
  noteProbeLine(m, ps, line, pick !== best);
  return { slot: pick.idx, changed: pick !== best, line };
}

/**
 * The probe's line in her trace (m.onBotTrace, the theater's thoughts), once per prep and text. A planner copy writes
 * through the live match its ledger belongs to: the planner's branches are where her buys are decided from round 6 on.
 */
function noteProbeLine(m, ps, line, changed) {
  const l = ledgerOf(m);
  if (l.lines.has(line) || l.lines.size >= PROBE_PREP_MAX) return;
  l.lines.add(line);
  const live = l.root;
  const seat = live.order?.[ps.seat];
  if (!seat) return;
  emitPrtsTrace(live, seat, {
    stage: 'PROBE',
    goal: changed ? 'Buy tested: simulation changed the pick' : 'Buy tested: static pick confirmed',
    reason: line,
    econGate: `${ps.funds}g`,
  });
}
