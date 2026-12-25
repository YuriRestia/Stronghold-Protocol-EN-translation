import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  hasRetriggerOwned,
  hasRoundGainPrinter,
  hasWarmEngineMilestone,
} from '../../server/match/botPrtsRoles.js';
import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { classifyEngineRole } from '../../server/match/botPrtsTraits.js';
import { naturalInfiniteSteps, scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import { give, makeMatch } from './harness.js';

const MOUNTAIN = 'chess_char_5_17_a';
const SUZURAN = 'chess_char_5_10_a';
const SARIA = 'chess_char_5_11_a';
const DUSK = 'chess_char_5_12_a';
const SANTALLA = 'chess_char_5_21_a';
const VANILLA_2G = 'chess_char_2_01_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function seat(seed, { round = 9, level = 5, funds = 12, lp = 24, role = 'hyper', bandId = null } = {}) {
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
    give(p0.m, p0, id, { area: 'hand' });
  }
  p0.recompute();
  p0.layers[bondId] = layers;
}

test('Pillar 1d OOP hooks: Base/Anchor/Support return safe defaults (false/0)', () => {
  const { h, gd, p0 } = seat(52001, { round: 9, level: 5, funds: 12, lp: 24, role: 'hyper' });
  try {
    activateBond(gd, p0, 'investShip', 50, [MOUNTAIN]);
    const base = new PrtsRoleBase();
    const anchor = new PrtsAnchorPolicy();
    const support = new PrtsSupportPolicy();
    const hyper = new PrtsHyperPolicy();

    for (const pol of [base, anchor, support]) {
      assert.equal(pol.resellsCycleFodderAggressively(h.m, p0), false, `${pol.id}.resellsCycleFodderAggressively`);
      assert.equal(pol.maxCycleNetSpend(h.m, p0, gd), 0, `${pol.id}.maxCycleNetSpend`);
      assert.equal(pol.cheapStackCycleBonus(h.m, p0, gd), 0, `${pol.id}.cheapStackCycleBonus`);
    }

    assert.equal(hyper.resellsCycleFodderAggressively(h.m, p0), true);
    assert.equal(hyper.maxCycleNetSpend(h.m, p0, gd), 1);
    assert.ok(hyper.cheapStackCycleBonus(h.m, p0, gd) > 0);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1d pure leaf helpers detect round_gain_char printer, retrigger, and warm milestones', () => {
  const { h, gd, p0 } = seat(52002, { round: 9, level: 5, funds: 12, lp: 24 });
  try {
    assert.equal(hasRoundGainPrinter(gd, p0, 'investShip'), false);
    assert.equal(hasRetriggerOwned(gd, p0), false);
    assert.equal(hasWarmEngineMilestone(gd, p0), false);

    activateBond(gd, p0, 'investShip', 40, [MOUNTAIN]);
    assert.equal(hasRoundGainPrinter(gd, p0, 'investShip'), true);
    assert.equal(hasRoundGainPrinter(gd, p0, 'visiShip'), false);
    assert.equal(hasWarmEngineMilestone(gd, p0), false);

    p0.layers.investShip = 100;
    assert.equal(hasWarmEngineMilestone(gd, p0), true);

    p0.layers.investShip = 20;
    give(h.m, p0, SUZURAN, { area: 'hand' });
    p0.recompute();
    assert.equal(hasRetriggerOwned(gd, p0), true);

    // visiShip >= 80 and miraShip >= 50 also qualify as warm milestones.
    const h2 = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 52003, seats: botSeats(4), botStrategy: 'prts' });
    try {
      h2.start();
      h2.toPrep(1);
      const q = h2.m.order[0];
      for (const p of q.allChess()) {
        const loc = q.find(p.uid);
        if (loc?.area === 'board') q.board.delete(loc.key);
        else if (loc?.area === 'hand') q.hand[loc.idx] = null;
      }
      q.bonds = {};
      q.layers = {};
      activateBond(h2.m.gd, q, 'visiShip', 79);
      assert.equal(hasWarmEngineMilestone(h2.m.gd, q), false);
      q.layers.visiShip = 80;
      assert.equal(hasWarmEngineMilestone(h2.m.gd, q), true);

      q.layers.visiShip = 0;
      activateBond(h2.m.gd, q, 'miraShip', 49);
      assert.equal(hasWarmEngineMilestone(h2.m.gd, q), false);
      q.layers.miraShip = 50;
      assert.equal(hasWarmEngineMilestone(h2.m.gd, q), true);
    } finally {
      h2.m.dispose();
    }
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1d Cannot (band_cannot) trust-fund reserve drops to 0 once Infinity Stones are online', () => {
  const { h, gd, p0 } = seat(52004, { round: 9, level: 5, funds: 12, lp: 24, bandId: 'band_cannot' });
  try {
    const hyper = new PrtsHyperPolicy();
    // Without active engines, Cannot keeps its 5g reserve at R9.
    assert.equal(hyper.fundsReserve(h.m, p0, gd, 5), 5);

    // One active obtain-repeat bond with no printer/retrigger and low stacks: still saves 5g.
    activateBond(gd, p0, 'investShip', 20);
    assert.equal(hyper.hasInfinityStonesOnline(h.m, p0, gd), false);
    assert.equal(hyper.fundsReserve(h.m, p0, gd, 5), 5);

    // Add Mountain (round_gain_char printer for investShip): cashes out!
    give(h.m, p0, MOUNTAIN, { area: 'hand' });
    p0.recompute();
    assert.equal(hyper.hasInfinityStonesOnline(h.m, p0, gd), true);
    assert.equal(hyper.fundsReserve(h.m, p0, gd, 5), 0);

    // R5 banking stays completely intact even if somehow called with engines.
    h.m.round = 5;
    assert.equal(hyper.fundsReserve(h.m, p0, gd, 5), 15);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1d Foresight & funds-gated L5 (R8+) and L6 (R10+) unlock on Hyper only', () => {
  const { h, gd, p0 } = seat(52005, { round: 8, level: 4, funds: 12, lp: 24 });
  try {
    const hyper = new PrtsHyperPolicy();
    const anchor = new PrtsAnchorPolicy();
    p0.shop.upgradePrice = 6;

    // R8 L4->L5: blocked on live pass without active engine, allowed inside planner branch.
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), false);
    assert.equal(hyper.isLevelUpAllowed(h.m, p0, { forPlannerBranch: true }), true);

    // With active engine and enough funds (6 + 5 = 11 <= 12): allowed on live pass too.
    activateBond(gd, p0, 'investShip', 30);
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), true);
    p0.funds = 10;
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), false);

    // R10 L5->L6: blocked on cold investShip (30L, 0 elites) even at funds = price + 6.
    h.m.round = 10;
    p0.shop.level = 5;
    p0.shop.upgradePrice = 8;
    p0.funds = 10;
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), false);
    p0.funds = 14; // 8 + 6 = 14 still blocked at R10 without warm engine or 3+ elites
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), false);

    // Warm visiShip >= 150 with funds >= price + 8 allows R10 L6 even when investShip is missing.
    p0.hand.fill(null);
    p0.bonds = {};
    p0.layers = {};
    if (Array.isArray(h.m.disabledBonds)) h.m.disabledBonds = h.m.disabledBonds.filter((b) => b !== 'visiShip');
    else if (h.m.disabledBonds instanceof Set) h.m.disabledBonds.delete('visiShip');
    activateBond(gd, p0, 'visiShip', 150);
    p0.funds = 16; // 8 + 8 = 16
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), true);

    // R12 L5->L6: cold active investShip (30L) with only price + 6 is refused; unlocked (100L) or R13 +10 is allowed.
    h.m.round = 12;
    p0.bonds = {};
    p0.layers = {};
    activateBond(gd, p0, 'investShip', 30);
    p0.funds = 14; // 8 + 6 = 14
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), false);
    p0.layers.investShip = 100;
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), true);
    h.m.round = 13;
    p0.layers.investShip = 30;
    p0.funds = 18; // 8 + 10 = 18
    assert.equal(hyper.isLevelUpAllowed(h.m, p0), true);

    // Anchor policy remains completely unchanged.
    assert.equal(anchor.isLevelUpAllowed(h.m, p0), true);
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1d engineMultiplierBuyBonus gates non-printer multipliers behind hasActiveEngine', () => {
  const { h, gd, p0 } = seat(52006, { round: 9, level: 5, funds: 15, lp: 24 });
  try {
    const hyper = new PrtsHyperPolicy();
    const cases = [
      [SUZURAN, 'retrigger'],
      [SARIA, 'copyPrepFin'],
      [DUSK, 'converter'],
    ];
    for (const [id, label] of cases) {
      const rec = gd.chess(id);
      const info = {
        roleTag: classifyEngineRole(gd, rec),
        owned: false,
        merges: false,
        hasObtainEngine: true,
        hasPrinter: true,
        hasPrepTrigger: true,
        hasPrepStartTrigger: true,
        hasInBattleEngineStacker: true,
      };
      assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, rec, info), 0, `${label} un-lit must be 0`);
    }

    // Un-lit printer (Mountain without active investShip) returns 0; lit returns +55.
    const mtnRec = gd.chess(MOUNTAIN);
    const mtnInfo = { roleTag: classifyEngineRole(gd, mtnRec), owned: false, merges: false };
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, mtnInfo), 0);

    activateBond(gd, p0, 'investShip', 20);
    assert.equal(hyper.engineMultiplierBuyBonus(h.m, p0, gd, mtnRec, mtnInfo), 55);
    for (const [id, label] of cases) {
      const rec = gd.chess(id);
      const info = {
        roleTag: classifyEngineRole(gd, rec),
        owned: false,
        merges: false,
        hasPrinter: true,
        hasPrepStartTrigger: true,
      };
      assert.ok(hyper.engineMultiplierBuyBonus(h.m, p0, gd, rec, info) >= 40, `${label} lit+backed must be >= 40`);
    }

    // Unbacked copyPrepFin (Saria with hasPrinter: false) returns 0 even when engine is lit.
    const sariaRec = gd.chess(SARIA);
    assert.equal(
      hyper.engineMultiplierBuyBonus(h.m, p0, gd, sariaRec, {
        roleTag: classifyEngineRole(gd, sariaRec),
        owned: false,
        merges: false,
        hasPrinter: false,
        hasPrepStartTrigger: false,
      }),
      0,
    );
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1d allows cheap -1g stack cycling with Mountain, rejects zero-stack junk, and resells cycle fodder', () => {
  const { h, gd, p0, setShop } = seat(52007, { round: 9, level: 5, funds: 10, lp: 24 });
  try {
    // Pick a real 2g unit with no obtain/sell funds, refresh, unit, or stack reward of its own.
    const plain2g = gd.visibleChess.find((id) => {
      if (gd.isGolden(id) || gd.chessPrice(id) !== 2) return false;
      const gids = gd.chess(id)?.garrisonIds || [];
      return gids.every((gid) => {
        const g = gd.garrison(gid);
        return g && g.eventType !== 'SERVER_GAIN' && g.eventType !== 'SERVER_CHESS_SOLD';
      });
    }) || VANILLA_2G;
    const slot = { kind: 'chess', id: plain2g, price: 2, basePrice: 2, sold: false, frozen: false };

    // Without active printer: rejected.
    activateBond(gd, p0, 'investShip', 30);
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0, false, 0), -1);

    // Place Mountain on the board (round_gain_char printer for investShip): -1g cycle is now scored positively.
    give(h.m, p0, MOUNTAIN, 'board', [0, 0]);
    p0.recompute();
    const sc = scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0, false, 0);
    assert.ok(sc >= 640, `expected positive cheap stack cycle score, got ${sc}`);

    // Reserve guard: with only 2g left and reserve=0, ps.funds - price = 0 < reserve + 1, so rejected.
    p0.funds = 2;
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0, false, 0), -1);

    // Aggressive resell: a focus-bond cycle fodder bought by naturalInfiniteSteps is sold back instead of clogging bench.
    p0.funds = 10;
    const focusBond = (gd.chess(plain2g)?.bonds || []).find((b) => b !== 'investShip' && b !== 'visiShip' && b !== 'miraShip');
    if (focusBond) {
      prtsState(p0).focus = focusBond;
    }
    setShop([plain2g, SANTALLA]);
    const gen = naturalInfiniteSteps(h.m, p0, { maxActions: 12, reserve: 0 });
    for (let i = 0; i < 6; i++) {
      if (gen.next().done) break;
    }
    const keptPlain = p0.allChess().filter((p) => p.id === plain2g);
    assert.equal(keptPlain.length, 0, 'cycle fodder must be sold back even if matching incomplete focus bond');
  } finally {
    h.m.dispose();
  }
});
