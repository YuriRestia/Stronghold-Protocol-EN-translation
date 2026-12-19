// PRTS trait reader (server/match/botPrtsTraits.js; crew-docs/PRTS-playbook.md rows 6h2, 6h3, 6j, 6j2): what each
// event pays, read from data/garrisons.json and data/bonds.json, the buy-and-sell rule (taken only above break-even)
// and the value of a stack supplier by what its stacks reach on her board. Operators by id; names from
// data/i18n/en.json in the comments only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildContext, findCycleCandidate, prtsBuyScore } from '../../server/match/botPrtsEconomy.js';
import { peekSameBondResult } from '../../server/match/botPrtsItems.js';
import {
  allianceEffectValues,
  allianceEventEffects,
  allianceGainFor,
  classifyTraitTable,
  compareSupplyLines,
  obtainRepeat,
  POINTS_PER_FUND,
  prtsNoteBattleGains,
  recurringSupply,
  stackSupplyPoints,
  SUPPLY_SHARED_W,
  traitBuyValues,
  traitsOf,
} from '../../server/match/botPrtsTraits.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

const GREYY = 'chess_char_1_14_a'; // Agile; garrison_67_a: on sale +1 fund at the next prep
const TEXAS = 'chess_char_1_08_a'; // Siracusa, Solo; garrison_120_a: on sale a free refresh
const PROVENCE = 'chess_char_1_07_a'; // Siracusa; garrison_113_a: on obtain a free refresh
const VULPISFOGLIA = 'chess_char_3_18_a'; // Siracusa, Swift; garrison_71_a: on obtain +6 to her own alliances
const TIPPI = 'chess_char_2_13_a'; // Swift, Agile; garrison_80_a: on entering prep +2 to her own active alliances
const LAPPLAND = 'chess_char_2_16_a'; // Siracusa; garrison_123_a: first manual refresh of the round, +4 Siracusa
const GRAIN_BUDS = 'chess_char_2_04_a'; // Yan, Agile; garrison_31_a: prep end, +1 active Yan per operator obtained
const ASTGENNE = 'chess_char_6_16_a'; // garrison_121_a: prep end, +2 active Agile / Arcane per 3 funds spent
const SWIRE_WIT = 'chess_char_3_04_a'; // Swire the Elegant Wit, Yan / Investor; garrison_98_a: prep end +1 fund
const FLAMETAIL = 'chess_char_4_19_a'; // garrison_149_a: on obtain one operator of pool_char_pinus
const ARCHETTO = 'chess_char_3_21_a'; // Laterano, Agile; garrison_150_a: on entering prep +3 to active alliances
const INSIDER = 'chess_char_1_01_a'; // Laterano, Swift
const WILD_MANE = 'chess_char_1_19_a'; // Kazimierz, Swift
const LISKARM = 'chess_char_1_20_a';
const CAPER = 'chess_char_1_09_a';
const PROVENCE_ELITE = 'chess_char_1_07_b';
const UNDERFLOW = 'chess_char_1_04_a';
const INDIGO = 'chess_char_1_17_a';
const COMMUNICATOR = 'chess_item_2_06_e_a'; // Simple Communicator: a random operator sharing an alliance with the carrier

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** A co-op ABYSS match of PRTS seats with seat 0 emptied and set to `round` / `level` / `funds`. */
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
  const setShop = (chessIds = [], itemId = null) => {
    const { chess, item } = gd.shopSlots(level);
    const slot = (kind, id) => (id ? {
      kind, id, basePrice: kind === 'chess' ? gd.chessPrice(id) : gd.itemPrice(id), frozen: false, sold: false,
    } : null);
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
  // operators whose traits act only in battle and do not scale with stacks, outside the alliances named here
  const plainTier = (tier, avoid = []) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier
    && !gd.isGolden(id) && !gd.chess(id)?.diyFor && h.m.pool.left(gd.baseIdOf(id)) >= 3
    && traitsOf(gd, gd.chess(id)).every((t) => t.event === 'battle' && t.kind === 'combat')
    && !(gd.chess(id)?.bonds || []).some((b) => avoid.includes(b)));
  return { h, gd, p0, setShop, field, plainTier };
}

const kinds = (gd, id) => traitsOf(gd, gd.chess(id)).map((t) => `${t.event}:${t.kind}${t.counter ? `/${t.counter}` : ''}`);

test('PRTS traits: the reader classifies real traits by event and reward from the data (row 6h3)', () => {
  const { h, gd } = seat(40001, { round: 3, level: 2, funds: 0 });
  try {
    assert.deepEqual(kinds(gd, GREYY), ['sell:funds'], 'Greyy pays a fund next prep on sale');
    assert.equal(traitsOf(gd, gd.chess(GREYY))[0].amount, 1);
    assert.deepEqual(kinds(gd, TEXAS), ['sell:refresh'], 'Texas: a free refresh on sale');
    assert.deepEqual(kinds(gd, PROVENCE), ['obtain:refresh'], 'Provence: a free refresh on obtain');
    const vulp = traitsOf(gd, gd.chess(VULPISFOGLIA))[0];
    assert.deepEqual([vulp.event, vulp.kind, vulp.target, vulp.amount, vulp.requireActive], ['obtain', 'stacks', 'own', 6, false],
      'Vulpisfoglia: +6 stacks to her own alliances on obtain, no activation needed');
    const tippi = traitsOf(gd, gd.chess(TIPPI))[0];
    assert.deepEqual([tippi.event, tippi.kind, tippi.target, tippi.amount, tippi.requireActive, tippi.inBoard],
      ['prepStart', 'stacks', 'own', 2, true, true], 'Tippi: +2 to her own active alliances each prep, on the board');
    const lapp = traitsOf(gd, gd.chess(LAPPLAND))[0];
    assert.deepEqual([lapp.event, lapp.kind, lapp.amount, lapp.nthRefresh, lapp.bonds], ['refresh', 'stacks', 4, 1, ['siracusaShip']],
      'Lappland: a refresh-rewarding trait');
    assert.deepEqual(kinds(gd, GRAIN_BUDS), ['prepEnd:stacks/obtained'], 'Grain Buds counts operators obtained');
    assert.deepEqual(kinds(gd, ASTGENNE), ['prepEnd:stacks/spent'], 'Astgenne counts funds spent');
    const swire = traitsOf(gd, gd.chess(SWIRE_WIT))[0];
    assert.deepEqual([swire.event, swire.kind, swire.handIfActive], ['prepEnd', 'funds', ['yanShip', 'investShip']],
      'an Investor member: a fund each prep end, in the hand only with Yan or Investor active');
    assert.deepEqual(kinds(gd, FLAMETAIL), ['obtain:unit'], 'Flametail: an operator on obtain');

    // the alliances' own event effects (data/bonds.json buffs)
    const fx = allianceEventEffects(gd);
    assert.ok(fx.some((e) => e.bond === 'investShip' && e.kind === 'repeat' && e.atLayers === 0 && e.times === 2));
    assert.ok(fx.some((e) => e.bond === 'investShip' && e.kind === 'repeat' && e.atLayers === 100 && e.times === 3));
    assert.ok(fx.some((e) => e.bond === 'visiShip' && e.kind === 'funds' && e.every === 10 && e.amount === 2));
    assert.ok(fx.some((e) => e.bond === 'visiShip' && e.kind === 'price' && e.bb.layer2 === 150));

    const table = classifyTraitTable(gd);
    for (const k of ['obtain:funds', 'obtain:refresh', 'obtain:stacks', 'obtain:unit', 'obtain:item', 'sell:funds',
      'sell:refresh', 'sell:offer', 'prepStart:stacks', 'prepEnd:stacks', 'prepEnd:funds', 'refresh:stacks',
      'prepEnd:stacks/obtained', 'prepEnd:stacks/spent']) {
      assert.ok(table[k] > 0, `${k} is read for some operator: ${JSON.stringify(table)}`);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: a buy-and-sell is taken only above break-even (rows 6h2, 6h3)', () => {
  const { h, gd, p0, setShop, field } = seat(40002, { round: 5, level: 3, funds: 8 });
  try {
    setShop([GREYY]);
    const slot = p0.shop.slots[0];
    assert.equal(p0.priceOf(slot), 2);
    const even = traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 2);
    assert.equal(even.buySell, 0, 'Greyy at 2: the sale (1) and the next fund (1) break even');
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), -1, 'break-even is not taken');
    slot.basePrice = 1;
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 1).buySell, 1);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'at price 1 it pays a fund');

    // Investor repeats obtain traits (effectsMeta.js investRepeat): Provence's free refresh twice pays, Greyy's sale
    // trait is not repeated
    p0.bonds.investShip = { count: 3, active: true, tier: 1, layers: 0 };
    assert.equal(obtainRepeat(gd, p0), 2);
    assert.ok(traitBuyValues(h.m, p0, buildContext(h.m, p0), PROVENCE, 2).buySell > 0, 'Provence under Investor');
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 2).buySell, 0, 'Greyy under Investor still even');
    delete p0.bonds.investShip;
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), PROVENCE, 2).buySell, 0, 'Provence alone breaks even');

    // stacks on obtain count by what they reach: Vulpisfoglia's +6 to Siracusa and Swift
    const before = traitBuyValues(h.m, p0, buildContext(h.m, p0), VULPISFOGLIA, 3);
    assert.ok(!(before.buySell > 0), `no active Siracusa or Swift: nothing reached (${before.buySell})`);
    field([TEXAS, LAPPLAND, PROVENCE, INSIDER, WILD_MANE]);
    assert.ok(p0.bonds.siracusaShip?.active && p0.bonds.swiftShip?.active);
    const after = traitBuyValues(h.m, p0, buildContext(h.m, p0), VULPISFOGLIA, 3);
    const stackFunds = after.rewards.filter((r) => r.kind === 'stacks' && r.on === 'obtain');
    assert.deepEqual(stackFunds.map((r) => [r.bond, r.amount]).sort(), [['siracusaShip', 6], ['swiftShip', 6]]);
    assert.ok(after.buySell > 0, `Siracusa (3 fielded) and Swift (2 fielded) make it pay: ${after.buySell}`);
    setShop([VULPISFOGLIA]);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'and the cycle takes it');
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: a stack supplier for an alliance with no source outscores an equal unit, by what it unlocks (rows 6j, 6j2)', () => {
  const { h, gd, p0, field, plainTier } = seat(40003, { round: 4, level: 2, funds: 9 });
  try {
    field([GREYY, INSIDER]);
    const ctx0 = buildContext(h.m, p0);
    // "equal" by data: the same price and the same merge count (gd.mergeCount); an operator that merges from fewer
    // copies (Kazemaru, 2) is worth a pair ticket from its first copy, a value Tippi's supply is not measured against.
    // Kazemaru is the only plain tier 2 operator in the data, so the plain units of her price at her tier or above
    // (tier 3 also costs 3: Meteor) stand in; a higher tier at the same price is no weaker a comparison
    const avoid = ['skillfulShip', 'swiftShip'];
    const plain = [...plainTier(2, avoid), ...plainTier(3, avoid)].filter((id) => gd.chessPrice(id) === gd.chessPrice(TIPPI)
      && gd.mergeCount(id) === gd.mergeCount(TIPPI));
    assert.ok(plain.length, 'a plain operator of tier 2 or above, of the same price and merge count');
    const plainBest = Math.max(...plain.map((id) => prtsBuyScore(h.m, p0, id, ctx0)));
    const s0 = stackSupplyPoints(h.m, p0, ctx0, TIPPI);
    assert.ok(s0.points > 0 && s0.bonds.every((b) => b.sole), `Tippi supplies Agile and Swift, no other source: ${JSON.stringify(s0)}`);
    assert.ok(prtsBuyScore(h.m, p0, TIPPI, ctx0) > plainBest, 'over every plain unit of her price');

    // more fielded units the stacks reach: worth more
    field([WILD_MANE]);
    const s1 = stackSupplyPoints(h.m, p0, buildContext(h.m, p0), TIPPI);
    const swift = (s) => s.bonds.find((b) => b.bond === 'swiftShip').points;
    assert.ok(swift(s1) > swift(s0), `a third Swift unit fielded: ${swift(s0)} -> ${swift(s1)}`);

    // another owned source of Agile (Archetto, +3 each prep to her own active alliances): Tippi's Agile supply is no
    // longer the only one (the shared weight), while each stack is worth more: one more fielded Agile unit, and the two
    // sources reach Agile's 40-stack milestone (data/bonds.json skillfulShip layerMilestones) before the boss round
    const agile = (s) => s.bonds.find((b) => b.bond === 'skillfulShip');
    field([ARCHETTO]);
    const s2 = stackSupplyPoints(h.m, p0, buildContext(h.m, p0), TIPPI);
    assert.ok(agile(s1).sole && !agile(s2).sole, 'shared after Archetto');
    assert.ok(agile(s2).fundsPerStack > agile(s1).fundsPerStack, `${agile(s1).fundsPerStack} -> ${agile(s2).fundsPerStack}`);
    assert.ok(Math.abs(agile(s2).points - agile(s2).stacks * agile(s2).fundsPerStack * POINTS_PER_FUND * SUPPLY_SHARED_W) < 1e-9);

    // a supplier whose stacks cannot work here (Grain Buds stacks an active Yan only) supplies nothing
    assert.equal(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), GRAIN_BUDS).points, 0);
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: round 4 of the recorded seed-42 match, seat s0: the lines her logic finds (rows 6j, 6j2)', (t) => {
  // I:/Downloads/coop-ABYSS-seed-42.json.gz, round 4, seat s0, the shop after the paid refresh: Lappland, Tippi, Grain
  // Buds, Greyy and the Simple Communicator, 7 funds, shop level 2; Siracusa 4 stacks, Swift 2; she then bought and
  // sold Greyy, bought Lappland and Grain Buds and turned Agile on with no way to stack it
  const { h, gd, p0, setShop, field } = seat(42, { round: 4, level: 2, funds: 7 });
  try {
    field([INSIDER, PROVENCE_ELITE, TEXAS, GREYY, WILD_MANE, LAPPLAND, CAPER, LISKARM]);
    for (const id of [UNDERFLOW, INDIGO]) give(h.m, p0, id, 'hand');
    p0.layers.siracusaShip = 4;
    p0.layers.swiftShip = 2;
    p0.recompute();
    setShop([LAPPLAND, TIPPI, GRAIN_BUDS, GREYY], COMMUNICATOR);
    const ctx = buildContext(h.m, p0);
    const nm = (id) => gd.chess(id)?.appellation ?? id;
    const score = (id) => prtsBuyScore(h.m, p0, id, ctx);
    const tippi = stackSupplyPoints(h.m, p0, ctx, TIPPI);
    t.diagnostic(`buy scores: ${[LAPPLAND, TIPPI, GRAIN_BUDS, GREYY].map((id) => `${nm(id)} ${score(id).toFixed(1)}`).join(', ')}`);
    t.diagnostic(`Tippi supply ${tippi.points.toFixed(1)}: ${tippi.bonds.map((b) => `${b.bond} ${b.stacks} stacks x ${b.fundsPerStack.toFixed(2)}`).join(', ')}`);
    assert.ok(tippi.bonds.some((b) => b.bond === 'skillfulShip') && tippi.bonds.some((b) => b.bond === 'swiftShip'),
      'Tippi turns Agile on and stacks it and Swift');
    assert.ok(score(TIPPI) > score(GRAIN_BUDS), 'Tippi over Grain Buds, whose trait needs Yan');
    assert.equal(findCycleCandidate(h.m, p0, ctx), -1, 'no buy-and-sell of Greyy at break-even');

    // the Communicator line and the unit cards, compared by the same logic
    const rec = gd.item(COMMUNICATOR);
    const lines = [];
    for (const piece of p0.allChess()) {
      const id = peekSameBondResult(h.m, p0, piece);
      if (id) lines.push({ id, price: gd.itemPrice(COMMUNICATOR), via: `Communicator on ${nm(piece.id)}` });
    }
    for (const id of [LAPPLAND, TIPPI, GRAIN_BUDS, GREYY]) lines.push({ id, price: gd.chessPrice(id), via: 'card' });
    const ranked = compareSupplyLines(h.m, p0, ctx, lines);
    t.diagnostic(`lines: ${ranked.slice(0, 5).map((l) => `${l.via} -> ${nm(l.id)} ${l.points.toFixed(1)} - ${l.price}`).join('; ')}`);
    assert.ok(rec && ranked[0].points > 0, 'the best line supplies stacks');
    assert.ok(ranked.some((l) => l.via === 'card' && l.id === TIPPI && l.net > 0), 'the Tippi card is a line');
  } finally {
    h.m.dispose();
  }
});

// Kjerag fixtures (data/chess.json bonds include kjeragShip): the three battle stack sources and the members around them
const PRAMANIX = 'chess_char_3_14_a'; // garrison_28_a: an enemy in range enters freeze, 50%: Kjerag +1, no cap
const SILVERASH = 'chess_char_4_22_a'; // garrison_28_a, same trait
const REIGNFROST = 'chess_char_5_14_a'; // garrison_126_a: hands garrison_29_a (60%, cap 200) to the Kjerag in front
const DEGENBRECHER = 'chess_char_6_19_a'; // garrison_155_a: on deploy +8 to her own active alliances, at most 24
const MATTERHORN = 'chess_char_1_02_a';
const CLIFFHEART = 'chess_char_2_03_a';
const SNOW_HUNTER = 'chess_char_3_11_a';
const GNOSIS = 'chess_char_4_13_a'; // profile rows: suppliesStatus.freeze > 0 in every band

test('PRTS traits: uncapped and handed-on battle stack traits supply their alliance (UV1, alliance step 1)', () => {
  const { h, gd, p0, field } = seat(40007, { round: 10, level: 5, funds: 0 });
  try {
    const kj = 'kjeragShip';
    const supplyOf = (id) => recurringSupply(h.m, p0, buildContext(h.m, p0), gd.chess(id)).get(kj) || 0;
    // the readings the data gives
    const pram = traitsOf(gd, gd.chess(PRAMANIX))[0];
    assert.deepEqual([pram.kind, pram.cap, pram.prob, pram.perEvent, pram.status], ['battleStacks', null, 0.5, 1, 'freeze']);
    const rf = traitsOf(gd, gd.chess(REIGNFROST))[0];
    assert.deepEqual([rf.kind, rf.checkBond, rf.grants?.kind, rf.grants?.bonds, rf.grants?.prob, rf.grants?.cap],
      ['grant', [kj], 'battleStacks', [kj], 0.6, 200], 'Reignfrost hands the 60% freeze trait to a Kjerag member');

    // Kjerag on (3 members) without a freeze supplier and no battle yet: the default finds no freeze, so 0
    field([MATTERHORN, CLIFFHEART, SNOW_HUNTER]);
    assert.ok(p0.bonds[kj]?.active, 'Kjerag is active');
    for (const id of [PRAMANIX, SILVERASH, REIGNFROST]) assert.equal(supplyOf(id), 0, `${id}: no freeze on her board`);

    // with Gnosis (measured freeze) fielded: one freeze entry per battle by default, × the trait's chance
    field([GNOSIS]);
    assert.equal(supplyOf(PRAMANIX), 0.5);
    assert.equal(supplyOf(SILVERASH), 0.5);
    assert.equal(supplyOf(REIGNFROST), 0.6, 'the handed trait, for one receiver');
    for (const id of [PRAMANIX, SILVERASH, REIGNFROST]) {
      assert.ok(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), id).points > 0, `${id} is valued as a Kjerag source`);
    }
    // a capped trait reads as before: Degenbrecher's cap
    assert.equal(supplyOf(DEGENBRECHER), 24);

    // her last battle measured Kjerag +30 with Degenbrecher (24 at most) and Pramanix, SilverAsh as event sources:
    // (30 - 24) / 2 = 3 per source; the planner's rehearsal of this round takes precedence once noted
    h.m.lastResults = new Map([[p0.playerId, {
      layerGains: { [kj]: 30 },
      unitStats: [PRAMANIX, SILVERASH, DEGENBRECHER, GNOSIS].map((defId, i) => ({ uid: i + 1, defId, kind: 'op' })),
    }]]);
    assert.equal(supplyOf(PRAMANIX), 3);
    assert.equal(supplyOf(REIGNFROST), 3);
    prtsNoteBattleGains(h.m, p0, {
      layerGains: { [kj]: 8 },
      pp: { unitStats: [PRAMANIX, REIGNFROST, MATTERHORN].map((defId, i) => ({ uid: i + 1, defId, kind: 'op' })) },
    });
    assert.equal(supplyOf(SILVERASH), 4, 'this round\'s rehearsal: 8 stacks over 2 sources');
    assert.equal(supplyOf(DEGENBRECHER), 24, 'still read by its cap');
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: an alliance effect\'s numbers at her stack level, from data/bonds.json (alliance step 2)', () => {
  const { h, gd, p0, field } = seat(40008, { round: 10, level: 5, funds: 0 });
  try {
    const close = (a, b) => Math.abs(a - b) < 1e-9;
    // data/bonds.json kjeragShip: base_ex_damage_scale 1.35 + ex_damage_scale_per_stack 0.01 · L; storm 20 + 0.1 · L
    const kj = allianceEffectValues(gd, 'kjeragShip', 60);
    assert.ok(close(kj[0].value, 1.95) && kj[0].base === 'base_ex_damage_scale', JSON.stringify(kj));
    assert.ok(close(kj[1].value, 26), JSON.stringify(kj));
    // victoriaShip: base_damage_scale 1.25 + damage_scale_per_stack 0.008 · L
    assert.ok(close(allianceEffectValues(gd, 'victoriaShip', 25)[0].value, 1.45));
    // an alliance with no stack-dependent display value (investShip) gives none
    assert.deepEqual(allianceEffectValues(gd, 'investShip', 50), []);

    field([MATTERHORN, CLIFFHEART, SNOW_HUNTER]);
    p0.layers.kjeragShip = 40;
    const ctx = buildContext(h.m, p0);
    const g = allianceGainFor(h.m, p0, ctx, PRAMANIX, 'kjeragShip');
    assert.deepEqual([g.member, g.active, g.layers, g.reach], [true, true, 40, 'unread']);
    assert.ok(close(g.values[0].value, 1.75));
    const off = allianceGainFor(h.m, p0, ctx, GREYY, 'kjeragShip');
    assert.deepEqual([off.member, off.values.length], [false, 0], 'a non-member receives nothing');
  } finally {
    h.m.dispose();
  }
});
