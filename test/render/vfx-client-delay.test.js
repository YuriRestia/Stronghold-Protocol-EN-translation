// test/render/vfx-client-delay.test.js — (fork) Effect.holdParticles (render/vfx/effect.js): `_delayToPlay` as the client
// plays a ParticleEffect or a ProjectileEffect — OnBeforePlay stops and clears its own ParticleSystem (the first one depth
// first) at once and DoPlay plays it with its children after the delay, and runs the behaviours' OnPlay (OnPlayEmitter)
// then [src: official GameAssembly.dll (CN client of 2026-11-24) Effect._PlayInternal 0x12A5040, ParticleEffect.OnBeforePlay
// 0x12C95A0, ParticleEffect.DoPlay 0x12C8BB0, ProjectileEffect.OnBeforePlay 0x12EAD10, ProjectileEffect.DoPlay 0x12EABA0,
// Effect.DoPlay 0x12A0E50]: the rest of the effect (its Animator, meshes, other systems) runs from the start. Every battle
// effect plays so (system.js FxHandle; spawn `clientDelay: false` keeps the old whole-effect wait).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';
import { OfficialFx } from '../../public/js/render/vfx/system.js';
import { FX_BINDINGS, targetBound } from '../../public/js/render/vfx/skills.js';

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
function def(delay = 0.5, looping = false, { cls = 'ParticleEffect', extra = [], key = 'held' } = {}) {
  const fields = cls === 'ProjectileEffect'
    ? { _delayToPlay: delay, _delayToFinish: 0, _inactiveOnFinish: [], _inactiveOnHit: [] }
    : { _delayToPlay: delay, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 0, _rotateType: 0, _spawnLocation: 2, _holdByOwner: 0, _inactiveOnFinish: [] };
  const nodes = [
    node(0, 'root', null, [1], { behaviours: [{ class: cls, enabled: true, fields }, ...extra] }),
    node(1, 'static_offset', 0, [2, 4, 5]),
    node(2, 'main', 1, [3], ps(looping)),
    node(3, 'child', 2, [], ps(looping)),
    node(4, 'glow', 1, []),
    node(5, 'other', 1, [], ps(looping)),
  ];
  return compileEffect({ format: 'fx-prefab', version: 1, key, nodes, materials: [MAT], clips: [], textures: ['t'], meshes: [], refs: [], stats: {} });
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

test('a ProjectileEffect holds its main system the same way', () => {
  const fx = new Effect(def(0.5, false, { cls: 'ProjectileEffect' })).holdParticles();
  fx.update(0.1);
  assert.equal(fx.sys[5].playing, true);
  assert.equal(fx.sys[2].playing, false);
  fx.update(0.45);
  assert.equal(fx.sys[2].playing, true);
});

test('not held (spawn clientDelay: false): the whole effect waits _delayToPlay', () => {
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

function sys(defs) {
  const m = new Map(defs.map((d) => [d.key, d]));
  const lib = { available: true, defs: m, has: (k) => m.has(k), def: (k) => m.get(k) || null, load: async (k) => m.get(k) || null };
  return new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => null, lib, tier: 'full' });
}

test('every battle effect is held by default; clientDelay: false keeps the whole-effect wait', () => {
  const ofx = sys([def()]);
  const h = ofx.spawn('held', { pos: [0, 0, 0] }, {});
  assert.equal(h.effect.psWait, 0.5);
  assert.equal(h.effect.delay, 0);
  const w = ofx.spawn('held', { pos: [0, 0, 0] }, { clientDelay: false });
  assert.equal(w.effect.psWait, 0);
  assert.equal(w.effect.delay, 0.5);
});

test('an OnPlayEmitter of a delayed effect starts its effects as the delay ends (Effect.DoPlay → OnPlay)', () => {
  const emit = { class: 'OnPlayEmitter', enabled: true, fields: { _effects: ['kid'], _preDelay: 0 } };
  const ofx = sys([def(0.5, false, { extra: [emit], key: 'parent' }), def(0, false, { key: 'kid' })]);
  // OfficialFx.update takes at most 0.25 s a step: advance in 0.05 s steps
  const run = (o, s) => { for (let t = 0; t < s - 1e-9; t += 0.05) o.update(0.05); };
  const p = ofx.spawn('parent', { pos: [0, 0, 0] }, {});
  assert.equal(p.children.length, 0, 'nothing chained before the delay');
  run(ofx, 0.45);
  assert.equal(p.children.length, 0);
  run(ofx, 0.1);
  assert.deepEqual(p.children.map((c) => c.key), ['kid'], 'chained at 0.5 s');
  const now = sys([def(0, false, { extra: [emit], key: 'parent' }), def(0, false, { key: 'kid' })]).spawn('parent', { pos: [0, 0, 0] }, {});
  assert.equal(now.children.length, 1, 'no delay: at once, as before');
  const stopped = ofx.spawn('parent', { pos: [0, 0, 0] }, {});
  stopped.stop();
  run(ofx, 0.6);
  assert.equal(stopped.children.length, 0, 'stopped before its delay: never played');
});

test('an OnPlayEmitter with _preDelay emits that many battle seconds after its OnPlay', () => {
  const emit = { class: 'OnPlayEmitter', enabled: true, fields: { _effects: ['kid'], _preDelay: 0.4 } };
  // OfficialFx.update takes at most 0.25 s a step: advance in 0.05 s steps
  const run = (o, s) => { for (let t = 0; t < s - 1e-9; t += 0.05) o.update(0.05); };
  const ofx = sys([def(0, false, { extra: [emit], key: 'parent' }), def(0, false, { key: 'kid' })]);
  const p = ofx.spawn('parent', { pos: [0, 0, 0] }, {});
  run(ofx, 0.35);
  assert.equal(p.children.length, 0, 'still waiting at 0.35 s');
  run(ofx, 0.1);
  assert.deepEqual(p.children.map((c) => c.key), ['kid'], 'emitted at 0.4 s');
  const held = sys([def(0.5, false, { extra: [emit], key: 'parent' }), def(0, false, { key: 'kid' })]).spawn('parent', { pos: [0, 0, 0] }, {});
  run(held.sys, 0.85);
  assert.equal(held.children.length, 0, 'after the delay (0.5 s) its OnPlay starts the 0.4 s wait');
  run(held.sys, 0.1);
  assert.equal(held.children.length, 1, 'at 0.9 s');
});

test('_subFXDelayConfigs: the node is hidden at once and shown after delayTime, counted from the start', () => {
  const d = def(0.5, false, { key: 'sub' });
  const desc = d.desc;
  const pe = desc.nodes[0].behaviours[0];
  const withSub = compileEffect({ ...desc, nodes: desc.nodes.map((nd, i) => (i === 0
    ? { ...nd, behaviours: [{ ...pe, fields: { ...pe.fields, _subFXDelayConfigs: [{ transform: { node: 4, component: 'Transform' }, delayTime: 0.3 }, { transform: { node: 5, component: 'Transform' }, delayTime: 0 }] } }] }
    : nd)) });
  assert.equal(withSub.fxDelay.get(4), 0.3);
  assert.equal(withSub.fxDelay.has(5), false, 'a 0 s entry changes nothing');
  const fx = new Effect(withSub).holdParticles();
  fx.update(0.1);
  assert.equal(fx.hier[4], 0, 'hidden at first');
  fx.update(0.25);
  assert.equal(fx.hier[4], 1, 'shown 0.3 s after the start, before the 0.5 s _delayToPlay');
});

test('Mudrock S3 sleep: played scaled to the drawn body (BODY_SCALED_FX), the root and a Local-mode system alike', async () => {
  const { BODY_SCALED_FX, BODY_FX_SCALE, bodyScaled } = await import('../../public/js/render/vfx/wiring.js');
  const { UNIT } = await import('../../public/js/render/style.js');
  assert.ok(BODY_SCALED_FX.has('mudrok_skill_03_sleep'));
  // outfit twins count; a bone-followed sibling whose name extends a listed key does not
  assert.ok(bodyScaled('mudrok_skill_03_sleep_ambiencesynesthesia#2') && bodyScaled('mudrok_skill_03_buff_summer#6'));
  assert.ok(!bodyScaled('mudrok_skill_03_buff_02') && !bodyScaled('mudrok_skill_03_buff_02_wild#10'));
  assert.ok(!bodyScaled('mudrok_skill_03_range') && !bodyScaled('mudrok_attack_01_hit'), 'ground and hit-point effects keep their size');
  // Pramanix the Prerita's body effects, Lin's and Carnelian's talent shields, the shared defence bubble; bone-followed,
  // ground and skill-shield ones keep their size
  for (const k of ['sbell2_skill_03_buff_01', 'sbell2_idle', 'lin_buff_01', 'billro_beidong_buff_03', 'common_ignite_defense']) assert.ok(bodyScaled(k), k);
  // (fork) 空弦's S3 gold ring, every look of hers; her bone-followed S3 aura keeps its size
  for (const k of ['archet_buff_01_start', 'archet_buff_01_start_sale#14', 'archet_buff_01_start_shining#1']) assert.ok(bodyScaled(k), k);
  assert.ok(!bodyScaled('archet_skill_03_buff') && !bodyScaled('archet_skill_03_start'));
  assert.ok(!bodyScaled('sbell2_skill_03_buff_02') && !bodyScaled('sbell2_skill_03_range') && !bodyScaled('lin_skill_03_buff_01') && !bodyScaled('billro_skill_02_buff_01'));
  assert.ok(Math.abs(BODY_FX_SCALE - UNIT.modelScale / 0.0027) < 1e-12, 'our body ÷ the client\'s (1/320 ÷ 0.0027 = 1.157)');
  const nodes = [
    node(0, 'root', null, [1], { behaviours: [{ class: 'ParticleEffect', enabled: true, fields: { _delayToPlay: 0, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 1, _rotateType: 0, _spawnLocation: 1, _holdByOwner: 1, _inactiveOnFinish: [] } }] }),
    node(1, 'glow', 0, [], { pos: [0.5, 0.8, 0], ...ps(true) }),   // a Local-mode (scalingMode 1) system off the root
  ];
  const fx = new Effect(compileEffect({ format: 'fx-prefab', version: 1, key: 'body_test', nodes, materials: [MAT], clips: [], textures: ['t'], meshes: [], refs: [], stats: {} }));
  fx.place({ pos: [0, 0, 0], bodyScale: 2 });
  fx._matrices(true);
  const w = fx.world[1];
  // (the node data is float32: 1e-6)
  assert.ok(Math.abs(w[12] - 1) < 1e-6 && Math.abs(w[13] - 1.6) < 1e-6, `a child's offset doubles about the anchor: ${w[12]}, ${w[13]}`);
  assert.deepEqual(fx._frame(1).scale.map((v) => +v.toFixed(6)), [2, 2, 2], 'a Local-mode system\'s size takes the body scale too');
  fx.place({ pos: [0, 0, 0], bodyScale: 1 });
  fx._matrices(true);
  assert.ok(Math.abs(fx.world[1][12] - 0.5) < 1e-6, 'scale 1: as authored');
  assert.deepEqual(fx._frame(1).scale.map((v) => +v.toFixed(6)), [1, 1, 1]);
});

test('Mudrock S3: the kit\'s stone holds the sleep loop and ring until its rockfall, which plays the wake and the awake buff; none is a plan row', () => {
  const b = FX_BINDINGS.skchr_mudrok_3;
  // (Dev 138) the ring is the SleepAura's own Aura (the dormancy), the buff the Awake node's (from the wake, `awake` s)
  assert.deepEqual(b.stone.keys, ['mudrok_skill_03_sleep', 'mudrok_skill_03_range']);
  assert.equal(b.stone.hold, 'until');
  assert.equal(b.stone.until, 'rockfall');
  assert.deepEqual(b.rockfall.keys, ['mudrok_skill_03_awake', 'mudrok_skill_03_awake_02', 'mudrok_skill_03_buff']);
  assert.equal(b.rockfall.hold, 'awake', 'the buff for the record\'s awake seconds');
  assert.deepEqual([...targetBound('skchr_mudrok_3')].sort(), ['mudrok_skill_03_awake', 'mudrok_skill_03_awake_02',
    'mudrok_skill_03_buff', 'mudrok_skill_03_range', 'mudrok_skill_03_sleep']);
});

test('OnPlayEmitter child does not inherit bodyScale unless listed in BODY_SCALED_FX (sbell2_skill_03_buff_03)', async () => {
  const { BODY_FX_SCALE, bodyScaled } = await import('../../public/js/render/vfx/wiring.js');
  const childDef = def(0, true, { key: 'sbell2_skill_03_buff_03' });
  const parentDef = def(0, true, {
    key: 'sbell2_skill_03_buff_01',
    extra: [{ class: 'OnPlayEmitter', enabled: true, fields: { _effects: ['sbell2_skill_03_buff_03'], _preDelay: 0, _useSourceEffectPos: 0 } }],
  });
  const ofx = sys([parentDef, childDef]);
  ofx.bodyScaleOf = (k) => (bodyScaled(k) ? BODY_FX_SCALE : 1);
  const h = ofx.spawn('sbell2_skill_03_buff_01', { pos: [0, 0, 0], bodyScale: BODY_FX_SCALE }, {});
  assert.ok(h.effect);
  assert.equal(h.children.length, 1);
  assert.equal(h.placeArgs.bodyScale, BODY_FX_SCALE, 'parent keeps bodyScale');
  assert.equal(h.children[0].placeArgs.bodyScale, undefined, 'bone-mounted child drops inherited bodyScale');
});
