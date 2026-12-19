// server/match/botPrtsEngine.js — Natural-Start Infinite & Positional Multiplier Engine Helpers for PRTS:
// inspects unbanned engine bonds (Investor / Foresight / Marvel / Kazimierz), activates hand-counting engines,
// executes bounded net-positive / high-stack cycle bursts from natural R6-R14 starts, and flags positional multipliers.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { countFree, freeSlot } from './board.js';
import { gdOf, isAiSeat, isBondBlocked, prtsState, tryAction } from './botPrtsMacro.js';
import {
  ASTGENNE_BASE,
  CIVILIGHT_BASE,
  DUSK_BASE,
  effectivePrtsRole,
  EXECUTOR_ALTER_BASE,
  HYPER_BAND_ORDER,
  investorShopPick,
  isCustomKeepId,
  isInfiniteViableSeed,
  prtsLevelUpAllowed,
  rolePolicyOf,
  saleLockedUids,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
} from './botPrtsRoles.js';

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
const EXUSIAI_BASE = 'chess_char_3_01_a';
const EXUSIAI2_BASE = 'chess_char_6_13_a';
const WILDMANE_BASE = 'chess_char_1_19_a';
const MOUNTAIN_BASE = 'chess_char_5_17_a';
const TINMAN_T1_BASE = 'chess_char_1_16_a';
const EARTHSPIRIT_BASE = 'chess_char_1_11_a';
const RECORDKEEPER_T4_BASE = 'chess_char_4_15_a';
const RECORDKEEPER_T5_BASE = 'chess_char_5_23_a';
const GREYY_BASE = 'chess_char_1_14_a';
const TEXAS_BASE = 'chess_char_1_08_a';
const SHAMARE_BASE = 'chess_char_3_15_a';
const MUDROCK_BASE = 'chess_char_4_18_a';
const LEIZI_BASE = 'chess_char_1_03_a';
const SANTALLA_BASE = 'chess_char_5_21_a';
const INES_BASE = 'chess_char_4_04_a';

const ENGINE_PRINTER_BASES = new Set([
  MOUNTAIN_BASE,
  SANTALLA_BASE,
  INES_BASE,
  ASTGENNE_BASE,
  EXECUTOR_ALTER_BASE,
  CIVILIGHT_BASE,
  SARIA_BASE,
]);

const ENGINE_BRIDGE_BONUS = Object.freeze({
  chess_char_5_01_a: 28, // Executor Alter: ammo -> +visiShip / +lateranoShip battery
  chess_char_4_25_a: 22, // Civilight Eterna: +1/+2 extra in-battle layers to tile in front
  chess_char_5_11_a: 20, // Saria: copies prep-end printer in front
  chess_char_5_17_a: 26, // Mountain: investShip +1 per operator gained this prep
  chess_char_3_04_a: 18, // Swire Alter: [yanShip, investShip] +1g/prep
  chess_char_2_19_a: 14, // Tin Man T2: cheap investShip bridge
  chess_char_5_21_a: 20, // Santalla: +8 visiShip layers/prep
  chess_char_4_04_a: 16, // Ines: +5 active bonds at prep end
  chess_char_3_03_a: 14, // Swire: [yanShip, visiShip] Coin gain
  chess_char_2_02_a: 10, // Silence: +2 visiShip at prep start
  chess_char_4_07_a: 10, // Bagpipe: [victoriaShip, visiShip, indomShip]
  chess_char_1_11_a: 22, // Earthspirit: dual [miraShip, visiShip] bridge
  chess_char_5_23_a: 14, // Recordkeeper T5: [yanShip, miraShip]
  chess_char_4_15_a: 14, // Recordkeeper T4: [yanShip, miraShip]
  chess_char_2_11_a: 12, // Kazemaru: cheap 2-copy merge + miraShip
  chess_char_3_01_a: 10, // Exusiai: [lateranoShip, miraShip]
  chess_char_5_15_a: 10, // Thorns Alter: +4 prep-end active bonds
  chess_char_6_07_a: 10, // Vina Victoria: [victoriaShip, miraShip]
});

const GAIN_LAYER_EFFECTS = new Set([
  'SERVER_ADD_BOND_CHESS_ALL',
  'SERVER_ADD_BOND_METHOD',
  'SERVER_ADD_BOND',
  'SERVER_ADD_MULTIPLE_BOND',
  'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER',
]);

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

export function isDesignatedEngineSeat(m, ps) {
  if (!ps) return false;
  if (m?.isSolo) return true;
  const cachedRole = ps.botStrategyState?.prts?.role;
  if (cachedRole === 'hyper' || cachedRole === 'anchor' || cachedRole === 'support') {
    return effectivePrtsRole(m, ps, { rawRole: cachedRole }) === 'hyper';
  }
  const gd = gdOf(m, ps);
  const bandEffect = (id) => (id && gd?.band(id)?.effectRef) || id;
  if (!isAiSeat(ps) || bandEffect(ps.bandId) === 'band_amedic') return false;
  const alive = (m?.order || []).filter((p) => p && p.alive !== false && isAiSeat(p) && bandEffect(p.bandId) !== 'band_amedic');
  if (!alive.length) return true;
  const ranked = alive.slice().sort((a, b) => {
    const ia = HYPER_BAND_ORDER.indexOf(bandEffect(a.bandId));
    const ib = HYPER_BAND_ORDER.indexOf(bandEffect(b.bandId));
    const ra = ia >= 0 ? ia : 99;
    const rb = ib >= 0 ? ib : 99;
    return ra - rb || (a.seat ?? 99) - (b.seat ?? 99);
  });
  return ranked[0] === ps && effectivePrtsRole(m, ps, { rawRole: 'hyper' }) === 'hyper';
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
  const designated = isDesignatedEngineSeat(m, ps);
  if (!designated) return [];
  const gd = gdOf(m, ps);
  const base = gd.baseIdOf(rec.id || rec.chessId || '');
  if (!base) return [];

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

export const CYCLE_SHOP_BASES = Object.freeze(new Set([
  FLAMETAIL_BASE,
  SWIRE_BASE,
  ASHLOCK_BASE,
  EXUSIAI_BASE,
  EXUSIAI2_BASE,
  PROVENCE_BASE,
  TINMAN_T1_BASE,
  EARTHSPIRIT_BASE,
  RECORDKEEPER_T4_BASE,
  RECORDKEEPER_T5_BASE,
  GREYY_BASE,
  TEXAS_BASE,
  SHAMARE_BASE,
  MUDROCK_BASE,
  LEIZI_BASE,
]));

/**
 * True when a hyper engine seat is mature (`L5+`, R8+) and both seat and co-op lobby LP are healthy
 * enough to invest bench slots/gold in Investor / Foresight / Marvel bridge assembly without breaking Unite.
 */
export function canHoldEngineBridges(m, ps, { role = 'anchor', forBuy = false } = {}) {
  if (!ps) return false;
  const effRole = effectivePrtsRole(m, ps, { rawRole: role });
  const policy = rolePolicyOf(m, ps, effRole);
  if (!policy.allowEngineBridges || !isInfiniteViableSeed(m, ps)) return false;
  if (!m.isSolo && effRole !== 'hyper') return false;

  const gd = gdOf(m, ps);
  if (m.round < policy.minBridgeRound || m.round >= gd.bossRound) return false;
  const minLv = m.round >= 5 ? policy.minBridgeLevel : 2;
  if ((ps.shop?.level ?? 1) < minLv) return false;

  const minLp = forBuy ? 18 : 14;
  if ((ps.lp ?? 0) < minLp) return false;
  if (!m.isSolo) {
    const alive = (m.order || []).filter((mate) => mate?.alive !== false);
    if (alive.length < 3) return false;
    const avgLp = alive.reduce((sum, mate) => sum + (mate.lp ?? 0), 0) / alive.length;
    if (avgLp < (forBuy ? 16 : 14)) return false;
  }
  return true;
}

/**
 * Buy 1 missing unbanned Investor / Foresight / Marvel bridge, Executor Alter / Civilight Eterna
 * battery piece, or Mountain / Saria printer on the hyper engine seat.
 */
export function buyEngineBridgeUnit(m, ps, { reserve = 0, role = 'anchor' } = {}) {
  if (!canHoldEngineBridges(m, ps, { role, forBuy: true })) return false;
  const gd = gdOf(m, ps);
  const freeHand = countFree(ps.hand);
  if (freeHand < 1) return false;

  const opp = engineOpportunity(m, ps);
  if (!opp.hasInvest && !opp.hasVisi) return false;

  const ownedBases = new Set();
  const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
  let ex501Count = 0;
  let swire304Count = 0;
  let hasPrinter = false;
  for (const p of ps.allChess()) {
    const pb = gd.baseIdOf(p.id);
    if (pb === EXECUTOR_ALTER_BASE && !gd.isGolden(p.id)) ex501Count++;
    if (pb === SWIRE_ALTER_BASE) swire304Count++;
    if (pb === MOUNTAIN_BASE || pb === INES_BASE || pb === DUSK_BASE || pb === ASTGENNE_BASE) {
      hasPrinter = true;
    }
    if (ownedBases.has(pb)) continue;
    ownedBases.add(pb);
    for (const eb of gd.chess(p.id)?.bonds || []) {
      if (ownedByBond.has(eb)) ownedByBond.set(eb, ownedByBond.get(eb) + 1);
    }
  }

  const investActive = !!ps.bonds?.investShip?.active;
  const visiActive = !!ps.bonds?.visiShip?.active;
  const miraActive = !!ps.bonds?.miraShip?.active;
  const invL = ps.layers?.investShip || 0;
  const visiL = ps.layers?.visiShip || 0;
  const needInvest = opp.hasInvest && !investActive
    && (ownedByBond.get('investShip') || 0) < (gd.bond('investShip')?.thresholds?.[0] ?? 3);
  const needMountain = opp.hasInvest && investActive && invL < 100 && !ownedBases.has(MOUNTAIN_BASE);
  const needVisi = opp.hasVisi && !visiActive
    && (ownedByBond.get('visiShip') || 0) < (gd.bond('visiShip')?.thresholds?.[0] ?? 2);
  const needVisiFarm = opp.hasVisi && visiL < 150;
  const needMira = opp.hasMira && !miraActive && m.round >= 6
    && (ownedByBond.get('miraShip') || 0) < (gd.bond('miraShip')?.thresholds?.[0] ?? 2);
  const wantSwireBank = m.round <= 11
    && (opp.hasInvest || !isBondBlocked(m, gd, 'yanShip'))
    && swire304Count < 4;
  const wantDusk = m.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlocked(m, gd, 'yanShip') || !isBondBlocked(m, gd, 'arcaneShip'))
    && !ownedBases.has(DUSK_BASE);
  const wantAstgenne = m.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlocked(m, gd, 'arcaneShip') || !isBondBlocked(m, gd, 'skillfulShip'))
    && !ownedBases.has(ASTGENNE_BASE);
  if (!needInvest && !needMountain && !needVisi && !needVisiFarm && !needMira
    && !wantSwireBank && !wantDusk && !wantAstgenne) return false;

  const focus = prtsState(ps).focus ?? null;
  let bestIdx = -1;
  let bestScore = 0;

  (ps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    const base = gd.baseIdOf(slot.id);
    const merges = !!ps.completesChessMerge?.(slot.id);
    const isExtra501 = base === EXECUTOR_ALTER_BASE && needVisiFarm && m.round >= 6
      && (ex501Count < 2 || merges);
    const isSwireExtra = base === SWIRE_ALTER_BASE && wantSwireBank;
    if (ownedBases.has(base) && !isExtra501 && !isSwireExtra) return;
    const rec = gd.chess(slot.id);
    if (!rec) return;
    const bonds = rec.bonds || [];
    const price = ps.priceOf(slot);
    const invTh = gd.bond('investShip')?.thresholds?.[0] ?? 3;
    const visiTh = gd.bond('visiShip')?.thresholds?.[0] ?? 2;
    const completesInvest = needInvest && (ownedByBond.get('investShip') || 0) >= invTh - 1
      && bonds.includes('investShip');
    const completesVisi = needVisi && (ownedByBond.get('visiShip') || 0) >= visiTh - 1
      && bonds.includes('visiShip');
    if (m.round < 8 && !completesInvest && !completesVisi && !merges && freeHand <= 2) return;
    if (freeHand < 2 && !completesInvest && !completesVisi && base !== EXECUTOR_ALTER_BASE && !merges) return;

    const extraBuffer = price <= 1 || completesInvest || completesVisi || base === EXECUTOR_ALTER_BASE ? 0 : 1;
    if (price > ps.funds - reserve - extraBuffer) return;

    let score = 0;
    let hits = 0;
    if (isSwireExtra) {
      score = Math.max(score, (completesInvest || merges) ? 145 : 118);
      hits++;
    }
    if (needInvest && bonds.includes('investShip')) {
      score = Math.max(score, completesInvest ? 175 : 135);
      hits++;
    } else if (needMountain && base === MOUNTAIN_BASE) {
      score = Math.max(score, 130);
      hits++;
    } else if (base === ASTGENNE_BASE && wantAstgenne) {
      score = Math.max(score, 132);
      hits++;
    } else if (base === DUSK_BASE && wantDusk) {
      score = Math.max(score, 122);
      hits++;
    }
    if (base === EXECUTOR_ALTER_BASE && needVisiFarm && (!ownedBases.has(base) || ex501Count < 2 || merges)) {
      score = Math.max(score, ex501Count === 0 ? 135 : 110);
      hits++;
    } else if (base === CIVILIGHT_BASE && needVisiFarm && ex501Count >= 1 && !ownedBases.has(base)) {
      score = Math.max(score, 115);
      hits++;
    } else if (base === INES_BASE && needVisiFarm && !ownedBases.has(base)) {
      score = Math.max(score, 110);
      hits++;
    } else if (base === SARIA_BASE && hasPrinter && !ownedBases.has(base) && m.round >= 7) {
      score = Math.max(score, 105);
      hits++;
    }
    if (needVisi && bonds.includes('visiShip')) {
      score = Math.max(score, completesVisi ? 125 : 95);
      hits++;
    }
    if (needMira && bonds.includes('miraShip')) {
      score = Math.max(score, 80);
      hits++;
    }
    if (score <= 0) return;

    if (hits >= 2) score += 20;
    if (merges) score += 24;
    if (focus && bonds.includes(focus)) score += 14;
    else if (bonds.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active)) score += 10;
    score += (ENGINE_BRIDGE_BONUS[base] || 0) - price * 3;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  return bestIdx >= 0 && tryAction(() => ps.buy(bestIdx));
}

/**
 * Assembling Investor on the hyper seat (from round 4, below the bridge gates of `canHoldEngineBridges`): buys one
 * affordable Investor member whose base the seat does not own yet. Returns true when it bought one.
 */
export function buyMissingInvestorMember(m, ps, { reserve = 0 } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return false;
  const idx = investorShopPick(m, ps, { reserve });
  return idx >= 0 && tryAction(() => ps.buy(idx));
}

/**
 * Shared paid-roll gate for natural infinite loops: keeps hot Investor/Foresight/Marvel
 * engines spinning without aborting on 3-roll foresight dry patches.
 */
export function isHotInfinitePaidRoll(m, ps, { fallback = null } = {}) {
  const inv = ps?.bonds?.investShip;
  const hotInv = !!inv?.active && (inv.tier >= 2 || (ps.layers?.investShip || 0) >= 100);
  const hotVisi = !!ps?.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 150;
  const hotMira = !!ps?.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 100;
  if (hotInv || hotVisi || hotMira) return true;
  return typeof fallback === 'function' ? !!fallback(m, ps) : true;
}

/**
 * True when natural board/hand economy reaches a profit or high-velocity cycle liftoff point.
 */
export function shouldRunNaturalInfinite(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || m.round < 4 || m.round > gd.bossRound) return false;
  const inv = ps.bonds?.investShip;
  const investActive = !!inv?.active;
  const invMul = investActive ? (inv.tier >= 2 || (ps.layers?.investShip || 0) >= 100 ? 3 : 2) : 1;
  const miraActive = !!ps.bonds?.miraShip?.active;
  const visiActive = !!ps.bonds?.visiShip?.active;
  const miraL = ps.layers?.miraShip || 0;
  const visiL = ps.layers?.visiShip || 0;

  if (visiActive && visiL >= 150 && ps.funds >= 1) return true;
  if (visiActive && visiL >= 60) return true;
  if (miraActive && miraL >= 50) return true;
  if (investActive && (visiActive || miraActive || ps.shop.freeRefreshes >= 1 || ps.funds >= 6)) return true;
  if (ps.funds >= 2) {
    return ps.shop.slots.some((s) => scoreCycleShopSlot(m, ps, gd, s, invMul, 0, !investActive) > 0);
  }
  return false;
}

function crackCoinItems(ps) {
  const coins = [...ps.hand, ...(ps.temp || [])].filter((it) => it?.kind === 'item' && isCoinItemId(it.id));
  if (!coins.length) return;
  const cap = ps.gd?.equipPerChess || 2;
  const carrier = ps.allChess().find((p) => (p.items?.length || 0) < cap) || ps.allChess()[0];
  if (!carrier) return;
  for (const coin of coins) {
    if (!ps.find(coin.uid)) continue;
    tryAction(() => ps.equip(coin.uid, carrier.uid));
  }
}

function estimateGainLayers(m, ps, gd, rec, hasTopTarget, focus) {
  let useful = 0;
  let anyGain = false;
  const wantsBond = (b) => b && (ps.layers?.[b] || 0) < BOND_LAYER_CAP && (
    ps.bonds?.[b]?.active || b === focus || (ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b))
  );

  for (const gid of rec.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (!g || g.eventType !== 'SERVER_GAIN') continue;
    anyGain = true;
    if (!GAIN_LAYER_EFFECTS.has(g.effectKey)) continue;
    const bb = g.bb || {};
    const bbStr = g.bbStr || {};

    if (g.effectKey === 'SERVER_ADD_BOND_CHESS_ALL') {
      const cnt = Number(bb.count) || 0;
      for (const b of rec.bonds || []) {
        if (wantsBond(b)) useful += cnt;
      }
    } else if (g.effectKey === 'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER') {
      if (hasTopTarget) useful += Number(bb.count) || 0;
    } else if (g.effectKey === 'SERVER_ADD_BOND_METHOD') {
      const target = bbStr.bond;
      if (bbStr.add_method === 'shoplv' && wantsBond(target)) {
        useful += (Number(bb.multi) || 1) * (ps.shop?.level || 1);
      }
    } else if (g.effectKey === 'SERVER_ADD_BOND') {
      const cnt = Number(bb.count) || 0;
      for (const b of String(bbStr.bond || '').split(',').map((s) => s.trim()).filter(Boolean)) {
        if (wantsBond(b)) useful += cnt;
      }
    } else if (g.effectKey === 'SERVER_ADD_MULTIPLE_BOND') {
      const targets = String(bbStr.bond || '').split(',').map((s) => s.trim()).filter(Boolean);
      const counts = String(bbStr.count || '').split(',').map((s) => Number(s.trim()) || 0);
      targets.forEach((b, i) => {
        if (wantsBond(b)) useful += counts[i] || 0;
      });
    }
  }
  return { useful, anyGain };
}

/**
 * The natural cycle's score of a shop slot (naturalInfiniteSteps buys the best one and sells the leftovers again,
 * sellNaturalCycleLeftovers), or -1. Never a custom tier 6 operator: the seat keeps every one it owns
 * (customKeepUids), so one bought as cycle fodder would stay on the bench.
 */
export function scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, profitOnly = false) {
  if (!slot || slot.sold || slot.kind !== 'chess') return -1;
  if (isCustomKeepId(gd, slot.id)) return -1;
  if (freeSlot(ps.hand) < 0) return -1;
  const price = ps.priceOf(slot);
  const base = gd.baseIdOf(slot.id);
  const investActive = invMul >= 2;
  const visiActive = !!ps.bonds?.visiShip?.active;
  const visiL = ps.layers?.visiShip || 0;
  const visi150 = visiActive && visiL >= 150;
  const isSelfFunding = price === 0
    || (price === 1 && visi150)
    || (invMul >= 2 && (base === SWIRE_BASE || base === FLAMETAIL_BASE || (base === PROVENCE_BASE && price <= 2)))
    || (base === EXUSIAI2_BASE && 2 * invMul + 1 >= price)
    || (base === EXUSIAI_BASE && invMul + 1 >= price);
  if (price > ps.funds - (isSelfFunding ? 0 : reserve)) return -1;
  const rec = gd.chess(slot.id);
  if (!rec) return -1;

  const miraActive = !!ps.bonds?.miraShip?.active;
  const hasTopTarget = !!topUncappedActiveBond(ps);
  const focus = prtsState(ps).focus ?? null;
  const { useful: baseGainLayers, anyGain } = estimateGainLayers(m, ps, gd, rec, hasTopTarget, focus);

  if (price === 0) {
    return anyGain ? 1120 + Math.min(80, baseGainLayers * invMul * 4) : 960;
  }
  if (visi150 && price === 1) {
    if (anyGain || (rec.bonds || []).some((b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b))) {
      return 940 + Math.min(80, baseGainLayers * invMul * 4);
    }
    const hasGainOrSpendPrinter = ps.allChess().some((p) => {
      const pb = gd.baseIdOf(p.id);
      return pb === MOUNTAIN_BASE || pb === DUSK_BASE || pb === ASTGENNE_BASE;
    });
    if (hasGainOrSpendPrinter || invMul >= 2) return 900;
  }
  if (base === SWIRE_BASE && (investActive || (!profitOnly && price <= 2))) {
    return (investActive ? 1250 : 480) - price * 5;
  }
  if (base === FLAMETAIL_BASE && (investActive || (!profitOnly && price <= 3))) {
    return (investActive ? 1220 : 440) - price * 5;
  }
  if (base === PROVENCE_BASE && ((investActive && price <= 2) || price <= 1 || (!profitOnly && price <= 2))) {
    const scBase = ((investActive && price <= 2) || price <= 1) ? 1160 : 880;
    return scBase + invMul * 25 - price * 5;
  }
  if (base === MUDROCK_BASE && (price <= 2 || (price <= 3 && invMul >= 2))) {
    return (price <= 2 ? 1150 : 1020) - price * 5;
  }
  // rows 6h / 6h2: Greyy's sale gives 1 fund now and 1 at the next prep (data/chess.json chess_char_1_14_a price 2,
  // sellPrice 1; data/garrisons.json garrison_67_a SERVER_CHESS_SOLD SERVER_ONCE_GOLD count 1), so at
  // price 2 the cycle only breaks even; it pays at price 1 or under an active Investor, which doubles what he gives
  if (base === GREYY_BASE && (price <= 1 || (investActive && price <= 2))) {
    return (price <= 1 ? 1140 : 1010) - price * 5;
  }
  if (base === TEXAS_BASE && (price <= 1 || (!profitOnly && price <= 2 && (invMul >= 3 || visi150 || ps.funds - price >= reserve + 6)))) {
    return (price <= 1 ? 1090 : 860) - price * 5;
  }
  if (base === SHAMARE_BASE && (price <= 2 || (!profitOnly && price <= 3 && (invMul >= 3 || visi150 || investActive)))) {
    return (price <= 2 ? 1080 : 840) - price * 5;
  }
  if (base === EXUSIAI_BASE || base === EXUSIAI2_BASE) {
    const gainGold = base === EXUSIAI2_BASE ? 2 : 1;
    if (gainGold * invMul + 1 >= price) return 1060 + gainGold * invMul * 10 - price * 5;
  }
  if (base === EARTHSPIRIT_BASE && price <= 2 && (investActive || visiActive || miraActive)) {
    return 1050 + invMul * 20 - price * 5;
  }
  if (base === TINMAN_T1_BASE && price <= 2 && investActive && (ps.layers?.investShip || 0) < 100) {
    return 1040 - price * 5;
  }
  if (!profitOnly && base === LEIZI_BASE && price <= 2
    && ps.bonds?.yanShip?.active && (ps.layers?.yanShip || 0) < BOND_LAYER_CAP) {
    return 920 + (ps.shop?.level || 1) * invMul * 5 - price * 5;
  }
  if (base === ASHLOCK_BASE && hasTopTarget && (investActive || visi150 || (!profitOnly && price <= 2))) {
    return (investActive ? 960 : 560) - price * 5;
  }
  if (!profitOnly && investActive && (base === RECORDKEEPER_T4_BASE || base === RECORDKEEPER_T5_BASE)
    && (((ps.bonds?.yanShip?.active && (ps.layers?.yanShip || 0) < BOND_LAYER_CAP))
      || (miraActive && (ps.layers?.miraShip || 0) < BOND_LAYER_CAP))
    && ps.funds - price >= reserve + 3) {
    return 740 + invMul * 20 - price * 5;
  }

  if (!profitOnly) {
    const usefulLayers = baseGainLayers * invMul;
    if (usefulLayers > 0) {
      if (price <= 2 && usefulLayers >= (invMul >= 3 || visi150 ? 4 : 6)
        && ((invMul >= 3 || visi150) || ps.funds - price >= reserve + 4)) {
        return 860 + Math.min(200, usefulLayers * 10);
      }
      if (price <= 3 && usefulLayers >= 8 && (invMul >= 3 || visi150)) {
        return 720 + Math.min(180, usefulLayers * 8);
      }
      if (invMul >= 3 && usefulLayers >= 12 && ps.funds - price >= reserve + 4) {
        return 640 + Math.min(160, usefulLayers * 6) - price * 5;
      }
    }
  }
  return -1;
}

function sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusIncomplete, profitOnly = false) {
  const counts = new Map();
  for (const q of ps.allChess()) {
    const b = gd.baseIdOf(q.id);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  // the hyper seat's Investor members and the seat's custom tier 6 operators (the cycle never buys one as fodder:
  // scoreCycleShopSlot)
  const saleLocked = saleLockedUids(m, ps);
  for (const q of ps.allChess()) {
    if (keepUids.has(q.uid) || saleLocked.has(q.uid) || gd.isGolden(q.id)) continue;
    const rec = gd.chess(q.id);
    const b = gd.baseIdOf(q.id);
    const needEngine = !profitOnly && (rec?.bonds || []).some((id) => ENGINE_BONDS.includes(id)
      && !isBondBlocked(m, gd, id)
      && !ps.bonds?.[id]?.active
      && (counts.get(b) || 0) <= 1);
    const needFocus = !profitOnly && focusIncomplete && !!focus && (rec?.bonds || []).includes(focus)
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
 * `keepUids`: pieces never sold here (saleLockedUids: the hyper seat's Investor members and the seat's custom tier 6
 * operators).
 */
export function rotateCappedTopBond(ps, gd, cap = BOND_LAYER_CAP, keepUids = null) {
  const top = topActiveAnyBond(ps);
  if (!top || (ps.layers?.[top] ?? 0) < cap || ENGINE_BONDS.includes(top)) return null;
  if (!topUncappedActiveBond(ps, cap)) return null;

  const need = gd.bond(top)?.thresholds?.[0] ?? 1;
  if ((ps.bonds?.[top]?.count ?? 0) - 1 >= need) return null;

  const candidates = [];
  for (const q of ps.allChess()) {
    if (gd.isGolden(q.id) || (q.items || []).length || keepUids?.has(q.uid)) continue;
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
export function* naturalInfiniteSteps(m, ps, { maxActions = 380, reserve = 0, takeOffers = null, profitOnly = false, checkPaidRoll = null } = {}) {
  const gd = gdOf(m, ps);
  const keepUids = new Set(ps.allChess().map((q) => q.uid));
  const focus = ps.botStrategyState?.prts?.focus ?? null;
  const th = focus ? gd.bond(focus)?.thresholds : null;
  const focusTop = Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;

  let acts = 0;
  let dry = 0;
  const takeTrackedOffers = () => {
    if (!ps.offers?.length || !takeOffers) return;
    const before = new Set(ps.allChess().map((q) => q.uid));
    takeOffers();
    for (const q of ps.allChess()) {
      if (!before.has(q.uid)) keepUids.add(q.uid);
    }
  };
  while (acts < maxActions) {
    crackCoinItems(ps);
    takeTrackedOffers();

    if (!profitOnly) {
      const rotated = rotateCappedTopBond(ps, gd, BOND_LAYER_CAP, saleLockedUids(m, ps));
      if (rotated) {
        keepUids.delete(rotated.uid);
        acts++;
        yield;
        continue;
      }
    }

    const inv = ps.bonds?.investShip;
    const invMul = inv?.active ? (inv.tier >= 2 || (ps.layers?.investShip || 0) >= 100 ? 3 : 2) : 1;
    const visiLPre = ps.layers?.visiShip || 0;
    const visiHotPre = (!!ps.bonds?.visiShip?.active && visiLPre >= 150)
      || (invMul >= 3 && !!ps.bonds?.visiShip?.active && visiLPre >= 80);
    const dryCap = (visiHotPre || (invMul >= 2 && (!!ps.bonds?.visiShip?.active || !!ps.bonds?.miraShip?.active)))
      ? 48
      : (invMul >= 2 ? 36 : 28);
    if (dry >= dryCap) break;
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
        takeTrackedOffers();
        const focusCount = focus ? (ps.bonds?.[focus]?.count || 0) : 0;
        sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusCount < focusTop, profitOnly);
        crackCoinItems(ps);
        continue;
      }
    }

    const free = ps.shop.freeRefreshes > 0;
    const visiL = ps.layers?.visiShip || 0;
    const investActive = !!inv?.active;
    const investBlocked = isBondBlocked(m, gd, 'investShip');
    const needInvestFill = !investBlocked && !investActive;
    const miraHot = !!ps.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 100;
    const visiHot = (!!ps.bonds?.visiShip?.active && visiL >= 150)
      || (invMul >= 3 && !!ps.bonds?.visiShip?.active && visiL >= 80);

    if (!profitOnly && ps.shop?.level === 5 && m.round >= 9 && m.round < gd.bossRound
      && (!needInvestFill || m.round >= 12)
      && (visiL >= 80 || invMul >= 3 || (invMul >= 2 && m.round >= 11))
      && ps.funds >= Math.max(0, ps.shop.upgradePrice || 0) + 6 + reserve
      && prtsLevelUpAllowed(m, ps, effectivePrtsRole(m, ps))) {
      if (tryAction(() => ps.levelUp())) {
        acts++;
        yield;
        continue;
      }
    }

    if (!profitOnly && (invMul >= 2 || visiHot || miraHot || needInvestFill || !!ps.bonds?.visiShip?.active)
      && freeSlot(ps.hand) >= 0) {
      const ownedBases = new Set();
      const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
      let ex501Count = 0;
      let swire304Count = 0;
      let hasPrinter = false;
      for (const q of ps.allChess()) {
        const qb = gd.baseIdOf(q.id);
        if (qb === EXECUTOR_ALTER_BASE && !gd.isGolden(q.id)) ex501Count++;
        if (qb === SWIRE_ALTER_BASE) swire304Count++;
        if (qb === MOUNTAIN_BASE || qb === INES_BASE || qb === DUSK_BASE || qb === ASTGENNE_BASE) {
          hasPrinter = true;
        }
        if (ownedBases.has(qb)) continue;
        ownedBases.add(qb);
        for (const eb of gd.chess(q.id)?.bonds || []) {
          if (ownedByBond.has(eb)) ownedByBond.set(eb, ownedByBond.get(eb) + 1);
        }
      }
      const visiActive = !!ps.bonds?.visiShip?.active;
      const wantSwireBank = m.round <= 11
        && (!investBlocked || !isBondBlocked(m, gd, 'yanShip'))
        && swire304Count < 4;
      const wantDusk = m.round >= 8
        && (investActive || visiActive || swire304Count >= 2)
        && (!isBondBlocked(m, gd, 'yanShip') || !isBondBlocked(m, gd, 'arcaneShip'))
        && !ownedBases.has(DUSK_BASE);
      const wantAstgenne = m.round >= 8
        && (investActive || visiActive || swire304Count >= 2)
        && (!isBondBlocked(m, gd, 'arcaneShip') || !isBondBlocked(m, gd, 'skillfulShip'))
        && !ownedBases.has(ASTGENNE_BASE);
      let engineIdx = -1;
      let engineScore = 0;
      ps.shop.slots.forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = ps.priceOf(slot);
        if (price > ps.funds - reserve) return;
        const rec = gd.chess(slot.id);
        if (!rec) return;
        const base = gd.baseIdOf(slot.id);
        const merges = !!ps.completesChessMerge?.(slot.id);
        const needVisiFarm = !isBondBlocked(m, gd, 'visiShip') && visiL < 150;
        const wantsEx501 = base === EXECUTOR_ALTER_BASE && needVisiFarm && (ex501Count < 2 || merges);
        const wantsCiv = base === CIVILIGHT_BASE && needVisiFarm && ex501Count >= 1 && !ownedBases.has(base);
        const wantsSaria = base === SARIA_BASE && hasPrinter && !ownedBases.has(base);
        const wantsSwire = base === SWIRE_ALTER_BASE && wantSwireBank;
        const wantsConverter = (base === DUSK_BASE && wantDusk) || (base === ASTGENNE_BASE && wantAstgenne);
        const isPrinter = (!ownedBases.has(base) && ENGINE_PRINTER_BASES.has(base))
          || wantsEx501 || wantsCiv || wantsSaria || wantsSwire || wantsConverter;
        const inactiveMatches = (rec.bonds || []).filter(
          (b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b) && !ps.bonds?.[b]?.active,
        );
        const fillsBridge = !ownedBases.has(base) && inactiveMatches.length > 0;
        const completesBridge = fillsBridge && inactiveMatches.some(
          (b) => (ownedByBond.get(b) || 0) + 1 >= (gd.bond(b)?.thresholds?.[0] ?? 2),
        );
        if (!merges && !isPrinter && !fillsBridge) return;
        if (!merges && !completesBridge && !wantsEx501 && (countFree(ps.hand) < 2 || ps.funds - price < reserve + 2)) return;
        const sc = (merges ? 200 : 0) + (completesBridge ? 170 : 0) + (wantsEx501 ? 155 : 0)
          + (wantsSwire ? 145 : 0) + (base === ASTGENNE_BASE && wantAstgenne ? 150 : 0)
          + (base === DUSK_BASE && wantDusk ? 142 : 0)
          + (isPrinter ? 140 : 0) + (fillsBridge ? 110 : 0) - price * 4;
        if (sc > engineScore) {
          engineScore = sc;
          engineIdx = idx;
        }
      });
      if (engineIdx >= 0) {
        const beforeUids = new Set(ps.allChess().map((q) => q.uid));
        if (tryAction(() => ps.buy(engineIdx))) {
          for (const q of ps.allChess()) {
            if (!beforeUids.has(q.uid)) keepUids.add(q.uid);
          }
          takeTrackedOffers();
          acts++;
          dry = 0;
          yield;
          continue;
        }
      }
    }

    const visiConfirmed = visiHot;
    const refreshCost = gd.refreshPrice;
    const hotReserve = (invMul >= 3 || visiHot || miraHot) ? 0 : reserve;
    const investHotRoll = !profitOnly && (
      (invMul >= 3 && ps.funds >= refreshCost + 1 + hotReserve)
      || (invMul >= 2 && !!ps.bonds?.visiShip?.active && visiL >= 80 && ps.funds >= refreshCost + 3 + reserve)
    );
    const investRoll = !profitOnly && invMul >= 2
      && ((ps.layers?.investShip || 0) >= 80 || ps.funds >= refreshCost + 8 + reserve)
      && ps.funds >= refreshCost + 3 + reserve;
    const ownedInvestCount = needInvestFill
      ? new Set(ps.allChess()
        .filter((q) => (gd.chess(q.id)?.bonds || []).includes('investShip'))
        .map((q) => gd.baseIdOf(q.id))).size
      : 0;
    const investPairHuntRoll = !profitOnly && needInvestFill && ownedInvestCount >= 2
      && !!ps.bonds?.visiShip?.active && m.round >= 7 && ps.funds >= refreshCost + 4 + reserve;
    const canPaidRoll = profitOnly
      ? ((miraHot || visiConfirmed) && ps.funds >= refreshCost + reserve)
      : (((miraHot || visiConfirmed) && ps.funds >= refreshCost + hotReserve)
        || investHotRoll || investRoll || investPairHuntRoll);

    if (!free && !canPaidRoll) break;
    if (!free && canPaidRoll && typeof checkPaidRoll === 'function' && !checkPaidRoll(m, ps)) {
      break;
    }
    if (!tryAction(() => ps.refresh())) break;
    acts++;
    dry++;
    yield;
  }
  crackCoinItems(ps);
}
