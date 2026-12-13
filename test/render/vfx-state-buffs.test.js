// test/render/vfx-state-buffs.test.js — (fork) the official lasting effects of a moment the client never sees (effect gaps
// audit 2, item 4): render/vfx/skills.js places a STATE_BUFFS buff's 'conditional' rows in plan.state (stateEntries
// narrows them by look / facing / keys) and render/vfx/skillfx.js holds them on the carrier while b.snap `fxs` names
// the buff (SkillFx._states), from the plan of the unit that made it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { skillPlan, stateEntries, STATE_BUFFS, UNMAPPED, SIGNALS, targetBound, FX_BINDINGS, coverOf } from '../../public/js/render/vfx/skills.js';
import { SkillFx } from '../../public/js/render/vfx/skillfx.js';
import { TalentFx, TRIGGER_HOLD_S } from '../../public/js/render/vfx/talentfx.js';

const LUMEN = 'lumen_s_2[eff_cond]';
function index() {
  const keys = ['lumen_skill_02_buff', 'lumen_skill_02_buff_02', 'other_cond'];
  const prefabs = Object.fromEntries(keys.map((k) => [k, { file: `prefabs/${k}.json`, looping: true }]));
  const use = (k, buff) => ({ role: 'loop', keys: [k], from: `PassiveBuffAbility._buffs → template ${buff}`, event: 'ON_BUFF_TRIGGER', action: 'CreateBuff', on: 'owner', buff, node: 'skchr_lumen_2' });
  return {
    units: { char_4042_lumen: { modes: [{ name: 'Default', attack: { class: 'HealAttack' } }], skills: {
      skchr_lumen_2: { rootClass: 'CastSkill', uses: [use('lumen_skill_02_buff', LUMEN), use('lumen_skill_02_buff_02', LUMEN), use('other_cond', 'not_signalled[x]')] },
    } } },
    skills: {}, projectiles: {}, prefabs,
  };
}

describe('the planner: STATE_BUFFS rows join plan.state', () => {
  const plan = skillPlan(index(), 'char_4042_lumen', 'skchr_lumen_2', { rec: { skillType: 'AUTO', durationType: 'NONE', duration: 0 } });
  test('a signalled buff\'s conditional rows are placed, held by state on the carrier', () => {
    assert.deepEqual(plan.state.map((e) => [e.key, e.buff, e.hold, e.at]), [
      ['lumen_skill_02_buff', LUMEN, 'state', 'carrier'], ['lumen_skill_02_buff_02', LUMEN, 'state', 'carrier']]);
  });
  test('a buff no kit signals stays unmapped (conditional)', () => {
    assert.deepEqual(plan.unmapped.map((u) => [u.key, u.reason]), [['other_cond', 'conditional']]);
    assert.ok(UNMAPPED.conditional && SIGNALS.state);
  });
  test('stateEntries: the look narrows to its keys; null look all', () => {
    assert.deepEqual(stateEntries(plan.state, LUMEN, 2).map((e) => e.key), ['lumen_skill_02_buff_02']);
    assert.deepEqual(stateEntries(plan.state, LUMEN, 1).map((e) => e.key), ['lumen_skill_02_buff']);
    assert.equal(stateEntries(plan.state, LUMEN, null).length, 2);
    assert.deepEqual(stateEntries(plan.state, 'unknown[x]', null), []);
  });
  test('stateEntries: a byFacing buff picks the carrier\'s side; `keys` limits a buff to some entries', () => {
    const rows = [{ key: 'aglna2_skill_03_buff_right_01', buff: 'aglna2_s_3[mode]' }, { key: 'aglna2_skill_03_buff_left_01', buff: 'aglna2_s_3[mode]' }];
    assert.deepEqual(stateEntries(rows, 'aglna2_s_3[mode]', null, -1).map((e) => e.key), ['aglna2_skill_03_buff_left_01']);
    assert.deepEqual(stateEntries(rows, 'aglna2_s_3[mode]', null, 1).map((e) => e.key), ['aglna2_skill_03_buff_right_01']);
    const h = [{ key: 'haruka_talent_01_buff', buff: 'haruka_t_1' }, { key: 'common_buff_parry_01', buff: 'haruka_t_1', role: 'trigger' }];
    assert.deepEqual(stateEntries(h, 'haruka_t_1', null).map((e) => e.key), ['haruka_talent_01_buff']);
    assert.ok(STATE_BUFFS.haruka_t_1.keys);
  });
});

describe('SkillFx._states: b.snap fxs holds the entries on the carrier', () => {
  function rig() {
    const played = [];
    const views = new Map();
    const w = {
      ofx: { time: 0, tier: 1, lib: new Set() },
      view: (id) => views.get(id) || null,
      playOn: (k, v, o) => { const h = { k, id: v.id, o, alive: true, stop() { this.alive = false; h.stopped = true; } }; played.push(h); return h; },
      _dirIndex: () => 1,
    };
    const s = new SkillFx(w);
    const plans = new Map();
    s.of = (v) => (plans.has(v.id) ? { plan: plans.get(v.id) } : null);
    return { s, played, views, plans };
  }
  const state = [
    { key: 'g1', buff: 'ascln_s_2[enemy]', role: 'loop', loop: true },
    { key: 'ascln_buff_01', buff: 'ascln_s_2[enemy]', role: 'loop', loop: true },
    { key: 'ascln_buff_02', buff: 'ascln_s_2[enemy]', role: 'loop', loop: true },
  ];
  test('a row on an enemy plays the src operator\'s entries of the look there, a new look swaps, no row stops them', () => {
    const { s, played, views, plans } = rig();
    const op = { id: 1, alive: true }, foe = { id: 9, alive: true, fxs: [['ascln_s_2[enemy]', 1, 'on']] };
    views.set(1, op); views.set(9, foe); plans.set(1, { state });
    s._states([op, foe]);
    assert.deepEqual(played.map((h) => [h.k, h.id, h.o.loop, h.o.follow]), [['ascln_buff_01', 9, true, true]]);
    s._states([op, foe]);
    assert.equal(played.length, 1, 'held, not restarted');
    foe.fxs = [['ascln_s_2[enemy]', 1, 'max']];
    s._states([op, foe]);
    assert.deepEqual(played.slice(1).map((h) => h.k), ['ascln_buff_02']);
    assert.ok(!played[0].stopped, 'the shared key stays');
    foe.fxs = null;
    s._states([op, foe]);
    assert.ok(played.every((h) => h.stopped), 'gone with the row');
  });
  test('a looping handle that died restarts; a carrier released stops its entries', () => {
    const { s, played, views, plans } = rig();
    const u = { id: 3, alive: true, fxs: [['monstr_s_1[ready]', null, null]] };
    views.set(3, u); plans.set(3, { state: [{ key: 'm', buff: 'monstr_s_1[ready]', role: 'loop', loop: true }] });
    s._states([u]);
    played[0].alive = false;
    s._states([u]);
    assert.equal(played.length, 2, 'restarted');
    s.release(u);
    assert.ok(played[1].stopped);
  });
  test('a trigger entry plays once per row, not looped', () => {
    const { s, played, views, plans } = rig();
    const u = { id: 4, alive: true, fxs: [['philae_s_2', null, null]] };
    views.set(4, u); plans.set(4, { state: [{ key: 'burst', buff: 'philae_s_2', role: 'trigger', loop: false }] });
    s._states([u]); played[0].alive = false; s._states([u]);
    assert.equal(played.length, 1);
    assert.equal(played[0].o.loop, false);
  });
});

describe('marks on targets (effect gaps audit 2, item 5): `on: \'targets\'` rows of a STATE_BUFFS buff', () => {
  const T = 'titi_s_3[dmg_ticker]';
  const plan = (() => {
    const keys = ['mark_loop', 'wake_end', 'tick_trig', 'line_loop', 'other_tgt'];
    const prefabs = Object.fromEntries(keys.map((k) => [k, { file: `prefabs/${k}.json`, looping: true }]));
    const use = (k, role, o = {}) => ({ role, keys: [k], from: `GlobalAuraAbility._buffs → template ${T}`, on: 'targets', buff: T, node: 'skchr_titi_3', ...o });
    const idx = { units: { char_4056_titi: { modes: [{ name: 'Default', attack: { class: 'RangedAttack' } }], skills: { skchr_titi_3: { rootClass: 'CastSkill', uses: [
      use('mark_loop', 'loop', { event: 'ON_BUFF_START', action: 'CreateBuff' }),
      use('wake_end', 'end', { event: 'ON_BUFF_FINISH', action: 'CreateEffect' }),
      use('tick_trig', 'trigger', { event: 'ON_BUFF_TRIGGER', action: 'CreateEffect' }),
      use('line_loop', 'loop', { event: 'ON_BUFF_START', action: 'CreateLineEffect' }),
      use('other_tgt', 'loop', { buff: 'not_signalled[x]' }),
    ] } } } }, skills: {}, projectiles: {}, prefabs };
    return skillPlan(idx, 'char_4056_titi', 'skchr_titi_3', { rec: { skillType: 'MANUAL', durationType: 'NONE', duration: 20 } });
  })();
  test('its loops and its end join plan.state on the carrier; a line, a tick and an unsignalled buff do not', () => {
    assert.deepEqual(plan.state.map((e) => [e.key, e.role, e.at, e.hold]), [['mark_loop', 'loop', 'carrier', 'state'], ['wake_end', 'end', 'carrier', 'state']]);
    assert.deepEqual(plan.targets.map((e) => e.key), ['line_loop', 'other_tgt'], 'as before');
    assert.ok(!plan.state.some((e) => e.key === 'line_loop' || e.key === 'tick_trig'));
  });
  test('SkillFx._states: the loop while the row lasts, the end once as it goes (on the carrier, from the src\'s plan)', () => {
    const played = [];
    const views = new Map();
    const w = { ofx: { time: 0, tier: 1, lib: new Set() }, view: (id) => views.get(id) || null, _dirIndex: () => 1,
      playOn: (k, v, o) => { const h = { k, id: v.id, o, alive: true, stop() { this.alive = false; h.stopped = true; } }; played.push(h); return h; } };
    const s = new SkillFx(w);
    s.of = (v) => (v.id === 1 ? { plan } : null);
    const op = { id: 1, alive: true }, foe = { id: 9, alive: true, fxs: [[T, 1, null]] };
    views.set(1, op); views.set(9, foe);
    s._states([op, foe]); s._states([op, foe]);
    assert.deepEqual(played.map((h) => [h.k, h.id, h.o.loop]), [['mark_loop', 9, true]], 'the end waits for the row to go');
    foe.fxs = null;
    s._states([op, foe]);
    assert.deepEqual(played.map((h) => [h.k, h.id, h.o.loop, !!h.stopped]), [['mark_loop', 9, true, true], ['wake_end', 9, false, false]]);
    s._states([op, foe]);
    assert.equal(played.length, 2, 'once');
  });
});

// (fork) 刺玫 S2 (user report 2026-11-15): the uses of index.json skills.skchr_vendla_2 as the extractor writes them. The
// [self] template's CreateBuffUseAbilitySelector gives the MaxHpSelector pick vendla_s_2 (overrideEffectKey
// vendla_skill_02_buff_01); vendla_s_2[extra_damage] creates vendla_skill_02_hit_01 on the attacker
// (config/buff_template_holder.ab). Before: the loop sat in plan.loop on 刺玫 and the hit in plan.trigger on her damage.
describe('Vendela S2: the protégé glow is a state row, the counter hit a binding on the attacker', () => {
  const V = 'vendla_s_2[self]';
  const plan = (() => {
    const prefabs = {
      vendla_skill_02_buff_01: { file: 'prefabs/vendla_skill_02_buff_01.json', looping: true, spawn: 1 },
      vendla_skill_02_hit_01: { file: 'prefabs/vendla_skill_02_hit_01.json', looping: false, duration: 3, spawn: 2 },
      vendla_skill_02_start_01: { file: 'prefabs/vendla_skill_02_start_01.json', looping: true, spawn: 8, follow: 5 },
    };
    const uses = [
      { role: 'loop', keys: ['vendla_skill_02_buff_01'], from: `BuffToOwner._buffs → template ${V}`, event: 'ON_BUFF_START', action: 'CreateBuffUseAbilitySelector', on: 'owner', buff: V, made: { type: 'LIMITED', key: 'duration', buff: 'vendla_s_2' }, node: 'MaxHpMark', life: { type: 'LIMITED', key: 'duration' } },
      { role: 'trigger', keys: ['vendla_skill_02_hit_01'], from: `BuffToOwner._buffs → template ${V} → template vendla_s_2 → template vendla_s_2[extra_damage]`, event: 'ON_TAKE_DAMAGE', action: 'CreateEffect', on: 'owner', buff: V, node: 'MaxHpMark', life: { type: 'LIMITED', key: 'duration' } },
      { role: 'loop', keys: ['vendla_skill_02_start_01'], from: 'UberEffectEmitter._castEffects', node: 'MaxHpMark', ability: 'AnimatedActionToTargetAbility', startEvent: 'ON_CAST_START', endEvent: 'ON_CAST_END', oneshot: false, list: 'cast' },
    ];
    const idx = { units: { char_494_vendla: { modes: [{ name: 'Default', attack: { class: 'RangedAttack' } }], skills: { skchr_vendla_2: { rootClass: 'CastSkill', rootAbility: 'AbilitySequenceGroup', uses,
      abilities: [{ node: 'skchr_vendla_2', class: 'AbilitySequenceGroup', select: { method: 'sequence' } }, { node: 'MaxHpMark', class: 'AnimatedActionToTargetAbility', animKey: 'Skill', attackType: 1 }] } } } },
    skills: {}, projectiles: {}, prefabs };
    return skillPlan(idx, 'char_494_vendla', 'skchr_vendla_2', { rec: { skillType: 'MANUAL', durationType: 'NONE', duration: 15 } });
  })();
  test('vendla_skill_02_buff_01 is held on the carrier b.snap fxs names, not looped on 刺玫', () => {
    assert.deepEqual(plan.state.map((e) => [e.key, e.buff, e.at, e.hold]), [['vendla_skill_02_buff_01', V, 'carrier', 'state']]);
    assert.ok(!plan.loop.some((e) => e.key === 'vendla_skill_02_buff_01'), 'no owner loop');
    assert.deepEqual(stateEntries(plan.state, V, null).map((e) => e.key), ['vendla_skill_02_buff_01']);
  });
  test('vendla_skill_02_hit_01 is no trigger on her own damage (bound to the kit\'s counter, on its target)', () => {
    assert.ok(!plan.trigger.some((e) => e.key === 'vendla_skill_02_hit_01'));
    assert.ok(targetBound('skchr_vendla_2').has('vendla_skill_02_hit_01'));
    assert.deepEqual({ ...FX_BINDINGS.skchr_vendla_2.counter }, { owner: 'id', keys: ['vendla_skill_02_hit_01'], at: 'target' });
  });
  test('her cast loop stays on her (ON_CAST_START → ON_CAST_END)', () => {
    assert.ok([...plan.start, ...plan.loop].some((e) => e.key === 'vendla_skill_02_start_01' && e.at === 'owner'));
  });
  test('SkillFx._states loops it on the ally the row names, from 刺玫\'s plan, until the row goes', () => {
    const played = [];
    const views = new Map();
    const w = { ofx: { time: 0, tier: 1, lib: new Set() }, view: (id) => views.get(id) || null, _dirIndex: () => 1,
      playOn: (k, v, o) => { const h = { k, id: v.id, o, alive: true, stop() { this.alive = false; h.stopped = true; } }; played.push(h); return h; } };
    const s = new SkillFx(w);
    s.of = (v) => (v.id === 1 ? { plan } : null);
    const her = { id: 1, alive: true }, tank = { id: 2, alive: true, fxs: [[V, 1, null]] };
    views.set(1, her); views.set(2, tank);
    s._states([her, tank]);
    assert.deepEqual(played.map((h) => [h.k, h.id, h.o.loop]), [['vendla_skill_02_buff_01', 2, true]]);
    tank.fxs = null;
    s._states([her, tank]);
    assert.ok(played[0].stopped, 'stops with the row');
  });
});

describe('(fork) a state row\'s src and a LockTargetAbility\'s line (溯光星源 S3)', () => {
  function rig() {
    const played = [];
    const views = new Map();
    const w = {
      ofx: { time: 0, tier: 1, lib: new Set() },
      view: (id) => views.get(id) || null,
      playOn: (k, v, o) => { const h = { k, id: v.id, o, alive: true, stop() { this.alive = false; h.stopped = true; } }; played.push(h); return h; },
      skinOfView: () => null,
      pose: (v) => ({ x: v.x, y: v.y, z: 0 }),
      _dirIndex: () => 1,
    };
    const s = new SkillFx(w);
    const plans = new Map();
    s.of = (v) => (plans.has(v.id) ? { plan: plans.get(v.id) } : null);
    return { s, played, views, plans };
  }
  const state = [{ key: 'halo2_skill_03_buff_02', buff: 'halo2_s_3_link', role: 'loop', loop: true }];

  test('the link on each locked enemy names her (`by`: her outfit\'s twin); two locks draw the line through both', () => {
    const { s, played, views, plans } = rig();
    const her = { id: 1, alive: true, x: 2, y: 9 };
    const a = { id: 8, alive: true, x: 6, y: 9, fxs: [['halo2_s_3_link', 1, null]] }, b = { id: 9, alive: true, x: 7, y: 8, fxs: [['halo2_s_3_link', 1, null]] };
    views.set(1, her); views.set(8, a); views.set(9, b); plans.set(1, { state });
    s._states([her, a]);
    assert.deepEqual(played.map((h) => [h.k, h.id, h.o.by?.id]), [['halo2_skill_03_buff_02', 8, 1]], 'one lock: its link only, no line');
    s._states([her, a, b]);
    const line = played.find((h) => h.k === 'halo2_skill_03_line_01');
    assert.ok(line, 'two locks: the line');
    assert.equal(line.o.by, her, 'in her outfit\'s twin');
    assert.equal(line.o.loop, true);
    const pts = [];
    const fx = { anchor: [0, 0, 0], setLinePoints: (p) => { pts.push(p.map((q) => q.slice())); } };
    line.o.track(fx);
    assert.equal(pts[0].length, 2, 'through both locked enemies\' hit points');
    s._states([her, a, b]);
    assert.equal(played.filter((h) => h.k === 'halo2_skill_03_line_01').length, 1, 'held, not restarted');
    b.fxs = null;
    s._states([her, a, b]);
    assert.ok(line.stopped, 'down to one lock: the line goes');
  });
});

// (fork, 2026-12-13) Rockrock S2: the uses of index.json skills.skchr_rockr_2 as the extractor writes them (client of
// 2026-12-12). The overload buff rockr_s_2[overload] (BuffToOwner) carries the overload loop and, at its
// ON_BUFF_FINISH, the stun burst; before, the loop ran from the cast and the burst played at every S2 end.
describe('Rockrock S2: the overload loop and its end burst are the overload buff\'s state rows', () => {
  const O = 'rockr_s_2[overload]';
  const plan = (() => {
    const prefabs = {
      rockr_skill_02_buff_f_01_x: { file: 'prefabs/rockr_skill_02_buff_f_01_x.json', looping: true, spawn: 1 },
      rockr_skill_02_buff_f_02_x: { file: 'prefabs/rockr_skill_02_buff_f_02_x.json', looping: true, spawn: 1 },
      rockr_stun_01: { file: 'prefabs/rockr_stun_01.json', looping: false, duration: 7.5, spawn: 1 },
      rockr_stun_02: { file: 'prefabs/rockr_stun_02.json', looping: false, duration: 7.5, spawn: 0, follow: 5 },
    };
    const uses = [
      { role: 'loop', keys: ['rockr_skill_02_buff_f_01_x'], from: 'ActiveBuffAbility._buffs', node: 'skchr_rockr_2', on: 'owner', buff: 'rockr_s_2', template: 'rockr_s_2[switch_mode]', life: { type: 'LIMITED', key: 'duration' } },
      { role: 'loop', keys: ['rockr_skill_02_buff_f_02_x'], from: 'BuffToOwner._buffs', node: 'skchr_rockr_2', on: 'owner', buff: O, template: O, life: { type: 'INFINITY' } },
      { role: 'end', keys: ['rockr_stun_01'], from: `BuffToOwner._buffs → template ${O}`, event: 'ON_BUFF_FINISH', action: 'CreateEffect', on: 'owner', buff: O, node: 'skchr_rockr_2', life: { type: 'INFINITY' } },
      { role: 'end', keys: ['rockr_stun_02'], from: `BuffToOwner._buffs → template ${O}`, event: 'ON_BUFF_FINISH', action: 'CreateEffect', on: 'owner', buff: O, node: 'skchr_rockr_2', life: { type: 'INFINITY' } },
    ];
    const idx = { units: { char_4040_rockr: { modes: [{ name: 'Default', attack: { class: 'RangedAttack' } }, { name: 'S2', attack: { class: 'MultiFunnelRemoteAttack' } }],
      skills: { skchr_rockr_2: { rootClass: 'CastSkillWithSuspendable', rootAbility: 'ActiveBuffAbility', mode: 1, modeBy: 'name', uses, abilities: [] } } } },
    skills: {}, projectiles: {}, prefabs };
    return skillPlan(idx, 'char_4040_rockr', 'skchr_rockr_2', { rec: { skillType: 'MANUAL', durationType: 'NONE', duration: 40 } });
  })();
  test('the overload loop and the stun burst are held by the row, not by the skill', () => {
    assert.deepEqual(plan.state.map((e) => [e.key, e.role, e.at, e.hold]).sort(),
      [['rockr_skill_02_buff_f_02_x', 'loop', 'carrier', 'state'], ['rockr_stun_01', 'end', 'carrier', 'state'], ['rockr_stun_02', 'end', 'carrier', 'state']]);
    assert.ok(!plan.loop.some((e) => e.key === 'rockr_skill_02_buff_f_02_x'), 'no loop from the cast');
    assert.ok(!plan.end.some((e) => /^rockr_stun_/.test(e.key)), 'no burst at every skill end');
    assert.ok(plan.loop.some((e) => e.key === 'rockr_skill_02_buff_f_01_x'), 'the skill\'s own loop stays');
  });
});

describe('Pramanix the Prerita S3: lure marker sits on attracted enemies (not Pramanix) and flow caps at 10.5 s', () => {
  const prefabs = {
    sbell2_skill_03_flow: { file: 'prefabs/sbell2_skill_03_flow.json', looping: false, duration: 10.5 },
    sbell2_skill_03_hint: { file: 'prefabs/sbell2_skill_03_hint.json', looping: true },
    sbell2_skill_03_buff_01: { file: 'prefabs/sbell2_skill_03_buff_01.json', looping: true },
  };
  const uses = [
    { role: 'start', keys: ['sbell2_skill_03_flow'], from: 'ActiveBuffAbility._buffs → template sbell2_s3[switch_mode]', event: 'ON_BUFF_START', action: 'CreateEffect', on: 'owner', buff: 'sbell2_s3[switch_mode]', node: 'skchr_sbell2_3', life: { type: 'LIMITED', key: 'duration' } },
    { role: 'loop', keys: ['sbell2_skill_03_hint'], from: 'ActiveBuffAbility._buffs → template sbell2_s3[switch_mode] → template sbell2_s3[attract_core]', event: 'ON_BUFF_START', action: 'CreateBuff', on: 'owner', buff: 'sbell2_s3[switch_mode]', made: { type: 'INFINITY', buff: 'sbell2_s3[attract_effect]' }, node: 'skchr_sbell2_3', life: { type: 'LIMITED', key: 'duration' } },
    { role: 'loop', keys: ['sbell2_skill_03_buff_01'], from: 'BuffDuringSkill._buffs', node: 'skchr_sbell2_3', on: 'owner', buff: 'sbell_s3[effect_1]', template: 'empty', life: { type: 'INFINITY' } },
  ];
  const idx = {
    units: {
      char_1046_sbell2: {
        modes: [{ name: 'Default', attack: { class: 'RangedAttack' } }, { name: 'S2', attack: { class: 'RangedAttack' } }, { name: 'S3', attack: { class: 'RangedAttack' } }],
        skills: { skchr_sbell2_3: { rootClass: 'CastSkill', rootAbility: 'ActiveBuffAbility', mode: 2, uses, abilities: [] } },
      },
    },
    skills: {},
    projectiles: {},
    prefabs,
  };
  const plan = skillPlan(idx, 'char_1046_sbell2', 'skchr_sbell2_3', { rec: { skillType: 'MANUAL', durationType: 'NONE', duration: 35 } });
  test('sbell2_skill_03_hint moves to plan.state on attract carriers and flow carries lifeS = 10.5', () => {
    assert.ok(!plan.loop.some((e) => e.key === 'sbell2_skill_03_hint'), 'never on Pramanix herself');
    assert.deepEqual(
      plan.state.map((e) => [e.key, e.buff, e.hold, e.at]),
      [['sbell2_skill_03_hint', 'sbell2_s3[attract_effect]', 'state', 'carrier']],
    );
    const flow = plan.start.find((e) => e.key === 'sbell2_skill_03_flow');
    assert.equal(flow?.lifeS, 10.5);
  });
  test('SkillFx._keep stops lifeS entries at 10.5 s while skill loops keep running', () => {
    const timers = [];
    const stopped = [];
    const hFlow = { alive: true, stop() { this.alive = false; stopped.push('flow'); } };
    const s = new SkillFx({ ofx: { time: 0, timers }, view: () => null, playOn: () => hFlow, _dirIndex: () => 1 });
    const U = { loops: [], ready: [] };
    s._keep(U, { hold: 'skill', lifeS: 10.5 }, hFlow);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].at, 10.5);
    timers[0].fn();
    assert.deepEqual(stopped, ['flow']);
  });
});

describe('Pramanix the Prerita S1 frostNova cover and T2 blessing revive FX', () => {
  test('FX_COVER covers frostNova for skchr_sbell2_1 only', () => {
    assert.equal(coverOf('skchr_sbell2_1', 'frostNova'), true);
    assert.equal(coverOf('skchr_gnosis_2', 'frostNova'), false);
  });

  test('TalentFx.fx plays sbell2_revive on blessing from char_1046_sbell2 talents["2"] end rows', () => {
    const played = [];
    const timers = [];
    const idx = {
      prefabs: { sbell2_revive: { file: 'prefabs/sbell2_revive.json', looping: true } },
      units: {
        char_1046_sbell2: {
          kind: 'char',
          modes: [{ name: 'Default', attack: { class: 'MeleeAttack' } }],
          talentKeys: { base: { 1: ['2'] } },
          talents: {
            2: {
              nodes: [{ node: 'Others/Direction/Talents/2', class: 'Talent', ability: 'PassiveBuffAbility', when: 'passive' }],
              uses: [{
                role: 'end',
                keys: ['sbell2_revive'],
                from: 'PassiveBuffAbility._buffs -> template sbell2_t2[escape_dead]',
                event: 'ON_BUFF_FINISH',
                action: 'CreateEffect',
                on: 'owner',
                buff: 'sbell2_t2[escape_dead]',
                node: 'Others/Direction/Talents/2',
                life: { type: 'INFINITY' },
              }],
            },
          },
        },
      },
    };
    const her = { id: 42, info: { id: 42, kind: 'char', unitId: 'char_1046_sbell2' }, x: 4, y: 9, alive: true };
    const t = new TalentFx({
      idx,
      ofx: { active: true, time: 0, timers },
      view: (id) => (id === 42 ? her : null),
      unitKeyOf: () => 'char_1046_sbell2',
      opts: {},
      playOn: (k, v, o) => {
        const h = { k, id: v.id, o, alive: true, stop() { this.alive = false; h.stopped = true; } };
        played.push(h);
        return h;
      },
      _dirIndex: () => 1,
    });
    const drew = t.fx('blessing', { id: 42, x: 4, y: 9 }, 4, 9);
    assert.equal(drew, true);
    assert.deepEqual(played.map((h) => [h.k, h.id]), [['sbell2_revive', 42]]);
    assert.equal(timers[0]?.at, TRIGGER_HOLD_S);
  });
});
