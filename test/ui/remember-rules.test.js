// GitHub #143: a host's new room starts with the last used lobby rules (this browser's `sp.pref.lobby.rules`), and the
// rules dialog can clear them all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, RULES, rulesInForce } from '../../shared/rules.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { RULES_PREF, rememberedRules, rememberRules, rulesToRestore, restoreAction, CLEARED_RULES } = await import('../../public/js/ui/lobbyRules.js');
const KEY = `sp.pref.${RULES_PREF}`;

test('the remembered rules are checked: unknown keys and bad values from an older version are dropped', () => {
  mem.clear();
  assert.equal(rememberedRules(), null);
  mem.set(KEY, JSON.stringify({ blaze: true, ccLastLine: 1, notARule: 5, autoAward: 'yes' }));
  const r = rememberedRules();
  assert.equal(r.blaze, true);
  assert.equal(r.ccLastLine, 1);
  assert.equal(r.autoAward, DEFAULT_RULES.autoAward);
  assert.equal('notARule' in r, false);
  assert.deepEqual(rulesToRestore(r), { blaze: true, ccLastLine: 1 }, 'only what differs from the original game');
  assert.deepEqual(rulesToRestore(null), {});
});

/** Every cheat on (each rule of category 'cheat' at a value other than the original game's). */
const ALL_CHEATS = Object.fromEntries(RULES.filter((r) => r.category === 'cheat')
  .map((r) => [r.key, r.type === 'bool' ? true : r.type === 'modules' ? [r.options[0]] : r.options[1]]));
/** One rule of each category that is remembered: neutral, seeded, risk. */
const KEPT = { lateranoMod: 'B', stage: 'act1autochess_m01', ccBoss: 2 };

test('cheats are not restored: one stored in a browser from before is ignored on read, the other rules come back', () => {
  mem.clear();
  assert.deepEqual(rulesInForce({ ...DEFAULT_RULES, ...ALL_CHEATS }), Object.keys(ALL_CHEATS), 'the test turns every cheat on');
  mem.set(KEY, JSON.stringify({ ...DEFAULT_RULES, ...KEPT, ...ALL_CHEATS }));
  assert.deepEqual(rulesInForce(rememberedRules()).sort(), Object.keys(KEPT).sort());
  const room = { code: 'AAAA', rules: { ...DEFAULT_RULES } };
  assert.deepEqual(restoreAction(room, true, rememberedRules(), new Set(), new Set()), { apply: KEPT, save: false });
  // handed cheats directly, or with nothing but cheats remembered: nothing to apply
  assert.deepEqual(rulesToRestore({ ...DEFAULT_RULES, ...ALL_CHEATS }), {});
  assert.deepEqual(restoreAction(room, true, { ...DEFAULT_RULES, ...ALL_CHEATS }, new Set(), new Set()), { apply: null, save: true });
});

test('cheats are not saved, and a cheat that is on does not write again on every render', () => {
  mem.clear();
  const rules = { ...DEFAULT_RULES, ...KEPT, ...ALL_CHEATS };
  assert.equal(rememberRules(rules), true, 'the first time: written');
  assert.deepEqual(rulesInForce(JSON.parse(mem.get(KEY))).sort(), Object.keys(KEPT).sort(), 'without the cheats');
  assert.equal(rememberRules(rules), false, 'the same rules, cheats still on: not written');
  assert.equal(rememberRules({ ...DEFAULT_RULES, ...KEPT }), false, 'a cheat turned off: nothing to write either');
  assert.equal(rememberRules({ ...rules, ccBoss: 3 }), true, 'another rule changed: written');
  assert.equal(rememberedRules().ccBoss, 3);
  assert.deepEqual(rules, { ...DEFAULT_RULES, ...KEPT, ...ALL_CHEATS }, 'the room\'s own rules are untouched');
});

test('a room first seen as a guest, then hosted (its host left): the remembered rules are not applied and its rules not saved', () => {
  const remembered = { ...DEFAULT_RULES, blaze: true };
  const seen = new Set();
  const guests = new Set();
  const room = { code: 'GGGG', rules: { ...DEFAULT_RULES } };
  const nothing = { apply: null, save: false };
  assert.deepEqual(restoreAction(room, false, remembered, seen, guests), nothing, 'a guest');
  assert.deepEqual(restoreAction(room, true, remembered, seen, guests), nothing, 'now the host: nothing applied');
  assert.deepEqual(restoreAction({ ...room, rules: { ...DEFAULT_RULES, ccBoss: 1 } }, true, remembered, seen, guests), nothing, 'and no change of it saved');
  // the next room is this player's own again
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, true, remembered, seen, guests), { apply: { blaze: true }, save: false });
  // a room hosted from the start stays one, also after another player hosted it for a while
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, false, remembered, seen, guests), nothing);
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, true, remembered, seen, guests), { apply: null, save: true });
});

test('a host\'s new plain room gets them once; a searching room, a guest, a room with rules of its own don\'t', () => {
  const remembered = { ...DEFAULT_RULES, blaze: true };
  const seen = new Set();
  const room = { code: 'AAAA', rules: { ...DEFAULT_RULES } };
  assert.deepEqual(restoreAction(room, true, remembered, seen), { apply: { blaze: true }, save: false }, 'applied, and the default state is not saved over them');
  assert.deepEqual(restoreAction({ ...room, rules: { ...DEFAULT_RULES, blaze: true } }, true, remembered, seen), { apply: null, save: true }, 'once per room; from then on each change is saved');
  assert.deepEqual(restoreAction({ code: 'BBBB', rules: { ...DEFAULT_RULES } }, false, remembered, seen), { apply: null, save: false }, 'a guest never applies');
  assert.deepEqual(restoreAction({ code: 'CCCC', rules: { ...DEFAULT_RULES }, searching: true }, true, remembered, seen).apply, null, 'searching plays the original game');
  assert.deepEqual(restoreAction({ code: 'DDDD', rules: { ...DEFAULT_RULES, doubleLp: true } }, true, remembered, seen), { apply: null, save: true }, 'a room that already has rules keeps them');
  assert.deepEqual(restoreAction({ code: 'EEEE', rules: { ...DEFAULT_RULES } }, true, null, seen), { apply: null, save: true }, 'nothing remembered: nothing to apply');
});

test('"clear all" sets every rule back to the original game', () => {
  assert.deepEqual({ ...CLEARED_RULES }, { ...DEFAULT_RULES });
});
