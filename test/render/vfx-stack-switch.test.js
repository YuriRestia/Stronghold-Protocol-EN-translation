// test/render/vfx-stack-switch.test.js — (fork) SwitchableMultiEffectByBuffStackCnt (render/vfx/effect.js `stackSwitch`,
// talentfx.js stackVariant / _stackSwap): the 卡尔顿's body token_10073_morphs_ghost_01 swaps to _02 at one stack of
// Morpheus's morphs_t_1[upgrade] and to _03 from two, with morphs_ghost_start_01 at each change; the stack count rides
// on b.snap fxs (op-morphs.js setStacks); and while that body plays, the model the client never shows is not drawn.
// The behaviour's fields are the exported ones of CN btl_pfb_fx_token_3 token_10073_morphs_ghost_01.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect } from '../../public/js/render/vfx/effect.js';
import { TalentFx, stackVariant, stackCount } from '../../public/js/render/vfx/talentfx.js';
import { STATE_BUFFS, FX_BINDINGS, OWN_TOKEN_HITS } from '../../public/js/render/vfx/skills.js';
import { SkillFx } from '../../public/js/render/vfx/skillfx.js';

test("Morpheus's S1 hit plays on her own Corettons too (its selector takes ALLY tokens), never on other allies", () => {
  assert.ok(OWN_TOKEN_HITS.has('skchr_morphs_1'));
  const played = [];
  const fake = { _play: (e, t) => { played.push([e.key, t.info.id]); return {}; }, _targetLoop: () => false, w: { ofx: {} } };
  const own = { info: { id: 1 }, isEnemy: false };
  const coretton = { info: { id: 5, summonerId: 1 }, isEnemy: false };
  const otherAlly = { info: { id: 7 }, isEnemy: false };
  const enemy = { info: { id: 9 }, isEnemy: true };
  const a = { ability: 'MeleeAttack', aim: [], hit: [[{ key: 'morphs_skill_01_hit_01' }]], hitOpts: {}, node: null };
  const win = (skillId) => ({ U: { v: own, skillId, tHit: [], atkN: 0 }, n: new Map() });
  const hit = (w, t) => SkillFx.prototype._kitHit.call(fake, w, a, t);
  const s1 = win('skchr_morphs_1');
  assert.equal(hit(s1, enemy), true);
  assert.equal(hit(s1, coretton), true, 'her 卡尔顿');
  assert.equal(hit(s1, otherAlly), null, 'not another ally');
  assert.equal(hit(win('skchr_morphs_2'), coretton), null, 'only the skill whose selector takes her tokens');
  assert.deepEqual(played, [['morphs_skill_01_hit_01', 9], ['morphs_skill_01_hit_01', 5]]);
});
import { FX_KINDS } from '../../public/js/render/fx/kinds.js';

test("the 卡尔顿's crash: a `fan` of projectile_chr_morphs_ghost_dead under each of Morpheus's skills, and a procedural kind", () => {
  for (const s of ['skchr_morphs_1', 'skchr_morphs_2', 'skchr_morphs_3']) {
    const b = FX_BINDINGS[s]?.ghostCrash;
    assert.ok(b, s);
    assert.equal(b.owner, 'id');
    assert.deepEqual({ ...b.fan }, { projectile: 'projectile_chr_morphs_ghost_dead', from: 'from', to: 'targets' });
  }
  assert.ok(FX_KINDS.ghostCrash, 'drawn procedurally with official effects off');
});

const SWITCHER = {
  class: 'SwitchableMultiEffectByBuffStackCnt', namespace: 'Torappu.Battle.Effects', enabled: true,
  fields: {
    _buffKey: 'morphs_t_1[upgrade]',
    _effects: [{ effect: 'token_10073_morphs_ghost_02', stackCnt: 1, compareType: 4 }, { effect: 'token_10073_morphs_ghost_03', stackCnt: 2, compareType: 3 }],
    _switchEffect: 'morphs_ghost_start_01', _playSwitchEffectOnInit: 0, _updateInterval: 0.2, _updateOnPlay: 0, _onlyUpdateOnPlay: 0,
  },
};
const root = (behaviours) => ({ id: 0, name: 'root', parent: null, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours });
const desc = (behaviours) => ({ format: 'fx-prefab', version: 1, key: 'token_10073_morphs_ghost_01', nodes: [root(behaviours)], materials: [], clips: [], textures: [], meshes: [], refs: [], stats: {} });

test('compileEffect reads SwitchableMultiEffectByBuffStackCnt into def.stackSwitch', () => {
  const def = compileEffect(desc([SWITCHER]));
  assert.deepEqual(def.stackSwitch, {
    buff: 'morphs_t_1[upgrade]',
    effects: [{ key: 'token_10073_morphs_ghost_02', n: 1, cmp: 4 }, { key: 'token_10073_morphs_ghost_03', n: 2, cmp: 3 }],
    switchKey: 'morphs_ghost_start_01', onInit: false, interval: 0.2,
  });
  assert.equal(compileEffect(desc([])).stackSwitch, null, 'no behaviour, no switch');
});

test('stackVariant: 0 stacks keep the effect, 1 → _02 (EQUALS 1), 2 and more → _03 (GE 2)', () => {
  const sw = compileEffect(desc([SWITCHER])).stackSwitch;
  assert.equal(stackVariant(sw, 0), null);
  assert.equal(stackVariant(sw, 1), 'token_10073_morphs_ghost_02');
  assert.equal(stackVariant(sw, 2), 'token_10073_morphs_ghost_03');
  assert.equal(stackVariant(sw, 5), 'token_10073_morphs_ghost_03');
  // the other compare types (Torappu CompareType 0 LT, 1 LE, 2 GT)
  const one = (cmp) => stackVariant({ effects: [{ key: 'x', n: 2, cmp }] }, 2);
  assert.deepEqual([one(0), one(1), one(2), one(3), one(4)], [null, 'x', null, 'x', 'x']);
});

test("stackCount reads the carrier's b.snap fxs row of the buff: its look as the count", () => {
  assert.equal(stackCount({ fxs: [['morphs_t_1[upgrade]', null, 2]] }, 'morphs_t_1[upgrade]'), 2);
  assert.equal(stackCount({ fxs: [['other', null, 3]] }, 'morphs_t_1[upgrade]'), 0);
  assert.equal(stackCount({ fxs: [['morphs_t_1[upgrade]', null, null]] }, 'morphs_t_1[upgrade]'), 1, 'a row without a count: one');
  assert.equal(stackCount({ fxs: null }, 'morphs_t_1[upgrade]'), 0);
  assert.ok(STATE_BUFFS['morphs_t_1[upgrade]'], 'the sim signals it: the client knows the buff');
});

test("_stackSwap plays the stack's variant in the body's place, the switch effect at each change, read every 0.2 s", () => {
  const defs = { token_10073_morphs_ghost_01: compileEffect(desc([SWITCHER])) };
  const played = [];
  const t = new TalentFx({ ofx: { lib: { def: (k) => defs[k] || null } }, idx: { prefabs: {} } });
  t._play = (e) => { played.push(e.key); return { alive: true, stop() {} }; };
  const body = Object.freeze({ key: 'token_10073_morphs_ghost_01', at: 'owner', role: 'loop', loop: true, hold: 'skill' });
  const U = {};
  const v = { id: 9, fxs: null };
  const step = (now) => { const want = new Map([[`${body.key}|owner`, body]]); t._stackSwap(U, v, want, now); return [...want.values()].map((e) => e.key); };

  assert.deepEqual(step(0), ['token_10073_morphs_ghost_01'], 'no stack: the body itself');
  assert.deepEqual(played, [], 'no switch effect at the first look (_playSwitchEffectOnInit 0)');
  v.fxs = [['morphs_t_1[upgrade]', null, 1]];
  assert.deepEqual(step(0.1), ['token_10073_morphs_ghost_01'], 'not read again before the 0.2 s interval');
  assert.deepEqual(step(0.2), ['token_10073_morphs_ghost_02']);
  assert.deepEqual(played, ['morphs_ghost_start_01']);
  assert.deepEqual(step(0.3), ['token_10073_morphs_ghost_02'], 'held between reads');
  v.fxs = [['morphs_t_1[upgrade]', null, 3]];
  assert.deepEqual(step(0.45), ['token_10073_morphs_ghost_03']);
  v.fxs = null;
  assert.deepEqual(step(0.7), ['token_10073_morphs_ghost_01'], 'the stacks gone: the body itself again');
  assert.deepEqual(played, ['morphs_ghost_start_01', 'morphs_ghost_start_01', 'morphs_ghost_start_01']);
  const ve = (() => { v.fxs = [['morphs_t_1[upgrade]', null, 1]]; const want = new Map([[`${body.key}|owner`, body]]); t._stackSwap(U, v, want, 1); return [...want.entries()][0]; })();
  assert.equal(ve[0], 'token_10073_morphs_ghost_02|owner', 'the variant is keyed by its own key: the old loop stops, the new one starts');
  assert.equal(ve[1].hold, 'skill');
  assert.equal(ve[1].loop, true);
});
