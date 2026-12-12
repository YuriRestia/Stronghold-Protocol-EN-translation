// server/sim/content/kits/ops/op-morphs.js — 莫菲丝 (char_4152_morphs) 自选 operator kit: 6★ 塑灵术师 (术师).
// An owned-6★ pick of the tier-5 and tier-6 自选 slots. (fork) Upstream's kit (sganggs/Stronghold-Protocol dev, round
// 109), fielded on the default version since its operator tables moved to CN 2.8.01 (tools/versions/act2autochess.mjs).
// Kit contract: ../README.md ("How to add an operator (自选)").
//
// Soulcaster reach (summon on a knock-out, the cap, attacking an enemy her summon blocks) uses the same battle APIs as
// 死芒 (op-necras.js: setExtraRange, spawnToken, a 0.1 s queue). That file is not modified.
//
// Sources: backups units.char_4152_morphs forms 2/1/4/0, 2/60/7/1, 2/60/7/3 (skills, talents, SOC-X 低语时光
// uniequip_002_morphs) and tokens.token_10073_morphs_ghost (卡尔顿: melee arts, block 1, no skill). Full potential is
// already the form blackboard (owner decision 2026-10-07). (fork, 2026-12-12) Rebuilt against the live CN client (the
// 2026-12-12 bundles): config/buff_template_holder (morphs_* templates, cited as `tpl <key>` below) and
// charpack/char_4152_morphs (buff blackboards). 噩梦 is a kit-local buff, not a new STATUS.

import { isHpLoss, reserveTransfer } from '../../../attack.js';
import { absoluteRangeKeys } from '../../../targeting.js';
import { bodyInRange } from '../../../body.js';
import { COLS } from '../../../constants.js';
import { num, talentBb, traitBb, skillRec, up } from '../shared/tier1.js';

const CHAR = 'char_4152_morphs';
const S1 = 'skchr_morphs_1';
const S2 = 'skchr_morphs_2';
const S3 = 'skchr_morphs_3';
/** 卡尔顿. Exported so a test can name the token without a second literal. */
export const GHOST = 'token_10073_morphs_ghost';
/**
 * The summon queue: every summon, rebirth and S3 opening summon adds a stack to tpl morphs_t_1[spawn_token] on her
 * (blackboard `interval` 0.1, ON_BUFF_TRIGGER): each trigger takes one stack — below the cap it casts SpawnToken, at the
 * cap UpgradeToken (one more stack on a 卡尔顿).
 */
const QUEUE_EVERY = 0.1;
/** tpl morphs_s_2[nightmare_listener] ON_BUFF_FINISH: AOEDamage `_radius` 1 around the woken enemy. */
const WAKE_RADIUS = 1;
/**
 * 碰碰撞圆舞曲's target: tpl morphs_t_2 emits through the 卡尔顿's own ability MorphsGhostDeadSelector (`_useAbilityFromOther`,
 * `_abilityOwner` BUFF_OWNER; pkgrps/btl_pfb_tokens_6 token_10073_morphs_ghost): its range `_rangeId` x-1 (range_table:
 * the 13 tiles within 2 steps), enemies ground and air (`_targetMotion` 3), `_postFilter` RANDOM, one target; the
 * projectile hits that target alone (projectile_chr_morphs_ghost_dead `_maxHitNum` 1). The talent's `range_radius` is read
 * by no morphs template.
 */
const CRASH_RANGE = Object.freeze([[2, 0], [1, -1], [1, 0], [1, 1], [0, -2], [0, -1], [0, 0], [0, 1], [0, 2], [-1, -1], [-1, 0],
  [-1, 1], [-2, 0]]);
/**
 * S3's splash: projectile_chr_morphs_s3_logic hits through two CircleRange selectors on CircleCollider2D `m_Radius` 1.5
 * ([uc]projectiles bundle), enemies (ground and air) and her allies but herself, by collider overlap: an enemy by its
 * 0.1 collider (foesInColliderRadius), a 卡尔顿 by its own CircleCollider2D `m_Radius` 0.25 (token_10073_morphs_ghost).
 */
const S3_SPLASH_RADIUS = 1.5;
const GHOST_COLLIDER = 0.25;
const STACK_KEY = 'morphs:stack';
/** A 卡尔顿's stacks of morphs_t_1[upgrade]: STACK, maxStackCnt 1 [src: CN charpack char_4152_morphs BuffData maxStackCnt]. */
export const MAX_STACKS = 1;
const CRASH_KEY = 'morphs:crash';

const bbOf = (chess, id) => skillRec(chess, id)?.bb ?? {};
const tileKey = (r, c) => r * COLS + c;
const stateOf = (unit) => unit.mem.morphs ?? (unit.mem.morphs = { queue: [], ghosts: [], s1: 0, timer: null });
const ghostsUp = (unit) => stateOf(unit).ghosts.filter((g) => up(g));
const ownRange = (unit) => new Set(absoluteRangeKeys(unit.liveRangeGrid ?? unit.rangeGrid ?? [[0, 0]], unit.tileR, unit.tileC, unit.dir, 0));
const nightKey = (unit) => `morphs:nightmare:${unit.id}`;
const isNight = (e) => !!e?.buffs?.some((b) => typeof b.key === 'string' && b.key.startsWith('morphs:nightmare'));
const s2On = (unit) => !!(unit.skill && unit.skill.id === S2 && unit.skill.active && up(unit));
const s3On = (unit) => !!(unit.skill && unit.skill.id === S3 && unit.skill.active && up(unit));

export default {
  [CHAR]: (bb, chess) => {
    const t0 = talentBb(chess, 0);
    const t2 = talentBb(chess, 1);
    const traitScale = num(traitBb(chess).atk_scale, 1);
    const b1 = bbOf(chess, S1);
    const b2 = bbOf(chess, S2);
    const b3 = bbOf(chess, S3);
    const s3 = skillRec(chess, S3);
    const baseCap = num(t0.max_token_cnt, 4);
    const blockPer = num(t0.block_cnt, 1);

    /** Cap while a skill that raises it is running. Existing summons stay when the skill ends. */
    const capOf = (unit) => {
      let n = baseCap;
      const sk = unit.skill;
      if (sk && sk.active && sk.id === S2) n += num(b2['talent@skill_token_cnt_add']);
      if (sk && sk.active && sk.id === S3) n += num(b3['talent@skill_token_cnt_add']);
      return n;
    };

    /** Free low melee tiles of her own attack range, enemy tiles first (the 死芒 selector). */
    const spawnTiles = (battle, unit, avoid = null) => {
      const keys = ownRange(unit);
      const free = [];
      const withEnemy = [];
      for (const k of keys) {
        if (avoid != null && k === avoid) continue;
        const r = Math.floor(k / COLS);
        const c = k % COLS;
        if (!battle.grid.inRect(r, c) || battle.isReservedTile(r, c) || !battle.grid.canStand(r, c, { ranged: false })) continue;
        free.push([r, c]);
        if (battle.enemies.some((e) => e.alive && !e.hidden && Math.round(e.y) === r && Math.round(e.x) === c)) withEnemy.push([r, c]);
      }
      return withEnemy.length ? withEnemy : free;
    };
    // `anyRange`: tpl morphs_s_2[nightmare] assigns the sleeper's tile with `_ignoreRangeCheck` true; the knock-out and
    // rebirth tiles (tpl morphs_t_1[enemy] / [token_dead]) keep the range check
    const tileOk = (battle, unit, r, c, anyRange = false) => Number.isInteger(r) && Number.isInteger(c) && battle.grid.inRect(r, c)
      && (anyRange || ownRange(unit).has(tileKey(r, c))) && !battle.isReservedTile(r, c) && battle.grid.canStand(r, c, { ranged: false });

    const makeGhost = (battle, unit, r, c) => {
      const g = battle.spawnToken(unit, GHOST, r, c, { dir: unit.dir, anySource: true });
      if (!g) return null;
      stateOf(unit).ghosts.push(g);
      battle.fx('summon', { x: g.x, y: g.y, id: g.id, src: unit.id });
      return g;
    };

    /**
     * Write a 卡尔顿's stack count: block +block_cnt a stack (tpl morphs_t_1[self] feeds block_cnt to TryUpgradeToken).
     * (fork) Display: the buff carries the client's key with the count as its `look` (b.snap fxs [buff, null, n]) — the
     * 卡尔顿's body effect token_10073_morphs_ghost_01 swaps to _02 / _03 by the stack count of morphs_t_1[upgrade]
     * (SwitchableMultiEffectByBuffStackCnt on that prefab, CN btl_pfb_fx_token_3; render/vfx/talentfx.js stackVariant).
     */
    const setStacks = (battle, g, n) => {
      g.mem.morphsStacks = Math.max(0, n);
      if (g.mem.morphsStacks > 0) {
        battle.addBuff(g, {
          key: STACK_KEY, mods: { blockCnt: g.mem.morphsStacks * blockPer }, persist: true, allowDead: true, refresh: 'replace', tags: ['talent'],
          fx: 'morphs_t_1[upgrade]', fxLook: g.mem.morphsStacks,
        });
      } else if (g.findBuff(STACK_KEY)) battle.removeBuff(g, STACK_KEY);
    };

    /**
     * UpgradeToken: one more stack (tpl morphs_t_1[upgrade]) on a 卡尔顿 — it heals to full (HealViaMaxHpRatio, buff
     * blackboard hp_ratio 1, charpack), blocks block_cnt more and hits once more per attack (tpl morphs_ghost_t_1[combo]).
     * Which 卡尔顿 (TryUpgradeToken's NecromancerUpgradeTokenSelector, `_necromancerUpgradeFilterType` MORPHS; GameAssembly
     * OnPostFilter 0xA81930, comparer 0xA82950, _GetTriggerTilePriority 0xA81DE0): the candidates are shuffled
     * (IBattleRandom.Shuffle, only when there are 2 or more), then stable-sorted by the fewest stacks of `_stackBuffKey`
     * morphs_t_1[upgrade], then by the queued job's tile (_GetTriggerTile, the tile queue): on it first, Manhattan 1 from it
     * next, anywhere else (or no tile) last.
     * (fork, 2026-12-12) At most one stack: the buff is `overrideType` STACK with `maxStackCnt` 1 (all three
     * morphs_t_1[upgrade] BuffData in CN charpack char_4152_morphs; nothing in her templates or prefab raises it —
     * OverrideGroup.SetMaxStackCnt has no caller in her kit), and Entity.GetBuffStackCount reads that group's count
     * (BuffContainer.TryGetFirstBuffStackCount, GameAssembly 0x737BC0). An upgrade on a 卡尔顿 that already has its stack
     * still heals it to full: BuffContainer.NewBuff runs Buff.OnStart (the template's ON_BUFF_START heal) before
     * OverrideGroup._DoAddInternal merges the new buff (GameAssembly 0x6DB390). So its body effect never reaches _03.
     */
    const stackOne = (battle, unit, hint = null) => {
      const list = ghostsUp(unit);
      if (!list.length) return false;
      const near = (g) => {
        if (!hint) return 2;
        const d = Math.abs(g.tileR - hint[0]) + Math.abs(g.tileC - hint[1]);
        return d === 0 ? 0 : d === 1 ? 1 : 2;
      };
      const order = list.length > 1 ? battle.rng.shuffle(list.slice()) : list.slice();
      // Array.prototype.sort is stable, as the client's StableBubbleSort
      const g = order.sort((a, b) => (a.mem.morphsStacks ?? 0) - (b.mem.morphsStacks ?? 0) || near(a) - near(b))[0];
      setStacks(battle, g, Math.min(MAX_STACKS, (g.mem.morphsStacks ?? 0) + 1));
      battle.heal(unit, g, g.s.maxHp, { ignoreHealFree: true, silent: true });
      return true;
    };

    /**
     * One queued summon (tpl morphs_t_1[spawn_token]): below the cap a 卡尔顿 on the job's tile (else a free one), at
     * the cap a stack (UpgradeToken) — a rebirth or an S3 extra summon too. Below the cap with no free tile: nothing.
     */
    const step = (battle, unit) => {
      const st = stateOf(unit);
      if (!up(unit)) { st.queue.length = 0; return; }
      if (!st.queue.length) return;
      const job = st.queue.shift();
      if (ghostsUp(unit).length < capOf(unit)) {
        let tile = job.hint && tileOk(battle, unit, job.hint[0], job.hint[1], !!job.anyRange) ? job.hint : null;
        if (!tile) {
          const opts = spawnTiles(battle, unit);
          tile = opts.length ? battle.rng.pick(opts) : null;
        }
        if (tile) makeGhost(battle, unit, tile[0], tile[1]);
        return;
      }
      stackOne(battle, unit, job.hint ?? null);
    };
    const queue = (battle, unit, job) => {
      const st = stateOf(unit);
      st.queue.push(job);
      if (st.timer) return;
      st.timer = battle.every(QUEUE_EVERY, (b, sc) => {
        if (!up(unit) || !st.queue.length) { st.queue.length = 0; sc.cancel(); st.timer = null; return; }
        step(b, unit);
      }, { owner: unit });
    };

    /**
     * 碰碰撞圆舞曲 (tpl morphs_t_2: per layer, EmitProjectileUseAbilitySelector MorphsGhostDeadSelector → tpl
     * morphs_t_2[damage]): one random enemy of CRASH_RANGE around the 卡尔顿's tile, by the engine's tile-range rule (an
     * enemy's 0.1 collider), sleepers included (PRTS 备注 below). The crash does not refresh a crash already on that enemy
     * (不可叠加).
     */
    const crash = (battle, unit, ghost) => {
      const scale = num(t2.damage_scale);
      const every = num(t2.interval, 0.1);
      const dur = num(t2.damage_duration, 0.5);
      if (!(scale > 0) || !(dur > 0)) return;
      const keys = absoluteRangeKeys(CRASH_RANGE, ghost.tileR, ghost.tileC, ghost.dir, 0);
      const foes = battle.enemiesInKeys(keys, ghost, { canHitFly: true, hitSleep: true });
      if (!foes.length) return;
      const e = battle.rng.pick(foes);
      if (!e) return;
      // (fork) display: the client fires projectile_chr_morphs_ghost_dead from the 卡尔顿 at that enemy (EmitProjectile, the
      // template's own action, whether or not its damage stacks) — render/vfx/skills.js FX_BINDINGS skchr_morphs_* `fan`
      battle.fx('ghostCrash', { x: ghost.x, y: ghost.y, id: unit.id, from: ghost.id, targets: [e.id], skill: 'morphs:crash' });
      if (e.findBuff(CRASH_KEY)) return;
      battle.addBuff(e, {
        key: CRASH_KEY, source: unit, duration: dur, interval: every, refresh: 'keep', tags: ['talent'],
        onTick: ({ battle: btl, unit: tgt }) => {
          if (!tgt.alive || !up(unit)) return;
          // PRTS 备注 「随机撞击…产生的伤害为法术普通伤害，来源于莫菲丝，可以伤害沉睡单位」 (round 109: it reached a sleeper only while
          // her profile had hitSleep)
          btl.dealDamage(unit, tgt, { amount: unit.s.atk * scale, type: 'arts', ignoreSleep: true, tags: ['talent', 'morphs:crash'] });
        },
      });
    };

    /**
     * The wake (tpl morphs_s_2[nightmare_listener]): attack@wake_atk_scale × the ATK she had while S2 ran (wake_cached_atk,
     * refreshed while she is in that mode), arts, radius WAKE_RADIUS around the woken enemy.
     */
    const wakeSplash = (battle, unit, enemy, atk) => {
      const scale = num(b2['attack@wake_atk_scale']);
      if (!(scale > 0)) return;
      const amount = num(atk, unit.s.atk) * scale;
      for (const e of battle.foesInRadius(enemy.x, enemy.y, WAKE_RADIUS, true)) {
        if (e.alive) battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:wake'] });
      }
      battle.fx('aoe', { x: enemy.x, y: enemy.y, radius: WAKE_RADIUS, id: unit.id, skill: 'morphs:wake' });
    };

    /**
     * 噩梦 (tpl morphs_s_2[nightmare], checked every 0.1 s while S2 runs — any 沉睡 enemy, whoever slept it): the marker
     * tracks the sleep; its entry queues one extra 卡尔顿 on that enemy's tile, out of her range too (`anyRange`). Skill end
     * removes the marker only.
     */
    const syncNight = (battle, unit, enemy, duration, entered) => {
      if (!enemy?.alive || !(duration > 0)) return;
      const key = nightKey(unit);
      const prev = enemy.buffs.find((x) => x.key === key && x.source === unit);
      if (prev) {
        prev.timeLeft = Math.max(prev.timeLeft, duration);
        prev.duration = Math.max(prev.duration, duration);
        return;
      }
      battle.addBuff(enemy, {
        key, source: unit, duration, refresh: 'keep', flags: { sleep: true, noBlock: true }, tags: ['skill'], data: { atk: unit.s.atk },
        onExpire: ({ battle: btl, unit: tgt, buff }) => {
          if (!tgt?.alive || !up(unit)) return;
          wakeSplash(btl, unit, tgt, buff?.data?.atk);
        },
      });
      if (entered) queue(battle, unit, { kind: 'summon', hint: [Math.round(enemy.y), Math.round(enemy.x)], anyRange: true });
    };

    const mineGhost = (unit, src) => !!src && stateOf(unit).ghosts.includes(src);

    return {
      skills: {
        [S1]: {
          // Charged: data maxChargeTime 2. One charge per cast (skills.js activate).
          kind: 'charges',
          onStart({ battle, unit }) {
            // tpl morphs_s_1[atk_scale]: base_atk_scale × (1 + extra_atk_scale × stacks), then every stack of
            // morphs_s_1_stack[atk_scale] is finished (FinishBuffsById) — later knock-outs count for the next cast
            const st = stateOf(unit);
            const stacks = st.s1;
            st.s1 = 0;
            const scale = num(b1.base_atk_scale) * (1 + num(b1.extra_atk_scale) * stacks);
            if (!(scale > 0)) return;
            const amount = unit.s.atk * scale;
            const keys = new Set(unit.rangeKeys ?? []);
            const prof = { ...unit.profile, hitSleep: true };
            for (const e of battle.enemiesInKeys([...keys], unit, prof)) {
              battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s1'] });
            }
            for (const g of ghostsUp(unit)) {
              if (keys.has(tileKey(g.tileR, g.tileC))) {
                battle.dealDamage(unit, g, { amount, type: 'arts', isSkill: true, tags: ['skill', 'morphs:s1'] });
              }
            }
          },
        },
        [S2]: {
          kind: 'duration',
          mods: { atkPct: num(b2.atk), aspd: num(b2.attack_speed) },
          // acquireTargets slices before beforeAttack. 99 lets the kit keep 噩梦 first, then cut to attack@max_target.
          targeting: { maxTargets: 99 },
          onStart({ battle, unit }) {
            unit.profile.hitSleep = true;
            // tpl morphs_s_2[nightmare] (0.1 s trigger): a 沉睡 enemy becomes 噩梦 at the first check, a sleep already
            // on it at the cast included, and that entry summons
            for (const e of battle.enemies) {
              if (!e.alive) continue;
              const sl = e.findBuff('sleep');
              if (sl) syncNight(battle, unit, e, sl.timeLeft, true);
            }
          },
          onEnd({ battle, unit }) {
            unit.profile.hitSleep = false;
            const key = nightKey(unit);
            for (const e of battle.enemies) {
              const marker = e.buffs?.find((x) => x.key === key && x.source === unit);
              if (marker) battle.removeBuff(e, marker);
            }
          },
        },
        [S3]: {
          kind: 'duration',
          mods: { atkPct: num(b3.atk) },
          targeting: {
            rangeGrid: s3?.rangeGrid ?? null,
            maxTargets: Math.max(1, Math.floor(num(b3['attack@max_target'], 2))),
          },
          attack: {
            atkScale: num(b3['attack@atk_scale'], 1),
            maxTargets: Math.max(1, Math.floor(num(b3['attack@max_target'], 2))),
            dmgType: 'arts',
            onHit({ battle, unit, target }) {
              const scale = num(b3['attack@splash_atk_scale']);
              if (!(scale > 0) || !target) return;
              const amount = unit.s.atk * scale;
              const reach = S3_SPLASH_RADIUS + GHOST_COLLIDER;
              const r2 = reach * reach + 1e-9;
              for (const e of battle.foesInColliderRadius(target.x, target.y, S3_SPLASH_RADIUS)) {
                if (e !== target && e.alive) {
                  battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s3splash'] });
                }
              }
              for (const g of ghostsUp(unit)) {
                const dx = g.x - target.x;
                const dy = g.y - target.y;
                if (dx * dx + dy * dy <= r2) {
                  battle.dealDamage(unit, g, { amount, type: 'arts', isSkill: true, tags: ['skill', 'morphs:s3splash'] });
                }
              }
            },
          },
          onStart({ battle, unit }) {
            // 「技能期间……可以攻击沉睡的敌人」: only while S3 runs (S2 does the same with its own cast)
            unit.profile.hitSleep = true;
            // tpl morphs_s_3[spawn]: spawn_cnt_start stacks of the summon queue (one 卡尔顿 per 0.1 s, a stack at the cap)
            const n = Math.max(0, Math.floor(num(b3.spawn_cnt_start)));
            for (let i = 0; i < n; i++) queue(battle, unit, { kind: 'summon' });
          },
          onEnd({ unit }) { unit.profile.hitSleep = false; },
        },
      },
      talents: [
        { install(battle, unit) {
          // T1: an enemy knocked out on her own attack range (anyone's kill; stealth is not consulted).
          battle.on('death', (ctx) => {
            const e = ctx.unit;
            if (!e || e.side !== 'enemy' || ctx.reason !== 'killed' || !up(unit)) return;
            if (!bodyInRange(e, ownRange(unit))) return;
            queue(battle, unit, { kind: 'summon', hint: [Math.round(e.y), Math.round(e.x)] });
          }, { owner: unit });
          /**
           * One fallen layer of a 卡尔顿 (its knock-out, or a stack it lost instead): tpl morphs_t_1[token_dead] — S3 running:
           * talent@skill_spawn_prob for one more queued summon (no tile given); killed by this 莫菲丝 herself (IfTargetEqual
           * BUFF_SOURCE / MAIN_TARGET or MODIFIER_SOURCE, so not another 莫菲丝 and not a sourceless hit): spawn_prob_morphs,
           * else spawn_prob, for a rebirth queued on its tile; tpl morphs_s_1_token[check]: +1 S1 stack; tpl morphs_t_2: the
           * crash.
           */
          const fallen = (g, killer) => {
            if (unit.skill?.id === S1) {
              const max = num(b1.max_stack_cnt, 5);
              stateOf(unit).s1 = Math.min(max, stateOf(unit).s1 + 1);
            }
            if (s3On(unit)) {
              const extra = num(b3['talent@skill_spawn_prob']);
              if (extra >= 1 || (extra > 0 && battle.rng.chance(extra))) queue(battle, unit, { kind: 'extra' });
            }
            const p = killer === unit ? num(t0.spawn_prob_morphs, 1) : num(t0.spawn_prob);
            if (p >= 1 || (p > 0 && battle.rng.chance(p))) queue(battle, unit, { kind: 'rebirth', hint: [g.tileR, g.tileC] });
            crash(battle, unit, g);
          };
          // 卡尔顿 knocked out: every layer it still had falls (tpl morphs_t_1[token_dead] loops 1 + its upgrade stacks)
          battle.on('death', (ctx) => {
            const g = ctx.unit;
            if (!g || !mineGhost(unit, g) || ctx.reason !== 'killed' || !up(unit)) return;
            const layers = 1 + (g.mem.morphsStacks ?? 0);
            for (let i = 0; i < layers; i++) fallen(g, ctx.killer);
          }, { owner: unit });
          // A lethal hit on a stacked 卡尔顿 (tpl morphs_ghost_t_1[guard], ON_TAKE_DAMAGE, damage ≥ its HP): cancelled, one
          // stack goes, it heals to full; that layer falls (the same graphs run on ON_TAKE_DAMAGE)
          battle.on('fatal', (ctx) => {
            const g = ctx.unit;
            if (ctx.prevented || !g || !mineGhost(unit, g) || !((g.mem.morphsStacks ?? 0) > 0) || !up(unit)) return;
            ctx.prevented = true;
            setStacks(battle, g, g.mem.morphsStacks - 1);
            g.hp = g.s.maxHp;
            fallen(g, ctx.credit ?? ctx.source ?? null);
          }, { owner: unit, priority: 5 });
          // Summons leave with her (塑灵术师). Retreat is not a knock-out, so it does not rebirth.
          battle.on('death', (ctx) => {
            if (ctx.unit !== unit) return;
            const st = stateOf(unit);
            st.queue.length = 0;
            for (const g of ghostsUp(unit)) battle.retreat(g, { reason: 'expired', permanent: true });
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        // S1's 「可以攻击沉睡的敌人」 is the skill's own damage (PRTS 备注 「携带此技能时，自身由技能直接或间接输出的伤害均可以伤害
        // 沉睡的单位」): its onStart reaches sleepers, her normal attacks do not (round 109: they did while S1 was selected).
        // S3's sits inside 「技能期间」 and is set by its onStart / onEnd.
        const blockedKeys = () => {
          if (!up(unit)) return [];
          const keys = [];
          for (const g of ghostsUp(unit)) {
            for (const e of g.blocking) {
              if (e.alive && e.blockedBy === g) keys.push(tileKey(Math.round(e.y), Math.round(e.x)));
            }
          }
          return [...new Set(keys)].sort((a, b) => a - b);
        };
        if (unit.skill?.id === S1 || unit.skill?.id === S2) {
          unit.skill.addTriggerRange(() => [{ keys: blockedKeys(), profile: unit.profile }], { attackOnly: true });
        }
        // tpl morphs_ghost_t_1[combo]: each attack a stacked 卡尔顿 casts on a target hits it once more per stack
        // (AdvancedApplyDamage MAGICAL, applyWay MELEE, attackType NORMAL, atk_scale — the token carries none: 1)
        battle.on('attack', (ctx) => {
          const g = ctx.attacker;
          if (!g || !mineGhost(unit, g) || !g.alive || ctx.isSkill) return;
          const n = g.mem.morphsStacks ?? 0;
          if (!(n > 0)) return;
          for (const t of ctx.targets ?? []) {
            for (let i = 0; i < n && t.alive; i++) battle.dealDamage(g, t, { amount: g.s.atk, type: 'arts', tags: ['talent', 'morphs:combo'] });
          }
        }, { owner: unit });
        // tpl morphs_s_2[nightmare_listener]: wake_cached_atk follows her ATK while S2 runs
        battle.on('tick', () => {
          if (!s2On(unit)) return;
          const key = nightKey(unit);
          for (const e of battle.enemies) {
            const mk = e.alive && e.buffs?.find((x) => x.key === key && x.source === unit);
            if (mk) mk.data.atk = unit.s.atk;
          }
        }, { owner: unit });
        battle.on('tick', () => {
          if (!up(unit)) return;
          const uniq = blockedKeys();
          const cur = unit.extraRangeKeys ?? [];
          if (uniq.length === cur.length && uniq.every((k, i) => k === cur[i])) return;
          battle.setExtraRange(unit, uniq.length ? uniq : null);
        }, { owner: unit });
        // SOC-X: damage vs an enemy a 卡尔顿 of hers blocks × atk_scale. T2 pen is her later hits, not the 卡尔顿's.
        battle.on('hit', (ctx) => {
          if (ctx.source !== unit || !ctx.target || ctx.target.side !== 'enemy') return;
          if (traitScale !== 1 && ctx.target.blockedBy && mineGhost(unit, ctx.target.blockedBy)) ctx.dmg.amount *= traitScale;
          const stacks = ctx.target.mem.morphsPen?.[unit.id] ?? 0;
          const per = num(t2.pen_per_stack);
          if (stacks > 0 && per > 0) ctx.dmg.resIgnoreFlat = (ctx.dmg.resIgnoreFlat ?? 0) + stacks * per;
        }, { owner: unit });
        battle.on('damaged', (c) => {
          const src = c.source;
          if (!src || !c.target || c.target.side !== 'enemy' || !(c.amount > 0) || !c.dmg) return;
          if (c.type === 'element' || isHpLoss(c.dmg)) return;
          if (mineGhost(unit, src)) {
            const max = num(t2['morphs_t_2[penetrate].max_stack_cnt'], 18);
            if (max > 0) {
              const mem = c.target.mem.morphsPen ?? (c.target.mem.morphsPen = {});
              mem[unit.id] = Math.min(max, (mem[unit.id] ?? 0) + 1);
            }
          }
          if (!s2On(unit)) return;
          if (src !== unit && !mineGhost(unit, src)) return;
          if (c.type !== 'phys' && c.type !== 'arts') return;
          const p = num(b2['attack@sleep_prob']);
          const dur = num(b2['attack@sleep']);
          if (!(p > 0) || !(dur > 0) || !c.target.alive) return;
          if (p < 1 && !battle.rng.chance(p)) return;
          battle.applyStatus(c.target, 'sleep', { duration: dur, source: unit });
        }, { owner: unit });
        battle.on('statusApplied', (c) => {
          if (!s2On(unit) || c.status !== 'sleep' || c.target?.side !== 'enemy') return;
          const sl = c.target.findBuff('sleep');
          syncNight(battle, unit, c.target, sl ? sl.timeLeft : c.duration, !!c.entered);
        }, { owner: unit });
        // S2: 噩梦 first, then the engine order, cut to attack@max_target. Priority -100 runs after other rewrites.
        battle.on('beforeAttack', (ctx) => {
          if (ctx.attacker !== unit || !s2On(unit)) return;
          const max = Math.max(1, Math.floor(num(b2['attack@max_target'], 4)));
          const night = [];
          const rest = [];
          for (const t of ctx.targets ?? []) (isNight(t) ? night : rest).push(t);
          ctx.targets = night.concat(rest).slice(0, max);
        }, { owner: unit, priority: -100 });
        // S3: 90% of the phys / arts HP she would lose moves to the lowest-HP 卡尔顿. No 卡尔顿 ⇒ she takes it all.
        const share = num(b3.damage_morphs_resistance);
        const ghostScale = num(b3.damage_ghost_scale);
        if (share > 0) {
          battle.on('hpDamage', (ctx) => {
            if (ctx.target !== unit || !s3On(unit) || !(ctx.amount > 0)) return;
            const type = ctx.dmg?.type;
            if (type !== 'phys' && type !== 'arts') return;
            if (ctx.dmg?.tags?.includes('morphs:transfer')) return;
            const list = ghostsUp(unit);
            if (!list.length) return;
            const g = list.slice().sort((a, b) => a.hp - b.hp || a.deploySeq - b.deploySeq)[0];
            // tpl morphs_s_3[transfer_damage]: FixedValueDamage PURE, damage_ghost_scale × the damage, `_noSourceDamage`
            // true — so no kill credit (a 卡尔顿 it knocks out rolls spawn_prob, not spawn_prob_morphs)
            reserveTransfer(ctx, share, 'morphs:transfer', (amount, tags) => {
              const dealt = ghostScale > 0 ? amount * (ghostScale / share) : amount;
              battle.dealHPLose({
                source: null, credit: null, target: g, amount: dealt, type: 'true', origin: ctx.dmg,
                tags: [...tags, 'morphs:transfer'],
              });
            });
          }, { owner: unit, priority: -2000 });
        }
      },
    };
  },
};
