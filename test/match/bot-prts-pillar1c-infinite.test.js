import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  activeRefreshDiscountProb,
  ENGINE_BOND_BUFF_KEYS,
  engineBondIds,
  hasActiveEngineBond,
} from '../../server/match/botPrtsRoles.js';
import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { classifyEngineRole } from '../../server/match/botPrtsTraits.js';
import { naturalInfiniteSteps, scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import {
  buildForesightEngineCtx,
  foresightSnipeSteps,
  predictMergeOffer,
  scoreForesightSlot,
} from '../../server/match/botPrtsForesight.js';
import { planPrtsPrep } from '../../server/match/botPrtsPlanner.js';
import { prtsRedeployProbe } from '../../server/match/botPrtsRedeploy.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import { give, makeMatch } from './harness.js';

const SANTALLA = 'chess_char_5_21_a';
const MOUNTAIN = 'chess_char_5_17_a';
const INES = 'chess_char_4_04_a';
const EXECUTOR_ALTER = 'chess_char_5_01_a';
const SUZURAN = 'chess_char_5_10_a';
const SARIA = 'chess_char_5_11_a';
const PTILOPSIS = 'chess_char_4_21_a';
const CIVILIGHT = 'chess_char_4_25_a';
const DUSK = 'chess_char_5_12_a';
const FLAMETAIL = 'chess_char_4_19_a';
const TIN_MAN_T2 = 'chess_char_2_19_a';
const SWIRE_ALTER = 'chess_char_3_04_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function seat(seed, { round = 8, level = 4, funds = 12, lp = 24, role = 'hyper' } = {}) {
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
  p0.bandId = role === 'hyper' ? 'band_jesica' : (role === 'support' ? 'band_amedic' : 'band_chiave');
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
    give(p0.m, p0, id, { area: 'hand' });
  }
  p0.recompute();
  p0.layers[bondId] = layers;
}

test('Pillar 1c OOP hooks: Base/Anchor/Support return false/0 and Hyper overrides cleanly', () => {
  const { h, gd, p0 } = seat(51001, { round: 8, level: 4, funds: 12, lp: 20, role: 'hyper' });
  try {
    activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
    assert.equal(p0.bonds.investShip?.active, true);

    const base = new PrtsRoleBase();
    const anchor = new PrtsAnchorPolicy();
    const support = new PrtsSupportPolicy();
    const hyper = new PrtsHyperPolicy();
    const mtnRec = gd.chess(MOUNTAIN);
    const mtnTag = classifyEngineRole(gd, mtnRec);
    const info = { roleTag: mtnTag, owned: false, merges: false, hasObtainEngine: true, hasPrinter: true };

    for (const pol of [base, anchor, support]) {
      assert.equal(pol.relaxesPlanHoldForEngine(h.m, p0), false, `${pol.id}.relaxesPlanHoldForEngine`);
      assert.equal(pol.countsUnitSellInCashBack(h.m, p0), false, `${pol.id}.countsUnitSellInCashBack`);
      assert.equal(pol.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, info), 0, `${pol.id}.engineMultiplierBuyBonus`);
      assert.equal(pol.usesRefreshDiscountInEngineRoll(h.m, p0), false, `${pol.id}.usesRefreshDiscountInEngineRoll`);
      assert.equal(pol.keepsMultipliersWhenTeamLow(h.m, p0), false, `${pol.id}.keepsMultipliersWhenTeamLow`);
    }

    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), false, 'pre-unlock investShip 20L stays gated by plan hold');
    assert.equal(hyper.countsUnitSellInCashBack(h.m, p0), true);
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, info), 55);
    assert.equal(hyper.usesRefreshDiscountInEngineRoll(h.m, p0), true);
    assert.equal(hyper.keepsMultipliersWhenTeamLow(h.m, p0), true);

    // Unlocked thresholds enable relaxesPlanHoldForEngine (clear seed bans so each bond is actually active/unblocked).
    h.m.disabledBonds = new Set();
    p0.layers.investShip = 100;
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), true, 'investShip 100L unlocks plan hold');
    p0.layers.investShip = 20;
    activateBond(gd, p0, 'visiShip', 150);
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), true, 'visiShip 150L unlocks plan hold');
    p0.layers.visiShip = 0;
    p0.bonds.visiShip.active = false;
    activateBond(gd, p0, 'miraShip', 66);
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), true, 'miraShip 66L+ unlocks plan hold');

    // Unlocked engines stay active down to HYPER_UNLOCKED_MIN_LP (1) and shut down at LP=0.
    p0.lp = 2;
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), true, 'unlocked miraShip 66L+ stays relaxed at LP=2');
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, info), 55, 'unlocked engine still values multiplier buys at LP=2');
    assert.equal(hyper.keepsMultipliersWhenTeamLow(h.m, p0), true, 'unlocked engine keeps multipliers at LP=2');
    p0.lp = 0;
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), false, 'below HYPER_UNLOCKED_MIN_LP shuts down plan hold');
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, info), 0);
    assert.equal(hyper.keepsMultipliersWhenTeamLow(h.m, p0), false);

    // Unowned copy vs already-owned non-merging copy.
    p0.lp = 20;
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, { ...info, owned: true, merges: false }), 0);
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, { ...info, owned: true, merges: true }), 55);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1c pure-leaf engine bond helpers derive directly from data/bonds.json', () => {
  const { h, gd, p0 } = seat(51002, { round: 8, level: 4, funds: 12, role: 'hyper' });
  try {
    assert.ok(ENGINE_BOND_BUFF_KEYS.has('bond_layer_char_garrison_bonus'));
    assert.ok(ENGINE_BOND_BUFF_KEYS.has('bond_refresh_shop_next_free'));
    assert.ok(ENGINE_BOND_BUFF_KEYS.has('bond_multi_layer_char_goods_price_bond_discount'));

    const engIds = new Set(engineBondIds(gd));
    assert.ok(engIds.has('investShip'));
    assert.ok(engIds.has('visiShip'));
    assert.ok(engIds.has('miraShip'));
    assert.equal(hasActiveEngineBond(h.m, p0, gd), false);
    assert.equal(activeRefreshDiscountProb(gd, p0), 0);

    activateBond(gd, p0, 'miraShip', 90);
    assert.equal(p0.bonds.miraShip?.active, true);
    assert.equal(hasActiveEngineBond(h.m, p0, gd), true);
    const p90 = activeRefreshDiscountProb(gd, p0);
    assert.ok(Math.abs(p90 - 0.45) < 1e-9, `expected miraShip 90L refresh prob 0.45, got ${p90}`);

    // Blocking the only active engine bond reports false.
    h.m.disabledBonds = new Set(['miraShip']);
    assert.equal(hasActiveEngineBond(h.m, p0, gd), false);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1c classifyEngineRole accurately classifies all key operators with zero hardcoded IDs', () => {
  const { h, gd } = seat(51003, { round: 8, level: 4, funds: 12 });
  try {
    const santalla = classifyEngineRole(gd, gd.chess(SANTALLA));
    assert.equal(santalla.isEnginePrinter, true);
    assert.equal(santalla.isConverter, false);
    assert.ok(santalla.targetEngineBonds.includes('visiShip'));
    assert.equal(santalla.isPrepStart, true);
    assert.equal(santalla.isPrepFin, true);

    const mountain = classifyEngineRole(gd, gd.chess(MOUNTAIN));
    assert.equal(mountain.isEnginePrinter, true);
    assert.equal(mountain.isConverter, false);
    assert.ok(mountain.targetEngineBonds.includes('investShip'));
    assert.equal(mountain.isPrepFin, true);

    const ines = classifyEngineRole(gd, gd.chess(INES));
    assert.equal(ines.isEnginePrinter, true);
    assert.equal(ines.isConverter, false);
    assert.ok(ines.targetEngineBonds.includes('visiShip'));
    assert.equal(ines.isPrepFin, true);

    const exAlt = classifyEngineRole(gd, gd.chess(EXECUTOR_ALTER));
    assert.equal(exAlt.isEnginePrinter, true);
    assert.equal(exAlt.isConverter, false);
    assert.ok(exAlt.targetEngineBonds.includes('visiShip'));
    assert.equal(exAlt.isInBattle, true);

    const suzuran = classifyEngineRole(gd, gd.chess(SUZURAN));
    assert.equal(suzuran.isRetrigger, true);

    const saria = classifyEngineRole(gd, gd.chess(SARIA));
    assert.equal(saria.isCopyPrepFin, true);

    const ptilopsis = classifyEngineRole(gd, gd.chess(PTILOPSIS));
    assert.equal(ptilopsis.isCopyPrepStart, true);

    const civ = classifyEngineRole(gd, gd.chess(CIVILIGHT));
    assert.equal(civ.isBattleStackDoubler, true);

    const dusk = classifyEngineRole(gd, gd.chess(DUSK));
    assert.equal(dusk.isConverter, true);
    assert.equal(dusk.isEnginePrinter, true);
    assert.equal(dusk.isPrepFin, true);

    // Non-printers must not be misclassified via attrByBond or conditional gold buffs.
    const tinT2 = classifyEngineRole(gd, gd.chess(TIN_MAN_T2));
    assert.equal(tinT2.isEnginePrinter, false);
    const swire = classifyEngineRole(gd, gd.chess(SWIRE_ALTER));
    assert.equal(swire.isEnginePrinter, false);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1c scoreCycleShopSlot counts unit sell value on Hyper for Flametail under investShip 2x and rejects Anchor', () => {
  const { h, gd, p0 } = seat(51004, { round: 8, level: 4, funds: 12, lp: 22, role: 'hyper' });
  try {
    activateBond(gd, p0, 'investShip', 20);
    assert.equal(p0.bonds.investShip?.active, true);
    const slot = {
      kind: 'chess',
      id: FLAMETAIL,
      price: gd.chessPrice(FLAMETAIL),
      basePrice: gd.chessPrice(FLAMETAIL),
      sold: false,
    };

    const hyperScore = scoreCycleShopSlot(h.m, p0, gd, slot, 2, 11, false, 0);
    assert.ok(hyperScore > 0, `expected Flametail cycle score > 0 for Hyper dipping reserve, got ${hyperScore}`);

    // Hyper with active engine bond allows cash-neutral cycle even when floor > funds - price.
    const hyperFloorScore = scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0, false, p0.funds);
    assert.ok(hyperFloorScore > 0, `expected cash-neutral cycle to bypass floor on Hyper, got ${hyperFloorScore}`);

    // A -1g cheap stack cycle does NOT bypass floor pre-unlock, and DOES once unlocked.
    give(h.m, p0, MOUNTAIN, { area: 'hand' });
    p0.recompute();
    const cheapSlot = {
      kind: 'chess',
      id: 'chess_char_3_10_a', // Pinecone (cost 3, sells 1 + 1 offer -> -1g net)
      price: gd.chessPrice('chess_char_3_10_a'),
      basePrice: gd.chessPrice('chess_char_3_10_a'),
      sold: false,
    };
    p0.layers.investShip = 45;
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, cheapSlot, 2, 0, false, p0.funds), -1, 'pre-unlock -1g cycle respects floor');
    p0.layers.investShip = 100;
    p0.funds = 30;
    assert.ok(scoreCycleShopSlot(h.m, p0, gd, cheapSlot, 2, 0, false, p0.funds) > 0, 'unlocked overflowing -1g cycle bypasses floor');
    p0.layers.investShip = 20;
    p0.funds = 12;

    // Anchor must reject Flametail when dipping reserve or under floor (unit sell value not counted in cashBack).
    prtsState(p0).role = 'anchor';
    prtsState(p0).designatedRole = 'anchor';
    p0.bandId = 'band_chiave';
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 2, 11, false, 0), -1);
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0, false, p0.funds), -1);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1c naturalInfiniteSteps rolls below refreshCost+3 on Hyper with miraShip >= 90L or investShip + printer, while Anchor stays gated', () => {
  // Case A: miraShip 90L (prob = 0.45) with funds = 2 (< refreshCost + 3).
  {
    const { h, gd, p0, setShop } = seat(51005, { round: 8, level: 4, funds: 2, lp: 22, role: 'hyper' });
    try {
      activateBond(gd, p0, 'miraShip', 90);
      p0.shop.freeRefreshes = 0;
      setShop(['chess_char_1_01_a']);
      const before = p0.stats.refreshes || 0;
      const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 1, reserve: 0 });
      gen.next();
      assert.equal(p0.stats.refreshes || 0, before + 1, 'Hyper rolled with miraShip 90L at funds=2');
    } finally {
      h.m.dispose();
    }
  }
  {
    const { h, gd, p0, setShop } = seat(51006, { round: 8, level: 4, funds: 2, lp: 22, role: 'anchor' });
    try {
      activateBond(gd, p0, 'miraShip', 90);
      p0.shop.freeRefreshes = 0;
      setShop(['chess_char_1_01_a']);
      const before = p0.stats.refreshes || 0;
      const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 1, reserve: 0 });
      gen.next();
      assert.equal(p0.stats.refreshes || 0, before, 'Anchor stayed gated at funds=2 with miraShip 90L');
    } finally {
      h.m.dispose();
    }
  }
  // Case B: pre-unlock active investShip (20L) + printer (Mountain) at funds = 2 stays gated (no blind rolling).
  {
    const { h, gd, p0, setShop } = seat(51007, { round: 8, level: 4, funds: 2, lp: 22, role: 'hyper' });
    try {
      activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
      p0.shop.freeRefreshes = 0;
      setShop(['chess_char_1_01_a']);
      const before = p0.stats.refreshes || 0;
      const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 1, reserve: 0 });
      gen.next();
      assert.equal(p0.stats.refreshes || 0, before, 'Hyper stayed gated pre-unlock at investShip 20L, funds=2');
    } finally {
      h.m.dispose();
    }
  }
  // Case C: unlocked investShip (100L, tier 2 / invMul >= 3) at funds = 2 DOES still roll.
  {
    const { h, gd, p0, setShop } = seat(51009, { round: 8, level: 4, funds: 2, lp: 22, role: 'hyper' });
    try {
      activateBond(gd, p0, 'investShip', 100, [MOUNTAIN]);
      p0.bonds.investShip.tier = 2;
      p0.shop.freeRefreshes = 0;
      setShop(['chess_char_1_01_a']);
      const before = p0.stats.refreshes || 0;
      const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 1, reserve: 0 });
      gen.next();
      assert.equal(p0.stats.refreshes || 0, before + 1, 'Hyper rolled when unlocked at investShip 100L (invMul >= 3)');
    } finally {
      h.m.dispose();
    }
  }
});

test('Pillar 1-i foresight: scoreForesightSlot classifies engine roles without hardcoded IDs, predicts level+1 merges, and snipes 6 shops deep', () => {
  // 1. Role-budget checks.
  const hyper = new PrtsHyperPolicy();
  const anchor = new PrtsAnchorPolicy();
  assert.deepEqual(hyper.foresightSnipeBudget(8), { depth: 8, highBudget: 8, maxSnipes: 2 });
  assert.deepEqual(anchor.foresightSnipeBudget(8), { depth: 3, highBudget: 6, maxSnipes: 2 });

  // 2. scoreForesightSlot P1-pure engine scoring on Hyper vs null on Anchor.
  {
    const { h, gd, p0 } = seat(51010, { round: 8, level: 5, funds: 18, lp: 24, role: 'hyper' });
    try {
      activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
      // Add a prep-start trigger unit (Santalla) so Ptilopsis (copyPrepStart) is backed.
      give(h.m, p0, SANTALLA, { area: 'hand' });
      p0.recompute();
      const ectx = buildForesightEngineCtx(h.m, p0, gd);
      const slotOf = (id) => ({ kind: 'chess', id, price: gd.chessPrice(id), basePrice: gd.chessPrice(id), sold: false });

      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(SUZURAN), { role: 'hyper', engineCtx: ectx })?.score, 100);
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(SARIA), { role: 'hyper', engineCtx: ectx })?.score, 98);
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(PTILOPSIS), { role: 'hyper', engineCtx: ectx })?.score, 98);
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(DUSK), { role: 'hyper', engineCtx: ectx })?.score, 94);
      // Anchor ignores Hyper engine snipes.
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(SUZURAN), { role: 'anchor', engineCtx: ectx }), null);
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(SARIA), { role: 'anchor', engineCtx: ectx }), null);
      assert.equal(scoreForesightSlot(h.m, p0, gd, slotOf(DUSK), { role: 'anchor', engineCtx: ectx }), null);
      // Mountain unowned copy scores 100 when investShip is active and below milestone.
      const { h: h2, gd: gd2, p0: p2 } = seat(51011, { round: 8, level: 5, funds: 18, lp: 24, role: 'hyper' });
      try {
        activateBond(gd2, p2, 'investShip', 20);
        const ectx2 = buildForesightEngineCtx(h2.m, p2, gd2);
        assert.equal(scoreForesightSlot(h2.m, p2, gd2, slotOf(MOUNTAIN), { role: 'hyper', engineCtx: ectx2 })?.score, 100);
      } finally {
        h2.m.dispose();
      }
    } finally {
      h.m.dispose();
    }
  }

  // 3. predictMergeOffer with level override rolls level + 2 tier offers without mutating rngShop.
  {
    const { h, gd, p0 } = seat(51012, { round: 8, level: 3, funds: 18, lp: 24, role: 'hyper' });
    try {
      const mergeId = 'chess_char_1_01_a';
      give(h.m, p0, mergeId, { area: 'hand' });
      give(h.m, p0, mergeId, { area: 'hand' });
      const rngBefore = JSON.stringify(h.m.rngShop.state());
      const curOffer = predictMergeOffer(h.m, p0, mergeId);
      const nextOffer = predictMergeOffer(h.m, p0, mergeId, { level: 4 });
      assert.equal(JSON.stringify(h.m.rngShop.state()), rngBefore, 'rngShop untouched');
      assert.ok(curOffer && nextOffer, 'both offers predicted');
      assert.equal(curOffer.tier, 4);
      assert.equal(nextOffer.tier, 5);
      for (const oid of nextOffer.ids) {
        assert.ok(gd.tierOf(oid) <= 5, `expected tier <= 5 offer at level 4 override, got ${oid}`);
      }
    } finally {
      h.m.dispose();
    }
  }

  // 4. foresightSnipeSteps reaches a Suzuran 6 refreshes deep deterministically on Hyper.
  {
    const { h, gd, p0, setShop } = seat(51013, { round: 8, level: 5, funds: 18, lp: 24, role: 'hyper' });
    try {
      activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
      setShop(['chess_char_1_01_a']);
      const perShop = gd.shopSlots(5).chess;
      const origRoll = h.m.pool.roll.bind(h.m.pool);
      const targetCall = 5 * perShop; // step 6, slot 0
      let rollCount = 0;
      const origClone = h.m.rngShop.clone.bind(h.m.rngShop);
      h.m.rngShop.clone = () => {
        const c = origClone();
        let cn = 0;
        c.__getIdx = () => cn++;
        return c;
      };
      h.m.pool.roll = (rng, opts) => {
        // Advance RNG faithfully, return plain filler except targetCall (step 6, slot 0 -> Suzuran).
        origRoll(rng, opts);
        const idx = typeof rng?.__getIdx === 'function' ? rng.__getIdx() : rollCount++;
        return idx === targetCall ? SUZURAN : 'chess_char_1_01_a';
      };
      for (const _ of foresightSnipeSteps(h.m, p0, { reserve: 0, role: 'hyper', maxDepth: 8, maxSnipes: 1 })) {
        // drive generator
      }
      assert.ok(p0.allChess().some((p) => gd.baseIdOf(p.id) === SUZURAN), 'Hyper sniped Suzuran 6 shops deep');
    } finally {
      h.m.dispose();
    }
  }
});

test('Pillar 1c planPrtsPrep Hyper engine branch diverges from base and prtsRedeployProbe skips when flagged', () => {
  const { h, gd, p0, setShop } = seat(51008, { round: 8, level: 4, funds: 18, lp: 24, role: 'hyper' });
  try {
    activateBond(gd, p0, 'investShip', 100, [MOUNTAIN]);
    p0.bonds.investShip.tier = 2;
    setShop([FLAMETAIL, SUZURAN, 'chess_char_1_01_a', 'chess_char_1_02_a']);
    const plan = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true, maxRefreshes: 8 });
    assert.ok(plan && Array.isArray(plan.scores), 'planPrtsPrep returned scores');
    const ids = plan.scores.map((s) => s.id);
    assert.ok(ids.includes('base'), 'includes base branch');
    assert.ok(
      ids.some((id) => id !== 'base'),
      `expected divergent Hyper branch in ${JSON.stringify(ids)}`,
    );

    // prtsRedeployProbe skips battle creation on cache miss when _prtsSkipRedeployProbe is true.
    let battleCalls = 0;
    const origNewBattle = h.m.newBattle;
    h.m.newBattle = (...args) => {
      battleCalls++;
      return origNewBattle.apply(h.m, args);
    };
    h.m._prtsSkipRedeployProbe = true;
    const probeRes = prtsRedeployProbe(h.m, p0, { ids: [MOUNTAIN] });
    assert.equal(probeRes, null);
    assert.equal(battleCalls, 0);
  } finally {
    h.m.dispose();
  }
});
