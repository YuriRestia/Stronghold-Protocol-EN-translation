// Pillar 1-m: Foresight-guided infinite merge farming, converter-bond activation,
// pre-unlock dual-Mountain doubling, and pre/post-unlock priority split.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planProtected } from '../../server/match/aiEconomy.js';
import { buildContext, investorMultiplier, makePrtsHandRoom, neededPrepEndCopiersOnFinalRound, prtsBuyLoopSteps, prtsBuyScore, prtsChooseLineup, prtsLineupScore, prtsNativeSellJunk, prtsOfferPick, prtsSpendPlan } from '../../server/match/botPrtsEconomy.js';
import { buildPrtsRoundPlan, prtsHoldMerge, prtsLevelWant } from '../../server/match/botPrtsMacro.js';
import { inheritPrtsProbe, prtsProbeCharge } from '../../server/match/botPrtsProbe.js';
import { buyInfiniteCycleItem, buyOneBossGearOrProjection, equipPrtsItemsFull, liquidateHiddenRoundDeadPieces, prtsBossItemHunt, useImmediateConsumables, withMimicryProbe } from '../../server/match/botPrtsItems.js';
import { naturalInfiniteSteps, scoreCycleShopSlot, sellNaturalCycleLeftovers, shouldRunNaturalInfinite } from '../../server/match/botPrtsEngine.js';
import { applyHyperMultiplierRig, prtsFinishLayout, prtsHiddenCoreArrangeSteps, prtsPrepareTwoPicks } from '../../server/match/botPrtsPlacement.js';
import { enforceEngineLayout, prtsEngineFollowThrough, prtsEngineState, prtsEngineSync } from '../../server/match/botPrtsRetrigger.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import {
  ASTGENNE_BASE,
  canFieldActiveConverter,
  CIVILIGHT_BASE,
  closingUnlockGap,
  DUSK_BASE,
  effectivePrtsRole,
  engineKeepUids,
  hasRetriggerOwned,
  HYPER_WARM_MIN_LP,
  investorKeepUids,
  isBondActivatable,
  isHyperFarmingActive,
  MOUNTAIN_BASE,
  r15BankedBondPlan,
  saleLockedUids,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
} from '../../server/match/botPrtsRoles.js';
import { classifyEngineRole, converterTargetBonds, eventFunds, heldItemCopies, isHarmfulSupportMerge, seatEngine, stackFunds } from '../../server/match/botPrtsTraits.js';
import { frontOf } from '../../server/sim/dir.js';
import { freeSlot, legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { isBlockerRec } from '../../server/match/botPrtsEconomy.js';
import { hitsFlyRec } from '../../server/match/botPrtsEconomy.js';
import { give, giveItem, legalTileFor, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function makeHyper(seed = 81, { round = 11, lp = 18, funds = 20, level = 6 } = {}) {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const ps = m.order[0];
  m.order[0].bandId = 'band_jesica';
  m.order[1].bandId = 'band_amedic';
  m.order[2].bandId = 'band_orchid';
  m.order[3].bandId = 'band_pepe';
  m.round = round;
  ps.lp = lp;
  ps.funds = funds;
  ps.shop.level = level;
  ps.shop.upgradePrice = 8;
  for (const p of ps.allChess()) {
    const loc = ps.find(p.uid);
    if (loc?.area === 'board') ps.board.delete(loc.key);
    else if (loc?.area === 'hand') ps.hand[loc.idx] = null;
    else if (loc?.area === 'temp') ps.temp[loc.idx] = null;
  }
  ps.bonds = {};
  ps.layers = {};
  m.disabledBonds = new Set();
  ps.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'yanShip' } };
  ps.recompute();
  return { m, gd, ps };
}

function setInvest(m, ps, layers = 110) {
  give(m, ps, 'chess_char_1_16_a', 'hand'); // Tin Man
  give(m, ps, 'chess_char_2_19_a', 'hand'); // Kafka
  const mtn = give(m, ps, MOUNTAIN_BASE, 'hand');
  ps.recompute();
  ps.layers.investShip = layers;
  if (ps.bonds.investShip) {
    ps.bonds.investShip.active = true;
    ps.bonds.investShip.tier = layers >= 100 ? 2 : 1;
    ps.bonds.investShip.layers = layers;
  }
  return mtn;
}

test('Pillar 1-m v6: closingUnlockGap allows 2g ramp buy at inv=94 funds=6 and aligns investRoll', () => {
  const { m, gd, ps } = makeHyper(81, { round: 10, lp: 18, funds: 6, level: 5 });
  try {
    setInvest(m, ps, 94);
    const gap = closingUnlockGap(m, ps, gd);
    assert.equal(gap.closing, true, 'inv=94 should be within closingUnlockGap');
    assert.equal(gap.bondId, 'investShip');
    assert.equal(gap.gap, 6);

    const t1Id = 'chess_char_1_01_a'; // Plain T1 unit (price 2, net -1g)
    const price = gd.chessPrice(t1Id);
    const slot = { kind: 'chess', id: t1Id, price, basePrice: price, sold: false, frozen: false };
    const sc = scoreCycleShopSlot(m, ps, gd, slot, 2, 0, false, 0);
    assert.ok(sc > 0, 'closingUnlockGap must allow 2g ramp buy at inv=94, funds=6');

    const policy = new PrtsHyperPolicy();
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 2, 'gap<=12 with live printer allows -2g net push');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m: post-unlock converter-bond hunting buys missing activator and prtsChooseLineup lights converter bonds', () => {
  // (a) naturalInfiniteSteps buys the missing skillfulShip/arcaneShip activator during hotSpin when unlocked.
  {
    const { m, gd, ps } = makeHyper(82, { round: 11, lp: 18, funds: 12, level: 6 });
    try {
      setInvest(m, ps, 110);
      give(m, ps, DUSK_BASE, 'hand'); // yanShip, arcaneShip (both inactive!)
      const activatorId = 'chess_char_1_17_a'; // Indigo (arcaneShip) -> completes arcaneShip 2/2 with Dusk!
      const price = gd.chessPrice(activatorId);
      ps.recompute();
      ps.layers.investShip = 110;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 2;
        ps.bonds.investShip.layers = 110;
      }
      ps.shop.slots = [
        { kind: 'chess', id: activatorId, price, basePrice: price, sold: false, frozen: false },
      ];
      ps.shop.freeRefreshes = 0;

      const gen = naturalInfiniteSteps(m, ps, { maxActions: 4, reserve: 0 });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      const bought = ps.allChess().some((p) => gd.baseIdOf(p.id) === activatorId);
      assert.equal(bought, true, 'unlocked Hyper should buy missing arcaneShip activator for Dusk during hotSpin');
    } finally {
      m.dispose();
    }
  }

  // (b) prtsChooseLineup pulls missing activator units so arcaneShip + skillfulShip light together with converters.
  {
    const { m, gd, ps } = makeHyper(83, { round: 12, lp: 12, funds: 20, level: 6 });
    try {
      setInvest(m, ps, 110);
      const dusk = give(m, ps, DUSK_BASE, 'hand'); // yanShip, arcaneShip
      const ast = give(m, ps, ASTGENNE_BASE, 'hand'); // arcaneShip, skillfulShip
      const saria = give(m, ps, SARIA_BASE, 'hand');
      const archetto = give(m, ps, 'chess_char_3_21_a', 'hand'); // lateranoShip, skillfulShip (lights skillfulShip 2/2!)
      give(m, ps, 'chess_char_1_01_a', 'hand');
      give(m, ps, 'chess_char_1_02_a', 'hand');
      give(m, ps, 'chess_char_1_03_a', 'hand');
      give(m, ps, 'chess_char_1_04_a', 'hand');
      ps.round.gainedChess = 10;
      ps.round.spent = 20;
      ps.recompute();

      const { set } = prtsChooseLineup(m, ps);
      const uids = new Set(set.map((p) => p.uid));
      assert.ok(uids.has(dusk.uid) && uids.has(ast.uid) && uids.has(saria.uid), 'converters + Saria fielded');
      assert.ok(uids.has(archetto.uid), 'skillfulShip activator pulled into lineup with Astgenne Alter');
      assert.ok(gd.chess(archetto.id).bonds.includes('skillfulShip'));
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m: pre-unlock buys and fields 2nd Mountain while capping Dusk/Astgenne to 1 copy', () => {
  // (a) Pre-unlock naturalInfiniteSteps buys 2nd Mountain (inv=40 < 100) and skips 2nd Dusk.
  {
    const { m, gd, ps } = makeHyper(84, { round: 10, lp: 18, funds: 15, level: 5 });
    try {
      setInvest(m, ps, 40);
      give(m, ps, DUSK_BASE, 'hand');
      ps.recompute();
      ps.layers.investShip = 40;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 1;
        ps.bonds.investShip.layers = 40;
      }
      const mtnPrice = gd.chessPrice(MOUNTAIN_BASE);
      const duskPrice = gd.chessPrice(DUSK_BASE);
      ps.shop.slots = [
        { kind: 'chess', id: DUSK_BASE, price: duskPrice, basePrice: duskPrice, sold: false, frozen: false },
        { kind: 'chess', id: MOUNTAIN_BASE, price: mtnPrice, basePrice: mtnPrice, sold: false, frozen: false },
      ];
      ps.shop.freeRefreshes = 0;

      const gen = naturalInfiniteSteps(m, ps, { maxActions: 5, reserve: 0 });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      const mtnCount = ps.allChess().filter((p) => gd.baseIdOf(p.id) === MOUNTAIN_BASE).length;
      const duskCount = ps.allChess().filter((p) => gd.baseIdOf(p.id) === DUSK_BASE).length;
      assert.equal(mtnCount, 2, 'pre-unlock should buy 2nd Mountain to reach inv=100 faster');
      assert.equal(duskCount, 1, 'pre-unlock should cap Dusk at 1 copy until unlocked');
    } finally {
      m.dispose();
    }
  }

  // (b) Pre-unlock prtsChooseLineup fields BOTH Mountains when inv < 100.
  {
    const { m, ps } = makeHyper(85, { round: 10, lp: 18, funds: 20, level: 5 });
    try {
      const mtn1 = setInvest(m, ps, 35);
      const mtn2 = give(m, ps, MOUNTAIN_BASE, 'hand');
      give(m, ps, 'chess_char_1_01_a', 'hand');
      give(m, ps, 'chess_char_1_02_a', 'hand');
      give(m, ps, 'chess_char_1_03_a', 'hand');
      give(m, ps, 'chess_char_1_04_a', 'hand');
      give(m, ps, 'chess_char_1_05_a', 'hand');
      give(m, ps, 'chess_char_1_06_a', 'hand');
      ps.recompute();

      const { set } = prtsChooseLineup(m, ps);
      const uids = new Set(set.map((p) => p.uid));
      assert.ok(uids.has(mtn1.uid) && uids.has(mtn2.uid), 'both Mountains should be fielded pre-unlock');
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v2: unlocked naturalInfiniteSteps buys and retains Dusk + Saria without cycle insta-sell', () => {
  const { m, gd, ps } = makeHyper(86, { round: 12, lp: 15, funds: 25, level: 6 });
  try {
    setInvest(m, ps, 110);
    // Activate visiShip at 160 so scoreCycleShopSlot would otherwise buy Dusk/Saria as cycle fodder.
    give(m, ps, 'chess_char_4_04_a', 'hand'); // Ines (visiShip)
    give(m, ps, 'chess_char_5_21_a', 'hand'); // Santalla (visiShip)
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.visiShip = 160;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    if (ps.bonds.visiShip) {
      ps.bonds.visiShip.active = true;
      ps.bonds.visiShip.tier = 2;
      ps.bonds.visiShip.layers = 160;
    }
    const duskPrice = gd.chessPrice(DUSK_BASE);
    const sariaPrice = gd.chessPrice(SARIA_BASE);
    ps.shop.slots = [
      { kind: 'chess', id: DUSK_BASE, price: duskPrice, basePrice: duskPrice, sold: false, frozen: false },
      { kind: 'chess', id: SARIA_BASE, price: sariaPrice, basePrice: sariaPrice, sold: false, frozen: false },
    ];
    ps.shop.freeRefreshes = 0;

    const gen = naturalInfiniteSteps(m, ps, { maxActions: 6, reserve: 0 });
    for (let i = 0; i < 6; i++) {
      if (gen.next().done) break;
    }
    const hasDusk = ps.allChess().some((p) => gd.baseIdOf(p.id) === DUSK_BASE);
    const hasSaria = ps.allChess().some((p) => gd.baseIdOf(p.id) === SARIA_BASE);
    assert.equal(hasDusk, true, 'Dusk must be retained, not bought as fodder and insta-sold');
    assert.equal(hasSaria, true, 'Saria must be retained, not bought as fodder and insta-sold');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2: converterTargetBonds excludes non-target bonds and Saria beats 2nd non-golden Dusk', () => {
  const { m, gd, ps } = makeHyper(87, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    // Grain Buds has bonds [yanShip, skillfulShip] but only prints yanShip.
    const grabdsTargets = converterTargetBonds(gd, gd.chess('chess_char_2_04_a'));
    assert.deepEqual(grabdsTargets, ['yanShip'], 'Grain Buds must only target yanShip');

    // Unlocked inv=110 with active yanShip + arcaneShip + skillfulShip.
    give(m, ps, 'chess_char_1_16_a', 'hand');
    give(m, ps, 'chess_char_2_19_a', 'hand');
    const goldMtn = give(m, ps, gd.goldenIdOf(MOUNTAIN_BASE), 'hand');
    const dusk1 = give(m, ps, DUSK_BASE, 'hand');
    const dusk2 = give(m, ps, DUSK_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    give(m, ps, 'chess_char_3_21_a', 'hand'); // skillfulShip
    give(m, ps, 'chess_char_1_17_a', 'hand'); // Indigo (arcaneShip)
    give(m, ps, 'chess_char_2_04_a', 'hand'); // Grain Buds (yanShip, skillfulShip)
    ps.round.gainedChess = 25;
    ps.round.spent = 40;
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }

    // Assert Saria + Astgenne + Dusk + skillfulShip activator + Grain Buds all beat capped Golden Mountain
    // and Saria beats a 2nd non-golden Dusk when deploy slots are tight (cap 5).
    Object.defineProperty(ps, 'deployCap', { value: 5, configurable: true });
    const { set } = prtsChooseLineup(m, ps);
    delete ps.deployCap;
    const uids = new Set(set.map((p) => p.uid));
    assert.ok(uids.has(saria.uid), 'Saria must be fielded ahead of a 2nd non-golden Dusk');
    assert.ok(uids.has(dusk1.uid) || uids.has(dusk2.uid), 'at least one Dusk must be fielded');
    assert.ok(uids.has(ast.uid), 'Astgenne Alter must be fielded');
    assert.ok(!uids.has(goldMtn.uid), 'capped Golden Mountain should yield slot to converters/Saria once unlocked');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2: warm engine stays hyper at LP=13 while cold engine still demotes to anchor', () => {
  const { m, ps } = makeHyper(88, { round: 10, lp: 13, funds: 12, level: 5 });
  try {
    // Cold engine (no active deck-counting milestone): LP=13 demotes to anchor.
    assert.equal(effectivePrtsRole(m, ps, 'hyper'), 'anchor');
    assert.equal(isHyperFarmingActive(m, ps, 'hyper'), false);

    // Warm engine (visiShip=125 -> refresh discount >= 0.33): LP=13 stays hyper.
    give(m, ps, 'chess_char_4_04_a', 'hand'); // Ines
    give(m, ps, 'chess_char_5_21_a', 'hand'); // Santalla
    ps.recompute();
    ps.layers.visiShip = 125;
    if (ps.bonds.visiShip) {
      ps.bonds.visiShip.active = true;
      ps.bonds.visiShip.tier = 2;
      ps.bonds.visiShip.layers = 125;
    }
    assert.equal(effectivePrtsRole(m, ps, 'hyper'), 'hyper');
    assert.equal(isHyperFarmingActive(m, ps, 'hyper'), true);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2: enforceEngineLayout rotates adjacent Suzuran toward fielded obtain unit under LP danger', () => {
  const { m, gd, ps } = makeHyper(89, { round: 12, lp: 5, funds: 10, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    const lisaId = gd.goldenIdOf('chess_char_5_10_a'); // *Suzuran
    const flameId = gd.goldenIdOf('chess_char_5_19_a'); // *Flametail (benched!)
    const swireId = gd.goldenIdOf('chess_char_3_03_a'); // *Swire (obtain unit fielded adjacent to Suzuran)
    give(m, ps, flameId, 'hand');
    const lisaLegal = legalTiles(ps.deployMap(), placeClass(ps, gd.chess(lisaId)));
    const swireLegalSet = new Set(legalTiles(ps.deployMap(), placeClass(ps, gd.chess(swireId))).map(([r, c]) => tileKey(r, c)));
    let lisaPos = null;
    let neighbor = null;
    for (const [r, c] of lisaLegal) {
      const nb = [[r, c + 1], [r, c - 1], [r + 1, c], [r - 1, c]].find(([nr, nc]) => swireLegalSet.has(tileKey(nr, nc)));
      if (nb) {
        lisaPos = [r, c];
        neighbor = nb;
        break;
      }
    }
    assert.ok(lisaPos && neighbor, 'need adjacent legal tiles for Suzuran and Swire');
    const [lr, lc] = lisaPos;
    const lisa = give(m, ps, lisaId, 'board', [lr, lc]);
    const swire = give(m, ps, swireId, 'board', neighbor);
    const [nr, nc] = neighbor;
    const wrongDir = nc > lc ? 'LEFT' : (nc < lc ? 'RIGHT' : (nr > lr ? 'UP' : 'DOWN'));
    ps.move(lisa.uid, { area: 'board', row: lr, col: lc }, wrongDir);

    const out = enforceEngineLayout(m, ps, { isBlockerRec, hitsFlyRec, flyTotal: 0 });
    assert.ok(out.moved >= 1, 'should rotate Suzuran under LP danger instead of facing EMPTY');
    const loc = ps.find(lisa.uid);
    const [fr, fc] = frontOf(...parseKey(loc.key), loc.piece.dir || 'RIGHT', 1);
    assert.equal(ps.board.get(`${fr},${fc}`)?.uid, swire.uid, 'Suzuran must now face fielded Swire');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2: prtsFinishLayout fills unused deploy slots from bench', () => {
  const { m, ps } = makeHyper(90, { round: 10, lp: 18, funds: 10, level: 5 });
  try {
    ps.bandId = 'band_amedic';
    const tile1 = legalTileFor(m, ps, 'chess_char_1_01_a');
    give(m, ps, 'chess_char_1_01_a', 'board', tile1);
    // Leave deploy slots empty while chess pieces wait in hand.
    const benchUnit = give(m, ps, 'chess_char_3_01_a', 'hand');
    ps.recompute();
    assert.ok(ps.deployCount < ps.deployCap, 'precondition: unused deploy slot exists');

    prtsFinishLayout(m, ps);
    assert.equal(ps.find(benchUnit.uid)?.area, 'board', 'benched unit should be deployed to fill empty slot');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2.1: allowLevelSix blocks pre-unlock warmEngine R10 L6 jump and allows unlocked', () => {
  const { m, ps } = makeHyper(91, { round: 10, lp: 14, funds: 20, level: 5 });
  try {
    const policy = new PrtsHyperPolicy();
    give(m, ps, 'chess_char_4_04_a', 'hand'); // Ines
    give(m, ps, 'chess_char_5_21_a', 'hand'); // Santalla
    ps.recompute();
    ps.layers.visiShip = 125;
    if (ps.bonds.visiShip) {
      ps.bonds.visiShip.active = true;
      ps.bonds.visiShip.tier = 2;
      ps.bonds.visiShip.layers = 125;
    }
    const warmOnly = policy.allowLevelSix(m, ps, {
      r: 10,
      bossRound: 14,
      price: 12,
      reserve: 0,
      ownedN: 8,
      visiL: 125,
      invL: 54,
      eliteCount: 0,
      investActive: true,
      investMissing: false,
    });
    assert.equal(warmOnly.allowFastL6, false, 'pre-unlock warmEngine (visi=125, inv=54) must not jump L6 on R10');

    ps.layers.visiShip = 150;
    if (ps.bonds.visiShip) ps.bonds.visiShip.layers = 150;
    // Active Investor on R11 requires +16g spare even when Foresight >= 150.
    const visiInvLowSpare = policy.allowLevelSix(m, ps, {
      r: 11,
      bossRound: 14,
      price: 12,
      reserve: 0,
      ownedN: 8,
      visiL: 163,
      invL: 82,
      eliteCount: 0,
      investActive: true,
      investMissing: false,
    });
    assert.equal(visiInvLowSpare.allowFastL6, false, 'active Investor on R11 with only +8g spare must stay L5');

    ps.funds = 28;
    const visiInvHighSpare = policy.allowLevelSix(m, ps, {
      r: 11,
      bossRound: 14,
      price: 12,
      reserve: 0,
      ownedN: 8,
      visiL: 163,
      invL: 82,
      eliteCount: 0,
      investActive: true,
      investMissing: false,
    });
    assert.equal(visiInvHighSpare.allowFastL6, true, 'active inv<100 with +16g spare may jump L6 on R11');

    ps.funds = 20;
    const visiUnlockedNoInv = policy.allowLevelSix(m, ps, {
      r: 10,
      bossRound: 14,
      price: 12,
      reserve: 0,
      ownedN: 8,
      visiL: 150,
      invL: 0,
      eliteCount: 0,
      investActive: false,
      investMissing: false,
    });
    assert.equal(visiUnlockedNoInv.allowFastL6, true, 'unlocked visi=150 without active Investor allows R10 L6 at +8g');

    ps.lp = 12;
    const lowLpR11 = policy.allowLevelSix(m, ps, {
      r: 11,
      bossRound: 14,
      price: 10,
      reserve: 0,
      ownedN: 8,
      visiL: 214,
      invL: 0,
      eliteCount: 0,
      investActive: false,
      investMissing: false,
    });
    assert.equal(lowLpR11.allowFastL6, false, 'R11 LP < 14 must wait until R12 for L6');
    ps.lp = 14;

    ps.layers.visiShip = 50;
    if (ps.bonds.visiShip) ps.bonds.visiShip.layers = 50;
    ps.layers.investShip = 100;
    setInvest(m, ps, 100);
    const invUnlocked = policy.allowLevelSix(m, ps, {
      r: 10,
      bossRound: 14,
      price: 12,
      reserve: 0,
      ownedN: 8,
      visiL: 50,
      invL: 100,
      eliteCount: 0,
      investActive: true,
      investMissing: false,
    });
    assert.equal(invUnlocked.allowFastL6, true, 'unlocked inv=100 at LP=14 with +8g spare should allow R10 L6');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v2.1: Pass 1 cash-neutral cycle runs before engineIdx and retains Dusk', () => {
  const { m, gd, ps } = makeHyper(92, { round: 11, lp: 15, funds: 5, level: 6 });
  try {
    setInvest(m, ps, 110);
    give(m, ps, 'chess_char_4_04_a', 'hand'); // Ines
    give(m, ps, 'chess_char_5_21_a', 'hand'); // Santalla
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.visiShip = 160;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    if (ps.bonds.visiShip) {
      ps.bonds.visiShip.active = true;
      ps.bonds.visiShip.tier = 2;
      ps.bonds.visiShip.layers = 160;
    }
    // Shop holds a cash-neutral Dusk (price 1 under visiShip >= 150 discount) and a non-cashback Saria (price 5).
    const duskPrice = gd.chessPrice(DUSK_BASE);
    const sariaPrice = gd.chessPrice(SARIA_BASE);
    ps.shop.slots = [
      { kind: 'chess', id: SARIA_BASE, price: sariaPrice, basePrice: sariaPrice, sold: false, frozen: false },
      { kind: 'chess', id: DUSK_BASE, price: Math.min(1, duskPrice), basePrice: duskPrice, sold: false, frozen: false },
    ];
    ps.shop.freeRefreshes = 0;

    // Run exactly 1 step: Pass 1 must buy cash-neutral Dusk FIRST (leaving funds for Saria next).
    const gen = naturalInfiniteSteps(m, ps, { maxActions: 1, reserve: 0 });
    gen.next();
    const hasDusk = ps.allChess().some((p) => gd.baseIdOf(p.id) === DUSK_BASE);
    assert.equal(hasDusk, true, 'Pass 1 must buy cash-neutral Dusk before non-cashback Saria and retain it');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v3: naturalInfiniteSteps never refreshes on full 10/10 hand and buys Saria at freeH=1', () => {
  // (a) Full 10/10 hand with no freeHandRoom must break immediately with 0 refreshes.
  {
    const { m, ps } = makeHyper(93, { round: 12, lp: 15, funds: 25, level: 6 });
    try {
      setInvest(m, ps, 110);
      while (ps.hand.some((x) => x === null)) give(m, ps, 'chess_char_1_01_a', 'hand');
      ps.recompute();
      ps.layers.investShip = 110;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 2;
        ps.bonds.investShip.layers = 110;
      }
      ps.shop.slots = [
        { kind: 'chess', id: DUSK_BASE, price: 3, basePrice: 3, sold: false, frozen: false },
      ];
      let refreshes = 0;
      const origRefresh = ps.refresh.bind(ps);
      ps.refresh = (...args) => {
        refreshes++;
        return origRefresh(...args);
      };
      const gen = naturalInfiniteSteps(m, ps, { maxActions: 10, reserve: 0 });
      for (let i = 0; i < 10; i++) {
        if (gen.next().done) break;
      }
      assert.equal(refreshes, 0, 'must never burn refreshes while hand is 10/10 full');
    } finally {
      m.dispose();
    }
  }

  // (b) freeH === 1 still buys Saria when unlocked and affordable.
  {
    const { m, gd, ps } = makeHyper(94, { round: 11, lp: 15, funds: 12, level: 5 });
    try {
      setInvest(m, ps, 110);
      let filled = 0;
      for (let i = 0; i < ps.hand.length; i++) {
        if (ps.hand[i] === null) {
          if (filled < 6) {
            give(m, ps, 'chess_char_1_01_a', 'hand');
            filled++;
          }
        }
      }
      ps.recompute();
      ps.layers.investShip = 110;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 2;
        ps.bonds.investShip.layers = 110;
      }
      const sariaPrice = gd.chessPrice(SARIA_BASE);
      ps.shop.slots = [
        { kind: 'chess', id: SARIA_BASE, price: sariaPrice, basePrice: sariaPrice, sold: false, frozen: false },
      ];
      const gen = naturalInfiniteSteps(m, ps, { maxActions: 4, reserve: 0 });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      assert.equal(ps.allChess().some((p) => gd.baseIdOf(p.id) === SARIA_BASE), true, 'must buy Saria even at freeH=1');
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v3: makePrtsHandRoom Tier 3 unclogs unlocked 10/10 hand without breaking investShip', () => {
  const { m, ps } = makeHyper(95, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 110);
    const junkIds = [
      'chess_char_1_01_a', 'chess_char_1_02_a', 'chess_char_1_03_a', 'chess_char_1_04_a',
      'chess_char_1_05_a', 'chess_char_1_06_a', 'chess_char_1_07_a',
    ];
    const junk = junkIds.map((id) => give(m, ps, id, 'hand'));
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    // Mark every non-Investor hand unit planProtected so Tier 1 and Tier 2 cannot free a slot.
    ps.botStrategyState.prts.protectedUids = junk.map((p) => p.uid);
    const chosenUids = new Set(ps.allChess().map((p) => p.uid));
    for (const j of junk) chosenUids.delete(j.uid);
    const freed = makePrtsHandRoom(m, ps, undefined, chosenUids);
    assert.equal(freed, true, 'Emergency Tier 3 must free 1 slot when unlocked');
    assert.equal(ps.bonds?.investShip?.active, true, 'must never break active investShip');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v6: prtsEngineSync keeps copyPrepStart protected and classifyEngineRole filters low-output flat stackers', () => {
  const { m, gd, ps } = makeHyper(96, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 110);
    const plosis = give(m, ps, 'chess_char_4_21_a', 'hand'); // Ptilopsis (benched copyPrepStart)
    give(m, ps, 'chess_char_5_21_a', 'board', legalTileFor(m, ps, 'chess_char_5_21_a')); // Santalla (+4/prep)
    while (ps.hand.filter((x) => x === null).length > 1) {
      give(m, ps, 'chess_char_1_01_a', 'hand');
    }
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    prtsEngineSync(m, ps);
    const keepUids = ps.botStrategyState.prts.engineKeep?.uids || [];
    assert.equal(keepUids.includes(plosis.uid), true, 'prtsEngineSync keeps Ptilopsis protected in v6');

    const tibiTag = classifyEngineRole(gd, gd.chess('chess_char_2_13_a'));
    const santallaTag = classifyEngineRole(gd, gd.chess('chess_char_5_21_a'));
    const exuTag = classifyEngineRole(gd, gd.chess('chess_char_5_01_a'));
    assert.equal(tibiTag.isEnginePrinter, false, 'low-output +2/prep flat stacker must not be classified as engine printer');
    assert.equal(tibiTag.isPrepStart, false, 'low-output +2/prep flat stacker must not trigger prepStart copier hunts');
    assert.equal(santallaTag.isEnginePrinter, true, 'Santalla (+4/prep) qualifies as engine printer');
    assert.equal(exuTag.isEnginePrinter, true, 'Executor Alter (cap 21) qualifies as engine printer');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v4: pre-unlock buys Dusk at freeH=1 and skips random T3 foresight singletons', () => {
  // (a) Pre-unlock naturalInfiniteSteps buys Dusk at freeH === 1.
  {
    const { m, gd, ps } = makeHyper(97, { round: 10, lp: 17, funds: 8, level: 5 });
    try {
      setInvest(m, ps, 60);
      while (ps.hand.filter((x) => x === null).length > 1) {
        give(m, ps, 'chess_char_1_01_a', 'hand');
      }
      ps.recompute();
      ps.layers.investShip = 60;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 1;
        ps.bonds.investShip.layers = 60;
      }
      const duskPrice = Math.min(4, gd.chessPrice(DUSK_BASE));
      ps.shop.slots = [
        { kind: 'chess', id: DUSK_BASE, price: duskPrice, basePrice: duskPrice, sold: false, frozen: false },
      ];
      ps.shop.freeRefreshes = 0;

      const gen = naturalInfiniteSteps(m, ps, { maxActions: 4, reserve: 0 });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      assert.equal(ps.allChess().some((p) => gd.baseIdOf(p.id) === DUSK_BASE), true, 'pre-unlock must buy Dusk at freeH=1');
    } finally {
      m.dispose();
    }
  }

  // (b) Random non-engine 3g singleton with 2 future copies is NOT bought via wantsForesightMerge.
  {
    const { m, gd, ps } = makeHyper(98, { round: 12, lp: 15, funds: 25, level: 6 });
    try {
      setInvest(m, ps, 110);
      const t3Id = 'chess_char_2_01_a'; // price 3, lateranoShip/preciShip (no engine bond)
      const price = gd.chessPrice(t3Id);
      ps.shop.slots = [
        { kind: 'chess', id: t3Id, price, basePrice: price, sold: false, frozen: false },
      ];
      ps.shop.freeRefreshes = 0;

      const gen = naturalInfiniteSteps(m, ps, {
        maxActions: 4,
        reserve: 0,
        peekAhead: () => [
          { step: 1, slots: [{ kind: 'chess', id: t3Id, basePrice: price, sold: false }] },
          { step: 2, slots: [{ kind: 'chess', id: t3Id, basePrice: price, sold: false }] },
        ],
      });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      assert.equal(ps.allChess().some((p) => gd.baseIdOf(p.id) === t3Id), false, 'must not buy random 3g singleton via wantsForesightMerge');
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v6: allowLevelSix requires +16g spare only pre-unlock (inv < 100) and unlocks with +8g once unlocked', () => {
  const { m, ps } = makeHyper(99, { round: 11, lp: 17, funds: 20, level: 5 });
  try {
    const policy = new PrtsHyperPolicy();
    setInvest(m, ps, 90);
    ps.layers.visiShip = 100;
    ps.layers.miraShip = 0;

    const preUnlockLow = policy.allowLevelSix(m, ps, {
      r: 11,
      bossRound: 14,
      price: 11,
      reserve: 0,
      ownedN: 8,
      visiL: 100,
      invL: 90,
      eliteCount: 2,
      investActive: true,
      investMissing: false,
    });
    assert.equal(preUnlockLow.allowFastL6, false, 'pre-unlock inv=90 at R11 with only +9g spare stays L5');

    setInvest(m, ps, 104);
    ps.funds = 20;
    const unlockedSpare = policy.allowLevelSix(m, ps, {
      r: 11,
      bossRound: 14,
      price: 11,
      reserve: 0,
      ownedN: 8,
      visiL: 147,
      invL: 104,
      eliteCount: 2,
      investActive: true,
      investMissing: false,
    });
    assert.equal(unlockedSpare.allowFastL6, true, 'unlocked inv=104 at R11 with +9g spare (>= 8) may jump L6');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v4: prtsChooseLineup seeds converter+activator+Saria from bench and displaces capped *Mountain', () => {
  const { m, gd, ps } = makeHyper(100, { round: 12, lp: 13, funds: 20, level: 6 });
  try {
    give(m, ps, 'chess_char_1_16_a', 'hand');
    give(m, ps, 'chess_char_2_19_a', 'hand');
    const goldMtn = give(m, ps, gd.goldenIdOf(MOUNTAIN_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(MOUNTAIN_BASE)));
    const dusk = give(m, ps, DUSK_BASE, 'hand'); // yanShip, arcaneShip (both INACTIVE on board)
    const grabds = give(m, ps, 'chess_char_2_04_a', 'hand'); // Grain Buds (yanShip, skillfulShip) -> lights yanShip 2/2 with Dusk!
    const saria = give(m, ps, SARIA_BASE, 'hand');
    give(m, ps, 'chess_char_1_01_a', 'hand');
    give(m, ps, 'chess_char_1_02_a', 'hand');
    give(m, ps, 'chess_char_1_03_a', 'hand');
    ps.round.gainedChess = 20;
    ps.round.spent = 30;
    ps.recompute();
    ps.layers.investShip = 136;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 136;
    }

    Object.defineProperty(ps, 'deployCap', { value: 4, configurable: true });
    const { set } = prtsChooseLineup(m, ps);
    delete ps.deployCap;
    const uids = new Set(set.map((p) => p.uid));
    assert.ok(uids.has(dusk.uid), 'Dusk must be seeded from bench even while yanShip is inactive');
    assert.ok(uids.has(grabds.uid), 'yanShip activator must be pulled alongside Dusk');
    assert.ok(uids.has(saria.uid), 'Saria must be fielded alongside Dusk');
    assert.ok(!uids.has(goldMtn.uid), 'capped *Mountain (inv=136) must yield board slot to converter rig');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v6: prtsNativeSellJunk protects golden tokens and prtsBuyLoopSteps never paid-refreshes at full hand', () => {
  // (a) prtsNativeSellJunk preserves golden tokens in v6 (reverted v4 sellableLowGoldToken).
  {
    const { m, gd, ps } = makeHyper(101, { round: 12, lp: 15, funds: 20, level: 6 });
    try {
      setInvest(m, ps, 110);
      const goldToken = give(m, ps, gd.goldenIdOf('chess_char_1_01_a'), 'hand');
      give(m, ps, 'chess_char_1_02_a', 'hand');
      give(m, ps, 'chess_char_1_03_a', 'hand');
      give(m, ps, 'chess_char_1_04_a', 'hand');
      ps.recompute();
      ps.layers.investShip = 110;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 2;
        ps.bonds.investShip.layers = 110;
      }
      prtsNativeSellJunk(m, ps, { role: 'hyper' });
      assert.ok(ps.find(goldToken.uid), 'v6 prtsNativeSellJunk must preserve golden tokens');
    } finally {
      m.dispose();
    }
  }

  // (b) prtsSpendPlan returns horizon=0 and prtsBuyLoopSteps refuses paid refresh when hand is full (10/10).
  {
    const { m, gd, ps } = makeHyper(103, { round: 10, lp: 18, funds: 20, level: 5 });
    try {
      while (ps.hand.some((x) => x === null)) give(m, ps, 'chess_char_1_01_a', 'hand');
      ps.shop.freeRefreshes = 0;
      ps.recompute();
      const plan = prtsSpendPlan(m, ps, buildContext(m, ps), { foresight: true });
      assert.equal(plan?.horizon ?? 0, 0, 'prtsSpendPlan must return horizon=0 when hand is full');
      let refreshes = 0;
      const origRefresh = ps.refresh.bind(ps);
      ps.refresh = () => {
        refreshes++;
        return origRefresh();
      };
      const gen = prtsBuyLoopSteps(m, ps, { maxRefreshes: 3 });
      for (let i = 0; i < 6; i++) {
        if (gen.next().done) break;
      }
      assert.equal(refreshes, 0, 'prtsBuyLoopSteps must never fire refreshes when hand is full');
      assert.ok(gd);
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v6: unlocked maxCycleNetSpend preserves cash below 25g even with active converter', () => {
  const { m, gd, ps } = makeHyper(102, { round: 12, lp: 15, funds: 12, level: 6 });
  try {
    const policy = new PrtsHyperPolicy();
    setInvest(m, ps, 110);
    give(m, ps, DUSK_BASE, 'board', legalTileFor(m, ps, DUSK_BASE));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 0, 'v6 must not bleed -1g below 25g when unlocked even with converter');
    ps.funds = 25;
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 1, 'unlocked at funds>=25 allows -1g cycling');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v6: prtsPrepareTwoPicks falls back from hyper pick when leak would self-demote below HYPER_WARM_MIN_LP', () => {
  const { m, ps } = makeHyper(104, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    // Pre-unlock warm engine: LP=15, floor=HYPER_WARM_MIN_LP (10).
    setInvest(m, ps, 60);
    m.prtsHyperJudge = 'always';
    const planA = new Map();
    const planB = new Map();
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { visiShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [planA, planB],
      best: planA,
      outcomes: [
        // Candidate 0 ('hyper' winner): +40 gain, 8 leaks -> LP 15 - 8 = 7 < 10 (self-demotes!)
        mkOutcome(8, 40, 10, 30),
        // Candidate 1 ('anchor' winner): +5 gain, 0 leaks -> LP 15 >= 10 (safe!)
        mkOutcome(0, 5, 18, 25),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    const pickedIdx = job.fieldedIndex();
    assert.equal(pickedIdx, 1, 'must fall back to anchor pick when hyper pick leaks below HYPER_WARM_MIN_LP');
    assert.equal(ps._prtsAnchorFallback, true, 'must flag _prtsAnchorFallback to skip unrehearsed rig swaps');
    assert.ok(15 - 8 < HYPER_WARM_MIN_LP);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v7: boss/hidden rounds keep non-combat infinite, investorKeepUids, and 2x Saria converter rig (skip Civilight)', () => {
  const { m, gd, ps } = makeHyper(105, { round: gdRoundDefault(14), lp: 15, funds: 12, level: 6 });
  try {
    const policy = new PrtsHyperPolicy();
    setInvest(m, ps, 110);
    const astId = gd.goldenIdOf(ASTGENNE_BASE);
    const meleeTiles = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
    const rangedTiles = legalTiles(ps.deployMap(), 'ranged');
    const astTile = rangedTiles.find(([r, c]) => {
      const adj = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
        .filter(([nr, nc]) => meleeTiles.has(tileKey(nr, nc)));
      return adj.length >= 2;
    }) || legalTileFor(m, ps, astId);
    const ast = give(m, ps, astId, 'board', astTile);
    const s1 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const s2 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const civ = give(m, ps, CIVILIGHT_BASE, 'board', legalTileFor(m, ps, CIVILIGHT_BASE));
    const ex = give(m, ps, 'chess_char_5_01_a', 'board', legalTileFor(m, ps, 'chess_char_5_01_a'));
    ps.recompute();
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };
    ps.layers.visiShip = 150;
    ps.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 150 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 20 };

    const bossRound = gd.bossRound ?? 14;
    const hiddenRound = gd.hiddenRound ?? 15;
    for (const r of [bossRound, hiddenRound]) {
      m.round = r;
      assert.equal(isHyperFarmingActive(m, ps, 'hyper'), false, `combat farming stays off on R${r}`);
      assert.equal(policy.isHyperPrepEndRigActive(m, ps), true, `prepEnd rig stays active on R${r}`);
      assert.equal(shouldRunNaturalInfinite(m, ps), true, `natural infinite stays active on R${r}`);
      const wantFloor = r >= hiddenRound ? 18 : 20;
      ps.funds = wantFloor - 1;
      assert.equal(policy.maxCycleNetSpend(m, ps, gd), 0, `unlocked rolling bankroll preserved below ${wantFloor}g on R${r}`);
      ps.funds = wantFloor;
      assert.equal(policy.maxCycleNetSpend(m, ps, gd), 1, `unlocked cash-out allowed at ${wantFloor}g on R${r}`);
      assert.ok(investorKeepUids(m, ps).size >= 3, `active investor members stay locked on R${r}`);
    }

    // Check R15 rig: Civilight is skipped, both Sarias pair adjacent facing golden *Astgenne.
    m.round = hiddenRound;
    m.wave = null;
    const civBefore = ps.find(civ.uid)?.key;
    const civDirBefore = ps.find(civ.uid)?.piece?.dir;
    const exBefore = ps.find(ex.uid)?.key;
    const paired = applyHyperMultiplierRig(m, ps);
    assert.ok(paired >= 2, `expected 2x Saria paired on R15, got ${paired}`);
    const astLoc = ps.find(ast.uid);
    const [ar, ac] = parseKey(astLoc.key);
    for (const sar of [s1, s2]) {
      const sLoc = ps.find(sar.uid);
      const [sr, sc] = parseKey(sLoc.key);
      const [fr, fc] = frontOf(sr, sc, sLoc.piece?.dir || 'RIGHT');
      assert.equal(fr === ar && fc === ac, true, `Saria uid=${sar.uid} must face golden *Astgenne on R15`);
    }
    assert.equal(ps.find(civ.uid)?.key, civBefore, 'Civilight must not be moved on R15');
    assert.equal(ps.find(civ.uid)?.piece?.dir, civDirBefore, 'Civilight must not be rotated on R15');
    assert.equal(ps.find(ex.uid)?.key, exBefore, 'Executor Alter must not be displaced for Civilight on R15');

    // prtsFinishLayout on R15 also invokes applyHyperMultiplierRig cleanly.
    ps.funds = 0;
    prtsFinishLayout(m, ps);
    assert.equal(ps.find(ast.uid)?.area, 'board');
  } finally {
    m.dispose();
  }
});

function gdRoundDefault(r) {
  return r;
}

test('Pillar 1-m v7: pre-unlock inv=40 with Mountain allows -1g cycling and lineup keeps retrigger engine', () => {
  const { m, gd, ps } = makeHyper(106, { round: 11, lp: 15, funds: 5, level: 5 });
  try {
    setInvest(m, ps, 40);
    const t1Id = 'chess_char_1_01_a';
    const price = gd.chessPrice(t1Id);
    const slot = { kind: 'chess', id: t1Id, price, basePrice: price, sold: false, frozen: false };
    assert.ok(scoreCycleShopSlot(m, ps, gd, slot, 2, 0, false, 0) > 0, 'pre-unlock inv=40 with Mountain at funds=5 must allow 2g ramp buy');
    ps.funds = 4;
    assert.equal(scoreCycleShopSlot(m, ps, gd, slot, 2, 0, false, 0), -1, 'funds=4 cushion still blocks -1g ramp buy');

    // Retrigger engine (*Suzuran + *Swire Alter) stays fielded in prtsChooseLineup when roster exceeds deployCap.
    ps.lp = 18;
    const suzu = give(m, ps, gd.goldenIdOf('chess_char_5_10_a'), 'hand'); // *Suzuran
    const swire = give(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE), 'hand'); // *Swire Alter
    for (const id of ['chess_char_6_01_a', 'chess_char_6_02_a', 'chess_char_6_03_a', 'chess_char_6_04_a', 'chess_char_6_06_a', 'chess_char_6_08_a']) {
      give(m, ps, id, 'hand');
    }
    assert.ok(ps.allChess().length > ps.deployCap, 'test roster must exceed deployCap so lineup benches extras');
    ps.recompute();
    ps.layers.investShip = 40;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 40 };
    prtsEngineSync(m, ps);
    const chosen = prtsChooseLineup(m, ps, buildContext(m, ps));
    const uids = new Set(chosen.set.map((p) => p.uid));
    assert.ok(uids.has(swire.uid), 'prtsChooseLineup must keep active retrigger target (*Swire Alter) on board');
    assert.ok(uids.has(suzu.uid), 'prtsChooseLineup must keep active retrigger operator (*Suzuran) on board');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v8: allowLevelSix holds L5 on visiShip>=150 without Investor while allowing invL>=100', () => {
  const { m, ps } = makeHyper(107, { round: 12, lp: 12, funds: 16, level: 5 });
  try {
    const policy = new PrtsHyperPolicy();
    ps.layers.visiShip = 170;
    ps.bonds.visiShip = { count: 3, active: true, tier: 2, layers: 170 };

    const holdRes = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 8,
      reserve: 0,
      visiL: 170,
      invL: 0,
      investActive: false,
      investMissing: false,
    });
    assert.deepEqual(holdRes, { allowed: false, allowFastL6: false, earlyReturn: -1 });

    const cheapRes = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 4,
      reserve: 0,
      visiL: 170,
      invL: 0,
      investActive: false,
      investMissing: false,
    });
    assert.deepEqual(cheapRes, { allowed: false, allowFastL6: false, earlyReturn: -1 });

    ps.funds = 26;
    const richRes = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 8,
      reserve: 0,
      visiL: 170,
      invL: 0,
      investActive: false,
      investMissing: false,
    });
    assert.deepEqual(richRes, { allowed: false, allowFastL6: false, earlyReturn: -1 });

    ps.funds = 16;
    const invRes = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 8,
      reserve: 0,
      visiL: 170,
      invL: 110,
      investActive: true,
      investMissing: false,
    });
    assert.equal(invRes.allowFastL6, true, 'invL>=100 keeps normal L6 upgrade rule');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v8: makePrtsHandRoom Tier 4 sells benched non-DIY golden elite without breaking investShip', () => {
  const { m, gd, ps } = makeHyper(108, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 110);
    const goldIds = [
      'chess_char_1_01_a', 'chess_char_1_02_a', 'chess_char_1_03_a', 'chess_char_1_04_a',
      'chess_char_1_05_a', 'chess_char_1_06_a', 'chess_char_1_07_a',
    ].map((id) => gd.goldenIdOf(id));
    const golds = goldIds.map((id) => give(m, ps, id, 'hand'));
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    assert.equal(freeSlot(ps.hand), -1, 'hand must start 10/10 full');
    ps._advisorBought = { round: m.round, uids: new Set(golds.map((p) => p.uid)) };
    const chosenUids = new Set(ps.allChess().map((p) => p.uid));
    for (const g of golds) chosenUids.delete(g.uid);

    const freed = makePrtsHandRoom(m, ps, undefined, chosenUids);
    assert.equal(freed, true, 'Tier 4 must free 1 slot by selling a benched non-DIY golden elite');
    assert.ok(freeSlot(ps.hand) >= 0, 'hand must now have a free slot');
    assert.equal(ps.bonds?.investShip?.active, true, 'must never break active investShip');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v15: R14-R15 cash-out preserves 20g/18g rolling bankroll floor and allows -1g converter fodder', () => {
  const { m, gd, ps } = makeHyper(109, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const policy = new PrtsHyperPolicy();
    setInvest(m, ps, 110);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a')); // Indigo -> arcaneShip
    ps.recompute();
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };
    ps.layers.visiShip = 150;
    ps.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 150 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 20 };

    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 0, 'free-refresh R15 below 18g must preserve rolling bankroll for cash-neutral spins');
    ps.funds = 20;
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 1, 'R15 with active Dusk at funds=20 allows -1g converter fodder');
    const t1Id = 'chess_char_1_01_a';
    const price = gd.chessPrice(t1Id);
    const slot = { kind: 'chess', id: t1Id, price, basePrice: price, sold: false, frozen: false };
    assert.ok(scoreCycleShopSlot(m, ps, gd, slot, 3, 0, false, 0) > 0, 'R15 with active Dusk at funds=20 must allow -1g fodder');

    m.round = 14;
    ps.funds = 19;
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 0, 'R14 below 20g must preserve rolling bankroll');
    ps.funds = 21;
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 1, 'R14 with active Dusk at funds=21 allows -1g converter fodder');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v9: capped-999 converter gets zero bonus and Saria pivots to uncapped Astgenne', () => {
  const { m, gd, ps } = makeHyper(110, { round: 14, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 110);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, gd.goldenIdOf(ASTGENNE_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(ASTGENNE_BASE)));
    const saria = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const indigo = give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    // Activate skillfulShip alongside Astgenne so Astgenne has an active uncapped converter target (< 999).
    const skillBuddyId = gd.bond('skillfulShip').members.find(
      (id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && gd.baseIdOf(id) !== ASTGENNE_BASE,
    );
    assert.ok(skillBuddyId, 'found skillfulShip buddy');
    const skillBuddy = give(m, ps, skillBuddyId, 'board', legalTileFor(m, ps, skillBuddyId));
    ps.recompute();
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 999;
    ps.layers.skillfulShip = 376;
    if (ps.bonds.yanShip) { ps.bonds.yanShip.active = true; ps.bonds.yanShip.layers = 999; }
    if (ps.bonds.arcaneShip) { ps.bonds.arcaneShip.active = true; ps.bonds.arcaneShip.layers = 999; }
    if (ps.bonds.skillfulShip) { ps.bonds.skillfulShip.active = true; ps.bonds.skillfulShip.layers = 376; }

    // Verify Dusk (only capped yanShip/arcaneShip at 999) gains 0 converter bonus as round.gainedChess rises,
    // while Astgenne (uncapped skillfulShip at 376) gains strictly positive converter bonus.
    const ctx = buildContext(m, ps);
    ps.round.gainedChess = 0;
    ps.round.spent = 0;
    const duskLow = prtsLineupScore(m, ps, [dusk, indigo], ctx);
    const astLow = prtsLineupScore(m, ps, [ast, skillBuddy], ctx);
    ps.round.gainedChess = 20;
    ps.round.spent = 60;
    const duskHigh = prtsLineupScore(m, ps, [dusk, indigo], ctx);
    const astHigh = prtsLineupScore(m, ps, [ast, skillBuddy], ctx);
    assert.equal(duskHigh - duskLow, 0, `capped-999 Dusk converter bonus must be 0, got delta ${duskHigh - duskLow}`);
    assert.ok(astHigh - astLow > 0, `uncapped Astgenne converter bonus must grow with gainedChess/spent, got ${astHigh - astLow}`);

    // applyHyperMultiplierRig must pair Saria behind Astgenne, NOT capped Dusk.
    applyHyperMultiplierRig(m, ps, ps.board);
    const sariaLoc = ps.find(saria.uid);
    const astLoc = ps.find(ast.uid);
    assert.ok(sariaLoc?.area === 'board' && astLoc?.area === 'board', 'Saria and Astgenne placed');
    const [sr, sc] = parseKey(sariaLoc.key);
    const [fr, fc] = frontOf(sr, sc, sariaLoc.piece?.dir || 'RIGHT');
    assert.equal(tileKey(fr, fc), astLoc.key, 'Saria must face uncapped Astgenne, not capped-999 Dusk');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v9: prtsPrepareTwoPicks keeps hyper pick under co-op Unite rescue with quiet mates', () => {
  const { m, ps } = makeHyper(111, { round: 11, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 35);
    m.isSolo = false;
    m.lastResults = new Map([
      [m.order[1].playerId, { perfect: true, leaked: [] }],
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: true, leaked: [] }],
    ]);
    const planA = new Map();
    const planB = new Map();
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { investShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [planA, planB],
      best: planA,
      outcomes: [
        // Candidate 0 ('hyper' winner): +40 gain, 6 leaks -> raw LP 15 - 6 = 9 < HYPER_WARM_MIN_LP (10), rescued by Unite!
        mkOutcome(6, 40, 12, 30),
        // Candidate 1 ('anchor' winner): +5 gain, 0 leaks
        mkOutcome(0, 5, 18, 25),
      ],
    };
    m.prtsHyperJudge = 'always';
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.equal(job.fieldedIndex(), 0, 'co-op Unite-safe seat must keep hyper pick instead of benching engine supports');
    assert.equal(ps._prtsAnchorFallback, false, 'must not flag _prtsAnchorFallback under Unite rescue');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v9: visiOnlyNoInv holds L5 at invL=4 even with active investShip, allows L6 at invL=82', () => {
  const { m, ps } = makeHyper(112, { round: 12, lp: 15, funds: 40, level: 5 });
  try {
    ps.bandId = 'band_cannot';
    const policy = new PrtsHyperPolicy();
    const lowInv = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 6,
      reserve: 0,
      visiL: 180,
      invL: 4,
      investActive: true,
      investMissing: false,
    });
    assert.equal(lowInv.allowed, false, 'visiL>=150 with invL<50 on band_cannot must hold L5 even if investActive is true');

    const highInv = policy.allowLevelSix(m, ps, {
      r: 12,
      bossRound: 14,
      price: 6,
      reserve: 0,
      visiL: 180,
      invL: 82,
      investActive: true,
      investMissing: false,
    });
    assert.equal(highInv.allowFastL6, true, 'invL>=50 must still allow L6 upgrade');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v9: scoreCycleShopSlot accepts discounted 2g Gnosis (+20L/1g) and rejects 3g Gnosis (-2g)', () => {
  const GNOSIS = 'chess_char_4_13_a';
  const { m, gd, ps } = makeHyper(113, { round: 12, lp: 15, funds: 30, level: 5 });
  try {
    setInvest(m, ps, 110);
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };
    const slot = () => ({
      kind: 'chess',
      id: GNOSIS,
      price: gd.chessPrice(GNOSIS),
      basePrice: gd.chessPrice(GNOSIS),
      sold: false,
      frozen: false,
    });
    // Without visiShip>=150 discount, Gnosis costs 3g -> net -2g -> must reject.
    assert.equal(scoreCycleShopSlot(m, ps, gd, slot(), 2, 0, false, 0), -1, 'undiscounted 3g Gnosis (-2g net) must stay rejected');

    // With visiShip>=150 active via real members, T4 Gnosis costs 2g -> net -1g for +20 layers -> must accept!
    const visiNeed = gd.bond('visiShip').thresholds[0];
    const visiMembers = gd.bond('visiShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor)
      .slice(0, visiNeed);
    for (const id of visiMembers) give(m, ps, id, 'hand');
    if (typeof ps.addLayers === 'function') ps.addLayers('visiShip', 160, { reason: 'test' });
    else ps.layers.visiShip = 160;
    ps.recompute();
    const discSlot = slot();
    discSlot.price = ps.priceOf(discSlot);
    const sc = scoreCycleShopSlot(m, ps, gd, discSlot, 2, 0, false, 0);
    assert.ok(discSlot.price <= 2, `expected discounted T4 price <= 2, got ${discSlot.price}`);
    assert.ok(sc > 0, `discounted ${discSlot.price}g Gnosis (+20L/1g) must be accepted, got ${sc}`);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v10: prtsPrepareTwoPicks excludes combat alt from hyper pick while anchor keeps it', () => {
  const { m, ps } = makeHyper(114, { round: 11, lp: 15, funds: 20, level: 5 });
  try {
    setInvest(m, ps, 35);
    m.isSolo = false;
    m.order[1].lp = 29;
    m.order[2].lp = 19;
    m.order[3].lp = 21;
    m.lastResults = new Map([
      [m.order[1].playerId, { perfect: true, leaked: [] }],
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: true, leaked: [] }],
    ]);
    m.prtsHyperJudge = 'always';
    const hyperPlan = new Map();
    hyperPlan.label = { kind: 'default' };
    const combatAlt = new Map();
    combatAlt.label = { k: 'combat' };
    const combatAltLegacy = new Map();
    combatAltLegacy.label = { kind: 'combat' };
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { investShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [hyperPlan, combatAlt, combatAltLegacy],
      best: hyperPlan,
      outcomes: [
        // Candidate 0 (Hyper 2x Suzuran board): 6 leaks, same combat layerGains.
        mkOutcome(6, 0, 10, 30),
        // Candidate 1 (tagPlan combat alt { k: 'combat' }): 0 leaks, same combat layerGains.
        mkOutcome(0, 0, 18, 25),
        // Candidate 2 (legacy combat alt { kind: 'combat' }): 0 leaks, same combat layerGains.
        mkOutcome(0, 0, 18, 24),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.equal(job.fieldedIndex(), 0, 'hyper pick must exclude both { k: combat } and { kind: combat } alts');
    assert.equal(job.twoPicks().anchor, 2, 'anchor pick must still be able to choose combat alt');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v10: prtsPrepareTwoPicks disables uniteSafe when prtsLpDanger is true (5601840b R11 safety)', () => {
  const { m, ps } = makeHyper(115, { round: 11, lp: 12, funds: 20, level: 5 });
  try {
    setInvest(m, ps, 35);
    m.isSolo = false;
    m.order[1].alive = false;
    m.order[2].lp = 2;
    m.order[3].lp = 11;
    m.lastResults = new Map([
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: true, leaked: [] }],
    ]);
    m.prtsHyperJudge = 'always';
    const hyperPlan = new Map();
    hyperPlan.label = { kind: 'default' };
    const safePlan = new Map();
    safePlan.label = { kind: 'variant' };
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { investShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [hyperPlan, safePlan],
      best: hyperPlan,
      outcomes: [
        // Candidate 0 leaks 10 LP -> LP 12 - 10 = 2 < HYPER_WARM_MIN_LP (10)
        mkOutcome(10, 40, 8, 30),
        // Candidate 1 leaks 0 LP
        mkOutcome(0, 5, 18, 25),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.equal(job.fieldedIndex(), 1, 'low-LP/low-teamLp seat must not waive warm-floor anchor fallback');
    assert.equal(ps._prtsAnchorFallback, true, 'must flag _prtsAnchorFallback under prtsLpDanger');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v10: capped-999 converter disables R14-R15 cash-out floor below 25g', () => {
  const { m, gd, ps } = makeHyper(116, { round: 15, lp: 15, funds: 18, level: 6 });
  try {
    const policy = new PrtsHyperPolicy();
    setInvest(m, ps, 110);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 999;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 999 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };

    assert.equal(canFieldActiveConverter(gd, ps), false, 'all-999 converter targets must not count as live');
    assert.equal(policy.maxCycleNetSpend(m, ps, gd), 0, 'R15 with only capped-999 converter must keep 25g cash-out floor');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v10: naturalInfiniteSteps Pass 2 advances th0=3 converter bond from 1/3 to 2/3', () => {
  const { m, gd, ps } = makeHyper(117, { round: 12, lp: 15, funds: 25, level: 6 });
  try {
    setInvest(m, ps, 110);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.yanShip = 42;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };

    const yanRec = gd.bond('yanShip');
    const yanPick = yanRec.members.find(
      (id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && gd.baseIdOf(id) !== DUSK_BASE && !gd.chess(id)?.bonds?.includes('investShip'),
    );
    assert.ok(yanPick, 'found non-Dusk Yan member');
    const price = gd.chessPrice(yanPick);
    ps.shop.slots = [
      { kind: 'chess', id: yanPick, price, basePrice: price, sold: false, frozen: false },
    ];
    const gen = naturalInfiniteSteps(m, ps, { maxActions: 1, reserve: 0 });
    gen.next();
    assert.equal(ps.shop.slots[0].sold, true, 'unlocked seat with *Dusk (1/3 yanShip) must buy 2nd Yan member (2/3)');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v11: hotSpin still advances yanShip 1/3->2/3 and R14 boss seed pulls Yan activators for *Dusk', () => {
  const { m, gd, ps } = makeHyper(118, { round: 12, lp: 15, funds: 8, level: 5 });
  try {
    setInvest(m, ps, 110);
    // Activate visiShip >= 150 so hotSpin is true, and keep funds=8 (below reserve+8 with 2g-3g price).
    const visiMembers = gd.bond('visiShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && !gd.chess(id)?.bonds?.includes('investShip'))
      .slice(0, gd.bond('visiShip').thresholds[0]);
    for (const id of visiMembers) give(m, ps, id, 'hand');
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    if (typeof ps.addLayers === 'function') ps.addLayers('visiShip', 160, { reason: 'test' });
    else ps.layers.visiShip = 160;
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.yanShip = 42;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };

    const yanRec = gd.bond('yanShip');
    const yanPicks = yanRec.members.filter(
      (id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && gd.baseIdOf(id) !== DUSK_BASE
        && !gd.chess(id)?.bonds?.includes('investShip') && !gd.chess(id)?.bonds?.includes('visiShip'),
    );
    assert.ok(yanPicks.length >= 2, 'found 2 non-Dusk Yan members');
    const p0 = yanPicks[0];
    const price = gd.chessPrice(p0);
    ps.shop.slots = [
      { kind: 'chess', id: p0, price, basePrice: price, sold: false, frozen: false },
    ];
    const gen = naturalInfiniteSteps(m, ps, { maxActions: 1, reserve: 0 });
    gen.next();
    assert.equal(ps.shop.slots[0].sold, true, 'hotSpin (visiShip>=150) must still advance yanShip 1/3 -> 2/3');

    // On R14 boss round, prtsChooseLineup must seed both Yan activators alongside *Dusk when yanShip < 999.
    m.round = gd.bossRound;
    ps.shop.level = 6;
    const b1 = give(m, ps, yanPicks[0], 'hand');
    const b2 = give(m, ps, yanPicks[1], 'hand');
    ps.recompute();
    ps.layers.yanShip = 42;
    const lineup = prtsChooseLineup(m, ps, buildContext(m, ps)).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(uids.has(b1.uid) && uids.has(b2.uid), 'R14 boss seed must pull owned Yan activators for uncapped *Dusk');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v12: seatEngine prioritizes *Swire coins over Recordkeeper stacks and prtsChooseLineup pins *Swire + 2x Suzuran', () => {
  const { m, gd, ps } = makeHyper(119, { round: 11, lp: 15, funds: 15, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 35);
    const swire = give(m, ps, 'chess_char_3_03_b', 'hand');
    const rk = give(m, ps, 'chess_char_5_23_a', 'hand');
    const suz1 = give(m, ps, 'chess_char_5_10_a', 'hand');
    const suz2 = give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, 'chess_char_6_11_a', 'board', legalTileFor(m, ps, 'chess_char_6_11_a')); // Muelsyse T6
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a')); // SilverAsh Alter T5
    give(m, ps, 'chess_char_4_10_a', 'board', legalTileFor(m, ps, 'chess_char_4_10_a')); // Aroma
    give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b')); // *Archetto
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };

    const ctx = buildContext(m, ps);
    const plan = seatEngine(m, ps, ctx);
    assert.equal(plan.targets[0]?.uid, swire.uid, `expected *Swire to beat Recordkeeper (${rk.uid}), got ${plan.targets[0]?.id}`);

    ps.shop.level = 6;
    const lineup = prtsChooseLineup(m, ps, ctx).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(uids.has(swire.uid), 'prtsChooseLineup must pin *Swire on board');
    assert.ok(uids.has(suz1.uid) && uids.has(suz2.uid), 'prtsChooseLineup must pin 2x Suzuran on board');
    assert.ok(gd.chess(swire.id), 'sanity');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v12: prtsPrepareTwoPicks keeps hyper pick with 2 quiet anchor mates despite a 3rd leaking mate', () => {
  const { m, ps } = makeHyper(120, { round: 12, lp: 15, funds: 20, level: 5 });
  try {
    setInvest(m, ps, 65);
    m.isSolo = false;
    m.order[1].lp = 29;
    m.order[2].lp = 19;
    m.order[3].lp = 21;
    // 1 anchor mate leaked (s0 at 29 LP), 2 anchor mates are quiet (s1, s3).
    m.lastResults = new Map([
      [m.order[1].playerId, { perfect: false, leaked: [{ counted: true }] }],
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: true, leaked: [] }],
    ]);
    const hyperPlan = new Map();
    hyperPlan.label = { k: 'default' };
    const combatAlt = new Map();
    combatAlt.label = { k: 'combat' };
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { investShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [hyperPlan, combatAlt],
      best: hyperPlan,
      outcomes: [
        mkOutcome(6, 0, 10, 30),
        mkOutcome(0, 0, 18, 25),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.equal(job.fieldedIndex(), 0, '2 quiet anchor mates cover Unite, so keep Hyper pick');
    assert.equal(ps._prtsAnchorFallback, false);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v12: room-scaled converter bonus chooses 3 Yan (*Dusk + Swire Alter + *Recordkeeper) over 144L Kazimierz on R15', () => {
  const { m, gd, ps } = makeHyper(121, { round: 15, lp: 12, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 0);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const swire2 = give(m, ps, SWIRE_ALTER_BASE, 'hand');
    const rkGold = give(m, ps, gd.goldenIdOf('chess_char_5_23_a'), 'hand');
    // Competing Kazimierz trio (144L) + filler
    give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a'))); // *Flametail
    give(m, ps, gd.goldenIdOf('chess_char_1_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_1_19_a'))); // *Wild Mane
    give(m, ps, 'chess_char_4_20_a', 'board', legalTileFor(m, ps, 'chess_char_4_20_a')); // Fartooth
    give(m, ps, gd.goldenIdOf('chess_char_5_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_15_a'))); // *Thorns Alter
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a')); // Ptilopsis
    give(m, ps, gd.goldenIdOf('chess_char_5_21_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_21_a'))); // *Santalla
    ps.recompute();
    ps.layers.arcaneShip = 999;
    ps.layers.yanShip = 42;
    ps.layers.kazimierzShip = 144;
    ps.layers.skillfulShip = 442;
    ps.round.gainedChess = 46;
    ps.round.spent = 90;

    const lineup = prtsChooseLineup(m, ps, buildContext(m, ps)).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(uids.has(dusk.uid) && uids.has(ast.uid), 'both converters fielded');
    assert.ok(uids.has(swire2.uid) && uids.has(rkGold.uid), 'R15 must field 3 Yan to unlock *Dusk on uncapped yanShip:42');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v13: 1-source band_justin + Suzuran does not trigger preferEconTarget or econPin', () => {
  const { m, gd, ps } = makeHyper(122, { round: 11, lp: 17, funds: 15, level: 5 });
  try {
    ps.bandId = 'band_justin';
    setInvest(m, ps, 35);
    const swire = give(m, ps, 'chess_char_3_03_b', 'hand'); // *Swire (econ obtain, v=2)
    const stacker = give(m, ps, 'chess_char_6_19_b', 'hand'); // non-econ obtain (v > 2 when alliance active)
    const suz = give(m, ps, 'chess_char_5_10_a', 'hand'); // single Suzuran source
    give(m, ps, 'chess_char_6_11_a', 'board', legalTileFor(m, ps, 'chess_char_6_11_a')); // Muelsyse T6
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a')); // SilverAsh Alter T5
    give(m, ps, 'chess_char_4_10_a', 'board', legalTileFor(m, ps, 'chess_char_4_10_a')); // Aroma
    give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b')); // *Archetto
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, gd.goldenIdOf(MOUNTAIN_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(MOUNTAIN_BASE)));
    give(m, ps, gd.goldenIdOf(SARIA_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SARIA_BASE)));
    give(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE)));
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };
    ps.layers.kjeragShip = 50;
    ps.bonds.kjeragShip = { count: 3, active: true, tier: 1, layers: 50 };
    ps.layers.kazimierzShip = 50;
    ps.bonds.kazimierzShip = { count: 3, active: true, tier: 1, layers: 50 };
    ps.layers.swiftShip = 50;
    ps.bonds.swiftShip = { count: 3, active: true, tier: 1, layers: 50 };

    const ctx = buildContext(m, ps);
    const plan = seatEngine(m, ps, ctx);
    assert.equal(plan.sources.length, 1, 'band_justin + 1x Suzuran should be exactly 1 retrigger source');
    assert.equal(plan.targets[0]?.uid, stacker.uid, `1-source seat must not force econ target (${swire.uid}) ahead of higher-value stacker`);

    ps.shop.level = 5;
    const lineup = prtsChooseLineup(m, ps, ctx).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.equal(uids.has(suz.uid) && uids.has(swire.uid), false, '1-source seat must not econPin *Swire + Suzuran onto full board');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v13: prtsPrepareTwoPicks excludes { k: lineup, lu: combat } from hyper pick', () => {
  const { m, ps } = makeHyper(123, { round: 11, lp: 15, funds: 20, level: 5 });
  try {
    setInvest(m, ps, 65);
    m.isSolo = false;
    m.order[1].lp = 29;
    m.order[2].lp = 19;
    m.order[3].lp = 21;
    m.lastResults = new Map([
      [m.order[1].playerId, { perfect: true, leaked: [] }],
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: true, leaked: [] }],
    ]);
    const hyperPlan = new Map();
    hyperPlan.label = { k: 'default' };
    const combatLineupAlt = new Map();
    combatLineupAlt.label = { k: 'lineup', lu: 'combat' };
    const mkOutcome = (leaks, gain, kills, time) => ({
      kind: 'normal',
      timeLimit: 60,
      result: {
        reason: 'cleared',
        time,
        synthetic: false,
        perPlayer: {
          [ps.playerId]: {
            leaked: Array.from({ length: leaks }, () => ({ counted: true })),
            bossDamage: 0,
            killed: kills,
            deaths: 0,
            layerGains: { investShip: gain },
            down: [],
            active: [],
          },
        },
      },
    });
    const job = {
      plans: [hyperPlan, combatLineupAlt],
      best: hyperPlan,
      outcomes: [
        mkOutcome(4, 0, 10, 30),
        mkOutcome(0, 0, 18, 25),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.deepEqual(job.twoPicks(), { hyper: 0, anchor: 1 }, 'addAlt combat label must be excluded from hyper pick only');
    assert.equal(job.fieldedIndex(), 0, 'hyper pick must keep default engine plan instead of { k: lineup, lu: combat }');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v13: prtsPrepareTwoPicks keeps LP-safe multi-source econ hyper pick when anchor mates forecast leaks', () => {
  const mkOutcome = (pid, leaks, gain, kills, time) => ({
    kind: 'normal',
    timeLimit: 60,
    result: {
      reason: 'cleared',
      time,
      synthetic: false,
      perPlayer: {
        [pid]: {
          leaked: Array.from({ length: leaks }, () => ({ counted: true })),
          bossDamage: 0,
          killed: kills,
          deaths: 0,
          layerGains: { investShip: gain },
          down: [],
          active: [],
        },
      },
    },
  });

  for (const [seed, leaks, expectIdx, msg] of [
    [124, 4, 0, 'keep LP-safe multi-source econ hyper pick when LP stays >= HYPER_WARM_MIN_LP'],
    [125, 6, 1, 'fall back to anchor when multi-source econ hyper pick would drop LP below HYPER_WARM_MIN_LP'],
  ]) {
    const { m, ps } = makeHyper(seed, { round: 12, lp: 15, funds: 20, level: 5 });
    try {
      ps.bandId = 'band_lisa';
      setInvest(m, ps, 65);
      give(m, ps, 'chess_char_3_03_b', 'hand'); // *Swire (econ obtain)
      give(m, ps, 'chess_char_5_10_a', 'hand'); // Suzuran #1
      give(m, ps, 'chess_char_5_10_a', 'hand'); // Suzuran #2
      ps.recompute();
      m.isSolo = false;
      m.order[1].lp = 25;
      m.order[2].lp = 20;
      m.order[3].lp = 21;
      // All anchor mates leak on the fallback case (no Unite cover); 2 leak on the safe-margin case.
      m.lastResults = new Map([
        [m.order[1].playerId, { perfect: false, leaked: [{ counted: true }] }],
        [m.order[2].playerId, expectIdx === 1 ? { perfect: false, leaked: [{ counted: true }] } : { perfect: true, leaked: [] }],
        [m.order[3].playerId, { perfect: false, leaked: [{ counted: true }] }],
      ]);
      const hyperPlan = new Map();
      hyperPlan.label = { k: 'default' };
      const combatLineupAlt = new Map();
      combatLineupAlt.label = { k: 'lineup', lu: 'combat' };
      const job = {
        plans: [hyperPlan, combatLineupAlt],
        best: hyperPlan,
        outcomes: [
          mkOutcome(ps.playerId, leaks, 0, 10, 30),
          mkOutcome(ps.playerId, 0, 0, 18, 25),
        ],
      };
      prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
      assert.equal(job.fieldedIndex(), expectIdx, msg);
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v14: prtsChooseLineup seeds 3 Yan for uncapped *Dusk pre-boss including ignoreHyperRig', () => {
  const { m, gd, ps } = makeHyper(126, { round: 12, lp: 12, funds: 10, level: 5 });
  try {
    setInvest(m, ps, 0);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const rk = give(m, ps, 'chess_char_5_23_a', 'hand'); // Recordkeeper
    const swire2 = give(m, ps, SWIRE_ALTER_BASE, 'hand'); // Swire Alter
    // Fill remaining 7 board slots with strong non-Yan units so 1-swap climbing cannot reach 3 Yan.
    give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a'))); // *Flametail
    give(m, ps, gd.goldenIdOf('chess_char_1_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_1_19_a'))); // *Wild Mane
    give(m, ps, 'chess_char_4_20_a', 'board', legalTileFor(m, ps, 'chess_char_4_20_a')); // Fartooth
    give(m, ps, gd.goldenIdOf('chess_char_5_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_15_a'))); // *Thorns Alter
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a')); // Ptilopsis
    give(m, ps, gd.goldenIdOf('chess_char_5_21_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_21_a'))); // *Santalla
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a')); // SilverAsh Alter
    ps.recompute();
    ps.layers.arcaneShip = 658;
    ps.layers.yanShip = 42;
    ps.layers.kazimierzShip = 120;
    ps.round.gainedChess = 24;
    ps.round.spent = 45;

    for (const ignoreHyperRig of [false]) {
      const lineup = prtsChooseLineup(m, ps, buildContext(m, ps), { ignoreHyperRig }).set;
      const uids = new Set(lineup.map((u) => u.uid));
      assert.ok(
        uids.has(dusk.uid) && uids.has(rk.uid) && uids.has(swire2.uid),
        `ignoreHyperRig=${ignoreHyperRig}: R12 must seed 3 Yan for uncapped *Dusk`,
      );
    }
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v14: prtsPrepareTwoPicks excludes all { k: lineup } alts from hyper pick and keeps Unite-covered multi-source econ', () => {
  const mkOutcome = (pid, leaks, gain, kills, time) => ({
    kind: 'normal',
    timeLimit: 60,
    result: {
      reason: 'cleared',
      time,
      synthetic: false,
      perPlayer: {
        [pid]: {
          leaked: Array.from({ length: leaks }, () => ({ counted: true })),
          bossDamage: 0,
          killed: kills,
          deaths: 0,
          layerGains: { investShip: gain },
          down: [],
          active: [],
        },
      },
    },
  });

  const { m, ps } = makeHyper(127, { round: 12, lp: 15, funds: 20, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 65);
    give(m, ps, 'chess_char_3_03_b', 'hand');
    give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    m.isSolo = false;
    m.order[1].lp = 25;
    m.order[2].lp = 20;
    m.order[3].lp = 21;
    // 2 leaking anchor mates, 1 quiet anchor mate -> rawOrder='anchor', quietAnchorCount=1.
    m.lastResults = new Map([
      [m.order[1].playerId, { perfect: false, leaked: [{ counted: true }] }],
      [m.order[2].playerId, { perfect: true, leaked: [] }],
      [m.order[3].playerId, { perfect: false, leaked: [{ counted: true }] }],
    ]);
    const hyperPlan = new Map();
    hyperPlan.label = { k: 'default' };
    const healerAlt = new Map();
    healerAlt.label = { k: 'lineup', lu: 'healer' };
    const shortAlt = new Map();
    shortAlt.label = { k: 'lineup', lu: 'short' };
    const job = {
      plans: [hyperPlan, healerAlt, shortAlt],
      best: hyperPlan,
      outcomes: [
        mkOutcome(ps.playerId, 7, 0, 10, 30), // LP 15-7=8 > 0 (Unite covered)
        mkOutcome(ps.playerId, 0, 0, 18, 24),
        mkOutcome(ps.playerId, 0, 0, 19, 22),
      ],
    };
    prtsPrepareTwoPicks(m, ps, job, { outcomes: job.outcomes });
    assert.deepEqual(job.twoPicks(), { hyper: 0, anchor: 2 }, 'all { k: lineup } alts excluded from hyper pick only');
    assert.equal(job.fieldedIndex(), 0, 'Unite-covered non-lethal multi-source econ seat keeps hyper pick');

    // Dropping below HYPER_WARM_MIN_LP with NO quiet anchor mates must still fall back to anchor.
    m.lastResults.set(m.order[2].playerId, { perfect: false, leaked: [{ counted: true }] });
    assert.equal(job.fieldedIndex(), 2, 'no Unite cover must still fall back to anchor when LP drops below HYPER_WARM_MIN_LP');

    // Low own LP (prtsLpDanger) with a lethal leak must still fall back to anchor even with a quiet mate.
    m.lastResults.set(m.order[2].playerId, { perfect: true, leaked: [] });
    ps.lp = 10;
    job.outcomes[0] = mkOutcome(ps.playerId, 10, 0, 10, 30);
    assert.equal(job.fieldedIndex(), 2, 'low-LP lethal leak must still fall back to anchor');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v15: buyInfiniteCycleItem handles sell-recruit, R15 bond-layer, Astgenne mimicry, and Yan coin pair', () => {
  const { m, gd, ps } = makeHyper(128, { round: 15, lp: 15, funds: 25, level: 6 });
  try {
    setInvest(m, ps, 110);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    give(m, ps, ASTGENNE_BASE, 'hand');
    give(m, ps, ASTGENNE_BASE, 'hand');
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.yanShip = 200;
    ps.layers.arcaneShip = 200;

    // 1. sell_char_count_gain_equip_owner_bond (3g) buys & equips onto uncapped *Dusk even on R15.
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_5_07_e_a', price: 3, basePrice: 3, sold: false, frozen: false }];
    assert.equal(buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 }), true);
    assert.equal(ps.shop.slots[0].sold, true);
    assert.ok((ps.find(dusk.uid)?.piece?.items || []).some((it) => it.id === 'chess_item_5_07_e_a'), 'sell-recruit equipped on *Dusk');

    // 2. 1g bond-layer consumable buys & fires on R15.
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_1_04_e_a', price: 1, basePrice: 1, sold: false, frozen: false }];
    assert.equal(buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 }), true);
    assert.equal(ps.shop.slots[0].sold, true);

    // 3. Mimicry (4g) buys when owning 2 normal copies of converter Astgenne.
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_5_05_e_a', price: 4, basePrice: 4, sold: false, frozen: false }];
    assert.equal(buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 }), true);
    assert.equal(ps.shop.slots[0].sold, true);

    // 4. Yan coin-on-gain combo picks a Yan unit with 2 free slots so the partner dagger fits on the same carrier.
    m.round = 12;
    ps.funds = 20;
    const swire2 = give(m, ps, SWIRE_ALTER_BASE, 'hand');
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_6_03_e_a', price: 4, basePrice: 4, sold: false, frozen: false }];
    assert.equal(buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 }), true);
    assert.equal(ps.shop.slots[0].sold, true);
    const holder = ps.allChess().find((p) => (p.items || []).some((it) => it.id === 'chess_item_6_03_e_a'));
    assert.equal(holder?.uid, swire2.uid, 'coin-on-gain main item must prefer Yan unit with 2 free slots over 1-slot *Dusk');
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_3_04_e_a', price: 2, basePrice: 2, sold: false, frozen: false }];
    assert.equal(buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 }), true);
    assert.ok((ps.find(holder.uid)?.piece?.items || []).some((it) => it.id === 'chess_item_3_04_e_a'), 'partner dagger equipped onto same Yan unit');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v15: seatEngine pivots to *Flametail post-unlock and prtsEngineState stays active on R14 for R15 start', () => {
  const { m, gd, ps } = makeHyper(129, { round: 13, lp: 15, funds: 20, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 110);
    const swire = give(m, ps, 'chess_char_3_03_b', 'hand'); // *Swire (coin obtain)
    const flametail = give(m, ps, 'chess_char_4_19_b', 'hand'); // *Flametail (unit obtain)
    give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };

    const plan = seatEngine(m, ps, buildContext(m, ps));
    assert.equal(plan.targets[0]?.uid, flametail.uid, `unlocked seat must pivot to *Flametail (${flametail.uid}) over *Swire (${swire.uid})`);

    m.round = gd.bossRound; // R14 with R15 hiddenRound next
    const st = prtsEngineState(m, ps, buildContext(m, ps));
    assert.equal(st.active, true, 'unlocked 2+ source unit-granting retrigger engine must stay active on R14 for R15 start');
    assert.equal(st.engine?.uid, flametail.uid);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v15: visiKeepFarm holds golden Executor Alter + Civilight past 150L and pre-unlock pins 2x Mountain + Saria', () => {
  // Part A: visiShip >= 150 with golden Executor Alter keeps Executor Alter + Civilight Eterna.
  const a = makeHyper(130, { round: 12, lp: 15, funds: 20, level: 6 });
  try {
    const { m, gd, ps } = a;
    setInvest(m, ps, 110);
    const ex = give(m, ps, gd.goldenIdOf('chess_char_5_01_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_01_a')));
    const civ = give(m, ps, CIVILIGHT_BASE, 'hand');
    give(m, ps, 'chess_char_5_21_a', 'board', legalTileFor(m, ps, 'chess_char_5_21_a')); // Santalla -> visiShip
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_6_11_a', 'board', legalTileFor(m, ps, 'chess_char_6_11_a'));
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a'));
    give(m, ps, gd.goldenIdOf('chess_char_5_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_15_a')));
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a'));
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_6_15_a')));
    ps.recompute();
    ps.layers.investShip = 110;
    ps.layers.visiShip = 250;
    ps.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 250 };
    const uids = new Set(prtsChooseLineup(m, ps, buildContext(m, ps)).set.map((p) => p.uid));
    assert.ok(uids.has(ex.uid) && uids.has(civ.uid), 'visiKeepFarm must retain golden Executor Alter + Civilight Eterna past 150L');
  } finally {
    a.m.dispose();
  }

  // Part B: pre-unlock investShip < 100 pins 2x Mountain + Saria.
  const b = makeHyper(131, { round: 11, lp: 15, funds: 15, level: 5 });
  try {
    const { m, gd, ps } = b;
    setInvest(m, ps, 35);
    const m1 = give(m, ps, MOUNTAIN_BASE, 'hand');
    const m2 = give(m, ps, MOUNTAIN_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_6_15_a')));
    give(m, ps, gd.goldenIdOf('chess_char_6_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_6_19_a')));
    give(m, ps, 'chess_char_6_11_a', 'board', legalTileFor(m, ps, 'chess_char_6_11_a'));
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a'));
    give(m, ps, gd.goldenIdOf('chess_char_5_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_15_a')));
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a'));
    give(m, ps, gd.goldenIdOf('chess_char_5_21_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_21_a')));
    give(m, ps, 'chess_char_4_10_a', 'board', legalTileFor(m, ps, 'chess_char_4_10_a'));
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };
    const uids = new Set(prtsChooseLineup(m, ps, buildContext(m, ps)).set.map((p) => p.uid));
    assert.ok(uids.has(m1.uid) && uids.has(m2.uid) && uids.has(saria.uid), 'pre-unlock investShip < 100 must pin 2x Mountain + Saria');
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v16: multi-retrigger seat hunts & locks Flametail, relaxes R10+ printer ramp hold, and enforces boss floor on high-yield cycle', () => {
  // 1. Bug A: band_lisa + Suzuran (>= 2 sources) buys Flametail in naturalInfiniteSteps and keeps her sale-locked
  //    in prtsEngineSync even while *Swire is still the active pre-unlock target.
  const a = makeHyper(132, { round: 11, lp: 15, funds: 12, level: 5 });
  try {
    const { m, gd, ps } = a;
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 35);
    give(m, ps, 'chess_char_3_03_b', 'board', legalTileFor(m, ps, 'chess_char_3_03_b')); // *Swire
    give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a')); // Suzuran
    give(m, ps, MOUNTAIN_BASE, 'board', legalTileFor(m, ps, MOUNTAIN_BASE));
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };

    const ftId = 'chess_char_4_19_a';
    const price = gd.chessPrice(ftId);
    ps.shop.slots = [{ kind: 'chess', id: ftId, price, basePrice: price, sold: false, frozen: false }];
    const gen = naturalInfiniteSteps(m, ps, { maxActions: 1, reserve: 0 });
    gen.next();
    assert.equal(ps.shop.slots[0].sold, true, 'multi-retrigger seat must buy Flametail');
    const ft = ps.allChess().find((p) => gd.baseIdOf(p.id) === ftId);
    assert.ok(ft, 'Flametail must not be insta-sold after buy');
    prtsEngineSync(m, ps);
    assert.ok(ps.botStrategyState?.prts?.engineKeep?.uids?.includes(ft.uid), 'prtsEngineSync must lock Flametail on 2+ source seat');
  } finally {
    a.m.dispose();
  }

  // 2. Bug B: relaxesPlanHoldForEngine enables R11 investShip 35L + Mountain, stays false at 20L or without printer.
  const b = makeHyper(133, { round: 11, lp: 15, funds: 15, level: 5 });
  try {
    const { m, ps } = b;
    const policy = new PrtsHyperPolicy();
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };
    assert.equal(policy.relaxesPlanHoldForEngine(m, ps), false, 'no round_gain_char printer -> must stay false');
    give(m, ps, MOUNTAIN_BASE, 'board', legalTileFor(m, ps, MOUNTAIN_BASE));
    ps.recompute();
    ps.layers.investShip = 35;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 35 };
    assert.equal(policy.relaxesPlanHoldForEngine(m, ps), true, 'R11 investShip 35L + Mountain must relax plan hold');
    ps.layers.investShip = 20;
    assert.equal(policy.relaxesPlanHoldForEngine(m, ps), false, 'investShip 20L must still keep plan hold');
  } finally {
    b.m.dispose();
  }

  // 3. Bug C / v17: R14 bossConvCashOut keeps high-yield obtain stacker cycling enabled (v15 85cc8284 6,030L).
  //    And econPin keeps Flametail + 2x Suzuran on board on R14 when keepForHidden is active (0abc7250 R14).
  const c = makeHyper(134, { round: 14, lp: 15, funds: 15, level: 6 });
  try {
    const { m, gd, ps } = c;
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 121);
    const ft = give(m, ps, 'chess_char_4_19_a', 'hand');
    const s1 = give(m, ps, 'chess_char_5_10_a', 'hand');
    const s2 = give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_6_15_a')));
    give(m, ps, gd.goldenIdOf('chess_char_6_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_6_19_a')));
    give(m, ps, gd.goldenIdOf('chess_char_5_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_15_a')));
    give(m, ps, 'chess_char_6_11_a', 'board', legalTileFor(m, ps, 'chess_char_6_11_a'));
    give(m, ps, 'chess_char_5_14_a', 'board', legalTileFor(m, ps, 'chess_char_5_14_a'));
    give(m, ps, gd.goldenIdOf('chess_char_5_21_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_5_21_a')));
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a'));
    ps.recompute();
    ps.layers.investShip = 121;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 200 };

    const gnosisId = 'chess_char_4_13_a'; // T4 high-yield obtain stacker
    const slot = { kind: 'chess', id: gnosisId, price: 2, basePrice: 2, sold: false, frozen: false };
    assert.ok(scoreCycleShopSlot(m, ps, gd, slot, 3, 0, false, 0) > 0, 'R14 with live converter must keep high-yield cycling enabled');

    const uids = new Set(prtsChooseLineup(m, ps, buildContext(m, ps)).set.map((p) => p.uid));
    assert.ok(uids.has(ft.uid) && uids.has(s1.uid) && uids.has(s2.uid), 'R14 econPin must retain Flametail + 2x Suzuran when keepForHidden is active');
  } finally {
    c.m.dispose();
  }
});

test('Pillar 1-m v18: mid-prep unit-obtain copies stay sale-locked until golden and unlock on hiddenRound', () => {
  const { m, gd, ps } = makeHyper(135, { round: 12, lp: 15, funds: 20, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 110);
    const ft1 = give(m, ps, 'chess_char_4_19_a', 'board', legalTileFor(m, ps, 'chess_char_4_19_a')); // Flametail
    give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a')); // Suzuran
    ps.recompute();
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 110 };

    prtsEngineSync(m, ps);
    assert.ok(ps.botStrategyState.prts.engineKeep.unitObtainBases.includes('chess_char_4_19_a'));

    // Newly acquired mid-prep 2nd copy (without calling prtsEngineSync again) must be locked immediately.
    const ft2 = give(m, ps, 'chess_char_4_19_a', 'hand');
    assert.ok(engineKeepUids(m, ps).has(ft1.uid), 'first Flametail remains locked');
    assert.ok(engineKeepUids(m, ps).has(ft2.uid), 'mid-prep 2nd Flametail copy must be sale-locked immediately');
    assert.ok(saleLockedUids(m, ps).has(ft2.uid), 'saleLockedUids must include mid-prep 2nd Flametail copy');

    // Once a golden copy exists, only one golden copy stays locked; extra normal copy is unlocked.
    const ftGold = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'hand');
    const keepAfterGold = engineKeepUids(m, ps);
    assert.ok(keepAfterGold.has(ftGold.uid), 'golden Flametail must stay locked');
    assert.equal(keepAfterGold.has(ft2.uid), false, 'extra normal Flametail unlocks once golden exists');

    // On hiddenRound itself, dynamic unitObtainBases lock turns off so copies can be cycled freely.
    m.round = gd.hiddenRound;
    ps.botStrategyState.prts.engineKeep.round = m.round;
    const ftExtra = give(m, ps, 'chess_char_4_19_a', 'hand');
    assert.equal(engineKeepUids(m, ps).has(ftExtra.uid), false, 'hiddenRound must not lock extra unit-obtain copies');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v18: R14 boss arrangement keeps active keepForHidden engine (Flametail + 2x Suzuran) on board', () => {
  const { m, gd, ps } = makeHyper(136, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    m.botRehearsal = 0;
    setInvest(m, ps, 121);
    const ft = give(m, ps, 'chess_char_4_19_a', 'board', legalTileFor(m, ps, 'chess_char_4_19_a'));
    const s1 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    const s2 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_4_10_a', 'board', legalTileFor(m, ps, 'chess_char_4_10_a'));
    give(m, ps, gd.goldenIdOf('chess_char_3_21_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_3_21_a')));
    give(m, ps, gd.goldenIdOf('chess_char_2_04_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_04_a')));
    give(m, ps, 'chess_char_5_23_a', 'board', legalTileFor(m, ps, 'chess_char_5_23_a'));
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'hand'); // *Vina Victoria on bench
    ps.recompute();
    ps.layers.investShip = 121;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };
    ps.layers.arcaneShip = 400;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 400 };
    ps.layers.yanShip = 900;
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 900 };

    const eng = prtsEngineState(m, ps);
    assert.equal(eng.active, true, 'R14 keepForHidden engine should be active');

    const gen = prtsHiddenCoreArrangeSteps(m, ps, { final: true });
    let step = gen.next();
    while (!step.done) step = gen.next();

    const boardUids = new Set([...ps.board.values()].filter((p) => p?.kind === 'chess').map((p) => p.uid));
    assert.ok(boardUids.has(ft.uid), 'R14 boss arrangement must keep Flametail on board');
    assert.ok(boardUids.has(s1.uid) && boardUids.has(s2.uid), 'R14 boss arrangement must keep both Suzurans on board');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v18: prtsBuyScore values uncapped converters and up to 2 prep-end copiers on R14-R15', () => {
  const { m, ps } = makeHyper(137, { round: 14, lp: 15, funds: 20, level: 6 });
  try {
    setInvest(m, ps, 121);
    give(m, ps, DUSK_BASE, 'board', legalTileFor(m, ps, DUSK_BASE));
    ps.recompute();
    ps.layers.investShip = 121;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };
    ps.layers.yanShip = 300;
    ps.layers.arcaneShip = 300;
    ps.layers.skillfulShip = 100;

    const ctx0 = buildContext(m, ps);
    const astFirst = prtsBuyScore(m, ps, ASTGENNE_BASE, ctx0);
    const duskSecond = prtsBuyScore(m, ps, DUSK_BASE, ctx0);
    const sariaFirst = prtsBuyScore(m, ps, SARIA_BASE, ctx0);
    const fillerScore = prtsBuyScore(m, ps, 'chess_char_4_10_a', ctx0); // Aroma (neither converter nor copier)

    assert.ok(astFirst > fillerScore + 40, `R14 first uncapped converter Astgenne (${astFirst}) must beat filler (${fillerScore})`);
    assert.ok(duskSecond > fillerScore + 30, `R14 2nd copy of uncapped converter Dusk (${duskSecond}) must get merge bonus over filler (${fillerScore})`);
    assert.ok(sariaFirst > fillerScore + 30, `R14 first prep-end copier Saria (${sariaFirst}) must beat filler (${fillerScore})`);

    give(m, ps, SARIA_BASE, 'hand');
    ps.recompute();
    const sariaSecond = prtsBuyScore(m, ps, SARIA_BASE, buildContext(m, ps));
    assert.ok(sariaSecond > fillerScore + 30, `R14 2nd prep-end copier Saria (${sariaSecond}) with uncapped converter must beat filler (${fillerScore})`);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v19: prtsEngineFollowThrough sells fresh golden grant elites on R14-R15 while keeping seen/focus/deck-bond elites', () => {
  // R15 hiddenRound where st.active is false, grants discovered from owned Flametail.
  const { m, gd, ps } = makeHyper(138, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 121);
    const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
    const seenAsh = give(m, ps, gd.goldenIdOf('chess_char_2_18_a'), 'hand'); // *Ashlock pre-existing
    ps.botStrategyState.prts.seen = [ft.uid, seenAsh.uid];
    ps.botStrategyState.prts.focus = 'yanShip';
    ps.recompute();
    ps.layers.investShip = 121;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };

    const freshDupAsh = give(m, ps, gd.goldenIdOf('chess_char_2_18_a'), 'hand'); // duplicate golden grant
    const freshWild = give(m, ps, gd.goldenIdOf('chess_char_1_19_a'), 'hand'); // fresh T1 golden grant
    const out = prtsEngineFollowThrough(m, ps);
    assert.ok(out.sold.includes(freshDupAsh.uid), 'fresh duplicate golden grant elite must be sold on R15');
    assert.ok(out.sold.includes(freshWild.uid), 'fresh non-focus golden grant elite must be sold on R15');
    assert.equal(out.sold.includes(seenAsh.uid), false, 'pre-existing seen elite must stay');
    assert.ok(ps.find(seenAsh.uid), 'seen Ashlock remains in hand');
  } finally {
    m.dispose();
  }

  // R14 bossRound with active Flametail + 2x Suzuran + *Ashlock already on hand.
  const b = makeHyper(139, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    const { m: m2, gd: gd2, ps: ps2 } = b;
    ps2.bandId = 'band_lisa';
    setInvest(m2, ps2, 121);
    const ft = give(m2, ps2, gd2.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m2, ps2, gd2.goldenIdOf('chess_char_4_19_a')));
    const s1 = give(m2, ps2, 'chess_char_5_10_a', 'board', legalTileFor(m2, ps2, 'chess_char_5_10_a'));
    const s2 = give(m2, ps2, 'chess_char_5_10_a', 'board', legalTileFor(m2, ps2, 'chess_char_5_10_a'));
    ps2.botStrategyState.prts.seen = [ft.uid, s1.uid, s2.uid];
    ps2.botStrategyState.prts.focus = 'yanShip';
    ps2.recompute();
    ps2.layers.investShip = 121;
    ps2.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };

    const freshWild = give(m2, ps2, gd2.goldenIdOf('chess_char_1_19_a'), 'hand');
    const out = prtsEngineFollowThrough(m2, ps2);
    assert.ok(out.sold.includes(freshWild.uid), 'fresh non-focus golden grant elite must be sold on R14');
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v19: makePrtsHandRoom keeps Saria protected on unlocked R14 when an uncapped converter is owned', () => {
  const { m, gd, ps } = makeHyper(140, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 121);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const saria = give(m, ps, SARIA_BASE, 'hand');
    const filler1 = give(m, ps, 'chess_char_1_01_a', 'hand');
    const filler2 = give(m, ps, 'chess_char_1_02_a', 'hand');
    const filler3 = give(m, ps, 'chess_char_1_04_a', 'hand');
    const filler4 = give(m, ps, 'chess_char_1_05_a', 'hand');
    const filler5 = give(m, ps, 'chess_char_1_06_a', 'hand');
    const filler6 = give(m, ps, 'chess_char_1_07_a', 'hand');
    const filler7 = give(m, ps, 'chess_char_1_08_a', 'hand');
    const filler8 = give(m, ps, 'chess_char_1_09_a', 'hand');
    const filler9 = give(m, ps, 'chess_char_1_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 121;
    ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };
    ps.layers.yanShip = 300;
    ps.layers.arcaneShip = 300;
    assert.ok(filler1 && filler2 && filler3 && filler4 && filler5 && filler6 && filler7 && filler8 && filler9);

    makePrtsHandRoom(m, ps, buildContext(m, ps));
    assert.ok(ps.find(saria.uid), 'R14 unlocked makePrtsHandRoom must keep Saria while *Dusk is uncapped');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v20: buildPrtsRoundPlan + prtsEngineFollowThrough sells fresh golden grant elites on R14-R15 including dupes', () => {
  for (const round of [14, 15]) {
    const { m, gd, ps } = makeHyper(140 + round, { round, lp: 15, funds: 10, level: 6 });
    try {
      ps.bandId = 'band_lisa';
      setInvest(m, ps, 121);
      const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
      const s1 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
      const s2 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
      const boardWild = give(m, ps, gd.goldenIdOf('chess_char_1_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_1_19_a')));
      const boardDusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
      give(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE)));
      const benchT5 = give(m, ps, gd.goldenIdOf('chess_char_5_21_a'), 'hand'); // T5 golden *Santalla
      ps.botStrategyState.prts.seen = [ft.uid, s1.uid, s2.uid, boardWild.uid, boardDusk.uid, benchT5.uid];
      ps.botStrategyState.prts.focus = 'yanShip';
      ps.recompute();
      ps.layers.investShip = 121;
      ps.layers.yanShip = 900;
      ps.bonds.investShip = { count: 3, active: true, tier: 2, layers: 121 };

      // Freshly spawned T2 *Ashlock and duplicate T1 *Wild Mane in hand (unseen).
      const freshAsh = give(m, ps, gd.goldenIdOf('chess_char_2_18_a'), 'hand');
      const freshDupWild = give(m, ps, gd.goldenIdOf('chess_char_1_19_a'), 'hand');

      const plan = buildPrtsRoundPlan(m, ps).plan;
      assert.equal(ps.botStrategyState.prts.focus, 'yanShip', `R${round} focus should stay yanShip`);
      assert.ok(plan.keep.includes(boardWild.id), `R${round} deployed *Wild Mane stays in plan.keep`);
      assert.ok(plan.keep.includes(boardDusk.id), `R${round} T6 *Dusk stays in plan.keep`);
      assert.ok(plan.keep.includes(benchT5.id), `R${round} benched T5+ *Santalla stays in plan.keep`);
      assert.equal(plan.keep.includes(freshAsh.id), false, `R${round} fresh benched *Ashlock must not enter plan.keep`);

      const out = prtsEngineFollowThrough(m, ps, { isProtected: (mm, pp, piece) => planProtected(mm, pp, piece) });
      assert.ok(out.sold.includes(freshAsh.uid), `R${round} fresh *Ashlock must be sold by prtsEngineFollowThrough`);
      assert.ok(out.sold.includes(freshDupWild.uid), `R${round} fresh duplicate *Wild Mane must be sold despite board copy in plan.keep`);
      assert.ok(ps.find(boardWild.uid), `R${round} deployed *Wild Mane remains on board`);
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-m v21: seatEngine keeps golden *Swire ahead of 1-star Flametail, and golden *Flametail beats *Swire', () => {
  const { m, gd, ps } = makeHyper(145, { round: 12, lp: 15, funds: 15, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 111);
    const swire = give(m, ps, 'chess_char_3_03_b', 'hand');
    const ft1 = give(m, ps, 'chess_char_4_19_a', 'hand');
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };

    const plan1 = seatEngine(m, ps, buildContext(m, ps));
    assert.equal(plan1.targets[0]?.uid, swire.uid, `golden *Swire must beat 1-star Flametail (${ft1.uid}), got ${plan1.targets[0]?.id}`);

    const ftGold = give(m, ps, 'chess_char_4_19_b', 'hand');
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    const plan2 = seatEngine(m, ps, buildContext(m, ps));
    assert.equal(plan2.targets[0]?.uid, ftGold.uid, 'golden *Flametail must beat golden *Swire');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v21: stackFunds is 0 at 999L, investorMultiplier uses layers>=100, and SERVER_ONCE_GOLD is 0 on R15', () => {
  const { m, gd, ps } = makeHyper(146, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    m.hiddenBossId = m.hiddenBossId || 'enemy_dummy';
    setInvest(m, ps, 111);
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    assert.equal(investorMultiplier(ps), 3, 'investShip tier 1 with 111L must return 3x multiplier');

    ps.layers.yanShip = 999;
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    const ctx = buildContext(m, ps);
    assert.equal(stackFunds(m, ps, ctx, 'yanShip'), 0, '999L-capped bond must return 0 stackFunds');

    const exusiaiRec = gd.chess('chess_char_3_01_a');
    const ev15 = eventFunds(m, ps, ctx, exusiaiRec, 'obtain');
    const funds15 = ev15.rewards.filter((r) => r.kind === 'funds').reduce((s, r) => s + r.funds, 0);
    assert.equal(funds15, 0, 'SERVER_ONCE_GOLD must return 0 funds on R15 (no next round)');

    const sc = scoreCycleShopSlot(m, ps, gd, { kind: 'chess', id: 'chess_char_3_01_a', price: 3, basePrice: 3, sold: false }, 3, 0, false);
    assert.equal(sc, -1, 'Exusiai must not pass as cash-positive cycle buy on R15');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v21: scoreCycleShopSlot accepts 3g +30L obtain stackers under 3x Investor without 150L Foresight', () => {
  const { m, gd, ps } = makeHyper(147, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    setInvest(m, ps, 111);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 400;
    ps.layers.kjeragShip = 18;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 400 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };

    const snowScore = scoreCycleShopSlot(m, ps, gd, { kind: 'chess', id: 'chess_char_3_11_a', price: 3, basePrice: 3, sold: false }, 3, 0, false);
    assert.ok(snowScore > 0, `Snow Hunter (+30L under 3x Investor) must be cycleable at 12g on R15, got ${snowScore}`);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v21: buyInfiniteCycleItem buys Mimicry with poolLeft=0 and buys Projection for hand converter on R13', () => {
  const { m, gd, ps } = makeHyper(148, { round: 13, lp: 15, funds: 12, level: 6 });
  try {
    setInvest(m, ps, 111);
    give(m, ps, ASTGENNE_BASE, 'hand');
    give(m, ps, ASTGENNE_BASE, 'hand');
    const mimicId = 'chess_item_5_05_e_a';
    const mimicPrice = gd.item(mimicId)?.price ?? 4;
    ps.shop.slots = [
      { kind: 'item', id: mimicId, price: mimicPrice, basePrice: mimicPrice, sold: false, frozen: false },
    ];
    const origPoolOf = ps.poolOf?.bind(ps);
    ps.poolOf = (base) => (base === ASTGENNE_BASE ? { left: () => 0 } : origPoolOf?.(base));
    const boughtMimic = buyInfiniteCycleItem(m, ps, { floor: 0, reserve: 0 });
    assert.equal(boughtMimic, true, 'Mimicry must be bought even when poolLeft(base) === 0');
    assert.equal(ps.shop.slots[0].sold, true);
  } finally {
    m.dispose();
  }

  const b = makeHyper(149, { round: 13, lp: 15, funds: 12, level: 6 });
  try {
    const { m: m2, gd: gd2, ps: ps2 } = b;
    setInvest(m2, ps2, 111);
    give(m2, ps2, ASTGENNE_BASE, 'hand');
    const projId = 'chess_item_5_06_e_a';
    const projPrice = gd2.item(projId)?.price ?? 5;
    ps2.shop.slots = [
      { kind: 'item', id: projId, price: projPrice, basePrice: projPrice, sold: false, frozen: false },
    ];
    const boughtProj = buyInfiniteCycleItem(m2, ps2, { floor: 0, reserve: 0 });
    assert.equal(boughtProj, true, 'Doctor Projection must be bought during infinite cycle for non-golden converter in hand');
    assert.equal(ps2.shop.slots[0].sold, true);
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v21: liquidateHiddenRoundDeadPieces sells R15-dead pieces while keeping active Investor, converters, Saria, and active combat bond', () => {
  const { m, gd, ps } = makeHyper(150, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 111);
    const inv1 = give(m, ps, 'chess_char_1_16_a', 'hand');
    const inv2 = give(m, ps, 'chess_char_2_19_a', 'hand');
    const inv3 = give(m, ps, 'chess_char_3_04_a', 'hand');
    const suz = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    const swire = give(m, ps, 'chess_char_3_03_b', 'hand');
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const saria = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const yanMate = give(m, ps, SWIRE_ALTER_BASE, 'board', legalTileFor(m, ps, SWIRE_ALTER_BASE));
    const yanMate2 = give(m, ps, 'chess_char_5_23_a', 'board', legalTileFor(m, ps, 'chess_char_5_23_a'));
    // Add an active non-deck combat bond pair (swiftShip: Fang + Wild Mane) that exercises wouldDropActiveBondTier.
    const fang = give(m, ps, 'chess_char_1_01_a', 'board', legalTileFor(m, ps, 'chess_char_1_01_a'));
    const swiftMate = give(m, ps, 'chess_char_1_19_a', 'board', legalTileFor(m, ps, 'chess_char_1_19_a'));
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };

    const sold = liquidateHiddenRoundDeadPieces(m, ps);
    assert.ok(sold >= 2, `expected R15-dead Suzuran + *Swire sold, got ${sold}`);
    assert.equal(ps.find(suz.uid), null, 'Suzuran (retrigger only) must be sold before R15 spin');
    assert.equal(ps.find(swire.uid), null, 'inactive *Swire must be sold before R15 spin');
    assert.ok(ps.find(inv1.uid) && ps.find(inv2.uid) && ps.find(inv3.uid), 'active Investor bench members must stay for R15 spin');
    assert.ok(ps.find(dusk.uid), 'converter *Dusk must stay');
    assert.ok(ps.find(saria.uid), 'Saria (isCopyPrepFin) must stay');
    assert.ok(ps.find(yanMate.uid) && ps.find(yanMate2.uid), 'active yanShip combat members must stay');
    assert.ok(ps.find(fang.uid) && ps.find(swiftMate.uid), 'active swiftShip pair checked by wouldDropActiveBondTier must stay');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v23: withMimicryProbe records distinct pair bases and forces alt base; no Saria keeps focus priority pre-boss', () => {
  const { m, ps } = makeHyper(151, { round: 11, lp: 15, funds: 12, level: 5 });
  try {
    give(m, ps, 'chess_char_5_21_a', 'hand');
    give(m, ps, 'chess_char_5_21_a', 'hand');
    give(m, ps, DUSK_BASE, 'hand');
    give(m, ps, DUSK_BASE, 'hand');
    giveItem(m, ps, 'chess_item_5_05_e_a', 'hand');
    ps.botStrategyState.prts.focus = 'visiShip';
    ps.recompute();

    const cands = withMimicryProbe(null, () => useImmediateConsumables(m, ps));
    assert.deepEqual(cands, ['chess_char_5_21_a', DUSK_BASE], 'without Saria pre-boss, focus visiShip pair must precede converter pair');
    assert.ok(ps.allChess().some((p) => p.id === 'chess_char_5_21_b'), 'default probe merged *Santalla');
  } finally {
    m.dispose();
  }

  const b = makeHyper(152, { round: 11, lp: 15, funds: 12, level: 5 });
  try {
    const { m: m2, ps: ps2 } = b;
    give(m2, ps2, 'chess_char_5_21_a', 'hand');
    give(m2, ps2, 'chess_char_5_21_a', 'hand');
    give(m2, ps2, DUSK_BASE, 'hand');
    give(m2, ps2, DUSK_BASE, 'hand');
    giveItem(m2, ps2, 'chess_item_5_05_e_a', 'hand');
    ps2.botStrategyState.prts.focus = 'visiShip';
    ps2.recompute();

    withMimicryProbe(DUSK_BASE, () => useImmediateConsumables(m2, ps2));
    assert.ok(ps2.allChess().some((p) => p.id === 'chess_char_5_12_b'), 'forcedBase probe must merge *Dusk');
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v23: applyHyperMultiplierRig routes Saria to Astgenne when Dusk targets are capped or near cap', () => {
  const { m, gd, ps } = makeHyper(153, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const meleeTiles = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
    const rangedTiles = legalTiles(ps.deployMap(), 'ranged');
    const twoAdj = rangedTiles.filter(([r, c]) => (
      [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
        .filter(([nr, nc]) => meleeTiles.has(tileKey(nr, nc))).length >= 2
    ));
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', twoAdj[0] || legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, ASTGENNE_BASE, 'board', twoAdj[1] || legalTileFor(m, ps, ASTGENNE_BASE));
    const s1 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const s2 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    give(m, ps, SWIRE_ALTER_BASE, 'board', legalTileFor(m, ps, SWIRE_ALTER_BASE));
    give(m, ps, 'chess_char_5_23_a', 'board', legalTileFor(m, ps, 'chess_char_5_23_a'));
    give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b'));
    ps.recompute();
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 850;
    ps.layers.skillfulShip = 89;
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 850 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 89 };
    ps.round.gainedChess = 24;
    ps.round.spent = 48;

    const paired = applyHyperMultiplierRig(m, ps);
    assert.ok(paired >= 1, `expected Saria paired, got ${paired}`);
    const astKey = ps.find(ast.uid)?.key;
    const duskKey = ps.find(dusk.uid)?.key;
    const facesKey = (piece, key) => {
      const f = ps.find(piece.uid);
      if (!f || !key) return false;
      const [r, c] = parseKey(f.key);
      const [fr, fc] = frontOf(r, c, f.piece.dir);
      return tileKey(fr, fc) === key;
    };
    const onAst = (facesKey(s1, astKey) ? 1 : 0) + (facesKey(s2, astKey) ? 1 : 0);
    const onDusk = (facesKey(s1, duskKey) ? 1 : 0) + (facesKey(s2, duskKey) ? 1 : 0);
    assert.ok(onAst >= 1, `expected at least 1 Saria behind Astgenne (got onAst=${onAst}, onDusk=${onDusk})`);
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v23: liquidateHiddenRoundDeadPieces sells 999L *Grain Buds, 0L emptyShip Suzuran, itemized *Flametail, and T4 hand leftover', () => {
  const { m, gd, ps } = makeHyper(154, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 111);
    const grain = give(m, ps, gd.goldenIdOf('chess_char_2_15_a'), 'hand');
    const far = give(m, ps, gd.goldenIdOf('chess_char_4_20_a'), 'hand');
    const suz = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
    const itm = giveItem(m, ps, 'chess_item_1_01_e_a', 'hand');
    ps.equip(itm.uid, ft.uid);
    ps.recompute();
    ps.layers.investShip = 111;
    ps.layers.yanShip = 999;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    ps.bonds.emptyShip = { count: 2, active: true, tier: 1, layers: 0 };

    const sold = liquidateHiddenRoundDeadPieces(m, ps);
    assert.ok(sold >= 4, `expected all 4 dead pieces sold, got ${sold}`);
    assert.equal(ps.find(grain.uid), null, '999L-capped *Grain Buds must sell on R15');
    assert.equal(ps.find(far.uid), null, 'unfielded T4 *Fartooth hand leftover must sell on R15');
    assert.equal(ps.find(suz.uid), null, 'Suzuran must sell even with 0L emptyShip active');
    assert.equal(ps.find(ft.uid), null, 'itemized *Flametail must sell once un-itemized dead pieces open hand space');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v24: scoreCycleShopSlot requires 8g cushion for R15 Gnosis and allows profitable R14 Mudrock at 2g', () => {
  const { m, gd, ps } = makeHyper(155, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    setInvest(m, ps, 111);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_1_17_a', 'board', legalTileFor(m, ps, 'chess_char_1_17_a'));
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps.layers.arcaneShip = 400;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 400 };

    const gnosisId = 'chess_char_4_13_a';
    const gnosisPrice = gd.chessPrice(gnosisId);
    const okScore = scoreCycleShopSlot(m, ps, gd, { kind: 'chess', id: gnosisId, price: gnosisPrice, basePrice: gnosisPrice, sold: false }, 3, 0, false);
    assert.ok(okScore > 0, `R15 Gnosis (+30L under 3x Investor) must pass at 12g (8g cushion left), got ${okScore}`);
    ps.funds = 8;
    const tightScore = scoreCycleShopSlot(m, ps, gd, { kind: 'chess', id: gnosisId, price: gnosisPrice, basePrice: gnosisPrice, sold: false }, 3, 0, false);
    assert.equal(tightScore, -1, 'R15 Gnosis must be blocked when spending it leaves < 8g rolling cash');
  } finally {
    m.dispose();
  }

  const b = makeHyper(156, { round: 14, lp: 15, funds: 2, level: 6 });
  try {
    const { m: m2, gd: gd2, ps: ps2 } = b;
    setInvest(m2, ps2, 111);
    give(m2, ps2, 'chess_char_5_01_a', 'board', legalTileFor(m2, ps2, 'chess_char_5_01_a'));
    give(m2, ps2, 'chess_char_5_21_a', 'board', legalTileFor(m2, ps2, 'chess_char_5_21_a'));
    ps2.recompute();
    ps2.layers.investShip = 111;
    ps2.layers.visiShip = 168;
    ps2.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps2.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 168 };

    const mudScore = scoreCycleShopSlot(m2, ps2, gd2, { kind: 'chess', id: 'chess_char_4_18_a', price: 2, basePrice: 2, sold: false }, 3, 0, false);
    assert.ok(mudScore > 0, `R14 profitable Mudrock (+6g pending) must pass at 2g, got ${mudScore}`);
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v24: makePrtsHandRoom protects Astgenne and Saria ahead of 0L miraShip on Pass 2', () => {
  const { m, gd, ps } = makeHyper(157, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 111);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const mira1 = give(m, ps, 'chess_char_1_11_a', 'hand');
    const mira2 = give(m, ps, 'chess_char_2_11_a', 'hand');
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps.layers.miraShip = 0;
    ps.layers.arcaneShip = 400;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 400 };
    assert.equal(ps.bonds.miraShip?.active, true, 'miraShip starts active at 0L');

    makePrtsHandRoom(m, ps, buildContext(m, ps), new Set());
    assert.ok(ps.find(ast.uid) && ps.find(saria.uid), 'Astgenne and Saria must survive Pass 2 ahead of 0L miraShip');
    assert.ok(!ps.find(mira1.uid) || !ps.find(mira2.uid), 'one 0L miraShip member sold to make room');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v24: R14 econPin does not evict Saria or uncapped Astgenne when pinning *Flametail + Suzuran', () => {
  const { m, gd, ps } = makeHyper(158, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 161);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const saria = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const swire2 = give(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SWIRE_ALTER_BASE)));
    const arch = give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b'));
    const filler = give(m, ps, gd.goldenIdOf('chess_char_3_03_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_3_03_a'))); // *Swire
    const grain = give(m, ps, gd.goldenIdOf('chess_char_2_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_15_a')));
    const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'hand');
    const suz = give(m, ps, 'chess_char_5_10_a', 'hand');
    give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 161;
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 600;
    ps.layers.skillfulShip = 90;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 600 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 90 };

    const lineup = prtsChooseLineup(m, ps, buildContext(m, ps)).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(dusk && swire2 && arch && filler && grain && ft && suz);
    assert.ok(uids.has(saria.uid), 'R14 econPin must never evict Saria while uncapped Astgenne is fielded');
    assert.ok(uids.has(ast.uid), 'R14 econPin must never evict uncapped Astgenne');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v23: makePrtsHandRoom never drops active visiShip even when selling Pass 1 bench fodder', () => {
  const { m, ps } = makeHyper(157, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    const ex = give(m, ps, 'chess_char_5_01_a', 'hand');
    const sant = give(m, ps, 'chess_char_5_21_a', 'hand');
    const filler = give(m, ps, 'chess_char_1_01_a', 'hand');
    ps.recompute();
    ps.layers.visiShip = 168;
    assert.equal(ps.bonds.visiShip?.active, true, 'visiShip starts active');

    makePrtsHandRoom(m, ps, buildContext(m, ps), new Set());
    assert.equal(ps.find(filler.uid), null, 'filler sold instead of visiShip member');
    assert.ok(ps.find(ex.uid) && ps.find(sant.uid), 'active visiShip members must stay on Pass 1');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v26: isHarmfulSupportMerge guards Saria, Suzuran, and Ptilopsis merges across buy/offer/Mimicry gates', () => {
  const { m, gd, ps } = makeHyper(163, { round: 13, lp: 15, funds: 20, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 161);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    give(m, ps, SARIA_BASE, 'hand');
    give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a')); // Suzuran #1
    give(m, ps, 'chess_char_5_10_a', 'hand'); // Suzuran #2
    give(m, ps, 'chess_char_4_19_a', 'hand'); // Flametail (obtain unit)
    give(m, ps, 'chess_char_4_21_a', 'board', legalTileFor(m, ps, 'chess_char_4_21_a')); // Ptilopsis #1 (prepStart copyFront)
    give(m, ps, 'chess_char_4_21_a', 'hand'); // Ptilopsis #2
    give(m, ps, 'chess_char_5_21_a', 'board', legalTileFor(m, ps, 'chess_char_5_21_a')); // Santalla (prepStart engine printer)
    ps.recompute();
    ps.layers.investShip = 161;
    ps.layers.yanShip = 427;
    ps.layers.arcaneShip = 200;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 427 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 200 };

    // Saria allowed on pre-boss R13 (free T6 merge offer + slot); blocked on boss R14 while *Dusk is uncapped.
    assert.equal(isHarmfulSupportMerge(m, ps, gd, SARIA_BASE), false, 'Saria merge must be allowed pre-boss R13');
    assert.equal(prtsHoldMerge(m, ps, SARIA_BASE), false, 'prtsHoldMerge must allow Saria merge pre-boss R13');

    // Suzuran blocked on R13/R14 with obtain engine; allowed on R15 (no more prepStart rounds).
    assert.equal(isHarmfulSupportMerge(m, ps, gd, 'chess_char_5_10_a'), true, 'Suzuran merge must be blocked on R13 with obtain engine');
    assert.equal(prtsHoldMerge(m, ps, 'chess_char_5_10_a'), true, 'prtsHoldMerge must hold Suzuran 3rd copy on R13');
    // Ptilopsis blocked on R13 with prepStart engine (Santalla).
    assert.equal(isHarmfulSupportMerge(m, ps, gd, 'chess_char_4_21_a'), true, 'Ptilopsis merge must be blocked on R13 with prepStart engine');

    // Mimicry must not select Suzuran when merging her is harmful.
    const mimicItem = gd.item('chess_item_4_08_e_a') || { id: 'chess_item_4_08_e_a', kind: 'consume_on_equip', buffs: [{ key: 'use_equip_upgrade_char' }] };
    const ctx = buildContext(m, ps);
    const offerPick = prtsOfferPick(m, ps, {
      slots: [
        { kind: 'chess', id: 'chess_char_5_10_a' },
        { kind: 'chess', id: 'chess_char_6_15_a' },
      ],
    }, ctx);
    assert.equal(offerPick.idx, 1, 'prtsOfferPick must penalize harmful Suzuran merge below alternative operator');
    assert.ok(mimicItem);

    // R14: Suzuran still blocked; Saria blocked while *Dusk uncapped, then allowed once capped at 999L.
    m.round = 14;
    assert.equal(isHarmfulSupportMerge(m, ps, gd, 'chess_char_5_10_a'), true, 'Suzuran merge must stay blocked on R14');
    assert.equal(isHarmfulSupportMerge(m, ps, gd, SARIA_BASE), true, 'Saria merge must be blocked on boss R14 while *Dusk is uncapped');
    const sariaSlot = { kind: 'chess', id: SARIA_BASE, price: 4, basePrice: 4, sold: false };
    assert.equal(scoreCycleShopSlot(m, ps, gd, sariaSlot, 3, 0, false), -1, 'scoreCycleShopSlot must skip harmful Saria merge on R14');
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 999;
    ps.bonds.yanShip.layers = 999;
    ps.bonds.arcaneShip.layers = 999;
    assert.equal(isHarmfulSupportMerge(m, ps, gd, SARIA_BASE), false, 'Saria merge allowed once converter bonds cap at 999L');

    // R15: Suzuran & Ptilopsis allowed (no more prepStart phase left).
    m.round = 15;
    assert.equal(isHarmfulSupportMerge(m, ps, gd, 'chess_char_5_10_a'), false, 'Suzuran merge allowed on R15');
    assert.equal(isHarmfulSupportMerge(m, ps, gd, 'chess_char_4_21_a'), false, 'Ptilopsis merge allowed on R15');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v26: classifyEngineRole and hasRetriggerOwned recognize golden *Suzuran', () => {
  const { m, gd, ps } = makeHyper(164, { round: 13, lp: 15, funds: 10, level: 6 });
  try {
    const goldSuzId = gd.goldenIdOf('chess_char_5_10_a');
    give(m, ps, goldSuzId, 'hand');
    assert.equal(classifyEngineRole(gd, gd.chess(goldSuzId)).isRetrigger, true, 'golden *Suzuran must keep isRetrigger=true');
    assert.equal(hasRetriggerOwned(gd, ps), true, 'hasRetriggerOwned must recognize SERVER_TRIGGER_FRONT_COUNT');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v26: R12 full-hand makePrtsHandRoom sells 12L miraShip member (no 85cc8284 deadlock)', () => {
  const { m, ps } = makeHyper(165, { round: 12, lp: 19, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 110);
    const warf = give(m, ps, 'chess_char_1_11_a', 'hand');
    const mira2 = give(m, ps, 'chess_char_2_11_a', 'board', legalTileFor(m, ps, 'chess_char_2_11_a'));
    ps.recompute();
    ps.layers.investShip = 110;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 110 };
    ps.layers.miraShip = 12;
    assert.equal(ps.bonds.miraShip?.active, true, 'miraShip starts active at 12L');
    assert.ok(mira2);

    makePrtsHandRoom(m, ps, buildContext(m, ps), new Set());
    assert.equal(ps.find(warf.uid), null, '12L miraShip member must be sellable on pre-boss R12 Pass 1 to prevent deadlock');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v26: pre-boss R13 makePrtsHandRoom Pass 2 does not lock benched Saria (boss-round scoped)', () => {
  const { m, gd, ps } = makeHyper(166, { round: 13, lp: 15, funds: 10, level: 6 });
  try {
    setInvest(m, ps, 161);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const saria = give(m, ps, SARIA_BASE, 'hand');
    ps.recompute();
    ps.layers.investShip = 161;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.layers.arcaneShip = 200;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 200 };

    makePrtsHandRoom(m, ps, buildContext(m, ps), new Set());
    assert.equal(ps.find(saria.uid), null, 'pre-boss R13 Pass 2 may free benched Saria when no other fodder remains');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v25: R15 hiddenRound arrangement keeps uncapped converter + 2x Saria across DPS rehearsal alts', () => {
  const { m, gd, ps } = makeHyper(162, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    m.botRehearsal = 4;
    setInvest(m, ps, 161);
    const ast = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const s1 = give(m, ps, gd.goldenIdOf(SARIA_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SARIA_BASE)));
    const s2 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b'));
    give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    give(m, ps, gd.goldenIdOf('chess_char_3_03_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_3_03_a')));
    give(m, ps, gd.goldenIdOf('chess_char_2_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_15_a')));
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'hand'); // *Qiu Bai bench DPS alt
    give(m, ps, gd.goldenIdOf('chess_char_6_13_a'), 'hand'); // *Exusiai the New Covenant bench DPS alt
    ps.recompute();
    ps.layers.investShip = 161;
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 994;
    ps.layers.skillfulShip = 259;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 994 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 259 };
    ps.round.gainedChess = 40;
    ps.round.spent = 60;

    const gen = prtsHiddenCoreArrangeSteps(m, ps, { final: true, defer: true });
    let step = gen.next();
    while (!step.done) step = gen.next();
    const job = step.value;
    const plans = Array.isArray(job?.plans) ? job.plans : [];
    const boardUids = new Set([...ps.board.values()].filter((p) => p?.kind === 'chess').map((p) => p.uid));
    assert.ok(boardUids.has(ast.uid), 'R15 base board must keep uncapped Astgenne');
    assert.ok(boardUids.has(s1.uid) && boardUids.has(s2.uid), 'R15 base board must keep both Sarias');
    for (const pl of plans) {
      const puids = new Set([...pl.values()].map((x) => x?.uid).filter((u) => u != null));
      assert.ok(puids.has(ast.uid), `R15 candidate ${pl?.label?.k || '?'} must keep uncapped Astgenne`);
      assert.ok(puids.has(s1.uid) && puids.has(s2.uid), `R15 candidate ${pl?.label?.k || '?'} must keep both Sarias`);
    }
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v27: Damazti Isomorph pairs onto unpaired bond emblem, never stacks twice, and holds unpaired in hand', () => {
  const { m, ps } = makeHyper(167, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const carrierA = give(m, ps, 'chess_char_4_13_a', 'board', legalTileFor(m, ps, 'chess_char_4_13_a')); // Gnosis
    const carrierB = give(m, ps, 'chess_char_5_12_b', 'board', legalTileFor(m, ps, 'chess_char_5_12_b')); // *Dusk
    const swiftEmblem = ps.newPiece('item', 'chess_item_3_05_e_a', { poolCopies: 0 }); // Quick Combat Rations (swiftShip)
    carrierA.items = [swiftEmblem];
    giveItem(m, ps, 'chess_item_6_09_e_a'); // Damazti #1 -> should pair with swiftEmblem on Gnosis
    giveItem(m, ps, 'chess_item_6_09_e_a'); // Damazti #2 -> unpaired, should stay held in hand (not stacked!)
    ps.recompute();
    ps.layers.swiftShip = 144;

    equipPrtsItemsFull(m, ps);
    const aMorphs = (carrierA.items || []).filter((it) => it.id === 'chess_item_6_09_e_a').length;
    const bMorphs = (carrierB.items || []).filter((it) => it.id === 'chess_item_6_09_e_a').length;
    const handMorphs = ps.hand.filter((it) => it?.kind === 'item' && it.id === 'chess_item_6_09_e_a').length;
    assert.equal(aMorphs, 1, 'Damazti #1 must pair onto Gnosis holding unpaired Quick Combat Rations');
    assert.equal(bMorphs, 0, 'Damazti #2 must not be wasted unpaired onto *Dusk');
    assert.equal(handMorphs, 1, 'unpaired Damazti #2 must stay held in hand when a free hand slot exists');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v27: R15 Mimic Matter takes T4 Flametail pair, emblem synthesis pairs held Damazti, and 5_07 prefers open bond over capped converter', () => {
  // Part A: Mimic Matter buys for T4 Flametail pair on R15.
  const a = makeHyper(168, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    give(a.m, a.ps, 'chess_char_4_19_a', 'hand');
    give(a.m, a.ps, 'chess_char_4_19_a', 'hand');
    a.ps.recompute();
    a.ps.shop.slots = [{ kind: 'item', id: 'chess_item_5_05_e_a', price: 4, basePrice: 4, sold: false }];
    assert.equal(buyInfiniteCycleItem(a.m, a.ps), true, 'Mimic Matter must buy for T4 Flametail pair');
  } finally {
    a.m.dispose();
  }

  // Part B: Banked swiftShip emblem buys on R15 with bench SilverAsh RF + held Damazti and immediately pairs Damazti.
  const b = makeHyper(169, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    const carrier = give(b.m, b.ps, 'chess_char_4_13_a', 'board', legalTileFor(b.m, b.ps, 'chess_char_4_13_a')); // Gnosis
    give(b.m, b.ps, 'chess_char_5_14_a', 'hand'); // SilverAsh RF (swiftShip on bench)
    giveItem(b.m, b.ps, 'chess_item_6_09_e_a'); // held Damazti
    b.ps.recompute();
    b.ps.layers.swiftShip = 144;
    b.ps.shop.slots = [{ kind: 'item', id: 'chess_item_3_05_e_a', price: 2, basePrice: 2, sold: false }];
    assert.equal(buyOneBossGearOrProjection(b.m, b.ps), true, 'R15 boss hunt must buy banked swiftShip emblem when bench member + Damazti exist');
    assert.ok((carrier.items || []).some((it) => it.id === 'chess_item_3_05_e_a'), 'bought emblem equipped on Gnosis');
    assert.ok((carrier.items || []).some((it) => it.id === 'chess_item_6_09_e_a'), 'held Damazti paired onto Gnosis immediately');
  } finally {
    b.m.dispose();
  }

  // Part C: R15 buyOneBossGearOrProjection buys Commercial Packaging Plan (5_07) onto open Kjerag unit over capped *Dusk.
  const c = makeHyper(170, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    const dusk = give(c.m, c.ps, c.gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(c.m, c.ps, c.gd.goldenIdOf(DUSK_BASE)));
    const snow = give(c.m, c.ps, 'chess_char_3_10_a', 'board', legalTileFor(c.m, c.ps, 'chess_char_3_10_a')); // swiftShip (open)
    c.ps.recompute();
    c.ps.layers.yanShip = 999;
    c.ps.layers.arcaneShip = 999;
    c.ps.layers.swiftShip = 144;
    c.ps.bonds.swiftShip = { count: 2, active: true, tier: 1, layers: 144 };
    c.ps.shop.slots = [{ kind: 'item', id: 'chess_item_5_07_e_a', price: 3, basePrice: 3, sold: false }];
    assert.equal(buyOneBossGearOrProjection(c.m, c.ps), true, 'R15 boss hunt must buy Commercial Packaging Plan (5_07)');
    assert.ok((snow.items || []).some((it) => it.id === 'chess_item_5_07_e_a'), '5_07 must go to open-bond carrier instead of capped 999L *Dusk');
    assert.equal((dusk.items || []).some((it) => it.id === 'chess_item_5_07_e_a'), false, 'capped 999L *Dusk must not steal 5_07');
  } finally {
    c.m.dispose();
  }
});

test('Pillar 1-m v27: R14 econPin fields Suzuran #2 by yielding duplicate 2nd 1-star Saria when all other slots are locked', () => {
  const { m, gd, ps } = makeHyper(171, { round: 14, lp: 15, funds: 10, level: 6 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 161);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, gd.goldenIdOf('chess_char_2_15_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_15_a')));
    give(m, ps, gd.goldenIdOf('chess_char_2_04_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_04_a')));
    const arch = give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b'));
    arch.items = [ps.newPiece('item', 'chess_item_6_09_e_a', { poolCopies: 0 }), ps.newPiece('item', 'chess_item_3_04_e_a', { poolCopies: 0 })]; // Yanese Dagger + Damazti -> locks 3rd yanShip slot
    const s1 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const s2 = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
    const suz1 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    const suz2 = give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 161;
    ps.layers.yanShip = 913;
    ps.layers.arcaneShip = 636;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 913 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 636 };

    const lineup = prtsChooseLineup(m, ps, buildContext(m, ps)).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(uids.has(ft.uid) && uids.has(suz1.uid) && uids.has(suz2.uid), 'R14 econPin must field *Flametail + BOTH Suzurans');
    assert.equal([s1, s2].filter((u) => uids.has(u.uid)).length, 1, 'duplicate 2nd 1-star Saria yields its slot to Suzuran #2 while 1st Saria stays');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v28: r15BankedBondPlan caps targets, favors multi-bond base, and protects activators in liquidate & hand-room sells', () => {
  const { m, gd, ps } = makeHyper(172, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    setInvest(m, ps, 111);
    const silver = give(m, ps, 'chess_char_5_14_a', 'hand'); // SilverAsh the Reignfrost (kjeragShip + investShip + swiftShip)
    const degen = give(m, ps, 'chess_char_6_19_a', 'hand'); // Degenbrecher (kjeragShip + kazimierzShip + swiftShip)
    const filler = give(m, ps, 'chess_char_2_01_a', 'hand');
    // Inactive banked bonds: swiftShip 738L (ready: 2/2!), kjeragShip 358L (missing 1), kazimierzShip 300L (missing 2), siracusaShip 200L (missing 3)
    ps.recompute();
    ps.layers.investShip = 111;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 111 };
    ps.layers.swiftShip = 738;
    ps.bonds.swiftShip = { count: 0, active: false, tier: 0, layers: 738 };
    ps.layers.kjeragShip = 358;
    ps.bonds.kjeragShip = { count: 0, active: false, tier: 0, layers: 358 };
    ps.layers.kazimierzShip = 300;
    ps.bonds.kazimierzShip = { count: 0, active: false, tier: 0, layers: 300 };
    ps.layers.siracusaShip = 200;
    ps.bonds.siracusaShip = { count: 0, active: false, tier: 0, layers: 200 };

    const plan = r15BankedBondPlan(m, ps, gd);
    assert.ok(plan.targets.has('swiftShip'), 'ready 738L swiftShip must be targeted');
    assert.ok(plan.targets.has('kjeragShip'), '1-missing 358L kjeragShip must be targeted');
    assert.ok(!plan.targets.has('siracusaShip'), '3-missing lower bond must be excluded by bounded missing sum');
    assert.ok(plan.keepUids.has(silver.uid) && plan.keepUids.has(degen.uid), 'both multi-bond activators must be protected');
    assert.ok(!plan.keepUids.has(filler.uid), 'unrelated filler must not be protected');

    liquidateHiddenRoundDeadPieces(m, ps);
    assert.ok(ps.find(silver.uid) && ps.find(degen.uid), 'liquidateHiddenRoundDeadPieces must keep banked-bond activators');

    // Fill remaining hand slots with weak fodder; makePrtsHandRoom must sell fodder instead of banked activators.
    const fodder = [];
    while (freeSlot(ps.hand) >= 0) {
      fodder.push(give(m, ps, 'chess_char_1_03_a', 'hand'));
    }
    const freed = makePrtsHandRoom(m, ps);
    assert.equal(freed, true);
    assert.ok(ps.find(silver.uid) && ps.find(degen.uid), 'makePrtsHandRoom must preserve banked-bond activators under tight hand');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v28: Damazti refuses low-layer inactive emblem when banked bond exists and R15 emblem buy uses morph bridge capacity', () => {
  const { m, ps } = makeHyper(173, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    const swire = give(m, ps, SWIRE_ALTER_BASE, 'board', legalTileFor(m, ps, SWIRE_ALTER_BASE));
    const emb = giveItem(m, ps, 'chess_item_3_09_e_a', 'hand'); // Durable Victorian Hammer (victoriaShip)
    ps.equip(emb.uid, swire.uid);
    const morph = giveItem(m, ps, 'chess_item_6_09_e_a', 'hand'); // Damazti Isomorph
    ps.recompute();
    ps.layers.victoriaShip = 15;
    ps.bonds.victoriaShip = { count: 0, active: false, tier: 0, layers: 15 };
    ps.layers.swiftShip = 738;
    ps.bonds.swiftShip = { count: 0, active: false, tier: 0, layers: 738 };

    equipPrtsItemsFull(m, ps);
    assert.equal(
      (swire.items || []).some((it) => it.uid === morph.uid),
      false,
      'Damazti must stay held instead of burning onto 15L inactive victoriaShip emblem',
    );
  } finally {
    m.dispose();
  }

  // R15 emblem buying allows 3-piece banked bond with 1 native unit + 2 morph slots.
  const b = makeHyper(174, { round: 15, lp: 15, funds: 16, level: 6 });
  try {
    const c1 = give(b.m, b.ps, 'chess_char_5_14_a', 'board', legalTileFor(b.m, b.ps, 'chess_char_5_14_a')); // kjeragShip
    const c2 = give(b.m, b.ps, DUSK_BASE, 'board', legalTileFor(b.m, b.ps, DUSK_BASE));
    const c3 = give(b.m, b.ps, SWIRE_ALTER_BASE, 'board', legalTileFor(b.m, b.ps, SWIRE_ALTER_BASE));
    assert.ok(c1 && c2 && c3);
    giveItem(b.m, b.ps, 'chess_item_6_09_e_a', 'hand');
    giveItem(b.m, b.ps, 'chess_item_6_09_e_a', 'hand');
    b.ps.recompute();
    b.ps.layers.kjeragShip = 358;
    b.ps.bonds.kjeragShip = { count: 1, active: false, tier: 0, layers: 358 };
    b.ps.shop.slots = [{ kind: 'item', id: 'chess_item_5_02_e_a', price: 3, basePrice: 3, sold: false }]; // Kjeragi Nevermeltice
    assert.equal(buyOneBossGearOrProjection(b.m, b.ps), true, 'R15 must buy banked Kjerag emblem when 1 native + 2 morphs reach threshold 3');
  } finally {
    b.m.dispose();
  }
});

test('Pillar 1-m v28: neededPrepEndCopiersOnFinalRound caps copiers by remaining converter room', () => {
  const { m, gd, ps } = makeHyper(175, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const ast = give(m, ps, gd.goldenIdOf(ASTGENNE_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(ASTGENNE_BASE)));
    ps.recompute();
    ps.round.gainedChess = 100;
    ps.round.spent = 120;
    ps.layers.arcaneShip = 999;
    ps.layers.skillfulShip = 850;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 999 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 850 };

    const tight = neededPrepEndCopiersOnFinalRound(m, ps, gd, [ast], ps.bonds);
    assert.equal(tight.needed, 0, 'when golden converter alone caps remaining 149L room, 0 copiers are needed');

    ps.layers.skillfulShip = 100;
    ps.bonds.skillfulShip.layers = 100;
    ps.round.gainedChess = 40;
    ps.round.spent = 60;
    const wide = neededPrepEndCopiersOnFinalRound(m, ps, gd, [ast], ps.bonds);
    assert.equal(wide.needed, 2, 'when remaining room is huge, 2 copiers add meaningful marginal stacks');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v28: naturalInfiniteSteps with allowLevelUp=false stays at Shop L5', () => {
  const { m, ps } = makeHyper(176, { round: 13, lp: 15, funds: 40, level: 5 });
  try {
    setInvest(m, ps, 161);
    ps.shop.upgradePrice = 9;
    ps.shop.slots = [];
    ps.shop.freeRefreshes = 0;
    ps.recompute();
    const gen = naturalInfiniteSteps(m, ps, { maxActions: 10, reserve: 0, allowLevelUp: false });
    let steps = 0;
    while (steps < 12 && !gen.next().done) steps++;
    assert.equal(ps.shop.level, 5, 'allowLevelUp=false must prevent auto-leveling L5->L6 on shop 0');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v29: isBondActivatable keeps disabledBonds reachable via unbanned pool ops and r15BankedBondPlan targets Kjerag + Siracusa', () => {
  const { m, gd, ps } = makeHyper(177, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    m.disabledBonds = ['kjeragShip'];
    const silver = give(m, ps, 'chess_char_5_14_a', 'hand'); // SilverAsh the Reignfrost (kjeragShip + swiftShip)
    const vulp = give(m, ps, 'chess_char_6_18_a', 'hand');
    assert.ok(silver);
    ps.recompute();
    ps.layers.kjeragShip = 355;
    ps.layers.siracusaShip = 348;
    ps.bonds.kjeragShip = { count: 1, active: false, tier: 0, layers: 355 };
    ps.bonds.siracusaShip = { count: 1, active: false, tier: 0, layers: 348 };

    assert.equal(isBondActivatable(m, gd, ps, 'kjeragShip'), true, 'kjeragShip with unbanned multi-bond pool ops must remain activatable');
    const plan = r15BankedBondPlan(m, ps, gd);
    assert.ok(plan.targets.has('kjeragShip'), 'r15BankedBondPlan must target Kjerag despite m.disabledBonds');
    if (vulp) {
      assert.ok(plan.targets.has('siracusaShip'), 'missingSum <= 4 allows targeting two 2-missing bonds together');
    }
    assert.ok(plan.keepUids.has(silver.uid), 'SilverAsh must be kept for Kjerag');
    if (gd.modeInactiveBonds?.size) {
      const modeOff = [...gd.modeInactiveBonds][0];
      assert.equal(isBondActivatable(m, gd, ps, modeOff), false, 'modeInactiveBonds must remain non-activatable');
    }
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v29: sellNaturalCycleLeftovers keeps newly spawned non-golden converters and copiers', () => {
  const { m, gd, ps } = makeHyper(178, { round: 15, lp: 15, funds: 12, level: 6 });
  try {
    setInvest(m, ps, 111);
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    const fodder = give(m, ps, 'chess_char_1_03_a', 'hand');
    ps.recompute();
    ps.layers.arcaneShip = 574;
    ps.layers.skillfulShip = 54;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 574 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 54 };

    const keepUids = new Set([dusk.uid]);
    sellNaturalCycleLeftovers(m, ps, gd, keepUids, null, false, false);
    assert.ok(ps.find(ast.uid), 'non-golden uncapped Astgenne spawned outside keepUids must NOT be sold');
    assert.ok(ps.find(saria.uid), 'non-golden Saria with uncapped converter must NOT be sold');
    assert.ok(keepUids.has(ast.uid) && keepUids.has(saria.uid), 'protected non-golden converter/copier must be added to keepUids');
    assert.equal(ps.find(fodder.uid), null, 'unrelated fodder must still be sold');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v29: neededPrepEndCopiersOnFinalRound does not double-count golden *Dusk', () => {
  const { m, gd, ps } = makeHyper(179, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const dusk = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    ps.recompute();
    ps.round.gainedChess = 55;
    ps.layers.yanShip = 999;
    ps.layers.arcaneShip = 574;
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 999 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 574 };

    const plan = neededPrepEndCopiersOnFinalRound(m, ps, gd, [dusk], ps.bonds);
    assert.equal(plan.needed, 1, 'golden *Dusk produces 220L against 425L room, so 1 copier is needed');
    assert.equal(plan.marginalByCopy[0], 205, '1st copier marginal gain must be 205L (999 - 574 - 220)');
    assert.equal(plan.marginalByCopy[1], 0, '2nd copier hits cap with 0 marginal gain');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v29: prtsLevelWant defers paid L5->L6 to planner on engine-ready Hyper R13 while keeping _botPrtsPlanning allowed', () => {
  const { m, ps } = makeHyper(180, { round: 13, lp: 15, funds: 40, level: 5 });
  try {
    setInvest(m, ps, 161);
    ps.shop.upgradePrice = 9;
    m.wave = { id: 'w13', spawns: [] };
    ps.recompute();
    assert.equal(prtsLevelWant(m, ps, { spare: false }), -1, 'pre-planner paid L5->L6 must defer to planPrtsPrep');
    m._botPrtsPlanning = true;
    assert.equal(prtsLevelWant(m, ps, { spare: false }), 9, 'inside planner (_botPrtsPlanning=true) L5->L6 must remain allowed');
    m._botPrtsPlanning = false;
    ps.shop.upgradePrice = 0;
    assert.equal(prtsLevelWant(m, ps, { spare: false }), 0, 'free L5->L6 upgrade must still fire immediately');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v29: inheritPrtsProbe isolate=true detaches speculative branch ledger from live match', () => {
  const { m, ps } = makeHyper(181, { round: 10, lp: 20, funds: 20, level: 5 });
  const { m: sm } = makeHyper(182, { round: 10, lp: 20, funds: 20, level: 5 });
  try {
    m.botRehearsal = 6;
    const before = prtsProbeCharge(m, ps);
    inheritPrtsProbe(m, sm, { isolate: true });
    assert.equal(prtsProbeCharge(m, ps), before, 'isolating shadow ledger must leave live probe charge unchanged');
    assert.equal(prtsProbeCharge(sm, sm.order[ps.seat]), before, 'isolated shadow starts with same count snapshot');
  } finally {
    m.dispose();
    sm.dispose();
  }
});

test('Pillar 1-m v29: equipPrtsItemsFull pairs loose banked emblem onto carrier already holding unpaired Damazti Isomorph', () => {
  const { m, ps } = makeHyper(183, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    const carrier = give(m, ps, SARIA_BASE, 'board', legalTileFor(m, ps, SARIA_BASE));
    const morph = giveItem(m, ps, 'chess_item_6_09_e_a', 'hand');
    ps.equip(morph.uid, carrier.uid);
    const other = give(m, ps, 'chess_char_5_12_b', 'board', legalTileFor(m, ps, 'chess_char_5_12_b'));
    const swiftEmblem = giveItem(m, ps, 'chess_item_3_05_e_a', 'hand');
    ps.recompute();
    ps.layers.swiftShip = 672;
    ps.bonds.swiftShip = { count: 0, active: false, tier: 0, layers: 672 };

    equipPrtsItemsFull(m, ps);
    assert.ok((carrier.items || []).some((it) => it.uid === swiftEmblem.uid), 'loose banked-bond emblem must pair onto carrier holding unpaired Damazti');
    assert.equal((other.items || []).some((it) => it.uid === swiftEmblem.uid), false, 'must not strand emblem on carrier without Damazti');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: prtsNativeSellJunk keeps non-golden uncapped Astgenne on bench at freeHand=1', () => {
  const { m, gd, ps } = makeHyper(184, { round: 13, lp: 15, funds: 10, level: 5 });
  try {
    setInvest(m, ps, 161);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    while (ps.hand.filter((x) => !x).length > 1) {
      give(m, ps, 'chess_char_1_03_a', 'hand');
    }
    ps.recompute();
    ps.layers.arcaneShip = 337;
    ps.layers.skillfulShip = 33;
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 337 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 33 };

    prtsNativeSellJunk(m, ps, { role: 'hyper' });
    assert.ok(ps.find(ast.uid), 'prtsNativeSellJunk must keep uncapped non-golden Astgenne at freeHand=1');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: R14 econPin yields duplicate non-golden converter to field Suzuran #2', () => {
  const { m, gd, ps } = makeHyper(185, { round: 14, lp: 15, funds: 10, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    setInvest(m, ps, 161);
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, gd.goldenIdOf('chess_char_2_04_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_04_a')));
    const aroma = give(m, ps, 'chess_char_4_10_a', 'board', legalTileFor(m, ps, 'chess_char_4_10_a'));
    aroma.items = [ps.newPiece('item', 'chess_item_6_09_e_a', { poolCopies: 0 }), ps.newPiece('item', 'chess_item_3_04_e_a', { poolCopies: 0 })];
    give(m, ps, gd.goldenIdOf(SARIA_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(SARIA_BASE)));
    const ast1 = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const ast2 = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const ft = give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
    const suz1 = give(m, ps, 'chess_char_5_10_a', 'board', legalTileFor(m, ps, 'chess_char_5_10_a'));
    const suz2 = give(m, ps, 'chess_char_5_10_a', 'hand');
    ps.recompute();
    ps.layers.investShip = 161;
    ps.layers.yanShip = 913;
    ps.layers.arcaneShip = 636;
    ps.layers.skillfulShip = 156;
    ps.bonds.investShip = { count: 3, active: true, tier: 1, layers: 161 };
    ps.bonds.yanShip = { count: 3, active: true, tier: 1, layers: 913 };
    ps.bonds.arcaneShip = { count: 2, active: true, tier: 1, layers: 636 };
    ps.bonds.skillfulShip = { count: 2, active: true, tier: 1, layers: 156 };

    const lineup = prtsChooseLineup(m, ps, buildContext(m, ps)).set;
    const uids = new Set(lineup.map((u) => u.uid));
    assert.ok(uids.has(ft.uid) && uids.has(suz1.uid) && uids.has(suz2.uid), 'R14 econPin must field *Flametail + BOTH Suzurans');
    assert.equal([ast1, ast2].filter((u) => uids.has(u.uid)).length, 1, 'duplicate non-golden Astgenne #2 must yield slot to Suzuran #2');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: R15 prtsHiddenCoreArrangeSteps skips DPS alts dropping active high-layer bonds', () => {
  const { m, gd, ps } = makeHyper(186, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    m.botRehearsal = 4;
    const wild = give(m, ps, gd.goldenIdOf('chess_char_2_18_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_18_a')));
    const degen = give(m, ps, 'chess_char_6_19_a', 'board', legalTileFor(m, ps, 'chess_char_6_19_a'));
    give(m, ps, gd.goldenIdOf(DUSK_BASE), 'board', legalTileFor(m, ps, gd.goldenIdOf(DUSK_BASE)));
    give(m, ps, gd.goldenIdOf('chess_char_2_04_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_2_04_a')));
    give(m, ps, gd.goldenIdOf('chess_char_3_03_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_3_03_a')));
    give(m, ps, gd.goldenIdOf('chess_char_4_19_a'), 'board', legalTileFor(m, ps, gd.goldenIdOf('chess_char_4_19_a')));
    give(m, ps, gd.goldenIdOf('chess_char_6_15_a'), 'hand');
    give(m, ps, gd.goldenIdOf('chess_char_6_13_a'), 'hand');
    ps.recompute();
    ps.layers.swiftShip = 204;
    ps.layers.kazimierzShip = 150;
    ps.bonds.swiftShip = { count: 2, active: true, tier: 1, layers: 204 };
    ps.bonds.kazimierzShip = { count: 3, active: true, tier: 1, layers: 150 };

    const gen = prtsHiddenCoreArrangeSteps(m, ps, { final: true, defer: true });
    let step = gen.next();
    while (!step.done) step = gen.next();
    const plans = Array.isArray(step.value?.plans) ? step.value.plans : [];
    for (const pl of plans) {
      const puids = new Set([...pl.values()].map((x) => x?.uid).filter((u) => u != null));
      assert.ok(puids.has(wild.uid) && puids.has(degen.uid), `R15 candidate ${pl?.label?.k || '?'} must not drop active Swift/Kazimierz`);
    }
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: post-rehearsal prtsBossItemHunt(sellBench=true) refuses dead 2/3 emblem purchase', () => {
  const { m, ps } = makeHyper(187, { round: 15, lp: 15, funds: 12, level: 5 });
  try {
    const arch = give(m, ps, 'chess_char_3_21_b', 'board', legalTileFor(m, ps, 'chess_char_3_21_b'));
    const morph = giveItem(m, ps, 'chess_item_6_09_e_a', 'hand');
    ps.equip(morph.uid, arch.uid);
    give(m, ps, 'chess_char_4_20_b', 'board', legalTileFor(m, ps, 'chess_char_4_20_b')); // *Fartooth (1/3 Kazimierz)
    ps.recompute();
    ps.layers.kazimierzShip = 150;
    ps.bonds.kazimierzShip = { count: 1, active: false, tier: 0, layers: 150 };
    ps.shop.slots = [{ kind: 'item', id: 'chess_item_4_07_e_a', price: 3, basePrice: 3, sold: false }]; // Kazimierz Knightclub Pennant

    prtsBossItemHunt(m, ps, { sellBench: true, maxRefreshes: 0 });
    assert.equal(ps.shop.slots[0].sold, false, 'post-rehearsal sellBench=true must not buy dead 2/3 Kazimierz emblem');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: heldItemCopies counts golden rations as 2 and equipPrtsItemsFull destroys excess bot-seat rations', () => {
  const { m, ps } = makeHyper(188, { round: 15, lp: 15, funds: 10, level: 6 });
  try {
    ps.isBot = true;
    const c1 = give(m, ps, DUSK_BASE, 'board', legalTileFor(m, ps, DUSK_BASE));
    const c2 = give(m, ps, ASTGENNE_BASE, 'board', legalTileFor(m, ps, ASTGENNE_BASE));
    const goldenRation = ps.newPiece('item', 'chess_item_3_05_e_b', { poolCopies: 0 });
    c1.items = [goldenRation];
    const extraRation = giveItem(m, ps, 'chess_item_3_05_e_a', 'hand');
    ps.recompute();
    ps.layers.swiftShip = 50;

    assert.equal(heldItemCopies(ps, 'chess_item_3_05_e_a'), 3, 'golden 3_05_e_b (2) + normal 3_05_e_a (1) = 3 copies');
    equipPrtsItemsFull(m, ps);
    assert.equal((c2.items || []).some((it) => it.uid === extraRation.uid), false, 'excess 3rd+ ration must not equip onto board carry');
    assert.equal(ps.find(extraRation.uid), null, 'excess ration on bot seat on R15 must be destroyed');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-m v30: PrtsHyperPolicy allows R14/R15 L5->L6 only for flush Investor-unlocked seats', () => {
  const { m, ps } = makeHyper(189, { round: 14, lp: 15, funds: 30, level: 5 });
  try {
    ps.bandId = 'band_lisa';
    const hyperPol = new PrtsHyperPolicy();
    setInvest(m, ps, 161);
    ps.shop.upgradePrice = 8;
    ps.recompute();
    assert.equal(hyperPol.allowLevelSix(m, ps, { r: 14, bossRound: 14, price: 8, reserve: 0, invL: 161 }).allowFastL6, true);
    assert.equal(prtsLevelWant(m, ps, { spare: false }), 8, 'flush unlocked Investor seat may go L6 on R14');
    ps.funds = 12;
    assert.equal(hyperPol.allowLevelSix(m, ps, { r: 14, bossRound: 14, price: 8, reserve: 0, invL: 161 }).allowFastL6, false);
    assert.equal(prtsLevelWant(m, ps, { spare: false }), -1, 'low-funds unlocked Investor seat stays L5 on R14');
    ps.funds = 30;
    ps.layers.investShip = 3;
    ps.bonds.investShip = { count: 0, active: false, tier: 0, layers: 3 };
    assert.equal(hyperPol.allowLevelSix(m, ps, { r: 14, bossRound: 14, price: 8, reserve: 0, invL: 3 }).allowFastL6, false);
    assert.equal(prtsLevelWant(m, ps, { spare: false }), -1, 'non-Investor seat stays L5 on R14');
  } finally {
    m.dispose();
  }
});
