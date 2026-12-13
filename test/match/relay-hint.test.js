// test/match/relay-hint.test.js — (fork, 2026-12-13) b.next: at the start of the battle-end pause the server names the
// models of the 联防 relay it leads into (unitePhase.js _relayHint), so the pages ready them during the pause instead of
// in the relay's first frames. Run: node --test test/match/relay-hint.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATA, makeMatch } from './harness.js';
import { RELAY_HINT_MAX } from '../../server/match/match/unitePhase.js';

const human = (seat) => ({ seat, playerId: `p_${seat}`, name: `P${seat}`, isBot: false, connected: true });
const enemyKey = Object.keys(DATA.enemies).find((k) => DATA.enemies[k].stats?.maxHp > 0 && !DATA.enemies[k].tokenOnly);
const perfect = () => ({ killed: 0, total: 0, leaked: [], perfect: true, layerGains: {}, coins: 0, damageDealt: 0, unitsEnd: [], unitStats: [] });
const leaky = (pid) => ({ ...perfect(), perfect: false, leaked: [{ enemyKey, counted: true, sourcePlayerId: pid }] });

/** A 4-seat co-op match at round 1's combat, its battles' results set: `leakers` leaked one enemy each. */
function atCombatEnd(leakers, o = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seats: [0, 1, 2, 3].map(human), seed: 5, fake: true, clientCombat: true, hostId: 'p_0', ...o });
  h.autoHumans().start();
  h.runToPhase('COMBAT', 1);
  const m = h.m;
  m.lastResults = new Map([...m.players.keys()].map((pid) => [pid, leakers.includes(pid) ? leaky(pid) : perfect()]));
  return h;
}

/** The b.next frames the match broadcast to the room (every member gets a broadcast). */
const hints = (h) => h.bc.filter((msg) => msg.t === 'b.next');

test('a relay ahead: one b.next to the room with the helpers\' piece models and the leaked enemies', () => {
  const h = atCombatEnd(['p_2']);
  const m = h.m;
  const helperModels = new Set();
  for (const pid of ['p_0', 'p_1', 'p_3']) for (const u of m._prepBoardUnits(m.players.get(pid))) if (u.kind === 'op' || u.kind === 'token') helperModels.add(u.spine);
  m._relayHint();
  const frames = hints(h);
  assert.equal(frames.length, 1, 'one hint');
  const keys = frames[0].models.map(([k]) => k);
  assert.equal(frames[0].kind, 'unite');
  assert.ok(keys.includes(enemyKey), 'the leaked enemy is named');
  for (const k of keys) assert.ok(k === enemyKey || helperModels.has(k), `${k} is a helper's piece or the enemy`);
  if (helperModels.size) assert.ok(keys.some((k) => helperModels.has(k)), 'a helper\'s piece is named');
  assert.ok(keys.length <= RELAY_HINT_MAX, 'capped');
  for (const [, n] of frames[0].models) assert.ok(n >= 1 && n <= 2, 'a count of 1 or 2 (the warm-up keeps 2 spares at most)');
  m.dispose();
});

test('no relay ahead (nobody leaked, or nobody perfect): no b.next', () => {
  for (const leakers of [[], ['p_0', 'p_1', 'p_2', 'p_3']]) {
    const h = atCombatEnd(leakers);
    h.m._relayHint();
    assert.equal(hints(h).length, 0, `${leakers.length} leakers: none`);
    h.m.dispose();
  }
});

test('the server-run combat mode sends none (its pages build no warm-up from it)', () => {
  const h = atCombatEnd(['p_2'], { clientCombat: false });
  h.m._relayHint();
  assert.equal(hints(h).length, 0);
  h.m.dispose();
});

test('the battles\' end sends it at the start of the pause, before the relay opens', () => {
  const h = atCombatEnd(['p_2']);
  const m = h.m;
  m._finishCombat((f) => ({ perPlayer: Object.fromEntries(f.players.map((pid) => [pid, pid === 'p_2' ? leaky(pid) : perfect()])) }));
  assert.equal(m.phase, 'COMBAT', 'still the pause');
  assert.equal(hints(h).length, 1, 'named at the pause\'s start');
  m.dispose();
});
