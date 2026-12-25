// server/match/botPrtsLastPrep.js — Closed-form Last-Prep Maximizer (Stage C) for PRTS Hyper seats.
// On the match's final prep (detected via isLastPrep, never hardcoded round numbers), no later battle adds stacks:
// the objective is purely sum(min(999, layers)) over alliances active after endPrep.
// Enforces all three invariants:
//   1. No spendable funds left at prep end (unless band keeps funds).
//   2. While an uncapped spend/obtain converter is live, paid refresh is the last resort after affordable buy-sell.
//   3. No loose item left in hand at prep end when a valid board carrier has a free equip slot.
// Pure ESM, strictly P1-pure (zero hardcoded operator, item, bond, or band IDs).

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { freeSlot, legalTiles } from './board.js';
import { pieceBonds } from './bondsMeta.js';
import { prtsTakeOffers } from './botPrtsEconomy.js';
import { peekFutureShops } from './botPrtsForesight.js';
import {
  buyOneBossGearOrProjection,
  equipDamaztiBridges,
  equipPrtsItemsFull,
  hasFreeEquipSlot,
  itemEffectKey,
  useImmediateConsumables,
} from './botPrtsItems.js';
import { gdOf, tryAction } from './botPrtsMacro.js';
import { applyHyperMultiplierRig, evalPrtsPrepEndExact } from './botPrtsPlacement.js';
import {
  classifyEngineRole,
  converterTargetBonds,
  obtainRepeat,
  traitsOf,
} from './botPrtsTraits.js';
import {
  converterRates,
  hasFreeRefreshEngine,
  isLastPrep,
  pieceMarginalKeepValue,
  pieceSellRefund,
  planEndBonds,
} from './botPrtsValue.js';

const SELL_RECRUIT_EFFECT_KEY = 'sell_char_count_gain_equip_owner_bond';
const UPGRADE_CHAR_EFFECT_KEY = 'use_equip_upgrade_char';
const MAX_LAST_PREP_STEPS = 450;

function countFreeHand(ps) {
  return (ps?.hand || []).filter((x) => !x).length;
}

function parseTileKey(key) {
  const parts = String(key).split(',');
  return [Number(parts[0]), Number(parts[1])];
}

function copyCountMap(gd, ps) {
  const counts = new Map();
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) continue;
    const b = gd.baseIdOf(p.id);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  return counts;
}

function hasItemBuff(rec, key) {
  if (!rec || !Array.isArray(rec.buffs)) return false;
  return rec.buffs.some((b) => b && b.key === key);
}

function isObtainUnitSpawner(gd, rec) {
  return !!rec && traitsOf(gd, rec).some((t) => t.event === 'obtain' && t.kind === 'unit');
}

function isImmediateFundsTrait(gd, rec) {
  return !!rec && traitsOf(gd, rec).some((t) => t.event === 'obtain' && t.kind === 'funds' && !t.pending);
}

function estimatedImmediateFunds(gd, ps, rec) {
  const rep = Math.max(1, obtainRepeat(gd, ps) || 1);
  let total = 0;
  for (const t of traitsOf(gd, rec)) {
    if (t.event === 'obtain' && t.kind === 'funds' && !t.pending) {
      total += (t.amount || 0) * rep;
    }
  }
  return total;
}

function estimatedObtainsOnBuy(gd, ps, rec) {
  const rep = Math.max(1, obtainRepeat(gd, ps) || 1);
  let extra = 0;
  for (const t of traitsOf(gd, rec)) {
    if (t.event === 'obtain' && t.kind === 'unit') {
      extra += (t.amount || 1) * rep;
    }
  }
  return 1 + extra;
}

function directStacksIntoRoom(m, ps, gd, rec, endPlan) {
  const rep = Math.max(1, obtainRepeat(gd, ps) || 1);
  let sum = 0;
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== 'obtain' || t.kind !== 'stacks') continue;
    if (t.target === 'listed' && Array.isArray(t.bonds)) {
      for (let i = 0; i < t.bonds.length; i++) {
        const bId = t.bonds[i];
        const amt = (Array.isArray(t.amounts) ? t.amounts[i] : t.amount) || 0;
        const room = endPlan.bondRoom(bId);
        sum += Math.min(room, amt * rep);
      }
    } else if (t.target === 'own') {
      for (const bId of rec.bonds || []) {
        const room = endPlan.bondRoom(bId);
        sum += Math.min(room, (t.amount || 0) * rep);
      }
    }
  }
  return sum;
}

/**
 * Move any sell-recruit equipment (`sell_char_count_gain_equip_owner_bond`) off a capped carrier
 * (`room === 0`) when the carrier can be safely sold (no active planned bond or uncapped converter lost),
 * returning the item to hand and immediately re-equipping it onto the carrier with the most planned room.
 * (Equipped items cannot be unequipped directly in this ruleset.)
 */
function rotateSellRecruitItems(m, ps, gd, endPlan) {
  const all = ps.allChess().filter((p) => p?.kind === 'chess');
  const roomOfCarrier = (p) => {
    let score = 0;
    const pBonds = pieceBonds(gd, p, m.rules);
    for (const bId of pBonds) {
      const room = endPlan.bondRoom(bId);
      if (room > 0) {
        score += room;
      } else if (endPlan.activeDeckBonds.has(bId) && (ps.layers?.[bId] || 0) < BOND_LAYER_CAP) {
        score += BOND_LAYER_CAP - (ps.layers?.[bId] || 0);
      }
    }
    return score;
  };

  for (const owner of all) {
    if (!ps.find(owner.uid)) continue;
    const sellRecruitItem = (owner.items || []).find((it) => hasItemBuff(gd.item(it.id), SELL_RECRUIT_EFFECT_KEY));
    if (!sellRecruitItem) continue;
    if (roomOfCarrier(owner) > 0) continue;
    if (freeSlot(ps.hand) < (owner.items?.length || 1)) continue;
    // Never sell the last piece keeping a planned bond or uncapped converter alive.
    if (endPlan.keepUids.has(owner.uid)) continue;

    const rec = gd.item(sellRecruitItem.id);
    const best = all
      .filter((cand) => (
        cand.uid !== owner.uid
        && !!ps.find(cand.uid)
        && !(itemForbidsDiy(rec) && chessIsDiy(gd.chess(cand.id)))
        && hasFreeEquipSlot(m, ps, cand, rec)
        && !(cand.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId)
        && roomOfCarrier(cand) > 0
      ))
      .sort((a, b) => (
        (roomOfCarrier(b) - roomOfCarrier(a))
        || (ps.find?.(b.uid)?.area === 'board' ? 1 : 0) - (ps.find?.(a.uid)?.area === 'board' ? 1 : 0)
        || a.uid - b.uid
      ))[0];
    if (!best) continue;
    if (tryAction(() => ps.sell(owner.uid))) {
      const dropped = [...(ps.hand || []), ...(ps.temp || [])].find((x) => x?.uid === sellRecruitItem.uid);
      if (dropped) tryAction(() => ps.equip(dropped.uid, best.uid));
    }
  }
}

/**
 * Force-equip any loose items remaining in hand/temp onto valid board carriers so Invariant 3 holds.
 * Prioritizes pairing loose `canGiveBond` morphs with unpaired emblems, then highest-tier board carries.
 */
function equipAllLooseItemsOntoBoard(m, ps, gd) {
  equipDamaztiBridges(m, ps);
  const loose = [...(ps.hand || []), ...(ps.temp || [])].filter((it) => it?.kind === 'item');
  if (!loose.length) return;

  for (const item of loose) {
    if (!ps.find(item.uid)) continue;
    const rec = gd.item(item.id);
    if (!rec) continue;
    const forbidsDiy = itemForbidsDiy(rec);
    const board = [...ps.board.values()].filter((p) => p?.kind === 'chess');
    const cands = board
      .filter((p) => (
        !(forbidsDiy && chessIsDiy(gd.chess(p.id)))
        && hasFreeEquipSlot(m, ps, p, rec)
      ))
      .sort((a, b) => {
        const aPair = rec.canGiveBond && (a.items || []).some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond) ? 1 : 0;
        const bPair = rec.canGiveBond && (b.items || []).some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond) ? 1 : 0;
        const aMorph = rec.giveBondId && !rec.canGiveBond && (a.items || []).some((it) => gd.item(it.id)?.canGiveBond) ? 1 : 0;
        const bMorph = rec.giveBondId && !rec.canGiveBond && (b.items || []).some((it) => gd.item(it.id)?.canGiveBond) ? 1 : 0;
        const aGold = gd.isGolden(a.id) ? 1 : 0;
        const bGold = gd.isGolden(b.id) ? 1 : 0;
        return (
          (bPair - aPair)
          || (bMorph - aMorph)
          || (bGold - aGold)
          || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
          || a.uid - b.uid
        );
      });
    if (cands[0]) {
      tryAction(() => ps.equip(item.uid, cands[0].uid));
    }
  }
}

/**
 * Make one hand slot using priced keep values (never deadlocks unless every hand slot is Infinity-locked).
 * Always tries consumables and item equipping before selling any chess piece.
 */
function makeLastPrepHandRoom(m, ps, gd, endPlan, rates) {
  if (freeSlot(ps.hand) >= 0) return true;
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  if (freeSlot(ps.hand) >= 0) return true;

  equipPrtsItemsFull(m, ps);
  if (freeSlot(ps.hand) >= 0) return true;
  equipAllLooseItemsOntoBoard(m, ps, gd);
  if (freeSlot(ps.hand) >= 0) return true;

  const counts = copyCountMap(gd, ps);
  const cands = [];
  for (const p of ps.hand || []) {
    if (!p || p.kind !== 'chess') continue;
    const itemCount = p.items?.length || 0;
    if (countFreeHand(ps) + 1 < itemCount) continue;
    const val = pieceMarginalKeepValue(m, ps, gd, p, endPlan, rates, counts);
    if (!Number.isFinite(val)) continue;
    cands.push({ p, val, itemCount });
  }
  cands.sort((a, b) => (a.val - b.val) || (a.itemCount - b.itemCount) || (a.p.uid - b.p.uid));
  if (!cands.length) return false;
  return tryAction(() => ps.sell(cands[0].p.uid)) && freeSlot(ps.hand) >= 0;
}

/**
 * Early liquidation before the last-prep cycle: sells every non-locked chess whose keep value
 * is at or below its cash refund (turning dead pre-final pieces into live cash + gross spend + hand slots).
 */
function liquidateLastPrepDeadPieces(m, ps, gd) {
  const endPlan = planEndBonds(m, ps, gd);
  const rates = converterRates(m, ps, gd, ps.allChess(), endPlan.bondRoom);
  const counts = copyCountMap(gd, ps);
  let sold = 0;

  // Un-itemized first so freeing hand slots lets itemized dead pieces drop items cleanly.
  const snapshot = ps.allChess()
    .filter((p) => p?.kind === 'chess')
    .sort((a, b) => (a.items?.length || 0) - (b.items?.length || 0) || a.uid - b.uid);

  for (const p of snapshot) {
    if (!ps.find(p.uid)) continue;
    const refund = pieceSellRefund(gd, p);
    const val = pieceMarginalKeepValue(m, ps, gd, p, endPlan, rates, counts);
    if (!Number.isFinite(val) || val > refund) continue;

    const inHand = ps.hand.some((x) => x?.uid === p.uid);
    const itemCount = p.items?.length || 0;
    if (countFreeHand(ps) + (inHand ? 1 : 0) < itemCount) continue;

    if (tryAction(() => ps.sell(p.uid))) sold++;
  }
  return sold;
}

/**
 * Scan reachable future shops via deterministic RNG foresight for high-EV cascade/bridge targets.
 * Returns `{ reserve, target }` where `reserve` protects enough funds to reach and buy the target
 * only when its EV strictly exceeds buying fodder right now.
 */
function findForesightRouteTarget(m, ps, gd, endPlan, rates) {
  const maxDepth = Math.min(12, Math.max(0, (ps.funds || 0) + (ps.shop?.freeRefreshes || 0) - 1));
  if (maxDepth <= 0) return { reserve: 0, target: null };

  const future = peekFutureShops(m, ps, maxDepth);
  const freeRef = ps.shop?.freeRefreshes || 0;
  const counts = copyCountMap(gd, ps);
  let best = null;

  for (const entry of future) {
    const paidRef = Math.max(0, entry.step - freeRef);
    const refCost = paidRef * (gd.refreshPrice || 1);
    for (const slot of entry.slots || []) {
      if (!slot || slot.sold) continue;
      const price = slot.basePrice ?? 0;
      const routeCost = refCost + price;
      if (routeCost > (ps.funds || 0)) continue;

      let ev = 0;
      if (slot.kind === 'chess') {
        const rec = gd.chess(slot.id);
        if (!rec) continue;
        const base = gd.baseIdOf(slot.id);
        const ownedCopies = counts.get(base) || 0;
        const need = gd.mergeCount(base) || 3;
        if (isObtainUnitSpawner(gd, rec) && ownedCopies + 1 >= need) {
          ev = 180 + (rates.obtainStacksPerUnit * 10);
        } else if (rec.bonds?.some((b) => endPlan.missingTargets.has(b))) {
          const bestLayers = Math.max(...rec.bonds.filter((b) => endPlan.missingTargets.has(b))
            .map((b) => endPlan.bondDetails.get(b)?.projectedLayers || 0));
          if (bestLayers >= 100) ev = bestLayers * 0.9;
        }
      } else if (slot.kind === 'item') {
        const rec = gd.item(slot.id);
        if (!rec) continue;
        const effKey = itemEffectKey(rec);
        if (effKey === UPGRADE_CHAR_EFFECT_KEY) {
          const hasUpgradeTarget = ps.allChess().some((p) => (
            p?.kind === 'chess'
            && !gd.isGolden(p.id)
            && isObtainUnitSpawner(gd, gd.chess(p.id))
          ));
          if (hasUpgradeTarget) ev = 220 + (rates.obtainStacksPerUnit * 12);
        } else if (rec.giveBondId && !rec.canGiveBond && endPlan.missingTargets.has(rec.giveBondId)) {
          const layers = endPlan.bondDetails.get(rec.giveBondId)?.projectedLayers || 0;
          if (layers >= 60) ev = layers * 0.95;
        }
      }

      if (ev <= 0) continue;
      // Compare against spending routeCost on fodder at current converter rate.
      const fodderOpportunity = refCost * Math.max(0.5, rates.spendStacksPerGold);
      if (ev <= fodderOpportunity * 1.15) continue;

      const netScore = ev - fodderOpportunity;
      if (!best || netScore > best.netScore) {
        best = { routeCost, refCost, netScore, slot, step: entry.step };
      }
    }
  }

  return best ? { reserve: best.routeCost, target: best } : { reserve: 0, target: null };
}

function shouldKeepBoughtPiece(m, ps, gd, piece, endPlan, rates) {
  if (!piece || piece.kind !== 'chess') return false;
  const counts = copyCountMap(gd, ps);
  const val = pieceMarginalKeepValue(m, ps, gd, piece, endPlan, rates, counts);
  return !Number.isFinite(val) || val > pieceSellRefund(gd, piece);
}

/**
 * Early liquidation & sell-recruit rotation before the last-prep cycle runs.
 * Frees cash, open hand slots, and rotates sell-recruit items off capped carriers.
 */
export function prepareLastPrepLiquidation(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  prtsTakeOffers(m, ps);
  const endPlan = planEndBonds(m, ps, gd);
  rotateSellRecruitItems(m, ps, gd, endPlan);
  liquidateLastPrepDeadPieces(m, ps, gd);
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  equipPrtsItemsFull(m, ps);
}

/**
 * Closed-form Last-Prep Cycle Generator (Stage C / C.1).
 * When `skipLiquidation` is false, liquidates dead pieces & rotates sell-recruit items first.
 * Then cycles remaining funds to 0g honoring Foresight routing and strict Invariant 2 buy-sell arithmetic.
 */
export function* runPrtsLastPrepCycleSteps(m, ps, { useForesight = true, skipLiquidation = false } = {}) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  if (!skipLiquidation) {
    prepareLastPrepLiquidation(m, ps);
    yield;
  }
  const hasFreeRef = hasFreeRefreshEngine(gd, ps);
  let endPlan = planEndBonds(m, ps, gd);

  for (let step = 0; step < MAX_LAST_PREP_STEPS; step++) {
    useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
    prtsTakeOffers(m, ps);

    endPlan = planEndBonds(m, ps, gd, { extraSpend: ps.funds || 0, extraObtains: Math.max(4, ps.funds || 0) });
    const rates = converterRates(m, ps, gd, ps.allChess(), endPlan.bondRoom);
    const { reserve: routeReserve, target: routeTarget } = useForesight
      ? findForesightRouteTarget(m, ps, gd, endPlan, rates)
      : { reserve: 0, target: null };

    const slots = ps.shop?.slots || [];
    let bestTier1Idx = -1;
    let bestTier1Score = -Infinity;
    let bestTier2Idx = -1;
    let bestTier2Score = -Infinity;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot || slot.sold) continue;
      const price = ps.priceOf(slot);
      if (price > ps.funds) continue;

      if (slot.kind === 'chess') {
        const rec = gd.chess(slot.id);
        if (!rec) continue;
        const refund = pieceSellRefund(gd, { kind: 'chess', id: slot.id });
        const immFunds = estimatedImmediateFunds(gd, ps, rec);
        const completesMerge = typeof ps.completesChessMerge === 'function' && ps.completesChessMerge(slot.id);
        const isMissingActivator = (rec.bonds || []).some((b) => endPlan.missingTargets.has(b));
        const isNetZeroOrProfit = price <= refund + immFunds;
        const isObtainSpawner = isObtainUnitSpawner(gd, rec);
        const isUncappedConv = classifyEngineRole(gd, rec).isConverter
          && converterTargetBonds(gd, rec).some((b) => endPlan.bondRoom(b) > 0);
        const isNeededCopier = classifyEngineRole(gd, rec).isCopyPrepFin
          && rates.uncappedConverters.length > 0
          && rates.copierPieces.length < 2;

        if (isNetZeroOrProfit || completesMerge || isMissingActivator || isObtainSpawner || isUncappedConv || isNeededCopier) {
          if (!isNetZeroOrProfit && !completesMerge && price > ps.funds - routeReserve) {
            // Respect route reserve only for non-free, non-merge Tier 1 buys.
          } else {
            const sc = (isNetZeroOrProfit ? 1000 : 0)
              + (isObtainSpawner ? 700 : 0)
              + (completesMerge ? 600 : 0)
              + (isUncappedConv ? 500 : 0)
              + (isNeededCopier ? 450 : 0)
              + (isMissingActivator ? 400 : 0)
              + (immFunds - Math.max(0, price - refund)) * 40
              - price;
            if (sc > bestTier1Score) {
              bestTier1Score = sc;
              bestTier1Idx = i;
            }
            continue;
          }
        }

        // Tier 2 (Invariant 2 strict arithmetic):
        // - price === 1 (0g net): handled in Tier 1.
        // - price === 2 (1g net for 2 spend + 1 obtain): beats paid refresh on non-free-refresh seats.
        // - price >= 3 (2g+ net): only buy as fodder when direct stacks >= 10 or funds <= price (avoids burning bankroll on 5g->1g).
        if ((rates.hasUncappedSpend || rates.hasUncappedObtain) && price <= ps.funds - routeReserve) {
          const direct = directStacksIntoRoom(m, ps, gd, rec, endPlan);
          const allowPrice = price <= 2
            ? !hasFreeRef
            : (direct >= 10 || ps.funds <= price);
          if (allowPrice) {
            const estObt = estimatedObtainsOnBuy(gd, ps, rec);
            const grossGain = direct + (price * rates.spendStacksPerGold) + (estObt * rates.obtainStacksPerUnit);
            const netCost = Math.max(0.25, Math.max(0, price - refund - immFunds));
            const sc = grossGain / netCost;
            if (sc > bestTier2Score) {
              bestTier2Score = sc;
              bestTier2Idx = i;
            }
          }
        } else if (isImmediateFundsTrait(gd, rec) && price <= ps.funds && immFunds + refund >= price) {
          if (500 > bestTier1Score) {
            bestTier1Score = 500;
            bestTier1Idx = i;
          }
        }
      } else if (slot.kind === 'item') {
        const rec = gd.item(slot.id);
        if (!rec) continue;
        const effKey = itemEffectKey(rec);
        const isUpgrade = effKey === UPGRADE_CHAR_EFFECT_KEY && ps.allChess().some((p) => (
          p?.kind === 'chess' && !gd.isGolden(p.id) && !(itemForbidsDiy(rec) && chessIsDiy(gd.chess(p.id)))
          && (isObtainUnitSpawner(gd, gd.chess(p.id)) || classifyEngineRole(gd, gd.chess(p.id)).isConverter)
        ));
        const isSellRecruit = hasItemBuff(rec, SELL_RECRUIT_EFFECT_KEY);
        const isPlannedEmblem = !!rec.giveBondId && !rec.canGiveBond && endPlan.missingTargets.has(rec.giveBondId);
        const isMorph = !!rec.canGiveBond && endPlan.targetList.some((t) => t.missing > 0 || t.projectedLayers >= 100);

        if (isUpgrade || isSellRecruit || isPlannedEmblem || isMorph) {
          const sc = (isUpgrade ? 900 : 0) + (isSellRecruit ? 850 : 0) + (isPlannedEmblem ? 650 : 0) + (isMorph ? 550 : 0) - price;
          if (sc > bestTier1Score) {
            bestTier1Score = sc;
            bestTier1Idx = i;
          }
        }
      }
    }

    const pickIdx = bestTier1Idx >= 0 ? bestTier1Idx : bestTier2Idx;
    if (pickIdx >= 0) {
      if (freeSlot(ps.hand) < 0 && !makeLastPrepHandRoom(m, ps, gd, endPlan, rates)) {
        // Still try buying only if item/merge fits; otherwise exit to refresh/finish.
        const sl = slots[pickIdx];
        const canMerge = sl?.kind === 'chess' && ps.completesChessMerge?.(sl.id);
        if (!canMerge) break;
      }
      const beforeUids = new Set(ps.allChess().map((p) => p.uid));
      const wasTier2 = bestTier1Idx < 0;
      if (tryAction(() => ps.buy(pickIdx))) {
        prtsTakeOffers(m, ps);
        useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
        if (wasTier2) {
          // Immediately sell back non-kept fodder bought for gross spend + obtains.
          const postEndPlan = planEndBonds(m, ps, gd);
          const postRates = converterRates(m, ps, gd, ps.allChess(), postEndPlan.bondRoom);
          for (const p of ps.allChess()) {
            if (!p || p.kind !== 'chess' || beforeUids.has(p.uid) || !ps.find(p.uid)) continue;
            if ((p.items || []).length > 0) continue;
            if (!shouldKeepBoughtPiece(m, ps, gd, p, postEndPlan, postRates)) {
              tryAction(() => ps.sell(p.uid));
            }
          }
        }
        yield;
        continue;
      }
    }

    // No positive buy left in this shop: free refresh first, else paid refresh when valuable.
    if ((ps.shop?.freeRefreshes || 0) > 0) {
      if (tryAction(() => ps.refresh())) {
        yield;
        continue;
      }
    }
    if (ps.funds >= (gd.refreshPrice || 1)) {
      const worthRoll = !!routeTarget
        || rates.hasUncappedSpend
        || rates.hasUncappedObtain
        || endPlan.missingTargets.size > 0
        || ps.funds >= 2;
      if (worthRoll && tryAction(() => ps.refresh())) {
        yield;
        continue;
      }
    }
    break;
  }

  prtsTakeOffers(m, ps);
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  equipPrtsItemsFull(m, ps);
}

/**
 * Final Last-Prep Board, Item & Spend-to-Zero Polish (Stage C).
 * 1. Equips all remaining loose items onto valid board carriers (Invariant 3).
 * 2. Runs applyHyperMultiplierRig + exact shadow board polish via evalPrtsPrepEndExact
 *    (activating higher-value banked bonds in place of dead capped-target copiers/units).
 * 3. Spends any remaining unspent gold when the band does not keep leftover funds (Invariant 1).
 */
export function finishPrtsLastPrepBoardAndItems(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || !isLastPrep(m, gd)) return;

  equipPrtsItemsFull(m, ps);
  equipAllLooseItemsOntoBoard(m, ps, gd);
  applyHyperMultiplierRig(m, ps);

  // Exact shadow single-swap polish: swap any benched End-Plan activator/converter/copier onto the board
  // whenever doing so strictly increases exact evalPrtsPrepEndExact().activeLayers.
  let bestEval = evalPrtsPrepEndExact(m, ps, ps.board);
  if (bestEval) {
    const endPlan = planEndBonds(m, ps, gd);
    const allHand = (ps.hand || []).filter((p) => p?.kind === 'chess');
    const benchCands = allHand.filter((p) => {
      const rec = gd.chess(p.id);
      if (!rec) return false;
      const tag = classifyEngineRole(gd, rec);
      return endPlan.keepUids.has(p.uid) || tag.isConverter || tag.isCopyPrepFin;
    });

    for (const incoming of benchCands) {
      const inLoc = ps.find(incoming.uid);
      if (!inLoc || inLoc.area === 'board') continue;
      const boardEntries = [...ps.board.entries()].filter(([, p]) => p?.kind === 'chess');
      let bestSwap = null;

      for (const [tileKey, outPiece] of boardEntries) {
        const outRec = gd.chess(outPiece.id);
        if (!outRec) continue;
        // Build hypothetical board map without mutating live ps.board.
        // Place incoming on outPiece's tile if legal, otherwise on the first free legal tile (supports melee<->ranged swaps).
        const trial = new Map(ps.board);
        trial.delete(tileKey);
        const [r, c] = parseTileKey(tileKey);
        const inRec = gd.chess(incoming.id);
        const legal = legalTiles(ps.deployMap(), inRec?.deployPos || inRec?.pos || 'all');
        let targetR = r;
        let targetC = c;
        if (!legal.some(([lr, lc]) => lr === r && lc === c)) {
          const freeTile = legal.find(([lr, lc]) => !trial.has(`${lr},${lc}`));
          if (!freeTile) continue;
          targetR = freeTile[0];
          targetC = freeTile[1];
        }

        trial.set(`${targetR},${targetC}`, incoming);
        const ev = evalPrtsPrepEndExact(m, ps, trial);
        if (ev && ev.activeLayers > bestEval.activeLayers) {
          if (!bestSwap || ev.activeLayers > bestSwap.ev.activeLayers) {
            bestSwap = { tileKey, r: targetR, c: targetC, outPiece, ev };
          }
        }
      }

      if (bestSwap) {
        const handSlot = freeSlot(ps.hand);
        if (handSlot >= 0) {
          const dir = bestSwap.outPiece.dir || 'RIGHT';
          if (tryAction(() => ps.move(bestSwap.outPiece.uid, { area: 'hand', idx: handSlot }))) {
            if (tryAction(() => ps.move(incoming.uid, { area: 'board', row: bestSwap.r, col: bestSwap.c }, dir))) {
              applyHyperMultiplierRig(m, ps);
              const verified = evalPrtsPrepEndExact(m, ps, ps.board);
              if (verified && verified.activeLayers >= bestEval.activeLayers) {
                bestEval = verified;
              }
            }
          }
        }
      }
    }
  }

  // Final spend-to-zero sweep (Invariant 1): unspent gold on the last prep has 0 value.
  const keepsLeftover = Array.isArray(gd.leftoverKeptBands) && gd.leftoverKeptBands.includes(ps.bandId);
  if (!keepsLeftover && ps.funds >= 1) {
    const endPlan = planEndBonds(m, ps, gd);
    const rates = converterRates(m, ps, gd, ps.allChess(), endPlan.bondRoom);
    for (let guard = 0; guard < 20 && ps.funds >= 1; guard++) {
      if (rates.hasUncappedSpend || rates.hasUncappedObtain) {
        let bought = false;
        const slots = ps.shop?.slots || [];
        for (let i = 0; i < slots.length; i++) {
          const sl = slots[i];
          if (!sl || sl.sold || sl.kind !== 'chess') continue;
          const price = ps.priceOf(sl);
          if (price > ps.funds) continue;
          if (freeSlot(ps.hand) < 0 && !makeLastPrepHandRoom(m, ps, gd, endPlan, rates)) break;
          const beforeUids = new Set(ps.allChess().map((p) => p.uid));
          if (tryAction(() => ps.buy(i))) {
            prtsTakeOffers(m, ps);
            for (const p of ps.allChess()) {
              if (!p || p.kind !== 'chess' || beforeUids.has(p.uid) || (p.items || []).length > 0) continue;
              if (!shouldKeepBoughtPiece(m, ps, gd, p, endPlan, rates)) {
                tryAction(() => ps.sell(p.uid));
              }
            }
            bought = true;
            break;
          }
        }
        if (bought) continue;
      } else if (buyOneBossGearOrProjection(m, ps, undefined, { takeOffers: () => prtsTakeOffers(m, ps), allowPartialBanked: false })) {
        continue;
      }
      if (ps.funds >= (gd.refreshPrice || 1) && tryAction(() => ps.refresh())) continue;
      break;
    }
  }

  equipPrtsItemsFull(m, ps);
  equipAllLooseItemsOntoBoard(m, ps, gd);
  applyHyperMultiplierRig(m, ps);
}
