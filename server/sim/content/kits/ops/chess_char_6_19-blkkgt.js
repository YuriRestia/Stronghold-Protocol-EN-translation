// server/sim/content/kits/ops/chess_char_6_19-blkkgt.js — 锏 (char_4116_blkkgt) kit, tier 6.
// Conventions of the tier-6 kits: ../shared/tier6.js; kit contract and rules: ../README.md.

import { absoluteRangeKeys, sortEnemyTargets, canTargetEnemy } from '../../../targeting.js';
import { num, tbb, textCount, live, ANY, enemiesIn, instantKind, pullToward } from '../shared/tier6.js';

// ------------------------------------------------------------------------------------------------------------------
// 锏 chess_char_6_19 (剑豪) — S3 归于宁静; “天生的武者”; 活着的传奇; module “过往的注脚”
// S2 and S3 are never cast with nobody to hit (castIf): the client's skill prefabs (battle/prefabs/[uc]skills,
// skchr_blkkgt_2 / skchr_blkkgt_3) set `_useTriggerInManualMode` 1 and `_checkHasTargetBeforeDoCast` 1 with a SkillTrigger
// of `_minTargetNum` 1 — on a ground selector for S2 (`_targetMotion` 1), a ground-or-air one for S3 (3) — so 第三期's
// official charId rows ALWAYS (engine SP_FULL) wait for a target as 第二期's SKILL_RANGE does.

// (fork) S3's End clip: its length in s [src: data/assets.json chars.char_4116_blkkgt spine animations.Skill_3_End
// 1.567 — the same in her outfit's skeleton], and when its finisher hits: 12 of the client's logic steps after the
// attack starts. The client steps its battle by Unity's fixed timestep, 0.0333333 s (CN globalgamemanagers
// TimeManager `Fixed Timestep`; Torappu FIXED_DELTA_TIME_FP from Time.fixedDeltaTime); the clip's OnAttack sits at
// frame 10 of 30, 0.33333334 s (spine hits.Skill_3_End, rounded there to 0.333), which 10 steps (0.333333 s) fall short
// of, so it fires on step 11, handed out after that step's objects ticked (BattleController.OnTick →
// SpineAnimatorBatchUpdater.FlushPose → SpineAnimator.DrainSpineEventQueue, after ObjectManager.OnFixedUpdate); the
// EndAttack projectile it creates (projectile_chr_blkkgt_s3[end], AttachToTarget `_immediatelyReach` 1) reaches and
// hits in its first tick, the next step, as ObjectManager.OnFixedUpdate ticks only the objects that existed when the
// step began [src: CN GameAssembly.dll ObjectManager.OnFixedUpdate RVA 0x95B5B0, AttachToTarget.OnTick RVA 0xE33B30
// / DoCheckReachedInternal RVA 0xE33550, BattleController.OnTick RVA 0x662D60]. 12 × 0.0333333 = 0.4 s: the user's
// reference footage shows the hit 24 frames (60 fps) after she reappears; at 0.333 it struck before her swing.
const STEP = 0.0333333, END_HIT = 12 * STEP, END_CLIP = 1.567;
// (fork, 2026-12-13) S3's dash lasts its Damage ability, a MultiMeleeAttack whose `_timeMode` is FROM_ANIMATION: it runs
// the whole Skill_3_Loop clip, 3.167 s (frame 95 of 30, 3.16666667 s), which 95 client steps (3.1666635 s) fall short of,
// so it ends on step 96 — 3.2 s, as the user's reference footage shows (192 frames at 60 fps from her vanishing to her
// reappearing). The blackboard's `d_hit_interval` is only the gap between its slashes (MultiMeleeAttack.DoSetData reads
// `hit_interval` into m_triggerDelta, `times` into m_additionalTimes), so the 10 slashes 0.3 s apart end at 2.7 s and the
// dash runs on to the clip's end [src: CN battle/prefabs/[uc]skills.ab skchr_blkkgt_3 Damage: _timeMode 1,
// _animKey Skill_3_Loop, _waitForAttackEvent 0, _triggerDelta 0, _additionalTimes 9; CN GameAssembly.dll
// AbstractAnimatedAbility.TimeMode (FROM_ANIMATION = 1), MultiMeleeAttack.DoSetData RVA 0xF83610 with its string
// literals `times` / `hit_interval`; data/assets.json chars.char_4116_blkkgt spine animations.Skill_3_Loop 3.167].
// Before, the dash lasted the slashes' 10 × 0.3 s = 3 s and she came back 0.2 s early.
const DASH = 96 * STEP;

function blkkgt(bb, chess, def) {
  const t0 = tbb(def, 0), t1 = tbb(def, 1), tb = def?.traitBb || {};
  const slashes = Math.max(1, textCount(def?.skill?.description, /总计(\d+)次/, 10, 'total-times'));
  const iv = Math.max(0.05, num(bb.d_hit_interval, 0.3)), pullIv = Math.max(0.1, num(bb.p_hit_interval, 1));
  const maxT = Math.max(1, Math.floor(num(bb.max_target, 1)));
  const skillGrid = def?.skill?.rangeGrid?.length ? def.skill.rangeGrid : null;
  // the skill range (x-1): her range while S3 runs — also for the finisher, since onEnd runs before the engine
  // removes the skill's range
  const skillKeys = (unit) => unit.rangeKeys || [];
  // S3 hits and pulls air units too — PRTS 锏 S3 备注 "※可对空。不会拖拽自身中心半径0.6708范围内的敌人" (her attacks and S1 /
  // S2 stay ground-only: "地面敌人"); the air units of the mode are 静态刚体, so the pull leaves them in place (Battle.pull)
  const victims = (battle, unit, keys = skillKeys(unit)) => {
    const c = battle.enemiesInKeys(keys, unit, { ...unit.profile, canHitFly: true, groundOnly: false });
    sortEnemyTargets(battle, unit, c, null);
    return c.slice(0, maxT);
  };
  /** S3's cast condition: an enemy (air too) of the range the slashes will take — the skill range as Battle._refreshRange
   *  builds it while S3 runs (her 攻击距离 bonus included), her own range for a record with no skill range. */
  const s3Ready = (battle, unit) => {
    const keys = skillGrid ? absoluteRangeKeys(skillGrid, unit.tileR, unit.tileC, unit.dir, unit.s.rangeExtend) : unit.rangeKeys;
    return battle.enemiesInKeys(keys, unit, { ...unit.profile, canHitFly: true, groundOnly: false }).length > 0;
  };
  /** S2's targets: the ground enemies of its front skill range she can select (its cast condition: one of them). */
  const s2Targets = (battle, unit) => battle.unitsInGrid(unit, skillGrid || [[0, 0], [0, 1]], { side: 'enemy' })
    .filter((e) => !e.isFlying && canTargetEnemy(unit, e, unit.profile));
  const slash = (battle, unit, scale, keys = skillKeys(unit), kind = 'slash') => {
    const v = victims(battle, unit, keys);
    if (v.length || kind === 'finale') battle.fx(kind, { x: unit.x, y: unit.y, id: unit.id, n: v.length });
    for (const e of v) battle.dealDamage(unit, e, { amount: unit.s.atk * scale, type: 'phys', isSkill: true, tags: ['skill', 'slash'] });
  };
  // "持续将敌人中等力度地拖拽至自身中心，之后…较大力地拖拽至自身": the official 力度 − 重量 pulls (PRTS 推与拉: the last one
  // aims at her own tile centre, the others at the usual 拉力起点 half a tile ahead; 急停 0.6708 around her)
  // (fork) each pull is the client's Pull ability (MultiRangedAttack, projectile_chr_blkkgt_s3 on every enemy it drags:
  // battle/prefabs/[uc]skills.ab skchr_blkkgt_3); its 'blkkgtPull' fx (display only) rings that projectile's hit sound
  // (official audio_data battle.ON_PROJECTILE_HIT.projectile_chr_blkkgt_s3); the finisher's pull is the 'finale'
  const pull = (battle, unit, force, last = false, keys = skillKeys(unit)) => {
    const list = enemiesIn(battle, unit, keys);
    for (const e of list) {
      if (last) pullToward(battle, unit, e, force); else battle.pullToFront(e, unit, force);
    }
    if (!last && list.length) battle.fx('blkkgtPull', { x: unit.x, y: unit.y, id: unit.id, n: list.length });
  };
  const skills = {
    // S1 纯粹的武力 (attack SP): the next attack hits up to max_target ground enemies of the 3×3 around her, each twice
    // (her trait) at atk_scale_s1 × ATK
    skchr_blkkgt_1: {
      kind: 'instant',
      attack: { atkScale: num(bb.atk_scale_s1, 1) },
      targeting: { maxTargets: Math.max(1, Math.floor(num(bb.max_target, 5))), ...(skillGrid ? { rangeGrid: skillGrid } : {}) },
    },
    // S2 无声的嘲笑 (attack SP, 2 charges): up to max_target ground enemies of the front skill range take 2 slashes
    // (3 when blocked) of dot_scale × ATK; the talent procs at 100 % meanwhile (skill active + bb.prob)
    skchr_blkkgt_2: {
      kind: instantKind(def),
      // Official row ALWAYS, but the cast needs a target (CastSkill `_checkHasTargetBeforeDoCast` 1, `_allowNoTarget` 0;
      // its SkillTrigger takes GROUND enemies only on the 1-4 — battle/prefabs/[uc]skills.ab skchr_blkkgt_2): ACTIVE_RANGE
      // on that grid checks a selectable enemy by her own ground-only profile (or one she blocks) every tick.
      ...(skillGrid ? { trigger: { rule: 'ACTIVE_RANGE', grid: skillGrid } } : {}),
      castIf: ({ battle, unit }) => s2Targets(battle, unit).length > 0,
      onStart({ battle, unit }) {
        const c = s2Targets(battle, unit);
        sortEnemyTargets(battle, unit, c, null);
        const v = c.slice(0, Math.max(1, Math.floor(num(bb.max_target, 5))));
        const nFree = Math.floor(num(bb['blkkgt_s_2[not_blocked].trig_cnt'], 2)), nBlocked = Math.floor(num(bb['blkkgt_s_2[blocked].trig_cnt'], 3));
        if (v.length) battle.fx('slash', { x: unit.x, y: unit.y, id: unit.id, n: v.length });
        for (const e of v) {
          const n = e.blockedBy ? nBlocked : nFree;
          // (fork) the official slashes on each (blkkgt_s_2[check_block] → blkkgt_skill_02_hit_2): the sim's hits are
          // instant, the glow shows a moment [ASSUMED 0.5 s] (b.snap fxs)
          battle.fxState(e, 'blkkgt_s_2[check_block]', true, { src: unit, dur: 0.5 });
          for (let i = 0; i < n && e.alive; i++) battle.dealDamage(unit, e, { amount: unit.s.atk * num(bb.dot_scale, 1), type: 'phys', isSkill: true, tags: ['skill', 'slash'] });
        }
      },
    },
  };
  // module 新合同: trait "攻击时无视敌人70点的防御力"; talent 活着的传奇 "攻击力+8%…地面敌人首次进入自身攻击范围时，使其战栗6秒"
  const penFlat = num(tb.def_penetrate_fixed), legendAtk = num(t1.atk), legendTremble = num(t1.not_combat);
  return {
    skills,
    install(battle, unit) {
      if (penFlat > 0 || legendAtk) battle.addBuff(unit, { key: 'blkkgt:contract', mods: { defIgnoreFlat: penFlat, atkPct: legendAtk }, persist: true, allowDead: true });
      // S3 slashes: 晕眩免疫, 冻结免疫 (PRTS 备注)
      battle.on('beforeStatus', (c) => {
        if (c.target === unit && unit.mem.dgb && (c.status === 'stun' || c.status === 'freeze')) c.cancel = true;
      }, { owner: unit });
      if (legendTremble > 0) {
        const seen = new WeakSet();
        battle.on('tick', () => {
          if (!live(unit)) return;
          for (const e of battle.enemiesInKeys(unit.rangeKeys, unit, ANY)) {
            if (e.isFlying || seen.has(e)) continue;
            seen.add(e);
            battle.applyStatus(e, 'tremble', { duration: legendTremble, source: unit });
          }
        }, { owner: unit });
      }
    },
    skill: {
      kind: 'duration',
      duration: DASH,
      ...(skillGrid ? { targeting: { rangeGrid: skillGrid } } : {}),
      // Official row ALWAYS, but the cast needs a target (CastSkill `_checkHasTargetBeforeDoCast` 1, `_allowNoTarget` 0;
      // its SkillTrigger takes ground and air enemies on the x-1, not extended — battle/prefabs/[uc]skills.ab
      // skchr_blkkgt_3): she waits with full SP for a selectable enemy on the x-1.
      ...(skillGrid ? { trigger: { rule: 'CUSTOM_RANGE', grid: skillGrid } } : {}),
      attack: { noAttack: true },
      castIf: ({ battle, unit }) => s3Ready(battle, unit),
      // PRTS 备注 "※多段斩击期间，自身获得无敌，晕眩免疫，冻结免疫": invulnerable while the slashes run (removed in onEnd,
      // before the finisher); stun / freeze refused by her `beforeStatus` hook (install) while `mem.dgb` is set
      onStart({ battle, unit }) {
        unit.mem.dgb = { n: 1, acc: 0, pacc: 0 };
        battle.addBuff(unit, { key: 'blkkgt:slashes', duration: DASH + 1, flags: { invulnerable: true }, visible: true, source: unit });
        // (fork) the dash starts (display only): the client's MultiAttack group — Damage (MultiMeleeAttack, additionalTimes 9:
        // all the slashes are ONE cast, its cast effects blkkgt_skill_03_start_01 / _02 from ON_CAST_START to ON_CAST_END)
        // and Pull — begins here whether or not an enemy is left to slash (battle/prefabs/[uc]skills.ab skchr_blkkgt_3;
        // the effects index's uses of node Damage); `dur` = the dash's time (DASH, the Loop clip)
        battle.fx('blkkgtDash', { x: unit.x, y: unit.y, id: unit.id, dur: DASH });
        slash(battle, unit, num(bb.d_atk_scale, 1));
      },
      onTick({ battle, unit, dt }) {
        const m = unit.mem.dgb;
        if (!m) return;
        m.acc += dt;
        m.pacc += dt;
        while (m.acc + 1e-9 >= iv && m.n < slashes) { m.acc -= iv; m.n++; slash(battle, unit, num(bb.d_atk_scale, 1)); } // loop-cap: interval floored and textCount total-times
        if (m.pacc + 1e-9 >= pullIv) { m.pacc -= pullIv; pull(battle, unit, num(bb.p_force)); }
      },
      onEnd({ battle, unit, reason }) {
        unit.mem.dgb = null;
        battle.removeBuff(unit, 'blkkgt:slashes');
        if (reason === 'death' || !unit.alive) return;
        // (fork, 2026-12-13) the finisher is the client's EndAttack, the last step of the skill's sequence (a RangedAttack
        // playing Skill_3_End: battle/prefabs/[uc]skills.ab skchr_blkkgt_3): it strikes at the clip's OnAttack and she
        // attacks again only once the clip is over [src: data/assets.json chars.char_4116_blkkgt spine
        // hits.Skill_3_End 0.333, animations.Skill_3_End 1.567; the clip at its own speed: unverified]. Before, the
        // finisher struck as the slashes ended and her next attack cut the End clip at once (the user's reference
        // footage: she reappears, sweeps, and the finisher's damage follows). It hits in the skill range she had (keys
        // kept: the engine takes the skill's range off after onEnd).
        const keys = [...skillKeys(unit)];
        unit.atkCd = Math.max(unit.atkCd || 0, END_CLIP);
        battle.after(END_HIT, () => {
          if (!live(unit)) return;
          unit.mem.dgbFinale = true; // the finisher is part of the skill (talent at 100 %, module +10 %)
          try { slash(battle, unit, num(bb.e_atk_scale_end, 1), keys, 'finale'); } finally { unit.mem.dgbFinale = false; }
          pull(battle, unit, num(bb.e_force), true, keys);
        }, { owner: unit });
      },
    },
    talents: [
      { install(battle, unit) { // 活着的传奇 → “天生的武者” → module (skill damage +10 %)
        const prob = num(t0.prob), sc = num(t0.atk_scale, 1), tr = num(t0.not_combat), pen = num(t1.def_penetrate), skillMul = num(tb.damage_scale, 1);
        battle.on('hit', (ctx) => {
          const t = ctx.target, d = ctx.dmg;
          if (ctx.source !== unit || !t || t.side !== 'enemy' || d.type === 'element') return;
          if (pen > 0 && t.findBuff('tremble')) d.defIgnorePct += pen;
          const p = unit.skill?.active || unit.mem.dgbFinale ? num(bb.prob, prob) : prob;
          if (p > 0 && (p >= 1 || battle.rng() < p)) {
            d.amount *= sc;
            if (tr > 0 && t.alive) battle.applyStatus(t, 'tremble', { duration: tr, source: unit });
          }
          if (skillMul > 1 && d.isSkill) d.mul *= skillMul;
        }, { owner: unit });
      } },
    ],
  };
}

export default {
  chess_char_6_19_a: blkkgt,
};
