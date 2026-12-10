// (fork) rlbot #197 I1: a bot seat fielding custom operators (server/match/botTacticsDiy.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { diyRecord, diySlot } from '../../shared/diy.js';
import { TACTICS, BOT_STRATEGIES } from '../../server/match/botStrategies.js';
import { profileOf, resolveParams } from '../../server/match/botTactics.js';
import { DIY_PICKS, FIELD_PICKS, DIY_CHOICES, fieldPicks } from '../../server/match/botTacticsDiy.js';
import { ROOM_BOTS } from '../../shared/botProfiles.js';
import { makeMatch, checkInvariants } from './harness.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

const soloBot = (opts = {}) => makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true,
  seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }], ...opts });

test('DIY_CHOICES: every pick composes a real operator record on both tier-5 and tier-6 slots', () => {
  for (const [key, pick] of Object.entries(DIY_CHOICES)) {
    for (const slotId of ['chess_char_5_diy1_a', 'chess_char_6_diy1_a']) {
      const slot = diySlot(slotId, DATA);
      assert.ok(slot, slotId);
      for (const elite of [false, true]) {
        const rec = diyRecord(slotId, pick, { elite, data: DATA });
        assert.ok(rec && rec.charId === pick.charId, `${key} on ${slotId} elite=${elite}`);
      }
    }
  }
});

test('registered: diy-picks and field-picks are known tactics; fish-diy is a profile of both', () => {
  assert.equal(TACTICS['diy-picks'], DIY_PICKS);
  assert.equal(TACTICS['field-picks'], FIELD_PICKS);
  assert.deepEqual(profileOf('fish-diy').tactics.map((t) => t.tactic), ['diy-picks', 'field-picks']);
});

test('diy-picks: fills a bot seat\'s custom operator slots at setup; legacy and a repeat pick stay empty', () => {
  assert.deepEqual(Object.keys(DIY_PICKS.diyPicks(resolveParams(DIY_PICKS))), ['chess_char_5_diy1_a', 'chess_char_5_diy2_a']);
  assert.equal(DIY_PICKS.diyPicks(resolveParams(DIY_PICKS, { t5a: 'none', t5b: 'none' })), null);
  // an owned operator fills one slot: the repeat is skipped
  assert.deepEqual(Object.keys(DIY_PICKS.diyPicks(resolveParams(DIY_PICKS, { t5b: 'chen', t6a: 'chen', t6b: 'sakiko' }))), ['chess_char_5_diy1_a', 'chess_char_6_diy2_a']);
  for (const [strategy, slots] of [['fish-diy', ['chess_char_5_diy1_a', 'chess_char_5_diy2_a']], ['legacy', []]]) {
    const h = soloBot({ botStrategy: strategy, seed: 7 });
    try {
      h.start();
      const ps = h.m.order[0];
      assert.deepEqual(Object.keys(ps.diy || {}).sort(), slots);
      assert.equal([...(ps.diyStock?.entries.keys() ?? [])].length, slots.length);
      assert.equal(ps.gd !== h.m.gd, slots.length > 0, 'the picks give the seat its own data view');
    } finally { h.m.dispose(); }
  }
});

test('field-picks: registered, bounded parameters; it swaps nothing for a bot without custom picks', () => {
  assert.deepEqual(resolveParams(FIELD_PICKS), { fromRound: 6, max: 2 });
  const h = soloBot({ botStrategy: 'legacy', seed: 7 });
  try { h.start(); h.toPrep(3); assert.equal(fieldPicks(h.m, h.m.order[0]), 0); } finally { h.m.dispose(); }
});

test('fish-diy plays whole matches: no errors, invariants hold, solo and with four bot seats', () => {
  for (const seats of [1, 4]) {
    for (const seed of [3, 11]) {
      const h = makeMatch({ mode: seats === 1 ? 'solo' : 'coop', difficulty: 'NORMAL', fake: true, seed,
        seats: Array.from({ length: seats }, (_, i) => ({ seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true })),
        botStrategy: 'fish-diy' });
      try {
        h.start();
        h.runToEnd();
        checkInvariants(h.m);
        assert.deepEqual(h.logs.error, []);
        for (const ps of h.m.order) assert.deepEqual(Object.keys(ps.diy).sort(), ['chess_char_5_diy1_a', 'chess_char_5_diy2_a']);
      } finally { h.m.dispose(); }
    }
  }
});

test('fish-diy: registered for benches, not offered in a human room (still experimental, orca 2026-11-25: loses wins)', () => {
  assert.ok(Object.hasOwn(BOT_STRATEGIES, 'fish-diy'));
  assert.ok(!ROOM_BOTS.some((b) => b.id === 'fish-diy'));
});
