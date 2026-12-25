// (fork) rlbot #197: deterministic, browser-safe battle feature extractor (board + spatial placement + wave).
// Works identically on live Match GameData (`gd.chess(id)` / `gd.enemy(key)`) and offline `{ chess, enemies }` objects.

import { rotateOffset, mirrorDir } from '../../sim/dir.js';
import { BOSS_ROW_OFFSET, COLS } from '../../sim/constants.js';

export const SURROGATE_FEATURE_VERSION = 2;

const PROFESSIONS = ['PIONEER', 'WARRIOR', 'TANK', 'SNIPER', 'CASTER', 'MEDIC', 'SUPPORT', 'SPECIAL'];

export const SURROGATE_FEATURE_NAMES = Object.freeze([
  'round', 'isBoss', 'isHidden', 'isUnite', 'seats', 'timeLimit',
  'nUnits', 'sumTier', 'maxTier', 'sumTier2', 'nGolden', 'nItems',
  'sumAtkDps', 'sumHp', 'sumDef', 'nFlyHit', 'nArts', 'nMelee', 'nRanged', 'nBlocker', 'nHealer',
  ...PROFESSIONS.map((p) => `p_${p}`),
  'bondsActive', 'bondTierSum', 'bondLayers', 'maxBondLayers',
  // Spatial placement features so layout changes directly affect surrogate scores
  'routeCoverDps', 'routeCoverAntiAir', 'roadBlockers', 'roadBlockCap', 'healerCoverBlockers',
  'rangedHighGround', 'meleeOnRoad', 'spreadRow', 'spreadCol', 'avgCol', 'facingRightShare', 'rangeOverlapOnRoute',
  // Enemy wave features
  'eCount', 'eHp', 'eAtk', 'eDefW', 'eResW', 'eFly', 'eElite', 'eBoss', 'eMaxHp', 'eSpeed', 'atkPerEHp', 'bossPoolHpNorm',
]);

const getChess = (gd, id) => {
  if (!gd || !id) return null;
  return typeof gd.chess === 'function' ? gd.chess(id) : gd.chess?.[id] ?? null;
};

const getEnemy = (gd, key) => {
  if (!gd || !key) return null;
  return typeof gd.enemy === 'function' ? gd.enemy(key) : gd.enemies?.[key] ?? null;
};

const getStage = (gd, id) => {
  if (!gd || !id) return null;
  return typeof gd.stage === 'function' ? gd.stage(id) : gd.stages?.[id] ?? null;
};

const pointRC = (pt) => {
  if (Array.isArray(pt) && pt.length >= 2) {
    const r = Number(pt[0]);
    const c = Number(pt[1]);
    return Number.isInteger(r) && Number.isInteger(c) ? [r, c] : null;
  }
  if (pt && typeof pt === 'object') {
    if (Array.isArray(pt.pos)) return pointRC(pt.pos);
    const r = Number(pt.row ?? pt.r);
    const c = Number(pt.col ?? pt.c);
    return Number.isInteger(r) && Number.isInteger(c) ? [r, c] : null;
  }
  return null;
};

const traceLine = (pts) => {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [r0, c0] = pts[i];
    const [r1, c1] = pts[i + 1];
    const steps = Math.max(Math.abs(r1 - r0), Math.abs(c1 - c0), 1);
    for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
      out.push([Math.round(r0 + ((r1 - r0) * s) / steps), Math.round(c0 + ((c1 - c0) * s) / steps)]);
    }
  }
  return out;
};

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Extract a fixed-length feature vector of length `SURROGATE_FEATURE_NAMES.length` for one player seat's board in `spec`.
 * @param {object} spec BattleSpec / candidateOpts
 * @param {object} pl `spec.players[i]`
 * @param {object} gd GameData or `{ chess, enemies }`
 * @returns {number[]}
 */
export function extractBattleFeatures(spec, pl, gd) {
  const f = new Array(SURROGATE_FEATURE_NAMES.length).fill(0);
  const idx = Object.fromEntries(SURROGATE_FEATURE_NAMES.map((n, i) => [n, i]));
  const set = (name, val) => { f[idx[name]] = Number.isFinite(val) ? val : 0; };
  const add = (name, val) => { if (Number.isFinite(val)) f[idx[name]] += val; };

  const kind = spec.kind || 'normal';
  set('round', spec.round || 0);
  set('isBoss', kind === 'boss' ? 1 : 0);
  set('isHidden', kind === 'hidden' ? 1 : 0);
  set('isUnite', kind === 'unite' ? 1 : 0);
  set('seats', Array.isArray(spec.players) ? spec.players.length : 1);
  set('timeLimit', Number.isFinite(spec.timeLimit) ? spec.timeLimit : 150);

  // Collect ground & fly route tile sets
  const stage = getStage(gd, spec.stageId);
  const gpaths = (stage && (stage.groundPathsWithDevices || stage.groundPaths)) || {};
  const roadTiles = new Set();
  const flyTiles = new Set();
  for (const rt of spec.routes || []) {
    if (!rt) continue;
    const isFly = !!(rt.fly || rt.motion === 'FLY' || rt.mode === 'AIR');
    const target = isFly ? flyTiles : roadTiles;
    const explicit = rt.waypoints || rt.tiles || rt.path;
    if (Array.isArray(explicit) && explicit.length) {
      for (const pt of explicit) {
        const rc = pointRC(pt);
        if (rc) target.add(`${rc[0]},${rc[1]}`);
      }
      continue;
    }
    const start = pointRC(rt.start);
    const end = pointRC(rt.end);
    if (!start || !end) continue;
    const cps = Array.isArray(rt.checkpoints) ? rt.checkpoints.map(pointRC).filter(Boolean) : [];
    let pts;
    if (isFly) {
      pts = traceLine([start, ...cps, end]);
    } else {
      const fullKey = `${start[0]},${start[1]}->${end[0]},${end[1]}`;
      if (!cps.length && Array.isArray(gpaths[fullKey])) {
        pts = gpaths[fullKey];
      } else {
        const legs = [start, ...cps, end];
        pts = [];
        for (let i = 0; i + 1 < legs.length; i++) {
          const a = legs[i];
          const b = legs[i + 1];
          const legKey = `${a[0]},${a[1]}->${b[0]},${b[1]}`;
          const seg = Array.isArray(gpaths[legKey]) ? gpaths[legKey] : traceLine([a, b]);
          for (let j = i === 0 ? 0 : 1; j < seg.length; j++) pts.push(seg[j]);
        }
      }
    }
    const limit = pts.length > 1 ? pts.length - 1 : pts.length;
    for (let i = 0; i < limit; i++) {
      const pt = pts[i];
      if (Array.isArray(pt) && Number.isInteger(pt[0]) && Number.isInteger(pt[1])) target.add(`${pt[0]},${pt[1]}`);
    }
  }

  const bossLike = kind === 'boss' || kind === 'hidden';
  const mirror = !!(pl?.mirror || (bossLike && pl?.side === 'R'));
  const colOffset = Number(pl?.colOffset) || 0;
  const rowOffset = pl?.rowOffset != null ? Number(pl.rowOffset) : null;

  const units = (pl?.units || []).filter((u) => !u.kind || u.kind === 'chess');
  const unitInfos = [];
  let sumRow = 0;
  let sumCol = 0;
  let facingRight = 0;

  for (const u of units) {
    const rec = getChess(gd, u.chessId || u.id);
    if (!rec) continue;
    const s = rec.stats || {};
    const t = rec.tier || 1;
    const golden = !!rec.isGolden;
    const gMul = golden ? 1.6 : 1;
    const dps = ((s.atk || 0) * gMul) / Math.max(0.3, s.bat || s.baseAttackTime || 1);
    const hp = (s.maxHp || 0) * gMul;
    const def = s.def || 0;
    const isHeal = rec.dmgType === 'heal' || rec.attackKind === 'heal';
    const isMelee = rec.position === 'MELEE' || rec.position === 0;
    const isBlocker = isMelee && (s.blockCnt ?? 1) > 0 && rec.attackKind !== 'none';
    const hitsFly = !!rec.canHitFly && !isHeal && rec.attackKind !== 'none';

    add('nUnits', 1);
    add('sumTier', t);
    set('maxTier', Math.max(f[idx.maxTier], t));
    add('sumTier2', t * t);
    if (golden) add('nGolden', 1);
    add('nItems', (u.items || []).length);
    add('sumAtkDps', dps);
    add('sumHp', hp);
    add('sumDef', def);
    if (hitsFly) add('nFlyHit', 1);
    if (rec.dmgType === 'arts' || rec.dmgType === 'ARTS' || rec.dmgType === 'magic') add('nArts', 1);
    if (isMelee) add('nMelee', 1);
    else add('nRanged', 1);
    if (isBlocker) add('nBlocker', 1);
    if (isHeal) add('nHealer', 1);
    if (PROFESSIONS.includes(rec.profession)) add(`p_${rec.profession}`, 1);

    const rawR = u.row ?? 0;
    const rawC = u.col ?? 0;
    const rawDir = u.dir || 'RIGHT';
    sumRow += rawR;
    sumCol += rawC;
    if (rawDir === 'RIGHT') facingRight += 1;

    const row = u.abs ? rawR : (rowOffset != null ? rawR + rowOffset : (bossLike && rawR >= 7 ? rawR + BOSS_ROW_OFFSET : rawR));
    const col = u.abs ? rawC : (mirror ? (rawC <= 10 ? (COLS - 1) - rawC : rawC) : rawC + colOffset);
    const fDir = mirror && !u.abs ? mirrorDir(rawDir) : rawDir;

    const tileKey = `${row},${col}`;
    const onRoad = roadTiles.has(tileKey);
    if (isBlocker && onRoad) {
      add('roadBlockers', 1);
      add('roadBlockCap', s.blockCnt ?? 1);
    }
    if (isMelee && onRoad) add('meleeOnRoad', 1);
    const glyph = stage?.rows?.[row]?.[col];
    const tileMeta = glyph != null ? stage?.tiles?.[glyph] : null;
    const isHigh = tileMeta ? tileMeta.height === 'HIGH' : !onRoad;
    if (!isMelee && isHigh) add('rangedHighGround', 1);

    const grid = Array.isArray(rec.rangeGrid) && rec.rangeGrid.length ? rec.rangeGrid : [[0, 0], [0, 1]];
    const covered = new Set();
    for (const [dr, dc] of grid) {
      const [rr, cc] = rotateOffset(dr, dc, fDir);
      covered.add(`${row + rr},${col + cc}`);
    }
    unitInfos.push({ row: rawR, col: rawC, tileKey, dps, hitsFly, isHeal, isBlocker, covered });
  }

  const nU = f[idx.nUnits];
  if (nU > 0) {
    const meanR = sumRow / nU;
    const meanC = sumCol / nU;
    set('avgCol', meanC);
    set('facingRightShare', facingRight / nU);
    let varR = 0;
    let varC = 0;
    for (const u of unitInfos) {
      varR += (u.row - meanR) * (u.row - meanR);
      varC += (u.col - meanC) * (u.col - meanC);
    }
    set('spreadRow', Math.sqrt(varR / nU));
    set('spreadCol', Math.sqrt(varC / nU));
  }

  // Spatial coverage of road & blockers
  const blockerTiles = new Set(unitInfos.filter((u) => u.isBlocker).map((u) => u.tileKey));
  const roadHits = new Map();
  for (const u of unitInfos) {
    if (!u.isHeal) {
      let coversRoad = 0;
      for (const tk of u.covered) {
        if (roadTiles.has(tk)) {
          coversRoad++;
          roadHits.set(tk, (roadHits.get(tk) || 0) + 1);
        }
      }
      if (coversRoad > 0) {
        add('routeCoverDps', u.dps * Math.min(4, coversRoad));
        if (u.hitsFly) add('routeCoverAntiAir', u.dps * Math.min(4, coversRoad));
      } else if (u.hitsFly) {
        for (const tk of u.covered) {
          if (flyTiles.has(tk)) {
            add('routeCoverAntiAir', u.dps);
            break;
          }
        }
      }
    } else {
      for (const bt of blockerTiles) {
        if (u.covered.has(bt)) {
          add('healerCoverBlockers', 1);
          break;
        }
      }
    }
  }
  let overlapSum = 0;
  for (const cnt of roadHits.values()) if (cnt >= 2) overlapSum += cnt - 1;
  set('rangeOverlapOnRoute', overlapSum);

  // Bonds
  for (const b of Object.values(pl?.bonds || {})) {
    if (!b || !b.active) continue;
    add('bondsActive', 1);
    add('bondTierSum', b.tier || 0);
    add('bondLayers', b.layers || 0);
    set('maxBondLayers', Math.max(f[idx.maxBondLayers], b.layers || 0));
  }

  // Enemies
  let defW = 0;
  let resW = 0;
  for (const sp of spec.spawns || []) {
    if (sp.ownerPlayerId && pl?.playerId && sp.ownerPlayerId !== pl.playerId) continue;
    const e = getEnemy(gd, sp.enemyKey);
    const s = e?.stats || {};
    const n = sp.count || 1;
    const m = sp.mods || {};
    const hp = (s.maxHp || 0) * (m.hpMul || 1);
    add('eCount', n);
    add('eHp', hp * n);
    add('eAtk', (s.atk || 0) * (m.atkMul || 1) * n);
    defW += (s.def || 0) * hp * n;
    resW += (s.res || 0) * hp * n;
    if (sp.preview?.fly || s.motion === 'FLY') add('eFly', n);
    if (sp.preview?.elite || e?.rank === 'ELITE') add('eElite', n);
    if (sp.preview?.boss || e?.rank === 'BOSS') add('eBoss', n);
    set('eMaxHp', Math.max(f[idx.eMaxHp], hp));
    add('eSpeed', (s.moveSpeed || 1) * (m.speedMul || 1) * n);
  }
  const eHp = f[idx.eHp];
  const eCount = f[idx.eCount];
  if (eHp > 0) {
    set('eDefW', defW / eHp);
    set('eResW', resW / eHp);
    set('atkPerEHp', clamp((f[idx.sumAtkDps] / eHp) * 1000, 0, 100));
  }
  if (eCount > 0) set('eSpeed', f[idx.eSpeed] / eCount);
  const poolMax = spec.sharedBoss?.maxHp || spec.boss?.poolMax || 0;
  if (poolMax > 0) set('bossPoolHpNorm', poolMax / 1e6);

  return f;
}
