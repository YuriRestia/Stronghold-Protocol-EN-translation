// (fork, 2026-12-12) The battle units' skeletons lose their constant bone timelines (render/spine.js SpineActor →
// render/dynillust/skeleton.js pruneConstantBoneTimelines): no pose may change. Real battle models (operators, an outfit,
// enemies) are read twice through their own Spine runtime, one copy pruned; every clip is posed at several times and
// every clip crossfades into the next (the battle's 0.12 s default mix), and every bone's world transform must match.
// Runs only when public/assets has the skeletons (git-ignored).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pruneConstantBoneTimelines } from '../../public/js/render/dynillust/skeleton.js';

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
  const atlas = new base.TextureAtlas(readFileSync(m.atlas, 'utf8'), (line, cb) => cb(new core.BaseTexture(null, { width: 4096, height: 4096 })));   // any page size: no pixels are read
  return new rt.SkeletonBinary(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(new Uint8Array(readFileSync(m.skel)));
}

/** Pose `play` (a list of [clip, dt]) from the setup pose; every bone's world transform after each step. */
function poses(sd, play) {
  const sk = new rt.Skeleton(sd);
  const st = new rt.AnimationState(new rt.AnimationStateData(sd));
  st.data.defaultMix = 0.12;
  sk.setToSetupPose();
  const out = [];
  for (const [clip, dt] of play) {
    if (clip) st.setAnimation(0, clip, true);
    st.update(dt); st.apply(sk); sk.updateWorldTransform();
    out.push(sk.bones.map((b) => { const x = b.matrix; return [x.a, x.b, x.c, x.d, x.tx, x.ty]; }));   // pixi-spine: the world transform
  }
  return out;
}

test('pruned skeletons pose exactly as before, clip by clip and through every crossfade', { skip: !have.length && 'the skeletons are not in public/assets (npm run assets)' }, (t) => {
  let removed = 0, total = 0;
  for (const m of have) {
    const plain = read(m), pruned = read(m);
    for (const a of plain.animations) total += a.timelines.length;
    removed += pruneConstantBoneTimelines(pruned).removed;
    const clips = plain.animations.map((a) => a.name);
    const play = [];
    for (let i = 0; i < clips.length; i++) {
      play.push([clips[i], 0]);
      for (const dt of [0.05, 0.07, 0.31, 0.5]) play.push([null, dt]);            // inside the clip and its mix-in
      play.push([clips[(i + 1) % clips.length], 0.04]);                         // a crossfade into the next one
      play.push([null, 0.05]);
    }
    const A = poses(plain, play), B = poses(pruned, play);
    for (let s = 0; s < A.length; s++) {
      for (let b = 0; b < A[s].length; b++) {
        for (let k = 0; k < 6; k++) {
          const d = Math.abs(A[s][b][k] - B[s][b][k]);
          assert.ok(d < (k < 4 ? 1e-4 : 1e-2), `${m.key} step ${s} (${play[s][0] || '…'}) bone ${plain.bones[b].name}: ${A[s][b][k]} vs ${B[s][b][k]}`);
        }
      }
    }
  }
  t.diagnostic(`${have.length} models: ${removed} of ${total} timelines removed`);
  assert.ok(removed > 0, `some timelines went (${removed} of ${total})`);
});
