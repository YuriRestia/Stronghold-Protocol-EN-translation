// Pillar 1-k Hyper infinite fixes:
// (1) Swire coin-grant cashback in scoreCycleShopSlot under 1x/2x/3x Investor,
// (2) R12-R13 broke-jump L6 tightening vs unlocked engine L6 allowance,
// (3) unlocked-engine no-demotion at LP >= 6 (HYPER_UNLOCKED_MIN_LP),
// (4) applyHyperMultiplierRig: Ptilopsis skips Suzuran and faces Archetto,
//     two Sarias both face Dusk when Mountain is capped at inv=110,
//     Civilight skips inactive-bond targets, and rig runs at LP=10 when unlocked.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  effectivePrtsRole,
  hasUnlockedEngine,
  HYPER_MIN_LP,
  HYPER_UNLOCKED_MIN_LP,
  isHyperFarmingActive,
} from '../../server/match/botPrtsRoles.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { applyHyperMultiplierRig } from '../../server/match/botPrtsPlacement.js';
import { enforceEngineLayout } from '../../server/match/botPrtsRetrigger.js';
import { isBlockerRec, hitsFlyRec } from '../../server/match/botPrtsEconomy.js';
import { frontOf } from '../../server/sim/dir.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { give, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function makeCoopHyper(seed = 101, { lp = 24, round = 12, funds = 20, level = 5 } = {}) {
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
  // Clear starting pieces and bond bans for deterministic assertions.
  for (const p of ps.allChess()) {
    const loc = ps.find(p.uid);
    if (loc?.area === 'board') ps.board.delete(loc.key);
    else if (loc?.area === 'hand') ps.hand[loc.idx] = null;
    else if (loc?.area === 'temp') ps.temp[loc.idx] = null;
  }
  ps.bonds = {};
  ps.layers = {};
  m.disabledBonds = new Set();
  ps.recompute();
  // Low teammate LP so prtsLpDanger(m, ps) triggers for un-unlocked seats in co-op.
  m.order[1].lp = 10;
  m.order[2].lp = 10;
  m.order[3].lp = 10;
  ps.botStrategyState = {
    prts: {
      role: 'hyper',
      designatedRole: 'hyper',
      focus: 'yanShip',
    },
  };
  return { h, m, gd, ps };
}

function activateInvest(m, ps, layers = 0) {
  give(m, ps, 'chess_char_1_16_a', 'hand'); // Tin Man
  give(m, ps, 'chess_char_2_19_a', 'hand'); // Kafka
  give(m, ps, 'chess_char_5_17_a', 'hand'); // Mountain
  ps.recompute();
  if (ps.layers) ps.layers.investShip = layers;
  if (ps.bonds?.investShip) {
    ps.bonds.investShip.active = true;
    ps.bonds.investShip.tier = layers >= 100 ? 2 : 1;
    ps.bonds.investShip.layers = layers;
  }
}

function activateVisi(ps, layers = 0) {
  if (ps.layers) ps.layers.visiShip = layers;
  ps.bonds.visiShip = {
    ...(ps.bonds.visiShip || {}),
    count: Math.max(ps.bonds.visiShip?.count || 0, 2),
    active: true,
    tier: 1,
    layers,
  };
}

function frontTargetUid(ps, uid) {
  const loc = ps.find(uid);
  if (!loc || loc.area !== 'board') return null;
  const [r, c] = parseKey(loc.key);
  const [fr, fc] = frontOf(r, c, loc.piece?.dir || 'RIGHT');
  return ps.board.get(`${fr},${fc}`)?.uid ?? null;
}

test('Pillar 1-k: Swire coin-grant reward counts in scoreCycleShopSlot cashBack under 1x/2x/3x Investor', () => {
  const swireId = 'chess_char_3_03_a';
  const swireSlot = { kind: 'chess', id: swireId, sold: false, price: 3, basePrice: 3 };

  // 1x (no Investor): buy 3g, coin 1g + sell 1g = 2g < 3g -> rejected under profitOnly.
  {
    const { m, gd, ps } = makeCoopHyper(11, { lp: 24, round: 10, funds: 10, level: 4 });
    try {
      const sc = scoreCycleShopSlot(m, ps, gd, swireSlot, 1, 0, true, 0);
      assert.equal(sc, -1, 'Swire is not profitable without Investor');
    } finally {
      m.dispose();
    }
  }

  // 2x Investor: buy 3g, 2 coins (2g) + sell (1g) = 3g === 3g -> withinCashBack passes!
  {
    const { m, gd, ps } = makeCoopHyper(12, { lp: 24, round: 10, funds: 10, level: 4 });
    try {
      activateInvest(m, ps, 30);
      const sc = scoreCycleShopSlot(m, ps, gd, swireSlot, 2, 0, false, 0);
      assert.ok(sc > 0, `expected Swire to pass cash-neutral cashback under 2x Investor, got ${sc}`);
    } finally {
      m.dispose();
    }
  }

  // 3x Investor (inv >= 100): buy 3g, 3 coins (3g) + sell (1g) = 4g > 3g -> profitOnly passes too!
  {
    const { m, gd, ps } = makeCoopHyper(13, { lp: 24, round: 10, funds: 10, level: 4 });
    try {
      activateInvest(m, ps, 110);
      const sc = scoreCycleShopSlot(m, ps, gd, swireSlot, 3, 0, true, 0);
      assert.ok(sc > 0, `expected Swire to be strictly cash-positive under 3x Investor, got ${sc}`);
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-k: allowLevelSix blocks R12 broke-jump to L6 and allows unlocked engine at LP=10', () => {
  const policy = new PrtsHyperPolicy();

  // R12, active Investor at 0L, LP=20, funds=14, upgradePrice=8 -> refused.
  {
    const { m, ps } = makeCoopHyper(21, { lp: 20, round: 12, funds: 14, level: 5 });
    try {
      activateInvest(m, ps, 0);
      const res = policy.allowLevelSix(m, ps, {
        r: 12,
        bossRound: 14,
        price: 8,
        reserve: 0,
        ownedN: 8,
        visiL: 0,
        invL: 0,
        investActive: true,
        investMissing: false,
      });
      assert.equal(res.allowFastL6, false, 'R12 0L active Investor with 6g spare must not jump to L6');
    } finally {
      m.dispose();
    }
  }

  // R12, unlocked Investor (110L), LP=10, funds=14, upgradePrice=8 -> allowed (price + 6 + reserve).
  {
    const { m, ps } = makeCoopHyper(22, { lp: 10, round: 12, funds: 14, level: 5 });
    try {
      activateInvest(m, ps, 110);
      const res = policy.allowLevelSix(m, ps, {
        r: 12,
        bossRound: 14,
        price: 8,
        reserve: 0,
        ownedN: 8,
        visiL: 0,
        invL: 110,
        investActive: true,
        investMissing: false,
      });
      assert.equal(res.allowFastL6, true, 'R12 unlocked Investor at LP=10 with +6g spare should jump to L6');
    } finally {
      m.dispose();
    }
  }

  // R12, warm visi=80 (not unlocked): allowed at LP=20, refused at LP=10.
  {
    const { m, ps } = makeCoopHyper(23, { lp: 20, round: 12, funds: 14, level: 5 });
    try {
      activateVisi(ps, 80);
      const res = policy.allowLevelSix(m, ps, {
        r: 12,
        bossRound: 14,
        price: 8,
        reserve: 0,
        ownedN: 6,
        visiL: 80,
        invL: 0,
        investActive: false,
        investMissing: true,
      });
      assert.equal(res.allowFastL6, true, 'warm visi=80 still matches warmEngine at LP>=14 with +6g');
      ps.lp = 10;
      const lowLp = policy.allowLevelSix(m, ps, {
        r: 12,
        bossRound: 14,
        price: 8,
        reserve: 0,
        ownedN: 6,
        visiL: 80,
        invL: 0,
        investActive: false,
        investMissing: true,
      });
      assert.equal(lowLp.allowFastL6, false, 'un-unlocked visi=80 at LP=10 must not jump to L6');
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-k: unlocked engine prevents LP demotion down to HYPER_UNLOCKED_MIN_LP (1)', () => {
  const policy = new PrtsHyperPolicy();
  assert.equal(HYPER_UNLOCKED_MIN_LP, 1);
  assert.equal(HYPER_MIN_LP, 14);

  // Un-unlocked at LP=10 -> demotes to anchor.
  {
    const { m, ps } = makeCoopHyper(31, { lp: 10, round: 12, funds: 20 });
    try {
      activateInvest(m, ps, 30);
      assert.equal(hasUnlockedEngine(m, ps), false);
      assert.equal(effectivePrtsRole(m, ps, { rawRole: 'hyper' }), 'anchor');
      assert.equal(isHyperFarmingActive(m, ps, 'hyper'), false);
      assert.equal(policy.multiplierRigConfig(m, ps).minLp, HYPER_MIN_LP);
    } finally {
      m.dispose();
    }
  }

  // Unlocked (inv >= 100) at LP=2 -> stays hyper across role & policy checks (ride or die).
  {
    const { m, ps } = makeCoopHyper(32, { lp: 2, round: 12, funds: 20 });
    try {
      activateInvest(m, ps, 110);
      assert.equal(hasUnlockedEngine(m, ps), true);
      assert.equal(effectivePrtsRole(m, ps, { rawRole: 'hyper' }), 'hyper');
      assert.equal(isHyperFarmingActive(m, ps, 'hyper'), true);
      assert.equal(policy.isHyperFarmingActive(m, ps), true);
      assert.equal(policy.multiplierRigConfig(m, ps).minLp, HYPER_UNLOCKED_MIN_LP);
      assert.equal(policy.keepsEngineThroughTeamLpDip(m, ps), true);
      assert.equal(policy.locksActiveRoundGainPrintersOnBoard(m, ps), true);
      assert.equal(policy.relaxesPlanHoldForEngine(m, ps), true);
    } finally {
      m.dispose();
    }
  }

  // Unlocked (visi >= 150) at LP=1 -> stays hyper.
  {
    const { m, ps } = makeCoopHyper(33, { lp: 1, round: 11, funds: 20 });
    try {
      activateVisi(ps, 176);
      assert.equal(hasUnlockedEngine(m, ps), true);
      assert.equal(effectivePrtsRole(m, ps, { rawRole: 'hyper' }), 'hyper');
      assert.equal(policy.keepsEngineThroughTeamLpDip(m, ps), true);
    } finally {
      m.dispose();
    }
  }

  // Unlocked at LP=0 (eliminated) -> demotes to anchor (below floor of 1).
  {
    const { m, ps } = makeCoopHyper(34, { lp: 0, round: 12, funds: 20 });
    try {
      activateInvest(m, ps, 110);
      assert.equal(hasUnlockedEngine(m, ps), true);
      assert.equal(effectivePrtsRole(m, ps, { rawRole: 'hyper' }), 'anchor');
      assert.equal(isHyperFarmingActive(m, ps, 'hyper'), false);
      assert.equal(policy.isHyperFarmingActive(m, ps), false);
      assert.equal(policy.keepsEngineThroughTeamLpDip(m, ps), false);
    } finally {
      m.dispose();
    }
  }

  // Anchor seat always remains anchor even with unlocked engine.
  {
    const { m, ps } = makeCoopHyper(35, { lp: 24, round: 12, funds: 20 });
    try {
      activateInvest(m, ps, 110);
      assert.equal(effectivePrtsRole(m, ps, { rawRole: 'anchor' }), 'anchor');
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-k: applyHyperMultiplierRig runs at LP=10 unlocked, Ptilopsis skips Suzuran for Archetto, and two Sarias share Dusk when Mountain capped', () => {
  const { m, gd, ps } = makeCoopHyper(41, { lp: 10, round: 12, funds: 20, level: 6 });
  try {
    activateInvest(m, ps, 110);
    // Pick a ranged tile for Dusk that has >= 2 legal adjacent melee tiles for two Sarias.
    const meleeSet = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
    const rangedTiles = legalTiles(ps.deployMap(), 'ranged');
    const duskTile = rangedTiles.find(([r, c]) => {
      const adjMelee = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
        .filter(([ar, ac]) => meleeSet.has(tileKey(ar, ac)));
      return adjMelee.length >= 2;
    });
    assert.ok(duskTile, 'map must have a ranged tile with >= 2 adjacent melee tiles');

    // Reserve Dusk's two adjacent melee tiles so Mountain / other units don't block them.
    const duskAdjMelee = [
      [duskTile[0] - 1, duskTile[1]],
      [duskTile[0] + 1, duskTile[1]],
      [duskTile[0], duskTile[1] - 1],
      [duskTile[0], duskTile[1] + 1],
    ].filter(([ar, ac]) => meleeSet.has(tileKey(ar, ac)));
    const used = new Set([tileKey(duskTile[0], duskTile[1])]);
    const reserved = new Set(duskAdjMelee.slice(0, 2).map(([r, c]) => tileKey(r, c)));
    const placeFree = (id) => {
      const cls = placeClass(ps, gd.chess(id));
      const tiles = legalTiles(ps.deployMap(), cls)
        .filter(([r, c]) => !used.has(tileKey(r, c)) && !reserved.has(tileKey(r, c)));
      assert.ok(tiles.length > 0, `no free legal tile for ${id} (${cls})`);
      const [r, c] = tiles[0];
      used.add(tileKey(r, c));
      return give(m, ps, id, 'board', [r, c]);
    };

    const dusk = give(m, ps, 'chess_char_5_12_a', 'board', duskTile);
    const mountain = placeFree('chess_char_5_17_a');
    const saria1 = placeFree('chess_char_5_11_a');
    const saria2 = placeFree('chess_char_5_11_a');
    const ptilopsis = placeFree('chess_char_4_21_a');
    const suzuran = placeFree('chess_char_5_10_a');
    const archetto = placeFree('chess_char_3_21_a');
    const civilight = placeFree('chess_char_4_25_a');
    civilight.dir = 'DOWN';
    const bagpipe = placeFree('chess_char_4_07_a');
    // Real BOARD [2] bond activator: Indigo (arcaneShip) + Dusk (arcaneShip) -> arcaneShip active;
    // Ptilopsis (skillfulShip) + Archetto (skillfulShip) -> skillfulShip already active!
    placeFree('chess_char_1_17_a'); // Indigo (arcaneShip, preciShip)

    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }
    assert.equal(ps.bonds.arcaneShip?.active, true, 'arcaneShip must be genuinely active');
    assert.equal(ps.bonds.skillfulShip?.active, true, 'skillfulShip must be genuinely active');

    const paired = applyHyperMultiplierRig(m, ps);
    assert.ok(paired >= 3, `expected at least 3 rig pairs at LP=10 unlocked, got ${paired}`);
    assert.ok(mountain && suzuran && bagpipe && civilight);

    assert.equal(frontTargetUid(ps, saria1.uid), dusk.uid, 'Saria 1 should face active converter Dusk over capped Mountain');
    assert.equal(frontTargetUid(ps, saria2.uid), dusk.uid, 'Saria 2 should also face active converter Dusk from another side');
    assert.equal(frontTargetUid(ps, ptilopsis.uid), archetto.uid, 'Ptilopsis should skip Suzuran and face Archetto');
    assert.notEqual(frontTargetUid(ps, ptilopsis.uid), suzuran.uid, 'Ptilopsis must never face Suzuran');
    assert.notEqual(frontTargetUid(ps, civilight.uid), bagpipe.uid, 'Civilight must not fall back to inactive-bond Bagpipe');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-k: pairSupporterBehindTarget uses 2-step relocate for melee occupant on sole ranged-legal corner tile', () => {
  const { m, gd, ps } = makeCoopHyper(42, { lp: 20, round: 10, funds: 20, level: 6 });
  m.order[1].lp = 24;
  m.order[2].lp = 24;
  m.order[3].lp = 24;
  try {
    const meleeSet = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
    const rangedSet = new Set(legalTiles(ps.deployMap(), 'ranged').map(([r, c]) => tileKey(r, c)));
    // Find a melee tile whose ONLY ranged-legal orthogonal neighbor is ALSO melee-legal (hybrid corner).
    const corner = legalTiles(ps.deployMap(), 'melee').find(([r, c]) => {
      const adj = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
        .filter(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
      return adj.length === 1 && meleeSet.has(tileKey(adj[0][0], adj[0][1]));
    });
    assert.ok(corner, 'map must have a melee tile with a single hybrid adjacent tile');
    const [cr, cc] = corner;
    const hybrid = [[cr - 1, cc], [cr + 1, cc], [cr, cc - 1], [cr, cc + 1]]
      .find(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
    const pureRanged = legalTiles(ps.deployMap(), 'ranged').find(([r, c]) => (
      !meleeSet.has(tileKey(r, c)) && tileKey(r, c) !== tileKey(hybrid[0], hybrid[1])
    ));
    assert.ok(pureRanged, 'map must have a pure ranged-only tile');

    const excu2 = give(m, ps, 'chess_char_5_01_a', 'board', corner);
    const bagpipe = give(m, ps, 'chess_char_4_07_a', 'board', hybrid);
    const cetsyr = give(m, ps, 'chess_char_4_25_a', 'board', pureRanged);
    // Activate visiShip genuinely so Executor Alter is an active in-battle engine stacker.
    give(m, ps, 'chess_char_5_21_a', 'hand'); // Santalla (visiShip)
    give(m, ps, 'chess_char_1_11_a', 'hand'); // Steward / Skgoat (visiShip)
    ps.recompute();
    ps.layers.visiShip = 30;
    if (ps.bonds.visiShip) {
      ps.bonds.visiShip.active = true;
      ps.bonds.visiShip.layers = 30;
    }
    assert.equal(ps.bonds.visiShip?.active, true, 'visiShip must be active');
    assert.equal(placeClass(ps, gd.chess(cetsyr.id)), 'ranged');
    assert.equal(placeClass(ps, gd.chess(bagpipe.id)), 'melee');

    const paired = applyHyperMultiplierRig(m, ps);
    assert.equal(paired, 1, 'Civilight should relocate Bagpipe and pair behind Executor Alter');
    assert.equal(frontTargetUid(ps, cetsyr.uid), excu2.uid, 'Civilight must face Executor Alter');
    assert.ok(ps.find(bagpipe.uid)?.area === 'board', 'Bagpipe must remain on the board');
    assert.notEqual(ps.find(bagpipe.uid)?.key, tileKey(hybrid[0], hybrid[1]), 'Bagpipe moved off hybrid tile');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-k: enforceEngineLayout 2-step relocates melee blocker and falls back duplicate Suzuran to 2nd SERVER_GAIN target', () => {
  // (a) Ranged Suzuran slides melee blocker off single hybrid tile adjacent to Flametail.
  {
    const { m, ps } = makeCoopHyper(42, { lp: 20, round: 10, funds: 20, level: 6 });
    m.order[1].lp = 24;
    m.order[2].lp = 24;
    m.order[3].lp = 24;
    try {
      const meleeSet = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
      const rangedSet = new Set(legalTiles(ps.deployMap(), 'ranged').map(([r, c]) => tileKey(r, c)));
      const corner = legalTiles(ps.deployMap(), 'melee').find(([r, c]) => {
        const adj = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
          .filter(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
        return adj.length === 1 && meleeSet.has(tileKey(adj[0][0], adj[0][1]));
      });
      assert.ok(corner);
      const [cr, cc] = corner;
      const hybrid = [[cr - 1, cc], [cr + 1, cc], [cr, cc - 1], [cr, cc + 1]]
        .find(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
      const pureRanged = legalTiles(ps.deployMap(), 'ranged').find(([r, c]) => (
        !meleeSet.has(tileKey(r, c)) && tileKey(r, c) !== tileKey(hybrid[0], hybrid[1])
      ));
      assert.ok(pureRanged);
      const flamtl = give(m, ps, 'chess_char_4_19_a', 'board', corner);
      const blocker = give(m, ps, 'chess_char_4_07_a', 'board', hybrid);
      const lisa = give(m, ps, 'chess_char_5_10_a', 'board', pureRanged);
      ps.recompute();

      const res = enforceEngineLayout(m, ps, { isBlockerRec, hitsFlyRec, flyTotal: 0 });
      assert.ok(res.moved >= 1, 'enforceEngineLayout should relocate blocker for Suzuran');
      assert.equal(frontTargetUid(ps, lisa.uid), flamtl.uid, 'Suzuran must face Flametail after 2-step relocate');
      assert.equal(ps.find(blocker.uid)?.area, 'board', 'relocated blocker stays on board');
    } finally {
      m.dispose();
    }
  }

  // (b) When 1st Suzuran fills primary target's sole ranged-legal neighbor, 2nd Suzuran falls back to 2nd SERVER_GAIN target.
  {
    const { m, ps } = makeCoopHyper(44, { lp: 20, round: 11, funds: 20, level: 6 });
    m.order[1].lp = 24;
    m.order[2].lp = 24;
    m.order[3].lp = 24;
    try {
      const meleeSet = new Set(legalTiles(ps.deployMap(), 'melee').map(([r, c]) => tileKey(r, c)));
      const rangedSet = new Set(legalTiles(ps.deployMap(), 'ranged').map(([r, c]) => tileKey(r, c)));
      const corner = legalTiles(ps.deployMap(), 'melee').find(([r, c]) => {
        const adj = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
          .filter(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
        return adj.length === 1;
      });
      assert.ok(corner);
      const [cr, cc] = corner;
      const onlyAdj = [[cr - 1, cc], [cr + 1, cc], [cr, cc - 1], [cr, cc + 1]]
        .find(([ar, ac]) => rangedSet.has(tileKey(ar, ac)));
      const farRanged = legalTiles(ps.deployMap(), 'ranged').filter(([r, c]) => (
        tileKey(r, c) !== tileKey(onlyAdj[0], onlyAdj[1])
        && Math.abs(r - cr) + Math.abs(c - cc) >= 2
      ));
      const secondGainTile = legalTiles(ps.deployMap(), 'melee').find(([r, c]) => (
        tileKey(r, c) !== tileKey(cr, cc)
        && tileKey(r, c) !== tileKey(onlyAdj[0], onlyAdj[1])
        && !meleeSet.has(tileKey(r + 10, c))
        && [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].some(([ar, ac]) => (
          rangedSet.has(tileKey(ar, ac)) && tileKey(ar, ac) !== tileKey(onlyAdj[0], onlyAdj[1])
        ))
      ));
      assert.ok(secondGainTile && farRanged.length >= 1);

      const primary = give(m, ps, 'chess_char_4_19_a', 'board', corner); // Flametail (SERVER_GAIN)
      const secondary = give(m, ps, 'chess_char_3_03_a', 'board', secondGainTile); // Swire (SERVER_GAIN)
      const lisa1 = give(m, ps, 'chess_char_5_10_a', 'board', onlyAdj);
      const lisa2 = give(m, ps, 'chess_char_5_10_a', 'board', farRanged[farRanged.length - 1]);
      ps.recompute();

      enforceEngineLayout(m, ps, { isBlockerRec, hitsFlyRec, flyTotal: 0 });
      assert.equal(frontTargetUid(ps, lisa1.uid), primary.uid, '1st Suzuran stays facing primary target');
      assert.equal(frontTargetUid(ps, lisa2.uid), secondary.uid, '2nd Suzuran should fall back to secondary SERVER_GAIN target');
    } finally {
      m.dispose();
    }
  }
});
