// (fork) Texture-sheet frames against the extraction's 6-significant-digit rounding (public/js/render/vfx/geom.js
// sheetRect / SHEET_EPS): a frame value the client authored as a whole tile — float ⅓ = 0.33333334, stored 0.333333 —
// is that tile, as the client draws it (锏 S3's afterimages, blkkgt_skill_03_start_01 `shadow`, a 3 × 2 sheet: the
// user's reference footage, 2026-12-13); a value really below a tile stays below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetRect, SHEET_EPS } from '../../public/js/render/vfx/geom.js';

const sheet = (start, over) => ({ uv: { timeMode: 0, cycles: 1, frames: 6, tx: 3, ty: 2, row: false, flipU: 0, flipV: 0,
  start: { at: () => start }, over: { at: () => over } } });
const ps = { seed: [1], useed: [1], age: [0], tvx: [0], tvy: [0], tvz: [0] };
/** The sheet tile (0…5, row-major from the top row) sheetRect picks. */
const tile = (def) => { const r = sheetRect(def, ps, 0, 0.5, [0, 0, 1, 1]); return Math.round(r[0] * 3) + 3 * Math.round((0.5 - r[1]) / 0.5); };

test('the extraction\'s rounded whole tiles are those tiles', () => {
  assert.equal(tile(sheet(0, 0.166667)), 1);
  assert.equal(tile(sheet(0, 0.333333)), 2, 'afterimage 2: frameOverTime 0.333333');
  assert.equal(tile(sheet(0, 0.5)), 3);
  assert.equal(tile(sheet(0, 0.666667)), 4);
  assert.equal(tile(sheet(0, 0.833333)), 5, 'afterimage 6: frameOverTime 0.833333');
  assert.equal(tile(sheet(0.333333, 0)), 2, 'afterimage 12: startFrame 0.333333');
});

test('a value really below a tile stays below; the tolerance is the rounding only', () => {
  assert.equal(tile(sheet(0, 0.3333)), 1);
  assert.equal(tile(sheet(0, 0.8333)), 4);
  assert.ok(SHEET_EPS <= 5e-7);
});
