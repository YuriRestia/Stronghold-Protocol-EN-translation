// test/render/crowd-budget.test.js — (fork) no crowd budget (2026-12-13, docs/history/0.3.4.md §37.127): a big field
// (an 80-enemy relay) plays every one-shot up to the tier caps (render/vfx/system.js MAX_EFFECTS / MAX_PARTICLES). The
// budget that merged a unit's repeated one-shots and stopped new ones at 1,200 particles past 60 units is gone.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect } from '../../public/js/render/vfx/effect.js';
import * as system from '../../public/js/render/vfx/system.js';

const { OfficialFx, MAX_PARTICLES } = system;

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

describe('official effects: no crowd budget (render/vfx/system.js)', () => {
  const DEFS = new Map([['hit_a', spark('hit_a')], ['hit_b', spark('hit_b')]]);
  const make = () => new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => ({ tilt: 30 }), tier: 'full',
    lib: { available: true, defs: DEFS, has: (k) => DEFS.has(k), def: (k) => DEFS.get(k) || null, load: async (k) => DEFS.get(k) || null } });
  const at = { pos: [0, 0, 0] };

  test('the budget is gone: no crowd switch, no crowd constants', () => {
    assert.equal(typeof OfficialFx.prototype.setCrowd, 'undefined');
    assert.equal(system.CROWD_UNITS, undefined);
    assert.equal(system.CROWD_PARTICLES, undefined);
  });

  test('every hit plays, the same one on the same unit at once included', () => {
    const ofx = make(), v = { id: 1 };
    const a = ofx.spawn('hit_a', at, { owner: v }), b = ofx.spawn('hit_a', at, { owner: v });
    assert.ok(a && b && a !== b);
    assert.equal(ofx.effects.length, 2);
  });

  test('a busy field (1,200 live particles, the old crowd cap) still starts new hits; the tier cap still holds', () => {
    const ofx = make(), v = { id: 1 };
    ofx.particles = 1200;
    assert.ok(ofx.spawn('hit_a', at, { owner: v }));
    ofx.particles = MAX_PARTICLES.full;
    const dropped = ofx.dropped;
    assert.equal(ofx.spawn('hit_b', at, { owner: v }), null, 'at MAX_PARTICLES a one-shot is dropped');
    assert.equal(ofx.dropped, dropped + 1);
    assert.ok(ofx.spawn('hit_b', at, { owner: v, important: true }), 'an important one still starts');
    assert.ok(ofx.spawn('hit_b', at, { owner: v, loop: true }), 'a loop still starts');
  });
});
