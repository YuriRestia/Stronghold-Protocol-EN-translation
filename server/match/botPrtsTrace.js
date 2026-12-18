// server/match/botPrtsTrace.js — opt-in decision trace of the PRTS bot's lineup choice, for offline tools only.
// A tool sets `m._prtsTrace = []` on a match it runs; the bot then pushes small plain-data entries (botPrtsEconomy.js
// promoteHigherTierUnits, botPrts.js PRTS_PLACEMENT). Unset, each call site does one falsy check and nothing else: no
// allocation, no RNG draw, no state change. A match keeps at most PRTS_TRACE_CAP entries; later ones are dropped.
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
