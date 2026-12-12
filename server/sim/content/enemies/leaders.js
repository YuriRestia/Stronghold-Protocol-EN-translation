// server/sim/content/enemies/leaders.js — bounty (悬赏) leader kits — the single-form ones (kitLeaderMisc) and the
// multi-form ones (reborn second forms, 转译基底·α, 乌顶巨角卢鲁) — and their part of KITS (split from content/enemies.js).

import { TICK, ROWS, COLS } from '../../constants.js';
import { aggroCmp, areaSelectable } from '../../targeting.js';
import { periodicDamage } from '../../attack.js';
import {
  nthOf, T, hurt, alliesInTiles, targetsNear, targetsInReach, allTargets, areaAllies, areaAlliesInTiles, auraAllies, targetAndArea,
  byPriority, setForm, auraBuff, watchDeaths, unbalancedNow, castSlot, attackSkillOf, fxWhile,
} from './helpers.js';
import {
  unblockable, maxTargets, onHitStatus, splashAttack, pathKeysAhead, noAirTargets, resist, nthAttackStatus, lowHpBuff,
  freeAllPrisoners, reborn, frontGuard, faceCrowd, unbalanced, artsBarrier, skill, blinkForward,
} from './archetypes.js';
import { hypot, powi } from '../../detmath.js';
import { bbCap } from '../../../../shared/plugins/officialBounds.js';
import { burstLimit, stepOf, STEP_PER_TICK } from '../../../../shared/plugins/steps.js';
import { tagHas } from '../../../../shared/rules.js';
import { CC } from '../../../../shared/ruleData.js';

// ---------------------------------------------------------------------------------------------------------------
// constants (numbers that exist nowhere in the data)

/** 转译基底·α: "变化过程持续2s" (PRTS 天赋; the model's A_Die_B / _C / _D change clips last 2 s); the original form's
 *  immunities ("免疫晕眩/沉睡/寒冷/冻结/浮空/恐惧", plus 失衡免疫). */
export const TRANSLATOR_CHANGE = 2;

const TRANSLATOR_IMMUNE = Object.freeze(['stun', 'sleep', 'cold', 'freeze', 'levitate', 'fear']);

/** “邪魔的利刃”'s 【国度】 on screen: the [r, c] of the 3×3 around (r, c) inside the field (its 'domain' fx). */
function boxTiles(r, c) {
  const out = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) if (r + dr >= 0 && r + dr < ROWS && c + dc >= 0 && c + dc < COLS) out.push([r + dr, c + dc]);
  }
  return out;
}

/** 碎骨's grenade (PRTS 碎骨 天赋 "未被阻挡时发射榴弹对目标及其周围八格的我方单位造成相当于攻击力26%的物理伤害，并令其在5秒内
 *  防御力下降50%"; the blackboard has only defdown.def −0.5): share of ATK on every unit hit, DEF-down duration (s).
 *  Until 0.1.3: the full attack on the target, 100 % on the 4 neighbours, 3 s [ASSUMED]. */
const SKULSR_GRENADE_SCALE = 0.26, SKULSR_DEFDOWN_DUR = 5;

/** “庞贝”'s self-blast while blocked (PRTS 天赋 "对<固定半径>半径1.4范围内的所有我方单位造成1000预计算的无途径法术溅射伤害（不可
 *  对空）"; the blackboard has only the damage and the 10 s; until 0.1.3: radius 1 [ASSUMED]). */
const POMPEII_BLAST_RADIUS = 1.4;

/** “巨大的丑东西” first form: its unblocked ranged attack (PRTS 天赋 "未被阻挡时，可对半径2.5范围内的1名非飞行的我方单位进行远程攻击，
 *  对目标及其周围8格内的所有我方单位造成攻击力100%的物理伤害" — the data's attack radius is 0, so it had no ranged attack until
 *  0.1.3) and its self-destruct ("首次被击倒后进行持续10s的重生…：重生开始的2.17s后进行自爆，对半径3.0范围内所有我方单位造成攻击力
 *  150%的物理伤害和16s晕眩"; until 0.1.3: radius 2.5 at once [ASSUMED]). */
const MCM_RANGE = 2.5, MCM_BOMB_DELAY = 2.17;

/** “复仇者” 【冲锋】 (PRTS 技能 "仅自身未被阻挡且存在符合条件的可选目标时可触发：选择3.0半径内位于自身下个检查点前的后续路径上(包含
 *  自身当前所在地块)的距离自身最近的我方单位…"): the search radius. The blackboard's range_radius is 1.5; PRTS's figure is the
 *  one used. Until 0.1.3: any unit within 1.5, 隐匿 / 迷彩 ones included. */
const RUSH_RADIUS = 3;

/** (fork) “遗弃者”: the attack stacks its official glow needs (enemy_axetro_t's FilterByBuffStackCount `_stackCount`: 3). */
const AXETRO_FX_STACKS = 3;
/** (fork) How long the b.snap fxs row of a one-shot official effect stays (s): the client plays it once as it appears. */
const ONE_SHOT_FX = 1;
/** (fork) 雪孩子: enemy_xdsnow_t[wall][cd]'s life (LIMITED 5 in the official template): no second wall burst before it ends. */
const XDSNOW_WALL_CD = 5;
/** (fork, enemy sound audit job 3) 泥岩巨像 (Mudrock) enemy_mdrock_s_1[persistent] (CN client buff template): charge stacks → the mode index it
 * switches to before an attack (modes Default, Tier 1-5); 4 and 0 stacks have no SwitchMode. */
const MDROCK_TIERS = Object.freeze({ 1: 1, 2: 2, 3: 3, 5: 4, 6: 5 });

/** W's C4 fuse and blast radius [ASSUMED]. */
const C4_FUSE = 1, C4_RADIUS = 1;

/** 鼠王 【唱沙】 cross reach and 【沙狱】 "及其周围" radius [ASSUMED]. */
const DRIFT_REACH = 1, SANDSTORM_RADIUS = 1;

/**
 * (fork, enemy skills 2026-11-13) 鼠王's `Mark` (client enm_pfb_17 Skills/Mark, read 2026-11-13): an AbilityParallelGroup of
 * two GloballUniqueBuffAbility — MaxHpDes, the field's highest-max-HP unit (selector postFilter 19, the 【唱沙】 trigger's),
 * gets `mousek_mark[b]` (effect mousek_skill_01_buff); MaxHpAsc, the lowest (postFilter 20, 【沙狱】's), `mousek_mark[a]`
 * (mousek_skill_02_buff). Both buffs use the `empty` template: a marker only, no stat. The skill casts once (EnemySkill
 * _maxTriggerTime 1; cooldown 9999, initCooldown 1); from that cast on, the ability's OnTick re-picks its target every tick
 * (GameAssembly GloballUniqueBuffAbility.OnTick → _DoUpdateTarget once OnSpellStart set m_startCheck), so each mark moves
 * to whoever is highest / lowest now; with no target it stays where it is (_removeBuffsIfNoValidTarget 0), and it goes
 * with 鼠王 (OnDetached). Display only: b.snap fxs (render/vfx/skills.js STATE_BUFFS).
 */
const MOUSEK_MARKS = Object.freeze([
  { key: 'ab:mousekMark:b', fx: 'mousek_mark[b]', top: (p, q) => q.s.maxHp - p.s.maxHp },
  { key: 'ab:mousekMark:a', fx: 'mousek_mark[a]', top: (p, q) => p.s.maxHp - q.s.maxHp },
]);
function mousekMark(s) {
  const clear = (b, a) => {
    for (const m of MOUSEK_MARKS) { const u = a.marked?.[m.key]; if (u) b.removeBuff(u, m.key); }
    a.marked = null;
  };
  const place = (b, e, a) => {
    a.marked ??= {};
    const list = allTargets(b, e);
    for (const m of MOUSEK_MARKS) {
      let t = null;
      for (const u of list) if (!t || (m.top(u, t) || aggroCmp(u, t)) < 0) t = u;
      const was = a.marked[m.key];
      if (!t || t === was) continue;
      if (was) b.removeBuff(was, m.key);
      b.addBuff(t, { key: m.key, persist: true, fx: m.fx, fxSrc: e.id });
      a.marked[m.key] = t;
    }
  };
  const sk = skill(s, (b, e, a) => { a.marking = true; place(b, e, a); });
  return sk && { ...sk,
    tick(b, e, a) { if (a.marking) place(b, e, a); },
    death(_c, b, _e, a) { clear(b, a); },
  };
}

/** “巨大的丑东西” self-destruct radius (PRTS 天赋 "对半径3.0范围内所有我方单位…"; 2.5 [ASSUMED] until 0.1.3). */
const MCM_BOMB_RADIUS = 3;

/** 自在 【纬地经天】: tiles covered along the row and the column of the centre ("十字型") [ASSUMED]. */
const XI_CROSS_REACH = 2;

/** 扎罗 (PRTS 扎罗，“狼之主” 天赋; no numbers in the data): form-2 attack radius ("进行远程攻击，普通攻击为2连击，攻击范围半径1.25"),
 *  【远古威慑】 aura radius / ASPD ("自身1.5半径范围内的我方单位攻击速度-50(指定状况下生效)" — during the 重生 and in the second form).
 *  Until 0.1.3: 2.5 / 2.5 / −30, the aura only during the 重生 [ASSUMED]. */
const WOLF_RANGE = 1.25, WOLF_AWE_RADIUS = 1.5, WOLF_AWE_ASPD = -50;


/** 乌顶巨角卢鲁 【角力对决】: the operator cannot be pushed (fixed tiles) ⇒ "更多伤害" multiplier [ASSUMED]. */
const ELK_FAIL_SCALE = 2;
/**
 * (fork) The official buff keys of the lasting effects these leaders put on units (b.snap fxs; render/vfx/skills.js
 * STATE_BUFFS): 'Pompeii''s burn on its targets, 'Gravestone''s shield, Fallen Snowpriest's buff on the enemies it reaches.
 */
const LSLIME_DOT_FX = 'lslime_t_dot', FLKING_SHIELD_FX = 'flking_shiled', SMSHA_BUFF_FX = 'enemy_smsha_buffs';

// ---------------------------------------------------------------------------------------------------------------
// kits

// (fork) enemy VFX audit, S rows: the Corrupted Knight's charged-hammer hit rows (fx 'tick' keys)
const DEKGHT_HIT_KEYS = Object.freeze(['dekght_skill_01_hit', 'dekght_skill_01_range']);
function kitDekght(ab) {
  const rage = { atkPct: T(ab, 'triggerrage.atk') ?? 0, aspd: T(ab, 'triggerrage.attack_speed') ?? 0, moveMul: 1 + (T(ab, 'triggerrage.move_speed') ?? 0) };
  const partnerRage = {
    otherDeath(c, b, e, a) {
      const u = c.unit;
      if (a.raged || !u || u === e || !/enemy_1513_dekght/.test(u.defId || '')) return;
      a.raged = true;
      // (fork) fx: the client's TriggerRage row (dekght_buff_04_start on the knight its partner's GlobalAuraAbility leaves raged)
      b.addBuff(e, { key: 'ab:rage', mods: rage, persist: true, visible: true, fx: 'dekght[trigger_rage]' });
    },
    spawn(b, e) { watchDeaths(b, e); },
  };
  return partnerRage;
}

function kitLeaderMisc(key, ab, e, b = null) {
  switch (key) {
    case 'enemy_1050_lslime': {
      const dot = { dmg: T(ab, 'dot.damage') ?? 0, iv: T(ab, 'dot.interval') ?? 1, dur: T(ab, 'dot.duration') ?? 0 };
      return [maxTargets(4), lowHpBuff(T(ab, 'selfbuff.hp_ratio') ?? 0.5, { aspd: T(ab, 'selfbuff.attack_speed') ?? 0 }), {
        dealt(c, b, e2) {
          if (!(dot.dur > 0)) return;
          // (fork) fx: the official burn (lslime_t_dot: buff_burn) on its target while the DoT lasts (b.snap fxs)
          b.addBuff(c.target, { key: 'ab:burnDot', duration: dot.dur, refresh: 'replace', interval: dot.iv, visible: true, fx: LSLIME_DOT_FX, fxSrc: e2.id,
            onTick: ({ battle, unit }) => battle.dealDamage(e2, unit, { amount: dot.dmg, type: 'arts', canDodge: false, ignoreSelect: true, tags: ['enemyAbility'] }) });
        },
      }, {
        // 被阻挡时会进行自爆 — PRTS “庞贝” 天赋: "被阻挡时，每10秒（受晕眩/无法行动/沉睡/冻结/浮空影响时暂停计时，解除阻挡时重置计时）对
        // 半径1.4范围内的所有我方单位造成1000预计算的无途径法术溅射伤害（不可对空）": the clock runs only while it is blocked and can
        // act, and restarts at 0 on every new block (until 0.1.3: a fixed 10 s clock from its spawn, radius 1, flyers hit)
        iv: 0,
        tick(b, e2, a, dt) {
          if (!e2.blockedBy) { a.held = 0; return; }
          if (!e2.canAct) return;
          a.held = (a.held || 0) + dt;
          if (a.held + 1e-9 < (T(ab, 'rangedamage.interval') ?? 10)) return;
          a.held = 0;
          b.fx('explode', { x: e2.x, y: e2.y, r: POMPEII_BLAST_RADIUS, kind: 'selfBlast' });
          for (const u of areaAllies(b, e2, e2.x, e2.y, POMPEII_BLAST_RADIUS)) if (!u.isFlying) hurt(b, e2, u, T(ab, 'rangedamage.attack@damage') ?? 0, 'arts', { tags: ['splash'] });
        },
      }];
    }
    case 'enemy_1500_skulsr': {
      // PRTS 碎骨 天赋: "不会攻击飞行单位"; below half HP ATK +50 %; "未被阻挡时发射榴弹对目标及其周围八格的我方单位造成相当于攻击力
      // 26%的物理伤害，并令其在5秒内防御力下降50%" ("榴弹对主目标造成物理普通伤害，对溅射目标造成物理溅射伤害，可溅射飞行单位") — the
      // 26 % / 5 s / 3×3 are PRTS's, the −50 % is the blackboard's defdown.def. A blocked attack is its plain melee hit. The
      // splash is an area selection: a 隐匿 operator is spared, the one blocking this enemy included (GitHub #97; #32
      // item 6, DESIGN §22.12). Community report #14 (0.1.2): the grenade used to be a full attack + 100 % on 4 neighbours.
      const dd = -(T(ab, 'defdown.def') ?? 0);
      return [lowHpBuff(T(ab, 'atkup.hp_ratio') ?? 0.5, { atkPct: T(ab, 'atkup.atk') ?? 0 }), noAirTargets(),
        splashAttack({ scale: SKULSR_GRENADE_SCALE, tiles: 1, fxKind: 'grenade',
          onEach: (b, e2, u) => { if (dd) b.applyStatus(u, 'defDown', { duration: SKULSR_DEFDOWN_DUR, source: e2, value: dd }); } })];
    }
    case 'enemy_1502_crowns': {
      const s = ab.sk.blink;
      return [skill(s, (b, e2) => blinkForward(b, e2, s.bb.dist ?? 1.5), { sil: true, cond: (b, e2) => !!e2.blockedBy })];
    }
    case 'enemy_1504_cqbw': {
      const s = ab.sk.C4;
      return [skill(s, (b, e2) => {
        const l = byPriority(e2, targetsNear(b, e2, s.bb.range_radius ?? e2.base.rangeRadius));
        const n = e2.hpRatio < 0.5 ? 2 : 1; // 生命值降至一半以下时炸药包的使用数量增加
        for (const t of l.slice(0, n)) {
          const x = t.x, y = t.y;
          // (fork) from / to: the client flies the official C4 (projectile_enemy_cqbw_s1) onto the target for the fuse
          b.fx('telegraph', { x, y, r: C4_RADIUS, dur: C4_FUSE, kind: 'c4', from: e2.id, to: t.id });
          // the C4 sits on its target (PRTS "在…1个非飞行的我方单位身上安装C4"): it is hit; the blast around it is an area
          b.after(C4_FUSE, () => { b.fx('explode', { x, y, r: C4_RADIUS, kind: 'c4', from: e2.id }); for (const u of targetAndArea(t, areaAllies(b, e2, x, y, C4_RADIUS))) hurt(b, e2, u, e2.s.atk * (s.bb.atk_scale ?? 1), 'phys'); });
        }
      }, { cond: (b, e2) => targetsNear(b, e2, s.bb.range_radius ?? e2.base.rangeRadius).length > 0, turn: attackSkillOf(key, 'C4') })];
    }
    case 'enemy_1509_mousek': {
      // 出场时拥有能够吸收大量法术伤害的屏障，屏障存在时防御力大幅增加 (arts-only barrier + DEF while it holds)
      const bar = artsBarrier(T(ab, 'shield.dynamic') ?? 0, { key: 'ab:sandDef', whileUp: { defFlat: T(ab, 'defup.def') ?? 0 } });
      const ds = ab.sk.DriftSand, ss = ab.sk.SandStorm;
      return [bar, lowHpBuff(T(ab, 'enrage.hp_ratio') ?? 0.5, { dmgDealtMul: T(ab, 'enrage.damage_scale') ?? 1 }), mousekMark(ab.sk.Mark),
        // 【唱沙】 the highest-max-HP unit on the field and everything in its cross: physical `damage`
        skill(ds, (b, e2) => {
          const t = allTargets(b, e2).sort((p, q) => q.s.maxHp - p.s.maxHp || aggroCmp(p, q))[0];
          if (!t) return;
          b.fx('telegraph', { x: t.tileC, y: t.tileR, r: DRIFT_REACH, kind: 'driftSand', tiles: 'plus', id: e2.id });
          // the cross ("伤害无视迷彩", no 无视无法选择): an area selection
          for (const u of areaAlliesInTiles(b, e2, t.tileR, t.tileC, 'plus', DRIFT_REACH)) hurt(b, e2, u, ds.bb.damage ?? 0, 'phys');
        }, { cond: (b, e2) => allTargets(b, e2).length > 0, turn: attackSkillOf(key, 'DriftSand') }),
        // 【沙狱】 the lowest-max-HP unit and those around it: ATK −`atk` and `damage` arts per second for `duration` s
        skill(ss, (b, e2) => {
          const t = allTargets(b, e2).sort((p, q) => p.s.maxHp - q.s.maxHp || aggroCmp(p, q))[0];
          if (!t) return;
          const dur = ss.bb.duration ?? 0, x = t.x, y = t.y;
          b.fx('zone', { x, y, r: SANDSTORM_RADIUS, dur, kind: 'sandStorm', id: e2.id });
          // the 沙狱弹道 "击中…范围内的所有我方单位（弹道可对空）" selects: an airborne 起飞 ally and an unblocking 隐匿 one
          // are skipped (no 无视无法选择 — areaAllies)
          for (const u of areaAllies(b, e2, x, y, SANDSTORM_RADIUS)) {
            b.addBuff(u, { key: 'ab:sandStorm', duration: dur, refresh: 'replace', interval: 1, visible: true, mods: { atkPct: ss.bb.atk ?? 0 },
              onTick: ({ battle, unit }) => battle.dealDamage(e2, unit, { amount: ss.bb.damage ?? 0, type: 'arts', canDodge: false, ignoreSelect: true, tags: ['enemyAbility', 'sandStorm'] }) });
          }
        }, { cond: (b, e2) => allTargets(b, e2).length > 0, turn: attackSkillOf(key, 'SandStorm') }),
      ];
    }
    case 'enemy_1511_mdrock': {
      // 拥有屏障吸收法术伤害，屏障存在时大幅提升生命上限与攻击速度; 周期性刷新屏障
      const s = ab.sk.RefreshShield;
      const bar = artsBarrier(s ? s.bb.dynamic ?? 0 : T(ab, 'shield.dynamic') ?? 0, { key: 'ab:rockPower',
        whileUp: { hpPct: (s ? s.bb.max_hp : null) ?? T(ab, 'shield.max_hp') ?? 0, aspd: (s ? s.bb.attack_speed : null) ?? T(ab, 'shield.attack_speed') ?? 0 } });
      return [bar, {
        // (fork, enemy sound audit job 3) the official enemy_mdrock_s_1[persistent] ON_BEFORE_ATTACK: by the charge stacks
        // so far, SwitchMode to Tier 1-5 (MDROCK_TIERS; 4 or 0 stacks switch nothing) — the client's tier attack sounds
        // (fx 'mode', display only: the sim's ATK comes from the stacks alone)
        before(c, b, e2, a) {
          const n = MDROCK_TIERS[e2.findBuff('ab:rockCharge')?.stacks ?? 0];
          if (n != null && n !== a.tier) { a.tier = n; b.fx('mode', { x: e2.x, y: e2.y, id: e2.id, n }); }
        },
        // 攻击时攻击力永久提升，最多六层 (the blackboard ATK is the 6-stack total [ASSUMED split])
        attack(c, b, e2) { b.addBuff(e2, { key: 'ab:rockCharge', refresh: 'stack', stacks: 1, maxStacks: 6, persist: true, mods: { atkPct: (T(ab, 'charge.attack@enemy_mdrock_s_1[charge].atk') ?? 0) / 6 } }); },
      }, skill(s, (b, e2) => bar.refresh(b, e2, bar))];
    }
    case 'enemy_1513_dekght': {
      // 攻击时使目标与周围四格的单位受到物理伤害; 【蓄力攻击】 charge `duration` s, then ATK×atk_scale on the target's cross
      const s = ab.sk.ChargeAttack;
      // the 周围四格 of every attack (PRTS "对溅射目标造成物理溅射伤害") and 【蓄力锤】's cross: area selections
      return [kitDekght(ab), { before(c, b, e2) { const t = c.targets[0]; if (t) for (const u of areaAlliesInTiles(b, e2, t.tileR, t.tileC, 'plus', 1)) if (!c.targets.includes(u)) c.targets.push(u); } },
        skill(s, (b, e2) => {
          const t = e2.blockedBy;
          const dur = s.bb.duration ?? 0, r = t.tileR, cc = t.tileC;
          b.addBuff(e2, { key: 'ab:charging', duration: dur, visible: true, flags: { disarm: true } });
          b.fx('telegraph', { x: cc, y: r, r: 1, dur, kind: 'chargeAttack', tiles: 'plus', id: e2.id });
          b.after(dur, () => {
            if (!e2.alive || e2.s.flags.stun) return;
            b.fx('explode', { x: cc, y: r, r: 1, kind: 'chargeAttack', tiles: 'plus' });
            // (fork) enemy VFX audit, S rows: its official hammer hit and its cross on the blocker, display only
            if (t.alive) for (const k of DEKGHT_HIT_KEYS) b.tickFx(e2, t, 'dekght:charge', k);
            for (const u of areaAlliesInTiles(b, e2, r, cc, 'plus', 1)) hurt(b, e2, u, e2.s.atk * (s.bb['dekght[aoe].atk_scale'] ?? s.bb.atk_scale ?? 1), 'phys');
          }, { owner: e2 });
        }, { cond: (b, e2) => !!(e2.blockedBy && e2.blockedBy.alive), turn: attackSkillOf(key, 'ChargeAttack', false) })];   // its blocker: the swing's turn
    }
    case 'enemy_1513_dekght_2': {
      // 同时攻击两名目标; 爆炸箭: three targets, after `interval` s ATK×atk_scale arts on each target's cross
      const s = ab.sk.TripleAttack;
      const cands = (b, e2) => byPriority(e2, targetsInReach(b, e2, 2.5));
      return [kitDekght(ab), maxTargets(2), skill(s, (b, e2) => {
        const delay = s.bb['dekght_2[aoe].interval'] ?? 0, scale = s.bb['dekght_2[aoe].atk_scale'] ?? 1;
        for (const t of cands(b, e2).slice(0, 3)) {
          const r = t.tileR, cc = t.tileC;
          // (fork) to: the client flies the official arrow (projectile_enemy_dekght_s) at it; the target carries the
          // official dekght_2[aoe] mark (its loop) until the blast
          b.fx('telegraph', { x: cc, y: r, r: 1, dur: delay, kind: 'blastArrow', tiles: 'plus', id: e2.id, to: t.id });
          b.fxState(t, 'dekght_2[aoe]', true, { src: e2, dur: delay });
          b.after(delay, () => {
            if (!e2.alive) return;
            b.fx('explode', { x: cc, y: r, r: 1, kind: 'blastArrow', tiles: 'plus', from: e2.id });
            // "对主目标造成法术普通伤害，对溅射目标造成法术溅射伤害": the arrow's target + the 周围四格 (an area)
            for (const u of targetAndArea(t, areaAlliesInTiles(b, e2, r, cc, 'plus', 1))) hurt(b, e2, u, e2.s.atk * scale, 'arts');
          }, { owner: e2 });
        }
      }, { cond: (b, e2) => cands(b, e2).length > 0, turn: attackSkillOf(key, 'TripleAttack') })];
    }
    case 'enemy_1539_reid': {
      // 生命值降至一半以下时攻击力大幅度提升; 首次被击倒后重生 (Reborn.duration s), 恢复一半生命值;
      // 【冲锋】 (PRTS 技能 "仅自身未被阻挡且存在符合条件的可选目标时可触发：选择3.0半径内位于自身下个检查点前的后续路径上(包含自身当前
      // 所在地块)的距离自身最近的我方单位，将其所在地块中心设置为自身下一检查点；技能使用成功后，自身移动速度+200%，持续4.5s"): a target
      // it may select (targetsNear: no 隐匿 / 迷彩 / 起飞 / untargetable operator) within RUSH_RADIUS standing on its own path to
      // the next checkpoint (its tile included) ⇒ move speed ×(1+move_speed) for `duration` s. It walks that path anyway, so
      // the re-aim at the target's tile is not a separate move. Until 0.1.3: any unit within the blackboard's 1.5, 隐匿 / 迷彩
      // ones included, off its path too.
      const rush = ab.sk.Rush;
      const blade2 = tagHas(b?.flags?.rules, 'ccVengeance', 'blade2') && String(e?.mods?.bountyId ?? '').startsWith('risk:vengeance');
      const prey = (b, e2) => {
        const keys = pathKeysAhead(e2);
        return targetsNear(b, e2, RUSH_RADIUS).filter((u) => u.ground && keys.has(u.tileR * COLS + u.tileC));
      };
      return [lowHpBuff(T(ab, 'atkup.hp_ratio') ?? 0.5, { atkPct: T(ab, 'AtkUp.atk', 'atkup.atk') ?? 0 }),
        // SPA-CC ccVengeance Invincible Blade 2: a Reid the tag added is invulnerable for 15 s after his revive — and
        // untargetable then (#47, the owner's rule: no unit selects him, area hits deal 0, no 诱导; a source-less aura
        // such as 莫斯提马's 主观缓时 still slows him)
        reborn({ dur: T(ab, 'Reborn.duration') ?? 0, hpRatio: T(ab, 'Reborn.hp_ratio') ?? 0.5,
          invincible: blade2 ? CC.vengeance.reviveInvincible : T(ab, 'Reborn.invincible') ?? 0, invincibleUntargetable: blade2 }),
        skill(rush, (b, e2) => {
          b.addBuff(e2, { key: 'ab:rush', duration: rush.bb.duration ?? 0, refresh: 'replace', visible: true, mods: { moveMul: 1 + (rush.bb.move_speed ?? 0) } });
          b.fx('charge', { x: e2.x, y: e2.y, id: e2.id, kind: 'avengerRush' });
        }, { cond: (b, e2) => !e2.blockedBy && prey(b, e2).length > 0 })];
    }
    case 'enemy_2003_rockman': {
      const s = ab.sk.StunAttack;
      const cands = (b, e2) => targetsNear(b, e2, (e2.def.raw.stats && e2.def.raw.stats.rawRangeRadius) || 2.5).filter((u) => !u.s.flags.stun);
      return [skill(s, (b, e2) => {
        const t = byPriority(e2, cands(b, e2))[0];
        if (!t) return;
        // (fork) the boulder for the client (fx/kinds.js 'shot'): it flies the official projectile_enemy_rockman
        b.fx('shot', { x: e2.x, y: e2.y, from: e2.id, to: t.id, kind: 'boulder', dur: hypot(t.x - e2.x, t.y - e2.y) / 8 });
        b.addProjectile({ from: e2, target: t, speed: 8, visual: 'lob', source: e2, onHit: (c) => {
          if (!c.target || !c.target.alive) return;
          hurt(b, e2, c.target, e2.s.atk * (s.bb.atk_scale ?? 1), 'phys');
          if (c.target.alive) b.applyStatus(c.target, 'stun', { duration: s.bb.stun ?? 0, source: e2 });
        } });
      }, { cond: (b, e2) => cands(b, e2).length > 0, turn: attackSkillOf(key, 'StunAttack') })];
    }
    case 'enemy_2004_balloon': {
      // 喷气人 · 升空 when blocked → 飞行模式 for `duration` s: PRTS 喷气人 "近地悬浮，不可阻挡，失衡免疫，移动速度+50%，不进行
      // 攻击" — an air unit meanwhile (flag `float`: melee cannot hit it; it keeps the ground path, as setFloat), never
      // displaced; "切换为飞行模式后，1.5秒内移动速度最终降低90% … 结束后，1.333秒内不可阻挡，移动速度最终降低90%" (PRTS numbers:
      // the blackboard has only the duration and the +50 %).
      const s = ab.sk.TakeOff;
      const BRAKE = { moveMul: 0.1 }, BRAKE_UP = 1.5, LANDING = 1.333;
      return [skill(s, (b, e2) => {
        b.addBuff(e2, {
          key: 'ab:takeoff', duration: s.bb.duration ?? 0, flags: { unblockable: true, float: true, noDisplace: true }, mods: { moveMul: 1 + (s.bb['balloon_s[fly].move_speed'] ?? 0) }, visible: true,
          onExpire: ({ battle }) => {
            if (!e2.alive) return;
            battle.addBuff(e2, { key: 'ab:landing', duration: LANDING, flags: { unblockable: true }, mods: BRAKE });
            // (fork, enemy sound audit job 3) the landing's balloon_s[land] sound (fx 'sound', display only)
            battle.fx('sound', { x: e2.x, y: e2.y, id: e2.id, kind: 'land' });
          },
        });
        b.addBuff(e2, { key: 'ab:takeoffBrake', duration: BRAKE_UP, mods: BRAKE });
        b.fx('telegraph', { x: e2.x, y: e2.y, r: 0.5, kind: 'takeoff', id: e2.id });
        b.tickFx(e2, e2, 'balloon:takeoff');   // (fork) enemy VFX audit, S rows: its official take-off jets (balloon_s[trigger]), display only
      }, { cond: (b, e2) => !!e2.blockedBy })];
    }
    case 'enemy_2005_axetro':
      return [{
        attack(c, b, e2, a) {
          a.last = b.time;
          b.addBuff(e2, { key: 'ab:axeStack', refresh: 'stack', stacks: 1, maxStacks: T(ab, 'atkup.max_stack_cnt') ?? 1, persist: true, mods: { atkPct: T(ab, 'atkup.atk') ?? 0, aspd: T(ab, 'atkup.attack_speed') ?? 0 } });
        },
        iv: 0.5,
        tick(b, e2, a) { if (a.last != null && b.time - a.last >= (T(ab, 'checker.delay') ?? 4)) { a.last = null; b.removeBuff(e2, 'ab:axeStack'); } },
      },
      // (fork) fx: the client's enemy_axetro_t adds axetro_t[effect] (axetro_buff_01_start) once its stacks reach
      // AXETRO_FX_STACKS (FilterByBuffStackCount GE, the template's constant), until its checker clears them; display
      // only (snapshot fxs)
      fxWhile('axetro_t', (b, e2) => (e2.findBuff('ab:axeStack')?.stacks ?? 0) >= AXETRO_FX_STACKS)];
    case 'enemy_2008_flking': {
      // 使全战场我方所有单位攻击力、防御力减半 (text; the blackboard's atkdown.atk_scale is not the halving),
      // 部署费用回复速度减半，再部署时间加倍; 周期性地添加正比于自身最大生命值的伤害防护屏障. The halving is a map effect
      // (PRTS “墓碑” "※文字描述中的削弱实际属于地图效果，不属于敌人本身的能力"): every ally, 隐匿 / airborne ones included
      const s = ab.sk.refreshshield;
      // its attack — PRTS “墓碑” 天赋: "自身造成的远程途径伤害的攻击倍率降低至40%" (the blackboard's atkdown.atk_scale), "未被阻挡时会
      // 进行远程攻击，对目标及其周围八格内的所有我方单位造成物理伤害，不会攻击飞行单位" ("可溅射飞行单位"); blocked, a melee hit at
      // 100 %. Until 0.1.3: a single-target hit at 100 % either way.
      return [noAirTargets(), splashAttack({ scale: T(ab, 'atkdown.atk_scale') ?? 1, tiles: 1 }), {
        iv: 0.5,
        tick(b) {
          for (const u of b.allies()) {
            auraBuff(b, u, 'ab:tombstone', 0.5, { atkMul: 0.5, defMul: 0.5 }, null, true);
            // persistent so it still counts when the unit falls (the redeploy timer is set at death)
            b.addBuff(u, { key: 'ab:tombRedeploy', duration: 0.6, refresh: 'replace', persist: true, mods: { redeployMul: 2 } });
          }
        },
      }, {
        tick(b, e2, a, dt) { for (const p of b.players) b.addDp(p.playerId, -0.5 * b.flags.dpPerSec * dt); },
      // (fork) fx: the official shield glow (flking_shiled: enemy_mdrock_skill_buff_01) while the barrier holds (b.snap fxs)
      }, skill(s, (b, e2) => b.addBuff(e2, { key: 'ab:tombShield', shield: e2.s.maxHp * (s.bb.hp_ratio ?? 0), persist: true, fx: FLKING_SHIELD_FX }))];
    }
    case 'enemy_2048_smgrd':
      // 持续在自身周围8格生成【国度】 (the 3×3 around its tile), 大幅降低其中我方单位的攻击速度; 对【国度】中的我方单位造成高额物理伤害.
      // 【国度】 is a tile effect ("将该地块及其周围8格范围内的可部署位生成【国度】"): every ally on it, 隐匿 ones too [ASSUMED]
      // On screen (no gameplay part): the 'domain' fx with those tiles every pulse — it follows the unit and fades once it
      // is gone (render/fx/zones.js domainField; the maintainer's report of 2026-11-03: 「敌人施放的“国度”一直都没特效」).
      return [{
        iv: 0.5,
        tick(b, e2) {
          const r = Math.round(e2.y), c = Math.round(e2.x);
          for (const u of alliesInTiles(b, r, c, 'box', 1)) auraBuff(b, u, 'ab:blackFog', 0.5, { aspd: T(ab, 'BlackFog.attack_speed') ?? 0 }, null, true);
          b.fx('domain', { x: e2.x, y: e2.y, id: e2.id, key: `domain:${e2.id}`, tiles: boxTiles(r, c), dur: 0.75 });
        },
        hitOut(c, b, e2) {
          const t = c.target;
          if (c.dmg.isAttack && t.side === 'ally' && Math.max(Math.abs(t.tileR - Math.round(e2.y)), Math.abs(t.tileC - Math.round(e2.x))) <= 1) c.dmg.amount *= T(ab, 'DamageUp.atk_scale') ?? 1;
        },
      }];
    case 'enemy_2050_smsha': {
      const cold = T(ab, 'Attack.attack@freeze') ?? 0, n = T(ab, 'Attack.attack@chain.max_target') ?? 1, fall = T(ab, 'Attack.attack@chain.atk_scale') ?? 1;
      const jr = T(ab, 'Attack.attack@projectile_range') ?? 1.6;
      const cb = ab.sk.ChainBuff;
      return [onHitStatus('cold', cold), {
        dealt(c, b, e2) {
          let prev = c.target;
          const hit = new Set([prev]);
          for (let k = 1; k < n; k++) {
            // a jump selects within jr of the last target (中点判定): no unblocking 隐匿 or airborne 起飞 ally (areaAllies)
            const nx = areaAllies(b, e2, prev.x, prev.y, jr).find((u) => !hit.has(u));
            if (!nx) break;
            hit.add(nx);
            hurt(b, e2, nx, e2.s.atk * powi(fall, k), 'arts');
            if (nx.alive && cold > 0) b.applyStatus(nx, 'cold', { duration: cold, source: e2 });
            prev = nx;
          }
        },
      },
      // 【反自然馈赠】 (SILENCE): "attacks" another enemy in range and jumps between up to chain.max_target enemies
      // (projectile_range per jump), raising their move speed and ASPD for `duration` s
      skill(cb, (b, e2) => {
        const bb = cb.bb, jump = bb.projectile_range ?? jr, max = bb['chain.max_target'] ?? 3;
        const near = (x, y, r, seen) => b.enemiesInRadius(x, y, r).filter((o) => o !== e2 && !seen.has(o))
          .sort((p, q) => hypot(p.x - x, p.y - y) - hypot(q.x - x, q.y - y) || p.spawnSeq - q.spawnSeq)[0];
        const seen = new Set();
        let prev = e2, cur = near(e2.x, e2.y, e2.base.rangeRadius || 3.5, seen);
        while (cur && seen.size < max) { // loop-cap: units
          seen.add(cur);
          b.fx('beam', { x: prev.x, y: prev.y, from: prev.id, to: cur.id, kind: 'chainBuff' });
          // (fork) fx: the official glow (enemy_smsha_buffs: enemy_smsha_buff) on each enemy it reaches while the buff lasts
          b.addBuff(cur, { key: 'ab:chainBuff', duration: bb.duration ?? 0, refresh: 'replace', visible: true, mods: { moveMul: 1 + (bb.move_speed ?? 0), aspd: bb.attack_speed ?? 0 }, fx: SMSHA_BUFF_FX, fxSrc: e2.id });
          prev = cur;
          cur = near(cur.x, cur.y, jump, seen);
        }
      }, { sil: true, cond: (b, e2) => b.enemiesInRadius(e2.x, e2.y, e2.base.rangeRadius || 3.5).some((o) => o !== e2), turn: attackSkillOf(key, 'ChainBuff') })];
    }
    case 'enemy_2052_smgia': {
      // 数次攻击后晕眩; 受到来自自然环境的伤害时 (terrain damage), 自身在短时间内获得高额脆弱 (damage taken ×damage_scale)
      const lim = T(ab, 'Weak.weak[limit]') ?? 0, scale = T(ab, 'Weak.damage_scale') ?? 1;
      return [nthAttackStatus(nthOf(ab.sk.StunAttack), 'stun', (ab.sk.StunAttack && ab.sk.StunAttack.bb.stun) || 0, false, ab.sk.StunAttack), {
        taken(c, b, e2) {
          if (!(lim > 0) || !(c.amount > 0) || !(c.dmg.tags && c.dmg.tags.includes('terrain'))) return;
          b.addBuff(e2, { key: 'ab:natureWeak', duration: lim, refresh: 'replace', visible: true, mods: { dmgTakenMul: scale } });
        },
      }];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// multi-form leaders (悬赏 bounty targets): the first knock-out switches them to their second form (reborn helper)

/** Distance from point p to segment a–b. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** A second normal hit on the same target ("二连击"): same damage type, no further on-hit procs. */
const doubleHit = (on = () => true, extra = null) => ({
  dealt(c, b, e, a) {
    if (!on(b, e, a) || !c.target.alive) return;
    b.dealDamage(e, c.target, { amount: e.s.atk, type: c.dmg.type, canDodge: true, tags: ['enemyAbility', 'secondHit'], ...(extra ? extra(c, b, e) : {}) });
  },
});

/** 巨大的丑东西 · melee ×rage; KO ⇒ self-destruct (big stun) and the 大祭司 pilot ejects: no attack, unblockable, own DEF/RES,
 *  faster, loses bird_run.damage true HP per second. (巨蕈/木桩 tiles and its ranged splash attack have no counterpart here:
 *  its data radius is 0.) Its cuttree skill never fires in this mode, officially too: the client's CutTree
 *  (SpawnTokenOnTileAbility) waits for a TileTrigger whose TileSelector keeps ONLY_CERTAIN_TILE_KEY tiles, `trap_015_tree`
 *  and `tile_wooden_wall`, and no act1/act2 autochess map has either (their bushes are trap_218_fttree). */
function kitUglyThing(ab) {
  const rage = T(ab, 'combat.attack@mcmstr_rage_attack.atk_scale') ?? 1;
  const bomb = ab.sk['bomb[reborning]'] ? ab.sk['bomb[reborning]'].bb : {};
  const run = { spd: T(ab, 'bird_run.move_speed') ?? 0, def: T(ab, 'bird_run.def'), res: T(ab, 'bird_run.magic_resistance'), dmg: T(ab, 'bird_run.damage') ?? 0 };
  const P = { pilot: false };
  return [
    // 远程攻击造成溅射伤害，近战攻击造成更高伤害 — PRTS 天赋: unblocked, a ranged attack on 1 non-flying unit within 2.5 hitting it
    // and its 8 surrounding tiles for 100 % ATK ("可溅射飞行单位"); blocked, a melee hit at mcmstr_rage_attack.atk_scale
    { spawn(b, e) { e.base.rangeRadius = Math.max(e.base.rangeRadius || 0, MCM_RANGE); e.profile.canTarget = (u) => !u.isFlying; } },
    splashAttack({ scale: 1, meleeScale: rage, tiles: 1 }),
    reborn({
      dur: T(ab, 'reborn.duration') ?? 0,
      onKo(b, e) {                                  // 生命值降至0后自爆，造成大范围晕眩 (an area selection), 2.17 s into the 重生
        const x = e.x, y = e.y;
        castSlot(b, e, ab.sk['bomb[reborning]']);   // the self-destruct is its bomb[reborning] skill (display only)
        b.fx('telegraph', { x, y, r: MCM_BOMB_RADIUS, dur: MCM_BOMB_DELAY, kind: 'mechBomb', id: e.id });
        b.after(MCM_BOMB_DELAY, () => {
          if (!e.alive || e.removed) return;
          b.fx('explode', { x, y, r: MCM_BOMB_RADIUS, kind: 'mechBomb', id: e.id });
          for (const u of areaAllies(b, e, x, y, MCM_BOMB_RADIUS)) {
            hurt(b, e, u, e.s.atk * (bomb.atk_scale ?? 0), 'phys');
            if (u.alive && bomb.stun > 0) b.applyStatus(u, 'stun', { duration: bomb.stun, source: e });
          }
        }, { owner: e });
      },
      onReborn(b, e) {                              // 大祭司形态: 不进行攻击，无法被阻挡，每秒受到真实伤害
        P.pilot = true;
        e.profile.noAttack = true;
        b.addBuff(e, {
          key: 'ab:pilot', persist: true, visible: true, flags: { unblockable: true }, interval: 1,
          mods: { moveMul: 1 + run.spd, defFlat: run.def != null ? run.def - e.base.def : 0, resFlat: run.res != null ? run.res - e.base.res : 0 },
          onTick: ({ battle, unit }) => { if (run.dmg > 0) battle.dealDamage(null, unit, { amount: run.dmg, type: 'true', canDodge: false, tags: ['enemyAbility', 'pilotBurn'] }); },
        });
      },
    }),
  ];
}

/** 杰斯顿·威廉姆斯 · 狱警: RES +enhance, ranged arts, every (sp+1)th attack stuns max_target units; KO ⇒ (reborn.duration s)
 *  杀手: frees every prisoner, DEF/ATK/ASPD/speed up, melee physical, every (sp+1)th attack hits `times` × ignoring def_penetrate. */
function kitWarden(ab) {
  const en = (k) => T(ab, `enhance.${k}`) ?? 0;
  const iron = ab.sk.ironsandstorm, pierce = ab.sk.armorpiercing;
  const P = { killer: false, n: 0, power: false };
  const pen = () => (pierce && pierce.bb.def_penetrate) || 0;
  return [{
    spawn(b, e, a, ab2) {
      ab2.atkType = 'arts';                                    // 攻击造成远程法术伤害
      e.profile.melee = false;
      b.addBuff(e, { key: 'ab:warden', persist: true, visible: true, mods: { resFlat: en('magic_resistance') } });  // 法术抗性大幅提升
    },
    // the (sp+1)th attack is the form's skill: its slot for the client (castSlot, display only)
    before(c, b, e) { const s = P.killer ? pierce : iron; P.power = !!s && (P.n + 1) % nthOf(s) === 0; if (P.power) castSlot(b, e, s); },
    hitOut(c) { if (P.killer && P.power && c.dmg.isAttack) c.dmg.defIgnorePct = Math.min(1, (c.dmg.defIgnorePct || 0) + pen()); },
    dealt(c, b, e) {
      if (!P.killer || !P.power || !pierce) return;
      // [ASSUMED] DESIGN §32.5: extra pierce hits share the `times` cap. Official values stay at or below 12.
      const pierceTimes = Math.min(bbCap('times'), typeof pierce.bb.times === 'number' && Number.isFinite(pierce.bb.times) ? pierce.bb.times : 1);
      for (let i = 1; i < pierceTimes && c.target.alive; i++) b.dealDamage(e, c.target, { amount: e.s.atk, type: 'phys', defIgnorePct: pen(), canDodge: true, isSkill: true, tags: ['enemyAbility', 'armorPiercing'] });
    },
    attack(c, b, e) {
      P.n++;
      if (!P.power || P.killer || !iron) return;
      // 能使多名单位晕眩: the skill attack stuns up to max_target units in its range (its target first)
      const l = byPriority(e, targetsInReach(b, e, 2));
      for (const t of c.targets) if (!l.includes(t)) l.unshift(t);
      for (const u of l.slice(0, iron.bb.max_target ?? 1)) if (u.alive) b.applyStatus(u, 'stun', { duration: iron.bb.stun ?? 0, source: e });
    },
  }, reborn({
    dur: T(ab, 'reborn.duration') ?? 0,
    onKo(b) { freeAllPrisoners(b); },                         // 进入杀手形态时解放全场敌人
    onReborn(b, e) {
      P.killer = true; P.n = 0;
      e.mem.ab.atkType = null;                                 // 攻击造成近战物理伤害
      e.profile.melee = true;
      b.removeBuff(e, 'ab:warden');
      b.addBuff(e, { key: 'ab:killer', persist: true, visible: true,
        mods: { defFlat: en('def'), atkFlat: en('atk'), batPct: en('base_attack_time') / (e.base.bat || 1), moveFlat: en('move_speed') } });
    },
  })];
}

/** “自在” · 【纬地经天】 arts cross on the nearest unit (form 2: + the farthest); 【破桎而出】 barrier — unbroken after its
 *  duration ⇒ ATK×atk_scale arts around; KO ⇒ second form (ATK up, double hits, stronger 破桎而出). 晦明 attributes n/a. */
function kitXi(ab) {
  const cross = ab.sk.CrossAttack, sb = ab.sk.ShieldBurst, sb2 = ab.sk.ShieldBurstReborn;
  const P = { form2: false };
  const byDist = (b, e) => allTargets(b, e).sort((p, q) => hypot(p.x - e.x, p.y - e.y) - hypot(q.x - e.x, q.y - e.y) || aggroCmp(p, q));
  const crossAt = (b, e, t) => {
    const r0 = t.tileR, c0 = t.tileC;
    b.fx('telegraph', { x: c0, y: r0, r: XI_CROSS_REACH, kind: 'xiCross', tiles: 'plus', id: e.id });
    // "伤害无视迷彩", no 无视无法选择: the cross is an area selection
    for (const u of areaAlliesInTiles(b, e, r0, c0, 'plus', XI_CROSS_REACH)) if (u.tileR === r0 || u.tileC === c0) hurt(b, e, u, e.s.atk * ((cross && cross.bb.atk_scale) ?? 1), 'arts');
  };
  const burst = (s) => (b, e) => {
    const dur = s.bb.duration ?? 0, r = s.bb.range_radius ?? 0;
    b.fx('telegraph', { x: e.x, y: e.y, r, dur, kind: 'breakFree', id: e.id });
    b.addBuff(e, { key: 'ab:xiShield', duration: dur, shield: s.bb.dynamic ?? 0, visible: true,
      // expiry (not breaking: a broken barrier is removed without onExpire) = the barrier held
      onExpire: ({ battle }) => {
        if (!e.alive) return;
        battle.fx('explode', { x: e.x, y: e.y, r, kind: 'breakFree', id: e.id });
        for (const u of areaAllies(battle, e, e.x, e.y, r)) hurt(battle, e, u, e.s.atk * (s.bb.atk_scale ?? 0), 'arts');
      } });
  };
  // (fork) fx: 【纬地经天】's target mark — the client's CrossAttackMark (form 1) / CrossAttackMarkReborn (form 2), each a
  // GloballUniqueBuffAbility that re-selects every tick (global range, the cross's own selection): form 1 the nearest unit
  // carries enemy_xi_mark[a]; form 2 the nearest enemy_xi_mark[b] and the farthest enemy_xi_mark[a] — both play
  // enemy_xi_skill_01_buff_02 there. Display only (Battle.fxState: no sim state reads it); [ASSUMED] none while the 重生
  // runs (the Default mode's mark detaches, the Reborn mode's attaches when it stands up) and none after it falls
  const MARK_A_FX = 'enemy_xi_mark[a]', MARK_B_FX = 'enemy_xi_mark[b]';
  const marks = (b, e, a, bb) => {
    for (const [buff, u, k] of [[MARK_A_FX, a, 'a'], [MARK_B_FX, bb, 'b']]) {
      const was = P.mark[k];
      if (was === u) continue;
      if (was) b.fxState(was, buff, false);
      if (u) b.fxState(u, buff, true, { src: e });
      P.mark[k] = u;
    }
  };
  P.mark = { a: null, b: null };
  const markPart = {
    iv: 0.1,
    tick(b, e) {
      if (P.ko) return;
      const l = byDist(b, e);
      // removeBuffsIfNoValidTarget false: with nobody to select, the mark stays where it was (a dead carrier drops it)
      if (!l.length) return;
      if (P.form2) marks(b, e, l[l.length - 1], l[0]);
      else marks(b, e, l[0], null);
    },
    death(c, b, e) { marks(b, e, null, null); },
  };
  const re = reborn({
    dur: T(ab, 'reborn.duration') ?? 0, invincible: T(ab, 'reborn.invincible') ?? 0,
    // #510: Xi's post-rebirth 无敌 also prevents hostile selection (PRTS “自在” / 无敌).
    // Explicit opt-in: the engine's general invulnerable flag remains damage protection only.
    invincibleUntargetable: true,
    onKo(b, e) { b.removeBuff(e, 'ab:xiShield'); P.ko = true; marks(b, e, null, null); },
    onReborn(b, e) {
      P.form2 = true; P.ko = false;
      b.addBuff(e, { key: 'ab:xiReborn', persist: true, visible: true, mods: { atkPct: T(ab, 'reborn.atk') ?? 0 } });   // 攻击力提升
      if (s2) s2.left = s2.icd;
    },
  });
  // the three skills take the attack's turn (DESIGN §35.52); 破桎而出 (MeleeAttack, its `cond` only the form) has no
  // selector of its own: it waits for a swing at the attack's target (`own` false; PRTS 「触发索敌和普通攻击相同」, §35.54)
  const s1 = skill(sb, burst(sb), { cond: () => !P.form2, turn: attackSkillOf('enemy_1517_xi', 'ShieldBurst', false) });
  const s2 = skill(sb2, sb2 ? burst(sb2) : null, { cond: () => P.form2, turn: attackSkillOf('enemy_1517_xi', 'ShieldBurstReborn', false) });
  return [re, s1, s2, markPart, doubleHit(() => P.form2),         // 普通攻击进行两次
    skill(cross, (b, e) => {
      const l = byDist(b, e);
      if (!l.length) return;
      crossAt(b, e, l[0]);
      if (P.form2 && l.length > 1) crossAt(b, e, l[l.length - 1]);   // 额外对最远目标释放
    }, { cond: (b, e) => allTargets(b, e).length > 0, turn: attackSkillOf('enemy_1517_xi', 'CrossAttack') })];
}

/** 锏 · 抵抗; DEF penetration against its blocker; 【速杀】 passes through its blocker hitting those on the way; 【肆虐风雪】
 *  AoE; KO ⇒ second form: stealth, more penetration, double hits, 【瞬息杀机】 at every 25 % HP lost (SP cleared + no attacks
 *  / heals around it). <降雪> absent. */
// (fork) enemy VFX audit, S rows: Degenbrecher's ClearSp mark on each operator it disarms (b.snap fxs; STATE_BUFFS)
const BLKSWB_CLEAR_FX = 'enemy_blkswb_s[effect]';
function kitMace(ab) {
  const pen1 = T(ab, 'DefPenetrate.enemy_blkswb_t_2.def_penetrate') ?? 0, pen2 = T(ab, 'DefPenetrate.enemy_blkswb_t_2[reborn].def_penetrate') ?? pen1;
  const cs = { ratio: T(ab, 'ClearSp.hp_ratio') ?? 0, dur: T(ab, 'ClearSp.duration') ?? 0, r: T(ab, 'ClearSp.range_radius') ?? 0 };
  // SPA-CC ccDelegation United 3 (spawn: the battle's rules): 【瞬息杀机】 every CC.delegation.gateRatio of max HP, and a
  // hard HP gate at each step — no HP lost past it until the cast (CC.delegation.castSeconds) ends with the burst
  const P = { form2: false, next: 1, gate: false, casting: false, token: 0 };
  const penOn = (c, e) => (c.target === e.blockedBy ? (P.form2 ? pen2 : pen1) : 0);
  // its blocker is hit (PRTS 技能 "对之前阻挡自身的单位造成…"); the others on the way are an area selection (areaSelectable)
  const blink = (s) => (b, e) => {
    const bl = e.blockedBy;
    const from = blinkForward(b, e, s.bb.dist ?? 1.5);
    if (!from) return;
    for (const u of b.allies()) {
      if (u !== bl && (segDist(u.x, u.y, from.x, from.y, e.x, e.y) > 0.5 || !areaSelectable(e, u))) continue;
      hurt(b, e, u, e.s.atk * (s.bb.atk_scale ?? 1), 'phys');
    }
  };
  const circle = (s) => (b, e) => {
    const r = s.bb.range_radius ?? 0;
    b.fx('explode', { x: e.x, y: e.y, r, kind: 'blizzard', id: e.id });
    for (const u of areaAllies(b, e, e.x, e.y, r)) hurt(b, e, u, e.s.atk * (s.bb.atk_scale ?? 1), 'phys');
  };
  // cast with a target in the circle — the trigger selection (targetsNear: PRTS 选择器 "所有触发选择器通常不无视迷彩"): no
  // airborne (起飞) operator for a ground enemy (§21.22), no unblocking 隐匿 or 迷彩 one
  const inR = (b, e, s) => targetsNear(b, e, (s && s.bb.range_radius) || 0).length > 0;
  const burst = (b, e) => {
    b.fx('explode', { x: e.x, y: e.y, r: cs.r, kind: 'clearSp', id: e.id });
    for (const u of areaAllies(b, e, e.x, e.y, cs.r)) {
      const sk = u.skill;
      if (sk && !sk.noSkill && sk.kind !== 'passive' && !sk.active && sk.spCost > 0) { sk.sp = 0; sk.charges = 0; }   // 清空技力 (stored charges too)
      if (cs.dur > 0) b.applyStatus(u, 'disarm', { duration: cs.dur, source: e });
      if (cs.dur > 0) b.fxState(u, BLKSWB_CLEAR_FX, true, { src: e, dur: cs.dur });   // (fork) its official mark while disarmed, display only
    }
  };
  return [resist(), {
    spawn(b, e) {
      if (!tagHas(b.flags?.rules, 'ccDelegation', 'united3')) return;
      P.gate = true;
      cs.ratio = CC.delegation.gateRatio;
      // the linked gate (risk.js installDegenLink): her finished steps, and another field's finished cast opening hers
      // (no burst here: that cast was on the other field)
      const done = () => (P.form2 && cs.ratio > 0 ? Math.round((1 - P.next) / cs.ratio) : 0);
      e.degenGate = {
        done,
        open(k) {
          if (!P.form2 || !(cs.ratio > 0)) return;
          let guard = 0;
          while (done() < k && P.next - cs.ratio > 1e-9 && guard++ < 1000) P.next -= cs.ratio; // loop-cap: 1/gateRatio steps
          if (P.casting) { P.casting = false; P.token++; }
        },
      };
      b.on('hpDamage', (c) => {                                  // the hard gate (second form)
        if (c.target !== e || !P.form2 || !e.alive) return;
        if (P.casting) { c.amount = 0; return; }
        const floor = (P.next - cs.ratio) * e.s.maxHp;
        if (P.next - cs.ratio > 1e-9 && e.hp - c.amount < floor) c.amount = Math.max(0, e.hp - floor);
      }, { owner: e });
    },
    hitOut(c, b, e) { const p = penOn(c, e); if (c.dmg.isAttack && p > 0) c.dmg.defIgnorePct = Math.min(1, (c.dmg.defIgnorePct || 0) + p); },
    taken(c, b, e) {                                             // 【瞬息杀机】 every hp_ratio of max HP lost (second form)
      if (!P.form2 || !(cs.ratio > 0) || P.casting) return;
      let guard = 0;
      const ratioCap = burstLimit(1); // official crossings of one hit stay under this (hp_ratio is a fraction of max HP)
      while (e.alive && e.hpRatio <= P.next - cs.ratio + 1e-9 && P.next - cs.ratio > 1e-9 && guard++ < ratioCap) { // loop-cap: burstLimit hp_ratio
        if (P.gate) {                                            // United 3: the cast, then the burst and the next step
          P.casting = true;
          const token = ++P.token;
          b.fx('telegraph', { x: e.x, y: e.y, r: cs.r, dur: CC.delegation.castSeconds, kind: 'clearSp', id: e.id });
          b.after(CC.delegation.castSeconds, () => {
            if (token !== P.token) return; // another field's cast opened the gate first
            P.casting = false;
            P.next -= cs.ratio;
            if (e.alive) burst(b, e);
          }, { owner: e });
          return;
        }
        const prev = P.next;
        P.next -= cs.ratio;
        if (P.next === prev) break;
        burst(b, e);
      }
    },
  }, doubleHit(() => P.form2, (c, b, e) => ({ defIgnorePct: penOn(c, e) })),
  skill(ab.sk.Blink, blink(ab.sk.Blink || { bb: {} }), { id: 'blink', cond: (b, e) => !P.form2 && !!e.blockedBy }),
  skill(ab.sk.Blink2, blink(ab.sk.Blink2 || { bb: {} }), { id: 'blink2', cond: (b, e) => P.form2 && !!e.blockedBy }),
  // 【肆虐风雪】 takes the attack's turn (DESIGN §35.52); 【速杀】 (ActiveBuffAbility) keeps its own timer
  skill(ab.sk.CircleAttack, circle(ab.sk.CircleAttack || { bb: {} }), { id: 'circle', cond: (b, e) => !P.form2 && inR(b, e, ab.sk.CircleAttack), turn: attackSkillOf('enemy_1525_blkswb', 'CircleAttack') }),
  skill(ab.sk.CircleAttack2, circle(ab.sk.CircleAttack2 || { bb: {} }), { id: 'circle2', cond: (b, e) => P.form2 && inR(b, e, ab.sk.CircleAttack2), turn: attackSkillOf('enemy_1525_blkswb', 'CircleAttack2') }),
  reborn({
    dur: T(ab, 'Reborn.duration') ?? 0, invincible: T(ab, 'Reborn.invincible') ?? 0,
    onReborn(b, e) { P.form2 = true; P.next = 1; b.addBuff(e, { key: 'ab:stealth', flags: { stealth: true }, persist: true }); },
  })];
}

/** 扎罗，“狼之主” · first form: damage taken −30 %, not stunnable, 【溶血骇惧】; KO ⇒ a Reborn.duration s 重生 (its HP refills,
 *  【远古威慑】 slows the units around it) ⇒ second form: ranged double hits within WOLF_RANGE, ATK/ASPD up, invincible at first,
 *  【远古威慑】 still on. 【溶血骇惧】 (PRTS 技能 "使场上最多3名我方单位攻击速度-70，获得无法撤退，逐渐流失生命（从0/秒开始线性递增，在
 *  40秒后达到最大流失速度30%最大生命值/秒），持续时间无限 … 场上存在被此技能影响的单位时狼之主获得静默 … 释放此技能时狼之主记录自身当前
 *  生命值，累计损失20%生命值后解除场上全部我方单位的技能效果"): the FearCage blackboard's attack_speed, hp_ratio (the loss rate
 *  reached at duration_bleed s), hp_ratio_offset (the cure); its SP (the cast's cooldown, spCost s at +1/s [ASSUMED]) stands
 *  still while a unit is caught (静默), each ended effect gives back sp, and the last one starts duration_wait s more of 静默
 *  ("每结束1个技能效果狼之主回复5SP，场上技能效果全部结束时狼之主获得7s静默"). Until 0.1.3 the loss peaked at 5 % [ASSUMED], the buff
 *  ended after 40 s, hp_ratio (30 %) was read as the cure and the cast came every spCost s whatever was caught. Not modelled:
 *  血债账款 / 【狂暴怒嗥】. */
function kitWolfLord(ab) {
  const fc = ab.sk.FearCage;
  const P = { form2: false, caught: 0, waitUntil: -Infinity, cast: null };
  const caught = (b) => b.allies().some((u) => u.findBuff('ab:fearCage'));
  const cure = (b) => { for (const u of b.allies()) { const d = u.findBuff('ab:fearCage'); if (d) b.removeBuff(u, d); } };
  // 【远古威慑】 (a buff aura, auraAllies): no 隐匿 operator, the blocker included, an airborne 起飞 one still — as 深池伙友卫队's
  // (fork) with the official FearAura buff's effect on each unit it holds (display only)
  const awe = (b, e) => { for (const u of auraAllies(b, e, e.x, e.y, WOLF_AWE_RADIUS)) auraBuff(b, u, 'ab:ancientAwe', 0.2, { aspd: WOLF_AWE_ASPD }, null, true, { fx: 'enemy_wlfmster_fear', src: e.id }); };
  return [{
    spawn(b, e, a, ab2) {
      ab2.immune = new Set([...(ab2.immune || []), 'stun']);   // 第一形态: 不可被晕眩
      b.addBuff(e, { key: 'ab:wolfGuard', persist: true, visible: true, mods: { dmgTakenMul: 1 - (T(ab, 'Passive.damage_resistance') ?? 0) } });
      // (fork) its HP record (BuffToOwner enemy_wlfmster_damage_record) shows while a caught unit waits for the cure (display only)
      b.fxProbe?.(e, 'enemy_wlfmster_damage_record', () => !P.form2 && P.caught > 0);
    },
    iv: 0.1,
    tick(b, e, a, dt) {
      if (P.form2) { awe(b, e); return; }                      // 第二形态: 【远古威慑】生效
      if (!fc) return;
      // afflicted units recover once 扎罗 lost hp_ratio_offset of its HP since the cast
      const cut = Math.abs(fc.bb.hp_ratio_offset ?? 0.2);
      let n = 0;
      for (const u of b.allies()) {
        const d = u.findBuff('ab:fearCage');
        if (!d || d.data.src !== e) continue;
        if (e.hpRatio <= d.data.hp0 - cut + 1e-9) b.removeBuff(u, d); else n++;
      }
      if (P.cast) {
        if (n < P.caught) {                                      // ended effects (cured, knocked out): +sp each
          P.cast.left -= (fc.bb.sp ?? 0) * (P.caught - n);
          if (n === 0) P.waitUntil = b.time + (fc.bb.duration_wait ?? 0);
        }
        if (n > 0 || b.time < P.waitUntil) P.cast.left += dt;    // 静默: its SP stands still
      }
      P.caught = n;
    },
  },
  // 【溶血骇惧】 every spCost s (enemy SP +1/s [ASSUMED]), first form only, never during its 静默; cast in the attack's turn
  P.cast = skill(fc, (b, e) => {
    const l = b.rng.shuffle(allTargets(b, e).filter((u) => u.kind === 'op' && !u.findBuff('ab:fearCage'))).slice(0, fc.bb.max_target ?? 3);
    const ramp = Math.max(1, fc.bb.duration_bleed ?? 40), peak = fc.bb.hp_ratio ?? 0;
    for (const u of l) {
      b.fx('beam', { x: e.x, y: e.y, from: e.id, to: u.id, kind: 'fearCage' });
      // (fork) fx: the official fear-cage buff's loop on the unit, and its end hit when it goes (display only)
      b.addBuff(u, { key: 'ab:fearCage', refresh: 'replace', visible: true, interval: 1, data: { src: e, hp0: e.hpRatio, t0: b.time }, fx: 'enemy_wlfmster_fearcage', fxSrc: e.id,
        mods: { aspd: fc.bb.attack_speed ?? 0 },
        onTick: ({ battle, unit, buff }) => {
          // its 扎罗 gone from the field without a 重生 (leaked, removed): the effect ends, no loss this tick [ASSUMED — no
          // official text; the 重生's onKo cure covers its knock-out]. Until 0.1.3 a leak left it draining for good.
          const src = buff.data.src;
          if (!src || !src.alive || src.removed) { battle.removeBuff(unit, buff); return; }
          const k = Math.min(1, (battle.time - buff.data.t0) / ramp);
          battle.loseHp(unit, unit.s.maxHp * peak * k, { source: e });
        } });
    }
  }, { cd: fc ? fc.sp || fc.cd : null, icd: fc ? fc.sp || fc.icd : null, cond: (b, e) => !P.form2 && !caught(b) && b.time >= P.waitUntil && allTargets(b, e).some((u) => u.kind === 'op'),
    turn: attackSkillOf('enemy_1535_wlfmster', 'FearCage') }),   // MeleeAttack: once ready, the attack's turn (DESIGN §35.52)
  doubleHit(() => P.form2),                                     // 攻击变为远程二连击
  reborn({
    dur: T(ab, 'Reborn.duration') ?? 0, invincible: T(ab, 'Passive2.invincible_time') ?? 0,
    onKo(b, e) {
      cure(b);
      b.removeBuff(e, 'ab:wolfGuard');
      if (e.mem.ab.immune) e.mem.ab.immune.delete('stun');
    },
    during(b, e, a, t) {                                         // 重生期间【远古威慑】生效; its HP refills slowly
      const dur = T(ab, 'Reborn.duration') ?? 1;
      e.hp = Math.max(1, e.s.maxHp * Math.min(1, t / Math.max(TICK, dur)));
      awe(b, e);
    },
    onReborn(b, e) {
      P.form2 = true;
      e.profile.melee = false;
      e.base.rangeRadius = Math.max(e.base.rangeRadius || 0, WOLF_RANGE);
      b.addBuff(e, { key: 'ab:wolfRage', persist: true, visible: true, mods: { atkPct: T(ab, 'Passive2.atk') ?? 0, batPct: (T(ab, 'Passive2.base_attack_time') ?? 0) / (e.base.bat || 1) } });
    },
  })];
}

/**
 * 爱国者 (Patriot, enemy_1506_patrt) — a Fish Edition addition for the SPA-CC Risk tags (tools/build-data.mjs
 * FORK_ENEMY_KEYS), not in the official mode. enemy_database talents strength / shield / taunt / reborn / immo_trigger[rage],
 * skills Immo[Rage] / throwspear[Rage]; arknights.wiki.gg Patriot/Enemy for what the data leaves open:
 *   * 【强化】 every other enemy on the field ATK +strength.atk, DEF +strength.def while he lives (the wiki: "all enemies on
 *     the map", stacking per Patriot);
 *   * 行军姿态 (first form): ATK +shield.atk, DEF +shield.def × base, RES +shield.magic_resistance × base, taunt level
 *     +taunt.taunt_level (easier to target), every normal attack hits 4 times;
 *   * KO ⇒ a reborn.duration s 重生 (the shared reborn(): inert, invulnerable [ASSUMED: the wiki does not say], HP back to
 *     full), meanwhile PATRIOT_PULSE_SCALE × ATK true damage every immo_trigger[reborning].interval s to the units within
 *     PATRIOT_PULSE_RADIUS;
 *   * 毁灭姿态 (second form): the 行军 buffs go, ATK +immo_trigger[rage].atk, DEF +…def, ASPD from base_attack_time,
 *     move +…move_speed, ranged (PATRIOT_RANGE); reborn_invincible s 无敌 (untargetable too, #47); immune to stun /
 *     freeze / levitate; the same true damage pulse (Immo[Rage] atk_scale); every throwspear cd s (first after icd) a
 *     spear at the farthest unit on high ground — a PATRIOT_SPEAR_WINDUP s telegraph, then atk_scale × ATK physical (none
 *     without a unit on high ground). The throw takes the attack's turn (DESIGN §37.112, as §35.52's enemies): its
 *     official ability is a RangedAttack on the `Skill` clip [src: fx/index.json units.enemy_1506_patrt.skills
 *     throwspear[rage] abilities[0] class / animKey], 3.433 s [src: data/assets.json enemies.enemy_1506_patrt.spine
 *     .animations.Skill] (helpers.js ENEMY_ATTACK_SKILL_CLIP).
 */
const PATRIOT_PULSE_RADIUS = 1.75, PATRIOT_PULSE_SCALE = 0.05, PATRIOT_RANGE = 0.85, PATRIOT_SPEAR_WINDUP = 3, PATRIOT_HITS = 4;
/** The spear's target: the farthest selectable unit on high ground, null when there is none. */
function patriotSpearTarget(b, e) {
  let far = null, best = -1;
  for (const u of b.allies()) {
    if (u.ground !== false || !areaSelectable(e, u)) continue;            // high ground only
    const d = hypot(u.x - e.x, u.y - e.y);
    if (d > best) { best = d; far = u; }
  }
  return far;
}
function kitPatriot(ab) {
  const P = { form2: false, pulseAt: 0 };
  const iv = T(ab, 'immo_trigger[rage].interval') ?? 0.8;
  const rageScale = (ab.sk['Immo[Rage]'] && ab.sk['Immo[Rage]'].bb.atk_scale) ?? PATRIOT_PULSE_SCALE;
  const spear = ab.sk['throwspear[Rage]'];
  const pulse = (b, e, scale) => {
    if (b.time < P.pulseAt) return;
    P.pulseAt = b.time + iv;
    for (const u of areaAllies(b, e, e.x, e.y, PATRIOT_PULSE_RADIUS)) hurt(b, e, u, e.s.atk * scale, 'true', { tags: ['patriotPulse'] });
  };
  return [{
    spawn(b, e) {
      b.addBuff(e, { key: 'ab:patriotMarch', persist: true, visible: true, mods: {
        atkPct: T(ab, 'shield.atk') ?? 0, defPct: T(ab, 'shield.def') ?? 0, resFlat: (e.base.res || 0) * (T(ab, 'shield.magic_resistance') ?? 0),
        taunt: T(ab, 'taunt.taunt_level') ?? 0 } });
    },
    iv: 0.1,
    tick(b, e) {
      // 【强化】: every other enemy on the field, refreshed while he is up (not while reviving — he is not "on the field")
      if (e.mem.ab.state !== 'reborn') {
        for (const o of b.aliveEnemies()) {
          if (o === e) continue;
          auraBuff(b, o, `ab:patriotStrength:${e.id}`, 0.2, { atkPct: T(ab, 'strength.atk') ?? 0, defFlat: T(ab, 'strength.def') ?? 0 }, null, true);
        }
      }
      if (P.form2) pulse(b, e, rageScale);
    },
    dealt(c, b, e) {                                             // 行军姿态: 4 hits per normal attack
      if (P.form2 || !c.dmg || !c.dmg.isAttack || c.dmg.tags?.includes('secondHit') || !c.target.alive) return;
      for (let i = 1; i < PATRIOT_HITS && c.target.alive; i++) {
        b.dealDamage(e, c.target, { amount: e.s.atk, type: c.dmg.type, canDodge: true, tags: ['enemyAbility', 'secondHit'] });
      }
    },
  },
  skill(spear, (b, e) => {
    const t = patriotSpearTarget(b, e);
    if (!t) return;
    // the wind-up: a reticle on the target and a ring on its tile for PATRIOT_SPEAR_WINDUP s (the wiki's red crosshair).
    // His throw clip (Skill) is drawn through the turn's cast event (DESIGN §35.57), not the snapshot's skill window.
    b.fx('patriotSpearMark', { x: t.x, y: t.y, id: t.id, dur: PATRIOT_SPEAR_WINDUP });
    b.fx('telegraph', { x: t.x, y: t.y, r: 0.6, dur: PATRIOT_SPEAR_WINDUP, kind: 'patriotSpear' });
    e.skillAnimUntil = -1;
    b.after(PATRIOT_SPEAR_WINDUP, () => {
      if (!e.alive || !t.alive || !t.deployed) return;
      b.fx('patriotSpear', { x: t.x, y: t.y, from: e.id, to: t.id });
      b.fx('patriotSpearHit', { x: t.x, y: t.y, id: t.id });
      hurt(b, e, t, e.s.atk * ((spear && spear.bb.atk_scale) ?? 1.35), 'phys', { tags: ['patriotSpear'] });
    });
    // the attack's turn; its own selector (the farthest unit on high ground), so a ready attack with no swing casts it too
  }, { id: 'spear', cond: (b, e) => P.form2 && !!patriotSpearTarget(b, e), turn: attackSkillOf('enemy_1506_patrt', 'throwspear[Rage]') }),
  reborn({
    dur: T(ab, 'reborn.duration') ?? 0, invincible: T(ab, 'reborn.patrt_t_state_2[reborn_invincible].duration') ?? 0,
    // his 无敌 is untargetable too (#47, the owner's rule — as Xi's, #510): no unit selects him, area hits deal 0, no
    // 诱导; a source-less aura such as 莫斯提马's 主观缓时 still slows him
    invincibleUntargetable: true,
    onKo(b, e) { b.removeBuff(e, 'ab:patriotMarch'); },
    // the HP bar fills back up over the revive (Fish's playtest: it shows how close he is to standing up)
    during(b, e, a, t) {
      e.hp = Math.max(1, e.s.maxHp * Math.min(1, t / Math.max(TICK, T(ab, 'reborn.duration') ?? 1)));
      pulse(b, e, PATRIOT_PULSE_SCALE);
    },
    onReborn(b, e) {
      P.form2 = true;
      e.mem.ab.immune = new Set([...(e.mem.ab.immune || []), 'stun', 'frozen', 'levitate']);
      e.profile.melee = false;
      e.base.rangeRadius = Math.max(e.base.rangeRadius || 0, PATRIOT_RANGE);
      b.addBuff(e, { key: 'ab:patriotRage', persist: true, visible: true, mods: {
        atkPct: T(ab, 'immo_trigger[rage].atk') ?? 0, defFlat: T(ab, 'immo_trigger[rage].def') ?? 0,
        batPct: (T(ab, 'immo_trigger[rage].base_attack_time') ?? 0) / (e.base.bat || 1), moveFlat: T(ab, 'immo_trigger[rage].move_speed') ?? 0 } });
    },
  })];
}

/**
 * 转译基底·α (PRTS 转译基底·α 天赋; enemy_database talents Passive / Mode_*_Passive / Mode_Fuchou_Anger; skills ChangeToB/C/D):
 * 原始形态 — no attack, every damage instance is cancelled ("受到伤害时取消此伤害"), 失衡免疫, immune to 晕眩/沉睡/寒冷/冻结/浮空/
 * 恐惧. The 4th physical damage instance taken ⇒ 寻仇者, the 4th arts one ⇒ 特战术师, being blocked ⇒ 幽灵 — once ("仅可变化一次");
 * the change takes TRANSLATOR_CHANGE (2) s, standing still and still in the original form [ASSUMED: immobile, damage
 * still cancelled]; then the form's flat stat changes apply (move speed relative to the data's 1.0, attack interval
 * +N s, 重量等级 +N):
 *   寻仇者 (form B): melee only, physical; ATK +100 % while HP < 50 % (Mode_Fuchou_Anger.atk);
 *   特战术师 (form D): ranged only (the data's 2.4 radius), arts, 2 targets at once — flyers included [ASSUMED: the
 *     translator's text "仅进行远程攻击，同时攻击2个目标，造成法术伤害" names no exception; the standalone PRTS 特战术师's talent
 *     "不会攻击飞行单位" may carry over — then `canTarget: (u) => !u.isFlying` in finish()];
 *   幽灵 (form C): no stat change, unblockable, no attack (PRTS 转译基底·α "幽灵形态 无属性变化；无法被阻挡" — no attack line,
 *     unlike the armed forms — and the linked PRTS 幽灵 天赋 "不进行普通攻击，无法被阻挡", 攻击方式 不攻击).
 * The armed forms attack through the engine's enemy attack (ai.js enemyAttack, `profile.dmgType`), so attack clips,
 * projectiles and the attack hooks are the normal ones. Before its change ends it cannot be killed at all (damage is
 * cancelled; an HP loss stops at 1 HP) — user report after 0.1.0 (#5): its model never changed (no FORMS clip set), so
 * it died on the manifest's die clip, the 寻仇者's B_Die, from its first-form look; and the v2.5 kit let damage through,
 * so some lineups killed it before either counter reached 4. fx 'phase' {id, kind: translator_fuchou | _shushi | _youling} starts the model's 2 s
 * change clip (render/units.js FORMS). Form letters: B / C / D follow the talents' order Fuchou / Youling / Shushi — C,
 * the only clip set without an attack, is the non-attacking 幽灵 (skills ChangeToB / C / D).
 */
function kitTranslator(ab, e) {
  const t = (k) => T(ab, k) ?? 0;
  const P = { phys: 0, arts: 0, form: null, done: false, anger: false };
  const PRE = { fuchou: 'Mode_Fuchou_Passive', shushi: 'Mode_Shushi_Passive', youling: 'Mode_Youling_Passive' };
  const mods = (pre) => ({
    hpFlat: t(`${pre}.max_hp`), atkFlat: t(`${pre}.atk`), defFlat: t(`${pre}.def`), resFlat: t(`${pre}.magic_resistance`),
    moveMul: Math.max(0, 1 + t(`${pre}.move_speed`) / (e.def.moveSpeed || 1)), batPct: t(`${pre}.base_attack_time`) / (e.base.bat || 1),
    massFlat: t(`${pre}.mass_level`),
  });
  const finish = (b, e2) => {
    if (!e2.alive || P.done) return;
    P.done = true;
    b.removeBuff(e2, 'ab:origin');
    ab.immune = null;
    b.addBuff(e2, { key: 'ab:form', persist: true, visible: true, mods: mods(PRE[P.form]), flags: P.form === 'youling' ? { unblockable: true } : null });
    if (P.form !== 'youling') {
      const melee = P.form === 'fuchou';
      Object.assign(e2.profile, { noAttack: false, melee, dmgType: melee ? 'phys' : 'arts', maxTargets: melee ? 1 : 2 });
      e2.atkCd = 0;
    }
    if (e2.route) e2.route.pts = null;
  };
  const change = (b, e2, form) => {
    if (P.form || !e2.alive) return;
    P.form = form;
    // (fork) fx: the client's enemy_mpplai_passive_p0 plays enemy_mpplai_brith_01 on it at this change (its 4th phys /
    // arts hit or a blocker: TriggerEnemySkill ChangeToB / D / C, then CreateEffect) — a looping prefab with no life of
    // its own: held for the change [ASSUMED: it ends with the change]; display only (snapshot fxs)
    b.fxState(e2, 'enemy_mpplai_passive_p0', true, { dur: TRANSLATOR_CHANGE });
    b.addBuff(e2, { key: 'ab:change', duration: TRANSLATOR_CHANGE, persist: true, flags: { noMove: true }, onExpire: ({ battle }) => finish(battle, e2) });
    setForm(b, e2, `translator_${form}`, 'phase', { dur: TRANSLATOR_CHANGE });
  };
  return [{
    spawn(b, e2) {
      b.addBuff(e2, { key: 'ab:origin', persist: true, flags: { noDisplace: true } });
      ab.immune = new Set(TRANSLATOR_IMMUNE);
    },
    hitIn(c, b, e2) {
      if (P.done) return;
      const s = c.source || c.credit, ty = c.dmg.type;
      if (!P.form && s && s.side === 'ally') {
        if (ty === 'phys' && ++P.phys >= (t('Passive.phy_max_count') || 4)) change(b, e2, 'fuchou');
        else if (ty === 'arts' && ++P.arts >= (t('Passive.magic_max_count') || 4)) change(b, e2, 'shushi');
      }
      c.dmg.cancel = true;
    },
    // an HP loss (流失 — no 伤害 instance, so not cancelled: 隐德来希's 心烛 hand-over …) cannot knock it out before its
    // change ends: its original form has no death clip of its own (A_Die_B / _C / _D are the changes) [ASSUMED floor 1 HP]
    killed(c, b, e2) {
      if (P.done) return false;
      e2.hp = Math.max(1, e2.hp);
      return true;
    },
    blocked(c, b, e2) { change(b, e2, 'youling'); },
    tick(b, e2) {
      // 寻仇者: "生命值低于50%时，攻击力+100%"
      if (P.form !== 'fuchou' || !P.done) return;
      const on = e2.hpRatio < 0.5;
      if (on === P.anger) return;
      P.anger = on;
      if (on) b.addBuff(e2, { key: 'ab:anger', persist: true, visible: true, mods: { atkPct: t('Mode_Fuchou_Anger.atk') } });
      else b.removeBuff(e2, 'ab:anger');
    },
  }];
}

/** 乌顶巨角卢鲁 · 【角力对决】 when blocked: charges `duration` s (no normal attacks; a stun or 失衡 interrupts), then hits its
 *  blocker; operators hold fixed tiles, so the push always fails ⇒ extra damage and a fail_duration stun. */
// (fork) enemy VFX audit, S rows: Blackhorn Rhuul's official skill rows (its cast-target mark, its hit), fx 'tick' keys
const ELK_MARK_KEY = 'enemy_xdelk_buff_03', ELK_HIT_KEY = 'enemy_xdelk_skill_hit_01';
function kitElk(ab) {
  const s = ab.sk.skill;
  const P = { ch: null };
  const stop = (b, e) => { P.ch = null; b.removeBuff(e, 'ab:elkCharge'); };
  return [{
    tick(b, e) {
      const ch = P.ch;
      if (!ch) return;
      if (e.s.flags.stun || !ch.t.alive || e.blockedBy !== ch.t) { stop(b, e); b.fx('phase', { x: e.x, y: e.y, id: e.id, kind: 'chargeBroken' }); return; }
      if (b.time + 1e-9 < ch.until || unbalancedNow(b, e)) return;   // a 失衡 that did not move it holds the clash (no skill meanwhile)
      stop(b, e);
      b.fx('explode', { x: ch.t.x, y: ch.t.y, r: 0.5, kind: 'elkClash' });
      b.tickFx(e, ch.t, 'elk:clash', ELK_HIT_KEY);   // (fork) enemy VFX audit, S rows: the official hit on its blocker, display only
      hurt(b, e, ch.t, e.s.atk * ((s && s.bb.atk_scale_s) ?? 1) * ELK_FAIL_SCALE, 'phys');
      const st = T(ab, 'data.attack@fail_duration') ?? 0;
      if (ch.t.alive && st > 0) b.applyStatus(ch.t, 'stun', { duration: st, source: e });
    },
  }, unbalanced((b, e) => { if (P.ch) stop(b, e); }),
  skill(s, (b, e) => {
    const dur = s.bb.duration ?? 0;
    P.ch = { t: e.blockedBy, until: b.time + dur };
    b.addBuff(e, { key: 'ab:elkCharge', duration: dur + 0.1, visible: true, flags: { disarm: true } });
    b.fx('telegraph', { x: e.blockedBy.x, y: e.blockedBy.y, r: 0.5, dur, kind: 'elkCharge', id: e.id });
    b.tickFx(e, e.blockedBy, 'elk:charge', ELK_MARK_KEY);   // (fork) enemy VFX audit, S rows: the official mark on its blocker
  }, { cond: (b, e) => !P.ch && !!(e.blockedBy && e.blockedBy.alive) })];
}

// ---------------------------------------------------------------------------------------------------------------
// this family's part of KITS (content/enemies.js spreads the parts in this order)

export const LEADER_KITS = Object.freeze({
  // --- bounty (悬赏) leaders with a single form (kitLeaderMisc)
  enemy_1050_lslime: (ab, e) => kitLeaderMisc('enemy_1050_lslime', ab, e),   // “庞贝” · 4 targets, burning DoT, self-blast when blocked, ASPD up below half
  enemy_1500_skulsr: (ab, e) => kitLeaderMisc('enemy_1500_skulsr', ab, e),   // 碎骨 · unblocked grenades (splash + DEF down); ATK up below half
  enemy_1502_crowns: (ab, e) => kitLeaderMisc('enemy_1502_crowns', ab, e),   // 弑君者 · blinks past its blocker
  enemy_1504_cqbw: (ab, e) => kitLeaderMisc('enemy_1504_cqbw', ab, e),       // W · C4 (2 below half)
  enemy_1509_mousek: (ab, e) => kitLeaderMisc('enemy_1509_mousek', ab, e),   // 鼠王 · opening barrier with DEF up; enrage below half
  enemy_1511_mdrock: (ab, e) => kitLeaderMisc('enemy_1511_mdrock', ab, e),   // 泥岩 · stacking ATK, refreshed barrier (+HP/ASPD while up)
  enemy_1513_dekght: (ab, e) => kitLeaderMisc('enemy_1513_dekght', ab, e),   // 腐败骑士 · plus-shaped hits; rage when 凋零骑士 dies
  enemy_1513_dekght_2: (ab, e) => kitLeaderMisc('enemy_1513_dekght_2', ab, e), // 凋零骑士 · 2 targets; rage when 腐败骑士 dies
  enemy_1539_reid: (ab, e, b) => kitLeaderMisc('enemy_1539_reid', ab, e, b),       // “复仇者” · ATK up below half; revives once at 50 %
  enemy_2003_rockman: (ab, e) => kitLeaderMisc('enemy_2003_rockman', ab, e), // 迷路的巨像 · long-stun boulder on a non-stunned unit
  enemy_2004_balloon: (ab, e) => kitLeaderMisc('enemy_2004_balloon', ab, e), // 喷气人 · takes off when blocked: 7 s hovering, unblockable, 失衡免疫
  enemy_2005_axetro: (ab, e) => kitLeaderMisc('enemy_2005_axetro', ab, e),   // “遗弃者” · attack stacks, reset after 4 s idle
  enemy_2008_flking: (ab, e) => kitLeaderMisc('enemy_2008_flking', ab, e),   // “墓碑” · operators' ATK/DEF halved; periodic barrier
  enemy_2048_smgrd: (ab, e) => kitLeaderMisc('enemy_2048_smgrd', ab, e),     // “邪魔的利刃” · 国度 ASPD-down around it, ×2.5 inside
  enemy_2050_smsha: (ab, e) => kitLeaderMisc('enemy_2050_smsha', ab, e),     // 陷落雪祀 · cold + 3-target chain
  enemy_2052_smgia: (ab, e) => kitLeaderMisc('enemy_2052_smgia', ab, e),     // 纠缠藤蔓 · every 3rd attack stuns 15 s; fragile after terrain damage

  // --- multi-form leaders and other bounty (悬赏) targets
  enemy_1512_mcmstr: kitUglyThing,                                   // “巨大的丑东西” · melee ×3; KO ⇒ stun blast, fleeing 大祭司 (true HP loss/s)
  enemy_1516_jakill: kitWarden,                                      // 杰斯顿·威廉姆斯 · ranged arts + multi-stun ⇒ killer form (frees prisoners, armour piercing)
  enemy_1517_xi: kitXi,                                              // “自在” · cross arts, 破桎而出 barrier blast ⇒ form 2 (double hits, 2 crosses)
  enemy_1506_patrt: kitPatriot,                                      // 爱国者 (fork, SPA-CC) · 强化 all enemies, 4 hits ⇒ revive ⇒ 毁灭姿态 (spear, true pulse)
  enemy_1525_blkswb: kitMace,                                        // 锏 · 抵抗, DEF pen, 速杀 blink, AoE ⇒ form 2 (stealth, double hits, SP clear)
  enemy_1535_wlfmster: kitWolfLord,                                  // 扎罗 · −30 % damage, 溶血骇惧 ⇒ 远古威慑 rebirth ⇒ ranged double hits
  enemy_10081_mpplai: kitTranslator,                                 // 转译基底·α · damage cancelled; 4th phys / 4th arts hit or blocked ⇒ 2 s change ⇒ 寻仇者 / 特战术师 / 幽灵
  enemy_10144_xdelk_2: kitElk,                                       // 乌顶巨角卢鲁 · 角力对决 charge on its blocker (push fails ⇒ damage + stun)
  // 圆仔 · PRTS 天赋 "无法攻击/被阻挡；受到来源于正面的物理和法术伤害-80%；自身始终朝向我方干员数量最多的方向" (no attack: applyWay
  // NONE; its 倒走 / 【炫耀】 is "仅用于演出，无额外效果"): unblockable, faces the bigger crowd, front damage −80 %
  enemy_2085_skzjxd: (ab) => [unblockable(), frontGuard(T(ab, 'Weakness.damage_resistance') ?? 0, faceCrowd)],
  enemy_2085_skzjxd_2: (ab) => [unblockable(), frontGuard(T(ab, 'Weakness.damage_resistance') ?? 0, faceCrowd)], // (鸭爵 strategy) same
  // 失衡 (pushed / pulled by operators)
  enemy_1328_cbjedi: (ab) => {                                       // 弧光锋卫 · bleeds while in its 失衡 state
    // PRTS 修正 "失衡移动时持续受到真实伤害", 天赋 "处于失衡状态时，每0.066s受到400点无来源真实持续伤害" (data unbalanced_bleed.damage /
    // .interval; 伤害分类: 弧光锋卫失衡状态下的自残伤害 is BUFF damage): damage, not a 流失 (player report D1 audit) — every `interval`
    // s for as long as the state lasts (battle/displacement.js _unbalance: a push's 位移时间, a pull's force window even
    // after the 急停 or with no movement). Until 0.2.2 one hit in proportion to the tiles moved [ASSUMED], from the position jump.
    const v = T(ab, 'unbalanced_bleed.damage') ?? 0;
    const iv = stepOf('unbalanced_bleed.interval', T(ab, 'unbalanced_bleed.interval') ?? 0, 0.066);
    // (fork) fx: the client's enemy_cbjedi_bleed (CheckEnemyUnbalanced) keeps cbjedi_blood (weedy_skill_03_buff) on it while
    // it is unbalanced; display only (snapshot fxs)
    return [{
      tick(b, e, a, dt) {
        if (!(v > 0 && iv > 0) || !unbalancedNow(b, e)) { a.bleed = 0; return; }
        a.bleed = (a.bleed ?? 0) + dt;
        let guard = 0;
        while (a.bleed >= iv - 1e-9 && e.alive && guard++ < STEP_PER_TICK) { // loop-cap: stepOf unbalanced_bleed.interval
          a.bleed -= iv;
          b.dealDamage(null, e, { ...periodicDamage(v), tags: ['dot', 'periodic', 'unbalanced'] });
        }
      },
    }, fxWhile('enemy_cbjedi_bleed', unbalancedNow)];
  },
  enemy_10112_ymgds: (ab) => [unbalanced((b, e) => {                 // 冒失的小弟 · stunned after being unbalanced
    const st = T(ab, 'StunAfterUnbalance.stun') ?? 0;
    if (st > 0) b.applyStatus(e, 'stun', { duration: st, source: null });
  })],
  enemy_10138_xdsnow: (ab) => [unbalanced((b, e, a) => {             // 雪孩子 · pushed / pulled into high ground ⇒ hitWall.value damage (where its slide stops)
    const dx = e.x - a.lx, dy = e.y - a.ly, d = hypot(dx, dy);
    if (!(d > 0)) return;
    const r = Math.round(e.y + (dy / d) * 0.6), c = Math.round(e.x + (dx / d) * 0.6);
    if (b.grid.isLow(r, c) && b.grid.groundPassable(r, c)) return;   // stopped by nothing: no collision
    b.fx('explode', { x: e.x, y: e.y, r: 0.4, kind: 'wallHit', id: e.id });
    // (fork) fx: the client's enemy_xdsnow_t[wall] plays enemy_xdsnow_die_01 on it at a high-ground hit while unbalanced,
    // then not again for its [cd] buff's 5 s; display only (snapshot fxs; the damage above keeps its own rule)
    if (!(b.time < (a.fxCd ?? -Infinity))) { a.fxCd = b.time + XDSNOW_WALL_CD; b.fxState(e, 'enemy_xdsnow_t[wall]', true, { dur: ONE_SHOT_FX }); }
    hurt(b, null, e, T(ab, 'hitWall.value') ?? 0, 'true', { tags: ['wallHit'] });
  }, { atEnd: true })],
  // 拥霜羽兽 · PRTS 天赋 "不会攻击飞行单位"; unbalanced once ⇒ 失去蛋的模式 "不进行普通攻击，不可阻挡，移动速度最终提升至200%" (until
  // 0.1.3 it kept its ranged attack without the egg and stood for each attack clip — ai.js attackStand —, and shot the 炎佑 dragon)
  enemy_10141_xdpeng_2: (ab) => [noAirTargets(), unbalanced((b, e, a) => {
    if (a.done) return;
    a.done = true;
    castSlot(b, e, ab.sk.switch);   // losing the egg is its `switch` skill (display only)
    e.profile.noAttack = true;
    b.addBuff(e, { key: 'ab:noEgg', persist: true, visible: true, flags: { unblockable: true }, mods: { moveMul: 1 + (T(ab, 'speed.move_speed') ?? 0) } });
  })],
});
