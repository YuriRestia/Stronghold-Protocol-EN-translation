// server/sim/content/kits/ops/chess_char_5_09-cetsyr.js — 魔王 (char_4134_cetsyr) kit, tier 5 (hidden).
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import { COLS } from '../../../constants.js';
import { rotateOffset } from '../../../dir.js';
import { AURA_IV, AURA_DUR, num, talent, traitBb, skillGrid, isOp, leaderOf, whileOn, selectedId, lazySkills } from '../shared/tier5.js';
import { canTargetEnemy } from '../../../targeting.js';
import { inspireStat } from '../shared/version.js';
import { hypot, sin, cos } from '../../../detmath.js';

/** 魔王 T1 微尘: collision radius of one mote (PRTS 备注 0.4); orbit radius / speed come from the talent bb. */
const MOTE_HIT_RADIUS = 0.4;
/**
 * Mote speed after S2, °/s: the skchr_cetsyr_2 prefab's buff blackboard `default_rotate_spd` 1.0, which tpl cetsyr_s_2
 * ON_BUFF_FINISH writes into the talent ability's dynamic_spd (CN client 2026-12-12). A deployment builds the character
 * anew (Character._BuildAtInternal → _AssignData → _AssignTalents → BasicTalent.AssignData → Ability.SetData), which
 * brings the talent's own value back.
 */
const S2_AFTER_SPD = 1;

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 魔王 — bard (trait: 生命回复速度 +10 % ATK on the allies in range, professions.js bardRegen). S3 编织重构现世 (30 s):
  // skill range, trait 65 %, motes never vanish, other allies in range get 鼓舞 = +65 % of her max HP, HP of everyone in
  // range is equalised every 2 s.
  // T1 过往尘埃: 3 motes orbit her; one colliding with an operator vanishes and gives it ×1.5 of her trait for 6 s, then
  // respawns after 6 s.
  // T2 魔王残响: allies take −10 % damage from Sarkaz enemies. Module (elite): ≥2 other ops in range → ATK +8 %.
  // 第二期上半 and 第一期 sell her as this chess with all three skills selectable (round 107 kit audit: S1 / S2 were on the
  // generic spec). S1 往昔萦绕身旁 (AUTO, 持续时间无限; SP_FULL as the tier-4 kit: a bard never attacks, so DEFAULT would
  // never fire): trait → attack@atk_to_hp_recovery_ratio, and vanished motes respawn after talent_cool_down s.
  // S2 明日渺远不及 (35 s): 「“微尘”上限+3，立刻获得6枚“微尘”，“微尘”旋转半径扩大，攻击范围内所有其他友方单位获得相当于魔王65%攻击力的
  // 鼓舞效果，“微尘”不再碰撞友方干员，“微尘”碰撞敌方单位时造成相当于魔王攻击力220%的真实伤害，并使目标束缚3秒」: cnt + 3 motes, all of
  // them out at the cast, orbit outside_radius; a mote meeting an enemy (canTargetEnemy, flyers too) vanishes, deals atk_scale
  // × ATK true damage and binds unmoveable_duration s, then respawns after the talent cooldown (tpl cetsyr_s_2 ON_BUFF_START
  // rewrites the mote ability's next_projectile_key, cnt, final_radius, default_radius, dynamic_spd and atk_scale, never its
  // cooldown; only S1's cetsyr_s_1[trigger_talent] writes cooldown ← talent_cool_down — client 2026-12-12);
  // 鼓舞 = shared/version.js inspireStat (strongest source, after the target's own multipliers). S2's dynamic_spd 0.9 is a
  // speed, not a factor: cetsyr_s_2 writes it into the talent ability "1" (its blackboard is the talent's: cnt, cooldown,
  // dynamic_spd 30 …), whose projectiles' RotateAroundMovement.Init reads aroundSpeed = blackboard dynamic_spd (else the
  // prefab `_aroundSpeed`) and turns aroundSpeed × dt degrees per step — 30°/s normally, 0.9°/s under S2 (its projectile's
  // own fallback is 0.01), then S2_AFTER_SPD. At its end the normal cap returns with the motes back soonest.
  // S3's 「“微尘”不再消失」 holds while S3 runs only.
  chess_char_5_09_a: (bb, chess, def) => {
    const t0 = talent(chess, 0), t1 = talent(chess, 1), tb = traitBb(chess), tm = talent(chess, -1);
    const sid = selectedId(chess, def);
    const S1 = sid === 'skchr_cetsyr_1', S2 = sid === 'skchr_cetsyr_2', S3 = !sid || sid === 'skchr_cetsyr_3';
    const baseRatio = num(tb['attack@atk_to_hp_recovery_ratio'], 0.1);
    const skillRatio = num(bb['attack@atk_to_hp_recovery_ratio'], baseRatio);
    const inspire = num(bb.max_hp);
    const shareIv = Math.max(0.1, num(bb['attack@cetsyr_s_3[cal_hp_ratio].interval'], 2));
    // S3 鼓舞 (+inspire × her max HP): shared/version.js inspireStat — after the ally's own HP multipliers, strongest source,
    // never on a 吟游者 (mem.noInspire; round 107 kit audit: a raw hpFlat that an ally's HP% scaled again, bards included)
    const inspireAll = (battle, unit) => {
      if (!(inspire > 0)) return;
      const hp = unit.s.maxHp * inspire;
      for (const a of battle.alliesInGrid(unit)) if (a !== unit) inspireStat(battle, a, hp, unit, 'hp');
    };
    const s3 = {
      kind: 'duration',
      targeting: skillGrid(chess, def) ? { rangeGrid: skillGrid(chess, def) } : undefined,
      onStart({ battle, unit }) {
        if (unit.profile) unit.profile.auraRatio = skillRatio;
        unit.mem.shareAcc = 0;
        unit.mem.inspireAcc = 0;
        inspireAll(battle, unit);
        battle.fx('healAoe', { x: unit.x, y: unit.y, id: unit.id, r: 2.5 });
      },
      onTick({ battle, unit, dt }) {
        unit.mem.inspireAcc += dt;
        if (unit.mem.inspireAcc >= AURA_IV) { unit.mem.inspireAcc = 0; inspireAll(battle, unit); }
        unit.mem.shareAcc += dt;
        if (unit.mem.shareAcc < shareIv - 1e-9) return;
        unit.mem.shareAcc -= shareIv;
        const group = battle.alliesInGrid(unit).filter((a) => a.alive && a.kind !== 'device');
        let hp = 0, max = 0;
        for (const a of group) { hp += a.hp; max += a.s.maxHp; }
        if (!(max > 0) || group.length < 2) return;
        const ratio = hp / max;
        for (const a of group) a.hp = Math.max(1, Math.min(a.s.maxHp, a.s.maxHp * ratio));
        battle.fx('hpShare', { x: unit.x, y: unit.y, id: unit.id, ratio: Math.round(ratio * 1000) / 1000 });
      },
      onEnd({ unit }) {
        if (unit.profile) unit.profile.auraRatio = baseRatio;
      },
    };
    return {
      skills: lazySkills({
        skchr_cetsyr_1: () => ({
          kind: 'toggle', trigger: 'SP_FULL',
          onStart({ battle, unit }) { if (unit.profile) unit.profile.auraRatio = skillRatio; battle.fx('mote', { x: unit.x, y: unit.y, id: unit.id }); },
          onEnd({ unit }) { if (unit.profile) unit.profile.auraRatio = baseRatio; },
        }),
        skchr_cetsyr_2: () => ({
          kind: 'duration',
          onStart({ battle, unit }) {
            const n = Math.max(0, Math.floor(num(t0.cnt, 3))) + 3;
            unit.mem.cetsyrS2 = new Array(n).fill(0); // all out at the cast (立刻获得6枚)
            battle.fx('reweave', { x: unit.x, y: unit.y, id: unit.id, n });
          },
          onTick({ battle, unit }) {
            for (const a of battle.alliesInGrid(unit)) if (a !== unit) inspireStat(battle, a, unit.s.atk * num(bb['attack@atk'], 0.65), unit, 'atk');
          },
          onEnd({ unit }) { unit.mem.cetsyrS2End = true; },
        }),
        skchr_cetsyr_3: () => s3,
      }),
      skill: s3,
      talents: [
        { install(battle, unit) { // 过往尘埃: cnt motes orbit her (radius range_radius, dynamic_spd °/s, PRTS hit radius 0.4)
          const cnt = Math.max(0, Math.floor(num(t0.cnt, 3))), orbit = num(t0.range_radius, 1.15);
          const spd = (num(t0.dynamic_spd, 30) * Math.PI) / 180;
          // The angle accumulates (RotateAroundMovement: progress += aroundSpeed × dt, degrees, wrapped at 360), so a speed
          // change turns on from where the motes are. Speed: the talent's dynamic_spd; S2's own while it runs; after S2
          // its end writes S2_AFTER_SPD (default_rotate_spd) into the talent ability — nothing restores the talent's value.
          let rot = { ang: 0, last: 0, base: spd };
          const cd = num(t0.cooldown, 6), dur = num(t0.talent_duration, 6), mul = num(t0['attack@trait_mul'], 1.5);
          unit.mem.noInspire = true; // trait: 自身不受鼓舞影响 (another bard's 鼓舞 skips her)
          let motes = new Array(cnt).fill(0); // per orbit slot: the time its mote is back (vanished → respawn after cd)
          const reach = orbit + MOTE_HIT_RADIUS + 0.01;
          battle.on('deploy', (c) => {
            if (c.unit === unit) { motes = new Array(cnt).fill(0); unit.mem.cetsyrS2 = null; rot = { ang: 0, last: 0, base: spd }; }
          }, { owner: unit });
          const at = (k, n, r) => {
            const ang = rot.ang + (2 * Math.PI * k) / n;
            // the orbit turns with his direction: angle 0 = straight ahead, π/2 = his left hand
            const [fr, fc] = unit.fwd, [lr, lc] = rotateOffset(1, 0, unit.dir);
            return [unit.x + r * (fc * cos(ang) + lc * sin(ang)), unit.y + r * (fr * cos(ang) + lr * sin(ang))];
          };
          whileOn(battle, unit, AURA_IV, () => {
            const on = !!unit.skill?.active;
            const cdNow = S1 && on ? num(bb.talent_cool_down, cd) : cd; // S1: 重生速度加快
            if (unit.mem.cetsyrS2End) { // S2 over: back to the normal cap, the motes back soonest first
              unit.mem.cetsyrS2End = false;
              const back = (unit.mem.cetsyrS2 || []).slice().sort((x, y) => x - y);
              motes = new Array(cnt).fill(0).map((_, k) => back[k] ?? 0);
              unit.mem.cetsyrS2 = null;
              rot.base = (S2_AFTER_SPD * Math.PI) / 180;
            }
            const t = battle.time - num(unit.deployedAt);
            const s2 = S2 && on ? unit.mem.cetsyrS2 : null;
            const w = s2 ? (num(bb.dynamic_spd, 0.9) * Math.PI) / 180 : rot.base;
            rot.ang += w * Math.max(0, t - rot.last);
            rot.last = t;
            if (s2) { // S2: a wider orbit; motes meet enemies, never operators
              const r = num(bb.outside_radius, 2);
              const foes = battle.foesInRadius(unit.x, unit.y, r + MOTE_HIT_RADIUS + 0.01).filter((e) => e.alive && canTargetEnemy(unit, e, { canHitFly: true }));
              if (!foes.length) return;
              for (let k = 0; k < s2.length; k++) {
                if (s2[k] > battle.time + 1e-9) continue;
                const [mx, my] = at(k, s2.length, r);
                let hit = null, hd = Infinity;
                for (const e of foes) {
                  if (!e.alive) continue;
                  const d = hypot(e.x - mx, e.y - my);
                  if (d <= MOTE_HIT_RADIUS + 1e-9 && d < hd) { hd = d; hit = e; }
                }
                if (!hit) continue;
                s2[k] = battle.time + cdNow;
                battle.dealDamage(unit, hit, { amount: unit.s.atk * num(bb.atk_scale, 2.2), type: 'true', isSkill: true, tags: ['skill', 'mote'] });
                if (hit.alive) battle.applyStatus(hit, 'bind', { duration: num(bb.unmoveable_duration, 3), source: unit });
                battle.fx('mote', { x: hit.x, y: hit.y, id: hit.id, src: unit.id });   // (fork) src: render/vfx FX_BINDINGS
              }
              return;
            }
            if (!cnt) return;
            const keep = S3 && on; // S3: "微尘"不再消失
            // "微尘"碰撞友方干员: operators only; a mote never collides with an operator already under a mote effect
            const cands = battle.alliesInRadius(unit.x, unit.y, reach, null).filter((a) => a !== unit && isOp(a) && !a.findBuff('cetsyr:mote'));
            if (!cands.length) return;
            for (let k = 0; k < cnt; k++) {
              if (motes[k] > battle.time + 1e-9) continue;
              const [mx, my] = at(k, cnt, orbit);
              let hit = null, hd = Infinity;
              for (const a of cands) {
                if (a.findBuff('cetsyr:mote')) continue;
                const d = hypot(a.x - mx, a.y - my);
                if (d <= MOTE_HIT_RADIUS + 1e-9 && d < hd) { hd = d; hit = a; }
              }
              if (!hit) continue;
              battle.addBuff(hit, { key: 'cetsyr:mote', duration: dur, visible: true, data: { src: unit, mul } });
              if (!keep) motes[k] = battle.time + cdNow;
              battle.fx('mote', { x: hit.x, y: hit.y, id: hit.id, src: unit.id });   // (fork) src: render/vfx FX_BINDINGS
            }
          });
          // "受到魔王特性效果提升至1.5倍": his trait's 生命回复速度 on that operator (professions.js bardRegen hook)
          battle.on('bardRegen', (c) => {
            if (c.unit !== unit) return;
            const b = c.target.findBuff('cetsyr:mote');
            if (b) c.value *= num(b.data.mul, 1);
          }, { owner: unit });
        } },
        { install(battle, unit) { // 魔王残响
          const dr = num(t1.damage_resistance);
          if (!(dr > 0)) return;
          battle.on('hit', (c) => {
            if (!c.target || c.target.side !== 'ally' || !c.source || c.source.side !== 'enemy') return;
            if (!(c.source.def?.tags || []).includes('sarkaz') || leaderOf(battle, unit) !== unit) return;
            c.dmg.mul *= 1 - dr;
          }, { owner: unit });
        } },
      ],
      install(battle, unit) { // module: ≥ cnt other ops in the (base) range → ATK +8 %
        const atk = num(tm.atk), need = num(tm.cnt, 2);
        if (!chess?.isGolden || !atk) return;
        whileOn(battle, unit, AURA_IV, () => {
          const keys = new Set(unit.baseRangeKeys || []);
          let n = 0;
          for (const a of battle.allies()) if (a !== unit && isOp(a) && keys.has(a.tileR * COLS + a.tileC)) n++;
          if (n >= need) battle.addBuff(unit, { key: 'cetsyr:module', duration: AURA_DUR, mods: { atkPct: atk } });
        });
      },
    };
  },
};
