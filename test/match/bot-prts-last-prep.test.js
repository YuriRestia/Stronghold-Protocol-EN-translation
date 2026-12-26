// Unit tests for Spec v2.1 competing-generator Last-Prep Maximizer (server/match/botPrtsLastPrep.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cheapStateSig,
  diffStateSigFields,
  equipLastPrepByExactO,
  fillFreeSlotsByUv37,
  findBestSingleBoardMove,
  finishPrtsLastPrepBoardAndItems,
  optimizeBoardStep,
  replayWinnerTapeSteps,
  runLiquidationPhase,
  runPrtsLastPrepSearchSteps,
} from '../../server/match/botPrtsLastPrep.js';
import {
  PRTS_ECONOMY,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
  runNonHyperLegacyR15OnShadow,
} from '../../server/match/botPrts.js';
import { prtsTakeOffers } from '../../server/match/botPrtsEconomy.js';
import {
  compareUv37Outcomes,
  evalPrtsPrepEndExact,
  prtsHiddenCoreArrangeSteps,
  rehearsePrtsBossWithPrepEnd,
} from '../../server/match/botPrtsPlacement.js';
import { forkShadow } from '../../server/match/botPrtsPlanner.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { PLAN_DIRS } from '../../server/match/bot.js';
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

test('Step U1: G0, G0+keepStart and untouched compete via UV37 (no G2), realisedSig matches chosenSig', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 14 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  attachTestBossWave(m, p0);

  // Rows 9..12, cols 3..5 & 7..8 are legal on seed 40401's deployMap (col 6 is blocked on rows 10..12).
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, SARIA_ELITE, [11, 3], 'DOWN');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 7], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 8], 'RIGHT');
  place(m, p0, SILVERASH, [10, 7], 'RIGHT');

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

  drain(runPrtsLastPrepSearchSteps(m, p0));

  const log = p0._prtsLastPrepLog;
  assert.ok(log, 'last-prep log must be populated');
  assert.equal(log.completed, true, 'U1 search must mark log.completed = true');
  const seenGens = new Set(log.generatorStats.map((g) => g.genId));
  for (const gid of ['G0', 'G0+keepStart']) {
    assert.ok(seenGens.has(gid), `expected line ${gid} in generatorStats`);
  }
  assert.equal(seenGens.has('G1'), false, 'G1 must not be present');
  assert.equal(seenGens.has('G2'), false, 'G2 must be removed under Step U1 Part E');
  assert.equal(seenGens.has('G2+liq'), false, 'G2+liq must be removed under Step U1 Part E');
  assert.equal(seenGens.has('G3'), false, 'G3 must not be present');
  assert.ok(Array.isArray(log.candidates) && log.candidates.length >= 2, 'U1 candidates must be recorded');
  assert.ok(log.candidates.some((c) => c.line === 'untouched'), 'untouched start-of-prep candidate must be evaluated');
  assert.ok(log.startBoardEval, 'startBoardEval must be recorded');
  assert.ok(log.chosenEval, 'chosenEval must be recorded');
  assert.ok(
    compareUv37Outcomes(log.chosenEval, log.startBoardEval) >= 0,
    `chosenEval must never lose to untouched startBoardEval under UV37: chosen=${JSON.stringify(log.chosenEval)} start=${JSON.stringify(log.startBoardEval)}`,
  );
  assert.ok(log.chosenSig, 'chosenSig must be recorded');
  assert.equal(log.realisedSigAfterSearch, log.chosenSig, 'realisedSigAfterSearch must match chosenSig exactly');
  assert.equal(cheapStateSig(p0), log.chosenSig, 'live state sig after U1 replay must match chosenSig');
  assert.ok(log.timingsMs != null && log.passes >= 1, 'timingsMs and passes must be logged');
  assert.ok(log.boardOptStats?.calls > 0 && log.boardOptStats?.totalCandidates > 0, 'boardOptStats must report calls and candidates');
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

test('Step U1 Part B: compareUv37Outcomes orders killed > shorter killTime (kills) / higher ownBossDamage (non-kills) > higher activeLayers', () => {
  const killFast = { killed: true, killTime: 4.867, ownBossDamage: 1000, activeLayers: 3000 };
  const killSlow = { killed: true, killTime: 5.200, ownBossDamage: 9000, activeLayers: 5000 };
  const killFastHighDmgLowLayers = { killed: true, killTime: 4.867, ownBossDamage: 2000, activeLayers: 2000 };
  const killFastLowDmgHighLayers = { killed: true, killTime: 4.867, ownBossDamage: 1000, activeLayers: 3500 };
  const noKillHighDmg = { killed: false, killTime: Infinity, ownBossDamage: 9000, activeLayers: 2000 };
  const noKillLowDmg = { killed: false, killTime: Infinity, ownBossDamage: 5000, activeLayers: 9000 };
  const noKillTieHighLayers = { killed: false, killTime: Infinity, ownBossDamage: 5000, activeLayers: 9500 };

  assert.ok(compareUv37Outcomes(killSlow, noKillHighDmg) > 0, 'killed beats no-kill regardless of damage/layers');
  assert.ok(compareUv37Outcomes(killFast, killSlow) > 0, 'shorter killTime wins even with lower damage/layers');
  assert.ok(compareUv37Outcomes(killFastLowDmgHighLayers, killFastHighDmgLowLayers) > 0, 'higher activeLayers breaks killTime tie');
  assert.ok(compareUv37Outcomes(noKillHighDmg, noKillLowDmg) > 0, 'higher ownBossDamage wins among no-kills');
  assert.ok(compareUv37Outcomes(noKillTieHighLayers, noKillLowDmg) > 0, 'higher activeLayers breaks no-kill damage tie');
  assert.equal(compareUv37Outcomes(killFast, { ...killFast }), 0, 'identical outcomes compare equal');

  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  attachTestBossWave(m, p0);
  placeLegal(m, p0, [
    DUSK_ELITE, SARIA_ELITE, ASTGENNE_ELITE, GRAIN_BUDS, AROMA, TEXAS, SWIRE_ALTER_ELITE, MOUNTAIN,
  ]);
  give(m, p0, LAPPLAND, 'hand');
  p0.recompute();

  drain(prtsHiddenCoreArrangeSteps(m, p0, { final: true, defer: false }));
  assert.ok(p0.board.size > 0, 'arrange step must keep a valid board');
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

test('v2.3 Part A: relocating swap benches dead unit and deploys 2nd copier on a different tile (matches brute force)', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 386;
  p0.layers.investShip = 107;
  p0.round.gainedChess = 10;
  p0.round.spent = 12;

  // Full board (8/8): *Astgenne at [12,3], 1st Saria at [12,4] facing LEFT; dead units far from [12,3] on legal tiles.
  // Free legal tile adjacent to *Astgenne is [11,3] (facing DOWN -> *Astgenne).
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 7], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 8], 'RIGHT');
  place(m, p0, SILVERASH, [10, 7], 'RIGHT');
  place(m, p0, FLAMETAIL_ELITE, [10, 8], 'RIGHT');

  const saria2 = give(m, p0, SARIA, 'hand');
  p0.recompute();

  const beforeO = evalPrtsPrepEndExact(m, p0, p0.board).activeLayers;

  // Brute-force best relocating swap for saria2 across every fielded piece x legal free tile x 4 dirs.
  let bruteBestO = beforeO;
  const deployMap = p0.deployMap();
  const sariaLegal = legalTiles(deployMap, placeClass(p0, m.gd.chess(SARIA)));
  for (const [outKey] of p0.board.entries()) {
    const baseTrial = new Map(p0.board);
    baseTrial.delete(outKey);
    for (const [lr, lc] of sariaLegal) {
      const altKey = tileKey(lr, lc);
      if (baseTrial.has(altKey)) continue;
      for (const dir of PLAN_DIRS) {
        const trial = new Map(baseTrial);
        trial.set(altKey, { ...saria2, dir });
        const o = evalPrtsPrepEndExact(m, p0, trial).activeLayers;
        if (o > bruteBestO) bruteBestO = o;
      }
    }
  }

  const eqBest = findBestSingleBoardMove(m, p0, { onlyIncomingUids: new Set([saria2.uid]), curO: beforeO });
  assert.ok(eqBest, 'equivalence-class relocating swap must find an improving move');
  assert.equal(eqBest.oAfter, bruteBestO, `equiv-class best O (${eqBest.oAfter}) must match brute-force (${bruteBestO})`);

  const afterO = optimizeBoardStep(m, p0, { allowStageECandidate: false });
  assert.ok(afterO > beforeO, `expected relocating swap to raise O (${beforeO} -> ${afterO})`);
  const sariaCountOnBoard = [...p0.board.values()].filter((p) => p?.id === SARIA).length;
  assert.equal(sariaCountOnBoard, 2, 'both Sarias must be fielded after relocating swap');
});

test('v2.3 Part C: liquidation refuses to sell a hand copier when a board with it scores higher', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 386;
  p0.layers.investShip = 107;
  p0.round.gainedChess = 10;
  p0.round.spent = 12;

  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 7], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 8], 'RIGHT');
  place(m, p0, SILVERASH, [10, 7], 'RIGHT');
  place(m, p0, FLAMETAIL_ELITE, [10, 8], 'RIGHT');

  const saria2 = give(m, p0, SARIA, 'hand');
  p0.recompute();

  runLiquidationPhase(m, p0, new Set(), null, null);
  assert.ok(p0.find(saria2.uid), 'hand copier that improves the board must NOT be liquidated');
});

test('v2.3 Part B & D: merge is recorded as one atomic move with 0 O-lowering steps', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 6 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 300;
  p0.layers.investShip = 100;

  const suz1 = place(m, p0, SUZURAN, [12, 3], 'RIGHT');
  const suz2 = place(m, p0, SUZURAN, [12, 4], 'RIGHT');
  place(m, p0, ASTGENNE_ELITE, [12, 5], 'RIGHT');
  place(m, p0, SARIA_ELITE, [12, 7], 'LEFT');
  place(m, p0, GRAIN_BUDS, [11, 3], 'RIGHT');
  place(m, p0, AROMA, [11, 4], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 5], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 7], 'RIGHT');

  const d1 = giveItem(m, p0, DAMAZTI, 'hand');
  const d2 = giveItem(m, p0, DAMAZTI, 'hand');
  p0.equip(d1.uid, suz1.uid);
  p0.equip(d2.uid, suz2.uid);

  p0.shop.slots = [
    { kind: 'chess', id: SUZURAN, basePrice: gd.chessPrice(SUZURAN), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  const log = p0._prtsLastPrepLog;
  assert.ok(log.passes === 1, `expected 1 pass, got ${log.passes}`);
  assert.equal(log.planMismatches.length, 0, `expected 0 planMismatches, got ${JSON.stringify(log.planMismatches)}`);
  const lowering = log.moves.filter((mv) => Number.isFinite(mv.oBefore) && Number.isFinite(mv.oAfter) && mv.oAfter < mv.oBefore);
  assert.equal(lowering.length, 0, `expected 0 lowering moves after Part D atomic merge, got ${JSON.stringify(lowering)}`);
  assert.equal(p0.hand.filter((x) => x?.kind === 'item').length, 0, 'dropped merge items must be re-equipped');
});

test('v2.3 Part E: G0 handles merge offers on a full hand with 0 offers mismatches', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 200;
  p0.layers.investShip = 100;

  placeLegal(m, p0, [
    ASTGENNE_ELITE, SARIA_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  for (let i = 0; i < 10; i++) {
    give(m, p0, TEXAS, 'hand');
  }
  p0.pushRewardOffer('merge');
  p0.shop.slots = [
    { kind: 'chess', id: 'chess_char_1_01_a', basePrice: gd.chessPrice('chess_char_1_01_a'), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  finishPrtsLastPrepBoardAndItems(m, p0);

  const log = p0._prtsLastPrepLog;
  const offerMismatches = (log.planMismatches || []).filter((mm) => (
    String(mm.expected || '').split('|').at(-1) !== String(mm.actual || '').split('|').at(-1)
  ));
  assert.equal(offerMismatches.length, 0, `expected 0 offers mismatches, got ${JSON.stringify(offerMismatches)}`);
});

test('v2.3 helper sanity: parseKey matches tileKey', () => {
  const [r, c] = parseKey(tileKey(12, 3));
  assert.equal(r, 12);
  assert.equal(c, 3);
});

test('Step U2 Part A: once last-prep completes, no PRTS hook mutates the seat before endPrep', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 12 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;
  attachTestBossWave(m, p0);

  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 7], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 8], 'RIGHT');
  place(m, p0, SILVERASH, [10, 7], 'RIGHT');
  place(m, p0, FLAMETAIL_ELITE, [10, 8], 'RIGHT');

  give(m, p0, 'chess_char_4_13_a', 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: gd.chessPrice(PROVENCE), frozen: false, sold: false },
    null, null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  const log = p0._prtsLastPrepLog;
  assert.equal(log.completed, true, 'search must complete');
  const sigAfter = cheapStateSig(p0);
  assert.equal(sigAfter, log.chosenSig, 'live signature must equal chosenSig after search');

  const ctxBase = { match: m, player: p0, params: { stance: 'auto', foresight: true }, args: [] };
  PRTS_ECONOMY.at.prepPreamble(ctxBase);
  PRTS_ECONOMY.at.takeOffers(ctxBase);
  PRTS_ECONOMY.at.sellJunk(ctxBase);
  drain(PRTS_ECONOMY.at.buyLoopSteps({ ...ctxBase, args: [{}] }));
  drain(PRTS_ECONOMY.at.buyLoopSteps({ ...ctxBase, args: [{ fillOnly: true }] }));
  PRTS_ECONOMY.at.levelUp(ctxBase);
  drain(PRTS_ECONOMY.at.planSpendSteps(ctxBase));
  PRTS_ECONOMY.at.spendDown(ctxBase);
  PRTS_ECONOMY.at.maybeFreeze(ctxBase);
  PRTS_ITEMS.at.equipItems(ctxBase);
  drain(PRTS_PLACEMENT.at.arrangeSteps({ ...ctxBase, args: [{}] }));
  drain(PRTS_PLACEMENT.at.arrangeSteps({ ...ctxBase, args: [{ final: true }] }));
  PRTS_PLACEMENT.at.resolveTemp(ctxBase);
  PRTS_PLACEMENT.at.freeHandSlot(ctxBase);
  PRTS_PLACEMENT.at.finishLayout(ctxBase);

  assert.equal(cheapStateSig(p0), sigAfter, 'no PRTS hook may mutate the seat after completion');
});

test('Step U2 Part B & C: kept start_board maps merged start pieces to their elite on the same tile/facing', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 300;
  p0.layers.investShip = 100;
  attachTestBossWave(m, p0);

  place(m, p0, SUZURAN, [12, 3], 'RIGHT');
  place(m, p0, SUZURAN, [12, 4], 'LEFT');
  place(m, p0, ASTGENNE_ELITE, [12, 5], 'RIGHT');
  place(m, p0, SARIA_ELITE, [12, 7], 'LEFT');
  place(m, p0, GRAIN_BUDS, [11, 3], 'RIGHT');
  place(m, p0, AROMA, [11, 4], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 5], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 7], 'RIGHT');

  give(m, p0, SILVERASH, 'hand');
  p0.shop.slots = [
    { kind: 'chess', id: SUZURAN, basePrice: gd.chessPrice(SUZURAN), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  const log = p0._prtsLastPrepLog;
  assert.equal(log.completed, true, 'search must complete');
  const lines = new Set(log.candidates.map((c) => c.line));
  assert.ok(lines.has('G0'), 'G0 line must exist');
  assert.ok(lines.has('G0+keepStart'), 'G0+keepStart line must exist');
  for (const line of ['G0', 'G0+keepStart']) {
    const hasStart = log.candidates.some((c) => c.line === line && c.board === 'start_board');
    const hasDrop = log.droppedCandidates.some((d) => d.line === line && d.board === 'start_board' && d.reason);
    assert.ok(hasStart || hasDrop, `${line} must either emit start_board or log a droppedCandidates reason`);
  }
  const keepStartCand = log.candidates.find((c) => c.line === 'G0+keepStart' && c.board === 'start_board');
  assert.ok(keepStartCand, 'G0+keepStart must emit start_board even after Suzuran merges');
  assert.ok((keepStartCand.mergedStartPieces || 0) >= 1, 'merged start Suzurans must be mapped to their elite');
  assert.ok(log.cdPolish && log.cdPolish.budgetUsed <= log.cdPolish.budgetCap, 'Part C+D budget must respect cap 40');
});

test('Step U2 Part E: failed replay re-judges once from live state and never marks twice-failed state completed', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;
  attachTestBossWave(m, p0);

  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [11, 7], 'RIGHT');
  place(m, p0, MOUNTAIN, [11, 8], 'RIGHT');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  // Pass 1 faults at step 0, pass 2 succeeds.
  drain(runPrtsLastPrepSearchSteps(m, p0, { _testFaultAtStep: 0 }));
  const log = p0._prtsLastPrepLog;
  assert.equal(log.passes, 2, 'pass 1 fault must trigger pass 2 re-judge');
  assert.equal(log.passHistory.length, 2, 'passHistory must record both passes');
  assert.equal(log.passHistory[0].replayedOk, false, 'pass 1 must record replay failure');
  assert.equal(log.passHistory[1].replayedOk, true, 'pass 2 must succeed');
  assert.equal(log.completed, true, 'completed must be true only after pass 2 succeeds');
  assert.equal(cheapStateSig(p0), log.chosenSig, 'final live state must match pass 2 chosenSig');

  // If BOTH passes fault, completed must stay false.
  const s2 = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  s2.p0.layers.yanShip = 999;
  s2.p0.layers.arcaneShip = 999;
  s2.p0.layers.skillfulShip = 145;
  s2.p0.layers.investShip = 157;
  attachTestBossWave(s2.m, s2.p0);
  place(s2.m, s2.p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(s2.m, s2.p0, SARIA, [12, 4], 'LEFT');
  s2.p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: s2.gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  s2.p0.recompute();
  drain(runPrtsLastPrepSearchSteps(s2.m, s2.p0, { _testFaultAtSteps: [0, 0] }));
  assert.equal(s2.p0._prtsLastPrepLog.passes, 2);
  assert.equal(s2.p0._prtsLastPrepLog.completed, false, 'twice-failed replay must NEVER be marked completed');
});

test('Step U2 Part F & G: non-hyper R15 seat is judged by UV37, locks after completion, and logs noRehearsal when botRehearsal=0', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_amedic', funds: 6 });
  p0.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor', foresight: true } };
  attachTestBossWave(m, p0);

  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: gd.chessPrice(PROVENCE), frozen: false, sold: false },
    null, null, null, null,
  ];
  p0.recompute();

  const ctx = { match: m, player: p0, params: { stance: 'auto', foresight: true }, args: [{}] };
  PRTS_ECONOMY.at.prepPreamble(ctx);
  drain(PRTS_ECONOMY.at.buyLoopSteps(ctx));

  const log = p0._prtsLastPrepLog;
  assert.ok(log, 'non-hyper R15 must populate _prtsLastPrepLog');
  assert.equal(log.seatMode, 'non_hyper', 'seatMode must be non_hyper');
  assert.equal(log.completed, true, 'non-hyper judge must complete');
  assert.ok(log.candidates.some((c) => c.line === 'untouched'), 'must evaluate untouched start board');
  assert.ok(log.candidates.some((c) => c.line === 'legacy_r15'), 'must evaluate legacy_r15 shadow end state');
  assert.ok(compareUv37Outcomes(log.chosenEval, log.startBoardEval) >= 0, 'winner must not lose to untouched board');
  const sig = cheapStateSig(p0);
  assert.equal(sig, log.chosenSig, 'non-hyper live sig must equal chosenSig');

  PRTS_ITEMS.at.equipItems(ctx);
  drain(PRTS_PLACEMENT.at.arrangeSteps({ ...ctx, args: [{ final: true }] }));
  PRTS_PLACEMENT.at.finishLayout(ctx);
  assert.equal(cheapStateSig(p0), sig, 'no hook may mutate non-hyper seat after completion');

  // Part G: verify noRehearsal flag when m.botRehearsal === 0.
  const nr = makeHiddenSeat({ bandId: 'band_amedic', funds: 0 });
  nr.m.botRehearsal = 0;
  nr.p0.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor', foresight: true } };
  attachTestBossWave(nr.m, nr.p0);
  place(nr.m, nr.p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  nr.p0.recompute();
  const nrCtx = { match: nr.m, player: nr.p0, params: { stance: 'auto', foresight: true }, args: [{}] };
  drain(PRTS_ECONOMY.at.buyLoopSteps(nrCtx));
  assert.equal(nr.p0._prtsLastPrepLog.noRehearsal, true, 'log.noRehearsal must be true when botRehearsal === 0');
});

test('Step U3 Part A: runFollowThrough runs inside hyper spending lines while untouched stays untouched', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 200;
  p0.layers.investShip = 100;
  attachTestBossWave(m, p0);
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  const startSig = cheapStateSig(p0);
  const calls = [];
  const runFollowThrough = (_sm, sps) => {
    calls.push(sps);
    return { kept: 0, sold: 0 };
  };
  drain(runPrtsLastPrepSearchSteps(m, p0, { runFollowThrough }));

  assert.ok(calls.length >= 2, `expected follow-through on baseState and G0+keepStart copies (got ${calls.length})`);
  assert.ok(calls.every((sps) => sps !== p0), 'follow-through must only run on shadow copies, never live p0');
  const untouched = p0._prtsLastPrepLog.candidates.find((c) => c.line === 'untouched');
  assert.equal(untouched.sig, startSig, 'untouched candidate must match live start-of-prep sig');
});

test('Step U3 Part D: rehearsePrtsBossWithPrepEnd stops deterministically at maxTicks and marks notBetter', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  attachTestBossWave(m, p0);
  place(m, p0, GRAIN_BUDS, [12, 3], 'RIGHT');
  p0.recompute();

  const capped = rehearsePrtsBossWithPrepEnd(m, p0, p0.board, { maxTicks: 15 });
  assert.equal(capped.ok, true);
  assert.equal(capped.killed, false);
  assert.equal(capped.killTime, Infinity);
  assert.equal(capped.earlyStopped, true, 'must flag earlyStopped when stopped by maxTicks before kill');
  assert.equal(capped.notBetter, true, 'must flag notBetter when stopped early');
  assert.equal(capped.earlyStopTicks, 15, 'must record exact tick cap');
  assert.equal(capped.ticks, 15, 'must stop at exactly maxTicks ticks');
});

test('Step U3 Part E: diffStateSigFields reports differing fields and _prtsNoDropOffers prevents off-tape offer shifts', () => {
  const exp = '55|a,b|1:c@12,3:RIGHT[]|s1,s2|';
  const act = '55|a,b|1:c@12,3:RIGHT[]|s1,s2|chess_char_1_04_a/chess_char_1_19_a';
  assert.deepEqual(diffStateSigFields(exp, act), ['offers']);
  assert.deepEqual(diffStateSigFields('10|x|b|s|o', '12|x|b|s|o'), ['funds']);

  const { m, p0 } = makeHiddenSeat({ bandId: 'band_amedic', funds: 0 });
  // Fill hand completely and disable hand-room sales so pickReward truly fails with HAND_FULL.
  for (let i = 0; i < p0.hand.length; i++) {
    give(m, p0, TEXAS, 'hand');
  }
  p0.offers = [{ slots: [{ kind: 'chess', id: PROVENCE }] }];
  p0._prtsNoDropOffers = true;
  prtsTakeOffers(m, p0, { freeHandRoom: () => {} });
  assert.equal(p0.offers.length, 1, 'taped shadow seat must NEVER shift ps.offers off-tape on HAND_FULL');
});

test('Step U3 Part F: runNonHyperLegacyR15OnShadow runs via PRTS_BOT hooks without re-entering judge or leaving ready=true', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_amedic', funds: 6 });
  p0.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor', foresight: true } };
  attachTestBossWave(m, p0);
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  runNonHyperLegacyR15OnShadow(m, p0);
  assert.equal(p0.ready, false, 'runNonHyperLegacyR15OnShadow must restore ready=false');
  assert.equal(p0._prtsBypassLastPrepJudge, undefined, 'bypass flag must be cleared in finally');
  assert.equal(p0._prtsLastPrepLog, undefined, 'bypass path must not re-enter the UV37 judge');
});

test('Step U3 Part G: sellJunk runs protectPrtsBenchDiy on last prep without altering cheapStateSig', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 10 });
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  p0.recompute();

  const sigBefore = cheapStateSig(p0);
  const ctx = { match: m, player: p0, params: { stance: 'auto', foresight: true }, args: [{}] };
  PRTS_ECONOMY.at.sellJunk(ctx);
  assert.equal(cheapStateSig(p0), sigBefore, 'sellJunk on last prep must not mutate game state');
  assert.equal(p0._botSelf?.plan?.keepCustomTier, 6, 'sellJunk on last prep must set keepCustomTier protection');
});

test('Step U3 Part H: cdPolish reports numeric rehMs, evalOMs, otherMs for Parts C and D', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 8 });
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 200;
  p0.layers.investShip = 100;
  attachTestBossWave(m, p0);
  place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  place(m, p0, SARIA, [12, 4], 'LEFT');
  give(m, p0, SILVERASH, 'hand');
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: gd.chessPrice(TEXAS), frozen: false, sold: false },
    null, null, null, null, null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepSearchSteps(m, p0));
  const cd = p0._prtsLastPrepLog.cdPolish;
  for (const key of ['partC', 'partD']) {
    const bucket = cd[key];
    assert.equal(typeof bucket.ms, 'number');
    assert.equal(typeof bucket.rehMs, 'number');
    assert.equal(typeof bucket.evalOMs, 'number');
    assert.equal(typeof bucket.otherMs, 'number');
    assert.equal(typeof bucket.earlyStopped, 'number');
    const sum = bucket.rehMs + bucket.evalOMs + bucket.otherMs;
    assert.ok(Math.abs(sum - bucket.ms) <= 1.0, `${key} split (${sum}) should match total ms (${bucket.ms})`);
  }
  assert.ok(p0._prtsLastPrepLog.chosenEvalBeforePolish, 'chosenEvalBeforePolish must be logged');
  assert.equal(typeof p0._prtsLastPrepLog.chosenEvalBeforePolish.activeLayers, 'number');
});

test('Step U3b Part C: kept board with one free deploy slot adds positional piece using multiple facings and replays cleanly', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 999;
  attachTestBossWave(m, p0);

  // Fill deployCap - 1 tiles (leaving [12, 5] free beside *Astgenne at [12, 4]) so Part C has exactly 1 slot to fill.
  // Give alliances room to scale + spent funds so Saria facing *Astgenne strictly improves activeLayers/killTime.
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 200;
  p0.layers.skillfulShip = 200;
  p0.round.spent = 12;
  place(m, p0, ASTGENNE_ELITE, [12, 4], 'RIGHT');
  const fillerIds = [GRAIN_BUDS, AROMA, MOUNTAIN, SILVERASH, ARCHETTO_ELITE, FLAMETAIL_ELITE];
  const fillerTiles = [[10, 3], [10, 4], [10, 5], [10, 7], [11, 3], [11, 4]];
  for (let i = 0; i < fillerIds.length && p0.deployCount < p0.deployCap - 1; i++) {
    place(m, p0, fillerIds[i], fillerTiles[i], 'RIGHT');
  }
  give(m, p0, SARIA, 'hand');
  p0.recompute();
  assert.equal(p0.deployCount, p0.deployCap - 1, 'precondition: exactly 1 free deploy slot');

  const { sm, sps } = forkShadow(m, p0);
  const startEval = rehearsePrtsBossWithPrepEnd(sm, sps, sps.board);
  assert.equal(startEval.ok, true, `precondition: startEval must build (${startEval.reason || 'ok'})`);
  const cand = {
    line: 'G0+keepStart',
    board: 'start_board',
    sm,
    sps,
    eval: startEval,
    sig: cheapStateSig(sps),
    tape: [],
    actionsCount: 0,
    summary: {},
  };
  const log = {
    moves: [],
    planMismatches: [],
    evalBuildFailures: 0,
    evalBuildFailureSamples: [],
    cdPolish: {
      budgetCap: 40,
      budgetUsed: 0,
      partC: { tried: 0, accepted: 0, earlyStopped: 0, ms: 0, rehMs: 0, evalOMs: 0, otherMs: 0, byLine: [] },
    },
  };
  const timings = { partCMs: 0 };
  const cdBudget = { used: 0, cap: 40 };

  fillFreeSlotsByUv37(cand, cdBudget, log, timings, { evalTarget: startEval });
  assert.ok(log.cdPolish.partC.tried >= 2, `positional piece SARIA must be tried in >1 facing (tried=${log.cdPolish.partC.tried})`);
  assert.ok(log.cdPolish.partC.accepted >= 1, 'Part C must add the positional piece into the free slot');
  assert.equal(sps.deployCount, sps.deployCap, 'shadow board must fill the free slot');
  assert.ok(cand.tape.length >= 1, 'Part C must record the placement move onto cand.tape');

  // Replay cand.tape onto the live seat p0 and verify bit-exact match.
  const replayRes = (() => {
    const gen = replayWinnerTapeSteps(m, p0, cand, log);
    let step = gen.next();
    while (!step.done) step = gen.next();
    return step.value;
  })();
  assert.equal(replayRes.ok, true, 'Part C tape must replay cleanly onto live seat');
  assert.equal(log.planMismatches.length, 0, 'Part C replay must have 0 mismatches');
  assert.equal(cheapStateSig(p0), cand.sig, 'replayed live seat sig must match shadow sig');
});
