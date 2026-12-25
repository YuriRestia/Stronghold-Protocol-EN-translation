// (fork) PRTS seats played in a browser think side by side (docs/host-browser-bots.md B14, server/match/match/botTasks.js):
// one seat plans at a time, in seat order; a PRTS seat past its plan ack rehearses for its own window (15 s, never past the
// prep timer − 3 s) beside the next seats; the humans' all-Ready hurry does not cut it; its final batch waits while a seat
// still plans; the record keeps what each window simulated and chose. Fake battles and a scripted page: no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateC2S } from '../../shared/protocol.js';
import { PRTS_PREP_MARGIN_MS, PRTS_WINDOW_MS, rehearsalMark } from '../../server/match/match/botTasks.js';
import { createBotRun, createBotWorkerEnv } from '../../server/match/botWorkerEnv.js';
import { wire } from './fakeBotHost.js';
import { DATA, makeMatch } from './harness.js';

const human = (seat) => ({ seat, playerId: `p_${seat}`, name: `P${seat}`, isBot: false, connected: true });
const bot = (seat) => ({ seat, playerId: `ai_${seat}`, name: `A${seat}`, isBot: true, connected: true });
const NODE = createBotWorkerEnv(DATA);

const send = (h, pid, msg) => {
  const m = wire(msg);
  assert.equal(validateC2S(m), null, JSON.stringify(m).slice(0, 200));
  return h.m.handle(pid, m);
};

/** (B14) What a probe stage's summary looks like in a final batch's rehearsal mark. */
const PROBES = { asked: 3, completed: 3, passes: 1, ms: 2000, changed: 1 };

/**
 * A co-op match on the live frames with three AI seats of `strategy` and a page (p_0) that answers receipts and plans at
 * once and keeps each final until the test releases it (`release(taskId)`), or at once with `autoFinal`. `probeMs`: each
 * prep's plan batch goes out that long after the receipt, as after a PRTS seat's probe stage (docs/host-browser-bots.md B14),
 * and its final mark carries the stage's summary.
 */
function room({ strategy = 'prts', autoFinal = false, record = undefined, probeMs = 0 } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seats: [human(0), bot(1), bot(2), bot(3)], seed: 5, fake: true, hostId: 'p_0',
    botExecution: 'host', botTaskLayouts: 0, botStrategy: strategy, hostBotStrategy: strategy, ...(record !== undefined ? { record, seatStreams: true } : {}) });
  const page = { tasks: [], log: [], finals: new Map(), runs: new Map(), ackAt: new Map() };
  h.onSend.push((pid, msg) => {
    if (pid !== 'p_0') return;
    if (msg.t === 'b.botTask') {
      page.tasks.push(msg);
      page.log.push(`task ${msg.taskId}`);
      h.m.later(1, () => {
        send(h, pid, { t: 'b.botReceived', taskId: msg.taskId });
        const run = createBotRun(wire(msg.world), NODE.envFor(msg.world.match.modeId));
        if (msg.world.pick) { send(h, pid, { t: 'b.botMoves', taskId: msg.taskId, batch: 'final', ...wire(run.pick()) }); return; }
        page.runs.set(msg.taskId, run);
        const plan = () => send(h, pid, { t: 'b.botMoves', taskId: msg.taskId, batch: 'plan', ...wire(run.plan()) });
        if (probeMs > 0) h.m.later(probeMs, plan);
        else plan();
      });
    } else if (msg.t === 'b.botAck' && !msg.stale && page.runs.has(msg.taskId)) {
      page.log.push(`ack ${msg.taskId}`);
      page.ackAt.set(msg.taskId, h.m.sched.now());
      const run = page.runs.get(msg.taskId);
      run.rehearse();
      const final = { t: 'b.botMoves', taskId: msg.taskId, batch: 'final', ...wire(run.finish()),
        rehearsal: { candidates: 3, completed: 2, choice: 1, simulated: [0, 1], pooled: true, ...(probeMs > 0 ? { probes: PROBES } : {}) } };
      page.finals.set(msg.taskId, final);
      if (autoFinal) h.m.later(1, () => page.release(msg.taskId));
    } else if (msg.t === 'b.botHurry') page.log.push(`hurry ${msg.taskId}`);
  });
  page.release = (taskId) => {
    const final = page.finals.get(taskId);
    page.finals.delete(taskId);
    page.log.push(`final ${taskId}`);
    return send(h, 'p_0', final);
  };
  h.page = page;
  h.m.start();
  return h;
}

const prepTasks = (h) => h.page.tasks.filter((t) => !t.world.pick);

test('PRTS seats: one plans at a time, then each rehearses beside the next for its own window', () => {
  const h = room();
  try {
    // every seat's plan is acked before any final is released: the three windows overlap
    assert.ok(h.drive(() => h.page.finals.size === 3, { ready: false, maxSteps: 3e6 }), 'three seats past their plan, no final yet');
    const tasks = prepTasks(h);
    assert.equal(tasks.length, 3);
    for (const t of tasks) {
      assert.equal(t.parallel, true, 'the task says it runs beside the others');
      assert.equal(t.fullWindow, true, 'a hurry does not cut its rehearsal');
    }
    assert.equal(h.m._botRehearsing.size, 3, 'all three rehearse at once');
    assert.equal(h.m._botActive, null, 'nobody plans');
    // plans in seat order: each task went out after the previous seat's ack
    const order = h.page.log.filter((l) => /^(task|ack)/.test(l) && !l.includes('band') ).slice(-6);
    assert.deepEqual(order.map((l) => l.split(' ')[0]), ['task', 'ack', 'task', 'ack', 'task', 'ack']);
    assert.deepEqual(tasks.map((t) => t.world.seat), [1, 2, 3], 'seat order');
    for (const ack of h.allTo('p_0', 'b.botAck').slice(-3)) {
      assert.ok(Number.isInteger(ack.budgetMs) && ack.budgetMs > 0 && ack.budgetMs <= PRTS_WINDOW_MS, `the window from the ack (${ack.budgetMs})`);
    }
    // the window: 15 s, never past the prep timer − 3 s; untimed: 15 s
    const now = h.m.sched.now();
    const deadline = h.m.deadline;
    h.m.deadline = now + 10000;
    assert.equal(h.m._botWindowMs(), 10000 - PRTS_PREP_MARGIN_MS);
    h.m.deadline = now + 2000;
    assert.equal(h.m._botWindowMs(), 0, 'no time left: no rehearsal');
    h.m.deadline = now + 60000;
    assert.equal(h.m._botWindowMs(), PRTS_WINDOW_MS);
    h.m.deadline = 0;
    assert.equal(h.m._botWindowMs(), PRTS_WINDOW_MS, 'an untimed prep');
    h.m.deadline = deadline;
    // seat 3 finishes first and readies first
    const [t1, , t3] = tasks;
    h.page.release(t3.taskId);
    assert.equal(h.ps('ai_3').ready, true, 'a seat done early readies early');
    assert.equal(h.ps('ai_1').ready, false);
    h.page.release(t1.taskId);
    assert.equal(h.ps('ai_1').ready, true);
    assert.equal(h.m._botRehearsing.size, 1);
  } finally {
    h.m.dispose();
  }
});

test('PRTS seats: a final batch waits while a seat still plans; the humans\' hurry does not cut a window', () => {
  const h = room();
  try {
    // seat 1 past its plan, seat 2's task out and its plan not yet in
    assert.ok(h.drive(() => h.page.finals.size === 1 && h.m._botActive && !h.m._botActive.entry.pick, { ready: false, maxSteps: 3e6 }),
      'the first seat past its plan, the next one planning');
    const [t1] = prepTasks(h);
    const res = h.page.release(t1.taskId);
    assert.equal(res.ok, true);
    assert.equal(h.ps('ai_1').ready, false, 'held: seat 1 does not ready while seat 2 plans');
    assert.ok(h.m._botRehearsing.get(t1.taskId)?.heldFinal, 'the final is held');
    // the human readies: no hurry reaches a PRTS window
    send(h, 'p_0', { t: 'g.ready', ready: true });
    assert.ok(h.drive(() => h.page.finals.size === 2, { ready: false, maxSteps: 3e6 }), 'seat 2 past its plan');
    assert.equal(h.page.log.filter((l) => l.startsWith('hurry') && l.includes(t1.taskId)).length, 0, 'no hurry for a rehearsing seat');
    assert.ok(h.drive(() => h.page.finals.size === 2 && !h.m._botActive && !h.m._botQueue.length, { ready: false, maxSteps: 3e6 }), 'every seat planned');
    assert.ok(h.drive(() => h.ps('ai_1').ready || h.m.phase !== 'PREP', { ready: false, maxSteps: 1e5 }));
    assert.equal(h.ps('ai_1').ready, true, 'the held final went in once every seat had planned');
    assert.equal(h.m.phase, 'PREP', 'the prep waits for the windows still open');
  } finally {
    h.m.dispose();
  }
});

test('PRTS seats: a lost browser sends a rehearsing seat back to the queue; prep end cancels every window', () => {
  const h = room();
  try {
    assert.ok(h.drive(() => h.page.finals.size === 2, { ready: false, maxSteps: 3e6 }), 'two seats rehearsing');
    const before = prepTasks(h).length;
    h.m._botTaskHostLost(h.ps('p_0'));
    assert.equal(h.m._botRehearsing.size, 0, 'nothing rehearses on a lost browser');
    assert.ok(h.allTo('p_0', 'b.botCancel').length >= 2, 'the browser is told');
    assert.ok(h.m.botTaskStats.failovers >= 2);
    h.m.cancelBotTasks();
    assert.equal(h.m._botRehearsing.size, 0);
    assert.equal(h.m._botQueue.length, 0);
    assert.ok(prepTasks(h).length >= before);
  } finally {
    h.m.dispose();
  }
});

test('PRTS seats with buy probes: a probe stage delays only its own plan; the three windows still overlap', () => {
  const STAGE = 2000;
  const h = room({ probeMs: STAGE, record: true });
  try {
    assert.ok(h.drive(() => h.page.finals.size === 3, { ready: false, maxSteps: 3e6 }), 'three seats past their plan, no final yet');
    assert.equal(h.m._botRehearsing.size, 3, 'all three rehearse at once');
    const tasks = prepTasks(h);
    const at = tasks.map((t) => h.page.ackAt.get(t.taskId));
    // each seat's plan comes one probe stage after its task, and the next task follows its ack: the acks are a stage
    // apart, so the third seat starts its window about 2 stages after the first, not a window (15 s) after it
    assert.ok(at[1] - at[0] >= STAGE && at[2] - at[1] >= STAGE, `acks ${at.join(', ')}`);
    assert.ok(at[2] - at[0] < 3 * STAGE + 1000, 'no seat waits for another\'s window');
    assert.ok(at[2] - at[0] < PRTS_WINDOW_MS);
    // each window is a whole 15 s from its own ack (the page takes its probe stage out of it): one seat's probes never
    // shorten another's window
    for (const ack of h.allTo('p_0', 'b.botAck').slice(-3)) assert.equal(ack.budgetMs, PRTS_WINDOW_MS, 'a whole window from each ack');
    for (const t of tasks) h.page.release(t.taskId);
    assert.ok(['ai_1', 'ai_2', 'ai_3'].every((p) => h.ps(p).ready), 'every seat ready');
    // the record keeps each seat's probe summary in its rehearsal mark
    const marks = h.m._record.actions.filter((a) => a.a === 'rehearsal');
    assert.equal(marks.length, 3);
    assert.ok(marks.every((a) => JSON.stringify(a.probes) === JSON.stringify(PROBES)), JSON.stringify(marks[0]));
  } finally {
    h.m.dispose();
  }
});

test('legacy seats keep their one-seat-at-a-time prep and today\'s frames', () => {
  const h = room({ strategy: 'legacy', autoFinal: true });
  try {
    assert.ok(h.drive(() => prepTasks(h).length >= 2, { ready: false, maxSteps: 3e6 }), 'two prep tasks');
    const [a, b] = prepTasks(h);
    assert.equal('parallel' in a, false, 'no parallel field');
    assert.equal('fullWindow' in a, false);
    const at = (l) => h.page.log.indexOf(l);
    assert.ok(at(`final ${a.taskId}`) >= 0 && at(`final ${a.taskId}`) < at(`task ${b.taskId}`), 'the next seat starts after the final');
    assert.equal(h.m._botRehearsing.size, 0);
    assert.ok(h.allTo('p_0', 'b.botAck').every((m) => !('budgetMs' in m)), 'no window in the ack');
  } finally {
    h.m.dispose();
  }
});

test('the record keeps each PRTS window\'s mark; a malformed mark is dropped', () => {
  assert.deepEqual(rehearsalMark({ candidates: 3, completed: 2, choice: 1, simulated: [1, 0], pooled: true }),
    { candidates: 3, completed: 2, choice: 1, simulated: [0, 1], pooled: 1 });
  for (const bad of [null, {}, { candidates: 65, completed: 0, choice: 0, simulated: [] }, { candidates: 3, completed: 4, choice: 0, simulated: [] },
    { candidates: 3, completed: 1, choice: 3, simulated: [0] }, { candidates: 3, completed: 1, choice: 0, simulated: [0, 0] },
    { candidates: 3, completed: 1, choice: 0, simulated: [5] }, { candidates: 2, completed: 1, choice: 0, simulated: 'x' }]) {
    assert.equal(rehearsalMark(bad), null, JSON.stringify(bad));
  }
  const h = room({ autoFinal: true, record: true });
  try {
    assert.ok(h.drive(() => ['ai_1', 'ai_2', 'ai_3'].every((p) => h.ps(p).ready), { ready: false, maxSteps: 3e6 }), 'every seat ready');
    const marks = h.m._record.actions.filter((a) => a.a === 'rehearsal');
    assert.equal(marks.length, 3, 'one mark per PRTS seat');
    assert.deepEqual(marks.map((a) => a.s).sort(), ['s1', 's2', 's3']);
    assert.ok(marks.every((a) => a.choice === 1 && a.simulated.join() === '0,1' && a.pooled === 1));
    assert.ok(JSON.stringify(marks[0]).length < 160, 'a few bytes a seat and prep');
  } finally {
    h.m.dispose();
  }
});
