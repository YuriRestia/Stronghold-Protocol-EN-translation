// Targeted parity tests for evalPrtsPrepEndExact (server/match/botPrtsPlacement.js) against real Match.endPrep().
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { evalPrtsPrepEndExact } from '../../server/match/botPrtsPlacement.js';
import { createRng } from '../../server/sim/rng.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { DATA, give, giveItem, legalTileFor, makeMatch } from './harness.js';

const DUSK = 'chess_char_5_12_a';
const ASTGENNE_ELITE = 'chess_char_6_16_b';
const SARIA = 'chess_char_5_11_a';
const SWIRE_ELITE = 'chess_char_3_03_b';
const GRAIN_BUDS = 'chess_char_2_04_a';
const AROMA = 'chess_char_4_10_a';
const DAMAZTI = 'chess_item_6_09_e_a';
const YANESE_DAGGER = 'chess_item_3_04_e_a';

function place(m, ps, id, at, dir = 'RIGHT') {
  const piece = give(m, ps, id, 'board', at);
  piece.dir = dir;
  return piece;
}

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function activeLayersOf(ps) {
  let total = 0;
  for (const [k, b] of Object.entries(ps.bonds || {})) {
    if (b?.active) total += Number(ps.layers?.[k]) || 0;
  }
  return total;
}

function totalLayersOf(ps) {
  return Object.values(ps.layers || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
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

function makePrepSeat({ round, bossRound = false }) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 30301, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 6, data: DATA,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = round;
  if (bossRound) {
    m.wave = null;
  } else {
    m.wave = buildNormalWave(gd, createRng(91), m.factions || [], m.round);
  }
  m.disabledBonds = [];
  p0.bandId = 'band_lisa';
  p0.lp = 20;
  p0.shop.level = 6;
  clearSeat(p0);
  return { h, m, gd, p0 };
}

function assertMatchesRealPrepEnd(m, ps, shadow, label) {
  assert.ok(shadow, `${label}: shadow must be non-null`);
  m.dispatch(ps, 'onPrepEnd', { round: m.round });
  ps.endPrep();
  const realLayers = { ...(ps.layers || {}) };
  const realActive = activeLayersOf(ps);
  const realTotal = totalLayersOf(ps);
  const realFunds = Number(ps.funds) || 0;

  assert.deepEqual(shadow.layers, realLayers, `${label}: per-bond layers must match real endPrep`);
  assert.equal(shadow.activeLayers, realActive, `${label}: activeLayers must match real endPrep`);
  assert.equal(shadow.totalLayers, realTotal, `${label}: totalLayers must match real endPrep`);
  assert.equal(shadow.funds, realFunds, `${label}: funds must match real endPrep`);
}

test('evalPrtsPrepEndExact matches real endPrep on normal round with Dusk + Saria facing Dusk', () => {
  const { m, p0 } = makePrepSeat({ round: 12, bossRound: false });
  p0.funds = 7;
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 80;
  p0.round.gainedChess = 15;
  p0.round.spent = 24;

  const t1 = legalTileFor(m, p0, DUSK);
  const t2 = [t1[0], t1[1] - 1];
  place(m, p0, DUSK, t1, 'RIGHT');
  place(m, p0, SARIA, t2, 'RIGHT');
  place(m, p0, SWIRE_ELITE, legalTileFor(m, p0, SWIRE_ELITE), 'RIGHT');
  place(m, p0, GRAIN_BUDS, legalTileFor(m, p0, GRAIN_BUDS), 'RIGHT');
  place(m, p0, AROMA, legalTileFor(m, p0, AROMA), 'RIGHT');
  p0.recompute();

  const shadow = evalPrtsPrepEndExact(m, p0);
  assert.ok(shadow.layers.yanShip > 200, 'Dusk + Saria must add Yan layers');
  assertMatchesRealPrepEnd(m, p0, shadow, 'normal R12 Dusk+Saria');
});

test('evalPrtsPrepEndExact matches real endPrep on boss and hidden rounds with *Astgenne + Saria + items', () => {
  for (const kind of ['boss', 'hidden']) {
    const tmp = makePrepSeat({ round: 12, bossRound: true });
    const targetRound = kind === 'boss' ? tmp.gd.bossRound : tmp.gd.hiddenRound;
    tmp.m.round = targetRound;
    tmp.m.wave = null;
    const { m, p0 } = tmp;

    p0.funds = 12;
    p0.layers.yanShip = 650;
    p0.layers.arcaneShip = 330;
    p0.layers.skillfulShip = 145;
    p0.round.gainedChess = 26;
    p0.round.spent = 92;

    const t1 = legalTileFor(m, p0, ASTGENNE_ELITE);
    const t2 = [t1[0], t1[1] - 1];
    const ast = place(m, p0, ASTGENNE_ELITE, t1, 'RIGHT');
    place(m, p0, SARIA, t2, 'RIGHT');
    place(m, p0, GRAIN_BUDS, legalTileFor(m, p0, GRAIN_BUDS), 'RIGHT');
    place(m, p0, AROMA, legalTileFor(m, p0, AROMA), 'RIGHT');
    const dam = giveItem(m, p0, DAMAZTI, 'hand');
    const dag = giveItem(m, p0, YANESE_DAGGER, 'hand');
    p0.equip(dam.uid, ast.uid);
    p0.equip(dag.uid, ast.uid);
    p0.recompute();

    const shadow = evalPrtsPrepEndExact(m, p0);
    assert.ok(shadow.layers.skillfulShip > 145, `${kind}: *Astgenne + Saria must add Agile stacks`);
    assert.ok(shadow.layers.arcaneShip > 330, `${kind}: *Astgenne + Saria must add Arcane stacks`);
    assertMatchesRealPrepEnd(m, p0, shadow, `${kind} R${targetRound} *Astgenne+Saria`);
  }
});

test('evalPrtsPrepEndExact invalidates memo when ps.round.spent changes', () => {
  const { m, gd, p0 } = makePrepSeat({ round: 15, bossRound: true });
  m.round = gd.hiddenRound;
  m.wave = null;

  p0.funds = 0;
  p0.layers.arcaneShip = 200;
  p0.layers.skillfulShip = 100;
  p0.round.spent = 30;
  const t1 = legalTileFor(m, p0, ASTGENNE_ELITE);
  const t2 = [t1[0], t1[1] - 1];
  place(m, p0, ASTGENNE_ELITE, t1, 'RIGHT');
  place(m, p0, SARIA, t2, 'RIGHT');
  place(m, p0, GRAIN_BUDS, legalTileFor(m, p0, GRAIN_BUDS), 'RIGHT');
  place(m, p0, AROMA, legalTileFor(m, p0, AROMA), 'RIGHT');
  p0.recompute();

  const low = evalPrtsPrepEndExact(m, p0);
  p0.round.spent = 90;
  const high = evalPrtsPrepEndExact(m, p0);

  assert.ok(high.layers.skillfulShip > low.layers.skillfulShip, 'higher spent must yield strictly more Agile layers');
  assert.ok(high.layers.arcaneShip > low.layers.arcaneShip, 'higher spent must yield strictly more Arcane layers');
  assertMatchesRealPrepEnd(m, p0, high, 'memo invalidation spent=90');
});
