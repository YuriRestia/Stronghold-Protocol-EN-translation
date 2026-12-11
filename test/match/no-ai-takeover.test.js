// test/match/no-ai-takeover.test.js — (fork) the AI plays a human's seat only after that player asked for it (g.autoplay,
// the 暂离 button; user, 2026-12-11). A dropped player's board, hand and shop stay exactly as they left them while the last
// lineup fights on in a browser, in co-op and in a Grand Alliance; a reconnect gives control back; a takeover the player
// asked for goes on through a drop. Also the Grand Alliance's pacing around a dropped player (DESIGN §91).
// Run: node --test test/match/no-ai-takeover.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataSource } from '../../server/sim/simdata.js';
import { PHASE } from '../../shared/constants.js';
import { attachFakeBattleHost } from './fakeBotHost.js';
import { FakeBattle } from './fakeBattle.js';
import { DATA, makeMatch } from './harness.js';

const DS = new DataSource(DATA, null);
const human = (seat) => ({ seat, playerId: `p_${seat}`, name: `P${seat}`, isBot: false, connected: true });
const ROOMS = [
  ['co-op', { seats: [0, 1, 2, 3].map(human), largeRoom: false }],
  ['Grand Alliance', { seats: [0, 1, 2, 3, 4, 5, 6, 7].map(human), largeRoom: true }],
];

/**
 * A match at the start of `round`'s prep. Every seat was played by the AI so far (their own 托管), so everyone has a board;
 * p_1 then took theirs back and plays by hand.
 */
function atPrep(round, o) {
  const h = makeMatch({ mode: 'coop', difficulty: 'FUNNY', seed: 3, fake: true, clientCombat: true, hostId: 'p_0', botBattles: 'host', botBattleAnswerMs: 1000, ...o });
  h.serverRuns = [];
  const real = h.m._runOnServer;
  h.m._runOnServer = function count(f, why) { h.serverRuns.push([f.fieldId, why]); return real.call(this, f, why); };
  /** playerIds the bot played a prep for */
  h.preps = [];
  const prep = h.m.scheduleBotPrep;
  h.m.scheduleBotPrep = function spy(p, ...rest) { h.preps.push(p.playerId); return prep.call(this, p, ...rest); };
  attachFakeBattleHost(h, { ds: DS, BattleClass: FakeBattle });
  h.autoHumans().start();
  h.runToPhase(PHASE.PREP, round);
  h.m.setAutoplay(h.ps('p_1'), false);
  h.preps.length = 0;
  return h;
}

const piece = (p) => (p ? `${p.uid}:${p.id}:${p.dir ?? ''}:${(p.items || []).map((x) => x.id)}` : null);
/** What the AI could change on a seat. */
const seatOf = (ps) => ({
  board: [...ps.board].map(([k, p]) => `${k}=${piece(p)}`).sort(),
  hand: ps.hand.map(piece),
  temp: ps.temp.map(piece),
  level: ps.shop.level,
  autoplay: ps.autoplay,
});

for (const [name, room] of ROOMS) {
  test(`${name}: a dropped player's board stays as they left it over several rounds; its lineup fights in a browser; back, they play it`, () => {
    const h = atPrep(3, room);
    const ps = h.ps('p_1');
    const before = seatOf(ps);
    assert.ok(before.board.length >= 2, 'a lineup to keep');
    h.m.onDisconnect('p_1');
    for (let r = 3; r <= 5; r++) {
      h.runToPhase(PHASE.COMBAT, r);
      const own = h.m.fields.find((f) => f.players.includes('p_1'));
      assert.equal(own.mode, 'host', 'their lineup fights, in another browser');
      assert.ok(own.spec.players.find((p) => p.playerId === 'p_1').units.length >= 2, 'with the board they left');
      h.run(() => h.m.phase !== PHASE.COMBAT);
      assert.ok(own.done && !own.result.synthetic);
      h.runToPhase(PHASE.PREP, r + 1);
      const now = seatOf(ps);
      for (const k of ['board', 'temp', 'level', 'autoplay']) assert.deepEqual(now[k], before[k], `R${r + 1} ${k}`);
      for (const p of before.hand.filter(Boolean)) assert.ok(now.hand.includes(p), `R${r + 1} still in the hand: ${p}`);
    }
    assert.ok(!h.preps.includes('p_1'), 'no AI prep for the seat');
    assert.deepEqual(h.serverRuns, [], 'no board on the server');
    const funds = ps.funds;
    assert.ok(funds > 0, 'the round income is theirs to spend');
    h.m.onReconnect('p_1');
    assert.equal(ps.autoplay, false);
    assert.deepEqual(h.m.handle('p_1', { t: 'g.refresh' }), { ok: true }, 'control is back');
    assert.ok(ps.funds < funds);
    assert.deepEqual(h.m.handle('p_1', { t: 'g.ready', ready: true }), { ok: true });
    h.m.dispose();
  });

  test(`${name}: the AI takes a seat on the player's own request, through a drop and a reconnect, until they turn it off`, () => {
    const h = atPrep(2, room);
    const ps = h.ps('p_1');
    assert.deepEqual(h.m.handle('p_1', { t: 'g.autoplay', on: true }), { ok: true });
    h.m.onDisconnect('p_1');
    assert.equal(ps.autoplay, true, 'still on after the drop');
    const uids = [...ps.board.values()].map((p) => p.uid).join();
    h.preps.length = 0;
    h.runToPhase(PHASE.PREP, 4);
    assert.ok(h.preps.includes('p_1'), 'the AI plays the seat');
    assert.notEqual([...ps.board.values()].map((p) => p.uid).join(), uids, 'and changes the board');
    h.m.onReconnect('p_1');
    assert.equal(ps.autoplay, true, 'still on after the reconnect: theirs to turn off');
    assert.equal(h.m.publicView().players.find((p) => p.playerId === 'p_1').autoplay, true, 'the page shows it');
    assert.deepEqual(h.m.handle('p_1', { t: 'g.autoplay', on: false }), { ok: true });
    const left = seatOf(ps);
    h.m.onDisconnect('p_1');
    h.runToPhase(PHASE.PREP, 5);
    assert.deepEqual(seatOf(ps).board, left.board, 'off: the next drop leaves the board alone');
    h.m.dispose();
  });
}

/** Seconds from now to the end of the prep under way, and what its timer still had. */
function prepLength(h) {
  const t0 = h.sched.now();
  const timer = h.m.deadline - t0;
  const round = h.m.round;
  h.run(() => h.m.phase !== PHASE.PREP || h.m.round !== round);
  return { ms: h.sched.now() - t0, timer };
}

test('Grand Alliance: a prep that began while a player was gone ends once everyone else is Ready; the one they drop out of waits for its timer', () => {
  const h = atPrep(2, ROOMS[1][1]);
  h.m.onDisconnect('p_1');
  const first = prepLength(h);
  assert.equal(first.ms, first.timer, 'dropped during the prep: the full timer to come back');
  h.runToPhase(PHASE.PREP, 3);
  const next = prepLength(h);
  assert.ok(next.ms < next.timer / 2, `gone before it began: not waited for (${next.ms} of ${next.timer} ms)`);
  h.runToPhase(PHASE.PREP, 4);
  h.m.onReconnect('p_1');
  const back = prepLength(h);
  assert.equal(back.ms, back.timer, 'back: the prep waits for their Ready again');
  h.m.dispose();
});

test('co-op: a prep waits out its timer for a dropped player, as before', () => {
  const h = atPrep(2, ROOMS[0][1]);
  h.m.onDisconnect('p_1');
  h.runToPhase(PHASE.PREP, 3);
  const { ms, timer } = prepLength(h);
  assert.equal(ms, timer);
  h.m.dispose();
});

test('Grand Alliance: with nobody here a prep runs its timer out', () => {
  const h = atPrep(2, { seats: [0, 1, 4].map(human), largeRoom: true });
  for (const id of ['p_0', 'p_1', 'p_4']) {
    h.m.setAutoplay(h.ps(id), false);
    h.m.onDisconnect(id);
  }
  h.runToPhase(PHASE.PREP, 3);
  const { ms, timer } = prepLength(h);
  assert.equal(ms, timer);
  h.m.dispose();
});

test('Grand Alliance: a dropped player\'s strategy turn runs its clock and takes the strategy they highlighted; the briefing does not wait', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'FUNNY', seed: 3, fake: true, ...ROOMS[1][1] });
  const { m } = h;
  h.start();
  const start = m.sched.now();
  for (const ps of m.players.values()) if (ps.playerId !== 'p_1') m.handle(ps.playerId, { t: 'g.infoReady' });
  m.onDisconnect('p_1');
  assert.ok(h.run(() => m.phase === PHASE.BAND_DRAFT));
  assert.equal(m.sched.now(), start, 'the briefing ends without them');
  const lane = m.draft.lanes[0];
  h.run(() => m.draftTurn('p_1') === 'p_1');
  const want = m.gd.bandIds().find((b) => !m.bandTaken(b, 'p_1') && b !== m.defaultBand('p_1'));
  m.draft.focus.set('p_1', want);
  const t0 = m.sched.now();
  h.run(() => !!m.draft?.picks.p_1 || m.phase !== PHASE.BAND_DRAFT);
  assert.equal(m.sched.now() - t0, m.bandTurnMs(), 'the usual turn clock: time to come back');
  assert.equal(h.ps('p_1').bandId, want);
  assert.ok(lane.order.includes('p_1'));
  m.dispose();
});
