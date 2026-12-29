// server/match/botPrtsRoles.js — Explicit PRTS Co-op Role Policies & Separation Helpers:
// keeps anchor (Unite shield + tempo carry), hyper (infinite engine + Executor Alter farmer),
// and support (Touch utility) isolated without cross-role rule interference.
// Pure ESM (browser Worker safe): no imports from other botPrts* modules, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { pieceBonds } from './bondsMeta.js';

/**
 * True when no later round of the match can follow the current round (Hidden Core, or a Final Assault
 * whose match cannot open the Hidden Core). Mirrors `noLaterRound` in botPrtsItems.js with zero circular imports.
 */
export function isLastMatchRound(m, gd) {
  if (!m || !gd) return false;
  if (m.round === gd.hiddenRound && m.round !== gd.bossRound) return true;
  if (m.round !== gd.bossRound) return false;
  const hiddenCanFollow = !!gd.hiddenRound
    && !!m.hiddenBossId
    && !!gd.hiddenCore?.difficulties?.includes(gd.difficulty);
  return !hiddenCanFollow;
}

export const EXECUTOR_ALTER_BASE = 'chess_char_5_01_a';
export const CIVILIGHT_BASE = 'chess_char_4_25_a';
export const SARIA_BASE = 'chess_char_5_11_a';
export const MOUNTAIN_BASE = 'chess_char_5_17_a';
export const INES_BASE = 'chess_char_4_04_a';
export const SANTALLA_BASE = 'chess_char_5_21_a';
export const DUSK_BASE = 'chess_char_5_12_a';
export const ASTGENNE_BASE = 'chess_char_6_16_a';
export const SWIRE_ALTER_BASE = 'chess_char_3_04_a';

export const HYPER_BAND_ORDER = Object.freeze([
  'band_mlyss',
  'band_justin',
  'band_duyaoy',
  'band_jesica',
  'band_sciurus',
  'band_lisa',
  'band_cannot',
  'band_damaztic',
  'band_emperor',
]);

export const HYPER_FARM_ITEM_PREFIXES = Object.freeze([
  'chess_item_4_03_e_', // Finite Accelerator (+1/+2 ASPD per attack, max 60)
  'chess_item_4_08_e_', // Laterano Stripper Clip (reload 40% ammo at 1 bullet left)
  'chess_item_5_02_e_', // Kjerag Eternal Ice (12% Cold on hit to stall waves)
  'chess_item_3_01_e_', // Siracusan Formalwear (+15/+25 ASPD)
  'chess_item_4_06_e_', // Dormant Progeny (2% max HP heal per hit)
]);

export const HYPER_PRINTER_PRIORITY = Object.freeze([
  MOUNTAIN_BASE,
  INES_BASE,
  DUSK_BASE,
  ASTGENNE_BASE,
]);

export const CIVILIGHT_TARGET_PRIORITY = Object.freeze([
  EXECUTOR_ALTER_BASE,
  'chess_char_3_14_a', // Pramanix
  'chess_char_5_02_a', // Titi
  'chess_char_5_15_a', // Thorns Alter
  'chess_char_4_07_a', // Bagpipe
]);

export const INVESTOR_BOND = 'investShip';
export const VISI_BOND = 'visiShip';
export const MIRA_BOND = 'miraShip';

export const PRIMARY_ENGINE_BONDS = Object.freeze([INVESTOR_BOND, VISI_BOND]);

export const ENGINE_BOND_BUFF_KEYS = Object.freeze(new Set([
  'bond_layer_char_garrison_bonus',
  'bond_refresh_shop_next_free',
  'bond_multi_layer_char_goods_price_bond_discount',
]));

export const HYPER_PRINTER_ACTIVE_BONDS = Object.freeze({
  [MOUNTAIN_BASE]: Object.freeze([INVESTOR_BOND]),
  [SANTALLA_BASE]: Object.freeze([VISI_BOND]),
  [INES_BASE]: Object.freeze([VISI_BOND]),
  [DUSK_BASE]: Object.freeze(['yanShip', 'arcaneShip']),
  [ASTGENNE_BASE]: Object.freeze(['arcaneShip', 'skillfulShip']),
});

const PAGER_ITEM_ID = 'chess_item_4_01_e_a';
const DECK_COUNTING_BONDS_CACHE = new WeakMap();
const ENGINE_BOND_IDS_CACHE = new WeakMap();

/**
 * Frozen list of bond IDs whose buffs contain at least one key in `ENGINE_BOND_BUFF_KEYS`
 * (cached per `gd` object). Derived purely from `data/bonds.json`.
 */
export function engineBondIds(gd) {
  if (!gd || typeof gd !== 'object') return Object.freeze([]);
  if (ENGINE_BOND_IDS_CACHE.has(gd)) return ENGINE_BOND_IDS_CACHE.get(gd);
  const out = [];
  const hasEngineBuff = (bondRec) => Array.isArray(bondRec?.buffs)
    && bondRec.buffs.some((b) => ENGINE_BOND_BUFF_KEYS.has(b?.key));
  if (Array.isArray(gd.bondIds) && typeof gd.bond === 'function') {
    for (const id of gd.bondIds) {
      if (hasEngineBuff(gd.bond(id))) out.push(id);
    }
  } else if (gd.bonds && typeof gd.bonds === 'object') {
    for (const id of Object.keys(gd.bonds)) {
      if (hasEngineBuff(gd.bonds[id])) out.push(id);
    }
  }
  const frozen = Object.freeze(out);
  ENGINE_BOND_IDS_CACHE.set(gd, frozen);
  return frozen;
}

/**
 * True when any unblocked active bond on `ps` has a buff key in `ENGINE_BOND_BUFF_KEYS`.
 */
export function hasActiveEngineBond(m, ps, gd = ps?.gd || m?.gd) {
  if (!ps || !gd) return false;
  for (const id of engineBondIds(gd)) {
    if (ps.bonds?.[id]?.active && !isBondBlockedSimple(m, gd, id)) {
      return true;
    }
  }
  return false;
}

/**
 * Combined `bond_refresh_shop_next_free` probability across all active bonds on `ps`,
 * computed as `1 - prod(1 - clamp01(baseprob + prob * max(0, layers)))`.
 */
export function activeRefreshDiscountProb(gd, ps) {
  if (!gd || !ps) return 0;
  let missProb = 1;
  for (const id of engineBondIds(gd)) {
    if (!ps.bonds?.[id]?.active) continue;
    const bondRec = typeof gd.bond === 'function' ? gd.bond(id) : gd.bonds?.[id];
    const buffs = Array.isArray(bondRec?.buffs) ? bondRec.buffs : [];
    const layers = Math.max(0, Number(ps.layers?.[id] ?? ps.bonds?.[id]?.layers ?? 0) || 0);
    for (const buff of buffs) {
      if (buff?.key !== 'bond_refresh_shop_next_free') continue;
      const baseProb = Number(buff.bb?.baseprob ?? 0) || 0;
      const perLayer = Number(buff.bb?.prob ?? 0) || 0;
      const p = Math.max(0, Math.min(1, baseProb + perLayer * layers));
      missProb *= (1 - p);
    }
  }
  return Math.max(0, Math.min(1, 1 - missProb));
}

/**
 * True when `ps` owns a unit whose prep-end garrison adds stacks per operator gained (`round_gain_char`)
 * targeting `bondId`. Pure data-driven query (no hardcoded operator IDs).
 */
export function hasRoundGainPrinter(gd, ps, bondId) {
  if (!gd || !ps || !bondId) return false;
  if (typeof gd.chess !== 'function' || typeof gd.garrison !== 'function') return false;
  const owned = typeof ps.allChess === 'function' ? ps.allChess() : [];
  for (const p of owned) {
    if (!p || p.kind !== 'chess') continue;
    const gids = gd.chess(p.id)?.garrisonIds;
    if (!Array.isArray(gids)) continue;
    for (const gid of gids) {
      const gar = gd.garrison(gid);
      if (
        gar?.eventType === 'SERVER_PREP_FIN'
        && gar?.effectType === 'SERVER_ADD_BOND_METHOD'
        && gar?.bbStr?.add_method === 'round_gain_char'
      ) {
        const targetBonds = String(gar.bbStr.bond ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        if (targetBonds.includes(bondId)) return true;
      }
    }
  }
  return false;
}

/**
 * True when `ps` owns a unit whose garrison re-triggers another operator (`SERVER_TRIGGER_ANOTHER` or `SERVER_TRIGGER_FRONT_COUNT`).
 */
export function hasRetriggerOwned(gd, ps) {
  if (!gd || !ps) return false;
  if (typeof gd.chess !== 'function' || typeof gd.garrison !== 'function') return false;
  const owned = typeof ps.allChess === 'function' ? ps.allChess() : [];
  for (const p of owned) {
    if (!p || p.kind !== 'chess') continue;
    const gids = gd.chess(p.id)?.garrisonIds;
    if (!Array.isArray(gids)) continue;
    for (const gid of gids) {
      const gar = gd.garrison(gid);
      if (gar?.effectKey === 'SERVER_TRIGGER_ANOTHER' || gar?.effectKey === 'SERVER_TRIGGER_FRONT_COUNT') return true;
    }
  }
  return false;
}

/**
 * True when any active deck-counting engine bond on `ps` has reached a warm breakpoint derived from `data/bonds.json`:
 * - obtain-repeat (`bond_layer_char_garrison_bonus`): `layers >= buff.bb.layer` (when `> 0`)
 * - shop discount (`bond_multi_layer_char_goods_price_bond_discount`): `layers >= buff.bb.layer1`
 * - refresh discount (`bond_refresh_shop_next_free`): `baseprob + prob * layers >= 0.33`
 */
export function hasWarmEngineMilestone(gd, ps) {
  if (!gd || !ps) return false;
  for (const id of deckCountingBonds(gd)) {
    if (!ps.bonds?.[id]?.active) continue;
    const bondRec = typeof gd.bond === 'function' ? gd.bond(id) : gd.bonds?.[id];
    const buffs = Array.isArray(bondRec?.buffs) ? bondRec.buffs : [];
    const layers = Math.max(0, Number(ps.layers?.[id] ?? ps.bonds?.[id]?.layers ?? 0) || 0);
    for (const buff of buffs) {
      if (buff?.key === 'bond_layer_char_garrison_bonus') {
        const at = Number(buff.bb?.layer ?? 0) || 0;
        if (at > 0 && layers >= at) return true;
      } else if (buff?.key === 'bond_multi_layer_char_goods_price_bond_discount') {
        const at = Number(buff.bb?.layer1 ?? 0) || 0;
        if (at > 0 && layers >= at) return true;
      } else if (buff?.key === 'bond_refresh_shop_next_free') {
        const baseProb = Number(buff.bb?.baseprob ?? 0) || 0;
        const perLayer = Number(buff.bb?.prob ?? 0) || 0;
        if (baseProb + perLayer * layers >= 0.33 - 1e-9) return true;
      }
    }
  }
  return false;
}

export function hasActiveConverter(gd, ps) {
  if (!gd || !ps || typeof ps.allChess !== 'function' || typeof gd.chess !== 'function') return false;
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess') continue;
    const gids = gd.chess(p.id)?.garrisonIds;
    if (!Array.isArray(gids)) continue;
    for (const gid of gids) {
      const g = gd.garrison?.(gid);
      if (!g || g.eventType !== 'SERVER_PREP_FIN') continue;
      const isRoundGain = g.effectKey === 'SERVER_ADD_BOND_METHOD' && g.bbStr?.add_method === 'round_gain_char';
      const isCoinCost = g.effectKey === 'SERVER_ADD_BOND_ROUND_COIN_COST';
      if (!isRoundGain && !isCoinCost) continue;
      const targets = String(g.bbStr?.bond ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const b of targets) {
        if (gd.bond?.(b)?.countMode !== 'BOARD_AND_DECK'
          && !!ps.bonds?.[b]?.active
          && (ps?.layers?.[b] ?? ps?.bonds?.[b]?.layers ?? 0) < BOND_LAYER_CAP) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * True when an owned converter is already active OR can be activated by fielding owned board+hand
 * units (solves the mid-prep BOARD-mode blind spot while a converter/activator sits in hand).
 */
export function canFieldActiveConverter(gd, ps) {
  if (hasActiveConverter(gd, ps)) return true;
  if (!gd || !ps || typeof ps.allChess !== 'function' || typeof gd.chess !== 'function') return false;
  const owned = ps.allChess().filter((p) => p && p.kind === 'chess');
  const ownedByBond = new Map();
  const seenBases = new Set();
  for (const p of owned) {
    const base = typeof gd.baseIdOf === 'function' ? gd.baseIdOf(p.id) : p.id;
    if (seenBases.has(base)) continue;
    seenBases.add(base);
    const bonds = gd.chess(p.id)?.bonds || [];
    for (const b of bonds) ownedByBond.set(b, (ownedByBond.get(b) || 0) + 1);
  }
  for (const p of owned) {
    const gids = gd.chess(p.id)?.garrisonIds;
    if (!Array.isArray(gids)) continue;
    for (const gid of gids) {
      const g = gd.garrison?.(gid);
      if (!g || g.eventType !== 'SERVER_PREP_FIN') continue;
      const isRoundGain = g.effectKey === 'SERVER_ADD_BOND_METHOD' && g.bbStr?.add_method === 'round_gain_char';
      const isCoinCost = g.effectKey === 'SERVER_ADD_BOND_ROUND_COIN_COST';
      if (!isRoundGain && !isCoinCost) continue;
      const targets = String(g.bbStr?.bond ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const b of targets) {
        const bRec = gd.bond?.(b);
        if (!bRec || bRec.countMode === 'BOARD_AND_DECK') continue;
        if ((ps?.layers?.[b] ?? ps?.bonds?.[b]?.layers ?? 0) >= BOND_LAYER_CAP) continue;
        const th0 = bRec.thresholds?.[0] ?? 99;
        if ((ownedByBond.get(b) || 0) >= th0) return true;
      }
    }
  }
  return false;
}

/**
 * Pure data-driven check for whether a pre-unlock Hyper seat is within closing distance of its
 * first deck-counting engine unlock milestone (derived from `data/bonds.json` buff keys).
 * @returns {{ closing: boolean, bondId: string|null, gap: number }}
 */
export function closingUnlockGap(m, ps, gd = ps?.gd || m?.gd) {
  const none = { closing: false, bondId: null, gap: Infinity };
  if (!gd || !ps || hasUnlockedEngine(m, ps, gd)) return none;
  let best = none;
  for (const id of deckCountingBonds(gd)) {
    if (!ps?.bonds?.[id]?.active || isBondBlockedSimple(m, gd, id)) continue;
    const bondRec = typeof gd.bond === 'function' ? gd.bond(id) : gd.bonds?.[id];
    const buffs = Array.isArray(bondRec?.buffs) ? bondRec.buffs : [];
    const curLayers = Math.max(0, Number(ps?.layers?.[id] ?? ps?.bonds?.[id]?.layers ?? 0) || 0);
    const hasPrinter = hasRoundGainPrinter(gd, ps, id);
    const maxGap = hasPrinter ? 35 : 20;
    for (const bf of buffs) {
      let target = 0;
      if (bf?.key === 'bond_layer_char_garrison_bonus') {
        target = Number(bf.bb?.layer ?? 0) || 0;
      } else if (bf?.key === 'bond_multi_layer_char_goods_price_bond_discount') {
        target = Number(bf.bb?.layer2 ?? 0) || 0;
      } else if (bf?.key === 'bond_refresh_shop_next_free') {
        const baseProb = Number(bf.bb?.baseprob ?? 0) || 0;
        const perLayer = Number(bf.bb?.prob ?? 0) || 0;
        if (perLayer > 0 && baseProb < 0.33) {
          target = Math.ceil((0.33 - baseProb) / perLayer);
        }
      }
      if (target <= 0 || curLayers >= target) continue;
      const gap = target - curLayers;
      if (gap <= maxGap && gap < best.gap) {
        best = { closing: true, bondId: id, gap };
      }
    }
  }
  return best;
}

/**
 * True when any active unblocked deck-counting engine bond on `ps` has crossed its
 * infinite-unlock threshold (derived strictly from `data/bonds.json` buff keys):
 * - obtain-repeat (`bond_layer_char_garrison_bonus`): `layers >= buff.bb.layer` (when `> 0`)
 * - shop discount (`bond_multi_layer_char_goods_price_bond_discount`): `layers >= buff.bb.layer2`
 * - refresh discount (`bond_refresh_shop_next_free`): `baseprob + prob * layers >= 0.33`
 */
export function hasUnlockedEngine(m, ps, gd = ps?.gd || m?.gd) {
  if (!gd || !ps) return false;
  for (const id of deckCountingBonds(gd)) {
    if (!ps?.bonds?.[id]?.active || isBondBlockedSimple(m, gd, id)) continue;
    const bondRec = typeof gd.bond === 'function' ? gd.bond(id) : gd.bonds?.[id];
    const buffs = Array.isArray(bondRec?.buffs) ? bondRec.buffs : [];
    const curLayers = ps?.layers?.[id] ?? ps?.bonds?.[id]?.layers ?? 0;
    for (const bf of buffs) {
      if (bf?.key === 'bond_layer_char_garrison_bonus') {
        const at = Number(bf.bb?.layer ?? 0) || 0;
        if (at > 0 && curLayers >= at) return true;
      } else if (bf?.key === 'bond_multi_layer_char_goods_price_bond_discount') {
        const layer2 = Number(bf.bb?.layer2 ?? 0) || 0;
        if (layer2 > 0 && curLayers >= layer2) return true;
      } else if (bf?.key === 'bond_refresh_shop_next_free') {
        const baseProb = Number(bf.bb?.baseprob ?? 0) || 0;
        const perLayer = Number(bf.bb?.prob ?? 0) || 0;
        if (baseProb + perLayer * curLayers >= 0.33 - 1e-9) return true;
      }
    }
  }
  return false;
}

/**
 * Frozen list of bond IDs whose `countMode` is `'BOARD_AND_DECK'` (cached per `gd` object).
 * Reads `gd.bondIds` + `gd.bond(id)` on real `GameData`, falling back to plain `gd.bonds` objects.
 */
export function deckCountingBonds(gd) {
  if (!gd || typeof gd !== 'object') return Object.freeze([]);
  if (DECK_COUNTING_BONDS_CACHE.has(gd)) return DECK_COUNTING_BONDS_CACHE.get(gd);
  const out = [];
  if (Array.isArray(gd.bondIds) && typeof gd.bond === 'function') {
    for (const id of gd.bondIds) {
      if (gd.bond(id)?.countMode === 'BOARD_AND_DECK') out.push(id);
    }
  } else if (gd.bonds && typeof gd.bonds === 'object') {
    for (const id of Object.keys(gd.bonds)) {
      if (gd.bonds[id]?.countMode === 'BOARD_AND_DECK') out.push(id);
    }
  }
  const frozen = Object.freeze(out);
  DECK_COUNTING_BONDS_CACHE.set(gd, frozen);
  return frozen;
}

function bandBuffsOf(gd, bandId) {
  if (!bandId || typeof gd?.band !== 'function') return [];
  const band = gd.band(bandId);
  const effId = band?.effectRef ?? bandId;
  const eff = effId !== bandId ? gd.band(effId) : band;
  const own = Array.isArray(band?.buffs) ? band.buffs : [];
  const ref = eff && eff !== band && Array.isArray(eff.buffs) ? eff.buffs : [];
  return ref.length ? [...own, ...ref] : own;
}

/** True when a strategy upgrades/supplies a team healer via `auto_chess_change_map`. */
export function isTeamMedicBand(gd, bandId) {
  return bandBuffsOf(gd, bandId).some((b) => b?.key === 'auto_chess_change_map');
}

/** True when a strategy carries leftover coins between preps via `coin_carry_over`. */
export function isCoinCarryOverBand(gd, bandId) {
  return bandBuffsOf(gd, bandId).some((b) => b?.key === 'coin_carry_over');
}

/** True when a strategy injects Duck Lord wave swaps via `round_start_all_player_change_enemy_2`. */
export function isDuckLordBand(gd, bandId) {
  return bandBuffsOf(gd, bandId).some((b) => b?.key === 'round_start_all_player_change_enemy_2');
}

/**
 * True for a multi-round Paging Module strategy (Jessica: rounds 4, 7, 10, 13).
 * Requiring at least 2 grants distinguishes Jessica from Orchid, whose headhunter
 * refresh strategy also grants a single bonus Paging Module at round 10.
 */
export function isPagerBand(gd, bandId) {
  const grants = bandBuffsOf(gd, bandId).filter(
    (b) => b?.key === 'preparation_start_gain_chess_from_round' && b?.bbStr?.chess === PAGER_ITEM_ID,
  );
  return grants.length >= 2;
}

const STANDARD_LEVEL_TARGETS = Object.freeze([1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6]);

// Hyper seat shop level by round (index = round): the median shop level of the 20 best human hyper seats in the
// Season 2 Part 2 match records. Level 4 is held through round 9 because a merge reward there offers operators of
// tier shop level + 1 = 5 (server/match/player/acquire.js pushRewardOffer). While Investor can be built this curve
// is the hyper seat's level cap as well (hyperLevelCapOf).
const HYPER_LEVEL_CURVE = Object.freeze([1, 1, 1, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6, 6, 6]);

export const ROLE_POLICY = Object.freeze({
  anchor: Object.freeze({
    id: 'anchor',
    levelTargets: STANDARD_LEVEL_TARGETS,
    allowFastL6: false,
    allowEngineBridges: false,
    minBridgeRound: 99,
    minBridgeLevel: 99,
    earlyProtectEngineMax: 0,
    protectEngineMax: 0,
    maxFarmingLeaks: 0,
    farmExecutorAlter: false,
    deployMultiplierRig: false,
    routeExecutorItems: false,
  }),
  hyper: Object.freeze({
    id: 'hyper',
    levelTargets: HYPER_LEVEL_CURVE,
    // the hyper seat's targets when Investor is banned in the match (the pre-curve behaviour)
    investBlockedLevelTargets: STANDARD_LEVEL_TARGETS,
    allowFastL6: true,
    allowEngineBridges: true,
    minBridgeRound: 7,
    minBridgeLevel: 4,
    earlyProtectEngineMax: 2,
    protectEngineMax: 4,
    maxFarmingLeaks: 1,
    farmExecutorAlter: true,
    deployMultiplierRig: true,
    routeExecutorItems: true,
  }),
  support: Object.freeze({
    id: 'support',
    levelTargets: Object.freeze([1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 5, 5, 5, 5]),
    allowFastL6: false,
    allowEngineBridges: false,
    minBridgeRound: 99,
    minBridgeLevel: 99,
    earlyProtectEngineMax: 0,
    protectEngineMax: 0,
    maxFarmingLeaks: 0,
    farmExecutorAlter: false,
    deployMultiplierRig: false,
    routeExecutorItems: false,
  }),
});

/**
 * Pure leaf check for whether a bond is disabled in the current match/mode.
 */
export function isBondBlockedSimple(m, gd, bondId) {
  if (!bondId || gd?.modeInactiveBonds?.has(bondId)) return true;
  const drawn = m?.disabledBonds;
  if (!drawn) return false;
  if (drawn instanceof Set) return drawn.has(bondId);
  return Array.isArray(drawn) && drawn.includes(bondId);
}

/**
 * True when `bondId` can actually be activated in this match.
 * Unlike `isBondBlockedSimple`, this does NOT dismiss `m.disabledBonds` blindly:
 * pool.js only bans chess whose every bond is disabled, while bondsMeta.js only skips `gd.modeInactiveBonds`.
 */
export function isBondActivatable(m, gd, ps, bondId) {
  if (!bondId || !gd || gd.modeInactiveBonds?.has(bondId)) return false;
  if (ps?.bonds?.[bondId]?.active) return true;
  if (!isBondBlockedSimple(m, gd, bondId)) return true;

  const th0 = gd.bond(bondId)?.thresholds?.[0] ?? 99;
  const reachableBases = new Set();
  for (const p of ps?.allChess?.() || []) {
    if (!p || p.kind !== 'chess') continue;
    if (pieceBonds(gd, p, m?.rules).includes(bondId)) {
      reachableBases.add(gd.baseIdOf(p.id));
    }
  }
  if (reachableBases.size >= th0) return true;

  const entries = m?.pool?.entries;
  if (entries instanceof Map) {
    for (const [id, entry] of entries.entries()) {
      const left = typeof entry === 'number' ? entry : (entry?.left ?? 0);
      if (left <= 0) continue;
      if ((gd.chess(id)?.bonds || []).includes(bondId)) {
        reachableBases.add(gd.baseIdOf(id));
      }
    }
    return reachableBases.size >= th0;
  }
  if (entries && typeof entries === 'object') {
    for (const [id, entry] of Object.entries(entries)) {
      const left = typeof entry === 'number' ? entry : (entry?.left ?? 0);
      if (left <= 0) continue;
      if ((gd.chess(id)?.bonds || []).includes(bondId)) {
        reachableBases.add(gd.baseIdOf(id));
      }
    }
    return reachableBases.size >= th0;
  }
  return false;
}

/**
 * True when at least one primary infinite fuel bond (investShip or visiShip) is unbanned.
 */
export function isInfiniteViableSeed(m, ps) {
  const gd = ps?.gd || m?.gd;
  if (!gd) return false;
  return PRIMARY_ENGINE_BONDS.some((b) => !isBondBlockedSimple(m, gd, b));
}

// Bot tuning (playbook rows 7b-7d): hyper affinity of a strategy (band effect id) = the percent of the top 10% human
// teams' seats holding it that played hyper (peak alliance stack total >= 1000) [src:
// I:/ClaudeCrew/work/lead-prts/roles/roles-out.md §1, 43 teams / 172 seats, 2026-12-19]. Listed: the strategies the
// owner's brief names, plus Fang (4 seats). Touch (band_amedic) is a support strategy: 0, the owner's call (the sample
// had 3 Touch seats). A strategy not listed, Catherine (3 seats) and the other small samples included, takes
// DEFAULT_HYPER_AFFINITY: anchor-leaning.
export const HYPER_AFFINITY = Object.freeze({
  band_jesica: 84,
  band_mlyss: 77,
  band_lisa: 73,
  band_duyaoy: 73,
  band_cannot: 67,
  band_justin: 50,
  band_paganini: 40,
  band_emperor: 40,
  band_fang: 25,
  band_damaztic: 0,
  band_chiave: 0,
  band_pepe: 0,
  band_sciurus: 0,
  band_narant: 0,
  band_ducklord: 0,
  band_quintus: 0,
  band_orchid: 0,
  band_amedic: 0,
});

export const DEFAULT_HYPER_AFFINITY = 10;

// A strategy at or above this affinity is hyper-leaning (Jessica, Muelsyse, Suzuran, Du Yaoye, Cannot); Justin Jr.,
// Paganini and Emperor (40-50 %) are flex and rank by affinity like the rest.
export const HYPER_LEANING_AFFINITY = 60;

// Hyper seats per team at most: the forced `prtsHypers: 2` target and the cap of the auto mode (top teams: mean 1.9
// hyper seats per team [src: I:/ClaudeCrew/work/lead-prts/roles/roles-out.md §0, H1000 row]).
export const TEAM_HYPER_TARGET = 2;

// Bot tuning (the owner's call, 2026-12-19: the hyper count follows the carry strategies the team holds): a seat is
// carry-suited when its strategy's hyper affinity × its worth under the match's bans reaches this line, the two-thirds
// majority: at least two in three top 10% human seats holding the strategy played hyper [src:
// I:/ClaudeCrew/work/lead-prts/roles/roles-out.md §1, 43 teams / 172 seats]. In that table no strategy with 4 seats or
// more lies between Justin Jr. (6 of 12, a coin flip) and Cannot (8 of 12 = 66.7 %), so unbanned the line keeps the
// five hyper-leaning strategies (Jessica, Muelsyse, Suzuran, Du Yaoye, Cannot) and nothing else; a ban that dents a
// strategy's worth (botPrtsDraft.js prtsBandWorth) can take it below.
export const CARRY_SUITED_AFFINITY = 200 / 3;

/**
 * The team's hyper mode in this match: the tuning switch `m.prtsHypers` (Match option `prtsHypers`, set by sweeps:
 * tools/botbench.mjs --prts-hypers) forces 1 or 2; anything else, absent included (live rooms, the host-browser copy,
 * the theater), is 'auto': the count follows the carry-suited strategies the team holds (prtsAutoHyperSlots).
 */
export function prtsHyperMode(m) {
  const n = m?.prtsHypers;
  return n === 1 || n === 2 ? n : 'auto';
}

/** True when a strategy's hyper affinity scaled by `factor` (its ban worth, 1 when none) is carry-suited. */
export function isCarrySuited(gd, bandId, factor = 1) {
  return !!bandId && bandHyperAffinity(gd, bandId) * factor >= CARRY_SUITED_AFFINITY;
}

// The focus alliances of top-team hyper seats (Yan, Kjerag, Arcane most) and anchor seats (Sargon, Laterano, Siracusa)
// [src: I:/ClaudeCrew/work/lead-prts/roles/roles-out.md §2]: a strategy whose own alliances are among them breaks an
// affinity tie.
const HYPER_FOCUS_BONDS = Object.freeze(['yanShip', 'kjeragShip', 'arcaneShip']);
const ANCHOR_FOCUS_BONDS = Object.freeze(['sargonShip', 'lateranoShip', 'siracusaShip']);

function bandEffectOf(gd, bandId) {
  return gd?.band?.(bandId)?.effectRef ?? bandId;
}

/** The hyper affinity (0-100) of a strategy, by its effect id; DEFAULT_HYPER_AFFINITY when unknown or none. */
export function bandHyperAffinity(gd, bandId) {
  if (!bandId) return DEFAULT_HYPER_AFFINITY;
  return HYPER_AFFINITY[bandEffectOf(gd, bandId)] ?? HYPER_AFFINITY[bandId] ?? DEFAULT_HYPER_AFFINITY;
}

/** True for a hyper-leaning strategy (affinity >= HYPER_LEANING_AFFINITY). */
export function isHyperLeaningBand(gd, bandId) {
  return !!bandId && bandHyperAffinity(gd, bandId) >= HYPER_LEANING_AFFINITY;
}

/** +1 per alliance of the strategy that is a hyper focus, -1 per anchor focus one (gd.bandBondIds). */
function bandFocusFit(gd, bandId) {
  if (!bandId || typeof gd?.bandBondIds !== 'function') return 0;
  let fit = 0;
  for (const b of gd.bandBondIds(bandId)) {
    if (HYPER_FOCUS_BONDS.includes(b)) fit++;
    if (ANCHOR_FOCUS_BONDS.includes(b)) fit--;
  }
  return fit;
}

/** True for a seat the AI plays (bot, AI 托管, a human who left); the same rule as botPrtsMacro.js isAiSeat. */
function aiPlayed(p) {
  return !!p && !!(p.isBot || p.autoplay || p.left);
}

/**
 * How many PRTS seats of a team play hyper with a forced target (`prtsHypers` 1 or 2; the auto mode uses
 * prtsAutoHyperSlots), from the team's make-up:
 * - one human or none: the target (`target`, TEAM_HYPER_TARGET by default: the earlier mix: 4 PRTS = 2 hypers + 1
 *   anchor + 1 Touch support; 3 PRTS + 1 human = 2 hypers + 1 anchor or Touch, whatever the human plays);
 * - two humans or more: the target less the humans holding a hyper-leaning strategy (each assumed to play hyper);
 * - a lone PRTS seat beside humans: hyper only when no human holds a hyper-leaning strategy;
 * - two PRTS seats or more always keep one anchor (a Touch seat counts as it).
 * The compositions other than the owner's two are the lead's reading of the same idea (2026-12-19).
 */
export function prtsHyperSlots({ prts = 0, humans = 0, hyperHumans = 0, target = TEAM_HYPER_TARGET } = {}) {
  if (prts <= 0) return 0;
  if (prts === 1 && humans > 0) return hyperHumans === 0 ? 1 : 0;
  let slots = humans <= 1 ? target : Math.max(0, target - hyperHumans);
  if (prts >= 2) slots = Math.min(slots, prts - 1);
  return slots;
}

/**
 * The PRTS hyper slots in the auto mode: the carry-suited PRTS seats (`carry`), at most TEAM_HYPER_TARGET in all with
 * the humans holding a hyper-leaning strategy (each assumed to play hyper, with one human too); with no such human at
 * least one PRTS hyper (the best-ranked seat, below the line too: a team needs a carry). A lone PRTS seat beside humans
 * and the one anchor of two PRTS seats or more follow prtsHyperSlots.
 */
export function prtsAutoHyperSlots({ prts = 0, humans = 0, hyperHumans = 0, carry = 0 } = {}) {
  if (prts <= 0) return 0;
  if (prts === 1 && humans > 0) return hyperHumans === 0 ? 1 : 0;
  let slots = Math.min(carry, Math.max(0, TEAM_HYPER_TARGET - hyperHumans));
  if (hyperHumans === 0) slots = Math.max(1, slots);
  if (prts >= 2) slots = Math.min(slots, prts - 1);
  return slots;
}

/**
 * Public-state engine tier of a seat for team role ranking: 2 unlocked, 1 warm milestone, 0 otherwise.
 * Reads only alive status, active bonds, layers, and match bans so every seat's Worker agrees.
 */
function seatEngineTier(m, p, gd) {
  if (!p || p.alive === false || !gd) return 0;
  if (hasUnlockedEngine(m, p, gd)) return 2;
  if (hasWarmEngineMilestone(gd, p)) return 1;
  return 0;
}

/**
 * Sum of active, unblocked deck-counting engine layers on an alive seat (tie-breaker for team role ranking).
 */
function seatEngineLayers(m, p, gd) {
  if (!p || p.alive === false || !gd) return 0;
  let sum = 0;
  for (const b of deckCountingBonds(gd)) {
    if (!p.bonds?.[b]?.active || isBondBlockedSimple(m, gd, b)) continue;
    sum += Number(p.layers?.[b] ?? p.bonds?.[b]?.layers ?? 0) || 0;
  }
  return sum;
}

/**
 * The team role of every alive seat the AI plays: Map(seat -> 'hyper' | 'anchor' | 'support'). Touch seats are
 * 'support'; the other PRTS seats are ranked by the hyper affinity of the strategy they hold, then by how well its own
 * alliances fit a hyper focus, then by the lower seat, and the first N of them play hyper: in the auto mode (the
 * default, prtsHyperMode) N = prtsAutoHyperSlots from the seats whose scaled affinity reaches CARRY_SUITED_AFFINITY,
 * with `prtsHypers` 1 or 2 N = prtsHyperSlots with that target. Read only from
 * public state (strategies held, who plays each seat, alive, the match's bans), so every seat's view (each host-browser
 * Worker plays one seat) computes the same map; it follows the strategy, never the seat number or the pick order. A
 * seat handed to the AI or left by its human changes the team make-up and so the map. With both infinite engines
 * (Investor, Visionary) banned every non-Touch seat is an anchor. `bandFactor` (optional, (bandId) => number) scales
 * each strategy's affinity by its worth under the match's bans (botPrtsDraft.js prtsBandFactor), so a strategy the bans
 * cripple does not take a hyper slot ahead of a healthy one; absent, the affinity is used as it is.
 */
export function prtsTeamRoles(m, gd = m?.gd, { bandFactor = null } = {}) {
  const roles = new Map();
  const order = m?.order || [];
  const alive = (typeof m?.alivePlayers === 'function' ? m.alivePlayers() : order).filter((p) => p && p.alive !== false);
  const keepDeadSlots = (m?.round ?? 0) >= 8;
  const aliveSet = new Set(alive);
  const roster = keepDeadSlots ? order.filter(Boolean) : alive;
  const ai = roster.filter(aiPlayed);
  const humans = roster.filter((p) => !aiPlayed(p));
  const seatOf = (p) => p.seat ?? order.indexOf(p);
  const candidates = [];
  for (const p of ai) {
    if (isTeamMedicBand(gd, p.bandId)) {
      if (aliveSet.has(p)) roles.set(p, 'support');
    } else {
      if (aliveSet.has(p)) roles.set(p, 'anchor');
      candidates.push(p);
    }
  }
  const viable = !!gd
    && PRIMARY_ENGINE_BONDS.some((b) => !isBondBlockedSimple(m, gd, b));
  if (!viable) return roles;
  const hyperHumans = humans.filter((p) => seatEngineTier(m, p, gd) > 0 || isHyperLeaningBand(gd, p.bandId)).length;
  const ranked = candidates
    .map((p) => ({
      p,
      engTier: aliveSet.has(p) ? seatEngineTier(m, p, gd) : 0,
      engLayers: aliveSet.has(p) ? seatEngineLayers(m, p, gd) : 0,
      affinity: bandHyperAffinity(gd, p.bandId) * (bandFactor && p.bandId ? bandFactor(p.bandId) : 1),
      fit: bandFocusFit(gd, p.bandId),
      seat: seatOf(p),
    }))
    .sort((a, b) => (b.engTier - a.engTier)
      || (b.engLayers - a.engLayers)
      || (b.affinity - a.affinity)
      || (b.fit - a.fit)
      || (a.seat - b.seat));
  const mode = prtsHyperMode(m);
  const team = { prts: ai.length, humans: humans.length, hyperHumans };
  const wanted = mode === 'auto'
    ? prtsAutoHyperSlots({
      ...team,
      carry: ranked.filter((x) => x.engTier > 0 || (x.p.bandId && x.affinity >= CARRY_SUITED_AFFINITY)).length,
    })
    : prtsHyperSlots({ ...team, target: mode });
  const slots = Math.min(candidates.length, wanted);
  for (let i = 0; i < slots; i++) {
    if (aliveSet.has(ranked[i].p)) {
      roles.set(ranked[i].p, 'hyper');
    }
  }
  for (const x of ranked) {
    if (aliveSet.has(x.p) && x.engTier > 0) {
      roles.set(x.p, 'hyper');
    }
  }
  return roles;
}

/**
 * Resolves the effective PRTS role for a seat, falling back cleanly from hyper -> anchor when
 * infinite fuel bonds are banned or LP is too fragile to farm safely.
 */
export function effectivePrtsRole(m, ps, { stance = 'auto', rawRole = null } = {}) {
  const baseRole = (stance === 'anchor' || stance === 'hyper' || stance === 'support')
    ? stance
    : (rawRole || ps?.botStrategyState?.prts?.role || 'anchor');

  if (baseRole === 'support') return 'support';
  if (baseRole !== 'hyper') return 'anchor';
  if (stance === 'hyper') return 'hyper';
  if (!ps || !m) return 'anchor';
  if (!isInfiniteViableSeed(m, ps)) return 'anchor';

  const gd = ps.gd || m.gd;
  const lp = ps.lp ?? 0;
  const unlocked = lp >= HYPER_UNLOCKED_MIN_LP && hasUnlockedEngine(m, ps, gd);
  const warm = lp >= HYPER_WARM_MIN_LP && hasWarmEngineMilestone(gd, ps);
  if (!m.isSolo && !unlocked && !warm && prtsLpDanger(m, ps)) return 'anchor';
  return 'hyper';
}

// Bot tuning: the LP below which a co-op hyper seat plays anchor (the seat's own LP, the team's average LP).
export const HYPER_MIN_LP = 14;
export const HYPER_WARM_MIN_LP = 10;
export const HYPER_UNLOCKED_MIN_LP = 1;
export const HYPER_TEAM_MIN_AVG_LP = 16;

/**
 * True when the seat's LP is in danger: its own LP below HYPER_MIN_LP, or in co-op the alive seats' average below
 * HYPER_TEAM_MIN_AVG_LP (the hyper demotion of effectivePrtsRole; the re-trigger engine drops its layout rule then).
 */
export function prtsLpDanger(m, ps) {
  if (!ps) return false;
  if ((ps.lp ?? 0) < HYPER_MIN_LP) return true;
  if (m?.isSolo) return false;
  const alive = (m?.order || []).filter((mate) => mate && mate.alive !== false);
  if (!alive.length) return false;
  const avgLp = alive.reduce((sum, mate) => sum + (mate.lp ?? 0), 0) / alive.length;
  return avgLp < HYPER_TEAM_MIN_AVG_LP;
}

/**
 * The seat's designated PRTS role: the role prtsRoleOf gave the live seat at its last sync (syncPrtsState records it
 * as `designatedRole`), before effectivePrtsRole's LP demotion. Investor assembly (offer picks, shop buys and the
 * keep protection) follows this role, so a hyper seat demoted to anchor play keeps assembling Investor. Falls back to
 * the synced `role`, then 'anchor' for a seat never synced.
 */
export function designatedPrtsRole(_m, ps) {
  const st = ps?.botStrategyState?.prts;
  return st?.designatedRole || st?.role || 'anchor';
}

/**
 * True while a hyper seat is in the R4-R13 pre-boss infinite assembly & Executor Alter farming window.
 */
export function isHyperFarmingActive(m, ps, role) {
  if (role !== 'hyper' || !ps || !m) return false;
  const gd = ps.gd || m.gd;
  const round = m.round ?? 0;
  const bossRound = gd?.bossRound ?? 14;
  const unlocked = hasUnlockedEngine(m, ps, gd);
  const warm = !unlocked && hasWarmEngineMilestone(gd, ps);
  const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : (warm ? HYPER_WARM_MIN_LP : HYPER_MIN_LP);
  return round >= 4 && round < bossRound && (ps.lp ?? 0) >= minLp && isInfiniteViableSeed(m, ps);
}

/**
 * Returns the static immutable policy table entry for a resolved PRTS role.
 */
export function rolePolicyOf(_m, _ps, role) {
  return ROLE_POLICY[role] || ROLE_POLICY.anchor;
}

/**
 * True when an item ID belongs to the Executor Alter ASPD / ammo / stall farming package.
 */
export function isHyperFarmItemId(id) {
  const str = String(id || '');
  return HYPER_FARM_ITEM_PREFIXES.some((prefix) => str.startsWith(prefix));
}

function gdFor(m, ps) {
  return ps?.gd || m?.gd || null;
}

/**
 * True when the seat plays the hyper role in a match where Investor can be built: the human level curve then
 * caps its shop level and it assembles Investor first.
 */
export function isInvestorHyperSeat(m, ps, role) {
  if (role !== 'hyper' || !ps || !m) return false;
  const gd = gdFor(m, ps);
  return !!gd && !isBondBlockedSimple(m, gd, INVESTOR_BOND);
}

/**
 * The shop level targets (index = round) of a role: the hyper seat follows the human curve unless Investor is banned.
 */
export function levelTargetsOf(m, ps, role) {
  const policy = ROLE_POLICY[role] || ROLE_POLICY.anchor;
  if (role === 'hyper' && !isInvestorHyperSeat(m, ps, role)) {
    return policy.investBlockedLevelTargets || policy.levelTargets;
  }
  return policy.levelTargets;
}

/**
 * Highest shop level the seat may reach this round: the human curve on an Investor hyper seat, no cap otherwise.
 */
export function hyperLevelCapOf(m, ps, role) {
  if (!isInvestorHyperSeat(m, ps, role)) return Infinity;
  const round = Math.max(0, m.round ?? 0);
  return HYPER_LEVEL_CURVE[Math.min(HYPER_LEVEL_CURVE.length - 1, round)];
}

/**
 * Whether one shop level-up stays within the seat's cap. A free level-up (price 0) is always allowed.
 */
export function prtsLevelUpAllowed(m, ps, role) {
  if (!ps?.shop) return false;
  if (Math.max(0, ps.shop.upgradePrice ?? 0) === 0) return true;
  return (ps.shop.level ?? 1) + 1 <= hyperLevelCapOf(m, ps, role);
}

/** True when chess `id` is a member of Investor (from the game data's bond list). */
export function isInvestorMemberId(gd, id) {
  return (gd?.chess(id)?.bonds || []).includes(INVESTOR_BOND);
}

/** Base ids of the Investor members the seat owns (board, hand and temp). */
export function ownedInvestorBases(gd, ps) {
  const bases = new Set();
  for (const p of ps.allChess()) {
    if (p?.kind === 'chess' && isInvestorMemberId(gd, p.id)) bases.add(gd.baseIdOf(p.id));
  }
  return bases;
}

/** True before the boss round, while Investor can still pay for itself (its gains come in later preps). */
function beforeBossRound(m, gd) {
  return (m.round ?? 0) < (gd.bossRound ?? 14);
}

/** True while an Investor hyper seat has not activated Investor yet (before the boss round). */
export function isAssemblingInvestor(m, ps, role) {
  return isInvestorHyperSeat(m, ps, role)
    && beforeBossRound(m, gdFor(m, ps))
    && !ps.bonds?.[INVESTOR_BOND]?.active;
}

/**
 * Of `slots` (an offer's or the shop's), the index of an Investor member whose base the seat does not own yet, the
 * higher tier first; -1 when none. `maxPrice` limits shop slots (offer options are free).
 */
function missingInvestorSlot(gd, ps, slots, maxPrice = Infinity) {
  const owned = ownedInvestorBases(gd, ps);
  let best = -1;
  let bestTier = -1;
  (slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess' || !isInvestorMemberId(gd, slot.id)) return;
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
 * The option of a merge reward / special offer an assembling Investor hyper seat takes: a member it does not own
 * yet (the higher tier when two qualify); -1 when none or Investor is active, banned or the seat is not hyper.
 * `role` defaults to the seat's designated role (designatedPrtsRole), never the LP-demoted effective one.
 */
export function investorOfferPick(m, ps, offer, role = designatedPrtsRole(m, ps)) {
  if (!offer || !isAssemblingInvestor(m, ps, role)) return -1;
  return missingInvestorSlot(gdFor(m, ps), ps, offer.slots);
}

/**
 * The shop slot an assembling Investor hyper seat buys from round 4 on: an affordable member (price within funds
 * minus `reserve`) it does not own yet; -1 otherwise. Never a second copy of an owned member. `role` defaults to the
 * seat's designated role (designatedPrtsRole).
 */
export function investorShopPick(m, ps, { reserve = 0, role = designatedPrtsRole(m, ps) } = {}) {
  if ((m?.round ?? 0) < 4 || !isAssemblingInvestor(m, ps, role)) return -1;
  return missingInvestorSlot(gdFor(m, ps), ps, ps.shop?.slots, ps.funds - reserve);
}

/**
 * Uids of the Investor members an Investor hyper seat keeps: one piece per distinct member base, at most the
 * bond's threshold of them (the ones that make or will make the bond active; an elite first, then the higher tier).
 * Empty for every other seat and from the boss round on. `role` defaults to the seat's designated role
 * (designatedPrtsRole), so a hyper seat demoted by low LP still keeps its members.
 */
export function investorKeepUids(m, ps, role = designatedPrtsRole(m, ps)) {
  const keep = new Set();
  if (!isInvestorHyperSeat(m, ps, role)) return keep;
  const gd = gdFor(m, ps);
  const lastRound = gd.hiddenRound ?? gd.bossRound ?? 15;
  const activeBossKeep = !beforeBossRound(m, gd)
    && (m.round ?? 0) <= lastRound
    && !!ps.bonds?.[INVESTOR_BOND]?.active;
  if (!beforeBossRound(m, gd) && !activeBossKeep) return keep;
  const need = gd.bond(INVESTOR_BOND)?.thresholds?.[0] ?? 3;
  const members = ps.allChess()
    .filter((p) => p?.kind === 'chess' && isInvestorMemberId(gd, p.id))
    .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
      || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
      || a.uid - b.uid);
  const bases = new Set();
  for (const p of members) {
    const base = gd.baseIdOf(p.id);
    if (bases.has(base)) continue;
    bases.add(base);
    keep.add(p.uid);
    if (bases.size >= need) break;
  }
  return keep;
}

/**
 * The tier from which a PRTS seat keeps its custom (自选) operators: tier 6, the top one of the two tiers with custom
 * slots [src: shared/diy.js:7 "two slots per tier, 5 and 6"].
 */
export const CUSTOM_KEEP_TIER = 6;

/** True when chess `id` is one of the seat's custom (自选) operators (its record has diyFor) of CUSTOM_KEEP_TIER. */
export function isCustomKeepId(gd, id) {
  if (!gd.chess(id)?.diyFor) return false;
  return (gd.tierOf(id) || 1) >= CUSTOM_KEEP_TIER;
}

/**
 * Uids of the custom (自选) tier 6 operators a bot seat owns, every copy and the elite included, wherever they are
 * (board, hand, temp row). A PRTS seat never sells one, in any round from the one it is obtained to the Final Assault:
 * protectPrtsBenchDiy puts them under planProtected for the legacy sale routines (the plan's keepCustomTier covers
 * one bought in the same step as a sale), and the PRTS routines that sell without asking planProtected read this set.
 * Only the bench sale of the match's last round sells an unfielded one (botPrtsItems.js prtsBossItemHunt). The
 * routines that buy to sell again never buy one (isCustomKeepId). Every seat the PRTS profile plays counts, a human
 * seat handed to the AI (AI 托管) included.
 */
export function customKeepUids(m, ps) {
  const keep = new Set();
  if (!ps) return keep;
  const gd = gdFor(m, ps);
  for (const p of ps.allChess()) {
    if (p?.kind !== 'chess') continue;
    if (!isCustomKeepId(gd, p.id)) continue;
    keep.add(p.uid);
  }
  return keep;
}

/**
 * Uids of the re-trigger engine the seat runs (botPrtsRetrigger.js prtsEngineSync writes them: the when-obtained
 * operator its sources fire and the re-trigger operators that fire it), while they are still owned and before the boss
 * round. Read from the seat's PRTS state, so this module stays free of imports.
 */
export function engineKeepUids(m, ps) {
  const keep = new Set();
  const st = ps?.botStrategyState?.prts?.engineKeep;
  if (!st || !Array.isArray(st.uids)) return keep;
  const gd = gdFor(m, ps);
  const lastRound = gd.hiddenRound ?? gd.bossRound ?? 15;
  const activeBossKeep = !beforeBossRound(m, gd)
    && (m.round ?? 0) <= lastRound
    && (!!ps.bonds?.[INVESTOR_BOND]?.active || hasUnlockedEngine(m, ps, gd));
  if (!beforeBossRound(m, gd) && !activeBossKeep) return keep;
  const ownedPieces = ps.allChess();
  const owned = new Set(ownedPieces.map((p) => p.uid));
  for (const uid of st.uids) {
    if (owned.has(uid)) keep.add(uid);
  }
  if (
    (m.round ?? 0) < lastRound
    && (st.round == null || st.round === m.round)
    && Array.isArray(st.unitObtainBases)
    && st.unitObtainBases.length
  ) {
    const unitBases = new Set(st.unitObtainBases);
    const goldenUnitBases = new Set(
      ownedPieces
        .filter((p) => p?.kind === 'chess' && gd.isGolden(p.id) && unitBases.has(gd.baseIdOf(p.id)))
        .map((p) => gd.baseIdOf(p.id)),
    );
    const lockedGoldBases = new Set();
    for (const p of ownedPieces) {
      if (p?.kind !== 'chess') continue;
      const base = gd.baseIdOf(p.id);
      if (!unitBases.has(base)) continue;
      if (goldenUnitBases.has(base)) {
        if (gd.isGolden(p.id) && !lockedGoldBases.has(base)) {
          lockedGoldBases.add(base);
          keep.add(p.uid);
        }
      } else {
        keep.add(p.uid);
      }
    }
  }
  return keep;
}

/**
 * Uids no PRTS sale routine sells: the hyper seat's Investor members (investorKeepUids), customKeepUids and the
 * re-trigger engine (engineKeepUids).
 */
export function saleLockedUids(m, ps) {
  const locked = investorKeepUids(m, ps);
  for (const uid of customKeepUids(m, ps)) {
    locked.add(uid);
  }
  for (const uid of engineKeepUids(m, ps)) {
    locked.add(uid);
  }
  return locked;
}

/** True when `piece` is one of the seat's saleLockedUids. */
export function isSaleLocked(m, ps, piece) {
  return !!piece && saleLockedUids(m, ps).has(piece.uid);
}

/**
 * True when the seat currently has an active free-refresh or high-tier shop-discount deck bond engine
 * (derived strictly from bond buff keys in data/bonds.json, never hardcoded bond IDs).
 */
export function hasFreeRefreshEngine(gd, ps) {
  for (const bId of gd?.bondIds || []) {
    const bond = gd.bond(bId);
    if (!bond || !ps?.bonds?.[bId]?.active) continue;
    const layers = ps?.layers?.[bId] || 0;
    const buffs = Array.isArray(bond.buffs) ? bond.buffs : [];
    const activeRefresh = buffs.some((bf) => {
      const key = bf?.key;
      if (key === 'bond_refresh_shop_next_free') return layers >= 50;
      if (key === 'bond_multi_layer_char_goods_price_bond_discount') {
        const at = Number(bf?.bb?.layer2 ?? bf?.bb?.layer1 ?? 150) || 150;
        return layers >= at;
      }
      return false;
    });
    if (activeRefresh) return true;
  }
  return false;
}

/**
 * Shared bounded R15 banked-bond activation plan (read by both buyers and sellers so they never fight).
 * Active only on the match's final round (isLastMatchRound).
 */
export function r15BankedBondPlan(m, ps, gd) {
  const empty = {
    targets: new Set(),
    missingTargets: new Set(),
    keepUids: new Set(),
    ownedByBond: new Map(),
    targetList: [],
  };
  if (!isLastMatchRound(m, gd) || !ps || !gd) return empty;

  const owned = ps.allChess().filter((p) => p?.kind === 'chess');
  const pieceBondCache = new Map();
  for (const p of owned) {
    pieceBondCache.set(p.uid, pieceBonds(gd, p, m.rules));
  }

  const looseMorphs = [...(ps.hand || []), ...(ps.temp || [])]
    .filter((it) => it?.kind === 'item' && gd.item(it.id)?.canGiveBond).length;
  let unpairedBoardMorphs = 0;
  for (const p of owned) {
    const items = p.items || [];
    const hasMorph = items.some((it) => gd.item(it.id)?.canGiveBond);
    const hasEmblem = items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
    if (hasMorph && !hasEmblem) unpairedBoardMorphs++;
  }
  const morphCap = looseMorphs + unpairedBoardMorphs;

  const candidates = [];
  const ownedByBond = new Map();
  for (const bId of gd.bondIds || []) {
    if (!isBondActivatable(m, gd, ps, bId)) continue;
    const bond = gd.bond(bId);
    if (!bond || bond.countMode === 'BOARD_AND_DECK') continue;
    if (ps.bonds?.[bId]?.active) continue;
    const layers = ps.layers?.[bId] || 0;
    if (layers < 60) continue;
    const th0 = bond.thresholds?.[0] ?? 99;
    if (th0 > 3) continue;

    const ownedBases = new Set();
    for (const p of owned) {
      if (pieceBondCache.get(p.uid).includes(bId)) {
        ownedBases.add(gd.baseIdOf(p.id));
      }
    }
    const ownedCount = ownedBases.size;
    const missing = Math.max(0, th0 - ownedCount);
    if (layers < 100 && missing > 1) continue;

    let emblemsOwned = 0;
    for (const it of [...(ps.hand || []), ...(ps.temp || [])]) {
      if (it?.kind === 'item' && gd.item(it.id)?.giveBondId === bId && !gd.item(it.id)?.canGiveBond) emblemsOwned++;
    }
    const bridgeCredit = Math.min(emblemsOwned, morphCap);
    const effectiveMissing = Math.max(0, missing - bridgeCredit);
    const payoff = layers / (1 + effectiveMissing * 0.45);
    ownedByBond.set(bId, ownedCount);
    candidates.push({ bondId: bId, layers, th0, ownedCount, missing, effectiveMissing, payoff });
  }

  candidates.sort((a, b) => (
    (b.payoff - a.payoff)
    || (a.effectiveMissing - b.effectiveMissing)
    || (b.layers - a.layers)
    || a.bondId.localeCompare(b.bondId)
  ));

  const targetList = [];
  let incompleteBonds = 0;
  let missingSum = 0;
  for (const cand of candidates) {
    if (cand.missing === 0) {
      if (targetList.length < 3) targetList.push(cand);
      continue;
    }
    if (incompleteBonds >= 2) continue;
    if (missingSum + cand.missing > 4) continue;
    targetList.push(cand);
    incompleteBonds++;
    missingSum += cand.missing;
  }

  const targets = new Set(targetList.map((t) => t.bondId));
  const missingTargets = new Set(targetList.filter((t) => t.missing > 0).map((t) => t.bondId));
  const keepUids = new Set();
  if (!targets.size) {
    return { targets, missingTargets, keepUids, ownedByBond, targetList };
  }

  const baseCoverage = new Map();
  for (const p of owned) {
    const base = gd.baseIdOf(p.id);
    if (baseCoverage.has(base)) continue;
    let hits = 0;
    const pBonds = pieceBondCache.get(p.uid);
    for (const bId of targets) {
      if (pBonds.includes(bId)) hits++;
    }
    baseCoverage.set(base, hits);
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
    for (const [base, pieces] of byBase.entries()) {
      pieces.sort((a, b) => {
        const aGold = gd.isGolden(a.id) ? 1 : 0;
        const bGold = gd.isGolden(b.id) ? 1 : 0;
        if (bGold !== aGold) return bGold - aGold;
        const aBoard = ps.find?.(a.uid)?.area === 'board' ? 1 : 0;
        const bBoard = ps.find?.(b.uid)?.area === 'board' ? 1 : 0;
        if (bBoard !== aBoard) return bBoard - aBoard;
        const aTier = gd.tierOf(a.id) || 1;
        const bTier = gd.tierOf(b.id) || 1;
        if (bTier !== aTier) return bTier - aTier;
        return a.uid - b.uid;
      });
      baseEntries.push({ base, cov: baseCoverage.get(base) || 0, best: pieces[0] });
    }
    baseEntries.sort((a, b) => {
      if (b.cov !== a.cov) return b.cov - a.cov;
      const aGold = gd.isGolden(a.best.id) ? 1 : 0;
      const bGold = gd.isGolden(b.best.id) ? 1 : 0;
      if (bGold !== aGold) return bGold - aGold;
      const aBoard = ps.find?.(a.best.uid)?.area === 'board' ? 1 : 0;
      const bBoard = ps.find?.(b.best.uid)?.area === 'board' ? 1 : 0;
      if (bBoard !== aBoard) return bBoard - aBoard;
      const aTier = gd.tierOf(a.best.id) || 1;
      const bTier = gd.tierOf(b.best.id) || 1;
      if (bTier !== aTier) return bTier - aTier;
      return a.best.uid - b.best.uid;
    });
    for (const entry of baseEntries.slice(0, t.th0)) {
      keepUids.add(entry.best.uid);
    }
  }

  return { targets, missingTargets, keepUids, ownedByBond, targetList };
}
