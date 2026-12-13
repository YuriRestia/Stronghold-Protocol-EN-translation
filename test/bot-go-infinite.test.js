import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMatch } from './match/harness.js';
import { parseScenario, applyScenario } from '../tools/scenario.mjs';
import { engineSteps, flexSteps, alliancesAtCap } from '../server/match/botTacticsInfinite.js';
import { profileFromData } from '../server/match/botStrategies.js';
import { cellScenario } from '../tools/infinite-grid.mjs';

// (fork) T9, the go-infinite engine runner: from the Foresight 150 / Marvel 274 / Investor 100 start state it runs the cycle
// of Flametail, Ashlock and Swire to the Stack cap in all three, and stops 'starved' when the match's own bans took
// Kazimierz (Flametail and Ashlock) out of the pool.
const start = (seed) => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed, seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  applyScenario(h.m, parseScenario(cellScenario(150, 274, 100, 100), h.m.gd));
  h.start(); h.toPrep(13);
  return h;
};
const run = (h, extra = {}) => {
  const ps = h.m.order[0];
  const g = engineSteps(h.m, ps, { maxActions: 100000, reserve: 0, swireBelow: 6, rotate: true, bank: 1500, patience: 1500, ...extra });
  while (!g.next().done);
  return ps;
};

test('go-infinite takes Foresight, Marvel and Investor to the cap in one prep and keeps Funds for the board', () => {
  const h = start(2);
  try {
    assert.ok(!h.m.disabledBonds.has?.('kazimierzShip') && ![...h.m.disabledBonds].includes('kazimierzShip'), 'this seed keeps Kazimierz in the pool');
    const ps = run(h);
    for (const b of ['visiShip', 'miraShip', 'investShip']) assert.equal(ps.layers[b], 999, b);
    assert.ok(alliancesAtCap(ps) >= 3);
    assert.equal(ps._infinite.stop, 'no-target');
    assert.ok(ps.funds > 500, `funds left ${ps.funds}`);
  } finally { h.m.dispose(); }
});

test('go-infinite stops starved when Kazimierz is banned (no Flametail, no Ashlock in the pool)', () => {
  const h = start(5);
  try {
    assert.ok([...h.m.disabledBonds].includes('kazimierzShip'));
    const ps = run(h, { patience: 300 });
    assert.equal(ps._infinite.stop, 'starved');
    assert.equal(ps._infinite.buys, 0);
  } finally { h.m.dispose(); }
});

test('the tactic is a registered profile part with bounded params', () => {
  assert.ok(profileFromData({ tactics: [{ tactic: 'go-infinite', params: { bank: 500 } }] }));
  assert.throws(() => profileFromData({ tactics: [{ tactic: 'go-infinite', params: { bank: -1 } }] }), /within/);
});

test('flex phase: with banked Funds the engine takes the other Alliances of the pool to the cap too', () => {
  const h = start(2);
  try {
    const ps = h.m.order[0];
    const o = { maxActions: 400000, reserve: 0, swireBelow: 6, rotate: true, bank: 40000, patience: 3000, order: true, flexPatience: 300 };
    const g = engineSteps(h.m, ps, o); while (!g.next().done);
    const f = flexSteps(h.m, ps, o); while (!f.next().done);
    assert.ok(alliancesAtCap(ps) >= 14, `at cap: ${alliancesAtCap(ps)}`);
    assert.ok(ps._flex.done.includes('yanShip') && !ps._flex.done.includes('suntShip'));   // Sunt (elite count) is a known gap
  } finally { h.m.dispose(); }
});
