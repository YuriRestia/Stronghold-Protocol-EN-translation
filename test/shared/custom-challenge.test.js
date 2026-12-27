// (fork, YuriRestia#122) Unit tests for shared/customChallenge.js validation and goal evaluation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { createEmptyChallenge, validateCustomChallenge, evaluateCustomChallenge } from '../../shared/customChallenge.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

test('validateCustomChallenge: accepts valid defaults and rejects conflicting bans / bad endAt', () => {
  const base = createEmptyChallenge('c1');
  base.name = 'Investor Prep Test';
  base.start.startRound = 5;
  base.start.bannedAlliances = ['kjeragShip'];
  base.start.unbannedAlliances = ['yanShip'];
  base.start.giftFunds = 25;
  base.endAt = { kind: 'prep', round: 7 };
  const ok = validateCustomChallenge(base, DATA);
  assert.equal(ok.ok, true);
  assert.equal(ok.challenge.start.startRound, 5);

  const conflict = structuredClone(base);
  conflict.start.unbannedAlliances = ['kjeragShip'];
  assert.equal(validateCustomChallenge(conflict, DATA).ok, false);

  const badEnd = structuredClone(base);
  badEnd.endAt = { kind: 'prep', round: 5 };
  assert.equal(validateCustomChallenge(badEnd, DATA).ok, false);

  const withShopBand = structuredClone(base);
  withShopBand.start.startShopLevel = 4;
  withShopBand.start.forcedBandId = 'band_amiya';
  withShopBand.goals.minShopLevel = 3;
  withShopBand.goals.maxShopLevel = 5;
  withShopBand.goals.minOperatorCopies = [{ id: 'chess_char_1_01_a', count: 3 }];
  withShopBand.goals.minItemCopies = [{ id: 'chess_item_6_09_e_a', count: 1 }];
  assert.equal(validateCustomChallenge(withShopBand, DATA).ok, true);

  const badShopRange = structuredClone(withShopBand);
  badShopRange.goals.minShopLevel = 6;
  badShopRange.goals.maxShopLevel = 4;
  assert.equal(validateCustomChallenge(badShopRange, DATA).ok, false);
});

test('evaluateCustomChallenge: evaluates all optional victory goals accurately', () => {
  const ch = createEmptyChallenge('c2');
  ch.endAt = { kind: 'battle', round: 15 };
  ch.goals = {
    stacks: [{ bondId: 'yanShip', count: 300 }],
    surviveToPrepRound: 15,
    beatBoss: true,
    beatHiddenBoss: true,
    bossMaxSeconds: 45,
    hiddenBossMaxSeconds: 60,
    maxLeaks: 3,
    minFundsGenerated: 150,
    minManualRefreshes: 10,
    minOperatorPurchases: 20,
    minShopLevel: 4,
    maxShopLevel: 6,
    minOperatorCopies: [{ id: 'chess_char_1_01_a', count: 3 }],
    minItemCopies: [{ id: 'chess_item_6_09_e_a', count: 1 }],
  };

  const passSnap = {
    alive: true,
    highestPrepRound: 15,
    roundsPassed: 15,
    bossCleared: true,
    hiddenCleared: true,
    bossSeconds: 42.5,
    hiddenBossSeconds: 55.0,
    layers: { yanShip: 320 },
    leaks: 2,
    fundsGained: 180,
    manualRefreshes: 12,
    operatorBuys: 25,
    shopLevel: 5,
    operatorCopies: { chess_char_1_01_a: 3 },
    itemCopies: { chess_item_6_09_e_a: 1 },
  };
  const pass = evaluateCustomChallenge(ch, passSnap);
  assert.equal(pass.victory, true);
  assert.equal(pass.checks.length, 14);
  assert.ok(pass.checks.every((c) => c.ok));

  const failSnap = { ...passSnap, bossSeconds: 48.0, manualRefreshes: 9, shopLevel: 3 };
  const fail = evaluateCustomChallenge(ch, failSnap);
  assert.equal(fail.victory, false);
  assert.equal(fail.checks.find((c) => c.kind === 'bossMaxSeconds')?.ok, false);
  assert.equal(fail.checks.find((c) => c.kind === 'minManualRefreshes')?.ok, false);
  assert.equal(fail.checks.find((c) => c.kind === 'minShopLevel')?.ok, false);

  const slowKill = evaluateCustomChallenge(ch, { ...passSnap, bossCleared: true, bossSeconds: 48, bossHpPct: 0 });
  assert.deepEqual(slowKill.checks.find((c) => c.kind === 'bossMaxSeconds'), {
    kind: 'bossMaxSeconds', target: 45, actual: 48, cleared: true, hpPct: 0, ok: false,
  });

  const aliveFail = evaluateCustomChallenge(ch, { ...passSnap, alive: false, bossCleared: false, bossSeconds: 180, bossHpPct: 24.5 });
  assert.deepEqual(aliveFail.checks.find((c) => c.kind === 'bossMaxSeconds'), {
    kind: 'bossMaxSeconds', target: 45, actual: 180, cleared: false, hpPct: 24.5, ok: false,
  });
});
