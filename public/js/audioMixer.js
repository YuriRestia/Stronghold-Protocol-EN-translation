// (fork) The official Arknights MainMixer, rebuilt in Web Audio (owner 2026-10-18: "apply the official mix").
//
// Source: the CN client's sharedassets1.assets, AudioMixerController "MainMixer" (38 groups, 6 snapshots), Default
// snapshot. Every sound bank of excel/audio_data.json names the group it plays on (`customMixerGroup`); the asset plan
// carries it into the manifest (sfx.pools[id].group, sfx.units[id].groups / skillGroups, sfx.groups.ui / .battle), and
// AudioManager connects each sound to `mixer.input(group)` instead of one flat SFX gain.
//
// Kept: the group tree with each group's volume (dB, relative to its parent), the two compressors (FX_Battle_Normal,
// Battle_Skill_Important) and the Duck Volume on FX_Battle_Normal whose sidechain is the Voice group (an operator's
// line pushes the normal battle sounds down). The settings sliders drive the three `~…_VolumeControl` groups.
// Left out: the Lowpass 22000 Hz / dry reverb (no-ops in Default), the Fx_BattlenoUI underwater bus (its sends sit at
// −80 dB outside the Underwater_noUI snapshot), the snapshots (none is used by this mode), Music's Duck Volume (its
// sidechain is the gacha Cards_Pad group only). No custom song ducking: matches official Arknights Fever mix.

/** dB → linear gain. */
export const dbToGain = (db) => 10 ** (db / 20);

/**
 * Group → [parent, volume dB] (Default snapshot). The client has two groups named `~FX_VolumeControl` (one over the UI
 * groups, one over the battle sounds); here they are FX_UI_Control / FX_Battle_Control.
 */
export const MIXER_GROUPS = Object.freeze({
  Master: [null, 0.14],
  FX_UI_Control: ['Master', 0],
  Independent: ['FX_UI_Control', -5.72],
  Independent_2: ['FX_UI_Control', -5.72],
  SFX_UI: ['FX_UI_Control', -3.85],
  UI: ['SFX_UI', 0],
  UI_Cards: ['SFX_UI', 0],
  Cards_Pad: ['UI_Cards', 7.23],
  Cards_NotPad: ['UI_Cards', 0],
  BattleGameSound: ['Master', 0],
  Music_Control: ['BattleGameSound', 0],
  Music: ['Music_Control', -7.67],
  Voice_Control: ['BattleGameSound', 0],
  Voice: ['Voice_Control', -0.33],
  UI_Vox: ['Voice_Control', -6.56],
  FX_Battle_Control: ['BattleGameSound', 0],
  SFX_Battle: ['FX_Battle_Control', -3.28],
  FX_Battle_Normal: ['SFX_Battle', -1.76],
  Battle_P_NAtk: ['FX_Battle_Normal', -4.26],
  Battle_P_NImp: ['FX_Battle_Normal', -4.56],
  Battle_E_NAtk: ['FX_Battle_Normal', -10.87],
  Battle_E_NImp: ['FX_Battle_Normal', -8.84],
  Battle_P_Field: ['FX_Battle_Normal', -6.56],
  FX_Battle_Important: ['SFX_Battle', -3.18],
  Battle_UI_Important: ['FX_Battle_Important', 2.09],
  Battle_Skill_Important: ['FX_Battle_Important', -0.17],
  Battle_UI_Boost: ['FX_Battle_Important', 2.85],
  FX_Battle_Boss: ['SFX_Battle', 0],
  Battle_BE_NImp: ['FX_Battle_Boss', -6.56],
  Battle_BE_NAtk: ['FX_Battle_Boss', -6.13],
  FX_Battle_SAtk: ['SFX_Battle', -0.70],
  Battle_P_SAtk: ['FX_Battle_SAtk', -3.51],
  Battle_P_SImp: ['FX_Battle_SAtk', -5.32],
  Battle_E_SAtk: ['FX_Battle_SAtk', -7.44],
  Battle_E_SImp: ['FX_Battle_SAtk', -6.13],
  FX_Battle_Ambience: ['SFX_Battle', 0],
  Battle_A_Global: ['FX_Battle_Ambience', 0],
});

/**
 * Cumulative linear gains from each mixer group up to Master (MIXER_GROUPS lists parents before children).
 * Used for FMOD-style equal-priority audibility ranking [src: official sharedassets1.assets MainMixer Default snapshot].
 */
const GROUP_GAINS = (() => {
  const dbMap = new Map();
  for (const [name, [parent, db]] of Object.entries(MIXER_GROUPS)) {
    const parentDb = parent ? dbMap.get(parent) : 0;
    dbMap.set(name, parentDb + db);
  }
  const linear = new Map();
  for (const [name, totalDb] of dbMap) {
    linear.set(name, dbToGain(totalDb));
  }
  return linear;
})();

/**
 * Cumulative linear gain of a mixer group up to Master (for audibility scoring).
 * @param {string|null|undefined} group
 * @param {string} [fallback]
 * @returns {number}
 */
export function groupGain(group, fallback = 'FX_Battle_Normal') {
  if (group && GROUP_GAINS.has(group)) {
    return GROUP_GAINS.get(group);
  }
  return GROUP_GAINS.get(fallback) ?? GROUP_GAINS.get('Master') ?? 1;
}

/**
 * The client's Compressor effects (threshold dB, attack / release s, make-up 0). Unity's built-in AudioMixer
 * Compressor (FMOD Ex 4.44 FMOD_DSP_TYPE_COMPRESSOR) has no ratio control and behaves as a hard limiter (50:1)
 * with hard knee; Web Audio DynamicsCompressorNode.ratio maxes at 20 [src: official sharedassets1.assets MainMixer].
 */
export const MIXER_COMPRESSORS = Object.freeze({
  FX_Battle_Normal: { threshold: -10.1, attack: 0.05, release: 0.05 },
  Battle_Skill_Important: { threshold: -1.1, attack: 0.017, release: 0.043 },
});
export const COMP_RATIO = 20;

/**
 * A mono clip of a 3D bank (audio_data `is2D: false`; manifest pools[id].spatial) is panned in Web Audio through a
 * StereoPannerNode (public/js/audio.js). W3C equal-power panning naturally applies cos((pan+1)/2 * pi/2) = −3.01 dB
 * per channel at center (pan = 0) and 0 dB for stereo buffers, matching Unity/FMOD constant-power 3D panning without
 * an extra flat gain trim here.
 */
export const MONO_3D_DB = 0;
/** Extra linear gain trim for spatial buffers (1: StereoPannerNode already applies the −3.01 dB center law to mono). */
export const spatialGain = () => 1;

/** FX_Battle_Normal's Duck Volume, sidechain = the Voice group (thr dB, ratio, attack / release s, knee dB, sc mix). */
export const VOICE_DUCK = Object.freeze({ threshold: -16.5, ratio: 2.58, attack: 0.1, release: 0.3, knee: 10, mix: 0.81 });
const DUCK_POLL_MS = 30;

/**
 * Gain reduction (dB, ≥ 0) of a soft-knee downward compressor for an input `level` (dB). [ASSUMED] Unity's sidechain
 * mix blends the detector between the sidechain and the group's own signal; here it scales the reduction.
 */
export function duckReduction(level, d = VOICE_DUCK) {
  const over = level - d.threshold, k = d.knee / 2, slope = 1 - 1 / d.ratio;
  let r = 0;
  if (over >= k) r = over * slope;
  else if (over > -k) r = ((over + k) ** 2 / (2 * d.knee)) * slope;
  return Math.max(0, r * d.mix);
}

/** Groups the sliders drive: settings key → control group. */
export const CONTROL_GROUPS = Object.freeze({ bgm: ['Music_Control'], voice: ['Voice_Control'], sfx: ['FX_Battle_Control', 'FX_UI_Control'] });
const CONTROL_SET = new Set(Object.values(CONTROL_GROUPS).flat());

/**
 * Official MainMixer snapshot parameters (`Default` vs `AllLowpass_Reverb`)
 * [src: official sharedassets1.assets MainMixer].
 */
export const MIXER_SNAPSHOTS = Object.freeze({
  Default: Object.freeze({
    groups: Object.freeze({}),
    battleLowpassHz: 22000,
    musicLowpassHz: 22000,
    reverbDryDb: 0,
    reverbWetDb: -Infinity,
    compressors: Object.freeze({ FX_Battle_Normal: -10.1, Battle_Skill_Important: -1.1 }),
    voiceDuck: VOICE_DUCK,
  }),
  AllLowpass: Object.freeze({
    groups: Object.freeze({
      Master: 0,
      Independent: -8.36,
      Independent_2: -8.36,
      Cards_Pad: 0,
      Music: -12.35,
      Voice: -6.56,
      UI_Vox: -5.32,
      SFX_Battle: -8.36,
      FX_Battle_Normal: -5.32,
      Battle_P_NAtk: -5.00,
      Battle_P_NImp: -2.87,
      Battle_E_NAtk: -5.72,
      Battle_E_NImp: 0,
      Battle_P_Field: 0,
      FX_Battle_Important: -1.08,
      Battle_UI_Important: 0,
      Battle_Skill_Important: 0,
      Battle_UI_Boost: 0,
      Battle_BE_NImp: 0,
      Battle_BE_NAtk: 0,
      FX_Battle_SAtk: 0,
      Battle_P_SAtk: 0,
      Battle_P_SImp: 0,
      Battle_E_SAtk: 0,
      Battle_E_SImp: 0,
    }),
    battleLowpassHz: 556,
    musicLowpassHz: 5000,
    reverbDryDb: 0,
    reverbWetDb: -Infinity,
    compressors: Object.freeze({ FX_Battle_Normal: 0, Battle_Skill_Important: 0 }),
    voiceDuck: Object.freeze({ threshold: -10, ratio: 2, attack: 0.1, release: 0.3, knee: 10, mix: 1 }),
  }),
  AllLowpass_Reverb: Object.freeze({
    groups: Object.freeze({
      Master: 0,
      Independent: -6.13,
      Independent_2: -6.13,
      Cards_Pad: 0,
      Music: -8.24,
      Voice: -5.72,
      SFX_Battle: -2.57,
      FX_Battle_Normal: -5.32,
      Battle_P_NAtk: -5.00,
      Battle_P_NImp: -6.56,
      Battle_E_NAtk: -14.22,
      Battle_E_NImp: -7.44,
      Battle_P_Field: -4.56,
      FX_Battle_Important: -1.08,
      Battle_UI_Important: 0,
      Battle_Skill_Important: 0,
      Battle_UI_Boost: 0,
      Battle_BE_NImp: 0,
      Battle_BE_NAtk: 0,
      FX_Battle_SAtk: 0,
      Battle_P_SAtk: 0,
      Battle_P_SImp: 0,
      Battle_E_SAtk: 0,
      Battle_E_SImp: 0,
    }),
    battleLowpassHz: 556,
    musicLowpassHz: 5000,
    reverbDryDb: -66.96,
    reverbWetDb: -2.19,
    reverbPreDelayS: 0.046,
    reverbDecayS: 5.7,
    reverbRoomHfDb: -15.94,
    reverbHfRefHz: 6092,
    reverbDiffusion: 0.77,
    compressors: Object.freeze({ FX_Battle_Normal: 0, Battle_Skill_Important: 0 }),
    voiceDuck: Object.freeze({ threshold: -10, ratio: 2, attack: 0.1, release: 0.3, knee: 10, mix: 1 }),
  }),
});

/**
 * Build a deterministic, unit-energy stereo impulse response matching the FMOD SFX Reverb decay curve
 * (`T60 = reverbDecayS`, pre-shaped HF damping). Returns null if `ctx.createBuffer` is unavailable.
 * @param {AudioContext} ctx
 * @param {{ reverbDecayS?: number, reverbHfRefHz?: number, reverbRoomHfDb?: number }} cfg
 * @returns {AudioBuffer | null}
 */
export function createReverbImpulse(ctx, cfg = MIXER_SNAPSHOTS.AllLowpass_Reverb) {
  if (!ctx || typeof ctx.createBuffer !== 'function') return null;
  const sampleRate = ctx.sampleRate || 48000;
  const decayS = Math.max(0.1, cfg?.reverbDecayS || 5.7);
  const length = Math.max(1, Math.ceil(sampleRate * decayS));
  const buf = ctx.createBuffer(2, length, sampleRate);
  const hfCut = Math.max(500, cfg?.reverbHfRefHz || 6092);
  // 1-pole HF damping coefficient derived from hfRef and roomHF attenuation (-15.94 dB)
  const hfScale = cfg?.reverbRoomHfDb < 0 ? Math.max(0.15, Math.min(1, dbToGain(cfg.reverbRoomHfDb / 4))) : 1;
  const lpAlpha = Math.min(1, (2 * Math.PI * hfCut * hfScale) / sampleRate);
  const attackSamples = Math.max(1, Math.round(sampleRate * 0.005));
  let seed = 0x51a07d1b;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lpState = 0;
    let energy = 0;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = (seed / 0x80000000) - 1;
      lpState += lpAlpha * (white - lpState);
      const t = i / sampleRate;
      const decay = Math.pow(10, (-3 * t) / decayS);
      const onset = i < attackSamples ? i / attackSamples : 1;
      const s = lpState * decay * onset;
      data[i] = s;
      energy += s * s;
    }
    if (energy > 0) {
      const norm = 1 / Math.sqrt(energy);
      for (let i = 0; i < length; i++) data[i] *= norm;
    }
  }
  return buf;
}

export class AudioMixer {
  /**
   * @param {AudioContext} ctx
   * @param {AudioNode} destination
   */
  constructor(ctx, destination) {
    this.ctx = ctx;
    /** @type {Map<string, { in: GainNode, out: AudioNode, duck?: GainNode, comp?: DynamicsCompressorNode, lowpass?: BiquadFilterNode, reverbDry?: GainNode }>} */
    this.groups = new Map();
    this.voices = 0;
    this.duckTimer = null;
    this.duckDb = 0;
    this.snapshot = 'Default';
    this.activeDuck = VOICE_DUCK;
    this.reverbBranch = null;
    // parents first: MIXER_GROUPS lists every parent before its children
    for (const [name, [parent, db]] of Object.entries(MIXER_GROUPS)) {
      const g = ctx.createGain();
      g.gain.value = dbToGain(db);
      let out = g;
      const node = { in: g, out: g };
      if (name === 'FX_Battle_Normal') {
        node.duck = ctx.createGain();
        out.connect(node.duck); out = node.duck;
      }
      const c = MIXER_COMPRESSORS[name];
      if (c && typeof ctx.createDynamicsCompressor === 'function') {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = c.threshold; comp.knee.value = 0; comp.ratio.value = COMP_RATIO;
        comp.attack.value = c.attack; comp.release.value = c.release;
        out.connect(comp); out = comp;
        node.comp = comp;
      }
      if ((name === 'BattleGameSound' || name === 'Music') && typeof ctx.createBiquadFilter === 'function') {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 22000;
        lp.Q.value = 1;
        out.connect(lp); out = lp;
        node.lowpass = lp;
      }
      if (name === 'BattleGameSound') {
        const dry = ctx.createGain();
        dry.gain.value = 1;
        out.connect(dry); out = dry;
        node.reverbDry = dry;
      }
      node.out = out;
      out.connect(parent ? this.groups.get(parent).in : destination);
      this.groups.set(name, node);
    }
    // the Voice group's level, read while a line plays (the duck's sidechain)
    this.analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
    if (this.analyser) {
      this.analyser.fftSize = 1024;
      this.groups.get('Voice').out.connect(this.analyser);
      this.buf = new Float32Array(this.analyser.fftSize);
    }
  }

  /** Lazily construct and connect the BattleGameSound wet reverb branch when needed. */
  _ensureReverbBranch() {
    if (this.reverbBranch) return this.reverbBranch;
    const battle = this.groups.get('BattleGameSound');
    const master = this.groups.get('Master');
    if (!battle || !master || typeof this.ctx.createConvolver !== 'function') return null;
    const tap = battle.lowpass || battle.in;
    const preDelay = typeof this.ctx.createDelay === 'function' ? this.ctx.createDelay(0.2) : null;
    if (preDelay) preDelay.delayTime.value = MIXER_SNAPSHOTS.AllLowpass_Reverb.reverbPreDelayS;
    const convolver = this.ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = createReverbImpulse(this.ctx, MIXER_SNAPSHOTS.AllLowpass_Reverb);
    const wet = this.ctx.createGain();
    wet.gain.value = 0;
    if (preDelay) {
      tap.connect(preDelay);
      preDelay.connect(convolver);
    } else {
      tap.connect(convolver);
    }
    convolver.connect(wet);
    wet.connect(master.in);
    this.reverbBranch = { preDelay, convolver, wet };
    return this.reverbBranch;
  }

  /** Smoothly ramp an AudioParam over `duration` s (or set immediately if 0 / unsupported). */
  _rampParam(param, target, duration, exp = false) {
    if (!param) return;
    const t = this.ctx.currentTime ?? 0;
    try { param.cancelScheduledValues?.(t); } catch { /* ignore */ }
    if (!(duration > 0) || typeof param.linearRampToValueAtTime !== 'function') {
      param.value = target;
      return;
    }
    const startVal = exp ? Math.max(1e-4, param.value || 1e-4) : param.value;
    param.setValueAtTime?.(startVal, t);
    if (exp && typeof param.exponentialRampToValueAtTime === 'function') {
      param.exponentialRampToValueAtTime(Math.max(1e-4, target), t + duration);
    } else {
      param.linearRampToValueAtTime(target, t + duration);
    }
  }

  /**
   * Transition the mixer smoothly to a named official snapshot (e.g. `AllLowpass_Reverb` or `Default`).
   * Control slider groups (`~*_VolumeControl`) are left untouched.
   * @param {string} name
   * @param {number} [duration] seconds
   */
  transitionToSnapshot(name, duration = 0.1) {
    const targetName = MIXER_SNAPSHOTS[name] ? name : 'Default';
    const snap = MIXER_SNAPSHOTS[targetName];
    this.snapshot = targetName;
    this.activeDuck = snap.voiceDuck || VOICE_DUCK;
    const dur = Math.max(0, duration || 0);

    for (const [groupName, [, defaultDb]] of Object.entries(MIXER_GROUPS)) {
      if (CONTROL_SET.has(groupName)) continue;
      const node = this.groups.get(groupName);
      if (!node) continue;
      const db = snap.groups?.[groupName] ?? defaultDb;
      this._rampParam(node.in.gain, dbToGain(db), dur);
    }

    const battle = this.groups.get('BattleGameSound');
    if (battle?.lowpass) {
      this._rampParam(battle.lowpass.frequency, snap.battleLowpassHz ?? 22000, dur, true);
    }
    if (battle?.reverbDry) {
      this._rampParam(battle.reverbDry.gain, dbToGain(snap.reverbDryDb ?? 0), dur);
    }

    const music = this.groups.get('Music');
    if (music?.lowpass) {
      this._rampParam(music.lowpass.frequency, snap.musicLowpassHz ?? 22000, dur, true);
    }

    if (Number.isFinite(snap.reverbWetDb)) {
      const rev = this._ensureReverbBranch();
      if (rev) {
        if (rev.preDelay && snap.reverbPreDelayS != null) {
          rev.preDelay.delayTime.value = snap.reverbPreDelayS;
        }
        this._rampParam(rev.wet.gain, dbToGain(snap.reverbWetDb), dur);
      }
    } else if (this.reverbBranch) {
      this._rampParam(this.reverbBranch.wet.gain, 0, dur);
    }

    for (const [compGroup, compCfg] of Object.entries(MIXER_COMPRESSORS)) {
      const comp = this.groups.get(compGroup)?.comp;
      const thr = snap.compressors?.[compGroup] ?? compCfg.threshold;
      this._rampParam(comp?.threshold, thr, dur);
    }
  }

  /** The input node of `group`, else of `fallback` (a bank with no group, or a group this tree lacks). */
  input(group, fallback = 'FX_Battle_Normal') {
    return (this.groups.get(group) || this.groups.get(fallback) || this.groups.get('Master')).in;
  }

  /** The slider gain node(s) of a settings channel (CONTROL_GROUPS). */
  controls(kind) {
    return (CONTROL_GROUPS[kind] || []).map((n) => this.groups.get(n).in);
  }

  /** A voice line started / ended: the duck follows the Voice group's level while any plays. */
  voiceStart() {
    this.voices += 1;
    if (!this.analyser || this.duckTimer) return;
    this.duckTimer = setInterval(() => this._duckTick(), DUCK_POLL_MS);
  }

  voiceEnd() {
    this.voices = Math.max(0, this.voices - 1);
  }

  _duckTick() {
    const duck = this.groups.get('FX_Battle_Normal').duck;
    const cfg = this.activeDuck || VOICE_DUCK;
    let level = -Infinity;
    if (this.voices > 0) {
      this.analyser.getFloatTimeDomainData(this.buf);
      let s = 0;
      for (const v of this.buf) s += v * v;
      level = 10 * Math.log10(s / this.buf.length || 1e-12);
    }
    const red = duckReduction(level, cfg);
    const t = this.ctx.currentTime;
    duck.gain.setTargetAtTime(dbToGain(-red), t, red > this.duckDb ? cfg.attack / 3 : cfg.release / 3);
    this.duckDb = red;
    // nothing playing and back at full level: stop polling
    if (this.voices === 0 && red === 0) { clearInterval(this.duckTimer); this.duckTimer = null; }
  }

  dispose() {
    clearInterval(this.duckTimer);
    this.duckTimer = null;
  }
}
