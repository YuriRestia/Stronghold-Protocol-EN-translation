// server/match/botPrtsEngine.js — Natural-Start Infinite & Positional Multiplier Engine Helpers for PRTS:
// inspects unbanned engine bonds (Investor / Foresight / Marvel / Kazimierz), activates hand-counting engines,
// executes bounded net-positive / high-stack cycle bursts from natural R6-R14 starts, and flags positional multipliers.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { freeSlot } from './board.js';
import { gainCountLayers } from './bot.js';
import { gdOf, isBondBlocked, tryAction } from './botPrtsMacro.js';

export const ENGINE_BONDS = Object.freeze(['investShip', 'visiShip', 'miraShip']);

export const STOCKFISH_KEY_MULTIPLIERS = Object.freeze(new Set([
  'chess_char_5_12_a',
  'chess_char_6_16_a',
  'chess_char_5_17_a',
  'chess_char_5_11_a',
]));

export const PROJECTION_ENGINE_BASES = Object.freeze(new Set([
  'chess_char_5_12_a',
  'chess_char_6_16_a',
  'chess_char_5_17_a',
  'chess_char_5_11_a',
  'chess_char_5_10_a',
  'chess_char_5_01_a',
  'chess_char_5_19_a',
]));

export const STOCKFISH_ENGINE_BASES = Object.freeze(new Set([
  'chess_char_3_04_a',
  'chess_char_2_19_a',
  'chess_char_5_17_a',
  'chess_char_5_14_a',
  'chess_char_4_04_a',
  'chess_char_5_21_a',
  'chess_char_5_01_a',
  'chess_char_3_03_a',
  'chess_char_5_12_a',
  'chess_char_5_11_a',
  'chess_char_6_16_a',
  'chess_char_2_04_a',
]));

const MULTIPLIER_GARRISON_KEYS = new Set([
  'SERVER_ADD_BOND_ROUND_COIN_COST',
  'SERVER_TRIGGER_ANOTHER',
  'SERVER_FRONT_SAME_EFFECT_PREP_FIN',
  'SERVER_FRONT_SAME_EFFECT_PREP_START',
  'SERVER_MOST_BOND',
  'SERVER_ADD_BOND_POSITION',
  'SERVER_ADD_BOND_METHOD',
  'SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER',
]);

const COIN_ITEM_RE = /^chess_item_1_03_e_/;

const ASHLOCK_BASE = 'chess_char_2_18_a';
const FLAMETAIL_BASE = 'chess_char_4_19_a';
const SWIRE_BASE = 'chess_char_3_03_a';
const PROVENCE_BASE = 'chess_char_1_07_a';
const TEXAS_BASE = 'chess_char_1_08_a';
const GREYY_BASE = 'chess_char_1_14_a';
const EXUSIAI_BASE = 'chess_char_3_01_a';
const EXUSIAI2_BASE = 'chess_char_6_13_a';
const WILDMANE_BASE = 'chess_char_1_19_a';

export function isHandEngineBond(gd, bondId) {
  return ENGINE_BONDS.includes(bondId) && gd?.bond?.(bondId)?.countMode === 'BOARD_AND_DECK';
}

export function isMultiplierGarrisonKey(key) {
  return MULTIPLIER_GARRISON_KEYS.has(key);
}

const PREP_FIN_PRINTER_KEYS = new Set([
  'SERVER_ADD_BOND_ROUND_COIN_COST',
  'SERVER_ADD_BOND_METHOD',
  'SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER',
  'SERVER_ADD_BOND_CHESS_ALL',
]);

const PREP_START_PRINTER_KEYS = new Set([
  'SERVER_MOST_BOND',
  'SERVER_ADD_BOND_POSITION',
  'SERVER_ADD_BOND_CHESS_ALL',
]);

const ENGINE_SEAT_BAND_ORDER = Object.freeze([
  'band_mlyss',
  'band_duyaoy',
  'band_cannot',
  'band_justin',
  'band_jesica',
  'band_lisa',
]);

export function isDesignatedEngineSeat(m, ps) {
  if (!ps) return false;
  if (m?.isSolo) return true;
  const alive = (m?.order || []).filter((p) => p && p.alive !== false && p.bandId !== 'band_amedic');
  if (!alive.length) return true;
  const ranked = alive.slice().sort((a, b) => {
    const ia = ENGINE_SEAT_BAND_ORDER.indexOf(a.bandId);
    const ib = ENGINE_SEAT_BAND_ORDER.indexOf(b.bandId);
    const ra = ia >= 0 ? ia : 99;
    const rb = ib >= 0 ? ib : 99;
    return ra - rb || a.seat - b.seat;
  });
  return ranked[0] === ps;
}

export function hasPrepFinPrinter(gd, ps) {
  if (!gd || !ps) return false;
  for (const p of ps.allChess()) {
    const rec = gd.chess(p.id);
    for (const gid of rec?.garrisonIds || []) {
      const g = gd.garrison(gid);
      if (g?.eventType === 'SERVER_PREP_FIN' && PREP_FIN_PRINTER_KEYS.has(g.effectKey)) return true;
    }
  }
  return false;
}

export function hasPrepStartPrinter(gd, ps) {
  if (!gd || !ps) return false;
  for (const p of ps.allChess()) {
    const rec = gd.chess(p.id);
    for (const gid of rec?.garrisonIds || []) {
      const g = gd.garrison(gid);
      if (g?.eventType === 'SERVER_PREP_START' && PREP_START_PRINTER_KEYS.has(g.effectKey)) return true;
    }
  }
  return false;
}

export function isMultiplierUnit(gd, rec) {
  if (!gd || !rec) return false;
  for (const gid of rec.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (g && MULTIPLIER_GARRISON_KEYS.has(g.effectKey)) return true;
  }
  return false;
}

export function isCoinItemId(id) {
  return COIN_ITEM_RE.test(String(id || ''));
}

export function topUncappedActiveBond(ps, cap = BOND_LAYER_CAP) {
  const gd = ps?.gd;
  if (!gd) return null;
  let best = null;
  let bestLayers = -1;
  for (const id of gd.bondIds || []) {
    const b = ps.bonds?.[id];
    const l = ps.layers?.[id] ?? 0;
    if (!b?.active || l >= cap) continue;
    if (l > bestLayers) {
      bestLayers = l;
      best = id;
    }
  }
  return best;
}

/**
 * Inspect disabledBonds (public match state) to classify the seed's economic ceiling.
 */
export function engineOpportunity(m, ps) {
  const gd = gdOf(m, ps);
  const hasInvest = !isBondBlocked(m, gd, 'investShip');
  const hasVisi = !isBondBlocked(m, gd, 'visiShip');
  const hasMira = !isBondBlocked(m, gd, 'miraShip');
  const hasKaz = !isBondBlocked(m, gd, 'kazimierzShip');
  const canInfinite = hasInvest && (hasVisi || hasMira) && hasKaz;
  const mode = canInfinite ? 'infinite' : (hasInvest || hasVisi || hasMira) ? 'econ_hybrid' : 'pos_stack';
  return { hasInvest, hasVisi, hasMira, hasKaz, canInfinite, mode };
}

/**
 * Unbanned Investor/Foresight/Marvel bonds on `rec` that are currently inactive and would gain a new distinct base.
 */
export function neededHandEngineBonds(m, ps, rec) {
  if (!rec || !ps || m.round < 7 || ps.lp < 20) return [];
  const gd = gdOf(m, ps);
  const base = gd.baseIdOf(rec.id || rec.chessId || '');
  if (!base) return [];
  const designated = isDesignatedEngineSeat(m, ps);

  const ownedBases = new Set();
  const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
  for (const p of ps.allChess()) {
    const pb = gd.baseIdOf(p.id);
    if (pb === base) return [];
    if (ownedBases.has(pb)) continue;
    ownedBases.add(pb);
    for (const eb of gd.chess(p.id)?.bonds || []) {
      if (ownedByBond.has(eb)) ownedByBond.set(eb, ownedByBond.get(eb) + 1);
    }
  }

  const candidateBonds = [];
  for (const b of rec.bonds || []) {
    if (!ENGINE_BONDS.includes(b) || isBondBlocked(m, gd, b) || ps.bonds?.[b]?.active) continue;
    const th = gd.bond(b)?.thresholds?.[0] ?? 2;
    const count = ownedByBond.get(b) || 0;
    if (count === th - 1) candidateBonds.push(b);
  }
  if (candidateBonds.length) return candidateBonds;

  if (designated && (rec.tier || 1) <= 2) {
    const bridges = (rec.bonds || []).filter((b) => ENGINE_BONDS.includes(b)
      && !isBondBlocked(m, gd, b) && !ps.bonds?.[b]?.active);
    if (bridges.length >= 2) return bridges;
  }
  return [];
}

const CYCLE_SHOP_BASES = new Set([
  FLAMETAIL_BASE,
  SWIRE_BASE,
  ASHLOCK_BASE,
  EXUSIAI_BASE,
  EXUSIAI2_BASE,
  PROVENCE_BASE,
  TEXAS_BASE,
  GREYY_BASE,
]);

/**
 * True when natural board/hand economy reaches a profit or high-velocity cycle liftoff point.
 */
export function shouldRunNaturalInfinite(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || m.round < 6 || m.round > gd.bossRound) return false;
  const investActive = !!ps.bonds?.investShip?.active;
  const miraActive = !!ps.bonds?.miraShip?.active;
  const visiActive = !!ps.bonds?.visiShip?.active;
  const miraL = ps.layers?.miraShip || 0;
  const visiL = ps.layers?.visiShip || 0;

  if (visiActive && visiL >= 150 && ps.funds >= 3) return true;
  if (investActive && ((miraActive && miraL >= 80) || (visiActive && visiL >= 80) || ps.shop.freeRefreshes >= 2)) {
    return true;
  }
  if (miraActive && miraL >= 180) return true;
  if (investActive && ps.funds >= 4) {
    const hasCycle = ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && CYCLE_SHOP_BASES.has(gd.baseIdOf(s.id)) && ps.priceOf(s) <= ps.funds);
    if (hasCycle) return true;
  }
  if (gainCountLayers(m, ps) >= 2 && ps.funds >= 6) {
    return ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && ps.priceOf(s) <= 1 && ps.priceOf(s) <= ps.funds && !ps.completesChessMerge(s.id));
  }
  return false;
}

function crackCoinItems(ps) {
  const coins = [...ps.hand, ...(ps.temp || [])].filter((it) => it?.kind === 'item' && isCoinItemId(it.id));
  if (!coins.length) return;
  const carrier = ps.allChess()[0];
  if (!carrier) return;
  for (const coin of coins) {
    if (!ps.find(coin.uid)) continue;
    tryAction(() => ps.equip(coin.uid, carrier.uid));
  }
}

function scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, gainPerBuy = 0, profitOnly = false) {
  if (!slot || slot.sold || slot.kind !== 'chess') return -1;
  const price = ps.priceOf(slot);
  if (price > ps.funds - reserve || freeSlot(ps.hand) < 0) return -1;
  const base = gd.baseIdOf(slot.id);
  const rec = gd.chess(slot.id);
  if (!rec) return -1;

  const investActive = invMul >= 2;
  const visi150 = !!ps.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 150;
  const hasTopTarget = !!topUncappedActiveBond(ps);

  if (base === FLAMETAIL_BASE && investActive) {
    return 1000 - price * 5;
  }
  if (base === SWIRE_BASE && investActive) {
    return 900 - price * 5;
  }
  if (!profitOnly && base === ASHLOCK_BASE && hasTopTarget && (investActive || visi150 || price <= 2)) {
    return (investActive ? 850 : 520) - price * 5;
  }
  if ((base === EXUSIAI_BASE || base === EXUSIAI2_BASE)) {
    const gainGold = base === EXUSIAI2_BASE ? 2 : 1;
    if (gainGold * invMul + 1 >= price) return 750 + gainGold * invMul * 10 - price * 5;
  }
  if (base === PROVENCE_BASE && investActive && (invMul * 2 + 1 >= price)) {
    return 680 + invMul * 20 - price * 5;
  }
  if (base === TEXAS_BASE && price <= 1) {
    return 660;
  }
  if (base === GREYY_BASE && price <= 2) {
    return 620 - price * 5;
  }
  if (gainPerBuy >= 2 && !STOCKFISH_ENGINE_BASES.has(base) && !ps.completesChessMerge(slot.id)) {
    if (price <= 1) return 560 + gainPerBuy * 15;
    if (!profitOnly && price === 2 && ps.funds - reserve >= 4) return 500 + gainPerBuy * 10;
  }
  return -1;
}

function sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusIncomplete) {
  const counts = new Map();
  for (const q of ps.allChess()) {
    const b = gd.baseIdOf(q.id);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  for (const q of ps.allChess()) {
    if (keepUids.has(q.uid) || gd.isGolden(q.id)) continue;
    const rec = gd.chess(q.id);
    const b = gd.baseIdOf(q.id);
    if (STOCKFISH_KEY_MULTIPLIERS.has(b)) continue;
    const needEngine = (rec?.bonds || []).some((id) => ENGINE_BONDS.includes(id)
      && !isBondBlocked(m, gd, id)
      && (ps.bonds?.[id]?.active || (counts.get(b) || 0) <= 1));
    const needFocus = focusIncomplete && !!focus && (rec?.bonds || []).includes(focus)
      && (counts.get(b) || 0) <= 1 && b !== WILDMANE_BASE;
    if (needEngine || needFocus) continue;
    if (tryAction(() => ps.sell(q.uid))) {
      counts.set(b, Math.max(0, (counts.get(b) || 1) - 1));
    }
  }
}

/**
 * Bounded natural-start stack & gold cycle runner:
 * - `profitOnly: true` (before legacy.buyLoopSteps): strictly net-positive / zero-cost buys + free/Marvel refreshes.
 * - `profitOnly: false` (after legacy.buyLoopSteps): spends leftover gold on high-yield stack churn + refreshes.
 */
export function* naturalInfiniteSteps(m, ps, { maxActions = 120, reserve = 0, takeOffers = null, profitOnly = true } = {}) {
  const gd = gdOf(m, ps);
  const keepUids = new Set(ps.allChess().map((q) => q.uid));
  const focus = ps.botStrategyState?.prts?.focus ?? ps._botFocusId ?? null;
  const th = focus ? gd.bond(focus)?.thresholds : null;
  const focusTop = Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;

  let acts = 0;
  let dry = 0;
  while (acts < maxActions && dry < 14) {
    crackCoinItems(ps);
    if (ps.offers?.length && takeOffers) takeOffers();

    const inv = ps.bonds?.investShip;
    const invMul = inv?.active ? (inv.tier >= 2 ? 3 : 2) : 1;
    const gainPerBuy = gainCountLayers(m, ps);
    let bestIdx = -1;
    let bestScore = -1;
    ps.shop.slots.forEach((slot, idx) => {
      const sc = scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, gainPerBuy, profitOnly);
      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      if (tryAction(() => ps.buy(bestIdx))) {
        acts++;
        dry = 0;
        yield;
        if (ps.offers?.length && takeOffers) takeOffers();
        const focusCount = focus ? (ps.bonds?.[focus]?.count || 0) : 0;
        sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusCount < focusTop);
        crackCoinItems(ps);
        continue;
      }
    }

    const free = ps.shop.freeRefreshes > 0;
    const miraActive = !!ps.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 120;
    const visi150 = (invMul >= 3 && !!ps.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 80)
      || (invMul >= 2 && !!ps.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 150);
    const refreshCost = gd.refreshPrice;
    const canPostMergeRoll = !profitOnly
      && (invMul >= 2 || gainPerBuy >= 2 || visi150 || miraActive)
      && ps.funds >= refreshCost + 3 + reserve;
    const canPaidRoll = profitOnly
      ? (miraActive && ps.funds >= refreshCost + reserve)
      : ((miraActive && ps.funds >= refreshCost + reserve)
        || (visi150 && ps.funds >= refreshCost + 3 + reserve)
        || canPostMergeRoll);

    if (!free && !canPaidRoll) break;
    if (!tryAction(() => ps.refresh())) break;
    acts++;
    dry++;
    yield;
  }
  crackCoinItems(ps);
}
