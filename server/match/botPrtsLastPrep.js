// server/match/botPrtsLastPrep.js — Spec v2.2 Last-Prep Maximizer for PRTS Hyper seats.
// Single objective: O(state) = evalPrtsPrepEndExact(m, ps, board).activeLayers.
// Optimizes the board first, competes 4 whole-prep plan generators (G0 Stage E, G1 positive-value,
// G2 cost<=0 while free refreshes, G3 price-2 efficiency threshold then G1) x {liquidateFirst: false, true}
// on shadow copies, reclaims items from benched carriers, enforces UV36 on boss-time swaps,
// executes the winning plan's tape directly in one pass, and replans only on a real mismatch.
// Pure ESM, strictly P1-pure (zero hardcoded operator, item, bond, or band IDs; zero round-number literals).

import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { freeSlot, legalTiles, parseKey, placeClass } from './board.js';
import { createRehearsalSteps, fieldModel, LayoutPlan, PLAN_DIRS, runSteps } from './bot.js';
import { naturalInfinitePass, prtsTakeOffers } from './botPrtsEconomy.js';
import { shouldRunNaturalInfinite } from './botPrtsEngine.js';
import { foresightBestHiddenCoreTarget } from './botPrtsForesight.js';
import {
  buyOneBossGearOrProjection,
  hasFreeEquipSlot,
  liquidateHiddenRoundDeadPieces,
  prtsBossItemHunt,
  useImmediateConsumables,
} from './botPrtsItems.js';
import { gdOf, tryAction } from './botPrtsMacro.js';
import {
  evalPrtsPrepEndExact,
  evalPrtsPrepEndInPlace,
} from './botPrtsPlacement.js';
import { forkShadow } from './botPrtsPlanner.js';
import { isLastPrep, pieceSellRefund } from './botPrtsValue.js';
import { outcomeKeys } from '../sim/rehearsal.js';

// Spend-converter trigger divisor from official garrison rules (Spec v2 §1: O with spent + 3 minus O, divided by 3).
const SPEND_TRIGGER_DIVISOR = 3;
// Boss rehearsal compares exactly 2 candidates: current board vs proposed board (Spec v2 §6).
const BOSS_CHECK_CANDIDATES = 2;
// Safety bound on real/shadow actions executed in one last-prep rollout (matches prior MAX_LAST_PREP_STEPS).
const MAX_LAST_PREP_ACTIONS = 450;
// Stage E hidden-round action caps (matches botPrts.js at e378fd8a1).
const STAGE_E_INF_MAIN_MAX = 520;
const STAGE_E_INF_SPEND_MAX = 240;
const STAGE_E_HIDDEN_REFRESHES = 24;
const STAGE_E_CORE_PASSES = 3;
const STAGE_E_CORE_LOOP_CAP = 4;
const STAGE_E_CORE_REFRESH_CAP = 2;
const STAGE_E_CORE_FUNDS_FLOOR = 10;
// Loop termination guards for offer/equip/tail loops and state-mismatch replans.
const MAX_TAIL_PASSES = 4;
const MAX_LOOP_GUARD = 64;
const MAX_REPLANS = 8;
const TAPE_OPS = ['buy', 'sell', 'refresh', 'equip', 'move', 'pickReward', 'destroy', 'useArt', 'levelUp', 'freeze'];

function parseTileKey(key) {
  const parts = String(key).split(',');
  return [Number(parts[0]), Number(parts[1])];
}

function countFreeHand(ps) {
  let n = 0;
  for (const x of ps?.hand || []) {
    if (!x) n++;
  }
  return n;
}

function keepsLeftoverFunds(gd, ps) {
  return Array.isArray(gd?.leftoverKeptBands) && gd.leftoverKeptBands.includes(ps?.bandId);
}

function trackedFork(m, ps, stats = null) {
  if (stats) stats.forks++;
  return forkShadow(m, ps);
}

function evalO(m, ps, board = ps?.board, stats = null) {
  if (stats) stats.evalCalls++;
  return evalPrtsPrepEndExact(m, ps, board)?.activeLayers ?? 0;
}

function evalInPlace(sm, sps, stats = null) {
  if (stats) stats.evalCalls++;
  return evalPrtsPrepEndInPlace(sm, sps)?.activeLayers ?? 0;
}

/**
 * Measured marginal active stacks per fund spent on the final board (Spec v2 §1).
 * Reads O with `ps.round.spent` raised by 3 minus O, divided by 3; 0 when no spend converter with room is fielded.
 */
export function measureSpendRate(sm, sps, board = sps?.board, stats = null, o0 = null) {
  if (!sps?.round) return 0;
  const baseO = o0 != null ? o0 : evalO(sm, sps, board, stats);
  const prevSpent = sps.round.spent ?? 0;
  sps.round.spent = prevSpent + SPEND_TRIGGER_DIVISOR;
  let o3;
  try {
    o3 = evalO(sm, sps, board, stats);
  } finally {
    sps.round.spent = prevSpent;
  }
  return Math.max(0, (o3 - baseO) / SPEND_TRIGGER_DIVISOR);
}

/**
 * Data-derived G3 threshold (Amendment v2.1 B.2): spend-per-net-fund efficiency of the cheapest
 * shop operator buy-and-sell, computed directly from GameData prices and sell refund.
 */
function computePrice2Ratio(gd) {
  let minPrice = Infinity;
  let minId = null;
  for (const id of gd?.visibleChess || []) {
    if (gd.isGolden?.(id)) continue;
    const p = gd.chessPrice?.(id);
    if (Number.isFinite(p) && p > 1 && p < minPrice) {
      minPrice = p;
      minId = id;
    }
  }
  if (!minId) return 1;
  const refund = pieceSellRefund(gd, { kind: 'chess', id: minId });
  const netCost = Math.max(1, minPrice - refund);
  return minPrice / netCost;
}

function ensureLastPrepLog(ps, round) {
  if (!ps._prtsLastPrepLog || ps._prtsLastPrepLog.round !== round) {
    Object.defineProperty(ps, '_prtsLastPrepLog', {
      value: {
        round,
        moves: [],
        bossChecks: [],
        uv35Checks: [],
        planMismatches: [],
        generatorStats: [],
        boardOptStats: { calls: 0, totalCandidates: 0, maxCandidatesPerCall: 0, totalMs: 0 },
        chosenPlan: null,
        chosenO: null,
        g0O: null,
        g0RawO: null,
        baseOptO: null,
        firstPricedO: null,
        elapsedMs: 0,
      },
      enumerable: false,
      writable: true,
      configurable: true,
    });
  } else if (!ps._prtsLastPrepLog.boardOptStats) {
    ps._prtsLastPrepLog.boardOptStats = { calls: 0, totalCandidates: 0, maxCandidatesPerCall: 0, totalMs: 0 };
  }
  return ps._prtsLastPrepLog;
}

function cheapStateSig(ps) {
  const hand = (ps?.hand || []).map((x) => (x ? x.id : '')).join(',');
  const shop = (ps?.shop?.slots || []).map((s) => (s && !s.sold ? s.id : '')).join(',');
  const offers = Array.isArray(ps?.offers) ? ps.offers.length : 0;
  return `${ps?.funds ?? 0}|${hand}|${shop}|${offers}`;
}

function attachTapeRecorder(sps, { protectedUids = null } = {}) {
  const tape = [];
  let recording = true;
  for (const op of TAPE_OPS) {
    const orig = sps[op];
    if (typeof orig !== 'function') continue;
    sps[op] = (...args) => {
      if (op === 'sell' && protectedUids && protectedUids.has(args[0])) {
        return { error: 'UV34_PROTECTED' };
      }
      const res = orig.apply(sps, args);
      if (recording && res?.ok !== false && !res?.error) {
        tape.push({ op, args: args.slice(), sigAfter: cheapStateSig(sps) });
      }
      return res;
    };
  }
  return {
    tape,
    setRecording(on) {
      recording = !!on;
    },
  };
}

function boardSignature(board, ps) {
  const pieces = [...(board?.entries() || [])]
    .filter(([, p]) => p?.kind === 'chess')
    .sort((a, b) => a[1].uid - b[1].uid)
    .map(([k, p]) => `${p.uid}@${k}:${p.dir || 'RIGHT'}[${(p.items || []).map((it) => it.id).join('+')}]`)
    .join(' ');
  const layers = Object.entries(ps?.layers || {})
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v}`)
    .join(',');
  return `${layers}|${pieces}`;
}

function boardToLayoutPlan(board) {
  const plan = new LayoutPlan();
  for (const [key, p] of board.entries()) {
    if (!p || p.kind !== 'chess') continue;
    plan.set(p.uid, key);
    plan.dirs.set(p.uid, p.dir || 'RIGHT');
  }
  return plan;
}

function snapshotBoardState(ps) {
  const board = [];
  for (const [key, p] of ps.board.entries()) {
    if (!p || p.kind !== 'chess') continue;
    const [r, c] = parseTileKey(key);
    board.push({ uid: p.uid, row: r, col: c, dir: p.dir || 'RIGHT' });
  }
  const handIdx = new Map();
  for (let i = 0; i < (ps.hand || []).length; i++) {
    const p = ps.hand[i];
    if (p?.kind === 'chess') handIdx.set(p.uid, i);
  }
  return { board, handIdx };
}

function restoreBoardState(ps, snap) {
  const wantOnBoard = new Map(snap.board.map((e) => [e.uid, e]));
  for (const [, p] of [...ps.board.entries()]) {
    if (!p || p.kind !== 'chess' || wantOnBoard.has(p.uid)) continue;
    const targetIdx = snap.handIdx.get(p.uid);
    const idx = targetIdx != null && !ps.hand[targetIdx] ? targetIdx : freeSlot(ps.hand);
    if (idx >= 0) tryAction(() => ps.move(p.uid, { area: 'hand', idx }));
  }
  // Two-pass placement (matches botPrtsPlacement.js) so vacated tiles open on pass 2.
  for (let pass = 0; pass < 2; pass++) {
    for (const e of snap.board) {
      const loc = ps.find(e.uid);
      const wantKey = `${e.row},${e.col}`;
      if (!loc) continue;
      if (loc.area === 'board' && loc.key === wantKey && (loc.piece?.dir || 'RIGHT') === e.dir) continue;
      tryAction(() => ps.move(e.uid, { area: 'board', row: e.row, col: e.col }, e.dir));
    }
  }
}

/**
 * UV36 (Yuri 2026-12-26, "More stacks is better in my opinion"):
 * Once rehearsal shows the boss dies, a board or fielded-set change MUST NOT lower exact `O`;
 * kill time only breaks ties between changes with equal `O`.
 * A change that lowers `O` is allowed only when the boss does not die without it.
 */
function checkBossKillTime(m, ps, curBoard, nextBoard, meta, log, cache = null) {
  const oBefore = evalO(m, ps, curBoard);
  const oAfter = evalO(m, ps, nextBoard);
  if (typeof m?.bossGroupOf !== 'function' || !m.bossGroupOf(ps)?.wave) {
    if (log) log.bossChecks.push({ ...meta, oBefore, oAfter, skipped: 'no_boss_wave', allowed: true });
    return true;
  }
  const curSig = boardSignature(curBoard, ps);
  const nextSig = boardSignature(nextBoard, ps);
  const cacheKey = `${curSig}=>${nextSig}`;
  if (cache && cache.has(cacheKey)) {
    const cached = cache.get(cacheKey);
    if (log) log.bossChecks.push({ ...meta, ...cached, cached: true });
    return cached.allowed;
  }

  const byUid = new Map();
  for (const [, p] of curBoard.entries()) {
    if (p?.kind === 'chess') byUid.set(p.uid, p);
  }
  for (const [, p] of nextBoard.entries()) {
    if (p?.kind === 'chess') byUid.set(p.uid, p);
  }
  const unionPieces = [...byUid.values()];
  const curPlan = boardToLayoutPlan(curBoard);
  const nextPlan = boardToLayoutPlan(nextBoard);
  const limits = { order: 'boss', outcomes: [] };
  const job = runSteps(createRehearsalSteps(m, ps, unionPieces, [curPlan, nextPlan], {
    limits,
    candidateLimit: BOSS_CHECK_CANDIDATES,
    maxCandidates: BOSS_CHECK_CANDIDATES,
  }));
  if (job) job.run();

  const curKeys = outcomeKeys(limits.outcomes[0], ps.playerId);
  const nextKeys = outcomeKeys(limits.outcomes[1], ps.playerId);
  const curTime = curKeys?.time ?? Infinity;
  const nextTime = nextKeys?.time ?? Infinity;
  const curBoss = curKeys?.boss ?? 0;
  const nextBoss = nextKeys?.boss ?? 0;
  const curKills = Number.isFinite(curTime);
  const nextKills = Number.isFinite(nextTime);
  let allowed;
  if (curKills) {
    allowed = nextKills && (oAfter > oBefore || (oAfter === oBefore && nextTime <= curTime));
  } else {
    allowed = nextKills || nextBoss > curBoss || (nextBoss === curBoss && oAfter >= oBefore);
  }

  const entry = { curTime, nextTime, curBoss, nextBoss, oBefore, oAfter, allowed };
  if (cache) cache.set(cacheKey, entry);
  if (log) log.bossChecks.push({ ...meta, ...entry });
  return allowed;
}

function listLegalCarriers(m, ps, gd, rec) {
  const forbidsDiy = itemForbidsDiy(rec);
  const out = [];
  for (const [, p] of ps.board.entries()) {
    if (!p || p.kind !== 'chess') continue;
    if (forbidsDiy && chessIsDiy(gd.chess(p.id))) continue;
    if (!hasFreeEquipSlot(m, ps, p, rec)) continue;
    out.push(p);
  }
  return out;
}

function looseItemsOf(ps) {
  const out = [];
  for (const it of [...(ps?.hand || []), ...(ps?.temp || [])]) {
    if (it?.kind === 'item') out.push(it);
  }
  return out;
}

function hasLegalFieldedCarrier(m, ps, gd, rec) {
  if (!rec) return false;
  const forbidsDiy = itemForbidsDiy(rec);
  for (const [, p] of ps.board.entries()) {
    if (!p || p.kind !== 'chess') continue;
    if (forbidsDiy && chessIsDiy(gd.chess(p.id))) continue;
    if (hasFreeEquipSlot(m, ps, p, rec)) return true;
  }
  return false;
}

/**
 * Pick every pending reward offer by exact shadow `O + funds * rate`.
 * Never shifts `ps.offers` silently on a full hand (Amendment v2.2 F).
 */
function pickOffersByExactO(sm, sps, { log = null, stats = null, boardStats = null } = {}) {
  let guard = 0;
  while (sps.offers?.length > 0 && guard++ < MAX_LOOP_GUARD) {
    const offer = sps.offers[0];
    const slots = offer?.slots || [];
    if (!slots.length) break;
    if (freeSlot(sps.hand) < 0 && !freeLastPrepHandSlotByExactO(sm, sps, { log, stats })) break;

    let bestIdx = 0;
    let bestScore = -Infinity;
    let bestO = -Infinity;
    let bestFunds = -Infinity;

    for (let idx = 0; idx < slots.length; idx++) {
      if (!slots[idx]) continue;
      const { sm: tm, sps: tps } = trackedFork(sm, sps, stats);
      const beforeOfferUids = new Set(tps.allChess().map((p) => p.uid));
      if (!tryAction(() => tps.pickReward(idx))) continue;
      equipLastPrepByExactO(tm, tps, { equipZeroGain: false, stats });
      if (slots[idx].kind === 'chess') {
        const newOfferUids = new Set(
          tps.allChess()
            .filter((p) => p?.kind === 'chess' && !beforeOfferUids.has(p.uid) && tps.find(p.uid)?.area === 'hand')
            .map((p) => p.uid),
        );
        if (newOfferUids.size > 0) {
          tryBestSingleBoardMove(tm, tps, newOfferUids, stats, null, boardStats);
        }
      }
      const funds = tps.funds ?? 0;
      const o = evalO(tm, tps, tps.board, stats);
      const rate = measureSpendRate(tm, tps, tps.board, stats, o);
      const sc = o + (funds * rate);
      if (
        sc > bestScore
        || (sc === bestScore && o > bestO)
        || (sc === bestScore && o === bestO && funds > bestFunds)
      ) {
        bestScore = sc;
        bestO = o;
        bestFunds = funds;
        bestIdx = idx;
      }
    }

    const oBefore = log ? evalO(sm, sps, sps.board, stats) : 0;
    const pickedSlot = slots[bestIdx];
    const pickedId = pickedSlot?.id ?? null;
    if (!tryAction(() => sps.pickReward(bestIdx))) break;
    if (pickedSlot?.kind === 'chess') {
      optimizeBoardByExactO(sm, sps, { log, stats, boardStats });
    }
    if (log) {
      log.moves.push({ op: 'pickReward', idx: bestIdx, itemId: pickedId, oBefore, oAfter: evalO(sm, sps, sps.board, stats) });
    }
  }
}

/**
 * Safe offer drain for Stage E (`G0`) on shadow copies (Amendment v2.2 F):
 * frees a hand slot on tape when needed and NEVER silently calls `offers.shift()` on a full hand.
 */
function safeStageETakeOffers(sm, sps, { log = null, stats = null, boardStats = null } = {}) {
  let guard = 0;
  while (sps.offers?.length > 0 && guard++ < MAX_LOOP_GUARD) {
    if (freeSlot(sps.hand) < 0 && !freeLastPrepHandSlotByExactO(sm, sps, { log, stats })) break;
    const beforeLen = sps.offers.length;
    prtsTakeOffers(sm, sps);
    if (sps.offers.length >= beforeLen) break;
  }
  if (sps.offers?.length > 0 && freeSlot(sps.hand) >= 0) {
    pickOffersByExactO(sm, sps, { log, stats, boardStats });
  }
}

/**
 * Equip loose items in hand/temp onto the legal board carrier maximizing exact `O`
 * (tie-breaking on measured spend rate, pair bonus, tier, uid).
 * Amendment v2.1 Part C: when `equipZeroGain` is false (during cycling), hold items whose exact
 * gain is 0 (e.g. unpaired bridge morphs) in hand until the final equip pass.
 */
export function equipLastPrepByExactO(m, ps, { log = null, equipZeroGain = true, stats = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps) return 0;
  useImmediateConsumables(m, ps, { takeOffers: () => pickOffersByExactO(m, ps, { log, stats }) });

  let equipped = 0;
  const equipCap = gd.equipPerChess || 2;
  for (let guard = 0; guard < MAX_LOOP_GUARD; guard++) {
    const loose = looseItemsOf(ps);
    if (!loose.length) break;

    const oBase = evalO(m, ps, ps.board, stats);
    const rateBase = equipZeroGain ? 0 : measureSpendRate(m, ps, ps.board, stats, oBase);
    const looseMorph = loose.find((x) => gd.item(x.id)?.canGiveBond) || null;
    const seenItemIds = new Set();
    let bestMove = null;
    const ensureRate = (c) => {
      if (c.rateAfter < 0) {
        c.rateAfter = measureSpendRate(c.tm, c.tps, c.tps.board, stats, c.oAfter);
      }
      return c.rateAfter;
    };

    for (const item of loose) {
      if (!ps.find(item.uid)) continue;
      if (seenItemIds.has(item.id)) continue;
      seenItemIds.add(item.id);
      const rec = gd.item(item.id);
      if (!rec) continue;
      const carriers = listLegalCarriers(m, ps, gd, rec);
      if (!carriers.length) continue;

      for (const carrier of carriers) {
        const { sm: tm, sps: tps } = trackedFork(m, ps, stats);
        const tItem = tps.find(item.uid)?.piece;
        const tCarrier = tps.find(carrier.uid)?.piece;
        if (!tItem || !tCarrier) continue;
        if (!tryAction(() => tps.equip(tItem.uid, tCarrier.uid))) continue;

        let pairedMorphUid = null;
        if (
          looseMorph
          && looseMorph.uid !== item.uid
          && rec.giveBondId
          && !rec.canGiveBond
          && ((carrier.items?.length || 0) + 2) <= equipCap
        ) {
          const tMorph = tps.find(looseMorph.uid)?.piece;
          if (tMorph && tryAction(() => tps.equip(tMorph.uid, tCarrier.uid))) {
            pairedMorphUid = looseMorph.uid;
          }
        }

        const fundsBeforeEquip = ps.funds ?? 0;
        const oAfter = evalO(tm, tps, tps.board, stats);
        const fundsGain = (tps.funds ?? 0) - fundsBeforeEquip;
        const tier = gd.tierOf(carrier.id) || 1;
        let rateAfter = -1;
        if (!equipZeroGain && oAfter <= oBase && fundsGain <= 0) {
          rateAfter = measureSpendRate(tm, tps, tps.board, stats, oAfter);
          if (rateAfter <= rateBase) continue;
        }
        const pairBonus = (pairedMorphUid != null && oAfter > oBase) ? 1 : 0;

        const cand = {
          itemUid: item.uid,
          itemId: item.id,
          carrierUid: carrier.uid,
          carrierId: carrier.id,
          pairedMorphUid,
          oAfter,
          fundsGain,
          rateAfter,
          pairBonus,
          tier,
          tm,
          tps,
        };
        let beats = false;
        if (!bestMove || cand.oAfter > bestMove.oAfter) {
          beats = true;
        } else if (cand.oAfter === bestMove.oAfter && cand.fundsGain !== bestMove.fundsGain) {
          beats = cand.fundsGain > bestMove.fundsGain;
        } else if (cand.oAfter === bestMove.oAfter) {
          const cRate = ensureRate(cand);
          const bRate = ensureRate(bestMove);
          if (
            cRate > bRate
            || (cRate === bRate && cand.pairBonus > bestMove.pairBonus)
            || (cRate === bRate && cand.pairBonus === bestMove.pairBonus && cand.tier > bestMove.tier)
            || (cRate === bRate && cand.pairBonus === bestMove.pairBonus && cand.tier === bestMove.tier && cand.carrierUid < bestMove.carrierUid)
          ) {
            beats = true;
          }
        }
        if (beats) bestMove = cand;
      }
    }

    if (bestMove) {
      bestMove.tm = null;
      bestMove.tps = null;
    }

    if (!bestMove) break;
    const oBefore = log ? evalO(m, ps, ps.board, stats) : 0;
    if (!tryAction(() => ps.equip(bestMove.itemUid, bestMove.carrierUid))) break;
    equipped++;
    if (log) {
      log.moves.push({
        op: 'equip',
        itemId: bestMove.itemId,
        targetId: bestMove.carrierId,
        oBefore,
        oAfter: evalO(m, ps, ps.board, stats),
      });
    }
    if (bestMove.pairedMorphUid != null && ps.find(bestMove.pairedMorphUid)) {
      const mBefore = log ? evalO(m, ps, ps.board, stats) : 0;
      if (tryAction(() => ps.equip(bestMove.pairedMorphUid, bestMove.carrierUid))) {
        equipped++;
        if (log) {
          log.moves.push({
            op: 'equip',
            itemId: looseMorph?.id ?? null,
            targetId: bestMove.carrierId,
            oBefore: mBefore,
            oAfter: evalO(m, ps, ps.board, stats),
          });
        }
      }
    }
  }
  return equipped;
}

function findBestSingleBoardMove(
  m,
  ps,
  { rejectedMoves = null, onlyIncomingUids = null, stats = null, boardStats = null, curO = null } = {},
) {
  const t0 = Date.now();
  const gd = gdOf(m, ps);
  const baseO = curO != null ? curO : evalO(m, ps, ps.board, stats);
  const deployMap = ps.deployMap();
  let best = null;
  let candidates = 0;

  const evalCandidate = (trial, mv) => {
    candidates++;
    const oAfter = evalO(m, ps, trial, stats);
    if (oAfter > baseO && (!best || oAfter > best.oAfter)) {
      best = { ...mv, oAfter };
    }
  };

  // Deduplicate identical hand pieces only when no rejection filter differentiates UIDs.
  const dedupHand = !rejectedMoves || rejectedMoves.size === 0;
  const seenHandKeys = dedupHand ? new Set() : null;
  const handChess = [];
  for (const p of ps.hand || []) {
    if (!p || p.kind !== 'chess') continue;
    if (onlyIncomingUids && !onlyIncomingUids.has(p.uid)) continue;
    if (seenHandKeys) {
      const sig = `${p.id}|${(p.items || []).map((it) => it.id).join('+')}`;
      if (seenHandKeys.has(sig)) continue;
      seenHandKeys.add(sig);
    }
    handChess.push(p);
  }

  const legalOf = (piece) => {
    const rec = gd.chess(piece.id);
    if (!rec) return [];
    return legalTiles(deployMap, placeClass(ps, rec));
  };

  // Move types 1 & 2 (Part B): hand piece -> any free legal tile with every facing,
  // and hand piece replacing any fielded piece with every facing.
  for (const incoming of handChess) {
    const legal = legalOf(incoming);
    if (!legal.length) continue;

    if (ps.deployCount < ps.deployCap) {
      for (const [lr, lc] of legal) {
        const key = `${lr},${lc}`;
        if (ps.board.has(key)) continue;
        for (const dir of PLAN_DIRS) {
          const rejKey = `add:${incoming.uid}:${key}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const trial = new Map(ps.board);
          trial.set(key, { ...incoming, dir });
          evalCandidate(trial, { kind: 'add', incoming, outPiece: null, r: lr, c: lc, dir, rejKey });
        }
      }
    }

    for (const [tileKey, outPiece] of ps.board.entries()) {
      if (!outPiece || outPiece.kind !== 'chess') continue;
      const baseRej = `swap:${incoming.uid}:${outPiece.uid}`;
      if (rejectedMoves && rejectedMoves.has(baseRej)) continue;
      const [r, c] = parseTileKey(tileKey);
      const baseTrial = new Map(ps.board);
      baseTrial.delete(tileKey);

      if (legal.some(([lr, lc]) => lr === r && lc === c)) {
        for (const dir of PLAN_DIRS) {
          const trial = new Map(baseTrial);
          trial.set(tileKey, { ...incoming, dir });
          evalCandidate(trial, { kind: 'swap', incoming, outPiece, r, c, dir, rejKey: baseRej });
        }
      } else {
        for (const [lr, lc] of legal) {
          const altKey = `${lr},${lc}`;
          if (baseTrial.has(altKey)) continue;
          for (const dir of PLAN_DIRS) {
            const trial = new Map(baseTrial);
            trial.set(altKey, { ...incoming, dir });
            evalCandidate(trial, { kind: 'swap', incoming, outPiece, r: lr, c: lc, dir, rejKey: baseRej });
          }
        }
      }
    }
  }

  // Move type 3 (Part B): any fielded piece -> another tile or facing (including board-to-board swaps).
  if (!onlyIncomingUids) {
    const fielded = [...ps.board.entries()]
      .filter(([, p]) => p?.kind === 'chess')
      .map(([key, piece]) => {
        const [r, c] = parseKey(key);
        return { key, r, c, piece, legal: legalOf(piece) };
      });

    for (const f of fielded) {
      const curDir = f.piece.dir || 'RIGHT';
      // In-place rotation (every other facing).
      for (const dir of PLAN_DIRS) {
        if (dir === curDir) continue;
        const rejKey = `rot:${f.piece.uid}:${f.key}:${dir}`;
        if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
        const trial = new Map(ps.board);
        trial.set(f.key, { ...f.piece, dir });
        evalCandidate(trial, { kind: 'reposition', piece: f.piece, outPiece: null, r: f.r, c: f.c, dir, rejKey });
      }
      // Move to any free legal tile with every facing.
      for (const [lr, lc] of f.legal) {
        const key = `${lr},${lc}`;
        if (ps.board.has(key)) continue;
        for (const dir of PLAN_DIRS) {
          const rejKey = `rep:${f.piece.uid}:${key}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const trial = new Map(ps.board);
          trial.delete(f.key);
          trial.set(key, { ...f.piece, dir });
          evalCandidate(trial, { kind: 'reposition', piece: f.piece, outPiece: null, r: lr, c: lc, dir, rejKey });
        }
      }
    }

    // Swap tiles between any two fielded pieces where each target tile is legal for its incoming piece.
    for (let i = 0; i < fielded.length; i++) {
      const a = fielded[i];
      for (let j = i + 1; j < fielded.length; j++) {
        const b = fielded[j];
        const aCanSitB = a.legal.some(([lr, lc]) => lr === b.r && lc === b.c);
        const bCanSitA = b.legal.some(([lr, lc]) => lr === a.r && lc === a.c);
        if (!aCanSitB || !bCanSitA) continue;
        const rejKey = `tswap:${a.piece.uid}:${b.piece.uid}`;
        if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
        for (const dirA of PLAN_DIRS) {
          const trial = new Map(ps.board);
          trial.set(b.key, { ...a.piece, dir: dirA });
          trial.set(a.key, { ...b.piece, dir: b.piece.dir || 'RIGHT' });
          evalCandidate(trial, {
            kind: 'board_tile_swap',
            piece: a.piece,
            outPiece: b.piece,
            r: b.r,
            c: b.c,
            dir: dirA,
            rejKey,
          });
        }
      }
    }
  }

  if (boardStats) {
    boardStats.calls++;
    boardStats.totalCandidates += candidates;
    if (candidates > boardStats.maxCandidatesPerCall) boardStats.maxCandidatesPerCall = candidates;
    boardStats.totalMs += Date.now() - t0;
  }

  return best;
}

function executeBoardMove(ps, mv) {
  if (mv.kind === 'add') {
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  if (mv.kind === 'reposition' || mv.kind === 'board_tile_swap') {
    return tryAction(() => ps.move(mv.piece.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  const inLoc = ps.find(mv.incoming.uid);
  const outLoc = ps.find(mv.outPiece.uid);
  if (!inLoc || !outLoc) return false;
  if (`${mv.r},${mv.c}` === outLoc.key) {
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  const hSlot = freeSlot(ps.hand);
  if (hSlot >= 0) {
    if (!tryAction(() => ps.move(mv.outPiece.uid, { area: 'hand', idx: hSlot }))) return false;
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  return false;
}

function tryBestSingleBoardMove(m, ps, onlyIncomingUids = null, stats = null, curO = null, boardStats = null) {
  const baseO = curO != null ? curO : evalO(m, ps, ps.board, stats);
  const mv = findBestSingleBoardMove(m, ps, { onlyIncomingUids, stats, boardStats, curO: baseO });
  if (!mv) return false;
  const snap = snapshotBoardState(ps);
  if (!executeBoardMove(ps, mv)) {
    restoreBoardState(ps, snap);
    return false;
  }
  if (evalO(m, ps, ps.board, stats) <= baseO) {
    restoreBoardState(ps, snap);
    return false;
  }
  return true;
}

function optimizeBoardByExactO(
  m,
  ps,
  { enforceBossKill = false, realMatch = null, realPs = null, log = null, rejectedMoves = null, bossCache = null, stats = null, boardStats = null } = {},
) {
  const rejected = rejectedMoves || new Set();
  const maxIters = Math.max(4, ((ps.hand?.length || 0) + (ps.board?.size || 0)) * 2);
  let curO = evalO(m, ps, ps.board, stats);

  for (let iter = 0; iter < maxIters; iter++) {
    const mv = findBestSingleBoardMove(m, ps, { rejectedMoves: rejected, stats, boardStats, curO });
    if (!mv) break;

    const snap = snapshotBoardState(ps);
    if (enforceBossKill && (mv.kind === 'swap' || mv.kind === 'board_tile_swap' || mv.kind === 'reposition') && realMatch && realPs) {
      const { sps: tps } = trackedFork(m, ps, stats);
      const tMv = {
        ...mv,
        incoming: mv.incoming ? tps.find(mv.incoming.uid)?.piece : null,
        piece: mv.piece ? tps.find(mv.piece.uid)?.piece : null,
        outPiece: mv.outPiece ? tps.find(mv.outPiece.uid)?.piece : null,
      };
      if (!executeBoardMove(tps, tMv)) {
        rejected.add(mv.rejKey);
        continue;
      }
      const allowed = checkBossKillTime(
        realMatch,
        realPs,
        ps.board,
        tps.board,
        { kind: mv.kind, outId: mv.outPiece?.id ?? null, inId: mv.incoming?.id ?? mv.piece?.id ?? null },
        log,
        bossCache,
      );
      if (!allowed) {
        rejected.add(mv.rejKey);
        continue;
      }
    }

    if (!executeBoardMove(ps, mv)) {
      restoreBoardState(ps, snap);
      rejected.add(mv.rejKey);
      continue;
    }
    const verifiedO = evalO(m, ps, ps.board, stats);
    if (verifiedO <= curO) {
      restoreBoardState(ps, snap);
      rejected.add(mv.rejKey);
      continue;
    }
    if (log) {
      log.moves.push({
        op: 'board_move',
        kind: mv.kind,
        inId: mv.incoming?.id ?? mv.piece?.id ?? null,
        outId: mv.outPiece?.id ?? null,
        oBefore: curO,
        oAfter: verifiedO,
      });
    }
    curO = verifiedO;
  }
  return curO;
}

/**
 * Amendment v2.2 Part D: After the final fielded set is fixed, sell any benched piece carrying items
 * when the sale does not lower exact `O` and re-equip its dropped items onto legal fielded carriers.
 */
export function reclaimBenchedItemsByExactO(m, ps, { log = null, stats = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps) return 0;
  let reclaimed = 0;

  for (let guard = 0; guard < MAX_LOOP_GUARD; guard++) {
    const oBefore = evalO(m, ps, ps.board, stats);
    const carriers = (ps.hand || []).filter((p) => {
      if (!p || p.kind !== 'chess' || !(p.items?.length > 0)) return false;
      if (countFreeHand(ps) + 1 < p.items.length) return false;
      return p.items.some((it) => hasLegalFieldedCarrier(m, ps, gd, gd.item(it.id)));
    });
    if (!carriers.length) break;

    let picked = null;
    for (const p of carriers) {
      const { sm: tm, sps: tps } = trackedFork(m, ps, stats);
      const tPiece = tps.find(p.uid)?.piece;
      if (!tPiece) continue;
      const itemUids = (tPiece.items || []).map((it) => it.uid);
      const fundsBefore = tps.funds ?? 0;
      if (!tryAction(() => tps.sell(p.uid))) continue;
      equipLastPrepByExactO(tm, tps, { equipZeroGain: true, stats });
      const oAfter = evalO(tm, tps, tps.board, stats);
      if (oAfter < oBefore) continue;
      const strandedWithCarrier = itemUids.some((iuid) => {
        const iLoc = tps.find(iuid);
        if (!iLoc || (iLoc.area !== 'hand' && iLoc.area !== 'temp')) return false;
        return hasLegalFieldedCarrier(tm, tps, gdOf(tm, tps), gdOf(tm, tps).item(iLoc.piece?.id));
      });
      if (strandedWithCarrier) continue;
      const refund = (tps.funds ?? 0) - fundsBefore;
      if (!picked || oAfter > picked.oAfter || (oAfter === picked.oAfter && refund > picked.refund)) {
        picked = { uid: p.uid, id: p.id, items: (p.items || []).map((it) => it.id), oAfter, refund };
      }
    }

    if (!picked) break;
    if (!tryAction(() => ps.sell(picked.uid))) break;
    equipLastPrepByExactO(m, ps, { equipZeroGain: true, stats });
    reclaimed++;
    if (log) {
      log.moves.push({
        op: 'sell_and_reequip',
        reason: 'reclaim_benched_items',
        id: picked.id,
        items: picked.items,
        oBefore,
        oAfter: evalO(m, ps, ps.board, stats),
      });
    }
  }
  return reclaimed;
}

function findLiquidablePieces(sm, sps, { excludeUids = null, onlyBench = false, stats = null } = {}) {
  const oBase = evalO(sm, sps, sps.board, stats);
  const out = [];
  const all = sps.allChess().filter((p) => p?.kind === 'chess');

  for (const p of all) {
    if (excludeUids && excludeUids.has(p.uid)) continue;
    const loc = sps.find(p.uid);
    if (!loc) continue;
    if (onlyBench && loc.area !== 'hand') continue;

    const itemCount = p.items?.length || 0;
    const inHand = loc.area === 'hand';
    if (countFreeHand(sps) + (inHand ? 1 : 0) < itemCount) continue;

    const { sm: tm, sps: tps } = trackedFork(sm, sps, stats);
    const tPiece = tps.find(p.uid)?.piece;
    if (!tPiece) continue;
    const itemUids = (tPiece.items || []).map((it) => it.uid);
    const fundsBefore = tps.funds ?? 0;

    if (!tryAction(() => tps.sell(p.uid))) continue;
    const refund = (tps.funds ?? 0) - fundsBefore;

    if (itemUids.length > 0) {
      equipLastPrepByExactO(tm, tps, { equipZeroGain: true, stats });
      const looseAfter = itemUids.some((iuid) => {
        const iLoc = tps.find(iuid);
        return iLoc && (iLoc.area === 'hand' || iLoc.area === 'temp');
      });
      if (looseAfter) continue;
    }

    if (loc.area === 'board') {
      optimizeBoardByExactO(tm, tps, { stats });
    }

    const rAfter = measureSpendRate(tm, tps, tps.board, stats);
    const oAfter = evalInPlace(tm, tps, stats);
    if (oAfter < oBase) continue;
    const gain = (oAfter - oBase) + (refund * rAfter);
    if (gain > 0 || (oAfter === oBase && refund > 0)) {
      out.push({ uid: p.uid, id: p.id, area: loc.area, refund, oAfter, rAfter, gain });
    }
  }

  out.sort((a, b) => (b.gain - a.gain) || (b.oAfter - a.oAfter) || (b.refund - a.refund) || (a.uid - b.uid));
  return out;
}

/**
 * Free one hand slot by equipping valuable items first, else selling the best liquidable bench piece
 * (without lowering `O` or stranding items).
 */
export function freeLastPrepHandSlotByExactO(m, ps, { log = null, excludeUids = null, stats = null } = {}) {
  if (freeSlot(ps.hand) >= 0) return true;
  equipLastPrepByExactO(m, ps, { log, equipZeroGain: true, stats });
  if (freeSlot(ps.hand) >= 0) return true;

  const cands = findLiquidablePieces(m, ps, { excludeUids, onlyBench: true, stats });
  if (!cands.length) return false;
  const pick = cands[0];
  const loc = ps.find(pick.uid);
  const items = (loc?.piece?.items || []).map((it) => it.id);
  const oBefore = log ? evalO(m, ps, ps.board, stats) : 0;
  if (!tryAction(() => ps.sell(pick.uid))) return false;
  if (items.length > 0) equipLastPrepByExactO(m, ps, { equipZeroGain: true, stats });
  if (log) {
    log.moves.push({
      op: items.length > 0 ? 'sell_and_reequip' : 'sell',
      reason: 'hand_room',
      id: pick.id,
      ...(items.length > 0 ? { items } : {}),
      oBefore,
      oAfter: evalO(m, ps, ps.board, stats),
    });
  }
  return freeSlot(ps.hand) >= 0;
}

function compareSlotCands(a, b) {
  if (!a) return 1;
  if (!b) return -1;
  const aFree = a.cost <= 0;
  const bFree = b.cost <= 0;
  if (aFree !== bFree) return aFree ? -1 : 1;
  if (aFree && bFree) {
    if (a.cost !== b.cost) return a.cost - b.cost;
    if (a.val !== b.val) return b.val - a.val;
    return a.slotIdx - b.slotIdx;
  }
  if (a.ratio !== b.ratio) return b.ratio - a.ratio;
  if (a.val !== b.val) return b.val - a.val;
  return a.slotIdx - b.slotIdx;
}

function isEligibleByMode(mode, cost, val, rateNow, price2Ratio) {
  if (mode === 'cost0') return cost <= 0 && (val > 0 || cost < 0);
  if (cost <= 0) return val > 0 || cost < 0;
  if (val <= 0) return false;
  const ratio = val / cost;
  if (mode === 'g3') {
    return rateNow === 0 || ratio >= (price2Ratio * rateNow);
  }
  return ratio > rateNow;
}

function evaluateShopSlot(baseM, basePs, slotIdx, origFundsBefore, origSpentBefore, oNow, rateNow, mode, soldUidForRoom, freedByEquip, stats, boardStats) {
  const slot = basePs.shop?.slots?.[slotIdx];
  if (!slot || slot.sold) return null;
  const price = basePs.priceOf(slot);
  if (price > (basePs.funds ?? 0)) return null;

  // Fork once from prepared base state (hand-room check already hoisted in pickBestShopBuy).
  const { sm: bm, sps: bps } = trackedFork(baseM, basePs, stats);
  const beforeUids = new Set(bps.allChess().map((p) => p.uid));
  const looseBefore = new Set(looseItemsOf(bps).map((it) => it.uid));
  if (!tryAction(() => bps.buy(slotIdx))) return null;
  pickOffersByExactO(bm, bps, { stats, boardStats });
  useImmediateConsumables(bm, bps, { takeOffers: () => pickOffersByExactO(bm, bps, { stats, boardStats }) });

  let keepRaw = null;
  let sellRaw = null;

  // Score sellBack branch first on a copy of post-buy state.
  if (slot.kind === 'chess') {
    const { sm: s2m, sps: s2ps } = trackedFork(bm, bps, stats);
    const gained = s2ps.allChess().filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid));
    for (const p of gained) {
      if (!s2ps.find(p.uid) || (p.items?.length || 0) > 0) continue;
      tryAction(() => s2ps.sell(p.uid));
    }
    const cost = origFundsBefore - (s2ps.funds ?? 0);
    if (mode !== 'cost0' || cost <= 0) {
      const spentAfter = s2ps.round?.spent ?? origSpentBefore;
      const oAfter = evalInPlace(s2m, s2ps, stats);
      const dSpent = spentAfter - origSpentBefore;
      const triggers = Math.floor(spentAfter / SPEND_TRIGGER_DIVISOR) - Math.floor(origSpentBefore / SPEND_TRIGGER_DIVISOR);
      const rem = dSpent - (triggers * SPEND_TRIGGER_DIVISOR);
      const val = (oAfter - oNow) + (rem > 0 ? rem * rateNow : 0);
      sellRaw = {
        slotIdx,
        slotId: slot.id,
        kind: slot.kind,
        sellBack: true,
        soldUidForRoom,
        freedByEquip,
        cost,
        val,
        ratio: cost > 0 ? val / cost : Infinity,
        oAfter,
      };
    }
  }

  // Score keep branch directly in-place on bm/bps (no hand-made pruning, full Part B facing set).
  const keepCostNow = origFundsBefore - (bps.funds ?? 0);
  if (mode !== 'cost0' || keepCostNow <= 0) {
    const hasNewItem = slot.kind === 'item' || looseItemsOf(bps).some((it) => !looseBefore.has(it.uid));
    if (hasNewItem) equipLastPrepByExactO(bm, bps, { equipZeroGain: false, stats });
    const newChessUids = new Set(
      bps.allChess()
        .filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid) && bps.find(p.uid)?.area === 'hand')
        .map((p) => p.uid),
    );
    let reusedO = null;
    if (newChessUids.size > 0) {
      const baseO = evalO(bm, bps, bps.board, stats);
      const moved = tryBestSingleBoardMove(bm, bps, newChessUids, stats, baseO, boardStats);
      if (!moved) reusedO = baseO;
    }
    const cost = origFundsBefore - (bps.funds ?? 0);
    if (mode !== 'cost0' || cost <= 0) {
      const spentAfter = bps.round?.spent ?? origSpentBefore;
      const oAfter = reusedO != null ? reusedO : evalInPlace(bm, bps, stats);
      const dSpent = spentAfter - origSpentBefore;
      const triggers = Math.floor(spentAfter / SPEND_TRIGGER_DIVISOR) - Math.floor(origSpentBefore / SPEND_TRIGGER_DIVISOR);
      const rem = dSpent - (triggers * SPEND_TRIGGER_DIVISOR);
      const val = (oAfter - oNow) + (rem > 0 ? rem * rateNow : 0);
      keepRaw = {
        slotIdx,
        slotId: slot.id,
        kind: slot.kind,
        sellBack: false,
        soldUidForRoom,
        freedByEquip,
        cost,
        val,
        ratio: cost > 0 ? val / cost : Infinity,
        oAfter,
      };
    }
  }

  return { sellRaw, keepRaw };
}

function pickBestFromRaw(raw, slotIdx, mode, rateNow, price2Ratio) {
  if (!raw) return null;
  let keepCand = null;
  let sellCand = null;
  if (raw.sellRaw && isEligibleByMode(mode, raw.sellRaw.cost, raw.sellRaw.val, rateNow, price2Ratio)) {
    sellCand = raw.sellRaw.slotIdx === slotIdx ? raw.sellRaw : { ...raw.sellRaw, slotIdx };
  }
  if (raw.keepRaw && isEligibleByMode(mode, raw.keepRaw.cost, raw.keepRaw.val, rateNow, price2Ratio)) {
    keepCand = raw.keepRaw.slotIdx === slotIdx ? raw.keepRaw : { ...raw.keepRaw, slotIdx };
  }
  if (!keepCand) return sellCand;
  if (!sellCand) return keepCand;
  return compareSlotCands(sellCand, keepCand) < 0 ? sellCand : keepCand;
}

function pickBestShopBuy(sm, sps, mode, price2Ratio, stats, boardStats = null, firstPricedRef = null) {
  const slots = sps.shop?.slots || [];
  if (!slots.some((sl) => sl && !sl.sold && sps.priceOf(sl) <= (sps.funds ?? 0))) {
    return { cand: null, g1Cand: null };
  }

  const origFundsBefore = sps.funds ?? 0;
  const origSpentBefore = sps.round?.spent ?? 0;
  const oNow = evalO(sm, sps, sps.board, stats);
  if (firstPricedRef && firstPricedRef.value == null) firstPricedRef.value = oNow;
  const rateNow = measureSpendRate(sm, sps, sps.board, stats, oNow);

  // Hoist hand-room preparation once per shop scan instead of repeating it on every slot.
  let baseM = sm;
  let basePs = sps;
  let soldUidForRoom = null;
  let freedByEquip = false;
  if (freeSlot(sps.hand) < 0) {
    const { sm: rm, sps: rps } = trackedFork(sm, sps, stats);
    equipLastPrepByExactO(rm, rps, { equipZeroGain: false, stats });
    if (freeSlot(rps.hand) >= 0) {
      freedByEquip = true;
    } else {
      const roomCands = findLiquidablePieces(rm, rps, { onlyBench: true, stats });
      if (!roomCands.length || !tryAction(() => rps.sell(roomCands[0].uid))) {
        return { cand: null, g1Cand: null };
      }
      soldUidForRoom = roomCands[0].uid;
      equipLastPrepByExactO(rm, rps, { equipZeroGain: true, stats });
    }
    baseM = rm;
    basePs = rps;
  }

  const slotCache = new Map();
  let best = null;
  let bestG1 = null;
  for (let i = 0; i < slots.length; i++) {
    const sl = slots[i];
    if (!sl || sl.sold) continue;
    const price = basePs.priceOf(sl);
    if (price > (basePs.funds ?? 0)) continue;
    const cacheKey = `${sl.kind}:${sl.id}:${price}`;
    let raw;
    if (slotCache.has(cacheKey)) {
      raw = slotCache.get(cacheKey);
    } else {
      raw = evaluateShopSlot(
        baseM,
        basePs,
        i,
        origFundsBefore,
        origSpentBefore,
        oNow,
        rateNow,
        mode,
        soldUidForRoom,
        freedByEquip,
        stats,
        boardStats,
      );
      slotCache.set(cacheKey, raw);
    }
    const cand = pickBestFromRaw(raw, i, mode, rateNow, price2Ratio);
    if (cand && compareSlotCands(cand, best) < 0) best = cand;
    if (mode === 'g3') {
      const g1 = pickBestFromRaw(raw, i, 'g1', rateNow, price2Ratio);
      if (g1 && compareSlotCands(g1, bestG1) < 0) bestG1 = g1;
    }
  }
  return { cand: best, g1Cand: mode === 'g3' ? bestG1 : best };
}

function applySlotAction(sm, sps, cand, stats, boardStats = null) {
  if (cand.freedByEquip && freeSlot(sps.hand) < 0) {
    equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
  }
  if (cand.soldUidForRoom != null && sps.find(cand.soldUidForRoom)) {
    if (freeSlot(sps.hand) < 0) equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
    if (tryAction(() => sps.sell(cand.soldUidForRoom))) {
      equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats });
    }
  }
  const beforeUids = new Set(sps.allChess().map((p) => p.uid));
  const looseBefore = new Set(looseItemsOf(sps).map((it) => it.uid));
  const mergesBefore = sps.stats?.merges ?? 0;
  if (!tryAction(() => sps.buy(cand.slotIdx))) return false;
  const merged = (sps.stats?.merges ?? 0) > mergesBefore;
  pickOffersByExactO(sm, sps, { stats, boardStats });
  useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats }) });
  if (cand.sellBack) {
    for (const p of sps.allChess()) {
      if (!p || p.kind !== 'chess' || beforeUids.has(p.uid) || !sps.find(p.uid)) continue;
      if ((p.items?.length || 0) > 0) continue;
      tryAction(() => sps.sell(p.uid));
    }
    if (merged) optimizeBoardByExactO(sm, sps, { stats, boardStats });
  } else {
    const hasNewItem = cand.kind === 'item' || looseItemsOf(sps).some((it) => !looseBefore.has(it.uid));
    if (hasNewItem) equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
    // Part A: re-optimize board after any kept buy or merge that changes the fielded set or hand.
    if (cand.kind === 'chess' || merged) {
      optimizeBoardByExactO(sm, sps, { stats, boardStats });
    }
  }
  return true;
}

function spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats = null, boardStats = null) {
  if (keepsLeftoverFunds(gd, sps)) return;
  for (let guard = 0; guard < MAX_LOOP_GUARD && (sps.funds ?? 0) >= 1; guard++) {
    useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats }) });
    if (sps.offers?.length > 0) {
      pickOffersByExactO(sm, sps, { stats, boardStats });
      continue;
    }
    const { cand } = pickBestShopBuy(sm, sps, 'g1', 1, stats, boardStats);
    if (cand && applySlotAction(sm, sps, cand, stats, boardStats)) continue;

    let bought = false;
    const slots = sps.shop?.slots || [];
    for (let i = 0; i < slots.length; i++) {
      const sl = slots[i];
      if (!sl || sl.sold) continue;
      const price = sps.priceOf(sl);
      if (price <= 0 || price > (sps.funds ?? 0)) continue;
      if (freeSlot(sps.hand) < 0 && !freeLastPrepHandSlotByExactO(sm, sps, { excludeUids: protectedUids, stats })) continue;
      if (tryAction(() => sps.buy(i))) {
        pickOffersByExactO(sm, sps, { stats, boardStats });
        equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
        bought = true;
        break;
      }
    }
    if (bought) continue;
    if ((sps.shop?.freeRefreshes || 0) > 0 && tryAction(() => sps.refresh())) continue;
    if ((sps.funds ?? 0) >= refPrice && tryAction(() => sps.refresh())) continue;
    break;
  }
}

function runLiquidationPhase(sm, sps, bossProtectedUids, stats, boardStats, { realMatch = null, realPs = null, bossCache = null, log = null } = {}) {
  const liquidable = findLiquidablePieces(sm, sps, { excludeUids: bossProtectedUids, stats });
  let soldFielded = false;
  for (const entry of liquidable) {
    const loc = sps.find(entry.uid);
    if (!loc) continue;
    const itemCount = loc.piece?.items?.length || 0;
    const inHand = loc.area === 'hand';
    if (countFreeHand(sps) + (inHand ? 1 : 0) < itemCount) continue;
    const oBefore = evalO(sm, sps, sps.board, stats);
    const { sm: tm, sps: tps } = trackedFork(sm, sps, stats);
    const tPiece = tps.find(entry.uid)?.piece;
    if (!tPiece) continue;
    const itemUids = (tPiece.items || []).map((it) => it.uid);
    if (!tryAction(() => tps.sell(entry.uid))) continue;
    if (itemUids.length > 0) {
      equipLastPrepByExactO(tm, tps, { equipZeroGain: true, stats });
      const looseAfter = itemUids.some((iuid) => {
        const iLoc = tps.find(iuid);
        return iLoc && (iLoc.area === 'hand' || iLoc.area === 'temp');
      });
      if (looseAfter) continue;
    }
    if (loc.area === 'board') {
      optimizeBoardByExactO(tm, tps, { stats, boardStats });
      if (realMatch && realPs) {
        const allowed = checkBossKillTime(
          realMatch,
          realPs,
          sps.board,
          tps.board,
          { kind: 'sell_fielded', outId: loc.piece?.id ?? null },
          log,
          bossCache,
        );
        if (!allowed) {
          bossProtectedUids.add(entry.uid);
          continue;
        }
      }
    }
    if (evalInPlace(tm, tps, stats) < oBefore) continue;
    if (tryAction(() => sps.sell(entry.uid))) {
      if (itemUids.length > 0) equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats });
      if (loc.area === 'board') soldFielded = true;
    }
  }
  if (soldFielded) optimizeBoardByExactO(sm, sps, { stats, boardStats });
}

function hasLiveHighTierPair(gd, ps) {
  const counts = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id) || (gd.tierOf(p.id) || 1) < 4) continue;
    counts.set(p.id, (counts.get(p.id) || 0) + 1);
  }
  return [...counts.values()].some((n) => n >= 2);
}

function runSearchGenerator(sm, sps, gd, genId, refPrice, price2Ratio, protectedUids, stats, boardStats, firstPricedRef) {
  let g3Fallback = false;
  for (let step = 0; step < MAX_LAST_PREP_ACTIONS; step++) {
    useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats }) });
    if (sps.offers?.length > 0) {
      pickOffersByExactO(sm, sps, { stats, boardStats });
      continue;
    }

    let mode = 'g1';
    if (genId === 'G2' && (sps.shop?.freeRefreshes || 0) > 0) mode = 'cost0';
    else if (genId === 'G3' && !g3Fallback) mode = 'g3';

    const { cand, g1Cand } = pickBestShopBuy(sm, sps, mode, price2Ratio, stats, boardStats, firstPricedRef);
    if (cand && applySlotAction(sm, sps, cand, stats, boardStats)) continue;

    if ((sps.shop?.freeRefreshes || 0) > 0) {
      if (tryAction(() => sps.refresh())) continue;
    }
    if ((sps.funds ?? 0) >= refPrice) {
      if (mode === 'g3' && g1Cand) {
        g3Fallback = true;
        if (applySlotAction(sm, sps, g1Cand, stats, boardStats)) continue;
      }
      if (tryAction(() => sps.refresh())) continue;
    }
    if (mode === 'g3') {
      g3Fallback = true;
      continue;
    }
    break;
  }
  spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats);
}

function drainStageEInfinite(sm, sps, maxActions) {
  if (!shouldRunNaturalInfinite(sm, sps)) return;
  const gen = naturalInfinitePass(sm, sps, {
    role: 'hyper',
    reserve: 0,
    useForesight: true,
    maxActions,
    hold: null,
  });
  let guard = 0;
  while (guard++ < maxActions && !gen.next().done) {
    // Drain Stage E natural infinite loop synchronously.
  }
}

/**
 * Amendment v2.2 Part E: Mirrors Stage E's actual R15 hidden-round flow at e378fd8a1
 * (liquidate dead pieces -> consumables/safe offers -> naturalInfinitePass(520) ->
 * hiddenCoreBuySteps -> naturalInfinitePass(240) -> prtsBossItemHunt(24) -> spendRemainingToZero).
 */
function runStageEGenerator(sm, sps, gd, refPrice, protectedUids, stats, boardStats, { runTail = true } = {}) {
  const safeOffers = () => safeStageETakeOffers(sm, sps, { stats, boardStats });
  liquidateHiddenRoundDeadPieces(sm, sps);
  useImmediateConsumables(sm, sps, { takeOffers: safeOffers });
  safeOffers();
  drainStageEInfinite(sm, sps, STAGE_E_INF_MAIN_MAX);

  // Stage E hiddenCoreBuySteps (matches botPrts.js at e378fd8a1).
  useImmediateConsumables(sm, sps, { takeOffers: safeOffers });
  let coreRefreshes = 0;
  for (let pass = 0; pass < STAGE_E_CORE_PASSES; pass++) {
    for (let guard = 0; guard < STAGE_E_CORE_LOOP_CAP; guard++) {
      if (freeSlot(sps.hand) < 0) break;
      const mergeIdx = sps.shop.slots.findIndex((sl) => (
        sl && !sl.sold && sl.kind === 'chess' && sps.completesChessMerge(sl.id) && sps.priceOf(sl) <= sps.funds
      ));
      if (mergeIdx < 0 || !tryAction(() => sps.buy(mergeIdx))) break;
      safeOffers();
    }
    for (let guard = 0; guard < STAGE_E_CORE_LOOP_CAP; guard++) {
      if (!buyOneBossGearOrProjection(sm, sps, fieldModel(sm, sps, true), { takeOffers: safeOffers })) break;
    }
    const nextMax = Math.max(1, STAGE_E_CORE_REFRESH_CAP - coreRefreshes);
    const hasHit = !!foresightBestHiddenCoreTarget(sm, sps, { maxDepth: nextMax, reserve: 0 });
    if (coreRefreshes >= STAGE_E_CORE_REFRESH_CAP || freeSlot(sps.hand) < 0 || (!hasLiveHighTierPair(gd, sps) && !hasHit)) break;
    const refCost = (sps.shop?.freeRefreshes || 0) > 0 ? 0 : (gd.refreshPrice || 1);
    if ((sps.funds ?? 0) < refCost + STAGE_E_CORE_FUNDS_FLOOR || !tryAction(() => sps.refresh())) break;
    coreRefreshes++;
  }

  // Stage E spendDown second infinite pass before boss item hunt.
  if ((sps.funds ?? 0) >= 2) {
    drainStageEInfinite(sm, sps, STAGE_E_INF_SPEND_MAX);
  }
  prtsBossItemHunt(sm, sps, {
    sellBench: false,
    maxRefreshes: STAGE_E_HIDDEN_REFRESHES,
    checkRefresh: null,
    takeOffers: safeOffers,
  });
  if (runTail) {
    spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats);
  }
}

function finalizeGeneratorTail(sm, sps, gd, refPrice, protectedUids, stats, boardStats) {
  for (let pass = 0; pass < MAX_TAIL_PASSES; pass++) {
    equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats });
    reclaimBenchedItemsByExactO(sm, sps, { stats });
    optimizeBoardByExactO(sm, sps, { stats, boardStats });
    if (keepsLeftoverFunds(gd, sps) || (sps.funds ?? 0) < 1) break;
    spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats);
  }
}

function runOneGenerator(
  m,
  ps,
  gd,
  genId,
  liquidateFirst,
  refPrice,
  price2Ratio,
  bossProtectedUids,
  baseState,
  liqBase = null,
  includeLiqStats = false,
  boardStats = null,
) {
  const t0 = Date.now();
  const stats = {
    forks: includeLiqStats && liqBase ? liqBase.stats.forks : 0,
    evalCalls: includeLiqStats && liqBase ? liqBase.stats.evalCalls : 0,
  };
  const { sm, sps } = liqBase
    ? trackedFork(liqBase.sm, liqBase.sps, stats)
    : trackedFork(baseState.sm, baseState.sps, stats);
  const recorder = attachTapeRecorder(sps, { protectedUids: bossProtectedUids });
  const firstPricedRef = { value: null };

  if (genId === 'G0') {
    firstPricedRef.value = evalO(sm, sps, sps.board, stats);
    runStageEGenerator(sm, sps, gd, refPrice, bossProtectedUids, stats, boardStats);
  } else {
    runSearchGenerator(sm, sps, gd, genId, refPrice, price2Ratio, bossProtectedUids, stats, boardStats, firstPricedRef);
  }

  finalizeGeneratorTail(sm, sps, gd, refPrice, bossProtectedUids, stats, boardStats);
  recorder.setRecording(false);

  const finalEval = evalPrtsPrepEndExact(sm, sps, sps.board);
  stats.evalCalls++;
  const finalO = finalEval?.activeLayers ?? 0;
  const finalFunds = sps.funds ?? 0;
  const prefix = liqBase && liqBase.tape.length > 0
    ? [...baseState.tape, ...liqBase.tape]
    : baseState.tape;
  const tape = prefix.length > 0 ? [...prefix, ...recorder.tape] : recorder.tape;
  const ms = (Date.now() - t0) + (includeLiqStats && liqBase ? liqBase.ms : 0);

  return {
    id: `${genId}${liquidateFirst ? '+liq' : ''}`,
    genId,
    liquidateFirst,
    finalO,
    finalFunds,
    firstPricedO: firstPricedRef.value,
    actionsCount: tape.length,
    tape,
    stat: {
      id: `${genId}${liquidateFirst ? '+liq' : ''}`,
      genId,
      liquidateFirst,
      ms,
      forks: stats.forks,
      evalCalls: stats.evalCalls,
      finalO,
      finalFunds,
      actionsCount: tape.length,
    },
  };
}

function chooseBestPlan(m, ps, gd, bossProtectedUids, log, bossCache) {
  const refPrice = gd.refreshPrice || 1;
  const price2Ratio = computePrice2Ratio(gd);
  const boardStats = log.boardOptStats;

  // Part E telemetry: raw Stage E run from unmodified start state (before base board optimization).
  if (log.g0RawO == null) {
    const rawStats = { forks: 0, evalCalls: 0 };
    const { sm: rawSm, sps: rawSps } = trackedFork(m, ps, rawStats);
    runStageEGenerator(rawSm, rawSps, gd, refPrice, bossProtectedUids, rawStats, null, { runTail: false });
    log.g0RawO = evalPrtsPrepEndExact(rawSm, rawSps, rawSps.board)?.activeLayers ?? 0;
  }

  // Part A: optimize board FIRST on shared base shadow copy before any generator runs.
  const baseStats = { forks: 0, evalCalls: 0 };
  const { sm: baseSm, sps: baseSps } = trackedFork(m, ps, baseStats);
  const baseRecorder = attachTapeRecorder(baseSps, { protectedUids: bossProtectedUids });
  const baseOptO = optimizeBoardByExactO(baseSm, baseSps, {
    enforceBossKill: true,
    realMatch: m,
    realPs: ps,
    bossCache,
    stats: baseStats,
    boardStats,
  });
  baseRecorder.setRecording(false);
  if (log.baseOptO == null) log.baseOptO = baseOptO;
  const baseState = { sm: baseSm, sps: baseSps, tape: baseRecorder.tape, stats: baseStats };

  // Run liquidation once on a shared shadow base forked from the optimized base state.
  const liqT0 = Date.now();
  const liqStats = { forks: 0, evalCalls: 0 };
  const { sm: liqSm, sps: liqSps } = trackedFork(baseSm, baseSps, liqStats);
  const liqRecorder = attachTapeRecorder(liqSps, { protectedUids: bossProtectedUids });
  runLiquidationPhase(liqSm, liqSps, bossProtectedUids, liqStats, boardStats, {
    realMatch: m,
    realPs: ps,
    bossCache,
    log,
  });
  liqRecorder.setRecording(false);
  const liqMs = Date.now() - liqT0;
  const hasLiquidation = liqRecorder.tape.length > 0;
  const liqBase = hasLiquidation
    ? { sm: liqSm, sps: liqSps, tape: liqRecorder.tape, stats: liqStats, ms: liqMs }
    : null;
  const variants = hasLiquidation ? [false, true] : [false];
  const genIds = ['G0', 'G1', 'G2', 'G3'];

  const plans = [];
  let g0O = -Infinity;
  let reportedLiqStats = false;

  for (const genId of genIds) {
    for (const liq of variants) {
      const includeLiq = liq && !reportedLiqStats;
      if (includeLiq) reportedLiqStats = true;
      const plan = runOneGenerator(
        m,
        ps,
        gd,
        genId,
        liq,
        refPrice,
        price2Ratio,
        bossProtectedUids,
        baseState,
        liq ? liqBase : null,
        includeLiq,
        boardStats,
      );
      plans.push(plan);
      log.generatorStats.push(plan.stat);
      if (genId === 'G0' && plan.finalO > g0O) g0O = plan.finalO;
    }
  }

  let best = plans[0];
  for (const p of plans.slice(1)) {
    if (
      p.finalO > best.finalO
      || (p.finalO === best.finalO && p.finalFunds > best.finalFunds)
      || (p.finalO === best.finalO && p.finalFunds === best.finalFunds && p.actionsCount < best.actionsCount)
    ) {
      best = p;
    }
  }

  log.chosenPlan = best.id;
  log.chosenO = best.finalO;
  log.g0O = g0O;
  if (log.firstPricedO == null) log.firstPricedO = best.firstPricedO ?? baseOptO;
  return best;
}

/**
 * Execute winning generator's tape on the real seat, replanning only on a state-signature mismatch
 * or UV36 refusal (Amendment v2.2 A–F).
 */
export function* runPrtsLastPrepSearchSteps(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  const bossProtectedUids = new Set();
  const bossCache = new Map();

  try {
    for (let replan = 0; replan <= MAX_REPLANS; replan++) {
      const plan = chooseBestPlan(m, ps, gd, bossProtectedUids, log, bossCache);
      let mismatched = false;

      for (let i = 0; i < plan.tape.length; i++) {
        const step = plan.tape[i];
        const { op, args } = step;

        if (op === 'sell') {
          const uid = args[0];
          const loc = ps.find(uid);
          if (!loc) {
            log.planMismatches.push({ replan, step: i, reason: 'missing_sell_uid', op, uid });
            mismatched = true;
            break;
          }
          if (loc.area === 'board') {
            const { sm: tm, sps: tps } = forkShadow(m, ps);
            if (!tryAction(() => tps.sell(uid))) {
              bossProtectedUids.add(uid);
              log.planMismatches.push({ replan, step: i, reason: 'shadow_sell_failed', op, uid });
              mismatched = true;
              break;
            }
            equipLastPrepByExactO(tm, tps, { equipZeroGain: true });
            optimizeBoardByExactO(tm, tps, { boardStats: log.boardOptStats });
            const allowed = checkBossKillTime(
              m,
              ps,
              ps.board,
              tps.board,
              { kind: 'sell_fielded', outId: loc.piece?.id ?? null },
              log,
              bossCache,
            );
            if (!allowed) {
              bossProtectedUids.add(uid);
              log.planMismatches.push({ replan, step: i, reason: 'uv36_refused', op, uid });
              mismatched = true;
              break;
            }
          }

          const items = (loc.piece?.items || []).map((it) => it.id);
          const itemUidSet = new Set((loc.piece?.items || []).map((it) => it.uid));
          const oBefore = evalO(m, ps);
          const res = ps.sell(...args);
          if (res?.error || res?.ok === false) {
            log.planMismatches.push({ replan, step: i, reason: res?.error || 'sell_failed', op, uid });
            mismatched = true;
            break;
          }

          // Atomic sell + re-equip (Amendment v2.1 C / v2.2 D): consume immediately following equips of dropped items.
          let lastSig = step.sigAfter;
          while (items.length > 0 && i + 1 < plan.tape.length && plan.tape[i + 1].op === 'equip') {
            const eqStep = plan.tape[i + 1];
            const eqRes = ps.equip(...eqStep.args);
            if (eqRes?.error || eqRes?.ok === false) break;
            itemUidSet.delete(eqStep.args[0]);
            lastSig = eqStep.sigAfter;
            i++;
          }
          if (itemUidSet.size > 0) {
            equipLastPrepByExactO(m, ps, { equipZeroGain: true });
          }

          log.moves.push({
            op: items.length > 0 ? 'sell_and_reequip' : 'sell',
            id: loc.piece?.id ?? null,
            ...(items.length > 0 ? { items } : {}),
            oBefore,
            oAfter: evalO(m, ps),
          });
          if (itemUidSet.size === 0 && cheapStateSig(ps) !== lastSig) {
            log.planMismatches.push({ replan, step: i, reason: 'sig_mismatch', op, expected: lastSig, actual: cheapStateSig(ps) });
            mismatched = true;
            break;
          }
          yield;
          continue;
        }

        if (op === 'move' && args[1]?.area === 'hand') {
          const uid = args[0];
          const loc = ps.find(uid);
          const nextStep = i + 1 < plan.tape.length && plan.tape[i + 1].op === 'move' && plan.tape[i + 1].args[1]?.area === 'board'
            ? plan.tape[i + 1]
            : null;
          if (loc?.area === 'board') {
            const { sps: tps } = forkShadow(m, ps);
            let okSim = tryAction(() => tps.move(...args));
            if (okSim && nextStep) okSim = tryAction(() => tps.move(...nextStep.args));
            if (okSim) {
              const allowed = checkBossKillTime(
                m,
                ps,
                ps.board,
                tps.board,
                { kind: nextStep ? 'board_swap' : 'bench_fielded', outId: loc.piece?.id ?? null },
                log,
                bossCache,
              );
              if (!allowed) {
                bossProtectedUids.add(uid);
                log.planMismatches.push({ replan, step: i, reason: 'uv36_refused', op, uid });
                mismatched = true;
                break;
              }
            }
          }
          if (nextStep) {
            const oBefore = evalO(m, ps);
            const r1 = ps.move(...args);
            if (r1?.error || r1?.ok === false) {
              log.planMismatches.push({ replan, step: i, reason: r1?.error || 'move_failed', op });
              mismatched = true;
              break;
            }
            const r2 = ps.move(...nextStep.args);
            if (r2?.error || r2?.ok === false) {
              log.planMismatches.push({ replan, step: i + 1, reason: r2?.error || 'move_failed', op: 'move' });
              mismatched = true;
              break;
            }
            log.moves.push({ op: 'board_swap', oBefore, oAfter: evalO(m, ps) });
            if (cheapStateSig(ps) !== nextStep.sigAfter) {
              log.planMismatches.push({ replan, step: i + 1, reason: 'sig_mismatch', op: 'move', expected: nextStep.sigAfter, actual: cheapStateSig(ps) });
              mismatched = true;
              break;
            }
            i++;
            yield;
            continue;
          }
        }

        const oBefore = evalO(m, ps);
        const fn = ps[op];
        if (typeof fn !== 'function') continue;
        const res = fn.apply(ps, args);
        if (res?.error || res?.ok === false) {
          log.planMismatches.push({ replan, step: i, reason: res?.error || `${op}_failed`, op });
          mismatched = true;
          break;
        }
        log.moves.push({ op, oBefore, oAfter: evalO(m, ps) });
        if (cheapStateSig(ps) !== step.sigAfter) {
          log.planMismatches.push({ replan, step: i, reason: 'sig_mismatch', op, expected: step.sigAfter, actual: cheapStateSig(ps) });
          mismatched = true;
          break;
        }
        yield;
      }

      if (!mismatched) break;
    }
  } finally {
    log.elapsedMs += Date.now() - t0;
  }

  equipLastPrepByExactO(m, ps, { log, equipZeroGain: true });
}

/**
 * Final Last-Prep Board, Item Reclaim & Direct Spend-to-Zero Polish (Amendment v2.2 C, D, F).
 * Never triggers a second `chooseBestPlan` pass when residual funds appear after equipping.
 */
export function finishPrtsLastPrepBoardAndItems(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  const bossCache = new Map();
  const refPrice = gd.refreshPrice || 1;
  const boardStats = log.boardOptStats;

  try {
    for (let pass = 0; pass < MAX_TAIL_PASSES; pass++) {
      equipLastPrepByExactO(m, ps, { log, equipZeroGain: true });
      reclaimBenchedItemsByExactO(m, ps, { log });
      optimizeBoardByExactO(m, ps, { enforceBossKill: true, realMatch: m, realPs: ps, log, bossCache, boardStats });
      if (keepsLeftoverFunds(gd, ps) || (ps.funds ?? 0) < 1) break;
      spendRemainingToZero(m, ps, gd, refPrice, null, null, boardStats);
    }
  } finally {
    log.elapsedMs += Date.now() - t0;
  }
}

export { computePrice2Ratio };
