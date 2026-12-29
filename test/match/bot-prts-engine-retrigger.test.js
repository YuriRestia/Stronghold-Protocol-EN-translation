// PRTS re-trigger engine (crew-docs/PRTS-playbook.md rows 8c, 8d; server/match/botPrtsTraits.js seatEngine /
// engineBuyValue, server/match/botPrtsRetrigger.js): the re-trigger sources read from the data, the engine value of a
// when-obtained operator on a seat with a source, its sale lock, its place where the trigger picks it, the trigger firing
// in a real round start, the re-trigger operator behind it, and the layout rule dropped with her LP in danger.
// Operators by id; names from data/i18n/en.json in the comments only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runSteps } from '../../server/match/bot.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { frontOf } from '../../server/sim/dir.js';
import { buildContext, hitsFlyRec, isBlockerRec, prtsBuyScore } from '../../server/match/botPrtsEconomy.js';
import { prtsDefaultArrangeSteps } from '../../server/match/botPrtsPlacement.js';
import { saleLockedUids } from '../../server/match/botPrtsRoles.js';
import {
  bandTargetOn,
  enforceEngineLayout,
  prtsEngineFollowThrough,
  prtsEngineState,
  prtsEngineSync,
} from '../../server/match/botPrtsRetrigger.js';
import { engineOpportunity } from '../../server/match/botPrtsEngine.js';
import {
  ENGINE_HORIZON_ROUNDS,
  ENGINE_SNIPE_SCORE,
  engineBuyValue,
  engineGoal,
  engineLevelTarget,
  itemWorthOnBoard,
  engineSnipeScore,
  engineTarget,
  eventFunds,
  obtainTriggerFunds,
  retriggerTable,
  SEARCH_SAVED_SHARE,
  seatEngine,
  stackFunds,
  traitsOf,
} from '../../server/match/botPrtsTraits.js';
import { scoreForesightSlot } from '../../server/match/botPrtsForesight.js';
import { DATA, give, giveItem, legalTileFor, makeMatch } from './harness.js';

const FLAMETAIL = 'chess_char_4_19_a'; // garrison_149_a: on obtain one operator of pool_char_pinus (Wild Mane / Ashlock / Fartooth)
const SUZURAN = 'chess_char_5_10_a'; // garrison_60_a: entering prep, the obtain traits of the operator one tile in front
const SUZURAN_ELITE = 'chess_char_5_10_b'; // garrison_60_b: the two tiles in front
const WILD_MANE = 'chess_char_1_19_a'; // garrison on obtain: +2 to her own alliances

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** A co-op ABYSS match of PRTS seats, seat 0 emptied and set to `band` / `round` / `level` / `funds`. */
function seat(seed, { band = 'band_lisa', round = 5, level = 4, funds = 0, lp = 25 } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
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
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', foresight: true } };
  p0.funds = funds;
  // operators whose traits act only in battle, of tier `tier`, with copies left in the pool
  const plainTier = (tier) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier && !gd.isGolden(id)
    && !gd.chess(id)?.diyFor && h.m.pool.left(gd.baseIdOf(id)) >= 3
    && traitsOf(gd, gd.chess(id)).every((t) => t.event === 'battle' && t.kind === 'combat'));
  return { h, gd, p0, plainTier };
}

/** Legal tiles of chess `id` on the seat's deploy map, in the strategy rule's order (rightmost, then lowest, first). */
function bandOrderTiles(p0, gd, id) {
  return legalTiles(p0.deployMap(), placeClass(p0, gd.chess(id)))
    .sort((a, b) => (b[1] - a[1]) || (a[0] - b[0]))
    .map(([r, c]) => tileKey(r, c));
}

const ownedChess = (p0) => p0.allChess().filter((p) => p?.kind === 'chess').length;

test('PRTS engine: the reader finds the strategy\'s and the operator\'s re-triggers in the data (row 8d)', () => {
  const { gd } = seat(81001);
  const table = retriggerTable(gd);
  const lisa = table.bands.find((s) => s.id === 'band_lisa');
  assert.ok(lisa, 'band_lisa has a re-trigger buff (data/bands.json round_start_activate_char_chess_effect_in_board)');
  assert.deepEqual([lisa.when, lisa.rule, lisa.fires, lisa.count], ['roundStart', 'rightmostLowest', 'obtain', 1]);
  const suz = table.operators.find((s) => s.chessId === SUZURAN);
  assert.ok(suz, 'Suzuran fires another operator (garrison_60_a)');
  assert.deepEqual([suz.when, suz.rule, suz.fires, suz.count, suz.inBoard], ['prepStart', 'front', 'obtain', 1, true]);
  const elite = table.operators.find((s) => s.chessId === SUZURAN_ELITE);
  assert.deepEqual([elite.rule, elite.fires, elite.count], ['front', 'obtain', 2], 'her elite fires the two tiles in front');
  assert.ok(table.obtain.includes(FLAMETAIL), 'Flametail has an obtain reward a re-trigger can fire');
  assert.ok(table.obtain.length >= 10, `when-obtained operators in the data: ${table.obtain.length}`);
});

test('PRTS engine: on a band_lisa seat a when-obtained operator outranks an equal-tier plain unit; without a source only its one-time reward counts', () => {
  const lisa = seat(81002, { band: 'band_lisa' });
  const plain = lisa.plainTier(4)[0];
  assert.ok(plain, 'a plain tier 4 operator');
  const ctx = buildContext(lisa.h.m, lisa.p0);
  const ev = engineBuyValue(lisa.h.m, lisa.p0, ctx, FLAMETAIL);
  assert.ok(ev.perTrigger > 0, 'one re-trigger of Flametail pays (a free operator)');
  assert.equal(ev.triggers, 1, 'the strategy fires it once a round');
  assert.ok(ev.engine > ev.perTrigger, `engine value over the rounds left: ${ev.engine.toFixed(2)} funds`);
  assert.ok(ev.points > 0);
  const flame = prtsBuyScore(lisa.h.m, lisa.p0, FLAMETAIL, ctx);
  const other = prtsBuyScore(lisa.h.m, lisa.p0, plain, buildContext(lisa.h.m, lisa.p0));
  assert.ok(flame > other, `Flametail ${flame.toFixed(1)} outranks ${plain} ${other.toFixed(1)} on band_lisa`);

  const plainSeat = seat(81002, { band: 'band_justin' });
  const pctx = buildContext(plainSeat.h.m, plainSeat.p0);
  const pev = engineBuyValue(plainSeat.h.m, plainSeat.p0, pctx, FLAMETAIL);
  assert.equal(seatEngine(plainSeat.h.m, plainSeat.p0, pctx).sources.length, 0, 'no re-trigger source on this seat');
  assert.equal(pev.engine, 0);
  assert.equal(pev.points, 0);
  assert.equal(pev.triggers, 0);
  assert.ok(Math.abs(pev.oneTime - pev.perTrigger) < 1e-9 && pev.oneTime > 0, 'only its one-time obtain reward');
  const flamePlain = prtsBuyScore(plainSeat.h.m, plainSeat.p0, FLAMETAIL, pctx);
  assert.ok(flame - flamePlain > 1, `the engine adds ${(flame - flamePlain).toFixed(1)} points on band_lisa`);
});

test('PRTS engine: the engine operator is sale-locked while the engine runs, and Suzuran is valued by what she fires', () => {
  const { h, gd, p0 } = seat(81003, { band: 'band_justin' });
  const flame = give(h.m, p0, FLAMETAIL, 'board', parseKey(bandOrderTiles(p0, gd, FLAMETAIL)[1]));
  // no source: Suzuran is worth what she would fire on this board (Flametail)
  const ctx = buildContext(h.m, p0);
  const suz = engineBuyValue(h.m, p0, ctx, SUZURAN);
  assert.ok(suz.engine > 0, `Suzuran adds ${suz.engine.toFixed(2)} funds by firing Flametail`);
  assert.equal(prtsEngineState(h.m, p0).active, false, 'no source owned yet');
  p0.bandId = 'band_lisa';
  prtsEngineSync(h.m, p0);
  assert.ok(saleLockedUids(h.m, p0).has(flame.uid), 'Flametail is sale-locked on the band_lisa seat');
  p0.bandId = 'band_justin';
  prtsEngineSync(h.m, p0);
  assert.ok(!saleLockedUids(h.m, p0).has(flame.uid), 'and not without a source');
});

test('PRTS engine: placed at the trigger tile, the strategy really fires it at the round start; Suzuran stands behind it', () => {
  const { h, gd, p0 } = seat(81004, { band: 'band_lisa', round: 5, level: 5 });
  const m = h.m;
  const order = bandOrderTiles(p0, gd, FLAMETAIL);
  // a when-obtained operator worth nothing here (its alliances are off) on the tile the rule picks first
  give(m, p0, WILD_MANE, 'board', parseKey(order[0]));
  const flame = give(m, p0, FLAMETAIL, 'hand');
  const suz = give(m, p0, SUZURAN, 'hand');
  for (const id of ['chess_char_1_20_a', 'chess_char_1_09_a']) give(m, p0, id, 'hand');
  runSteps(prtsDefaultArrangeSteps(m, p0, { final: true }));
  const pick = bandTargetOn(gd, p0.board);
  assert.equal(pick?.uid, flame.uid, 'Flametail is the strategy\'s pick on the arranged board');
  const sKey = [...p0.board.entries()].find(([, p]) => p.uid === suz.uid)?.[0];
  assert.ok(sKey, 'Suzuran is fielded');
  const sp = p0.board.get(sKey);
  const [fr, fc] = frontOf(...parseKey(sKey), sp.dir || 'RIGHT', 1);
  assert.equal(p0.board.get(tileKey(fr, fc))?.uid, flame.uid, 'the tile in front of Suzuran holds Flametail');

  const before = ownedChess(p0);
  m.dispatch(p0, 'onRoundStart', { round: m.round });
  assert.equal(ownedChess(p0), before + 1, 'the round-start trigger granted one free operator');
  m.dispatch(p0, 'onPrepStart', { round: m.round });
  assert.equal(ownedChess(p0), before + 2, 'Suzuran fired Flametail again at the prep start');
});

test('PRTS engine: LP danger drops the layout rule; otherwise the engine takes the trigger tile', () => {
  for (const lp of [25, 5]) {
    const { h, gd, p0 } = seat(81005, { band: 'band_lisa', lp });
    const order = bandOrderTiles(p0, gd, FLAMETAIL);
    const mane = give(h.m, p0, WILD_MANE, 'board', parseKey(order[0]));
    const flame = give(h.m, p0, FLAMETAIL, 'board', parseKey(order[1]));
    assert.ok(isBlockerRec(gd.chess(FLAMETAIL)) === isBlockerRec(gd.chess(WILD_MANE)), 'a role-safe pair');
    const out = enforceEngineLayout(h.m, p0, { isBlockerRec, hitsFlyRec, flyTotal: 0 });
    const pick = bandTargetOn(gd, p0.board);
    if (lp >= 14) {
      assert.equal(pick.uid, flame.uid, 'Flametail swapped onto the trigger tile');
      assert.ok(out.moved >= 1 && !out.dropped);
    } else {
      assert.equal(out.dropped, 'LP in danger');
      assert.equal(pick.uid, mane.uid, 'the rehearsed layout stays');
    }
  }
});

test('PRTS engine: a free unit of no use is sold before the buys, one completing a pair she uses is kept', () => {
  const { h, gd, p0 } = seat(81006, { band: 'band_lisa' });
  const m = h.m;
  give(m, p0, FLAMETAIL, 'board', parseKey(bandOrderTiles(p0, gd, FLAMETAIL)[0]));
  const pinus = gd.choices.pools.pool_char_pinus.weighted.map(([id]) => id);
  prtsEngineState(m, p0);
  p0.botStrategyState.prts.seen = p0.allChess().map((p) => p.uid);
  const lone = give(m, p0, pinus[1], 'hand'); // no other copy: sold
  const funds = p0.funds;
  const out = prtsEngineFollowThrough(m, p0);
  assert.deepEqual(out.sold, [lone.uid]);
  assert.ok(p0.funds > funds, 'its sale funds this prep');
  // a fielded copy of a granted base plus a fresh one: merge progress toward an elite she plays
  const seen = p0.allChess().map((p) => p.uid);
  give(m, p0, pinus[0], 'board', parseKey(bandOrderTiles(p0, gd, pinus[0]).find((k) => !p0.board.has(k))));
  p0.botStrategyState.prts.seen = [...seen, ...p0.allChess().map((p) => p.uid)];
  const pair = give(m, p0, pinus[0], 'hand');
  const out2 = prtsEngineFollowThrough(m, p0);
  assert.deepEqual(out2.kept, [pair.uid]);
  assert.ok(p0.allChess().some((p) => p.uid === pair.uid));
});

const GRAIN_BUDS = 'chess_char_2_04_a'; // garrison_31_a: prep end, +1 active Yan per operator obtained this round

/** The expected shop price of one grant of `id`'s first unit trait, by the data's pool weights (choices.json). */
function expectedGrantPrice(gd, id) {
  const t = traitsOf(gd, gd.chess(id)).find((x) => x.event === 'obtain' && x.kind === 'unit');
  const pool = gd.choices.pools[t.pool].weighted;
  const w = pool.reduce((s, [, x]) => s + x, 0);
  return pool.reduce((s, [cid, x]) => s + gd.chessPrice(gd.baseIdOf(cid)) * x / w, 0);
}

test('PRTS engine: a granted unit is worth its shop price while useful, the stream compounds into merges, an elite grants 2', () => {
  const { h, gd, p0 } = seat(81007, { band: 'band_lisa', round: 5, level: 5 });
  const m = h.m;
  const ctx = buildContext(m, p0);
  const rec = gd.chess(FLAMETAIL);
  const once = obtainTriggerFunds(m, p0, ctx, rec, { oneShot: true });
  const stream = obtainTriggerFunds(m, p0, ctx, rec);
  assert.ok(stream.merges >= 1, `the stream over the rounds left forms merges (${stream.merges})`);
  assert.ok(stream.funds > once.funds, `compounding: ${stream.funds.toFixed(2)} per firing vs ${once.funds.toFixed(2)} once`);
  const elite = obtainTriggerFunds(m, p0, ctx, gd.chess(gd.goldenIdOf(FLAMETAIL)), { oneShot: true });
  assert.equal(elite.units, 2 * once.units, 'the elite grants 2');
  // (b) a per-obtain stack unit on an Investor + Yan board: every granted copy is useful, at its shop price or more
  give(m, p0, GRAIN_BUDS, 'board', legalTileFor(m, p0, GRAIN_BUDS));
  p0.bondCountBonus.investShip = 4;
  p0.bondCountBonus.yanShip = 4;
  p0.recompute();
  const ictx = buildContext(m, p0);
  const inv = obtainTriggerFunds(m, p0, ictx, rec);
  const floor = 2 * (expectedGrantPrice(gd, FLAMETAIL) + SEARCH_SAVED_SHARE * gd.refreshPrice);
  assert.ok(Math.abs(inv.useful - inv.units) < 1e-9 && Math.abs(inv.units - 2) < 1e-9, 'Investor repeats the grant: 2 useful units a firing');
  assert.ok(inv.funds >= floor, `${inv.funds.toFixed(2)} >= two shop prices plus the saved search ${floor.toFixed(2)}`);
  assert.ok(inv.counters > 0, 'each free unit also feeds the per-obtain stack trait');
});

test('PRTS engine: the engine beats tier-for-tier buys clearly and the cap no longer hides it', () => {
  const { h, p0, plainTier } = seat(81008, { band: 'band_lisa', round: 5, level: 5 });
  const m = h.m;
  give(m, p0, GRAIN_BUDS, 'board', legalTileFor(m, p0, GRAIN_BUDS));
  p0.bondCountBonus.investShip = 4;
  p0.bondCountBonus.yanShip = 4;
  p0.recompute();
  const ctx = buildContext(m, p0);
  const ev = engineBuyValue(m, p0, ctx, FLAMETAIL);
  assert.ok(ev.points > 90, `engine points ${ev.points.toFixed(0)} above the old fixed cap of 90`);
  const flame = prtsBuyScore(m, p0, FLAMETAIL, ctx);
  const best = Math.max(...plainTier(4).slice(0, 6).map((id) => prtsBuyScore(m, p0, id, buildContext(m, p0))));
  assert.ok(flame > 2 * best, `Flametail ${flame.toFixed(0)} vs the best plain tier 4 ${best.toFixed(0)}`);
});

/**
 * Takes every copy of the pool's operators but those of `keep` (and of the retrigger table when `engines`): the shop
 * then shows the kept ones often, so their reach is short and the target logic is tested on its own.
 */
function thinPool(m, gd, keep = [], { engines = true } = {}) {
  const table = retriggerTable(gd);
  const kept = new Set([...keep, ...(engines ? [...table.obtain, ...table.operators.map((s) => s.chessId)] : [])]
    .map((id) => gd.baseIdOf(id)));
  for (const [base] of m.pool.entries) {
    if (!kept.has(base)) m.pool.take(base, m.pool.left(base));
  }
}

test('PRTS engine: the best engine operator is her named target: snipe list, level target, none in LP danger or without a source', () => {
  const { h, gd, p0 } = seat(81009, { band: 'band_lisa', round: 5, level: 3, funds: 20 });
  const m = h.m;
  thinPool(m, gd);
  const t = engineTarget(m, p0);
  assert.ok(t, 'a target on the band_lisa seat');
  assert.ok(t.reach <= ENGINE_HORIZON_ROUNDS, `reachable within the horizon (${t.reach.toFixed(2)} rounds)`);
  assert.equal(t.kind, 'obtain');
  assert.equal(t.level, gd.tierOf(t.id), 'it shows from the shop level of its tier');
  assert.equal(engineSnipeScore(m, p0, t.id), ENGINE_SNIPE_SCORE);
  const slot = { kind: 'chess', id: t.id, basePrice: gd.chessPrice(t.id), frozen: false, sold: false };
  assert.ok(scoreForesightSlot(m, p0, gd, slot, { role: 'hyper' })?.score >= ENGINE_SNIPE_SCORE, 'a snipe in a seen or foreseen shop');
  if (t.levelUp) assert.equal(engineLevelTarget(m, p0), p0.shop.level + 1, 'one level toward it this prep');
  p0.lp = 5;
  assert.equal(engineTarget(m, p0), null, 'none while her LP is in danger');
  const plain = seat(81009, { band: 'band_justin', round: 5, level: 3 });
  assert.equal(engineTarget(plain.h.m, plain.p0), null, 'none on a seat without a source');
});

test('PRTS engine: a re-trigger operator never outranks the missing engine operator it would fire', () => {
  // a seed whose pool holds the unit-granting operator (its alliance can be drawn off for the match)
  let s = null;
  for (let seed = 81010; seed < 81040 && !s; seed++) {
    const c = seat(seed, { band: 'band_lisa', round: 8, level: 5 });
    if (c.h.m.pool.left(c.gd.baseIdOf(FLAMETAIL)) > 0) s = c;
  }
  assert.ok(s, 'a seed with the unit-granting operator in the pool');
  const { h, gd, p0 } = s;
  const m = h.m;
  thinPool(m, gd);
  // a cheap when-obtained operator on the board: what Suzuran would fire today
  give(m, p0, 'chess_char_1_07_a', 'board', legalTileFor(m, p0, 'chess_char_1_07_a'));
  const ctx = buildContext(m, p0);
  const suz = engineBuyValue(m, p0, ctx, SUZURAN).engine;
  const t = engineTarget(m, p0);
  assert.ok(t, 'a target');
  assert.equal(t.kind, 'obtain', `the engine operator first (Suzuran today ${suz.toFixed(1)}, target ${t.id} ${t.engine.toFixed(1)})`);
  assert.notEqual(gd.baseIdOf(t.id), gd.baseIdOf(SUZURAN));
  // once the engine operator is owned, the re-trigger operator is valued by what it fires on that board
  give(m, p0, t.id, 'board', legalTileFor(m, p0, t.id));
  const after = engineTarget(m, p0);
  assert.ok(!after || after.kind === 'retrigger' || obtainTriggerFunds(m, p0, buildContext(m, p0), gd.chess(after.id)).funds
    > seatEngine(m, p0, buildContext(m, p0)).targets[0].v, 'next: Suzuran, or a still better engine operator');
});

test('PRTS engine: with the top engine operator out of the pool she targets the best one the pool holds', () => {
  const { h, gd, p0 } = seat(81011, { band: 'band_lisa', round: 5, level: 4, funds: 20 });
  const m = h.m;
  thinPool(m, gd);
  const top = engineTarget(m, p0);
  assert.ok(top, 'a target with the whole engine pool');
  const base = gd.baseIdOf(top.id);
  m.pool.take(base, m.pool.left(base));
  assert.equal(m.pool.left(base), 0, 'drawn out of the pool (as a drawn-off alliance removes its members)');
  p0.funds = 19; // a new memo key; the target is read again
  const next = engineTarget(m, p0);
  assert.ok(next, 'still a target');
  assert.notEqual(gd.baseIdOf(next.id), base, 'not the operator the pool lacks');
  assert.ok(m.pool.left(gd.baseIdOf(next.id)) > 0, 'one the pool holds');
});

test('PRTS engine: an early target must be reachable: no tier above her soon-reachable levels, no level-up for what a reward offer brings', () => {
  // round 2 on the full co-op pool: no tier 6 operator is a target or steers anything
  for (const seed of [81012, 81013, 81014]) {
    const { h, gd, p0 } = seat(seed, { band: 'band_lisa', round: 2, level: 1, funds: 5 });
    const { target, later } = engineGoal(h.m, p0);
    assert.ok(!target || target.reach <= ENGINE_HORIZON_ROUNDS, 'a target lies inside the horizon');
    assert.ok(!target || gd.tierOf(target.id) < 6, `no tier 6 target at round 2 (${target?.id})`);
    if (later) assert.ok(later.reach > ENGINE_HORIZON_ROUNDS, 'a distant operator is a later goal only');
    if (!target) assert.equal(engineLevelTarget(h.m, p0), 0, 'and steers no level-up');
  }
  // a pair one copy short: its merge's reward offer is of tier shop level + 1, so she does not level for that tier
  const { h, gd, p0 } = seat(81015, { band: 'band_lisa', round: 5, level: 3, funds: 20 });
  const m = h.m;
  thinPool(m, gd, ['chess_char_1_20_a']);
  const t = engineTarget(m, p0);
  assert.ok(t && t.level === p0.shop.level + 1 && t.levelUp, `a level-up target one tier up (${t?.id})`);
  give(m, p0, 'chess_char_1_20_a', 'hand');
  give(m, p0, 'chess_char_1_20_a', 'hand');
  const held = engineTarget(m, p0);
  assert.ok(held && held.levelUp === false, 'no level-up while a merge reward offer will bring that tier');
  assert.equal(engineLevelTarget(m, p0), 0);
});

const ISOMORPH = 'chess_item_6_09_e_a'; // canGiveBond, no giveBondId: the carrier counts in the other item's alliance

test('PRTS engine: a granted item is worth what it changes on her board, less for every copy past what the board uses', () => {
  const { h, gd, p0 } = seat(81016, { band: 'band_lisa', round: 6, level: 5 });
  const m = h.m;
  const ctx = { gd };
  const price = gd.itemPrice(ISOMORPH);
  assert.equal(itemWorthOnBoard(m, p0, ctx, ISOMORPH), 0, 'alone (no paired alliance item, no carrier): its sale, 0');
  // a paired alliance item of the alliance she plays, which still needs members, and a fielded carrier
  const bondItem = Object.keys(DATA.items).find((id) => !gd.isGolden?.(id) && gd.item(id)?.giveBondId
    && gd.bond(gd.item(id).giveBondId)?.isCore && !gd.item(id).id.endsWith('_b'));
  const bond = gd.item(bondItem).giveBondId;
  p0.botStrategyState.prts.focus = bond;
  const member = Object.keys(DATA.chess).find((id) => !gd.isGolden(id) && (gd.chess(id)?.bonds || []).includes(bond)
    && m.pool.left(gd.baseIdOf(id)) > 0);
  give(m, p0, member, 'board', legalTileFor(m, p0, member));
  giveItem(m, p0, bondItem, 'hand');
  p0.recompute();
  assert.equal(itemWorthOnBoard(m, p0, ctx, ISOMORPH), price, 'the first copy: a member of an alliance she is short of');
  assert.equal(itemWorthOnBoard(m, p0, ctx, ISOMORPH, { held: 1 }), 0, 'a second copy with one paired item: nothing more');
  // combat equipment: its price while a fielded operator has a free slot, then nothing
  const stat = Object.keys(DATA.items).find((id) => gd.item(id)?.category === 'STAT' && !gd.item(id)?.giveBondId);
  const slots = gd.equipPerChess - 0;
  assert.equal(itemWorthOnBoard(m, p0, ctx, stat, { held: 0 }), gd.itemPrice(stat));
  assert.equal(itemWorthOnBoard(m, p0, ctx, stat, { held: slots + 2 }), 0, 'past the free carrier slots');
});

test('HY6: Kazimierz-banned substitute engine valuation, refresh chaining, and engineOpportunity/engineTarget fallback', () => {
  const PROVENCE = 'chess_char_1_07_a'; // Siracusa, SERVER_GAIN +1 free refresh
  const VULPISFOGLIA = 'chess_char_3_18_a'; // Siracusa + Swift, SERVER_GAIN +6 own stacks (no activation required)
  const { h, gd, p0 } = seat(81017, { band: 'band_lisa', round: 8, level: 5, funds: 20 });
  const m = h.m;
  m.disabledBonds = ['kazimierzShip'];

  // Substitute obtain engine remains available when Kazimierz is banned -> mode stays 'infinite'.
  const oppWithSub = engineOpportunity(m, p0);
  assert.equal(oppWithSub.hasKaz, false);
  assert.equal(oppWithSub.hasObtainEngine, true);
  assert.equal(oppWithSub.canInfinite, true);
  assert.equal(oppWithSub.mode, 'infinite');

  // Dynamic refresh chaining under active miraShip increases Provence obtain value.
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'siracusaShip', second: ['miraShip'] } };
  const baseRefreshVal = eventFunds(m, p0, { gd }, gd.chess(PROVENCE), 'obtain').total;
  p0.bondCountBonus.miraShip = 4;
  p0.layers.miraShip = 100;
  p0.recompute();
  const chainedRefreshVal = eventFunds(m, p0, { gd }, gd.chess(PROVENCE), 'obtain').total;
  assert.ok(chainedRefreshVal > baseRefreshVal, `expected chained refresh ${chainedRefreshVal} > base ${baseRefreshVal}`);

  // Inactive stack banking credit applies on Hyper (discounted) while global stackFunds stays strictly 0 and Anchor gets 0.
  p0.bondCountBonus.miraShip = 0;
  p0.recompute();
  assert.equal(stackFunds(m, p0, { gd }, 'siracusaShip'), 0, 'global stackFunds remains 0 for inactive alliance');
  const vulpHyper = obtainTriggerFunds(m, p0, { gd }, gd.chess(VULPISFOGLIA));
  assert.ok(vulpHyper.funds > 0, `hyper credits discounted inactive banked stacks (got ${vulpHyper.funds})`);
  p0.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor', focus: 'siracusaShip' } };
  const vulpAnchor = obtainTriggerFunds(m, p0, { gd }, gd.chess(VULPISFOGLIA));
  assert.equal(vulpAnchor.funds, 0, 'anchor receives zero inactive stack credit');

  // Drain all unit-granting and funds-granting obtain ops from pool -> hyper engineTarget selects a substitute refresh/stack/item op.
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'siracusaShip', second: ['miraShip'] } };
  const table = retriggerTable(gd);
  for (const id of table.obtain) {
    const isUnitOrFunds = traitsOf(gd, gd.chess(id)).some(
      (t) => t.event === 'obtain' && (t.kind === 'unit' || t.kind === 'funds'),
    );
    const base = gd.baseIdOf(id);
    if (isUnitOrFunds && m.pool.left(base) > 0) m.pool.take(base, m.pool.left(base));
  }
  const subTarget = engineTarget(m, p0);
  assert.ok(subTarget, 'hyper picks a substitute obtain engine when no unit-granting obtain op remains');
  assert.equal(subTarget.kind, 'obtain');
  assert.ok(
    traitsOf(gd, gd.chess(subTarget.id)).some(
      (t) => t.event === 'obtain' && (t.kind === 'refresh' || t.kind === 'stacks' || t.kind === 'item'),
    ),
    `substitute target ${subTarget.id} has refresh/stacks/item obtain trait`,
  );

  // Remove all substitute obtain ops too -> engineOpportunity falls back cleanly from 'infinite'.
  for (const id of table.obtain) {
    const base = gd.baseIdOf(id);
    if (m.pool.left(base) > 0) m.pool.take(base, m.pool.left(base));
  }
  const oppNoSub = engineOpportunity(m, p0);
  assert.equal(oppNoSub.hasObtainEngine, false);
  assert.equal(oppNoSub.canInfinite, false);
  assert.equal(oppNoSub.mode, 'econ_hybrid');
});

test('Slice 4b: engineTarget never returns a negative-ROI substitute op while keeping profitable substitutes', () => {
  const LOW_STACK_OP = 'chess_char_1_12_a'; // stack op with full value < price on R1
  const PROVENCE = 'chess_char_1_07_a'; // Siracusa refresh obtain op
  const VULPISFOGLIA = 'chess_char_3_18_a'; // Siracusa + Swift stack obtain op

  const { h, gd, p0 } = seat(81018, { band: 'band_lisa', round: 1, level: 1, funds: 5 });
  const m = h.m;
  m.disabledBonds = ['kazimierzShip'];
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'siracusaShip' } };
  // Keep ordinary pool cards intact and remove every other obtain op so only a negative-ROI substitute remains.
  const keepBase = gd.baseIdOf(LOW_STACK_OP);
  for (const id of retriggerTable(gd).obtain) {
    const base = gd.baseIdOf(id);
    if (base !== keepBase && m.pool.left(base) > 0) m.pool.take(base, m.pool.left(base));
  }
  const lowVal = engineBuyValue(m, p0, buildContext(m, p0), LOW_STACK_OP).engine;
  assert.ok(lowVal <= gd.chessPrice(keepBase), `precondition: ${LOW_STACK_OP} ROI <= 0 (${lowVal} <= ${gd.chessPrice(keepBase)})`);
  const r1Target = engineTarget(m, p0);
  assert.equal(r1Target, null, `expected null on R1 negative-ROI substitute pool, got ${JSON.stringify(r1Target)}`);

  // On a healthy mid-game hyper seat with Flametail banned, profitable Provence/Vulpisfoglia substitutes are still chosen.
  const sub = seat(81019, { band: 'band_lisa', round: 8, level: 5, funds: 20 });
  const sm = sub.h.m;
  const sgd = sub.gd;
  const sp0 = sub.p0;
  sm.disabledBonds = ['kazimierzShip'];
  sp0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'siracusaShip', second: ['miraShip'] } };
  const table = retriggerTable(sgd);
  for (const id of table.obtain) {
    const base = sgd.baseIdOf(id);
    if (base === sgd.baseIdOf(PROVENCE) || base === sgd.baseIdOf(VULPISFOGLIA)) continue;
    const isUnitOrFunds = traitsOf(sgd, sgd.chess(id)).some(
      (t) => t.event === 'obtain' && (t.kind === 'unit' || t.kind === 'funds'),
    );
    if (isUnitOrFunds && sm.pool.left(base) > 0) sm.pool.take(base, sm.pool.left(base));
  }
  const kept = new Set([sgd.baseIdOf(PROVENCE), sgd.baseIdOf(VULPISFOGLIA)]);
  for (const [base] of sm.pool.entries) {
    if (!kept.has(base) && sm.pool.left(base) > 0) sm.pool.take(base, sm.pool.left(base));
  }
  const pickedSub = engineTarget(sm, sp0);
  assert.ok(pickedSub, 'profitable substitute op is returned when Flametail is banned');
  assert.ok(pickedSub.engine > pickedSub.price, `substitute ROI positive: ${pickedSub.engine} > ${pickedSub.price}`);
  assert.ok(kept.has(sgd.baseIdOf(pickedSub.id)), `expected Provence or Vulpisfoglia, got ${pickedSub.id}`);
});
