// Unit tests for Stage C Last-Prep Maximizer (server/match/botPrtsLastPrep.js) and shared pure-P1 value core (botPrtsValue.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  finishPrtsLastPrepBoardAndItems,
  runPrtsLastPrepCycleSteps,
} from '../../server/match/botPrtsLastPrep.js';
import { evalPrtsPrepEndExact } from '../../server/match/botPrtsPlacement.js';
import { planEndBonds } from '../../server/match/botPrtsValue.js';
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

test('Stage C: 0abc7250-style R15 liquidates dead bench pieces, cycles to 0g, and leaves 0 loose items', () => {
  const { m, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 14 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  // Board: *Astgenne + 2x Saria + *Grain Buds + Aroma + 3x Investor (Swire Alter, Mountain, SilverAsh).
  place(m, p0, ASTGENNE_ELITE, [5, 6], 'RIGHT');
  place(m, p0, SARIA, [5, 5], 'RIGHT');
  place(m, p0, SARIA_ELITE, [5, 7], 'LEFT');
  place(m, p0, GRAIN_BUDS, [4, 6], 'RIGHT');
  place(m, p0, AROMA, [4, 7], 'RIGHT');
  place(m, p0, SWIRE_ALTER_ELITE, [4, 5], 'RIGHT');
  place(m, p0, MOUNTAIN, [3, 6], 'RIGHT');
  place(m, p0, SILVERASH, [3, 5], 'RIGHT');

  // Dead R14 bench pieces + 2 loose Damazti Isomorphs.
  const suz1 = give(m, p0, SUZURAN, 'hand');
  const suz2 = give(m, p0, SUZURAN, 'hand');
  const ft = give(m, p0, FLAMETAIL_ELITE, 'hand');
  const arch = give(m, p0, ARCHETTO_ELITE, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');

  // Shop contains cheap affordable fodder (1g/2g ops) that must be cycled before refreshing.
  p0.shop.slots = [
    { kind: 'chess', id: TEXAS, basePrice: m.gd.chessPrice(TEXAS), frozen: false, sold: false },
    { kind: 'chess', id: PROVENCE, basePrice: m.gd.chessPrice(PROVENCE), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_01_a', basePrice: m.gd.chessPrice('chess_char_1_01_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_02_a', basePrice: m.gd.chessPrice('chess_char_1_02_a'), frozen: false, sold: false },
    { kind: 'chess', id: 'chess_char_1_04_a', basePrice: m.gd.chessPrice('chess_char_1_04_a'), frozen: false, sold: false },
    null,
  ];
  p0.recompute();

  drain(runPrtsLastPrepCycleSteps(m, p0, { useForesight: true }));
  finishPrtsLastPrepBoardAndItems(m, p0);

  // Dead R14 pieces must have been liquidated early.
  assert.equal(p0.find(suz1.uid), null, 'Suzuran #1 must be liquidated on R15');
  assert.equal(p0.find(suz2.uid), null, 'Suzuran #2 must be liquidated on R15');
  assert.equal(p0.find(arch.uid), null, '*Archetto must be liquidated on R15');
  assert.ok(p0.find(ft.uid) === null || p0.round.spent >= 20, '*Flametail liquidated or heavily cycled');

  // Invariant 1: 0g left at end (band_lisa does not keep leftover funds).
  assert.equal(p0.funds, 0, 'Invariant 1: final unspent funds must be 0');
  // Invariant 3: 0 loose items left in hand when board has free equip slots.
  const looseItems = p0.hand.filter((x) => x?.kind === 'item').length;
  assert.equal(looseItems, 0, 'Invariant 3: zero loose items may remain in hand');
  // High gross spend & Agile gain via *Astgenne + 2x Saria.
  assert.ok(p0.round.spent >= 20, `expected >= 20g gross spend from 14g + bench liquidation, got ${p0.round.spent}g`);
  const endEval = evalPrtsPrepEndExact(m, p0, p0.board);
  assert.ok(endEval.layers.skillfulShip > 145, 'Agile layers must grow strictly above starting 145L');
});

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

test('Stage C: 85cc8284-style all-capped R15 swaps out dead *Saria to activate banked siracusaShip (294L)', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_justin', funds: 0 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 999;
  p0.layers.siracusaShip = 294;
  p0.layers.investShip = 110;

  // Board: all converter targets are already 999L -> *Saria prints 0 layers!
  // Aroma + Texas are on board (2/3 siracusaShip), Lappland sits on bench (3/3 siracusaShip).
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

test('Stage C: rotates Commercial Packaging Plan by selling non-essential capped carrier onto an uncapped carrier', () => {
  const { m, gd, p0 } = makeHiddenSeat({ bandId: 'band_lisa', funds: 4 });
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 999;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  // Put Commercial Packaging Plan on a capped non-essential bench duplicate (1-star Dusk while *Dusk
  // already covers yanShip/arcaneShip on board; selling Dusk releases the item to uncapped *Astgenne).
  const placed = placeLegal(m, p0, [
    ASTGENNE_ELITE, DUSK_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH,
  ]);
  const ast = placed[0];
  const duskExtra = give(m, p0, 'chess_char_5_12_a', 'hand');
  const pkg = giveItem(m, p0, COMMERCIAL_PKG, 'hand');
  p0.equip(pkg.uid, duskExtra.uid);
  give(m, p0, SUZURAN, 'hand');
  p0.recompute();

  const plan = planEndBonds(m, p0, gd);
  assert.equal(plan.bondRoom('yanShip'), 0);
  assert.equal(plan.bondRoom('arcaneShip'), 0);
  assert.ok(plan.bondRoom('skillfulShip') > 0);

  drain(runPrtsLastPrepCycleSteps(m, p0, { useForesight: false }));

  assert.equal(p0.find(duskExtra.uid), null, 'non-essential capped carrier must be sold to free Commercial Packaging Plan');
  const carrier = p0.allChess().find((p) => (p.items || []).some((it) => it.uid === pkg.uid));
  assert.ok(carrier, 'Commercial Packaging Plan must be re-equipped onto an uncapped carrier');
  assert.ok(carrier.uid === ast.uid || (gd.chess(carrier.id)?.bonds || []).some((b) => plan.bondRoom(b) > 0), 'new carrier must have uncapped bond room');
});
