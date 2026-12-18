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

export const INVESTOR_BOND = 'investShip';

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
  if (!beforeBossRound(m, gd)) return keep;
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

/** Uids no PRTS sale routine sells: the hyper seat's Investor members (investorKeepUids) and customKeepUids. */
export function saleLockedUids(m, ps) {
  const locked = investorKeepUids(m, ps);
  for (const uid of customKeepUids(m, ps)) {
    locked.add(uid);
  }
  return locked;
}

/** True when `piece` is one of the seat's saleLockedUids. */
export function isSaleLocked(m, ps, piece) {
  return !!piece && saleLockedUids(m, ps).has(piece.uid);
}
