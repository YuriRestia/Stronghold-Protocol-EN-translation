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
// simulates more battles than its count. The timed path (a server simulation pool, and the host browser's bot Worker
// without the page's pool) probes nothing: the static order stands there.
//
// Fed mode (the host browser with the page's simulation pool, docs/host-browser-bots.md B14; botRunner.js
// createProbeStage): the plan stage is split at her buy decisions. The match carries `prtsProbeFeed` { results, collect,
// asks }: a probe whose result is in `results` counts as simulated (charged, memoised) exactly as in count mode,
// so with every probe in she buys what count mode buys; a missing one is, in a collecting pass, built here as a BattleSpec
// and added to `asks` for the pool (charged, so the asks follow count mode's budget), and otherwise counts as not tested
// (no charge: the static order for that decision). In fed mode the probes cost window time, not layouts: prtsProbeCharge
// is 0 there, and the stage's time is taken out of the seat's 15 s window (botWorker.js).
//
// Pure ESM (browser Worker safe): no Node APIs; the only clock reading is the CPU meter around a simulation.

import { RehearsalRun, RehearsalScore, compareRehearsalOutcomes, rehearsalCap } from '../sim/rehearsal.js';
import { LEGACY_PREP_ACTIONS, runSteps } from './bot.js';
import { freeSlot } from './board.js';
import { POOL_MAX_CANDIDATES, candidateSpec } from './botRehearsalPool.js';
import { emitPrtsTrace, gdOf, isHealerRec, tryAction } from './botPrtsMacro.js';
import { buildContext, isBlockerRec, prtsChooseLineup } from './botPrtsEconomy.js';
import { prtsJudgeOrder } from './botPrtsJudge.js';
import { prtsLossExempt } from './botPrtsKnockouts.js';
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
 * Fed mode (B14): the most wall-clock ms the split plan stage may spend before its last pass (its plans, the specs built
 * and the pool's answers; the last pass plans with what came back). The owner's 15 s window per seat holds it: the stage's
 * time comes out of the rehearsal that follows. 3 s is a fifth of that window and a third of the server's 10 s plan
 * window (botTasks.js BOT_PLAN_MS); one probe took 0.15–0.45 s on the owner's PC (rounds 4–8, B14), and at the live count
 * of 6 one prep asks for 3 at most, which the pool runs side by side.
 */
export const PROBE_STAGE_MS = 3000;
/** Fed mode: the most passes that ask the pool (each a plan of the prep and one round trip); a last pass follows. */
export const PROBE_PASSES = 3;

/**
 * Per match: the probe ledger of the current prep, shared with the planner's copies of the match (inheritPrtsProbe), so
 * the budget and the memo hold across every branch the planner tries.
 * { root, timed, feed, round, used: Map<seat, sims>, ms: Map<seat, ms>, changed: Map<seat, n>, memo: Map<key, result>,
 *   lines: Set<string> }
 */
const LEDGERS = new WeakMap();

/** The host browser's executor (ShadowMatch, not one of the planner's copies) or a server simulation pool: timed. */
function timedMode(m) {
  return (Object.prototype.hasOwnProperty.call(m, 'candidatePool') && !m._botPrtsPlanning) || !!m.simPool;
}

/** The split plan stage's feed (botRunner.js createProbeStage), read without touching a strict shadow's missing fields. */
function feedOf(m) {
  return Object.prototype.hasOwnProperty.call(m, 'prtsProbeFeed') ? m.prtsProbeFeed || null : null;
}

function ledgerOf(m) {
  let l = LEDGERS.get(m);
  if (!l) {
    const feed = feedOf(m);
    l = { root: m, timed: !feed && timedMode(m), feed, round: null, used: new Map(), ms: new Map(), changed: new Map(),
      memo: new Map(), lines: new Set() };
    LEDGERS.set(m, l);
  }
  // the prep is the live match's (the ledger's root): a planner copy one round ahead (its r + 1 lookahead) shares this
  // prep's budget and memo instead of resetting them each time it is asked
  const round = l.root.round;
  if (l.round !== round) {
    l.round = round;
    l.used.clear();
    l.ms.clear();
    l.changed.clear();
    l.memo.clear();
    l.lines.clear();
  }
  return l;
}

/** Simulations this seat's probes were charged this prep (count and fed mode alike). */
function usedOf(m, ps) {
  return ledgerOf(m).used.get(ps.seat) || 0;
}

/** A copy of the match (botPrtsPlanner.js instantiateShadow) shares its original's ledger unless `isolate` is set. */
export function inheritPrtsProbe(from, to, { isolate = false } = {}) {
  if (!from || !to || from === to) return;
  const base = ledgerOf(from);
  if (!isolate) {
    LEDGERS.set(to, base);
    return;
  }
  LEDGERS.set(to, {
    root: base.root,
    timed: base.timed,
    feed: base.feed,
    round: base.round,
    used: new Map(base.used),
    ms: new Map(base.ms),
    changed: new Map(base.changed),
    memo: new Map(base.memo),
    lines: new Set(base.lines),
  });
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

/**
 * Simulations this seat's probes took this prep: taken out of its layout rehearsal count. 0 in fed mode, where the probes
 * are paid for with window time (B14), not layouts.
 */
export function prtsProbeCharge(m, ps) {
  if (!m || !ps) return 0;
  const l = LEDGERS.get(m);
  if (!l || l.round !== l.root.round || l.feed) return 0;
  return l.used.get(ps.seat) || 0;
}

/**
 * Probe statistics of a seat this prep (tests and measurements): simulations, their CPU ms (fed mode: building the asks),
 * and the buy decisions the probes changed.
 */
export function prtsProbeStats(m, ps) {
  const l = LEDGERS.get(m);
  if (!l || l.round !== l.root.round) return { sims: 0, ms: 0, changed: 0 };
  return { sims: l.used.get(ps.seat) || 0, ms: l.ms.get(ps.seat) || 0, changed: l.changed.get(ps.seat) || 0 };
}

/** The memo and feed key of one probe: the seat, its state, and the probe's options. */
function probeKey(m, ps, { add = null, drop = null, plan = null } = {}) {
  return `${ps.seat}|${seatSignature(m, ps)}|${add}|${drop}|${planSignature(plan)}`;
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
  const key = probeKey(m, ps, { add, drop, plan });
  if (l.memo.has(key)) return l.memo.get(key);
  const used = l.used.get(ps.seat) || 0;
  if (used >= prtsProbeAllowance(m)) return null;
  if (l.feed) return fedProbe(m, ps, l, key, { add, drop, plan });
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

/**
 * Fed mode (B14): a result the pool returned counts as this probe's simulation (charged and memoised as in count mode). A
 * missing one is asked for in a collecting pass (charged, so the asks follow count mode's budget; built here as a
 * BattleSpec, only its battle runs on the pool) and is no probe for now; past the collecting passes it is not tested.
 */
function fedProbe(m, ps, l, key, opts) {
  const { feed } = l;
  const charge = () => l.used.set(ps.seat, (l.used.get(ps.seat) || 0) + 1);
  if (feed.results.has(key)) {
    charge();
    const out = feed.results.get(key);
    l.memo.set(key, out);
    return out;
  }
  if (!feed.collect) return null;
  charge();
  l.memo.set(key, null);
  const t0 = performance.now();
  try {
    const ask = probeAsk(m, ps, opts);
    // a copy that cannot be built or bought is no probe, as in count mode: known at once, never sent
    if (ask) feed.asks.push({ key, ...ask });
    else feed.results.set(key, null);
  } catch {
    feed.results.set(key, null);
  } finally {
    l.ms.set(ps.seat, (l.ms.get(ps.seat) || 0) + (performance.now() - t0));
  }
  return null;
}

/** Fed mode: whether a probe needs no pool answer any more (its result is in, or it is not to be tested). */
function fedKnown(m, ps, l, opts) {
  const key = probeKey(m, ps, opts);
  return l.feed.results.has(key);
}

/**
 * Fed mode: one probe's battle for the pool, prepared on a detached copy as probeOnCopy prepares it.
 * @returns {null | { spec: object, cap: number, playerId: string, meta: { added: string|null, dropped: string|null, plan: Map<number, string> } }}
 */
function probeAsk(m, ps, opts) {
  const prep = prepareProbe(m, ps, opts);
  if (!prep) return null;
  const { sm, sps, battleOpts, fresh, dropped, layout } = prep;
  return {
    spec: candidateSpec(sm, battleOpts),
    cap: rehearsalCap(sm.wave.timeLimit),
    playerId: sps.playerId,
    meta: { added: fresh ? fresh.id : null, dropped, plan: layout, lossExempt: prtsLossExempt(gdOf(sm, sps), sps) },
  };
}

/** UV31: a probe's rehearsal limits, PRTS's with the copy's loss exemption (botPrtsKnockouts.js prtsLossExempt). */
function probeLimits(sm, sps) {
  const lossExempt = prtsLossExempt(gdOf(sm, sps), sps);
  return lossExempt ? { ...PRTS_REHEARSAL_LIMITS, lossExempt } : PRTS_REHEARSAL_LIMITS;
}

/**
 * Fed mode: the probe result of an ask from its pool outcome (botRehearsalPool.js candidateOutcome), scored with PRTS's
 * judge as RehearsalRun scores its one candidate in probeOnCopy; null for no outcome or no score.
 */
export function prtsProbeResult(ask, outcome) {
  if (!ask || !outcome) return null;
  const score = new RehearsalScore(ask.playerId, {
    order: PRTS_REHEARSAL_LIMITS.order, lossExempt: ask.meta?.lossExempt ?? null,
  });
  score.note({ kind: outcome.kind, timeLimit: outcome.timeLimit ?? undefined, result: () => outcome.result }, 0);
  if (!Number.isFinite(score.leaks)) return null;
  const s = score;
  return {
    leaks: s.leaks, boss: s.boss, gain: s.gain, kills: s.kills, deaths: s.deaths, lost: s.lost, time: s.time,
    added: ask.meta.added, dropped: ask.meta.dropped, plan: ask.meta.plan,
  };
}

function probeOnCopy(m, ps, opts) {
  const prep = prepareProbe(m, ps, opts);
  if (!prep) return null;
  const { sm, sps, battleOpts, fresh, dropped, layout } = prep;
  const run = new RehearsalRun([() => sm.newBattle(battleOpts, { preview: true })], sps.playerId,
    rehearsalCap(sm.wave.timeLimit), probeLimits(sm, sps));
  run.run();
  const s = run.score;
  if (!Number.isFinite(s.leaks)) return null;
  return {
    leaks: s.leaks, boss: s.boss, gain: s.gain, kills: s.kills, deaths: s.deaths, lost: s.lost, time: s.time,
    added: fresh ? fresh.id : null, dropped, plan: layout,
  };
}

/** A probe's copy of the match up to its battle: the buy, the lineup, the layout and the prep end; null when not bought. */
function prepareProbe(m, ps, { add, drop, plan }) {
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
  const battleOpts = { ...sm._normalOpts(sps, { preview: true }), fieldId: `p:${sps.playerId}` };
  return { sm, sps, battleOpts, fresh, dropped, layout };
}

/**
 * PRTS's judge order on two probes. `order` 'losses' (the default; server/sim/rehearsal.js RehearsalScore 'losses'):
 * fewer leaks, more leader damage, more layers gained, more kills, fewer own losses, the quicker clear. A role order
 * ('anchor', 'hyper', 'boss'; botPrtsJudge.js prtsJudgeOrder, playbook RH2) ranks by its own keys
 * (compareRehearsalOutcomes), the order the layout rehearsal uses. Negative when `a` is better, 0 when equal.
 * @param {object} a @param {object} b @param {string} [order]
 */
export function prtsProbeCompare(a, b, order = 'losses') {
  if (order !== 'losses') return compareRehearsalOutcomes(order, a, b);
  if (a.leaks !== b.leaks) return a.leaks - b.leaks;
  if (a.boss !== b.boss) return b.boss - a.boss;
  if (a.gain !== b.gain) return b.gain - a.gain;
  if (a.kills !== b.kills) return b.kills - a.kills;
  // UV31: own operators lost as the rehearsal counts them (server/sim/rehearsal.js operatorsLost)
  if (a.lost !== b.lost) return a.lost - b.lost;
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  return 0;
}

const nameOf = (gd, id) => gd.chess(id)?.appellation || id;
const probeText = (p) => (p ? `${p.leaks} leaks ${p.kills} kills ${p.lost} lost` : 'not tested');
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
 * Alliance step 4: while the once-per-round price token is unspent (the plan's `token.unused`, botPrtsEconomy.js
 * prtsPriceToken), a card of the token's alliance (`qual`) is no rival: bought first it would take the discount the plan
 * gave the card it saves most on (`token.card`, bought first), or kept for a later shop. A rival outside the alliance
 * leaves the token where the plan put it. The token card's affordability counts its discounted price.
 * @returns {null | { slot: number, changed: boolean, line: string }} null: the static pick stands untested
 */
export function prtsProbeBuyPick(m, ps, plan) {
  const width = prtsProbeWidth(m);
  if (width < 2 || !plan?.buys?.length || !Array.isArray(plan.options)) return null;
  const gd = gdOf(m, ps);
  const slotOf = (o) => ps.shop.slots[o.idx];
  const tokenOpen = !!plan.token?.unused;
  // the price the buy pays now: the token card's less what the token saves on it
  const payNow = (o) => o.price - (tokenOpen && o.idx === plan.token.card && o.save ? o.save.funds : 0);
  const unit = (o) => o.kind === 'chess' && !!slotOf(o) && !slotOf(o).sold && payNow(o) <= ps.funds;
  const best = plan.options.find((o) => o.idx === plan.buys[0]);
  if (!best || !unit(best) || ps.completesChessMerge(slotOf(best).id)) return null;
  // the profile table shortlists (UV4, UV16): among the rivals within the margin, one that fills a board need the
  // static pick leaves open (the plan's `fills`, botPrtsEconomy.js prtsNeedGain) is tested first; the order of the rest
  // stays the plan's. The simulation still judges: the table never picks without a strictly better probe.
  const bestFills = new Set(best.fills || []);
  const opensNeed = (o) => (o.fills || []).some((k) => !bestFills.has(k));
  // a further copy of an operator (the plan's `copy`, row SP17) is the same unit as its first copy: no rival
  const rivals = plan.options
    .filter((o) => o !== best && !o.copy && unit(o) && best.v - o.v <= PROBE_MARGIN && !ps.completesChessMerge(slotOf(o).id)
      && !(tokenOpen && o.qual))
    .map((o, i) => ({ o, i, first: opensNeed(o) ? 0 : 1 }))
    .sort((a, b) => a.first - b.first || a.i - b.i)
    .map((x) => x.o)
    .slice(0, width - 1);
  if (!rivals.length) return null;
  if (prtsProbeAllowance(m) - usedOf(m, ps) < 2) return null;
  // fed mode (B14), collecting: a decision whose probes are not all in asks for every one it may run (count mode's order
  // and budget) and keeps the static pick this pass; with them all in it decides below exactly as count mode does
  const l = ledgerOf(m);
  if (l.feed?.collect) {
    const wanted = [...[best, ...rivals].map((o) => ({ add: o.idx })), {}];
    if (!wanted.every((o) => fedKnown(m, ps, l, o))) {
      for (const o of wanted) prtsProbeWave(m, ps, o);
      return null;
    }
  }
  const bestProbe = prtsProbeWave(m, ps, { add: best.idx });
  if (!bestProbe) return null;
  let pick = best;
  let pickProbe = bestProbe;
  // her judge order by role (playbook RH2), the order her layout rehearsal ranks this wave by
  const order = prtsJudgeOrder(m, ps);
  const tested = [[best, bestProbe]];
  for (const o of rivals) {
    const probe = prtsProbeWave(m, ps, { add: o.idx });
    if (!probe) break;
    tested.push([o, probe]);
    if (prtsProbeCompare(probe, pickProbe, order) < 0) {
      pick = o;
      pickProbe = probe;
    }
  }
  if (tested.length < 2) return null;
  const none = prtsProbeWave(m, ps, {});
  // a card that fills a board need says which (the table explains, the probe decides)
  const needText = (o) => (o.fills?.length ? ` [${o.fills.join('+')}]` : '');
  const parts = tested.map(([o, p]) => `${nameOf(gd, slotOf(o).id)}${needText(o)} ${probeText(p)}`);
  let line = `probe: ${parts.join(' vs ')}; no buy ${probeText(none)} -> ${nameOf(gd, slotOf(pick).id)}`;
  if (line.length > LINE_MAX) line = `${line.slice(0, LINE_MAX - 1)}…`;
  if (pick !== best) l.changed.set(ps.seat, (l.changed.get(ps.seat) || 0) + 1);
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
