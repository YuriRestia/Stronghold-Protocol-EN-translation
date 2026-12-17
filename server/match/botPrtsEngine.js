// server/match/botPrtsEngine.js — Natural-Start Infinite & Positional Multiplier Engine Helpers for PRTS:
// inspects unbanned engine bonds (Investor / Foresight / Marvel / Kazimierz), activates hand-counting engines,
// executes bounded net-positive / high-stack cycle bursts from natural R6-R14 starts, and flags positional multipliers.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { freeSlot } from './board.js';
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

  if (investActive && ((miraActive && miraL >= 80) || (visiActive && visiL >= 80) || ps.shop.freeRefreshes >= 2)) {
    return true;
  }
  if (investActive && visiActive && ps.funds >= 6) return true;
  if (miraActive && miraL >= 180) return true;
  if (investActive && ps.funds >= 4) {
    return ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && CYCLE_SHOP_BASES.has(gd.baseIdOf(s.id)) && ps.priceOf(s) <= ps.funds);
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

export function scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, profitOnly = false) {
  if (!slot || slot.sold || slot.kind !== 'chess') return -1;
  const price = ps.priceOf(slot);
  if (price > ps.funds - reserve || freeSlot(ps.hand) < 0) return -1;
  const base = gd.baseIdOf(slot.id);
  const rec = gd.chess(slot.id);
  if (!rec) return -1;

  const investActive = invMul >= 2;
  const visi150 = !!ps.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 150;
  const hasTopTarget = !!topUncappedActiveBond(ps);

  if (base === FLAMETAIL_BASE && (investActive || (!profitOnly && price <= 3))) {
    return investActive ? 1000 - price * 5 : 420 - price * 5;
  }
  if (base === SWIRE_BASE && (investActive || (!profitOnly && price <= 2))) {
    return investActive ? 900 - price * 5 : 380 - price * 5;
  }
  if (base === ASHLOCK_BASE && hasTopTarget && (investActive || visi150 || (!profitOnly && price <= 2))) {
    return (investActive ? 850 : 520) - price * 5;
  }
  if ((base === EXUSIAI_BASE || base === EXUSIAI2_BASE)) {
    const gainGold = base === EXUSIAI2_BASE ? 2 : 1;
    if (gainGold * invMul + 1 >= price) return 750 + gainGold * invMul * 10 - price * 5;
  }
  if (base === PROVENCE_BASE || base === TEXAS_BASE) {
    const gainRef = base === PROVENCE_BASE ? invMul : 1;
    if (gainRef * 2 + 1 >= price) return 680 + gainRef * 20 - price * 5;
  }
  if (base === GREYY_BASE && price <= 2) {
    return 620 - price * 5;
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
    const needEngine = (rec?.bonds || []).some((id) => ENGINE_BONDS.includes(id)
      && !isBondBlocked(m, gd, id)
      && !ps.bonds?.[id]?.active
      && (counts.get(b) || 0) <= 1);
    const needFocus = focusIncomplete && !!focus && (rec?.bonds || []).includes(focus)
      && (counts.get(b) || 0) <= 1 && b !== WILDMANE_BASE;
    if (needEngine || needFocus) continue;
    if (tryAction(() => ps.sell(q.uid))) {
      counts.set(b, Math.max(0, (counts.get(b) || 1) - 1));
    }
  }
}

function topActiveAnyBond(ps) {
  const gd = ps?.gd;
  if (!gd) return null;
  let best = null;
  let bestLayers = -1;
  for (const id of gd.bondIds || []) {
    if (!ps.bonds?.[id]?.active) continue;
    const l = ps.layers?.[id] ?? 0;
    if (l > bestLayers) {
      bestLayers = l;
      best = id;
    }
  }
  return best;
}

/**
 * When the highest active bond reaches 999 layers and another active bond stays below cap,
 * sell one un-itemized non-golden member that cleanly deactivates only that capped bond
 * so subsequent gifts rotate to the next uncapped alliance (never deactivating engine bonds).
 */
export function rotateCappedTopBond(ps, gd, cap = BOND_LAYER_CAP) {
  const top = topActiveAnyBond(ps);
  if (!top || (ps.layers?.[top] ?? 0) < cap || ENGINE_BONDS.includes(top)) return null;
  if (!topUncappedActiveBond(ps, cap)) return null;

  const need = gd.bond(top)?.thresholds?.[0] ?? 1;
  if ((ps.bonds?.[top]?.count ?? 0) - 1 >= need) return null;

  const candidates = [];
  for (const q of ps.allChess()) {
    if (gd.isGolden(q.id) || (q.items || []).length) continue;
    const bonds = gd.chess(gd.baseIdOf(q.id))?.bonds || [];
    if (!bonds.includes(top)) continue;
    let collateral = 0;
    let breaksEngine = false;
    for (const o of bonds) {
      if (o === top) continue;
      const b = ps.bonds?.[o];
      const oNeed = gd.bond(o)?.thresholds?.[0] ?? 1;
      if (b?.active && (b.count ?? 0) - 1 < oNeed) {
        if (ENGINE_BONDS.includes(o)) {
          breaksEngine = true;
          break;
        }
        if ((ps.layers?.[o] ?? 0) < cap) collateral++;
      }
    }
    if (!breaksEngine && collateral === 0) candidates.push(q);
  }
  candidates.sort((a, b) => (gd.tierOf(a.id) || 1) - (gd.tierOf(b.id) || 1) || a.uid - b.uid);
  const victim = candidates[0];
  return victim && tryAction(() => ps.sell(victim.uid)) ? victim : null;
}

/**
 * Bounded natural-start stack & gold cycle runner: turns active Investor/Foresight/Marvel
 * thresholds into free gold + stack bursts up to `maxActions` without leaving leftovers.
 */
export function* naturalInfiniteSteps(m, ps, { maxActions = 220, reserve = 0, takeOffers = null, profitOnly = false, checkPaidRoll = null } = {}) {
  const gd = gdOf(m, ps);
  const keepUids = new Set(ps.allChess().map((q) => q.uid));
  const focus = ps.botStrategyState?.prts?.focus ?? ps._botFocusId ?? null;
  const th = focus ? gd.bond(focus)?.thresholds : null;
  const focusTop = Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;

  let acts = 0;
  let dry = 0;
  while (acts < maxActions && dry < 28) {
    crackCoinItems(ps);
    if (ps.offers?.length && takeOffers) takeOffers();

    if (!profitOnly) {
      const rotated = rotateCappedTopBond(ps, gd);
      if (rotated) {
        keepUids.delete(rotated.uid);
        acts++;
        yield;
        continue;
      }
    }

    const inv = ps.bonds?.investShip;
    const invMul = inv?.active ? (inv.tier >= 2 ? 3 : 2) : 1;
    let bestIdx = -1;
    let bestScore = -1;
    ps.shop.slots.forEach((slot, idx) => {
      const sc = scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, profitOnly);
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
    const canPaidRoll = profitOnly
      ? (miraActive && ps.funds >= refreshCost + reserve)
      : ((miraActive && ps.funds >= refreshCost + reserve)
        || (visi150 && ps.funds >= refreshCost + 4 + reserve));

    if (!free && !canPaidRoll) break;
    if (!free && canPaidRoll && typeof checkPaidRoll === 'function' && !checkPaidRoll(m, ps)) break;
    if (!tryAction(() => ps.refresh())) break;
    acts++;
    dry++;
    yield;
  }
  crackCoinItems(ps);
}
