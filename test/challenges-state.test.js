import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { defaultState, normalizeState, ensure, reroll, easier, harder, more, less, toggleFreeze, setEnabled, reset, MAX_LEVEL, STATE_VERSION, MIN_SLOTS, MAX_SLOTS } from '../public/js/challenges/state.js';
import { SLOTS } from '../public/js/challenges/generate.js';

const prior = JSON.parse(fs.readFileSync(new URL('../public/js/challenges/prior.json', import.meta.url), 'utf8'));
const first = () => ensure(defaultState(42), [], prior);
const parts = (s) => s.open.map((c) => c.parts.join('+'));

test('a new state has no panel until ensure, which fills every slot and is stable', () => {
  const d = defaultState(42);
  assert.deepEqual(d.open, new Array(SLOTS).fill(null));
  const s = ensure(d, [], prior);
  assert.ok(s.open.every((c) => c && c.parts.length && c.points >= 1 && c.frozen === false));
  assert.deepEqual(ensure(s, [], prior), s, 'ensure keeps a full panel');
  assert.deepEqual(parts(ensure(defaultState(42), [], prior)), parts(s), 'the same seed gives the same panel after a reload');
  assert.equal(ensure(setEnabled(d, false), [], prior).open[0], null, 'switched off: nothing is generated');
});

test('reroll draws fresh cards, keeps frozen ones, and Easier / Harder move the level (bounded)', () => {
  let s = first();
  const was = parts(s);
  s = toggleFreeze(s, 1);
  const r = reroll(s, [], prior);
  assert.notDeepEqual(parts(r), was); assert.equal(parts(r)[1], was[1]); assert.equal(r.open[1].frozen, true);
  assert.equal(easier(r, [], prior).level, -1); assert.equal(harder(r, [], prior).level, 1);
  let h = r; for (let i = 0; i < 20; i++) h = harder(h, [], prior);
  assert.equal(h.level, MAX_LEVEL); assert.equal(parts(h)[1], was[1], 'still frozen');
  assert.equal(toggleFreeze(r, 1).open[1].frozen, false);
  assert.equal(toggleFreeze(r, 9), r);
});

test('every regeneration differs, and the same sequence of presses gives the same panels (replayable)', () => {
  const run = () => { let s = first(); const out = [parts(s).join('|')]; for (const f of [reroll, harder, reroll, easier]) { s = f(s, [], prior); out.push(parts(s).join('|')); } return out; };
  const a = run(); assert.deepEqual(a, run());
  assert.equal(new Set(a).size, a.length);
});

test('normalizeState: survives garbage, drops unknown instances, bounds everything', () => {
  assert.deepEqual(normalizeState(null), defaultState());
  assert.deepEqual(normalizeState({ v: 99 }), defaultState());
  const s = first();
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(s))), s, 'a round trip through JSON is the same state');
  const bad = JSON.parse(JSON.stringify(s)); bad.open[0].parts.push('nonsense'); bad.level = 99; bad.done = [{ at: 1, pts: 5, parts: ['win'] }, 'x', { at: 'no' }]; bad.extra = 1;
  const n = normalizeState(bad);
  assert.equal(n.open[0], null); assert.equal(n.level, MAX_LEVEL); assert.equal(n.done.length, 1); assert.equal('extra' in n, false); assert.equal(n.v, STATE_VERSION);
  assert.equal(ensure(n, [], prior).open[0] !== null, true, 'the dropped card is generated again');
});

test('reset clears everything and takes a new seed', () => {
  const s = ensure(reset(7), [], prior);
  assert.equal(s.level, 0); assert.equal(s.done.length, 0); assert.notDeepEqual(parts(s), parts(first()));
});

import { complete } from '../public/js/challenges/state.js';
import { BY_ID } from '../public/js/challenges/catalog.js';

const stateWith = (cards) => ({ ...defaultState(5), open: cards.map((parts, i) => ({ id: `c${i}`, parts, rating: 1, points: 10 * (i + 1), frozen: i === 1 })) });
const won = { win: true, difficulty: 4, humans: 1, bots: 0, solo: true, cheats: false, risk: 8, seeded: false, tags: {}, rounds: 15, hiddenCleared: false, durationMin: 40, nobodyOut: true, lpLost: 0, perfectRounds: 5, stats: { kills: 320, gold: 250, leaks: 3 }, layers: { yanShip: 320 }, active: ['yanShip'], golden: 0, custom: 0 };

test('complete: a card whose parts all hold is spent, paid, listed, replaced by an unfrozen card; the others stay as they are', () => {
  const s = stateWith([['win', 'difficulty>=4'], ['win', 'humans>=4'], ['win', 'noLpLost']]); // 0 and 2 hold; 1 (frozen) does not
  const r = complete(s, won, [], prior, 1000);
  assert.deepEqual(r.completed.map((c) => c.index), [0, 2]);
  assert.equal(r.points, 10 + 30);
  assert.deepEqual(r.state.open[1], s.open[1], 'the card that did not hold is untouched, its freeze too');
  for (const i of [0, 2]) { assert.notEqual(r.state.open[i].id, s.open[i].id); assert.equal(r.state.open[i].frozen, false); assert.ok(r.state.open[i].parts.every((id) => BY_ID.has(id))); }
  assert.deepEqual(r.state.done.map((d) => [d.at, d.pts]), [[1000, 10], [1000, 30]]);
  assert.equal(new Set(r.state.open.flatMap((c) => c.parts.slice(1).map((id) => BY_ID.get(id).key))).size, r.state.open.flatMap((c) => c.parts.slice(1)).length, 'no key repeated');
});

test('complete: nothing holds, an unknown part, or switched off = no change; a lost match completes nothing', () => {
  const s = stateWith([['win', 'humans>=4'], ['win', 'humans>=3'], ['win', 'humans>=2']]);
  assert.equal(complete(s, won, [], prior).state, s);
  assert.equal(complete(s, { ...won, win: false }, [], prior).completed.length, 0);
  assert.equal(complete({ ...s, enabled: false }, won, [], prior).state.enabled, false);
  assert.equal(complete(s, null, [], prior).completed.length, 0);
  const unknown = complete(stateWith([['win', 'noLpLost'], ['win'], ['win']]), { ...won, lpLost: null }, [], prior);
  assert.deepEqual(unknown.completed.map((c) => c.index), [1, 2], 'an unknown condition is neither completed nor failed');
});

test('cards and history saved by 0.3.4-4 hold instances this catalog no longer has: they drop, nothing throws', () => {
  const old = { ...stateWith([['win', 'dmgDealt>=1000000'], ['win', 'risk>=6'], ['win', 'difficulty>=3']]), v: 1 };
  const loaded = normalizeState(JSON.parse(JSON.stringify(old)));
  assert.equal(loaded.open[0], null); assert.equal(loaded.open[1], null); assert.ok(loaded.open[2], 'a card of known parts stays');
  // a card that slipped through unresolved is neither completed nor a crash
  assert.equal(complete(old, won, [], prior).completed.map((c) => c.index).join(), '2');
  const filled = ensure(loaded, [{ ...won, active: ['yanShip'], layers: { yanShip: 400 } }], prior);
  assert.ok(filled.open.every((c) => c && c.parts.every((id) => BY_ID.has(id) || id.includes(':'))));
  assert.equal(normalizeState({ ...old, done: [{ at: 1, pts: 10, parts: ['win', 'risk>=6'] }] }).done.length, 1, 'history of finished cards is kept as it was');
});

test('part 2: finishing a tutorial card moves the tutorial to its next rung; the memory survives a save', async () => {
  const { tutorialRungs } = await import('../public/js/challenges/catalog.js');
  const s = stateWith([['win', 'merges>=2'], ['win', 'humans>=4'], ['win', 'humans>=3']]);
  const r = complete(s, { ...won, stats: { merges: 5 } }, [], prior, 5);
  assert.deepEqual(r.state.tut, { fuse: 1 });
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(r.state))).tut, { fuse: 1 });
  const again = complete(stateWith([['win', 'merges>=6'], ['win', 'humans>=4'], ['win', 'humans>=3']]), { ...won, stats: { merges: 9 } }, [], prior, 6);
  assert.deepEqual(again.state.tut, { fuse: tutorialRungs('fuse').length });
  assert.deepEqual(normalizeState({ ...defaultState(), tut: { fuse: 99, nonsense: 3 } }).tut, { fuse: 9 }, 'bounded, known names only');
});

test('more / less grow and shrink challenges (1..15), skip frozen cards, and refuse when all are frozen', () => {
  let s = first();
  assert.equal(s.open.length, SLOTS);

  const grown = more(s, [], prior);
  assert.equal(grown.open.length, 4);
  assert.deepEqual(grown.open.slice(0, 3), s.open);
  assert.equal(grown.open[3].frozen, false);

  // Reroll preserves custom count
  const rerolled = reroll(grown, [], prior);
  assert.equal(rerolled.open.length, 4);
  assert.equal(normalizeState(JSON.parse(JSON.stringify(rerolled))).open.length, 4);

  // Clamp at MAX_SLOTS (15)
  let maxState = s;
  for (let i = 0; i < 20; i++) maxState = more(maxState, [], prior);
  assert.equal(maxState.open.length, MAX_SLOTS);

  // Less removes bottommost unfrozen, skipping frozen bottom card
  let skip = toggleFreeze(grown, 3);
  const resSkip = less(skip);
  assert.equal(resSkip.removed, true);
  assert.equal(resSkip.state.open.length, 3);
  assert.equal(resSkip.state.open[2].id, skip.open[3].id);

  // All frozen -> refuses without mutating
  let allFrozen = s;
  for (let i = 0; i < allFrozen.open.length; i++) allFrozen = toggleFreeze(allFrozen, i);
  const resFrozen = less(allFrozen);
  assert.equal(resFrozen.removed, false);
  assert.equal(resFrozen.reason, 'all_frozen');
  assert.equal(resFrozen.state, allFrozen);

  // Shrink down to MIN_SLOTS (1)
  let minState = s;
  while (minState.open.length > MIN_SLOTS) minState = less(minState).state;
  assert.equal(minState.open.length, MIN_SLOTS);
  const resMin = less(minState);
  assert.equal(resMin.removed, false);
  assert.equal(resMin.reason, 'min');
});
