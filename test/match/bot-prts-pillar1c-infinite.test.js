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

    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), true);
    assert.equal(hyper.countsUnitSellInCashBack(h.m, p0), true);
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, info), 55);
    assert.equal(hyper.usesRefreshDiscountInEngineRoll(h.m, p0), true);
    assert.equal(hyper.keepsMultipliersWhenTeamLow(h.m, p0), true);

    // Low LP guards on Hyper.
    p0.lp = 9;
    assert.equal(hyper.relaxesPlanHoldForEngine(h.m, p0), false);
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
  // Case B: active investShip + printer (Mountain) at funds = 2 (< refreshCost + 3).
  {
    const { h, gd, p0, setShop } = seat(51007, { round: 8, level: 4, funds: 2, lp: 22, role: 'hyper' });
    try {
      activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
      p0.shop.freeRefreshes = 0;
      setShop(['chess_char_1_01_a']);
      const before = p0.stats.refreshes || 0;
      const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 1, reserve: 0 });
      gen.next();
      assert.equal(p0.stats.refreshes || 0, before + 1, 'Hyper rolled with active investShip + printer at funds=2');
    } finally {
      h.m.dispose();
    }
  }
});

test('Pillar 1c planPrtsPrep Hyper engine branch diverges from base and prtsRedeployProbe skips when flagged', () => {
  const { h, gd, p0, setShop } = seat(51008, { round: 8, level: 4, funds: 18, lp: 24, role: 'hyper' });
  try {
    activateBond(gd, p0, 'investShip', 20, [MOUNTAIN]);
    setShop([FLAMETAIL, SUZURAN, 'chess_char_1_01_a', 'chess_char_1_02_a']);
    const plan = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true, maxRefreshes: 8 });
    assert.ok(plan && Array.isArray(plan.scores), 'planPrtsPrep returned scores');
    const ids = plan.scores.map((s) => s.id);
    assert.ok(ids.includes('base'), 'includes base branch');
    assert.ok(
      ids.includes('hyper-engine-commit') || ids.includes('engine-cycle'),
      `expected divergent Hyper engine branch in ${JSON.stringify(ids)}`,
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
