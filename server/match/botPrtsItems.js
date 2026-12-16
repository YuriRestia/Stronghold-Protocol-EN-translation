// server/match/botPrtsItems.js — Item economy for PRTS: immediate consumable cracking,
// co-op/solo Paging Module targeting, Damazti Isomorph bridge pairing, Doctor's Projection upgrades,
// and R15 Hidden Core item hunting. Pure ESM (browser Worker safe).

import {
  effDps,
  faItemMods,
  fieldModel,
  rangeRec,
} from './bot.js';
import { planOf } from './aiPlan.js';
import { freeSlot } from './board.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { itemKey } from './gamedata.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { morphSlotPolicy, ruleOption } from '../../shared/plugins/rules.js';
import {
  gdOf,
  isHealerRec,
  prtsState,
  tryAction,
} from './botPrtsMacro.js';

const COIN_CONSUMABLE_KEYS = new Set([
  'gain_coin_when_round_start',
  'use_equip_gain_coin_when_next_round_start',
  'equip_destory_gain_random_coin',
]);

function itemEffectKey(rec) {
  return rec && Array.isArray(rec.buffs) && rec.buffs[0] && typeof rec.buffs[0].key === 'string'
    ? rec.buffs[0].key
    : '';
}

function canUseItemPiece(m, ps, id) {
  const gd = gdOf(m, ps);
  const rec = gd.item(id);
  if (!rec || rec.booster === true) return false;
  const consume = typeof rec.kind === 'string' && rec.kind.startsWith('consume_on_equip');
  if (rec.itemType === 'MAGIC' || consume) {
    return !m.registry || m.registry.has('item:' + itemKey(id));
  }
  return true;
}

function hasFreeEquipSlot(m, ps, piece, incomingRec = null) {
  const gd = gdOf(m, ps);
  const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
  const items = piece?.items || [];
  return policy.accepts(items, incomingRec)
    && (!policy.occupies(incomingRec) || policy.slotsUsed(items) < policy.slotCap(gd.equipPerChess));
}

function isPriorityStackOrCoinItem(rec) {
  if (!rec) return false;
  const key = itemEffectKey(rec);
  return COIN_CONSUMABLE_KEYS.has(key)
    || key === 'use_equip_reward_char_chess_bond_layer'
    || key === 'use_equip_reward_char_chess_with_same_bond'
    || key === 'use_equip_reward_special_goods_char_chess'
    || key === 'use_equip_reward_char_chess'
    || key === 'equip_round_start_upgrade_char'
    || key === 'use_equip_upgrade_char';
}

function copyCountsMap(gd, ps) {
  const out = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id)) continue;
    const base = gd.baseIdOf(p.id);
    out.set(base, (out.get(base) || 0) + 1);
  }
  return out;
}

function ownedBaseSet(gd, ps) {
  const bases = new Set();
  for (const p of ps.allChess()) bases.add(gd.baseIdOf(p.id));
  return bases;
}

function legalCarriersFor(m, ps, itemRec, preferDeployed = true) {
  const gd = gdOf(m, ps);
  const forbidsDiy = itemForbidsDiy(itemRec);
  const pool = preferDeployed
    ? [...ps.board.values()].filter((p) => p?.kind === 'chess')
    : ps.allChess();
  const list = pool.filter((p) => {
    const rec = gd.chess(p.id);
    if (!rec) return false;
    if (forbidsDiy && chessIsDiy(rec)) return false;
    return true;
  });
  list.sort((a, b) => {
    const ar = hasFreeEquipSlot(m, ps, a, itemRec) ? 1 : 0;
    const br = hasFreeEquipSlot(m, ps, b, itemRec) ? 1 : 0;
    if (br !== ar) return br - ar;
    return a.uid - b.uid;
  });
  return list;
}

function pickIdTagCarrier(m, ps, itemRec, focus, second) {
  const gd = gdOf(m, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  let best = null;
  let bestScore = -Infinity;
  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules);
    let score = free ? 20 : -5;
    if (ps.find(piece.uid)?.area === 'board') score += 4;
    for (const b of bonds) {
      if (b === 'emptyShip') continue;
      if (b === focus) score += 10;
      else if (b === second) score += 6;
      else if (ps.bonds?.[b]?.active) score += 5;
      else score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

function pickSameBondCarrier(m, ps, itemRec, focus, second) {
  const gd = gdOf(m, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  let best = null;
  let bestScore = -Infinity;
  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules);
    const nonEmpty = bonds.filter((b) => b !== 'emptyShip');
    if (!nonEmpty.length) continue;
    let score = free ? 12 : -5;
    if (bonds.includes(focus)) score += 20;
    if (bonds.includes(second)) score += 8;
    for (const b of nonEmpty) {
      if (b !== focus && ps.bonds?.[b]?.active) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

function pickPagingCarrier(m, ps, itemRec, focus) {
  const gd = gdOf(m, ps);
  const ownedBases = ownedBaseSet(gd, ps);
  const counts = copyCountsMap(gd, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  let best = null;
  let bestProb = -1;

  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules).filter((b) => b !== 'emptyShip');
    if (!bonds.length) continue;
    let totalWeight = 0;
    let usefulWeight = 0;
    for (const [id, entry] of m.pool?.entries || []) {
      if (!(entry.left > 0) || entry.tier > ps.shop.level) continue;
      const base = gd.baseIdOf(id);
      const cb = gd.chess(id)?.bonds || [];
      if (!cb.some((b) => bonds.includes(b))) continue;
      totalWeight += entry.left;
      const inFocus = focus && cb.includes(focus);
      const ownedCount = counts.get(base) || 0;
      const completesMerge = ownedCount + 1 >= (gd.mergeCount(base) || 3);
      if (inFocus && (!ownedBases.has(base) || completesMerge)) {
        usefulWeight += entry.left * (completesMerge ? 1.4 : 1.0);
      } else if (!focus && !ownedBases.has(base)) {
        usefulWeight += entry.left * 0.5;
      }
    }
    const pOne = totalWeight > 0 ? Math.min(1, usefulWeight / totalWeight) : 0;
    const pOffer = 1 - (1 - pOne) ** 3 + (bonds.includes(focus) ? 0.05 : 0) + (free ? 0.02 : 0);
    if (pOffer > bestProb) {
      bestProb = pOffer;
      best = piece;
    }
  }
  return best;
}

function pickMimicryCarrier(m, ps, itemRec, focus) {
  const gd = gdOf(m, ps);
  const counts = copyCountsMap(gd, ps);
  const forbidsDiy = itemForbidsDiy(itemRec);
  const poolLeftOf = (base) => (typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool)?.left?.(base) ?? 0;
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');

  const pairs = ps.allChess()
    .filter((p) => {
      if (gd.isGolden(p.id)) return false;
      const rec = gd.chess(p.id);
      if (!rec || (forbidsDiy && chessIsDiy(rec))) return false;
      if (!hasFreeEquipSlot(m, ps, p, itemRec) && !consume) return false;
      const base = gd.baseIdOf(p.id);
      const need = gd.mergeCount(base) || 3;
      const tier = gd.tierOf(p.id) || 1;
      return tier >= 4 && (counts.get(base) || 0) + 1 >= need && poolLeftOf(base) > 0;
    })
    .sort((a, b) => {
      const aFocus = (gd.chess(a.id)?.bonds || []).includes(focus) ? 1 : 0;
      const bFocus = (gd.chess(b.id)?.bonds || []).includes(focus) ? 1 : 0;
      return bFocus - aFocus
        || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
        || a.uid - b.uid;
    });
  return pairs[0] || null;
}

/**
 * Equip and consume coin dolls/piggy bank, ID tags, communicators, paging modules, and T4+ Mimicry
 * immediately so generated funds and free operator offers are available in the same prep step.
 */
export function useImmediateConsumables(m, ps, { takeOffers = null } = {}) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const second = st.second ?? null;
  const keepList = planOf(m, ps).items?.keep;
  const tried = new Set();

  for (let guard = 0; guard < 12; guard++) {
    const pieces = [...ps.hand, ...(ps.temp || [])];
    const item = pieces.find((p) => p && p.kind === 'item' && !tried.has(p.uid) && canUseItemPiece(m, ps, p.id)
      && !keepList?.includes(p.id) && isPriorityStackOrCoinItem(gd.item(p.id)));
    if (!item) break;
    tried.add(item.uid);

    const rec = gd.item(item.id);
    const key = itemEffectKey(rec);
    let target = null;

    if (COIN_CONSUMABLE_KEYS.has(key) || key.includes('gain_coin')) {
      const cands = legalCarriersFor(m, ps, rec, false);
      target = cands.find((p) => hasFreeEquipSlot(m, ps, p, rec)) || null;
    } else if (key === 'use_equip_reward_char_chess_bond_layer') {
      target = pickIdTagCarrier(m, ps, rec, focus, second);
    } else if (key === 'use_equip_reward_char_chess_with_same_bond') {
      target = pickSameBondCarrier(m, ps, rec, focus, second);
    } else if (key === 'use_equip_reward_special_goods_char_chess') {
      target = pickPagingCarrier(m, ps, rec, focus);
    } else if (key === 'use_equip_reward_char_chess') {
      target = pickMimicryCarrier(m, ps, rec, focus);
    } else {
      continue;
    }

    if (!target) continue;
    if (tryAction(() => ps.equip(item.uid, target.uid)) && takeOffers && ps.offers?.length) {
      takeOffers(m, ps);
    }
  }
}

function fundsReserveForItems(m, ps) {
  const gd = gdOf(m, ps);
  if (!gd.leftoverKeptBands?.includes(ps.bandId)) return 0;
  const band = gd.band(ps.bandId);
  const buff = Array.isArray(band?.buffs) ? band.buffs.find((b) => b?.key === 'coin_carry_over') : null;
  const cap = Number(buff?.bb?.capital);
  return Number.isFinite(cap) && cap > 0 ? cap : 5;
}

/**
 * Buy high-priority shop items ahead of legacy's buy loop: Damazti Isomorph, matching bond items
 * for bridges, stack/coin consumables, and boss-round combat equipment when open carrier slots exist.
 */
export function* buyPrtsPriorityItemsSteps(m, ps, { fillOnly = false, takeOffers = null } = {}) {
  if (fillOnly || !ps.isBot || ps.autoplay) return;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const second = st.second ?? null;
  const ownEffect = gd.band(ps.bandId)?.effectRef ?? ps.bandId;
  const bankReserve = fundsReserveForItems(m, ps);

  for (let guard = 0; guard < 6; guard++) {
    if (freeSlot(ps.hand) < 0) break;

    const heldAndEquippedMorph = ps.allChess().some((c) => (c.items || []).some((it) => gd.item(it.id)?.canGiveBond))
      || [...ps.hand, ...(ps.temp || [])].some((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);

    const holdsBondItemFor = (bondId) => [...ps.hand, ...(ps.temp || [])].some(
      (p) => p?.kind === 'item' && !gd.item(p.id)?.canGiveBond && gd.item(p.id)?.giveBondId === bondId
    );

    let bestSlot = -1;
    let bestPriority = 0;

    ps.shop.slots.forEach((slot, idx) => {
      if (!slot || slot.sold || slot.kind !== 'item') return;
      if (!canUseItemPiece(m, ps, slot.id)) return;
      const rec = gd.item(slot.id);
      if (!rec) return;
      const price = ps.priceOf(slot);
      if (price > ps.funds) return;

      let priority = 0;
      if (rec.canGiveBond && m.round >= 5 && m.round < gd.bossRound) {
        if (ps.funds - price >= bankReserve || ps.round?.r === m.round || !bankReserve) {
          priority = 100;
        }
      } else if (rec.giveBondId && !rec.canGiveBond && m.round >= 5 && m.round < gd.bossRound) {
        const matchesFocus = rec.giveBondId === focus || (rec.giveBondId === second && heldAndEquippedMorph);
        if (matchesFocus && (heldAndEquippedMorph || ownEffect === 'band_damaztic' || focus === 'yanShip')
          && !holdsBondItemFor(rec.giveBondId) && ps.funds - price >= bankReserve) {
          priority = 85;
        }
      } else if (m.round >= 4 && m.round < gd.bossRound && isPriorityStackOrCoinItem(rec)) {
        const effKey = itemEffectKey(rec);
        const keepBuffer = Math.max(bankReserve, m.round <= 5 ? 6 : 4);
        const usableNow = effKey !== 'use_equip_reward_char_chess' && effKey !== 'equip_round_start_upgrade_char'
          && effKey !== 'use_equip_upgrade_char';
        if (usableNow && ps.funds - price >= keepBuffer) {
          if (effKey === 'equip_destory_gain_random_coin' || effKey === 'use_equip_gain_coin_when_next_round_start') priority = 78;
          else if (effKey === 'gain_coin_when_round_start') priority = gd.bossRound - m.round >= 5 ? 74 : 0;
          else priority = 72;
        }
      } else if (m.round >= gd.bossRound && faItemMods(rec)) {
        const carriers = [...ps.board.values()].filter((p) => {
          if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, rec)) return false;
          const c = gd.chess(p.id);
          return c && !isHealerRec(c) && c.attackKind !== 'none'
            && !(p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId);
        });
        if (carriers.length && ps.funds - price >= bankReserve) priority = 60 + (rec.tier || 1);
      }

      if (priority > bestPriority) {
        bestPriority = priority;
        bestSlot = idx;
      }
    });

    if (bestSlot < 0) break;
    if (!tryAction(() => ps.buy(bestSlot))) break;
    yield;
    useImmediateConsumables(m, ps, { takeOffers });
  }
}

function scoreMorphBridgeTarget(m, ps, piece, targetBond, model) {
  const gd = gdOf(m, ps);
  const rec = gd.chess(piece.id);
  if (!rec) return -Infinity;
  let score = (gd.tierOf(piece.id) || 1) * 5 + (gd.isGolden(piece.id) ? 18 : 0);
  if (rec.diyFor) score += 28;
  score += Math.min(20, effDps(model, rangeRec(ps, rec)) / 80);

  // Check if adding +1 targetBond count pushes a bond threshold.
  const currentBonds = computeBonds(gd, {
    board: ps.board,
    hand: ps.hand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });
  const count = currentBonds[targetBond]?.count || 0;
  const th = gd.bond(targetBond)?.thresholds || [];
  if (th.includes(count + 1)) score += 30;
  return score;
}

function equipDamaztiBridges(m, ps) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const model = fieldModel(m, ps);
  const looseMorphs = [...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);
  if (!looseMorphs.length) return;

  const looseBondItems = [...ps.hand, ...(ps.temp || [])].filter(
    (p) => p?.kind === 'item' && gd.item(p.id)?.giveBondId && !gd.item(p.id)?.canGiveBond
  );

  for (const morph of looseMorphs) {
    if (!ps.find(morph.uid)) continue;
    const morphRec = gd.item(morph.id);
    const deployed = [...ps.board.values()].filter((p) => p?.kind === 'chess');

    // Case 1: Deployed carrier already has a giveBondId item and space for Damazti Isomorph.
    let bestExisting = null;
    let bestExistingScore = -Infinity;
    for (const p of deployed) {
      const items = p.items || [];
      const existingBondItem = items.map((it) => gd.item(it.id)).find((r) => r?.giveBondId && !r?.canGiveBond);
      if (!existingBondItem) continue;
      if (items.some((it) => gd.item(it.id)?.canGiveBond)) continue;
      if (!hasFreeEquipSlot(m, ps, p, morphRec)) continue;
      if (itemForbidsDiy(morphRec) && chessIsDiy(gd.chess(p.id))) continue;
      const sc = scoreMorphBridgeTarget(m, ps, p, existingBondItem.giveBondId, model);
      if (sc > bestExistingScore) {
        bestExistingScore = sc;
        bestExisting = p;
      }
    }
    if (bestExisting && tryAction(() => ps.equip(morph.uid, bestExisting.uid))) {
      continue;
    }

    // Case 2: Pair morph + loose bond item onto highest-value eligible carry (preferring DIY carry lacking target bond).
    let bestPair = null;
    let bestPairScore = -Infinity;
    for (const bondItem of looseBondItems) {
      if (!ps.find(bondItem.uid)) continue;
      const bRec = gd.item(bondItem.id);
      const targetBond = bRec?.giveBondId;
      if (!targetBond) continue;

      const pool = focus && targetBond === focus ? deployed : [...ps.allChess()];
      for (const p of pool) {
        const rec = gd.chess(p.id);
        if (!rec) continue;
        if (itemForbidsDiy(bRec) && chessIsDiy(rec)) continue;
        if (itemForbidsDiy(morphRec) && chessIsDiy(rec)) continue;
        if (pieceBonds(gd, p, m.rules).includes(targetBond)) continue;
        if ((p.items || []).some((it) => gd.item(it.id)?.canGiveBond)) continue;
        const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
        const used = policy.slotsUsed(p.items || []) + (policy.occupies(bRec) ? 1 : 0) + (policy.occupies(morphRec) ? 1 : 0);
        if (used > policy.slotCap(gd.equipPerChess)) continue;
        let sc = scoreMorphBridgeTarget(m, ps, p, targetBond, model);
        if (targetBond === focus) sc += 25;
        if (ps.find(p.uid)?.area !== 'board') sc -= 20;
        if (sc > bestPairScore) {
          bestPairScore = sc;
          bestPair = { p, bondItem };
        }
      }
    }
    if (bestPair && tryAction(() => ps.equip(bestPair.bondItem.uid, bestPair.p.uid))) {
      tryAction(() => ps.equip(morph.uid, bestPair.p.uid));
    }
  }
}

function equipDoctorsProjection(m, ps) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  for (const item of [...ps.hand, ...(ps.temp || [])]) {
    if (!item || item.kind !== 'item') continue;
    const rec = gd.item(item.id);
    const key = itemEffectKey(rec);
    if (key !== 'use_equip_upgrade_char' && key !== 'equip_round_start_upgrade_char') continue;
    const immediate = key === 'use_equip_upgrade_char';
    const minTier = m.round >= gd.bossRound ? 1 : (immediate && m.round >= 12 ? 4 : 5);
    const forbidsDiy = itemForbidsDiy(rec);
    const candidates = [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]
      .filter((p) => {
        if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) return false;
        const r = gd.chess(p.id);
        if (!r || (forbidsDiy && chessIsDiy(r))) return false;
        return (gd.tierOf(p.id) || 1) >= minTier || (immediate && m.round >= gd.bossRound - 1);
      })
      .sort((a, b) => {
        const aDiy = gd.chess(a.id)?.diyFor ? 1 : 0;
        const bDiy = gd.chess(b.id)?.diyFor ? 1 : 0;
        const aFocus = focus && (gd.chess(a.id)?.bonds || []).includes(focus) ? 1 : 0;
        const bFocus = focus && (gd.chess(b.id)?.bonds || []).includes(focus) ? 1 : 0;
        const aBoard = ps.find(a.uid)?.area === 'board' ? 1 : 0;
        const bBoard = ps.find(b.uid)?.area === 'board' ? 1 : 0;
        return bDiy - aDiy
          || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
          || bFocus - aFocus
          || bBoard - aBoard
          || a.uid - b.uid;
      });
    if (candidates[0]) {
      tryAction(() => ps.equip(item.uid, candidates[0].uid));
    }
  }
}

/**
 * Equip PRTS priority items (consumables, Damazti Isomorph bridges, Doctor's Projection),
 * letting legacy's equipItems handle remaining gear/cells/Arts cleanly afterwards.
 */
export function equipPrtsItems(m, ps) {
  useImmediateConsumables(m, ps);
  equipDamaztiBridges(m, ps);
  equipDoctorsProjection(m, ps);
}

/**
 * R15 Hidden Core item hunt (mirroring R14 faItemHunt on the hidden round when legacy skips it):
 * sell non-BOARD_AND_DECK bench units without items, then spend remaining funds refreshing/buying damage items.
 */
export function prtsHiddenCoreItemHunt(m, ps) {
  const gd = gdOf(m, ps);
  if (m.round !== gd.hiddenRound || m.round === gd.bossRound) return;
  if (!ps.isBot || ps.autoplay) return;

  for (const p of [...ps.hand]) {
    if (!p || p.kind !== 'chess' || (p.items || []).length) continue;
    const c = gd.chess(p.id);
    const keepForDeck = (c?.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK');
    if (keepForDeck || c?.diyFor) continue;
    tryAction(() => ps.sell(p.uid));
  }

  const reserve = fundsReserveForItems(m, ps);
  const model = fieldModel(m, ps, true);

  const equipHeldBossItems = () => {
    for (const item of [...ps.hand, ...(ps.temp || [])]) {
      if (!item || item.kind !== 'item') continue;
      const rec = gd.item(item.id);
      if (!rec || (!faItemMods(rec) && itemEffectKey(rec) !== 'use_equip_upgrade_char')) continue;
      let best = null;
      let bestVal = -Infinity;
      for (const p of ps.board.values()) {
        if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, rec)) continue;
        if ((p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId)) continue;
        const c = gd.chess(p.id);
        if (!c || isHealerRec(c) || c.attackKind === 'none') continue;
        if (itemForbidsDiy(rec) && chessIsDiy(c)) continue;
        const v = (gd.isGolden(p.id) ? 500 : 0) + (c.diyFor ? 400 : 0) + effDps(model, rangeRec(ps, c));
        if (v > bestVal) {
          bestVal = v;
          best = p;
        }
      }
      if (best) tryAction(() => ps.equip(item.uid, best.uid));
    }
  };

  equipHeldBossItems();
  for (let guard = 0; guard < 30; guard++) {
    if (freeSlot(ps.hand) < 0) break;
    const slotIdx = ps.shop.slots.findIndex((slot) => {
      if (!slot || slot.sold || slot.kind !== 'item') return false;
      const price = ps.priceOf(slot);
      if (price > ps.funds - reserve) return false;
      const rec = gd.item(slot.id);
      if (!rec || !faItemMods(rec)) return false;
      return [...ps.board.values()].some((p) => {
        if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, rec)) return false;
        const c = gd.chess(p.id);
        return c && !isHealerRec(c) && c.attackKind !== 'none'
          && !(p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId);
      });
    });
    if (slotIdx >= 0) {
      if (!tryAction(() => ps.buy(slotIdx))) break;
      equipHeldBossItems();
      continue;
    }
    const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (ps.funds < cost + 1 + reserve || !tryAction(() => ps.refresh())) break;
  }
}
