// PRTS buying rules from the owner's review of the recorded seed-42 match (crew-docs/PRTS-playbook.md rows 6b, 6d, 6h,
// 6h2, 6o, 6p): no refresh she cannot use, the alliance coin with the last fund, foresight before spending, no
// buy-and-sell without a payoff, and a stack source valued by the alliance it feeds.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContext,
  findCycleCandidate,
  prtsBuyLoopSteps,
  prtsBuyScore,
  prtsSpendDown,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import { useImmediateConsumables } from '../../server/match/botPrtsItems.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

// operators by id (appellations from data/i18n/en.json)
const GRAIN_BUDS = 'chess_char_2_04_a'; // Yan, Agile; garrison_31_a stacks an active Yan only
const GREYY = 'chess_char_1_14_a'; // Agile
const ARCHETTO = 'chess_char_3_21_a'; // Laterano, Agile; garrison_150_a: +3 stacks each prep
const SWIRE_WIT = 'chess_char_3_04_a'; // Swire the Elegant Wit: Yan, Investor
const PROVENCE = 'chess_char_1_07_a'; // Siracusa; garrison_113_a: a free refresh on gain
const COIN = 'chess_item_1_03_e_a'; // the alliance coin: price 1, destroyed on equip for 1 fund

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function runGen(gen) {
  let r;
  do r = gen.next();
  while (!r.done);
  return r.value;
}

/** A co-op ABYSS match of PRTS seats with seat 0 emptied and set to `round` / `level` (no pieces, no offers). */
function seat(seed, { round, level, funds }) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  p0.bandId = 'band_justin';
  p0.lp = 25;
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
  // the shop at this level: chess slots, then the equipment slot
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
  // fillers no rule here cares about: operators with copies left whose traits act only in battle (no prep, gain,
  // sale or price trait), outside Agile, Yan and Investor
  const quiet = (id) => (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
    && !(gd.chess(id)?.bonds || []).some((b) => ['skillfulShip', 'yanShip', 'investShip'].includes(b));
  const plainTier = (tier) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier && !gd.isGolden(id)
    && !gd.chess(id)?.diyFor && quiet(id) && h.m.pool.left(gd.baseIdOf(id)) >= 3);
  return { h, gd, p0, slot, setShop, field, plainTier };
}

test('PRTS buying: a free refresh is kept when the next shop holds nothing she can pay for (row 6b)', () => {
  const { h, gd, p0, setShop, plainTier } = seat(20001, { round: 2, level: 1, funds: 0 });
  try {
    setShop([]);
    p0.shop.freeRefreshes = 1;
    const { chess, item } = gd.shopSlots(1);
    const fillers = plainTier(1).slice(0, chess);
    h.m.test = true;
    p0._testShopNext = [...fillers.map((id) => ({ kind: 'chess', id })),
      ...Array.from({ length: item }, () => ({ kind: 'item', id: COIN }))];
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false }));
    assert.equal(p0.shop.freeRefreshes, 1, 'the free refresh carries over to the next prep');
    assert.ok(p0._testShopNext, 'the next shop was not rolled');

    // the same seat, but the next shop shows the third copy of a pair she holds: worth a free refresh to freeze it.
    // At shop level 1 a pair is held for a higher level (row 6e, prtsHoldMerge) unless the seat is in danger, so the
    // seat is put at the danger line, where the merge is taken at once.
    p0.lp = 14;
    const pair = fillers[0];
    give(h.m, p0, pair, 'hand');
    give(h.m, p0, pair, 'hand');
    p0.recompute();
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false }));
    assert.equal(p0.shop.freeRefreshes, 0, 'the free refresh is spent to reach a shop worth freezing');
    assert.ok(p0.shop.slots.some((s) => s?.id === pair), 'the merge copy is in the shop');
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: the last fund buys the alliance coin, kept for the next prep (row 6d)', () => {
  const { h, p0, setShop, field } = seat(20002, { round: 4, level: 2, funds: 1 });
  try {
    field([GREYY]);
    setShop([], COIN);
    prtsSpendDown(h.m, p0);
    const coin = p0.hand.find((q) => q?.kind === 'item' && q.id === COIN);
    assert.ok(coin, 'the coin is in the hand');
    assert.equal(p0.funds, 0);
    useImmediateConsumables(h.m, p0);
    assert.ok(p0.find(coin.uid), 'not cracked in the prep that bought it');
    h.m.round += 1;
    useImmediateConsumables(h.m, p0);
    assert.equal(p0.find(coin.uid), null, 'cracked at the next prep');
    assert.equal(p0.funds, 1, 'its fund comes back');
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: foresight keeps 4 funds for Archetto one refresh away over a second Grain Buds (row 6o)', () => {
  const { h, gd, p0, slot, setShop, field, plainTier } = seat(20003, { round: 6, level: 3, funds: 4 });
  try {
    field([GRAIN_BUDS, GREYY]);
    assert.ok(p0.bonds.skillfulShip?.active, 'Agile is active');
    assert.ok(!p0.bonds.yanShip?.active, 'Yan is not');
    setShop([GRAIN_BUDS]);
    const { chess, item } = gd.shopSlots(3);
    const junk = plainTier(2).filter((id) => !(gd.chess(id).bonds || []).includes('skillfulShip'));
    const next = [ARCHETTO, ...junk.slice(0, chess - 1)];
    const shops = [{ step: 1, slots: [...next.map((id) => slot('chess', id)), ...Array.from({ length: item }, () => null)] }];

    const ctx = buildContext(h.m, p0);
    const plan = prtsSpendPlan(h.m, p0, ctx, { shops });
    assert.equal(plan.horizon, 1, `the plan refreshes once: ${JSON.stringify(plan)}`);
    assert.deepEqual(plan.buys, [], 'and buys nothing from this shop');

    // the live loop: the next refresh shows exactly that shop (a test match's queued shop, which the peek reads too)
    h.m.test = true;
    p0._testShopNext = [...next.map((id) => ({ kind: 'chess', id })), ...Array.from({ length: item }, () => ({ kind: 'item', id: COIN }))];
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false }));
    const owned = p0.allChess().map((q) => gd.baseIdOf(q.id));
    assert.ok(owned.includes(ARCHETTO), `Archetto is bought: ${owned.join(' ')}`);
    assert.equal(owned.filter((id) => id === GRAIN_BUDS).length, 1, 'no second Grain Buds');
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: no buy-and-sell for a free refresh alone; Investor makes it pay (rows 6h, 6h2)', () => {
  const { h, p0, setShop } = seat(20004, { round: 3, level: 1, funds: 6 });
  try {
    setShop([PROVENCE]);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), -1, 'Provence is not cycled');
    p0.bonds.investShip = { count: 2, active: true, tier: 1, layers: 0 };
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'under Investor her free refresh doubles');
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: a stack source for an active alliance with no source outscores a plain unit (rows 6j, 6p)', () => {
  const { h, gd, p0, field, plainTier } = seat(20005, { round: 6, level: 3, funds: 9 });
  try {
    field([GRAIN_BUDS, GREYY]);
    const ctx = buildContext(h.m, p0);
    const archetto = prtsBuyScore(h.m, p0, ARCHETTO, ctx);
    const swire = prtsBuyScore(h.m, p0, SWIRE_WIT, ctx);
    const plain = plainTier(3).filter((id) => gd.chessPrice(id) === gd.chessPrice(ARCHETTO));
    assert.ok(plain.length, 'a plain tier 3 operator');
    const plainBest = Math.max(...plain.map((id) => prtsBuyScore(h.m, p0, id, ctx)));
    assert.ok(archetto > swire, `Archetto ${archetto} over Swire the Elegant Wit ${swire}`);
    assert.ok(archetto > plainBest, `Archetto ${archetto} over every plain tier 3 (best ${plainBest})`);

    // the loop's own pick with funds for one of the two (the round 6 shop of the recording)
    p0.funds = 3;
    const { chess, item } = gd.shopSlots(3);
    p0.shop.slots = [
      ...[SWIRE_WIT, ARCHETTO].concat(Array(chess).fill(null)).slice(0, chess).map((id) => (id ? {
        kind: 'chess', id, basePrice: gd.chessPrice(id), frozen: false, sold: false,
      } : null)),
      ...Array.from({ length: item }, () => null),
    ];
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false, foresight: false }));
    const owned = p0.allChess().map((q) => gd.baseIdOf(q.id));
    assert.ok(owned.includes(ARCHETTO) && !owned.includes(SWIRE_WIT), `she buys Archetto: ${owned.join(' ')}`);
  } finally {
    h.m.dispose();
  }
});
