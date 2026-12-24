// (fork) rlbot #197 I1: a bot seat fielding custom operators (server/match/botTacticsDiy.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { diyRecord, diySlot } from '../../shared/diy.js';
import { TACTICS, BOT_STRATEGIES, profileFromData } from '../../server/match/botStrategies.js';
import { profileOf, resolveParams } from '../../server/match/botTactics.js';
import fs from 'node:fs';
import path from 'node:path';
import { DIY_PICKS, FIELD_PICKS, DIY_CHOICES, fieldPicks, isomorphCustomOps } from '../../server/match/botTacticsDiy.js';
import { equipComboItems, COMBO_ISOMORPH } from '../../server/match/botTacticsCombos.js';
import { pieceBonds } from '../../server/match/bondsMeta.js';
import { parseScenario } from '../../tools/scenario.mjs';
import { ROOM_BOTS } from '../../shared/botProfiles.js';
import { makeMatch, checkInvariants, give, giveItem } from './harness.js';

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

test('isomorphCustomOps pairs 变形同构体 + kjeragShip onto benched Ascalon and main alliance onto benched Sakiko', () => {
  const h1 = soloBot({ botStrategy: 'legacy', seed: 17 });
  try {
    h1.start();
    h1.toPrep(3);
    const ps = h1.m.order[0];
    const was = ps.isBot;
    ps.isBot = false;
    try {
      ps.setDiy({ chess_char_5_diy1_a: DIY_CHOICES.ascalon, chess_char_5_diy2_a: DIY_CHOICES.angelina2 });
    } finally { ps.isBot = was; }
    const ascalon = give(h1.m, ps, 'chess_char_5_diy1_a', 'hand');
    giveItem(h1.m, ps, 'chess_item_6_09_e_a', 'hand'); // 变形同构体
    giveItem(h1.m, ps, 'chess_item_5_02_e_a', 'hand'); // 谢拉格不融冰 (kjeragShip)
    const n = isomorphCustomOps(h1.m, ps);
    assert.equal(n, 1);
    assert.ok(pieceBonds(ps.gd, ascalon, h1.m.rules).includes('kjeragShip'));
  } finally { h1.m.dispose(); }

  const h2 = soloBot({ botStrategy: 'legacy', seed: 18 });
  try {
    h2.start();
    h2.toPrep(3);
    const ps = h2.m.order[0];
    const was = ps.isBot;
    ps.isBot = false;
    try {
      ps.setDiy({ chess_char_5_diy1_a: DIY_CHOICES.sakiko, chess_char_5_diy2_a: DIY_CHOICES.chen });
    } finally { ps.isBot = was; }
    const sakiko = give(h2.m, ps, 'chess_char_5_diy1_a', 'hand');
    giveItem(h2.m, ps, 'chess_item_6_09_e_a', 'hand'); // 变形同构体
    giveItem(h2.m, ps, 'chess_item_1_01_e_a', 'hand'); // 维式重锤 (victoriaShip)
    const n = isomorphCustomOps(h2.m, ps);
    assert.equal(n, 1);
    assert.ok(pieceBonds(ps.gd, sakiko, h2.m.rules).includes('victoriaShip'));
  } finally { h2.m.dispose(); }
});

test('isomorph gift scenarios under tools/ml/scenarios pass parseScenario', () => {
  const gd = new GameData(DATA);
  const files = [
    'isomorph-classic-r7.json',
    'isomorph-oldmeta-r7.json',
    'isomorph-newmeta-r7.json',
    'muelsyse-r7.json',
    'high-stack-investor-r9.json',
  ];
  for (const name of files) {
    const raw = fs.readFileSync(path.resolve('tools/ml/scenarios', name), 'utf8');
    const sc = parseScenario(raw, gd);
    assert.ok(sc.gifts.length >= 3, `${name} must have gifts`);
    if (name.startsWith('isomorph-')) assert.equal(sc.diy.length, 2, `${name} must configure 2 diy picks`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.resolve('tools/ml/scenarios/curated/manifest.json'), 'utf8'));
  assert.equal(manifest.count, 51, 'must have all 51 curated scenarios');
  for (const entry of manifest.scenarios) {
    const raw = fs.readFileSync(path.resolve('tools/ml/scenarios/curated', entry.file), 'utf8');
    const sc = parseScenario(raw, gd);
    assert.ok(sc.gifts.length >= 2, `${entry.file} must have gifts`);
  }
});

test('equipComboItems equips Raid Grenade + Isomorph onto Degenbrecher and cloning items onto Muelsyse', () => {
  assert.equal(TACTICS['combo-isomorph'], COMBO_ISOMORPH);
  const h = soloBot({ botStrategy: 'legacy', seed: 29 });
  try {
    h.start();
    h.toPrep(5);
    const ps = h.m.order[0];
    const degen = give(h.m, ps, 'chess_char_6_19_a', 'hand');
    const muel = give(h.m, ps, 'chess_char_6_11_a', 'hand');
    giveItem(h.m, ps, 'chess_item_3_11_e_a', 'hand'); // 突袭手雷 (raidShip)
    giveItem(h.m, ps, 'chess_item_6_09_e_a', 'hand'); // 变形同构体
    const comm = giveItem(h.m, ps, 'chess_item_2_06_e_a', 'hand'); // 简易通讯机
    const n = equipComboItems(h.m, ps);
    assert.ok(n >= 2, `expected >= 2 combo equips (degen + muel), got ${n}`);
    assert.ok(pieceBonds(ps.gd, degen, h.m.rules).includes('raidShip'), 'Degenbrecher must gain raidShip');
    assert.ok(!ps.hand.some((x) => x && x.uid === comm.uid), 'Muelsyse must consume/equip Simple Communicator');
    void muel;
  } finally { h.m.dispose(); }
});

test('FIELD_PICKS and COMBO_ISOMORPH preserve final rehearsal and evaluate bench custom ops', () => {
  const strategy = profileFromData({
    id: 'test-teacher-rehearsal',
    tactics: [
      { tactic: 'combo-isomorph' },
      { tactic: 'field-picks', params: { fromRound: 6, max: 2 } },
    ],
  });
  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 73, botRehearsal: 4,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  let previewBattles = 0;
  const origNewBattle = h.m.newBattle.bind(h.m);
  h.m.newBattle = (o, opts) => {
    if (opts?.preview) previewBattles++;
    return origNewBattle(o, opts);
  };
  try {
    h.start();
    h.toPrep(7);
    const ps = h.m.order[0];
    // Gift Ascalon (diy slot) + Raid Degenbrecher on bench
    give(h.m, ps, 'chess_char_5_diy1_a', 'hand');
    give(h.m, ps, 'chess_char_6_19_a', 'hand');
    giveItem(h.m, ps, 'chess_item_3_11_e_a', 'hand');
    giveItem(h.m, ps, 'chess_item_6_09_e_a', 'hand');
    previewBattles = 0;
    assert.ok(h.drive(() => h.m.round > 7 || h.m.phase !== 'PREP'), 'must finish R7 prep');
    assert.ok(previewBattles > 0, `expected final rehearsal preview battles > 0 with DIY + combo-isomorph, got ${previewBattles}`);
  } finally {
    h.m.dispose();
  }
});
