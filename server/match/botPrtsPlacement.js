// server/match/botPrtsPlacement.js — Native Map-Aware Placement & Bounded Rehearsal for PRTS:
// anti-air priority on flying waves, supported chokepoints, safe off-road medics,
// up to 8 high-contrast rehearsal candidates, and R14+R15 Hidden Core boss hunt.
// Pure ESM (browser Worker safe).

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import {
  airflowAtkMul,
  createRehearsalSteps,
  effDps,
  fieldModel,
  LAYOUT_PARAMS,
  LayoutPlan,
  LEGACY_PREP_ACTIONS,
  PLAN_DIRS,
  positionPlanSteps,
  rangeRec,
  rangeTiles,
  REHEARSAL_VARIANTS,
  runSteps,
} from './bot.js';
import {
  basePositionClass,
  FIELD,
  fieldTile,
  freeSlot,
  inField,
  legalTiles,
  ownerRangeKeys,
  parseDir,
  parseKey,
  placeClass,
  positionClass,
  tileKey,
} from './board.js';
import { computeBonds, pieceBonds, thresholdsOf } from './bondsMeta.js';
import { DIRS, frontOf } from '../sim/dir.js';
// (fork) 64: the most candidates one PRTS prep rehearses, live (pooled) or count-based (MatchCore botRehearsal)
import { pickOutcomes, POOL_MAX_CANDIDATES } from './botRehearsalPool.js';
import { nnueScoreBoard, nnueUnitPrior } from './botPrtsNnue.js';
import {
  gdOf,
  hasDuckLordLobby,
  hasTeamMedic,
  isHealerRec,
  isPrtsSecond,
  isTeamSustainRec,
  isUtilityHealerRec,
  ownedBandSummary,
  prtsState,
  tryAction,
} from './botPrtsMacro.js';
import { prtsDesignatedPolicy, prtsEffectivePolicy } from './botPrtsPolicy.js';
import {
  customKeepUids,
  deckCountingBonds,
  hasUnlockedEngine,
  HYPER_WARM_MIN_LP,
  isLastMatchRound,
  isSaleLocked,
  MOUNTAIN_BASE,
  prtsLpDanger,
  SANTALLA_BASE,
} from './botPrtsRoles.js';
import { classifyEngineRole, converterTargetBonds, hasEconObtainTrait, traitsOf } from './botPrtsTraits.js';
import { marginalCopierGainOverMatch } from './botPrtsValue.js';
import {
  buildContext,
  hitsFlyRec,
  isBlockerRec,
  makePrtsHandRoom,
  neededPrepEndCopiersOnFinalRound,
  prtsChooseLineup,
  prtsLineupScore,
} from './botPrtsEconomy.js';
import { prtsBossItemHunt, sustainNeedOf } from './botPrtsItems.js';
import { prtsHyperJudge, prtsJudgeOrder, prtsRehearsalLimits } from './botPrtsJudge.js';
import { prtsAnchorsQuiet, prtsMateMayLeak } from './botPrtsLeakSignal.js';
import { forkShadow } from './botPrtsPlanner.js';
import { prtsProbeCharge } from './botPrtsProbe.js';
import {
  enforceEngineLayout,
  engineFixedTiles,
  prtsEngineState,
  prtsEngineSync,
  tilesBeforeBandTile,
  traceEngine,
} from './botPrtsRetrigger.js';
import { adjacentStackAreaInfo, allianceRow, fieldControlSuppressorThreshold } from './botPrtsAllianceTable.js';
import { activeExitAlliance, defeatGains } from './botPrtsKnockouts.js';
import { neighbourStackTraits } from './botPrtsTraits.js';
import { prtsWaveRoutes, prtsWaveSummary, recRevealsStealth, tracePrtsWave } from './botPrtsWave.js';
import { devourOfLayout, devourSetup, devourUnits, devourWorth } from './botPrtsDevour.js';
import { prtsUnitRow } from './botPrtsUnitProfile.js';
import { MOVE_SCALE } from '../sim/constants.js';
import { compareRehearsalOutcomes, decidingKey, outcomeKeys, rankedOrder, RehearsalRun } from '../sim/rehearsal.js';
import { prtsTraceOf } from './botPrtsTrace.js';
import { prtsRouteExposureTiles, routeBlockWeights } from './botPrtsExposure.js';

const FA_BODY_WEIGHT = 0.005;
const FA_STRIKE_PAIR = 1;
const FA_STRIKE_SAFE = 0.5;
const STRIKE_DPS_FLOOR = 150;
const FA_FEED_PLANS = 2;

/** The boss-round wave of a player's group and its side ('L' | 'R'), or null (Match.bossGroupOf). */
function prtsBossWaveOf(m, ps) {
  const g = typeof m.bossGroupOf === 'function' ? m.bossGroupOf(ps) : null;
  return g && g.wave ? { wave: g.wave, side: g.side } : null;
}

/** True when the Final Assault leader of the seat's boss field has a blink skill in its data. */
function prtsLeaderBlinks(m, ps) {
  const g = prtsBossWaveOf(m, ps);
  const sp = g && Array.isArray(g.wave.spawns) ? g.wave.spawns.find((s) => s && s.tag === 'boss') : null;
  const er = sp ? gdOf(m, ps).enemy(sp.enemyKey) : null;
  return !!er && Array.isArray(er.skills) && er.skills.some((s) => s && s.prefabKey === 'blink');
}

/**
 * Native PRTS boss-round candidate: places blockers on consecutive melee tiles of the leader's route where it passes
 * most (its loop), facing the way it comes, and re-aims every other unit at those tiles. Ties keep `base`'s tile and
 * facing.
 */
function prtsLeaderChainPlan(m, ps, chosen, base) {
  if (m.wave || m.round !== m.gd.bossRound || !prtsBossWaveOf(m, ps) || !base) return null;
  const model = fieldModel(m, ps);
  const lead = model.routes.find((rt) => !rt.fly && rt.dwell > 0);
  if (!lead || lead.tiles.length < 2) return null;
  const pgd = gdOf(m, ps);
  const deployMap = ps.deployMap();
  const recs = new Map(chosen.map((p) => [
    p.uid,
    p.kind === 'chess' ? rangeRec(ps, pgd.chess(p.id)) : (p.kind === 'token' ? pgd.token(p.id) : null),
  ]));
  const classOf = (p) => (p.kind === 'chess' ? placeClass(ps, pgd.chess(p.id)) : positionClass(recs.get(p.uid)));
  const melee = new Set(legalTiles(deployMap, 'melee').map(([r, c]) => tileKey(r, c)));
  const visits = new Map();
  for (const k of lead.tiles) {
    visits.set(k, (visits.get(k) || 0) + 1);
  }
  const order = [];
  for (const k of lead.tiles) {
    if (melee.has(k) && !order.includes(k)) order.push(k);
  }
  const blockers = chosen.filter((p) => p.kind === 'chess' && isBlockerRec(recs.get(p.uid)) && classOf(p) !== 'ranged');
  const n = Math.min(blockers.length, order.length);
  if (!n) return null;
  let bestAt = 0;
  let best = -1;
  for (let i = 0; i + n <= order.length; i++) {
    const v = order.slice(i, i + n).reduce((s, k) => s + visits.get(k), 0);
    if (v > best) {
      best = v;
      bestAt = i;
    }
  }
  const chain = order.slice(bestAt, bestAt + n);
  const facing = (key) => {
    const i = lead.tiles.indexOf(key);
    const prev = lead.tiles[Math.max(0, i - 1)];
    const [r, c] = parseKey(key);
    const [pr, pc] = parseKey(prev);
    return pr > r ? 'UP' : pr < r ? 'DOWN' : pc < c ? 'LEFT' : 'RIGHT';
  };
  const plan = new LayoutPlan();
  const taken = new Set();
  const put = (p, key, dir) => {
    plan.set(p.uid, key);
    plan.dirs.set(p.uid, dir);
    taken.add(key);
  };
  blockers.slice(0, n).forEach((p, i) => put(p, chain[i], facing(chain[i])));
  const want = new Set(chain);
  for (const p of chosen) {
    if (plan.has(p.uid)) continue;
    const rec = recs.get(p.uid);
    let pick = null;
    let score = -1;
    if (rec) {
      for (const [r, c] of legalTiles(deployMap, classOf(p))) {
        const key = tileKey(r, c);
        if (taken.has(key)) continue;
        for (const dir of PLAN_DIRS) {
          const u = buildUnitSnapshot(rec, key, r, c, dir, model);
          const hit = [...u.cover].filter((k) => want.has(k)).length;
          const v = hit * 2 + (base.get(p.uid) === key && base.dirOf(p.uid) === dir ? 1 : 0);
          if (v > score) {
            score = v;
            pick = [key, dir];
          }
        }
      }
    }
    if (!pick) {
      const key = base.get(p.uid);
      if (!key || taken.has(key)) return null;
      pick = [key, base.dirOf(p.uid)];
    }
    put(p, pick[0], pick[1]);
  }
  return plan;
}

/**
 * Native PRTS hold candidates against a walking leader whose data includes a blink skill: places blockers (highest
 * block count first) packed or spaced near the leader route's dead-end checkpoint, then arranges the remaining units
 * with `prtsPlanLayoutSteps` targeting those tiles and their path neighbours.
 */
function* prtsLeaderHoldPlansSteps(m, ps, chosen) {
  if (m.wave || m.round !== m.gd.bossRound || !prtsLeaderBlinks(m, ps)) return [];
  const pgd = gdOf(m, ps);
  const model = fieldModel(m, ps);
  const lead = model.routes.find((rt) => !rt.fly && rt.lead);
  if (!lead || lead.tiles.length < 3) return [];
  const T = lead.tiles;
  const ends = [];
  for (let i = 1; i + 1 < T.length; i++) {
    if (T[i - 1] === T[i + 1] && !ends.includes(T[i])) ends.push(T[i]);
  }
  if (!ends.length) return [];
  const deployMap = ps.deployMap();
  const melee = new Set(legalTiles(deployMap, 'melee').map(([r, c]) => tileKey(r, c)));
  const recs = new Map(chosen.map((p) => [
    p.uid,
    p.kind === 'chess' ? rangeRec(ps, pgd.chess(p.id)) : (p.kind === 'token' ? pgd.token(p.id) : null),
  ]));
  const classOf = (p) => (p.kind === 'chess' ? placeClass(ps, pgd.chess(p.id)) : positionClass(recs.get(p.uid)));
  const blockCnt = (p) => recs.get(p.uid)?.stats?.blockCnt ?? 1;
  const blockers = chosen
    .filter((p) => p.kind === 'chess' && isBlockerRec(recs.get(p.uid)) && classOf(p) !== 'ranged')
    .sort((a, b) => blockCnt(b) - blockCnt(a) || a.uid - b.uid);
  if (!blockers.length) return [];
  const adj = new Map();
  for (let i = 0; i + 1 < T.length; i++) {
    if (T[i] === T[i + 1]) continue;
    if (!adj.has(T[i])) adj.set(T[i], new Set());
    if (!adj.has(T[i + 1])) adj.set(T[i + 1], new Set());
    adj.get(T[i]).add(T[i + 1]);
    adj.get(T[i + 1]).add(T[i]);
  }
  const dist = new Map([[ends[0], 0]]);
  const queue = [ends[0]];
  while (queue.length) { // loop-cap: the path's tiles
    const k = queue.shift();
    for (const n of adj.get(k) || []) {
      if (!dist.has(n)) {
        dist.set(n, dist.get(k) + 1);
        queue.push(n);
      }
    }
  }
  const near = [...dist.keys()]
    .filter((k) => melee.has(k))
    .sort((a, b) => dist.get(a) - dist.get(b) || T.indexOf(a) - T.indexOf(b));
  const facing = (key) => {
    const i = T.indexOf(key);
    const prev = T[Math.max(0, i - 1)];
    const [r, c] = parseKey(key);
    const [pr, pc] = parseKey(prev);
    return pr > r ? 'UP' : pr < r ? 'DOWN' : pc < c ? 'LEFT' : 'RIGHT';
  };
  const out = [];
  for (const spaced of [false, true]) {
    const chain = (spaced ? near.filter((k) => dist.get(k) % 2 === 0) : near).slice(0, blockers.length);
    if (!chain.length) continue;
    const plan = new LayoutPlan();
    blockers.slice(0, chain.length).forEach((p, i) => {
      plan.set(p.uid, chain[i]);
      plan.dirs.set(p.uid, facing(chain[i]));
    });
    const hold = new Set(chain);
    for (const k of chain) {
      for (const n of adj.get(k) || []) hold.add(n);
    }
    const sub = yield* prtsPlanLayoutSteps(
      m,
      ps,
      chosen.filter((p) => !plan.has(p.uid)),
      { ...LAYOUT_PARAMS, roadPenalty: 0, body: FA_BODY_WEIGHT, holdTiles: hold },
      { occupied: new Set(chain) },
    );
    for (const [uid, key] of sub) {
      plan.set(uid, key);
      plan.dirs.set(uid, sub.dirOf(uid));
    }
    out.push(plan);
  }
  return out;
}

/**
 * Native PRTS Final Assault feeding candidates: rates `plans` via `positionPlanSteps` (`feed: true, rate: true`),
 * rearranges the top two candidates for feed value, copies non-dir metadata, and deduplicates by `planSignature`.
 */
function* prtsDevourFeedSteps(m, ps, pieces, plans, ctx) {
  if (m.wave || m.round !== m.gd.bossRound) return [];
  const rated = [];
  for (const plan of plans) {
    const rate = yield* positionPlanSteps(m, ps, pieces, plan, ctx, { feed: true, rate: true });
    if (rate != null) rated.push({ plan, rate });
  }
  rated.sort((a, b) => b.rate - a.rate);
  const out = [];
  const seen = new Set();
  for (const { plan } of rated) {
    if (out.length >= FA_FEED_PLANS) break;
    const fed = yield* positionPlanSteps(m, ps, pieces, plan, ctx, { feed: true });
    if (!fed) continue;
    for (const k of Object.keys(plan)) {
      if (k !== 'dirs') fed[k] = plan[k];
    }
    const sig = planSignature(fed);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(fed);
  }
  return out;
}

function routeCoverage(units) {
  const cover = new Map();
  const healCover = new Map();
  const blockAt = new Map();
  for (const u of units) {
    if (u.block > 0) blockAt.set(u.key, (blockAt.get(u.key) || 0) + u.block);
    if (u.heal) {
      for (const k of u.cover) healCover.set(k, (healCover.get(k) || 0) + 1);
      continue;
    }
    if (!(u.dps > 0)) continue;
    for (const k of u.cover) {
      let c = cover.get(k);
      if (!c) {
        c = { g: 0, a: 0 };
        cover.set(k, c);
      }
      if (u.ground) c.g += u.dps;
      if (u.air) c.a += u.dps;
    }
  }
  return { cover, healCover, blockAt };
}

function supportedContactTile(model, units, key, self = null) {
  return (model.index.get(key) || []).every(([ri, i]) => {
    const rt = model.routes[ri];
    return rt.fly || units.some((ally) => ally !== self && ally.ground && ally.dps > 0
      && ally.cover.has(key) && ally.cover.has(rt.tiles[Math.max(0, i - 1)]));
  });
}

function walkRouteExposureTiles(route, cover, healCover, blockAt, p) {
  let exp = 0;
  let lastBlock = -Infinity;
  const tiles = route?.tiles || [];
  for (let i = 0; i < tiles.length; i++) {
    const k = tiles[i];
    let t = route.tileTime + (i < 2 && route.dwell ? route.dwell : 0);
    if (!route.fly && blockAt.has(k)) {
      const fresh = i - lastBlock >= p.spread;
      t += p.hold * blockAt.get(k) * (fresh ? 1 : p.secondHold)
        * (1 + p.healHold * Math.min(2, healCover.get(k) || 0));
      lastBlock = i;
    }
    const c = cover.get(k);
    if (c) exp += t * (route.fly ? c.a : c.g);
  }
  return exp;
}

function evalLayoutValue(model, units, params, { exposure = 'walk', routeWeights = null } = {}) {
  const { routes } = model;
  const { cover, healCover, blockAt } = routeCoverage(units);
  const useLay2 = exposure === 'lay2' || exposure === 'lay2-soft';
  const expParams = exposure === 'lay2-soft' ? { ...params, minRemaining: 0.25 } : params;
  let total = 0;

  for (let i = 0; i < routes.length; i++) {
    const rt = routes[i];
    let exp;
    if (useLay2) {
      const blockWeight = routeWeights?.get(i) ?? rt.blockWeight;
      const route = blockWeight != null && blockWeight !== rt.blockWeight ? { ...rt, blockWeight } : rt;
      exp = prtsRouteExposureTiles(route, cover, healCover, blockAt, expParams);
    } else {
      exp = walkRouteExposureTiles(rt, cover, healCover, blockAt, params);
    }
    total += rt.n * (1 - Math.exp(-exp / (params.kill * rt.hp)));
  }

  const lead = model.lead;
  const bodyTiles = params.holdTiles instanceof Set ? params.holdTiles : lead ? lead.tiles : null;
  if (bodyTiles && params.body > 0) {
    for (const u of units) {
      if (!u.ground || !(u.dps > 0)) continue;
      for (const k of u.cover) {
        if (bodyTiles.has(k)) {
          total += params.body * u.dps;
          break;
        }
      }
    }
  }

  const strike = lead?.strike;
  if (strike && params.strike > 0) {
    const floorDps = (u) => Math.max(u.dps, STRIKE_DPS_FLOOR);
    for (let i = 0; i < units.length; i++) {
      const [ri, ci] = parseKey(units[i].key);
      for (let j = i + 1; j < units.length; j++) {
        if (!strike.has(units[i].key) && !strike.has(units[j].key)) continue;
        const [rj, cj] = parseKey(units[j].key);
        if (Math.abs(ri - rj) + Math.abs(ci - cj) === 1) {
          total -= params.strike * FA_BODY_WEIGHT * (floorDps(units[i]) + floorDps(units[j])) / 2;
        }
      }
      if (params.strikeSafe > 0 && !units[i].block && strike.has(units[i].key)) {
        total -= params.strikeSafe * FA_BODY_WEIGHT * floorDps(units[i]);
      }
    }
  }

  for (const u of units) {
    if (!u.block && model.ground.has(u.key)) {
      total -= params.roadPenalty * model.ground.get(u.key).flow;
    }
  }
  if (params.sameColPenalty > 0) {
    const colCounts = new Map();
    for (const u of units) {
      const [, col] = parseKey(u.key);
      colCounts.set(col, (colCounts.get(col) || 0) + 1);
    }
    for (const cnt of colCounts.values()) {
      if (cnt > 1) total -= params.sameColPenalty * (cnt - 1);
    }
  }
  if (params.forwardColWeight > 0) {
    for (const u of units) {
      const [, col] = parseKey(u.key);
      if (col > 5) total += params.forwardColWeight * (u.block ? col - 5 : (col - 5) * 0.25);
    }
  }
  return total;
}

const coverSetMemo = new WeakMap();

/**
 * Cached Set of range tile keys for `(rec.rangeGrid, r, c, dir)`. Callers in this module only read `u.cover`;
 * records without an array `rangeGrid` fall back to an uncached Set.
 */
function coverSetOf(rec, r, c, dir) {
  const grid = rec?.rangeGrid;
  if (!Array.isArray(grid)) {
    return new Set(rangeTiles(rec, r, c, dir));
  }
  let byPose = coverSetMemo.get(grid);
  if (!byPose) {
    byPose = new Map();
    coverSetMemo.set(grid, byPose);
  }
  const poseKey = `${r},${c},${dir}`;
  let cov = byPose.get(poseKey);
  if (!cov) {
    cov = new Set(rangeTiles(rec, r, c, dir));
    byPose.set(poseKey, cov);
  }
  return cov;
}

function buildUnitSnapshot(rec, key, r, c, dir, model) {
  const block = isBlockerRec(rec) ? Math.max(1, rec.stats?.blockCnt ?? 1) : 0;
  const atkMul = airflowAtkMul(model, key, dir);
  return {
    rec,
    key,
    dir,
    dps: effDps(model, rec) * atkMul,
    atkMul,
    air: hitsFlyRec(rec),
    ground: rec.attackKind !== 'heal' && !isHealerRec(rec),
    block,
    heal: isHealerRec(rec),
    cover: coverSetOf(rec, r, c, dir),
  };
}

function planSignature(plan) {
  const dirs = plan?.dirs instanceof Map ? plan.dirs : null;
  return [...plan.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([uid, key]) => `${uid}@${key}:${dirs?.get(uid) ?? 'RIGHT'}`)
    .join(' ');
}

/**
 * Native PRTS map-aware placement planner:
 * 1) On flying waves, seeds top 1-2 anti-air dealers onto high-coverage flying tiles first.
 * 2) Places ground blockers on converged chokepoints, repairing unsupported 0-1 self-range guards.
 * 3) Places remaining damage dealers sorted by DIY/DPS onto prime choke & airflow tiles.
 * 4) Places healers last onto safe off-road tiles maximizing allied DPS coverage.
 */
export function* prtsPlanLayoutSteps(
  m,
  ps,
  pieces,
  params = LAYOUT_PARAMS,
  { occupied = new Set(), exposure = 'walk', seeded = [] } = {},
) {
  const gd = gdOf(m, ps);
  const model = fieldModel(m, ps, params.body > 0);
  const routeWeights = (exposure === 'lay2' || exposure === 'lay2-soft')
    ? routeBlockWeights(m, gd, model)
    : null;
  const evalOpts = { exposure, routeWeights };
  const map = ps.deployMap();
  const infectionTiles = infectionTilesOf(m, ps);
  const recCache = new Map();
  const recOf = (p) => {
    if (!recCache.has(p.uid)) {
      recCache.set(p.uid, p.kind === 'token' ? gd.token(p.id) : rangeRec(ps, gd.chess(p.id)));
    }
    return recCache.get(p.uid);
  };

  const flyCount = model.flyTotal || 0;
  const orderRank = (p) => {
    const r = recOf(p);
    if (isBlockerRec(r)) return 0;
    if (isHealerRec(r)) return 2;
    return 1;
  };

  const order = pieces.slice().sort((a, b) => {
    const ra = orderRank(a);
    const rb = orderRank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 1 && flyCount > 0) {
      const aaDiff = (hitsFlyRec(recOf(b)) ? 1 : 0) - (hitsFlyRec(recOf(a)) ? 1 : 0);
      if (aaDiff !== 0) return aaDiff;
    }
    const diyDiff = (gd.chess(b.id)?.diyFor ? 1 : 0) - (gd.chess(a.id)?.diyFor ? 1 : 0);
    if (ra === 1 && diyDiff !== 0) return diyDiff;
    const dpsDiff = effDps(model, recOf(b)) - effDps(model, recOf(a));
    if (Math.abs(dpsDiff) > 1e-6) return dpsDiff;
    if (!m.wave && isHealerRec(recOf(a))) {
      const rangeDiff = (recOf(b)?.rangeGrid?.length || 0) - (recOf(a)?.rangeGrid?.length || 0);
      if (rangeDiff !== 0) return rangeDiff;
    }
    return a.uid - b.uid;
  });

  const units = [];
  const taken = new Set(occupied);
  for (const entry of seeded) {
    if (!entry?.piece || !entry.key) continue;
    const { piece, key, dir } = entry;
    taken.add(key);
    const r0 = recOf(piece);
    const [r, c] = parseKey(key);
    if (r0 && Number.isFinite(r) && Number.isFinite(c)) {
      units.push(buildUnitSnapshot(r0, key, r, c, dir || 'RIGHT', model));
    }
  }
  const out = new LayoutPlan();

  for (const p of order) {
    const r0 = recOf(p);
    if (!r0) continue;

    const cls = p.kind === 'token' ? positionClass(r0) : placeClass(ps, gd.chess(p.id) || r0);
    const preferHigh = cls === 'all' && basePositionClass(r0) === 'melee';
    const preferRoad = isBlockerRec(r0) && r0.rangeGrid?.length === 1 && r0.rangeGrid[0].every((v) => v === 0);
    const isMedic = isHealerRec(r0);
    const healedNow = new Set(units.filter((u) => u.heal).flatMap((u) => [...u.cover]));

    let best = null;
    let bestV = -Infinity;
    let bestHigh = null;
    let bestHighV = -Infinity;
    let bestRoad = null;
    let bestRoadV = -Infinity;
    let bestSafe = null;
    let bestHealsAny = false;
    let bestSafety = -1;
    let bestSafeV = -Infinity;
    let bestHealSum = -Infinity;
    const within = p.kind === 'token' && typeof ps.summonRange === 'function' ? ps.summonRange(p) : null;
    const without = p.kind === 'token' && typeof ps.summonExcluded === 'function' ? ps.summonExcluded(p) : null;

    for (const [r, c] of legalTiles(map, cls)) {
      const k = tileKey(r, c);
      if (taken.has(k) || (within && !within.has(k)) || (without && without.has(k))) continue;

      const noise = m.rngBots() * 1e-6;
      const offRoad = !model.ground.has(k);
      const safety = !isMedic ? 0 : offRoad ? 2 : supportedContactTile(model, units, k) ? 1 : 0;
      const seen = new Set();

      for (const dir of PLAN_DIRS) {
        const u = buildUnitSnapshot(r0, k, r, c, dir, model);
        const sig = `${u.atkMul}|${[...u.cover].sort().join(' ')}`;
        if (seen.has(sig)) continue;
        seen.add(sig);

        units.push(u);
        const val = evalLayoutValue(model, units, params, evalOpts) + noise;
        units.pop();

        if (val > bestV) {
          bestV = val;
          best = [k, r, c, dir];
        }
        if (isMedic) {
          let healSum = 0;
          for (const ally of units) {
            if (!u.cover.has(ally.key)) continue;
            const mult = healedNow.has(ally.key) ? 0.4 : 1.0;
            let weight = ally.dps > 0 ? ally.dps : 0;
            if (ally.block > 0 && model.ground.has(ally.key)) {
              weight += 600 * ally.block;
            }
            if (infectionTiles.has(ally.key)) {
              weight += 500;
            }
            healSum += weight * mult;
          }
          const healsAny = healSum > 1e-6;
          const betterHeal = (healsAny && !bestHealsAny)
            || (healsAny === bestHealsAny && (
              safety > bestSafety
              || (safety === bestSafety && (
                healSum > bestHealSum + 1e-6
                || (Math.abs(healSum - bestHealSum) <= 1e-6 && val > bestSafeV)
              ))
            ));
          if (betterHeal) {
            bestHealsAny = healsAny;
            bestSafety = safety;
            bestHealSum = healSum;
            bestSafeV = val;
            bestSafe = [k, r, c, dir];
          }
        }
        if (preferRoad && model.ground.has(k) && val > bestRoadV) {
          bestRoadV = val;
          bestRoad = [k, r, c, dir];
        }
        if (preferHigh && map.get(k) === 'ranged' && [...u.cover].some((ck) => model.ground.has(ck)) && val > bestHighV) {
          bestHighV = val;
          bestHigh = [k, r, c, dir];
        }
      }
    }

    const pick = bestSafe || bestHigh || bestRoad || best;
    if (!pick) continue;
    taken.add(pick[0]);
    units.push(buildUnitSnapshot(r0, pick[0], pick[1], pick[2], pick[3], model));
    out.set(p.uid, pick[0]);
    out.dirs.set(p.uid, pick[3]);
    yield;
  }

  // Repair any isolated self-range guard (0-1 range) sitting outside allied cover.
  for (const p of order) {
    const key = out.get(p.uid);
    const r0 = recOf(p);
    if (p.kind === 'token' || !key || !isBlockerRec(r0) || r0.rangeGrid?.length !== 1
      || !r0.rangeGrid[0].every((v) => v === 0) || !model.ground.has(key)) continue;
    const idx = units.findIndex((u) => u.key === key);
    if (idx < 0) continue;
    const unit = units[idx];
    if (supportedContactTile(model, units, key, unit)) continue;

    let best = unit;
    let bestV = evalLayoutValue(model, units, params, evalOpts);
    for (const [r, c] of legalTiles(map, placeClass(ps, gd.chess(p.id) || r0))) {
      const k = tileKey(r, c);
      if (taken.has(k) || !model.ground.has(k) || !supportedContactTile(model, units, k, unit)) continue;
      const cand = buildUnitSnapshot(r0, k, r, c, unit.dir, model);
      units[idx] = cand;
      const v = evalLayoutValue(model, units, params, evalOpts);
      units[idx] = unit;
      if (v >= bestV) {
        best = cand;
        bestV = v;
      }
    }
    if (best !== unit) {
      taken.delete(key);
      taken.add(best.key);
      units[idx] = best;
      out.set(p.uid, best.key);
    }
    yield;
  }

  return out;
}

// ---------------------------------------------------------------------------------------------------
// PRTS's own rehearsal judge and refined layout candidates (crew-docs/PRTS-playbook.md rows 6c, 6c2, 6g, 6k, 6l, 6m, 6n)

/**
 * The rehearsal limits of a solo PRTS rehearsal (and of a probe's single candidate, which no order changes): no adaptive
 * stop, no tick budget, and the 'losses' ranking (server/sim/rehearsal.js REHEARSAL_ORDERS): on equal leaks, leader damage
 * and layers gained, more kills, then fewer own operators lost, then the quicker clear. A co-op seat and every boss round
 * rank by the judge order of her role instead (playbook RH2, botPrtsJudge.js prtsRehearsalLimits). The candidates and
 * their number are the caller's; only the ranking changes.
 */
export const PRTS_REHEARSAL_LIMITS = Object.freeze({ stage: 0, tickBudget: 0, order: 'losses' });

/**
 * Per seat: the prep-end projections of this prep (prtsPrepEndState), one per set of operators on the board, while the
 * round, funds and layers are the ones they were made from. A prep's candidates field one or a few lineups, so a prep
 * copies the match once per lineup at most.
 */
const prepEndMemo = new WeakMap();

/**
 * The seat's bond layers and funds as its battle will start with `board` (a candidate's planned board: 'r,c' → piece),
 * for the rehearsal (crew-docs/PRTS-playbook.md row 6l, the rehearsal's accuracy). Match.endPrep runs every seat's
 * `onPrepEnd` effects (<休整期结束时>: 助力 deputShip adds layers to every active bond, 维多利亚's hammers, …) and then
 * `PlayerState.endPrep` (funds lost unless the band keeps them) after the bot's rehearsal and before the battle is built,
 * so a rehearsal of the live layers rehearsed a board weaker or stronger than the one that fights: seed 10001 round 8
 * ai_2, five bonds +2 … +6 layers, 5 leaks predicted, 6 real; the real spec re-simulated with the rehearsal's layers gives
 * 5 (I:/ClaudeCrew/work/lead-prts/wave/d2b.log). This runs the same two steps on a detached copy of the match
 * (botPrtsPlanner.js cloneShadowForPlan: its own random streams, nothing live touched) with the board's operators on
 * their tiles and every other operator in the hand (the active bonds are what the effects read). Only this seat's own
 * effects: a teammate's prep-end effect on this seat is not projected.
 * @returns {null | { layers: Record<string, number>, funds: number }} null when the copy cannot be made
 */
const POSITIONAL_PREP_END_EFFECTS = new Set([
  'SERVER_ADD_BOND_POSITION',
  'SERVER_FRONT_SAME_EFFECT_PREP_FIN',
]);

const positionalPrepEndMemo = new WeakMap();

/**
 * True when any placed operator carries a `SERVER_PREP_FIN` garrison whose effect depends on board tile or facing
 * (`SERVER_ADD_BOND_POSITION`, `SERVER_FRONT_SAME_EFFECT_PREP_FIN`, or `bbStr.add_method === 'same_row'`).
 * Memoized per `gd` by `chessId`.
 */
function hasPositionalPrepEnd(gd, placed) {
  if (typeof gd?.chess !== 'function' || typeof gd?.garrison !== 'function') return true;
  let byChess = positionalPrepEndMemo.get(gd);
  if (!byChess) {
    byChess = new Map();
    positionalPrepEndMemo.set(gd, byChess);
  }
  for (const [, p] of placed) {
    const id = p.id;
    let flag = byChess.get(id);
    if (flag === undefined) {
      const gids = gd.chess(id)?.garrisonIds || [];
      flag = gids.some((gid) => {
        const g = gd.garrison(gid);
        return g?.eventType === 'SERVER_PREP_FIN'
          && (POSITIONAL_PREP_END_EFFECTS.has(g.effectKey) || g.bbStr?.add_method === 'same_row');
      });
      byChess.set(id, flag);
    }
    if (flag) return true;
  }
  return false;
}

const ORDER_SENSITIVE_PREP_END_EFFECTS = new Set([
  'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER',
  'SERVER_ADD_ACT_BOND_DIFF_LV_MOST_LAYER',
]);

const prepEndTraitFlagsMemo = new WeakMap();

export function prepEndFlagsOf(gd, chessId) {
  let byChess = prepEndTraitFlagsMemo.get(gd);
  if (!byChess) {
    byChess = new Map();
    prepEndTraitFlagsMemo.set(gd, byChess);
  }
  let flags = byChess.get(chessId);
  if (flags !== undefined) return flags;
  const gids = gd.chess(chessId)?.garrisonIds || [];
  let hasFront = false;
  let hasBehind = false;
  let hasSameRow = false;
  let hasOrderSensitive = false;
  let hasPrepFin = false;
  for (const gid of gids) {
    const g = gd.garrison(gid);
    if (g?.eventType !== 'SERVER_PREP_FIN') continue;
    hasPrepFin = true;
    const ek = g.effectKey;
    if (ek === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN') {
      hasFront = true;
      hasSameRow = true;
    } else if (ek === 'SERVER_ADD_BOND_POSITION') {
      if (g.bbStr?.dir === 'behind') hasBehind = true;
      else hasFront = true;
    }
    if (g.bbStr?.add_method === 'same_row' || g.bbStr?.conditionkey === 'character_same_row') {
      hasSameRow = true;
    }
    if (ORDER_SENSITIVE_PREP_END_EFFECTS.has(ek)) {
      hasOrderSensitive = true;
    }
  }
  flags = { hasFront, hasBehind, hasSameRow, hasOrderSensitive, hasPrepFin };
  byChess.set(chessId, flags);
  return flags;
}

/**
 * Exact mathematical equivalence key for `onPrepEnd` memoization (zero loss of optimality).
 * Includes tile/facing information ONLY through the exact invariants read by `SERVER_PREP_FIN`
 * effects present on the board (or the `same_row` choice ref):
 *  - Multiset of fielded UIDs and equipped item IDs
 *  - `frontOf` / `behind` target UIDs for positional copiers/position effects
 *  - Row counts for `same_row` effects / choice refs
 *  - `boardOrder` (row asc, col asc) sequence for order-sensitive `SERVER_PREP_FIN` effects
 */
export function prepEndEquivKey(gd, ps, board, placed) {
  const itemsSig = (p) => (p.items || []).map((it) => it.id).join('+');
  // Defect 10 fix: include piece id alongside uid because promotion/transformation mutate id in place.
  const parts = [placed.map(([, p]) => `${p.uid}:${p.id}[${itemsSig(p)}]`).join(',')];
  if (typeof gd?.chess !== 'function' || typeof gd?.garrison !== 'function') {
    return placed.map(([k, p]) => `${p.uid}@${k}:${p.dir || 'RIGHT'}[${itemsSig(p)}]`).join(' ');
  }

  let needSameRow = Array.isArray(ps?.refs) && ps.refs.some((ref) => (
    ref?.key === 'global_special_choice_prep_finish_same_row_at_least'
    || String(ref?.key || '').includes('same_row')
  ));
  let needOrder = false;
  const posParts = [];
  const rowSubjects = [];
  const prepFinPieces = [];

  for (const [k, p] of placed) {
    const f = prepEndFlagsOf(gd, p.id);
    if (f.hasPrepFin) prepFinPieces.push([k, p]);
    if (f.hasOrderSensitive) needOrder = true;
    if (f.hasSameRow) {
      needSameRow = true;
      rowSubjects.push([k, p]);
    }
    if (f.hasFront || f.hasBehind) {
      const [r, c] = parseKey(k);
      const dir = p.dir || 'RIGHT';
      const fUid = f.hasFront ? (board.get(tileKey(...frontOf(r, c, dir, 1)))?.uid ?? '-') : '';
      const bUid = f.hasBehind ? (board.get(tileKey(...frontOf(r, c, dir, -1)))?.uid ?? '-') : '';
      posParts.push(`${p.uid}:${fUid}:${bUid}`);
    }
  }

  if (posParts.length > 0) parts.push(`P=${posParts.join(';')}`);
  if (needSameRow) {
    const rowCounts = new Map();
    for (const [k] of placed) {
      const [r] = parseKey(k);
      rowCounts.set(r, (rowCounts.get(r) || 0) + 1);
    }
    const sortedRows = [...rowCounts.values()].sort((a, b) => a - b).join(',');
    const subjCounts = rowSubjects.map(([k, p]) => {
      const [r] = parseKey(k);
      return `${p.uid}:${rowCounts.get(r) || 0}`;
    }).join(',');
    parts.push(`R=${sortedRows}|${subjCounts}`);
  }
  if (needOrder) {
    const ordered = prepFinPieces
      .map(([k, p]) => {
        const [r, c] = parseKey(k);
        return { r, c, uid: p.uid };
      })
      .sort((a, b) => (a.r - b.r) || (a.c - b.c))
      .map((e) => e.uid)
      .join(',');
    parts.push(`O=${ordered}`);
  }
  return parts.join('#');
}

const PREP_END_BUILD_FAILURE_SAMPLE_CAP = 100;
let prepEndBuildFailureCount = 0;
const prepEndBuildFailureSamples = [];

export function resetPrtsPrepEndBuildDiag() {
  prepEndBuildFailureCount = 0;
  prepEndBuildFailureSamples.length = 0;
}

export function getPrtsPrepEndBuildDiag() {
  return {
    count: prepEndBuildFailureCount,
    samples: prepEndBuildFailureSamples.slice(),
  };
}

function captureBuildFailureCaller() {
  const stack = new Error().stack;
  if (!stack) return null;
  const skip = /cannotBuildResult|captureBuildFailureCaller|prtsPrepEndState|evalPrtsPrepEndExact|evalPrtsPrepEndWithOptionalRig/;
  for (const line of stack.split('\n').slice(1)) {
    const trimmed = line.trim();
    if (!skip.test(trimmed)) return trimmed.replace(/^at\s+/, '');
  }
  return null;
}

function cannotBuildResult(reason, meta = null) {
  prepEndBuildFailureCount++;
  if (prepEndBuildFailureSamples.length < PREP_END_BUILD_FAILURE_SAMPLE_CAP) {
    prepEndBuildFailureSamples.push({
      round: meta?.round ?? null,
      seat: meta?.seat ?? null,
      pieceUid: meta?.pieceUid ?? null,
      pieceId: meta?.pieceId ?? null,
      caller: captureBuildFailureCaller(),
      reason,
    });
  }
  return Object.freeze({ ok: false, cannotBuild: true, reason });
}

/**
 * Step U1 Part B (UV37): single comparator ordering two last-prep end states.
 * Returns > 0 if `a` is better than `b`, < 0 if `b` is better than `a`, 0 if tied.
 * Order: killed > shorter killTime (kills) / higher ownBossDamage (non-kills) > higher activeLayers.
 */
export function compareUv37Outcomes(a, b) {
  const aValid = !!a && !a.cannotBuild;
  const bValid = !!b && !b.cannotBuild;
  if (aValid !== bValid) return aValid ? 1 : -1;
  if (!aValid && !bValid) return 0;

  const aKill = !!a.killed;
  const bKill = !!b.killed;
  if (aKill !== bKill) return aKill ? 1 : -1;

  if (aKill && bKill) {
    if (a.killTime !== b.killTime) return b.killTime - a.killTime;
  } else {
    const aDmg = Number(a.ownBossDamage) || 0;
    const bDmg = Number(b.ownBossDamage) || 0;
    if (aDmg !== bDmg) return aDmg - bDmg;
  }

  return (Number(a.activeLayers) || 0) - (Number(b.activeLayers) || 0);
}

/**
 * Step U1 Part A (UV37): rehearse a candidate board against the boss round with the seat's
 * `onPrepEnd` layers and funds applied via a detached proxy. Never mutates the live match or seat.
 */
export function rehearsePrtsBossWithPrepEnd(m, ps, board = ps?.board, { maxTicks = null } = {}) {
  const post = prtsPrepEndState(m, ps, board, { applyRig: false, allowBoss: true });
  if (!post || post.cannotBuild) {
    return {
      ok: false,
      cannotBuild: true,
      reason: post?.reason ?? 'no_post',
      killed: false,
      killTime: Infinity,
      earlyStopped: false,
      notBetter: false,
      earlyStopTicks: null,
      ownBossDamage: 0,
      totalBossDamage: 0,
      poolMax: null,
      leaks: 0,
      activeLayers: 0,
      totalLayers: 0,
      funds: 0,
      ticks: 0,
      ms: 0,
      verifiedPatch: false,
    };
  }

  const g = typeof m?.bossGroupOf === 'function' ? m.bossGroupOf(ps) : null;
  if (!g?.wave) {
    return {
      ok: true,
      noBossWave: true,
      cannotBuild: false,
      killed: false,
      killTime: Infinity,
      earlyStopped: false,
      notBetter: false,
      earlyStopTicks: null,
      ownBossDamage: 0,
      totalBossDamage: 0,
      poolMax: null,
      leaks: 0,
      activeLayers: post.activeLayers,
      totalLayers: post.totalLayers,
      funds: post.funds,
      ticks: 0,
      ms: 0,
      verifiedPatch: false,
    };
  }

  const placed = [...board.entries()].filter(([, p]) => p?.kind === 'chess');
  if (!placed.length) {
    return {
      ok: true,
      cannotBuild: false,
      killed: false,
      killTime: Infinity,
      earlyStopped: false,
      notBetter: false,
      earlyStopTicks: null,
      ownBossDamage: 0,
      totalBossDamage: 0,
      poolMax: null,
      leaks: 0,
      activeLayers: post.activeLayers,
      totalLayers: post.totalLayers,
      funds: post.funds,
      ticks: 0,
      ms: 0,
      verifiedPatch: false,
    };
  }

  if (!(m.botRehearsal > 0)) {
    return {
      ok: true,
      noRehearsal: true,
      cannotBuild: false,
      killed: false,
      killTime: Infinity,
      earlyStopped: false,
      notBetter: false,
      earlyStopTicks: null,
      ownBossDamage: 0,
      totalBossDamage: 0,
      poolMax: null,
      leaks: 0,
      activeLayers: post.activeLayers,
      totalLayers: post.totalLayers,
      funds: post.funds,
      ticks: 0,
      ms: 0,
      verifiedPatch: false,
    };
  }

  const chosen = placed.map(([, p]) => p);
  const plan = new LayoutPlan();
  for (const [k, p] of placed) {
    plan.set(p.uid, k);
    plan.dirs.set(p.uid, p.dir || 'RIGHT');
  }
  const dummyPlan = new LayoutPlan();

  const postPlayers = new Map(m.players);
  const postPs = Object.create(ps);
  postPs.layers = { ...post.layers };
  postPs.funds = post.funds;
  const postM = new Proxy(m, {
    get(t, k) {
      if (k === 'players') return postPlayers;
      if (k === 'bossGroupOf') return (p) => t.bossGroupOf(p === postPs ? ps : p);
      if (k === 'deployFieldOf') return (p) => t.deployFieldOf(p === postPs ? ps : p);
      if (k === 'deployMapFor') return (p, f) => t.deployMapFor(p === postPs ? ps : p, f);
      if (k === 'botFor') return (p) => t.botFor(p === postPs ? ps : p);
      if (k === 'botRehearsal') return Math.max(2, Number(t.botRehearsal) || 0);
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  postPs.m = postM;
  postPlayers.set(ps.playerId, postPs);

  const job = runSteps(createRehearsalSteps(postM, postPs, chosen, [plan, dummyPlan], {
    limits: { order: 'boss', outcomes: [] },
    candidateLimit: 2,
    maxCandidates: 2,
  }));
  const opts0 = job?.inputs?.[0];
  if (!opts0) {
    return {
      ok: false,
      cannotBuild: true,
      reason: 'no_boss_opts',
      killed: false,
      killTime: Infinity,
      earlyStopped: false,
      notBetter: false,
      earlyStopTicks: null,
      ownBossDamage: 0,
      totalBossDamage: 0,
      poolMax: null,
      leaks: 0,
      activeLayers: post.activeLayers,
      totalLayers: post.totalLayers,
      funds: post.funds,
      ticks: 0,
      ms: 0,
      verifiedPatch: false,
    };
  }

  const myIdx = g.players.indexOf(ps.playerId);
  const myInput = myIdx >= 0 ? opts0.players?.[myIdx] : opts0.players?.[0];
  let myInputTotalLayers = 0;
  for (const b of Object.values(myInput?.bonds || {})) {
    myInputTotalLayers += Number(b?.layers) || 0;
  }
  const verifiedPatch = myInputTotalLayers === post.totalLayers
    && (myInput?.contentInfo?.funds ?? null) === post.funds;

  const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
  const t0 = now();
  let lastBattle = null;
  const outcomes = [];
  const factory = () => {
    lastBattle = m.newBattle(opts0, { preview: true });
    return lastBattle;
  };
  const hasTickCap = Number.isInteger(maxTicks) && maxTicks > 0 && maxTicks < job.cap;
  const effectiveCap = hasTickCap ? maxTicks : job.cap;
  const run = new RehearsalRun([factory], ps.playerId, effectiveCap, { order: 'boss', outcomes });
  run.run();
  const ms = now() - t0;

  const keys = outcomeKeys(outcomes[0], ps.playerId);
  const res = lastBattle?.result?.() || null;
  const totalBossDamage = Math.round(
    Object.values(res?.perPlayer || {}).reduce((s, pp) => s + (Number(pp?.bossDamage) || 0), 0),
  );
  const killed = Number.isFinite(keys?.time);
  const earlyStopped = hasTickCap && !killed && run.totalTicks >= effectiveCap;
  return {
    ok: true,
    cannotBuild: false,
    killed,
    killTime: killed ? Number(keys.time.toFixed(3)) : Infinity,
    earlyStopped,
    notBetter: earlyStopped,
    earlyStopTicks: earlyStopped ? effectiveCap : null,
    ownBossDamage: Math.round(keys?.boss ?? 0),
    totalBossDamage,
    poolMax: opts0.boss?.poolMax ?? null,
    leaks: keys?.leaks ?? 0,
    activeLayers: post.activeLayers,
    totalLayers: post.totalLayers,
    funds: post.funds,
    ticks: run.totalTicks,
    ms: Number(ms.toFixed(2)),
    verifiedPatch,
  };
}

function ownedChessMemoSig(ps) {
  const all = [];
  for (const [, p] of ps.board || []) {
    if (p?.kind === 'chess') all.push(p);
  }
  for (const p of ps.hand || []) {
    if (p?.kind === 'chess') all.push(p);
  }
  for (const p of ps.temp || []) {
    if (p?.kind === 'chess') all.push(p);
  }
  all.sort((a, b) => a.uid - b.uid);
  return all.map((p) => `${p.uid}:${p.id}[${(p.items || []).map((it) => it.id).join('+')}]`).join(',');
}

export function prtsPrepEndState(m, ps, board, { applyRig = true, allowBoss = false } = {}) {
  if (!m || !ps || !board || typeof m.botFor !== 'function') return null;
  if (!allowBoss && !m.wave) return null;

  const placed = [...board].filter(([, p]) => p && p.kind === 'chess').sort((a, b) => a[1].uid - b[1].uid);
  const round = m?.round ?? null;
  const seat = ps?.seat ?? null;
  // Amendment v2.5 Part A: validate requested board before lookup or construction; never cache failures.
  if (placed.length > ps.deployCap) return cannotBuildResult('over_deploy_cap', { round, seat });
  const seenUids = new Set();
  for (const [, p] of placed) {
    if (seenUids.has(p.uid)) return cannotBuildResult('duplicate_uid', { round, seat, pieceUid: p.uid, pieceId: p.id });
    seenUids.add(p.uid);
    if (!parseDir(p.dir || 'RIGHT')) return cannotBuildResult('bad_dir', { round, seat, pieceUid: p.uid, pieceId: p.id });
  }

  const gained = ps.round?.gainedChess ?? 0;
  const spent = ps.round?.spent ?? 0;
  const ownedSig = ownedChessMemoSig(ps);
  const base = `${m.round}|${ps.funds}|${gained}|${spent}|${applyRig ? 1 : 0}|${allowBoss ? 1 : 0}|${Object.entries(ps.layers || {}).map(([b, n]) => `${b}:${n}`).join(',')}|${ownedSig}`;
  const gd = gdOf(m, ps);
  const key = prepEndEquivKey(gd, ps, board, placed);
  let memo = prepEndMemo.get(ps);
  if (!memo || memo.base !== base) {
    memo = { base, posts: new Map() };
    prepEndMemo.set(ps, memo);
  }
  if (memo.posts.has(key)) return memo.posts.get(key);

  let post;
  try {
    const { sm, sps } = forkShadow(m, ps);
    const ownedByUid = new Map();
    const prevBoardLoc = new Map();
    for (const [k, p] of sps.board) {
      if (p?.kind === 'chess') {
        ownedByUid.set(p.uid, p);
        prevBoardLoc.set(p.uid, { key: k, dir: p.dir || 'RIGHT' });
      }
    }
    for (const p of sps.hand || []) {
      if (p?.kind === 'chess') ownedByUid.set(p.uid, p);
    }
    for (const p of sps.temp || []) {
      if (p?.kind === 'chess') ownedByUid.set(p.uid, p);
    }

    // Validate every requested piece exists on the seat and is legal on its target tile.
    for (const [k, p] of placed) {
      const copyPiece = ownedByUid.get(p.uid);
      if (!copyPiece) return cannotBuildResult('missing_uid', { round, seat, pieceUid: p.uid, pieceId: p.id });
      const [r, c] = parseKey(k);
      if (!inField(r, c) || !sps._legal(copyPiece, r, c)) {
        return cannotBuildResult('illegal_tile', { round, seat, pieceUid: p.uid, pieceId: p.id });
      }
    }

    // Build directly on the disposable copy without depending on free hand slots.
    const wantUids = new Set(placed.map(([, p]) => p.uid));
    const evicted = [];
    for (const [k, p] of [...sps.board]) {
      if (!p) continue;
      if (p.kind === 'chess') {
        if (!wantUids.has(p.uid)) {
          sps.removeTokensOf(p.uid);
          evicted.push(p);
        }
        sps.board.delete(k);
      } else if (p.kind === 'token' && !wantUids.has(p.ownerUid)) {
        sps.board.delete(k);
      }
    }
    for (let i = 0; i < (sps.hand || []).length; i++) {
      const p = sps.hand[i];
      if (p?.kind === 'chess' && wantUids.has(p.uid)) {
        sps.hand[i] = null;
      }
    }
    for (let i = 0; i < (sps.temp || []).length; i++) {
      const p = sps.temp[i];
      if (p?.kind === 'chess' && wantUids.has(p.uid)) {
        sps.temp[i] = null;
        sps._tempDue?.delete(p.uid);
      }
    }
    for (const ev of evicted) {
      sps.stow(ev, { allowTemp: true });
    }
    for (const [k, p] of placed) {
      const copyPiece = ownedByUid.get(p.uid);
      const wantDir = parseDir(p.dir || 'RIGHT');
      copyPiece.dir = wantDir;
      sps.board.set(k, copyPiece);
      const prev = prevBoardLoc.get(p.uid);
      if (!prev) {
        sps.grantTokensFor(copyPiece);
      } else if (prev.key !== k) {
        sps._liftTokensOf?.(p.uid);
      }
    }
    sps.recompute();

    // Mandatory post-build check: copy's board must match requested board (uids, tiles, facings).
    const builtChessCount = [...sps.board.values()].filter((q) => q?.kind === 'chess').length;
    if (builtChessCount !== placed.length) {
      return cannotBuildResult('board_mismatch_count', { round, seat });
    }
    for (const [k, p] of placed) {
      const live = sps.board.get(k);
      const wantDir = parseDir(p.dir || 'RIGHT');
      if (!live || live.kind !== 'chess' || live.uid !== p.uid || (live.dir || 'RIGHT') !== wantDir) {
        return cannotBuildResult('board_mismatch', { round, seat, pieceUid: p.uid, pieceId: p.id });
      }
    }

    if (applyRig && hasPositionalPrepEnd(gd, placed)
      && prtsEffectivePolicy(sm, sps, { rawRole: prtsState(sps).role }).isHyperFarmingActive(sm, sps)) {
      applyHyperMultiplierRig(sm, sps);
    }
    sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
    sps.endPrep();
    const layers = { ...(sps.layers || {}) };
    const bonds = {};
    for (const [k, b] of Object.entries(sps.bonds || {})) {
      bonds[k] = {
        active: !!b?.active,
        count: b?.count || 0,
        tier: b?.tier || 0,
        layers: layers[k] || 0,
      };
    }
    const activeLayers = typeof sps.activatedLayers === 'function'
      ? sps.activatedLayers()
      : Object.entries(sps.bonds || {}).reduce((acc, [k, b]) => acc + (b?.active ? (layers[k] || 0) : 0), 0);
    const totalLayers = Object.values(layers).reduce((acc, n) => acc + (Number(n) || 0), 0);
    post = { ok: true, cannotBuild: false, layers, bonds, activeLayers, totalLayers, funds: Number(sps.funds) || 0 };
  } catch {
    return cannotBuildResult('exception', { round, seat });
  }
  memo.posts.set(key, post);
  return post;
}

/**
 * Run `onPrepEnd` + `endPrep` directly in-place on an ALREADY-FORKED disposable shadow copy.
 * Zero extra `forkShadow` call; caller must never pass a live match or seat.
 */
export function evalPrtsPrepEndInPlace(sm, sps) {
  if (!sm || !sps) return null;
  try {
    sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
    sps.endPrep();
    const layers = { ...(sps.layers || {}) };
    const bonds = {};
    for (const [k, b] of Object.entries(sps.bonds || {})) {
      bonds[k] = {
        active: !!b?.active,
        count: b?.count || 0,
        tier: b?.tier || 0,
        layers: layers[k] || 0,
      };
    }
    const activeLayers = typeof sps.activatedLayers === 'function'
      ? sps.activatedLayers()
      : Object.entries(sps.bonds || {}).reduce((acc, [k, b]) => acc + (b?.active ? (layers[k] || 0) : 0), 0);
    const totalLayers = Object.values(layers).reduce((acc, n) => acc + (Number(n) || 0), 0);
    return { layers, bonds, activeLayers, totalLayers, funds: Number(sps.funds) || 0 };
  } catch {
    return null;
  }
}

/** Exact shadow prep-end evaluator (no rig mutation, runs on normal, boss, and hidden rounds). */
export function evalPrtsPrepEndExact(m, ps, board = ps?.board) {
  return prtsPrepEndState(m, ps, board, { applyRig: false, allowBoss: true });
}

/**
 * Exact shadow prep-end evaluator that also checks `applyRig: true` ONLY when a placed piece
 * carries a positional `SERVER_PREP_FIN` garrison (avoids a duplicate shadow clone otherwise).
 */
export function evalPrtsPrepEndWithOptionalRig(m, ps, board = ps?.board) {
  const plain = prtsPrepEndState(m, ps, board, { applyRig: false, allowBoss: true });
  if (!plain || plain.cannotBuild || !board) return { post: plain, usedRig: false };
  const placed = [...board].filter(([, p]) => p && p.kind === 'chess');
  if (!hasPositionalPrepEnd(gdOf(m, ps), placed)) {
    return { post: plain, usedRig: false };
  }
  const rigged = prtsPrepEndState(m, ps, board, { applyRig: true, allowBoss: true });
  if (rigged && !rigged.cannotBuild && rigged.activeLayers > plain.activeLayers) {
    return { post: rigged, usedRig: true };
  }
  return { post: plain, usedRig: false };
}

/**
 * `m` for createRehearsalSteps with every normal-field candidate input of `ps` moved to its prep-end state
 * (prtsPrepEndState of the candidate's planned board): each bond of the battle input gains what the prep end adds to it,
 * and `contentInfo.funds` is what the prep end leaves. Everything else reads and writes the match itself (a Proxy;
 * methods bound to the match). `m` itself on a round without a wave (a boss round's candidates are built elsewhere).
 */
function prepEndMatch(m, ps) {
  if (!m?.wave) return m;
  const patch = (opts, board) => {
    const input = opts?.players?.[0];
    const post = input ? prtsPrepEndState(m, ps, board) : null;
    if (!post || post.cannotBuild) return opts;
    for (const [id, n] of Object.entries(post.layers)) {
      const d = n - (Number(ps.layers?.[id]) || 0);
      const b = input.bonds?.[id];
      if (d && b && typeof b.layers === 'number') b.layers += d;
    }
    if (input.contentInfo && typeof input.contentInfo === 'object' && 'funds' in input.contentInfo) input.contentInfo.funds = post.funds;
    return opts;
  };
  return new Proxy(m, {
    get(t, k) {
      if (k === '_normalOpts') return (p, o = {}) => (p === ps && o.preview ? patch(t._normalOpts(p, o), o.board || p.board) : t._normalOpts(p, o));
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set: (t, k, v) => Reflect.set(t, k, v, t),
  });
}

/**
 * `m` with a bot stream that draws 0: prtsPlanLayoutSteps breaks exact ties with `m.rngBots() * 1e-6`, and a layout
 * planned only to measure a battle (prtsLineupBattleOpts) must not draw from her decision stream, or every later
 * decision of the prep would change. Ties then go to the first tile and facing in the planner's own order.
 */
function noTieNoise(m) {
  return new Proxy(m, {
    get(t, k) {
      if (k === 'rngBots') return () => 0;
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set: (t, k, v) => Reflect.set(t, k, v, t),
  });
}

/**
 * Playbook UV30: the battle options of this round's real normal-field battle with `ids` (chess ids, a lineup she may not
 * hold yet) laid out by her own layout planner (prtsPlanLayoutSteps with LAYOUT_PARAMS, the base plan of every wave
 * round's candidate list, prtsArrangeSteps), built exactly as her rehearsal builds a candidate (bot.js candidateOpts:
 * Match._normalOpts with `preview`, so the field seed n:<round>:<seat>, the wave, her bounties and start effects are the
 * round's own) with the layers and funds the prep end leaves (prepEndMatch). An operator she holds fields her piece (its
 * items with it); one she does not hold fields a bare copy (no item) with a uid above every uid of the match (read, never
 * drawn: m.uidSeq is not touched). The prep-end copy only moves pieces she holds, so a prep-end trait of an operator she
 * does not hold yet is not in its layers. Returns { opts, sig } (sig: the board, tile, facing, id and items of each
 * unit, for a cache key) or null (no wave, nothing placed, a preview that throws).
 */
export function prtsLineupBattleOpts(m, ps, ids) {
  if (!m?.wave || !Array.isArray(ids) || !ids.length || typeof m._normalOpts !== 'function') return null;
  const gd = gdOf(m, ps);
  const held = (typeof ps.allChess === 'function' ? ps.allChess() : []).filter((p) => p?.kind === 'chess');
  const used = new Set();
  let next = Math.max(0, Number(m.uidSeq) || 0) + 1;
  for (const p of held) next = Math.max(next, (Number(p.uid) || 0) + 1);
  const pieces = [];
  for (const id of ids) {
    if (!gd.chess(id)) continue;
    const own = held.find((p) => p.id === id && !used.has(p.uid));
    if (own) {
      used.add(own.uid);
      pieces.push(own);
    } else {
      pieces.push({ uid: next++, kind: 'chess', id, items: [] });
    }
  }
  if (!pieces.length) return null;
  let plan;
  try {
    plan = runSteps(prtsPlanLayoutSteps(noTieNoise(m), ps, pieces, LAYOUT_PARAMS));
  } catch {
    return null;
  }
  if (!plan || !plan.size) return null;
  const byUid = new Map(pieces.map((p) => [p.uid, p]));
  const board = new Map();
  for (const [uid, key] of plan) {
    const p = byUid.get(uid);
    if (p) board.set(key, { ...p, dir: plan.dirOf(uid) });
  }
  let opts;
  try {
    opts = prepEndMatch(m, ps)._normalOpts(ps, { preview: true, board });
  } catch {
    return null;
  }
  const sig = [...board].map(([k, p]) => `${p.id}@${k}:${p.dir}:${(p.items || []).map((i) => i?.id ?? i).join('+')}`)
    .sort().join(' ');
  return { opts, sig };
}

/**
 * createRehearsalSteps with PRTS's ranking (the judge order of her role, prtsRehearsalLimits); the other options are the
 * caller's. A wave round's
 * candidates fight with the layers and funds the prep end leaves (prtsPrepEndState, prepEndMatch). (fork) A job on the
 * host page's simulation pool (botRehearsalPool.js, live play only) also grows while its window lasts: once every candidate
 * is in, the refined copies of the best so far are added (prtsExtendCandidates), up to POOL_MAX_CANDIDATES. A count-based
 * rehearsal (sweeps, tests, the server) never takes that path. (fork, row 6p2) A count-based prep whose buys were tested
 * in rehearsal (botPrtsProbe.js) rehearses that many candidates fewer (prtsRehearsalBudget).
 */
function currentBoardLayoutPlan(ps) {
  const plan = new LayoutPlan();
  for (const [key, p] of ps.board?.entries() || []) {
    if (!p || p.kind !== 'chess') continue;
    plan.set(p.uid, key);
    plan.dirs.set(p.uid, p.dir || 'RIGHT');
  }
  return plan;
}

function* prtsRehearsalSteps(m, ps, chosen, plans, opts = {}) {
  const restOpts = { ...opts };
  const charged = prtsProbeCharge(m, ps);
  if (charged > 0) restOpts.candidateLimit = Math.min(restOpts.candidateLimit ?? m.botRehearsal, prtsRehearsalBudget(m, ps));
  let limits = prtsRehearsalLimits(m, ps);
  // (fork, the theater's layout record) while a trace runs, the run on this thread writes each candidate's outcome into
  // `limits.record` (server/sim/rehearsal.js RehearsalRun `record`), read back by prtsLayoutRecord. Not enumerable: it
  // never crosses a b.rehearsal frame or a pool's postMessage (JSON and structured clones skip it), and nothing that
  // decides reads it.
  if (prtsTraceOf(m)) {
    limits = { ...limits };
    Object.defineProperty(limits, 'record', { value: [], enumerable: false, configurable: true });
  }
  const job = yield* createRehearsalSteps(prepEndMatch(m, ps), ps, chosen, plans, { ...restOpts, limits });
  if (job && job.pooled) job.extend = (ranked, have) => prtsExtendCandidates(m, ps, chosen, ranked, have);
  if (job && Array.isArray(limits.outcomes)) {
    prtsPrepareTwoPicks(m, ps, job, limits);
  }
  return job;
}

/**
 * (fork, playbook RH2 / RH5) The hyper's two prepared layouts from one rehearsal. Her job ran (or runs) every candidate
 * under the 'hyper' order with no early stop and kept each outcome (`job.outcomes` on the page's pool, else
 * `limits.outcomes`, filled by RehearsalRun), so the pick under 'hyper' and the pick under 'anchor' are both known from
 * the same battles. `job.best` becomes the pick of the order her signal calls for when it is read: bot.js prepEnd reads it
 * once, as it commits the layout, so a teammate's forecast that arrives after her rehearsal switches her to the other
 * prepared layout and nothing is rehearsed again. The run's own pick (what the job's rehearsal writes into `job.best`)
 * stands while no outcome is in. `job.fieldedIndex()` names the candidate fielded now (the record's mark, botRunner.js),
 * `job.twoPicks()` both picks.
 * @param {any} m @param {any} ps @param {any} job @param {{ outcomes: any[] }} limits
 */
export function prtsPrepareTwoPicks(m, ps, job, limits) {
  const outcomes = () => (Array.isArray(job.outcomes) ? job.outcomes : limits.outcomes);
  const isAltLineupPlan = (plan) => plan?.label?.k === 'combat'
    || plan?.label?.kind === 'combat'
    || plan?.label?.k === 'lineup';
  const pickOf = (order, { excludeCombat = false } = {}) => {
    const list = outcomes();
    if (!list.some(Boolean)) return null;
    let view = list;
    if (excludeCombat && Array.isArray(job.plans)) {
      const filtered = list.map((o, idx) => (isAltLineupPlan(job.plans[idx]) ? null : o));
      if (filtered.some(Boolean)) view = filtered;
    }
    return pickOutcomes(view, ps.playerId, order, limits?.lossExempt ?? null);
  };
  const lpCap = gdOf(m, ps)?.lpCapPerRound ?? 10;
  const lpLossAt = (idx) => {
    const pp = outcomes()[idx]?.result?.perPlayer?.[ps.playerId];
    const leaks = Array.isArray(pp?.leaked) ? pp.leaked.filter((l) => l && l.counted !== false).length : 0;
    return Math.min(leaks, lpCap);
  };
  const choosePick = () => {
    const anchorMates = (Array.isArray(m?.order) ? m.order : [])
      .filter((p) => p && p !== ps && p.alive !== false && !prtsDesignatedPolicy(m, p).isPrimaryCarryRole());
    const quietAnchorCount = anchorMates.filter((p) => !prtsMateMayLeak(m, ps, p)).length;
    const strongUniteCover = !m?.isSolo
      && !prtsLpDanger(m, ps)
      && quietAnchorCount >= 2
      && prtsHyperJudge(m) !== 'anchor'
      && prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
    const rawOrder = (prtsJudgeOrder(m, ps) === 'hyper' || strongUniteCover) ? 'hyper' : 'anchor';
    if (rawOrder !== 'hyper') {
      const canHoldMultiSourceEcon = !m?.isSolo
        && !prtsLpDanger(m, ps)
        && prtsHyperJudge(m) !== 'anchor'
        && prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
      if (canHoldMultiSourceEcon) {
        const engSt = prtsEngineState(m, ps);
        const gd = gdOf(m, ps);
        const hasMultiSourceEcon = !!(engSt?.active
          && !engSt.lpDanger
          && (engSt.plan?.sources?.length || 0) >= 2
          && engSt.engine?.id
          && hasEconObtainTrait(gd, engSt.engine.id));
        if (hasMultiSourceEcon) {
          const hPick = pickOf('hyper', { excludeCombat: true });
          const curLp = ps.lp ?? 0;
          const hLoss = hPick ? lpLossAt(hPick.index) : 0;
          const safeMargin = curLp - hLoss >= HYPER_WARM_MIN_LP;
          const uniteCovered = quietAnchorCount >= 1;
          if (hPick && curLp - hLoss > 0 && (safeMargin || uniteCovered)) {
            ps._prtsAnchorFallback = false;
            return hPick;
          }
        }
      }
      ps._prtsAnchorFallback = false;
      return pickOf('anchor');
    }
    const hPick = pickOf('hyper', { excludeCombat: true });
    if (!hPick) return null;
    const aPick = pickOf('anchor');
    const unlocked = hasUnlockedEngine(m, ps, gdOf(m, ps));
    const minStayLp = unlocked ? 4 : HYPER_WARM_MIN_LP;
    const curLp = ps.lp ?? 0;
    const hLoss = lpLossAt(hPick.index);
    const aLoss = aPick ? lpLossAt(aPick.index) : hLoss;
    const uniteSafe = !m?.isSolo
      && !prtsLpDanger(m, ps)
      && anchorMates.length > 0
      && (prtsAnchorsQuiet(m, ps) || quietAnchorCount >= 2);
    // Prevent a 'hyper' layout pick from leaking enough LP to self-demote Hyper or eliminate the seat
    // when an 'anchor' layout from the same rehearsal keeps strictly more LP.
    // When co-op anchor teammates are forecast quiet (Unite rescue active), leaks are intercepted in Unite,
    // so do not abort the Hyper farming rig for a raw single-field warm-floor dip unless LP is critically low.
    const lethalRisk = curLp - hLoss <= 0 && (!uniteSafe || curLp <= 4);
    const warmDipRisk = !uniteSafe && curLp >= minStayLp && curLp - hLoss < minStayLp;
    if (aPick && (lethalRisk || warmDipRisk) && aLoss < hLoss) {
      ps._prtsAnchorFallback = true;
      return aPick;
    }
    ps._prtsAnchorFallback = false;
    return hPick;
  };
  /** what the rehearsal itself picked (the 'hyper' order): the layout while no outcome is in */
  let ran = job.best;
  job.twoPicks = () => ({ hyper: pickOf('hyper', { excludeCombat: true })?.index ?? null, anchor: pickOf('anchor')?.index ?? null });
  job.fieldedIndex = () => {
    const picked = choosePick();
    const index = picked ? picked.index : null;
    return index != null && job.plans[index] ? index : null;
  };
  Object.defineProperty(job, 'best', {
    configurable: true,
    enumerable: true,
    get() {
      const index = job.fieldedIndex();
      return index != null ? job.plans[index] : ran;
    },
    set(plan) {
      ran = plan;
    },
  });
  return job;
}

/** (fork, the theater's layout record) The most candidates one record lists: the winner, the first, then the rest. */
export const LAYOUT_RECORD_CANDS_MAX = 16;
/** The most characters one record takes as JSON; past it the other candidates go first (then their labels). */
export const LAYOUT_RECORD_CHARS_MAX = 2000;

/** The outcome keys a record shows: leaks, operators lost, stacks gained, kills, the clear time (null: not cleared), boss damage. */
function recordKeys(k) {
  return {
    leaks: k.leaks, lost: k.lost, gain: k.gain, kills: k.kills,
    time: Number.isFinite(k.time) ? Math.round(k.time * 10) / 10 : null,
    ...(k.boss > 0 ? { boss: Math.round(k.boss) } : {}),
  };
}

/** A label as the record lists it (no change list: the winner's changes are listed against the first candidate). */
function labelBrief(label) {
  if (!label) return { k: null };
  const out = { k: label.k };
  if (label.st) out.st = label.st.slice(0, 8);
  if (label.of) out.of = label.of.k;
  if (label.lu) out.lu = label.lu;
  if (label.p) out.p = label.p;
  return out;
}

/**
 * (fork, the theater's brief) The layout record of a finished arrangement job, for the theater only (botPrts.js
 * traceBattleBoard, while a trace runs; never read by a decision): which candidate was fielded (`win`, an index into
 * the job's plans; `first` is 0, her usual layout, the one applied before the rehearsal), under which judge order, and
 * whether it beat the first one on that order's keys or tied it (`beat`: 'first' when the winner is the first
 * candidate, 'better', 'tied', 'worse', or 'unknown' when an outcome is missing); per candidate tried (LAYOUT_RECORD_
 * CANDS_MAX, the winner and the first one always) its label and its outcome (recordKeys, or `stop` with the leaks it
 * had when the rehearsal stopped it early); the winner's units whose tile or facing differ from the first candidate's
 * (`chg`: uid, tiles, facings, the refinement steps that changed it when the winner is a refined copy, `a` when the
 * new facing reaches no lane the wave uses: facesAway); every attacking unit of the winner and of the first candidate
 * facing away from every lane (`away`, `awayFirst`); and the chess ids of the uids it names (`ids`, tokens in `tok`).
 * The outcomes come from the run on this thread (`limits.record`), a pooled job's own (`job.outcomes`) or a hyper's
 * kept outcomes; a rehearsal another browser ran leaves only the labels and the index. Within LAYOUT_RECORD_CHARS_MAX.
 * @returns {null | object} null without candidates
 */
export function prtsLayoutRecord(m, ps, job) {
  const plans = Array.isArray(job?.plans) ? job.plans : null;
  if (!plans || !plans.length) return null;
  const win = plans.indexOf(job.best);
  const limits = job.limits || null;
  const order = typeof job.fieldedIndex === 'function'
    ? (prtsJudgeOrder(m, ps) === 'hyper' ? 'hyper' : 'anchor')
    : (limits?.order ?? null);
  const src = Array.isArray(limits?.record) && limits.record.some(Boolean) ? limits.record
    : Array.isArray(job.outcomes) ? job.outcomes
      : Array.isArray(limits?.outcomes) ? limits.outcomes : null;
  const exempt = limits?.lossExempt ?? null;
  const full = (i) => {
    const o = src?.[i];
    if (!o || o.stopped) return null;
    return outcomeKeys(o, ps.playerId, exempt);
  };
  const shown = (i) => {
    const o = src?.[i];
    if (!o) return null;
    if (o.stopped) return { stop: o.leaks, at: Number.isFinite(o.at) ? Math.round(o.at * 10) / 10 : null };
    const k = full(i);
    return k ? recordKeys(k) : null;
  };
  let beat = 'unknown';
  // the first key of the order on which the winner and the first candidate differ ('leaks', 'gain', 'lost', 'time' …)
  let by = null;
  if (win === 0) beat = 'first';
  else if (win > 0) {
    const a = full(win);
    const b = full(0);
    const ranked = order ? rankedOrder(order, { kind: src?.[win]?.kind ?? null }) : null;
    if (src?.[0]?.stopped) {
      beat = 'better';
      by = 'leaks';
    } else if (a && b && ranked) {
      const c = compareRehearsalOutcomes(ranked, a, b);
      beat = c < 0 ? 'better' : c === 0 ? 'tied' : 'worse';
      by = decidingKey(ranked, a, b);
    }
  }
  let ctx = null;
  try {
    ctx = refineContext(m, ps, Array.isArray(job.chosen) ? job.chosen : []);
  } catch {
    ctx = null;
  }
  const winner = win >= 0 ? plans[win] : null;
  const first = plans[0];
  const named = new Set();
  const chg = [];
  if (winner && winner !== first) {
    const rules = new Map((winner.label?.ch || []).map((c) => [c.u, c.r]));
    for (const [uid, t] of winner) {
      if (chg.length >= LAYOUT_LABEL_CHANGES_MAX) break;
      const f = first.get(uid) ?? null;
      const d0 = first.has(uid) ? first.dirOf(uid) : null;
      const d = winner.dirOf(uid);
      if (f === t && d0 === d) continue;
      const c = { u: uid, f, t, d0, d };
      if (rules.has(uid)) c.r = rules.get(uid);
      const flag = ctx ? facesAway(ctx, uid, t, d) : null;
      if (flag) c[flag] = 1;
      chg.push(c);
      named.add(uid);
    }
  }
  const awayOf = (pl) => {
    const out = [];
    if (!ctx || !pl) return out;
    for (const [uid, key] of pl) {
      if (out.length >= LAYOUT_LABEL_CHANGES_MAX) break;
      const flag = facesAway(ctx, uid, key, pl.dirOf(uid));
      if (flag) {
        out.push({ u: uid, t: key, d: pl.dirOf(uid), w: flag });
        named.add(uid);
      }
    }
    return out;
  };
  const away = awayOf(winner);
  const awayFirst = winner === first ? away : awayOf(first);
  const idx = [];
  if (win >= 0) idx.push(win);
  if (win !== 0) idx.push(0);
  for (let i = 1; i < plans.length && idx.length < LAYOUT_RECORD_CANDS_MAX; i++) if (i !== win && src?.[i]) idx.push(i);
  const cands = idx.map((i) => ({ i, ...labelBrief(plans[i].label), o: shown(i) }));
  const ids = {};
  const tok = [];
  const pieceOf = new Map((Array.isArray(job.chosen) ? job.chosen : []).map((p) => [p.uid, p]));
  for (const uid of named) {
    const p = pieceOf.get(uid);
    if (!p) continue;
    ids[uid] = p.id;
    if (p.kind === 'token') tok.push(uid);
  }
  const rec = {
    n: plans.length,
    sim: src ? src.filter(Boolean).length : 0,
    stopped: src ? src.filter((o) => o?.stopped).length : 0,
    order,
    win,
    beat,
    by,
    label: winner ? labelBrief(winner.label) : null,
    chg,
    away,
    awayFirst,
    ids,
    ...(tok.length ? { tok } : {}),
    cands,
  };
  // within the cap: the other candidates go first (from the last), then the labels' planner settings
  while (JSON.stringify(rec).length > LAYOUT_RECORD_CHARS_MAX && rec.cands.length > 2) rec.cands.pop(); // loop-cap: ≤ 16 candidates
  if (JSON.stringify(rec).length > LAYOUT_RECORD_CHARS_MAX) for (const c of rec.cands) delete c.p;
  return rec;
}

/** New candidates one growth of a pooled rehearsal adds at most (a pool's worth: candidatePool POOL_MAX_WORKERS). */
const EXTEND_BATCH = 8;

/**
 * (fork) More candidates for a pooled PRTS rehearsal: the refined copies (prtsRefinedPlans) of the finished candidates
 * `ranked`, best first, that no candidate `have` already is, up to EXTEND_BATCH, with their battle inputs built the way
 * createRehearsalSteps builds them (nothing is simulated here). Deterministic for the same outcomes.
 * @returns {{ plans: any[], inputs: object[] }}
 */
export function prtsExtendCandidates(m, ps, chosen, ranked, have) {
  const seen = new Set(have.map(planSignature));
  const fresh = [];
  for (const base of ranked) {
    if (fresh.length >= EXTEND_BATCH) break;
    for (const pl of prtsRefinedPlans(m, ps, chosen, base)) {
      const sig = planSignature(pl);
      if (seen.has(sig)) continue;
      seen.add(sig);
      fresh.push(pl);
      if (fresh.length >= EXTEND_BATCH) break;
    }
  }
  if (!fresh.length) return { plans: [], inputs: [] };
  // the inputs of [best, ...fresh] (createRehearsalSteps takes two at least); `limits` keeps it from building a battle;
  // the same prep-end state as the job's own candidates (prtsRehearsalSteps)
  const job = runSteps(createRehearsalSteps(prepEndMatch(m, ps), ps, chosen, [ranked[0], ...fresh], { limits: prtsRehearsalLimits(m, ps),
    candidateLimit: fresh.length + 1, maxCandidates: fresh.length + 1 }));
  if (!job) return { plans: [], inputs: [] };
  return { plans: job.plans.slice(1), inputs: job.inputs.slice(1) };
}

/**
 * The most candidates a PRTS prep rehearses at a count of up to 8 (every live and default setting), and the count past
 * which her candidate lists grow (withRefinedPlans): only a sweep or test asks for more (MatchCore botRehearsal, up to
 * POOL_MAX_CANDIDATES).
 */
const FIXED_REHEARSAL_SLOTS = 8;

/**
 * (fork) The layout-model settings a count above FIXED_REHEARSAL_SLOTS (sweeps only) also tries on a wave round: how long
 * enemies are held, how much kills weigh, how far apart the units stand, how much the road and healing cover cost. A
 * tuning choice of this bot, not a game value: the same knobs as REHEARSAL_VARIANTS, spread over a wider range.
 */
const SWEEP_LAYOUT_VARIANTS = Object.freeze([
  ...[3, 5, 7, 10].flatMap((hold) => [1, 2.5].flatMap((kill) => [4, 99].map((spread) => Object.freeze({ hold, kill, spread })))),
  ...[0.05, 0.3].map((roadPenalty) => Object.freeze({ roadPenalty })),
  ...[1.5, 2].map((secondHold) => Object.freeze({ secondHold, healHold: secondHold })),
  Object.freeze({ hold: 12, kill: 1, spread: 2 }),
  Object.freeze({ hold: 2, kill: 4, spread: 6 }),
]);

/**
 * PRTS's rehearsal count: m.botRehearsal within 1…POOL_MAX_CANDIDATES, less the simulations this seat's buy probes
 * took this prep (`ps` given; botPrtsProbe.js prtsProbeCharge, count mode only, at most half the count).
 */
function prtsRehearsalBudget(m, ps = null) {
  const raw = Math.min(POOL_MAX_CANDIDATES, m.botRehearsal || 0);
  return Math.max(1, raw - prtsProbeCharge(m, ps));
}

/**
 * Synchronous rehearsal (bot.js rehearse) with PRTS's ranking: the winning plan, or the first when nothing is compared.
 * It simulates up to botRehearsal candidates, as before at a count of up to 8.
 */
export function prtsRehearse(m, ps, chosen, plans) {
  const maxCandidates = Math.max(FIXED_REHEARSAL_SLOTS, prtsRehearsalBudget(m));
  const job = runSteps(prtsRehearsalSteps(m, ps, chosen, plans, { maxCandidates }));
  if (!job) return plans[0];
  job.run();
  return job.best;
}

/**
 * A unit faces away from the lane when its range there scores below this share of its best facing's (laneScore).
 * A tuning choice of this bot, not a game value: the measured boards of rows 6c / 6c2 (work/lead-prts/theater/exp/face.log).
 */
const FACING_SUSPECT = 0.25;
/**
 * Row 6k: the damage dealer's place in the front row, counted from the first contact (0): behind two blockers, as Yuri
 * placed round 4 (Wild Mane, Liskarm, then Lappland). A tuning choice of this bot, not a game value.
 */
const FRONT_DEALER_SLOT = 2;
/** Extra weight of an ally on an enemy road tile (the front line) inside a healing summon's area (row 6n). */
const HEAL_FRONT_WEIGHT = 2;

/** Mire tiles (`tile_mire`, stages.json `special.mire`: slows allies on them too) of this player's deploy map. */
export function mireTilesOf(m, ps) {
  const tiles = new Set();
  const st = m?.stage;
  const rows = Array.isArray(st?.rows) ? st.rows : null;
  const legend = st?.tiles && typeof st.tiles === 'object' ? st.tiles : null;
  if (!rows || !legend || !ps?.deployMap) return tiles;
  const field = typeof m.deployFieldOf === 'function' ? m.deployFieldOf(ps) : 'normal';
  for (const [r, c] of legalTiles(ps.deployMap(), 'all')) {
    const [sr, sc] = fieldTile(field, r, c);
    const g = rows[sr]?.[sc];
    const t = g != null && Object.hasOwn(legend, g) ? legend[g] : null;
    if (t && (t.special === 'mire' || t.tileKey === 'tile_mire')) tiles.add(tileKey(r, c));
  }
  return tiles;
}

function copyPlan(plan) {
  const out = new LayoutPlan(plan);
  for (const [uid, dir] of plan.dirs || []) out.dirs.set(uid, dir);
  if (plan.lineup) out.lineup = plan.lineup;
  if (plan.swaps) out.swaps = plan.swaps;
  // the label is the copy's own (prtsRefinedPlans writes it): a copy is a new candidate
  return out;
}

// ---- (fork, the theater's layout record) candidate labels: what each layout candidate is and what changed it ----------
//
// Every candidate a PRTS prep rehearses carries `plan.label`: { k: kind, … } — 'default' (her planner's base layout),
// 'engine' (the re-trigger engine's layout), 'position' (positional stacking), 'safe' (off the infection tiles),
// 'legacy' / 'legacy-safe' (the shared planner's), 'carry', 'lineup' (a lineup with other operators: `lu` says which),
// 'variant' / 'legacy-variant' / 'sweep' (a planner setting: `p` holds it), the boss round's 'leader-chain',
// 'leader-hold', 'strike', 'devour-feed', and 'refined' (a refined copy: `st` the refinement steps in order, `of` the
// kind it was copied from, `ch` per moved or turned unit { u: uid, f / t: tile before / after, d0 / d: facing before /
// after, r: the steps that changed it, a: 1 when the new facing reaches no lane the wave uses, b: 1 when it reaches only
// lane tiles behind it, away from the enemies' approach: facesAway }). No names: uids, tiles
// and step names; the theater turns them into words. Labels are plain data written once per candidate: nothing reads
// them to decide (planSignature, the rehearsal and the pick do not look at them).

/** The most changes one label lists (a board fields at most 9 operators, plus their summons). */
export const LAYOUT_LABEL_CHANGES_MAX = 12;
/** The most refinement steps one change names. */
const LABEL_RULES_MAX = 4;

/** Tag `plan` with its kind when it has none yet (the first tag wins: a plan offered twice is the same candidate). */
function tagPlan(plan, kind, extra = null) {
  if (plan && plan.size && !plan.label) plan.label = extra ? { k: kind, ...extra } : { k: kind };
  return plan;
}

/** A planner setting as the label keeps it: its own keys only, numbers rounded (a variant object of this file). */
function paramsLabel(params) {
  const out = {};
  for (const [k, v] of Object.entries(params || {})) if (Number.isFinite(v)) out[k] = Math.round(v * 100) / 100;
  return out;
}

/** Where `key` stands along route `rt` (tiles from the spawn): its own index on it, else the nearest route tile's. */
function placeOnRoute(rt, key) {
  const own = rt.tiles.indexOf(key);
  if (own >= 0) return own;
  const [r, c] = parseKey(key);
  let best = 0;
  let bestD = Infinity;
  rt.tiles.forEach((k, i) => {
    const [tr, tc] = parseKey(k);
    const d = Math.max(Math.abs(tr - r), Math.abs(tc - c));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * The lane tiles the range of `rec` at `key` facing `dir` reaches (its own tile not counted), each weighted by its
 * route's enemies: `ahead` the tiles nearer the spawn than where it stands (the enemies meet them first), `behind` the
 * tiles past it toward the objective (the enemies reach them only after passing it). Flyers' routes only for anti-air.
 */
function facingReach(ctx, rec, key, dir) {
  const [r, c] = parseKey(key);
  const air = hitsFlyRec(rec);
  let ahead = 0;
  let behind = 0;
  for (const k of rangeTiles(rec, r, c, dir)) {
    if (k === key) continue;
    for (const [ri, i] of ctx.model.index.get(k) || []) {
      const rt = ctx.model.routes[ri];
      if (rt.fly && !air) continue;
      const at = placeOnRoute(rt, key);
      if (i < at) ahead += rt.n;
      else if (i > at) behind += rt.n;
    }
  }
  return { ahead, behind };
}

/**
 * Item 6 of the theater brief, for an attacking unit (it deals damage, it is no healer) at `key` facing `dir`: 'a' when
 * its range there reaches no tile of any lane the wave uses while another facing would; 'b' when it reaches only lane
 * tiles behind it (toward the objective, where the enemies arrive only after passing it) while another facing reaches
 * tiles ahead of it (toward the spawn): it faces away from the enemies' approach. null otherwise. Read-only.
 * @returns {null | 'a' | 'b'}
 */
function facesAway(ctx, uid, key, dir) {
  const rec = ctx.rec(uid);
  if (!rec || !key || ctx.isHeal(uid) || !(ctx.dps(uid) > 0)) return null;
  const here = facingReach(ctx, rec, key, dir);
  const others = PLAN_DIRS.filter((d) => d !== dir).map((d) => facingReach(ctx, rec, key, d));
  if (here.ahead + here.behind === 0) return others.some((o) => o.ahead + o.behind > 0) ? 'a' : null;
  // 'b' only for a unit standing on a lane: off it, ahead and behind are read from the nearest lane tile and say little
  if (here.ahead === 0 && ctx.model.index.has(key) && others.some((o) => o.ahead > 0)) return 'b';
  return null;
}

/** uid → 'tile|facing' of a plan: what one refinement step's change is measured against. */
function planPlaces(plan) {
  return new Map([...plan].map(([uid, key]) => [uid, `${key}|${plan.dirOf(uid)}`]));
}

/**
 * The 'refined' label of `next`, a copy of `base`: per unit whose tile or facing differs from `base`, the change and the
 * steps that made it (`touched`: uid → the step names in order), capped at LAYOUT_LABEL_CHANGES_MAX.
 */
function refinedLabel(ctx, base, next, names, touched) {
  const ch = [];
  for (const [uid, rules] of touched) {
    if (ch.length >= LAYOUT_LABEL_CHANGES_MAX) break;
    const f = base.get(uid) ?? null;
    const t = next.get(uid) ?? null;
    const d0 = base.dirOf(uid);
    const d = next.dirOf(uid);
    if (f === t && d0 === d) continue;
    const c = { u: uid, f, t, d0, d, r: rules.slice(0, LABEL_RULES_MAX) };
    const away = facesAway(ctx, uid, t, d);
    if (away) c[away] = 1;
    ch.push(c);
  }
  const of = base.label ? { k: base.label.k, ...(base.label.st ? { st: base.label.st.slice() } : {}) } : null;
  return { k: 'refined', st: names.slice(), ...(of ? { of } : {}), ch };
}

/**
 * How well a range reaches the enemies' lanes: each covered route tile counts its enemies, more toward the spawn (an
 * enemy met there is met sooner), times the airflow factor of that facing. With `contact` (route index → the first
 * tile a planned blocker holds, contactOf) a ground route's tiles past that blocker do not count: the enemies are held
 * there and never walk on (row 6c: facing back at the own team wastes the hits).
 */
function laneScore(model, rec, key, dir, contact = null, { ownTile = true } = {}) {
  const [r, c] = parseKey(key);
  const air = hitsFlyRec(rec);
  let s = 0;
  for (const k of rangeTiles(rec, r, c, dir)) {
    if (!ownTile && k === key) continue;
    for (const [ri, i] of model.index.get(k) || []) {
      const rt = model.routes[ri];
      if (rt.fly && !air) continue;
      if (!rt.fly && contact && contact.has(ri) && i > contact.get(ri)) continue;
      const prog = rt.tiles.length > 1 ? i / (rt.tiles.length - 1) : 1;
      s += rt.n * (2 - prog);
    }
  }
  return s * airflowAtkMul(model, key, dir);
}

/** Per ground route of the model: the index of the first route tile a planned blocker (operator) stands on. */
function contactOf(ctx, plan) {
  const out = new Map();
  for (const [uid, key] of plan) {
    const r = ctx.rec(uid);
    if (!r || ctx.isToken(uid) || !isBlockerRec(r)) continue;
    for (const [ri, i] of ctx.model.index.get(key) || []) {
      if (ctx.model.routes[ri].fly) continue;
      if (!out.has(ri) || i < out.get(ri)) out.set(ri, i);
    }
  }
  return out;
}

/** Shared reads of one refinement pass: records, legal tiles, the field model and the tiles to keep off. */
function refineContext(m, ps, chosen) {
  const gd = gdOf(m, ps);
  const model = fieldModel(m, ps, false);
  const map = ps.deployMap();
  const byUid = new Map(chosen.map((p) => [p.uid, p]));
  const recs = new Map();
  const legal = new Map();
  const rec = (uid) => {
    if (recs.has(uid)) return recs.get(uid);
    const p = byUid.get(uid);
    const r = !p ? null : p.kind === 'token' ? gd.token(p.id) : rangeRec(ps, gd.chess(p.id));
    recs.set(uid, r || null);
    return r || null;
  };
  const legalOf = (uid) => {
    if (legal.has(uid)) return legal.get(uid);
    const p = byUid.get(uid);
    const r = rec(uid);
    const cls = !p || !r ? null : p.kind === 'token' ? positionClass(r) : placeClass(ps, gd.chess(p.id) || r);
    const set = new Set(cls ? legalTiles(map, cls).map(([lr, lc]) => tileKey(lr, lc)) : []);
    legal.set(uid, set);
    return set;
  };
  return {
    m, ps, gd, model, byUid, rec, legalOf, avoid: infectionTilesOf(m, ps), mire: mireTilesOf(m, ps),
    dps: (uid) => effDps(model, rec(uid)),
    isToken: (uid) => byUid.get(uid)?.kind === 'token',
    isHeal: (uid) => { const r = rec(uid); return !!r && (r.attackKind === 'heal' || isHealerRec(r)); },
    /** a legal tile for `uid` in `plan`: its class, no infection tile, a "召唤者攻击范围内" summon inside its owner's range */
    canSit(uid, key, plan) {
      if (!legalOf(uid).has(key) || this.avoid.has(key)) return false;
      const r = rec(uid);
      if (!r?.ownerRange) return true;
      const owner = byUid.get(byUid.get(uid)?.ownerUid);
      const ownerKey = owner ? plan.get(owner.uid) : null;
      if (!ownerKey) return false;
      const [orow, ocol] = parseKey(ownerKey);
      const grid = rangeRec(ps, gd.chess(owner.id))?.rangeGrid;
      return ownerRangeKeys(grid, orow, ocol, plan.dirOf(owner.uid)).has(key);
    },
  };
}

/**
 * The facing of `uid` at `key` that reaches the lanes best (PLAN_DIRS order breaks ties). Its own tile is in every
 * facing's range, so it does not count here.
 */
function bestLaneDir(ctx, uid, key, contact) {
  const r = ctx.rec(uid);
  let best = PLAN_DIRS[0];
  let bestS = -Infinity;
  for (const dir of PLAN_DIRS) {
    const s = laneScore(ctx.model, r, key, dir, contact, { ownTile: false });
    if (s > bestS + 1e-9) {
      best = dir;
      bestS = s;
    }
  }
  return { dir: best, score: bestS };
}

/**
 * Row 6c / 6c2: a damage dealer (a line attacker, a ranged unit) facing away from the lanes it could cover turns to
 * its best facing there. Healers keep theirs.
 */
function refineFacings(ctx, plan, { only = 0 } = {}) {
  const contact = contactOf(ctx, plan);
  const suspects = [];
  for (const [uid, key] of plan) {
    if (ctx.isHeal(uid) || !(ctx.dps(uid) > 0)) continue;
    const cur = plan.dirOf(uid);
    const curS = laneScore(ctx.model, ctx.rec(uid), key, cur, contact, { ownTile: false });
    const best = bestLaneDir(ctx, uid, key, contact);
    if (best.dir !== cur && curS < FACING_SUSPECT * best.score) {
      suspects.push({ uid, dir: best.dir, road: ctx.model.ground.has(key) ? 1 : 0, lost: (best.score - curS) * ctx.dps(uid) });
    }
  }
  // `only` > 0: the most suspect units alone — a unit on the road (it meets the enemies first) before the rest, then
  // the most reach × DPS lost
  suspects.sort((a, b) => b.road - a.road || b.lost - a.lost || a.uid - b.uid);
  for (const s of only > 0 ? suspects.slice(0, only) : suspects) plan.dirs.set(s.uid, s.dir);
  return suspects.length > 0;
}

/**
 * Row 6k: when the first blocker the enemies meet is the line's strongest damage dealer and a sturdier blocker (more
 * DEF) stands further back, the sturdier one takes the first contact and the dealer the tile right behind it, each
 * facing the lane; the unit on that tile moves to the sturdier one's old tile.
 */
function refineFrontRow(ctx, plan) {
  const line = [];
  for (const [uid, key] of plan) {
    const r = ctx.rec(uid);
    const g = ctx.model.ground.get(key);
    if (!r || !g || ctx.isToken(uid) || !isBlockerRec(r) || ctx.isHeal(uid)) continue;
    line.push({ uid, key, prog: g.prog, dps: ctx.dps(uid), def: r.stats?.def || 0, hp: r.stats?.maxHp || 0 });
  }
  if (line.length < 2) return false;
  line.sort((a, b) => a.prog - b.prog || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const front = line[0];
  if (!line.every((o) => o === front || o.dps < front.dps)) return false;
  if (!line.some((o) => o.def > front.def)) return false;
  // the others move up one tile each, in their order; the dealer takes the tile with (up to) two of them ahead
  const order = line.slice(1);
  order.splice(Math.min(FRONT_DEALER_SLOT, order.length), 0, front);
  const moves = order.map((o, i) => [o, line[i].key]).filter(([o, key]) => o.key !== key);
  const next = copyPlan(plan);
  for (const [o, key] of moves) next.set(o.uid, key);
  if (!moves.every(([o, key]) => ctx.canSit(o.uid, key, next))) return false;
  const contact = contactOf(ctx, next);
  for (const [o, key] of moves) {
    plan.set(o.uid, key);
    plan.dirs.set(o.uid, bestLaneDir(ctx, o.uid, key, contact).dir);
  }
  return true;
}

/** Allies of `plan` (not `uid` itself) inside `uid`'s range at `key` facing `dir`, the front line weighted. */
function healAreaScore(ctx, plan, uid, key, dir) {
  const [r, c] = parseKey(key);
  const area = new Set(rangeTiles(ctx.rec(uid), r, c, dir));
  let s = 0;
  for (const [other, k] of plan) {
    if (other === uid || !area.has(k)) continue;
    s += 1 + (ctx.model.ground.has(k) ? HEAL_FRONT_WEIGHT : 0);
  }
  return s;
}

/**
 * Row 6g: a unit off the enemy road standing on a mire tile moves to a free plain neighbour tile where the same facing
 * does at least the same job (lane reach; a healer: the allies it covers). A blocker keeps its road tile.
 */
function refineMire(ctx, plan) {
  if (!ctx.mire.size) return false;
  let changed = false;
  for (const [uid, key] of [...plan]) {
    if (!ctx.mire.has(key)) continue;
    const r = ctx.rec(uid);
    if (!r || (isBlockerRec(r) && ctx.model.ground.has(key))) continue;
    const dir = plan.dirOf(uid);
    const contact = contactOf(ctx, plan);
    const job = (k) => (ctx.isHeal(uid) ? healAreaScore(ctx, plan, uid, k, dir) : laneScore(ctx.model, r, k, dir, contact));
    const taken = new Set(plan.values());
    const need = job(key);
    const [row, col] = parseKey(key);
    let best = null;
    let bestV = -Infinity;
    for (const [dr, dc] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const k = tileKey(row + dr, col + dc);
      if (taken.has(k) || ctx.mire.has(k) || !ctx.canSit(uid, k, plan)) continue;
      const v = job(k);
      if (v + 1e-9 >= need && v > bestV + 1e-9) {
        best = k;
        bestV = v;
      }
    }
    if (best) {
      plan.set(uid, best);
      changed = true;
    }
  }
  return changed;
}

/**
 * Rows 6m / 6n, the owner's rule: a summon stands where it is effective, and the rehearsal decides where that is. This
 * static guess only picks which few tiles are worth a rehearsal slot: the lanes its range reaches (plus the road it
 * blocks) for a summon that attacks or blocks, the planned allies inside its range (front line weighted) for one that
 * heals or does neither — a support or aura summon. Summons are moved after the operators, so the allies are final.
 */
function summonGuess(ctx, plan, uid, key, dir) {
  const r = ctx.rec(uid);
  const blocks = (r.stats?.blockCnt || 0) > 0;
  const fights = !ctx.isHeal(uid) && (ctx.dps(uid) > 0 || blocks);
  if (!fights) return healAreaScore(ctx, plan, uid, key, dir);
  return laneScore(ctx.model, r, key, dir, contactOf(ctx, plan)) + (blocks ? ctx.model.ground.get(key)?.flow || 0 : 0);
}

/** Free legal (tile, facing) options of a summon better than where it stands, best guess first (one per tile). */
function summonOptions(ctx, plan, uid) {
  const key = plan.get(uid);
  const here = summonGuess(ctx, plan, uid, key, plan.dirOf(uid));
  const taken = new Set(plan.values());
  const out = [];
  for (let row = FIELD.r1; row >= FIELD.r0; row--) {
    for (let col = FIELD.c0; col <= FIELD.c1; col++) {
      const k = tileKey(row, col);
      if (taken.has(k) || !ctx.canSit(uid, k, plan)) continue;
      let best = null;
      for (const dir of PLAN_DIRS) {
        const v = summonGuess(ctx, plan, uid, k, dir);
        if (v > here + 1e-9 && (!best || v > best.v + 1e-9)) best = { key: k, dir, v };
      }
      if (best) out.push(best);
    }
  }
  return out.sort((a, b) => b.v - a.v);
}

/** Every summon of the plan to its `rank`-th option (summonOptions); false when no summon has one. */
function refineSummons(ctx, plan, rank = 0) {
  let changed = false;
  for (const uid of [...plan.keys()]) {
    if (!ctx.isToken(uid) || !ctx.rec(uid)) continue;
    const opt = summonOptions(ctx, plan, uid)[rank];
    if (!opt) continue;
    plan.set(uid, opt.key);
    plan.dirs.set(uid, opt.dir);
    changed = true;
  }
  return changed;
}

/**
 * Rows 6a / 6l: the share of its job (lane reach; a healer: the allies it covers) a frail unit moved out of ranged reach
 * keeps at least. A tuning choice of this bot, not a game value: the move is only a candidate, the rehearsal judges it.
 * A move off a death hazard alone keeps the whole job (the brief: only when an equal tile exists).
 */
const FRAIL_JOB_KEEP = 0.5;

/** Per board tile ('r,c'): how many of `from` ('r,c' keys) lie within `radius` tiles of it, centre to centre. */
function countNear(from, radius, out = new Map()) {
  if (!(radius > 0) || !from.size) return out;
  const src = [...from].map(parseKey);
  for (let r = FIELD.r0; r <= FIELD.r1; r++) {
    for (let c = FIELD.c0; c <= FIELD.c1; c++) {
      const n = src.filter(([sr, sc]) => (r - sr) ** 2 + (c - sc) ** 2 <= radius * radius + 1e-9).length;
      if (n) out.set(tileKey(r, c), (out.get(tileKey(r, c)) || 0) + n);
    }
  }
  return out;
}

/** The tiles of the plan's blockers (operators that block; summons left out, as contactOf). */
function blockerTiles(ctx, plan) {
  const out = new Set();
  for (const [uid, key] of plan) {
    const r = ctx.rec(uid);
    if (r && !ctx.isToken(uid) && isBlockerRec(r)) out.add(key);
  }
  return out;
}

/** The index of the first tile of a ground lane (prtsWaveRoutes) a planned blocker stands on, or -1 (flying lanes: -1). */
function laneHeld(lane, blockers) {
  return lane.fly ? -1 : lane.tiles.findIndex((k) => blockers.has(k));
}

/**
 * Rows 6a / 6l / 6l2, the coming wave's threats on the own board, lane by lane (prtsWaveSummary `lanes`: the enemies
 * that really come on each route). `exposure` per tile: the lane tiles from which a ranged enemy of THAT lane reaches it
 * while it still walks — every tile before the lane's first planned blocker (a held enemy fights its blocker), every tile
 * of a flying lane — by that lane's largest reach; a lane without ranged enemies adds nothing. `hazard`: the tiles within
 * a lane's largest death area or attack area (the sim's own radii, prtsEnemyTraits) of the tile where its first planned
 * blocker holds its enemies (they fight and are knocked out there).
 */
function threatZones(ctx, plan) {
  const w = prtsWaveSummary(ctx.m, ctx.ps);
  const blockers = blockerTiles(ctx, plan);
  const exposure = new Map();
  const hazard = new Set();
  for (const lane of w.lanes) {
    const held = laneHeld(lane, blockers);
    if (lane.reach > 0) countNear(new Set(lane.tiles.slice(0, held >= 0 ? held : lane.tiles.length)), lane.reach, exposure);
    const hr = Math.max(lane.deathR, lane.areaR);
    if (hr > 0 && held >= 0) for (const k of countNear(new Set([lane.tiles[held]]), hr).keys()) hazard.add(k);
  }
  return { exposure, hazard };
}

/** Does the wave carry a threat the frail-unit refinement answers (a lane with ranged enemies, death or attack areas)? */
const waveThreat = (w) => w.lanes.some((l) => l.reach > 0 || l.deathR > 0 || l.areaR > 0);

/**
 * Rows 6a / 6l: the frail units of a plan — not a blocker holding an enemy road tile, and an attack-to-heal medic
 * (`subProfessionId` incantationmedic: Vendela, Titi, Reed The Flame Shadow), a healer, a summon, or an operator below the
 * lineup's median max HP and median DEF (its record's stats).
 */
function frailUnits(ctx, plan) {
  const ops = [];
  for (const [uid] of plan) {
    const r = ctx.rec(uid);
    if (r && !ctx.isToken(uid)) ops.push(r.stats || {});
  }
  const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : 0; };
  const hpMid = median(ops.map((s) => s.maxHp || 0));
  const defMid = median(ops.map((s) => s.def || 0));
  const out = [];
  for (const [uid, key] of plan) {
    const r = ctx.rec(uid);
    if (!r || (isBlockerRec(r) && ctx.model.ground.has(key))) continue;
    const p = ctx.byUid.get(uid);
    const incant = p?.kind === 'chess' && ctx.gd.chess(p.id)?.subProfessionId === 'incantationmedic';
    const weak = (r.stats?.maxHp || 0) < hpMid && (r.stats?.def || 0) < defMid;
    if (incant || ctx.isHeal(uid) || ctx.isToken(uid) || weak) out.push(uid);
  }
  return out;
}

/**
 * A frail unit's job behind the blockers: a healer, the allies it covers (healAreaScore); any other unit, the enemies of
 * each ground route where its first planned blocker holds them (that blocker's tile inside the unit's range), plus the
 * enemies of each flying route it reaches (laneScore of that route's tiles, own tile included).
 */
function frailJob(ctx, plan, uid, key, dir, contact) {
  if (ctx.isHeal(uid)) return healAreaScore(ctx, plan, uid, key, dir);
  const r = ctx.rec(uid);
  const [row, col] = parseKey(key);
  const area = new Set(rangeTiles(r, row, col, dir));
  const air = hitsFlyRec(r);
  let s = 0;
  ctx.model.routes.forEach((rt, ri) => {
    if (rt.fly) {
      if (air && rt.tiles.some((k) => area.has(k))) s += rt.n;
    } else if (contact.has(ri) && area.has(rt.tiles[contact.get(ri)])) {
      s += rt.n;
    }
  });
  return s;
}

/**
 * Rows 6a / 6l / 6l2: each frail unit (frailUnits) standing in the ranged reach of a lane that carries ranged enemies or
 * on a death / attack area (threatZones) moves to the free legal tile off the areas that is least exposed to ranged
 * enemies (fewest reaching lane tiles; none: out of reach, behind the blockers) and less exposed than its own tile — or,
 * on an area only, off it and no more exposed —, where its job behind the blockers (frailJob) is above 0 and keeps
 * FRAIL_JOB_KEEP of the job it had (less exposed) or all of it (an area only); the largest job breaks a tie; the facing is
 * the one doing the job best. A wave without such threats changes nothing: a frail medic may stand forward then (row 6a).
 * `all`: every unit but the blockers on the road (the 'hazard' step, row 6l2 (c): the blockers' healers and the dealers
 * behind them off the areas of the enemies that die where the blockers hold them), and only the areas count.
 */
function refineFrail(ctx, plan, { all = false } = {}) {
  const w = prtsWaveSummary(ctx.m, ctx.ps);
  if (all ? !w.lanes.some((l) => l.deathR > 0 || l.areaR > 0) : !waveThreat(w)) return false;
  const zones = threatZones(ctx, plan);
  if (all) zones.exposure = new Map();
  const contact = contactOf(ctx, plan);
  const exp = (k) => zones.exposure.get(k) || 0;
  let changed = false;
  const who = all
    ? [...plan.keys()].filter((uid) => { const r = ctx.rec(uid); return r && !(isBlockerRec(r) && ctx.model.ground.has(plan.get(uid))); })
    : frailUnits(ctx, plan);
  for (const uid of who) {
    const key = plan.get(uid);
    const here = exp(key);
    const onHazard = zones.hazard.has(key);
    if (!here && !onHazard) continue;
    const job = (k, dir) => frailJob(ctx, plan, uid, k, dir, contact);
    const had = job(key, plan.dirOf(uid));
    const taken = new Set(plan.values());
    let best = null;
    for (let row = FIELD.r1; row >= FIELD.r0; row--) {
      for (let col = FIELD.c0; col <= FIELD.c1; col++) {
        const k = tileKey(row, col);
        if (taken.has(k) || zones.hazard.has(k) || !ctx.canSit(uid, k, plan)) continue;
        const e = exp(k);
        if (e > here || (e === here && !onHazard)) continue;
        const need = Math.max(1e-6, had * (e < here ? FRAIL_JOB_KEEP : 1));
        for (const dir of PLAN_DIRS) {
          const v = job(k, dir);
          if (v + 1e-9 < need) continue;
          if (!best || e < best.e || (e === best.e && v > best.v + 1e-9)) best = { k, dir, v, e };
        }
      }
    }
    if (!best) continue;
    plan.set(uid, best.k);
    plan.dirs.set(uid, best.dir);
    changed = true;
  }
  return changed;
}

/** How many tiles of `tiles` the range of `uid` at `key` facing `dir` covers. */
function tilesInRange(ctx, uid, key, dir, tiles) {
  const [row, col] = parseKey(key);
  const area = new Set(rangeTiles(ctx.rec(uid), row, col, dir));
  let n = 0;
  for (const k of tiles) if (area.has(k)) n++;
  return n;
}

/**
 * The free legal (tile, facing) — its own tile with another facing included — where `score` is highest and above
 * `above`, and `keep` (the unit's job there, frailJob) holds; best score, then the larger job, then the board scan order.
 */
function bestSpot(ctx, plan, uid, score, above, keep) {
  const taken = new Set(plan.values());
  const own = plan.get(uid);
  let best = null;
  for (let row = FIELD.r1; row >= FIELD.r0; row--) {
    for (let col = FIELD.c0; col <= FIELD.c1; col++) {
      const k = tileKey(row, col);
      if ((k !== own && taken.has(k)) || !ctx.canSit(uid, k, plan)) continue;
      for (const dir of PLAN_DIRS) {
        const s = score(k, dir);
        if (!(s > above + 1e-9)) continue;
        const job = keep(k, dir);
        if (job === false) continue;
        if (!best || s > best.s + 1e-9 || (Math.abs(s - best.s) <= 1e-9 && job > best.job + 1e-9)) best = { k, dir, s, job };
      }
    }
  }
  return best;
}

/**
 * Row 6l2 (b): air units on the lanes flyers take. The flying lane (or a ground lane with 近地悬浮 hoverers) whose air
 * enemies the plan's anti-air units (hitsFlyRec, a dealer, not a blocker on the road) cover least — Σ over those units of
 * the lane tiles in range — gets one of them moved (or turned) to the free legal tile covering most of that lane, the one
 * gaining most coverage × DPS, keeping FRAIL_JOB_KEEP of its job behind the blockers (frailJob, flying routes included).
 * Nothing changes when every tile of that lane is covered once already (a tuning choice of this bot: the rehearsal
 * judges the rest) or when no anti-air unit can cover more.
 */
function refineAir(ctx, plan) {
  const w = prtsWaveSummary(ctx.m, ctx.ps);
  const lanes = w.lanes.filter((l) => l.airN > 0);
  if (!lanes.length) return false;
  const units = [...plan.keys()].filter((uid) => {
    const r = ctx.rec(uid);
    return r && hitsFlyRec(r) && !ctx.isHeal(uid) && ctx.dps(uid) > 0 && !(isBlockerRec(r) && ctx.model.ground.has(plan.get(uid)));
  });
  if (!units.length) return false;
  const cover = (lane) => units.reduce((s, uid) => s + tilesInRange(ctx, uid, plan.get(uid), plan.dirOf(uid), lane.tiles), 0);
  const target = lanes
    .map((lane) => ({ lane, c: cover(lane) }))
    .sort((a, b) => a.c - b.c || b.lane.airN - a.lane.airN || (a.lane.id < b.lane.id ? -1 : 1))[0];
  if (target.c >= target.lane.tiles.length) return false;
  const contact = contactOf(ctx, plan);
  let pick = null;
  for (const uid of units) {
    const key = plan.get(uid);
    const cur = tilesInRange(ctx, uid, key, plan.dirOf(uid), target.lane.tiles);
    const had = frailJob(ctx, plan, uid, key, plan.dirOf(uid), contact);
    const spot = bestSpot(ctx, plan, uid, (k, dir) => tilesInRange(ctx, uid, k, dir, target.lane.tiles), cur,
      (k, dir) => { const v = frailJob(ctx, plan, uid, k, dir, contact); return v + 1e-9 >= had * FRAIL_JOB_KEEP ? v : false; });
    if (!spot) continue;
    const gain = (spot.s - cur) * ctx.dps(uid);
    if (!pick || gain > pick.gain + 1e-9) pick = { uid, spot, gain };
  }
  if (!pick) return false;
  plan.set(pick.uid, pick.spot.k);
  plan.dirs.set(pick.uid, pick.spot.dir);
  return true;
}

/**
 * Row 6l2 (c), the owner's rule "an enemy that dies early is an enemy that doesn't hit you more": each damage dealer turns
 * to the facing that covers most tiles of the lanes carrying enemies with a death or attack area BEFORE the lane's first
 * planned blocker (each tile weighted by those enemies), when that covers more than its own facing does — they are then
 * hit while they walk, before they reach the blockers. Only facings change.
 */
function refineEarly(ctx, plan) {
  const w = prtsWaveSummary(ctx.m, ctx.ps);
  const blockers = blockerTiles(ctx, plan);
  const pre = [];
  for (const lane of w.lanes) {
    const n = lane.deathN + lane.areaN;
    if (lane.fly || !n) continue;
    const held = laneHeld(lane, blockers);
    pre.push({ tiles: lane.tiles.slice(0, held >= 0 ? held : lane.tiles.length), n });
  }
  if (!pre.length) return false;
  let changed = false;
  for (const [uid, key] of plan) {
    if (ctx.isHeal(uid) || !(ctx.dps(uid) > 0)) continue;
    const score = (dir) => pre.reduce((s, p) => s + p.n * tilesInRange(ctx, uid, key, dir, p.tiles), 0);
    const cur = plan.dirOf(uid);
    let best = cur;
    let bestS = score(cur);
    for (const dir of PLAN_DIRS) {
      const s = score(dir);
      if (s > bestS + 1e-9) {
        best = dir;
        bestS = s;
      }
    }
    if (best !== cur) {
      plan.dirs.set(uid, best);
      changed = true;
    }
  }
  return changed;
}

/**
 * The chess whose own text (trait, talents, skills, module: data/chess.json) says it lifts 隐匿 — "隐匿效果失效" /
 * "隐匿失效" (Ines 影哨, SilverAsh 鹰眼视觉, Horn, SilverAsh the Reignfrost); the sim's kits implement them (status
 * `reveal`, targeting.js enemyStealthed). Cached per chess id.
 */
function revealsStealth(ctx, uid) {
  const p = ctx.byUid.get(uid);
  return !!p && p.kind === 'chess' && recRevealsStealth(ctx.gd.chess(p.id));
}

/**
 * Row 6l2 (d): stealth enemies (prtsEnemyTraits `stealth`: the flag seen in the probe, or the INVISIBLE type) can be hit
 * only when revealed or blocked (targeting.js enemyStealthed). For the ground lane with the most stealth enemies: a unit
 * that reveals (revealsStealth) moves or turns to cover most of that lane before its first blocker, keeping
 * FRAIL_JOB_KEEP of its job; with none, a lane no blocker holds gets one — a blocker that holds no lane (off the road or
 * a second one on it) moves to the free legal tile of that lane nearest the objective.
 */
function refineStealth(ctx, plan) {
  const w = prtsWaveSummary(ctx.m, ctx.ps);
  const lane = w.lanes.filter((l) => !l.fly && l.stealthN > 0).sort((a, b) => b.stealthN - a.stealthN || (a.id < b.id ? -1 : 1))[0];
  if (!lane) return false;
  const blockers = blockerTiles(ctx, plan);
  const held = laneHeld(lane, blockers);
  const pre = lane.tiles.slice(0, held >= 0 ? held : lane.tiles.length);
  const contact = contactOf(ctx, plan);
  let pick = null;
  for (const uid of plan.keys()) {
    if (!revealsStealth(ctx, uid)) continue;
    const key = plan.get(uid);
    const cur = tilesInRange(ctx, uid, key, plan.dirOf(uid), pre);
    const had = frailJob(ctx, plan, uid, key, plan.dirOf(uid), contact);
    const spot = bestSpot(ctx, plan, uid, (k, dir) => tilesInRange(ctx, uid, k, dir, pre), cur,
      (k, dir) => { const v = frailJob(ctx, plan, uid, k, dir, contact); return v + 1e-9 >= had * FRAIL_JOB_KEEP ? v : false; });
    if (spot && (!pick || spot.s > pick.spot.s + 1e-9)) pick = { uid, spot };
  }
  if (pick) {
    plan.set(pick.uid, pick.spot.k);
    plan.dirs.set(pick.uid, pick.spot.dir);
    return true;
  }
  if (held >= 0) return false;
  const holding = new Set();
  for (const l of w.lanes) {
    const h = laneHeld(l, blockers);
    if (h >= 0) holding.add(l.tiles[h]);
  }
  const taken = new Set(plan.values());
  for (const [uid, key] of plan) {
    const r = ctx.rec(uid);
    if (!r || ctx.isToken(uid) || !isBlockerRec(r) || holding.has(key)) continue;
    for (let i = lane.tiles.length - 1; i >= 0; i--) {
      const k = lane.tiles[i];
      if (taken.has(k) || !ctx.canSit(uid, k, plan)) continue;
      plan.set(uid, k);
      plan.dirs.set(uid, bestLaneDir(ctx, uid, k, contactOf(ctx, plan)).dir);
      return true;
    }
  }
  return false;
}

/**
 * UV30: a neighbour stack trait (botPrtsTraits.js neighbourStackTraits, SERVER_ADD_BOND_POSITION) adds its amount to the
 * active alliances of the operator on the tile it feeds (one step along its facing, or against it: frontOf, as
 * support/meta.js frontPiece reads it) at every prep start or prep end. For each holder in the plan (uid order), the
 * operator on its fed tile is weighed by its alliances active on the plan's board (computeBonds), the ones she plays
 * (her focus and second alliances) first: a better operator of the plan moves there when it can legally stand there
 * (ctx.canSit), the one it displaces taking its tile when that one can stand there (else the tile must be free); moved
 * dealers face their best lane. With no such move, the holder turns to face a better operator already next to it. The
 * holders and the operators moved onto a fed tile are not moved again in the pass. True when the plan changed.
 */
function refineNeighbour(ctx, plan) {
  const holders = [];
  for (const [uid] of plan) {
    const p = ctx.byUid.get(uid);
    if (!p || p.kind !== 'chess') continue;
    const traits = neighbourStackTraits(ctx.gd, ctx.gd.chess(p.id));
    if (traits.length) holders.push({ uid, sides: [...new Set(traits.map((t) => t.side))] });
  }
  if (!holders.length) return false;
  holders.sort((a, b) => a.uid - b.uid);
  // the plan's board as computeBonds reads one (positionPlanSteps does the same): its alliances active on that board
  const board = new Map();
  for (const [uid, key] of plan) {
    const p = ctx.byUid.get(uid);
    if (p) board.set(key, p);
  }
  const inPlan = new Set(plan.keys());
  const bonds = computeBonds(ctx.gd, {
    board,
    hand: (ctx.ps.hand || []).filter((p) => p && !inPlan.has(p.uid)),
    layers: ctx.ps.layers,
    bondCountBonus: ctx.ps.bondCountBonus,
  });
  const st = prtsState(ctx.ps);
  const plays = new Set([st.focus, ...(Array.isArray(st.seconds) ? st.seconds : [])].filter(Boolean));
  const scoreOf = (uid) => {
    const p = uid == null ? null : ctx.byUid.get(uid);
    if (!p || p.kind !== 'chess') return [0, 0];
    const active = (ctx.gd.chess(p.id)?.bonds || []).filter((b) => bonds[b]?.active);
    return [active.filter((b) => plays.has(b)).length, active.length];
  };
  const better = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
  const at = () => new Map([...plan].map(([uid, key]) => [key, uid]));
  const locked = new Set(holders.map((h) => h.uid));
  let changed = false;
  for (const h of holders) {
    const [r, c] = parseKey(plan.get(h.uid));
    for (const side of h.sides) {
      const occupant = at();
      const [fr, fc] = frontOf(r, c, plan.dirOf(h.uid), side);
      const fed = tileKey(fr, fc);
      const occ = occupant.get(fed) ?? null;
      const occScore = scoreOf(occ);
      let pick = null;
      for (const [uid, key] of plan) {
        if (uid === h.uid || uid === occ || locked.has(uid) || ctx.isToken(uid)) continue;
        const s = scoreOf(uid);
        if (!better(s, pick ? pick.s : occScore)) continue;
        if (!ctx.canSit(uid, fed, plan)) continue;
        if (occ != null && (locked.has(occ) || !ctx.canSit(occ, key, plan))) continue;
        pick = { uid, key, s };
      }
      if (pick) {
        plan.set(pick.uid, fed);
        if (occ != null) plan.set(occ, pick.key);
        const contact = contactOf(ctx, plan);
        for (const [uid, key] of [[pick.uid, fed], [occ, pick.key]]) {
          if (uid == null || ctx.isHeal(uid) || !(ctx.dps(uid) > 0)) continue;
          plan.dirs.set(uid, bestLaneDir(ctx, uid, key, contact).dir);
        }
        locked.add(pick.uid);
        changed = true;
        continue;
      }
      // no legal move: the holder faces a better operator already next to it
      let turn = null;
      for (const dir of PLAN_DIRS) {
        const [tr, tc] = frontOf(r, c, dir, side);
        const s = scoreOf(occupant.get(tileKey(tr, tc)));
        if (better(s, turn ? turn.s : occScore)) turn = { dir, s };
      }
      if (turn) {
        plan.dirs.set(h.uid, turn.dir);
        changed = true;
      }
    }
  }
  return changed;
}

/** The plan's pieces as computeBonds reads a board (positionPlanSteps does the same): its alliances on that board. */
function planBonds(ctx, plan) {
  const board = new Map();
  for (const [uid, key] of plan) {
    const p = ctx.byUid.get(uid);
    if (p) board.set(key, p);
  }
  const inPlan = new Set(plan.keys());
  return computeBonds(ctx.gd, {
    board,
    hand: (ctx.ps.hand || []).filter((p) => p && !inPlan.has(p.uid)),
    layers: ctx.ps.layers,
    bondCountBonus: ctx.ps.bondCountBonus,
  });
}

/**
 * UV30: the operators of `plan` an alliance active on the plan's board relocates in battle: a table row whose
 * `redeploys.cause` is 'jump' (botPrtsAllianceTable.js: Raid's "保留技力立即再部署" onto a tile next to an enemy,
 * addon/battle.js:414-482) at the tier the board reaches, for the operators its `who` names (members, ground
 * operators, all). A redeploy back onto the home tile (an immediate redeploy after a knock-out, a revive) leaves no post
 * the knock-out had not already left, so only a jump counts.
 */
function planJumpers(ctx, plan) {
  const bonds = planBonds(ctx, plan);
  const rows = Object.entries(bonds)
    .filter(([, b]) => b?.active)
    .map(([id, b]) => ({ id, tier: b.tier ?? 0, rd: allianceRow(id)?.redeploys }))
    .filter((x) => x.rd && x.rd.cause === 'jump' && x.tier >= (x.rd.tier ?? 1));
  const out = new Set();
  if (!rows.length) return out;
  for (const [uid] of plan) {
    const p = ctx.byUid.get(uid);
    if (!p || p.kind !== 'chess') continue;
    const rec = ctx.gd.chess(p.id);
    const own = rec?.bonds || [];
    const melee = basePositionClass(rec) === 'melee';
    if (rows.some((x) => (x.rd.who === 'members' ? own.includes(x.id) : x.rd.who === 'groundOps' ? melee : x.rd.who === 'allOps'))) {
      out.add(uid);
    }
  }
  return out;
}

/**
 * The ground lanes of the field model: { tiles (spawn to objective), set, n (the wave's enemies on it, the field
 * model's route counts) }, most loaded first (the tile list breaks ties). LAY1: routes with the same tiles are one lane
 * (as botPrtsWave.js prtsWaveRoutes reads them), their counts summed: the field model keeps one route per spawn route,
 * and the fixture's boards had six routes on one lane, so "a tile more than one lane crosses" and "the busiest lane no
 * holder took yet" read duplicates as other lanes.
 */
function groundLanes(ctx) {
  const lanes = new Map();
  for (const rt of ctx.model.routes) {
    if (rt.fly) continue;
    const id = rt.tiles.join(' ');
    const lane = lanes.get(id);
    if (lane) lane.n += Number(rt.n) || 0;
    else lanes.set(id, { tiles: rt.tiles, set: new Set(rt.tiles), n: Number(rt.n) || 0, id });
  }
  return [...lanes.values()].sort((a, b) => (b.n - a.n) || (a.id < b.id ? -1 : 1));
}

/**
 * UV30 (the owner's ruling, 2026-12-20: "fix the layout"): an operator an alliance relocates by a jump (planJumpers)
 * leaves its tile when it jumps; standing on a lane it opens that lane (measured on her real layouts: Ægir seed 42,
 * Raid's two members on the lanes' shared tiles near the objective jumped forward at 10 s and were knocked out there,
 * 6 leaks against 0 without Raid; Victoria seed 777, 13 against 8). A first version moved the jumpers off the lanes and
 * lost their reach (Victoria 14 leaks, Kazimierz seeds 777 / 1234 4 and 9 against 2 and 4).
 *
 * The owner's rule (2026-12-20, how good players set Raid up): every lane keeps a stable holder who does not jump, and
 * a jumper enters the fight by jumping, because the jump is what fires the landing buff and every deploy effect. The
 * sim jumps a member only with no ground enemy in its range (addon/battle.js:446, after its skill is ready or it has
 * not attacked for bb.no_attack_duration seconds since its deploy, :430-444) and lands it next to one of the most
 * advanced ground enemies wherever it stands (raidTargets :389, raidTile :324).
 *
 * LAY1, traced on the real battles of the five UV30 boards (I:/ClaudeCrew/work/lead-prts/lay1/tr-*.txt): where a
 * jumper stands does not change its first jump. On every board the jumpers on the lanes' objective-side tiles jumped at
 * 9-10 s in her default layout too, because no enemy had reached their range yet, and landed at the head of the wave
 * ahead of every holder (Victoria seed 777: the same battle tick for tick with the jumpers moved, 13 leaks both). Moving
 * them off the lanes (the UV30 copy) only made a jumper whose range the wave reached before its trigger jump as well:
 * Kazimierz seed 1234, a member on the lanes' shared tile that never jumped and held it in the default layout jumped at
 * 10 s from its new tile onto the other lane's front, was knocked out alone at 30.7 s, and the copy leaked 8 against 4.
 * What a jump leaves is its home tile, empty for the rest of the battle. So:
 *   - a jumper on a lane whose range no enemy reaches at home before its first trigger (firstArrivals, jumpTrigger)
 *     leaves anyway: it trades places with a staying blocker off the lanes (most block count first), who holds the lane
 *     tile it leaves; the jumper keeps its facing (its landing reach turns with it);
 *   - a jumper the wave reaches before its trigger fights where it stands like a holder and is not moved;
 *   - with no such jumper, or no staying blocker off the lanes to take its tile, the copy is not made (the rule from
 *     the board: too few staying blockers for the lanes the jumpers leave).
 * The stayers moved onto a lane face their best lane. True when the plan changed; the rehearsal judges it.
 */
function refineRedeployers(ctx, plan) {
  const jumpers = planJumpers(ctx, plan);
  if (!jumpers.size) return false;
  const lanes = groundLanes(ctx);
  // a road tile of the field model (its ground map, the planner's own reading) or a tile of a ground route
  const onLane = (key) => ctx.model.ground.has(key) || lanes.some((l) => l.set.has(key));
  const arrival = firstArrivals(ctx);
  const stays = (u) => !jumpers.has(u) && !ctx.isToken(u) && isBlockerRec(ctx.rec(u));
  // the jumpers that leave their tile at their first trigger: no enemy reaches their range at home before it
  const leaving = [...jumpers].filter((uid) => {
    const key = plan.get(uid);
    if (!key || !onLane(key)) return false;
    const [r, c] = parseKey(key);
    const t = jumpTrigger(ctx, uid);
    if (t == null) return false;
    let first = Infinity;
    for (const k of rangeTiles(ctx.rec(uid), r, c, plan.dirOf(uid))) first = Math.min(first, arrival.get(k) ?? Infinity);
    return first >= t;
  });
  if (!leaving.length) return false;
  // the busiest lanes' jumpers first (the wave's enemies on the lanes their tile is on), then by uid
  const load = (key) => lanes.reduce((s, l) => s + (l.set.has(key) ? l.n : 0), 0);
  leaving.sort((a, b) => (load(plan.get(b)) - load(plan.get(a))) || (a - b));
  const taken = new Set();
  let moved = false;
  for (const uid of leaving) {
    const from = plan.get(uid);
    let pick = null;
    for (const [other, key] of plan) {
      if (taken.has(other) || !stays(other) || onLane(key)) continue;
      if (!ctx.canSit(other, from, plan) || !ctx.canSit(uid, key, plan)) continue;
      // the stayer that reaches the lanes least where it stands gives up least, then the one that blocks most
      const reach = laneScore(ctx.model, ctx.rec(other), key, plan.dirOf(other));
      const block = Number(ctx.rec(other)?.stats?.blockCnt) || 0;
      if (!pick || reach < pick.reach - 1e-9 || (Math.abs(reach - pick.reach) <= 1e-9
        && (block > pick.block || (block === pick.block && other < pick.other)))) pick = { other, key, reach, block };
    }
    if (!pick) continue;
    plan.set(pick.other, from);
    plan.set(uid, pick.key);
    taken.add(pick.other);
    moved = true;
  }
  if (!moved) return false;
  // the stayers now on the lanes face their best lane; a jumper keeps its facing (its landing reach turns with it,
  // addon/battle.js:280-285)
  const front = contactOf(ctx, plan);
  for (const u of taken) {
    if (ctx.isHeal(u) || !(ctx.dps(u) > 0)) continue;
    plan.dirs.set(u, bestLaneDir(ctx, u, plan.get(u), front).dir);
  }
  return true;
}

/**
 * LAY1: per tile of a ground lane of the wave (prtsWaveRoutes: tiles from the gate), the game second its first enemy
 * reaches it: each spawn's time (wave spawns `time`) + the tile's index along its lane / the enemy's speed in tiles per
 * second (data stats.moveSpeed × the spawn's mods.speedMul × the sim's MOVE_SCALE, server/sim/ai.js:891,
 * server/sim/constants.js:15). Paths are walked tile by tile at that speed; a block on the way delays it (not read).
 */
function firstArrivals(ctx) {
  const out = new Map();
  const wave = ctx.m.wave;
  const lanes = prtsWaveRoutes(ctx.m).filter((l) => !l.fly);
  for (const s of Array.isArray(wave?.spawns) ? wave.spawns : []) {
    if (!s || s.tag === 'part' || typeof s.enemyKey !== 'string') continue;
    const ri = Number.isInteger(s.routeIndex) ? s.routeIndex : 0;
    const lane = lanes.find((l) => l.routes.includes(ri));
    const speed = (Number(ctx.gd.enemy(s.enemyKey)?.stats?.moveSpeed) || 0) * (Number(s.mods?.speedMul) || 1) * MOVE_SCALE;
    if (!lane || !(speed > 0)) continue;
    const t0 = Number(s.time) || 0;
    lane.tiles.forEach((k, i) => {
      const t = t0 + i / speed;
      if (!(out.get(k) <= t)) out.set(k, t);
    });
  }
  return out;
}

/**
 * LAY1: the game second a jumper's first jump comes due when no enemy is in its range (addon/battle.js:414-446): the
 * alliance's idle time (its table row's `redeploys.params.idle` field of bonds.json bb, from the deploy, :417, :430,
 * :443), or sooner a skill on a time SP charge that the profile table measured casting first (row `firstCast`; its skill
 * being ready is the other trigger, :442). null without an idle time.
 */
function jumpTrigger(ctx, uid) {
  const p = ctx.byUid.get(uid);
  const rec = p ? ctx.gd.chess(p.id) : null;
  let idle = null;
  for (const b of rec?.bonds || []) {
    const rd = allianceRow(b)?.redeploys;
    if (rd?.cause !== 'jump' || !rd.params?.idle) continue;
    const v = Number(ctx.gd.bond(b)?.bb?.[rd.params.idle]);
    if (Number.isFinite(v) && v >= 0) idle = idle == null ? v : Math.min(idle, v);
  }
  if (idle == null) return null;
  const row = prtsUnitRow(ctx.gd, p.id, { round: ctx.m.round });
  const cast = Number(row?.firstCast);
  return row?.skillCycle?.spType === 'time' && Number.isFinite(cast) && cast >= 0 ? Math.min(idle, cast) : idle;
}

/**
 * UV31: the operators of `plan` whose knock-out gives stacks (botPrtsKnockouts.js defeatGains: a knock-out stack trait
 * feeding an alliance active on the plan's board) and that an exit alliance brings back (a ground operator, support
 * isGroundOp: MELEE position), when such an alliance (a table row with `redeploys.cause` 'exit') is active on the plan's
 * board or is in her round plan (the focus or a second). Empty otherwise.
 */
function planDefeatStackers(ctx, plan) {
  const bonds = planBonds(ctx, plan);
  const st = prtsState(ctx.ps);
  const planned = [st.focus, ...(Array.isArray(st.seconds) ? st.seconds : [])]
    .some((id) => id && allianceRow(id)?.redeploys?.cause === 'exit');
  if (!activeExitAlliance(bonds) && !planned) return [];
  const out = [];
  for (const [uid] of plan) {
    const p = ctx.byUid.get(uid);
    if (!p || p.kind !== 'chess') continue;
    const rec = ctx.gd.chess(p.id);
    if (rec?.position !== 'MELEE') continue;
    if (defeatGains(ctx.gd, rec, (b) => !!bonds[b]?.active).size > 0) out.push(uid);
  }
  return out.sort((a, b) => a - b);
}

/**
 * UV31 (the owner's rule, 2026-12-20: an operator that gains stacks when knocked out wants to be knocked out as often as
 * possible, and the exit alliance brings it back to be knocked out again): each such operator (planDefeatStackers)
 * stands where the wave reaches it first, the operators who stay holding the lanes behind it. Per holder, by uid: the
 * ground lane it stands on (it keeps that lane held, from further forward), else the busiest ground lane no holder took
 * yet (groundLanes: the wave's enemies on it); on it, the legal tile nearest the spawn ahead of where it stands, free or
 * taken by an operator that is not a holder and may stand on the holder's tile (the two trade places: that one stays
 * behind it). Moved dealers face their best lane. True when the plan changed; the rehearsal judges it.
 * LAY1 (traced on the real battle, I:/ClaudeCrew/work/lead-prts/lay1/tr-defeat.txt): a holder on a tile more than one
 * lane crosses moves only by trading places with a blocker, who keeps that tile held. Ægir seed 1234: the holder on the
 * lanes' shared last tile moved to a free tile at the front of one lane, the shared tile stood empty, and the copy
 * leaked 8 against 4. On a board whose devour is active the copy is also dropped when its devour leaves more operators
 * down at battle start than the plan's (prtsRefinedPlans): Ægir seed 42, the trade put a non-member in front of a
 * member, which devoured it at 0 s. And with the devour active its members neither move nor trade here: their tiles
 * are the devour chain, which the devour copy arranges (refineDevour puts a knock-out stacker where it is devoured,
 * and the devour's knock-out is a knock-out its trait counts, core.js:572-574); Ægir seed 1234, with the shared-tile
 * rule, still moved two members and the battle gained 31 stacks against 60 and leaked 9 against 4.
 */
function refineDefeatStackers(ctx, plan) {
  const devour = planDevour(ctx, plan);
  const chain = (u) => !!devour?.units.get(u)?.member;
  const holders = planDefeatStackers(ctx, plan).filter((u) => !chain(u));
  if (!holders.length) return false;
  const lanes = groundLanes(ctx);
  if (!lanes.length) return false;
  const locked = new Set([...holders, ...[...plan.keys()].filter(chain)]);
  const taken = new Set();
  let moved = false;
  for (const uid of holders) {
    const from = plan.get(uid);
    const own = lanes.find((l) => l.set.has(from));
    const lane = own || lanes.find((l) => !taken.has(l)) || lanes[0];
    taken.add(lane);
    const at = own ? lane.tiles.indexOf(from) : lane.tiles.length;
    // LAY1: a tile more than one lane crosses holds them all; moving forward on one lane opens the others (lanes are
    // distinct tile lists, groundLanes)
    const shared = lanes.filter((l) => l.set.has(from)).length > 1;
    const occupant = new Map([...plan].map(([u, key]) => [key, u]));
    for (let i = 0; i < Math.min(at, lane.tiles.length); i++) {
      const key = lane.tiles[i];
      if (!ctx.canSit(uid, key, plan)) continue;
      const occ = occupant.get(key) ?? null;
      if (occ != null && (locked.has(occ) || ctx.isToken(occ) || !ctx.canSit(occ, from, plan))) continue;
      if (shared && (occ == null || !isBlockerRec(ctx.rec(occ)))) continue;
      plan.set(uid, key);
      if (occ != null) plan.set(occ, from);
      const front = contactOf(ctx, plan);
      for (const u of [uid, occ]) {
        if (u == null || ctx.isHeal(u) || !(ctx.dps(u) > 0)) continue;
        plan.dirs.set(u, bestLaneDir(ctx, u, plan.get(u), front).dir);
      }
      moved = true;
      break;
    }
  }
  return moved;
}

/**
 * LAY1: the battle-start devour on `plan`'s board (botPrtsDevour.js: the alliances computeBonds reads there, the chess
 * units' devour facts), or null when no devour alliance is active on it: { setup, units, bonds }.
 */
function planDevour(ctx, plan) {
  const bonds = planBonds(ctx, plan);
  const setup = devourSetup(ctx.gd, ctx.ps, bonds);
  if (!setup) return null;
  const pieces = [...plan.keys()].map((uid) => ctx.byUid.get(uid)).filter((p) => p && p.kind === 'chess');
  const round = Number.isInteger(ctx.m.round) && ctx.m.round > 0 ? ctx.m.round : 1;
  return { setup, units: devourUnits(ctx.gd, ctx.ps, pieces, setup, round), bonds };
}

/** LAY1: the devour of `plan` itself (devourOfLayout on its tiles and facings). */
function devourOnPlan(d, plan) {
  return devourOfLayout(d.setup, d.units, (uid) => plan.get(uid) ?? null, (uid) => plan.dirOf(uid));
}

/** LAY1: the battle's length for the devour's lost time: the wave's time limit (waves.js, gd.combatTimeLimit), 0 without. */
function devourSeconds(m) {
  const t = Number(m?.wave?.timeLimit);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

/**
 * Devour worths within this are equal: the profile table stores jobs.deals to two decimals (data/prts-unit-profiles.json
 * `jobs`), so a smaller difference is under what it measured. Measured without it on the fixture's Ægir boards
 * (I:/ClaudeCrew/work/lead-prts/lay1/devour1.txt): copies that differed by a few base ATK on the receiver (under 0.001)
 * changed the battles both ways (seed 777 0 → 1 leak, seed 1234 5 → 8).
 */
const DEVOUR_EPS = 0.01;

/**
 * LAY1 (the owner's brief, 2026-12-20): the devour alliance's members trade tiles so the chain ends on the member who
 * gains most, its early members those whose knock-out is cheapest or pays. The chain's shape is the tiles and facings:
 * which tile marks which (botPrtsDevour.js devourOfLayout) does not change when members trade member tiles and each
 * takes the facing of the tile it moves to, so only who stands where changes. Start: the tiles ranked by the marks they
 * make (most first), then the marks they take (fewest first); the members by measured deals (the profile table, most
 * first), a member whose knock-out gives stacks to an alliance active on the board (botPrtsKnockouts.js defeatGains)
 * last, so it stands where it is devoured. Then pairwise trades while the devour's worth grows (devourWorth: each
 * operator's deals × the factor the devour gives it: a marker's ATK gain, an operator left down its lost time), then
 * more knock-outs that pay, then fewer left down; from that start and from the plan's own arrangement, the better one.
 * Members carrying the four-way item keep the plan (their marks move with the item). True when the plan changed
 * and the devour's worth beats the plan's; no simulation: the rehearsal judges it.
 */
function refineDevour(ctx, plan) {
  const d = planDevour(ctx, plan);
  if (!d) return false;
  const members = [...plan.keys()].filter((uid) => d.units.get(uid)?.member).sort((a, b) => a - b);
  if (members.length < 2 || members.some((uid) => d.units.get(uid).fourWay)) return false;
  const slots = members.map((uid) => ({ key: plan.get(uid), dir: plan.dirOf(uid) }));
  const seconds = devourSeconds(ctx.m);
  const pays = (uid) => {
    const p = ctx.byUid.get(uid);
    return defeatGains(ctx.gd, p ? ctx.gd.chess(p.id) : null, (b) => b === d.setup.id || !!d.bonds[b]?.active).size > 0;
  };
  // asg[i]: the slot member i stands on
  const score = (asg) => {
    const at = new Map(members.map((uid, i) => [uid, slots[asg[i]]]));
    const dv = devourOfLayout(d.setup, d.units, (uid) => at.get(uid)?.key ?? plan.get(uid) ?? null,
      (uid) => at.get(uid)?.dir ?? plan.dirOf(uid));
    let paid = 0;
    for (const uid of dv.knocked) if (pays(uid)) paid++;
    return [devourWorth(d.units, dv, seconds), paid, -dv.down.size];
  };
  const better = (a, b) => a[0] > b[0] + DEVOUR_EPS
    || (Math.abs(a[0] - b[0]) <= DEVOUR_EPS && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
  const legal = (i, s) => ctx.canSit(members[i], slots[s].key, plan);
  // the start: tiles by marks made, then marks taken (on the plan's own devour: the shape does not depend on who)
  const now = devourOnPlan(d, plan);
  const slotRank = members.map((uid, s) => ({ s, made: (now.markedBy.get(uid) || []).length, taken: now.hits.get(uid) || 0 }))
    .sort((a, b) => (b.made - a.made) || (a.taken - b.taken) || (a.s - b.s)).map((x) => x.s);
  const memberRank = members.map((uid, i) => i).sort((a, b) => ((pays(members[a]) ? 1 : 0) - (pays(members[b]) ? 1 : 0))
    || (d.units.get(members[b]).deals - d.units.get(members[a]).deals) || (members[a] - members[b]));
  const greedy = new Array(members.length).fill(-1);
  const used = new Set();
  for (const i of memberRank) {
    const s = slotRank.find((x) => !used.has(x) && legal(i, x));
    if (s == null) break;
    greedy[i] = s;
    used.add(s);
  }
  const identity = members.map((_, i) => i);
  const climb = (start) => {
    let cur = start;
    let curS = score(cur);
    for (let pass = 0; pass < members.length; pass++) { // loop-cap: one pass per member (≤ the board's 9 operators)
      let improved = false;
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          if (!legal(i, cur[j]) || !legal(j, cur[i])) continue;
          const nx = cur.slice();
          [nx[i], nx[j]] = [nx[j], nx[i]];
          const s = score(nx);
          if (better(s, curS)) {
            cur = nx;
            curS = s;
            improved = true;
          }
        }
      }
      if (!improved) break;
    }
    return { asg: cur, s: curS };
  };
  const base = score(identity);
  let best = climb(identity);
  if (!greedy.includes(-1)) {
    const g = climb(greedy);
    if (better(g.s, best.s)) best = g;
  }
  if (!better(best.s, base)) return false;
  members.forEach((uid, i) => {
    plan.set(uid, slots[best.asg[i]].key);
    plan.dirs.set(uid, slots[best.asg[i]].dir);
  });
  return true;
}

const ADJ_N4 = Object.freeze([[-1, 0], [1, 0], [0, -1], [0, 1]]);
const ADJ_N8 = Object.freeze([
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
]);
const STACK_AREA_SCALING_KEY = /attrByBond|damageScaleByBond|respawnTimeByBond/;
const STACK_AREA_EPS = 1e-6;
const STACK_AREA_MAX_PASSES = 4;
const STACK_AREA_LANE_KEEP = 0.45;

/**
 * UV3: collects every active positional stack area on `plan`'s board with zero hardcoded IDs:
 *   - `adjacent`: alliances whose ALLIANCE_TABLE row has an active `reach: 'adjacent'` effect (4 orthogonal tiles,
 *     or 8 surrounding tiles past its `wide` stack milestone, matching addon/battle.js:237-264).
 *   - `frontGrants`: holders whose in-battle `ADD_BOND` / `give_garrion_to_front` trait grants a stack-scaling stat
 *     trait to the tile directly in front of them (matching garrisons/battle.js:115-178).
 */
function activeStackAreas(ctx, plan) {
  const bonds = planBonds(ctx, plan);
  const adjacent = [];
  for (const [bondId, b] of Object.entries(bonds)) {
    if (!b?.active) continue;
    const info = adjacentStackAreaInfo(ctx.gd, bondId, b.tier ?? 1, b.layers ?? 0);
    if (!info) continue;
    const members = new Set();
    for (const [uid] of plan) {
      const p = ctx.byUid.get(uid);
      if (!p || p.kind !== 'chess') continue;
      if (pieceBonds(ctx.gd, p, ctx.m.rules).includes(bondId)) members.add(uid);
    }
    if (members.size > 0) adjacent.push({ ...info, members });
  }

  const frontGrants = [];
  for (const [uid] of plan) {
    const p = ctx.byUid.get(uid);
    if (!p || p.kind !== 'chess') continue;
    const rec = ctx.gd.chess(p.id);
    for (const gid of rec?.garrisonIds || []) {
      const g = ctx.gd.garrison(gid);
      if (!g || g.eventType !== 'IN_BATTLE') continue;
      if (g.effectKey !== 'ADD_BOND' && g.battleRuneKey !== 'give_garrion_to_front') continue;
      const desc = g.desc || '';
      if (desc.includes('所有') || desc.includes('同一行最右边')) continue;
      const giveId = g.bbStr?.give_garrison_id ?? g.bbStr?.give_garrion_id;
      const g2 = giveId ? ctx.gd.garrison(giveId) : null;
      if (!g2 || g2.eventType !== 'IN_BATTLE' || !STACK_AREA_SCALING_KEY.test(g2.effectKey || '')) continue;
      const bondIds = String(g2.bbStr?.bond_id || '').split(',').map((s) => s.trim()).filter(Boolean);
      let activeLayers = 0;
      for (const bid of bondIds) {
        if (bonds[bid]?.active) activeLayers += Number(bonds[bid].layers) || 0;
      }
      const steps = Math.floor(activeLayers / Math.max(1, Number(g2.bb?.divide_num || 1)));
      const perStep = Math.max(
        Number(g2.bb?.attack_speed || 0),
        Number(g2.bb?.atk || 0) * 100,
        Number(g2.bb?.damage_scale || 0) * 100,
        0,
      );
      const strength = steps * perStep;
      if (strength > 0) {
        frontGrants.push({ uid, strength, needBond: g.bbStr?.check_bond_id || null });
      }
    }
  }

  return { adjacent, frontGrants };
}

function stackAreaCarryWeight(ctx, uid) {
  if (ctx.isToken(uid) || ctx.isHeal(uid)) return 0;
  const p = ctx.byUid.get(uid);
  if (!p || p.kind !== 'chess') return 0;
  const row = prtsUnitRow(ctx.gd, p.id, { round: ctx.m.round });
  const base = Math.max(row?.jobs?.deals || 0, ctx.dps(uid) || 0);
  if (!(base > 0)) return 0;
  const itemCount = Array.isArray(p.items) ? p.items.length : 0;
  return base * (1 + 0.15 * itemCount);
}

function stackAreaCoveredTiles(area, plan) {
  const offs = area.wide ? ADJ_N8 : ADJ_N4;
  const covered = new Set();
  for (const mUid of area.members) {
    const key = plan.get(mUid);
    if (!key) continue;
    const [mr, mc] = parseKey(key);
    for (const [dr, dc] of offs) covered.add(tileKey(mr + dr, mc + dc));
  }
  return covered;
}

function stackAreaScore(ctx, plan, areas, weights) {
  let total = 0;
  for (const area of areas.adjacent) {
    const covered = stackAreaCoveredTiles(area, plan);
    for (const [uid, key] of plan) {
      if (area.members.has(uid)) continue;
      const w = weights.get(uid) || 0;
      if (w > 0 && covered.has(key)) total += w * area.strength;
    }
  }

  if (areas.frontGrants.length) {
    const byTile = new Map([...plan].map(([u, k]) => [k, u]));
    for (const fg of areas.frontGrants) {
      const hKey = plan.get(fg.uid);
      if (!hKey) continue;
      const [hr, hc] = parseKey(hKey);
      const [fr, fc] = frontOf(hr, hc, plan.dirOf(fg.uid));
      const occ = byTile.get(tileKey(fr, fc));
      if (occ == null || occ === fg.uid) continue;
      const w = weights.get(occ) || 0;
      if (!(w > 0)) continue;
      if (fg.needBond) {
        const occPiece = ctx.byUid.get(occ);
        if (!occPiece || !pieceBonds(ctx.gd, occPiece, ctx.m.rules).includes(fg.needBond)) continue;
      }
      total += w * fg.strength;
    }
  }

  return total;
}

/**
 * UV3: proposes a refined layout putting high-DPS non-member carries inside active positional stack areas (adjacent
 * alliance auras and front-tile in-battle stack-stat grants). Only proposes a candidate; rehearsal decides (P4).
 * True when the plan changed and strictly improved weighted stack-area coverage.
 */
function refineStackAreas(ctx, plan) {
  const areas = activeStackAreas(ctx, plan);
  if (!areas.adjacent.length && !areas.frontGrants.length) return false;

  const uids = [...plan.keys()].sort((a, b) => a - b);
  const weights = new Map(uids.map((uid) => [uid, stackAreaCarryWeight(ctx, uid)]));
  if (!uids.some((uid) => (weights.get(uid) || 0) > 0)) return false;

  const roadTiles = new Set();
  for (const rt of ctx.model.routes || []) {
    if (rt.fly) continue;
    for (const k of rt.tiles || []) roadTiles.add(k);
  }
  const frontGrantUids = new Set(areas.frontGrants.map((fg) => fg.uid));

  const laneOk = (uid, oldKey, newKey, contact) => {
    if (oldKey === newKey || ctx.isHeal(uid) || ctx.isToken(uid)) return true;
    const oldBest = bestLaneDir(ctx, uid, oldKey, contact).score;
    if (!(oldBest > 0)) return true;
    const newBest = bestLaneDir(ctx, uid, newKey, contact).score;
    return newBest >= STACK_AREA_LANE_KEEP * oldBest;
  };

  const blockerSafe = (uidA, keyA, uidB, keyB) => {
    const aBlock = isBlockerRec(ctx.rec(uidA));
    const bBlock = uidB != null && isBlockerRec(ctx.rec(uidB));
    if (aBlock && roadTiles.has(keyA) && !roadTiles.has(keyB) && !bBlock) return false;
    if (bBlock && roadTiles.has(keyB) && !roadTiles.has(keyA) && !aBlock) return false;
    return true;
  };

  const evalMove = (apply, revert) => {
    apply();
    const s = stackAreaScore(ctx, plan, areas, weights);
    revert();
    return s;
  };

  const baseScore = stackAreaScore(ctx, plan, areas, weights);
  let curScore = baseScore;

  for (let pass = 0; pass < STACK_AREA_MAX_PASSES; pass++) {
    const contact = contactOf(ctx, plan);
    const byTile = new Map([...plan].map(([u, k]) => [k, u]));
    const targetTiles = new Set();
    const uncoveredByArea = [];

    for (const area of areas.adjacent) {
      const covered = stackAreaCoveredTiles(area, plan);
      for (const k of covered) targetTiles.add(k);
      const uncov = uids.filter((uid) => !area.members.has(uid) && (weights.get(uid) || 0) > 0 && !covered.has(plan.get(uid)));
      if (uncov.length) uncoveredByArea.push({ area, uncov });
    }
    for (const fg of areas.frontGrants) {
      const hKey = plan.get(fg.uid);
      if (!hKey) continue;
      const [hr, hc] = parseKey(hKey);
      const [fr, fc] = frontOf(hr, hc, plan.dirOf(fg.uid));
      targetTiles.add(tileKey(fr, fc));
    }

    const sortedTargets = [...targetTiles].sort();
    let best = null;
    const consider = (cand) => {
      const delta = cand.score - curScore;
      if (!(delta > STACK_AREA_EPS)) return;
      if (!best || delta > best.delta + STACK_AREA_EPS
        || (Math.abs(delta - best.delta) <= STACK_AREA_EPS && cand.lane > best.lane + STACK_AREA_EPS)) {
        best = { ...cand, delta };
      }
    };

    // 1 & 2: move an uncovered carry to an empty aura/front tile, or swap with its occupant.
    for (const uid of uids) {
      if (!((weights.get(uid) || 0) > 0)) continue;
      const fromKey = plan.get(uid);
      const inUncovered = uncoveredByArea.some((x) => x.uncov.includes(uid))
        || areas.frontGrants.length > 0;
      if (!inUncovered) continue;
      for (const targetKey of sortedTargets) {
        if (targetKey === fromKey) continue;
        const occ = byTile.get(targetKey) ?? null;
        if (occ === uid) continue;
        if (!ctx.canSit(uid, targetKey, plan)) continue;
        if (occ != null && !ctx.canSit(occ, fromKey, plan)) continue;
        if (!blockerSafe(uid, fromKey, occ, targetKey)) continue;
        if (!laneOk(uid, fromKey, targetKey, contact)) continue;
        if (occ != null && !laneOk(occ, targetKey, fromKey, contact)) continue;

        const score = evalMove(
          () => {
            plan.set(uid, targetKey);
            if (occ != null) plan.set(occ, fromKey);
          },
          () => {
            plan.set(uid, fromKey);
            if (occ != null) plan.set(occ, targetKey);
          },
        );
        if (score > curScore + STACK_AREA_EPS) {
          const lane = bestLaneDir(ctx, uid, targetKey, contact).score;
          consider({ kind: 'move', uid, fromKey, occ, targetKey, score, lane });
        }
      }
    }

    // 3: shift an adjacent-aura member to an empty legal tile covering an uncovered carry.
    for (const { area, uncov } of uncoveredByArea) {
      const offs = area.wide ? ADJ_N8 : ADJ_N4;
      const candidateEmpties = new Set();
      for (const cUid of uncov) {
        const [cr, cc] = parseKey(plan.get(cUid));
        for (const [dr, dc] of offs) {
          const k = tileKey(cr - dr, cc - dc);
          if (!byTile.has(k)) candidateEmpties.add(k);
        }
      }
      const memberUids = [...area.members].sort((a, b) => a - b);
      const empties = [...candidateEmpties].sort();
      for (const mUid of memberUids) {
        const fromKey = plan.get(mUid);
        for (const emptyKey of empties) {
          if (emptyKey === fromKey || !ctx.canSit(mUid, emptyKey, plan)) continue;
          if (!blockerSafe(mUid, fromKey, null, emptyKey)) continue;
          if (!laneOk(mUid, fromKey, emptyKey, contact)) continue;
          const score = evalMove(
            () => { plan.set(mUid, emptyKey); },
            () => { plan.set(mUid, fromKey); },
          );
          if (score > curScore + STACK_AREA_EPS) {
            const lane = bestLaneDir(ctx, mUid, emptyKey, contact).score;
            consider({ kind: 'move', uid: mUid, fromKey, occ: null, targetKey: emptyKey, score, lane });
          }
        }
      }
    }

    // 4: turn a front-grant holder to face a higher-value adjacent carry.
    for (const fg of areas.frontGrants) {
      const hKey = plan.get(fg.uid);
      if (!hKey) continue;
      const [hr, hc] = parseKey(hKey);
      const oldDir = plan.dirOf(fg.uid);
      for (const dir of PLAN_DIRS) {
        if (dir === oldDir) continue;
        const [fr, fc] = frontOf(hr, hc, dir);
        const targetUid = byTile.get(tileKey(fr, fc));
        if (targetUid == null || !((weights.get(targetUid) || 0) > 0)) continue;
        const score = evalMove(
          () => { plan.dirs.set(fg.uid, dir); },
          () => { plan.dirs.set(fg.uid, oldDir); },
        );
        if (score > curScore + STACK_AREA_EPS) {
          consider({ kind: 'turn', uid: fg.uid, dir, score, lane: 0 });
        }
      }
    }

    if (!best) break;
    if (best.kind === 'turn') {
      plan.dirs.set(best.uid, best.dir);
    } else {
      plan.set(best.uid, best.targetKey);
      if (best.occ != null) plan.set(best.occ, best.fromKey);
      const afterContact = contactOf(ctx, plan);
      const moved = best.occ != null
        ? [[best.uid, best.targetKey], [best.occ, best.fromKey]]
        : [[best.uid, best.targetKey]];
      for (const [mUid, mKey] of moved) {
        if (frontGrantUids.has(mUid) || ctx.isHeal(mUid) || !(ctx.dps(mUid) > 0)) continue;
        plan.dirs.set(mUid, bestLaneDir(ctx, mUid, mKey, afterContact).dir);
      }
    }
    curScore = best.score;
  }

  return curScore > baseScore + STACK_AREA_EPS;
}

/** UV3: the positional stack-area copy of `plan` (refineStackAreas) on its own, or null when it changes nothing. */
export function prtsStackAreaPlan(m, ps, chosen, plan) {
  if (!plan || !plan.size) return null;
  const next = copyPlan(plan);
  return refineStackAreas(refineContext(m, ps, chosen), next) ? next : null;
}

/** LAY1: the devour copy of `plan` (refineDevour) on its own, or null when it changes nothing. */
export function prtsDevourPlan(m, ps, chosen, plan) {
  if (!plan || !plan.size || !m.wave) return null;
  const next = copyPlan(plan);
  return refineDevour(refineContext(m, ps, chosen), next) ? next : null;
}

/**
 * LAY1: the devour of `plan` on its board, for tests and measurements: { markedBy, gains, knocked, revived, down,
 * stacks } (botPrtsDevour.js devourOfLayout), or null when no devour alliance is active on it.
 */
export function prtsPlanDevour(m, ps, chosen, plan) {
  if (!plan || !plan.size) return null;
  const d = planDevour(refineContext(m, ps, chosen), plan);
  return d ? devourOnPlan(d, plan) : null;
}

/** UV31: the knock-out stackers copy of `plan` (refineDefeatStackers) on its own, or null when it changes nothing. */
export function prtsDefeatStackerPlan(m, ps, chosen, plan) {
  if (!plan || !plan.size || !m.wave) return null;
  const next = copyPlan(plan);
  return refineDefeatStackers(refineContext(m, ps, chosen), next) ? next : null;
}

/**
 * UV30: the jumpers-off-the-lanes copy of `plan` (refineRedeployers) on its own, or null when it changes nothing (no
 * operator an active alliance relocates by a jump stands on a lane, or no legal arrangement holds the lanes with
 * operators who stay). For tests and measurements; prtsRefinedPlans makes the same copy.
 */
export function prtsRedeployerPlan(m, ps, chosen, plan) {
  if (!plan || !plan.size || !m.wave) return null;
  const next = copyPlan(plan);
  return refineRedeployers(refineContext(m, ps, chosen), next) ? next : null;
}

const REFINE_STEPS = Object.freeze({
  redeployers: refineRedeployers,
  defeat: refineDefeatStackers,
  devour: refineDevour,
  stackArea: refineStackAreas,
  neighbour: refineNeighbour,
  front: refineFrontRow,
  facing: refineFacings,
  facing1: (ctx, plan) => refineFacings(ctx, plan, { only: 1 }),
  mire: refineMire,
  summon: (ctx, plan) => refineSummons(ctx, plan, 0),
  summon2: (ctx, plan) => refineSummons(ctx, plan, 1),
  frail: refineFrail,
  hazard: (ctx, plan) => refineFrail(ctx, plan, { all: true }),
  air: refineAir,
  early: refineEarly,
  stealth: refineStealth,
});

/** The refinement orders of prtsRefinedPlans, by expected effect (the measured rounds). */
const REFINE_ORDERS = Object.freeze([['facing1', 'mire', 'summon'], ['summon'], ['front', 'facing1'], ['facing'], ['summon2'], ['facing1']]);
/** Rows 6a / 6l: the general refinements a wave candidate is also tried with, after the singles (prtsRefinedPlans). */
const THREAT_TAIL = Object.freeze(['facing1', 'mire', 'summon']);
/**
 * UV30: an alliance member onto the tile a neighbour stack trait feeds (refineNeighbour), right behind the first refined
 * copy (and the wave steps): it changes the plan only when a holder is fielded, so on any other board it takes no slot.
 */
const NEIGHBOUR_ORDER = Object.freeze(['neighbour']);
/**
 * UV30: the operators an alliance relocates by a jump off the lanes, the lanes held by operators who stay
 * (refineRedeployers), ahead of the neighbour copy: it changes the plan only on a board with such an operator on a lane.
 */
const REDEPLOY_ORDER = Object.freeze(['redeployers']);
/**
 * UV31: the knock-out stackers forward on the lanes (refineDefeatStackers), right after the jumpers' copy: it changes the
 * plan only on a board with such an operator while an exit alliance is active or planned, so elsewhere it takes no slot.
 */
const DEFEAT_ORDER = Object.freeze(['defeat']);
/**
 * LAY1: the devour alliance's members re-ordered along the chain (refineDevour), right after the knock-out stackers'
 * copy: it changes the plan only on a board whose devour is active, so elsewhere it takes no slot.
 */
const DEVOUR_ORDER = Object.freeze(['devour']);
/**
 * UV3: high-DPS carries positioned inside active adjacent stack auras / front-tile stack grants (refineStackAreas),
 * right after the devour copy: it changes the plan only when an active positional stack area can cover more carry DPS,
 * so elsewhere it takes no slot.
 */
const STACK_AREA_ORDER = Object.freeze(['stackArea']);

/**
 * Rows 6l / 6l2: the wave steps the coming wave calls for, most important first (a tuning choice of this bot): the frail
 * units out of the ranged / area lanes, anti-air on the flyers' lane, everyone off the death / attack areas, stealth
 * coverage, the dealers facing the area enemies' approach.
 */
function waveSteps(w) {
  const out = [];
  if (waveThreat(w)) out.push('frail');
  if (w.air) out.push('air');
  if (w.lanes.some((l) => l.deathR > 0 || l.areaR > 0)) out.push('hazard');
  if (w.stealth) out.push('stealth');
  if (w.lanes.some((l) => !l.fly && l.deathN + l.areaN > 0)) out.push('early');
  return out;
}

/**
 * Refined copies of `plan` worth a rehearsal slot, by expected effect (the measured rounds: a summon's tile and a
 * dealer's facing each turned a leaking round into a clean one): every refinement together, the summons on their best
 * guessed tile alone, the facings alone, the summons on their second guess, the front row with its facings. A wave that
 * calls for wave steps (waveSteps: ranged / area lanes, flyers, death areas, stealth) puts them all together second,
 * then — after the front row — each alone and all with the general refinements (rows 6a / 6l / 6l2): at most
 * 2 + waveSteps (≤ 5) more copies. UV30: a fielded neighbour stack trait adds one copy with an alliance member on its fed
 * tile (refineNeighbour), right after the first copy and the wave steps. Copies equal to `plan` or to each other are
 * left out (a step that changes nothing takes no slot). No randomness, no simulation: the rehearsal judges them.
 */
export function prtsRefinedPlans(m, ps, chosen, plan) {
  if (!plan || !plan.size || !m.wave) return [];
  const ctx = refineContext(m, ps, chosen);
  const seen = new Set([planSignature(plan)]);
  const out = [];
  const w = prtsWaveSummary(m, ps);
  tracePrtsWave(m, ps);
  // the wave steps together second, behind the measured best refinement, so a count of 6 (3 refined slots) tries them;
  // each alone and all with the general refinements after the front row (round 4 of the recorded match,
  // I:/ClaudeCrew/work/lead-prts/wave/meas4b.log: a threat variant before it pushed the front-row variant, the round's
  // best, out of a count of 6)
  const steps = waveSteps(w);
  const orders = steps.length
    ? [REFINE_ORDERS[0], steps, REDEPLOY_ORDER, DEFEAT_ORDER, DEVOUR_ORDER, STACK_AREA_ORDER, NEIGHBOUR_ORDER,
      REFINE_ORDERS[1], REFINE_ORDERS[2], ...(steps.length > 1 ? steps.map((s) => [s]) : []), [...steps, ...THREAT_TAIL],
      ...REFINE_ORDERS.slice(3)]
    : [REFINE_ORDERS[0], REDEPLOY_ORDER, DEFEAT_ORDER, DEVOUR_ORDER, STACK_AREA_ORDER, NEIGHBOUR_ORDER,
      ...REFINE_ORDERS.slice(1)];
  // LAY1: on a board whose devour is active a copy that moves or turns a unit changes who devours whom; one whose devour
  // leaves more operators down at battle start than the plan's is not offered (the refinements do not read the devour)
  const devour = planDevour(ctx, plan);
  const downAtStart = (pl) => devourOnPlan(devour, pl).down.size;
  const baseDown = devour ? downAtStart(plan) : 0;
  for (const names of orders) {
    const next = copyPlan(plan);
    let any = false;
    // (fork, the theater's layout record) which step moved or turned which unit: read around each step, never fed back
    const touched = new Map();
    for (const name of names) {
      const before = planPlaces(next);
      const changed = REFINE_STEPS[name](ctx, next);
      any = changed || any;
      if (!changed) continue;
      for (const [uid, key] of next) {
        if (before.get(uid) === `${key}|${next.dirOf(uid)}`) continue;
        if (!touched.has(uid)) touched.set(uid, []);
        if (!touched.get(uid).includes(name)) touched.get(uid).push(name);
      }
    }
    if (!any) continue;
    if (devour && downAtStart(next) > baseDown) continue;
    const sig = planSignature(next);
    if (seen.has(sig)) continue;
    seen.add(sig);
    next.label = refinedLabel(ctx, plan, next, names, touched);
    out.push(next);
  }
  return out;
}

/**
 * The candidate list with refined copies of its first plan right behind it: about half of the rehearsal budget's other
 * slots (at least one), the list never longer than it was, so a prep simulates as many battles as before.
 * A budget above FIXED_REHEARSAL_SLOTS (sweeps and tests only) keeps every plan of the list and fills the slots left with
 * refined copies of the next plans in turn, up to `budget` candidates, all distinct; no randomness, no simulation.
 */
function withRefinedPlans(m, ps, chosen, plans, budget) {
  const slots = Math.ceil((budget - 1) / 2);
  if (plans.length < 2 || slots < 1) return plans;
  const extended = budget > FIXED_REHEARSAL_SLOTS;
  const extra = prtsRefinedPlans(m, ps, chosen, plans[0]).slice(0, slots);
  if (!extra.length && !extended) return plans;
  const seen = new Set();
  const out = [];
  const add = (pl) => {
    const sig = planSignature(pl);
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push(pl);
  };
  for (const pl of [plans[0], ...extra, ...plans.slice(1)]) add(pl);
  if (!extended) return out.slice(0, plans.length);
  for (const base of plans.slice(1)) {
    if (out.length >= budget) break;
    for (const pl of prtsRefinedPlans(m, ps, chosen, base)) {
      if (out.length >= budget) break;
      add(pl);
    }
  }
  // (fork, sweeps at 40) deeper: the refined copies of the list's refined copies, in list order, until the budget is full
  // or nothing new comes; every candidate stays distinct, so a board that cannot fill the budget rehearses fewer
  for (let i = 1; i < out.length && out.length < budget; i++) { // loop-cap: the list, at most `budget` (≤ 64) entries
    for (const pl of prtsRefinedPlans(m, ps, chosen, out[i])) {
      if (out.length >= budget) break;
      add(pl);
    }
  }
  return out.slice(0, budget);
}

/**
 * Row 8d: the engine-constrained candidate of a lineup (botPrtsRetrigger.js engineFixedTiles): the when-obtained
 * operator her re-trigger sources fire on the tile their rule picks, each re-trigger operator behind it, and the rest
 * planned around them with the default parameters. With a strategy source the tiles its rule would pick before the
 * engine's stay free. `avoid`: tiles no piece takes (the infection tiles of a safe plan); a fixed tile among them, or a
 * rest the planner cannot place whole, gives no candidate. `basePlan` gives the engine's tile without a strategy source.
 */
function* engineConstrainedPlanSteps(m, ps, chosen, { avoid = null, basePlan = null } = {}) {
  const st = prtsEngineState(m, ps);
  const fixed = engineFixedTiles(m, ps, chosen, { st, plan: basePlan });
  if (!fixed.length) return null;
  if (avoid && fixed.some((f) => avoid.has(f.key))) return null;
  const fixedUids = new Set(fixed.map((f) => f.uid));
  const rest = chosen.filter((p) => !fixedUids.has(p.uid));
  const occupied = new Set([...fixed.map((f) => f.key), ...(avoid || [])]);
  if (st.band.length) {
    for (const k of tilesBeforeBandTile(ps, fixed[0].key)) occupied.add(k);
  }
  const sub = yield* prtsPlanLayoutSteps(m, ps, rest, LAYOUT_PARAMS, { occupied });
  if (!sub || sub.size !== rest.length) return null;
  const plan = new LayoutPlan();
  for (const f of fixed) {
    plan.set(f.uid, f.key);
    plan.dirs.set(f.uid, f.dir);
  }
  for (const [uid, k] of sub) {
    plan.set(uid, k);
    if (sub.dirs?.has(uid)) plan.dirs.set(uid, sub.dirs.get(uid));
  }
  return plan;
}

/**
 * Row 8d, the post-rehearsal step of the re-trigger engine (generalises the old band_lisa swap; the name is kept):
 * botPrtsRetrigger.js enforceEngineLayout puts the fielded engine operator on the tile the strategy's rule picks
 * ((b.col - a.col) || (a.row - b.row), server/sim/content/bands/meta.js) and each fielded re-trigger operator behind it,
 * by role-safe swaps (blockers, healers, anti-air while the wave flies), unless her LP is in danger; then the seat's
 * engine is synced (sale lock) and traced. True when a piece moved.
 */
export function optimizeLisaGainTrigger(m, ps) {
  if (!ps) return false;
  const gd = gdOf(m, ps);
  if (m.round > gd.bossRound) return false;
  const st = prtsEngineSync(m, ps);
  if (!st.active) return false;
  const layout = enforceEngineLayout(m, ps, { isBlockerRec, hitsFlyRec, flyTotal: fieldModel(m, ps).flyTotal || 0 });
  const follow = prtsState(ps).engineFollow;
  traceEngine(m, ps, prtsEngineSync(m, ps), layout, follow?.round === m.round ? follow : null);
  return layout.moved > 0;
}

/**
 * The last step of an arrangement's withdrawals: a deployed piece the lineup left out, with a full hand and no chosen
 * piece to take its tile, is sold. Never an Investor member the hyper seat keeps (investorKeepUids; it stays on the
 * board) and never a custom tier 6 operator (customKeepUids): for that one the weakest hand piece outside the lineup
 * is sold instead (makePrtsHandRoom) and it goes to the hand; with no such piece it stays on the board.
 */
function sellUnchosenBoardPiece(m, ps, piece, chosenUids) {
  if (prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps).has(piece.uid)) return;
  if (!customKeepUids(m, ps).has(piece.uid) && !isSaleLocked(m, ps, piece)) {
    tryAction(() => ps.sell(piece.uid));
    return;
  }
  if (!makePrtsHandRoom(m, ps, buildContext(m, ps), chosenUids)) return;
  const idx = freeSlot(ps.hand);
  tryAction(() => ps.move(piece.uid, { area: 'hand', idx }));
}

/**
 * The candidate list with `pl` (row RH4's lineup candidate) among its first `limit` entries, the ones a rehearsal of
 * `limit` candidates simulates: kept as is when `pl` is absent or already there; else moved (or added) to the last of
 * those places, never the first (the base layout), so a rehearsal of 2 or more candidates always simulates it. The
 * candidate it pushes past `limit` is not simulated: the count stays the rehearsal's.
 */
function keepCandidate(list, pl, limit) {
  if (!pl || limit < 2) return list;
  const at = list.indexOf(pl);
  if (at >= 0 && at < limit) return list;
  const rest = list.filter((x) => x !== pl);
  const pos = Math.min(limit - 1, rest.length);
  return [...rest.slice(0, pos), pl, ...rest.slice(pos)];
}

/**
 * PRTS's default arrangement step generator, the arrangeSteps owner's path for every board the boss, sustain and hyper
 * paths do not take (rounds 1 to 3, solo, Touch games and the rest): selects the squad with prtsChooseLineup,
 * withdraws bench pieces safely, builds up to botRehearsal high-contrast candidates (8 at most in live play: host-browser
 * botTaskLayouts; a sweep's count up to POOL_MAX_CANDIDATES fills more through withRefinedPlans), and invokes createRehearsalSteps / applyPlanSteps cleanly for host delegation
 * parity. Its one alternative lineup is row RH4's (buildOneShortLineup: her main alliance one member below a threshold);
 * it does not avoid infection tiles (the sustain path does).
 */
export function* prtsArrangeSteps(m, ps, { final = false, defer = false, delegate = false, pooled = false } = {}) {
  const gd = gdOf(m, ps);
  const chosen = prtsChooseLineup(m, ps).set;
  const chosenSet = new Set(chosen.map((p) => p.uid));

  for (const [k, p] of [...ps.board]) {
    if (p.kind !== 'chess' || chosenSet.has(p.uid)) continue;
    const idx = freeSlot(ps.hand);
    if (idx >= 0) {
      tryAction(() => ps.move(p.uid, { area: 'hand', idx }));
      continue;
    }
    const [r, c] = parseKey(k);
    let swapped = false;
    for (const inPiece of chosen) {
      const loc = ps.find(inPiece.uid);
      if (!loc || loc.area === 'board') continue;
      const cls = placeClass(ps, gd.chess(inPiece.id));
      const canSit = legalTiles(ps.deployMap(), cls).some(([lr, lc]) => lr === r && lc === c);
      if (canSit && tryAction(() => ps.move(inPiece.uid, { area: 'board', row: r, col: c }, p.dir || 'RIGHT'))) {
        swapped = true;
        break;
      }
    }
    if (!swapped) {
      const nextIdx = freeSlot(ps.hand);
      if (nextIdx >= 0) tryAction(() => ps.move(p.uid, { area: 'hand', idx: nextIdx }));
      else sellUnchosenBoardPiece(m, ps, p, chosenSet);
    }
  }
  yield;

  const plans = [];
  const seen = new Set();
  // `kind` / `extra`: the candidate's label (tagPlan), for the theater's layout record only
  const addPlan = (pl, kind = 'other', extra = null) => {
    if (!pl || !pl.size) return;
    tagPlan(pl, kind, extra);
    const sig = planSignature(pl);
    if (seen.has(sig)) return;
    seen.add(sig);
    plans.push(pl);
  };

  const budget = prtsRehearsalBudget(m, ps);
  /** pieces a lineup candidate brings in (row RH4), rehearsed and applied with the chosen ones, and its plan */
  const shortIns = [];
  let shortPlan = null;
  let combatPlan = null;
  const bossWave = !m.wave && m.round >= gd.bossRound && !!m.bossGroupOf?.(ps)?.wave;
  if (bossWave) {
    const leadInfo = fieldModel(m, ps, true).lead;
    addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, leadInfo
      ? { ...LAYOUT_PARAMS, body: FA_BODY_WEIGHT }
      : LAYOUT_PARAMS), 'default');

    if (final && m.botRehearsal === 0 && plans.length) {
      const st = prtsState(ps);
      const owned = ownedBandSummary(m, ps);
      const pos = yield* positionPlanSteps(m, ps, chosen, plans[0], {
        focus: st.focus ?? null,
        second: st.second ?? null,
        owned,
      });
      if (pos) plans[0] = pos;
    }

    if (final && m.botRehearsal > 0 && plans.length) {
      const chain = prtsLeaderChainPlan(m, ps, chosen, plans[0]);
      if (chain) addPlan(chain, 'leader-chain');

      for (const holdPlan of yield* prtsLeaderHoldPlansSteps(m, ps, chosen)) {
        addPlan(holdPlan, 'leader-hold');
      }

      if (leadInfo?.strike) {
        addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
          ...LAYOUT_PARAMS,
          body: FA_BODY_WEIGHT,
          strike: FA_STRIKE_PAIR,
          strikeSafe: FA_STRIKE_SAFE,
        }), 'strike');
      }

      const st = prtsState(ps);
      const owned = ownedBandSummary(m, ps);
      const devourCtx = { focus: st.focus ?? null, second: st.second ?? null, owned };
      if (plans.length < budget) {
        const pos = yield* positionPlanSteps(m, ps, chosen, plans[0], devourCtx);
        if (pos) addPlan(pos, 'position');
      }
      if (plans.length < budget) {
        for (const variant of yield* prtsDevourFeedSteps(m, ps, chosen, plans.slice(0, 2), devourCtx)) {
          addPlan(variant, 'devour-feed');
          if (plans.length >= budget) break;
        }
      }
      if (plans.length < budget) {
        for (const base of plans.slice(0, 2)) {
          if (plans.length >= budget) break;
          const sa = prtsStackAreaPlan(m, ps, chosen, base);
          if (sa) addPlan(sa, 'stack-area');
        }
      }
      if (plans.length < budget) {
        const v = { body: FA_BODY_WEIGHT, spread: 3, secondHold: 0.2 };
        addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }), 'variant', { p: paramsLabel(v) });
      }
      if (plans.length < budget) {
        const v = { body: FA_BODY_WEIGHT, kill: 3 };
        addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }), 'variant', { p: paramsLabel(v) });
      }
    }
  } else {
    const infectionTiles = infectionTilesOf(m, ps);
    const basePlan = tagPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS), 'default');
    let addedBase = false;

    if (final && m.wave && basePlan) {
      const st = prtsState(ps);
      const owned = ownedBandSummary(m, ps);
      const pos = yield* positionPlanSteps(m, ps, chosen, basePlan, {
        focus: st.focus ?? null,
        second: st.second ?? null,
        owned,
      });

      // row 8d: the re-trigger engine's constrained layout, first among the candidates (an equal outcome keeps it)
      const lisaCombined = yield* engineConstrainedPlanSteps(m, ps, chosen, { basePlan });

      if (m.botRehearsal === 0) {
        addPlan(lisaCombined || pos || basePlan, lisaCombined ? 'engine' : pos ? 'position' : 'default');
        addedBase = true;
      } else {
        // Put positional-stacking layouts ahead of base combat layout so 0-leak rounds capture free stacks.
        if (lisaCombined) addPlan(lisaCombined, 'engine');
        if (pos) addPlan(pos, 'position');
        addPlan(basePlan, 'default');
        addedBase = true;

        if (infectionTiles.size > 0) {
          const safePlan = yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { occupied: infectionTiles });
          if (safePlan && safePlan.size === chosen.length) {
            addPlan(safePlan, 'safe');
          }
        }

        // row RH4 / AN3: her main alliance one member below the threshold she reaches (or stepped up from supTh - 1
        // to supTh for field-control suppressors), rehearsed right after base layouts so the budget always tests it.
        const focusId = prtsState(ps).focus;
        const supTh = focusId ? fieldControlSuppressorThreshold(gd, focusId) : 0;
        const short = buildOneShortLineup(m, ps, chosen);
        const altLu = short || (supTh >= 2 ? buildThresholdUpLineup(m, ps, chosen) : null);
        const altKind = short ? 'short' : 'full';
        if (altLu) {
          const altLineup = new Set(altLu.set.map((p) => p.uid));
          const pl = yield* prtsPlanLayoutSteps(m, ps, altLu.set, LAYOUT_PARAMS);
          if (pl && pl.size) {
            pl.lineup = altLineup;
            pl.swaps = altLu.swaps;
            addPlan(pl, 'lineup', { lu: altKind });
            if (plans.includes(pl)) {
              shortIns.push(...altLu.ins);
              shortPlan = pl;
            }
          }
          if (supTh >= 2 && budget > FIXED_REHEARSAL_SLOTS && shortPlan) {
            let altExtras = 0;
            const addAltExtra = (extra) => {
              if (!extra || !extra.size || altExtras >= 3 || plans.length >= budget) return;
              extra.lineup = altLineup;
              extra.swaps = altLu.swaps;
              const before = plans.length;
              addPlan(extra, 'lineup', { lu: altKind });
              if (plans.length > before) altExtras++;
            };
            addAltExtra(yield* prtsPlanLayoutSteps(m, ps, altLu.set, LAYOUT_PARAMS, { exposure: 'lay2-soft' }));
            if (altExtras < 3 && plans.length < budget) {
              for (const ref of prtsRefinedPlans(m, ps, altLu.set, shortPlan)) {
                addAltExtra(ref);
                if (altExtras >= 3 || plans.length >= budget) break;
              }
            }
          }
        }

        if (plans.length < budget) {
          const v = { hold: 6, kill: 2.2, secondHold: 1.0, healHold: 1.0, spread: 3 };
          addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }), 'variant', { p: paramsLabel(v) });
        }
        if (plans.length < budget) {
          const v = { hold: 8, kill: 1.5, secondHold: 1.2, healHold: 1.2, roadPenalty: 0.25, spread: 8 };
          addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }), 'variant', { p: paramsLabel(v) });
        }

        for (const variant of REHEARSAL_VARIANTS) {
          if (plans.length >= budget) break;
          if (!Object.keys(variant).length) continue;
          addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...variant }), 'variant', { p: paramsLabel(variant) });
        }

        if (plans.length < budget) {
          addPlan(
            yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { exposure: 'lay2-soft' }),
            'lay2-soft',
          );
        }
        if (plans.length < budget) {
          addPlan(
            yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { exposure: 'lay2' }),
            'lay2',
          );
        }

        if (plans.length < budget) {
          const v = { hold: 9, secondHold: 1.5, healHold: 1.5, spread: 5 };
          addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }), 'variant', { p: paramsLabel(v) });
        }

        // (fork) a sweep's count above 8 (up to 64): more layouts of the same model, a fixed grid, each kept only when
        // it is a layout no candidate has yet (addPlan), so the list never pads with duplicates
        if (budget > FIXED_REHEARSAL_SLOTS) {
          for (const variant of SWEEP_LAYOUT_VARIANTS) {
            if (plans.length >= budget) break;
            addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...variant }), 'sweep', { p: paramsLabel(variant) });
          }
        }
      }
    }
    if (!addedBase && basePlan) addPlan(basePlan, 'default');
  }

  let rehChosen = shortIns.length ? [...chosen, ...shortIns] : chosen;
  if (final && m.wave && prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).shouldIncludeCombatAltLineup()) {
    const ownLineup = new Set(chosen.map((p) => p.uid));
    const combatSet = prtsChooseLineup(m, ps, undefined, { ignoreHyperRig: true }).set;
    const combatUids = new Set(combatSet.map((p) => p.uid));
    const outs = chosen.filter((p) => !combatUids.has(p.uid));
    const ins = combatSet.filter((p) => !ownLineup.has(p.uid));
    if (ins.length > 0 && ins.length === outs.length) {
      const alt = { set: combatSet, ins, swaps: outs.map((o, idx) => [o.uid, ins[idx].uid]) };
      const cPlan = yield* prtsPlanLayoutSteps(m, ps, combatSet, LAYOUT_PARAMS);
      if (cPlan && cPlan.size === combatSet.length) {
        cPlan.lineup = new Set(combatSet.map((p) => p.uid));
        cPlan.label = { kind: 'combat', swaps: alt.swaps };
        combatPlan = cPlan;
        const rehIds = new Set(rehChosen.map((p) => p.uid));
        for (const p of ins) {
          if (!rehIds.has(p.uid)) {
            rehChosen.push(p);
            rehIds.add(p.uid);
          }
        }
        plans.push(cPlan);
      }
    }
  }
  if (rehChosen.length > chosen.length) {
    const ownLineup = new Set(chosen.map((p) => p.uid));
    for (const pl of plans) {
      if (!pl.lineup) pl.lineup = ownLineup;
    }
  }
  const ranked = final && m.wave && m.botRehearsal > 0 ? withRefinedPlans(m, ps, rehChosen, plans, budget) : plans;
  let candidatePlans = keepCandidate(ranked.slice(0, budget), shortPlan, budget);
  if (combatPlan) candidatePlans = keepCandidate(candidatePlans, combatPlan, budget);
  if (final && (m.wave || bossWave) && m.botRehearsal > 0 && candidatePlans.length > 1) {
    if (defer) {
      const job = yield* prtsRehearsalSteps(m, ps, rehChosen, candidatePlans, {
        delegate,
        pooled,
        candidateLimit: budget,
        maxCandidates: Math.max(FIXED_REHEARSAL_SLOTS, budget),
      });
      yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
      return job;
    }
    const chosenPlan = prtsRehearse(m, ps, rehChosen, candidatePlans);
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, rehChosen, chosenPlan);
    return null;
  }

  if (candidatePlans[0]) {
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
  }
  return null;
}

/** The arrangeSteps owner's default path (design name of prtsArrangeSteps). */
export const prtsDefaultArrangeSteps = prtsArrangeSteps;

function hiddenBossUnitScore(m, ps, piece, model, topCoreBond) {
  const gd = gdOf(m, ps);
  const rec = gd.chess(piece.id);
  if (!rec) return -Infinity;
  const ranged = rangeRec(ps, rec);
  const healer = isHealerRec(rec);
  const dps = !healer && rec.attackKind !== 'none' ? effDps(model, ranged) : 0;
  const prior = nnueUnitPrior(gd.baseIdOf(piece.id));
  const pb = pieceBonds(gd, piece, m.rules);
  const inTopCore = !!topCoreBond && pb.includes(topCoreBond);
  let score = dps
    + (gd.isGolden(piece.id) ? 350 : 0)
    + (gd.tierOf(piece.id) || 1) * 40
    + (piece.items || []).length * 55
    + prior.dpsShare * 480
    + prior.hcLift * 120;
  if (rec.diyFor) {
    if (healer && isTeamSustainRec(rec) && rec.attackKind !== 'none') {
      score += gd.isGolden(piece.id) ? (inTopCore ? 200 : 120) : (inTopCore ? 120 : 60);
    } else if (!healer && rec.attackKind !== 'none') {
      score += gd.isGolden(piece.id) ? (inTopCore ? 260 : 140) : (inTopCore ? 180 : 80);
    }
  } else if (healer) {
    score -= hasTeamMedic(m, gd) ? 320 : 180;
  } else if (rec.attackKind === 'none') {
    score -= 200;
  }
  if (inTopCore) score += 220;
  return score;
}

function buildHiddenCoreDpsLineups(m, ps, chosen, model, { keepUids = null } = {}) {
  const gd = gdOf(m, ps);
  const all = ps.allChess().filter((p) => p?.kind === 'chess');
  const cap = Math.min(ps.deployCap, chosen.length || ps.deployCap);
  if (!cap || all.length <= cap) return [];

  const lockedPieces = keepUids?.size ? chosen.filter((p) => keepUids.has(p.uid)) : [];
  const lockedSet = new Set(lockedPieces.map((p) => p.uid));
  const fillWithLocked = (rankedAll) => {
    if (!lockedPieces.length) return rankedAll.slice(0, cap);
    const out = lockedPieces.slice(0, cap);
    for (const p of rankedAll) {
      if (out.length >= cap) break;
      if (!lockedSet.has(p.uid)) out.push(p);
    }
    return out;
  };

  const inChosen = new Set(chosen.map((p) => p.uid));
  const benchPool = all.filter((p) => {
    if (inChosen.has(p.uid)) return false;
    const rec = gd.chess(p.id);
    if (!rec || rec.attackKind === 'none') return false;
    if (isHealerRec(rec) && !rec.diyFor) return false;
    return (gd.tierOf(p.id) || 1) >= 3 || gd.isGolden(p.id);
  });
  if (!benchPool.length) return [];

  let topCore = null;
  let topCoreLayers = 119;
  for (const id of gd.bondIds || []) {
    const b = gd.bond(id);
    if (!b?.isCore || !ps.bonds?.[id]?.active) continue;
    const lyr = ps.layers?.[id] || 0;
    if (lyr > topCoreLayers) {
      topCoreLayers = lyr;
      topCore = id;
    }
  }

  const candidateSets = [];
  if (topCore) {
    const coreKeepSet = fillWithLocked(
      all.slice().sort((a, b) => hiddenBossUnitScore(m, ps, b, model, topCore) - hiddenBossUnitScore(m, ps, a, model, topCore) || a.uid - b.uid),
    );
    candidateSets.push(coreKeepSet);
  }

  const allOutDpsSet = fillWithLocked(
    all.slice().sort((a, b) => hiddenBossUnitScore(m, ps, b, model, null) - hiddenBossUnitScore(m, ps, a, model, null) || a.uid - b.uid),
  );
  candidateSets.push(allOutDpsSet);

  const chosenRanked = chosen.slice()
    .map((p, idx) => ({ p, idx, s: hiddenBossUnitScore(m, ps, p, model, null) }))
    .filter((entry) => !lockedSet.has(entry.p.uid))
    .sort((a, b) => a.s - b.s || a.p.uid - b.p.uid);
  const benchRanked = benchPool.slice()
    .sort((a, b) => hiddenBossUnitScore(m, ps, b, model, null) - hiddenBossUnitScore(m, ps, a, model, null) || a.uid - b.uid);
  for (let i = 0; i < Math.min(2, benchRanked.length) && chosenRanked.length; i++) {
    const swapSet = chosen.slice();
    const outEntry = chosenRanked[Math.min(i, chosenRanked.length - 1)];
    swapSet[outEntry.idx] = benchRanked[i];
    candidateSets.push(swapSet);
  }

  const baseHand = all.filter((p) => !inChosen.has(p.uid));
  const baseBoard = new Map(chosen.map((p, i) => [String(i), p]));
  const baseBonds = computeBonds(gd, {
    board: baseBoard,
    hand: baseHand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });

  const baseSig = chosen.map((p) => p.uid).sort((a, b) => a - b).join(',');
  const seen = new Set([baseSig]);
  const rankedAlts = [];
  for (const set of candidateSets) {
    const sig = set.map((p) => p.uid).sort((a, b) => a - b).join(',');
    if (seen.has(sig)) continue;
    seen.add(sig);
    const inNew = new Set(set.map((p) => p.uid));
    if (lockedPieces.length && lockedPieces.some((p) => !inNew.has(p.uid))) continue;
    const outs = chosen.filter((p) => !inNew.has(p.uid));
    const ins = set.filter((p) => !inChosen.has(p.uid));
    if (!ins.length || outs.length < ins.length) continue;
    const avgUnit = set.reduce((acc, p) => acc + hiddenBossUnitScore(m, ps, p, model, topCore), 0) / set.length;
    const nnueHc = nnueScoreBoard(m, ps, set).hcWinLogit;
    const nextBoard = new Map(set.map((p, i) => [String(i), p]));
    const nextHand = all.filter((p) => !inNew.has(p.uid));
    const nextBonds = computeBonds(gd, {
      board: nextBoard,
      hand: nextHand,
      layers: ps.layers,
      bondCountBonus: ps.bondCountBonus,
    });
    const bondDropPenalty = activeCoreBondSum(baseBonds, nextBonds, gd, ps.layers);
    if (isLastMatchRound(m, gd) && bondDropPenalty > 0) continue;
    const bringsInDiy = ins.some((p) => !!gd.chess(p.id)?.diyFor);
    if (bringsInDiy && bondDropPenalty > 0) continue;
    rankedAlts.push({
      rank: avgUnit + nnueHc * 250 - bondDropPenalty,
      alt: {
        set,
        ins,
        swaps: outs.slice(0, ins.length).map((o, i) => [o.uid, ins[i].uid]),
      },
    });
  }
  rankedAlts.sort((a, b) => b.rank - a.rank);
  return rankedAlts.slice(0, 2).map((entry) => entry.alt);
}

function isGunBossRound(m) {
  const gd = m?.gd;
  if (!gd) return false;
  return (m.round === gd.bossRound && m.bossId === 'boss_2')
    || (m.round === gd.hiddenRound && m.hiddenBossId === 'boss_9');
}

/**
 * Counter-plan for boss_2 / boss_9 (enemy_9017_achunt), which locks and charges at the
 * highest-DEF unit on the field: isolates the highest-DEF decoy on an extreme top/bottom
 * edge tile while spreading DPS carries to other rows off the charge line.
 */
export function* buildGunBossDecoyPlanSteps(m, ps, chosen, bodyParams = LAYOUT_PARAMS, { edgeMode = 'far', usePrtsRest = false } = {}) {
  const gd = gdOf(m, ps);
  if (!Array.isArray(chosen) || chosen.length < 2) return null;
  const map = ps.deployMap();

  const rankedDecoys = chosen
    .filter((p) => p?.kind === 'chess' && gd.chess(p.id) && placeClass(ps, gd.chess(p.id)) !== 'ranged')
    .slice()
    .sort((a, b) => {
      const ra = gd.chess(a.id);
      const rb = gd.chess(b.id);
      const sa = (ra?.stats?.def || 0) + (gd.isGolden(a.id) ? 120 : 0) + (a.items?.length || 0) * 40
        - (isHealerRec(ra) ? 200 : 0);
      const sb = (rb?.stats?.def || 0) + (gd.isGolden(b.id) ? 120 : 0) + (b.items?.length || 0) * 40
        - (isHealerRec(rb) ? 200 : 0);
      return sb - sa || a.uid - b.uid;
    });
  const decoy = rankedDecoys[0];
  if (!decoy) return null;

  const decoyRec = gd.chess(decoy.id);
  const meleeTiles = legalTiles(map, 'melee');
  const decoyTiles = meleeTiles.length ? meleeTiles : legalTiles(map, placeClass(ps, decoyRec));
  if (!decoyTiles.length) return null;

  const midRow = (FIELD.r0 + FIELD.r1) / 2;
  decoyTiles.sort((a, b) => {
    if (edgeMode === 'patrol') {
      const pa = a[1] * 15 - Math.abs(a[0] - midRow) * 10;
      const pb = b[1] * 15 - Math.abs(b[0] - midRow) * 10;
      return pb - pa || a[0] - b[0] || b[1] - a[1];
    }
    const aEdge = a[0] === FIELD.r0 || a[0] === FIELD.r1 ? 100 : 0;
    const bEdge = b[0] === FIELD.r0 || b[0] === FIELD.r1 ? 100 : 0;
    const sa = aEdge + Math.abs(a[0] - midRow) * 20 + a[1] * 3;
    const sb = bEdge + Math.abs(b[0] - midRow) * 20 + b[1] * 3;
    return sb - sa || a[0] - b[0] || b[1] - a[1];
  });

  const [decoyR, decoyC] = decoyTiles[0];
  const decoyKey = tileKey(decoyR, decoyC);
  const rest = chosen.filter((p) => p.uid !== decoy.uid);

  const laneOcc = new Set([decoyKey]);
  for (let c = FIELD.c0; c <= FIELD.c1; c++) laneOcc.add(tileKey(decoyR, c));

  const placeRest = (occ) => {
    const restParams = usePrtsRest
      ? { ...bodyParams, hold: 6, healHold: 3.5, spread: 6 }
      : { ...bodyParams, spread: 6 };
    return prtsPlanLayoutSteps(m, ps, rest, restParams, { occupied: occ });
  };
  let sub = yield* placeRest(laneOcc);
  if (!sub || sub.size < rest.length) {
    sub = yield* placeRest(new Set([decoyKey]));
  }
  if (!sub) return null;

  const out = new LayoutPlan();
  out.set(decoy.uid, decoyKey);
  out.dirs.set(decoy.uid, 'LEFT');
  for (const [uid, key] of sub) {
    out.set(uid, key);
    if (sub.dirs?.has(uid)) out.dirs.set(uid, sub.dirs.get(uid));
  }
  return out;
}

/**
 * Normal-round m04 rehearsal variant placing the top eligible DPS carry forward onto an
 * Active Originium tile (denying enemy buff + boosting carry DPS) with off-tile healer coverage.
 */
export function* buildOriginiumCarryPlanSteps(m, ps, chosen, infectionTiles, model) {
  const gd = gdOf(m, ps);
  if (!infectionTiles?.size || !Array.isArray(chosen) || !chosen.length) return null;
  const hasTouch = hasTeamMedic(m, gd);
  const hasSustain = hasTouch || chosen.some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
  if (!hasSustain) return null;

  const map = ps.deployMap();
  const infCoords = [...infectionTiles].map((k) => [k, ...parseKey(k)]);
  let bestCarry = null;
  let bestTile = null;
  let bestScore = -Infinity;

  for (const p of chosen) {
    if (p?.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!rec || isHealerRec(rec) || rec.attackKind === 'none') continue;
    const cls = placeClass(ps, rec);
    const legalSet = new Set(legalTiles(map, cls).map(([r, c]) => tileKey(r, c)));
    const validInf = infCoords.filter(([k]) => legalSet.has(k));
    if (!validInf.length) continue;

    const dps = effDps(model, rangeRec(ps, rec))
      * (gd.isGolden(p.id) ? 1.5 : 1)
      * (rec.diyFor ? 1.25 : 1);
    for (const [k, r, c] of validInf) {
      const tileScore = dps + c * 15 + (model.ground.has(k) ? 20 : 0);
      if (tileScore > bestScore || (tileScore === bestScore && p.uid < bestCarry?.uid)) {
        bestScore = tileScore;
        bestCarry = p;
        bestTile = [k, r, c];
      }
    }
  }
  if (!bestCarry || !bestTile) return null;

  const pinned = new Map([[bestCarry.uid, { key: bestTile[0], dir: 'LEFT' }]]);
  const pinnedKeys = new Set([bestTile[0]]);

  if (!hasTouch) {
    const healers = chosen
      .filter((p) => p?.kind === 'chess' && p.uid !== bestCarry.uid && isTeamSustainRec(gd.chess(p.id)))
      .sort((a, b) => (gd.isGolden(b.id) ? 100 : 0) + (gd.tierOf(b.id) || 1) * 10
        - ((gd.isGolden(a.id) ? 100 : 0) + (gd.tierOf(a.id) || 1) * 10) || a.uid - b.uid);
    const healer = healers[0];
    if (healer) {
      const hRec = rangeRec(ps, gd.chess(healer.id));
      let bestH = null;
      let bestHScore = -Infinity;
      for (const [hr, hc] of legalTiles(map, placeClass(ps, gd.chess(healer.id)))) {
        const hk = tileKey(hr, hc);
        if (pinnedKeys.has(hk) || infectionTiles.has(hk)) continue;
        for (const hdir of PLAN_DIRS) {
          const coversCarry = rangeTiles(hRec, hr, hc, hdir).some(([tr, tc]) => tr === bestTile[1] && tc === bestTile[2]);
          if (!coversCarry) continue;
          const hScore = (!model.ground.has(hk) ? 100 : 0) + (isHealerRec(hRec) ? 20 : 0) - Math.abs(hc - bestTile[2]);
          if (hScore > bestHScore) {
            bestHScore = hScore;
            bestH = { key: hk, dir: hdir };
          }
        }
      }
      if (bestH) {
        pinned.set(healer.uid, bestH);
        pinnedKeys.add(bestH.key);
      }
    }
  }

  const rest = chosen.filter((p) => !pinned.has(p.uid));
  const occInf = new Set([...pinnedKeys, ...infectionTiles]);
  let sub = yield* prtsPlanLayoutSteps(m, ps, rest, { ...LAYOUT_PARAMS, hold: 5.5, healHold: 4 }, { occupied: occInf });
  if (!sub || sub.size < rest.length) {
    sub = yield* prtsPlanLayoutSteps(m, ps, rest, { ...LAYOUT_PARAMS, hold: 5.5, healHold: 4 }, { occupied: pinnedKeys });
  }
  if (!sub) return null;

  const out = new LayoutPlan();
  for (const [uid, pl] of pinned) {
    out.set(uid, pl.key);
    out.dirs.set(uid, pl.dir);
  }
  for (const [uid, key] of sub) {
    out.set(uid, key);
    if (sub.dirs?.has(uid)) out.dirs.set(uid, sub.dirs.get(uid));
  }
  return out;
}

/**
 * Native boss leader-chain plan usable on both Final Assault and R15 Hidden Core:
 * places ground blockers along the walking leader's highest-visit melee loop tiles
 * and re-aims damage dealers to cover those blocking tiles.
 */
function* buildPrtsLeaderChainSteps(m, ps, chosen) {
  if (m.wave || !m.bossGroupOf?.(ps)?.wave) return null;
  const gd = gdOf(m, ps);
  const model = fieldModel(m, ps, false);
  const lead = model.routes.find((rt) => !rt.fly && rt.dwell > 0);
  if (!lead || lead.tiles.length < 2) return null;

  const deployMap = ps.deployMap();
  const melee = new Set(legalTiles(deployMap, 'melee').map(([r, c]) => tileKey(r, c)));
  const visits = new Map();
  for (const k of lead.tiles) visits.set(k, (visits.get(k) || 0) + 1);
  const order = [];
  for (const k of lead.tiles) {
    if (melee.has(k) && !order.includes(k)) order.push(k);
  }

  const recOf = (p) => (p.kind === 'chess' ? rangeRec(ps, gd.chess(p.id)) : (p.kind === 'token' ? gd.token(p.id) : null));
  const classOf = (p) => (p.kind === 'chess' ? placeClass(ps, gd.chess(p.id)) : positionClass(recOf(p)));
  const blockers = chosen.filter((p) => p.kind === 'chess' && isBlockerRec(recOf(p)) && classOf(p) !== 'ranged');
  const n = Math.min(blockers.length, order.length);
  if (!n) return null;

  let bestAt = 0;
  let bestVisits = -1;
  for (let i = 0; i + n <= order.length; i++) {
    const v = order.slice(i, i + n).reduce((s, k) => s + visits.get(k), 0);
    if (v > bestVisits) {
      bestVisits = v;
      bestAt = i;
    }
  }
  const chain = order.slice(bestAt, bestAt + n);
  const facing = (key) => {
    const i = lead.tiles.indexOf(key);
    const prev = lead.tiles[Math.max(0, i - 1)];
    const [r, c] = parseKey(key);
    const [pr, pc] = parseKey(prev);
    return pr > r ? 'UP' : pr < r ? 'DOWN' : pc < c ? 'LEFT' : 'RIGHT';
  };

  const plan = new LayoutPlan();
  const occupied = new Set();
  blockers.slice(0, n).forEach((p, i) => {
    plan.set(p.uid, chain[i]);
    plan.dirs.set(p.uid, facing(chain[i]));
    occupied.add(chain[i]);
  });

  const rest = chosen.filter((p) => !plan.has(p.uid));
  const sub = yield* prtsPlanLayoutSteps(
    m,
    ps,
    rest,
    { ...LAYOUT_PARAMS, body: FA_BODY_WEIGHT, roadPenalty: 0, holdTiles: new Set(chain) },
    { occupied },
  );
  if (!sub) return null;
  for (const [uid, key] of sub) {
    plan.set(uid, key);
    if (sub.dirs?.has(uid)) plan.dirs.set(uid, sub.dirs.get(uid));
  }
  return plan.size === chosen.length ? plan : null;
}

/**
 * R15 Hidden Core specialized boss arrangement: builds native body, leader-chain,
 * strike-avoidance, rehearsal variants, and up to 2 pure boss-DPS bench swap lineups
 * without falling back to R14-only helpers in bot.js.
 */
export function* prtsHiddenCoreArrangeSteps(m, ps, { final = false, defer = false, delegate = false, pooled = false } = {}) {
  const gd = gdOf(m, ps);
  const isHyperLastPrep = isLastMatchRound(m, gd)
    && prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).plannerIsHyperBattery(m, ps);
  const searchPieces = isHyperLastPrep
    ? [...ps.board.values()].filter((p) => p?.kind === 'chess')
    : [];
  const defaultChosen = prtsChooseLineup(m, ps).set;
  const useSearchSet = isHyperLastPrep && searchPieces.length > 0;
  const chosen = useSearchSet ? searchPieces : defaultChosen;
  const chosenSet = new Set(chosen.map((p) => p.uid));

  if (!useSearchSet) {
    for (const [k, p] of [...ps.board]) {
      if (p.kind !== 'chess' || chosenSet.has(p.uid)) continue;
      const idx = freeSlot(ps.hand);
      if (idx >= 0) {
        tryAction(() => ps.move(p.uid, { area: 'hand', idx }));
        continue;
      }
      const [r, c] = parseKey(k);
      let swapped = false;
      for (const inPiece of chosen) {
        const loc = ps.find(inPiece.uid);
        if (!loc || loc.area === 'board') continue;
        const cls = placeClass(ps, gd.chess(inPiece.id));
        const canSit = legalTiles(ps.deployMap(), cls).some(([lr, lc]) => lr === r && lc === c);
        if (canSit && tryAction(() => ps.move(inPiece.uid, { area: 'board', row: r, col: c }, p.dir || 'RIGHT'))) {
          swapped = true;
          break;
        }
      }
      if (!swapped) {
        const nextIdx = freeSlot(ps.hand);
        if (nextIdx >= 0) tryAction(() => ps.move(p.uid, { area: 'hand', idx: nextIdx }));
        else sellUnchosenBoardPiece(m, ps, p, chosenSet);
      }
    }
  }
  yield;

  const plans = [];
  const seen = new Set();
  // `kind` / `extra`: the candidate's label (tagPlan), for the theater's layout record and R14/R15 traces
  const addPlan = (pl, kind = 'boss', extra = null, samePieceSet = true) => {
    if (!pl || !pl.size) return;
    pl.samePieceSet = samePieceSet;
    tagPlan(pl, kind, extra);
    const sig = planSignature(pl);
    if (seen.has(sig)) return;
    seen.add(sig);
    plans.push(pl);
  };

  const noTouch = !m.isSolo && !hasTeamMedic(m, gd);
  const hasChosenSustain = chosen.some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
  const leadInfo = fieldModel(m, ps, true).lead;
  const bodyParams = leadInfo ? { ...LAYOUT_PARAMS, body: FA_BODY_WEIGHT } : LAYOUT_PARAMS;
  if (useSearchSet) {
    addPlan(currentBoardLayoutPlan(ps), 'search-board', null, true);
  }
  const basePlan = yield* prtsPlanLayoutSteps(m, ps, chosen, bodyParams);
  if (basePlan) addPlan(basePlan, 'default');
  if (leadInfo) addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS), 'no-body');
  if (basePlan) addPlan(prtsLeaderChainPlan(m, ps, chosen, basePlan), 'leader-chain');

  let rehChosen = chosen.slice();
  const known = new Set(rehChosen.map((p) => p.uid));
  const ownLineup = new Set(chosen.map((p) => p.uid));

  if (final && plans.length) {
    if (useSearchSet) {
      const altSet = defaultChosen;
      const sameSet = altSet.length === chosen.length && altSet.every((p) => chosenSet.has(p.uid));
      if (!sameSet && altSet.length > 0) {
        const altLineup = new Set(altSet.map((p) => p.uid));
        const altMain = yield* prtsPlanLayoutSteps(m, ps, altSet, bodyParams);
        if (altMain) {
          altMain.lineup = altLineup;
          addPlan(altMain, 'alt-lineup-main', null, false);
        }
        const altChain = yield* buildPrtsLeaderChainSteps(m, ps, altSet);
        if (altChain) {
          altChain.lineup = altLineup;
          addPlan(altChain, 'alt-lineup-chain', null, false);
        }
        for (const q of altSet) {
          if (!known.has(q.uid)) {
            known.add(q.uid);
            rehChosen.push(q);
          }
        }
      }
    }
    if (noTouch && hasChosenSustain) {
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
        ...bodyParams,
        hold: 6,
        healHold: 3.5,
      }), 'sustain-hold');
    }

    if (isGunBossRound(m)) {
      addPlan(yield* buildGunBossDecoyPlanSteps(m, ps, chosen, bodyParams, { edgeMode: 'far' }), 'decoy-far');
      addPlan(yield* buildGunBossDecoyPlanSteps(m, ps, chosen, bodyParams, { edgeMode: 'patrol' }), 'decoy-patrol');
      if (noTouch && hasChosenSustain) {
        addPlan(yield* buildGunBossDecoyPlanSteps(m, ps, chosen, bodyParams, { edgeMode: 'far', usePrtsRest: true }), 'decoy-sustain');
      }
    }

    // (PRTS split) legacy's Final Assault damage lineups (bot.js faDamageLineups, legacy chooseLineup judgment) are no
    // longer asked: the boss rounds' alternative lineups are PRTS's own (buildHiddenCoreDpsLineups below)
    const gunModel = fieldModel(m, ps, true);
    const r14Eng = m.round === gd.bossRound ? prtsEngineState(m, ps) : null;
    const r14KeepSet = new Set();
    if (r14Eng?.active && !r14Eng.lpDanger) {
      for (const uid of [r14Eng.engine.uid, ...r14Eng.retriggers.slice(0, 2).map((r) => r.uid)]) {
        if (chosenSet.has(uid)) r14KeepSet.add(uid);
      }
    }
    if (m.round === gd.bossRound || m.round === gd.hiddenRound) {
      let hasUncappedConvInChosen = false;
      for (const p of chosen) {
        if (!p || p.kind !== 'chess') continue;
        const rec = gd.chess(p.id);
        if (!rec) continue;
        const tag = classifyEngineRole(gd, rec);
        if (tag.isConverter && converterTargetBonds(gd, rec).some((b) => (ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0) < BOND_LAYER_CAP)) {
          r14KeepSet.add(p.uid);
          hasUncappedConvInChosen = true;
        }
      }
      if (hasUncappedConvInChosen) {
        const maxCopiers = isLastMatchRound(m, gd)
          ? neededPrepEndCopiersOnFinalRound(m, ps, gd, chosen).needed
          : 2;
        let keptCopiers = 0;
        for (const p of chosen) {
          if (keptCopiers >= maxCopiers) break;
          if (!p || p.kind !== 'chess') continue;
          const rec = gd.chess(p.id);
          if (rec && classifyEngineRole(gd, rec).isCopyPrepFin) {
            r14KeepSet.add(p.uid);
            keptCopiers++;
          }
        }
      }
    }
    const r14KeepUids = r14KeepSet.size > 0 ? r14KeepSet : null;
    const keepsR14Engine = (set) => !r14KeepUids?.size
      || [...r14KeepUids].every((uid) => set.some((p) => p?.uid === uid));
    const chosenSustainCount = chosen.filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id))).length;
    const bossSustainWant = isGunBossRound(m) && m.round === gd.bossRound ? 2 : 1;
    if (noTouch && chosenSustainCount < bossSustainWant) {
      const healerAlt = buildHealerSwapLineup(m, ps, chosen, gunModel, { maxSustain: bossSustainWant });
      if (healerAlt && keepsR14Engine(healerAlt.set)) {
        const altLineup = new Set(healerAlt.set.map((p) => p.uid));
        if (isGunBossRound(m)) {
          const altDecoy = yield* buildGunBossDecoyPlanSteps(m, ps, healerAlt.set, bodyParams, {
            edgeMode: 'far',
            usePrtsRest: true,
          });
          if (altDecoy) {
            altDecoy.lineup = altLineup;
            altDecoy.swaps = healerAlt.swaps;
            addPlan(altDecoy, 'alt-healer-decoy', null, false);
          }
        }
        const altMain = yield* prtsPlanLayoutSteps(m, ps, healerAlt.set, bodyParams);
        if (altMain) {
          altMain.lineup = altLineup;
          altMain.swaps = healerAlt.swaps;
          addPlan(altMain, 'alt-healer-main', null, false);
        }
        const altHeal = yield* prtsPlanLayoutSteps(m, ps, healerAlt.set, {
          ...bodyParams,
          hold: 6,
          healHold: 3.5,
        });
        if (altHeal) {
          altHeal.lineup = altLineup;
          altHeal.swaps = healerAlt.swaps;
          addPlan(altHeal, 'alt-healer-hold', null, false);
        }
        for (const q of healerAlt.ins) {
          if (!known.has(q.uid)) {
            known.add(q.uid);
            rehChosen.push(q);
          }
        }
      }
    }

    const dpsAlts = buildHiddenCoreDpsLineups(m, ps, chosen, fieldModel(m, ps, true), { keepUids: r14KeepUids });
    for (const alt of dpsAlts) {
      const altLineup = new Set(alt.set.map((p) => p.uid));
      const altMain = yield* prtsPlanLayoutSteps(m, ps, alt.set, bodyParams);
      if (altMain) {
        altMain.lineup = altLineup;
        altMain.swaps = alt.swaps;
        addPlan(altMain, 'alt-dps-main', null, false);
      }
      if (isGunBossRound(m)) {
        const altDecoy = yield* buildGunBossDecoyPlanSteps(m, ps, alt.set, bodyParams, { edgeMode: 'far' });
        if (altDecoy) {
          altDecoy.lineup = altLineup;
          altDecoy.swaps = alt.swaps;
          addPlan(altDecoy, 'alt-dps-decoy', null, false);
        }
      }
      const altChain = yield* buildPrtsLeaderChainSteps(m, ps, alt.set);
      if (altChain) {
        altChain.lineup = altLineup;
        altChain.swaps = alt.swaps;
        addPlan(altChain, 'alt-dps-chain', null, false);
      }
      if (m.bossId === 'boss_7' || m.hiddenBossId === 'boss_7') {
        const altColSpread = yield* prtsPlanLayoutSteps(m, ps, alt.set, {
          ...bodyParams,
          sameColPenalty: 3.5 * FA_BODY_WEIGHT * STRIKE_DPS_FLOOR,
        });
        if (altColSpread) {
          altColSpread.lineup = altLineup;
          altColSpread.swaps = alt.swaps;
          addPlan(altColSpread, 'alt-dps-col-spread', null, false);
        }
      }
      if (leadInfo?.strike) {
        const altStrike = yield* prtsPlanLayoutSteps(m, ps, alt.set, {
          ...LAYOUT_PARAMS,
          body: FA_BODY_WEIGHT,
          strike: FA_STRIKE_PAIR,
          strikeSafe: FA_STRIKE_SAFE,
        });
        if (altStrike) {
          altStrike.lineup = altLineup;
          altStrike.swaps = alt.swaps;
          addPlan(altStrike, 'alt-dps-strike', null, false);
        }
      }
      for (const q of alt.ins) {
        if (!known.has(q.uid)) {
          known.add(q.uid);
          rehChosen.push(q);
        }
      }
    }

    let addedVariants = 0;
    for (const variant of REHEARSAL_VARIANTS) {
      if (addedVariants >= 2) break;
      if (!Object.keys(variant).length) continue;
      const before = plans.length;
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...bodyParams, ...variant }), 'variant', { p: paramsLabel(variant) });
      if (plans.length > before) addedVariants++;
    }

    const chain = yield* buildPrtsLeaderChainSteps(m, ps, chosen);
    if (chain) addPlan(chain, 'leader-chain-build');

    let holdCount = 0;
    for (const holdPlan of yield* prtsLeaderHoldPlansSteps(m, ps, chosen)) {
      const before = plans.length;
      addPlan(holdPlan, 'leader-hold');
      if (plans.length > before && ++holdCount >= 2) break;
    }

    if (leadInfo?.strike) {
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
        ...LAYOUT_PARAMS,
        body: FA_BODY_WEIGHT,
        strike: FA_STRIKE_PAIR,
        strikeSafe: FA_STRIKE_SAFE,
      }), 'strike');
    }

    addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
      ...bodyParams,
      sameColPenalty: 3.5 * FA_BODY_WEIGHT * STRIKE_DPS_FLOOR,
    }), 'col-spread');

    addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
      ...bodyParams,
      spread: 6,
      secondHold: 0.2,
    }), 'spread');

    addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, {
      ...LAYOUT_PARAMS,
      body: FA_BODY_WEIGHT * 0.25,
      hold: 7,
      kill: 2.5,
    }), 'low-body');

    const st = prtsState(ps);
    const owned = ownedBandSummary(m, ps);
    const devourCtx = { focus: st.focus ?? null, second: st.second ?? null, owned };
    for (const feedPlan of yield* prtsDevourFeedSteps(m, ps, chosen, plans.slice(0, 2), devourCtx)) {
      const before = plans.length;
      addPlan(feedPlan, 'devour-feed');
      if (plans.length > before) break;
    }
    for (const base of plans.slice(0, 2)) {
      const baseChosen = base.lineup ? rehChosen.filter((p) => base.lineup.has(p.uid)) : chosen;
      const sa = prtsStackAreaPlan(m, ps, baseChosen, base);
      if (sa) {
        if (base.lineup) {
          sa.lineup = base.lineup;
          sa.swaps = base.swaps;
        }
        addPlan(sa, 'stack-area');
      }
    }
  }

  const maxPlans = Math.min(16, Math.max(m.botRehearsal || 0, 8) + 8);
  if (final) {
    for (const variant of REHEARSAL_VARIANTS) {
      if (plans.length >= maxPlans) break;
      if (!Object.keys(variant).length) continue;
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...bodyParams, ...variant }), 'variant', { p: paramsLabel(variant) });
    }
  }
  if (rehChosen.length > chosen.length) {
    for (const pl of plans) {
      if (!pl.lineup) pl.lineup = ownLineup;
    }
  }

  const candidatePlans = plans.slice(0, maxPlans);
  if (final && candidatePlans.length > 1 && m.botRehearsal > 0 && !m.wave
    && (m.round === gd.hiddenRound || m.round === gd.bossRound)) {
    if (defer) {
      const job = yield* prtsRehearsalSteps(m, ps, rehChosen, candidatePlans, {
        delegate,
        pooled,
        candidateLimit: candidatePlans.length,
        maxCandidates: Math.min(16, candidatePlans.length),
      });
      yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
      return job;
    }
    const best = prtsRehearse(m, ps, rehChosen, candidatePlans);
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, rehChosen, best);
    return null;
  }

  if (candidatePlans[0]) {
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
  }
  return null;
}

function pairSupporterBehindTarget(m, ps, gd, supporter, target, lockedUids) {
  const sLoc = ps.find(supporter.uid);
  const tLoc = ps.find(target.uid);
  if (sLoc?.area !== 'board' || tLoc?.area !== 'board') return false;
  const [sr, sc] = parseKey(sLoc.key);
  const [tr, tc] = parseKey(tLoc.key);
  const supClass = placeClass(ps, gd.chess(supporter.id));
  const legalSet = new Set(legalTiles(ps.deployMap(), supClass).map(([r, c]) => tileKey(r, c)));

  // Already adjacent: rotate in place so supporter directly faces target.
  for (const d of DIRS) {
    const [fr, fc] = frontOf(sr, sc, d);
    if (fr === tr && fc === tc) {
      if ((sLoc.piece?.dir || 'RIGHT') === d) return true;
      return tryAction(() => ps.move(supporter.uid, { area: 'board', row: sr, col: sc }, d));
    }
  }

  const inf = infectionTilesOf(m, ps);
  const candidates = [];
  for (const d of DIRS) {
    const [fr, fc] = frontOf(0, 0, d);
    const nr = tr - fr;
    const nc = tc - fc;
    const k = tileKey(nr, nc);
    if (!legalSet.has(k)) continue;
    const occ = ps.board.get(k);
    if (occ) {
      if (lockedUids.has(occ.uid)) continue;
      const occClass = placeClass(ps, gd.chess(occ.id));
      const occAllLegal = legalTiles(ps.deployMap(), occClass);
      const occLegal = occAllLegal.some(([r, c]) => r === sr && c === sc);
      if (occLegal) {
        const prio = (inf.has(k) ? 0 : 100) + 10;
        candidates.push({ nr, nc, d, prio, relocate: null });
      } else {
        const freeTiles = occAllLegal
          .filter(([r, c]) => {
            const fk = tileKey(r, c);
            return fk !== k && !(r === sr && c === sc) && !ps.board.has(fk);
          })
          .sort((a, b) => {
            const ai = inf.has(tileKey(a[0], a[1])) ? 1 : 0;
            const bi = inf.has(tileKey(b[0], b[1])) ? 1 : 0;
            const ad = Math.abs(a[0] - nr) + Math.abs(a[1] - nc);
            const bd = Math.abs(b[0] - nr) + Math.abs(b[1] - nc);
            return (ai - bi) || (ad - bd) || (a[0] - b[0]) || (a[1] - b[1]);
          });
        if (!freeTiles.length) continue;
        const prio = (inf.has(k) ? 0 : 100) + 5;
        candidates.push({
          nr,
          nc,
          d,
          prio,
          relocate: {
            occUid: occ.uid,
            occDir: occ.dir || 'RIGHT',
            freeRow: freeTiles[0][0],
            freeCol: freeTiles[0][1],
          },
        });
      }
      continue;
    }
    const prio = (inf.has(k) ? 0 : 100) + 20;
    candidates.push({ nr, nc, d, prio, relocate: null });
  }
  candidates.sort((a, b) => b.prio - a.prio || a.nr - b.nr || a.nc - b.nc);
  for (const cand of candidates) {
    if (cand.relocate) {
      const { occUid, occDir, freeRow, freeCol } = cand.relocate;
      if (!tryAction(() => ps.move(occUid, { area: 'board', row: freeRow, col: freeCol }, occDir))) {
        continue;
      }
      if (tryAction(() => ps.move(supporter.uid, { area: 'board', row: cand.nr, col: cand.nc }, cand.d))) {
        return true;
      }
      tryAction(() => ps.move(occUid, { area: 'board', row: cand.nr, col: cand.nc }, occDir));
      continue;
    }
    if (tryAction(() => ps.move(supporter.uid, { area: 'board', row: cand.nr, col: cand.nc }, cand.d))) {
      return true;
    }
  }
  return false;
}

function findPriorityBoardTarget(gd, boardPieces, baseOrder) {
  for (const targetBase of baseOrder) {
    const matches = boardPieces
      .filter((p) => gd.baseIdOf(p.id) === targetBase)
      .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0) || a.uid - b.uid);
    if (matches[0]) return matches[0];
  }
  return null;
}

/**
 * Pairs multiplier supporters generically via `classifyEngineRole`:
 * - battle-stack doublers (e.g. Civilight Eterna) behind active in-battle engine stackers (e.g. Executor Alter, Warfarin),
 * - prep-end copiers (e.g. Saria) behind active prep-end engine printers (e.g. Mountain, Santalla, Thorns Alter, Ines),
 * - prep-start copiers (e.g. Ptilopsis) behind active prep-start engine printers/retriggers (e.g. Santalla, Suzuran).
 */
export function applyHyperMultiplierRig(m, ps) {
  if (!ps) return 0;
  const policy = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role });
  const rig = policy.multiplierRigConfig(m, ps);
  if (!policy.isHyperPrepEndRigActive(m, ps) || !rig) return 0;

  const gd = gdOf(m, ps);
  const isBoss = m.round >= (gd.bossRound ?? 14);
  const isFinal = m.round >= (gd.hiddenRound ?? gd.bossRound ?? 15);
  if (hasDuckLordLobby(m, gd) || (ps.lp ?? 0) < rig.minLp) return 0;

  const boardPieces = [...ps.board.values()].filter((p) => p?.kind === 'chess');
  if (boardPieces.length < 2) return 0;

  const pairedSupporters = new Set();
  const lockedMoveUids = new Set();
  const retSt = prtsEngineSync(m, ps);
  if (retSt?.active && !retSt.lpDanger) {
    if (retSt.engine?.uid != null && ps.find(retSt.engine.uid)?.area === 'board') {
      lockedMoveUids.add(retSt.engine.uid);
    }
    for (const r of retSt.retriggers || []) {
      if (r?.uid != null && ps.find(r.uid)?.area === 'board') {
        lockedMoveUids.add(r.uid);
      }
      for (const t of r?.targets || []) {
        if (t?.uid != null && ps.find(t.uid)?.area === 'board') {
          lockedMoveUids.add(t.uid);
        }
      }
    }
  }
  let paired = 0;

  const tagOf = (p) => {
    const rec = gd.chess(p.id);
    return rec ? classifyEngineRole(gd, rec) : null;
  };
  const sortBest = (arr) => arr.slice().sort(
    (a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
      || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
      || a.uid - b.uid,
  );
  const targetsActiveEngine = (tag) => !!tag?.targetEngineBonds?.some((b) => !!ps.bonds?.[b]?.active);
  const hasActiveOwnBond = (p) => (gd.chess(p.id)?.bonds || []).some((b) => !!ps.bonds?.[b]?.active);
  const bondTopMilestone = (bondId) => {
    const bondRec = typeof gd.bond === 'function' ? gd.bond(bondId) : gd.bonds?.[bondId];
    const ms = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
    return ms.reduce((mx, x) => Math.max(mx, Number(x?.layer ?? 0) || 0), 0) || 150;
  };
  const hasUnreachedEngine = (tag) => !!tag?.targetEngineBonds?.some((b) => {
    if (!ps.bonds?.[b]?.active) return false;
    const cur = ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
    return cur < bondTopMilestone(b);
  });
  const tryPairRole = (supporters, pickTarget, onPaired = null) => {
    for (const sup of sortBest(supporters)) {
      if (pairedSupporters.has(sup.uid) || lockedMoveUids.has(sup.uid)) continue;
      const pool = boardPieces.filter((p) => p.uid !== sup.uid && !pairedSupporters.has(p.uid));
      const tgt = pickTarget(pool, sup);
      if (tgt && pairSupporterBehindTarget(m, ps, gd, sup, tgt, lockedMoveUids)) {
        pairedSupporters.add(sup.uid);
        lockedMoveUids.add(sup.uid);
        lockedMoveUids.add(tgt.uid);
        paired++;
        if (onPaired) onPaired(tgt, sup);
      }
    }
  };

  // 1. Battle-stack doublers (e.g. Civilight Eterna -> active in-battle engine stacker, else active-bond IN_BATTLE stacker).
  // Skipped on boss/hidden rounds because layerGainsEnabled is false during those fights.
  if (!isBoss) {
    const doublers = boardPieces.filter((p) => tagOf(p)?.isBattleStackDoubler || gd.baseIdOf(p.id) === rig.civilightBase);
    tryPairRole(doublers, (pool) => {
      const inBattle = pool.filter((p) => {
        const t = tagOf(p);
        return !!t?.isInBattle && targetsActiveEngine(t);
      });
      if (inBattle.length) {
        const prioBattle = findPriorityBoardTarget(gd, inBattle, rig.civilightTargets);
        return prioBattle || sortBest(inBattle)[0];
      }
      const activeBattle = pool.filter((p) => {
        const rec = gd.chess(p.id);
        const hasInBattleGar = (rec?.garrisonIds || []).some((gid) => gd.garrison(gid)?.eventType === 'IN_BATTLE');
        return hasInBattleGar && hasActiveOwnBond(p);
      });
      if (!activeBattle.length) return null;
      return findPriorityBoardTarget(gd, activeBattle, rig.civilightTargets) || null;
    });
  }

  // 2. Prep-end copiers (e.g. Saria -> active converter on boss/hidden rounds, else unreached engine printer -> converter -> printer).
  const finCopiers = boardPieces.filter((p) => tagOf(p)?.isCopyPrepFin || gd.baseIdOf(p.id) === rig.sariaBase);
  const sariaPriorityBases = [
    MOUNTAIN_BASE,
    SANTALLA_BASE,
    ...rig.printerPriority.filter((b) => b !== MOUNTAIN_BASE && b !== SANTALLA_BASE),
  ];
  const pickByPriority = (list) => {
    for (const base of sariaPriorityBases) {
      const hit = list.find((p) => gd.baseIdOf(p.id) === base);
      if (hit) return hit;
    }
    return list[0] || null;
  };
  const uncappedActiveConverterCount = (p) => {
    const rec = gd.chess(p.id);
    if (!rec) return 0;
    return converterTargetBonds(gd, rec)
      .filter((b) => !!ps.bonds?.[b]?.active && (ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0) < BOND_LAYER_CAP)
      .length;
  };
  const converterBondGainPerCopy = (p) => {
    const rec = gd.chess(p.id);
    if (!rec) return { bonds: [], est: 0 };
    const bonds = converterTargetBonds(gd, rec).filter((b) => !!ps.bonds?.[b]?.active);
    if (!bonds.length) return { bonds, est: 0 };
    let est = 0;
    const baseRate = gd.isGolden(p.id) ? 4 : 2;
    for (const t of traitsOf(gd, rec)) {
      if (t.event !== 'prepEnd' || t.kind !== 'stacks') continue;
      if (t.counter === 'obtained') {
        est += Math.max(12, ps.round?.gainedChess ?? 0) * (t.rate || baseRate);
      } else if (t.counter === 'spent') {
        est += Math.max(8, Math.floor((ps.round?.spent ?? 0) / (t.per || 3))) * (t.rate || baseRate);
      } else {
        est += baseRate * 10;
      }
    }
    if (!(est > 0)) est = baseRate * 10;
    return { bonds, est };
  };
  const projectedAdded = new Map();
  const addProjectedGain = (p) => {
    const { bonds, est } = converterBondGainPerCopy(p);
    for (const b of bonds) projectedAdded.set(b, (projectedAdded.get(b) || 0) + est);
  };
  for (const p of boardPieces) {
    const t = tagOf(p);
    if (t?.isConverter && t.isPrepFin && uncappedActiveConverterCount(p) > 0) addProjectedGain(p);
  }
  const marginalUncappedGain = (p) => marginalCopierGainOverMatch(m, ps, gd, p, boardPieces, projectedAdded);
  tryPairRole(finCopiers, (pool) => {
    const activeConverters = pool
      .filter((p) => {
        const t = tagOf(p);
        return !!t?.isConverter && t.isPrepFin && uncappedActiveConverterCount(p) > 0;
      })
      .sort((a, b) => (
        (marginalUncappedGain(b) - marginalUncappedGain(a))
        || (uncappedActiveConverterCount(b) - uncappedActiveConverterCount(a))
        || (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
        || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
        || a.uid - b.uid
      ));
    if (isBoss) {
      if (activeConverters.length) return activeConverters[0];
      if (isFinal) return null;
    }

    const unreachedPrinters = sortBest(pool.filter((p) => {
      const t = tagOf(p);
      return !!t?.isEnginePrinter && !t.isConverter && t.isPrepFin && hasUnreachedEngine(t);
    }));
    if (unreachedPrinters.length) return pickByPriority(unreachedPrinters);

    if (!isBoss && activeConverters.length) {
      const topGain = marginalUncappedGain(activeConverters[0]);
      const topConverters = activeConverters.filter(
        (p) => marginalUncappedGain(p) === topGain,
      );
      return pickByPriority(topConverters);
    }

    const otherActivePrinters = sortBest(pool.filter((p) => {
      const t = tagOf(p);
      return !!t?.isEnginePrinter && !t.isConverter && t.isPrepFin && targetsActiveEngine(t);
    }));
    if (otherActivePrinters.length) return pickByPriority(otherActivePrinters);

    const activeOrder = sariaPriorityBases.filter((base) => {
      const activeBonds = rig.printerActiveBonds[base];
      return Array.isArray(activeBonds) && activeBonds.some((b) => !!ps.bonds?.[b]?.active);
    });
    return findPriorityBoardTarget(gd, pool, activeOrder);
  }, (tgt) => {
    if (tagOf(tgt)?.isConverter) addProjectedGain(tgt);
  });

  // 3. Prep-start copiers (e.g. Ptilopsis -> active prep-start engine printer, else active prep-start stack supplier; never retriggers).
  // Skipped on the final round since no next prepStart runs.
  if (!isFinal) {
    const startCopiers = boardPieces.filter((p) => tagOf(p)?.isCopyPrepStart);
    const isPrepStartStackSupplier = (tgt, sup) => {
      const rec = gd.chess(tgt.id);
      if (!rec) return false;
      for (const gid of rec.garrisonIds || []) {
        const g = gd.garrison(gid);
        if (!g || g.eventType !== 'SERVER_PREP_START') continue;
        if (g.effectKey === 'SERVER_FRONT_SAME_EFFECT_PREP_START' || g.effectKey === 'SERVER_TRIGGER_ANOTHER') continue;
        if (g.effectKey === 'SERVER_ADD_BOND_POSITION') {
          if (hasActiveOwnBond(tgt) || hasActiveOwnBond(sup)) return true;
        } else if (g.effectKey === 'SERVER_ADD_BOND_CHESS_ALL') {
          if (hasActiveOwnBond(sup)) return true;
        } else if (g.effectKey === 'SERVER_ADD_BOND') {
          const bs = String(g.bbStr?.bond ?? '').split(',').map((s) => s.trim()).filter(Boolean);
          if (bs.some((b) => !!ps.bonds?.[b]?.active)) return true;
        }
      }
      return false;
    };
    tryPairRole(startCopiers, (pool, sup) => {
      const enginePrinters = sortBest(pool.filter((p) => {
        const t = tagOf(p);
        if (!t || t.isCopyPrepStart || t.isRetrigger) return false;
        return t.isEnginePrinter && t.isPrepStart && targetsActiveEngine(t);
      }));
      if (enginePrinters.length) return enginePrinters[0];

      const stackSuppliers = sortBest(pool.filter((p) => {
        const t = tagOf(p);
        if (!t || t.isCopyPrepStart || t.isRetrigger) return false;
        return isPrepStartStackSupplier(p, sup);
      }));
      return stackSuppliers[0] || null;
    });
  }

  return paired;
}

/**
 * The designated hyper seat's kept Investor members (investorKeepUids) waiting in the hand or temp row take the free
 * deploy slots the arranged board left (fewer chess deployed than deployCap): more bodies in the fight, the bond
 * counts either way. Their tiles come from prtsPlanLayoutSteps with every occupied tile excluded, so nothing already
 * on the board moves and no piece the lineup chose is displaced. Returns how many members were deployed.
 */
export function deployBenchedInvestorMembers(m, ps) {
  if (!ps) return 0;
  const free = ps.deployCap - ps.deployCount;
  if (free <= 0) return 0;
  const keep = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);
  const benched = [];
  for (const uid of keep) {
    const loc = ps.find(uid);
    if (loc && loc.area !== 'board') benched.push(loc.piece);
  }
  if (!benched.length) return 0;
  const pieces = benched.slice(0, free);
  const steps = prtsPlanLayoutSteps(m, ps, pieces, LAYOUT_PARAMS, { occupied: new Set(ps.board.keys()) });
  let step = steps.next();
  while (!step.done) step = steps.next();
  const plan = step.value;
  let placed = 0;
  for (const p of pieces) {
    const key = plan?.get(p.uid);
    if (!key || ps.board.has(key) || ps.deployCount >= ps.deployCap) continue;
    const [r, c] = parseKey(key);
    if (tryAction(() => ps.move(p.uid, { area: 'board', row: r, col: c }, plan.dirOf(p.uid)))) placed++;
  }
  return placed;
}

/**
 * Defensive safety net: fills any remaining empty deploy slots from the bench (hand first, then temp),
 * strongest units first, onto unoccupied legal tiles without moving existing board pieces.
 */
function fillUnusedDeploySlots(m, ps) {
  if (!ps) return 0;
  const free = ps.deployCap - ps.deployCount;
  if (free <= 0) return 0;
  const gd = gdOf(m, ps);
  const rank = (p) => (gd.isGolden(p.id) ? 100 : 0) + (gd.tierOf(p.id) || 1) * 10;
  const sortBench = (list) => list
    .filter((p) => p?.kind === 'chess' && gd.chess(p.id))
    .slice()
    .sort((a, b) => rank(b) - rank(a) || a.uid - b.uid);
  const benched = [
    ...sortBench(Array.isArray(ps.hand) ? ps.hand : []),
    ...sortBench(Array.isArray(ps.temp) ? ps.temp : []),
  ];
  if (!benched.length) return 0;
  const pieces = benched.slice(0, free);
  const steps = prtsPlanLayoutSteps(m, ps, pieces, LAYOUT_PARAMS, { occupied: new Set(ps.board.keys()) });
  let step = steps.next();
  while (!step.done) step = steps.next();
  const plan = step.value;
  let placed = 0;
  for (const p of pieces) {
    const key = plan?.get(p.uid);
    if (!key || ps.board.has(key) || ps.deployCount >= ps.deployCap) continue;
    const [r, c] = parseKey(key);
    if (tryAction(() => ps.move(p.uid, { area: 'board', row: r, col: c }, plan.dirOf(p.uid)))) placed++;
  }
  return placed;
}

/**
 * Amendment v2.3 Part B: Applies the Stage E placement pipeline (prtsChooseLineup -> prtsPlanLayoutSteps ->
 * fillUnusedDeploySlots -> applyHyperMultiplierRig) onto an ALREADY-FORKED disposable shadow copy `(sm, sps)`
 * so the exact evaluator can compete it against local board search. Never pass a live match or seat.
 */
export function applyStageEPlacementOnShadow(sm, sps) {
  if (!sm || !sps) return { ok: false };
  const gd = gdOf(sm, sps);
  const chosen = prtsChooseLineup(sm, sps).set;
  if (!Array.isArray(chosen) || !chosen.length) return { ok: false };
  const chosenSet = new Set(chosen.map((p) => p.uid));

  for (const [k, p] of [...sps.board]) {
    if (!p || p.kind !== 'chess' || chosenSet.has(p.uid)) continue;
    const idx = freeSlot(sps.hand);
    if (idx >= 0) {
      tryAction(() => sps.move(p.uid, { area: 'hand', idx }));
      continue;
    }
    const [r, c] = parseKey(k);
    for (const inPiece of chosen) {
      const loc = sps.find(inPiece.uid);
      if (!loc || loc.area === 'board') continue;
      const cls = placeClass(sps, gd.chess(inPiece.id));
      const canSit = legalTiles(sps.deployMap(), cls).some(([lr, lc]) => lr === r && lc === c);
      if (canSit && tryAction(() => sps.move(inPiece.uid, { area: 'board', row: r, col: c }, p.dir || 'RIGHT'))) {
        break;
      }
    }
  }

  const leadInfo = fieldModel(sm, sps, true).lead;
  const bodyParams = leadInfo ? { ...LAYOUT_PARAMS, body: FA_BODY_WEIGHT } : LAYOUT_PARAMS;
  const steps = prtsPlanLayoutSteps(sm, sps, chosen, bodyParams);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const plan = step.value;
  if (plan) {
    for (let pass = 0; pass < 2; pass++) {
      for (const p of chosen) {
        const key = plan.get(p.uid);
        if (!key) continue;
        const dir = plan.dirOf(p.uid) || 'RIGHT';
        const loc = sps.find(p.uid);
        if (!loc || (loc.area === 'board' && loc.key === key && (loc.piece?.dir || 'RIGHT') === dir)) continue;
        const [r, c] = parseKey(key);
        tryAction(() => sps.move(p.uid, { area: 'board', row: r, col: c }, dir));
      }
    }
  }

  fillUnusedDeploySlots(sm, sps);
  applyHyperMultiplierRig(sm, sps);
  return { ok: true };
}

/**
 * The finishLayout owner's tweaks after the rehearsed layout: the Hidden Core's boss item hunt, else the benched
 * Investor members, unused deploy slots, the Lisa trigger and the hyper multiplier rig.
 */
export function prtsFinishLayout(m, ps, { takeOffers = null } = {}) {
  if (!ps) return;
  const gd = gdOf(m, ps);
  if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
    const isHyperSeat = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).plannerIsHyperBattery(m, ps);
    if (isLastMatchRound(m, gd) && isHyperSeat) return;
    const hasUncappedConv = isHyperSeat && ps.allChess().some((p) => {
      const r = p?.kind === 'chess' ? gd.chess(p.id) : null;
      return !!r && classifyEngineRole(gd, r).isConverter
        && converterTargetBonds(gd, r).some((b) => (ps.layers?.[b] || 0) < BOND_LAYER_CAP && !!ps.bonds?.[b]?.active);
    });
    prtsBossItemHunt(m, ps, { sellBench: true, maxRefreshes: hasUncappedConv ? 0 : 35, takeOffers });
    fillUnusedDeploySlots(m, ps);
    applyHyperMultiplierRig(m, ps);
    return;
  }
  deployBenchedInvestorMembers(m, ps);
  fillUnusedDeploySlots(m, ps);
  optimizeLisaGainTrigger(m, ps);
  const skipRig = m.round < gd.bossRound
    && (!!ps._prtsAnchorFallback || ((ps.lp ?? 0) < HYPER_WARM_MIN_LP && !hasUnlockedEngine(m, ps, gd)));
  ps._prtsAnchorFallback = false;
  if (!skipRig) applyHyperMultiplierRig(m, ps);
}

/**
 * Active Originium (`tile_infection`, 70 dmg/s DoT) deployable board tiles for this player.
 */
export function infectionTilesOf(m, ps) {
  const tiles = new Set();
  const st = m?.stage;
  const rows = Array.isArray(st?.rows) ? st.rows : null;
  const legend = st?.tiles && typeof st.tiles === 'object' ? st.tiles : null;
  if (!rows || !legend || !ps?.deployMap) return tiles;

  const field = typeof m.deployFieldOf === 'function' ? m.deployFieldOf(ps) : 'normal';
  for (const [r, c] of legalTiles(ps.deployMap(), 'all')) {
    const [sr, sc] = fieldTile(field, r, c);
    const g = rows[sr]?.[sc];
    const t = g != null && Object.hasOwn(legend, g) ? legend[g] : null;
    if (t && (t.special === 'infection' || t.tileKey === 'tile_infection')) {
      tiles.add(tileKey(r, c));
    }
  }
  return tiles;
}

function activeCoreBondSum(baseBonds, nextBonds, gd, layers = null) {
  let dropPenalty = 0;
  for (const id of gd.bondIds || []) {
    const b = gd.bond(id);
    if (!b) continue;
    const prevTier = baseBonds?.[id]?.active ? (baseBonds[id].tier || 1) : 0;
    const nextTier = nextBonds?.[id]?.active ? (nextBonds[id].tier || 1) : 0;
    if (b.isCore) {
      if (nextTier < prevTier) dropPenalty += 500 * (prevTier - nextTier);
      continue;
    }
    if (b.countMode !== 'BOARD_AND_DECK' && prevTier > 0 && nextTier === 0) {
      const l = layers?.[id] ?? baseBonds?.[id]?.layers ?? 0;
      if (l >= 100) dropPenalty += Math.min(900, Math.round(l * 1.1));
    }
  }
  return dropPenalty;
}

/**
 * Row RH4: her main alliance one member below a threshold she reaches, as a lineup candidate the rehearsal judges (the
 * judge order by role, RH2). Only when the chosen set's member count of her focus alliance is exactly one of its
 * thresholds (data/bonds.json `thresholds`, bondsMeta.js thresholdsOf), so one member fewer drops that tier; never for a
 * downward-count alliance, nor where benching a member keeps the count (an alliance that counts the hand). Each fielded
 * member is tried out, each benched non-member (hand or board, not the temp row) in, and the pair her lineup score
 * (prtsLineupScore) rates best is kept, among those whose focus count is exactly one less. Generic: the alliance is her
 * focus, its numbers from the data.
 * @returns {null | { set: any[], ins: any[], swaps: Array<[number, number]>, bond: string, count: number }}
 */
export function buildOneShortLineup(m, ps, chosen, ctx = null) {
  const gd = gdOf(m, ps);
  const focus = prtsState(ps).focus;
  const bond = focus ? gd.bond(focus) : null;
  if (!bond || bond.thresholdTemplate === 'count_threshold_downward' || !chosen.length) return null;
  const all = ps.allChess();
  const bondsOf = (set) => {
    const uids = new Set(set.map((p) => p.uid));
    return computeBonds(gd, {
      board: new Map(set.map((p, i) => [String(i), p])),
      hand: all.filter((p) => !uids.has(p.uid)),
      layers: ps.layers,
      bondCountBonus: ps.bondCountBonus,
    })[focus];
  };
  const base = bondsOf(chosen);
  const supTh = fieldControlSuppressorThreshold(gd, focus);
  const isSupOver = supTh >= 2 && !!base?.active && base.count > supTh;
  if (!base?.active || (!thresholdsOf(bond).includes(base.count) && !isSupOver)) return null;
  const isMember = (p) => pieceBonds(gd, p, m.rules).includes(focus);
  const sctx = ctx || buildContext(m, ps);
  const needSwaps = isSupOver ? base.count - (supTh - 1) : 1;
  if (needSwaps < 1 || needSwaps > 2) return null;

  let curSet = chosen;
  let curCount = base.count;
  const ins = [];
  const swaps = [];
  for (let step = 0; step < needSwaps; step++) {
    const inSet = new Set(curSet.map((p) => p.uid));
    const members = curSet.filter((p) => p?.kind === 'chess' && isMember(p));
    const outsiders = all.filter((p) => !inSet.has(p.uid) && !isMember(p) && ps.find(p.uid)?.area !== 'temp');
    if (!members.length || !outsiders.length) return null;
    let best = null;
    for (const inn of outsiders) {
      for (const out of members) {
        const set = curSet.map((p) => (p.uid === out.uid ? inn : p));
        if (bondsOf(set)?.count !== curCount - 1) continue;
        const score = prtsLineupScore(m, ps, set, sctx);
        if (!best || score > best.score + 1e-9) best = { set, out, inn, score };
      }
    }
    if (!best) return null;
    curSet = best.set;
    curCount -= 1;
    ins.push(best.inn);
    swaps.push([best.out.uid, best.inn.uid]);
  }
  return { set: curSet, ins, swaps, bond: focus, count: curCount };
}

/**
 * AN3 companion to buildOneShortLineup: when a field-control suppressor focus sits at `supTh - 1` unique fielded
 * members and a unique non-temp benched member exists, swap out 1 non-focus outsider for the best benched member so
 * rehearsal tests the full suppressor threshold against hard waves too.
 * @returns {null | { set: any[], ins: any[], swaps: Array<[number, number]>, bond: string, count: number }}
 */
export function buildThresholdUpLineup(m, ps, chosen, ctx = null) {
  const gd = gdOf(m, ps);
  const focus = prtsState(ps).focus;
  const bond = focus ? gd.bond(focus) : null;
  const supTh = focus ? fieldControlSuppressorThreshold(gd, focus) : 0;
  if (!bond || bond.thresholdTemplate === 'count_threshold_downward' || !chosen.length || supTh < 2) return null;
  const all = ps.allChess();
  const bondsOf = (set) => {
    const uids = new Set(set.map((p) => p.uid));
    return computeBonds(gd, {
      board: new Map(set.map((p, i) => [String(i), p])),
      hand: all.filter((p) => !uids.has(p.uid)),
      layers: ps.layers,
      bondCountBonus: ps.bondCountBonus,
    })[focus];
  };
  const base = bondsOf(chosen);
  if (base?.count !== supTh - 1) return null;
  const inSet = new Set(chosen.map((p) => p.uid));
  const chosenBases = new Set(chosen.map((p) => gd.baseIdOf(p.id)));
  const isMember = (p) => pieceBonds(gd, p, m.rules).includes(focus);
  const outsiders = chosen.filter((p) => p?.kind === 'chess' && !isMember(p));
  const benchedMembers = all.filter((p) => p?.kind === 'chess'
    && !inSet.has(p.uid)
    && isMember(p)
    && !chosenBases.has(gd.baseIdOf(p.id))
    && ps.find(p.uid)?.area !== 'temp');
  if (!outsiders.length || !benchedMembers.length) return null;
  const sctx = ctx || buildContext(m, ps);
  let best = null;
  for (const inn of benchedMembers) {
    for (const out of outsiders) {
      const set = chosen.map((p) => (p.uid === out.uid ? inn : p));
      const nextCount = bondsOf(set)?.count ?? 0;
      if (nextCount < supTh) continue;
      const score = prtsLineupScore(m, ps, set, sctx);
      if (!best || score > best.score + 1e-9) best = { set, out, inn, score, count: nextCount };
    }
  }
  if (!best) return null;
  return { set: best.set, ins: [best.inn], swaps: [[best.out.uid, best.inn.uid]], bond: focus, count: best.count };
}

function buildHealerSwapLineup(m, ps, chosen, model, { maxSustain = 1 } = {}) {
  if (!chosen.length) return null;
  const gd = gdOf(m, ps);
  const curSustain = chosen.filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id))).length;
  if (curSustain >= maxSustain) return null;

  const st = prtsState(ps);
  const inChosen = new Set(chosen.map((p) => p.uid));
  const all = ps.allChess();
  const scoreHealer = (p) => {
    const rec = gd.chess(p.id);
    const bonds = rec?.bonds || [];
    const inFocus = !!(st.focus && bonds.includes(st.focus));
    const inActiveCore = bonds.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active);
    return (gd.isGolden(p.id) ? 100 : 0)
      + (inFocus ? 45 : 0)
      + (inActiveCore ? 24 : 0)
      + (gd.tierOf(p.id) || 1) * 10
      + (rec?.subProfessionId === 'incantationmedic' || rec?.subProfessionId === 'guardian' ? 12 : 0)
      + (p.items?.length || 0) * 5;
  };
  const benchHealers = all
    .filter((p) => p?.kind === 'chess' && !inChosen.has(p.uid) && isTeamSustainRec(gd.chess(p.id)))
    .sort((a, b) => scoreHealer(b) - scoreHealer(a) || a.uid - b.uid);
  const inHealer = benchHealers[0];
  if (!inHealer) return null;

  const fakeHand = all.filter((p) => !inChosen.has(p.uid));
  const baseBoard = new Map(chosen.map((p, i) => [String(i), p]));
  const baseBonds = computeBonds(gd, {
    board: baseBoard,
    hand: fakeHand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });

  const blockers = chosen.filter((p) => p?.kind === 'chess' && isBlockerRec(gd.chess(p.id))).length;
  const flyHitters = chosen.filter((p) => p?.kind === 'chess' && hitsFlyRec(gd.chess(p.id))).length;
  const hasFly = (model?.flyTotal || 0) > 0;

  let bestOut = null;
  let bestCost = Infinity;
  let bestSet = null;
  for (const cand of chosen) {
    if (!cand || cand.kind !== 'chess') continue;
    const rec = gd.chess(cand.id);
    if (!rec) continue;
    if (curSustain > 0 && isTeamSustainRec(rec)) continue;
    const nextSet = chosen.map((p) => (p.uid === cand.uid ? inHealer : p));
    const nextSetUids = new Set(nextSet.map((p) => p.uid));
    const nextBoard = new Map(nextSet.map((p, i) => [String(i), p]));
    const nextHand = all.filter((p) => !nextSetUids.has(p.uid));
    const nextBonds = computeBonds(gd, {
      board: nextBoard,
      hand: nextHand,
      layers: ps.layers,
      bondCountBonus: ps.bondCountBonus,
    });

    let cost = activeCoreBondSum(baseBonds, nextBonds, gd);
    if (isBlockerRec(rec) && blockers <= 1) cost += 400;
    if (hasFly && hitsFlyRec(rec) && flyHitters <= 1) cost += 400;
    if (gd.isGolden(cand.id) || rec.diyFor) cost += 200;
    cost += (gd.tierOf(cand.id) || 1) * 12
      + (cand.items?.length || 0) * 15
      + effDps(model, rangeRec(ps, rec)) * 0.05;

    if (cost < bestCost) {
      bestCost = cost;
      bestOut = cand;
      bestSet = nextSet;
    }
  }
  if (!bestOut || !bestSet) return null;
  return {
    set: bestSet,
    ins: [inHealer],
    swaps: [[bestOut.uid, inHealer.uid]],
  };
}

/**
 * Generates a rehearsal swap replacing a weak non-golden off-focus sustain unit with the
 * strongest bench DPS/core piece when active core bonds do not drop, letting combat rehearsal
 * decide between extra healing and raw clear speed on 0-Touch waves.
 */
function buildDpsDropHealerLineup(m, ps, chosen, model) {
  if (!chosen.length) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const inChosen = new Set(chosen.map((p) => p.uid));
  const all = ps.allChess().filter((p) => p?.kind === 'chess');
  const blockers = chosen.filter((p) => p?.kind === 'chess' && isBlockerRec(gd.chess(p.id))).length;
  const flyHitters = chosen.filter((p) => p?.kind === 'chess' && hitsFlyRec(gd.chess(p.id))).length;
  const hasFly = (model?.flyTotal || 0) > 0;

  const protectEngineRoles = m.round < gd.bossRound
    && prtsDesignatedPolicy(m, ps).locksActiveRoundGainPrintersOnBoard(m, ps);
  const dropCandidates = chosen
    .filter((p) => {
      if (!p || p.kind !== 'chess') return false;
      const rec = gd.chess(p.id);
      if (!rec || !isTeamSustainRec(rec)) return false;
      if (gd.isGolden(p.id) || rec.diyFor) return false;
      if (isBlockerRec(rec) && blockers <= 1) return false;
      if (protectEngineRoles) {
        const tag = classifyEngineRole(gd, rec);
        if (tag.isCopyPrepFin || tag.isCopyPrepStart || tag.isBattleStackDoubler || tag.isRetrigger || tag.isEnginePrinter) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const ra = gd.chess(a.id);
      const rb = gd.chess(b.id);
      const fa = st.focus && (ra?.bonds || []).includes(st.focus) ? 1 : 0;
      const fb = st.focus && (rb?.bonds || []).includes(st.focus) ? 1 : 0;
      if (fa !== fb) return fa - fb;
      const ua = isUtilityHealerRec(ra) ? 1 : 0;
      const ub = isUtilityHealerRec(rb) ? 1 : 0;
      if (ua !== ub) return ua - ub;
      const ba = isBlockerRec(ra) ? 1 : 0;
      const bb = isBlockerRec(rb) ? 1 : 0;
      if (ba !== bb) return ba - bb;
      const ta = gd.tierOf(a.id) || 1;
      const tb = gd.tierOf(b.id) || 1;
      if (ta !== tb) return ta - tb;
      return (a.items?.length || 0) - (b.items?.length || 0) || a.uid - b.uid;
    });
  if (!dropCandidates.length) return null;

  const benchCombat = all.filter((p) => {
    if (inChosen.has(p.uid)) return false;
    const rec = gd.chess(p.id);
    if (!rec || rec.attackKind === 'none') return false;
    return !isHealerRec(rec) || !!rec.diyFor;
  });
  if (!benchCombat.length) return null;

  const fakeHand = all.filter((p) => !inChosen.has(p.uid));
  const baseBoard = new Map(chosen.map((p, i) => [String(i), p]));
  const baseBonds = computeBonds(gd, {
    board: baseBoard,
    hand: fakeHand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });

  let bestRank = -Infinity;
  let bestSwap = null;
  for (const outP of dropCandidates) {
    const outRec = gd.chess(outP.id);
    const outTier = gd.tierOf(outP.id) || 1;
    const outFocus = !!st.focus && (outRec?.bonds || []).includes(st.focus);
    const losesOnlyAir = hasFly && hitsFlyRec(outRec) && flyHitters <= 1;

    for (const inP of benchCombat) {
      const inRec = gd.chess(inP.id);
      if (losesOnlyAir && !hitsFlyRec(inRec)) continue;
      const inTier = gd.tierOf(inP.id) || 1;
      const inFocus = !!st.focus && (inRec?.bonds || []).includes(st.focus);
      const inSecond = (inRec?.bonds || []).some((b) => isPrtsSecond(st, b));
      const inActiveBond = (inRec?.bonds || []).some((b) => ps.bonds?.[b]?.active);
      const isStronger = gd.isGolden(inP.id) || !!inRec?.diyFor
        || inTier >= outTier
        || (!outFocus && (inFocus || inActiveBond));
      if (!isStronger) continue;

      const nextSet = chosen.map((p) => (p.uid === outP.uid ? inP : p));
      const nextUids = new Set(nextSet.map((p) => p.uid));
      const nextBoard = new Map(nextSet.map((p, i) => [String(i), p]));
      const nextHand = all.filter((p) => !nextUids.has(p.uid));
      const nextBonds = computeBonds(gd, {
        board: nextBoard,
        hand: nextHand,
        layers: ps.layers,
        bondCountBonus: ps.bondCountBonus,
      });
      const dropPenalty = activeCoreBondSum(baseBonds, nextBonds, gd);
      if (dropPenalty > 0) continue;

      const rank = (gd.isGolden(inP.id) ? 120 : 0)
        + inTier * 18
        + effDps(model, rangeRec(ps, inRec)) * 0.08
        + (inFocus ? 30 : inSecond ? 15 : 0)
        - (outFocus ? 25 : 0)
        - outTier * 8
        + (inP.items?.length || 0) * 6;
      if (rank > bestRank) {
        bestRank = rank;
        bestSwap = {
          set: nextSet,
          ins: [inP],
          swaps: [[outP.uid, inP.uid]],
        };
      }
    }
  }
  return bestSwap;
}

/**
 * Stage 7D normal-wave co-op sustain & Active Originium placement:
 * - On `m04`, keeps Stage 7B's off-infection safe layout first while testing raw & variants in rehearsal.
 * - On 0-Touch waves, puts `+1 Team Sustain` bench swap candidates early ahead of generic variants.
 */
export function* prtsNormalSustainArrangeSteps(m, ps, { final = false, defer = false, delegate = false, pooled = false } = {}) {
  const gd = gdOf(m, ps);
  const chosen = prtsChooseLineup(m, ps).set;
  const chosenSet = new Set(chosen.map((p) => p.uid));

  for (const [k, p] of [...ps.board]) {
    if (p.kind !== 'chess' || chosenSet.has(p.uid)) continue;
    const idx = freeSlot(ps.hand);
    if (idx >= 0) {
      tryAction(() => ps.move(p.uid, { area: 'hand', idx }));
      continue;
    }
    const [r, c] = parseKey(k);
    let swapped = false;
    for (const inPiece of chosen) {
      const loc = ps.find(inPiece.uid);
      if (!loc || loc.area === 'board') continue;
      const cls = placeClass(ps, gd.chess(inPiece.id));
      const canSit = legalTiles(ps.deployMap(), cls).some(([lr, lc]) => lr === r && lc === c);
      if (canSit && tryAction(() => ps.move(inPiece.uid, { area: 'board', row: r, col: c }, p.dir || 'RIGHT'))) {
        swapped = true;
        break;
      }
    }
    if (!swapped) {
      const nextIdx = freeSlot(ps.hand);
      if (nextIdx >= 0) tryAction(() => ps.move(p.uid, { area: 'hand', idx: nextIdx }));
      else sellUnchosenBoardPiece(m, ps, p, chosenSet);
    }
  }
  yield;

  const plans = [];
  const seen = new Set();
  // `kind` / `extra`: the candidate's label (tagPlan), for the theater's layout record only
  const addPlan = (pl, kind = 'other', extra = null) => {
    if (!pl || !pl.size) return;
    tagPlan(pl, kind, extra);
    const sig = planSignature(pl);
    if (seen.has(sig)) return;
    seen.add(sig);
    plans.push(pl);
  };

  const infectionTiles = infectionTilesOf(m, ps);
  const noTouch = !m.isSolo && !hasTeamMedic(m, gd);
  const model = fieldModel(m, ps, false);

  const basePlan = tagPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS), 'default');
  let safePlan = null;
  if (infectionTiles.size > 0) {
    const candidateSafe = yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { occupied: infectionTiles });
    if (candidateSafe && candidateSafe.size === chosen.length) safePlan = tagPlan(candidateSafe, 'safe');
  }
  const safeOpts = safePlan ? { occupied: infectionTiles } : {};
  const primaryPlan = safePlan || basePlan;
  const hasChosenHealer = chosen.some((p) => p?.kind === 'chess' && isHealerRec(gd.chess(p.id)));
  const hasChosenSustain = chosen.some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));

  let pos = null;
  let lisaCombined = null;
  if (final && m.wave && primaryPlan) {
    const st = prtsState(ps);
    const owned = ownedBandSummary(m, ps);
    pos = yield* positionPlanSteps(m, ps, chosen, primaryPlan, {
      focus: st.focus ?? null,
      second: st.second ?? null,
      owned,
    });
    // row 8d: the re-trigger engine's constrained layout (off the infection tiles when a safe plan exists)
    lisaCombined = yield* engineConstrainedPlanSteps(m, ps, chosen, {
      avoid: safePlan ? infectionTiles : null,
      basePlan: primaryPlan,
    });
  }

  let rehChosen = chosen.slice();
  const known = new Set(rehChosen.map((p) => p.uid));
  const ownLineup = new Set(chosen.map((p) => p.uid));
  /** row RH4's lineup candidate, kept inside the rehearsed count */
  let shortPlan = null;
  let combatPlan = null;
  const addAlt = (alt, pl, lu = 'other') => {
    if (!pl || !pl.size) return;
    pl.lineup = new Set(alt.set.map((p) => p.uid));
    pl.swaps = alt.swaps;
    addPlan(pl, 'lineup', { lu });
    for (const q of alt.ins || []) {
      if (!known.has(q.uid)) {
        known.add(q.uid);
        rehChosen.push(q);
      }
    }
  };

  if (m.botRehearsal === 0) {
    addPlan(lisaCombined || pos || primaryPlan, lisaCombined ? 'engine' : pos ? 'position' : 'default');
    addPlan(basePlan, 'default');
  } else {
    if (lisaCombined) addPlan(lisaCombined, 'engine');
    if (pos) addPlan(pos, 'position');
    if (safePlan) addPlan(safePlan, 'safe');
    addPlan(basePlan, 'default');
    addPlan(
      yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { ...safeOpts, exposure: 'lay2-soft' }),
      'lay2-soft',
    );
    addPlan(
      yield* prtsPlanLayoutSteps(m, ps, chosen, LAYOUT_PARAMS, { ...safeOpts, exposure: 'lay2' }),
      'lay2',
    );
    if (infectionTiles.size > 0 && (hasTeamMedic(m, gd) || hasChosenSustain)) {
      addPlan(yield* buildOriginiumCarryPlanSteps(m, ps, chosen, infectionTiles, model), 'carry');
    }
    if (final && hasDuckLordLobby(m, gd) && m.round >= 5) {
      const v = { hold: 7.5, secondHold: 1.5, spread: 2 };
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }, safeOpts), 'variant', { p: paramsLabel(v) });
    }

    // row RH4 / AN3: her main alliance one member below the threshold she reaches (or stepped up from supTh - 1 to
    // supTh for field-control suppressors), kept inside the rehearsed count below (keepCandidate).
    if (final && m.wave) {
      const focusId = prtsState(ps).focus;
      const supTh = focusId ? fieldControlSuppressorThreshold(gd, focusId) : 0;
      const short = buildOneShortLineup(m, ps, chosen);
      const altLu = short || (supTh >= 2 ? buildThresholdUpLineup(m, ps, chosen) : null);
      const altKind = short ? 'short' : 'full';
      if (altLu) {
        const pl = yield* prtsPlanLayoutSteps(m, ps, altLu.set, LAYOUT_PARAMS, safeOpts);
        addAlt(altLu, pl, altKind);
        if (pl && plans.includes(pl)) shortPlan = pl;
        const budgetNow = prtsRehearsalBudget(m, ps);
        if (supTh >= 2 && budgetNow > FIXED_REHEARSAL_SLOTS && shortPlan) {
          let altExtras = 0;
          const addAltExtra = (extra) => {
            if (!extra || !extra.size || altExtras >= 3 || plans.length >= budgetNow) return;
            const before = plans.length;
            addAlt(altLu, extra, altKind);
            if (plans.length > before) altExtras++;
          };
          addAltExtra(yield* prtsPlanLayoutSteps(m, ps, altLu.set, LAYOUT_PARAMS, { ...safeOpts, exposure: 'lay2-soft' }));
          if (altExtras < 3 && plans.length < budgetNow) {
            for (const ref of prtsRefinedPlans(m, ps, altLu.set, shortPlan)) {
              addAltExtra(ref);
              if (altExtras >= 3 || plans.length >= budgetNow) break;
            }
          }
        }
      }
    }

    // Put 0-Touch `+1 Team Sustain` bench swap right inside early rehearsal candidates before generic variants.
    const chosenSustainCount = chosen.filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id))).length;
    const wantSustain = sustainNeedOf(m, ps).wantCount;
    if (final && m.wave && noTouch && chosenSustainCount < wantSustain) {
      const healerAlt = buildHealerSwapLineup(m, ps, chosen, model, { maxSustain: wantSustain });
      if (healerAlt) {
        if (infectionTiles.size > 0) {
          const healSafe = yield* prtsPlanLayoutSteps(m, ps, healerAlt.set, LAYOUT_PARAMS, { occupied: infectionTiles });
          if (healSafe && healSafe.size === healerAlt.set.length) addAlt(healerAlt, healSafe, 'healer');
        }
        const healBase = yield* prtsPlanLayoutSteps(m, ps, healerAlt.set, {
          ...LAYOUT_PARAMS,
          hold: 6,
          healHold: 3.5,
        });
        addAlt(healerAlt, healBase, 'healer');
        addAlt(healerAlt, yield* prtsPlanLayoutSteps(m, ps, healerAlt.set, LAYOUT_PARAMS, safeOpts), 'healer');
      }
    }

    if (final && m.wave && noTouch && hasChosenSustain) {
      const dpsAlt = buildDpsDropHealerLineup(m, ps, chosen, model);
      if (dpsAlt) {
        addAlt(dpsAlt, yield* prtsPlanLayoutSteps(m, ps, dpsAlt.set, LAYOUT_PARAMS, safeOpts), 'dealer-out');
      }
    }

    if (hasChosenHealer || (noTouch && hasChosenSustain)) {
      const v = { hold: 6, healHold: 3.5, secondHold: 1.0, spread: 3 };
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }, safeOpts), 'variant', { p: paramsLabel(v) });
    }

    for (const variant of REHEARSAL_VARIANTS) {
      if (plans.length >= 9) break;
      if (!Object.keys(variant).length) continue;
      addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...variant }, safeOpts), 'variant', { p: paramsLabel(variant) });
    }

    // (fork) a sweep's count above 8: the same grid as the default path, distinct layouts only (SWEEP_LAYOUT_VARIANTS)
    if (final && m.wave && prtsRehearsalBudget(m, ps) > FIXED_REHEARSAL_SLOTS) {
      for (const variant of SWEEP_LAYOUT_VARIANTS) {
        if (plans.length >= prtsRehearsalBudget(m, ps)) break;
        addPlan(yield* prtsPlanLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...variant }, safeOpts), 'sweep', { p: paramsLabel(variant) });
      }
    }

    if (final && m.wave) {
      if (prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).shouldIncludeCombatAltLineup()) {
        const combatSet = prtsChooseLineup(m, ps, undefined, { ignoreHyperRig: true }).set;
        // Preserve at most 1 unreached deck-engine round_gain_char printer when LP >= 14, never converters/copiers.
        if ((ps.lp ?? 0) >= 14 && prtsDesignatedPolicy(m, ps).locksActiveRoundGainPrintersOnBoard(m, ps)) {
          const deckBonds = deckCountingBonds(gd);
          const onePrinter = chosen.find((p) => {
            if (combatSet.some((c) => c.uid === p.uid)) return false;
            const rec = gd.chess(p.id);
            const tag = rec ? classifyEngineRole(gd, rec) : null;
            return !!tag?.isEnginePrinter && !tag.isConverter && tag.isPrepFin
              && tag.targetEngineBonds.some((b) => deckBonds.includes(b) && !!ps.bonds?.[b]?.active && !hasUnlockedEngine(m, ps, gd));
          });
          if (onePrinter) {
            for (let i = combatSet.length - 1; i >= 0; i--) {
              if (!gd.chess(combatSet[i].id)?.diyFor) {
                combatSet[i] = onePrinter;
                break;
              }
            }
          }
        }
        const combatUids = new Set(combatSet.map((p) => p.uid));
        const outs = chosen.filter((p) => !combatUids.has(p.uid));
        const ins = combatSet.filter((p) => !ownLineup.has(p.uid));
        if (ins.length > 0 && ins.length === outs.length) {
          const alt = {
            set: combatSet,
            ins,
            swaps: outs.map((o, idx) => [o.uid, ins[idx].uid]),
          };
          const prevLen = plans.length;
          addAlt(alt, yield* prtsPlanLayoutSteps(m, ps, combatSet, LAYOUT_PARAMS, safeOpts), 'combat');
          if (plans.length > prevLen) combatPlan = plans[plans.length - 1];
        }
      }
      // (PRTS split) legacy's co-op alternative lineups (bot.js coopAltLineups, legacy chooseLineup judgment) are no
      // longer asked; package 3b adds PRTS's own bench swaps here
    }

    if (rehChosen.length > chosen.length) {
      for (const pl of plans) {
        if (!pl.lineup) pl.lineup = ownLineup;
      }
    }
  }

  // 12 at every count up to 8; a sweep's larger count (up to POOL_MAX_CANDIDATES) raises it
  const maxPlans = Math.min(Math.max(12, m.botRehearsal || 0), Math.max(m.botRehearsal || 0, 8) + 4);
  // the refined copies of the first plan go inside the first botRehearsal slots, which a synchronous rehearsal
  // simulates too; the list keeps its length (a count above 8 also fills it: withRefinedPlans)
  const refineBudget = prtsRehearsalBudget(m, ps);
  const ranked = final && m.wave && m.botRehearsal > 0
    ? withRefinedPlans(m, ps, rehChosen, plans.slice(0, maxPlans), refineBudget)
    : plans;
  // the rehearsal simulates the first refineBudget of these (prtsRehearsalSteps' count): row RH4's candidate is one of them
  let candidatePlans = keepCandidate(ranked.slice(0, maxPlans), shortPlan, refineBudget);
  if (combatPlan) {
    candidatePlans = keepCandidate(candidatePlans, combatPlan, refineBudget);
  }
  if (final && m.wave && m.botRehearsal > 0 && candidatePlans.length > 1) {
    if (defer) {
      const job = yield* prtsRehearsalSteps(m, ps, rehChosen, candidatePlans, {
        delegate,
        pooled,
        candidateLimit: candidatePlans.length,
        maxCandidates: Math.min(POOL_MAX_CANDIDATES, candidatePlans.length),
      });
      yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
      return job;
    }
    const best = prtsRehearse(m, ps, rehChosen, candidatePlans);
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, rehChosen, best);
    return null;
  }

  if (candidatePlans[0]) {
    yield* LEGACY_PREP_ACTIONS.applyPlanSteps(m, ps, chosen, candidatePlans[0]);
  }
  return null;
}
