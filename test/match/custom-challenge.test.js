// (fork, YuriRestia#122) Match-level integration tests for Custom Challenges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { validateCustomChallenge } from '../../shared/customChallenge.js';
import { loadoutOptions, MODULE_NONE } from '../../shared/protocol.js';
import { finishRecord } from '../../server/match/records.js';
import { makeMatch } from './harness.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

test('Match customChallenge: enforces bans/unbans, bossId, startRound jump, gifts, forcedDiy, forcedLoadouts, and prep endAt', () => {
  const raw = {
    id: 'ch_prep_stop',
    name: 'Ascalon R5 Prep Stop',
    start: {
      difficulty: 'NORMAL',
      startRound: 4,
      bannedAlliances: ['kjeragShip'],
      unbannedAlliances: ['yanShip'],
      bossId: 'boss_5',
      hiddenBossId: 'boss_9',
      giftChess: [{ id: 'chess_char_6_11_a', count: 1 }],
      giftItems: [{ id: 'chess_item_6_09_e_a', count: 1 }],
      giftStacks: [{ bondId: 'yanShip', count: 40 }],
      giftFunds: 15,
      forcedDiy: {
        banTier5: false,
        banTier6: true,
        slots: { chess_char_5_diy1_a: { charId: 'char_4132_ascln', skillIndex: 1, uniEquipId: 'uniequip_002_ascln' } },
      },
      forcedLoadouts: {
        chess_char_6_11_a: { skill: 2, module: null },
      },
    },
    endAt: { kind: 'prep', round: 5 },
    goals: {
      stacks: [{ bondId: 'yanShip', count: 40 }],
      surviveToPrepRound: 5,
    },
  };
  const checked = validateCustomChallenge(raw, DATA);
  assert.equal(checked.ok, true);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    record: true,
    customChallenge: checked.challenge,
    seats: [{
      seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true,
      loadout: { chess_char_6_11_a: { skill: 0 } },
    }],
  });
  try {
    assert.ok(h.m.disabledBonds.includes('kjeragShip'), 'kjeragShip must be banned');
    assert.ok(!h.m.disabledBonds.includes('yanShip'), 'yanShip must remain unbanned');
    assert.equal(h.m.bossId, 'boss_5');
    assert.equal(h.m.hiddenBossId, 'boss_9');

    const ps = h.m.order[0];
    assert.equal(ps.diy.chess_char_5_diy1_a.charId, 'char_4132_ascln');
    assert.equal(ps.loadout.chess_char_6_11_a.skill, 2);
    assert.equal(ps.loadout.chess_char_6_11_a.module, MODULE_NONE);

    h.start();
    assert.ok(h.drive(() => h.ended != null), 'match must end cleanly at start of round 5 prep');
    const ended = h.ended;
    assert.ok(ended, 'match must end cleanly at start of round 5 prep');
    assert.equal(h.m.round, 5);
    assert.equal(h.m.outcome?.reason, 'challenge_end');
    assert.equal(h.m.challengeResult?.victory, true);
    assert.ok(ps.allChess().some((q) => q.id === 'chess_char_6_11_a'), 'gifted Muelsyse must be present');
    assert.ok((ps.layers.yanShip || 0) >= 40, 'gifted Yan stacks must be present');

    const rec = finishRecord(h.m, { victory: h.m.outcome.victory, reason: h.m.outcome.reason, roundsPassed: 4, players: [{ playerId: 'p_1', roundsPassed: 4, stats: ps.stats }], challengeResult: h.m.challengeResult });
    assert.equal(rec.customChallenge.challenge.id, 'ch_prep_stop');
    assert.equal(rec.customChallenge.evaluation.victory, true);
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: endAt battle round stops cleanly after battle settlement', () => {
  const checked = validateCustomChallenge({
    id: 'ch_r2_battle',
    name: 'R2 Battle Stop',
    start: { startRound: 1 },
    endAt: { kind: 'battle', round: 2 },
    goals: { maxLeaks: 5 },
  }, DATA);
  assert.equal(checked.ok, true);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{ seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true }],
  });
  try {
    h.start();
    assert.ok(h.drive(() => h.ended != null));
    assert.ok(h.ended);
    assert.equal(h.m.round, 2);
    assert.equal(h.m.outcome?.reason, 'challenge_end');
    assert.equal(h.m.challengeResult?.victory, true);
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: forcing default skill/module overrides player loadout and survives INFO_CHECK setLoadout', () => {
  const base = DATA.chess.chess_char_6_11_a;
  const golden = base?.goldenId ? DATA.chess[base.goldenId] : null;
  const opt = loadoutOptions(base, golden);
  const altSkill = opt.skills.find((s) => s !== opt.defaultSkill) ?? opt.defaultSkill;
  assert.notEqual(altSkill, opt.defaultSkill, 'need an operator with >= 2 skills');

  const checked = validateCustomChallenge({
    id: 'ch_force_default',
    name: 'Force Default Loadout',
    start: {
      startRound: 1,
      forcedLoadouts: {
        chess_char_6_11_a: { skill: opt.defaultSkill, module: opt.defaultModule },
      },
    },
    endAt: { kind: 'prep', round: 2 },
  }, DATA);
  assert.equal(checked.ok, true);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{
      seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true,
      loadout: { chess_char_6_11_a: { skill: altSkill } },
    }],
  });
  try {
    const ps = h.m.order[0];
    assert.equal(ps.loadout.chess_char_6_11_a, undefined, 'forced default clears non-default seat loadout');

    h.start();
    const res = h.m.setLoadout('p_1', { chess_char_6_11_a: { skill: altSkill } });
    assert.equal(res.ok, true);
    assert.equal(ps.loadout.chess_char_6_11_a, undefined, 'forced default re-applied after INFO_CHECK setLoadout');
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: gifting normal and elite forced custom operators (including prototype with omitted skillIndex)', () => {
  const checked = validateCustomChallenge({
    id: 'ch_gift_diy',
    name: 'Gift Custom Operators',
    start: {
      startRound: 1,
      forcedDiy: {
        slots: {
          chess_char_5_diy1_a: { charId: 'char_601_cguard' },
          chess_char_6_diy1_a: { charId: 'char_4132_ascln', skillIndex: 1, uniEquipId: 'uniequip_002_ascln' },
        },
      },
      giftChess: [
        { id: 'chess_char_5_diy1_a', count: 1 },
        { id: 'chess_char_6_diy1_b', count: 1 },
      ],
    },
    endAt: { kind: 'prep', round: 2 },
  }, DATA);
  assert.equal(checked.ok, true, checked.error);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{ seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true }],
  });
  try {
    const ps = h.m.order[0];
    assert.equal(ps.diy.chess_char_5_diy1_a.charId, 'char_601_cguard');
    assert.equal(ps.diy.chess_char_6_diy1_a.charId, 'char_4132_ascln');

    h.start();
    assert.ok(h.drive(() => h.ended != null));
    const ownedIds = ps.allChess().map((q) => q.id);
    assert.ok(ownedIds.includes('chess_char_5_diy1_a'), 'normal prototype custom operator gifted');
    assert.ok(ownedIds.includes('chess_char_6_diy1_b'), 'elite owned custom operator gifted');
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: gifted stacks on banned alliance, startShopLevel, forcedBandId, and lifetime copy / shop goals', () => {
  const checked = validateCustomChallenge({
    id: 'ch_new_opts',
    name: 'New Options Test',
    start: {
      difficulty: 'NORMAL',
      startRound: 1,
      startShopLevel: 4,
      forcedBandId: 'band_amiya',
      bannedAlliances: ['kjeragShip'],
      giftStacks: [{ bondId: 'kjeragShip', count: 40 }],
      giftChess: [{ id: 'chess_char_1_01_a', count: 3 }],
      giftItems: [{ id: 'chess_item_6_09_e_a', count: 1 }],
    },
    endAt: { kind: 'prep', round: 2 },
    goals: {
      stacks: [{ bondId: 'kjeragShip', count: 40 }],
      minShopLevel: 4,
      maxShopLevel: 5,
      minOperatorCopies: [
        { id: 'chess_char_1_01_a', count: 3 },
        { id: 'chess_char_1_01_b', count: 1 },
      ],
      minItemCopies: [{ id: 'chess_item_6_09_e_a', count: 1 }],
    },
  }, DATA);
  assert.equal(checked.ok, true, checked.error);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{ seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true }],
  });
  try {
    h.start();
    assert.ok(h.drive(() => h.ended != null));
    const ps = h.m.order[0];
    assert.equal(ps.bandId, 'band_amiya', 'forcedBandId auto-picked Amiya');
    assert.equal(ps.shop.level, 4, 'startShopLevel set shop to tier 4');
    assert.equal(ps.layers.kjeragShip, 40, 'gifted stacks delivered even when alliance is in disabledBonds');
    assert.equal(h.m.challengeResult?.victory, true);
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: startRound 15 opens teamLp so overtime drains LP, and abandoned runs never count as victory', () => {
  const checked = validateCustomChallenge({
    id: 'ch_r15_overtime',
    name: 'R15 Overtime',
    start: { difficulty: 'ABYSS', startRound: 15 },
    endAt: { kind: 'battle', round: 15 },
    goals: { beatHiddenBoss: true },
  }, DATA);
  assert.equal(checked.ok, true);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'ABYSS',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{ seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true }],
  });
  try {
    h.start();
    assert.ok(h.drive(() => h.m.phase === 'HIDDEN_CORE'));
    assert.ok(h.m.teamLp > 0, 'teamLp initialized on direct R15 jump');
    assert.equal(h.m.hiddenReached, true, 'hiddenReached set on R15 Hidden Core');
    h.m._applyOvertime(400);
    assert.ok(h.m.teamLp < h.m.order[0].lpAtFinal, 'overtime drains teamLp at R15');
    h.m.onLeave('p_1');
    assert.equal(h.m.outcome?.reason, 'abandoned');
    assert.equal(h.m.challengeResult?.victory, false, 'abandoned run cannot win');
    assert.equal(h.m.challengeResult?.checks.find((c) => c.kind === 'abandoned')?.ok, false);
  } finally {
    h.m.dispose();
  }
});

test('Match customChallenge: overrideFunds, banBuy, banSell, and stageId are enforced', () => {
  const checked = validateCustomChallenge({
    id: 'ch_econ_bans',
    name: 'Economy Bans',
    start: {
      difficulty: 'NORMAL',
      startRound: 1,
      overrideFunds: 7,
      banBuy: true,
      banSell: true,
      stageId: 'act1autochess_m04',
      giftChess: [{ id: 'chess_char_1_01_a', count: 1 }],
    },
    endAt: { kind: 'prep', round: 2 },
  }, DATA);
  assert.equal(checked.ok, true, checked.error);

  const h = makeMatch({
    mode: 'solo',
    difficulty: 'NORMAL',
    fake: true,
    customChallenge: checked.challenge,
    seats: [{ seat: 0, playerId: 'p_1', name: 'Tester', isBot: false, connected: true }],
  });
  try {
    assert.equal(h.m.stageId, 'act1autochess_m04');
    h.start();
    assert.ok(h.drive(() => h.m.phase === 'PREP'));
    const ps = h.m.order[0];
    assert.equal(ps.funds, 7, 'overrideFunds sets exact R1 starting funds');
    assert.equal(h.m.handle('p_1', { t: 'g.buy', slot: 0 }).error, 'CUSTOM_RULES');
    const gifted = ps.hand.find(Boolean);
    assert.ok(gifted);
    assert.equal(h.m.handle('p_1', { t: 'g.sell', uid: gifted.uid }).error, 'CUSTOM_RULES');
  } finally {
    h.m.dispose();
  }
});
