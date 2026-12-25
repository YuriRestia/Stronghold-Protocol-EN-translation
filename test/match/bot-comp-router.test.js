// (fork) rlbot #197: unit tests for Classical Goal-Conditioned Comp Router (`comp-router`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerCompGoals } from '../../server/match/botCompRouter.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { makeMatch, checkInvariants } from './harness.js';

test('comp-router: adaptive and pin modes run deterministically without errors', () => {
  registerCompGoals({
    version: 1,
    goals: [{
      id: 'yan_9', coreBond: 'yanShip', supportBonds: ['arcaneShip'],
      engineOps: ['chess_char_5_12_a'], preferredBands: [],
      commitThreshold: { minRound: 2, maxRound: 6, minScore: 4 },
      pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
    }],
  });
  for (const params of [{ mode: 'adaptive' }, { mode: 'pin', goalId: 'yan_9' }]) {
    const strategy = profileFromData({
      id: `comp-${params.mode}-test`,
      tactics: [{ tactic: 'comp-router', params }],
    });
    const h = makeMatch({
      mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 55,
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
    });
    try {
      h.start();
      h.runToEnd();
      checkInvariants(h.m);
      assert.deepEqual(h.logs.error, []);
    } finally {
      h.m.dispose();
    }
  }
});
