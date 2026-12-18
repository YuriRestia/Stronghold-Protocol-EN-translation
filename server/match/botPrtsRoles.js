// server/match/botPrtsRoles.js — Explicit PRTS Co-op Role Policies & Separation Helpers:
// keeps anchor (Unite shield + tempo carry), hyper (infinite engine + Executor Alter farmer),
// and support (Touch utility) isolated without cross-role rule interference.
// Pure ESM (browser Worker safe): no imports from other botPrts* modules, no Math.random, no Node built-ins.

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

export const ROLE_POLICY = Object.freeze({
  anchor: Object.freeze({
    id: 'anchor',
    levelTargets: Object.freeze([1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6]),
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
    levelTargets: Object.freeze([1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6]),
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
 * True when at least one primary infinite fuel bond (investShip or visiShip) is unbanned.
 */
export function isInfiniteViableSeed(m, ps) {
  const gd = ps?.gd || m?.gd;
  if (!gd) return false;
  return !isBondBlockedSimple(m, gd, 'investShip') || !isBondBlockedSimple(m, gd, 'visiShip');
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

  if (!m.isSolo) {
    if ((ps.lp ?? 0) < 14) return 'anchor';
    const alive = (m.order || []).filter((mate) => mate && mate.alive !== false);
    if (alive.length > 0) {
      const avgLp = alive.reduce((sum, mate) => sum + (mate.lp ?? 0), 0) / alive.length;
      if (avgLp < 16) return 'anchor';
    }
  }
  return 'hyper';
}

/**
 * True while a hyper seat is in the R4-R13 pre-boss infinite assembly & Executor Alter farming window.
 */
export function isHyperFarmingActive(m, ps, role) {
  if (role !== 'hyper' || !ps || !m) return false;
  const gd = ps.gd || m.gd;
  const round = m.round ?? 0;
  const bossRound = gd?.bossRound ?? 14;
  return round >= 4 && round < bossRound && (ps.lp ?? 0) >= 16 && isInfiniteViableSeed(m, ps);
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
