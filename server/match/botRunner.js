// server/match/botRunner.js — (fork) one bot seat's prep played on the restored match (docs/host-browser-bots.md Part B2):
// the real strategy runs against the copy, and every game action it takes there is recorded as the `g.*` intent a human
// would send. Used by the host's Worker and, in Node, by the parity test's fake host; it has no idea which one runs it.
//
//   const run = createBotRun(world, env);
//   run.plan()          → { moves, memo? }: economy and the default layout (`batch: 'plan'`); (fork) `memo`: a PRTS
//                         seat's leak forecast of the round, when it published one (botPrtsLeakSignal.js)
//   run.rehearse(ms)    → true when finished, false when `ms` ran out (the best layout so far stands)
//   run.finish()        → { moves, memo }: the rehearsed layout, temp and Ready (`batch: 'final'`)
//   run.pick()          → { moves, memo }: a band or card pick (`world.pick`), one move in one `final` batch
//
// (fork, docs/host-browser-bots.md B14) A PRTS seat with the page's simulation pool plans through createProbeStage /
// planWithProbes instead of run.plan(): her buy probes go to the pool before the plan batch.
//
// Runs in Node and in a browser Worker: no Node APIs. The probe stage reads the wall clock only for its own time cap.

import { encodeMemo, encodePlanMemo, seatHash } from './botWorld.js';
import { ShadowMatch } from './shadowMatch.js';
import { chooseBotBand } from './match/phases.js';
import { PROBE_PASSES, PROBE_STAGE_MS, prtsProbeResult, prtsProbeStats } from './botPrtsProbe.js';

/** Handlers whose outcome the bot can react to: their moves carry the seat hash, which the server compares. */
const REVEALING = new Set(['g.refresh', 'g.buy', 'g.reward', 'g.equip', 'g.art', 'g.levelUp', 'g.choice']);

/** Seat handler → the intent it answers. A handler a bot starts from another handler is not a move of its own. */
const SEAT_HANDLERS = {
  buy: (slot) => ({ t: 'g.buy', slot }),
  refresh: () => ({ t: 'g.refresh' }),
  freeze: () => ({ t: 'g.freeze' }),
  levelUp: () => ({ t: 'g.levelUp' }),
  sell: (uid) => ({ t: 'g.sell', uid }),
  move: (uid, to, dir) => ({ t: 'g.move', uid, to, ...(dir !== undefined ? { dir } : {}) }),
  equip: (itemUid, targetUid, replaceUid) => ({ t: 'g.equip', itemUid, targetUid, ...(replaceUid != null ? { replaceUid } : {}) }),
  useArt: (itemUid, row, col, dir) => ({ t: 'g.art', itemUid, row, col, ...(dir !== undefined ? { dir } : {}) }),
  destroy: (uid) => ({ t: 'g.destroy', uid }),
  unequip: (itemUid) => ({ t: 'g.unequip', itemUid }),
  pickReward: (idx) => ({ t: 'g.reward', idx }),
  setReady: (on) => ({ t: 'g.ready', ready: !!on }),
  resolveTemp: () => ({ t: 'bot.resolveTemp' }),
};

/**
 * @param {any} world server/match/botWorld.js buildWorld
 * @param {any} env ShadowMatch's static side; `hashEvery` (tests) puts the seat hash on every move; (fork) `probeFeed`: the
 *   probe stage's results (createProbeStage), taken only by a PRTS seat in a room whose battles the pool may run
 */
export function createBotRun(world, env) {
  const m = new ShadowMatch(world, env);
  const ps = m.order.find((p) => p.seat === world.seat);
  if (!ps) throw new Error(`no seat ${world.seat} in the snapshot`);
  const bot = m.botFor(ps);
  // (fork, B14) botPrtsProbe.js fed mode: set before the plan, so the prep's probe ledger starts with it
  const probing = !!env.probeFeed && bot.id === 'prts' && m.poolsContent();
  if (probing) m.prtsProbeFeed = env.probeFeed;
  let moves = [];
  let depth = 0;

  /** Run one handler; at depth 0 a call that succeeded is a move. A refused call changed nothing and is not sent. */
  const recording = (fn, toMove, self) => (...args) => {
    depth++;
    let res;
    try { res = fn.apply(self, args); } finally { depth--; }
    if (depth === 0 && !(res && res.error)) {
      const move = toMove(...args);
      if (env.hashEvery || REVEALING.has(move.t)) move.x = seatHash(ps);
      moves.push(move);
    }
    return res;
  };
  for (const [name, toMove] of Object.entries(SEAT_HANDLERS)) ps[name] = recording(ps[name], toMove, ps);
  m.pickPersonalChoice = (() => {
    const real = m.pickPersonalChoice;
    return (who, idx, choiceId) => (who === ps
      ? recording(() => real.call(m, who, idx, choiceId), () => ({ t: 'g.choice', idx, choiceId }), m)()
      : real.call(m, who, idx, choiceId));
  })();

  const take = () => { const out = moves; moves = []; return out; };
  /** Step a generator to its end. */
  const drive = (gen) => { let r; do { r = gen.next(); } while (!r.done); return r.value; }; // loop-cap: generator

  let job = null;
  return {
    m,
    ps,
    /** (fork) This run takes the probe stage's results (a PRTS seat whose battles the pool may run). */
    probing,
    plan() {
      // (fork) a PRTS seat with the page's simulation pool (env.candidatePool) offers its wave-round rehearsal to it
      // (ShadowMatch.poolRehearsal); every other seat rehearses here exactly as before
      const pooled = !!m.candidatePool && bot.id === 'prts';
      job = drive(bot.prepBegin(m, ps, { delegate: false, pooled })) || null;
      // (fork, PRTS playbook RH5) the seat's leak forecast of this round, for the seats after it (botWorld.js encodePlanMemo)
      const memo = encodePlanMemo(ps, m.round);
      return { moves: take(), ...(memo ? { memo } : {}) };
    },
    rehearse(budgetMs = Infinity) {
      if (!job || job.done) return true;
      return job.run(budgetMs);
    },
    /** A promise for the next pooled outcome while the job has nothing to simulate here; null otherwise. */
    idle() {
      return job && !job.done && typeof job.idle === 'function' ? job.idle() : null;
    },
    /**
     * What the rehearsal simulated and chose, for the record's mark (match/botTasks.js rehearsalMark): null without a job. A
     * job run here simulated its candidates in order, so its simulated set is the first `considered` of them.
     */
    rehearsalStats() {
      const s = job && job.stats;
      if (!s) return null;
      const candidates = s.candidates ?? job.plans?.length ?? 0;
      const simulated = Array.isArray(s.simulated) ? s.simulated : Array.from({ length: Math.min(candidates, s.considered || 0) }, (_, i) => i);
      // (fork, PRTS playbook RH2) a hyper's job with two prepared layouts names the one it fielded
      const fielded = typeof job.fieldedIndex === 'function' ? job.fieldedIndex() : null;
      const choice = Number.isInteger(fielded) ? fielded : s.choice || 0;
      return { candidates, completed: s.completed || 0, choice, simulated, ...(s.pooled ? { pooled: true } : {}) };
    },
    pick() {
      let move;
      if (world.pick === 'band') move = { t: 'g.band', bandId: chooseBotBand(m, ps) };
      else {
        const avail = m.sp.cards.filter((c) => m.spCardAvailable(c)).map((c) => c.idx);
        move = { t: 'g.choice', idx: bot.pickCard(m, ps, m.sp.cards, avail) };
      }
      return { moves: [move], memo: encodeMemo(ps) };
    },
    finish() {
      // out of budget: `job.best` holds the best layout so far (bot.js createRehearsalJob), which stands as the result
      if (job && !job.done) {
        job.cancel?.(); // a pooled job: what the pool still holds is dropped
        job.done = true;
      }
      drive(bot.prepEnd(m, ps, job));
      return { moves: take(), memo: encodeMemo(ps) };
    },
  };
}

/** The probe stage's pool indices start here, far past any rehearsal candidate's (at most 64), so none is taken for one. */
export const PROBE_INDEX_BASE = 1000;

const wallNow = () => (typeof performance !== 'undefined' ? performance.now() : 0);

/**
 * (fork, docs/host-browser-bots.md B14) A PRTS seat's plan stage split at her buy decisions, for the page's simulation
 * pool. Each pass plans the prep on a fresh restore of the same snapshot (the same streams, so the same decisions) with the
 * probe results in so far (botPrtsProbe.js fed mode): a buy decision whose probes are all in decides as count mode
 * decides; one whose probes are missing asks for them and keeps its static pick in that pass. The asks go to the pool;
 * the next pass plans again with their outcomes. The first pass that asks for nothing new is the plan. After PROBE_PASSES
 * asking passes, or PROBE_STAGE_MS, or expire(), a last pass plans with what came back and asks nothing: a probe not
 * back counts as not tested (the static order for its decision). A seat that is not PRTS, or a room whose battles the
 * pool may not run, plans in one pass as before.
 *
 * Determinism: results are kept by probe (seat state and option), never by arrival, so the plan depends only on which
 * probes completed, not on the order they did; with all of them in it is count mode's plan.
 *
 *   const stage = createProbeStage(world, env)
 *   stage.next()                   → { asks: [{ index, spec, playerId, cap }] } | { done: { run, plan, probes } }
 *   stage.result(index, outcome)   an ask's pool outcome (null: none); stage.failed(index): the pool gave it back
 *   stage.pending() · stage.left() · stage.expire()
 *
 * `probes` (null when nothing was asked): { asked, completed, passes, ms, changed }, `ms` the stage's wall time, plans
 * included, which the seat's rehearsal window gives up (rehearsalWindowMs).
 * @param {any} world @param {any} env as createBotRun's, with the page's `candidatePool`
 * @param {{ now?: () => number, stageMs?: number, passes?: number }} [opts]
 */
export function createProbeStage(world, env, { now = wallNow, stageMs = PROBE_STAGE_MS, passes = PROBE_PASSES } = {}) {
  const t0 = now();
  /** probe key → its result (null: none; also a probe the pool gave back, as a failed simulation in count mode) */
  const results = new Map();
  /** pool index → its ask, while out */
  const open = new Map();
  let seq = PROBE_INDEX_BASE;
  let pass = 0;
  let expired = false;
  let asked = 0;
  let completed = 0;
  let done = false;
  const take = (index) => {
    const ask = open.get(index);
    if (!ask || done) return null;
    open.delete(index);
    return ask;
  };
  return {
    next() {
      const collect = !expired && pass < passes && now() - t0 < stageMs;
      const feed = { results, collect, asks: [] };
      const run = createBotRun(world, { ...env, probeFeed: feed });
      const plan = run.plan();
      if (run.probing && feed.asks.length) {
        pass++;
        const asks = feed.asks.map((a) => {
          const index = seq++;
          open.set(index, a);
          return { index, spec: a.spec, playerId: a.playerId, cap: a.cap };
        });
        asked += asks.length;
        return { asks };
      }
      done = true;
      open.clear();
      const probes = run.probing && asked > 0
        ? { asked, completed, passes: pass, ms: Math.max(0, Math.round(now() - t0)), changed: prtsProbeStats(run.m, run.ps).changed }
        : null;
      return { done: { run, plan, probes } };
    },
    result(index, outcome) {
      const ask = take(index);
      if (!ask) return;
      const probe = prtsProbeResult(ask, outcome ?? null);
      results.set(ask.key, probe);
      if (probe) completed++;
    },
    failed(index) {
      const ask = take(index);
      // no probe, known at once: charged like a simulation that failed in count mode, never asked again
      if (ask) results.set(ask.key, null);
    },
    pending: () => open.size,
    /** Wall ms left before the stage stops asking. */
    left: () => Math.max(0, stageMs - (now() - t0)),
    expire() { expired = true; },
  };
}

/**
 * (fork, B14) The probe stage on the page's pool (botWorker.js pagePool: `submit({ specs, playerId, cap, offset }, onResult)`
 * → `{ cancel }`): every pass's asks go out at once and the stage waits for them, at most until its time is up. What the pool
 * still holds at the end is dropped. Null when `cancelled()` turned true while it waited.
 * @param {any} world @param {any} env
 * @param {{ pool: any, cancelled?: () => boolean, timer?: (fn: () => void, ms: number) => any, clearTimer?: (h: any) => void,
 *   now?: () => number, stageMs?: number, passes?: number }} o
 * @returns {Promise<null | { run: any, plan: { moves: any[] }, probes: null | object }>}
 */
export async function planWithProbes(world, env, { pool, cancelled = () => false, timer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (h) => clearTimeout(h), ...opts }) {
  const stage = createProbeStage(world, env, opts);
  let handle = null;
  let wake = null;
  const onResult = (index, outcome, failed) => {
    if (failed) stage.failed(index);
    else stage.result(index, outcome);
    if (!stage.pending() && wake) wake();
  };
  try {
    for (;;) { // loop-cap: createProbeStage asks in PROBE_PASSES passes at most, then plans once more and is done
      const step = stage.next();
      if (step.done) return step.done;
      const { asks } = step;
      try {
        handle = pool.submit({ specs: asks.map((a) => a.spec), playerId: asks[0].playerId, cap: asks[0].cap, offset: asks[0].index },
          onResult) || handle;
      } catch {
        for (const a of asks) stage.failed(a.index); // a pool that refuses: these probes are not tested
      }
      if (stage.pending()) {
        await new Promise((resolve) => {
          const t = timer(() => { wake = null; resolve(); }, stage.left());
          wake = () => { wake = null; clearTimer(t); resolve(); };
        });
      }
      if (cancelled()) return null;
      // the stage's time ran out with probes still out: the last pass plans with what is in
      if (stage.pending()) stage.expire();
    }
  } finally {
    try { handle?.cancel(); } catch { /* the pool is gone */ }
  }
}

/** (fork, B14) The rehearsal's share of a seat's window once its probe stage took `probes.ms` of it. */
export function rehearsalWindowMs(windowMs, probes) {
  if (!Number.isFinite(windowMs)) return windowMs;
  return Math.max(0, windowMs - (probes && Number.isFinite(probes.ms) ? probes.ms : 0));
}
