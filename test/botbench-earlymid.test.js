import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepStatsOf, phaseMetrics, renderEarlyMid, EARLY } from '../tools/botbench-earlymid.mjs';

const full = {
  actions: [
    { r: 1, s: 's0', bot: 1, a: 'buy', id: 'u1', price: 2 },
    { r: 1, s: 's0', bot: 1, a: 'sell', id: 'u1' },
    { r: 1, s: 's0', bot: 1, a: 'refresh', free: true, price: 0 },
    { r: 2, s: 's0', bot: 1, a: 'refresh', free: false, price: 1 },
    { r: 2, s: 's0', bot: 1, a: 'buy', id: 'u2', price: 3 },
    { r: 2, s: 's0', bot: 1, a: 'refresh', free: false, price: 1 },
    { r: 11, s: 's0', bot: 1, a: 'refresh', free: false, price: 1 },
  ],
  battles: [{ r: 1, kind: 'normal', field: 'n:s0', time: 30 }, { r: 1, kind: 'normal', field: 'n:s1', time: 50 }],
};

test('prepStatsOf counts refreshes, wasted refreshes, same-prep rebuys and clear time, rounds 1-10 only', () => {
  const s = prepStatsOf(full);
  assert.equal(s.length, 3);
  assert.deepEqual(s[0], { round: 1, seat: 0, paid: 0, free: 1, wasted: 1, bought: 1, sold: 1, rebought: 1, clear: 30 });
  assert.deepEqual(s[1], { round: 1, seat: 1, paid: 0, free: 0, wasted: 0, bought: 0, sold: 0, rebought: 0, clear: 50 });
  // round 2: one refresh before the buy (useful), one after it (wasted)
  const r2 = prepStatsOf({ actions: full.actions.slice(3, 6), battles: [] })[0];
  assert.equal(r2.paid, 2);
  assert.equal(r2.wasted, 1);
});

test('renderEarlyMid prints one table per phase with a column per bot', () => {
  const row = {
    rounds: [
      { round: 1, players: { ai_0: { lp: 30, alive: true, level: 1, value: 4, elites: 0, leaks: 0, total: 4, lost: 1 }, ai_1: { lp: 28, alive: true, level: 1, value: 4, elites: 0, leaks: 2, total: 4, lost: 3 } } },
      { round: 5, players: { ai_0: { lp: 26, alive: true, level: 3, value: 30, elites: 1, leaks: 0, total: 6, lost: 0 }, ai_1: { lp: 0, alive: false, level: 2, value: 20, elites: 0, leaks: 3, total: 6, lost: 2 } } },
    ],
    prepStats: [{ round: 1, seat: 0, paid: 1, free: 1, wasted: 1, bought: 1, sold: 1, rebought: 1, clear: 30 }, { round: 1, seat: 1, paid: 0, free: 0, wasted: 0, bought: 2, sold: 0, rebought: 0, clear: 40 }],
  };
  const m = phaseMetrics([row], EARLY);
  assert.equal(m.perfect, 0.5);
  assert.equal(m.alive, 0.5);
  assert.equal(m.wasted, 0.5);
  assert.equal(m.rebought, 1);
  assert.equal(m.clear, 35);
  assert.equal(m.elite, 5);
  const text = renderEarlyMid([{ suite: 'demo', bots: [{ bot: 'legacy', rows: [] }, { bot: 'prts', rows: [row] }] }]).join('\n');
  assert.match(text, /#### demo: Early game \(rounds 1-5\)/);
  assert.match(text, /#### demo: Mid game \(rounds 6-10\)/);
  assert.match(text, /\| Rounds cleared with no leaks \| n\/a \| 50\.0% \|/);
  if (process.env.SHOW_EARLYMID) console.log(text);
});
