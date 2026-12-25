// server/match/botPrtsEngine.js — Natural-Start Infinite & Positional Multiplier Engine Helpers for PRTS:
// inspects unbanned engine bonds (Investor / Foresight / Marvel / Kazimierz), activates hand-counting engines,
// executes bounded net-positive / high-stack cycle bursts from natural R6-R14 starts, and flags positional multipliers.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { requireActiveOf } from '../sim/content/garrisons/meta.js';
import { battleStackRoomWorthFarming, isMeaningfulDeckBond, isRedundantConverter } from './botPrtsValue.js';
import { countFree, freeSlot } from './board.js';
import { prtsEquip } from './botPrtsHumanItems.js';
import { gdOf, isAiSeat, isBondBlocked, ownedBandSummary, prtsRoleOf, prtsState, tryAction } from './botPrtsMacro.js';
import {
  classifyEngineRole,
  converterTargetBonds,
  copyFrontOperators,
  hasUnitObtainTrait,
  isHarmfulSupportMerge,
  prtsPriceToken,
  retriggerSources,
  retriggerTable,
  traitBuyValues,
  traitsOf,
} from './botPrtsTraits.js';
import {
  prtsDesignatedPolicy,
  prtsEffectivePolicy,
  prtsPolicyIds,
} from './botPrtsPolicy.js';
import {
  activeRefreshDiscountProb,
  ASTGENNE_BASE,
  canFieldActiveConverter,
  CIVILIGHT_BASE,
  closingUnlockGap,
  deckCountingBonds,
  DUSK_BASE,
  EXECUTOR_ALTER_BASE,
  hasRoundGainPrinter,
  hasUnlockedEngine,
  HYPER_UNLOCKED_MIN_LP,
  INES_BASE,
  INVESTOR_BOND,
  isBondActivatable,
  isCustomKeepId,
  isInfiniteViableSeed,
  isLastMatchRound,
  MIRA_BOND,
  MOUNTAIN_BASE,
  r15BankedBondPlan,
  saleLockedUids,
  SANTALLA_BASE,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
  VISI_BOND,
} from './botPrtsRoles.js';

export const ENGINE_BONDS = Object.freeze([INVESTOR_BOND, VISI_BOND, MIRA_BOND]);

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
  'SERVER_TRIGGER_FRONT_COUNT',
  'SERVER_FRONT_SAME_EFFECT_PREP_FIN',
  'SERVER_FRONT_SAME_EFFECT_PREP_START',
  'SERVER_MOST_BOND',
  'SERVER_ADD_BOND_POSITION',
  'SERVER_ADD_BOND_METHOD',
  'SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER',
]);

const COIN_ITEM_RE = /^chess_item_1_03_e_/;

// The natural cycle's per-operator list (Swire, Flametail, Provence, Mudrock, Greyy, Texas, Shamare, Exusiai, Earthspirit,
// Tin Man, Leizi, Ashlock, Recordkeeper, rows 6h2 / 6h3) is replaced by the trait reader (scoreCycleShopSlot).
const WILDMANE_BASE = 'chess_char_1_19_a';

const ENGINE_PRINTER_BASES = new Set([
  MOUNTAIN_BASE,
  SANTALLA_BASE,
  INES_BASE,
  ASTGENNE_BASE,
  EXECUTOR_ALTER_BASE,
  CIVILIGHT_BASE,
  SARIA_BASE,
]);

export const ENGINE_BRIDGE_BONUS = Object.freeze({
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
  if (cachedRole && prtsPolicyIds().includes(cachedRole)) {
    return prtsEffectivePolicy(m, ps, { rawRole: cachedRole }).isDesignatedEngineSeat(m, ps);
  }
  // a seat not synced yet: its team role from the strategies held (prtsRoleOf: prtsTeamRoles with the ban worth), as
  // the synced role would be
  if (!isAiSeat(ps)) return false;
  const rawRole = prtsRoleOf(m, ps);
  return prtsEffectivePolicy(m, ps, { rawRole }).isDesignatedEngineSeat(m, ps);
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

const HIGH_STACK_ENGINE_THRESHOLD = 5;

function hasSubstituteObtainEngine(m, ps, gd) {
  if (!gd) return false;
  const shopLevel = ps?.shop?.level ?? 1;
  const table = retriggerTable(gd);
  for (const id of table.obtain) {
    const rec = gd.chess(id);
    if (!rec) continue;
    const base = gd.baseIdOf(id);
    if (typeof m?.pool?.left === 'function' && !(m.pool.left(base) > 0)) continue;
    const bonds = rec.bonds || [];
    if (bonds.length > 0 && bonds.every((b) => isBondBlocked(m, gd, b))) continue;
    for (const t of traitsOf(gd, rec)) {
      if (t.event !== 'obtain') continue;
      if (t.kind === 'unit' || t.kind === 'refresh') return true;
      if (t.kind === 'stacks') {
        if ((t.amount || 0) >= HIGH_STACK_ENGINE_THRESHOLD) return true;
        if (Array.isArray(t.amounts) && t.amounts.some((n) => (n || 0) >= HIGH_STACK_ENGINE_THRESHOLD)) return true;
        if (t.counter === 'shopLevel' && (t.rate || 0) * shopLevel >= HIGH_STACK_ENGINE_THRESHOLD) return true;
      }
    }
  }
  return false;
}

/**
 * Inspect disabledBonds (public match state) and pool obtain engines to classify the seed's economic ceiling.
 */
export function engineOpportunity(m, ps) {
  const gd = gdOf(m, ps);
  const hasInvest = !isBondBlocked(m, gd, 'investShip');
  const hasVisi = !isBondBlocked(m, gd, 'visiShip');
  const hasMira = !isBondBlocked(m, gd, 'miraShip');
  const hasKaz = !isBondBlocked(m, gd, 'kazimierzShip');
  const hasObtainEngine = hasSubstituteObtainEngine(m, ps, gd);
  const canInfinite = hasInvest && (hasVisi || hasMira) && hasObtainEngine;
  const mode = canInfinite ? 'infinite' : (hasInvest || hasVisi || hasMira) ? 'econ_hybrid' : 'pos_stack';
  return { hasInvest, hasVisi, hasMira, hasKaz, hasObtainEngine, canInfinite, mode };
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

/**
 * True when a hyper engine seat is mature (`L5+`, R8+) and both seat and co-op lobby LP are healthy
 * enough to invest bench slots/gold in Investor / Foresight / Marvel bridge assembly without breaking Unite.
 */
export function canHoldEngineBridges(m, ps, { role = 'anchor', forBuy = false } = {}) {
  if (!ps) return false;
  const gd = gdOf(m, ps);
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  if (
    desigPolicy.keepsEngineThroughTeamLpDip(m, ps)
    && m.round >= 5
    && m.round < gd.bossRound
  ) {
    if (!isInfiniteViableSeed(m, ps)) return false;
    if ((ps.shop?.level ?? 1) < 4) return false;
    const minLp = hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : (forBuy ? 12 : 10);
    return (ps.lp ?? 0) >= minLp;
  }
  const effPolicy = prtsEffectivePolicy(m, ps, { rawRole: role });
  const policy = effPolicy.rolePolicyConfig();
  if (!policy.allowEngineBridges || !isInfiniteViableSeed(m, ps)) return false;
  if (!effPolicy.isDesignatedEngineSeat(m, ps)) return false;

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
  const anyDeckActive = deckCountingBonds(gd).some((b) => !!ps.bonds?.[b]?.active && !isBondBlocked(m, gd, b));
  const convTargetBonds = new Set();
  const ownedConvByBond = new Map();
  if (anyDeckActive && m.round >= 8) {
    for (const q of ps.allChess()) {
      const qRec = gd.chess(q.id);
      if (!qRec || !classifyEngineRole(gd, qRec).isConverter) continue;
      for (const cb of converterTargetBonds(gd, qRec)) {
        if (!isBondBlocked(m, gd, cb) && !ps.bonds?.[cb]?.active && (gd.bond(cb)?.thresholds?.[0] ?? 99) <= 3) {
          convTargetBonds.add(cb);
        }
      }
    }
    if (convTargetBonds.size > 0) {
      for (const cb of convTargetBonds) ownedConvByBond.set(cb, 0);
      const seenB = new Set();
      for (const q of ps.allChess()) {
        const qb = gd.baseIdOf(q.id);
        if (seenB.has(qb)) continue;
        seenB.add(qb);
        for (const cb of gd.chess(q.id)?.bonds || []) {
          if (ownedConvByBond.has(cb)) ownedConvByBond.set(cb, ownedConvByBond.get(cb) + 1);
        }
      }
    }
  }
  const wantDusk = m.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlocked(m, gd, 'yanShip') || !isBondBlocked(m, gd, 'arcaneShip'))
    && !ownedBases.has(DUSK_BASE);
  const wantAstgenne = m.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlocked(m, gd, 'arcaneShip') || !isBondBlocked(m, gd, 'skillfulShip'))
    && !ownedBases.has(ASTGENNE_BASE);
  const sariaCount = ps.allChess().filter((q) => {
    const r = q?.kind === 'chess' ? gd.chess(q.id) : null;
    return !!r && classifyEngineRole(gd, r).isCopyPrepFin;
  }).length;
  const hasUncappedConv = ps.allChess().some((q) => {
    const r = q?.kind === 'chess' ? gd.chess(q.id) : null;
    if (!r || !classifyEngineRole(gd, r).isConverter) return false;
    return converterTargetBonds(gd, r).some(
      (cb) => !isBondBlocked(m, gd, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP,
    );
  });
  const wantCopyFin = m.round >= 7
    && (hasPrinter || hasUncappedConv)
    && sariaCount < (hasUnlockedEngine(m, ps, gd) ? 2 : 1);
  if (!needInvest && !needMountain && !needVisi && !needVisiFarm && !needMira
    && !wantSwireBank && !wantDusk && !wantAstgenne && !wantCopyFin && convTargetBonds.size === 0) return false;

  const focus = prtsState(ps).focus ?? null;
  let bestIdx = -1;
  let bestScore = 0;

  (ps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    const base = gd.baseIdOf(slot.id);
    if (ps.completesChessMerge?.(slot.id) && isHarmfulSupportMerge(m, ps, gd, slot.id)) return;
    const merges = !!ps.completesChessMerge?.(slot.id);
    const isExtra501 = base === EXECUTOR_ALTER_BASE && needVisiFarm && m.round >= 6
      && (ex501Count < 2 || merges);
    const rec = gd.chess(slot.id);
    if (!rec) return;
    const isSwireExtra = base === SWIRE_ALTER_BASE && wantSwireBank;
    const isCopyFinExtra = wantCopyFin && classifyEngineRole(gd, rec).isCopyPrepFin;
    if (ownedBases.has(base) && !isExtra501 && !isSwireExtra && !isCopyFinExtra) return;
    const bonds = rec.bonds || [];
    const price = ps.priceOf(slot);
    const invTh = gd.bond('investShip')?.thresholds?.[0] ?? 3;
    const visiTh = gd.bond('visiShip')?.thresholds?.[0] ?? 2;
    const completesInvest = needInvest && (ownedByBond.get('investShip') || 0) >= invTh - 1
      && bonds.includes('investShip');
    const completesVisi = needVisi && (ownedByBond.get('visiShip') || 0) >= visiTh - 1
      && bonds.includes('visiShip');
    if (m.round < 8 && !completesInvest && !completesVisi && !merges && freeHand <= 2) return;
    const isKeyBridge = base === DUSK_BASE
      || base === ASTGENNE_BASE
      || base === SARIA_BASE
      || (m.round >= 8 && classifyEngineRole(gd, rec).isConverter);
    if (freeHand < 2 && !completesInvest && !completesVisi && base !== EXECUTOR_ALTER_BASE && !isKeyBridge && !merges) return;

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
    } else if (isCopyFinExtra) {
      score = Math.max(score, sariaCount === 0 ? 128 : 116);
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
    if (convTargetBonds.size > 0 && !ownedBases.has(base)) {
      for (const cb of bonds) {
        if (!convTargetBonds.has(cb)) continue;
        const th0 = gd.bond(cb)?.thresholds?.[0] ?? 99;
        if (th0 <= 3 && (ownedConvByBond.get(cb) || 0) + 1 >= th0) {
          score = Math.max(score, 118);
          hits++;
          break;
        }
      }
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
  const idx = prtsDesignatedPolicy(m, ps).assemblyShopPick(m, ps, { reserve });
  return idx >= 0 && tryAction(() => ps.buy(idx));
}

/**
 * Shared paid-roll gate for natural infinite loops: keeps hot Investor/Foresight/Marvel
 * engines spinning without aborting on 3-roll foresight dry patches.
 */
export function isHotInfinitePaidRoll(m, ps, { fallback = null } = {}) {
  const gd = gdOf(m, ps);
  const inv = ps?.bonds?.investShip;
  const hotInv = !!inv?.active && (inv.tier >= 2 || (ps.layers?.investShip || 0) >= 100);
  const hotVisi = !!ps?.bonds?.visiShip?.active && (ps.layers?.visiShip || 0) >= 150;
  const hotMira = !!ps?.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 100;
  const preUnlockInvPrinter = !!inv?.active
    && !!gd
    && hasRoundGainPrinter(gd, ps, 'investShip')
    && (ps.funds ?? 0) >= (gd.refreshPrice ?? 1) + 4;
  if (hotInv || hotVisi || hotMira || preUnlockInvPrinter) return true;
  return typeof fallback === 'function' ? !!fallback(m, ps) : true;
}

/**
 * True when natural board/hand economy reaches a profit or high-velocity cycle liftoff point.
 */
export function shouldRunNaturalInfinite(m, ps) {
  const gd = gdOf(m, ps);
  const lastRound = gd.hiddenRound ?? gd.bossRound;
  if (!ps || m.round < 4 || m.round > lastRound) return false;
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
  const hasCoins = [...(ps.hand || []), ...(ps.temp || [])]
    .some((p) => p?.kind === 'item' && isCoinItemId(p.id));
  if (investActive && (visiActive || miraActive || ps.shop.freeRefreshes >= 1 || ps.funds >= 6 || hasCoins)) return true;
  if (ps.funds >= 2) {
    return ps.shop.slots.some((s) => scoreCycleShopSlot(m, ps, gd, s, invMul, 0, !investActive) > 0);
  }
  return false;
}

function isCoinGrantReward(gd, r) {
  if (!r || r.kind !== 'item' || !r.trait || !(r.funds > 0)) return false;
  const gar = typeof gd?.garrison === 'function' ? gd.garrison(r.trait) : null;
  if (gar?.effectKey !== 'SERVER_GAIN_EQUIP') return false;
  const itemId = gar.bbStr?.chess;
  const item = itemId && typeof gd?.item === 'function' ? gd.item(itemId) : null;
  return Array.isArray(item?.buffs) && item.buffs.some((b) => b?.key === 'equip_destory_gain_random_coin');
}

function crackCoinItems(ps) {
  const coins = [...ps.hand, ...(ps.temp || [])].filter((it) => it?.kind === 'item' && isCoinItemId(it.id));
  if (!coins.length) return;
  const cap = ps.gd?.equipPerChess || 2;
  const carrier = ps.allChess().find((p) => (p.items?.length || 0) < cap) || ps.allChess()[0];
  if (!carrier) return;
  for (const coin of coins) {
    if (!ps.find(coin.uid)) continue;
    // the full-carrier fallback replaces an item: never on a human seat under AI control (botPrtsHumanItems.js)
    prtsEquip(ps.m, ps, coin, carrier);
  }
}

function obtainHighYieldLayers(m, ps, gd, rec, invMul) {
  const mul = Math.max(1, invMul || 1);
  let total = 0;
  for (const gid of rec?.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (!g || g.eventType !== 'SERVER_GAIN') continue;
    const mustBeActive = requireActiveOf(g);
    const key = g.effectKey;
    const bb = g.bb || {};
    const bs = g.bbStr || {};
    const addForBond = (bondId, amt) => {
      if (!bondId || !(amt > 0)) return;
      if (isBondBlocked(m, gd, bondId)) return;
      if ((ps.layers?.[bondId] || 0) >= BOND_LAYER_CAP) return;
      if (mustBeActive && !ps.bonds?.[bondId]?.active) return;
      total += amt * mul;
    };
    if (key === 'SERVER_ADD_BOND_CHESS_ALL') {
      const amt = Number(bb.count) || 0;
      for (const bondId of rec.bonds || []) addForBond(bondId, amt);
    } else if (key === 'SERVER_ADD_BOND') {
      const amt = Number(bb.count) || 0;
      const bonds = String(bs.bond || '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const bondId of bonds) addForBond(bondId, amt);
    } else if (key === 'SERVER_ADD_MULTIPLE_BOND') {
      const bonds = String(bs.bond || '').split(',').map((x) => x.trim()).filter(Boolean);
      const counts = String(bs.count || '').split(',').map((x) => Number(x.trim()) || 0);
      bonds.forEach((bondId, idx) => addForBond(bondId, counts[idx] ?? counts[counts.length - 1] ?? 0));
    }
  }
  return total;
}

/**
 * The natural cycle's score of a shop slot (naturalInfiniteSteps buys the best one and sells the leftovers again,
 * sellNaturalCycleLeftovers), or -1. Never a custom tier 6 operator: the seat keeps every one it owns
 * (customKeepUids), so one bought as cycle fodder would stay on the bench.
 */
export function scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, profitOnly = false, floor = 0, cashNeutralOnly = false) {
  if (!slot || slot.sold || slot.kind !== 'chess') return -1;
  if (isCustomKeepId(gd, slot.id)) return -1;
  if (freeSlot(ps.hand) < 0) return -1;
  const price = ps.priceOf(slot);
  const rec = gd.chess(slot.id);
  if (!rec) return -1;
  if (ps.completesChessMerge?.(slot.id) && isHarmfulSupportMerge(m, ps, gd, slot.id)) return -1;
  // Rows 6h2, 6h3: the cycle buys and sells again, so it pays only when the trait reader's sum of what obtaining and
  // selling this operator pays on her board (the obtain repeat of an active Investor, the board's counters of obtains
  // and funds spent, stacks at what they reach, Foresight's coins and discount share) is above its price; break-even
  // is refused. A buy whose funds come straight back (the sale, its fund and refresh rewards) may dip into the reserve.
  // `profitOnly` takes only a cycle whose funds alone come back with profit. `invMul` is kept for the callers' order.
  // `floor`: funds the buy must leave whatever comes back (row 6o: the spending plan's, botPrtsEconomy.js prtsPlanHold;
  // a cycled unit may be kept, so its sale is not counted on).
  // A once-per-round strategy price token is a scarce resource: if cycling this slot would burn it,
  // price the cycle at its undiscounted base price so the discount is never treated as free buy-and-sell profit.
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  const token = prtsPriceToken(m, ps, gd);
  const usesToken = !!token?.unused && token.qualifies(slot.id);
  const basePrice = usesToken ? Math.max(price, token.basePrice(slot)) : price;
  const tv = traitBuyValues(m, ps, { gd, owned: ownedBandSummary(m, ps) }, slot.id, basePrice);
  const countUnitSell = desigPolicy.countsUnitSellInCashBack(m, ps);
  const sellEntry = gd.economy?.chessSell?.[1];
  const unitSellVal = typeof sellEntry === 'number'
    ? sellEntry
    : (Number.isFinite(sellEntry?.normal) ? sellEntry.normal : 1);
  let cashBack = 0;
  let immediateCashBack = 0;
  for (const r of tv.rewards) {
    if (r.on === 'hold') continue;
    let delta = 0;
    if (r.kind === 'funds' || r.kind === 'refresh') {
      delta = r.funds;
    } else if (isCoinGrantReward(gd, r)) {
      delta = r.funds;
    } else if (countUnitSell && (r.kind === 'unit' || r.kind === 'offer')) {
      const unitAmt = Math.max(0, r.amount || 1);
      delta = r.kind === 'offer' ? unitAmt * unitSellVal : Math.min(Math.max(0, r.funds || 0), unitAmt * unitSellVal);
    }
    if (delta !== 0) {
      cashBack += delta;
      if (!r.pending) immediateCashBack += delta;
    }
  }
  const withinCashBack = cashBack >= basePrice - 1e-9;
  const immediatelyCovered = immediateCashBack >= basePrice - 1e-9;
  if (cashNeutralOnly && !withinCashBack) return -1;
  const maxNetSpend = profitOnly ? 0 : desigPolicy.maxCycleNetSpend(m, ps, gd);
  const deckBonds = maxNetSpend > 0 ? deckCountingBonds(gd) : [];
  const hasOwnedRoundGain = maxNetSpend > 0 && deckBonds.some((b) => (
    !!ps.bonds?.[b]?.active && hasRoundGainPrinter(gd, ps, b)
  ));
  const gapInfo = maxNetSpend > 0 ? closingUnlockGap(m, ps, gd) : { closing: false, bondId: null, gap: Infinity };
  const feedsClosingBond = gapInfo.closing && gapInfo.bondId && (
    (!!ps.bonds?.[gapInfo.bondId]?.active && hasRoundGainPrinter(gd, ps, gapInfo.bondId))
    || tv.rewards.some((r) => r.on !== 'hold' && r.kind === 'stacks' && r.bond === gapInfo.bondId)
  );
  const hasActiveEngineStackReward = maxNetSpend > 0 && (
    hasOwnedRoundGain
    || tv.rewards.some((r) => r.on !== 'hold' && r.kind === 'stacks' && deckBonds.includes(r.bond))
  );
  const preUnlockPrinterRamp = hasOwnedRoundGain && !hasUnlockedEngine(m, ps, gd);
  const bossConvCashOut = m.round >= gd.bossRound && canFieldActiveConverter(gd, ps);
  const isFinalRound = m.round >= (gd.hiddenRound ?? gd.bossRound);
  const hasOfferReward = !profitOnly && tv.rewards.some((r) => r.on !== 'hold' && r.kind === 'offer');
  const offerCashOutOk = hasOfferReward
    && hasUnlockedEngine(m, ps, gd)
    && bossConvCashOut
    && basePrice - cashBack <= 1 + 1e-9
    && ps.funds - price >= Math.max(reserve, 2);
  const highYieldLayers = profitOnly ? 0 : obtainHighYieldLayers(m, ps, gd, rec, invMul);
  const highYieldStackCycleOk = !profitOnly
    && hasUnlockedEngine(m, ps, gd)
    && (
      offerCashOutOk
      || (highYieldLayers >= 10
        && basePrice - cashBack <= 1 + 1e-9
        && ps.funds - price >= (bossConvCashOut ? reserve : (reserve + 5)))
      || (bossConvCashOut
        && highYieldLayers >= 24
        && basePrice - cashBack <= 2 + 1e-9
        && ps.funds - price >= Math.max(reserve, 8))
      || (isFinalRound
        && highYieldLayers >= 24
        && basePrice - cashBack <= 3 + 1e-9
        && ps.funds - price >= Math.max(reserve, 8))
    );
  const minLeftFunds = bossConvCashOut
    ? reserve
    : (feedsClosingBond ? (reserve + 1) : (preUnlockPrinterRamp ? (reserve + 3) : (reserve + 5)));
  const cheapNetSpendOk = hasActiveEngineStackReward
    && basePrice - cashBack <= maxNetSpend + 1e-9
    && ps.funds - price >= minLeftFunds;
  const enforceCash = !profitOnly && desigPolicy.enforcesCycleCashDiscipline(m, ps);
  if (enforceCash && !withinCashBack && !cheapNetSpendOk && !highYieldStackCycleOk) {
    return -1;
  }
  const relaxHold = desigPolicy.relaxesPlanHoldForEngine(m, ps);
  const allowFloorBypass = (withinCashBack && (enforceCash || relaxHold))
    || ((cheapNetSpendOk || highYieldStackCycleOk) && relaxHold);
  if (floor > 0 && ps.funds - price < floor && !allowFloorBypass) {
    return -1;
  }
  const momentum = profitOnly ? 0 : desigPolicy.cycleMomentumBonus(m, ps, gd);
  const highYieldBonus = highYieldStackCycleOk
    ? Math.max(offerCashOutOk ? 0.6 : 0, Math.min(2.4, highYieldLayers * 0.06))
    : 0;
  const cheapBonus = Math.max(
    cheapNetSpendOk ? desigPolicy.cheapStackCycleBonus(m, ps, gd) : 0,
    highYieldBonus,
  );
  const effVal = (highYieldStackCycleOk ? Math.max(0, tv.buySell) : tv.buySell) + momentum + cheapBonus;
  if (!(tv.buySell > 1e-9) && !((momentum > 0 || cheapBonus > 0) && (withinCashBack || cheapNetSpendOk || highYieldStackCycleOk) && effVal > 1e-9)) {
    return -1;
  }
  if (profitOnly && !(cashBack > basePrice + 1e-9)) return -1;
  const requiredReserve = withinCashBack
    ? 0
    : (bossConvCashOut ? reserve : ((cheapNetSpendOk || highYieldStackCycleOk) ? reserve + 1 : reserve));
  if (m.round >= gd.bossRound && withinCashBack && !immediatelyCovered
    && cashBack <= basePrice + 1e-9
    && ps.funds - price + immediateCashBack < Math.max(reserve, 2)) {
    // Break-even pending gold (SERVER_ONCE_GOLD) must keep post-sell live cash >= 2g on boss rounds;
    // net-profit banks (e.g. Mudrock +6g pending for R15) remain allowed on non-final R14.
    return -1;
  }
  if (price > ps.funds - requiredReserve) return -1;
  const cashPriority = (enforceCash && withinCashBack) ? 200 : 0;
  return 640 + cashPriority + Math.min(610, effVal * 60);
}

export function sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusIncomplete, profitOnly = false) {
  const counts = new Map();
  for (const q of ps.allChess()) {
    const b = gd.baseIdOf(q.id);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  // the hyper seat's Investor members and the seat's custom tier 6 operators (the cycle never buys one as fodder:
  // scoreCycleShopSlot)
  const saleLocked = saleLockedUids(m, ps);
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  const aggressiveResell = !profitOnly && desigPolicy.resellsCycleFodderAggressively(m, ps);
  const cheapPairMode = !profitOnly && desigPolicy.holdsCheapCyclePairs(m, ps, gd);
  const bankedKeep = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd).keepUids : null;
  const pieces = ps.allChess().slice();
  const goldenBases = new Set();
  let hasPrinterOrConv = false;
  let hasUncappedConv = false;
  for (const x of pieces) {
    if (gd.isGolden(x.id)) goldenBases.add(gd.baseIdOf(x.id));
    const xr = gd.chess(x.id);
    if (!xr) continue;
    const xt = classifyEngineRole(gd, xr);
    if (xt.isEnginePrinter) hasPrinterOrConv = true;
    if (xt.isConverter) {
      hasPrinterOrConv = true;
      if (converterTargetBonds(gd, xr).some((cb) => isBondActivatable(m, gd, ps, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP)) {
        hasUncappedConv = true;
      }
    }
  }
  const deckBondBases = new Map();
  for (const x of pieces) {
    const xb = gd.baseIdOf(x.id);
    for (const id of gd.chess(x.id)?.bonds || []) {
      if (gd.bond(id)?.countMode !== 'BOARD_AND_DECK' || !ps.bonds?.[id]?.active) continue;
      if (!deckBondBases.has(id)) deckBondBases.set(id, new Set());
      deckBondBases.get(id).add(xb);
    }
  }
  if (cheapPairMode && countFree(ps.hand) <= 3) {
    // Sell cheap singletons before breaking 2-copy pairs so merges stay live when hand space tightens.
    pieces.sort((a, b) => {
      const ca = counts.get(gd.baseIdOf(a.id)) || 0;
      const cb = counts.get(gd.baseIdOf(b.id)) || 0;
      const pairA = (!gd.isGolden(a.id) && gd.chessPrice(gd.baseIdOf(a.id)) <= 2 && ca === 2) ? 1 : 0;
      const pairB = (!gd.isGolden(b.id) && gd.chessPrice(gd.baseIdOf(b.id)) <= 2 && cb === 2) ? 1 : 0;
      return pairA - pairB;
    });
  }
  for (const q of pieces) {
    if (keepUids.has(q.uid) || saleLocked.has(q.uid) || bankedKeep?.has(q.uid)) continue;
    const isGolden = gd.isGolden(q.id);
    const rec = gd.chess(q.id);
    const qTag = rec ? classifyEngineRole(gd, rec) : null;
    const keepsDeckBond = (rec?.bonds || []).some((id) => isMeaningfulDeckBond(gd, ps, id));
    if (isGolden) {
      const tightHandLowGold = countFree(ps.hand) <= 1
        && (gd.tierOf(q.id) || 1) <= 4
        && !(q.items || []).length
        && !rec?.diyFor
        && !qTag?.isConverter
        && !qTag?.isCopyPrepFin
        && !keepsDeckBond;
      // Sell back cheap cycle-merged T1/T2 elites once hand tightens, or expendable T<=4 elites at <=1 free slot.
      if (!(cheapPairMode && (gd.tierOf(q.id) || 1) <= 2 && countFree(ps.hand) <= 3) && !tightHandLowGold) continue;
    }
    const b = gd.baseIdOf(q.id);
    if (!isGolden) {
      const freeHandNow = countFree(ps.hand);
      const inHandNow = ps.hand.includes(q);
      const tightDup = freeHandNow <= 1 && inHandNow && (counts.get(b) || 0) >= 2;
      const isUncappedConvCopy = !!qTag?.isConverter
        && !goldenBases.has(b)
        && !isRedundantConverter(m, ps, gd, q, pieces)
        && !(tightDup && (gd.tierOf(q.id) || 1) <= 4)
        && converterTargetBonds(gd, rec).some((cb) => isBondActivatable(m, gd, ps, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP);
      const keepCopyFin = !!qTag?.isCopyPrepFin
        && hasPrinterOrConv
        && (counts.get(b) || 0) <= 2
        && !tightDup
        && (!isLastMatchRound(m, gd) || hasUncappedConv);
      if (rec?.diyFor || isUncappedConvCopy || keepCopyFin) {
        keepUids.add(q.uid);
        continue;
      }
      if (keepsDeckBond && (counts.get(b) || 0) <= 1) {
        const dropsDeckTier = (rec?.bonds || []).some((id) => {
          if (!isMeaningfulDeckBond(gd, ps, id)) return false;
          const bond = gd.bond(id);
          const tier = ps.bonds[id].tier || 1;
          const need = Array.isArray(bond.thresholds) ? (bond.thresholds[tier - 1] ?? 1) : 1;
          return (deckBondBases.get(id)?.size || 0) <= need;
        });
        if (dropsDeckTier) continue;
      }
    }
    if (!isGolden && cheapPairMode && countFree(ps.hand) >= 4
      && gd.chessPrice(b) <= 2 && (counts.get(b) || 0) <= 2) {
      continue;
    }
    const clogBench = aggressiveResell && countFree(ps.hand) <= 2;
    const needEngine = !profitOnly && !clogBench && m.round < gd.bossRound && (rec?.bonds || []).some((id) => ENGINE_BONDS.includes(id)
      && !isBondBlocked(m, gd, id)
      && !ps.bonds?.[id]?.active
      && (counts.get(b) || 0) <= 1);
    const needFocus = !profitOnly && !aggressiveResell && focusIncomplete && !!focus && (rec?.bonds || []).includes(focus)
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
 * Row 6o (botPrtsEconomy.js prtsPlanHold): `floor`, funds every buy, level-up and paid roll of the run leaves, the hot
 * engine's and the cash-back cycles' included; `mayRefresh()`, when given, must allow each refresh (free ones too), so
 * the run throws away no card the spending plan chose. Both default to no limit.
 */
export function* naturalInfiniteSteps(m, ps, {
  maxActions = 380,
  reserve = 0,
  takeOffers = null,
  freeHandRoom = null,
  profitOnly = false,
  checkPaidRoll = null,
  floor = 0,
  mayRefresh = null,
  buyCycleItem = null,
  allowLevelUp = true,
} = {}) {
  const gd = gdOf(m, ps);
  const keepUids = new Set(ps.allChess().map((q) => q.uid));
  const focus = ps.botStrategyState?.prts?.focus ?? null;
  const th = focus ? gd.bond(focus)?.thresholds : null;
  const focusTop = Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;

  let acts = 0;
  let dry = 0;
  const isMultiRetriggerUnitTarget = (id) => {
    if (m.round >= (gd.hiddenRound ?? gd.bossRound)) return false;
    if (!hasUnitObtainTrait(gd, id)) return false;
    if (retriggerSources(m, ps, { gd }).length < 2) return false;
    const base = gd.baseIdOf(id);
    if (gd.isGolden(id)) return true;
    return !ps.allChess().some((x) => gd.baseIdOf(x.id) === base && gd.isGolden(x.id));
  };
  const takeTrackedOffers = () => {
    if (!ps.offers?.length || !takeOffers) return false;
    const beforePieces = ps.allChess();
    const before = new Set(beforePieces.map((q) => q.uid));
    const beforeBases = new Set(beforePieces.map((q) => gd.baseIdOf(q.id)));
    const locked = saleLockedUids(m, ps);
    takeOffers();
    for (const q of ps.allChess()) {
      if (before.has(q.uid)) continue;
      const rec = gd.chess(q.id);
      if (!rec) continue;
      const base = gd.baseIdOf(q.id);
      const dupGolden = gd.isGolden(q.id) && ps.allChess().some(
        (x) => x?.kind === 'chess' && x.uid !== q.uid && gd.isGolden(x.id) && gd.baseIdOf(x.id) === base,
      );
      const isKeyMeta = (gd.isGolden(q.id) && (gd.tierOf(q.id) || 1) >= 3 && !dupGolden) || !!rec.diyFor || locked.has(q.uid);
      const tag = classifyEngineRole(gd, rec);
      const isFinal = isLastMatchRound(m, gd);
      const isNewEngineRole = !beforeBases.has(base) && (
        tag.isCopyPrepFin
        || (!isFinal && (
          tag.isEnginePrinter
          || tag.isBattleStackDoubler
          || tag.isRetrigger
          || tag.isCopyPrepStart
        ))
      );
      const isConverterMergeCopy = tag.isConverter
        && !gd.isGolden(q.id)
        && !ps.allChess().some((x) => gd.baseIdOf(x.id) === base && gd.isGolden(x.id));
      const isSecondCopyFin = tag.isCopyPrepFin
        && ps.allChess().filter((x) => gd.baseIdOf(x.id) === base).length <= 2;
      const isNewEngineBridge = !isFinal && !beforeBases.has(base) && (rec.bonds || []).some(
        (b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b) && !ps.bonds?.[b]?.active,
      );
      if (isKeyMeta || isNewEngineRole || isConverterMergeCopy || isSecondCopyFin || isNewEngineBridge || isMultiRetriggerUnitTarget(q.id)) {
        keepUids.add(q.uid);
      }
    }
    return true;
  };
  while (acts < maxActions) {
    crackCoinItems(ps);
    const unlockedNow = hasUnlockedEngine(m, ps, gd);
    if (takeTrackedOffers()) {
      const focusCount = focus ? (ps.bonds?.[focus]?.count || 0) : 0;
      sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusCount < focusTop, profitOnly);
    }

    if (!profitOnly && m.round < gd.bossRound) {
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
    const visiL = ps.layers?.visiShip || 0;
    const investActive = !!inv?.active;
    const investBlocked = isBondBlocked(m, gd, 'investShip');
    const needInvestFill = !investBlocked && !investActive;
    const miraHot = !!ps.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 100;
    const visiHot = (!!ps.bonds?.visiShip?.active && visiL >= 150)
      || (invMul >= 3 && !!ps.bonds?.visiShip?.active && visiL >= 80);
    const dryCap = (visiHot || (invMul >= 2 && (!!ps.bonds?.visiShip?.active || !!ps.bonds?.miraShip?.active)))
      ? 48
      : (invMul >= 2 ? 36 : 28);
    if (dry >= dryCap) break;
    if (freeSlot(ps.hand) < 0 && typeof freeHandRoom === 'function') {
      freeHandRoom();
    }
    if (freeSlot(ps.hand) < 0) crackCoinItems(ps);

    // Pass 1: cash-neutral / cash-positive cycle slots first so free cash & obtains fuel engine buys.
    let cashIdx = -1;
    let cashScore = -1;
    ps.shop.slots.forEach((slot, idx) => {
      const sc = scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, profitOnly, floor, true);
      if (sc > cashScore) {
        cashScore = sc;
        cashIdx = idx;
      }
    });
    if (cashIdx >= 0) {
      const beforeUids = new Set(ps.allChess().map((q) => q.uid));
      const boughtId = ps.shop.slots[cashIdx]?.id;
      const retainUnitTarget = !!boughtId && isMultiRetriggerUnitTarget(boughtId);
      if (tryAction(() => ps.buy(cashIdx))) {
        const postBanked = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd).keepUids : null;
        if (retainUnitTarget || postBanked?.size) {
          for (const q of ps.allChess()) {
            if (beforeUids.has(q.uid)) continue;
            if ((retainUnitTarget && isMultiRetriggerUnitTarget(q.id)) || postBanked?.has(q.uid)) {
              keepUids.add(q.uid);
            }
          }
        }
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

    // Pass 1.5: high-ROI economy / stack / merge / sell-recruit items inside the infinite rolling loop.
    if (!profitOnly && typeof buyCycleItem === 'function' && freeSlot(ps.hand) >= 0) {
      const beforeItemSpawnUids = new Set(ps.allChess().map((q) => q.uid));
      if (buyCycleItem({ takeOffers: takeTrackedOffers, floor, reserve })) {
        const postBanked = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd).keepUids : null;
        const allAfter = ps.allChess();
        for (const q of allAfter) {
          if (beforeItemSpawnUids.has(q.uid)) continue;
          const qRec = gd.chess(q.id);
          if (!qRec) continue;
          const base = gd.baseIdOf(q.id);
          const qTag = classifyEngineRole(gd, qRec);
          const hasGoldCopy = allAfter.some(
            (x) => x.uid !== q.uid && gd.isGolden(x.id) && gd.baseIdOf(x.id) === base,
          );
          const keepConv = qTag.isConverter
            && !hasGoldCopy
            && converterTargetBonds(gd, qRec).some((cb) => isBondActivatable(m, gd, ps, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP);
          const keepCopyFin = qTag.isCopyPrepFin && allAfter.filter((x) => gd.baseIdOf(x.id) === base).length <= 2;
          const keepGold = gd.isGolden(q.id) && (gd.tierOf(q.id) || 1) >= 3 && !hasGoldCopy;
          if (qRec.diyFor || keepConv || keepCopyFin || keepGold || postBanked?.has(q.uid)) {
            keepUids.add(q.uid);
          }
        }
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

    // Pass 2: engine/converter/bridge buys (fueled by Pass 1 cash) before -1g stack fodder.
    let hasPrinter = false;
    const anyDeckActiveNow = deckCountingBonds(gd).some((b) => !!ps.bonds?.[b]?.active && !isBondBlocked(m, gd, b));
    if (!profitOnly && (invMul >= 2 || visiHot || miraHot || needInvestFill || !!ps.bonds?.visiShip?.active || anyDeckActiveNow)
      && freeSlot(ps.hand) >= 0) {
      const ownedBases = new Set();
      const goldenBases = new Set();
      const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
      const convTargetBonds = new Set();
      const retTable = retriggerTable(gd);
      const retriggerBases = new Set(retTable.operators.map((s) => gd.baseIdOf(s.chessId)));
      const obtainBases = new Set(retTable.obtain.map((id) => gd.baseIdOf(id)));
      const copyOps = copyFrontOperators(gd);
      const copyPrepStartBases = new Set(copyOps.prepStart);
      const copyPrepEndBases = new Set(copyOps.prepEnd);
      const huntExtras = prtsDesignatedPolicy(m, ps).isDesignatedEngineSeat(m, ps);
      let ex501Count = 0;
      let swire304Count = 0;
      let mtnCount = 0;
      let hasGoldenMtn = false;
      let hasGoldenDusk = false;
      let hasGoldenAstgenne = false;
      let sariaCount = 0;
      let copyEndCount = 0;
      let hasConverter = false;
      let hasObtainOwned = false;
      let hasPrepStartTrigger = false;
      let hasInBattleEngineStacker = false;
      for (const q of ps.allChess()) {
        const qb = gd.baseIdOf(q.id);
        const qRec = gd.chess(q.id);
        const qTag = qRec ? classifyEngineRole(gd, qRec) : null;
        if (gd.isGolden(q.id)) {
          goldenBases.add(qb);
        }
        if (qb === EXECUTOR_ALTER_BASE && !gd.isGolden(q.id)) ex501Count++;
        if (qb === SWIRE_ALTER_BASE) swire304Count++;
        if (qb === MOUNTAIN_BASE) {
          mtnCount++;
          if (gd.isGolden(q.id)) hasGoldenMtn = true;
        }
        if (qb === DUSK_BASE && gd.isGolden(q.id)) hasGoldenDusk = true;
        if (qb === ASTGENNE_BASE && gd.isGolden(q.id)) hasGoldenAstgenne = true;
        if (qb === SARIA_BASE) sariaCount++;
        if (qTag?.isCopyPrepFin) copyEndCount++;
        if (qTag?.isConverter) {
          hasConverter = true;
          for (const cb of converterTargetBonds(gd, qRec)) {
            if (!isBondBlocked(m, gd, cb) && !ps.bonds?.[cb]?.active && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP) {
              convTargetBonds.add(cb);
            }
          }
        }
        if (qb === MOUNTAIN_BASE || qb === INES_BASE || qb === DUSK_BASE || qb === ASTGENNE_BASE) {
          hasPrinter = true;
        }
        if (qTag?.isEnginePrinter) hasPrinter = true;
        if (qTag?.isInBattle && qTag.targetEngineBonds.length > 0) hasInBattleEngineStacker = true;
        if (qRec && traitsOf(gd, qRec).some((t) => t.kind === 'stacks' && t.event === 'prepEnd' && t.counter === 'obtained' && t.inBoard)) {
          hasPrinter = true;
        }
        if ((qTag?.isEnginePrinter && qTag.isPrepStart)
          || (!retriggerBases.has(qb) && qRec && traitsOf(gd, qRec).some(
            (t) => t.event === 'prepStart' && t.rule !== 'copyFront' && t.kind !== 'none' && t.kind !== 'stacks',
          ))) {
          hasPrepStartTrigger = true;
        }
        if (obtainBases.has(qb)) hasObtainOwned = true;
        if (ownedBases.has(qb)) continue;
        ownedBases.add(qb);
        for (const eb of qRec?.bonds || []) {
          if (ownedByBond.has(eb)) ownedByBond.set(eb, ownedByBond.get(eb) + 1);
        }
      }
      const ownedConvByBond = new Map();
      for (const b of convTargetBonds) ownedConvByBond.set(b, 0);
      if (convTargetBonds.size > 0) {
        const seenConvBases = new Set();
        for (const q of ps.allChess()) {
          const qb = gd.baseIdOf(q.id);
          if (seenConvBases.has(qb)) continue;
          seenConvBases.add(qb);
          const qRec = gd.chess(q.id);
          for (const cb of qRec?.bonds || []) {
            if (ownedConvByBond.has(cb)) ownedConvByBond.set(cb, ownedConvByBond.get(cb) + 1);
          }
        }
      }
      const isFinalRound = m.round >= (gd.hiddenRound ?? gd.bossRound);
      const bankedPlan = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd) : null;
      const hasMultiRetrigger = retriggerSources(m, ps, { gd }).length >= 2;
      const visiActive = !!ps.bonds?.visiShip?.active;
      const invLNow = ps.layers?.investShip || 0;
      const isBossRound = m.round >= gd.bossRound;
      const wantSwireBank = m.round <= 11
        && (!investBlocked || !isBondBlocked(m, gd, 'yanShip'))
        && swire304Count < 4;
      const hasUncappedConvTarget = (targets) => targets.some(
        (cb) => !isBondBlocked(m, gd, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP,
      );
      const wantDusk = m.round >= 8
        && (investActive || visiActive || swire304Count >= 2)
        && hasUncappedConvTarget(['yanShip', 'arcaneShip'])
        && (unlockedNow ? !hasGoldenDusk : !ownedBases.has(DUSK_BASE));
      const wantAstgenne = m.round >= 8
        && (investActive || visiActive || swire304Count >= 2)
        && hasUncappedConvTarget(['arcaneShip', 'skillfulShip'])
        && (unlockedNow ? !hasGoldenAstgenne : !ownedBases.has(ASTGENNE_BASE));
      const wantMtnPreUnlock = !isFinalRound && !unlockedNow && investActive && !investBlocked && invLNow < 100
        && !hasGoldenMtn && mtnCount < 2;
      let engineIdx = -1;
      let engineScore = 0;
      let engineLockBuy = true;
      ps.shop.slots.forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = ps.priceOf(slot);
        if (price > ps.funds - Math.max(reserve, floor)) return;
        const rec = gd.chess(slot.id);
        if (!rec) return;
        const base = gd.baseIdOf(slot.id);
        if (ps.completesChessMerge?.(slot.id) && isHarmfulSupportMerge(m, ps, gd, slot.id)) return;
        const merges = !!ps.completesChessMerge?.(slot.id);
        const roleTag = classifyEngineRole(gd, rec);
        const visiFarm = battleStackRoomWorthFarming(m, ps, gd, 'visiShip');
        const hasGoldEx501 = goldenBases.has(EXECUTOR_ALTER_BASE);
        const wantsEx501 = !isBossRound && base === EXECUTOR_ALTER_BASE
          && ((visiFarm.worth && (ex501Count < 2 || merges))
            || (!isBondBlocked(m, gd, 'visiShip') && visiL < 700 && merges));
        const wantsCiv = !isBossRound && base === CIVILIGHT_BASE
          && !isBondBlocked(m, gd, 'visiShip')
          && (visiFarm.worth
            ? (ex501Count >= 1 || hasInBattleEngineStacker || (visiActive && visiFarm.worth))
            : (visiL < 700 && (hasGoldEx501 || ex501Count >= 2)))
          && !ownedBases.has(base);
        const wantsSaria = base === SARIA_BASE
          && (hasPrinter || hasConverter || (m.round >= 8 && (investActive || visiActive || !!ps.bonds?.miraShip?.active)))
          && (unlockedNow ? sariaCount < 2 : !ownedBases.has(base));
        const wantsSwire = base === SWIRE_ALTER_BASE && wantSwireBank;
        const wantsMtn = base === MOUNTAIN_BASE && wantMtnPreUnlock;
        const convTargets = roleTag.isConverter ? converterTargetBonds(gd, rec) : [];
        const wantsGenericConv = roleTag.isConverter
          && m.round >= 8
          && !goldenBases.has(base)
          && (unlockedNow ? true : !ownedBases.has(base))
          && convTargets.some((cb) => !isBondBlocked(m, gd, cb)
            && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP
            && (ps.bonds?.[cb]?.active || investActive || visiActive));
        const wantsConverter = (base === DUSK_BASE && wantDusk)
          || (base === ASTGENNE_BASE && wantAstgenne)
          || wantsGenericConv;
        const wantsRetrigger = !isFinalRound && huntExtras && !ownedBases.has(base) && retriggerBases.has(base) && (hasObtainOwned || investActive);
        const wantsUnitTarget = !isFinalRound && hasMultiRetrigger && hasUnitObtainTrait(gd, slot.id) && !goldenBases.has(base);
        const wantsCopyStart = !isFinalRound && huntExtras && !ownedBases.has(base) && copyPrepStartBases.has(base) && hasPrepStartTrigger;
        const wantsCopyEnd = huntExtras && copyPrepEndBases.has(base) && (hasPrinter || hasConverter)
          && copyEndCount < (unlockedNow || isBossRound ? 2 : 1);
        const isQualifiedPrinter = roleTag.isEnginePrinter && (
          roleTag.isConverter
            ? converterTargetBonds(gd, rec).some((cb) => !isBondBlocked(m, gd, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP)
            : roleTag.targetEngineBonds.some((bondId) => {
              if (!deckCountingBonds(gd).includes(bondId) || isBondBlocked(m, gd, bondId) || !ps.bonds?.[bondId]?.active) {
                return false;
              }
              const bRec = typeof gd.bond === 'function' ? gd.bond(bondId) : gd.bonds?.[bondId];
              const ms = Array.isArray(bRec?.layerMilestones) ? bRec.layerMilestones : [];
              const topMs = ms.reduce((mx, x) => ((x?.layer ?? 0) >= 100 ? Math.max(mx, x.layer) : mx), 0) || 150;
              return (ps.layers?.[bondId] ?? ps.bonds?.[bondId]?.layers ?? 0) < topMs;
            })
        );
        const isPrinter = (!isBossRound && !ownedBases.has(base) && ENGINE_PRINTER_BASES.has(base))
          || (!ownedBases.has(base) && isQualifiedPrinter)
          || wantsEx501 || wantsCiv || wantsSaria || wantsSwire || wantsMtn || wantsConverter
          || wantsRetrigger || wantsUnitTarget || wantsCopyStart || wantsCopyEnd;
        const inactiveMatches = !isBossRound
          ? (rec.bonds || []).filter(
            (b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b) && !ps.bonds?.[b]?.active,
          )
          : [];
        const fillsBridge = !ownedBases.has(base) && inactiveMatches.length > 0;
        const completesBridge = fillsBridge && inactiveMatches.some(
          (b) => (ownedByBond.get(b) || 0) + 1 >= (gd.bond(b)?.thresholds?.[0] ?? 2),
        );
        let completesConvBond = false;
        let advancesConvBond = false;
        if ((unlockedNow || (m.round >= 8 && anyDeckActiveNow)) && !ownedBases.has(base) && convTargetBonds.size > 0) {
          for (const cb of rec.bonds || []) {
            if (!convTargetBonds.has(cb)) continue;
            const th0 = gd.bond(cb)?.thresholds?.[0] ?? 2;
            const cur = ownedConvByBond.get(cb) || 0;
            if (th0 <= 3 && cur < th0 && cur + 1 >= th0) completesConvBond = true;
            else if (unlockedNow && th0 === 3 && cur >= 1 && cur < th0) advancesConvBond = true;
          }
        }
        let completesBankedBond = false;
        let advancesBankedBond = false;
        if (bankedPlan && bankedPlan.missingTargets.size > 0 && !ownedBases.has(base)) {
          for (const cb of rec.bonds || []) {
            if (!bankedPlan.missingTargets.has(cb)) continue;
            const th0 = gd.bond(cb)?.thresholds?.[0] ?? 2;
            const cur = bankedPlan.ownedByBond.get(cb) || 0;
            if (cur + 1 >= th0) completesBankedBond = true;
            else advancesBankedBond = true;
          }
        }
        const freeHandNow = countFree(ps.hand);
        const hotSpin = invMul >= 3 || visiHot || miraHot;
        if (!merges && !isPrinter && !fillsBridge && !completesConvBond && !advancesConvBond && !completesBankedBond && !advancesBankedBond) return;
        if (hotSpin && !merges && !completesBridge && !wantsConverter && !wantsSaria && !wantsUnitTarget && !completesConvBond && !advancesConvBond && !completesBankedBond && !advancesBankedBond
          && (freeHandNow < 5 || ps.funds - price < reserve + 8)) return;
        const convMinFunds = (wantsConverter && (unlockedNow || isBossRound))
          || wantsSaria || wantsCopyEnd || wantsUnitTarget
          ? (reserve + 1)
          : (reserve + 2);
        if ((wantsConverter || wantsSaria || wantsCopyEnd || wantsUnitTarget || completesConvBond) && !merges && !completesBridge
          && (freeHandNow < 1 || ps.funds - price < convMinFunds)) return;
        if ((completesBankedBond || advancesBankedBond) && !merges && !completesBridge && !wantsConverter && !wantsSaria && !wantsCopyEnd && !wantsUnitTarget && !completesConvBond
          && (freeHandNow < 2 || ps.funds - price < reserve + 2)) return;
        if (advancesConvBond && !merges && !completesBridge && !wantsConverter && !wantsSaria && !wantsCopyEnd && !wantsUnitTarget && !completesConvBond && !completesBankedBond && !advancesBankedBond
          && (freeHandNow < 2 || ps.funds - price < reserve + 2)) return;
        if (!hotSpin && !merges && !completesBridge && !wantsEx501 && !wantsMtn && !wantsConverter && !wantsSaria && !wantsRetrigger && !wantsUnitTarget && !wantsCopyStart && !wantsCopyEnd && !completesConvBond && !advancesConvBond && !completesBankedBond && !advancesBankedBond
          && (freeHandNow < 2 || ps.funds - price < reserve + 2)) return;
        const sc = (merges ? 200 : 0) + (completesBridge ? 170 : 0) + (wantsMtn ? 165 : 0) + (wantsUnitTarget ? 162 : 0) + (wantsEx501 ? 155 : 0)
          + (completesConvBond ? 156 : 0) + (advancesConvBond ? 136 : 0)
          + (completesBankedBond ? 154 : 0) + (advancesBankedBond ? 132 : 0)
          + (wantsRetrigger ? 158 : 0) + (wantsCopyStart ? 148 : 0) + ((wantsCopyEnd || wantsSaria) ? 148 : 0)
          + (wantsSwire ? 145 : 0) + (base === ASTGENNE_BASE && wantAstgenne ? 150 : 0)
          + (base === DUSK_BASE && wantDusk ? 142 : 0)
          + (wantsGenericConv ? 140 : 0)
          + (isPrinter ? 140 : 0) + (fillsBridge ? 110 : 0) - price * 4;
        if (sc > engineScore) {
          engineScore = sc;
          engineIdx = idx;
          engineLockBuy = merges || isPrinter || fillsBridge || completesConvBond || advancesConvBond || completesBankedBond || advancesBankedBond;
        }
      });
      if (engineIdx >= 0) {
        const beforeUids = new Set(ps.allChess().map((q) => q.uid));
        if (tryAction(() => ps.buy(engineIdx))) {
          if (engineLockBuy) {
            for (const q of ps.allChess()) {
              if (!beforeUids.has(q.uid)) keepUids.add(q.uid);
            }
          }
          takeTrackedOffers();
          crackCoinItems(ps);
          acts++;
          dry = 0;
          yield;
          continue;
        }
      }
    }

    // Pass 3: cheap -1g stack fodder after Pass 1 (cash-neutral/profit) and Pass 2 (engine/converter/merge).
    if (!profitOnly) {
      let bestIdx = -1;
      let bestScore = -1;
      ps.shop.slots.forEach((slot, idx) => {
        const sc = scoreCycleShopSlot(m, ps, gd, slot, invMul, reserve, false, floor, false);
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
          sellNaturalCycleLeftovers(m, ps, gd, keepUids, focus, focusCount < focusTop, false);
          crackCoinItems(ps);
          continue;
        }
      }
    }

    const free = ps.shop.freeRefreshes > 0;

    const visiOnlyNoInv = visiL >= 150
      && (ps.layers?.investShip || 0) < 50
      && (!!gd.leftoverKeptBands?.includes(ps.bandId) || m.round >= 12);
    const upPrice = Math.max(0, ps.shop.upgradePrice || 0);
    const midL6Spare = visiOnlyNoInv
      ? (upPrice <= 4 ? 6 : 18)
      : ((m.round <= 11 && investActive && (ps.layers?.investShip || 0) < 100) ? 16 : 6);
    if (!profitOnly && allowLevelUp && ps.shop?.level === 5 && m.round >= 9 && m.round < gd.bossRound
      && (!needInvestFill || m.round >= 12)
      && (visiL >= 150 || invMul >= 3)
      && (!visiOnlyNoInv || upPrice === 0)
      && ps.funds >= upPrice + midL6Spare + reserve
      && ps.funds - upPrice >= floor
      && prtsEffectivePolicy(m, ps).isLevelUpAllowed(m, ps)) {
      if (tryAction(() => ps.levelUp())) {
        acts++;
        yield;
        continue;
      }
    }

    const visiConfirmed = visiHot;
    const refreshCost = gd.refreshPrice;
    const hotReserve = (invMul >= 3 || visiHot || miraHot) ? 0 : reserve;
    const investHotRoll = !profitOnly && (
      (invMul >= 3 && ps.funds >= refreshCost + 1 + hotReserve)
      || (invMul >= 2 && !!ps.bonds?.visiShip?.active && visiL >= 80 && ps.funds >= refreshCost + 3 + reserve)
    );
    const gapInfoRoll = closingUnlockGap(m, ps, gd);
    const hasInvPrinter = investActive
      && (ps.layers?.investShip || 0) < 100
      && hasRoundGainPrinter(gd, ps, 'investShip');
    const effMinLeftFunds = (gapInfoRoll.closing && gapInfoRoll.bondId && hasRoundGainPrinter(gd, ps, gapInfoRoll.bondId))
      ? (reserve + 1)
      : (hasInvPrinter ? (reserve + 3) : (reserve + 5));
    const investRoll = !profitOnly && invMul >= 2
      && (
        (ps.layers?.investShip || 0) >= 80
        || hasInvPrinter
        || ps.funds >= refreshCost + 8 + reserve
      )
      && ps.funds >= refreshCost + 2 + effMinLeftFunds;
    const ownedInvestCount = needInvestFill
      ? new Set(ps.allChess()
        .filter((q) => (gd.chess(q.id)?.bonds || []).includes('investShip'))
        .map((q) => gd.baseIdOf(q.id))).size
      : 0;
    const investPairHuntRoll = !profitOnly && needInvestFill && ownedInvestCount >= 2
      && !!ps.bonds?.visiShip?.active && m.round >= 7 && ps.funds >= refreshCost + 4 + reserve;
    const useRefreshDiscount = prtsDesignatedPolicy(m, ps).usesRefreshDiscountInEngineRoll(m, ps);
    const miraP = useRefreshDiscount ? activeRefreshDiscountProb(gd, ps) : 0;
    const discountRoll = !profitOnly && useRefreshDiscount
      && miraP >= 0.45 - 1e-9
      && ps.funds >= refreshCost + reserve;
    const canPaidRoll = profitOnly
      ? ((miraHot || visiConfirmed) && ps.funds >= refreshCost + reserve)
      : (((miraHot || visiConfirmed) && ps.funds >= refreshCost + hotReserve)
        || investHotRoll || investRoll || investPairHuntRoll || discountRoll);

    if (freeSlot(ps.hand) < 0) {
      crackCoinItems(ps);
      if (freeSlot(ps.hand) < 0 && typeof freeHandRoom === 'function') freeHandRoom();
      if (freeSlot(ps.hand) < 0) {
        // Retry once more after coins/items/eviction so a newly popped item or merge never aborts a live spin.
        crackCoinItems(ps);
        if (freeSlot(ps.hand) < 0 && typeof freeHandRoom === 'function') freeHandRoom();
      }
      if (freeSlot(ps.hand) < 0) break;
    }
    if (!free && !canPaidRoll) break;
    if (!free && ps.funds - refreshCost < floor) break;
    if (!free && canPaidRoll && typeof checkPaidRoll === 'function' && !checkPaidRoll(m, ps)) {
      break;
    }
    if (typeof mayRefresh === 'function' && !mayRefresh()) break;
    if (!tryAction(() => ps.refresh())) break;
    acts++;
    dry++;
    yield;
  }
  crackCoinItems(ps);
}
