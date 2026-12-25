// server/match/botPrtsTrace.js — opt-in decision trace of the PRTS bot's lineup choice, for offline tools only.
// A tool sets `m._prtsTrace = []` on a match it runs; the bot then pushes small plain-data entries (botPrtsEconomy.js
// promoteHigherTierUnits, botPrts.js PRTS_PLACEMENT and the hook counters below). Unset, each call site does one falsy
// check and nothing else: no allocation, no RNG draw, no state change. A match keeps at most PRTS_TRACE_CAP entries;
// later ones are dropped.
// Pure ESM (browser Worker safe): no imports, no Node built-ins.

export const PRTS_TRACE_CAP = 5000;

// the rehearsal job of each seat's final arrangement, kept only while a trace runs (read back at the battle board)
const ARRANGE_JOBS = new WeakMap();

/** The match's trace array while a tool traces it (never inside the planner's shadow match), else null. */
export function prtsTraceOf(m) {
  const trace = m?._prtsTrace;
  if (!trace || m._botPrtsPlanning || !Array.isArray(trace)) return null;
  return trace;
}

/** Appends one entry until the cap is reached; later entries are dropped silently. */
export function pushPrtsTrace(trace, entry) {
  if (trace.length < PRTS_TRACE_CAP) trace.push(entry);
}

/** A number rounded to 3 decimals (null stays null). */
export function traceNum(x) {
  return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null;
}

/** One piece as plain data: its id, uid and the ids of its items. */
export function tracePiece(p) {
  const items = (p.items || []).map((it) => it.id);
  return items.length ? { id: p.id, uid: p.uid, items } : { id: p.id, uid: p.uid };
}

// ---- hook counters (measurement only) ----
// While a tool traces a match, every decision point call of a seat the PRTS profile plays (a bot, or a human seat
// handed to the AI) becomes one 'hook' entry: botPrts.js ownHook wraps each point's one PRTS owner, names the branch
// that decided (`why`) and counts the call's actions as PRTS's (`dp`). The sealed profile has no legacy underneath, so
// an entry reads who: 'prts'; a call no owner took (the sealed profile's bottom, botTactics.js sealedMiss) reads
// who: 'legacy', why: 'sealed miss'. The meterNext / meterSteps / ownBegin helpers below measure a legacy part inside
// ctx.next(); the sealed profile no longer has one. The actions are counted from
// the seat's own counters (stats.buys / sells / refreshes / merges / itemsEquipped, shop.level, shop.frozen, funds)
// before and after, plus a count of successful `move` calls. Nothing here draws a random number or changes the match;
// the seat's sell, buy and move methods are wrapped (once, only while tracing) to note which piece a legacy sale or a
// gap purchase concerns, and call the original with the same arguments and return its result unchanged.
//
// Entries (r = round, s = seat, plain data):
//   { k: 'hook', r, s, h, who, why, d?, dp?, n? }  h: the decision point, with its pass (buyLoopSteps:fill|main,
//     levelUp:spare, arrangeSteps:final; also prepPreamble, planSpendSteps, resolveTemp, freeHandSlot); who: 'prts'
//     (PRTS decided, or acted and legacy did nothing), 'legacy' (PRTS only prepared, the hook is not hooked, or a
//     sealed miss), 'mixed' (PRTS acted and legacy also acted); why: the branch; d: the legacy part's
//     actions, dp: the PRTS part's (keys b buys, s sells, rf refreshes, mg merges, eq equips, lv level-ups, fz freeze
//     toggles, mv moves, f funds; zero fields omitted, absent = none); n: the call count when identical consecutive
//     calls of a seat were folded together.
//   { k: 'lsale', r, s, site, id, uid, tier, diy, prot, fresh }  a piece sold inside the legacy part of a hook, or in
//     a gap between hooks (site 'preamble', 'planSpend', 'prepEnd', ...); prot: planProtected before the sale; fresh:
//     not owned at the start of the hook call (bought or merged in it); null for a gap.
//   { k: 'lbuy', r, s, site, id, what, price }  a shop purchase in a gap between hooks (planSpendSteps).
//   { k: 'plan', ... } and { k: 'focus', ... }: pushed by botPrts.js.

const SEATS = new WeakMap();
const OPS = ['b', 's', 'rf', 'mg', 'eq', 'lv', 'fz', 'mv', 'f'];
// the counters that mean "acted" (merges and funds only follow the others)
const ACTED = [0, 1, 2, 4, 5, 6, 7];
// hooks outside the prep, which do not mark where a gap between prep hooks begins
const DRAFT_HOOKS = new Set(['pickBand', 'pickCard', 'bountyKillChance']);

function seatState(ps) {
  let st = SEATS.get(ps);
  if (!st) {
    st = { rec: null, moves: 0, metered: false, isProtected: null, last: null, lastKey: null, lastEntry: null, once: {} };
    SEATS.set(ps, st);
  }
  return st;
}

/** The seat's action counters now, in OPS order. */
export function opsMark(ps) {
  const stats = ps.stats;
  return [stats.buys, stats.sells, stats.refreshes, stats.merges, stats.itemsEquipped,
    ps.shop?.level ?? 0, ps.shop?.frozen ? 1 : 0, seatState(ps).moves, ps.funds];
}

function addOps(acc, from, to, sign = 1) {
  for (let i = 0; i < OPS.length; i++) acc[i] += sign * (to[i] - from[i]);
}

function opsObject(acc) {
  const out = {};
  for (let i = 0; i < OPS.length; i++) {
    if (acc[i]) out[OPS[i]] = acc[i];
  }
  return out;
}

function acted(acc) {
  return ACTED.some((i) => acc[i] !== 0);
}

/** Where a gap between two prep hooks of this seat is (what legacy runs there). */
function gapSite(st, m) {
  const last = st.last;
  if (!last || last.round !== m.round) return 'preamble';
  if (last.h === 'levelUp:spare') return 'planSpend';
  if (last.h === 'arrangeSteps:final') return 'prepEnd';
  return `after:${last.h}`;
}

/** The slice of a sale that is only known before it: the piece's record, and whether the plan protects it. */
function saleInfo(ps, st, uid) {
  const piece = ps.find(uid)?.piece;
  if (!piece || piece.kind !== 'chess') return null;
  let prot;
  try {
    prot = st.isProtected ? !!st.isProtected(ps.m, ps, piece) : null;
  } catch {
    prot = null;
  }
  return {
    id: piece.id,
    uid: piece.uid,
    tier: ps.gd?.tierOf?.(piece.id) ?? null,
    diy: !!ps.gd?.chess?.(piece.id)?.diyFor,
    prot,
  };
}

/** Records a legacy sale or gap purchase; a PRTS action inside a hook (a hooked call, outside ctx.next) is not one. */
function noteLegacy(ps, st, kind, info) {
  const rec = st.rec;
  if (rec && rec.hooked && rec.depth === 0) return;
  const trace = prtsTraceOf(ps.m);
  if (!trace) return;
  const entry = { k: kind, r: ps.m.round, s: ps.seat, site: rec ? rec.h : gapSite(st, ps.m), ...info };
  if (kind === 'lsale') entry.fresh = rec ? !rec.uids.has(info.uid) : null;
  pushPrtsTrace(trace, entry);
}

/** Wraps the seat's sell, buy and move once; each calls the original and returns its result unchanged. */
function installMeter(ps, st) {
  if (st.metered) return;
  st.metered = true;
  const origSell = ps.sell;
  const origBuy = ps.buy;
  const origMove = ps.move;
  ps.sell = function meteredSell(uid, ...rest) {
    const info = this === ps ? saleInfo(ps, st, uid) : null;
    const res = origSell.call(this, uid, ...rest);
    if (info && res?.ok) noteLegacy(ps, st, 'lsale', info);
    return res;
  };
  ps.buy = function meteredBuy(slotIdx, ...rest) {
    const slot = this === ps && !st.rec ? ps.shop?.slots?.[slotIdx] : null;
    const info = slot ? { id: slot.id, what: slot.kind } : null;
    const funds = ps.funds;
    const res = origBuy.call(this, slotIdx, ...rest);
    if (info && res?.ok) noteLegacy(ps, st, 'lbuy', { ...info, price: funds - ps.funds });
    return res;
  };
  ps.move = function meteredMove(...args) {
    const res = origMove.apply(this, args);
    if (this === ps && res?.ok) st.moves++;
    return res;
  };
}

/**
 * Opens the record of one hook call of a seat the PRTS profile plays; null (nothing to do) when no trace runs or a call
 * is already open. `isProtected(m, ps, piece)` is planProtected, for the sale entries; `hooked` is false for a point no
 * PRTS tactic handles (its whole call is legacy's).
 */
export function beginHook(m, ps, h, { isProtected = null, hooked = true } = {}) {
  if (!prtsTraceOf(m) || !ps) return null;
  const st = seatState(ps);
  if (st.rec) return null;
  st.isProtected = isProtected;
  installMeter(ps, st);
  const rec = {
    m,
    ps,
    st,
    r: m.round,
    h,
    why: null,
    hooked,
    next: false,
    depth: 0,
    legacy: OPS.map(() => 0),
    start: opsMark(ps),
    uids: new Set(ps.allChess().map((p) => p.uid)),
  };
  st.rec = rec;
  return rec;
}

/** The open hook call of this seat for a tactic below PRTS_TRACE, or null (one falsy check when no trace runs). */
export function hookRecOf(m, ps) {
  if (!m._prtsTrace) return null;
  return SEATS.get(ps)?.rec ?? null;
}

/** Names the branch that decided this call: the PRTS tactic took it (a call nobody names counts as not hooked). */
export function noteHook(rec, why) {
  rec.hooked = true;
  rec.why = why;
}

/** `run()` (a ctx.next() of a plain hook) with its actions counted as the legacy part. */
export function meterNext(rec, why, run) {
  noteHook(rec, why);
  rec.next = true;
  const from = opsMark(rec.ps);
  rec.depth++;
  try {
    return run();
  } finally {
    rec.depth--;
    addOps(rec.legacy, from, opsMark(rec.ps));
  }
}

/** The step generator `steps` (a ctx.next() of a generator hook) with the actions of each of its steps counted as the legacy part. */
export function* meterSteps(rec, why, steps) {
  noteHook(rec, why);
  rec.next = true;
  for (;;) {
    const from = opsMark(rec.ps);
    rec.depth++;
    let step;
    try {
      step = steps.next();
    } finally {
      rec.depth--;
      addOps(rec.legacy, from, opsMark(rec.ps));
    }
    if (step.done) return step.value;
    yield step.value;
  }
}

/** Starts a stretch of PRTS's own actions inside a metered ctx.next() (a tactic below PRTS_ENGINE); null when no trace runs. */
export function ownBegin(rec, ps) {
  if (!rec) return null;
  const own = { rec, ps, depth: rec.depth, from: opsMark(ps) };
  rec.depth = 0;
  return own;
}

/** Ends it: those actions leave the legacy part and are PRTS's. */
export function ownEnd(own) {
  if (!own) return;
  own.rec.depth = own.depth;
  addOps(own.rec.legacy, own.from, opsMark(own.ps), -1);
}

/** Closes the call and pushes its 'hook' entry (identical consecutive calls of a seat are folded into one `n`). */
export function endHook(rec) {
  const { m, ps, st } = rec;
  st.rec = null;
  const total = OPS.map(() => 0);
  addOps(total, rec.start, opsMark(ps));
  // a call no PRTS tactic handled is legacy's entirely
  const legacy = rec.hooked ? rec.legacy : total;
  const prts = total.map((v, i) => v - legacy[i]);
  let who = 'legacy';
  if (rec.hooked) {
    if (!rec.next) who = 'prts';
    else if (acted(prts)) who = acted(legacy) ? 'mixed' : 'prts';
  }
  if (!DRAFT_HOOKS.has(rec.h)) st.last = { h: rec.h, round: rec.r };
  const trace = prtsTraceOf(m);
  if (!trace) return;
  const entry = { k: 'hook', r: rec.r, s: ps.seat, h: rec.h, who, why: rec.why ?? (rec.hooked ? 'default' : 'not hooked') };
  const d = opsObject(legacy);
  const dp = opsObject(prts);
  if (Object.keys(d).length) entry.d = d;
  if (Object.keys(dp).length) entry.dp = dp;
  const key = `${entry.r}|${entry.h}|${entry.who}|${entry.why}|${JSON.stringify(entry.d)}|${JSON.stringify(entry.dp)}`;
  if (st.lastKey === key) {
    st.lastEntry.n = (st.lastEntry.n || 1) + 1;
    return;
  }
  st.lastKey = key;
  st.lastEntry = entry;
  pushPrtsTrace(trace, entry);
}

/** True the first time it is asked for this seat, key and round (once-per-round entries). */
export function firstThisRound(ps, key, round) {
  const st = seatState(ps);
  if (st.once[key] === round) return false;
  st.once[key] = round;
  return true;
}

/** Remembers the rehearsal job a traced seat's final arrangement returned (null when none). */
export function rememberArrangeJob(ps, job) {
  ARRANGE_JOBS.set(ps, job || null);
}

/** The job rememberArrangeJob kept for this seat, forgotten on read. */
export function takeArrangeJob(ps) {
  const job = ARRANGE_JOBS.get(ps) || null;
  ARRANGE_JOBS.delete(ps);
  return job;
}
