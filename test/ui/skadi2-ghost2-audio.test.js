// test/ui/skadi2-ghost2-audio.test.js — Skadi Alter per-voice-language singing & Specter Alter dollkeeper switch audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { indexAudio, outfitAudioView } from '../../tools/assets/audio.mjs';
import { buildPlan } from '../../tools/assets/plan.mjs';
import { resolveTemplate } from '../../tools/assets/manifest.mjs';
import { tidyManifest } from '../../tools/fetch-assets.mjs';
import { AudioManager, SNAPSHOT_HOOKS, FX_CTRL_STOP, setOutfitVoiceResolver } from '../../public/js/audio.js';

const officialAudioPath = new URL('../../.cache/gamedata/excel/audio_data.json', import.meta.url);
const sound = (asset, extra = {}) => ({
  asset: `Audio/Sound_Beta_2/${asset}`,
  weight: 1,
  important: true,
  is2D: true,
  delay: 0,
  minPitch: 1,
  maxPitch: 1,
  minVolume: 1,
  maxVolume: 1,
  ignoreTimeScale: false,
  ...extra,
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function fakeAudioSetup(t, manifest, { missingUrls = new Set(), heldUrls = new Map() } = {}) {
  const sources = [];
  const gains = [];
  const requested = [];
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  class Param {
    constructor(v = 1) {
      this.value = v;
      this.ramps = [];
      this.sets = [];
      this.targets = [];
    }
    cancelScheduledValues() {}
    setValueAtTime(v, at) {
      this.value = v;
      this.sets.push([v, at]);
    }
    linearRampToValueAtTime(v, at) {
      this.value = v;
      this.ramps.push([v, at]);
    }
    setTargetAtTime(v, at, tc) {
      this.value = v;
      this.targets.push([v, at, tc]);
    }
    exponentialRampToValueAtTime(v, at) {
      this.value = v;
      this.ramps.push([v, at]);
    }
  }
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 10,
    state: 'running',
    sampleRate: 48000,
    destination: node(),
    createGain() {
      const g = { ...node(), gain: new Param(1) };
      gains.push(g);
      return g;
    },
    createBiquadFilter() {
      return { ...node(), type: 'lowpass', frequency: new Param(22000), Q: new Param(1) };
    },
    createDynamicsCompressor() {
      return { ...node(), threshold: new Param(0), ratio: new Param(1), knee: new Param(0), attack: new Param(0), release: new Param(0) };
    },
    createConvolver() {
      return { ...node(), normalize: true, buffer: null };
    },
    createDelay() {
      return { ...node(), delayTime: new Param(0) };
    },
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c] };
    },
    createBufferSource() {
      const src = {
        ...node(),
        playbackRate: new Param(1),
        stopped: 0,
        loop: false,
        gainNode: null,
        connect(dest) {
          if (dest?.gain) this.gainNode = dest;
        },
        start(at = 0, offset = 0) {
          this.at = at;
          this.offset = offset;
        },
        stop() {
          this.stopped++;
          this.onended?.();
        },
      };
      sources.push(src);
      return src;
    },
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
  };
  const win = {
    AudioContext: function () { return ctx; },
    document: { hidden: false, addEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  const a = new AudioManager({ win, getManifest: () => manifest, random: () => 0 });
  a._unlock();
  sources.length = 0;
  gains.length = 0;
  a._buffer = async (url) => {
    requested.push(url);
    if (heldUrls.has(url)) {
      await heldUrls.get(url);
    }
    if (missingUrls.has(url)) return null;
    return { duration: 4, numberOfChannels: 2 };
  };
  a.limiter.unitCooldownMs = 0;
  a.limiter.urlGapMs = 0;
  t.after(() => {
    a.stopFieldSounds();
    a.mixer?.dispose();
    for (const s of sources) s.onended?.();
  });
  return {
    a,
    ctx,
    sources,
    gains,
    requested,
    advance(ms) {
      ctx.currentTime += ms / 1000;
      now += ms;
      t.mock.timers.tick(ms);
    },
  };
}

test('indexAudio & buildPlan: soundFxVoiceLang builds bornLangs, skillLangs, outfit twins, and ghost2 switch fxSounds', () => {
  const audioData = {
    soundFxVoiceLang: {
      'battle.ON_UNIT_BORN.char_1012_skadi2': {
        char_1012_skadi2: {
          JP: 'battle.ON_UNIT_BORN.char_1012_skadi2@JP',
          EN: 'battle.ON_UNIT_BORN.char_1012_skadi2@EN',
          CN_MANDARIN: 'battle.ON_UNIT_BORN.char_1012_skadi2@CN_MANDARIN',
          KR: 'battle.ON_UNIT_BORN.char_1012_skadi2@KR',
        },
        'char_1012_skadi2_iteration#2': {
          JP: 'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2@JP',
          EN: 'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2@EN',
        },
      },
      'battle.ON_SKILL_START.skchr_skadi2_3': {
        char_1012_skadi2: {
          JP: 'battle.ON_SKILL_START.skchr_skadi2_3@JP',
          EN: 'battle.ON_SKILL_START.skchr_skadi2_3@EN',
        },
        'char_1012_skadi2_iteration#2': {
          JP: 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP',
          EN: 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@EN',
        },
      },
    },
    soundFXBanks: [
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Battle/b_char/b_char_spskadi1')] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2@JP', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice/char_1012_skadi2/FX_023', { weight: 50 }), sound('Voice/char_1012_skadi2/FX_024', { weight: 50 })] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2@EN', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_EN/char_1012_skadi2/FX_023', { weight: 50 }), sound('Voice_EN/char_1012_skadi2/FX_024', { weight: 50 })] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2@CN_MANDARIN', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_CN/char_1012_skadi2/FX_023')] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2@KR', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_KR/char_1012_skadi2/FX_023')] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2@JP', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice/char_1012_skadi2_iteration#2/FX_023')] },
      { name: 'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2@EN', maxSoundAllowed: 1, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_EN/char_1012_skadi2_iteration#2/FX_023')] },
      { name: 'battle.ON_SKILL_START.skchr_skadi2_3', maxSoundAllowed: 2, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Player/p_skill/p_skill_tidesurging')] },
      { name: 'battle.ON_SKILL_START.skchr_skadi2_3@JP', maxSoundAllowed: 2, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice/char_1012_skadi2/FX_025_3', { weight: 25 }), sound('Voice/char_1012_skadi2/FX_026_3', { weight: 25 })] },
      { name: 'battle.ON_SKILL_START.skchr_skadi2_3@EN', maxSoundAllowed: 2, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_EN/char_1012_skadi2/FX_025_3', { weight: 25 }), sound('Voice_EN/char_1012_skadi2/FX_026_3', { weight: 25 })] },
      { name: 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP', maxSoundAllowed: 2, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice/char_1012_skadi2_iteration#2/FX_025_3')] },
      { name: 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@EN', maxSoundAllowed: 2, popOldest: true, customMixerGroup: 'Independent', loop: false, sounds: [sound('Voice_EN/char_1012_skadi2_iteration#2/FX_025_3')] },
      { name: 'battle.ON_BUFF_START.ghost2_switch2stand', maxSoundAllowed: 0, popOldest: false, customMixerGroup: 'Independent', loop: false, sounds: [sound('Player/p_skill/p_skill_sharpstandborn')] },
      { name: 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]', maxSoundAllowed: 0, popOldest: false, customMixerGroup: 'Independent', loop: false, sounds: [sound('Player/p_skill/p_skill_sharpstandspell')] },
      { name: 'battle.ON_BUFF_START.ghost2_switch2normal', maxSoundAllowed: 0, popOldest: false, customMixerGroup: 'Battle_Skill_Important', loop: false, sounds: [sound('Player/p_skill/p_skill_sharpborn')] },
    ],
  };
  const audio = indexAudio(audioData);
  assert.deepEqual(Object.keys(audio.voiceLangOf('battle.ON_UNIT_BORN.char_1012_skadi2', 'char_1012_skadi2')).sort(), ['cn', 'en', 'jp', 'kr']);
  const view = outfitAudioView(audio, 'char_1012_skadi2', 'iteration#2');
  assert.ok(view);
  assert.deepEqual(view.audio.voiceLangOf('battle.ON_UNIT_BORN.char_1012_skadi2', 'char_1012_skadi2').en, ['voice_en/char_1012_skadi2_iteration#2/fx_023.mp3']);

  const ops = {
    char_1012_skadi2: { name: 'skadi2', skills: [{ index: 2, skillId: 'skchr_skadi2_3' }] },
    char_1023_ghost2: { name: 'ghost2', skills: [{ index: 1, skillId: 'skchr_ghost2_2' }] },
  };
  const outfits = {
    'char_1012_skadi2@iteration#2': { id: 'char_1012_skadi2@iteration#2', charId: 'char_1012_skadi2' },
  };
  const { template } = buildPlan({ assets07: {}, ops03: {}, enemies05: {}, maps05: {}, audio, modelsData: {}, extraOperators: ops, outfits });
  const sfx = template.audio.sfx;
  const sk = sfx.units.char_1012_skadi2;
  assert.equal(sk.bornLangs.en.pool, 'battle.ON_UNIT_BORN.char_1012_skadi2@EN');
  assert.equal(sk.bornLangs.en.url.alts[0].rel, 'audio/sfx/voice_en/char_1012_skadi2/fx_023.mp3');
  assert.equal(sk.skillLangs['2'].jp.pool, 'battle.ON_SKILL_START.skchr_skadi2_3@JP');
  assert.equal(sfx.variants['battle.ON_SKILL_START.skchr_skadi2_3@JP'].length, 2);

  const skOut = sfx.outfits['char_1012_skadi2@iteration#2'];
  assert.equal(skOut.bornLangs.en.pool, 'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2@EN');
  assert.equal(skOut.bornLangs.en.url.alts[0].rel, 'audio/sfx/voice_en/char_1012_skadi2_iteration_2/fx_023.mp3');
  assert.equal(skOut.skillLangs['2'].jp.pool, 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP');

  const gh = sfx.units.char_1023_ghost2;
  assert.equal(gh.fxSounds['substitute|'].pool, 'battle.ON_BUFF_START.ghost2_switch2stand');
  assert.equal(gh.fxSounds['substitute|'].also[0].pool, 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]');
  assert.equal(gh.fxSounds['swap|'].pool, 'battle.ON_BUFF_START.ghost2_switch2normal');
  assert.equal(resolveTemplate(sfx.pools, { root: '.', spine: new Map() }).value['battle.ON_BUFF_START.ghost2_switch2stand'].group, 'Independent');

  // Resolving against an empty disk + tidyManifest drops missing bornLangs/skillLangs/fxSounds without leaving dead { pool } stubs
  const emptyResolved = resolveTemplate(template, { root: '.', spine: new Map() }).value;
  tidyManifest(emptyResolved);
  assert.equal(emptyResolved.audio.sfx.units.char_1012_skadi2?.bornLangs, undefined);
  assert.equal(emptyResolved.audio.sfx.units.char_1012_skadi2?.skillLangs, undefined);
  assert.equal(emptyResolved.audio.sfx.units.char_1023_ghost2, undefined);
  assert.equal(emptyResolved.audio.sfx.variants, undefined);
});

test('cached audio_data.json: all skadi2 soundFxVoiceLang banks and ghost2 switch banks plan cleanly', { skip: !existsSync(officialAudioPath) }, () => {
  const raw = JSON.parse(readFileSync(officialAudioPath, 'utf8'));
  const audio = indexAudio(raw);
  const { template } = buildPlan({
    assets07: {},
    ops03: {},
    enemies05: {},
    maps05: {},
    audio,
    modelsData: {},
    extraOperators: {
      char_1012_skadi2: {
        name: 'skadi2',
        skills: [0, 1, 2].map((index) => ({ index, skillId: `skchr_skadi2_${index + 1}` })),
      },
      char_1023_ghost2: {
        name: 'ghost2',
        skills: [0, 1, 2].map((index) => ({ index, skillId: `skchr_ghost2_${index + 1}` })),
      },
    },
    outfits: {
      'char_1012_skadi2@iteration#2': { id: 'char_1012_skadi2@iteration#2', charId: 'char_1012_skadi2' },
    },
  });
  const sk = template.audio.sfx.units.char_1012_skadi2;
  const skOut = template.audio.sfx.outfits['char_1012_skadi2@iteration#2'];
  for (const lang of ['cn', 'jp', 'en', 'kr']) {
    assert.ok(sk.bornLangs[lang]?.url, `base bornLangs.${lang}`);
    assert.ok(skOut.bornLangs[lang]?.url, `outfit bornLangs.${lang}`);
    for (const slot of ['0', '1', '2']) {
      assert.ok(sk.skillLangs[slot][lang]?.url, `base skillLangs[${slot}].${lang}`);
      assert.ok(skOut.skillLangs[slot][lang]?.url, `outfit skillLangs[${slot}].${lang}`);
    }
  }
  const gh = template.audio.sfx.units.char_1023_ghost2;
  assert.equal(gh.fxSounds['substitute|'].url.alts[0].rel, 'audio/sfx/player/p_skill/p_skill_sharpstandborn.mp3');
  assert.equal(gh.fxSounds['substitute|'].also[0].url.alts[0].rel, 'audio/sfx/player/p_skill/p_skill_sharpstandspell.mp3');
  assert.equal(gh.fxSounds['swap|'].url.alts[0].rel, 'audio/sfx/player/p_skill/p_skill_sharpborn.mp3');
});

test('SNAPSHOT_HOOKS covers all skadi2 language/outfit banks and ghost2_switch2stand', () => {
  for (const base of [
    'battle.ON_UNIT_BORN.char_1012_skadi2',
    'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2',
    'battle.ON_SKILL_START.skchr_skadi2_1',
    'battle.ON_SKILL_START.skchr_skadi2_2',
    'battle.ON_SKILL_START.skchr_skadi2_3',
    'battle.ON_SKILL_START.skchr_skadi2_1.iteration#2',
    'battle.ON_SKILL_START.skchr_skadi2_2.iteration#2',
    'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2',
  ]) {
    for (const suffix of ['', '@JP', '@CN_MANDARIN', '@EN', '@KR']) {
      assert.deepEqual(SNAPSHOT_HOOKS[`${base}${suffix}`], { snapshot: 'AllLowpass_Reverb', duration: 0.1 }, `${base}${suffix}`);
    }
  }
  assert.deepEqual(SNAPSHOT_HOOKS['battle.ON_BUFF_START.ghost2_switch2stand'], { snapshot: 'AllLowpass_Reverb', duration: 5.0 });
});

test('AudioManager: Skadi Alter deploy & S1-S3 pick voice-language singing with AllLowpass_Reverb and fall back cleanly when missing', async (t) => {
  const pool = (id, files, max = 2) => ({
    id,
    maxSoundAllowed: max,
    popOldest: true,
    group: 'Independent',
    sounds: Object.fromEntries(files.map((f) => [f, { minPitch: 1, maxPitch: 1, delay: 0 }])),
  });
  const missingUrls = new Set(['/assets/audio/sfx/voice_kr/char_1012_skadi2/fx_025_3.mp3']);
  const manifest = {
    audio: {
      voice: {
        char_1012_skadi2: { place: '/v/cn/023.mp3' },
        'char_1012_skadi2_iteration#2': { place: '/v/cn/it_023.mp3' },
      },
      voiceJp: {
        char_1012_skadi2: { place: '/v/jp/023.mp3' },
        'char_1012_skadi2_iteration#2': { place: '/v/jp/it_023.mp3' },
      },
      voiceEn: {
        char_1012_skadi2: { place: '/v/en/023.mp3' },
        'char_1012_skadi2_iteration#2': { place: '/v/en/it_023.mp3' },
      },
      voiceKr: {
        char_1012_skadi2: { place: '/v/kr/023.mp3' },
      },
      sfx: {
        pools: {
          'battle.ON_UNIT_BORN.char_1012_skadi2@EN': pool('battle.ON_UNIT_BORN.char_1012_skadi2@EN', ['voice_en/char_1012_skadi2/fx_023.mp3'], 1),
          'battle.ON_UNIT_BORN.char_1012_skadi2@JP': pool('battle.ON_UNIT_BORN.char_1012_skadi2@JP', ['voice/char_1012_skadi2/fx_023.mp3'], 1),
          'battle.ON_SKILL_START.skchr_skadi2_3': pool('battle.ON_SKILL_START.skchr_skadi2_3', ['player/p_skill/p_skill_tidesurging.mp3'], 2),
          'battle.ON_SKILL_START.skchr_skadi2_3@EN': pool('battle.ON_SKILL_START.skchr_skadi2_3@EN', ['voice_en/char_1012_skadi2/fx_025_3.mp3', 'voice_en/char_1012_skadi2/fx_026_3.mp3'], 2),
          'battle.ON_SKILL_START.skchr_skadi2_3@JP': pool('battle.ON_SKILL_START.skchr_skadi2_3@JP', ['voice/char_1012_skadi2/fx_025_3.mp3'], 2),
          'battle.ON_SKILL_START.skchr_skadi2_3@KR': pool('battle.ON_SKILL_START.skchr_skadi2_3@KR', ['voice_kr/char_1012_skadi2/fx_025_3.mp3'], 2),
          'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP': pool('battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP', ['voice/char_1012_skadi2_iteration_2/fx_025_3.mp3'], 2),
        },
        variants: {
          'battle.ON_SKILL_START.skchr_skadi2_3@EN': [
            { url: '/assets/audio/sfx/voice_en/char_1012_skadi2/fx_025_3.mp3', w: 25 },
            { url: '/assets/audio/sfx/voice_en/char_1012_skadi2/fx_026_3.mp3', w: 25 },
          ],
        },
        units: {
          char_1012_skadi2: {
            born: '/assets/audio/sfx/battle/b_char/b_char_spskadi1.mp3',
            groups: { born: 'Independent', skill: 'Independent' },
            skills: { 2: '/assets/audio/sfx/player/p_skill/p_skill_tidesurging.mp3' },
            skillPools: { 2: 'battle.ON_SKILL_START.skchr_skadi2_3' },
            skillGroups: { 2: 'Independent' },
            bornLangs: {
              en: { url: '/assets/audio/sfx/voice_en/char_1012_skadi2/fx_023.mp3', pool: 'battle.ON_UNIT_BORN.char_1012_skadi2@EN' },
              jp: { url: '/assets/audio/sfx/voice/char_1012_skadi2/fx_023.mp3', pool: 'battle.ON_UNIT_BORN.char_1012_skadi2@JP' },
            },
            skillLangs: {
              2: {
                en: { url: '/assets/audio/sfx/voice_en/char_1012_skadi2/fx_025_3.mp3', pool: 'battle.ON_SKILL_START.skchr_skadi2_3@EN' },
                jp: { url: '/assets/audio/sfx/voice/char_1012_skadi2/fx_025_3.mp3', pool: 'battle.ON_SKILL_START.skchr_skadi2_3@JP' },
                kr: { url: '/assets/audio/sfx/voice_kr/char_1012_skadi2/fx_025_3.mp3', pool: 'battle.ON_SKILL_START.skchr_skadi2_3@KR' },
              },
            },
          },
        },
        outfits: {
          'char_1012_skadi2@iteration#2': {
            born: '/assets/audio/sfx/battle/b_char/b_char_spskadi1.mp3',
            groups: { born: 'Independent', skill: 'Independent' },
            skills: { 2: '/assets/audio/sfx/player/p_skill/p_skill_tidesurging.mp3' },
            skillPools: { 2: 'battle.ON_SKILL_START.skchr_skadi2_3' },
            skillGroups: { 2: 'Independent' },
            skillLangs: {
              2: {
                jp: { url: '/assets/audio/sfx/voice/char_1012_skadi2_iteration_2/fx_025_3.mp3', pool: 'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2@JP' },
              },
            },
          },
        },
      },
    },
  };
  const f = fakeAudioSetup(t, manifest, { missingUrls });
  f.a.setVoiceLang('en', {});
  f.a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_1012_skadi2', defId: 'char_1012_skadi2', skillIndex: 2 }]);

  // Global EN dub: deploy + S3 pick EN singing and activate AllLowpass_Reverb
  f.a.handleBattleEvents([['deploy', 1], ['skill', 1, 1]]);
  await flush();
  assert.ok(f.requested.includes('/assets/audio/sfx/voice_en/char_1012_skadi2/fx_023.mp3'));
  assert.ok(f.requested.includes('/assets/audio/sfx/voice_en/char_1012_skadi2/fx_025_3.mp3'));
  assert.equal(f.a.mixer.snapshot, 'AllLowpass_Reverb');

  // Variant roll picks second clip in @EN pool
  f.a.random = () => 0.99;
  f.requested.length = 0;
  f.a.handleBattleEvents([['skill', 1, 1]]);
  await flush();
  assert.ok(f.requested.includes('/assets/audio/sfx/voice_en/char_1012_skadi2/fx_026_3.mp3'));
  f.a.random = () => 0;

  // Per-operator override to JP switches deploy & S3 to JP singing
  f.a.setVoiceLang('en', { char_1012_skadi2: 'jp' });
  f.requested.length = 0;
  f.a.handleBattleEvents([['deploy', 1], ['skill', 1, 1]]);
  await flush();
  assert.ok(f.requested.includes('/assets/audio/sfx/voice/char_1012_skadi2/fx_023.mp3'));
  assert.ok(f.requested.includes('/assets/audio/sfx/voice/char_1012_skadi2/fx_025_3.mp3'));

  // Missing KR MP3 (404 / null buffer) falls back cleanly to default p_skill_tidesurging.mp3
  f.a.setVoiceLang('kr', {});
  f.requested.length = 0;
  f.a.handleBattleEvents([['skill', 1, 1]]);
  await flush();
  assert.deepEqual(f.requested, [
    '/assets/audio/sfx/voice_kr/char_1012_skadi2/fx_025_3.mp3',
    '/assets/audio/sfx/player/p_skill/p_skill_tidesurging.mp3',
  ]);
  assert.equal(f.a.mixer.snapshot, 'AllLowpass_Reverb');

  // Missing CN entry in skillLangs falls back immediately to default clip
  f.a.setVoiceLang('cn', {});
  f.requested.length = 0;
  f.a.handleBattleEvents([['deploy', 1], ['skill', 1, 1]]);
  await flush();
  assert.ok(f.requested.includes('/assets/audio/sfx/battle/b_char/b_char_spskadi1.mp3'));
  assert.ok(f.requested.includes('/assets/audio/sfx/player/p_skill/p_skill_tidesurging.mp3'));

  // Prep deployCue also plays bornLangs
  f.a.setVoiceLang('en', {});
  f.requested.length = 0;
  assert.equal(f.a.deployCue({ def: 'char_1012_skadi2', defId: 'chess_char_6_04_a', kind: 'op' }, 'prep-skadi'), true);
  await flush();
  assert.ok(f.requested.includes('/assets/audio/sfx/voice_en/char_1012_skadi2/fx_023.mp3'));

  // Outfit iteration#2 uses its own outfit skillLangs when JP is selected
  setOutfitVoiceResolver((u) => (u.id === 2 ? 'char_1012_skadi2_iteration#2' : null));
  try {
    const manifestWithOutfit = { ...manifest, audio: { ...manifest.audio } };
    f.a.getManifest = () => manifestWithOutfit;
    f.a.setFieldUnits([{ id: 2, side: 'ally', kind: 'op', spine: 'char_1012_skadi2', defId: 'char_1012_skadi2', skillIndex: 2 }]);
    const u2 = f.a.units.get(2);
    u2.outfit = 'char_1012_skadi2@iteration#2';
    f.a.setVoiceLang('jp', {});
    f.requested.length = 0;
    f.a.handleBattleEvents([['skill', 2, 1]]);
    await flush();
    assert.ok(f.requested.includes('/assets/audio/sfx/voice/char_1012_skadi2_iteration_2/fx_025_3.mp3'));
  } finally {
    setOutfitVoiceResolver(null);
  }
});

test('AudioManager: Specter Alter dollkeeper substitute/swap/die cues, AllLowpass_Reverb 5.0 s hook, and ctrlStop fades', async (t) => {
  const pool = (id, path, group) => ({
    id,
    maxSoundAllowed: 0,
    popOldest: false,
    group,
    sounds: { [path]: { minPitch: 1, maxPitch: 1, delay: 0 } },
  });
  const urlBorn = '/assets/audio/sfx/player/p_skill/p_skill_sharpstandborn.mp3';
  const urlSpell = '/assets/audio/sfx/player/p_skill/p_skill_sharpstandspell.mp3';
  const urlNorm = '/assets/audio/sfx/player/p_skill/p_skill_sharpborn.mp3';
  const manifest = {
    audio: {
      sfx: {
        pools: {
          'battle.ON_BUFF_START.ghost2_switch2stand': pool('battle.ON_BUFF_START.ghost2_switch2stand', 'player/p_skill/p_skill_sharpstandborn.mp3', 'Independent'),
          'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]': pool('battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]', 'player/p_skill/p_skill_sharpstandspell.mp3', 'Independent'),
          'battle.ON_BUFF_START.ghost2_switch2normal': pool('battle.ON_BUFF_START.ghost2_switch2normal', 'player/p_skill/p_skill_sharpborn.mp3', 'Battle_Skill_Important'),
        },
        units: {
          char_1023_ghost2: {
            fxSounds: {
              'substitute|': {
                url: urlBorn,
                pool: 'battle.ON_BUFF_START.ghost2_switch2stand',
                also: [{ url: urlSpell, pool: 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]' }],
              },
              'swap|': {
                url: urlNorm,
                pool: 'battle.ON_BUFF_START.ghost2_switch2normal',
              },
            },
          },
        },
      },
    },
  };

  assert.equal(FX_CTRL_STOP.swap[0].fadeS, 0.8);
  assert.equal(FX_CTRL_STOP.die[1].fadeS, 0.2);

  const f = fakeAudioSetup(t, manifest);
  f.a.setFieldUnits([{ id: 7, side: 'ally', kind: 'op', spine: 'char_1023_ghost2', defId: 'chess_char_5_13_a', skillIndex: 1 }]);
  f.requested.length = 0;

  // Switch to <替身> ('substitute'): plays sharpstandborn + sharpstandspell and enters AllLowpass_Reverb (5.0 s)
  f.a.handleBattleEvents([['fx', 'substitute', 3, 4, { id: 7, form: 'doll', dur: 21 }]]);
  await flush();
  assert.deepEqual(f.requested, [urlBorn, urlSpell]);
  assert.equal(f.a.mixer.snapshot, 'AllLowpass_Reverb');
  assert.equal(f.a.stingVoices.get('battle.ON_BUFF_START.ghost2_switch2stand')?.length, 1);
  assert.equal(f.a.stingVoices.get('battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]')?.length, 1);
  const spellGain = f.sources[1].gainNode;
  assert.ok(spellGain);

  // Switch back to <本体> ('swap'): fades out standin[switch] over 0.8 s and plays sharpborn
  f.requested.length = 0;
  f.a.handleBattleEvents([['fx', 'swap', 3, 4, { id: 7, form: null }]]);
  await flush();
  assert.deepEqual(f.requested, [urlNorm]);
  assert.equal(f.sources[1].stopped, 1, 'standin[switch] stopped on swap');
  assert.deepEqual(spellGain.gain.ramps.at(-1), [0, 10.8]); // 0.8 s official ctrlStopFadetime

  // End sharpstandborn naturally -> snapshot reverts to Default
  f.sources[0].onended();
  assert.equal(f.a.mixer.snapshot, 'Default');

  // Switch to <替身> again, then die as <替身> -> stops switch2stand (0.2 s) & standin (0.8 s) and reverts snapshot
  f.a.handleBattleEvents([['fx', 'substitute', 3, 4, { id: 7, form: 'doll', dur: 21 }]]);
  await flush();
  assert.equal(f.a.mixer.snapshot, 'AllLowpass_Reverb');
  const bornSrcIdx = f.sources.length - 2;
  const spellSrcIdx = f.sources.length - 1;
  f.a.handleBattleEvents([['die', 7], ['fx', 'dollEnd', 3, 4, { id: 7, form: null }]]);
  assert.equal(f.sources[bornSrcIdx].stopped, 1);
  assert.equal(f.sources[spellSrcIdx].stopped, 1);
  assert.deepEqual(f.sources[bornSrcIdx].gainNode.gain.ramps.at(-1), [0, 10.2]);
  assert.deepEqual(f.sources[spellSrcIdx].gainNode.gain.ramps.at(-1), [0, 10.8]);
  assert.equal(f.a.mixer.snapshot, 'Default');
});

test('AudioManager: Specter Alter death while substitute is decoding prevents late switch2stand start', async (t) => {
  const urlBorn = '/assets/audio/sfx/player/p_skill/p_skill_sharpstandborn.mp3';
  let releaseBorn;
  const heldUrls = new Map([[urlBorn, new Promise((r) => { releaseBorn = r; })]]);
  const manifest = {
    audio: {
      sfx: {
        pools: {
          'battle.ON_BUFF_START.ghost2_switch2stand': {
            id: 'battle.ON_BUFF_START.ghost2_switch2stand',
            maxSoundAllowed: 0,
            popOldest: false,
            group: 'Independent',
            sounds: { 'player/p_skill/p_skill_sharpstandborn.mp3': { minPitch: 1, maxPitch: 1, delay: 0 } },
          },
        },
        units: {
          char_1023_ghost2: {
            fxSounds: {
              'substitute|': { url: urlBorn, pool: 'battle.ON_BUFF_START.ghost2_switch2stand' },
            },
          },
        },
      },
    },
  };
  const f = fakeAudioSetup(t, manifest, { heldUrls });
  f.a.setFieldUnits([{ id: 9, side: 'ally', kind: 'op', spine: 'char_1023_ghost2', defId: 'chess_char_5_13_a', skillIndex: 1 }]);
  f.a.handleBattleEvents([['fx', 'substitute', 3, 4, { id: 9, form: 'doll', dur: 21 }]]);
  f.a.handleBattleEvents([['die', 9]]);
  releaseBorn();
  await flush();
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.mixer.snapshot, 'Default');
});
