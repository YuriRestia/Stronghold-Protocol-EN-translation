// server/sim/content/steamKnight.js — 'The Last Steam Knight' (enemy_1533_stmkgt) as the Victoria bond's ALLY, dev sandbox
// slice (crew-docs/steam-knight-slice-design.md, user decisions of 2026-11-24). Everything here runs only when the
// battle spec carries `flags.steamKnight` ({ enabled: true, …panel values }); a vanilla battle never reaches it.
//
// What he does (user decisions): he arrives through the Victoria bond (6 members) and drops onto Vina Victoria first; he
// blocks; full power from spawn (the Boost's speed / attack speed always on, no second phase, no revive); he never damages
// a friendly operator (every damage here is dealt to an enemy); his leap is one of his attacks (Boost's cooldown); EVERY
// landing — the first drop and every leap — starts the PILE BUNKER: a stance, a boost along a straight lane, a side shove
// of the normal enemies it passes, then one massive blow on an elite or boss whose damage grows with the distance boosted.
//
// Numbers: official ones cite their source. Dash speed, damage per tile, side damage, shove distance, the stance length
// after a landing and the wait limit have NO official source: they are PANEL VALUES (`flags.steamKnight.*`), read here
// without a default — a missing one switches that part off (no dash / no extra damage), never a guessed number.

import { COLS, ROWS, MOVE_SCALE, BLOCK_RADIUS_SQ, TICK, ALLY_ANIM_SCALE_MIN, ALLY_ANIM_SCALE_MAX, MIN_DAMAGE_RATIO } from '../constants.js';
import { canTargetEnemy } from '../targeting.js';
import { pushTiles, pushUnbalance } from '../battle/displacement.js';
import { hypot } from '../detmath.js';
import { rotateOffset } from '../dir.js';
import { mitigate } from '../attack.js';
import { tierOf, buffParams, bondRecord, bondLayers } from './support/index.js';
import { unitInfo } from '../snapshot.js';
import { installHybridSteamKnight } from './steamKnightHybrid.js';

export const STEAM_KNIGHT_ID = 'enemy_1533_stmkgt';

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const has = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// ---- official values -----------------------------------------------------------------------------------------------
// Clip lengths (s): [src: official enm_art_17.ab enemy_1533_stmkgt.skel animations, data/assets.json
// enemies.enemy_1533_stmkgt.spineLocal.animations]
const CLIP = Object.freeze({
  stanceBeginLen: 5,      // Skill_1_Begin_A 5 s
  attackLen: 2,           // Attack_A 2 s
  blowLen: 2.5,           // Skill_1_Attack_A 2.5 s
  blowHit: 0.7,           // Skill_1_Attack_A strike frame 0.7 s (spineLocal.hits)
  leapUpLen: 1.2,         // FlyToMoon: Skill_2_Begin_A 1.2 s
  landLen: 1.5,           // DownToTile: Skill_2_End_A 1.5 s (the only landing clip)
  landTouch: 0.4,         // its touchdown: bone Common's translate falls from 4952 to 0 at key 0.400 (skel Skill_2_End_A)
  boostLen: 1,            // Boost_A 1 s (the official Boost skill's animKey "Boost")
});
// The artillery opening (the user, 2026-11-27: after a landing "he would use the artillery attack first to shell the
// targets a few times before going into his boost attack"; "8 shells, but when each comes down it's 5 shells attacking
// 5 targets. Like a burst munition"): Armor of the Empire's "Appear" (enemy_10027_vtsk, his reskin) on his skeleton —
// its Skill_1 clip 6.033 s, the first shot at its OnAttack 1.033 s, then one every 0.5333 s, 8 in all; its targets are
// marked for 5.8 s [src: official enemy_10027_vtsk.skel Skill_1 (data/assets.json spine animations / hits); index.json
// units.enemy_10027_vtsk skills.appear: MultiRangedAttack additionalTimes 7 triggerDelta 0.5333, marker life 5.8;
// enemy_database enemy_10027_vtsk Appear times 8]. A shell comes down when its mark ends: 5.8 s after the cast, so shell i
// lands 5.8 − 1.033 s after it is fired. BURST: the user's 5.
// (the user, 2026-11-28: the barrage "should be reduced in length", "fire less shells ... How about 5 shots": 5 shots;
// the opening ends one shot gap after the last, its shells' fall is a panel value, `artyFall`)
// (and, the same day: "get rid of the each shot turning into multiple on landing. just have 1 shell fall down for each
// shot, as long as the shells shouldn't clump onto the same target unless there's no other option": burst 1)
const ARTY = Object.freeze({ len: 6.033, first: 1.033, every: 0.5333, shots: 5, mark: 5.8, burst: 1 });
// The airstrike in waves (the user, 2026-11-28: "too many missiles, too many squares ... the airstrikes should also comes
// in waves"; "go with 3 waves of missiles"): 3 waves, each landing before the next is fired; the missiles a wave holds
// at most are a panel value, `airPerWave`
const AIR_WAVES = 3;
// [ASSUMED] the beat a wave's missiles land on, 0.12 s apart (the user, 2026-11-28: "the missiles fly in too slow. Give it a rhythm"; no official value), waiting for the user's OK
const AIR_BEAT = 0.12;
/**
 * The barrage's timing (the user, 2026-11-28: "customize how his barrage works (salvos, timing, count, etc..)"), all panel
 * values: `airSalvo` missiles a salvo, `airSalvoGap` s between the missiles of a salvo, `airSalvoEvery` s from one salvo's
 * first missile to the next's, `airWaves` waves, `airOverlap` s the next wave fires before the last one is down. A cleared
 * value is today's: one missile a salvo on the 0.12 s beat, AIR_WAVES waves, no overlap.
 * Each missile's landing after the wave's fall, in s.
 */
// A drawn missile's dive before its landing: 0.4 s, at least 0.2667 s, never longer than its fall [src:
// public/js/render/steamKnightFx.js queueBomb `len`]: where it leaves him (`ox, oy` in airShot)
const AIR_DIVE = 0.4, AIR_DIVE_MIN = 0.266667;
/** Missiles a salvo (panel `airSalvo`, else 1). */
export const airSalvoSize = (c) => (has(c.airSalvo) && c.airSalvo >= 1 ? Math.floor(c.airSalvo) : 1);
export function airOffsets(c, n) {
  const size = airSalvoSize(c);
  const gap = has(c.airSalvoGap) ? c.airSalvoGap : 0;
  const every = has(c.airSalvoEvery) ? c.airSalvoEvery : AIR_BEAT * size;
  const out = [];
  for (let k = 0; k < n; k++) out.push(Math.floor(k / size) * every + (size > 1 ? (k % size) * gap : 0));
  return out;
}
/** A wave's span: from its firing to the next wave's (its fall and last landing, at least one shot gap, less the overlap). */
export function airSpan(c, fall, offs) {
  const last = offs.length ? offs[offs.length - 1] : 0;
  const over = has(c.airOverlap) ? c.airOverlap : 0;
  return Math.max(0.1, fall + Math.max(ARTY.every, last) - over);
}
/** The number of waves (panel `airWaves`, else AIR_WAVES). */
export const airWaves = (c) => (has(c.airWaves) && c.airWaves >= 1 ? Math.floor(c.airWaves) : AIR_WAVES);
/** Squared distance from `e` to the nearest of `pts` (Infinity with none): the spread's spacing measure. */
const nearest2 = (e, pts) => {
  let m = Infinity;
  for (const p of pts) { const d = (e.x - p.x) * (e.x - p.x) + (e.y - p.y) * (e.y - p.y); if (d < m) m = d; }
  return m;
};
// The airstrike in his leap (the user, 2026-11-27, "the airstrike sounds like a good plan"): waves of missiles (AIR_WAVES)
// while he is up, each on one enemy, a 3x3 area (the user: "a 3x3 area gets bombarded") [unverified: the
// official area's size] at his Hero Bomb's 0.5 ATK [src: official enemy_database enemy_1533_stmkgt skills
// HeroBomb[first_state] atk_scale 0.5]; damage and fall are panel values (fall start: his bomb projectile_enemy_stmkgt_s
// lifeTime 5.5 s, overlay entries.json projectiles).
// Their areas (the user, 2026-11-28: the 3x3 "too huge", "the square + half way into the next square at most for the
// radius ... should be more than 1 square"): a circle around the impact, its radius in tiles a panel value each
// (`artyRadius`, `airRadius`); a cleared one hits the target alone
const inBlast = (e, x, y, r) => (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y) <= r * r + 1e-9;

// Zantetsuken [src: official enemy_database enemy_1533_stmkgt skills Zantetsuken]: times 3, atk_scale 1.25, spCost 4
const ZAN_TIMES = 3, ZAN_SCALE = 1.25, ZAN_SP = 4;
// Boost [src: official enemy_database skills Boost]: move_speed +0.3, attack_speed +100 (its cooldown 45 / initCooldown 25
// timed the leap until flow v2: the steam gauge decides it now)
const BOOST_MOVE = 0.3, BOOST_ASPD = 100, BOOST_RESIST = 0.3;   // (Boost damage_resistance 0.3)
// his second form's attack speed, pressurized [src: official enemy_database enemy_1533_stmkgt talents reborn.attack_speed 100]
const REBORN_ASPD = 100;
// the boosted state's extra block (B5, the user's pick, 2026-11-28: "+1 block count while boosted")
const BOOSTED_BLOCK = 1;
// reborn.damage_resistance 0.3 [src: official enemy_database talentBlackboard reborn.damage_resistance]
const SECOND_FORM_RESIST = 0.3;
// his revive (the user, 2026-11-29: "I don't think he should actually dies, after the long wait animation, let's try having
// his phase 2 mode active"): the official wait before the second form and the invincibility after it
// [src: official enemy_database enemy_1533_stmkgt talents reborn.duration 8, reborn.stmkgt_t_state_2[reborn_invincible].duration 15]
const REBORN_DUR = 8, REBORN_INV = 15;
/** The debuffs his two big blows may give, by the panel's `blowDebuff` number (public/dev/sandbox-steamknight.js PICKS). */
const BLOW_DEBUFFS = Object.freeze([null, 'fragile', 'artsFragile', 'physFragile', 'elemFragile', 'defDown', 'resDown']);

const DIRS = Object.freeze({ RIGHT: [0, 1], LEFT: [0, -1], UP: [1, 0], DOWN: [-1, 0] }); // dir.js: UP = +row (row 0 is the bottom)
const CARDINAL = Object.freeze([[0, 1], [0, -1], [1, 0], [-1, 0]]);
// The Pile Driver's area: the range of Ch'en's Chi Xiao - Unsheath, [dRow, dCol] facing RIGHT (dir.js), turned the way he
// aims [src: official skill_table skchr_chen_2 rangeId 3-12; range_table 3-12 grids] — its range only, the rest of the
// Pile Driver stays his (the user, 2026-11-29: "the attack should behave more like ch'en(original, not alter) S2" — "i
// only meant for ch'en's range of her S2, not the rest of its mechanics")
const PILE_AREA = Object.freeze([[1, 0], [1, 1], [0, 0], [0, 1], [0, 2], [0, 3], [-1, 0], [-1, 1]]);
const PROFILE = Object.freeze({ canHitFly: false });

const cfgOf = (battle) => {
  const c = battle.flags?.steamKnight;
  return c && typeof c === 'object' && c.enabled ? c : null;
};

const isBig = (e) => e.isBoss || e.def?.rank === 'ELITE' || e.def?.rank === 'BOSS';
/** The ally blue box: the end tiles of the field's ground routes (simdata normalizeRoute `end`, [r, c]), inside the rect. */
const homeEnds = (battle) => {
  const R = battle.rect, out = [];
  for (const rt of battle.routes || []) {
    if (!rt || rt.motion !== 'WALK' || !Array.isArray(rt.end)) continue;
    const r = Math.max(R.r0, Math.min(R.r1, rt.end[0])), c = Math.max(R.c0, Math.min(R.c1, rt.end[1]));
    if (!out.some(([a, b]) => a === r && b === c)) out.push([r, c]);
  }
  return out;
};
const groundFoes = (battle, u) => battle.enemies.filter((e) => e.alive && !e.hidden && !e.isFlying && canTargetEnemy(u, e, PROFILE));
// ---- the leader fields (the user, 2026-11-29: "he is so confused in final assaults and hidden cores, for example, against
// opfor: gun"; their go-ahead "Build it" on the plan): a round's leader no one blocks (OpFor: Gun is unblockable,
// server/sim/content/bosses.js 'boss:unblockable') walked through him while he stood and fought what his block found.
/** A leader of the round: his main target where one stands on the field. */
const isLeader = (e) => !!e.isBoss;
/** Is (x, y) on his player's part of the field: the engine's owner rule (spawns.js _ownerForTile: a pair field's half,
 *  columns 11 on the right one; one player owns the whole field). */
const onMine = (battle, u, x, y) => {
  const o = typeof battle._ownerForTile === 'function' ? battle._ownerForTile([Math.round(y), Math.round(x)]) : null;
  return o == null || u.ownerId == null || o === u.ownerId;
};
/** The enemies on his half first: those of `list` there, else all of them (he crosses over only when his half is empty). */
const mineFirst = (battle, u, list) => { const m = list.filter((e) => onMine(battle, u, e.x, e.y)); return m.length ? m : list; };
/** The leaders he goes for: the live, targetable ones on his half first. */
const leadersOf = (battle, u) => mineFirst(battle, u, groundFoes(battle, u).filter(isLeader));
/**
 * What a hit of `raw` (`type`, `pierce` of DEF ignored) on `e` costs the round's leaders, estimated before it lands (the
 * user, 2026-11-29, on the Hidden Core: "Most boss damage"): the hit after DEF / RES [src: server/sim/attack/calculation.js
 * mitigate] and the damage-taken multipliers (as estimateTargetDamage: OpFor: Gun's ×0.2 while its springs live is one,
 * bosses.js 'boss:confession'), a Gunshatter's while its shield is up (its talent `1.damage_scale`, 0.1 [src: data/
 * enemies.json enemy_9018_actrpa talents]; bosses.js kitSpring), at most the HP it has. A leader costs itself that; a
 * Gunshatter passes the same amount on to OpFor: Gun as HP loss (bosses.js PART_TRANSFER, "等量"), so it costs the leaders
 * as much while one lives; anyone else costs them nothing.
 */
const leaderCost = (battle, e, raw, type, pierce = 0) => {
  const spring = !!e.findBuff?.('boss:springUnblockable');
  if (!isLeader(e) && !(spring && battle.enemies.some((o) => o.alive && isLeader(o)))) return 0;
  return hitEstimate(e, raw, type, pierce);
};
/** A hit of `raw` on `e` estimated before it lands: after DEF / RES and its damage-taken multipliers, a Gunshatter's shield
 *  (leaderCost), at most its HP. */
const hitEstimate = (e, raw, type, pierce = 0) => {
  // (the taken multipliers as the engine's own estimate reads them: calculation.js estimateTargetDamage, private to attack/)
  const taken = num(e.s.dmgTakenMul, 1) * (type === 'arts' ? num(e.s.artsTakenMul, 1) : num(e.s.physTakenMul, 1));
  let d = Math.max(0, mitigate(raw, type, e.s, { defIgnorePct: pierce }) * taken);
  if (e.findBuff?.('boss:springUnblockable') && e.findBuff('boss:springShield')) d *= Math.max(0, Math.min(1, num(e.def?.talents?.bb?.['1.damage_scale'], 1)));
  return Math.min(d, Math.max(0, e.hp));
};

/** Straight lane from tile (r, c) along `d`: the clear tile count and the enemies on it (offset < 0.5), nearest first. */
function lane(battle, r, c, d, foes) {
  let n = 0, rr = r, cc = c;
  for (;;) {
    rr += d[0]; cc += d[1];
    if (!battle.grid.inRect(rr, cc) || !battle.grid.groundPassable(rr, cc)) break;
    n++;
    if (n > ROWS + COLS) break;
  }
  const hits = [];
  for (const e of foes) {
    const along = (e.y - r) * d[0] + (e.x - c) * d[1];
    const side = Math.abs((e.y - r) * d[1] - (e.x - c) * d[0]);
    if (along > 0.3 && along <= n + 0.5 && side < 0.5) hits.push({ e, along });
  }
  hits.sort((a, b) => a.along - b.along);
  return { n, hits };
}

/**
 * Is the straight line from (x0, y0) to (x1, y1) walkable ground all the way: every tile it crosses, and at a corner it
 * cuts both tiles beside it, so it never slips diagonally past a wall's or a raised tile's corner (the user, 2026-11-29,
 * of a charge at an angle: "it would be ridiculous if he charges over unwalkable terrain").
 */
function clearLine(battle, x0, y0, x1, y1) {
  const ok = (r, c) => battle.grid.inRect(r, c) && battle.grid.groundPassable(r, c);
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.min(10 * (ROWS + COLS), Math.ceil(hypot(dx, dy) / 0.1));   // loop-cap: 0.1-tile steps across the field
  let pr = Math.round(y0), pc = Math.round(x0);
  for (let i = 1; i <= n; i++) {
    const r = Math.round(y0 + (dy * i) / n), c = Math.round(x0 + (dx * i) / n);
    if (r === pr && c === pc) continue;
    if (!ok(r, c) || (r !== pr && c !== pc && (!ok(pr, c) || !ok(r, pc)))) return false;
    pr = r; pc = c;
  }
  return true;
}
/** The held Breakthrough Charge on a leader field: how long he waits in the charged pose for a clear line to a leader
 *  before he goes back to fighting and takes the fallback leap (the user, 2026-11-29: "a 20s timeout"). */
const CHARGE_HOLD = 20;

/**
 * A tile he may land on: walkable ground a melee operator could be deployed on (grid.js blockable: LOW, buildable ALL /
 * MELEE). The user, 2026-11-29, on a landing onto Vendla's tile (10,3) of act1autochess_m03 — a `tile_floor`, LOW and
 * walkable but buildable NONE, drawn raised: "he's a ground unit, and he leaped to a high ground tile". `tile_floor`
 * is no place an operator of his kind could be put, so it is no place to land.
 */
const landable = (battle, r, c) => battle.grid.groundPassable(r, c) && battle.grid.blockable(r, c);

function freeTileNear(battle, x, y, avoid = null, skip = null) {
  let best = null, bd = Infinity;
  const r0 = Math.round(y), c0 = Math.round(x);
  for (let r = r0 - 3; r <= r0 + 3; r++) {
    for (let c = c0 - 3; c <= c0 + 3; c++) {
      if (!battle.grid.inRect(r, c) || !landable(battle, r, c)) continue;
      if (skip && skip(r, c)) continue;
      const o = battle._occ[r * COLS + c];
      if ((o && o.alive && o !== avoid) || battle.downOn(r, c)) continue;
      const d = (c - x) * (c - x) + (r - y) * (r - y);
      if (d < bd - 1e-9) { bd = d; best = [r, c]; }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// the kit

export function steamKnightKit(bb, raw) {
  const dmgType = raw?.dmgType === 'arts' ? 'arts' : 'phys';
  return {
    skill: null,
    // (fork, 2026-11-24) he attacks every enemy he blocks, like a Centurion (强攻手): the engine's `hitAllBlocked`
    // takes up to his block count from his range, the blocked ones first (ai.js targetCount) [src: PRTS 分支特性信息
    // 强攻手 "普通攻击最大目标数等于阻挡数（不会低于1）"; server/sim/ai.js:360-370]
    trait: { attack: 'melee', dmgType, projectile: null, canHitFly: false, maxTargets: 1, hitAllBlocked: true, heal: null, noAttack: false },
    install(battle, unit) {
      if (battle._skMem?.skHybridPending) {
        const opts = battle._skMem.skHybridPending;
        battle._skMem.skHybridPending = null;
        return installHybridSteamKnight(battle, unit, opts);
      }
      const cfg = () => cfgOf(battle) ?? {};
      const sk = unit.mem.sk = { phase: 'none', walk: null, attacks: 0, t: 0, clock: 0, dir: DIRS.RIGHT, dash: null, target: null };
      // he blocks (user, 2026-11-24); the official enemy record has blockCnt 0, so how many is a PANEL VALUE. A cleared
      // panel field is off (`sandbox-steamknight.js`: an empty input sends nothing) — the same reading as the dash and
      // the side damage — so the fallback is 0, not 1 (the sandbox panel's own start value is 1)
      unit.base.blockCnt = has(cfg().blockCnt) ? Math.floor(cfg().blockCnt) : 0;
      // his own walking speed: an ally's base is 0 (units.js), so he walked on the Boost's +0.3 alone
      // [src: official enemy_database enemy_1533_stmkgt level 0 attributes moveSpeed 0.5]
      // (the normalized enemy record carries it at the top, simdata.js normalizeEnemy — `.stats.moveSpeed` read nothing,
      // so he walked 0.15 / 0.3 tiles/s instead of the user's 0.4 / 0.55)
      unit.base.moveSpeed = num(battle.data.getEnemy(STEAM_KNIGHT_ID)?.moveSpeed, 0);
      // his swing at its natural speed (the user, 2026-11-28: "Natural speed" — at his 5 s unpressurized interval the clip
      // was stretched to 0.4×, "like everything is played in slow motion"): his attack clip may play faster with attack
      // speed but never slower than its own 2 s (maxScale 1, read by ai.js allyCastWindup; the view times the clip from
      // the cast's wind-up); between swings he stands ready. His own copy: the record is shared and frozen
      if (unit.def?.attackAnim && !(unit.def.attackAnim.maxScale <= 1)) {
        unit.def = Object.freeze({ ...unit.def, attackAnim: Object.freeze({ ...unit.def.attackAnim, maxScale: 1 }) });
      }
      // full power from spawn: the Boost's move speed and attack speed stay on [src: Boost move_speed / attack_speed]
      // (the user, 2026-11-28, taking B2 back: "his non boosted attack speed as it is was meant for fighting operators, not
      // fighting enemies. I think he should always get the 100 attack speed extra")
      battle.addBuff(unit, { key: 'sk:boost', persist: true, allowDead: true, mods: { moveFlat: BOOST_MOVE, aspd: BOOST_ASPD } });
      // his stats, tunable in the sandbox panel (the user, 2026-11-24: "I would like to tune his stats"): a panel value
      // replaces the official record's (enemy_database attributes atk 1600, maxHp 65000, def 2000, baseAttackTime 5)
      for (const k of ['atk', 'maxHp', 'def', 'bat']) if (has(cfg()[k]) && cfg()[k] > 0) unit.base[k] = cfg()[k];
      if (cfg().secondFormResist) battle.addBuff(unit, { key: 'sk:resist', persist: true, allowDead: true, mods: { dmgTakenMul: 1 - SECOND_FORM_RESIST } });

      // ---- his contact: along his lane as far as his dome reaches (the user, 2026-11-25: "block from further ... around
      // where the dome is", a PANEL VALUE), across it the official ground block radius, so the next row is not his; with
      // the field cleared the official radius all round [src: server/sim/constants.js BLOCK_RADIUS_SQ.ground]
      const BODY_R2 = BLOCK_RADIUS_SQ.ground;
      const reach = () => (has(cfg().blockDist) && cfg().blockDist > 0 ? cfg().blockDist : Math.sqrt(BODY_R2));
      const touches = (e, dir) => {
        const al = (e.y - unit.y) * dir[0] + (e.x - unit.x) * dir[1], off = (e.y - unit.y) * dir[1] - (e.x - unit.x) * dir[0];
        return (al * al) / (reach() * reach()) + (off * off) / BODY_R2 < 1;
      };
      /** The boost's blow lands with the target this far ahead: the pile's reach, never inside what he carries. */
      const strikeAt = () => Math.max(1.0, reach());

      const setPhase = (p, extra = {}) => { sk.phase = p; sk.t = 0; Object.assign(sk, extra); };
      // ---- his facing (the user, 2026-11-28: "he can't turn around, the man is moonwalking backwards when he's walking
      // to an enemy to his left"): he faces where he walks, where his blocked enemies are and where he boosts. An ally's
      // view turns only by its direction, so it is published in the snapshot (`face`, events.js; the view reads it)
      unit.mem.publishFacing = true;
      /** Face left or right by the sign of `dx` (a small dx keeps the facing). */
      const faceBy = (dx) => {
        if (Math.abs(dx) <= 0.05) return;
        const d = dx < 0 ? 'LEFT' : 'RIGHT';
        if (unit.dir !== d) unit.dir = d;
      };
      /** The Pile Driver's aim from his offset to what it strikes ([dx, dy]): up or down when that is mostly above or
       *  below him on another row (|dy| over |dx| and half a tile, a tile's edge), else his body's left or right — the two
       *  never disagree (F2, the user's pick, 2026-11-29). */
      const aimOf = (dx, dy) => (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) >= 0.5 ? (dy > 0 ? 'UP' : 'DOWN') : unit.dir);
      const SHIELD = 'sk:untouchable';
      // Invincible only in the air and at the landing: the official leap flags him invincible from take-off to landing
      // [src: official buff stmkgt_invincible[hero_bomb]]. In the bunker (stance, dash, thrust) he can be hit but blocks
      // nobody (his body is not on the tile his block sits on): `noBlock` alone.
      const BUNKER = 'sk:bunker';
      const shield = (on) => {
        // (the official HeroBomb's invincibility has no visible effect of its own: the effect Dev 65 laid on it, the
        // Reborn talent's `stmkgt_immortal_buff_01`, is the boss's revive look and read wrong on a landing — the user,
        // 2026-11-24. The official TriggerHeroBomb shield stays, played by the generic talent layer)
        if (on && !unit.findBuff(SHIELD)) {
          battle.addBuff(unit, { key: SHIELD, persist: true, allowDead: true, flags: { untargetable: true, invulnerable: true, noBlock: true, disarm: true } });
        }
        if (!on && unit.findBuff(SHIELD)) battle.removeBuff(unit, SHIELD);
      };
      const bunker = (on) => {
        // (disarm: no normal attack starts during the pile bunker — its clips are the official Zantetsuken's)
        if (on && !unit.findBuff(BUNKER)) battle.addBuff(unit, { key: BUNKER, persist: true, allowDead: true, flags: { noBlock: true, disarm: true } });
        if (!on && unit.findBuff(BUNKER)) battle.removeBuff(unit, BUNKER);
      };
      // the charge before the boost: he stands and keeps blocking by contact (the user, 2026-11-24: "he should block
      // while charging"); only his weapon is out of action, so the buff disarms without the bunker's noBlock
      const CHARGE = 'sk:charge';
      const charging = (on) => {
        if (on && !unit.findBuff(CHARGE)) battle.addBuff(unit, { key: CHARGE, persist: true, allowDead: true, flags: { disarm: true } });
        if (!on && unit.findBuff(CHARGE)) battle.removeBuff(unit, CHARGE);
      };
      // the standing Zantetsuken: no normal attack starts while it runs; he keeps blocking
      const ZAN = 'sk:zan';
      const zanning = (on) => {
        if (on && !unit.findBuff(ZAN)) battle.addBuff(unit, { key: ZAN, persist: true, allowDead: true, flags: { disarm: true } });
        if (!on && unit.findBuff(ZAN)) battle.removeBuff(unit, ZAN);
      };
      // walking up to an enemy in reach that nobody blocks: no swing starts on the way
      const CLOSE = 'sk:close';
      // ---- the steam gauge (flow v2 E5 + E2 + E6, the user, 2026-11-28: "Your recommendation sounds like a good idea";
      // the reward "from 90%"). No more leap timer: the gauge fills from his fighting — each swing that lands (`gaugeHit`),
      // each hit he takes (`gaugeHurt`), each enemy he kills (`gaugeKill`), a little every second on the ground
      // (`gaugeSec`), all panel values. At GAUGE_EARLY he plays Boost_A and is pressurized ([Pneumatic Pressurization],
      // his official name for the Boost: the handbook) — the lock on his leaps. Steam is then his fuel (the user,
      // 2026-11-28: "after his boost, all gains still work normally. leap, airstrike, boosted pile driver costs like usual,
      // only when he's idling or walking that the steam drains, and he loses boost when it reaches 0%"; the costs "leap is
      // 15%, artillery and airstrike is free", the Breakthrough Charge 10 %): a leap pays `leapCost` at take-off, the
      // Breakthrough Charge after it `chargeCost`; idle or walking, pressurized, he loses `gaugeDrain` a second; at 0 the
      // pressure is gone (`vent`). From GAUGE_EARLY a Victorian in danger elsewhere (E2) or a breach (E6) calls a leap; at
      // GAUGE_REWARD he leaps on his own, the reward leap.
      const GAUGE_EARLY = 0.5, GAUGE_REWARD = 0.9, GAUGE_FULL = 1;   // the user's 50 %, 90 % and 100 % (steam-knight-flow-v2.md E)
      const BOOSTED = 'sk:boosted';   // pressurized, Boost_A to 0 %: faster walk and swings, steam armour, +1 block, double charge
      sk.gauge = 0;
      const gaugeOn = () => !unit.hidden && sk.phase !== 'air' && sk.phase !== 'leapUp';
      const cost = (key) => (has(cfg()[key]) ? cfg()[key] : 0);
      /** Steam spent (a leap, the Breakthrough Charge, the idle drain); at 0 a pressurized knight loses his pressure. */
      const gaugeSpend = (n) => {
        if (!(n > 0)) return;
        sk.gauge = Math.max(0, sk.gauge - n);
        if (sk.gauge <= 1e-9 && sk.boosted && !sk.rewardHold) depressurize();
        else gaugeSend();
      };
      /**
       * The reward leap spends the whole tank (the user, 2026-11-28: "after that leap, his resources should get reset
       * somehow"; "the gauge still gets the above 90% refunds. But below 90% it gets reset"): at its take-off the gauge
       * drops to 0 (no leap or Charge cost), the steam above 90 % comes back at the touchdown, and he keeps his pressure
       * (`rewardHold`) through the landing's sequence and the overdrive, filling from his fighting; then the pressure is
       * released (`vent`, why 'overdrive', `left`: the steam he has earned since) and Boost_A comes again at GAUGE_EARLY.
       */
      /** Pressurized (the boost branch below has why each one): the Boost's walk, his second form's +100 attack speed, the
       *  Boost's 30 % resistance, +1 block. */
      const pressurize = () => {
        sk.boosted = true;
        if (!unit.findBuff(BOOSTED)) battle.addBuff(unit, { key: BOOSTED, persist: true, allowDead: true,
          mods: { moveFlat: BOOST_MOVE, aspd: REBORN_ASPD, dmgTakenMul: 1 - BOOST_RESIST, blockCnt: BOOSTED_BLOCK } });
      };
      const releaseReward = () => {
        if (!sk.rewardHold) return;
        sk.rewardHold = false;
        if (!unit.alive || !sk.boosted || sk.form2) return;   // (his second form keeps its pressure: form2)
        sk.boosted = false;
        if (unit.findBuff(BOOSTED)) battle.removeBuff(unit, BOOSTED);
        battle.fx('steamKnight', { id: unit.id, kind: 'vent', x: unit.x, y: unit.y, full: true, left: Math.round(sk.gauge * 1000) / 1000, why: 'overdrive' });
        gaugeSend(true);
      };
      /** Out of steam: the pressure is gone (`vent`: the dial drops to 0 with a burst), Boost_A again at the next GAUGE_EARLY. */
      const depressurize = () => {
        if (sk.form2) { sk.gauge = 0; gaugeSend(true); return; }   // his second form is pressurized for good (form2)
        sk.gauge = 0;
        sk.boosted = false;
        if (unit.findBuff(BOOSTED)) battle.removeBuff(unit, BOOSTED);
        battle.fx('steamKnight', { id: unit.id, kind: 'vent', x: unit.x, y: unit.y, full: false, left: 0, why: 'empty' });
        gaugeSend(true);
      };
      /** The `gauge` event: on a 5 % change, a pip change, a zone change, or `force` (spawn, landing, vent). */
      const gaugeSend = (force = false) => {
        const v = Math.round(Math.min(1, sk.gauge) * 1000) / 1000, pips = Math.min(ZAN_SP, sk.attacks | 0);
        const early = v >= GAUGE_EARLY - 1e-9, reward = v >= GAUGE_REWARD - 1e-9;
        const last = sk.gaugeSent;
        if (!force && last && Math.abs(v - last.v) < 0.05 - 1e-9 && pips === last.pips && early === last.early && reward === last.reward) return;
        sk.gaugeSent = { v, pips, early, reward };
        battle.fx('steamKnight', { id: unit.id, kind: 'gauge', x: unit.x, y: unit.y, v, pips, early, ...(reward ? { reward: true } : {}) });
      };
      const gaugeAdd = (key, n = 1) => {
        const c = cfg();
        if (!gaugeOn() || !has(c[key]) || !(c[key] > 0)) return;
        sk.gauge = Math.min(1, sk.gauge + c[key] * n);
        gaugeSend();
      };
      // hits he takes, and kills of his
      battle.on('damaged', (c) => { if (c.target === unit && c.amount > 0) gaugeAdd('gaugeHurt'); }, { owner: unit });
      battle.on('death', (c) => { if (c.killer === unit && c.unit?.side === 'enemy') gaugeAdd('gaugeKill'); }, { owner: unit });

      /** A Victorian of his in danger, not at his side (E2: "elsewhere"): the neediest one more than NEAR tiles off. */
      const NEAR = 1.5;   // [ASSUMED] not one he already stands by (his range: his tile and the 4 around it); user OK 2026-11-29
      // Only a living one: a knocked-out Victorian calls his entrance (onto the body), but a leap cannot help one any more
      // (the user, 2026-11-28: "check tick 3100 onwards … that's some fast leaping there" — two leaps 1 tick apart onto
      // knocked-out Victorians' tiles, the highest tier first)
      const needOf = () => neediest(battle, (sk.members || []).filter((a) => a.alive && !battle.isDown(a) && hypot(a.x - unit.x, a.y - unit.y) > NEAR + 1e-9));
      // ---- threat prioritization (the user, 2026-11-28: "he should leap if he can if the enemies he block cannot reach the
      // blue box faster than the more immediately threat. Basically he needs to have some kind of threat prioritization";
      // "lives first and strength breaking ties"). Every leap weighs two futures: he STAYS, or he GOES to a spot. In each,
      // the enemies walking to the blue box are caught by the blockers on their way (a free block slot on a tile of their
      // path, in the order they get there); the rest leak. The cost of a future: the lives they take (each enemy's own
      // leak cost, `lpr`), then their strength (the hits of his it would take to kill them). Going releases the enemies
      // he holds and puts him on the spot only once he is down (take-off to touchdown).
      /** Seconds from his take-off to his touchdown, for the leap he would make now (its airstrike, if it brings one). */
      const leapTime = () => {
        const c = cfg();
        let air = 0;
        if (!(sk.lastRanged === 'air' || !has(c.airDmg))) {
          const fall = has(c.airFall) ? c.airFall : 0;
          const n = has(c.airPerWave) ? Math.max(1, Math.floor(c.airPerWave)) : Math.max(1, groundFoes(battle, unit).length);
          const offs = airOffsets(c, n), span = airSpan(c, fall, offs);
          air = (airWaves(c) - 1) * span + Math.max(span, fall + offs[offs.length - 1]);
        }
        return CLIP.leapUpLen + air + CLIP.landTouch;
      };
      /** His hits to kill `e` now: its HP over one hit of his ATK after its DEF / RES [src: server/sim/attack/calculation.js mitigate]. */
      const hitsToKill = (e) => {
        const atk = unit.s.atk;
        const hit = dmgType === 'arts'
          ? Math.max(atk * (1 - Math.min(100, Math.max(0, e.s.res ?? 0)) / 100), MIN_DAMAGE_RATIO * atk)
          : Math.max(atk - Math.max(0, e.s.def ?? 0), MIN_DAMAGE_RATIO * atk);
        return hit > 0 ? Math.ceil(e.hp / hit) : Infinity;
      };
      /** An enemy on its way to the blue box: its path there (tiles, from where it is), speed, ETA, leak cost, strength. */
      const walkerOf = (e) => {
        const legs = e.route?.legs, end = legs && legs.length ? legs[legs.length - 1] : null;
        if (!end || !Number.isFinite(end.r) || !Number.isFinite(end.c)) return null;
        const speed = e.s.moveSpeed * MOVE_SCALE;
        if (!(speed > 0)) return null;
        const path = battle.grid.findPath(Math.round(e.y), Math.round(e.x), end.r, end.c);
        if (!path || !path.length) return null;
        return { e, path, speed, eta: (path.length - 1) / speed, lives: num(e.lpr, 1), strength: hitsToKill(e), weight: e.blockWeight ?? 1 };
      };
      /**
       * One future: `holders` [{ r, c, room, from }] (a free block slot count on a tile, there from `from` s on) catch
       * `walkers` in the order they reach the box; returns the lives and strength that leak, and the walkers that leak.
       */
      const future = (holders, walkers) => {
        const left = holders.map((h) => h.room), at = new Map();
        holders.forEach((h, i) => { const k = h.r * 1000 + h.c; if (!at.has(k)) at.set(k, []); at.get(k).push(i); });
        let lives = 0, strength = 0;
        const leaked = [];
        for (const w of walkers) {
          let caught = false;
          for (let i = 0; i < w.path.length && !caught; i++) {
            const here = at.get(w.path[i][0] * 1000 + w.path[i][1]);
            if (!here) continue;
            for (const j of here) if (left[j] >= w.weight && i / w.speed >= holders[j].from - 1e-9) { left[j] -= w.weight; caught = true; break; }
          }
          if (!caught) { lives += w.lives; strength += w.strength; leaked.push(w); }
        }
        return { lives, strength, leaked };
      };
      const better = (a, b) => a.lives < b.lives || (a.lives === b.lives && a.strength < b.strength);
      /** The field as it is now (once a tick): the walkers, the other blockers, his own hold. */
      const threatView = () => {
        if (sk.threat && sk.threat.t === battle.time) return sk.threat;
        const weight = (u) => (u.blocking || []).reduce((n, e) => n + (e.alive ? (e.blockWeight ?? 1) : 0), 0);
        const others = [];
        for (const a of battle.allyUnits) {
          if (a === unit || !a.alive || a.hidden || a.isFlying) continue;
          const room = Math.floor(num(a.s.blockCnt, 0)) - weight(a);
          if (room > 0) others.push({ r: Math.round(a.y), c: Math.round(a.x), room, from: 0 });
        }
        const byEta = (a, b) => a.eta - b.eta || a.e.id - b.e.id;
        const walkers = groundFoes(battle, unit).filter((e) => e.moving && blockable(e)).map(walkerOf).filter(Boolean).sort(byEta);
        const held = unit.blocking.filter((e) => e.alive).map(walkerOf).filter(Boolean);
        const mine = { r: Math.round(unit.y), c: Math.round(unit.x), room: Math.floor(num(unit.s.blockCnt, 1)) - weight(unit), from: 0 };
        const stay = future([...others, ...(mine.room > 0 ? [mine] : [])], walkers);
        sk.threat = { t: battle.time, others, walkers, held, stay, T: leapTime(), byEta };
        return sk.threat;
      };
      /** The future if he goes to `spot` ({ r, c }): his hold released, his block slots there once he is down. */
      const goTo = (v, spot) => {
        const me = { r: spot.r, c: spot.c, room: Math.floor(num(unit.s.blockCnt, 1)), from: v.T };
        return future([...v.others, me], [...v.walkers, ...v.held].sort(v.byEta));
      };
      /** The most urgent threat he can still reach: the first walker that leaks if he stays and gets to the box after he is down. */
      // Never onto the blue box itself, and no leap to where he already is (the user, 2026-11-28: "he leaped into the blue
      // box around 1509. This also feels so weird"; round 13 had two threat leaps land on the box tile, one a 0.7-tile hop
      // from beside it): the spot stops at the path's last tile before the box, no box tile is taken, and a spot within
      // NEAR of him is no leap — he is at the most urgent threat already and fights it where he stands.
      const threatSpot = (v, d) => {
        const ends = homeEnds(battle), onBox = (r, c) => ends.some(([er, ec]) => er === r && ec === c);
        for (const w of v.stay.leaked) {
          if (w.eta < v.T - 1e-9 || w.path.length < 2) continue;
          // ahead of it on its path, where it will be when he is down, one tile on (short of the box)
          let k = Math.min(w.path.length - 2, Math.ceil(w.speed * v.T) + 1);
          // R2 (the user, 2026-11-29, "alright, let's go with that"): as far on along its path as still catches it — the
          // last tile before the box, if it has not got there by the time his Breakthrough Charge starts (the landing clip
          // and the stance after the touchdown) — the longest run back at it
          const atCharge = Math.ceil(w.speed * (v.T + CLIP.landLen + CLIP.stanceBeginLen));
          if (w.path.length - 2 > Math.max(k, atCharge)) k = w.path.length - 2;
          const t = freeTileNear(battle, w.path[k][1], w.path[k][0], unit, onBox);
          if (!t) continue;
          if (hypot(t[1] - unit.x, t[0] - unit.y) <= NEAR + 1e-9) return null;
          return { r: t[0], c: t[1], d, w };
        }
        return null;
      };
      /**
       * What would make him leap now, with where he lands. From GAUGE_EARLY: the most urgent threat to the blue box when
       * going there leaks less than staying (lives, then strength); else a Victorian in need (on them) when going leaks no
       * more than staying. At GAUGE_FULL on his own, under the same "no more" rule (else the gauge waits). Every leap at
       * GAUGE_REWARD or more is a reward leap. null: no leap (or no dash speed set: no bunker, no leap).
       */
      const leapWant = () => {
        const c = cfg();
        if (!has(c.dashSpeed) || !(c.dashSpeed > 0)) return null;
        // only a leap he can pay for whole: the take-off and the Breakthrough Charge after it
        if (sk.gauge < cost('leapCost') + cost('chargeCost') - 1e-9) return null;
        if (sk.gauge < GAUGE_EARLY - 1e-9) return null;
        const ps = battle.getPlayer(unit.ownerId), d = DIRS[ps ? ps.dir : 'RIGHT'] ?? DIRS.RIGHT;
        const onOp = (a) => { const p = opSpot(battle, a); return { r: p.y, c: p.x, d }; };
        // (the user, 2026-11-28: "only at 100% does he leap on his own, it's just that 90% leap already gives him the reward,
        // the 10% from 90 to 100 will be given as extra gauge when he lands"): every leap at GAUGE_REWARD or more is a
        // reward leap, whatever called it; on his own only at GAUGE_FULL
        const reward = sk.gauge >= GAUGE_REWARD - 1e-9;
        const v = threatView();
        const ok = (spot, strict) => { const go = goTo(v, spot); return strict ? better(go, v.stay) : !better(v.stay, go); };
        const threat = threatSpot(v, d);
        if (threat && ok(threat, true)) return { kind: 'threat', reward, spot: { r: threat.r, c: threat.c, d, e: threat.w.e } };
        const who = needOf();
        if (who) { const spot = onOp(who); if (ok(spot, false)) return { kind: 'need', reward, spot }; }
        if (sk.gauge >= GAUGE_FULL - 1e-9) {
          // L2 (the user, 2026-11-29: "both L1 and L2"): on a leader field his 100 % leap is a strike on the leader, not a
          // retreat — he comes down on a tile he can charge one from (reachLanding, read again at the landing)
          // R1 (2026-11-29, on every field): the landing that gives his Breakthrough Charge the biggest blow (runLandings),
          // the first of them that the stay-or-go check lets him take
          for (const spot of runLandings()) if (ok(spot, false)) return { kind: 'full', reward: true, spot, run: true };
          const m = sk.members || [];
          const pick = weakestBlocker(m) ?? weakest(m, homeEnds(battle));
          // (no Victorian to land on: the lane rule's spot, read again at the landing — checked as it stands now)
          const spot = pick ? onOp(pick) : bestLanding();
          // (no hop: never a 100 % leap onto a spot within NEAR of him — the old lane rule took the tile he stood on)
          const hop = spot && hypot(spot.c - unit.x, spot.r - unit.y) <= NEAR + 1e-9;
          if (spot && !hop && ok(spot, false)) return { kind: 'full', reward: true, spot: pick ? spot : null };
        }
        return null;
      };
      const leapDue = () => !!leapWant();
      // a queued action (the leap, the Pile Driver): no new swing starts until it does. Only ever put on between swings —
      // never during a cast, which a disarm cancels
      const HOLD = 'sk:queued';
      const queueHold = (on) => {
        if (on && !unit.findBuff(HOLD)) battle.addBuff(unit, { key: HOLD, persist: true, allowDead: true, flags: { disarm: true } });
        if (!on && unit.findBuff(HOLD)) battle.removeBuff(unit, HOLD);
      };
      /**
       * When his last swing's clip ends, as the view plays it: the client stretches the whole attack clip by the scale that
       * puts its strike frame on the hit — the interval over the clip's length, clamped (server/sim/ai.js allyCastWindup,
       * render/app/windup.js) — so it ends that clip × scale after the cast. It follows his attack speed.
       * [src: data/tokens.json enemy_1533_stmkgt attackAnim (Attack_A 2 s, strike 1.133 s)]
       */
      const swingEnd = () => {
        if (!Number.isFinite(unit.lastCastAt)) return -Infinity;   // he has not swung: nothing to wait for
        const a = unit.def?.attackAnim, iv = unit.s.interval;
        if (!a || !(a.dur > 0) || !(iv > 0)) return unit.lastCastAt + CLIP.attackLen;
        const max = Number.isFinite(a.maxScale) ? (a.maxScale < 0 ? Infinity : a.maxScale) : ALLY_ANIM_SCALE_MAX;
        return unit.lastCastAt + a.dur * Math.min(max, Math.max(ALLY_ANIM_SCALE_MIN, iv / a.dur));
      };
      const closing = (on) => {
        if (on && !unit.findBuff(CLOSE)) battle.addBuff(unit, { key: CLOSE, persist: true, allowDead: true, flags: { disarm: true } });
        if (!on && unit.findBuff(CLOSE)) battle.removeBuff(unit, CLOSE);
      };
      const phaseFx = (kind, extra = {}) => battle.fx('phase', { x: unit.x, y: unit.y, id: unit.id, kind, form: kind, ...extra });
      const clearForm = () => battle.fx('phase', { x: unit.x, y: unit.y, id: unit.id, kind: 'skFight', form: null });

      // ---- Zantetsuken ([Furious Defense]): 1 SP per normal attack, at 4 SP his next turn is the standing charge — the
      // official stance (Skill_1_Begin_A 5 s) and thrust (Skill_1_Attack_A, strike at 0.7 s), 3 hits at 1.25 ATK
      // [src: official enemy_database enemy_1533_stmkgt skills Zantetsuken spCost 4, times 3, atk_scale 1.25]
      battle.on('hit', (ctx) => {
        if (ctx.source !== unit || !ctx.dmg?.isAttack || !ctx.target || ctx.target.side !== 'enemy') return;
        // once a swing, however many enemies it hits (the user, 2026-11-28: a swing on 4 blocked enemies charged it at
        // once); B4: double while boosted
        if (sk.chargeCast !== unit.lastCastAt) { sk.chargeCast = unit.lastCastAt; sk.attacks += unit.findBuff(BOOSTED) ? 2 : 1; }
        // charged: no new swing starts (the Pile Driver comes next), and it waits for this swing's clip to end (below)
        if (sk.attacks >= ZAN_SP) sk.zanReady = true;
        // the gauge: once a swing (not once a target)
        if (sk.gaugeCast !== unit.lastCastAt) { sk.gaugeCast = unit.lastCastAt; gaugeAdd('gaugeHit'); } else gaugeSend();
        // a queued action (the leap, the Pile Driver): the swing that was in progress has landed, no new one starts
        if (sk.phase === 'fight' && (leapDue() || sk.zanReady || (!sk.boosted && sk.gauge >= GAUGE_EARLY - 1e-9))) queueHold(true);
      }, { owner: unit });

      // ---- his normal attacks take the enemies he blocks (the user, 2026-11-24: "attack all enemies he blocks"):
      // `hitAllBlocked` collects up to his block count from his range with the blocked ones first (ai.js targetCount);
      // this narrows them to the blocked ones, so a large block count never reaches enemies that walk past him
      // ... and the enemies no one can block in his reach (reachable) keep his swing's spread, leaders first, up to his
      // block count (the user, 2026-11-29: "when the enemies cant be blocked, it seems to lose its AOE feature": a single
      // blocked enemy narrowed the swing to it, the OpFor: Gun beside him left out)
      battle.on('beforeAttack', (ctx) => {
        if (ctx.attacker !== unit || ctx.isSkill) return;
        const blocked = (unit.blocking || []).filter((e) => e.alive);
        const cap = Math.max(1, Math.floor(num(unit.s.blockCnt, 1)), blocked.length);
        const cannotBlock = (e) => !!(e.s.flags.unblockable || e.s.flags.levitate);
        const dist = (e) => hypot(e.x - unit.x, e.y - unit.y);
        // (the most cost to the leaders first — leaderCost: "Most boss damage", the user, 2026-11-29 —, then the nearer)
        const cost = new Map(reachable().map((e) => [e, leaderCost(battle, e, unit.s.atk, dmgType)]));
        const free = [...cost.keys()].filter((e) => !blocked.includes(e) && cannotBlock(e))
          .sort((a, b) => cost.get(b) - cost.get(a) || Number(isLeader(b)) - Number(isLeader(a)) || dist(a) - dist(b) || a.id - b.id);
        if (blocked.length) { ctx.targets = [...blocked, ...free].slice(0, cap); return; }
        if (!free.length) return;
        const rest = (ctx.targets || []).filter((e) => e && !free.includes(e));
        const lead = free.filter((e) => cost.get(e) > 0), others = free.filter((e) => !(cost.get(e) > 0));
        ctx.targets = [...lead, ...rest, ...others].slice(0, cap);
      }, { owner: unit });

      // ---- every landing starts the bunker
      // `after`: what follows the landing clip, 'arty' (the artillery, then the boost) or 'stance' (straight to the boost:
      // the leap's ranged attack was its airstrike)
      // `reward`: a reward landing that took no leap ({ overflow }: the entrance's, below)
      sk.beginLanding = (x, y, dir, leap = false, after = 'arty', reward = null) => {
        sk.walk = null;
        sk.afterLand = after;
        battle.releaseBlocked(unit);
        unit.x = x; unit.y = y;
        shield(true);
        phaseFx('skDrop', { dur: CLIP.landLen });
        setPhase('drop', { dir, dur: CLIP.landLen, dash: null, target: null });
        // `look`: the panel's appearance ('empire': the Armor of the Empire texture, render/units.js steamKnightEmpire), display only
        // (`pressurized`: he comes down already pressurized with no Boost_A of his own — the entrance's — for the view's
        // pressure look; `reward`: a reward landing with no reward leap before it — the entrance's — for the view's crest,
        // which a leap's reward flag on its `leapUp` starts otherwise (the user, 2026-11-29: "how comes im not seeing any
        // crest on the landing … on the entrance"))
        battle.fx('steamKnight', { id: unit.id, kind: 'landing', x, y, leap, ...(reward && !leap ? { reward: true } : {}), ...(reward && !leap && sk.boosted ? { pressurized: true } : {}), ...(cfg().look === 'empire' ? { look: 'empire' } : {}) });
        sk.leap = null;
        gaugeSend(true);   // his dial shows again on the ground
        const rw = leap ? sk.rewardLeap : reward;
        sk.rewardLeap = null;
        // the moment his feet hit the ground (the clip's touchdown): the impact look and the shake hang on it, and the
        // landing hit lands (`r`: its radius, for the look). A reward leap's (`reward`: the crest) gives back the steam
        // it took off with above 90 % (the user: "the 10% from 90 to 100 will be given as extra gauge when he lands")
        battle.after(CLIP.landTouch, () => {
          if (!unit.alive) return;
          battle.fx('steamKnight', { id: unit.id, kind: 'touchdown', x, y, r: landReach(!!rw), ...(rw ? { reward: true, overflow: rw.overflow } : {}) });
          landingHit(x, y, dir, !!rw);
          if (rw && rw.overflow > 0) { sk.gauge = Math.min(1, sk.gauge + rw.overflow); gaugeSend(true); }
          // the overdrive is on from the touchdown, its clock paused until he is back to his swings (overdriveTick): it is
          // for his own swings (the user, 2026-11-28, "Overdrive only": an 8.35 s overdrive had run out before his first
          // one); on at once so its look shows from the landing (the user, 2026-11-29: "his overdrive gauge and glow isnt on
          // until he finished to boost … the scripted sequences dont drain it, like how pile driver is"; "go ahead").
          // With no overdrive set, the held pressure still goes only once the landing's sequence is over (odPending)
          if (rw) { const c = cfg(); if (!sk.form2 && has(c.odDur) && c.odDur > 0) overdrive(x, y, rw.overflow); else sk.odPending = rw.overflow; }
        }, { owner: unit });
      };
      // ---- the reward (flow v2 piece 6, decision E: "R3 is good, R5 is good as well"; the user, 2026-11-28: the 90-100 %
      // range should do "refund plus longer overdrive"). R3: a reward landing hits harder and wider and pushes harder —
      // `rewardDmg` × the landing damage, `rewardReach` × its reach, its own force `rewardForce` (panel). R5: from the touchdown
      // (its clock paused until he is back to his swings), `odDur` s of overdrive, `odExtra` s more at 100 % (in proportion from 90 %), his attacks `odAspd` faster
      // (attack speed, panel). The `overdrive` event carries `dur` for the look.
      /** The landing hit's reach: his block distance, × `rewardReach` on a reward landing. */
      const landReach = (reward) => { const c = cfg(); return Math.round(reach() * (reward && has(c.rewardReach) && c.rewardReach > 0 ? c.rewardReach : 1) * 1e6) / 1e6; };
      const OVERDRIVE = 'sk:overdrive';
      const overdrive = (x, y, overflow) => {
        const c = cfg();
        if (sk.form2) { releaseReward(); return; }   // his second form's overdrive is on for good (form2)
        if (!has(c.odDur) || !(c.odDur > 0)) { releaseReward(); return; }   // no overdrive: the held pressure goes now
        const share = Math.max(0, Math.min(1, overflow / (GAUGE_FULL - GAUGE_REWARD)));
        const dur = Math.round((c.odDur + (has(c.odExtra) && c.odExtra > 0 ? c.odExtra * share : 0)) * 1000) / 1000;
        battle.removeBuff(unit, OVERDRIVE);
        battle.addBuff(unit, { key: OVERDRIVE, persist: true, mods: { aspd: has(c.odAspd) ? c.odAspd : 0 } });
        const paused = odPaused();
        battle.fx('steamKnight', { id: unit.id, kind: 'overdrive', x, y, dur, ...(paused ? { paused } : {}) });
        sk.od = { left: dur, paused };
      };
      /**
       * The overdrive's clock (once a tick): it runs only while he fights with his swings (phase 'fight') — paused in a
       * Pile Driver (the user, 2026-11-28, "Pause during Pile Driver": a Pile Driver charged before the leap took 6 s of
       * an 8.35 s overdrive) and in every scripted sequence: a landing's, its ranged attack and Breakthrough Charge, and a
       * leap's (the user, 2026-11-29: "the scripted sequences dont drain it, like how pile driver is"), so all of it goes
       * to his swings. `overdrive` again on each pause (`paused`, `dur`: what is left) and resume, for the look; at its
       * end the buff goes and the held pressure is released.
       */
      const odPaused = () => sk.phase !== 'fight';
      const overdriveTick = (dt) => {
        const od = sk.od;
        if (!od || sk.form2) return;
        const paused = odPaused();
        if (paused !== od.paused) {
          od.paused = paused;
          battle.fx('steamKnight', { id: unit.id, kind: 'overdrive', x: unit.x, y: unit.y, dur: Math.round(od.left * 1000) / 1000, paused });
        }
        if (paused) return;
        od.left -= dt;
        if (od.left > 1e-9) return;
        sk.od = null;
        battle.removeBuff(unit, OVERDRIVE);
        releaseReward();
      };
      // ---- the landing hit (flow v2 B, the user, 2026-11-28: "B is good"): every ground enemy within his block reach of
      // where his feet touch down (the user, the same day: "the landing hit should reach where he usually blocks enemy
      // at" — 1 tile reached nobody standing in front of the operator he lands on) takes `landDmg` × ATK and is pushed
      // straight away from that point by `landForce` (the official force scale; dead bodies slide the same way). The
      // reach is the panel's block distance (the dome's edge), else the official ground block radius; a cleared damage:
      // no hit
      const landingHit = (x, y, dir, reward = false) => {
        const c = cfg();
        if (!has(c.landDmg)) return;
        // (R3, a reward landing: rewardDmg × the damage, rewardReach × the reach, its own push force — piece 6 above)
        const r = landReach(reward), targets = [], pushes = [];
        const dmg = c.landDmg * (reward && has(c.rewardDmg) && c.rewardDmg > 0 ? c.rewardDmg : 1);
        const force = reward && has(c.rewardForce) ? c.rewardForce : c.landForce;
        for (const e of groundFoes(battle, unit)) {
          if (!inBlast(e, x, y, r)) continue;
          const dx = e.x - x, dy = e.y - y, d = hypot(dx, dy);
          // outward from the landing point; one right under him goes the way he faces
          const out = d > 1e-6 ? [dy / d, dx / d] : dir;
          pushes.push(readyPush(e, force, out));
          targets.push(e.id);
          if (dmg > 0) battle.dealDamage(unit, e, { amount: unit.s.atk * dmg, type: dmgType, isSkill: true, tags: ['steamKnight', 'landing'] });
        }
        pushLater(pushes);
        battle.fx('steamKnight', { id: unit.id, kind: 'landingHit', x, y, r, targets, reward });
      };

      /**
       * The Breakthrough Charge's target (the user, 2026-11-28: "the elite priority for breakthrough charge isnt working
       * that quite well … the fans seems a lot more annoying"; then "alright, let's go with this"): of the enemies in his
       * straight lanes `dirs` from his tile (each as far as it is clear), first the most urgent threat to the blue box (the
       * first that leaks if he stays: threatView), else the strongest (his hits to kill it: hitsToKill, its HP now after its
       * DEF / RES), the farther on a tie. No rank check: an elite is first only when it is the stronger. { e, dir } or null.
       */
      // On a leader field (the user's go-ahead of 2026-11-29 on the plan): a leader no push moves ends its lane — he cannot
      // run through it, so nothing past it is in reach (in r14 he ran through his OpFor: Gun and stopped 1.9 tiles past
      // it) —; the enemies on his half come first (mineFirst); and after the urgent threats the leaders come first.
      const pickChargeTarget = (dirs, skip = []) => {
        const foes = mineFirst(battle, unit, groundFoes(battle, unit).filter((e) => !skip.includes(e)));
        const r = Math.round(unit.y), c = Math.round(unit.x), cands = [];
        for (const dir of dirs) {
          for (const h of lane(battle, r, c, dir, foes).hits) {
            cands.push({ e: h.e, dir, along: h.along });
          }
        }
        if (!cands.length) return null;
        for (const w of threatView().stay.leaked) { const hit = cands.find((x) => x.e === w.e); if (hit) return hit; }
        const lead = cands.filter((x) => isLeader(x.e)).sort((a, b) => a.along - b.along || a.e.id - b.e.id)[0];
        if (lead) return lead;
        const strength = (e) => Math.min(1e9, hitsToKill(e));
        cands.sort((a, b) => strength(b.e) - strength(a.e) || b.along - a.along || a.e.id - b.e.id);
        return cands[0];
      };
      /** A leader he can charge straight at from (x, y), at any angle, over walkable ground (clearLine); nearest first. */
      const leaderLine = (x, y) => {
        const list = leadersOf(battle, unit).map((e) => ({ e, d: hypot(e.x - x, e.y - y) })).filter((o) => o.d > 1e-6)
          .sort((a, b) => a.d - b.d || a.e.id - b.e.id);
        for (const { e, d } of list) if (clearLine(battle, x, y, e.x, e.y)) return { e, dir: [(e.y - y) / d, (e.x - x) / d], along: d };
        return null;
      };
      /**
       * The Breakthrough Charge's pick (the user, 2026-11-29, on the Hidden Core: the first charge "went through windup and
       * all but then cancelled it"). A normal field: his four lanes (pickChargeTarget). A leader field: an urgent threat to
       * the blue box in his lanes first, then a leader in his lanes, then a leader at any angle over walkable ground
       * (leaderLine); with none, null — he holds the charge (the stance case), "your pick" for the rest.
       */
      // Then (the user, 2026-11-29: "his breakthrough charge should be able to turn corners at this point, cause there might
      // be maps where there's not enough room"; "Your picks, no limit"), on every field: his lanes first, as before; else
      // the best target (urgent threats, then leaders, then the strongest) he can reach — straight at it at any angle over
      // walkable ground, else along the walking path around corners (pathTo), with no length limit. On a leader field only
      // the leaders count once his lanes give no threat or leader: with none reachable at all he holds the charge.
      const chargePick = () => {
        const p = pickChargeTarget(CARDINAL);
        // a run-up landing's target (R1 / R2: sk.chargeAim, set where the landing was picked): the run it was picked for,
        // unless an urgent threat stands in his lanes
        const aim = sk.chargeAim;
        if (aim && aim.alive && !aim.hidden && canTargetEnemy(unit, aim, PROFILE) && !(p && threatView().stay.leaked.some((w) => w.e === p.e))) {
          const a = freePick([aim]);
          if (a) return a;
        }
        const leaders = leadersOf(battle, unit);
        if (p && (!leaders.length || isLeader(p.e) || threatView().stay.leaked.some((w) => w.e === p.e))) return p;
        return freePick(leaders.length ? leaders : mineFirst(battle, unit, groundFoes(battle, unit)));
      };
      /** Of `foes`, best first: the urgent threats to the blue box, then the leaders, then the strongest (hitsToKill). */
      const ranked = (foes) => {
        const leaked = new Set(threatView().stay.leaked.map((w) => w.e));
        const strength = new Map(foes.map((e) => [e, Math.min(1e9, hitsToKill(e))]));
        return foes.slice().sort((a, b) => Number(leaked.has(b)) - Number(leaked.has(a)) || Number(isLeader(b)) - Number(isLeader(a))
          || strength.get(b) - strength.get(a) || a.id - b.id);
      };
      /** The best of `foes` he can reach: straight at it over walkable ground (clearLine), else along the walking path. */
      const freePick = (foes) => {
        const list = ranked(foes);
        for (const e of list) {
          const d = hypot(e.x - unit.x, e.y - unit.y);
          if (d > 1e-6 && clearLine(battle, unit.x, unit.y, e.x, e.y)) return { e, dir: [(e.y - unit.y) / d, (e.x - unit.x) / d], along: d };
        }
        for (const e of list) { const r = pathTo(e); if (r) return { e, dir: r.dir, along: r.len, route: r.pts }; }
        return null;
      };
      /**
       * The walking path from him to `e` (grid.findPath, tile to tile), as waypoints at the tile centres after his own
       * tile, its length (from where he stands), and the way to the first; null with no path or nowhere to go.
       */
      // (the straightest of the shortest: the engine's own smoothed waypoints, grid.waypoints — the route pulled tight into
      // straight legs between its corners, as enemies walk — so each waypoint is a real turn and a route has the fewest
      // turns; the user, 2026-11-29: "I need a way to formalize the idea of 'straightest longest path possible that
      // doesn't loop'" — the run from a tile is its shortest walking distance to the target, along the fewest turns)
      const pathTo = (e) => pathFrom(unit.x, unit.y, e);
      /** The charge's route from (x, y) to `e`: { pts (the corners after the start, [r, c]), len, dir } or null. */
      const pathFrom = (x0, y0, e) => {
        const path = battle.grid.waypoints(Math.round(y0), Math.round(x0), Math.round(e.y), Math.round(e.x));
        if (!path || path.length < 2) return null;
        const pts = path.slice(1).map(([r, c]) => [r, c]);
        const unit = { x: x0, y: y0 };   // (from where the route starts)
        let len = 0, x = unit.x, y = unit.y;
        for (const [r, c] of pts) { len += hypot(c - x, r - y); x = c; y = r; }
        const [r0, c0] = pts[0], d0 = hypot(c0 - unit.x, r0 - unit.y);
        if (!(d0 > 1e-6)) return null;
        return { pts, len, dir: [(r0 - unit.y) / d0, (c0 - unit.x) / d0] };
      };
      /**
       * The fallback leap's landing (the user, 2026-11-29: "force a fallback leap for him to land on a valid tile for him to
       * actually fight and reach the boss"): a tile he may land on (landable, his half first, not on the blue box) with a
       * clear line to a leader at least a tile off; of those, as the lane rule: nearest a route's end, then the longest line.
       */
      const reachLanding = () => {
        const ends = homeEnds(battle), R = battle.rect;
        const own = leadersOf(battle, unit).some((e) => onMine(battle, unit, e.x, e.y));
        let best = null;
        for (let r = R.r0; r <= R.r1; r++) {
          for (let c = R.c0; c <= R.c1; c++) {
            if (!landable(battle, r, c) || (own && !onMine(battle, unit, c, r))) continue;
            if (ends.some(([er, ec]) => er === r && ec === c)) continue;
            if (r === Math.round(unit.y) && c === Math.round(unit.x)) continue;   // a leap, not a hop on the spot
            const l = leaderLine(c, r);
            if (!l || l.along < 1 - 1e-9) continue;
            let home = 0;
            if (ends.length) { home = Infinity; for (const [er, ec] of ends) home = Math.min(home, hypot(r - er, c - ec)); }
            if (!best || home < best.home - 1e-9 || (home <= best.home + 1e-9 && l.along > best.len + 1e-9)) best = { r, c, d: l.dir, len: l.along, home };
          }
        }
        return best;
      };
      // ---- the run-up landing (the user, 2026-11-29: "there should be a way for him to also account for damage from the
      // charge distance when leaping, cause as it is, he just leaps a short distance"; their go-ahead "alright, let's go with
      // that" on R1 / R2 and the tie-break): on their link the Breakthrough Charges after his leaps ran 0 to 2.7 tiles, and
      // its blow grows with every tile (`dmgPerTile`)
      /** The Breakthrough Charge's run from (x, y) to `e` up to its reach: straight over walkable ground, else along the
       *  walking path; null with no way there. */
      const runFrom = (x, y, e) => {
        const d = hypot(e.x - x, e.y - y);
        let len;
        if (d > 1e-6 && clearLine(battle, x, y, e.x, e.y)) len = d;
        else { const p = pathFrom(x, y, e); if (!p) return null; len = p.len; }
        // (another leader on the way no longer stops it: he runs past, the user's idea 1 of 2026-11-29 — only his target
        // ends the run)
        return Math.max(0, len - strikeAt());
      };
      /** Its blow on `e` after a run of `run` tiles, estimated (whole tiles: runs a part of a tile apart are as good) — on a
       *  leader field what it costs the leaders (leaderCost). */
      const blowValue = (e, run) => {
        const c = cfg();
        const raw = unit.s.atk * (ZAN_TIMES * ZAN_SCALE + (has(c.dmgPerTile) ? c.dmgPerTile * Math.floor(run + 1e-9) : 0));
        return leadersOf(battle, unit).length ? leaderCost(battle, e, raw, dmgType, pierceOf(c)) : hitEstimate(e, raw, dmgType, pierceOf(c));
      };
      /**
       * R1: the landings of a leap whose point is damage (his 100 % leap, the fallback leap), best first: every tile he may
       * land on (landable, his half first, not the blue box, not within NEAR of him — no hop), by the blow his Breakthrough
       * Charge would land from there on his best target (a leader field: each leader; else the best of `ranked`), at any
       * angle or around corners; on an equal blow the tile in the range of fewer other leaders (the user's tie-break: "prefer
       * the one out of the second boss's range"), then the one nearest a route's end. Each carries the target `e`.
       */
      const runLandings = () => {
        if (sk.runCache && sk.runCache.t === battle.time) return sk.runCache.list;
        const leaders = leadersOf(battle, unit);
        // (no leader: his best target he can reach — the next of `ranked` when no landing has a way to the one before)
        const queue = leaders.length ? [leaders] : ranked(mineFirst(battle, unit, groundFoes(battle, unit))).map((e) => [e]);
        let list = [];
        for (const targets of queue) {
          list = landingsFor(targets, leaders);
          if (list.length) break;
        }
        sk.runCache = { t: battle.time, list };
        return list;
      };
      const landingsFor = (targets, leaders) => {
        const list = [];
        if (targets.length) {
          // the whole field for the run-up, his partner's half too (the user, 2026-11-29: "make him be able to use the other
          // side of the field as well for his charges … As long has he still prioritizes the owner's boss"; "Yes, build it"):
          // the targets stay his own half's first (leadersOf / mineFirst), only where he lands may be across — on their
          // setup 2 his runs had been 3.7 to 5.7 tiles, all from his own half
          const ends = homeEnds(battle), R = battle.rect;
          for (let r = R.r0; r <= R.r1; r++) {
            for (let c = R.c0; c <= R.c1; c++) {
              if (!landable(battle, r, c)) continue;
              if (ends.some(([er, ec]) => er === r && ec === c)) continue;
              if (hypot(c - unit.x, r - unit.y) <= NEAR + 1e-9) continue;
              let best = null;
              for (const e of targets) {
                const run = runFrom(c, r, e);
                if (run == null) continue;
                const v = blowValue(e, run);
                if (!best || v > best.v + 1e-6) best = { e, v, run };
              }
              if (!best) continue;
              const exposure = leaders.filter((o) => o !== best.e && hypot(o.x - c, o.y - r) <= num(o.s.rangeRadius, 0) + 1e-9).length;
              let home = 0;
              if (ends.length) { home = Infinity; for (const [er, ec] of ends) home = Math.min(home, hypot(r - er, c - ec)); }
              const l = hypot(best.e.x - c, best.e.y - r) || 1;
              // (`run`: the run he would get, tiles — kept for the dev probes that show his landing pick)
              list.push({ r, c, d: [(best.e.y - r) / l, (best.e.x - c) / l], e: best.e, v: best.v, run: best.run, exposure, home });
            }
          }
          list.sort((a, b) => b.v - a.v || a.exposure - b.exposure || a.home - b.home || a.r - b.r || a.c - b.c);
        }
        return list;
      };

      const endBunker = () => {
        sk.chargeAim = null;
        shield(false);
        bunker(false);
        charging(false);
        sk.payCharge = false;   // (a Breakthrough Charge that never started costs nothing)
        // he stays where the thrust left him (free position)
        clearForm();
        battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
        setPhase('fight', { dash: null, target: null });
        // a reward landing's overdrive starts now, as he is back to fighting (sk.odPending, set at its touchdown)
        if (sk.odPending != null) { const o = sk.odPending; sk.odPending = null; overdrive(unit.x, unit.y, o); }
        // back to fighting with an action queued (a charged Pile Driver, a leap): no plain swing first
        if (sk.zanReady || leapDue()) queueHold(true);
      };

      const startStance = () => {
        const c = cfg();
        if (!has(c.dashSpeed) || !(c.dashSpeed > 0)) { endBunker(); return; }
        // the charge is the official stance clip at its own speed, all of it: he boosts only once it is done (the user,
        // 2026-11-24: "His charge up for the boost should play that animation at the correct speed, and he only boost
        // forward when he's actually ready") [src: official enm_art_17.ab enemy_1533_stmkgt.skel Skill_1_Begin_A 5 s]
        const stanceDur = CLIP.stanceBeginLen;
        setPhase('stance', { stanceDur, holding: false });
        shield(false);   // the landing's invincibility ends with the landing clip
        charging(true);
        // (the engine's tile block stays off; contactBlock holds the enemies he catches)
        if (!unit.findBuff('sk:contact')) battle.addBuff(unit, { key: 'sk:contact', persist: true, allowDead: true, flags: { noNewBlock: true } });
        phaseFx('skStance', { dur: stanceDur });
        // dr / dc / boostIn: only the charge before a boost has them (display: the thrusters light ahead of it)
        battle.fx('steamKnight', { id: unit.id, kind: 'stance', x: unit.x, y: unit.y, castDur: stanceDur + CLIP.blowLen + CLIP.blowHit, boostIn: stanceDur, dr: sk.dir[0], dc: sk.dir[1] });
        holdSound(stanceDur);
      };
      // the stance clip's own sound event: OnPlayAudio(zan_hold) at 2.5 s of the 5 s Skill_1_Begin_A [src: official
      // enm_art_17.ab enemy_1533_stmkgt.skel Skill_1_Begin_A events], at the same share of a faster stance
      const holdSound = (stanceDur) => {
        const ph = sk.phase;
        battle.after(stanceDur * (2.5 / CLIP.stanceBeginLen), () => {
          if (unit.alive && sk.phase === ph) battle.fx('steamKnight', { id: unit.id, kind: 'zanHold', x: unit.x, y: unit.y });
        }, { owner: unit });
      };

      // ---- shells: the enemies to shell first — the ones nearest the ally blue box (a route's end), else nearest him
      const SHELL = Object.freeze({ canHitFly: true });
      const shellFoes = () => {
        const ends = homeEnds(battle);
        const foes = battle.enemies.filter((e) => e.alive && !e.hidden && canTargetEnemy(unit, e, SHELL));
        const key = (e) => {
          if (!ends.length) return hypot(e.x - unit.x, e.y - unit.y);
          let d = Infinity;
          for (const [r, c] of ends) d = Math.min(d, hypot(e.x - c, e.y - r));
          return d;
        };
        const ks = new Map(foes.map((e) => [e, key(e)]));
        return foes.sort((a, b) => ks.get(a) - ks.get(b) || a.id - b.id);
      };

      // ---- the artillery opening after a landing: Armor of the Empire's Appear, every shell a burst of 5 (ARTY)
      // The blast falloff of his shells and missiles (G1, the user, 2026-11-29: "let's go with G1"): each one's own target
      // takes the whole hit, everyone else in its blast `splashShare` of it (50 %, the G1 model's share, panel). Cleared:
      // the whole hit for everyone, as before.
      const splash = () => { const c = cfg(); return has(c.splashShare) ? Math.max(0, Math.min(1, c.splashShare)) : 1; };
      const startArty = () => {
        const c = cfg();
        if (!has(c.artyDmg)) { startStance(); return; }   // a cleared panel field: no artillery
        setPhase('arty', { shots: 0 });
        // he fires it facing his main target, the enemy its first shells go to (shellFoes: the one nearest the blue box) —
        // the user, 2026-11-29: "his artillery shots should face the direction of his main target, back then, I asked for it
        // to always face right cause the shell gets detached. I think the correct fix is for the shell to spawn and move
        // properly" (the shell's launch is the view's: Dev 90). With no enemy, the way the field faces (his player's
        // direction, RIGHT on the normal field), as before
        {
          const main = shellFoes()[0];
          if (main && Math.abs(main.x - unit.x) > 1e-6) faceBy(main.x - unit.x);
          else { const ps = battle.getPlayer(unit.ownerId); faceBy((DIRS[ps ? ps.dir : 'RIGHT'] ?? DIRS.RIGHT)[1]); }
        }
        sk.lastRanged = 'arty';
        incoming.clear();   // a new barrage counts its own shells
        shield(false);   // the landing's invincibility ends with the landing clip
        charging(true);  // he holds his ground (blocks) with his weapon busy
        if (!unit.findBuff('sk:contact')) battle.addBuff(unit, { key: 'sk:contact', persist: true, allowDead: true, flags: { noNewBlock: true } });
        phaseFx('skArty', { dur: ARTY.len });
        battle.fx('steamKnight', { id: unit.id, kind: 'arty', x: unit.x, y: unit.y, dur: ARTY.len });
      };
      // a shell's burst is aimed as it is fired, at the enemies there then (each shot picks anew: the user, 2026-11-27,
      // "target current enemy on screen"), and is guided: it hits them wherever they have gone ("act like a guided shell
      // or a missile"); one whose target died meanwhile takes the next enemy there now
      // shells on their way to each enemy: a burst takes the enemies with the fewest first, in threat order (the user,
      // 2026-11-28: "it should try not to flock all its shells into the same target")
      const incoming = new Map();
      const artyShot = (i) => {
        // the shells come down after his last shot, one by one at the shots' own rhythm (the user, 2026-11-28: "he finish
        // the shooting and then the shells come down one by one"): shell i lands (shots − 1) gaps after its shot plus the
        // fall (the panel's, else the official mark's)
        const fall = (has(cfg().artyFall) ? cfg().artyFall : ARTY.mark - ARTY.first) + (ARTY.shots - 1) * ARTY.every;
        // spread (the user, 2026-11-28): the fewest shells coming first; then away from the enemies the shells in the air
        // are aimed at — one inside another shell's blast comes after every one outside them —; then the threat order
        const foes = shellFoes();
        const rank = new Map(foes.map((e, j) => [e, j]));
        const R = has(cfg().artyRadius) ? cfg().artyRadius : 0;
        const coming = foes.filter((e) => (incoming.get(e) || 0) > 0);
        const covered = (e) => (coming.some((c) => c !== e && inBlast(e, c.x, c.y, R)) ? 1 : 0);
        // ... then the furthest from where the shells in the air are aimed (the user, 2026-11-28: "find a way to make them
        // spread their targeting out amongst targets"); then the threat order
        const far = new Map(foes.map((e) => [e, nearest2(e, coming.filter((c) => c !== e))]));
        const marked = foes.slice().sort((a, b) => (incoming.get(a) || 0) - (incoming.get(b) || 0) || covered(a) - covered(b)
          || (far.get(b) === far.get(a) ? 0 : far.get(b) > far.get(a) ? 1 : -1) || rank.get(a) - rank.get(b)).slice(0, ARTY.burst);
        for (const e of marked) incoming.set(e, (incoming.get(e) || 0) + 1);
        // a burst's shells come down one after another over the gap to the next shot (the user, 2026-11-27: "the
        // shells shouldn't come down at the same time ... It's a barrage"): shell k at fall + k · gap
        const gap = ARTY.every / ARTY.burst;
        // (`size` / `sizeDown`: the panel's shell sizes going up and coming down, a look only — the render draws the
        // steam shell at them)
        battle.fx('steamKnight', { id: unit.id, kind: 'artyShot', x: unit.x, y: unit.y, shot: i, targets: marked.map((e) => e.id), fall, gap,
          ...(has(cfg().shellSize) ? { size: cfg().shellSize } : {}), ...(has(cfg().shellDownSize) ? { sizeDown: cfg().shellDownSize } : {}),
          // (`shell`: the panel's shell design, a look only — Dev 85's PICKS `shellLook`)
          ...(has(cfg().shellLook) ? { shell: cfg().shellLook } : {}) });
        const live = (e) => e.alive && !e.hidden;
        const taken = new Set();
        marked.forEach((m, k) => battle.after(fall + k * gap, () => {
          incoming.set(m, Math.max(0, (incoming.get(m) || 0) - 1));
          if (!unit.alive) return;
          // its own enemy wherever it went; one that died meanwhile: the next enemy there now no shell of this burst took
          const e = live(m) ? m : shellFoes().find((f) => !taken.has(f) && !marked.includes(f));
          if (!e) return;
          taken.add(e);
          // the blast: every enemy within the radius of where its enemy is now (the user, 2026-11-28: "Make the artillery
          // shells AOE like airstrikes as well")
          const r = has(cfg().artyRadius) ? cfg().artyRadius : 0, x = e.x, y = e.y;
          const amount = unit.s.atk * cfg().artyDmg;
          // (`blast`: the panel's shell blast look, a look only — Dev 85's PICKS `shellBlast`)
          battle.fx('steamKnight', { id: unit.id, kind: 'artyHit', x, y, target: e.id, r, ...(has(cfg().shellBlast) ? { blast: cfg().shellBlast } : {}) });
          for (const f of battle.enemies) {
            if (!f.alive || f.hidden || !canTargetEnemy(unit, f, SHELL)) continue;
            const a = f === e ? amount : inBlast(f, x, y, r) ? amount * splash() : 0;   // G1: the shell's own target whole
            if (a > 0) battle.dealDamage(unit, f, { amount: a, type: dmgType, isSkill: true, tags: ['steamKnight', 'artillery'] });
          }
        }, { owner: unit }));
      };

      // ---- the airstrike while he is up in a leap: every volley on every enemy at once (the user, 2026-11-27: "make him
      // shoot all enemies at once per shot"), each missile a blast of `airRadius` around its enemy; an enemy in several
      // blasts of one volley is hit once
      const airHits = new Map();   // missiles each enemy drew in this airstrike's earlier waves
      /** A wave's span: its missiles' fall plus the gap they land over, so a wave is down before the next is fired. */
      const airWave = () => (has(cfg().airFall) ? cfg().airFall : 0) + ARTY.every;
      const airShot = (i) => {
        const c = cfg();
        const foes = shellFoes();
        if (!foes.length) return;
        // one missile an enemy, guided like the artillery (the user, 2026-11-28: "why dont they follow their targets as
        // well?"): it comes down on its enemy where it is then (where it fell if it died), the 3x3 around it
        const fall = has(c.airFall) ? c.airFall : 0;
        // spread (the user, 2026-11-28: "can the targeting try to spread the attacks out more?"): in threat order, an enemy
        // already inside an aimed missile's blast gets none of its own — its neighbour's covers it — so the volley's
        // missiles fall apart and every enemy is still in one blast
        const R = has(c.airRadius) ? c.airRadius : 0;
        // a wave (the user, 2026-11-28: "1 wave of missiles per volley"; "spread their targeting out amongst targets"):
        // at most `airPerWave` missiles; each next one on the enemy the earlier waves hit least, then the furthest from this
        // wave's other missiles, then the threat order; one inside an aimed missile's blast gets none of its own
        const cap = has(c.airPerWave) ? Math.max(1, Math.floor(c.airPerWave)) : Infinity;
        const rank = new Map(foes.map((e, j) => [e, j]));
        const aimed = [];
        // loop-cap: adds one foe per step, breaks when none is free
        while (aimed.length < cap) {
          let best = null, bestHits = 0, bestFar = 0;
          for (const e of foes) {
            if (aimed.includes(e) || aimed.some((a) => inBlast(e, a.x, a.y, R))) continue;
            const hits = airHits.get(e) || 0, far = nearest2(e, aimed);
            if (!best || hits < bestHits || (hits === bestHits && (far > bestFar || (far === bestFar && rank.get(e) < rank.get(best))))) {
              best = e; bestHits = hits; bestFar = far;
            }
          }
          if (!best) break;
          aimed.push(best);
        }
        // ... and once every enemy is under a blast, the wave still fires its `airPerWave` (the user, 2026-11-28: "im
        // seeing very few missiles actually strike" — enemies a tile apart stopped a wave of 20 at 6-8): the next
        // missile on the enemy with the fewest of this wave's, then the furthest from them, then the threat order. Each
        // missile does its own damage to every enemy its blast reaches (below)
        if (Number.isFinite(cap) && aimed.length) {
          const n = new Map();
          for (const e of aimed) n.set(e, (n.get(e) || 0) + 1);
          // loop-cap: only under finite airPerWave, one missile per step
          while (aimed.length < cap) {
            let best = null, bestN = 0, bestFar = 0;
            for (const e of foes) {
              const ne = n.get(e) || 0, far = nearest2(e, aimed.filter((a) => a !== e));
              if (!best || ne < bestN || (ne === bestN && (far > bestFar || (far === bestFar && rank.get(e) < rank.get(best))))) {
                best = e; bestN = ne; bestFar = far;
              }
            }
            aimed.push(best);
            n.set(best, bestN + 1);
          }
        }
        for (const e of aimed) airHits.set(e, (airHits.get(e) || 0) + 1);
        // the wave's missiles land in salvos (airOffsets: the user, 2026-11-28, "I would like to be able to customize how
        // his barrage works (salvos, timing, count, etc..)"); with no salvo values one after another on the 0.12 s beat
        const offs = airOffsets(c, aimed.length);
        // (`look`: the panel's missile design, `fx` its flight effect, a look only — render/steamKnightMissiles.js;
        // `offs`: each missile's landing after the fall, in s)
        // `ox, oy`: where he is in the sky as each missile launches, the point it flies from (the user, 2026-11-28: "it feels
        // like he's just hovers in place in the air above the screen, shoots missile from there and then immediately lands
        // on his destination"; then, of one point a wave: "Can we make it so the missiles starts along his flight path, so
        // that it actually feels like he's flying and shooting?"): he flies at a steady pace from where he leapt (he stays
        // on that tile in the sim while up) to where he will come down (the best landing now), from the air phase's start
        // to its end, and each missile leaves him at its launch, its landing less its dive. The end is this wave's
        // estimate, the later waves taken as long as this one: the next waves fire one span apart and he comes down once
        // the last one's span and missiles are done (the 'air' phase below)
        // (the entrance: its landing is fixed, the operator in need's tile, and so is its end, the planned touchdown)
        const spot = sk.plan ? sk.plan.spot : leapLanding(), span = airSpan(c, fall, offs), last = offs.length ? offs[offs.length - 1] : 0;
        const tEnd = sk.plan ? sk.plan.T : sk.t + (airWaves(c) - 1 - i) * span + Math.max(span, fall + last);
        const along = (k) => {
          const land = fall + offs[k], dive = Math.max(AIR_DIVE_MIN, Math.min(land, AIR_DIVE));
          return tEnd > 0 ? Math.min(1, Math.max(0, (sk.t + Math.max(0, land - dive)) / tEnd)) : 1;
        };
        const r2 = (v) => Math.round(v * 100) / 100;
        const ox = offs.map((_, k) => r2(spot ? unit.x + (spot.c - unit.x) * along(k) : unit.x));
        const oy = offs.map((_, k) => r2(spot ? unit.y + (spot.r - unit.y) * along(k) : unit.y));
        battle.fx('steamKnight', { id: unit.id, kind: 'airShot', x: ox[0] ?? unit.x, y: oy[0] ?? unit.y, ox, oy, shot: i, targets: aimed.map((e) => e.id), fall, offs,
          ...(has(c.missileLook) ? { look: c.missileLook } : {}), ...(has(c.missileFx) ? { fx: c.missileFx } : {}) });
        // each missile its own hit (the user, 2026-11-28, "Each missile hits"; and on a cap of one hit a salvo: "you get
        // hit by 2 missiles, and yet you take damage from 1??? that's plain stupid"): every blast hits every enemy it
        // reaches, so two blasts on an enemy are two hits
        aimed.forEach((e, k) => battle.after(fall + offs[k], () => {
          if (!unit.alive) return;
          const hit = new Set();
          const x = e.x, y = e.y, r = has(cfg().airRadius) ? cfg().airRadius : 0;
          const amount = unit.s.atk * cfg().airDmg;
          // (`blast`: the panel's missile blast look, a look only — Dev 85's PICKS `missileBlast`)
          battle.fx('steamKnight', { id: unit.id, kind: 'airHit', x, y, target: e.id, r, ...(has(cfg().missileBlast) ? { blast: cfg().missileBlast } : {}) });
          for (const f of battle.enemies) {
            if (hit.has(f) || !f.alive || f.hidden || !canTargetEnemy(unit, f, SHELL)) continue;
            const a = f === e ? amount : inBlast(f, x, y, r) ? amount * splash() : 0;   // G1: the missile's own target whole
            if (a > 0) {
              hit.add(f);
              battle.dealDamage(unit, f, { amount: a, type: dmgType, isSkill: true, tags: ['steamKnight', 'airstrike'] });
            }
          }
        }, { owner: unit }));
        // the wave's span: the next wave is fired once its last missile is down (at least the old one shot gap), or
        // `airOverlap` s before that (the waves overlap: one continuous rain)
        sk.airEnd = Math.max(sk.airEnd || 0, sk.t + fall + (offs.length ? offs[offs.length - 1] : 0));
        return airSpan(c, fall, offs);
      };

      // ---- the Pile Driver (flow v2 D, the user, 2026-11-28: "how about calling it pile driver?"; the official data's
      // skill key stays Zantetsuken): his standing pile bunker hit, charged by 4 of his attacks (the official spCost).
      // A quick draw (Z1: the stance clip from `pileDrawFrom` s on; cleared = the whole official 5 s stance), then one
      // hit (P1: the official 3 × 1.25 ATK as one, 3.75 ATK) on every enemy he blocks, and on through the rest of its area
      // (Ch'en's Chi Xiao - Unsheath's range, PILE_AREA, aimed up, down, left or right; until 2026-11-29 a 1-tile line
      // `pileReach` tiles behind them, P2) with the L4 falloff: the n-th enemy there takes 1 − n × `pileDrop`, at least
      // `pileMin` (the blocked ones do not count). Only the blocked ones take it whole; every one it hits ignores
      // `pilePierce` of its DEF (P3) and has its DEF cracked by `pileCrack` for `pileCrackDur` s (P4) — first "only for
      // enemies he blocks", then (2026-11-29) all of them, and the Breakthrough Charge's blow too (pierceOf / crack). All
      // panel values.
      // The quick draw is the stance clip's end at its own speed, not the whole clip sped up (the user, 2026-11-28: "instead
      // of accelerating the windup, the initial part of it should be cut to a convenient point"; their pick from its
      // frames: 1.5 s, the arm raised): `pileDrawFrom` s into Skill_1_Begin_A, so the draw lasts 5 − that
      const drawFrom = () => (has(cfg().pileDrawFrom) ? Math.min(cfg().pileDrawFrom, CLIP.stanceBeginLen - 0.1) : 0);
      // The cut at the other end (the user, 2026-11-28: "it feels like he takes a bit too long to launch the attack after the
      // pilebunker was drawn backwards"; then, from the clip viewer's frames: "The thrust clip should start at frame 8,
      // windup ends at frame 131"): the charge clip ends at `pileDrawTo` s (frame 131 = 4.367 s at 30 fps) and the thrust
      // clip starts `pileThrustFrom` s in (frame 8 = 0.267 s), its strike (0.7 s) that much sooner. Cleared: the whole clips.
      const drawTo = (from) => (has(cfg().pileDrawTo) ? Math.max(from + 0.1, Math.min(cfg().pileDrawTo, CLIP.stanceBeginLen)) : CLIP.stanceBeginLen);
      const thrustFrom = () => (has(cfg().pileThrustFrom) ? Math.max(0, Math.min(cfg().pileThrustFrom, CLIP.blowHit - TICK)) : 0);
      const startZan = (target) => {
        sk.zanReady = false;
        sk.attacks = 0;
        // the counter on his dial empties as the charge is spent (the user, 2026-11-29: "his pile driver charge counter is
        // bugged on the preview after he does a breakthrough into pile driver" — it kept its 4 pips through the wind-up and
        // the thrust, up to 175 ticks, until his next swing sent the gauge again)
        gaugeSend();
        zanning(true);
        // The draw shortens with his attack speed above his normal (the user, 2026-11-29: "the extra attack speed should let
        // him do the windup for pile driver faster"; their pick "W1: draw only" — official, it doesn't): × his normal attack
        // speed (100 + the Boost's BOOST_ASPD, always on) over his attack speed now, never slower than the cut draw; the
        // thrust keeps its timing. `drawScale`: the clip's speed for the view (1 = its own)
        const from = drawFrom(), w0 = drawTo(from) - from;
        const speed = Math.max(1, num(unit.s.aspd, 100) / (100 + BOOST_ASPD));
        const w = w0 / speed;
        // His aim (aimOf), set as he commits and turning with him through the wind-up ('zan'): up or down when the target is
        // mostly above or below him, else his body's way. His body keeps its left / right clip, turned toward the target's side (no up / down clip; the
        // user's pick "A", 2026-11-29: "I don't think it's possible to draw him doing the attack up and down cause there's
        // no animations for that" — "I think we go with A"); the stake strikes PILE_AREA turned this way (pileHit)
        const ax = target ? target.x - unit.x : 0, ay = target ? target.y - unit.y : 0;
        faceBy(ax);
        setPhase('zan', { target, zanHit: false, windup: w, pileAim: aimOf(ax, ay) });
        // the clip at its own speed × `drawScale`, started `from` s in (the view's form `lead`); `blend`: how long the
        // view cross-fades from his stance into it (a look only; the user, 2026-11-28: "the interpolation happens too fast")
        phaseFx('skStance', { dur: CLIP.stanceBeginLen, lead: from, ...(speed > 1 ? { drawScale: speed } : {}), ...(has(cfg().pileBlend) ? { blend: cfg().pileBlend } : {}) });
        // `pileStance` (the contract's rename of the Zantetsuken's `stance`; the boost's charge keeps `stance`)
        // (`thrust`: how far into the thrust clip it starts; `castDur`: from now to the strike)
        const th = thrustFrom();
        // (no aim for the view: its effects keep their look either way — Dev 90 and the user, 2026-11-29: hit_01 never turns)
        battle.fx('steamKnight', { id: unit.id, kind: 'pileStance', x: unit.x, y: unit.y, castDur: w + CLIP.blowHit - th, windup: w, from, thrust: th, ...(speed > 1 ? { drawScale: speed } : {}) });
        // the clip's own zan_hold sound at its 2.5 s, if the cuts leave it in (at the sped-up draw's same point)
        if (from <= 2.5 && from + w0 > 2.5) {
          const ph = sk.phase;
          battle.after((2.5 - from) / speed, () => { if (unit.alive && sk.phase === ph) battle.fx('steamKnight', { id: unit.id, kind: 'zanHold', x: unit.x, y: unit.y }); }, { owner: unit });
        }
      };
      /** The Pile Driver's hit: blocked (or, with none, its target) whole, then the rest of its area with the falloff. */
      // The armour break of his two big blows, the Pile Driver's and the Breakthrough Charge's (the user, 2026-11-29: "The def
      // ignore and debuffs should also apply to the breakthrough charge"): the hit ignores `pilePierce` of the enemy's DEF,
      // and every enemy it hits gets the panel's debuff (one set for both)
      const pierceOf = (c) => (has(c.pilePierce) ? Math.max(0, Math.min(1, c.pilePierce)) : 0);
      // The debuff (the user, 2026-11-29: "I think we replace the current debuff that his pile driver and breakthrough charge
      // with fragile then. Can you make the tuning panel let me select the debuffs and amount as well?"): no DEF crack of
      // his own any more but one of the game's statuses (server/sim/buffs.js STATUS), `blowDebuff` its number on the panel,
      // `debuffAmt` its value (Fragile kinds: + that share of damage taken; DEF down ×(1 − it); RES down − it RES) for
      // `debuffDur` s; through the engine's applyStatus, so the same kind does not stack, the strongest applies
      const crack = (c, e) => {
        const key = BLOW_DEBUFFS[has(c.blowDebuff) ? Math.floor(c.blowDebuff) : 1] ?? null;
        if (!key || !e.alive || !has(c.debuffAmt) || !(c.debuffAmt > 0) || !has(c.debuffDur) || !(c.debuffDur > 0)) return;
        battle.applyStatus(e, key, { duration: c.debuffDur, source: unit, value: c.debuffAmt });
      };
      /** The field tiles of PILE_AREA from his tile, turned to `aim` (a dir.js direction). */
      const pileKeys = (aim) => {
        const r = Math.round(unit.y), cc = Math.round(unit.x), keys = [];
        for (const [dr, dc] of PILE_AREA) {
          const [ar, ac] = rotateOffset(dr, dc, aim), rr = r + ar, c2 = cc + ac;
          if (rr >= 0 && rr < ROWS && c2 >= 0 && c2 < COLS) keys.push(rr * COLS + c2);
        }
        return keys;
      };
      const pileHit = (c) => {
        const blocked = (unit.blocking || []).filter((e) => e.alive);
        // The stake strikes PILE_AREA turned to his aim (startZan), as the engine counts it (enemiesInKeys: a huge boss by
        // its hit area). At the strike nothing waits (zanTarget's wait for a leader is for starting one): the one he wound
        // up at if it is still in the area, else the best for the leaders there, else a leader there, else the nearest
        // there (the user, 2026-11-29: "whiffed pile driver" — OpFor: Gun had walked out of reach in the wind-up)
        const aim = sk.pileAim ?? unit.dir, dv = DIRS[aim] ?? unit.fwd;
        const inArea = new Set(battle.enemiesInKeys(pileKeys(aim), unit, PROFILE));
        const area = groundFoes(battle, unit).filter((e) => inArea.has(e));
        const t0 = sk.target;
        const strike = t0 && t0.alive && area.includes(t0) ? t0
          : pileBossHit(area) ?? nearestOf(leadersOf(battle, unit).filter((e) => area.includes(e))) ?? nearestOf(area);
        const first = blocked.length ? blocked : [strike].filter(Boolean);
        // a leader in his reach takes the whole hit with them, blocked or not (no one blocks OpFor: Gun; the plan of
        // 2026-11-29: "the big blow lands on it"); the ones he blocks are hit wherever they stand (in the area or not)
        const lead = leaderInReach();
        if (lead && !first.includes(lead)) first.push(lead);
        const along = (e) => (e.y - unit.y) * dv[0] + (e.x - unit.x) * dv[1];
        const side = (e) => Math.abs((e.y - unit.y) * dv[1] - (e.x - unit.x) * dv[0]);
        const amount = unit.s.atk * ZAN_TIMES * ZAN_SCALE;
        const drop = has(c.pileDrop) ? c.pileDrop : 0, min = has(c.pileMin) ? Math.min(1, c.pileMin) : 0;
        const hits = first.map((e) => ({ e, k: 1, blocked: blocked.includes(e) }));
        // the rest of the area, nearest ahead first, with the L4 falloff: it counts them only, not the enemies he blocks
        // (the user, 2026-11-29: "I dont think blocked enemies should count" — with 4-5 held, everyone behind was at the
        // floor): the 1st 1 − drop, the 2nd 1 − 2 drop…, at least `pileMin`
        const rest = area.filter((e) => !first.includes(e));
        rest.sort((a, b) => along(a) - along(b) || side(a) - side(b) || a.id - b.id);
        rest.forEach((e, i) => hits.push({ e, k: Math.max(min, 1 - drop * (i + 1)), blocked: false }));
        const pushes = [];
        for (const { e, k, blocked: b } of hits) {
          // P1 (the user, 2026-11-29: "it feels like because he's facing left, it should be pushed towards his direction"):
          // the push goes the way the stake drives, his aim, by its own panel force — for the ones in the area; one he
          // blocks or a leader outside it takes the hit only (pushed his way it would go into him)
          if (inArea.has(e)) pushes.push(readyAwayPush(e, c.zanPushForce, dv, dv));
          // the armour break on every enemy the stake hits (the user, 2026-11-29: "his pile driver and debuffs the first
          // enemy hit, instead of all of them" — it was the blocked ones only, P3 / P4 of 2026-11-28)
          if (k > 0) battle.dealDamage(unit, e, { amount: amount * k, type: dmgType, isSkill: true, defIgnorePct: pierceOf(c), tags: ['steamKnight', 'pileDriver'] });
          crack(c, e);
          battle.fx('steamKnight', { id: unit.id, kind: 'zanHit', x: e.x, y: e.y, target: e.id, k: Math.round(k * 1000) / 1000, blocked: b });
        }
        pushLater(pushes);
      };
      const zanTarget = () => {
        const t = sk.target;
        // the one he wound up at, while it is still in his reach: the stake goes where he faces (the user, 2026-11-29:
        // "the pile driver at tick 5154 … seems to completely whiff", the boss behind him)
        if (t && t.alive && (unit.blocking.includes(t) || reachable().includes(t))) return t;
        const held = unit.blocking.find((e) => e.alive);
        if (held) return held;
        const lead = pileBossHit(reachable()) ?? leaderInReach();
        if (lead) return lead;
        // a leader standing on the field that he can walk to: the Pile Driver waits for it, he goes there (stepToward)
        // (the user, 2026-11-29: "he seems to focus too hard on the gunshatterers instead of the main boss" — 148k of
        // his Pile Driver on them, 34k on the boss, in their Hidden Core round); one on the move: what is in reach now
        if (leaderGoal()) return null;
        return nearestOf(reachable());
      };
      const nearestOf = (list) => {
        let best = null, bd = Infinity;
        for (const e of list) { const d = hypot(e.x - unit.x, e.y - unit.y); if (d < bd - 1e-9) { bd = d; best = e; } }
        return best;
      };
      // His reach, one rule for the Pile Driver, his swings at what he cannot block, and where his walk to a leader stops:
      // his range, his tile and the 8 around it, as the engine counts it (enemiesInKeys; a huge boss by its hit area).
      // One rule, as two disagreed once: charged, he held his swings for the Pile Driver while a leader 2.05 tiles off
      // was "in range" — so he did not walk — but out of its 1.5: he stood 6 s doing nothing (the user, 2026-11-29:
      // "tick 4734 he's so confused again")
      const reachable = () => {
        refreshKeys();
        const inR = battle.enemiesInKeys(unit.rangeKeys, unit, PROFILE);
        return groundFoes(battle, unit).filter((e) => inR.includes(e));
      };
      /** Of `list`, the one whose hit costs the leaders most (leaderCost), the nearer on a tie; null when none costs them. */
      const bossHit = (list, raw, pierce = 0) => {
        let best = null, bv = 0, bd = Infinity;
        for (const e of list) {
          const v = leaderCost(battle, e, raw, dmgType, pierce), d = hypot(e.x - unit.x, e.y - unit.y);
          if (v > bv + 1e-6 || (v > 0 && Math.abs(v - bv) <= 1e-6 && d < bd - 1e-9)) { best = e; bv = v; bd = d; }
        }
        return best;
      };
      /** The Pile Driver's whole hit (3 × 1.25 ATK as one, its armour piercing) on the best of `list` for the leaders. */
      const pileBossHit = (list) => bossHit(list, unit.s.atk * ZAN_TIMES * ZAN_SCALE, pierceOf(cfg()));
      /** The nearest leader in his reach, on his half first; else null. */
      const leaderInReach = () => { const near = reachable(); return nearestOf(leadersOf(battle, unit).filter((e) => near.includes(e))); };
      /** Holding nobody: the nearest leader that stands (not on the move) and that he can walk to; else null. */
      const leaderGoal = () => {
        if (unit.blocking.some((e) => e.alive)) return null;
        const e = nearestOf(leadersOf(battle, unit));
        if (!e || e.moving) return null;
        return battle.grid.findPath(Math.round(unit.y), Math.round(unit.x), Math.round(e.y), Math.round(e.x)) ? e : null;
      };

      // ---- the pushes of his big blows (the boost's, the standing Zantetsuken's; the force of each is a PANEL VALUE)
      /** May the body stand at (x, y): the tiles its movement may cross (displacement.js displace). */
      const bodyOk = (e, x, y) => {
        const r = Math.round(y), col = Math.round(x);
        return e.motion === 'FLY' ? battle.grid.inRect(r, col) : battle.grid.groundPassable(r, col);
      };
      /**
       * Before the damage: what a push of `force` will do to `e`, whether it lives or dies of the blow (the user,
       * 2026-11-25: the push also on the target the attack kills). The returned call pushes it: a survivor by the official
       * force rule (displacement.js push, PUSH_TILES: force less its weight; leaders and 失衡免疫 stay), a body killed by
       * the blow the same distance, its slide marked `corpse` for the view (units.js slideTo).
       */
      const readyPush = (e, force, dir) => {
        // (any official force, the negative 微小力 −1 too; a cleared panel field is no push)
        if (typeof force !== 'number' || !Number.isFinite(force) || !battle._displaceable(e)) return () => {};
        const level = battle.forceLevel(e, force);
        return () => {
          if (e.hidden) return;
          if (e.alive) { battle.push(e, force, { from: unit, dir: { x: dir[1], y: dir[0] }, fixed: true }); return; }
          slideBody(e, dir, pushTiles(level), pushUnbalance(level));
        };
      };
      /**
       * The push of his two big blows, the Pile Driver and the Breakthrough Charge's (first, 2026-11-28, "away from the blue
       * box", the box side pulled through him or left in place — replaced by U1 below). Leaders and the push-immune stay, as
       * in readyPush. A push a wall or the field's edge cuts short hurts a survivor: `wallDmg` × ATK physical (panel). A
       * body slides the same way, with no wall hit.
       */
      // U1 (the user, 2026-11-29: "about his pushes, I think the requirement for never pushing towards the blue box makes things
      // too messy and unreable"; their pick "i want U1" — "He should have drawbacks"): one rule for every push of his —
      // straight away from him, as an operator's push (displacement.js push from him), toward the blue box too: a push frees
      // the enemy, it walks on from where it lands (a leak only at the end of its own walk) and an operator with room
      // there blocks it again. `a` is only the way for one right on his tile.
      // P1 (the user, 2026-11-29, "The P1 is okay"): each blow pushes the way it travels — `along` ([dRow, dCol]), when
      // given, is the way for every one of them: the Pile Driver's aim, the Breakthrough blow's run (the landing keeps
      // its push outward from him, readyPush)
      const readyAwayPush = (e, force, a, along = null) => {
        if (typeof force !== 'number' || !Number.isFinite(force) || (e.alive && !battle._displaceable(e))) return () => {};
        const level = battle.forceLevel(e, force);
        return () => {
          if (e.hidden) return;
          const tiles = pushTiles(level), hold = pushUnbalance(level);
          if (!(tiles > 0)) return;
          const vx = e.x - unit.x, vy = e.y - unit.y, d = hypot(vx, vy);
          const dir = along ?? (d > 0.05 ? [vy / d, vx / d] : a), dist = tiles;
          if (!e.alive) { slideBody(e, dir, dist, hold); return; }
          const moved = battle.push(e, force, { from: unit, dir: { x: dir[1], y: dir[0] }, fixed: true });
          const c = cfg();
          // Battle.push integrates PUSH_MOMENTUM at 30 fps (~0.008 tiles under PUSH_TILES at level 2); match
          // chess_char_3_07-forcer.js's 0.05-tile tolerance so open-ground slides never trigger wallHit.
          if (e.alive && moved + 0.05 < dist && has(c.wallDmg) && c.wallDmg > 0) {
            battle.fx('steamKnight', { id: unit.id, kind: 'wallHit', x: e.x, y: e.y, target: e.id });
            battle.dealDamage(unit, e, { amount: unit.s.atk * c.wallDmg, type: 'phys', isSkill: true, tags: ['steamKnight', 'wallHit'] });
          }
        };
      };
      /** A dead body slides `tiles` along `dir` over the tiles it may cross, in the steps of displacement.js displace. */
      const slideBody = (e, dir, tiles, dur) => {
        let left = tiles, moved = 0;
        while (left > 1e-9) { // loop-cap: a push is at most 3.53 tiles (PUSH_TILES), step 0.1
          const s = Math.min(0.1, left);
          const x = e.x + dir[1] * s, y = e.y + dir[0] * s;
          if (!bodyOk(e, x, y)) break;
          e.x = x; e.y = y; left -= s; moved += s;
        }
        if (moved > 0) battle.fx('displace', { x: e.x, y: e.y, id: e.id, dur, keepFacing: true, corpse: true });
      };
      // Two ticks after the blow: the view draws a move up to a tick ahead of that tick's events, and the target was seen
      // flying before its hit burst (a look, no rule).
      const pushLater = (pushes) => { battle.after(2 * TICK, () => { for (const p of pushes) p(); }, { owner: unit }); };

      // ---- the drag (the user, 2026-11-25: the boost drags enemies along, up to his block count; they take the
      // blow with the target, and they and their bodies are pushed with it). An enemy is caught where he would block it:
      // within the official ground block radius of him [src: server/sim/constants.js BLOCK_RADIUS_SQ.ground]
      const DRAG = 'sk:dragged';
      const dragging = () => cfg().drag !== false;
      // elites too (the user, 2026-11-25); not what no push moves: leaders of the boss pool, 失衡免疫, 静态刚体
      // [src: server/sim/battle/displacement.js _displaceable]
      const canDrag = (e) => dragging() && battle._displaceable(e);
      const dragRoom = (d, e) => d.dragged.reduce((n, x) => n + (x.blockWeight ?? 1), 0) + (e.blockWeight ?? 1) <= Math.floor(num(unit.s.blockCnt, 0));
      /** It neither walks, attacks nor is blocked while it is carried: the official 失衡 state, held two ticks ahead. */
      const hold = (e) => {
        if (!e.alive) return;
        battle._unblock(e);
        battle.addBuff(e, { key: DRAG, duration: 2 * TICK, flags: { unblockable: true } });
        battle._unbalance(e, 2 * TICK);
        e.moving = false;
      };
      const grab = (d, e) => {
        d.dragged.push(e);
        d.shoved.add(e);
        hold(e);
        battle.fx('steamKnight', { id: unit.id, kind: 'drag', x: e.x, y: e.y, target: e.id });
      };
      /** The carried move with him (a body that died on the way too); one that a wall stops is left behind. */
      const carry = (d, mv) => {
        for (let i = d.dragged.length - 1; i >= 0; i--) {
          const e = d.dragged[i];
          let x = e.x + d.dir[1] * mv, y = e.y + d.dir[0] * mv;
          // half off the lane at a raised tile's edge: pulled in to the lane's own tile (he passes it himself)
          if (!bodyOk(e, x, y)) {
            if (d.dir[0] === 0) y = Math.max(unit.y - 0.45, Math.min(unit.y + 0.45, y));
            else x = Math.max(unit.x - 0.45, Math.min(unit.x + 0.45, x));
          }
          if (e.hidden || !bodyOk(e, x, y)) { d.dragged.splice(i, 1); continue; }
          e.x = x; e.y = y;
          if (e.route) e.route.pts = null;
          hold(e);
        }
      };

      const startDash = (target) => {
        const dir = sk.dir;
        // the Breakthrough Charge after a leap pays its steam now (the entrance's, before any pressure, is free)
        if (sk.payCharge) { sk.payCharge = false; gaugeSpend(cost('chargeCost')); }
        // the charge ends with the boost: its buff gives way to the bunker's (no blocking from a body that is not on the
        // tile any more), and the enemies he held are let go
        charging(false);
        bunker(true);
        const held = unit.blocking.slice();
        battle.releaseBlocked(unit);
        // (`route`: the walking path's waypoints of a charge around corners, chargePick; null for a straight one)
        // (`lastSeen`: where its target was last targetable, `hunting`: heading there while it is hidden — B)
        const dash = { dir, target, travelled: 0, shoved: new Set(), dragged: [], clipAt: sk.clock, lead: 0, form: 'skBlow', route: sk.route ?? null,
          lastSeen: [target.y, target.x], hunting: false };
        sk.route = null;
        sk.chargeAim = null;
        // the enemies he was holding come along
        for (const e of held) if (e !== target && e.alive && canDrag(e) && dragRoom(dash, e)) grab(dash, e);
        // He boosts at once and the thrust clip runs with it, started this far into its wind-up so that its strike frame
        // (0.7 s) is the moment he reaches the target (the user, 2026-11-24: the pile was fully out while he still stood
        // at the start — never again: the boost and the wind-up share the run, and the extension is the hit). The clip's
        // OnAttack frame at the hit holds for any run: the lead is the strike frame less the run.
        // (around corners: the run is the path's length — sk.runLen, pathTo)
        const run = dash.route ? Math.max(0, num(sk.runLen, 0) - strikeAt()) / c0().dashSpeed : runTo(dir, target);
        dash.lead = Math.max(0, CLIP.blowHit - run);
        phaseFx('skBlow', { dur: CLIP.blowLen, lead: dash.lead });
        // (`path`: a charge around corners — each turn is a `dashTurn` with the new dr / dc)
        battle.fx('steamKnight', { id: unit.id, kind: 'dashStart', x: unit.x, y: unit.y, dr: dir[0], dc: dir[1], target: target.id, ...(dash.route ? { path: true } : {}) });
        setPhase('dash', { dash });
      };
      const c0 = () => cfg();
      /** Seconds of boost until the target is in the pile's reach (1 tile). */
      const runTo = (dir, t) => Math.max(0, (t.y - unit.y) * dir[0] + (t.x - unit.x) * dir[1] - strikeAt()) / c0().dashSpeed;
      const lostTarget = (d) => {
        const t = d.target;
        if (!t || !t.alive || t.hidden || !canTargetEnemy(unit, t, PROFILE)) return true;
        const al = (t.y - unit.y) * d.dir[0] + (t.x - unit.x) * d.dir[1];
        const off = (t.y - unit.y) * d.dir[1] - (t.x - unit.x) * d.dir[0];
        return al < -0.5 || Math.abs(off) > 1.0;
      };
      /** The boost's target is now `t`: the thrust aimed again at it. */
      const aimAt = (d, t) => {
        d.dragged = d.dragged.filter((e) => e !== t);
        d.target = t;
        sk.target = t;
        // the thrust is aimed again, so that its strike frame stays the hit; two names of one form, since a form already
        // on is not started again (units.js setForm)
        const lead = Math.max(0, CLIP.blowHit - runTo(d.dir, t));
        if (Math.abs(lead - (sk.clock - d.clipAt + d.lead)) > 0.05) {
          d.form = d.form === 'skBlow' ? 'skBlowAgain' : 'skBlow';
          d.lead = lead; d.clipAt = sk.clock;
          phaseFx(d.form, { dur: CLIP.blowLen, lead });
        }
        battle.fx('steamKnight', { id: unit.id, kind: 'retarget', x: t.x, y: t.y, target: t.id });
      };
      /** The boost turns toward (x, y): its direction (and his lanes' `sk.dir`); a real turn is a `dashTurn` for the view. */
      const turnTo = (d, x, y) => {
        const l = hypot(x - unit.x, y - unit.y);
        if (!(l > 1e-6)) return;
        const dir = [(y - unit.y) / l, (x - unit.x) / l];
        if (Math.abs(dir[0] - d.dir[0]) < 1e-6 && Math.abs(dir[1] - d.dir[1]) < 1e-6) return;
        d.dir = dir; sk.dir = dir;
        battle.fx('steamKnight', { id: unit.id, kind: 'dashTurn', x: unit.x, y: unit.y, dr: dir[0], dc: dir[1] });
      };
      // B (the user, 2026-11-29: "it feels wasteful if he ended up dumping the big charge onto a weak mob … let's go with
      // your B proposal … he should reacquire the moment the target becomes targetable again"; in their boss survey a
      // blinking Lucian left his line and the charge took the partner's Lucian, the next in its lane): his own target first,
      // wherever it went; hidden or untargetable for a moment, on toward where it was, and back at it the tick it shows;
      // only gone for good (dead, or no way to it) the best one left (bestTarget)
      /** Aim the boost at `e` from here: straight at it over walkable ground, else along its route (pathTo). */
      const steerAt = (d, e) => {
        if (clearLine(battle, unit.x, unit.y, e.x, e.y)) { d.route = null; turnTo(d, e.x, e.y); return true; }
        const r = pathTo(e);
        if (!r) return false;
        d.route = r.pts; turnTo(d, r.pts[0][1], r.pts[0][0]);
        return true;
      };
      /** The best target left (urgent threats, then leaders, then the strongest — freePick, his half first): aimed at. */
      const bestTarget = (d) => {
        const p = freePick(mineFirst(battle, unit, groundFoes(battle, unit).filter((e) => e !== d.target)));
        if (!p) return false;
        aimAt(d, p.e);
        d.lastSeen = [p.e.y, p.e.x];
        if (p.route) { d.route = p.route; turnTo(d, p.route[0][1], p.route[0][0]); } else { d.route = null; turnTo(d, p.e.x, p.e.y); }
        return true;
      };

      // The blow clip (Skill_1_Attack_A) starts on the flight path, so that its strike frame (0.7 s) is the moment he
      // reaches the target: the pile is already forward on impact (the user, 2026-11-24). `d.clipAt` = when it started.
      const impact = () => {
        const c = cfg();
        const d = sk.dash, tiles = d.travelled, t = d.target;
        setPhase('blow');
        sk.t = sk.clock - d.clipAt;   // the clip has been running since it started on the flight path
        // 0 tiles = the official 3 hits at 1.25 ATK; the distance boosted adds on top (panel: ATK scale per tile)
        const scale = ZAN_TIMES * ZAN_SCALE + (has(c.dmgPerTile) ? c.dmgPerTile * tiles : 0);
        battle.fx('steamKnight', { id: unit.id, kind: 'impact', x: t.x, y: t.y, tiles, dr: d.dir[0], dc: d.dir[1], target: t.id });
        // the target and everyone he dragged take the whole blow, and are pushed on the way he ran (P1, readyAwayPush),
        // dead or alive (a body that died on the way: its weight as it was, pushed with the others)
        const pushes = [], run = [d.dir[0], d.dir[1]];
        for (const e of [t, ...d.dragged]) {
          pushes.push(readyAwayPush(e, c.pushForce, run, run));
          if (!e.alive) continue;
          if (e !== t) battle.fx('steamKnight', { id: unit.id, kind: 'dragHit', x: e.x, y: e.y, target: e.id });
          // (the armour break, as the Pile Driver's: pierceOf / crack)
          battle.dealDamage(unit, e, { amount: unit.s.atk * scale, type: dmgType, isSkill: true, defIgnorePct: pierceOf(c), tags: ['steamKnight', 'bunker'] });
          crack(c, e);
        }
        pushLater(pushes);
        // the thrust holds its ground: he blocks by contact again (an enemy walked through him during it, and he crept
        // after it when it was over — the user, 2026-11-24)
        bunker(false);
        charging(true);
        battle.fx('steamKnight', { id: unit.id, kind: 'impactHit', x: t.x, y: t.y, tiles, scale, target: t.id });
      };

      // ---- the leap: take-off (FlyToMoon), then the landing at the rear tile with the longest clear lane to an elite / boss
      const bestLanding = () => {
        const foes = mineFirst(battle, unit, groundFoes(battle, unit));   // his half's enemies first (2026-11-29 plan)
        const big = foes.filter(isBig);
        const pool = big.length ? big : foes;
        if (!pool.length) return null;
        // and his half's tiles while it has enemies (a pair field: never into his partner's half for them)
        const ownTiles = pool.some((e) => onMine(battle, unit, e.x, e.y));
        // He lands in front of the ally blue box, the ground routes' end (the user, 2026-11-24: with no ground operator
        // left the longest lane put him in front of the enemy red box): of the tiles with a clear lane to the target,
        // those nearest a route's end; then the longest lane. A field with no ground route end: the longest lane alone.
        const ends = homeEnds(battle);
        let best = null;
        const R = battle.rect;
        for (let r = R.r0; r <= R.r1; r++) {
          for (let c = R.c0; c <= R.c1; c++) {
            if (!landable(battle, r, c)) continue;
            if (ownTiles && !onMine(battle, unit, c, r)) continue;
            if (ends.some(([er, ec]) => er === r && ec === c)) continue;   // in front of the box, not on it
            // a tile an operator stands on is as good (his position is free, as at the first drop onto Vina; the user,
            // 2026-11-25: "why not land where horn is for more boost distance?")
            let home = 0;
            if (ends.length) { home = Infinity; for (const [er, ec] of ends) home = Math.min(home, hypot(r - er, c - ec)); }
            for (const d of CARDINAL) {
              const { hits } = lane(battle, r, c, d, pool);
              if (!hits.length) continue;
              const len = hits[0].along;
              if (!best || home < best.home - 1e-9 || (home <= best.home + 1e-9 && len > best.len + 1e-9)) best = { r, c, d, len, home };
            }
          }
        }
        return best;
      };

      /** Where this leap comes down: the spot the gauge's rule picked at take-off, else the old lane rule (read now). */
      // (the fallback leap's is read again at the landing too, the leader having moved: reachLanding)
      // (the run-up landings, R1 — the 100 % leap's and the fallback leap's —: the best one now, and his charge aims at its
      // target: sk.chargeAim, chargePick)
      const leapLanding = () => {
        if (sk.leap?.run || sk.leap?.kind === 'reach') {
          const s = runLandings()[0] ?? (sk.leap.kind === 'reach' ? reachLanding() : null) ?? sk.leap.spot;
          if (s?.e) sk.chargeAim = s.e;
          return s;
        }
        return sk.leap?.spot ?? bestLanding();
      };
      const startLeap = (want) => {
        sk.leap = want;
        sk.chargeAim = want.spot?.e ?? null;   // (a threat leap's threat, R2; the run-up landings set theirs: leapLanding)
        if (!leapLanding()) { sk.leap = null; sk.chargeAim = null; return false; }
        // a reward leap (≥ GAUGE_REWARD) remembers the steam above 90 %: it comes back at the touchdown
        sk.rewardLeap = want.reward ? { overflow: Math.max(0, Math.round((sk.gauge - GAUGE_REWARD) * 1000) / 1000) } : null;
        if (sk.rewardLeap) {
          // the reward leap spends the whole tank: the gauge to 0, no leap or Charge cost, his pressure held until the
          // overdrive is over (releaseReward). No `vent` now: the view ends his Boost look on one
          sk.gauge = 0;
          sk.rewardHold = true;
          sk.payCharge = false;
          gaugeSend(true);
        } else if (want.free) {
          // the fallback leap after a held charge timed out: free, its Charge too (the user, 2026-11-29: "it should be free")
          sk.payCharge = false;
        } else {
          // the take-off's steam (`leapCost`); the Breakthrough Charge after the landing pays its own (`chargeCost`, startDash)
          gaugeSpend(cost('leapCost'));
          sk.payCharge = true;
        }
        shield(true);
        battle.releaseBlocked(unit);
        sk.walk = null;
        // one ranged attack per leap, alternating (flow v2 C, the user, 2026-11-28: "good"): the one he did not use last —
        // after the entrance's airstrike the artillery, then the airstrike, … An airstrike leap with no airstrike damage
        // set falls back to the artillery
        const ranged = sk.lastRanged === 'air' || !has(cfg().airDmg) ? 'arty' : 'air';
        phaseFx('skLeapUp', { dur: CLIP.leapUpLen });
        // (`ranged`: which one this leap brings, 'air' while he is up or 'arty' after he lands; `why`: 'reward' at 90 %,
        // 'need' for a Victorian in danger, 'threat' for the most urgent threat to the blue box, 'full' on his own)
        battle.fx('steamKnight', { id: unit.id, kind: 'leapUp', x: unit.x, y: unit.y, ranged, why: want.kind, reward: !!want.reward });
        setPhase('leapUp');
        battle.after(CLIP.leapUpLen, () => {
          if (!unit.alive || sk.phase !== 'leapUp') return;
          // the airstrike leap: he stays up for its shots ('air'), then lands straight into the boost
          if (ranged === 'air') { sk.lastRanged = 'air'; setPhase('air', { shots: 0, airNext: 0, airEnd: 0 }); airHits.clear(); return; }
          // the artillery leap: no airstrike, the artillery after the landing
          const spot = leapLanding();   // (the lane rule is read again at the landing: the field has moved on)
          if (!spot) { endBunker(); return; }
          sk.beginLanding(spot.c, spot.r, spot.d, true, 'arty');
        }, { owner: unit });
        return true;
      };

      // ---- the entrance (flow v2 A, the user, 2026-11-28: "entrance is as recommended"): he is called in by need (callSteamKnight
      // below), the entrance airstrike plays while he is still above the screen — nothing of his shows: he is hidden and
      // untouchable — then he drops onto the tile of the operator in need. Its waves fire on a plan fixed at the call (each
      // wave as long as a full one of `airPerWave` missiles), so the moment his feet touch the ground is known up front:
      // the `entrance` fx carries it as `touchdownIn` (battle s) for the music's beat drop (A2.3)
      sk.beginEntrance = (land, from) => {
        const c = cfg();
        sk.walk = null;
        unit.hidden = true;
        shield(true);
        unit.x = from.c; unit.y = from.r;
        let T = 0, span = 0;
        if (has(c.airDmg)) {
          const fall = has(c.airFall) ? c.airFall : 0;
          const n = has(c.airPerWave) ? Math.max(1, Math.floor(c.airPerWave)) : Math.max(1, groundFoes(battle, unit).length);
          const offs = airOffsets(c, n);
          span = airSpan(c, fall, offs);
          T = (airWaves(c) - 1) * span + Math.max(span, fall + offs[offs.length - 1]);
          setPhase('air', { shots: 0, airNext: 0, airEnd: 0, dir: land.d });
          sk.lastRanged = 'air';
          airHits.clear();
        } else {
          setPhase('air', { shots: airWaves(c), airNext: 0, airEnd: 0, dir: land.d });   // no airstrike: straight down
        }
        sk.plan = { spot: land, span, T };
        // `touchdownIn` on the tick grid: his drop starts on the first of his ticks (the next battle tick) whose air time
        // reaches T — at least one tick, so with no airstrike one tick after this call (Dev 89 measured the gap)
        const landIn = Math.max(1, Math.ceil(T / TICK - 1e-6)) * TICK;
        battle.fx('steamKnight', { id: unit.id, kind: 'entrance', x: land.c, y: land.r, touchdownIn: Math.round((landIn + CLIP.landTouch) * 1e6) / 1e6, ...(sk.call ? { called: sk.call } : {}) });
      };

      // ---- walking (a ground ally: tile hops; relocate keeps the tile occupancy true)
      // ---- a free position, like an enemy (the user, 2026-11-24: "fight without having to snap to a specific tile"): his
      // x / y never snap, and he blocks by contact from where he stands, not from a tile — an enemy within the official
      // ground block radius of his position [src: server/sim/constants.js BLOCK_RADIUS_SQ.ground, PRTS 游戏数据基础 §阻挡半径]
      // while he has room for its block weight (the engine's tile block is off for him: `noBlock`, the tile he spawned on
      // stays his). His range is his tile and the 8 around it, from where he stands now (the user, 2026-11-29: "I think his
      // reach should be 9 tiles around him" — it was his tile and the 4 beside it, plus 1.5 tiles for the Pile Driver)
      const RANGE = [[0, 0], [0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      let keysAt = -1;
      const refreshKeys = () => {
        const r = Math.round(unit.y), c = Math.round(unit.x);
        if (keysAt === r * COLS + c) return;
        keysAt = r * COLS + c;
        const keys = [];
        for (const [dr, dc] of RANGE) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) keys.push(rr * COLS + cc); }
        unit.rangeKeys = keys; unit.rangeKeySet = new Set(keys); unit.baseRangeKeys = keys;
      };
      /** An enemy he may block now: on the ground, seen, not blocked by anyone, no flag that keeps it out of a block. */
      const blockable = (e) => {
        if (!e.alive || e.hidden || e.isFlying || e.blockedBy) return false;
        const f = e.s.flags;
        return !(f.unblockable || f.levitate || f.fear || f.sleep);
      };
      const contactBlock = () => {
        // (a blocked enemy stands still; a push or pull unblocks it itself: displacement.js _unblock)
        for (const e of unit.blocking.slice()) if (e.blockedBy === unit && !e.alive) battle._unblock(e);
        const cap = Math.max(0, Math.floor(num(unit.s.blockCnt, 1)));
        let used = 0;
        for (const e of unit.blocking) used += e.blockWeight ?? 1;
        for (const e of battle.enemies) {
          if (used >= cap) break;
          if (!blockable(e)) continue;
          const w = e.blockWeight ?? 1;
          if (used + w > cap) continue;
          if (!touches(e, sk.dir)) continue;
          e.blockedBy = unit;
          unit.blocking.push(e);
          e.moving = false;
          used += w;
          if (battle._hooks?.blocked) battle.emit('blocked', { blocker: unit, enemy: e });
        }
      };
      const walkSpeed = () => Math.max(0.05, unit.s.moveSpeed * MOVE_SCALE);
      /** The field keys of the tile (r, c) and the 8 around it: his range if he stood there. */
      const keysAround = (r, c) => {
        const k = [];
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) k.push(rr * COLS + cc); }
        return k;
      };
      /**
       * Interception (the user, 2026-11-29: "he doesn't move to block enemies anymore"; the rule from their answers that
       * day): holding nobody, he steps onto the path of an enemy walking to a blue box, ahead of it, to block it there —
       * - only one he can block, with room for its weight (`fits`), whose route ends at a blue box (homeEnds) — so never
       *   the boss or its unblockable parts (OpFor: Gun, the Gunshatters);
       * - only where he gets first ("he should only incept enemies that he can realistically reach … I dont want him to
       *   walk chasing a dog enemy that will outrun him"): his walk there (after the swing he is in, `wait`) against its
       *   walk along its path; a fast one he cannot beat is left to his threat leap;
       * - one that would reach the box otherwise (threatView: no blocker on its way, him where he stands included) anywhere
       *   on its path he wins; one that someone else would block anyway only where its path passes his 9 tiles ("if it's
       *   just one tile away to intercept") and, with a leader in his reach now, from where the leader stays in his reach
       *   ("he can still hit the boss … I dont see a reason why he should ignore it").
       * Returns the first such tile of the most urgent one ({ e, r, c, t, d }), or null.
       */
      const intercept = (fits, wait) => {
        if (unit.blocking.some((e) => e.alive)) return null;
        const v = threatView();
        if (!v.walkers.length) return null;
        const ends = homeEnds(battle), leaks = new Set(v.stay.leaked.map((w) => w.e));
        const r0 = Math.round(unit.y), c0 = Math.round(unit.x), sp = walkSpeed();
        // never one already past him (the user, 2026-11-28 — "Never one already past him: that was the drag"; stepToward's
        // walk to meet one): only one still farther from the blue box than he is; one past him is his threat leap's
        const toBox = (x, y) => ends.reduce((m, [r, c]) => Math.min(m, hypot(x - c, y - r)), Infinity), mine = toBox(unit.x, unit.y);
        const near = reachable();
        const leads = leadersOf(battle, unit).filter((e) => near.includes(e));
        let best = null;
        for (const w of v.walkers) {
          if (!fits(w.e) || !(toBox(w.e.x, w.e.y) > mine + 0.25)) continue;
          const end = w.path[w.path.length - 1];
          if (!end || !ends.some(([r, c]) => r === end[0] && c === end[1])) continue;
          const leak = leaks.has(w.e);
          for (let i = 1; i < w.path.length; i++) {   // loop-cap: the walker's path length
            const [r, c] = w.path[i], t = i / w.speed;
            if (best && t >= best.t - 1e-9) break;
            if (!leak && (Math.abs(r - r0) > 1 || Math.abs(c - c0) > 1)) continue;
            const d = hypot(c - unit.x, r - unit.y);
            if (wait + d / sp > t + 1e-9 || !clearLine(battle, unit.x, unit.y, c, r)) continue;
            if (!leak && leads.length) { const there = battle.enemiesInKeys(keysAround(r, c), unit, PROFILE); if (!leads.some((l) => there.includes(l))) continue; }
            best = { e: w.e, r, c, t, d };
            break;
          }
        }
        return best;
      };
      /** One step toward the nearest enemy, along the ground path, unless one is within reach (he fights where he stands). */
      // An enemy that walks past him unblocked (none blocks it, he has room) is met: he steps into contact and blocks it,
      // instead of hitting it from 1.5 tiles while it walks on and then following it (the user, 2026-11-24: "he seems to
      // get dragged along by an enemy behind him. He should be blocking that enemy, stand there and fight it").
      // Never while a swing plays (he slid with his attack clip on), and only to an enemy that stands: creeping after one
      // that walks past was the slide the user saw at tick 1316 (2026-11-24). One that walks into contact is blocked there.
      const stepToward = (dt) => {
        // (mid-swing he does not move; but a free enemy to block still holds his next swing — below)
        const midSwing = unit.cast || battle.time - unit.lastCastAt < CLIP.attackLen - 1e-9;
        const used = unit.blocking.reduce((n, e) => n + (e.blockWeight ?? 1), 0), cap = Math.floor(num(unit.s.blockCnt, 1));
        // (room for that one's own weight: one too heavy for what is left would hold his swings with no block to come)
        const fits = (e) => used + (e.blockWeight ?? 1) <= cap;
        // He walks only to an enemy that stands (blocked, waiting): one walking on toward the blue box outpaces him, and
        // following it was the drag the user saw.
        // With no enemy standing and none blocked, he goes to meet the nearest one still on its way to the blue box (farther
        // from it than he is): it walks into contact and he blocks it (the user, 2026-11-28: "standing still waiting for
        // the last fan enemy to come close"). Never one already past him: that was the drag.
        const ends = homeEnds(battle);
        const toBox = (x, y) => ends.reduce((m, [r, cc]) => Math.min(m, hypot(x - cc, y - r)), Infinity);
        const mine = ends.length ? toBox(unit.x, unit.y) : Infinity;
        let tgt = null, bd = Infinity, near = Infinity, nearWalking = Infinity, free = null, fd = Infinity, come = null, cd = Infinity;
        for (const e of groundFoes(battle, unit)) {
          const d = hypot(e.x - unit.x, e.y - unit.y);
          if (d < near) near = d;
          if (e.moving && d < nearWalking) nearWalking = d;
          if (!e.moving && d < bd - 1e-9) { bd = d; tgt = e; }
          if (fits(e) && !e.moving && blockable(e) && d < fd - 1e-9) { fd = d; free = e; }
          if (e.moving && Number.isFinite(mine) && toBox(e.x, e.y) > mine + 0.25 && d < cd - 1e-9) { cd = d; come = e; }
        }
        if (!tgt && !unit.blocking.some((e) => e.alive)) tgt = come;
        if (free && fd <= 1.5) {
          // He blocks before he swings: with room and a free enemy standing within 1.5 tiles he finishes the swing he is in,
          // then walks into contact with no new swing (closing's disarm, true from here) — the 9-tile reach had made one on a
          // diagonal "in range", so he swung at it back to back from where he stood and never stepped in (the user,
          // 2026-11-29: "he doesn't move to block enemies anymore"; their link: 0 of 5 blocked, enemies 0.8-1.4 tiles off)
          if (midSwing) return true;
          // straight at it, to inside the official block radius (0.707 tiles [src: server/sim/constants.js
          // BLOCK_RADIUS_SQ.ground]); contactBlock takes it on the next tick
          const s = Math.min(walkSpeed() * dt, Math.max(0, fd - 0.5));
          if (s > 1e-6) { unit.moving = true; faceBy(free.x - unit.x); unit.x += ((free.x - unit.x) / fd) * s; unit.y += ((free.y - unit.y) / fd) * s; }
          return true;   // closing in: no swing starts until he is there
        }
        // Interception (intercept): he steps onto a walker's path ahead of it and blocks it there. Mid-swing he only holds
        // his next swing (closing); on the tile, he waits for it there with his swings on
        const ic = intercept(fits, midSwing ? Math.max(0, unit.lastCastAt + CLIP.attackLen - battle.time) : 0);
        if (ic) {
          if (ic.d < 0.05) return;   // there: he waits for it, swinging at what is in reach
          if (midSwing) return true;
          const s = Math.min(walkSpeed() * dt, ic.d);
          unit.moving = true;
          faceBy(ic.c - unit.x);
          unit.x += ((ic.c - unit.x) / ic.d) * s; unit.y += ((ic.r - unit.y) / ic.d) * s;
          return true;
        }
        if (midSwing) return;
        // no step while an enemy is in his range (his tile and the 8 around it, refreshKeys) — he can hit it from here. Not
        // a distance: he stood idle beside the round's last enemy off his range to the end (the user, 2026-11-29: "look at
        // [tick] 4808 … why isnt he walking up to fight that last enemy")
        // (one walking within 1.5 tiles still holds him: it comes into contact or walks on past him, and creeping after it was
        // the drag of 2026-11-24)
        refreshKeys();
        const inRange = battle.enemiesInKeys(unit.rangeKeys, unit, PROFILE).filter((e) => e.alive);
        // A leader (the plan of 2026-11-29): holding nobody, he goes to the nearest one, on his half first, walking or not
        // — no one blocks OpFor: Gun, so it never walks into his block —, until it is in his range, whatever else is
        // there; the walkers near him do not hold him for it (they come into his block or walk on)
        let lead = null;
        if (!unit.blocking.some((e) => e.alive)) {
          let ld = Infinity;
          for (const e of leadersOf(battle, unit)) { const d = hypot(e.x - unit.x, e.y - unit.y); if (d < ld - 1e-9) { ld = d; lead = e; } }
        }
        // (stops where it is in his reach, his 9 tiles — reachable —, the Pile Driver charged or not: he starts one only
        // there, so a charged one walks him on to it (the user, 2026-11-29: "he could've just walked closer to make sure
        // he will hit before committing" — OpFor: Gun 1.9 tiles off at tick 9691, the stake missed it))
        if (lead) { if (inRange.includes(lead)) return; tgt = lead; }
        else if (!tgt || nearWalking <= 1.5 || inRange.length) return;
        const path = battle.grid.findPath(Math.round(unit.y), Math.round(unit.x), Math.round(tgt.y), Math.round(tgt.x));
        const next = path && path.length >= 2 ? path[1] : null;
        if (!next) return;
        const dx = next[1] - unit.x, dy = next[0] - unit.y, d = hypot(dx, dy);
        if (!(d > 1e-6)) return;
        const s = Math.min(d, walkSpeed() * dt);
        unit.moving = true;
        faceBy(dx);
        unit.x += (dx / d) * s; unit.y += (dy / d) * s;
      };

      // ---- his revive and second form (the user, 2026-11-29: "I don't think he should actually dies, after the long wait
      // animation, let's try having his phase 2 mode active with permanent overdrive and the 30% damage resistance from
      // phase 2"; their answers: pressurized and overdrive both, DEF / RES penalties left out, full HP, 15 s invincible
      // after, the second defeat is his death). His first defeat is stopped (the engine's 'fatal' hook, as an undying
      // does): REBORN_DUR s of the revive — he cannot be hit or targeted, blocks nobody, does nothing — then his second
      // form at full HP: pressurized for good, the overdrive's attack speed for good, the second form's own 30 %
      // resistance (SECOND_FORM_RESIST, on top of the pressure's), REBORN_INV s of invincibility. Events: `reborn`
      // { dur } at the defeat, `form2` { inv } at the stand-up (the view: Dev 90).
      const REBORN = 'sk:reborn', REBORN_SAFE = 'sk:rebornInv';
      battle.on('fatal', (c) => {
        if (c.unit !== unit || c.prevented || sk.form2 || sk.phase === 'reborn') return;
        c.prevented = true;
        unit.hp = Math.min(1, unit.s.maxHp);
        // whatever he was doing ends (the view's held loops with it: bunkerEnd)
        zanning(false); shield(false); bunker(false); charging(false); queueHold(false); closing(false);
        battle.releaseBlocked(unit);
        sk.zanReady = false; sk.attacks = 0; sk.fallbackLeap = false; sk.leap = null; sk.walk = null;
        battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
        clearForm();
        battle.addBuff(unit, { key: REBORN, duration: REBORN_DUR, persist: true, allowDead: true,
          flags: { invulnerable: true, untargetable: true, noBlock: true, disarm: true, noMove: true } });
        setPhase('reborn', { dash: null, target: null });
        battle.fx('steamKnight', { id: unit.id, kind: 'reborn', x: unit.x, y: unit.y, dur: REBORN_DUR });
      }, { owner: unit });
      const standUp = () => {
        sk.form2 = true;
        battle.removeBuff(unit, REBORN);
        unit.hp = unit.s.maxHp;
        pressurize();
        sk.boostUntil = -Infinity;
        sk.rewardHold = false;
        sk.od = null;
        const c = cfg();
        battle.removeBuff(unit, OVERDRIVE);
        battle.addBuff(unit, { key: OVERDRIVE, persist: true, allowDead: true, mods: { aspd: has(c.odAspd) ? c.odAspd : 0 } });
        if (!unit.findBuff('sk:resist')) battle.addBuff(unit, { key: 'sk:resist', persist: true, allowDead: true, mods: { dmgTakenMul: 1 - SECOND_FORM_RESIST } });
        battle.addBuff(unit, { key: REBORN_SAFE, duration: REBORN_INV, allowDead: true, flags: { invulnerable: true } });
        battle.fx('steamKnight', { id: unit.id, kind: 'form2', x: unit.x, y: unit.y, inv: REBORN_INV });
        gaugeSend(true);
        setPhase('fight', { target: null });
      };

      // his death mid-bunker: the view's held loops (the Zantetsuken's, the marker on his target) end with him (the code
      // review, 2026-11-24: they ran on until the target died). Display only.
      battle.on('death', (c) => {
        if (c.unit !== unit) return;
        battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
      });

      // ---- the state machine
      battle.on('tick', ({ dt }) => {
        if (!unit.alive || !unit.deployed) return;
        const c = cfg();
        sk.clock += dt; sk.t += dt;
        overdriveTick(dt);
        // a little steam every second on the ground (not while up, nor before his drop); pressurized and idle or walking
        // (fighting nobody: no enemy blocked, no swing, no scripted sequence) he burns `gaugeDrain` a second instead
        // (an enemy in his reach is fighting too, blocked or not — the user, 2026-11-29, "both L1 and L2": on a leader field
        // he blocks nobody, so between swings he drained 100 % back to 99 % and his 100 % leap never came)
        const idle = sk.phase === 'fight' && !unit.cast && !(unit.blocking || []).some((e) => e.alive) && !reachable().length;
        // pressurized, no per-second steam at all: only his fighting (swings, kills, hits taken) feeds the engine (the user,
        // 2026-11-28, measured too net positive with it: "Yes, do that")
        // (a reward leap's held pressure burns nothing: its tank is already spent — releaseReward)
        // E1 (the user, 2026-11-29: "Let's go with E1"): tanking a leader is fighting too — pressurized, with a leader in his
        // reach, his per-second steam keeps coming (on a boss field nothing dies to him: 0 kills in their setup 2)
        if (sk.boosted) {
          if (idle && gaugeOn() && !sk.rewardHold) gaugeSpend(cost('gaugeDrain') * dt);
          else if (sk.phase === 'fight' || sk.phase === 'zan' || sk.phase === 'zanBlow') { if (leaderInReach()) gaugeAdd('gaugeSec', dt); }
        }
        else gaugeAdd('gaugeSec', dt);
        if (sk.phase !== 'fight' || !unit.canAct) closing(false);
        unit.moving = false;   // only stepToward sets it: the view plays his Move clip while he walks (snapshot animOf)
        // a stun (unit.canAct: units.js) cuts the stance, the boost or the Zantetsuken before its strike: no blow
        // lands from a stunned knight (the code review, 2026-11-24)
        // (and the artillery opening: its shells still in the air come down)
        if (!unit.canAct && (sk.phase === 'arty' || sk.phase === 'stance' || sk.phase === 'dash' || sk.phase === 'zan' || (sk.phase === 'zanBlow' && !sk.zanHit))) {
          zanning(false);
          endBunker();
          return;
        }
        switch (sk.phase) {
          case 'drop':
            // one ranged attack per leap (flow v2 C): a landing after an airstrike goes straight to the boost
            if (sk.t >= sk.dur - 1e-9) { if (sk.afterLand === 'stance') startStance(); else startArty(); }
            break;
          case 'arty':
            contactBlock();
            // loop-cap: sk.shots reaches ARTY.shots
            while (sk.shots < ARTY.shots && sk.t >= ARTY.first + sk.shots * ARTY.every - 1e-9) artyShot(sk.shots++);
            // over one shot gap after the last shot (the clip's own 6.033 s would stand him there 2.3 s more)
            if (sk.t >= Math.min(ARTY.len, ARTY.first + ARTY.shots * ARTY.every) - 1e-9) { charging(false); startStance(); }
            break;
          case 'air':
            // up in the leap: a wave from the start and one each time the last is down, then he comes down where the field
            // is best now, once the last wave has landed
            // (with overlapping waves he still comes down only once the last missile of the last wave is down: airEnd)
            if (sk.plan) {
              // the entrance: the waves on the plan's beat, the drop at its end (whatever the waves held)
              // loop-cap: sk.shots reaches airWaves(c)
              while (sk.shots < airWaves(c) && sk.t >= sk.airNext - 1e-9) { airShot(sk.shots++); sk.airNext += sk.plan.span; }
              if (sk.plan.T <= sk.t + 1e-9) {
                const { spot } = sk.plan;
                sk.plan = null;
                unit.hidden = false;
                unit.x = spot.c; unit.y = spot.r;
                // the client meets him now: the spawn and deploy events held back at the call (callSteamKnight)
                battle._ev(['spawn', unitInfo(unit)]);
                battle._ev(['deploy', unit.id]);
                // the entrance's ranged attack is its airstrike: no artillery after it (one with no airstrike set, the artillery)
                // It lands as a free 100 % reward (the user, 2026-11-29: "it should be a free 'reward' drop to set him off for
                // the rest of the fight"; "use 100% entrance"): the reward landing hit and reach, the steam above 90 % of a full
                // tank back at the touchdown, and the overdrive of a 100 % reward after the landing's sequence — no steam
                // spent. He arrives pressurized, as from a 100 % reward leap (the user, 2026-11-29: "I think he should arrive
                // already pressurized"; "Build it"): no Boost_A, the pressure on as he drops and held (`rewardHold`) through
                // the landing's sequence and the overdrive, released at its end (releaseReward); Boost_A again at 50 %
                pressurize();
                sk.rewardHold = true;
                const full = Math.round((GAUGE_FULL - GAUGE_REWARD) * 1000) / 1000;
                sk.beginLanding(spot.c, spot.r, spot.d, false, sk.lastRanged === 'air' ? 'stance' : 'arty', { overflow: full });
              }
              break;
            }
            // loop-cap: sk.shots reaches airWaves(c)
            while (sk.shots < airWaves(c) && sk.t >= sk.airNext - 1e-9) sk.airNext += airShot(sk.shots++) || airWave();
            if (sk.shots >= airWaves(c) && sk.t >= sk.airNext - 1e-9 && sk.t >= (sk.airEnd || 0) - 1e-9) {
              const spot = leapLanding();
              if (!spot) { endBunker(); break; }
              sk.beginLanding(spot.c, spot.r, spot.d, true, 'stance');   // an airstrike leap: no artillery
            }
            break;
          case 'stance': {
            contactBlock();   // he holds his ground while the pile presses (the user, 2026-11-24)
            if (sk.t < sk.stanceDur - 1e-9) {
              // he faces the way he will boost as he winds up, so the launch turns nothing (the user, 2026-11-28: "it looks
              // kinda odd for him to face left to windup for so long only to flips right the moment he attacks"); an
              // up / down lane keeps his facing
              const p = chargePick();
              if (p) faceBy(p.dir[1]);
              break;
            }
            // the pick is taken the moment the charge ends (the user, 2026-11-24: no waiting for an elite), in any of his
            // four lanes (pickChargeTarget; the boost goes that way), and no target ends the bunker
            // A leader field with no line to a leader (chargePick): he holds the charged pose (the stance form holds its last
            // frame, render/units.js skStance `hold`) and charges the moment one opens; after CHARGE_HOLD s he goes back to
            // fighting and takes the fallback leap (the user, 2026-11-29: "He will stay in the charged pose. If he reaches the
            // fall back, he returns to normal first before going to the fallback leap")
            const pick = chargePick();
            if (!pick && leadersOf(battle, unit).length) {
              if (sk.t < sk.stanceDur + CHARGE_HOLD - 1e-9) {
                // (`chargeHold`: once, as the hold begins — the view's cue that the boost is not now; `chargeTimeout` ends it)
                if (!sk.holding) { sk.holding = true; battle.fx('steamKnight', { id: unit.id, kind: 'chargeHold', x: unit.x, y: unit.y, max: CHARGE_HOLD }); }
                const e = nearestOf(leadersOf(battle, unit));
                if (e) faceBy(e.x - unit.x);
                break;
              }
              endBunker();
              sk.fallbackLeap = true;
              battle.fx('steamKnight', { id: unit.id, kind: 'chargeTimeout', x: unit.x, y: unit.y });
              break;
            }
            if (!pick) { endBunker(); break; }
            sk.dir = pick.dir;
            sk.target = pick.e;
            sk.route = pick.route ?? null;
            sk.runLen = pick.along;
            startDash(pick.e);
            break;
          }
          case 'dash': {
            const d = sk.dash;
            let bound = Infinity;   // how far this tick's step may go: to the target's reach, or to the next waypoint
            // B: his target's state first — shown: back at it at once if he was heading for where it hid (steerAt); hidden
            // or untargetable while alive: on toward where it was last seen (d.lastSeen), the best one left if it is still
            // hidden once he is there; gone (dead, or no way to it): the best one left (bestTarget)
            const tg = d.target;
            const shown = !!tg && tg.alive && !tg.hidden && canTargetEnemy(unit, tg, PROFILE);
            if (shown) {
              if (d.hunting) { d.hunting = false; if (!steerAt(d, tg) && !bestTarget(d)) { endBunker(); break; } }
              d.lastSeen = [tg.y, tg.x];
            } else if (tg && tg.alive && d.lastSeen) {
              d.hunting = true;
              const [ly, lx] = d.lastSeen, dist = hypot(lx - unit.x, ly - unit.y);
              let lead = null;
              if (dist >= 0.05) {
                if (clearLine(battle, unit.x, unit.y, lx, ly)) lead = [ly, lx];
                else { const w = battle.grid.waypoints(Math.round(unit.y), Math.round(unit.x), Math.round(ly), Math.round(lx)); if (w && w.length >= 2) lead = w[1]; }
              }
              if (lead) { d.route = null; turnTo(d, lead[1], lead[0]); bound = hypot(lead[1] - unit.x, lead[0] - unit.y); }
              else { d.hunting = false; if (!bestTarget(d)) { endBunker(); break; } }
            } else if (!shown) { d.hunting = false; if (!bestTarget(d)) { endBunker(); break; } }
            // around corners (d.route, chargePick): to each waypoint in turn, and straight at the target once the line to it
            // is walkable all the way (clearLine) — from then on the straight run below; a waypoint reached with no line yet
            // (the target moved): the path again
            if (d.route && !d.hunting) {
              const t = d.target;
              if (clearLine(battle, unit.x, unit.y, t.x, t.y)) { d.route = null; turnTo(d, t.x, t.y); }
              else {
                while (d.route.length && hypot(d.route[0][1] - unit.x, d.route[0][0] - unit.y) < 1e-3) d.route.shift();   // loop-cap: the route's length
                if (!d.route.length) d.route = pathTo(t)?.pts ?? null;
                if (!d.route) { endBunker(); break; }
                const [wr, wc] = d.route[0];
                turnTo(d, wc, wr);
                bound = hypot(wc - unit.x, wr - unit.y);
              }
            }
            if (!d.route && !d.hunting) {
              // his target left his line (pushed aside, blinked, or behind him; the band is the shove's own: 1 tile to a
              // side, 0.5 behind): after it, wherever it went (B: steerAt — the next tick goes on along its route), the best
              // one left only with no way to it
              if (lostTarget(d)) { if (!steerAt(d, d.target) && !bestTarget(d)) { endBunker(); break; } if (d.route) break; }
              const t = d.target;
              const along = (t.y - unit.y) * d.dir[0] + (t.x - unit.x) * d.dir[1];
              const remain = Math.max(0, along - strikeAt());
              // he reaches the pile's reach: the blow lands now — the thrust clip was started (with its lead) so that its
              // strike frame is this moment, never a pause at the start (the user, 2026-11-24)
              if (remain <= 1e-9) { impact(); break; }
              // (fork, 2026-11-24) bounded by the distance to the target, not by `remain`: a target that walks away
              // kept `remain` at one tick's step, so the boost matched its walk and trailed it forever (the user saw him
              // "slowly sliding back" from tick 2538). Bounding by `along` always closes in; the impact fires at 1.0
              bound = Math.max(0, along);
            }
            const t = d.target;
            const mv = Math.min(c.dashSpeed * dt, bound);
            const nr = Math.round(unit.y + d.dir[0] * mv), nc = Math.round(unit.x + d.dir[1] * mv);
            // a step he cannot take (unwalkable ground, or a corner cut — clearLine) ends the boost; if its target is already in
            // his reach (his 9 tiles: reachable — a huge leader's body counts, as for his swings), the blow lands
            // here instead (the user's boss survey, 2026-11-29: 2 of 3 charges at OpFor: Helm, the 巨型单位 on its raised
            // centre, stopped at the ground beside its body 2.2 tiles from its middle and ended with no blow)
            const blocked = !battle.grid.inRect(nr, nc) || !battle.grid.groundPassable(nr, nc)
              || (nr !== Math.round(unit.y) && nc !== Math.round(unit.x) && !clearLine(battle, unit.x, unit.y, unit.x + d.dir[1] * mv, unit.y + d.dir[0] * mv));
            if (blocked) { if (t && t.alive && reachable().includes(t)) impact(); else endBunker(); break; }
            faceBy(d.dir[1]);   // he faces the way he boosts (an up / down lane keeps his facing)
            unit.y += d.dir[0] * mv; unit.x += d.dir[1] * mv; d.travelled += mv;
            carry(d, mv);
            // the enemies at its sides: damage and shove (panel values); the ones he runs into come along (drag). One that no
            // push moves (a leader that is not his target, 失衡免疫, 静态刚体) he runs past: the side damage and his blows'
            // debuff (crack), not moved (idea 1, the user, 2026-11-29: "let him to damage to the partner boss as well, but his
            // main target will be his owner's"; only his target ends the run)
            for (const e of groundFoes(battle, unit)) {
              if (e === t || d.shoved.has(e)) continue;
              const al = (e.y - unit.y) * d.dir[0] + (e.x - unit.x) * d.dir[1];
              const off = (e.y - unit.y) * d.dir[1] - (e.x - unit.x) * d.dir[0];
              if (al < -0.5 || al > Math.max(0.8, reach()) || Math.abs(off) > 1.0) continue;
              if (!battle._displaceable(e)) {
                if (al > 0.8) continue;   // not at his side yet
                d.shoved.add(e);
                if (has(c.sideDamage) && c.sideDamage > 0) battle.dealDamage(unit, e, { amount: unit.s.atk * c.sideDamage, type: dmgType, isSkill: true, tags: ['steamKnight', 'side'] });
                crack(c, e);
                battle.fx('steamKnight', { id: unit.id, kind: 'shove', x: e.x, y: e.y, target: e.id });
                continue;
              }
              if (canDrag(e) && dragRoom(d, e) && off * off < BODY_R2) {
                if (touches(e, d.dir)) { grab(d, e); continue; }
                if (al > 0) continue;   // about to be caught
              }
              if (al > 0.8) continue;   // not at his side yet
              d.shoved.add(e);
              if (has(c.sideDamage) && c.sideDamage > 0) battle.dealDamage(unit, e, { amount: unit.s.atk * c.sideDamage, type: dmgType, isSkill: true, tags: ['steamKnight', 'side'] });
              if (has(c.shoveDist) && c.shoveDist > 0 && e.alive) {
                const side = off >= 0 ? 1 : -1;
                battle.displace(e, { x: -d.dir[0] * side, y: d.dir[1] * side }, c.shoveDist, { dur: 0.3 });
              }
              battle.fx('steamKnight', { id: unit.id, kind: 'shove', x: e.x, y: e.y, target: e.id });
            }
            break;
          }
          case 'blow':
            contactBlock();
            if (sk.t >= CLIP.blowLen - 1e-9) endBunker();
            break;
          case 'zan': {
            contactBlock();   // he blocks through the Zantetsuken's charge too (the user, 2026-11-24)
            if (sk.t < (sk.windup ?? CLIP.stanceBeginLen) - 1e-9) {
              // he keeps facing the enemies he holds as he winds up (the side the stake drives into at the hit), and the
              // stake's aim turns with him, F2 (the user, 2026-11-29: "tick 4277, why he facing left during the pile driver
              // release but the gunshatter behind him get pushed?" — the aim stayed right as he turned left; "let's go with F2")
              const live = unit.blocking.filter((e) => e.alive);
              let o = null;
              if (live.length) o = [live.reduce((s, e) => s + e.y, 0) / live.length - unit.y, live.reduce((s, e) => s + e.x, 0) / live.length - unit.x];
              else if (sk.target?.alive) o = [sk.target.y - unit.y, sk.target.x - unit.x];   // holding none: the one he aims at (a leader)
              if (o) { faceBy(o[1]); sk.pileAim = aimOf(o[1], o[0]); }
              break;
            }
            // `thrust`: the clip starts that far in (pileThrustFrom) and its strike frame is still the hit (lead 0 before:
            // the form's own 0.2 s lead put the pile out before the hit's sound and burst — the user, 2026-11-24)
            setPhase('zanBlow', { target: sk.target, zanHit: false, thrust: thrustFrom() });
            phaseFx('skBlow', { dur: CLIP.blowLen, lead: sk.thrust });
            break;
          }
          case 'zanBlow': {
            contactBlock();   // and through its thrust: the enemies he held take its three hits
            const th = sk.thrust || 0;
            if (!sk.zanHit && sk.t >= CLIP.blowHit - th - 1e-9) {
              sk.zanHit = true;
              pileHit(c);
            }
            if (sk.t >= CLIP.blowLen - th - 1e-9) {
              zanning(false);
              clearForm();
              battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
              setPhase('fight', { target: null });
            }
            break;
          }
          case 'leapUp':
            break;
          case 'reborn':   // the revive's wait (the 'fatal' hook above), then his second form
            if (sk.t >= REBORN_DUR - 1e-9) standUp();
            break;
          default: {   // 'none' / 'fight'
            if (sk.phase === 'none') setPhase('fight');
            if (!unit.canAct || unit.s.flags.noMove) break;
            // the engine's tile block stays off — `noNewBlock`: it takes no enemy by its own contact rule from the tile he spawned
            // on, and keeps the ones content hands it (as 酒神's 迷狂牢笼) — he blocks by contact from where he stands
            bunker(false);
            if (!unit.findBuff('sk:contact')) battle.addBuff(unit, { key: 'sk:contact', persist: true, allowDead: true, flags: { noNewBlock: true } });
            refreshKeys();
            // ---- his queued actions, the leap and the Pile Driver, one rule (the user, 2026-11-28: "both leap and pile
            // driver follow the same rule, queue after the current attack, and let it return to normal (by not having
            // extra attacks once it's commanded), and it must work even if his attack speed increases"): once one is
            // commanded no new swing starts (`hold`); a swing in progress is never cancelled (its cast lands; the 'hit'
            // hook above holds the next one); the action starts when that swing's clip has played out at the speed it
            // was played (swingEnd: it scales with his attack speed). The leap first; it needs somewhere to land.
            // (`queueHold` is the hold; `hold` below is the boost drag's)
            // Boost_A (the user's body cue, with Dev 88, 2026-11-28): the first time a cycle's gauge reaches GAUGE_EARLY he plays
            // the official Boost animation, `boost` (dur: Boost_A's 1 s [src: data/assets.json enemies.enemy_1533_stmkgt
            // spineLocal.animations Boost_A]), queued like the others and holding his swings while it plays
            // the fallback leap after a held charge timed out (CHARGE_HOLD), once he is back to fighting: free, with its
            // ranged attack as any leap's (the user, 2026-11-29: "it should be free, and does have an airstrike/artillery"),
            // onto a tile with a line to a leader (reachLanding); with none anywhere he stays and fights
            if (sk.fallbackLeap && !unit.cast && battle.time >= swingEnd() - 1e-9) {
              sk.fallbackLeap = false;
              const spot = runLandings()[0] ?? reachLanding();   // (R1: the run-up landing; reachLanding as before without one)
              if (spot && startLeap({ kind: 'reach', reward: false, free: true, spot })) { queueHold(false); break; }
            }
            const inBoost = battle.time < (sk.boostUntil ?? -Infinity) - 1e-9;
            // Boost_A is the lock on his enhanced abilities (the user, 2026-11-28: "When an early leap is ready, he should
            // boost first, and then leap. Treat the boost as a lock for his "enhanced" abilities, like leaping"): no leap
            // before this cycle's Boost_A; one that is ready waits for it, and Boost_A comes before a waiting Pile Driver
            const want = inBoost ? null : leapWant();
            const leapNow = want && sk.boosted && (want.spot || bestLanding()) ? want : null;
            const boostNow = !inBoost && !leapNow && !sk.boosted && sk.gauge >= GAUGE_EARLY - 1e-9;
            const pileNow = !inBoost && !leapNow && !boostNow && sk.zanReady && zanTarget();
            if (leapNow || pileNow || boostNow) {
              if (!unit.cast) {
                queueHold(true);
                if (battle.time >= swingEnd() - 1e-9) {
                  if (leapNow) { const up = startLeap(leapNow); queueHold(false); if (up) break; }
                  else if (pileNow) { const t = zanTarget(); sk.target = t; startZan(t); queueHold(false); break; }
                  else {
                    sk.boosted = true;
                    sk.boostUntil = battle.time + CLIP.boostLen;
                    battle.fx('steamKnight', { id: unit.id, kind: 'boost', x: unit.x, y: unit.y, dur: CLIP.boostLen });
                    // (the view plays Boost_A on this `boost` event: steamKnightFx.js, Dev 88)
                    // pressurized until 0 % (the user, 2026-11-28: the boost "pays off more for the cost of the animation
                    // doing no damage"; their picks B1, B4, B5 — B2, the attack speed, is his from spawn again)
                    // [src: official enemy_database enemy_1533_stmkgt skills Boost move_speed 0.3, damage_resistance 0.3]:
                    //  - he walks faster: the Boost's move speed once more, 0.5 + 0.3 + 0.3 = 1.1, × MOVE_SCALE 0.5 = 0.55
                    //    tiles/s ("if it's not boosted, he walks 0.4 tiles/s, if he is, he walks at 0.55")
                    //  - B1: its 30 % damage resistance; B5: +1 block count
                    //  - B4: his swings charge the Pile Driver double (the 'hit' hook)
                    //  - his second form's +100 attack speed on top of the Boost's (the user, 2026-11-28: "yes add")
                    //    [src: official enemy_database enemy_1533_stmkgt talents reborn.attack_speed 100]
                    pressurize();
                  }
                }
              }
            } else if (!inBoost && !sk.zanReady) queueHold(false);
            // (a charged Pile Driver with nobody in reach keeps the hold: no plain swing may take its place when an enemy
            // steps in — the engine's swing would start a tick before this check could fire the Pile Driver)
            else if (sk.zanReady && !unit.cast) queueHold(true);
            contactBlock();
            if (unit.blocking.length) {
              // he faces the side his blocked enemies are on (their mean), only between swings: from a swing's cast to the end
              // of its clip his facing is locked (the user, 2026-11-28, "Lock per swing": "he raises his arm facing left, and
              // to immediately turn right and swing the strike" — the cast is over at the hit, the clip is not)
              if (!unit.cast && battle.time >= swingEnd() - 1e-9) { const live = unit.blocking.filter((e) => e.alive); if (live.length) faceBy(live.reduce((s, e) => s + e.x, 0) / live.length - unit.x); }
              closing(false);
              break;   // blocking: he stays
            }
            // he stands still while Boost_A plays, and walks after it (the user, 2026-11-29: "he was moving while doing the
            // pressurize animation, which is wrong. He should stand still when he does it, and walk after")
            if (battle.time < (sk.boostUntil ?? -Infinity) - 1e-9) { closing(false); break; }
            closing(stepToward(dt) === true);
          }
        }
      }, { owner: unit });
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// spawn: through the Victoria bond, onto Vina first

const isVina = (u) => /^chess_char_6_07_/.test(String(u.defId ?? ''));

/** Where he lands for an operator: its own position, or the tile its knocked-out body lies on (he stands over it). */
const opSpot = (battle, a) => {
  const down = battle.isDown(a);
  const [r, c] = down ? (a.body ?? [a.tileR, a.tileC]) : [Math.round(a.y), Math.round(a.x)];
  // on ground he may land on: the operator's own spot; else (a ranged one on high ground, one on a walkway floor) the
  // nearest tile beside it that he may land on (landable)
  if (landable(battle, r, c)) return down ? { x: c, y: r } : { x: a.x, y: a.y };
  const t = freeTileNear(battle, c, r, a);
  return t ? { x: t[1], y: t[0] } : (down ? { x: c, y: r } : { x: a.x, y: a.y });
};
/** The no-need landing of the first drop: Vina, else the first ground operator, else any; null with none. */
const firstPick = (battle, playerId) => {
  const ops = battle.allyUnits.filter((a) => a.kind === 'op' && a.alive && a.deployed && a.ownerId === playerId);
  return ops.find(isVina) ?? ops.find((a) => a.ground) ?? ops[0] ?? null;
};
/** His player's facing and the landing point for `who` (null: in front of the ally blue box, else the field's centre). */
function landingFor(battle, playerId, who) {
  const ps = battle.getPlayer(playerId);
  const dirName = ps ? ps.dir : 'RIGHT';
  const home = who ? null : homeEnds(battle)[0] ?? null;
  const p = who ? opSpot(battle, who) : null;
  const x = p ? p.x : home ? home[1] : (battle.rect.c0 + battle.rect.c1) / 2;
  const y = p ? p.y : home ? home[0] : (battle.rect.r0 + battle.rect.r1) / 2;
  return { dirName, dir: DIRS[dirName] ?? DIRS.RIGHT, x, y };
}
function spawnAt(battle, playerId, l) {
  const spot = freeTileNear(battle, l.x, l.y, null);
  if (!spot) return null;
  const u = battle.spawnToken(playerId, STEAM_KNIGHT_ID, spot[0], spot[1], { dir: l.dirName });
  if (!u) return null;
  u.mem.steamKnight = true;
  return u;
}

/** Spawns him and drops him at once onto Vina (else the first ground operator): the old battle-start entrance, kept for tests. */
export function spawnSteamKnight(battle, playerId) {
  if (!cfgOf(battle)) return null;
  const l = landingFor(battle, playerId, firstPick(battle, playerId));
  const u = spawnAt(battle, playerId, l);
  if (!u) return null;
  u.mem.sk.beginLanding(l.x, l.y, l.dir);
  return u;
}

/** A Victorian in danger (flow v2 A1): at or below half HP, or knocked out. */
const DANGER_HP = 0.5;   // the user's decision, 2026-11-28 ("at or below 50% HP, or knocked out")
// (not one in a revive state — Blaze the Igniting Spark's 绝处重燃: she cannot die, regains her HP and stands up at full,
// `mem.downed`, kits/ops/chess_char_5_03-blaze2.js; the user, 2026-11-29: "he should just ignore it" — 3 of his 5
// rescue leaps on their Hidden Core link went to her while she climbed back from 5 %)
const inDanger = (battle, a) => battle.isDown(a) || (a.alive && a.deployed && !a.hidden && !a.mem?.downed && a.hpRatio <= DANGER_HP + 1e-9);
/**
 * Of `members` (the Victoria bond members of his player), the one he comes for: Vina first, then the highest tier (shop
 * tier, support tierOf), then the lowest HP % (a knocked-out one is 0), then the lowest id. null: nobody is in danger.
 */
export function neediest(battle, members) {
  let best = null, key = null;
  for (const a of members) {
    if (!a || a.kind !== 'op' || !inDanger(battle, a)) continue;
    const k = [isVina(a) ? 0 : 1, -tierOf(a), battle.isDown(a) ? 0 : a.hpRatio, a.id];
    if (!best || k[0] < key[0] || (k[0] === key[0] && (k[1] < key[1] || (k[1] === key[1] && (k[2] < key[2] - 1e-9 || (Math.abs(k[2] - key[2]) <= 1e-9 && k[3] < key[3])))))) { best = a; key = k; }
  }
  return best;
}

/**
 * The timer's pick (the user, 2026-11-28: "he should land on the lowest HP victorian operator that's blocking enemy"): of
 * `members` on the field blocking a living enemy, the lowest HP %, then the lowest id; null when none blocks.
 */
export function weakestBlocker(members) {
  return weakest(members.filter((a) => (a?.blocking || []).some((e) => e.alive)));
}
/**
 * The timer's fallback with no Victorian blocking (the user, 2026-11-28: "he falls back to lowest HP victorian, then the
 * victorian operator nearest the blue box. Dropping in a busy spot is kinda bad for his damage"): of `members` on the
 * field, the lowest HP %, then the nearest an ally blue box end (`ends`, [r, c]), then the lowest id; null with none.
 */
export function weakest(members, ends = []) {
  const home = (a) => { let d = Infinity; for (const [r, c] of ends) d = Math.min(d, hypot(a.y - r, a.x - c)); return d; };
  let best = null, bh = Infinity;
  for (const a of members) {
    if (!a || a.kind !== 'op' || !a.alive || !a.deployed || a.hidden) continue;
    const h = home(a);
    const better = !best || a.hpRatio < best.hpRatio - 1e-9
      || (Math.abs(a.hpRatio - best.hpRatio) <= 1e-9 && (h < bh - 1e-9 || (Math.abs(h - bh) <= 1e-9 && a.id < best.id)));
    if (better) { best = a; bh = h; }
  }
  return best;
}

/**
 * Called at battle start by the Victoria bond (bonds/core.js installVictoria) when `flags.steamKnight.enabled`: the
 * entrance on need (flow v2 A, the user's pick of 2026-11-28). He waits until a Victoria bond member of his player is in
 * danger, or the panel's fallback timer `entranceAfter` (battle s; cleared = no timer) runs out — then the entrance
 * airstrike plays (beginEntrance) and he drops onto that operator's tile (with the timer: Vina's, else the first ground
 * operator's, as before). `members`: the bond's members (installVictoria); returns the hook, removed once he is called.
 */
/**
 * His team scaling (the user, 2026-11-29: "how about we do something similar to Yan dragons …, maybe he gets a percentage of
 * every victorian operator ATK stat? And yeah let his damage grow with victoria stacks as well. Let's give that a test,
 * with a toggle to disable it"), the panel's `teamScale` (off: false):
 * - ATK + `atkShare` × the ATK of every Victorian on the field at battle start — as the Yan bond's 炎佑 takes 30 % of the
 *   Yan operators' ATK sum then (bonds/core.js installYan, yanyouShare: the bond text's "总和的30%"); `teamAtk` is that sum;
 * - his damage × the Victoria bond's own per-stack scale, the one its equipped members get: base_damage_scale +
 *   damage_scale_per_stack × stacks [src: data/bonds.json victoriaShip bb 1.25, 0.008] (bonds/core.js installVictoria).
 */
function teamScaling(battle, unit, playerId, teamAtk) {
  const c = cfgOf(battle);
  if (!c || c.teamScale === false) return;
  const share = has(c.atkShare) ? c.atkShare : 0;
  if (share > 0 && teamAtk > 0) battle.addBuff(unit, { key: 'sk:teamAtk', persist: true, allowDead: true, mods: { atkFlat: teamAtk * share } });
  const bb = buffParams(bondRecord('victoriaShip'), 'act1autochess_bond_eff_victoria');
  if (!bb) return;
  const mul = num(bb.base_damage_scale, 1) + num(bb.damage_scale_per_stack, 0) * bondLayers(battle, playerId, 'victoriaShip');
  if (mul > 0) battle.addBuff(unit, { key: 'sk:victoriaStacks', persist: true, allowDead: true, mods: { dmgDealtMul: mul } });
}

export function callSteamKnight(battle, playerId, members = []) {
  if (!cfgOf(battle)) return null;
  // (his share of the Victorians' ATK is taken now, at battle start, as the 炎佑's: teamScaling)
  const teamAtk = members.reduce((s, a) => s + (a && a.alive && a.deployed && !battle.isDown(a) ? num(a.s?.atk, 0) : 0), 0);
  const h = battle.on('tick', () => {
    const c = cfgOf(battle) ?? {};
    let who = neediest(battle, members), by = 'need';
    if (!who) {
      if (!(has(c.entranceAfter) && battle.time >= c.entranceAfter - 1e-9)) return;
      // the timer: the Victorian blocking an enemy with the lowest HP %; none blocking, the lowest HP % Victorian, ties
      // to the one nearest the blue box; no Victorian on the field, the first operator as before
      by = 'timer';
      who = weakestBlocker(members) ?? weakest(members, homeEnds(battle)) ?? firstPick(battle, playerId);
    }
    battle.off(h);
    const l = landingFor(battle, playerId, who);
    const u = spawnAt(battle, playerId, l);
    if (!u) return;
    // Nothing of his shows before the drop: the client builds a unit's view from its 'spawn' event and draws it there
    // even while the snapshots leave a hidden unit out (render/app.js battleView), so the spawn and deploy events of
    // this tick are held back and sent at his landing (the 'air' phase's plan end)
    const q = battle._evq;
    if (Array.isArray(q)) {
      for (let i = q.length - 1; i >= 0; i--) {
        const e = q[i];
        if ((e[0] === 'spawn' && e[1]?.id === u.id) || (e[0] === 'deploy' && e[1] === u.id)) q.splice(i, 1);
      }
    }
    // he flies in from above his player's blue box (the route end nearest the landing), else from right above it
    const ends = homeEnds(battle);
    let from = { r: l.y, c: l.x }, bd = Infinity;
    for (const [r, cc] of ends) { const d = hypot(r - l.y, cc - l.x); if (d < bd) { bd = d; from = { r, c: cc }; } }
    u.mem.sk.call = { by, ...(who ? { target: who.id } : {}) };
    u.mem.sk.members = members;   // the Victorians his gauge's early leaps look after (E2)
    teamScaling(battle, u, playerId, teamAtk);
    u.mem.sk.beginEntrance({ c: l.x, r: l.y, d: l.dir }, from);
  });
  return h;
}
