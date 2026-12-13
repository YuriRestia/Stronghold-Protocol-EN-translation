// test/render/camera-shake.test.js — (fork) the official battle camera shake (render/app/shake.js): DOTween's vector shake
// as the client's CameraController.ShakeCamera runs it, Bishop Quintus's two shakes, the camera moved in its own axes, and
// the field view putting it on the camera before anything is placed with it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILL_SHAKES, shakeOf, shakePath, shakeAt, CameraShake, moveCamera } from '../../public/js/render/app/shake.js';
import { Camera } from '../../public/js/render/projection.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
/** A fixed sequence standing for UnityEngine.Random. */
function seq(seed = 7) { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
const Q = SKILL_SHAKES.enemy_1521_dslily;

describe('(fork) the official camera shake', () => {
  test('Bishop Quintus: Rockfall (all forms) and Doom shake, his other skills do not', () => {
    const rec = { key: 'enemy_1521_dslily', skills: ['Tidewater', 'Rockfall', 'SummonTentac', 'TidewaterG1', 'RockfallG1', 'SummonTentacG1', 'TidewaterG2', 'RockfallG2', 'SummonTentacG2', 'Doom'].map(prefabKey => ({ prefabKey })) };
    assert.equal(shakeOf(rec, 1), Q.rockfall);
    assert.equal(shakeOf(rec, 4), Q.rockfall);
    assert.equal(shakeOf(rec, 7), Q.rockfall);
    assert.equal(shakeOf(rec, 9), Q.doom);
    for (const s of [0, 2, 3, 5, 6, 8]) assert.equal(shakeOf(rec, s), null, `slot ${s}`);
    assert.equal(shakeOf({ key: 'enemy_x', skills: [{ prefabKey: 'Rockfall' }] }, 0), null, 'another enemy');
    assert.equal(shakeOf(null, 0), null);
    assert.deepEqual([Q.rockfall.duration, ...Q.rockfall.strength, Q.rockfall.vibrato, Q.rockfall.randomness], [1, 0.05, 0.15, 0, 25, 0.15]);
    assert.deepEqual([Q.doom.duration, ...Q.doom.strength, Q.doom.vibrato, Q.doom.randomness], [5, 0.1, 0.1, 0, 25, 0.15]);
  });

  test('the path: vibrato · duration waypoints, alternating, shrinking, slower toward the end, back at the start', () => {
    const p = shakePath(Q.rockfall, seq());
    assert.equal(p.pts.length, 25);
    near(p.ends.at(-1), 1, 1e-9, 'the segments sum to the duration');
    assert.deepEqual(p.pts.at(-1), [0, 0, 0], 'the last waypoint is the start');
    const mag0 = Math.hypot(0.05, 0.15, 0), step = mag0 / 25;
    for (let i = 0; i < 24; i++) {
      const [x, y, z] = p.pts[i];
      near(Math.hypot(x, y, z), mag0 - i * step, 1e-9, `waypoint ${i}'s size`);
      assert.ok(z === 0, 'no move along the view (strength z 0)');
      if (i > 0) assert.ok(x * p.pts[i - 1][0] + y * p.pts[i - 1][1] < 0, `waypoint ${i} turns back`);
    }
    for (let i = 1; i < 25; i++) assert.ok(p.ends[i] - p.ends[i - 1] > p.ends[0] - 1e-12, 'later segments last longer');
    assert.equal(shakePath(Q.doom, seq()).pts.length, 125);
  });

  test('the offset runs linearly through the waypoints and ends at zero', () => {
    const p = shakePath(Q.rockfall, seq(3));
    assert.deepEqual(shakeAt(p, 0), [0, 0, 0]);
    const a = shakeAt(p, p.ends[0]);
    p.pts[0].forEach((v, k) => near(a[k], v, 1e-12, 'the first waypoint'));
    const m = shakeAt(p, (p.ends[0] + p.ends[1]) / 2);
    p.pts[0].forEach((v, k) => near(m[k], (v + p.pts[1][k]) / 2, 1e-12, 'halfway'));
    const sh = new CameraShake(seq(3));
    sh.start(Q.rockfall, 10);
    assert.ok(sh.offset(10.5));
    assert.equal(sh.offset(11), null, 'over after its duration');
    assert.equal(sh.active, false);
    sh.start(Q.rockfall, 20); sh.start(Q.doom, 20.4);
    assert.ok(sh.offset(22), 'a new shake replaces the running one');
  });

  test('the camera moves in its own axes and comes back exactly', () => {
    const cam = new Camera({ tx: 10, ty: 9, tilt: 30, dist: 12, scale: 60, cx: 400, cy: 300 });
    const p0 = cam.project(7, 11, 0.4), q0 = cam.project(12, 6, 0);
    moveCamera(cam, [0.1, 0, 0]);
    const p1 = cam.project(7, 11, 0.4), q1 = cam.project(12, 6, 0);
    near(p1.y, p0.y, 1e-9, 'a move right leaves the heights');
    near(p0.x - p1.x, 0.1 * p0.s, 1e-9, 'and shifts the picture left by the move');
    near(q0.x - q1.x, 0.1 * q0.s, 1e-9, 'at every depth');
    moveCamera(cam, [0.1, 0, 0], -1);
    moveCamera(cam, [0, 0.15, 0]);
    const p2 = cam.project(7, 11, 0.4);
    near(p2.x, p0.x, 1e-9, 'a move up leaves x');
    near(p2.depth, p0.depth, 1e-9, 'and the depth (it is across the view)');
    near(p2.y - p0.y, 0.15 * p0.s, 1e-9, 'and lowers the picture by the move');
    moveCamera(cam, [0, 0.15, 0], -1);
    for (const k of ['tx', 'ty', 'tz']) near(cam[k], { tx: 10, ty: 9, tz: 0 }[k], 1e-12, `${k} back`);
  });

  test('render/app.js shakes the camera right after its flight step, before the board is drawn with it', () => {
    const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/js/render/app.js'), 'utf8');
    const fb = src.slice(src.indexOf('function frameBody(now)'));
    const off = fb.indexOf('moveCamera(cam, shakeOn.o, -1)'), step = fb.indexOf('stepCamera(now)'), on = fb.indexOf('moveCamera(cam, o)'), board = fb.indexOf('board3d.render(cam, clock)');
    assert.ok(off > 0 && off < step && step < on && on < board, 'off, the flight, on, then the board');
    assert.match(src, /case 'cast':[\s\S]{0,700}shakeOf\(ctx\.lookupDef\(v\.info\), e\[2\] \| 0\)/, 'a cast starts its skill\'s shake');
  });
});
