// GitHub #143: a room this player creates starts with the lobby rules they last set (this browser's `sp.pref.lobby.rules`),
// and the rules dialog can clear them all. The user, 2026-12-11: every rule is remembered, cheats included, but only
// what the room's owner sets; a guest remembers nothing, and their rules never reach somebody else's room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, RULES, rulesInForce } from '../../shared/rules.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { RULES_PREF, GUEST_ROOM_PREF, rememberedRules, rememberRules, rulesToRestore, restoreAction, CLEARED_RULES } = await import('../../public/js/ui/lobbyRules.js');
const KEY = `sp.pref.${RULES_PREF}`;
const NONE = { apply: null, own: false };

test('the remembered rules are checked: unknown keys and bad values from an older version are dropped', () => {
  mem.clear();
  assert.equal(rememberedRules(), null);
  mem.set(KEY, JSON.stringify({ extraFunds: true, ccLastLine: 1, notARule: 5, doubleLp: 'yes' }));
  const r = rememberedRules();
  assert.equal(r.extraFunds, true);
  assert.equal(r.ccLastLine, 1);
  assert.equal(r.doubleLp, DEFAULT_RULES.doubleLp);
  assert.equal('notARule' in r, false);
  assert.deepEqual(rulesToRestore(r), { extraFunds: true, ccLastLine: 1 }, 'only what differs from the original game');
  assert.deepEqual(rulesToRestore(null), {});
});

test('everything the owner sets comes back in their next room: every cheat and one rule of each other category', () => {
  mem.clear();
  const cheats = Object.fromEntries(RULES.filter((r) => r.category === 'cheat')
    .map((r) => [r.key, r.type === 'bool' ? true : r.type === 'modules' ? [r.options[0]] : r.options[1]]));
  const set = { ...cheats, lateranoMod: 'B', stage: 'act1autochess_m01', ccBoss: 2 };
  rememberRules({ ...DEFAULT_RULES, ...set });
  assert.deepEqual(rulesInForce(rememberedRules()).sort(), Object.keys(set).sort());
  assert.deepEqual(restoreAction({ code: 'AAAA', rules: { ...DEFAULT_RULES } }, true, rememberedRules(), new Set(), new Set()), { apply: set, own: true });
  rememberRules(CLEARED_RULES);
  assert.deepEqual(rulesToRestore(rememberedRules()), {}, '"clear all" is remembered too');
});

test('a guest\'s room is never theirs, not even once they host it (its owner left): nothing applied, nothing of it remembered', () => {
  const remembered = { ...DEFAULT_RULES, extraFunds: true };
  const seen = new Set();
  const guests = new Set();
  const room = { code: 'GGGG', rules: { ...DEFAULT_RULES } };
  assert.deepEqual(restoreAction(room, false, remembered, seen, guests), NONE, 'a guest');
  assert.deepEqual(restoreAction(room, true, remembered, seen, guests), NONE, 'now the host');
  assert.deepEqual(restoreAction({ ...room, rules: { ...DEFAULT_RULES, ccBoss: 1 } }, true, remembered, seen, guests), NONE, 'a later render');
  // the next room they create is their own again
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, true, remembered, seen, guests), { apply: { extraFunds: true }, own: true });
  // ... and stays so, also after another player hosted it for a while
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, false, remembered, seen, guests), NONE);
  assert.deepEqual(restoreAction({ ...room, code: 'HHHH' }, true, remembered, seen, guests), { apply: null, own: true });
});

test('a guest\'s room is still known after the page is reloaded', () => {
  mem.clear();
  const room = { code: 'RRRR', rules: { ...DEFAULT_RULES } };
  assert.deepEqual(restoreAction(room, false, null), NONE);
  assert.equal(JSON.parse(mem.get(`sp.pref.${GUEST_ROOM_PREF}`)), 'RRRR', 'stored');
  mem.set(`sp.pref.${GUEST_ROOM_PREF}`, JSON.stringify('SSSS'));   // as a page that was a guest in SSSS before its reload
  assert.deepEqual(restoreAction({ ...room, code: 'SSSS' }, true, { ...DEFAULT_RULES, extraFunds: true }), NONE);
});

test('a created plain room gets them once; a searching room, a guest, a room with rules of its own don\'t', () => {
  const remembered = { ...DEFAULT_RULES, extraFunds: true };
  const seen = new Set();
  const guests = new Set();
  const act = (room, isHost = true, what = remembered) => restoreAction({ rules: { ...DEFAULT_RULES }, ...room }, isHost, what, seen, guests);
  assert.deepEqual(act({ code: 'AAAA' }), { apply: { extraFunds: true }, own: true });
  assert.deepEqual(act({ code: 'AAAA', rules: { ...DEFAULT_RULES, extraFunds: true } }), { apply: null, own: true }, 'once per room');
  assert.deepEqual(act({ code: 'BBBB' }, false), NONE, 'a guest never applies');
  assert.equal(act({ code: 'CCCC', searching: true }).apply, null, 'searching plays the original game');
  assert.equal(act({ code: 'VVVV', vanillaLock: true }).apply, null, 'so does a vanilla room');
  assert.deepEqual(act({ code: 'DDDD', rules: { ...DEFAULT_RULES, doubleLp: true } }), { apply: null, own: true }, 'a room that already has rules keeps them');
  assert.deepEqual(act({ code: 'EEEE' }, true, null), { apply: null, own: true }, 'nothing remembered: nothing to apply');
});

test('"clear all" sets every rule back to the original game', () => {
  assert.deepEqual({ ...CLEARED_RULES }, { ...DEFAULT_RULES });
});
