// (fork, 2026-12-13) A 回环射手's disc in hand (render/units.js DISC_HOME, render/spine.js SpineActor.wearSkins): the
// client's BoomberangTrait wears the model's "Bullet" skin while the disc is home and none from the throw until it is
// caught. 跃跃 Caper's disc (slot C_Weapon_03) has its attachment only in that skin, so without it she idled empty-handed.
// The skeleton part runs only when public/assets has her models (git-ignored).

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installFakePixi } from './fakepixi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const MODELS = {
  caper: path.join(ROOT, 'public/assets/spine/op/char_4100_caper/front/char_4100_caper'),
  caperBack: path.join(ROOT, 'public/assets/spine/op/char_4100_caper/back/char_4100_caper'),
  summer: path.join(ROOT, 'public/assets/outfit/spine/char_4100_caper_summer_18/front/char_4100_caper_summer_18'),
};
const have = (f) => existsSync(`${f}.skel`) && existsSync(`${f}.atlas`);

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

describe('SpineActor.wearSkins on 跃跃\'s real skeletons', () => {
  let spine, rt, base, core;
  before(async () => {
    rt = require('@pixi-spine/runtime-3.8');
    base = require('@pixi-spine/base');
    core = require('@pixi/core');
    globalThis.PIXI = { ...(globalThis.PIXI || {}), spine: { Spine: rt.Spine } };
    spine = await import('../../public/js/render/spine.js');
  });
  function actor(file) {
    const atlas = new base.TextureAtlas(readFileSync(`${file}.atlas`, 'utf8'), (line, cb) => cb(new core.BaseTexture(null, { width: 1024, height: 1024 })));
    const data = new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(`${file}.skel`)));
    return new spine.SpineActor(data, { anims: { idle: 'Idle', attack: 'Attack' }, animations: { Idle: 5.333, Attack: 1 } });
  }
  /** The attachment names the Bullet skin alone holds, and what the posed skeleton shows in their slots. */
  function discSlots(a) {
    const sk = a.spine.skeleton;
    const only = sk.data.findSkin('Bullet').getAttachments();
    return only.map((e) => sk.slots[e.slotIndex].getAttachment()?.name || null);
  }
  for (const [name, file] of Object.entries(MODELS)) {
    test(`${name}: the disc shows with "Bullet", not without it, from the next pose`, { skip: !have(file) && 'the skeletons are not in public/assets (npm run assets)' }, () => {
      const a = actor(file);
      a.update(0.1);
      assert.ok(discSlots(a).every((n) => n === null), 'the default skin alone draws no disc (the bug)');
      assert.equal(a.wearSkins(['Bullet']), true);
      a.update(0.1);
      assert.ok(discSlots(a).every((n) => n !== null), 'the disc in her hand');
      assert.equal(a.wearSkins([]), true);
      a.update(0.1);
      assert.ok(discSlots(a).every((n) => n === null), 'thrown: the clips key the slot, the empty skin resolves it to nothing');
      assert.equal(a.wearSkins(['NoSuchSkin']), false, 'a skin the skeleton lacks changes nothing');
    });
  }
});
