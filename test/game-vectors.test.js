import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowsOf } from '../tools/game-vectors.mjs';

const rec = (seed, win) => ({
  seed, difficulty: 'ABYSS', result: { victory: win },
  seats: [{ seat: 's0', human: false, roundsPassed: 9, stats: { lpLost: 3 } }],
  actions: [{ r: 1, s: 's0', a: 'buy', price: 2 }, { r: 2, s: 's0', a: 'refresh', price: 1 }, { r: 12, s: 's0', a: 'buy', price: 2 }],
  rounds: Array.from({ length: 12 }, (_, i) => ({ r: i + 1, seats: { s0: { level: Math.min(5, i + 1), funds: 1, deployed: 3, value: 9, layers: i * 10, bonds: [{ id: 'yanShip', tier: 1, layers: i * 10, count: 3 }] } } })),
});

test('rowsOf: one row per seat, features read only rounds <= K, outcomes are y_*', () => {
  const [r] = rowsOf(rec(7, true), 'bot', 9);
  assert.equal(r.plain, 1); assert.equal(rowsOf({ ...rec(7, true), lobbyRules: { extraFunds: true } }, 'x')[0].plain, 0, 'a lobby rule makes the game not plain');
  assert.equal(r.label, 'bot'); assert.equal(r.y_win, 1); assert.equal(r.y_peak_yanShip, 110);
  assert.equal(r.f_buys, 1, 'the round-12 buy is outside the window'); assert.equal(r.f_refreshes, 1);
  assert.equal(r.f_spent, 3); assert.equal(r.f_firstL5, 5); assert.equal(r.f_bond_yanShip_rK, 3);
  assert.ok(Object.keys(r).filter((k) => k.startsWith('f_')).every((k) => !/peak|win/.test(k)));
});
