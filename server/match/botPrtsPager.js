// server/match/botPrtsPager.js — PRTS's Kjerag assembly on Jessica (杰西卡): the solo Abyss seat on Jessica builds
// Kjerag (谢拉格) from round 1, written as an "assembly target" in the pattern of the Investor assembly
// (botPrtsRoles.js investorShopPick / investorOfferPick / investorKeepUids, botPrtsEconomy.js buyInvestorMembersFirst).
//
// Salvaged from the legacy bot's pager rules (bot.js pagerSeat, pagerPlan, pagerKeeps, pagerBuy, pagerRefresh,
// pagerShowsMissing, pagerCarrier, pagerUse, maybeFreeze's pager clause, takeOffers' pager pick) for the PRTS split
// (package 1b). Not wired yet: nothing calls these functions until package 1c.
//
// The functions work for every seat the profile plays, a human seat under AI control included, and create the PRTS
// state they need. Sales go through botPrtsPrepEnd.js's gate (isSaleLocked plus the caller's `isProtected`); the
// caller's protection should include pagerKeepUids, the last copy of each owned member.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { freeSlot } from './board.js';
import { pieceBonds } from './bondsMeta.js';
import {
  bandEffectId,
  fundsReserveOf,
  gdOf,
  isBondBlocked,
  poolReachCount,
  prtsState,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import { prtsEquip } from './botPrtsHumanItems.js';
import { itemEffectKey } from './botPrtsItems.js';
import { designatedPrtsRole, hyperLevelCapOf, levelTargetsOf } from './botPrtsRoles.js';
import { prtsPrepState, prtsSellWeakest } from './botPrtsPrepEnd.js';

/** Jessica's band, the Kjerag bond and the Paging Module's effect [src: server/match/bot.js:328-330]. */
export const PAGER_BAND = 'band_jesica';
export const KJERAG_BOND = 'kjeragShip';
export const PAGER_ITEM_KEY = 'use_equip_reward_special_goods_char_chess';

/** At most this many hunt refreshes a prep, before the level-up [src: server/match/bot.js:2626 PAGER_REFRESHES]. */
const PAGER_REFRESHES = 4;

/** A hunt refresh only while one refresh shows a missing member with this chance or more [src: server/match/bot.js:2628]. */
const PAGER_REFRESH_CHANCE = 0.15;

/** Paging Module uses per call: each use equips one module and takes its offer [src: server/match/bot.js:2410]. */
const PAGER_USE_GUARD = 4;

/** The highest shop tier the reach count looks at: PRTS's own Jessica draft reads tiers up to 6 [src: server/match/botPrtsMacro.js:473]. */
const REACH_MAX_TIER = 6;

/** True when chess `id` is a Kjerag member (from the game data's bond list). */
export function isKjeragMemberId(gd, id) {
  return (gd?.chess(id)?.bonds || []).includes(KJERAG_BOND);
}

/** Base ids of the Kjerag members the seat owns (board, hand and temp). */
export function ownedKjeragBases(gd, ps) {
  const bases = new Set();
  for (const p of ps.allChess()) {
    if (p?.kind === 'chess' && isKjeragMemberId(gd, p.id)) bases.add(gd.baseIdOf(p.id));
  }
  return bases;
}

/**
 * True when the seat can be the Jessica seat at all: a solo Abyss match, the seat's band is Jessica (or a plugin band
 * built on her), Kjerag is on, round 1 or later [src: server/match/bot.js:368-372].
 */
function pagerEligible(m, ps) {
  if (!ps || !m.isSolo || m.difficulty !== 'ABYSS' || !(m.round >= 1)) return false;
  const gd = gdOf(m, ps);
  return bandEffectId(gd, ps.bandId) === PAGER_BAND && !isBondBlocked(m, gd, KJERAG_BOND);
}

/**
 * True when the seat builds Kjerag on Jessica. Decided at the seat's first look and kept in its state
 * (`ps.botStrategyState.prts.pagerSeat`), as legacy keeps it [src: server/match/bot.js:362-366]: the owned members plus
 * the members the pool can still bring reach the top threshold. A Jessica seat where they no longer can plays as any
 * other seat.
 */
export function isPagerSeat(m, ps) {
  if (!pagerEligible(m, ps)) return false;
  const st = prtsState(ps);
  if (typeof st.pagerSeat !== 'boolean') {
    const gd = gdOf(m, ps);
    const owned = ownedKjeragBases(gd, ps);
    const reach = owned.size + poolReachCount(m, gd, KJERAG_BOND, owned, REACH_MAX_TIER);
    st.pagerSeat = reach >= topBondThreshold(gd, KJERAG_BOND);
  }
  return st.pagerSeat;
}

/** True while the Jessica seat owns fewer distinct Kjerag members than the top threshold [src: server/match/bot.js:648-654]. */
export function isAssemblingKjerag(m, ps) {
  if (!isPagerSeat(m, ps)) return false;
  const gd = gdOf(m, ps);
  return ownedKjeragBases(gd, ps).size < topBondThreshold(gd, KJERAG_BOND);
}

/**
 * The funds of this round's planned level-ups: every step toward the seat's own level target this round (a free one
 * first, then the paid ones), as legacy's plannedLevelFunds [src: server/match/bot.js:2640-2648], on PRTS's level
 * curve (botPrtsRoles.js levelTargetsOf and the hyper seat's cap).
 */
export function pagerPlannedLevelFunds(m, ps) {
  const gd = gdOf(m, ps);
  const role = designatedPrtsRole(m, ps);
  const targets = levelTargetsOf(m, ps, role);
  const round = Math.max(0, m.round ?? 0);
  const target = Math.min(targets[Math.min(targets.length - 1, round)], hyperLevelCapOf(m, ps, role), gd.maxShopLevel);
  let funds = 0;
  for (let level = ps.shop.level; level < target; level++) {
    funds += Math.max(0, level === ps.shop.level ? ps.shop.upgradePrice : gd.upgradeBase(level) ?? 0);
  }
  return funds;
}

/**
 * Of `slots` (an offer's or the shop's), the index of a Kjerag member whose base the seat does not own yet, the higher
 * tier first; -1 when none. `maxPrice` limits shop slots (offer options are free).
 */
function missingKjeragSlot(gd, ps, slots, maxPrice = Infinity) {
  const owned = ownedKjeragBases(gd, ps);
  let best = -1;
  let bestTier = -1;
  (slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess' || !isKjeragMemberId(gd, slot.id)) return;
    if (owned.has(gd.baseIdOf(slot.id))) return;
    if (maxPrice !== Infinity && ps.priceOf(slot) > maxPrice) return;
    const tier = gd.tierOf(slot.id) || 0;
    if (tier > bestTier) {
      bestTier = tier;
      best = idx;
    }
  });
  return best;
}

/**
 * The option of a merge reward / special offer the assembling Jessica seat takes: a member it does not own yet, the
 * higher tier first [src: server/match/bot.js:2348-2352]; -1 when none or the seat is not assembling.
 */
export function pagerOfferPick(m, ps, offer) {
  if (!offer || !isAssemblingKjerag(m, ps)) return -1;
  return missingKjeragSlot(gdOf(m, ps), ps, offer.slots);
}

/**
 * The shop slot the assembling Jessica seat buys: an unowned member, the higher tier first, that it can pay while
 * keeping the funds of the round's planned level-ups [src: server/match/bot.js:2655-2667] and `reserve`; -1 otherwise.
 */
export function pagerShopPick(m, ps, { reserve = 0 } = {}) {
  if (!isAssemblingKjerag(m, ps)) return -1;
  const cap = ps.funds - pagerPlannedLevelFunds(m, ps) - reserve;
  return missingKjeragSlot(gdOf(m, ps), ps, ps.shop?.slots, cap);
}

/**
 * Uids the Jessica seat never sells or drops: the last copy of each Kjerag member it owns [src:
 * server/match/bot.js:657-662]. Empty for every other seat.
 */
export function pagerKeepUids(m, ps) {
  const keep = new Set();
  if (!isPagerSeat(m, ps)) return keep;
  const gd = gdOf(m, ps);
  const byBase = new Map();
  for (const p of ps.allChess()) {
    if (p?.kind !== 'chess' || !isKjeragMemberId(gd, p.id)) continue;
    const base = gd.baseIdOf(p.id);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(p.uid);
  }
  for (const uids of byBase.values()) {
    if (uids.length === 1) keep.add(uids[0]);
  }
  return keep;
}

/** True when `piece` is one of the seat's pagerKeepUids. */
export function prtsPagerKeeps(m, ps, piece) {
  return !!piece && pagerKeepUids(m, ps).has(piece.uid);
}

/** True when the shop shows an unowned Kjerag member the assembling seat still needs [src: server/match/bot.js:2679-2684]. */
export function pagerShowsMissing(m, ps) {
  if (!isAssemblingKjerag(m, ps)) return false;
  return missingKjeragSlot(gdOf(m, ps), ps, ps.shop?.slots) >= 0;
}

/**
 * The assembling Jessica seat buys every unowned member the shop shows that pagerShopPick allows; a full hand first
 * sells its weakest single the gate allows (a piece gained this round or not seen yet last, never a piece carrying
 * equipment, whose items would fill the slot again) [src: server/match/bot.js:2669-2673]. `takeOffers(m, ps)`: the
 * caller's offer pick, run after each buy (a purchase may complete a merge). A no-op for every other seat.
 * @param {{ reserve?: number, isProtected?: Function, pieceValue?: Function, takeOffers?: Function|null }} [opts]
 * @returns {number} how many members it bought
 */
export function prtsBuyMissingKjerag(m, ps, { reserve = 0, isProtected, pieceValue = null, takeOffers = null } = {}) {
  if (!ps?.shop?.slots) return 0;
  const sale = { isProtected, pieceValue, handOnly: true, keepCarriers: true };
  let bought = 0;
  // each purchase adds a member base the seat did not own, so the shop's slot count bounds the loop
  for (let guard = 0; guard < ps.shop.slots.length; guard++) {
    const idx = pagerShopPick(m, ps, { reserve });
    if (idx < 0) break;
    if (freeSlot(ps.hand) < 0 && !prtsSellWeakest(m, ps, { ...sale, keepFresh: true })) prtsSellWeakest(m, ps, sale);
    if (freeSlot(ps.hand) < 0) break;
    // a sale returns at least 1 fund: the slot stays affordable
    if (!tryAction(() => ps.buy(idx))) break;
    bought++;
    if (typeof takeOffers === 'function') takeOffers(m, ps);
  }
  return bought;
}

/**
 * Whether one extra hunt refresh is worth it now, as legacy's pagerRefresh rule [src: server/match/bot.js:2692-2711]:
 * the seat is assembling, at most PAGER_REFRESHES hunt refreshes this prep, the shop shows no missing member, one
 * refresh shows one with a chance of PAGER_REFRESH_CHANCE or more (the copy-weighted roll over the level's chess slots),
 * and the funds after it still pay the planned level-ups plus the cheapest missing member and the funds reserve.
 */
export function pagerRefreshWanted(m, ps) {
  if (!isAssemblingKjerag(m, ps)) return false;
  if (prtsPrepState(m, ps).pagerRefreshes >= PAGER_REFRESHES || pagerShowsMissing(m, ps)) return false;
  const gd = gdOf(m, ps);
  const owned = ownedKjeragBases(gd, ps);
  let minPrice = Infinity;
  let total = 0;
  let miss = 1;
  const slots = gd.shopSlots(ps.shop.level).chess;
  for (const [, e] of m.pool.entries) {
    if (e.left > 0 && e.tier <= ps.shop.level) total += e.left;
  }
  for (const [id, e] of m.pool.entries) {
    if (!(e.left > 0) || e.tier > ps.shop.level || owned.has(id) || !isKjeragMemberId(gd, id)) continue;
    minPrice = Math.min(minPrice, ps.priceOf({ kind: 'chess', id, basePrice: gd.chessPrice(id) }));
    if (total > 0) miss *= (1 - e.left / total) ** slots;
  }
  if (!Number.isFinite(minPrice) || 1 - miss < PAGER_REFRESH_CHANCE) return false;
  const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
  return ps.funds - cost >= pagerPlannedLevelFunds(m, ps) + minPrice + fundsReserveOf(m, ps);
}

/** One hunt refresh when pagerRefreshWanted says so, counted in this prep's state. True when it refreshed. */
export function prtsPagerRefresh(m, ps) {
  if (!pagerRefreshWanted(m, ps) || !tryAction(() => ps.refresh())) return false;
  prtsPrepState(m, ps).pagerRefreshes++;
  return true;
}

/**
 * Freezes the shop (free) when it shows a missing member the assembling seat did not buy, so it stays for the next
 * round (legacy's maybeFreeze pager clause [src: server/match/bot.js:2479-2480], run after the buys). True when it froze.
 */
export function prtsPagerFreeze(m, ps) {
  if (ps.shop.frozen || !pagerShowsMissing(m, ps)) return false;
  return tryAction(() => ps.freeze());
}

/**
 * The Paging Module's carrier: the owned Kjerag member whose offer (three distinct chess sharing a bond with it as
 * equipped, copy-weighted, tier at most the shop level) most likely shows an unowned member, 1 - (1 - q)^3 with q the
 * unowned members' copies over the copies of every chess sharing a bond with it [src: server/match/bot.js:2385-2404].
 * null without a member.
 */
export function pagerCarrier(m, ps) {
  const gd = gdOf(m, ps);
  const owned = ownedKjeragBases(gd, ps);
  let best = null;
  let bestP = -1;
  for (const p of ps.allChess()) {
    const bonds = pieceBonds(gd, p, m.rules);
    if (!bonds.includes(KJERAG_BOND)) continue;
    let all = 0;
    let miss = 0;
    for (const [id, e] of m.pool.entries) {
      if (!(e.left > 0) || e.tier > ps.shop.level) continue;
      const cb = gd.chess(id)?.bonds || [];
      if (!cb.some((b) => bonds.includes(b))) continue;
      all += e.left;
      if (cb.includes(KJERAG_BOND) && !owned.has(id)) miss += e.left;
    }
    const P = all > 0 ? 1 - (1 - miss / all) ** 3 : 0;
    if (P > bestP + 1e-9) {
      bestP = P;
      best = p;
    }
  }
  return best;
}

/**
 * At the prep start the assembling Jessica seat equips a held Paging Module at once and takes its offer, as legacy's
 * pagerUse [src: server/match/bot.js:2408-2418]. `takeOffers(m, ps)`: the caller's offer pick. Returns how many it used.
 */
export function prtsUsePager(m, ps, { takeOffers = null } = {}) {
  const gd = gdOf(m, ps);
  let used = 0;
  for (let guard = 0; guard < PAGER_USE_GUARD; guard++) {
    if (!isAssemblingKjerag(m, ps)) break;
    const item = [...ps.hand, ...ps.temp].find((q) => q && q.kind === 'item' && itemEffectKey(gd.item(q.id)) === PAGER_ITEM_KEY);
    const carrier = item && pagerCarrier(m, ps);
    if (!carrier || !prtsEquip(m, ps, item, carrier)) break;
    used++;
    if (typeof takeOffers === 'function') takeOffers(m, ps);
  }
  return used;
}
