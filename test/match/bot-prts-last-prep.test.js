// Unit tests for Spec v2 Step 1 exact shadow-search Last-Prep Maximizer (server/match/botPrtsLastPrep.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  finishPrtsLastPrepBoardAndItems,
  runPrtsLastPrepSearchSteps,
} from '../../server/match/botPrtsLastPrep.js';
import { evalPrtsPrepEndExact } from '../../server/match/botPrtsPlacement.js';
import { legalTiles } from '../../server/match/board.js';
import { DATA, give, giveItem, makeMatch } from './harness.js';

const ASTGENNE_ELITE = 'chess_char_6_16_b';
const DUSK_ELITE = 'chess_char_5_12_b';
const SARIA = 'chess_char_5_11_a';
const SARIA_ELITE = 'chess_char_5_11_b';
const SUZURAN = 'chess_char_5_10_a';
const FLAMETAIL_ELITE = 'chess_char_4_19_b';
const SWIRE_ALTER_ELITE = 'chess_char_3_04_b';
const MOUNTAIN = 'chess_char_5_17_a';
const SILVERASH = 'chess_char_5_14_a';
const ARCHETTO_ELITE = 'chess_char_3_21_b';
const GRAIN_BUDS = 'chess_char_2_04_a';
const AROMA = 'chess_char_4_10_a';
const TEXAS = 'chess_char_1_08_a';
const LAPPLAND = 'chess_char_2_16_a';
const PROVENCE = 'chess_char_1_07_a';
const DAMAZTI = 'chess_item_6_09_e_a';
const COMMERCIAL_PKG = 'chess_item_5_07_e_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function drain(gen) {
  let guard = 0;
  while (guard++ < 1000 && !gen.next().done) {
    // Drain generator synchronously.
  }
}

function clearSeat(ps) {
  for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.offers = [];
  ps.recompute();
}

function makeHiddenSeat({ bandId = 'band_lisa', funds = 14 } = {}) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 40401, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 6, data: DATA,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = gd.hiddenRound;
  m.wave = null;
  m.disabledBonds = [];
  p0.bandId = bandId;
  p0.lp = 15;
  p0.shop.level = 6;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', foresight: true } };
  clearSeat(p0);
  p0.funds = funds;
  p0.round.spent = 0;
  p0.round.gainedChess = 0;
  return { h, m, gd, p0 };
}

function place(m, ps, id, at, dir = 'RIGHT') {
  const piece = give(m, ps, id, 'board', at);
  piece.dir = dir;
  return piece;
}

function placeLegal(m, ps, ids) {
  const tiles = legalTiles(ps.deployMap(), 'all');
  const placed = [];
  for (let i = 0; i < ids.length; i++) {
    const [id, dir = 'RIGHT'] = Array.isArray(ids[i]) ? ids[i] : [ids[i], 'RIGHT'];
    const tile = tiles[i];
    if (!tile) break;
    const p = give(m, ps, id, 'board', tile);
    p.dir = dir;
    placed.push(p);
  }
  return placed;
}

test('Step 1: 0abc7250-style R15 liquidates dead bench pieces, cycles to 0g, leaves 0 loose items, and never lowers O', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 14 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  place(m, p0, ASTGENNE_ELITE, [5, 6], 'RIGHT');
  place(m, p0, SARIA, [5, 5], 'RIGHT');
  place(m, p0, SARIA_ELITE, [5, 7], 'LEFT');
  place(m, p0, GRAIN_BUDS, [4, 6], 'RIGHT');
  place(m, p0, AROMA, [4, 7], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [4, 5], 'RIGHT');
  place(m, p0, MOUNTAIN, [3, 6], 'RIGHT');
  place(m, p0, SILVERASH, [3, 5], 'RIGHT');

  const suz1 = give(m, p0, SUZURAN, 'hand');
  const suz2 = give(m, p0, SUZURAN, 'hand');
  const ft = give(m, p0, FLAMETAIL_ELITE, 'hand');
  const arch = give(m, p0, ARCHETTO_ELITE, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');

  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: m.gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: m.gd.chessPrice(PROVENCE), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_01_a', basePrice: m.gd.chessPrice('chess_char_1_01_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_02_a', basePrice: m.gd.chessPrice('chess_char_1_02_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_04_a', basePrice: m.gd.chessPrice('chess_char_1_04_a'), frozen: false, sold: false },
    null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  assert.equal(p0.find(suz1.uid), null, 'Suzuran #1 must be liquidated on R15');
  assert.equal(p0.find(suz2.uid), null, 'Suzuran #2 must be liquidated on R15');
  assert.equal(p0.find(arch.uid), null, '*Archetto must be liquidated on R15');
  assert.ok(p0.find(ft.uid) === null || p0.round.spent >= 20, '*Flametail liquidated or heavily cycled');

  assert.equal(p0.funds, 0, 'Invariant 1: final unspent funds must be 0');
  const looseItems = p0.hand.filter((x) => x?.kind === 'item').length;
  assert.equal(looseItems, 0, 'Invariant 3: zero loose items may remain in hand');
  assert.ok(p0.round.spent >= 20, `expected >= 20g gross spend from 14g + bench liquidation, got ${p0.round.spent}g`);
  const endEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.ok(endEval.layers.skillfulShip > 145, 'Agile layers must grow strictly above starting 145L');
  const log = p0._prtsLastPrepLog;
  assert.equal(log.paidRefreshesWithPositiveBuy, 0, 'must never paid-refresh past a positive-value buy');
  assert.ok(log.moves.every((mv) => !Number.isFinite(mv.oBefore) || !Number.isFinite(mv.oAfter) || mv.oAfter >= mv.oBefore));
});

test('Step 1: 85cc8284-style all-capped R15 swaps out dead *Saria to activate banked siracusaShip (294L)', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_justin', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 999;
  p0.layers.siracusaShip = 294;
  p0.layers.investShip = 110;

  placeLegal(m, p0, [
    DUSK_ELITE, SARIA_ELITE, ASTGENNE_ELITE, GRAIN_BUDS, AROMA, TEXAS, SWIRE_ALTER_ELITE, MOUNTAIN,
  ]);

  give(m, p0, LAPPLAND, 'hand');
  give(m, p0, SILVERASH, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  p0.recompute();

  const beforeEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.equal(p0.bonds.siracusaShip?.active || false, false, 'siracusaShip starts inactive (2/3)');

  finishPrtsLastPrepBoardAndItems(m, p0);

  const afterEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.ok(afterEval.activeLayers >= beforeEval.activeLayers + 250, `expected >= +250L active jump, got ${beforeEval.activeLayers} -> ${afterEval.activeLayers}`);
  assert.equal(p0.bonds.siracusaShip?.active, true, 'siracusaShip (294L) must be activated');
  assert.equal(p0.hand.filter((x) => x?.kind === 'item').length, 0, 'Invariant 3: loose Damazti must be equipped');
  assert.ok(gd.hiddenRound >= 14, 'sanity check');
});

test('Step 1: rotates Commercial Packaging Plan by selling non-essential capped carrier onto an uncapped carrier', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 4 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  const placed = placeLegal(m, p0, [
    ASTGENNE_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  const ast = placed[0];
  const duskExtra = give(m, p0, 'chess_char_5_12_a', 'hand');
  const pkg = giveItem(m, p0, COMMERCIAL_PKG, 'hand');
  p0.equip(pkg.uid, duskExtra.uid);
  give(m, p0, SUZURAN, 'hand');
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  assert.equal(p0.find(duskExtra.uid), null, 'non-essential capped carrier must be sold to free Commercial Packaging Plan');
  const carrier = p0.allChess().find((p) => (p.items || []).some((it) => it.uid === pkg.uid));
  assert.ok(carrier, 'Commercial Packaging Plan must be re-equipped onto an uncapped carrier');
  assert.ok(carrier.uid === ast.uid || (m.gd.chess(carrier.id)?.bonds || []).includes('skillfulShip'), 'new carrier must carry uncapped bond room');
});

test('Step 1: paid refresh arithmetic buys and sells 3g/4g operators before paid refreshing', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 10 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  place(m, p0, ASTGENNE_ELITE, [5, 6], 'RIGHT');
  place(m, p0, SARIA, [5, 5], 'RIGHT');
  place(m, p0, SARIA_ELITE, [5, 7], 'LEFT');
  place(m, p0, SWIRE_ALTER_ELITE, [4, 5], 'RIGHT');
  place(m, p0, MOUNTAIN, [3, 6], 'RIGHT');
  place(m, p0, SILVERASH, [3, 5], 'RIGHT');

  // Put only 3g/4g non-activator operators in the shop.
  const price3 = m.gd.visibleChess.find((id) => !m.gd.isGolden(id) && m.gd.chessPrice(id) === 3);
  const price4 = m.gd.visibleChess.find((id) => !m.gd.isGolden(id) && m.gd.chessPrice(id) === 4);
  assert.ok(price3 && price4, 'need 3g and 4g chess ids from game data');

  p0.shop.slots = [
    { kind: 'chess', id: price3, basePrice: 3, frozen: false, sold: false },
    { kind: 'chess', id: price4, basePrice: 4, frozen: false, sold: false },
    null,
    null,
    null,
    null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  const moves = p0._prtsLastPrepLog.moves;
  const firstRefIdx = moves.findIndex((mv) => mv.op === 'refresh');
  const buy3Idx = moves.findIndex((mv) => mv.op === 'buy' && mv.id === price3);
  const buy4Idx = moves.findIndex((mv) => mv.op === 'buy' && mv.id === price4);
  assert.equal(p0._prtsLastPrepLog.paidRefreshesWithPositiveBuy, 0, 'must never paid-refresh past affordable 3g/4g buys');
  assert.ok(buy3Idx >= 0 && (firstRefIdx < 0 || buy3Idx < firstRefIdx), '3g slot must be bought before paid refreshing');
  assert.ok(buy4Idx >= 0 && (firstRefIdx < 0 || buy4Idx < firstRefIdx), '4g slot must be bought before paid refreshing');
  assert.equal(p0.funds, 0, 'must spend down to 0g');
});

test('Step 1 UV34: boss-kill-time check logs kill times and refuses benching a carry that slows the boss clear', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 999;
  p0.layers.siracusaShip = 294;
  p0.layers.investShip = 110;

  // Set up boss group wave on m so checkBossKillTime executes a real boss rehearsal.
  m.hiddenBossId = m.gd.bossIds?.[0] || 'boss_1';
  m.bossGroups = [{
    players: [p0.playerId],
    side: 'L',
    wave: {
      templateId: 'hidden_test',
      spawns: [{ enemyKey: 'enemy_9001_acboss', time: 0, count: 1, interval: 1, routeIdx: 0, tag: 'boss' }],
      routes: [{ tiles: [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5]] }],
      overrides: {},
    },
  }];
  m.bossGroupOf = () => m.bossGroups[0];
  m._sanitizeSpawns = (s) => s;

  placeLegal(m, p0, [
    DUSK_ELITE, SARIA_ELITE, ASTGENNE_ELITE, GRAIN_BUDS, AROMA, TEXAS, SWIRE_ALTER_ELITE, MOUNTAIN,
  ]);
  give(m, p0, LAPPLAND, 'hand');
  p0.recompute();

  // Stub createRehearsalSteps? No — test directly with a real boss wave using match's own wave setup if available,
  // or check that finishPrtsLastPrepBoardAndItems invokes boss rehearsal and records bossChecks!
  finishPrtsLastPrepBoardAndItems(m, p0);

  const log = p0._prtsLastPrepLog;
  assert.ok(log.bossChecks.length >= 1, `expected >= 1 UV34 boss check, got ${log.bossChecks.length}`);
  assert.ok(log.bossChecks.every((c) => 'curTime' in c && 'nextTime' in c && typeof c.allowed === 'boolean'));
  assert.ok(log.moves.every((mv) => !Number.isFinite(mv.oBefore) || !Number.isFinite(mv.oAfter) || mv.oAfter >= mv.oBefore));
  assert.ok(gd.hiddenRound >= 14, 'sanity check');
});
