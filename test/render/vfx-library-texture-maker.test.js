// test/render/vfx-library-texture-maker.test.js — render/vfx/library.js registerTexture: a texture made in code at load
// time (the Steam Knight crest's glows) comes back from loadTexture like a file texture, is cached, and a maker that
// fails or gives nothing leaves null without throwing.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FxLibrary } from '../../public/js/render/vfx/library.js';

describe('FxLibrary.registerTexture', () => {
  test("a maker's record comes back from loadTexture and is cached", async () => {
    const lib = new FxLibrary({ list: { groups: {} } });
    let calls = 0;
    const image = { width: 4, height: 4 };
    lib.registerTexture('made:glow', async (l, half) => { calls++; assert.equal(l, lib); assert.equal(half, false); return { image, flipped: true, info: { wrapU: 'clamp' } }; });
    const r = await lib.loadTexture('made:glow', false);
    assert.equal(r.image, image);
    assert.equal(r.flipped, true);
    assert.deepEqual(r.info, { wrapU: 'clamp' });
    assert.equal(lib.texture('made:glow', false), r);
    assert.equal(await lib.loadTexture('made:glow', false), r);
    assert.equal(calls, 1);
  });
  test('a maker giving null, or throwing, leaves null', async () => {
    const lib = new FxLibrary({ list: { groups: {} } });
    lib.registerTexture('made:none', async () => null);
    lib.registerTexture('made:bad', async () => { throw new Error('no canvas'); });
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(await lib.loadTexture('made:none', false), null);
      assert.equal(await lib.loadTexture('made:bad', true), null);
    } finally { console.warn = warn; }
    assert.equal(lib.texture('made:bad', true), null);
  });
  test('registering again makes it anew', async () => {
    const lib = new FxLibrary({ list: { groups: {} } });
    lib.registerTexture('made:x', async () => ({ image: { n: 1 } }));
    assert.equal((await lib.loadTexture('made:x', false)).image.n, 1);
    lib.registerTexture('made:x', async () => ({ image: { n: 2 } }));
    assert.equal((await lib.loadTexture('made:x', false)).image.n, 2);
  });
});
