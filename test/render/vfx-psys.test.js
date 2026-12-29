// test/render/vfx-psys.test.js — the ParticleSystem interpreter of the official effects (render/vfx/psys.js,
// render/vfx/shapes.js, DESIGN §33.5): emission (rate over time, rate over distance, bursts with cycles / interval /
// probability, start delay, duration, looping, prewarm, the max-particles cap), shape sampling, forces / limit
// velocity, the scaling modes, birth / death sub-emitters and the per-particle trails.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compileSystem, PSys, setPrewarmSink } from '../../public/js/render/vfx/psys.js';
import { Shape } from '../../public/js/render/vfx/shapes.js';
import { Rng } from '../../public/js/render/vfx/rng.js';
import { mat4, mat4Trs, quatEuler } from '../../public/js/render/vfx/math.js';
import { sheetRect } from '../../public/js/render/vfx/geom.js';

const ID = { m: mat4(), scale: [1, 1, 1] };
const frameAt = (x, y, z, rot = [0, 0, 0, 1], s = [1, 1, 1]) => ({ m: mat4Trs([x, y, z], rot, s), scale: s });

/** A minimal ParticleSystem descriptor (Unity defaults, overridden by `o`). */
function sys(o = {}) {
  return {
    lengthInSec: 1, looping: false, prewarm: false, startDelay: 0, playOnAwake: true, simulationSpeed: 1, moveWithTransform: 0,
    scalingMode: 1, autoRandomSeed: false, randomSeed: 7,
    InitialModule: { startLifetime: 1, startSpeed: 0, startSize: 1, startColor: [1, 1, 1, 1], maxNumParticles: 1000, ...(o.I || {}) },
    EmissionModule: { rateOverTime: 0, rateOverDistance: 0, m_Bursts: [], ...(o.E || {}) },
    ...o.extra,
    ...(o.top || {}),
  };
}

function run(ps, seconds, frame = ID, dt = 1 / 60) {
  let born = 0;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) { const before = ps.count + ps.deaths; ps.update(dt, frame); born += ps.count + ps.deaths - before; }
  return born;
}

describe('emission', () => {
  test('rate over time emits rate × duration particles, then stops (non-looping)', () => {
    const ps = new PSys(compileSystem(sys({ E: { rateOverTime: 20 } })), {});
    ps.play(ID);
    const born = run(ps, 1.5);
    assert.ok(Math.abs(born - 20) <= 1, `born ${born}`);
    assert.equal(ps.emitting, false);
  });

  test('a particle starts when it was due: a full one-particle system is replaced in the step it dies (no gap)', () => {
    // Nightingale's Iakhu of Flows ring balls: max 1, life 2 s, rate 2 / s, simulation speed 0.1, prewarmed
    // [src: official fx.json char_179_cgbird_sightseer#1 node 21 'ball_01 (4)']; uneven frames as a Worker draws them.
    // An evenly spread birth (age 0 at the step's end) left the ball's successor refused while it still lived, and the
    // ball gone for 0.5 / 0.1 = 5 s; the engine dates each new particle by the accumulator (psys.js _emitSpan).
    const ps = new PSys(compileSystem(sys({ top: { looping: true, prewarm: true, simulationSpeed: 0.1 },
      I: { startLifetime: 2, maxNumParticles: 1 }, E: { rateOverTime: 2 } })), {});
    ps.play(ID);
    let s = 12345, t = 0, empty = 0;
    while (t < 60) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const dt = 1 / 144 + (s / 4294967296) * (1 / 50 - 1 / 144);
      ps.update(dt, ID); t += dt;
      if (ps.count === 0) empty += dt;
    }
    assert.equal(empty, 0, `the ball was gone for ${empty.toFixed(2)} s of 60`);
  });

  test('a particle born before a loop boundary inside a step lives through the rest of the step (no gap)', () => {
    // Nightingale's Iakhu of Flows gold bars (BG_xian/jinshu xian_01 …): loop 1 s, life 1 s, rate 1 / s, max 1,
    // prewarmed [src: official fx.json char_179_cgbird_sightseer#1 nodes 119–138]: every birth falls on a loop end
    const ps = new PSys(compileSystem(sys({ top: { looping: true, prewarm: true, lengthInSec: 1 },
      I: { startLifetime: 1, maxNumParticles: 1 }, E: { rateOverTime: 1 } })), {});
    ps.play(ID);
    let s = 777, t = 0, empty = 0;
    while (t < 60) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const dt = 1 / 144 + (s / 4294967296) * (1 / 50 - 1 / 144);
      ps.update(dt, ID); t += dt;
      if (ps.count === 0) empty += dt;
    }
    assert.equal(empty, 0, `the bar was gone for ${empty.toFixed(2)} s of 60`);
  });

  test('rate over time: the newest particle is acc / toEmit of the step old, the next one 1 / toEmit older', () => {
    const ps = new PSys(compileSystem(sys({ top: { looping: true }, I: { startLifetime: 10 }, E: { rateOverTime: 25 } })), {});
    ps.play(ID);
    ps.update(0.1, ID);   // toEmit 2.5: two particles, acc 0.5 left
    assert.equal(ps.count, 2);
    const ages = [...ps.age.subarray(0, 2)].sort((a, b) => a - b);
    assert.ok(Math.abs(ages[0] - 0.02) < 1e-6 && Math.abs(ages[1] - 0.06) < 1e-6, `ages ${ages}`);
  });

  // Texas the Omertosa's Il Segreto Della Notte balloons (qiqiu01 (1): fixed seed 881279541, a 2 × 4 sheet, one row
  // at random, frame 0.5 + random 0…0.9999) [src: official fx.json char_1028_texas2_epoque#36 node 13]; the expected
  // cells are the engine's rule (rng.js UnitySeeds / unityRand, read from UnityPlayer.dll) worked out apart from it
  const balloons = (rate) => compileSystem(sys({
    top: { looping: true, randomSeed: 881279541 }, I: { startLifetime: 10 }, E: { rateOverTime: rate },
    extra: { UVModule: { mode: 0, timeMode: 0, fps: 30, frameOverTime: { min: 0, max: 0.9999 }, startFrame: 0.5,
      tilesX: 2, tilesY: 4, animationType: 1, rowIndex: 0, cycles: 1, rowMode: 1, flipU: 0, flipV: 0 } },
  }));
  const cell = (def, ps, i) => { const r = sheetRect(def, ps, i, 0.5, [0, 0, 0, 0]); return [Math.round((1 - r[1]) / 0.25) - 1, Math.round(r[0] / 0.5)]; };

  test('a fixed-seed texture sheet shows the engine\'s sprites: one call\'s particles take the seed lanes in turn', () => {
    const def = balloons(60), ps = new PSys(def, {});
    ps.play(ID);
    ps.update(0.1, ID);   // one engine Update: one emission call of 6 particles (lanes 0–3, then 0–1 of the next draw)
    assert.equal(ps.count, 6);
    // (fork, 2026-12-13) a group of four advances every lane 4 times (seed, lifetime, size, rotation: rng.js
    // UnitySeeds), so the second group's seeds are the lanes' 5th draws, not their 2nd: particle 5 moved from [2, 0]
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => cell(def, ps, i)), [[0, 1], [3, 0], [0, 0], [3, 0], [1, 1], [0, 1]]);
  });

  test('(fork) a fixed-seed start rotation is the engine\'s, the same on every play (空弦 Publicity Strategy S3 swooshes)', () => {
    // archet_skill_03_start_shining#1 `moxing (1)`: seed 751454431, one particle, start rotation 0…2π (radians); the
    // engine's random is lane 0's 4th draw (seed, lifetime, size, rotation: rng.js UnitySeeds) = 0.3404 → 2.1388 rad
    const def = compileSystem(sys({ top: { randomSeed: 751454431 }, I: { startRotation: { min: 0, max: 6.283185 } },
      E: { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } }));
    const angles = [];
    for (let k = 0; k < 2; k++) { const ps = new PSys(def, {}); ps.play(ID); ps.update(1 / 30, ID); assert.equal(ps.count, 1); angles.push(ps.rz[0]); }
    assert.ok(Math.abs(angles[0] - 2.1388) < 1e-3, `rotation ${angles[0]}`);
    assert.equal(angles[1], angles[0], 'every play draws the same angle (before: our own hash, a new way each shot)');
  });

  test('a fixed-seed texture sheet: each emission call starts a new draw of the seed lanes', () => {
    const def = balloons(8), ps = new PSys(def, {});
    ps.play(ID);
    for (let k = 0; k < 3; k++) ps.update(0.125, ID);   // three Updates of one particle each: lane 0's seed draws 1, 5, 9
    assert.equal(ps.count, 3);
    // (fork, 2026-12-13) every group advances the lanes 4 times (rng.js UnitySeeds): the third particle moved from [3, 1]
    assert.deepEqual([0, 1, 2].map((i) => cell(def, ps, i)), [[0, 1], [1, 1], [3, 0]]);
  });

  test('a looping system keeps emitting; stopEmitting lets the particles finish', () => {
    const ps = new PSys(compileSystem(sys({ top: { looping: true }, E: { rateOverTime: 10 } })), {});
    ps.play(ID);
    const born = run(ps, 3);
    assert.ok(Math.abs(born - 30) <= 1, `born ${born}`);
    ps.stopEmitting();
    run(ps, 1.1);
    assert.equal(ps.count, 0);
    assert.equal(ps.alive, false);
  });

  test('bursts fire at their time, repeat by cycles and interval, and re-arm every loop', () => {
    const E = { m_Bursts: [{ time: 0.2, countCurve: 3, cycleCount: 2, repeatInterval: 0.1, probability: 1 }] };
    const one = new PSys(compileSystem(sys({ E })), {});
    one.play(ID);
    assert.equal(run(one, 0.15), 0);
    assert.equal(run(one, 0.07), 3);
    assert.equal(run(one, 0.1), 3);
    assert.equal(run(one, 1), 0);
    const loop = new PSys(compileSystem(sys({ top: { looping: true }, E })), {});
    loop.play(ID);
    assert.equal(run(loop, 3.05), 18); // 3 loops × 2 cycles × 3
  });

  test('a burst at time 0 fires on the first step; probability 0 never fires', () => {
    const a = new PSys(compileSystem(sys({ E: { m_Bursts: [{ time: 0, countCurve: { min: 4, max: 4 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } })), {});
    a.play(ID);
    assert.equal(run(a, 1 / 60), 4);
    const b = new PSys(compileSystem(sys({ E: { m_Bursts: [{ time: 0, countCurve: 4, cycleCount: 1, repeatInterval: 0.01, probability: 0 }] } })), {});
    b.play(ID);
    assert.equal(run(b, 0.5), 0);
  });

  test('the start delay holds the emission back', () => {
    const ps = new PSys(compileSystem(sys({ top: { startDelay: 0.5 }, E: { m_Bursts: [{ time: 0, countCurve: 2, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } })), {});
    ps.play(ID);
    assert.equal(run(ps, 0.45), 0);
    assert.equal(run(ps, 0.1), 2);
  });

  test('maxNumParticles caps the live particles; the emission multiplier scales counts', () => {
    const capped = new PSys(compileSystem(sys({ I: { maxNumParticles: 5, startLifetime: 10 }, E: { rateOverTime: 100 } })), {});
    capped.play(ID);
    run(capped, 1);
    assert.equal(capped.count, 5);
    const half = new PSys(compileSystem(sys({ E: { m_Bursts: [{ time: 0, countCurve: 10, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } })), { emission: 0.5 });
    half.play(ID);
    assert.equal(run(half, 0.1), 5);
  });

  test('a full system stops trying to spawn: 10,000,000/s capped at 1 (Civilight Eterna\'s Condolence flowers) stays cheap', () => {
    const ps = new PSys(compileSystem(sys({ top: { lengthInSec: 5, looping: true, prewarm: true }, I: { maxNumParticles: 1, startLifetime: 5 }, E: { rateOverTime: 10000000 } })), {});
    const t = performance.now();
    ps.play(ID);
    run(ps, 1);
    assert.equal(ps.count, 1);
    assert.ok(performance.now() - t < 100, `took ${(performance.now() - t).toFixed(0)} ms`);
  });

  test('prewarm starts a looping system full: its longest lifetime in whole loops (the client engine\'s rule)', () => {
    const ps = new PSys(compileSystem(sys({ top: { looping: true, prewarm: true, startDelay: 5 }, I: { startLifetime: 2 }, E: { rateOverTime: 10 } })), {});
    ps.play(ID);
    assert.ok(ps.count >= 19 && ps.count <= 21, `prewarmed ${ps.count}`);
    assert.equal(ps.delay, 0, 'no start delay with prewarm');
  });

  test('a prewarm handed to a sink and run in slices ends exactly as the one-loop prewarm (illustration staging)', () => {
    const def = compileSystem(sys({ top: { looping: true, prewarm: true, lengthInSec: 2 }, I: { startLifetime: 3, startSpeed: 2 }, E: { rateOverTime: 40 } }));
    const at = frameAt(1, 2, 0);
    const state = (ps) => { const o = { count: ps.count, time: ps.time }; for (const [k, v] of Object.entries(ps)) if (v instanceof Float32Array) o[k] = Array.from(v.subarray(0, ps.count)); return o; };
    // one loop: play, the owner's first step(0), then a real frame
    const a = new PSys(def, { seed: 7 });
    a.play(at); a.update(0, at); a.update(1 / 30, at);
    // sliced: the same calls, the prewarm deferred and run a few steps per slice
    const b = new PSys(def, { seed: 7 });
    const sunk = [];
    setPrewarmSink((s) => sunk.push(s));
    try { b.play(at); } finally { setPrewarmSink(null); }
    assert.deepEqual(sunk, [b]);
    assert.equal(b.count, 0, 'nothing simulated yet');
    b.update(0, frameAt(9, 9, 9));            // a zero update while pending waits for the prewarm…
    b.update(0, at);                          // …and the last one is applied after it
    let slices = 0;
    while (!b.prewarmStep(0)) slices++;       // a budget of 0: one step per slice
    assert.ok(slices > 10, `slices ${slices}`);
    b.update(1 / 30, at);
    assert.deepEqual(state(b), state(a));
  });

  test('a real update or a stop while a prewarm is pending finishes it first', () => {
    const def = compileSystem(sys({ top: { looping: true, prewarm: true }, I: { startLifetime: 2 }, E: { rateOverTime: 10 } }));
    const a = new PSys(def, { seed: 3 }); a.play(ID); a.update(0.1, ID);
    const b = new PSys(def, { seed: 3 });
    setPrewarmSink(() => {});
    try { b.play(ID); } finally { setPrewarmSink(null); }
    b.update(0.1, ID);
    assert.equal(b.count, a.count);
    const c = new PSys(def, { seed: 3 });
    setPrewarmSink(() => {});
    try { c.play(ID); } finally { setPrewarmSink(null); }
    c.stopEmitting();
    assert.ok(c.count >= 19, `prewarmed before the stop: ${c.count}`);
  });

  test('rate over distance emits per unit the emitter moves (none while it stands)', () => {
    const def = compileSystem(sys({ top: { looping: true, moveWithTransform: 1 }, I: { startLifetime: 5 }, E: { rateOverDistance: 4 } }));
    const ps = new PSys(def, {});
    ps.play(frameAt(0, 0, 0));
    run(ps, 0.5, frameAt(0, 0, 0));
    assert.equal(ps.count, 0);
    for (let i = 1; i <= 30; i++) ps.update(1 / 60, frameAt(i * 0.1, 0, 0)); // 3 units
    assert.ok(Math.abs(ps.count - 12) <= 1, `count ${ps.count}`);
    // spread along the path, not bunched at the emitter
    const xs = Array.from(ps.px.subarray(0, ps.count)).sort((a, b) => a - b);
    assert.ok(xs[xs.length - 1] - xs[0] > 2.4, `spread ${xs[0]}..${xs[xs.length - 1]}`);
  });
});

describe('simulation', () => {
  test('a world-space particle stays where it was born; a local one moves with the system', () => {
    const E = { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    const w = new PSys(compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 5 }, E })), {});
    w.play(frameAt(1, 2, 3));
    w.update(1 / 60, frameAt(1, 2, 3));
    w.update(1 / 60, frameAt(5, 2, 3));
    const pw = w.worldPos(0, [0, 0, 0]);
    assert.deepEqual(pw.map((v) => Math.round(v * 1000) / 1000), [1, 2, 3]);
    const l = new PSys(compileSystem(sys({ I: { startLifetime: 5 }, E })), {});
    l.play(frameAt(1, 2, 3));
    l.update(1 / 60, frameAt(1, 2, 3));
    l.update(1 / 60, frameAt(5, 2, 3));
    assert.equal(Math.round(l.worldPos(0, [0, 0, 0])[0] * 1000) / 1000, 5);
  });

  test('gravity pulls towards −y of the battle frame; limit velocity dampens the excess speed', () => {
    const E = { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    const g = new PSys(compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 5, gravityModifier: 1 }, E })), {});
    g.play(ID);
    run(g, 1);
    assert.ok(g.vy[0] < -9 && g.vy[0] > -10.5, `vy ${g.vy[0]}`);
    const lim = new PSys(compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 5, startSpeed: 10 }, E,
      extra: { ClampVelocityModule: { magnitude: 2, dampen: 1, separateAxis: false } } })), {});
    lim.play(ID);
    run(lim, 0.1);
    const sp = Math.hypot(lim.vx[0], lim.vy[0], lim.vz[0]);
    assert.ok(Math.abs(sp - 2) < 1e-3, `speed ${sp}`);
  });

  test('(fork) limit velocity: dampen is per 1/30 s, so a damped slide goes as far at any frame rate (Unity\'s ClampVelocityModule::Update)', () => {
    // a damped shot ring: velocity over lifetime x 3, limit 0, dampen 0.3, life 0.15 s
    const E = { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    const slide = (dt) => {
      const p = new PSys(compileSystem(sys({ I: { startLifetime: 5 }, E,
        extra: { VelocityModule: { x: 3, y: 0, z: 0, inWorldSpace: false }, ClampVelocityModule: { magnitude: 0, dampen: 0.3, separateAxis: false } } })), {});
      p.play(ID);
      run(p, 0.15, ID, dt);
      return p.px[0];
    };
    const at30 = slide(1 / 30), at60 = slide(1 / 60), at144 = slide(1 / 144);
    assert.ok(at30 > 0.1, `slides: ${at30}`);
    assert.ok(Math.abs(at60 - at30) < 0.03, `60 fps ${at60} as far as 30 fps ${at30}`);
    assert.ok(Math.abs(at144 - at30) < 0.04, `144 fps ${at144} as far as 30 fps ${at30}`);
  });

  test('scaling mode Local: the node scale sizes the particles; Shape: it does not', () => {
    const E = { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    const big = frameAt(0, 0, 0, [0, 0, 0, 1], [2, 2, 2]);
    const local = new PSys(compileSystem(sys({ I: { startSize: 0.5 }, E })), {});
    local.play(big); local.update(1 / 60, big);
    assert.equal(local.sx[0] * local.sizeScale(0), 1);
    // drawn at the scale as it is now (0.3.1): a node scaled down later shrinks the particles it holds
    const small = frameAt(0, 0, 0, [0, 0, 0, 1], [0.5, 0.5, 0.5]);
    local.update(1 / 60, small);
    assert.equal(local.sx[0] * local.sizeScale(0), 0.25);
    const shape = new PSys(compileSystem(sys({ top: { scalingMode: 2 }, I: { startSize: 0.5 }, E })), {});
    shape.play(big); shape.update(1 / 60, big);
    assert.equal(shape.sx[0] * shape.sizeScale(0), 0.5);
  });
});

describe('sub-emitters', () => {
  test('a death sub-emitter bursts where its parent dies, inheriting the colour', () => {
    const parent = compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 0.2, startSpeed: 5, startColor: [1, 0, 0, 1] },
      E: { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] },
      extra: { ShapeModule: { typeName: 'cone', angle: 0, radius: { value: 0 }, radiusThickness: 0 } } }));
    const child = compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 1, startColor: [0.5, 0.5, 0.5, 1] },
      E: { m_Bursts: [{ time: 0, countCurve: 3, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } }));
    const p = new PSys(parent, {});
    const c = new PSys(child, { sub: true });
    p.children = [{ sys: c, type: 2, props: 1, prob: 1 }];
    p.play(ID); c.play(ID);
    for (let i = 0; i < 9; i++) { p.update(1 / 60, ID); c.update(1 / 60, ID); }
    assert.equal(c.count, 0, 'nothing before the death');
    for (let i = 0; i < 15; i++) { p.update(1 / 60, ID); c.update(1 / 60, ID); }
    assert.equal(p.count, 0);
    assert.equal(c.count, 3);
    // born at the parent's last position: 5 units/s along +z for 0.2 s
    assert.ok(Math.abs(c.pz[0] - 1) < 0.15, `z ${c.pz[0]}`);
    assert.ok(Math.abs(c.cr[0] - 0.5) < 1e-6 && c.cg[0] === 0, 'colour × the parent colour');
  });

  test('a birth sub-emitter emits its rate over time along its living parent', () => {
    const parent = compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 1, startSpeed: 2 },
      E: { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } }));
    const child = compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 5 }, E: { rateOverTime: 30 } }));
    const p = new PSys(parent, {});
    const c = new PSys(child, { sub: true });
    p.children = [{ sys: c, type: 0, props: 0, prob: 1 }];
    p.play(ID); c.play(ID);
    for (let i = 0; i < 60; i++) { p.update(1 / 60, ID); c.update(1 / 60, ID); }
    assert.ok(c.count >= 27 && c.count <= 31, `count ${c.count}`);
    const zs = Array.from(c.pz.subarray(0, c.count));
    assert.ok(Math.max(...zs) - Math.min(...zs) > 1.5, 'a trail along the parent');
  });
});

describe('trails', () => {
  test('the trail module records points every minVertexDistance', () => {
    const ps = new PSys(compileSystem(sys({ top: { moveWithTransform: 1 }, I: { startLifetime: 2, startSpeed: 3 },
      E: { m_Bursts: [{ time: 0, countCurve: 1, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] },
      extra: { TrailModule: { mode: 0, ratio: 1, lifetime: 1, minVertexDistance: 0.25, worldSpace: true } } })), {});
    ps.play(ID);
    run(ps, 1);
    assert.equal(ps.count, 1);
    assert.ok(ps.trailLen[0] >= 10 && ps.trailLen[0] <= 13, `points ${ps.trailLen[0]}`);
  });
});

describe('shapes', () => {
  const rng = new Rng(3);
  const ctx = { time: 0, tau: 0, index: 0, count: 0 };
  const out = { px: 0, py: 0, pz: 0, dx: 0, dy: 0, dz: 1 };
  const many = (shape, n = 400) => Array.from({ length: n }, () => ({ ...shape.sample(rng, ctx, out) }));

  test('cone: the base edge emits at the cone angle; 90° is radial in the XY plane', () => {
    const s = new Shape({ typeName: 'cone', angle: 30, radius: { value: 1 }, radiusThickness: 0, arc: { value: 360 } });
    for (const p of many(s, 50)) {
      assert.ok(Math.abs(Math.hypot(p.px, p.py) - 1) < 1e-6 && p.pz === 0);
      assert.ok(Math.abs(Math.acos(p.dz) * 180 / Math.PI - 30) < 1e-3);
    }
    const flat = new Shape({ typeName: 'cone', angle: 90, radius: { value: 0.01 }, radiusThickness: 0, arc: { value: 360 } });
    for (const p of many(flat, 20)) assert.ok(Math.abs(p.dz) < 1e-6);
  });

  test('sphere / hemisphere: inside the radius band, radial directions, hemisphere opens along +Z', () => {
    const s = new Shape({ typeName: 'sphere', radius: { value: 2 }, radiusThickness: 0.5 });
    for (const p of many(s)) { const r = Math.hypot(p.px, p.py, p.pz); assert.ok(r >= 1 - 1e-9 && r <= 2 + 1e-9, `r ${r}`); }
    const h = new Shape({ typeName: 'hemisphere', radius: { value: 1 }, radiusThickness: 1 });
    for (const p of many(h)) assert.ok(p.pz >= 0 && p.dz >= 0);
  });

  test('circle and donut lie in the XY plane; box inside the scaled unit cube; edge along X', () => {
    const c = new Shape({ typeName: 'circle', radius: { value: 1 }, radiusThickness: 1, arc: { value: 90 } });
    for (const p of many(c)) { assert.equal(p.pz, 0); assert.ok(p.px >= -1e-9 && p.py >= -1e-9, 'inside the 90° arc'); }
    const d = new Shape({ typeName: 'donut', radius: { value: 1 }, donutRadius: 0.2, radiusThickness: 0 });
    for (const p of many(d)) {
      const ring = Math.hypot(p.px, p.py);
      assert.ok(Math.abs(Math.hypot(ring - 1, p.pz) - 0.2) < 1e-6);
    }
    const b = new Shape({ typeName: 'box', m_Scale: [2, 4, 0.5] });
    for (const p of many(b)) assert.ok(Math.abs(p.px) <= 1 && Math.abs(p.py) <= 2 && Math.abs(p.pz) <= 0.25);
    const e = new Shape({ typeName: 'singleSidedEdge', radius: { value: 3 } });
    for (const p of many(e)) { assert.ok(Math.abs(p.px) <= 3 && p.py === 0 && p.pz === 0); assert.equal(p.dy, 1); }
  });

  test("the shape's own transform rotates and moves the samples", () => {
    const s = new Shape({ typeName: 'cone', angle: 0, radius: { value: 0 }, radiusThickness: 0, m_Position: [1, 2, 3], m_Rotation: [0, 90, 0] });
    const p = s.sample(rng, ctx, out);
    assert.deepEqual([p.px, p.py, p.pz].map((v) => Math.round(v * 1e6) / 1e6), [1, 2, 3]);
    // +Z turned 90° about Y points along +X
    assert.ok(Math.abs(p.dx - 1) < 1e-6 && Math.abs(p.dz) < 1e-6);
  });

  test('mesh shapes emit from the triangles along their normals', () => {
    const mesh = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], submeshes: [[0, 1, 2]] };
    const s = new Shape({ typeName: 'mesh', placementMode: 2, m_Mesh: { mesh: 'm' } }, { mesh: () => mesh });
    for (const p of many(s, 100)) { assert.ok(p.px >= -1e-9 && p.py >= -1e-9 && p.px + p.py <= 1 + 1e-9 && p.pz === 0); assert.equal(p.dz, 1); }
  });

  test('mesh shapes with m_MeshSpawn Loop cycle sequentially through all 4 and 8 vertices', () => {
    const quad = {
      positions: [-1, -1, 0, -1, 1, 0, 1, 1, 0, 1, -1, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      submeshes: [[0, 1, 2, 0, 2, 3]],
    };
    const sq = new Shape(
      { typeName: 'mesh', placementMode: 0, m_MeshSpawn: { mode: 1, spread: 0, speed: 1 }, m_Mesh: { mesh: 'q' } },
      { mesh: () => quad },
    );
    const seen4 = [0, 0.25, 0.5, 0.75, 0.24999999, 0.99999999].map((time) => {
      const p = sq.sample(rng, { time, tau: 0, index: 0, count: 1 }, out);
      return `${p.px},${p.py}`;
    });
    assert.deepEqual(seen4, ['-1,-1', '-1,1', '1,1', '1,-1', '-1,1', '-1,-1']);

    const oct = {
      positions: [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0, 5, 0, 0, 6, 0, 0, 7, 0, 0],
      normals: new Array(24).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)),
      submeshes: [[0, 1, 2]],
    };
    const so = new Shape(
      { typeName: 'mesh', placementMode: 0, m_MeshSpawn: { mode: 1, spread: 0, speed: 1 }, m_Mesh: { mesh: 'o' } },
      { mesh: () => oct },
    );
    const seen8 = Array.from({ length: 8 }, (_, k) => so.sample(rng, { time: k / 8, tau: 0, index: 0, count: 1 }, out).px);
    assert.deepEqual(seen8, [0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('prewarmed PSys with Loop m_MeshSpawn fills every mesh corner vertex', () => {
    const corners = {
      positions: [-1, -1, 0, -1, 1, 0, 1, 1, 0, 1, -1, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      submeshes: [[0, 1, 2, 0, 2, 3]],
    };
    const ps = new PSys(
      compileSystem(sys({
        top: { lengthInSec: 1, looping: true, prewarm: true, simulationSpeed: 0.15 },
        E: { rateOverTime: 4 },
        extra: { ShapeModule: { type: 6, typeName: 'mesh', placementMode: 0, m_MeshSpawn: { mode: 1, spread: 0, speed: 1 }, m_Mesh: { mesh: 'c' } } },
      }), null, { mesh: () => corners }),
      {},
    );
    ps.play(ID);
    ps.update(1 / 60, ID);
    assert.equal(ps.count, 4);
    const occupied = new Set();
    for (let i = 0; i < ps.count; i++) occupied.add(`${ps.px[i]},${ps.py[i]}`);
    assert.deepEqual([...occupied].sort(), ['-1,-1', '-1,1', '1,-1', '1,1']);
  });

  test('the arc modes: BurstSpread spaces a burst evenly', () => {
    const s = new Shape({ typeName: 'circle', radius: { value: 1 }, radiusThickness: 0, arc: { value: 360, mode: 3 } });
    const angles = [0, 1, 2, 3].map((i) => { const p = s.sample(rng, { time: 0, tau: 0, index: i, count: 4 }, out); return Math.round(Math.atan2(p.py, p.px) * 180 / Math.PI); });
    assert.deepEqual(angles, [0, 90, 180, -90]);
  });

  test('quatEuler follows Unity (Z, then X, then Y)', () => {
    const q = quatEuler(90, 0, 0);
    assert.ok(Math.abs(q[0] - Math.SQRT1_2) < 1e-6 && Math.abs(q[3] - Math.SQRT1_2) < 1e-6);
  });
});
