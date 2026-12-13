// test/render/mudrock-skill-clips.test.js — 泥岩's (char_311_mudrok) skill clips, effects and wake sound (Dev 138, the
// user's report of 2026-12-13: "her animation isn't correct"). Official (CN client, read 2026-12-13): S1 (skchr_mudrok_1)
// an ActiveBuffAbility, no clip; S2 (skchr_mudrok_2) AnimatedActionToOwnerAbility `_animKey` Skill_1; S3
// (skchr_mudrok_3) SleepAura Skill_2_Begin → Skill_2_Sleep → Skill_2_Awake, then mode S3's AnimatorHooker Idle →
// Skill_2_Idle, Attack → Skill_2_Attack, and every skin's `_mixSettings` Skill_2_Idle / Skill_2_Attack → Idle through
// Skill_2_End (tools/assets/spine.mjs PREFAB_SPINE_ROLES, render/units.js FORMS). By name alone S1 swung Skill_1, S2
// curled up on her S3 set and S3 stood in her plain Idle. Real manifest entries, headless fake PIXI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TalentFx } from '../../public/js/render/vfx/talentfx.js';

// (2026-12-13) Her talent's shield layers: the order waits for the three loops' prefabs to load (FxLibrary.def is null
// both before a load and for a missing prefab), then shows one loop per layer count — before, it was judged on the first
// frame, cached as none, and all three played from her deploy (_01, the three-layer look, on top) whatever her layers.
test('Mudrock talent: the shield layer order waits for its prefabs, then 1/2/3 layers keep _03 / _02 / _01', () => {
  const defs = new Map();
  const loads = [];
  const lib = { defs, def: (k) => defs.get(k) || null, loaded: (k) => defs.has(k), load: (k) => { loads.push(k); return Promise.resolve(); } };
  const t = new TalentFx({ idx: { prefabs: {} }, ofx: { lib } });
  const row = (key, action = 'CreateBuff') => ({ key, action, event: 'ON_BUFF_START', hold: 'skill', at: 'owner' });
  const loops = [row('mudrok_buff_01_start'), row('mudrok_buff_03_start'), row('mudrok_buff_02_start', 'CreateBuffs')];
  const b = { id: 't:1#0', plan: { start: [] } };
  assert.equal(t._layerOrder(b, loops), undefined, 'not loaded yet: no answer, and not cached');
  assert.deepEqual(loads.sort(), ['mudrok_buff_01_start', 'mudrok_buff_02_start', 'mudrok_buff_03_start']);
  t._shots = () => {};
  assert.deepEqual(t._layerLoops({}, b, { layers: 1, info: { side: 'ally' } }, loops), [], 'while loading no layer look plays');
  defs.set('mudrok_buff_01_start', { pauses: [{ key: 'mudrok_buff_02_start' }, { key: 'mudrok_buff_03_start' }] });
  defs.set('mudrok_buff_02_start', { pauses: [{ key: 'mudrok_buff_03_start' }] });
  assert.equal(t._layerOrder(b, loops), undefined, 'one still loading');
  defs.set('mudrok_buff_03_start', { pauses: [] });
  assert.deepEqual(t._layerOrder(b, loops), ['mudrok_buff_03_start', 'mudrok_buff_02_start', 'mudrok_buff_01_start']);
  const U = {};
  const v = { layers: 1, info: { side: 'ally' } };
  t._shots = () => {};
  const keys = (n) => { v.layers = n; return [...new Set(t._layerLoops(U, b, v, loops).map((e) => e.key))].sort(); };
  assert.deepEqual(keys(0), []);
  assert.deepEqual(keys(1), ['mudrok_buff_03_start']);
  assert.deepEqual(keys(2), ['mudrok_buff_02_start', 'mudrok_buff_03_start']);
  assert.deepEqual(keys(3), ['mudrok_buff_01_start', 'mudrok_buff_02_start', 'mudrok_buff_03_start']);
});
import { installFakePixi, fakeViewCtx } from './fakepixi.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { spineEntry, hasBackSpine } from '../../public/js/assets.js';
import { resolveRoles } from '../../tools/assets/anim-roles.mjs';
import { applyRoleFix, PREFAB_SPINE_ROLES } from '../../tools/assets/spine.mjs';
import { STATE_BUFFS } from '../../public/js/render/vfx/skills.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));
const ID = 'char_311_mudrok';
const CLIPS = ['Attack', 'Default', 'Die', 'Idle', 'Skill_1', 'Skill_2_Attack', 'Skill_2_Awake', 'Skill_2_Begin', 'Skill_2_End',
  'Skill_2_Idle', 'Skill_2_Sleep', 'Start'];
const durations = Object.fromEntries(CLIPS.map((n) => [n, 1]));
const models = () => [['default', assets.chars[ID]],
  ...Object.entries(assets.outfits.chars).filter(([k]) => k.startsWith(`${ID}@`))];

let fake, SpineActor, UnitView, FORMS;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
  ({ UnitView, FORMS } = await import('../../public/js/render/units.js'));
});
after(() => fake.restore());

const cam = () => presetCamera('normal', { width: 1280, height: 720 });
const tick = () => new Promise((r) => setImmediate(r));
function store() {
  return {
    picture: () => null,
    image: async () => null,
    hasBack: (id) => hasBackSpine(assets, id),
    spineEntry: (id, o) => spineEntry(assets, id, o),
    spine: { acquire: async (entry) => ({ animations: Object.keys(entry.animations || {}).map((name) => ({ name })) }), release() {} },
  };
}
async function view(skillIndex) {
  const v = new UnitView(fakeViewCtx(fake.P, { assets: store(), cam }),
    { id: 1, side: 'ally', kind: 'op', defId: 'chess_char_4_18_a', spine: ID, tier: 4, x: 4, y: 9, maxHp: 4000, dir: 'RIGHT', skillIndex });
  await tick(); await tick();
  assert.ok(v.actor, 'Spine model built');
  return v;
}
const secs = (v, s, dt = 1 / 60) => { for (let i = 0; i < Math.round(s / dt); i++) v.update(dt, cam(), i * dt); };

/** An actor of manifest entry `entry` on skill slot `index`, logging every clip it sets or queues. */
function actor(entry, index) {
  const a = new SpineActor({ animations: Object.keys(entry.animations).map((name) => ({ name })) }, entry);
  a.setSkillIndex(index);
  const log = [];
  const st = a.spine.state;
  const set = st.setAnimation, add = st.addAnimation;
  st.setAnimation = (i, name, loop) => { log.push(['set', name, !!loop]); return set(i, name, loop); };
  st.addAnimation = (i, name, loop) => { log.push(['queue', name, !!loop]); return add(i, name, loop); };
  const run = (s, dt = 1 / 60) => { for (let t = 0; t < s - 1e-9; t += dt) a.update(dt); };
  return { a, log, run };
}

test('泥岩: by name the skills take the wrong sets; the role fix gives each its official clip', () => {
  const resolved = resolveRoles(CLIPS, { skillIndices: [1, 0, 2], durations });
  assert.equal(resolved.skills['0'].loop, 'Skill_1', 'by name alone, S1 swings S2\'s Skill_1 (the bug)');
  assert.equal(resolved.skills['1'].begin, 'Skill_2_Begin', 'by name alone, S2 curls up on S3\'s set (the bug)');
  const { roles, missing } = applyRoleFix(resolved, PREFAB_SPINE_ROLES[ID], durations);
  assert.deepEqual(missing, []);
  assert.deepEqual(roles.skills['0'], { begin: null, loop: 'Attack', end: null, via: 'attack', index: 0, idle: null }, 'S1: no clip');
  assert.deepEqual(roles.skills['1'], { begin: null, loop: 'Skill_1', end: null, index: 1, idle: null }, 'S2: Skill_1 once');
  assert.deepEqual(roles.skills['2'], { begin: null, loop: 'Attack', end: null, via: 'attack', index: 2, idle: null },
    'S3: no cast clip of its own (its clips are the forms)');
  assert.equal(roles.skill.index, 1, 'the primary (pool default) skill is S2');
});

test('泥岩: the shipped manifest carries the fix on every model and outfit; each Front skeleton has the form clips', () => {
  const list = models();
  assert.equal(list.length, 4, 'the default model and three outfits');
  const f = FORMS[ID];
  for (const [k, m] of list) {
    for (const side of ['front', 'back']) {
      const an = m.spine[side].anims;
      assert.equal(an.skills['0'].loop, 'Attack', `${k} ${side}: S1`);
      assert.equal(an.skills['1'].loop, 'Skill_1', `${k} ${side}: S2`);
      assert.equal(an.skills['1'].begin, null, `${k} ${side}: S2 has no begin`);
      assert.equal(an.skill.loop, 'Skill_1', `${k} ${side}: the default skill is S2`);
    }
    const front = m.spine.front.animations;
    for (const name of [f.sleep.change, f.sleep.roles.idle, f.awake.change, f.awake.leave, f.awake.roles.idle, f.awake.roles.attack.loop]) {
      assert.ok(name in front, `${k}: Front ${name}`);
    }
  }
  assert.equal(f.sleep.skillEnd, true);
  assert.equal(f.awake.skillEnd, true);
});

test('泥岩 S1 plays no clip; S2 swings Skill_1 once (was Skill_2_Begin, her S3 curl)', () => {
  for (const [k, m] of models()) {
    const s1 = actor(m.spine.front, 0);
    s1.run(0.5);
    s1.log.length = 0;
    s1.a.setSkill(true);
    assert.ok(!s1.log.some(([, n]) => /^Skill_/.test(n)), `${k}: S1 plays no clip`);
    const s2 = actor(m.spine.front, 1);
    s2.run(0.5);
    s2.log.length = 0;
    s2.a.setSkill(true);
    assert.equal(s2.a.current, 'Skill_1', `${k}: S2's slam`);
    assert.ok(!s2.log.some(([, n]) => /^Skill_2/.test(n)), `${k}: none of S3's clips`);
  }
});

test('泥岩 S3: Skill_2_Begin → Skill_2_Sleep through the dormancy → Skill_2_Awake → her S3 stance; Skill_2_End as it ends', async () => {
  for (const order of ['flagFirst', 'formFirst']) {
    const v = await view(2);
    secs(v, 1.5);
    assert.equal(v.actor.current, 'Idle');
    if (order === 'flagFirst') { v.setSkill(true); v.setForm('sleep', { id: 1, form: 'sleep' }); }
    else { v.setForm('sleep', { id: 1, form: 'sleep' }); v.setSkill(true); }
    assert.equal(v.actor.current, 'Skill_2_Begin', `${order}: she curls into the rock`);
    secs(v, 1.9);
    assert.equal(v.actor.current, 'Skill_2_Sleep', `${order}: asleep`);
    secs(v, 8);
    assert.equal(v.actor.current, 'Skill_2_Sleep', `${order}: still asleep (was plain Idle)`);
    v.setForm('awake', { id: 1, form: 'awake' });
    assert.equal(v.actor.current, 'Skill_2_Awake', `${order}: wakes`);
    secs(v, 1.05);
    assert.equal(v.actor.current, 'Skill_2_Idle', `${order}: S3 stance`);
    v.onAttack(null, 1.3);
    assert.equal(v.actor.current, 'Skill_2_Attack', `${order}: S3 swing (was Attack)`);
    secs(v, 2);
    assert.equal(v.actor.current, 'Skill_2_Idle', `${order}: back to the stance`);
    v.setSkill(false);
    assert.equal(v.form, null, `${order}: the skill's end ends the form`);
    assert.equal(v.actor.current, 'Skill_2_End', `${order}: the skins' mix clip`);
    secs(v, 0.4);
    assert.equal(v.actor.current, 'Idle', `${order}: her own Idle again`);
    v.onAttack(null, 1.6);
    assert.equal(v.actor.current, 'Attack', `${order}: her own Attack again`);
  }
});

test('CLIENT_MODEL_SIZE: the client\'s 0.01 × 0.27 tile per skeleton unit, one switch (off: the fork\'s 1/320)', async () => {
  const S = await import('../../public/js/render/style.js');
  if (S.CLIENT_MODEL_SIZE) {
    assert.ok(Math.abs(S.UNIT.modelScale - 0.0027) < 1e-12, 'SkeletonDataAsset scale 0.01 × FaceSwitcher 0.27');
    assert.ok(Math.abs(S.UNIT.sizeRatio - 0.0027 * 320) < 1e-12);
    assert.ok(Math.abs(S.UNIT.headroom - 1.18 * 0.0027 * 320) < 1e-12, 'the bar keeps its place on the head');
  } else {
    assert.equal(S.UNIT.modelScale, 1 / 320, 'switch off: the fork\'s earlier size');
    assert.equal(S.UNIT.headroom, 1.18);
    assert.equal(S.UNIT.sizeRatio, 1);
  }
  const v = await view(2);
  v.update(1 / 60, cam(), 0);
  assert.equal(v.actor.spine.position.y, 0, 'drawn from the feet');
  assert.ok(Math.abs(Math.abs(v.actor.spine.scale.y) / v.screen.s - S.UNIT.modelScale) < 1e-12, 'at UNIT.modelScale');
});

test('a spawn after the view was built keeps its outfit (黑曜石: her effects stay her outfit\'s, at its own points)', async () => {
  const v = new UnitView(fakeViewCtx(fake.P, { assets: store(), cam, outfitOf: () => `${ID}@ambienceSynesthesia#2` }),
    { id: 1, uid: 1, side: 'ally', kind: 'op', defId: 'chess_char_4_18_a', spine: ID, tier: 4, x: 4, y: 9, maxHp: 4000, dir: 'RIGHT', skillIndex: 2 });
  assert.equal(v.info.model, `${ID}@ambienceSynesthesia#2`);
  // the sim's UnitInfo of the spawn names no outfit
  v.respawn({ id: 1, uid: 1, side: 'ally', kind: 'op', defId: 'chess_char_4_18_a', spine: ID, x: 4, y: 9, maxHp: 4000, atkInterval: 1.6 });
  assert.equal(v.info.model, `${ID}@ambienceSynesthesia#2`, 'the outfit stays (was dropped: default effects at the default skin\'s points)');
  const e = new UnitView(fakeViewCtx(fake.P, { assets: store(), cam }), { id: 2, side: 'enemy', kind: 'enemy', defId: 'enemy_1007_slime', x: 1, y: 1, maxHp: 10 });
  e.respawn({ id: 2, side: 'enemy', kind: 'enemy', defId: 'enemy_1007_slime', x: 1, y: 1, maxHp: 10 });
  assert.equal(e.info.model, undefined, 'an enemy gains none');
});

test('泥岩 S3: the slow aura\'s buff is a state buff (buff_sluggish on the slowed enemies); the wake rings p_skill_rockboost', () => {
  assert.equal(STATE_BUFFS['mudrok_s_3[slow]'], true);
  const u = assets.audio.sfx.units[ID];
  for (const twin of ['', '_summer#6', '_wild#10', '_ambiencesynesthesia#2']) {
    const s = u.keySounds?.[`mudrok_skill_03_awake${twin}`];
    assert.match(s?.url || '', /p_skill_rockboost\.mp3$/, `awake${twin}`);
    assert.equal(s.pool, 'battle.ON_ABILITY_ATTACK_FINISH.skchr_mudrok_3.1');
  }
  assert.ok(assets.audio.sfx.pools['battle.ON_ABILITY_ATTACK_FINISH.skchr_mudrok_3.1'], 'the bank\'s pool');
});
