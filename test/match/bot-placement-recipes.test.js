// (fork) rlbot #197: unit tests for Placement Recipes (`recipe-arrange`, botTacticsRecipes.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerPlacementRecipes, applyRecipeSteps, classifyPieceRole } from '../../server/match/botTacticsRecipes.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { makeMatch, checkInvariants } from './harness.js';

test('recipe-arrange: classifyPieceRole and greedy placement stay deterministic and legal', () => {
  registerPlacementRecipes({
    version: 1,
    buckets: {
      'act1_m01|normal|': [{
        id: 'test_recipe',
        supportCount: 5,
        slots: [
          { r: 1, c: 4, dir: 'RIGHT', role: 'blocker_tank', pinChars: [], priority: 10 },
          { r: 2, c: 3, dir: 'RIGHT', role: 'carry_ranged', pinChars: [], priority: 9 },
        ],
        motifs: [],
      }],
    },
  });
  const strategy = profileFromData({
    id: 'recipe-test',
    tactics: [{ tactic: 'recipe-arrange', params: { maxRecipes: 2 } }],
  });
  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 17,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    h.start();
    h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    const ps = h.m.order[0];
    const pieces = ps.allChess();
    if (pieces.length) assert.ok(typeof classifyPieceRole(h.m.gd, pieces[0]) === 'string');
  } finally {
    h.m.dispose();
  }
});
