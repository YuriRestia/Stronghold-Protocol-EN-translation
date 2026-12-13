// test/render/vfx-trail-only.test.js — (fork, 2026-12-13) a ParticleSystemRenderer in render mode None (5) draws no
// particles but still draws its TrailModule's trails with `materials[1]` (Unity ScriptReference
// ParticleSystemRenderMode.None: "Do not render particles", for the Trails or Lights modules). Rockrock's attack bolt
// rockr_attack_trail_01 is two such systems (shandian_tuowei); render/vfx/effect.js gather skipped their trails with
// their particles, so the bolt flew invisible (440 extracted prefabs have one).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';

const MAT = (name) => ({
  name, shader: 'Torappu/Particles/Additive', passes: [{ blend: ['SrcAlpha', 'One', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
  queue: 'Transparent', keywords: [], floats: {}, colors: { _TintColor: [1, 1, 1, 1] }, textures: { _MainTex: { tex: 't', st: [1, 1, 0, 0] } },
});

/** One looping emitter with a ribbon TrailModule, drawn by a renderer of `renderMode`. */
function trailFx(renderMode) {
  const pe = { class: 'ParticleEffect', enabled: true, fields: { _delayToPlay: 0, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 1, _rotateType: 0, _spawnLocation: 2, _holdByOwner: 0, _inactiveOnFinish: [] } };
  const nodes = [
    { id: 0, name: 'root', parent: null, children: [1], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [pe] },
    { id: 1, name: 'shandian_tuowei', parent: 0, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1],
      particleSystem: { lengthInSec: 1, looping: true, prewarm: false, startDelay: 0, playOnAwake: true, simulationSpeed: 1, moveWithTransform: 1, scalingMode: 1,
        InitialModule: { startLifetime: 0.5, startSpeed: 2, startSize: 0.01, startColor: [1, 1, 1, 1], maxNumParticles: 100 },
        EmissionModule: { rateOverTime: 30, rateOverDistance: 0, m_Bursts: [] },
        TrailModule: { mode: 1, ratio: 1, lifetime: 1, minVertexDistance: 0.1, textureMode: 1, ribbonCount: 1, worldSpace: false, dieWithParticles: true,
          sizeAffectsWidth: false, inheritParticleColor: false, colorOverLifetime: [1, 1, 1, 1], widthOverTrail: 0.45, colorOverTrail: [1, 1, 1, 1] } },
      particleSystemRenderer: { m_Enabled: true, renderMode, renderAlignment: 'view', materials: [0, 1] }, behaviours: [] },
  ];
  return compileEffect({ format: 'fx-prefab', version: 1, key: `trail_${renderMode}`, nodes, materials: [MAT('p'), MAT('trail')], clips: [], textures: ['t'], meshes: [], refs: [], stats: {} });
}

const parts = (renderMode) => {
  const fx = new Effect(trailFx(renderMode), { seed: 1 });
  for (let i = 0; i < 6; i++) fx.update(1 / 30);
  const out = [];
  fx.gather({ pos: [0, 0, -10] }, (e) => out.push(e.part));
  return out;
};

describe('official effects: a trail-only particle system (render mode None)', () => {
  test('its trails are drawn, its particles are not', () => {
    assert.deepEqual(parts('none'), ['trailmod']);
  });
  test('a billboard renderer draws both, as before', () => {
    assert.deepEqual(parts('billboard').sort(), ['ps', 'trailmod']);
  });
});
