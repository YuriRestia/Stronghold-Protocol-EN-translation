// (fork) rlbot #197: CI test ensuring legacy makes 0 decisions on any layer controlled by our trained models.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enableDecisionMetrics, getDecisionMetrics } from '../../server/match/botTactics.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { dpProfileTactics } from '../../server/match/botTacticsDp.js';
import { initMlp } from '../../server/match/ml/mlp.js';
import { SURROGATE_FEATURE_NAMES } from '../../server/match/ml/surrogateFeatures.js';
import { createDpBundle } from '../../tools/ml/dp-init.mjs';
import { makeMatch, checkInvariants } from './harness.js';

function makeBiasedDpBundle(biasFn) {
  const bundle = createDpBundle({ size: 'small', seed: 101 });
  for (const [phase, head] of Object.entries(bundle.heads)) {
    const out = head.layers[head.layers.length - 1];
    out.w.fill(0);
    out.b.fill(0);
    biasFn(phase, out);
  }
  return bundle;
}

const CONTROLLED_POINTS = [
  'pickBand', 'pickCard', 'takeOffers', 'sellJunk', 'buyLoopSteps',
  'levelUp', 'planSpendSteps', 'spendDown', 'maybeFreeze', 'equipItems', 'arrangeSteps',
];

test('rlbot-1: legacy makes 0 decisions and 0 actions on all model-controlled layers', () => {
  const surrogate = initMlp({
    kind: 'battle-surrogate', modelId: 'surrogate-test', size: 'small',
    hiddenSizes: [16, 8], inputDim: SURROGATE_FEATURE_NAMES.length, outputDim: 3, seed: 7,
  });
  const dp = createDpBundle({ size: 'small', seed: 7 });
  const strategy = profileFromData({
    id: 'rlbot-1-test',
    models: { surrogate, dp },
    tactics: [
      { tactic: 'diy-picks', params: { preset: 'classic' } },
      { tactic: 'field-picks', params: { fromRound: 6, max: 2 } },
      ...dpProfileTactics(),
      { tactic: 'surrogate-arrange', params: { generateN: 8, topM: 2 } },
    ],
  });

  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 42,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    enableDecisionMetrics(h.m);
    h.start();
    h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    const met = getDecisionMetrics(h.m);
    assert.ok(met, 'decision metrics must be recorded');
    for (const pt of CONTROLLED_POINTS) {
      assert.equal(met.byPoint[pt]?.legacy || 0, 0, `${pt}: legacy decision count must be 0`);
      assert.equal(met.actionsByPoint[pt]?.legacy || 0, 0, `${pt}: legacy action count must be 0`);
    }
    assert.equal(met.actionsByPoint.preamble?.legacy || 0, 0, 'preamble must not run legacy actions under DP');
  } finally {
    h.m.dispose();
  }
});

test('dp invalid-action guard: 3 consecutive invalid actions -> pass without infinite spin or legacy fallback', () => {
  // Force every multi-class head to pick an out-of-bounds/invalid action (last logit high, action 0 pass low)
  const dp = makeBiasedDpBundle((phase, out) => {
    if (out.b.length > 1) {
      out.b[0] = -10;
      out.b[out.b.length - 1] = 100; // destroy/refresh/max-slot (often invalid)
      if (phase === 'sell') out.b[out.b.length - 1] = 100; // hand slot 9 (empty)
    }
  });
  const strategy = profileFromData({
    id: 'dp-invalid-guard-test',
    models: { dp },
    tactics: [
      ...dpProfileTactics(),
      { tactic: 'surrogate-arrange', params: { generateN: 4, topM: 1 } },
    ],
  });
  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 99,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    enableDecisionMetrics(h.m);
    h.start();
    h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    const met = getDecisionMetrics(h.m);
    for (const pt of CONTROLLED_POINTS) {
      assert.equal(met.byPoint[pt]?.legacy || 0, 0, `${pt}: legacy must stay 0 even on invalid actions`);
    }
  } finally {
    h.m.dispose();
  }
});

test('dp pass semantics: explicit pass (action 0) completes without legacy overriding', () => {
  const dp = makeBiasedDpBundle((_phase, out) => {
    if (out.b.length > 1) {
      out.b.fill(-10);
      out.b[0] = 50; // strictly choose PASS (action 0)
    }
  });
  const strategy = profileFromData({
    id: 'dp-strict-pass-test',
    models: { dp },
    tactics: [
      ...dpProfileTactics(),
      { tactic: 'surrogate-arrange', params: { generateN: 4, topM: 1 } },
    ],
  });
  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 77,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    enableDecisionMetrics(h.m);
    h.start();
    h.runToEnd();
    checkInvariants(h.m);
    const ps = h.m.order[0];
    // Because every buy/level/sell/freeze/equip head strictly chose pass, bot must have made 0 buys and 0 refreshes
    assert.equal(ps.stats.buys, 0, 'strict pass must not let legacy buy');
    assert.equal(ps.stats.refreshes, 0, 'strict pass must not let legacy refresh');
    const met = getDecisionMetrics(h.m);
    for (const pt of CONTROLLED_POINTS) {
      assert.equal(met.byPoint[pt]?.legacy || 0, 0, `${pt}: legacy must not run after explicit pass`);
    }
  } finally {
    h.m.dispose();
  }
});
