// (fork, 2026-12-13) SpineActor.wearSkins (render/spine.js) on the loopshooters' real skeletons: the disc in hand is an
// attachment only their "Bullet" skin holds (跃跃 Caper: C_Weapon_03; 娜仁图亚 Narantuya: her blade, Breaker's saw disc,
// Little Pony's apple), keyed by name in the clips. Without the skin it never draws. Runs only when public/assets has the
// models (git-ignored). No fake Pixi here: the meshes are built by the real runtime.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const MODELS = {
  caper: 'spine/op/char_4100_caper/front/char_4100_caper',
  caperBack: 'spine/op/char_4100_caper/back/char_4100_caper',
  caperSummer: 'outfit/spine/char_4100_caper_summer_18/front/char_4100_caper_summer_18',
  narant: 'spine/op/char_4138_narant/front/char_4138_narant',
  narantBreaker: 'outfit/spine/char_4138_narant_breaker_1/front/char_4138_narant_breaker_1',
  narantPony: 'outfit/spine/char_4138_narant_littlePony_1/front/char_4138_narant_littlePony_1',
};
const fileOf = (rel) => path.join(ROOT, 'public/assets', rel);
const have = (f) => existsSync(`${f}.skel`) && existsSync(`${f}.atlas`);

let spine, rt, base, core;
before(async () => {
  class HeadlessCanvas { constructor() { this.width = 16; this.height = 16; } getContext(kind) { return kind === '2d' ? { fillStyle: '', fillRect() {}, clearRect() {}, drawImage() {} } : null; } }
  globalThis.HTMLCanvasElement ??= HeadlessCanvas;
  globalThis.document ??= { createElement: () => new HeadlessCanvas() };
  rt = require('@pixi-spine/runtime-3.8');
  base = require('@pixi-spine/base');
  core = require('@pixi/core');
  globalThis.PIXI = { spine: { Spine: rt.Spine } };
  spine = await import('../../public/js/render/spine.js');
});

function actor(file) {
  const atlas = new base.TextureAtlas(readFileSync(`${file}.atlas`, 'utf8'), (line, cb) => cb(new core.BaseTexture(null, { width: 1024, height: 1024 })));
  const data = new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(`${file}.skel`)));
  return new spine.SpineActor(data, { anims: { idle: 'Idle', attack: 'Attack' }, animations: { Idle: 1, Attack: 1 } });
}

/** What the posed skeleton shows in the slots of the attachments only the "Bullet" skin holds. */
function discSlots(a) {
  const sk = a.spine.skeleton;
  return sk.data.findSkin('Bullet').getAttachments().map((e) => sk.slots[e.slotIndex].getAttachment()?.name || null);
}

describe('SpineActor.wearSkins on the loopshooters\' real skeletons', () => {
  for (const [name, rel] of Object.entries(MODELS)) {
    const file = fileOf(rel);
    test(`${name}: the disc shows with "Bullet", not without it, from the next pose`, { skip: !have(file) && 'the skeletons are not in public/assets (npm run assets)' }, () => {
      const a = actor(file);
      a.update(0.1);
      assert.ok(discSlots(a).every((n) => n === null), 'the default skin alone draws no disc (the bug)');
      assert.equal(a.wearSkins(['Bullet']), true);
      a.update(0.1);
      // some: Narantuya's blade is 4 of her skin's 30 parts in Idle, its chain segments only in other clips
      assert.ok(discSlots(a).some((n) => n !== null), 'the disc in her hand');
      assert.equal(a.wearSkins([]), true);
      a.update(0.1);
      assert.ok(discSlots(a).every((n) => n === null), 'thrown: the clips key the slots, the empty skin resolves them to nothing');
      assert.equal(a.wearSkins(['NoSuchSkin']), false, 'a skin the skeleton lacks changes nothing');
    });
  }
});
