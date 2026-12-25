// PRTS tempo rules from the owner's review of the recorded seed-42 match (crew-docs/PRTS-playbook.md rows 6e, 6f, 6i):
// the Justin Jr. savings pot held for the golden merge and opened on a payout worth it, pairs held until the shop level
// makes the merge reward worth it, the Simple Communicator used for its read result, and the stack item list.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { prtsBuyFrozenTargets, prtsBuyLoopSteps, prtsMaybeFreeze, prtsNativeSellJunk } from '../../server/match/botPrtsEconomy.js';
import { scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import {
  equipPrtsItemsFull,
  findBestPrtsShopItem,
  peekRandomCoin,
  peekSameBondResult,
  useImmediateConsumables,
} from '../../server/match/botPrtsItems.js';
import { prtsResolveTemp } from '../../server/match/botPrtsPrepEnd.js';
import { PRTS_STACK_ITEMS, prtsHoldMerge } from '../../server/match/botPrtsMacro.js';
import { createRng } from '../../server/sim/rng.js';
import { DATA, give, giveItem, legalTileFor, makeMatch } from './harness.js';

const POT = 'chess_item_3_12_e_a'; // Knightly Savings pot: 1-6 funds on equip; two merge into chess_item_3_12_e_b (2-12)
const GOLDEN_POT = 'chess_item_3_12_e_b';
const COMMUNICATOR = 'chess_item_2_06_e_a'; // Simple Communicator: an operator sharing an alliance with the carrier
const LAPPLAND = 'chess_char_2_16_a'; // Siracusa only
const PROVENCE = 'chess_char_1_07_a'; // Siracusa only
const GREYY = 'chess_char_1_14_a'; // price 2, sells for 1, +1 fund at the next prep on sale (garrison_67_a)
const ARCHETTO = 'chess_char_3_21_a'; // Laterano, Agile; garrison_150_a: +3 stacks to her active alliances each prep
const PAGER = 'chess_item_4_01_e_a'; // the paging module, price 4

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function runGen(gen) {
  let r;
  do r = gen.next();
  while (!r.done);
  return r.value;
}

/** A co-op ABYSS match of PRTS seats with seat 0 (Justin Jr.) emptied and set to `round` / `level`. */
function seat(seed, { round, level, funds }) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  p0.bandId = 'band_justin';
  p0.lp = 23;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = level;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  p0.funds = funds;
  const slot = (kind, id) => (id ? {
    kind, id, basePrice: kind === 'chess' ? gd.chessPrice(id) : gd.itemPrice(id), frozen: false, sold: false,
  } : null);
  const setShop = (chessIds = [], itemId = null) => {
    const { chess, item } = gd.shopSlots(level);
    p0.shop.slots = [
      ...Array.from({ length: chess }, (_, i) => slot('chess', chessIds[i] ?? null)),
      ...Array.from({ length: item }, () => slot('item', itemId)),
    ];
    p0.shop.layout = { chess, item };
  };
  const field = (ids) => {
    for (const id of ids) give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
    p0.recompute();
  };
  return { h, gd, p0, setShop, field };
}

/** The first meta stream seed from 1 whose next random-coin draw for `rec` satisfies `ok`. */
function metaSeedWhere(m, rec, ok) {
  for (let s = 1; s < 500; s++) {
    m.rngMeta = createRng(s);
    if (ok(peekRandomCoin(m, rec))) return s;
  }
  throw new Error('no seed');
}

test('PRTS tempo: the round 1 savings pot waits for the round 4 pot and merges into the golden pot (row 6f)', () => {
  const { h, gd, p0, field } = seat(30001, { round: 1, level: 1, funds: 3 });
  try {
    field([PROVENCE]); // a carrier: an equipment item is used on an operator
    giveItem(h.m, p0, POT);
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.funds, 3, 'the round 1 pot is not opened');
    assert.ok(p0.hand.some((q) => q?.id === POT), 'it stays in the hand');

    // round 4: the strategy's second pot merges with it on arrival (player/acquire.js acquireItem)
    h.m.round = 4;
    p0.acquireItem(POT, { source: 'band', requirePool: false });
    const golden = p0.hand.find((q) => q?.id === GOLDEN_POT);
    assert.ok(golden, 'the two pots made the golden pot');

    // a low read is kept for a later prep; a read at the mean or above is taken, and pays exactly what was read
    const rec = gd.item(GOLDEN_POT);
    p0.shop.upgradePrice = 99;
    metaSeedWhere(h.m, rec, (v) => v < 7);
    useImmediateConsumables(h.m, p0);
    assert.ok(p0.find(golden.uid), 'a payout under the mean (2-12: 7) is not taken');
    metaSeedWhere(h.m, rec, (v) => v >= 7);
    const read = peekRandomCoin(h.m, rec);
    const before = p0.funds;
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(golden.uid), null, 'a payout at the mean or above is taken');
    assert.equal(p0.funds - before, read, 'the read payout is the paid one');
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: a held golden pot opens for a level-up it pays for, and after two rounds at the latest (row 6f)', () => {
  const { h, gd, p0, field } = seat(30002, { round: 4, level: 2, funds: 2 });
  try {
    field([PROVENCE]);
    const rec = gd.item(GOLDEN_POT);
    const golden = giveItem(h.m, p0, GOLDEN_POT);
    metaSeedWhere(h.m, rec, (v) => v >= 3 && v < 7);
    p0.shop.upgradePrice = 5;
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(golden.uid), null, 'a payout that reaches the level-up is taken');

    const second = giveItem(h.m, p0, GOLDEN_POT);
    p0.shop.upgradePrice = 99;
    metaSeedWhere(h.m, rec, (v) => v < 7);
    useImmediateConsumables(h.m, p0);
    assert.ok(p0.find(second.uid), 'held at round 4');
    h.m.round = 6;
    metaSeedWhere(h.m, rec, (v) => v < 7);
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(second.uid), null, 'opened two rounds later whatever the read');
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: a seat in danger opens the savings pot at once (row 6f)', () => {
  const { h, p0, field } = seat(30003, { round: 1, level: 1, funds: 0 });
  try {
    field([PROVENCE]);
    p0.lp = 10;
    const pot = giveItem(h.m, p0, POT);
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(pot.uid), null, 'opened');
    assert.ok(p0.funds >= 1 && p0.funds <= 6, `1-6 funds: ${p0.funds}`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: a pair is held at shop level 1 and merged from level 3 or in danger (row 6e)', () => {
  for (const [level, lp, merges] of [[1, 23, false], [3, 23, true], [1, 12, true]]) {
    const { h, gd, p0, setShop, field } = seat(30010 + level + lp, { round: 3, level, funds: 6 });
    try {
      p0.lp = lp;
      field([PROVENCE]);
      give(h.m, p0, PROVENCE, 'hand');
      p0.recompute();
      setShop([PROVENCE]);
      assert.equal(prtsHoldMerge(h.m, p0, PROVENCE), !merges, `hold at level ${level}, LP ${lp}`);
      runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false, foresight: false }));
      const elite = p0.allChess().some((q) => gd.baseIdOf(q.id) === PROVENCE && gd.isGolden(q.id));
      assert.equal(elite, merges, `level ${level}, LP ${lp}: ${merges ? 'merged' : 'the third copy left in the shop'}`);
    } finally {
      h.m.dispose();
    }
  }
});

test('PRTS tempo: the Communicator on a single-alliance focus carrier is bought and gives what was read (row 6i)', () => {
  const { h, gd, p0, setShop, field } = seat(30020, { round: 2, level: 2, funds: 4 });
  try {
    field([LAPPLAND]);
    p0.botStrategyState.prts.focus = 'siracusaShip';
    setShop([], COMMUNICATOR);
    const lapp = [...p0.board.values()].find((q) => q?.id === LAPPLAND);
    // a meta stream whose read for Lappland is a Siracusa member she lacks
    for (let s = 1; ; s++) {
      h.m.rngMeta = createRng(s);
      const id = peekSameBondResult(h.m, p0, lapp);
      if (id && gd.baseIdOf(id) !== LAPPLAND) break;
    }
    const read = peekSameBondResult(h.m, p0, lapp);
    assert.ok(gd.chess(read).bonds.includes('siracusaShip'), 'a single-alliance carrier reads a member of that alliance');
    const best = findBestPrtsShopItem(h.m, p0);
    assert.ok(best && p0.shop.slots[best.slotIdx].id === COMMUNICATOR, 'bought at round 2 for a focus member');
    assert.ok(p0.buy(best.slotIdx).ok);
    useImmediateConsumables(h.m, p0);
    assert.ok(!p0.hand.some((q) => q?.id === COMMUNICATOR), 'used');
    assert.ok(p0.allChess().some((q) => q.id === read), `the read operator ${read} is gained`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: a Communicator whose read gives nothing to the plan is kept for a later shop (row 6i)', () => {
  const { h, gd, p0, field } = seat(30021, { round: 2, level: 2, funds: 0 });
  try {
    field([LAPPLAND]);
    p0.botStrategyState.prts.focus = 'yanShip';
    const lapp = [...p0.board.values()].find((q) => q?.id === LAPPLAND);
    for (let s = 1; ; s++) {
      h.m.rngMeta = createRng(s);
      const id = peekSameBondResult(h.m, p0, lapp);
      if (id && gd.baseIdOf(id) !== LAPPLAND) break;
    }
    const comm = giveItem(h.m, p0, COMMUNICATOR);
    useImmediateConsumables(h.m, p0);
    assert.ok(p0.find(comm.uid), 'kept: an off-plan single is worth less than holding it');
    h.m.round = 4;
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(comm.uid), null, 'used two rounds later at the latest');
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: the stack item list holds only items that give stacks (row 6i)', () => {
  for (const id of PRTS_STACK_ITEMS) {
    const keys = (DATA.items[id]?.buffs || []).map((b) => b.key);
    assert.deepEqual(keys, ['use_equip_reward_char_chess_bond_layer'], `${id} gives stacks`);
  }
});

test('PRTS tempo: after the spend-down the item pass opens no pot, on Justin Jr. or any seat (row 6f follow-up)', () => {
  const { h, gd, p0, field } = seat(30030, { round: 1, level: 1, funds: 0 });
  try {
    field([PROVENCE]);
    const pot = giveItem(h.m, p0, POT);
    prtsMaybeFreeze(h.m, p0); // the step after the spend-down: this prep spends nothing more
    equipPrtsItemsFull(h.m, p0);
    assert.ok(p0.find(pot.uid), 'the round 1 pot survives the prep-end item pass');

    // another strategy: the pot waits for the next prep instead of paying funds the prep end takes
    p0.bandId = 'band_mlyss';
    equipPrtsItemsFull(h.m, p0);
    assert.ok(p0.find(pot.uid), 'kept after the spending on a seat with no pot plan too');
    assert.equal(p0.funds, 0);
    h.m.round = 2;
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(pot.uid), null, 'opened at the next prep, before its buys');
    assert.ok(p0.funds >= 1 && p0.funds <= 6, `its funds: ${p0.funds}`);
    assert.ok(gd.item(POT));
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: the prep end never destroys a pot to make room (row 6f follow-up)', () => {
  const { h, p0 } = seat(30031, { round: 2, level: 1, funds: 0 });
  try {
    // a hand of nine paging modules (price 4) and a pot (price 3); a pot waits in the temp row
    for (let i = 0; i < 9; i++) giveItem(h.m, p0, PAGER);
    const held = giveItem(h.m, p0, POT);
    const late = giveItem(h.m, p0, POT, 'temp');
    prtsResolveTemp(h.m, p0);
    assert.ok(p0.find(held.uid) || p0.hand.some((q) => q?.id === GOLDEN_POT), 'the hand pot is not the junk');
    assert.ok(p0.find(late.uid) || p0.hand.some((q) => q?.id === GOLDEN_POT), 'the temp pot gets a hand slot');
    assert.ok(p0.tempEmpty, 'the temp row is empty');
  } finally {
    h.m.dispose();
  }
});

// Row 6h3 (trait reader): Investor repeats only obtain traits (server/match/effectsMeta.js investRepeat: hook onGain),
// and Greyy's is a sale trait (garrison_67_a SERVER_CHESS_SOLD), so under Investor he still breaks even at price 2.
test('PRTS tempo: Greyy is cycled at price 1, not at price 2 even under Investor (rows 6h, 6h2, 6h3)', () => {
  const { h, gd, p0, setShop } = seat(30032, { round: 5, level: 2, funds: 6 });
  try {
    setShop([GREYY]);
    const slot = p0.shop.slots[0];
    assert.equal(p0.priceOf(slot), 2);
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 1, 0), -1, 'price 2, no Investor: break-even, no cycle');
    p0.bonds.investShip = { count: 3, active: true, tier: 1, layers: 0 };
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 2, 0), -1, 'under Investor still break-even: the sale is not repeated');
    delete p0.bonds.investShip;
    slot.basePrice = 1; // the price a discount leaves (e.g. Foresight's 150 stacks, data/bonds.json visiShip layer2)
    assert.equal(p0.priceOf(slot), 1);
    assert.ok(scoreCycleShopSlot(h.m, p0, gd, slot, 1, 0) > 0, 'price 1: 1 fund of profit, cycled');
  } finally {
    h.m.dispose();
  }
});

/** A shop level 3 seat (her merges are not held there) with a pair of `id`, one on the board and one in the hand. */
function pairSeat(seed, id, { round, funds }) {
  const s = seat(seed, { round, level: 3, funds });
  s.field([id]);
  give(s.h.m, s.p0, id, 'hand');
  s.p0.recompute();
  s.setShop([id]);
  return s;
}

test('PRTS freeze: an unaffordable third copy is frozen, and the next prep buys it first (the stuck-shop report)', () => {
  // Lappland (tier 2, price 3): funds 1 now, the round 4 income (gamedata.js income: min(3 + r, 12) = 7) pays it
  const { h, gd, p0 } = pairSeat(30040, LAPPLAND, { round: 3, funds: 1 });
  try {
    assert.equal(prtsHoldMerge(h.m, p0, LAPPLAND), false, 'level 3: the merge is not held');
    prtsMaybeFreeze(h.m, p0);
    assert.equal(p0.shop.frozen, true, 'frozen for the copy she cannot pay now');
    assert.deepEqual(p0.botStrategyState.prts.freeze.ids, [LAPPLAND]);

    // the next round start keeps the frozen card and unfreezes the shop (player/round.js startRound)
    h.m.round = 4;
    p0.startRound(4);
    assert.equal(p0.shop.frozen, false);
    assert.equal(p0.shop.slots[0].id, LAPPLAND, 'the card was kept');
    assert.equal(prtsBuyFrozenTargets(h.m, p0), 1, 'bought first');
    assert.ok(p0.allChess().some((q) => gd.baseIdOf(q.id) === LAPPLAND && gd.isGolden(q.id)), 'merged');
    assert.equal(prtsBuyFrozenTargets(h.m, p0), 0, 'once per prep');
  } finally {
    h.m.dispose();
  }
});

test('PRTS freeze: never for a card the next prep cannot pay, nor for one card three preps in a row', () => {
  // the shop's prices (2-4) stay under every round's income (5 from round 2), so the card is made dearer than the round
  // 2 income here (a price rise or a withheld income would do the same)
  const a = pairSeat(30041, LAPPLAND, { round: 1, funds: 1 });
  try {
    a.p0.shop.slots[0].basePrice = a.gd.income(2) + 1;
    assert.ok(a.p0.priceOf(a.p0.shop.slots[0]) > a.gd.income(2));
    assert.equal(prtsHoldMerge(a.h.m, a.p0, LAPPLAND), false);
    prtsMaybeFreeze(a.h.m, a.p0);
    assert.equal(a.p0.shop.frozen, false, 'not frozen: the next prep could not buy it either');
  } finally {
    a.h.m.dispose();
  }

  const { h, p0 } = pairSeat(30042, LAPPLAND, { round: 3, funds: 1 });
  try {
    const frozen = [];
    for (const round of [3, 4, 5]) {
      // the same unbought copy shown again at funds 1 (each round start unfreezes the shop)
      h.m.round = round;
      p0.shop.frozen = false;
      for (const s of p0.shop.slots) if (s) s.frozen = false;
      p0.funds = 1;
      prtsMaybeFreeze(h.m, p0);
      frozen.push(p0.shop.frozen);
    }
    assert.deepEqual(frozen, [true, true, false], 'two preps in a row at most');
  } finally {
    h.m.dispose();
  }
});

test('PRTS tempo: the bench trim keeps a stack source of an active alliance whatever its tier (row 6s)', () => {
  const { h, gd, p0 } = seat(30033, { round: 6, level: 5, funds: 0 });
  try {
    p0.deployCapBonus = 2 - gd.deployCap; // two board slots
    const strong = Object.keys(DATA.chess).filter((id) => gd.isGolden(id) && gd.tierOf(id) === 4
      && !(gd.chess(id).bonds || []).some((b) => ['lateranoShip', 'skillfulShip'].includes(b))).slice(0, 2);
    for (const id of strong) give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
    const junk = Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === 1 && !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && (gd.chess(id).garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
      && !(gd.chess(id).bonds || []).some((b) => ['lateranoShip', 'skillfulShip'].includes(b))
      && h.m.pool.left(gd.baseIdOf(id)) >= 1).slice(0, 3);
    const pieces = junk.map((id) => give(h.m, p0, id, 'hand'));
    const arch = give(h.m, p0, ARCHETTO, 'hand');
    p0.recompute();
    p0.bonds.lateranoShip = { count: 2, active: true, tier: 1, layers: 0 };
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.ok(pieces.every((q) => !p0.find(q.uid)), 'the tier 1 singles outside her alliances are sold');
    assert.ok(p0.find(arch.uid), 'Archetto (tier 3 < level 5 - 1) stays: she stacks an active alliance');

    p0.bonds.lateranoShip = { count: 0, active: false, tier: 0, layers: 0 };
    p0.bonds.skillfulShip = { count: 0, active: false, tier: 0, layers: 0 };
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.equal(p0.find(arch.uid), null, 'with her alliances off she stacks nothing and goes');
  } finally {
    h.m.dispose();
  }
});
