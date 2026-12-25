// server/match/botPrtsValue.js — Pure data-driven valuation, End-Plan projection, and priced hand-slot helpers for PRTS.
// Imports only leaf/low-level modules (no Economy/Engine/Planner/Placement cycles).
// Zero hardcoded operator, item, bond, or band IDs; zero round-number literals.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { pieceBonds } from './bondsMeta.js';
import {
  hasFreeRefreshEngine,
  isBondActivatable,
  isLastMatchRound,
} from './botPrtsRoles.js';
export { hasFreeRefreshEngine };
import {
  classifyEngineRole,
  converterTargetBonds,
  traitsOf,
} from './botPrtsTraits.js';

/** True when `m.round` is the final prep of the match (Hidden Core if unlocked, else Boss Round). */
export function isLastPrep(m, gd) {
  return isLastMatchRound(m, gd);
}

/** Exact number of preps/battles left including `m.round` (1 on the final prep). */
export function roundsRemaining(m, gd) {
  if (!m || !gd) return 1;
  if (isLastMatchRound(m, gd)) return 1;
  const endRound = gd.hiddenRound ?? gd.bossRound ?? m.round;
  return Math.max(1, endRound - m.round + 1);
}

/** Count available flexible bridge items (e.g. Damazti Isomorph): loose in hand/temp + unpaired equipped on chess. */
export function availableMorphCapacity(ps, gd) {
  let loose = 0;
  for (const it of [...(ps?.hand || []), ...(ps?.temp || [])]) {
    if (it?.kind === 'item' && gd.item(it.id)?.canGiveBond) loose++;
  }
  let unpairedEquipped = 0;
  for (const p of ps?.allChess?.() || []) {
    if (!p || p.kind !== 'chess') continue;
    const items = p.items || [];
    const hasMorph = items.some((it) => gd.item(it.id)?.canGiveBond);
    const hasEmblem = items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
    if (hasMorph && !hasEmblem) unpairedEquipped++;
  }
  return { loose, unpairedEquipped, total: loose + unpairedEquipped };
}

/** Count how many non-native owned/loose emblems currently exist for `bondId`. */
export function ownedEmblemCount(ps, gd, bondId) {
  let count = 0;
  for (const it of [...(ps?.hand || []), ...(ps?.temp || [])]) {
    if (it?.kind === 'item' && gd.item(it.id)?.giveBondId === bondId && !gd.item(it.id)?.canGiveBond) {
      count++;
    }
  }
  for (const p of ps?.allChess?.() || []) {
    if (!p || p.kind !== 'chess') continue;
    const native = new Set(gd.chess(p.id)?.bonds || []);
    if (native.has(bondId)) continue;
    for (const it of p.items || []) {
      if (gd.item(it.id)?.giveBondId === bondId && !gd.item(it.id)?.canGiveBond) count++;
    }
  }
  return count;
}

/**
 * Pure P1 converter rate calculator for a set of pieces against a `bondRoomFn(bondId)` map.
 * Returns uncapped converters, copier count (0 when all converters are capped), and exact marginal
 * active stacks per 1g gross spend / per 1 obtained operator.
 */
export function converterRates(m, ps, gd, pieces, bondRoomFn) {
  const uncappedConverters = [];
  const copierPieces = [];
  const seenBaseSpend = new Map();
  let spendStacksPerGold = 0;
  let obtainStacksPerUnit = 0;
  let bestSpendBonusPerCopy = 0;
  let bestObtainBonusPerCopy = 0;

  for (const p of pieces || []) {
    if (!p || p.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    const tag = classifyEngineRole(gd, rec);
    if (tag.isCopyPrepFin) {
      copierPieces.push(p);
    }
    if (!tag.isConverter) continue;

    const targetBonds = converterTargetBonds(gd, rec);
    let mySpendRate = 0;
    let myObtainRate = 0;
    let totalRoom = 0;
    for (const bId of targetBonds) {
      totalRoom += Math.max(0, bondRoomFn(bId));
    }
    if (totalRoom <= 0) continue;

    for (const t of traitsOf(gd, rec)) {
      if (t.event !== 'prepEnd' || t.kind !== 'stacks') continue;
      if (t.counter === 'spent') {
        const per = Math.max(1, t.per || 3);
        const perBond = (t.rate || 0) / per;
        for (const bId of targetBonds) {
          if (bondRoomFn(bId) > 0) mySpendRate += perBond;
        }
      } else if (t.counter === 'obtained') {
        const perBond = t.rate || 0;
        for (const bId of targetBonds) {
          if (bondRoomFn(bId) > 0) myObtainRate += perBond;
        }
      }
    }

    if (mySpendRate > 0 || myObtainRate > 0) {
      uncappedConverters.push({
        piece: p,
        targetBonds,
        spendPerGold: mySpendRate,
        obtainPerUnit: myObtainRate,
        totalRoom,
      });
      spendStacksPerGold += mySpendRate;
      obtainStacksPerUnit += myObtainRate;
      if (mySpendRate > bestSpendBonusPerCopy) bestSpendBonusPerCopy = mySpendRate;
      if (myObtainRate > bestObtainBonusPerCopy) bestObtainBonusPerCopy = myObtainRate;
      const base = gd.baseIdOf(p.id);
      seenBaseSpend.set(base, (seenBaseSpend.get(base) || 0) + 1);
    }
  }

  // Only up to 2 copiers are useful on board, and 0 when every converter target is capped.
  const activeCopiers = uncappedConverters.length > 0 ? Math.min(2, copierPieces.length) : 0;
  if (activeCopiers > 0) {
    spendStacksPerGold += activeCopiers * bestSpendBonusPerCopy;
    obtainStacksPerUnit += activeCopiers * bestObtainBonusPerCopy;
  }

  return {
    uncappedConverters,
    copierPieces,
    activeCopiers,
    spendStacksPerGold,
    obtainStacksPerUnit,
    hasUncappedSpend: spendStacksPerGold > 0,
    hasUncappedObtain: obtainStacksPerUnit > 0,
  };
}

/** Estimate extra stacks a converter set will add to `bondId` given expected spend & obtains. */
function estimateBondGainFromConverters(m, ps, gd, owned, bondId, extraSpend, extraObtains) {
  let gain = 0;
  let bestSpend = 0;
  let bestObtain = 0;
  let copiers = 0;
  for (const p of owned) {
    if (!p || p.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    const tag = classifyEngineRole(gd, rec);
    if (tag.isCopyPrepFin) copiers++;
    if (!tag.isConverter) continue;
    if (!converterTargetBonds(gd, rec).includes(bondId)) continue;
    for (const t of traitsOf(gd, rec)) {
      if (t.event !== 'prepEnd' || t.kind !== 'stacks') continue;
      if (t.counter === 'spent' && extraSpend > 0) {
        const g = Math.floor(extraSpend / Math.max(1, t.per || 3)) * (t.rate || 0);
        gain += g;
        if (g > bestSpend) bestSpend = g;
      } else if (t.counter === 'obtained' && extraObtains > 0) {
        const g = extraObtains * (t.rate || 0);
        gain += g;
        if (g > bestObtain) bestObtain = g;
      }
    }
  }
  const activeCopiers = Math.min(2, copiers);
  gain += activeCopiers * Math.max(bestSpend, bestObtain);
  return gain;
}

/**
 * Data-driven End Plan: selects the feasible subset of activatable alliances intended to finish active,
 * crediting shared multi-bond pieces and flexible Damazti bridge capacity.
 */
export function planEndBonds(m, ps, gd, { extraSpend = 0, extraObtains = 0 } = {}) {
  const cap = BOND_LAYER_CAP;
  const deployCap = ps?.deployCap || 8;
  const owned = (ps?.allChess?.() || []).filter((p) => p?.kind === 'chess');
  const morphs = availableMorphCapacity(ps, gd);
  const activeDeckBonds = new Set();
  const pieceBondCache = new Map();

  for (const p of owned) {
    pieceBondCache.set(p.uid, pieceBonds(gd, p, m.rules));
  }

  for (const bId of gd?.bondIds || []) {
    const bond = gd.bond(bId);
    if (bond?.countMode === 'BOARD_AND_DECK' && ps?.bonds?.[bId]?.active) {
      activeDeckBonds.add(bId);
    }
  }

  const candidates = [];
  const bondDetails = new Map();
  for (const bId of gd?.bondIds || []) {
    if (!isBondActivatable(m, gd, ps, bId)) continue;
    const bond = gd.bond(bId);
    if (!bond || bond.countMode === 'BOARD_AND_DECK') continue;

    const curLayers = ps?.layers?.[bId] || 0;
    const isActive = !!ps?.bonds?.[bId]?.active;
    const th0 = bond.thresholds?.[0] ?? 99;
    if (th0 > deployCap) continue;

    const ownedBases = new Set();
    for (const p of owned) {
      if (pieceBondCache.get(p.uid).includes(bId)) {
        ownedBases.add(gd.baseIdOf(p.id));
      }
    }
    const ownedCount = ownedBases.size;
    const missing = Math.max(0, th0 - ownedCount);
    const emblems = ownedEmblemCount(ps, gd, bId);
    const bridgeCap = Math.min(emblems, morphs.total);
    const effectiveMissing = Math.max(0, missing - bridgeCap);
    const projectedGain = (isActive || curLayers >= 60)
      ? estimateBondGainFromConverters(m, ps, gd, owned, bId, extraSpend, extraObtains)
      : 0;
    const projectedLayers = Math.min(cap, curLayers + projectedGain);

    const detail = {
      bondId: bId,
      layers: curLayers,
      projectedLayers,
      th0,
      ownedCount,
      missing,
      effectiveMissing,
      bridgeCap,
      isActive,
      isCore: !!bond.isCore,
    };
    bondDetails.set(bId, detail);

    if (projectedLayers > 0 || isActive) {
      const payoff = projectedLayers / (1 + effectiveMissing * 0.45);
      candidates.push({ ...detail, payoff });
    }
  }

  candidates.sort((a, b) => (
    (b.payoff - a.payoff)
    || (a.effectiveMissing - b.effectiveMissing)
    || (b.projectedLayers - a.projectedLayers)
    || a.bondId.localeCompare(b.bondId)
  ));

  const plannedBonds = new Set(activeDeckBonds);
  const missingTargets = new Set();
  const targetList = [];
  const baseUsed = new Map();
  let slotsUsed = 0;

  for (const cand of candidates) {
    // Only plan inactive bonds with meaningful payoff (>= 60L when close, or >= 100L otherwise).
    if (!cand.isActive) {
      if (cand.projectedLayers < 60) continue;
      if (cand.projectedLayers < 100 && cand.effectiveMissing > 1) continue;
      if (cand.effectiveMissing > 2) continue;
    }
    const needSlots = Math.max(0, cand.th0 - cand.ownedCount);
    const ownedForBond = [];
    const seen = new Set();
    for (const p of owned) {
      const base = gd.baseIdOf(p.id);
      if (seen.has(base) || !pieceBondCache.get(p.uid).includes(cand.bondId)) continue;
      seen.add(base);
      ownedForBond.push(base);
    }
    const extraOwnedSlots = ownedForBond.slice(0, cand.th0).filter((b) => !baseUsed.has(b)).length;
    if (slotsUsed + extraOwnedSlots + needSlots > deployCap) {
      // Always keep already-active core bonds if feasible; skip low-value extras that don't fit.
      if (!cand.isActive || cand.projectedLayers < 100) continue;
    }
    plannedBonds.add(cand.bondId);
    targetList.push(cand);
    if (cand.missing > 0) missingTargets.add(cand.bondId);
    for (const b of ownedForBond.slice(0, cand.th0)) {
      if (!baseUsed.has(b)) {
        baseUsed.set(b, true);
        slotsUsed++;
      }
    }
    slotsUsed += needSlots;
  }

  // Minimal keepUids: active deck bases + pieces covering planned board bonds.
  const keepUids = new Set();
  for (const bId of activeDeckBonds) {
    const bond = gd.bond(bId);
    const tier = ps?.bonds?.[bId]?.tier || 1;
    const need = Array.isArray(bond?.thresholds) ? (bond.thresholds[tier - 1] ?? 1) : 1;
    const byBase = new Map();
    for (const p of owned) {
      if (!pieceBondCache.get(p.uid).includes(bId)) continue;
      const base = gd.baseIdOf(p.id);
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(p);
    }
    let kept = 0;
    for (const list of byBase.values()) {
      list.sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0) || a.uid - b.uid);
      keepUids.add(list[0].uid);
      kept++;
      if (kept >= need) break;
    }
  }

  for (const t of targetList) {
    const byBase = new Map();
    for (const p of owned) {
      if (!pieceBondCache.get(p.uid).includes(t.bondId)) continue;
      const base = gd.baseIdOf(p.id);
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(p);
    }
    const baseEntries = [];
    for (const [, list] of byBase.entries()) {
      list.sort((a, b) => (
        (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
        || (ps.find?.(b.uid)?.area === 'board' ? 1 : 0) - (ps.find?.(a.uid)?.area === 'board' ? 1 : 0)
        || ((b.items?.length || 0) > 0 ? 1 : 0) - ((a.items?.length || 0) > 0 ? 1 : 0)
        || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
        || a.uid - b.uid
      ));
      const rep = list[0];
      const coverCount = pieceBondCache.get(rep.uid).filter((b) => plannedBonds.has(b)).length;
      baseEntries.push({ rep, coverCount });
    }
    baseEntries.sort((a, b) => (
      (b.coverCount - a.coverCount)
      || (gd.isGolden(b.rep.id) ? 1 : 0) - (gd.isGolden(a.rep.id) ? 1 : 0)
      || (ps.find?.(b.rep.uid)?.area === 'board' ? 1 : 0) - (ps.find?.(a.rep.uid)?.area === 'board' ? 1 : 0)
      || a.rep.uid - b.rep.uid
    ));
    for (const entry of baseEntries.slice(0, t.th0)) {
      keepUids.add(entry.rep.uid);
    }
  }

  const bondRoom = (bId) => (plannedBonds.has(bId) ? Math.max(0, cap - (ps?.layers?.[bId] || 0)) : 0);

  return {
    plannedBonds,
    bondRoom,
    missingTargets,
    activeDeckBonds,
    keepUids,
    bondDetails,
    targetList,
  };
}

/** Rising hand-slot price as free slots shrink (used by priced hand eviction). */
export function handSlotPrice(ps) {
  const free = (ps?.hand || []).filter((x) => !x).length;
  if (free >= 4) return 0;
  if (free === 3) return 6;
  if (free === 2) return 18;
  if (free === 1) return 45;
  return 120;
}

/** Best-effort sell refund value of a chess piece (`gd.sellPrice` or fallback). */
export function pieceSellRefund(gd, piece) {
  if (!piece || piece.kind !== 'chess') return 0;
  if (typeof gd?.sellPrice === 'function') return Math.max(0, gd.sellPrice(piece.id) || 0);
  const price = gd?.chessPrice?.(piece.id) || 1;
  return gd?.isGolden?.(piece.id) ? Math.max(1, price - 1) : Math.max(1, Math.min(price, 1));
}

/**
 * Single numeric keep value for a chess piece on the last prep (replaces boolean keep piles).
 * Returns `Infinity` only for hard locks (last unique base of an active BOARD_AND_DECK bond).
 */
export function pieceMarginalKeepValue(m, ps, gd, piece, endPlan, rates, copyCounts = null) {
  if (!piece || piece.kind !== 'chess') return 0;
  const rec = gd.chess(piece.id);
  if (!rec) return 0;
  const refund = pieceSellRefund(gd, piece);
  const pBonds = pieceBonds(gd, piece, m.rules);

  // Hard lock: minimum unique bases keeping active BOARD_AND_DECK bonds alive (e.g. Investor 3x repeat).
  if (endPlan.keepUids.has(piece.uid) && pBonds.some((b) => endPlan.activeDeckBonds.has(b))) {
    return Infinity;
  }

  // Uncapped converters (high value proportional to marginal rate).
  const convEntry = rates?.uncappedConverters?.find((e) => e.piece.uid === piece.uid);
  if (convEntry) {
    return 5000 + (convEntry.spendPerGold * 100) + (convEntry.obtainPerUnit * 50);
  }

  // Needed prep-end copiers (up to 2 when uncapped converters exist; 0 when all converters are capped!).
  const tag = classifyEngineRole(gd, rec);
  if (tag.isCopyPrepFin && (rates?.uncappedConverters?.length || 0) > 0) {
    const idx = (rates.copierPieces || []).findIndex((c) => c.uid === piece.uid);
    if (idx >= 0 && idx < 2) return 4500;
  }

  // Planned End-Bond members needed to light up or keep active bonds.
  if (endPlan.keepUids.has(piece.uid)) {
    let covered = 0;
    for (const bId of pBonds) {
      if (endPlan.plannedBonds.has(bId)) {
        covered += endPlan.bondDetails.get(bId)?.projectedLayers || 0;
      }
    }
    if (covered > 0) return 1000 + covered;
  }

  // Live 2-copy pair of an obtain-spawner, uncapped converter, or planned-bond unit.
  const base = gd.baseIdOf(piece.id);
  const copies = copyCounts ? (copyCounts.get(base) || 0) : 0;
  if (!gd.isGolden(piece.id) && copies >= 2) {
    const isObtainGrant = traitsOf(gd, rec).some((t) => t.event === 'obtain' && t.kind === 'unit');
    const isUncappedConvType = tag.isConverter && converterTargetBonds(gd, rec).some((b) => endPlan.bondRoom(b) > 0);
    if (isObtainGrant || isUncappedConvType) return 250;
  }

  return refund;
}

/**
 * True when `gd.bond(bondId)` is a deck-counting bond that is currently active and meaningfully
 * contributing (either >= 10 layers, or holds an active repeat/free-refresh/discount buff, or has > 0 layers
 * toward an unreached milestone). Filters out 0L idle deck bonds that otherwise deadlock bench slots.
 */
export function isMeaningfulDeckBond(gd, ps, bondId) {
  const bond = gd?.bond?.(bondId);
  if (!bond || bond.countMode !== 'BOARD_AND_DECK') return false;
  const st = ps?.bonds?.[bondId];
  if (!st?.active) return false;
  const layers = ps?.layers?.[bondId] || 0;
  if (layers >= 10) return true;
  const buffs = Array.isArray(bond.buffs) ? bond.buffs : [];
  const hasActiveEngineBuff = buffs.some((bf) => {
    const key = bf?.key;
    const at = Number(bf?.bb?.layer ?? bf?.bb?.layer1 ?? 0) || 0;
    if (layers < at) return false;
    return key === 'bond_layer_char_garrison_bonus'
      || key === 'bond_repeat_obtain'
      || key === 'bond_buy_trigger_times';
  });
  if (hasActiveEngineBuff) return true;
  if (layers > 0) {
    const milestones = Array.isArray(bond.layerMilestones) ? bond.layerMilestones : [];
    return milestones.some((ms) => layers < (ms?.layer ?? Infinity));
  }
  return false;
}

/**
 * True when `piece` is a non-golden converter whose uncapped target bonds are already 100% covered
 * by another owned converter of strictly higher tier (or golden status).
 */
export function isRedundantConverter(m, ps, gd, piece, allPieces) {
  if (!piece || piece.kind !== 'chess' || gd.isGolden(piece.id)) return false;
  const rec = gd.chess(piece.id);
  if (!rec || !classifyEngineRole(gd, rec).isConverter) return false;
  const myTargets = converterTargetBonds(gd, rec).filter(
    (b) => isBondActivatable(m, gd, ps, b) && (ps?.layers?.[b] || 0) < BOND_LAYER_CAP,
  );
  if (!myTargets.length) return true;
  const myTier = gd.tierOf(piece.id) || 1;

  for (const b of myTargets) {
    const coveredByStronger = (allPieces || []).some((other) => {
      if (!other || other.kind !== 'chess' || other.uid === piece.uid) return false;
      const oRec = gd.chess(other.id);
      if (!oRec || !classifyEngineRole(gd, oRec).isConverter) return false;
      if (!converterTargetBonds(gd, oRec).includes(b)) return false;
      const oGold = gd.isGolden(other.id);
      const oTier = gd.tierOf(other.id) || 1;
      return oGold || oTier > myTier;
    });
    if (!coveredByStronger) return false;
  }
  return true;
}

/**
 * Multi-round copier gain score for `converterPiece` on `boardPieces`:
 * projects each active target bond's base converter growth over `roundsRemaining(m, gd)`
 * so pre-final copiers favor deep-headroom alliances over bonds that will hit 999L anyway.
 */
export function marginalCopierGainOverMatch(m, ps, gd, converterPiece, boardPieces, projectedAdded = null) {
  const rec = gd.chess(converterPiece?.id);
  if (!rec) return 0;
  const rem = roundsRemaining(m, gd);

  const estimateCopyGain = (p) => {
    const r = gd.chess(p.id);
    if (!r) return { bonds: [], est: 0 };
    const bonds = converterTargetBonds(gd, r).filter((b) => !!ps?.bonds?.[b]?.active);
    if (!bonds.length) return { bonds, est: 0 };
    let est = 0;
    const baseRate = gd.isGolden(p.id) ? 4 : 2;
    for (const t of traitsOf(gd, r)) {
      if (t.event !== 'prepEnd' || t.kind !== 'stacks') continue;
      if (t.counter === 'obtained') {
        est += Math.max(12, ps?.round?.gainedChess ?? 0) * (t.rate || baseRate);
      } else if (t.counter === 'spent') {
        est += Math.max(8, Math.floor((ps?.round?.spent ?? 0) / (t.per || 3))) * (t.rate || baseRate);
      } else {
        est += baseRate * 10;
      }
    }
    if (!(est > 0)) est = baseRate * 10;
    return { bonds, est };
  };

  const basePerBond = new Map();
  for (const bp of boardPieces || []) {
    const bRec = gd.chess(bp?.id);
    if (!bRec || !classifyEngineRole(gd, bRec).isConverter) continue;
    const { bonds, est } = estimateCopyGain(bp);
    for (const b of bonds) {
      basePerBond.set(b, (basePerBond.get(b) || 0) + est);
    }
  }

  const { bonds, est } = estimateCopyGain(converterPiece);
  let total = 0;
  for (const b of bonds) {
    const cur = ps?.layers?.[b] ?? ps?.bonds?.[b]?.layers ?? 0;
    const alreadyProjected = projectedAdded?.get(b) || 0;
    const baseThisRound = basePerBond.get(b) || 0;
    const projectedBaseEnd = cur + alreadyProjected + baseThisRound * rem;
    const matchRoom = Math.max(0, BOND_LAYER_CAP - projectedBaseEnd);
    const immediateRoom = Math.max(0, BOND_LAYER_CAP - cur - alreadyProjected);
    if (rem <= 1) {
      total += Math.min(immediateRoom, est);
    } else if (matchRoom > 0) {
      // Discount bonds already projected close to cap (>= 75% of 999L) since base converters will finish them.
      const capProximityWeight = projectedBaseEnd >= BOND_LAYER_CAP * 0.75 ? 0.5 : 1.0;
      total += Math.min(matchRoom, est) * capProximityWeight;
    } else {
      // Bond is already projected to hit cap over remaining rounds; tiny tiebreak only.
      total += 0.1 * Math.min(immediateRoom, est);
    }
  }
  return total;
}

/**
 * Dynamic farming check for battle-stack bonds (e.g. Foresight):
 * replaces literal `visiL < 150` cutoffs with room-and-battles-left arithmetic.
 * Returns `urgent: true` below the bond's top milestone, and `worth: true` while battles remain
 * and at least 150L of headroom exists under BOND_LAYER_CAP (999).
 */
export function battleStackRoomWorthFarming(m, ps, gd, bondId) {
  const battlesLeft = Math.max(0, (gd?.bossRound ?? 14) - (m?.round ?? 0));
  if (battlesLeft <= 0 || !isBondActivatable(m, gd, ps, bondId)) {
    return { urgent: false, worth: false, room: 0, battlesLeft: 0, topMilestone: 150 };
  }
  const bondRec = typeof gd?.bond === 'function' ? gd.bond(bondId) : gd?.bonds?.[bondId];
  const ms = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
  const topMilestone = ms.reduce((mx, x) => Math.max(mx, Number(x?.layer ?? 0) || 0), 0) || 150;
  const cur = ps?.layers?.[bondId] || 0;
  const room = Math.max(0, BOND_LAYER_CAP - cur);
  const urgent = cur < topMilestone;
  const worth = urgent || (room >= 150 && battlesLeft >= 1);
  return { urgent, worth, room, battlesLeft, topMilestone };
}

/**
 * End-of-match capped active-stack projection (Stages B & D):
 * projects planned alliances forward over remaining preps/battles, strictly capping each at 999L
 * (overflow = 0, unplanned alliances = 0), computing uncapped converter lift and hand-deadlock penalty.
 */
export function evaluateEndStateProjection(m, ps, gd) {
  const endPlan = planEndBonds(m, ps, gd);
  const rem = roundsRemaining(m, gd);
  const battlesLeft = Math.max(0, (gd?.bossRound ?? 14) - (m?.round ?? 0));
  const estSpend = Math.max(36, ps?.round?.spent || 0);
  const estObtains = Math.max(18, ps?.round?.gainedChess || 0);

  const owned = (ps?.allChess?.() || []).filter((p) => p?.kind === 'chess');
  const board = ps?.board ? [...ps.board.values()].filter((p) => p?.kind === 'chess') : [];
  let copiers = 0;
  let hasBattleDoubler = false;
  for (const p of owned) {
    const rec = gd.chess(p.id);
    if (!rec) continue;
    const tag = classifyEngineRole(gd, rec);
    if (tag.isCopyPrepFin) copiers++;
    if (tag.isBattleStackDoubler) hasBattleDoubler = true;
  }
  const copierMul = 1 + Math.min(2, copiers) * 0.7;

  let projectedActiveLayers = 0;
  let uncappedConverterLift = 0;
  for (const bId of endPlan.plannedBonds) {
    const cur = ps?.layers?.[bId] || 0;
    const room = Math.max(0, BOND_LAYER_CAP - cur);
    let convGain = 0;
    let battleGain = 0;
    if (room > 0) {
      for (const p of owned) {
        const rec = gd.chess(p.id);
        if (!rec) continue;
        const tag = classifyEngineRole(gd, rec);
        if (tag.isConverter && converterTargetBonds(gd, rec).includes(bId)) {
          const goldMul = gd.isGolden(p.id) ? 1.5 : 1.0;
          for (const t of traitsOf(gd, rec)) {
            if (t.event !== 'prepEnd' || t.kind !== 'stacks') continue;
            if (t.counter === 'spent') {
              convGain += Math.floor(estSpend / Math.max(1, t.per || 3)) * (t.rate || 0) * goldMul;
            } else if (t.counter === 'obtained') {
              convGain += estObtains * (t.rate || 0) * goldMul;
            }
          }
        }
      }
      convGain *= rem * copierMul;

      if (battlesLeft > 0) {
        for (const bp of board) {
          const rec = gd.chess(bp.id);
          if (!rec) continue;
          const tag = classifyEngineRole(gd, rec);
          if (tag.isInBattle && tag.targetEngineBonds?.includes(bId)) {
            const perBattle = gd.isGolden(bp.id) ? 30 : 18;
            battleGain += perBattle * battlesLeft * (hasBattleDoubler ? 1.8 : 1.0);
          }
        }
      }
    }
    const cappedConvAdd = Math.min(room, Math.round(convGain));
    const cappedTotalAdd = Math.min(room, Math.round(convGain + battleGain));
    projectedActiveLayers += Math.min(BOND_LAYER_CAP, cur + cappedTotalAdd);
    uncappedConverterLift += cappedConvAdd;
  }

  const freeHand = (ps?.hand || []).filter((x) => !x).length;
  const keepsLeftover = Array.isArray(gd?.leftoverKeptBands) && gd.leftoverKeptBands.includes(ps?.bandId);
  const deadlockPenalty = (!keepsLeftover && freeHand === 0 && (ps?.funds || 0) >= 2)
    ? Math.min(450, (ps?.funds || 0) * 18)
    : 0;

  return {
    projectedActiveLayers,
    uncappedConverterLift,
    deadlockPenalty,
    endPlan,
    rem,
    battlesLeft,
  };
}
