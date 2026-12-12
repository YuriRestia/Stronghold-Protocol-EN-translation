// test/render/crowd-budget.test.js — (fork) the crowd rule of a big field that stays (crew-docs/ga-lag-proposal.md,
// fix 3): the official effects' crowd budget (render/vfx/system.js setCrowd: one-shots repeated on one unit within
// CROWD_MERGE_S merge, CROWD_PARTICLES cap). (Fixes 1 and 4, the impostor rules, went with the impostors, 2026-12-12.)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect } from '../../public/js/render/vfx/effect.js';
import { OfficialFx, CROWD_UNITS, CROWD_PARTICLES, CROWD_MERGE_S, MAX_PARTICLES } from '../../public/js/render/vfx/system.js';

// a one-shot hit spark: one burst emitter
const MAT = {
  name: 'm', shader: 'Torappu/Particles/Additive', passes: [{ blend: ['SrcAlpha', 'One', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
  queue: 'Transparent', keywords: [], floats: {}, colors: { _TintColor: [1, 1, 1, 1] }, textures: { _MainTex: { tex: 't', st: [1, 1, 0, 0] } },
};
function spark(key) {
  const pe = { class: 'ParticleEffect', enabled: true, fields: { _delayToPlay: 0, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 0, _rotateType: 0, _spawnLocation: 2, _holdByOwner: 0, _inactiveOnFinish: [] } };
  const nodes = [
    { id: 0, name: 'root', parent: null, children: [1], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [pe] },
    { id: 1, name: 'ps1', parent: 0, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1],
      particleSystem: { lengthInSec: 0.5, looping: false, prewarm: false, startDelay: 0, playOnAwake: true, simulationSpeed: 1, moveWithTransform: 0, scalingMode: 1,
        InitialModule: { startLifetime: 0.3, startSpeed: 0, startSize: 1, startColor: [1, 1, 1, 1], maxNumParticles: 100 },
        EmissionModule: { rateOverTime: 0, m_Bursts: [{ time: 0, countCurve: 2, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] } },
      particleSystemRenderer: { m_Enabled: true, renderMode: 'billboard', renderAlignment: 'view', materials: [0, null] }, behaviours: [] },
  ];
  return compileEffect({ format: 'fx-prefab', version: 1, key, nodes, materials: [MAT], clips: [], textures: ['t'], meshes: [], refs: [], stats: {} });
}

describe('official effects: the crowd budget (render/vfx/system.js)', () => {
  const DEFS = new Map([['hit_a', spark('hit_a')], ['hit_b', spark('hit_b')]]);
  const make = () => new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => ({ tilt: 30 }), tier: 'full',
    lib: { available: true, defs: DEFS, has: (k) => DEFS.has(k), def: (k) => DEFS.get(k) || null, load: async (k) => DEFS.get(k) || null } });
  const at = { pos: [0, 0, 0] };

  test('an ordinary field plays every hit, however close together', () => {
    const ofx = make(), v = { id: 1 };
    ofx.setCrowd(CROWD_UNITS);
    const a = ofx.spawn('hit_a', at, { owner: v }), b = ofx.spawn('hit_a', at, { owner: v });
    assert.ok(a && b && a !== b);
    assert.equal(ofx.effects.length, 2);
    assert.equal(ofx.stats().crowded, false);
  });

  test('a crowded field plays a one-shot once per unit within CROWD_MERGE_S; the first stands for the second', () => {
    const ofx = make(), v = { id: 1 }, w = { id: 2 };
    ofx.setCrowd(CROWD_UNITS + 1);
    const a = ofx.spawn('hit_a', at, { owner: v });
    assert.equal(ofx.spawn('hit_a', at, { owner: v }), a, 'the same hit on the same unit: merged (truthy, no procedural spark)');
    assert.notEqual(ofx.spawn('hit_a', at, { owner: w }), a, 'another unit: its own hit');
    assert.notEqual(ofx.spawn('hit_b', at, { owner: v }), a, 'another effect: its own');
    assert.notEqual(ofx.spawn('hit_a', at, { owner: v, important: true }), a, 'an important one never merges');
    assert.ok(ofx.spawn('hit_a', at, {}), 'no owner (a tile): never merged');
    assert.equal(ofx.merged, 1);
    ofx.update(CROWD_MERGE_S + 0.02);
    const c = ofx.spawn('hit_a', at, { owner: v });
    assert.ok(c && c !== a, 'past the window: a new hit');
    assert.equal(ofx.stats().merged, 1);
    ofx.setCrowd(10);
    assert.notEqual(ofx.spawn('hit_a', at, { owner: v }), c, 'the crowd thinned out: every hit again');
  });

  test('a crowded field starts no new one-shot past CROWD_PARTICLES; loops and important ones still start', () => {
    const ofx = make(), v = { id: 1 };
    ofx.particles = CROWD_PARTICLES.full;
    assert.ok(ofx.spawn('hit_a', at, { owner: v }), 'not crowded: the MAX_PARTICLES cap only');
    assert.ok(CROWD_PARTICLES.full < MAX_PARTICLES.full && CROWD_PARTICLES.lite < MAX_PARTICLES.lite);
    ofx.setCrowd(CROWD_UNITS + 1);
    const dropped = ofx.dropped;
    assert.equal(ofx.spawn('hit_b', at, { owner: v }), null);
    assert.equal(ofx.dropped, dropped + 1);
    assert.ok(ofx.spawn('hit_b', at, { owner: v, important: true }));
    assert.ok(ofx.spawn('hit_b', at, { owner: v, loop: true }));
  });
});
