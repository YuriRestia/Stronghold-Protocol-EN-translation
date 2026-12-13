// test/render/tilefx.test.js — (fork, 2026-12-13) an ability's effects on field tiles as the official layer draws them
// (public/js/render/vfx/tilefx.js): 圣聆初雪's snow — the ground effect each tile's layer count picks (the client's
// AttachListenerToTileAbility `_effectSettings`), not restarted for the same row, swapped at a new row, stopped when the
// tile's snow goes, the outfit's twin, and the procedural 'snow' zone given way. A fake wiring stands in for FxWiring
// (no GL, no prefabs).
// Run: node --test test/render/tilefx.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TileFx, TILE_STACK_FX, CRATE_TILE_H, stackKey } from '../../public/js/render/vfx/tilefx.js';

const TWIN = '_ambiencesynesthesia#8';

function fakeWiring(views = new Map()) {
  const spawned = [];
  const ofx = {
    active: true,
    ctx: { heightAt: (r, c) => (r === 11 && c === 6 ? 1 : 0) },
    lib: { has: (k) => /^sbell2_ground_0[123]/.test(k) },
    spawn(key, place, opts) {
      const h = { key, place, opts, alive: true, stop() { this.alive = false; this.stopped = true; } };
      spawned.push(h);
      return h;
    },
  };
  return {
    idx: { units: {} }, ofx, spawned,
    unitKeyOf: (v) => v.info.unit,
    skinKey: (k, v) => (v.info.outfit ? `${k}${TWIN}` : k),
    view: (id) => views.get(id) || null,
  };
}

const view = (tiles, info = {}) => ({ id: 5, info: { id: 5, unit: 'char_1046_sbell2', ...info }, alive: true, tiles });

test('stackKey: the highest row the count reaches (1 → _01, 2–4 → _02, 5 → _03)', () => {
  const rows = TILE_STACK_FX.char_1046_sbell2;
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => stackKey(rows, n)),
    [null, 'sbell2_ground_01', 'sbell2_ground_02', 'sbell2_ground_02', 'sbell2_ground_02', 'sbell2_ground_03']);
});

test('TileFx: one looping ground effect per snowed tile, on the tile at the board height', () => {
  const w = fakeWiring();
  const t = new TileFx(w);
  t.sync([view([[10, 5, 1], [11, 6, 2]])]);
  assert.deepEqual(w.spawned.map((h) => h.key), ['sbell2_ground_01', 'sbell2_ground_02']);
  assert.deepEqual(w.spawned[0].place.pos, [-5, 1, 0]);
  assert.deepEqual(w.spawned[1].place.pos, [-4, 2, -1], 'a high tile: its height');
  assert.ok(w.spawned.every((h) => h.opts.loop && h.opts.owner === 5));
});

test('TileFx: the same row is not started again; a new row swaps; a cleared tile stops', () => {
  const w = fakeWiring();
  const t = new TileFx(w);
  t.sync([view([[10, 5, 2]])]);
  t.sync([view([[10, 5, 3]])]);   // 3 layers: still _02
  assert.equal(w.spawned.length, 1, 'no restart within the row');
  t.sync([view([[10, 5, 5]])]);
  assert.equal(w.spawned.length, 2);
  assert.ok(w.spawned[0].stopped, 'the old row stops');
  assert.equal(w.spawned[1].key, 'sbell2_ground_03');
  t.sync([view([])]);
  assert.ok(w.spawned[1].stopped, 'snow gone: the effect goes');
  t.sync([view([[10, 5, 1]])]);
  t.sync([]);
  assert.ok(w.spawned[2].stopped, 'the unit gone: every tile stops');
});

test('TileFx: snow on a crate tile lies at the crate\'s tile height 0.4, back on the ground once the crate breaks', () => {
  const w = fakeWiring();
  const t = new TileFx(w);
  const crate = { id: 9, info: { id: 9, defId: 'trap_1105_accrate' }, alive: true, x: 5, y: 10 };
  t.sync([view([[10, 5, 1]]), crate]);
  assert.deepEqual(w.spawned[0].place.pos, [-5, 1, -CRATE_TILE_H]);
  assert.equal(w.spawned[0].place.groundZ, -CRATE_TILE_H);
  t.sync([view([[10, 5, 1]]), crate]);
  assert.equal(w.spawned.length, 1, 'not restarted while the crate stands');
  t.sync([view([[10, 5, 1]]), { ...crate, alive: false }]);
  assert.ok(w.spawned[0].stopped && w.spawned.length === 2, 'the crate gone: placed again');
  assert.deepEqual(w.spawned[1].place.pos, [-5, 1, 0]);
});

test('TileFx: the outfit plays its twins; other units draw nothing', () => {
  const w = fakeWiring();
  const t = new TileFx(w);
  t.sync([view([[10, 5, 5]], { outfit: true }), { id: 9, info: { id: 9, unit: 'char_other' }, tiles: [[9, 4, 1]] }]);
  assert.deepEqual(w.spawned.map((h) => h.key), [`sbell2_ground_03${TWIN}`]);
  assert.deepEqual([...t.keys([view([]), { info: { unit: 'char_other' } }])], ['sbell2_ground_01', 'sbell2_ground_02', 'sbell2_ground_03']);
});

test('TileFx.claims: her kit fx "snow" gives way to the tiles, another unit\'s does not', () => {
  const views = new Map([[5, view([])], [9, { id: 9, info: { id: 9, unit: 'char_4122_svrash' } }]]);
  const w = fakeWiring(views);
  const t = new TileFx(w);
  assert.equal(t.claims({ id: 5 }), true);
  assert.equal(t.claims({ id: 9 }), false);
  w.ofx.active = false;
  assert.equal(t.claims({ id: 5 }), false, 'layer off: the procedural zone');
});
