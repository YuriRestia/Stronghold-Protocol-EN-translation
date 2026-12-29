// server/match/botPrtsOdds.js — PRTS's bounty kill odds: the chance her board as it stands kills one enemy of a bounty
// card, for the bounty pick (the registry's bountyKillChance point).
//
// An exact copy of the legacy bot's bountyKillChance (bot.js) for the PRTS split (package 1b), with private copies of
// the helpers it leans on (unitOf, routeCoverage, dpsVs) and of the two constants it reads (LAYOUT_PARAMS,
// BOUNTY_KILL), so legacy's tunables never reach it. The field model, attack ranges and the exposure sum are neutral
// utilities still imported from bot.js (package 3a moves them to botShared.js). Not wired yet: nothing calls it until
// package 1c. Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { airflowAtkMul, effDps, fieldModel, rangeRec, rangeTiles } from './bot.js';
import { basePositionClass, parseKey, pieceDir } from './board.js';
import { isFlyKey } from './waves.js';
import { mitigate } from '../sim/attack.js';
import { ASPD_MIN } from '../sim/constants.js';
import { HOVER_KEYS } from '../sim/content/enemies.js';

/** Exposure (× HP) a bounty enemy needs for a 63 % kill chance [src: server/match/bot.js:490 BOUNTY_KILL = 2]. */
const BOUNTY_KILL = 2;

/** The exposure model's parameters, upstream's values [src: server/match/bot.js:1616 LAYOUT_PARAMS]. */
const LAYOUT_PARAMS = Object.freeze({ hold: 4, kill: 1.5, secondHold: 0.5, healHold: 0.5, roadPenalty: 0.15, spread: 99 });

/** Crowd multiplier of the area dealers [src: server/match/bot.js:1540 CROWD]. */
const CROWD = Object.freeze({ phalanx: 2, blastcaster: 2, splashcaster: 1.3, aoesniper: 1.3, bombarder: 1.3, chain: 1.4 });

/** Hovering enemies count as flyers [src: server/match/bot.js:557 HOVER]. */
const HOVER = new Set(HOVER_KEYS);

/** The kill chance without enemy data or routes [src: server/match/bot.js:462, 471]. */
const NO_DATA_CHANCE = 0.5;

/** A healer record [src: server/match/bot.js:553]. */
function isHealer(c) {
  return !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
}

/** A blocker record [src: server/match/bot.js:555]. */
function isBlocker(c) {
  return !!c && basePositionClass(c) === 'melee' && (c.stats?.blockCnt ?? 1) > 0 && c.attackKind !== 'none';
}

/** A record that hits flyers [src: server/match/bot.js:558]. */
function hitsFly(c) {
  return !!c && !!c.canHitFly && !isHealer(c) && c.attackKind !== 'none';
}

/** Damage per second of a record against one enemy's DEF / RES [src: server/match/bot.js:1553-1559 dpsVs]. */
function dpsVs(rec, def, res, atk = rec?.stats?.atk || 0) {
  const st = rec && rec.stats;
  if (!st || isHealer(rec)) return 0;
  const interval = Math.max(0.2, (st.bat || 1) * 100 / Math.max(ASPD_MIN, st.aspd || 100));
  const d = (mitigate(atk, rec.dmgType === 'arts' ? 'arts' : 'phys', { def, res }) / interval) * (CROWD[rec.subProfessionId] ?? 1);
  return rec.attackKind === 'none' ? d * 0.4 : d;
}

/** One deployed unit of the exposure model [src: server/match/bot.js:1719-1726 unitOf]. */
function unitOf(rec, key, r, c, dir = 'RIGHT', model = null) {
  const block = isBlocker(rec) ? Math.max(1, rec.stats?.blockCnt ?? 1) : 0;
  const atkMul = airflowAtkMul(model, key, dir);
  return {
    rec,
    key,
    dir,
    dps: effDps(model, rec) * atkMul,
    atkMul,
    air: hitsFly(rec),
    ground: rec.attackKind !== 'heal' && !isHealer(rec),
    block,
    heal: isHealer(rec),
    cover: new Set(rangeTiles(rec, r, c, dir)),
  };
}

/**
 * The board's coverage per tile: summed ground / air DPS (`dpsOf(u)`), the healers covering it and the summed blockCnt
 * of blockers standing on it [src: server/match/bot.js:1624-1640 routeCoverage].
 */
function routeCoverage(units, dpsOf) {
  const cover = new Map();
  const healCover = new Map();
  const blockAt = new Map();
  for (const u of units) {
    const v = dpsOf(u);
    for (const k of u.cover) {
      const e = cover.get(k) || { g: 0, a: 0 };
      if (u.ground) e.g += v;
      if (u.air) e.a += v;
      cover.set(k, e);
      if (u.heal) healCover.set(k, (healCover.get(k) || 0) + 1);
    }
    if (u.block > 0) blockAt.set(u.key, (blockAt.get(u.key) || 0) + u.block);
  }
  return { cover, healCover, blockAt };
}

/**
 * Walk-through exposure sum that `BOUNTY_KILL = 2` is calibrated against (exact match to upstream
 * `routeExposureTiles` [src: server/match/bot.js:1649-1664]), kept local to avoid importing the legacy helper.
 */
function bountyRouteExposureTiles(route, cover, healCover, blockAt, p) {
  let exp = 0;
  let lastBlock = -Infinity;
  for (let i = 0; i < route.tiles.length; i++) {
    const k = route.tiles[i];
    let t = route.tileTime + (i < 2 && route.dwell ? route.dwell : 0);
    if (!route.fly && blockAt.has(k)) {
      const fresh = i - lastBlock >= p.spread;
      t += p.hold * blockAt.get(k) * (fresh ? 1 : p.secondHold) * (1 + p.healHold * Math.min(2, healCover.get(k) || 0));
      lastBlock = i;
    }
    const c = cover.get(k);
    if (c) exp += t * (route.fly ? c.a : c.g);
  }
  return exp;
}

/**
 * Chance that the seat's own board as it stands kills one enemy of a bounty card (the 机变 draft comes before the
 * prep), legacy's bountyKillChance [src: server/match/bot.js:459-487]: the exposure model for that single enemy, its HP
 * × the round's multiplier against the sum over the tiles of its route (the busiest route of its kind: flyers the
 * flying routes, else the ground ones) of the time it spends there × the DPS of every deployed unit covering the tile
 * against its DEF / RES (flyers anti-air only), with the hold / second hold / heal hold blocker model. 0.5 without data.
 * @param {object} m the match
 * @param {object} ps the seat
 * @param {{ enemyKey: string }} card a bounty card
 * @returns {number} a chance in 0..1
 */
export function prtsBountyKillChance(m, ps, card) {
  const gd = ps?.gd || m.gd;
  const e = card && gd.enemy(card.enemyKey);
  if (!e || !e.stats) return NO_DATA_CHANCE;
  const model = fieldModel(m, ps);
  const sc = gd.enemyScale(m.round);
  const hp = Math.max(1, (e.stats.maxHp || 1000) * sc.hpMul);
  const def = e.stats.def || 0;
  const res = e.stats.res || 0;
  const fly = isFlyKey(gd, card.enemyKey) || HOVER.has(card.enemyKey);
  const same = model.routes.filter((r) => !!r.fly === fly);
  const pool = same.length ? same : model.routes;
  if (!pool.length) return NO_DATA_CHANCE;
  const route = pool.reduce((a, b) => (b.n > a.n ? b : a));
  const speed = Math.max(0.05, (e.stats.moveSpeed || 1) * sc.speedMul);
  const tileTime = Math.max(0.4, Math.min(6, 1 / (speed * 0.5)));
  const units = [];
  for (const [k, piece] of ps.board) {
    const rec = piece.kind === 'token' ? gd.token(piece.id) : rangeRec(ps, gd.chess(piece.id));
    if (!rec) continue;
    const [r, c] = parseKey(k);
    const u = unitOf(rec, k, r, c, pieceDir(piece), model);
    u.vs = dpsVs(rec, def, res) * u.atkMul;
    units.push(u);
  }
  const { cover, healCover, blockAt } = routeCoverage(units, (u) => u.vs);
  const exp = bountyRouteExposureTiles({ ...route, tileTime }, cover, healCover, blockAt, LAYOUT_PARAMS);
  return 1 - Math.exp(-exp / (BOUNTY_KILL * hp));
}
