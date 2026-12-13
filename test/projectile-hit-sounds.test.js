// test/projectile-hit-sounds.test.js — (fork, 2026-12-13) a projectile's own hit sound: the client rings a projectile's
// ON_PROJECTILE_HIT / _REACH bank when that projectile reaches its target. tools/assets/plan.mjs PROJECTILE_HIT_BANKS
// writes it per operator (manifest `projHits`); render/vfx/wiring.js _arrive reports the drawn arrival and audio.js
// projectileHit plays the shooter's entry. 流星: her arrows landed silently before [src: official CN audio_data
// soundFXBanks battle.ON_PROJECTILE_HIT.projectile_arrow, battle.ON_PROJECTILE_REACH.projectile_shotst_s1 / _s2].

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AudioManager } from '../public/js/audio.js';

const A = JSON.parse(readFileSync(new URL('../data/assets.json', import.meta.url), 'utf8'));
const U = A.audio.sfx.units;
const file = (u) => String(u).split('/').pop();

test('the manifest: 流星\'s projectile hits, her release and her S2 volley\'s release', () => {
  const m = U.char_126_shotst;
  assert.equal(file(m.projHits.projectile_arrow.url), 'p_imp_arrow_n.mp3');
  assert.equal(m.projHits.projectile_arrow.pool, 'battle.ON_PROJECTILE_HIT.projectile_arrow');
  assert.equal(file(m.projHits.projectile_shotst_s1.url), 'p_imp_arrow_h.mp3');
  assert.equal(file(m.projHits.projectile_shotst_s2.url), 'p_imp_arrow_h.mp3');
  for (const p of Object.values(m.projHits)) assert.ok(A.audio.sfx.pools[p.pool], `pool ${p.pool}`);
  // the release stays her attack's ON_ABILITY_HIT (the sim lands her shot in its release tick)
  assert.equal(file(m.hit), 'p_atk_arrow_n.mp3');
  assert.equal(m.attack, undefined, 'no swing bank of her own');
  assert.equal(m.keySounds.projectile_shotst_s2.pool, 'battle.ON_ABILITY_HIT.skchr_shotst_2');
});

function fakeWindow() {
  const listeners = new Map();
  class Param { constructor() { this.value = 1; } setValueAtTime(v) { this.value = v; } linearRampToValueAtTime(v) { this.value = v; } setTargetAtTime(v) { this.value = v; } cancelScheduledValues() {} }
  class Node { connect() {} disconnect() {} }
  class Gain extends Node { constructor() { super(); this.gain = new Param(); } }
  class Src extends Node { constructor() { super(); this.playbackRate = new Param(); } start() {} stop() {} }
  class Ctx {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = new Node(); }
    createGain() { return new Gain(); }
    createBufferSource() { return new Src(); }
    decodeAudioData(ab, ok) { ok({ duration: 1 }); }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
  }
  return { win: { AudioContext: Ctx, document: { hidden: false, addEventListener() {} }, addEventListener(t, fn) { listeners.set(t, fn); }, removeEventListener() {} }, fire: (t) => listeners.get(t)?.() };
}

test('the client: a projectile\'s hit plays its shooter\'s entry, and only its shooter\'s', async () => {
  const fw = fakeWindow();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools: { p: { maxSoundAllowed: 2, popOldest: true, sounds: {} } },
    units: {
      char_a: { hit: '/s/release.mp3', projHits: { projectile_arrow: { url: '/s/arrowhit.mp3', pool: 'p' } } },
      char_b: { hit: '/s/other.mp3' },
    } } } };
  try {
    const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => 0 });
    a.install();
    fw.fire('pointerdown');
    await new Promise((r) => setTimeout(r, 10));
    a.setFieldUnits([{ id: 1, kind: 'char', side: 'ally', defId: 'char_a', spine: 'char_a' },
      { id: 2, kind: 'char', side: 'ally', defId: 'char_b', spine: 'char_b' }]);
    const requested = [];
    const buffer = a._buffer.bind(a);
    a._buffer = (url) => { requested.push(file(url)); return buffer(url); };
    const hit = async (pk, id) => { requested.length = 0; a.projectileHit(pk, id); await new Promise((r) => setTimeout(r, 10)); return [...requested]; };
    assert.deepEqual(await hit('projectile_arrow', 1), ['arrowhit.mp3'], 'her arrow lands');
    assert.deepEqual(await hit('projectile_arrow', 2), [], 'another unit\'s shot of that projectile: not her sound');
    assert.deepEqual(await hit('projectile_other', 1), [], 'a projectile she has no entry for');
    assert.deepEqual(await hit('projectile_arrow', 99), [], 'an unknown unit');
  } finally {
    globalThis.fetch = origFetch;
  }
});
