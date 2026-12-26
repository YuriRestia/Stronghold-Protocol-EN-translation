// Unit tests for Stage A.1 (loose-morph hand-room unclog & converter promotion priority),
// Stage B (dynamic battle-stack farming cutoff & coin uncapped-room routing), and Stage D (capped end-state projection).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  battleStackRoomWorthFarming,
  measuredPrtsPrepInputs,
  recordPrtsRealPrepInputs,
} from '../../server/match/botPrtsValue.js';
import {
  evaluateHyperEconomyLeaf,
} from '../../server/match/botPrtsPlanner.js';
import {
  equipLooseMorphForHandRoom,
  equipPrtsItemsFull,
} from '../../server/match/botPrtsItems.js';
import { makePrtsHandRoom } from '../../server/match/botPrtsEconomy.js';
import { legalTiles } from '../../server/match/board.js';
import { DATA, give, giveItem, makeMatch } from './harness.js';

const ASTGENNE = 'chess_char_6_16_a';
const ASTGENNE_ELITE = 'chess_char_6_16_b';
const DUSK_ELITE = 'chess_char_5_12_b';
const GRAIN_BUDS = 'chess_char_2_04_a';
const SARIA = 'chess_char_5_11_a';
const SWIRE_ALTER_ELITE = 'chess_char_3_04_b';
const MOUNTAIN = 'chess_char_5_17_a';
const SILVERASH = 'chess_char_5_14_a';
const AROMA = 'chess_char_4_10_a';
const EXECUTOR_ALTER = 'chess_char_5_01_a';
const SELECTED_OP_1 = 'chess_char_6_diy1_a';
const DAMAZTI = 'chess_item_6_09_e_a';
const DOCTOR_HOLO = 'chess_item_5_06_e_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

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

function makeSeat({ round = 12, bossRound = false, bandId = 'band_justin', funds = 15 } = {}) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 60601, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 6, data: DATA,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = round;
  if (bossRound) m.wave = null;
  m.disabledBonds = [];
  p0.bandId = bandId;
  p0.lp = 18;
  p0.shop.level = 6;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', foresight: true } };
  clearSeat(p0);
  p0.funds = funds;
  p0.round.spent = 45;
  p0.round.gainedChess = 25;
  return { h, m, gd, p0 };
}

function placeLegal(m, ps, ids) {
  const tiles = legalTiles(ps.deployMap(), 'all');
  const placed = [];
  for (let i = 0; i < ids.length; i++) {
    const p = give(m, ps, ids[i], 'board', tiles[i]);
    p.dir = 'RIGHT';
    placed.push(p);
  }
  return placed;
}

test('Stage B: battleStackRoomWorthFarming continues Foresight farming past 150L while battles remain', () => {
  const { m, gd, p0 } = makeSeat({ round: 10 });
  p0.layers.visiShip = 80;
  const r10 = battleStackRoomWorthFarming(m, p0, gd, 'visiShip');
  assert.equal(r10.urgent, true);
  assert.equal(r10.worth, true);

  m.round = 12;
  p0.layers.visiShip = 250;
  const r12 = battleStackRoomWorthFarming(m, p0, gd, 'visiShip');
  assert.equal(r12.urgent, false);
  assert.equal(r12.worth, true, 'must keep farming Foresight at 250L on R12');

  p0.layers.visiShip = 900;
  const capped = battleStackRoomWorthFarming(m, p0, gd, 'visiShip');
  assert.equal(capped.worth, false, 'must stop near 999L cap');

  m.round = gd.bossRound;
  p0.layers.visiShip = 250;
  const boss = battleStackRoomWorthFarming(m, p0, gd, 'visiShip');
  assert.equal(boss.worth, false, 'battle stacks stop on boss round');
});

test('Stage A.1: equipLooseMorphForHandRoom / makePrtsHandRoom clears 10/10 hand without selling ops', () => {
  const { m, p0 } = makeSeat({ round: 12, funds: 15 });
  p0.layers.yanShip = 400;
  p0.layers.investShip = 110;
  placeLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, SARIA, SWIRE_ALTER_ELITE, AROMA, MOUNTAIN, SILVERASH, EXECUTOR_ALTER]);
  giveItem(m, p0, DAMAZTI, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  for (let i = 0; i < 8; i++) give(m, p0, GRAIN_BUDS, 'hand');
  p0.recompute();

  const beforeChess = p0.allChess().length;
  assert.equal(p0.hand.filter((x) => !x).length, 0, 'starts 10/10 full');
  assert.equal(equipLooseMorphForHandRoom(m, p0), true, 'equipping loose morph must free 1 slot');
  assert.equal(p0.allChess().length, beforeChess, 'must not sell any operator');
  assert.ok(p0.hand.some((x) => !x), 'hand now has a free slot');

  // Re-fill and verify makePrtsHandRoom also uses loose morph relief.
  give(m, p0, GRAIN_BUDS, 'hand');
  assert.equal(p0.hand.filter((x) => !x).length, 0);
  assert.equal(makePrtsHandRoom(m, p0), true);
  assert.ok(p0.hand.some((x) => !x));
});

test('Stage A.1: Doctor Hologram promotes uncapped 1-star Astgenne ahead of 1-star Selected Operator', () => {
  const { m, p0 } = makeSeat({ round: 14, bossRound: true, bandId: 'band_lisa' });
  p0.layers.yanShip = 650;
  p0.layers.arcaneShip = 330;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  const [ast] = placeLegal(m, p0, [ASTGENNE, SELECTED_OP_1, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH]);
  const holo = giveItem(m, p0, DOCTOR_HOLO, 'hand');
  p0.recompute();

  equipPrtsItemsFull(m, p0);
  assert.ok((ast.items || []).some((it) => it.uid === holo.uid), 'Doctor Hologram must promote uncapped Astgenne over 1-star DIY');
});

test('Spec v2 Step 2: real-prep history ignores shadows and averages last two real preps', () => {
  const { m, p0 } = makeSeat({ round: 10, bandId: 'band_justin', funds: 15 });
  m.round = 10;
  p0.round.spent = 40;
  p0.round.gainedChess = 20;
  recordPrtsRealPrepInputs(m, p0);

  m.round = 11;
  p0.round.spent = 60;
  p0.round.gainedChess = 30;
  recordPrtsRealPrepInputs(m, p0);

  // Shadow write must be ignored.
  m._botPrtsPlanning = true;
  m.round = 12;
  p0.round.spent = 999;
  p0.round.gainedChess = 999;
  recordPrtsRealPrepInputs(m, p0);
  m._botPrtsPlanning = false;

  const mean = measuredPrtsPrepInputs(p0, 12);
  assert.equal(mean.samples, 2);
  assert.equal(mean.spent, 50);
  assert.equal(mean.gainedChess, 25);

  // Adding a third real prep keeps only the last two (R11 and R12).
  m.round = 12;
  p0.round.spent = 80;
  p0.round.gainedChess = 50;
  recordPrtsRealPrepInputs(m, p0);
  const next = measuredPrtsPrepInputs(p0, 13);
  assert.equal(next.samples, 2);
  assert.equal(next.spent, 70);
  assert.equal(next.gainedChess, 40);
});

function placeActuallyLegal(m, ps, ids) {
  const map = ps.deployMap();
  const keys = [...map.keys()];
  const taken = new Set();
  const placed = [];
  for (const id of ids) {
    const p = give(m, ps, id, 'hand');
    const loc = ps.find(p.uid);
    const tile = keys.find((k) => {
      if (taken.has(k)) return false;
      const [r, c] = k.split(',').map(Number);
      return ps._legal(p, r, c);
    });
    assert.ok(tile, `no legal tile for ${id}`);
    const [r, c] = tile.split(',').map(Number);
    const mv = ps.move(p.uid, { area: 'board', row: r, col: c }, 'RIGHT');
    assert.ok(mv?.ok !== false, `failed to place ${id} at ${tile} from ${loc?.area}`);
    taken.add(tile);
    placed.push(p);
  }
  return placed;
}

test('Spec v2 Step 2: evaluateHyperEconomyLeaf computes pure stacks capped at 999 and detects legal-board endSet', () => {
  const { m, p0 } = makeSeat({ round: 12, bandId: 'band_justin', funds: 0 });
  p0.layers.yanShip = 950;
  p0.layers.arcaneShip = 300;
  p0.layers.skillfulShip = 100;
  p0.layers.investShip = 110;
  placeActuallyLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, SARIA, SWIRE_ALTER_ELITE, GRAIN_BUDS, MOUNTAIN, SILVERASH]);
  p0.recompute();

  // No hidden boss -> endRound is bossRound (14), so prepsLeft = 2.
  m.hiddenBossId = null;
  m.round = 10;
  p0.round.spent = 30;
  p0.round.gainedChess = 20;
  recordPrtsRealPrepInputs(m, p0);
  m.round = 11;
  p0.round.spent = 30;
  p0.round.gainedChess = 20;
  recordPrtsRealPrepInputs(m, p0);
  m.round = 12;
  p0.round.spent = 30;
  p0.round.gainedChess = 20;

  const res = evaluateHyperEconomyLeaf(m, p0);
  assert.ok(res.leaf >= res.activeLayers, 'leaf must be >= O(now)');
  assert.equal(res.prepsLeft, m.gd.bossRound - 12);
  assert.ok(res.endSet.has('yanShip'), 'active yanShip must be in endSet');
  // Per-alliance cap check: yanShip starts at 950 so gain cannot push past 999.
  assert.ok(res.leaf <= 999 * res.endSet.size, 'every alliance in endSet capped at 999');

  // Inactive alliance check: move Astgenne + Dusk off board; bench still lets a legal board activate arcaneShip.
  const { m: m2, p0: p2 } = makeSeat({ round: 12, bandId: 'band_justin', funds: 0 });
  m2.hiddenBossId = null;
  p2.layers.yanShip = 200;
  p2.layers.arcaneShip = 100;
  p2.layers.skillfulShip = 100;
  p2.round.spent = 30;
  p2.round.gainedChess = 20;
  placeActuallyLegal(m2, p2, [SARIA, SWIRE_ALTER_ELITE, AROMA, MOUNTAIN, SILVERASH]);
  give(m2, p2, DUSK_ELITE, 'hand');
  give(m2, p2, ASTGENNE_ELITE, 'hand');
  p2.recompute();
  const res2 = evaluateHyperEconomyLeaf(m2, p2);
  assert.ok(!p2.bonds.arcaneShip?.active, 'arcaneShip is inactive on current board');
  assert.ok(res2.endSet.has('arcaneShip'), 'legal board from hand activates arcaneShip so it enters endSet');
  assert.ok(!res2.endSet.has('lateranoShip'), 'unowned alliance must not enter endSet');
});

test('Spec v2 Step 2: evaluateHyperEconomyLeaf uses measured last-battle gains and counts boss battle when hidden follows', () => {
  const { m, p0 } = makeSeat({ round: 14, bandId: 'band_lisa', funds: 0 });
  p0.layers.visiShip = 200;
  p0.round.spent = 0;
  p0.round.gainedChess = 0;
  // Seed a real battle result with measured visiShip gain.
  m.lastResults = new Map([[p0.playerId, { layerGains: { visiShip: 21 } }]]);
  placeActuallyLegal(m, p0, [EXECUTOR_ALTER, 'chess_char_4_04_a', AROMA, SARIA]);
  p0.recompute();

  // Hidden core follows -> R14 battle counts toward battlesLeft.
  m.hiddenBossId = 'enemy_boss_test';
  const prevDiffs = m.gd.hiddenCore?.difficulties;
  if (m.gd.hiddenCore) m.gd.hiddenCore.difficulties = [m.gd.difficulty];
  const withSource = evaluateHyperEconomyLeaf(m, p0);
  assert.equal(withSource.battlesLeft, 1, 'R14 boss battle counts when hidden core follows');
  assert.equal(withSource.prepsLeft, (m.gd.hiddenRound ?? 15) - 14);

  // Without hidden core, battlesLeft=0 and prepsLeft=0 on bossRound.
  // With hidden core following, R14 adds 1 prep (+5 from Ines) + 1 battle (+21 measured) = +26.
  m.hiddenBossId = null;
  const noHidden = evaluateHyperEconomyLeaf(m, p0);
  assert.equal(noHidden.battlesLeft, 0, 'no battles remain on final boss round');
  assert.equal(withSource.leaf - noHidden.leaf, 26, 'hidden round following adds 5 prep (Ines) + 21 measured battle gain');

  // Bench the battle source: battle gain (21) drops to 0 while Ines prep gain (5) stays via legal board in endSet.
  m.hiddenBossId = 'enemy_boss_test';
  const ex = [...p0.board.values()].find((p) => p?.id === EXECUTOR_ALTER);
  p0.move(ex.uid, { area: 'hand', idx: p0.hand.findIndex((x) => !x) });
  p0.recompute();
  const withoutSource = evaluateHyperEconomyLeaf(m, p0);
  assert.equal(
    withoutSource.leaf - withoutSource.activeLayers,
    withSource.leaf - withSource.activeLayers - 21,
    'benching source removes exact measured battle gain (21)',
  );
  if (m.gd.hiddenCore) m.gd.hiddenCore.difficulties = prevDiffs;
});
