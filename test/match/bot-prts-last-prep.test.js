// Unit tests for Spec v2.1 competing-generator Last-Prep Maximizer (server/match/botPrtsLastPrep.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  computePrice2Ratio,
  equipLastPrepByExactO,
  finishPrtsLastPrepBoardAndItems,
  runPrtsLastPrepSearchSteps,
} from '../../server/match/botPrtsLastPrep.js';
import { evalPrtsPrepEndExact, prtsHiddenCoreArrangeSteps } from '../../server/match/botPrtsPlacement.js';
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

function attachTestBossWave(m, p0) {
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
}

test('v2.1: competing generators G0-G3 run cleanly, chosenO >= g0O, 0g left, 0 loose items, 0 lowering moves', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 14 });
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

  give(m, p0, SUZURAN, 'hand');
  give(m, p0, SUZURAN, 'hand');
  give(m, p0, FLAMETAIL_ELITE, 'hand');
  give(m, p0, ARCHETTO_ELITE, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');

  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: gd.chessPrice(PROVENCE), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_01_a', basePrice: gd.chessPrice('chess_char_1_01_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_02_a', basePrice: gd.chessPrice('chess_char_1_02_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_04_a', basePrice: gd.chessPrice('chess_char_1_04_a'), frozen: false, sold: false },
    null,
  ];
  p0.recompute();

  assert.equal(computePrice2Ratio(gd), 2, 'data-derived price-2 ratio must be 2 / (2 - 1) = 2');

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  const log = p0._prtsLastPrepLog;
  assert.ok(log, 'last-prep log must be populated');
  const seenGens = new Set(log.generatorStats.map((g) => g.genId));
  for (const gid of ['G0', 'G1', 'G2', 'G3']) {
    assert.ok(seenGens.has(gid), `expected generator ${gid} in generatorStats`);
  }
  assert.ok(log.chosenO >= log.g0O, `chosenO (${log.chosenO}) must never be below g0O (${log.g0O})`);
  assert.ok(log.baseOptO != null && log.firstPricedO != null, 'baseOptO and firstPricedO must be logged');
  assert.ok(log.firstPricedO >= log.baseOptO, `firstPricedO (${log.firstPricedO}) must be >= baseOptO (${log.baseOptO})`);
  assert.ok(log.g0RawO != null, 'g0RawO telemetry must be logged');
  assert.ok(log.boardOptStats?.calls > 0 && log.boardOptStats?.totalCandidates > 0, 'boardOptStats must report calls and candidates');
  assert.equal(p0.funds, 0, 'final unspent funds must be 0');
  assert.equal(p0.hand.filter((x) => x?.kind === 'item').length, 0, 'zero loose items may remain at final prep end');
  const lowering = log.moves.filter((mv) => Number.isFinite(mv.oBefore) && Number.isFinite(mv.oAfter) && mv.oAfter < mv.oBefore);
  assert.equal(lowering.length, 0, `expected 0 moves lowering O, got ${JSON.stringify(lowering)}`);
  assert.ok(p0.round.spent >= 14, `expected >= 14g spent, got ${p0.round.spent}g`);
  const endEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.ok(endEval.layers.skillfulShip > 145, 'Agile layers must grow strictly above starting 145L');
});

test('v2.1: holds 0-gain loose morph during cycle and equips it at final equip pass', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  placeLegal(m, p0, [
    ASTGENNE_ELITE, SARIA_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  const morph = giveItem(m, p0, DAMAZTI, 'hand');
  p0.recompute();

  const equippedCycle = equipLastPrepByExactO(m, p0, { equipZeroGain: false });
  assert.equal(equippedCycle, 0, '0-gain unpaired morph must stay in hand during cycle');
  assert.equal(p0.find(morph.uid)?.area, 'hand', 'morph must remain loose during cycle');

  const equippedFinal = equipLastPrepByExactO(m, p0, { equipZeroGain: true });
  assert.equal(equippedFinal, 1, '0-gain morph must be equipped at final equip pass');
  assert.equal(p0.hand.filter((x) => x?.kind === 'item').length, 0, 'no loose items after final equip');
});

test('v2.1: 85cc8284-style all-capped R15 swaps out dead *Saria to activate banked siracusaShip (294L)', () => {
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
  finishPrtsLastPrepBoardAndItems(m, p0);

  const afterEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.ok(afterEval.activeLayers >= beforeEval.activeLayers + 250, `expected >= +250L jump, got ${beforeEval.activeLayers} -> ${afterEval.activeLayers}`);
  assert.equal(p0.bonds.siracusaShip?.active, true, 'siracusaShip (294L) must be activated');
  assert.equal(p0.hand.filter((x) => x?.kind === 'item').length, 0, 'loose Damazti must be equipped');
  assert.ok(gd.hiddenRound >= 14, 'sanity check');
});

test('v2.1: atomic sell_and_reequip rotates Commercial Packaging Plan without logging a lowering-O move', () => {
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

  const log = p0._prtsLastPrepLog;
  const lowering = log.moves.filter((mv) => Number.isFinite(mv.oBefore) && Number.isFinite(mv.oAfter) && mv.oAfter < mv.oBefore);
  assert.equal(lowering.length, 0, `expected 0 moves lowering O, got ${JSON.stringify(lowering)}`);
  assert.equal(p0.find(duskExtra.uid), null, 'non-essential capped carrier must be sold to free Commercial Packaging Plan');
  const carrier = p0.allChess().find((p) => (p.items || []).some((it) => it.uid === pkg.uid));
  assert.ok(carrier, 'Commercial Packaging Plan must be re-equipped');
  assert.ok(carrier.uid === ast.uid || (m.gd.chess(carrier.id)?.bonds || []).includes('skillfulShip'));
});

test('v2.2 UV36: boss-kill checks log oBefore/oAfter and refuse O-lowering swaps once boss dies', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 999;
  p0.layers.siracusaShip = 294;
  p0.layers.investShip = 110;

  attachTestBossWave(m, p0);
  placeLegal(m, p0, [
    DUSK_ELITE, SARIA_ELITE, ASTGENNE_ELITE, GRAIN_BUDS, AROMA, TEXAS, SWIRE_ALTER_ELITE, MOUNTAIN,
  ]);
  give(m, p0, LAPPLAND, 'hand');
  p0.recompute();

  finishPrtsLastPrepBoardAndItems(m, p0);
  const log = p0._prtsLastPrepLog;
  assert.ok(log.bossChecks.length >= 1, 'expected >= 1 UV36 boss check');
  assert.ok(log.bossChecks.every((c) => (
    'curTime' in c && 'nextTime' in c && 'oBefore' in c && 'oAfter' in c && typeof c.allowed === 'boolean'
  )));
  for (const c of log.bossChecks) {
    if (Number.isFinite(c.curTime) && c.oAfter < c.oBefore) {
      assert.equal(c.allowed, false, 'UV36 must refuse any change lowering O once the boss dies');
    }
    if (Number.isFinite(c.curTime) && Number.isFinite(c.nextTime) && c.oAfter > c.oBefore) {
      assert.equal(c.allowed, true, 'UV36 must allow any change raising O while still killing the boss');
    }
  }

  // Run UV36 arrange step; check that arrange preserves or improves O whenever the boss dies.
  const gen = prtsHiddenCoreArrangeSteps(m, p0, { final: true, defer: false });
  drain(gen);
  assert.ok(log.moves.every((mv) => !Number.isFinite(mv.oBefore) || !Number.isFinite(mv.oAfter) || mv.oAfter >= mv.oBefore));
  if (log.uv35Checks.length > 0) {
    assert.ok(log.uv35Checks.every((c) => (
      'curTime' in c && 'altTime' in c && 'curO' in c && 'altO' in c && 'oBefore' in c && 'oAfter' in c && typeof c.switched === 'boolean'
    )));
    for (const c of log.uv35Checks) {
      if (Number.isFinite(c.curTime) && c.switched) {
        assert.ok(c.oAfter >= c.oBefore, `UV36 arrange must not lower O on switch (${c.oBefore} -> ${c.oAfter})`);
      }
    }
  }
});

test('v2.2 Part A & B: board-first optimization rotates Saria to face *Astgenne before first shop decision', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 4 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  // Place legally on adjacent tiles: *Astgenne at [12,3]; Saria at [12,4] facing RIGHT (away) -> rotates LEFT!
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  const saria = place(m, p0, SARIA, [12, 4], 'RIGHT');
  place(m, p0, GRAIN_BUDS, [12, 5], 'RIGHT');
  place(m, p0, AROMA, [12, 7], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [12, 8], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 3], 'RIGHT');
  place(m, p0, SILVERASH, [11, 4], 'RIGHT');
  place(m, p0, FLAMETAIL_ELITE, [11, 5], 'RIGHT');

  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.funds = 4;
  p0.round.spent = 9;
  p0.recompute();

  const rawStartO = evalPrtsPrepEndExact(m, p0, p0.board).activeLayers;
  drain(runPrtsLastPrepSearchSteps(m, p0));
  const log = p0._prtsLastPrepLog;

  assert.ok(log.baseOptO > rawStartO, `expected board-first rotation to raise O (${rawStartO} -> ${log.baseOptO})`);
  assert.ok(log.firstPricedO >= log.baseOptO, `firstPricedO (${log.firstPricedO}) must be >= baseOptO (${log.baseOptO})`);
  assert.ok(log.boardOptStats.calls > 0 && log.boardOptStats.totalCandidates > 0, 'boardOptStats must be populated');
  assert.equal(p0.find(saria.uid)?.piece?.dir, 'LEFT', 'Saria must be rotated LEFT to face *Astgenne');
});

test('v2.2 Part D: reclaims items from benched carrier onto legal fielded carrier without lowering O', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  placeLegal(m, p0, [
    ASTGENNE_ELITE, SARIA_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  const benchedCarrier = give(m, p0, 'chess_char_1_01_a', 'hand');
  const morph = giveItem(m, p0, DAMAZTI, 'hand');
  p0.equip(morph.uid, benchedCarrier.uid);
  p0.recompute();

  finishPrtsLastPrepBoardAndItems(m, p0);
  const log = p0._prtsLastPrepLog;

  assert.equal(p0.find(benchedCarrier.uid), null, 'benched item carrier must be sold to reclaim its item');
  const newLoc = p0.find(morph.uid);
  assert.equal(newLoc?.area, 'equipped', 'reclaimed item must be equipped onto a fielded carrier');
  const holderOnBoard = [...p0.board.values()].some((p) => p?.kind === 'chess' && (p.items || []).some((it) => it.uid === morph.uid));
  assert.equal(holderOnBoard, true, 'item holder must be on the board');
  const lowering = log.moves.filter((mv) => Number.isFinite(mv.oBefore) && Number.isFinite(mv.oAfter) && mv.oAfter < mv.oBefore);
  assert.equal(lowering.length, 0, `expected 0 moves lowering O, got ${JSON.stringify(lowering)}`);
});

test('v2.2 Part F: equips fund-granting item before spend-to-zero and finishes in 1 pass with 0g left', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  placeLegal(m, p0, [
    ASTGENNE_ELITE, SARIA_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  giveItem(m, p0, 'chess_item_3_12_e_a', 'hand');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: gd.chessPrice(PROVENCE), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_01_a', basePrice: gd.chessPrice('chess_char_1_01_a'), frozen: false, sold: false },
    null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);
  const log = p0._prtsLastPrepLog;

  assert.equal(p0.hand.filter((x) => x?.id === 'chess_item_3_12_e_a').length, 0, 'fund-granting item must be equipped/consumed');
  assert.equal(p0.funds, 0, 'funds granted by item must be spent down to 0');
  assert.equal(log.planMismatches.length, 0, `expected 0 planMismatches (1 pass), got ${JSON.stringify(log.planMismatches)}`);
  assert.ok(p0.round.spent >= 1, `expected gained funds to be spent, got spent=${p0.round.spent}`);
});
