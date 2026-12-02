// (fork) GitHub #242: 设置「进阶道具说明」. The advanced lines (public/js/ui/itemAdvancedText.js) state rules of the engine
// (server/match/builtinMeta.js); these tests run the engine, so a line cannot drift from the rule it describes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeMatch } from '../match/harness.js';
import { hasGeneratedData } from '../../server/sim/simdata.js';
import { ADVANCED_ITEM_NOTES, ADVANCED_TAG, advancedItemNotes } from '../../public/js/ui/itemAdvancedText.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../public/js/ui/gameLogic.js';

const REAL = { skip: !hasGeneratedData() };
const SC = 'chess_item_2_06_e_a', MM = 'chess_item_5_05_e_a';

test('the setting is off by default, only a real true turns it on, and the normal and golden items share a line', () => {
  assert.equal(DEFAULT_SETTINGS.advancedItemText, false);
  assert.equal(sanitizeSettings({}).advancedItemText, false);
  assert.equal(sanitizeSettings({ advancedItemText: 'yes' }).advancedItemText, false);
  assert.equal(sanitizeSettings({ advancedItemText: true }).advancedItemText, true);
  assert.deepEqual(advancedItemNotes(SC), advancedItemNotes('chess_item_2_06_e_b'));
  assert.equal(advancedItemNotes(SC).length, 2, 'its own line and the shared deck line');
  assert.deepEqual(advancedItemNotes('chess_item_1_05_e_a'), [], 'an item without a line shows nothing extra');
  assert.deepEqual(advancedItemNotes(undefined), []);
});

test('every advanced line is in every language pack', () => {
  for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
    const pack = JSON.parse(readFileSync(new URL(`../../public/i18n/${lang}.json`, import.meta.url), 'utf8'));
    for (const key of [...new Set(Object.values(ADVANCED_ITEM_NOTES).flat()), ADVANCED_TAG, '进阶道具说明']) assert.ok(pack[key], `${lang}: ${key}`);
  }
});

/** Equip `itemId` on a fresh tier-6 operator at shop `level`; the tiers of the operators it gave (hand + offers). */
function granted(itemId, level, seed) {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', humans: 1, seed, fake: true }).start();
  h.toPrep(1);
  const ps = h.ps('p_0');
  ps.shop.level = level;
  const bearer = ps.acquireChess('chess_char_6_11_a', { source: 'test' });
  const item = ps.acquireItem(itemId, { source: 'test' });
  const before = new Set([...ps.board.values(), ...ps.hand, ...ps.temp].filter(Boolean).map((p) => p.uid));
  assert.deepEqual(h.m.handle('p_0', { t: 'g.equip', itemUid: item.uid, targetUid: bearer.uid }), { ok: true });
  assert.equal(ps.find(item.uid), null, 'the item is used up');
  const gd = ps.gd || h.m.gd;
  return [...ps.board.values(), ...ps.hand, ...ps.temp].filter((p) => p && p.kind === 'chess' && !before.has(p.uid)).map((p) => gd.tierOf(p.id));
}

test('Simple Communicator: never an operator above the Dispatch Center Level', REAL, () => {
  for (let seed = 1; seed <= 12; seed++) for (const t of granted(SC, 3, seed)) assert.ok(t <= 3, `seed ${seed}: tier ${t}`);
});

test('Mimic Matter: not limited by the Dispatch Center Level (an operator above it is possible)', REAL, () => {
  const tiers = [];
  for (let seed = 1; seed <= 30; seed++) tiers.push(...granted(MM, 1, seed));
  assert.ok(tiers.length > 0, 'it grants something');
  assert.ok(tiers.some((t) => t > 1), `tiers granted at level 1: ${[...new Set(tiers)].sort()}`);
});

test('Transmitter: offers Operators of the bearer\'s Tier whatever the Dispatch Center Level', REAL, () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', humans: 1, seed: 3, fake: true }).start();
  h.toPrep(1);
  const ps = h.ps('p_0');
  ps.shop.level = 1;
  const bearer = ps.acquireChess('chess_char_6_11_a', { source: 'test' });
  const item = ps.acquireItem('chess_item_5_04_e_a', { source: 'test' });
  assert.deepEqual(h.m.handle('p_0', { t: 'g.equip', itemUid: item.uid, targetUid: bearer.uid }), { ok: true });
  const gd = ps.gd || h.m.gd;
  const tiers = ps.offers.flatMap((o) => o.slots.map((s) => gd.tierOf(s.id)));
  assert.equal(tiers.length, 2, 'two Operators are offered');
  assert.ok(tiers.every((t) => t === 6), `tiers offered at level 1: ${tiers}`);
});

test('the shared deck line: a sold-out deck gives Simple Communicator nothing, but Mimic Matter still draws (it ignores the copies left)', REAL, () => {
  const run = (itemId) => {
    const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', humans: 1, seed: 5, fake: true }).start();
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.shop.level = 6;
    for (const e of h.m.pool.entries.values()) e.left = 0;
    const bearer = ps.acquireChess('chess_char_6_11_a', { source: 'test', fromPool: false });
    const item = ps.acquireItem(itemId, { source: 'test' });
    const owned = () => [...ps.board.values(), ...ps.hand, ...ps.temp].filter((p) => p && p.kind === 'chess').length;
    const n0 = owned();
    assert.deepEqual(h.m.handle('p_0', { t: 'g.equip', itemUid: item.uid, targetUid: bearer.uid }), { ok: true });
    return owned() - n0;
  };
  assert.equal(run(SC), 0, 'weighted by the copies left: nothing when none are left');
  assert.equal(run(MM), 1, 'Mimic Matter: equally likely, even at 0 copies');
});
