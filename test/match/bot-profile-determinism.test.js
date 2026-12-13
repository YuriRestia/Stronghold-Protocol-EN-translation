// (fork) rlbot #197 I10: a bot profile plays the same moves for the same seed (browser bots must be deterministic).
// Covers evobot and, once I7 registers it, `rlbot`. Time against the budget is tools/bot-prep-budget.mjs (not CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_STRATEGIES } from '../../server/match/botStrategies.js';
import { makeMatch, checkInvariants } from './harness.js';

function playOut(botStrategy, seed) {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy, seed,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  try {
    h.start();
    const ended = h.runToEnd();
    const ps = h.m.order[0];
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    return JSON.stringify({ ended, round: h.m.round, lp: ps.lp, funds: ps.funds, level: ps.shop.level,
      units: ps.allChess().map((p) => `${p.id}@${p.area}:${p.key ?? ''}`).sort(), stats: ps.stats });
  } finally { h.m.dispose(); }
}

for (const id of ['evobot', 'rlbot'].filter((x) => Object.hasOwn(BOT_STRATEGIES, x))) {
  test(`${id}: the same seed plays the same match, a different seed a different one`, () => {
    const a = playOut(id, 11);
    assert.equal(playOut(id, 11), a, 'same seed, same moves');
    assert.notEqual(playOut(id, 12), a, 'another seed should not replay the first');
  });
}
