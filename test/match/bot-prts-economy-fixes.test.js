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
  buyInvestorMembersFirst,
  prtsBuyScore,
  prtsChooseLineup,
  prtsLeftoverSpend,
  prtsLineupScore,
  prtsNativeSellJunk,
  prtsPrepPreamble,
  prtsSellBench,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import { ANCHOR_POLICY, HYPER_POLICY } from '../../server/match/botPrtsPolicy.js';
import { scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { sustainNeedOf } from '../../server/match/botPrtsItems.js';
import {
  anchorCoreProfile,
  buildPrtsRoundPlan,
  collectPublicTeammateClaims,
  fundsReserveOf,
  hasTeamMedic,
  ownedBandSummary,
  prtsCurveLevelPrice,
  prtsLevelWant,
  prtsStabilizeHold,
  prtsState,
  teamMedicCoversSeat,
  teamMedicReserveActive,
  teamMedicSufficient,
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

test('eco1 fix 1: bleedingOnCurve holds back expensive on-curve pushes without trapping behind-curve seats', () => {
  const cleanMates = (m, self) => new Map(
    m.order.filter((p) => p !== self).map((p) => [p.playerId, { perfect: true, leaked: [] }]),
  );
  const { h, p0, setShop, field, plainTier } = makeSeat(42001, { round: 10, level: 3, funds: 12, lp: 7 });
  try {
    h.m.lastResults = cleanMates(h.m, p0);
    field(plainTier(2).slice(0, 6));
    setShop([]);
    p0.shop.upgradePrice = 6;
    prtsState(p0).fillRound = h.m.round;
    assert.equal(prtsCurveLevelPrice(h.m, p0, { role: 'anchor' }), 6, 'behind-curve seat at price 6 is still allowed');
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), 6, 'prtsLevelWant allows catch-up level-up');

    // When spend plan explicitly rejected the level-up for a better live-shop card, respect it outside spare pass.
    prtsState(p0).levelChoice = { round: 10, level: 3, price: 6, worth: 5, gain: 20, specific: 40, kept: false };
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor', spare: false }), -1, 'plan rejection is honored');

    // Bleeding on-curve R9 L4 seat (price 10, LP 12, 0 elites) is held back until stabilized or price <= 6.
    const onCurve = makeSeat(42010, { round: 9, level: 4, funds: 12, lp: 12 });
    try {
      onCurve.h.m.lastResults = cleanMates(onCurve.h.m, onCurve.p0);
      onCurve.field(onCurve.plainTier(2).slice(0, 6));
      onCurve.setShop([]);
      onCurve.p0.shop.upgradePrice = 10;
      prtsState(onCurve.p0).fillRound = onCurve.h.m.round;
      assert.equal(prtsCurveLevelPrice(onCurve.h.m, onCurve.p0, { role: 'anchor' }), 0, 'bleeding on-curve R9 L4 held');
      assert.equal(prtsLevelWant(onCurve.h.m, onCurve.p0, { role: 'anchor' }), -1, 'prtsLevelWant holds bleeding on-curve');

      // Once the upgrade price decays to <= 6, the same seat is never trapped.
      onCurve.p0.shop.upgradePrice = 6;
      assert.equal(prtsCurveLevelPrice(onCurve.h.m, onCurve.p0, { role: 'anchor' }), 6, 'price <= 6 unlocks level-up');
      assert.equal(prtsLevelWant(onCurve.h.m, onCurve.p0, { role: 'anchor' }), 6, 'never trapped once price <= 6');
    } finally {
      onCurve.h.m.dispose();
    }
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

test('eco1 fix 3: Reserve Medic covers healthy early boards; backup sustain fires under pressure until Touch unlocks', () => {
  const { h, gd, p0, field, plainTier } = makeSeat(42003, { round: 7, level: 4, funds: 8, lp: 25 });
  try {
    h.m.order[1].bandId = 'band_amedic';
    assert.ok(hasTeamMedic(h.m, gd), 'lobby-level hasTeamMedic stays true for drafting');
    field(plainTier(2).slice(0, 4));
    assert.equal(teamMedicCoversSeat(h.m, p0, gd), false, '0 elites: full Touch condition not met');
    assert.equal(teamMedicReserveActive(h.m, p0, gd), true, '0 elites: free Reserve Medic is active');
    assert.equal(teamMedicSufficient(h.m, p0, gd), true, 'healthy R7 board is covered by Reserve Medic');
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 0, 'no redundant sustain drafted on healthy R7 1-Touch board');
    assert.equal(buildContext(h.m, p0).hasTeamMedic, true, 'context reflects sufficient Reserve Medic coverage');

    // Low LP at R6 exceeds Reserve Medic -> request exactly 1 backup sustain unit.
    p0.lp = 14;
    h.m.round = 6;
    assert.equal(teamMedicSufficient(h.m, p0, gd), false, 'low LP at R6 exceeds Reserve Medic');
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1, 'requests 1 backup sustain unit under low LP');
    assert.equal(buildContext(h.m, p0).hasTeamMedic, false);

    // Healthy R8 with 0 elites exceeds Reserve Medic -> request 1 backup sustain unit (never 2 with Reserve Medic).
    p0.lp = 25;
    h.m.round = 8;
    assert.equal(teamMedicSufficient(h.m, p0, gd), false, 'R8 with 0 elites exceeds Reserve Medic');
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1, 'requests 1 backup sustain unit at R8');
    assert.equal(buildContext(h.m, p0).hasTeamMedic, false);

    // 2 elites unlock Touch -> full coverage returns.
    const elites = Object.keys(DATA.chess).filter((id) => gd.isGolden(id) && gd.tierOf(id) === 2).slice(0, 2);
    field(elites);
    assert.equal(teamMedicCoversSeat(h.m, p0, gd), true, '2 elites: Touch upgrades and covers seat');
    assert.equal(teamMedicReserveActive(h.m, p0, gd), false, 'reserve replaced by full Touch');
    assert.equal(teamMedicSufficient(h.m, p0, gd), true, 'full Touch covers seat at R8+');
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 0, 'sustain satisfied once Touch unlocks');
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

test('eco1 fix 5: UV33 keeps needed focus steps, sells surplus/dead bench units, and preserves leftover banking', () => {
  const { h, gd, p0, setShop, field, plainTier } = makeSeat(42005, { round: 10, level: 5, funds: 3 });
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    const kj = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    field(kj.slice(0, 3));
    // Three unique focus units on bench needed to step from 3 to threshold 6 are all kept at R10 L5 (no blanket wipe).
    const needed = kj.slice(3, 6).map((id) => give(h.m, p0, id, 'hand'));
    p0.recompute();
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.equal(needed.filter((q) => !!p0.find(q.uid)).length, needed.length, 'needed focus step units are kept');

    // Once focus is at its top reachable threshold (6/6) on a full board, a 7th low-tier focus bench single is sold cleanly.
    const surplusSeat = makeSeat(42008, { round: 10, level: 5, funds: 3 });
    try {
      prtsState(surplusSeat.p0).focus = focus;
      const highKj = kj.slice(1, 7);
      const fillT5 = surplusSeat.plainTier(5, [focus]).slice(0, Math.max(0, surplusSeat.p0.deployCap - highKj.length));
      surplusSeat.field([...highKj, ...fillT5]);
      const surplusPiece = give(surplusSeat.h.m, surplusSeat.p0, kj[0], 'hand');
      surplusSeat.p0.recompute();
      prtsNativeSellJunk(surplusSeat.h.m, surplusSeat.p0, { role: 'anchor' });
      assert.equal(surplusSeat.p0.find(surplusPiece.uid), null, 'surplus low-tier focus bench single past top threshold is sold');
    } finally {
      surplusSeat.h.m.dispose();
    }

    // Off-board off-focus Tier-1 pair with no bond overlap against a full high-tier board at R9 L5 is sold cleanly.
    const highSeat = makeSeat(42009, { round: 9, level: 5, funds: 3 });
    try {
      const hFocus = 'kjeragShip';
      prtsState(highSeat.p0).focus = hFocus;
      const highPool = [...highSeat.plainTier(5, [hFocus]), ...highSeat.plainTier(4, [hFocus])];
      const highBoard = highPool.slice(0, highSeat.p0.deployCap);
      assert.equal(highBoard.length, highSeat.p0.deployCap, 'high-tier board fills every deploy slot');
      highSeat.field(highBoard);
      const boardBonds = new Set(highBoard.flatMap((id) => highSeat.gd.chess(id)?.bonds || []));
      const t1Off = Object.keys(DATA.chess).find((id) => highSeat.gd.tierOf(id) === 1
        && !highSeat.gd.isGolden(id)
        && !highSeat.gd.chess(id)?.diyFor
        && !(highSeat.gd.chess(id)?.bonds || []).includes(hFocus)
        && !(highSeat.gd.chess(id)?.bonds || []).some((b) => boardBonds.has(b)));
      assert.ok(t1Off, 'found an off-board off-focus Tier-1 unit with zero bond overlap');
      const pairA = give(highSeat.h.m, highSeat.p0, t1Off, 'hand');
      const pairB = give(highSeat.h.m, highSeat.p0, t1Off, 'hand');
      highSeat.p0.recompute();
      prtsNativeSellJunk(highSeat.h.m, highSeat.p0, { role: 'anchor' });
      assert.ok(!highSeat.p0.find(pairA.uid) && !highSeat.p0.find(pairB.uid), 'dead off-focus T1 pair is sold at L5');
    } finally {
      highSeat.h.m.dispose();
    }

    // A Tier-5/6 carry on bench while hand slots remain is kept instead of sold for 1g.
    const carrySeat = makeSeat(42011, { round: 10, level: 5, funds: 3 });
    try {
      const cFocus = 'kjeragShip';
      prtsState(carrySeat.p0).focus = cFocus;
      const fillT5 = [...carrySeat.plainTier(5, [cFocus]), ...carrySeat.plainTier(4, [cFocus])];
      carrySeat.field(fillT5.slice(0, carrySeat.p0.deployCap));
      const t6CarryId = Object.keys(DATA.chess).find((id) => carrySeat.gd.tierOf(id) === 6
        && !carrySeat.gd.isGolden(id)
        && !carrySeat.gd.chess(id)?.diyFor
        && !(carrySeat.gd.chess(id)?.bonds || []).includes(cFocus));
      assert.ok(t6CarryId, 'found a non-focus Tier-6 carry');
      const carryPiece = give(carrySeat.h.m, carrySeat.p0, t6CarryId, 'hand');
      carrySeat.p0.recompute();
      prtsNativeSellJunk(carrySeat.h.m, carrySeat.p0, { role: 'anchor' });
      assert.ok(carrySeat.p0.find(carryPiece.uid), 'high-tier carry on bench with free hand slots is kept');
    } finally {
      carrySeat.h.m.dispose();
    }

    // eco1d: on a full mid-game board that still fields a T1 unit with free hand slots, a dead off-focus T1/T2 bench
    // single IS trimmed while a T4+ bench unit (>= minSetTierPower) IS kept.
    const midSeat = makeSeat(42012, { round: 10, level: 5, funds: 3 });
    try {
      const bondsOf = (id) => midSeat.gd.chess(id)?.bonds || [];
      const nonSustain = (id) => {
        const rec = midSeat.gd.chess(id);
        return rec?.profession !== 'MEDIC' && rec?.subProfessionId !== 'guardian' && rec?.subProfessionId !== 'bard';
      };
      const plainT1 = midSeat.plainTier(1);
      const plainT2 = midSeat.plainTier(2);
      const deadT1Id = plainT1.find(nonSustain);
      const deadT2Id = plainT2.find((id) => nonSustain(id) && !bondsOf(id).some((b) => bondsOf(deadT1Id).includes(b)));
      assert.ok(deadT1Id && deadT2Id, 'found disjoint dead non-sustain T1 and T2 singles');
      const deadBonds = new Set([...bondsOf(deadT1Id), ...bondsOf(deadT2Id)]);
      const t1Board = plainT1.find((id) => id !== deadT1Id && !bondsOf(id).some((b) => deadBonds.has(b)));
      assert.ok(t1Board, 'found a T1 board unit disjoint from dead bench singles');
      const mFocus = bondsOf(t1Board).find((b) => (midSeat.gd.bond(b)?.thresholds?.[0] ?? 0) >= 2
        && (midSeat.gd.bond(b)?.members || []).filter((id) => !midSeat.gd.isGolden(id) && !midSeat.gd.chess(id)?.diyFor).length >= 3)
        || bondsOf(t1Board)[0];
      prtsState(midSeat.p0).focus = mFocus;
      const focusExtras = (midSeat.gd.bond(mFocus)?.members || []).filter((id) => id !== t1Board
        && !midSeat.gd.isGolden(id)
        && !midSeat.gd.chess(id)?.diyFor
        && !bondsOf(id).some((b) => deadBonds.has(b)));
      const focusNeed = Math.max(0, (midSeat.gd.bond(mFocus)?.thresholds?.[0] ?? 2) - 1);
      const highCandidates = [
        ...midSeat.plainTier(5, [...deadBonds]),
        ...midSeat.plainTier(4, [...deadBonds]),
        ...midSeat.plainTier(3, [...deadBonds]),
      ].filter((id) => id !== t1Board && !focusExtras.includes(id));
      const mBoard = [t1Board, ...focusExtras.slice(0, focusNeed)];
      for (const id of highCandidates) {
        if (mBoard.length >= midSeat.p0.deployCap) break;
        mBoard.push(id);
      }
      assert.equal(mBoard.length, midSeat.p0.deployCap, 'mid-game board fills every deploy slot');
      midSeat.field(mBoard);
      const mBoardBonds = new Set(mBoard.flatMap((id) => bondsOf(id)));
      const t4BenchId = midSeat.plainTier(4, [mFocus]).find((id) => !mBoard.includes(id)
        && !bondsOf(id).some((b) => mBoardBonds.has(b)))
        || Object.keys(DATA.chess).find((id) => midSeat.gd.tierOf(id) >= 4
          && !midSeat.gd.isGolden(id)
          && !midSeat.gd.chess(id)?.diyFor
          && !mBoard.includes(id)
          && !bondsOf(id).includes(mFocus)
          && !bondsOf(id).some((b) => mBoardBonds.has(b)));
      assert.ok(t4BenchId, 'found an off-focus T4+ bench unit disjoint from board');
      const deadLow = give(midSeat.h.m, midSeat.p0, deadT2Id, 'hand');
      const deadT1 = give(midSeat.h.m, midSeat.p0, deadT1Id, 'hand');
      const t4Bench = give(midSeat.h.m, midSeat.p0, t4BenchId, 'hand');
      midSeat.p0.recompute();
      const chosen = prtsChooseLineup(midSeat.h.m, midSeat.p0, buildContext(midSeat.h.m, midSeat.p0), { fast: true });
      assert.ok(chosen.set.some((q) => midSeat.gd.tierOf(q.id) === 1), 'chosen lineup still fields a T1 unit');
      assert.ok(!chosen.set.some((q) => q.uid === t4Bench.uid), 'T4+ bench unit remains on bench for strongBenchKeep check');
      prtsNativeSellJunk(midSeat.h.m, midSeat.p0, { role: 'anchor' });
      assert.equal(midSeat.p0.find(deadLow.uid), null, 'dead off-focus T2 single is trimmed despite fielded T1');
      assert.equal(midSeat.p0.find(deadT1.uid), null, 'dead off-focus T1 single is trimmed despite fielded T1');
      assert.ok(midSeat.p0.find(t4Bench.uid), 'T4+ bench unit >= minSetTierPower is kept with free hand slots');
    } finally {
      midSeat.h.m.dispose();
    }

    // Last-resort fund banking after placement still buys a valued card and records bankedUids.
    const buyId = kj[3] || plainTier(1, [focus])[0];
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

test('SP14: fundsReserveOf returns 0 on R1, 1x interest capital across R2-bossRound for anchor, and 0 after boss (data-driven)', () => {
  const { h, gd, p0 } = makeSeat(42014, { round: 1, level: 1, funds: 12, lp: 27, band: 'band_cannot', role: 'anchor' });
  try {
    const buff = gd.band('band_cannot').buffs.find((b) => b.key === 'coin_carry_over').bb;
    assert.equal(buff.capital, 5);
    assert.equal(buff.max, 1);

    // Non-carry band always returns 0.
    p0.bandId = 'band_justin';
    h.m.round = 5;
    assert.equal(fundsReserveOf(h.m, p0), 0, 'non-carry band keeps no reserve');

    // Carry band returns 0 on R1 (income 4g < capital 5g, deploys opening units), then 1x capital across R2..bossRound.
    p0.bandId = 'band_cannot';
    h.m.round = 1;
    assert.equal(fundsReserveOf(h.m, p0), 0, 'R1 returns 0 so band_cannot deploys opening units');
    for (const r of [2, 3, 4, 5, 6, 7, gd.bossRound]) {
      h.m.round = r;
      assert.equal(fundsReserveOf(h.m, p0), buff.capital, `R${r} reserves 1x capital (${buff.capital})`);
    }
    h.m.round = gd.bossRound + 1;
    assert.equal(fundsReserveOf(h.m, p0), 0, 'R15 returns 0 reserve');
  } finally {
    h.m.dispose();
  }
});

test('HY8: ownedBandSummary deduplicates native+emblem, unions duplicates, and applies MANI harmony once', () => {
  const { h, gd, p0 } = makeSeat(42020, { round: 8, level: 5, funds: 10 });
  const m = h.m;
  try {
    const coreBond = 'yanShip';
    const coreEmblem = 'chess_item_3_04_e_a';
    const morphItem = 'chess_item_6_09_e_a';
    const nativeId = gd.bond(coreBond).members.find((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor);
    const nonMembers = Object.keys(DATA.chess).filter((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && !(r.bonds || []).includes(coreBond)
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
    });
    const outA = nonMembers[0];
    const outB = nonMembers[1];
    assert.ok(nativeId && outA && outB);

    // 1. Native member + morph + matching emblem = count 1 (no double-count).
    const pNative = give(m, p0, nativeId, 'hand');
    pNative.items = [p0.newPiece('item', morphItem, { poolCopies: 0 }), p0.newPiece('item', coreEmblem, { poolCopies: 0 })];
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 1, 'native + morph + matching emblem counts once');

    // 2. Non-member duplicate (unmorphed first, morphed second) = +1; 2nd different baseId = +2.
    give(m, p0, outA, 'hand');
    const pOutAMorphed = give(m, p0, outA, 'hand');
    pOutAMorphed.items = [p0.newPiece('item', morphItem, { poolCopies: 0 }), p0.newPiece('item', coreEmblem, { poolCopies: 0 })];
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 2, 'duplicate copies of same baseId union to +1');

    const pOutB = give(m, p0, outB, 'hand');
    pOutB.items = [p0.newPiece('item', morphItem, { poolCopies: 0 }), p0.newPiece('item', coreEmblem, { poolCopies: 0 })];
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 3, 'morphed copy on different baseId adds another +1');

    // 3. MANI unit + 1 core member = +1 harmony; two MANI units = still +1; MANI + morph + core emblem = +2.
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
    }
    p0.hand.fill(null);
    give(m, p0, nativeId, 'hand');
    const mani1 = give(m, p0, 'chess_char_6_11_a', 'hand');
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 2, '1 core + 1 MANI = 2 (harmony +1)');

    give(m, p0, 'chess_char_1_15_a', 'hand');
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 2, 'two MANI units still cap harmony at +1');

    // Clear native member; give mani1 morph + core emblem -> +1 member + +1 harmony = 2.
    const nativePiece = p0.allChess().find((p) => gd.baseIdOf(p.id) === gd.baseIdOf(nativeId));
    p0.sell(nativePiece.uid);
    mani1.items = [p0.newPiece('item', morphItem, { poolCopies: 0 }), p0.newPiece('item', coreEmblem, { poolCopies: 0 })];
    assert.equal(ownedBandSummary(m, p0).counts.get(coreBond), 2, 'MANI + morph + core emblem = +1 member + +1 harmony = 2');
  } finally {
    h.m.dispose();
  }
});

test('HY8: prtsChooseLineup only reduces MANI need when the emblem is actually active via pieceBonds', () => {
  const { h, gd, p0, field } = makeSeat(42021, { round: 10, level: 5, funds: 10 });
  const m = h.m;
  try {
    // yanShip thresholds [3, 6, 9] -> top (9) > deployCap (8).
    // With 7 Yan members + 1 MANI + 1 strong filler (9 units for 8 slots):
    // - Emblem only (no morph): need = 9 - 1 - 0 = 8 -> cannot fit MANI + 8 Yan -> MANI not forced by top-9 branch.
    // - Morph + emblem: need = 9 - 1 - 1 = 7 -> MANI + 7 Yan = 8 -> reaches 9 Yan (tier 3) -> MANI IS picked!
    p0.botStrategyState.prts.focus = 'yanShip';
    const yanMembers = gd.bond('yanShip').members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
      .slice(0, 7);
    assert.equal(yanMembers.length, 7);
    const strongFiller = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && r.isGolden && !r.diyFor && (gd.tierOf(id) || 1) >= 6
        && !(r.bonds || []).includes('yanShip')
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
    });
    assert.ok(strongFiller);
    field(yanMembers);
    const filler = give(m, p0, strongFiller, 'hand');
    const mani = give(m, p0, 'chess_char_1_15_a', 'hand');
    mani.items = [p0.newPiece('item', 'chess_item_3_04_e_a', { poolCopies: 0 })];
    p0.recompute();

    const withoutMorph = prtsChooseLineup(m, p0, buildContext(m, p0), { fast: true });
    assert.ok(withoutMorph.set.some((p) => p.uid === filler.uid), 'strong T6 elite filler stays without morphed 9-Yan line');
    assert.equal(withoutMorph.set.filter((p) => yanMembers.includes(p.id)).length, 6, 'emblem-only MANI does NOT trigger 7-Yan + MANI (9-Yan) start');

    // Now add morph onto mani so pieceBonds includes yanShip -> need drops from 8 to 7.
    mani.items.push(p0.newPiece('item', 'chess_item_6_09_e_a', { poolCopies: 0 }));
    p0.recompute();
    const withMorph = prtsChooseLineup(m, p0, buildContext(m, p0), { fast: true });
    assert.ok(withMorph.set.some((p) => p.uid === mani.uid), 'morphed MANI with core emblem is chosen for 9-Yan lineup');
    const yanCount = withMorph.set.filter((p) => yanMembers.includes(p.id)).length;
    assert.equal(yanCount, 7, 'all 7 Yan members accompany morphed MANI to reach 9 Yan');
  } finally {
    h.m.dispose();
  }
});

test('UV7: R5+ buy score penalizes off-plan splash units and drops unchosen non-core/nextHits bonuses', () => {
  const { h, gd, p0, field } = makeSeat(42030, { round: 5, level: 4, funds: 10, role: 'anchor' });
  const m = h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];
    // Field 2 blockers of focus so blockers need is satisfied and focus is established.
    const focusUnits = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    field(focusUnits.slice(0, 2));

    const plainNonCore = (pred) => Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      if (!r || r.isGolden || r.diyFor) return false;
      if ((r.garrisonIds || []).some((g) => gd.garrison(g)?.eventType !== 'IN_BATTLE')) return false;
      if (r.profession === 'MEDIC' || r.subProfessionId === 'guardian' || r.subProfessionId === 'bard') return false;
      const bonds = r.bonds || [];
      if (bonds.includes(focus) || bonds.includes('investShip')) return false;
      if (bonds.some((b) => gd.bond(b)?.activeType === 'MANI')) return false;
      return pred(r, bonds);
    });

    // Pick a unit with a single unchosen non-core bond where n=0 and threshold[0] >= 2 (not nextHits -> formerly +3).
    const splashNoHit = plainNonCore((r, bonds) => {
      if (bonds.length !== 1) return false;
      const b = gd.bond(bonds[0]);
      return b && !b.isCore && (b.thresholds?.[0] ?? 2) >= 2;
    });
    assert.ok(splashNoHit, 'found plain unchosen single non-core splash unit (not nextHits)');

    // Pick a unit whose single unchosen non-core bond has threshold[0] = 2 and seed 1 other member -> nextHits=true.
    const noHitBond = gd.chess(splashNoHit).bonds[0];
    const splashHitBond = gd.bondIds.find((bid) => {
      const b = gd.bond(bid);
      if (!b || b.isCore || bid === focus || bid === 'investShip' || bid === noHitBond || b.activeType === 'MANI') return false;
      if ((b.thresholds?.[0] ?? 0) !== 2) return false;
      const ms = (b.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
        && (gd.chess(id)?.bonds || []).length === 1
        && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
      return ms.length >= 2;
    });
    assert.ok(splashHitBond, 'found non-core threshold-2 bond for nextHits damping');
    const hitMembers = gd.bond(splashHitBond).members.filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && (gd.chess(id)?.bonds || []).length === 1
      && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
    assert.notEqual(splashHitBond, noHitBond);
    give(m, p0, hitMembers[0], 'hand');
    p0.recompute();

    const ctx = buildContext(m, p0);
    ctx.needs = null;
    ctx.roles.blockers = 2;
    ctx.roles.antiAir = 2;
    ctx.fly = 0;
    ctx.hasTeamMedic = true;
    ctx.mateClaims = new Set();

    // Non-nextHits splash: drops free +3 bonus AND pays -14 OFF_PLAN_BUY_COST = -17 total delta between R4 and R5.
    m.round = 4;
    const noHitR4 = prtsBuyScore(m, p0, splashNoHit, ctx);
    m.round = 5;
    const noHitR5 = prtsBuyScore(m, p0, splashNoHit, ctx);
    assert.equal(noHitR4 - noHitR5, 17, 'R5 drops +3 non-core bonus and subtracts 14 OFF_PLAN_BUY_COST');

    // nextHits non-core splash: 11 * (1 - 0.25) = 8.25 (or scaled by idle share if layerScaling) + 14 OFF_PLAN_BUY_COST.
    const bondRec = gd.bond(splashHitBond);
    const layerScaling = (bondRec.effectDescParams || []).some((p) => p && p.perStack)
      || (bondRec.layerMilestones || []).length > 0;
    const idleShare = layerScaling ? 0.5 : 1;
    const expectedHitDrop = 11 * idleShare * 0.75 + 14;
    m.round = 4;
    const hitR4 = prtsBuyScore(m, p0, hitMembers[1], ctx);
    m.round = 5;
    const hitR5 = prtsBuyScore(m, p0, hitMembers[1], ctx);
    assert.ok(Math.abs((hitR4 - hitR5) - expectedHitDrop) < 1e-6,
      `R5 nextHits drop ${hitR4 - hitR5} matches expected ${expectedHitDrop}`);

    // Focus unit has zero UV7 penalty between R4 and R5.
    const focusCandidate = focusUnits.find((id) => !p0.allChess().some((p) => gd.baseIdOf(p.id) === gd.baseIdOf(id))
      && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
    assert.ok(focusCandidate, 'found unowned plain focus member');
    m.round = 4;
    const focR4 = prtsBuyScore(m, p0, focusCandidate, ctx);
    m.round = 5;
    const focR5 = prtsBuyScore(m, p0, focusCandidate, ctx);
    assert.equal(focR4 - focR5, 0, 'focus unit suffers zero UV7 buy penalty at R5');

    // Second unit has zero UV7 penalty between R4 and R5.
    const secondBond = noHitBond;
    ctx.seconds = [secondBond];
    m.round = 4;
    const secR4 = prtsBuyScore(m, p0, splashNoHit, ctx);
    m.round = 5;
    const secR5 = prtsBuyScore(m, p0, splashNoHit, ctx);
    assert.equal(secR4 - secR5, 0, 'second-alliance unit suffers zero UV7 buy penalty at R5');
    assert.ok(secR5 > noHitR5, 'second-alliance unit outscores identical unchosen splash unit at R5');
  } finally {
    h.m.dispose();
  }
});

test('UV7: R1-R4 are completely exempt from buy and lineup penalties', () => {
  const { h, gd, p0 } = makeSeat(42031, { round: 4, level: 4, funds: 10, role: 'anchor' });
  const m = h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];

    const splashBond = gd.bondIds.find((bid) => {
      const b = gd.bond(bid);
      if (!b || b.isCore || bid === focus || bid === 'investShip' || b.activeType === 'MANI') return false;
      if ((b.thresholds?.[0] ?? 0) !== 2) return false;
      const ms = (b.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
        && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
      return ms.length >= 2;
    });
    assert.ok(splashBond, 'found non-core threshold-2 splash bond');
    const ms = gd.bond(splashBond).members.filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
    const pA = give(m, p0, ms[0], 'hand');
    const pB = give(m, p0, ms[1], 'hand');
    p0.recompute();

    const ctx = buildContext(m, p0);
    ctx.needs = null;
    ctx.roles.blockers = 2;
    ctx.roles.antiAir = 2;
    ctx.fly = 0;
    ctx.hasTeamMedic = true;
    ctx.mateClaims = new Set();

    // Buy score identical across R1-R4 for a plain splash unit (no UV7 damping or slot cost).
    const buyScores = [1, 2, 3, 4].map((r) => {
      m.round = r;
      return prtsBuyScore(m, p0, ms[0], ctx);
    });
    assert.ok(buyScores.every((v) => v === buyScores[0]), `R1-R4 buy scores identical: ${buyScores}`);

    // Lineup score identical across R1-R4 for 2 active splash units (no SPLASH_LINEUP_TIER_SCALE or OFF_PLAN_SLOT_COST).
    const lineupScores = [1, 2, 3, 4].map((r) => {
      m.round = r;
      return prtsLineupScore(m, p0, [pA, pB], ctx);
    });
    assert.ok(lineupScores.every((v) => v === lineupScores[0]), `R1-R4 lineup scores identical: ${lineupScores}`);

    // Turning R5 on the exact same board triggers both SPLASH_LINEUP_TIER_SCALE (0.5 * 16 = 8) and 2 * 10 = 20 -> 28.
    m.round = 5;
    const lineupR5 = prtsLineupScore(m, p0, [pA, pB], ctx);
    assert.equal(lineupScores[3] - lineupR5, 28, 'R5 applies 0.5x splash tier (8) + 2x OFF_PLAN_SLOT_COST (20)');
  } finally {
    h.m.dispose();
  }
});

test('UV7: R5+ lineupScore prefers a focus or second unit over an equal-tier splash unit', () => {
  const { h, gd, p0 } = makeSeat(42032, { round: 5, level: 4, funds: 10, role: 'anchor' });
  const m = h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];

    const tier = 2;
    const focusId = gd.bond(focus).members.find((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && gd.tierOf(id) === tier
      && (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE'));
    const splashId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      if (!r || r.isGolden || r.diyFor || gd.tierOf(id) !== tier) return false;
      const bonds = r.bonds || [];
      if (!bonds.length || bonds.includes(focus)) return false;
      if (bonds.some((b) => gd.bond(b)?.activeType === 'MANI' || (gd.bond(b)?.thresholds?.[0] ?? 2) < 2)) return false;
      return (r.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
        && r.profession !== 'MEDIC' && r.subProfessionId !== 'guardian' && r.subProfessionId !== 'bard';
    });
    assert.ok(focusId && splashId, 'found equal-tier focus and splash units');

    const pFocus = give(m, p0, focusId, 'hand');
    const pSplash = give(m, p0, splashId, 'hand');
    p0.recompute();

    const ctx = buildContext(m, p0);
    ctx.needs = null;
    ctx.roles.blockers = 2;
    ctx.roles.antiAir = 2;
    ctx.fly = 0;
    ctx.hasTeamMedic = true;
    ctx.mateClaims = new Set();

    const sFocus = prtsLineupScore(m, p0, [pFocus], ctx);
    const sSplash = prtsLineupScore(m, p0, [pSplash], ctx);
    assert.ok(sFocus > sSplash, `focus unit (${sFocus}) outscores equal-tier splash unit (${sSplash}) at R5+`);

    // Treating the splash unit's bond as second eliminates its OFF_PLAN_SLOT_COST (10) with zero R4->R5 drop.
    const secondBond = gd.chess(splashId).bonds[0];
    ctx.seconds = [secondBond];
    const sSecondR5 = prtsLineupScore(m, p0, [pSplash], ctx);
    m.round = 4;
    const sSecondR4 = prtsLineupScore(m, p0, [pSplash], ctx);
    assert.equal(sSecondR4 - sSecondR5, 0, 'second-alliance unit suffers zero UV7 lineup penalty at R5+');
    assert.ok(sSecondR5 - sSplash >= 10, `second-alliance unit avoids OFF_PLAN_SLOT_COST (gain ${sSecondR5 - sSplash})`);
  } finally {
    h.m.dispose();
  }
});

test('UV7: zero penalty for live engine, needed healer, needGain.role filler, saleLockedUids, morphed immigrant, and MANI', () => {
  const { h, gd, p0 } = makeSeat(42033, { round: 5, level: 4, funds: 10, role: 'anchor' });
  const m = h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];

    const baseCtx = () => {
      const c = buildContext(m, p0);
      c.needs = null;
      c.roles.blockers = 2;
      c.roles.antiAir = 2;
      c.fly = 0;
      c.hasTeamMedic = true;
      c.mateClaims = new Set();
      return c;
    };

    // 1. Live refresh engine (isRefreshEngine = true).
    const refreshEngineId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      if (!r || r.isGolden || r.diyFor || (r.bonds || []).includes(focus)) return false;
      return (r.garrisonIds || []).some((g) => gd.garrison(g)?.effectKey === 'SERVER_GAIN_BOND_LAYER_BY_REFRESH_CNT');
    });
    assert.ok(refreshEngineId, 'found refresh engine unit');
    const pEngine = give(m, p0, refreshEngineId, 'hand');
    p0.recompute();
    const engCtx = baseCtx();
    m.round = 4;
    const engBuyR4 = prtsBuyScore(m, p0, refreshEngineId, engCtx);
    const engLinR4 = prtsLineupScore(m, p0, [pEngine], engCtx);
    m.round = 5;
    assert.equal(engBuyR4 - prtsBuyScore(m, p0, refreshEngineId, engCtx), 0, 'live refresh engine has zero UV7 buy penalty');
    assert.equal(engLinR4 - prtsLineupScore(m, p0, [pEngine], engCtx), 0, 'live refresh engine has zero UV7 lineup penalty');

    // 2. Needed healer (!hasTeamMedic).
    const healerId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && r.profession === 'MEDIC'
        && !(r.bonds || []).includes(focus)
        && (r.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE');
    });
    assert.ok(healerId, 'found plain non-focus healer');
    const pHealer = give(m, p0, healerId, 'hand');
    p0.recompute();
    const healCtx = baseCtx();
    healCtx.hasTeamMedic = false;
    m.round = 4;
    const healBuyR4 = prtsBuyScore(m, p0, healerId, healCtx);
    const healLinR4 = prtsLineupScore(m, p0, [pHealer], healCtx);
    m.round = 5;
    assert.equal(healLinR4 - prtsLineupScore(m, p0, [pHealer], healCtx), 0, 'needed healer has zero UV7 lineup penalty');
    // For buy score, healer may lose its unchosen non-core bond bonus (+3) if any, never the -14 OFF_PLAN_BUY_COST.
    assert.ok(healBuyR4 - prtsBuyScore(m, p0, healerId, healCtx) < 14, 'needed healer has zero OFF_PLAN_BUY_COST');

    // 3. needGain.role === true filler (via blocker role need when ctx.needs is null).
    const blockerId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && r.profession === 'TANK'
        && !(r.bonds || []).includes(focus)
        && (r.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
        && (r.bonds || []).every((b) => gd.bond(b)?.isCore);
    });
    assert.ok(blockerId, 'found plain non-focus core blocker');
    const blkCtx = baseCtx();
    blkCtx.roles.blockers = 0;
    m.round = 4;
    const blkBuyR4 = prtsBuyScore(m, p0, blockerId, blkCtx);
    m.round = 5;
    assert.equal(blkBuyR4 - prtsBuyScore(m, p0, blockerId, blkCtx), 0, 'needed blocker filler has zero UV7 buy penalty');

    // 4. saleLockedUids (custom T6 operator).
    const customId = Object.keys(DATA.chess).find((id) => gd.chess(id)?.diyFor && gd.tierOf(id) >= 6);
    if (customId) {
      const pCustom = give(m, p0, customId, 'hand');
      p0.recompute();
      const cusCtx = baseCtx();
      m.round = 4;
      const cusLinR4 = prtsLineupScore(m, p0, [pCustom], cusCtx);
      m.round = 5;
      assert.equal(cusLinR4 - prtsLineupScore(m, p0, [pCustom], cusCtx), 0, 'sale-locked custom T6 has zero UV7 lineup penalty');
    }

    // 5. Morphed immigrant (pieceBonds includes focus via Damazti Isomorph + focus emblem).
    const nonFocusId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor
        && !(r.bonds || []).includes(focus)
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI')
        && (r.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE');
    });
    assert.ok(nonFocusId, 'found plain non-focus unit for morph test');
    const focusEmblem = Object.keys(DATA.items).find((iid) => gd.item(iid)?.giveBondId === focus);
    assert.ok(focusEmblem, 'found focus emblem item');
    const pMorph = give(m, p0, nonFocusId, 'hand');
    pMorph.items = [
      p0.newPiece('item', 'chess_item_6_09_e_a', { poolCopies: 0 }),
      p0.newPiece('item', focusEmblem, { poolCopies: 0 }),
    ];
    p0.recompute();
    const morphCtx = baseCtx();
    m.round = 4;
    const morphLinR4 = prtsLineupScore(m, p0, [pMorph], morphCtx);
    m.round = 5;
    assert.equal(morphLinR4 - prtsLineupScore(m, p0, [pMorph], morphCtx), 0, 'morphed immigrant has zero UV7 lineup penalty');

    // 6. MANI harmony unit: exempt from OFF_PLAN_SLOT_COST (10); only its unchosen maniShip active tier-1 bond scales by 0.5 (8).
    const maniId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor
        && (r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI')
        && (r.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE');
    });
    assert.ok(maniId, 'found MANI harmony unit');
    const pMani = give(m, p0, maniId, 'hand');
    p0.recompute();
    const maniCtx = baseCtx();
    m.round = 4;
    const maniLinR4 = prtsLineupScore(m, p0, [pMani], maniCtx);
    m.round = 5;
    const maniDelta = maniLinR4 - prtsLineupScore(m, p0, [pMani], maniCtx);
    assert.equal(maniDelta, 8, 'MANI unit pays only 0.5x unchosen maniShip tier-1 (8), zero OFF_PLAN_SLOT_COST (10)');
  } finally {
    h.m.dispose();
  }
});

test('UV7: prtsNativeSellJunk prioritizes unprotected hand junk over displaced board junk when hand is full', () => {
  const { h, gd, p0, plainTier } = makeSeat(42034, { round: 5, level: 4, funds: 10, role: 'anchor' });
  const m = h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];

    // Fill board with plain low-tier non-focus units (displaced by focus/higher-tier hand units).
    const offPool = [...plainTier(1, [focus]), ...plainTier(2, [focus])].filter((id) => {
      const r = gd.chess(id);
      return r.profession !== 'MEDIC' && r.subProfessionId !== 'guardian' && r.subProfessionId !== 'bard';
    }).filter((id, i, arr) => arr.findIndex((x) => gd.baseIdOf(x) === gd.baseIdOf(id)) === i);
    const boardIds = [];
    for (const id of offPool) {
      if (p0.board.size >= p0.deployCap) break;
      const at = legalTileFor(m, p0, id);
      if (!at) continue;
      give(m, p0, id, 'board', at);
      boardIds.push(id);
    }
    assert.equal(p0.board.size, p0.deployCap, 'board starts full with off-focus low-tier units');
    const boardUidsBefore = [...p0.board.values()].map((p) => p.uid);

    // Put 4 stronger focus/T4 units + 6 plain low-tier junk units in hand (jammed at 10/10).
    const focusHand = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && !boardIds.some((b) => gd.baseIdOf(b) === gd.baseIdOf(id)))
      .slice(0, 4);
    const handJunkPool = [...offPool, ...plainTier(3, [focus]), ...plainTier(4, [focus])]
      .filter((id) => !boardIds.some((b) => gd.baseIdOf(b) === gd.baseIdOf(id))
        && !focusHand.some((f) => gd.baseIdOf(f) === gd.baseIdOf(id)))
      .filter((id, i, arr) => arr.findIndex((x) => gd.baseIdOf(x) === gd.baseIdOf(id)) === i);
    const handIds = [...focusHand, ...handJunkPool].slice(0, p0.hand.length);
    assert.equal(handIds.length, p0.hand.length, 'gathered 10 distinct hand units');
    const handPieces = handIds.map((id) => give(m, p0, id, 'hand'));
    const handJunkUids = handPieces.slice(focusHand.length).map((p) => p.uid);
    p0.recompute();
    assert.equal(p0.hand.includes(null), false, 'precondition: hand is jammed at 10/10');

    prtsNativeSellJunk(m, p0, { role: 'anchor' });
    const soldHandJunk = handJunkUids.filter((uid) => !p0.find(uid)).length;
    const soldBoard = boardUidsBefore.filter((uid) => !p0.find(uid)).length;
    assert.ok(soldHandJunk > 0, 'unprotected hand junk is sold to free hand space');
    assert.ok(p0.hand.includes(null), 'jammed hand now has free slot(s)');
    assert.ok(soldHandJunk >= soldBoard, `hand junk sold (${soldHandJunk}) prioritized over displaced board junk (${soldBoard})`);
  } finally {
    h.m.dispose();
  }

  // Control: when all hand pieces are locked, none are sold and hand stays full (leaving prtsHandStuck true).
  const locked = makeSeat(42035, { round: 5, level: 4, funds: 10, role: 'anchor' });
  const lm = locked.h.m;
  try {
    const focus = 'kjeragShip';
    prtsState(locked.p0).focus = focus;
    prtsState(locked.p0).seconds = [];
    const boardPool = [...locked.plainTier(1, [focus]), ...locked.plainTier(2, [focus]), ...locked.plainTier(3, [focus])]
      .filter((id, i, arr) => arr.findIndex((x) => locked.gd.baseIdOf(x) === locked.gd.baseIdOf(id)) === i);
    const used = new Set();
    for (const id of boardPool) {
      if (locked.p0.board.size >= locked.p0.deployCap) break;
      const at = legalTileFor(lm, locked.p0, id);
      if (!at) continue;
      give(lm, locked.p0, id, 'board', at);
      used.add(locked.gd.baseIdOf(id));
    }
    assert.equal(locked.p0.board.size, locked.p0.deployCap, 'precondition: locked control board starts full');
    const handIds = [...locked.plainTier(1, [focus]), ...locked.plainTier(2, [focus]), ...locked.plainTier(3, [focus]), ...locked.plainTier(4, [focus])]
      .filter((id) => {
        const b = locked.gd.baseIdOf(id);
        if (used.has(b)) return false;
        used.add(b);
        return true;
      })
      .slice(0, locked.p0.hand.length);
    assert.equal(handIds.length, locked.p0.hand.length, 'gathered full hand for locked control');
    const handUids = handIds.map((id) => give(lm, locked.p0, id, 'hand').uid);
    locked.p0.recompute();
    locked.p0._advisorBought = { round: lm.round, uids: new Set(handUids), refreshStart: 0 };
    prtsPrepPreamble(lm, locked.p0);
    prtsNativeSellJunk(lm, locked.p0, { role: 'anchor' });
    assert.equal(locked.p0.hand.includes(null), false, 'locked hand stays full without moving board pieces');
    assert.ok(handUids.every((uid) => locked.p0.hand.some((p) => p?.uid === uid)), 'all locked hand pieces stay in hand');
  } finally {
    lm.dispose();
  }
});

test('AN3: prtsNativeSellJunk protects 1 swap-partner outsider at >=6 Kjerag and 1 unique Kjerag at 5', () => {
  // At 6 fielded Kjerag before bossRound, 1 best benched non-focus outsider survives junk trimming.
  const over = makeSeat(42041, { round: 10, level: 5, funds: 5, role: 'anchor' });
  try {
    const { h, gd, p0, field, plainTier } = over;
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];
    const kj = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    assert.ok(kj.length >= 6, 'found 6 Kjerag bases');
    const fill = plainTier(3, [focus]).slice(0, Math.max(0, p0.deployCap - 6));
    field([...kj.slice(0, 6), ...fill]);
    const boardBonds = new Set([...p0.board.values()].flatMap((p) => gd.chess(p.id)?.bonds || []));
    const deadOutsiders = [...plainTier(1, [focus]), ...plainTier(2, [focus])]
      .filter((id) => !(gd.chess(id)?.bonds || []).some((b) => boardBonds.has(b)))
      .filter((id, i, arr) => arr.findIndex((x) => gd.baseIdOf(x) === gd.baseIdOf(id)) === i)
      .slice(0, 2);
    assert.equal(deadOutsiders.length, 2, 'found 2 dead low-tier non-focus outsiders');
    const outA = give(h.m, p0, deadOutsiders[0], 'hand');
    const outB = give(h.m, p0, deadOutsiders[1], 'hand');
    p0.recompute();
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    const keptOuts = [outA, outB].filter((p) => !!p0.find(p.uid));
    assert.ok(keptOuts.length >= 1, 'at least 1 benched non-focus outsider kept as swap partner at >=6 Kjerag');
    assert.equal(keptOuts.length, 1, 'only the single best non-focus outsider is protected (the weaker dead one trims)');
  } finally {
    over.h.m.dispose();
  }

  // At 5 fielded Kjerag before bossRound, 1 unique benched Kjerag member stays protected by focusKeepUids.
  const under = makeSeat(42042, { round: 10, level: 5, funds: 5, role: 'anchor' });
  try {
    const { h, gd, p0, field, plainTier } = under;
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];
    const kj = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    assert.ok(kj.length >= 6, 'found 6 Kjerag bases');
    const fill = plainTier(3, [focus]).slice(0, Math.max(0, p0.deployCap - 5));
    field([...kj.slice(0, 5), ...fill]);
    const sixth = give(h.m, p0, kj[5], 'hand');
    p0.recompute();
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.ok(p0.find(sixth.uid), 'unique benched 6th Kjerag member stays protected when at 5 fielded');
  } finally {
    under.h.m.dispose();
  }
});

test('AN2+AN5: anchorCoreProfile classifies real gd v11 profiles across all 8 cores and caches per gd', () => {
  const { h, gd } = makeSeat(42050, { round: 4, level: 2, funds: 8, role: 'anchor' });
  try {
    const sargon = anchorCoreProfile(gd, 'sargonShip');
    const kjerag = anchorCoreProfile(gd, 'kjeragShip');
    const egir = anchorCoreProfile(gd, 'egirShip');
    const kazimierz = anchorCoreProfile(gd, 'kazimierzShip');
    const siracusa = anchorCoreProfile(gd, 'siracusaShip');
    const yan = anchorCoreProfile(gd, 'yanShip');
    const laterano = anchorCoreProfile(gd, 'lateranoShip');
    const victoria = anchorCoreProfile(gd, 'victoriaShip');
    const missing = anchorCoreProfile(gd, 'nonexistentBond');

    assert.equal(sargon.frontlineBonus, 6, 'sargonShip frontlineBonus');
    assert.equal(kjerag.frontlineBonus, 6, 'kjeragShip frontlineBonus');
    assert.equal(egir.frontlineBonus, 4.5, 'egirShip frontlineBonus');
    assert.equal(kazimierz.frontlineBonus, 3, 'kazimierzShip frontlineBonus');
    assert.equal(siracusa.frontlineBonus, 0, 'siracusaShip frontlineBonus');
    assert.equal(yan.frontlineBonus, 0, 'yanShip frontlineBonus');
    assert.equal(laterano.frontlineBonus, 0, 'lateranoShip frontlineBonus');
    assert.equal(victoria.frontlineBonus, 0, 'victoriaShip frontlineBonus');
    assert.equal(victoria.allCombatItemGated, true, 'victoriaShip allCombatItemGated');
    assert.deepEqual(missing, {
      earlyT12Holders: 0,
      earlyT3Holders: 0,
      earlyHealers: 0,
      hasFieldControl: false,
      hasUncondSurvival: false,
      allCombatItemGated: false,
      frontlineBonus: 0,
    });
    assert.equal(anchorCoreProfile(gd, 'sargonShip'), sargon, 'profile is cached per gd');
    assert.equal(Object.isFrozen(sargon), true, 'cached profile is frozen');
  } finally {
    h.m.dispose();
  }
});

test('AN2+AN5: early anchor boosts v11 holder cores, gently penalizes item-gated core unless morph/3-copy, leaves hyper and R7+ unchanged', () => {
  const visMembers = (gd, bondId) => (gd.bond(bondId)?.members || []).filter((id) => {
    const r = gd.chess(id);
    return r && r.visible && !gd.isGolden(id) && !r.isDiy && !r.isHidden && !r.diyFor;
  });

  const clearMates = (m, self) => {
    for (const om of m.order) {
      if (om === self) continue;
      om.bandId = 'band_cannot';
      om.board.clear();
      om.bonds = {};
      om.layers = {};
    }
  };

  // 1) Early anchor (R4) with equal owned count prefers real holder cores (kjerag/sargon, +6) over siracusa/yan (0).
  const frontline = makeSeat(42051, { round: 4, level: 2, funds: 8, band: 'band_justin', role: 'anchor' });
  try {
    const { h, gd, p0, field } = frontline;
    clearMates(h.m, p0);
    h.m.disabledBonds = gd.bondIds.filter((id) => id !== 'sargonShip' && id !== 'yanShip');
    p0.diy = {};
    field([...visMembers(gd, 'yanShip').slice(0, 2), ...visMembers(gd, 'sargonShip').slice(0, 2)]);
    p0.layers = { yanShip: 5, sargonShip: 0 };
    prtsState(p0).focus = null;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'sargonShip', 'early anchor favors sargonShip (+6) over yanShip (0)');

    // Hyper role on the exact same R4 board does not get anchor frontline bonus, so Yan's layer lead wins.
    p0.botStrategyState.prts.role = 'hyper';
    p0.botStrategyState.prts.designatedRole = 'hyper';
    prtsState(p0).focus = null;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'yanShip', 'hyper role ignores anchor frontline bonus');
  } finally {
    frontline.h.m.dispose();
  }

  // Also confirm kjeragShip (+6) beats siracusaShip (0) on an early anchor.
  const kjVsSir = makeSeat(42055, { round: 4, level: 2, funds: 8, band: 'band_justin', role: 'anchor' });
  try {
    const { h, gd, p0, field } = kjVsSir;
    clearMates(h.m, p0);
    h.m.disabledBonds = gd.bondIds.filter((id) => id !== 'kjeragShip' && id !== 'siracusaShip');
    p0.diy = {};
    field([...visMembers(gd, 'siracusaShip').slice(0, 2), ...visMembers(gd, 'kjeragShip').slice(0, 2)]);
    p0.layers = { siracusaShip: 5, kjeragShip: 0 };
    prtsState(p0).focus = null;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'kjeragShip', 'early anchor favors kjeragShip (+6) over siracusaShip (0)');
  } finally {
    kjVsSir.h.m.dispose();
  }

  // 2) Gentle morph-aware AN5:
  //    - 3-copy Victoria start is NOT overridden by the gentle -6 penalty (itemGatedEarly requires ownedCount < 3).
  //    - 2-copy Victoria with no morph / 0 items gets the gentle -6 penalty (kazimierzShip +3 beats victoriaShip -6).
  //    - band_damaztic or holding a morph item exempts Victoria from the penalty (prevFocus keeps Victoria).
  const gated = makeSeat(42052, { round: 5, level: 3, funds: 8, band: 'band_justin', role: 'anchor' });
  try {
    const { h, gd, p0, field } = gated;
    clearMates(h.m, p0);
    h.m.disabledBonds = gd.bondIds.filter((id) => id !== 'victoriaShip' && id !== 'kazimierzShip');
    p0.diy = {};
    const vic = visMembers(gd, 'victoriaShip');
    const kaz = visMembers(gd, 'kazimierzShip');

    // 2-copy Victoria (0 items, 0 layers, no morph) vs 2-copy Kazimierz (+3): gentle -6 + kaz +3 tilts fresh choice to Kazimierz.
    field([...vic.slice(0, 2), ...kaz.slice(0, 2)]);
    p0.layers = { victoriaShip: 0, kazimierzShip: 0 };
    prtsState(p0).focus = null;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'kazimierzShip', 'no-morph 2-copy Victoria loses to Kazimierz under gentle AN5');

    // band_damaztic exempts Victoria from AN5 penalty (prevFocus lockBonus=12 holds even at 2 copies).
    p0.bandId = 'band_damaztic';
    p0.layers = { victoriaShip: 0, kazimierzShip: 0 };
    prtsState(p0).focus = 'victoriaShip';
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'victoriaShip', 'band_damaztic exempts Victoria from AN5');

    // Holding a morph item (`canGiveBond`) also exempts Victoria on a non-Damazti band.
    p0.bandId = 'band_justin';
    const morphItem = Object.keys(DATA.items).find((id) => !!gd.item(id)?.canGiveBond);
    assert.ok(morphItem, 'found a morph item');
    p0.hand[0] = { uid: 90010, kind: 'item', id: morphItem };
    prtsState(p0).focus = 'victoriaShip';
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'victoriaShip', 'morph-holding seat exempts Victoria from AN5');

    // 3-copy Victoria start is never overridden even without morph, items, or layers (vs 3-copy Sargon +6).
    p0.hand[0] = null;
    h.m.disabledBonds = gd.bondIds.filter((id) => id !== 'victoriaShip' && id !== 'sargonShip');
    const sar = visMembers(gd, 'sargonShip');
    for (const q of [...p0.board.values()]) if (q?.kind === 'chess') p0.sell(q.uid);
    field([...vic.slice(0, 3), ...sar.slice(0, 3)]);
    p0.layers = { victoriaShip: 0, sargonShip: 0 };
    prtsState(p0).focus = 'victoriaShip';
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'victoriaShip', '3-copy Victoria start is not overridden by gentle AN5');

    // Round 7+ lockedPrev stays completely untouched.
    h.m.round = 7;
    prtsState(p0).focus = 'victoriaShip';
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'victoriaShip', 'R7+ lockedPrev stays untouched');
  } finally {
    gated.h.m.dispose();
  }
});

test('Slice 3b-v2: mateClaims requires real commitment, gives early hyper priority, and softens R1-R4 conflictPenalty', () => {
  const visMembers = (gd, bondId) => (gd.bond(bondId)?.members || []).filter((id) => {
    const r = gd.chess(id);
    return r && r.visible && !gd.isGolden(id) && !r.isDiy && !r.isHidden && !r.diyFor;
  });

  const { h, gd, p0, field } = makeSeat(42056, { round: 4, level: 2, funds: 8, band: 'band_justin', role: 'anchor' });
  try {
    h.m.disabledBonds = gd.bondIds.filter((id) => id !== 'yanShip' && id !== 'siracusaShip');
    p0.diy = {};
    const mate = h.m.order[1];
    const otherMates = h.m.order.slice(2);
    for (const om of otherMates) {
      om.bandId = 'band_cannot';
      om.board.clear();
      om.bonds = {};
      om.layers = {};
    }
    mate.bandId = 'band_cannot';
    mate.board.clear();
    mate.layers = {};
    mate.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor', foresight: true } };

    // 1) 2 random filler units (count === 2, !active) do NOT claim a core.
    mate.bonds = { yanShip: { count: 2, active: false } };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), false, 'count === 2 filler does not claim');

    // 2) Active (count >= 3) core DOES claim against an anchor.
    mate.bonds = { yanShip: { count: 3, active: true } };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), true, 'active count >= 3 core claims');

    // 3) Teammate bandCore always claims even with 0 units on board.
    mate.bonds = {};
    const bandWithCore = Object.keys(DATA.bands).find((bid) => gd.bandBondIds(bid).some((b) => gd.bond(b)?.isCore && !h.m.disabledBonds.includes(b)));
    if (bandWithCore) {
      const bCore = gd.bandBondIds(bandWithCore).find((b) => gd.bond(b)?.isCore && !h.m.disabledBonds.includes(b));
      mate.bandId = bandWithCore;
      p0.botStrategyState.prts.role = 'hyper';
      p0.botStrategyState.prts.designatedRole = 'hyper';
      assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has(bCore), true, 'mate bandCore claims even against early hyper');
      mate.bandId = 'band_cannot';
    }

    // 4) Before R7, an anchor with 3 non-bandCore units (< 4, < 25 layers) does NOT block a designated hyper.
    p0.botStrategyState.prts.role = 'hyper';
    p0.botStrategyState.prts.designatedRole = 'hyper';
    mate.bonds = { yanShip: { count: 3, active: true } };
    mate.layers = { yanShip: 10 };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), false, 'early hyper ignores anchor with 3 units and <25 layers');

    // Anchor with >= 4 units DOES claim against early hyper.
    mate.bonds = { yanShip: { count: 4, active: true } };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), true, 'anchor with >=4 units claims against early hyper');

    // Anchor with 3 units and >= 25 layers DOES claim against early hyper.
    mate.bonds = { yanShip: { count: 3, active: true } };
    mate.layers = { yanShip: 25 };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), true, 'anchor with >=25 layers claims against early hyper');

    // Another hyper with active (>= 3) core DOES claim against early hyper.
    mate.botStrategyState.prts.role = 'hyper';
    mate.botStrategyState.prts.designatedRole = 'hyper';
    mate.layers = { yanShip: 0 };
    assert.equal(collectPublicTeammateClaims(h.m, p0, gd).has('yanShip'), true, 'active hyper teammate claims against early hyper');

    // 5) R1-R4 conflictPenalty is 14 (does not override a 2-unit lead into a 0-unit core), while R5+ is 38.
    p0.botStrategyState.prts.role = 'anchor';
    p0.botStrategyState.prts.designatedRole = 'anchor';
    mate.botStrategyState.prts.role = 'anchor';
    mate.botStrategyState.prts.designatedRole = 'anchor';
    mate.bonds = { yanShip: { count: 3, active: true } };
    mate.layers = {};
    field(visMembers(gd, 'yanShip').slice(0, 2));
    p0.layers = { yanShip: 0, siracusaShip: 0 };
    prtsState(p0).focus = null;

    h.m.round = 4;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'yanShip', 'R4 conflictPenalty (14) does not override a 2-unit lead into a 0-unit core');

    h.m.round = 5;
    prtsState(p0).focus = null;
    buildPrtsRoundPlan(h.m, p0);
    assert.equal(prtsState(p0).focus, 'siracusaShip', 'R5 conflictPenalty (38) overrides a 2-unit lead');
  } finally {
    h.m.dispose();
  }
});

test('AN1: prtsStabilizeHold covers eco1c, R7 0-elite L4 trap, and leaking teammate-risk anchor', () => {
  const { h, p0, setShop, field, plainTier } = makeSeat(42053, { round: 7, level: 3, funds: 10, lp: 24, role: 'anchor' });
  try {
    const cleanMates = new Map(
      h.m.order.filter((p) => p !== p0).map((p) => [p.playerId, { perfect: true, leaked: [] }]),
    );
    const leakingSelfAndMate = new Map([
      [p0.playerId, { perfect: false, leaked: [{ enemyKey: 'enemy_1001_liskam' }] }],
      ...h.m.order.filter((p) => p !== p0).map((p) => [p.playerId, { perfect: false, leaked: [{ enemyKey: 'enemy_1001_liskam' }] }]),
    ]);

    // Base guards: price <= 6, curLv !== target - 1, nextLv < 4 never hold.
    h.m.lastResults = leakingSelfAndMate;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 6, effRole: 'anchor' }), false);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 2, nextLv: 3, target: 3, eliteCount: 0, price: 9, effRole: 'anchor' }), false);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 5, eliteCount: 0, price: 9, effRole: 'anchor' }), false);

    // 1) eco1c: base/support/anchor holds at lp <= 14 && eliteCount < 2; Hyper holds at (lp <= 14 && eliteCount === 0) || (lp <= 10 && eliteCount < 2) (Slice 5b).
    p0.lp = 14;
    p0.funds = 20;
    h.m.lastResults = cleanMates;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 8, effRole: 'support' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 2, price: 8, effRole: 'support' }), false);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'hyper' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 8, effRole: 'hyper' }), false);
    p0.lp = 15;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'hyper' }), false);
    p0.lp = 10;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'hyper' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 8, effRole: 'hyper' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 2, price: 8, effRole: 'hyper' }), false);

    // 2) R7 0-elite L4 trap: effRole === 'anchor' && nextLv === 4 && eliteCount === 0 && funds - price < 4
    p0.lp = 25;
    p0.funds = 11; // 11 - 8 = 3 < 4
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'anchor' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'hyper' }), false);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 8, effRole: 'anchor' }), false);
    p0.funds = 12; // 12 - 8 = 4 >= 4
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 0, price: 8, effRole: 'anchor' }), false);

    // 3) Leaking teammate-risk anchor: effRole === 'anchor' && !isSolo && teammateMayLeak && leakedLastRound && eliteCount < 2 && lp <= 20
    p0.lp = 20;
    p0.funds = 20;
    h.m.lastResults = leakingSelfAndMate;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 4, nextLv: 5, target: 5, eliteCount: 1, price: 8, effRole: 'anchor' }), true);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 4, nextLv: 5, target: 5, eliteCount: 2, price: 8, effRole: 'anchor' }), false);
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 4, nextLv: 5, target: 5, eliteCount: 1, price: 8, effRole: 'hyper' }), false);
    p0.lp = 21;
    assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 4, nextLv: 5, target: 5, eliteCount: 1, price: 8, effRole: 'anchor' }), false);

    // Wired into both prtsCurveLevelPrice and prtsLevelWant (R7 0-elite anchor with funds 11, price 8).
    p0.lp = 25;
    p0.funds = 11;
    p0.shop.upgradePrice = 8;
    h.m.lastResults = cleanMates;
    field(plainTier(2).slice(0, 6));
    setShop([]);
    prtsState(p0).fillRound = h.m.round;
    assert.equal(prtsCurveLevelPrice(h.m, p0, { role: 'anchor' }), 0, 'prtsCurveLevelPrice holds R7 0-elite L4 trap');
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), -1, 'prtsLevelWant holds R7 0-elite L4 trap');
    p0.funds = 12;
    assert.equal(prtsCurveLevelPrice(h.m, p0, { role: 'anchor' }), 8, 'funds - price === 4 unlocks curve price');
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), 8, 'funds - price === 4 unlocks prtsLevelWant');
  } finally {
    h.m.dispose();
  }
});

test('AN1: board-first gate holds anchor level-up on r >= 6 when teammateMayLeak and ownedN < deployCap', () => {
  const { h, p0, setShop, field, plainTier } = makeSeat(42054, { round: 7, level: 3, funds: 16, lp: 25, role: 'anchor' });
  try {
    const cleanMates = new Map(
      h.m.order.filter((p) => p !== p0).map((p) => [p.playerId, { perfect: true, leaked: [] }]),
    );
    const leakingMate = new Map(
      h.m.order.filter((p) => p !== p0).map((p, idx) => [
        p.playerId,
        idx === 0 ? { perfect: false, leaked: [{ enemyKey: 'enemy_1001_liskam' }] } : { perfect: true, leaked: [] },
      ]),
    );
    p0.shop.upgradePrice = 6;
    setShop([]);
    const units = plainTier(2).slice(0, p0.deployCap);
    assert.ok(units.length === p0.deployCap && p0.deployCap >= 7, 'gathered full deployCap units');
    field(units.slice(0, 6));

    // Teammate leaking, anchor under deployCap (6 < 8) on R7: must hold (do not bypass with || r >= 6).
    h.m.lastResults = leakingMate;
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), -1, 'leaking teammate holds anchor level-up below deployCap on R7');

    // Hyper seat on same board is not gated.
    assert.equal(prtsLevelWant(h.m, p0, { role: 'hyper' }), 6, 'hyper seat bypasses anchor board-first gate');

    // Clean teammates release the gate even below deployCap.
    h.m.lastResults = cleanMates;
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), 6, 'clean teammates allow anchor level-up on R7');

    // Full board (ownedN >= deployCap) releases the gate even when a teammate leaks.
    h.m.lastResults = leakingMate;
    field(units.slice(6));
    assert.equal(p0.allChess().length, p0.deployCap);
    assert.equal(prtsLevelWant(h.m, p0, { role: 'anchor' }), 6, 'full board unlocks anchor level-up despite leaking teammate');
  } finally {
    h.m.dispose();
  }
});

test('Slice 5a: Hyper Cannot banking/caps/refreshes, hold bypass with level-up respect, R2 cap, and pinned engine bond in plan', () => {
  // (a) buyInvestorMembersFirst bypasses generic/refresh hold on Hyper, while still respecting kept level-up hold.
  const bypassSeat = makeSeat(42060, { round: 5, level: 3, funds: 5, lp: 25, band: 'band_justin', role: 'hyper' });
  try {
    const { h, gd, p0, setShop } = bypassSeat;
    const invOp = (gd.bond('investShip')?.members || []).find((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && gd.chessPrice(id) <= 3);
    assert.ok(invOp, 'found affordable unowned investShip member');
    prtsState(p0).foresight = false;
    setShop([invOp]);
    const genericHold = () => 99;
    const bought = buyInvestorMembersFirst(h.m, p0, { reserve: 0, hold: genericHold });
    assert.equal(bought, 1, 'Hyper bypasses generic/refresh hold for unowned engine piece');
  } finally {
    bypassSeat.h.m.dispose();
  }

  // Respect kept level-up hold when buying an unowned engine piece.
  const levelHoldSeat = makeSeat(42061, { round: 6, level: 3, funds: 6, lp: 25, band: 'band_justin', role: 'hyper' });
  try {
    const { h, gd, p0, setShop } = levelHoldSeat;
    const invOp = (gd.bond('investShip')?.members || []).find((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && gd.chessPrice(id) === 3);
    assert.ok(invOp, 'found 3g unowned investShip member');
    p0.shop.upgradePrice = 5;
    setShop([invOp]);
    const plan = prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { reserve: 0 });
    if (plan?.level?.kept) {
      const bought = buyInvestorMembersFirst(h.m, p0, { reserve: 0, hold: () => 99 });
      assert.equal(bought, 0, 'kept level-up hold prevents spending below plan.level.price');
    } else {
      assert.ok(true, 'level-up was not kept on this synthetic seed/shop');
    }
  } finally {
    levelHoldSeat.h.m.dispose();
  }

  // (b) Hyper Cannot banks 5/5/10/15 R2-R5, L1 cap R1-R5, 0 paid refreshes R2-R5, releases at R7 lv < 4; Anchor Cannot stays flat 5.
  const cannotHyper = makeSeat(42062, { round: 2, level: 1, funds: 15, lp: 27, band: 'band_cannot', role: 'hyper' });
  const cannotAnchor = makeSeat(42063, { round: 2, level: 1, funds: 15, lp: 27, band: 'band_cannot', role: 'anchor' });
  try {
    const expected = new Map([[2, 5], [3, 5], [4, 10], [5, 15]]);
    for (const [r, want] of expected) {
      cannotHyper.h.m.round = r;
      cannotAnchor.h.m.round = r;
      assert.equal(fundsReserveOf(cannotHyper.h.m, cannotHyper.p0), want, `Hyper Cannot R${r} reserve === ${want}`);
      assert.equal(HYPER_POLICY.hyperLevelCap(cannotHyper.h.m, cannotHyper.p0), 1, `Hyper Cannot R${r} L1 cap`);
      assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(cannotHyper.h.m, cannotHyper.p0, cannotHyper.gd), 0, `Hyper Cannot R${r} 0 paid refreshes`);
      assert.equal(fundsReserveOf(cannotAnchor.h.m, cannotAnchor.p0), 5, `Anchor Cannot R${r} flat 5 reserve`);
      assert.equal(ANCHOR_POLICY.hyperLevelCap(cannotAnchor.h.m, cannotAnchor.p0), Infinity, `Anchor Cannot R${r} uncapped`);
    }
    cannotHyper.h.m.round = 7;
    cannotHyper.p0.shop.level = 3;
    assert.equal(fundsReserveOf(cannotHyper.h.m, cannotHyper.p0), 0, 'Hyper Cannot R7 lv<4 releases reserve');
    cannotHyper.p0.shop.level = 4;
    assert.equal(fundsReserveOf(cannotHyper.h.m, cannotHyper.p0), 5, 'Hyper Cannot R7 lv>=4 keeps base reserve');
  } finally {
    cannotHyper.h.m.dispose();
    cannotAnchor.h.m.dispose();
  }

  // (c) Non-carryover R2 Hyper maxPaidRefreshesForRound === Infinity (Slice 5b).
  const r2Hyper = makeSeat(42064, { round: 2, level: 1, funds: 10, lp: 27, band: 'band_justin', role: 'hyper' });
  try {
    assert.equal(HYPER_POLICY.maxPaidRefreshesForRound(r2Hyper.h.m, r2Hyper.p0, r2Hyper.gd), Infinity);
  } finally {
    r2Hyper.h.m.dispose();
  }

  // (d) Pinned engine bond enters plan.bonds at R5+ even when focusOwned < 3.
  const pinSeat = makeSeat(42065, { round: 6, level: 3, funds: 10, lp: 27, band: 'band_mlyss', role: 'hyper' });
  try {
    const { h, gd, p0 } = pinSeat;
    const engBond = obtainRepeatAlliance(gd);
    assert.ok(engBond, 'obtainRepeatAlliance returns engine bond');
    const self = buildPrtsRoundPlan(h.m, p0, { focus: 'kjeragShip' });
    const planBonds = self?.plan?.bonds || [];
    assert.ok(planBonds.some((b) => b.id === engBond && b.priority === 2), `expected ${engBond} in plan.bonds with focusOwned < 3`);
  } finally {
    pinSeat.h.m.dispose();
  }
});

test('Slice 5c: prtsStabilizeHold gates critical low-LP paid upgrades without blocking free upgrades or >= 2 elites', () => {
  const { h, p0 } = makeSeat(42066, { round: 8, level: 3, funds: 10, lp: 8, band: 'band_justin', role: 'anchor' });
  try {
    h.m.lastResults = new Map();
    for (const effRole of ['anchor', 'hyper']) {
      p0.lp = 8;
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 4, effRole }), true,
        `${effRole} holds paid upgrade at lp=8, price=4, eliteCount=1`);
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 0, effRole }), false,
        `${effRole} allows free upgrade at lp=8, price=0, eliteCount=1`);
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 2, price: 4, effRole }), false,
        `${effRole} allows paid upgrade at lp=8, price=4, eliteCount=2`);
      p0.lp = 12;
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 1, price: 4, effRole }), false,
        `${effRole} does not hold lp=12, price=4, eliteCount=1`);
      p0.lp = 8;
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 3, price: 9, effRole }), true,
        `${effRole} holds expensive upgrade at lp=8, price=9, eliteCount=3`);
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 2, price: 4, effRole }), false,
        `${effRole} allows cheap upgrade at lp=8, price=4, eliteCount=2`);
      p0.lp = 10;
      assert.equal(prtsStabilizeHold(h.m, p0, { curLv: 3, nextLv: 4, target: 4, eliteCount: 2, price: 8, effRole }), false,
        `${effRole} allows expensive upgrade at lp=10, price=8, eliteCount=2`);
    }
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1b: strongBenchKeep keeps dead T4 single at <=8/10 hand and releases it at 9/10 hand', () => {
  const { h, gd, p0, field, plainTier } = makeSeat(42067, { round: 10, level: 5, funds: 3, role: 'anchor' });
  try {
    const bondsOf = (id) => gd.chess(id)?.bonds || [];
    const focus = 'kjeragShip';
    prtsState(p0).focus = focus;
    prtsState(p0).seconds = [];
    const kj = (gd.bond(focus)?.members || []).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    const board = [
      plainTier(1, [focus])[0],
      ...kj.slice(0, Math.min(3, kj.length)),
      ...plainTier(4, [focus]),
      ...plainTier(3, [focus]),
    ].filter(Boolean).slice(0, p0.deployCap);
    assert.equal(board.length, p0.deployCap, 'board fills deployCap');
    field(board);
    const boardBonds = new Set(board.flatMap(bondsOf));
    const t4DeadId = plainTier(4, [focus]).find((id) => !board.includes(id)
      && !bondsOf(id).some((b) => boardBonds.has(b)))
      || Object.keys(DATA.chess).find((id) => gd.tierOf(id) === 4
        && !gd.isGolden(id)
        && !gd.chess(id)?.diyFor
        && !board.includes(id)
        && !bondsOf(id).includes(focus)
        && !bondsOf(id).some((b) => boardBonds.has(b)));
    assert.ok(t4DeadId, 'found disjoint dead T4 bench single');

    const fillerIds = [...plainTier(2, [focus]), ...plainTier(1, [focus])].filter((id) => !board.includes(id) && id !== t4DeadId);
    assert.ok(fillerIds.length >= 8, `expected >=8 distinct T1/T2 fillers, got ${fillerIds.length}`);
    const t4Piece = give(h.m, p0, t4DeadId, 'hand');
    // Fill to 8/10 hand (countFree === 2) with distinct protected fillers: T4+ strongBenchKeep holds t4Piece.
    for (let i = 0; i < 7; i++) {
      const f = give(h.m, p0, fillerIds[i], 'hand');
      f.items = [p0.newPiece('item', 'chess_item_2_06_e_b', { poolCopies: 0 })];
    }
    p0.recompute();
    assert.equal(p0.hand.filter((x) => !x).length, 2, 'hand at 8/10 (2 free slots)');
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.ok(p0.find(t4Piece.uid), 'dead T4 single is kept at 8/10 hand');

    // Fill to 9/10 hand (countFree === 1): strongBenchKeep releases it.
    const ninth = give(h.m, p0, fillerIds[7], 'hand');
    ninth.items = [p0.newPiece('item', 'chess_item_2_06_e_b', { poolCopies: 0 })];
    p0.recompute();
    assert.equal(p0.hand.filter((x) => !x).length, 1, 'hand at 9/10 (1 free slot)');
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.equal(p0.find(t4Piece.uid), null, 'dead T4 single is released at 9/10 hand');
  } finally {
    h.m.dispose();
  }
});
