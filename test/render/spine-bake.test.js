// (fork, 2026-12-12) Baked bone poses (render/spinebake.js) against the exact pose: real battle models (operators, an
// outfit, enemies, pruned as the battle prunes them) play every clip, crossfading into the next at the battle's 0.12 s,
// stepped at 60 fps, once posed the exact way and once through applyBaked. Bones within interpolation error of the exact
// pose; slots (attachment, colour) and the events identical; the baked path taken outside the crossfades.
// Runs only when public/assets has the skeletons (git-ignored).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pruneConstantBoneTimelines } from '../../public/js/render/dynillust/skeleton.js';
import { bakeOf, applyBaked, stepBakes, clearBakes, bakeStats, BAKE_HZ } from '../../public/js/render/spinebake.js';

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
  const sd = new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(m.skel)));
  pruneConstantBoneTimelines(sd);
  return sd;
}

function actor(sd) {
  const sk = new rt.Skeleton(sd);
  const st = new rt.AnimationState(new rt.AnimationStateData(sd));
  st.data.defaultMix = 0.12;
  sk.setToSetupPose();
  const events = [];
  st.addListener({ event: (e, ev) => events.push(`${e.animation.name}:${ev.data.name}`), complete: (e) => events.push(`${e.animation.name}:complete`) });
  return { sk, st, events };
}

test('baked poses match the exact pose clip by clip; slots and events identical; crossfades exact', { skip: !have.length && 'the skeletons are not in public/assets (npm run assets)' }, (t) => {
  clearBakes();
  let steps = 0, baked = 0, worstT = 0, worstM = 0, where = '', boneFrames = 0, over = 0;
  for (const m of have) {
    const sd = read(m);
    const A = actor(sd), B = actor(sd);
    const bake = bakeOf(sd, rt.Skeleton);
    const clips = sd.animations.filter((a) => a.duration > 0).map((a) => a.name);
    for (let i = 0; i < clips.length; i++) {
      const next = clips[i];
      A.st.setAnimation(0, next, true); B.st.setAnimation(0, next, true);
      const frames = Math.min(150, Math.ceil(sd.findAnimation(next).duration * 60) + 30);   // the clip once (2.5 s at most) and a loop's start
      for (let f = 0; f < frames; f++) {
        const dt = 1 / 60;
        A.st.update(dt); A.st.apply(A.sk); A.sk.updateWorldTransform();
        B.st.update(dt);
        if (applyBaked(B.st, B.sk, bake)) baked++;
        else { B.st.apply(B.sk); B.sk.updateWorldTransform(); }
        stepBakes(1e9);
        steps++;
        for (let b = 0; b < A.sk.bones.length; b++) {
          const x = A.sk.bones[b].matrix, y = B.sk.bones[b].matrix;
          const dm = Math.max(Math.abs(x.a - y.a), Math.abs(x.b - y.b), Math.abs(x.c - y.c), Math.abs(x.d - y.d));
          const dt2 = Math.max(Math.abs(x.tx - y.tx), Math.abs(x.ty - y.ty));
          boneFrames++;
          if (dt2 > 1.5) over++;
          if (dt2 > worstT) { worstT = dt2; where = `${m.key} ${next} frame ${f} bone ${sd.bones[b].name}`; }
          if (dm > worstM) worstM = dm;
        }
        for (let s = 0; s < A.sk.slots.length; s++) {
          const p = A.sk.slots[s], q = B.sk.slots[s];
          assert.equal(p.attachment?.name ?? null, q.attachment?.name ?? null, `${m.key} ${next} frame ${f} slot ${p.data.name} attachment`);
          assert.ok(Math.abs(p.color.a - q.color.a) < 1e-6 && Math.abs(p.color.r - q.color.r) < 1e-6, `${m.key} ${next} frame ${f} slot ${p.data.name} colour`);
        }
      }
    }
    assert.deepEqual(B.events, A.events, `${m.key}: the same events`);
  }
  t.diagnostic(`${have.length} models, ${steps} frames, ${baked} baked (${Math.round((baked / steps) * 100)}%); bone-frames over 1.5 px ${over} of ${boneFrames}; worst bone offset ${worstT.toFixed(3)} px (${where}), worst matrix term ${worstM.toFixed(4)}; ${BAKE_HZ} Hz samples; ${(bakeStats().bytes / 1048576).toFixed(1)} MB for ${bakeStats().clips} clips`);
  assert.ok(baked > steps * 0.5, 'most frames baked');
  // skeleton px (a battle unit is drawn at about a third of that on screen); the worst are single frames inside keys
  // authored a fraction of a millisecond apart, where the exact pose itself lands between two values
  assert.ok(over <= boneFrames * 5e-4, `at most 5 bone-frames in 10,000 off by more than 1.5 px (${over} of ${boneFrames})`);
  assert.ok(worstT < 8, `bones within 8 px of the exact pose (worst ${worstT.toFixed(3)} at ${where})`);
});
