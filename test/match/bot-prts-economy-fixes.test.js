// Targeted checks for the 6 PRTS economy fixes (eco1, seed 42 seat 3 review; playbook UV32, UV33):
// 1) bleedingWeak removed; level-up judged by what the next level opens and allowed before main buys;
// 2) frozen merge buy runs before prtsNativeSellJunk, pair mate locked, pair retention uses 3rd-copy odds;
// 3) Touch covers a seat only once its golden-chess condition holds, healer in hand counts, bench sale reads needs;
// 4) core members between thresholds get step value, band discount token is not burned as free cycle profit;
// 5) UV33 unified buy/sell valuation: no blanket low-tier singles sale or blind bench cap, leftover banking kept;
// 6) UV32 economy-reach effects tagged 'economy', payback/commitment cost, leaking anchor prefers combat.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isEconomyAlliance, obtainRepeatAlliance } from '../../server/match/botPrtsAllianceTable.js';
import {
  buildContext,
  prtsBuyScore,
  prtsLeftoverSpend,
  prtsNativeSellJunk,
  prtsSellBench,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import { scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { sustainNeedOf } from '../../server/match/botPrtsItems.js';
import {
  buildPrtsRoundPlan,
  hasTeamMedic,
  prtsCurveLevelPrice,
  prtsLevelWant,
  prtsState,
  teamMedicCoversSeat,
} from '../../server/match/botPrtsMacro.js';
import { prtsSecondAlliances } from '../../server/match/botPrtsSecondAlliance.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function makeSeat(seed, { round = 6, level = 3, funds = 10, lp = 25, band = 'band_justin', role = 'anchor' } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  for (const p of h.m.order) {
    if (p.bandId === 'band_amedic') p.bandId = 'band_cannot';
  }
  p0.bandId = band;
  p0.lp = lp;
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
  p0.botStrategyState = { prts: { role, designatedRole: role, foresight: true } };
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
  const plainTier = (tier, excludeBonds = []) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier
    && !gd.isGolden(id)
    && !gd.chess(id)?.diyFor
    && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
    && !(gd.chess(id)?.bonds || []).some((b) => excludeBonds.includes(b))
    && h.m.pool.left(gd.baseIdOf(id)) >= 3);
  return { h, gd, p0, slot, setShop, field, plainTier };
}

test('eco1 fix 1: bleedingWeak no longer blocks leveling a low-LP level-3 seat with few elites', () => {
  const { h, p0, setShop, field, plainTier } = makeSeat(42001, { round: 10, level: 3, funds: 12, lp: 7 });
  try {
    field(plainTier(2).slice(0, 6));
    setShop([]);
    p0.shop.upgradePrice = 6;
    prtsState(p0).fillRound = h.m.round;
    assert.equal(prtsCurveLevelPrice(h.m, p0, { role: 'anchor' }), 6, 'curve price is exposed despite LP 7 and 0 elites');
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), 6, 'prtsLevelWant allows level-up without bleedingWeak block');

    // When spend plan explicitly rejected the level-up for a better live-shop card, respect it outside spare pass.
    prtsState(p0).levelChoice = { round: 10, level: 3, price: 6, worth: 5, gain: 20, specific: 40, kept: false };
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor', spare: false }), -1, 'plan rejection is honored');
  } finally {
    h.m.dispose();
  }
});

test('eco1 fix 2: frozen merge buys before bench sale and pairs are kept by 3rd-copy odds past round 6', () => {
  const { h, gd, p0, setShop, field, plainTier } = makeSeat(42002, { round: 8, level: 4, funds: 6 });
  try {
    const pair = plainTier(3, ['kjeragShip'])[0];
    const fillers = plainTier(1, ['kjeragShip']).slice(0, 6);
    field(fillers);
    give(h.m, p0, pair, 'hand');
    give(h.m, p0, pair, 'hand');
    p0.recompute();
    setShop([pair]);
    prtsState(p0).freeze = { round: 7, ids: [pair], streak: { [pair]: 1 } };
    prtsSellBench(h.m, p0, { role: 'anchor' });
    const hasGolden = p0.allChess().some((q) => gd.baseIdOf(q.id) === pair && gd.isGolden(q.id));
    assert.ok(hasGolden, 'frozen third copy was bought and merged before bench sale');

    // Round 8 pair retention by odds (not round <= 6)
    const latePair = plainTier(2, ['kjeragShip'])[0];
    const p1 = give(h.m, p0, latePair, 'hand');
    const p2 = give(h.m, p0, latePair, 'hand');
    p0.recompute();
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.ok(p0.find(p1.uid) && p0.find(p2.uid), 'round 8 pair with copies left in pool is kept');
  } finally {
    h.m.dispose();
  }
});

test('eco1 fix 3: Touch covers a seat only once its golden-chess condition holds', () => {
  const { h, gd, p0, field, plainTier } = makeSeat(42003, { round: 7, level: 4, funds: 8 });
  try {
    h.m.order[1].bandId = 'band_amedic';
    assert.ok(hasTeamMedic(h.m, gd), 'lobby-level hasTeamMedic stays true for drafting');
    field(plainTier(2).slice(0, 4));
    assert.equal(teamMedicCoversSeat(h.m, p0, gd), false, '0 elites: Touch condition not met');
    assert.ok(sustainNeedOf(h.m, p0).wantCount >= 1, 'sustain still wanted under 2 elites');
    assert.equal(buildContext(h.m, p0).hasTeamMedic, false, 'context reflects real Touch coverage');

    const elites = Object.keys(DATA.chess).filter((id) => gd.isGolden(id) && gd.tierOf(id) === 2).slice(0, 2);
    field(elites);
    assert.equal(teamMedicCoversSeat(h.m, p0, gd), true, '2 elites: Touch upgrades and covers seat');
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 0, 'sustain satisfied once covered');
    assert.equal(buildContext(h.m, p0).hasTeamMedic, true);
  } finally {
    h.m.dispose();
  }
});

test('eco1 fix 4: core members between thresholds get step value and band discount is not cycled away', () => {
  const { h, gd, p0, setShop, field } = makeSeat(42004, { round: 9, level: 4, funds: 8, band: 'band_sciurus' });
  try {
    // Kjerag has thresholds [3, 6]; with 3 owned, a 4th member is a step toward 6.
    const kj = (gd.bond('kjeragShip')?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    assert.ok(kj.length >= 4, 'kjeragShip has at least 4 normal members');
    field(kj.slice(0, 3));
    prtsState(p0).focus = 'kjeragShip';
    const ctx = buildContext(h.m, p0);
    const stepScore = prtsBuyScore(h.m, p0, kj[3], ctx);
    assert.ok(stepScore >= 36, `4th Kjerag member gets focus step value (got ${stepScore})`);

    // A once-per-round Kjerag price token (band_sciurus: price 1) must not make cycling look profitable.
    p0.counters = {};
    const tokenCard = kj.find((id) => gd.chessPrice(id) >= 3) || kj[3];
    setShop([tokenCard]);
    const slot = p0.shop.slots[0];
    assert.equal(p0.priceOf(slot), 1, 'live shop shows the token price');
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, slot, 1, 0, false), -1, 'band discount is not burned as a cycle');
  } finally {
    h.m.dispose();
  }
});

test('eco1 fix 5: UV33 removes blanket low-tier singles sale and keeps last-resort leftover banking', () => {
  const { h, gd, p0, setShop, field, plainTier } = makeSeat(42005, { round: 10, level: 5, funds: 3 });
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    const kj = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    field(kj.slice(0, 3));
    // Six useful low-tier focus singles on bench exceed old blind budget of 4 and are tier <= 2 singles past R9.
    const extras = kj.slice(3, 9);
    const held = extras.map((id) => give(h.m, p0, id, 'hand'));
    p0.recompute();
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    const keptCount = held.filter((q) => !!p0.find(q.uid)).length;
    assert.equal(keptCount, held.length, 'useful focus bench units are not cut by blind budget or singles wipe');

    // Last-resort fund banking after placement still buys a valued card and records bankedUids.
    const buyId = kj[3] || plainTier(1, [focus])[0];
    for (const q of held.slice(0, 3)) p0.sell(q.uid);
    p0.funds = gd.chessPrice(buyId);
    setShop([buyId]);
    const note = prtsLeftoverSpend(h.m, p0);
    assert.ok(note && note.buys.length >= 1, 'leftover pass still banks expiring funds into a card');
    assert.ok(Array.isArray(prtsState(p0).bankedUids) && prtsState(p0).bankedUids.length >= 1, 'banked uid recorded');
  } finally {
    h.m.dispose();
  }
});

test('eco1 fix 6: UV32 tags Investor as economy, enforces payback late, and prioritizes combat on leaking anchor', () => {
  const { h, gd, p0, field } = makeSeat(42006, { round: 12, level: 5, funds: 8, lp: 10, role: 'anchor' });
  try {
    const engineBond = obtainRepeatAlliance(gd);
    assert.ok(engineBond, 'table names an obtain-repeat economy alliance');
    assert.equal(isEconomyAlliance(engineBond), true, 'alliance table tags it economy');

    const kj = (gd.bond('kjeragShip')?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    field(kj.slice(0, 3));
    h.m.lastResults = new Map([[p0.playerId, { leaked: [{ enemyKey: 'enemy_1001_liskam' }] }]]);
    const read = prtsSecondAlliances(h.m, p0, 'kjeragShip');
    assert.ok(Array.isArray(read.late), 'prtsSecondAlliances returns late list');
    const invOpt = read.ranked.find((o) => o.id === engineBond);
    if (invOpt) {
      assert.equal(invOpt.economy, invOpt.benefit > 0 && Object.keys(invOpt.kinds).every((k) => k === 'economy'));
      assert.ok(invOpt.worth <= 0, `leaking anchor at R12 must not pick unactivated economy (${invOpt.worth})`);
      assert.equal(read.picked.includes(engineBond), false, 'not picked while leaking late');
    }

    // Hyper at R12 with unactivated economy bond should not force it in buildPrtsRoundPlan if marked late.
    p0.botStrategyState.prts.designatedRole = 'hyper';
    p0.botStrategyState.prts.role = 'hyper';
    p0.lp = 25;
    h.m.lastResults = new Map();
    const hyperRead = prtsSecondAlliances(h.m, p0, 'kjeragShip');
    buildPrtsRoundPlan(h.m, p0);
    const secs = prtsState(p0).seconds || [];
    assert.ok(hyperRead.late.includes(engineBond), 'late economy alliance is flagged late');
    assert.equal(secs.includes(engineBond), false, 'late economy alliance is not forced on hyper');
    // Silence unused-import warning when checking spendPlan contract
    const sp = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops: [] });
    assert.ok(sp && typeof sp.total === 'number');
  } finally {
    h.m.dispose();
  }
});
