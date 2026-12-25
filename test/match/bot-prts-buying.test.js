// PRTS buying rules from the owner's review of the recorded seed-42 match (crew-docs/PRTS-playbook.md rows 6b, 6d, 6h,
// 6h2, 6i, 6j2, 6o, 6p): no refresh she cannot use, the alliance coin with the last fund, foresight before spending, no
// buy-and-sell without a payoff, a stack source valued by the alliance it feeds, needs and readable items inside the
// spending plan, and no path that spends what the plan holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContext,
  findCycleCandidate,
  hitsFlyRec,
  isBlockerRec,
  prtsBuyLoopSteps,
  prtsBuyScore,
  prtsCurrentPlan,
  prtsFillBuySteps,
  prtsMainBuySteps,
  prtsMaybeFreeze,
  prtsNeedTerms,
  prtsPlanHold,
  prtsPlanHoldFn,
  prtsSpendDown,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import {
  buyNeededCoopHealer,
  buyPriorityMorphOrProjection,
  equipPrtsItemsFull,
  findBestPrtsShopItem,
  readItemResults,
  sustainNeedOf,
  useImmediateConsumables,
} from '../../server/match/botPrtsItems.js';
import { isTeamSustainRec, prtsLevelUp } from '../../server/match/botPrtsMacro.js';
import { levelTargetsOf } from '../../server/match/botPrtsRoles.js';
import {
  ENGINE_HORIZON_ROUNDS,
  engineGoal,
  engineLevelTarget,
  engineTarget,
} from '../../server/match/botPrtsTraits.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

// operators by id (appellations from data/i18n/en.json)
const GRAIN_BUDS = 'chess_char_2_04_a'; // Yan, Agile; garrison_31_a stacks an active Yan only
const GREYY = 'chess_char_1_14_a'; // Agile
const ARCHETTO = 'chess_char_3_21_a'; // Laterano, Agile; garrison_150_a: +3 stacks each prep
const SWIRE_WIT = 'chess_char_3_04_a'; // Swire the Elegant Wit: Yan, Investor
const PROVENCE = 'chess_char_1_07_a'; // Siracusa; garrison_113_a: a free refresh on gain
const PAPYRUS = 'chess_char_2_06_a'; // Sargon, chain healer: a team sustain unit
const COIN = 'chess_item_1_03_e_a'; // the alliance coin: price 1, destroyed on equip for 1 fund
const COMMUNICATOR = 'chess_item_2_06_e_a'; // Simple Communicator: an operator sharing an alliance with the carrier
const MORPH = 'chess_item_6_09_e_a'; // Damazti Isomorph (canGiveBond): the item pass's first priority from round 4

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

/**
 * The row 6o board (Grain Buds and Greyy fielded, round 6, shop level 3) on a team without Touch, so the co-op sustain
 * need applies: this shop shows Papyrus (a sustain unit), the next refresh Archetto and the plain cards worth least
 * on this board (no need, no Agile).
 */
function needSeat(seed, funds) {
  const s = seat(seed, { round: 6, level: 3, funds });
  const { h, gd, p0, slot, setShop, field, plainTier } = s;
  for (const q of h.m.order) if (q.bandId === 'band_amedic') q.bandId = 'band_justin';
  field([GRAIN_BUDS, GREYY]);
  setShop([PAPYRUS]);
  const { chess, item } = gd.shopSlots(3);
  const ctx = buildContext(h.m, p0);
  const worth = (id) => prtsBuyScore(h.m, p0, id, ctx);
  // no need either: not a sustain unit, not a blocker, not anti-air while the wave flies (prtsBuyScore's need terms)
  const junk = [...plainTier(1), ...plainTier(2)].filter((id) => !(gd.chess(id).bonds || []).includes('skillfulShip')
    && !isTeamSustainRec(gd.chess(id)) && !isBlockerRec(gd.chess(id)) && !(ctx.fly > 0 && hitsFlyRec(gd.chess(id))))
    .sort((a, b) => worth(a) - worth(b) || (a < b ? -1 : 1));
  const next = [ARCHETTO, ...junk.slice(0, chess - 1)];
  assert.equal(next.length, chess, 'a full next shop (a test queue fills every slot)');
  const shops = [{ step: 1, slots: [...next.map((id) => slot('chess', id)), ...Array.from({ length: item }, () => null)] }];
  const queueNext = () => {
    h.m.test = true;
    p0._testShopNext = [...next.map((id) => ({ kind: 'chess', id })),
      ...Array.from({ length: item }, () => ({ kind: 'item', id: COIN }))];
  };
  return { ...s, shops, queueNext };
}

test('PRTS buying: a healer need and Archetto one refresh away: both when funds allow, by value when not (row 6o)', () => {
  const price = (gd, id) => gd.chessPrice(id);
  // funds for Papyrus now, the refresh and Archetto
  {
    const { h, gd, p0, shops, queueNext } = needSeat(20006, 0);
    try {
      p0.funds = price(gd, PAPYRUS) + gd.refreshPrice + price(gd, ARCHETTO);
      assert.ok(sustainNeedOf(h.m, p0).wantCount >= 1, 'the field without Touch wants a sustain unit');
      const ctx = buildContext(h.m, p0);
      assert.ok(isTeamSustainRec(gd.chess(PAPYRUS)), 'Papyrus fills the need');
      // the need is counted once: the plan's term adds what prtsBuyScore's first-healer term does not already give
      assert.ok(prtsNeedTerms(h.m, p0, ctx)(PAPYRUS) >= 0 && prtsNeedTerms(h.m, p0, ctx)(ARCHETTO) === 0);
      const plan = prtsSpendPlan(h.m, p0, ctx, { shops });
      assert.deepEqual(plan.buys, [0], `Papyrus now: ${JSON.stringify(plan)}`);
      assert.equal(plan.horizon, 1, 'then the refresh to Archetto');
      assert.equal(plan.held, p0.funds, 'the plan holds every fund for those buys');
      queueNext();
      runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false }));
      const owned = p0.allChess().map((q) => gd.baseIdOf(q.id));
      assert.ok(owned.includes(PAPYRUS) && owned.includes(ARCHETTO), `both: ${owned.join(' ')}`);
    } finally {
      h.m.dispose();
    }
  }
  // funds for the refresh and Archetto only: Archetto (a stack source of an active Agile, row 6p) is worth more
  {
    const { h, gd, p0, shops, queueNext } = needSeat(20006, 0);
    try {
      p0.funds = gd.refreshPrice + price(gd, ARCHETTO);
      const ctx = buildContext(h.m, p0);
      const plan = prtsSpendPlan(h.m, p0, ctx, { shops });
      const papyrus = plan.options.find((o) => o.base === PAPYRUS);
      assert.ok(papyrus, 'Papyrus is weighed in the plan');
      assert.deepEqual(plan.buys, [], `nothing now: ${JSON.stringify(plan)}`);
      assert.equal(plan.horizon, 1);
      assert.ok(plan.total > papyrus.v, `Archetto's line ${plan.total} over Papyrus ${papyrus.v}`);
      // the healer buyer, asked first, leaves the funds the plan holds. The seat's own plan (prtsPlanHold) peeks the live
      // next shop, so the test queue that shows Archetto there goes in first (row SP17: without it that plan walked to
      // whatever the unrigged roll showed, which held every fund only by chance)
      queueNext();
      const hold = prtsPlanHoldFn(h.m, p0, { foresight: true });
      assert.equal(hold(), p0.funds);
      assert.equal(buyNeededCoopHealer(h.m, p0, { reserve: 0, hold }), false, 'no healer from the planned funds');
      runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 24, infinite: false }));
      const owned = p0.allChess().map((q) => gd.baseIdOf(q.id));
      assert.ok(owned.includes(ARCHETTO), `Archetto: ${owned.join(' ')}`);
      assert.ok(!owned.includes(PAPYRUS), 'not Papyrus');
    } finally {
      h.m.dispose();
    }
  }
});

test('PRTS buying: the Communicator on a carrier and the card it reads are one plan; the cheaper line wins (rows 6i, 6j2)', () => {
  const { h, gd, p0, slot } = seat(20007, { round: 5, level: 3, funds: 0 });
  try {
    // one carrier at a time, so the item's read result is that carrier's; the first whose result costs more than the
    // item (data/chess.json price) makes the two lines differ by price only
    const commPrice = gd.itemPrice(COMMUNICATOR);
    const carriers = Object.keys(DATA.chess).filter((id) => gd.tierOf(id) <= 2 && !gd.isGolden(id)
      && !gd.chess(id)?.diyFor && (gd.chess(id)?.bonds || []).length === 1);
    let read = null;
    for (const id of carriers) {
      give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
      p0.recompute();
      const lines = readItemResults(h.m, p0, COMMUNICATOR) || [];
      if (lines.length === 1 && gd.chessPrice(lines[0].id) > commPrice
        && gd.baseIdOf(lines[0].id) !== gd.baseIdOf(id) && gd.tierOf(lines[0].id) <= 3) {
        read = lines[0];
        break;
      }
      for (const q of p0.allChess()) p0.sell(q.uid);
    }
    assert.ok(read, 'a carrier whose read result costs more than the Communicator');
    const unitPrice = gd.chessPrice(read.id);
    const { chess, item } = gd.shopSlots(3);
    p0.shop.slots = [
      ...Array.from({ length: chess }, (_, i) => (i === 0 ? slot('chess', read.id) : null)),
      ...Array.from({ length: item }, () => slot('item', COMMUNICATOR)),
    ];
    const itemIdx = chess;
    // funds for one of the two lines
    p0.funds = unitPrice;
    const ctx = buildContext(h.m, p0);
    const plan = prtsSpendPlan(h.m, p0, ctx, { shops: [] });
    const card = plan.options.find((o) => o.idx === 0);
    const line = plan.options.find((o) => o.idx === itemIdx);
    assert.ok(card && line, `both lines in one plan: ${JSON.stringify(plan.options)}`);
    assert.equal(line.reads, read.id, 'the item line reads the operator the card shows');
    assert.equal(line.carrier, read.carrier.uid);
    assert.ok(Math.abs((line.v + commPrice) - (card.v + unitPrice)) < 1e-9, 'equal value before price');
    assert.deepEqual(plan.buys, [itemIdx], 'the cheaper line');

    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    assert.ok(p0.allChess().some((q) => q.id === read.id), `the read operator ${read.id} is gained`);
    assert.ok(!p0.shop.slots[0].sold, 'the card stays in the shop');
    assert.ok(![...p0.hand, ...p0.temp].some((q) => q?.id === COMMUNICATOR), 'the Communicator was used');
    // the item's price was paid, not the card's (an obtain trait of the result may pay funds back)
    assert.ok(p0.funds >= unitPrice - commPrice, `funds ${p0.funds}`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: no path spends what the spending plan holds (row 6o guard)', () => {
  const { h, gd, p0, shops, queueNext, slot } = needSeat(20006, 0);
  try {
    p0.funds = gd.refreshPrice + gd.chessPrice(ARCHETTO);
    const { chess, item } = gd.shopSlots(3);
    // the item pass: the morph item is its first priority; the plan values it itself (the snipe list), so its own buy
    // is the plan's, while a hold of every fund stops the item pass
    p0.shop.slots = [...Array.from({ length: chess }, () => null), ...Array.from({ length: item }, () => slot('item', MORPH))];
    assert.ok(findBestPrtsShopItem(h.m, p0), 'the morph item is a priority item');
    assert.equal(findBestPrtsShopItem(h.m, p0, { hold: () => p0.funds }), null);

    // this shop: Papyrus (the healer buyer) and Greyy at 1 (the buy-and-sell cycle, row 6h3); the plan holds every fund
    // for the refresh to Archetto
    p0.shop.slots = [
      slot('chess', PAPYRUS), { ...slot('chess', GREYY), basePrice: 1 },
      ...Array.from({ length: chess - 2 }, () => null),
      ...Array.from({ length: item }, () => null),
    ];
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops });
    assert.ok(plan.held === p0.funds && plan.horizon === 1, `the plan holds funds for Archetto: ${JSON.stringify(plan)}`);
    const hold = (idx = -1) => prtsPlanHold(h.m, p0, { idx, plan });
    const ctx = buildContext(h.m, p0);
    // each path has a candidate without the hold and none with it
    assert.ok(findCycleCandidate(h.m, p0, ctx) >= 0, 'Greyy is a cycle candidate');
    assert.equal(findCycleCandidate(h.m, p0, ctx, { hold }), -1);
    const funds = p0.funds;
    assert.equal(buyNeededCoopHealer(h.m, p0, { reserve: 0, hold }), false);
    assert.equal(p0.funds, funds);

    // the whole prep: every purchase leaves the funds the plan of that moment holds, every paid level-up too, and no
    // refresh throws away a buy the plan chose (the plan's own buys hold back only the rest)
    const breaches = [];
    const buy = p0.buy.bind(p0);
    p0.buy = (idx) => {
      const s = p0.shop.slots[idx];
      const need = prtsPlanHold(h.m, p0, { idx, foresight: true });
      if (s && !s.sold && p0.funds - p0.priceOf(s) < need) {
        breaches.push(`buy ${s.id} at ${p0.funds} holding ${need} ${new Error().stack.split('\n').slice(2, 6).join(' | ')}`);
      }
      return buy(idx);
    };
    const refresh = p0.refresh.bind(p0);
    p0.refresh = () => {
      const p = prtsCurrentPlan(h.m, p0, { foresight: true });
      if (p?.buys.length) breaches.push(`refresh past planned buys ${p.buys}`);
      return refresh();
    };
    const levelUp = p0.levelUp.bind(p0);
    p0.levelUp = () => {
      const need = prtsPlanHold(h.m, p0, { foresight: true, levelUp: true });
      const price = Math.max(0, p0.shop.upgradePrice);
      if (price > 0 && p0.funds - price < need) breaches.push(`level-up at ${p0.funds} holding ${need}`);
      return levelUp();
    };
    queueNext();
    runGen(prtsFillBuySteps(h.m, p0, { reserve: 0, foresight: true }));
    prtsLevelUp(h.m, p0, { role: 'anchor', hold: prtsPlanHold(h.m, p0, { foresight: true, levelUp: true }) });
    runGen(prtsMainBuySteps(h.m, p0, { role: 'anchor', reserve: 0, useForesight: true, maxRefreshes: 24 }));
    prtsSpendDown(h.m, p0, { foresight: true });
    assert.deepEqual(breaches, []);
    const owned = p0.allChess().map((q) => gd.baseIdOf(q.id));
    assert.ok(owned.includes(ARCHETTO), `the planned buy is made: ${owned.join(' ')}`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: a reachable engine level target is weighed before the buys; none in LP danger or beyond reach (rows 6o, 8d)', () => {
  // Suzuran's strategy (a re-trigger source): her engine target (botPrtsTraits.js engineTarget) sets a level target, but
  // only one she reaches within ENGINE_HORIZON_ROUNDS; a further one is engineGoal's `later`, which steers nothing.
  // Slice 4a: only Hyper seats rush shop levels via engineLevelTarget (Anchors return 0 so AN1 stays intact).
  // Disable investShip so the hyper seat uses the unconstrained curve rather than the Investor level cap.
  const prepare = ({ lp, round, level, seed, role = 'hyper' }) => {
    const s = seat(seed, { round, level, funds: 0 });
    const { h, p0, setShop, plainTier } = s;
    h.m.disabledBonds = ['investShip'];
    p0.bandId = 'band_lisa';
    p0.lp = lp;
    p0.botStrategyState = { prts: { role, designatedRole: role, foresight: true } };
    const unit = plainTier(1)[0];
    setShop([unit]);
    p0.shop.upgradePrice = Math.max(1, p0.shop.upgradePrice);
    p0.funds = p0.shop.upgradePrice + p0.priceOf(p0.shop.slots[0]) - 1;
    return { ...s, unit };
  };
  // the fill pass, then the level-up step, as a prep runs them
  const step = (s) => {
    const { h, gd, p0, unit } = s;
    const before = p0.shop.level;
    runGen(prtsFillBuySteps(h.m, p0, { reserve: 0, foresight: true }));
    prtsLevelUp(h.m, p0, { role: 'hyper', hold: prtsPlanHold(h.m, p0, { foresight: true, levelUp: true }) });
    return {
      leveled: p0.shop.level > before,
      bought: p0.allChess().some((q) => gd.baseIdOf(q.id) === gd.baseIdOf(unit)),
      level: p0.shop.level,
    };
  };
  // find the situations the rule allows: the curve alone takes no level-up there, and the engine target is either one
  // level up and reachable (`inside`), or only a later goal beyond the horizon (`beyond`)
  // (two seeds of the match's drawn pool: 81021 shows a reachable tier 3 target from shop level 2, 81009 only a tier 4
  // one past the horizon from level 3)
  let inside = null;
  let beyond = null;
  for (const seed of [81021, 81009]) {
    for (let round = 2; round <= 6 && !(inside && beyond); round++) {
      for (let level = 1; level <= 4 && !(inside && beyond); level++) {
        const s = prepare({ lp: 25, round, level, seed, role: 'hyper' });
        try {
          const { h, p0 } = s;
          if (levelTargetsOf(h.m, p0, 'hyper')[round] > level) continue;
          const t = engineTarget(h.m, p0);
          const later = engineGoal(h.m, p0).later;
          if (!inside && t?.levelUp && t.level === level + 1 && t.reach <= ENGINE_HORIZON_ROUNDS
            && engineLevelTarget(h.m, p0) === level + 1) inside = { round, level, seed };
          if (!beyond && !engineLevelTarget(h.m, p0) && later && later.level > level
            && later.reach > ENGINE_HORIZON_ROUNDS) beyond = { round, level, seed };
        } finally {
          s.h.m.dispose();
        }
      }
    }
  }
  assert.ok(inside, 'precondition: a reachable engine target one shop level up where the curve alone does not level');
  assert.ok(beyond, 'precondition: an engine goal beyond the horizon where the curve alone does not level');

  const anchorCheck = prepare({ lp: 25, ...inside, role: 'anchor' });
  try {
    assert.equal(engineLevelTarget(anchorCheck.h.m, anchorCheck.p0), 0, 'anchor never rushes levels via engineLevelTarget');
  } finally {
    anchorCheck.h.m.dispose();
  }

  const run = (where, lp) => {
    const s = prepare({ lp, ...where });
    try {
      return step(s);
    } finally {
      s.h.m.dispose();
    }
  };
  const safe = run(inside, 25);
  assert.ok(safe.leveled && !safe.bought, `levels toward the target before the low-value unit: ${JSON.stringify(safe)}`);
  const danger = run(inside, 5);
  assert.ok(!danger.leveled, `no greed level-up in LP danger: ${JSON.stringify(danger)}`);
  const far = run(beyond, 25);
  assert.ok(!far.leveled, `a goal beyond the horizon does not make her level early: ${JSON.stringify(far)}`);
});

test('PRTS buying: a paid level-up leaves the funds the plan holds; the curve step is a commitment it sees (row 6o)', () => {
  // a hold the level-up would break: no level-up
  {
    const { h, p0, setShop, field } = seat(20009, { round: 6, level: 1, funds: 0 });
    try {
      field([GRAIN_BUDS, GREYY]);
      setShop([]);
      p0.shop.upgradePrice = 1;
      p0.funds = 2;
      prtsLevelUp(h.m, p0, { role: 'anchor', hold: 2 });
      assert.equal(p0.shop.level, 1, 'held: no level-up');
    } finally {
      h.m.dispose();
    }
  }
  // the prep's order: the fill pass plans with the curve's level-up kept out of its budget, buys Greyy from what the
  // level-up leaves, and the level-up step (round 6, level 1: below the curve) fits under the plan's hold
  {
    const { h, gd, p0, setShop, field } = seat(20009, { round: 6, level: 1, funds: 0 });
    try {
      field([GRAIN_BUDS, GREYY]);
      setShop([GREYY]);
      p0.shop.upgradePrice = 1;
      p0.funds = 1 + p0.priceOf(p0.shop.slots[0]);
      runGen(prtsFillBuySteps(h.m, p0, { reserve: 0, foresight: true }));
      assert.equal(p0.allChess().filter((q) => gd.baseIdOf(q.id) === GREYY).length, 2, 'Greyy bought in the fill pass');
      const plan = prtsCurrentPlan(h.m, p0, { foresight: true });
      assert.ok(plan.level?.kept, `the level-up is the plan's option, kept: ${JSON.stringify(plan.level)}`);
      // the plan holds the level's fund from every other path, and the level-up itself may spend it
      assert.ok(prtsPlanHold(h.m, p0, { foresight: true }) > p0.funds - p0.shop.upgradePrice);
      const hold = prtsPlanHold(h.m, p0, { foresight: true, levelUp: true });
      assert.ok(hold <= p0.funds - p0.shop.upgradePrice);
      prtsLevelUp(h.m, p0, { role: 'anchor', hold });
      assert.equal(p0.shop.level, 2, 'the curve levels within the plan');
    } finally {
      h.m.dispose();
    }
  }
});

// Kjerag fixtures (data/chess.json: price 3, 3, 3 and 4) and the strategy with the first-Kjerag-buy price
// (data/bands.json band_sciurus: first_buy_in_round_char_price_change { price 1, bond kjeragShip })
const KJ_PRAMANIX = 'chess_char_3_14_a';
const KJ_KJERA = 'chess_char_3_20_a';
const KJ_SILVERASH = 'chess_char_4_22_a';
const KJ_REIGNFROST = 'chess_char_5_14_a';

/** A Kjerag seat at shop level 5 with `band` and `funds`, the shop showing `ids`. */
function kjeragShop(seed, band, funds, ids) {
  const s = seat(seed, { round: 8, level: 5, funds });
  s.p0.bandId = band;
  s.p0.counters = {};
  s.p0.botStrategyState.prts.focus = 'kjeragShip';
  s.setShop(ids);
  return s;
}

test('PRTS buying: a first-buy price is one token: three 3-fund cards cost 1 + 3 + 3 in the plan (alliance step 4)', () => {
  const { h, p0 } = kjeragShop(20401, 'band_sciurus', 7, [KJ_PRAMANIX, KJ_KJERA, KJ_SILVERASH]);
  try {
    assert.ok([0, 1, 2].every((i) => p0.priceOf(p0.shop.slots[i]) === 1), 'the live shop shows every card at 1');
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    assert.deepEqual([...plan.buys].sort(), [0, 1, 2], 'all three fit in 7 funds');
    assert.equal(plan.held, 7, 'priced 1 + 3 + 3, not 1 + 1 + 1');
    assert.deepEqual(plan.options.map((o) => o.price), [3, 3, 3], 'each valued at its price without the token');
    assert.equal(plan.token.unused, true);
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: the token goes to the dearest card, bought first (alliance step 4)', () => {
  const { h, p0 } = kjeragShop(20402, 'band_sciurus', 5, [KJ_PRAMANIX, KJ_REIGNFROST]);
  try {
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    assert.deepEqual(plan.buys, [1, 0], 'Reignfrost (4) first, then Pramanix (3)');
    assert.equal(plan.held, 4, '1 + 3: the token saves 3 on the 4-fund card');
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false, foresight: true }));
    assert.ok(p0.shop.slots[0].sold && p0.shop.slots[1].sold, 'both bought');
    assert.equal(p0.funds, 1, 'the game discounted the dearest: 5 - 1 - 3');
  } finally {
    h.m.dispose();
  }
});

test('PRTS buying: a seat without a first-buy price plans as before (alliance step 4)', () => {
  const { h, p0 } = kjeragShop(20403, 'band_justin', 7, [KJ_PRAMANIX, KJ_KJERA, KJ_SILVERASH]);
  try {
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    assert.equal(plan.token, undefined, 'no token');
    assert.deepEqual(plan.options.map((o) => o.price), [0, 1, 2].map((i) => p0.priceOf(p0.shop.slots[i])));
    assert.ok(plan.held <= 7 && plan.buys.length === 2, 'two of the three 3-fund cards fit in 7 funds');
  } finally {
    h.m.dispose();
  }
});

test('HY8: equipDamaztiBridges never pairs a morph onto a native member wearing a matching emblem', () => {
  const s = seat(20501, { round: 8, level: 5, funds: 10 });
  const { h, gd, p0, field } = s;
  try {
    p0.bandId = 'band_justin';
    p0.botStrategyState.prts.focus = 'yanShip';
    const yanNativeId = gd.bond('yanShip').members.find((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor);
    const outsiderId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && !(r.bonds || []).includes('yanShip')
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
    });
    assert.ok(yanNativeId && outsiderId);
    field([yanNativeId, outsiderId]);
    const nativePiece = [...p0.board.values()].find((p) => p.id === yanNativeId);
    const outsiderPiece = [...p0.board.values()].find((p) => p.id === outsiderId);
    // Native Yan member already holds a Yan emblem (wrong carrier).
    nativePiece.items = [p0.newPiece('item', 'chess_item_3_04_e_a', { poolCopies: 0 })];
    // Hand holds a morph (and no loose emblem yet, so bestExisting is the only match).
    p0.hand[0] = p0.newPiece('item', MORPH, { poolCopies: 0 });
    p0.recompute();

    equipPrtsItemsFull(h.m, p0);
    assert.equal(
      (nativePiece.items || []).some((it) => gd.item(it.id)?.canGiveBond),
      false,
      'morph must NOT be paired onto a native member of the emblem alliance',
    );
    assert.equal(
      (outsiderPiece.items || []).some((it) => gd.item(it.id)?.canGiveBond),
      false,
      'without an emblem on the non-member, morph stays unequipped rather than wasted on the native member',
    );
  } finally {
    h.m.dispose();
  }
});

test('HY8: shop buying allows a 2nd emblem copy when holding a spare morph, and freezeReasonOf freezes focus emblem', () => {
  const s = seat(20502, { round: 8, level: 5, funds: 20 });
  const { h, gd, p0, field, setShop } = s;
  try {
    const focus = 'victoriaShip';
    const emblem = 'chess_item_1_01_e_a';
    p0.bandId = 'band_justin';
    p0.botStrategyState.prts.focus = focus;
    const nonMembers = Object.keys(DATA.chess).filter((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && !(r.bonds || []).includes(focus)
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
    });
    field([nonMembers[0], nonMembers[1]]);
    const [u1, u2] = [...p0.board.values()];
    // u1 already has morph + emblem (1 morph, 1 emblem).
    u1.items = [
      p0.newPiece('item', MORPH, { poolCopies: 0 }),
      p0.newPiece('item', emblem, { poolCopies: 0 }),
    ];
    // Hand holds 1 spare morph, 0 loose emblems; shop shows a 2nd emblem.
    p0.hand[0] = p0.newPiece('item', MORPH, { poolCopies: 0 });
    setShop([], emblem);
    // With 2 morphs and 1 emblem, buying the 2nd emblem IS allowed.
    const bestWithSpare = findBestPrtsShopItem(h.m, p0);
    assert.ok(bestWithSpare && p0.shop.slots[bestWithSpare.slotIdx].id === emblem, '2nd emblem is prioritized with spare morph');

    // Now place a 1st loose emblem in hand too (2 morphs, 2 emblems) -> no 3rd copy bought.
    p0.hand[1] = p0.newPiece('item', emblem, { poolCopies: 0 });
    const bestMatched = findBestPrtsShopItem(h.m, p0);
    assert.equal(bestMatched, null, 'no redundant emblem bought when morphs === emblems');

    // Verify buyPriorityMorphOrProjection buys the 2nd emblem with 2 morphs and 1 emblem in hand.
    p0.hand[1] = null;
    u1.items = [];
    u2.items = [];
    p0.hand[0] = p0.newPiece('item', MORPH, { poolCopies: 0 });
    p0.hand[1] = p0.newPiece('item', MORPH, { poolCopies: 0 });
    p0.hand[2] = p0.newPiece('item', emblem, { poolCopies: 0 });
    setShop([], emblem);
    assert.equal(buyPriorityMorphOrProjection(h.m, p0, { spareOnly: false }), true, 'priority buy takes 2nd emblem for spare morph');

    // Freeze: holding a morph and cannot afford focus emblem (price 1 > funds 0) -> freezes shop for focus emblem.
    p0.hand.fill(null);
    p0.hand[0] = p0.newPiece('item', MORPH, { poolCopies: 0 });
    p0.shop.frozen = false;
    setShop([], emblem);
    p0.funds = 0;
    prtsMaybeFreeze(h.m, p0);
    assert.equal(p0.shop.frozen, true, 'prtsMaybeFreeze freezes focus emblem when holding a morph');
  } finally {
    h.m.dispose();
  }
});
