// (fork) PRTS seats tell each other before the battle whether they expect to leak (crew-docs/PRTS-playbook.md row RH5;
// server/match/botPrtsLeakSignal.js): a seat reads an earlier seat's forecast of this round, any other teammate by its
// last real battle; the hyper judges by the stacks-first order only while her anchors are taken to clear, and fields one
// of two layouts prepared from the same battles (row RH2); an anchor that hears a teammate will leak ranks own losses
// right after the leaks. Stand-in battles for the rehearsals and a scripted page for the browser path: no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateC2S } from '../../shared/protocol.js';
import { runSteps } from '../../server/match/bot.js';
import { buildWorld, applyPlanMemo, encodePlanMemo } from '../../server/match/botWorld.js';
import { createBotRun, createBotWorkerEnv } from '../../server/match/botWorkerEnv.js';
import { ShadowMatch } from '../../server/match/shadowMatch.js';
import { prtsArrangeSteps, prtsPrepareTwoPicks } from '../../server/match/botPrtsPlacement.js';
import { candidateOutcome, createPooledRehearsalJob } from '../../server/match/botRehearsalPool.js';
import { prtsJudgeOrder, prtsRehearsalLimits, prtsTwoPicks } from '../../server/match/botPrtsJudge.js';
import {
  LEAK_SIGNAL_FIELD,
  prtsAnchorsQuiet,
  prtsLeakedLastRound,
  prtsMateMayLeak,
  prtsPublishLeakForecast,
  prtsTeammateMayLeak,
  validLeakSignal,
} from '../../server/match/botPrtsLeakSignal.js';
import { wire } from './fakeBotHost.js';
import { DATA, makeMatch } from './harness.js';

const bot = (seat) => ({ seat, playerId: `ai_${seat}`, name: `AI${seat}`, isBot: true, connected: true });
const human = (seat) => ({ seat, playerId: `p_${seat}`, name: `P${seat}`, isBot: false, connected: true });
const CLEAN = Object.freeze({ leaked: [], perfect: true });
const LEAKED = Object.freeze({ leaked: [{ counted: true }], perfect: false });

/** A co-op match of `seats` on a wave round, the given designated roles, no battle run yet. */
function coop(seats, { roles = {}, round = null, ...opts } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seed: 5, seats, botStrategy: 'prts', ...opts });
  h.start();
  const m = h.m;
  const gd = m.gd;
  m.round = round ?? Array.from({ length: gd.lastRound }, (_, i) => i + 1)
    .find((r) => r > 1 && gd.roundCfg(r) && !gd.roundCfg(r).isBoss && !gd.roundCfg(r).isHidden);
  for (const ps of m.order) {
    const role = roles[ps.playerId];
    if (role) ps.botStrategyState = { ...(ps.botStrategyState || {}), prts: { ...(ps.botStrategyState?.prts || {}), role, designatedRole: role } };
  }
  return h;
}

/** Every reader's view of every teammate: `reader → mate → may leak`. */
const views = (m) => Object.fromEntries(m.order.map((r) => [r.playerId,
  Object.fromEntries(m.order.filter((p) => p !== r).map((p) => [p.playerId, prtsMateMayLeak(m, r, p)]))]));

test('leak signal: an earlier seat\'s forecast of this round is read, a later seat\'s never, whatever order they publish in', () => {
  const h = coop([0, 1, 2, 3].map(bot));
  try {
    const m = h.m;
    const [, a1, a2, a3] = m.order;
    // last round: seat 0 and seat 3 leaked, seats 1 and 2 were clean
    m.lastResults = new Map([['ai_0', LEAKED], ['ai_1', CLEAN], ['ai_2', CLEAN], ['ai_3', LEAKED]]);
    const before = views(m);
    // seat 1 forecasts a leak this round, seat 3 a clean round; two publication orders
    prtsPublishLeakForecast(m, a3, 0);
    const afterLater = views(m);
    prtsPublishLeakForecast(m, a1, 2);
    const one = views(m);
    delete a1[LEAK_SIGNAL_FIELD];
    delete a3[LEAK_SIGNAL_FIELD];
    prtsPublishLeakForecast(m, a1, 2);
    prtsPublishLeakForecast(m, a3, 0);
    const other = views(m);
    assert.deepEqual(one, other, 'the same readings whatever order the seats published in');
    assert.deepEqual(afterLater.ai_0, before.ai_0, 'a later seat\'s forecast changes nothing for seat 0');
    assert.deepEqual(afterLater.ai_2, before.ai_2, 'nor for seat 2');
    assert.deepEqual(one.ai_2, { ai_0: true, ai_1: true, ai_3: true }, 'seat 2: seat 1\'s forecast (leak), seat 3 by its last battle');
    assert.deepEqual(one.ai_0, { ai_1: false, ai_2: false, ai_3: true }, 'seat 0 reads nobody\'s forecast: last battles only');
    assert.deepEqual(one.ai_3.ai_1, true, 'seat 3 reads seat 1\'s forecast');
    // a forecast of another round is not this round's
    a1[LEAK_SIGNAL_FIELD] = { round: m.round - 1, leak: true };
    assert.equal(prtsMateMayLeak(m, a2, a1), false, 'last round\'s forecast is ignored: its last battle was clean');
    // the published shape
    prtsPublishLeakForecast(m, a2, 0);
    assert.deepEqual(a2[LEAK_SIGNAL_FIELD], { round: m.round, leak: false });
    assert.equal(validLeakSignal({ round: 3, leak: 'yes' }), null);
    assert.equal(validLeakSignal({ round: 0, leak: true }), null);
    assert.deepEqual(validLeakSignal({ round: 3, leak: true, extra: 1 }), { round: 3, leak: true });
  } finally {
    h.m.dispose();
  }
});

test('leak signal: a human teammate counts by its last battle; with no battle yet (round 1) every teammate may leak', () => {
  const h = coop([human(0), bot(1), bot(2), human(3)], { roles: { ai_1: 'hyper', ai_2: 'anchor' } });
  try {
    const m = h.m;
    const [p0, a1, a2, p3] = m.order;
    m.lastResults = new Map();
    assert.equal(prtsLeakedLastRound(m, p0), true, 'no result yet: may leak');
    assert.equal(prtsAnchorsQuiet(m, a1), false, 'round 1: the hyper\'s anchors may leak');
    assert.equal(prtsJudgeOrder(m, a1), 'anchor', 'so she judges by the anchor order');
    assert.equal(prtsJudgeOrder(m, a2), 'unite', 'and an anchor expects a unite phase');
    m.lastResults = new Map([['p_0', CLEAN], ['ai_1', CLEAN], ['ai_2', CLEAN], ['p_3', LEAKED]]);
    assert.equal(prtsMateMayLeak(m, a2, p3), true, 'a human who leaked last round');
    assert.equal(prtsMateMayLeak(m, a2, p0), false, 'a human who was clean');
    assert.equal(prtsJudgeOrder(m, a1), 'anchor', 'the hyper: a human anchor leaked');
    assert.equal(prtsJudgeOrder(m, a2), 'unite', 'the anchor: a human teammate leaked');
    m.lastResults.set('p_3', CLEAN);
    assert.equal(prtsJudgeOrder(m, a1), 'hyper', 'every anchor clean: the stacks-first order');
    assert.equal(prtsJudgeOrder(m, a2), 'anchor', 'nobody leaks: the anchor order unchanged');
    // a stand-in result that was not perfect counts as a leak
    m.lastResults.set('p_0', { leaked: [], perfect: false });
    assert.equal(prtsMateMayLeak(m, a2, p0), true);
    // an eliminated teammate is no anchor
    m.lastResults.set('p_0', LEAKED);
    p0.alive = false;
    assert.equal(prtsJudgeOrder(m, a1), 'hyper', 'an eliminated seat neither leaks nor holds');
  } finally {
    h.m.dispose();
  }
});

test('leak signal: the hyper ignores another hyper; the anchor hears any teammate; a boss round stays the boss order', () => {
  const h = coop([0, 1, 2, 3].map(bot), { roles: { ai_0: 'hyper', ai_1: 'hyper', ai_2: 'anchor', ai_3: 'anchor' } });
  try {
    const m = h.m;
    const [a0, a1, a2] = m.order;
    m.lastResults = new Map([['ai_0', CLEAN], ['ai_1', CLEAN], ['ai_2', CLEAN], ['ai_3', CLEAN]]);
    prtsPublishLeakForecast(m, a0, 4);
    assert.equal(prtsJudgeOrder(m, a1), 'hyper', 'the other hyper\'s leak does not move a hyper');
    assert.equal(prtsJudgeOrder(m, a2), 'unite', 'an anchor hears the hyper\'s forecast: a unite phase may come');
    assert.equal(prtsTeammateMayLeak(m, a2), true);
    prtsPublishLeakForecast(m, a2, 1);
    assert.equal(prtsJudgeOrder(m, m.order[3]), 'unite', 'seat 3 hears seat 2');
    assert.equal(prtsJudgeOrder(m, a1), 'hyper', 'seat 1 never hears the later seat 2');
    const gd = m.gd;
    const boss = Array.from({ length: gd.lastRound + 1 }, (_, i) => i + 1).find((r) => gd.roundCfg(r)?.isBoss || gd.roundCfg(r)?.isHidden);
    m.round = boss;
    m.lastResults = new Map([['ai_0', LEAKED], ['ai_1', LEAKED], ['ai_2', LEAKED], ['ai_3', LEAKED]]);
    for (const ps of m.order) assert.equal(prtsJudgeOrder(m, ps), 'boss', `${ps.playerId}: the boss order, whatever the signal`);
    assert.equal(prtsTwoPicks(m, a0), false, 'no prepared second layout on a boss round');
    assert.equal(prtsRehearsalLimits(m, a0).order, 'boss');
  } finally {
    h.m.dispose();
  }
});

/** A finished stand-in battle of `pid` with the given outcome (`deaths` operators down at the end: UV31's `down`). */
const standIn = (pid, { leaks = 0, gain = 0, deaths = 0, time = 50 }) => ({
  kind: 'normal', timeLimit: 120, finished: true, step() {}, forceEnd() {},
  result: () => ({ time, reason: 'cleared', perPlayer: { [pid]: {
    leaked: Array.from({ length: leaks }, () => ({ counted: true })), killed: 9, deaths, bossDamage: 0, layerGains: gain ? { b: gain } : {},
    down: Array.from({ length: deaths }, (_, i) => 100 + i), active: [],
  } } }),
});

/** Candidate i's stand-in: 0 a clean clear with few stacks, 1 a greedy board that leaks, the rest a leaky poor board. */
const script = (pid, i) => standIn(pid, i === 0 ? { leaks: 0, gain: 2 } : i === 1 ? { leaks: 2, gain: 9 } : { leaks: 1, gain: 1 });

/**
 * One designated hyper's final arrangement on a co-op wave round (seat 2; seats 0, 1 and 3 anchors), its job built and
 * not run, every battle a counted stand-in.
 */
function hyperPrep(judge = undefined) {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seed: 101, botStrategy: 'prts', seats: [0, 1, 2, 3].map(bot),
    ...(judge ? { prtsHyperJudge: judge } : {}) });
  h.start();
  h.toPrep(4);
  const m = h.m;
  m.botRehearsal = 6;
  for (const ps of m.order) {
    const role = ps.playerId === 'ai_2' ? 'hyper' : 'anchor';
    ps.botStrategyState = { ...(ps.botStrategyState || {}), prts: { ...(ps.botStrategyState?.prts || {}), role, designatedRole: role } };
  }
  m.lastResults = new Map(m.order.map((p) => [p.playerId, CLEAN]));
  const ps = m.order[2];
  const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
  assert.ok(job && job.inputs.length >= 2, 'a rehearsal with candidates');
  // from here every battle the match builds is a counted stand-in: the job's candidates call m.newBattle when they run
  const battles = { count: 0 };
  m.newBattle = () => script(ps.playerId, battles.count++);
  return { h, m, ps, job, battles };
}

test('hyper: two layouts from one rehearsal; the signal picks which one is fielded, with no further battle', (t) => {
  const { h, m, ps, job, battles } = hyperPrep();
  try {
    const plans = job.plans.slice();
    const inputs = job.inputs.slice();
    assert.equal(prtsTwoPicks(m, ps), true);
    assert.equal(job.limits.order, 'hyper', 'rehearsed under the stacks-first order: no early stop');
    assert.ok(Array.isArray(job.limits.outcomes), 'every outcome kept');
    assert.equal(battles.count, 0, 'nothing simulated before the run');
    // the anchors before her forecast a clean round (seat 1's forecast; seat 0 and seat 3 by their clean last battles)
    prtsPublishLeakForecast(m, m.order[1], 0);
    job.run();
    const n = inputs.length;
    assert.equal(battles.count, n, 'one battle per candidate');
    assert.equal(job.limits.outcomes.filter(Boolean).length, n, 'every candidate ran to its end and was kept');
    assert.deepEqual(job.twoPicks(), { hyper: 1, anchor: 0 }, 'the stacks-first pick and the leaks-first pick');
    assert.equal(prtsJudgeOrder(m, ps), 'hyper');
    assert.equal(job.best, plans[1], 'anchors clean: the stacks-first layout is fielded');
    assert.equal(job.fieldedIndex(), 1);
    // an anchor's forecast says leak (it arrived after her rehearsal): the other prepared layout, nothing rehearsed again
    prtsPublishLeakForecast(m, m.order[1], 3);
    assert.equal(prtsJudgeOrder(m, ps), 'anchor');
    assert.equal(job.best, plans[0], 'an anchor leaks: the leaks-first layout is fielded');
    assert.equal(job.fieldedIndex(), 0);
    prtsPublishLeakForecast(m, m.order[1], 0);
    m.lastResults.set('ai_3', LEAKED);
    assert.equal(job.best, plans[0], 'a later anchor that leaked last round counts as well');
    assert.equal(battles.count, n, 'no further battle for the second layout');
    // the page's pool: the same candidates' outcomes, back in a shuffled order, give the same two picks
    m.lastResults.set('ai_3', CLEAN);
    const limits = prtsRehearsalLimits(m, ps);
    const order = Array.from({ length: n }, (_, i) => (i * 7 + 3) % n);
    const pool = {
      flush: null,
      submit({ specs, playerId, offset = 0 }, onResult) {
        pool.flush = () => {
          for (const i of order) if (i < specs.length) onResult(offset + i, candidateOutcome(script(playerId, offset + i), playerId), false);
        };
        return { cancel() {} };
      },
    };
    const pooled = createPooledRehearsalJob(m, ps, job.chosen, plans, inputs, job.cap, limits, pool);
    prtsPrepareTwoPicks(m, ps, pooled, limits);
    pooled.run();
    pool.flush();
    let guard = 0;
    while (!pooled.run() && guard++ < 10) { /* nothing to simulate here */ }
    assert.equal(pooled.done, true);
    assert.deepEqual(pooled.twoPicks(), job.twoPicks(), 'the pooled path keeps the same two picks');
    assert.equal(pooled.best, plans[1]);
    m.lastResults.set('ai_0', LEAKED);
    assert.equal(pooled.best, plans[0], 'and switches the same way');
    t.diagnostic(`${n} candidates, ${battles.count} battles`);
  } finally {
    h.m.dispose();
  }
});

test('hyper: battles per layout rehearsal under the three switch values, and only the default keeps two layouts', (t) => {
  const counts = {};
  for (const judge of ['always', 'anchor', undefined]) {
    const { h, m, ps, job, battles } = hyperPrep(judge);
    try {
      job.run();
      counts[judge ?? 'signal'] = `${battles.count}/${job.inputs.length}`;
      assert.equal(battles.count, job.inputs.length, `${judge}: one battle per candidate`);
      const two = judge === undefined;
      assert.equal(prtsTwoPicks(m, ps), two);
      assert.equal(typeof job.twoPicks === 'function', two, `${judge}: two prepared layouts only by default`);
      assert.equal(job.limits.order, judge === 'anchor' ? 'anchor' : 'hyper');
    } finally {
      h.m.dispose();
    }
  }
  t.diagnostic(`battles / candidates: ${JSON.stringify(counts)}`);
});

/** A co-op room on the live frames: human p_0 hosts, three PRTS seats; the page plans at once and finishes at the ack. */
function hostRoom({ memoFor, tamper = () => {} }) {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seats: [human(0), bot(1), bot(2), bot(3)], seed: 5, fake: true, hostId: 'p_0',
    botExecution: 'host', botTaskLayouts: 0, botStrategy: 'prts', hostBotStrategy: 'prts' });
  const env = createBotWorkerEnv(DATA);
  const page = { worlds: [], acks: [], runs: new Map() };
  const send = (msg) => {
    const out = wire(msg);
    assert.equal(validateC2S(out), null, JSON.stringify(out).slice(0, 200));
    return h.m.handle('p_0', out);
  };
  h.onSend.push((pid, msg) => {
    if (pid !== 'p_0') return;
    if (msg.t === 'b.botTask') {
      h.m.later(1, () => {
        send({ t: 'b.botReceived', taskId: msg.taskId });
        const world = wire(msg.world);
        const run = createBotRun(world, env.envFor(world.match.modeId));
        if (world.pick) { send({ t: 'b.botMoves', taskId: msg.taskId, batch: 'final', ...wire(run.pick()) }); return; }
        page.worlds.push(world);
        page.runs.set(msg.taskId, run);
        const plan = wire(run.plan());
        const memo = memoFor(world);
        if (memo) plan.memo = memo;
        tamper(plan, world);
        send({ t: 'b.botMoves', taskId: msg.taskId, batch: 'plan', ...plan });
      });
    } else if (msg.t === 'b.botAck' && page.runs.has(msg.taskId)) {
      page.acks.push(msg);
      if (msg.stale) return;
      const run = page.runs.get(msg.taskId);
      run.rehearse();
      h.m.later(1, () => send({ t: 'b.botMoves', taskId: msg.taskId, batch: 'final', ...wire(run.finish()) }));
    }
  });
  h.page = page;
  h.env = env;
  h.m.start();
  return h;
}

test('leak signal in a browser-run room: the plan batch carries it, the next seats\' snapshots hold it, the Worker reads what the server reads', () => {
  let tampered = false;
  const h = hostRoom({
    // seat 1 forecasts a leak, seat 3 a clean round (as their planners would publish them)
    memoFor: (world) => (world.seat === 1 || world.seat === 3
      ? { [LEAK_SIGNAL_FIELD]: { round: world.match.round, leak: world.seat === 1 }, _botFocus: 'forged' }
      : null),
    // seat 1's first plan goes stale (a move whose result the server does not see): its forecast must not stand
    tamper: (plan, world) => {
      if (world.seat !== 1 || world.task.attempt !== 0) return;
      const move = plan.moves.find((mv) => mv.x);
      if (!move) return;
      move.x = '00000000';
      tampered = true;
    },
  });
  try {
    const m = h.m;
    assert.ok(h.drive(() => m.round > 1 || (m.round === 1 && m.phase === 'COMBAT'), { maxSteps: 2e5 }), 'round 1\'s prep ended');
    const seat = (s) => m.order.find((p) => p.seat === s);
    const prep = h.page.worlds.filter((w) => w.match.round === 1);
    assert.ok(prep.length >= 3, 'every PRTS seat planned in round 1');
    assert.ok(tampered, 'seat 1\'s first plan had a revealing move to tamper with');
    assert.ok(h.page.acks.some((a) => a.stale), 'the tampered plan went stale');
    assert.ok(prep.filter((w) => w.seat === 1).length >= 2, 'seat 1 planned again on a fresh snapshot');
    assert.equal(prep.filter((w) => w.seat === 1)[1].seats.find((s) => s.seat === 1)[LEAK_SIGNAL_FIELD], undefined,
      'the stale plan\'s forecast did not stand: the retry\'s snapshot has none');
    assert.deepEqual(seat(1)[LEAK_SIGNAL_FIELD], { round: 1, leak: true }, 'the server holds seat 1\'s forecast');
    assert.equal(seat(1)._botFocus === 'forged', false, 'a plan memo writes nothing but the forecast');
    // seat 2's snapshot: built after seat 1's plan ack, before seat 3's plan
    const w2 = prep.find((w) => w.seat === 2);
    const w2Seat1 = w2.seats.find((s) => s.seat === 1);
    assert.deepEqual(w2Seat1[LEAK_SIGNAL_FIELD], { round: 1, leak: true }, 'seat 2\'s snapshot holds seat 1\'s forecast');
    const sm = new ShadowMatch(w2, h.env.envFor(w2.match.modeId));
    const sps = (s) => sm.order.find((p) => p.seat === s);
    for (const mate of [0, 1, 3]) {
      assert.equal(prtsMateMayLeak(sm, sps(2), sps(mate)), prtsMateMayLeak(m, seat(2), seat(mate)),
        `seat 2's Worker reads seat ${mate} as the server (and a server-run prep) does`);
    }
    assert.equal(prtsMateMayLeak(m, seat(2), seat(1)), true, 'seat 1: its forecast');
    assert.equal(prtsMateMayLeak(m, seat(2), seat(3)), true, 'seat 3 planned later: round 1, no battle yet');
    // the helpers on their own: only a well-formed forecast of this round crosses
    const ps = seat(2);
    delete ps[LEAK_SIGNAL_FIELD];
    applyPlanMemo(ps, { [LEAK_SIGNAL_FIELD]: { round: 2, leak: true } }, 1);
    applyPlanMemo(ps, { [LEAK_SIGNAL_FIELD]: { round: 1, leak: 1 } }, 1);
    assert.equal(ps[LEAK_SIGNAL_FIELD], undefined, 'another round or a malformed forecast is dropped');
    assert.equal(encodePlanMemo(ps, 1), null, 'no forecast: the plan batch carries no memo');
    prtsPublishLeakForecast(m, ps, 0);
    assert.deepEqual(encodePlanMemo(ps, 1), { [LEAK_SIGNAL_FIELD]: { round: 1, leak: false } });
    assert.equal(encodePlanMemo(ps, 2), null);
    assert.equal(JSON.stringify(encodePlanMemo(ps, 1)).length <= 48, true, 'about 40 bytes on the plan batch');
  } finally {
    h.m.dispose();
  }
});

test('leak signal: a plan batch carries the forecast the seat published in its plan stage (botRunner)', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seed: 5, seats: [human(0), bot(1), bot(2), bot(3)], botStrategy: 'prts',
    fake: true });
  try {
    h.start();
    h.toPrep(1);
    const m = h.m;
    const ps = m.order[1];
    const env = createBotWorkerEnv(DATA);
    const plain = createBotRun(wire(buildWorld(m, ps, m.newBotTask(ps))), env.envFor(m.modeId)).plan();
    assert.equal('memo' in plain, false, 'nothing published: no memo');
    prtsPublishLeakForecast(m, ps, 1);
    const sent = createBotRun(wire(buildWorld(m, ps, m.newBotTask(ps))), env.envFor(m.modeId)).plan();
    assert.deepEqual(sent.memo, { [LEAK_SIGNAL_FIELD]: { round: m.round, leak: true } });
  } finally {
    h.m.dispose();
  }
});
