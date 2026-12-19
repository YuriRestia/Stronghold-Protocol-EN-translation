// (fork) PRTS's buy probes in a real browser match (docs/host-browser-bots.md B14; server/match/botRunner.js
// createProbeStage / planWithProbes, server/match/botPrtsProbe.js fed mode): the plan stage is split at her buy decision, the
// probe battles go to the page's simulation pool, and the buy follows what came back. The pick equals count mode's with
// every probe in, whatever order they finish in; a timeout falls back to what came back (none: the static order); the
// stage's time comes out of the seat's window; without the pool nothing changes. Fake pools and timers, no browser: the
// pool's "Workers" run the probe specs in this process (CandidateRun on candidateBattle), as a pool Worker does.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildContext, prtsSpendPlan } from '../../server/match/botPrtsEconomy.js';
import { PROBE_MARGIN, PROBE_PASSES, PROBE_STAGE_MS, prtsProbeStats } from '../../server/match/botPrtsProbe.js';
import { CandidateRun, candidateBattle } from '../../server/match/botRehearsalPool.js';
import { PROBE_INDEX_BASE, createBotRun, createProbeStage, planWithProbes, rehearsalWindowMs } from '../../server/match/botRunner.js';
import { createBotWorkerEnv } from '../../server/match/botWorkerEnv.js';
import { buildWorld } from '../../server/match/botWorld.js';
import { rehearsalMark } from '../../server/match/match/botTasks.js';
import { createRng } from '../../server/sim/rng.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { wire } from './fakeBotHost.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

// operators by id (appellations from data/i18n/en.json), as in bot-prts-probe.test.js
const INSIDER = 'chess_char_1_01_a';
const GUM = 'chess_char_1_10_a';
const GRAVEL = 'chess_char_2_12_a';
const METEOR = 'chess_char_3_17_a';

// The Gravel / Meteor fixture was chosen for its static order (Gravel first, Meteor within the margin) before her buy
// value read the profile table's board needs (botPrtsEconomy.js prtsNeedGain), which moves that order; the probe stage is
// tested on that close pair, so these matches run without the table (test/match/bot-prts-needs.test.js covers the needs).
// Gravel took Kazemaru's place once an operator that merges at 2 copies (data mergeCount) held a pair ticket from its
// first copy, which put Kazemaru past the margin; Gravel merges at the default 3.
const DATA_NO_TABLE = Object.fromEntries(Object.entries(DATA).filter(([k]) => k !== 'prts-unit-profiles'));
const NODE = createBotWorkerEnv(DATA_NO_TABLE);

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/**
 * The snapshot of seat 0 at a round 5 prep (a fixed wave) whose shop holds Gravel and Meteor within the margin (the
 * board of bot-prts-probe.test.js), as the server sends it with a host task (count 6: one buy decision is probed).
 */
function probeWorld() {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 20101, seats: botSeats(4), botStrategy: 'prts', data: DATA_NO_TABLE });
  try {
    h.start();
    h.toPrep(1);
    const m = h.m;
    const gd = m.gd;
    const p0 = m.order[0];
    m.botTaskLayouts = 6;
    m.round = 5; // before the planner's branches (round 6 on): her buys come from the main buy loop
    m.wave = buildNormalWave(gd, createRng(77), m.factions || [], m.round);
    m.disabledBonds = [];
    p0.bandId = 'band_justin';
    p0.lp = 25;
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.hand.fill(null);
    p0.temp.fill(null);
    p0.offers = [];
    p0.shop.level = 3;
    p0.shop.freeRefreshes = 0;
    p0.shop.frozen = false;
    p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
    p0.funds = 30;
    for (const id of [INSIDER, GUM]) give(m, p0, id, 'board', legalTileFor(m, p0, id));
    const { chess, item } = gd.shopSlots(3);
    const ids = [GRAVEL, METEOR];
    p0.shop.slots = [
      ...Array.from({ length: chess }, (_, i) => (ids[i]
        ? { kind: 'chess', id: ids[i], basePrice: gd.chessPrice(ids[i]), frozen: false, sold: false }
        : null)),
      ...Array.from({ length: item }, () => null),
    ];
    p0.shop.layout = { chess, item };
    p0.recompute();
    // the board this test relies on: the two cards within the margin, Gravel the static pick
    const plan = prtsSpendPlan(m, p0, buildContext(m, p0), { shops: [] });
    const vOf = (id) => plan.options.find((o) => p0.shop.slots[o.idx].id === id)?.v;
    assert.equal(p0.shop.slots[plan.buys[0]].id, GRAVEL, 'the static pick');
    assert.ok(vOf(GRAVEL) - vOf(METEOR) <= PROBE_MARGIN, 'the two are within the margin');
    return wire(buildWorld(m, p0, m.newBotTask(p0)));
  } finally {
    h.m.dispose();
  }
}

/** The page's pool as botRunner sees it: nothing runs until the test releases the asks (`run`), in the order it names. */
function fakePool() {
  const pool = { asks: [], cancelled: 0, submits: 0, onResult: null };
  pool.submit = ({ specs, playerId, cap, offset }, onResult) => {
    pool.submits++;
    pool.onResult = onResult;
    specs.forEach((spec, i) => pool.asks.push({ index: offset + i, spec, playerId, cap, done: false }));
    return { cancel() { pool.cancelled++; } };
  };
  /** Simulate the open asks (each to its end, as a pool Worker does) and answer them in `order` (indices into the open list). */
  pool.run = (order = null) => {
    const open = pool.asks.filter((a) => !a.done);
    const outs = open.map((a) => {
      const run = new CandidateRun(() => candidateBattle(a.spec, NODE.ds), a.cap);
      run.run();
      return run.outcome(a.playerId);
    });
    for (const k of order || open.map((_, i) => i)) {
      open[k].done = true;
      pool.onResult(open[k].index, outs[k], false);
    }
  };
  return pool;
}

const env = () => ({ ...NODE.envFor('coop'), candidatePool: { submit() { throw new Error('no layout rehearsal here'); } } });
const buys = (plan) => plan.moves.filter((x) => x.t === 'g.buy').map((x) => x.slot);

/** Drive a stage to its end with `answer(asks)` answering each pass's asks synchronously. */
function driveStage(stage, answer) {
  for (let i = 0; i < 10; i++) {
    const step = stage.next();
    if (step.done) return step.done;
    answer(step.asks);
  }
  throw new Error('the stage did not end');
}

/** A pool outcome (botRehearsalPool.js candidateOutcome) of a cleared wave with `leaks` counted leaks. */
const outcomeWith = (playerId, leaks) => ({
  kind: 'normal', timeLimit: 90,
  result: { reason: 'cleared', time: 60, synthetic: false, perPlayer: { [playerId]: {
    leaked: Array.from({ length: leaks }, () => ({ counted: true })), bossDamage: 0, killed: 20 - leaks, deaths: 0, layerGains: {},
  } } },
});

test('probe stage: the probes go to the pool before the plan, and the buy follows their result', () => {
  const world = probeWorld();
  // without the probes (no pool: today's static order)
  const plain = createBotRun(world, NODE.envFor('coop')).plan();
  /** The plan when the pool says each decision's static pick (asked first) leaks `staticLeaks` and every other option `otherLeaks`. */
  const planWith = (staticLeaks, otherLeaks, reverse = false) => {
    const stage = createProbeStage(world, env());
    let firstAsks = null;
    const done = driveStage(stage, (asks) => {
      firstAsks ||= asks;
      assert.ok(asks.length >= 2, 'the plan stage stopped at a buy decision with asks');
      assert.ok(asks.every((a) => a.index >= PROBE_INDEX_BASE && a.spec && Array.isArray(a.spec.players) && Number.isInteger(a.cap)),
        'each ask is a BattleSpec for the pool, indexed past any layout candidate');
      const answers = asks.map((a, i) => [a.index, outcomeWith(a.playerId, i === 0 ? staticLeaks : otherLeaks)]);
      for (const [index, outcome] of reverse ? answers.reverse() : answers) stage.result(index, outcome);
    });
    assert.ok(firstAsks, 'the probes were asked for before the plan was done');
    return done;
  };
  const kept = planWith(0, 5);
  assert.equal(kept.probes.changed, 0, 'the static pick tested best: kept');
  assert.deepEqual(kept.plan.moves, plain.moves, 'the same plan as the static order');
  const moved = planWith(5, 0);
  assert.ok(moved.probes.changed >= 1, 'the static pick tested worse: a rival takes it');
  assert.ok(moved.probes.passes >= 1 && moved.probes.completed === moved.probes.asked);
  assert.notDeepEqual(moved.plan.moves, plain.moves, 'the buys followed the probes');
  assert.deepEqual(planWith(5, 0, true).plan, moved.plan, 'the same plan when the answers come in reverse');
});

test('probe stage: the pick equals count mode\'s, whatever order the probes finish in', () => {
  const world = probeWorld();
  // count mode on the same snapshot: the shadow without a pool simulates the probes itself, synchronously
  const ref = createBotRun(world, NODE.envFor('coop'));
  delete ref.m.candidatePool;
  const refPlan = ref.plan();
  assert.ok(buys(refPlan).length > 0, 'count mode buys');
  const plans = [];
  for (const reverse of [false, true]) {
    const stage = createProbeStage(world, env());
    const pool = fakePool();
    const done = driveStage(stage, (asks) => {
      pool.submit({ specs: asks.map((a) => a.spec), playerId: asks[0].playerId, cap: asks[0].cap, offset: asks[0].index },
        (index, outcome) => stage.result(index, outcome));
      const n = pool.asks.filter((a) => !a.done).length;
      const order = Array.from({ length: n }, (_, i) => i);
      pool.run(reverse ? order.reverse() : order);
    });
    plans.push(done.plan);
  }
  assert.deepEqual(buys(plans[0]), buys(refPlan), 'the same buys as count mode (its probes simulated in the shadow)');
  assert.deepEqual(plans[1], plans[0], 'completion order changes nothing');
  assert.ok(prtsProbeStats(ref.m, ref.ps).sims >= 2, 'count mode did probe this decision');
});

test('probe stage: a timeout keeps what came back, else the static order; a pool that gives back means not tested', async () => {
  const world = probeWorld();
  const plain = createBotRun(world, NODE.envFor('coop')).plan();
  // nothing comes back: the (fake) timer ends the wait, and the last pass plans the static order
  const pool = fakePool();
  const waits = [];
  let fire = null;
  const running = planWithProbes(world, env(), { pool, timer: (fn, ms) => { waits.push(ms); fire = fn; return 1; }, clearTimer() {} });
  assert.ok(fire, 'the first pass asked and waits for the pool');
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0 && waits[0] <= PROBE_STAGE_MS, `the wait is bounded by the stage (${waits[0]} ms)`);
  fire();
  const timedOut = await running;
  assert.deepEqual(timedOut.plan.moves, plain.moves, 'no probe back: the static order, the same plan as without the pool');
  assert.equal(timedOut.probes.completed, 0);
  assert.equal(pool.submits, 1, 'no second ask after the timeout');
  assert.equal(pool.cancelled, 1, 'what the pool still holds is dropped');
  // one probe back before the timeout: it is used, the others count as not tested (count mode with a short budget)
  const part = fakePool();
  let fire2 = null;
  const partial = planWithProbes(world, env(), { pool: part, timer: (fn) => { fire2 = fn; return 1; }, clearTimer() {} });
  const open = part.asks.slice();
  const run0 = new CandidateRun(() => candidateBattle(open[0].spec, NODE.ds), open[0].cap);
  run0.run();
  open[0].done = true;
  part.onResult(open[0].index, run0.outcome(open[0].playerId), false);
  fire2();
  const half = await partial;
  assert.equal(half.probes.completed, 1);
  assert.deepEqual(half.plan.moves, plain.moves, 'a decision short of its rivals\' probes keeps the static pick');
  // a pool that gives every probe back (its Workers failed): not tested, the static order, no second ask
  const back = fakePool();
  back.submit = ({ specs, offset }, onResult) => {
    back.submits++;
    specs.forEach((_, i) => onResult(offset + i, null, true));
    return { cancel() {} };
  };
  const failed = await planWithProbes(world, env(), { pool: back });
  // a probe given back is a failed simulation, as in count mode: its decision keeps the static pick, and the budget it did
  // not use may go to a later decision, which asks once more (at most PROBE_PASSES asks in all)
  assert.ok(back.submits >= 1 && back.submits <= PROBE_PASSES, `${back.submits} asks`);
  assert.equal(failed.probes.completed, 0);
  assert.deepEqual(failed.plan.moves, plain.moves, 'nothing tested: the static order');
});

test('probe stage: its time comes out of the seat\'s window; it stops asking at its cap', () => {
  const world = probeWorld();
  let clock = 0;
  const stage = createProbeStage(world, env(), { now: () => clock });
  const first = stage.next();
  assert.ok(first.asks.length >= 2);
  clock = 1800; // the pool took 1.8 s
  const pool = fakePool();
  pool.submit({ specs: first.asks.map((a) => a.spec), playerId: first.asks[0].playerId, cap: first.asks[0].cap,
    offset: first.asks[0].index }, (index, outcome) => stage.result(index, outcome));
  pool.run();
  const { probes } = driveStage(stage, () => assert.fail('no second ask'));
  assert.equal(probes.ms, 1800);
  const WINDOW = 15000;
  const rehearsal = rehearsalWindowMs(WINDOW, probes);
  assert.equal(rehearsal + probes.ms, WINDOW, 'probes plus rehearsal fill the 15 s window, no more');
  assert.equal(rehearsalWindowMs(WINDOW, null), WINDOW, 'no probes: the whole window');
  assert.equal(rehearsalWindowMs(2000, { ms: 2500 }), 0, 'never below 0');
  // past the stage's cap nothing is asked: the stage plans at once with what is in (here nothing)
  clock = 0;
  const late = createProbeStage(world, env(), { now: () => clock });
  clock = PROBE_STAGE_MS;
  const step = late.next();
  assert.ok(step.done, 'no asks past the cap');
  assert.equal(step.done.probes, null);
  // the record keeps the summary in the seat's rehearsal mark; a malformed one is dropped, the mark kept
  const mark = rehearsalMark({ candidates: 3, completed: 2, choice: 1, simulated: [0, 1], pooled: true, probes });
  assert.deepEqual(mark.probes, { asked: probes.asked, completed: probes.completed, passes: 1, ms: 1800, changed: probes.changed });
  const bad = rehearsalMark({ candidates: 3, completed: 2, choice: 1, simulated: [0, 1], probes: { asked: 2, completed: 3, passes: 1, ms: 1, changed: 0 } });
  assert.equal(bad.probes, undefined);
  assert.equal(bad.choice, 1);
});

test('probe stage: no pool means today\'s plan; a seat that is not PRTS asks nothing', () => {
  const world = probeWorld();
  // the stage on a legacy seat: one pass, no asks, the plain plan
  const legacy = wire(world);
  legacy.strategies = Object.fromEntries(Object.keys(legacy.strategies).map((k) => [k, 'legacy']));
  const stage = createProbeStage(legacy, env());
  const step = stage.next();
  assert.ok(step.done, 'nothing asked');
  assert.equal(step.done.probes, null);
  assert.deepEqual(step.done.plan.moves, createBotRun(legacy, NODE.envFor('coop')).plan().moves);
  // a PRTS seat without the pool (a phone: botWorker.js plans with createBotRun alone) simulates nothing: the static order
  const run = createBotRun(world, NODE.envFor('coop'));
  assert.equal(run.probing, false);
  run.plan();
  assert.equal(prtsProbeStats(run.m, run.ps).sims, 0, 'nothing tested');
  // a gameplay-plugin room or an old version never sends its battles to the pool: no probes either
  const plugin = createBotRun(world, { ...env(), probeFeed: { results: new Map(), collect: true, asks: [] } });
  plugin.m.requireCs = 'cs-of-a-plugin-set';
  assert.equal(plugin.m.poolsContent(), false);
  const old = wire(world);
  old.match.requireCs = 'cs-of-a-plugin-set';
  assert.equal(createBotRun(old, { ...env(), probeFeed: { results: new Map(), collect: true, asks: [] } }).probing, false);
});
