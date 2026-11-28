// test/render/vfx-client-delay.test.js — (fork) Effect.holdParticles (render/vfx/effect.js): `_delayToPlay` as the client
// plays a ParticleEffect — ParticleEffect.OnBeforePlay stops and clears its own ParticleSystem (the first one depth
// first) at once and DoPlay plays it with its children after the delay [src: official GameAssembly.dll
// Effect._PlayInternal 0x12621E0, ParticleEffect.OnBeforePlay 0x1289230, ParticleEffect.DoPlay 0x1288840]: the rest of
// the effect (its Animator, meshes, other systems) runs from the start. Opt-in (spawn `clientDelay`), used for the Steam
// Knight's Boost heat (stmkgt_presure_buff_01: glow meshes on the root Animator, particles 0.5 s in).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';

const MAT = {
  name: 'm', shader: 'Torappu/Particles/Additive', passes: [{ blend: ['SrcAlpha', 'One', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
  queue: 'Transparent', keywords: [], floats: {}, colors: { _TintColor: [1, 1, 1, 1] }, textures: { _MainTex: { tex: 't', st: [1, 1, 0, 0] } },
};
const ps = (looping) => ({
  particleSystem: { lengthInSec: 1, looping, prewarm: false, startDelay: 0, playOnAwake: true, simulationSpeed: 1, moveWithTransform: 0, scalingMode: 1,
    InitialModule: { startLifetime: 1, startSpeed: 0, startSize: 1, startColor: [1, 1, 1, 1], maxNumParticles: 50 },
    EmissionModule: { rateOverTime: 10, m_Bursts: [] } },
  particleSystemRenderer: { m_Enabled: true, renderMode: 'billboard', renderAlignment: 'view', materials: [0, null] },
});
const node = (id, name, parent, children, extra = {}) => ({ id, name, parent, children, active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [], ...extra });

// root (delay 0.5) ─ static_offset ─ main (the first system) ─ child system
//                                  └ glow (a plain node: the meshes' place)
//                                  └ other (a system outside the main one)
function def(delay = 0.5, looping = false) {
  const pe = { class: 'ParticleEffect', enabled: true, fields: { _delayToPlay: delay, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 0, _rotateType: 0, _spawnLocation: 2, _holdByOwner: 0, _inactiveOnFinish: [] } };
  const nodes = [
    node(0, 'root', null, [1], { behaviours: [pe] }),
    node(1, 'static_offset', 0, [2, 4, 5]),
    node(2, 'main', 1, [3], ps(looping)),
    node(3, 'child', 2, [], ps(looping)),
    node(4, 'glow', 1, []),
    node(5, 'other', 1, [], ps(looping)),
  ];
  return compileEffect({ format: 'fx-prefab', version: 1, key: 'held', nodes, materials: [MAT], clips: [], textures: ['t'], meshes: [], refs: [], stats: {} });
}

test('the main system is the first one depth first, with the systems under it', () => {
  assert.deepEqual([...def().mainPs], [0, 0, 1, 1, 0, 0]);
});

test('held: the effect runs from the start, its main system and children start after _delayToPlay', () => {
  const fx = new Effect(def()).holdParticles();
  fx.update(0.1);
  assert.ok(fx.ctime >= 0, 'the content runs at once');
  assert.equal(fx.hier[4], 1, 'the glow node is shown at once');
  assert.equal(fx.sys[5].playing, true, 'a system outside the main one plays at once');
  assert.equal(fx.sys[2].playing, false, 'the main system waits');
  assert.equal(fx.sys[3].playing, false, 'its child waits with it');
  fx.update(0.3);
  assert.equal(fx.sys[2].playing, false, 'still waiting at 0.4 s');
  assert.equal(fx.state, 'play', 'a one-shot is not finished while its systems still have to start');
  fx.update(0.15);
  assert.equal(fx.sys[2].playing, true, 'the main system plays at 0.5 s');
  assert.equal(fx.sys[3].playing, true, 'with its child');
});

test('not held (every other effect): the whole effect waits _delayToPlay', () => {
  const fx = new Effect(def());
  fx.update(0.1);
  assert.ok(fx.ctime < 0, 'nothing runs before the delay');
  assert.equal(fx.sys[5].playing, false);
  fx.update(0.45);
  assert.equal(fx.sys[2].playing, true);
  assert.equal(fx.sys[5].playing, true);
});

test('holdParticles waits the delay at the playback speed, and does nothing with no delay', () => {
  const fx = new Effect(def()).holdParticles();
  fx.def.usePlaybackSpeed = false;
  fx.setPlayback(2, 1);
  fx.update(0.2);
  assert.equal(fx.sys[2].playing, false);
  fx.update(0.1);
  assert.equal(fx.sys[2].playing, true, 'a 0.5 s delay at 2× speed is 0.25 s');
  const none = new Effect(def(0)).holdParticles();
  none.update(0.05);
  assert.equal(none.sys[2].playing, true);
});

test('a held effect stopped before its delay starts no particles', () => {
  const fx = new Effect(def(0.5, true)).holdParticles();
  fx.update(0.1);
  fx.stop();
  fx.update(0.5);
  assert.equal(fx.sys[2].playing, false);
});
