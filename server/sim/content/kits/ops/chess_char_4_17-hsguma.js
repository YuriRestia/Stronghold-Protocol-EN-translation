// server/sim/content/kits/ops/chess_char_4_17-hsguma.js — 星熊 (char_136_hsguma) kit, tier 4.
// Conventions of the tier-4 kits: ../shared/tier4.js; kit contract and rules: ../README.md.

import { AURA, num, tbb, whileDeployed, pulse, toggleBuff, isSel, alt, withDefaults } from '../shared/tier4.js';
import { byEnemyDamage } from '../shared/tier1.js';
import { absoluteRangeKeys } from '../../../targeting.js';

// ChannelingMeleeAttack triggerDelta (fx index skills.skchr_hsguma_3 abilities[0]). The skill blackboard has no
// atk_scale: each tick is 100 % of her current ATK. The live prefab ([uc]skills skchr_hsguma_3, ChannelingMeleeAttack;
// CN client 2026-12-12) and GameAssembly: AbilityStandard._DoCast waits OnWaitForPreDelay once, then cuts, and while
// CheckAnotherSpell holds waits OnWaitForTriggerDelta (WaitForFixedSeconds `_triggerDelta` 1.0) and cuts again, never the
// pre-delay twice. get_preDelay = min(animScale × cooldown, animScale × `_preDelay` 0.4) with animScale capped at
// `_maxAnimScale` 1: 0.4 s whatever her attack speed. CheckAnotherSpell: another cut only while m_duration (blackboard
// `duration`) − (now − cast start) > `_postDelayChecker` 0.8 — cuts at 0.4, 1.4 … 24.4 s of a 25 s skill.
const S3_PRE = 0.4;
const S3_INTERVAL = 1;
const S3_LAST = 0.8;
// 前方一格, authored facing RIGHT. Her 1-1 grid also contains her own tile; the skill text does not, and rangeId is
// null. rangeExtend is not applied: the skill's selector range is a PhysicsRange with `_extendable` 0. Ground only: its
// selector has `_targetMotion` 1 (WALK_ONLY), enemy side, no target cap.
const SAW_FRONT = [[0, 1]];

function sawTargets(battle, unit) {
  const keys = absoluteRangeKeys(SAW_FRONT, unit.tileR, unit.tileC, unit.dir, 0);
  return battle.enemiesInKeys(keys, unit, { canHitFly: false });
}

export default withDefaults({
  // ===== 星熊 (protector) S2 荆棘 (passive) — DEF +13 %, answers every enemy damage instance with 65 % ATK phys on its source; talents
  //       S1 战意 (TAKE_DAMAGE: DEF/ATK up); S3 力之锯 (ATK/DEF up; every 1 s, 100 % ATK phys to ground enemies on the
  //       one tile in front — the channel replaces her attacks); module PRO-X (护身符): DEF +20 % while blocking
  chess_char_4_17_a: (bb, chess, def) => {
    const t0 = tbb(def, 0), t1 = tbb(def, 1);
    const tb = def.traitBb || {};
    const S2 = isSel(def, 'skchr_hsguma_2');
    return {
      skills: alt(def, {
        skchr_hsguma_1: () => ({ kind: 'duration', mods: { defPct: num(bb.def), atkPct: num(bb.atk) } }),
        skchr_hsguma_3: () => ({
          kind: 'duration',
          mods: { atkPct: num(bb.atk), defPct: num(bb.def) },
          // The channel is the attack (ChannelingMeleeAttack). attackOverride applies noAttack only while it is active.
          attack: { noAttack: true },
          onStart({ battle, unit }) {
            unit.mem.hsgumaSaw = { t: 0, next: S3_PRE, dur: unit.skill.duration, broken: false };
            battle.fx('overclock', { x: unit.x, y: unit.y, id: unit.id });
          },
          onTick({ battle, unit, dt }) {
            const s = unit.mem.hsgumaSaw;
            if (!s || s.broken) return;
            // A stun / freeze / sleep leaves Character.States.CombatState, whose OnExit calls the combat ability's
            // InterruptIfNot: the channel ends. Its cooldown is m_duration (the skill's 25 s, ChannelingMeleeAttack
            // get_cooldown), restarted when the cast finishes (Ability.UpdateCooldownWhenFinish) and cleared only within
            // half a frame of its end (EasyToStartAbility._CheckNeedResetCooldown, HALF_FRAME): no cut for the rest of S3.
            if (!unit.canAct) { s.broken = true; return; }
            s.t += dt;
            while (s.t + 1e-9 >= s.next) { // loop-cap: one cut per `_triggerDelta`, at most dur / 1 of them
              for (const e of sawTargets(battle, unit)) {
                if (!e.alive) continue;
                battle.dealDamage(unit, e, { amount: unit.s.atk, type: 'phys', isSkill: true, tags: ['skill', 'hsguma:s3'] });
              }
              if (!(s.dur - s.next > S3_LAST + 1e-9)) { s.next = Infinity; break; }
              s.next += S3_INTERVAL;
            }
          },
          onEnd({ unit }) { unit.mem.hsgumaSaw = null; },
        }),
      }),
      skill: { kind: 'passive', mods: { defPct: num(bb.def) } },
      talents: [
        { install(battle, unit) {
          // PRTS 星熊: unqualified damage block, including true damage; HP loss skips injury effects.
          battle.addBuff(unit, { key: 'hsguma:armor', persist: true, allowDead: true, injury(c) {
            if (c.block(num(t0.prob, 0.25))) battle.fx('block', { x: unit.x, y: unit.y, id: unit.id });
          } });
        } },
        { install(battle, unit) { // 特种作战策略: 重装 allies DEF +6 %
          whileDeployed(battle, unit, AURA, () => { for (const a of battle.allies(unit.ownerId)) if (a.def?.profession === 'TANK') pulse(battle, a, 'hsguma:def', { defPct: num(t1.def, 0.06) }); });
        } },
      ],
      install(battle, unit) {
        const bd = num(tb.def, 0); // module PRO-X: 阻挡敌人时防御力+20%
        if (bd) whileDeployed(battle, unit, 0.1, () => toggleBuff(battle, unit, 'hsguma:module', unit.blocking.length > 0, { defPct: bd }));
        if (!S2) return;
        // PRTS 伤判效果: inverse damage still observes an instance cancelled by dodge/block.
        battle.addBuff(unit, { key: 'hsguma:thorns', persist: true, allowDead: true, observeInjury(c) {
          const src = c.source;
          if (!unit.alive || !byEnemyDamage(c) || !src.alive) return;
          battle.dealDamage({ source: unit, target: src, amount: unit.s.atk * num(bb.atk_scale, 0.65),
            type: 'phys', dodgeMode: 'ignore', ignoreSelect: true, isSkill: true, tags: ['counter'] });
          battle.fx('thorns', { x: unit.x, y: unit.y, id: unit.id });
        } });
      },
    };
  },
});
