// (fork) The official MainMixer (public/js/audioMixer.js): its tree and levels, the routing of every sound to its bank's
// group (manifest), the sliders on the control groups and the voice duck on FX_Battle_Normal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AudioMixer, COMP_RATIO, MIXER_GROUPS, MIXER_COMPRESSORS, MIXER_SNAPSHOTS, createReverbImpulse, dbToGain, duckReduction, groupGain, VOICE_DUCK, MONO_3D_DB, spatialGain } from '../../public/js/audioMixer.js';
import { bankPool } from '../../tools/assets/audio.mjs';
import { AudioManager, SNAPSHOT_HOOKS } from '../../public/js/audio.js';

const manifest = JSON.parse(readFileSync(new URL('../../data/assets.json', import.meta.url), 'utf8'));

function fakeCtx() {
  const nodes = [];
  class Param {
    constructor(v = 1) { this.value = v; }
    setTargetAtTime(v) { this.value = v; }
    setValueAtTime(v) { this.value = v; }
    linearRampToValueAtTime(v) { this.value = v; }
    exponentialRampToValueAtTime(v) { this.value = v; }
    cancelScheduledValues() {}
  }
  class Node { constructor(kind) { this.kind = kind; this.to = []; nodes.push(this); } connect(n) { this.to.push(n); } disconnect() { this.to = []; } }
  return {
    nodes, currentTime: 0, sampleRate: 48000, state: 'running', destination: new Node('dest'),
    createGain() { const n = new Node('gain'); n.gain = new Param(); return n; },
    createDynamicsCompressor() { const n = new Node('comp'); for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param(0); return n; },
    createBiquadFilter() { const n = new Node('biquad'); n.type = 'lowpass'; n.frequency = new Param(22000); n.Q = new Param(1); return n; },
    createConvolver() { const n = new Node('convolver'); n.normalize = true; n.buffer = null; return n; },
    createDelay() { const n = new Node('delay'); n.delayTime = new Param(0); return n; },
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { duration: length / sampleRate, sampleRate, length, numberOfChannels: channels, getChannelData: (c) => data[c] };
    },
    createAnalyser() { const n = new Node('analyser'); n.fftSize = 1024; n.getFloatTimeDomainData = (b) => b.fill(n.level ?? 0); return n; },
    createStereoPanner() { const n = new Node('panner'); n.pan = new Param(0); return n; },
    createBufferSource() { const n = new Node('src'); n.playbackRate = new Param(); n.start = () => {}; n.stop = () => {}; return n; },
  };
}

/** Sum of the gains (dB) from `node` to the destination along the first connection of each node. */
function pathDb(node, dest) {
  let db = 0, n = node;
  for (let i = 0; i < 50 && n !== dest; i++) {
    if (n.kind === 'gain') db += 20 * Math.log10(n.gain.value);
    n = n.to[0];
  }
  assert.equal(n, dest, 'reaches the destination');
  return db;
}

test('the tree: every parent before its children, the official Default levels on the paths', () => {
  const seen = new Set();
  for (const [name, [parent]] of Object.entries(MIXER_GROUPS)) { if (parent) assert.ok(seen.has(parent), name); seen.add(name); }
  const ctx = fakeCtx();
  const m = new AudioMixer(ctx, ctx.destination);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${a} ≈ ${b}`);
  // path totals of the extracted mixer (memory: official-audio-mixer), master +0.14 included
  near(pathDb(m.input('Music'), ctx.destination), 0.14 - 7.67);
  near(pathDb(m.input('Voice'), ctx.destination), 0.14 - 0.33);
  near(pathDb(m.input('Battle_P_NImp'), ctx.destination), 0.14 - 3.28 - 1.76 - 4.56);
  near(pathDb(m.input('Battle_UI_Boost'), ctx.destination), 0.14 - 3.28 - 3.18 + 2.85);
  near(pathDb(m.input('Battle_P_SAtk'), ctx.destination), 0.14 - 3.28 - 0.70 - 3.51);
  near(pathDb(m.input('UI'), ctx.destination), 0.14 - 3.85);
  // the compressors sit on their groups with the client's thresholds and near-brickwall ratio (20:1, hard knee)
  assert.equal(COMP_RATIO, 20);
  for (const [g, c] of Object.entries(MIXER_COMPRESSORS)) {
    const comp = m.groups.get(g).comp;
    assert.equal(comp.kind, 'comp', g);
    assert.equal(comp.threshold.value, c.threshold);
    assert.equal(comp.ratio.value, 20, `${g} hard-clamp ratio`);
    assert.equal(comp.knee.value, 0, `${g} hard knee`);
  }
  // cumulative bus gains match pathDb and rank Battle_E_NAtk < ... < Battle_UI_Boost
  assert.ok(Math.abs(20 * Math.log10(groupGain('Battle_P_NImp')) - (0.14 - 3.28 - 1.76 - 4.56)) < 1e-9);
  assert.ok(groupGain('Battle_E_NAtk') < groupGain('Battle_E_NImp'));
  assert.ok(groupGain('Battle_E_NImp') < groupGain('Battle_P_NAtk'));
  assert.ok(groupGain('Battle_P_NAtk') < groupGain('Battle_P_SAtk'));
  assert.ok(groupGain('Battle_P_SAtk') < groupGain('Battle_Skill_Important'));
  assert.ok(groupGain('Battle_Skill_Important') < groupGain('Battle_UI_Boost'));
  assert.equal(groupGain('MissingGroup'), groupGain('FX_Battle_Normal'));
  // an unknown / missing group falls back (battle: FX_Battle_Normal)
  assert.equal(m.input('Nope'), m.input('FX_Battle_Normal'));
  assert.equal(m.input(null, 'UI'), m.input('UI'));
});

test('the voice duck: a line louder than −16.5 dB pushes the normal battle sounds down; none = no reduction', () => {
  assert.equal(duckReduction(-Infinity), 0);
  assert.equal(duckReduction(-30), 0);
  assert.ok(duckReduction(-16.5) > 0, 'inside the soft knee');
  const r = duckReduction(-6);
  assert.ok(Math.abs(r - 10.5 * (1 - 1 / VOICE_DUCK.ratio) * VOICE_DUCK.mix) < 1e-9);
  const ctx = fakeCtx();
  const m = new AudioMixer(ctx, ctx.destination);
  m.analyser.level = 0.5; // ≈ −6 dB RMS
  m.voiceStart(); m._duckTick();
  assert.ok(Math.abs(m.groups.get('FX_Battle_Normal').duck.gain.value - dbToGain(-duckReduction(20 * Math.log10(0.5)))) < 1e-6);
  m.voiceEnd(); m._duckTick();
  assert.equal(m.groups.get('FX_Battle_Normal').duck.gain.value, 1, 'back up once no line plays');
  assert.equal(m.duckTimer, null, 'stops polling');
  m.dispose();
});

test('every group the manifest names exists in the tree; 丰川祥子\'s banks on their official groups', () => {
  const s = manifest.audio.sfx;
  const names = new Set([...Object.values(s.pools).map((p) => p.group), ...Object.values(s.groups.ui), ...Object.values(s.groups.battle)]);
  for (const u of Object.values(s.units)) for (const g of [...Object.values(u.groups || {}), ...Object.values(u.skillGroups || {})]) names.add(g);
  for (const g of names) if (g) assert.ok(MIXER_GROUPS[g], g);
  const u = s.units.char_4182_oblvns;
  assert.equal(s.pools[u.notes.attack.hitPool].group, 'Battle_P_NImp');
  assert.equal(s.pools[u.notes.talent.bornPool].group, 'Battle_P_NAtk');
  assert.equal(s.pools[u.notes.s3_phy.hitPool].group, 'Battle_P_SImp');
  assert.equal(s.pools[u.stings[0].pool].group, 'Battle_P_SAtk');
  assert.equal(s.pools[u.stings[1].pool].group, 'Battle_UI_Boost');
  assert.equal(s.pools[u.stings[2].pool].group, 'Battle_UI_Boost');
  assert.equal(u.stings[2].loopGroup, 'Battle_P_SAtk');
  assert.equal(s.groups.battle.deploy, 'Battle_UI_Important');
  assert.equal(s.groups.battle.enemyHit, 'Battle_E_NImp');
});

test('AudioManager: the sliders drive the control groups; a sound connects to its bank\'s group', async () => {
  const ctx = fakeCtx();
  const win = { AudioContext: function () { return ctx; }, document: { hidden: false, addEventListener() {} }, addEventListener() {}, removeEventListener() {} };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  ctx.decodeAudioData = (ab, ok) => ok({ duration: 0.5 });
  ctx.resume = () => Promise.resolve();
  try {
    const a = new AudioManager({ win, getManifest: () => manifest, random: () => 0.5 });
    a._unlock();
    a.setVolumes({ bgm: 0.5, sfx: 0.5, voice: 1 });
    assert.equal(a.mixer.groups.get('Music_Control').in.gain.value, 0.5);
    assert.equal(a.mixer.groups.get('FX_Battle_Control').in.gain.value, 0.5);
    assert.equal(a.mixer.groups.get('FX_UI_Control').in.gain.value, 0.5);
    assert.equal(a.mixer.groups.get('Voice_Control').in.gain.value, 1);
    const u = manifest.audio.sfx.units.char_4182_oblvns;
    a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4182_oblvns', defId: 'char_4182_oblvns', skillIndex: 0 }]);
    a.handleBattleEvents([['fx', 'note', 0, 0, { owner: 1, look: 'attack', on: 'hit' }]]);
    a.sfx('buy');
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const into = (g) => ctx.nodes.filter((n) => (n.kind === 'gain' || n.kind === 'panner') && n.to.includes(a.mixer.input(g)));
    assert.equal(into('Battle_P_NImp').length, 1, 'her note hit on Battle_P_NImp');
    assert.equal(into('Battle_UI_Important').length, 1, 'the buy cue on its bank\'s Battle_UI_Important');
    assert.ok(typeof u.notes.attack.hit === 'string');
    a.mixer.dispose();
  } finally { globalThis.fetch = origFetch; }
});

test('3D spatial banks route via StereoPannerNode (MONO_3D_DB = 0); 2D banks bypass StereoPannerNode', async () => {
  assert.equal(MONO_3D_DB, 0);
  assert.equal(spatialGain(true, 1), 1);
  assert.equal(spatialGain(true, 2), 1);
  assert.equal(spatialGain(false, 1), 1);
  assert.equal(spatialGain(undefined, 1), 1);
  const s = (is2D) => ({ asset: 'Audio/Sound_Beta_2/Player/p_atk/x', is2D, minPitch: 1, maxPitch: 1, delay: 0 });
  assert.equal(bankPool({ name: 'a', sounds: [s(false)] }).spatial, true);
  assert.equal(bankPool({ name: 'b', sounds: [s(true)] }).spatial, undefined);
  const P = manifest.audio.sfx.pools;
  assert.equal(P['battle.ON_PROJECTILE_HIT.projectile_chr_oblvns'].spatial, true);
  assert.equal(P['battle.ON_ABILITY_ON.char_4182_oblvns.attack.0.1'].spatial, true);
  assert.equal(P['battle.ON_CUSTOM_TRIGGER.skchr_oblvns_3[start]'].spatial, undefined);

  const ctx = fakeCtx();
  const win = { AudioContext: function () { return ctx; }, document: { hidden: false, addEventListener() {} }, addEventListener() {}, removeEventListener() {} };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  ctx.decodeAudioData = (ab, ok) => ok({ duration: 0.5, numberOfChannels: 1 });
  ctx.resume = () => Promise.resolve();
  try {
    const a = new AudioManager({ win, getManifest: () => manifest, random: () => 0.5 });
    a._unlock();
    a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4182_oblvns', defId: 'char_4182_oblvns', skillIndex: 2 }]);
    a.setBattleView({ pos: (id) => (id === 1 ? { x: 8, y: 10 } : null), pan: (x) => (x - 5) / 5, rate: () => 1 });
    // Center (pan = 0) still attaches StereoPannerNode so mono gets W3C −3.01 dB center law without double trim
    a.handleBattleEvents([['fx', 'note', 5, 10, { owner: 1, look: 'attack', on: 'hit' }]]);
    // 2D sting bypasses StereoPannerNode
    a.handleBattleEvents([['skill', 1, 1, { sting: true }]]);
    // Pooled attack from unit at x = 8 -> pan = 0.6
    a.handleBattleEvents([['atk', 1, 9, 'none']]);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const panners = ctx.nodes.filter((n) => n.kind === 'panner');
    assert.equal(panners.length, 2, 'spatial note + spatial attack attach StereoPannerNode; 2D sting bypasses');
    assert.ok(panners.some((p) => p.pan.value === 0), 'center note still uses StereoPannerNode at pan = 0');
    assert.ok(panners.some((p) => Math.abs(p.pan.value - 0.6) < 1e-9), 'attack pans to unit board coordinate');
    a.mixer.dispose();
  } finally { globalThis.fetch = origFetch; }
});

test('no custom song ducking: Fever keeps official MainMixer levels unchanged across battle and music groups', () => {
  const ctx = fakeCtx();
  const m = new AudioMixer(ctx, ctx.destination);
  const hit = m.input('Battle_P_NImp'), sAtk = m.input('Battle_P_SAtk'), boost = m.input('Battle_UI_Boost'), music = m.input('Music');
  assert.deepEqual(
    [hit, sAtk, boost, music].map((n) => Number(pathDb(n, ctx.destination).toFixed(2))),
    [
      Number((0.14 - 3.28 - 1.76 - 4.56).toFixed(2)),
      Number((0.14 - 3.28 - 0.70 - 3.51).toFixed(2)),
      Number((0.14 - 3.28 - 3.18 + 2.85).toFixed(2)),
      Number((0.14 - 7.67).toFixed(2)),
    ],
  );
  assert.equal(m.songInput, undefined);
  assert.equal(m.songStart, undefined);
  m.dispose();
});

test('AllLowpass_Reverb snapshot ramps lowpasses, unit-energy 5.7 s stereo reverb, gains and compressor thresholds without touching sliders', () => {
  const ctx = fakeCtx();
  const m = new AudioMixer(ctx, ctx.destination);
  m.controls('bgm')[0].gain.value = 0.5;
  m.controls('voice')[0].gain.value = 0.6;
  for (const g of m.controls('sfx')) g.gain.value = 0.4;

  const ir = createReverbImpulse(ctx, MIXER_SNAPSHOTS.AllLowpass_Reverb);
  assert.equal(ir.numberOfChannels, 2);
  assert.equal(ir.length, Math.ceil(48000 * 5.7));
  let energy0 = 0;
  for (const s of ir.getChannelData(0)) energy0 += s * s;
  assert.ok(Math.abs(energy0 - 1) < 1e-4, `deterministic IR normalized to unit energy: ${energy0}`);

  m.transitionToSnapshot('AllLowpass_Reverb', 0.1);
  assert.equal(m.snapshot, 'AllLowpass_Reverb');
  const battle = m.groups.get('BattleGameSound');
  const music = m.groups.get('Music');
  assert.equal(battle.lowpass.frequency.value, 556);
  assert.equal(music.lowpass.frequency.value, 5000);
  assert.ok(Math.abs(battle.reverbDry.gain.value - dbToGain(-66.96)) < 1e-6);
  assert.ok(Math.abs(m.reverbBranch.wet.gain.value - dbToGain(-2.19)) < 1e-6);
  assert.equal(m.reverbBranch.convolver.normalize, false);
  assert.equal(m.reverbBranch.convolver.buffer.length, ir.length);
  assert.equal(m.reverbBranch.preDelay.delayTime.value, 0.046);
  assert.equal(m.groups.get('FX_Battle_Normal').comp.threshold.value, 0);
  assert.equal(m.groups.get('Battle_Skill_Important').comp.threshold.value, 0);
  assert.ok(Math.abs(m.groups.get('Voice').in.gain.value - dbToGain(-5.72)) < 1e-6);
  // Sliders remain untouched
  assert.equal(m.controls('bgm')[0].gain.value, 0.5);
  assert.equal(m.controls('voice')[0].gain.value, 0.6);
  assert.deepEqual(m.controls('sfx').map((g) => g.gain.value), [0.4, 0.4]);

  m.transitionToSnapshot('Default', 0.1);
  assert.equal(m.snapshot, 'Default');
  assert.equal(battle.lowpass.frequency.value, 22000);
  assert.equal(music.lowpass.frequency.value, 22000);
  assert.equal(battle.reverbDry.gain.value, 1);
  assert.equal(m.reverbBranch.wet.gain.value, 0);
  assert.equal(m.groups.get('FX_Battle_Normal').comp.threshold.value, -10.1);
  assert.equal(m.groups.get('Battle_Skill_Important').comp.threshold.value, -1.1);
  m.dispose();
});

test('SnapshotBank stack: Skadi Alter deploy and S3 hold AllLowpass_Reverb until both end; Civilight Eterna stays Default', async () => {
  assert.equal(SNAPSHOT_HOOKS['battle.ON_UNIT_BORN.char_1012_skadi2'].snapshot, 'AllLowpass_Reverb');
  assert.equal(SNAPSHOT_HOOKS['battle.ON_SKILL_START.skchr_skadi2_3'].snapshot, 'AllLowpass_Reverb');
  const ctx = fakeCtx();
  const win = { AudioContext: function () { return ctx; }, document: { hidden: false, addEventListener() {} }, addEventListener() {}, removeEventListener() {} };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  ctx.decodeAudioData = (ab, ok) => ok({ duration: 5, numberOfChannels: 2 });
  ctx.resume = () => Promise.resolve();
  const sources = [];
  const origCreateSrc = ctx.createBufferSource.bind(ctx);
  ctx.createBufferSource = () => { const s = origCreateSrc(); sources.push(s); return s; };
  try {
    const a = new AudioManager({ win, getManifest: () => manifest, random: () => 0.5 });
    a._unlock();
    a.setFieldUnits([
      { id: 1, side: 'ally', kind: 'op', spine: 'char_1012_skadi2', defId: 'char_1012_skadi2', skillIndex: 2 },
      { id: 2, side: 'ally', kind: 'op', spine: 'char_4134_cetsyr', defId: 'char_4134_cetsyr', skillIndex: 2 },
    ]);
    // Civilight Eterna deploy & S3 do not trigger a snapshot in official audio_data.json
    a.handleBattleEvents([['deploy', 2], ['skill', 2, 1]]);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    assert.equal(a.mixer.snapshot, 'Default');

    // Skadi Alter deploy + S3 push two entries onto the SnapshotBank stack
    const before = sources.length;
    a.handleBattleEvents([['deploy', 1], ['skill', 1, 1]]);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    assert.equal(a.mixer.snapshot, 'AllLowpass_Reverb');
    assert.equal(a.snapshotStack.length, 2);

    // Ending deploy leaves S3 holding AllLowpass_Reverb; ending S3 reverts to Default
    sources[before].onended();
    assert.equal(a.mixer.snapshot, 'AllLowpass_Reverb', 'still held by S3');
    sources[before + 1].onended();
    assert.equal(a.mixer.snapshot, 'Default', 'reverted once last snapshot sound ended');

    // stopPoolSounds immediately clears stack and reverts to Default
    a.handleBattleEvents([['skill', 1, 1]]);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    assert.equal(a.mixer.snapshot, 'AllLowpass_Reverb');
    a.stopPoolSounds();
    assert.equal(a.snapshotStack.length, 0);
    assert.equal(a.mixer.snapshot, 'Default');
    a.mixer.dispose();
  } finally { globalThis.fetch = origFetch; }
});

test('AllLowpass pause snapshot: transitions cleanly on pause/unpause, yields to active Skadi Alter stack, and resets on field exit', async () => {
  const ctx = fakeCtx();
  const win = { AudioContext: function () { return ctx; }, document: { hidden: false, addEventListener() {} }, addEventListener() {}, removeEventListener() {} };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  ctx.decodeAudioData = (ab, ok) => ok({ duration: 5, numberOfChannels: 2 });
  ctx.resume = () => Promise.resolve();
  try {
    const a = new AudioManager({ win, getManifest: () => manifest, random: () => 0.5 });
    a._unlock();
    a.controls = a.mixer.controls('bgm');
    a.mixer.controls('bgm')[0].gain.value = 0.7;

    // Pause transitions to AllLowpass (556 Hz / 5000 Hz, Music -12.35 dB, dry 1, wet 0) without touching sliders
    a.setBattlePaused(true);
    assert.equal(a.mixer.snapshot, 'AllLowpass');
    assert.equal(a.mixer.groups.get('BattleGameSound').lowpass.frequency.value, 556);
    assert.equal(a.mixer.groups.get('Music').lowpass.frequency.value, 5000);
    assert.ok(Math.abs(a.mixer.groups.get('Music').in.gain.value - dbToGain(-12.35)) < 1e-6);
    assert.equal(a.mixer.groups.get('BattleGameSound').reverbDry.gain.value, 1);
    assert.equal(a.mixer.controls('bgm')[0].gain.value, 0.7);

    // Pausing while Skadi Alter sings holds AllLowpass; unpausing restores AllLowpass_Reverb while S3 still runs
    a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_1012_skadi2', defId: 'char_1012_skadi2', skillIndex: 2 }]);
    a.setBattlePaused(false);
    a.handleBattleEvents([['skill', 1, 1]]);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    assert.equal(a.mixer.snapshot, 'AllLowpass_Reverb');
    a.setBattlePaused(true);
    assert.equal(a.mixer.snapshot, 'AllLowpass');
    assert.equal(a.mixer.reverbBranch.wet.gain.value, 0);
    a.setBattlePaused(false);
    assert.equal(a.mixer.snapshot, 'AllLowpass_Reverb');

    // stopFieldSounds clears battlePaused back to Default
    a.setBattlePaused(true);
    assert.equal(a.mixer.snapshot, 'AllLowpass');
    a.stopFieldSounds();
    assert.equal(a.battlePaused, false);
    assert.equal(a.mixer.snapshot, 'Default');
    a.mixer.dispose();
  } finally { globalThis.fetch = origFetch; }
});
