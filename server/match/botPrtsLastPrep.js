// server/match/botPrtsLastPrep.js — Exact shadow-search Last-Prep Maximizer (Spec v2 Step 1) for PRTS Hyper seats.
// Single objective: O(state) = evalPrtsPrepEndExact(m, ps, board).activeLayers.
// Zero priority ladders, zero price-threshold rules, zero guessed weights.
// Pure ESM, strictly P1-pure (zero hardcoded operator, item, bond, or band IDs; zero round-number literals).

import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { freeSlot, legalTiles } from './board.js';
import { createRehearsalSteps, LayoutPlan, runSteps } from './bot.js';
import { hasFreeEquipSlot, useImmediateConsumables } from './botPrtsItems.js';
import { gdOf, tryAction } from './botPrtsMacro.js';
import { applyHyperMultiplierRig, evalPrtsPrepEndExact, evalPrtsPrepEndWithOptionalRig } from './botPrtsPlacement.js';
import { forkShadow } from './botPrtsPlanner.js';
import { isLastPrep } from './botPrtsValue.js';
import { outcomeKeys } from '../sim/rehearsal.js';

// Spend-converter trigger divisor from official garrison rules (Spec v2 §1: O with spent + 3 minus O, divided by 3).
const SPEND_TRIGGER_DIVISOR = 3;
// Existing foresight refresh-depth cap (Spec v2 §2.2: D capped at 12).
const MAX_FORESIGHT_DEPTH = 12;
// Boss rehearsal compares exactly 2 candidates: current board vs proposed board (Spec v2 §6).
const BOSS_CHECK_CANDIDATES = 2;
// Safety bound on real actions executed in one last-prep call.
const MAX_LAST_PREP_ACTIONS = 450;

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

function evalO(m, ps, board = ps?.board) {
  return evalPrtsPrepEndExact(m, ps, board)?.activeLayers ?? 0;
}

function evalOWithRigOption(m, ps, board = ps?.board) {
  const { post, usedRig } = evalPrtsPrepEndWithOptionalRig(m, ps, board);
  return { activeLayers: post?.activeLayers ?? 0, usedRig };
}

/**
 * Measured marginal active stacks per fund spent on the final board (Spec v2 §1).
 * Reads O with `ps.round.spent` raised by 3 minus O, divided by 3; 0 when no spend converter with room is fielded.
 */
export function measureSpendRate(sm, sps, board = sps?.board) {
  if (!sps?.round) return 0;
  const o0 = evalO(sm, sps, board);
  const prevSpent = sps.round.spent ?? 0;
  sps.round.spent = prevSpent + SPEND_TRIGGER_DIVISOR;
  let o3;
  try {
    o3 = evalO(sm, sps, board);
  } finally {
    sps.round.spent = prevSpent;
  }
  return Math.max(0, (o3 - o0) / SPEND_TRIGGER_DIVISOR);
}

/**
 * Value of an action in stacks, accounting for exact mod-3 carry-over on `ps.round.spent`:
 * dO + rem * rateAfter (when converters cap, rateAfter is 0 so no over-credit).
 */
function actionValueStacks(sm, sps, oBefore, spentBefore, oAfter) {
  const dO = oAfter - oBefore;
  const spentAfter = sps?.round?.spent ?? spentBefore;
  const dSpent = spentAfter - spentBefore;
  if (dSpent <= 0) return dO;
  const triggers = Math.floor(spentAfter / SPEND_TRIGGER_DIVISOR) - Math.floor(spentBefore / SPEND_TRIGGER_DIVISOR);
  const rem = dSpent - (triggers * SPEND_TRIGGER_DIVISOR);
  if (rem === 0) return dO;
  return dO + (rem * measureSpendRate(sm, sps));
}

function ensureLastPrepLog(ps, round) {
  if (!ps._prtsLastPrepLog || ps._prtsLastPrepLog.round !== round) {
    Object.defineProperty(ps, '_prtsLastPrepLog', {
      value: {
        round,
        moves: [],
        bossChecks: [],
        paidRefreshesWithPositiveBuy: 0,
        elapsedMs: 0,
      },
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  return ps._prtsLastPrepLog;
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
  // Move back any piece that entered the board and does not belong there.
  for (const [, p] of [...ps.board.entries()]) {
    if (!p || p.kind !== 'chess' || wantOnBoard.has(p.uid)) continue;
    const targetIdx = snap.handIdx.get(p.uid);
    const idx = targetIdx != null && !ps.hand[targetIdx] ? targetIdx : freeSlot(ps.hand);
    if (idx >= 0) tryAction(() => ps.move(p.uid, { area: 'hand', idx }));
  }
  // Restore every original board piece to its exact tile and direction.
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
 * UV34 (Spec v2 §6): Selling or benching a fielded piece on the last prep is allowed only when
 * the rehearsal of the resulting board kills the boss no later than the current board does.
 */
function checkBossKillTime(m, ps, curBoard, nextBoard, meta, log, cache = null) {
  if (typeof m?.bossGroupOf !== 'function' || !m.bossGroupOf(ps)?.wave) {
    if (log) log.bossChecks.push({ ...meta, skipped: 'no_boss_wave', allowed: true });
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
  const allowed = Number.isFinite(curTime)
    ? nextTime <= curTime
    : (Number.isFinite(nextTime) || nextBoss >= curBoss);

  const entry = { curTime, nextTime, curBoss, nextBoss, allowed };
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

/**
 * Pick every pending reward offer by exact shadow `O + funds * rate`.
 */
function pickOffersByExactO(sm, sps, { log = null } = {}) {
  let guard = 0;
  while (sps.offers?.length > 0 && guard++ < 64) {
    const offer = sps.offers[0];
    const slots = offer?.slots || [];
    if (!slots.length || freeSlot(sps.hand) < 0) break;

    let bestIdx = 0;
    let bestScore = -Infinity;
    let bestO = -Infinity;
    let bestFunds = -Infinity;

    for (let idx = 0; idx < slots.length; idx++) {
      if (!slots[idx]) continue;
      const { sm: tm, sps: tps } = forkShadow(sm, sps);
      if (!tryAction(() => tps.pickReward(idx))) continue;
      if (tps.offers?.length > 0) {
        // Greedy nested offer pick avoided; score directly after immediate equips + board check.
      }
      equipLastPrepByExactO(tm, tps);
      tryBestSingleBoardMove(tm, tps);
      const o = evalO(tm, tps);
      const rate = measureSpendRate(tm, tps);
      const funds = tps.funds ?? 0;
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

    const oBefore = evalO(sm, sps);
    const pickedId = slots[bestIdx]?.id ?? null;
    if (!tryAction(() => sps.pickReward(bestIdx))) break;
    if (log) {
      log.moves.push({ op: 'pickReward', idx: bestIdx, itemId: pickedId, oBefore, oAfter: evalO(sm, sps) });
    }
  }
}

/**
 * Equip every loose item in hand/temp onto the legal board carrier that maximizes exact `O`
 * (tie-breaking on measured spend rate, then tier, then uid).
 * Handles emblem + loose morph synergy on the trial copy so both items equip together.
 */
export function equipLastPrepByExactO(m, ps, { log = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps) return 0;
  useImmediateConsumables(m, ps, { takeOffers: () => pickOffersByExactO(m, ps, { log }) });

  let equipped = 0;
  for (let guard = 0; guard < 64; guard++) {
    const loose = looseItemsOf(ps);
    if (!loose.length) break;

    let bestMove = null;
    const oBase = evalO(m, ps);
    const looseMorph = loose.find((x) => gd.item(x.id)?.canGiveBond) || null;
    const equipCap = gd.equipPerChess || 2;

    for (const item of loose) {
      if (!ps.find(item.uid)) continue;
      const rec = gd.item(item.id);
      if (!rec) continue;
      const carriers = listLegalCarriers(m, ps, gd, rec);
      if (!carriers.length) continue;

      for (const carrier of carriers) {
        const { sm: tm, sps: tps } = forkShadow(m, ps);
        const tItem = tps.find(item.uid)?.piece;
        const tCarrier = tps.find(carrier.uid)?.piece;
        if (!tItem || !tCarrier) continue;
        if (!tryAction(() => tps.equip(tItem.uid, tCarrier.uid))) continue;

        // If this is an unpaired emblem and another loose morph exists, test equipping the pair together.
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

        const oAfter = evalO(tm, tps);
        const tier = gd.tierOf(carrier.id) || 1;
        const needTie = !bestMove || oAfter === bestMove.oAfter;
        const rateAfter = needTie ? measureSpendRate(tm, tps) : -1;
        const pairBonus = (pairedMorphUid != null && oAfter > oBase) ? 1 : 0;
        const cand = {
          itemUid: item.uid,
          itemId: item.id,
          carrierUid: carrier.uid,
          carrierId: carrier.id,
          pairedMorphUid,
          oAfter,
          rateAfter,
          pairBonus,
          tier,
        };
        if (
          !bestMove
          || cand.oAfter > bestMove.oAfter
          || (cand.oAfter === bestMove.oAfter && cand.rateAfter > bestMove.rateAfter)
          || (cand.oAfter === bestMove.oAfter && cand.rateAfter === bestMove.rateAfter && cand.pairBonus > bestMove.pairBonus)
          || (cand.oAfter === bestMove.oAfter && cand.rateAfter === bestMove.rateAfter && cand.pairBonus === bestMove.pairBonus && cand.tier > bestMove.tier)
          || (cand.oAfter === bestMove.oAfter && cand.rateAfter === bestMove.rateAfter && cand.pairBonus === bestMove.pairBonus && cand.tier === bestMove.tier && cand.carrierUid < bestMove.carrierUid)
        ) {
          if (cand.rateAfter < 0) cand.rateAfter = measureSpendRate(tm, tps);
          bestMove = cand;
        }
      }
    }

    if (!bestMove) break;
    const oBefore = evalO(m, ps);
    if (!tryAction(() => ps.equip(bestMove.itemUid, bestMove.carrierUid))) break;
    equipped++;
    if (log) {
      log.moves.push({
        op: 'equip',
        itemId: bestMove.itemId,
        targetId: bestMove.carrierId,
        oBefore,
        oAfter: evalO(m, ps),
      });
    }
    if (bestMove.pairedMorphUid != null && ps.find(bestMove.pairedMorphUid)) {
      const mBefore = evalO(m, ps);
      if (tryAction(() => ps.equip(bestMove.pairedMorphUid, bestMove.carrierUid))) {
        equipped++;
        if (log) {
          log.moves.push({
            op: 'equip',
            itemId: looseMorph?.id ?? null,
            targetId: bestMove.carrierId,
            oBefore: mBefore,
            oAfter: evalO(m, ps),
          });
        }
      }
    }
  }
  return equipped;
}

function findBestSingleBoardMove(m, ps, { rejectedPairs = null, onlyIncomingUids = null, checkRig = true } = {}) {
  const gd = gdOf(m, ps);
  const evalFn = checkRig ? evalOWithRigOption : (mm, pp, b) => ({ activeLayers: evalO(mm, pp, b), usedRig: false });
  const curEval = evalFn(m, ps, ps.board);
  const curO = curEval.activeLayers;
  const handChess = (ps.hand || []).filter((p) => (
    p?.kind === 'chess' && (!onlyIncomingUids || onlyIncomingUids.has(p.uid))
  ));
  if (!handChess.length) return null;

  let best = null;
  const deployMap = ps.deployMap();

  for (const incoming of handChess) {
    const inRec = gd.chess(incoming.id);
    if (!inRec) continue;
    const legal = legalTiles(deployMap, inRec.deployPos || inRec.pos || 'all');
    if (!legal.length) continue;

    // (a) Add onto first unoccupied legal tile when deploy cap allows.
    if (ps.deployCount < ps.deployCap) {
      const freeTile = legal.find(([lr, lc]) => !ps.board.has(`${lr},${lc}`));
      if (freeTile) {
        const trial = new Map(ps.board);
        trial.set(`${freeTile[0]},${freeTile[1]}`, incoming);
        const ev = evalFn(m, ps, trial);
        if (ev.activeLayers > curO && (!best || ev.activeLayers > best.oAfter)) {
          best = {
            kind: 'add',
            incoming,
            outPiece: null,
            r: freeTile[0],
            c: freeTile[1],
            dir: 'RIGHT',
            oAfter: ev.activeLayers,
            usedRig: ev.usedRig,
          };
        }
      }
    }

    // (b) Swap incoming for each board piece.
    for (const [tileKey, outPiece] of ps.board.entries()) {
      if (!outPiece || outPiece.kind !== 'chess') continue;
      const pairKey = `${incoming.uid}:${outPiece.uid}`;
      if (rejectedPairs && rejectedPairs.has(pairKey)) continue;

      const trial = new Map(ps.board);
      trial.delete(tileKey);
      const [r, c] = parseTileKey(tileKey);
      let targetR = r;
      let targetC = c;
      if (!legal.some(([lr, lc]) => lr === r && lc === c)) {
        const freeTile = legal.find(([lr, lc]) => !trial.has(`${lr},${lc}`));
        if (!freeTile) continue;
        targetR = freeTile[0];
        targetC = freeTile[1];
      }
      trial.set(`${targetR},${targetC}`, incoming);
      const ev = evalFn(m, ps, trial);
      if (ev.activeLayers > curO && (!best || ev.activeLayers > best.oAfter)) {
        best = {
          kind: 'swap',
          incoming,
          outPiece,
          r: targetR,
          c: targetC,
          dir: outPiece.dir || 'RIGHT',
          oAfter: ev.activeLayers,
          usedRig: ev.usedRig,
        };
      }
    }
  }

  return best;
}

function tryBestSingleBoardMove(m, ps, onlyIncomingUids = null) {
  const mv = findBestSingleBoardMove(m, ps, { onlyIncomingUids, checkRig: false });
  if (!mv) return false;
  const curO = evalO(m, ps);
  const snap = snapshotBoardState(ps);
  const moved = mv.kind === 'add'
    ? tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir))
    : executeBoardSwap(ps, mv);
  if (!moved) {
    restoreBoardState(ps, snap);
    return false;
  }
  if (mv.usedRig) applyHyperMultiplierRig(m, ps);
  if (evalO(m, ps) <= curO) {
    restoreBoardState(ps, snap);
    return false;
  }
  return true;
}

function executeBoardSwap(ps, mv) {
  const inLoc = ps.find(mv.incoming.uid);
  const outLoc = ps.find(mv.outPiece.uid);
  if (!inLoc || !outLoc) return false;
  const outKey = outLoc.key;
  const wantKey = `${mv.r},${mv.c}`;
  if (wantKey === outKey) {
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  const hSlot = freeSlot(ps.hand);
  if (hSlot >= 0) {
    if (!tryAction(() => ps.move(mv.outPiece.uid, { area: 'hand', idx: hSlot }))) return false;
    return tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir));
  }
  // Full hand melee<->ranged swap: withdraw outPiece into incoming's hand slot by swapping directly if illegal not possible.
  return false;
}

/**
 * Repeatedly apply the single board addition or swap that strictly raises exact `O` (Spec v2 §2.3).
 * Enforces UV34 boss-kill-time check when `enforceBossKill` is true and rolls back any move that
 * does not verify strictly higher `O`.
 */
function optimizeFinalBoardByExactO(
  m,
  ps,
  { enforceBossKill = false, realMatch = null, realPs = null, log = null, rejectedPairs = null, bossCache = null } = {},
) {
  const rejected = rejectedPairs || new Set();
  const maxIters = (ps.hand?.length || 0) + (ps.board?.size || 0);
  let curO = evalO(m, ps);

  for (let iter = 0; iter < maxIters; iter++) {
    const mv = findBestSingleBoardMove(m, ps, { rejectedPairs: rejected });
    if (!mv) break;

    const snap = snapshotBoardState(ps);
    if (enforceBossKill && mv.kind === 'swap' && realMatch && realPs) {
      const { sm: tm, sps: tps } = forkShadow(m, ps);
      const tIn = tps.find(mv.incoming.uid)?.piece;
      const tOut = tps.find(mv.outPiece.uid)?.piece;
      if (!tIn || !tOut) {
        rejected.add(`${mv.incoming.uid}:${mv.outPiece.uid}`);
        continue;
      }
      const okMove = executeBoardSwap(tps, { ...mv, incoming: tIn, outPiece: tOut });
      if (!okMove) {
        rejected.add(`${mv.incoming.uid}:${mv.outPiece.uid}`);
        continue;
      }
      if (mv.usedRig) applyHyperMultiplierRig(tm, tps);
      const allowed = checkBossKillTime(
        realMatch,
        realPs,
        ps.board,
        tps.board,
        { kind: 'board_swap', outId: mv.outPiece.id, inId: mv.incoming.id },
        log,
        bossCache,
      );
      if (!allowed) {
        rejected.add(`${mv.incoming.uid}:${mv.outPiece.uid}`);
        continue;
      }
    }

    const ok = mv.kind === 'add'
      ? tryAction(() => ps.move(mv.incoming.uid, { area: 'board', row: mv.r, col: mv.c }, mv.dir))
      : executeBoardSwap(ps, mv);
    if (!ok) {
      restoreBoardState(ps, snap);
      if (mv.outPiece) rejected.add(`${mv.incoming.uid}:${mv.outPiece.uid}`);
      else break;
      continue;
    }
    if (mv.usedRig) applyHyperMultiplierRig(m, ps);
    const verifiedO = evalO(m, ps);
    if (verifiedO <= curO) {
      restoreBoardState(ps, snap);
      if (mv.outPiece) rejected.add(`${mv.incoming.uid}:${mv.outPiece.uid}`);
      continue;
    }
    if (log) {
      log.moves.push({
        op: 'board_move',
        kind: mv.kind,
        inId: mv.incoming.id,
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
 * Evaluate which pieces can be sold on shadow copy with every returned item re-equipped cleanly
 * and without lowering `O`. Returns sorted list `{ uid, id, area, refund, oAfter, rAfter, gain }`.
 */
function findLiquidablePieces(sm, sps, { excludeUids = null, onlyBench = false } = {}) {
  const oBase = evalO(sm, sps);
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

    const { sm: tm, sps: tps } = forkShadow(sm, sps);
    const tPiece = tps.find(p.uid)?.piece;
    if (!tPiece) continue;
    const itemUids = (tPiece.items || []).map((it) => it.uid);
    const fundsBefore = tps.funds ?? 0;

    if (!tryAction(() => tps.sell(p.uid))) continue;
    const refund = (tps.funds ?? 0) - fundsBefore;

    if (itemUids.length > 0) {
      equipLastPrepByExactO(tm, tps);
      const looseAfter = itemUids.some((iuid) => {
        const iLoc = tps.find(iuid);
        return iLoc && (iLoc.area === 'hand' || iLoc.area === 'temp');
      });
      if (looseAfter) continue;
    }

    if (loc.area === 'board') {
      optimizeFinalBoardByExactO(tm, tps);
    }

    const oAfter = evalO(tm, tps);
    if (oAfter < oBase) continue;
    const rAfter = measureSpendRate(tm, tps);
    const gain = (oAfter - oBase) + (refund * rAfter);
    if (gain > 0 || (oAfter === oBase && refund > 0)) {
      out.push({ uid: p.uid, id: p.id, area: loc.area, refund, oAfter, rAfter, gain });
    }
  }

  out.sort((a, b) => (b.gain - a.gain) || (b.oAfter - a.oAfter) || (b.refund - a.refund) || (a.uid - b.uid));
  return out;
}

/**
 * Free one hand slot on shadow or real seat by equipping loose items first, else selling the
 * bench chess piece with highest `oAfter + refund * rAfter` (without lowering `O` or stranding items).
 */
export function freeLastPrepHandSlotByExactO(m, ps, { log = null, excludeUids = null } = {}) {
  if (freeSlot(ps.hand) >= 0) return true;
  equipLastPrepByExactO(m, ps, { log });
  if (freeSlot(ps.hand) >= 0) return true;

  const cands = findLiquidablePieces(m, ps, { excludeUids, onlyBench: true });
  if (!cands.length) return false;
  const pick = cands[0];
  const oBefore = evalO(m, ps);
  if (!tryAction(() => ps.sell(pick.uid))) return false;
  if (log) {
    log.moves.push({ op: 'sell', reason: 'hand_room', id: pick.id, oBefore, oAfter: evalO(m, ps) });
  }
  equipLastPrepByExactO(m, ps, { log });
  return freeSlot(ps.hand) >= 0;
}

/**
 * Evaluate buying shop slot `slotIdx` on a fresh shadow copy (keep vs buy-and-sell-back for chess).
 */
function evaluateShopSlot(sm, sps, slotIdx, oNow, rateNow, reserve) {
  const slot = sps.shop?.slots?.[slotIdx];
  if (!slot || slot.sold) return null;
  const price = sps.priceOf(slot);
  if (price > (sps.funds ?? 0)) return null;

  const tryBranch = (sellBack) => {
    const { sm: tm, sps: tps } = forkShadow(sm, sps);
    const fundsBefore = tps.funds ?? 0;
    const spentBefore = tps.round?.spent ?? 0;
    let soldUidForRoom = null;

    if (freeSlot(tps.hand) < 0) {
      equipLastPrepByExactO(tm, tps);
      if (freeSlot(tps.hand) < 0) {
        const roomCands = findLiquidablePieces(tm, tps, { onlyBench: true });
        if (!roomCands.length) return null;
        if (!tryAction(() => tps.sell(roomCands[0].uid))) return null;
        soldUidForRoom = roomCands[0].uid;
      }
    }

    const beforeUids = new Set(tps.allChess().map((p) => p.uid));
    const looseBefore = new Set(looseItemsOf(tps).map((it) => it.uid));
    if (!tryAction(() => tps.buy(slotIdx))) return null;
    pickOffersByExactO(tm, tps);
    useImmediateConsumables(tm, tps, { takeOffers: () => pickOffersByExactO(tm, tps) });

    if (sellBack) {
      const gained = tps.allChess().filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid));
      for (const p of gained) {
        if (!tps.find(p.uid) || (p.items?.length || 0) > 0) continue;
        tryAction(() => tps.sell(p.uid));
      }
    } else {
      const hasNewItem = slot.kind === 'item' || looseItemsOf(tps).some((it) => !looseBefore.has(it.uid));
      if (hasNewItem) equipLastPrepByExactO(tm, tps);
      const newChessUids = new Set(
        tps.allChess()
          .filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid) && tps.find(p.uid)?.area === 'hand')
          .map((p) => p.uid),
      );
      if (newChessUids.size > 0) tryBestSingleBoardMove(tm, tps, newChessUids);
    }

    if ((tps.funds ?? 0) < reserve) return null;
    const oAfter = evalO(tm, tps);
    const cost = fundsBefore - (tps.funds ?? 0);
    const val = actionValueStacks(tm, tps, oNow, spentBefore, oAfter);
    const eligible = cost <= 0
      ? (val > 0 || cost < 0)
      : (val > 0 && (val / cost) > rateNow);
    if (!eligible) return null;

    return {
      slotIdx,
      slotId: slot.id,
      kind: slot.kind,
      sellBack,
      soldUidForRoom,
      cost,
      val,
      ratio: cost > 0 ? val / cost : Infinity,
      oAfter,
    };
  };

  const keepCand = tryBranch(false);
  const sellCand = slot.kind === 'chess' ? tryBranch(true) : null;
  if (!keepCand) return sellCand;
  if (!sellCand) return keepCand;
  return compareSlotCands(sellCand, keepCand) < 0 ? sellCand : keepCand;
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

function pickBestShopBuy(sm, sps, reserve) {
  const oNow = evalO(sm, sps);
  const rateNow = measureSpendRate(sm, sps);
  const slots = sps.shop?.slots || [];
  let best = null;
  for (let i = 0; i < slots.length; i++) {
    const cand = evaluateShopSlot(sm, sps, i, oNow, rateNow, reserve);
    if (cand && compareSlotCands(cand, best) < 0) best = cand;
  }
  return best;
}

function applySlotActionOnShadow(sm, sps, cand, actions) {
  if (cand.soldUidForRoom != null && sps.find(cand.soldUidForRoom)) {
    const loc = sps.find(cand.soldUidForRoom);
    if (tryAction(() => sps.sell(cand.soldUidForRoom))) {
      actions.push({ op: 'sell', uid: cand.soldUidForRoom, id: loc?.piece?.id ?? null, reason: 'hand_room' });
      equipLastPrepByExactO(sm, sps);
    }
  }
  const beforeUids = new Set(sps.allChess().map((p) => p.uid));
  const looseBefore = new Set(looseItemsOf(sps).map((it) => it.uid));
  const ok = tryAction(() => sps.buy(cand.slotIdx));
  if (!ok) return false;
  actions.push({ op: 'buy', slotIdx: cand.slotIdx, id: cand.slotId, sellBack: cand.sellBack });
  pickOffersByExactO(sm, sps);
  useImmediateConsumables(sm, sps, { takeOffers: () => pickOffersByExactO(sm, sps) });
  if (cand.sellBack) {
    for (const p of sps.allChess()) {
      if (!p || p.kind !== 'chess' || beforeUids.has(p.uid) || !sps.find(p.uid)) continue;
      if ((p.items?.length || 0) > 0) continue;
      if (tryAction(() => sps.sell(p.uid))) {
        actions.push({ op: 'sell', uid: p.uid, id: p.id, reason: 'cycle' });
      }
    }
  } else {
    const hasNewItem = cand.kind === 'item' || looseItemsOf(sps).some((it) => !looseBefore.has(it.uid));
    if (hasNewItem) equipLastPrepByExactO(sm, sps);
    const newChessUids = new Set(
      sps.allChess()
        .filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid) && sps.find(p.uid)?.area === 'hand')
        .map((p) => p.uid),
    );
    if (newChessUids.size > 0) tryBestSingleBoardMove(sm, sps, newChessUids);
  }
  return true;
}

function simulateDepthVariant(baseMatch, basePs, refPrice, maxDepth, initActions) {
  const results = [];
  const snapshots = [];

  // Roll out reserve = 0 trajectory (T0) from step 0..maxDepth.
  const { sm: t0m, sps: t0ps } = forkShadow(baseMatch, basePs);
  const t0Actions = initActions.slice();
  const minFundsAfterStep = [];
  const freeRefAtStep = [];

  for (let s = 0; s <= maxDepth; s++) {
    let minF = t0ps.funds ?? 0;
    const freeRef = t0ps.shop?.freeRefreshes || 0;
    for (let k = 0; k < MAX_LAST_PREP_ACTIONS; k++) {
      const cand = pickBestShopBuy(t0m, t0ps, 0);
      if (!cand) break;
      if (!applySlotActionOnShadow(t0m, t0ps, cand, t0Actions)) break;
      minF = Math.min(minF, t0ps.funds ?? 0);
    }
    minFundsAfterStep.push(minF);
    freeRefAtStep.push(freeRef);
    snapshots.push({
      step: s,
      ...forkShadow(t0m, t0ps),
      actions: t0Actions.slice(),
    });
    if (s < maxDepth) {
      const needPaid = (t0ps.shop?.freeRefreshes || 0) <= 0;
      if (needPaid && (t0ps.funds ?? 0) < refPrice) break;
      if (!tryAction(() => t0ps.refresh())) break;
      t0Actions.push({ op: 'refresh', paid: needPaid });
    }
  }

  for (let d = 0; d < snapshots.length; d++) {
    let feasible = true;
    for (let s = 0; s < d; s++) {
      const need = Math.max(0, (d - s) - freeRefAtStep[s]) * refPrice;
      if (minFundsAfterStep[s] < need) {
        feasible = false;
        break;
      }
    }

    let fm;
    let fps;
    let actions;
    if (feasible) {
      fm = snapshots[d].sm;
      fps = snapshots[d].sps;
      actions = snapshots[d].actions;
    } else {
      const fresh = forkShadow(baseMatch, basePs);
      fm = fresh.sm;
      fps = fresh.sps;
      actions = initActions.slice();
      for (let s = 0; s <= d; s++) {
        for (let k = 0; k < MAX_LAST_PREP_ACTIONS; k++) {
          const remRef = d - s;
          const freeNow = fps.shop?.freeRefreshes || 0;
          const reserve = Math.max(0, remRef - freeNow) * refPrice;
          const cand = pickBestShopBuy(fm, fps, reserve);
          if (!cand) break;
          if (!applySlotActionOnShadow(fm, fps, cand, actions)) break;
        }
        if (s < d) {
          const needPaid = (fps.shop?.freeRefreshes || 0) <= 0;
          if (needPaid && (fps.funds ?? 0) < refPrice) break;
          if (!tryAction(() => fps.refresh())) break;
          actions.push({ op: 'refresh', paid: needPaid });
        }
      }
    }

    equipLastPrepByExactO(fm, fps);
    optimizeFinalBoardByExactO(fm, fps);
    const finalO = evalO(fm, fps);
    const finalFunds = fps.funds ?? 0;
    results.push({ depth: d, finalO, finalFunds, actions });
  }

  return results;
}

function planBestLastPrepAction(m, ps, { bossProtectedUids = new Set() } = {}) {
  const gd = gdOf(m, ps);
  const refPrice = gd.refreshPrice || 1;
  const variants = [{ liquidateFirst: false, initActions: [], sm: null, sps: null }];

  const { sm: lBaseM, sps: lBasePs } = forkShadow(m, ps);
  const liquidable = findLiquidablePieces(lBaseM, lBasePs, { excludeUids: bossProtectedUids });
  if (liquidable.length > 0) {
    const liqActions = [];
    for (const entry of liquidable) {
      if (!lBasePs.find(entry.uid)) continue;
      const loc = lBasePs.find(entry.uid);
      const itemCount = loc?.piece?.items?.length || 0;
      const inHand = loc?.area === 'hand';
      if (countFreeHand(lBasePs) + (inHand ? 1 : 0) < itemCount) continue;
      const oBefore = evalO(lBaseM, lBasePs);
      const { sm: tm, sps: tps } = forkShadow(lBaseM, lBasePs);
      const tPiece = tps.find(entry.uid)?.piece;
      if (!tPiece) continue;
      const itemUids = (tPiece.items || []).map((it) => it.uid);
      if (!tryAction(() => tps.sell(entry.uid))) continue;
      if (itemUids.length > 0) {
        equipLastPrepByExactO(tm, tps);
        const looseAfter = itemUids.some((iuid) => {
          const iLoc = tps.find(iuid);
          return iLoc && (iLoc.area === 'hand' || iLoc.area === 'temp');
        });
        if (looseAfter) continue;
      }
      if (evalO(tm, tps) < oBefore) continue;
      if (tryAction(() => lBasePs.sell(entry.uid))) {
        liqActions.push({ op: 'sell', uid: entry.uid, id: entry.id, reason: 'liquidate', fromBoard: entry.area === 'board' });
        if (itemUids.length > 0) equipLastPrepByExactO(lBaseM, lBasePs);
      }
    }
    if (liqActions.length > 0) {
      variants.push({ liquidateFirst: true, initActions: liqActions, sm: lBaseM, sps: lBasePs });
    }
  }

  let best = null;
  for (const v of variants) {
    const base = v.sm ? { sm: v.sm, sps: v.sps } : forkShadow(m, ps);
    const maxDepth = Math.min(
      MAX_FORESIGHT_DEPTH,
      (base.sps.shop?.freeRefreshes || 0) + Math.floor((base.sps.funds ?? 0) / refPrice),
    );
    const plans = simulateDepthVariant(base.sm, base.sps, refPrice, maxDepth, v.initActions);
    for (const p of plans) {
      if (
        !best
        || p.finalO > best.finalO
        || (p.finalO === best.finalO && p.actions.length > 0 && best.actions.length === 0)
        || (p.finalO === best.finalO && p.finalFunds > best.finalFunds)
        || (p.finalO === best.finalO && p.finalFunds === best.finalFunds && p.depth < best.depth)
      ) {
        best = { ...p, liquidateFirst: v.liquidateFirst };
      }
    }
  }

  return best;
}

function hasPositiveBuyInCurrentShop(m, ps) {
  return pickBestShopBuy(m, ps, 0) != null;
}

/**
 * Exact shadow-search last-prep generator (Spec v2 Step 1).
 * Executes the best plan's actions in the current shop, replanning after every real refresh,
 * reward pick, liquidation sell, or merge/offer spawn.
 */
export function* runPrtsLastPrepSearchSteps(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  const bossProtectedUids = new Set();
  const bossCache = new Map();
  const refPrice = gd.refreshPrice || 1;
  const keepsLeftover = keepsLeftoverFunds(gd, ps);

  try {
    for (let iter = 0; iter < MAX_LAST_PREP_ACTIONS; iter++) {
      useImmediateConsumables(m, ps, { takeOffers: () => pickOffersByExactO(m, ps, { log }) });
      if (ps.offers?.length > 0) {
        pickOffersByExactO(m, ps, { log });
        yield;
        continue;
      }

      const plan = planBestLastPrepAction(m, ps, { bossProtectedUids });
      if (!plan || !plan.actions.length) {
        // Ensure zero unspent funds on bands that discard leftover funds (Invariant 1).
        if (!keepsLeftover && (ps.funds ?? 0) >= 1) {
          if (hasPositiveBuyInCurrentShop(m, ps)) {
            const best = pickBestShopBuy(m, ps, 0);
            if (best) {
              const actions = [];
              const oBefore = evalO(m, ps);
              if (applySlotActionOnShadow(m, ps, best, actions)) {
                log.moves.push({ op: 'buy', id: best.slotId, oBefore, oAfter: evalO(m, ps) });
                yield;
                continue;
              }
            }
          }
          // Try buying any affordable slot (spend down) before refreshing to zero.
          const slots = ps.shop?.slots || [];
          let spent = false;
          for (let i = 0; i < slots.length; i++) {
            const sl = slots[i];
            if (!sl || sl.sold) continue;
            const price = ps.priceOf(sl);
            if (price <= 0 || price > (ps.funds ?? 0)) continue;
            if (freeSlot(ps.hand) < 0 && !freeLastPrepHandSlotByExactO(m, ps, { log, excludeUids: bossProtectedUids })) continue;
            const oBefore = evalO(m, ps);
            if (tryAction(() => ps.buy(i))) {
              log.moves.push({ op: 'spend_buy', id: sl.id, oBefore, oAfter: evalO(m, ps) });
              pickOffersByExactO(m, ps, { log });
              equipLastPrepByExactO(m, ps, { log });
              spent = true;
              break;
            }
          }
          if (spent) {
            yield;
            continue;
          }
          if ((ps.funds ?? 0) >= refPrice) {
            if ((ps.shop?.freeRefreshes || 0) <= 0 && hasPositiveBuyInCurrentShop(m, ps)) {
              log.paidRefreshesWithPositiveBuy++;
            }
            const oBefore = evalO(m, ps);
            if (tryAction(() => ps.refresh())) {
              log.moves.push({ op: 'refresh', oBefore, oAfter: evalO(m, ps) });
              yield;
              continue;
            }
          }
        }
        break;
      }

      // Execute actions of this plan within the current shop; replan immediately after any
      // real refresh, reward pick, liquidation sell, or merge/offer spawn (Spec v2 §2.5).
      let needReplan = false;
      for (let ai = 0; ai < plan.actions.length && !needReplan; ai++) {
        const act = plan.actions[ai];
        if (act.op === 'sell') {
          if (act.reason === 'cycle') continue;
          const loc = ps.find(act.uid);
          if (!loc) {
            needReplan = true;
            break;
          }
          if (loc.area === 'board') {
            const { sm: tm, sps: tps } = forkShadow(m, ps);
            const tPiece = tps.find(act.uid)?.piece;
            if (!tPiece || !tryAction(() => tps.sell(act.uid))) {
              bossProtectedUids.add(act.uid);
              needReplan = true;
              break;
            }
            equipLastPrepByExactO(tm, tps);
            optimizeFinalBoardByExactO(tm, tps);
            const allowed = checkBossKillTime(
              m,
              ps,
              ps.board,
              tps.board,
              { kind: 'sell_fielded', outId: act.id },
              log,
              bossCache,
            );
            if (!allowed) {
              bossProtectedUids.add(act.uid);
              needReplan = true;
              break;
            }
          }
          const oBefore = evalO(m, ps);
          if (tryAction(() => ps.sell(act.uid))) {
            const oAfter = evalO(m, ps);
            log.moves.push({ op: 'sell', reason: act.reason, id: act.id, oBefore, oAfter });
            if (loc.piece?.items?.length) equipLastPrepByExactO(m, ps, { log });
            yield;
            if (act.reason === 'liquidate') needReplan = true;
            continue;
          }
          bossProtectedUids.add(act.uid);
          needReplan = true;
          break;
        }

        if (act.op === 'buy') {
          const oBefore = evalO(m, ps);
          const beforeUids = new Set(ps.allChess().map((p) => p.uid));
          const looseBefore = new Set(looseItemsOf(ps).map((it) => it.uid));
          if (!tryAction(() => ps.buy(act.slotIdx))) {
            needReplan = true;
            break;
          }
          log.moves.push({ op: 'buy', id: act.id, sellBack: !!act.sellBack, oBefore, oAfter: evalO(m, ps) });
          if (ps.offers?.length > 0) {
            pickOffersByExactO(m, ps, { log });
            yield;
            needReplan = true;
            break;
          }
          useImmediateConsumables(m, ps, { takeOffers: () => pickOffersByExactO(m, ps, { log }) });
          if (act.sellBack) {
            const gained = ps.allChess().filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid));
            for (const p of gained) {
              if (!ps.find(p.uid) || (p.items?.length || 0) > 0) continue;
              const sBefore = evalO(m, ps);
              if (tryAction(() => ps.sell(p.uid))) {
                log.moves.push({ op: 'sell', reason: 'cycle', id: p.id, oBefore: sBefore, oAfter: evalO(m, ps) });
              }
            }
          } else {
            const hasNewItem = looseItemsOf(ps).some((it) => !looseBefore.has(it.uid));
            if (hasNewItem) equipLastPrepByExactO(m, ps, { log });
            const newChessUids = new Set(
              ps.allChess()
                .filter((p) => p?.kind === 'chess' && !beforeUids.has(p.uid) && ps.find(p.uid)?.area === 'hand')
                .map((p) => p.uid),
            );
            if (newChessUids.size > 0) {
              optimizeFinalBoardByExactO(m, ps, { enforceBossKill: true, realMatch: m, realPs: ps, log, bossCache });
            }
          }
          yield;
          continue;
        }

        if (act.op === 'refresh') {
          const isPaid = (ps.shop?.freeRefreshes || 0) <= 0;
          if (isPaid && hasPositiveBuyInCurrentShop(m, ps)) {
            log.paidRefreshesWithPositiveBuy++;
          }
          const oBefore = evalO(m, ps);
          if (!tryAction(() => ps.refresh())) {
            needReplan = true;
            break;
          }
          log.moves.push({ op: 'refresh', paid: isPaid, oBefore, oAfter: evalO(m, ps) });
          yield;
          needReplan = true;
          break;
        }
        break;
      }
    }
  } finally {
    log.elapsedMs += Date.now() - t0;
  }

  pickOffersByExactO(m, ps, { log });
  equipLastPrepByExactO(m, ps, { log });
}

/**
 * Final Last-Prep Board, Item & Spend-to-Zero Polish (Spec v2 Step 1).
 * 1. Equips all loose items onto legal board carriers maximizing exact `O`.
 * 2. Adds/swaps bench pieces strictly raising exact `O`, with UV34 boss-kill-time check and rollback.
 * 3. Spends any remaining funds to 0 (when the band discards leftover funds) via exact search.
 */
export function finishPrtsLastPrepBoardAndItems(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  const t0 = Date.now();
  const log = ensureLastPrepLog(ps, m.round);
  const bossCache = new Map();

  try {
    equipLastPrepByExactO(m, ps, { log });
    optimizeFinalBoardByExactO(m, ps, { enforceBossKill: true, realMatch: m, realPs: ps, log, bossCache });

    if (!keepsLeftoverFunds(gd, ps) && (ps.funds ?? 0) >= 1) {
      const gen = runPrtsLastPrepSearchSteps(m, ps);
      let guard = 0;
      while (guard++ < MAX_LAST_PREP_ACTIONS && !gen.next().done) {
        // Drain synchronously.
      }
      equipLastPrepByExactO(m, ps, { log });
      optimizeFinalBoardByExactO(m, ps, { enforceBossKill: true, realMatch: m, realPs: ps, log, bossCache });
    }
  } finally {
    log.elapsedMs += Date.now() - t0;
  }
}
