// (fork, 2026-12-13) Official clip crossfades per model (public/js/render/spinemix.js, data/spine-mix.json from
// tools/local-extract/spine_mix.py): the client blends two clips by the model's SkeletonDataAsset defaultMix and pair
// mixes and passes no time of its own (CN GameAssembly.dll SpineAnimator.PlayAnimation RVA 0x645F30,
// AnimationState.NewTrackEntry RVA 0x642A8A0); a model the table lists drops the fork's fixed blends.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { installFakePixi } from './fakepixi.js';
import { mixKey, officialMix, applyMix, setSpineMix, loadSpineMix } from '../../public/js/render/spinemix.js';

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const assets = read('../../data/assets.json');
const tableUrl = new URL('../../data/spine-mix.json', import.meta.url);

describe('mixKey / officialMix / applyMix', () => {
  after(() => setSpineMix(null));

  test('the key is the skeleton stem, plus its front / back folder; a content-hash segment or a query changes nothing', () => {
    assert.equal(mixKey('/assets/spine/op/char_010_chen/front/char_010_chen.skel'), 'char_010_chen/front');
    assert.equal(mixKey('/assets/~1a2b3c/spine/op/char_010_chen/back/char_010_chen.skel?v=2'), 'char_010_chen/back');
    assert.equal(mixKey('/assets/spine/enemy/enemy_1007_slime/enemy_1007_slime.skel'), 'enemy_1007_slime');
    assert.equal(mixKey('/assets/local/spine/token/token_10073_morphs_ghost/token_10073_morphs_ghost.skel'), 'token_10073_morphs_ghost');
    assert.equal(mixKey(''), '');
  });

  test('a table row gives { d, pairs }; no table or no row gives null (the fork blends)', () => {
    setSpineMix(null);
    assert.equal(officialMix({ skel: '/a/front/m.skel' }), null);
    setSpineMix({ models: { 'm/front': 0.2, 'm/back': [0.1, [['Skill_3', 'Skill_End_3', 0], ['bad']]], e: 0 } });
    assert.deepEqual(officialMix({ skel: '/a/front/m.skel' }), { d: 0.2, pairs: [] });
    assert.deepEqual(officialMix({ skel: '/a/back/m.skel' }), { d: 0.1, pairs: [['Skill_3', 'Skill_End_3', 0]] });
    assert.deepEqual(officialMix({ skel: '/x/e/e.skel' }), { d: 0, pairs: [] });
    assert.equal(officialMix({ skel: '/x/other.skel' }), null);
    assert.equal(officialMix(null), null);
  });

  test('applyMix sets the default and the pairs the skeleton has, skipping a clip it lacks', () => {
    const set = [];
    const sd = { defaultMix: 0.12, setMix(a, b, s) { if (a === 'Nope') throw new Error('Animation not found'); set.push([a, b, s]); } };
    assert.equal(applyMix(sd, { d: 0.2, pairs: [['Idle', 'Move', 0.3], ['Nope', 'Idle', 0.1]] }), 1);
    assert.equal(sd.defaultMix, 0.2);
    assert.deepEqual(set, [['Idle', 'Move', 0.3]]);
  });

  test('loadSpineMix fetches the table once; a failed fetch leaves null', async () => {
    setSpineMix(null);
    assert.equal(await loadSpineMix({ fetchFn: () => Promise.reject(new Error('offline')) }), null);
    setSpineMix(null);
    let calls = 0;
    const fetchFn = () => { calls++; return Promise.resolve({ ok: true, json: () => ({ models: { k: 0.1 } }) }); };
    assert.deepEqual(await loadSpineMix({ fetchFn, url: '/data/spine-mix.json' }), { k: 0.1 });
    assert.deepEqual(await loadSpineMix({ fetchFn }), { k: 0.1 });
    assert.equal(calls, 1);
  });
});

describe('SpineActor with the official crossfade', () => {
  let SpineActor, restore;
  before(async () => {
    restore = installFakePixi();
    ({ SpineActor } = await import('../../public/js/render/spine.js'));
  });
  after(() => { setSpineMix(null); if (typeof restore === 'function') restore(); });

  // the fake AnimationState takes the entry's mix from its state data, as spine-core's NewTrackEntry does
  function actor(skel) {
    const entry = { skel, anims: { idle: 'Idle' }, animations: { Idle: 1, Attack: 1, Die: 1 } };
    const a = new SpineActor({ animations: [{ name: 'Idle' }, { name: 'Attack' }, { name: 'Die' }] }, entry);
    const st = a.spine.state;
    const plain = st.setAnimation;
    st.setAnimation = (i, name, loop) => { const e = plain(i, name, loop); e.mixDuration = a.spine.stateData.defaultMix; return e; };
    return a;
  }

  test('a listed model takes its defaultMix for every clip change, the fork\'s per-call blends dropped; mix 0 stays a cut', () => {
    setSpineMix({ models: { 'm/front': 0.2 } });
    const a = actor('/assets/spine/op/m/front/m.skel');
    assert.equal(a.spine.stateData.defaultMix, 0.2);
    a._play('Attack', false, { mix: 0.06 });
    assert.equal(a.spine.state.tracks[0].mixDuration, 0.2);
    a._play('Die', false, { mix: 0 });
    assert.equal(a.spine.state.tracks[0].mixDuration, 0);
  });

  test('defaultMix 0 is a hard cut where the fork blended 0.08', () => {
    setSpineMix({ models: { 'm/front': 0 } });
    const a = actor('/assets/spine/op/m/front/m.skel');
    a._play('Attack', false, { mix: 0.08 });
    assert.equal(a.spine.state.tracks[0].mixDuration, 0);
  });

  test('the crossfade guard runs only for a model on the fork blends (the client has none)', () => {
    const runs = (models, skel) => {
      setSpineMix({ models });
      const a = actor(skel);
      let n = 0;
      a._mixGuard = () => { n++; };
      a.update(1 / 60);
      return n;
    };
    assert.equal(runs({ 'm/front': 0.2 }, '/assets/spine/op/m/front/m.skel'), 0, 'official mix: no guard');
    assert.equal(runs({ 'm/front': 0 }, '/assets/spine/op/m/front/m.skel'), 0, 'official cut: no guard');
    assert.equal(runs({}, '/assets/spine/op/n/front/n.skel'), 1, 'fork blends: the guard');
  });

  test('a model the table does not list keeps the fork blends (0.12 default, the per-call times)', () => {
    setSpineMix({ models: {} });
    const a = actor('/assets/spine/op/n/front/n.skel');
    assert.equal(a.officialMix, null);
    assert.equal(a.spine.stateData.defaultMix, 0.12);
    a._play('Attack', false, { mix: 0.06 });
    assert.equal(a.spine.state.tracks[0].mixDuration, 0.06);
  });
});

describe('data/spine-mix.json', { skip: !existsSync(tableUrl) && 'no table' }, () => {
  const table = existsSync(tableUrl) ? read('../../data/spine-mix.json') : null;

  test('every model of data/assets.json is in the table or named missing; every value is a time ≥ 0 or [time, pairs]', () => {
    const keys = new Set();
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      for (const [k, v] of Object.entries(o)) {
        if (k === 'skel' && typeof v === 'string') keys.add(mixKey(v));
        else walk(v);
      }
    };
    walk(assets);
    const missing = new Set(table.missing);
    const absent = [...keys].filter((k) => !(k in table.models) && !missing.has(k));
    assert.deepEqual(absent, [], 'regenerate: tools/local-extract/spine_mix.py');
    for (const [k, v] of Object.entries(table.models)) {
      const d = Array.isArray(v) ? v[0] : v;
      assert.ok(Number.isFinite(d) && d >= 0, k);
      if (Array.isArray(v)) for (const p of v[1]) assert.ok(typeof p[0] === 'string' && typeof p[1] === 'string' && p[2] >= 0, `${k} ${p}`);
    }
  });

  test('the models read so far from the client: 锏 0 (both faces, her outfit), 陈 0.1 with her Front pair', () => {
    const m = table.models;
    assert.equal(m['char_4116_blkkgt/front'], 0);
    assert.equal(m['char_4116_blkkgt/back'], 0);
    assert.equal(m['char_4116_blkkgt_witch_5/front'], 0);
    assert.deepEqual(m['char_010_chen/front'], [0.1, [['Skill_3', 'Skill_End_3', 0]]]);
    assert.equal(m['char_010_chen/back'], 0.1);
  });
});
