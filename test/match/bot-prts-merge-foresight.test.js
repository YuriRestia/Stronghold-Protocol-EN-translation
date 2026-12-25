// PRTS reads a merge's reward offer ahead (playbook row SP16): the offer predicted from the shop stream is the one the
// real merge rolls (shop buys and reward picks, shared and per-seat streams), reading it changes nothing, two merges
// are taken in the order that rolls the better offers, the pick she takes is the one she valued, a merge she cannot read
// falls back to the tier value, and a copy's reward is weighed against the copies still to buy.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContext,
  MERGE_OFFER_NOW,
  mergeRewardNet,
  prtsBuyLoopSteps,
  prtsBuyScore,
  prtsMergeOfferRead,
  prtsMergeOrder,
  prtsOfferPick,
  prtsSpendPlan,
  prtsTakeOffers,
} from '../../server/match/botPrtsEconomy.js';
import { stackSupplyPoints } from '../../server/match/botPrtsTraits.js';
import {
  hasObtainPoolCharGrant,
  mergeReadHolds,
  peekFutureShops,
  predictMergeOffer,
  predictObtainCascade,
} from '../../server/match/botPrtsForesight.js';
import { readItemResults } from '../../server/match/botPrtsItems.js';
import { MODZ_PREFIX } from '../../shared/modZ.js';
import { give, legalTileFor, makeMatch } from './harness.js';

// data/items.json: the Simple Communicator, an operator sharing an alliance with the carrier (one draw)
const COMMUNICATOR = 'chess_item_2_06_e_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function runGen(gen) {
  let r;
  do r = gen.next();
  while (!r.done);
  return r.value;
}

/** A co-op ABYSS match of PRTS seats with seat 0 emptied, at `round` and shop `level`, with `funds`. */
function seat(seed, { round = 6, level = 4, funds = 60 } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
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
  const card = (id) => ({ kind: 'chess', id, basePrice: gd.chessPrice(id), frozen: false, sold: false });
  // normal operators of the shop's tiers with copies to spare, whose elite runs no module code
  const candidates = (gd.visibleChess || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
    && (gd.tierOf(id) || 1) <= level && h.m.pool.left(gd.baseIdOf(id)) >= 6
    && !String(gd.chess(gd.goldenIdOf(id))?.module?.id || '').startsWith(MODZ_PREFIX));
  /** Holds the copies `id` lacks for its merge but one (data mergeCount), in the hand. */
  const pairUp = (id) => {
    for (let i = 0; i < gd.mergeCount(id) - 1; i++) give(h.m, p0, id, 'hand');
  };
  return { h, gd, p0, card, candidates, pairUp };
}

const lastOfferIds = (ps) => (ps.offers.at(-1)?.slots || []).map((s) => s.id);

test('SP16: the predicted merge offer is the real roll after the real shop buy (seeds, levels)', () => {
  let checked = 0;
  for (const seed of [31, 32, 33]) {
    for (const [round, level] of [[4, 3], [7, 4], [10, 5]]) {
      const { h, p0, card, candidates, pairUp } = seat(seed, { round, level });
      const id = candidates[(seed + level) % candidates.length];
      pairUp(id);
      p0.shop.slots[0] = card(id);
      const read = predictMergeOffer(h.m, p0, id);
      assert.ok(read && read.ids.length > 0, `R${round} L${level}: a read`);
      assert.ok(p0.buy(0).ok, 'the buy goes through');
      assert.deepEqual(lastOfferIds(p0), read.ids, `seed ${seed} R${round}: the merge rolled the read offer`);
      assert.equal(h.m.rngShop.state(), read.rng.state(), 'the stream ends where the read ended');
      checked++;
    }
  }
  assert.equal(checked, 9);
});

test('SP16: the read holds on a seat stream (botTasks withSeatStreams) and for a reward pick that merges', () => {
  const { h, gd, p0, card, candidates, pairUp } = seat(41, { round: 8, level: 5 });
  assert.equal(mergeReadHolds(h.m), h.m.seatStreams ? 'prep' : 'step');
  const id = candidates[3];
  pairUp(id);
  p0.shop.slots[0] = card(id);
  const task = h.m.newBotTask(p0);
  h.m.withSeatStreams(task, () => {
    const read = predictMergeOffer(h.m, p0, id);
    assert.ok(read, 'a read on the seat stream');
    assert.ok(p0.buy(0).ok);
    assert.deepEqual(lastOfferIds(p0), read.ids, 'the seat stream rolled the read offer');
  });

  // a reward pick goes through the same merge path: the pick that completes a pair rolls the read offer
  const other = candidates.find((x) => gd.baseIdOf(x) !== gd.baseIdOf(id) && gd.mergeCount(x) === 3);
  p0.offers = [];
  pairUp(other);
  p0.pushRewardOffer('test', { ids: [other] });
  const read = predictMergeOffer(h.m, p0, other);
  assert.ok(p0.pickReward(0).ok);
  assert.deepEqual(lastOfferIds(p0), read.ids, 'the reward pick rolled the read offer');
});

test('SP16: reading a merge offer and valuing it changes no live state', () => {
  const { h, p0, card, candidates, pairUp } = seat(51, { round: 7, level: 4 });
  const id = candidates[5];
  pairUp(id);
  p0.shop.slots[0] = card(id);
  const snap = () => JSON.stringify({
    rng: h.m.rngShop.state(),
    pool: [...h.m.pool.entries].map(([b, e]) => [b, e.left]),
    hand: p0.hand.map((q) => q && `${q.uid}:${q.id}:${q.poolCopies}`),
    offers: p0.offers.length,
    shop: p0.shop.slots,
    funds: p0.funds,
  });
  const before = snap();
  const ctx = buildContext(h.m, p0);
  assert.ok(predictMergeOffer(h.m, p0, id));
  assert.ok(prtsMergeOfferRead(h.m, p0, id, ctx, MERGE_OFFER_NOW));
  mergeRewardNet(h.m, p0, id, ctx, { offerAt: MERGE_OFFER_NOW });
  assert.equal(snap(), before);
});

test('SP16: two merges in one shop go in the order whose offers she values more, and the reads are the real rolls', () => {
  let found = null;
  for (const seed of [61, 62, 63, 64, 65, 66]) {
    // the first offer rolls at the same stream position whichever merge goes first: the order shows only when a merged
    // operator is of the reward tier (its copies leave the pool the offer rolls from). Shop level 6: reward tier 6.
    const s = seat(seed, { round: 10, level: 6, funds: 60 });
    const { h, gd, p0, card, candidates, pairUp } = s;
    const three = candidates.filter((x) => gd.mergeCount(x) === 3 && gd.tierOf(x) === 6);
    const pairs = [];
    for (let i = 0; i < three.length; i++) for (let j = i + 1; j < three.length; j++) pairs.push([three[i], three[j]]);
    for (const [a, b] of pairs.slice(0, 12)) {
      if (found) break;
      if (gd.baseIdOf(a) === gd.baseIdOf(b)) continue;
      pairUp(a);
      pairUp(b);
      p0.shop.slots[0] = card(a);
      p0.shop.slots[1] = card(b);
      const ord = prtsMergeOrder(h.m, p0, buildContext(h.m, p0));
      if (ord && Math.abs(ord.total - ord.other) > 1e-6) found = { ...s, a, b, ord };
      else {
        for (const q of [...p0.hand]) if (q?.kind === 'chess') p0.sell(q.uid);
        p0.shop.slots[0] = null;
        p0.shop.slots[1] = null;
      }
    }
    if (found) break;
  }
  assert.ok(found, 'a pair of merges whose orders differ for her board');
  const { p0, ord } = found;
  assert.ok(ord.total > ord.other, 'the order taken is the better one');

  // the reads of the chosen order are what the real buys roll
  assert.ok(p0.buy(ord.first).ok);
  assert.deepEqual(lastOfferIds(p0), ord.reads[0].offer.ids, 'the first merge rolled its read');
  const pick = p0.offers[0].slots.findIndex((s) => s.id === ord.reads[0].pickId);
  assert.ok(p0.pickReward(pick).ok);
  assert.ok(p0.buy(ord.second).ok);
  assert.deepEqual(lastOfferIds(p0), ord.reads[1].offer.ids, 'the second merge rolled the read after the first');
});

/** A shop stream that returns `values` in turn (cyclic), clonable at its position like the match's. */
function scriptedStream(values, at = 0) {
  let i = at;
  const next = () => values[i++ % values.length];
  next.clone = () => scriptedStream(values, i);
  next.state = () => `scripted:${i}`;
  return next;
}

test('SP16: her buy loop takes the better order first and then takes the pick she valued', () => {
  // A constructed case, not a seed search. The two orders differ only through the copies each merge takes from the
  // shared pool before its offer rolls (botPrtsForesight.js predictMergeOffer `lowered`): a copy-weighted roll
  // (pool.js roll) that lands between the two merging operators reads one entry later when the earlier one is lowered.
  // So the merges are the first and the last tier 6 operator of the pool's order, and the offer's first draw is set a
  // quarter copy into each entry in turn until the orders' offers, and so their values, differ.
  const { h, gd, p0, card, candidates, pairUp } = seat(61, { round: 10, level: 6, funds: 30 });
  const order = [...h.m.pool.entries.keys()];
  const at = (x) => order.indexOf(gd.baseIdOf(x));
  const three = candidates.filter((x) => gd.mergeCount(x) === 3 && gd.tierOf(x) === 6).sort((x, y) => at(x) - at(y));
  const [a, b] = [three[0], three[three.length - 1]];
  assert.notEqual(gd.baseIdOf(a), gd.baseIdOf(b));
  pairUp(a);
  pairUp(b);
  p0.shop.slots[0] = card(a);
  p0.shop.slots[1] = card(b);
  const eligible = h.m.pool._eligible({ tier: 6, extra: p0.diyStock?.entries?.size ? [...p0.diyStock.entries] : null });
  const total = eligible.reduce((s, [, n]) => s + n, 0);
  let done = false;
  let cum = 0;
  for (const [, n] of eligible) {
    h.m.rngShop = scriptedStream([(cum + 0.25) / total, 0.37, 0.71, 0.13, 0.58, 0.91]);
    cum += n;
    const ord = prtsMergeOrder(h.m, p0, buildContext(h.m, p0));
    if (!ord || !(ord.total > ord.other + 1e-6)) continue;
    const where = `${a} and ${b}, first draw ${((cum - n + 0.25) / total).toFixed(4)}`;
    const firstId = p0.shop.slots[ord.first].id;
    const want = ord.reads[0].pickId;
    const bought = [];
    const realBuy = p0.buy.bind(p0);
    p0.buy = (idx) => {
      const id = p0.shop.slots[idx]?.id;
      const r = realBuy(idx);
      if (r?.ok) bought.push(id);
      return r;
    };
    const realPick = p0.pickReward.bind(p0);
    const picked = [];
    p0.pickReward = (idx) => {
      picked.push(p0.offers[0]?.slots[idx]?.id);
      return realPick(idx);
    };
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false, foresight: true }));
    assert.equal(bought[0], firstId, `${where}: the better order's merge first`);
    assert.equal(picked[0], want, `${where}: the pick she valued the merge by`);
    done = true;
    break;
  }
  assert.ok(done, 'a case with two merges whose orders differ');
});

test('SP16: a merge she cannot read falls back to the tier value', () => {
  const { h, gd, p0, card, candidates, pairUp } = seat(71, { round: 7, level: 4 });
  const id = candidates[2];
  pairUp(id);
  p0.shop.slots[0] = card(id);
  const ctx = buildContext(h.m, p0);
  // a later merge (no stream position): the tier fallback
  const later = mergeRewardNet(h.m, p0, id, ctx, { offerAt: null });
  assert.equal(later.predicted, false);
  assert.equal(later.reward, later.flat);
  // a stream that cannot be cloned: no read, the tier fallback
  const real = h.m.rngShop;
  h.m.rngShop = Object.assign(() => real(), { state: () => 'opaque' });
  try {
    assert.equal(predictMergeOffer(h.m, p0, id), null);
    const net = mergeRewardNet(h.m, p0, id, buildContext(h.m, p0), { offerAt: MERGE_OFFER_NOW });
    assert.equal(net.predicted, false);
    assert.equal(net.reward, net.flat);
  } finally {
    h.m.rngShop = real;
  }
  // a copy that completes no merge has nothing to read
  const single = candidates.find((x) => gd.baseIdOf(x) !== gd.baseIdOf(id));
  assert.equal(predictMergeOffer(h.m, p0, single), null);
  // with a read, the reward is the pick's value
  const now = mergeRewardNet(h.m, p0, id, buildContext(h.m, p0), { offerAt: MERGE_OFFER_NOW });
  assert.equal(now.predicted, true);
  assert.equal(now.reward, now.read.score);
});

test('SP16 (cheap reward rolls): equal rewards, the merge needing fewer further copies is worth exactly the saved cost more', () => {
  const { h, gd, p0 } = seat(81, { round: 6, level: 4 });
  // by data: an operator that merges at 2 copies, and one of the same tier and price that merges at 3
  const two = (gd.visibleChess || []).find((id) => !gd.isGolden(id) && gd.mergeCount(id) === 2);
  assert.ok(two, 'the data has an operator that merges at 2 copies');
  const three = (gd.visibleChess || []).find((id) => !gd.isGolden(id) && gd.mergeCount(id) === 3
    && gd.tierOf(id) === gd.tierOf(two) && gd.chessPrice(id) === gd.chessPrice(two) && !gd.chess(id)?.diyFor);
  assert.ok(three, 'an operator of the same tier and price that merges at 3');
  const ctx = buildContext(h.m, p0);
  const a = mergeRewardNet(h.m, p0, two, ctx);
  const b = mergeRewardNet(h.m, p0, three, ctx);
  assert.equal(a.reward, b.reward, 'the same reward (the same tier)');
  assert.equal(a.stillNeeded, 1, 'a first copy of a 2-copy operator leaves one to buy');
  assert.equal(b.stillNeeded, 2, 'a first copy of a 3-copy operator leaves two');
  assert.equal(a.net - b.net, gd.chessPrice(three), 'worth more by the price of the copy it does not need');
});

test('SP17 (job A): an item whose result completes a merge is valued, bought and picked by the offer she read', () => {
  let found = null;
  for (const seed of [111, 112, 113]) {
    const s = seat(seed, { round: 6, level: 4, funds: 0 });
    const { h, gd, p0, candidates, pairUp } = s;
    for (const carrier of candidates.filter((id) => (gd.chess(id)?.bonds || []).length > 0).slice(0, 24)) {
      give(h.m, p0, carrier, 'board', legalTileFor(h.m, p0, carrier));
      p0.recompute();
      const first = (readItemResults(h.m, p0, COMMUNICATOR) || [])[0];
      const id = first?.id;
      if (id && gd.baseIdOf(id) !== gd.baseIdOf(carrier) && !gd.isGolden(id) && gd.mergeCount(id) === 3
        && candidates.includes(id)) {
        pairUp(id);
        // the pair's copies came from the pool: the result is read again with them owned
        const again = (readItemResults(h.m, p0, COMMUNICATOR) || [])[0];
        if (again?.id === id && p0.completesChessMerge(id)) {
          found = { ...s, id, carrier: again.carrier };
          break;
        }
      }
      for (const q of p0.allChess()) p0.sell(q.uid);
    }
    if (found) break;
    s.h.m.dispose();
  }
  assert.ok(found, 'a carrier whose Communicator result completes a merge');
  const { h, gd, p0, id } = found;
  try {
    const { chess, item } = gd.shopSlots(4);
    p0.shop.slots = [
      ...Array.from({ length: chess }, () => null),
      ...Array.from({ length: item }, () => ({ kind: 'item', id: COMMUNICATOR, basePrice: gd.itemPrice(COMMUNICATOR), frozen: false, sold: false })),
    ];
    const itemIdx = chess;
    p0.funds = p0.priceOf(p0.shop.slots[itemIdx]);
    const read = prtsMergeOfferRead(h.m, p0, id, buildContext(h.m, p0), MERGE_OFFER_NOW);
    const predicted = predictMergeOffer(h.m, p0, id);
    assert.ok(read && predicted, 'the offer of the merge the result completes is read');

    // the line is valued with that read: against the tier value (a shop stream that cannot be cloned), the difference is
    // exactly the read pick's worth above an average pick of the tier
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    const line = plan.options.find((o) => o.idx === itemIdx);
    assert.ok(line && line.reads === id, `the item line gives ${id}: ${JSON.stringify(plan.options)}`);
    assert.deepEqual(plan.buys, [itemIdx]);
    const flat = mergeRewardNet(h.m, p0, id, buildContext(h.m, p0)).flat;
    const real = h.m.rngShop;
    h.m.rngShop = Object.assign(() => real(), { state: () => 'opaque' });
    let tierLine;
    try {
      tierLine = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] }).options.find((o) => o.idx === itemIdx);
    } finally {
      h.m.rngShop = real;
    }
    assert.ok(tierLine, 'the line with the tier value');
    assert.ok(Math.abs((line.v - tierLine.v) - (read.score - flat)) < 1e-6,
      `read ${line.v}, tier ${tierLine.v}, pick ${read.score} vs average ${flat}`);

    // her buy loop buys the item, equips it on the carrier, the merge rolls the read offer and she takes her read pick
    const rolled = [];
    const realPick = p0.pickReward.bind(p0);
    p0.pickReward = (idx) => {
      rolled.push({ ids: (p0.offers[0]?.slots || []).map((x) => x.id), pick: p0.offers[0]?.slots[idx]?.id });
      return realPick(idx);
    };
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false, foresight: true }));
    assert.ok(p0.shop.slots[itemIdx].sold, 'the Communicator was bought');
    assert.ok(p0.allChess().some((q) => q.id === gd.goldenIdOf(gd.baseIdOf(id))), 'the merge happened');
    assert.deepEqual(rolled[0]?.ids, predicted.ids, 'the merge rolled the read offer');
    assert.equal(rolled[0]?.pick, read.pickId, 'she took the pick she valued the line by');
  } finally {
    h.m.dispose();
  }
});

test('SP16: her offer pick and the plan stay bounded per context', () => {
  const { h, p0, card, candidates, pairUp } = seat(91, { round: 7, level: 4 });
  const id = candidates[1];
  pairUp(id);
  p0.shop.slots[0] = card(id);
  const ctx = buildContext(h.m, p0);
  const first = prtsMergeOfferRead(h.m, p0, id, ctx, MERGE_OFFER_NOW);
  assert.equal(prtsMergeOfferRead(h.m, p0, id, ctx, MERGE_OFFER_NOW), first, 'a second read of the same position is cached');
  prtsTakeOffers(h.m, p0);
  assert.equal(p0.offers.length, 0);
});

test('SP16: a second copy in the same shop reads the offer it rolls once the first is bought, on the same budget', () => {
  const { h, gd, p0, card, candidates } = seat(92, { round: 7, level: 4 });
  try {
    const id = candidates.find((x) => gd.mergeCount(x) === 3);
    give(h.m, p0, id, 'hand');
    p0.shop.slots = p0.shop.slots.map((x, i) => (i < 2 ? card(id) : (x ? { ...x, sold: true } : x)));
    assert.equal(predictMergeOffer(h.m, p0, id), null, 'one owned copy and one bought complete no merge');
    const read = predictMergeOffer(h.m, p0, id, { ahead: 1 });
    assert.ok(read && read.ids.length > 0, 'the second copy, after the first, reads an offer');
    assert.equal(predictMergeOffer(h.m, p0, id, { ahead: 2 }), null, 'with two copies before it, the second would merge first');
    // the plan values the further copy by that read, and its read counts against the buy context's budget
    const ctx = buildContext(h.m, p0);
    const plan = prtsSpendPlan(h.m, p0, ctx);
    const copy = plan.options.find((o) => o.idx === 1);
    assert.ok(copy && copy.copy === 1, `the second copy is a card: ${JSON.stringify(plan.options)}`);
    assert.equal(copy.mergeId, id, 'the further copy is a merge card');
    assert.ok(!copy.unread, 'its merge value rests on the read offer, not the tier value');
    assert.ok((ctx._mergeReads || 0) >= 1, 'the further copy\'s read was counted on the buy context');
    assert.deepEqual(plan.buys, [0, 1], 'both copies');
    // the real buys, one after the other, roll exactly that offer
    const before = h.m.rngShop.state();
    assert.ok(p0.buy(0).ok);
    assert.equal(h.m.rngShop.state(), before, 'the first buy draws nothing from the shop stream');
    assert.ok(p0.buy(1).ok);
    assert.deepEqual(lastOfferIds(p0), read.ids, 'the merge rolled the read offer');
    assert.equal(h.m.rngShop.state(), read.rng.state(), 'the stream ends where the read ended');
  } finally {
    h.m.dispose();
  }
});

// Kjerag fixtures (data/chess.json bonds include kjeragShip)
const KJ_MATTERHORN = 'chess_char_1_02_a';
const KJ_CLIFFHEART = 'chess_char_2_03_a';
const KJ_SNOW_HUNTER = 'chess_char_3_11_a';
const KJ_GNOSIS = 'chess_char_4_13_a'; // profile rows: suppliesStatus.freeze > 0 (a freeze supplier)
const KJ_PRAMANIX = 'chess_char_3_14_a'; // garrison_28_a: a battle stack source of Kjerag (no cap)
const KJ_DEGENBRECHER = 'chess_char_6_19_a'; // tier 6; garrison_155_a: on deploy +8 own active alliances, at most 24

/**
 * A Kjerag anchor at 4 of 6 members (three fielded plus a freeze supplier), shop level 3, with a pair of a tier-3
 * non-Kjerag operator in the hand and its third copy in the shop next to Pramanix at 1 fund (the price she pays with
 * the Sciurus discount), funds for one of the two. `fullPrice`: Pramanix at its data price (chess.json 3) instead;
 * `pairTier`: the pair's tier.
 */
function kjeragAnchor(seed, { fullPrice = false, pairTier = 3 } = {}) {
  const s = seat(seed, { round: 9, level: 3, funds: 3 });
  const { h, gd, p0, card, candidates, pairUp } = s;
  p0.botStrategyState.prts.focus = 'kjeragShip';
  h.m.disabledBonds = [];
  for (const id of [KJ_MATTERHORN, KJ_CLIFFHEART, KJ_SNOW_HUNTER, KJ_GNOSIS]) {
    give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
  }
  p0.recompute();
  const pairId = candidates.find((id) => gd.tierOf(id) === pairTier && !(gd.chess(id)?.bonds || []).includes('kjeragShip')
    && gd.mergeCount(id) === 3);
  pairUp(pairId);
  const member = fullPrice ? card(KJ_PRAMANIX) : { ...card(KJ_PRAMANIX), basePrice: 1 };
  p0.shop.slots = p0.shop.slots.map((x, i) => {
    if (i === 0) return member;
    if (i === 1) return card(pairId);
    return x ? { ...x, sold: true } : x;
  });
  return { ...s, pairId };
}

test('SP18: a 1-fund main-alliance member she would field is not passed for a merge she has not read', (t) => {
  const { h, p0 } = kjeragAnchor(181);
  const real = h.m.rngShop;
  // a shop stream that cannot be cloned: the merge has no read and keeps the tier value
  h.m.rngShop = Object.assign(() => real(), { state: () => 'opaque' });
  try {
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    const member = plan.options.find((o) => o.idx === 0);
    const merge = plan.options.find((o) => o.idx === 1);
    t.diagnostic(`member ${member?.v?.toFixed(1)} (protect ${member?.protect}), unread merge ${merge?.v?.toFixed(1)}`);
    assert.ok(member?.protect, 'Pramanix at 1 fund is a protected member');
    assert.ok(merge?.unread, 'the merge is valued by the tier value');
    assert.ok(merge.v > member.v, 'by value alone the merge would win');
    assert.deepEqual(plan.buys, [0], 'she buys the member, not the unread merge');
  } finally {
    h.m.rngShop = real;
    h.m.dispose();
  }
});

test('SP18: with the merge reward read, member and merge are compared by value', (t) => {
  const { h, p0 } = kjeragAnchor(181);
  try {
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    const member = plan.options.find((o) => o.idx === 0);
    const merge = plan.options.find((o) => o.idx === 1);
    t.diagnostic(`member ${member?.v?.toFixed(1)}, read merge ${merge?.v?.toFixed(1)}`);
    assert.ok(member && merge && !merge.unread, 'the merge reward is read');
    assert.deepEqual(plan.buys, [merge.v > member.v ? 1 : 0], 'the higher value is bought');
  } finally {
    h.m.dispose();
  }
});

/** Seat 0's spending plan of a Kjerag anchor (kjeragAnchor), with the member and the merge options. */
function anchorPlan(h, p0) {
  const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
  return { plan, member: plan.options.find((o) => o.idx === 0), merge: plan.options.find((o) => o.idx === 1) };
}

test('SP18: a needed main-alliance member at full price beats a merge she has not read', (t) => {
  const { h, p0 } = kjeragAnchor(181, { fullPrice: true });
  const real = h.m.rngShop;
  // a shop stream that cannot be cloned: the merge has no read and keeps the tier value
  h.m.rngShop = Object.assign(() => real(), { state: () => 'opaque' });
  try {
    assert.equal(p0.priceOf(p0.shop.slots[0]), 3, 'Pramanix at its full price');
    const { plan, member, merge } = anchorPlan(h, p0);
    t.diagnostic(`member ${member?.v?.toFixed(1)}, unread merge ${merge?.v?.toFixed(1)} (assumed reward ${merge?.guess})`);
    assert.ok(member?.protect, 'a new Kjerag member she would field is needed at any price');
    assert.ok(merge?.unread && merge.guess > 0, 'the merge rests on an assumed reward');
    assert.ok(merge.v > member.v, 'by its tier value the merge would win');
    assert.ok(merge.v - merge.guess < member.v, 'what she knows of the merge (the elite) is worth less');
    assert.deepEqual(plan.buys, [0], 'she buys the member');
  } finally {
    h.m.rngShop = real;
    h.m.dispose();
  }
});

test('SP18: a full-price needed member loses only to a read merge really worth more', (t) => {
  // the same anchor with a tier-1 pair: the read offer at seed 181 is worth more than the member, at seed 182 less
  for (const [seed, winner] of [[181, 'merge'], [182, 'member']]) {
    const { h, p0 } = kjeragAnchor(seed, { fullPrice: true, pairTier: 1 });
    try {
      const { plan, member, merge } = anchorPlan(h, p0);
      t.diagnostic(`seed ${seed}: member ${member?.v?.toFixed(1)}, read merge ${merge?.v?.toFixed(1)}`);
      assert.ok(member?.protect && merge && !merge.unread, 'a needed member against a read merge');
      assert.equal(merge.v > member.v ? 'merge' : 'member', winner, `seed ${seed}: the fixture's order`);
      assert.deepEqual(plan.buys, [winner === 'merge' ? 1 : 0], `seed ${seed}: the higher real value is bought`);
    } finally {
      h.m.dispose();
    }
  }
});

test('SP18: a main-alliance operator she already owns is no needed member, so an unread merge keeps its value', (t) => {
  const { h, p0 } = kjeragAnchor(181, { fullPrice: true });
  give(h.m, p0, KJ_PRAMANIX, 'hand');
  p0.recompute();
  const real = h.m.rngShop;
  h.m.rngShop = Object.assign(() => real(), { state: () => 'opaque' });
  try {
    const { plan, member, merge } = anchorPlan(h, p0);
    t.diagnostic(`second Pramanix ${member?.v?.toFixed(1)}, unread merge ${merge?.v?.toFixed(1)}`);
    assert.ok(merge?.unread, 'the merge is unread');
    assert.ok(!member?.protect, 'a second copy is not a new member');
    assert.deepEqual(plan.buys, [merge.v > (member?.v ?? -Infinity) ? 1 : 0], 'compared by value, unprotected');
    assert.deepEqual(plan.buys, [1], 'the merge');
  } finally {
    h.m.rngShop = real;
    h.m.dispose();
  }
});

test('SP18: a tier-6 main-alliance member in a merge offer is valued with its member worth', (t) => {
  const { h, gd, p0 } = kjeragAnchor(182);
  try {
    h.m.round = 7; // before round 8 her offer pick adds no NNUE board delta: the score is prtsBuyScore alone
    const ctx = buildContext(h.m, p0);
    const other = (gd.visibleChess || []).find((id) => gd.tierOf(id) === 6 && !gd.isGolden(id)
      && !(gd.chess(id)?.bonds || []).includes('kjeragShip') && !gd.chess(id)?.diyFor);
    const offerOf = (list) => ({ tier: 6, source: 'merge', slots: list.map((id) => ({ kind: 'chess', id, price: 0, sold: false })) });
    const worth = prtsBuyScore(h.m, p0, KJ_DEGENBRECHER, ctx);
    const otherWorth = prtsBuyScore(h.m, p0, other, ctx);
    const supply = stackSupplyPoints(h.m, p0, ctx, KJ_DEGENBRECHER).points;
    t.diagnostic(`Degenbrecher ${worth.toFixed(1)} (stack supply ${supply.toFixed(1)}), ${other} ${otherWorth.toFixed(1)}`);
    assert.ok(supply > 0, 'its Kjerag stacks are part of its worth');
    assert.equal(prtsOfferPick(h.m, p0, offerOf([KJ_DEGENBRECHER]), ctx).score, worth,
      'the offer values it by the same buy score as a shop card');
    const pick = prtsOfferPick(h.m, p0, offerOf([other, KJ_DEGENBRECHER]), ctx);
    assert.equal(pick.idx, worth > otherWorth ? 1 : 0, 'the pick is the higher worth');
  } finally {
    h.m.dispose();
  }
});

// Flametail (garrison_149_a / garrison_149_b -> SERVER_POOL_CHAR pool_char_pinus)
const FLAMETAIL = 'chess_char_4_19_a';
const PINUS_OPS = ['chess_char_1_19_a', 'chess_char_2_18_a', 'chess_char_4_20_a'];

function pinusSeat(seed, { round = 9, level = 5, funds = 40, investor = false } = {}) {
  const s = seat(seed, { round, level, funds });
  const { h, gd, p0 } = s;
  h.m.disabledBonds = new Set();
  // Ensure Flametail and all Pinus pool ops are present in this match's pool with spare copies.
  for (const id of [FLAMETAIL, ...PINUS_OPS]) {
    const base = gd.baseIdOf(id);
    if (!h.m.pool.entries.has(base)) {
      const cap = Math.max(6, gd.poolCopies(id) || 6);
      h.m.pool.entries.set(base, { cap, left: cap, tier: gd.tierOf(id) });
    } else {
      const e = h.m.pool.entries.get(base);
      if (e.left < 6) e.left = 6;
    }
  }
  if (investor) {
    // Activate investShip (2x repeat) by placing distinct Investor operators on the board.
    const invOps = (gd.visibleChess || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && (gd.chess(id)?.bonds || []).includes('investShip') && gd.baseIdOf(id) !== gd.baseIdOf(FLAMETAIL));
    const need = gd.bond('investShip')?.activeCount ?? 3;
    for (let i = 0; i < Math.min(need, invOps.length); i++) {
      const tile = legalTileFor(h.m, p0, invOps[i]);
      if (tile) give(h.m, p0, invOps[i], 'board', tile);
    }
    p0.recompute();
  }
  return s;
}

test('SP19 (Pillar 1-j): 1st Flametail obtain grant + cascade merge matches real ps.buy() bit-for-bit', () => {
  let verified = false;
  for (const seed of [201, 202, 203, 204, 205, 206, 207, 208]) {
    const { h, gd, p0, card, pairUp } = pinusSeat(seed, { round: 9, level: 5, funds: 40 });
    try {
      assert.equal(hasObtainPoolCharGrant(gd, FLAMETAIL), true, 'Flametail has SERVER_POOL_CHAR on gain');
      assert.equal(hasObtainPoolCharGrant(gd, 'chess_char_1_01_a'), false, 'non-grant operator returns false');
      // Pair up every Pinus pool operator so whichever one Flametail grants triggers a cascade merge!
      for (const pid of PINUS_OPS) pairUp(pid);
      p0.shop.slots[0] = card(FLAMETAIL);

      const snapBefore = JSON.stringify({
        shop: h.m.rngShop.state(),
        meta: h.m.rngMeta.state(),
        hand: p0.hand.map((q) => q && `${q.uid}:${q.id}`),
        offers: p0.offers.length,
      });
      const cascade = predictObtainCascade(h.m, p0, FLAMETAIL);
      assert.ok(cascade, 'cascade prediction returned');
      assert.equal(cascade.granted.length, 1, '1x repeat grants 1 Pinus operator');
      assert.equal(cascade.mergeOffers.length, 1, 'granted op triggers 1 cascade merge offer');
      assert.equal(cascade.mergeOffers[0].isRoot, false, 'merge is a cascade merge, not the root buy');
      // Reading changed no live state
      assert.equal(JSON.stringify({
        shop: h.m.rngShop.state(),
        meta: h.m.rngMeta.state(),
        hand: p0.hand.map((q) => q && `${q.uid}:${q.id}`),
        offers: p0.offers.length,
      }), snapBefore);

      const beforeIds = new Set(p0.allChess().map((q) => q.uid));
      assert.ok(p0.buy(0).ok, 'real Flametail buy succeeds');
      const newOffers = p0.offers.map((o) => (o.slots || []).map((x) => x.id));
      assert.deepEqual(newOffers, cascade.mergeOffers.map((o) => o.ids), 'cascade merge offer matches bit-for-bit');
      assert.equal(h.m.rngShop.state(), cascade.rng.state(), 'rngShop ends bit-for-bit identical');
      assert.equal(h.m.rngMeta.state(), cascade.rngMeta.state(), 'rngMeta ends bit-for-bit identical');
      const mergedElite = p0.allChess().find((q) => !beforeIds.has(q.uid) && gd.isGolden(q.id));
      assert.ok(mergedElite && gd.baseIdOf(mergedElite.id) === cascade.granted[0].base, 'real cascade merged the predicted op');
      verified = true;
      break;
    } finally {
      h.m.dispose();
    }
  }
  assert.ok(verified, 'verified 1x Flametail cascade parity');
});

test('SP19 (Pillar 1-j): 3rd Flametail under Investor 2x matches Elite merge + 2x2=4 Pinus grants + cascades bit-for-bit', () => {
  const { h, p0, card, pairUp } = pinusSeat(211, { round: 10, level: 6, funds: 50, investor: true });
  try {
    assert.equal(h.m.dispatcher.investRepeat(p0), 2, 'Investor 2x active');
    pairUp(FLAMETAIL);
    for (const pid of PINUS_OPS) pairUp(pid);
    p0.shop.slots[0] = card(FLAMETAIL);

    const cascade = predictObtainCascade(h.m, p0, FLAMETAIL);
    assert.ok(cascade, 'Investor 2x Elite Flametail cascade returned');
    assert.equal(cascade.granted.length, 4, 'Elite garrison_149_b (count 2) x Investor (2) = 4 Pinus grants');
    assert.ok(cascade.mergeOffers.length >= 2, 'root Flametail merge + at least 1 cascade merge');
    assert.equal(cascade.mergeOffers[0].isRoot, true, 'root Flametail merge offer runs first');

    assert.ok(p0.buy(0).ok, 'real 3rd Flametail buy succeeds');
    const realOffers = p0.offers.map((o) => (o.slots || []).map((x) => x.id));
    assert.deepEqual(realOffers, cascade.mergeOffers.map((o) => o.ids), 'all root + cascade offers match bit-for-bit');
    assert.equal(h.m.rngShop.state(), cascade.rng.state(), 'rngShop ends bit-for-bit identical');
    assert.equal(h.m.rngMeta.state(), cascade.rngMeta.state(), 'rngMeta ends bit-for-bit identical');
  } finally {
    h.m.dispose();
  }
});

test('SP19 (Pillar 1-j): prtsSpendPlan prices non-merging 1st Flametail cascade merge higher and aligns post-cascade step 1', () => {
  const { h, gd, p0, card, pairUp } = pinusSeat(221, { round: 9, level: 5, funds: 40 });
  try {
    for (const pid of PINUS_OPS) pairUp(pid);
    p0.botStrategyState.prts.role = 'hyper';
    p0.shop.slots = p0.shop.slots.map((x, i) => (i === 0 ? card(FLAMETAIL) : (x ? { ...x, sold: true } : x)));

    const cascade = predictObtainCascade(h.m, p0, FLAMETAIL);
    assert.ok(cascade && cascade.mergeOffers.length === 1, 'setup triggers 1 cascade merge');

    // Compare live spend plan WITH rngMeta cascade prediction vs opaque rngMeta (brick/no cascade read)
    const planWithCascade = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    const optWith = planWithCascade.options.find((o) => o.idx === 0);
    const realMeta = h.m.rngMeta;
    h.m.rngMeta = Object.assign(() => realMeta(), { state: () => 'opaque' });
    let optWithout;
    try {
      const planWithout = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
      optWithout = planWithout.options.find((o) => o.idx === 0);
    } finally {
      h.m.rngMeta = realMeta;
    }
    assert.ok(optWith && optWith.hasObtainCascade && optWith.cascadeOfferBonus > 0, 'plan tags and bonuses cascade merge');
    assert.ok(optWith.v > (optWithout?.v ?? 0) + 14, 'cascade merge scores strictly higher than non-cascade buy');

    // Verify post-cascade rngShop + taken yields exact future step 1 shop after real buy + reward pick
    const pick = prtsOfferPick(h.m, p0, {
      tier: cascade.mergeOffers[0].tier,
      source: 'merge',
      slots: cascade.mergeOffers[0].ids.map((x) => ({ kind: 'chess', id: x, price: 0, sold: false })),
    }, buildContext(h.m, p0));
    const afterTaken = new Map(cascade.taken);
    if (pick.idx >= 0) {
      const pb = gd.baseIdOf(cascade.mergeOffers[0].ids[pick.idx]);
      afterTaken.set(pb, (afterTaken.get(pb) || 0) + 1);
    }
    const predictedNext = peekFutureShops(h.m, p0, 1, { rng: cascade.rng, taken: afterTaken })[0];
    assert.ok(p0.buy(0).ok, 'real Flametail buy succeeds');
    if (pick.idx >= 0) assert.ok(p0.pickReward(pick.idx).ok, 'real cascade reward pick succeeds');
    assert.ok(p0.refresh().ok, 'real refresh succeeds');
    assert.deepEqual(
      p0.shop.slots.map((x) => x?.id ?? null),
      predictedNext.slots.map((x) => x?.id ?? null),
      'post-cascade step-1 shop matches peekFutureShops bit-for-bit',
    );
  } finally {
    h.m.dispose();
  }
});
