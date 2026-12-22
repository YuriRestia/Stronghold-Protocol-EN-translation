import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildContext,
  prtsBuyLoopSteps,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import {
  equipPrtsItemsFull,
  findBestPrtsShopItem,
  scoreCombatShopItem,
} from '../../server/match/botPrtsItems.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import { ANCHOR_POLICY, HYPER_POLICY, SUPPORT_POLICY } from '../../server/match/botPrtsPolicy.js';
import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { COMBAT_ITEM_CATEGORIES, itemWorthOnBoard } from '../../server/match/botPrtsTraits.js';
import { drainPerSecond } from '../../server/match/botPrtsKnockouts.js';
import { give, legalTileFor, makeMatch } from './harness.js';

const SP_ITEM = 'chess_item_3_05_e_a';
const SURVIVAL_ITEM = 'chess_item_4_02_e_a';
const ON_HIT_ITEM = 'chess_item_2_03_e_a';
const ON_HIT_T4_ITEM = 'chess_item_4_03_e_a';
const SET_ITEM = 'chess_item_5_09_e_a';
const SIG_LATERANO = 'chess_item_6_02_e_a';
const DRAIN_ITEM = 'chess_item_1_05_e_a';
const EMBLEM_LATERANO = 'chess_item_4_08_e_a';
const EMBLEM_YAN = 'chess_item_3_04_e_a';
const MORPH = 'chess_item_6_09_e_a';

const LATERANO_DPS = 'chess_char_1_01_a';
const NON_LATERANO_DPS = 'chess_char_1_07_a';
const YAN_DPS = 'chess_char_1_03_a';
const YAN_2 = 'chess_char_2_04_a';
const MELEE_BLOCKER = 'chess_char_1_02_a';
const HEALER = 'chess_char_2_02_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function runGen(gen) {
  let r;
  do r = gen.next();
  while (!r.done);
  return r.value;
}

function makeSeat(seed, { round = 6, level = 5, funds = 14, lp = 30, role = 'anchor', focus = null } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const { m } = h;
  const ps = m.order[0];
  m.round = round;
  m.disabledBonds = [];
  ps.bandId = 'band_justin';
  ps.lp = lp;
  for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.shop.level = level;
  ps.shop.upgradePrice = 10;
  ps.shop.freeRefreshes = 0;
  ps.funds = funds;
  const st = prtsState(ps);
  st.role = role;
  st.focus = focus;
  st.seconds = [];
  st.foresight = true;
  ps.recompute();
  return { h, m, ps, gd: m.gd, st };
}

function giveItem(ps, itemId) {
  const i = ps.hand.findIndex((x) => x == null);
  assert.ok(i >= 0, 'no free hand slot for item');
  const piece = ps.newPiece('item', itemId);
  ps.hand[i] = piece;
  ps.recompute();
  return piece;
}

function deploy(m, ps, chessId) {
  const tile = legalTileFor(m, ps, chessId);
  assert.ok(tile, `no legal tile for ${chessId}`);
  return give(m, ps, chessId, 'board', tile);
}

function setShop(gd, ps, slots) {
  ps.shop.slots = slots.map((s) => (
    s.kind === 'item'
      ? { kind: 'item', id: s.id, basePrice: s.price ?? gd.itemPrice(s.id), sold: false, frozen: false }
      : { kind: 'chess', id: s.id, basePrice: s.price ?? gd.chessPrice(s.id), sold: false, frozen: false }
  ));
}

test('combatGearPolicy differentiates Anchor/Support from Hyper R4-R8 and converges at R9+', () => {
  assert.ok(ANCHOR_POLICY instanceof PrtsAnchorPolicy);
  assert.ok(ANCHOR_POLICY instanceof PrtsRoleBase);
  assert.ok(SUPPORT_POLICY instanceof PrtsSupportPolicy);
  assert.ok(HYPER_POLICY instanceof PrtsHyperPolicy);

  for (const r of [4, 5, 6, 8]) {
    assert.deepEqual(ANCHOR_POLICY.combatGearPolicy({ round: r }, {}), {
      minRound: 4,
      allowLooseInBuyLoop: true,
      looseReserve: 2,
      minTier: 1,
    });
    assert.deepEqual(SUPPORT_POLICY.combatGearPolicy({ round: r }, {}), {
      minRound: 4,
      allowLooseInBuyLoop: true,
      looseReserve: 2,
      minTier: 1,
    });
    assert.deepEqual(HYPER_POLICY.combatGearPolicy({ round: r }, {}), {
      minRound: 6,
      allowLooseInBuyLoop: false,
      looseReserve: 6,
      minTier: 4,
    });
  }

  for (const r of [9, 10, 13]) {
    assert.deepEqual(HYPER_POLICY.combatGearPolicy({ round: r }, {}), {
      minRound: 4,
      allowLooseInBuyLoop: true,
      looseReserve: 2,
      minTier: 1,
    });
  }
});

test('COMBAT_ITEM_CATEGORIES includes BOND_SIGNATURE and itemWorthOnBoard enforces requiresBondId', () => {
  assert.ok(COMBAT_ITEM_CATEGORIES.includes('BOND_SIGNATURE'));

  const { m, ps, gd } = makeSeat(101, { round: 10, level: 6, funds: 12 });
  deploy(m, ps, NON_LATERANO_DPS);
  const ctxWithout = buildContext(m, ps);
  assert.equal(itemWorthOnBoard(m, ps, ctxWithout, SIG_LATERANO), 0);

  deploy(m, ps, LATERANO_DPS);
  const ctxWith = buildContext(m, ps);
  assert.equal(itemWorthOnBoard(m, ps, ctxWith, SIG_LATERANO), gd.itemPrice(SIG_LATERANO));
});

test('scoreCombatShopItem scores SP, SURVIVAL, ON_HIT, SET, BOND_SIGNATURE and gates HP-drain safely', () => {
  const { m, ps, gd } = makeSeat(102, { round: 10, level: 6, funds: 16, lp: 40, focus: 'lateranoShip' });
  const blocker = deploy(m, ps, MELEE_BLOCKER);
  const dps = deploy(m, ps, LATERANO_DPS);

  const sp = scoreCombatShopItem(m, ps, gd.item(SP_ITEM));
  assert.ok(sp && sp.carrier && sp.planScore >= 10 && sp.planScore <= 34);

  const survHealthy = scoreCombatShopItem(m, ps, gd.item(SURVIVAL_ITEM));
  assert.ok(survHealthy && survHealthy.carrier.uid === blocker.uid);
  ps.lp = 18;
  const survBleeding = scoreCombatShopItem(m, ps, gd.item(SURVIVAL_ITEM));
  assert.ok(survBleeding && survBleeding.planScore > survHealthy.planScore);
  ps.lp = 40;

  const onHit = scoreCombatShopItem(m, ps, gd.item(ON_HIT_ITEM));
  assert.ok(onHit && onHit.planScore >= 10 && onHit.planScore <= 34);

  const setItem = scoreCombatShopItem(m, ps, gd.item(SET_ITEM));
  assert.ok(setItem && setItem.planScore >= 10 && setItem.planScore <= 34);

  const sig = scoreCombatShopItem(m, ps, gd.item(SIG_LATERANO));
  assert.ok(sig && sig.carrier.uid === dps.uid && sig.planScore >= 10 && sig.planScore <= 34);

  // Drain item without Resilient stacker and without healer must return null
  const drainRec = gd.item(DRAIN_ITEM);
  assert.ok(drainPerSecond(drainRec) > 0);
  assert.equal(scoreCombatShopItem(m, ps, drainRec), null);

  // Adding a healer unlocks drain item ONLY for non-healer combat carriers
  const healer = deploy(m, ps, HEALER);
  const drainWithHealer = scoreCombatShopItem(m, ps, drainRec);
  assert.ok(drainWithHealer && drainWithHealer.carrier.uid !== healer.uid);
});

test('findBestPrtsShopItem follows role combatGearPolicy: Anchor R4 buys, Hyper R5 holds loose T2/T3, Hyper R10 buys', () => {
  const anchor = makeSeat(103, { round: 4, level: 4, funds: 12, role: 'anchor', focus: 'lateranoShip' });
  deploy(anchor.m, anchor.ps, LATERANO_DPS);
  setShop(anchor.gd, anchor.ps, [{ kind: 'item', id: SP_ITEM, price: 2 }]);
  const anchorPick = findBestPrtsShopItem(anchor.m, anchor.ps, { allowLooseCombatGear: true });
  assert.ok(anchorPick && anchorPick.slotIdx === 0);

  const hyperR5 = makeSeat(104, { round: 5, level: 4, funds: 12, role: 'hyper', focus: 'lateranoShip' });
  deploy(hyperR5.m, hyperR5.ps, LATERANO_DPS);
  setShop(hyperR5.gd, hyperR5.ps, [{ kind: 'item', id: ON_HIT_ITEM, price: 2 }]);
  const hyperR5Pol = HYPER_POLICY.combatGearPolicy(hyperR5.m, hyperR5.ps);
  assert.equal(findBestPrtsShopItem(hyperR5.m, hyperR5.ps, { allowLooseCombatGear: hyperR5Pol.allowLooseInBuyLoop }), null);

  const hyperR10 = makeSeat(105, { round: 10, level: 6, funds: 12, role: 'hyper', focus: 'lateranoShip' });
  deploy(hyperR10.m, hyperR10.ps, LATERANO_DPS);
  setShop(hyperR10.gd, hyperR10.ps, [{ kind: 'item', id: ON_HIT_T4_ITEM, price: 2 }]);
  const hyperR10Pol = HYPER_POLICY.combatGearPolicy(hyperR10.m, hyperR10.ps);
  const hyperR10Pick = findBestPrtsShopItem(hyperR10.m, hyperR10.ps, { allowLooseCombatGear: hyperR10Pol.allowLooseInBuyLoop });
  assert.ok(hyperR10Pick && hyperR10Pick.slotIdx === 0);
});

test('prtsSpendPlan scores a live combat item and prtsBuyLoopSteps buys it without calling gd.chess()', () => {
  const { m, ps, gd } = makeSeat(106, { round: 10, level: 6, funds: 10, role: 'anchor', focus: 'lateranoShip' });
  deploy(m, ps, MELEE_BLOCKER);
  deploy(m, ps, LATERANO_DPS);
  setShop(gd, ps, [{ kind: 'item', id: SET_ITEM, price: 3 }]);
  const ctx = buildContext(m, ps);
  const plan = prtsSpendPlan(m, ps, ctx, { maxDepth: 0 });
  assert.ok(plan.buys.includes(0), `expected SET item slot 0 in plan.buys, got ${JSON.stringify(plan)}`);
  assert.ok(plan.held >= 3);

  const origChess = gd.chess.bind(gd);
  const badChessIds = [];
  gd.chess = (id) => {
    const caller = new Error().stack?.split('\n')[2] || '';
    if (String(id).startsWith('chess_item_') && caller.includes('botPrtsEconomy.js')) {
      badChessIds.push(id);
    }
    return origChess(id);
  };
  try {
    runGen(prtsBuyLoopSteps(m, ps, { foresight: true, maxRefreshes: 0 }));
  } finally {
    gd.chess = origChess;
  }
  assert.deepEqual(badChessIds, []);
  const ownsSetItem = [...ps.hand, ...(ps.temp || []), ...ps.allChess().flatMap((c) => c.items || [])]
    .some((p) => p?.kind === 'item' && p.id === SET_ITEM);
  assert.equal(ownsSetItem, true);
});

test('equipRemainingPrtsItems releases Focus Emblem when no morph/DIY exists or tier rises, holds at R10 with morph', () => {
  // Case A: R12, no morph, no shop morph, no staged DIY -> equip Focus Emblem instead of stranding on bench
  const noMorph = makeSeat(107, { round: 12, level: 6, funds: 10, focus: 'yanShip' });
  deploy(noMorph.m, noMorph.ps, LATERANO_DPS);
  giveItem(noMorph.ps, EMBLEM_YAN);
  equipPrtsItemsFull(noMorph.m, noMorph.ps);
  const strandedNoMorph = noMorph.ps.hand.some((p) => p?.kind === 'item' && p.id === EMBLEM_YAN);
  assert.equal(strandedNoMorph, false);

  // Case B: R10 with a Damazti morph in shop -> hold 1 Focus Emblem when equipping does not raise a bond tier
  const withMorph = makeSeat(108, { round: 10, level: 6, funds: 10, focus: 'yanShip' });
  deploy(withMorph.m, withMorph.ps, LATERANO_DPS);
  setShop(withMorph.gd, withMorph.ps, [{ kind: 'item', id: MORPH, price: 3 }]);
  giveItem(withMorph.ps, EMBLEM_YAN);
  equipPrtsItemsFull(withMorph.m, withMorph.ps);
  const heldWithMorph = withMorph.ps.hand.some((p) => p?.kind === 'item' && p.id === EMBLEM_YAN);
  assert.equal(heldWithMorph, true);

  // Case C: R10 with a Damazti morph already worn by a non-Yan carrier, so equipping the emblem immediately raises
  // the Yan bond tier (2 -> 3, tier 0 -> 1) -> equip now instead of holding
  const tierUp = makeSeat(109, { round: 10, level: 6, funds: 10, focus: 'yanShip' });
  deploy(tierUp.m, tierUp.ps, YAN_DPS);
  deploy(tierUp.m, tierUp.ps, YAN_2);
  const morphedCarrier = deploy(tierUp.m, tierUp.ps, LATERANO_DPS);
  morphedCarrier.items = [tierUp.ps.newPiece('item', MORPH, { poolCopies: 0 })];
  setShop(tierUp.gd, tierUp.ps, [{ kind: 'item', id: MORPH, price: 3 }]);
  giveItem(tierUp.ps, EMBLEM_YAN);
  equipPrtsItemsFull(tierUp.m, tierUp.ps);
  const equippedTierUp = tierUp.ps.allChess().some((c) => (c.items || []).some((it) => it.id === EMBLEM_YAN));
  assert.equal(equippedTierUp, true);

  // Verify non-focus emblem is unaffected
  const other = makeSeat(110, { round: 10, level: 6, funds: 10, focus: 'yanShip' });
  deploy(other.m, other.ps, YAN_DPS);
  giveItem(other.ps, EMBLEM_LATERANO);
  equipPrtsItemsFull(other.m, other.ps);
  assert.equal(other.ps.allChess().some((c) => (c.items || []).some((it) => it.id === EMBLEM_LATERANO)), true);
});

test('equipRemainingPrtsItems refuses to equip an HP-drain item when no healer or Resilient stacker is on board', () => {
  const noHealer = makeSeat(111, { round: 8, level: 5, funds: 10, focus: 'lateranoShip' });
  deploy(noHealer.m, noHealer.ps, LATERANO_DPS);
  giveItem(noHealer.ps, DRAIN_ITEM);
  equipPrtsItemsFull(noHealer.m, noHealer.ps);
  const equippedNoHealer = noHealer.ps.allChess().some((c) => (c.items || []).some((it) => it.id === DRAIN_ITEM));
  assert.equal(equippedNoHealer, false);

  const withHealer = makeSeat(112, { round: 8, level: 5, funds: 10, focus: 'lateranoShip' });
  const dps = deploy(withHealer.m, withHealer.ps, LATERANO_DPS);
  const healer = deploy(withHealer.m, withHealer.ps, HEALER);
  giveItem(withHealer.ps, DRAIN_ITEM);
  equipPrtsItemsFull(withHealer.m, withHealer.ps);
  assert.equal((dps.items || []).some((it) => it.id === DRAIN_ITEM), true);
  assert.equal((healer.items || []).some((it) => it.id === DRAIN_ITEM), false);
});
