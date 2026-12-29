import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { botModuleFiles } from '../../server/http/botModules.js';
import {
  ANCHOR_POLICY,
  HYPER_POLICY,
  prtsPolicyForRole,
  prtsPolicyIds,
  prtsPolicyRegistry,
  registerPrtsPolicy,
  SUPPORT_POLICY,
  unregisterPrtsPolicy,
} from '../../server/match/botPrtsPolicy.js';
import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import {
  deckCountingBonds,
  HYPER_PRINTER_ACTIVE_BONDS,
  INES_BASE,
  INVESTOR_BOND,
  isCoinCarryOverBand,
  isDuckLordBand,
  isPagerBand,
  isTeamMedicBand,
  MIRA_BOND,
  VISI_BOND,
} from '../../server/match/botPrtsRoles.js';
import { loadData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';

function makeMockGd({ blocked = [], bossRound = 14 } = {}) {
  const blockedSet = new Set(blocked);
  return {
    bossRound,
    modeInactiveBonds: blockedSet,
  };
}

function makeMockMatch({ round = 8, isSolo = false, disabledBonds = [], gd = makeMockGd() } = {}) {
  return {
    round,
    isSolo,
    disabledBonds: new Set(disabledBonds),
    gd,
  };
}

function makeMockPs({ lp = 20, funds = 12, level = 5, upgradePrice = 6, gd = makeMockGd(), bonds = {} } = {}) {
  return {
    lp,
    funds,
    gd,
    bonds,
    shop: { level, upgradePrice },
  };
}

test('PRTS policy registry resolves built-in roles and falls back to ANCHOR_POLICY', () => {
  assert.equal(prtsPolicyForRole('anchor'), ANCHOR_POLICY);
  assert.equal(prtsPolicyForRole('support'), SUPPORT_POLICY);
  assert.equal(prtsPolicyForRole('hyper'), HYPER_POLICY);
  assert.equal(prtsPolicyForRole('unknown_role'), ANCHOR_POLICY);
  assert.equal(prtsPolicyForRole(null), ANCHOR_POLICY);
  assert.equal(prtsPolicyForRole(undefined), ANCHOR_POLICY);
  assert.ok(ANCHOR_POLICY instanceof PrtsAnchorPolicy);
  assert.ok(ANCHOR_POLICY instanceof PrtsRoleBase);
  assert.ok(SUPPORT_POLICY instanceof PrtsSupportPolicy);
  assert.ok(SUPPORT_POLICY instanceof PrtsAnchorPolicy);
  assert.ok(HYPER_POLICY instanceof PrtsHyperPolicy);
  assert.ok(HYPER_POLICY instanceof PrtsRoleBase);
  assert.ok(prtsPolicyIds().includes('anchor'));
  assert.ok(prtsPolicyIds().includes('support'));
  assert.ok(prtsPolicyIds().includes('hyper'));
});

test('PRTS policy registry is Open/Closed via registerPrtsPolicy and cleans up cleanly', () => {
  class CustomTestPolicy extends PrtsRoleBase {
    get id() {
      return 'test_custom_role';
    }

    cardHyperBonus() {
      return 42;
    }
  }
  const custom = new CustomTestPolicy();
  try {
    registerPrtsPolicy('test_custom_role', custom);
    assert.equal(prtsPolicyForRole('test_custom_role'), custom);
    assert.equal(prtsPolicyForRole('test_custom_role').cardHyperBonus(), 42);
    assert.ok(prtsPolicyIds().includes('test_custom_role'));
  } finally {
    unregisterPrtsPolicy('test_custom_role');
  }
  assert.equal(prtsPolicyForRole('test_custom_role'), ANCHOR_POLICY);
  assert.throws(() => registerPrtsPolicy('', custom), TypeError);
  assert.throws(() => registerPrtsPolicy('bad', {}), TypeError);
});

test('PRTS fallbackPolicy resolves hyper -> anchor and anchor -> itself', () => {
  const reg = prtsPolicyRegistry();
  const m = makeMockMatch();
  const ps = makeMockPs();
  assert.equal(HYPER_POLICY.fallbackPolicy(m, ps, reg), ANCHOR_POLICY);
  assert.equal(ANCHOR_POLICY.fallbackPolicy(m, ps, reg), ANCHOR_POLICY);
  assert.equal(SUPPORT_POLICY.fallbackPolicy(m, ps, reg), SUPPORT_POLICY);
});

test('ANCHOR_POLICY, SUPPORT_POLICY (all 5 overrides), and HYPER_POLICY match expected outputs', () => {
  const gd = makeMockGd();
  const m = makeMockMatch({ round: 9, gd });
  const ps = makeMockPs({ lp: 20, funds: 15, level: 4, upgradePrice: 6, gd });

  // ANCHOR_POLICY
  assert.equal(ANCHOR_POLICY.id, 'anchor');
  assert.equal(ANCHOR_POLICY.levelTargets(m, ps)[12], 6);
  assert.equal(ANCHOR_POLICY.hyperLevelCap(m, ps), Infinity);
  assert.equal(ANCHOR_POLICY.isLevelUpAllowed(m, ps), true);
  assert.equal(ANCHOR_POLICY.isLevelUpAllowed(m, { ...ps, shop: null }), false);
  assert.deepEqual(ANCHOR_POLICY.allowLevelSix(m, ps), { allowed: true, allowFastL6: false, earlyReturn: null });
  assert.equal(ANCHOR_POLICY.needsFullBoardBeforeLevel(m, ps, 7, true), true);
  assert.equal(ANCHOR_POLICY.needsFullBoardBeforeLevel(m, ps, 11, true), false);
  assert.equal(ANCHOR_POLICY.shouldStabilizeHold(m, { lp: 20, funds: 8 }, { nextLv: 4, eliteCount: 0, price: 7 }), true);
  assert.equal(ANCHOR_POLICY.shouldStabilizeHold(m, { lp: 18, funds: 20 }, {
    nextLv: 4,
    eliteCount: 1,
    price: 7,
    teammateMayLeak: true,
    leakedLastRound: true,
  }), true);
  assert.equal(ANCHOR_POLICY.shouldStabilizeHold(m, { lp: 8, funds: 20 }, { nextLv: 4, eliteCount: 3, price: 9 }), true);
  assert.equal(ANCHOR_POLICY.shouldStabilizeHold(m, { lp: 10, funds: 20 }, { nextLv: 4, eliteCount: 2, price: 8 }), false);
  assert.equal(ANCHOR_POLICY.focusIsEarlyAnchor(makeMockMatch({ round: 6 })), true);
  assert.equal(ANCHOR_POLICY.focusIsEarlyAnchor(makeMockMatch({ round: 7 })), false);
  assert.equal(ANCHOR_POLICY.blocksLeakingEconAlliance(true, false, true), true);
  assert.equal(ANCHOR_POLICY.blocksLeakingEconAlliance(true, true, true), false);
  assert.equal(ANCHOR_POLICY.defersEconBehindCombat(), true);
  assert.equal(ANCHOR_POLICY.shouldAddAnchorEngineCycle(m, ps), true);
  assert.equal(ANCHOR_POLICY.naturalInfiniteMaxActions('pre'), 180);
  assert.equal(ANCHOR_POLICY.naturalInfiniteMaxActions('post'), 120);
  assert.equal(ANCHOR_POLICY.naturalInfiniteMaxActions('loop'), 160);
  assert.equal(ANCHOR_POLICY.secondAllianceHorizon(5), 1);
  assert.deepEqual(ANCHOR_POLICY.foresightSnipeBudget(4), { depth: 3, highBudget: 6, maxSnipes: 2 });
  assert.equal(ANCHOR_POLICY.scoreForesightExtras(makeMockMatch({ round: 7 }), ps, gd, null, {}).t6FocusScore, 86);
  assert.equal(ANCHOR_POLICY.scoreForesightExtras(makeMockMatch({ round: 8 }), ps, gd, null, {}).t6FocusScore, 92);
  assert.equal(ANCHOR_POLICY.scoreForesightExtras(makeMockMatch({ round: 8 }), ps, gd, null, {}).allowTier5Focus, true);
  assert.deepEqual(ANCHOR_POLICY.foresightSmartLevelSixPolicy(m, ps, gd, 6, 0), {
    allowed: true,
    denyBeforeCheck: false,
    peekDepth: 2,
    allowTier5Spike: false,
    maxPaid: 2,
  });

  // SUPPORT_POLICY — all 5 Touch overrides + non-anchor parity guards
  assert.equal(SUPPORT_POLICY.id, 'support');
  // 1. levelTargets caps at 5 from R12+
  assert.equal(SUPPORT_POLICY.levelTargets(m, ps)[12], 5);
  assert.equal(SUPPORT_POLICY.levelTargets(m, ps)[15], 5);
  // 2. allowLevelSix early denial (-1)
  assert.deepEqual(SUPPORT_POLICY.allowLevelSix(m, ps), { allowed: false, allowFastL6: false, earlyReturn: -1 });
  // 3. foresightSnipeBudget
  assert.deepEqual(SUPPORT_POLICY.foresightSnipeBudget(4), { depth: 2, highBudget: 4, maxSnipes: 1 });
  // 4. scoreForesightExtras T6 focus threshold
  assert.equal(SUPPORT_POLICY.scoreForesightExtras(makeMockMatch({ round: 9 }), ps, gd, null, {}).t6FocusScore, 84);
  assert.equal(SUPPORT_POLICY.scoreForesightExtras(makeMockMatch({ round: 10 }), ps, gd, null, {}).t6FocusScore, 90);
  assert.equal(SUPPORT_POLICY.scoreForesightExtras(makeMockMatch({ round: 10 }), ps, gd, null, {}).allowTier5Focus, false);
  // 5. foresightSmartLevelSixPolicy denied if r < 10
  assert.equal(SUPPORT_POLICY.foresightSmartLevelSixPolicy(makeMockMatch({ round: 9 }), ps, gd, 6, 0).allowed, false);
  assert.equal(SUPPORT_POLICY.foresightSmartLevelSixPolicy(makeMockMatch({ round: 10 }), ps, gd, 6, 0).allowed, true);
  // Non-anchor parity guards
  assert.equal(SUPPORT_POLICY.needsFullBoardBeforeLevel(m, ps, 7, true), false);
  assert.equal(SUPPORT_POLICY.focusIsEarlyAnchor(makeMockMatch({ round: 5 })), false);
  assert.equal(SUPPORT_POLICY.shouldAddAnchorEngineCycle(m, ps), false);
  assert.equal(SUPPORT_POLICY.shouldStabilizeHold(m, { lp: 20, funds: 8 }, { nextLv: 4, eliteCount: 0, price: 7 }), false);
  assert.equal(SUPPORT_POLICY.shouldStabilizeHold(m, { lp: 14, funds: 8 }, { nextLv: 4, eliteCount: 1, price: 7 }), true);
  assert.equal(SUPPORT_POLICY.shouldStabilizeHold(m, { lp: 8, funds: 20 }, { nextLv: 4, eliteCount: 3, price: 9 }), true);
  assert.equal(SUPPORT_POLICY.shouldStabilizeHold(m, { lp: 10, funds: 20 }, { nextLv: 4, eliteCount: 2, price: 8 }), false);

  // HYPER_POLICY
  assert.equal(HYPER_POLICY.id, 'hyper');
  assert.equal(HYPER_POLICY.levelTargets(m, ps)[9], 4);
  assert.equal(HYPER_POLICY.hyperLevelCap(m, ps), 4);
  assert.equal(HYPER_POLICY.isLevelUpAllowed(m, ps), false);
  const blockedM = makeMockMatch({ round: 9, disabledBonds: ['investShip'], gd });
  assert.equal(HYPER_POLICY.levelTargets(blockedM, ps)[9], 5);
  assert.equal(HYPER_POLICY.hyperLevelCap(blockedM, ps), Infinity);
  assert.equal(HYPER_POLICY.isLevelUpAllowed(blockedM, ps), true);
  assert.equal(HYPER_POLICY.allowLevelSix(m, ps, {
    r: 10,
    bossRound: 14,
    price: 4,
    reserve: 0,
    ownedN: 7,
    visiL: 0,
    invL: 0,
    eliteCount: 0,
    investActive: true,
    investMissing: false,
  }).allowFastL6, false);
  assert.equal(HYPER_POLICY.allowLevelSix(m, ps, {
    r: 10,
    bossRound: 14,
    price: 4,
    reserve: 0,
    ownedN: 7,
    visiL: 0,
    invL: 0,
    eliteCount: 3,
    investActive: true,
    investMissing: false,
  }).allowFastL6, true);
  assert.equal(HYPER_POLICY.allowLevelSix(m, ps, {
    r: 12,
    bossRound: 14,
    price: 4,
    reserve: 0,
    ownedN: 7,
    visiL: 0,
    invL: 0,
    investActive: true,
    investMissing: false,
  }).allowFastL6, true);
  assert.equal(HYPER_POLICY.allowLevelSix(m, ps, {
    r: 10,
    bossRound: 14,
    price: 4,
    reserve: 0,
    ownedN: 7,
    visiL: 0,
    invL: 0,
    investActive: false,
    investMissing: true,
  }).allowFastL6, false);
  assert.equal(HYPER_POLICY.rolePolicyConfig().allowEngineBridges, true);
  assert.equal(HYPER_POLICY.isHyperFarmingActive(m, ps), true);
  assert.equal(HYPER_POLICY.isInvestorHyperSeat(m, ps), true);
  assert.equal(HYPER_POLICY.isDesignatedEngineSeat(m, ps), true);
  assert.equal(HYPER_POLICY.canUseHyperArrange(m, ps), true);
  assert.equal(HYPER_POLICY.shouldIncludeCombatAltLineup(), true);
  assert.equal(HYPER_POLICY.countsEngineAllianceInDeck('investShip', 'investShip'), true);
  assert.equal(HYPER_POLICY.countsEngineAllianceInDeck('visiShip', 'investShip'), false);
  assert.equal(HYPER_POLICY.naturalInfiniteMaxActions('pre'), 600);
  assert.equal(HYPER_POLICY.naturalInfiniteMaxActions('post'), 420);
  assert.equal(HYPER_POLICY.naturalInfiniteMaxActions('loop'), 520);
  assert.equal(HYPER_POLICY.shouldRunSpareLevelUp({ shop: { level: 5 } }, 14, m), true);
  assert.equal(HYPER_POLICY.cardHyperBonus(), 8);
  assert.equal(HYPER_POLICY.shouldSkipWeakMateClaim({ round: 5, mateIsHyper: false, stripCount: 3, mateLayers: 10 }), true);
  assert.equal(HYPER_POLICY.secondAllianceHorizon(5), 5);
  assert.equal(HYPER_POLICY.blocksLeakingEconAlliance(true, false, true), false);
  assert.equal(HYPER_POLICY.defersEconBehindCombat(), false);
  assert.equal(HYPER_POLICY.grantWorthEngineBonus({ hasUnblockedEngineBond: true, bonusPoints: 14, pointsPerFund: 3.5 }), 4);
  assert.deepEqual(HYPER_POLICY.foresightSnipeBudget(4), { depth: 4, highBudget: 8, maxSnipes: 2 });
  assert.deepEqual(HYPER_POLICY.foresightSnipeBudget(8), { depth: 8, highBudget: 8, maxSnipes: 2 });
  assert.deepEqual(ANCHOR_POLICY.foresightSnipeBudget(8), { depth: 3, highBudget: 6, maxSnipes: 2 });
  assert.equal(HYPER_POLICY.spendPlanMaxDepth(makeMockMatch({ round: 6 }), ps), 4);
  assert.equal(HYPER_POLICY.spendPlanMaxDepth(makeMockMatch({ round: 7 }), ps), 8);
  assert.equal(ANCHOR_POLICY.spendPlanMaxDepth(makeMockMatch({ round: 10 }), ps), 4);
  assert.equal(HYPER_POLICY.scoreForesightExtras(m, ps, gd, null, { isInvestCompletion: true }).minOverrideScore, 118);
  assert.equal(HYPER_POLICY.foresightSmartLevelSixPolicy(m, ps, gd, 6, 0).denyBeforeCheck, true);
  assert.equal(HYPER_POLICY.judgeOrder(m, ps, { hyperJudge: 'signal', anchorsQuiet: () => true }), 'hyper');
  assert.equal(HYPER_POLICY.judgeOrder(m, ps, { hyperJudge: 'signal', anchorsQuiet: () => false }), 'anchor');
  assert.equal(HYPER_POLICY.judgeOrder(m, ps, { hyperJudge: 'always', anchorsQuiet: () => false }), 'hyper');
  assert.equal(HYPER_POLICY.judgeOrder(m, ps, { hyperJudge: 'anchor', anchorsQuiet: () => true }), 'anchor');
  assert.equal(HYPER_POLICY.usesTwoPicks(m, ps, { hyperJudge: 'signal' }), true);
  assert.equal(HYPER_POLICY.usesTwoPicks(m, ps, { hyperJudge: 'always' }), false);
  assert.equal(HYPER_POLICY.plannerIsHyperBattery(m, ps), true);
  assert.equal(HYPER_POLICY.plannerIsHyperBattery(makeMockMatch({ disabledBonds: ['investShip', 'visiShip'], gd }), ps), false);

  // Slice 4a role hooks: only Hyper rushes levels via engineLevelTarget, credits inactive trigger stacks,
  // and hunts substitute engines when unit-granting obtain ops are unavailable.
  assert.equal(ANCHOR_POLICY.engineLevelTarget(m, ps, () => 5), 0);
  assert.equal(SUPPORT_POLICY.engineLevelTarget(m, ps, () => 5), 0);
  assert.equal(HYPER_POLICY.engineLevelTarget(m, ps, () => 5), 5);
  assert.deepEqual(ANCHOR_POLICY.valueTraitRepeat(m, ps, {}, {}, 2, [], { ownedRepeat: () => ({ points: 7, fundsPerPrep: 1 }) }), { points: 7, fundsPerPrep: 1 });
  assert.equal(ANCHOR_POLICY.valueTraitRepeat(m, ps, {}, {}, 2, [], () => 'ok'), 'ok');
  assert.equal(ANCHOR_POLICY.allowInactiveTriggerStackCredit({ focus: 'x', round: 3 }, 'x'), false);
  assert.equal(SUPPORT_POLICY.allowInactiveTriggerStackCredit({ focus: 'x', round: 3 }, 'x'), false);
  assert.equal(HYPER_POLICY.allowInactiveTriggerStackCredit({ focus: 'x', round: 10 }, 'x'), true);
  assert.equal(HYPER_POLICY.allowInactiveTriggerStackCredit({ seconds: ['y'], round: 10 }, 'y'), true);
  assert.equal(HYPER_POLICY.allowInactiveTriggerStackCredit({ focus: 'x', round: 4 }, 'z'), true);
  assert.equal(HYPER_POLICY.allowInactiveTriggerStackCredit({ focus: 'x', round: 10 }, 'z'), false);
  assert.equal(ANCHOR_POLICY.wantsSubstituteEngine(m, ps), false);
  assert.equal(SUPPORT_POLICY.wantsSubstituteEngine(m, ps), false);
  assert.equal(HYPER_POLICY.wantsSubstituteEngine(m, ps), true);
});

test('botModuleFiles includes all role policy modules and botPrtsRoles stays a pure leaf', () => {
  const files = botModuleFiles();
  for (const name of [
    'botPrtsRoleBase.js',
    'botPrtsRoleAnchor.js',
    'botPrtsRoleHyper.js',
    'botPrtsPolicy.js',
  ]) {
    assert.ok(files.has(name), `botModuleFiles() missing ${name}`);
  }

  const rolesSrc = readFileSync(new URL('../../server/match/botPrtsRoles.js', import.meta.url), 'utf8');
  assert.ok(!/botPrtsPolicy\.js/.test(rolesSrc), 'botPrtsRoles.js must not import botPrtsPolicy.js');
  assert.ok(!/botPrtsRole(Base|Anchor|Hyper)\.js/.test(rolesSrc), 'botPrtsRoles.js must not import botPrtsRole*.js');
});

test('Slice 4a anchor isolation: Anchors ignore pool obtain makers and inactive stack credit', () => {
  const m = makeMockMatch({ round: 10 });
  const ps = makeMockPs({ bandId: 'band_sciurus', shopLevel: 5, lp: 25 });
  let poolCalled = false;
  let extraCalled = false;
  let engineCalled = false;
  const helpers = {
    bondId: 'investShip',
    ownedRepeat: () => ({ points: 2, fundsPerPrep: 0 }),
    poolObtainMakers: () => {
      poolCalled = true;
      return ['chess_char_4_17_a'];
    },
    extraObtainRewards: () => {
      extraCalled = true;
      return { coreStacks: 50, funds: 10, ops: 5 };
    },
    engineRepeatRewards: () => {
      engineCalled = true;
      return { coreStacks: 40, funds: 8, ops: 4 };
    },
    counterRates: () => ({ roundGainCharRate: 2, spentCounterRate: 1 }),
    stacksToPoints: (s) => s * 2,
  };

  const anchorRes = ANCHOR_POLICY.valueTraitRepeat(m, ps, { preps: 4 }, { focus: 'kjeragShip' }, 2, [], helpers);
  assert.deepEqual(anchorRes, { points: 2, fundsPerPrep: 0 });
  assert.equal(poolCalled, false, 'anchor must never scan pool SERVER_GAIN makers');
  assert.equal(extraCalled, false, 'anchor must never add hyper extra obtain rewards');
  assert.equal(engineCalled, false, 'anchor must never add hyper engine repeat rewards');

  const supportRes = SUPPORT_POLICY.valueTraitRepeat(m, ps, { preps: 4 }, { focus: 'siracusaShip' }, 2, [], helpers);
  assert.deepEqual(supportRes, { points: 2, fundsPerPrep: 0 });
  assert.equal(poolCalled, false, 'support must never scan pool SERVER_GAIN makers');

  const hyperRes = HYPER_POLICY.valueTraitRepeat(m, ps, { preps: 4 }, { focus: 'yanShip' }, 2, [], helpers);
  assert.equal(poolCalled, true, 'hyper scans pool SERVER_GAIN makers when unactivated');
  assert.equal(extraCalled, true, 'hyper includes extra obtain rewards');
  assert.equal(engineCalled, true, 'hyper includes recurring seatEngine repeat rewards');
  assert.ok(hyperRes.points > anchorRes.points, 'hyper repeat valuation exceeds anchor owned-only');
  assert.ok(hyperRes.fundsPerPrep > anchorRes.fundsPerPrep, 'hyper repeat funds exceed anchor owned-only');
});

test('Slice 4b: valuesRefreshChainRewards, economyKindKey, and shouldPinEngineAsFirstSecond window', () => {
  const gd = makeMockGd({ bossRound: 14 });
  const r7 = makeMockMatch({ round: 7, gd });
  const r11 = makeMockMatch({ round: 11, gd });
  const ps = makeMockPs({ gd, bonds: {} });
  const repeatRow = { effects: [{ kind: 'traitRepeat', reach: 'economy' }] };
  const refreshRow = { effects: [{ kind: 'refresh', reach: 'economy' }] };
  const fundsRow = { effects: [{ kind: 'funds', reach: 'economy' }] };

  const base = new PrtsRoleBase();
  assert.equal(base.valuesRefreshChainRewards(r7, ps), false);
  assert.equal(ANCHOR_POLICY.valuesRefreshChainRewards(r7, ps), false);
  assert.equal(SUPPORT_POLICY.valuesRefreshChainRewards(r7, ps), false);
  assert.equal(HYPER_POLICY.valuesRefreshChainRewards(r7, ps), true);

  for (const pol of [base, ANCHOR_POLICY, SUPPORT_POLICY]) {
    assert.equal(pol.economyKindKey(r7, ps, 'investShip', repeatRow, { hasOwnedRefreshTrigger: true, hasRefreshStacker: true }), 'economy');
    assert.equal(pol.economyKindKey(r7, ps, 'miraShip', refreshRow, { hasOwnedRefreshTrigger: true, hasRefreshStacker: true }), 'economy');
    assert.equal(pol.economyKindKey(r7, ps, 'visiShip', fundsRow, {}), 'economy');
  }

  assert.equal(HYPER_POLICY.economyKindKey(r7, ps, 'investShip', repeatRow, {}), 'economy_repeat');
  assert.equal(HYPER_POLICY.economyKindKey(r7, ps, 'miraShip', refreshRow, { hasOwnedRefreshTrigger: true, hasRefreshStacker: false }), 'economy_refresh');
  assert.equal(HYPER_POLICY.economyKindKey(r7, ps, 'miraShip', refreshRow, { hasOwnedRefreshTrigger: false, hasRefreshStacker: true }), 'economy_refresh');
  assert.equal(HYPER_POLICY.economyKindKey(r7, ps, 'miraShip', refreshRow, { hasOwnedRefreshTrigger: false, hasRefreshStacker: false }), 'economy');
  assert.equal(HYPER_POLICY.economyKindKey(r7, ps, 'visiShip', fundsRow, {}), 'economy');

  assert.equal(HYPER_POLICY.shouldPinEngineAsFirstSecond(r7, ps, { engineBond: 'investShip', blocked: false, late: true, paybackPreps: 5 }), true);
  assert.equal(HYPER_POLICY.shouldPinEngineAsFirstSecond(r11, ps, { engineBond: 'investShip', blocked: false, late: true, paybackPreps: 5 }), false);
  assert.equal(HYPER_POLICY.shouldPinEngineAsFirstSecond(r7, ps, { engineBond: 'investShip', blocked: false, late: true, paybackPreps: 1 }), false);
  assert.equal(HYPER_POLICY.shouldPinEngineAsFirstSecond(r11, ps, { engineBond: 'investShip', blocked: false, late: false, paybackPreps: 1 }), true);
  assert.equal(ANCHOR_POLICY.shouldPinEngineAsFirstSecond(r7, ps, { engineBond: 'investShip', blocked: false, late: false, paybackPreps: 5 }), false);
  assert.equal(SUPPORT_POLICY.shouldPinEngineAsFirstSecond(r7, ps, { engineBond: 'investShip', blocked: false, late: false, paybackPreps: 5 }), false);
});

test('Slice 5a + Bucket 1: base defaults vs Hyper overrides (Cannot curve/banking, holds, refreshes, assembly, foresight)', () => {
  const base = new PrtsRoleBase();
  const gd = { ...makeMockGd({ bossRound: 14 }), leftoverKeptBands: ['band_cannot'] };
  const psBase = { ...makeMockPs({ gd, lp: 10, level: 3, bonds: {} }), bandId: 'band_cannot', allChess: () => [], shop: { level: 3, upgradePrice: 6, slots: [] } };
  const mR4 = makeMockMatch({ round: 4, gd });

  // Base / Anchor / Support safe defaults
  for (const pol of [base, ANCHOR_POLICY, SUPPORT_POLICY]) {
    assert.equal(pol.assemblyShopPick(mR4, psBase, {}), -1);
    assert.equal(pol.assemblyOfferPick(mR4, psBase, { slots: [] }), -1);
    assert.equal(pol.assemblyKeepUids(mR4, psBase).size, 0);
    assert.equal(pol.wantsEngineSpendDown(mR4, psBase), false);
    assert.equal(pol.shouldBypassHoldForEnginePick(mR4, psBase), false);
    assert.equal(pol.includePinnedEngineInPlan(mR4, psBase), false);
    assert.equal(pol.prefersCheaperEconomyCommit(mR4, psBase), false);
    assert.equal(pol.fundsReserve(mR4, psBase, gd, 5), 5);
    assert.equal(pol.maxPaidRefreshesForRound(mR4, psBase, gd), Infinity);
    assert.equal(pol.isPrimaryCarryRole(), false);
  }

  // Hyper overrides
  assert.equal(HYPER_POLICY.isPrimaryCarryRole(), true);
  assert.equal(HYPER_POLICY.prefersCheaperEconomyCommit(mR4, psBase), true);
  assert.equal(HYPER_POLICY.wantsEngineSpendDown(mR4, psBase), true);
  assert.equal(HYPER_POLICY.shouldBypassHoldForEnginePick(mR4, psBase), false, 'lp=10 with 0 Investor units does not bypass hold');
  const invGd = {
    ...gd,
    chess: (id) => (id === 'inv_op' ? { bonds: [INVESTOR_BOND] } : { bonds: [] }),
  };
  assert.equal(HYPER_POLICY.shouldBypassHoldForEnginePick(
    makeMockMatch({ round: 4, gd: invGd }),
    { ...psBase, gd: invGd, lp: 8, allChess: () => [] },
  ), false, 'lp=8 with 0 owned Investor units returns false');
  assert.equal(HYPER_POLICY.shouldBypassHoldForEnginePick(
    makeMockMatch({ round: 4, gd: invGd }),
    { ...psBase, gd: invGd, lp: 8, allChess: () => [{ kind: 'chess', id: 'inv_op' }] },
  ), true, 'lp=8 with >= 1 owned Investor unit returns true');
  assert.equal(HYPER_POLICY.shouldBypassHoldForEnginePick(
    makeMockMatch({ round: 4, gd: invGd }),
    { ...psBase, gd: invGd, lp: 15, allChess: () => [] },
  ), true, 'lp=15 with 0 owned Investor units returns true');
  assert.equal(HYPER_POLICY.includePinnedEngineInPlan(makeMockMatch({ round: 4, gd }), psBase), false);
  assert.equal(HYPER_POLICY.includePinnedEngineInPlan(makeMockMatch({ round: 5, gd }), psBase), true);

  // Hyper shouldStabilizeHold: (lp <= 14 && eliteCount === 0) || (lp <= 10 && eliteCount < 2)
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 15 }, { eliteCount: 0 }), false);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 14 }, { eliteCount: 0 }), true);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 14 }, { eliteCount: 1 }), false);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 10 }, { eliteCount: 0 }), true);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 10 }, { eliteCount: 1 }), true);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 10 }, { eliteCount: 2 }), false);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 8 }, { eliteCount: 3, price: 9 }), true);
  assert.equal(HYPER_POLICY.shouldStabilizeHold(mR4, { lp: 10 }, { eliteCount: 2, price: 8 }), false);

  // Leftover-bank Hyper curve, caps, reserve, and paid refresh limits
  assert.deepEqual(HYPER_POLICY.levelTargets(mR4, psBase), [1, 1, 1, 1, 1, 1, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6]);
  for (let r = 1; r <= 5; r++) {
    assert.equal(HYPER_POLICY.hyperLevelCap(makeMockMatch({ round: r, gd }), psBase), 1);
  }
  assert.equal(HYPER_POLICY.hyperLevelCap(makeMockMatch({ round: 6, gd }), psBase), 3);
  assert.equal(ANCHOR_POLICY.hyperLevelCap(mR4, psBase), Infinity);

  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 2, gd }), psBase, gd, 5), 5);
  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 3, gd }), psBase, gd, 5), 5);
  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 4, gd }), psBase, gd, 5), 10);
  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 5, gd }), psBase, gd, 5), 15);
  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 7, gd }), { ...psBase, shop: { level: 3 } }, gd, 5), 0);
  assert.equal(HYPER_POLICY.fundsReserve(makeMockMatch({ round: 7, gd }), { ...psBase, shop: { level: 4 } }, gd, 5), 5);
  assert.equal(ANCHOR_POLICY.fundsReserve(makeMockMatch({ round: 4, gd }), psBase, gd, 5), 5);

  // Paid refreshes: non-carryover Hyper R2+ = Infinity; Cannot Hyper R2-R5 = 0; R6+ = Infinity
  const nonCannot = { ...psBase, bandId: 'band_justin' };
  assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(makeMockMatch({ round: 2, gd }), nonCannot, gd), Infinity);
  assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(makeMockMatch({ round: 3, gd }), nonCannot, gd), Infinity);
  for (let r = 2; r <= 5; r++) {
    assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(makeMockMatch({ round: r, gd }), psBase, gd), 0);
  }
  assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(makeMockMatch({ round: 6, gd }), psBase, gd), Infinity);

  // scoreForesightExtras: pieces #1/#2 at R5+ get 92, piece #3 gets 118, Anchor gets 0
  const mR5 = makeMockMatch({ round: 5, gd });
  const piece1 = {
    base: 'op_inv_1',
    bonds: ['investShip'],
    owned: 0,
    merges: false,
    ownedInvestBases: new Set(),
    ownedSwire304: 0,
    engineBond: 'investShip',
  };
  const piece2 = { ...piece1, base: 'op_inv_2', ownedInvestBases: new Set(['op_inv_1']) };
  const piece3 = { ...piece1, base: 'op_inv_3', ownedInvestBases: new Set(['op_inv_1', 'op_inv_2']) };
  assert.equal(HYPER_POLICY.scoreForesightExtras(mR4, psBase, gd, null, piece1).minOverrideScore, 0);
  assert.equal(HYPER_POLICY.scoreForesightExtras(mR5, psBase, gd, null, piece1).minOverrideScore, 92);
  assert.equal(HYPER_POLICY.scoreForesightExtras(mR5, psBase, gd, null, piece2).minOverrideScore, 92);
  assert.equal(HYPER_POLICY.scoreForesightExtras(mR5, psBase, gd, null, piece3).minOverrideScore, 118);
  assert.equal(ANCHOR_POLICY.scoreForesightExtras(mR5, psBase, gd, null, piece1).minOverrideScore, 0);
  assert.equal(ANCHOR_POLICY.scoreForesightExtras(mR5, psBase, gd, null, piece3).minOverrideScore, 0);
});

test('Bucket 2 P1 data helpers & multiplierRigConfig match official data and preserve 0-diff parity', () => {
  const gd = new GameData(loadData(), 'ABYSS');

  // deckCountingBonds reads BOARD_AND_DECK bonds on real GameData and falls back cleanly
  assert.deepEqual([...deckCountingBonds(gd)].sort(), [INVESTOR_BOND, MIRA_BOND, VISI_BOND].sort());
  assert.deepEqual(
    [...deckCountingBonds({ bonds: { a: { countMode: 'BOARD_AND_DECK' }, b: { countMode: 'BOARD' } } })],
    ['a'],
  );
  assert.deepEqual(deckCountingBonds(null), []);
  assert.deepEqual(deckCountingBonds({}), []);

  // Band buff predicates match official data and handle missing gd.band gracefully
  assert.equal(isTeamMedicBand(gd, 'band_amedic'), true);
  assert.equal(isTeamMedicBand(gd, 'band_justin'), false);
  assert.equal(isTeamMedicBand({}, 'band_amedic'), false);

  assert.equal(isCoinCarryOverBand(gd, 'band_cannot'), true);
  assert.equal(isCoinCarryOverBand(gd, 'band_justin'), false);
  assert.equal(isCoinCarryOverBand({}, 'band_cannot'), false);

  assert.equal(isDuckLordBand(gd, 'band_ducklord'), true);
  assert.equal(isDuckLordBand(gd, 'band_justin'), false);
  assert.equal(isDuckLordBand({}, 'band_ducklord'), false);

  // Jessica grants 4 Paging Modules across rounds 4/7/10/13; Orchid only grants 1 at round 10
  assert.equal(isPagerBand(gd, 'band_jesica'), true);
  assert.equal(isPagerBand(gd, 'band_orchid'), false);
  assert.equal(isPagerBand(gd, 'band_justin'), false);
  assert.equal(isPagerBand({}, 'band_jesica'), false);

  // multiplierRigConfig: null for Anchor/Support, exact 0-diff config for Hyper
  assert.equal(ANCHOR_POLICY.multiplierRigConfig(), null);
  assert.equal(SUPPORT_POLICY.multiplierRigConfig(), null);
  const rig = HYPER_POLICY.multiplierRigConfig();
  assert.ok(rig);
  assert.equal(rig.minLp, 14);
  assert.equal(rig.printerActiveBonds, HYPER_PRINTER_ACTIVE_BONDS);
  assert.deepEqual([...rig.printerActiveBonds[INES_BASE]], [VISI_BOND]);
});

test('Pillar 1 HY4 policy hooks: defaults, Hyper overrides, LP floor, and Anchor isolation', () => {
  const gd = new GameData(loadData(), 'ABYSS');
  const m = makeMockMatch({ round: 9, gd });
  const base = new PrtsRoleBase();

  const invActivePs = makeMockPs({
    lp: 16,
    funds: 10,
    level: 4,
    gd,
    bonds: { [INVESTOR_BOND]: { active: true, tier: 1 } },
    layers: { [INVESTOR_BOND]: 20 },
  });
  invActivePs.allChess = () => [{ kind: 'chess', id: 'chess_char_5_17_a', uid: 1 }]; // Mountain (round_gain_char -> investShip)

  const invNoPrinterPs = { ...invActivePs, allChess: () => [] };
  const invCappedPs = { ...invActivePs, layers: { [INVESTOR_BOND]: 100 } };
  const visiActivePs = makeMockPs({
    lp: 16,
    funds: 10,
    level: 4,
    gd,
    bonds: { [VISI_BOND]: { active: true, tier: 1 } },
    layers: { [VISI_BOND]: 40 },
  });
  visiActivePs.allChess = () => [];
  const lowLpPs = { ...invActivePs, lp: 9 };
  const noDeckBondPs = makeMockPs({ lp: 20, funds: 10, level: 4, gd, bonds: {} });
  noDeckBondPs.allChess = () => [];

  // PrtsRoleBase / Anchor / Support safe defaults
  for (const pol of [base, ANCHOR_POLICY, SUPPORT_POLICY]) {
    assert.equal(pol.keepsEngineThroughTeamLpDip(m, invActivePs), false);
    assert.equal(pol.prefersRetriggerOverSidegrade(m, invActivePs), false);
    assert.equal(pol.cycleMomentumBonus(m, invActivePs, gd), 0);
  }

  // Hyper overrides
  assert.equal(HYPER_POLICY.keepsEngineThroughTeamLpDip(m, invActivePs), true);
  assert.equal(HYPER_POLICY.keepsEngineThroughTeamLpDip(m, lowLpPs), false);
  assert.equal(HYPER_POLICY.keepsEngineThroughTeamLpDip(m, noDeckBondPs), false);
  assert.equal(HYPER_POLICY.prefersRetriggerOverSidegrade(m, invActivePs), true);

  assert.equal(HYPER_POLICY.cycleMomentumBonus(m, invActivePs, gd), 0.15);
  assert.equal(HYPER_POLICY.cycleMomentumBonus(m, invNoPrinterPs, gd), 0);
  assert.equal(HYPER_POLICY.cycleMomentumBonus(m, invCappedPs, gd), 0);
  assert.equal(HYPER_POLICY.cycleMomentumBonus(m, visiActivePs, gd), 0.15);
  assert.equal(HYPER_POLICY.cycleMomentumBonus(m, noDeckBondPs, gd), 0);
});
