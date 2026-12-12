// test/render/impostor-bounds.test.js — what a skeleton's clips draw, measured once per skeleton (render/spine.js
// clipBounds; sampled within a frame budget by stepClipBounds; GitHub #542, reported by @ImPQlc, when these bounds sized
// the impostor slots). The impostor atlas went on 2026-12-12 (render/spinegpu.js draws every unit); the bounds stay for
// the crossfade guard (SpineActor._mixGuard). Also: a model frozen before its first update shows its clip's first
// frame, never its setup pose, and the clips a view plays (render/units.js playedClips, _clipNames).
// Synthetic Spine 3.8 skeletons (@pixi-spine/runtime-3.8) and the headless fake PIXI (test/render/fakepixi.js).

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { syntheticSkeleton } from '../helpers/syntheticSkeleton.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rt = createRequire(path.join(ROOT, 'package.json'))('@pixi-spine/runtime-3.8');

let fake, spine, units;
before(async () => {
  fake = installFakePixi();
  spine = await import('../../public/js/render/spine.js');
  units = await import('../../public/js/render/units.js');
});
after(() => fake.restore());

/** The synthetic skeleton of test/helpers/syntheticSkeleton.js (shared with clip-bounds-table.test.js). */
const skeleton = () => syntheticSkeleton(rt);
const near = (a, b, msg) => { for (let i = 0; i < 4; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-3, `${msg}: [${a}] vs [${b}]`); };
/** Sample every queued clip now. */
const drain = () => { while (spine.pendingClipBounds()) spine.stepClipBounds(Infinity); spine.stepClipBounds(Infinity); };

describe('clip bounds (render/spine.js): what a skeleton draws, measured once per skeleton data', () => {
  test('a clip by every pose it samples — a short-lived attachment counts, an invisible slot does not', () => {
    const data = skeleton();
    const rec = spine.requestClipBounds(data, rt.Skeleton, ['Wave', 'Flash', 'Ghost', 'Still', 'Nope']);
    assert.equal(rec.failed, false);
    assert.equal(rec.setup, undefined, 'no setup pose: no model shows it');
    drain();
    near(rec.rects.get('Wave'), [-50, -200, 425, 25], 'Wave: the flag 300 units out at 0.5 s');
    near(rec.rects.get('Flash'), [-50, -200, 910, 25], 'Flash: shown for 0.05 s of its 1 s, still measured (49 poses)');
    near(rec.rects.get('Ghost'), [-50, -200, 125, 25], 'Ghost: a bone moved 5000 units out with an alpha-0 slot adds nothing');
    near(rec.rects.get('Still'), [-50, -200, 125, 25], 'Still: a 0-s clip is its single pose (the body and the flag)');
    assert.equal(rec.rects.get('Nope'), null, 'a clip the skeleton does not have');
    assert.equal(rec.skel, null, 'the scratch skeleton is dropped once its clips are sampled');
    // the same data again: nothing new to sample
    spine.requestClipBounds(data, rt.Skeleton, ['Wave', 'Flash']);
    assert.equal(spine.pendingClipBounds(), 0);
  });

  test('the queue samples pose by pose within the frame budget — a clip resumes on the next call —, oldest request first', () => {
    const a = skeleton(), b = skeleton();
    const recA = spine.requestClipBounds(a, rt.Skeleton, ['Wave', 'Still']);
    spine.requestClipBounds(b, rt.Skeleton, ['Still']);
    assert.equal(spine.pendingClipBounds(), 3);
    // a spent budget still poses once per call: 'Wave' (1 s: 48 + 1 poses, plus (fork) the instants just before its
    // keys at 0.5 s and 1 s — spine.js clipTimes) takes 51 calls
    let calls = 0, finished = 0;
    while (!finished) { finished = spine.stepClipBounds(0); calls++; }
    assert.equal(calls, spine.CLIP_SAMPLE_MAX + 1 + 2);
    near(recA.rects.get('Wave'), [-50, -200, 425, 25], 'Wave across 51 calls');
    assert.equal(spine.pendingClipBounds(), 2);
    assert.equal(spine.stepClipBounds(0), 1, 'Still: one pose');
    assert.equal(spine.stepClipBounds(0), 1, 'then the next skeleton\'s');
    assert.equal(spine.pendingClipBounds(), 0);
    assert.equal(spine.stepClipBounds(), 0, 'an empty queue costs nothing');
  });

  test('a record leaves the queue when its last actor is destroyed — pending clips, the clip in progress and its scratch skeleton —; a later actor queues them again', () => {
    const data = skeleton();
    /** A SpineActor stand-in on the real runtime skeleton (clipBounds / destroy are the real methods). */
    const actor = () => Object.assign(Object.create(spine.SpineActor.prototype), { spine: { spineData: data, skeleton: new rt.Skeleton(data), destroy() {} } });
    const a = actor(), b = actor();
    assert.equal(a.clipBounds(['Wave', 'Flash']), null, 'queued');
    assert.equal(b.clipBounds(['Wave', 'Flash']), null);
    spine.stepClipBounds(0);                            // one pose of Wave: a clip in progress
    const rec = spine.requestClipBounds(data, rt.Skeleton, []);
    assert.ok(rec.job && rec.skel, 'sampling Wave on its scratch skeleton');
    a.destroy();
    assert.equal(spine.pendingClipBounds(), 2, 'b still uses the skeleton: still queued');
    b.destroy();                                        // e.g. the battlefield torn down with its units
    assert.equal(spine.pendingClipBounds(), 0, 'nothing left to sample');
    assert.ok(rec.job === null && rec.todo.length === 0 && rec.skel === null, 'no clip in progress, no todo, no scratch skeleton held');
    const c = actor();                                  // the same skeleton in the next scene
    assert.equal(c.clipBounds(['Wave', 'Flash']), null, 'queued again (no todo left behind to block it)');
    assert.equal(spine.pendingClipBounds(), 2);
    drain();
    near(c.clipBounds(['Wave', 'Flash']).get('Wave'), [-50, -200, 425, 25], 'measured');
    c.destroy();
  });

  test('a clip whose sampling throws is recorded as not measurable (false), never as drawing nothing', () => {
    const data = skeleton();
    const wave = data.findAnimation('Wave');
    const apply = wave.apply.bind(wave);
    wave.apply = (skel, last, t, ...rest) => { if (t > 0.5) throw new Error('a broken timeline'); return apply(skel, last, t, ...rest); };
    const rec = spine.requestClipBounds(data, rt.Skeleton, ['Wave', 'Still']);
    drain();
    assert.equal(rec.rects.get('Wave'), false, 'not measurable');
    near(rec.rects.get('Still'), [-50, -200, 125, 25], 'the other clip is measured');
    assert.equal(rec.rects.get('Nope'), undefined);
  });

  test('SpineActor.clipBounds: null while queued, then a Map clip → rect; false for a runtime that cannot be posed', () => {
    const data = skeleton();
    const stand = { spine: { spineData: data, skeleton: new rt.Skeleton(data) } };
    const clipBounds = spine.SpineActor.prototype.clipBounds;
    assert.equal(clipBounds.call(stand, ['Wave', 'Still']), null, 'queued, not sampled yet');
    drain();
    const b = clipBounds.call(stand, ['Wave', 'Still']);
    assert.deepEqual([...b.keys()], ['Wave', 'Still']);
    near(b.get('Wave'), [-50, -200, 425, 25], 'Wave');
    // the fake PIXI's Spine has a plain-object skeleton: no runtime to pose
    const actor = new spine.SpineActor({ animations: [{ name: 'Idle' }] }, { anims: { idle: 'Idle' }, animations: { Idle: 1 } });
    assert.equal(actor.clipBounds(['Idle']), false);
  });
});

describe('a model frozen before its first update shows its clip\'s first frame, never its setup pose (render/spine.js)', () => {
  const ENTRY = { anims: { idle: 'Idle', die: 'Die', stun: null }, animations: { Idle: 1, Die: 0.8 } };
  /** An actor on the fake PIXI whose skeleton updates are recorded (the dt of each pixi-spine update). */
  function actor(data, entry) {
    const a = new spine.SpineActor(data, entry);
    const posed = [];
    a.spine.update = (dt) => posed.push(dt);
    return { a, posed };
  }

  test('stunned without a stun clip before any update: posed once at t = 0 of its clip, then the pose holds', () => {
    const { a, posed } = actor({ animations: [{ name: 'Idle' }, { name: 'Die' }] }, ENTRY);
    a.setBase('stun');
    assert.equal(a.frozen, true);
    a.update(0.1);
    assert.deepEqual(posed, [0]);
    assert.equal(a.spine.state.tracks[0].animation.name, 'Idle');
    a.update(0.1); a.update(0.1);
    assert.deepEqual(posed, [0], 'held');
    assert.equal(a.poseHeld(), true);
    a.setBase('idle');                                  // the stun ends: animated again
    a.update(0.1);
    assert.deepEqual(posed, [0, 0.1]);
  });

  test('a first update that throws is tried again: the frozen model is posed once an update succeeds', () => {
    const { a, posed } = actor({ animations: [{ name: 'Idle' }, { name: 'Die' }] }, ENTRY);
    let broken = true;
    a.spine.update = (dt) => { posed.push(dt); if (broken) { broken = false; throw new Error('a broken skeleton'); } };
    a.setBase('stun');
    a.update(0.1);                                      // throws inside pixi-spine (caught): not posed yet
    a.update(0.1);                                      // tried again at the clip's first frame: posed
    a.update(0.1);                                      // held
    assert.deepEqual(posed, [0, 0]);
  });

  test('stunned after it was posed: the pose it had holds (unchanged)', () => {
    const { a, posed } = actor({ animations: [{ name: 'Idle' }, { name: 'Die' }] }, ENTRY);
    a.update(0.2);
    a.setBase('stun');
    a.update(0.1); a.update(0.1);
    assert.deepEqual(posed, [0.2]);
  });

  test('dead without a death or idle clip: frozen, and posed once at t = 0 of the clip it had (its first)', () => {
    const { a, posed } = actor({ animations: [{ name: 'Attack' }, { name: 'Move' }] }, { anims: { attack: { begin: null, loop: 'Attack', end: null } }, animations: { Attack: 1, Move: 1 } });
    assert.equal(a.die(), 0, 'no death clip');
    assert.equal(a.frozen, true, 'no idle clip either: frozen');
    a.update(0.5);
    a.update(0.5);
    assert.deepEqual(posed, [0]);
    assert.equal(a.spine.state.tracks[0].animation.name, 'Attack');
  });
});

describe('the clips a unit plays (render/units.js playedClips)', () => {
  test('playedClips: every role of the entry and of its forms; one-off = deploy, begin / end of skills, stun, move; a shared name loops', () => {
    const anims = {
      idle: 'Idle', deploy: 'Start', die: 'Die',
      attack: { begin: 'Attack_Begin', loop: 'Attack_Loop', end: 'Attack_End' },
      skill: { begin: 'Skill_2_Begin', loop: 'Skill_2_Loop', end: 'Skill_2_End', idle: 'Skill_2_Idle' },
      skills: { 0: { begin: 'Skill_1_Begin', loop: 'Skill_1_Loop', end: null, idle: null }, 1: { begin: 'Skill_2_Begin', loop: 'Skill_2_Loop', end: 'Skill_2_End', idle: 'Skill_2_Idle' } },
      move: { begin: 'Move_Begin', loop: 'Move_Loop', end: 'Move_End' }, run: { loop: 'Run_Loop' },
      stun: { begin: 'Stun_Begin', loop: 'Stun', end: null }, attackDown: { loop: 'Attack_Down' },
    };
    const m = units.playedClips(anims, units.FORMS.char_4016_kazema);
    const once = [...m].filter(([, o]) => o).map(([n]) => n).sort();
    const loops = [...m].filter(([, o]) => !o).map(([n]) => n).sort();
    assert.deepEqual(once, ['Move_Begin', 'Move_End', 'Skill_1_Begin', 'Skill_2_Begin', 'Skill_2_End', 'Start', 'Start_B', 'Stun_Begin']);
    assert.deepEqual(loops, ['Attack_B', 'Attack_Begin', 'Attack_End', 'Attack_Loop', 'Die', 'Die_B', 'Idle', 'Idle_B', 'Move_Loop', 'Run_Loop', 'Skill_1_Loop', 'Skill_2_Idle', 'Skill_2_Loop', 'Stun']);
    assert.ok(!m.has('Attack_Down'), 'attackDown is no clip the renderer plays');
    // a name that is the deploy clip and the idle clip loops
    assert.equal(units.playedClips({ idle: 'Idle', deploy: 'Idle' }).get('Idle'), false);
    assert.equal(units.playedClips(null).size, 0);
  });

});

describe('the clips a view measures (render/units.js _idleClip, _clipNames)', () => {
  const tick = () => new Promise((r) => setImmediate(r));
  const cam = () => presetCamera('normal', { width: 1280, height: 720 });
  const ENTRY = { skel: '/s/op.skel', atlas: '/s/op.atlas', textures: ['/s/op.png'], anims: { idle: 'Idle', deploy: 'Start', die: 'Die', attack: { begin: null, loop: 'Attack', end: null } }, animations: { Idle: 1, Start: 1, Die: 0.8, Attack: 1 } };
  const DATA = { animations: [{ name: 'Idle' }, { name: 'Start' }, { name: 'Die' }, { name: 'Attack' }] };

  test('built while stunned without a stun clip: posed once at its idle clip\'s first frame, then held', async () => {
    let frame = 0;
    const ctx = fakeViewCtx(fake.P, {
      cam, frameNo: () => frame,
      renderer: { resolution: 1, render() {} },
      assets: { picture: () => null, image: async () => null, spineEntry: () => ENTRY, spine: { acquire: async () => DATA, release() {} } },
    });
    const v = new units.UnitView(ctx, { id: 1, side: 'ally', kind: 'chess', defId: 'char_x', tier: 3, x: 5, y: 10, maxHp: 1000, dir: 'RIGHT' });
    v.flags = 2;                                         // UF.STUNNED while the model loads
    await tick(); await tick();
    assert.equal(v.actor.frozen, true, 'no stun clip: the pose freezes');
    const posed = [];
    v.actor.spine.update = (dt) => posed.push(dt);
    for (let i = 0; i < 6; i++) { v.update(1 / 60, cam(), frame / 60); frame++; }
    assert.deepEqual(posed, [0], 'one pose at t = 0 of the clip on its track, never the setup pose');
    assert.equal(v.actor.spine.state.tracks[0].animation.name, 'Idle');
  });

  test('a skeleton without an Idle clip: the clip SpineActor idles on instead (its first) is its idle clip', async () => {
    const entry = { ...ENTRY, anims: { attack: { begin: null, loop: 'Attack', end: null } }, animations: { Attack: 1, Move: 1 } };
    const ctx = fakeViewCtx(fake.P, {
      cam, frameNo: () => 0,
      renderer: { resolution: 1, render() {} },
      assets: { picture: () => null, image: async () => null, spineEntry: () => entry, spine: { acquire: async () => ({ animations: [{ name: 'Attack' }, { name: 'Move' }] }), release() {} } },
    });
    const v = new units.UnitView(ctx, { id: 2, side: 'ally', kind: 'chess', defId: 'char_y', tier: 1, x: 5, y: 10, maxHp: 1000, dir: 'RIGHT' });
    await tick(); await tick();
    assert.equal(v.actor.spine.state.tracks[0].animation.name, 'Attack', 'SpineActor idles on the first clip');
    assert.equal(v._idleClip(), 'Attack');
    assert.deepEqual([...v._clipNames()], [['Attack', false]]);
  });

  test('a pen figure (lod idle) measures its idle clip only', async () => {
    const ctx = fakeViewCtx(fake.P, {
      cam, frameNo: () => 0,
      renderer: { resolution: 1, render() {} },
      assets: { picture: () => null, image: async () => null, spineEntry: () => ENTRY, spine: { acquire: async () => DATA, release() {} } },
    });
    const v = new units.UnitView(ctx, { id: 'e:0', side: 'enemy', kind: 'enemy', defId: 'enemy_x', tier: 1, x: 9, y: 15, maxHp: 1, facing: -1 }, { prep: true, lod: 'idle' });
    await tick(); await tick();
    assert.deepEqual([...v._clipNames()], [['Idle', false]]);
  });
});

// (fork) the per-frame sampling budget (render/app.js → spine.js clipBoundsBudget): the fixed 2.5 ms while frames come
// quickly, a share of a slow frame up to the cap, so a crowd's queued clips are measured in seconds, not minutes
test('clip-bounds budget: 2.5 ms on quick frames, a share of a slow frame, capped', () => {
  const { clipBoundsBudget, CLIP_BOUNDS_BUDGET_MS, CLIP_BOUNDS_SLOW_FRAME_MS, CLIP_BOUNDS_FRAME_SHARE, CLIP_BOUNDS_BUDGET_MAX_MS } = spine;
  for (const ms of [0, 8, 16.7, CLIP_BOUNDS_SLOW_FRAME_MS, NaN, undefined, -5]) assert.equal(clipBoundsBudget(ms), CLIP_BOUNDS_BUDGET_MS, String(ms));
  assert.equal(clipBoundsBudget(40), Math.max(CLIP_BOUNDS_BUDGET_MS, 40 * CLIP_BOUNDS_FRAME_SHARE));
  assert.ok(clipBoundsBudget(40) > CLIP_BOUNDS_BUDGET_MS && clipBoundsBudget(40) < 40, 'a slow frame gives more, never the whole frame');
  assert.equal(clipBoundsBudget(100), Math.min(CLIP_BOUNDS_BUDGET_MAX_MS, 100 * CLIP_BOUNDS_FRAME_SHARE));
  assert.equal(clipBoundsBudget(5000), CLIP_BOUNDS_BUDGET_MAX_MS, 'a resumed tab (one huge gap): the cap');
});

// (fork) the queue's order (spine.js promoteClipBounds): the skeleton the most waiting units need per clip left goes
// first, a clip in progress is finished first, and the boxes are the same whatever the order
test('clip-bounds queue: the skeleton most units wait for is measured first; same boxes', () => {
  const lone = skeleton(), crowd = skeleton();
  const actor = (data) => Object.assign(Object.create(spine.SpineActor.prototype), { spine: { spineData: data, skeleton: new rt.Skeleton(data), destroy() {} } });
  const one = actor(lone);
  assert.equal(one.clipBounds(['Wave', 'Still']), null, 'queued first, one unit');
  const many = [actor(crowd), actor(crowd), actor(crowd)];
  for (const a of many) assert.equal(a.clipBounds(['Still']), null, 'queued later, three units');
  assert.equal(spine.stepClipBounds(0), 1, 'one pose: the crowd\'s Still first');
  assert.ok(many[0].clipBounds(['Still']), 'the crowd is measured');
  assert.equal(one.clipBounds(['Wave', 'Still']), null, 'the lone unit still waits');
  while (spine.pendingClipBounds()) spine.stepClipBounds(0);
  near(one.clipBounds(['Wave', 'Still']).get('Wave'), [-50, -200, 425, 25], 'measured as in request order');
  for (const a of [one, ...many]) a.destroy();
});

// (fork) the time a sampling call spent (render/app.js leaves it out of the device's frame time, Dev 7 review #3)
test('clip-bounds sampling reports the time it spent; nothing queued costs nothing', () => {
  while (spine.pendingClipBounds()) spine.stepClipBounds(Infinity);
  spine.stepClipBounds(5);
  assert.equal(spine.clipBoundsSpentMs(), 0, 'an empty queue: 0 ms');
  spine.requestClipBounds(skeleton(), rt.Skeleton, ['Wave']);
  spine.stepClipBounds(0);
  const ms = spine.clipBoundsSpentMs();
  assert.ok(ms > 0 && ms < 1000, `one pose took ${ms} ms`);
  while (spine.pendingClipBounds()) spine.stepClipBounds(Infinity);
});
