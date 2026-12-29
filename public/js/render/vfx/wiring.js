// render/vfx/wiring.js — the battle's events → official effects, generated from index.json (DESIGN §33.12): every
// unit's normal attack (its mode `Default`, or the mode its skill switches to while the skill is on — the skill plan's
// `modeName`, else `S<n>` for skill n; a mode's facing variant for the unit's facing) casts its `cast` effects at their
// spawn location or FollowMountPoint's point on the unit (a point a BoneFollower keeps on a Spine bone — the muzzle, a
// Special point — where the model draws that bone, at the attack clip's strike frame for the strike: mounts.js), flies
// its projectile's own flying effect from the muzzle along the sim's flight (the sim's speed: the visual lands with the
// sim's damage; flight.js: the projectile class's own `_mainEffect`, a harpoon's rope stretched from the shooter to the
// head, the client's Paracurve arc and AmiyaS2 wobble), plays what the projectile puts on its target and the target's
// tile as it starts (`toTargetOnStart` / `toTileOnStart`: 溯光星源 S3's lightning) and the projectile's `onHit` at the
// target's HitPoint on arrival (`onReached` where it lands; a timer projectile's at the end of its life) with the
// attack's own hit rows (round 46 R12), the damage or heal the sim lands for it before the flight ends covered meanwhile
// (R3 / R9: `_expect`); a chain's bounces draw its lightning line between the targets (`chain`, R14); a melee
// attack's `hit` effects play when its damage lands; status loops (generic.status by the sim's status names) follow the
// unit's mount point while the status lasts; deaths and deploys play the unit's own dead / start effect or the generic
// one. Index version 2 (DESIGN §33.16): a blocked (or blocking) unit's melee blow plays its mode's `combat`, a group
// attack the sub-abilities that fire (pickAttacks), a MultiHit emitter's hit groups by the hit's order (skillfx.js
// pickGroup), an UberAnimation emitter's replace groups with their animation, an InCertainMode emitter's rows in its mode
// only (_rowOk). The skill, talent and charge effects (render/vfx/skills.js plans) are played by `this.skills`
// (render/vfx/skillfx.js SkillFx): the skill's start / loop / end / ready / range, its attacks' rows, hit groups and
// projectile, its trigger, the 秘术师 charge, an enemy's skill window and the kit 'fx' tuples it stands for. What
// index.json cannot drive (an unknown unit, an enemy skill no signal opens) stays procedural: each entry point returns
// whether it drew the official effect.
//
//   const w = new FxWiring(ofx, { unitKey: (info) => string|string[]|null, record: (info) => data record,
//                                 view: (id) => view, speed: (kind) => tiles per game s })
//   await w.begin(infos)          preload the battle's units' effects (prep → battle); w.more(infos) those who join later
//   w.castStart(src, tgt, kind, { skip, left, skillOn }) / w.attack(src, tgt, kind, time, wound) / w.chain(prev, next,
//   kind, time) / w.damage(v, type, src, time) / w.heal(v, time) / w.status(v, name, on) / w.death(v) / w.deploy(v) /
//   w.skill(v, on) / w.enemyCast(v, slot) / w.sync(views) / w.simFx(kind, x, y, extra) / w.clear()
//
// The cast rows follow their ability events (DESIGN §33.12, resolved): ON_CAST_START rows play when the attack's wind-up
// begins (render/app.js starts the attacker's Spine clip ahead of the 'atk' event: `castStart`), ON_SPELL_ON rows at the
// strike (the 'atk' event), a looping row until the attack clip ends; NONE rows play their first slot, directional rows
// the slot for the owner's facing; `onlyOnce` and `hookEffectAfterFirstAttack` count the unit's attacks.
// [ASSUMED] (index.json does not say): the facing a directional row reads (`_dirIndex`); a looping cast without a wind-up
// stops after CAST_LOOP_S; `delayIfFirstAttack` is not applied (the field view's first attack has no lead-in clip);
// a FLIP_TWO_SIDE hit is mirrored when the blow comes from the right; the generic hit by damage type for a melee attack
// that lists none (an enemy's: `enemy`); a heal that came by no official projectile plays the generic heal hit; a
// 领主's ranged-kind 'atk' on the enemy it blocks is its Combat blow (`_combatKind`); a sim-melee attack whose official
// ability shoots flies its projectile for show (蒂比: `attack`); a chain's line stays CHAIN_LINE_S (`chain`).

import { spawnPoint, mountPoint, unitPoint, skinPoint, spawnKind, mountKind, spawnRotation, mountRotation, graphicRotation } from './mounts.js';
import { projectileParts, paracurve, arcHeight, wobble, faceCameraRotation } from './flight.js';
import { GROUND_SPAWNS } from './effect.js';
import { SkillFx, fitsAttack, pickGroup, formMode } from './skillfx.js';
import { TalentFx } from './talentfx.js';
import { FunnelFx } from './funnelfx.js';
import { MoteFx } from './motefx.js';
import { TileFx } from './tilefx.js';
import { YuWall, YU_WALL_SOURCE } from './yuwall.js';
import { formModes } from './talents.js';
import { shotOf, CHAIN_RELAYS } from './skills.js';
import { DUO_PROJECTILES, DEAD_EFFECTS, indexGapKeys } from './indexGaps.js';
import { UF } from '../../../../shared/constants.js';
import { UNIT } from '../style.js';

/**
 * (fork, 2026-12-13) Effects the client draws around a unit's body at fixed offsets (no FollowMountPoint), sized for
 * its model at 0.0027 tile per skeleton unit — SkeletonDataAsset scale 0.01 × FaceSwitcher 0.27 [src: CN chararts
 * char_311_mudrok.ab] — while the field view draws the body at UNIT.modelScale (1/320: 16 % larger; render/style.js
 * CLIENT_MODEL_SIZE, off). Played scaled by that ratio about their anchor, they sit on the drawn body as in the game:
 * 泥岩: every prefab of hers spawned at the FOOT point without a FollowMountPoint (index.json prefabs[key].spawn 1, no
 * `follow` [src: index.json prefabs mudrok_*]) — S3's sleep, whose hammer glow `chuizi` at (0.519, 0.861) covered only
 * part of her hammer head (the user's check against the official footage, 2026-12-13), and the shell / ball effects
 * around her body (the user, 2026-12-13). Her ground (spawn 5), hit-point (2) and bone-followed (8, 9) ones keep their
 * size. Base keys; an outfit's twin (`<key>_<outfit>#<n>`) counts too.
 */
export const BODY_SCALED_FX = Object.freeze(new Set([
  'mudrok_attack_01_start_02', 'mudrok_birth_01_start', 'mudrok_buff_01_begin', 'mudrok_buff_01_end',
  'mudrok_buff_01_hit', 'mudrok_buff_01_start', 'mudrok_buff_02_start', 'mudrok_buff_03_start', 'mudrok_skill_01_buff',
  'mudrok_skill_03_awake', 'mudrok_skill_03_buff', 'mudrok_skill_03_sleep', 'mudrok_skill_03_start_02',
  // (fork, 2026-12-13, one quick pass on the user's "bubble shield" operators) 圣聆初雪: her FOOT-spawned prefabs
  // without a FollowMountPoint, the same rule [src: index.json prefabs sbell2_*]; her client scale is 0.0027 like 泥岩's
  // [src: index.json skins char_1046_sbell2 points vs her skeleton's setup bones].
  'sbell2_birth_01', 'sbell2_idle', 'sbell2_revive', 'sbell2_skill_02_buff_01', 'sbell2_skill_03_buff_01',
  // 林's and 卡涅利安's talent shields (the user, 2026-12-13: "Lin and carnelian shield comes from their talent"; FOOT,
  // no FollowMountPoint [src: index.json prefabs lin_buff_*, billro_beidong_buff_*]), and the shared defence bubble
  // 角峰 and 蛇屠箱 play (the user's order, 2026-12-13: it changes every unit that plays it) [src: index.json prefabs
  // common_ignite_defense spawn 1]; their client scale [unverified]
  'lin_buff_01', 'lin_buff_02', 'billro_beidong_buff_01', 'billro_beidong_buff_02', 'billro_beidong_buff_03',
  'common_ignite_defense',
  // (fork, 2026-12-13, the user: "scale that buff effect size up … For all outfits of hers") 空弦's S3 gold ring, FOOT, no
  // FollowMountPoint [src: index.json prefabs archet_buff_01_start spawn 1]; the twins archet_buff_01_start_sale#14 /
  // _shining#1 match through bodyScaled; her client scale [unverified]
  'archet_buff_01_start',
]));
/** The drawn body's size against the client's (1 with CLIENT_MODEL_SIZE on). */
export const BODY_FX_SCALE = UNIT.modelScale / (0.01 * 0.27);
/** A key or its outfit twin (`_<outfit>#<n>` dropped) in BODY_SCALED_FX. */
export const bodyScaled = (k) => !!k && BODY_SCALED_FX.has(k.replace(/_[a-z0-9]+#\d+$/, ''));

/** Battle seconds a non-oneshot cast effect lasts without its end event. */
export const CAST_LOOP_S = 0.6;
/**
 * (fork) Game s an attack's cast began before its strike when nothing knows (an attack not wound up whose actor has no
 * attack clip of its own: 莫斯提马's S3 swings are her skill's animation): at most one attack interval, at most this —
 * the delayed parts of its cast effects, authored to land with the blow, show at the strike; one authored to come
 * longer after the cast than an attack lasts still waits [ASSUMED].
 */
export const UNWOUND_LEAD = 2;
/** Battle seconds a melee blow waits for its damage. */
/**
 * (fork) The Steam Knight slice's Armor of the Empire look (render/units.js steamKnightEmpire): enemy_10027_vtsk is a
 * reskin of him with a twin of each of his weapon effects (the same pieces, its own textures and delays) [src: official
 * index.json units.enemy_10027_vtsk modes / skills.multicombat, units.enemy_1533_stmkgt modes / skills.zantetsuken].
 */
const EMPIRE_SKIN = 'enemy_10027_vtsk';
export const STMKGT_FALLBACK = Object.freeze({
  stmkgt_attack_weapon_01: 'enemy_vtsk_attack_weapon_01',
  stmkgt_attack_start_01: 'enemy_vtsk_attack_start_01',
  stmkgt_attack_hit_01: 'enemy_vtsk_attack_hit_01',
  stmkgt_skill_01_start_01: 'enemy_vtsk_skill_02_start_01',
  stmkgt_skill_01_start_02: 'enemy_vtsk_skill_02_start_02',
  stmkgt_skill_01_start_03: 'enemy_vtsk_skill_02_start_03',
  stmkgt_skill_01_hit_01: 'enemy_vtsk_skill_02_hit_01',
  stmkgt_skill_02_marker_01: 'enemy_vtsk_skill_01_marker_01',
  stmkgt_presure_buff_01: 'enemy_acstmk_buff_1',
  stmkgt_skill_02_begin_01: 'enemy_acstma_launch',
  stmkgt_skill_02_end_01: 'enemy_acstma_back_end',
});
export const EMPIRE_FX = Object.freeze({
  stmkgt_attack_weapon_01: 'enemy_vtsk_attack_weapon_01', stmkgt_attack_start_01: 'enemy_vtsk_attack_start_01',
  stmkgt_attack_hit_01: 'enemy_vtsk_attack_hit_01',
  // (the pile's glows start_02 / start_03 stay his own in the look: the twin glow is the same art — every material,
  // colour, texture and node of enemy_vtsk_skill_02_start_02 matches stmkgt_skill_01_start_02 — timed for the reskin's
  // 4.97 s Skill_2, so on his 7.5 s stance and thrust it lit late and short; the user, 2026-11-28: "it sucks compared to
  // the normal one ... the timing is just off")
  stmkgt_skill_01_start_01: 'enemy_vtsk_skill_02_start_01', stmkgt_skill_01_hit_01: 'enemy_vtsk_skill_02_hit_01',
});

/**
 * The twins' start delays differ from his where its skill clip is timed otherwise (its Skill_2 4.97 s against his
 * stance + thrust): played on his clips they wait his delay — the glow root FxDelay 0.45 s against his 1.8 s, the
 * strike's 3 s against his 0 s [src: official prefabs enemy_vtsk_skill_02_start_02 / _03, stmkgt_skill_01_start_02 / _03
 * FxDelay._delayTime]. Seconds added to the twin's (negative: taken off).
 */
// (none left: the glows whose delays differed are his own in the look now, EMPIRE_FX)
const EMPIRE_DELAY = Object.freeze({});
/**
 * The twins drawn at his effects' size (the user, 2026-11-27: the look's normal attack "should have the same size as
 * his normal look"; the reskin's are authored smaller): the swing's flash 34.457 / 26.5, the hit's nodes 1 / 0.75; the
 * laser blade (a built-in 1 x 1 quad, so it spans its x position ± half its x scale) reaches as far as his — his tip
 * 1.256 + 0.5 = 1.756, the reskin's held blade 1.127 + 0.75 / 2 = 1.502 (the user, 2026-11-27: "The laser blade reached
 * nowhere as far") [src: official prefabs stmkgt_attack_start_01 / enemy_vtsk_attack_start_01 node andi scale,
 * *_attack_hit_01 node scales, *_attack_weapon_01 sword_01 position / localScale.x and their clip curves].
 */
const EMPIRE_SCALE = Object.freeze({
  enemy_vtsk_attack_start_01: 34.457 / 26.5, enemy_vtsk_attack_hit_01: 1 / 0.75, enemy_vtsk_attack_weapon_01: 1.756 / 1.502,
});

const MELEE_WINDOW = 0.4;
/** (fork) A splash victim's hint ('@attack') takes the blow whose damage it shares, within a melee blow's window. */
const HIT_HINT_WINDOW = MELEE_WINDOW;
/** Battle seconds a projectile's arrival covers the damage event it stands for. */
const ARRIVAL_WINDOW = 0.35;
/**
 * Battle seconds at most a projectile without a flying effect (a timer: SimpleProjectile with a LIMITED life — 溯光星源
 * S3, 迷迭香, 德克萨斯 S1's swords) holds its hit for the effect it put on its target to land (its `lifeTime`).
 */
export const TIMER_HIT_MAX = 1.5;
/**
 * Battle seconds before an official hit's arrival from which an HP 'dmg' (or 'heal') on its target is that hit's (R3: the
 * sim moves a shot in its firing tick and lands it about a tick before the drawn flight ends); an event in the attack's
 * own frame is always (a heal, a chain bounce, a sim-melee blow flown for show: the sim lands those at once).
 */
const CLAIM_LEAD = 0.2;
/** Battle seconds a chain's lightning line shows between two of its targets (its prefab loops) [ASSUMED]. */
export const CHAIN_LINE_S = 0.2;
/** (fork) prefetch: the gap before each effect file it loads during prep (one a frame at 60 Hz) */
export const PREFETCH_GAP_MS = 16;
/** Battle seconds after its shot's hit a chain stays open for the sim's bounces (it bounces in the hit's tick). */
const CHAIN_WINDOW = 0.5;
/** Tiles from a blocker's centre a blocked enemy stands within (the sim's block radius: ground 0.7071, air 0.8944). */
const BLOCK_REACH = 0.75, BLOCK_REACH_AIR = 0.95;
/** 'dmg' types of HP damage (shared/protocol.js; an element gauge fill names its element instead). */
const HP_TYPES = new Set(['phys', 'arts', 'true']);
/** The identity rotation: the root of a projectile's flying effect (the client parents it to the projectile's body). */
const ID_ROT = Object.freeze([0, 0, 0, 1]);

const lc = (k) => (typeof k === 'string' && k ? k.toLowerCase() : null);
const viewId = (v) => (v ? (v.id ?? v.info?.id ?? null) : null);

/**
 * (fork) The side of an element burst (index generic.burst `<element>.<side>.<role>`, tools/local-extract/fx.py): 'enemy'
 * for an enemy unit, as the sim's isEnemyEntity decides which burst terms apply (server/sim/units.js), else 'char' (an
 * operator, a summon, an enemy's token).
 */
export function burstSide(v) {
  const i = v?.info || {};
  return i.kind === 'enemy' || String(i.defId || '').startsWith('enemy_') ? 'enemy' : 'char';
}
/** Torappu.SharedConsts.Direction order (a directional emitter row's `slots`). */
const DIRS = ['UP', 'RIGHT', 'DOWN', 'LEFT'];
/** Cast rows starting at these ability events start with the cast (0 ON_ATTACHED, 2 ON_CAST_START); 4 ON_SPELL_ON … at the strike. */
const CAST_START_EVENTS = new Set([0, 2]);
/**
 * (fork) The operators whose attacks pick between clips (FxWiring.attackClip), read from the CN client because the index
 * exports neither remap: `clips` every clip a pick can play (the impostor box: UnitView._clipNames); `map` per mode name,
 * or '*', an ability's clip key → the skeleton's clip (key: its `animKey`, or its node's name when that is empty); `down`
 * the same when it faces down; `modes` the mode a skill runs in where the index gives it none, by skill index; `skillRole`
 * no pick while the skill is on.
 * Sources: chararts/<id>.ab DefaultSkin `_animations` (skin), charpack/<id>.ab mode `_replaceAnimPairs` (hook) and an
 * ability's animator `_oneshotAnim` (oneshot).
 */
export const ATTACK_CLIPS = Object.freeze({
  char_391_rosmon: { clips: ['Attack_A', 'Attack_B'] },
  char_1035_wisdel: {
    clips: ['Attack_A', 'Attack_B', 'Attack_C', 'Attack_Down_A', 'Attack_Down_B', 'Attack_Down_C'],
    down: { Attack_A: 'Attack_Down_A', Attack_B: 'Attack_Down_B', Attack_C: 'Attack_Down_C' },   // her effect rows' down slots
  },
  // skillRole: his S3's window is its one strike, on its role's clip. Its stance after the fifth cast (hook: Changed plays
  // Skill_3_Loop_A / B) is no skill window in the sim (mem.chyueAwake) and reaches the view by no event, so it is not here.
  char_2024_chyue: { clips: ['Attack_A', 'Attack_B'], skillRole: true },
  char_4132_ascln: { clips: ['Attack_A', 'Attack_B'] },
  char_1502_crosly: { clips: ['Attack_A', 'Attack_B', 'Skill_1_A', 'Skill_1_B'] },
  char_4037_demetr: { clips: ['Attack_A', 'Attack_B', 'Skill_3_Loop_A', 'Skill_3_Loop_B'] },
  char_264_f12yin: { clips: ['Attack_A', 'Attack_B'], map: { '*': { Attack_1: 'Attack_A', Attack_2: 'Attack_B' } } },   // skin
  char_1045_svash2: {
    clips: ['Attack_A', 'Attack_B', 'Attack_C'],
    map: { '*': { AttackA: 'Attack_A', AttackB: 'Attack_B', AttackC: 'Attack_C' } },   // oneshot
  },
  char_427_vigil: {
    clips: ['Skill3_Attack_A', 'Skill3_Attack_B', 'Skill3_Attack_C'],
    map: { S3: { Attack_A: 'Skill3_Attack_A', Attack_B: 'Skill3_Attack_B', Attack_C: 'Skill3_Attack_C' } },   // oneshot
  },
  char_4010_etlchi: { clips: ['Skill_3_Loop_A', 'Skill_3_Loop_B'] },
  char_4082_qiubai: { clips: ['Combat_A', 'Combat_B'] },
  char_1019_siege2: { clips: ['Attack_1', 'Attack_2'] },
  char_1042_phatm2: { clips: ['Attack_1', 'Attack_2', 'Skill_2_Loop_1', 'Skill_2_Loop_2'] },
  char_4133_logos: { clips: ['Attack_1', 'Attack_2'], map: { '*': { Attack: 'Attack_1' } } },   // skin
  char_2027_wang: {
    clips: ['Attack_1_A', 'Attack_1_B', 'Attack_2_A', 'Attack_2_B'],
    map: {
      S2: { Attack_A: 'Attack_2_A', Attack_B: 'Attack_2_B' },   // hook
      '*': { Attack_A: 'Attack_1_A', Attack_B: 'Attack_1_B' },   // skin
    },
  },
  char_1046_sbell2: { clips: ['Skill_3_Attack_A', 'Skill_3_Attack_B', 'Skill_3_Attack_C'] },
  char_4046_ebnhlz: { clips: ['Skill_3_A', 'Skill_3_B', 'Skill_3_C'] },
  char_4080_lin: { clips: ['Skill_3_Attack_A', 'Skill_3_Attack_B', 'Skill_3_Attack_C'] },
  char_4088_hodrer: { clips: ['Skill_2_Loop_A', 'Skill_2_Loop_B'] },
  char_4202_haruka: { clips: ['Skill_3_Loop_A', 'Skill_3_Loop_B'] },
  char_4229_aphris: { clips: ['Skill_1_Loop_A', 'Skill_1_Loop_B', 'Skill_Down_1_Loop_A', 'Skill_Down_1_Loop_B'], modes: { 0: 'Sk1' } },
});
/** A group's pick that varies from attack to attack (pickAttacks), against one the unit's state decides. */
const CLIP_PICK = /^(?:random|loop|sequential)$/;

/** Bounces of a chain: no attack of the unit's own. */
const CHAIN = new Set(['chain', 'chainHeal']);
/** A point past `b` on the line from `a` (an effect on the target turned along the blow). */
const beyond = (a, b) => ({ x: b.x + (b.x - a.x), y: b.y + (b.y - a.y) });
/** Group abilities whose sub-abilities all cast together (index v2). */
const PARALLEL = /Parallel/;
/** Group abilities that pick one sub-ability at random per cast. */
const RANDOM = /Random/;
/** Attacks whose child abilities are funnels firing on their own (MultiFunnelRemoteAttack, MultiFunnelsNormalAttack). */
const FUNNEL = /Funnel/;
/** A selectable group's sub-ability for a unit that blocks (its node 'Blocked…': BlockedMeleeAttack, BlockedRangedAttack). */
const BLOCKED_NODE = /(?:^|\/)Blocked[A-Z]\w*$/;
/**
 * A mode name's facing variant (index.json modes: 'S2[Down]', 'S3[D]', 'S2+[DOWN]', 灰毫's 'S2(U)' / 'S2(D)' /
 * 'S2(LR)', 号角's 'S3(D)'): [1] the base name, [2] / [3] the facing.
 */
const MODE_VARIANT = /^(.*?)(?:\[(down|d|up|u|lr)\]|\((down|d|up|u|lr)\))$/i;

/**
 * The 狼群's buffs its VigilWolfEffectEmitter rows are bound to (`buffKey`), by the pack's wolves as the snapshot gives
 * them (b.snap `wolves` [left, max]: the view's `wolves`). The client plays such a row only while the owner holds that
 * buff (VigilWolfCastEffectOptions.PlayEffect calls Entity.ContainsBuff — GameAssembly.dll of 2026-09-13). The
 * 狼群领袖 talent's buffs (config/buff_template_holder.ab): every 狼影 beyond the pack itself is a
 * `vigil_wolf_t_1_enhance[holder]` whose derived `…[damage]` adds the attack's extra hit (`…[born]` makes one at the
 * deploy), and `…[trigger_override]` is created when the holders reach max_stack_cnt (2) and finished as soon as one is
 * lost — the pack at its most. So `…[damage]` while 2 wolves or more stand (vigil_token_sub_attack_1), `…[trigger_override]`
 * while all of them do (vigil_token_sub_attack_2) [ASSUMED: the sim's count is the pack's wolves, the client's holders
 * plus one — its initial 2 is `[born]`'s holder, its 至多3只 max_stack_cnt 2 + 1].
 */
export const WOLF_BUFFS = Object.freeze({
  'vigil_wolf_t_1_enhance[damage]': (left) => left >= 2,
  'vigil_wolf_t_1_enhance[trigger_override]': (left, max) => left >= 2 && left >= max,
});

/** Whether a 狼群 view holds a buff of WOLF_BUFFS now (its `wolves` [left, max]); false for any other buff or view. */
export function wolfHolds(v, buffKey) {
  const f = WOLF_BUFFS[buffKey];
  const w = v?.wolves;
  if (!f || !Array.isArray(w) || w.length < 2) return false;
  const left = Number(w[0]), max = Number(w[1]);
  return Number.isFinite(left) && Number.isFinite(max) && f(left, max);
}

/** A deterministic 32-bit seed of a unit and its attack count (random picks of groups and sub-abilities: replayable). */
export function seedOf(id, n) {
  let h = 2166136261;
  for (const c of String(id ?? '')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (n | 0), 2654435761);
  // (fork) a full finalizer (murmur3): this multiplier leaves bit 15 tracking the count's parity, so the low bit, a pick of
  // two, repeated for 7 attacks on average (维娜·维多利亚's Attack_2 for her first 10 in the sandbox)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The animation an UberAnimationEffectEmitter replaces its source with on the unit's `nth` attack: in turn for LOOP, a
 * seeded pick for RANDOM (index v3's `loopTypeName`; the same in a replay). Its rows and the attack's clip both follow it.
 */
function replacedAnim(em, id, nth) {
  const anims = em.replaceAnims;
  const random = typeof em.loopTypeName === 'string' ? em.loopTypeName === 'RANDOM' : em.loopType === 1;
  return anims[(random ? seedOf(id, nth) : nth) % anims.length];
}

/** Whether an ability — or a group holding one — is the kind of attack the sim made. */
function abilityFits(a, kind, depth = 0) {
  if (!a || depth > 4) return false;
  if (Array.isArray(a.abilities) && a.abilities.length && !FUNNEL.test(a.class || '')) return a.abilities.some((x) => abilityFits(x, kind, depth + 1));
  return fitsAttack(a.class, kind);
}

/**
 * (fork) Of a random group's sub-abilities that differ only in how many hits they deal — the same cast rows, each one's
 * hit rows (by group) the start of the widest one's —, that widest one, else null. 薇薇安娜 S2 (charpack Modes/S2:
 * Attack_Once's hit vvana_skill_02_hit_01, Attack_Twice's groups hit_01 / hit_02; the sim rolls attack@prob_twice): the
 * client cannot see the roll, only the hits that land, and the widest one's group k on the k-th hit IS the narrower
 * one's look for fewer hits. The only such group of the client 26-10-29 index (24 random groups).
 * @param {any[]} pool
 */
export function hitSuperset(pool) {
  if (!Array.isArray(pool) || pool.length < 2) return null;
  const cast = (x) => JSON.stringify((x.cast || []).map((c) => c.effects || []));
  const hits = (x) => (x.hit || []).map((h) => (h.effects || []).join('+'));
  const c0 = cast(pool[0]);
  if (!pool.every((x) => cast(x) === c0)) return null;
  const wide = pool.reduce((w, x) => (hits(x).length > hits(w).length ? x : w), pool[0]);
  const wh = hits(wide);
  if (!pool.some((x) => hits(x).length < wh.length)) return null;
  return pool.every((x) => hits(x).every((h, k) => h === wh[k])) ? wide : null;
}

/**
 * The attacks one 'atk' plays of an ability (index v2 / v3, DESIGN §33.12, §33.17): the ability itself and, of a group,
 * the sub-abilities that fire. Index v3's `select` says how: `parallel` (and a `sequence`'s steps) — every one, its
 * `main` first (its projectile is the attack's); `random` — a seeded pick (unit id × attack count: the same in a
 * replay; `diffFromLast` — never the previous one, `mem` keeping it per unit; weights by `probKeys` are not read: equal
 * odds [ASSUMED]); `loop` / `sequential` — in turn by the unit's attack count; `trigger` / `firstSucceed` — the first
 * whose trigger finds its target: the first of the attack's kind (a heal, a shot, a blow) — a `Blocked…` node (号角's
 * BlockedRangedAttack, the blocking unit's own blow: its trigger asks for a blocked enemy) only while the unit blocks
 * (`kind.blocked`), and then before the others —; a BurstAttackGroup's `burst` attack is left out (no signal marks
 * it). Without `select` (index v2) the class decides: Parallel all, Random a seeded pick, the others the first of the
 * kind. A funnel attack is itself (its funnels fire on their own). [ASSUMED]
 * @param {any} a an Attack of index.json
 * @param {{ heal?: boolean, ranged?: boolean, blocked?: boolean }} kind
 * @param {number} seed seedOf(unit, attack count)
 * @param {number} depth
 * @param {number} nth the unit's attack count
 * @param {Map<any, { i: number, nth: number }>|null} mem the unit's last random picks by group, with their attack count
 */
/**
 * (fork) Sub-abilities that fire only on a kit fx, never on the sim's 'atk' (pickAttacks): by their projectile. 蕾缪安 S2's
 * mode is an AbilityFirstSucceedGroup of her aimed shot (projectile_chr_lemuen_s2: lemuen_skill_02_start_02 by facing,
 * _start_01) and her normal shot; the aimed shot is the kit's 'crit' (SkillFx `shot` binding), her 'atk's are the normal
 * ones — before 2026-11-11 every 'atk' in S2 played the aimed shot's look and the aimed shots drew no muzzle flash.
 */
export const KIT_SHOTS = new Set(['projectile_chr_lemuen_s2']);

export function pickAttacks(a, kind, seed = 0, depth = 0, nth = 0, mem = null) {
  if (!a) return [];
  const subs = Array.isArray(a.abilities) ? a.abilities.filter(Boolean) : [];
  if (!subs.length || FUNNEL.test(a.class || '') || depth > 4) return [a];
  const sel = a.select && typeof a.select === 'object' ? a.select : null;
  const method = sel?.method || (PARALLEL.test(a.class || '') ? 'parallel' : RANDOM.test(a.class || '') ? 'random' : 'first');
  const next = (x) => pickAttacks(x, kind, seed >>> 3, depth + 1, nth, mem);
  if (method === 'parallel' || method === 'sequence') {
    const main = Number.isInteger(sel?.main) ? subs[sel.main] : null;
    return [a, ...(main ? [main, ...subs.filter((x) => x !== main)] : subs).flatMap(next)];
  }
  const burst = Number.isInteger(sel?.burst) ? subs[sel.burst] : null;
  const cand0 = burst && subs.length > 1 ? subs.filter((x) => x !== burst) : subs;
  // (fork) KIT_SHOTS: `kind.only` asks for that shot; any other attack leaves the kit's shots out (both: when there are others)
  const only = kind.only ? cand0.filter((x) => x.projectileKey === kind.only) : [];
  const rest = cand0.filter((x) => !KIT_SHOTS.has(x.projectileKey));
  const cand = only.length ? only : rest.length ? rest : cand0;
  const fit = cand.filter((x) => abilityFits(x, kind));
  const held = fit.filter((x) => BLOCKED_NODE.test(x.node || ''));
  const free = fit.filter((x) => !BLOCKED_NODE.test(x.node || ''));
  const pick = kind.blocked && held.length ? held : free.length ? free : fit;
  const pool = pick.length ? pick : cand;
  let i = 0;
  if (method === 'random') {
    // (fork) a roll the sim's damage count shows (hitSuperset: 薇薇安娜 S2's Attack_Once / Attack_Twice): the widest
    const wide = hitSuperset(pool);
    if (wide) return [a, ...next(wide)];
    i = seed % pool.length;
    if (sel?.diffFromLast && mem && pool.length > 1) {
      // (fork) one attack is one pick: its wind-up and its strike both ask, with the same count
      const last = mem.get(a);
      if (last?.nth === nth) i = last.i % pool.length;
      else {
        if (last?.i === i) i = (i + 1 + ((seed >>> 7) % (pool.length - 1))) % pool.length;
        mem.set(a, { i, nth });
      }
    }
  } else if (method === 'loop' || method === 'sequential') i = nth % pool.length;
  return [a, ...next(pool[i])];
}

/**
 * The mode `name` (with an attack) of `modes`, or its facing variant (MODE_VARIANT) for `facing` — DOWN: [Down] / [D] /
 * (D), UP: [Up] / (U), LEFT / RIGHT: (LR) — when the unit has one; `variantsOnly`: a variant or nothing (a plain
 * mode is the plan's to name). [ASSUMED] the variants are per facing, by their names (the skill data that switches
 * between them is not exported); before DESIGN §32.14.36 only the plain name counted.
 * @param {any[]} modes
 * @param {string} name
 * @param {string} facing 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'
 * @param {boolean} [variantsOnly]
 */
export function modeVariant(modes, name, facing, variantsOnly = false) {
  const want = facing === 'DOWN' ? ['down', 'd'] : facing === 'UP' ? ['up', 'u'] : ['lr'];
  let plain = null, fit = null, other = null;
  for (const m of modes || []) {
    if (!m || !(m.attack || m.combat)) continue;
    if (m.name === name) { plain = m; continue; }
    const g = MODE_VARIANT.exec(String(m.name || ''));
    if (!g || g[1] !== name) continue;
    if (want.includes((g[2] || g[3]).toLowerCase())) fit = fit || m;
    else other = other || m;
  }
  if (fit) return fit;
  if (variantsOnly) return plain ? null : other;
  return plain || null;
}

/** (fork) 丰川祥子's note families (sim op-oblvns.js `look`) → their official projectiles (S1's: _s1_1…_8). */
const NOTE_PROJECTILES = Object.freeze({
  attack: 'projectile_chr_oblvns', talent: 'projectile_chr_oblvns_talent', s2: 'projectile_chr_oblvns_s2',
  s2_slow: 'projectile_chr_oblvns_s2_slow', s3_phy: 'projectile_chr_oblvns_s3_phy', s3_mag: 'projectile_chr_oblvns_s3_mag',
});

export class FxWiring {
  /**
   * @param {import('./system.js').OfficialFx} ofx
   * @param {{ unitKey?: (info: any) => string|string[]|null, record?: (info: any) => any, view?: (id: any) => any,
   *           speed?: (kind: string) => number }} [opts]  record: the unit's data record (render/app.js ctx.lookupDef — the
   *   skill plans read its skill); view: a battle view by id (the skill bindings place effects on a kit fx's target)
   */
  constructor(ofx, opts = {}) {
    this.ofx = ofx;
    // (fork) chained effects (OnPlayEmitter / OnFinishEmitter) of an effect on a unit play that unit's outfit twins,
    // and only children listed in BODY_SCALED_FX inherit a unit's body scaling ratio.
    if (ofx && typeof ofx === 'object') {
      ofx.remap = (k, owner) => this.skinKey(k, owner);
      ofx.bodyScaleOf = (k) => (bodyScaled(lc(k)) ? BODY_FX_SCALE : 1);
    }
    this.opts = opts;
    this.idx = null;
    this.flights = new Set();     // projectile flights in the air
    this.walls = new Set();       // skill-held Yu S3 controller handles
    this.loops = new Map();       // `${unitId}|${status}` → handle
    this.melee = new Map();       // target id → the waiting blow { hits, modeGroups?, groups?, buffs?, src, t, n, hitT, window, seed }
    this.forms = new Map();       // unit id → its sim form (the form fx: render/app.js → form())
    this.formMaps = new Map();    // index unit key → { form: mode } (talents.js formModes)
    this.lastTargets = new Map(); // attacker id → the view its last attack named (a talent's added attack: TalentFx.fx)
    this.lastBlow = new Map();    // (fork) attacker id → its last attack's hit rows { hits, groups, t, src } (hitHint '@attack')
    this.picks = new Map();       // unit id → Map(group ability → its last random pick: select.diffFromLast)
    this.arrived = new Map();     // target id → battle time of an official projectile hit
    this.pendingHit = new Map();  // target id → battle time until which an official hit still to come covers its damage
    this.healed = new Map();      // target id → battle time of an official heal projectile hit
    this.inAir = new Map();       // target id → official hits on their way [{ from, until, frame, t }] (_expect)
    this.chains = new Map();      // target id → the chain an official shot opened on it { proj, rows, src, line, at, until }
    this.keyCache = new Map();    // unit id → index unit key | null
    this.attackN = new Map();     // unit id → attacks so far (onlyOnce / hookEffectAfterFirstAttack rows)
    this.castFrame = new Map();   // unit id → the frame of its last attack (several targets of one attack cast once)
    this.targetN = new Map();     // (fork) unit id → its last attack's targets so far, from 0 (DuoRangedAttack)
    this.skills = new SkillFx(this);
    this.talents = new TalentFx(this);
    this.funnels = new FunnelFx(this);
    this.motes = new MoteFx(this);   // (fork) 魔王's orbiting 「微尘」 (render/vfx/motefx.js)
    this.tiles = new TileFx(this);   // (fork) an ability's effects on field tiles: 圣聆初雪's snow (render/vfx/tilefx.js)
  }

  get index() { return this.idx; }

  /** index.json, once. */
  async ready() {
    if (!this.idx) this.idx = await this.ofx.lib.index();
    return !!this.idx;
  }

  /** The index unit key of a view (by its info), cached per battle id; null when index.json does not list it. */
  unitKeyOf(v) {
    if (!v || !this.idx) return null;
    const id = v.info?.id ?? v.id;
    let k = this.keyCache.get(id);
    if (k === undefined) {
      k = null;
      // (a point on the ground — a kit fx's tile, SkillFx — has no info and no unit)
      const cands = this.opts.unitKey && v.info ? [].concat(this.opts.unitKey(v.info) || []) : [];
      const rec = v.info ? this.opts.record?.(v.info) : null;
      if (this.idx.pluginUnits?.[rec?.charId]) cands.unshift(this.idx.pluginUnits[rec.charId]);
      if (rec?.fx?.unit) {
        this.ofx.lib.notePluginUnit?.(rec.fx.unit);
        // Explicit fx.unit uses exact keys only; the fallback art candidates below still accept suffixes.
        if (Object.hasOwn(this.idx.units || {}, rec.fx.unit)) cands.unshift(rec.fx.unit);
      }
      cands.push(v.info?.spine, v.info?.defId);
      for (const c of cands) {
        if (!c) continue;
        if (this.idx.units[c]) { k = c; break; }
        const base = String(c).replace(/_\d+$/, '');
        if (base !== c && this.idx.units[base]) { k = base; break; }
      }
      this.keyCache.set(id, k);
    }
    return k;
  }

  /** The index unit of a view (by its info), cached per battle id. */
  unitOf(v) {
    const k = this.unitKeyOf(v);
    if (!k) return null;
    return this.idx.units[k] || (k === 'enemy_1533_stmkgt' ? this.idx.units[EMPIRE_SKIN] || null : null);
  }

  /** A battle view by id (opts.view), or null. */
  view(id) {
    if (id == null || typeof this.opts.view !== 'function') return null;
    const v = this.opts.view(id);
    return v && !v.destroyed ? v : null;
  }

  /** Whether the status wiring draws `key` on v now (a status loop whose generic key it is). */
  statusShows(v, key) {
    const st = this.idx?.generic?.status;
    if (!st) return false;
    const id = v?.id ?? v?.info?.id;
    for (const [name, k] of Object.entries(st)) {
      if (lc(k) !== key) continue;
      const h = this.loops.get(`${id}|${name}`);
      if (h && h.alive) return true;
    }
    return false;
  }

  skinOf(u) { return u && u.skin && this.idx ? this.idx.skins[u.skin] || null : null; }

  /**
   * (fork) The mount points of view v's drawn model: its outfit's own (index.json skins['<charId>@<outfit>#N'],
   * tools/local-extract/fx.py outfit_skins — the outfit's gun or arm sits elsewhere: 暗能质子's muzzle), each point
   * the outfit's prefab lacks taken from the unit's (19 outfits name fewer Special points than their default model);
   * else its unit's (the default model's).
   */
  skinOfView(v) {
    const base = this.skinOf(this.unitOf(v));
    const m = v?.info?.model;
    const id = typeof m === 'string' && m.includes('@') ? m.toLowerCase() : null;
    const own = id && this.idx?.skins ? this.idx.skins[id] : null;
    if (!own) return base;
    if (!base?.points) return own;
    this._outfitSkins ??= new Map();
    let merged = this._outfitSkins.get(id);
    if (!merged || merged.own !== own || merged.base !== base) {
      merged = { own, base, skin: { ...own, points: { ...base.points, ...own.points } } };
      this._outfitSkins.set(id, merged);
    }
    return merged.skin;
  }

  /**
   * (fork) The outfit suffix a view wears (its info.model: `char_4182_oblvns@avemujica#1` → 'avemujica#1'), or null — the key of index.json `skinFx` (tools/local-extract/fx.py skin_variant).
   */
  outfitOf(v) {
    const m = v?.info?.model;
    if (typeof m !== 'string') return null;
    // an operator's model is its outfit id (`char_4182_oblvns@avemujica#1`, ui/outfits.js outfitModelOf), a token's its
    // look's id (`token_10002_kalts_mon3tr_sale#14`)
    const r = /[_@]([a-z0-9]+#\d+)$/i.exec(m);
    return r ? r[1].toLowerCase() : null;
  }

  /** (fork) Effect key k as the outfit of view `by` plays it: its `<k>_<outfit>#N` twin when extracted, else k. */
  skinKey(k, by) {
    if (!k || !by || !this.idx?.skinFx) return k;
    const alt = this._twin(k, by);
    return alt && this.ofx.lib.has(lc(alt)) ? lc(alt) : k;
  }

  /**
   * (fork) The outfit twin of effect key k for view v, or null: its outfit's own skinpack replacement (index.json
   * `skinPairs`, by outfit id — 薇薇安娜's 还愿礼 replaces common_char_birth_01, 号角's 初晓 of the same suffix does not),
   * else the name rule's twin (`skinFx` by suffix). An index without `skinPairs` keeps `skinFx` whole (pairs included).
   */
  _twin(k, v) {
    const suf = this.outfitOf(v);
    const pairs = this.idx.skinPairs;
    if (!suf) {
      // (fork, 2026-12-13) a summon with no look of its own plays the pairs of its summoner's outfit: the outfit's
      // skinpack pairs its summons' effects too — 圣聆初雪's 曙光祝颂 pairs her frozen gate's (token_10058_sbell2_icetgt)
      // sbell2_tile_frozen / _defrost [src: index.json skinPairs char_1046_sbell2@ambiencesynesthesia#8]; only those
      // explicit pairs, never the suffix rule
      const s = pairs && v?.info?.summonerId != null ? this.view(v.info.summonerId) : null;
      const m = s?.info?.model;
      return typeof m === 'string' && m.includes('@') ? pairs[m.toLowerCase()]?.[k] || null : null;
    }
    if (pairs) {
      const m = v?.info?.model;
      const own = typeof m === 'string' && m.includes('@') ? pairs[m.toLowerCase()]?.[k] : null;
      if (own) return own;
    }
    const alt = this.idx.skinFx[suf]?.[k];
    // with skinPairs, the by-suffix map gives the name rule's twins only (`<k>` with `_<suffix>` in it)
    return alt && (!pairs || alt.replace(`_${suf}`, '') === k) ? alt : null;
  }

  /**
   * Where a view stands, as mounts.js reads it: board feet + facing, the view itself (its model's bones: the
   * BoneFollower points) and the camera's tilt (the plane the drawn model faces).
   */
  pose(v) {
    // (fork) a graphic follow's offset (units.js UnitView.followGraphic): the drawn body and the points on it move by
    // `gx` / `gy`; `ux` / `uy` / `uz` stay the unit's own place and height (`uz` without a take-off lift, which raises
    // only the graphic holder: units.js UnitView.liftZ), where an effect its owner holds stays (playOn `keep`)
    const ux = v.x, uy = v.y, z = (v.z || 0) + (v.hover || 0);
    return { x: ux + (v.gx || 0), y: uy + (v.gy || 0), ux, uy, uz: z - (v.liftZ || 0), z, left: (v.visFacing ?? v.facing ?? 1) < 0, back: typeof v._wantsBack === 'function' ? !!v._wantsBack() && !!v.entryBack : false, view: v, tilt: this._camTilt() };
  }

  /** The battle camera's tilt (degrees from straight down), or undefined (mounts.js SKELETON_TILT). */
  _camTilt() {
    const c = typeof this.ofx?.ctx?.cam === 'function' ? this.ofx.ctx.cam() : null;
    return c && Number.isFinite(c.tilt) ? c.tilt : undefined;
  }

  /** The battle's units' effect keys (for preloading; `generic` false: the units' own only). */
  keysFor(views, generic = true) {
    const keys = new Set();
    const g = generic ? this.idx?.generic : null;
    if (g) {
      for (const k of Object.values(g.hit || {})) if (k) keys.add(k);
      for (const k of Object.values(g.die || {})) if (k) keys.add(k);
      for (const k of Object.values(g.birth || {})) if (k) keys.add(k);
      for (const k of Object.values(g.status || {})) if (k) keys.add(k);
      for (const k of Object.values(g.burst || {})) if (k) keys.add(k);
      for (const k of Object.values(g.fx || {})) if (k) keys.add(k);
    }
    // an attack's rows and projectiles, its sub-abilities' too (index v2: a group's, a funnel attack's)
    const walk = (a, depth = 0) => {
      if (!a || depth > 4) return;
      for (const list of [a.cast, a.hit, a.castTarget, a.inputTarget]) {
        for (const e of list || []) {
          for (const k of e.effects || []) keys.add(k);
          for (const k of e.slots || []) if (k) keys.add(k);
          if (e.hookEffectAfterFirstAttack) keys.add(e.hookEffectAfterFirstAttack);
        }
      }
      for (const pk of [a.projectileKey, ...(a.extraProjectileKeys || [])]) {
        const p = pk && this.idx.projectiles[lc(pk)];
        if (p) for (const k of p.effects || []) keys.add(k);
        if (p?.body) keys.add(lc(p.body));   // (fork, 2026-12-13) the projectile's own art (流星's arrow)
      }
      for (const sub of a.abilities || []) walk(sub, depth + 1);
    };
    for (const v of views) {
      const u = this.unitOf(v);
      if (!u) continue;
      for (const m of u.modes || []) {
        walk(m.attack);
        walk(m.combat);   // index v2: the blow on a blocker (most enemies' only attack)
        if (m.overrideStartEffect) keys.add(m.overrideStartEffect);
        if (m.overrideDeadEffect) keys.add(m.overrideDeadEffect);
      }
      if (u.startEffect) keys.add(u.startEffect);
      if (u.deadEffect) keys.add(u.deadEffect);
      for (const k of indexGapKeys(this.unitKeyOf(v), this.idx)) keys.add(k);   // (fork) render/vfx/indexGaps.js
    }
    // the skill, talent and charge effects (render/vfx/skillfx.js keys: plans, the skills' projectiles, bindings) and the
    // talents' and abilities' (render/vfx/talentfx.js, index v3)
    for (const k of this.skills.keys(views)) keys.add(k);
    for (const k of this.talents.keys(views)) keys.add(k);
    for (const k of this.funnels.keys(views)) keys.add(k);   // the 驭械术士's floating units (render/vfx/funnelfx.js)
    for (const k of this.motes.keys(views)) keys.add(k);     // (fork) 魔王's orbiting motes (render/vfx/motefx.js)
    for (const k of this.tiles.keys(views)) keys.add(k);     // (fork) the tile effects (render/vfx/tilefx.js)
    // (fork) the worn outfits' twins of those keys (skinKey)
    if (this.idx?.skinFx) {
      const worn = new Map();   // one view per outfit (_twin reads its model)
      for (const v of views) { const m = this.outfitOf(v) ? v.info.model : null; if (m && !worn.has(m)) worn.set(m, v); }
      for (const v of worn.values()) for (const k of [...keys]) { const alt = this._twin(lc(k), v); if (alt) keys.add(alt); }
    }
    return [...keys].map(lc).filter((k) => k && this.ofx.lib.has(k));
  }

  /** Preload the effects of the battle's units (views) — the prep → battle switch. */
  async begin(views) {
    if (!this.ofx.active) return 0;
    await this.ready();
    if (!this.idx) return 0;
    const keys = this.keysFor(views);
    const n = await this.ofx.lib.preload(keys, { half: this.ofx.lite });
    this.ofx.warm?.(keys);
    return n;
  }

  /**
   * (fork, 2026-12-13) The coming battle's effects, loaded during prep: begin's keys for the prep board's pieces and the
   * pen's enemies, one file a timer tick (library.preload `paced`), then warmed (their programs built, textures up, in
   * the warm-up's per-frame budget). The battle switch's begin then finds them loaded. One run at a time; a newer list
   * waits for it. Returns the number of keys asked for.
   */
  async prefetch(views) {
    if (!this.ofx.active) return 0;
    if (this._prefetching) { this._prefetchNext = views; return 0; }
    this._prefetching = true;
    let n = 0;
    try {
      await this.ready();
      if (!this.idx) return 0;
      const keys = this.keysFor(views).filter((k) => !this.ofx.lib.defs?.has(k));
      if (keys.length) {
        n = await this.ofx.lib.preload(keys, { half: this.ofx.lite, paced: () => new Promise((r) => setTimeout(r, PREFETCH_GAP_MS)) });
        if (this.ofx.active) this.ofx.warm?.(keys);
      }
    } finally {
      this._prefetching = false;
      const next = this._prefetchNext;
      this._prefetchNext = null;
      if (next) this.prefetch(next).catch(() => {});
    }
    return n;
  }

  /** Units that joined the battle (spawn events): their prefabs not loaded yet load now, without blocking. */
  more(views) {
    if (!this.ofx.active || !this.idx) return;
    const keys = this.keysFor(views, false).filter((k) => !this.ofx.lib.defs?.has(k));
    if (!keys.length) return;
    this.ofx.lib.preload(keys, { half: this.ofx.lite }).then(() => this.ofx.warm?.(keys), () => {});
  }

  /**
   * The attack mode of a unit now: while its skill is on (`skillOn`, else the skill's events, else UF.SKILL —
   * SkillFx.state), the mode its skill plan names (`modeName`, skills.js) or, without a plan, `S<n>` for skill n; an
   * enemy in a form the index names a mode for (skillfx.js formMode: Reborn, Stone, Fly …), that mode; else `Default`.
   */
  mode(u, v, skillOn) {
    const modes = u?.modes || [];
    if (!modes.length) return null;
    const st = this.skills.state(v, skillOn);
    const sn = Number.isInteger(v?.info?.skillIndex) ? `S${v.info.skillIndex + 1}` : null;
    const name = st.plan ? st.plan.modeName : sn;
    if (st.on && (name || sn)) {
      // the mode, or its variant for the unit's facing; a skill whose plan names no mode switches to the facing variants of
      // S<n> when the unit has them (灰毫 S2: S2(U) / S2(D) / S2(LR), no plain S2 — the extractor's name rule missed them)
      const m = modeVariant(modes, name || sn, this._facing(v), !name);
      if (m) return m;
    }
    // a form the data ties to a mode (talents.js formModes: a 重生's second form, a husk, a 傀儡师's 替身 → 风丸's Stand),
    // else a form named like a mode
    const fm = formMode(u, this.formOf(v), this.formMap(this.unitKeyOf(v)));
    if (fm) { const m = modes.find((x) => x.name === fm); if (m && (m.attack || m.combat)) return m; }
    return modeVariant(modes, 'Default', this._facing(v)) || modes.find((x) => x.name === 'Default') || modes[0];
  }

  /** The facing a mode variant is chosen by: an operator's deploy direction, else left / right by its facing. */
  _facing(v) {
    const d = typeof v?.dir === 'string' ? v.dir.toUpperCase() : null;
    return d === 'UP' || d === 'DOWN' || d === 'LEFT' || d === 'RIGHT' ? d : this.pose(v).left ? 'LEFT' : 'RIGHT';
  }

  /** A unit's sim form now: the last form fx (form()), else the view's / its info's (a view built mid-battle). */
  formOf(v) {
    const id = v?.id ?? v?.info?.id;
    if (id != null && this.forms.has(id)) return this.forms.get(id);
    return v?.form ?? v?.info?.form ?? null;
  }

  /** The form → mode map the data gives an index unit (talents.js formModes), cached. */
  formMap(key) {
    if (!key || !this.idx) return null;
    let m = this.formMaps.get(key);
    if (m === undefined) { m = formModes(this.idx, key); this.formMaps.set(key, m); }
    return m;
  }

  /**
   * A form fx of a unit (shared/protocol.js fxForm — render/app.js passes every one, a late one too): its mode from now
   * on (mode()), and the talents' 重生 rows (TalentFx.form). Returns true when something official drew.
   */
  form(v, form, extra = null) {
    if (!v) return false;
    const id = v.id ?? v.info?.id;
    if (id != null) this.forms.set(id, typeof form === 'string' ? form : null);
    if (!this.idx || !this.ofx.active || typeof form !== 'string') return false;
    return this.talents.form(v, form, extra);
  }

  /** The view an attacker's last attack named (TalentFx: the target of a talent's added attack), or null. */
  lastTarget(id) {
    const t = this.lastTargets.get(id);
    return t && !t.destroyed && t.alive !== false ? t : null;
  }

  /**
   * The facing variant a prefab names for its owner (SwitchableBackEffect for a unit facing up, SwitchableRightEffect,
   * SwitchableEffectByFaceDirection), or null to keep it; 'common_empty' means none.
   */
  _variant(sw, v, pose) {
    const dir = typeof v?.dir === 'string' ? v.dir.toUpperCase() : null;
    if (sw.back && (pose.back || dir === 'UP')) return sw.back;
    if (sw.right && (!pose.left !== !!sw.reverse)) return sw.right;
    if (dir === 'UP' && sw.up) return sw.up;
    if (dir === 'DOWN' && sw.down) return sw.down;
    if (dir === 'LEFT' && sw.left) return sw.left;
    return null;
  }

  /**
   * PauseEffectIf: whether the effect hides now. Each kept condition pauses by its CheckType (1: while it holds, 2:
   * while it does not); one the renderer cannot answer (a flag no view shows, an immunity, a buff …) never pauses it,
   * and so fails `_requireAllConditions`.
   */
  _paused(pz, v, pose) {
    let any = false, all = !pz.unknown;
    for (const q of pz.conds) {
      let h = null;
      switch (q.kind) {
        case 'flag': if (q.flags.some((f) => SEEN_FLAGS.has(f))) h = q.flags.some((f) => abnormal(v, f)); break;
        case 'notFlag': if (SEEN_FLAGS.has(q.flags[0])) h = !abnormal(v, q.flags[0]); break;
        case 'combo': if (q.combo === 0) h = abnormal(v, 43); break; // AbnormalCombo SLEEPING
        case 'back': h = pose.back || (typeof v?.dir === 'string' && v.dir.toUpperCase() === 'UP'); break;
        case 'right': h = !pose.left; break;
        default: break;
      }
      const p = h !== null && (q.no ? !h : h);
      if (p) any = true; else all = false;
    }
    return pz.all ? all && pz.conds.length > 0 : any;
  }

  /**
   * Spawn an effect key on a view (o: { toward (view|point), flipFrom (view), track, follow, stick, strike, loop,
   * important, skip, data, clientDelay }): at its FollowMountPoint's point when it has one — the client keeps it there from its first
   * frame, with the point's rotation unless `_keepOriginRotation` (a weapon effect rides its bone: 安洁莉娜's staff glow,
   * 灰毫's muzzle flash; a 驭械术士's floating unit its Special point) —, else at its spawn location (MUZZLE_POINT and the
   * Special points with the point's rotation; DESIGN §33.11). `follow`: a held effect (a status, an aura, a skill's or
   * a talent's loop) keeps to the unit — a FollowOwner / FollowTileHeight one to its feet, any other moves with it as
   * a `_holdByOwner` prefab does —; `stick`: the effect keeps to the view's spawn point while it lives (what a projectile
   * places on its target); `strike`: the points as the attack clip poses them at its strike frame. A prefab not loaded
   * yet is placed by index.json's summary (`prefabs[key].spawn`, and `follow`: its FollowMountPoint's point, followed
   * from the first frame) and takes up its rotation, direction and pause behaviours once it has loaded (an idle loop
   * started in the battle's first frames used to sit at the HitPoint for good).
   */
  playOn(key, v, o = {}) {
    let k = lc(key);
    if (!k || !this.ofx.lib.has(k)) return null;
    if (k === YU_WALL_SOURCE) {
      const wall = new YuWall(this, v);
      this.walls.add(wall);
      return wall;
    }
    // (fork) the outfit's twin of the effect: by the unit it comes from (o.by, else the side it is turned from — the
    // attacker of a hit —, else the unit it plays on)
    k = this.skinKey(k, o.by || o.flipFrom || v);
    // (fork) the Steam Knight slice's Armor of the Empire look (view `skLook`): his effect's twin of that enemy, placed
    // by its skin's points (its SpecialPoint0 / 1 are Sword_A / Weapon_Hc, his own the other way round)
    // (a hit plays on its target: the twin follows the attacker, `o.by` / `o.flipFrom`, as the outfit twin above; only an
    // effect on him takes the skin's points)
    const twinOk = (o.by || o.flipFrom || v)?.skLook === 'empire' && EMPIRE_FX[k] && this.ofx.lib.has(EMPIRE_FX[k]);
    if (twinOk) k = EMPIRE_FX[k];
    const fbOk = !twinOk && !this.ofx.lib.has(k) && STMKGT_FALLBACK[k] && this.ofx.lib.has(STMKGT_FALLBACK[k]);
    if (fbOk) k = STMKGT_FALLBACK[k];
    const useEmpireSkin = (twinOk && v?.skLook === 'empire')
      || (fbOk && k.startsWith('enemy_vtsk_') && v?.info?.defId === 'enemy_1533_stmkgt' && !this.idx?.units?.enemy_1533_stmkgt);
    const empire = useEmpireSkin ? this.idx?.skins?.[EMPIRE_SKIN] || null : null;
    let def = this.ofx.lib.def(k);
    if (def && def.switchable) {
      const alt = lc(this._variant(def.switchable, v, this.pose(v)));
      if (alt === 'common_empty') return null;
      if (alt && alt !== k && this.ofx.lib.has(alt)) { k = alt; def = this.ofx.lib.def(k); }
    }
    // (`o.skin`: another index skin's points — the Steam Knight's ported Empire artillery leaves from the reskin's points;
    // else the drawn model's own, its outfit's points first: skinOfView)
    let skin = empire || (typeof o.skin === 'string' && this.idx?.skins?.[o.skin]) || this.skinOfView(v);
    const pose = this.pose(v);
    pose.strike = !!o.strike;
    let P = this._placing(def, def ? null : this.idx?.prefabs?.[k] || null, o);
    // (a point on the ground — a kit fx's tile, a projectile's target tile — is a map position, no unit: the client's
    // Effect._InitLocation sets no rotation, the prefab root keeps its own)
    if (!v.info) P.loaded = false;
    const pos = P.fmp ? mountPoint(skin, P.fmp.mount, pose) : spawnPoint(skin, P.spawn, pose);
    const ground = (v.z || 0);
    if (P.onGround) pos[2] = -ground;
    const place = { pos, groundZ: -ground, yaw: 0, mirror: false, flipY: false, mountRot: null, rootRot: null };
    // (fork) an effect drawn around the body at fixed offsets, scaled to our drawn body (BODY_SCALED_FX)
    if (bodyScaled(lc(key))) place.bodyScale = BODY_FX_SCALE;
    this._rotate(P, place, skin, pose);
    this._orient(def, place, pose, o, v);
    const sourceView = o.by || o.flipFrom || v;
    const activeMeta = this.ofx._activeMeta;
    const meta = o.meta || (activeMeta
      ? {
        sourceId: activeMeta.sourceId ?? viewId(sourceView),
        targetId: activeMeta.targetId ?? viewId(v),
        role: activeMeta.role || (o.loop ? 'buff' : 'cast'),
      }
      : {
        sourceId: viewId(sourceView),
        targetId: viewId(v),
        role: o.loop ? 'buff' : 'cast',
      });
    const opts = {
      track: o.track || null,
      data: o.data ?? null,
      loop: !!o.loop,
      important: !!o.important,
      skip: o.skip > 0 ? o.skip : 0,
      lead: o.lead > 0 ? o.lead : 0,
      speed: o.speed > 0 ? o.speed : 1,
      owner: v,
      onBody: !!o.onBody,
      ...(o.clientDelay !== undefined ? { clientDelay: o.clientDelay } : {}),
      ...(o.rootScale > 0 || (twinOk && EMPIRE_SCALE[k]) ? { rootScale: (o.rootScale > 0 ? o.rootScale : 1) * (twinOk && EMPIRE_SCALE[k] || 1) } : {}),
      ...(twinOk && EMPIRE_DELAY[k] ? { delayShift: EMPIRE_DELAY[k] } : {}),
      meta,
    };
    // the owner each frame: FollowMountPoint keeps the effect on the unit's point (and its rotation), a held effect
    // moves with the unit (`keep`), FollowDirection turns it with the unit, PauseEffectIf hides it while the unit shows
    // a condition; a prefab with chained effects (OnPlayEmitter: system.js FxHandle._start hands them this track) has
    // one for them
    const stick = !!o.stick;
    if (!o.track && (P.follow || P.keep || stick || o.turn || !def || def.direction || def.pause || def.onPlay?.length)) {
      let d = def;
      const at0 = [pose.ux ?? pose.x, pose.uy ?? pose.y, pose.uz ?? pose.z], kept = new WeakMap(), chained = new Map();
      opts.track = (fx) => {
        if (!v || v.destroyed) return;
        // (fork) an effect started before the index had loaded had no skin: its point stayed the fallback over the feet,
        // unturned, for its whole life (the Steam Knight's charge glow, 1.4 s into a battle)
        if (!skin) skin = (useEmpireSkin && this.idx?.skins?.[EMPIRE_SKIN]) || (typeof o.skin === 'string' && this.idx?.skins?.[o.skin]) || this.skinOfView(v);
        if (!d) {
          d = this.ofx.lib.def(k);
          if (d) {
            // loaded now: its own placement (a FollowOwner, `_keepOriginRotation`), and once the rotation and the
            // direction it takes at its spawn (a mount point's, FLIP_TWO_SIDE, towards the target)
            P = this._placing(d, null, o);
            if (!v.info) P.loaded = false;
            const pl = { yaw: fx.yaw, mirror: fx.mirror, flipY: fx.flipY, mountRot: null, rootRot: null };
            this._rotate(P, pl, skin, pose);
            this._orient(d, pl, pose, o, v);
            fx.yaw = pl.yaw; fx.mirror = pl.mirror; fx.flipY = pl.flipY; fx.mountRot = pl.mountRot; fx.rootRot = pl.rootRot;
          }
        }
        const p = this.pose(v);
        // a chained effect by its own prefab: its FollowMountPoint keeps it on its point, its `_holdByOwner` with the unit
        let Q = P;
        if (d && fx.def && fx.def !== d) {
          Q = chained.get(fx.def);
          if (!Q) {
            chained.set(fx.def, Q = this._placing(fx.def, null, {}));
            if (!v.info) Q.loaded = false;
            // its rotation is its own spawn location's (the client plays it on the unit as any other effect), not its
            // parent's
            const pl = { mountRot: null, rootRot: null };
            this._rotate(Q, pl, skin, p);
            fx.mountRot = pl.mountRot; fx.rootRot = pl.rootRot;
          }
        }
        // (fork, 2026-12-13) a chained effect without a FollowMountPoint of its own is also placed by its own spawn
        // location and held by its own `_holdByOwner`, not on its parent's point: the client creates it on the owner
        // unless its emitter says `_useSourceEffectPos` (system.js FxHandle._start). Before, 空弦 S3's
        // `archet_skill_03_buff_02` (spawn FOOT_POINT) rode her bow's Special point, and swung with it
        const own = Q !== P && !Q.fmp && !fx.handle?.opts?.srcPos;
        if (own && !kept.has(fx)) {
          const sp = spawnPoint(skin, Q.spawn, p);
          fx.anchor[0] = sp[0]; fx.anchor[1] = sp[1]; fx.anchor[2] = Q.onGround ? -(v.z || 0) : sp[2];
          fx.groundZ = -(v.z || 0);
          kept.set(fx, [p.ux ?? p.x, p.uy ?? p.y, p.uz ?? p.z]);
        }
        const G = Q.fmp || own ? Q : P;
        if (G.follow) {
          mountPoint(skin, G.follow.mount, p, fx.anchor);
          if (G.onGround) fx.anchor[2] = -(v.z || 0);
          fx.groundZ = -(v.z || 0);
          if (Q.rotFollow && Q.loaded) fx.mountRot = mountRotation(skin, Q.rotKind, p, fx.mountRot || [0, 0, 0, 1]);
        } else if (stick && !own && v.alive !== false) {
          const sp = spawnPoint(skin, P.spawn, p);
          fx.anchor[0] = sp[0]; fx.anchor[1] = sp[1]; fx.anchor[2] = P.onGround ? -(v.z || 0) : sp[2];
          fx.groundZ = -(v.z || 0);
        } else if ((own ? Q.keep : P.keep || Q.keep) && v.alive !== false) {
          // held by the unit: it moves with the unit, its offset from the feet as it started (the client holds such an
          // effect on its owner: `_holdByOwner`) [src: GameAssembly.dll Entity.HoldEffect RVA 0x726120: the effect's
          // transform SetParent(Transform p) — world position kept, so its starting offset — to the entity's vtable slot
          // 79 get_effectTransform (Unit._effectTransform, its prefab's `Effects` node: a child of the unit root beside
          // `Graphic`; CN charpack char_1015_aglna2 Character._effectTransform)]
          // (fork) So it follows the unit's own place and height, not its drawn body's: a graphic follow offsets only the
          // graphic holder (GraphicFollowController.Tick RVA 0xAF6340 → Unit.RefreshGraphicHolderPosForFollow), and so
          // does a take-off lift (Unit.SetGraphicHolderHeightOffset RVA 0xB1C110 → DoSetGraphicHolderHeight). 予愿安洁莉娜
          // S2's ground wave (aglna2_skill_02_fly_range_01, `_holdByOwner` 1) stays on her tile and sweeps on at its own
          // pace while she flies ahead (user, 2026-11-15)
          let at = kept.get(fx);
          if (!at) kept.set(fx, at = at0.slice());
          const px = p.ux ?? p.x, py = p.uy ?? p.y, pz = p.uz ?? p.z;
          fx.anchor[0] += px - at[0]; fx.anchor[1] += py - at[1];
          fx.anchor[2] = P.onGround ? -(v.z || 0) : fx.anchor[2] - (pz - at[2]);
          at[0] = px; at[1] = py; at[2] = pz;
          fx.groundZ = -(v.z || 0);
        }
        if (d && d.direction) {
          const pl = { yaw: fx.yaw, mirror: fx.mirror, flipY: fx.flipY, mountRot: fx.mountRot };
          this._orient(d, pl, p, {}, v);
          fx.yaw = pl.yaw; fx.mirror = pl.mirror; fx.flipY = pl.flipY;
        }
        if (d && d.pause) fx.hidden = this._paused(d.pause, v, p);
        // (fork) `turn`: the player's own direction for it each frame, after the placing above (skillfx.js SUMMON_FX
        // `aim`: a summon shell turned along its flight)
        if (o.turn) o.turn(fx);
      };
    }
    return this.ofx.spawn(k, place, opts);
  }

  /**
   * Where an effect sits on its unit, from its descriptor or — not loaded yet — index.json's summary `sum` (`spawn`,
   * `follow`: a FollowMountPoint's MountPointType): `spawn` its spawn location (HIT without either); `fmp` its
   * FollowMountPoint, followed from the first frame; `follow` the point it keeps to — the FollowMountPoint's, else for a
   * held loop (o.follow) a FollowOwner's / FollowTileHeight's (the feet); `rotKind` the rotation it takes (_rotate): a
   * FollowMountPoint without `_keepOriginRotation` its point's every frame (`rotFollow`; FOOT: 'foot', the face's
   * skeleton root), else its spawn location's once (mounts.js spawnRotation: 'graphic' — FOOT / HIT / HEAD, the
   * unit's Graphic tilt —, MUZZLE_POINT's or a Special point's, else none: the identity), which a FollowMountPoint with
   * `_keepOriginRotation` keeps; `loaded` false for a summary (no rotation until the descriptor says); `onGround` a
   * ground spawn; `keep` no point to keep to, but the unit holds it — a held effect (o.follow), a `_holdByOwner`
   * prefab —: it moves with the unit.
   */
  _placing(def, sum, o) {
    const spawn = def ? def.spawn : Number.isInteger(sum?.spawn) ? sum.spawn : 2;
    const fmp = def ? (def.follow && !def.follow.owner ? def.follow : null) : Number.isInteger(sum?.follow) ? { mount: sum.follow } : null;
    const follow = fmp || (o.follow && def?.follow) || null;
    let rotKind = null, rotFollow = false;
    if (def) {
      if (fmp && !fmp.keepRot) { rotKind = fmp.mount === 0 ? 'foot' : mountKind(fmp.mount); rotFollow = !!rotKind; }
      else rotKind = spawnRotation(spawn);
    }
    const keep = !follow && (!!o.follow || !!def?.holdByOwner);
    return { spawn, fmp, follow, rotKind, rotFollow, loaded: !!def, onGround: GROUND_SPAWNS.has(spawn) && !fmp, keep };
  }

  /**
   * The rotation of an effect on a unit (_placing): a point's world rotation — the Graphic tilt, the facing turn, the
   * bone's angle — as `mountRot` (it faces with the unit: FLIP_TWO_SIDE adds no flip, _orient), else the spawn
   * location's as `rootRot`: the unit's Graphic tilt for FOOT / HIT / HEAD — no facing turn: FLIP_TWO_SIDE still flips
   * it — and the identity for the others (both replace the prefab root's own rotation, as the client's
   * Effect._InitLocationFromEntity does). Before 0.3.1 (history §34.6) FOOT / HIT / HEAD effects took no tilt: an effect
   * authored standing lay on the board (荒芜拉普兰德 S3's seal, 能天使 S3's light bars, 灰毫 S2's smoke over her legs).
   */
  _rotate(P, place, skin, pose) {
    place.mountRot = null; place.rootRot = null;
    if (!P.loaded) return;
    if (P.rotKind === 'graphic') place.rootRot = graphicRotation(skin);
    else if (P.rotKind) place.mountRot = mountRotation(skin, P.rotKind, pose);
    else place.rootRot = ID_ROT;
  }

  /**
   * Direction of an effect (ParticleEffect `_rotateType`): FLIP_TWO_SIDE turns the `_rotationY` helper 180° (or
   * mirrors the effect without one) for a left-facing owner — a hit by the blow's side —; FOUR_DIRECTION / ANY_DIR
   * turn towards the target, or along the owner's body direction (`_useBodyRotation`: an operator's deploy direction,
   * an enemy's facing); FOUR_DIRECTION snaps to the four directions.
   */
  _orient(def, place, pose, o, v) {
    if (!def) return;
    const rt = def.rotateType;
    // an effect that takes its mount point's rotation faces with the unit already (the FaceSwitcher's turn is part of
    // that rotation): FLIP_TWO_SIDE adds no flip of its own [ASSUMED]
    if (rt === 1 && place.mountRot) return;
    if (rt === 1) {
      let left = pose.left;
      if (o.flipFrom) left = o.flipFrom.x > pose.x; // a blow from the right splashes to the left
      const flip = left !== def.leftIsDefault;
      if (def.rotY >= 0) place.flipY = flip; else place.mirror = flip;
    } else if (rt === 2 || rt === 4) {
      let a;
      // CastEffectOptions.CreateEffect (official client): useFourDirectionalFace selects the owner's
      // four-direction vector, not owner→target. Wild Mane S2 sets it; her hit row does not.
      if (o.fourFace || def.useBodyRotation || !o.toward) a = bodyYaw(v, pose);
      else {
        const dx = o.toward.x - pose.x, dy = o.toward.y - pose.y;
        a = Math.abs(dx) + Math.abs(dy) > 1e-4 ? Math.atan2(dy, dx) : bodyYaw(v, pose);
      }
      // (fork) art authored off its `_mainDir` (FX_ATTACK_LINES `artYaw`)
      if (o.artYaw) a += o.artYaw;
      if (rt === 2) a = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
      place.yaw = a;
    }
  }

  /**
   * The keys an emitter row plays now (index.json Emit, DESIGN §33.12): nothing after the unit's first attack for an
   * `onlyOnce` row, `hookEffectAfterFirstAttack` from its second attack on; directionType 0 (NONE) its first slot; a
   * directional row its slot for the owner's facing (`slots`, Torappu.SharedConsts.Direction: 0 UP, 1 RIGHT, 2 DOWN,
   * 3 LEFT; null = nothing), its first key without `slots` (an index written before Phase 1b).
   */
  _rowKeys(e, v, nth) {
    if (!e) return [];
    if (nth > 0 && e.onlyOnce) return [];
    if (nth > 0 && e.hookEffectAfterFirstAttack) return [e.hookEffectAfterFirstAttack];
    const keys = (e.effects || []).filter(Boolean);
    if (!e.directionType || !Array.isArray(e.slots)) return keys.slice(0, 1);
    const k = e.slots[this._dirIndex(e.directionType, v)];
    return k ? [k] : [];
  }

  /**
   * The facing a directional row picks its slot by: L_OR_R (1) the side the unit faces, U_OR_D (2) its back view
   * (facing up) or front view, the four-direction types (3 FOUR_DIR, 4 UD_OR_LR, 5 FOUR_DIR_FIXED) an operator's deploy
   * direction, else the view's facing. [ASSUMED] (the client's choice is engine code).
   */
  _dirIndex(type, v) {
    const pose = this.pose(v);
    const d = typeof v?.dir === 'string' ? v.dir.toUpperCase() : null;
    if (type === 1) return pose.left ? 3 : 1;
    if (type === 2) return pose.back || d === 'UP' ? 0 : 2;
    const i = d ? DIRS.indexOf(d) : -1;
    return i >= 0 ? i : pose.back ? 0 : pose.left ? 3 : 1;
  }

  /**
   * An attack's cast rows (`cast` on the attacker, `castTarget` / `inputTarget` on its target) for a phase: 'start' —
   * the rows that start with the cast (ON_CAST_START; the wind-up began), 'strike' — the others (ON_SPELL_ON: the
   * attack fires), 'all' — both at the strike (an attack nobody wound up). A looping row stops when the attack clip
   * ends (`info.left` s, from the wind-up) or after CAST_LOOP_S; `info.skip` starts the effects that far in;
   * `info.owner` false: the target rows only (another target of the same attack).
   */
  _casts(a, src, tgt, phase, info = {}) {
    const nth = this.attackN.get(src.id ?? src.info?.id) || 0;
    for (const [rows, onTarget] of [[a.cast, false], [a.castTarget, true], [a.inputTarget, true]]) {
      if (!onTarget && info.owner === false) continue;
      for (const e of rows || []) {
        const first = e.startEvent == null || CAST_START_EVENTS.has(e.startEvent);
        if ((phase === 'start' && !first) || (phase === 'strike' && first) || (onTarget && !tgt)) continue;
        const skip = phase === 'start' ? info.skip : 0;
        const lead = phase === 'all' && first ? info.lead : 0;   // (fork) an attack not wound up (attack)
        const speed = info.speed;                                // (fork) the attack's playback speed (abilitySpeed)
        for (const k of this._rowKeys(e, src, nth)) {
          // the rows of the strike sit where its attack clip poses the unit's points at the strike frame
          const h = onTarget
            ? this.playOn(k, tgt, { toward: beyond(src, tgt), flipFrom: src, skip, lead, speed })
            : this.playOn(k, src, { toward: tgt, fourFace: !!e.useFourDirectionalFace, skip, lead, speed, strike: phase !== 'start' });
          // a looping row stops at its end event (the cast's end); so does a looping prefab on a one-shot row, which
          // would otherwise never end (known once loaded: decided when the time comes)
          if (h) {
            const loopRow = !e.oneshot;
            const stopAfter = (phase === 'start' || phase === 'strike') && info.left > 0
              ? Math.min(3, info.left)
              : CAST_LOOP_S;
            setTimeout0(this.ofx, {
              stop: () => {
                if (loopRow || this.ofx.lib.def(h.key)?.isLoop) h.stop({ cast: true });
              },
            }, stopAfter, true);
          }
        }
      }
    }
  }

  /**
   * What one 'atk' of a unit plays from its mode (index v2, DESIGN §33.12): the mode's `combat` — the blow on a blocker —
   * for a melee blow of a unit that blocks or is blocked (UF.BLOCKED) or when the mode has no `attack`, else its
   * `attack`; the attacks that fire (pickAttacks: a group's sub-abilities); their rows as their emitters allow (_rowOk);
   * a MultiHit emitter's grouped hit rows as the hit groups (with its loop / random / once settings; its rows without a
   * group only with `keepBaseHitEffect`); the first projectile, and (index v3) the shots of the ability firing it — its
   * mount, a mount group's points, its follow-up shots (skills.js shotOf) — and its class (`shotClass`: a ranged ability
   * flies for show when the sim makes the attack melee, attack()). Index v1's attacks have none of these fields and pass
   * through unchanged.
   * @returns {{ cast: any[], castTarget: any[], inputTarget: any[], hit: any[], groups: any[][]|null, hitOpts: any, projectileKey: string|null, shot: any, shotClass: string|null }|null}
   */
  _attackSet(u, m, src, tgt, kind, nth, only = null) {
    if (!m) return null;
    let a = m.attack || null;
    // (fork) `opts.alwaysCombat(src)`: a unit whose every blow is its combat (the Steam Knight slice: his `attack` has no
    // rows, and he also strikes enemies his neighbours block while he blocks nobody — no laser then)
    if (m.combat && (!a || this.opts?.alwaysCombat?.(src) || (kind === 'none' && ((src.flags | 0) & UF.BLOCKED)))) a = m.combat;
    if (!a) return null;
    const heal = !!tgt && !tgt.isEnemy && !src.isEnemy;
    const id = src.id ?? src.info?.id;
    let mem = this.picks.get(id);
    if (!mem) { mem = new Map(); this.picks.set(id, mem); }
    const list = pickAttacks(a, { heal, ranged: !!kind && kind !== 'none', blocked: !!((src.flags | 0) & UF.BLOCKED), only }, seedOf(id, nth), 0, nth, mem);
    const set = { cast: [], castTarget: [], inputTarget: [], hit: [], groups: null, hitOpts: null, projectileKey: null, shot: null, shotClass: null };
    const modeIdx = (u?.modes || []).indexOf(m);
    for (const x of list) {
      const ems = Array.isArray(x.emitters) ? x.emitters : [];
      const ok = (r) => this._rowOk(r, ems[r?.emitter], src, nth, modeIdx);
      for (const f of ['cast', 'castTarget', 'inputTarget']) for (const r of x[f] || []) if (ok(r)) set[f].push(r);
      for (const r of x.hit || []) {
        if (!ok(r)) continue;
        const em = ems[r.emitter];
        const multi = em?.class === 'MultiHitUberEffectEmitter';
        if (multi && Number.isInteger(r.group)) {
          if (!set.groups) {
            set.groups = Array.from({ length: Math.max(r.group + 1, Number(em.groups?.hitGroups) | 0) }, () => []);
            set.hitOpts = { loop: em.useLoopHitEffect === 1, random: em.useRandomHitEffect === 1, once: em.oncePerTarget === 1 };
          }
          (set.groups[r.group] || (set.groups[r.group] = [])).push(r);
        } else if (multi && (Number(em.groups?.hitGroups) | 0) > 0 && em.keepBaseHitEffect !== 1) {
          // a MultiHit emitter's own rows without a group give way to its groups unless it keeps them (none in this client)
        } else set.hit.push(r);
      }
      if (!set.projectileKey && lc(x.projectileKey)) { set.projectileKey = lc(x.projectileKey); set.shot = shotOf(x, this.idx.projectiles); set.shotClass = x.class || null; }
    }
    return set;
  }

  /**
   * Whether an emitter row plays on this attack (index v2): an UberAnimation replace group's row (`anim`) when the
   * attack plays its animation — the group animations replace `sourceAnimKey` in turn by the unit's attack count for
   * `loopType` 0 (LOOP), at random for 1 (RANDOM: index v3's `loopTypeName`; a seeded pick by unit id × attack count, the
   * same in a replay); an InCertainMode emitter's in its mode (`activeMode`: the mode's index); a VigilWolf row bound to
   * a buff of its owner (`buffKey`) while the 狼群 holds that buff by its 狼影 count (wolfHolds); a row bound to a buff no
   * view shows never.
   */
  _rowOk(r, em, src, nth, modeIdx) {
    if (!r) return false;
    if (r.buffKey) return em?.class === 'VigilWolfEffectEmitter' && wolfHolds(src, r.buffKey);
    if (em?.class === 'UberEffectEmitterInCertainMode' && Number.isInteger(em.activeMode) && modeIdx >= 0 && em.activeMode !== modeIdx) return false;
    if (r.anim && em?.class === 'UberAnimationEffectEmitter') {
      const anims = Array.isArray(em.replaceAnims) ? em.replaceAnims : [];
      if (!anims.length) return true;
      return r.anim === replacedAnim(em, src.id ?? src.info?.id, nth);
    }
    return true;
  }

  /**
   * An attack's wind-up began (render/app.js: the attacker's Spine clip starts so that its strike frame lands with the
   * 'atk' event): the cast rows that start with the cast play now. info: { skip (s of the clip the wind-up started
   * past), left (s until the clip ends), skillOn (whether the owner's skill is on at the strike: the look-ahead saw its
   * 'skill' event queued before the 'atk') }. While the skill is on, its own attack's rows replace the mode's
   * (SkillFx.attackFx).
   */
  _withMeta(meta, fn) {
    const prev = this.ofx._activeMeta;
    this.ofx._activeMeta = meta || null;
    try {
      return fn();
    } finally {
      this.ofx._activeMeta = prev;
    }
  }

  castStart(src, tgt, kind, info = {}) {
    if (!this.ofx.active || !src || !this.idx || CHAIN.has(kind)) return false;
    kind = this._combatKind(src, tgt, kind, info.skillOn);
    const sk = this.skills.attackFx(src, tgt, kind, info.skillOn);
    const u = this.unitOf(src);
    const nth = this.attackN.get(src.id ?? src.info?.id) || 0;
    const set = sk?.replace ? null : this._attackSet(u, this.mode(u, src, info.skillOn), src, tgt, kind, nth);
    const meta = { sourceId: viewId(src), targetId: viewId(tgt), role: 'cast' };
    return this._withMeta(meta, () => {
      // a funnel shot's casts on its floating unit (耶拉's token) start with the owner's wind-up
      const fun = this.funnels.castStart(src, tgt, kind, info);
      if (!set && !sk) return fun;
      info = { ...info, speed: this.abilitySpeed(src) };
      if (set) this._casts(set, src, tgt, 'start', info);
      if (sk) this.skills.casts(sk, src, tgt, 'start', info);
      return true;
    });
  }

  /**
   * (fork) The playback speed an attack of `src` gives its effects (the client: the ability's playbackSpeed, handed to
   * each effect its emitters create — Effect.setPlayback caps it per prefab): its attack clip's own speed at its attack
   * interval and its ability's `_maxAnimScale` (its data record's attackAnim.maxScale; SpineActor.abilitySpeed); 1 without
   * a Spine actor or an interval.
   */
  abilitySpeed(src) {
    if (!src?.actor?.abilitySpeed) return 1;
    let rec;
    try { rec = src.info ? this.opts?.record?.(src.info) : null; } catch { rec = null; }
    const s = src.actor.abilitySpeed(Number(src.atkInterval), rec?.attackAnim?.maxScale);
    return Number.isFinite(s) && s > 0 ? s : 1;
  }

  /**
   * (fork) The clip of the attack whose effects are about to play, for an operator in ATTACK_CLIPS: the pick _attackSet
   * and _rowOk make (the unit's seed and attack count), so a stab's effects come with the stab. Null when no such pick
   * decides it (a mode with one attack, a pick by the unit's state) or the skill's own rows replace the mode's: the
   * actor's roles decide, as for every other unit. `strike`: asked at the 'atk' itself, where the next target of one attack
   * is the same attack (`attack`: the same frame), not the count's next.
   */
  attackClip(src, tgt, kind, skillOn, strike = false) {
    if (!src || src.isEnemy || !this.idx || CHAIN.has(kind)) return null;
    const key = this.unitKeyOf(src);
    const row = key ? ATTACK_CLIPS[key] : null;
    if (!row) return null;
    const u = this.idx.units[key];
    const combat = this._combatKind(src, tgt, kind, skillOn);
    if (this.skills.attackFx(src, tgt, combat, skillOn)?.replace) return null;
    const on = this.skills.state(src, skillOn).on;
    if (on && row.skillRole) return null;
    const named = on ? row.modes?.[src.info?.skillIndex] : null;
    const m = (named && u.modes?.find((x) => x.name === named)) || this.mode(u, src, skillOn);
    // a skill with no mode of its own plays its role's clip (凛御银灰 S1's Skill_1_A), unless that role is the attack's (迷迭香 S1)
    if (!named && m?.name === 'Default' && on && src.actor?.roles?.skill?.via !== 'attack') return null;
    const blocked = !!((src.flags | 0) & UF.BLOCKED);
    const a = m?.combat && (!m.attack || (combat === 'none' && blocked)) ? m.combat : m?.attack;
    if (!a) return null;
    const id = src.id ?? src.info?.id;
    const again = strike && this.castFrame.get(id) === this.skills.frame;
    const nth = Math.max(0, (this.attackN.get(id) || 0) - (again ? 1 : 0));
    const heal = !!tgt && !tgt.isEnemy;
    const list = pickAttacks(a, { heal, ranged: !!combat && combat !== 'none', blocked }, seedOf(id, nth), 0, nth, new Map(this.picks.get(id) || []));
    // the attack that names its clip: among parallel sub-abilities the one with the emitter (Haruka S3's FirstAttack)
    const swaps = (g) => (Array.isArray(g?.emitters) ? g.emitters : []).filter((e) => e?.replaceAnims?.length);
    const x = list.findLast((g) => swaps(g).length) || list[list.length - 1];
    const ems = swaps(x);
    if (!ems.length && !list.some((g) => g !== x && CLIP_PICK.test(g.select?.method || ''))) return null;
    const down = this._facing(src) === 'DOWN';
    const own = x.animKey || '';
    const em = (down && ems.find((e) => e.sourceAnimKey === `${own}_Down`)) || ems.find((e) => e.sourceAnimKey === own) || ems[0];
    const clip = em ? replacedAnim(em, id, nth) : own || String(x.node || '').split('/').pop();
    const official = row.map?.[m.name]?.[clip] ?? row.map?.['*']?.[clip] ?? clip;
    return (down && row.down?.[official]) || official;
  }

  /**
   * b.ev 'atk': the casts (those that start with the cast only when its wind-up did not play them: `wound`), the
   * projectile and the blow's hits, which wait for its damage (a melee or direct attack's hit rows on every HP hit of
   * its frame, a MultiHit emitter's groups by the hit's order; a projectile attack's rows with its projectile's hit). While
   * the owner's skill is on, the skill's part (SkillFx.attackFx): its own attack's rows, hit groups and projectile replace
   * the mode's, or its `each` rows join them; a 秘术师's stored energies leave with the attack (SkillFx.released). Round
   * 46: a 领主's ranged-kind 'atk' on the enemy it blocks is its Combat blow (_combatKind, R15); an attack the sim makes
   * melee whose official ability is a ranged one with a projectile (蒂比: RangedAttack, the sim's 天空行者 melee) flies
   * that projectile for show, at its own speed (R16) [ASSUMED: display only — the sim's damage lands at the blow, covered
   * until the drawn hit]; a direct ranged attack (no projectile of its own: 能天使's, a 阵法术师's beam) is drawn by its
   * official rows alone when it has any (R4). Returns true when the unit's official attack was drawn (the procedural
   * shot is skipped).
   */
  attack(src, tgt, kind, time, wound = false, o = {}) {
    if (!this.ofx.active || !src || !this.idx) return false;
    kind = this._combatKind(src, tgt, kind);
    const u = this.unitOf(src);
    const sk = this.skills.attackFx(src, tgt, kind);
    const id = src.id ?? src.info?.id;
    // one attack on several targets is one 'atk' per target in one tick: the attacker casts once (its target rows play
    // on each target), and it counts as one attack [ASSUMED: the same frame = the same attack]
    const again = this.castFrame.get(id) === this.skills.frame;
    const nth = Math.max(0, (this.attackN.get(id) || 0) - (again ? 1 : 0));
    const set = this._attackSet(u, this.mode(u, src), src, tgt, kind, nth, o.only || null);
    const a = sk?.replace ? null : set;
    if (tgt) this.lastTargets.set(id, tgt);
    // the 驭械术士's floating units (render/vfx/funnelfx.js): they leave home and hit with the attack, or fly the funnel
    // shot from their point; the body shot of another target of the same attack is not flown (`skipBody`)
    const fun = this._withMeta({ sourceId: id, targetId: viewId(tgt), role: 'cast' }, () => (
      this.funnels.attack(src, tgt, kind, time, again, wound)
    ));
    if (!a && !sk) return !!fun;
    this.castFrame.set(id, this.skills.frame);
    const phase = wound ? 'strike' : 'all';
    // (fork) not wound up: the clip shows its strike now, its cast began `lead` s earlier (SpineActor.attack strikeLead) —
    // the cast rows' FxDelay counts from there, so 莫斯提马's S3 wave (FxDelay 0.8 s) lands with the blow, not after it. No
    // attack clip to tell (her S3 swings are her skill's animation): the delayed parts show at the strike (UNWOUND_LEAD)
    const sl = src.actor?.strikeLead;
    const iv = Number(src.atkInterval);
    const lead = phase === 'all' ? (Number.isFinite(sl) ? Math.max(0, sl) : Math.min(UNWOUND_LEAD, iv > 0 ? iv : UNWOUND_LEAD)) : 0;
    const speed = this.abilitySpeed(src);
    const left = phase === 'strike' ? (src.actor?.windStrikeLeft || 0) : 0;
    this._withMeta({ sourceId: id, targetId: viewId(tgt), role: 'cast' }, () => {
      if (a) this._casts(a, src, tgt, phase, { owner: !again, lead, speed, left });
      if (sk) {
        this.skills.casts(sk, src, tgt, phase, { owner: !again, lead, speed, left });
        if (!again) { this.skills.attacked(sk); this.skills.attackLine(sk.U, src, tgt); }
      }
    });
    if (!again) this.attackN.set(id, nth + 1);
    // (fork) 丰川祥子's note launch (sim notes.js, kind 'note'): only her casts (the swing) — the note flies on its own
    // path and strikes later (render/fx/notes.js, officialNotes.js), so neither the mode's projectile nor its hits play here
    if (kind === 'note') return true;
    // the hit rows wait for the damage (each target hit: HitEffectOptions); useOwnerToTargetDirection turns the hit
    // along the blow
    // (fork) at the attack's playback speed (abilitySpeed): the client's hit effects come from the attack's emitter
    const keysOf = (rows) => rows.flatMap((e) => this._rowKeys(e, src, nth).map((k) => ({ k, along: !!e.useOwnerToTargetDirection, speed })));
    const hits = keysOf(a?.hit || []);
    // the projectile: a ranged skill attack's own, else the mode's (a sub-ability's)
    // (fork) a DuoRangedAttack (indexGaps.js DUO_PROJECTILES, the client's CreateProjectile: m_targetCount & 1): its
    // odd-numbered targets of one attack fly its duo projectile
    const tn = again ? (this.targetN.get(id) || 0) + 1 : 0;
    this.targetN.set(id, tn);
    const duo = !sk?.projectile && (tn & 1) ? DUO_PROJECTILES[this.unitKeyOf(src)] : null;
    const pk = sk?.projectile || (duo && this.idx.projectiles[duo] ? duo : null) || set?.projectileKey || null;
    const proj = pk ? this.idx.projectiles[pk] : null;
    const isShot = kind && kind !== 'none';
    const tid = tgt ? tgt.id ?? tgt.info?.id : null;
    // the hit groups (the mode's MultiHit ones, the skill's) and the buffs the skill's attack puts on the target wait
    // for the damage, ranged or not
    const rec = { hits, src, t: time, n: 0, hitT: null, window: MELEE_WINDOW, seed: seedOf(id, nth) };
    if (a?.groups) { rec.modeGroups = a.groups.map(keysOf); rec.modeOpts = a.hitOpts; }
    if (sk && (sk.fx.hit.length || sk.buffs.length)) { rec.groups = sk.fx.hit; rec.hitOpts = sk.fx.hitOpts; rec.buffs = sk.buffs; rec.U = sk.U; }
    // (fork) the blow's hit rows for its splash victims (hitHint '@attack')
    if (!again && id != null) this.lastBlow.set(id, { hits, groups: rec.modeGroups || null, t: time, src });
    const grouped = !!(rec.groups || rec.modeGroups);
    // a sim-melee attack whose official ability is a ranged one with a projectile (蒂比): the projectile flies for show
    const heal = !!tgt && !tgt.isEnemy && !src.isEnemy;
    const display = !isShot && !!proj && !!tgt && !src.isEnemy && !sk?.projectile && fitsAttack(set?.shotClass, { heal, ranged: true });
    const flies = !!proj && !!tgt && (isShot || display);
    if (flies && fun?.skipBody) return true;
    if (flies) {
      // index v3: where the shot leaves (mount, a mount group's points) and its follow-up shots (skills.js shotOf); the
      // attack's hit rows play with its projectile's hit (none of the index's projectiles has an onHit and rows both:
      // 能天使 S2/S3, 录武官, 烛煌 S3 have only rows), its hit groups on the damage
      const shot = sk?.projectile ? sk.shot : set?.shot;
      const mount = this._shotMount(shot, id, nth);
      const fo = { hits: grouped ? [] : hits };
      if (mount != null) fo.mount = mount;
      if (display) fo.dur = this._displayTime(proj, src, tgt);
      const hitAt = this._fly(proj, src, tgt, kind, time, fo);
      this._withMeta({ sourceId: id, targetId: tid, role: 'cast' }, () => {
        if (!again) this._followUps(shot, pk, src, tgt, kind, time, mount);
        this.skills.released(src, tgt, kind, time);
      });
      if (grouped) { rec.hits = []; rec.window = (fo.dur || this._flightTime(src, tgt, kind)) + ARRIVAL_WINDOW; this.melee.set(tid, rec); }
      // (fork) a skill whose hits mark the ground (skills.js FX_HIT_TILES, 烛煌 S2): its damage places the tile effect
      else if (tid != null) {
        const tileU = this.skills.tileOwner(src);
        if (tileU) this.melee.set(tid, { hits: [], src, t: time, n: 0, hitT: null, seed: rec.seed, tileU, window: (fo.dur || this._flightTime(src, tgt, kind)) + ARRIVAL_WINDOW });
      }
      // a chain lightning's shot: its bounces (the sim's 'chain' / 'chainHeal' events) draw its line from here (chain())
      const line = projectileParts(proj).chain;
      if (line && tid != null) this.chains.set(tid, { proj, rows: fo.hits, src, line, at: this.ofx.time + hitAt, until: this.ofx.time + hitAt + CHAIN_WINDOW });
      return true;
    }
    if (!isShot && tgt) {
      // melee: the hit effects wait for the damage (else the generic hit by damage type)
      this.melee.set(tid, rec);
      return true;
    }
    // a ranged attack without a projectile of its own (a direct shot, a beam): the hits play on its damage, which the sim
    // lands after its own flight; its official rows stand for the attack when it has any (no procedural shot over them) —
    // not when its projectile is missing from the index (the procedural shot stands for that one)
    if (tgt && (hits.length || grouped)) {
      rec.window = this._flightTime(src, tgt, kind) + ARRIVAL_WINDOW;
      this.melee.set(tid, rec);
    }
    return !pk && this._drawable(a, sk, src, nth);
  }

  /**
   * Whether an attack's official part draws anything (a direct ranged attack, R4): the mode's rows — its casts in any
   * phase (a wound-up attack played its first ones already), hit rows, hit groups — or the skill's cast, range, aim and
   * hit rows, with a key the library has. Without any (the data missing) the procedural shot stays.
   */
  _drawable(a, sk, src, nth) {
    const has = (k) => { const kk = lc(k); return !!kk && this.ofx.lib.has(kk); };
    const rowHas = (e) => this._rowKeys(e, src, nth).some(has);
    const entryHas = (e) => !!e && (has(e.key) || (Array.isArray(e.slots) && e.slots.some(has)));
    if (a) {
      for (const f of ['cast', 'castTarget', 'inputTarget', 'hit']) if ((a[f] || []).some(rowHas)) return true;
      if ((a.groups || []).some((g) => (g || []).some(rowHas))) return true;
    }
    if (sk) {
      for (const list of [sk.fx.cast, sk.fx.range, sk.fx.aim]) if ((list || []).some(entryHas)) return true;
      if ((sk.fx.hit || []).some((g) => (g || []).some(entryHas))) return true;
    }
    return false;
  }

  /**
   * The kind an 'atk' is drawn as (R15). The sim names every attack of a 领主 — and of a 情报官 (伊内丝), whose modes hold
   * a ranged Attack and a melee Combat too — by its ranged kind, the enemy it blocks included; the client strikes that
   * enemy with the Combat ability (the mode's `combat`) and shoots the others. A ranged-kind 'atk' of an operator on an
   * enemy while both show UF.BLOCKED and the enemy stands within the block reach of its centre (BLOCK_REACH: the sim's
   * block radius) is drawn as a melee blow ('none') when its mode has both. [ASSUMED: the snapshot does not say who
   * blocks whom — an enemy that close is the operator's]
   */
  _combatKind(src, tgt, kind, skillOn) {
    if (!kind || kind === 'none' || kind === 'note' || CHAIN.has(kind) || !src || !tgt || src.isEnemy || !tgt.isEnemy) return kind;
    if (!((src.flags | 0) & UF.BLOCKED) || !((tgt.flags | 0) & UF.BLOCKED)) return kind;
    const reach = (tgt.flags | 0) & UF.FLYING ? BLOCK_REACH_AIR : BLOCK_REACH;
    if (!(Math.hypot(tgt.x - src.x, tgt.y - src.y) <= reach)) return kind;
    const u = this.unitOf(src);
    const m = u ? this.mode(u, src, skillOn) : null;
    return m && m.attack && m.combat ? 'none' : kind;
  }

  /**
   * The flight of a projectile flown for show (a sim-melee attack, R16): the distance at the projectile's own speed
   * (index.json movement `speed`, tiles per s), else the sim's arrow speed.
   */
  _displayTime(proj, src, tgt) {
    const sp = Number(proj?.movement?.speed);
    const speed = sp > 0 ? sp : this.opts.speed ? this.opts.speed('arrow') : 12;
    return Math.max(0.04, Math.min(1.5, Math.hypot(tgt.x - src.x, tgt.y - src.y) / speed));
  }

  /** The MountPointType a shot leaves from (a mount group's point in turn or at random by attack count), or null (muzzle). */
  _shotMount(shot, id, nth) {
    if (!shot) return null;
    const g = shot.mountGroup;
    if (g && g.mounts.length) return g.mounts[(g.random ? seedOf(id, nth) : nth) % g.mounts.length];
    return shot.mount;
  }

  /**
   * A multi attack's follow-up shots (index v3 `additionalTimes`, every `triggerDelta` s, flying `additionalProjectile(s)`
   * else the attack's own): drawn only — the sim deals all of the attack's hits with the attack (its 'dmg' events) [ASSUMED].
   */
  _followUps(shot, pk, src, tgt, kind, time, mount) {
    if (!shot || !(shot.times > 0)) return;
    for (let i = 1; i <= shot.times; i++) {
      const key = shot.additional[i - 1] || pk;
      const proj = key ? this.idx.projectiles[key] : null;
      if (!proj) continue;
      const go = () => { if (tgt && !tgt.destroyed && tgt.alive !== false && src && !src.destroyed) this._fly(proj, src, tgt, kind, this.ofx.time, mount != null ? { mount, later: shot.delta > 0, followUp: true } : { later: shot.delta > 0, followUp: true }); };
      if (!(shot.delta > 0)) go();
      else setTimeout0(this.ofx, { stop: go }, shot.delta * i, true);
    }
  }

  /** The sim's flight time of a shot of `kind` from src to tgt (battle s). */
  _flightTime(src, tgt, kind) {
    const speed = this.opts.speed ? this.opts.speed(kind) : 12;
    return Math.max(0.04, Math.min(3, Math.hypot(tgt.x - src.x, tgt.y - src.y) / Math.max(0.1, speed)));
  }

  /**
   * A projectile's flight (DESIGN §33.12 Projectile, render/vfx/flight.js): its own flying effect (projectileParts
   * `main`: the projectile class's `_mainEffect`) from the shot's mount point as the attacker's model draws it now — the
   * muzzle bone at the strike frame (o.mount: a MountPointType instead — a 秘术师's stored energy leaves its slot, a
   * mount group's point) — to the target's HitPoint in the sim's flight time, homing on it; a ParacurveMovement lobs it
   * along the client's arc (`paracurve`: `raiseHeight` above the start), an AmiyaS2Movement wobbles it across its path
   * (`wobble`), and a HarpoonRenderer's rope (`rope`) runs from the mount point as it is drawn to the head while it
   * flies, then fades from the shooter to the target. A chain lightning's line (`chain`) is not flown: the client plays
   * it between the chain's targets as the shot reaches them (the sim's 'chain' bounces: chain()). As it starts,
   * the effects the projectile puts on its target and on the target's tile (index.json `toTargetOnStart` /
   * `toTileOnStart`: EffectBehaviour _effectsToTargetWhenStart / _effectsToTileWhenStart — 溯光星源 S3's lightning
   * falling on the target, 迷迭香's blades) play there, turned by the shot's side and kept on the target. A projectile
   * with no flying effect of its own is a timer whose hit lands at the end of its life (_alwaysHitTraceTargetInTheEnd):
   * its hit waits for its life when that is longer than the sim's flight (up to TIMER_HIT_MAX), the target's damage
   * meanwhile covered (no procedural spark) [ASSUMED: the sim keeps its own flight time for the damage]. The hit plays the
   * projectile's onHit and `o.hits`, the attack's own hit rows (R12); the damage or heal the sim lands for the shot before
   * the drawn hit is the shot's (`_expect`, R3 / R9; not for a drawn follow-up shot, `o.followUp`). `o.dur`: a flight
   * time of its own (a shot flown for show, R16). Returns the battle seconds until the hit.
   */
  _fly(proj, src, tgt, kind, time, o = {}) {
    const sSkin = this.skinOfView(src), tSkin = this.skinOfView(tgt);
    // the start: the mount point as the attack clip poses it at its strike frame (a follow-up shot: as it is drawn then);
    // a rope's end on the shooter follows the point as it is drawn
    const startAt = (out, strike = false) => {
      const pose = this.pose(src);
      pose.strike = strike;
      return Number.isInteger(o.mount) ? mountPoint(sSkin, o.mount, pose, out) : unitPoint(sSkin, 'muzzle', pose, out);
    };
    const from = startAt([0, 0, 0], !o.later);
    const to0 = unitPoint(tSkin, 'hit', this.pose(tgt));
    const dur = o.dur > 0 ? o.dur : this._flightTime(src, tgt, kind);
    const mv = proj.movement || {};
    const id = src.id ?? src.info?.id;
    const seed = seedOf(id, this.attackN.get(id) || 0);
    const arc = paracurve(mv, -from[2], -to0[2], Math.hypot(to0[0] - from[0], to0[1] - from[1]), seed);
    const wob = wobble(mv, seed);
    const parts = projectileParts(proj);
    for (const k of proj.onStart || []) this.playOn(k, src, { toward: tgt, strike: !o.later });
    const placed = this._startOnTarget(proj, src, tgt);
    const mainKey = parts.main && this.ofx.lib.has(parts.main) ? this.skinKey(parts.main, src) : null;
    const ropeKey = parts.rope && this.ofx.lib.has(parts.rope) ? this.skinKey(parts.rope, src) : null;
    // (fork, 2026-12-13) the projectile's own art (index.json `body`: 流星's arrow, her S2's beside its trail)
    const bodyKey = parts.body && this.ofx.lib.has(parts.body) ? this.skinKey(parts.body, src) : null;
    // a timer (no flying effect: 溯光星源 S3): its hit when the effect it put on its target lands, at the end of its life
    let hitAt = dur;
    if (!mainKey && !bodyKey) {
      const life = Number(parts.life);
      if (placed && life > dur && life <= TIMER_HIT_MAX) hitAt = life;
      if (hitAt > dur && tgt) this.pendingHit.set(tgt.id ?? tgt.info?.id, this.ofx.time + hitAt);
    }
    // the hit's time on the effects' clock (the render time `time` is another clock), the attack's rows, the damage covered
    const t0 = this.ofx.time;
    const rows = Array.isArray(o.hits) && o.hits.length ? o.hits : null;
    if (tgt && !o.followUp) this._expect(tgt, hitAt);
    if (!mainKey && !ropeKey && !bodyKey) { this._arrive(proj, tgt, to0, t0 + hitAt, rows, src); return hitAt; }
    const flight = { t: -1, dur, from, to: to0.slice(), pos: from.slice(), next: from.slice(), done: false, rope: null, body: null };
    // the flight at t battle s: the head and a point a little further on (its direction), homing on the target's point
    const step = (t) => {
      if (t === flight.t) return;
      if (tgt && !tgt.destroyed && tgt.alive !== false) unitPoint(tSkin, 'hit', this.pose(tgt), flight.to);
      flight.t = t;
      const k = Math.min(1, t / flight.dur);
      this._flightPoint(flight, arc, wob, k, t, flight.pos);
      this._flightPoint(flight, arc, wob, Math.min(1, k + 0.02), t + 0.02 * flight.dur, flight.next);
    };
    // a 回环射手's boomerang (the movement's `comeBack`): the hit, then the way back to the thrower (comeBack())
    const back = this._comeBack(proj, kind);
    // (fork, 2026-12-13) a follow-up disc of a 回环射手's attack leaves her hand too (the attack's 'atk' counted the first)
    if (back && o.followUp) src?.boomerangThrown?.();
    const finish = (fx) => {
      if (back && !flight.back) {
        // the end of its way out: its hit, then (a flying effect, the thrower still there) the way back
        this._arrive(proj, tgt, flight.to, hitAt > dur ? t0 + hitAt : null, rows, src);
        if (flight.rope !== fx && this._turnBack(flight, fx, back, src, sSkin, mv, seed)) return;
      }
      flight.done = true;
      // (fork, 2026-12-13) caught: the disc is back in a 回环射手's hand (render/units.js boomerangCaught)
      if (flight.back?.done) src?.boomerangCaught?.();
      // caught: the client clears a projectile's main effect as it stops (Projectile.ClearMainEffectIfNot → Effect.FinishMe),
      // and one without a `_delayToFinish` is recycled there and then — the boomerang does not fade on in the thrower's hands
      // (fork, 2026-12-13) the projectile's own art goes with the projectile, at once
      if (fx === flight.body && typeof fx.kill === 'function') fx.kill();
      else if (flight.back && !(fx.def?.delayToFinish > 0) && typeof fx.kill === 'function') fx.kill();
      else fx.stop(back ? {} : { hit: true });
      if (flight.rope && flight.rope !== fx) flight.rope.stop();
      if (flight.body && flight.body !== fx) { if (typeof flight.body.kill === 'function') flight.body.kill(); else flight.body.stop({ hit: true }); }
      this.flights.delete(flight);
      if (!back) this._arrive(proj, tgt, flight.to, hitAt > dur ? t0 + hitAt : null, rows, src);
    };
    const def = mainKey ? this.ofx.lib.def(mainKey) : null;
    const flipIfLeft = def ? def.flipIfLeft || !!def.flipYWhenLeft : false;   // (fork) FlipViaProjectileDirection too (effect.js)
    const projMeta = { sourceId: viewId(src), targetId: viewId(tgt), role: 'projectile' };
    const handle = mainKey ? this.ofx.spawn(mainKey, { pos: from.slice(), groundZ: -(src.z || 0), rootRot: ID_ROT }, {
      important: true,
      meta: projMeta,
      track: (fx) => {
        if (flight.done) return;
        if (flight.back) { if (!this._stepBack(flight, fx.time, src, sSkin)) { finish(fx); return; } } else step(Math.min(flight.dur, fx.time));
        // direction of travel (Unity frame): yaw in the board plane, pitch with the climb
        const p = flight.pos, q = flight.next;
        const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
        const horiz = Math.hypot(dx, dy);
        fx.anchor[0] = p[0]; fx.anchor[1] = p[1]; fx.anchor[2] = p[2];
        if (flipIfLeft && dx < 0) { fx.mirror = true; fx.yaw = Math.atan2(dy, -dx); } // mirrored art: +x after the mirror
        else { fx.mirror = false; fx.yaw = Math.atan2(dy, dx); }
        fx.pitch = horiz > 1e-5 || Math.abs(dz) > 1e-5 ? Math.atan2(-dz, horiz) : 0;
        if (flight.back ? flight.back.done : fx.time >= flight.dur) finish(fx);
      },
    }) : null;
    if (bodyKey) {
      // (fork, 2026-12-13) the projectile's own art: on the head of the flight, turned as the client turns the projectile
      // (ProjectileMovement.RotateToCertainDirection → MapUtil.FaceToWithCameraForward: Quaternion.LookRotation(the
      // camera's forward, the direction) — its local +y along the flight, its face to the camera; flight.js
      // faceCameraRotation); without a flying effect it flies the shot itself
      const drive = !handle;
      const camF = [0, 0, 1], dir = [0, 0, 0];
      flight.body = this.ofx.spawn(bodyKey, { pos: from.slice(), groundZ: -(src.z || 0), rootRot: [0, 0, 0, 1] }, {
        important: true,
        meta: projMeta,
        track: (fx) => {
          if (flight.done) return;
          if (flight.back) { if (drive && !this._stepBack(flight, fx.time, src, sSkin)) { finish(fx); return; } } else step(Math.min(flight.dur, fx.time));
          fx.anchor[0] = flight.pos[0]; fx.anchor[1] = flight.pos[1]; fx.anchor[2] = flight.pos[2];
          dir[0] = flight.next[0] - flight.pos[0]; dir[1] = flight.next[1] - flight.pos[1]; dir[2] = flight.next[2] - flight.pos[2];
          const tl = (this._camTilt() ?? 30) * Math.PI / 180;
          camF[0] = 0; camF[1] = Math.sin(tl); camF[2] = Math.cos(tl);   // the camera's forward in the Unity frame (_flightPoint)
          if (fx.rootRot) faceCameraRotation(camF, dir, fx.rootRot);
          if (drive && (flight.back ? flight.back.done : fx.time >= flight.dur)) finish(fx);
        },
      });
    }
    if (ropeKey) {
      // the rope: its LineRenderers from the shooter's mount point now to the head (effect.js linkLines; a world-space
      // line draws nothing before); without a head it flies the shot itself
      const drive = !handle && !flight.body;
      flight.rope = this.ofx.spawn(ropeKey, { pos: from.slice(), groundZ: -(src.z || 0), rootRot: ID_ROT }, {
        important: true,
        meta: projMeta,
        track: (fx) => {
          if (flight.done) return;
          step(Math.min(flight.dur, fx.time));
          fx.linkLines(startAt(fx.anchor), flight.pos);
          if (fx.time >= flight.dur) { if (drive) finish(fx); else fx.stop(); }
        },
      });
    }
    if (handle || flight.rope || flight.body) this.flights.add(flight);
    else this._arrive(proj, tgt, to0, t0 + hitAt, rows, src);
    return hitAt;
  }

  /**
   * A shot on a straight line over the field, no target (塔露拉 S3's 簇火: SkillFx._lanes): `key` from tile (x, y) in the
   * direction (dx, dy) at `speed` tiles / battle s for `len` tiles, over the ground under it (the client's
   * `_heightOverHighland` 0 [ASSUMED: the height of its tile]). Calls `onEnd` when the way is done; returns the handle.
   */
  flyLane(key, src, { x, y, dx, dy, len, speed, onEnd }) {
    const k = lc(key);
    if (!k || !this.ofx.lib.has(k) || !(speed > 0)) return null;
    const heightAt = this.ofx.ctx?.heightAt;
    const groundAt = (cx, cy) => {
      const h = typeof heightAt === 'function' ? Number(heightAt(Math.round(cy), Math.round(cx))) : NaN;
      return Number.isFinite(h) ? -Math.max(0, h) : 0;
    };
    const dur = len / speed, skin = this.skinKey(k, src);
    return this.ofx.spawn(skin, { pos: [x - 10, y - 9, groundAt(x, y)], groundZ: groundAt(x, y), rootRot: ID_ROT }, {
      important: true,
      meta: { sourceId: viewId(src), targetId: null, role: 'projectile' },
      track: (fx) => {
        const d = Math.min(len, speed * fx.time), cx = x + dx * d, cy = y + dy * d, z = groundAt(cx, cy);
        fx.anchor[0] = cx - 10; fx.anchor[1] = cy - 9; fx.anchor[2] = z; fx.groundZ = z;
        // (fork) a FlipViaProjectileDirection `_flipYWhenLeft` art (克莱门莎 S2's cabin) stays upright flying left too
        if ((fx.def?.flipIfLeft || fx.def?.flipYWhenLeft) && dx < 0) { fx.mirror = true; fx.yaw = Math.atan2(dy, -dx); }
        else { fx.mirror = false; fx.yaw = Math.atan2(dy, dx); }
        if (fx.time >= dur) { fx.stop({ hit: true }); onEnd?.(); }
      },
    });
  }

  /**
   * A point of a flight at fraction k (t battle s in): the ground track from the start to the target's point now, the
   * height of the Paracurve arc (else straight), the AmiyaS2 wobble across the path — perpendicular to it in the plane
   * the camera sees [ASSUMED: the projectile body faces its flight and the camera] — into `out`.
   */
  _flightPoint(f, arc, wob, k, t, out) {
    const a = f.from, b = f.to;
    out[0] = a[0] + (b[0] - a[0]) * k;
    out[1] = a[1] + (b[1] - a[1]) * k;
    out[2] = arc ? -arcHeight(arc, k, -b[2]) : a[2] + (b[2] - a[2]) * k;
    if (wob) {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const tl = (this._camTilt() ?? 30) * Math.PI / 180;
      const fy = Math.sin(tl), fz = Math.cos(tl);   // the camera's forward in the Unity frame
      const px = fy * dz - fz * dy, py = fz * dx, pz = -fy * dx;
      const l = Math.hypot(px, py, pz);
      if (l > 1e-6) {
        const w = wob.amp * Math.sin(wob.phase + 2 * Math.PI * wob.hz * t) / l;
        out[0] += px * w; out[1] += py * w; out[2] += pz * w;
      }
    }
    return out;
  }

  /**
   * The way back of a projectile whose movement comes back (index.json movement `comeBack` — the 回环射手 跃跃 and
   * 娜仁图亚: AdvancedMovement / ParacurveMovement.Comeback, GameAssembly of 2026-09-13): after its hit the client gives the
   * movement a new leg from where it is to the thrower's HitPoint (the source's hitMountPoint, followed) at its speed ×
   * `comeBackSpeedScale` (0.25: 15 → 3.75 tiles/s — PRTS 跃跃 "返回时飞行速度3.75", the sim's BOOMERANG_RETURN_SPEED), a
   * ParacurveMovement's again along its arc, and the flying effect plays on until the thrower catches it (before 0.3.1 it
   * stopped at the hit). The leg steps at that speed toward her HitPoint as it is now — a duration locked at the turn
   * reaches a thrower who has moved on the original ETA, faster than the come-back speed. Returns { speed } (tiles per
   * battle s: the sim's return speed for its boomerang kind) or null.
   * The client's pause at the hit is not 1 s. On a ParacurveMovement / NarantS3Movement `delayAfterReached` is only 0
   * or 1 (a flag, the same pair as AttachToTarget's `_delayAfterReached`) and `delayTime` is the seconds — 0.01 for
   * projectile_chr_caper_s2 / _s2_1 and projectile_chr_narant_s3 / _s3_1 / _s3_2. An AdvancedMovement has no
   * `delayTime`; its `delayAfterReached` is the seconds (0.01 for the come-back ones; 0 for narant_s2, whose onward
   * dash is `moveAheadTime`). amUpdateAfterReach waits the fixed-point at +0x110; pmUpdateAfterReach waits the raw
   * float at +0xec [ASSUMED: that float is `delayTime`]. 0.01 s is under one sim tick (1/30): the return projectile is
   * added in the hit's onHit and first moves on the next tick. 跃跃 S2 fires an extra projectile and 娜仁图亚 S3's blast
   * is the catch — neither skill hovers — so a drawn pause would put the effect behind the sim's catch. The visual
   * turns back on the hit, on the sim's timing. A 娜仁图亚 S1 bounce / S2 dash comes straight back from its first target.
   */
  _comeBack(proj, kind) {
    const mv = proj?.movement;
    if (!mv || !(Number(mv.comeBack) > 0)) return null;
    const sim = kind === 'boomerang' && this.opts.speed ? Number(this.opts.speed('boomerangReturn')) : NaN;
    const own = Number(mv.speed) * (Number.isFinite(Number(mv.comeBackSpeedScale)) ? Number(mv.comeBackSpeedScale) : 1);
    const speed = sim > 0 ? sim : own > 0 ? own : 3.75;
    return { speed };
  }

  /**
   * Turn a come-back flight around at its hit (comeBack): its new leg from the hit point toward the thrower's HitPoint
   * at `back.speed` every frame (not a duration locked here); false when the thrower is gone (the client stops a
   * boomerang with no source: it is not drawn back).
   */
  _turnBack(flight, fx, back, src, sSkin, mv, seed) {
    if (!src || src.destroyed || src.alive === false) return false;
    flight.back = {
      last: fx.time, speed: back.speed, from: flight.pos.slice(), to: unitPoint(sSkin, 'hit', this.pose(src)),
      mv, seed: seed ^ 0x3c6ef372, arc: null, travelled: 0, done: false,
    };
    this._stepBack(flight, fx.time, src, sSkin);
    return true;
  }

  /** Rebuild a Paracurve come-back's arc when its start height, end height or ground distance has changed. */
  _syncArc(b) {
    if (!b.mv || b.mv.class !== 'ParacurveMovement') { b.arc = null; return; }
    const dist = Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1]);
    const hs = -b.from[2], ht = -b.to[2];
    if (b.arc && b.hs === hs && b.ht === ht && b.dist === dist) return;
    b.hs = hs; b.ht = ht; b.dist = dist;
    b.arc = paracurve(b.mv, hs, ht, dist, b.seed);
  }

  /**
   * A come-back flight's way back at t (its effect's clock): step `speed · dt` toward the thrower's HitPoint now, and
   * stop on reaching it (`done`). A Paracurve one keeps its arc over the ground still left; false once she is gone.
   */
  _stepBack(flight, t, src, sSkin) {
    const b = flight.back;
    if (!src || src.destroyed || src.alive === false) return false;
    unitPoint(sSkin, 'hit', this.pose(src), b.to);
    const dt = Math.max(0, t - b.last);
    b.last = t;
    const dx = b.to[0] - flight.pos[0], dy = b.to[1] - flight.pos[1];
    const dist = Math.hypot(dx, dy);
    const step = b.speed * dt;
    if (!(dist > 1e-4) || (dt > 0 && step >= dist)) {
      flight.pos[0] = b.to[0]; flight.pos[1] = b.to[1]; flight.pos[2] = b.to[2];
      flight.next[0] = b.to[0]; flight.next[1] = b.to[1]; flight.next[2] = b.to[2];
      b.done = true;
      return true;
    }
    const ux = dx / dist, uy = dy / dist;
    const moved = dt > 0 ? step : 0;
    flight.pos[0] += ux * moved; flight.pos[1] += uy * moved;
    b.travelled += moved;
    const left = dist - moved;
    const ahead = Math.min(0.02 * b.speed, Math.max(left, 1e-4));
    flight.next[0] = flight.pos[0] + ux * ahead; flight.next[1] = flight.pos[1] + uy * ahead;
    if (b.mv && b.mv.class === 'ParacurveMovement') {
      this._syncArc(b);
      const total = b.travelled + left;
      const k = total > 1e-6 ? b.travelled / total : 1;
      flight.pos[2] = b.arc ? -arcHeight(b.arc, k, -b.to[2]) : flight.pos[2];
      const kn = Math.min(1, k + (total > 1e-6 ? ahead / total : 0));
      flight.next[2] = b.arc ? -arcHeight(b.arc, kn, -b.to[2]) : flight.pos[2];
    } else {
      if (moved > 0) flight.pos[2] += (b.to[2] - flight.pos[2]) * (moved / dist);
      flight.next[2] = flight.pos[2] + (b.to[2] - flight.pos[2]) * (ahead / left);
    }
    return true;
  }

  /**
   * A projectile's start on its target: `toTargetOnStart` on the target (FLIP_TWO_SIDE by the side the shot comes from,
   * a directional effect along it; it stays on the target while it lives: `_holdByOwner`), `toTileOnStart` on the
   * target's tile. Returns whether anything played.
   */
  _startOnTarget(proj, src, tgt) {
    if (!tgt || (!proj.toTargetOnStart?.length && !proj.toTileOnStart?.length)) return false;
    let n = 0;
    const toward = src ? beyond(src, tgt) : undefined;
    for (const k of proj.toTargetOnStart || []) if (this.playOn(k, tgt, { toward, flipFrom: src, stick: true })) n++;
    if (proj.toTileOnStart?.length) {
      const tile = { x: Math.round(tgt.x), y: Math.round(tgt.y), z: tgt.z || 0, visFacing: tgt.visFacing ?? 1 };
      for (const k of proj.toTileOnStart) if (this.playOn(k, tile, { toward, flipFrom: src })) n++;
    }
    return n > 0;
  }

  /** (fork, 2026-12-13) The index key of a projectile record (a reverse map of index.json `projectiles`, built once). */
  _projKeyOf(proj) {
    if (!proj || !this.idx?.projectiles) return null;
    if (this._projKeys?.idx !== this.idx) this._projKeys = { idx: this.idx, map: new Map(Object.entries(this.idx.projectiles).map(([k, v]) => [v, k])) };
    return this._projKeys.map.get(proj) ?? null;
  }

  /**
   * A projectile reached its target (at `laterAt` on the effects' clock, else now): onHit at the target's HitPoint with
   * the attack's own hit rows (`rows` { k, along }: turned along the shot from `src` when the row says; a key the onHit
   * plays already is not played twice), onReached where it landed.
   */
  _arrive(proj, tgt, at, laterAt, rows = null, src = null) {
    const go = () => {
      const now = this.ofx.time;
      const hitMeta = { sourceId: viewId(src), targetId: viewId(tgt), role: 'hit' };
      this._withMeta(hitMeta, () => {
        if (tgt && !tgt.destroyed) {
          for (const k of proj.onHit || []) this.playOn(k, tgt, { by: src || undefined, meta: hitMeta });
          if (rows) {
            const own = new Set((proj.onHit || []).map(lc));
            for (const h of rows) if (!own.has(lc(h.k))) this.playOn(h.k, tgt, { flipFrom: src || undefined, toward: h.along && src ? beyond(src, tgt) : undefined, speed: h.speed, meta: hitMeta });
          }
          const id = tgt.id ?? tgt.info?.id;
          this.arrived.set(id, now);
          if ((proj.onHit || []).some((k) => /heal/.test(k))) this.healed.set(id, now);
          // (fork, 2026-12-13) the projectile's hit as the client's sound sees it (ON_PROJECTILE_HIT / _REACH of that
          // projectile, rung by its shooter's table: audio.js projectileHit) — at the drawn arrival, not the sim's damage
          const pk = src && this.ofx.onProjectileHit ? this._projKeyOf(proj) : null;
          if (pk) { try { this.ofx.onProjectileHit(pk, src.id ?? src.info?.id); } catch { /* sound is optional */ } }
        }
        // a skill binding places these where the kit's area fx says, for the area's time (SkillFx.bindsReached: 锡人's
        // flask, 波登可's spores …) — not a second copy at the flight's end (0.3.1)
        if (src && this.skills.bindsReached(src, proj)) return;
        for (const k of proj.onReached || []) {
          const kk = lc(k);
          if (kk && this.ofx.lib.has(kk)) this.ofx.spawn(this.skinKey(kk, src), { pos: at.slice(), groundZ: at[2] }, { meta: { sourceId: viewId(src), targetId: viewId(tgt), role: 'tile' } });
        }
      });
    };
    if (laterAt == null) go();
    else setTimeout0(this.ofx, { stop: go }, Math.max(0, laterAt - this.ofx.time), true);
  }

  /**
   * An official hit on `tgt` lands in `s` battle s (R3 / R9): the HP damage or heal the sim lands for it is the hit's — in
   * the attack's frame (a heal, a chain bounce, a blow flown for show: the sim lands those at once) or from CLAIM_LEAD s
   * before the hit until ARRIVAL_WINDOW after (a shot: the sim lands it about a tick before the drawn flight ends). One
   * entry per target and frame (an attack's shots — a group's, a 秘术师's energies — stand for its hits of that frame).
   */
  _expect(tgt, s) {
    const id = tgt?.id ?? tgt?.info?.id;
    if (id == null) return;
    const now = this.ofx.time, frame = this.skills.frame;
    const at = now + Math.max(0, s);
    const list = this.inAir.get(id);
    const last = list ? list[list.length - 1] : null;
    if (last && last.frame === frame && last.t == null) { last.until = Math.max(last.until, at + ARRIVAL_WINDOW); return; }
    const f = { from: at - CLAIM_LEAD, until: at + ARRIVAL_WINDOW, frame, t: null };
    if (list) list.push(f); else this.inAir.set(id, [f]);
  }

  /**
   * Whether an official hit on its way (_expect) stands for an event on target `id` at render time `time`: one that took
   * an event of this frame before (an attack's several hits in one tick), else — `claim`: an HP hit or a heal — the
   * oldest one open now takes it.
   */
  _inAir(id, time, claim = true) {
    const list = this.inAir.get(id);
    if (!list) return false;
    const now = this.ofx.time, frame = this.skills.frame;
    let n = 0;
    for (const f of list) if (now <= f.until) list[n++] = f;
    list.length = n;
    if (!n) { this.inAir.delete(id); return false; }
    if (list.some((f) => f.t === time)) return true;
    if (!claim) return false;
    const f = list.find((x) => x.t == null && (x.frame === frame || now >= x.from));
    if (!f) return false;
    f.t = time;
    return true;
  }

  /**
   * The waiting record of a blow on target `id` for an event at `time` (null once its window passed, or — a skill
   * attack's hit groups — once a later frame's damage arrives: those hits were all dealt in one frame).
   */
  _pending(id, time) {
    const m = this.melee.get(id);
    if (!m) return null;
    if (time - m.t > (m.window ?? MELEE_WINDOW) || (m.hitT != null && m.hitT !== time)) { this.melee.delete(id); return null; }
    return m;
  }

  /**
   * b.ev 'dmg' on view v: a hit of the waiting blow (_landed), or nothing more when an official projectile just arrived;
   * the owner's skill `trigger` (SkillFx.trigger). Returns true when the official effect stands for this damage (no
   * procedural spark).
   */
  damage(v, type, src, time) {
    if (!this.ofx.active || !v || !this.idx) return false;
    const hitMeta = { sourceId: viewId(src), targetId: viewId(v), role: 'hit' };
    return this._withMeta(hitMeta, () => {
      // an element gauge fill ('dmg' typed by its element: a rider, a 灼燃 tick …) is no hit of the attack and no damage
      // taken in the skills' sense (the sim's TAKE_DAMAGE skips it too)
      const hpHit = type == null || HP_TYPES.has(type);
      if (hpHit) this.skills.trigger(v);
      const id = v.id ?? v.info?.id;
      const m = this._pending(id, time);
      // an attached floating unit's hit lands with its damage (荒芜拉普兰德's wolves: render/vfx/funnelfx.js)
      const fun = hpHit ? this.funnels.damage(v, time, type) : false;
      const drawn = (m && hpHit ? this._landed(m, v, time, type) : false) || fun;
      // an official shot on its way stands for the damage it brings (R3: the sim lands it before the drawn flight ends)
      const flying = this._inAir(id, time, hpHit);
      // a skill's kit hit (SkillFx.seen: no attack owns it — the frame's order names the skill): its hit stands for the spark
      if (hpHit && this.skills.seen(v, false, !!(m || src || fun || flying))) return true;
      // an enemy aura's tick on it (SkillFx.auraHit: 深溟巢涌者's pulse, 鼎沸's boil — the aura's buff effect on the unit)
      if (hpHit && this.skills.auraHit(v, !!(m || src || fun || flying))) return true;
      if (flying) return true;
      const arr = this.arrived.get(id);
      if (arr != null && this.ofx.time - arr < ARRIVAL_WINDOW) return true;
      const ph = this.pendingHit.get(id);
      if (ph != null && this.ofx.time <= ph) return true;
      return drawn;
    });
  }

  /**
   * (fork) A 'dmg' event's hint [key | [keys], src id] (sim attack/health.js pushHitFx), each played once on v: a client
   * buff template — the src's talent and ability rows of it (TalentFx.buffRows: 克莱门莎's dice, clemnt_talent_hit_01) —
   * or '@attack' — a splash victim of the src's last blow (HIT_HINT_WINDOW): that blow's hit rows (its MultiHit group
   * 0), as the client's emitter plays its hit list on every target the attack casts on (AbilityStandard.OnCastOnTarget
   * → each behaviour's; HitEffectOptions `_playIfNotInputTarget` / `_playOnlyIfInputTarget` 0) — 克莱门莎 S2's
   * clemnt_skill_02_hit_01. True when one played (it stands for the procedural spark).
   */
  hitHint(v, hint, time) {
    if (!this.ofx.active || !v || !this.idx || !Array.isArray(hint) || hint[1] == null) return false;
    const sv = this.view(hint[1]);
    if (!sv) return false;
    const hitMeta = { sourceId: viewId(sv), targetId: viewId(v), role: 'hit' };
    let drew = false;
    for (const key of [].concat(hint[0])) {
      if (typeof key !== 'string') continue;
      if (key === '@attack') {
        const b = this.lastBlow.get(hint[1]);
        if (!b || !(Number.isFinite(time) && time - b.t <= HIT_HINT_WINDOW)) continue;
        for (const h of [...b.hits, ...(b.groups?.[0] || [])]) {
          const fx = this.playOn(h.k, v, { flipFrom: sv, toward: h.along ? beyond(sv, v) : undefined, speed: h.speed, meta: hitMeta });
          if (fx) {
            this._capLoopingOneShot(fx);
            drew = true;
          }
        }
        continue;
      }
      for (const e of this.talents.buffRows(sv, key)) if (this.playOn(e.key, v, { by: sv, important: true, meta: hitMeta })) drew = true;
    }
    return drew;
  }

  /**
   * Hit k of the blow `m` on v — the k-th HP 'dmg' (or 'heal') on it in the blow's frame (the sim deals every hit of one
   * attack in one tick; a later frame's damage is no hit of it: _pending): the attack's hit rows without a group (every
   * hit), its MultiHit group (pickGroup), the skill's group and, the first hit, the buffs on the target (SkillFx.landed);
   * an attack with no hit rows of its own plays the generic hit by damage type (an enemy's: `enemy`; a heal's: `heal`).
   */
  _landed(m, v, time, type) {
    const k = m.hitT === time ? m.n : 0;
    m.hitT = time;
    m.n = k + 1;
    // (fork) only the ground mark of a shot whose own hit plays with its projectile (attack(): FX_HIT_TILES)
    if (m.tileU) return k === 0 && !!this.skills.hitTile(m.tileU, v);
    let drawn = false;
    const play = (list) => {
      for (const h of list) {
        const fx = this.playOn(h.k, v, {
          flipFrom: m.src,
          toward: h.along && m.src ? beyond(m.src, v) : undefined,
          speed: h.speed,
        });
        if (fx) {
          this._capLoopingOneShot(fx);
          drawn = true;
        }
      }
    };
    play(m.hits);
    if (m.modeGroups) play(pickGroup(m.modeGroups, k, m.modeOpts, m.seed));
    if (m.groups && this.skills.landed(m, v, k)) drawn = true;
    const own = m.hits.length || (m.modeGroups && m.modeGroups.some((g) => g.length)) || (m.groups && m.groups.some((g) => g.length));
    if (!own) {
      const g = this.idx.generic?.hit || {};
      const key = type === 'heal' ? g.heal : m.src?.isEnemy ? g.enemy : (type === 'arts' ? g.arts : g.phys);
      if (key) play([{ k: key, along: false }]);
    }
    return drawn;
  }

  /**
   * Stop a one-shot effect whose compiled prefab has `_isLoop: true` after its longest non-looping particle system
   * finishes (or CAST_LOOP_S when none exists) so looping one-shots never leak indefinitely.
   */
  _capLoopingOneShot(h) {
    if (!h || typeof h.stop !== 'function') return;
    const durOf = (def) => {
      let max = 0;
      for (const p of def?.ps || []) {
        if (p && !p.looping && Number.isFinite(p.duration) && p.duration > max) {
          max = p.duration;
        }
      }
      return max > 0 ? max : CAST_LOOP_S;
    };
    const def = this.ofx.lib.def(h.key);
    if (def) {
      if (!def.isLoop) return;
      setTimeout0(this.ofx, { stop: () => h.stop() }, durOf(def), true);
      return;
    }
    setTimeout0(this.ofx, {
      stop: () => {
        const loaded = this.ofx.lib.def(h.key);
        if (!loaded?.isLoop) return;
        const d = durOf(loaded);
        if (d <= CAST_LOOP_S) {
          h.stop();
        } else {
          setTimeout0(this.ofx, { stop: () => h.stop() }, d - CAST_LOOP_S, true);
        }
      },
    }, CAST_LOOP_S, true);
  }

  /**
   * b.ev 'heal' on view v at `time` (the event's render time, as attack's): a hit of a waiting heal (_landed: its rows,
   * a skill heal's group); covered by an official heal on its way (_expect) or just arrived, else the generic heal hit.
   */
  heal(v, time) {
    if (!this.ofx.active || !v || !this.idx) return false;
    const id = v.id ?? v.info?.id;
    const hitMeta = { sourceId: id, targetId: id, role: 'hit' };
    return this._withMeta(hitMeta, () => {
      const m = Number.isFinite(time) ? this._pending(id, time) : null;
      if (m && this._landed(m, v, time, 'heal')) return true;
      // an official heal on its way stands for it (R9: the sim heals at the 'atk', the projectile's hit plays on arrival)
      const flying = this._inAir(id, time);
      if (this.skills.seen(v, true, !!m || flying)) return true;   // a skill's kit heal (SkillFx.seen)
      if (flying) return true;
      const t = this.healed.get(id) ?? this.arrived.get(id);
      if (t != null && this.ofx.time - t < ARRIVAL_WINDOW) return true;
      const k = this.idx.generic?.hit?.heal;
      return !!(k && this.playOn(k, v, { meta: hitMeta }));
    });
  }

  /**
   * b.ev ['atk', prev, next, 'chain' | 'chainHeal']: a bounce of a chain (the sim names the previous target as its source
   * and bounces in the tick its shot hits — a heal's at once). A chain an official shot opened (attack: its projectile's
   * ChainLightningEffectBehaviour, projectileParts `chain` — 惊蛰, 异客, 莎草) draws the bounce as the client does when the
   * shot reaches its first target (ChainLightningHitBehaviour → PlayLineEffect): the line from the previous target's
   * HitPoint to the next one's and the projectile's hit — with the attack's rows — on the next; its damage or heal is the
   * bounce's meanwhile (_expect). Returns true when drawn (else the procedural arc). [ASSUMED: every bounce at the first
   * hit (`_interval` 0), the line between HitPoints for `_playEffectOnHitPoint` 0 too, shown CHAIN_LINE_S]
   */
  chain(prev, next, kind, time) {
    if (!this.ofx.active || !prev || !next || prev === next || !this.idx || !CHAIN.has(kind)) return false;
    let c = this.chains.get(prev.id ?? prev.info?.id);
    if (!c || this.ofx.time > c.until) return false;
    // (fork) a hop that leaves a relay unit flies another projectile's line and hit (skills.js CHAIN_RELAYS)
    const relay = CHAIN_RELAYS[this.skills.of(c.src)?.skillId];
    if (relay && this.unitKeyOf(prev) === relay.via) {
      const p = this.idx.projectiles?.[relay.projectile];
      const line = p ? projectileParts(p).chain : null;
      if (line) c = { ...c, proj: p, line, rows: [] };
    }
    const nid = next.id ?? next.info?.id;
    if (nid != null) this.chains.set(nid, c);
    const delay = Math.max(0, c.at - this.ofx.time);
    this._expect(next, delay);
    const go = () => this._bounce(c, prev, next);
    if (delay > 0) setTimeout0(this.ofx, { stop: go }, delay, true);
    else go();
    return true;
  }

  /** A chain's bounce lands: its line from prev to next (kept on their HitPoints while it shows), its hit on next. */
  _bounce(c, prev, next) {
    if (!next || next.destroyed) return;
    const ps = this.skinOfView(prev), ns = this.skinOfView(next);
    const a = unitPoint(ps, 'hit', this.pose(prev)), b = unitPoint(ns, 'hit', this.pose(next));
    if (c.line && this.ofx.lib.has(c.line)) {
      const h = this.ofx.spawn(this.skinKey(c.line, c.src), { pos: a.slice(), groundZ: -(prev.z || 0) }, {
        important: true,
        meta: { sourceId: viewId(c.src || prev), targetId: viewId(next), role: 'projectile' },
        track: (fx) => {
          if (!prev.destroyed && prev.alive !== false) unitPoint(ps, 'hit', this.pose(prev), a);
          if (!next.destroyed && next.alive !== false) unitPoint(ns, 'hit', this.pose(next), b);
          fx.anchor[0] = a[0]; fx.anchor[1] = a[1]; fx.anchor[2] = a[2];
          fx.linkLines(a, b);
        },
      });
      if (h) setTimeout0(this.ofx, h, CHAIN_LINE_S);
    }
    this._arrive(c.proj, next, b, null, c.rows, prev);
  }

  /**
   * b.ev 'status' on / off: the status loop follows the unit's mount point while it lasts (a skill's target loop of the
   * same key hands over to it: SkillFx.status).
   */
  status(v, name, on) {
    if (!v || !this.idx) return false;
    const id = v.id ?? v.info?.id;
    const slot = `${id}|${name}`;
    const prev = this.loops.get(slot);
    if (!on) { if (prev) { prev.stop(); this.loops.delete(slot); } return !!prev; }
    // (fork) A status that arrives after the unit died (the Fear a bird gives itself as the hit that kills it lands, GitHub
    // #247) would start a loop nothing stops: release() ran at the 'die' event. A dead or downed view shows no status loops.
    if (v.alive === false) return false;
    if (!this.ofx.active) return false;
    if (prev && prev.alive) return true;
    const key = this.idx.generic?.status?.[name] || this._burstLoop(v, name);
    if (!key) return false;
    this.skills.status(v, lc(key));
    const h = this.playOn(key, v, { follow: true, loop: true, important: true, meta: { sourceId: id, targetId: id, role: 'buff' } });
    if (h) this.loops.set(slot, h);
    return !!h;
  }

  /**
   * (fork) The official loop of an element burst's status (generic.burst): the `<element>Burst` lock (爆发冷却, server/sim/
   * attack/element.js) loops the burst's `loop` effect of the unit's side (an operator's 灼燃: buff_burn), erosion's
   * permanent DEF cut (`erosionDown`) its `down` effect. Null when the index names none.
   */
  _burstLoop(v, name) {
    const b = this.idx.generic?.burst;
    if (!b || typeof name !== 'string') return null;
    if (name === 'erosionDown') return b[`erosion.${burstSide(v)}.down`] || null;
    return name.endsWith('Burst') ? b[`${name.slice(0, -5)}.${burstSide(v)}.loop`] || null : null;
  }

  /**
   * (fork) b.ev ['fx', 'burst', x, y, { id, element }] (server/sim/attack/element.js): the element's official burst
   * (generic.burst) — its `hit` once on the unit. True when the official layer stands for the burst (a hit played, or
   * the element has a lock loop for that side, which the burst's status draws), so the procedural flash is skipped; the legacy
   * necrosis (no official burst) keeps it.
   */
  burst(extra) {
    const b = this.idx?.generic?.burst;
    const el = extra?.element;
    if (!b || typeof el !== 'string' || !this.ofx.active) return false;
    const v = this.view(extra.id);
    if (!v) return false;
    const side = burstSide(v);
    const hit = b[`${el}.${side}.hit`], loop = b[`${el}.${side}.loop`];
    const drew = !!(hit && this.playOn(hit, v, { meta: { sourceId: viewId(v), targetId: viewId(v), role: 'hit' } }));
    return drew || !!(loop && this.ofx.lib.has(loop));
  }

  /**
   * (fork) A sim fx kind the client shows with a generic one-shot (index generic.fx: 'palsy' → common_061_numb_hit_01,
   * a 麻痹 stack interrupting an attack) on the unit `extra.id`. True when it played (the procedural fx is skipped).
   */
  genericFx(kind, extra) {
    const key = this.idx?.generic?.fx?.[kind];
    if (!key || !this.ofx.active) return false;
    const v = this.view(extra?.id);
    return !!(v && this.playOn(key, v, { meta: { sourceId: viewId(v), targetId: viewId(v), role: 'hit' } }));
  }

  /** Stop every loop of a unit (it died / left): its status loops, its skill / charge loops, the skills' loops on it. */
  release(v) {
    const id = v?.id ?? v?.info?.id;
    for (const [slot, h] of this.loops) if (slot.startsWith(`${id}|`)) { h.stop(); this.loops.delete(slot); }
    this.skills.release(v);
    this.talents.release(v);
    this.funnels.release(v);
    this.motes.release(v);
    this.tiles.release(v);
  }

  /** b.ev ['skill', id, on] (SkillFx.skill): true when the official layer shows the skill (no procedural burst / aura). */
  skill(v, on) {
    if (!v || !this.idx) return false;
    const id = viewId(v);
    return this._withMeta({ sourceId: id, targetId: id, role: 'cast' }, () => {
      const drew = this.skills.skill(v, !!on);
      this.talents.skill(v, !!on);   // the talents a skill start casts (ON_SKILL_START)
      this.funnels.skill(v, !!on);   // the floating units of the skill's mode (render/vfx/funnelfx.js)
      return drew;
    });
  }

  /** b.ev ['cast', id, slot, dur?] (an enemy's skill slot, SkillFx.cast): that skill's window. */
  enemyCast(v, slot, dur = 0) {
    if (!v || !this.idx || !Number.isInteger(slot)) return false;
    const id = viewId(v);
    return this._withMeta({ sourceId: id, targetId: id, role: 'cast' }, () => this.skills.cast(v, slot, dur));
  }

  /** Once per frame after the views took the frame's sample (SkillFx.sync: mid-battle, passive, ready and charge loops). */
  sync(views) {
    if (!this.idx) return;
    const list = Array.isArray(views) ? views : [...views];   // (render/app.js passes the views Map's iterator)
    this._withMeta({ role: 'aura' }, () => {
      this.skills.sync(list);
      this.talents.sync(list);
      this.funnels.sync(list);
      this.motes.sync(list);
    });
    this._withMeta({ role: 'tile' }, () => {
      this.tiles.sync(list);
    });
  }

  /**
   * b.ev 'fx' of a kit: the talents' and abilities' nodes it casts (TalentFx.fx: a fatal blow's 替身 / 不死, a stand-in's
   * end, a talent's added attack) and the skills' bindings (SkillFx.simFx): true when the official layer stands for it
   * (the procedural fx is skipped).
   */
  simFx(kind, x, y, extra) {
    if (!this.idx) return false;
    const sid = extra?.id ?? extra?.srcId ?? null;
    const tid = extra?.targetId ?? extra?.id ?? null;
    return this._withMeta({ sourceId: sid, targetId: tid, role: kind === 'snow' ? 'tile' : 'cast' }, () => {
      const t = this.talents.fx(kind, extra, x, y);
      // the floating units stand for the kit's 'drone' / 'drones' / 'droneLock' / 'overload' (render/vfx/funnelfx.js)
      const f = this.funnels.simFx(kind, x, y, extra);
      const burst = kind === 'burst' && this.burst(extra);
      const once = this.genericFx(kind, extra);
      // (fork) 圣聆初雪's 'snow' (a layer laid): the tiles' own ground effects show it (render/vfx/tilefx.js)
      const snow = kind === 'snow' && this.tiles.claims(extra);
      return this.skills.simFx(kind, x, y, extra) || t || f || burst || once || snow;
    });
  }

  /** b.ev 'die': the unit's own death effect or the generic one. */
  death(v) {
    if (!v) return false;
    this.release(v);
    if (!this.ofx.active || !this.idx) return false;
    const u = this.unitOf(v);
    const m = u ? this.mode(u, v) : null;
    const g = this.idx.generic?.die || {};
    const own = lc(m?.overrideDeadEffect) || lc(u?.deadEffect);
    const id = viewId(v);
    const dieMeta = { sourceId: id, targetId: id, role: 'hit' };
    // (fork) Tools 2: a death effect another unit's skill plays (indexGaps.js DEAD_EFFECTS), when that skill was its cause
    const gap = !own ? DEAD_EFFECTS[this.unitKeyOf(v)] : null;
    if (gap && this.skills.castNow(gap.by, gap.skills)) {
      let drew = false;
      for (const k of gap.keys) if (this.playOn(k, v, { meta: dieMeta })) drew = true;
      if (drew) return true;
    }
    const key = own || (v.isEnemy ? g.enemy : g.char);
    return !!(key && this.playOn(key, v, { meta: dieMeta }));
  }

  /**
   * b.ev 'deploy': the unit's start effect (the client's Character.GetStartEffect: its skill's own — an AppearSkill's
   * `_overrideStartEffect`, SkillFx.birthOf —, else its mode's override, its own, else the generic deploy) — operators
   * and summons. A passive skill's start one-shots play the skill's own (SkillFx.deployed) and nothing else does
   * (0.3.1, audit R21: 缄默德克萨斯 S1–S3 and 斯卡蒂 S2 showed the generic pillar too).
   */
  deploy(v) {
    if (!v || !this.idx) return false;
    const id = viewId(v);
    return this._withMeta({ sourceId: id, targetId: id, role: 'cast' }, () => {
      this.skills.deployed(v);   // a passive's loops and start one-shots (it is drawn whatever the deploy effect is)
      this.talents.deployed(v);  // the deploy talents' one-shots (耀骑士临光's birth), once per life
      return this.birth(v);
    });
  }

  /**
   * (fork) The unit's official deploy effect alone (its skill's birth row, else its mode's / unit's start effect, else the
   * generic birth), the outfit's twin through playOn — `deploy` without the passive loops and deploy talents: a piece put
   * on the board in prep (render/app.js) plays it as the client's deploy does (`cache: false`: no battle record). True
   * when drawn.
   */
  birth(v, o = {}) {
    if (!v || !this.idx) return false;
    if (!this.ofx.active || v.isEnemy) return false;
    const id = viewId(v);
    const meta = { sourceId: id, targetId: id, role: 'cast' };
    const b = this.skills.birthOf(v, o);
    // a passive's birth row is its start one-shot (SkillFx.deployed plays it on a battle deploy); a prep piece
    // (`cache: false`) has no deploy, so it plays here
    // a prep piece's birth is never dropped by the crowd budget (a whole bond added at once: the client plays each)
    const po = o.cache === false ? { important: true, meta } : { meta };
    if (b && b.drawn) {
      if (b.empty || (b.own && o.cache !== false)) return true;
      const h = this.playOn(b.key, v, po);
      this._capLoopingOneShot(h);
      return !!h;
    }
    const u = this.unitOf(v);
    // a prep piece has no skill on: its default mode (mode() would ask SkillFx.state, which keeps a record)
    const m = !u ? null : o.cache === false ? (u.modes || []).find((x) => x?.name === 'Default') || (u.modes || [])[0] || null : this.mode(u, v);
    const key = lc(m?.overrideStartEffect) || lc(u?.startEffect) || this.idx.generic?.birth?.char;
    const h = key ? this.playOn(key, v, po) : null;
    this._capLoopingOneShot(h);
    return !!h;
  }

  /**
   * b.ev 'spawn' (an enemy, a summon, an operator's first deploy — its 'deploy' follows): the unit's deploy talents
   * (TalentFx.deployed, once per life: an enemy's AppearSyncedTalent auras, its birth effects). Returns true when drawn.
   */
  spawned(v) {
    if (!v || !this.idx) return false;
    const id = viewId(v);
    return this._withMeta({ sourceId: id, targetId: id, role: 'cast' }, () => this.talents.deployed(v));
  }

  /** Battle reset. */
  clear() {
    for (const wall of this.walls) wall.kill();
    this.walls.clear();
    this.flights.clear();
    this.loops.clear();
    this.melee.clear();
    this.arrived.clear();
    this.pendingHit.clear();
    this.healed.clear();
    this.inAir.clear();
    this.chains.clear();
    this.keyCache.clear();
    this.attackN.clear();
    this.castFrame.clear();
    this.targetN.clear();
    this.skills.clear();
    this.talents.clear();
    this.funnels.clear();
    this.motes.clear();
    this.tiles.clear();
    this.forms.clear();
    this.lastTargets.clear();
    this.lastBlow.clear();
    this.picks.clear();
    this.ofx.timers = [];
  }

  /**
   * (fork, sandbox preview) 丰川祥子's note drawn by its official projectile prefab: the flying effect (projectileParts
   * `main`, the owner's outfit twin) of the note family's projectile (NOTE_PROJECTILES), its anchor and heading read each
   * frame from `at()` → { x, y, z, hx, hy } (board tiles, height; null: hold). Returns the handle or null (no effects).
   */
  noteFlight(owner, look, at) {
    const proj = this._noteProj(look);
    const main = proj ? projectileParts(proj).main : null;
    if (!this.ofx.active || !main || !this.ofx.lib.has(main)) return null;
    const key = this.skinKey(lc(main), owner);
    const p0 = at() || { x: 10, y: 9, z: 0 };
    return this.ofx.spawn(key, { pos: [p0.x - 10, p0.y - 9, -(p0.z || 0)], groundZ: 0 }, {
      important: true,
      loop: true,
      meta: { sourceId: viewId(owner), targetId: null, role: 'projectile' },
      track: (fx) => {
        const p = at();
        if (!p) return;
        fx.anchor[0] = p.x - 10; fx.anchor[1] = p.y - 9; fx.anchor[2] = -(p.z || 0);
        if (Number.isFinite(p.hx) && Number.isFinite(p.hy) && (p.hx || p.hy)) { fx.mirror = false; fx.yaw = Math.atan2(p.hy, p.hx); fx.pitch = 0; }
      },
    });
  }

  /** (fork, sandbox preview) A note struck: its projectile's onHit on the target (the owner's outfit twin), else at (x, y, z). */
  noteHit(owner, look, tgt, x, y, z) {
    const proj = this._noteProj(look);
    if (!this.ofx.active || !proj) return false;
    let n = 0;
    const hitMeta = { sourceId: viewId(owner), targetId: viewId(tgt), role: 'hit' };
    for (const k of proj.onHit || []) {
      if (tgt && !tgt.destroyed) {
        // the note's damage follows in the same batch: the official hit stands for its spark (damage(): arrived)
        if (this.playOn(k, tgt, { by: owner || undefined, meta: hitMeta })) { n++; this.arrived.set(tgt.id ?? tgt.info?.id, this.ofx.time); }
        continue;
      }
      const kk = this.skinKey(lc(k), owner);
      if (kk && this.ofx.lib.has(kk) && this.ofx.spawn(kk, { pos: [x - 10, y - 9, -(z || 0)], groundZ: 0 }, { meta: hitMeta })) n++;
    }
    return n > 0;
  }

  /**
   * (fork) A view's HitPoint (where its official hits spawn: playOn's HIT_POINT) in board terms { x, y, z } — what
   * 丰川祥子's notes fly into; null when its skin has none (no index, an unlisted model).
   */
  hitPoint(v) {
    if (!v || v.destroyed) return null;
    const skin = this.skinOfView(v);
    if (!skinPoint(skin, 'hit', false)) return null;
    const pose = this.pose(v);
    const o = unitPoint(skin, 'hit', pose, this._hitOut || (this._hitOut = [0, 0, 0]));
    return { x: o[0] + 10, y: o[1] + 9, z: -o[2] };
  }

  /** The index projectile of a note family (render/fx/notes.js `look`). */
  _noteProj(look) {
    const pk = NOTE_PROJECTILES[look] || (/^s1_[1-8]$/.test(look || '') ? `projectile_chr_oblvns_${look}` : null);
    return pk && this.idx ? this.idx.projectiles[pk] || null : null;
  }

  /** Called once per frame: delayed actions on the battle clock (and the frame count the skills' same-frame rules use). */
  tick() {
    this.skills.frame++;
    for (const wall of this.walls) { wall.update(); if (!wall.alive) this.walls.delete(wall); }
    const T = this.ofx.timers;
    if (!T || !T.length) return;
    const now = this.ofx.time;
    let w = 0;
    for (const t of T) {
      if (now >= t.at) { try { t.fn(); } catch { /* ignore */ } }
      else T[w++] = t;
    }
    T.length = w;
  }
}

/** The abnormal flags a client view can show (abnormal() below); PauseEffectIf ignores the others. */
export const SEEN_FLAGS = new Set([0, 9, 11, 12, 16, 17, 23, 25, 33, 43]);

/**
 * Whether a view shows an abnormal flag (Torappu.AbnormalFlag): the ones a client view knows from its b.snap flags
 * and statuses — STUNNED 0, INVISIBLE 9 / CAMOUFLAGE 17 (stealth), FROZEN 16, COLD 23, LEVITATE 25, SILENCED 12,
 * DISARMED 11, FEARED 33, DOZE 43 (sleep; also the SLEEPING combo). Others read as absent.
 */
function abnormal(v, flag) {
  const f = v?.flags | 0, st = v?.statuses;
  const has = (k) => !!(st && (typeof st.has === 'function' ? st.has(k) : st[k]));
  switch (flag) {
    case 0: return !!(f & UF.STUNNED) || has('stun');
    case 9: case 17: return !!(f & UF.STEALTH);
    case 16: return !!(f & UF.FROZEN) || has('freeze');
    case 23: return !!(f & UF.COLD) || has('cold');
    case 25: return has('levitate');
    case 12: return has('silence');
    case 11: return has('disarm');
    case 33: return has('fear');
    case 43: return !!(f & UF.SLEEP) || has('sleep');
    default: return false;
  }
}

/** The world yaw a unit faces: an operator's deploy direction (UP = +row), else its facing (±x). */
function bodyYaw(v, pose) {
  const d = typeof v?.dir === 'string' ? v.dir.toUpperCase() : null;
  if (d === 'UP') return Math.PI / 2;
  if (d === 'DOWN') return -Math.PI / 2;
  if (d === 'LEFT') return Math.PI;
  if (d === 'RIGHT') return 0;
  return pose.left ? Math.PI : 0;
}

/** Run `h.stop()` (or a function) after `s` battle seconds on the effects' clock. */
function setTimeout0(ofx, h, s, isFn = false) {
  if (!ofx.timers) ofx.timers = [];
  ofx.timers.push({ at: ofx.time + s, fn: isFn ? h.stop : () => h.stop() });
}

export { spawnKind };
