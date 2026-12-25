// public/js/battle/candidatePool.js — (fork) the page's simulation pool for PRTS rehearsals (docs/host-browser-bots.md B14).
// The bot Worker hands over a task's candidate BattleSpecs (`candidates`); this pool gives each to one of its Workers
// (bot Workers in their pool role, `candidate` jobs) and passes every outcome back. Seats share the Workers fairly: each
// free Worker takes the next candidate of the next task in turn (round robin), so with three seats rehearsing each gets
// about a third of the pool and none waits for another to finish.
//
// Workers are built lazily, when candidates wait and no Worker is free, never more than `size` (at most POOL_MAX_WORKERS),
// and reused across tasks; dispose() ends them. A Worker that cannot be built or fails is dropped and its candidate given
// back as `failed`, which the bot Worker simulates itself: fewer Workers, never a lost candidate. With none left every
// candidate goes back that way, which is today's single-Worker rehearsal.
//
//   const pool = createCandidatePool({ size, spawn })
//   pool.submit(owner, { items: [{ index, spec }], playerId, cap }, (index, outcome, failed) => …)
//   pool.cancel(owner) · pool.dispose() · pool.stats()
//
// `spawn(onMessage, onFail)` → { post(msg), loaded: Promise, terminate() } is the page's Worker start (botHost.js): the
// same Worker script and content as the bot Worker. Pure otherwise, so tests run it with fake Workers.

/** The most simulation Workers a page runs (owner's cap, 2026-12-19). */
export const POOL_MAX_WORKERS = 8;

/**
 * The pool size of this browser: hardware threads less two (the page and the bot Worker), at most POOL_MAX_WORKERS, and
 * none on a phone or tablet (a touch-primary screen: the single bot Worker, as before).
 * @param {{ hardwareConcurrency?: number, coarse?: boolean }} o
 */
export function poolSizeFor({ hardwareConcurrency = 0, coarse = false } = {}) {
  if (coarse) return 0;
  const n = Math.floor(Number(hardwareConcurrency) || 0) - 2;
  return Math.max(0, Math.min(POOL_MAX_WORKERS, n));
}

/** This browser's pool size (the same touch-primary test as ui/device.js `primaryCoarse`); 0 outside a page (Node). */
export function defaultPoolSize(win = globalThis) {
  if (!win.document) return 0;
  let coarse;
  try { coarse = !!win.matchMedia?.('(pointer: coarse)')?.matches; } catch { coarse = false; }
  return poolSizeFor({ hardwareConcurrency: win.navigator?.hardwareConcurrency, coarse });
}

/**
 * @param {{ size: number, spawn: (onMessage: (msg: any) => void, onFail: (why: string) => void) => { post: (msg: any) => void, loaded: Promise<void>, terminate: () => void }, log?: any }} o
 */
export function createCandidatePool({ size, spawn, log = console }) {
  let limit = Math.max(0, Math.min(POOL_MAX_WORKERS, Math.floor(size) || 0));
  /** @type {Array<{ inst: any, busy: null | { owner: string, index: number, id: string }, dead: boolean }>} */
  const workers = [];
  /** @type {Map<string, { queue: Array<{ index: number, spec: any }>, playerId: string, cap: number, onResult: Function }>} */
  const owners = new Map();
  /** owners in turn order (round robin) */
  let turn = [];
  let next = 0;
  let seq = 0;
  let disposed = false;

  const giveBack = (owner, index) => { try { owners.get(owner)?.onResult(index, null, true); } catch (e) { log.warn?.('[candidatePool] result', e); } };

  const drop = (w, why) => {
    if (w.dead) return;
    w.dead = true;
    // never rebuilt: a Worker that failed once (no memory, a load error) would fail again, so the pool shrinks for good
    limit = Math.max(0, limit - 1);
    try { w.inst?.terminate(); } catch { /* ignore */ }
    log.warn?.('[candidatePool] a Worker is out', why);
    const busy = w.busy;
    w.busy = null;
    if (busy) giveBack(busy.owner, busy.index);
    fill();
  };

  const live = () => workers.filter((w) => !w.dead);
  const pending = () => { let n = 0; for (const o of owners.values()) n += o.queue.length; return n; };

  const running = (owner) => workers.filter((w) => !w.dead && w.busy?.owner === owner).length;

  /**
   * The next owner with a candidate waiting, in turn: first one below its fair share (the live Workers over the owners with
   * work, rounded up), else any (a free Worker never idles while candidates wait). A seat that came first and took every
   * Worker hands them over as its candidates finish (each a fraction of a second).
   */
  const nextOwner = () => {
    turn = turn.filter((k) => owners.has(k));
    const waiting = turn.filter((k) => owners.get(k).queue.length);
    if (!waiting.length) return null;
    const share = Math.ceil(Math.max(1, live().length) / waiting.length);
    for (const fair of [true, false]) {
      for (let i = 0; i < turn.length; i++) {
        const k = turn[(next + i) % turn.length];
        if (!owners.get(k).queue.length || (fair && running(k) >= share)) continue;
        next = (next + i + 1) % turn.length;
        return k;
      }
    }
    return null;
  };

  const grow = () => {
    if (disposed || live().length >= limit) return null;
    /** @type {any} */
    const w = { inst: null, busy: null, dead: false };
    try {
      w.inst = spawn((msg) => onMessage(w, msg), (why) => drop(w, why));
    } catch (e) {
      log.warn?.('[candidatePool] no Worker', e);
      limit = live().length; // fewer Workers from here on
      return null;
    }
    workers.push(w);
    w.inst.loaded.catch((e) => drop(w, String((e && e.message) || e)));
    return w;
  };

  function fill() {
    if (disposed) return;
    for (;;) { // loop-cap: each pass assigns one waiting candidate to one free Worker
      if (!pending()) break;
      let w = live().find((x) => !x.busy);
      if (!w) w = grow();
      if (!w) break;
      const owner = nextOwner();
      if (!owner) break;
      const o = owners.get(owner);
      const item = o.queue.shift();
      const id = `c${++seq}`;
      w.busy = { owner, index: item.index, id };
      const msg = { t: 'candidate', id, spec: item.spec, cap: o.cap, playerId: o.playerId };
      w.inst.loaded.then(() => { if (!w.dead && w.busy?.id === id) w.inst.post(msg); }, () => { /* drop() gave it back */ });
    }
    // nothing can run them: every waiting candidate goes back to the bot Worker
    if (!live().length && limit <= 0) {
      for (const [owner, o] of owners) for (const item of o.queue.splice(0)) giveBack(owner, item.index);
    }
  }

  function onMessage(w, msg) {
    if (!msg || w.dead) return;
    if (msg.t === 'load-failed') { drop(w, msg.message); return; }
    const busy = w.busy;
    if (!busy || msg.id !== busy.id) return;
    if (msg.t === 'candidate-done') {
      w.busy = null;
      try { owners.get(busy.owner)?.onResult(busy.index, msg.outcome ?? null, false); } catch (e) { log.warn?.('[candidatePool] result', e); }
      fill();
    } else if (msg.t === 'failed') {
      w.busy = null;
      giveBack(busy.owner, busy.index);
      fill();
    }
  }

  return {
    submit(owner, { items, playerId, cap }, onResult) {
      if (disposed || limit <= 0) { for (const it of items) onResult(it.index, null, true); return; }
      // a later batch of the same task (its candidate list grew) joins its queue and keeps its turn
      const known = owners.get(owner);
      if (known) known.queue.push(...items);
      else {
        owners.set(owner, { queue: items.slice(), playerId, cap, onResult });
        turn.push(owner);
      }
      fill();
    },
    /** The task no longer wants its candidates: the queued ones go, the running ones are cancelled on their Worker. */
    cancel(owner) {
      if (!owners.delete(owner)) return;
      for (const w of workers) {
        if (w.dead || w.busy?.owner !== owner) continue;
        try { w.inst.post({ t: 'cancel', id: w.busy.id }); } catch { /* ignore */ }
        w.busy = null;
      }
      fill();
    },
    dispose() {
      disposed = true;
      owners.clear();
      for (const w of workers) { w.dead = true; try { w.inst?.terminate(); } catch { /* ignore */ } }
      workers.length = 0;
    },
    stats: () => ({ workers: live().length, busy: live().filter((w) => w.busy).length, limit, waiting: pending() }),
  };
}
