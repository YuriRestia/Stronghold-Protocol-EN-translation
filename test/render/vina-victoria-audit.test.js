// test/render/vina-victoria-audit.test.js — targeted parity tests for Vina Victoria (char_1019_siege2) and
// Golden Vows (token_10040_siege2_vlion): born/die audio pools, looping one-shot cleanup, S1 cover + windup skillOn,
// and Die_2 expiration clip.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { indexAudio } from '../../tools/assets/audio.mjs';
import { buildPlan } from '../../tools/assets/plan.mjs';
import { resolveTemplate } from '../../tools/assets/manifest.mjs';
import { AudioManager } from '../../public/js/audio.js';
import { FxWiring, CAST_LOOP_S } from '../../public/js/render/vfx/wiring.js';
import { coverOf } from '../../public/js/render/vfx/skills.js';
import { createWindUpLookahead } from '../../public/js/render/app/windup.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';

let fake, UnitView, dieClipDur, EXPIRE_DIE_CLIPS;
before(async () => {
  fake = installFakePixi();
  ({ UnitView, dieClipDur, EXPIRE_DIE_CLIPS } = await import('../../public/js/render/units.js'));
});
after(() => fake.restore());

const microTick = () => new Promise((r) => setImmediate(r));
const sound = (asset, extra = {}) => ({
  asset: `Audio/Sound_Beta_2/Player/${asset}`,
  minPitch: 1,
  maxPitch: 1,
  delay: 0,
  ...extra,
});

function makeAudioHarness(manifest) {
  const am = new AudioManager({ getManifest: () => manifest });
  const fakeParam = (v = 1) => ({
    value: v,
    setValueAtTime(x) { this.value = x; },
    linearRampToValueAtTime(x) { this.value = x; },
    setTargetAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  });
  const started = [];
  const snaps = [];
  am.ctx = {
    currentTime: 1,
    sampleRate: 48000,
    destination: {},
    createGain: () => ({ gain: fakeParam(1), connect() {}, disconnect() {} }),
    createBufferSource: () => {
      const s = {
        buffer: null,
        playbackRate: { value: 1 },
        loop: false,
        onended: null,
        connect() {},
        disconnect() {},
        start() { started.push(s.buffer?.url || '?'); },
        stop() { try { s.onended?.(); } catch {} },
      };
      return s;
    },
    createStereoPanner: () => ({ pan: fakeParam(0), connect() {}, disconnect() {} }),
    createBiquadFilter: () => ({ type: '', frequency: fakeParam(22000), Q: fakeParam(1), connect() {}, disconnect() {} }),
    createDynamicsCompressor: () => ({ threshold: fakeParam(0), knee: fakeParam(0), ratio: fakeParam(1), attack: fakeParam(0), release: fakeParam(0), connect() {}, disconnect() {} }),
  };
  am.mixer = {
    input: () => ({ connect() {} }),
    controls: () => [{ gain: fakeParam(1), connect() {} }],
    voiceStart() {},
    voiceEnd() {},
    songStart() {},
    songEnd() {},
    songInput: () => ({ connect() {} }),
    dispose() {},
  };
  am.voiceIn = am.ctx.createGain();
  am.voiceGain = am.ctx.createGain();
  am._buffer = (url) => Promise.resolve({ url, duration: 1.5, numberOfChannels: 2, length: 48000 });
  am._snapshotEnter = (bankKey) => {
    snaps.push(bankKey);
    return { bankKey };
  };
  am._snapshotLeave = () => {};
  return { am, started, snaps };
}

describe('Vina Victoria audio, VFX, and animation parity', () => {
  test('buildPlan emits born/die pools and AudioManager routes multi-token expire through die pool', async () => {
    const bornBank = 'battle.ON_UNIT_BORN.token_10040_siege2_vlion';
    const dieBank = 'battle.ON_UNIT_DEAD.token_10040_siege2_vlion';
    const raw = {
      soundFXBanks: [
        { name: bornBank, maxSoundAllowed: 1, popOldest: false, sounds: [sound('p_skill/p_skill_sphkgvlnbth')] },
        { name: dieBank, maxSoundAllowed: 2, popOldest: true, sounds: [sound('p_skill/p_skill_sphkgvlndth')] },
        { name: 'battle.ON_ABILITY_START.token_10040_siege2_vlion.combat.0', maxSoundAllowed: 2, popOldest: true, sounds: [sound('p_atk/p_atk_sphkgslhatk_vln')] },
        { name: 'battle.ON_ABILITY_HIT.token_10040_siege2_vlion.combat.0', maxSoundAllowed: 2, popOldest: true, sounds: [sound('p_imp/p_imp_sphkgslhatk_vln')] },
      ],
    };
    const { template } = buildPlan({
      assets07: { operators: {}, tokens: { token_10040_siege2_vlion: {} } },
      ops03: {},
      enemies05: {},
      maps05: {},
      modelsData: {},
      audio: indexAudio(raw),
    });
    const vlion = template.audio.sfx.units.token_10040_siege2_vlion;
    assert.equal(vlion.pools.born, bornBank);
    assert.equal(vlion.pools.die, dieBank);
    const resolvedPools = resolveTemplate(template.audio.sfx.pools, { root: '.', spine: new Map() }).value;
    assert.equal(resolvedPools[bornBank].maxSoundAllowed, 1);
    assert.equal(resolvedPools[bornBank].popOldest, false);
    assert.equal(resolvedPools[dieBank].maxSoundAllowed, 2);
    assert.equal(resolvedPools[dieBank].popOldest, true);

    const bornUrl = '/assets/audio/sfx/player/p_skill/p_skill_sphkgvlnbth.mp3';
    const dieUrl = '/assets/audio/sfx/player/p_skill/p_skill_sphkgvlndth.mp3';
    const skadiUrl = '/assets/audio/sfx/player/p_skill/p_skill_skadi2.mp3';
    const manifest = {
      audio: {
        sfx: {
          units: {
            token_10040_siege2_vlion: {
              born: bornUrl,
              die: dieUrl,
              pools: { born: bornBank, die: dieBank },
              groups: { born: 'Battle_P_SAtk', die: 'Battle_P_SAtk' },
            },
            char_1012_skadi2: {
              born: skadiUrl,
            },
          },
          pools: {
            [bornBank]: { maxSoundAllowed: 1, popOldest: false, group: 'Battle_P_SAtk', sounds: { 'player/p_skill/p_skill_sphkgvlnbth.mp3': { minPitch: 1, maxPitch: 1, delay: 0 } } },
            [dieBank]: { maxSoundAllowed: 2, popOldest: true, group: 'Battle_P_SAtk', sounds: { 'player/p_skill/p_skill_sphkgvlndth.mp3': { minPitch: 1, maxPitch: 1, delay: 0 } } },
          },
        },
      },
    };
    const { am, started, snaps } = makeAudioHarness(manifest);
    am.handleBattleEvents([
      ['spawn', { id: 1, kind: 'token', side: 'ally', defId: 'token_10040_siege2_vlion', spine: 'token_10040_siege2_vlion' }],
      ['spawn', { id: 2, kind: 'token', side: 'ally', defId: 'token_10040_siege2_vlion', spine: 'token_10040_siege2_vlion' }],
      ['spawn', { id: 3, kind: 'token', side: 'ally', defId: 'token_10040_siege2_vlion', spine: 'token_10040_siege2_vlion' }],
      ['spawn', { id: 4, kind: 'op', side: 'ally', defId: 'char_1012_skadi2', spine: 'char_1012_skadi2' }],
      ['deploy', 1],
      ['deploy', 2],
      ['deploy', 3],
      ['deploy', 4],
    ]);
    await microTick();
    await microTick();
    // born pool: maxSoundAllowed 1, popOldest false -> exactly 1 born started (2 rejected by pool cap, Skadi2 adds 1 + snapshot)
    assert.equal(started.filter((u) => u === bornUrl).length, 1);
    assert.ok(snaps.includes('battle.ON_UNIT_BORN.char_1012_skadi2'), 'unpooled born preserves snapshot hook');

    started.length = 0;
    am.handleBattleEvents([
      ['die', 1, 'expired'],
      ['die', 2, 'expired'],
      ['die', 3, 'expired'],
    ]);
    await microTick();
    await microTick();
    // die pool: maxSoundAllowed 2, popOldest true -> all 3 start without URL_GAP_MS drop, 2 active voices remain in pool
    assert.equal(started.filter((u) => u === dieUrl).length, 3);
    assert.equal((am.poolVoices.get(dieBank) || []).length, 2);
  });

  test('FxWiring auto-stops looping one-shot hit and birth prefabs without truncating normal hits', async () => {
    const defs = new Map([
      ['siege2_skill_03_hit_01_epoque#50', { isLoop: true, ps: [{ looping: false, duration: 2 }, { looping: true, duration: 5 }] }],
      ['siege2_skill_03_hit_01', { isLoop: false, ps: [{ looping: false, duration: 2 }] }],
      ['token_siege2_vlion_birth_01', { isLoop: true, ps: [{ looping: true, duration: 2 }, { looping: false, duration: 1 }] }],
    ]);
    const index = {
      format: 'fx-index',
      version: 3,
      units: {
        char_1019_siege2: {
          kind: 'char',
          modes: [{ name: 'Default', attack: { class: 'MeleeAttack', cast: [], hit: [{ effects: ['siege2_skill_03_hit_01'], oneshot: 1 }] } }],
          skills: {},
        },
        token_10040_siege2_vlion: {
          kind: 'token',
          modes: [],
          skills: {},
          startEffect: 'token_siege2_vlion_birth_01',
        },
      },
      skills: {},
      projectiles: {},
      skins: {},
      skinFx: { 'epoque#50': { siege2_skill_03_hit_01: 'siege2_skill_03_hit_01_epoque#50' } },
      generic: { hit: { phys: 'siege2_skill_03_hit_01', arts: 'siege2_skill_03_hit_01', enemy: 'siege2_skill_03_hit_01', heal: 'siege2_skill_03_hit_01' }, die: {}, birth: {}, status: {} },
      prefabs: {
        'siege2_skill_03_hit_01': { file: 'a.json' },
        'siege2_skill_03_hit_01_epoque#50': { file: 'b.json' },
        'token_siege2_vlion_birth_01': { file: 'c.json' },
        'late_loop_hit': { file: 'd.json' },
      },
    };
    const handles = [];
    const ofx = {
      active: true,
      time: 0,
      lite: false,
      tier: 'full',
      timers: [],
      lib: {
        has: (k) => !!index.prefabs[k],
        def: (k) => defs.get(k) || null,
        index: async () => index,
        preload: async () => 0,
      },
      spawn(key) {
        const h = { key, stopped: false, get alive() { return !this.stopped; }, stop() { this.stopped = true; } };
        handles.push(h);
        return h;
      },
    };
    const views = new Map();
    const w = new FxWiring(ofx, { speed: () => 10, record: () => null, view: (id) => views.get(id) || null });
    await w.ready();
    const mk = (id, key, model = null) => {
      const enemy = key.startsWith('enemy_');
      const v = {
        id, x: 5, y: 5, z: 0, facing: 1, isEnemy: enemy, alive: true, flags: 0,
        info: { id, spine: key, defId: key, side: enemy ? 'enemy' : 'ally', kind: enemy ? 'enemy' : 'token', ...(model ? { model } : null) },
      };
      views.set(id, v);
      return v;
    };
    const stepTo = (targetTime) => {
      while (ofx.time < targetTime - 1e-9) {
        ofx.time = Math.min(targetTime, ofx.time + 0.1);
        w.tick(0.1, [...views.values()]);
      }
    };

    const epoqueVina = mk(1, 'char_1019_siege2', 'char_1019_siege2@epoque#50');
    const normalVina = mk(2, 'char_1019_siege2');
    const foe = mk(3, 'enemy_1');
    const lion = mk(4, 'token_10040_siege2_vlion');

    w.attack(epoqueVina, foe, 'none', 0);
    w.damage(foe, 'true', epoqueVina, 0);
    w.attack(normalVina, foe, 'none', 0);
    w.damage(foe, 'true', normalVina, 0);
    w.birth(lion);

    // Deferred prefab (unloaded at spawn, finishes loading before CAST_LOOP_S)
    const lateH = ofx.spawn('late_loop_hit');
    w._capLoopingOneShot(lateH);
    defs.set('late_loop_hit', { isLoop: true, ps: [{ looping: false, duration: 1.5 }] });

    const hEpoque = handles.find((h) => h.key === 'siege2_skill_03_hit_01_epoque#50');
    const hNormal = handles.find((h) => h.key === 'siege2_skill_03_hit_01');
    const hBirth = handles.find((h) => h.key === 'token_siege2_vlion_birth_01');
    assert.ok(hEpoque && hNormal && hBirth);

    stepTo(0.9);
    assert.equal(hBirth.stopped, false);
    assert.equal(hEpoque.stopped, false);
    stepTo(1.1);
    assert.equal(hBirth.stopped, true, 'vlion birth stops after its 1s non-looping particle system');
    assert.equal(hEpoque.stopped, false, '2s hit stays alive past 1.1s');
    assert.equal(lateH.stopped, false, 'deferred 1.5s hit still running at 1.1s');
    stepTo(CAST_LOOP_S + 1.0);
    assert.equal(lateH.stopped, true, 'deferred looping hit stops at 1.5s');
    stepTo(2.1);
    assert.equal(hEpoque.stopped, true, 'epoque#50 hit stops after its 2s non-looping particle system');
    assert.equal(hNormal.stopped, false, 'non-looping normal hit is never force-stopped');
  });

  test('skchr_siege2_1 covers procedural aoe and windCasts forwards skillOn to castStart', () => {
    assert.equal(coverOf('skchr_siege2_1', 'aoe'), true);

    const calls = [];
    const view = {
      id: 1,
      alive: true,
      info: { id: 1, defId: 'chess_char_6_07_b', spine: 'char_1019_siege2' },
      actor: { windSkip: 0, windCastLeft: 0.5, skillAhead: false },
      castAttack: () => true,
    };
    const views = new Map([[1, view]]);
    const windup = createWindUpLookahead({
      views,
      woundUp: new WeakSet(),
      castStart: (v, tgt, kind, info) => calls.push({ v, tgt, kind, info }),
    });
    const events = [
      { t: 1.0, e: ['atkCast', 1, 0.3, 2, 'none'] },
      { t: 1.3, e: ['skill', 1, 1] },
    ];
    const interp = {
      snaps: [],
      forEachUpcoming(from, to, fn) {
        for (const item of events) if (item.t > from && item.t <= to) fn(item.e, item.t);
      },
    };
    windup.run(interp, 0.95, 0.917);
    windup.run(interp, 1.05, 1.017);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].info.skillOn, true);
  });

  test('Golden Vow plays Die_2 when expiring and Die_1 on combat defeat', async () => {
    assert.equal(EXPIRE_DIE_CLIPS.token_10040_siege2_vlion, 'Die_2');
    const entry = {
      skel: '/s/vlion.skel',
      atlas: '/s/vlion.atlas',
      anims: { idle: 'Idle', attack: { loop: 'Attack' }, die: 'Die_1' },
      animations: { Idle: 1.333, Attack: 1.267, Die_1: 1.0, Die_2: 1.0 },
      hits: { Attack: [0.5] },
    };
    assert.equal(dieClipDur(entry, 'Die_2'), 1.0);
    const store = {
      picture: () => null,
      image: async () => null,
      hasBack: () => false,
      spineEntry: () => entry,
      spine: {
        acquire: async () => ({
          animations: [{ name: 'Idle' }, { name: 'Attack' }, { name: 'Die_1' }, { name: 'Die_2' }],
        }),
        release() {},
      },
    };
    const spawn = async (id) => {
      const ctx = fakeViewCtx(fake.P, { assets: store, cam: () => presetCamera('prep', { width: 1280, height: 720 }) });
      const v = new UnitView(ctx, {
        id, side: 'ally', kind: 'token', defId: 'token_10040_siege2_vlion', spine: 'token_10040_siege2_vlion',
        x: 5, y: 10, maxHp: 100,
      });
      await microTick();
      await microTick();
      return v;
    };

    const expiredLion = await spawn(10);
    expiredLion.die(false, 'expired');
    assert.equal(expiredLion.actor.current, 'Die_2');

    const killedLion = await spawn(11);
    killedLion.die(false, 'killed');
    assert.equal(killedLion.actor.current, 'Die_1');
  });
});
