// (fork, 2026-12-12) A unit's swing (its attack bank, the client's ON_ABILITY_START) rings when its attack cast starts
// (['atkCast', id, windUp, targetId, kind?], server/sim/ai.js), not with the hit ('atk'), which plays only the impact
// (public/js/audio.js handleBattleEvents 'atkCast' / 'atk').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioManager } from '../../public/js/audio.js';

function fixture() {
  const a = new AudioManager({ win: null, random: () => 0.5, getManifest: () => ({ audio: { sfx: { units: {} } } }) });
  a.ctx = { state: 'running', currentTime: 0 };
  const calls = [];
  a.unit = (def, kind, id, sIdx, sOn, outfit, melee) => { calls.push({ def, kind, id, sIdx, sOn, melee: !!melee }); return true; };
  a.battle = () => true;
  a.setFieldUnits([
    { id: 1, spine: 'char_4231_clemnt', side: 'ally', kind: 'chess', skillIndex: 2 },
    { id: 7, spine: 'enemy_test', side: 'enemy' },
    { id: 8, spine: 'enemy_test', side: 'enemy' },
  ]);
  const swings = () => calls.filter((c) => c.kind === 'attack');
  const hits = () => calls.filter((c) => c.kind === 'hit');
  return { a, calls, swings, hits };
}

test('the swing rings at the cast; its hit on every target plays the impacts only', () => {
  const { a, swings, hits } = fixture();
  a.handleBattleEvents([['atkCast', 1, 0.4, 7]]);
  assert.equal(swings().length, 1, 'swing at the cast');
  a.handleBattleEvents([['atk', 1, 7, 'none'], ['atk', 1, 8, 'none'], ['dmg', 7, 10, 'phys'], ['dmg', 8, 10, 'phys']]);
  assert.equal(swings().length, 1, 'no second swing at the hit, for either target');
  assert.equal(hits().length, 2, 'each target its impact');
});

test('an attack without a cast still swings at its hit; a cut cast does not carry over', () => {
  const { a, swings } = fixture();
  a.handleBattleEvents([['atkCast', 1, 0.4, 7]]);
  a.handleBattleEvents([['atk', 1, 7, 'none']]);
  a.handleBattleEvents([['atk', 1, 7, 'none']]);
  assert.equal(swings().length, 2, 'a later hit of no cast swings itself');
  a.handleBattleEvents([['atkCast', 1, 0.4, 7], ['atkCancel', 1]]);
  a.handleBattleEvents([['atk', 1, 7, 'none']]);
  assert.equal(swings().length, 4, 'the cut cast swung; the next hit swings again');
});

test('a targetless cast has no swing', () => {
  const { a, swings } = fixture();
  a.handleBattleEvents([['atkCast', 1, 0.4, 0]]);
  assert.equal(swings().length, 0);
});

test('the swing and its impact take the mode at the cast; an enemy cast names melee or ranged', () => {
  const { a, calls, swings, hits } = fixture();
  a.handleBattleEvents([['skill', 1, 1], ['atkCast', 1, 0.4, 7], ['skill', 1, 0]]);
  a.handleBattleEvents([['atk', 1, 7, 'none'], ['dmg', 7, 10, 'phys']]);
  assert.deepEqual([swings()[0].sIdx, swings()[0].sOn], [2, true]);
  assert.deepEqual([hits()[0].sIdx, hits()[0].sOn], [2, true], 'the impact of the skill attack that swung');
  calls.length = 0;
  a.handleBattleEvents([['atkCast', 7, 0.5, 1, 'none']]);
  a.handleBattleEvents([['atkCast', 8, 0.5, 1, 'enemy']]);
  assert.deepEqual(swings().map((c) => c.melee), [true, false]);
  a.handleBattleEvents([['atk', 7, 1, 'none'], ['dmg', 1, 10, 'phys']]);
  assert.equal(swings().length, 2, 'the enemy hit adds no swing');
  assert.equal(hits()[0].melee, true, 'its impact from the melee set');
});
