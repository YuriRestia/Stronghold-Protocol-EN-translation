// server/match/botPrtsLastPrep.js — Step U1 (UV37) Last-Prep End-State Judge for PRTS Hyper seats.
// Objective (UV37): killed > shorter killTime > higher ownBossDamage > higher activeLayers (with gained stacks).
// Runs G0, G0+liq, and G0+keepStart (start-of-prep board pieces protected from sale) on shadow copies,
// evaluates each line's { line_final, stage_e, start_board } plus the untouched start board via
// rehearsePrtsBossWithPrepEnd, picks the winner with compareUv37Outcomes, and replays its tape directly.
// Pure ESM, strictly P1-pure (zero hardcoded operator, item, bond, or band IDs; zero round-number literals).

import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { freeSlot, legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { fieldModel, PLAN_DIRS, rangeRec, rangeTiles } from './bot.js';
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
  compareUv37Outcomes,
  evalPrtsPrepEndExact,
  evalPrtsPrepEndInPlace,
  prepEndEquivKey,
  prepEndFlagsOf,
  rehearsePrtsBossWithPrepEnd,
} from './botPrtsPlacement.js';
import { forkShadow } from './botPrtsPlanner.js';
import { isLastPrep } from './botPrtsValue.js';

// Spend-converter trigger divisor from official garrison rules (Spec v2 §1: O with spent + 3 minus O, divided by 3).
const SPEND_TRIGGER_DIVISOR = 3;
// Stage E hidden-round action caps (matches botPrts.js at e378fd8a1).
const STAGE_E_INF_MAIN_MAX = 520;
const STAGE_E_INF_SPEND_MAX = 240;
const STAGE_E_HIDDEN_REFRESHES = 24;
const STAGE_E_CORE_PASSES = 3;
const STAGE_E_CORE_LOOP_CAP = 4;
const STAGE_E_CORE_REFRESH_CAP = 2;
const STAGE_E_CORE_FUNDS_FLOOR = 10;
// Loop termination guards for offer/equip/tail loops.
const MAX_TAIL_PASSES = 4;
const MAX_LOOP_GUARD = 64;
// Hard cap for Step U2 Parts C + D rehearsals per last prep (40 * 112 ms cold <= 4.5 s).
const MAX_CD_REHEARSALS = 40;
const MAX_PART_D_PER_ITER = 20;
const TAPE_OPS = ['buy', 'sell', 'refresh', 'equip', 'unequip', 'move', 'pickReward', 'destroy', 'useArt', 'levelUp', 'freeze', 'resolveTemp'];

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

const nowMs = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const STATE_SIG_FIELDS = Object.freeze(['funds', 'hand', 'board', 'shop', 'offers']);

function roundMs(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/**
 * Exact shadow `O` for `board`, or `null` when `prtsPrepEndState` cannot build the requested board.
 * Amendment v2.5 Part A/C: NEVER converts `cannotBuild` into `0`.
 */
function evalO(m, ps, board = ps?.board, stats = null) {
  const trackMs = stats && typeof stats.evalMs === 'number';
  const t0 = trackMs ? nowMs() : 0;
  if (stats) stats.evalCalls++;
  const res = evalPrtsPrepEndExact(m, ps, board);
  if (trackMs) stats.evalMs += nowMs() - t0;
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
    baseOptMs: 0,
    stageELayoutMs: 0,
    liqMs: 0,
    genMs: 0,
    rehearsalMs: 0,
    partCMs: 0,
    partDMs: 0,
    replayMs: 0,
    finishMs: 0,
    boardOptMs: 0,
  };
}

function emptyCdPolish() {
  return {
    budgetCap: MAX_CD_REHEARSALS,
    budgetUsed: 0,
    partC: { tried: 0, accepted: 0, earlyStopped: 0, ms: 0, rehMs: 0, evalOMs: 0, otherMs: 0, byLine: [] },
    partD: {
      iterations: 0,
      generated: 0,
      tried: 0,
      accepted: 0,
      earlyStopped: 0,
      ms: 0,
      rehMs: 0,
      evalOMs: 0,
      otherMs: 0,
      selectionRule: 'oRaising_half_then_power_delta_cap_20_per_iter',
    },
    secondCandidate: null,
  };
}

function serializeEval(ev) {
  if (!ev) return null;
  return {
    ok: !!ev.ok,
    cannotBuild: !!ev.cannotBuild,
    noRehearsal: !!ev.noRehearsal,
    reason: ev.reason ?? null,
    killed: !!ev.killed,
    killTime: Number.isFinite(ev.killTime) ? ev.killTime : null,
    earlyStopped: !!ev.earlyStopped,
    notBetter: !!ev.notBetter,
    earlyStopTicks: ev.earlyStopTicks ?? null,
    ownBossDamage: Math.round(Number(ev.ownBossDamage) || 0),
    totalBossDamage: Math.round(Number(ev.totalBossDamage) || 0),
    poolMax: ev.poolMax ?? null,
    leaks: ev.leaks ?? 0,
    activeLayers: Number(ev.activeLayers) || 0,
    totalLayers: Number(ev.totalLayers) || 0,
    funds: Number(ev.funds) || 0,
    ticks: ev.ticks ?? 0,
    ms: ev.ms ?? 0,
    verifiedPatch: !!ev.verifiedPatch,
  };
}

function ensureLastPrepLog(ps, round) {
  if (!ps._prtsLastPrepLog || ps._prtsLastPrepLog.round !== round) {
    Object.defineProperty(ps, '_prtsLastPrepLog', {
      value: {
        round,
        seatMode: null,
        noRehearsal: false,
        moves: [],
        planMismatches: [],
        generatorStats: [],
        candidates: [],
        droppedCandidates: [],
        passHistory: [],
        cdPolish: emptyCdPolish(),
        startBoardEval: null,
        boardOptStats: { calls: 0, totalCandidates: 0, maxCandidatesPerCall: 0, totalMs: 0 },
        timingsMs: emptyTimings(),
        passes: 0,
        evalBuildFailures: 0,
        evalBuildFailureSamples: [],
        chosenPlan: null,
        chosenLine: null,
        chosenBoard: null,
        chosenO: null,
        chosenEvalBeforePolish: null,
        chosenEval: null,
        chosenSig: null,
        realisedSigAfterSearch: null,
        g0O: null,
        baseOptO: null,
        firstPricedO: null,
        completed: false,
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
    if (!Array.isArray(ps._prtsLastPrepLog.candidates)) {
      ps._prtsLastPrepLog.candidates = [];
    }
    if (!Array.isArray(ps._prtsLastPrepLog.droppedCandidates)) {
      ps._prtsLastPrepLog.droppedCandidates = [];
    }
    if (!Array.isArray(ps._prtsLastPrepLog.passHistory)) {
      ps._prtsLastPrepLog.passHistory = [];
    }
    if (!ps._prtsLastPrepLog.cdPolish) {
      ps._prtsLastPrepLog.cdPolish = emptyCdPolish();
    }
    if (ps._prtsLastPrepLog.noRehearsal == null) {
      ps._prtsLastPrepLog.noRehearsal = false;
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
    if (ps._prtsLastPrepLog.chosenEvalBeforePolish === undefined) {
      ps._prtsLastPrepLog.chosenEvalBeforePolish = null;
    }
  }
  return ps._prtsLastPrepLog;
}

// Amendment v2.5 Part D: full state signature covering funds, hand (with items), board (uid, id, tile, facing, items), shop, and offers.
export function cheapStateSig(ps) {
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

export function diffStateSigFields(expected, actual) {
  const expParts = String(expected ?? '').split('|');
  const actParts = String(actual ?? '').split('|');
  const out = [];
  for (let i = 0; i < STATE_SIG_FIELDS.length; i++) {
    if (expParts[i] !== actParts[i]) out.push(STATE_SIG_FIELDS[i]);
  }
  return out;
}

/**
 * Wraps mutating PlayerState methods on a disposable shadow copy to record a replayable tape.
 * Supports atomic multi-op groups (relocating swaps, Stage E layouts, item reclaim) and
 * Amendment v2.3 Part D: merges triggered by buy/equip/pickReward run `onMergeRepair` immediately
 * and record the whole sequence as one atomic move.
 */
function attachTapeRecorder(sps, { protectedUids = null, onMergeRepair = null, parentMergedInto = null } = {}) {
  // Step U3 Part E: never let prtsTakeOffers mutate ps.offers off-tape on a recorded shadow seat.
  sps._prtsNoDropOffers = true;
  const tape = [];
  const mergedInto = new Map(parentMergedInto || []);
  const knownRefs = new Map();
  const trackRefs = () => {
    for (const p of sps.allChess()) {
      if (p?.uid != null && !knownRefs.has(p.uid)) knownRefs.set(p.uid, p);
    }
  };
  const captureMergedLinks = () => {
    for (const [uid, ref] of knownRefs.entries()) {
      if (ref?.mergedInto != null && !mergedInto.has(uid)) {
        mergedInto.set(uid, ref.mergedInto);
      }
    }
    trackRefs();
  };
  trackRefs();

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
    mergedInto,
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

      const anyMerge = (sps.stats?.merges ?? 0) > mergesBefore;
      if (anyMerge || MERGE_TRIGGER_OPS.has(op)) {
        captureMergedLinks();
      }
      const merged = shouldWatchMerge && anyMerge;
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
          captureMergedLinks();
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
          captureMergedLinks();
        }
      }
      return res;
    };
  }
  return recorder;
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
          const mv = findBestSingleBoardMove(tm, tps, { onlyIncomingUids: newOfferUids, stats, boardStats });
          if (mv) executeBoardMove(tps, mv);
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

function collectSingleBoardMoveCandidates(
  m,
  ps,
  { rejectedMoves = null, onlyIncomingUids = null, stats = null, boardStats = null, curO = null } = {},
) {
  const t0 = Date.now();
  const gd = gdOf(m, ps);
  const baseO = curO != null ? curO : evalO(m, ps, ps.board, stats);
  if (baseO == null) return { baseO: null, moves: [] };
  const deployMap = ps.deployMap();
  const hasFreeHand = freeSlot(ps.hand) >= 0;
  const moves = [];
  let candidates = 0;

  const evalCandidate = (trial, mv) => {
    candidates++;
    const oAfter = evalO(m, ps, trial, stats);
    if (oAfter == null) return;
    moves.push({ ...mv, trial, oAfter });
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

  return { baseO, moves };
}

function findBestSingleBoardMove(m, ps, opts = {}) {
  const { baseO, moves } = collectSingleBoardMoveCandidates(m, ps, opts);
  if (baseO == null) return null;
  let best = null;
  for (const mv of moves) {
    if (mv.oAfter > baseO && (!best || mv.oAfter > best.oAfter)) {
      best = mv;
    }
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
 * Handles full-hand cross-class swaps by routing through a free legal tile or compatible board unit.
 * Returns `{ ok: boolean, reason: string | null }`.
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

  const isLegalAt = (piece, r, c) => {
    const cls = placeClass(ps, gd.chess(piece.id));
    return legalTiles(ps.deployMap(), cls).some(([lr, lc]) => lr === r && lc === c);
  };

  // Step 1: bench outgoing board pieces if hand has room; otherwise swap incoming pieces onto outgoing tiles
  // (or via a compatible intermediate board piece when full-hand classes differ).
  for (const [curKey, p] of [...ps.board.entries()]) {
    if (!p || p.kind !== 'chess' || wantUids.has(p.uid)) continue;
    const hSlot = freeSlot(ps.hand);
    if (hSlot >= 0) {
      tryAction(() => ps.move(p.uid, { area: 'hand', idx: hSlot }));
      continue;
    }
    const [cr, cc] = parseKey(curKey);
    let swapped = false;
    for (const e of want) {
      const loc = ps.find(e.uid);
      if (!loc || loc.area === 'board') continue;
      if (isLegalAt(loc.piece, cr, cc)) {
        if (tryAction(() => ps.move(e.uid, { area: 'board', row: cr, col: cc }, e.dir))) {
          swapped = true;
          break;
        }
      }
    }
    if (swapped) continue;
    // Cross-class full-hand relay: move a compatible wanted unit onto the outgoing tile, freeing its old tile.
    for (const [midKey, midP] of [...ps.board.entries()]) {
      if (!midP || midP.kind !== 'chess' || !wantUids.has(midP.uid) || midKey === curKey) continue;
      if (!isLegalAt(midP, cr, cc)) continue;
      const [mr, mc] = parseKey(midKey);
      const inCand = want.find((e) => {
        const loc = ps.find(e.uid);
        return loc && loc.area !== 'board' && isLegalAt(loc.piece, mr, mc);
      });
      if (!inCand) continue;
      if (tryAction(() => ps.move(midP.uid, { area: 'board', row: cr, col: cc }, midP.dir || 'RIGHT'))) {
        if (tryAction(() => ps.move(inCand.uid, { area: 'board', row: mr, col: mc }, inCand.dir))) {
          break;
        }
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
    if (allOk) return { ok: true, reason: null };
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

  const missingUids = [];
  const misplaced = [];
  for (const e of want) {
    const loc = ps.find(e.uid);
    if (!loc) missingUids.push(e.uid);
    else if (!(loc.area === 'board' && loc.key === e.key && (loc.piece?.dir || 'RIGHT') === e.dir)) {
      misplaced.push(`${e.uid}@${loc.area}:${loc.key || loc.idx}->${e.key}:${e.dir}`);
    }
  }
  if (!missingUids.length && !misplaced.length) {
    return { ok: true, reason: null };
  }
  if (missingUids.length) {
    return { ok: false, reason: `missing_uid:${missingUids.slice(0, 4).join(',')}` };
  }
  return { ok: false, reason: `layout_blocked:${misplaced.slice(0, 3).join(',')}` };
}

function optimizeBoardByExactO(
  m,
  ps,
  { log = null, rejectedMoves = null, stats = null, boardStats = null, recorder = null } = {},
) {
  const rejected = rejectedMoves || new Set();
  const maxIters = Math.max(4, ((ps.hand?.length || 0) + (ps.board?.size || 0)) * 2);
  let curO = evalO(m, ps, ps.board, stats);
  if (curO == null) return null;

  for (let iter = 0; iter < maxIters; iter++) {
    const mv = findBestSingleBoardMove(m, ps, { rejectedMoves: rejected, stats, boardStats, curO });
    if (!mv) break;

    const snap = snapshotBoardState(ps);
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
 * Competes the local search board (relocating swap) against the Stage E placement pipeline
 * (`applyStageEPlacementOnShadow`) using exact `O`, keeping the higher.
 */
function optimizeBoardStep(
  m,
  ps,
  {
    log = null,
    rejectedMoves = null,
    stats = null,
    boardStats = null,
    recorder = null,
    timings = null,
    allowStageECandidate = true,
  } = {},
) {
  const searchO = optimizeBoardByExactO(m, ps, { log, rejectedMoves, stats, boardStats, recorder });
  if (searchO == null || !allowStageECandidate) return searchO;

  const seT0 = Date.now();
  const { sm: seM, sps: sePs } = trackedFork(m, ps, stats);
  applyStageEPlacementOnShadow(seM, sePs);
  const seO = evalO(seM, sePs, sePs.board, stats);
  if (timings) timings.stageELayoutMs += Date.now() - seT0;
  if (seO == null || seO <= searchO) return searchO;

  const snap = snapshotBoardState(ps);
  const applyFn = () => applyTargetBoardLayout(ps, sePs.board).ok;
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
  return optimizeBoardByExactO(m, ps, { log, rejectedMoves, stats, boardStats, recorder });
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

function spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats = null, boardStats = null, recorder = null) {
  if (keepsLeftoverFunds(gd, sps)) return;
  for (let guard = 0; guard < MAX_LOOP_GUARD && (sps.funds ?? 0) >= 1; guard++) {
    useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps, { stats, boardStats, recorder }) });
    if (sps.offers?.length > 0) {
      pickOffersByExactO(sm, sps, { stats, boardStats, recorder });
      continue;
    }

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
  protectedUids,
  stats,
  boardStats,
  { recorder = null } = {},
) {
  const liquidable = findLiquidablePieces(sm, sps, { excludeUids: protectedUids, stats, boardStats });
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

function resolveStartPieceUid(sps, origUid, mergedIntoMap) {
  let uid = origUid;
  let merged = false;
  for (let hop = 0; hop < 8; hop++) {
    const loc = sps.find(uid);
    if (loc?.piece?.kind === 'chess') {
      return { uid, merged, piece: loc.piece };
    }
    const nextUid = mergedIntoMap?.get(uid);
    if (nextUid == null || nextUid === uid) break;
    uid = nextUid;
    merged = true;
  }
  return null;
}

/**
 * Step U2 Part B: builds a kept start-of-prep board map for any line's end state.
 * A start piece that merged into an elite is mapped to that elite on the same tile and facing.
 * Deduplicates by resolved uid (when 2+ copies merged into 1 elite, the extra slot stays free for Part C).
 */
function buildStartBoardPlan(sps, startBoardSnap, mergedIntoMap) {
  const gd = sps.gd;
  const deployMap = sps.deployMap();
  const target = new Map();
  const usedUids = new Set();
  const usedTiles = new Set();
  let mergedCount = 0;
  let soldMissing = 0;

  for (const e of startBoardSnap.board) {
    const resolved = resolveStartPieceUid(sps, e.uid, mergedIntoMap);
    if (!resolved) {
      soldMissing++;
      continue;
    }
    if (resolved.merged) mergedCount++;
    if (usedUids.has(resolved.uid)) continue;

    const cls = placeClass(sps, gd.chess(resolved.piece.id));
    const tiles = legalTiles(deployMap, cls);
    const origKey = tileKey(e.row, e.col);
    let chosenKey = null;
    if (!usedTiles.has(origKey) && tiles.some(([lr, lc]) => lr === e.row && lc === e.col)) {
      chosenKey = origKey;
    } else {
      let bestDist = Infinity;
      for (const [lr, lc] of tiles) {
        const k = tileKey(lr, lc);
        if (usedTiles.has(k)) continue;
        const d = Math.abs(lr - e.row) + Math.abs(lc - e.col);
        if (d < bestDist) {
          bestDist = d;
          chosenKey = k;
        }
      }
    }
    if (!chosenKey) continue;
    usedUids.add(resolved.uid);
    usedTiles.add(chosenKey);
    target.set(chosenKey, { ...resolved.piece, dir: e.dir });
  }

  if (target.size === 0) {
    return { ok: false, reason: 'no_start_pieces_remaining', target: null, mergedCount, soldMissing };
  }
  return { ok: true, reason: null, target, mergedCount, soldMissing };
}

function boardChessCount(ps) {
  let n = 0;
  for (const p of ps?.board?.values() || []) {
    if (p?.kind === 'chess') n++;
  }
  return n;
}

function earlyStopTicksFor(bestEval) {
  if (!bestEval?.killed) return null;
  const ticks = Number.isInteger(bestEval.ticks) && bestEval.ticks > 0
    ? bestEval.ticks
    : (Number.isFinite(bestEval.killTime) ? Math.ceil(bestEval.killTime * 30) : 0);
  // +1 tick so a candidate tying bestEval.killTime can still win on the activeLayers tie-breaker.
  return ticks > 0 ? ticks + 1 : null;
}

function compareCandidates(a, b) {
  const cmp = compareUv37Outcomes(a.eval, b.eval);
  if (cmp !== 0) return cmp;
  return b.actionsCount - a.actionsCount;
}

function syncCandidateSummary(cand) {
  if (!cand?.summary) return;
  cand.summary.killed = !!cand.eval.killed;
  cand.summary.killTime = Number.isFinite(cand.eval.killTime) ? cand.eval.killTime : null;
  cand.summary.earlyStopped = !!cand.eval.earlyStopped;
  cand.summary.notBetter = !!cand.eval.notBetter;
  cand.summary.earlyStopTicks = cand.eval.earlyStopTicks ?? null;
  cand.summary.ownBossDamage = Math.round(Number(cand.eval.ownBossDamage) || 0);
  cand.summary.activeLayers = Number(cand.eval.activeLayers) || 0;
  cand.summary.totalLayers = Number(cand.eval.totalLayers) || 0;
  cand.summary.actionsCount = cand.actionsCount;
  cand.summary.sig = cand.sig;
}

function combatFallbackDir(gd, chessRec, r, c, model) {
  const rRec = rangeRec(gd, chessRec);
  const laneTiles = model?.lead?.tiles;
  const laneSet = laneTiles?.length ? new Set(laneTiles.map(([lr, lc]) => tileKey(lr, lc))) : model?.index;
  if (!rRec || !laneSet?.size) return 'RIGHT';
  let bestDir = 'RIGHT';
  let bestHits = -1;
  for (const dir of PLAN_DIRS) {
    let hits = 0;
    for (const [tr, tc] of rangeTiles(rRec, r, c, dir)) {
      if (laneSet.has(tileKey(tr, tc))) hits++;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestDir = dir;
    }
  }
  return bestDir;
}

/**
 * Step U3 Part C: on a candidate whose deploy cap leaves free slots, greedily add hand pieces one at a time
 * using `dirsForFlags` (inferred combat facing for non-positional units, all 4 `PLAN_DIRS` for positional units)
 * and `placementEquivClass` dedup, stopping each trial deterministically at `bestSoFar` kill ticks (Part D).
 * Records millisecond split: `rehMs`, `evalOMs`, `otherMs` (Part H).
 */
export function fillFreeSlotsByUv37(cand, cdBudget, log, timings, { evalTarget = null } = {}) {
  const t0 = nowMs();
  const cm = cand?.sm;
  const cps = cand?.sps;
  if (!cm || !cps || !(cm.botRehearsal > 0) || cdBudget.used >= cdBudget.cap) return;
  const gd = gdOf(cm, cps);
  const deployCap = cps.deployCap ?? cps.deployLimit ?? 0;
  if (boardChessCount(cps) >= deployCap) return;

  const cdPartC = log.cdPolish.partC;
  const partCStats = { forks: 0, evalCalls: 0, evalMs: 0, evalDiag: log };
  let rehMs = 0;
  let lineTried = 0;
  let lineAccepted = 0;
  let lineEarlyStopped = 0;
  let curEval = evalTarget || cand.eval;

  const model = fieldModel(cm, cps, true);
  while (boardChessCount(cps) < deployCap && cdBudget.used < cdBudget.cap) {
    const deployMap = cps.deployMap();
    const hasGlobalSameRowRef = Array.isArray(cps?.refs) && cps.refs.some((ref) => (
      ref?.key === 'global_special_choice_prep_finish_same_row_at_least'
      || String(ref?.key || '').includes('same_row')
    ));
    const rawBoardEntries = [...cps.board.entries()].filter(([, p]) => p?.kind === 'chess');
    const flagsByUid = new Map();
    for (const [, p] of rawBoardEntries) flagsByUid.set(p.uid, prepEndFlagsOf(gd, p.id));
    const addBaseCtx = buildBoardBaseContext(rawBoardEntries, flagsByUid, -1, hasGlobalSameRowRef);

    const seenHand = new Set();
    const trials = [];
    for (const h of cps.hand || []) {
      if (!h || h.kind !== 'chess') continue;
      const sig = `${h.id}|${(h.items || []).map((it) => it.id).join('+')}`;
      if (seenHand.has(sig)) continue;
      seenHand.add(sig);
      const chessRec = gd.chess(h.id);
      if (!chessRec) continue;
      const cls = placeClass(cps, chessRec);
      const freeTiles = legalTiles(deployMap, cls).filter(([r, c]) => !cps.board.has(tileKey(r, c)));
      if (!freeTiles.length) continue;

      const hFlags = prepEndFlagsOf(gd, h.id);
      const tierScore = (gd.tierOf(h.id) || 1) + (gd.isGolden(h.id) ? 2 : 0) + (h.items?.length || 0);
      const seenClass = new Set();
      const bestByDir = new Map();
      for (const [r, c] of freeTiles) {
        const key = tileKey(r, c);
        const fallbackDir = combatFallbackDir(gd, chessRec, r, c, model);
        const hDirs = dirsForFlags(hFlags, fallbackDir);
        for (const dir of hDirs) {
          const clsKey = `${dir}|${placementEquivClass(cps.board, null, addBaseCtx, hFlags, r, c, dir, key)}`;
          if (seenClass.has(clsKey)) continue;
          seenClass.add(clsKey);
          const trial = new Map(cps.board);
          trial.set(key, { ...h, dir });
          const o = evalO(cm, cps, trial, partCStats) ?? -Infinity;
          const prev = bestByDir.get(dir);
          if (!prev || o > prev.o) {
            bestByDir.set(dir, { piece: h, r, c, key, dir, o, trial, tierScore });
          }
        }
      }
      for (const entry of bestByDir.values()) trials.push(entry);
    }
    if (!trials.length) break;

    trials.sort((a, b) => (b.o - a.o) || (b.tierScore - a.tierScore) || (a.piece.uid - b.piece.uid));
    const remaining = cdBudget.cap - cdBudget.used;
    const toTry = trials.slice(0, Math.min(remaining, trials.length));

    let bestPick = null;
    for (const tCand of toTry) {
      cdBudget.used++;
      lineTried++;
      cdPartC.tried++;
      const maxTicks = earlyStopTicksFor(bestPick ? bestPick.ev : curEval);
      const rT0 = nowMs();
      const ev = rehearsePrtsBossWithPrepEnd(cm, cps, tCand.trial, { maxTicks });
      rehMs += nowMs() - rT0;
      if (ev.earlyStopped) {
        lineEarlyStopped++;
        cdPartC.earlyStopped++;
      }
      if (compareUv37Outcomes(ev, curEval) > 0 && (!bestPick || compareUv37Outcomes(ev, bestPick.ev) > 0)) {
        bestPick = { cand: tCand, ev };
      }
    }
    if (!bestPick) break;

    const rec = attachTapeRecorder(cps);
    const ok = rec.atomic('fill_free_slot', () => (
      tryAction(() => cps.move(bestPick.cand.piece.uid, { area: 'board', row: bestPick.cand.r, col: bestPick.cand.c }, bestPick.cand.dir))
    ));
    rec.setRecording(false);
    if (!ok) break;

    curEval = bestPick.ev;
    cand.eval = bestPick.ev;
    cand.tape = rec.tape.length > 0 ? [...cand.tape, ...rec.tape] : cand.tape;
    cand.actionsCount = cand.tape.length;
    cand.sig = cheapStateSig(cps);
    syncCandidateSummary(cand);
    lineAccepted++;
    cdPartC.accepted++;
  }

  const dt = nowMs() - t0;
  const evalOMs = partCStats.evalMs;
  const otherMs = Math.max(0, dt - rehMs - evalOMs);
  cdPartC.ms = roundMs(cdPartC.ms + dt);
  cdPartC.rehMs = roundMs(cdPartC.rehMs + rehMs);
  cdPartC.evalOMs = roundMs(cdPartC.evalOMs + evalOMs);
  cdPartC.otherMs = roundMs(cdPartC.otherMs + otherMs);
  timings.partCMs = roundMs(timings.partCMs + dt);
  log.cdPolish.budgetUsed = cdBudget.used;
  if (lineTried > 0 || lineAccepted > 0) {
    cdPartC.byLine.push({
      line: cand.line,
      board: cand.board,
      tried: lineTried,
      accepted: lineAccepted,
      earlyStopped: lineEarlyStopped,
      ms: roundMs(dt),
      rehMs: roundMs(rehMs),
      evalOMs: roundMs(evalOMs),
      otherMs: roundMs(otherMs),
    });
  }
}

function evaluateCandidateEndState(
  candSm,
  candSps,
  line,
  boardKind,
  tape,
  log,
  timings,
  { maxTicks = null, extraMeta = null } = {},
) {
  const rehT0 = nowMs();
  const ev = rehearsePrtsBossWithPrepEnd(candSm, candSps, candSps.board, { maxTicks });
  timings.rehearsalMs = roundMs(timings.rehearsalMs + (nowMs() - rehT0));
  const sig = cheapStateSig(candSps);
  const summary = {
    line,
    board: boardKind,
    killed: !!ev.killed,
    killTime: Number.isFinite(ev.killTime) ? ev.killTime : null,
    earlyStopped: !!ev.earlyStopped,
    notBetter: !!ev.notBetter,
    earlyStopTicks: ev.earlyStopTicks ?? null,
    ownBossDamage: Math.round(Number(ev.ownBossDamage) || 0),
    activeLayers: Number(ev.activeLayers) || 0,
    totalLayers: Number(ev.totalLayers) || 0,
    funds: Number(ev.funds) || 0,
    ticks: ev.ticks ?? 0,
    ms: ev.ms ?? 0,
    actionsCount: tape.length,
    sig,
    chosen: false,
    ...(extraMeta || {}),
  };
  log.candidates.push(summary);
  return {
    line,
    board: boardKind,
    sm: candSm,
    sps: candSps,
    eval: ev,
    sig,
    tape,
    actionsCount: tape.length,
    summary,
  };
}

function buildBoardCandidatesForLine(
  lineSm,
  lineSps,
  line,
  lineTape,
  protectedUids,
  startBoardSnap,
  mergedIntoMap,
  stats,
  timings,
  log,
  bestTracker,
) {
  const out = [];
  const evalAndTrack = (cSm, cSps, boardKind, tape, extraMeta = null) => {
    const maxTicks = earlyStopTicksFor(bestTracker?.eval);
    const cand = evaluateCandidateEndState(cSm, cSps, line, boardKind, tape, log, timings, { maxTicks, extraMeta });
    if (bestTracker && (!bestTracker.eval || compareUv37Outcomes(cand.eval, bestTracker.eval) > 0)) {
      bestTracker.eval = cand.eval;
    }
    return cand;
  };

  // 1) Line's own final board.
  let ownTape = lineTape;
  let ownSm = lineSm;
  let ownSps = lineSps;
  if (!ownSps.tempEmpty) {
    const { sm: tm, sps: tps } = trackedFork(lineSm, lineSps, stats);
    const rec = attachTapeRecorder(tps, { protectedUids, parentMergedInto: mergedIntoMap });
    tryAction(() => tps.resolveTemp());
    rec.setRecording(false);
    ownSm = tm;
    ownSps = tps;
    ownTape = rec.tape.length > 0 ? [...lineTape, ...rec.tape] : lineTape;
  }
  out.push(evalAndTrack(ownSm, ownSps, 'line_final', ownTape));

  // 2) Stage E placement for this line's end state.
  {
    const seT0 = Date.now();
    const { sm: seScratchM, sps: seScratchPs } = trackedFork(lineSm, lineSps, stats);
    applyStageEPlacementOnShadow(seScratchM, seScratchPs);
    timings.stageELayoutMs += Date.now() - seT0;

    const { sm: cm, sps: cps } = trackedFork(lineSm, lineSps, stats);
    const rec = attachTapeRecorder(cps, { protectedUids, parentMergedInto: mergedIntoMap });
    const applied = rec.atomic('board_layout', () => applyTargetBoardLayout(cps, seScratchPs.board));
    if (applied.ok && !cps.tempEmpty) tryAction(() => cps.resolveTemp());
    rec.setRecording(false);
    if (applied.ok) {
      const fullTape = rec.tape.length > 0 ? [...lineTape, ...rec.tape] : lineTape;
      out.push(evalAndTrack(cm, cps, 'stage_e', fullTape));
    } else {
      log.droppedCandidates.push({ line, board: 'stage_e', reason: applied.reason || 'stage_e_layout_failed' });
    }
  }

  // 3) Step U3 Part B: kept start-of-prep board (no Part C rehearsals yet — only winner / #2 get budget).
  const startPlan = buildStartBoardPlan(lineSps, startBoardSnap, mergedIntoMap);
  if (!startPlan.ok) {
    log.droppedCandidates.push({ line, board: 'start_board', reason: startPlan.reason || 'start_board_unavailable' });
  } else {
    const { sm: cm, sps: cps } = trackedFork(lineSm, lineSps, stats);
    const rec = attachTapeRecorder(cps, { protectedUids, parentMergedInto: mergedIntoMap });
    const applied = rec.atomic('board_layout', () => applyTargetBoardLayout(cps, startPlan.target));
    if (applied.ok && !cps.tempEmpty) tryAction(() => cps.resolveTemp());
    rec.setRecording(false);
    if (applied.ok) {
      const fullTape = rec.tape.length > 0 ? [...lineTape, ...rec.tape] : lineTape;
      out.push(evalAndTrack(cm, cps, 'start_board', fullTape, {
        mergedStartPieces: startPlan.mergedCount,
        soldStartPieces: startPlan.soldMissing,
      }));
    } else {
      log.droppedCandidates.push({ line, board: 'start_board', reason: applied.reason || 'start_board_layout_failed' });
    }
  }

  return out;
}

const PART_D_KIND_PRIORITY = { add: 4, swap: 3, board_tile_swap: 2, reposition: 1 };

function movePowerDelta(gd, mv) {
  const scorePiece = (p) => {
    if (!p) return 0;
    return (gd.tierOf(p.id) || 1) + (gd.isGolden(p.id) ? 2 : 0) + (p.items?.length || 0);
  };
  if (mv.kind === 'add') return scorePiece(mv.incoming);
  if (mv.kind === 'swap') return scorePiece(mv.incoming) - scorePiece(mv.outPiece);
  return 0;
}

/**
 * Step U3 Part D & H: run judge-scored single board moves (existing generator + equivalence classes) on a candidate,
 * stopping each trial deterministically at `bestSoFar` kill ticks and splitting ms into `rehMs`, `evalOMs`, `otherMs`.
 */
function polishWinnerByUv37(winner, cdBudget, log, boardStats, timings, { evalTarget = null } = {}) {
  const t0 = nowMs();
  const wsm = winner?.sm;
  const wsps = winner?.sps;
  if (!wsm || !wsps || !(wsm.botRehearsal > 0) || cdBudget.used >= cdBudget.cap) return;

  const gd = gdOf(wsm, wsps);
  const stats = { forks: 0, evalCalls: 0, evalMs: 0, evalDiag: log };
  const rejected = new Set();
  const cdPartD = log.cdPolish.partD;
  let rehMs = 0;
  let curEval = evalTarget || winner.eval;

  while (cdBudget.used < cdBudget.cap) {
    const { baseO, moves } = collectSingleBoardMoveCandidates(wsm, wsps, { rejectedMoves: rejected, stats, boardStats });
    cdPartD.iterations++;
    cdPartD.generated += moves.length;
    if (!moves.length) break;

    const remaining = cdBudget.cap - cdBudget.used;
    const iterCap = Math.min(remaining, MAX_PART_D_PER_ITER);
    let selected;
    if (moves.length <= iterCap) {
      selected = moves;
    } else {
      const oRaising = [];
      const other = [];
      for (const mv of moves) {
        if (baseO != null && mv.oAfter > baseO) oRaising.push(mv);
        else other.push(mv);
      }
      oRaising.sort((a, b) => (b.oAfter - a.oAfter) || ((PART_D_KIND_PRIORITY[b.kind] || 0) - (PART_D_KIND_PRIORITY[a.kind] || 0)));
      other.sort((a, b) => (
        (movePowerDelta(gd, b) - movePowerDelta(gd, a))
        || ((PART_D_KIND_PRIORITY[b.kind] || 0) - (PART_D_KIND_PRIORITY[a.kind] || 0))
        || (b.oAfter - a.oAfter)
      ));
      const raiseQuota = Math.min(oRaising.length, Math.ceil(iterCap / 2));
      const otherQuota = Math.min(other.length, iterCap - raiseQuota);
      selected = [...oRaising.slice(0, raiseQuota), ...other.slice(0, otherQuota)];
      if (selected.length < iterCap && raiseQuota < oRaising.length) {
        selected.push(...oRaising.slice(raiseQuota, raiseQuota + (iterCap - selected.length)));
      }
    }

    let best = null;
    for (const mv of selected) {
      cdBudget.used++;
      cdPartD.tried++;
      const maxTicks = earlyStopTicksFor(best ? best.ev : curEval);
      const rT0 = nowMs();
      const ev = rehearsePrtsBossWithPrepEnd(wsm, wsps, mv.trial, { maxTicks });
      rehMs += nowMs() - rT0;
      if (ev.earlyStopped) cdPartD.earlyStopped++;
      if (compareUv37Outcomes(ev, curEval) > 0 && (!best || compareUv37Outcomes(ev, best.ev) > 0)) {
        best = { mv, ev };
      }
    }
    if (!best) break;

    const snap = snapshotBoardState(wsps);
    const rec = attachTapeRecorder(wsps);
    const ok = executeBoardMove(wsps, best.mv, rec);
    rec.setRecording(false);
    if (!ok) {
      restoreBoardState(wsps, snap);
      rejected.add(best.mv.rejKey);
      continue;
    }

    curEval = best.ev;
    winner.eval = best.ev;
    winner.tape = rec.tape.length > 0 ? [...winner.tape, ...rec.tape] : winner.tape;
    winner.actionsCount = winner.tape.length;
    winner.sig = cheapStateSig(wsps);
    cdPartD.accepted++;
  }

  const dt = nowMs() - t0;
  const evalOMs = stats.evalMs;
  const otherMs = Math.max(0, dt - rehMs - evalOMs);
  cdPartD.ms = roundMs(cdPartD.ms + dt);
  cdPartD.rehMs = roundMs(cdPartD.rehMs + rehMs);
  cdPartD.evalOMs = roundMs(cdPartD.evalOMs + evalOMs);
  cdPartD.otherMs = roundMs(cdPartD.otherMs + otherMs);
  timings.partDMs = roundMs(timings.partDMs + dt);
  log.cdPolish.budgetUsed = cdBudget.used;
  syncCandidateSummary(winner);
}

function runEconomyLine(
  m,
  ps,
  gd,
  line,
  refPrice,
  protectedUids,
  startState,
  liqState,
  boardStats,
  timings,
  evalDiag,
  { runFollowThrough = null } = {},
) {
  const t0 = Date.now();
  const stats = { forks: 0, evalCalls: 0, evalDiag };
  const useSource = line === 'G0+liq' ? liqState : startState;
  const { sm, sps } = trackedFork(useSource.sm, useSource.sps, stats);
  const recorder = attachTapeRecorder(sps, {
    protectedUids,
    parentMergedInto: useSource.mergedInto,
    onMergeRepair: createMergeRepair(sm, stats, boardStats, timings),
  });

  if (line !== 'G0+keepStart') {
    runStageEGenerator(sm, sps, gd, refPrice, protectedUids, stats, boardStats, { recorder });
  } else {
    // Step U3 Part A: run follow-through on the G0+keepStart copy (start-of-prep board pieces remain protected).
    if (typeof runFollowThrough === 'function') runFollowThrough(sm, sps);
    // Do not call liquidateHiddenRoundDeadPieces when protecting start-of-prep board pieces from sale.
    const safeOffers = () => safeStageETakeOffers(sm, sps, { stats, boardStats, recorder });
    useImmediateConsumables(sm, sps, { takeOffers: safeOffers });
    safeOffers();
    drainStageEInfinite(sm, sps, STAGE_E_INF_MAIN_MAX, safeOffers);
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
    if ((sps.funds ?? 0) >= 2) {
      drainStageEInfinite(sm, sps, STAGE_E_INF_SPEND_MAX, safeOffers);
    }
    prtsBossItemHunt(sm, sps, {
      sellBench: false,
      maxRefreshes: STAGE_E_HIDDEN_REFRESHES,
      checkRefresh: null,
      takeOffers: safeOffers,
    });
    spendRemainingToZero(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder);
  }

  finalizeGeneratorTail(sm, sps, gd, refPrice, protectedUids, stats, boardStats, recorder, timings);
  recorder.setRecording(false);

  const finalEval = evalPrtsPrepEndExact(sm, sps, sps.board);
  stats.evalCalls++;
  if (!finalEval || finalEval.cannotBuild) {
    recordEvalBuildFailure(evalDiag, finalEval?.reason || 'final_null');
  }
  const finalO = (finalEval && !finalEval.cannotBuild) ? finalEval.activeLayers : null;
  const tape = useSource.tape.length > 0 ? [...useSource.tape, ...recorder.tape] : recorder.tape;
  const ms = Date.now() - t0;
  timings.genMs += ms;

  return {
    line,
    sm,
    sps,
    tape,
    mergedInto: recorder.mergedInto,
    stats,
    stat: {
      id: line,
      genId: line,
      liquidateFirst: line === 'G0+liq',
      ms,
      forks: stats.forks,
      evalCalls: stats.evalCalls,
      finalO,
      finalFunds: sps.funds ?? 0,
      actionsCount: tape.length,
    },
  };
}

/**
 * Step U3 Part B: pick FIRST across all candidates, then spend the shared 40-rehearsal cap in strict order:
 *   1. Part C (free slots) on the winner if its board has any.
 *   2. Part D (judge-scored single board moves) on the winner.
 *   3. Only remaining budget goes to the #2 candidate if it is a kept-board (`start_board`) candidate,
 *      re-picking if #2 overtakes #1. Zero rehearsals spent on any candidate below #2.
 */
function selectAndPolishWinner(candidates, cdBudget, log, boardStats, timings) {
  const ranked = candidates.slice().sort((a, b) => -compareCandidates(a, b));
  let winner = ranked[0];
  const second = ranked[1] || null;
  const prePolishEvalByCand = new Map();
  prePolishEvalByCand.set(winner, serializeEval(winner.eval));
  if (second) prePolishEvalByCand.set(second, serializeEval(second.eval));

  fillFreeSlotsByUv37(winner, cdBudget, log, timings, { evalTarget: winner.eval });
  polishWinnerByUv37(winner, cdBudget, log, boardStats, timings, { evalTarget: winner.eval });

  if (second && second.board === 'start_board' && cdBudget.used < cdBudget.cap) {
    const usedBefore = cdBudget.used;
    let baseTarget = second.eval.earlyStopped ? winner.eval : second.eval;
    fillFreeSlotsByUv37(second, cdBudget, log, timings, { evalTarget: baseTarget });
    baseTarget = second.eval.earlyStopped ? winner.eval : second.eval;
    polishWinnerByUv37(second, cdBudget, log, boardStats, timings, { evalTarget: baseTarget });
    const overtook = compareCandidates(second, winner) > 0;
    log.cdPolish.secondCandidate = {
      line: second.line,
      board: second.board,
      budgetSpent: cdBudget.used - usedBefore,
      overtook,
    };
    if (overtook) winner = second;
  }

  winner.summary.chosen = true;
  log.noRehearsal = log.noRehearsal || candidates.some((c) => !!c.eval?.noRehearsal);
  log.chosenPlan = `${winner.line}:${winner.board}`;
  log.chosenLine = winner.line;
  log.chosenBoard = winner.board;
  log.chosenO = winner.eval.activeLayers;
  log.chosenEvalBeforePolish = prePolishEvalByCand.get(winner) ?? serializeEval(winner.eval);
  log.chosenEval = serializeEval(winner.eval);
  log.chosenSig = winner.sig;
  return winner;
}

function chooseBestUv37Plan(m, ps, gd, log, passNum = 1, { runFollowThrough = null } = {}) {
  const refPrice = gd.refreshPrice || 1;
  const boardStats = log.boardOptStats;
  const timings = log.timingsMs;
  const cdBudget = { used: log.cdPolish.budgetUsed || 0, cap: MAX_CD_REHEARSALS };

  const startBoardSnap = snapshotBoardState(ps);
  const startBoardUids = new Set(startBoardSnap.board.map((e) => e.uid));
  const candidates = [];
  const bestTracker = { eval: null };

  // Part F (U1): untouched start-of-prep board ("do nothing but end the prep").
  {
    const uStats = { forks: 0, evalCalls: 0, evalDiag: log };
    const { sm: uSm, sps: uSps } = trackedFork(m, ps, uStats);
    const uRec = attachTapeRecorder(uSps);
    if (!uSps.tempEmpty) tryAction(() => uSps.resolveTemp());
    uRec.setRecording(false);
    const untouchedCand = evaluateCandidateEndState(uSm, uSps, 'untouched', 'start_board', uRec.tape, log, timings);
    bestTracker.eval = untouchedCand.eval;
    if (passNum === 1) {
      log.startBoardEval = serializeEval(untouchedCand.eval);
    }
    candidates.push(untouchedCand);
  }

  // Shared base board optimization for G0 / G0+liq (runs follow-through first on the copy per U3 Part A).
  const baseT0 = Date.now();
  const baseStats = { forks: 0, evalCalls: 0, evalDiag: log };
  const { sm: baseSm, sps: baseSps } = trackedFork(m, ps, baseStats);
  const baseRecorder = attachTapeRecorder(baseSps, {
    onMergeRepair: createMergeRepair(baseSm, baseStats, boardStats, timings),
  });
  if (typeof runFollowThrough === 'function') runFollowThrough(baseSm, baseSps);
  const baseOptO = optimizeBoardStep(baseSm, baseSps, {
    stats: baseStats,
    boardStats,
    recorder: baseRecorder,
    timings,
    allowStageECandidate: true,
  });
  baseRecorder.setRecording(false);
  timings.baseOptMs += Date.now() - baseT0;
  if (passNum === 1) {
    log.baseOptO = baseOptO;
    log.firstPricedO = baseOptO;
  }
  const baseState = { sm: baseSm, sps: baseSps, tape: baseRecorder.tape, mergedInto: baseRecorder.mergedInto };

  // Liquidation prefix for G0+liq.
  const liqT0 = Date.now();
  const liqStats = { forks: 0, evalCalls: 0, evalDiag: log };
  const { sm: liqSm, sps: liqSps } = trackedFork(baseSm, baseSps, liqStats);
  const liqRecorder = attachTapeRecorder(liqSps, {
    parentMergedInto: baseRecorder.mergedInto,
    onMergeRepair: createMergeRepair(liqSm, liqStats, boardStats, timings),
  });
  runLiquidationPhase(liqSm, liqSps, null, liqStats, boardStats, { recorder: liqRecorder });
  liqRecorder.setRecording(false);
  timings.liqMs += Date.now() - liqT0;
  const hasLiquidation = liqRecorder.tape.length > 0;
  const liqState = hasLiquidation
    ? { sm: liqSm, sps: liqSps, tape: [...baseState.tape, ...liqRecorder.tape], mergedInto: liqRecorder.mergedInto }
    : null;

  // Protected start-of-prep board state for G0+keepStart.
  const keepStartBase = { sm: m, sps: ps, tape: [], mergedInto: null };
  const lines = [
    { id: 'G0', source: baseState, protectedUids: null },
    ...(hasLiquidation ? [{ id: 'G0+liq', source: liqState, protectedUids: null }] : []),
    { id: 'G0+keepStart', source: keepStartBase, protectedUids: startBoardUids },
  ];

  let g0O = null;
  for (const cfg of lines) {
    const lineRes = runEconomyLine(
      m,
      ps,
      gd,
      cfg.id,
      refPrice,
      cfg.protectedUids,
      cfg.source,
      liqState,
      boardStats,
      timings,
      log,
      { runFollowThrough },
    );
    log.generatorStats.push(lineRes.stat);
    if (lineRes.stat.finalO != null && (g0O == null || lineRes.stat.finalO > g0O)) g0O = lineRes.stat.finalO;
    const built = buildBoardCandidatesForLine(
      lineRes.sm,
      lineRes.sps,
      cfg.id,
      lineRes.tape,
      cfg.protectedUids,
      startBoardSnap,
      lineRes.mergedInto,
      lineRes.stats,
      timings,
      log,
      bestTracker,
    );
    for (const c of built) candidates.push(c);
  }

  log.g0O = g0O;
  return selectAndPolishWinner(candidates, cdBudget, log, boardStats, timings);
}

/**
 * Step U2/U3 Part F: choose between untouched start board and the non-hyper R15 path run through the live hook sequence
 * on a disposable shadow copy, with early stop and strict budget ordering.
 */
function chooseBestNonHyperUv37Plan(m, ps, gd, log, runLegacyPath, passNum = 1) {
  const boardStats = log.boardOptStats;
  const timings = log.timingsMs;
  const cdBudget = { used: log.cdPolish.budgetUsed || 0, cap: MAX_CD_REHEARSALS };
  const stats = { forks: 0, evalCalls: 0, evalDiag: log };
  const candidates = [];
  const bestTracker = { eval: null };

  // 1) Untouched start-of-prep board.
  {
    const { sm: uSm, sps: uSps } = trackedFork(m, ps, stats);
    const uRec = attachTapeRecorder(uSps);
    if (!uSps.tempEmpty) tryAction(() => uSps.resolveTemp());
    uRec.setRecording(false);
    const untouchedCand = evaluateCandidateEndState(uSm, uSps, 'untouched', 'start_board', uRec.tape, log, timings);
    bestTracker.eval = untouchedCand.eval;
    if (passNum === 1) {
      log.startBoardEval = serializeEval(untouchedCand.eval);
    }
    candidates.push(untouchedCand);
  }

  // 2) Non-hyper R15 path executed on a disposable shadow copy.
  if (typeof runLegacyPath === 'function') {
    const genT0 = Date.now();
    const { sm: lSm, sps: lSps } = trackedFork(m, ps, stats);
    const lRec = attachTapeRecorder(lSps);
    runLegacyPath(lSm, lSps);
    if (!lSps.tempEmpty) tryAction(() => lSps.resolveTemp());
    lRec.setRecording(false);
    timings.genMs += Date.now() - genT0;
    const maxTicks = earlyStopTicksFor(bestTracker.eval);
    const legacyCand = evaluateCandidateEndState(lSm, lSps, 'legacy_r15', 'line_final', lRec.tape, log, timings, { maxTicks });
    candidates.push(legacyCand);
  }

  return selectAndPolishWinner(candidates, cdBudget, log, boardStats, timings);
}

export function* replayWinnerTapeSteps(m, ps, winner, log, { faultAtStep = null } = {}) {
  for (let i = 0; i < winner.tape.length; i++) {
    if (faultAtStep === i) {
      const reason = 'injected_fault';
      log.planMismatches.push({ step: i, reason, op: winner.tape[i]?.kind || winner.tape[i]?.op });
      return { ok: false, failedStep: i, reason };
    }
    const step = winner.tape[i];

    if (step.atomic) {
      const ops = step.ops || [];
      if (!ops.length) continue;
      const oBefore = evalO(m, ps);
      for (let j = 0; j < ops.length; j++) {
        const sub = ops[j];
        const fn = ps[sub.op];
        if (typeof fn !== 'function') continue;
        const res = fn.apply(ps, sub.args);
        if (res?.error || res?.ok === false) {
          const reason = res?.error || `${sub.op}_failed`;
          log.planMismatches.push({ step: i, subStep: j, reason, op: `${step.kind}:${sub.op}` });
          return { ok: false, failedStep: i, reason };
        }
      }
      log.moves.push({ op: step.kind, oBefore, oAfter: evalO(m, ps) });
      if (cheapStateSig(ps) !== step.sigAfter) {
        const reason = 'sig_mismatch';
        const actual = cheapStateSig(ps);
        log.planMismatches.push({
          step: i,
          reason,
          op: step.kind,
          expected: step.sigAfter,
          actual,
          diffFields: diffStateSigFields(step.sigAfter, actual),
        });
        return { ok: false, failedStep: i, reason };
      }
      yield;
      continue;
    }

    const { op, args } = step;
    if (op === 'sell') {
      const uid = args[0];
      const loc = ps.find(uid);
      if (!loc) {
        const reason = 'missing_sell_uid';
        log.planMismatches.push({ step: i, reason, op, uid });
        return { ok: false, failedStep: i, reason };
      }
      const items = (loc.piece?.items || []).map((it) => it.id);
      const oBefore = evalO(m, ps);
      const res = ps.sell(...args);
      if (res?.error || res?.ok === false) {
        const reason = res?.error || 'sell_failed';
        log.planMismatches.push({ step: i, reason, op, uid });
        return { ok: false, failedStep: i, reason };
      }
      let lastSig = step.sigAfter;
      while (items.length > 0 && i + 1 < winner.tape.length && !winner.tape[i + 1].atomic && winner.tape[i + 1].op === 'equip') {
        const eqStep = winner.tape[i + 1];
        const eqRes = ps.equip(...eqStep.args);
        if (eqRes?.error || eqRes?.ok === false) break;
        lastSig = eqStep.sigAfter;
        i++;
      }
      log.moves.push({
        op: items.length > 0 ? 'sell_and_reequip' : 'sell',
        id: loc.piece?.id ?? null,
        ...(items.length > 0 ? { items } : {}),
        oBefore,
        oAfter: evalO(m, ps),
      });
      if (cheapStateSig(ps) !== lastSig) {
        const reason = 'sig_mismatch';
        const actual = cheapStateSig(ps);
        log.planMismatches.push({
          step: i,
          reason,
          op,
          expected: lastSig,
          actual,
          diffFields: diffStateSigFields(lastSig, actual),
        });
        return { ok: false, failedStep: i, reason };
      }
      yield;
      continue;
    }

    const oBefore = evalO(m, ps);
    const fn = ps[op];
    if (typeof fn !== 'function') continue;
    const res = fn.apply(ps, args);
    if (res?.error || res?.ok === false) {
      const reason = res?.error || `${op}_failed`;
      log.planMismatches.push({ step: i, reason, op });
      return { ok: false, failedStep: i, reason };
    }
    log.moves.push({ op, oBefore, oAfter: evalO(m, ps) });
    if (cheapStateSig(ps) !== step.sigAfter) {
      const reason = 'sig_mismatch';
      const actual = cheapStateSig(ps);
      log.planMismatches.push({
        step: i,
        reason,
        op,
        expected: step.sigAfter,
        actual,
        diffFields: diffStateSigFields(step.sigAfter, actual),
      });
      return { ok: false, failedStep: i, reason };
    }
    yield;
  }

  return { ok: true, failedStep: null, reason: null };
}

/**
 * Step U2 Part E: runs up to 2 passes. If pass 1 replay stops early or ends on a mismatched signature,
 * pass 2 re-judges from the current live state without marking pass 1 completed.
 * An unjudged / twice-failed state is NEVER marked `completed = true`.
 */
function* executeJudgedLastPrepSteps(m, ps, gd, log, seatMode, choosePlanFn, opts = {}) {
  log.seatMode = seatMode;
  log.noRehearsal = !(m.botRehearsal > 0);
  const faults = Array.isArray(opts._testFaultAtSteps)
    ? opts._testFaultAtSteps
    : (opts._testFaultAtStep != null ? [opts._testFaultAtStep] : []);

  for (let pass = 1; pass <= 2; pass++) {
    log.passes++;
    const winner = choosePlanFn(m, ps, gd, log, pass);
    const replayT0 = Date.now();
    const res = yield* replayWinnerTapeSteps(m, ps, winner, log, { faultAtStep: faults[pass - 1] ?? null });
    log.timingsMs.replayMs += Date.now() - replayT0;

    const realisedSig = cheapStateSig(ps);
    const sigMatched = realisedSig === winner.sig;
    const matched = res.ok && sigMatched;
    log.passHistory.push({
      pass,
      seatMode,
      chosenPlan: `${winner.line}:${winner.board}`,
      chosenSig: winner.sig,
      realisedSig,
      replayedOk: res.ok,
      sigMatched,
      diffFields: sigMatched ? [] : diffStateSigFields(winner.sig, realisedSig),
      failedStep: res.failedStep,
      failReason: res.reason ?? (!matched ? 'final_sig_mismatch' : null),
    });

    if (matched) {
      log.realisedSigAfterSearch = realisedSig;
      log.completed = true;
      return;
    }
    // Pass 1 failed: do not mark completed; re-judge once from the current live state.
  }

  log.realisedSigAfterSearch = cheapStateSig(ps);
  log.completed = false;
}

/**
 * Step U1/U2 (UV37): hyper seat last prep — evaluate end states with gained stacks via boss rehearsal,
 * choose with compareUv37Outcomes, polish with Parts C/D (40-rehearsal cap), and replay with Part E safety.
 */
export function* runPrtsLastPrepSearchSteps(m, ps, { runFollowThrough = null, ...opts } = {}) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  if (log.completed) return;

  try {
    yield* executeJudgedLastPrepSteps(
      m,
      ps,
      gd,
      log,
      'hyper',
      (mm, pps, ggd, llog, pass) => chooseBestUv37Plan(mm, pps, ggd, llog, pass, { runFollowThrough }),
      opts,
    );
  } finally {
    log.timingsMs.boardOptMs = log.boardOptStats?.totalMs ?? 0;
    log.elapsedMs += Date.now() - t0;
  }
}

/**
 * Step U2 Part F (UV37): non-hyper PRTS seat last prep — compares untouched start board against
 * the existing non-hyper R15 path run on a shadow copy, polishes the winner (Part D), and replays with Part E safety.
 */
export function* runPrtsNonHyperLastPrepSteps(m, ps, { runLegacyPath = null, ...opts } = {}) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  if (log.completed) return;

  try {
    yield* executeJudgedLastPrepSteps(
      m,
      ps,
      gd,
      log,
      'non_hyper',
      (mm, pps, ggd, llog, pass) => chooseBestNonHyperUv37Plan(mm, pps, ggd, llog, runLegacyPath, pass),
      opts,
    );
  } finally {
    log.timingsMs.boardOptMs = log.boardOptStats?.totalMs ?? 0;
    log.elapsedMs += Date.now() - t0;
  }
}

/**
 * Direct board/item polish helper (used by unit tests and non-U1 direct callers).
 */
export function finishPrtsLastPrepBoardAndItems(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  const refPrice = gd.refreshPrice || 1;
  const boardStats = log.boardOptStats;
  const timings = log.timingsMs;

  try {
    for (let pass = 0; pass < MAX_TAIL_PASSES; pass++) {
      equipLastPrepByExactO(m, ps, { log, equipZeroGain: true, boardStats });
      reclaimBenchedItemsByExactO(m, ps, { log });
      optimizeBoardStep(m, ps, { log, boardStats, timings, allowStageECandidate: true });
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
