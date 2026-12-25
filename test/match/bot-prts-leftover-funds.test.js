// (fork) PRTS's leftover pass (crew-docs/PRTS-playbook.md row SP15; server/match/botPrtsEconomy.js prtsLeftoverSpend,
// wired in botPrts.js PRTS_PLACEMENT finishLayout): once her layout stands, the funds the prep end would lose go into a
// level-up her curve takes by the next round, then into the live shop's cards her buy score values above 0. A strategy
// that keeps its funds (gamedata.js leftoverKeptBands) has no leftovers, so nothing is spent; nothing of no value is
// bought; the same seat state gives the same purchases.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContext,
  LEFTOVER_MAX_BUYS,
  MERGE_OFFER_NOW,
  prtsBuyScore,
  prtsLeftoverSpend,
} from '../../server/match/botPrtsEconomy.js';
import { prtsLeftoverLevelPrice } from '../../server/match/botPrtsMacro.js';
import { PRTS_PLACEMENT } from '../../server/match/botPrts.js';
import { give, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/**
 * A co-op ABYSS PRTS seat 0 at `round`, shop `level`, `funds`, emptied, on a strategy that loses its funds at prep end
 * (band_justin; `band` replaces it), the shop showing `ids` (operator cards at their data price, the rest empty).
 */
function seat(seed, { round = 6, level = 3, funds = 3, band = 'band_justin', ids = null } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  p0.bandId = band;
  p0.lp = 25;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = level;
  p0.shop.upgradePrice = 99;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  p0.funds = funds;
  const { chess, item } = gd.shopSlots(level);
  const plain = (gd.visibleChess || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
    && (gd.tierOf(id) || 1) <= Math.min(level, 2) && gd.mergeCount(id) === 3 && h.m.pool.left(gd.baseIdOf(id)) >= 4);
  const shown = ids ?? plain.slice(0, chess);
  p0.shop.slots = [
    ...Array.from({ length: chess }, (_, i) => (shown[i]
      ? { kind: 'chess', id: shown[i], basePrice: gd.chessPrice(shown[i]), frozen: false, sold: false }
      : null)),
    ...Array.from({ length: item }, () => null),
  ];
  p0.shop.layout = { chess, item };
  return { h, gd, p0, plain };
}

/** What the pass bought and left, as plain data (for the determinism check). */
const outcome = (p0, note) => ({
  note,
  funds: p0.funds,
  level: p0.shop.level,
  owned: p0.allChess().map((p) => p.id).sort(),
  sold: p0.shop.slots.map((s) => (s ? !!s.sold : null)),
});

test('SP15: funds the prep end would lose buy the shop cards she values above 0, best first', () => {
  const { h, p0 } = seat(15001);
  try {
    const start = p0.funds;
    // the best card she can pay now, by her buy score
    const ctx = buildContext(h.m, p0);
    const best = p0.shop.slots
      .map((s) => (s && s.kind === 'chess' && p0.priceOf(s) <= start
        ? { id: s.id, v: prtsBuyScore(h.m, p0, s.id, ctx, { offerAt: MERGE_OFFER_NOW }) } : null))
      .filter(Boolean)
      .sort((a, b) => b.v - a.v)[0];
    const note = prtsLeftoverSpend(h.m, p0);
    assert.equal(note.kept, false);
    assert.equal(note.from, start);
    assert.ok(note.buys.length >= 1, `something bought: ${JSON.stringify(note)}`);
    assert.ok(note.buys.length <= LEFTOVER_MAX_BUYS);
    assert.equal(note.buys[0].id, best.id, 'the best card first');
    for (const b of note.buys) assert.ok(b.score > 0, `${b.id} worth ${b.score}`);
    assert.equal(note.left, p0.funds);
    assert.ok(p0.funds < start, 'funds went into the cards');
    assert.deepEqual(p0.botStrategyState.prts.leftover, note, 'the note is kept for this prep');
  } finally {
    h.m.dispose();
  }
});

test('SP15: a strategy that keeps its funds has no leftovers: what she holds (a foreseen buy included) stays', () => {
  const { h, gd, p0 } = seat(15002, { funds: 7 });
  try {
    const keeper = gd.leftoverKeptBands[0];
    assert.ok(keeper, 'the data names a strategy that keeps its funds');
    p0.bandId = keeper;
    // she holds her funds for a card her spending plan foresees: on this strategy they carry to the next prep anyway
    const note = prtsLeftoverSpend(h.m, p0);
    assert.equal(note.kept, true);
    assert.equal(note.buys.length, 0);
    assert.equal(note.level, 0);
    assert.equal(p0.funds, 7, 'nothing spent');
    assert.ok(p0.shop.slots.every((s) => !s || !s.sold), 'nothing bought');
  } finally {
    h.m.dispose();
  }
});

test('SP15: never a card of no value, never the last free hand slots, nothing in the last round', () => {
  const { h, gd, p0, plain } = seat(15003, { funds: 9 });
  try {
    // every card she buys scored above 0 at the moment she bought it (the note keeps that score), and a card that
    // scores 0 or less is left in the shop
    const ctx = buildContext(h.m, p0);
    const before = p0.shop.slots.map((s) => (s && s.kind === 'chess' ? prtsBuyScore(h.m, p0, s.id, ctx, { offerAt: MERGE_OFFER_NOW }) : null));
    const note = prtsLeftoverSpend(h.m, p0);
    for (const b of note.buys) assert.ok(b.score > 0);
    p0.shop.slots.forEach((s, i) => {
      if (s && before[i] != null && before[i] <= 0) assert.ok(!s.sold, `slot ${i} (score ${before[i]}) not bought`);
    });
  } finally {
    h.m.dispose();
  }
  // a hand with one free slot: the pass keeps it (LEFTOVER_FREE_HAND) and buys no card that takes it
  const s2 = seat(15004, { funds: 9 });
  try {
    const free = s2.p0.hand.length - 1;
    const filler = s2.plain.filter((id) => !s2.p0.shop.slots.some((x) => x && s2.gd.baseIdOf(x.id) === s2.gd.baseIdOf(id)));
    for (let i = 0; i < free; i++) give(s2.h.m, s2.p0, filler[i % filler.length], 'hand');
    assert.equal(s2.p0.hand.filter((x) => !x).length, 1);
    const note = prtsLeftoverSpend(s2.h.m, s2.p0);
    assert.equal(note.buys.length, 0, JSON.stringify(note));
    assert.equal(s2.p0.funds, 9);
  } finally {
    s2.h.m.dispose();
  }
  // the last round: funds have no next prep to serve
  const s3 = seat(15005, { funds: 9 });
  try {
    s3.h.m.round = s3.gd.lastRound;
    const note = prtsLeftoverSpend(s3.h.m, s3.p0);
    assert.equal(note.buys.length, 0);
    assert.equal(s3.p0.funds, 9);
  } finally {
    s3.h.m.dispose();
  }
  assert.ok(gd && plain.length > 0);
});

test('SP15: a level-up her curve takes by the next round comes first, at this round\'s price', () => {
  const { h, p0 } = seat(15006, { round: 6, level: 2, funds: 4 });
  try {
    p0.shop.upgradePrice = 3;
    const price = prtsLeftoverLevelPrice(h.m, p0);
    assert.equal(price, 3, 'level 2 is below her curve\'s target for the next round');
    const note = prtsLeftoverSpend(h.m, p0);
    assert.equal(note.level, 3);
    assert.equal(p0.shop.level, 3);
    assert.ok(p0.funds <= 1, `the rest went on a card or stays: ${p0.funds}`);
    // with too few funds for it, no level-up (and the cards still get the funds)
    const s = seat(15007, { round: 6, level: 2, funds: 2 });
    try {
      s.p0.shop.upgradePrice = 3;
      assert.equal(prtsLeftoverLevelPrice(s.h.m, s.p0), 0);
      assert.equal(prtsLeftoverSpend(s.h.m, s.p0).level, 0);
    } finally {
      s.h.m.dispose();
    }
  } finally {
    h.m.dispose();
  }
});

test('SP15: the same seat state gives the same purchases (deterministic)', () => {
  const runs = [15008, 15008].map((seed) => {
    const { h, p0 } = seat(seed, { funds: 5 });
    try {
      return outcome(p0, prtsLeftoverSpend(h.m, p0));
    } finally {
      h.m.dispose();
    }
  });
  assert.deepEqual(runs[0], runs[1]);
});

test('SP15: her finishLayout owner runs the pass after the layout and leaves the temp row empty for Ready', () => {
  const { h, p0 } = seat(15009, { funds: 4 });
  try {
    const next = () => undefined;
    PRTS_PLACEMENT.at.finishLayout({ match: h.m, player: p0, args: [], next });
    const note = p0.botStrategyState.prts.leftover;
    assert.ok(note && note.round === h.m.round, 'the pass ran this prep');
    assert.ok(note.buys.length >= 1 || note.level > 0, JSON.stringify(note));
    assert.ok(!(p0.temp || []).some(Boolean), 'nothing left in the temp row');
    assert.ok(p0.hand.some((x) => !x), 'a hand slot stays free');
  } finally {
    h.m.dispose();
  }
});
