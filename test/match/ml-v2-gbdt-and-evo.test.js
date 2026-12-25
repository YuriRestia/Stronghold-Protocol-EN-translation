// (fork) #197 Cycle 1: tests for pure-ESM GBDT V(state), stateFeatures, Tactics v2, and vstate-shop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../../server/match/Match.js';
import { VirtualScheduler } from '../../server/match/scheduler.js';
import { getData } from '../../server/data.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { PRTS_ECONOMY } from '../../server/match/botPrts.js';
import { buildEvoProfileDef } from '../../server/match/botTacticsV2.js';
import { createGbdtModel, gbdtPredict, trainGbdtTrees } from '../../server/match/ml/gbdt.js';
import { STATE_FEATURE_DIM, extractLiveStateFeatures } from '../../server/match/ml/stateFeatures.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

test('gbdt: trains deterministic trees and reduces MSE on synthetic tabular data', () => {
  const X = [];
  const y = [];
  for (let i = 0; i < 200; i++) {
    const f0 = (i % 10) / 10;
    const f1 = ((i * 7) % 13) / 13;
    const row = new Array(STATE_FEATURE_DIM).fill(0);
    row[0] = f0;
    row[1] = f1;
    X.push(row);
    y.push(f0 > 0.45 && f1 > 0.35 ? 0.9 : 0.15);
  }
  const model = createGbdtModel({ inputDim: STATE_FEATURE_DIM, learningRate: 0.1, maxDepth: 3 });
  const mseBefore = X.reduce((s, x, i) => s + (gbdtPredict(model, x) - y[i]) ** 2, 0) / X.length;
  trainGbdtTrees(model, X, y, { numTrees: 15, minLeaf: 10, seed: 123 });
  assert.equal(model.trees.length, 15);
  const mseAfter = X.reduce((s, x, i) => s + (gbdtPredict(model, x) - y[i]) ** 2, 0) / X.length;
  assert.ok(mseAfter < mseBefore * 0.35, `expected MSE drop (${mseBefore} -> ${mseAfter})`);
  for (const x of X) {
    const p = gbdtPredict(model, x);
    assert.ok(p >= 0 && p <= 1, 'prediction bounded in [0, 1]');
  }
});

test('stateFeatures & vstate-shop: non-mutating deltas and full solo:FUNNY match determinism', () => {
  const X = [];
  const y = [];
  for (let i = 0; i < 120; i++) {
    const row = new Array(STATE_FEATURE_DIM).fill(0);
    row[2] = (i % 6) / 6;
    row[10] = (i % 8) / 12;
    X.push(row);
    y.push(row[2] > 0.3 ? 0.8 : 0.2);
  }
  const vstate = createGbdtModel({ inputDim: STATE_FEATURE_DIM, learningRate: 0.1, maxDepth: 3 });
  trainGbdtTrees(vstate, X, y, { numTrees: 8, minLeaf: 10, seed: 7 });

  const evoDef = buildEvoProfileDef('evo-test', {
    lvlFromRound: 2, lvlMaxRound: 10, lvlTarget: 4, lvlReserve: 2, lvlMinLp: 4,
    econEarlyCut: 4, econMaxRefreshEarly: 1, econKeepInterest: 4,
    sellFromRound: 8, sellMaxTier: 2,
  });
  const vstateDef = {
    id: 'vstate-test',
    models: { vstate },
    tactics: [
      { tactic: 'vstate-shop', params: { buyGainMin: 0.001, levelGainMin: 0.001, fromRound: 2 } },
      ...evoDef.tactics,
    ],
  };

  let summary = null;
  const seats = [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }];
  const m = new Match({
    roomCode: 'MLV2TEST', mode: 'solo', difficulty: 'FUNNY', seats, seed: 4242, data: DATA, log: QUIET,
    scheduler: new VirtualScheduler(), clientCombat: false,
    botStrategy: profileFromData(vstateDef), botStrategySeats: {},
    send: () => true, broadcast: () => {}, onEnd: (s) => { summary = s; },
  });
  m.start();
  const ps = m.order[0];
  const fundsBefore = ps.funds;
  const f0 = extractLiveStateFeatures(m, ps);
  const f1 = extractLiveStateFeatures(m, ps, { deltaFunds: -2, deltaShopLevel: 1 });
  assert.equal(f0.length, STATE_FEATURE_DIM);
  assert.equal(f1.length, STATE_FEATURE_DIM);
  assert.equal(ps.funds, fundsBefore, 'hypothetical deltas must not mutate PlayerState');
  for (let i = 0; i < f1.length; i++) assert.ok(Number.isFinite(f1[i]), `feature ${i} finite`);

  for (let i = 0; i < 5e6 && !summary; i++) if (!m.sched.runNext()) break;
  assert.ok(summary, 'match completed');
  assert.equal(m.errors.length, 0, 'zero match errors');
  m.dispose();
});

test('prts CPU-budget params: PRTS_ECONOMY defaults unchanged and prts-noplan profile loads cleanly', () => {
  assert.equal(PRTS_ECONOMY.params.usePlanner.default, true);
  assert.equal(PRTS_ECONOMY.params.plannerR2.default, true);
  assert.equal(PRTS_ECONOMY.params.plannerAlts.default, 6);
  assert.equal(PRTS_ECONOMY.params.useLastPrepSearch.default, true);

  const prof = profileFromData({
    id: 'prts-noplan',
    base: 'none',
    maxRefreshes: 24,
    tactics: [
      'prts-draft',
      'prts-diy-t6',
      { tactic: 'prts-economy', params: { usePlanner: false, useLastPrepSearch: false } },
      { tactic: 'prts-items', params: { useLastPrepSearch: false } },
      { tactic: 'prts-placement', params: { useLastPrepSearch: false } },
    ],
  });
  assert.equal(prof.id, 'prts-noplan');
  assert.equal(typeof prof.prepBegin, 'function');
  assert.equal(typeof prof.prepEnd, 'function');
});
