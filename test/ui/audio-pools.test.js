// #680: official bank limits, takeover, pitch, delay and field sound cleanup; no real audio, network or clocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioManager, POP_FADE_S, MAX_VIRTUAL_VOICES, ENVELOPE_STEP_S, SKILL_LOOP_BANKS, bufferEnvelope, envelopeAt } from '../../public/js/audio.js';

const PATH = 'player/p_atk/test_n.mp3';
const URL = `/assets/audio/sfx/${PATH}`;
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const pool = (id = 'bank', overrides = {}) => ({
  id, maxSoundAllowed: 2, popOldest: true,
  sounds: { [PATH]: { minPitch: 0.8, maxPitch: 1.2, delay: 0 } }, ...overrides,
});

function fixture(t) {
  const sources = [];
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  const gains = [];
  const a = new AudioManager({ win: null, random: () => 0.5 });
  a.ctx = {
    currentTime: 10,
    createGain: () => {
      const g = {
        ramps: [],
        sets: [],
        gain: {
          value: 1,
          cancelScheduledValues() {},
          setValueAtTime(v, at) { g.sets.push([v, at]); },
          linearRampToValueAtTime(v, at) { g.ramps.push([v, at]); },
        },
        connect() {},
        disconnect() {},
      };
      gains.push(g);
      return g;
    },
    createBufferSource() {
      const src = {
        playbackRate: { value: 1 }, stopped: 0, disconnected: 0,
        connect() {}, disconnect() { this.disconnected++; },
        start(at, offset = 0) { this.at = at; this.offset = offset; },
        stop() { this.stopped++; this.onended?.(); },
      };
      sources.push(src);
      return src;
    },
  };
  a.sfxGain = {};
  a.voiceGain = {};
  a._buffer = async () => ({ duration: 2 });
  a.limiter.unitCooldownMs = 0;
  a.limiter.urlGapMs = 0;
  t.after(() => { a.stopFieldSounds(); a.stopBondCue(); for (const src of sources) src.onended?.(); });
  return {
    a, sources, gains, now: (ms) => { now = ms; },
    advance(ms) { a.ctx.currentTime += ms / 1000; now += ms; t.mock.timers.tick(ms); },
    async play(p = pool(), url = URL, unitKey = 'u') {
      a._play(url, { volume: 0.55, limited: true, unitKey, pool: p });
      await flush();
    },
  };
}

test('popOldest stops the oldest instance, admits the newest and releases exactly once', async (t) => {
  const f = fixture(t);
  await f.play(); await f.play(); await f.play();
  assert.deepEqual(f.sources.map(s => s.stopped), [1, 0, 0]);
  assert.equal(f.a.limiter.active, 2);
  f.sources[0].onended(); // a late browser callback after takeover
  assert.equal(f.a.limiter.active, 2);
  await f.play();
  assert.deepEqual(f.sources.map(s => s.stopped), [1, 1, 0, 0]);
  f.sources[2].onended(); f.sources[3].onended();
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
});

test('popOldest false drops new instances across files in the same bank until one ends', async (t) => {
  const f = fixture(t), p = pool('bank', { maxSoundAllowed: 1, popOldest: false });
  await f.play(p); await f.play(p, '/assets/audio/sfx/other.mp3');
  assert.equal(f.sources.length, 1);
  assert.equal(f.sources[0].stopped, 0);
  f.sources[0].onended();
  await f.play(p, '/assets/audio/sfx/other.mp3');
  assert.equal(f.sources.length, 2);
  assert.equal(f.a.limiter.active, 1);
});

test('distinct banks sharing a file have independent caps; an official cap above two is honored', async (t) => {
  const f = fixture(t);
  const a = pool('a', { maxSoundAllowed: 3, popOldest: false });
  for (let i = 0; i < 4; i++) await f.play(a);
  await f.play(pool('b', { maxSoundAllowed: 1 }));
  assert.equal(f.sources.length, 4);
  assert.equal(f.a.poolVoices.get('a').length, 3);
  assert.equal(f.a.poolVoices.get('b').length, 1);
  assert.ok(f.sources.every(s => s.stopped === 0));
});

test('a full global budget still permits takeover inside a full pool while virtualizing global overflow', async (t) => {
  const f = fixture(t);
  const max = f.a.limiter.maxVoices; // (fork) the official 32 (audio.js MAX_VOICES)
  assert.equal(max, 32);
  for (let i = 0; i < max; i++) await f.play(pool(`bank${i}`, { maxSoundAllowed: 1 }));
  // Same bus + fresher sequence demotes the oldest real voice (bank0) to virtual
  await f.play(pool('unrelated'));
  assert.equal(f.sources.length, max + 1);
  assert.equal(f.sources[0].stopped, 1);
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.a.limiter.active, max);
  // Per-bank popOldest still replaces only its own bank without touching another bank
  await f.play(pool('bank3', { maxSoundAllowed: 1 }));
  assert.equal(f.sources.length, max + 2);
  assert.equal(f.sources[3].stopped, 1);
  assert.equal(f.sources.filter(s => s.stopped).length, 2);
  assert.equal(f.a.limiter.active, max);
  assert.equal(f.a.virtualVoices.size, 1);
});

test('pitch uses each file range, including fixed pitches and both ends of a variable range', async (t) => {
  const f = fixture(t);
  for (const [i, lo, hi, roll, expected] of [
    [0, 0.8, 1.2, 0, 0.8], [1, 0.8, 1.2, 1, 1.2], [2, 0.9, 1.1, 0.25, 0.95],
    [3, 1, 1, 0.7, 1], [4, 0.8, 0.8, 0.1, 0.8],
  ]) {
    f.a.random = () => roll;
    await f.play(pool(`pitch${i}`, { sounds: { [PATH]: { minPitch: lo, maxPitch: hi, delay: 0 } } }));
    assert.ok(Math.abs(f.sources[i].playbackRate.value - expected) < 1e-12);
  }
});

test('the selected fallback file and hashed URL choose their own pitch and delay in AudioContext seconds', async (t) => {
  const f = fixture(t);
  const p = pool('bank', { sounds: {
    [PATH]: { minPitch: 1, maxPitch: 1, delay: 0 },
    'player/fallback.mp3': { minPitch: 0.5, maxPitch: 0.5, delay: 0.1 },
  } });
  await f.play(p, '/assets/~0123456789abcdef/audio/sfx/player/fallback.mp3');
  assert.equal(f.sources.length, 0);
  f.advance(100);
  assert.equal(f.sources[0].at, 10.1);
  assert.equal(f.sources[0].playbackRate.value, 0.5);
});

test('delayed requests use no playing slots and only take over when playback is due', async (t) => {
  const f = fixture(t), p = pool('bank', { maxSoundAllowed: 1, sounds: { [PATH]: { minPitch: 1, maxPitch: 1, delay: 1 } } });
  await f.play(p); f.advance(500); await f.play(p);
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.limiter.active, 0);
  f.advance(500);
  assert.equal(f.sources[0].at, 11);
  assert.equal(f.sources[0].stopped, 0);
  assert.equal(f.a.limiter.active, 1);
  f.advance(500);
  assert.equal(f.sources[0].stopped, 1);
  assert.equal(f.a.limiter.active, 1);
});

test('the stream honours official pool caps at rapid (< 160 ms) cadence while unpooled cues retain 160 ms / 45 ms gaps', async (t) => {
  const f = fixture(t), p = pool('bank', { maxSoundAllowed: 2, popOldest: false });
  f.a.limiter.unitCooldownMs = 160; f.a.limiter.urlGapMs = 45;
  // Pool-backed requests ignore UNIT_COOLDOWN_MS and URL_GAP_MS: two 20 ms strikes both admit immediately
  await f.play(p, URL, 'one');
  f.now(20); await f.play(p, URL, 'one');
  assert.equal(f.sources.length, 2, 'pool-backed rapid hits bypass 160 ms / 45 ms gates');
  // Unpooled _play(limited: true) still retains SfxLimiter gaps
  f.a._play('/assets/audio/sfx/legacy.mp3', { limited: true, unitKey: 'legacy' });
  await flush();
  f.now(50);
  f.a._play('/assets/audio/sfx/legacy.mp3', { limited: true, unitKey: 'legacy' });
  await flush();
  assert.equal(f.sources.length, 3, 'second unpooled cue within 45 ms / 160 ms is gated');
  f.now(220);
  f.a._play('/assets/audio/sfx/legacy.mp3', { limited: true, unitKey: 'legacy' });
  await flush();
  assert.equal(f.sources.length, 4);
});

test('per-sound minVolume/maxVolume applies cleanly without double-multiplying mix.vol and clamps >1 to 1', async () => {
  const ctx = {
    currentTime: 10,
    gains: [],
    createGain() {
      const g = { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} };
      ctx.gains.push(g);
      return g;
    },
    createBufferSource() {
      return { playbackRate: { value: 1 }, connect() {}, disconnect() {}, start() {}, stop() {} };
    },
  };
  const a = new AudioManager({ win: null, random: () => 0.5 });
  a.ctx = ctx;
  a.sfxGain = {};
  a._buffer = async () => ({ duration: 0.5, numberOfChannels: 1 });
  const quietPool = {
    id: 'quiet', maxSoundAllowed: 2, popOldest: true,
    sounds: {
      'player/q.mp3': { minPitch: 1, maxPitch: 1, delay: 0, minVolume: 0.7, maxVolume: 0.7 },
      'player/loud.mp3': { minPitch: 1, maxPitch: 1, delay: 0, minVolume: 1.5, maxVolume: 1.5 },
    },
  };
  a.getManifest = () => ({ audio: { sfx: {
    pools: { quiet: quietPool },
    units: {
      char_q: { attack: '/assets/audio/sfx/player/q.mp3', pools: { attack: 'quiet' }, mix: { attack: { vol: 0.7 } } },
      char_l: { attack: '/assets/audio/sfx/player/loud.mp3', pools: { attack: 'quiet' }, mix: { attack: { vol: 1.5 } } },
    },
  } } });
  a.unit('char_q', 'attack', 'u1');
  await flush();
  assert.ok(Math.abs(ctx.gains[0].gain.value - 0.7) < 1e-9, 'not squared when both mix.vol and sound minVolume exist');
  a.unit('char_l', 'attack', 'u2');
  await flush();
  assert.equal(ctx.gains[1].gain.value, 1, 'clamped to 1.0 like Unity AudioSource.volume');
  a._playBank('/assets/audio/sfx/player/q.mp3', 'quiet', 1);
  await flush();
  assert.ok(Math.abs(ctx.gains[2].gain.value - 0.7) < 1e-9, '_admitBank honors per-sound minVolume');
});

test('pending downloads never steal; the oldest started instance is replaced after out-of-order decode', async (t) => {
  const f = fixture(t), p = pool('bank', { maxSoundAllowed: 1 });
  await f.play(p);
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  await f.play(p, '/assets/audio/sfx/slow.mp3');
  assert.equal(f.sources[0].stopped, 0);
  f.a._buffer = async () => ({ duration: 2 });
  await f.play(p);
  assert.equal(f.sources[0].stopped, 1);
  resolve({ duration: 2 }); await flush();
  assert.deepEqual(f.sources.map(s => s.stopped), [1, 1, 0]);
  assert.equal(f.a.limiter.active, 1);
});

test('decode failures and node/start failures leave no pool or limiter slots occupied', async (t) => {
  const f = fixture(t);
  f.a._buffer = async () => null;
  await f.play();
  f.a._buffer = async () => { throw Error('decode'); };
  await f.play();
  assert.equal(f.sources.length, 0);
  f.a._buffer = async () => ({ duration: 2 });
  const create = f.a.ctx.createBufferSource;
  f.a.ctx.createBufferSource = () => { throw Error('source'); };
  await f.play();
  f.a.ctx.createBufferSource = () => ({ ...create(), start() { throw Error('start'); } });
  await f.play();
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
});

test('mute or a changed context during decode cancels a pending source', async (t) => {
  const f = fixture(t);
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  await f.play(); f.a.volumes.muted = true;
  resolve({ duration: 2 }); await flush();
  assert.equal(f.sources.length, 0);
  f.a.volumes.muted = false;
  await f.play(); f.a.ctx = null;
  resolve({ duration: 2 }); await flush();
  assert.equal(f.sources.length, 0);
});

test('safety cleanup accounts for both pitch-adjusted duration and delay', async (t) => {
  const f = fixture(t);
  await f.play(pool('bank', { sounds: { [PATH]: { minPitch: 0.5, maxPitch: 0.5, delay: 1 } } }));
  assert.equal(f.a.limiter.active, 0);
  f.advance(1000);
  f.advance(4249);
  assert.equal(f.a.limiter.active, 1);
  t.mock.timers.tick(1);
  assert.equal(f.a.limiter.active, 0);
  f.sources[0].onended();
  assert.equal(f.a.limiter.active, 0);
});

test('unit playback picks the normal/mode pool and preserves the official pool on cosmetic fallback', async (t) => {
  const f = fixture(t);
  const normal = pool('normal'), mode = pool('mode', { sounds: { [PATH]: { minPitch: 1, maxPitch: 1, delay: 0.1 } } });
  const manifest = { audio: { sfx: { units: { char_test: {
    attack: URL, attacks: { 2: URL }, pools: { attack: 'normal' }, attackPools: { 2: 'mode' },
  } }, pools: { normal, mode } } } };
  f.a.getManifest = () => manifest;
  f.a.unit('char_test', 'attack', 1, 2, false); await flush();
  f.a.unit('char_test', 'attack', 2, 2, true); await flush();
  assert.equal(f.sources[0].at, 10);
  f.advance(100);
  assert.equal(f.sources[1].at, 10.1);
  manifest.audio.sfx.units.char_test.attacks[2] = '/p/plugin/bad.mp3';
  f.a.fellBack.add('/p/plugin/bad.mp3');
  f.a._buffer = async url => {
    if (url === '/p/plugin/bad.mp3') { manifest.audio.sfx.units.char_test.attacks[2] = URL; return null; }
    return { duration: 2 };
  };
  f.a.unit('char_test', 'attack', 3, 2, true); await flush(); await flush();
  f.advance(100);
  assert.ok(Math.abs(f.sources[2].at - 10.2) < 1e-12);
  assert.equal(f.a.poolVoices.get('mode').length, 2);
});

test('a zero bank cap stays bounded by 32 real voices while virtualizing overflow up to 512', async (t) => {
  const f = fixture(t), p = pool('bank', { maxSoundAllowed: 0 });
  const max = f.a.limiter.maxVoices;
  assert.equal(max, 32);
  for (let i = 0; i < max + 1; i++) await f.play(p);
  assert.equal(f.a.limiter.active, max);
  assert.equal(f.a.realVoices.size, max);
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.sources[0].stopped, 1);
});

// Separate wall/audio clocks: timers can fire while Web Audio is suspended. No real timers or game files.
function streamFixture(t, delay = 0.6) {
  let wall = 0, audio = 0, serial = 0;
  const timers = new Map(), sources = [];
  t.mock.method(performance, 'now', () => wall);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    const id = ++serial;
    timers.set(id, { at: wall + ms, fn });
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  const p = pool('bank', { sounds: { [PATH]: { minPitch: 1, maxPitch: 1, delay } } });
  const manifest = { audio: { sfx: { units: { char_test: { attack: URL, pools: { attack: 'bank' } } }, pools: { bank: p } } } };
  const a = new AudioManager({ win: null, random: () => 0.5, getManifest: () => manifest });
  a.ctx = {
    state: 'running', get currentTime() { return audio; },
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
    createBufferSource() {
      const src = {
        playbackRate: { value: 1 }, stopped: 0, heard: false, ended: false, connected: false,
        connect() { this.connected = true; }, disconnect() { this.connected = false; },
        start(at = audio) { this.at = at; this.endAt = at + this.buffer.duration / this.playbackRate.value; },
        stop() { this.stopped++; this.ended = true; this.onended?.(); },
      };
      sources.push(src);
      return src;
    },
  };
  a.sfxGain = {};
  a._buffer = async () => ({ duration: 0.8 });
  const step = ms => {
    if (a.ctx.state !== 'running') return;
    audio += ms / 1000;
    for (const s of sources) {
      if (s.ended) continue;
      if (s.at <= audio + 1e-10 && s.connected) s.heard = true;
      if (s.endAt <= audio + 1e-10) { s.ended = true; s.onended?.(); }
    }
  };
  const advance = ms => {
    const target = wall + ms;
    for (let n = 0; n < 10000; n++) {
      let next = null;
      for (const [id, timer] of timers) if (timer.at <= target && (!next || timer.at < next.timer.at)) next = { id, timer };
      if (!next) { step(target - wall); wall = target; return; }
      step(next.timer.at - wall); wall = next.timer.at;
      timers.delete(next.id); next.timer.fn();
    }
    assert.fail('timer loop exceeded 10000 callbacks');
  };
  const enter = (count = 2) => a.setFieldUnits(Array.from({ length: count }, (_, i) => ({ id: i + 1, spine: 'char_test', side: 'ally', kind: 'chess' })));
  enter();
  t.after(() => { for (const src of sources) if (!src.ended) src.stop(); });
  return { a, sources, timers, advance, enter, attack: id => a.handleBattleEvents([['atk', id, 99, 'none']]) };
}

test('a sustained two-unit 4x stream sounds throughout a delay longer than the attack spacing (#680 review)', async (t) => {
  // Cached audio_data.json: Chen's attack bank has delay 0.6 s, cap 2 and popOldest=true.
  const f = streamFixture(t);
  for (let i = 0; i < 120; i++) {
    f.attack(i % 2 + 1); await flush(); f.advance(162.5);
    if (i > 6) assert.ok(f.sources.some(s => s.heard), `silent stream at attack ${i}`);
    assert.ok(f.a.limiter.active <= 2);
  }
  assert.ok(f.sources.filter(s => s.heard).length >= 100);
  assert.ok(f.sources.filter(s => s.stopped).every(s => s.heard), 'takeover only stops sounds that have started');
  f.advance(2000);
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
  assert.equal(f.timers.size, 0);
});

test('field replacement cancels delayed, decoding and playing pool sounds even when unit ids repeat (#680 review)', async (t) => {
  const f = streamFixture(t);
  f.attack(1); await flush(); f.advance(100);
  f.enter(); f.advance(1500);
  assert.equal(f.sources.filter(s => s.heard).length, 0, 'old delayed attack stays silent');
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  f.attack(1); await flush(); f.enter();
  resolve({ duration: 0.8 }); await flush(); f.advance(1500);
  assert.equal(f.sources.filter(s => s.heard).length, 0, 'old decode stays silent');
  f.a._buffer = async () => ({ duration: 0.8 });
  f.attack(1); await flush(); f.advance(601);
  assert.equal(f.a.limiter.active, 1);
  f.enter(0);
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
  assert.ok(f.sources.every(s => !s.connected));
});

test('10000 requests for a stalled buffer share bounded decode work and cannot replay after exit (#680 review)', async (t) => {
  const f = streamFixture(t, 0);
  let resolve, callbacks = 0;
  const pending = new Promise(r => { resolve = r; }), then = pending.then.bind(pending);
  pending.then = (...args) => { callbacks++; return then(...args); };
  f.a._buffer = () => pending;
  for (let field = 0; field < 4; field++) {
    f.enter(60);
    for (let i = 0; i < 2500; i++) { f.attack(i % 60 + 1); f.advance(10); }
  }
  assert.ok(callbacks <= 64, `unbounded decode handlers: ${callbacks}`);
  assert.equal(f.a.limiter.active, 0, 'decoding uses no playing slots');
  f.enter(0); resolve({ duration: 0.8 }); await flush(); f.advance(1000);
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.limiter.active, 0);
});

test('distinct stalled URLs have a bounded subscriber count across repeated field changes', async (t) => {
  const f = fixture(t), resolves = [];
  await f.play();
  f.a._buffer = () => new Promise(resolve => resolves.push(resolve));
  for (let field = 0; field < 4; field++) {
    if (field) f.a.setFieldUnits([]);
    for (let i = 0; i < 1000; i++) await f.play(pool(), `/assets/audio/sfx/stall-${field}-${i}.mp3`, `unit-${i}`);
    assert.ok(resolves.length <= 64, `unbounded stalled downloads: ${resolves.length}`);
    assert.ok(f.a.poolRequests.size <= 64);
    if (!field) assert.equal(f.sources[0].stopped, 0, 'waiting requests never steal a playing voice');
  }
  f.a.setFieldUnits([]);
  for (const resolve of resolves) resolve({ duration: 2 });
  await flush();
  assert.equal(f.sources.length, 1);
  assert.equal(f.a.poolRequests.size, 0);
  assert.equal(f.a.poolLoads.size, 0);
  assert.equal(f.a.limiter.active, 0);
});

test('delayed requests have a separate bound and release their queue entries when due', async (t) => {
  const f = fixture(t), p = pool('bank', { sounds: { [PATH]: { minPitch: 1, maxPitch: 1, delay: 1 } } });
  for (let i = 0; i < 1000; i++) await f.play(p, URL, `unit-${i}`);
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolRequests.size, 64);
  f.advance(1000);
  assert.equal(f.a.poolRequests.size, 0);
  assert.equal(f.a.limiter.active, 2);
  f.advance(2250);
  assert.equal(f.a.limiter.active, 0);
});

test('a stalled decode discards old attacks and coalesces the latest bank/unit request', async (t) => {
  const f = fixture(t);
  let resolve, calls = 0;
  f.a._buffer = () => { calls++; return new Promise(r => { resolve = r; }); };
  await f.play(pool(), URL, 'stale');
  await f.play(pool(), URL, 'fresh');
  f.now(5000);
  await f.play(pool(), URL, 'fresh');
  resolve({ duration: 2 }); await flush();
  assert.equal(calls, 1);
  assert.equal(f.sources.length, 1);
  assert.equal(f.a.poolRequests.size, 0);
});

test('a suspended audio clock does not consume the delay or admit playing voices', async (t) => {
  const f = streamFixture(t);
  f.attack(1); await flush(); f.advance(100);
  f.a.ctx.state = 'suspended';
  f.advance(5000);
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.limiter.active, 0);
  f.a.ctx.state = 'running';
  f.advance(499);
  assert.equal(f.sources.length, 0);
  f.advance(101); // the next wall timer observes that the audio clock has reached the due time
  assert.equal(f.sources.length, 1);
  assert.equal(f.sources[0].heard, true);
});

test('battle/screen cleanup stops playing pools and invalidates delays and decodes without replacing the field', async (t) => {
  const f = fixture(t);
  await f.play();
  await f.play(pool('delayed', { sounds: { [PATH]: { minPitch: 1, maxPitch: 1, delay: 1 } } }));
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  await f.play(pool('decoding'));
  f.a.stopPoolSounds(); f.a.stopPoolSounds();
  assert.equal(f.sources[0].stopped, 1);
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
  assert.equal(f.a.poolRequests.size, 0);
  resolve({ duration: 2 }); await flush(); f.advance(2000);
  assert.equal(f.sources.length, 1);
  assert.equal(f.a.poolLoads.size, 0);
});

for (const [reason, cleanup] of [
  ['field replacement', a => a.setFieldUnits([])],
  ['battle exit', a => a.stopFieldSounds()],
]) test(`a generic leak alarm still decoding at ${reason} never starts afterwards`, async (t) => {
  const f = fixture(t);
  f.a.getManifest = () => ({ audio: { sfx: { battle: { leak: URL } } } });
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  f.a.handleBattleEvents([['leak', 7]]);
  assert.equal(f.a.limiter.active, 1);
  cleanup(f.a);
  resolve({ duration: 1.44 }); await flush();
  assert.equal(f.sources.length, 0, 'the old field cannot start an alarm after its decode finishes');
  assert.equal(f.a.limiter.active, 0, 'the obsolete request releases its voice');
});

test('a current generic battle sound plays and releases its voice once', async (t) => {
  const f = fixture(t);
  f.a.getManifest = () => ({ audio: { sfx: { battle: { heal: URL } } } });
  f.a.battle('heal'); await flush();
  assert.equal(f.sources.length, 1);
  assert.equal(f.a.limiter.active, 1);
  f.sources[0].onended(); f.advance(3000);
  assert.equal(f.a.limiter.active, 0, 'natural end and safety timer do not release twice');
});

test('changing the field preserves a pending UI click', async (t) => {
  const f = fixture(t);
  f.a.getManifest = () => ({ audio: { sfx: { ui: { click: URL } } } });
  let resolve;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  f.a.sfx('click'); f.a.setFieldUnits([]);
  resolve({ duration: 0.1 }); await flush();
  assert.equal(f.sources.length, 1, 'UI feedback does not belong to the departed battle');
  f.sources[0].onended();
  assert.equal(f.a.uiVoices, 0);
});

test('an obsolete generic plugin sound cannot start its fallback after battle cleanup', async (t) => {
  const f = fixture(t);
  let resolve, repicks = 0;
  f.a._buffer = () => new Promise(r => { resolve = r; });
  f.a.fellBack.add(URL);
  f.a._play(URL, { limited: true, again: () => { repicks++; return '/fallback.mp3'; } });
  f.a.stopPoolSounds();
  resolve(null); await flush();
  assert.equal(repicks, 0, 'an old failure does not replay into the new field');
  assert.equal(f.sources.length, 0);
  assert.equal(f.a.limiter.active, 0);
});

for (const outcome of ['decoded', 'missing', 'rejected']) {
  test(`screen cleanup cancels a pending operator voice (${outcome}) without disturbing the next line`, async (t) => {
    const f = fixture(t), loads = [];
    const manifest = { audio: {
      voice: { char_old: { start: '/cn/start.mp3' }, char_new: { select: '/cn/select.mp3' } },
      voiceJp: { char_old: { start: '/jp/start.mp3' } },
    } };
    f.a.getManifest = () => manifest;
    f.a.setVoiceLang('jp');
    f.a._buffer = (url) => new Promise((resolve, reject) => loads.push({ url, resolve, reject }));
    assert.equal(f.a.voice('char_old', 'start'), true);
    assert.equal(loads[0].url, '/jp/start.mp3');
    f.a.stopFieldSounds();
    assert.equal(f.a.voiceGate.playing, null, 'leaving releases the voice channel before the download finishes');
    assert.equal(f.a.voice('char_new', 'select'), true);
    loads[1].resolve({ duration: 2 }); await flush();
    const replacement = f.a.voiceNode;
    assert.equal(replacement?.url, '/cn/select.mp3');
    f.a.fellBack.add('/jp/start.mp3');
    manifest.audio.voiceJp.char_old.start = '/plugin-fallback.mp3';
    if (outcome === 'rejected') loads[0].reject(new Error('download failed'));
    else loads[0].resolve(outcome === 'decoded' ? { duration: 2 } : null);
    await flush();
    assert.equal(loads.length, 2, 'an obsolete failure starts neither a plugin fallback nor another language');
    assert.equal(f.sources.length, 1, 'only the new line starts');
    assert.equal(f.a.voiceNode, replacement);
    assert.equal(f.a.voiceGate.playing?.slot, 'select', 'the old callback cannot release the replacement channel');
  });
}

test('screen cleanup stops playing field sounds once while UI and prep bond feedback keep playing', async (t) => {
  const f = fixture(t);
  f.a.getManifest = () => ({ audio: {
    sfx: { battle: { deploy: '/landing.mp3' }, ui: { click: '/click.mp3', bondUp: '/bond.mp3' } },
    voice: { char_a: { select: '/voice.mp3' } },
  } });
  await f.play();
  const pooled = f.sources[0];
  f.a.voice('char_a', 'select');
  f.a.deployCue({ def: 'char_a', kind: 'op' }, 'old-piece');
  f.a.sfx('click');
  f.a.layerGain('sargonShip', 1);
  await flush();
  const voice = f.a.voiceNode.src, landing = f.a.landVoices[0].src;
  const click = f.sources[3], bond = f.a.bondCueNode.src;
  f.a.stopFieldSounds(); f.a.stopFieldSounds();
  assert.deepEqual([pooled.stopped, voice.stopped, landing.stopped], [1, 1, 1]);
  assert.deepEqual([f.a.limiter.active, f.a.landLimiter.active, f.a.landVoices.length], [0, 0, 0]);
  assert.equal(f.a.voiceGate.playing, null);
  assert.equal(f.a.voiceNode, null);
  assert.deepEqual([click.stopped, bond.stopped], [0, 0]);
  assert.equal(f.a.landStats.stolen, 0, 'field cleanup is not counted as landing takeover');
  f.a.voice('char_a', 'select');
  f.a.deployCue({ def: 'char_a', kind: 'op' }, 'new-piece');
  await flush();
  const nextVoice = f.a.voiceNode;
  voice.onended(); landing.onended(); pooled.onended();
  assert.equal(f.a.voiceNode, nextVoice, 'late end callbacks leave the next line alone');
  assert.equal(f.a.voiceGate.playing?.slot, 'select');
  assert.equal(f.a.landLimiter.active, 1, 'late end callbacks leave the next landing alone');
});

// (fork, attack sound delays follow game speed) the official delay is battle time: the official SoundFX keeps
// ignoreTimeScale beside delay, false on every official sound (Il2Cpp dump.cs SoundFXBank.SoundFX; audio_data
// soundFXBanks sounds[].ignoreTimeScale). Chen's attack bank: delay 0.6 s (streamFixture's default).
const heardCount = (f) => f.sources.filter(s => s.heard).length;

test('game speed 1x: the official 0.6 s attack delay waits 0.6 s', async (t) => {
  const f = streamFixture(t);
  f.attack(1); await flush();
  f.advance(570);
  assert.equal(f.sources.length, 0, 'still waiting at 0.57 s');
  f.advance(60);
  assert.equal(heardCount(f), 1, 'heard by 0.63 s');
});

test('game speed 2x: the official 0.6 s attack delay waits 0.3 s', async (t) => {
  const f = streamFixture(t);
  f.a.setBattleView({ rate: () => 2 });
  f.attack(1); await flush();
  f.advance(270);
  assert.equal(f.sources.length, 0, 'still waiting at 0.27 s');
  f.advance(60);
  assert.equal(heardCount(f), 1, 'heard by 0.33 s, half the 1x wait');
});

test('a speed change during the attack delay takes hold from then on', async (t) => {
  const f = streamFixture(t);
  const speed = { now: 1 };
  f.a.setBattleView({ rate: () => speed.now });
  f.attack(1); await flush();
  f.advance(200);                 // 0.2 battle s used at 1x, 0.4 left
  speed.now = 4;                  // the rest at 4x: 0.1 s
  f.advance(80);
  assert.equal(f.sources.length, 0, 'still waiting 0.08 s after the change');
  f.advance(80);                  // the change takes hold within one battle tick: due by about 0.33 s
  assert.equal(heardCount(f), 1, 'heard by 0.36 s, not 0.6 s');
});

test('paused (rate 0) holds the attack delay; resuming runs the whole delay', async (t) => {
  const f = streamFixture(t);
  const speed = { now: 0 };
  f.a.setBattleView({ rate: () => speed.now });
  f.attack(1); await flush();
  f.advance(3000);
  assert.equal(f.sources.length, 0, 'paused 3 s: still waiting');
  assert.equal(f.a.poolRequests.size, 1, 'the request is still pending, held');
  speed.now = 1;
  f.advance(570);
  assert.equal(f.sources.length, 0, 'resumed: the full 0.6 battle s still has to pass');
  f.advance(100);                 // the resume takes hold within one battle tick
  assert.equal(heardCount(f), 1);
});

test('a request dropped during the attack delay (field change, mute) never plays and leaves no timer', async (t) => {
  const f = streamFixture(t);
  f.attack(1); await flush();
  f.advance(300);
  assert.equal(f.a.poolRequests.size, 1);
  f.a.stopPoolSounds();           // a field change invalidates it: _dropPoolRequest clears its pending timer
  assert.equal(f.a.poolRequests.size, 0);
  assert.equal(f.timers.size, 0, 'the delay timer was cleared');
  f.advance(1000);
  assert.equal(f.sources.length, 0, 'the old field\'s attack stays silent');
  f.attack(2); await flush();
  f.advance(300);
  f.a.volumes.muted = true;       // mute: the next step drops it
  f.advance(1000);
  assert.equal(f.a.poolRequests.size, 0);
  assert.equal(f.sources.length, 0, 'muted mid-wait: dropped');
});

test('precomputed 20 ms RMS envelope tracks decaying waveform energy and defaults missing PCM to 1', () => {
  assert.equal(ENVELOPE_STEP_S, 0.02);
  assert.equal(bufferEnvelope({ duration: 1 }), null);
  assert.equal(envelopeAt(null, 0.5), 1);
  const sampleRate = 1000;
  const pcm = new Float32Array(100); // 100 ms total = 5 frames of 20 ms
  for (let i = 0; i < 20; i++) pcm[i] = 0.8;
  for (let i = 20; i < 100; i++) pcm[i] = 0.05;
  const buf = { duration: 0.1, sampleRate, length: pcm.length, numberOfChannels: 1, getChannelData: () => pcm };
  const env = bufferEnvelope(buf);
  assert.equal(env.length, 5);
  assert.equal(bufferEnvelope(buf), env, 'WeakMap caches per AudioBuffer');
  assert.ok(Math.abs(envelopeAt(env, 0.005) - 0.8) < 1e-6);
  assert.ok(Math.abs(envelopeAt(env, 0.05) - 0.05) < 1e-6);
  assert.equal(envelopeAt(env, 0.2), 0);
});

test('virtual voice pool: louder bus demotes quietest real voice', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`e${i}`, { maxSoundAllowed: 1, group: 'Battle_E_NAtk' }));
  }
  assert.equal(f.a.realVoices.size, 32);
  await f.play(pool('s3', { maxSoundAllowed: 1, group: 'Battle_P_SAtk' }));
  assert.equal(f.a.limiter.active, 32);
  assert.equal(f.a.realVoices.size, 32);
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.sources[0].stopped, 1, 'quietest enemy attack demoted to virtual');
});

test('virtual voice pool: quieter incoming voice starts virtual directly without stopping louder real voices', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`imp${i}`, { maxSoundAllowed: 1, group: 'Battle_Skill_Important' }));
  }
  const beforeLen = f.sources.length;
  await f.play(pool('quietE', { maxSoundAllowed: 1, group: 'Battle_E_NAtk' }));
  assert.equal(f.sources.length, beforeLen, 'quieter incoming never stops a louder real voice');
  assert.ok(f.sources.every(s => s.stopped === 0));
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.a.poolVoices.get('quietE').length, 1);
});

test('virtual voice pool: decayed reverb tail yields before equal-bus louder sustained sound', async (t) => {
  const f = fixture(t);
  const sampleRate = 1000;
  const pcmDecay = new Float32Array(2000);
  for (let i = 0; i < 40; i++) pcmDecay[i] = 1.0;
  for (let i = 40; i < 2000; i++) pcmDecay[i] = 0.01;
  const pcmSteady = new Float32Array(2000).fill(0.5);
  const bufDecay = { duration: 2, sampleRate, length: 2000, numberOfChannels: 1, getChannelData: () => pcmDecay };
  const bufSteady = { duration: 2, sampleRate, length: 2000, numberOfChannels: 1, getChannelData: () => pcmSteady };
  f.a._buffer = async (u) => (u.includes('decay') ? bufDecay : bufSteady);
  await f.play(pool('steady0', { maxSoundAllowed: 1, group: 'Battle_P_NAtk' }), '/assets/audio/sfx/steady.mp3');
  await f.play(pool('decay1', { maxSoundAllowed: 1, group: 'Battle_P_NAtk' }), '/assets/audio/sfx/decay.mp3');
  for (let i = 2; i < 32; i++) {
    await f.play(pool(`other${i}`, { maxSoundAllowed: 1, group: 'Battle_P_NAtk' }), '/assets/audio/sfx/steady.mp3');
  }
  f.advance(500); // decay1 is now at 0.5 s -> RMS 0.01; steady0 stays at RMS 0.5
  await f.play(pool('fresh', { maxSoundAllowed: 1, group: 'Battle_P_NAtk' }), '/assets/audio/sfx/steady.mp3');
  assert.equal(f.sources[0].stopped, 0, 'louder sustained sound stays real');
  assert.equal(f.sources[1].stopped, 1, 'quiet decaying tail demotes instead of oldest sequence');
});

test('virtual voice pool: promotion seeks to elapsed offset and fades in over POP_FADE_S', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`base${i}`, { maxSoundAllowed: 1, group: 'Battle_P_NAtk' }));
  }
  await f.play(pool('enemy', { maxSoundAllowed: 1, group: 'Battle_E_NAtk' }));
  assert.equal(f.a.virtualVoices.size, 1);
  f.advance(500); // virtual enemy now at offset 0.5 s, remaining 1.5 s
  f.sources[0].onended();
  assert.equal(f.a.virtualVoices.size, 0);
  assert.equal(f.a.limiter.active, 32);
  const promotedSrc = f.sources[32];
  const promotedGain = f.gains[32];
  assert.ok(Math.abs(promotedSrc.offset - 0.5) < 1e-6, `resumed at elapsed offset: ${promotedSrc.offset}`);
  assert.deepEqual(promotedGain.sets[0], [0, 10.5]);
  assert.deepEqual(promotedGain.ramps[0], [0.55, 10.5 + POP_FADE_S]);
});

test('virtual voice pool: expired virtual voices are pruned instead of promoted', async (t) => {
  const fExp = fixture(t);
  for (let i = 0; i < 32; i++) {
    await fExp.play(pool(`k${i}`, { maxSoundAllowed: 1, group: 'Battle_Skill_Important' }));
  }
  await fExp.play(pool('shortV', { maxSoundAllowed: 1, group: 'Battle_E_NAtk' }));
  assert.equal(fExp.a.virtualVoices.size, 1);
  fExp.a.ctx.currentTime += 1.99; // remaining = 0.01 <= POP_FADE_S (0.015), before timer fires
  const nBefore = fExp.sources.length;
  fExp.sources[0].onended();
  assert.equal(fExp.sources.length, nBefore, 'expired virtual voice is pruned, not promoted');
  assert.equal(fExp.a.virtualVoices.size, 0);
});

test('virtual voice pool: MAX_VIRTUAL_VOICES = 512 cap evicts excess and stopPoolSounds clears all state', async (t) => {
  const f = fixture(t);
  assert.equal(MAX_VIRTUAL_VOICES, 512);
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`r${i}`, { maxSoundAllowed: 1, group: 'Battle_Skill_Important' }));
  }
  for (let i = 0; i < MAX_VIRTUAL_VOICES + 5; i++) {
    await f.play(pool(`v${i}`, { maxSoundAllowed: 0, group: 'Battle_E_NAtk' }));
  }
  assert.equal(f.a.realVoices.size, 32);
  assert.equal(f.a.virtualVoices.size, MAX_VIRTUAL_VOICES);
  f.a.stopPoolSounds();
  assert.equal(f.a.realVoices.size, 0);
  assert.equal(f.a.virtualVoices.size, 0);
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.poolVoices.size, 0);
  assert.equal(f.a.stingVoices.size, 0);
});

test('unified _admitBank + _startPool budget: _admitBank consumes real slots and demotes quieter pool voices', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`p${i}`, { maxSoundAllowed: 1, group: 'Battle_E_NAtk' }));
  }
  f.a.getManifest = () => ({
    audio: { sfx: { pools: { sting: { id: 'sting', maxSoundAllowed: 2, popOldest: true, group: 'Battle_UI_Boost' } } } },
  });
  f.a._playBank('/assets/audio/sfx/sting.mp3', 'sting', 1);
  await flush();
  assert.equal(f.a.limiter.active, 32);
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.sources[0].stopped, 1, '_admitBank demotes quiet pool voice when 32 slots full');
  assert.equal(f.a.stingVoices.get('sting').length, 1);
  f.a.stopFieldSounds();
  assert.equal(f.a.limiter.active, 0);
  assert.equal(f.a.stingVoices.size, 0);
});

test('looping ON_SKILL_START skills start with src.loop = true and fade out on skill end or death with official ctrlStop fades', async (t) => {
  const f = fixture(t);
  assert.equal(SKILL_LOOP_BANKS['battle.ON_SKILL_START.skchr_cetsyr_3'], 0.2);
  assert.equal(SKILL_LOOP_BANKS['battle.ON_SKILL_START.skchr_amgoat_3'], 0.4);
  f.a.getManifest = () => ({
    audio: {
      sfx: {
        pools: {
          'battle.ON_SKILL_START.skchr_cetsyr_3': {
            id: 'battle.ON_SKILL_START.skchr_cetsyr_3',
            maxSoundAllowed: 1,
            popOldest: true,
            group: 'Battle_P_SAtk',
            sounds: { 'player/p_skill/cetsyr_loop.mp3': { minPitch: 1, maxPitch: 1, delay: 0 } },
          },
          'battle.ON_SKILL_START.skchr_amgoat_3': {
            id: 'battle.ON_SKILL_START.skchr_amgoat_3',
            maxSoundAllowed: 1,
            popOldest: false,
            group: 'Battle_UI_Boost',
            spatial: true,
            sounds: { 'player/p_skill/amgoat_loop.mp3': { minPitch: 1, maxPitch: 1, delay: 0, minVolume: 0.6, maxVolume: 0.6 } },
          },
        },
        units: {
          char_4134_cetsyr: {
            skills: { 2: '/assets/audio/sfx/player/p_skill/cetsyr_loop.mp3' },
            skillPools: { 2: 'battle.ON_SKILL_START.skchr_cetsyr_3' },
            skillGroups: { 2: 'Battle_P_SAtk' },
          },
          char_180_amgoat: {
            skills: { 2: '/assets/audio/sfx/player/p_skill/amgoat_loop.mp3' },
            skillPools: { 2: 'battle.ON_SKILL_START.skchr_amgoat_3' },
            skillGroups: { 2: 'Battle_UI_Boost' },
          },
        },
      },
    },
  });
  f.a.setFieldUnits([
    { id: 1, side: 'ally', kind: 'op', spine: 'char_4134_cetsyr', defId: 'char_4134_cetsyr', skillIndex: 2 },
    { id: 2, side: 'ally', kind: 'op', spine: 'char_180_amgoat', defId: 'char_180_amgoat', skillIndex: 2 },
  ]);
  f.a.handleBattleEvents([['skill', 1, 1], ['skill', 2, 1]]);
  await flush();
  assert.equal(f.a.limiter.active, 2, 'held skill loops count in the 32-voice limiter');
  assert.equal(f.sources[0].loop, true, 'Civilight Eterna S3 loops');
  assert.equal(f.sources[1].loop, true, 'Eyjafjalla S3 loops');
  assert.ok(Math.abs(f.gains[1].gain.value - 0.6) < 1e-9, 'Eyjafjalla S3 honors per-sound 0.6 volume');

  // Skill end fades out over official 0.2 s and releases the slot
  f.a.handleBattleEvents([['skill', 1, 0]]);
  assert.deepEqual(f.gains[0].ramps.at(-1), [0, 10.2]);
  assert.equal(f.a.stingLoops.has(1), false);
  assert.equal(f.a.limiter.active, 1);

  // Unit death fades out over official 0.4 s and releases the remaining slot
  f.a.handleBattleEvents([['die', 2]]);
  assert.deepEqual(f.gains[1].ramps.at(-1), [0, 10.4]);
  assert.equal(f.a.stingLoops.has(2), false);
  assert.equal(f.a.limiter.active, 0);
});

test('held skill loops virtualize inside the 32/512 pool without expiring and resume wrapped modulo duration', async (t) => {
  const f = fixture(t); // mock buffer duration = 2 s
  // Start a quieter Battle_P_Field loop on unit 99 (busGain -11.46 dB * 0.5 = 0.134)
  f.a._stingLoop(99, '/assets/audio/sfx/loop.mp3', 'Battle_P_Field', { loop: true, poolId: 'field_loop', volume: 0.5 });
  await flush();
  assert.equal(f.a.limiter.active, 1);
  assert.equal(f.sources[0].loop, true);

  // Flood 32 louder 10 s Battle_UI_Boost voices (busGain -3.47 dB * 0.55 = 0.369) -> quiet loop demotes to virtual
  f.a._buffer = async () => ({ duration: 10 });
  for (let i = 0; i < 32; i++) {
    await f.play(pool(`imp${i}`, { maxSoundAllowed: 1, group: 'Battle_UI_Boost' }));
  }
  assert.equal(f.a.realVoices.size, 32);
  assert.equal(f.a.virtualVoices.size, 1);
  assert.equal(f.sources[0].stopped, 1, 'quiet held loop demoted to virtual');

  // Advance 5.3 s (> 2 * 2 s buffer duration): loop must NOT expire, and wraps offset to 1.3 s on promote
  f.advance(5300);
  assert.equal(f.a.virtualVoices.size, 1, 'loop never expires while virtual');
  f.sources[1].onended();
  assert.equal(f.a.virtualVoices.size, 0);
  const resumed = f.sources.at(-1);
  assert.equal(resumed.loop, true);
  assert.ok(Math.abs(resumed.offset - 1.3) < 1e-6, `loop promoted at wrapped modulo offset: ${resumed.offset}`);
});
