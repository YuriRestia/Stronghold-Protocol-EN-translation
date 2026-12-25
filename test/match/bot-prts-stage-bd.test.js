// Unit tests for Stage A.1 (loose-morph hand-room unclog & converter promotion priority),
// Stage B (dynamic battle-stack farming cutoff & coin uncapped-room routing), and Stage D (capped end-state projection).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  battleStackRoomWorthFarming,
  evaluateEndStateProjection,
} from '../../server/match/botPrtsValue.js';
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

test('Stage D: evaluateEndStateProjection caps at 999L, values uncapped converters, and penalizes full-hand deadlock', () => {
  const { m, gd, p0 } = makeSeat({ round: 12, bandId: 'band_justin', funds: 15 });
  p0.layers.yanShip = 950;
  p0.layers.arcaneShip = 300;
  p0.layers.skillfulShip = 100;
  p0.layers.investShip = 110;
  placeLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, SARIA, SWIRE_ALTER_ELITE, AROMA, MOUNTAIN, SILVERASH]);
  p0.recompute();

  const open = evaluateEndStateProjection(m, p0, gd);
  assert.ok(open.uncappedConverterLift > 0, 'uncapped converters must produce positive lift');
  assert.ok(open.projectedActiveLayers <= 999 * open.endPlan.plannedBonds.size, 'all planned bonds capped at 999L');
  assert.equal(open.deadlockPenalty, 0, 'open hand has zero deadlock penalty');

  for (let i = 0; i < 10; i++) give(m, p0, GRAIN_BUDS, 'hand');
  p0.funds = 15;
  const locked = evaluateEndStateProjection(m, p0, gd);
  assert.ok(locked.deadlockPenalty > 0, '10/10 full hand with 15g unspent must carry deadlock penalty');
});
