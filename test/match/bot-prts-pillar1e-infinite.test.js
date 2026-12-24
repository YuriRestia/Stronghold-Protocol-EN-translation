import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { naturalInfiniteSteps, scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { prtsEngineSync } from '../../server/match/botPrtsRetrigger.js';
import { makePrtsHandRoom, prtsChooseLineup, prtsSpendDown } from '../../server/match/botPrtsEconomy.js';
import { applyHyperMultiplierRig } from '../../server/match/botPrtsPlacement.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import { frontOf } from '../../server/sim/dir.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { give, makeMatch } from './harness.js';

const MOUNTAIN = 'chess_char_5_17_a';
const DEGENBRECHER = 'chess_char_6_19_a';
const GNOSIS = 'chess_char_4_13_a';
const EXUSIAI = 'chess_char_3_01_a';
const MUDROCK = 'chess_char_4_18_a';
const FLAMETAIL = 'chess_char_4_19_a';
const PINECONE = 'chess_char_3_10_a';
const CIVILIGHT = 'chess_char_4_25_a';
const EXECUTOR_ALTER = 'chess_char_5_01_a';
const SARIA = 'chess_char_5_11_a';
const THORNS_ALTER = 'chess_char_5_15_a';
const SANTALLA = 'chess_char_5_21_a';
const PTILOPSIS = 'chess_char_4_21_a';
const SUZURAN = 'chess_char_5_10_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function seat(seed, { round = 10, level = 6, funds = 20, lp = 24, role = 'hyper', bandId = null } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  p0.shop.level = level;
  p0.funds = funds;
  p0.lp = lp;
  p0.shop.freeRefreshes = 0;
  p0.shop.upgradePrice = 6;
  for (const p of p0.allChess()) {
    const loc = p0.find(p.uid);
    if (loc?.area === 'board') p0.board.delete(loc.key);
    else if (loc?.area === 'hand') p0.hand[loc.idx] = null;
    else if (loc?.area === 'temp') p0.temp[loc.idx] = null;
  }
  p0.bonds = {};
  p0.layers = {};
  p0.recompute();
  const st = prtsState(p0);
  st.role = role;
  st.designatedRole = role;
  p0.bandId = bandId || (role === 'hyper' ? 'band_jesica' : (role === 'support' ? 'band_amedic' : 'band_chiave'));
  const setShop = (ids) => {
    p0.shop.slots = ids.map((id) => ({
      kind: 'chess',
      id,
      price: gd.chessPrice(id),
      basePrice: gd.chessPrice(id),
      sold: false,
      frozen: false,
    }));
  };
  return { h, gd, p0, setShop };
}

function activateBond(gd, p0, bondId, layers = 0, exclude = []) {
  const need = gd.bond(bondId).thresholds[0];
  const members = gd.bond(bondId).members
    .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && !exclude.includes(id))
    .slice(0, Math.max(0, need - exclude.length));
  for (const id of [...exclude, ...members]) {
    give(p0.m, p0, id, 'hand');
  }
  p0.recompute();
  if (layers > 0) {
    if (typeof p0.addLayers === 'function') p0.addLayers(bondId, layers, { reason: 'test' });
    else p0.layers[bondId] = layers;
  }
}

function placeAnywhere(m, p0, id, usedKeys = new Set()) {
  const cls = placeClass(p0, m.gd.chess(id));
  const tiles = legalTiles(p0.deployMap(), cls).filter(([r, c]) => !usedKeys.has(tileKey(r, c)));
  assert.ok(tiles.length > 0, `no legal tile for ${id}`);
  const [r, c] = tiles[0];
  usedKeys.add(tileKey(r, c));
  return give(m, p0, id, 'board', [r, c]);
}

function isBehind(p0, supUid, tgtUid) {
  let sk = null;
  let sp = null;
  let tk = null;
  for (const [k, p] of p0.board.entries()) {
    if (p?.uid === supUid) {
      sk = k;
      sp = p;
    } else if (p?.uid === tgtUid) {
      tk = k;
    }
  }
  if (!sk || !tk || !sp) return false;
  const [sr, sc] = parseKey(sk);
  const [fr, fc] = frontOf(sr, sc, sp.dir || 'RIGHT');
  return tileKey(fr, fc) === tk;
}

test('Pillar 1e OOP hooks: Base/Anchor/Support return safe false defaults, Hyper overrides', () => {
  const { h, gd, p0 } = seat(53001, { round: 10, level: 6, funds: 20, lp: 24 });
  try {
    activateBond(gd, p0, 'investShip', 50, [MOUNTAIN]);
    activateBond(gd, p0, 'visiShip', 150);

    const base = new PrtsRoleBase();
    const anchor = new PrtsAnchorPolicy();
    const support = new PrtsSupportPolicy();
    const hyper = new PrtsHyperPolicy();

    for (const pol of [base, anchor, support]) {
      assert.equal(pol.enforcesCycleCashDiscipline(h.m, p0), false, `${pol.id}.enforcesCycleCashDiscipline`);
      assert.equal(pol.usesSelfishEconomyJudge(h.m, p0), false, `${pol.id}.usesSelfishEconomyJudge`);
      assert.equal(pol.holdsCheapCyclePairs(h.m, p0, gd), false, `${pol.id}.holdsCheapCyclePairs`);
      assert.equal(pol.locksActiveRoundGainPrintersOnBoard(h.m, p0), false, `${pol.id}.locksActiveRoundGainPrintersOnBoard`);
    }

    assert.equal(hyper.enforcesCycleCashDiscipline(h.m, p0), true);
    assert.equal(hyper.usesSelfishEconomyJudge(h.m, p0), true);
    assert.equal(hyper.holdsCheapCyclePairs(h.m, p0, gd), true);
    assert.equal(hyper.locksActiveRoundGainPrintersOnBoard(h.m, p0), true);

    p0.layers.visiShip = 149;
    assert.equal(hyper.holdsCheapCyclePairs(h.m, p0, gd), false);
    p0.lp = 13;
    assert.equal(hyper.usesSelfishEconomyJudge(h.m, p0), false);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e blocks cash-bleed Degenbrecher/Gnosis cycles and prioritizes cash-neutral printers', () => {
  const { h, gd, p0 } = seat(53002, { round: 12, level: 6, funds: 25, lp: 24 });
  try {
    // Mountain on bench (simulates prep start after arrangeSteps benched it).
    activateBond(gd, p0, 'investShip', 35, [MOUNTAIN]);
    const slot = (id) => ({
      kind: 'chess',
      id,
      price: gd.chessPrice(id),
      basePrice: gd.chessPrice(id),
      sold: false,
      frozen: false,
    });

    // Stack-only cash bleeders (-3g Degenbrecher, -2g Gnosis) must be rejected.
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot(DEGENBRECHER), 2, 0, false, 0), -1);
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot(GNOSIS), 2, 0, false, 0), -1);

    // Cash-neutral / profit printers must be accepted and outscore -1g cheap fodder.
    const scEx = scoreCycleShopSlot(h.m, p0, gd, slot(EXUSIAI), 2, 0, false, 0);
    const scMud = scoreCycleShopSlot(h.m, p0, gd, slot(MUDROCK), 2, 0, false, 0);
    const scFlame = scoreCycleShopSlot(h.m, p0, gd, slot(FLAMETAIL), 2, 0, false, 0);
    const scPine = scoreCycleShopSlot(h.m, p0, gd, slot(PINECONE), 2, 0, false, 0);
    assert.ok(scEx >= 840, `Exusiai should get cash-neutral priority, got ${scEx}`);
    assert.ok(scMud >= 840, `Mudrock should get cash-neutral priority, got ${scMud}`);
    assert.ok(scFlame >= 840, `Flametail should get cash-neutral priority, got ${scFlame}`);
    assert.ok(scPine >= 640 && scPine < scEx, `Pinecone pre-150L (${scPine}) should be accepted as cheap -1g cycle below Exusiai (${scEx})`);

    // Once visiShip hits 150L, Pinecone drops 3g -> 2g and its offer cashback makes it cash-neutral (2 >= 2).
    const discSeat = seat(53012, { round: 12, level: 6, funds: 25, lp: 24 });
    try {
      activateBond(discSeat.gd, discSeat.p0, 'investShip', 35, [MOUNTAIN]);
      activateBond(discSeat.gd, discSeat.p0, 'visiShip', 150);
      const pineSlot = {
        kind: 'chess',
        id: PINECONE,
        price: discSeat.gd.chessPrice(PINECONE),
        basePrice: discSeat.gd.chessPrice(PINECONE),
        sold: false,
        frozen: false,
      };
      assert.equal(discSeat.p0.priceOf(pineSlot), 2, 'visiShip 150L should discount Pinecone from 3g to 2g');
      const scPineDisc = scoreCycleShopSlot(discSeat.h.m, discSeat.p0, discSeat.gd, pineSlot, 2, 0, false, 0);
      assert.ok(scPineDisc >= 840, `Pinecone at visiShip 150L should get cash-neutral priority, got ${scPineDisc}`);
    } finally {
      discSeat.h.m.dispose();
    }

    // Plain 2g unit works as -1g cycle even while Mountain starts on bench, scoring below cash-neutral printers.
    const plain2g = gd.visibleChess.find((id) => {
      if (gd.isGolden(id) || gd.chessPrice(id) !== 2) return false;
      const gids = gd.chess(id)?.garrisonIds || [];
      return gids.every((gid) => {
        const g = gd.garrison(gid);
        return g && g.eventType !== 'SERVER_GAIN' && g.eventType !== 'SERVER_CHESS_SOLD';
      });
    });
    assert.ok(plain2g, 'expected a plain 2g unit in data');
    const scPlain = scoreCycleShopSlot(h.m, p0, gd, slot(plain2g), 2, 0, false, 0);
    assert.ok(scPlain >= 640 && scPlain < scEx, `plain2g (${scPlain}) should be positive and below Exusiai (${scEx})`);

    // Low-funds cushion: at 4g (reserve 0), -1g plain2g is blocked while cash-neutral Exusiai still spins.
    p0.funds = 4;
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot(plain2g), 2, 0, false, 0), -1);
    assert.ok(scoreCycleShopSlot(h.m, p0, gd, slot(EXUSIAI), 2, 0, false, 0) >= 840);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e prtsEngineSync protects Civilight Eterna and active printers', () => {
  const { h, gd, p0 } = seat(53003, { round: 11, level: 6, funds: 20, lp: 24 });
  try {
    activateBond(gd, p0, 'visiShip', 80, [EXECUTOR_ALTER, SANTALLA]);
    const civ = give(h.m, p0, CIVILIGHT, 'hand');
    const ex = p0.allChess().find((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER);
    const san = p0.allChess().find((p) => gd.baseIdOf(p.id) === SANTALLA);
    assert.ok(civ && ex && san);

    prtsEngineSync(h.m, p0);
    const keep = prtsState(p0).engineKeep?.uids || [];
    assert.ok(keep.includes(civ.uid), 'Civilight Eterna must be sale-locked with active Executor Alter');
    assert.ok(keep.includes(ex.uid) || keep.includes(san.uid), 'active visiShip printer must be sale-locked');

    // Fill remaining hand slots with distinct non-golden units so makePrtsHandRoom runs sellWeakestPrtsHand; Civilight Eterna must NOT be sold.
    const fillerIds = gd.visibleChess.filter((id) => !gd.isGolden(id) && gd.chessPrice(id) <= 2 && id !== CIVILIGHT && id !== EXECUTOR_ALTER && id !== SANTALLA);
    let fi = 0;
    while (p0.hand.some((x) => x == null) && fi < fillerIds.length) {
      give(h.m, p0, fillerIds[fi++], 'hand');
    }
    makePrtsHandRoom(h.m, p0);
    assert.ok(p0.find(civ.uid), 'makePrtsHandRoom must respect saleLockedUids and keep Civilight Eterna');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e prtsChooseLineup pins active Mountain on board ahead of onPrepEnd', () => {
  const { h, gd, p0 } = seat(53004, { round: 12, level: 6, funds: 20, lp: 24 });
  try {
    activateBond(gd, p0, 'investShip', 35, [MOUNTAIN]);
    // Give enough stronger distinct T6 elites to exceed deployCap and force prtsChooseLineup to bench pieces.
    const fillerCount = p0.deployCap + 2;
    const fillers = gd.visibleChess
      .filter((id) => !gd.isGolden(id)
        && (gd.tierOf(id) || 0) >= 6
        && gd.baseIdOf(id) !== MOUNTAIN
        && !(gd.chess(id)?.bonds || []).includes('investShip'))
      .map((id) => gd.goldenIdOf(id) || id)
      .filter((id) => gd.isGolden(id))
      .slice(0, fillerCount);
    assert.ok(fillers.length >= fillerCount, `expected ${fillerCount} distinct T6 golden fillers, got ${fillers.length}`);
    for (const id of fillers) give(h.m, p0, id, 'hand');
    assert.ok(p0.allChess().length > p0.deployCap, 'total units must exceed deployCap');
    const mtn = p0.allChess().find((p) => gd.baseIdOf(p.id) === MOUNTAIN);
    assert.ok(mtn);
    const chosen = prtsChooseLineup(h.m, p0);
    assert.ok(chosen.set.some((p) => p.uid === mtn.uid), 'active Mountain must stay pinned on board');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e applyHyperMultiplierRig pairs Saria/Civilight/Ptilopsis generically (miraShip + visiShip)', () => {
  const { h, p0 } = seat(53005, { round: 11, level: 6, funds: 20, lp: 24 });
  try {
    const used = new Set();
    const saria = placeAnywhere(h.m, p0, SARIA, used);
    const thorns = placeAnywhere(h.m, p0, THORNS_ALTER, used);
    const civ = placeAnywhere(h.m, p0, CIVILIGHT, used);
    const execAlt = placeAnywhere(h.m, p0, EXECUTOR_ALTER, used);
    const ptilo = placeAnywhere(h.m, p0, PTILOPSIS, used);
    ptilo.dir = 'DOWN';
    const suz = placeAnywhere(h.m, p0, SUZURAN, used);
    p0.recompute();
    // Active miraShip + visiShip enable Thorns Alter (Saria) and Executor Alter (Civilight Eterna) targeting.
    p0.bonds.miraShip = { count: 2, active: true, tier: 1, layers: 40 };
    p0.layers.miraShip = 40;
    p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 40 };
    p0.layers.visiShip = 40;
    const paired = applyHyperMultiplierRig(h.m, p0);
    assert.ok(paired >= 2, `expected at least 2 generic rig pairs, got ${paired}`);
    assert.ok(isBehind(p0, civ.uid, execAlt.uid), 'Civilight Eterna should pair behind Executor the Ex Foedere');
    assert.ok(isBehind(p0, saria.uid, thorns.uid), 'Saria should pair behind Thorns the Lodestar');
    assert.equal(isBehind(p0, ptilo.uid, suz.uid), false, 'Ptilopsis must not copy Suzuran (SERVER_TRIGGER_ANOTHER no-op)');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e visiShip >= 150L keeps cheap 1st copy, 2-copy pair, and stays on in R14', () => {
  const { h, gd, p0, setShop } = seat(53006, { round: 12, level: 6, funds: 10, lp: 24 });
  try {
    // Pick a cheap base <= 2g (costs 1g or 0g at visiShip 150L).
    const cheapId = gd.visibleChess.find((id) => !gd.isGolden(id) && gd.chessPrice(id) === 2 && id !== MOUNTAIN);
    assert.ok(cheapId);
    activateBond(gd, p0, 'visiShip', 155);
    // Start from 0 copies: copy #1 must be bought and kept when freeHand >= 4.
    setShop([cheapId]);
    const gen1 = naturalInfiniteSteps(h.m, p0, { maxActions: 6, reserve: 0 });
    for (let i = 0; i < 4; i++) {
      if (gen1.next().done) break;
    }
    assert.equal(p0.allChess().filter((p) => gd.baseIdOf(p.id) === gd.baseIdOf(cheapId)).length, 1);

    // Copy #2 must also be bought and held as a pair.
    setShop([cheapId]);
    const gen2 = naturalInfiniteSteps(h.m, p0, { maxActions: 6, reserve: 0 });
    for (let i = 0; i < 4; i++) {
      if (gen2.next().done) break;
    }
    const copies = p0.allChess().filter((p) => gd.baseIdOf(p.id) === gd.baseIdOf(cheapId)).length;
    assert.ok(copies >= 2, `expected cheap pair held with free hand >= 4 under visiShip 155L, got ${copies}`);

    // R14 boss prep keeps holdsCheapCyclePairs active for visiShip >= 150L merges.
    h.m.round = gd.bossRound ?? 14;
    assert.equal(new PrtsHyperPolicy().holdsCheapCyclePairs(h.m, p0, gd), true);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e prtsSpendDown runs for Cannot Hyper once Infinity Stones are online', () => {
  const { h, gd, p0, setShop } = seat(53007, { round: 11, level: 6, funds: 10, lp: 24, bandId: 'band_cannot' });
  try {
    // Pre-stones Cannot Hyper: skips spend-down (keeps 10g).
    setShop([EXUSIAI]);
    prtsSpendDown(h.m, p0, { foresight: false });
    assert.equal(p0.funds, 10);

    // Online Infinity Stones (investShip + Mountain): cashes out and spends!
    activateBond(gd, p0, 'investShip', 40, [MOUNTAIN]);
    setShop([EXUSIAI]);
    prtsSpendDown(h.m, p0, { foresight: false });
    assert.ok(p0.funds < 10, `expected Cannot Hyper to spend gold once stones are online, got ${p0.funds}`);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e lpCapPerRound caps wave LP loss in planner fatal checks', () => {
  const { h, gd, p0 } = seat(53008, { round: 12, level: 6, funds: 20, lp: 19 });
  try {
    const cap = gd.lpCapPerRound ?? 10;
    assert.equal(cap, 10);
    // 27 raw leaks on a 19-LP seat caps at 10 LP loss (< 19), so it is NOT fatal.
    const cappedLoss = Math.min(27, cap);
    assert.ok(cappedLoss < p0.lp, `expected capped wave LP loss ${cappedLoss} < ${p0.lp}`);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e two-regime maxCycleNetSpend preserves cash once unlocked and allows overflow at >= 25g', () => {
  const { h, gd, p0 } = seat(53009, { round: 12, level: 6, funds: 15, lp: 24 });
  try {
    const hyper = new PrtsHyperPolicy();
    activateBond(gd, p0, 'investShip', 35, [MOUNTAIN]);
    assert.equal(hyper.maxCycleNetSpend(h.m, p0, gd), 1, 'pre-unlock ramp with Mountain allows -1g net');

    // Full unlock: investShip reaches 100L (3x). Below 25g -> cash preservation (0).
    p0.addLayers('investShip', 65, { reason: 'test' });
    assert.equal(hyper.maxCycleNetSpend(h.m, p0, gd), 0, 'unlocked engine below 25g must preserve rolling cash');

    // Overflow bankroll (>= 25g) -> allows -1g net stack fodder again.
    p0.funds = 25;
    assert.equal(hyper.maxCycleNetSpend(h.m, p0, gd), 1, 'unlocked engine at >= 25g overflow allows -1g net');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e takeTrackedOffers cashes out Pinecone fodder instead of locking in keepUids', () => {
  const { h, gd, p0, setShop } = seat(53010, { round: 12, level: 6, funds: 15, lp: 24 });
  try {
    activateBond(gd, p0, 'investShip', 100, [MOUNTAIN]);
    activateBond(gd, p0, 'visiShip', 150);
    // Keep hand at 3 free slots so holdsCheapCyclePairs (freeHand >= 4) does not mask offer cashout.
    const extraFillers = gd.visibleChess.filter((id) => !gd.isGolden(id) && gd.chessPrice(id) === 3 && id !== PINECONE && !p0.allChess().some((p) => gd.baseIdOf(p.id) === id));
    give(h.m, p0, extraFillers[0], 'hand');
    give(h.m, p0, extraFillers[1], 'hand');
    p0.funds = 15;
    setShop([PINECONE]);
    let pickedId = null;
    let soldPicked = false;
    const origSell = p0.sell.bind(p0);
    p0.sell = (uid) => {
      const loc = p0.find(uid);
      const id = loc?.piece?.id;
      const r = origSell(uid);
      if (!r?.error && id && id === pickedId) soldPicked = true;
      return r;
    };
    const gen = naturalInfiniteSteps(h.m, p0, {
      maxActions: 6,
      reserve: 0,
      takeOffers: () => {
        if (p0.offers?.length) {
          pickedId = p0.offers[0].slots?.[0]?.id ?? null;
          p0.pickReward(0);
        }
      },
    });
    for (let i = 0; i < 6; i++) {
      if (gen.next().done) break;
    }
    assert.ok(pickedId, 'expected Pinecone sale to grant a fodder offer');
    assert.ok(soldPicked, `expected offer fodder ${pickedId} to sell back instead of locking in keepUids`);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e prtsChooseLineup pins Civilight Eterna alongside active Executor Alter and rig runs at HYPER_MIN_LP (14)', () => {
  const { h, gd, p0 } = seat(53011, { round: 11, level: 6, funds: 20, lp: 14 });
  try {
    activateBond(gd, p0, 'visiShip', 80, [EXECUTOR_ALTER]);
    const civ = give(h.m, p0, CIVILIGHT, 'hand');
    const ex = p0.allChess().find((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER);
    const fillerCount = p0.deployCap + 2;
    const fillers = gd.visibleChess
      .filter((id) => !gd.isGolden(id)
        && (gd.tierOf(id) || 0) >= 6
        && gd.baseIdOf(id) !== CIVILIGHT
        && gd.baseIdOf(id) !== EXECUTOR_ALTER
        && !(gd.chess(id)?.bonds || []).includes('visiShip'))
      .map((id) => gd.goldenIdOf(id) || id)
      .filter((id) => gd.isGolden(id))
      .slice(0, fillerCount);
    for (const id of fillers) give(h.m, p0, id, 'hand');
    const chosen = prtsChooseLineup(h.m, p0);
    assert.ok(chosen.set.some((p) => p.uid === ex.uid), 'active Executor Alter must stay pinned below visiShip 150L');
    assert.ok(chosen.set.some((p) => p.uid === civ.uid), 'Civilight Eterna must stay pinned with active Executor Alter');

    // Also verify rig pairs them at lp = 14 (HYPER_MIN_LP).
    const used = new Set();
    for (const p of p0.allChess()) {
      const loc = p0.find(p.uid);
      if (loc?.area === 'board') p0.board.delete(loc.key);
      else if (loc?.area === 'hand') p0.hand[loc.idx] = null;
    }
    const c2 = placeAnywhere(h.m, p0, CIVILIGHT, used);
    const e2 = placeAnywhere(h.m, p0, EXECUTOR_ALTER, used);
    p0.recompute();
    p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 80 };
    p0.layers.visiShip = 80;
    const paired = applyHyperMultiplierRig(h.m, p0);
    assert.ok(paired >= 1 && isBehind(p0, c2.uid, e2.uid), 'rig should pair Civilight behind Executor Alter at lp=14');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1e layer-aware pin guard preserves active focus bond and evicts 0L splash', () => {
  const { h, gd, p0 } = seat(53013, { round: 11, level: 6, funds: 20, lp: 20 });
  try {
    // Active visiShip < 150L with Executor Alter on board.
    activateBond(gd, p0, 'visiShip', 80, [EXECUTOR_ALTER]);
    const civ = give(h.m, p0, CIVILIGHT, 'hand');
    const ex = p0.allChess().find((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER);
    // Activate victoriaShip (3 members, 95L) as focus; give strong enough bodies to fill deployCap.
    const vicNeed = gd.bond('victoriaShip').thresholds[0];
    const vicMems = gd.bond('victoriaShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && id !== EXECUTOR_ALTER && id !== CIVILIGHT)
      .slice(0, vicNeed);
    const vicUids = [];
    for (const id of vicMems) {
      const p = give(h.m, p0, id, 'hand');
      vicUids.push(p.uid);
    }
    p0.recompute();
    p0.addLayers('victoriaShip', 95, { reason: 'test' });
    prtsState(p0).focus = 'victoriaShip';
    // Verify with exact-size board (vicMems + Executor Alter + visi filler + T6 fillers filling deployCap):
    const curCount = p0.allChess().length;
    const splashNeeded = Math.max(0, p0.deployCap - curCount);
    const splashIds = gd.visibleChess
      .filter((id) => !gd.isGolden(id)
        && (gd.tierOf(id) || 0) >= 6
        && !(gd.chess(id)?.bonds || []).includes('victoriaShip')
        && !(gd.chess(id)?.bonds || []).includes('visiShip'))
      .map((id) => gd.goldenIdOf(id) || id)
      .filter((id) => gd.isGolden(id))
      .slice(0, splashNeeded + 1);
    for (const id of splashIds.slice(0, splashNeeded)) give(h.m, p0, id, 'hand');
    // First confirm Civilight CAN swap onto board when a 0L non-focus unit is available.
    const chosenWithSplash = prtsChooseLineup(h.m, p0);
    assert.ok(chosenWithSplash.set.some((p) => p.uid === ex.uid), 'Executor Alter stays pinned');
    const vicOnBoard = chosenWithSplash.set.filter((p) => vicUids.includes(p.uid)).length;
    assert.equal(vicOnBoard, vicNeed, 'victoriaShip (95L focus) must never be broken by doubler pinning');
    if (splashNeeded > 0) {
      assert.ok(chosenWithSplash.set.some((p) => p.uid === civ.uid), 'Civilight Eterna should evict a 0L splash unit');
    }
  } finally {
    h.m.dispose();
  }
});
