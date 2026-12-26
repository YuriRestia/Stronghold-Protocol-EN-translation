// server/match/botPrtsEconomy.js — Native PRTS Economy, Stack-Compounding, & Lineup Brain:
// garrison-driven economic analysis, Investor x2/x3 & Dusk/Xiaoman/Refresh printing,
// layer-scaled multi-start lineup optimization, and aggressive freeze-stall-free shop sweeps.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import {
  acquireLayers,
  bandRefreshGain,
  effDps,
  engineFor,
  fieldModel,
  gainCountLayers,
  rangeRec,
  refreshLayers,
} from './bot.js';
import { basePositionClass, countFree, freeSlot } from './board.js';
import { fieldControlSuppressorThreshold, obtainRepeatAlliance } from './botPrtsAllianceTable.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { isRedundantConverter } from './botPrtsValue.js';
import { HOVER_KEYS } from '../sim/content/enemies.js';
import { planProtected } from './aiEconomy.js';
import { planOf } from './aiPlan.js';
import {
  bandEffectId,
  buildPrtsRoundPlan,
  collectPublicTeammateClaims,
  countOwnedEmblemsFor,
  countOwnedMorphs,
  emitPrtsTrace,
  fundsReserveOf,
  gdOf,
  hasDuckLordLobby,
  hasFreeBondItem,
  hasOwnedMorph,
  hasTeamMedic,
  isBondBlocked,
  isHealerRec,
  isPrtsSecond,
  isTeamSustainRec,
  isUtilityHealerRec,
  ownedBandSummary,
  prtsCurveLevelPrice,
  prtsHoldMerge,
  prtsLeftoverLevelPrice,
  prtsLevelUp,
  prtsMergesNow,
  prtsSecondList,
  prtsState,
  syncPrtsState,
  teamMedicSufficient,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import {
  buyBestPrtsShopItem,
  buyInfiniteCycleItem,
  buyNeededCoopHealer,
  buyPriorityMorphOrProjection,
  canUseItemPiece,
  equipLooseMorphForHandRoom,
  equipPrtsItemsFull,
  readItemResults,
  scoreCombatShopItem,
  sustainNeedOf,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  buyEngineBridgeUnit,
  buyMissingInvestorMember,
  canHoldEngineBridges,
  ENGINE_BONDS,
  hasPrepFinPrinter,
  hasPrepStartPrinter,
  isCoinItemId,
  isHotInfinitePaidRoll,
  isMultiplierGarrisonKey,
  isMultiplierUnit,
  naturalInfiniteSteps,
  neededHandEngineBonds,
  shouldRunNaturalInfinite,
  topUncappedActiveBond,
} from './botPrtsEngine.js';
import {
  buildForesightEngineCtx,
  foresightHasCycleHit,
  foresightSmartLevelSix,
  foresightSnipeSteps,
  hasObtainPoolCharGrant,
  peekFutureShops,
  predictMergeOffer,
  predictObtainCascade,
  refreshCostForSteps,
  scoreForesightSlot,
} from './botPrtsForesight.js';
import {
  pagerKeepUids,
  pagerOfferPick,
  prtsBuyMissingKjerag,
  prtsPagerFreeze,
  prtsPagerRefresh,
  prtsUsePager,
} from './botPrtsPager.js';
import {
  prtsDesignatedPolicy,
  prtsEffectivePolicy,
  prtsPolicyForRole,
} from './botPrtsPolicy.js';
import {
  ASTGENNE_BASE,
  CIVILIGHT_BASE,
  CUSTOM_KEEP_TIER,
  customKeepUids,
  deckCountingBonds,
  DUSK_BASE,
  effectivePrtsRole,
  EXECUTOR_ALTER_BASE,
  hasActiveEngineBond,
  hasUnlockedEngine,
  HYPER_UNLOCKED_MIN_LP,
  INES_BASE,
  isBondActivatable,
  isCustomKeepId,
  isLastMatchRound,
  isSaleLocked,
  MOUNTAIN_BASE,
  r15BankedBondPlan,
  saleLockedUids,
  SANTALLA_BASE,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
} from './botPrtsRoles.js';
import { nnueScoreBoard, nnueUnitPrior } from './botPrtsNnue.js';
import { prtsEquip } from './botPrtsHumanItems.js';
import { prtsProbeBuyPick } from './botPrtsProbe.js';
import { prtsEngineState } from './botPrtsRetrigger.js';
import { prtsTraceOf, pushPrtsTrace, traceNum, tracePiece } from './botPrtsTrace.js';
import {
  ANSWERED_AT,
  PRTS_JOB_NEED,
  prtsDiyKey,
  prtsProfileBand,
  prtsUnitRow,
  prtsUnitTable,
  prtsWaveTraits,
} from './botPrtsUnitProfile.js';
import { prtsWaveArmour, prtsWaveRoutes, recRevealsStealth } from './botPrtsWave.js';
import {
  allianceDamageMul,
  classifyEngineRole,
  COMBAT_ITEM_CATEGORIES,
  converterTargetBonds,
  copyFrontOperators,
  enablerDeals,
  engineBuyValue,
  engineLineupPoints,
  engineTarget,
  hasEconObtainTrait,
  isHarmfulSupportMerge,
  itemWorthOnBoard,
  ownedSupplyMap,
  POINTS_PER_FUND,
  prtsPriceToken,
  recurringSupply,
  retriggerTable,
  stackSupplyPoints,
  traitBuyValues,
  traitsOf,
} from './botPrtsTraits.js';
export { prtsPriceToken };

const SILENCE_BASE = 'chess_char_2_02_a';
const BAGPIPE_BASE = 'chess_char_4_07_a';
const VINA_BASE = 'chess_char_6_07_a';

const TIER_POWER = Object.freeze([0, 10, 13, 16, 20, 25, 31]);
// prtsBuyScore's value of completing a merge (elite + merge reward): a pair the seat means to keep, and any other pair
const MERGE_DONE_KEEP = 98;
const MERGE_DONE_LOOSE = 55;
// UV7: off-plan slot cost and splash damping from round 5+
const OFF_PLAN_BUY_COST = 14; // buy-score slot cost for a unit serving no chosen alliance and no needed job from R5+
const OFF_PLAN_SLOT_COST = 10; // lineup-score slot cost per off-plan deployed unit from R5+
const SPLASH_NEXT_HIT_SCALE = 0.25; // dampened nextHits bonus for unchosen splash bonds from R5+
const SPLASH_LINEUP_TIER_SCALE = 0.5; // dampened active splash bond tier points in lineupScore from R5+
const SPLASH_INVESTED_LAYERS = 60; // layers floor for unchosen core bond T2/T3 spike in lineupScore
const HOVER_SET = new Set(HOVER_KEYS);

export function isBlockerRec(rec) {
  return !!rec && basePositionClass(rec) === 'melee' && (rec.stats?.blockCnt ?? 1) > 0 && rec.attackKind !== 'none';
}

export function hitsFlyRec(rec) {
  return !!rec && !!rec.canHitFly && !isHealerRec(rec) && rec.attackKind !== 'none';
}

function bondList(str) {
  return String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function copyCountsMap(gd, ps) {
  const counts = new Map();
  for (const piece of ps.allChess()) {
    if (gd.isGolden(piece.id)) continue;
    const base = gd.baseIdOf(piece.id);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  return counts;
}

function poolLeftOf(m, ps, base) {
  const pool = typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool;
  return pool?.left?.(base) ?? 0;
}

function poolHas(m, ps, base) {
  const pool = typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool;
  return pool?.has?.(base) ?? false;
}

/**
 * Smallest threshold of `bondId` strictly above `currentCount` that fits on the seat's board (deployCap + bonus),
 * or 0 when none is reachable. Used so every step between thresholds (e.g. 3 -> 4 -> 5 -> 6) gets value.
 */
function nextReachableBondThreshold(gd, ps, bondId, currentCount) {
  if (!bondId) return 0;
  const th = gd.bond?.(bondId)?.thresholds;
  if (!Array.isArray(th) || !th.length) return 0;
  const cap = (gd.deployCap || 8) + (ps.deployCapBonus || 0);
  for (const t of th) {
    if (t > currentCount && t <= cap) return t;
  }
  return 0;
}

/**
 * True when a held pair still has realistic third-copy odds: copies >= 2 (still short of merge), pool holds copies
 * (or has no entry), and its tier can roll at the current or next shop level. Replaces the hard `round <= 6` cut.
 */
function hasPairCopyOdds(m, ps, gd, base, copies, need) {
  if (copies < 2 || copies >= need) return false;
  if (poolHas(m, ps, base) && poolLeftOf(m, ps, base) <= 0) return false;
  const tier = gd.tierOf(base) || 1;
  const maxReachTier = Math.min(gd.maxShopLevel || 6, (ps.shop?.level || 1) + 1);
  return tier <= maxReachTier;
}

export function investorMultiplier(ps) {
  const inv = ps.bonds?.investShip;
  if (!inv || !inv.active) return 1;
  return (inv.tier >= 2 || (ps.layers?.investShip || 0) >= 100) ? 3 : 2;
}

function isManiRec(gd, rec) {
  return (rec?.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
}

/**
 * UV7: true when a shop id or owned piece serves the chosen plan (focus/second alliance, MANI harmony bridge,
 * custom operator, sale-locked piece, live engine/stack unit) or a needed board job (sustain without team medic,
 * shop needGain.role / missing blocker or anti-air, or fielded item holder / needed blocker or anti-air).
 * Plain Golden Elites are intentionally not exempt (P5).
 */
function servesChosenOrNeeded(m, ps, ctx, pieceOrId, { needGain = null, blockers = 0, needBlockers = 0, air = 0, locked = null } = {}) {
  const isPiece = typeof pieceOrId === 'object' && pieceOrId !== null;
  const piece = isPiece ? pieceOrId : null;
  const id = isPiece ? piece.id : pieceOrId;
  const gd = ctx.gd;
  const rec = gd.chess(id);
  if (!rec) return false;

  const bonds = isPiece ? pieceBonds(gd, piece, m.rules) : (rec.bonds || []);
  if (ctx.focus && bonds.includes(ctx.focus)) return true;
  if (bonds.some((b) => isPrtsSecond(ctx, b))) return true;
  if (isManiRec(gd, rec)) return true;
  if (rec.diyFor) return true;
  if (isPiece && locked && locked.has(piece.uid)) return true;

  if (m.round < gd.bossRound) {
    const econ = analyzeChessGarrisons(m, ps, rec, ctx.focus, ctx.seconds);
    const hasLiveEngine = liveRecurringOf(econ) > 0
      || econ.gainCountLive
      || econ.isRefreshEngine
      || econ.benchPassive
      || econ.gainMorph > 0
      || econ.estGoldPerRound > 0
      || (econ.stackPerRound > 0 && [...econ.stackBonds].some((b) => ps.bonds?.[b]?.active));
    if (hasLiveEngine) return true;
  } else {
    const bossTag = classifyEngineRole(gd, rec);
    if (bossTag.isConverter && converterTargetBonds(gd, rec).some(
      (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
    )) {
      return true;
    }
    if (bossTag.isCopyPrepFin && ps.allChess().some((q) => {
      const qr = q?.kind === 'chess' ? gd.chess(q.id) : null;
      return !!qr && classifyEngineRole(gd, qr).isConverter
        && converterTargetBonds(gd, qr).some((b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP);
    })) {
      return true;
    }
  }

  if (isPiece && engineLineupPoints(m, ps, ctx, piece) > 0) return true;
  if (!ctx.hasTeamMedic && isTeamSustainRec(rec)) return true;

  if (!isPiece) {
    if (needGain?.role) return true;
    if (!ctx.needs && ((isBlockerRec(rec) && ctx.roles.blockers < 2) || (hitsFlyRec(rec) && ctx.fly > 0 && ctx.roles.antiAir < 2))) {
      return true;
    }
    return false;
  }

  if (piece.items?.length > 0) return true;
  if (isBlockerRec(rec) && blockers <= needBlockers) return true;
  if (hitsFlyRec(rec) && ctx.fly > 0 && air <= 1) return true;
  return false;
}

function bringsMorphRec(gd, rec) {
  return (rec?.garrisonIds || []).some((gid) => {
    const g = gd.garrison(gid);
    return g?.effectType === 'SERVER_GAIN_EQUIP' && !!gd.item(g.bbStr?.chess)?.canGiveBond;
  });
}

function sellOnArrivalMorph(m, ps, rec, focus) {
  const gd = gdOf(m, ps);
  if (!rec || rec.isGolden || !bringsMorphRec(gd, rec)) return false;
  if (focus && topBondThreshold(gd, focus) > ps.deployCap) return false;
  return true;
}

/**
 * Derive exact economic and stack-printing properties of a chess record directly from its
 * runtime garrisonIds so custom/plugin operators are scored automatically without hardcoded IDs.
 * `second`: her second alliances (playbook UV19: a list, best first; one id or null is read as a list of it).
 */
export function analyzeChessGarrisons(m, ps, rec, focus = null, second = null) {
  const seconds = Array.isArray(second) ? second : (second ? [second] : []);
  const named = (b) => b === focus || seconds.includes(b);
  const gd = gdOf(m, ps);
  const out = {
    gainLayersActive: 0,
    gainGoldNext: 0,
    gainFreeRefresh: 0,
    gainMorph: 0,
    gainEquip: 0,
    gainPoolChar: 0,
    estLayersPerRound: 0,
    estGoldPerRound: 0,
    sellRecruit: false,
    benchPassive: false,
    recurringEngine: 0,
    isRefreshEngine: false,
    isGainCountEngine: false,
    gainCountLive: false,
    stackPerRound: 0,
    // the alliances a recurring trait of this unit adds stacks to (a gain counter only while its alliance is on)
    stackBonds: new Set(),
    isPosMultiplier: false,
  };
  if (!rec) return out;

  const invMul = investorMultiplier(ps);
  const inFocusOrSecond = (rec.bonds || []).some(named);
  const realActiveBonds = new Set(Object.entries(ps.bonds || {}).filter(([, b]) => b && b.active).map(([id]) => id));
  const activeBonds = new Set(realActiveBonds);
  const preUnlockHyperFocus = hasActiveEngineBond(m, ps, gd)
    && !hasUnlockedEngine(m, ps, gd)
    && prtsDesignatedPolicy(m, ps).isDesignatedEngineSeat(m, ps);
  if (focus && (!preUnlockHyperFocus || realActiveBonds.has(focus) || (ps.layers?.[focus] || 0) > 0)) {
    activeBonds.add(focus);
  }
  for (const b of seconds) activeBonds.add(b);

  for (const [b, n] of acquireLayers(m, ps, rec)) {
    if (activeBonds.has(b)) out.gainLayersActive += n * invMul;
  }

  for (const gid of rec.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (!g) continue;
    const bb = g.bb || {};
    const bs = g.bbStr || {};

    if (g.eventType === 'SERVER_GAIN') {
      if (g.effectKey === 'SERVER_ONCE_GOLD') out.gainGoldNext += (Number(bb.count) || 0) * invMul;
      else if (g.effectKey === 'SERVER_GAIN_FREE_REFRESH_COUNT') out.gainFreeRefresh += (Number(bb.count) || 0) * invMul;
      else if (g.effectKey === 'SERVER_POOL_CHAR') out.gainPoolChar += invMul;
      else if (g.effectKey === 'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER' && topUncappedActiveBond(ps)) {
        out.gainLayersActive += (Number(bb.count) || Number(bb.layer) || 3) * invMul;
      } else if (g.effectKey === 'SERVER_GAIN_EQUIP') {
        if (gd.item(bs.chess)?.canGiveBond) out.gainMorph += Number(bb.count) || 1;
        else if (isCoinItemId(bs.chess)) out.gainGoldNext += 2 * invMul;
        else out.gainEquip += Number(bb.count) || 1;
      } else if (g.effectKey === 'SERVER_POOL_EQUIP') {
        out.gainEquip += Number(bb.count) || 1;
      }
    } else if (g.eventType === 'SERVER_CHESS_SOLD') {
      if (g.effectKey === 'SERVER_ONCE_GOLD') out.gainGoldNext += Number(bb.count) || 0;
      else if (g.effectKey === 'SERVER_GAIN_FREE_REFRESH_COUNT') out.gainFreeRefresh += Number(bb.count) || 0;
      else if (g.effectKey === 'SERVER_SELL_CHESS_GAIN_SPECIAL_GOODS') out.sellRecruit = true;
    } else if (g.eventType === 'SERVER_REFRESH_SHOP') {
      if (g.effectKey === 'SERVER_GAIN_BOND_LAYER_BY_REFRESH_CNT') {
        const unblocked = bondList(bs.bond).some((b) => !isBondBlocked(m, gd, b));
        if (unblocked) {
          out.isRefreshEngine = true;
        }
        if (bondList(bs.bond).some((b) => realActiveBonds.has(b))) {
          out.benchPassive = true;
        }
        const hits = bondList(bs.bond).some((b) => activeBonds.has(b));
        if (hits) out.recurringEngine += 2;
      }
    } else if (g.eventType === 'SERVER_PREP_START' || g.eventType === 'SERVER_PREP_FIN') {
      // a stack source: every prep, +count stacks to each of its own active alliances (SERVER_ADD_BOND_CHESS_ALL,
      // Tippi garrison_80_a "使自身已激活的盟约层数+2") or to its own and the operator's in front (SERVER_ADD_BOND_POSITION,
      // Archetto garrison_150_a "使自身及身前一格干员的已激活盟约分别各层数+3")
      if (g.effectKey === 'SERVER_ADD_BOND_CHESS_ALL' || g.effectKey === 'SERVER_ADD_BOND_POSITION') {
        out.stackPerRound += Number(bb.count) || 0;
        for (const b of rec.bonds || []) out.stackBonds.add(b);
      } else if (g.effectKey === 'SERVER_ADD_BOND_ROUND_COIN_COST' || (g.effectKey === 'SERVER_ADD_BOND_METHOD'
        && (bs.add_method !== 'round_gain_char' || bondList(bs.bond).some((b) => activeBonds.has(b))))) {
        for (const b of bondList(bs.bond)) out.stackBonds.add(b);
      }
      if (isMultiplierGarrisonKey(g.effectKey)) {
        out.isPosMultiplier = true;
        out.recurringEngine += 3;
      }
      if (g.effectKey === 'SERVER_ADD_BOND_ROUND_COIN_COST') {
        const hits = bondList(bs.bond).some((b) => named(b) || activeBonds.has(b));
        out.estLayersPerRound += Math.round(
          (15 / Math.max(1, Number(bb.count) || 3)) * (Number(bb.layer) || 2) * (hits ? 2 : 1),
        );
      } else if (g.effectKey === 'SERVER_ADD_BOND_METHOD' && bs.add_method === 'round_gain_char') {
        const rawTargets = bondList(bs.bond);
        const usefulTargets = rawTargets.filter(
          (b) => gd.bond(b)?.countMode !== 'BOARD_AND_DECK' || hasUnreachedBondMilestone(gd, ps, b),
        );
        if (rawTargets.length > 0 && usefulTargets.length === 0) continue;
        out.isGainCountEngine = true;
        const hits = usefulTargets.some((b) => activeBonds.has(b));
        // the trait stacks only an active alliance (Grain Buds, garrison_31_a: "已激活的【炎】层数+1"): row 6j
        if (hits) out.gainCountLive = true;
        out.recurringEngine += hits ? 3 : 1;
        out.estLayersPerRound += (Number(bb.multi) || 1) * (hits ? 6 : 2);
      } else if (g.effectKey === 'SERVER_ADD_BOND_METHOD' && (bs.add_method === 'shoplv' || bs.add_method === 'same_row')) {
        const hitsM = bondList(bs.bond).some((b) => named(b) || activeBonds.has(b));
        out.estLayersPerRound += (Number(bb.multi) || 1) * (bs.add_method === 'shoplv' ? ps.shop.level : 4) * (hitsM ? 1 : 0.4);
      } else if (g.effectKey === 'SERVER_ADD_BOND_POSITION') {
        out.estLayersPerRound += (Number(bb.count) || 3) * 3;
      } else if (g.effectKey === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN') {
        if ((inFocusOrSecond || rec.isGolden) && hasPrepFinPrinter(gd, ps)) out.estLayersPerRound += 14;
      } else if (g.effectKey === 'SERVER_FRONT_SAME_EFFECT_PREP_START') {
        if ((inFocusOrSecond || rec.isGolden) && hasPrepStartPrinter(gd, ps)) out.estLayersPerRound += 12;
      } else if (g.effectKey === 'SERVER_TRIGGER_ANOTHER' || g.effectKey === 'SERVER_TRIGGER_FRONT_COUNT') {
        if (inFocusOrSecond || rec.isGolden) out.estLayersPerRound += 14;
      } else if (g.effectKey === 'SERVER_MOST_BOND') {
        out.estLayersPerRound += 14;
      } else if (g.effectKey === 'SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER') {
        if (bondList(bs.bond).some((b) => realActiveBonds.has(b))) {
          out.isRefreshEngine = true;
        }
        const hits = bondList(bs.bond).some((b) => activeBonds.has(b));
        out.recurringEngine += hits ? 3 : 1;
      } else if (/BOND|LAYER|GOLD|EQUIP|REFRESH|TRIGGER|FRONT|MOST_BOND/.test(g.effectKey || '')) {
        out.recurringEngine += 1;
      }
      if (g.effectKey === 'SERVER_ONCE_GOLD_WITH_BOND_CONDITION') {
        if (bondList(bs.bond).some((b) => named(b) || activeBonds.has(b))) {
          out.estGoldPerRound += (Number(bb.count) || 1) * (rec.isGolden ? 2 : 1) * invMul;
        }
        if (bondList(bs.bond).some((b) => activeBonds.has(b))) out.benchPassive = true;
      } else if (g.effectKey === 'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER' && bs.conditionkey !== 'character_target_inboard') {
        out.benchPassive = true;
      }
    } else if (g.eventType === 'IN_BATTLE') {
      const targetBonds = bs.bond_id || bs.check_bond_id
        ? bondList(bs.bond_id || bs.check_bond_id)
        : (bs.bond_type === 'bond_self' ? (rec.bonds || []) : []);
      const addsLayer = g.effectKey === 'ADD_BOND'
        || Boolean(bs.bond_add_type)
        || /gar_event_/.test(g.effectKey || '');
      if (addsLayer && targetBonds.length) {
        const hitsFocus = targetBonds.some(named);
        const hitsActive = targetBonds.some((b) => activeBonds.has(b));
        for (const b of targetBonds) out.stackBonds.add(b);
        if (hitsFocus || hitsActive) {
          out.recurringEngine += hitsFocus ? 3 : 2;
          const cap = Number(bb.max_add_count_per_battle) || (Number(bb.bond_add_count) || 4) * 3;
          const matchCount = targetBonds.filter((b) => named(b) || activeBonds.has(b)).length || 1;
          out.estLayersPerRound += Math.min(60, cap * matchCount * (rec.isGolden ? 1.5 : 1) * 0.55);
        }
      }
    }
  }

  return out;
}

export function buildContext(m, ps, cachedModel = null) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const owned = ownedBandSummary(m, ps);
  const model = cachedModel ?? fieldModel(m, ps);
  const focus = st.focus ?? null;
  // playbook UV19: her second alliances, best first (`second` the first of them)
  const seconds = prtsSecondList(st);
  const second = seconds[0] ?? null;
  const copies = copyCountsMap(gd, ps);
  const mateClaims = collectPublicTeammateClaims(m, ps, gd);

  let pairs = 0;
  for (const [b, k] of copies) {
    if (k + 1 >= (gd.mergeCount(b) || 3)) pairs++;
  }

  let flyTotal = model?.flyTotal || 0;
  if (!flyTotal && m.wave?.spawns) {
    for (const sp of m.wave.spawns) {
      if (HOVER_SET.has(sp.enemyKey)) flyTotal += sp.count || 1;
    }
  }

  let blockers = 0;
  let antiAir = 0;
  let healers = 0;
  let pureHealers = 0;
  let sustain = 0;
  let eliteCount = 0;
  const offDiyBases = new Set();
  const hasTable = !!prtsUnitTable(gd);
  for (const piece of ps.allChess()) {
    const rec = gd.chess(piece.id);
    if (!rec) continue;
    if (rec.isGolden) eliteCount++;
    if (rec.diyFor && !(focus && (rec.bonds || []).includes(focus))) {
      offDiyBases.add(gd.baseIdOf(piece.id));
    }
    if (isBlockerRec(rec)) blockers++;
    const realAa = hasTable ? isRealAntiAir(gd, rec, piece.id, m.round, diyOf(ps, piece.id)) : hitsFlyRec(rec);
    if (realAa) antiAir++;
    if (isHealerRec(rec)) {
      healers++;
      if (!isUtilityHealerRec(rec)) pureHealers++;
    }
    if (isTeamSustainRec(rec)) sustain++;
  }

  return {
    gd,
    owned,
    focus,
    second,
    seconds,
    copies,
    pairs,
    eliteCount,
    offDiyBases,
    model,
    fly: flyTotal,
    mateClaims,
    roles: { blockers, antiAir, healers, pureHealers, sustain, total: ps.allChess().length },
    hasTeamMedic: teamMedicSufficient(m, ps, gd),
    // playbook UV4, UV16-UV18: what her fielded board supplies per job against the coming wave, from the shipped profile
    // table only; null without a table (every need term then plays as before the table existed)
    needs: prtsBoardNeedGrades(m, ps, gd),
  };
}

// ---- board needs from the measured profile table (playbook rows UV4, UV16, UV17, UV18) ----
//
// The table (data/prts-unit-profiles.json, read through botPrtsUnitProfile.js prtsUnitRow) gives every operator job
// scores 0..1 per round band and the wave-trait answers it measured; nothing here measures anything in a match. Needs
// are coarse grades, never fine ranks: a job is short, enough or more than enough, and a candidate's value gains from a
// job only by the part of a short need it fills (NEED_JOB_WORTH per job unit). Heals are graded and reported, but their
// value stays with the existing healer and co-op sustain terms (prtsBuyScore's healer line, prtsNeedTerms), so a healer
// is not counted twice. Only the healing the round's first rehearsal showed missing (prtsBleedNeed: operators fell) is a
// value term, the part of the heals deficit above the base need.

/** Bot tuning: two need totals or job scores closer than this are equal (coarse grades, not fine ranks). */
export const NEED_EQUAL = 0.1;
/**
 * Bot tuning: buy-score points per job unit of a short need a candidate fills. 16 is the worth of the class terms the
 * table terms replace when a table is loaded: prtsBuyScore's +16 for a blocker while she fields fewer than two and +16
 * for anti-air against a flying wave; one full job unit filled is worth one of those.
 */
export const NEED_JOB_WORTH = 16;
/**
 * Bot tuning: buy-score points for answering an unanswered wave trait in full (its whole gap to ANSWERED_AT); the same
 * anchor as NEED_JOB_WORTH (the anti-air term this replaces for a flying wave).
 */
export const TRAIT_ANSWER_WORTH = 16;
/** Jobs whose short need is a value term of a buy (heals: see the header above; control and support have no need). */
const NEED_VALUE_JOBS = Object.freeze(['holds', 'deals', 'reaches']);
/** Jobs whose short need the lineup keeps filled (deals and reaches are already in unitStandAloneScore: DPS, range). */
const NEED_LINEUP_JOBS = Object.freeze(['holds']);
/** Wave HP share at which DEF/RES armour matching starts adjusting operator deals (J3 #3). */
const WAVE_ARMOUR_MIN_SHARE = 0.30;
/** Wave traits whose missing answer is a need (UV16; keys of botPrtsUnitProfile.js prtsWaveTraits). */
const NEED_TRAITS = Object.freeze(['stealth', 'fly', 'unblockable']);
/**
 * The first round band (rounds 1-3, botPrtsUnitProfile.js PRTS_PROFILE_BANDS[0]): its holding numbers moved under a
 * second reference pair (version 6 build), so there holding is only "has a blocker / has none" (bot tuning).
 */
const HOLD_BINARY_BAND = 0;
/** Ground lanes assumed without a wave preview (botPrtsUnitProfile.js prtsBoardNeeds: the stages' two gates). */
const DEFAULT_GROUND_LANES = 2;

const needRowMemo = new WeakMap();

/**
 * Multiplier scaling an operator's deals gently against the coming wave's high-DEF / high-RES HP share (J3 #3).
 */
function armourFit(row, waveArmour) {
  if (!row || !waveArmour) return 1;
  let fit = 1;
  if (waveArmour.highDefShare >= WAVE_ARMOUR_MIN_SHARE) {
    const ansDef = Math.max(0, Math.min(1, Number(row.answers?.def) || 0));
    fit *= (1 - waveArmour.highDefShare) + waveArmour.highDefShare * (0.65 + 0.35 * ansDef);
  }
  if (waveArmour.highResShare >= WAVE_ARMOUR_MIN_SHARE) {
    const ansRes = Math.max(0, Math.min(1, Number(row.answers?.res) || 0));
    fit *= (1 - waveArmour.highResShare) + waveArmour.highResShare * (0.65 + 0.35 * ansRes);
  }
  return fit;
}

/**
 * True when an operator genuinely contributes anti-air damage per the v11 profile table (J3 #4):
 * excludes non-AA Flingers/Bombarders and melee Lords with 0 measured airDps, keeps ranged AA shooters
 * with lane reach >= 0.5, and falls back to `hitsFlyRec` when no profile row is available.
 */
export function isRealAntiAir(gd, rec, id, round, diy = null) {
  if (!rec || isHealerRec(rec)) return false;
  const row = needRowOf(gd, id, round, diy);
  if (!row) return hitsFlyRec(rec);
  if ((Number(row.airDps) || 0) > 0) return true;
  if ((Number(row.answers?.fly) || 0) >= 0.15) return true;
  return hitsFlyRec(rec) && basePositionClass(rec) === 'ranged' && (Number(row.jobs?.reaches) || 0) >= 0.5;
}

/**
 * The table row of an operator for a round, memoised per table (at most every id or custom key × 4 bands); `diy`: the
 * custom pick in that slot (its own row: prtsDiyKey), else none. A custom pick the table lacks has no row (unmeasured).
 */
function needRowOf(gd, id, round, diy = null) {
  const t = prtsUnitTable(gd);
  if (!t || typeof id !== 'string') return null;
  let memo = needRowMemo.get(t);
  if (!memo) {
    memo = new Map();
    needRowMemo.set(t, memo);
  }
  const key = `${diy ? prtsDiyKey(gd, id, diy) : id}|${gd.chess(id)?.isGolden ? 1 : 0}|${prtsProfileBand(round)}`;
  if (!memo.has(key)) memo.set(key, prtsUnitRow(gd, id, { round, diy }));
  return memo.get(key);
}

/** The custom pick a seat fields in slot `id` (PlayerState diyPickOf), or null. */
function diyOf(ps, id) {
  return typeof ps?.diyPickOf === 'function' ? ps.diyPickOf(id) : null;
}

/**
 * What one operator brings to the needs, from its table row, or null without a row (unmeasured: it counts for nothing,
 * never as zero strength in a comparison). A unit can hold only when its data puts it on the road (melee position) with
 * a block count; a shelter-flagged one (row `shelter`: damage behind a blocker >= 1.5 x in front, measured) never counts
 * toward holding, whatever its hold score (UV18).
 * `dealsMul` (alliance step 3a): the alliance damage multiplier the unit receives on her board (botPrtsTraits.js
 * allianceDamageMul), applied to `deals` before any NEED_EQUAL cut. The table measures every operator alone with no
 * alliance (botPrtsUnitProfile.js probe battles: bonds {}, no layer gains), so this is the measured number times a
 * first-order multiplier: it misses what the alliance does to the unit's skill timing, enemies' DEF / RES under an ATK
 * bonus, statuses and timed effects the table marks unread (skill start, deploy, ammo, a target's HP). LAY1: the
 * devour chain is in the multiplier, read on the line her layout copy builds (botPrtsTraits.js devourMulOf).
 */
function needUnitOf(gd, id, round, diy = null, dealsMul = 1, waveArmour = null) {
  const row = needRowOf(gd, id, round, diy);
  if (!row) return null;
  const rec = gd.chess(id);
  const shelter = !!row.shelter;
  const canHold = !shelter && !!rec && basePositionClass(rec) === 'melee' && (rec.stats?.blockCnt ?? 1) > 0;
  const jobs = row.jobs || {};
  const binary = prtsProfileBand(round) === HOLD_BINARY_BAND;
  const meleeHolds = !canHold ? 0 : binary ? 1 : Number(jobs.holds) || 0;
  const summonHolds = Number(jobs.holdsBySummons) || 0;
  const holds = binary ? (canHold || summonHolds >= 0.2 ? 1 : 0) : Math.min(1, Math.max(meleeHolds, summonHolds));
  const deals = (Number(jobs.deals) || 0) * (dealsMul > 0 ? dealsMul : 1) * armourFit(row, waveArmour);
  const rawAnswers = row.answers || {};
  const airPriority = row.targetPriority === 'fly';
  const rawFly = Number(rawAnswers.fly) || 0;
  const answers = {
    ...rawAnswers,
    fly: airPriority && rawFly > 0 ? Math.min(1, rawFly * 1.35) : rawFly,
    stealth: recRevealsStealth(rec) ? 1 : 0,
  };
  return {
    shelter,
    canHold,
    airPriority,
    holds,
    deals,
    reaches: Number(jobs.reaches) || 0,
    heals: Number(jobs.heals) || 0,
    answers,
  };
}

/** One grade: 'short' | 'enough' | 'more' (more than enough), equal within NEED_EQUAL. */
export function prtsNeedGrade(supply, need) {
  if (supply < need - NEED_EQUAL) return 'short';
  if (supply > need + NEED_EQUAL) return 'more';
  return 'enough';
}

/**
 * The jobs and answers a set of a seat's pieces supplies (unmeasured pieces counted apart, never as zero strength);
 * `mulOf(piece)`: the alliance damage multiplier of a piece's deals (alliance step 3a), 1 when omitted.
 */
function needSupplyOf(gd, ps, pieces, round, mulOf = null, waveArmour = null) {
  const s = { holds: 0, deals: 0, reaches: 0, heals: 0, answered: {}, unmeasured: 0 };
  for (const k of NEED_TRAITS) s.answered[k] = 0;
  for (const p of pieces) {
    if (!p || p.kind !== 'chess' || typeof p.id !== 'string') continue;
    const u = needUnitOf(gd, p.id, round, diyOf(ps, p.id), mulOf ? mulOf(p) : 1, waveArmour);
    if (!u) {
      s.unmeasured++;
      continue;
    }
    for (const k of ['holds', 'deals', 'reaches', 'heals']) s[k] += u[k];
    for (const k of NEED_TRAITS) s.answered[k] += Number(u.answers[k]) || 0;
  }
  // the first band's holding is binary: having one blocker is the whole need (HOLD_BINARY_BAND)
  if (prtsProfileBand(round) === HOLD_BINARY_BAND) s.holds = Math.min(1, s.holds);
  return s;
}

/**
 * Step 1 of the profile wiring: her fielded board's needs for the coming round, graded. null without a loaded table.
 * { round, band, lanes, need, supply, grade, deficit, traits }:
 *   need     per job: botPrtsUnitProfile.js PRTS_JOB_NEED x the wave's ground lanes (DEFAULT_GROUND_LANES without a
 *            preview); reaches + 1 when the wave flies; holding in the first band is 1 (has a blocker);
 *   grade    per job: prtsNeedGrade(supply, need); holding has a ceiling (UV17): past its need it is 'more' and a
 *            candidate's holding fills nothing;
 *   deficit  per job: need - supply while short, else 0;
 *   traits   per special trait the coming wave has (NEED_TRAITS, UV16): { enemies, answered, grade, deficit } against
 *            botPrtsUnitProfile.js ANSWERED_AT.
 */
export function prtsBoardNeedGrades(m, ps, gd = gdOf(m, ps)) {
  if (!prtsUnitTable(gd)) return null;
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  const band = prtsProfileBand(round);
  const routes = m?.wave ? prtsWaveRoutes(m) : [];
  const ground = routes.filter((l) => !l.fly).length;
  const lanes = ground > 0 ? ground : DEFAULT_GROUND_LANES;
  const present = m?.wave ? prtsWaveTraits(m, round) : {};
  const armour = m?.wave ? prtsWaveArmour(m, gd) : { highDefShare: 0, highResShare: 0 };
  const need = {
    holds: band === HOLD_BINARY_BAND ? 1 : PRTS_JOB_NEED.holds * lanes,
    deals: PRTS_JOB_NEED.deals * lanes,
    reaches: PRTS_JOB_NEED.reaches * lanes + (present.fly > 0 ? 1 : 0),
    heals: PRTS_JOB_NEED.heals * lanes,
  };
  const board = [...(ps.board?.values?.() || [])];
  // alliance step 3a: each fielded unit's deals with the alliance multiplier it receives on this board
  const supply = needSupplyOf(gd, ps, board, round, (p) => allianceDamageMul(m, ps, { gd }, p.id).mul, armour);
  // UV4: the healing need grows by what the planner's first rehearsal of this round saw bleed past her healing
  const bleed = prtsBleedNeed(gd, ps, round);
  const baseHeals = need.heals;
  if (bleed) need.heals += bleed.extra;
  const grade = {};
  const deficit = {};
  for (const k of Object.keys(need)) {
    grade[k] = prtsNeedGrade(supply[k], need[k]);
    deficit[k] = grade[k] === 'short' ? need[k] - supply[k] : 0;
  }
  // the share of the healing deficit only the bleed adds: the base need stays with the healer terms (no double count)
  if (bleed) bleed.deficit = grade.heals === 'short' ? Math.max(0, need.heals - Math.max(supply.heals, baseHeals)) : 0;
  const traits = {};
  for (const k of NEED_TRAITS) {
    if (!(present[k] > 0)) continue;
    const target = k === 'fly' && present[k] >= 4 ? ANSWERED_AT * 1.5 : ANSWERED_AT;
    const answered = supply.answered[k];
    const g = prtsNeedGrade(answered, target);
    traits[k] = {
      enemies: present[k],
      answered,
      target,
      grade: g,
      deficit: g === 'short' ? target - answered : 0,
    };
  }
  return {
    round,
    band,
    lanes,
    need,
    supply,
    grade,
    deficit,
    traits,
    bleed: bleed ? { ...bleed, base: baseHeals } : null,
    armour,
  };
}

// ---- healing need from the first rehearsal (playbook UV4) ----
//
// The planner's first rehearsal of a round (botPrtsPlanner.js planPrtsPrep: the base branch's board, simulated once on
// this round's wave, rounds 6 to the boss round) leaves its healing facts here (prtsNoteBleed): her operators knocked
// out, the damage they took, the healing her units did, the battle's length, the HP of the operators that fell. When
// operators fell, the HP the healing did not return on them is the board's bleeding: per second, over the table's
// reference healing demand (one heals job unit), it is the extra healing need. A reading carries into the next rounds
// at BLEED_DECAY per round, and the lookahead's battle one round on (no extra battle) adds a decayed reading of the next
// round. Each reading is from one battle, totals over the board (not per lane).

/**
 * Per profile table and band: the reference healing demand in HP per second, the median over the band's healer rows of
 * hps / jobs.heals (botPrtsUnitProfile.js prtsUnitJobs: heals = effective healing per second / the support probe's
 * healing demand), rows with a heals score strictly between 0 and 1 (a clamped 1 does not give its demand).
 */
const demandMemo = new WeakMap();

function referenceHealDemand(gd, band) {
  const t = prtsUnitTable(gd);
  if (!t) return 0;
  let memo = demandMemo.get(t);
  if (!memo) {
    memo = new Map();
    demandMemo.set(t, memo);
  }
  if (memo.has(band)) return memo.get(band);
  const ix = Object.fromEntries(t.cols.map((c, i) => [c, i]));
  const ratios = [];
  for (const r of t.table.rows) {
    if (r[ix.band] !== band) continue;
    const heals = Number(r[ix.jobs]?.heals);
    const hps = Number(r[ix.hps]);
    if (heals > 0 && heals < 1 && hps > 0) ratios.push(hps / heals);
  }
  ratios.sort((a, b) => a - b);
  const d = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0;
  memo.set(band, d);
  return d;
}

// Bot tuning (UV4, the carried need; lead's brief 2026-12-20): a healing need read in an earlier round counts at this
// share per round since it was read, so one clean rehearsal does not drop a healer bought for it at once; a reading of
// the next round (the planner's lookahead battle) counts at the same share, one round away.
export const BLEED_DECAY = 0.5;
// Bot tuning: how many rounds back a reading still counts (each one at BLEED_DECAY per round); the readings kept are
// at most this many, so the seat state stays bounded.
export const BLEED_CARRY_ROUNDS = 2;

/** One rehearsal's healing facts (prtsNoteBleed), or null without a battle result. */
function bleedReading(round, sim) {
  const pp = sim?.pp;
  if (!pp || !Number.isInteger(round)) return null;
  const ops = (pp.unitStats || []).filter((u) => u && u.kind === 'op');
  return {
    round,
    deaths: Math.max(0, Number(pp.deaths) || 0),
    taken: ops.reduce((s, u) => s + (Number(u.taken) || 0), 0),
    healed: Math.max(0, Number(pp.healingDone) || 0),
    time: Math.max(0, Number(sim.time) || 0),
    // botPrtsPlanner.js fallenOperatorHp: the HP of the operators that ended knocked out (absent: not measured)
    fallen: Number.isFinite(sim.fallenHp) ? Math.max(0, sim.fallenHp) : null,
  };
}

/**
 * Row UV4: keep the healing facts of the planner's first rehearsal of this round (`sim`: botPrtsPlanner.js
 * simulateBranchCombat's result, its `pp` the BattleResult perPlayer entry) on the seat's PRTS state: operators knocked
 * out (`deaths`), the damage her operators took (unitStats `taken`, operators only), the healing her units did
 * (`healingDone`), the battle's game seconds and the HP of the operators that fell (`fallen`, sim.fallenHp). Cleared
 * when the battle gave no result. The reading it replaces, if of an earlier round and with operators knocked out, is
 * kept in `bleedPast` (at most BLEED_CARRY_ROUNDS, none older than that), which prtsBleedNeed carries forward.
 * `ahead`: `sim` is the lookahead's battle one round on (botPrtsPlanner.js advanceOneRoundAndEvaluate, the base
 * branch), kept as `bleedAhead` of round + 1 (null clears it).
 * @param {any} m @param {any} ps @param {null | { pp?: any, time?: number, fallenHp?: number }} sim
 */
export function prtsNoteBleed(m, ps, sim, { ahead = false } = {}) {
  const st = prtsState(ps);
  const round = Number.isInteger(m?.round) ? m.round : null;
  if (ahead) {
    st.bleedAhead = round == null ? null : bleedReading(round + 1, sim);
    return;
  }
  const prev = st.bleed;
  if (round != null && prev && prev.round < round && prev.deaths > 0) {
    const past = (Array.isArray(st.bleedPast) ? st.bleedPast : []).filter((b) => b && b.round !== prev.round);
    st.bleedPast = [prev, ...past]
      .filter((b) => round - b.round <= BLEED_CARRY_ROUNDS)
      .slice(0, BLEED_CARRY_ROUNDS);
  }
  st.bleed = bleedReading(round, sim);
}

/**
 * The HP per second one reading says her healing did not return: only on the operators that fell (`fallen`, their HP:
 * see botPrtsPlanner.js fallenOperatorHp), never more than the board's damage taken less its healing done. The board
 * total alone (the first version) also counted the HP survivors lost and kept, which overstated the need of a board
 * whose operators mostly stood. A reading without `fallen` (from before it was measured) keeps the board total. 0 when
 * no operator fell.
 */
function bleedRate(b) {
  if (!b || !(b.deaths > 0) || !(b.time > 0)) return 0;
  const board = Math.max(0, b.taken - b.healed);
  const lost = Number.isFinite(b.fallen) ? Math.min(b.fallen, board) : board;
  return lost / b.time;
}

/**
 * The extra healing need of this round in heals job units, or null when there is none: the largest of this round's
 * reading, an earlier reading carried at BLEED_DECAY per round (at most BLEED_CARRY_ROUNDS back) and the lookahead's
 * reading of the next round at BLEED_DECAY. A reading counts only when operators fell (a board whose operators all
 * stood was covered for that wave) and bled (bleedRate). extra = rate / referenceHealDemand(band) × weight.
 * `from`: the round of the reading that set it; `weight`: its share (1 for this round's).
 * @returns {null | { extra: number, deaths: number, uncovered: number, demand: number, from: number, weight: number }}
 */
function prtsBleedNeed(gd, ps, round) {
  const st = ps?.botStrategyState?.prts;
  if (!st) return null;
  const demand = referenceHealDemand(gd, prtsProfileBand(round));
  if (!(demand > 0)) return null;
  const readings = [st.bleed, ...(Array.isArray(st.bleedPast) ? st.bleedPast : [])].map((b) => [b, false]);
  readings.push([st.bleedAhead, true]);
  let best = null;
  for (const [b, ahead] of readings) {
    if (!b || !Number.isInteger(b.round)) continue;
    const gap = round - b.round;
    // the lookahead's reading is of a wave the planner built itself (its own seed): an estimate, never full weight,
    // and of no use once its round has come and gone
    if (ahead ? gap > 0 || gap < -1 : gap < 0 || gap > BLEED_CARRY_ROUNDS) continue;
    const weight = ahead ? BLEED_DECAY : BLEED_DECAY ** gap;
    const uncovered = bleedRate(b);
    const extra = uncovered / demand * weight;
    if (extra > 0 && (!best || extra > best.extra)) {
      best = { extra, deaths: b.deaths, uncovered, demand, from: b.round, weight };
    }
  }
  return best;
}

/**
 * Step 2: what operator `id` gains for the needs of her board (ctx.needs), in buy-score points: per short job of
 * NEED_VALUE_JOBS, NEED_JOB_WORTH x the part of the deficit its job score fills (a score under NEED_EQUAL fills
 * nothing); per unanswered wave trait, TRAIT_ANSWER_WORTH x the share of the gap to ANSWERED_AT its answer fills. Zero
 * for every need that is enough, without a table, without a row (unmeasured), and for a copy of an operator she owns (it
 * goes to a merge or the bench, not to a new place on the board). `fills`: the needs it fills, for the trace and the
 * buy probe's shortlist; `role`: it fills holding or a wave trait (the needs the class blocker / anti-air terms stood for).
 * Its deals (alliance step 3) are its own deals × the alliance multiplier it would receive joining her board plus the
 * deals it switches on for her other units (botPrtsTraits.js enablerDeals), one line against the deals deficit;
 * `deals`: { own, mul, enables, parts } of that reading. Shop cards, merge reward options (prtsOfferPick) and the
 * operators items bring (the spending plan's item lines, unitValue) all reach this through prtsBuyScore.
 * @returns {{ points: number, fills: string[], role: boolean, deals?: object }}
 */
export function prtsNeedGain(m, ps, ctx, id) {
  const none = { points: 0, fills: [], role: false };
  const nd = ctx?.needs;
  if (!nd) return none;
  const gd = ctx.gd;
  if (ctx.owned?.bases?.has(gd.baseIdOf(id))) return none;
  // alliance step 3: its own deals with the multiplier it would receive (3a) plus the other units' deals it switches on
  // (3b), one deals line, so the two together fill at most the deficit (botPrtsTraits.js enabler accounting)
  const mul = allianceDamageMul(m, ps, ctx, id, { joining: true }).mul;
  const u = needUnitOf(gd, id, nd.round, diyOf(ps, id), mul, nd.armour);
  if (!u) return none;
  const enables = enablerDeals(m, ps, ctx, id);
  let points = 0;
  const fills = [];
  for (const k of NEED_VALUE_JOBS) {
    const d = nd.deficit[k];
    const c = k === 'deals' ? u.deals + enables.deals : u[k];
    if (!(d > 0) || c < NEED_EQUAL) continue;
    points += NEED_JOB_WORTH * Math.min(c, d);
    fills.push(k);
  }
  // UV4: healing past the base need, only while the round's first rehearsal bled (prtsBleedNeed; the base need stays
  // with the healer terms)
  const bleedDeficit = nd.bleed?.deficit || 0;
  if (bleedDeficit > 0 && u.heals >= NEED_EQUAL) {
    points += NEED_JOB_WORTH * Math.min(u.heals, bleedDeficit);
    fills.push('heals');
  }
  for (const [k, t] of Object.entries(nd.traits)) {
    const c = Number(u.answers[k]) || 0;
    if (!(t.deficit > 0) || c < NEED_EQUAL) continue;
    const target = t.target || ANSWERED_AT;
    points += TRAIT_ANSWER_WORTH * Math.min(c, t.deficit) / target;
    fills.push(k);
  }
  return {
    points,
    fills,
    role: fills.some((k) => k === 'holds' || NEED_TRAITS.includes(k)),
    deals: { own: u.deals, mul, enables: enables.deals, parts: enables.parts },
  };
}

/**
 * The lineup's share of the needs (only while a need of her fielded board is short): for holding, NEED_JOB_WORTH x the
 * set's holding up to its need (the ceiling, UV17); for each unanswered wave trait, TRAIT_ANSWER_WORTH x the set's answer
 * up to target over target. So a unit bought for a short need is not left on the bench while that need is short; with
 * every need enough this adds nothing. 0 without a table.
 */
function needLineupPoints(ps, ctx, set) {
  const nd = ctx.needs;
  if (!nd) return 0;
  const shortJobs = NEED_LINEUP_JOBS.filter((k) => nd.grade[k] === 'short');
  const shortTraits = Object.keys(nd.traits).filter((k) => nd.traits[k].grade === 'short');
  // the grown need itself (not the fielded board's deficit), so a healer fielded for it is not benched once it covers it
  const bleeding = (nd.bleed?.extra || 0) > 0;
  if (!shortJobs.length && !shortTraits.length && !bleeding) return 0;
  const s = needSupplyOf(ctx.gd, ps, set, nd.round);
  let v = 0;
  for (const k of shortJobs) v += NEED_JOB_WORTH * Math.min(s[k], nd.need[k]);
  for (const k of shortTraits) {
    const target = nd.traits[k].target || ANSWERED_AT;
    v += TRAIT_ANSWER_WORTH * Math.min(s.answered[k], target) / target;
  }
  // UV4: while the first rehearsal bled, the set's healing above the base need up to the grown need (prtsBleedNeed)
  if (bleeding) v += NEED_JOB_WORTH * Math.max(0, Math.min(s.heals, nd.need.heals) - nd.bleed.base);
  return v;
}

function unitStandAloneScore(m, ps, piece, ctx, { ignoreHyperRig = false } = {}) {
  const gd = ctx.gd;
  const rec = gd.chess(piece.id);
  if (!rec) return 0;

  const isBoss = m.round >= gd.bossRound;
  const tier = Math.max(1, Math.min(6, rec.tier || 1));
  let v = TIER_POWER[tier] * (rec.isGolden ? 1.95 : 1);

  if (rec.diyFor) {
    const pb = pieceBonds(gd, piece, m.rules);
    const diyInBond = (ctx.focus && pb.includes(ctx.focus))
      || pb.some((b) => isPrtsSecond(ctx, b))
      || pb.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active);
    if (isBoss) {
      v += rec.isGolden ? (diyInBond ? 44 : 34) : (diyInBond ? 26 : 16);
    } else if (diyInBond) {
      v += rec.isGolden ? 26 : 12;
    }
  }

  const ranged = rangeRec(ps, rec);
  if (!isHealerRec(rec) && rec.attackKind !== 'none') {
    const dps = ctx.model ? effDps(ctx.model, ranged) : (rec.stats?.atk || 0);
    v += Math.min(isBoss ? 45 : 25, dps / 65);
  }

  const items = piece.items || [];
  v += items.length * 6;
  for (const it of items) {
    if (gd.item(it.id)?.canGiveBond) v += 10;
  }

  if (!ignoreHyperRig && m.round < gd.bossRound) {
    const econ = analyzeChessGarrisons(m, ps, rec, ctx.focus, ctx.seconds);
    const engineHits = econ.recurringEngine > 0 || (ctx.focus && engineFor(m, rec, ctx.focus));
    if (engineHits) v += rec.isGolden ? 30 : 18;
    const inFocusOrSecond = (ctx.focus && (rec.bonds || []).includes(ctx.focus))
      || (rec.bonds || []).some((b) => isPrtsSecond(ctx, b));
    if (isMultiplierUnit(gd, rec) && (rec.isGolden || inFocusOrSecond)) v += 10;
    if (m.round <= 12) {
      v += Math.min(24, econ.estLayersPerRound * 0.6) + Math.min(14, econ.estGoldPerRound * 4);
    }
    // row 8d: the re-trigger engine's pieces (the operator her sources fire, the re-trigger operators) are fielded
    v += engineLineupPoints(m, ps, ctx, piece);
  }

  if (rec.attackKind === 'none' && !isHealerRec(rec)) v -= 8;
  if (ctx.fly > 0 && hitsFlyRec(rec)) v += 6;
  return v;
}

/**
 * Her lineup score of a set of pieces (the score prtsChooseLineup climbs by), for a lineup candidate built elsewhere
 * (botPrtsPlacement.js buildOneShortLineup, playbook RH4).
 * @param {any} m @param {any} ps @param {any[]} set @param {any} [ctx]
 */
export function prtsLineupScore(m, ps, set, ctx = buildContext(m, ps)) {
  return lineupScore(m, ps, set, ctx);
}

function hasUnreachedBondMilestone(gd, ps, bondId) {
  const rec = typeof gd?.bond === 'function' ? gd.bond(bondId) : gd?.bonds?.[bondId];
  const milestones = Array.isArray(rec?.layerMilestones) ? rec.layerMilestones : [];
  const curLayers = ps?.layers?.[bondId] || 0;
  return milestones.some((ms) => curLayers < (ms?.layer ?? Infinity));
}

function computeConverterPieceBonus(gd, ps, piece, rec, bonds, round, isDupNonGolden = false) {
  if (!bonds || !(round >= 8 || (ps.round?.gainedChess || 0) > 0 || (ps.round?.spent || 0) > 0)) return 0;
  const uncappedActive = converterTargetBonds(gd, rec)
    .filter((b) => !!bonds?.[b]?.active && (ps?.layers?.[b] ?? bonds?.[b]?.layers ?? 0) < BOND_LAYER_CAP);
  if (!uncappedActive.length) return 0;
  const goldMul = gd.isGolden(piece.id) ? 2 : 1;
  const estStacks = estimateConverterStacks(gd, ps, rec);
  let gainSum = 0;
  for (const b of uncappedActive) {
    const room = Math.max(0, BOND_LAYER_CAP - (ps?.layers?.[b] ?? bonds?.[b]?.layers ?? 0));
    gainSum += Math.min(room, estStacks);
  }
  const val = 65 * uncappedActive.length * goldMul + Math.min(480, gainSum * 1.25);
  return isDupNonGolden ? val * 0.6 : val;
}

function estimateConverterStacks(gd, ps, rec) {
  let estStacks = 0;
  for (const gid of rec?.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (!g) continue;
    if (g.effectKey === 'SERVER_ADD_BOND_METHOD' && g.bbStr?.add_method === 'round_gain_char') {
      estStacks += (ps?.round?.gainedChess || 0) * Math.max(1, Number(g.bb?.multi ?? 1));
    } else if (g.effectKey === 'SERVER_ADD_BOND_ROUND_COIN_COST') {
      const per = Math.max(1, Number(g.bb?.count ?? 3));
      estStacks += Math.floor((ps?.round?.spent || 0) / per) * Math.max(1, Number(g.bb?.layer ?? 1));
    }
  }
  return estStacks;
}

/**
 * On the final round (isLastMatchRound), compute how many prep-end copyFront copiers (0, 1, or 2)
 * still deliver meaningful marginal stacks before hitting BOND_LAYER_CAP.
 * Non-final rounds preserve the existing 2-copier policy.
 */
export function neededPrepEndCopiersOnFinalRound(m, ps, gd, pieces, bonds = null) {
  if (!isLastMatchRound(m, gd)) {
    return { needed: 2, marginalByCopy: [Infinity, Infinity] };
  }
  let bestGain1 = 0;
  let bestGain2 = 0;
  for (const p of pieces || []) {
    if (!p || p.kind !== 'chess') continue;
    const rec = typeof gd?.chess === 'function' ? gd.chess(p.id) : null;
    if (!rec || !classifyEngineRole(gd, rec).isConverter) continue;
    const estStacks = estimateConverterStacks(gd, ps, rec);
    if (estStacks <= 0) continue;
    const targets = converterTargetBonds(gd, rec).filter((b) => {
      if (!isBondActivatable(m, gd, ps, b)) return false;
      if (bonds && !bonds[b]?.active) return false;
      const layer = ps?.layers?.[b] ?? bonds?.[b]?.layers ?? 0;
      return layer < BOND_LAYER_CAP;
    });
    if (!targets.length) continue;
    let gain1 = 0;
    let gain2 = 0;
    for (const b of targets) {
      const room = Math.max(0, BOND_LAYER_CAP - (ps?.layers?.[b] ?? bonds?.[b]?.layers ?? 0));
      const base = Math.min(room, estStacks);
      const after1 = Math.min(room, estStacks * 2);
      const after2 = Math.min(room, estStacks * 3);
      gain1 += Math.max(0, after1 - base);
      gain2 += Math.max(0, after2 - after1);
    }
    if (gain1 > bestGain1) bestGain1 = gain1;
    if (gain2 > bestGain2) bestGain2 = gain2;
  }
  const needed = (bestGain1 >= 40 ? 1 : 0) + (bestGain2 >= 40 ? 1 : 0);
  return { needed, marginalByCopy: [bestGain1, bestGain2] };
}

function buildHyperEngineFieldInfo(gd, pieces, ps = null, bonds = null, round = 0, { bossPrepEndOnly = false } = {}) {
  const table = retriggerTable(gd);
  const retriggerBases = new Set(table.operators.map((s) => gd.baseIdOf(s.chessId)));
  const prepStartTriggerBases = new Set(
    table.operators
      .filter((s) => s.when === 'prepStart' && !retriggerBases.has(gd.baseIdOf(s.chessId)))
      .map((s) => gd.baseIdOf(s.chessId)),
  );
  const obtainBases = new Set(table.obtain.map((id) => gd.baseIdOf(id)));
  const copyOps = copyFrontOperators(gd);
  const copyStartBases = new Set(copyOps.prepStart);
  const copyEndBases = new Set(copyOps.prepEnd);

  let hasObtain = false;
  let hasPrepStartTrigger = false;
  let hasInBoardPrepEndPrinter = false;
  let bestPrepEndCopyBonus = 0;
  for (const p of pieces) {
    if (!p || p.kind !== 'chess') continue;
    const base = gd.baseIdOf(p.id);
    if (!bossPrepEndOnly) {
      if (obtainBases.has(base)) hasObtain = true;
      if (prepStartTriggerBases.has(base)) hasPrepStartTrigger = true;
    }
    const rec = typeof gd.chess === 'function' ? gd.chess(p.id) : null;
    if (
      !bossPrepEndOnly
      && rec
      && !retriggerBases.has(base)
      && traitsOf(gd, rec).some((t) => t.event === 'prepStart' && t.kind !== 'none' && t.rule !== 'copyFront')
    ) {
      hasPrepStartTrigger = true;
    }
    let pieceCopyVal = 0;
    if (rec && classifyEngineRole(gd, rec).isConverter) {
      pieceCopyVal = Math.max(
        pieceCopyVal,
        computeConverterPieceBonus(gd, ps || {}, p, rec, bonds, round, false),
      );
      if (!bonds) hasInBoardPrepEndPrinter = true;
    }
    if (
      !bossPrepEndOnly
      && rec
      && traitsOf(gd, rec).some(
        (t) => t.kind === 'stacks'
          && t.event === 'prepEnd'
          && t.counter === 'obtained'
          && t.inBoard
          && (!ps || (t.bonds || []).some((b) => !!ps.bonds?.[b]?.active && hasUnreachedBondMilestone(gd, ps, b))),
      )
    ) {
      const goldMul = gd.isGolden(p.id) ? 2 : 1;
      const gained = ps?.round?.gainedChess || 0;
      pieceCopyVal = Math.max(pieceCopyVal, 120 + Math.min(140, gained * goldMul * 2));
      hasInBoardPrepEndPrinter = true;
    }
    if (pieceCopyVal > 0) {
      hasInBoardPrepEndPrinter = true;
      if (pieceCopyVal > bestPrepEndCopyBonus) bestPrepEndCopyBonus = pieceCopyVal;
    }
  }
  return {
    retriggerBases,
    copyStartBases,
    copyEndBases,
    hasObtain,
    hasPrepStartTrigger,
    hasInBoardPrepEndPrinter,
    bestPrepEndCopyBonus,
  };
}

function hyperEnginePieceBonus(
  gd,
  ps,
  piece,
  info,
  bonds = null,
  round = 0,
  {
    isDupNonGolden = false,
    bossPrepEndOnly = false,
    engineTargetUid = null,
    isFinalRound = false,
    copyFinRank = 0,
    copierPlan = null,
  } = {},
) {
  const rec = typeof gd.chess === 'function' ? gd.chess(piece.id) : null;
  if (!rec) return 0;
  let bonus = 0;
  const tag = classifyEngineRole(gd, rec);
  const base = gd.baseIdOf(piece.id);
  if (bossPrepEndOnly) {
    if (tag.isConverter) {
      bonus += computeConverterPieceBonus(gd, ps, piece, rec, bonds, round, isDupNonGolden);
    }
    if (info.copyEndBases.has(base) && info.hasInBoardPrepEndPrinter) {
      if (isFinalRound && copierPlan) {
        const marginal = copyFinRank < 2 ? (copierPlan.marginalByCopy[copyFinRank] || 0) : 0;
        bonus += marginal >= 40 ? Math.min(480, 35 + marginal * 1.1) : 0;
      } else {
        bonus += 90 + Math.min(120, (info.bestPrepEndCopyBonus || 0) * 0.4);
      }
    }
    return bonus;
  }
  if (engineTargetUid != null && piece.uid === engineTargetUid) {
    bonus += 90;
  }
  const isUnreachedPrinter = traitsOf(gd, rec).some(
    (t) => t.kind === 'stacks'
      && t.event === 'prepEnd'
      && t.counter === 'obtained'
      && t.inBoard
      && (t.bonds || []).some((b) => !!ps.bonds?.[b]?.active && hasUnreachedBondMilestone(gd, ps, b)),
  );
  if (isUnreachedPrinter) bonus += 120;
  const isCappedDeckRoundGainPrinter = tag.isEnginePrinter
    && !tag.isConverter
    && tag.isPrepFin
    && tag.targetEngineBonds.length > 0
    && tag.targetEngineBonds.every(
      (b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && !hasUnreachedBondMilestone(gd, ps, b),
    );
  if (isCappedDeckRoundGainPrinter && hasUnlockedEngine(null, ps, gd)) {
    const yieldSlot = info.hasInBoardPrepEndPrinter || info.bestPrepEndCopyBonus > 0;
    bonus -= yieldSlot ? 90 : 45;
  }
  if (tag.isConverter) {
    bonus += computeConverterPieceBonus(gd, ps, piece, rec, bonds, round, isDupNonGolden);
  }
  if (info.copyEndBases.has(base) && info.hasInBoardPrepEndPrinter) {
    bonus += 90;
  } else if (
    (info.retriggerBases.has(base) && info.hasObtain)
    || (info.copyStartBases.has(base) && info.hasPrepStartTrigger)
  ) {
    bonus += 90;
  }
  return bonus;
}

function lineupScore(m, ps, set, ctx, handSlots = countFree(ps.hand), standalone = null, { ignoreHyperRig = false } = {}) {
  const gd = ctx.gd;
  const isBoss = !m.wave && m.round >= gd.bossRound;
  const board = new Map();
  set.forEach((p, idx) => board.set(`x${idx}`, p));
  const inSet = new Set(set.map((p) => p.uid));
  const withdrawn = [...ps.board.values()].filter((p) => p.kind === 'chess' && !inSet.has(p.uid)).slice(0, handSlots);
  const hand = [...ps.hand.filter((p) => p && !inSet.has(p.uid)), ...withdrawn];
  const bonds = computeBonds(gd, { board, hand, layers: ps.layers, bondCountBonus: ps.bondCountBonus });

  const hyperFarm = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps);
  const visiL = ps.layers?.visiShip || 0;
  const invL = ps.layers?.investShip || 0;
  const visiBlocked = isBondBlocked(m, gd, 'visiShip');
  const investBlocked = isBondBlocked(m, gd, 'investShip');

  let v = 0;
  const seenBoardBases = new Set();
  for (const p of set) {
    v += ignoreHyperRig
      ? unitStandAloneScore(m, ps, p, ctx, { ignoreHyperRig: true })
      : (standalone?.get(p.uid) ?? unitStandAloneScore(m, ps, p, ctx));
    const b = gd.baseIdOf(p.id);
    if (!gd.isGolden(p.id) && seenBoardBases.has(b)) {
      const dupRole = classifyEngineRole(gd, gd.chess(p.id));
      const dupEngineSupport = !ignoreHyperRig && (dupRole.isRetrigger || dupRole.isCopyPrepFin);
      if (isBoss || m.round > 12) {
        if (!dupEngineSupport && !(!ignoreHyperRig && hyperFarm && !visiBlocked && visiL < 150 && b === EXECUTOR_ALTER_BASE && m.round === 13)) {
          v -= 18;
        }
      } else {
        const dupEcon = analyzeChessGarrisons(m, ps, gd.chess(p.id), ctx.focus, ctx.seconds);
        const keepDup = dupEngineSupport
          || ((gd.tierOf(p.id) || 1) >= 5 && dupEcon.estLayersPerRound >= 20)
          || dupEcon.estGoldPerRound >= 3
          || (!ignoreHyperRig && hyperFarm && !visiBlocked && visiL < 150 && b === EXECUTOR_ALTER_BASE);
        if (!keepDup) v -= 18;
      }
    }
    seenBoardBases.add(b);
  }

  const offPlanActive = m.round >= 5 && !!ctx.focus;
  for (const [id, b] of Object.entries(bonds)) {
    const bond = gd.bond(id);
    if (!bond) continue;
    const th = Array.isArray(bond.thresholds) && bond.thresholds.length ? bond.thresholds : [];
    const top = th.length ? th[th.length - 1] : 3;
    const chosen = id === ctx.focus || isPrtsSecond(ctx, id);

    if (id === ctx.focus) {
      v += 14 * Math.min(b.count || 0, top);
    }
    if (!b.tier) continue;

    v += b.tier * (bond.isCore ? 34 : 16) * (offPlanActive && !chosen ? SPLASH_LINEUP_TIER_SCALE : 1);
    if (isBoss) {
      const lyr = b.layers || 0;
      v += Math.min(400, lyr * 0.90) + Math.max(0, lyr - 444) * 0.45;
    } else {
      v += Math.min(400, (b.layers || 0) * 0.45);
    }
    if (id === ctx.focus) v += 14;
    if (bond.isCore && b.tier >= 2) {
      const lyr = b.layers || 0;
      if (!offPlanActive || chosen || lyr >= SPLASH_INVESTED_LAYERS) {
        v += (id === ctx.focus || lyr >= 60) ? 140 : (lyr >= 25 ? 80 : 28);
      }
    }
    if (bond.isCore && b.tier >= 3 && (!offPlanActive || chosen || (b.layers || 0) >= SPLASH_INVESTED_LAYERS)) v += 40;
    if (bond.isCore && th.length && b.tier === th.length && top > ps.deployCap && ((b.layers || 0) >= 120 || isBoss)) {
      v += 45;
    }
  }

  if (ps.bandId === 'band_bldsk' && m.round < gd.bossRound) {
    const tiers = new Set(set.map((p) => gd.tierOf(p.id) || 1));
    v += tiers.size * 5;
  }

  let blockers = 0;
  let air = 0;
  let healers = 0;
  let pureHealers = 0;
  let sustain = 0;
  let exCount = 0;
  let hasCiv = false;
  let mtnCount = 0;
  let hasInes = false;
  let hasSantalla = false;
  let hasSilence = false;
  let hasBagpipe = false;
  let sariaCount = 0;
  let hasDusk = false;
  let hasAstgenne = false;
  let hasVina = false;
  let hasGoldenSilence = false;
  for (const p of set) {
    const rec = gd.chess(p.id);
    const b = gd.baseIdOf(p.id);
    if (isBlockerRec(rec)) blockers++;
    const realAa = ctx.needs ? isRealAntiAir(gd, rec, p.id, m.round, diyOf(ps, p.id)) : hitsFlyRec(rec);
    if (realAa) air++;
    if (isHealerRec(rec)) {
      healers++;
      if (!isUtilityHealerRec(rec)) pureHealers++;
    }
    if (isTeamSustainRec(rec)) sustain++;
    if (b === EXECUTOR_ALTER_BASE) exCount++;
    else if (b === CIVILIGHT_BASE) hasCiv = true;
    else if (b === MOUNTAIN_BASE) mtnCount++;
    else if (b === INES_BASE) hasInes = true;
    else if (b === SANTALLA_BASE) hasSantalla = true;
    else if (b === SILENCE_BASE) {
      hasSilence = true;
      if (gd.isGolden(p.id)) hasGoldenSilence = true;
    } else if (b === BAGPIPE_BASE) hasBagpipe = true;
    else if (b === SARIA_BASE) sariaCount++;
    else if (b === DUSK_BASE) hasDusk = true;
    else if (b === ASTGENNE_BASE) hasAstgenne = true;
    else if (b === VINA_BASE) hasVina = true;
  }

  let legacyRigBonus = 0;
  let genericRigBonus = 0;
  if (!ignoreHyperRig && hyperFarm) {
    const visiAct = !!bonds.visiShip?.active;
    const invAct = !!bonds.investShip?.active;
    const miraAct = !!bonds.miraShip?.active;
    const astAct = !!bonds.arcaneShip?.active || !!bonds.skillfulShip?.active;
    const duskAct = !!bonds.yanShip?.active || !!bonds.arcaneShip?.active;
    const duckLobby = hasDuckLordLobby(m, ctx.gd) && m.round >= 5;
    const aliveMates = (m.order || []).filter((p) => p && p.alive !== false);
    const avgLp = aliveMates.length
      ? aliveMates.reduce((s, p) => s + (p.lp ?? 0), 0) / aliveMates.length
      : (ps.lp ?? 0);
    const keepMulti = prtsDesignatedPolicy(m, ps).keepsMultipliersWhenTeamLow(m, ps);
    const unlocked = hasUnlockedEngine(m, ps, gd);
    const multiMinLp = unlocked ? HYPER_UNLOCKED_MIN_LP : 12;
    const safeToFarm = !duckLobby
      && (keepMulti ? (ps.lp ?? 0) >= multiMinLp : ((ps.lp ?? 0) >= 20 && (m.isSolo || avgLp >= 18)));
    const visiPrimary = !visiBlocked && visiAct && visiL < 150;
    const invPrimary = !investBlocked && invAct && invL < 100;
    const miraPrimary = !isBondBlocked(m, gd, 'miraShip') && miraAct && (ps.layers?.miraShip || 0) < 100;

    if (!safeToFarm) {
      if (visiPrimary && exCount >= 1) legacyRigBonus += 45;
      if (invPrimary && mtnCount > 0) legacyRigBonus += 45;
      if (visiPrimary && hasSantalla) legacyRigBonus += 30;
    } else {
      if (visiPrimary) {
        if (exCount >= 1) legacyRigBonus += 70;
        if (exCount >= 2) legacyRigBonus += 45;
        if (hasCiv && exCount >= 1) legacyRigBonus += 45;
        if (hasSantalla) legacyRigBonus += 50;
        if (hasInes) legacyRigBonus += 35;
        if (hasBagpipe) legacyRigBonus += 20;
        if (hasSilence && (m.round <= 9 || hasGoldenSilence)) legacyRigBonus += 15;
      }
      if (invPrimary && mtnCount > 0) {
        legacyRigBonus += 70;
        if (mtnCount >= 2) legacyRigBonus += 55;
      }
      if (miraPrimary && hasVina) legacyRigBonus += 40;
      const anyEngineAct = invAct || visiAct || miraAct;
      if (m.round >= 9 && astAct && anyEngineAct && hasAstgenne) legacyRigBonus += 45;
      if (m.round >= 8 && duskAct && anyEngineAct && hasDusk) legacyRigBonus += 40;
      const hasAnyActiveConverter = set.some((p) => {
        const rec = gd.chess(p.id);
        return !!rec && classifyEngineRole(gd, rec).isConverter
          && converterTargetBonds(gd, rec).some((b) => !!bonds[b]?.active);
      });
      const hasActivePrepFinPrinter = (mtnCount > 0 && invPrimary)
        || ((hasSantalla || hasInes) && visiPrimary)
        || (hasDusk && m.round >= 8 && duskAct && anyEngineAct)
        || (hasAstgenne && m.round >= 9 && astAct && anyEngineAct)
        || (hasAnyActiveConverter && m.round >= 8);
      if (sariaCount > 0 && hasActivePrepFinPrinter) {
        legacyRigBonus += 40;
        if (sariaCount >= 2) legacyRigBonus += 35;
      }
    }
  }

  const bossPrepEndRig = !ignoreHyperRig
    && m.round >= gd.bossRound
    && prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperPrepEndRigActive(m, ps);
  if (
    !ignoreHyperRig
    && m.round < gd.bossRound
    && prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps)
  ) {
    const info = buildHyperEngineFieldInfo(gd, set, ps, bonds, m.round);
    const engSt = prtsEngineState(m, ps, ctx);
    const engineTargetUid = engSt.active && !engSt.lpDanger ? (engSt.engine?.uid ?? null) : null;
    const seenConvBases = new Set();
    for (const p of set) {
      const rec = gd.chess(p.id);
      const base = gd.baseIdOf(p.id);
      const isConv = !!rec && classifyEngineRole(gd, rec).isConverter;
      const isDupNonGolden = isConv && !gd.isGolden(p.id) && seenConvBases.has(base);
      genericRigBonus += hyperEnginePieceBonus(gd, ps, p, info, bonds, m.round, { isDupNonGolden, engineTargetUid });
      if (isConv) seenConvBases.add(base);
    }
  } else if (bossPrepEndRig) {
    const isFinalRound = isLastMatchRound(m, gd);
    const info = buildHyperEngineFieldInfo(gd, set, ps, bonds, m.round, { bossPrepEndOnly: true });
    const copierPlan = isFinalRound ? neededPrepEndCopiersOnFinalRound(m, ps, gd, set, bonds) : null;
    const seenConvBases = new Set();
    let copyFinRank = 0;
    for (const p of set) {
      const rec = gd.chess(p.id);
      const base = gd.baseIdOf(p.id);
      const roleTag = rec ? classifyEngineRole(gd, rec) : null;
      const isConv = !!roleTag?.isConverter;
      const isDupNonGolden = isConv && !gd.isGolden(p.id) && seenConvBases.has(base);
      const rank = roleTag?.isCopyPrepFin ? copyFinRank : 0;
      genericRigBonus += hyperEnginePieceBonus(gd, ps, p, info, bonds, m.round, {
        isDupNonGolden,
        bossPrepEndOnly: true,
        isFinalRound,
        copyFinRank: rank,
        copierPlan,
      });
      if (isConv) seenConvBases.add(base);
      if (roleTag?.isCopyPrepFin) copyFinRank++;
    }
  }
  // Avoid double-counting legacy hyperFarm rig points on top of generic hyperEnginePieceBonus.
  v += Math.max(legacyRigBonus, genericRigBonus);

  if (!isBoss) {
    const duckLobby = hasDuckLordLobby(m, ctx.gd) && m.round >= 5;
    const minBlockers = duckLobby ? 2 : Math.min(2, ctx.roles.blockers);
    v -= Math.max(0, minBlockers - blockers) * (duckLobby ? 26 : 18);
    if (duckLobby) {
      let revealers = 0;
      for (const p of set) {
        if (recRevealsStealth(gd.chess(p.id))) revealers++;
      }
      v += Math.min(2, revealers) * 14;
    }
    if (ctx.fly > 0 && ctx.roles.antiAir > 0) {
      if (air === 0) v -= 22;
      else if (air < 2 && ctx.roles.antiAir >= 2) v -= 10;
      else if (ctx.fly >= 4 && air < 3 && ctx.roles.antiAir >= 3) v -= 6;
    }
  }

  if (!ctx.hasTeamMedic && (!isBoss || m.bossId === 'boss_2')) {
    const isInfection = Object.values(m.stage?.tiles || {}).some(
      (t) => t?.special === 'infection' || t?.tileKey === 'tile_infection',
    );
    const needSustain = sustainNeedOf(m, ps).wantCount;
    if (m.round >= (isInfection ? 3 : 4)) {
      v += Math.min(sustain, 1) * (isInfection ? 32 : 26);
      if (needSustain >= 2 && sustain >= 2) v += 18;
    }
    v -= Math.max(0, pureHealers - Math.max(2, needSustain)) * 12;
  } else {
    v += Math.min(healers, 1) * 4;
    v -= Math.max(0, pureHealers - 1) * 10;
  }

  // the board's short needs (profile table): a unit bought for one is not left on the bench while it is short
  v += needLineupPoints(ps, ctx, set);

  if (offPlanActive) {
    const needBlockers = isBoss ? 0 : (hasDuckLordLobby(m, ctx.gd) ? 2 : Math.min(2, ctx.roles.blockers));
    const locked = saleLockedUids(m, ps);
    for (const p of set) {
      if (!servesChosenOrNeeded(m, ps, ctx, p, { blockers, needBlockers, air, locked })) {
        v -= OFF_PLAN_SLOT_COST;
      }
    }
  }

  return v;
}

function climbLineup(m, ps, ctx, set0, bench0, standalone = null, maxIter = 4, { ignoreHyperRig = false } = {}) {
  let set = set0.slice();
  let bench = bench0.slice();
  const handFree = countFree(ps.hand);
  const scoreOpts = { ignoreHyperRig };
  let score = lineupScore(m, ps, set, ctx, handFree, standalone, scoreOpts);
  const sig = (p) => `${p.id}|${(p.items || []).map((it) => it.id).sort().join('+')}`;

  for (let iter = 0; iter < maxIter && bench.length; iter++) {
    let best = null;
    const tried = new Set();
    for (let j = 0; j < bench.length; j++) {
      const sj = sig(bench[j]);
      if (tried.has(sj)) continue;
      tried.add(sj);
      for (let i = 0; i < set.length; i++) {
        if (sig(set[i]) === sj) continue;
        const trial = set.slice();
        trial[i] = bench[j];
        const s = lineupScore(m, ps, trial, ctx, handFree, standalone, scoreOpts);
        if (s > score + 0.5 && (!best || s > best.s || (s === best.s && (i < best.i || (i === best.i && j < best.j))))) {
          best = { i, j, s };
        }
      }
    }
    if (!best) break;
    const displaced = set[best.i];
    set[best.i] = bench[best.j];
    bench[best.j] = displaced;
    score = best.s;
  }
  return { set, bench, score };
}

// Board replacement (R7-R13 study of 160 PRTS games: in 39-79 % of seat-rounds from R9 a tier >= 4 operator, half of
// them merge-reward picks, sat on the bench while a tier 1-2 unit stayed deployed). A bench operator of tier >= 3 whose
// base is not deployed takes the place of a deployed tier 1-2 unit or tier 1 elite when the human-trained NNUE value
// head (botPrtsNnue.js) rates the swapped board higher on value and on the hard-clear head, unless the low unit carries
// items, prints layers or gold from the board, holds an Investor / hyper-rig role, or the swap lowers the focus, the
// second or a tier >= 2 bond (the Elite alliance only as the focus or the second), or the blocker / anti-air / sustain
// counts.
const PROMOTE_MAX_SWAPS = 3;
// The Elite alliance (绝技): it counts the elite operators on the board, so merging brings it and no unit is fielded
// for it. [src: data/bonds.json suntShip: bondId, thresholds [2, 5], countMode BOARD_ALL_CHESS; built by
// tools/build-data.mjs buildBonds from the official activity table's bondInfoDict]
const ELITE_BOND = 'suntShip';
const HYPER_RIG_BASES = Object.freeze(new Set([
  EXECUTOR_ALTER_BASE, CIVILIGHT_BASE, MOUNTAIN_BASE, SANTALLA_BASE, INES_BASE, VINA_BASE,
  DUSK_BASE, ASTGENNE_BASE, SARIA_BASE, SWIRE_ALTER_BASE, BAGPIPE_BASE, SILENCE_BASE,
]));

/** Tier used for the replacement gap: an elite counts one tier above its own. */
function promotionTier(gd, piece) {
  return (gd.tierOf(piece.id) || 1) + (gd.isGolden(piece.id) ? 1 : 0);
}

/** Why a deployed piece may not be replaced (a short reason), or null for a tier 1-2 unit / tier 1 elite that may. */
function lowUnitBlock(m, ps, ctx, piece, keepUids, hyperFarm) {
  const gd = ctx.gd;
  const rec = gd.chess(piece.id);
  if (!rec) return 'no record';
  if (rec.diyFor) return 'custom operator';
  if ((piece.items || []).length > 0) return 'items';
  if (keepUids.has(piece.uid)) return 'investor keep';
  if (promotionTier(gd, piece) > 2) return 'tier';
  if (hyperFarm && HYPER_RIG_BASES.has(gd.baseIdOf(piece.id))) return 'hyper rig';
  const econ = analyzeChessGarrisons(m, ps, rec, ctx.focus, ctx.seconds);
  const printsOnBoard = !econ.benchPassive && (econ.estLayersPerRound > 0 || econ.estGoldPerRound > 0 || econ.isPosMultiplier);
  return printsOnBoard ? 'board printer' : null;
}

/** A deployed tier 1-2 unit (or tier 1 elite) that only fills a slot: no items, no board engine, no protected role. */
function isReplaceableLowUnit(m, ps, ctx, piece, keepUids, hyperFarm) {
  return lowUnitBlock(m, ps, ctx, piece, keepUids, hyperFarm) === null;
}

/** Bond tiers of a candidate deployed set (unchosen pieces count as hand, as in lineupScore). */
function bondsOfSet(gd, ps, set) {
  const board = new Map();
  set.forEach((p, idx) => board.set(`x${idx}`, p));
  return computeBonds(gd, { board, hand: ps.hand.filter(Boolean), layers: ps.layers, bondCountBonus: ps.bondCountBonus });
}

/**
 * Bonds a swap must not weaken, as bond id -> the tier to keep: the focus, the second and every bond already past its
 * first threshold. The Elite alliance (ELITE_BOND) is guarded only as the focus or the second: its higher tier comes
 * from the elites the seat happens to field, and no better unit is kept on the bench for it.
 */
export function protectedBondTiers(ctx, bonds) {
  const out = new Map();
  for (const [id, b] of Object.entries(bonds)) {
    if (!b?.tier) continue;
    const named = id === ctx.focus || isPrtsSecond(ctx, id);
    const pastFirstTier = b.tier >= 2 && id !== ELITE_BOND;
    if (named || pastFirstTier) {
      out.set(id, b.tier);
    }
  }
  return out;
}

/** The first blocker / anti-air / sustain count the trial set no longer meets ({ role, from, to }), else null. */
function lineupRoleDrop(gd, ctx, before, after) {
  const count = (set, fn) => set.filter((p) => fn(gd.chess(p.id))).length;
  const roleChecks = [
    ['blocker', isBlockerRec, Math.min(2, ctx.roles.blockers)],
    ['anti-air', hitsFlyRec, ctx.fly > 0 ? 1 : 0],
    ['sustain', isTeamSustainRec, ctx.hasTeamMedic ? 0 : 1],
  ];
  for (const [role, fn, need] of roleChecks) {
    const from = count(before, fn);
    const to = count(after, fn);
    if (to < Math.min(need, from)) return { role, from, to };
  }
  return null;
}

/** True when the trial set still meets the blocker / anti-air / sustain counts the current set meets. */
function keepsLineupRoles(gd, ctx, before, after) {
  return lineupRoleDrop(gd, ctx, before, after) === null;
}

// ---- opt-in trace of promoteHigherTierUnits (botPrtsTrace.js; runs only while a tool traces the match) ----

/** Active bonds of a set as [id, members, tier]. */
function traceActiveBonds(bonds) {
  return Object.entries(bonds)
    .filter(([, b]) => b?.tier > 0)
    .map(([id, b]) => [id, b.count ?? 0, b.tier]);
}

/** The header of one traced promoteHigherTierUnits call: the seat, its board and its bonds before any swap. */
function startPromoteTrace(m, ps, ctx, best, call) {
  const gd = ctx.gd;
  const detail = call !== 'shop';
  const st = prtsState(ps);
  const head = {
    k: 'promote',
    r: m.round,
    s: ps.seat,
    call,
    band: ps.bandId ?? null,
    role: effectivePrtsRole(m, ps, { rawRole: st.role }),
    lv: ps.shop?.level ?? null,
    lp: ps.lp ?? null,
    focus: ctx.focus ?? null,
    second: ctx.second ?? null,
    seconds: prtsSecondList(ctx),
  };
  if (!detail) return { ...head, set: best.set.map((p) => p.uid), bench: best.bench.map((p) => p.uid), it: [] };
  return {
    ...head,
    set: best.set.map(tracePiece),
    bench: best.bench.filter((p) => p?.kind === 'chess').map(tracePiece),
    bonds: traceActiveBonds(bondsOfSet(gd, ps, best.set)),
    it: [],
  };
}

/** One candidate pair with every check's numbers; `res` is the check that decides it in the rule's own order. */
function tracePromotePair(m, ps, ctx, ins) {
  const { set, i, h, low, baseVal, guard, before } = ins;
  const gd = ctx.gd;
  const trial = set.slice();
  trial[i] = h;
  const val = nnueScoreBoard(m, ps, trial);
  const after = bondsOfSet(gd, ps, trial);
  const role = lineupRoleDrop(gd, ctx, set, trial);
  const drops = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[id]?.tier || 0;
    const to = after[id]?.tier || 0;
    if (from !== to) drops.push([id, from, to]);
  }
  const guardHit = [...guard].find(([id, tier]) => (after[id]?.tier || 0) < tier);
  const gain = val.value - baseVal.value;
  let res = 'ok';
  if ((gd.tierOf(h.id) || 1) <= promotionTier(gd, low)) res = 'tier';
  else if (role) res = 'role';
  else if (gain <= 0 || val.hcWinLogit < baseVal.hcWinLogit) res = 'eval';
  else if (guardHit) res = 'bond';
  const pair = { h: h.uid, l: low.uid, res, v: traceNum(val.value), hc: traceNum(val.hcWinLogit), gain: traceNum(gain) };
  if (role) pair.role = role;
  if (drops.length) pair.bonds = drops;
  if (guardHit) pair.guard = guardHit[0];
  return pair;
}

/** One swap round of a traced lineup / audit call: the evaluator's view of the board, the low / high units, every pair. */
function tracePromoteRound(m, ps, ctx, tr, ins) {
  const { set, bench, baseVal, guard, keepUids, hyperFarm, onBoard } = ins;
  const gd = ctx.gd;
  const lows = set
    .filter((p) => gd.chess(p.id) && promotionTier(gd, p) <= 2)
    .map((p) => ({ uid: p.uid, block: lowUnitBlock(m, ps, ctx, p, keepUids, hyperFarm) }));
  const highs = bench
    .filter((p) => p?.kind === 'chess' && gd.chess(p.id) && (gd.tierOf(p.id) || 1) >= 3)
    .map((p) => (onBoard.has(gd.baseIdOf(p.id)) ? { uid: p.uid, block: 'same base deployed' } : { uid: p.uid }));
  const round = { v: traceNum(baseVal.value), hc: traceNum(baseVal.hcWinLogit), lows, highs, pairs: [], pick: null };
  const before = bondsOfSet(gd, ps, set);
  const benchByUid = new Map(bench.map((p) => [p.uid, p]));
  for (const hi of highs) {
    if (hi.block) continue;
    for (const lo of lows) {
      if (lo.block) continue;
      const i = set.findIndex((p) => p.uid === lo.uid);
      const pair = tracePromotePair(m, ps, ctx, { set, i, h: benchByUid.get(hi.uid), low: set[i], baseVal, guard, before });
      round.pairs.push(pair);
    }
  }
  tr.it.push(round);
  return round;
}

/** One swap round of a traced shop-loop call: how many high / low units the rule itself found, and its pick. */
function traceShopRound(tr, highs, lows) {
  const round = { highs: highs.length, lows: lows.length, pick: null };
  tr.it.push(round);
  return round;
}

/** Pushes a traced call; a repeated identical 'shop' call of the same seat and round only counts up the last entry. */
function finishPromoteTrace(trace, tr, set, swaps, skip = null) {
  tr.out = set.map((p) => p.uid);
  tr.swaps = swaps;
  if (skip) tr.skip = skip;
  if (tr.call === 'shop') {
    const key = JSON.stringify([tr.set, tr.bench, tr.swaps]);
    for (let j = trace.length - 1; j >= 0 && j >= trace.length - 60; j--) {
      const e = trace[j];
      if (e.k !== 'promote' || e.s !== tr.s || e.call !== 'shop') continue;
      if (e.r === tr.r && JSON.stringify([e.set, e.bench, e.swaps]) === key) {
        e.n = (e.n || 1) + 1;
        return;
      }
      break;
    }
  }
  pushPrtsTrace(trace, tr);
}

function promoteHigherTierUnits(m, ps, ctx, best, standalone, scoreOpts, call = 'lineup') {
  const gd = ctx.gd;
  const trace = prtsTraceOf(m);
  const tr = trace && !(call === 'shop' && !m.wave) ? startPromoteTrace(m, ps, ctx, best, call) : null;
  if (!m.wave || m.round >= gd.bossRound || !best.bench.length) {
    if (tr) finishPromoteTrace(trace, tr, best.set, [], !m.wave ? 'no wave' : best.bench.length ? 'boss round' : 'empty bench');
    return best;
  }
  const keepUids = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);
  const hyperFarm = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps);
  let set = best.set.slice();
  let bench = best.bench.slice();
  let swapped = false;
  const swaps = tr ? [] : null;

  for (let n = 0; n < PROMOTE_MAX_SWAPS; n++) {
    const onBoard = new Set(set.map((p) => gd.baseIdOf(p.id)));
    const highs = bench.filter((p) => p?.kind === 'chess' && gd.chess(p.id) && !onBoard.has(gd.baseIdOf(p.id))
      && (gd.tierOf(p.id) || 1) >= 3);
    const lows = set.map((p, i) => ({ p, i })).filter(({ p }) => isReplaceableLowUnit(m, ps, ctx, p, keepUids, hyperFarm));
    // shop-loop calls are traced as counts only: no evaluator work beyond the rule's own
    const shopRound = tr && tr.call === 'shop' ? traceShopRound(tr, highs, lows) : null;
    if (!highs.length || !lows.length) {
      if (tr && !shopRound) tracePromoteRound(m, ps, ctx, tr, { set, bench, baseVal: nnueScoreBoard(m, ps, set), guard: new Map(), keepUids, hyperFarm, onBoard });
      break;
    }

    const baseVal = nnueScoreBoard(m, ps, set);
    const guard = protectedBondTiers(ctx, bondsOfSet(gd, ps, set));
    const trRound = shopRound || (tr ? tracePromoteRound(m, ps, ctx, tr, { set, bench, baseVal, guard, keepUids, hyperFarm, onBoard }) : null);
    let pick = null;
    for (const h of highs) {
      for (const { p: low, i } of lows) {
        if ((gd.tierOf(h.id) || 1) <= promotionTier(gd, low)) continue;
        const trial = set.slice();
        trial[i] = h;
        if (!keepsLineupRoles(gd, ctx, set, trial)) continue;
        const val = nnueScoreBoard(m, ps, trial);
        const gain = val.value - baseVal.value;
        if (gain <= 0 || val.hcWinLogit < baseVal.hcWinLogit) continue;
        if (pick && gain <= pick.gain) continue;
        const after = bondsOfSet(gd, ps, trial);
        if ([...guard].some(([id, tier]) => (after[id]?.tier || 0) < tier)) continue;
        pick = { h, i, gain };
      }
    }
    if (!pick) break;
    const displaced = set[pick.i];
    if (trRound) {
      trRound.pick = [pick.h.uid, displaced.uid];
      swaps.push([displaced.uid, pick.h.uid]);
    }
    set[pick.i] = pick.h;
    bench = bench.filter((p) => p !== pick.h).concat(displaced);
    swapped = true;
  }
  if (tr) finishPromoteTrace(trace, tr, set, swaps);
  if (!swapped) return best;
  const score = lineupScore(m, ps, set, ctx, countFree(ps.hand), standalone, scoreOpts);
  return { set, bench, score };
}

/**
 * Multi-start optimizer for the best deployed squad of up to ps.deployCap chess:
 * tests default value seed, DIY-carry seed, full top-threshold core bond seeds, and 9-Yan MANI seed.
 * When `fast` is true (during intermediate shop loops), uses 2-iter climbing over baseStart and ctx.focus.
 * `traceAs` only labels the call in an opt-in decision trace (botPrtsTrace.js); it never changes the answer.
 */
export function prtsChooseLineup(m, ps, ctx = buildContext(m, ps), { fast = false, ignoreHyperRig = false, traceAs = null } = {}) {
  const gd = ctx.gd;
  const all = ps.allChess();
  const cap = Math.min(ps.deployCap, all.length);
  if (!cap) return { set: [], bench: all, score: 0, standalone: new Map() };

  const maxIter = fast ? 2 : 4;
  const climbOpts = { ignoreHyperRig };
  const keepEngineDip = m.round < gd.bossRound && prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
  const bossPrepEndRig = !ignoreHyperRig
    && m.round >= gd.bossRound
    && prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperPrepEndRigActive(m, ps);
  const engSt = (keepEngineDip || m.round === gd.bossRound) && !ignoreHyperRig ? prtsEngineState(m, ps, ctx) : null;
  const engineTargetUid = engSt?.active && !engSt.lpDanger ? (engSt.engine?.uid ?? null) : null;
  const hyperInfo = keepEngineDip
    ? buildHyperEngineFieldInfo(gd, all)
    : (bossPrepEndRig ? buildHyperEngineFieldInfo(gd, all, ps, ps.bonds, m.round, { bossPrepEndOnly: true }) : null);
  const standalone = new Map();
  const pieceVal = new Map();
  for (const p of all) {
    const rec = gd.chess(p.id);
    const sv = unitStandAloneScore(m, ps, p, ctx);
    standalone.set(p.uid, sv);
    let pv = sv;
    const offPlanActive = m.round >= 5 && !!ctx.focus;
    for (const b of rec?.bonds || []) {
      if (isBondBlocked(m, gd, b)) continue;
      if (b === ctx.focus) pv += 14;
      else if (isPrtsSecond(ctx, b)) pv += 8;
      else if (ps.bonds?.[b]?.active) pv += offPlanActive ? 3 : 6;
      else pv += offPlanActive ? 0 : 2;
    }
    if (hyperInfo && !ignoreHyperRig) {
      pv += hyperEnginePieceBonus(gd, ps, p, hyperInfo, ps.bonds, m.round, {
        bossPrepEndOnly: bossPrepEndRig,
        engineTargetUid,
      });
    }
    pieceVal.set(p.uid, pv);
  }
  const seed = all.slice().sort((a, b) => pieceVal.get(b.uid) - pieceVal.get(a.uid) || a.uid - b.uid);
  const startKey = (arr) => arr.map((p) => p.uid).sort((a, b) => a - b).join(',');
  const seenStarts = new Set();
  const baseStart = seed.slice(0, cap);
  seenStarts.add(startKey(baseStart));
  let best = climbLineup(m, ps, ctx, baseStart, seed.slice(cap), standalone, maxIter, climbOpts);

  // DIY-carry priority seed ensures DIY carries aren't trapped off-board behind local core optima.
  if (!fast) {
    const diyFirst = [
      ...seed.filter((p) => gd.chess(p.id)?.diyFor),
      ...seed.filter((p) => !gd.chess(p.id)?.diyFor),
    ];
    const diyStart = diyFirst.slice(0, cap);
    const diyKey = startKey(diyStart);
    if (!seenStarts.has(diyKey)) {
      seenStarts.add(diyKey);
      const diyRun = climbLineup(m, ps, ctx, diyStart, diyFirst.slice(cap), standalone, maxIter, climbOpts);
      if (diyRun.score > best.score + 0.5) best = diyRun;
    }
  }

  if (!ignoreHyperRig && prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps)) {
    const visiAct = !!ps.bonds?.visiShip?.active;
    const invAct = !!ps.bonds?.investShip?.active;
    const miraAct = !!ps.bonds?.miraShip?.active;
    const visiNeed = !isBondBlocked(m, gd, 'visiShip') && visiAct && (ps.layers?.visiShip || 0) < 150;
    const invNeed = !isBondBlocked(m, gd, 'investShip') && invAct && (ps.layers?.investShip || 0) < 100;
    const miraNeed = !isBondBlocked(m, gd, 'miraShip') && miraAct && (ps.layers?.miraShip || 0) < 100;
    const unlocked = hasUnlockedEngine(m, ps, gd);
    const keepMulti = prtsDesignatedPolicy(m, ps).keepsMultipliersWhenTeamLow(m, ps);
    const minRigLp = keepMulti ? (unlocked ? HYPER_UNLOCKED_MIN_LP : 12) : 20;
    const duckOrFragile = (hasDuckLordLobby(m, gd) && m.round >= 5) || (ps.lp ?? 0) < minRigLp;
    const anyPrimary = visiAct || invAct || miraAct;
    const seedBasesByBond = new Map();
    for (const p of seed) {
      const b = gd.baseIdOf(p.id);
      for (const cb of gd.chess(p.id)?.bonds || []) {
        if (!seedBasesByBond.has(cb)) seedBasesByBond.set(cb, new Set());
        seedBasesByBond.get(cb).add(b);
      }
    }
    const canActivateBondInSeed = (cb) => !isBondBlocked(m, gd, cb)
      && gd.bond(cb)?.countMode !== 'BOARD_AND_DECK'
      && (seedBasesByBond.get(cb)?.size || 0) >= (gd.bond(cb)?.thresholds?.[0] ?? 99);
    const hasSeedConv = !duckOrFragile && m.round >= 8 && anyPrimary && seed.some((p) => {
      const rec = gd.chess(p.id);
      return !!rec && classifyEngineRole(gd, rec).isConverter
        && converterTargetBonds(gd, rec).some((cb) => !!ps.bonds?.[cb]?.active || canActivateBondInSeed(cb));
    });
    const hasActivePrinter = hasSeedConv || seed.some((p) => {
      const b = gd.baseIdOf(p.id);
      if (b === MOUNTAIN_BASE) return invNeed;
      if (b === SANTALLA_BASE || b === INES_BASE) return visiNeed;
      return false;
    });
    const hasHighExecutor = seed.some((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE && gd.isGolden(p.id))
      || seed.filter((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE).length >= 2;
    const visiKeepFarm = !isBondBlocked(m, gd, 'visiShip')
      && visiAct
      && (ps.layers?.visiShip || 0) >= 150
      && (ps.layers?.visiShip || 0) < 700
      && !duckOrFragile
      && hasHighExecutor;
    const exUnits = (visiNeed || visiKeepFarm)
      ? seed.filter((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE).slice(0, duckOrFragile ? 1 : 2)
      : [];
    const rigPick = [...exUnits];
    const addOne = (base) => {
      const u = seed.find((p) => gd.baseIdOf(p.id) === base && !rigPick.some((r) => r.uid === p.uid));
      if (u) rigPick.push(u);
    };
    if (invNeed) {
      addOne(MOUNTAIN_BASE);
      if (!unlocked) addOne(MOUNTAIN_BASE);
    }
    if (visiNeed) addOne(SANTALLA_BASE);
    if (engSt?.active && !engSt.lpDanger) {
      const addByUid = (uid) => {
        if (uid == null || rigPick.some((r) => r.uid === uid)) return;
        const u = seed.find((p) => p.uid === uid);
        if (u) rigPick.push(u);
      };
      addByUid(engSt.engine?.uid);
      for (const rt of engSt.retriggers || []) {
        addByUid(rt?.uid);
      }
    }
    if (!duckOrFragile) {
      if ((visiNeed || visiKeepFarm) && exUnits.length) addOne(CIVILIGHT_BASE);
      if (visiNeed || visiKeepFarm) addOne(INES_BASE);
      if (miraNeed) addOne(VINA_BASE);
      if (hasSeedConv) {
        const uncappedConvTargets = (p) => {
          const rec = gd.chess(p.id);
          if (!rec) return 0;
          return converterTargetBonds(gd, rec)
            .filter((cb) => !isBondBlocked(m, gd, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP)
            .length;
        };
        const convPicks = seed
          .filter((p) => {
            const rec = gd.chess(p.id);
            return !!rec && classifyEngineRole(gd, rec).isConverter && uncappedConvTargets(p) > 0;
          })
          .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
            || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
            || uncappedConvTargets(b) - uncappedConvTargets(a)
            || a.uid - b.uid);
        const seenConvBases = new Set();
        let addedConvs = 0;
        for (const cp of convPicks) {
          if (addedConvs >= 2 || rigPick.length >= cap) break;
          const base = gd.baseIdOf(cp.id);
          if (seenConvBases.has(base)) continue;
          seenConvBases.add(base);
          if (!rigPick.some((r) => r.uid === cp.uid)) {
            rigPick.push(cp);
            addedConvs++;
          }
        }
      }
      if (hasActivePrinter) {
        addOne(SARIA_BASE);
        if (unlocked || rigPick.some((p) => classifyEngineRole(gd, gd.chess(p.id)).isConverter)) {
          addOne(SARIA_BASE);
        }
      }
      // Allow pulling owned activators (up to th0<=3, uncapped <999) for an owned converter when LP has margin.
      if (!ignoreHyperRig && (unlocked || (ps.lp ?? 0) >= 16) && rigPick.length < cap) {
        const convBonds = new Set();
        for (const p of rigPick) {
          const rec = gd.chess(p.id);
          if (!rec || !classifyEngineRole(gd, rec).isConverter) continue;
          for (const cb of converterTargetBonds(gd, rec)) {
            if (isBondActivatable(m, gd, ps, cb)
              && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP
              && gd.bond(cb)?.countMode !== 'BOARD_AND_DECK') {
              convBonds.add(cb);
            }
          }
        }
        let pulledBond = false;
        for (const cb of convBonds) {
          if (pulledBond) break;
          const th0 = gd.bond(cb)?.thresholds?.[0] ?? 99;
          if (th0 > 3) continue;
          const haveBases = new Set(rigPick.filter((p) => (gd.chess(p.id)?.bonds || []).includes(cb)).map((p) => gd.baseIdOf(p.id)));
          const need = th0 - haveBases.size;
          if (need <= 0 || need > 2 || rigPick.length + need > cap) continue;
          const cands = [];
          const pickedBases = new Set(haveBases);
          const pool = seed
            .filter((p) => !rigPick.some((r) => r.uid === p.uid) && (gd.chess(p.id)?.bonds || []).includes(cb))
            .sort((a, b) => (standalone.get(b.uid) || 0) - (standalone.get(a.uid) || 0) || a.uid - b.uid);
          for (const p of pool) {
            const pb = gd.baseIdOf(p.id);
            if (pickedBases.has(pb)) continue;
            pickedBases.add(pb);
            cands.push(p);
            if (cands.length >= need) break;
          }
          if (cands.length === need) {
            for (const c of cands) rigPick.push(c);
            pulledBond = true;
          }
        }
      }
    }
    if (rigPick.length) {
      const rigSet = new Set(rigPick.map((p) => p.uid));
      const rigOrdered = rigPick.concat(seed.filter((p) => !rigSet.has(p.uid)));
      const rigStart = rigOrdered.slice(0, cap);
      const rigKey = startKey(rigStart);
      if (!seenStarts.has(rigKey)) {
        seenStarts.add(rigKey);
        const rigRun = climbLineup(m, ps, ctx, rigStart, rigOrdered.slice(cap), standalone, maxIter, climbOpts);
        if (rigRun.score > best.score + 0.5) best = rigRun;
      }
    }
  }

  // Boss/hidden round seed: pair active onPrepEnd converters + up to 2 copyPrepFin supporters (Saria)
  // and activate high-layer banked off-board alliances when owned unique bases can reach threshold.
  if (m.round >= gd.bossRound && !ignoreHyperRig && !fast) {
    const bossPick = [];
    const bossUids = new Set();
    const pushBoss = (p) => {
      if (!p || bossUids.has(p.uid) || bossPick.length >= cap) return;
      bossUids.add(p.uid);
      bossPick.push(p);
    };
    // On R14 with Hidden Core next round, retain an active unit-granting re-trigger rig (e.g. *Flametail + 2x Suzuran)
    // so R15 start fires its free operators and merge offers.
    if (m.round === gd.bossRound && engSt?.active && !engSt.lpDanger) {
      pushBoss(seed.find((p) => p.uid === engSt.engine?.uid));
      for (const rt of (engSt.retriggers || []).slice(0, 2)) {
        pushBoss(seed.find((p) => p.uid === rt?.uid));
      }
    }
    const wantConvRig = bossPrepEndRig
      || (ps.round?.gainedChess || 0) >= 4
      || (ps.round?.spent || 0) >= 15
      || hasUnlockedEngine(m, ps, gd);
    if (wantConvRig) {
      const uncappedTargets = (p) => {
        const rec = gd.chess(p.id);
        if (!rec) return 0;
        return converterTargetBonds(gd, rec)
          .filter((b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP)
          .length;
      };
      const convs = seed
        .filter((p) => {
          const rec = gd.chess(p.id);
          return !!rec && classifyEngineRole(gd, rec).isConverter && uncappedTargets(p) > 0;
        })
        .sort((a, b) => (uncappedTargets(b) * (gd.isGolden(b.id) ? 2 : 1)) - (uncappedTargets(a) * (gd.isGolden(a.id) ? 2 : 1))
          || (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
          || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
          || a.uid - b.uid);
      const seenConv = new Set();
      for (const p of convs) {
        const base = gd.baseIdOf(p.id);
        if (seenConv.has(base) && !gd.isGolden(p.id)) continue;
        seenConv.add(base);
        pushBoss(p);
      }
      if (convs.length) {
        const copierLimit = isLastMatchRound(m, gd)
          ? neededPrepEndCopiersOnFinalRound(m, ps, gd, bossPick).needed
          : 2;
        const finCopies = seed
          .filter((p) => {
            const rec = gd.chess(p.id);
            return !!rec && classifyEngineRole(gd, rec).isCopyPrepFin;
          })
          .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0) || a.uid - b.uid)
          .slice(0, copierLimit);
        for (const p of finCopies) pushBoss(p);

        const bossConvBonds = new Set();
        for (const p of bossPick) {
          const rec = gd.chess(p.id);
          if (!rec || !classifyEngineRole(gd, rec).isConverter) continue;
          for (const cb of converterTargetBonds(gd, rec)) {
            if (isBondActivatable(m, gd, ps, cb)
              && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP
              && gd.bond(cb)?.countMode !== 'BOARD_AND_DECK') {
              bossConvBonds.add(cb);
            }
          }
        }
        for (const cb of bossConvBonds) {
          const th0 = gd.bond(cb)?.thresholds?.[0] ?? 99;
          if (th0 > 3) continue;
          const haveBases = new Set(
            bossPick.filter((p) => pieceBonds(gd, p, m.rules).includes(cb)).map((p) => gd.baseIdOf(p.id)),
          );
          const need = th0 - haveBases.size;
          if (need <= 0 || need > 2 || bossPick.length + need > cap) continue;
          const cands = [];
          const pickedBases = new Set(haveBases);
          const pool = seed
            .filter((p) => !bossUids.has(p.uid) && pieceBonds(gd, p, m.rules).includes(cb))
            .sort((a, b) => (standalone.get(b.uid) || 0) - (standalone.get(a.uid) || 0) || a.uid - b.uid);
          for (const p of pool) {
            const pb = gd.baseIdOf(p.id);
            if (pickedBases.has(pb)) continue;
            pickedBases.add(pb);
            cands.push(p);
            if (cands.length >= need) break;
          }
          if (cands.length === need) {
            for (const c of cands) pushBoss(c);
          }
        }
      }
    }
    const bankedBonds = (gd.bondIds || [])
      .filter((b) => {
        if (!isBondActivatable(m, gd, ps, b)) return false;
        const bond = gd.bond(b);
        if (!bond || bond.countMode === 'BOARD_AND_DECK') return false;
        return (ps.layers?.[b] || 0) >= 100;
      })
      .sort((a, b) => (ps.layers?.[b] || 0) - (ps.layers?.[a] || 0));
    const tryBossSeed = (pickList) => {
      if (!pickList.length) return;
      const pickSet = new Set(pickList.map((p) => p.uid));
      const ordered = pickList.concat(seed.filter((p) => !pickSet.has(p.uid)));
      const start = ordered.slice(0, cap);
      const sk = startKey(start);
      if (!seenStarts.has(sk)) {
        seenStarts.add(sk);
        const run = climbLineup(m, ps, ctx, start, ordered.slice(cap), standalone, maxIter, climbOpts);
        if (run.score > best.score + 0.5) best = run;
      }
    };
    const bankedPick = bossPick.slice();
    const bankedUids = new Set(bossUids);
    for (const bId of bankedBonds) {
      const th0 = gd.bond(bId)?.thresholds?.[0] ?? 99;
      const haveBases = new Set(
        bankedPick.filter((p) => pieceBonds(gd, p, m.rules).includes(bId)).map((p) => gd.baseIdOf(p.id)),
      );
      if (haveBases.size >= th0) continue;
      const missing = [];
      const addBases = new Set(haveBases);
      for (const p of seed) {
        if (bankedUids.has(p.uid)) continue;
        const base = gd.baseIdOf(p.id);
        if (addBases.has(base) || !pieceBonds(gd, p, m.rules).includes(bId)) continue;
        addBases.add(base);
        missing.push(p);
        if (addBases.size >= th0) break;
      }
      if (addBases.size >= th0 && bankedPick.length + missing.length <= cap) {
        for (const p of missing) {
          bankedPick.push(p);
          bankedUids.add(p.uid);
        }
      }
    }
    tryBossSeed(bossPick);
    if (bankedPick.length > bossPick.length) tryBossSeed(bankedPick);

    if (isLastMatchRound(m, gd) && bankedBonds.length > 0) {
      const pureBankedPick = [];
      const pureUids = new Set();
      const pushPure = (p) => {
        if (!p || pureUids.has(p.uid) || pureBankedPick.length >= cap) return;
        pureBankedPick.push(p);
        pureUids.add(p.uid);
      };
      const seenPureConv = new Set();
      for (const p of seed) {
        const rec = gd.chess(p.id);
        if (!rec || !classifyEngineRole(gd, rec).isConverter) continue;
        const est = estimateConverterStacks(gd, ps, rec);
        if (est <= 0) continue;
        const hasRoom = converterTargetBonds(gd, rec).some(
          (b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
        );
        if (!hasRoom) continue;
        const pb = gd.baseIdOf(p.id);
        if (seenPureConv.has(pb) && !gd.isGolden(p.id)) continue;
        seenPureConv.add(pb);
        pushPure(p);
      }
      const bankedCovCount = (p) => {
        const pBonds = pieceBonds(gd, p, m.rules);
        let hits = 0;
        for (const bId of bankedBonds) {
          if (pBonds.includes(bId)) hits++;
        }
        return hits;
      };
      for (const bId of bankedBonds) {
        const th0 = gd.bond(bId)?.thresholds?.[0] ?? 99;
        const haveBases = new Set(
          pureBankedPick.filter((p) => pieceBonds(gd, p, m.rules).includes(bId)).map((p) => gd.baseIdOf(p.id)),
        );
        if (haveBases.size >= th0) continue;
        const pool = seed
          .filter((p) => !pureUids.has(p.uid) && pieceBonds(gd, p, m.rules).includes(bId))
          .sort((a, b) => (bankedCovCount(b) - bankedCovCount(a))
            || ((standalone.get(b.uid) || 0) - (standalone.get(a.uid) || 0))
            || a.uid - b.uid);
        const missing = [];
        const addBases = new Set(haveBases);
        for (const p of pool) {
          const base = gd.baseIdOf(p.id);
          if (addBases.has(base)) continue;
          addBases.add(base);
          missing.push(p);
          if (addBases.size >= th0) break;
        }
        if (addBases.size >= th0 && pureBankedPick.length + missing.length <= cap) {
          for (const p of missing) pushPure(p);
        }
      }
      if (pureBankedPick.length > 0) tryBossSeed(pureBankedPick);
    }
  }

  for (const id of gd.bondIds) {
    if (fast && id !== ctx.focus) continue;
    const bond = gd.bond(id);
    if (!bond?.isCore || isBondBlocked(m, gd, id) || !Array.isArray(bond.thresholds)) continue;
    const members = [];
    const bases = new Set();
    for (const p of seed) {
      const base = gd.baseIdOf(p.id);
      if (bases.has(base) || !(gd.chess(p.id)?.bonds || []).includes(id)) continue;
      bases.add(base);
      members.push(p);
    }

    const top = bond.thresholds[bond.thresholds.length - 1];
    const mani = top > cap ? seed.find((p) => isManiRec(gd, gd.chess(p.id))) : null;
    if (mani) {
      const hasBondItem = pieceBonds(gd, mani, m.rules).includes(id);
      const need = top - 1 - (hasBondItem ? 1 : 0);
      if (need >= 1 && need + 1 <= cap && members.length >= need) {
        const pick = [mani, ...members.slice(0, need)];
        const pickSet = new Set(pick.map((p) => p.uid));
        const start = pick.concat(seed.filter((p) => !pickSet.has(p.uid))).slice(0, cap);
        const sk = startKey(start);
        if (!seenStarts.has(sk)) {
          seenStarts.add(sk);
          const startSet = new Set(start.map((p) => p.uid));
          const run = climbLineup(m, ps, ctx, start, seed.filter((p) => !startSet.has(p.uid)), standalone, maxIter, climbOpts);
          if (run.score > best.score + 0.5) best = run;
        }
      }
    }

    if (members.length < 4) continue;
    const targetTh = bond.thresholds.filter((x) => x > 3 && x <= Math.min(cap, members.length)).pop();
    if (!targetTh) continue;
    const core = members.slice(0, targetTh);
    const coreSet = new Set(core.map((p) => p.uid));
    const start = core.concat(seed.filter((p) => !coreSet.has(p.uid))).slice(0, cap);
    const sk = startKey(start);
    if (!seenStarts.has(sk)) {
      seenStarts.add(sk);
      const startSet = new Set(start.map((p) => p.uid));
      const run = climbLineup(m, ps, ctx, start, seed.filter((p) => !startSet.has(p.uid)), standalone, maxIter, climbOpts);
      if (run.score > best.score + 0.5) best = run;
    }
  }

  const call = traceAs || (fast ? 'shop' : ignoreHyperRig ? 'hyper-alt' : 'lineup');
  best = promoteHigherTierUnits(m, ps, ctx, best, standalone, climbOpts, call);
  // Pillar 1e: pin active round_gain_char printers onto the board ahead of onPrepEnd so obtained-operator
  // stacks are never lost to bench swaps (e.g. Mountain benched after 14 gains).
  if (!ignoreHyperRig && prtsDesignatedPolicy(m, ps).locksActiveRoundGainPrintersOnBoard(m, ps)) {
    const deckBonds = deckCountingBonds(gd);
    const unlockedNow = hasUnlockedEngine(m, ps, gd);
    const printersByBase = new Map();
    const doublerOnlyUids = new Set();
    let hasLiveRoundGainPrinter = false;
    for (const p of all) {
      if (!p || p.kind !== 'chess') continue;
      const rec = gd.chess(p.id);
      if (!rec) continue;
      let live = false;
      for (const gid of rec.garrisonIds || []) {
        const gar = gd.garrison(gid);
        if (
          gar?.eventType !== 'SERVER_PREP_FIN'
          || gar?.effectType !== 'SERVER_ADD_BOND_METHOD'
          || gar?.bbStr?.add_method !== 'round_gain_char'
        ) continue;
        const targets = String(gar.bbStr.bond ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        for (const b of targets) {
          if (!deckBonds.includes(b) || !ps.bonds?.[b]?.active) continue;
          const bondRec = typeof gd.bond === 'function' ? gd.bond(b) : gd.bonds?.[b];
          const ms = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
          const topMs = ms.reduce((mx, x) => Math.max(mx, Number(x?.layer ?? 0) || 0), 0) || 150;
          const cur = ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
          if (cur < topMs) {
            live = true;
            break;
          }
        }
        if (live) break;
      }
      if (!live) continue;
      hasLiveRoundGainPrinter = true;
      const base = gd.baseIdOf(p.id);
      const list = printersByBase.get(base) || [];
      list.push(p);
      printersByBase.set(base, list);
    }
    const printerByBase = new Map();
    const pinnedList = [];
    for (const [base, list] of printersByBase.entries()) {
      list.sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0) || a.uid - b.uid);
      const maxCopies = unlockedNow ? 1 : 2;
      for (const p of list.slice(0, maxCopies)) {
        pinnedList.push(p);
        if (!printerByBase.has(base)) printerByBase.set(base, p);
      }
    }
    if (!unlockedNow && hasLiveRoundGainPrinter) {
      const copyFin = all
        .filter((p) => p?.kind === 'chess' && classifyEngineRole(gd, gd.chess(p.id)).isCopyPrepFin)
        .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0) || a.uid - b.uid)[0];
      if (copyFin && !pinnedList.some((x) => x.uid === copyFin.uid)) {
        pinnedList.push(copyFin);
        doublerOnlyUids.add(copyFin.uid);
      }
    }
    // Also pin active in-battle engine stackers below top milestone and any owned battle-stack doubler alongside them.
    // Past 150L visiShip (< 700L), keep an owned golden (or 2+ copy) Executor the Ex Foedere + Civilight Eterna pinned.
    const hasHighExForPin = all.some((p) => p?.kind === 'chess' && gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE && gd.isGolden(p.id))
      || all.filter((p) => p?.kind === 'chess' && gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE).length >= 2;
    const keepHighVisiPin = !isBondBlocked(m, gd, 'visiShip')
      && !!ps.bonds?.visiShip?.active
      && (ps.layers?.visiShip || 0) >= 150
      && (ps.layers?.visiShip || 0) < 700
      && hasHighExForPin;
    const activeInBattle = [];
    for (const p of all) {
      if (!p || p.kind !== 'chess') continue;
      const rec = gd.chess(p.id);
      if (!rec) continue;
      const base = gd.baseIdOf(p.id);
      if (keepHighVisiPin && base === EXECUTOR_ALTER_BASE) {
        activeInBattle.push(p);
        continue;
      }
      const tag = classifyEngineRole(gd, rec);
      if (!tag.isInBattle) continue;
      const belowTop = tag.targetEngineBonds.some((b) => {
        if (!deckBonds.includes(b) || !ps.bonds?.[b]?.active) return false;
        const bondRec = typeof gd.bond === 'function' ? gd.bond(b) : gd.bonds?.[b];
        const ms = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
        const topMs = ms.reduce((mx, x) => Math.max(mx, Number(x?.layer ?? 0) || 0), 0) || 150;
        const cur = ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
        return cur < topMs;
      });
      if (belowTop) activeInBattle.push(p);
    }
    if (activeInBattle.length) {
      for (const p of activeInBattle) {
        const base = gd.baseIdOf(p.id);
        const prev = printerByBase.get(base);
        if (!prev || (gd.isGolden(p.id) && !gd.isGolden(prev.id))) {
          const idx = pinnedList.findIndex((x) => x.uid === prev?.uid);
          if (idx >= 0) pinnedList[idx] = p;
          else pinnedList.push(p);
          printerByBase.set(base, p);
        }
      }
      for (const p of all) {
        if (!p || p.kind !== 'chess') continue;
        const rec = gd.chess(p.id);
        if (!rec || !classifyEngineRole(gd, rec).isBattleStackDoubler) continue;
        const base = gd.baseIdOf(p.id);
        const prev = printerByBase.get(base);
        if (!prev || (gd.isGolden(p.id) && !gd.isGolden(prev.id))) {
          const idx = pinnedList.findIndex((x) => x.uid === prev?.uid);
          if (idx >= 0) pinnedList[idx] = p;
          else pinnedList.push(p);
          if (prev) doublerOnlyUids.delete(prev.uid);
          printerByBase.set(base, p);
          doublerOnlyUids.add(p.uid);
        }
      }
    }
    if (pinnedList.length) {
      const pinned = pinnedList;
      const pinnedUids = new Set(pinned.map((p) => p.uid));
      const nextSet = best.set.slice();
      const nextBench = best.bench.slice();
      const boardCountsFor = (pieces) => {
        const seen = new Map();
        for (const q of pieces) {
          const base = gd.baseIdOf(q.id);
          for (const b of pieceBonds(gd, q, m.rules)) {
            if (gd.bond(b)?.countMode === 'BOARD_AND_DECK') continue;
            if (!seen.has(b)) seen.set(b, new Set());
            seen.get(b).add(base);
          }
        }
        return seen;
      };
      const evalSwapLoss = (idx, pr) => {
        const before = boardCountsFor(nextSet);
        const afterPieces = nextSet.slice();
        afterPieces[idx] = pr;
        const after = boardCountsFor(afterPieces);
        let breaksEngine = false;
        let breaksFocus = false;
        let lostLayers = 0;
        for (const [b, bases] of before.entries()) {
          const th0 = gd.bond(b)?.thresholds?.[0] ?? 99;
          if (bases.size < th0) continue;
          const afterCount = after.get(b)?.size ?? 0;
          if (afterCount >= th0) continue;
          if (deckBonds.includes(b)) breaksEngine = true;
          if (ctx.focus && b === ctx.focus) breaksFocus = true;
          lostLayers += ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
        }
        return { breaksEngine, breaksFocus, lostLayers };
      };
      for (const pr of pinned) {
        if (nextSet.some((p) => p.uid === pr.uid)) continue;
        const benchIdx = nextBench.findIndex((p) => p.uid === pr.uid);
        if (benchIdx < 0) continue;
        const maxLostLayers = doublerOnlyUids.has(pr.uid) ? 10 : 25;
        let dropIdx = -1;
        let bestRank = Infinity;
        let bestVal = Infinity;
        const hasUncappedConvInPin = m.round >= gd.bossRound && nextSet.some((q) => {
          const qr = gd.chess(q.id);
          return !!qr && classifyEngineRole(gd, qr).isConverter
            && converterTargetBonds(gd, qr).some((b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP);
        });
        for (let i = 0; i < nextSet.length; i++) {
          const cur = nextSet[i];
          const curRec = gd.chess(cur.id);
          if (pinnedUids.has(cur.uid) || curRec?.diyFor) continue;
          const curTag = curRec ? classifyEngineRole(gd, curRec) : null;
          if (m.round >= gd.bossRound && curTag?.isConverter && converterTargetBonds(gd, curRec).some(
            (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
          )) continue;
          if (curTag?.isCopyPrepFin && hasUncappedConvInPin) continue;
          const loss = evalSwapLoss(i, pr);
          if (loss.breaksEngine || loss.breaksFocus || loss.lostLayers > maxLostLayers) continue;
          const val = standalone.get(cur.uid) ?? 0;
          if (loss.lostLayers < bestRank || (loss.lostLayers === bestRank && val < bestVal)) {
            bestRank = loss.lostLayers;
            bestVal = val;
            dropIdx = i;
          }
        }
        if (dropIdx >= 0) {
          const dropped = nextSet[dropIdx];
          nextSet[dropIdx] = pr;
          nextBench[benchIdx] = dropped;
        }
      }
      best = { ...best, set: nextSet, bench: nextBench };
    }
  }
  // Pin an active multi-source cash/coin/unit re-trigger engine target + up to 2 re-triggers on Hyper seats
  // so climbLineup cannot swap them out for high-tier splash units (combatAlt uses ignoreHyperRig: true).
  // Also runs on R14 (bossRound) when engSt.active is kept true by keepForHidden (unit-granting target for R15 start).
  if (!ignoreHyperRig && m.round <= gd.bossRound && engSt?.active && !engSt.lpDanger && (engSt.plan?.sources?.length || 0) >= 2) {
    const targetPiece = all.find((p) => p?.uid === engSt.engine?.uid);
    const hasEconObtain = !!targetPiece && hasEconObtainTrait(gd, targetPiece.id);
    if (hasEconObtain) {
      const deckBonds = deckCountingBonds(gd);
      const econPin = [targetPiece];
      for (const rt of (engSt.retriggers || []).slice(0, 2)) {
        const rp = all.find((p) => p?.uid === rt?.uid);
        if (rp && !econPin.some((x) => x.uid === rp.uid)) econPin.push(rp);
      }
      const econPinUids = new Set(econPin.map((p) => p.uid));
      const nextSet = best.set.slice();
      const nextBench = best.bench.slice();
      const countsOf = (pieces) => {
        const seen = new Map();
        for (const q of pieces) {
          const base = gd.baseIdOf(q.id);
          for (const b of pieceBonds(gd, q, m.rules)) {
            if (gd.bond(b)?.countMode === 'BOARD_AND_DECK') continue;
            if (!seen.has(b)) seen.set(b, new Set());
            seen.get(b).add(base);
          }
        }
        return seen;
      };
      for (const pr of econPin) {
        if (nextSet.some((p) => p.uid === pr.uid)) continue;
        const benchIdx = nextBench.findIndex((p) => p.uid === pr.uid);
        if (benchIdx < 0) continue;
        let dropIdx = -1;
        let bestRank = Infinity;
        let bestVal = Infinity;
        const before = countsOf(nextSet);
        const hasUncappedConvOnBoard = m.round >= gd.bossRound && nextSet.some((q) => {
          const qr = gd.chess(q.id);
          return !!qr && classifyEngineRole(gd, qr).isConverter
            && converterTargetBonds(gd, qr).some((b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP);
        });
        for (let i = 0; i < nextSet.length; i++) {
          const cur = nextSet[i];
          const curRec = gd.chess(cur.id);
          if (econPinUids.has(cur.uid) || curRec?.diyFor) continue;
          const curTag = curRec ? classifyEngineRole(gd, curRec) : null;
          if (m.round >= gd.bossRound && curTag?.isConverter && converterTargetBonds(gd, curRec).some(
            (b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
          )) continue;
          if (curTag?.isCopyPrepFin && hasUncappedConvOnBoard) continue;
          const afterPieces = nextSet.slice();
          afterPieces[i] = pr;
          const after = countsOf(afterPieces);
          let breaksEngine = false;
          let lostLayers = 0;
          for (const [b, bases] of before.entries()) {
            const th0 = gd.bond(b)?.thresholds?.[0] ?? 99;
            if (bases.size < th0 || (after.get(b)?.size ?? 0) >= th0) continue;
            if (deckBonds.includes(b)) breaksEngine = true;
            lostLayers += ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
          }
          if (breaksEngine || lostLayers > 100) continue;
          const val = standalone.get(cur.uid) ?? 0;
          if (lostLayers < bestRank || (lostLayers === bestRank && val < bestVal)) {
            bestRank = lostLayers;
            bestVal = val;
            dropIdx = i;
          }
        }
        if (dropIdx < 0 && m.round === gd.bossRound) {
          // Lowest-contribution fallback on boss round when all 8 board slots were initially locked:
          // prefer (0) an unmerged 1-star piece with zero active bond contribution (e.g. unmerged DIY slot),
          // (1) a redundant lower-tier converter, (2) a duplicate non-golden copier/converter, (3) lowest standalone piece.
          let copyFinCountOnBoard = 0;
          const convBaseCounts = new Map();
          for (const q of nextSet) {
            const qr = gd.chess(q.id);
            if (!qr) continue;
            const qt = classifyEngineRole(gd, qr);
            if (qt.isCopyPrepFin) copyFinCountOnBoard++;
            if (qt.isConverter) {
              const qb = gd.baseIdOf(q.id);
              convBaseCounts.set(qb, (convBaseCounts.get(qb) || 0) + 1);
            }
          }
          let bestTierRank = Infinity;
          for (let i = 0; i < nextSet.length; i++) {
            const cur = nextSet[i];
            const curRec = gd.chess(cur.id);
            if (econPinUids.has(cur.uid) || gd.isGolden(cur.id) || !curRec) continue;
            const curTag = classifyEngineRole(gd, curRec);
            const curBase = gd.baseIdOf(cur.id);
            const isDupCopyFin = curTag.isCopyPrepFin && copyFinCountOnBoard >= 2;
            const isDupConv = curTag.isConverter && (convBaseCounts.get(curBase) || 0) >= 2;
            const isRedundant = isRedundantConverter(m, ps, gd, cur, nextSet);
            const activeBondHits = pieceBonds(gd, cur, m.rules)
              .filter((b) => gd.bond(b)?.countMode !== 'BOARD_AND_DECK' && (before.get(b)?.size ?? 0) >= (gd.bond(b)?.thresholds?.[0] ?? 99))
              .length;
            const zeroContrib = !curTag.isConverter && !curTag.isCopyPrepFin && activeBondHits === 0;
            let tierRank;
            if (zeroContrib) tierRank = 0;
            else if (isRedundant) tierRank = 1;
            else if (isDupCopyFin || isDupConv) tierRank = 2;
            else if (!curTag.isConverter && !curTag.isCopyPrepFin) tierRank = 3;
            else continue;
            const afterPieces = nextSet.slice();
            afterPieces[i] = pr;
            const after = countsOf(afterPieces);
            let breaksEngine = false;
            let lostLayers = 0;
            for (const [b, bases] of before.entries()) {
              const th0 = gd.bond(b)?.thresholds?.[0] ?? 99;
              if (bases.size < th0 || (after.get(b)?.size ?? 0) >= th0) continue;
              if (deckBonds.includes(b)) breaksEngine = true;
              lostLayers += ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0;
            }
            if (breaksEngine || lostLayers > 100) continue;
            const val = standalone.get(cur.uid) ?? 0;
            if (tierRank < bestTierRank
              || (tierRank === bestTierRank && lostLayers < bestRank)
              || (tierRank === bestTierRank && lostLayers === bestRank && val < bestVal)) {
              bestTierRank = tierRank;
              bestRank = lostLayers;
              bestVal = val;
              dropIdx = i;
            }
          }
        }
        if (dropIdx >= 0) {
          const dropped = nextSet[dropIdx];
          nextSet[dropIdx] = pr;
          nextBench[benchIdx] = dropped;
        }
      }
      best = { ...best, set: nextSet, bench: nextBench };
    }
  }
  return { ...best, standalone };
}

function classifyMultiplierRole(gd, rec) {
  if (!gd || !rec) return null;
  let role = null;
  for (const gid of rec.garrisonIds || []) {
    const key = gd.garrison(gid)?.effectKey;
    if (key === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN') return 'copyFin';
    if (key === 'SERVER_FRONT_SAME_EFFECT_PREP_START') return 'copyStart';
    if (key === 'SERVER_ADD_BOND_ROUND_COIN_COST'
      || key === 'SERVER_ADD_BOND_METHOD'
      || key === 'SERVER_MOST_BOND'
      || key === 'SERVER_TRIGGER_ANOTHER'
      || key === 'SERVER_TRIGGER_FRONT_COUNT') {
      role = 'primary';
    }
  }
  return role;
}

function isWantedMultiplierRec(gd, ps, rec, inFocus) {
  if (!isMultiplierUnit(gd, rec)) return false;
  const role = classifyMultiplierRole(gd, rec);
  if (inFocus) return true;
  if (role === 'copyFin') return hasPrepFinPrinter(gd, ps);
  if (role === 'copyStart') return hasPrepStartPrinter(gd, ps);
  return true;
}

// Rows 6j, 6j2, 6p: a stack source's buy-score value comes from the trait reader (botPrtsTraits.js stackSupplyPoints:
// what its stacks reach on her board, its weights and cap labelled bot tuning there).
// Bot tuning: the share of a threshold bonus kept when the alliance it turns on scales with stacks and has none and no
// source to get them (row 6j: "active at 0 stacks it is worth little").
const IDLE_ACTIVATION_SHARE = 0.5;
// Bot tuning: buy-score value of a merge whose elite does nothing special for this board (row 6q): the reward offer of
// tier min(level + 1, 6) (gamedata.js rewardOffer) times REWARD_W plus the elite's tier power times ELITE_W.
const MERGE_REWARD_W = 1.5;
const MERGE_ELITE_W = 1.2;

/** The engine weight of analyzeChessGarrisons, none for a gain counter whose alliance is off (row 6j). */
function liveRecurringOf(econ) {
  return econ.isGainCountEngine && !econ.gainCountLive && !(econ.stackPerRound > 0) ? 0 : econ.recurringEngine;
}

/**
 * True when an alliance's effect grows with its stacks: a per-stack parameter or a stack milestone in its record
 * (data/bonds.json effectDescParams[].perStack, layerMilestones; Agile: attack_speed_per_stack, 40-stack milestone).
 */
function layerScalingBond(gd, bondId) {
  const bond = gd.bond(bondId);
  if (!bond) return false;
  return (bond.effectDescParams || []).some((p) => p && p.perStack) || (bond.layerMilestones || []).length > 0;
}

/**
 * Row 6q: the buy-score value of completing a merge. An elite that matters on this board (a focus member, a custom
 * operator, a live engine or stack source, a tier at least the shop level, a fielded tier 3+) keeps the full value
 * (MERGE_DONE_KEEP); any other is worth its reward offer plus its own tier (MERGE_REWARD_W, MERGE_ELITE_W), at most
 * MERGE_DONE_LOOSE.
 */
function mergeValueOf(m, ps, rec, ctx, econ, { inFocus, isDiy, onBoardBase }) {
  const tier = Math.max(1, Math.min(6, rec.tier || 1));
  const level = ps.shop?.level ?? 1;
  const liveEngine = econ.gainCountLive || econ.stackPerRound > 0 || liveRecurringOf(econ) >= 2 || econ.estGoldPerRound > 0;
  const matters = inFocus || isDiy || liveEngine || tier >= level || (onBoardBase && tier >= 3);
  if (matters) return MERGE_DONE_KEEP;
  return Math.min(MERGE_DONE_LOOSE, mergeRewardFlat(ctx.gd, ps) * MERGE_REWARD_W + TIER_POWER[tier] * MERGE_ELITE_W);
}

/** The merge reward's tier power: TIER_POWER of the offer's tier (gamedata rewardOffer: min(level + tierOffset, maxTier)). */
function mergeRewardFlat(gd, ps) {
  const ro = typeof gd.rewardOffer === 'function' ? gd.rewardOffer() : { tierOffset: 1, maxTier: 6 };
  const tier = Math.max(1, Math.min(6, (ps.shop?.level ?? 1) + (ro.tierOffset ?? 1), ro.maxTier ?? 6));
  return TIER_POWER[tier];
}

/**
 * Row SP16: `offerAt` for an acquisition that happens now (a live shop card, a reward pick): the offer rolls from the
 * shop stream as it stands.
 */
export const MERGE_OFFER_NOW = Object.freeze({ rng: null, taken: null });
// Bot tuning (row SP16, bounds): merge offers read per buy context (each read: rewardOffer().count pool rolls and one
// offer pick, prtsOfferPick, over the predicted operators); past it a merge is valued by the tier fallback.
export const MERGE_READS_PER_CTX = 12;
// Bot tuning (row SP16): how deep a reward chains. 1: a predicted offer's pick that would itself complete a merge is
// valued with the tier fallback for its own reward (its stream position is known, its pick's state is not).
export const MERGE_OFFER_CHAIN_MAX = 1;

/**
 * Row SP16: the predicted reward offer of acquiring `id` at `offerAt` (botPrtsForesight.js predictMergeOffer) and the
 * pick she would take from it (prtsOfferPick, the same scores prtsTakeOffers takes it by), or null: no prediction
 * possible (see predictMergeOffer), the chain depth (MERGE_OFFER_CHAIN_MAX) or the context's read budget
 * (MERGE_READS_PER_CTX) reached. { offer, pick, pickId, score } with `score` in buy-score points. Cached per context,
 * stream position and pool lowering.
 */
export function prtsMergeOfferRead(m, ps, id, ctx, offerAt = MERGE_OFFER_NOW) {
  if (!offerAt || (ctx._offerDepth || 0) >= MERGE_OFFER_CHAIN_MAX) return null;
  const stream = offerAt.rng ?? m?.rngShop;
  const state = typeof stream?.state === 'function' ? String(stream.state()) : null;
  const takenKey = offerAt.taken ? [...offerAt.taken].map(([b, n]) => `${b}:${n}`).join() : '';
  // `offerAt.ahead`: a further copy bought after that many copies in the same shop (predictMergeOffer `ahead`)
  const ahead = Math.max(0, Math.trunc(Number(offerAt.ahead) || 0));
  // the cache and the read budget belong to the buy context a further copy's context was made from (planCopyContext
  // `_budgetCtx`), so the reads of further copies count against the same MERGE_READS_PER_CTX
  const owner = ctx._budgetCtx || ctx;
  const cache = owner._mergeOffers || (owner._mergeOffers = new Map());
  const key = state == null ? null : `${id}|${state}|${takenKey}|${ps.shop?.level}|a${ahead}`;
  if (key && cache.has(key)) return cache.get(key);
  if ((owner._mergeReads || 0) >= MERGE_READS_PER_CTX) return null;
  owner._mergeReads = (owner._mergeReads || 0) + 1;
  const offer = predictMergeOffer(m, ps, id, offerAt);
  let out = null;
  if (offer && offer.ids.length) {
    const slots = offer.ids.map((x) => ({ kind: 'chess', id: x, price: 0, sold: false }));
    ctx._offerDepth = (ctx._offerDepth || 0) + 1;
    try {
      const pick = prtsOfferPick(m, ps, { tier: offer.tier, source: 'merge', slots }, ctx);
      if (pick.idx >= 0) out = { offer, pick: pick.idx, pickId: offer.ids[pick.idx], score: pick.score };
    } finally {
      ctx._offerDepth--;
    }
  }
  if (key) cache.set(key, out);
  return out;
}

/**
 * Row SP16 with the user's addition (cheap reward rolls): what the merge reward a copy of `id` leads to is worth, net of
 * what still has to be paid to reach that merge. `stillNeeded`: copies she still lacks after this one (data
 * mergeCount, gamedata upgradeNum, less the normal copies she owns, less this one); `cost`: those copies at their shop
 * price. `reward`: the best pick of the predicted offer when this copy completes the merge at `offerAt`
 * (prtsMergeOfferRead), else the tier fallback (an average operator of the reward tier, TIER_POWER × MERGE_REWARD_W:
 * a later merge rolls from a stream position no read can know). `net = reward − cost`: an operator that merges at 2
 * copies is the cheapest reward roll when its one missing copy costs less than the two another lacks.
 * { reward, flat, predicted, read, stillNeeded, cost, net }.
 */
export function mergeRewardNet(m, ps, id, ctx, { offerAt = null } = {}) {
  const gd = ctx.gd;
  const base = gd.baseIdOf(id);
  const need = gd.mergeCount(base) || 3;
  const owned = ctx.copies.get(base) || 0;
  const stillNeeded = Math.max(0, need - owned - 1);
  const flat = mergeRewardFlat(gd, ps) * MERGE_REWARD_W;
  const read = stillNeeded === 0 && offerAt ? prtsMergeOfferRead(m, ps, id, ctx, offerAt) : null;
  const reward = read ? read.score : flat;
  const cost = stillNeeded * gd.chessPrice(base);
  return { reward, flat, predicted: !!read, read, stillNeeded, cost, net: reward - cost };
}

/**
 * Row SP17: the buy context for a further copy of `id` that a spending plan buys after `n` copies of the same operator
 * shown in the same shop: those copies count as owned (ctx.copies, ctx.owned.bases / counts, ctx.pairs), so the copy
 * is valued as the next copy really is (a pair ticket, or the merge), and the new-operator terms (alliance counts,
 * focus member, board needs) are not counted twice. `freeHand`: her free hand slots once those copies are in hand
 * (prtsHoldMerge's rule). Shares the context's caches and its merge read budget (`_budgetCtx`). A further copy that
 * completes the merge reads its offer with the copies before it counted as owned (predictMergeOffer `ahead`: the
 * stream does not move between buys in one shop), at the position of the shop it is bought in.
 */
function planCopyContext(ctx, id, n, freeHand) {
  if (!(n > 0)) return ctx;
  const gd = ctx.gd;
  const base = gd.baseIdOf(id);
  const had = ctx.copies.get(base) || 0;
  const copies = new Map(ctx.copies);
  copies.set(base, had + n);
  let owned = ctx.owned;
  if (!owned.bases.has(base)) {
    const bases = new Set(owned.bases);
    bases.add(base);
    const counts = new Map(owned.counts);
    for (const b of gd.chess(id)?.bonds || []) counts.set(b, (counts.get(b) || 0) + 1);
    owned = { ...owned, bases, counts };
  }
  const need = gd.mergeCount(base) || 3;
  const pairs = ctx.pairs + (had + 1 < need && had + n + 1 >= need ? 1 : 0);
  return { ...ctx, copies, owned, pairs, ahead: { base, n, freeHand }, _budgetCtx: ctx._budgetCtx || ctx };
}

/**
 * Where a copy of `id` is bought for its merge offer read (row SP16): `shopAt` (the shop's stream position, or null),
 * and in a further copy's context (planCopyContext) the copies before it in the same shop (`ahead`); null when no read
 * applies (another operator's further copy, or no shop position).
 */
function copyOfferAt(ctx, id, shopAt) {
  if (!ctx.ahead) return shopAt;
  if (!shopAt || ctx.ahead.base !== ctx.gd.baseIdOf(id)) return null;
  return { ...shopAt, ahead: ctx.ahead.n };
}

/** True when acquiring `id` completes a merge, counting the copies a plan context holds ahead (planCopyContext). */
function completesIn(ps, ctx, id) {
  const gd = ctx.gd;
  const ahead = ctx.ahead;
  if (!ahead || ahead.base !== gd.baseIdOf(id)) return !!ps.completesChessMerge(id);
  const rec = gd.chess(id);
  if (!rec || rec.isGolden) return false;
  return (ctx.copies.get(ahead.base) || 0) + 1 >= (gd.mergeCount(ahead.base) || 3);
}

/** prtsHoldMerge for `id` in a context that may hold copies ahead (planCopyContext). */
function holdMergeIn(m, ps, ctx, id) {
  const ahead = ctx.ahead;
  if (!ahead || ahead.base !== ctx.gd.baseIdOf(id)) return prtsHoldMerge(m, ps, id);
  return prtsHoldMerge(m, ps, id, { completes: completesIn(ps, ctx, id), freeHand: ahead.freeHand });
}

/**
 * `offerAt` (row SP16): where the acquisition of `id` happens on the shop stream, for a copy that completes a merge
 * ({ rng, taken } for predictMergeOffer; MERGE_OFFER_NOW for one taken now); null values its reward by the tier fallback.
 * `parts` (row SP17): an object the score's funds-dependent term is written to, `parts.pair` = { base, mergeValue,
 * price, at } when the copy holds a pair ticket (`at`: its value at the seat's funds), so a spending plan can value the
 * same copy at the funds it will have on arrival (pairTicketValue) without scoring it again.
 * A context made by planCopyContext (`ctx.ahead`) scores a further copy of one operator bought in the same shop.
 */
export function prtsBuyScore(m, ps, id, ctx, { offerAt = null, parts = null } = {}) {
  const gd = ctx.gd;
  const rec = gd.chess(id);
  if (!rec) return 0;

  const base = gd.baseIdOf(id);
  const ownedCopies = rec.isGolden ? 0 : (ctx.copies.get(base) || 0);
  const need = gd.mergeCount(base) || 3;
  const isDiy = !!rec.diyFor;
  const focus = ctx.focus;
  const seconds = prtsSecondList(ctx);
  const inFocus = !!focus && (rec.bonds || []).includes(focus);
  const econ = analyzeChessGarrisons(m, ps, rec, focus, seconds);
  const prior = nnueUnitPrior(base);

  const focusCount = focus ? (ctx.owned.counts.get(focus) || 0) : 0;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
  const canTakeOffDiy = isDiy && !inFocus && (
    ownedCopies > 0
    || (!ctx.owned.bases.has(base) && ctx.offDiyBases.size === 0 && ctx.eliteCount >= 2
      && (m.round >= 10 || focusCount >= focusTop))
  );

  let s = TIER_POWER[Math.max(1, Math.min(6, rec.tier || 1))] * (rec.isGolden ? 1.8 : 0.75);
  s += prior.hcLift * 36 + prior.layerLift * 18 + (m.round >= 10 ? prior.dpsShare * 28 : prior.dpsShare * 10);
  if (isDiy) {
    if (inFocus || canTakeOffDiy) s += (ownedCopies + 1 >= need || rec.isGolden) ? 28 : 20;
    else s -= 10;
  }

  const hyperFarm = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps);
  if (m.round < gd.bossRound) {
    const visiL = ps.layers?.visiShip || 0;
    const invL = ps.layers?.investShip || 0;
    const visiBlocked = isBondBlocked(m, gd, 'visiShip');
    const investBlocked = isBondBlocked(m, gd, 'investShip');

    // row 6j: a gain counter whose alliance is off works for nothing on this board, so its engine weight is not counted
    s += liveRecurringOf(econ) * 5 + econ.gainLayersActive * 1.4;
    if (m.round <= 12) {
      s += Math.min(18, econ.estLayersPerRound * 0.45) + Math.min(10, econ.estGoldPerRound * 3.5);
    }
    if (econ.gainMorph > 0) s += 38;
    // a gain counter is worth its bonus only while the alliance it stacks is on (row 6j: Grain Buds without Yan)
    if (econ.gainCountLive) s += 26;
    // rows 6j, 6j2, 6p: the stacks it supplies every prep, valued by what they reach on her board (trait reader)
    s += stackSupplyPoints(m, ps, ctx, id).points;
    // row 8d: what it adds to her re-trigger engine (a when-obtained operator her sources fire, a re-trigger operator)
    s += engineBuyValue(m, ps, ctx, id).points;
    if (econ.isRefreshEngine) s += 22;
    if (inFocus && isWantedMultiplierRec(gd, ps, rec, inFocus)) s += 12;
    const sBeforeHyper = s;
    const ownedPieces = ps.allChess();
    if (hyperFarm && m.round >= 7) {
      const owned304 = ownedPieces.filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE).length;
      const wantSwireBank = m.round <= 11 && (!investBlocked || !isBondBlocked(m, gd, 'yanShip')) && owned304 < 4;
      if (wantSwireBank && base === SWIRE_ALTER_BASE) {
        s += (ownedCopies + 1 >= need) ? 58 : 42;
      }
      if (!investBlocked && !ps.bonds?.investShip?.active && (rec.bonds || []).includes('investShip')
        && !ctx.owned.bases.has(base)) {
        s += 55;
      }
      if (!investBlocked && ps.bonds?.investShip?.active && invL < 100 && base === MOUNTAIN_BASE
        && !ctx.owned.bases.has(base)) {
        s += 60;
      }
      const convReady = !!ps.bonds?.investShip?.active || !!ps.bonds?.visiShip?.active || owned304 >= 2;
      if (m.round >= 8 && convReady && !ctx.owned.bases.has(base)) {
        if (base === ASTGENNE_BASE && (!isBondBlocked(m, gd, 'arcaneShip') || !isBondBlocked(m, gd, 'skillfulShip'))) {
          s += 54;
        }
        if (base === DUSK_BASE && (!isBondBlocked(m, gd, 'yanShip') || !isBondBlocked(m, gd, 'arcaneShip'))) {
          s += 48;
        }
      }
      if (!visiBlocked && visiL < 150) {
        const owned501 = ownedPieces.filter((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE && !gd.isGolden(p.id)).length;
        if (base === EXECUTOR_ALTER_BASE && (owned501 < 2 || ownedCopies + 1 >= need)) s += 65;
        if (base === CIVILIGHT_BASE && !ctx.owned.bases.has(base) && owned501 >= 1) s += 48;
        if (base === INES_BASE && !ctx.owned.bases.has(base)) s += 42;
      }
      const hasPrinter = ctx.owned.bases.has(MOUNTAIN_BASE) || ctx.owned.bases.has(INES_BASE)
        || ctx.owned.bases.has(DUSK_BASE) || ctx.owned.bases.has(ASTGENNE_BASE);
      if (base === SARIA_BASE && !ctx.owned.bases.has(base) && hasPrinter && m.round >= 7) s += 40;
      const neededEngines = m.round >= 4 && ps.lp >= 18 ? neededHandEngineBonds(m, ps, rec) : [];
      if (neededEngines.length) s += neededEngines.length >= 2 ? 38 : 26;
    }
    const legacyHyperBonus = s - sBeforeHyper;
    const roleTag = classifyEngineRole(gd, rec);
    let hasObtainEngine = false;
    let hasInBattleEngineStacker = false;
    let hasOwnedPrinter = false;
    let hasPrepStartTrigger = false;
    const obtainEngineBases = new Set(retriggerTable(gd).obtain.map((oid) => gd.baseIdOf(oid)));
    for (const q of ownedPieces) {
      if (!q || q.kind !== 'chess') continue;
      const qb = gd.baseIdOf(q.id);
      if (obtainEngineBases.has(qb)) hasObtainEngine = true;
      const qRec = gd.chess(q.id);
      if (!qRec) continue;
      const qTag = classifyEngineRole(gd, qRec);
      if (qTag.isEnginePrinter) hasOwnedPrinter = true;
      if (qTag.isInBattle && qTag.targetEngineBonds.length > 0) hasInBattleEngineStacker = true;
      if ((qTag.isEnginePrinter && qTag.isPrepStart)
        || (!qTag.isRetrigger && traitsOf(gd, qRec).some(
          (t) => t.event === 'prepStart' && t.rule !== 'copyFront' && t.kind !== 'none' && t.kind !== 'stacks',
        ))) {
        hasPrepStartTrigger = true;
      }
    }
    const copyFinCount = ownedPieces.filter((q) => q?.kind === 'chess' && gd.baseIdOf(q.id) === base).length;
    const multiBonus = prtsDesignatedPolicy(m, ps).engineMultiplierBuyBonus(m, ps, gd, rec, {
      owned: ctx.owned.bases.has(base),
      merges: ownedCopies + 1 >= need,
      roleTag,
      hasObtainEngine,
      hasInBattleEngineStacker,
      hasPrinter: hasOwnedPrinter,
      hasPrepStartTrigger,
      copyFinCount,
    });
    s = sBeforeHyper + Math.max(legacyHyperBonus, multiBonus);
    if (m.round <= 8) s += econ.gainGoldNext * 3 + econ.gainFreeRefresh * 3 + econ.gainEquip * 4;
  }

  if (
    prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps)
    && m.round >= gd.bossRound
    && (hasUnlockedEngine(m, ps, gd) || hasActiveEngineBond(m, ps, gd))
  ) {
    const ownedPiecesAll = ps.allChess().filter((q) => q?.kind === 'chess');
    const roleTagR = classifyEngineRole(gd, rec);
    const hasGoldenBase = ownedPiecesAll.some((q) => gd.baseIdOf(q.id) === base && gd.isGolden(q.id));
    if (roleTagR.isConverter && !hasGoldenBase) {
      const hasUncappedConvTarget = converterTargetBonds(gd, rec).some(
        (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
      );
      if (hasUncappedConvTarget) {
        if (!ctx.owned.bases.has(base)) {
          s += 55;
        } else {
          s += (ownedCopies + 1 >= need) ? 58 : 42;
        }
      }
    }
    if (roleTagR.isCopyPrepFin) {
      const ownedCopyFinCount = ownedPiecesAll.filter((q) => gd.baseIdOf(q.id) === base).length;
      const hasUncappedOwnedConverter = ownedPiecesAll.some((q) => {
        const qRec = gd.chess(q.id);
        if (!qRec || !classifyEngineRole(gd, qRec).isConverter) return false;
        return converterTargetBonds(gd, qRec).some(
          (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
        );
      });
      const hasOwnedPrinterAny = ownedPiecesAll.some((q) => {
        const qRec = gd.chess(q.id);
        return !!qRec && classifyEngineRole(gd, qRec).isEnginePrinter;
      });
      if (ownedCopyFinCount === 0 && (hasOwnedPrinterAny || hasUncappedOwnedConverter)) {
        s += 45;
      } else if (ownedCopyFinCount === 1 && hasUncappedOwnedConverter) {
        s += 38;
      }
    }
  }

  const hasElite = ps.allChess().some((p) => gd.baseIdOf(p.id) === base && gd.isGolden(p.id));
  // a first copy of an operator that merges at 2 copies (data mergeCount) already leaves its merge one copy short, as a
  // pair does for 3: it holds the same pair ticket
  const startsPair = !isDiy && ownedCopies === 0 && need > 1 && ownedCopies + 2 >= need;
  if (!rec.isGolden && (ownedCopies > 0 || startsPair)) {
    const onBoardBase = [...ps.board.values()].some((p) => p?.kind === 'chess' && gd.baseIdOf(p.id) === base);
    const mergeValue = mergeValueOf(m, ps, rec, ctx, econ, { inFocus, isDiy, onBoardBase });
    // row SP16: the reward a copy leads to, net of the copies still to buy (mergeRewardNet); a copy that completes the
    // merge now gains what its predicted offer's best pick is worth above an average pick of that tier
    const net = mergeRewardNet(m, ps, id, ctx, { offerAt });
    // row 6e: a merge held for a higher shop level (prtsHoldMerge) is worth nothing now; the pair waits
    if (ownedCopies + 1 >= need) {
      const held = holdMergeIn(m, ps, ctx, id);
      s += held ? 0 : mergeValue + (net.reward - net.flat);
      // playbook SP18: whether this merge's value rests on a reward she read (prtsMergeOfferRead) or on the tier value,
      // and `guess`: the reward points of that tier value (net.flat), which a merge she has not read only assumes
      if (parts && !held) parts.merge = { read: net.predicted, guess: net.predicted ? 0 : net.flat };
    } else if (isDiy) s += 28;
    else if (ownedCopies + 2 >= need) {
      const pairMerge = Math.max(0, mergeValue - net.cost);
      const pairPrice = gd.chessPrice(base);
      // a further copy of a plan (planCopyContext): the copies before it have left the pool
      const taken = ctx.ahead?.base === base ? ctx.ahead.n : 0;
      const ticket = pairTicketValue(m, ps, base, ctx, pairMerge, pairPrice, { taken });
      s += ticket;
      if (parts) parts.pair = { base, mergeValue: pairMerge, price: pairPrice, taken, at: ticket };
    } else s += 2;
  }

  const offPlanActive = m.round >= 5 && !!focus;
  if (!ctx.owned.bases.has(base)) {
    const focusCount = focus ? (ctx.owned.counts.get(focus) || 0) : 0;
    const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
    const deadFocusPreUnlock = !!focus
      && prtsDesignatedPolicy(m, ps).isDesignatedEngineSeat(m, ps)
      && hasActiveEngineBond(m, ps, gd)
      && !hasUnlockedEngine(m, ps, gd)
      && !ps.bonds?.[focus]?.active
      && (ps.layers?.[focus] || 0) === 0;
    if (inFocus && focusCount < focusTop) {
      const nextTh = nextReachableBondThreshold(gd, ps, focus, focusCount);
      const stepBonus = nextTh > 0 && focusCount >= 3
        ? Math.round(8 * ((focusCount + 1) / nextTh))
        : 0;
      const rawFocusBonus = 36 + stepBonus + (m.round < gd.bossRound && engineFor(m, rec, focus) ? 10 : 0);
      s += deadFocusPreUnlock ? Math.round(rawFocusBonus * 0.35) : rawFocusBonus;
    }
    for (const b of rec.bonds || []) {
      const bond = gd.bond(b);
      if (!bond || isBondBlocked(m, gd, b)) continue;
      const n = ctx.owned.counts.get(b) || 0;
      const th = Array.isArray(bond.thresholds) && bond.thresholds.length ? bond.thresholds : [2];
      const nextHits = th.includes(n + 1);
      // row 6j: turning on an alliance that grows with stacks, with no stack yet and no source for it (this unit
      // included), is worth part of a threshold; the sources come from the trait reader (recurring stack supply)
      const idle = nextHits && n + 1 === th[0] && layerScalingBond(gd, b) && !(ps.layers?.[b] > 0)
        && !(recurringSupply(m, ps, ctx, rec).get(b) > 0) && !ownedSupplyMap(m, ps, ctx).has(b);
      const hitShare = idle ? IDLE_ACTIVATION_SHARE : 1;
      if (seconds.includes(b)) s += nextHits ? 20 * hitShare : 10;
      else if (b === 'investShip' && n < 4 && m.round < gd.bossRound) s += nextHits ? 28 : 14;
      else if (nextHits) {
        const splashScale = offPlanActive && b !== focus ? SPLASH_NEXT_HIT_SCALE : 1;
        s += (bond.isCore ? 14 : 11) * hitShare * splashScale;
      } else if (!bond.isCore && (!offPlanActive || b === focus)) {
        s += 3 + Math.min(4, n * 1.5);
      }
    }
  } else if (hasElite && !(hyperFarm && m.round <= 11 && base === SWIRE_ALTER_BASE)) {
    s -= 12;
  }

  let needGain = null;
  if (ctx.needs) {
    // UV4 / UV16-UV18 with the profile table loaded: the board's measured needs replace the class blocker and anti-air
    // terms below (a shelter-flagged unit fills no holding need; holding past its need adds nothing)
    needGain = prtsNeedGain(m, ps, ctx, id);
    s += needGain.points;
  } else {
    if (isBlockerRec(rec) && ctx.roles.blockers < 2) s += 16;
    if (hitsFlyRec(rec) && ctx.fly > 0 && ctx.roles.antiAir < 2) s += 16;
  }
  if (isHealerRec(rec) && !ctx.hasTeamMedic) {
    s += ctx.roles.healers === 0 && m.round >= 4
      ? 20
      : ctx.roles.healers >= 2 && !isUtilityHealerRec(rec)
        ? -14
        : ctx.roles.healers === 1 && m.round >= 9
          ? 6
          : 0;
  }

  if (offPlanActive) {
    const completingMerge = !rec.isGolden && ownedCopies + 1 >= need;
    if (!completingMerge && !servesChosenOrNeeded(m, ps, ctx, id, { needGain })) {
      s -= OFF_PLAN_BUY_COST;
    }
  }

  if (!rec.isGolden && !isDiy && !inFocus && ownedCopies === 0 && poolHas(m, ps, base)
    && (rec.bonds || []).some((b) => ctx.mateClaims.has(b))) {
    s -= (rec.tier || 1) >= 5 ? 20 : 14;
  }

  return s;
}

/**
 * True for a piece the seat gained after its last prep ended (not on its seen list, `ps.botStrategyState.prts.seen`,
 * written by finishLayout): an operator a mutation cell's transformation or a battle result granted at SETTLE, or one
 * gained at the round start, that no placement step has fielded yet. False before the seat has a seen list (its first
 * prep, a seat just handed to the AI). The salvaged copy of legacy's guard [src: server/match/bot.js:2291 unseen].
 */
function unseenSincePrepEnd(ps, piece) {
  const seen = ps.botStrategyState?.prts?.seen;
  return Array.isArray(seen) && !seen.includes(piece.uid);
}

function sellWeakestPrtsHand(m, ps, chosenSet, ctx, {
  keepPairs = true,
  handOnly = false,
  keepFresh = false,
  keepEngine = true,
  allowPlanProtected = false,
  allowBenchedGolden = false,
} = {}) {
  const gd = ctx.gd;
  const focus = ctx.focus;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
  const focusIncomplete = !!focus && (ctx.owned.counts.get(focus) || 0) < focusTop;

  let worst = null;
  let worstScore = Infinity;
  const candidates = handOnly ? ps.hand : [...(ps.temp || []), ...ps.hand];
  const investorKeep = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);
  const pagerKeep = pagerKeepUids(m, ps);
  const hyperActive = prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps)
    && m.round >= 8
    && (m.round < gd.bossRound
      || (m.round <= (gd.hiddenRound ?? gd.bossRound) && hasUnlockedEngine(m, ps, gd)))
    && hasActiveEngineBond(m, ps, gd);
  const ownedConvTargetBonds = new Set();
  let hasOwnedUncappedConv = false;
  if (hyperActive) {
    for (const q of ps.allChess()) {
      const qr = gd.chess(q.id);
      if (!qr || !classifyEngineRole(gd, qr).isConverter) continue;
      for (const cb of converterTargetBonds(gd, qr)) {
        if (!isBondBlocked(m, gd, cb) && (ps.layers?.[cb] || 0) < BOND_LAYER_CAP) {
          hasOwnedUncappedConv = true;
          if (gd.bond(cb)?.countMode !== 'BOARD_AND_DECK' && !ps.bonds?.[cb]?.active) {
            ownedConvTargetBonds.add(cb);
          }
        }
      }
    }
  }
  const focusActiveNow = !!focus && !!ps.bonds?.[focus]?.active;
  const bankedKeep = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd).keepUids : null;

  for (const piece of candidates) {
    if (!piece || piece.kind !== 'chess') continue;
    if (chosenSet?.has(piece.uid) || investorKeep.has(piece.uid) || pagerKeep.has(piece.uid)) continue;
    if (!allowPlanProtected && !allowBenchedGolden && bankedKeep?.has(piece.uid)) continue;
    if (isSaleLocked(m, ps, piece)) continue;
    // (PRTS split) the pieces this prep protects (planProtected: the round plan's keeps and the protected uids) are
    // never the weakest piece sold for room
    if (!allowPlanProtected && planProtected(m, ps, piece)) continue;
    if ((piece.items || []).length > 0) continue;
    if (!allowBenchedGolden && gd.isGolden(piece.id)) continue;
    if (activeBoardAndDeckDrop(gd, ps, piece, { onlyMeaningful: true })) continue;
    if (keepFresh && (piece.boughtRound === m.round || unseenSincePrepEnd(ps, piece))) continue;
    const rec = gd.chess(piece.id);
    if (!rec || rec.diyFor) continue;

    const base = gd.baseIdOf(piece.id);
    if (keepPairs && (ctx.copies.get(base) || 0) >= 2 && (poolLeftOf(m, ps, base) > 0 || !poolHas(m, ps, base))) continue;

    const econ = analyzeChessGarrisons(m, ps, rec, focus, ctx.seconds);
    if (keepEngine && m.round < gd.bossRound && (econ.benchPassive || econ.isGainCountEngine || econ.isRefreshEngine)) continue;

    const pieceTag = classifyEngineRole(gd, rec);
    const isWantedConv = hyperActive
      && pieceTag.isConverter
      && converterTargetBonds(gd, rec).some(
        (cb) => !isBondBlocked(m, gd, cb)
          && (!!ps.bonds?.[cb]?.active || (gd.tierOf(piece.id) || 1) >= 5 || ownedConvTargetBonds.has(cb)),
      );
    const helpsConvBond = hyperActive
      && ownedConvTargetBonds.size > 0
      && (rec.bonds || []).some((cb) => ownedConvTargetBonds.has(cb));
    const isWantedCopyFin = hyperActive && pieceTag.isCopyPrepFin && hasOwnedUncappedConv;
    if ((keepEngine || (m.round >= gd.bossRound && !allowBenchedGolden)) && (isWantedConv || isWantedCopyFin)) continue;
    if (keepEngine && helpsConvBond) continue;

    const inFocus = !!focus && (rec.bonds || []).includes(focus);
    const keepFocusSingle = focusIncomplete && inFocus && (!hyperActive || focusActiveNow);
    if (keepEngine && keepFocusSingle) continue;

    const focusBonus = (inFocus && (!hyperActive || focusActiveNow)) ? 25 : 0;
    const v = unitStandAloneScore(m, ps, piece, ctx)
      + focusBonus
      + (isWantedConv ? 120 : 0)
      + (pieceTag.isCopyPrepFin ? 120 : 0)
      + (helpsConvBond ? 95 : 0)
      + (bankedKeep?.has(piece.uid) ? 260 : 0)
      + (gd.isGolden(piece.id) ? 500 : 0);
    if (v < worstScore) {
      worstScore = v;
      worst = piece;
    }
  }

  if (!worst) return false;
  return tryAction(() => ps.sell(worst.uid));
}

function activeBoardAndDeckDrop(gd, ps, piece, { onlyMeaningful = false } = {}) {
  const rec = gd.chess(piece?.id);
  if (!rec) return false;
  // the bonds that count the hand are marked by countMode (data/bonds.json: visiShip, miraShip, investShip); their
  // activeType is 'ALL'
  const deckBonds = (rec.bonds || []).filter((b) => {
    const bRec = gd.bond(b);
    if (!bRec || bRec.countMode !== 'BOARD_AND_DECK' || !ps.bonds?.[b]?.active) return false;
    if (!onlyMeaningful) return true;
    const hasRepeat = (bRec.buffs || []).some((bf) => bf?.key === 'bond_layer_char_garrison_bonus');
    return hasRepeat || (ps.layers?.[b] || 0) >= 50;
  });
  if (!deckBonds.length) return false;
  const before = computeBonds(gd, ps);
  const nextBoard = new Map([...ps.board].filter(([, p]) => p.uid !== piece.uid));
  const nextHand = ps.hand.filter((p) => p?.uid !== piece.uid);
  const after = computeBonds(gd, {
    m: ps.m,
    board: nextBoard,
    hand: nextHand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });
  return deckBonds.some((b) => (after[b]?.tier ?? 0) < (before[b]?.tier ?? 0));
}

/**
 * Native PRTS bench retention & junk selling (the sellJunk owner, prtsSellBench, and the planner's branches):
 * preserves chosen board units, item holders (incl. Beacon gifts), Golden Elites, every custom tier 6 operator,
 * band_jesica Kjerag anchors, 0-Touch sustain bases, healthy engine bridges, live pairs, and
 * active BOARD_AND_DECK bond contributors while trimming excess bench/single clutter cleanly. A benched tier 1 elite
 * the full lineup no longer fields is sold (isReplacedLowElite) unless locked or protected.
 */
// Bot tuning (row 6s): junk bench units sold per prep by the bench trim, from round 5.
const BENCH_TRIM_MAX = 4;

export function prtsNativeSellJunk(m, ps, { role = 'anchor' } = {}) {
  if (!ps) return;
  const gd = gdOf(m, ps);
  const ctx = buildContext(m, ps);
  const { set, bench } = prtsChooseLineup(m, ps, ctx, { fast: true });
  const chosenBases = new Set(set.map((p) => gd.baseIdOf(p.id)));
  const plan = planOf(m, ps);
  const ownEffect = bandEffectId(gd, ps.bandId);

  const lockedUids = new Set();
  const { wantCount } = sustainNeedOf(m, ps);
  if (wantCount > 0) {
    const sustainRanked = ps.allChess()
      .filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))
      .sort((a, b) => (gd.isGolden(b.id) ? 100 : 0) + (gd.tierOf(b.id) || 1) * 10
        - ((gd.isGolden(a.id) ? 100 : 0) + (gd.tierOf(a.id) || 1) * 10) || a.uid - b.uid);
    const chosenBases = new Set();
    for (const p of sustainRanked) {
      const b = gd.baseIdOf(p.id);
      if (chosenBases.has(b)) continue;
      chosenBases.add(b);
      if (chosenBases.size >= wantCount) break;
    }
    const primaryBase = sustainRanked.find((p) => chosenBases.has(gd.baseIdOf(p.id)))
      ? gd.baseIdOf(sustainRanked[0].id)
      : null;
    const secondaryProtected = new Set();
    for (const p of sustainRanked) {
      const b = gd.baseIdOf(p.id);
      if (!chosenBases.has(b)) continue;
      if (b === primaryBase) lockedUids.add(p.uid);
      else if (!secondaryProtected.has(b)) {
        secondaryProtected.add(b);
        lockedUids.add(p.uid);
      }
    }
  }

  if (canHoldEngineBridges(m, ps, { role, forBuy: false })) {
    const byBase = new Map();
    for (const p of ps.allChess()) {
      if (p?.kind !== 'chess') continue;
      const rec = gd.chess(p.id);
      if (!rec) continue;
      const activeEngines = (rec.bonds || []).filter((b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b));
      if (!activeEngines.length) continue;
      const base = gd.baseIdOf(p.id);
      const engineBond = obtainRepeatAlliance(gd);
      const rank = (engineBond && activeEngines.includes(engineBond) ? 300 : 0)
        + (activeEngines.includes('visiShip') ? 150 : 0)
        + (activeEngines.includes('miraShip') ? 80 : 0)
        + (gd.isGolden(p.id) ? 100 : 0)
        - (gd.tierOf(p.id) || 1);
      const cur = byBase.get(base);
      if (!cur || rank > cur.rank) byBase.set(base, { p, rank });
    }
    const sortedEng = [...byBase.values()].sort((a, b) => b.rank - a.rank || a.p.uid - b.p.uid);
    const rolePolicy = prtsPolicyForRole(role).rolePolicyConfig();
    const engLimit = m.round < 8
      ? Math.max(1, rolePolicy.earlyProtectEngineMax || 2)
      : Math.max(1, rolePolicy.protectEngineMax || 4);
    for (const { p } of sortedEng.slice(0, engLimit)) lockedUids.add(p.uid);
  }

  // the hyper seat's Investor members, by the seat's own role (the planner may call this with role 'anchor'), and
  // the seat's custom tier 6 operators in every round (customKeepUids)
  for (const uid of saleLockedUids(m, ps)) {
    lockedUids.add(uid);
  }

  // Protect any owned copy whose base matches an unsold frozen-shop target from last round so a frozen merge pair is
  // never broken before prtsBuyFrozenTargets can buy it.
  const st = prtsState(ps);
  const fz = st.freeze;
  if (fz && fz.round === m.round - 1 && Array.isArray(fz.ids) && fz.ids.length && ps.shop?.slots) {
    const frozenBases = new Set();
    for (const s of ps.shop.slots) {
      if (s && !s.sold && s.kind === 'chess' && fz.ids.includes(s.id)) {
        frozenBases.add(gd.baseIdOf(s.id));
      }
    }
    if (frozenBases.size) {
      for (const p of ps.allChess()) {
        if (p?.kind === 'chess' && frozenBases.has(gd.baseIdOf(p.id))) lockedUids.add(p.uid);
      }
    }
  }

  const bankedSet = new Set(Array.isArray(st.bankedUids) ? st.bankedUids : []);
  if (bankedSet.size) {
    const live = new Set(ps.allChess().map((p) => p.uid));
    st.bankedUids = [...bankedSet].filter((uid) => live.has(uid));
  }

  const jesicaBases = new Set();
  const planKeepBases = new Set();
  for (const id of Array.isArray(plan?.keep) ? plan.keep : []) {
    if (id && !gd.isGolden(id)) planKeepBases.add(gd.baseIdOf(id));
  }

  // UV33: only keep the best bench copies of unique focus bases actually needed to reach the next reachable threshold.
  const focusKeepUids = new Set();
  const fieldedFocusBases = new Set();
  if (ctx.focus) {
    for (const p of set) {
      if (p?.kind === 'chess' && pieceBonds(gd, p, m.rules).includes(ctx.focus)) {
        fieldedFocusBases.add(gd.baseIdOf(p.id));
      }
    }
    const focusNextTh = nextReachableBondThreshold(gd, ps, ctx.focus, fieldedFocusBases.size);
    const focusShort = focusNextTh > fieldedFocusBases.size ? focusNextTh - fieldedFocusBases.size : 0;
    if (focusShort > 0) {
      const bestByBase = new Map();
      for (const p of bench) {
        if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) continue;
        const base = gd.baseIdOf(p.id);
        if (chosenBases.has(base) || fieldedFocusBases.has(base)) continue;
        if (!pieceBonds(gd, p, m.rules).includes(ctx.focus)) continue;
        const sc = unitStandAloneScore(m, ps, p, ctx);
        const prev = bestByBase.get(base);
        if (!prev || sc > prev.sc || (sc === prev.sc && p.uid < prev.p.uid)) {
          bestByBase.set(base, { p, sc });
        }
      }
      const ranked = [...bestByBase.values()].sort((a, b) => b.sc - a.sc || a.p.uid - b.p.uid);
      for (const entry of ranked.slice(0, focusShort)) focusKeepUids.add(entry.p.uid);
    }
  }

  // AN3: when a field-control suppressor focus is at or above its threshold before the boss round, preserve the best
  // benched non-focus outsider so the next wave can swap down to supTh - 1 to farm stacks.
  const shortSwapKeepUids = new Set();
  if (ctx.focus && m.round < gd.bossRound) {
    const supTh = fieldControlSuppressorThreshold(gd, ctx.focus);
    if (supTh >= 2 && fieldedFocusBases.size >= supTh) {
      let bestSwap = null;
      for (const p of bench) {
        if (!p || p.kind !== 'chess') continue;
        if (ps.find?.(p.uid)?.area === 'temp') continue;
        const base = gd.baseIdOf(p.id);
        if (chosenBases.has(base)) continue;
        if (pieceBonds(gd, p, m.rules).includes(ctx.focus)) continue;
        const sc = unitStandAloneScore(m, ps, p, ctx);
        if (!bestSwap || sc > bestSwap.sc || (sc === bestSwap.sc && p.uid < bestSwap.p.uid)) {
          bestSwap = { p, sc };
        }
      }
      if (bestSwap) shortSwapKeepUids.add(bestSwap.p.uid);
    }
  }

  // UV33: only keep bench copies of a second alliance while assembling its first threshold (once active on BOARD,
  // extra benched singles are not locked; once active on BOARD_AND_DECK, activeBoardAndDeckDrop protects them).
  const secondKeepUids = new Set();
  for (const b of prtsSecondList(ctx)) {
    if (isBondBlocked(m, gd, b)) continue;
    const bond = gd.bond(b);
    const firstTh = bond?.thresholds?.[0] ?? 2;
    const fieldedSecondBases = new Set();
    for (const p of set) {
      if (p?.kind === 'chess' && pieceBonds(gd, p, m.rules).includes(b)) {
        fieldedSecondBases.add(gd.baseIdOf(p.id));
      }
    }
    const isBoardAndDeck = bond?.countMode === 'BOARD_AND_DECK';
    if (isBoardAndDeck) {
      const ownedSecondBases = new Set(fieldedSecondBases);
      for (const p of bench) {
        if (p?.kind === 'chess' && pieceBonds(gd, p, m.rules).includes(b)) {
          ownedSecondBases.add(gd.baseIdOf(p.id));
        }
      }
      if (ownedSecondBases.size >= firstTh) continue;
    } else if (fieldedSecondBases.size >= firstTh) {
      continue;
    }
    const needCount = Math.max(0, firstTh - fieldedSecondBases.size);
    if (!needCount) continue;
    const bestByBase = new Map();
    for (const p of bench) {
      if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) continue;
      const base = gd.baseIdOf(p.id);
      if (chosenBases.has(base) || fieldedSecondBases.has(base)) continue;
      if (!pieceBonds(gd, p, m.rules).includes(b)) continue;
      const sc = unitStandAloneScore(m, ps, p, ctx);
      const prev = bestByBase.get(base);
      if (!prev || sc > prev.sc || (sc === prev.sc && p.uid < prev.p.uid)) {
        bestByBase.set(base, { p, sc });
      }
    }
    const ranked = [...bestByBase.values()].sort((a, b) => b.sc - a.sc || a.p.uid - b.p.uid);
    for (const entry of ranked.slice(0, needCount)) secondKeepUids.add(entry.p.uid);
  }

  const unitTierPower = (id) => TIER_POWER[Math.max(1, Math.min(6, gd.tierOf(id) || 1))]
    * (gd.isGolden(id) ? 1.95 : 1);
  const minSetTierPower = set.length < ps.deployCap
    ? -Infinity
    : Math.min(...set.map((q) => unitTierPower(q.id)));
  const goldenBeatsWeakest = (base) => {
    if (set.length < ps.deployCap) return true;
    const goldenId = gd.goldenIdOf?.(base);
    return !!goldenId && unitTierPower(goldenId) > minSetTierPower;
  };

  const junk = [];
  const sellList = Array.isArray(plan?.sell) ? plan.sell : [];
  const bankedKeep = isLastMatchRound(m, gd) ? r15BankedBondPlan(m, ps, gd).keepUids : null;
  const goldenBases = new Set();
  let hasConvOrPrinter = false;
  let hasUncappedConvOnSeat = false;
  for (const q of ps.allChess()) {
    if (!q || q.kind !== 'chess') continue;
    if (gd.isGolden(q.id)) goldenBases.add(gd.baseIdOf(q.id));
    const qr = gd.chess(q.id);
    if (!qr) continue;
    const qt = classifyEngineRole(gd, qr);
    if (qt.isEnginePrinter) hasConvOrPrinter = true;
    if (qt.isConverter) {
      hasConvOrPrinter = true;
      if (converterTargetBonds(gd, qr).some((b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP)) {
        hasUncappedConvOnSeat = true;
      }
    }
  }

  for (const p of bench) {
    if (!p || p.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (!c) continue;
    const base = gd.baseIdOf(p.id);
    const bonds = pieceBonds(gd, p, m.rules);

    // Jesica keeps 1 copy of each Kjerag base; locked UIDs and planProtected always stay.
    if (ownEffect === 'band_jesica' && bonds.includes('kjeragShip') && !jesicaBases.has(base)) {
      jesicaBases.add(base);
      continue;
    }
    if (lockedUids.has(p.uid) || planProtected(m, ps, p)) continue;
    if (isReplacedLowElite(m, ps, gd, p, set)) {
      tryAction(() => ps.sell(p.uid));
      continue;
    }

    const isProtected = Boolean(c.isGolden || (p.items || []).length > 0);
    const copies = c.isGolden ? 0 : (ctx.copies.get(base) || 0);
    const need = gd.mergeCount(base) || 3;
    const pairLive = copies + 1 >= need && (poolLeftOf(m, ps, base) > 0 || !poolHas(m, ps, base));
    const pairOdds = hasPairCopyOdds(m, ps, gd, base, copies, need);
    const inFocus = !!ctx.focus && bonds.includes(ctx.focus);
    const soldByPlan = sellList.some((s) => s === p.id || s === base);
    // row 6s: a bench unit whose trait pays while it is held is no junk whatever its tier: a stack source with one of
    // its own alliances active (row 6j: one whose alliances are off stacks nothing), a bench passive, a live gain
    // counter, a refresh engine (analyzeChessGarrisons)
    const benchEcon = analyzeChessGarrisons(m, ps, c, ctx.focus, ctx.seconds);
    const stacksLive = benchEcon.stackPerRound > 0 && [...(benchEcon.stackBonds || [])].some((b) => ps.bonds?.[b]?.active);
    const paysHeld = m.round < gd.bossRound && (stacksLive || benchEcon.benchPassive
      || benchEcon.gainCountLive || benchEcon.isRefreshEngine);
    // UV33: at Shop L1-L3 keep live pairs; at Shop L4+ keep a pair only when fielded, in focus, paying while held,
    // DIY, or when its golden elite would actually upgrade the current lineup.
    const pairCandidate = pairLive && pairOdds;
    const usefulPair = pairCandidate && (
      (ps.shop?.level || 1) <= 3
      || chosenBases.has(base)
      || inFocus
      || paysHeld
      || !!c.diyFor
      || goldenBeatsWeakest(base)
    );
    // UV33: keep T4-T6 bench units at or above the weakest deployed unit's tier power while hand space remains
    // (prevents a single T1 unit on a mid-game board from protecting dead T1-T3 bench clutter while still keeping
    // genuine T4-T6 carries/reward picks safe, and keeping the all-T6-elite takeover control green).
    const strongBenchKeep = set.length >= ps.deployCap
      && (gd.tierOf(p.id) || 1) >= 4
      && unitTierPower(p.id) >= minSetTierPower
      && countFree(ps.hand) >= 2;
    // UV33: unified buy/sell valuation — keep anything protected, a useful pair, an explicit plan keep, a unique bench
    // focus/second piece actually needed for its next threshold, a strong bench carry while hand space remains, a unit
    // paying while held, or an active BOARD_AND_DECK contributor. Pure fund-banking leftovers from last prep only leave
    // when none of those hold.
    const pTag = classifyEngineRole(gd, c);
    const isHyperSeat = prtsEffectivePolicy(m, ps, { rawRole: role }).plannerIsHyperBattery(m, ps);
    const allPieces = ps.allChess();
    const freeHandNow = countFree(ps.hand);
    const inHandNow = ps.hand.includes(p);
    const redundantConv = isRedundantConverter(m, ps, gd, p, allPieces);
    const tightBenchDup = freeHandNow <= 1 && inHandNow && (ctx.copies.get(base) || 0) >= 2;
    const keepUncappedConv = isHyperSeat
      && pTag.isConverter
      && !goldenBases.has(base)
      && !redundantConv
      && !(tightBenchDup && (gd.tierOf(p.id) || 1) <= 4)
      && converterTargetBonds(gd, c).some((b) => isBondActivatable(m, gd, ps, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP);
    const keepCopyFin = isHyperSeat
      && pTag.isCopyPrepFin
      && hasConvOrPrinter
      && (ctx.copies.get(base) || 0) <= 2
      && !tightBenchDup
      && (!isLastMatchRound(m, gd) || hasUncappedConvOnSeat);
    const useful = !soldByPlan && (
      isProtected
      || usefulPair
      || planKeepBases.has(base)
      || focusKeepUids.has(p.uid)
      || shortSwapKeepUids.has(p.uid)
      || secondKeepUids.has(p.uid)
      || strongBenchKeep
      || paysHeld
      || activeBoardAndDeckDrop(gd, ps, p, { onlyMeaningful: true })
      || !!bankedKeep?.has(p.uid)
      || keepUncappedConv
      || keepCopyFin
    );
    if (useful) continue;
    const tierBonus = soldByPlan ? 0 : bankedSet.has(p.uid) ? -50 : 0;
    const score = unitStandAloneScore(m, ps, p, ctx)
      + (nnueUnitPrior(base).hcLift || 0) * 20
      + tierBonus;
    junk.push({ p, v: score, protected: isProtected, banked: bankedSet.has(p.uid), inHand: ps.hand.includes(p) });
  }

  // UV33: no blind bench-slot cap and no blanket low-tier singles sale. Only true dead weight (junk) is trimmed,
  // least valuable first (from round 5 up to BENCH_TRIM_MAX, or whenever the hand has no free slots left).
  // When the hand is full, prioritize unprotected hand junk ahead of displaced board junk so selling frees hand space
  // without mutating board placement during sellJunk.
  const handFull = freeSlot(ps.hand) < 0;
  const freeHandCount = countFree(ps.hand);
  const keepEngine = prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
  const handTight = handFull || (keepEngine && freeHandCount < 2);
  const trimLimit = handTight
    ? Math.max(2 - freeHandCount, BENCH_TRIM_MAX)
    : (m.round >= 5 ? BENCH_TRIM_MAX : 0);
  if (trimLimit > 0) {
    let trimmed = 0;
    const sorted = junk.slice().sort((a, b) => (handTight ? Number(b.inHand) - Number(a.inHand) : 0)
      || (a.v - b.v)
      || (a.p.uid - b.p.uid));
    for (const entry of sorted) {
      if (trimmed >= trimLimit) break;
      if (!entry.protected && ps.find(entry.p.uid) && tryAction(() => ps.sell(entry.p.uid))) trimmed++;
    }
  }
}

/**
 * Frees one hand slot by selling the weakest hand piece outside the chosen lineup and the Investor keep
 * (sellWeakestPrtsHand), pairs kept first, then without that restraint. Returns true when the hand has room.
 * `chosenUids`: the lineup's uids when the caller has already chosen one (else the fast lineup is taken).
 */
export function makePrtsHandRoom(m, ps, ctx = buildContext(m, ps), chosenUids = null) {
  if (freeSlot(ps.hand) < 0) {
    useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
    if (freeSlot(ps.hand) >= 0) return true;
    if (ps.hand.some((p) => p?.kind === 'item')) {
      equipPrtsItemsFull(m, ps);
      if (freeSlot(ps.hand) >= 0) return true;
      equipLooseMorphForHandRoom(m, ps);
      if (freeSlot(ps.hand) >= 0) return true;
    }
  }
  const chosenSet = chosenUids ?? new Set(prtsChooseLineup(m, ps, ctx, { fast: true }).set.map((p) => p.uid));
  if (!sellWeakestPrtsHand(m, ps, chosenSet, ctx, { keepPairs: true, handOnly: true })) {
    if (!sellWeakestPrtsHand(m, ps, chosenSet, ctx, { keepPairs: false, handOnly: true, keepEngine: false })) {
      if (!sellWeakestPrtsHand(m, ps, chosenSet, ctx, {
        keepPairs: false,
        handOnly: true,
        keepEngine: false,
        allowPlanProtected: true,
        allowBenchedGolden: false,
      })) {
        sellWeakestPrtsHand(m, ps, chosenSet, ctx, {
          keepPairs: false,
          handOnly: true,
          keepEngine: false,
          allowPlanProtected: true,
          allowBenchedGolden: true,
        });
      }
    }
  }
  return freeSlot(ps.hand) >= 0;
}

/**
 * The designated hyper seat assembling Investor buys every affordable Investor member the shop shows that it does not
 * own yet (investorShopPick), making hand room first when the hand is full, takes the offers the buys bring and
 * protects its members. A no-op for every other seat. Returns how many members it bought. `hold(idx)`, when given:
 * the funds the spending plan holds (prtsPlanHold, row 6o), which the purchase must leave.
 */
export function buyInvestorMembersFirst(m, ps, { reserve = 0, hold = null } = {}) {
  if (!ps?.shop?.slots) return 0;
  const policy = prtsDesignatedPolicy(m, ps);
  let bought = 0;
  // each purchase adds a member base the seat did not own, so the shop's slot count bounds the loop
  for (let guard = 0; guard < ps.shop.slots.length; guard++) {
    const pick = policy.assemblyShopPick(m, ps, { reserve });
    if (pick < 0) break;
    if (hold) {
      if (policy.shouldBypassHoldForEnginePick(m, ps)) {
        const plan = prtsCurrentPlan(m, ps);
        const levelHold = plan?.level?.kept ? (plan.level.price || 0) : 0;
        if (ps.funds - ps.priceOf(ps.shop.slots[pick]) < Math.max(reserve, levelHold)) break;
      } else if (ps.funds - ps.priceOf(ps.shop.slots[pick]) < hold(pick)) {
        break;
      }
    }
    if (freeSlot(ps.hand) < 0 && !makePrtsHandRoom(m, ps)) break;
    if (!buyMissingInvestorMember(m, ps, { reserve })) break;
    bought++;
    prtsTakeOffers(m, ps);
  }
  if (bought) protectInvestorMembers(m, ps);
  return bought;
}

/**
 * Runs the prep generator `steps` with buyInvestorMembersFirst before its first step and after every yield (each
 * refresh or purchase of the loops here yields), so a missing Investor member a refresh shows is bought before the
 * next refresh discards it or another purchase spends the funds. Yields exactly what `steps` yields.
 */
export function* investorFirstSteps(m, ps, steps, { reserve = 0, hold = null } = {}) {
  if (!steps || typeof steps.next !== 'function') return undefined;
  buyInvestorMembersFirst(m, ps, { reserve, hold });
  let step = steps.next();
  while (!step.done) {
    yield step.value;
    buyInvestorMembersFirst(m, ps, { reserve, hold });
    step = steps.next();
  }
  buyInvestorMembersFirst(m, ps, { reserve, hold });
  return step.value;
}

/**
 * Runs the prep generator `steps` with protectPrtsBenchDiy before its first step and after every yield, so a custom
 * tier 6 operator the legacy buy loop obtains is under planProtected before that loop's next sale (its hand-room
 * sales run in later steps). Yields exactly what `steps` yields.
 */
export function* customKeepSteps(m, ps, steps) {
  if (!steps || typeof steps.next !== 'function') return undefined;
  protectPrtsBenchDiy(m, ps);
  let step = steps.next();
  while (!step.done) {
    yield step.value;
    protectPrtsBenchDiy(m, ps);
    step = steps.next();
  }
  protectPrtsBenchDiy(m, ps);
  return step.value;
}

// Legacy spendDown's refresh cap [src: server/match/bot.js:2597 "At most 4 refreshes"].
const LEGACY_SPEND_DOWN_REFRESHES = 4;

/**
 * Spend-down of the designated hyper seat while it assembles Investor, in place of legacy spendDown: the same rule
 * (bot.js spendDown: leftover funds go on at most 4 refreshes, a free refresh only as the first, none past a frozen
 * shop or a merge-completing copy, none for a band that keeps its funds) with buyInvestorMembersFirst before each
 * refresh and after the last. Returns false (nothing done) for every other seat, which keeps its own spend-down.
 */
export function prtsInvestorSpendDown(m, ps) {
  if (!ps || !prtsDesignatedPolicy(m, ps).wantsEngineSpendDown(m, ps)) return false;
  const gd = gdOf(m, ps);
  if (gd.leftoverKeptBands?.includes(ps.bandId)) return false;
  const reserve = fundsReserveOf(m, ps);
  const maxPaid = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).maxPaidRefreshesForRound(m, ps, gd);
  let paidRefreshes = 0;
  for (let guard = 0; guard < LEGACY_SPEND_DOWN_REFRESHES; guard++) {
    buyInvestorMembersFirst(m, ps, { reserve });
    if (ps.shop.frozen || ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && prtsMergesNow(m, ps, s.id))) {
      break;
    }
    const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (cost > 0 && paidRefreshes >= maxPaid) break;
    if (ps.funds < cost || (cost === 0 && guard > 0) || !tryAction(() => ps.refresh())) break;
    if (cost > 0) paidRefreshes++;
    prtsTakeOffers(m, ps);
  }
  buyInvestorMembersFirst(m, ps, { reserve });
  return true;
}

/**
 * The takeOffers owner for every seat and round: takes the merge reward / special offers by PRTS's own scores
 * (prtsBuyScore and the NNUE board delta for chess, effect classes for items), a missing Investor member first on the
 * assembling hyper seat and a missing Kjerag member on the assembling Jessica seat; a full hand makes room first
 * (makePrtsHandRoom), and a morph that is sold on arrival is sold at once.
 */
/**
 * The pick PRTS takes from one offer and its score: each slot scored by her own valuation (prtsBuyScore and the NNUE
 * board delta for chess from round 8, effect classes for items), a missing Investor member first on the assembling
 * hyper seat and a missing Kjerag member on the assembling Jessica seat. prtsTakeOffers takes this pick, and a merge's
 * predicted offer is valued by it (prtsMergeOfferRead), so the pick she values is the pick she takes. `offerAt` is
 * passed to prtsBuyScore: a reward pick that completes a merge rolls its own offer at once, at the stream it names.
 * { idx, score } (idx -1: nothing to take).
 */
export function prtsOfferPick(m, ps, offer, ctx, { offerAt = null } = {}) {
  const gd = ctx.gd;
  const focus = ctx.focus;
  const boardUnits = m.round >= 8 ? [...ps.board.values()].filter((p) => p?.kind === 'chess') : null;
  const baseNnue = boardUnits ? nnueScoreBoard(m, ps, boardUnits).value : 0;
  let best = -1;
  let bestScore = -Infinity;
  const scores = [];

  (offer?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold) return;
    let sc;
    if (slot.kind === 'item') {
      const rec = gd.item(slot.id);
      const effKey = rec?.buffs?.[0]?.key || '';
      if (!canUseItemPiece(m, ps, slot.id)) sc = -10;
      else if (rec?.canGiveBond) sc = 80;
      else if (effKey === 'use_equip_upgrade_char' || effKey === 'equip_round_start_upgrade_char') sc = 50;
      else if (effKey === 'use_equip_reward_char_chess') sc = 35;
      else if (effKey === 'use_equip_reward_special_goods_char_chess') sc = 30;
      else if (rec?.giveBondId && rec.giveBondId === focus && !gd.leftoverKeptBands?.includes(ps.bandId)) sc = 32;
      else sc = 10 + (gd.tierOf(slot.id) || 1) * 5;
    } else {
      sc = prtsBuyScore(m, ps, slot.id, ctx, { offerAt });
      if (ps.completesChessMerge?.(slot.id) && isHarmfulSupportMerge(m, ps, gd, slot.id)) sc -= 200;
      if (boardUnits && sc > -50) {
        const virtualPiece = { id: slot.id, kind: 'chess', items: [] };
        let trialUnits;
        if (boardUnits.length < ps.deployCap) {
          trialUnits = [...boardUnits, virtualPiece];
        } else {
          let minIdx = 0;
          let minTier = Infinity;
          for (let i = 0; i < boardUnits.length; i++) {
            const t = (gd.tierOf(boardUnits[i].id) || 1) + (gd.isGolden(boardUnits[i].id) ? 10 : 0);
            if (t < minTier) {
              minTier = t;
              minIdx = i;
            }
          }
          trialUnits = boardUnits.slice();
          trialUnits[minIdx] = virtualPiece;
        }
        const delta = (nnueScoreBoard(m, ps, trialUnits).value - baseNnue) * 12;
        sc += Math.max(-10, Math.min(18, delta));
      }
    }
    scores[idx] = sc;
    if (sc > bestScore) {
      bestScore = sc;
      best = idx;
    }
  });

  // the hyper seat assembling Investor takes a member it does not own yet over the scored pick, and so does the
  // solo Jessica seat assembling Kjerag (botPrtsPager.js pagerOfferPick)
  const investorPick = prtsDesignatedPolicy(m, ps).assemblyOfferPick(m, ps, offer);
  const pagerPick = pagerOfferPick(m, ps, offer);
  if (investorPick >= 0) best = investorPick;
  else if (pagerPick >= 0) best = pagerPick;
  return { idx: best, score: best >= 0 ? (scores[best] ?? bestScore) : -Infinity };
}

// Bot tuning (row SP16, bounds): the merges of one shop whose orders are compared (2 merges: 2 orders, 4 offer reads).
export const MERGE_ORDER_MAX = 2;
// Bot tuning: merge read lines in her trace per prep (the theater's thoughts).
const MERGE_TRACE_PREP_MAX = 4;

/**
 * Row SP16: which of the live shop's merges she takes first when she can take two this step. Each order is valued by
 * the picks of the offers it rolls: the first merge's offer from the stream as it stands, the second's from the stream
 * that offer leaves, with the copies the first merge and its pick take (prtsMergeOfferRead). The order with the higher
 * sum goes first. Read at the moment of acting (the same generator step as the buy), so it is exact on the shared stream
 * too (mergeReadHolds). Null when fewer than two merges pass the merge step's gate (`hold(idx)`) and are affordable
 * together, when a read is
 * not possible, or when the first pick lands on the other merge's base. { first, second, total, other, reads }.
 */
export function prtsMergeOrder(m, ps, ctx, { hold = null } = {}) {
  const gd = ctx.gd;
  const cands = [];
  (ps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess' || cands.length >= MERGE_ORDER_MAX) return;
    if (!prtsMergesNow(m, ps, slot.id) || cands.some((c) => c.base === gd.baseIdOf(slot.id))) return;
    const price = ps.priceOf(slot);
    // the same gate as the buy loop's merge step: what the spending plan holds for its other buys stays
    if (price > ps.funds || (hold && ps.funds - price < hold(idx))) return;
    cands.push({ idx, id: slot.id, base: gd.baseIdOf(slot.id), price });
  });
  if (cands.length < 2) return null;
  const [a, b] = cands;
  if (a.price + b.price > ps.funds) return null;
  const orderTotal = (x, y) => {
    const first = prtsMergeOfferRead(m, ps, x.id, ctx, MERGE_OFFER_NOW);
    if (!first || gd.baseIdOf(first.pickId) === y.base) return null;
    const taken = new Map(first.offer.taken);
    const pickBase = gd.baseIdOf(first.pickId);
    taken.set(pickBase, (taken.get(pickBase) || 0) + 1);
    const second = prtsMergeOfferRead(m, ps, y.id, ctx, { rng: first.offer.rng, taken });
    return second ? { first: x.idx, second: y.idx, total: first.score + second.score, reads: [first, second] } : null;
  };
  const ab = orderTotal(a, b);
  const ba = orderTotal(b, a);
  if (!ab || !ba) return null;
  const win = ba.total > ab.total + 1e-9 ? ba : ab;
  const lose = win === ab ? ba : ab;
  return { ...win, other: lose.total };
}

/**
 * Row SP16: before she buys a merge she read, the pick she valued it by is kept (prtsState mergeWant: the round, the
 * offer's operators and the pick), so prtsTakeOffers takes that pick from that offer when it rolls as read, though the
 * merge itself changes her board before she picks. Cleared by the pick, or by a read that is not possible. `id`: the
 * operator whose acquisition completes the merge (a shop card's, or the result of an item line, row SP17).
 */
function rememberMergeWant(m, ps, ctx, id) {
  const read = id ? prtsMergeOfferRead(m, ps, id, ctx, MERGE_OFFER_NOW) : null;
  prtsState(ps).mergeWant = read ? { round: m.round, ids: read.offer.ids.slice(), pickId: read.pickId } : null;
}

/** The index of the remembered pick (rememberMergeWant) in `offer`, or -1 when it is not the offer she read. */
function mergeWantIdx(m, ps, offer) {
  const want = prtsState(ps).mergeWant;
  if (!want || want.round !== m.round || offer?.source !== 'merge') return -1;
  const ids = (offer.slots || []).map((s) => s?.id);
  if (ids.length !== want.ids.length || ids.some((id, i) => id !== want.ids[i])) return -1;
  const idx = ids.indexOf(want.pickId);
  return idx >= 0 && !offer.slots[idx].sold ? idx : -1;
}

/**
 * Row SP16 trace: one thoughts line when she buys a merge whose offer she read (what it will offer, which pick she
 * wants) and, when two merges were ordered, the order and its gain. At most MERGE_TRACE_PREP_MAX lines a prep; untraced
 * matches and the planner's copies do nothing. `id`: the operator that completes the merge; `via`: the item whose
 * result it is (an item line, row SP17), else null.
 */
function noteMergeRead(m, ps, ctx, id, ordered, via = null) {
  if (!m?.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  if (st.mergeTrace?.round !== m.round) st.mergeTrace = { round: m.round, n: 0 };
  if (st.mergeTrace.n >= MERGE_TRACE_PREP_MAX) return;
  const read = id ? prtsMergeOfferRead(m, ps, id, ctx, MERGE_OFFER_NOW) : null;
  if (!read) return;
  st.mergeTrace.n++;
  const gd = ctx.gd;
  const nameOf = (x) => gd.chess(x)?.appellation || x;
  const viaName = via ? ` via ${gd.item(via)?.name || via}` : '';
  let reason = `merge ${nameOf(id)}${viaName}: offer ${read.offer.ids.map(nameOf).join(', ')} (tier ${read.offer.tier}); `
    + `wants ${nameOf(read.pickId)} (${traceNum(read.score)})`;
  if (ordered) {
    const then = ps.shop.slots[ordered.second];
    reason += `; first, then ${nameOf(then?.id)}: ${traceNum(ordered.total)} vs ${traceNum(ordered.other)} the other way`;
  }
  emitPrtsTrace(m, ps, { stage: 'MERGE', goal: 'Merge offer read ahead', reason, econGate: `${ps.funds}g` });
}

export function prtsTakeOffers(m, ps, { dropOnFail = true, freeHandRoom = null } = {}) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const cachedModel = ps.offers?.length ? fieldModel(m, ps) : null;

  for (let guard = 0; guard < 20 && ps.offers?.length; guard++) {
    const offer = ps.offers[0];
    const ctx = buildContext(m, ps, cachedModel);
    // row SP16: the offer of a merge she read gives the pick she valued it by (rememberMergeWant); any other offer is
    // scored now, and a pick that completes a merge rolls its offer from the stream as it stands
    const wanted = mergeWantIdx(m, ps, offer);
    const best = wanted >= 0 ? wanted : prtsOfferPick(m, ps, offer, ctx, { offerAt: MERGE_OFFER_NOW }).idx;
    if (wanted >= 0) prtsState(ps).mergeWant = null;

    if (best < 0) break;
    if (freeSlot(ps.hand) < 0) (freeHandRoom ? freeHandRoom() : makePrtsHandRoom(m, ps, ctx));

    const picked = offer.slots[best];
    const pickedRec = picked.kind === 'chess' ? gd.chess(picked.id) : null;
    const shouldSellMorph = sellOnArrivalMorph(m, ps, pickedRec, focus);
    const before = shouldSellMorph ? new Set(ps.allChess().map((p) => p.uid)) : null;

    if (!tryAction(() => ps.pickReward(best))) {
      if (!dropOnFail || ps._prtsNoDropOffers) break;
      ps.offers.shift();
      ps.dirty?.();
      continue;
    }

    if (before) {
      const fresh = ps.allChess().find((p) => !before.has(p.uid) && p.id === picked.id && !gd.isGolden(p.id));
      if (fresh && !isSaleLocked(m, ps, fresh)) tryAction(() => ps.sell(fresh.uid));
    }
  }
  protectInvestorMembers(m, ps);
}

/**
 * A tier 1 elite the full lineup no longer fields (a higher-tier operator took its slot) and that serves nothing from
 * the bench: no items, no 自选, no hand-counted bond. Humans sell it once replaced; it sells for 1 like any operator.
 */
function isReplacedLowElite(m, ps, gd, piece, set) {
  if (m.round < 7 || m.round >= gd.bossRound || set.length < ps.deployCap) return false;
  if (!gd.isGolden(piece.id) || (gd.tierOf(piece.id) || 1) !== 1) return false;
  const rec = gd.chess(piece.id);
  if (!rec || rec.diyFor || (piece.items || []).length > 0) return false;
  const countsHand = (rec.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && !isBondBlocked(m, gd, b));
  return !countsHand;
}

/**
 * The older native bench sale, not wired (the sellJunk owner is prtsSellBench); package 4 removes it once nothing
 * reads it.
 */
export function prtsSellJunk(m, ps) {
  if (!ps) return;
  buildPrtsRoundPlan(m, ps);
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  prtsTakeOffers(m, ps);

  const ctx = buildContext(m, ps);
  const gd = ctx.gd;
  const focus = ctx.focus;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
  const focusIncomplete = !!focus && (ctx.owned.counts.get(focus) || 0) < focusTop;
  const { set, bench } = prtsChooseLineup(m, ps, ctx, { fast: true });
  const chosenSet = new Set(set.map((p) => p.uid));

  const effPolicy = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role });
  const hyperFarm = effPolicy.isHyperFarmingActive(m, ps);
  const visiL = ps.layers?.visiShip || 0;
  const invL = ps.layers?.investShip || 0;
  const has501 = ps.allChess().some((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE);
  const owned501 = ps.allChess().filter((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE && !gd.isGolden(p.id)).length;
  const owned304 = ps.allChess().filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE).length;
  const ownedMtn = ps.allChess().filter((p) => gd.baseIdOf(p.id) === MOUNTAIN_BASE && !gd.isGolden(p.id)).length;
  const hasGoldenMtn = ps.allChess().some((p) => gd.baseIdOf(p.id) === MOUNTAIN_BASE && gd.isGolden(p.id));
  const ownedDusk = ps.allChess().filter((p) => gd.baseIdOf(p.id) === DUSK_BASE && !gd.isGolden(p.id)).length;
  const hasGoldenDusk = ps.allChess().some((p) => gd.baseIdOf(p.id) === DUSK_BASE && gd.isGolden(p.id));
  const ownedAstgenne = ps.allChess().filter((p) => gd.baseIdOf(p.id) === ASTGENNE_BASE && !gd.isGolden(p.id)).length;
  const hasGoldenAstgenne = ps.allChess().some((p) => gd.baseIdOf(p.id) === ASTGENNE_BASE && gd.isGolden(p.id));
  const ownedSaria = ps.allChess().filter((p) => gd.baseIdOf(p.id) === SARIA_BASE).length;
  const investAct = !!ps.bonds?.investShip?.active;
  const visiAct = !!ps.bonds?.visiShip?.active;
  const yanOrArcAct = !!ps.bonds?.yanShip?.active || !!ps.bonds?.arcaneShip?.active;
  const arcOrSkillAct = !!ps.bonds?.arcaneShip?.active || !!ps.bonds?.skillfulShip?.active;
  const hasActivePrinter = ps.allChess().some((p) => {
    const pb = gd.baseIdOf(p.id);
    if (pb === MOUNTAIN_BASE) return investAct;
    if (pb === SANTALLA_BASE || pb === INES_BASE) return visiAct;
    if (pb === DUSK_BASE) return yanOrArcAct;
    if (pb === ASTGENNE_BASE) return arcOrSkillAct;
    return false;
  });

  const keep = [];
  const disposable = [];
  const investorKeep = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);

  for (const piece of bench) {
    if (!piece || piece.kind !== 'chess' || chosenSet.has(piece.uid) || investorKeep.has(piece.uid)) continue;
    const rec = gd.chess(piece.id);
    if (!rec) continue;

    if (isReplacedLowElite(m, ps, gd, piece, set)) {
      tryAction(() => ps.sell(piece.uid));
      continue;
    }

    if ((piece.items || []).length > 0 || rec.diyFor || gd.isGolden(piece.id) || piece.boughtRound === m.round) {
      keep.push({ piece, score: 500 + unitStandAloneScore(m, ps, piece, ctx) });
      continue;
    }

    if (sellOnArrivalMorph(m, ps, rec, focus)) {
      disposable.push({ piece, score: -100 });
      continue;
    }

    const base = gd.baseIdOf(piece.id);
    const copies = ctx.copies.get(base) || 0;
    const need = gd.mergeCount(base) || 3;
    const pairLive = copies + 1 >= need && (poolLeftOf(m, ps, base) > 0 || !poolHas(m, ps, base));
    const econ = analyzeChessGarrisons(m, ps, rec, focus, ctx.seconds);
    const isUniqueBase = !bench.some((other) => other && other.uid !== piece.uid && gd.baseIdOf(other.id) === base)
      && ![...ps.board.values()].some((other) => other && gd.baseIdOf(other.id) === base);
    const countsDeck = (rec.bonds || []).some((b) => {
      const bond = gd.bond(b);
      if (bond?.countMode !== 'BOARD_AND_DECK' || isBondBlocked(m, gd, b)) return false;
      if (m.round >= gd.bossRound) return ps.bonds?.[b]?.active && (ps.layers?.[b] || 0) >= 20;
      // the hyper's engine alliance, read from the alliance table (playbook UV32 (e): no alliance id here)
      return isPrtsSecond(ctx, b) || effPolicy.countsEngineAllianceInDeck(b, obtainRepeatAlliance(gd)) || ps.bonds?.[b]?.active;
    }) && isUniqueBase;
    const needInvBridge = !isBondBlocked(m, gd, 'investShip')
      && (rec.bonds || []).includes('investShip')
      && isUniqueBase
      && (!investAct || (ps.bonds.investShip.count || 0) <= (gd.bond('investShip')?.thresholds?.[0] ?? 3));
    const needVisiBridge = !isBondBlocked(m, gd, 'visiShip')
      && (rec.bonds || []).includes('visiShip')
      && isUniqueBase
      && (!visiAct || (ps.bonds.visiShip.count || 0) <= (gd.bond('visiShip')?.thresholds?.[0] ?? 2));
    const keepHyperRig = hyperFarm && m.round >= 7 && (
      needInvBridge
      || needVisiBridge
      || (!isBondBlocked(m, gd, 'investShip') && invL < 100 && base === MOUNTAIN_BASE && (isUniqueBase || (!hasGoldenMtn && ownedMtn <= 2)))
      || (m.round <= 11 && (!isBondBlocked(m, gd, 'investShip') || !isBondBlocked(m, gd, 'yanShip'))
        && base === SWIRE_ALTER_BASE && owned304 <= 3)
      || (!isBondBlocked(m, gd, 'visiShip') && visiL < 150 && (
        (base === EXECUTOR_ALTER_BASE && owned501 <= 2)
        || ((base === SANTALLA_BASE || base === INES_BASE || (base === CIVILIGHT_BASE && has501)) && isUniqueBase)
      ))
      || (m.round >= 8 && (investAct || visiAct || owned304 >= 2)
        && ((base === DUSK_BASE && !hasGoldenDusk && ownedDusk <= 2 && (!isBondBlocked(m, gd, 'yanShip') || !isBondBlocked(m, gd, 'arcaneShip')))
          || (base === ASTGENNE_BASE && !hasGoldenAstgenne && ownedAstgenne <= 2 && (!isBondBlocked(m, gd, 'arcaneShip') || !isBondBlocked(m, gd, 'skillfulShip')))))
      || (base === SARIA_BASE && ownedSaria <= 2 && hasActivePrinter)
    );
    const inFocus = !!focus && (rec.bonds || []).includes(focus);
    const focusUnique = focusIncomplete && inFocus && copies === 1;
    const keepEngine = m.round < gd.bossRound && (econ.benchPassive || econ.isGainCountEngine || econ.isRefreshEngine);

    const needTank = inFocus && isBlockerRec(rec) && ctx.roles.blockers < 2;
    if (m.round >= 9 && m.round < gd.bossRound && (rec.tier || 1) <= 2 && copies < 2
      && !inFocus && !countsDeck && !keepHyperRig && !econ.benchPassive && !econ.isGainCountEngine && !econ.isRefreshEngine && !needTank) {
      tryAction(() => ps.sell(piece.uid));
    } else if (countsDeck || keepHyperRig || keepEngine || focusUnique || pairLive || needTank) {
      keep.push({
        piece,
        protectCore: focusUnique || countsDeck || keepHyperRig || needTank,
        score: (keepHyperRig ? 280 : 0) + (focusUnique ? 240 : 0) + (needTank ? 220 : 0) + (pairLive ? 160 : 0)
          + (keepEngine ? 140 : 0) + unitStandAloneScore(m, ps, piece, ctx),
      });
    } else if (focusIncomplete && inFocus && !bench.some((other) => other && other.uid !== piece.uid && gd.baseIdOf(other.id) === base)
      && ![...ps.board.values()].some((other) => other && gd.baseIdOf(other.id) === base)) {
      keep.push({
        piece,
        protectCore: true,
        score: 260 + unitStandAloneScore(m, ps, piece, ctx),
      });
    } else if (m.round >= 7 && (rec.tier || 1) <= 2 && copies < 2) {
      tryAction(() => ps.sell(piece.uid));
    } else {
      disposable.push({ piece, score: unitStandAloneScore(m, ps, piece, ctx) });
    }
  }

  for (const { piece } of disposable) {
    if (piece.boughtRound === m.round) continue;
    if (m.round >= 5 || disposable.length > 2) {
      tryAction(() => ps.sell(piece.uid));
    }
  }

  const budget = m.isSolo ? 6 : 5;
  if (keep.length > budget) {
    keep.sort((a, b) => b.score - a.score);
    for (const entry of keep.slice(budget)) {
      const { piece, protectCore } = entry;
      if (protectCore || piece.items?.length || gd.chess(piece.id)?.diyFor || gd.isGolden(piece.id) || piece.boughtRound === m.round) continue;
      tryAction(() => ps.sell(piece.uid));
    }
  }
}

function lineupUpgradeGain(m, ps, chessId, ctx, cur) {
  const probe = { uid: -1, kind: 'chess', id: chessId, items: [] };
  const handRoom = Math.max(0, countFree(ps.hand) - 1);
  const probeStandalone = new Map(cur.standalone || []);
  probeStandalone.set(-1, unitStandAloneScore(m, ps, probe, ctx));
  let bestScore = cur.score;
  for (let i = 0; i < cur.set.length; i++) {
    const trial = cur.set.slice();
    trial[i] = probe;
    const sc = lineupScore(m, ps, trial, ctx, handRoom, probeStandalone);
    if (sc > bestScore) bestScore = sc;
  }
  return bestScore - cur.score;
}

/** Copies a shop roll at `level` draws from: every pool copy left of tier <= level (pool.js roll, copy-weighted). */
function shopPoolCopies(m, level) {
  let total = 0;
  for (const entry of m.pool?.entries?.values() || []) {
    if (entry.left > 0 && entry.tier <= level) total += entry.left;
  }
  return total;
}

/**
 * Chance the shop shows at least one more copy of `base` by the next round's shop. One roll fills
 * gd.shopSlots(level).chess slots, each a copy-weighted draw over the pool's copies of tier <= shop level
 * (player/economy.js _rollChessSlot, pool.js roll). The rolls counted: the refreshes the seat's funds pay for in this
 * prep (after `price`), its free refreshes and the next round-start roll (none from the boss round on). Row SP17:
 * `funds` / `free` stand for the funds and free refreshes she has when she buys the copy (a spending plan's card after
 * its refreshes: what is left on arrival); they default to the seat's own. `taken`: copies of `base` the plan buys
 * before this one, out of the pool by then.
 */
function nextCopyChance(m, ps, base, ctx, price = 0, { funds = ps.funds, free = ps.shop.freeRefreshes || 0, taken = 0 } = {}) {
  const gd = ctx.gd;
  const lv = ps.shop.level;
  const entry = m.pool?.entries?.get(base);
  const left = (entry?.left ?? 0) - taken;
  if (!entry || left <= 0 || entry.tier > lv) return 0;
  const total = shopPoolCopies(m, lv) - taken;
  if (!(total > 0)) return 0;
  const perRoll = 1 - (1 - left / total) ** gd.shopSlots(lv).chess;
  const paidRefreshes = Math.floor(Math.max(0, funds - price) / Math.max(1, gd.refreshPrice));
  const nextRoundRoll = m.round < gd.bossRound ? 1 : 0;
  const rolls = paidRefreshes + Math.max(0, free) + nextRoundRoll;
  return 1 - (1 - perRoll) ** rolls;
}

/**
 * Pair ticket: the buy-score value of holding a pair. A completed merge is worth `mergeValue` in prtsBuyScore (the elite
 * plus the merge reward of tier min(level + 1, 6), gamedata.js rewardOffer / player/acquire.js pushRewardOffer); a pair
 * is worth that times the chance the third copy shows up in time. A pair whose last copy is unlikely (late rounds, few
 * copies left, a low shop level against a wide pool) is worth little, so a tier 1 pair stops drawing buys on its own.
 * `at` ({ funds, free, taken }, row SP17): the funds and free refreshes on hand when the copy is bought and the copies
 * of `base` taken by the plan's buys before it (nextCopyChance).
 */
export function pairTicketValue(m, ps, base, ctx, mergeValue, price = 0, at = undefined) {
  return nextCopyChance(m, ps, base, ctx, price, at) * mergeValue;
}

function refreshMergeEv(m, ps, ctx) {
  const gd = ctx.gd;
  const lv = ps.shop.level;
  const total = shopPoolCopies(m, lv);
  if (!(total > 0)) return 0;

  const slots = gd.shopSlots(lv).chess;
  let ev = 0;
  for (const [base, count] of ctx.copies) {
    const e = m.pool.entries.get(base);
    if (!e || e.left <= 0 || e.tier > lv) continue;
    const rec = gd.chess(base);
    const pShop = 1 - (1 - e.left / total) ** slots;
    const isKeeper = (ctx.focus && (rec?.bonds || []).includes(ctx.focus))
      || !!rec?.diyFor || (gd.tierOf(base) || 1) >= Math.max(3, lv - 1);
    if (count + 1 >= (gd.mergeCount(base) || 3)) ev += pShop * 36;
    else if (isKeeper) ev += pShop * 8;
  }
  const fCount = ctx.focus ? (ctx.owned.counts.get(ctx.focus) || 0) : 0;
  const fTop = ctx.focus ? topBondThreshold(gd, ctx.focus) : Infinity;
  if (ctx.focus && fCount >= 2 && fCount < fTop) {
    let miss = 1;
    for (const entry of m.pool?.entries?.values() || []) {
      if (entry.left <= 0 || entry.tier > lv || ctx.owned.bases.has(entry.id)) continue;
      if ((gd.chess(entry.id)?.bonds || []).includes(ctx.focus)) {
        miss *= (1 - entry.left / total) ** slots;
      }
    }
    ev += (1 - miss) * 20;
  }
  return ev;
}

/**
 * The shop slot worth a stack / gold cycle (bought for what obtaining it gives, then sold again by prtsBuyLoopSteps
 * unless it is kept), or -1. Never a custom tier 6 operator: the seat keeps every one it owns (customKeepUids), so one
 * bought as cycle fodder would stay on the bench. `hold(idx)`, when given: the funds the spending plan holds (row 6o,
 * prtsPlanHold); a cycle buy whose price would go below it is not taken (the unit may be kept, so its sale is not
 * counted on).
 */
export function findCycleCandidate(m, ps, ctx, { hold = null } = {}) {
  const gd = ctx.gd;
  if (m.round < 3 || m.round >= gd.bossRound || freeSlot(ps.hand) < 0) return -1;
  const bankReserve = fundsReserveOf(m, ps);

  let bestSlot = -1;
  let bestEfficiency = 0;

  ps.shop.slots.forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    if (isCustomKeepId(gd, slot.id)) return;
    // row 6e: a cycle buy of a held pair's third copy would merge it on arrival
    if (prtsHoldMerge(m, ps, slot.id)) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds || (hold && ps.funds - price < hold(idx))) return;
    const rec = gd.chess(slot.id);
    if (!rec) return;

    const econ = analyzeChessGarrisons(m, ps, rec, ctx.focus, ctx.seconds);

    if (econ.gainMorph > 0 && ps.funds - price >= 0) {
      const score = 1000 * econ.gainMorph;
      if (score > bestEfficiency) { bestEfficiency = score; bestSlot = idx; }
      return;
    }

    if (bankReserve > 0 && ps.funds - (price - 1) < bankReserve) return;

    // Rows 6h, 6h2, 6h3: a buy-and-sell is taken only when what the events pay on her board (the trait reader: its
    // obtain traits under the obtain repeat, the board's counters of obtains and funds spent, its sale and sale
    // traits; stacks at what they reach) comes to more than its price. Break-even is not taken, and a free refresh
    // counts its refresh price only (Provence alone breaks even: 2 for the sale and the refresh against 2).
    const net = traitBuyValues(m, ps, ctx, slot.id, price).buySell;
    if (!(net > 1e-9) || ps.funds - price < 0) return;
    const eff = 500 + net * 20;
    if (eff > bestEfficiency) { bestEfficiency = eff; bestSlot = idx; }
  });

  return bestSlot;
}

/**
 * True when the hand is full and PRTS may sell none of its hand pieces to make room: every hand slot holds an item, a
 * piece she locks (isSaleLocked) or one this prep protects (planProtected). A shop refresh then shows cards she cannot
 * buy, so the refresh loops spend nothing on paid refreshes.
 */
export function prtsHandStuck(m, ps) {
  if (freeSlot(ps.hand) >= 0) return false;
  return !ps.hand.some((p) => p && p.kind === 'chess' && !isSaleLocked(m, ps, p) && !planProtected(m, ps, p));
}

// The full-board gate's lineup gain below which a new operator is not bought onto a full board (the value the gate
// in evalShopChess has always used; bot tuning)
const FULL_BOARD_GAIN = 2.5;

/**
 * The buy loop's value of one shop operator card (live or peeked), or null when the loop would not buy it: the buy
 * score less its net price, with the full-board gates (a lineup upgrade or a pair worth keeping), +10 while the board
 * has room. Row 6r: a card whose price is no more than its sale value (chess.json sellPrice; Minimalist, garrison_13_a,
 * buys for 1 and sells for 1) costs nothing to hold, so its price is not taken off. `funds` stands for the seat's funds
 * when it would buy the card. `offerAt` (row SP16): where on the shop stream the card is bought, for the reward offer of
 * a copy that completes a merge (prtsBuyScore); a card of the live shop defaults to now.
 * `unreadMerge`: it completes a merge valued by the tier value (no reward read), `guess` the reward points that value
 * assumes; `protect`: a needed new main-alliance member (playbook SP18, neededMember).
 * @returns {{ sc: number, price: number, merges: boolean, forceBuy: boolean, bypassEv: boolean,
 *   unreadMerge: boolean, guess: number, protect: boolean } | null}
 */
function evalShopChess(m, ps, slot, ctx, {
  fillOnly = false, reserve = 0, boardFull, cur, funds = ps.funds, offerAt = undefined, price: priceAt = null,
}) {
  const gd = ctx.gd;
  const rec = gd.chess(slot.id);
  if (!rec) return null;
  // `priceAt`: the price a spending plan pays (step 4: without a once-per-round token)
  const price = priceAt ?? ps.priceOf(slot);
  const focusCount = ctx.focus ? (ctx.owned.counts.get(ctx.focus) || 0) : 0;
  const focusTop = ctx.focus ? topBondThreshold(gd, ctx.focus) : Infinity;
  const focusNeedMember = !!ctx.focus && focusCount < focusTop;
  const base = gd.baseIdOf(slot.id);
  const ownedCopies = rec.isGolden ? 0 : (ctx.copies.get(base) || 0);
  // row 6e: the third copy of a pair held for a higher shop level is not bought (the game merges it on arrival)
  if (holdMergeIn(m, ps, ctx, slot.id)) return null;
  const merges = completesIn(ps, ctx, slot.id);
  const isDiy = !!rec.diyFor;
  const inFocus = !!ctx.focus && (rec.bonds || []).includes(ctx.focus);
  const focusNew = focusNeedMember && inFocus && !ctx.owned.bases.has(base);
  const isFocusDiy = isDiy && inFocus;
  const wantOffDiy = isDiy && !inFocus && (
    ownedCopies > 0
    || (!ctx.owned.bases.has(base) && ctx.offDiyBases.size === 0 && ctx.eliteCount >= 2
      && (m.round >= 10 || !focusNeedMember))
  );
  const econ = analyzeChessGarrisons(m, ps, rec, ctx.focus, ctx.seconds);
  const hyperFarm = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps);
  const owned304Loop = ps.allChess().filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE).length;
  const isEngineCarrierR5 = hyperFarm
    && ((rec.bonds || []).some((b) => ENGINE_BONDS.includes(b) && !isBondBlocked(m, gd, b) && !ps.bonds?.[b]?.active)
      || (m.round <= 11 && (!isBondBlocked(m, gd, 'investShip') || !isBondBlocked(m, gd, 'yanShip'))
        && base === SWIRE_ALTER_BASE && owned304Loop < 4)
      || (m.round >= 8 && (!!ps.bonds?.investShip?.active || !!ps.bonds?.visiShip?.active || owned304Loop >= 2)
        && (base === DUSK_BASE || base === ASTGENNE_BASE))
      || (base === EXECUTOR_ALTER_BASE && !isBondBlocked(m, gd, 'visiShip') && (ps.layers?.visiShip || 0) < 150)
      || (base === MOUNTAIN_BASE && !isBondBlocked(m, gd, 'investShip') && (ps.layers?.investShip || 0) < 100));
  const wantHandEngine = hyperFarm
    && ((neededHandEngineBonds(m, ps, rec).length > 0 && countFree(ps.hand) >= 2)
      || (isEngineCarrierR5 && countFree(ps.hand) >= 2));

  if (fillOnly && boardFull && !merges && !focusNew && !isFocusDiy && !wantOffDiy && !wantHandEngine) return null;
  if (boardFull && !merges && funds - price < reserve) return null;

  const netPrice = price <= Number(rec.sellPrice ?? 1) ? 0 : price;
  // a further copy of a plan (ctx.ahead) reads its offer with the copies before it in the same shop counted as owned
  // (copyOfferAt; the stream does not move between buys in one shop)
  const shopAt = offerAt !== undefined ? offerAt : ((ps.shop?.slots || []).includes(slot) ? MERGE_OFFER_NOW : null);
  const at = copyOfferAt(ctx, slot.id, shopAt);
  const parts = {};
  let sc = prtsBuyScore(m, ps, slot.id, ctx, { offerAt: at, parts }) - netPrice;
  const deadFocusPreUnlock = !!ctx.focus
    && prtsDesignatedPolicy(m, ps).isDesignatedEngineSeat(m, ps)
    && hasActiveEngineBond(m, ps, gd)
    && !hasUnlockedEngine(m, ps, gd)
    && !ps.bonds?.[ctx.focus]?.active
    && (ps.layers?.[ctx.focus] || 0) === 0;
  const focusNextTh = ctx.focus ? nextReachableBondThreshold(gd, ps, ctx.focus, focusCount) : 0;
  const forceBuy = merges
    || (focusNew && !deadFocusPreUnlock && (focusCount < 3 || focusNextTh > 0))
    || (isFocusDiy && !deadFocusPreUnlock && ownedCopies === 0 && funds >= price + 4)
    || (m.round < gd.bossRound && econ.gainMorph > 0);

  const onBoardBase = cur.set.some((p) => gd.baseIdOf(p.id) === base);
  const ownedSustain = ps.allChess().filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id))).length;
  const wantSustain = sustainNeedOf(m, ps).wantCount;
  if (boardFull && !forceBuy) {
    // a role need lets a card past the full-board gate: with the profile table, a short holding need or an unanswered
    // wave trait it fills (prtsNeedGain `role`); without it, the class blocker and anti-air counts as before
    const classRole = ctx.needs
      ? prtsNeedGain(m, ps, ctx, slot.id).role
      : (isBlockerRec(rec) && ctx.roles.blockers < 2) || (hitsFlyRec(rec) && ctx.fly > 0 && ctx.roles.antiAir < 2);
    const needRole = classRole
      || (isTeamSustainRec(rec) && !ctx.hasTeamMedic && ownedSustain < wantSustain);
    if (ownedCopies === 0) {
      // the lineup gain depends only on the lineup `cur` (rebuilt whenever what she owns changes), so it is kept on it:
      // the spending plan asks for the same cards in every shop it peeks
      const gains = cur._upgradeGain || (cur._upgradeGain = new Map());
      let gain = gains.get(slot.id);
      if (gain === undefined) {
        gain = lineupUpgradeGain(m, ps, slot.id, ctx, cur);
        gains.set(slot.id, gain);
      }
      if (gain < FULL_BOARD_GAIN && !needRole && !(wantOffDiy && gain >= 2)) return null;
      sc += Math.min(20, gain * 0.8);
    } else {
      const inSecond = (rec.bonds || []).some((b) => isPrtsSecond(ctx, b));
      const minPairTier = m.round <= 8 ? Math.max(1, ps.shop.level - 1) : 3;
      const keepPair = inFocus || wantOffDiy
        || (m.round < gd.bossRound && onBoardBase && ctx.pairs < 5)
        || (m.round < gd.bossRound && econ.recurringEngine > 0)
        || (inSecond && ctx.pairs < 4 && countFree(ps.hand) >= 2)
        || (ctx.pairs < 4 && (rec.tier || 1) >= minPairTier && countFree(ps.hand) >= 3)
        || (ctx.pairs < 4 && (rec.tier || 1) <= 3 && countFree(ps.hand) >= 3);
      if (rec.isGolden || !keepPair) return null;
    }
  }

  if (!boardFull) sc += 10;
  const bypassEv = forceBuy
    || (ownedCopies > 0 && (inFocus || onBoardBase || isDiy || econ.recurringEngine > 0))
    || (isDiy && (inFocus || wantOffDiy));
  // playbook SP18: a merge valued by the tier value (no reward read) and the reward points that value assumes, and a
  // needed new main-alliance member at any price (neededMember), for which a spending plan counts such a merge only at
  // what she knows of it (prtsSpendPlan)
  const unreadMerge = merges && !!parts.merge && !parts.merge.read;
  const guess = unreadMerge ? parts.merge.guess || 0 : 0;
  const protect = focusNew && neededMember(m, ps, slot.id, ctx, cur, boardFull);
  return { sc, price, merges, forceBuy, bypassEv, pair: parts.pair || null, unreadMerge, guess, protect };
}

/**
 * Playbook SP18: true when a new member of her main alliance is needed: she would field it, so it raises her count
 * toward the alliance's next threshold (fieldsNewMember), or it fills a board need the needs reading names
 * (prtsNeedGain `fills`, with the profile table loaded).
 */
function neededMember(m, ps, id, ctx, cur, boardFull) {
  if (fieldsNewMember(m, ps, id, ctx, cur, boardFull)) return true;
  return !!ctx.needs && prtsNeedGain(m, ps, ctx, id).fills.length > 0;
}

/**
 * Playbook SP18: true when she would field new operator `id`: a deploy slot is free (the board is not full), or it
 * passes the full-board gate's lineup test (lineupUpgradeGain at least FULL_BOARD_GAIN, the gate evalShopChess uses;
 * cached on the lineup `cur` as there).
 */
function fieldsNewMember(m, ps, id, ctx, cur, boardFull) {
  if (!boardFull) return true;
  const gains = cur._upgradeGain || (cur._upgradeGain = new Map());
  let gain = gains.get(id);
  if (gain === undefined) {
    gain = lineupUpgradeGain(m, ps, id, ctx, cur);
    gains.set(id, gain);
  }
  return gain >= FULL_BOARD_GAIN;
}

// Bot tuning (not game values) of the prep's spending plan, rows 6b and 6o. Bounds: the current shop and at most
// PLAN_MAX_DEPTH shops past it (peekFutureShops, never more than the funds and free refreshes can reach), at most
// PLAN_TOP_PER_SHOP cards kept per shop, and one peek per subset of the current shop's kept cards (at most
// 2 ** PLAN_TOP_PER_SHOP = 8 peeks of PLAN_MAX_DEPTH shops per plan; no battle is simulated). Row SP17: a further copy
// of an operator a shop shows twice or more is a kept card of its own (it counts toward PLAN_TOP_PER_SHOP and
// PLAN_MAX_EVALS), bought only with the copies before it.
const PLAN_MAX_DEPTH = 4;
const PLAN_TOP_PER_SHOP = 3;
// at most this many distinct operator cards get the buy loop's full evaluation per plan (the rest: the snipe list)
const PLAN_MAX_EVALS = 32;
// Bot tuning: what a free refresh kept for the next prep is worth in buy-score points (row 6b: "worth 1 fund"; the buy
// loop counts a fund as one point, the price it takes off a card's score).
const FREE_REFRESH_WORTH = 1;
// Bot tuning (row 6o, needs inside the plan): a card that fills the co-op sustain need (sustainNeedOf: no Touch on the
// team, one or two distinct sustain units wanted) is worth this many buy-score points for that need. prtsBuyScore
// already counts FIRST_HEALER_POINTS for the first healer of a field without Touch from round 4 (its isHealerRec term),
// so the plan adds only the rest: the need is counted once, whichever term found it. The same worth as that term.
const SUSTAIN_NEED_WORTH = 20;
// prtsBuyScore's first-healer term (the `ctx.roles.healers === 0 && m.round >= 4 ? 20` branch of its healer line)
const FIRST_HEALER_POINTS = 20;

/**
 * Row 6o: the need terms of the spending plan, as a function of an operator id: the buy-score points a card earns for
 * filling a need of her field that prtsBuyScore does not already count. Today the co-op sustain need (the healer buyer's
 * `buyNeededCoopHealer` rule: a sustain unit of an operator she does not own while she owns fewer distinct ones than
 * sustainNeedOf wants); blockers and anti-air are need terms of prtsBuyScore itself (+16 each), and with the profile
 * table loaded the board's measured needs are (prtsNeedGain: holding, damage, reach and the coming wave's unanswered
 * traits, from ctx.needs), so the plan counts them through evalShopChess. 0 for any other card.
 */
export function prtsNeedTerms(m, ps, ctx) {
  const gd = ctx.gd;
  const { wantCount } = sustainNeedOf(m, ps);
  if (!wantCount) return () => 0;
  const sustainBases = new Set();
  for (const p of ps.allChess()) {
    if (isTeamSustainRec(gd.chess(p.id))) sustainBases.add(gd.baseIdOf(p.id));
  }
  if (sustainBases.size >= wantCount) return () => 0;
  return (id) => {
    const rec = gd.chess(id);
    if (!rec || !isTeamSustainRec(rec) || sustainBases.has(gd.baseIdOf(id))) return 0;
    const counted = isHealerRec(rec) && !ctx.hasTeamMedic && ctx.roles.healers === 0 && m.round >= 4
      ? FIRST_HEALER_POINTS
      : 0;
    return Math.max(0, SUSTAIN_NEED_WORTH - counted);
  };
}

/** True when the slots hold a card worth freezing: a copy that completes a merge, or a missing focus member. */
function holdsFreezeTarget(m, ps, ctx, slots) {
  const gd = ctx.gd;
  return (slots || []).some((s) => {
    if (!s || s.sold || s.kind !== 'chess') return false;
    if (prtsMergesNow(m, ps, s.id)) return true;
    const rec = gd.chess(s.id);
    return !!ctx.focus && (rec?.bonds || []).includes(ctx.focus) && !ctx.owned.bases.has(gd.baseIdOf(s.id))
      && (ctx.owned.counts.get(ctx.focus) || 0) < topBondThreshold(gd, ctx.focus);
  });
}

/**
 * Row 6o, foresight first: the prep's spending plan over the current shop and the shops the next refreshes will show
 * (peekFutureShops, which never touches the rng, the pool or the shop). Each card is valued as the buy loop values it
 * (evalShopChess) plus the need terms of her field (prtsNeedTerms: the co-op sustain need), or by the snipe list
 * (scoreForesightSlot, less its price) when that is higher. An item of the current shop whose result she reads
 * (botPrtsItems.js readItemResults: the Simple Communicator, Mimicry on a pair) is the line "buy it, equip it on that
 * carrier", valued as buying the operator it gives at the item's price; other items count by the snipe list only. For
 * every subset of the current shop's best cards the shops after buying them are peeked (a buy
 * takes its copy from the pool, so it changes what the refreshes draw), and the affordable set of later cards with the
 * best total is taken per horizon (a small knapsack over funds and hand slots). The horizon's paid refreshes cost their
 * funds and each free refresh used costs FREE_REFRESH_WORTH. The plan is the subset and horizon with the best total;
 * equal totals take the nearer horizon.
 * Row SP17: a card is valued with the funds and free refreshes she will have when she buys it (after the buys before it
 * and the refreshes that reach its shop; the pair ticket's chance counts only the refreshes those funds still pay,
 * pairTicketValue), so a card a plan walks to is worth on arrival what the plan valued it at. Two or more copies of one
 * operator in a shop are separate cards: each further copy valued as the next copy (planCopyContext: a pair ticket, or
 * the merge at the tier value) and bought only with the copies before it.
 * `shops` replaces the peek (tests); `freezeLook` is set when nothing is worth buying, the current shop holds nothing
 * worth freezing and a free refresh would show something that is (row 6b).
 * `options`: the current shop's kept cards, best value first ({ idx, v, price, kind, base }, a further copy also
 * { copy, dep }: the copies before it and the slot of the one it follows, an item line also
 * { reads, carrier, readBase }: the operator it gives and the carrier's uid), which the buy probe (botPrtsProbe.js
 * prtsProbeBuyPick, row 6p2) tests (unit cards only). `held`: the funds the plan spends (its buys here and later and
 * the paid refreshes to reach them), which every purchase outside the plan leaves (prtsPlanHold).
 * @returns {{ horizon: number, buys: number[], total: number, depth: number, freezeLook: boolean, options: object[],
 *   held: number }}
 */
export function prtsSpendPlan(m, ps, ctx, opts = {}) {
  // Row 6o, the level-up as an option of the plan (prtsCurveLevelPrice: the level-up her rules take this prep). The
  // plan with the level keeps its price out of the budget; the plan without it may spend those funds. The level wins
  // unless a specific buy those funds would make (`specific`: the best card of this shop the plan without the level
  // buys and the plan with it does not) is worth more than what the level opens (`worth`): the best card of the next
  // tier in the first shop at the new level (peekFutureShops at level + 1, valued as every card is), once for each
  // round her role's curve keeps her at that level (at least once), plus the engine target's value lost per round of
  // delay (engineDelayPoints). A merge's reward offer also comes one tier higher (tier = shop level + 1), not counted.
  // `gain` (the two plans' totals apart) is reported only. Decided once per prep and level, at the first plan that
  // sees the option (`prtsState(ps).levelChoice`); the plan says which in `level` ({ price, worth, gain, kept }).
  const price = prtsCurveLevelPrice(m, ps);
  if (!(price > 0)) return spendPlanFor(m, ps, ctx, opts, 0);
  const st = prtsState(ps);
  let choice = st.levelChoice;
  if (!(choice && choice.round === m.round && choice.level === ps.shop.level)) {
    const withLevel = spendPlanFor(m, ps, ctx, opts, price);
    const without = spendPlanFor(m, ps, ctx, { ...opts, levelWorth: true }, 0);
    const worth = (without.levelWorth ?? 0) * levelRoundsAhead(m, ps) + engineDelayPoints(m, ps);
    const gain = without.total - withLevel.total;
    // the specific buy the level-up's funds would make instead: the best card of this shop the plan without the level
    // buys and the plan with it does not (later shops' cards are not yet certain buys, so they do not count)
    const kept = new Set(withLevel.buys);
    const specific = Math.max(0, ...without.options.filter((o) => without.buys.includes(o.idx) && !kept.has(o.idx))
      .map((o) => o.v));
    choice = { round: m.round, level: ps.shop.level, price, worth, gain, specific, kept: !(specific > worth + 1e-9) };
    st.levelChoice = choice;
    const plan = choice.kept ? withLevel : without;
    delete plan.levelWorth;
    return withLevelChoice(plan, choice);
  }
  return withLevelChoice(spendPlanFor(m, ps, ctx, opts, choice.kept ? price : 0), choice);
}

/** A kept level-up's price is part of what the plan holds (`held`); only the level-up itself spends it (prtsPlanHold). */
function withLevelChoice(plan, choice) {
  plan.level = { price: choice.price, worth: choice.worth, gain: choice.gain, kept: choice.kept };
  if (choice.kept) plan.held += choice.price;
  return plan;
}

/**
 * Row 8d with row 6o: what one round of delay toward her engine target's shop level costs, in buy-score points (a
 * level-up skipped now reaches it one prep later). The same quantity botPrtsTraits.js engineTarget takes off the
 * target's value per round lost (its full engine value over the rounds left), times POINTS_PER_FUND. 0 without a
 * target above her shop level; engineTarget gives none while her LP is in danger, so no greed level-up then.
 */
function engineDelayPoints(m, ps) {
  const t = engineTarget(m, ps);
  if (!t || !t.levelUp) return 0;
  const gd = gdOf(m, ps);
  const rounds = Math.max(1, gd.bossRound - m.round);
  const delay = Math.max(0, t.level - (ps.shop?.level ?? 1));
  // engineTarget's value is full × (rounds − delay) / rounds; one round of delay costs full / rounds
  const perRound = t.engine / Math.max(1, rounds - delay);
  return perRound * POINTS_PER_FUND;
}

/** The rounds from this one on (at least 1) that her role's level curve keeps her at the next shop level. */
function levelRoundsAhead(m, ps) {
  const gd = gdOf(m, ps);
  const targets = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).levelTargets(m, ps) || [];
  const next = ps.shop.level + 1;
  let n = 0;
  for (let r = m.round; r < gd.bossRound && r < targets.length; r++) {
    if (targets[r] > next) break;
    n++;
  }
  return Math.max(1, n);
}

function spendPlanFor(m, ps, ctx, { fillOnly = false, reserve = 0, boardFull = null, cur = null, shops = null,
  maxDepth = null, levelWorth = false } = {}, levelCut = 0) {
  const gd = ctx.gd;
  const full = boardFull ?? ps.allChess().length >= ps.deployCap;
  const lineup = cur ?? prtsChooseLineup(m, ps, ctx, { fast: true });
  const funds = ps.funds;
  const budget = (full ? funds - reserve : funds) - levelCut;
  const handFree = countFree(ps.hand);
  const free = Math.max(0, ps.shop.freeRefreshes || 0);
  const refreshPrice = Math.max(1, gd.refreshPrice ?? 1);
  const rolePolicy = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role });
  const roleMaxDepth = rolePolicy.spendPlanMaxDepth(m, ps);
  const maxPaid = rolePolicy.maxPaidRefreshesForRound(m, ps, gd);
  const paidReach = maxPaid <= 0 ? 0 : Math.min(maxPaid, Math.floor(Math.max(0, budget) / refreshPrice));
  const reach = free + paidReach;
  const capped = Math.min(roleMaxDepth, maxDepth ?? roleMaxDepth);
  const depth = Math.max(0, Math.min(capped, reach, shops ? shops.length : capped));
  const maxEvals = depth > PLAN_MAX_DEPTH ? 44 : PLAN_MAX_EVALS;
  const minBuyScore = full ? 6 : 2;
  const evalOpts = { fillOnly, reserve, boardFull: full, cur: lineup, funds };
  const plan = { horizon: 0, buys: [], total: 0, depth, freezeLook: false };

  const role = effectivePrtsRole(m, ps, { rawRole: prtsState(ps).role });
  const ownedCounts = new Map();
  const ownedInvestBases = new Set();
  let ownedSwire304 = 0;
  const engineBond = obtainRepeatAlliance(gd);
  for (const piece of ps.allChess()) {
    const pb = gd.baseIdOf(piece.id);
    if (!gd.isGolden(piece.id)) ownedCounts.set(pb, (ownedCounts.get(pb) || 0) + 1);
    if (pb === SWIRE_ALTER_BASE) ownedSwire304++;
    if (engineBond && (gd.chess(piece.id)?.bonds || []).includes(engineBond)) ownedInvestBases.add(pb);
  }
  const engineCtx = buildForesightEngineCtx(m, ps, gd);
  const snipeOpts = { role, focus: ctx.focus, ownedCounts, ownedInvestBases, ownedSwire304, engineCtx };
  // row 6o: the needs of her field (the co-op sustain need) are value terms of the cards that fill them
  const needOf = prtsNeedTerms(m, ps, ctx);
  // step 4: an unused once-per-round price token (prtsPriceToken): its cards are priced without it and the plan spends
  // it once, on the card where it saves most (live shop) or on the first such card a later shop sells
  const tokenAll = prtsPriceToken(m, ps, gd);
  const token = tokenAll?.unused ? tokenAll : null;
  const netOf = (slot, p) => (p <= Number(gd.chess(slot.id)?.sellPrice ?? 1) ? 0 : p);
  const cache = new Map();
  let evals = 0;
  // the buy loop's value of operator `id` bought from `slot` (a shop card, or the result of an item line), need terms
  // included, and its pair ticket inputs (atFunds); null when the loop would not buy it. `vctx`: a further copy's context
  // (planCopyContext), whose need terms the copies before it already filled; `priced`: { price } of a token card
  // (evalShopChess)
  const unitValue = (slot, offerAt = undefined, vctx = ctx, priced = null) => {
    // past maxEvals distinct cards a card counts by the snipe list alone (the plan's cost bound)
    if (evals++ >= maxEvals) return null;
    const ev = evalShopChess(m, ps, slot, vctx, { ...evalOpts, offerAt, ...(priced || {}) });
    if (!ev) return null;
    return {
      sc: ev.sc + (vctx.ahead ? 0 : needOf(slot.id)),
      pair: ev.pair,
      unread: ev.unreadMerge,
      guess: ev.guess,
      protect: ev.protect,
    };
  };
  // row SP17: a card's value at the funds and free refreshes she has when she buys it. Only the pair ticket depends on
  // them (pairTicketValue: the refreshes those funds still pay after the buy); the card was scored at the seat's own
  // funds, so the ticket is valued again at `fundsAt` (memo per operator and funds: at most one pool scan each)
  const ticketMemo = new Map();
  const atFunds = (c, fundsAt, freeAt) => {
    if (!c.pair || (fundsAt === funds && freeAt === free)) return c.v;
    const { base, mergeValue, price, taken } = c.pair;
    const key = `${base}|${mergeValue}|${price}|${taken}|${fundsAt}|${freeAt}`;
    let ticket = ticketMemo.get(key);
    if (ticket === undefined) {
      ticket = pairTicketValue(m, ps, base, ctx, mergeValue, price, { funds: fundsAt, free: freeAt, taken });
      ticketMemo.set(key, ticket);
    }
    return c.v + ticket - c.pair.at;
  };
  // row SP16: a card that completes a merge is valued with the offer it rolls where the plan buys it (`at`: the
  // stream after the refreshes and the merges before it), so its cache entry is per stream position
  const atKey = (at) => {
    if (!at) return 'est';
    const s = at.rng && typeof at.rng.state === 'function' ? at.rng.state() : 'now';
    return `${s}|${at.taken ? [...at.taken].map(([b, n]) => `${b}:${n}`).join() : ''}`;
  };
  // rows 6i, 6j2: an item of this shop whose result she reads (botPrtsItems.js readItemResults) is the line "buy the
  // item, equip it on that carrier": valued as buying the operator it gives directly, at the item's price instead of
  // the card's (a card's price, or 0 when it costs no more than its sale value, comes back off the unit's value).
  // Row SP17 (job A): the item's draw is on the meta stream (builtinMeta.js rollSameBond, effectsMeta.js rollChess) and
  // neither the item's purchase nor its equip draws on the shop stream, so a result that completes a merge rolls its
  // reward offer from the shop stream as it stands: it is valued with that offer read (MERGE_OFFER_NOW)
  const lineOf = (slot, price) => {
    let line = null;
    for (const r of readItemResults(m, ps, slot.id) || []) {
      const unit = { kind: 'chess', id: r.id, basePrice: gd.chessPrice(r.id), frozen: false, sold: false };
      const unitPrice = ps.priceOf(unit);
      const res = unitValue(unit, MERGE_OFFER_NOW);
      if (res == null) continue;
      const netUnit = unitPrice <= Number(gd.chess(r.id)?.sellPrice ?? 1) ? 0 : unitPrice;
      const v = res.sc + netUnit - price;
      if (!line || v > line.v) {
        line = {
          v,
          pair: res.pair,
          reads: r.id,
          carrier: r.carrier.uid,
          merges: !!ps.completesChessMerge(r.id),
          unread: res.unread,
          guess: res.guess,
        };
      }
    }
    return line;
  };
  // `ahead` (row SP17): the copies of the same operator the plan buys in this shop before this one (planCopyContext)
  const valueOf = (slot, live = false, at = null, ahead = 0) => {
    if (!slot || slot.sold || !slot.id) return null;
    const readable = live && slot.kind === 'item' && !ahead;
    const vctx = slot.kind === 'chess' ? planCopyContext(ctx, slot.id, ahead, handFree - ahead) : ctx;
    // a further copy that completes the merge (completesIn: the copies before it counted) is a merge card too: its
    // offer is read at this shop with those copies owned (copyOfferAt)
    const mergeCard = slot.kind === 'chess' && (ahead ? completesIn(ps, vctx, slot.id) : !!ps.completesChessMerge(slot.id));
    const offerAt = live ? MERGE_OFFER_NOW : at;
    const key = `${readable ? 'line' : slot.kind}:${slot.id}${ahead ? `+${ahead}` : ''}`
      + `${mergeCard ? `@${live ? 'now' : atKey(offerAt)}` : ''}`;
    if (cache.has(key)) return cache.get(key);
    // step 4: a token card at its price without the token; `save` = what the token takes off it when it gets it, in
    // funds and in value (the card's net price drops: evalShopChess netPrice)
    const qual = !!token && slot.kind === 'chess' && token.qualifies(slot.id);
    const price = qual ? token.basePrice(slot) : ps.priceOf(slot);
    const tokenPrice = qual ? Math.min(price, token.price) : price;
    const save = qual && tokenPrice < price
      ? { funds: price - tokenPrice, value: netOf(slot, price) - netOf(slot, tokenPrice) }
      : null;
    let v = -Infinity;
    let merges = false;
    let line = null;
    let pair = null;
    // playbook SP18: a merge valued by the tier value and the reward points it assumes, and a needed main-alliance member
    let unread = false;
    let guess = 0;
    let protect = false;
    if (slot.kind === 'chess') {
      const priced = qual ? { price } : null;
      const res = tokenPrice <= budget ? unitValue(slot, offerAt, vctx, priced) : null;
      if (res != null && res.sc >= minBuyScore) {
        v = res.sc;
        pair = res.pair;
        unread = res.unread;
        guess = res.guess;
        protect = res.protect;
      }
      merges = completesIn(ps, vctx, slot.id);
    } else if (readable && price <= budget) {
      line = lineOf(slot, price);
      if (line && line.v >= minBuyScore) {
        v = line.v;
        pair = line.pair;
        merges = line.merges;
        unread = line.merges && line.unread;
        guess = unread ? line.guess : 0;
      } else {
        line = null;
      }
      if (!line && !ahead) {
        const rec = gd.item(slot.id);
        const gearPol = prtsEffectivePolicy(m, ps, { rawRole: role }).combatGearPolicy(m, ps);
        const completesMerge = !!ps.completesItemMerge?.(slot.id);
        const tierOk = (rec?.tier || 1) >= gearPol.minTier || completesMerge || m.round >= gd.bossRound;
        if (rec && COMBAT_ITEM_CATEGORIES.includes(rec.category)
          && m.round >= gearPol.minRound && tierOk
          && itemWorthOnBoard(m, ps, ctx, slot.id) > 0) {
          const scored = scoreCombatShopItem(m, ps, rec, {
            focus: ctx.focus,
            seconds: ctx.seconds,
            completesMerge,
          });
          if (scored && scored.planScore - price >= minBuyScore) {
            v = scored.planScore - price;
          }
        }
      }
    }
    const hit = scoreForesightSlot(m, ps, gd, slot, snipeOpts);
    if (hit && hit.score - price > v) {
      v = hit.score - price;
      line = null;
      pair = null;
      unread = false;
      guess = 0;
    }
    // the merge whose offer the subsets below read in order: a merge card, or an item line whose result merges
    const mergeId = mergeCard ? slot.id : line?.merges ? line.reads : null;
    const hasObtainCascade = slot.kind === 'chess' && hasObtainPoolCharGrant(gd, slot.id);
    // For non-merging live step-0 obtain-grant cards (e.g. Flametail), peek their exact rngMeta cascade
    // so cascade-merge reward offers are priced before topCards slices the live shop.
    let cascadeOfferBonus = 0;
    if (live && hasObtainCascade && !mergeCard && Number.isFinite(v) && v >= minBuyScore) {
      const cascade = predictObtainCascade(m, ps, slot.id, { ahead });
      if (cascade && cascade.mergeOffers.length > 0) {
        const owner = ctx._budgetCtx || ctx;
        for (const off of cascade.mergeOffers) {
          if (!off.ids.length) continue;
          const offSlots = off.ids.map((x) => ({ kind: 'chess', id: x, price: 0, sold: false }));
          ctx._offerDepth = (ctx._offerDepth || 0) + 1;
          try {
            const pick = prtsOfferPick(m, ps, { tier: off.tier, source: 'merge', slots: offSlots }, owner);
            if (pick.idx >= 0) cascadeOfferBonus += pick.score + 14;
          } finally {
            ctx._offerDepth--;
          }
        }
        v += cascadeOfferBonus;
      }
    }
    const out = Number.isFinite(v) && v >= minBuyScore
      ? {
        v,
        price,
        slots: merges ? 0 : 1,
        ...(mergeId ? { mergeId } : {}),
        ...(hasObtainCascade ? { hasObtainCascade: true } : {}),
        ...(cascadeOfferBonus > 0 ? { cascadeOfferBonus } : {}),
        ...(pair ? { pair } : {}),
        base: slot.kind === 'chess' ? gd.baseIdOf(slot.id) : slot.id,
        kind: slot.kind,
        ...(ahead ? { copy: ahead } : {}),
        ...(unread ? { unread: true, guess } : {}),
        ...(protect ? { protect: true } : {}),
        // step 4: a card of the price token (`qual`) and what the token saves on it (`save`)
        ...(qual ? { qual: true } : {}),
        ...(save ? { save } : {}),
        ...(line ? { reads: line.reads, carrier: line.carrier, readBase: gd.baseIdOf(line.reads) } : {}),
        // the board needs this card fills (prtsNeedGain; already inside `v`): the buy probe's shortlist reads them
        ...(slot.kind === 'chess' && ctx.needs ? { fills: prtsNeedGain(m, ps, vctx, slot.id).fills } : {}),
      }
      : null;
    cache.set(key, out);
    return out;
  };
  // the shop's best PLAN_TOP_PER_SHOP cards, one per operator, and (row SP17) each further copy of an operator the shop
  // shows again, valued as the next copy, with `dep` = the slot of the copy before it. A further copy ranks at most as
  // high as that copy (`rank`), so it is never kept without it.
  const topCards = (slots, skip, live = false, at = null) => {
    const out = [];
    const seen = new Set(skip);
    const shown = new Map();
    (slots || []).forEach((slot, idx) => {
      const base = slot && slot.kind === 'chess' && slot.id ? gd.baseIdOf(slot.id) : null;
      const prev = base ? shown.get(base) : null;
      if (prev) {
        const c = valueOf(slot, live, at, prev.length);
        const before = prev[prev.length - 1];
        if (!c || prev.reduce((a, p) => a + p.price, 0) - (prev[0].save?.funds || 0) + c.price > budget) return;
        const e = { ...c, idx, dep: before.idx, rank: Math.min(c.v, before.rank) };
        prev.push(e);
        out.push(e);
        return;
      }
      const c = valueOf(slot, live, at);
      if (!c || seen.has(c.base) || c.price - (c.save?.funds || 0) > budget) return;
      seen.add(c.base);
      const e = { ...c, idx, rank: c.v };
      if (base) shown.set(base, [e]);
      out.push(e);
    });
    out.sort((a, b) => b.rank - a.rank || (a.copy || 0) - (b.copy || 0) || a.price - b.price || a.idx - b.idx);
    const kept = out.slice(0, PLAN_TOP_PER_SHOP);
    // playbook SP18: the live shop's best protected member is always a choice of the plan (one more card at most)
    const guard = live && !kept.some((c) => c.protect) ? out.find((c) => c.protect) : null;
    if (guard) kept.push(guard);
    return kept.map(({ rank, ...c }) => c);
  };

  const now = freeSlot(ps.hand) >= 0 ? topCards(ps.shop.slots, [], true) : [];
  // `held`: the funds the best plan spends (its buys here, its later buys and the paid refreshes to reach them)
  let best = { total: -Infinity, horizon: 0, mask: 0, held: 0, tokenIdx: -1 };
  for (let mask = 0; mask < (1 << now.length); mask++) {
    const picked = now.filter((_, i) => mask & (1 << i));
    // step 4: the token goes to the picked token card where it saves most (the game discounts the first such buy, so
    // the buy loop buys that card first); none picked: the token is still unused for the shops after this one
    const tokenCard = picked.filter((c) => c.save).sort((a, b) => b.save.funds - a.save.funds
      || b.save.value - a.save.value || a.idx - b.idx)[0] || null;
    const tokenLeft = !!token && !picked.some((c) => c.qual);
    const cost = picked.reduce((a, c) => a + c.price, 0) - (tokenCard ? tokenCard.save.funds : 0);
    const used = picked.reduce((a, c) => a + c.slots, 0);
    if (cost > budget || used > handFree) continue;
    // row SP17: a further copy is bought only with the copy before it
    if (picked.some((c) => c.dep != null && !picked.some((p) => p.idx === c.dep))) continue;
    // playbook SP18: a plan that passes a needed main-alliance member (`protect`, at any price) counts a merge valued by
    // the tier value (`unread`: no reward read) only at what she knows of it, here or in a later shop: the elite, less
    // the reward points the tier value assumes (`guess`; a read merge's value is the elite plus the pick she read, so an
    // unread one is a read one whose pick is unknown). A read merge is compared by its full value.
    const passes = now.some((c) => c.protect && !picked.includes(c));
    const known = (c) => (passes && c.unread ? c.guess || 0 : 0);
    // row SP17: each card at the funds the buys before it leave (atFunds), the token card first
    let val0 = 0;
    let spent = 0;
    let weak = false;
    const order = tokenCard ? [tokenCard, ...picked.filter((c) => c !== tokenCard)] : picked;
    for (const c of order) {
      const cut = c === tokenCard ? c.save : null;
      const v = atFunds(c, funds - spent, free) + (cut ? cut.value : 0) - known(c);
      if (v < minBuyScore) weak = true;
      val0 += v;
      spent += c.price - (cut ? cut.funds : 0);
    }
    if (weak) continue;
    // row SP16 / SP19: the merges and obtain-grant cascades of this subset shift rngShop / rngMeta / pool counts in
    // order (chess merges first, then non-merge chess obtain-grant cascades, then item lines). Each step reads the
    // streams and taken map the previous step left; peekFutureShops starts from chain.rng + taken.
    const shifting = [
      ...picked.filter((c) => c.mergeId && c.kind === 'chess'),
      ...picked.filter((c) => !c.mergeId && c.hasObtainCascade && c.kind === 'chess'),
      ...picked.filter((c) => c.mergeId && c.kind !== 'chess'),
    ];
    let chain = null;
    // a further copy's merge (c.copy) reads with the copies before it in this shop counted as owned (copyOfferAt)
    const withCopies = (at, c) => (c.copy ? { ...at, ahead: c.copy } : at);
    // the slots of the copies a chained further-copy merge/cascade consumed: its `taken` already holds their takes
    const chainedDeps = new Set();
    const scoreOfferIds = (off) => {
      if (!off?.ids?.length) return null;
      const owner = ctx._budgetCtx || ctx;
      const offSlots = off.ids.map((x) => ({ kind: 'chess', id: x, price: 0, sold: false }));
      ctx._offerDepth = (ctx._offerDepth || 0) + 1;
      try {
        const pick = prtsOfferPick(m, ps, { tier: off.tier, source: 'merge', slots: offSlots }, owner);
        if (pick.idx >= 0) return { pickId: off.ids[pick.idx], score: pick.score };
      } finally {
        ctx._offerDepth--;
      }
      return null;
    };
    for (const c of shifting) {
      if (c.hasObtainCascade && c.kind === 'chess') {
        const cascadeOpts = withCopies(chain ?? {}, c);
        const cascade = predictObtainCascade(m, ps, c.mergeId || ps.shop.slots[c.idx]?.id, cascadeOpts);
        if (cascade) {
          const after = new Map(cascade.taken);
          let cascadeTotal = 0;
          let rootPickScore = null;
          for (let oi = 0; oi < cascade.mergeOffers.length; oi++) {
            const off = cascade.mergeOffers[oi];
            const scored = scoreOfferIds(off);
            if (scored) {
              const pBase = gd.baseIdOf(scored.pickId);
              after.set(pBase, (after.get(pBase) || 0) + 1);
              if (c.mergeId && oi === 0) rootPickScore = scored.score;
              else cascadeTotal += scored.score + 14;
            }
          }
          if (c.mergeId && chain && rootPickScore != null) {
            const atNow = prtsMergeOfferRead(m, ps, c.mergeId, ctx, withCopies(MERGE_OFFER_NOW, c));
            if (atNow) val0 += rootPickScore - atNow.score;
          }
          val0 += cascadeTotal - (c.cascadeOfferBonus || 0);
          for (let d = c; d?.dep != null; d = picked.find((p) => p.idx === d.dep)) chainedDeps.add(d.dep);
          chainedDeps.add(c.idx);
          chain = { rng: cascade.rng, rngMeta: cascade.rngMeta, taken: after, virtualCounts: cascade.virtualCounts };
          continue;
        }
        if (!c.mergeId) {
          chain = null;
          chainedDeps.clear();
          break;
        }
      }
      const read = prtsMergeOfferRead(m, ps, c.mergeId, ctx, withCopies(chain ?? MERGE_OFFER_NOW, c));
      if (!read) {
        chain = null;
        chainedDeps.clear();
        break;
      }
      if (chain) {
        const atNow = prtsMergeOfferRead(m, ps, c.mergeId, ctx, withCopies(MERGE_OFFER_NOW, c));
        if (atNow) val0 += read.score - atNow.score;
      }
      for (let d = c; d?.dep != null; d = picked.find((p) => p.idx === d.dep)) chainedDeps.add(d.dep);
      const after = new Map(read.offer.taken);
      const pickBase = gd.baseIdOf(read.pickId);
      after.set(pickBase, (after.get(pickBase) || 0) + 1);
      chain = {
        rng: read.offer.rng,
        ...(chain?.rngMeta ? { rngMeta: chain.rngMeta } : {}),
        taken: after,
        ...(chain?.virtualCounts ? { virtualCounts: chain.virtualCounts } : {}),
      };
    }
    const tokenIdx = tokenCard ? tokenCard.idx : -1;
    if (val0 > best.total + 1e-9) best = { total: val0, horizon: 0, mask, held: cost, tokenIdx };
    // player/economy.js rejects every buy (including merges) when the hand is full, so never plan a future refresh
    // horizon when zero hand slots are free.
    if (depth === 0 || handFree <= 0) continue;

    const taken = new Map(chain?.taken || []);
    for (const c of picked) {
      if (chain && (c.mergeId || chainedDeps.has(c.idx))) continue;
      // an item line takes the copy it gives from the pool, as a card does
      const b = c.kind === 'chess' ? c.base : c.readBase;
      if (b) taken.set(b, (taken.get(b) || 0) + 1);
    }
    const streams = [];
    const future = shops
      ? shops.slice(0, depth)
      : peekFutureShops(m, ps, depth, { taken, rng: chain?.rng ?? null, streams });
    const skip = picked.map((c) => c.base);
    const capLeft = budget - cost;
    const slotsLeft = handFree - used;
    // dp[t][h][c]: the best total of later cards using h hand slots and exactly c funds, with the price token still
    // unused (t = 1) or not (t = 0: spent, or none); step 4: while it is unused the first token card bought takes it
    const blank = () => Array.from({ length: slotsLeft + 1 }, () => new Array(Math.max(0, capLeft) + 1).fill(-Infinity));
    let dp = [blank(), blank()];
    if (capLeft >= 0) dp[tokenLeft ? 1 : 0][0][0] = 0;
    for (let j = 1; j <= future.length; j++) {
      // a merge card of shop j rolls its offer from the stream after that shop's draws (an estimate when the plan also
      // buys another merge in the same shop: the knapsack does not order them)
      const at = streams[j - 1] ? { rng: streams[j - 1], taken } : null;
      const cards = topCards(future[j - 1]?.slots, skip, false, at);
      const paid = refreshCostForSteps(gd, ps, j);
      const freeAt = Math.max(0, free - j);
      // row SP17: an operator's copies of this shop are one choice (none, the first, the first two, ...): a further copy
      // is never bought without the one before it
      const groups = [];
      for (const c of cards) {
        const g = c.dep != null ? groups.find((x) => x[x.length - 1].idx === c.dep) : null;
        if (g) g.push(c);
        else groups.push([c]);
      }
      for (const g of groups) {
        skip.push(g[0].base);
        const next = dp.map((plane) => plane.map((row) => row.slice()));
        for (let t = 0; t <= 1; t++) {
          for (let h = 0; h <= slotsLeft; h++) {
            for (let f = 0; f <= capLeft; f++) {
              if (dp[t][h][f] === -Infinity) continue;
              let addV = 0;
              let addF = 0;
              let addH = 0;
              // the token goes to this group's first copy when it is still unused and the group is of its alliance
              const takes = t === 1 && !!g[0].qual;
              const t2 = takes ? 0 : t;
              for (const c of g) {
                const cut = takes && c === g[0] ? c.save : null;
                // row SP17: valued at the funds she has on arrival at shop j, after the refreshes and the buys before it;
                // playbook SP18: an unread merge at what she knows of it while the plan passes a needed member
                const v = atFunds(c, funds - cost - paid - f - addF, freeAt) + (cut ? cut.value : 0) - known(c);
                if (v < minBuyScore) break;
                addV += v;
                addF += c.price - (cut ? cut.funds : 0);
                addH += c.slots;
                if (h + addH > slotsLeft || f + addF > capLeft) break;
                if (dp[t][h][f] + addV > next[t2][h + addH][f + addF]) next[t2][h + addH][f + addF] = dp[t][h][f] + addV;
              }
            }
          }
        }
        dp = next;
      }
      let later = -Infinity;
      // the funds of the later cards: the least that reaches the best later total
      let laterFunds = 0;
      for (let t = 0; t <= 1; t++) {
        for (let h = 0; h <= slotsLeft; h++) {
          for (let f = 0; f + paid <= capLeft; f++) {
            if (dp[t][h][f] > later || (dp[t][h][f] === later && f < laterFunds)) {
              later = dp[t][h][f];
              laterFunds = f;
            }
          }
        }
      }
      if (!(later > 0)) continue;
      const total = val0 + later - paid - Math.min(j, free) * FREE_REFRESH_WORTH;
      if (total > best.total + 1e-9) best = { total, horizon: j, mask, held: cost + laterFunds + paid, tokenIdx };
    }
  }

  plan.horizon = best.horizon;
  plan.total = Number.isFinite(best.total) ? best.total : 0;
  // step 4: the card the token went to is bought first (the game discounts the round's first such buy)
  plan.buys = now.filter((_, i) => best.mask & (1 << i)).map((c) => c.idx)
    .sort((a, b) => (b === best.tokenIdx) - (a === best.tokenIdx));
  plan.options = now;
  plan.held = Number.isFinite(best.total) ? best.held : 0;
  if (tokenAll) plan.token = { unused: !!token, card: best.tokenIdx };
  if (!plan.buys.length && plan.horizon === 0 && free > 0 && !holdsFreezeTarget(m, ps, ctx, ps.shop.slots)) {
    const next = shops ? shops[0] : peekFutureShops(m, ps, 1)[0];
    plan.freezeLook = holdsFreezeTarget(m, ps, ctx, next?.slots);
  }
  if (levelWorth) {
    // What the level opens across affordable refreshes at the new level, plus any immediate merge reward lifted to
    // the higher reward tier (predictMergeOffer with level override).
    const lv = ps.shop.level + 1;
    const lvlBudget = Math.max(0, funds - levelCut - (full ? reserve : 0));
    const lvlPaidReach = maxPaid <= 0 ? 0 : Math.min(maxPaid, Math.floor(lvlBudget / refreshPrice));
    const lvlDepth = Math.max(1, Math.min(roleMaxDepth >= 8 ? 4 : 2, free + lvlPaidReach));
    const nextShops = peekFutureShops(m, ps, lvlDepth, { level: lv });
    let worth = 0;
    for (const s of nextShops) {
      const rCost = refreshCostForSteps(gd, ps, s.step);
      if (rCost > lvlBudget) continue;
      for (const slot of s?.slots || []) {
        if (!slot || slot.kind !== 'chess') continue;
        if (gd.tierOf(slot.id) === lv) {
          const c = valueOf(slot);
          if (c && rCost + c.price <= lvlBudget + (full ? reserve : 0)) {
            worth = Math.max(worth, c.v - rCost);
          }
        }
        const hit = scoreForesightSlot(m, ps, gd, slot, snipeOpts);
        if (hit && hit.score >= 96 && rCost + hit.price <= lvlBudget + (full ? reserve : 0)) {
          worth = Math.max(worth, hit.score - hit.price - rCost);
        }
      }
    }
    if (worth === 0 && ctx.pairs > 0 && nextShops[0]) {
      for (const slot of nextShops[0].slots || []) {
        if (!slot || slot.kind !== 'chess') continue;
        const c = valueOf(slot);
        if (c && c.v > worth) worth = c.v;
      }
      worth *= 0.5;
    }
    for (const slot of ps.shop.slots || []) {
      if (!slot || slot.sold || slot.kind !== 'chess' || !prtsMergesNow(m, ps, slot.id)) continue;
      const slotPrice = ps.priceOf(slot);
      if (slotPrice > lvlBudget) continue;
      const curOffer = predictMergeOffer(m, ps, slot.id);
      const nextOffer = predictMergeOffer(m, ps, slot.id, { level: lv });
      if (!curOffer || !nextOffer) continue;
      const bestOf = (offer) => {
        let top = 0;
        for (const oid of offer.ids || []) {
          const sc = prtsBuyScore(m, ps, oid, ctx);
          if (sc > top) top = sc;
        }
        return top;
      };
      const gain = bestOf(nextOffer) - bestOf(curOffer);
      if (gain > 0) worth = Math.max(worth, gain);
    }
    plan.levelWorth = worth;
  }
  return plan;
}

// the last plan per seat for prtsPlanHold, keyed by the state it was built on (holds no seat beyond its own life)
const planMemo = new WeakMap();

/**
 * The state a spending plan reads that this seat's own actions change: funds, shop, refreshes, level, pieces, and the
 * level-up commitment of this moment of the prep (prtsCurveLevelPrice).
 */
function planSig(m, ps) {
  const slots = (ps.shop?.slots || []).map((s) => (s ? `${s.kind}:${s.id}:${s.sold ? 1 : 0}` : '-')).join();
  const pieces = [...ps.allChess(), ...ps.hand.filter((q) => q?.kind === 'item')].map((q) => `${q.uid}:${q.id}`).join();
  const commit = prtsCurveLevelPrice(m, ps);
  // row SP16: the plan's peeks and merge offer reads depend on the shop stream's position, which other seats move on the
  // shared stream between her slices (botPrtsForesight.js mergeReadHolds)
  const stream = typeof m.rngShop?.state === 'function' ? m.rngShop.state() : '-';
  // step 4: a once-per-round price token, used or not (prtsPriceToken)
  const tok = prtsPriceToken(m, ps);
  const token = tok ? (tok.unused ? 'T' : 't') : '-';
  return `${m.round}|${ps.funds}|${ps.shop?.level}|${ps.shop?.freeRefreshes}|${commit}|${slots}|${pieces}|${stream}|${token}`;
}

/**
 * Row 6o: the seat's spending plan as it stands (prtsSpendPlan with the band reserve and the fast lineup, built once
 * per state; the buy loop passes its own `ctx` and lineup `cur`, built from the same state), or null without
 * foresight (`foresight` defaults to the seat's prtsState(ps).foresight).
 */
export function prtsCurrentPlan(m, ps, { foresight = null, ctx = null, cur = null, maxDepth = null } = {}) {
  if (!ps?.shop?.slots) return null;
  if (!(foresight ?? prtsState(ps).foresight !== false)) return null;
  const sig = maxDepth == null ? planSig(m, ps) : `${planSig(m, ps)}|d:${maxDepth}`;
  const memo = planMemo.get(ps);
  if (memo?.sig === sig) return memo.plan;
  const plan = prtsSpendPlan(m, ps, ctx ?? buildContext(m, ps), {
    reserve: fundsReserveOf(m, ps),
    cur,
    ...(maxDepth != null ? { maxDepth } : {}),
  });
  planMemo.set(ps, { sig, plan });
  return plan;
}

/** The plan's option for slot `idx` when it is one of its buys, else null. */
function plannedOption(plan, idx) {
  return plan && idx >= 0 && plan.buys.includes(idx) ? plan.options.find((o) => o.idx === idx) || null : null;
}

/**
 * Row 6o, the owner's rule ("what use is a shop foresight when she already spent all her money"): the funds a purchase
 * outside the spending plan must leave, so no path spends what the plan holds for its buys (`plan.held`: this shop's
 * buys, the later shops' buys and the paid refreshes to reach them). Buying slot `idx` when it is one of the plan's
 * own buys holds back only the rest. 0 without foresight or a plan.
 */
export function prtsPlanHold(m, ps, { idx = -1, plan = null, foresight = null, levelUp = false } = {}) {
  const p = plan ?? prtsCurrentPlan(m, ps, { foresight });
  if (!p) return 0;
  const own = plannedOption(p, idx);
  // `levelUp`: asked by the level-up itself, which may spend the price of the level-up the plan kept (prtsSpendPlan)
  const level = levelUp && p.level?.kept ? p.level.price : 0;
  return Math.max(0, (p.held || 0) - (own ? own.price : 0) - level);
}

/**
 * The hold as a callback for the buy paths (`hold(idx)`, `hold()` for a path that buys no named slot), the plan built
 * only when a path asks; null without foresight, which keeps those paths as they were.
 */
export function prtsPlanHoldFn(m, ps, { foresight = null } = {}) {
  if (!(foresight ?? prtsState(ps).foresight !== false)) return null;
  return (idx = -1) => prtsPlanHold(m, ps, { idx, foresight: true });
}

/**
 * Row 6o: true when a refresh outside the plan throws away none of its buys (a refresh rerolls the unfrozen shop). With
 * a later horizon the plan refreshes too, so such a refresh only takes one of its own steps.
 */
export function prtsPlanAllowsRefresh(m, ps, { foresight = null } = {}) {
  const p = prtsCurrentPlan(m, ps, { foresight });
  return !p || p.buys.length === 0;
}

/**
 * Rows 6i, 6j2: buys the plan's item line at `idx` (an item whose result she read) and equips it on the plan's carrier
 * at once, so the result is the one the plan valued. Returns false when the buy failed. Row SP17: a result that completes
 * a merge rolls its reward offer from the shop stream as it stands (neither the purchase nor the equip draws on it), so
 * the pick she valued the line by is remembered for that offer as for a bought merge (rememberMergeWant) and traced.
 */
function buyPlanLine(m, ps, idx, line) {
  const slot = ps.shop.slots[idx];
  if (line.reads && ps.completesChessMerge(line.reads)) {
    const ctx = buildContext(m, ps);
    rememberMergeWant(m, ps, ctx, line.reads);
    noteMergeRead(m, ps, ctx, line.reads, null, slot?.id ?? null);
  }
  const before = new Set([...ps.hand, ...(ps.temp || [])].filter(Boolean).map((q) => q.uid));
  if (!tryAction(() => ps.buy(idx))) return false;
  const item = [...ps.hand, ...(ps.temp || [])].find((q) => q?.kind === 'item' && q.id === slot.id && !before.has(q.uid));
  const carrier = item ? ps.allChess().find((p) => p.uid === line.carrier) : null;
  if (carrier) prtsEquip(m, ps, item, carrier);
  prtsTakeOffers(m, ps);
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  return true;
}

/**
 * Native PRTS buy/cycle/refresh loop: the fill pass (`fillOnly`) and the buy loop inside the main pass
 * (prtsMainBuySteps), and the planner's alternative branches. The round plan comes from the prep preamble; the loop
 * runs the natural infinite itself only with `infinite` (the planner's branches), the main pass owns it otherwise.
 * No paid refresh while the hand is stuck (prtsHandStuck).
 */
export function* prtsBuyLoopSteps(m, ps, { fillOnly = false, maxRefreshes = 24, infinite = true, foresight = true } = {}) {
  if (!ps) return;
  const gd = gdOf(m, ps);
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  prtsTakeOffers(m, ps);

  let paidRefreshes = 0;
  let freeRefreshesTaken = 0;
  let infinitePasses = 0;
  let memo = null;
  const cachedModel = fieldModel(m, ps);
  const reserve = fundsReserveOf(m, ps);
  const maxPaidRefreshes = Math.min(
    maxRefreshes,
    prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).maxPaidRefreshesForRound(m, ps, gd),
  );
  // row 6o: the paths before the plan's own buy leave the funds the spending plan holds (prtsPlanHold)
  const planHold = prtsPlanHoldFn(m, ps, { foresight });

  for (let guard = 0; guard < 85; guard++) {
    if (guard > 0) yield;
    prtsTakeOffers(m, ps);

    // 0a. The designated hyper seat assembling Investor buys a member it does not own yet before anything else spends
    // the funds or refreshes it away (fill pass included), from the funds the plan does not hold.
    if (buyInvestorMembersFirst(m, ps, { reserve, hold: planHold })) memo = null;

    if (infinite && !fillOnly && infinitePasses < 2 && shouldRunNaturalInfinite(m, ps)) {
      infinitePasses++;
      const desigPolicy = prtsDesignatedPolicy(m, ps);
      const keepEngine = desigPolicy.keepsEngineThroughTeamLpDip(m, ps);
      const maxInfActions = (keepEngine
        ? desigPolicy
        : prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }))
        .naturalInfiniteMaxActions('loop');
      const relaxEngineHold = desigPolicy.relaxesPlanHoldForEngine(m, ps);
      yield* investorFirstSteps(m, ps, naturalInfiniteSteps(m, ps, {
        maxActions: maxInfActions,
        reserve,
        takeOffers: () => prtsTakeOffers(m, ps),
        freeHandRoom: () => makePrtsHandRoom(m, ps),
        floor: (!relaxEngineHold && planHold) ? planHold() : 0,
        mayRefresh: (!relaxEngineHold && planHold) ? () => prtsPlanAllowsRefresh(m, ps, { foresight: true }) : null,
        buyCycleItem: (opts) => buyInfiniteCycleItem(m, ps, opts),
      }), { reserve, hold: planHold });
      memo = null;
      prtsTakeOffers(m, ps);
    }

    const ctx = buildContext(m, ps, cachedModel);
    const ownSig = `${ps.allChess().map((p) => `${p.uid}:${p.id}`).join()}|${ctx.focus}|${prtsSecondList(ctx).join('+')}`;
    if (!memo || memo.sig !== ownSig) {
      memo = { sig: ownSig, cur: prtsChooseLineup(m, ps, ctx, { fast: true }) };
    }
    const cur = memo.cur;
    const chosenSet = new Set(cur.set.map((p) => p.uid));
    const ownedN = ps.allChess().length;
    const boardFull = ownedN >= ps.deployCap;

    const usedHand = ps.hand.filter(Boolean).length;
    if (usedHand >= gd.benchSize - 1 && ownedN > ps.deployCap) {
      sellWeakestPrtsHand(m, ps, chosenSet, ctx, { keepPairs: true, keepFresh: true });
    }

    if (freeSlot(ps.hand) < 0 && ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && ps.priceOf(s) <= ps.funds && prtsMergesNow(m, ps, s.id))) {
      sellWeakestPrtsHand(m, ps, chosenSet, ctx, { keepPairs: true, handOnly: true, keepFresh: true });
      if (freeSlot(ps.hand) < 0) {
        sellWeakestPrtsHand(m, ps, chosenSet, ctx, { keepPairs: false, handOnly: true, keepFresh: false });
      }
    }

    // Row 6o: the spending plan over this shop and the next ones comes first. Every purchase before its own buy (step
    // 3) leaves the funds it holds (`hold`), and the item lines it chose are bought by step 3 on the plan's carrier.
    // (prtsCurrentPlan: the plan of this state, which the paths' hold reads too; its inputs are this loop's)
    const evalOpts = { fillOnly, reserve, boardFull, cur };
    const remRefreshes = Math.max(0, maxPaidRefreshes - paidRefreshes) + Math.max(0, ps.shop.freeRefreshes || 0);
    const rolePlanMaxDepth = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).spendPlanMaxDepth(m, ps);
    const maxDepth = !fillOnly && remRefreshes < rolePlanMaxDepth ? remRefreshes : null;
    const plan = foresight
      ? prtsCurrentPlan(m, ps, { foresight: true, ctx, cur, ...(maxDepth != null ? { maxDepth } : {}) })
      : null;
    const hold = plan ? (idx = -1) => prtsPlanHold(m, ps, { idx, plan }) : null;
    const itemHold = plan
      ? (idx) => (plannedOption(plan, idx)?.reads ? Infinity : hold(idx))
      : null;

    // 0. Complete affordable shop merges before cycling or buying non-merging shop items.
    if (freeSlot(ps.hand) >= 0) {
      let bestMergeSlot = -1;
      let bestMergeScore = -Infinity;
      let bestMergePrice = Infinity;
      ps.shop.slots.forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = ps.priceOf(slot);
        if (price > ps.funds || !prtsMergesNow(m, ps, slot.id)) return;
        if (hold && ps.funds - price < hold(idx)) return;
        const sc = prtsBuyScore(m, ps, slot.id, ctx, { offerAt: MERGE_OFFER_NOW }) - price;
        if (sc > bestMergeScore + 1e-9 || (bestMergeSlot >= 0 && Math.abs(sc - bestMergeScore) <= 1e-9 && price < bestMergePrice)) {
          bestMergeScore = sc;
          bestMergeSlot = idx;
          bestMergePrice = price;
        }
      });
      // row SP16: with two merges to take, the order that rolls the better offers goes first (prtsMergeOrder)
      const ordered = bestMergeSlot >= 0 ? prtsMergeOrder(m, ps, ctx, { hold }) : null;
      if (ordered && ordered.first !== bestMergeSlot) bestMergeSlot = ordered.first;
      if (bestMergeSlot >= 0) {
        rememberMergeWant(m, ps, ctx, ps.shop.slots[bestMergeSlot]?.id);
        noteMergeRead(m, ps, ctx, ps.shop.slots[bestMergeSlot]?.id, ordered);
      }
      if (bestMergeSlot >= 0 && tryAction(() => ps.buy(bestMergeSlot))) {
        memo = null;
        yield;
        prtsTakeOffers(m, ps);
        useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
        continue;
      }
    }

    // the sustain need is a value term of the plan (prtsNeedTerms); this buyer adds only what the plan's funds leave
    if (!fillOnly && !ctx.hasTeamMedic && m.round >= 3 && m.round <= gd.bossRound
      && buyNeededCoopHealer(m, ps, { reserve, hold })) {
      memo = null;
      yield;
      prtsTakeOffers(m, ps);
      continue;
    }

    // 1. Instant morph / zero-cost / Investor+Dusk stack cycling during full buy pass.
    if (!fillOnly) {
      const cycleIdx = findCycleCandidate(m, ps, ctx, { hold });
      if (cycleIdx >= 0) {
        const slot = ps.shop.slots[cycleIdx];
        const preOwnedBases = ctx.owned.bases;
        const beforeUids = new Set(ps.allChess().map((p) => p.uid));
        const mergesNow = ps.completesChessMerge(slot.id);
        if (tryAction(() => ps.buy(cycleIdx))) {
          memo = null;
          yield;
          prtsTakeOffers(m, ps);
          useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });

          if (!mergesNow) {
            const fresh = ps.allChess().find((p) => !beforeUids.has(p.uid));
            if (fresh && !gd.isGolden(fresh.id) && !isSaleLocked(m, ps, fresh)) {
              const frec = gd.chess(fresh.id);
              const fbase = gd.baseIdOf(fresh.id);
              const keepMorph = !sellOnArrivalMorph(m, ps, frec, ctx.focus);
              const fecon = analyzeChessGarrisons(m, ps, frec, ctx.focus, ctx.seconds);
              const fcopies = copyCountsMap(gd, ps).get(fbase) || 0;
              const need = gd.mergeCount(fbase) || 3;
              const focusNeed = ctx.focus && !preOwnedBases.has(fbase)
                && (frec?.bonds || []).includes(ctx.focus)
                && (ctx.owned.counts.get(ctx.focus) || 0) < topBondThreshold(gd, ctx.focus);
              const keepUnit = frec?.diyFor
                || (fcopies >= 2 && fcopies < need && (frec?.tier || 1) >= 3)
                || fecon.benchPassive
                || fecon.isGainCountEngine
                || fecon.isRefreshEngine
                || focusNeed;

              if (!keepMorph || !keepUnit) {
                if (!keepMorph) {
                  tryAction(() => ps.sell(fresh.uid));
                } else {
                  const postCtx = buildContext(m, ps, cachedModel);
                  const postCur = prtsChooseLineup(m, ps, postCtx, { fast: true });
                  const inPost = postCur.set.some((p) => p.uid === fresh.uid);
                  if (!inPost) {
                    tryAction(() => ps.sell(fresh.uid));
                  }
                }
              }
            }
          }
          continue;
        }
      }
    }

    // 2. Priority shop items (Damazti Isomorph, bond items for bridges, consumables, Projection/Mimicry).
    const gearPol = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).combatGearPolicy(m, ps);
    if (!fillOnly && buyBestPrtsShopItem(m, ps, {
      takeOffers: () => prtsTakeOffers(m, ps),
      allowLooseCombatGear: gearPol.allowLooseInBuyLoop,
      hold: itemHold,
    })) {
      memo = null;
      continue;
    }

    // 3. Evaluate best shop chess purchase (evalShopChess), with the next shops in view when foresight is on: the
    // spending plan (prtsSpendPlan) names the buys of this shop and whether a refresh leads to better ones (row 6o).
    let bestSlot = -1;
    let bestScore = -Infinity;
    let bestPrice = Infinity;
    let bypassEv = false;

    if (freeSlot(ps.hand) >= 0) {
      ps.shop.slots.forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = ps.priceOf(slot);
        if (price > ps.funds) return;
        const ev = evalShopChess(m, ps, slot, ctx, { ...evalOpts, funds: ps.funds });
        if (!ev) return;
        const sc = ev.sc;
        if (sc > bestScore + 1e-9 || (Math.abs(sc - bestScore) <= 1e-9 && price < bestPrice)) {
          bestScore = sc;
          bestSlot = idx;
          bestPrice = price;
          bypassEv = ev.bypassEv;
        }
      });
    }

    const refreshCost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    const rollBuffer = refreshCost > 0 ? Math.max(2, reserve) : reserve;
    const canPaidRefresh = !fillOnly && paidRefreshes < maxPaidRefreshes
      && ps.funds >= refreshCost + rollBuffer;
    const minBuyScore = boardFull ? 6 : 2;
    let shouldBuy = bestSlot >= 0 && bestScore >= minBuyScore;
    // the fill pass buys by its own rule, from the funds the plan does not hold (the plan, built above, still stands:
    // nothing was bought since); there the plan also decides whether a free refresh is worth taking

    if (plan && !fillOnly) {
      // the plan replaces the blind refresh-versus-buy check below: it sees what the refreshes would show
      shouldBuy = plan.buys.length > 0;
      if (shouldBuy) bestSlot = plan.buys[0];
      // row 6p2: the best few unit buys tested on this wave in rehearsal (count mode, and fed mode on the page's pool;
      // botPrtsProbe.js)
      const probed = shouldBuy ? prtsProbeBuyPick(m, ps, plan) : null;
      if (probed) bestSlot = probed.slot;
    } else if (plan && shouldBuy && ps.funds - bestPrice < hold(bestSlot)) {
      shouldBuy = false;
    } else if (shouldBuy && boardFull && !bypassEv && canPaidRefresh && refreshCost > 0) {
      const ev = refreshMergeEv(m, ps, ctx);
      if (bestScore < (ev * bestPrice) / refreshCost) shouldBuy = false;
    }

    // rows 6i, 6j2: an item line of the plan is bought and equipped on the carrier whose result the plan valued
    const line = plan && !fillOnly && shouldBuy ? plannedOption(plan, bestSlot) : null;
    if (line?.reads) {
      if (!buyPlanLine(m, ps, bestSlot, line)) return;
      memo = null;
      continue;
    }

    if (shouldBuy) {
      const bought = ps.shop.slots[bestSlot];
      if (bought?.kind === 'item') {
        if (!tryAction(() => ps.buy(bestSlot))) return;
        memo = null;
        useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
        continue;
      }
      const boughtRec = gd.chess(bought.id);
      const before = sellOnArrivalMorph(m, ps, boughtRec, ctx.focus) ? new Set(ps.allChess().map((p) => p.uid)) : null;
      if (!tryAction(() => ps.buy(bestSlot))) return;
      memo = null;
      if (before) {
        const fresh = ps.allChess().find((p) => !before.has(p.uid) && !gd.isGolden(p.id));
        if (fresh && !isSaleLocked(m, ps, fresh)) tryAction(() => ps.sell(fresh.uid));
      }
      continue;
    }

    // 4. Refresh decisions: free refreshes, rigged band refreshes, refresh-engine stacks, or paid shop rolls. With
    // foresight a refresh needs a target: the plan's horizon (rows 6b, 6h: a free refresh carries over to the next prep,
    // `shop.freeRefreshes`, so one that can buy nothing is kept), or, with nothing affordable, a free refresh to a shop
    // worth freezing. Without foresight a refresh must leave at least the cheapest card's fund (1, chess.json price).
    // A rigged band refresh pays for the focus member it shows, so it needs a hand that can take it (prtsHandStuck); a
    // refresh-engine stack pays from the refresh itself and needs no slot.
    const bandRigged = fillOnly
      && ctx.focus
      && bandRefreshGain(m, ps, ctx.focus, { sure: true }) >= 1
      && !prtsHandStuck(m, ps);
    const refreshLayerGain = m.round < gd.bossRound ? refreshLayers(m, ps) : 0;
    const wantRefresh = plan ? plan.horizon >= 1 : ps.funds - refreshCost >= 1;

    const hasHandSpace = freeSlot(ps.hand) >= 0;
    const preUnlockHyperRefresh = prtsDesignatedPolicy(m, ps).isDesignatedEngineSeat(m, ps)
      && hasActiveEngineBond(m, ps, gd)
      && !hasUnlockedEngine(m, ps, gd);

    if (ps.shop.freeRefreshes > 0 && freeRefreshesTaken < 24 && hasHandSpace && (wantRefresh || plan?.freezeLook)) {
      if (!tryAction(() => ps.refresh())) return;
      freeRefreshesTaken++;
      continue;
    }

    const canTakePaid = refreshCost === 0 || paidRefreshes < maxPaidRefreshes;
    if (bandRigged && canTakePaid && hasHandSpace && ps.funds >= refreshCost + 2 + reserve) {
      if (!tryAction(() => ps.refresh())) return;
      if (refreshCost > 0) paidRefreshes++;
      continue;
    }

    if (!fillOnly && canTakePaid && hasHandSpace && !preUnlockHyperRefresh && refreshLayerGain >= 2 && ps.funds >= refreshCost + 2 + reserve) {
      if (!tryAction(() => ps.refresh())) return;
      if (refreshCost > 0) paidRefreshes++;
      continue;
    }

    if (canPaidRefresh && hasHandSpace && wantRefresh && (!ps.shop.frozen || paidRefreshes === 0) && !prtsHandStuck(m, ps)) {
      if (!tryAction(() => ps.refresh())) return;
      paidRefreshes++;
      continue;
    }

    return;
  }
}

/**
 * The spendDown owner outside the Hidden Core: the funds this prep would lose go on priority items, cycles, merges,
 * custom operators and focus members, then on refreshes (at most 10 passes), never past a frozen shop or one that shows
 * something wanted, and none while the hand is stuck (prtsHandStuck). A missing Investor or Kjerag member is bought
 * first. A band that keeps its funds spends nothing. With foresight a refresh needs a target in the next shops
 * (prtsSpendPlan), and the funds still left buy alliance coins to keep (bankLeftoverWithCoin).
 * @param {{ foresight?: boolean }} [opts]
 */
export function prtsSpendDown(m, ps, { foresight = true } = {}) {
  if (!ps) return;
  const gd = gdOf(m, ps);
  if (gd.leftoverKeptBands?.includes(ps.bandId) && fundsReserveOf(m, ps) > 0) return;
  const cachedModel = fieldModel(m, ps);

  const reserve = fundsReserveOf(m, ps);
  const maxPaidRefreshes = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).maxPaidRefreshesForRound(m, ps, gd);
  let paidRefreshes = 0;
  // row 6o: each pass asks the spending plan first; the purchases before its own buy leave the funds it holds
  const planHold = prtsPlanHoldFn(m, ps, { foresight });
  for (let guard = 0; guard < 10; guard++) {
    prtsTakeOffers(m, ps);
    useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
    // a missing Investor or Kjerag member is bought before the purchases and the refresh below
    buyInvestorMembersFirst(m, ps, { reserve, hold: planHold });
    const kjeragReserve = planHold ? Math.max(reserve, planHold()) : reserve;
    prtsBuyMissingKjerag(m, ps, { reserve: kjeragReserve, isProtected: planProtected, takeOffers: prtsTakeOffers });
    const ctx = buildContext(m, ps, cachedModel);
    const plan = foresight ? prtsCurrentPlan(m, ps, { foresight: true, ctx }) : null;
    const hold = plan ? (idx = -1) => prtsPlanHold(m, ps, { idx, plan }) : null;
    const itemHold = plan ? (idx) => (plannedOption(plan, idx)?.reads ? Infinity : hold(idx)) : null;

    if (buyBestPrtsShopItem(m, ps, {
      takeOffers: () => prtsTakeOffers(m, ps),
      allowLooseCombatGear: true,
      hold: itemHold,
    })) {
      continue;
    }

    if (freeSlot(ps.hand) >= 0) {
      const cycleIdx = findCycleCandidate(m, ps, ctx, { hold });
      if (cycleIdx >= 0 && tryAction(() => ps.buy(cycleIdx))) continue;

      const buyableIdx = ps.shop.slots.findIndex((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return false;
        if (ps.priceOf(slot) > ps.funds) return false;
        if (hold && ps.funds - ps.priceOf(slot) < hold(idx)) return false;
        const rec = gd.chess(slot.id);
        return prtsMergesNow(m, ps, slot.id)
          || !!rec?.diyFor
          || (ctx.focus && !ctx.owned.bases.has(gd.baseIdOf(slot.id)) && (rec?.bonds || []).includes(ctx.focus));
      });
      if (buyableIdx >= 0 && tryAction(() => ps.buy(buyableIdx))) continue;
    }

    // the plan's own buy of this shop (an item line on its carrier) comes before the refresh checks below: a shop
    // that shows something wanted stops refreshes, not the plan's purchases
    if (plan?.buys.length) {
      const first = plannedOption(plan, plan.buys[0]);
      const ok = first?.reads
        ? buyPlanLine(m, ps, plan.buys[0], first)
        : tryAction(() => ps.buy(plan.buys[0]));
      if (ok) continue;
      break;
    }

    const holdsWanted = ps.shop.slots.some((slot) => {
      if (!slot || slot.sold) return false;
      if (slot.kind === 'item') return !!gd.item(slot.id)?.canGiveBond;
      const rec = gd.chess(slot.id);
      return prtsMergesNow(m, ps, slot.id)
        || (!!rec?.diyFor && !ps.allChess().some((p) => gd.baseIdOf(p.id) === gd.baseIdOf(slot.id) && gd.isGolden(p.id)));
    });
    if (ps.shop.frozen || holdsWanted) break;

    const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (cost > 0 && (prtsHandStuck(m, ps) || paidRefreshes >= maxPaidRefreshes)) break;
    // rows 6b / 6o: a refresh needs a target the next shops show (the spending plan above, items included through the
    // snipe list and its item lines); without foresight it must leave at least the cheapest card's fund
    if (plan) {
      if (plan.horizon < 1) break;
    } else if (ps.funds - cost < 1) {
      break;
    }
    if (ps.funds < cost || !tryAction(() => ps.refresh())) break;
    if (cost > 0) paidRefreshes++;
  }
  bankLeftoverWithCoin(m, ps);
}

/** The alliance coin (盟约之币): price 1, destroyed on equip for 1 fund (data/items.json equip_destory_gain_random_coin). */
const ALLIANCE_COIN_ID = 'chess_item_1_03_e_a';

/**
 * Row 6d: the funds left at the end of the spend-down are lost at the prep end (META §1 prep end), so each fund left
 * buys the alliance coin from the shop when it shows one, and coins are kept in the hand for the rest of this prep
 * (prtsState(ps).bankedCoinRound, read by useImmediateConsumables) to give their fund back at the next prep. Never with
 * fewer than two free hand slots, in the last round, nor on a band that keeps its funds.
 */
function bankLeftoverWithCoin(m, ps) {
  const gd = gdOf(m, ps);
  if (gd.leftoverKeptBands?.includes(ps.bandId) || m.round >= gd.lastRound) return;
  for (let guard = 0; guard < ps.shop.slots.length; guard++) {
    if (ps.funds < 1 || countFree(ps.hand) < 2) return;
    const idx = ps.shop.slots.findIndex((s) => s && !s.sold && s.kind === 'item' && s.id === ALLIANCE_COIN_ID
      && ps.priceOf(s) <= ps.funds);
    if (idx < 0) return;
    if (!tryAction(() => ps.buy(idx))) return;
    prtsState(ps).bankedCoinRound = m.round;
  }
}

// Bot tuning (playbook SP15): the hand slots the leftover pass leaves free, for the next prep's first buy (a full hand
// refuses every purchase, player/economy.js buy) and a merge reward's pick.
const LEFTOVER_FREE_HAND = 1;
// Bot tuning: purchases per leftover pass at most (each is a shop card, so the shop's slots bound it anyway); it also
// bounds the pass's note on the seat state (`leftover.buys`), which travels in replay files.
export const LEFTOVER_MAX_BUYS = 4;

/**
 * The leftover pass's best card of the live shop, or null: an operator card she can pay with a hand slot left
 * (LEFTOVER_FREE_HAND; a copy that completes a merge needs only one free slot, the merge frees the others), not a merge
 * she holds for a higher shop level (prtsHoldMerge), and worth more than 0 by her buy score (prtsBuyScore, a merge's
 * reward read at the shop as it stands). The price is not taken off: the funds lapse otherwise. Ties: the lower slot.
 */
function bestLeftoverCard(m, ps, ctx) {
  const gd = ctx.gd;
  const free = countFree(ps.hand);
  let best = null;
  (ps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    const rec = gd.chess(slot.id);
    if (!rec || (rec.isDiy && !rec.diyFor)) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds) return;
    const merges = !!ps.completesChessMerge(slot.id);
    if (merges ? free < 1 : free <= LEFTOVER_FREE_HAND) return;
    if (merges && prtsHoldMerge(m, ps, slot.id)) return;
    const score = prtsBuyScore(m, ps, slot.id, ctx, { offerAt: MERGE_OFFER_NOW });
    if (!(score > 0)) return;
    if (!best || score > best.score) best = { idx, id: slot.id, price, score };
  });
  return best;
}

/**
 * Playbook SP15, the leftover pass: after her layout is committed and before Ready (botPrts.js PRTS_PLACEMENT
 * finishLayout), the funds the prep end would lose are spent on what she can still use. Which funds are leftovers,
 * from the code: the prep end zeroes the funds unless the seat's strategy keeps them (player/round.js:97,
 * gamedata.js leftoverKeptBands, the default list `band_cannot`). On a strategy that keeps them nothing is a leftover:
 * every fund she holds carries to the next prep, the band's reserve (botPrtsMacro.js fundsReserveOf) and what she
 * holds for a foreseen shop included, so the pass does nothing. On any other strategy every fund still in hand lapses:
 * a hold for a foreseen shop ends with this prep (no shop is left in it), so all of it is a leftover.
 * In order: one level-up her curve takes by the next round (botPrtsMacro.js prtsLeftoverLevelPrice: next round she
 * would pay this price less 1); then the live shop's operator cards her buy score values above 0, best first
 * (bestLeftoverCard: a card bought now is hers next prep, and one she does not want sells for its sale price then); then
 * alliance coins to keep (bankLeftoverWithCoin). Never a purchase of no value; no refresh (the spend-down's refresh
 * rules already ran) and no item for a carrier (equipping would change the rehearsed board). Nothing in the last round.
 * Deterministic: no random draw, ties by slot. Notes `prtsState(ps).leftover` = { round, kept, from, level, buys, left }
 * (`buys`: at most LEFTOVER_MAX_BUYS { id, price, score }).
 */
export function prtsLeftoverSpend(m, ps) {
  if (!ps?.shop) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const note = { round: m.round, kept: false, from: ps.funds, level: 0, buys: [], left: ps.funds };
  st.leftover = note;
  if (gd.leftoverKeptBands?.includes(ps.bandId)) {
    note.kept = true;
    return note;
  }
  if (m.round >= gd.lastRound || !(ps.funds > 0)) return note;
  const level = prtsLeftoverLevelPrice(m, ps);
  if (level > 0 && tryAction(() => ps.levelUp())) note.level = level;
  for (let guard = 0; guard < LEFTOVER_MAX_BUYS && ps.funds > 0; guard++) {
    const beforeUids = new Set(ps.allChess().map((p) => p.uid));
    const best = bestLeftoverCard(m, ps, buildContext(m, ps));
    if (!best || !tryAction(() => ps.buy(best.idx))) break;
    note.buys.push({ id: best.id, price: best.price, score: Math.round(best.score * 10) / 10 });
    // UV33: tag pure fund-banking purchases so next prep's bench trim can liquidate them if still unwanted
    const newly = ps.allChess().find((p) => !beforeUids.has(p.uid) && p.id === best.id);
    if (newly) {
      const banked = Array.isArray(st.bankedUids) ? st.bankedUids : [];
      if (!banked.includes(newly.uid)) st.bankedUids = [...banked, newly.uid].slice(-12);
    }
    // a copy that completed a merge opens its reward offer: taken now, as every buy path does
    prtsTakeOffers(m, ps);
  }
  bankLeftoverWithCoin(m, ps);
  note.left = ps.funds;
  return note;
}

// Bot tuning (the lead's freeze rule, 2026-12-19): one card justifies a freeze in at most this many preps in a row. A
// card still unbought after that is not worth keeping the shop for, so the next round start rerolls it.
const FREEZE_STREAK_MAX = 2;

/**
 * The funds the next prep opens with as far as they are known now: the next round's income (gamedata.js `income`, the
 * value player/round.js startRound credits) and the pending funds so far, plus the funds a band that keeps them
 * carries over. This round's battle coins and the onIncome effects are not known yet.
 */
function nextPrepFunds(m, ps) {
  const gd = gdOf(m, ps);
  const income = typeof gd.income === 'function' ? Number(gd.income(m.round + 1)) || 0 : 0;
  const kept = gd.leftoverKeptBands?.includes(ps.bandId) ? ps.funds : 0;
  return income + (Number(ps.pendingFunds) || 0) + kept;
}

/**
 * Why `slot` is worth a freeze, or null: a copy that completes a merge she takes now (prtsMergesNow: never a copy whose
 * merge she holds), a custom operator whose elite she lacks, a missing focus member while the focus is short of its top
 * threshold, a bond-giving item.
 */
function freezeReasonOf(m, ps, slot) {
  if (!slot || slot.sold) return null;
  const gd = gdOf(m, ps);
  if (slot.kind === 'item') {
    const itemRec = gd.item(slot.id);
    if (!itemRec) return null;
    if (itemRec.canGiveBond) return 'bondItem';
    const focus = prtsState(ps).focus ?? null;
    if (focus && itemRec.giveBondId === focus) {
      const cap = ps.deployCap || gd.deployCap || 8;
      const emblemCount = countOwnedEmblemsFor(gd, ps, focus);
      const morphCount = countOwnedMorphs(gd, ps);
      const needsCopy = emblemCount === 0 || morphCount > emblemCount;
      if (needsCopy && (hasOwnedMorph(gd, ps) || hasFreeBondItem(gd, ps) || topBondThreshold(gd, focus) > cap)) {
        return 'bondItem';
      }
    }
    return null;
  }
  const rec = gd.chess(slot.id);
  if (!rec) return null;
  if (prtsMergesNow(m, ps, slot.id)) return 'merge';
  const base = gd.baseIdOf(slot.id);
  if (rec.diyFor && !ps.allChess().some((p) => gd.baseIdOf(p.id) === base && gd.isGolden(p.id))) return 'custom';
  const focus = prtsState(ps).focus ?? null;
  if (!focus || !(rec.bonds || []).includes(focus)) return null;
  const owned = ownedBandSummary(m, ps);
  if ((owned.counts.get(focus) || 0) >= topBondThreshold(gd, focus) || owned.bases.has(base)) return null;
  return 'focus';
}

/**
 * The fill pass's first purchase: the operator cards her last prep froze the shop for (`prtsState(ps).freeze`), bought
 * before anything else spends the funds while they are still worth it (freezeReasonOf, read again on this prep's plan)
 * and affordable above the reserve, with a free hand slot. A target she cannot or no longer wants to buy is dropped:
 * the round start already unfroze the shop (player/round.js startRound), so nothing holds her refreshes. Once per prep.
 * Returns how many she bought.
 * @param {{ reserve?: number }} [opts]
 */
export function prtsBuyFrozenTargets(m, ps, { reserve = 0, hold = null, markTried = true } = {}) {
  const fz = prtsState(ps).freeze;
  if (!fz || fz.round !== m.round - 1 || !Array.isArray(fz.ids) || !fz.ids.length || fz.tried === m.round) return 0;
  let bought = 0;
  let blockedByHand = false;
  // each purchase marks one slot sold, so the shop's slot count bounds the loop
  for (let guard = 0; guard < ps.shop.slots.length; guard++) {
    if (freeSlot(ps.hand) < 0) {
      blockedByHand = ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess' && fz.ids.includes(s.id)
        && ps.priceOf(s) <= ps.funds - reserve && freezeReasonOf(m, ps, s));
      break;
    }
    // row 6o: a frozen card is bought first only from the funds this prep's plan does not hold for better buys
    const idx = ps.shop.slots.findIndex((s, i) => s && !s.sold && s.kind === 'chess' && fz.ids.includes(s.id)
      && ps.priceOf(s) <= ps.funds - reserve && freezeReasonOf(m, ps, s)
      && !(hold && ps.funds - ps.priceOf(s) < hold(i)));
    if (idx < 0 || !tryAction(() => ps.buy(idx))) break;
    bought++;
    prtsTakeOffers(m, ps);
  }
  if (markTried && !blockedByHand) fz.tried = m.round;
  return bought;
}

/**
 * The maybeFreeze owner: freezes the shop (free) when it shows a card the seat wants but cannot pay now and can pay
 * at the next prep start (nextPrepFunds): a missing Investor member on the assembling hyper seat (investorShopPick at
 * any price) or a card freezeReasonOf names; a missing Kjerag member on the assembling Jessica seat freezes it too
 * (prtsPagerFreeze, bought first by the next fill pass). The targets go to `prtsState(ps).freeze`, which the next prep's
 * fill pass buys first (prtsBuyFrozenTargets); a card that was the target of the last FREEZE_STREAK_MAX preps in a row
 * freezes nothing.
 */
export function prtsMaybeFreeze(m, ps) {
  if (!ps) return;
  // the step after the spend-down (botPrep.js createPrepSteps): this prep spends nothing more, so a pot or coin used
  // from here on would pay funds the prep end takes away (botPrtsItems.js useImmediateConsumables, row 6f follow-up)
  prtsState(ps).spendDoneRound = m.round;
  if (ps.shop.frozen) return;
  const st = prtsState(ps);
  const prev = st.freeze?.round === m.round - 1 && st.freeze.streak ? st.freeze.streak : {};
  const nextFunds = nextPrepFunds(m, ps);
  const worth = (slot) => !!slot && ps.priceOf(slot) <= nextFunds && (prev[slot.id] || 0) < FREEZE_STREAK_MAX;
  const freezeFor = (ids) => {
    if (!tryAction(() => ps.freeze())) return;
    const streak = {};
    for (const id of ids) streak[id] = (prev[id] || 0) + 1;
    st.freeze = { round: m.round, ids, streak };
  };

  // the Investor member the assembling hyper seat would buy at any price, frozen when it cannot pay it
  const investorIdx = prtsDesignatedPolicy(m, ps).assemblyShopPick(m, ps, { reserve: -Infinity });
  const investorSlot = investorIdx >= 0 ? ps.shop.slots[investorIdx] : null;
  if (investorSlot && ps.priceOf(investorSlot) > ps.funds - fundsReserveOf(m, ps) && worth(investorSlot)) {
    freezeFor([investorSlot.id]);
    return;
  }
  if (prtsPagerFreeze(m, ps)) {
    st.freeze = { round: m.round, ids: [], streak: {} };
    return;
  }

  const ids = [];
  for (const slot of ps.shop.slots) {
    if (!slot || slot.sold || ps.priceOf(slot) <= ps.funds || !worth(slot) || !freezeReasonOf(m, ps, slot)) continue;
    if (!ids.includes(slot.id)) ids.push(slot.id);
  }
  if (ids.length) freezeFor(ids);
}

/**
 * Targeted Investor/Dusk-aware stack trading & R14 Hidden Core threshold push:
 * - Mode B (R14 bossRound): when team active layers are within 260 of the 1200 (co-op) / 350 (solo)
 *   Hidden Core gate, buy cheap ID Tags and high-ROI layer units before R14 prep ends.
 * - Mode A (R4-R13): when Investor x2/x3 or Dusk/Xiaoman gainCountLayers is active, execute
 *   zero-cost/profit cycles and >= 4 layers/gold trades with safe sell-back.
 * `hold`, when given (prtsPlanHoldFn): the trades and their refreshes leave the funds the spending plan holds (row 6o).
 */
export function prtsInvestorTradeLoop(m, ps, { maxSteps = 6, postBuy = false, hold = null } = {}) {
  if (!ps) return false;
  // a missing Investor member is bought before this loop's purchases and refreshes spend the funds
  const assembled = buyInvestorMembersFirst(m, ps, { reserve: fundsReserveOf(m, ps), hold }) > 0;
  if (freeSlot(ps.hand) < 0) return assembled;
  const gd = gdOf(m, ps);
  if (gd.leftoverKeptBands?.includes(ps.bandId)) return assembled;
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);

  const isBossRound = m.round === gd.bossRound;
  const isWaveTrade = m.round >= 4 && m.round < gd.bossRound;
  if (!isBossRound && !isWaveTrade) return assembled;
  const reserve = Math.max(fundsReserveOf(m, ps), hold ? hold() : 0);

  let didAny = assembled;
  if (isBossRound) {
    const aliveTeamLayers = () => {
      const alive = typeof m.alivePlayers === 'function' ? m.alivePlayers() : (m.order || []).filter((p) => p?.alive);
      return alive.reduce((s, p) => s + (typeof p.activatedLayers === 'function' ? p.activatedLayers() : 0), 0);
    };
    const hcTarget = (m.isSolo ? 350 : 1200) * (m.roomScale || 1);
    const initialLayers = aliveTeamLayers();
    const minWindow = postBuy ? hcTarget - 220 : hcTarget - 320;
    const maxWindow = postBuy ? hcTarget + 10 : hcTarget + 70;
    if (initialLayers < minWindow || initialLayers > maxWindow) return false;

    let hcRefreshes = 0;
    for (let step = 0; step < maxSteps; step++) {
      const curLayers = aliveTeamLayers();
      if (curLayers > hcTarget + 60 || freeSlot(ps.hand) < 0) break;
      prtsTakeOffers(m, ps);
      const idTagIdx = ps.shop.slots.findIndex((sl) => sl && !sl.sold && sl.kind === 'item'
        && sl.id === 'chess_item_1_04_e_a' && ps.priceOf(sl) <= ps.funds - reserve);
      if (idTagIdx >= 0 && tryAction(() => ps.buy(idTagIdx))) {
        useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
        didAny = true;
        continue;
      }

      const invMul = investorMultiplier(ps);
      const gainPerBuy = gainCountLayers(m, ps);
      const activeOnly = new Set(Object.entries(ps.bonds || {}).filter(([, b]) => b?.active).map(([id]) => id));
      const copies = copyCountsMap(gd, ps);
      const boardFull = ps.allChess().length >= ps.deployCap;

      const nearHc = curLayers >= hcTarget - 60 && curLayers <= hcTarget + 20;
      const pushUrgent = curLayers >= hcTarget - 80 && curLayers <= hcTarget;
      const buyReserve = pushUrgent ? reserve : Math.max(reserve, 4);
      const minTrueLayers = nearHc ? 2 : 3;
      const minRoi = nearHc ? 1 : 3;

      let bestIdx = -1;
      let bestRoi = 0;
      ps.shop.slots.forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        // a layer trade, sold again unless the lineup takes it: never a custom tier 6 operator (customKeepUids)
        if (isCustomKeepId(gd, slot.id)) return;
        const price = ps.priceOf(slot);
        if (price > ps.funds || ps.funds - price < buyReserve) return;
        const rec = gd.chess(slot.id);
        if (!rec) return;
        let activeGain = 0;
        for (const [b, n] of acquireLayers(m, ps, rec)) {
          if (activeOnly.has(b)) activeGain += n;
        }
        const trueLayers = gainPerBuy + activeGain * invMul;
        const roi = trueLayers / Math.max(1, price - 1);
        if (trueLayers >= minTrueLayers && roi >= minRoi && roi > bestRoi) {
          bestRoi = roi;
          bestIdx = idx;
        }
      });
      if (bestIdx < 0) {
        const refreshCost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
        const maxPaid = prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).maxPaidRefreshesForRound(m, ps, gd);
        const maxHcRefreshes = postBuy
          ? (pushUrgent ? 3 : 2)
          : (curLayers >= hcTarget - 100 ? 2 : 1);
        const refMinFunds = postBuy ? refreshCost + reserve + 3 : refreshCost + reserve + 7;
        const refFloor = postBuy ? hcTarget - 220 : hcTarget - 260;
        if (curLayers >= refFloor && hcRefreshes < maxHcRefreshes
          && (refreshCost === 0 || hcRefreshes < maxPaid)
          && ps.funds >= refMinFunds && tryAction(() => ps.refresh())) {
          hcRefreshes++;
          continue;
        }
        break;
      }

      const bought = ps.shop.slots[bestIdx];
      const base = gd.baseIdOf(bought.id);
      const copiesBefore = copies.get(base) || 0;
      const mergesNow = ps.completesChessMerge(bought.id);
      const beforeUids = new Set(ps.allChess().map((p) => p.uid));
      if (!tryAction(() => ps.buy(bestIdx))) break;
      didAny = true;
      prtsTakeOffers(m, ps);
      useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });

      if (!mergesNow && boardFull && copiesBefore === 0) {
        const fresh = ps.allChess().find((p) => !beforeUids.has(p.uid));
        if (fresh && !gd.isGolden(fresh.id) && !isSaleLocked(m, ps, fresh)) {
          const curSet = prtsChooseLineup(m, ps, buildContext(m, ps), { fast: true }).set;
          if (!curSet.some((p) => p.uid === fresh.uid)) {
            tryAction(() => ps.sell(fresh.uid));
          }
        }
      }
    }
    return didAny;
  }

  for (let step = 0; step < maxSteps; step++) {
    if (step > 0 && buyInvestorMembersFirst(m, ps, { reserve })) didAny = true;
    if (freeSlot(ps.hand) < 0) break;
    const invMul = investorMultiplier(ps);
    const gainPerBuy = gainCountLayers(m, ps);
    if (invMul < 2 && gainPerBuy < 2) break;

    const copies = copyCountsMap(gd, ps);
    const owned = ownedBandSummary(m, ps);
    const ownedBefore = owned.bases;
    const boardFull = ps.allChess().length >= ps.deployCap;
    const activeBonds = new Set(Object.entries(ps.bonds || {}).filter(([, b]) => b?.active).map(([id]) => id));
    if (focus) activeBonds.add(focus);
    // the trait reader's context: what she owns now (rows 6h2, 6h3)
    const traitCtx = { gd, owned };

    let bestIdx = -1;
    let bestScore = 0;
    ps.shop.slots.forEach((slot, idx) => {
      if (!slot || slot.sold || slot.kind !== 'chess') return;
      // a profit cycle or layer trade, sold again on a full board: never a custom tier 6 operator (customKeepUids)
      if (isCustomKeepId(gd, slot.id)) return;
      const price = ps.priceOf(slot);
      if (price > ps.funds) return;
      const rec = gd.chess(slot.id);
      if (!rec) return;

      const econ = analyzeChessGarrisons(m, ps, rec, focus, seconds);
      let activeGain = 0;
      for (const [b, n] of acquireLayers(m, ps, rec)) {
        if (activeBonds.has(b)) activeGain += n;
      }
      const trueLayers = gainPerBuy + activeGain * invMul;
      const netCost = Math.max(0, price - 1 - econ.gainGoldNext);
      // rows 6h2, 6h3: on a full board the unit is sold again unless kept (below), so the trade must pay as a
      // buy-and-sell (the trait reader's sum above its price, break-even refused); with room it is kept and must pay
      // as a hold
      const tv = traitBuyValues(m, ps, traitCtx, slot.id, price);
      const pays = (boardFull ? tv.buySell : tv.hold) > 1e-9;
      const isProfitCycle = pays && (econ.gainGoldNext > 0 || econ.gainFreeRefresh > 0)
        && ps.funds - price >= reserve;
      const isHighRoi = pays && trueLayers >= 4
        && (trueLayers / Math.max(1, netCost)) >= 4
        && ps.funds - price >= Math.max(reserve, 2);

      let sc = 0;
      if (isProfitCycle) sc = 100 + trueLayers + econ.gainGoldNext * 4 + econ.gainFreeRefresh * 3;
      else if (isHighRoi) sc = trueLayers * 2 - netCost * 3;
      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = idx;
      }
    });
    if (bestIdx < 0) break;

    const bought = ps.shop.slots[bestIdx];
    const base = gd.baseIdOf(bought.id);
    const copiesBefore = copies.get(base) || 0;
    const mergesNow = ps.completesChessMerge(bought.id);
    const beforeUids = new Set(ps.allChess().map((p) => p.uid));
    if (!tryAction(() => ps.buy(bestIdx))) break;
    didAny = true;
    prtsTakeOffers(m, ps);
    useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });

    if (!mergesNow && boardFull && copiesBefore === 0) {
      const fresh = ps.allChess().find((p) => !beforeUids.has(p.uid));
      if (fresh && !gd.isGolden(fresh.id) && !isSaleLocked(m, ps, fresh)) {
        const frec = gd.chess(fresh.id);
        const fbase = gd.baseIdOf(fresh.id);
        if (sellOnArrivalMorph(m, ps, frec, focus)) {
          tryAction(() => ps.sell(fresh.uid));
          continue;
        }
        const fecon = analyzeChessGarrisons(m, ps, frec, focus, seconds);
        const postOwned = ownedBandSummary(m, ps);
        const focusNeed = !!focus && !ownedBefore.has(fbase)
          && (frec?.bonds || []).includes(focus)
          && (postOwned.counts.get(focus) || 0) <= topBondThreshold(gd, focus);
        const keepEngine = fecon.benchPassive || fecon.isGainCountEngine || fecon.isRefreshEngine;
        if (!frec?.diyFor && !focusNeed && !keepEngine) {
          const curSet = prtsChooseLineup(m, ps, buildContext(m, ps), { fast: true }).set;
          if (!curSet.some((p) => p.uid === fresh.uid)) {
            tryAction(() => ps.sell(fresh.uid));
          }
        }
      }
    }
  }
  return didAny;
}

function ensureAdvisorUids(m, ps) {
  if (!ps._botSelf || ps._botSelf.round !== m.round) {
    ps._botSelf = { round: m.round, plan: Object.freeze({}) };
  }
  if (ps._advisorBought?.round !== m.round) {
    ps._advisorBought = { round: m.round, uids: new Set(), refreshStart: ps.stats?.refreshes ?? 0 };
  }
  return ps._advisorBought.uids;
}

function rankedCoopSustainPieces(m, ps) {
  if (!ps || m.isSolo || m.round < 3) return [];
  const gd = gdOf(m, ps);
  if (hasTeamMedic(m, gd)) return [];
  const st = prtsState(ps);
  const isInfection = Object.values(m?.stage?.tiles || {}).some(
    (t) => t?.special === 'infection' || t?.tileKey === 'tile_infection',
  );
  const scorePiece = (p) => {
    const rec = gd.chess(p.id);
    const bonds = rec?.bonds || [];
    const inFocus = !!(st.focus && bonds.includes(st.focus));
    const focusMulti = inFocus && (ps.bonds?.[st.focus]?.count || 0) >= 2;
    const inSecond = bonds.some((b) => isPrtsSecond(st, b));
    const inActiveCore = bonds.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active);
    const isEng = bonds.some((b) => (b === 'visiShip' || b === 'miraShip')
      && !isBondBlocked(m, gd, b));
    return (gd.isGolden(p.id) ? 100 : 0)
      + (inActiveCore ? 35 : 0)
      + (focusMulti ? 20 : 0)
      + (inFocus ? 18 : 0)
      + (inSecond ? 10 : 0)
      + (isEng ? 14 : 0)
      + (isInfection && rec?.attackKind === 'heal' ? 12 : 0)
      + (gd.tierOf(p.id) || 1) * 10
      + (rec?.subProfessionId === 'incantationmedic' || rec?.subProfessionId === 'guardian' ? 12
        : rec?.subProfessionId === 'ringhealer' || rec?.subProfessionId === 'chainhealer'
          || rec?.subProfessionId === 'wandermedic' ? 8 : 0)
      + (p.items?.length || 0) * 5;
  };
  return ps.allChess()
    .filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))
    .sort((a, b) => scorePiece(b) - scorePiece(a) || a.uid - b.uid);
}

/**
 * Best owned team-sustain unit for a co-op seat lacking Touch (kept protected from R3-R14 pruning).
 */
export function bestZeroTouchSustainPiece(m, ps) {
  return rankedCoopSustainPieces(m, ps)[0] ?? null;
}

/**
 * Protects up to `wantCount` distinct team-sustain operators on `_botSelf.plan.keep` (so `chooseLineup`
 * deploys them) and locks all held copies of those bases on `_advisorBought.uids` so pairs merge cleanly.
 */
export function protectZeroTouchSustain(m, ps) {
  const ranked = rankedCoopSustainPieces(m, ps);
  if (!ranked.length) return null;
  const gd = gdOf(m, ps);
  const { wantCount } = sustainNeedOf(m, ps);
  const slotsNeeded = Math.max(1, wantCount);

  const chosenBases = new Set();
  const keepIds = [];
  for (const p of ranked) {
    const base = gd.baseIdOf(p.id);
    if (chosenBases.has(base)) continue;
    chosenBases.add(base);
    keepIds.push(p.id);
    if (chosenBases.size >= slotsNeeded) break;
  }

  const own = ps._botSelf?.round === m.round ? ps._botSelf : null;
  const plan = own?.plan || {};
  const keep = Object.freeze([...new Set([...(plan.keep || []), ...keepIds])]);
  ps._botSelf = { round: m.round, plan: Object.freeze({ ...plan, keep }) };

  const primaryBase = keepIds.length ? gd.baseIdOf(keepIds[0]) : null;
  const secondaryBasesProtected = new Set();
  const uids = ensureAdvisorUids(m, ps);
  for (const p of ranked) {
    const base = gd.baseIdOf(p.id);
    if (!chosenBases.has(base)) continue;
    if (base === primaryBase) {
      uids.add(p.uid);
    } else if (!secondaryBasesProtected.has(base)) {
      secondaryBasesProtected.add(base);
      uids.add(p.uid);
    }
  }
  return ranked[0] ?? null;
}

/**
 * Protects the hyper seat's Investor members (investorKeepUids: the ones that make or will make Investor active)
 * via `_advisorBought.uids` for the rest of this round's prep, with no round, level or LP gate. Every other seat
 * is left untouched. Returns how many were newly protected.
 */
export function protectInvestorMembers(m, ps) {
  if (!ps) return 0;
  const keep = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);
  if (!keep.size) return 0;
  const uids = ensureAdvisorUids(m, ps);
  let added = 0;
  for (const uid of keep) {
    if (uids.has(uid)) continue;
    uids.add(uid);
    added++;
  }
  return added;
}

/**
 * Protects strictly up to ROLE_POLICY.protectEngineMax targeted engine/farming pieces on the hyper seat
 * via `_advisorBought.uids`, leaving anchor/support seats completely free of engine bench lock; the hyper
 * seat's Investor members are protected as well (protectInvestorMembers, not counted in the result).
 */
export function protectPrtsEnginePieces(m, ps, { role = 'anchor', force = false } = {}) {
  const added = protectEngineBridgePieces(m, ps, { role, force });
  protectInvestorMembers(m, ps);
  return added;
}

function protectEngineBridgePieces(m, ps, { role = 'anchor', force = false } = {}) {
  const policy = prtsEffectivePolicy(m, ps, { rawRole: role }).rolePolicyConfig();
  if (!force && !policy.allowEngineBridges) return 0;

  const gd = gdOf(m, ps);
  if (m.round < (force ? 4 : policy.minBridgeRound) || m.round >= gd.bossRound) return 0;
  if (!force && (ps.shop?.level ?? 1) < (m.round >= 5 ? policy.minBridgeLevel : 2)) return 0;
  const minLp = hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : 14;
  if (!force && (ps.lp ?? 0) < minLp) return 0;

  const investBlocked = isBondBlocked(m, gd, 'investShip');
  const visiBlocked = isBondBlocked(m, gd, 'visiShip');
  if (investBlocked && visiBlocked) return 0;

  const investActive = !!ps.bonds?.investShip?.active;
  const visiActive = !!ps.bonds?.visiShip?.active;
  const visiL = ps.layers?.visiShip || 0;

  const all = ps.allChess().filter((p) => p?.kind === 'chess');
  const has501 = all.some((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE);
  const swireAll = all.filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE);
  const hasPrinter = all.some((p) => {
    const b = gd.baseIdOf(p.id);
    return b === MOUNTAIN_BASE || b === INES_BASE || b === DUSK_BASE || b === ASTGENNE_BASE;
  });

  const picked = [];
  const pickedUids = new Set();
  const addPiece = (p) => {
    if (!p || pickedUids.has(p.uid)) return false;
    pickedUids.add(p.uid);
    picked.push(p);
    return true;
  };
  const sortBest = (arr) => arr.slice().sort(
    (a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
      || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
      || a.uid - b.uid,
  );

  // 1) Keep up to 3 distinct investShip bases active (prefer Mountain & Swire Alter & Golden).
  if (!investBlocked) {
    const invByBase = new Map();
    for (const p of sortBest(all)) {
      const rec = gd.chess(p.id);
      if (!(rec?.bonds || []).includes('investShip')) continue;
      const b = gd.baseIdOf(p.id);
      if (!invByBase.has(b)) invByBase.set(b, p);
    }
    const orderedInv = [...invByBase.entries()].sort(([ba], [bb]) => {
      const pa = ba === MOUNTAIN_BASE ? 2 : ba === SWIRE_ALTER_BASE ? 1 : 0;
      const pb = bb === MOUNTAIN_BASE ? 2 : bb === SWIRE_ALTER_BASE ? 1 : 0;
      return pb - pa;
    });
    for (const [, p] of orderedInv.slice(0, 3)) addPiece(p);
  }

  // 2) Keep at least 2 distinct visiShip bases protected whether active or inactive (never drop visi -1g).
  const visiBases = new Set();
  for (const p of picked) {
    if ((gd.chess(p.id)?.bonds || []).includes('visiShip')) visiBases.add(gd.baseIdOf(p.id));
  }
  if (!visiBlocked) {
    const exList = visiL < 150 ? sortBest(all.filter((p) => gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE)) : [];
    const ines = visiL < 150 ? sortBest(all.filter((p) => gd.baseIdOf(p.id) === INES_BASE))[0] : null;
    for (const p of [exList[0], ines]) {
      if (p && addPiece(p)) visiBases.add(gd.baseIdOf(p.id));
    }
    const visiNeed = Math.max(2, gd.bond('visiShip')?.thresholds?.[0] ?? 2);
    if (visiBases.size < visiNeed) {
      for (const p of sortBest(all)) {
        if (pickedUids.has(p.uid)) continue;
        if (!(gd.chess(p.id)?.bonds || []).includes('visiShip')) continue;
        const b = gd.baseIdOf(p.id);
        if (visiBases.has(b)) continue;
        if (addPiece(p)) visiBases.add(b);
        if (visiBases.size >= visiNeed) break;
      }
    }
    if (visiL < 150) {
      for (const p of exList.slice(1, 2)) addPiece(p);
      if (has501) {
        const civ = sortBest(all.filter((p) => gd.baseIdOf(p.id) === CIVILIGHT_BASE))[0];
        addPiece(civ);
      }
    }
  }

  // 3) Dusk (5_12) / Astgenne Alter (6_16) converters (up to 2 non-golden for merge) and Saria (up to 2)
  // placed ABOVE extra Swire Alter copies so they are never cut off by maxKeep!
  if (m.round >= 8 && (investActive || visiActive || swireAll.length >= 2)) {
    const astAll = sortBest(all.filter((p) => gd.baseIdOf(p.id) === ASTGENNE_BASE));
    const astGold = astAll.find((p) => gd.isGolden(p.id));
    if (astGold) addPiece(astGold);
    else for (const p of astAll.slice(0, 2)) addPiece(p);

    const duskAll = sortBest(all.filter((p) => gd.baseIdOf(p.id) === DUSK_BASE));
    const duskGold = duskAll.find((p) => gd.isGolden(p.id));
    if (duskGold) addPiece(duskGold);
    else for (const p of duskAll.slice(0, 2)) addPiece(p);
  }
  if (hasPrinter) {
    const sariaAll = sortBest(all.filter((p) => gd.baseIdOf(p.id) === SARIA_BASE));
    for (const p of sariaAll.slice(0, 2)) addPiece(p);
  }

  // 2b) Extra Swire Alter (3_04) gold-bank copies (triggers SERVER_ONCE_GOLD_WITH_BOND_CONDITION from bench).
  if (m.round <= 11 && (!investBlocked || !isBondBlocked(m, gd, 'yanShip'))) {
    const swireCap = m.round < 8 ? 2 : 3;
    let swireProtected = picked.filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE).length;
    for (const p of sortBest(swireAll)) {
      if (swireProtected >= swireCap) break;
      if (addPiece(p)) swireProtected++;
    }
  }

  const earlyCap = Math.max(0, policy.earlyProtectEngineMax ?? 2);
  const bothActive = investActive && visiActive;
  const unlockedBonus = hasUnlockedEngine(m, ps, gd) ? 3 : 0;
  const fullCap = Math.max(1, (policy.protectEngineMax || 4) + (bothActive ? 1 : 0) + unlockedBonus);
  const maxKeep = (!force && m.round < 8) ? earlyCap : fullCap;
  if (!picked.length) return 0;

  const uids = ensureAdvisorUids(m, ps);
  let added = 0;
  for (const p of picked.slice(0, maxKeep)) {
    if (!uids.has(p.uid)) {
      uids.add(p.uid);
      added++;
    }
  }
  return added;
}

/**
 * Protects every custom tier 6 operator the seat owns (customKeepUids) from the legacy sale routines via
 * `_advisorBought.uids` (planProtected), in every round, the Final Assault and the Hidden Core included, without
 * adding them to `plan.keep` (which would force normal-round deployment over stackers). `_advisorBought` lasts one
 * round, so every PRTS hook that leads into a sale calls this again. It also sets the round plan's keepCustomTier
 * (keepCustomsInPlan), so planProtected covers one the legacy routines buy and would sell in the same step, before
 * the next call can record its uid. Returns how many were newly protected.
 */
export function protectPrtsBenchDiy(m, ps) {
  if (!ps) return 0;
  keepCustomsInPlan(m, ps);
  const keep = customKeepUids(m, ps);
  if (!keep.size) return 0;
  const uids = ensureAdvisorUids(m, ps);
  let added = 0;
  for (const uid of keep) {
    if (uids.has(uid)) continue;
    uids.add(uid);
    added++;
  }
  return added;
}

/**
 * Sets `keepCustomTier` (CUSTOM_KEEP_TIER) on the seat's plan for this round (`_botSelf`, the other plan fields kept),
 * so planProtected keeps the custom tier 6 operators by their record, owned yet or not (aiEconomy.js). legacy's prep
 * preamble (bot.js selfPlan) writes a new plan each prep, so the PRTS hooks set it again.
 */
function keepCustomsInPlan(m, ps) {
  const own = ps._botSelf?.round === m.round ? ps._botSelf : null;
  const plan = own?.plan || {};
  if (plan.keepCustomTier === CUSTOM_KEEP_TIER) return;
  ps._botSelf = { round: m.round, plan: Object.freeze({ ...plan, keepCustomTier: CUSTOM_KEEP_TIER }) };
}

// ---- the PRTS split's owner functions (botPrts.js PRTS_ECONOMY), shared by the live prep and the planner ----

/**
 * The prepPreamble owner, before the prep's first action: syncs the seat's role stance (syncPrtsState), builds its
 * round plan once (buildPrtsRoundPlan: focus, second bond, the protection plan), protects this round's keepers (the
 * hyper seat's Investor members, the custom tier 6 operators, the 0-Touch sustain pieces, the engine pieces), then uses
 * a held Paging Module on the Jessica seat and cracks the immediate consumables. Everything is built from the seat as
 * it stands, so a seat handed to the AI mid-match has its plan and protection before anything of it can be sold.
 * Returns the seat's PRTS state.
 * @param {{ stance?: string, foresight?: boolean }} [opts]
 */
export function prtsPrepPreamble(m, ps, { stance = 'auto', foresight = true } = {}) {
  if (!ps) return null;
  const st = syncPrtsState(m, ps, { stance, foresight });
  buildPrtsRoundPlan(m, ps);
  const role = effectivePrtsRole(m, ps, { stance, rawRole: st.role });
  protectInvestorMembers(m, ps);
  protectPrtsBenchDiy(m, ps);
  protectZeroTouchSustain(m, ps);
  protectPrtsEnginePieces(m, ps, { role, force: false });
  prtsUsePager(m, ps, { takeOffers: prtsTakeOffers });
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  return st;
}

/**
 * The sellJunk owner: the bench sale (prtsNativeSellJunk, the replaced tier 1 elite sale included) after this prep's
 * protection is refreshed (custom tier 6 operators, Investor members).
 * @param {{ role?: string }} [opts] the seat's effective role
 */
export function prtsSellBench(m, ps, { role = 'anchor' } = {}) {
  protectInvestorMembers(m, ps);
  protectPrtsBenchDiy(m, ps);
  // Buy affordable frozen targets before selling the bench so a frozen merge pair completes instead of being sold.
  prtsBuyFrozenTargets(m, ps, { reserve: fundsReserveOf(m, ps), hold: prtsPlanHoldFn(m, ps), markTried: false });
  prtsNativeSellJunk(m, ps, { role });
}

/**
 * The buyLoopSteps owner's fill pass: the hyper seat's missing Investor members first, the cards her last prep froze
 * the shop for (prtsBuyFrozenTargets), the Jessica seat's missing Kjerag members and its hunt refreshes
 * (botPrtsPager.js, at most its per-prep refresh count), then the native loop without paid refreshes, with the
 * Investor check after each of its steps.
 * @param {{ reserve?: number }} [opts]
 */
export function* prtsFillBuySteps(m, ps, { reserve = 0, foresight = true } = {}) {
  // row 6o: every purchase and refresh of this pass leaves the funds and the cards the spending plan holds; until the
  // level-up step after this pass, the plan keeps the curve's level-up price out of its budget (prtsCurveLevelPrice)
  prtsState(ps).fillRound = m.round;
  const hold = prtsPlanHoldFn(m, ps, { foresight });
  const pagerOpts = () => ({
    reserve: hold ? Math.max(reserve, hold()) : reserve,
    isProtected: planProtected,
    takeOffers: prtsTakeOffers,
  });
  // the pass's hand-room sales ask planProtected: the custom tier 6 operators are under it from here
  protectPrtsBenchDiy(m, ps);
  if (buyInvestorMembersFirst(m, ps, { reserve, hold })) yield;
  if (prtsBuyFrozenTargets(m, ps, { reserve, hold })) yield;
  protectInvestorMembers(m, ps);
  if (prtsBuyMissingKjerag(m, ps, pagerOpts())) yield;
  // loop-cap: prtsPagerRefresh counts its refreshes in this prep's state and stops at its own per-prep cap
  while (prtsPlanAllowsRefresh(m, ps, { foresight }) && prtsPagerRefresh(m, ps)) {
    yield;
    prtsBuyMissingKjerag(m, ps, pagerOpts());
  }
  const loop = prtsBuyLoopSteps(m, ps, { fillOnly: true, maxRefreshes: 0, foresight });
  return yield* investorFirstSteps(m, ps, loop, { reserve, hold });
}

function traceInfiniteRun(m, ps, role, reserve, maxActions) {
  if (!m?.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  emitPrtsTrace(m, ps, {
    stage: 'INFINITE',
    role,
    targetBond: st.focus || null,
    engineMode: st.engineMode || 'none',
    econGate: `L${ps.shop?.level ?? 1} · ${ps.funds}g (res ${reserve}g)`,
    goal: `Natural Infinite (${role})`,
    reason: `Engine hot (Inv ${ps.layers?.investShip || 0}, Visi ${ps.layers?.visiShip || 0}); running up to ${maxActions} cycle actions with ${reserve}g reserve.`,
  });
}

function traceForesightSnipe(m, ps, role, reserve, maxDepth, maxSnipes) {
  if (!m?.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  emitPrtsTrace(m, ps, {
    stage: 'FORESIGHT',
    role,
    targetBond: st.focus || null,
    econGate: `${ps.funds}g (res ${reserve}g)`,
    goal: `Foresight snipe (depth ${maxDepth})`,
    reason: `Scanning up to ${maxDepth} rolls for up to ${maxSnipes} high-priority unit/engine snipe(s).`,
  });
}

function traceLevelSix(m, ps, role) {
  emitPrtsTrace(m, ps, {
    stage: 'FORESIGHT',
    role,
    targetBond: prtsState(ps).focus || null,
    goal: 'Foresight Shop L6 push',
    reason: `Upgraded to L${ps.shop?.level} because lookahead found high-value Tier-6/engine hits.`,
  });
}

/**
 * The role-budgeted foresight snipes after the buys [src: server/match/botPrts.js PRTS_ENGINE main pass before the
 * split: depth 4 hyper / 3 anchor / 2 support, 2 snipes, 1 for support], when the funds clear the reserve by 4.
 */
function* foresightSnipePass(m, ps, { role, reserve, hold = null }) {
  // row 6o: the snipes come after the plan's buys and leave what it still holds
  const snipeReserve = hold ? Math.max(reserve, hold()) : reserve;
  if (ps.funds < snipeReserve + 4) return;
  const { depth: maxDepth, maxSnipes } = prtsPolicyForRole(role).foresightSnipeBudget(8);
  traceForesightSnipe(m, ps, role, snipeReserve, maxDepth, maxSnipes);
  const steps = foresightSnipeSteps(m, ps, { reserve: snipeReserve, role, maxDepth, maxSnipes });
  yield* investorFirstSteps(m, ps, steps, { reserve, hold });
}

/**
 * The natural infinite run of the main pass, its one owner in a live prep (the buy loop runs it only in the planner's
 * alternative branches): up to `maxActions` cycle actions, paid rolls checked by foresight when it is on.
 */
export function* naturalInfinitePass(m, ps, { role, reserve, useForesight, maxActions, hold = null, takeOffers = null }) {
  if (!shouldRunNaturalInfinite(m, ps)) return;
  const relaxForEngine = prtsDesignatedPolicy(m, ps).relaxesPlanHoldForEngine(m, ps);
  const effectiveHold = relaxForEngine ? null : hold;
  // row 6o: the run's buys, level-up and rolls leave the funds the spending plan holds when it starts, and its
  // refreshes throw away none of the plan's buys (relaxed when the designated engine policy owns an active engine)
  const floor = effectiveHold ? effectiveHold() : 0;
  const checkPaidRoll = useForesight
    ? (mm, pp) => isHotInfinitePaidRoll(mm, pp, {
      fallback: (m2, p2) => foresightHasCycleHit(m2, p2, { maxDepth: 3, reserve: Math.max(reserve, floor) }),
    })
    : null;
  traceInfiniteRun(m, ps, role, Math.max(reserve, floor), maxActions);
  yield* investorFirstSteps(m, ps, naturalInfiniteSteps(m, ps, {
    maxActions,
    reserve,
    takeOffers: takeOffers || (() => prtsTakeOffers(m, ps)),
    freeHandRoom: () => makePrtsHandRoom(m, ps),
    checkPaidRoll,
    floor,
    mayRefresh: effectiveHold ? () => prtsPlanAllowsRefresh(m, ps, { foresight: true }) : null,
    buyCycleItem: (opts) => buyInfiniteCycleItem(m, ps, opts),
  }), { reserve, hold: effectiveHold });
}

/**
 * The buyLoopSteps owner's main pass when no planner tape replays (and the planner's `base` branch, the same function
 * on a shadow seat): healer and engine-bridge buys, the Level 6 foresight push, the natural infinite (before and after
 * the loop: its one owner), the Investor trades, morph / projection buys, the native buy loop (prtsBuyLoopSteps, paid
 * refreshes up to `maxRefreshes`), Investor assembly, the hyper seat's spare level-up, the foresight snipes and the
 * Final Assault's trades. The bounds are the former PRTS_ENGINE main pass's [src: server/match/botPrts.js before the
 * split: guards 2 / 3, natural infinite 600 / 180 actions before the loop and 420 / 120 after it, hyper / other].
 * Returns the buy loop's result.
 * @param {{ role?: string, reserve?: number, useForesight?: boolean, maxRefreshes?: number }} [opts]
 */
export function* prtsMainBuySteps(m, ps, { role = 'anchor', reserve = 0, useForesight = true, maxRefreshes = 24 } = {}) {
  const gd = gdOf(m, ps);
  // row 6o: the spending plan is asked before each of these paths spends; each leaves the funds it holds (`hold`, a
  // path that takes only a number gets the band reserve or the plan's funds, the larger)
  const hold = prtsPlanHoldFn(m, ps, { foresight: useForesight });
  const held = () => (hold ? Math.max(reserve, hold()) : reserve);
  useImmediateConsumables(m, ps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyNeededCoopHealer(m, ps, { reserve, hold })) break;
    yield;
  }
  protectZeroTouchSustain(m, ps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyEngineBridgeUnit(m, ps, { reserve: held(), role })) break;
    yield;
  }
  protectPrtsEnginePieces(m, ps, { role, force: false });
  protectPrtsBenchDiy(m, ps);
  if (useForesight && foresightSmartLevelSix(m, ps, { reserve: held(), role })) {
    traceLevelSix(m, ps, role);
    yield;
  }
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  const preMaxActions = (desigPolicy.keepsEngineThroughTeamLpDip(m, ps)
    ? desigPolicy
    : prtsPolicyForRole(role))
    .naturalInfiniteMaxActions('pre');
  yield* naturalInfinitePass(m, ps, {
    role,
    reserve,
    useForesight,
    maxActions: preMaxActions,
    hold,
  });
  if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6, hold })) yield;
  for (let guard = 0; guard < 3; guard++) {
    if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: false, hold })) break;
    yield;
  }
  const loop = prtsBuyLoopSteps(m, ps, { fillOnly: false, maxRefreshes, infinite: false, foresight: useForesight });
  const res = yield* investorFirstSteps(m, ps, loop, { reserve, hold });
  if (buyInvestorMembersFirst(m, ps, { reserve, hold })) yield;
  protectInvestorMembers(m, ps);
  if (prtsPolicyForRole(role).shouldRunSpareLevelUp(ps, gd.bossRound, m)) {
    prtsLevelUp(m, ps, { role, spare: true, hold: hold ? prtsPlanHold(m, ps, { foresight: true, levelUp: true }) : 0 });
  }
  for (let guard = 0; guard < 2; guard++) {
    if (!buyNeededCoopHealer(m, ps, { reserve, hold })) break;
    yield;
  }
  protectZeroTouchSustain(m, ps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyEngineBridgeUnit(m, ps, { reserve: held(), role })) break;
    yield;
  }
  protectPrtsEnginePieces(m, ps, { role, force: false });
  protectPrtsBenchDiy(m, ps);
  const postMaxActions = (desigPolicy.keepsEngineThroughTeamLpDip(m, ps)
    ? desigPolicy
    : prtsPolicyForRole(role))
    .naturalInfiniteMaxActions('post');
  yield* naturalInfinitePass(m, ps, {
    role,
    reserve,
    useForesight,
    maxActions: postMaxActions,
    hold,
  });
  if (useForesight && foresightSmartLevelSix(m, ps, { reserve: held(), role })) {
    traceLevelSix(m, ps, role);
    yield;
  }
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: true, hold })) break;
    yield;
  }
  if (useForesight) yield* foresightSnipePass(m, ps, { role, reserve, hold });
  if (m.round === gd.bossRound && ps.funds >= 2 + reserve) {
    if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6, postBuy: true, hold })) yield;
  }
  return res;
}

/**
 * After a planner tape is replayed in the main pass: the offers it left, the Investor check, this prep's protection
 * and the foresight snipes [src: server/match/botPrts.js PRTS_ENGINE tape branch before the split].
 * @param {{ role?: string, reserve?: number, useForesight?: boolean }} [opts]
 */
export function* prtsAfterTapeSteps(m, ps, { role = 'anchor', reserve = 0, useForesight = true } = {}) {
  const hold = prtsPlanHoldFn(m, ps, { foresight: useForesight });
  prtsTakeOffers(m, ps);
  buyInvestorMembersFirst(m, ps, { reserve, hold });
  protectZeroTouchSustain(m, ps);
  protectPrtsEnginePieces(m, ps, { role, force: false });
  protectPrtsBenchDiy(m, ps);
  if (useForesight) yield* foresightSnipePass(m, ps, { role, reserve, hold });
}
