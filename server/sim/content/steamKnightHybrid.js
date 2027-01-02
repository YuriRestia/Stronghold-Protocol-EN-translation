// server/sim/content/steamKnightHybrid.js — Prototype hybrid 'Allied Steam Knight' (Victoria Mod B & Siege Mod V,
// GitHub #99 + #100): reuses enemy_1533_stmkgt base profile and Yuri's movement/bunker concepts under Fish's 6-skill
// SkillRuntime model, timed HP thresholds + immortality invariant, Reforge, and Siege Mod V combos.
// Prototype notes: unverified numeric choices are tagged `// [ASSUMED] prototype — awaiting Fish OK`.

import { COLS, ROWS, MOVE_SCALE, BLOCK_RADIUS_SQ, TICK, ASPD_MAX } from '../constants.js';
import { canTargetEnemy } from '../targeting.js';
import { SkillRuntime } from '../skills.js';
import { hypot } from '../detmath.js';
import {
  num, bondLayers, unitBonds, itemsOf, isGoldenId, gainLayers,
} from './support/index.js';
import { protectMods } from './kits/shared/tier1.js';
import { cleanseAbnormal } from './kits/shared/tier6.js';

export const HYBRID_STEAM_KNIGHT_ID = 'enemy_1533_stmkgt';

const CHAR_VINA = 'char_1019_siege2';
const CHAR_REED2 = 'char_1020_reed2';
const CHAR_HORN = 'char_4039_horn';

// [src: enemy_database enemy_1533_stmkgt Lv0 attributes + skills + talentBlackboard; PRTS 最后的蒸汽骑士 誓死]
const BASE_LV0 = Object.freeze({ maxHp: 65000, atk: 1600, def: 2000, res: 40, bat: 5, moveSpeed: 0.5, massLevel: 10 });
const UPGRADED_2X = Object.freeze({ maxHp: 100000, atk: 3000 }); // #100 Siege Mod V 2-summon spec
const BORN_WEAK_ASPD = -50;
// [ASSUMED] prototype — enemy_database BornWeak.move_speed is -0.5; applied as ×0.5 so base speed 0.5 does not floor to 0 — awaiting Fish OK
const BORN_WEAK_MOVE_MUL = 0.5;
const PRESSURIZE = Object.freeze({ spCost: 45, initSp: 25, duration: 15, moveFlat: 0.3, aspd: 100, dmgTakenMul: 0.7 });
// [ASSUMED] prototype — 5.7 s strike offset from official enm_art_17.ab Skill_1_Begin_A (5 s) + Skill_1_Attack_A hit (0.7 s) — awaiting Fish OK
const ZAN = Object.freeze({ spCost: 4, duration: 7, strikeAt: 5.7, times: 3, atkScale: 1.25 });
// [ASSUMED] prototype — 9.5 s total duration covers take-off + 8 missiles at 0.5 s cadence + landing within ~10 s — awaiting Fish OK
const LAST_BREATH = Object.freeze({ duration: 9.5, firstShotAt: 2.5, cadence: 0.5, missilesPerZone: 8, f1Scale: 0.5, f2Scale: 0.4 });
const REBORN = Object.freeze({ dur: 8, inv: 15, moveFlat: 0.3, aspd: 100, dmgTakenMul: 0.7, defFlat: -1500, resFlat: -40 });
const LEAP = Object.freeze({
  spCost: 50,
  overchargeCost: 100,
  duration: 2.7,
  landAt: 1.6,
  plainRadius: 1.12, // [src: official stmkgt_shield_01 / feature/steam-knight-slice]
  rewardRadius: 1.68, // [ASSUMED] prototype — 1.5 × 1.12 from GDD/slice — awaiting Fish OK
  overdriveAspd: 100,
  overdriveDur: 10,
});
const CHARGE = Object.freeze({
  spCost: 50,
  windup: 5.0,
  dashSpeed: 10, // [ASSUMED] prototype — tiles/s from feature/steam-knight-slice — awaiting Fish OK
  atkScale: 5.0, // #100 Victoria Mod B: 500% ATK Physical
  pushForce: 6, // #100 Victoria Mod B / Siege Mod V: force 6
  sideDmgScale: 1.0, // [ASSUMED] prototype — from feature/steam-knight-slice — awaiting Fish OK
  sideShoveDist: 0.5, // [src: Yuri sandbox URL sk-shoveDist=0.5 (#144)]
  shockwaveRadius: 2.0, // [ASSUMED] prototype — Vina combo shockwave AoE radius — awaiting Fish OK
  maxDuration: 15,
});
// [src: official enemy_10027_vtsk.skel Skill_1; steamKnight.js ARTY (shots: 5); sandbox-steamknight.js YURI_START.artyFall (1.5)]
const ARTY = Object.freeze({
  spCost: 60,
  initSp: 0,
  shots: 5,
  first: 1.033,
  every: 0.5333,
  len: 6.033,
  fall: 1.5,
});
const ARTY_END = Math.min(ARTY.len, ARTY.first + ARTY.shots * ARTY.every);
// Visual/VFX picks [src: Yuri sandbox URL (#144) & public/dev/sandbox-steamknight.js START]
const MISSILE_LOOK = 7; // Drill-head missile (render/steamKnightMissiles.js)
const MISSILE_FX = 6; // Horn's outfit shell glow (falls back to 4 Armor Piercer glow if absent)
const SHELL_LOOK = 1; // Armor Piercer steam shell
const SHELL_SIZE_UP = 0.56;
const SHELL_SIZE_DOWN = 0.61;
const BLAST_RING_R = 1.0; // sk-artyRadius=1 / START.airRadius=1 (visual ring only)
const HP_CUTS_PCT = Object.freeze([
  Object.freeze({ at: 0.16, ratio: 0.5 }),
  Object.freeze({ at: 0.32, ratio: 0 }),
  Object.freeze({ at: 0.48, ratio: 0.7 }),
  Object.freeze({ at: 0.64, ratio: 0.4 }),
  Object.freeze({ at: 0.80, ratio: 0.1 }),
]);
// [ASSUMED] prototype — fallback duration when battle.timeLimit is Infinity (boss / hidden rounds) — awaiting Fish OK
const BOSS_TIMELIMIT_FALLBACK = 180;
const CTRL_IMMUNE = new Set(['stun', 'frozen', 'sleep', 'feared', 'levitate']);
const CLIP = Object.freeze({
  stanceBeginLen: 5,
  attackLen: 2,
  blowLen: 2.5,
  blowHit: 0.7,
  leapUpLen: 1.2,
  landLen: 1.5,
  landTouch: 0.4,
  boostLen: 1,
});
const GROUND_PROFILE = Object.freeze({ canHitFly: false });
const AIR_PROFILE = Object.freeze({ canHitFly: true });
const RANGE_9 = Object.freeze([[0, 0], [0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]);
const BODY_R2 = BLOCK_RADIUS_SQ.ground;

const REFORGE_HAMMERS = Object.freeze({
  chess_item_1_01_e_a: 'plain',
  chess_item_1_01_e_b: 'plain',
  chess_item_2_03_e_a: 'fear',
  chess_item_2_03_e_b: 'fear',
  chess_item_3_09_e_a: 'durable',
  chess_item_3_09_e_b: 'durable',
  chess_item_3_10_e_a: 'speedy',
  chess_item_3_10_e_b: 'speedy',
  chess_item_4_09_e_a: 'burn',
  chess_item_4_09_e_b: 'burn',
});

const charOf = (u) => u?.def?.charId ?? u?.def?.raw?.charId ?? null;
const isNormalTile = (battle, r, c) => {
  const t = battle.grid.tile(r, c);
  return !t || (t.special !== 'start' && t.special !== 'end');
};
const landable = (battle, r, c) => battle.grid.inRect(r, c) && battle.grid.groundPassable(r, c) && battle.grid.blockable(r, c) && isNormalTile(battle, r, c);

function freeTileNear(battle, x, y, avoid = null) {
  let best = null;
  let bd = Infinity;
  const r0 = Math.round(y);
  const c0 = Math.round(x);
  for (let rad = 3; rad <= 12; rad += 3) {
    for (let r = r0 - rad; r <= r0 + rad; r++) {
      for (let c = c0 - rad; c <= c0 + rad; c++) {
        if (!landable(battle, r, c)) continue;
        const occ = battle._occ[r * COLS + c];
        if ((occ && occ.alive && occ !== avoid) || battle.downOn(r, c)) continue;
        const d = (c - x) * (c - x) + (r - y) * (r - y);
        if (d < bd - 1e-9) { bd = d; best = [r, c]; }
      }
    }
    if (best) return best;
  }
  const R = battle.rect;
  for (let r = R.r0; r <= R.r1; r++) {
    for (let c = R.c0; c <= R.c1; c++) {
      if (landable(battle, r, c)) return [r, c];
    }
  }
  return null;
}

function homeEnds(battle) {
  const R = battle.rect;
  const out = [];
  for (const rt of battle.routes || []) {
    if (!rt || rt.motion !== 'WALK' || !Array.isArray(rt.end)) continue;
    const r = Math.max(R.r0, Math.min(R.r1, rt.end[0]));
    const c = Math.max(R.c0, Math.min(R.c1, rt.end[1]));
    if (!out.some(([a, b]) => a === r && b === c)) out.push([r, c]);
  }
  return out;
}

function clearLine(battle, x0, y0, x1, y1) {
  const ok = (r, c) => battle.grid.inRect(r, c) && battle.grid.groundPassable(r, c);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const n = Math.min(10 * (ROWS + COLS), Math.ceil(hypot(dx, dy) / 0.1));
  let pr = Math.round(y0);
  let pc = Math.round(x0);
  for (let i = 1; i <= n; i++) {
    const r = Math.round(y0 + (dy * i) / n);
    const c = Math.round(x0 + (dx * i) / n);
    if (r === pr && c === pc) continue;
    if (!ok(r, c) || (r !== pr && c !== pc && (!ok(pr, c) || !ok(r, pc)))) return false;
    pr = r;
    pc = c;
  }
  return true;
}

/**
 * Register a summon source for `playerId` (Victoria Mod B and/or Siege Mod V) for this battle.
 * Multiple sources merge onto a single Allied Steam Knight spawned at battleStart.
 */
export function registerHybridSummon(battle, playerId, req = {}) {
  const mem = battle._skMem ??= {};
  const regs = mem.skHybridReg ??= Object.create(null);
  let reg = regs[playerId];
  if (!reg) {
    reg = regs[playerId] = {
      count: 0,
      vicModB: false,
      vicCount: 0,
      sieges: [],
      scheduled: false,
    };
  }
  reg.count += 1;
  if (req.vicModB) {
    reg.vicModB = true;
    reg.vicCount = Math.max(reg.vicCount, num(req.vicCount, 0));
  }
  if (req.siegeUnit) reg.sieges.push(req.siegeUnit);

  if (!reg.scheduled) {
    reg.scheduled = true;
    battle.on('battleStart', () => resolveHybridSummon(battle, playerId), { priority: -100, once: true });
  }
  return reg;
}

function resolveHybridSummon(battle, playerId) {
  const reg = battle._skMem?.skHybridReg?.[playerId];
  if (!reg || reg.spawned) return null;
  reg.spawned = true;

  const ops = battle.units.filter((u) => u && u.kind === 'op' && u.ownerId === playerId && !u.removed && (u.deployed || battle.isDown(u)));
  let vicAtkSum = 0;
  let vicHpSum = 0;
  for (const u of ops) {
    if (!u.alive || !u.deployed) continue;
    if (unitBonds(u).includes('victoriaShip')) {
      vicAtkSum += num(u.s?.atk, 0);
      vicHpSum += num(u.s?.maxHp, 0);
    }
  }

  const hasSiegeV = reg.sieges.length > 0;
  const vinaUnits = ops.filter((u) => charOf(u) === CHAR_VINA);
  const reed2Units = ops.filter((u) => charOf(u) === CHAR_REED2);
  const hornUnits = ops.filter((u) => charOf(u) === CHAR_HORN);
  const combos = {
    vina: hasSiegeV && vinaUnits.length > 0 ? vinaUnits[0] : null,
    reed2: hasSiegeV && reed2Units.length > 0,
    horn: hasSiegeV && hornUnits.length > 0,
  };

  const anchor = vinaUnits.find((u) => u.alive && u.deployed)
    ?? ops.find((u) => u.alive && u.deployed && unitBonds(u).includes('victoriaShip') && u.ground)
    ?? ops.find((u) => u.alive && u.deployed && u.ground)
    ?? ops[0]
    ?? null;
  const ps = battle.getPlayer(playerId);
  const dir = ps ? ps.dir : 'RIGHT';
  const ends = homeEnds(battle);
  const tx = anchor ? anchor.x : (ends[0] ? ends[0][1] : (battle.rect.c0 + battle.rect.c1) / 2);
  const ty = anchor ? anchor.y : (ends[0] ? ends[0][0] : (battle.rect.r0 + battle.rect.r1) / 2);
  const spot = landable(battle, Math.round(ty), Math.round(tx)) && !battle._occ[Math.round(ty) * COLS + Math.round(tx)]
    ? [Math.round(ty), Math.round(tx)]
    : freeTileNear(battle, tx, ty, null);
  if (!spot) return null;

  const opts = {
    playerId,
    summonCount: reg.count,
    vicModB: reg.vicModB,
    vicCount: reg.vicCount,
    vicAtkSum,
    vicHpSum,
    combos,
  };
  battle._skMem.skHybridPending = opts;
  const unit = battle.spawnToken(playerId, HYBRID_STEAM_KNIGHT_ID, spot[0], spot[1], { dir, anySource: true });
  if (!unit) {
    battle._skMem.skHybridPending = null;
    return null;
  }
  const map = battle._skMem.skHybrid ??= Object.create(null);
  map[playerId] = unit;
  if (reg.count >= 2) {
    const rd = battle._skMem.skDurableRedirect ??= Object.create(null);
    rd[playerId] = unit;
  }
  return unit;
}

/** Update the Victoria Mod B knight-only damage scale when bond layers change. */
export function syncVictoriaBScale(battle, playerId) {
  const unit = battle._skMem?.skHybrid?.[playerId];
  if (!unit || !unit.mem?.skHybrid?.vicModB) return;
  unit.mem.skHybrid.updateVictoriaScale();
}

/**
 * Install Fish's #99/#100 hybrid Steam Knight kit onto the spawned `unit`.
 */
export function installHybridSteamKnight(battle, unit, opts) {
  const pid = opts.playerId ?? unit.ownerId;
  const summonCount = Math.max(1, num(opts.summonCount, 1));
  const vicCount = Math.max(0, num(opts.vicCount, 0));
  const combos = opts.combos || {};

  // Base Lv0 stats (upgraded on 2+ summons)
  unit.base.maxHp = summonCount >= 2 ? UPGRADED_2X.maxHp : BASE_LV0.maxHp;
  unit.base.atk = summonCount >= 2 ? UPGRADED_2X.atk : BASE_LV0.atk;
  unit.base.def = BASE_LV0.def;
  unit.base.res = BASE_LV0.res;
  unit.base.bat = BASE_LV0.bat;
  unit.base.moveSpeed = BASE_LV0.moveSpeed;
  unit.base.massLevel = BASE_LV0.massLevel;
  unit.base.spRecovery = 1;
  unit.base.blockCnt = 4; // #100 Victoria Mod B block count = 4

  if (opts.vicAtkSum > 0 || opts.vicHpSum > 0) {
    battle.addBuff(unit, {
      key: 'skh:inherit',
      persist: true,
      allowDead: true,
      mods: { atkFlat: 0.5 * opts.vicAtkSum, hpFlat: 0.5 * opts.vicHpSum },
    });
  }
  const excess = Math.max(0, summonCount - 2);
  if (excess > 0) {
    battle.addBuff(unit, {
      key: 'skh:excess',
      persist: true,
      allowDead: true,
      mods: { blockCnt: 2 * excess, maxTargets: 2 * excess },
    });
  }
  // Debut Phase until first S1 cast or Form 2
  battle.addBuff(unit, {
    key: 'skh:bornWeak',
    persist: true,
    allowDead: true,
    mods: { aspd: BORN_WEAK_ASPD, moveMul: BORN_WEAK_MOVE_MUL },
  });
  battle.addBuff(unit, { key: 'skh:contact', persist: true, allowDead: true, flags: { noNewBlock: true } });

  const updateVictoriaScale = () => {
    if (!opts.vicModB) return;
    const L = bondLayers(battle, pid, 'victoriaShip');
    // #100 comment 7781072000: [Allied Steam Knight] deals (500 + 3 * stack)% damage
    battle.addBuff(unit, {
      key: 'skh:vicScale',
      persist: true,
      allowDead: true,
      refresh: 'replace',
      mods: { dmgDealtMul: 5 + 0.03 * L },
    });
  };
  updateVictoriaScale();

  unit.markDirty();
  unit.hp = unit.s.maxHp;

  const stats = {
    summonCount,
    casts: { s1: 0, s2: 0, s3: 0, s4: 0, s4Over: 0, s5: 0, s6: 0 },
    reforges: 0,
    immortalSaves: 0,
    form2At: null,
    diedAt: null,
    swiftProcs: 0,
    swiftSpTotal: 0,
    reedAssists: 0,
    dmgByTag: Object.create(null),
  };

  const st = {
    phase: 'fight', // 'fight' | 'zan' | 'air' | 'leap' | 'stance' | 'dash' | 'blow' | 'arty' | 'reborn'
    t: 0,
    animT: 0,
    form2: false,
    reborn: false,
    pendingS3: 0,
    f1Casts: 0,
    f2Casts: 0,
    totalS3Casts: 0,
    f1Done: false,
    f2Done: [false, false, false],
    pendingDropTo0: false,
    pendingF2Cuts: [],
    cutsApplied: 0,
    fearDur: 0,
    sanctuary: 0,
    shiftForce: 0,
    movePct: 0,
    burnRatio: 0,
    extraMissiles: 8 * excess,
    vicCount,
    dir: unit.dir === 'LEFT' ? [0, -1] : [0, 1],
    zanTarget: null,
    zanBlew: false,
    zanStruck: false,
    airZones: [],
    airFired: 0,
    airShotShown: 0,
    airSchedule: [],
    airLandShown: false,
    airTouchShown: false,
    leapSpot: null,
    leapDropShown: false,
    leapLanded: false,
    leapOver: false,
    dash: null,
    artyShots: 0,
    artyIncoming: null,
    rebornLeft: 0,
    trailOn: false,
    entrancePlayed: false,
    entranceHoldUntil: -Infinity,
    boostHoldUntil: -Infinity,
    patrolPts: null,
    patrolIdx: 0,
    idlePost: null,
  };

  const multiWide = (battle.kind === 'boss' || battle.kind === 'hidden') && battle.players.length > 1 && battle.rect.c1 > 10;
  const inSoloHalf = (c) => !multiWide || (unit.x <= 10 ? c <= 10 : c >= 10);
  const walkableTile = (r, c) => battle.grid.inRect(r, c) && battle.grid.groundPassable(r, c) && inSoloHalf(c) && isNormalTile(battle, r, c);
  const clearWalkLine = (x0, y0, x1, y1) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const n = Math.min(10 * (ROWS + COLS), Math.ceil(hypot(dx, dy) / 0.1));
    let pr = Math.round(y0);
    let pc = Math.round(x0);
    for (let i = 1; i <= n; i++) {
      const r = Math.round(y0 + (dy * i) / n);
      const c = Math.round(x0 + (dx * i) / n);
      if (r === pr && c === pc) continue;
      if (!walkableTile(r, c) || (r !== pr && c !== pc && (!walkableTile(pr, c) || !walkableTile(r, pc)))) return false;
      pr = r;
      pc = c;
    }
    return true;
  };
  const phaseFx = (kind, extra = {}) => battle.fx('phase', { x: unit.x, y: unit.y, id: unit.id, kind, form: kind, ...extra });
  const clearForm = () => battle.fx('phase', { x: unit.x, y: unit.y, id: unit.id, kind: 'skFight', form: null });
  const swingEnd = () => {
    if (!Number.isFinite(unit.lastCastAt)) return -Infinity;
    const a = unit.def?.attackAnim, iv = unit.s.interval;
    if (!a || !(a.dur > 0) || !(iv > 0)) return unit.lastCastAt + CLIP.attackLen;
    const max = Number.isFinite(a.maxScale) ? (a.maxScale < 0 ? Infinity : a.maxScale) : 1;
    return unit.lastCastAt + a.dur * Math.min(max, Math.max(0.25, iv / a.dur));
  };

  const syncTrail = () => {
    const on = num(unit.s?.aspd, 100) >= 150;
    if (on !== st.trailOn) {
      st.trailOn = on;
      battle.fx('steamKnight', { id: unit.id, kind: 'trail', on });
    }
  };

  const playEntrance = () => {
    if (st.entrancePlayed) return;
    st.entrancePlayed = true;
    st.entranceHoldUntil = battle.time + CLIP.landTouch;
    battle.fx('steamKnight', { id: unit.id, kind: 'entrance', x: unit.x, y: unit.y, touchdownIn: CLIP.landTouch });
    phaseFx('skDrop', { dur: CLIP.landLen });
    battle.fx('steamKnight', { id: unit.id, kind: 'landing', x: unit.x, y: unit.y, leap: false, reward: true });
    battle.after(CLIP.landTouch, () => {
      if (unit.alive) battle.fx('steamKnight', { id: unit.id, kind: 'touchdown', x: unit.x, y: unit.y, reward: true, r: LEAP.rewardRadius });
    }, { owner: unit });
    battle.after(CLIP.landLen, () => {
      if (unit.alive && st.phase === 'fight') clearForm();
    }, { owner: unit });
  };

  const nearestWalkable = (tr, tc) => {
    const R = battle.rect;
    const cr = Math.max(R.r0, Math.min(R.r1, tr));
    const cc = Math.max(R.c0, Math.min(R.c1, tc));
    if (walkableTile(cr, cc)) return [cr, cc];
    let best = null;
    let bd = Infinity;
    for (let rad = 1; rad <= 6; rad++) {
      for (let r = cr - rad; r <= cr + rad; r++) {
        for (let c = cc - rad; c <= cc + rad; c++) {
          if (!walkableTile(r, c)) continue;
          const d = (r - cr) * (r - cr) + (c - cc) * (c - cc);
          if (d < bd) { bd = d; best = [r, c]; }
        }
      }
      if (best) return best;
    }
    return null;
  };

  const ensurePatrol = () => {
    if (st.patrolPts !== null || st.idlePost !== null) return;
    const R = battle.rect;
    if (battle.kind === 'boss' || battle.kind === 'hidden') {
      const pts = [];
      const addPt = (r, c) => {
        const w = nearestWalkable(Math.round(r), Math.round(c));
        if (w && !pts.some(([pr, pc]) => pr === w[0] && pc === w[1])) pts.push(w);
      };
      for (const rt of battle.routes || []) {
        if (!rt || rt.motion !== 'WALK') continue;
        for (const cp of rt.checkpoints || []) {
          if (Array.isArray(cp?.position)) addPt(cp.position[0], cp.position[1]);
          else if (Array.isArray(cp?.pos)) addPt(cp.pos[0], cp.pos[1]);
        }
        if (Array.isArray(rt.start)) addPt(rt.start[0], rt.start[1]);
      }
      const midR = Math.round((R.r0 + R.r1) / 2);
      const q1 = Math.round(R.c0 + (R.c1 - R.c0) * 0.25);
      const q2 = Math.round((R.c0 + R.c1) / 2);
      const q3 = Math.round(R.c0 + (R.c1 - R.c0) * 0.75);
      addPt(midR, q1);
      addPt(midR, q2);
      addPt(midR, q3);
      pts.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      // Sweep left -> right -> back so patrol doesn't jump across the map
      if (pts.length > 2) {
        const back = pts.slice(1, -1).reverse();
        st.patrolPts = [...pts, ...back];
      } else {
        st.patrolPts = pts;
      }
      st.idlePost = [];
      return;
    }
    // Normal round: walkable tile closest to bottom-rightmost ground enemy spawn
    let targetSpawn = [R.r1, R.c1];
    let bestScore = -Infinity;
    for (const rt of battle.routes || []) {
      if (!rt || rt.motion !== 'WALK' || !Array.isArray(rt.start)) continue;
      const sc = rt.start[0] + rt.start[1];
      if (sc > bestScore) { bestScore = sc; targetSpawn = rt.start; }
    }
    st.idlePost = nearestWalkable(Math.round(targetSpawn[0]), Math.round(targetSpawn[1])) || [];
    st.patrolPts = [];
  };

  const reforgeChancesLeft = () => {
    if (st.vicCount >= 9) return Math.max(0, 5 - st.totalS3Casts);
    if (st.vicCount >= 6) return Math.max(0, 2 - stats.reforges);
    return Math.max(0, 1 - stats.reforges);
  };

  const syncReforgeInfo = () => {
    const curRef = unit.findBuff('skh:reforge')?.mods || {};
    unit.mem.skReforge = {
      left: reforgeChancesLeft(),
      atk: Math.round(curRef.atkFlat || 0),
      aspd: Math.round(curRef.aspd || 0),
      hp: Math.round(curRef.hpFlat || 0),
      block: Math.round(curRef.blockCnt || 0),
      sanctuaryPct: Math.round(Math.min(1, st.sanctuary) * 100),
      shiftForce: Math.round(st.shiftForce),
      burnPct: Math.round(st.burnRatio * 100),
      fearDur: Math.round(st.fearDur * 10) / 10,
    };
  };

  // PR #111 #7808627258 (Fish, 2026-12-17): floor at 1x so slowdowns (e.g. BornWeak) do not prolong animations (matches steamKnight.js:1230).
  const aspdRate = () => Math.max(100, Math.min(ASPD_MAX, num(unit.s.aspd, 100))) / 100;
  const maxScaledDur = (baseDur) => Math.ceil(baseDur) + 1;
  const syncTimeLeft = (sk, baseDur) => {
    sk.timeLeft = Math.max(TICK + 0.01, (baseDur - st.animT) / aspdRate());
  };

  const recordDmg = (tag, dmg) => {
    stats.dmgByTag[tag] = (stats.dmgByTag[tag] || 0) + (dmg || 0);
  };

  const refreshKeys = () => {
    const r = Math.max(0, Math.min(ROWS - 1, Math.round(unit.y)));
    const c = Math.max(0, Math.min(COLS - 1, Math.round(unit.x)));
    const nextK = r * COLS + c;
    const prevK = unit.tileR * COLS + unit.tileC;
    if (unit.deployed && nextK !== prevK) {
      const occ = battle._occ[nextK];
      // Update occupancy when moving onto an unoccupied tile (keep old owned tile untouched while passing through an occupied or downed tile)
      if ((!occ || !occ.alive || occ === unit) && !battle.downOn(r, c)) {
        if (battle._occ[prevK] === unit) battle._occ[prevK] = null;
        battle._occ[nextK] = unit;
        unit.tileR = r;
        unit.tileC = c;
      }
    }
    const keys = [];
    for (const [dr, dc] of RANGE_9) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) keys.push(rr * COLS + cc);
    }
    unit.rangeKeys = keys;
    unit.rangeKeySet = new Set(keys);
    unit.baseRangeKeys = keys;
  };
  refreshKeys();

  const faceBy = (dx) => {
    if (Math.abs(dx) <= 0.05) return;
    unit.dir = dx < 0 ? 'LEFT' : 'RIGHT';
    unit.facing = dx < 0 ? -1 : 1;
    st.dir = unit.dir === 'LEFT' ? [0, -1] : [0, 1];
  };

  const blockable = (e) => {
    if (!e || !e.alive || e.hidden || e.isFlying || e.blockedBy) return false;
    const f = e.s.flags;
    return !(f.unblockable || f.levitate || f.fear || f.sleep);
  };

  const contactBlock = () => {
    for (const e of unit.blocking.slice()) {
      if (e.blockedBy === unit && (!e.alive || e.hidden)) battle._unblock(e);
    }
    if (unit.s.flags.noBlock) return;
    const cap = Math.max(0, Math.floor(num(unit.s.blockCnt, 0)));
    let used = 0;
    for (const e of unit.blocking) used += e.blockWeight ?? 1;
    for (const e of battle.enemies) {
      if (used >= cap) break;
      if (!blockable(e)) continue;
      const w = e.blockWeight ?? 1;
      if (used + w > cap) continue;
      const dx = e.x - unit.x;
      const dy = e.y - unit.y;
      if (dx * dx + dy * dy > BODY_R2 + 1e-6) continue;
      e.blockedBy = unit;
      unit.blocking.push(e);
      e.moving = false;
      used += w;
      if (battle._hooks?.blocked) battle.emit('blocked', { blocker: unit, enemy: e });
    }
  };

  const busy = () => st.phase !== 'fight' || st.reborn || st.pendingS3 > 0;

  const reachableGroundFoes = () => {
    refreshKeys();
    const list = battle.enemiesInKeys(unit.rangeKeys, unit, GROUND_PROFILE).filter((e) => e.alive);
    for (const e of unit.blocking) if (e.alive && !list.includes(e)) list.push(e);
    return list;
  };

  const pickMeleeTarget = () => {
    const held = unit.blocking.find((e) => e.alive);
    if (held) return held;
    const foes = reachableGroundFoes();
    return foes[0] ?? null;
  };

  const fireMissile = (target, scaleOverride = null, tag = 'missile') => {
    if (!unit.alive || !target || !target.alive || target.hidden || !canTargetEnemy(unit, target, AIR_PROFILE)) return false;
    const sc = scaleOverride ?? (st.form2 ? LAST_BREATH.f2Scale : LAST_BREATH.f1Scale);
    const dealt = battle.dealDamage({
      source: unit,
      target,
      amount: unit.s.atk * sc,
      type: 'arts',
      isSkill: true,
      isProjectile: true,
      tags: ['steamKnight', tag === 'arty' ? 'skh:arty' : 'skh:missile'],
    });
    recordDmg(tag, dealt);
    if (st.fearDur > 0 && target.alive) battle.applyStatus(target, 'fear', { duration: st.fearDur, source: unit });
    if (tag === 'arty') {
      battle.fx('steamKnight', { id: unit.id, kind: 'artyHit', x: target.x, y: target.y, target: target.id, r: BLAST_RING_R });
    } else if (tag === 'missile') {
      battle.fx('steamKnight', { id: unit.id, kind: 'airHit', x: target.x, y: target.y, target: target.id, r: BLAST_RING_R });
    } else {
      battle.fx('steamKnight', { id: unit.id, kind: 'airShot', x: unit.x, y: unit.y, targets: [target.id], fall: 0.25, look: MISSILE_LOOK, fx: MISSILE_FX });
      battle.after(0.25, () => {
        battle.fx('steamKnight', { id: unit.id, kind: 'airHit', x: target.x, y: target.y, target: target.id, r: BLAST_RING_R });
      }, { owner: unit });
    }
    return true;
  };

  const nearest2 = (e, pts) => {
    let m = Infinity;
    for (const p of pts) {
      const d = (e.x - p.x) * (e.x - p.x) + (e.y - p.y) * (e.y - p.y);
      if (d < m) m = d;
    }
    return m;
  };

  const shellFoes = () => {
    const ends = homeEnds(battle);
    const foes = battle.enemies.filter((e) => e.alive && !e.hidden && canTargetEnemy(unit, e, AIR_PROFILE));
    const key = (e) => {
      if (!ends.length) return hypot(e.x - unit.x, e.y - unit.y);
      let d = Infinity;
      for (const [r, c] of ends) d = Math.min(d, hypot(e.x - c, e.y - r));
      return d;
    };
    const ks = new Map(foes.map((e) => [e, key(e)]));
    return foes.sort((a, b) => ks.get(a) - ks.get(b) || a.id - b.id);
  };

  const runReforge = () => {
    stats.reforges++;
    const ops = battle.units.filter((u) => u && u.kind === 'op' && u.ownerId === pid && !u.removed && (u.deployed || battle.isDown(u) || u.deployedAt >= 0));
    let addAtk = 0;
    let addHp = 0;
    let addBlock = 0;
    let addAspd = 0;
    for (const u of ops) {
      const items = itemsOf(u);
      if (!items.length) continue;
      const aliveStats = u.alive && u.deployed ? u.s : {
        atk: num(u.base?.atk, 0) * (u.cultMul?.atk ?? 1),
        maxHp: num(u.base?.maxHp, 1) * (u.cultMul?.hp ?? 1),
        aspd: num(u.base?.aspd, 100),
        blockCnt: num(u.base?.blockCnt, 0),
      };
      const hornMult = combos.horn && charOf(u) === CHAR_HORN ? 2 : 1;
      for (const itemId of items) {
        const kind = REFORGE_HAMMERS[itemId];
        if (!kind) continue;
        const mult = (isGoldenId(itemId) ? 2 : 1) * hornMult;
        addAtk += 0.5 * aliveStats.atk * mult;
        if (kind === 'plain') addBlock += 1.0 * aliveStats.blockCnt * mult;
        else if (kind === 'fear') st.fearDur += 10 * mult;
        else if (kind === 'durable') {
          addHp += 0.5 * aliveStats.maxHp * mult;
          st.sanctuary += 0.1 * mult;
        } else if (kind === 'speedy') {
          addAspd += 0.5 * aliveStats.aspd * mult;
          st.shiftForce += 2 * mult;
          st.movePct += 0.5 * mult;
        } else if (kind === 'burn') {
          st.burnRatio += 0.05 * mult;
        }
      }
    }
    const curRef = unit.findBuff('skh:reforge')?.mods || {};
    battle.addBuff(unit, {
      key: 'skh:reforge',
      persist: true,
      allowDead: true,
      refresh: 'replace',
      mods: {
        atkFlat: (curRef.atkFlat || 0) + addAtk,
        hpFlat: (curRef.hpFlat || 0) + addHp,
        blockCnt: (curRef.blockCnt || 0) + Math.round(addBlock),
        aspd: (curRef.aspd || 0) + addAspd,
        ...(st.movePct > 0 ? { moveMul: 1 + st.movePct } : {}),
      },
    });
    if (st.sanctuary > 0) {
      battle.addBuff(unit, {
        key: 'skh:sanctuary',
        persist: true,
        allowDead: true,
        refresh: 'replace',
        mods: protectMods(Math.min(1, st.sanctuary)),
      });
    }
    // Combo: Vina Victoria — Vina's Attribute also triggers on Reforge
    if (combos.vina && (opts.vicModB || battle.flags?.layerGainsEnabled)) {
      const vina = combos.vina;
      const multV = isGoldenId(vina.defId) ? 6 : 3;
      const multM = isGoldenId(vina.defId) ? 4 : 2;
      const vicTiers = new Set();
      const miraTiers = new Set();
      for (const u of ops) {
        if (!u.alive || !u.deployed) continue;
        const t = num(u.def?.raw?.tier ?? u.def?.tier, 0);
        if (!(t > 0)) continue;
        const bs = unitBonds(u);
        if (bs.includes('victoriaShip')) vicTiers.add(t);
        if (bs.includes('miraShip')) miraTiers.add(t);
      }
      if (vicTiers.size) gainLayers(battle, { playerId: pid, bonds: 'victoriaShip', n: multV * vicTiers.size, requireActive: true, source: vina, reason: 'garrison' });
      if (miraTiers.size) gainLayers(battle, { playerId: pid, bonds: 'miraShip', n: multM * miraTiers.size, requireActive: true, source: vina, reason: 'garrison' });
    }
    syncReforgeInfo();
  };

  // Forward-declared skill references so S3 can charge S5 and fatal/S3 can interrupt active skills
  let s1, s2, s3, s4, s5, s6;

  const interruptActiveSkills = () => {
    for (const sk of [s2, s4, s5, s6]) {
      if (sk && sk.active) sk.end('interrupt');
    }
  };

  const applyHpRatioCut = (targetRatio) => {
    if (!unit.alive || st.reborn) return;
    if (targetRatio <= 0) {
      // Wait for at least 1 Form 1 Unto My Last Breath cast before dropping into Form 2
      if (!st.form2 && (st.f1Casts < 1 || st.phase === 'air')) {
        st.pendingDropTo0 = true;
        if (!st.f1Done && st.f1Casts < 1) { st.f1Done = true; st.pendingS3++; }
        return;
      }
      if (!st.form2) { startReborn(); return; }
      return;
    }
    if (unit.hpRatio <= targetRatio + 1e-9) return;
    const want = Math.max(1, Math.floor(unit.s.maxHp * targetRatio));
    const delta = Math.max(0, unit.hp - want);
    if (delta > 0) battle.dealHPLose({ source: null, target: unit, amount: delta, silent: true, noHitLimit: true });
    checkHpThresholds();
  };

  const checkHpThresholds = () => {
    if (!unit.alive || st.reborn) return;
    const hr = unit.hpRatio;
    if (!st.form2) {
      if (!st.f1Done && hr <= 0.5 + 1e-9) { st.f1Done = true; st.pendingS3++; }
    } else {
      const thresholds = [0.7, 0.4, 0.1];
      for (let i = 0; i < 3; i++) {
        if (!st.f2Done[i] && hr <= thresholds[i] + 1e-9) { st.f2Done[i] = true; st.pendingS3++; }
      }
    }
  };

  const startReborn = () => {
    if (!unit.alive || st.form2 || st.reborn) return;
    st.reborn = true;
    st.phase = 'reborn';
    st.rebornLeft = REBORN.dur;
    stats.form2At = battle.time;
    unit.hp = Math.max(1, Math.min(unit.hp, 1));
    interruptActiveSkills();
    if (s1 && s1.active) s1.end('reborn');
    battle.removeBuff(unit, 'skh:bornWeak');
    battle.releaseBlocked(unit);
    battle.addBuff(unit, {
      key: 'skh:reborn',
      persist: true,
      allowDead: true,
      flags: { invulnerable: true, untargetable: true, noBlock: true, disarm: true, noMove: true },
    });
    battle.fx('steamKnight', { id: unit.id, kind: 'reborn', x: unit.x, y: unit.y, dur: REBORN.dur });
  };

  const finishReborn = () => {
    if (!unit.alive || !st.reborn) return;
    st.reborn = false;
    st.form2 = true;
    st.phase = 'fight';
    battle.removeBuff(unit, 'skh:reborn');
    clearForm();
    battle.fx('steamKnight', { id: unit.id, kind: 'form2', x: unit.x, y: unit.y });
    battle.fx('steamKnight', { id: unit.id, kind: 'boost', x: unit.x, y: unit.y, dur: REBORN.inv });
    st.boostHoldUntil = Math.max(st.boostHoldUntil, battle.time + CLIP.boostLen);
    unit.markDirty();
    unit.hp = unit.s.maxHp;
    unit.mem.tempImmune = CTRL_IMMUNE;
    battle.addBuff(unit, {
      key: 'skh:form2',
      persist: true,
      allowDead: true,
      mods: {
        moveFlat: REBORN.moveFlat,
        aspd: REBORN.aspd,
        dmgTakenMul: REBORN.dmgTakenMul,
        defFlat: REBORN.defFlat,
        resFlat: REBORN.resFlat,
      },
    });
    battle.addBuff(unit, { key: 'skh:rebornInv', duration: REBORN.inv, allowDead: true, flags: { invulnerable: true } });
    // #144: Unto My Last Breath triggers immediately after entering Second Form
    st.pendingS3++;
    // Flush any Form 2 timed HP cuts queued while reviving
    if (st.pendingF2Cuts.length) {
      const cuts = st.pendingF2Cuts.splice(0);
      for (const r of cuts) applyHpRatioCut(r);
    }
    checkHpThresholds();
    syncTrail();
  };

  const pickLeapSpot = (overcharged) => {
    const foes = battle.enemies.filter((e) => e.alive && !e.hidden && !e.isFlying && canTargetEnemy(unit, e, GROUND_PROFILE));
    if (!foes.length) return null;
    const rad = overcharged ? LEAP.rewardRadius : LEAP.plainRadius;
    let best = null;
    let bestScore = -1;
    const R = battle.rect;
    for (let r = R.r0; r <= R.r1; r++) {
      for (let c = R.c0; c <= R.c1; c++) {
        if (!landable(battle, r, c) || !inSoloHalf(c)) continue;
        const occ = battle._occ[r * COLS + c];
        if ((occ && occ.alive && occ !== unit) || battle.downOn(r, c)) continue;
        let cnt = 0;
        for (const e of foes) {
          const dx = e.x - c;
          const dy = e.y - r;
          if (dx * dx + dy * dy <= rad * rad + 1e-6) cnt += e.isBoss ? 5 : 1;
        }
        if (cnt > bestScore) { bestScore = cnt; best = [r, c]; }
      }
    }
    return best;
  };

  const pickChargeTarget = () => {
    const foes = battle.enemies.filter((e) => e.alive && !e.hidden && !e.isFlying && canTargetEnemy(unit, e, GROUND_PROFILE));
    if (!foes.length) return null;
    const r0 = Math.round(unit.y);
    const c0 = Math.round(unit.x);
    let best = null;
    let bestKey = -1;
    for (const e of foes) {
      if (!inSoloHalf(Math.round(e.x))) continue;
      if (!clearWalkLine(unit.x, unit.y, e.x, e.y) && !battle.grid.findPath(r0, c0, Math.round(e.y), Math.round(e.x))) continue;
      const dist = hypot(e.x - unit.x, e.y - unit.y);
      const score = (e.isBoss ? 1000 : e.def?.rank === 'ELITE' ? 200 : 50) + dist;
      if (score > bestKey) { bestKey = score; best = e; }
    }
    return best;
  };

  const startChargeImpact = (d) => {
    const t = d.target;
    const run = [d.dir[0], d.dir[1]];
    const hitList = [...new Set([t, ...d.dragged].filter((e) => e && e.alive))];
    battle.fx('steamKnight', { id: unit.id, kind: 'impact', x: t ? t.x : unit.x, y: t ? t.y : unit.y, target: t?.id, tiles: d.travelled, dr: run[0], dc: run[1] });
    for (const e of d.dragged) {
      if (e && e.alive && e !== t) battle.fx('steamKnight', { id: unit.id, kind: 'dragHit', x: e.x, y: e.y, target: e.id });
    }
    const force = CHARGE.pushForce + st.shiftForce;
    for (const e of hitList) {
      if (battle._displaceable(e)) battle.push(e, force, { from: unit, dir: { x: run[1], y: run[0] }, fixed: true });
      const dealt = battle.dealDamage({
        source: unit,
        target: e,
        amount: unit.s.atk * CHARGE.atkScale,
        type: 'phys',
        isSkill: true,
        tags: ['steamKnight', 'skh:charge'],
      });
      recordDmg('charge', dealt);
    }
    // Combo: Vina Victoria shockwave (force 6 away from blue box + cleanse allies)
    if (combos.vina) {
      const ends = homeEnds(battle);
      let sx = run[1];
      let sy = run[0];
      if (ends.length) {
        const [hr, hc] = ends[0];
        const ax = unit.x - hc;
        const ay = unit.y - hr;
        const al = hypot(ax, ay);
        if (al > 0.05) {
          // If charge vector heads toward the blue box (dot < 0), redirect shockwave away from blue box
          if (sx * ax + sy * ay < 0) { sx = ax / al; sy = ay / al; }
        }
      }
      for (const e of battle.enemies) {
        if (!e.alive || e.hidden || e.isFlying || !battle._displaceable(e)) continue;
        const dist = hypot(e.x - unit.x, e.y - unit.y);
        if (dist <= CHARGE.shockwaveRadius + 1e-6) {
          battle.push(e, CHARGE.pushForce, { from: unit, dir: { x: sx, y: sy }, fixed: true });
        }
      }
      for (const a of battle.units) {
        if (a.side === 'ally' && a.ownerId === pid && a.alive && a.deployed) cleanseAbnormal(battle, a);
      }
    }
    if (s5.active) {
      battle.removeBuff(unit, 'skh:dashNoBlock');
      st.phase = 'blow';
      d.blowLeft = Math.max(0.1, CLIP.blowLen - Math.min(CLIP.blowHit, (st.t - (d.clipAt ?? st.t)) + (d.lead || 0)));
      s5.timeLeft = d.blowLeft + TICK;
    }
  };

  // ---- 6 independent SkillRuntimes
  const autoDef = (id, name) => ({ id, name, skillType: 'AUTO' });

  // S1: Pneumatic Pressurization (45 cost / 25 init / 15 s fixed / control immunity / no self-stun)
  s1 = new SkillRuntime(battle, unit, autoDef('skh_pressurization', 'Pneumatic Pressurization'), {
    id: 'skh_pressurization',
    name: 'Pneumatic Pressurization',
    kind: 'duration',
    duration: PRESSURIZE.duration,
    spType: 'time',
    spCost: PRESSURIZE.spCost,
    initSp: PRESSURIZE.initSp,
    trigger: 'SP_FULL',
    slotIndex: 0,
    canActivate: () => !st.form2 && !st.reborn && st.phase !== 'air' && st.phase !== 'leap',
    onStart() {
      stats.casts.s1++;
      battle.removeBuff(unit, 'skh:bornWeak');
      unit.mem.tempImmune = CTRL_IMMUNE;
      battle.addBuff(unit, {
        key: 'skh:boost',
        allowDead: true,
        refresh: 'replace',
        mods: { moveFlat: PRESSURIZE.moveFlat, aspd: PRESSURIZE.aspd, dmgTakenMul: PRESSURIZE.dmgTakenMul },
      });
      battle.fx('steamKnight', { id: unit.id, kind: 'boost', x: unit.x, y: unit.y, dur: PRESSURIZE.duration });
      st.boostHoldUntil = Math.max(st.boostHoldUntil, battle.time + CLIP.boostLen);
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:boost');
      battle.fx('steamKnight', { id: unit.id, kind: 'vent', x: unit.x, y: unit.y });
      if (!st.form2) unit.mem.tempImmune = null;
    },
  });

  // S2: Furious Defense (Zantetsuken: offensive recovery 4 SP, 3 × 125% Phys single target, ASPD-scaled)
  s2 = new SkillRuntime(battle, unit, autoDef('skh_furious_defense', 'Furious Defense'), {
    id: 'skh_furious_defense',
    name: 'Furious Defense',
    kind: 'duration',
    duration: maxScaledDur(ZAN.duration),
    spType: 'attack',
    spCost: ZAN.spCost,
    initSp: 0,
    trigger: 'SP_FULL',
    slotIndex: 1,
    suppressUnitState: true,
    canActivate: () => !busy() && !!pickMeleeTarget(),
    onStart() {
      stats.casts.s2++;
      st.phase = 'zan';
      st.t = 0;
      st.animT = 0;
      st.zanTarget = pickMeleeTarget();
      st.zanBlew = false;
      st.zanStruck = false;
      battle.addBuff(unit, { key: 'skh:zanDisarm', allowDead: true, flags: { disarm: true } });
      const r = aspdRate();
      phaseFx('skStance', { dur: CLIP.stanceBeginLen / r });
      battle.fx('steamKnight', {
        id: unit.id,
        kind: 'pileStance',
        x: unit.x,
        y: unit.y,
        castDur: ZAN.duration / r,
        windup: CLIP.stanceBeginLen / r,
        from: 0,
        thrust: 0,
        ...(r > 1 ? { drawScale: r } : {}),
      });
      battle.after(2.5 / r, () => {
        if (unit.alive && st.phase === 'zan' && !st.zanBlew) battle.fx('steamKnight', { id: unit.id, kind: 'zanHold', x: unit.x, y: unit.y });
      }, { owner: unit });
      syncTimeLeft(s2, ZAN.duration);
    },
    onTick({ dt }) {
      if (st.phase !== 'zan') return;
      if (!unit.canAct) { s2.end('interrupt'); return; }
      const r = aspdRate();
      st.animT += dt * r;
      if (!st.zanBlew) {
        const faceTgt = st.zanTarget?.alive && !st.zanTarget.hidden ? st.zanTarget : pickMeleeTarget();
        if (faceTgt) faceBy(faceTgt.x - unit.x);
      }
      if (!st.zanBlew && st.animT >= CLIP.stanceBeginLen - 1e-9) {
        st.zanBlew = true;
        phaseFx('skBlow', { dur: CLIP.blowLen / r, lead: 0 });
      }
      if (!st.zanStruck && st.animT >= ZAN.strikeAt - 1e-9) {
        st.zanStruck = true;
        const tgt = st.zanTarget?.alive && !st.zanTarget.hidden ? st.zanTarget : pickMeleeTarget();
        battle.fx('steamKnight', { id: unit.id, kind: 'zanHit', x: tgt ? tgt.x : unit.x, y: tgt ? tgt.y : unit.y, target: tgt?.id, dr: st.dir[0], dc: st.dir[1] });
        if (tgt) {
          faceBy(tgt.x - unit.x);
          for (let i = 0; i < ZAN.times && tgt.alive; i++) {
            const dealt = battle.dealDamage({
              source: unit,
              target: tgt,
              amount: unit.s.atk * ZAN.atkScale,
              type: 'phys',
              isSkill: true,
              tags: ['steamKnight', 'skh:zan'],
            });
            recordDmg('zan', dealt);
          }
        }
      }
      if (st.animT >= ZAN.duration - 1e-9) { s2.end('duration'); return; }
      syncTimeLeft(s2, ZAN.duration);
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:zanDisarm');
      battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
      st.zanTarget = null;
      if (st.phase === 'zan') { st.phase = 'fight'; clearForm(); }
    },
  });

  // S3: Unto My Last Breath (0 SP special trigger on HP threshold / fatal invariant, ASPD-scaled)
  s3 = new SkillRuntime(battle, unit, autoDef('skh_last_breath', 'Unto My Last Breath'), {
    id: 'skh_last_breath',
    name: 'Unto My Last Breath',
    kind: 'duration',
    duration: maxScaledDur(LAST_BREATH.duration),
    spType: 'time',
    spCost: 0,
    initSp: 0,
    rearmOnEnd: true,
    trigger: 'SP_FULL',
    slotIndex: 2,
    suppressUnitState: true,
    canActivate: () => st.pendingS3 > 0 && !st.reborn && st.phase !== 'air',
    onStart() {
      interruptActiveSkills();
      st.pendingS3--;
      stats.casts.s3++;
      st.totalS3Casts++;
      if (!st.form2) st.f1Casts++; else st.f2Casts++;
      st.phase = 'air';
      st.t = 0;
      st.animT = 0;
      battle.releaseBlocked(unit);
      battle.addBuff(unit, {
        key: 'skh:air',
        allowDead: true,
        flags: { untargetable: true, invulnerable: true, noBlock: true, disarm: true, noMove: true },
      });

      // Charge Charge Forth (S5) immediately to full if enabled
      if (s5 && !s5.disabled) s5.gainSp(s5.spCost, 'skill', false, { ignoreLock: true });

      // Trigger Reforge at the 1st cast (always), 2nd cast (6+ Vic), or every cast (9+ Vic)
      if (st.totalS3Casts === 1 || (st.vicCount >= 6 && st.totalS3Casts === 2) || st.vicCount >= 9) {
        runReforge();
      }
      syncReforgeInfo();

      // Lock 1 (Form 1) or 2 (Form 2) distinct highest-MaxHP targets for 3x3 barrage zones
      const foes = battle.enemies.filter((e) => e.alive && !e.hidden && canTargetEnemy(unit, e, AIR_PROFILE));
      foes.sort((a, b) => (b.s.maxHp - a.s.maxHp) || (a.id - b.id));
      const zones = foes.slice(0, st.form2 ? 2 : 1).map((e) => [Math.round(e.y), Math.round(e.x)]);
      st.airZones = zones;
      const perZone = LAST_BREATH.missilesPerZone + Math.floor(st.extraMissiles / Math.max(1, zones.length));
      const rem = st.extraMissiles % Math.max(1, zones.length);
      const sched = [];
      zones.forEach((z, zi) => {
        const n = perZone + (zi < rem ? 1 : 0);
        const step = Math.min(LAST_BREATH.cadence, 5.5 / Math.max(1, n));
        for (let k = 0; k < n; k++) sched.push({ at: LAST_BREATH.firstShotAt + k * step, zr: z[0], zc: z[1] });
      });
      sched.sort((a, b) => a.at - b.at);
      st.airSchedule = sched;
      st.airFired = 0;
      st.airShotShown = 0;
      st.airLandShown = false;
      st.airTouchShown = false;
      const r = aspdRate();
      const leapUp = CLIP.leapUpLen / r;
      const landIn = Math.max(0.1, (LAST_BREATH.duration - CLIP.landLen) / r);
      phaseFx('skLeapUp', { dur: leapUp });
      battle.fx('steamKnight', {
        id: unit.id,
        kind: 'leapUp',
        x: unit.x,
        y: unit.y,
        ranged: 'air',
        castDur: landIn + CLIP.landTouch / r,
        landIn,
        zone: zones.map(([zr, zc]) => ({ r: zr, c: zc })),
        targets: zones.map(([zr, zc]) => ({ x: zc, y: zr })),
      });
      syncTimeLeft(s3, LAST_BREATH.duration);
    },
    onTick({ dt }) {
      if (st.phase !== 'air') return;
      const r = aspdRate();
      st.animT += dt * r;
      // loop-cap: airShotShown reaches airSchedule.length
      while (st.airShotShown < st.airSchedule.length && st.animT >= st.airSchedule[st.airShotShown].at - 0.4 * r - 1e-9) {
        const idx = st.airShotShown++;
        const shot = st.airSchedule[idx];
        let pick = null;
        for (const e of battle.enemies) {
          if (!e.alive || e.hidden || !canTargetEnemy(unit, e, AIR_PROFILE)) continue;
          if (Math.abs(Math.round(e.y) - shot.zr) <= 1 && Math.abs(Math.round(e.x) - shot.zc) <= 1) {
            if (!pick || e.hpRatio > pick.hpRatio + 1e-9 || (Math.abs(e.hpRatio - pick.hpRatio) <= 1e-9 && e.id < pick.id)) pick = e;
          }
        }
        if (pick) battle.fx('steamKnight', { id: unit.id, kind: 'airShot', x: unit.x, y: unit.y, shot: idx, targets: [pick.id], fall: 0.4, look: MISSILE_LOOK, fx: MISSILE_FX });
      }
      // loop-cap: airFired reaches airSchedule.length
      while (st.airFired < st.airSchedule.length && st.animT >= st.airSchedule[st.airFired].at - 1e-9) {
        const shot = st.airSchedule[st.airFired++];
        let pick = null;
        for (const e of battle.enemies) {
          if (!e.alive || e.hidden || !canTargetEnemy(unit, e, AIR_PROFILE)) continue;
          if (Math.abs(Math.round(e.y) - shot.zr) <= 1 && Math.abs(Math.round(e.x) - shot.zc) <= 1) {
            if (!pick || e.hpRatio > pick.hpRatio + 1e-9 || (Math.abs(e.hpRatio - pick.hpRatio) <= 1e-9 && e.id < pick.id)) pick = e;
          }
        }
        if (pick) fireMissile(pick);
      }
      if (!st.airLandShown && st.animT >= LAST_BREATH.duration - CLIP.landLen - 1e-9) {
        st.airLandShown = true;
        phaseFx('skDrop', { dur: CLIP.landLen / r });
        battle.fx('steamKnight', { id: unit.id, kind: 'landing', x: unit.x, y: unit.y, leap: true });
      }
      if (!st.airTouchShown && st.animT >= LAST_BREATH.duration - CLIP.landLen + CLIP.landTouch - 1e-9) {
        st.airTouchShown = true;
        battle.fx('steamKnight', { id: unit.id, kind: 'touchdown', x: unit.x, y: unit.y, r: LEAP.plainRadius });
      }
      if (st.animT >= LAST_BREATH.duration - 1e-9) { s3.end('duration'); return; }
      syncTimeLeft(s3, LAST_BREATH.duration);
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:air');
      st.airSchedule = [];
      if (st.phase === 'air') { st.phase = 'fight'; clearForm(); }
      if (st.pendingDropTo0 && !st.form2 && st.f1Casts >= 1) {
        st.pendingDropTo0 = false;
        startReborn();
      }
    },
  });

  // S4: Tactical Leap (50 SP / 100 Overcharge, ASPD-scaled)
  s4 = new SkillRuntime(battle, unit, autoDef('skh_tactical_leap', 'Tactical Leap'), {
    id: 'skh_tactical_leap',
    name: 'Tactical Leap',
    kind: 'duration',
    duration: maxScaledDur(LEAP.duration),
    spType: 'time',
    spCost: LEAP.spCost,
    overchargeCost: LEAP.overchargeCost,
    initSp: 0,
    trigger: 'SP_FULL',
    slotIndex: 3,
    suppressUnitState: true,
    canActivate: () => !busy() && !!pickLeapSpot(s4.overcharged),
    onStart({ overcharged }) {
      stats.casts.s4++;
      if (overcharged) stats.casts.s4Over++;
      st.phase = 'leap';
      st.t = 0;
      st.animT = 0;
      st.leapOver = !!overcharged;
      st.leapDropShown = false;
      st.leapLanded = false;
      st.leapSpot = pickLeapSpot(!!overcharged);
      battle.releaseBlocked(unit);
      battle.addBuff(unit, {
        key: 'skh:leapAir',
        allowDead: true,
        flags: { untargetable: true, invulnerable: true, noBlock: true, disarm: true, noMove: true },
      });
      const r = aspdRate();
      const tx = st.leapSpot ? st.leapSpot[1] : unit.x;
      const ty = st.leapSpot ? st.leapSpot[0] : unit.y;
      phaseFx('skLeapUp', { dur: CLIP.leapUpLen / r });
      battle.fx('steamKnight', {
        id: unit.id,
        kind: 'leapUp',
        x: unit.x,
        y: unit.y,
        reward: st.leapOver,
        why: st.leapOver ? 'full' : 'need',
        castDur: LEAP.landAt / r,
        landIn: Math.max(0.1, (LEAP.landAt - CLIP.landTouch) / r),
        targets: [{ x: tx, y: ty }],
      });
      syncTimeLeft(s4, LEAP.duration);
    },
    onTick({ dt }) {
      if (st.phase !== 'leap') return;
      const r = aspdRate();
      st.animT += dt * r;
      if (!st.leapDropShown && st.animT >= LEAP.landAt - CLIP.landTouch - 1e-9) {
        st.leapDropShown = true;
        if (st.leapSpot) {
          unit.y = st.leapSpot[0];
          unit.x = st.leapSpot[1];
          refreshKeys();
        }
        phaseFx('skDrop', { dur: CLIP.landLen / r });
        battle.fx('steamKnight', {
          id: unit.id,
          kind: 'landing',
          x: unit.x,
          y: unit.y,
          leap: true,
        });
      }
      if (!st.leapLanded && st.animT >= LEAP.landAt - 1e-9) {
        st.leapLanded = true;
        battle.fx('steamKnight', {
          id: unit.id,
          kind: 'touchdown',
          x: unit.x,
          y: unit.y,
          reward: st.leapOver,
          r: st.leapOver ? LEAP.rewardRadius : LEAP.plainRadius,
        });
        const rad = st.leapOver ? LEAP.rewardRadius : LEAP.plainRadius;
        const dmgScale = st.leapOver ? 2.0 : 1.0;
        const force = st.leapOver ? 0 : -1;
        for (const e of battle.enemies) {
          if (!e.alive || e.hidden || e.isFlying || !canTargetEnemy(unit, e, GROUND_PROFILE)) continue;
          const dx = e.x - unit.x;
          const dy = e.y - unit.y;
          if (dx * dx + dy * dy > rad * rad + 1e-6) continue;
          const dealt = battle.dealDamage({
            source: unit,
            target: e,
            amount: unit.s.atk * dmgScale,
            type: 'phys',
            isSkill: true,
            tags: ['steamKnight', 'skh:leap'],
          });
          recordDmg('leap', dealt);
          if (e.alive && battle._displaceable(e)) {
            const d = hypot(dx, dy);
            const pushDir = d > 0.05 ? { x: dx / d, y: dy / d } : { x: st.dir[1], y: st.dir[0] };
            battle.push(e, force, { from: unit, dir: pushDir, fixed: true });
          }
        }
        if (st.leapOver) {
          battle.addBuff(unit, { key: 'skh:overdrive', duration: LEAP.overdriveDur, allowDead: true, refresh: 'replace', mods: { aspd: LEAP.overdriveAspd } });
          battle.fx('steamKnight', { id: unit.id, kind: 'overdrive', x: unit.x, y: unit.y, dur: LEAP.overdriveDur });
        }
      }
      if (st.animT >= LEAP.duration - 1e-9) { s4.end('duration'); return; }
      syncTimeLeft(s4, LEAP.duration);
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:leapAir');
      if (st.phase === 'leap') { st.phase = 'fight'; clearForm(); }
    },
  });

  // S5: Breakthrough Charge / Charge Forth (50 SP auto recovery; 500% ATK Phys + Force 6, ASPD-scaled windup)
  const chargeEnabled = (opts.vicModB && vicCount >= 6) || !!combos.vina;
  s5 = new SkillRuntime(battle, unit, autoDef('skh_charge_forth', 'Charge Forth'), {
    id: 'skh_charge_forth',
    name: 'Charge Forth',
    kind: 'duration',
    duration: maxScaledDur(CHARGE.windup) + CHARGE.maxDuration,
    spType: 'time',
    spCost: CHARGE.spCost,
    initSp: 0,
    disabled: !chargeEnabled,
    trigger: 'SP_FULL',
    slotIndex: 4,
    suppressUnitState: true,
    canActivate: () => chargeEnabled && !busy() && !!pickChargeTarget(),
    onStart() {
      const target = pickChargeTarget();
      if (!target) { s5.end('noTarget'); return; }
      stats.casts.s5++;
      st.phase = 'stance';
      st.t = 0;
      st.animT = 0;
      st.dash = {
        target,
        dir: [st.dir[0], st.dir[1]],
        travelled: 0,
        form: 'skBlow',
        dragged: [],
        shoved: new Set(),
      };
      battle.addBuff(unit, { key: 'skh:chargeDisarm', allowDead: true, flags: { disarm: true } });
      const r = aspdRate();
      const windup = CHARGE.windup / r;
      phaseFx('skStance', { dur: windup });
      battle.fx('steamKnight', { id: unit.id, kind: 'stance', x: unit.x, y: unit.y, castDur: windup + CLIP.blowLen, boostIn: windup, dr: st.dir[0], dc: st.dir[1] });
      battle.after(2.5 / r, () => {
        if (unit.alive && st.phase === 'stance') battle.fx('steamKnight', { id: unit.id, kind: 'zanHold', x: unit.x, y: unit.y });
      }, { owner: unit });
      syncTimeLeft(s5, CHARGE.windup);
    },
    onTick({ dt }) {
      if (!st.dash) return;
      if (st.phase === 'blow') {
        st.dash.blowLeft -= dt;
        if (st.dash.blowLeft <= 1e-9) s5.end('done');
        return;
      }
      if (st.phase === 'stance') {
        if (!unit.canAct) { s5.end('interrupt'); return; }
        const faceTgt = st.dash.target?.alive && !st.dash.target.hidden ? st.dash.target : pickChargeTarget();
        if (faceTgt) faceBy(faceTgt.x - unit.x);
        st.animT += dt * aspdRate();
        if (st.animT >= CHARGE.windup - 1e-9) {
          const tgt = st.dash.target?.alive && !st.dash.target.hidden ? st.dash.target : pickChargeTarget();
          if (!tgt) { s5.end('noTarget'); return; }
          const dx = tgt.x - unit.x;
          const dy = tgt.y - unit.y;
          const d = hypot(dx, dy);
          const dir = d > 1e-6 ? [dy / d, dx / d] : [st.dir[0], st.dir[1]];
          faceBy(dir[1]);
          st.dash.target = tgt;
          st.dash.dir = dir;
          st.phase = 'dash';
          st.t = 0;
          s5.timeLeft = CHARGE.maxDuration;
          const held = unit.blocking.slice();
          battle.releaseBlocked(unit);
          battle.addBuff(unit, { key: 'skh:dashNoBlock', allowDead: true, flags: { noBlock: true } });
          for (const e of held) if (e !== tgt && e.alive && battle._displaceable(e)) st.dash.dragged.push(e);
          const run = Math.max(0, d - 1.0) / CHARGE.dashSpeed;
          const lead = Math.max(0, CLIP.blowHit - run);
          st.dash.lead = lead;
          st.dash.clipAt = st.t;
          const pathCharge = !clearWalkLine(unit.x, unit.y, tgt.x, tgt.y);
          phaseFx(st.dash.form, { dur: CLIP.blowLen, lead });
          battle.fx('steamKnight', { id: unit.id, kind: 'dashStart', x: unit.x, y: unit.y, target: tgt.id, dr: dir[0], dc: dir[1], ...(pathCharge ? { path: true } : {}) });
        } else {
          syncTimeLeft(s5, CHARGE.windup);
        }
        return;
      }
      if (st.phase === 'dash') {
        if (!unit.canAct) { s5.end('interrupt'); return; }
        const d = st.dash;
        let t = d.target;
        if (!t || !t.alive || t.hidden || !canTargetEnemy(unit, t, GROUND_PROFILE)) {
          t = pickChargeTarget();
          if (!t) { startChargeImpact(d); return; }
          d.target = t;
          d.dragged = d.dragged.filter((e) => e !== t);
          const distToNew = hypot(t.x - unit.x, t.y - unit.y);
          const lead = Math.max(0, CLIP.blowHit - Math.max(0, distToNew - 1.0) / CHARGE.dashSpeed);
          if (Math.abs(lead - (st.t - (d.clipAt ?? st.t) + (d.lead || 0))) > 0.05) {
            d.form = d.form === 'skBlow' ? 'skBlowAgain' : 'skBlow';
            d.lead = lead;
            d.clipAt = st.t;
            phaseFx(d.form, { dur: CLIP.blowLen, lead });
          }
          battle.fx('steamKnight', { id: unit.id, kind: 'retarget', x: unit.x, y: unit.y, target: t.id });
        }
        const distToTarget = hypot(t.x - unit.x, t.y - unit.y);
        if (distToTarget <= 1.0 + 1e-6) {
          startChargeImpact(d);
          return;
        }
        let aimX = t.x;
        let aimY = t.y;
        if (!clearWalkLine(unit.x, unit.y, t.x, t.y)) {
          const path = battle.grid.findPath(Math.round(unit.y), Math.round(unit.x), Math.round(t.y), Math.round(t.x));
          const wp = path && path.length >= 2 ? path[1] : null;
          if (!wp || !walkableTile(wp[0], wp[1])) { startChargeImpact(d); return; }
          aimX = wp[1];
          aimY = wp[0];
        }
        const dx = aimX - unit.x;
        const dy = aimY - unit.y;
        const dist = hypot(dx, dy);
        if (!(dist > 1e-6)) { startChargeImpact(d); return; }
        const prevDir = d.dir;
        d.dir = [dy / dist, dx / dist];
        if (Math.abs(d.dir[0] - prevDir[0]) > 1e-4 || Math.abs(d.dir[1] - prevDir[1]) > 1e-4) {
          battle.fx('steamKnight', { id: unit.id, kind: 'dashTurn', x: unit.x, y: unit.y, dr: d.dir[0], dc: d.dir[1] });
        }
        faceBy(d.dir[1]);
        const mv = Math.min(CHARGE.dashSpeed * dt, distToTarget, dist);
        const ny = unit.y + d.dir[0] * mv;
        const nx = unit.x + d.dir[1] * mv;
        const nr = Math.round(ny);
        const nc = Math.round(nx);
        if (!walkableTile(nr, nc)) {
          startChargeImpact(d);
          return;
        }
        d.travelled += mv;
        unit.y = ny;
        unit.x = nx;
        refreshKeys();

        // Carry dragged enemies and shove bystanders
        for (let i = d.dragged.length - 1; i >= 0; i--) {
          const e = d.dragged[i];
          if (!e.alive || e.hidden) { d.dragged.splice(i, 1); continue; }
          let ey = e.y + d.dir[0] * mv;
          let ex = e.x + d.dir[1] * mv;
          if (!walkableTile(Math.round(ey), Math.round(ex))) {
            if (Math.abs(d.dir[0]) < 1e-4) ey = Math.max(unit.y - 0.45, Math.min(unit.y + 0.45, ey));
            else ex = Math.max(unit.x - 0.45, Math.min(unit.x + 0.45, ex));
          }
          if (walkableTile(Math.round(ey), Math.round(ex))) {
            e.y = ey;
            e.x = ex;
            if (e.route) e.route.pts = null;
            e.moving = false;
            battle._unbalance(e, 2 * TICK);
          }
        }
        const cap = Math.max(0, Math.floor(num(unit.s.blockCnt, 0)));
        for (const e of battle.enemies) {
          if (!e.alive || e.hidden || e.isFlying || e === t || d.dragged.includes(e) || d.shoved.has(e)) continue;
          const al = (e.y - unit.y) * d.dir[0] + (e.x - unit.x) * d.dir[1];
          const off = (e.y - unit.y) * d.dir[1] - (e.x - unit.x) * d.dir[0];
          if (al < -0.5 || al > 1.0 || Math.abs(off) > 1.0) continue;
          if (battle._displaceable(e) && off * off < BODY_R2 && d.dragged.length < cap) {
            d.dragged.push(e);
            d.shoved.add(e);
            battle._unblock(e);
            battle._unbalance(e, 2 * TICK);
            battle.fx('steamKnight', { id: unit.id, kind: 'drag', x: e.x, y: e.y, target: e.id });
            continue;
          }
          d.shoved.add(e);
          const sideDmg = battle.dealDamage({
            source: unit,
            target: e,
            amount: unit.s.atk * CHARGE.sideDmgScale,
            type: 'phys',
            isSkill: true,
            tags: ['steamKnight', 'skh:side'],
          });
          recordDmg('side', sideDmg);
          if (e.alive && battle._displaceable(e)) {
            const side = off >= 0 ? 1 : -1;
            battle.displace(e, { x: -d.dir[0] * side, y: d.dir[1] * side }, CHARGE.sideShoveDist, { dur: 0.3 });
            battle.fx('steamKnight', { id: unit.id, kind: 'shove', x: e.x, y: e.y, target: e.id, dr: d.dir[0], dc: d.dir[1] });
          }
        }
      }
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:chargeDisarm');
      battle.removeBuff(unit, 'skh:dashNoBlock');
      battle.fx('steamKnight', { id: unit.id, kind: 'bunkerEnd', x: unit.x, y: unit.y });
      st.dash = null;
      if (st.phase === 'stance' || st.phase === 'dash' || st.phase === 'blow') { st.phase = 'fight'; clearForm(); }
    },
  });

  // S6: Artillery (60 SP auto recovery, 0 init; 5 spread shells reusing Unto My Last Breath missile properties, ASPD-scaled)
  s6 = new SkillRuntime(battle, unit, autoDef('skh_artillery', 'Artillery'), {
    id: 'skh_artillery',
    name: 'Artillery',
    kind: 'duration',
    duration: maxScaledDur(ARTY_END),
    spType: 'time',
    spCost: ARTY.spCost,
    initSp: ARTY.initSp,
    trigger: 'SP_FULL',
    slotIndex: 5,
    suppressUnitState: true,
    canActivate: () => !busy() && shellFoes().length > 0,
    onStart() {
      const foes = shellFoes();
      if (!foes.length) { s6.end('noTarget'); return; }
      faceBy(foes[0].x - unit.x);
      stats.casts.s6++;
      st.phase = 'arty';
      st.t = 0;
      st.animT = 0;
      st.artyShots = 0;
      st.artyIncoming = new Map();
      battle.addBuff(unit, { key: 'skh:artyDisarm', allowDead: true, flags: { disarm: true, noMove: true } });
      const r = aspdRate();
      phaseFx('skArty', { dur: ARTY.len / r });
      battle.fx('steamKnight', { id: unit.id, kind: 'arty', x: unit.x, y: unit.y, castDur: ARTY_END / r });
      syncTimeLeft(s6, ARTY_END);
    },
    onTick({ dt }) {
      if (st.phase !== 'arty') return;
      if (!unit.canAct) { s6.end('interrupt'); return; }
      const rate = aspdRate();
      st.animT += dt * rate;
      // loop-cap: artyShots reaches ARTY.shots
      while (st.artyShots < ARTY.shots && st.animT >= ARTY.first + st.artyShots * ARTY.every - 1e-9) {
        const foes = shellFoes();
        if (!foes.length) { st.artyShots++; continue; }
        const incoming = st.artyIncoming;
        const rank = new Map(foes.map((e, j) => [e, j]));
        const coming = foes.filter((e) => (incoming.get(e) || 0) > 0);
        const far = new Map(foes.map((e) => [e, nearest2(e, coming.filter((c) => c !== e))]));
        const pick = foes.slice().sort((a, b) => (incoming.get(a) || 0) - (incoming.get(b) || 0)
          || (far.get(b) === far.get(a) ? 0 : far.get(b) > far.get(a) ? 1 : -1)
          || rank.get(a) - rank.get(b))[0];
        if (pick) {
          incoming.set(pick, (incoming.get(pick) || 0) + 1);
          const fall = Math.max(TICK, (ARTY.fall + (ARTY.shots - 1) * ARTY.every) / rate);
          battle.fx('steamKnight', {
            id: unit.id,
            kind: 'artyShot',
            x: unit.x,
            y: unit.y,
            shot: st.artyShots,
            targets: [pick.id],
            fall,
            gap: ARTY.every / rate,
            size: SHELL_SIZE_UP,
            sizeDown: SHELL_SIZE_DOWN,
            shell: SHELL_LOOK,
          });
          battle.after(fall, () => {
            incoming.set(pick, Math.max(0, (incoming.get(pick) || 0) - 1));
            if (!unit.alive) return;
            const e = (pick.alive && !pick.hidden && canTargetEnemy(unit, pick, AIR_PROFILE)) ? pick : shellFoes()[0];
            if (e) fireMissile(e, null, 'arty');
          }, { owner: unit });
        }
        st.artyShots++;
      }
      if (st.animT >= ARTY_END - 1e-9) { s6.end('duration'); return; }
      syncTimeLeft(s6, ARTY_END);
    },
    onEnd() {
      battle.removeBuff(unit, 'skh:artyDisarm');
      st.artyIncoming = null;
      if (st.phase === 'arty') { st.phase = 'fight'; clearForm(); }
    },
  });

  unit.skill = s1;
  unit.extraSkills = [s2, s3, s4, s5, s6];
  unit.mem.steamKnight = true;
  unit.mem.publishFacing = true;
  unit.mem.swiftEligible = true;
  unit.mem.skHybridStats = stats;
  unit.mem.skHybrid = {
    stats,
    state: st,
    vicModB: !!opts.vicModB,
    updateVictoriaScale,
    fireMissile,
  };

  // Combat & death/threshold hooks
  battle.on('damaged', (c) => {
    if (c.target === unit && unit.alive) checkHpThresholds();
  }, { owner: unit });

  battle.on('hit', (c) => {
    if (c.source !== unit || !c.target || c.target.side !== 'enemy' || !c.target.alive) return;
    const dType = c.dmg?.type;
    // Burning Hammer on-hit Burn elemental damage (includes attack & skill hits)
    if (st.burnRatio > 0 && dType !== 'element' && !c.dmg?.tags?.includes('skh:burn') && !c.dmg?.tags?.includes('skh:dual')) {
      battle.dealElementDamage({
        source: unit,
        credit: unit,
        target: c.target,
        element: 'burn',
        amount: unit.s.atk * st.burnRatio,
        tags: ['steamKnight', 'skh:burn'],
      });
    }
    // 9+ Victoria: all Physical or Arts damage turns into Physical + Arts of the same raw amount
    if (st.vicCount >= 9 && (dType === 'phys' || dType === 'arts') && !c.dmg?.tags?.includes('skh:dual') && c.dmg?.amount > 0) {
      const other = dType === 'phys' ? 'arts' : 'phys';
      const dualDealt = battle.dealDamage({
        source: unit,
        credit: unit,
        target: c.target,
        amount: c.dmg.amount,
        type: other,
        isSkill: !!c.dmg.isSkill,
        isAttack: !!c.dmg.isAttack,
        mul: c.dmg.mul ?? 1,
        defIgnorePct: c.dmg.defIgnorePct || 0,
        defIgnoreFlat: c.dmg.defIgnoreFlat || 0,
        resIgnorePct: c.dmg.resIgnorePct || 0,
        resIgnoreFlat: c.dmg.resIgnoreFlat || 0,
        tags: ['steamKnight', 'skh:dual'],
      });
      recordDmg('dual', dualDealt);
    }
  }, { owner: unit, priority: -50 });

  battle.on('damageApplied', (c) => {
    if (c.credit !== unit || !c.dmg) return;
    if (c.dmg.isAttack && !c.dmg.tags?.includes('skh:dual')) recordDmg('attack', c.amount);
  }, { owner: unit });

  battle.on('fatal', (c) => {
    if (c.unit !== unit || c.prevented) return;
    if (!st.form2) {
      c.prevented = true;
      unit.hp = Math.max(1, Math.min(1, unit.s.maxHp));
      if (st.f1Casts < 1) {
        stats.immortalSaves++;
        if (!st.f1Done) { st.f1Done = true; st.pendingS3++; }
      } else {
        startReborn();
      }
      return;
    }
    if (st.f2Casts < 4) {
      c.prevented = true;
      unit.hp = Math.max(1, Math.min(1, unit.s.maxHp));
      stats.immortalSaves++;
      for (let i = 0; i < 3; i++) {
        if (!st.f2Done[i]) { st.f2Done[i] = true; st.pendingS3++; }
      }
      if (st.pendingS3 <= 0 && st.phase !== 'air') st.pendingS3++;
    }
  }, { owner: unit, priority: 100 });

  battle.on('death', (c) => {
    if (c.unit === unit) stats.diedAt = battle.time;
  }, { owner: unit });

  const tlRef = Number.isFinite(battle.timeLimit) && battle.timeLimit > 0 ? battle.timeLimit : BOSS_TIMELIMIT_FALLBACK;

  // Tick loop: timed HP cuts, reborn wait, contact block & free-roaming walk
  battle.on('tick', ({ dt }) => {
    if (!unit.alive || !unit.deployed) return;
    st.t += dt;

    // loop-cap: cutsApplied reaches HP_CUTS_PCT.length
    while (st.cutsApplied < HP_CUTS_PCT.length && battle.time >= HP_CUTS_PCT[st.cutsApplied].at * tlRef - 1e-9) {
      const cut = HP_CUTS_PCT[st.cutsApplied++];
      if ((st.reborn || !st.form2) && cut.at >= 0.48) {
        st.pendingF2Cuts.push(cut.ratio);
      } else {
        applyHpRatioCut(cut.ratio);
      }
    }

    if (st.phase === 'reborn') {
      st.rebornLeft -= dt;
      if (st.rebornLeft <= 1e-9) finishReborn();
      return;
    }

    unit.moving = false;
    contactBlock();
    syncTrail();

    if (battle.time < st.entranceHoldUntil - 1e-9 || battle.time < st.boostHoldUntil - 1e-9) return;
    if (st.phase !== 'fight' || !unit.canAct || unit.s.flags.noMove) return;
    if (unit.cast || battle.time < swingEnd() - 1e-9) return;
    if (unit.blocking.some((e) => e.alive)) return;
    const inRange = reachableGroundFoes();
    if (inRange.length > 0) {
      faceBy(inRange[0].x - unit.x);
      return;
    }
    // Walk toward closest live ground enemy (leaders prioritized when blocking none)
    let tgt = null;
    let bestD = Infinity;
    for (const e of battle.enemies) {
      if (!e.alive || e.hidden || e.isFlying || !canTargetEnemy(unit, e, GROUND_PROFILE)) continue;
      if (!inSoloHalf(Math.round(e.x))) continue;
      const d = hypot(e.x - unit.x, e.y - unit.y) * (e.isBoss ? 0.5 : 1);
      if (d < bestD) { bestD = d; tgt = e; }
    }
    let goal = tgt ? [Math.round(tgt.y), Math.round(tgt.x)] : null;
    if (!goal) {
      ensurePatrol();
      if (st.patrolPts?.length) {
        const pt = st.patrolPts[st.patrolIdx % st.patrolPts.length];
        if (hypot(pt[1] - unit.x, pt[0] - unit.y) < 0.35 && st.patrolPts.length > 1) {
          st.patrolIdx = (st.patrolIdx + 1) % st.patrolPts.length;
        }
        goal = st.patrolPts[st.patrolIdx];
      } else if (st.idlePost?.length === 2 && hypot(st.idlePost[1] - unit.x, st.idlePost[0] - unit.y) > 0.2) {
        goal = st.idlePost;
      }
    }
    if (!goal) return;
    const path = battle.grid.findPath(Math.round(unit.y), Math.round(unit.x), goal[0], goal[1]);
    const next = path && path.length >= 2 ? path[1] : (walkableTile(goal[0], goal[1]) ? goal : null);
    if (!next || !walkableTile(next[0], next[1])) return;
    const dx = next[1] - unit.x;
    const dy = next[0] - unit.y;
    const d = hypot(dx, dy);
    if (!(d > 1e-6)) return;
    const spd = Math.max(0.05, unit.s.moveSpeed * MOVE_SCALE);
    const step = Math.min(d, spd * dt);
    unit.moving = true;
    faceBy(dx);
    unit.x += (dx / d) * step;
    unit.y += (dy / d) * step;
    refreshKeys();
  }, { owner: unit });

  syncReforgeInfo();
  // Deploy triggers initial reset cleanly on extraSkills when spawnToken runs
  battle.on('deploy', (c) => {
    if (c.unit !== unit) return;
    refreshKeys();
    contactBlock();
    syncTrail();
    playEntrance();
  }, { owner: unit });
}
