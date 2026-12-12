// public/js/resources/lanes.js — (fork) how many small files the preload fetches at once, decided while it runs.
// The user, 2026-12-12: once the player pressed Start, as fast as the device and connection allow, everywhere (matches
// included), and "the limit shouldn't be a fixed number but should be determined dynamically based on how much the user
// device can handle". No DOM, no timers: the store reports each finished file, the page supplies `pressure()`.
//
// The rule (docs/ASSETS.md "Preload"):
// - Start at START_LANES. Every window (at least WINDOW_MS and at least `limit` finished files) compares the download
//   rate (bytes per second of the small-file lanes) with the window before. A window in which the queue ran short (the
//   run's last files) decides nothing: its rate falls whatever the lanes.
// - Grow: while a doubling raised the rate by at least GAIN, double again, up to MAX_LANES.
// - Knee: when a doubling raised it by less, go back to the previous count (as fast, lighter on the device) and hold.
// - Hold: the first window at the held count sets its rate and time per file; re-probe one doubling after HOLD_WINDOWS
//   windows (the file mix and the connection change during a run); if the time per file grows past SLOW× the hold's
//   while the rate does not rise (files queue, the lanes only add waiting), halve.
// - Back off (halve, then hold) at once when the device struggles: a failed file in the window, the page's main thread
//   late by more than LAG_LIMIT_MS (MATCH_LAG_LIMIT_MS during a match: the game's own responsiveness), or the JS heap
//   over HEAP_LIMIT of its limit. Never under MIN_LANES.
// Measured 2026-12-12 on the live site through Cloudflare (store.js comment): fixed 4 / 8 / 16 / 32 / 64 / 128 lanes
// took 18 / 10 / 5.7–7 / 3.1–5.5 / 2.8–4.6 / 4.1 s for the same files, so doubling steps from 8 find the knee
// (32→64 still gained ~20 %, 64→128 ~5 %) in three windows, and 64 is the ceiling.

/** Never fewer than this many small-file lanes (a stall on one file must not stop the run). */
export const MIN_LANES = 2;
/** The first window's lanes: above the old fixed 4, which measured 1.8× slower than 8. */
export const START_LANES = 8;
/** Never more: 128 lanes measured only ~5 % faster than 64. */
export const MAX_LANES = 64;
/** A window lasts at least this long (and at least `limit` finished files), so one slow file does not decide. */
export const WINDOW_MS = 1000;
/** A doubling counts as a gain when the rate rose by at least this factor (the measured noise between repeats: ~10 %). */
export const GAIN = 1.1;
/** Windows to hold a level before probing one doubling again. */
export const HOLD_WINDOWS = 15;
/** While holding, a time per file above this many times the hold's own, with no gain in rate, halves the lanes. */
export const SLOW = 2;
/** The page's timers late by more than this (p95 of a window) = the device struggles. */
export const LAG_LIMIT_MS = 100;
/** The same during a match: two frames at 60 fps, so the battle keeps its frame rate. */
export const MATCH_LAG_LIMIT_MS = 33;
/** The JS heap past this share of its limit = memory pressure. */
export const HEAP_LIMIT = 0.85;
/** At most this many decisions kept for diagnostics. */
const HISTORY_MAX = 200;

/**
 * @param {{ min?: number, max?: number, start?: number, now?: () => number,
 *   pressure?: () => ({ lagMs?: number|null, heap?: number|null, match?: boolean } | null) }} [opts]
 */
export function createLaneController({ min = MIN_LANES, max = MAX_LANES, start = START_LANES, now = () => Date.now(), pressure = null } = {}) {
  min = Math.max(1, Math.floor(min));
  max = Math.max(min, Math.floor(max));
  let limit = Math.min(max, Math.max(min, Math.floor(start)));
  let mode = limit < max ? 'grow' : 'hold';
  /** the rate of the level before the last doubling (grow) */
  let prevRate = null;
  /** the rate and the mean time per file of the held count's first window */
  let holdRate = null;
  let holdFileMs = null;
  let holdLeft = HOLD_WINDOWS;
  let winStart = now();
  let winBytes = 0;
  let winFiles = 0;
  let winFailed = 0;
  let winMs = 0;
  let winShort = false;
  const history = [];
  const listeners = new Set();

  const set = (next, reason, rate) => {
    next = Math.min(max, Math.max(min, Math.floor(next)));
    if (history.length >= HISTORY_MAX) history.shift();
    history.push({ at: now(), from: limit, to: next, reason, rate: rate == null ? null : Math.round(rate) });
    if (next === limit) return;
    limit = next;
    for (const fn of listeners) fn(limit);
  };
  const hold = () => { mode = 'hold'; holdRate = null; holdFileMs = null; holdLeft = HOLD_WINDOWS; };

  const evaluate = (t) => {
    const rate = winBytes / ((t - winStart) / 1000);
    const fileMs = winMs / Math.max(1, winFiles);
    const failed = winFailed;
    const short = winShort;
    winStart = t; winBytes = 0; winFiles = 0; winFailed = 0; winMs = 0; winShort = false;
    let p;
    try { p = pressure?.() ?? null; } catch { p = null; }
    const lagLimit = p?.match ? MATCH_LAG_LIMIT_MS : LAG_LIMIT_MS;
    const strain = failed > 0 ? 'failed' : Number(p?.lagMs) > lagLimit ? 'lag' : Number(p?.heap) > HEAP_LIMIT ? 'memory' : '';
    if (strain) {
      set(Math.ceil(limit / 2), strain, rate);
      prevRate = null;
      hold();
      return;
    }
    // the queue ran short: the lanes were not all busy, so the rate says nothing about them
    if (short) return;
    if (mode === 'grow') {
      if (prevRate == null || rate >= prevRate * GAIN) {
        prevRate = rate;
        if (limit < max) set(limit * 2, 'grow', rate);
        else { set(limit, 'max', rate); hold(); }
      } else {
        // the last doubling did not pay: back to the level before it
        set(limit / 2, 'knee', rate);
        hold();
      }
      return;
    }
    // hold: the first window sets the reference
    if (holdRate == null) { holdRate = rate; holdFileMs = fileMs; }
    else if (fileMs > holdFileMs * SLOW && rate < holdRate * GAIN && limit > min) {
      set(Math.ceil(limit / 2), 'slow', rate);
      hold();
      return;
    }
    if (--holdLeft <= 0) {
      if (limit < max) { mode = 'grow'; prevRate = rate; set(limit * 2, 'probe', rate); } else hold();
    }
  };

  return {
    /** Small-file lanes that may run now. */
    get limit() { return limit; },
    /** The decisions so far: { at, from, to, reason, rate (bytes/s) }. */
    get history() { return history.slice(); },
    /**
     * Call when a small file finished. ok: saved or already there (false: failed); ms: how long it took; short: the
     * queue held fewer files than lanes when it finished (the run's tail).
     */
    fileDone(bytes, ok = true, ms = 0, short = false) {
      winFiles++;
      winMs += ms;
      if (short) winShort = true;
      if (ok) winBytes += bytes; else winFailed++;
      const t = now();
      if (t - winStart >= WINDOW_MS && winFiles >= limit) evaluate(t);
    },
    /** Called with the new limit whenever it changes. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** A fixed lane count (tests, a caller that asks for one): the same shape, never changes. */
export function fixedLanes(n) {
  const limit = Math.max(1, Math.floor(n));
  return { get limit() { return limit; }, get history() { return []; }, fileDone() {}, onChange() { return () => {}; } };
}
