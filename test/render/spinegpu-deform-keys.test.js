// (fork, 2026-12-13) Baked deforms (render/spinegpu.js deformKeys): a unit posed from its clip's bake draws a deformed
// slot from the clip's own deform keyframes, blended on the GPU. Here real battle models play every clip on track 0
// alone (as a baked unit does), stepped at 60 fps and posed by spine-core itself; at each step every deformed slot the
// clip keys is rebuilt from the two keyframes and the weight deformKeys picks, and must equal spine-core's slot.deform.
// Runs only when public/assets has the skeletons (git-ignored).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { deformKeys } from '../../public/js/render/spinegpu.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const ASSETS = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

const MODELS = [
  { key: 'char_431_ashlok' }, { key: 'char_4087_ines' }, { key: 'char_1013_chen2' }, { key: 'char_003_kalts' },
  { key: 'char_4087_ines@boc#8', outfit: true },
  { key: 'enemy_10042_prtrop', enemy: true }, { key: 'enemy_2054_smdeer', enemy: true }, { key: 'enemy_1439_dslntf', enemy: true },
];
for (const m of MODELS) {
  const e = m.outfit ? ASSETS.outfits?.chars?.[m.key]?.spine?.front : m.enemy ? ASSETS.enemies?.[m.key]?.spine : ASSETS.chars[m.key]?.spine?.front;
  m.skel = e?.skel ? path.join(ROOT, 'public', decodeURIComponent(e.skel)) : '';
  m.atlas = m.skel.replace(/\.skel$/, '.atlas');
}
const have = MODELS.filter((m) => m.skel && existsSync(m.skel) && existsSync(m.atlas));

let rt, base, core;
before(() => {
  class HeadlessCanvas { constructor() { this.width = 16; this.height = 16; } getContext(kind) { return kind === '2d' ? { fillStyle: '', fillRect() {}, clearRect() {}, drawImage() {} } : null; } }
  globalThis.HTMLCanvasElement ??= HeadlessCanvas;
  globalThis.document ??= { createElement: () => new HeadlessCanvas() };
  rt = require('@pixi-spine/runtime-3.8');
  base = require('@pixi-spine/base');
  core = require('@pixi/core');
});

function read(m) {
  const atlas = new base.TextureAtlas(readFileSync(m.atlas, 'utf8'), (line, cb) => cb(new core.BaseTexture(null, { width: 4096, height: 4096 })));
  return new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(m.skel)));
}

/** A stand-in Model: each timeline's keyframes at a texel of its own (1,000,000 apart), the timeline found back by it. */
function fakeModel() {
  const byTl = new Map(), byFirst = new Map();
  return {
    framesDirty: -1,
    deformFrames(tl) { let f = byTl.get(tl); if (f === undefined) { f = (byTl.size + 1) * 1e6; byTl.set(tl, f); byFirst.set(f, tl); } return f; },
    timelineAt(texel) { const first = Math.floor(texel / 1e6) * 1e6; return [byFirst.get(first), first]; },
  };
}

test('a baked unit\'s deformed slots: the keyframes and weight deformKeys picks rebuild spine-core\'s own deform', { skip: !have.length && 'the skeletons are not in public/assets (npm run assets)' }, () => {
  let checked = 0, slotsKeyed = 0, worst = 0;
  for (const m of have) {
    const sd = read(m);
    const fm = fakeModel();
    for (const anim of sd.animations) {
      if (!anim.timelines.some((tl) => tl.frameVertices)) continue;
      const sk = new rt.Skeleton(sd);
      const st = new rt.AnimationState(new rt.AnimationStateData(sd));
      sk.setToSetupPose();
      st.setAnimation(0, anim.name, true);
      const out = new Float64Array(3);
      for (let step = 0; step < Math.ceil(Math.max(anim.duration, 0.1) * 60) + 2; step++) {
        st.update(1 / 60);
        st.apply(sk);
        sk.updateWorldTransform();
        const e = st.tracks[0];
        if (!e || e.mixingFrom) continue;
        const t = e.getAnimationTime();
        for (const slot of sk.slots) {
          const att = slot.attachment, def = slot.deform;
          if (!att || !att.vertices || !def || !def.length) continue;
          const unweighted = !att.bones;
          const d = { unweighted, vCount: att.vertices.length / 2, wCount: unweighted ? att.vertices.length / 2 : att.vertices.length / 3 };
          if (!deformKeys(fm, anim, slot, att, d, t, out, 0)) continue;
          slotsKeyed++;
          const E = unweighted ? d.vCount : d.wCount;
          const [tl, first] = fm.timelineAt(out[0]);
          const a = tl.frameVertices[(out[0] - first) / E], b = tl.frameVertices[(out[1] - first) / E], w = out[2];
          assert.equal(def.length, E * 2, `${m.key} ${anim.name}: one value pair per entry`);
          for (let i = 0; i < def.length; i++) {
            const v = a[i] + (b[i] - a[i]) * w, err = Math.abs(v - def[i]);
            if (err > worst) worst = err;
            assert.ok(err < 1e-3, `${m.key} ${anim.name} t=${t.toFixed(3)} slot ${slot.data.name}[${i}]: ${v} vs spine-core ${def[i]}`);
            checked++;
          }
        }
      }
    }
  }
  assert.ok(slotsKeyed > 0, 'some clip of these models deforms a slot (else this test checks nothing)');
  console.log(`deform keys: ${slotsKeyed} slot-frames, ${checked} values, worst ${worst.toExponential(2)}`);
});
