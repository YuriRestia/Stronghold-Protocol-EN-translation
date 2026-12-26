// server/match/botPrtsLastPrep.js — Spec v2.3 Last-Prep Maximizer for PRTS Hyper seats.
// Single objective: O(state) = evalPrtsPrepEndExact(m, ps, board).activeLayers.
// Optimizes the board first (unpruned Part A relocating swap by exact prepEndEquivKey class,
// competing against the Stage E placement layout), protects valuable hand pieces from liquidation,
// competes G0 (Stage E) and G2 (cost<=0 while free refreshes, then positive-value) x {liquidateFirst: false, true}
// on shadow copies, merges as one atomic move, reclaims items from benched carriers, enforces UV36,
// executes the winning plan's tape directly in one pass, and replans only on a real mismatch.
// Pure ESM, strictly P1-pure (zero hardcoded operator, item, bond, or band IDs; zero round-number literals).

import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { freeSlot, legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { createRehearsalSteps, fieldModel, LayoutPlan, PLAN_DIRS, runSteps } from './bot.js';
import { frontOf } from '../sim/dir.js';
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
  applyStageEPlacementOnShadow,
  evalPrtsPrepEndExact,
  evalPrtsPrepEndInPlace,
  prepEndEquivKey,
  prepEndFlagsOf,
} from './botPrtsPlacement.js';
import { forkShadow } from './botPrtsPlanner.js';
import { isLastPrep } from './botPrtsValue.js';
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

function recordEvalBuildFailure(target, reason) {
  const diag = target?.evalDiag || target;
  if (!diag) return;
  if (typeof diag.evalBuildFailures === 'number') {
    diag.evalBuildFailures++;
    if (Array.isArray(diag.evalBuildFailureSamples) && diag.evalBuildFailureSamples.length < 20) {
      diag.evalBuildFailureSamples.push(reason || 'null');
    }
  }
}

/**
 * Exact shadow `O` for `board`, or `null` when `prtsPrepEndState` cannot build the requested board.
 * Amendment v2.5 Part A/C: NEVER converts `cannotBuild` into `0`.
 */
function evalO(m, ps, board = ps?.board, stats = null) {
  if (stats) stats.evalCalls++;
  const res = evalPrtsPrepEndExact(m, ps, board);
  if (!res || res.cannotBuild) {
    recordEvalBuildFailure(stats || ps?._prtsLastPrepLog, res?.reason || 'null');
    return null;
  }
  return res.activeLayers;
}

function evalInPlace(sm, sps, stats = null) {
  if (stats) stats.evalCalls++;
  const res = evalPrtsPrepEndInPlace(sm, sps);
  if (!res) {
    recordEvalBuildFailure(stats || sps?._prtsLastPrepLog, 'in_place_null');
    return null;
  }
  return res.activeLayers;
}

/**
 * Measured marginal active stacks per fund spent on the final board (Spec v2 §1).
 * Reads O with `ps.round.spent` raised by 3 minus O, divided by 3; 0 when no spend converter with room is fielded.
 */
export function measureSpendRate(sm, sps, board = sps?.board, stats = null, o0 = null) {
  if (!sps?.round) return 0;
  const baseO = o0 != null ? o0 : evalO(sm, sps, board, stats);
  if (baseO == null) return 0;
  const prevSpent = sps.round.spent ?? 0;
  sps.round.spent = prevSpent + SPEND_TRIGGER_DIVISOR;
  let o3;
  try {
    o3 = evalO(sm, sps, board, stats);
  } finally {
    sps.round.spent = prevSpent;
  }
  if (o3 == null) return 0;
  return Math.max(0, (o3 - baseO) / SPEND_TRIGGER_DIVISOR);
}

const MERGE_TRIGGER_OPS = new Set(['buy', 'equip', 'pickReward']);

function emptyTimings() {
  return {
    g0RawMs: 0,
    baseOptMs: 0,
    stageELayoutMs: 0,
    liqMs: 0,
    replayMs: 0,
    finishMs: 0,
    boardOptMs: 0,
  };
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
        timingsMs: emptyTimings(),
        passes: 0,
        evalBuildFailures: 0,
        evalBuildFailureSamples: [],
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
  } else {
    if (!ps._prtsLastPrepLog.boardOptStats) {
      ps._prtsLastPrepLog.boardOptStats = { calls: 0, totalCandidates: 0, maxCandidatesPerCall: 0, totalMs: 0 };
    }
    if (!ps._prtsLastPrepLog.timingsMs) {
      ps._prtsLastPrepLog.timingsMs = emptyTimings();
    }
    if (ps._prtsLastPrepLog.passes == null) {
      ps._prtsLastPrepLog.passes = 0;
    }
    if (ps._prtsLastPrepLog.evalBuildFailures == null) {
      ps._prtsLastPrepLog.evalBuildFailures = 0;
    }
    if (!Array.isArray(ps._prtsLastPrepLog.evalBuildFailureSamples)) {
      ps._prtsLastPrepLog.evalBuildFailureSamples = [];
    }
  }
  return ps._prtsLastPrepLog;
}

// Amendment v2.5 Part D: full state signature covering funds, hand (with items), board (uid, id, tile, facing, items), shop, and offers.
function cheapStateSig(ps) {
  const hand = (ps?.hand || [])
    .map((x) => (x ? `${x.id}[${(x.items || []).map((it) => it.id).join('+')}]` : ''))
    .join(',');
  const board = [...(ps?.board?.entries() || [])]
    .filter(([, p]) => p?.kind === 'chess')
    .sort((a, b) => a[1].uid - b[1].uid)
    .map(([k, p]) => `${p.uid}:${p.id}@${k}:${p.dir || 'RIGHT'}[${(p.items || []).map((it) => it.id).join('+')}]`)
    .join(',');
  const shop = (ps?.shop?.slots || []).map((s) => (s && !s.sold ? s.id : '')).join(',');
  const offers = (ps?.offers || [])
    .map((o) => (o?.slots || []).map((s) => s?.id || '').join('/'))
    .join(';');
  return `${ps?.funds ?? 0}|${hand}|${board}|${shop}|${offers}`;
}

/**
 * Wraps mutating PlayerState methods on a disposable shadow copy to record a replayable tape.
 * Supports atomic multi-op groups (relocating swaps, Stage E layouts, item reclaim) and
 * Amendment v2.3 Part D: merges triggered by buy/equip/pickReward run `onMergeRepair` immediately
 * and record the whole sequence as one atomic move.
 */
function attachTapeRecorder(sps, { protectedUids = null, onMergeRepair = null } = {}) {
  const tape = [];
  let recording = true;
  let groupDepth = 0;
  let activeGroup = null;
  let repairingMerge = false;

  const pushRecordedOp = (op, args, sigAfter) => {
    const entry = { op, args: args.slice(), sigAfter };
    if (groupDepth > 0 && activeGroup) {
      activeGroup.ops.push(entry);
    } else {
      tape.push(entry);
    }
  };

  const recorder = {
    tape,
    setRecording(on) {
      recording = !!on;
    },
    atomic(kind, fn) {
      if (!recording || groupDepth > 0) {
        return fn();
      }
      const prevGroup = activeGroup;
      activeGroup = { kind, ops: [] };
      groupDepth++;
      let result;
      try {
        result = fn();
      } finally {
        groupDepth--;
        const finished = activeGroup;
        activeGroup = prevGroup;
        if (finished && finished.ops.length > 0) {
          tape.push({
            atomic: true,
            kind: finished.kind,
            ops: finished.ops,
            sigAfter: cheapStateSig(sps),
          });
        }
      }
      return result;
    },
  };

  for (const op of TAPE_OPS) {
    const orig = sps[op];
    if (typeof orig !== 'function') continue;
    sps[op] = (...args) => {
      if (op === 'sell' && protectedUids && protectedUids.has(args[0])) {
        return { error: 'UV34_PROTECTED' };
      }
      const mergesBefore = sps.stats?.merges ?? 0;
      const shouldWatchMerge = recording && !repairingMerge && onMergeRepair && MERGE_TRIGGER_OPS.has(op);
      const startLen = tape.length;
      const res = orig.apply(sps, args);
      const ok = res?.ok !== false && !res?.error;
      if (!recording || !ok) return res;

      const merged = shouldWatchMerge && (sps.stats?.merges ?? 0) > mergesBefore;
      if (merged && groupDepth === 0) {
        const mergedGroup = { kind: `${op}_merge_board`, ops: [{ op, args: args.slice(), sigAfter: cheapStateSig(sps) }] };
        activeGroup = mergedGroup;
        groupDepth++;
        repairingMerge = true;
        try {
          onMergeRepair(sps, recorder);
        } finally {
          repairingMerge = false;
          groupDepth--;
          activeGroup = null;
          if (tape.length > startLen) tape.length = startLen;
          tape.push({
            atomic: true,
            kind: mergedGroup.kind,
            ops: mergedGroup.ops,
            sigAfter: cheapStateSig(sps),
          });
        }
        return res;
      }

      pushRecordedOp(op, args, cheapStateSig(sps));

      if (merged && groupDepth > 0) {
        repairingMerge = true;
        try {
          onMergeRepair(sps, recorder);
        } finally {
          repairingMerge = false;
        }
      }
      return res;
    };
  }
  return recorder;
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
  const oBefore = evalO(m, ps, curBoard, log);
  const oAfter = evalO(m, ps, nextBoard, log);
  if (oBefore == null || oAfter == null) {
    if (log) log.bossChecks.push({ ...meta, oBefore, oAfter, evalFailed: true, allowed: false });
    return false;
  }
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
function pickOffersByExactO(sm, sps, { log = null, stats = null, boardStats = null, recorder = null } = {}) {
  let guard = 0;
  while (sps.offers?.length > 0 && guard++ < MAX_LOOP_GUARD) {
    const offer = sps.offers[0];
    const slots = offer?.slots || [];
    if (!slots.length) break;
    if (freeSlot(sps.hand) < 0 && !freeLastPrepHandSlotByExactO(sm, sps, { log, stats, recorder })) break;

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
      if (o == null) continue;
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
    const mergesBefore = sps.stats?.merges ?? 0;
    if (!tryAction(() => sps.pickReward(bestIdx))) break;
    const merged = (sps.stats?.merges ?? 0) > mergesBefore;
    if (merged && !recorder) {
      equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
      optimizeBoardStep(sm, sps, { log, stats, boardStats, allowStageECandidate: false });
      equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats });
    } else if (pickedSlot?.kind === 'chess' && !recorder) {
      optimizeBoardStep(sm, sps, { log, stats, boardStats, allowStageECandidate: false });
    }
    if (log) {
      log.moves.push({ op: 'pickReward', idx: bestIdx, itemId: pickedId, oBefore, oAfter: evalO(sm, sps, sps.board, stats) });
    }
  }
}

/**
 * Safe offer drain for Stage E (`G0`) on shadow copies (Amendment v2.3 Part E):
 * frees a hand slot on tape when needed and NEVER calls `prtsTakeOffers` / `offers.shift()`.
 */
function safeStageETakeOffers(sm, sps, { log = null, stats = null, boardStats = null, recorder = null } = {}) {
  prtsTakeOffers(sm, sps, {
    dropOnFail: false,
    freeHandRoom: () => freeLastPrepHandSlotByExactO(sm, sps, { log, stats, boardStats, recorder }),
  });
}

/**
 * Equip loose items in hand/temp onto the legal board carrier maximizing exact `O`
 * (tie-breaking on measured spend rate, pair bonus, tier, uid).
 * Amendment v2.1 Part C: when `equipZeroGain` is false (during cycling), hold items whose exact
 * gain is 0 (e.g. unpaired bridge morphs) in hand until the final equip pass.
 */
export function equipLastPrepByExactO(
  m,
  ps,
  { log = null, equipZeroGain = true, stats = null, boardStats = null, recorder = null } = {},
) {
  const gd = gdOf(m, ps);
  if (!ps) return 0;
  useImmediateConsumables(m, ps, { takeOffers: () => pickOffersByExactO(m, ps, { log, stats, boardStats, recorder }) });

  let equipped = 0;
  const equipCap = gd.equipPerChess || 2;
  for (let guard = 0; guard < MAX_LOOP_GUARD; guard++) {
    const loose = looseItemsOf(ps);
    if (!loose.length) break;

    const oBase = evalO(m, ps, ps.board, stats);
    if (oBase == null) break;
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
        const mergesBefore = tps.stats?.merges ?? 0;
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

        // Amendment v2.3 Part D: if equipping triggered a merge, repair board + dropped items before scoring O.
        if ((tps.stats?.merges ?? 0) > mergesBefore) {
          equipLastPrepByExactO(tm, tps, { equipZeroGain: false, stats, boardStats });
          optimizeBoardStep(tm, tps, { stats, boardStats, allowStageECandidate: false });
          equipLastPrepByExactO(tm, tps, { equipZeroGain: false, stats, boardStats });
        }

        const fundsBeforeEquip = ps.funds ?? 0;
        const oAfter = evalO(tm, tps, tps.board, stats);
        if (oAfter == null) continue;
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
    const mergesBeforeLive = ps.stats?.merges ?? 0;
    if (!tryAction(() => ps.equip(bestMove.itemUid, bestMove.carrierUid))) break;
    const mergedLive = (ps.stats?.merges ?? 0) > mergesBeforeLive;
    equipped++;
    if (mergedLive && !recorder) {
      equipLastPrepByExactO(m, ps, { equipZeroGain: false, stats, boardStats });
      optimizeBoardStep(m, ps, { stats, boardStats, allowStageECandidate: false });
      equipLastPrepByExactO(m, ps, { equipZeroGain: false, stats, boardStats });
    }
    if (log) {
      log.moves.push({
        op: mergedLive ? 'equip_merge_board' : 'equip',
        itemId: bestMove.itemId,
        targetId: bestMove.carrierId,
        oBefore,
        oAfter: evalO(m, ps, ps.board, stats),
      });
    }
    if (bestMove.pairedMorphUid != null && ps.find(bestMove.pairedMorphUid)) {
      const mBefore = log ? evalO(m, ps, ps.board, stats) : 0;
      const mMergesBefore = ps.stats?.merges ?? 0;
      if (tryAction(() => ps.equip(bestMove.pairedMorphUid, bestMove.carrierUid))) {
        const mMerged = (ps.stats?.merges ?? 0) > mMergesBefore;
        equipped++;
        if (mMerged && !recorder) {
          equipLastPrepByExactO(m, ps, { equipZeroGain: false, stats, boardStats });
          optimizeBoardStep(m, ps, { stats, boardStats, allowStageECandidate: false });
          equipLastPrepByExactO(m, ps, { equipZeroGain: false, stats, boardStats });
        }
        if (log) {
          log.moves.push({
            op: mMerged ? 'equip_merge_board' : 'equip',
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

function buildBoardBaseContext(boardEntries, flagsByUid, excludeUid, hasGlobalSameRowRef) {
  const watchMap = new Map();
  let needSameRow = hasGlobalSameRowRef;
  let needOrder = false;
  const prepFinCoords = [];
  for (const [k, p] of boardEntries) {
    if (p.uid === excludeUid) continue;
    const f = flagsByUid.get(p.uid);
    if (!f) continue;
    if (f.hasSameRow) needSameRow = true;
    if (f.hasOrderSensitive) needOrder = true;
    if (f.hasPrepFin) {
      const [pr, pc] = parseKey(k);
      prepFinCoords.push([pr, pc]);
    }
    if (f.hasFront || f.hasBehind) {
      const [pr, pc] = parseKey(k);
      const dir = p.dir || 'RIGHT';
      if (f.hasFront) {
        const fk = tileKey(...frontOf(pr, pc, dir, 1));
        watchMap.set(fk, `${watchMap.get(fk) || ''}f${p.uid},`);
      }
      if (f.hasBehind) {
        const bk = tileKey(...frontOf(pr, pc, dir, -1));
        watchMap.set(bk, `${watchMap.get(bk) || ''}b${p.uid},`);
      }
    }
  }
  if (needOrder) {
    prepFinCoords.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  }
  return { watchMap, needSameRow, needOrder, prepFinCoords };
}

function orderRankOf(coords, r, c) {
  let rank = 0;
  for (let i = 0; i < coords.length; i++) {
    const [pr, pc] = coords[i];
    if (pr < r || (pr === r && pc < c)) rank++;
    else break;
  }
  return rank;
}

/**
 * Exact incremental equivalence class key for placing one piece at `(r, c, dir)` on top of
 * `board \ {excludeKey}`. Mathematically bijective with `prepEndEquivKey` for fixed remaining pieces.
 */
function placementEquivClass(board, excludeKey, baseCtx, pieceFlags, r, c, dir, altKey) {
  const watch = baseCtx.watchMap.get(altKey) || '';
  let fUid = '';
  if (pieceFlags.hasFront) {
    const fk = tileKey(...frontOf(r, c, dir, 1));
    fUid = fk === excludeKey ? '-' : (board.get(fk)?.uid ?? '-');
  }
  let bUid = '';
  if (pieceFlags.hasBehind) {
    const bk = tileKey(...frontOf(r, c, dir, -1));
    bUid = bk === excludeKey ? '-' : (board.get(bk)?.uid ?? '-');
  }
  const rowPart = (baseCtx.needSameRow || pieceFlags.hasSameRow) ? r : '';
  const ordPart = ((baseCtx.needOrder || pieceFlags.hasOrderSensitive) && pieceFlags.hasPrepFin)
    ? orderRankOf(baseCtx.prepFinCoords, r, c)
    : '';
  return `${watch}|${fUid}:${bUid}|${rowPart}|${ordPart}`;
}

function dirsForFlags(pieceFlags, fallbackDir = 'RIGHT') {
  return (pieceFlags.hasFront || pieceFlags.hasBehind) ? PLAN_DIRS : [fallbackDir];
}

function findBestSingleBoardMove(
  m,
  ps,
  { rejectedMoves = null, onlyIncomingUids = null, stats = null, boardStats = null, curO = null } = {},
) {
  const t0 = Date.now();
  const gd = gdOf(m, ps);
  const baseO = curO != null ? curO : evalO(m, ps, ps.board, stats);
  if (baseO == null) return null;
  const deployMap = ps.deployMap();
  const hasFreeHand = freeSlot(ps.hand) >= 0;
  let best = null;
  let candidates = 0;

  const evalCandidate = (trial, mv) => {
    candidates++;
    const oAfter = evalO(m, ps, trial, stats);
    if (oAfter == null) return;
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

  // Memoize legal tile lists and sets by placement class (at most 3 classes: melee, ranged, all).
  const tilesByClass = new Map();
  const setByClass = new Map();
  const legalInfoOf = (piece) => {
    const rec = gd.chess(piece.id);
    if (!rec) return { tiles: [], set: new Set() };
    const cls = placeClass(ps, rec);
    let tiles = tilesByClass.get(cls);
    if (!tiles) {
      tiles = legalTiles(deployMap, cls);
      tilesByClass.set(cls, tiles);
      setByClass.set(cls, new Set(tiles.map(([r, c]) => tileKey(r, c))));
    }
    return { tiles, set: setByClass.get(cls) };
  };

  const hasGlobalSameRowRef = Array.isArray(ps?.refs) && ps.refs.some((ref) => (
    ref?.key === 'global_special_choice_prep_finish_same_row_at_least'
    || String(ref?.key || '').includes('same_row')
  ));
  const boardEntries = [...ps.board.entries()]
    .filter(([, p]) => p?.kind === 'chess')
    .map(([key, piece]) => {
      const [r, c] = parseKey(key);
      return { key, r, c, piece, legal: legalInfoOf(piece) };
    });
  const flagsByUid = new Map();
  const rawBoardEntries = boardEntries.map((e) => [e.key, e.piece]);
  for (const e of boardEntries) flagsByUid.set(e.piece.uid, prepEndFlagsOf(gd, e.piece.id));
  for (const h of handChess) flagsByUid.set(h.uid, prepEndFlagsOf(gd, h.id));

  const addBaseCtx = ps.deployCount < ps.deployCap
    ? buildBoardBaseContext(rawBoardEntries, flagsByUid, -1, hasGlobalSameRowRef)
    : null;
  const ctxWithoutCache = new Map();
  const getBaseCtxWithout = (uid) => {
    let ctx = ctxWithoutCache.get(uid);
    if (!ctx) {
      ctx = buildBoardBaseContext(rawBoardEntries, flagsByUid, uid, hasGlobalSameRowRef);
      ctxWithoutCache.set(uid, ctx);
    }
    return ctx;
  };

  // Move types 1 & 2 (Amendment v2.3 Part A):
  // - add: hand piece -> any free legal tile x facing (1 rep per exact prepEndEquivKey class)
  // - swap: bench fielded X and place hand piece H on ANY free legal tile x facing (including relocating swaps!)
  for (const incoming of handChess) {
    const inLegal = legalInfoOf(incoming);
    if (!inLegal.tiles.length) continue;
    const hFlags = flagsByUid.get(incoming.uid);
    const hDirs = dirsForFlags(hFlags, 'RIGHT');

    if (addBaseCtx) {
      const seenAddClass = new Set();
      for (const [lr, lc] of inLegal.tiles) {
        const key = tileKey(lr, lc);
        if (ps.board.has(key)) continue;
        for (const dir of hDirs) {
          const rejKey = `add:${incoming.uid}:${key}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const clsKey = placementEquivClass(ps.board, null, addBaseCtx, hFlags, lr, lc, dir, key);
          if (seenAddClass.has(clsKey)) continue;
          seenAddClass.add(clsKey);
          const trial = new Map(ps.board);
          trial.set(key, { ...incoming, dir });
          evalCandidate(trial, { kind: 'add', incoming, outPiece: null, r: lr, c: lc, dir, rejKey });
        }
      }
    }

    for (const outEntry of boardEntries) {
      const outPiece = outEntry.piece;
      const outKey = outEntry.key;
      const baseCtx = getBaseCtxWithout(outPiece.uid);
      const seenSwapClass = new Set();
      const inCanSitOut = inLegal.set.has(outKey);
      let baseTrial = null;

      for (const [lr, lc] of inLegal.tiles) {
        const altKey = tileKey(lr, lc);
        if (altKey !== outKey && ps.board.has(altKey)) continue;
        let execMode = null;
        if (altKey === outKey) execMode = 'direct';
        else if (hasFreeHand) execMode = 'bench_then_place';
        else if (inCanSitOut) execMode = 'swap_then_move';
        else if (outEntry.legal.set.has(altKey)) execMode = 'move_out_then_swap';
        if (!execMode) continue;

        for (const dir of hDirs) {
          const rejKey = `swap:${incoming.uid}:${outPiece.uid}:${altKey}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const clsKey = placementEquivClass(ps.board, outKey, baseCtx, hFlags, lr, lc, dir, altKey);
          if (seenSwapClass.has(clsKey)) continue;
          seenSwapClass.add(clsKey);
          if (!baseTrial) {
            baseTrial = new Map(ps.board);
            baseTrial.delete(outKey);
          }
          const trial = new Map(baseTrial);
          trial.set(altKey, { ...incoming, dir });
          evalCandidate(trial, {
            kind: 'swap',
            execMode,
            incoming,
            outPiece,
            outR: outEntry.r,
            outC: outEntry.c,
            r: lr,
            c: lc,
            dir,
            rejKey,
          });
        }
      }
    }
  }

  // Move type 3: any fielded piece -> another tile or facing (including board-to-board swaps).
  if (!onlyIncomingUids) {
    for (const f of boardEntries) {
      const fFlags = flagsByUid.get(f.piece.uid);
      const curDir = f.piece.dir || 'RIGHT';
      const fDirs = dirsForFlags(fFlags, curDir);
      const baseCtx = getBaseCtxWithout(f.piece.uid);
      const seenRepClass = new Set();
      seenRepClass.add(placementEquivClass(ps.board, f.key, baseCtx, fFlags, f.r, f.c, curDir, f.key));

      // In-place rotation (only meaningful when facing affects prepEnd).
      if (fDirs.length > 1) {
        for (const dir of fDirs) {
          if (dir === curDir) continue;
          const rejKey = `rot:${f.piece.uid}:${f.key}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const clsKey = placementEquivClass(ps.board, f.key, baseCtx, fFlags, f.r, f.c, dir, f.key);
          if (seenRepClass.has(clsKey)) continue;
          seenRepClass.add(clsKey);
          const trial = new Map(ps.board);
          trial.set(f.key, { ...f.piece, dir });
          evalCandidate(trial, { kind: 'reposition', piece: f.piece, outPiece: null, r: f.r, c: f.c, dir, rejKey });
        }
      }

      // Move to any free legal tile with every distinct equivalence-class facing.
      for (const [lr, lc] of f.legal.tiles) {
        const key = tileKey(lr, lc);
        if (ps.board.has(key)) continue;
        for (const dir of fDirs) {
          const rejKey = `rep:${f.piece.uid}:${key}:${dir}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const clsKey = placementEquivClass(ps.board, f.key, baseCtx, fFlags, lr, lc, dir, key);
          if (seenRepClass.has(clsKey)) continue;
          seenRepClass.add(clsKey);
          const trial = new Map(ps.board);
          trial.delete(f.key);
          trial.set(key, { ...f.piece, dir });
          evalCandidate(trial, { kind: 'reposition', piece: f.piece, outPiece: null, r: lr, c: lc, dir, rejKey });
        }
      }
    }

    // Swap tiles between any two fielded pieces where each target tile is legal for its incoming piece.
    for (let i = 0; i < boardEntries.length; i++) {
      const a = boardEntries[i];
      const aFlags = flagsByUid.get(a.piece.uid);
      const aDirs = dirsForFlags(aFlags, a.piece.dir || 'RIGHT');
      for (let j = i + 1; j < boardEntries.length; j++) {
        const b = boardEntries[j];
        if (!a.legal.set.has(b.key) || !b.legal.set.has(a.key)) continue;
        const seenTileSwap = new Set();
        const bDir = b.piece.dir || 'RIGHT';
        for (const dirA of aDirs) {
          const rejKey = `tswap:${a.piece.uid}:${b.piece.uid}:${dirA}`;
          if (rejectedMoves && rejectedMoves.has(rejKey)) continue;
          const trial = new Map(ps.board);
          trial.set(b.key, { ...a.piece, dir: dirA });
          trial.set(a.key, { ...b.piece, dir: bDir });
          const placed = [...trial.entries()].filter(([, p]) => p?.kind === 'chess').sort((x, y) => x[1].uid - y[1].uid);
          const eqKey = prepEndEquivKey(gd, ps, trial, placed);
          if (seenTileSwap.has(eqKey)) continue;
          seenTileSwap.add(eqKey);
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

function executeBoardMove(ps, mv, recorder = null) {
  if (mv.kind === 'add') {
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  if (mv.kind === 'reposition' || mv.kind === 'board_tile_swap') {
    return tryAction(() => ps.move(mv.piece.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  const runSwap = () => {
    const inLoc = ps.find(mv.incoming.uid);
    const outLoc = ps.find(mv.outPiece.uid);
    if (!inLoc || !outLoc) return false;
    const targetKey = tileKey(mv.r, mv.c);
    if (targetKey === outLoc.key) {
      return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
    }
    const hSlot = freeSlot(ps.hand);
    if (hSlot >= 0) {
      if (!tryAction(() => ps.move(mv.outPiece.uid, { area: 'hand', idx: hSlot }))) return false;
      return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
    }
    if (mv.execMode === 'swap_then_move') {
      const [outR, outC] = parseKey(outLoc.key);
      if (!tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: outR, col: outC }, mv.dir))) return false;
      return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
    }
    if (mv.execMode === 'move_out_then_swap') {
      if (!tryAction(() => ps.move(mv.outPiece.uid, { area: 'board', row: mv.r, col: mv.c }, mv.outPiece.dir || 'RIGHT'))) return false;
      return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
    }
    return false;
  };
  return recorder ? recorder.atomic('board_swap', runSwap) : runSwap();
}

/**
 * Transitions `ps.board` to match `targetBoard` (same uid -> key/dir map) using legal `ps.move` calls.
 * Caller should wrap in `recorder.atomic(...)` when recording a tape.
 */
function applyTargetBoardLayout(ps, targetBoard) {
  const want = [];
  const wantUids = new Set();
  for (const [key, p] of targetBoard.entries()) {
    if (!p || p.kind !== 'chess') continue;
    const [r, c] = parseKey(key);
    want.push({ uid: p.uid, key, r, c, dir: p.dir || 'RIGHT' });
    wantUids.add(p.uid);
  }
  const wantMap = new Map(want.map((e) => [e.uid, e]));
  const gd = ps.gd;

  // Step 1: bench outgoing board pieces if hand has room; otherwise swap incoming pieces onto outgoing tiles.
  for (const [curKey, p] of [...ps.board.entries()]) {
    if (!p || p.kind !== 'chess' || wantUids.has(p.uid)) continue;
    const hSlot = freeSlot(ps.hand);
    if (hSlot >= 0) {
      tryAction(() => ps.move(p.uid, { area: 'hand', idx: hSlot }));
      continue;
    }
    const [cr, cc] = parseKey(curKey);
    for (const e of want) {
      const loc = ps.find(e.uid);
      if (!loc || loc.area === 'board') continue;
      const cls = placeClass(ps, gd.chess(loc.piece.id));
      if (legalTiles(ps.deployMap(), cls).some(([lr, lc]) => lr === cr && lc === cc)) {
        if (tryAction(() => ps.move(e.uid, { area: 'board', row: cr, col: cc }, e.dir))) break;
      }
    }
  }

  // Step 2: multi-pass move every wanted piece into its exact target tile and facing (cap 3: up to one extra settle pass over botPrtsPlacement.js:915).
  for (let pass = 0; pass < 3; pass++) {
    let allOk = true;
    for (const e of want) {
      const loc = ps.find(e.uid);
      if (!loc) {
        allOk = false;
        continue;
      }
      if (loc.area === 'board' && loc.key === e.key && (loc.piece?.dir || 'RIGHT') === e.dir) continue;
      if (!tryAction(() => ps.move(e.uid, { area: 'board', row: e.r, col: e.c }, e.dir))) {
        allOk = false;
      }
    }
    if (allOk) return true;
  }

  // Step 3: if two pieces are stuck in an incompatible tile swap, stage one through a free legal tile.
  for (const e of want) {
    const loc = ps.find(e.uid);
    if (!loc || (loc.area === 'board' && loc.key === e.key && (loc.piece?.dir || 'RIGHT') === e.dir)) continue;
    const occ = ps.board.get(e.key);
    if (occ && occ.uid !== e.uid && wantMap.has(occ.uid)) {
      const occCls = placeClass(ps, gd.chess(occ.id));
      const free = legalTiles(ps.deployMap(), occCls).find(([lr, lc]) => !ps.board.has(tileKey(lr, lc)));
      if (free && tryAction(() => ps.move(occ.uid, { area: 'board', row: free[0], col: free[1] }, occ.dir || 'RIGHT'))) {
        tryAction(() => ps.move(e.uid, { area: 'board', row: e.r, col: e.c }, e.dir));
        const oe = wantMap.get(occ.uid);
        tryAction(() => ps.move(oe.uid, { area: 'board', row: oe.r, col: oe.c }, oe.dir));
      }
    }
  }

  return want.every((e) => {
    const loc = ps.find(e.uid);
    return loc && loc.area === 'board' && loc.key === e.key && (loc.piece?.dir || 'RIGHT') === e.dir;
  });
}

function tryBestSingleBoardMove(m, ps, onlyIncomingUids = null, stats = null, curO = null, boardStats = null, recorder = null) {
  const baseO = curO != null ? curO : evalO(m, ps, ps.board, stats);
  if (baseO == null) return false;
  const mv = findBestSingleBoardMove(m, ps, { onlyIncomingUids, stats, boardStats, curO: baseO });
  if (!mv) return false;
  const snap = snapshotBoardState(ps);
  if (!executeBoardMove(ps, mv, recorder)) {
    restoreBoardState(ps, snap);
    return false;
  }
  const afterO = evalO(m, ps, ps.board, stats);
  if (afterO == null || afterO <= baseO) {
    restoreBoardState(ps, snap);
    return false;
  }
  return true;
}

function optimizeBoardByExactO(
  m,
  ps,
  { enforceBossKill = false, realMatch = null, realPs = null, log = null, rejectedMoves = null, bossCache = null, stats = null, boardStats = null, recorder = null } = {},
) {
  const rejected = rejectedMoves || new Set();
  const maxIters = Math.max(4, ((ps.hand?.length || 0) + (ps.board?.size || 0)) * 2);
  let curO = evalO(m, ps, ps.board, stats);
  if (curO == null) return null;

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

    if (!executeBoardMove(ps, mv, recorder)) {
      restoreBoardState(ps, snap);
      rejected.add(mv.rejKey);
      continue;
    }
    const verifiedO = evalO(m, ps, ps.board, stats);
    if (verifiedO == null || verifiedO <= curO) {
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
 * Amendment v2.3 Part B: Competes the local search board (Part A relocating swap) against the
 * Stage E placement pipeline (`applyStageEPlacementOnShadow`) using exact `O`, keeping the higher.
 */
function optimizeBoardStep(
  m,
  ps,
  {
    enforceBossKill = false,
    realMatch = null,
    realPs = null,
    log = null,
    rejectedMoves = null,
    bossCache = null,
    stats = null,
    boardStats = null,
    recorder = null,
    timings = null,
    allowStageECandidate = true,
  } = {},
) {
  const searchO = optimizeBoardByExactO(m, ps, {
    enforceBossKill,
    realMatch,
    realPs,
    log,
    rejectedMoves,
    bossCache,
    stats,
    boardStats,
    recorder,
  });
  if (searchO == null || !allowStageECandidate) return searchO;

  const seT0 = Date.now();
  const { sm: seM, sps: sePs } = trackedFork(m, ps, stats);
  applyStageEPlacementOnShadow(seM, sePs);
  const seO = evalO(seM, sePs, sePs.board, stats);
  if (timings) timings.stageELayoutMs += Date.now() - seT0;
  if (seO == null || seO <= searchO) return searchO;

  if (enforceBossKill && realMatch && realPs) {
    const allowed = checkBossKillTime(
      realMatch,
      realPs,
      ps.board,
      sePs.board,
      { kind: 'stage_e_layout' },
      log,
      bossCache,
    );
    if (!allowed) return searchO;
  }

  const snap = snapshotBoardState(ps);
  const applyFn = () => applyTargetBoardLayout(ps, sePs.board);
  const applied = recorder ? recorder.atomic('board_layout', applyFn) : applyFn();
  if (!applied) {
    restoreBoardState(ps, snap);
    return searchO;
  }
  const verifiedO = evalO(m, ps, ps.board, stats);
  if (verifiedO == null || verifiedO <= searchO) {
    restoreBoardState(ps, snap);
    return searchO;
  }
  if (log) {
    log.moves.push({
      op: 'board_layout',
      source: 'stage_e',
      oBefore: searchO,
      oAfter: verifiedO,
    });
  }
  return optimizeBoardByExactO(m, ps, {
    enforceBossKill,
    realMatch,
    realPs,
    log,
    rejectedMoves,
    bossCache,
    stats,
    boardStats,
    recorder,
  });
}

/**
 * Amendment v2.2 Part D: After the final fielded set is fixed, sell any benched piece carrying items
 * when the sale does not lower exact `O` and re-equip its dropped items onto legal fielded carriers.
 */
export function reclaimBenchedItemsByExactO(m, ps, { log = null, stats = null, recorder = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps) return 0;
  let reclaimed = 0;

  for (let guard = 0; guard < MAX_LOOP_GUARD; guard++) {
    const oBefore = evalO(m, ps, ps.board, stats);
    if (oBefore == null) break;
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
      if (oAfter == null || oAfter < oBefore) continue;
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
    const doReclaim = () => {
      if (!tryAction(() => ps.sell(picked.uid))) return false;
      equipLastPrepByExactO(m, ps, { equipZeroGain: true, stats, recorder });
      return true;
    };
    const ok = recorder ? recorder.atomic('sell_and_reequip', doReclaim) : doReclaim();
    if (!ok) break;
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

function findLiquidablePieces(sm, sps, { excludeUids = null, onlyBench = false, stats = null, boardStats = null } = {}) {
  const oBase = evalO(sm, sps, sps.board, stats);
  if (oBase == null) return [];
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

    // Amendment v2.3 Part C: never liquidate a hand piece while a board with it scores higher than without it.
    let oBestWithP = oBase;
    if (inHand) {
      const bestWith = findBestSingleBoardMove(sm, sps, {
        onlyIncomingUids: new Set([p.uid]),
        stats,
        boardStats,
        curO: oBase,
      });
      if (bestWith && bestWith.oAfter > oBase) {
        oBestWithP = bestWith.oAfter;
      }
    }

    const { sm: tm, sps: tps } = trackedFork(sm, sps, stats);
    const tPiece = tps.find(p.uid)?.piece;
    if (!tPiece) continue;
    const itemUids = (tPiece.items || []).map((it) => it.uid);
    const fundsBefore = tps.funds ?? 0;

    if (!tryAction(() => tps.sell(p.uid))) continue;
    const refund = (tps.funds ?? 0) - fundsBefore;

    if (itemUids.length > 0) {
      equipLastPrepByExactO(tm, tps, { equipZeroGain: true, stats, boardStats });
      const looseAfter = itemUids.some((iuid) => {
        const iLoc = tps.find(iuid);
        return iLoc && (iLoc.area === 'hand' || iLoc.area === 'temp');
      });
      if (looseAfter) continue;
    }

    if (loc.area === 'board') {
      optimizeBoardByExactO(tm, tps, { stats, boardStats });
    }

    const rAfter = measureSpendRate(tm, tps, tps.board, stats);
    const oAfter = evalInPlace(tm, tps, stats);
    if (oAfter == null || oAfter < oBase) continue;
    if (inHand && oBestWithP > oAfter) continue;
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
 * (without lowering `O`, stranding items, or selling a hand piece needed by a better board).
 */
export function freeLastPrepHandSlotByExactO(m, ps, { log = null, excludeUids = null, stats = null, boardStats = null, recorder = null } = {}) {
  if (freeSlot(ps.hand) >= 0) return true;
  equipLastPrepByExactO(m, ps, { log, equipZeroGain: true, stats, boardStats, recorder });
  if (freeSlot(ps.hand) >= 0) return true;

  const cands = findLiquidablePieces(m, ps, { excludeUids, onlyBench: true, stats, boardStats });
  if (!cands.length) return false;
  const pick = cands[0];
  const loc = ps.find(pick.uid);
  const items = (loc?.piece?.items || []).map((it) => it.id);
  const oBefore = log ? evalO(m, ps, ps.board, stats) : 0;
  const doSell = () => {
    if (!tryAction(() => ps.sell(pick.uid))) return false;
    if (items.length > 0) equipLastPrepByExactO(m, ps, { equipZeroGain: true, stats, boardStats, recorder });
    return true;
  };
  const ok = (items.length > 0 && recorder) ? recorder.atomic('sell_and_reequip', doSell) : doSell();
  if (!ok) return false;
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

function isEligibleByMode(mode, cost, val, rateNow) {
  if (mode === 'cost0') return cost <= 0 && (val > 0 || cost < 0);
  if (cost <= 0) return val > 0 || cost < 0;
  if (val <= 0) return false;
  return (val / cost) > rateNow;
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
  const mergesBefore = bps.stats?.merges ?? 0;
  if (!tryAction(() => bps.buy(slotIdx))) return null;
  const merged = (bps.stats?.merges ?? 0) > mergesBefore;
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
    if (merged) {
      equipLastPrepByExactO(s2m, s2ps, { equipZeroGain: false, stats, boardStats });
      optimizeBoardStep(s2m, s2ps, { stats, boardStats, allowStageECandidate: false });
    }
    const cost = origFundsBefore - (s2ps.funds ?? 0);
    if (mode !== 'cost0' || cost <= 0) {
      const spentAfter = s2ps.round?.spent ?? origSpentBefore;
      const oAfter = evalInPlace(s2m, s2ps, stats);
      if (oAfter != null) {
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
  }

  // Score keep branch directly in-place on bm/bps (full Part A relocating swap by equivalence class).
  const keepCostNow = origFundsBefore - (bps.funds ?? 0);
  if (mode !== 'cost0' || keepCostNow <= 0) {
    const hasNewItem = merged || slot.kind === 'item' || looseItemsOf(bps).some((it) => !looseBefore.has(it.uid));
    if (hasNewItem) equipLastPrepByExactO(bm, bps, { equipZeroGain: false, stats, boardStats });
    const newChessUids = new Set(
      bps.allChess()
        .filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid) && bps.find(p.uid)?.area === 'hand')
        .map((p) => p.uid),
    );
    let reusedO = null;
    if (merged) {
      optimizeBoardStep(bm, bps, { stats, boardStats, allowStageECandidate: false });
    } else if (newChessUids.size > 0) {
      const baseO = evalO(bm, bps, bps.board, stats);
      if (baseO != null) {
        const moved = tryBestSingleBoardMove(bm, bps, newChessUids, stats, baseO, boardStats);
        if (!moved) reusedO = baseO;
      }
    }
    const cost = origFundsBefore - (bps.funds ?? 0);
    if (mode !== 'cost0' || cost <= 0) {
      const spentAfter = bps.round?.spent ?? origSpentBefore;
      const oAfter = reusedO != null ? reusedO : evalInPlace(bm, bps, stats);
      if (oAfter != null) {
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
  }

  return { sellRaw, keepRaw };
}

function pickBestFromRaw(raw, slotIdx, mode, rateNow) {
  if (!raw) return null;
  let keepCand = null;
  let sellCand = null;
  if (raw.sellRaw && isEligibleByMode(mode, raw.sellRaw.cost, raw.sellRaw.val, rateNow)) {
    sellCand = raw.sellRaw.slotIdx === slotIdx ? raw.sellRaw : { ...raw.sellRaw, slotIdx };
  }
  if (raw.keepRaw && isEligibleByMode(mode, raw.keepRaw.cost, raw.keepRaw.val, rateNow)) {
    keepCand = raw.keepRaw.slotIdx === slotIdx ? raw.keepRaw : { ...raw.keepRaw, slotIdx };
  }
  if (!keepCand) return sellCand;
  if (!sellCand) return keepCand;
  return compareSlotCands(sellCand, keepCand) < 0 ? sellCand : keepCand;
}

function pickBestShopBuy(sm, sps, mode, stats, boardStats = null, firstPricedRef = null) {
  const slots = sps.shop?.slots || [];
  if (!slots.some((sl) => sl && !sl.sold && sps.priceOf(sl) <= (sps.funds ?? 0))) {
    return null;
  }

  const origFundsBefore = sps.funds ?? 0;
  const origSpentBefore = sps.round?.spent ?? 0;
  const oNow = evalO(sm, sps, sps.board, stats);
  if (oNow == null) return null;
  if (firstPricedRef && firstPricedRef.value == null) firstPricedRef.value = oNow;
  const rateNow = measureSpendRate(sm, sps, sps.board, stats, oNow);

  // Hoist hand-room preparation once per shop scan instead of repeating it on every slot.
  let baseM = sm;
  let basePs = sps;
  let soldUidForRoom = null;
  let freedByEquip = false;
  if (freeSlot(sps.hand) < 0) {
    const { sm: rm, sps: rps } = trackedFork(sm, sps, stats);
    equipLastPrepByExactO(rm, rps, { equipZeroGain: false, stats, boardStats });
    if (freeSlot(rps.hand) >= 0) {
      freedByEquip = true;
    } else {
      const roomCands = findLiquidablePieces(rm, rps, { onlyBench: true, stats, boardStats });
      if (!roomCands.length || !tryAction(() => rps.sell(roomCands[0].uid))) {
        return null;
      }
      soldUidForRoom = roomCands[0].uid;
      equipLastPrepByExactO(rm, rps, { equipZeroGain: true, stats, boardStats });
    }
    baseM = rm;
    basePs = rps;
  }

  const slotCache = new Map();
  let best = null;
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
    const cand = pickBestFromRaw(raw, i, mode, rateNow);
    if (cand && compareSlotCands(cand, best) < 0) best = cand;
  }
  return best;
}

function applySlotAction(sm, sps, cand, stats, boardStats = null, recorder = null) {
  if (cand.freedByEquip && freeSlot(sps.hand) < 0) {
    equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
  }
  if (cand.soldUidForRoom != null && sps.find(cand.soldUidForRoom)) {
    const doRoom = () => {
      if (freeSlot(sps.hand) < 0) equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
      if (tryAction(() => sps.sell(cand.soldUidForRoom))) {
        equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats, boardStats, recorder });
      }
    };
    if (recorder) recorder.atomic('sell_and_reequip', doRoom);
    else doRoom();
  }
  const beforeUids = new Set(sps.allChess().map((p) => p.uid));
  const looseBefore = new Set(looseItemsOf(sps).map((it) => it.uid));
  const mergesBefore = sps.stats?.merges ?? 0;
  if (!tryAction(() => sps.buy(cand.slotIdx))) return false;
  const merged = (sps.stats?.merges ?? 0) > mergesBefore;
  pickOffersByExactO(sm, sps, { stats, boardStats, recorder });
  useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats, recorder }) });
  if (cand.sellBack) {
    for (const p of sps.allChess()) {
      if (!p || p.kind !== 'chess' || beforeUids.has(p.uid) || !sps.find(p.uid)) continue;
      if ((p.items?.length || 0) > 0) continue;
      tryAction(() => sps.sell(p.uid));
    }
    if (merged) optimizeBoardStep(sm, sps, { stats, boardStats, recorder, allowStageECandidate: false });
  } else {
    const hasNewItem = cand.kind === 'item' || looseItemsOf(sps).some((it) => !looseBefore.has(it.uid));
    if (hasNewItem) equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
    // Part A: re-optimize board after any kept buy or merge that changes the fielded set or hand.
    if (cand.kind === 'chess' || merged) {
      optimizeBoardStep(sm, sps, { stats, boardStats, recorder, allowStageECandidate: false });
    }
  }
  return true;
}

function spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats = null, boardStats = null, recorder = null) {
  if (keepsLeftoverFunds(gd, sps)) return;
  for (let guard = 0; guard < MAX_LOOP_GUARD && (sps.funds ?? 0) >= 1; guard++) {
    useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats, recorder }) });
    if (sps.offers?.length > 0) {
      pickOffersByExactO(sm, sps, { stats, boardStats, recorder });
      continue;
    }
    const cand = pickBestShopBuy(sm, sps, 'pos', stats, boardStats);
    if (cand && applySlotAction(sm, sps, cand, stats, boardStats, recorder)) continue;

    let bought = false;
    const slots = sps.shop?.slots || [];
    for (let i = 0; i < slots.length; i++) {
      const sl = slots[i];
      if (!sl || sl.sold) continue;
      const price = sps.priceOf(sl);
      if (price <= 0 || price > (sps.funds ?? 0)) continue;
      if (freeSlot(sps.hand) < 0 && !freeLastPrepHandSlotByExactO(sm, sps, { excludeUids: protectedUids, stats, boardStats, recorder })) continue;
      if (tryAction(() => sps.buy(i))) {
        pickOffersByExactO(sm, sps, { stats, boardStats, recorder });
        equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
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

function runLiquidationPhase(
  sm,
  sps,
  bossProtectedUids,
  stats,
  boardStats,
  { realMatch = null, realPs = null, bossCache = null, log = null, recorder = null } = {},
) {
  const liquidable = findLiquidablePieces(sm, sps, { excludeUids: bossProtectedUids, stats, boardStats });
  let soldFielded = false;
  for (const entry of liquidable) {
    const loc = sps.find(entry.uid);
    if (!loc) continue;
    const itemCount = loc.piece?.items?.length || 0;
    const inHand = loc.area === 'hand';
    if (countFreeHand(sps) + (inHand ? 1 : 0) < itemCount) continue;
    const oBefore = evalO(sm, sps, sps.board, stats);
    if (oBefore == null) continue;

    // Amendment v2.3 Part C: never liquidate a hand piece while a board with it scores higher than without it.
    let oBestWithP = oBefore;
    if (inHand) {
      const bestWith = findBestSingleBoardMove(sm, sps, {
        onlyIncomingUids: new Set([entry.uid]),
        stats,
        boardStats,
        curO: oBefore,
      });
      if (bestWith && bestWith.oAfter > oBefore) {
        oBestWithP = bestWith.oAfter;
      }
    }

    const { sm: tm, sps: tps } = trackedFork(sm, sps, stats);
    const tPiece = tps.find(entry.uid)?.piece;
    if (!tPiece) continue;
    const itemUids = (tPiece.items || []).map((it) => it.uid);
    if (!tryAction(() => tps.sell(entry.uid))) continue;
    if (itemUids.length > 0) {
      equipLastPrepByExactO(tm, tps, { equipZeroGain: true, stats, boardStats });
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
    const oAfter = evalInPlace(tm, tps, stats);
    if (oAfter == null || oAfter < oBefore) continue;
    if (inHand && oBestWithP > oAfter) continue;

    const doSell = () => {
      if (!tryAction(() => sps.sell(entry.uid))) return false;
      if (itemUids.length > 0) equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats, boardStats, recorder });
      return true;
    };
    const ok = (itemUids.length > 0 && recorder) ? recorder.atomic('sell_and_reequip', doSell) : doSell();
    if (ok && loc.area === 'board') soldFielded = true;
  }
  if (soldFielded) {
    optimizeBoardStep(sm, sps, { stats, boardStats, recorder, allowStageECandidate: true });
  }
}

// Copied from Stage E (server/match/botPrts.js:186): only tier >= 4 pairs trigger hidden-core refresh hunting.
function hasLiveHighTierPair(gd, ps) {
  const counts = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id) || (gd.tierOf(p.id) || 1) < 4) continue;
    counts.set(p.id, (counts.get(p.id) || 0) + 1);
  }
  return [...counts.values()].some((n) => n >= 2);
}

function runSearchGenerator(sm, sps, gd, genId, refPrice, protectedUids, stats, boardStats, firstPricedRef, recorder = null) {
  for (let step = 0; step < MAX_LAST_PREP_ACTIONS; step++) {
    useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats, recorder }) });
    if (sps.offers?.length > 0) {
      pickOffersByExactO(sm, sps, { stats, boardStats, recorder });
      continue;
    }

    const mode = (genId === 'G2' && (sps.shop?.freeRefreshes || 0) > 0) ? 'cost0' : 'pos';
    const cand = pickBestShopBuy(sm, sps, mode, stats, boardStats, firstPricedRef);
    if (cand && applySlotAction(sm, sps, cand, stats, boardStats, recorder)) continue;

    if ((sps.shop?.freeRefreshes || 0) > 0) {
      if (tryAction(() => sps.refresh())) continue;
    }
    if ((sps.funds ?? 0) >= refPrice) {
      if (tryAction(() => sps.refresh())) continue;
    }
    break;
  }
  spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder);
}

function drainStageEInfinite(sm, sps, maxActions, takeOffers) {
  if (!shouldRunNaturalInfinite(sm, sps)) return;
  const gen = naturalInfinitePass(sm, sps, {
    role: 'hyper',
    reserve: 0,
    useForesight: true,
    maxActions,
    hold: null,
    takeOffers,
  });
  let guard = 0;
  while (guard++ < maxActions && !gen.next().done) {
    // Drain Stage E natural infinite loop synchronously.
  }
}

/**
 * Mirrors Stage E's actual R15 hidden-round flow at e378fd8a1
 * (liquidate dead pieces -> consumables/safe offers -> naturalInfinitePass(520) ->
 * hiddenCoreBuySteps -> naturalInfinitePass(240) -> prtsBossItemHunt(24) -> spendRemainingToZero).
 * Amendment v2.3 Part E: every offer drain (including inside naturalInfinitePass) uses `safeOffers`.
 */
function runStageEGenerator(sm, sps, gd, refPrice, protectedUids, stats, boardStats, { runTail = true, recorder = null } = {}) {
  const safeOffers = () => safeStageETakeOffers(sm, sps, { stats, boardStats, recorder });
  liquidateHiddenRoundDeadPieces(sm, sps);
  useImmediateConsumables(sm, sps, { takeOffers: safeOffers });
  safeOffers();
  drainStageEInfinite(sm, sps, STAGE_E_INF_MAIN_MAX, safeOffers);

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

  // Stage E spendDown second infinite pass before boss item hunt (server/match/botPrts.js:569).
  if ((sps.funds ?? 0) >= 2) {
    drainStageEInfinite(sm, sps, STAGE_E_INF_SPEND_MAX, safeOffers);
  }
  prtsBossItemHunt(sm, sps, {
    sellBench: false,
    maxRefreshes: STAGE_E_HIDDEN_REFRESHES,
    checkRefresh: null,
    takeOffers: safeOffers,
  });
  if (runTail) {
    spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder);
  }
}

function finalizeGeneratorTail(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder = null, timings = null) {
  for (let pass = 0; pass < MAX_TAIL_PASSES; pass++) {
    equipLastPrepByExactO(sm, sps, { equipZeroGain: true, stats, boardStats, recorder });
    reclaimBenchedItemsByExactO(sm, sps, { stats, recorder });
    optimizeBoardStep(sm, sps, { stats, boardStats, recorder, timings, allowStageECandidate: true });
    if (keepsLeftoverFunds(gd, sps) || (sps.funds ?? 0) < 1) break;
    spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder);
  }
}

function createMergeRepair(sm, stats, boardStats, timings) {
  return (sps, recorder) => {
    equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
    optimizeBoardStep(sm, sps, { stats, boardStats, recorder, timings, allowStageECandidate: false });
    equipLastPrepByExactO(sm, sps, { equipZeroGain: false, stats, boardStats, recorder });
  };
}

function runOneGenerator(
  m,
  ps,
  gd,
  genId,
  liquidateFirst,
  refPrice,
  bossProtectedUids,
  baseState,
  liqBase = null,
  includeLiqStats = false,
  boardStats = null,
  timings = null,
  evalDiag = null,
) {
  const t0 = Date.now();
  const stats = {
    forks: includeLiqStats && liqBase ? liqBase.stats.forks : 0,
    evalCalls: includeLiqStats && liqBase ? liqBase.stats.evalCalls : 0,
    evalDiag,
  };
  const { sm, sps } = liqBase
    ? trackedFork(liqBase.sm, liqBase.sps, stats)
    : trackedFork(baseState.sm, baseState.sps, stats);
  const recorder = attachTapeRecorder(sps, {
    protectedUids: bossProtectedUids,
    onMergeRepair: createMergeRepair(sm, stats, boardStats, timings),
  });
  const firstPricedRef = { value: null };

  if (genId === 'G0') {
    firstPricedRef.value = evalO(sm, sps, sps.board, stats);
    runStageEGenerator(sm, sps, gd, refPrice, bossProtectedUids, stats, boardStats, { recorder });
  } else {
    runSearchGenerator(sm, sps, gd, genId, refPrice, bossProtectedUids, stats, boardStats, firstPricedRef, recorder);
  }

  finalizeGeneratorTail(sm, sps, gd, refPrice, bossProtectedUids, stats, boardStats, recorder, timings);
  recorder.setRecording(false);

  const finalEval = evalPrtsPrepEndExact(sm, sps, sps.board);
  stats.evalCalls++;
  if (!finalEval || finalEval.cannotBuild) {
    recordEvalBuildFailure(evalDiag, finalEval?.reason || 'final_null');
  }
  const finalO = (finalEval && !finalEval.cannotBuild) ? finalEval.activeLayers : null;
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
  const boardStats = log.boardOptStats;
  const timings = log.timingsMs;

  // Part E telemetry: raw Stage E run from unmodified start state (before base board optimization).
  if (log.g0RawO == null) {
    const rawT0 = Date.now();
    const rawStats = { forks: 0, evalCalls: 0, evalDiag: log };
    const { sm: rawSm, sps: rawSps } = trackedFork(m, ps, rawStats);
    runStageEGenerator(rawSm, rawSps, gd, refPrice, bossProtectedUids, rawStats, null, { runTail: false });
    const rawEval = evalPrtsPrepEndExact(rawSm, rawSps, rawSps.board);
    if (!rawEval || rawEval.cannotBuild) {
      recordEvalBuildFailure(log, rawEval?.reason || 'g0_raw_null');
      log.g0RawO = null;
    } else {
      log.g0RawO = rawEval.activeLayers;
    }
    timings.g0RawMs += Date.now() - rawT0;
  }

  // Part A & B: optimize board FIRST on shared base shadow copy (competing search vs Stage E layout).
  const baseT0 = Date.now();
  const baseStats = { forks: 0, evalCalls: 0, evalDiag: log };
  const { sm: baseSm, sps: baseSps } = trackedFork(m, ps, baseStats);
  const baseRecorder = attachTapeRecorder(baseSps, {
    protectedUids: bossProtectedUids,
    onMergeRepair: createMergeRepair(baseSm, baseStats, boardStats, timings),
  });
  const baseOptO = optimizeBoardStep(baseSm, baseSps, {
    enforceBossKill: true,
    realMatch: m,
    realPs: ps,
    bossCache,
    stats: baseStats,
    boardStats,
    recorder: baseRecorder,
    timings,
    allowStageECandidate: true,
  });
  baseRecorder.setRecording(false);
  timings.baseOptMs += Date.now() - baseT0;
  if (log.baseOptO == null && baseOptO != null) log.baseOptO = baseOptO;
  const baseState = { sm: baseSm, sps: baseSps, tape: baseRecorder.tape, stats: baseStats };

  // Part C: run liquidation ONLY after Parts A & B, protecting hand pieces that raise board O.
  const liqT0 = Date.now();
  const liqStats = { forks: 0, evalCalls: 0, evalDiag: log };
  const { sm: liqSm, sps: liqSps } = trackedFork(baseSm, baseSps, liqStats);
  const liqRecorder = attachTapeRecorder(liqSps, {
    protectedUids: bossProtectedUids,
    onMergeRepair: createMergeRepair(liqSm, liqStats, boardStats, timings),
  });
  runLiquidationPhase(liqSm, liqSps, bossProtectedUids, liqStats, boardStats, {
    realMatch: m,
    realPs: ps,
    bossCache,
    log,
    recorder: liqRecorder,
  });
  liqRecorder.setRecording(false);
  const liqMs = Date.now() - liqT0;
  timings.liqMs += liqMs;
  const hasLiquidation = liqRecorder.tape.length > 0;
  const liqBase = hasLiquidation
    ? { sm: liqSm, sps: liqSps, tape: liqRecorder.tape, stats: liqStats, ms: liqMs }
    : null;
  const variants = hasLiquidation ? [false, true] : [false];
  // Amendment v2.3 Part F: drop G1 and G3; compete only G0 and G2 x {false, true}.
  const genIds = ['G0', 'G2'];

  const plans = [];
  let g0O = null;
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
        bossProtectedUids,
        baseState,
        liq ? liqBase : null,
        includeLiq,
        boardStats,
        timings,
        log,
      );
      plans.push(plan);
      log.generatorStats.push(plan.stat);
      if (genId === 'G0' && plan.finalO != null && (g0O == null || plan.finalO > g0O)) g0O = plan.finalO;
    }
  }

  let best = plans[0];
  for (const p of plans.slice(1)) {
    const pHasO = p.finalO != null;
    const bHasO = best.finalO != null;
    if (pHasO && !bHasO) {
      best = p;
    } else if (pHasO === bHasO && (
      (pHasO && p.finalO > best.finalO)
      || (p.finalO === best.finalO && p.finalFunds > best.finalFunds)
      || (p.finalO === best.finalO && p.finalFunds === best.finalFunds && p.actionsCount < best.actionsCount)
    )) {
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
 * or UV36 refusal (Amendment v2.3 A–F).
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
      log.passes++;
      const plan = chooseBestPlan(m, ps, gd, bossProtectedUids, log, bossCache);
      const replayT0 = Date.now();
      let mismatched = false;

      for (let i = 0; i < plan.tape.length; i++) {
        const step = plan.tape[i];

        if (step.atomic) {
          const ops = step.ops || [];
          if (!ops.length) continue;

          // Check UV36 once over the combined final board of the atomic group if any op sells/benches a fielded piece.
          const touchedFieldedUids = [];
          for (const sub of ops) {
            if (sub.op === 'sell' || (sub.op === 'move' && sub.args[1]?.area === 'hand')) {
              const loc = ps.find(sub.args[0]);
              if (loc?.area === 'board') touchedFieldedUids.push(sub.args[0]);
            }
          }
          if (touchedFieldedUids.length > 0) {
            const { sps: tps } = forkShadow(m, ps);
            let simOk = true;
            for (const sub of ops) {
              const fn = tps[sub.op];
              if (typeof fn !== 'function') continue;
              if (!tryAction(() => fn.apply(tps, sub.args))) {
                simOk = false;
                break;
              }
            }
            if (simOk) {
              const allowed = checkBossKillTime(
                m,
                ps,
                ps.board,
                tps.board,
                { kind: step.kind, outUids: touchedFieldedUids },
                log,
                bossCache,
              );
              if (!allowed) {
                for (const u of touchedFieldedUids) bossProtectedUids.add(u);
                log.planMismatches.push({ replan, step: i, reason: 'uv36_refused', op: step.kind, uids: touchedFieldedUids });
                mismatched = true;
                break;
              }
            }
          }

          const oBefore = evalO(m, ps);
          let failed = false;
          for (let j = 0; j < ops.length; j++) {
            const sub = ops[j];
            const fn = ps[sub.op];
            if (typeof fn !== 'function') continue;
            const res = fn.apply(ps, sub.args);
            if (res?.error || res?.ok === false) {
              log.planMismatches.push({ replan, step: i, subStep: j, reason: res?.error || `${sub.op}_failed`, op: `${step.kind}:${sub.op}` });
              failed = true;
              break;
            }
          }
          if (failed) {
            mismatched = true;
            break;
          }
          log.moves.push({ op: step.kind, oBefore, oAfter: evalO(m, ps) });
          if (cheapStateSig(ps) !== step.sigAfter) {
            log.planMismatches.push({ replan, step: i, reason: 'sig_mismatch', op: step.kind, expected: step.sigAfter, actual: cheapStateSig(ps) });
            mismatched = true;
            break;
          }
          yield;
          continue;
        }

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
          while (items.length > 0 && i + 1 < plan.tape.length && !plan.tape[i + 1].atomic && plan.tape[i + 1].op === 'equip') {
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
          // Amendment v2.5 Part D: always verify full state signature (removed itemUidSet bypass).
          if (cheapStateSig(ps) !== lastSig) {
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
          const nextStep = i + 1 < plan.tape.length && !plan.tape[i + 1].atomic && plan.tape[i + 1].op === 'move' && plan.tape[i + 1].args[1]?.area === 'board'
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

      log.timingsMs.replayMs += Date.now() - replayT0;
      if (!mismatched) break;
    }
  } finally {
    log.timingsMs.boardOptMs = log.boardOptStats?.totalMs ?? 0;
    log.elapsedMs += Date.now() - t0;
  }

  equipLastPrepByExactO(m, ps, { log, equipZeroGain: true });
}

/**
 * Final Last-Prep Board, Item Reclaim & Direct Spend-to-Zero Polish (Amendment v2.3 B, C, D).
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
  const timings = log.timingsMs;

  try {
    for (let pass = 0; pass < MAX_TAIL_PASSES; pass++) {
      equipLastPrepByExactO(m, ps, { log, equipZeroGain: true, boardStats });
      reclaimBenchedItemsByExactO(m, ps, { log });
      optimizeBoardStep(m, ps, {
        enforceBossKill: true,
        realMatch: m,
        realPs: ps,
        log,
        bossCache,
        boardStats,
        timings,
        allowStageECandidate: true,
      });
      if (keepsLeftoverFunds(gd, ps) || (ps.funds ?? 0) < 1) break;
      spendRemainingToZero(m, ps, gd, refPrice, null, null, boardStats);
    }
  } finally {
    const dt = Date.now() - t0;
    timings.finishMs += dt;
    timings.boardOptMs = log.boardOptStats?.totalMs ?? 0;
    log.elapsedMs += dt;
  }
}

export { optimizeBoardStep, findBestSingleBoardMove, runLiquidationPhase };
