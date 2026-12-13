// (fork, 2026-12-13) A 回环射手's disc in hand (render/units.js DISC_HOME): the client's BoomberangTrait wears the model's
// "Bullet" skin while the disc is home and none from the throw until it is caught. The view's throw / catch bookkeeping;
// the real skeletons are test/render/loopshooter-disc-skel.test.js.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { installFakePixi } from './fakepixi.js';

let UnitView;
before(async () => { installFakePixi(); ({ UnitView } = await import('../../public/js/render/units.js')); });

describe('a 回环射手 holds her disc while it is home (UnitView)', () => {
  /** A view stub with the real methods: the skins the actor was told to wear, in order. */
  function view(loopshooter = true) {
    const worn = [];
    const v = Object.create(UnitView.prototype);
    Object.assign(v, { loopshooter, discsOut: 0, actor: { wearSkins: (names) => { worn.push(names.join('+') || 'none'); return true; } } });
    return { v, worn };
  }

  test('the throw wears no skin, the catch "Bullet" again; a second disc out keeps it off until both are back', () => {
    const { v, worn } = view();
    v._wearDisc();
    v.boomerangThrown();
    v.boomerangThrown();              // 跃跃 S2's follow-up disc (render/vfx/wiring.js)
    v.boomerangCaught();
    assert.equal(v.discsOut, 1);
    v.boomerangCaught();
    v.boomerangCaught();              // a stray catch never goes below none out
    assert.equal(v.discsOut, 0);
    // home, two throws, the first catch (one still out: no change), the second, the stray one
    assert.deepEqual(worn, ['Bullet', 'none', 'none', 'Bullet', 'Bullet']);
  });

  test('any other unit wears nothing', () => {
    const { v, worn } = view(false);
    v._wearDisc(); v.boomerangThrown(); v.boomerangCaught();
    assert.deepEqual(worn, []);
  });
});
