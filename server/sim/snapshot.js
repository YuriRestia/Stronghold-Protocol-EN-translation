// server/sim/snapshot.js — compact serialization for clients (DESIGN §8.2).
//
// b.snap  = { fieldId, t, units: [[id, x, y, hp, maxHp, sp, spMax, flags, anim]], dp, killed, total, resolved }
//   (hp of a countdown summon — unit.countdown, content/tokens.js startCountdown — is maxHp × the share of its life left)
// UnitInfo = { id, kind, side, ownerId, summonerId?, defId, name, tier, golden, spine, avatar, x, y, facing, dir, maxHp, motion?, boss?, uid?,
//   form?, skillIndex?, ammoSkill?, moduleId?, items?, standInFor?, diy?, skin? }  (ammoSkill = an ally whose skill is an ammo
//   magazine: the HP bar shows its rounds as cells, b.snap `ammo`; standInFor = the replaced operator's charId of a 补位
//   stand-in; diy = a 自选 piece's pick { charId, skillIndex, uniEquipId } — defId is its slot, spine / avatar the operator's;
//   skin = the owning player's chosen skinId, docs/SKINS.md — the client draws that appearance instead of the operator's,
//   falling back to the default model when it is not installed;
//   form = the unit's current model form — an enemy's, content/enemies/helpers.js setForm:
//   掠海漂移体 'crawl', 暴鸰 'bombed', 转译基底·α's forms …; a 傀儡师 fighting as its 替身 'doll', professions.js — a view built
//   after the change, a field opened mid-battle, draws it: render/units.js FORMS)
//   dir = 'UP'|'RIGHT'|'DOWN'|'LEFT' (allies: the deploy direction, sim/dir.js); facing = its horizontal sign (±1).
//   items = an ally operator's equipped item ids (absent without any).
//   itemProgress? = [{uid,id,current,total}], display-only counters captured at prep end; not in b.snap tuples.
// flags bits & anim codes come from shared/constants.js (UF / ANIM); an enemy's stealth bit = its 隐匿 is on (not while it
// is blocked or revealed, nor in the seconds after a block before it hides again — targeting.js enemyStealthed), an
// ally's = 隐匿 / 迷彩 whatever it blocks.

import { UF, ANIM } from '../../shared/constants.js';
import { DIE_ANIM_TIME, ATTACK_ANIM_TIME, DEPLOY_ANIM_TIME, COLS } from './constants.js';
import { enemyStealthed } from './targeting.js';
import { STATUS } from './buffs.js';

const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;

/** Static per-unit info sent on spawn / in m.field. */
export function unitInfo(u) {
  const d = u.def || {};
  const interval = u.s?.interval;
  const atkInterval = Number.isFinite(interval) && interval > 0 ? Math.round(interval * 1000) / 1000 : undefined;
  // Seed from the first published value, before a later buff can change the interval.
  if (u._rateSent === undefined) u._rateSent = atkInterval;
  return {
    id: u.id,
    kind: u.kind,
    side: u.side,
    ownerId: u.ownerId ?? null,
    // (fork) the unit that summoned it (units.js ownerUnit), a summon only — the client plays its summoner's effects for
    // its summons on it (render/vfx/skillfx.js tokens, talentfx.js onSummons)
    ...(u.ownerUnit?.id != null ? { summonerId: u.ownerUnit.id } : null),
    defId: u.defId,
    name: u.name,
    tier: d.tier ?? (d.rank === 'BOSS' ? 3 : d.rank === 'ELITE' ? 2 : 1),
    golden: !!d.golden,
    // The unit's OWN attack interval in game seconds (units.js `s.interval`: bat × batPct × 100 / aspd, i.e. with the buffs
    // this record carries). The renderer stretches the attack clip over it (render/attackRate.js): without it a view started
    // from the operator's base-record guess and swung in slow motion until two attacks had been measured.
    atkInterval,
    spine: d.spine ?? d.charId ?? u.defId,
    // 皮肤 (docs/SKINS.md): the owning player's chosen skinId. `undefined` (not null) on purpose — JSON.stringify drops
    // it, so an install with no skins produces the exact same wire format as before and the §8.2 contract holds; the key
    // only appears where a skin is actually in play.
    skin: u.skin ?? undefined,
    // 召唤物皮肤 (docs/SKINS.md): the owner operator's charId, so a client can re-read the live public choice; display
    // only, absent for a non-token.
    ownerCharId: u.kind === 'token' && u.ownerUnit
      ? (u.ownerUnit.def?.loadout?.diy?.charId || u.ownerUnit.def?.charId || undefined) : undefined,
    avatar: d.avatar ?? d.charId ?? u.defId,
    ...(d.voice ? { voice: d.voice } : {}),
    x: r2(u.x),
    y: r2(u.y),
    facing: u.facing ?? 1,
    dir: u.dir ?? 'RIGHT',
    maxHp: Math.max(1, Math.round(u.s.maxHp)),
    motion: u.motion === 'FLY' ? 'FLY' : undefined,
    boss: u.isBoss ? true : undefined,
    // the unit's current model form (an enemy's content/enemies/helpers.js setForm, a 傀儡师's 替身 — render/units.js FORMS): a
    // view built mid-battle (fieldMeta — a watched teammate's field, 联防 observers, a reconnect) starts on that clip set
    form: typeof u.form === 'string' ? u.form : undefined,
    uid: u.uid ?? undefined,
    // DESIGN §16: the equipped skill's index (the renderer / audio pick that skill's Spine clip and sound)
    skillIndex: u.side === 'ally' && Number.isInteger(d.skill?.index) ? d.skill.index : undefined,
    // an ally whose skill is an ammo magazine: the renderer shows it as the segmented bar under the HP bar (b.snap `ammo`) and
    // draws no sustained skill aura for it — known from the unit's first appearance, before any snapshot or skill event
    ammoSkill: u.side === 'ally' && u.skill?.kind === 'ammo' ? true : undefined,
    // DESIGN §16: an elite ally's equipped module (uniEquipId | 'none'; display only — a teammate's unit in a shared
    // field shows its owner's module in the detail card)
    moduleId: u.side === 'ally' && d.golden && typeof d.loadout?.moduleId === 'string' ? d.loadout.moduleId : undefined,
    // an ally operator's equipped item ids (display: a 变形同构体 wearer counts for the bond it grants — the bond popup's
    // member list and the detail card's bond chips of a teammate's unit)
    items: u.side === 'ally' && u.kind === 'op' && Array.isArray(u.items) && u.items.length ? [...u.items] : undefined,
    itemProgress: u.itemProgress?.map(p => ({ ...p })),
    // 补位: the replaced operator's charId when the chess fights as its stand-in (spine / avatar are the stand-in's; the
    // detail card composes the stand-in record, shared/standIn.js standInRecord)
    standInFor: u.side === 'ally' && u.kind === 'op' && typeof d.standInFor === 'string' ? d.standInFor : undefined,
    // 自选: the pick of a DIY slot's piece (the detail card composes its record, shared/diy.js diyRecord)
    diy: u.side === 'ally' && u.kind === 'op' && d.diyFor && d.loadout?.diy ? { ...d.loadout.diy } : undefined,
    // 0.2.2: an ally operator's potential below 6 and its 练度 tier (a teammate's unit shows ITS owner's numbers; absent:
    // full potential, no 练度 — a stand-in, a prototype 自选 pick)
    potential: u.side === 'ally' && u.kind === 'op' && d.loadout?.potentialIsDefault === false ? d.loadout.potential : undefined,
    cultivate: u.side === 'ally' && u.kind === 'op' && Number.isInteger(u.cultivate) ? u.cultivate : undefined,
  };
}

/** Status flag bitmask. */
export function flagsOf(u) {
  const f = u.s.flags;
  let bits = 0;
  if (u.side === 'enemy' ? !!u.blockedBy : u.blocking.length > 0) bits |= UF.BLOCKED;
  if (f.stun && !f.freeze && !f.sleep && !f.exile) bits |= UF.STUNNED;
  if (f.freeze) bits |= UF.FROZEN;
  // 隐匿 or 迷彩 (buffs.js camou), shown the see-through way. An ally keeps it while blocking (targeting.js
  // canTargetAlly); an enemy's 隐匿 is off while it is blocked or revealed and until it hides again after a block (PRTS
  // 作战机制 §隐匿 "在被阻挡时开关会被关掉从而失去隐匿，阻挡状态解除后3s开关重新被开启"; targeting.js enemyStealthed): a
  // blocked 逐火 余烬 is drawn solid while the team beats it, and for 3 s after it slips away
  if (u.side === 'enemy' ? (f.stealth && enemyStealthed(u)) || f.camou : f.stealth || f.camou) bits |= UF.STEALTH;
  if (u.skill && u.skill.active && u.skill.kind !== 'passive') bits |= UF.SKILL;
  if (u.s.shield > 0 || u.buffs.some((b) => b.shieldHits > 0)) bits |= UF.SHIELD;
  if (f.invulnerable) bits |= UF.INVULN;
  if (f.cold) bits |= UF.COLD;
  if (f.sleep) bits |= UF.SLEEP;
  if (u.motion === 'FLY') bits |= UF.FLYING;
  if (u.side === 'ally' && f.liftoff) {
    bits |= UF.LIFTOFF;
    // a talent's 起飞 (凯尔希·思衡托, 司霆惊蛰) is a standing hover; a skill's (蒂比, 予愿安洁莉娜) flies up
    if (!u.buffs.some((b) => b.flags?.liftoff && !b.tags?.includes('talent'))) bits |= UF.LIFTOFF_LOW;
  }
  return bits;
}

/** Animation code. */
export function animOf(u, t) {
  if (!u.alive) return ANIM.DIE;
  if (u.s.flags.stun) return ANIM.STUN;
  if (t - u.deployedAt < DEPLOY_ANIM_TIME && u.side === 'ally') return ANIM.DEPLOY;
  if (t < (u.skillAnimUntil ?? -1)) return ANIM.SKILL;
  // the last attack that animates: 丰川祥子's targetless 持续攻击 counts as an attack (lastAttackAt) but plays no attack
  // clip (owner 2026-10-16) — ai.js performAttack keeps the one before it in `lastAnimAttackAt`
  const atkAt = u.quietAttack ? u.lastAnimAttackAt : u.lastAttackAt;
  if (t - atkAt < ATTACK_ANIM_TIME) return u.skill && u.skill.active && u.skill.kind !== 'passive' ? ANIM.SKILL : ANIM.ATTACK;
  // (fork) `moving` is set by the enemies' walk (ai.js) and by the Steam Knight ally token's stepToward
  // (content/steamKnight.js), the only ally that walks: both play their Move clip
  if (u.moving && !u.blockedBy) return ANIM.MOVE;
  return ANIM.IDLE;
}

/** Snapshot tuple for one unit. */
export function unitTuple(u, t) {
  const sk = u.skill;
  let spMax = sk && !sk.noSkill ? sk.spCost : 0;
  let sp = sk && !sk.noSkill ? sk.sp : 0;
  if (sk && sk.active && sk.isTimed) {
    // show remaining duration/ammo as a draining bar — ammo out of the activation's real total (base + bullets added:
    // 拉特兰, 逃犯引渡手续, refills; community report #35), so every bullet shortens it
    if (sk.kind === 'ammo') sp = spMax * (sk.ammoLeft / Math.max(1, sk.ammoMax || sk.ammo || 0, sk.ammoLeft));
    else if (Number.isFinite(sk.timeLeft) && sk.duration > 0) {
      if (spMax === 0) spMax = sk.duration;
      sp = spMax * (sk.timeLeft / sk.duration);
    }
  }
  // hp is rounded up (a living unit never shows 0) but never above the rounded max HP. A countdown summon (医疗探机, 海嗣 …:
  // content/tokens.js startCountdown) shows the share of its life left instead — its bar runs down like a timer and it
  // leaves when it is empty (community report of 2026-10-06; its HP itself never moves: 无敌, 禁疗)
  const maxHp = Math.max(1, Math.round(u.s.maxHp));
  const cd = u.alive ? u.countdown : null;
  const left = cd ? Math.max(0, Math.min(1, (cd.until - t) / Math.max(1e-9, cd.until - cd.from))) : 1;
  const hp = u.alive ? Math.min(Math.max(1, Math.ceil(cd ? maxHp * left : u.hp)), maxHp) : 0;
  return [u.id, r2(u.x), r2(u.y), hp, maxHp, r1(sp), spMax, flagsOf(u), animOf(u, t)];
}

/**
 * The optional HUD readouts of b.snap (events.js snapshot(); each only for a living, deployed, visible unit and only
 * when it has one). They ride beside the 9-field tuples — the tuple, and the SP fraction the ammo skill still puts in
 * it, stay as they are.
 *
 * `ammoView(u)` = `[rounds left, rounds in the magazine]` of a running ammo skill (whole numbers; the magazine is the
 * activation's real total — extra bullets and refills included — that unitTuple's SP fraction runs on): the segmented
 * yellow bar under the HP bar (隐现's S2 holds 14 rounds, skill_table skchr_inside_2 `attack@trigger_time`).
 */
export function ammoView(u) {
  const sk = u.skill;
  if (u.side !== 'ally' || !sk || !sk.active || sk.kind !== 'ammo') return null;
  const left = Math.max(0, Math.ceil(sk.ammoLeft - 1e-9));
  return [left, Math.max(1, Math.ceil((sk.ammoMax || sk.ammo || 0) - 1e-9), left)];
}

/** 琳琅诗怀雅's skill purse: zero is a balance; no purse is null. Display only. */
export function coinView(u) {
  const n = u.mem?.coins, max = u.skill?.bb?.sp;
  if (u.side !== 'ally' || !Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(max) || max < 1) return null;
  return [Math.min(n, max), max];
}

/**
 * `mysticView(u)` = `[stored attack energies, the trait's maximum]` of a 秘术师 (professions.js installMystic keeps the
 * count in `trait.stored` — the trait's storeEnergy adds one when the attack finds no target, releaseEnergy empties the
 * lot into the next one — and the cap is `profile.storeMax`: the trait's 最多3个, 4 for 深靛's MSC-X module, TUNE
 * mystic): the number under the HP bar. Zero is a count. Kits that keep a store of their own (维伊's 转置能量, 黑键's
 * elite energies) replace `storeEnergy` and never set `trait.stored`: no row. Display only.
 */
export function mysticView(u) {
  const n = u.trait?.stored, max = u.profile?.storeMax;
  if (u.side !== 'ally' || !Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(max) || max < 1) return null;
  return [Math.min(n, max), max];
}

/**
 * `wolfView(u)` = `[狼影 left, the talent's maximum]` of 伺夜's 狼群 pack (content/tokens.js wolfPack and the managed kit
 * chess_char_3_19-vigil.js keep the count in `mem.shadows` and the maximum in `mem.wolfCapacity`): the pips under the HP
 * bar. A pack in its 战术点形态 is not alive and shows nothing.
 */
export function wolfView(u) {
  const cap = u.mem?.wolfCapacity, n = u.mem?.shadows;
  if (u.side !== 'ally' || !(cap >= 1) || !Number.isFinite(n)) return null;
  const max = Math.round(cap);
  return [Math.max(0, Math.min(max, Math.round(n))), max];
}

/**
 * `signView(u)` = `[Sign left, max Sign]` of Typhon Mod V (content/modZ.js uniequip_fishv_typhon keeps the count in
 * `mem.typhonSign` and the cap in `mem.typhonSignMax`): the 2×4 pip grid at the bottom-left of her sprite. Omitted
 * when no combo partner grants any Sign (`max < 1`). Display only.
 */
export function signView(u) {
  const max = u.mem?.typhonSignMax, n = u.mem?.typhonSign;
  if (u.side !== 'ally' || !Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(n)) return null;
  return [Math.max(0, Math.min(max, n)), max];
}

/**
 * `extraSpView(u)` = `[[sp, spMax, state], ...]` for an ally with `unit.extraSkills` (e.g. Allied Steam Knight S2-S6):
 * `state` = 0 (charging), 1 (ready), 2 (overcharged), 3 (active/draining). Disabled, passive, and 0-SP idle skills
 * are omitted. Display only.
 */
export function extraSpView(u) {
  if (u.side !== 'ally' || !Array.isArray(u.extraSkills) || !u.extraSkills.length) return null;
  let out = null;
  for (const sk of u.extraSkills) {
    if (!sk || sk.noSkill || sk.disabled || sk.kind === 'passive') continue;
    let sp, spMax, state;
    if (sk.active && sk.isTimed) {
      state = 3;
      if (sk.kind === 'ammo') {
        spMax = sk.spCost || Math.max(1, sk.ammoMax || sk.ammo || 1);
        sp = spMax * (sk.ammoLeft / Math.max(1, sk.ammoMax || sk.ammo || 0, sk.ammoLeft));
      } else if (Number.isFinite(sk.timeLeft) && sk.duration > 0) {
        spMax = sk.spCost > 0 ? sk.spCost : sk.duration;
        sp = spMax * Math.max(0, Math.min(1, sk.timeLeft / sk.duration));
      } else {
        continue;
      }
    } else {
      const cost = sk.spCost;
      const oc = sk.overchargeCost;
      const max = oc > cost ? oc : cost;
      if (!(max > 0)) continue;
      spMax = max;
      sp = Math.max(0, Math.min(max, sk.sp));
      state = sk.overcharged ? 2 : (cost > 0 && sp >= cost - 1e-9 ? 1 : 0);
    }
    (out || (out = [])).push([r1(sp), r1(spMax), state]);
  }
  return out && out.length ? out : null;
}

/**
 * `negView(u)` = the share (0.01–1) of its cap that a unit's negative-HP pool holds, null without a pool: 斩业星熊's 我执
 * (kits/ops/op-hsgma2.js sets `unit.negFill`, the pool read when the snapshot is taken) — the red bar over the drained HP
 * bar. The pool itself, and the 1-HP floor she stands on, are the sim's and are not touched.
 */
export function negView(u) {
  if (typeof u.negFill !== 'function') return null;
  const v = u.negFill();
  return v > 0 ? Math.min(1, Math.max(0.01, r2(v))) : null;
}

/**
 * `statusView(u, t)` = `[[status, endsAt, duration, value], …]` of the catalogue statuses on a unit (buffs.js STATUS),
 * or null: the ring and the number on its status icons (render/units.js). Display only.
 *   * endsAt: the game time the status runs out (t + timeLeft), null when it does not run out; duration: the length the
 *     ring is drawn against (the buff's own, never shorter than what is left).
 *   * value: the strength of a "同名效果取最高" status (`valued`: 脆弱 0.3 = +30 % damage taken, 减速 0.5 = −50 % move speed,
 *     攻击速度降低 −30 …) or the stacks of 麻痹; null otherwise. Same-name statuses never add up: only the strongest runs,
 *     and weaker ones wait until it ends (Battle._applyValuedStatus) — so the icon shows the one in force, and the next one
 *     takes over the icon when it ends.
 * A status with neither an end nor a value is left out (the plain icon says it all).
 */
export function statusView(u, t) {
  let out = null;
  for (const b of u.buffs) {
    const key = b.status;
    if (!key || !b.visible || !STATUS[key]) continue;
    const ends = Number.isFinite(b.timeLeft) && b.timeLeft > 0;
    const tpl = STATUS[key];
    let value = null;
    if (tpl.palsy) value = Number.isFinite(b.stacks) ? b.stacks : null;
    else if (tpl.valued != null && Number.isFinite(b.data?.value)) value = b.data.value;
    if (!ends && value == null) continue;
    const row = [key, ends ? r2(t + b.timeLeft) : null, ends ? r2(Math.max(b.duration, b.timeLeft)) : null, value == null ? null : r2(value * 1000) / 1000];
    const prev = out && out.find((r) => r[0] === key);
    if (!prev) (out || (out = [])).push(row);
    // two buffs of one status (an `independent` one): the longest-running end, the strongest value
    else {
      if (row[1] == null || (prev[1] != null && row[1] > prev[1])) { prev[1] = row[1]; prev[2] = row[2]; }
      if (row[3] != null && (prev[3] == null || Math.abs(row[3]) > Math.abs(prev[3]))) prev[3] = row[3];
    }
  }
  return out;
}

/** `shieldView(u)` = the 屏障 a unit holds (HP it absorbs, u.s.shield), whole, or null without one: the barrier drawn over
 *  its HP bar (render/units.js). Display only. */
export function shieldView(u) {
  const v = u.s?.shield;
  return v > 0 && Number.isFinite(v) ? Math.ceil(v) : null;
}

/**
 * `layerView(u)` = the hit-negating 护盾 layers a unit holds (the sum of its buffs' shieldHits — 泥岩's 沃土予身), null
 * without any. Display only: render/vfx/talentfx.js shows the official effect of that many layers (mudrok_buff_03 / 02 /
 * 01_start).
 */
export function layerView(u) {
  let n = 0;
  for (const b of u.buffs) if (b.shieldHits > 0) n += b.shieldHits;
  return n >= 1 ? Math.min(999, Math.floor(n)) : null;
}

/**
 * `chargeView(u)` = `[charges stored, the skill's maximum]` of an ally whose skill stores charges (maxCharges > 1, 卡涅利安):
 * the 技能充能 the official sand armour shows (render/vfx/skillfx.js, the `[eff_cond]` buffs). Display only.
 */
export function chargeView(u) {
  const sk = u.skill;
  if (u.side !== 'ally' || !sk || sk.noSkill || !(sk.maxCharges > 1)) return null;
  return [Math.max(0, Math.min(sk.maxCharges, Math.floor(sk.charges || 0))), sk.maxCharges];
}

/**
 * (fork) `fxStateView(u)` = `[[buff, src, look], …]` — the official buffs whose lasting effects a unit carries now, by the
 * client's buff key (buff_template_holder; index.json uses' `buff`), or null: the moments the client never sees (a
 * condition the official buff graph checks every tick, a would-die, a kill …) that a kit models in the sim
 * (Battle.fxState, Battle.fxProbe — read here —, or a sim buff tagged `fx`). `src` is the unit whose skill or talent made it (null: the carrier
 * itself), `look` the official branch the kit reached (null: every effect of that buff) — render/vfx/skillfx.js plays
 * that buff's plan entries (skills.js STATE_BUFFS) on the carrier while the row lasts. Display only: no sim state reads
 * it, and the golden canon leaves it out. A state set in an earlier deployment of the unit (`seq`), or past its `until`
 * (battle time `t`), is not shown.
 */
export function fxStateView(u, t = 0) {
  let out = null;
  if (u.fxStates) {
    for (const [buff, s] of u.fxStates) {
      if (s.seq === u.deploySeq && !(t >= s.until)) (out || (out = [])).push([buff, s.src ?? null, s.look ?? null]);
    }
  }
  if (u.fxProbes) {
    for (const p of u.fxProbes) {
      const v = p.probe(u);
      if (v == null || v === false) continue;
      // (fork) the unit that gave it: the probe's src(u) (a summon's owner), else an object's { src, look? }; the carrier: null
      const obj = typeof v === 'object';
      const by = p.src ? p.src(u) : obj ? v.src : null;
      const src = (by && typeof by === 'object' ? by.id : by) ?? null;
      if (!(out && out.some((r) => r[0] === p.buff))) (out || (out = [])).push([p.buff, src === u.id ? null : src, v === true ? null : obj ? v.look ?? null : v]);
    }
  }
  for (const b of u.buffs) {
    if (typeof b.fx !== 'string' || !b.fx) continue;
    if (out && out.some((r) => r[0] === b.fx && r[1] === (b.fxSrc ?? null))) continue;
    (out || (out = [])).push([b.fx, b.fxSrc ?? null, b.fxLook ?? null]);
  }
  return out;
}

/**
 * `moteView(u)` = a unit's orbiting 「微尘」: `[count, wide]` (wide = the S2 半径扩大), null without a ring: 魔王's T1
 * 过往尘埃 (kits/ops/chess_char_4_25-cetsyr.js sets `unit.moteRing`, read when the snapshot is taken; at most three, six
 * while S2 runs) — display only: render/motes.js draws that many motes circling her, the sim's own mote logic (a mote
 * touching an operator, respawn after 6 s, S2 hitting enemies instead) is untouched.
 */
export function moteView(u) {
  if (typeof u.moteRing !== 'function') return null;
  const v = u.moteRing();
  if (!Array.isArray(v) || !Number.isFinite(v[0])) return null;
  const n = Math.max(0, Math.min(MOTE_MAX, Math.floor(v[0])));
  if (n <= 0) return null;
  return [n, v[1] ? 1 : 0];
}

/** Upper bound of the mote count a snapshot may carry (the sim's own caps: 3, six while S2 runs). */
export const MOTE_MAX = 9;

/**
 * (fork) `tileStackView(u)` = the stacks an ability of the unit keeps on field tiles: `[[row, col, n], …]` (n ≥ 1, at
 * most TILE_STACK_MAX rows, in the unit's own order), null without any. 圣聆初雪's T1 无垠的雪景: the 积雪 layers of each
 * snowed tile (kits/ops/chess_char_6_02-sbell2.js sets `unit.tileStacks`, a Map tile key → layers, read when the
 * snapshot is taken). Display only: render/vfx/tilefx.js plays on each tile the official ground effect its layer count
 * picks (the client's AttachListenerToTileAbility `_effectSettings`); no sim state reads it and the golden canon leaves
 * it out.
 */
export function tileStackView(u) {
  if (typeof u.tileStacks !== 'function') return null;
  const m = u.tileStacks();
  if (!m || !m.size) return null;
  let out = null;
  for (const [k, n] of m) {
    if (!(n >= 1) || !Number.isInteger(k)) continue;
    (out || (out = [])).push([(k / COLS) | 0, k % COLS, Math.floor(n)]);
    if (out.length >= TILE_STACK_MAX) break;
  }
  return out;
}

/** Upper bound of the tile rows one unit's `tiles` entry carries: every tile of the 19 × 21 field. */
export const TILE_STACK_MAX = 399;

/** Units included in a snapshot: deployed & visible, plus recently dead ones (DIE animation). */
export function snapshotUnits(units, t) {
  const out = [];
  for (const u of units) {
    if (u.hidden) continue;
    if (u.alive && u.deployed) out.push(unitTuple(u, t));
    else if (!u.alive && t - u.deathAt < DIE_ANIM_TIME && u.deathAt > -Infinity) out.push(unitTuple(u, t));
  }
  return out;
}
