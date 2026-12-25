// (fork) A PRTS seat's rehearsal on the host page's simulation pool (docs/host-browser-bots.md B14;
// server/match/botRehearsalPool.js, public/js/battle/candidatePool.js). Fake pools and fake Workers only: no browser,
// no extra load. One real prep's candidates (a few battles in this process) check that the pooled pick, whatever order
// the outcomes come back in, is the sequential RehearsalRun's pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../../server/match/bot.js';
import { PRTS_REHEARSAL_LIMITS, prtsArrangeSteps, prtsExtendCandidates } from '../../server/match/botPrtsPlacement.js';
import { CandidateRun, candidateBattle, candidateOutcome, createPooledRehearsalJob, pickOutcomes, poolableLimits,
  POOL_MAX_CANDIDATES } from '../../server/match/botRehearsalPool.js';
import { RehearsalRun } from '../../server/sim/rehearsal.js';
import { ShadowMatch } from '../../server/match/shadowMatch.js';
import { createCandidatePool, poolSizeFor, POOL_MAX_WORKERS } from '../../public/js/battle/candidatePool.js';
import { makeMatch } from './harness.js';

/** A finished stand-in battle for the ranking (`deaths` operators down at the end: UV31's `down`). */
const fake = ({ leaks = 0, kills = 9, deaths = 0, time = 50, boss = 0, kind = 'normal' }) => ({
  kind, timeLimit: 120, finished: true, step() {}, forceEnd() {},
  result: () => ({ time, reason: 'cleared',
    perPlayer: { s0: {
      leaked: Array.from({ length: leaks }, () => ({ counted: true })), killed: kills, deaths, bossDamage: boss, layerGains: {},
      down: Array.from({ length: deaths }, (_, i) => 100 + i), active: [],
    } } }),
});

/** A fixed shuffle (no randomness in tests): the outcomes come back in this order. */
const shuffled = (n, seed) => {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = seed >>> 0;
  for (let i = n - 1; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
};

test('pooled ranking: pickOutcomes in candidate order equals RehearsalRun with its early stop', () => {
  const sets = [
    [{ leaks: 2 }, { leaks: 0, kills: 5 }, { leaks: 0, kills: 7 }, { leaks: 3 }, { leaks: 0, kills: 7, deaths: 1 }],
    [{ leaks: 0 }, { leaks: 0 }, { leaks: 0, time: 40 }, { leaks: 1 }],
    [{ leaks: 4 }, { leaks: 5 }, { leaks: 4, kills: 12 }],
  ];
  for (const order of [null, 'losses']) {
    for (const set of sets) {
      const run = new RehearsalRun(set.map((o) => () => fake(o)), 's0', 100, { order });
      run.run();
      const outcomes = set.map((o) => candidateOutcome(fake(o), 's0'));
      assert.equal(pickOutcomes(outcomes, 's0', order).index, run.score.index, `same pick (${order})`);
    }
  }
  assert.equal(pickOutcomes([null, undefined], 's0').index, 0, 'nothing scored: the first candidate');
});

test('pooled rehearsal: only PRTS ranking without adaptive limits, at most 64 candidates', () => {
  assert.equal(poolableLimits(PRTS_REHEARSAL_LIMITS), true);
  assert.equal(poolableLimits(null), false, 'the legacy ranking stays on the single Worker');
  assert.equal(poolableLimits({ order: 'losses', stage: 2, tickBudget: 0 }), false, 'an adaptive stop depends on the order');
  assert.equal(POOL_MAX_CANDIDATES, 64);
  const self = { candidatePool: {}, wave: {}, requireCs: false, version: null };
  const inputs = [{}, {}];
  assert.equal(ShadowMatch.prototype.poolRehearsal.call(self, { inputs, limits: null }), null, 'legacy: no pool');
  assert.equal(ShadowMatch.prototype.poolRehearsal.call({ ...self, wave: null }, { inputs, limits: PRTS_REHEARSAL_LIMITS }), null, 'boss field: no pool');
  assert.equal(ShadowMatch.prototype.poolRehearsal.call({ ...self, candidatePool: null }, { inputs, limits: PRTS_REHEARSAL_LIMITS }), null, 'no pool on the page');
  assert.equal(ShadowMatch.prototype.poolRehearsal.call({ ...self, requireCs: true }, { inputs, limits: PRTS_REHEARSAL_LIMITS }), null, 'plugin room');
});

/** One PRTS prep's real candidates (round 4, solo ABYSS) and the sequential pick of the same rehearsal. */
function realPrep() {
  const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', seed: 101, botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }] });
  h.start();
  h.toPrep(4);
  const m = h.m;
  m.botRehearsal = 6;
  const ps = m.order[0];
  const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
  assert.ok(job && job.inputs.length >= 2, 'a rehearsal with candidates');
  return { h, m, ps, job };
}

/** A pool in this process: every candidate built from its spec and run here, the outcomes delivered in `order`. */
function fakePool(m, order, { fail = new Set() } = {}) {
  const pool = { calls: 0, cancelled: 0, flush: null };
  pool.submit = ({ specs, playerId, cap, offset = 0 }, onResult) => {
    pool.calls++;
    pool.flush = () => {
      pool.flush = null;
      for (const i of order(specs.length)) {
        if (fail.has(offset + i)) { onResult(offset + i, null, true); continue; }
        const run = new CandidateRun(() => candidateBattle(specs[i], m.ds), cap);
        run.run();
        onResult(offset + i, run.outcome(playerId), false);
      }
    };
    return { cancel: () => { pool.cancelled++; } };
  };
  return pool;
}

test('pooled rehearsal: the pick of shuffled outcomes (and of candidates given back) is the sequential pick', (t) => {
  const { h, m, ps, job } = realPrep();
  try {
    // the plans and inputs before the local run consumes anything
    const plans = job.plans.slice();
    const inputs = job.inputs.slice();
    const chosen = job.chosen;
    job.run();
    const sequential = plans.indexOf(job.best);
    assert.ok(sequential >= 0, 'the sequential pick is one of the candidates');
    for (const [label, order, fail] of [
      ['in order', (n) => Array.from({ length: n }, (_, i) => i), new Set()],
      ['reversed', (n) => Array.from({ length: n }, (_, i) => n - 1 - i), new Set()],
      ['shuffled', (n) => shuffled(n, 7), new Set()],
      ['shuffled, two given back', (n) => shuffled(n, 11), new Set([0, inputs.length - 1])],
    ]) {
      const pool = fakePool(m, order, { fail });
      const pooled = createPooledRehearsalJob(m, ps, chosen, plans, inputs, job.cap, PRTS_REHEARSAL_LIMITS, pool);
      assert.ok(pooled, 'the job takes the candidates');
      assert.equal(pool.calls, 0, 'nothing goes to the pool before the first run (after the plan ack)');
      assert.equal(pooled.run(), false, 'waiting for the pool');
      assert.equal(pool.calls, 1);
      assert.ok(pooled.idle() instanceof Promise, 'nothing to simulate here: the Worker waits');
      pool.flush();
      let guard = 0;
      while (!pooled.run() && guard++ < 10) { /* the given-back candidates run here */ }
      assert.equal(pooled.done, true, `${label}: done`);
      assert.equal(plans.indexOf(pooled.best), sequential, `${label}: the sequential pick`);
      assert.equal(pooled.stats.simulated.length, inputs.length, 'every candidate simulated');
    }
    t.diagnostic(`${inputs.length} candidates, pick ${sequential}`);
  } finally {
    h.m.dispose();
  }
});

test('pooled rehearsal: while the window lasts the list grows around the best, distinct, at most 64', (t) => {
  const { h, m, ps, job } = realPrep();
  try {
    const plans = job.plans.slice();
    const inputs = job.inputs.slice();
    const pool = fakePool(m, (n) => shuffled(n, 3));
    const pooled = createPooledRehearsalJob(m, ps, job.chosen, plans, inputs, job.cap, PRTS_REHEARSAL_LIMITS, pool);
    pooled.extend = (ranked, have) => prtsExtendCandidates(m, ps, job.chosen, ranked, have);
    let guard = 0;
    while (!pooled.run() && guard++ < 200) pool.flush?.();
    assert.equal(pooled.done, true, 'done once nothing new is left');
    assert.ok(pooled.plans.length > plans.length, `more candidates than the count (${plans.length} → ${pooled.plans.length})`);
    assert.ok(pooled.plans.length <= POOL_MAX_CANDIDATES);
    const sig = (pl) => [...pl.entries()].sort((a, b) => a[0] - b[0]).map(([u, k]) => `${u}@${k}:${pl.dirOf(u)}`).join(' ');
    assert.equal(new Set(pooled.plans.map(sig)).size, pooled.plans.length, 'every candidate distinct');
    assert.ok(pool.calls > 1, 'the new candidates went to the pool in later batches');
    assert.ok(pooled.plans.includes(pooled.best));
    assert.deepEqual(pooled.stats.simulated, pooled.plans.map((_, i) => i), 'all simulated: the record mark names them');
    t.diagnostic(`candidates ${plans.length} → ${pooled.plans.length} in ${pool.calls} batches`);
  } finally {
    h.m.dispose();
  }
});

test('pooled rehearsal: a deadline keeps the best finished candidate; cancel drops the rest', () => {
  const plans = [new Map([[1, '1,1']]), new Map([[1, '1,2']]), new Map([[1, '1,3']])];
  const m = { wave: { timeLimit: 60 }, battleContent: 'full', rules: {}, data: { config: {} }, newBattle: () => null };
  const ps = { playerId: 's0' };
  let deliver = null;
  let cancelled = 0;
  const pool = { submit: (_task, onResult) => { deliver = onResult; return { cancel: () => { cancelled++; } }; } };
  const job = createPooledRehearsalJob(m, ps, [], plans, [{ kind: 'normal' }, { kind: 'normal' }, { kind: 'normal' }], 100, PRTS_REHEARSAL_LIMITS, pool);
  assert.ok(job);
  job.run(0);
  deliver(2, candidateOutcome(fake({ leaks: 0 }), 's0'), false);
  deliver(0, candidateOutcome(fake({ leaks: 3 }), 's0'), false);
  deliver(2, candidateOutcome(fake({ leaks: 9 }), 's0'), false); // a repeat changes nothing
  assert.equal(job.run(0), false, 'candidate 1 is still out');
  assert.equal(job.best, plans[2], 'the best finished one so far');
  job.cancel();
  assert.equal(cancelled, 1, 'the pool is told');
  assert.deepEqual(job.stats.simulated, [0, 2], 'the record mark lists what was simulated');
});

/** Fake Workers: each answers its candidate when the test says so. */
function fakeWorkers({ failSpawnAfter = Infinity } = {}) {
  const made = [];
  const spawn = (onMessage, onFail) => {
    if (made.length >= failSpawnAfter) throw new Error('no memory');
    const w = { posted: [], onMessage, onFail, terminated: false };
    w.post = (msg) => w.posted.push(msg);
    w.loaded = Promise.resolve();
    w.terminate = () => { w.terminated = true; };
    w.answer = () => {
      const msg = w.posted.filter((p) => p.t === 'candidate').at(-1);
      onMessage({ t: 'candidate-done', id: msg.id, outcome: { owner: msg.playerId, spec: msg.spec } });
    };
    made.push(w);
    return w;
  };
  return { made, spawn };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('candidate pool: lazy Workers, a fair share per seat, results back to their seat', async () => {
  const { made, spawn } = fakeWorkers();
  const pool = createCandidatePool({ size: 8, spawn, log: {} });
  assert.equal(made.length, 0, 'no Worker before the first candidates');
  const got = { a: [], b: [], c: [] };
  for (const owner of ['a', 'b', 'c']) {
    pool.submit(owner, { items: Array.from({ length: 6 }, (_, i) => ({ index: i, spec: `${owner}${i}` })), playerId: owner, cap: 10 },
      (index, outcome, failed) => got[owner].push({ index, outcome, failed }));
  }
  await tick();
  assert.equal(made.length, 8, 'capped at the pool size');
  // seat a came first and took six Workers; once they are free, the seats still waiting share them
  for (const w of made) w.answer();
  await tick();
  const second = made.map((w) => w.posted.filter((p) => p.t === 'candidate').at(-1).playerId);
  const share = (k) => second.filter((p) => p === k).length;
  assert.equal(share('b'), 4, `seat b gets half (${second.join('')})`);
  assert.equal(share('c'), 4, `seat c gets half (${second.join('')})`);
  for (let guard = 0; guard < 50 && (pool.stats().busy || pool.stats().waiting); guard++) {
    for (const w of made) w.answer(); // an idle Worker's repeat answer is ignored
    await tick();
  }
  for (const k of ['a', 'b', 'c']) {
    assert.deepEqual(got[k].map((r) => r.index).sort((x, y) => x - y), [0, 1, 2, 3, 4, 5], `seat ${k}: all six back`);
    assert.ok(got[k].every((r) => r.outcome.owner === k && !r.failed), `seat ${k}: its own outcomes`);
  }
  assert.equal(made.length, 8, 'Workers are reused, never more than the size');
  pool.dispose();
  assert.ok(made.every((w) => w.terminated), 'disposed with the match');
});

test('candidate pool: a Worker that cannot start or fails means fewer Workers, never a lost candidate', async () => {
  const { made, spawn } = fakeWorkers({ failSpawnAfter: 2 });
  const pool = createCandidatePool({ size: 8, spawn, log: {} });
  const got = [];
  pool.submit('a', { items: [0, 1, 2, 3].map((i) => ({ index: i, spec: i })), playerId: 'a', cap: 10 }, (index, outcome, failed) => got.push({ index, failed }));
  await tick();
  assert.equal(made.length, 2, 'the third start failed: two Workers');
  made[0].onFail('crashed');
  assert.deepEqual(got, [{ index: 0, failed: true }], 'its candidate goes back to the bot Worker');
  assert.equal(pool.stats().workers, 1);
  made[1].answer();
  await tick();
  made[1].answer();
  await tick();
  made[1].answer();
  await tick();
  assert.deepEqual(got.map((r) => r.index).sort(), [0, 1, 2, 3], 'every candidate accounted for');
  made[1].onFail('crashed');
  const late = [];
  pool.submit('b', { items: [{ index: 0, spec: 0 }], playerId: 'b', cap: 10 }, (index, outcome, failed) => late.push({ index, failed }));
  assert.deepEqual(late, [{ index: 0, failed: true }], 'no Worker left: the single-Worker path');
});

test('candidate pool: cancel stops a seat, the size rule and phones', async () => {
  const { made, spawn } = fakeWorkers();
  const pool = createCandidatePool({ size: 2, spawn, log: {} });
  const got = [];
  pool.submit('a', { items: [0, 1, 2].map((i) => ({ index: i, spec: i })), playerId: 'a', cap: 10 }, (index) => got.push(index));
  await tick();
  pool.cancel('a');
  assert.ok(made.every((w) => w.posted.some((p) => p.t === 'cancel')), 'the running candidates are cancelled');
  made[0].answer();
  assert.deepEqual(got, [], 'a cancelled seat hears nothing more');
  pool.dispose();
  assert.equal(poolSizeFor({ hardwareConcurrency: 16 }), POOL_MAX_WORKERS, '16 threads: 8 Workers');
  assert.equal(poolSizeFor({ hardwareConcurrency: 6 }), 4);
  assert.equal(poolSizeFor({ hardwareConcurrency: 2 }), 0, 'two threads: no pool');
  assert.equal(poolSizeFor({ hardwareConcurrency: 16, coarse: true }), 0, 'a phone keeps the single Worker');
  const none = createCandidatePool({ size: 0, spawn, log: {} });
  const back = [];
  none.submit('x', { items: [{ index: 0 }, { index: 1 }], playerId: 'x', cap: 1 }, (index, _o, failed) => back.push([index, failed]));
  assert.deepEqual(back, [[0, true], [1, true]], 'size 0: everything simulated by the bot Worker');
});
