// (fork) A crossfade draws nothing far from both of its clips (render/spine.js SpineActor._mixGuard): 伊内丝's slashes
// parked far to her right at alpha 0, her 'boc' outfit's body rig parked below and to her left. Real skeletons through
// their own Spine runtime. (Moved out of impostor-fork-models.test.js when the impostor atlas and its boxes went,
// 2026-12-12: the guard's measured clip bounds stay, render/spinegpu.js draws every unit.) Runs only when public/assets
// has the skeletons (git-ignored).

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const ASSETS = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

/** id → { dir, file, entry } */
const MODELS = {
  ashlock: { id: 'char_431_ashlok' },
  ines: { id: 'char_4087_ines' },
  inesBoc: { id: 'char_4087_ines_boc_8', outfit: 'char_4087_ines@boc#8' },
};
for (const m of Object.values(MODELS)) {
  m.entry = m.outfit ? ASSETS.outfits?.chars?.[m.outfit]?.spine?.front : ASSETS.chars[m.id]?.spine?.front;
  m.dir = m.entry?.skel ? path.dirname(path.join(ROOT, 'public', decodeURIComponent(m.entry.skel)))
    : path.join(ROOT, 'public', 'assets', m.outfit ? 'outfit/spine' : 'spine/op', m.id, 'front');
}
const have = (m) => !!m.entry && existsSync(path.join(m.dir, `${m.id}.skel`)) && existsSync(path.join(m.dir, `${m.id}.atlas`));
const skipOf = (...ms) => !ms.every(have) && 'the skeletons are not in public/assets (npm run assets)';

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

function skeletonData(m) {
  const atlas = new base.TextureAtlas(readFileSync(path.join(m.dir, `${m.id}.atlas`), 'utf8'), (line, cb) => cb(new core.BaseTexture(null, { width: 1024, height: 1024 })));
  return new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(path.join(m.dir, `${m.id}.skel`))));
}

const V = new Float32Array(1 << 15);

describe('a crossfade draws nothing far from both of its clips (SpineActor._mixGuard)', () => {
  /** A real actor, its clips measured, driven like a battle unit: attacks every `iv` s without a wind-up, `frames` at 60 fps. */
  function drive(m, iv, frames, onFrame) {
    const a = new spine.SpineActor(skeletonData(m), m.entry);
    const names = [...new Set(Object.keys(m.entry.animations || {}))];
    while (a.clipBounds(names) === null) spine.stepClipBounds(1000);
    a.update(1.3);
    let t = 0, next = 0.3;
    for (let f = 0; f < frames; f++) {
      if (t >= next) { a.attack(iv); next += iv; }
      a.update(1 / 60); t += 1 / 60;
      onFrame(a, t);
    }
    return a;
  }
  /** The visible slots drawn past `x` (or above `y` from below: `dy`), as [slot, alpha]. */
  function drawnPast(a, { x = Infinity, y = Infinity }) {
    const out = [];
    for (const sl of a.spine.skeleton.drawOrder) {
      const att = sl.getAttachment();
      if (!att || !sl.bone.active || !a.spine.slotContainers[sl.data.index].visible) continue;
      const al = sl.color.a * att.color.a;
      if (al <= 0.004) continue;
      let n = 8;
      if (att instanceof rt.RegionAttachment) { att.updateOffset(); att.computeWorldVertices(sl.bone, V, 0, 2); }
      else if (att instanceof rt.MeshAttachment) { n = att.worldVerticesLength; att.computeWorldVertices(sl, 0, n, V, 0, 2); }
      else continue;
      for (let k = 0; k < n; k += 2) if (V[k] > x || V[k + 1] > y) { out.push([sl.data.name, al]); break; }
    }
    return out;
  }

  test('伊内丝 Ines: her slashes (A1–A4, parked ~1600 units to her right at alpha 0) never show away from her blade', { skip: skipOf(MODELS.ines) }, () => {
    let seen = 0, mixing = 0;
    for (const iv of [0.6, 0.9, 1.25, 1.6]) {
      drive(MODELS.ines, iv, 60 * 5, (a) => {
        if (a.spine.state.tracks[0]?.mixingFrom) mixing++;
        const far = drawnPast(a, { x: 420 });
        if (far.length) seen++;
        assert.deepEqual(far, [], `nothing drawn past x 420 (her measured clips reach ${Math.round(MODELS.ines.entry.extents.Attack[2])})`);
      });
    }
    assert.ok(mixing > 0 && seen === 0, 'crossfades happened, none drew a slash away from her');
  });

  test('伊内丝\'s \'boc\' outfit: the crossfade back to idle no longer slides her body up from 900 units below her', { skip: skipOf(MODELS.inesBoc) }, () => {
    drive(MODELS.inesBoc, 0.7, 60 * 3, (a, t) => {
      const far = drawnPast(a, { y: 200 });
      assert.deepEqual(far, [], `at ${t.toFixed(2)} s nothing drawn below y 200 (her clips reach ${Math.round(MODELS.inesBoc.entry.extents.Idle[3])})`);
    });
  });

  test('伊内丝\'s \'boc\' outfit: her attack swaps to a second body rig; no crossfade blends that rig in from its parked pose (the "dash in from the left")', { skip: skipOf(MODELS.inesBoc) }, () => {
    const ref = new rt.Skeleton(skeletonData(MODELS.inesBoc));
    for (const iv of [0.7, 1, 1.4]) {
      drive(MODELS.inesBoc, iv, 60 * 4, (a, t) => {
        const tr = a.spine.state.tracks[0];
        if (!tr) return;
        ref.setToSetupPose();
        tr.animation.apply(ref, tr.getAnimationTime(), tr.getAnimationTime(), false, null, 1, 0, 0);
        ref.updateWorldTransform();
        for (const sl of a.spine.skeleton.drawOrder) {
          const att = sl.getAttachment();
          if (!att || !sl.bone.active || !a.spine.slotContainers[sl.data.index].visible || sl.color.a * att.color.a <= 0.004) continue;
          const b = ref.bones[sl.bone.data.index];
          const off = Math.hypot(b.worldX - sl.bone.worldX, b.worldY - sl.bone.worldY);
          assert.ok(off < 200, `${t.toFixed(2)} s ${tr.animation.name}: ${sl.data.name} drawn ${Math.round(off)} units from its own pose`);
        }
      });
    }
  });

  test('a crossfade inside both clips keeps every slot and its blend', { skip: skipOf(MODELS.ashlock) }, () => {
    let mixed = 0;
    drive(MODELS.ashlock, 1.3, 60 * 4, (a) => {
      const tr = a.spine.state.tracks[0];
      if (!tr?.mixingFrom) return;
      mixed++;
      for (const sl of a.spine.skeleton.drawOrder) {
        if (sl.getAttachment()) assert.ok(a.spine.slotContainers[sl.data.index].visible, `${sl.data.name} stays drawn`);
      }
    });
    assert.ok(mixed > 0, 'his attacks crossfade');
  });
});
