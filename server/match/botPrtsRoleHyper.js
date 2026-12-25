// server/match/botPrtsRoleHyper.js — Hyper (infinite engine + Executor Alter farmer) role policy.
// Pure ESM (browser Worker safe): imports only botPrtsRoleBase.js and pure leaf helpers from botPrtsRoles.js.

import { PrtsRoleBase } from './botPrtsRoleBase.js';
import {
  canFieldActiveConverter,
  CIVILIGHT_BASE,
  CIVILIGHT_TARGET_PRIORITY,
  closingUnlockGap,
  deckCountingBonds,
  hasActiveEngineBond,
  hasFreeRefreshEngine,
  hasRetriggerOwned,
  hasRoundGainPrinter,
  hasUnlockedEngine,
  hasWarmEngineMilestone,
  HYPER_MIN_LP,
  HYPER_PRINTER_ACTIVE_BONDS,
  HYPER_PRINTER_PRIORITY,
  HYPER_UNLOCKED_MIN_LP,
  HYPER_WARM_MIN_LP,
  INVESTOR_BOND,
  investorKeepUids,
  investorOfferPick,
  investorShopPick,
  isAssemblingInvestor,
  isBondBlockedSimple,
  isInfiniteViableSeed,
  ROLE_POLICY,
  SARIA_BASE,
  VISI_BOND,
} from './botPrtsRoles.js';

const LEFTOVER_BANK_HYPER_CURVE = Object.freeze([
  1, 1, 1, 1, 1, 1, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6,
]);

/**
 * Policy for PRTS Hyper seats: follows the human Investor curve when unbanned,
 * enables engine bridges and natural infinite bursts, farms pre-boss stacks,
 * and judges wave rehearsals by stacks-first when anchor teammates are quiet.
 */
export class PrtsHyperPolicy extends PrtsRoleBase {
  /** @returns {string} */
  get id() {
    return 'hyper';
  }

  /** @returns {PrtsRoleBase} */
  fallbackPolicy(_m, _ps, registry) {
    return registry?.get('anchor') ?? this;
  }

  /** @returns {readonly number[]} */
  levelTargets(m, ps, ctx) {
    if ((ps?.gd || m?.gd)?.leftoverKeptBands?.includes(ps?.bandId)) {
      return LEFTOVER_BANK_HYPER_CURVE;
    }
    if (!this.isInvestorHyperSeat(m, ps, ctx)) {
      return ROLE_POLICY.hyper.investBlockedLevelTargets || ROLE_POLICY.hyper.levelTargets;
    }
    return ROLE_POLICY.hyper.levelTargets;
  }

  /** @returns {number} */
  hyperLevelCap(m, ps, ctx) {
    if ((ps?.gd || m?.gd)?.leftoverKeptBands?.includes(ps?.bandId)) {
      const round = Math.max(0, m?.round ?? 0);
      return LEFTOVER_BANK_HYPER_CURVE[Math.min(LEFTOVER_BANK_HYPER_CURVE.length - 1, round)];
    }
    if (!this.isInvestorHyperSeat(m, ps, ctx)) return Infinity;
    const round = Math.max(0, m?.round ?? 0);
    const curve = ROLE_POLICY.hyper.levelTargets;
    return curve[Math.min(curve.length - 1, round)];
  }

  /** @returns {boolean} */
  shouldStabilizeHold(_m, ps, info) {
    const lp = ps?.lp ?? 0;
    if (lp <= 8 && (info?.price ?? 0) > 6) return true;
    const elites = info?.eliteCount ?? 0;
    return (lp <= 14 && elites === 0) || (lp <= 10 && elites < 2);
  }

  /** @returns {boolean} */
  isPrimaryCarryRole() {
    return true;
  }

  /** @returns {number} */
  assemblyShopPick(m, ps, opts) {
    return investorShopPick(m, ps, { ...(opts || {}), role: 'hyper' });
  }

  /** @returns {number} */
  assemblyOfferPick(m, ps, offer) {
    return investorOfferPick(m, ps, offer, 'hyper');
  }

  /** @returns {Set<number>} */
  assemblyKeepUids(m, ps) {
    return investorKeepUids(m, ps, 'hyper');
  }

  /** @returns {boolean} */
  wantsEngineSpendDown(m, ps) {
    return isAssemblingInvestor(m, ps, 'hyper');
  }

  /** @returns {boolean} */
  shouldBypassHoldForEnginePick(m, ps) {
    if (!isAssemblingInvestor(m, ps, 'hyper')) return false;
    if ((ps?.lp ?? 0) > 10) return true;
    const gd = ps?.gd || m?.gd;
    if (typeof ps?.allChess !== 'function' || typeof gd?.chess !== 'function') return false;
    return ps.allChess().some(
      (p) => p?.kind === 'chess' && (gd.chess(p.id)?.bonds || []).includes(INVESTOR_BOND),
    );
  }

  /** @returns {boolean} */
  includePinnedEngineInPlan(m, ps) {
    return (m?.round ?? 0) >= 5 && isAssemblingInvestor(m, ps, 'hyper');
  }

  /** @returns {boolean} */
  prefersCheaperEconomyCommit() {
    return true;
  }

  /**
   * True once this Hyper seat has assembled enough active engine synergy to spin / cash out:
   * 2+ active deck-counting engine bonds, a warm engine milestone, or an active obtain-repeat
   * bond backed by a round_gain_char printer or retrigger unit.
   * @returns {boolean}
   */
  hasInfinityStonesOnline(m, ps, gd = ps?.gd || m?.gd) {
    if (!ps || !m || !gd) return false;
    const round = m.round ?? 0;
    const lastRound = gd.hiddenRound ?? gd.bossRound ?? 15;
    if (round < 8 || round > lastRound) return false;

    const deckBonds = deckCountingBonds(gd);
    let activeCount = 0;
    for (const id of deckBonds) {
      if (ps.bonds?.[id]?.active && !isBondBlockedSimple(m, gd, id)) activeCount++;
    }
    if (activeCount >= 2) return true;
    if (hasWarmEngineMilestone(gd, ps)) return true;

    const hasRetrig = hasRetriggerOwned(gd, ps);
    for (const id of deckBonds) {
      if (!ps.bonds?.[id]?.active || isBondBlockedSimple(m, gd, id)) continue;
      const bondRec = typeof gd.bond === 'function' ? gd.bond(id) : gd.bonds?.[id];
      const hasRepeat = Array.isArray(bondRec?.buffs)
        && bondRec.buffs.some((b) => b?.key === 'bond_layer_char_garrison_bonus');
      if (hasRepeat && (hasRoundGainPrinter(gd, ps, id) || hasRetrig)) return true;
    }
    return false;
  }

  /** @returns {number} */
  fundsReserve(m, ps, gd, baseReserve) {
    if (gd?.leftoverKeptBands?.includes(ps?.bandId)) {
      const r = m?.round ?? 0;
      if (r === 2 || r === 3) return Math.max(baseReserve, 5);
      if (r === 4) return Math.max(baseReserve, 10);
      if (r === 5) return Math.max(baseReserve, 15);
      if (r === 7 && (ps?.shop?.level ?? 1) < 4) return 0;
      if (this.hasInfinityStonesOnline(m, ps, gd)) return 0;
    }
    return baseReserve;
  }

  /** @returns {number} */
  maxPaidRefreshesForRound(m, ps, gd) {
    const r = m?.round ?? 0;
    if (gd?.leftoverKeptBands?.includes(ps?.bandId) && r >= 2 && r <= 5) return 0;
    return Infinity;
  }

  /** @returns {boolean} */
  isLevelUpAllowed(m, ps, ctx) {
    if (!ps?.shop) return false;
    const upCost = Math.max(0, ps.shop.upgradePrice ?? 0);
    if (upCost === 0) return true;
    const nextLv = (ps.shop.level ?? 1) + 1;
    if (nextLv <= this.hyperLevelCap(m, ps, ctx)) return true;

    const gd = ps.gd || m?.gd;
    const r = m?.round ?? 0;
    const bossRound = gd?.bossRound ?? 14;
    const bandCap = gd?.leftoverKeptBands?.includes(ps?.bandId) ? 5 : 0;
    const reserve = ctx?.reserve ?? this.fundsReserve(m, ps, gd, bandCap);
    if (r >= bossRound) {
      return nextLv === 6
        && !!gd
        && hasUnlockedEngine(m, ps, gd)
        && (ps.layers?.[INVESTOR_BOND] || 0) >= 100
        && (ps.funds ?? 0) >= upCost + 12 + reserve;
    }

    if (nextLv === 5 && r >= 8) {
      if (ctx?.forPlannerBranch) return true;
      if (gd && hasActiveEngineBond(m, ps, gd) && (ps.funds ?? 0) >= upCost + 5 + reserve) {
        return true;
      }
      return false;
    }

    if (nextLv === 6 && r >= 10 && gd) {
      const investBlocked = isBondBlockedSimple(m, gd, INVESTOR_BOND);
      const investActive = !!ps.bonds?.[INVESTOR_BOND]?.active;
      const ownedN = typeof ps.allChess === 'function' ? ps.allChess().length : 0;
      const l6 = this.allowLevelSix(m, ps, {
        r,
        bossRound,
        price: upCost,
        reserve,
        ownedN,
        visiL: ps.layers?.[VISI_BOND] || 0,
        invL: ps.layers?.[INVESTOR_BOND] || 0,
        investActive,
        investMissing: !investBlocked && !investActive,
      });
      return !!l6.allowFastL6;
    }

    return false;
  }

  /**
   * Hyper fast-L6 evaluation matching `botPrtsMacro.js` `prtsLevelWant`,
   * unlocked by warm engine milestones or sufficient funds to actually roll L6.
   * Without `ctx`, reports capability `{ allowed: true, allowFastL6: true, earlyReturn: null }`.
   */
  allowLevelSix(m, ps, ctx) {
    if (!ctx) {
      return { allowed: true, allowFastL6: true, earlyReturn: null };
    }
    const gd = ps?.gd || m?.gd;
    const r = ctx.r ?? m?.round ?? 0;
    const bossRound = ctx.bossRound ?? gd?.bossRound ?? 14;
    const price = ctx.price ?? 0;
    const reserve = ctx.reserve ?? 0;
    const visiL = ctx.visiL ?? 0;
    const invL = ctx.invL ?? 0;
    const investMissing = !!ctx.investMissing;
    const warmEngine = !!gd && hasWarmEngineMilestone(gd, ps);
    const unlocked = !!gd && hasUnlockedEngine(m, ps, gd);
    const eliteCount = typeof ps?.allChess === 'function'
      ? ps.allChess().filter((p) => p?.kind === 'chess' && gd?.isGolden?.(p.id)).length
      : (ctx.eliteCount ?? 0);

    const visiOnlyNoInv = visiL >= 150
      && invL < 50
      && (!!gd?.leftoverKeptBands?.includes(ps?.bandId) || r >= 12);
    if (visiOnlyNoInv && price > 0) {
      return { allowed: false, allowFastL6: false, earlyReturn: -1 };
    }
    let allowFastL6 = false;
    if (r >= 9 && r < bossRound) {
      if (investMissing && r <= 11 && !warmEngine) {
        allowFastL6 = false;
      } else if (r <= 11) {
        const l6Spare = (ctx.investActive && invL < 100) ? 16 : 8;
        if ((visiL >= 150 || invL >= 100 || warmEngine) && ps.lp >= 14 && ps.funds >= price + l6Spare + reserve) {
          allowFastL6 = true;
        } else if (price <= 4 && eliteCount >= 3 && ps.lp >= 16 && ps.funds >= price + 6 + reserve) {
          allowFastL6 = true;
        }
      } else if (price <= 4 && ps.funds >= price + 4 + reserve) {
        allowFastL6 = true;
      } else if (
        (visiL >= 150 || invL >= 100 || warmEngine)
        && (ps.lp >= 14 || unlocked)
        && ps.funds >= price + 6 + reserve
      ) {
        allowFastL6 = true;
      } else if (r >= 13 && !investMissing && ps.lp >= 16 && ps.funds >= price + 10 + reserve) {
        allowFastL6 = true;
      }
    } else if (r >= bossRound && unlocked && invL >= 100 && ps.funds >= price + 12 + reserve) {
      allowFastL6 = true;
    }
    return { allowed: true, allowFastL6, earlyReturn: null };
  }

  rolePolicyConfig() {
    const p = ROLE_POLICY.hyper;
    return {
      allowEngineBridges: p.allowEngineBridges,
      minBridgeRound: p.minBridgeRound,
      minBridgeLevel: p.minBridgeLevel,
      earlyProtectEngineMax: p.earlyProtectEngineMax,
      protectEngineMax: p.protectEngineMax,
      maxFarmingLeaks: p.maxFarmingLeaks,
    };
  }

  /** @returns {boolean} */
  isHyperFarmingActive(m, ps, _ctx) {
    if (!ps || !m) return false;
    const gd = ps.gd || m.gd;
    const round = m.round ?? 0;
    const bossRound = gd?.bossRound ?? 14;
    const unlocked = this.hasUnlockedEngine(m, ps, gd);
    const warm = !unlocked && hasWarmEngineMilestone(gd, ps);
    const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : (warm ? HYPER_WARM_MIN_LP : HYPER_MIN_LP);
    return round >= 4 && round < bossRound && (ps.lp ?? 0) >= minLp && isInfiniteViableSeed(m, ps);
  }

  /** @returns {boolean} */
  isHyperPrepEndRigActive(m, ps, _ctx) {
    if (!ps || !m) return false;
    const gd = ps.gd || m.gd;
    const round = m.round ?? 0;
    const lastRound = gd?.hiddenRound ?? gd?.bossRound ?? 15;
    const unlocked = this.hasUnlockedEngine(m, ps, gd);
    const warm = !unlocked && hasWarmEngineMilestone(gd, ps);
    const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : (warm ? HYPER_WARM_MIN_LP : HYPER_MIN_LP);
    return round >= 4 && round <= lastRound && (ps.lp ?? 0) >= minLp && isInfiniteViableSeed(m, ps);
  }

  /** @returns {boolean} */
  isInvestorHyperSeat(m, ps, _ctx) {
    if (!ps || !m) return false;
    const gd = ps.gd || m.gd;
    return !!gd && !isBondBlockedSimple(m, gd, INVESTOR_BOND);
  }

  /** @returns {boolean} */
  isDesignatedEngineSeat(_m, _ps, _ctx) {
    return true;
  }

  /** @returns {boolean} */
  canUseHyperArrange(m, ps) {
    return isInfiniteViableSeed(m, ps);
  }

  /** @returns {boolean} */
  shouldIncludeCombatAltLineup() {
    return true;
  }

  /** @returns {boolean} */
  countsEngineAllianceInDeck(bondId, obtainRepeat) {
    return !!obtainRepeat && bondId === obtainRepeat;
  }

  /** @returns {number} */
  naturalInfiniteMaxActions(phase) {
    if (phase === 'pre') return 600;
    if (phase === 'post') return 420;
    return 520;
  }

  /** @returns {boolean} */
  shouldRunSpareLevelUp(ps, bossRound, m) {
    return (ps?.shop?.level ?? 1) >= 5 && (m?.round ?? 0) < bossRound;
  }

  /** @returns {number} */
  cardHyperBonus() {
    return 8;
  }

  /** @returns {boolean} */
  shouldPinEngineAsFirstSecond(m, ps, ctx) {
    const engineBond = ctx?.engineBond;
    if (!engineBond || ctx?.blocked) return false;
    const round = m?.round ?? 0;
    const bossRound = (ps?.gd || m?.gd)?.bossRound ?? 14;
    if (round >= bossRound || ps?.bonds?.[engineBond]?.active) return false;
    if (ctx?.late) {
      return round <= 9 && (ctx?.paybackPreps ?? 0) >= 2;
    }
    return true;
  }

  /** @returns {boolean} */
  shouldSkipWeakMateClaim(ctx) {
    return (ctx?.round || 1) < 7
      && !ctx?.mateIsHyper
      && (ctx?.stripCount || 0) < 4
      && (ctx?.mateLayers || 0) < 25;
  }

  /** @returns {number} */
  engineLevelTarget(_m, _ps, computeFn) {
    return typeof computeFn === 'function' ? computeFn() : 0;
  }

  /** @returns {boolean} */
  allowInactiveTriggerStackCredit(ctx, bondId) {
    if (!bondId) return false;
    if (ctx?.focus && bondId === ctx.focus) return true;
    const sec = ctx?.seconds;
    if (sec && (typeof sec.has === 'function' ? sec.has(bondId) : Array.isArray(sec) && sec.includes(bondId))) {
      return true;
    }
    return (ctx?.round ?? 1) < 7;
  }

  /** @returns {boolean} */
  wantsSubstituteEngine(_m, _ps) {
    return true;
  }

  /** @returns {boolean} */
  valuesRefreshChainRewards(_m, _ps) {
    return true;
  }

  /** @returns {string} */
  economyKindKey(_m, _ps, _bondId, row, ctx) {
    const effects = Array.isArray(row?.effects) ? row.effects : [];
    if (effects.some((e) => e.kind === 'traitRepeat' && e.reach === 'economy')) {
      return 'economy_repeat';
    }
    if (
      effects.some((e) => e.kind === 'refresh' && e.reach === 'economy')
      && (ctx?.hasOwnedRefreshTrigger || ctx?.hasRefreshStacker)
    ) {
      return 'economy_refresh';
    }
    return 'economy';
  }

  /**
   * Full HY6 + HY7 repeat chain for Hyper seats:
   * 1) owned obtain-trait repeats (stacks/funds via ownedRepeat)
   * 2) refresh/unit/item obtain rewards on obtainsLeft (plus reachable pool SERVER_GAIN makers of cp.focus
   *    and top pool obtain engine makers when the traitRepeat alliance is still unactivated)
   * 3) recurring seatEngine firings × (times - 1) × env.preps
   * 4) downstream stack conversion from extra ops (round_gain_char) and extra funds (spent counter)
   */
  valueTraitRepeat(_m, ps, env, cp, times, _units, helpers) {
    const owned = typeof helpers === 'function'
      ? helpers()
      : (typeof helpers?.ownedRepeat === 'function'
        ? helpers.ownedRepeat({ fullStackValue: true, assumeFocusActive: true })
        : { points: 0, fundsPerPrep: 0 });
    const preps = Number.isFinite(env?.preps) ? env.preps : 0;
    const basePoints = Number.isFinite(owned?.points) ? owned.points : 0;
    const baseFunds = Number.isFinite(owned?.fundsPerPrep) ? owned.fundsPerPrep : 0;
    if (!(times > 1) || !(preps > 0) || !helpers || typeof helpers !== 'object') {
      return { points: basePoints, fundsPerPrep: baseFunds };
    }

    const bondId = helpers.bondId ?? null;
    const isUnactivated = !!bondId && !ps?.bonds?.[bondId]?.active;
    const focusMakers = (isUnactivated && cp?.focus && typeof helpers.poolObtainMakers === 'function')
      ? helpers.poolObtainMakers()
      : [];
    const engineMakers = (isUnactivated && typeof helpers.poolObtainEngineMakers === 'function')
      ? helpers.poolObtainEngineMakers()
      : [];
    const poolMakers = [...new Set([...focusMakers, ...engineMakers])];

    const extra = typeof helpers.extraObtainRewards === 'function'
      ? helpers.extraObtainRewards(poolMakers)
      : { coreStacks: 0, funds: 0, ops: 0 };
    const eng = typeof helpers.engineRepeatRewards === 'function'
      ? helpers.engineRepeatRewards()
      : { coreStacks: 0, funds: 0, ops: 0 };

    const safe = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    const extraCoreStacks = safe(extra.coreStacks) + safe(eng.coreStacks);
    const extraFunds = safe(extra.funds) + safe(eng.funds);
    const extraOps = safe(extra.ops) + safe(eng.ops);

    const extraFundsPerPrep = extraFunds / preps;
    const extraOpsPerPrep = extraOps / preps;
    const rates = typeof helpers.counterRates === 'function'
      ? helpers.counterRates({ assumeFocusActive: true })
      : { roundGainCharRate: 0, spentCounterRate: 0 };
    const opStacksPerPrep = extraOpsPerPrep * safe(rates.roundGainCharRate);
    const fundStacksPerPrep = extraFundsPerPrep * safe(rates.spentCounterRate);
    const totalExtraStacks = extraCoreStacks + (opStacksPerPrep + fundStacksPerPrep) * preps;
    const extraPoints = (totalExtraStacks > 0 && typeof helpers.stacksToPoints === 'function')
      ? safe(helpers.stacksToPoints(totalExtraStacks, { assumeFocusActive: true }))
      : 0;

    return {
      points: basePoints + extraPoints,
      fundsPerPrep: baseFunds + extraFundsPerPrep,
    };
  }

  /** @returns {number} */
  secondAllianceHorizon(preps) {
    return preps;
  }

  /** @returns {number} */
  grantWorthEngineBonus(ctx) {
    if (!ctx?.hasUnblockedEngineBond) return 0;
    const ppf = ctx.pointsPerFund || 1;
    return (ctx.bonusPoints || 0) / ppf;
  }

  foresightSnipeBudget(maxDepth) {
    return {
      depth: Math.min(Math.max(0, Math.trunc(maxDepth || 8)), 8),
      highBudget: 8,
      maxSnipes: 2,
    };
  }

  /** @returns {number} */
  spendPlanMaxDepth(m, _ps) {
    return (m?.round ?? 0) >= 7 ? 8 : 4;
  }

  scoreForesightExtras(m, ps, gd, _slot, state) {
    const engineBond = state?.engineBond || INVESTOR_BOND;
    const bonds = Array.isArray(state?.bonds) ? state.bonds : [];
    const unownedEnginePiece = !!engineBond
      && !isBondBlockedSimple(m, gd, engineBond)
      && !ps?.bonds?.[engineBond]?.active
      && bonds.includes(engineBond)
      && !!state?.ownedInvestBases
      && !state.ownedInvestBases.has(state.base);
    const isInvestCompletion = state?.isInvestCompletion
      ?? (unownedEnginePiece && state.ownedInvestBases.size >= 2);
    const isInvestEarlyPiece = unownedEnginePiece
      && state.ownedInvestBases.size < 2
      && (m?.round ?? 0) >= 5;
    const isSwireMergeHit = state?.isSwireMergeHit
      ?? (!!state?.swireAlterBase
        && state?.base === state.swireAlterBase
        && (m?.round ?? 0) <= 11
        && (!isBondBlockedSimple(m, gd, engineBond) || !isBondBlockedSimple(m, gd, state?.yanBond))
        && (state?.ownedSwire304 ?? 0) < 4
        && !!state?.merges);
    const isExecutorVisiHit = state?.isExecutorVisiHit
      ?? (!!state?.executorAlterBase
        && state?.base === state.executorAlterBase
        && !!state?.visiBond
        && !isBondBlockedSimple(m, gd, state.visiBond)
        && (ps?.layers?.[state.visiBond] || 0) < 150
        && ((state?.owned ?? 0) === 0 || !!state?.merges));

    let minOverrideScore = 0;
    if (isInvestCompletion) minOverrideScore = 118;
    else if (isSwireMergeHit) minOverrideScore = 106;
    else if (isExecutorVisiHit) minOverrideScore = 102;
    else if (isInvestEarlyPiece) minOverrideScore = 92;

    return {
      kind: 'hyper',
      t6FocusScore: 96,
      allowTier5Focus: true,
      allowProjectionEngine: true,
      minOverrideScore,
    };
  }

  foresightSmartLevelSixPolicy(m, ps, gd, upgradePrice, reserve) {
    const r = m?.round ?? 0;
    const investBlocked = isBondBlockedSimple(m, gd, INVESTOR_BOND);
    const denyBeforeCheck = r <= 11
      && upgradePrice > 0
      && !investBlocked
      && !ps?.bonds?.[INVESTOR_BOND]?.active;
    return {
      allowed: !denyBeforeCheck,
      denyBeforeCheck,
      peekDepth: 4,
      allowTier5Spike: r >= 9 && upgradePrice <= 6 && (ps?.funds ?? 0) >= upgradePrice + 8 + reserve,
      maxPaid: 4,
    };
  }

  judgeOrder(m, ps, ctx) {
    const judge = ctx?.hyperJudge;
    if (judge === 'anchor') return 'anchor';
    if (judge === 'always') return 'hyper';
    const quiet = typeof ctx?.anchorsQuiet === 'function' ? ctx.anchorsQuiet(m, ps) : !!ctx?.anchorsQuiet;
    return quiet ? 'hyper' : 'anchor';
  }

  usesTwoPicks(_m, _ps, ctx) {
    return ctx?.hyperJudge === 'signal';
  }

  plannerIsHyperBattery(m, ps, _ctx) {
    return isInfiniteViableSeed(m, ps);
  }

  multiplierRigConfig(m, ps) {
    const gd = ps?.gd || m?.gd;
    const unlocked = !!(m && ps && this.hasUnlockedEngine(m, ps, gd));
    const warm = !!(gd && ps && !unlocked && hasWarmEngineMilestone(gd, ps));
    const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : (warm ? HYPER_WARM_MIN_LP : HYPER_MIN_LP);
    return {
      minLp,
      civilightBase: CIVILIGHT_BASE,
      civilightTargets: CIVILIGHT_TARGET_PRIORITY,
      sariaBase: SARIA_BASE,
      printerPriority: HYPER_PRINTER_PRIORITY,
      printerActiveBonds: HYPER_PRINTER_ACTIVE_BONDS,
    };
  }

  /** @returns {boolean} */
  keepsEngineThroughTeamLpDip(m, ps) {
    if (!this.isDesignatedEngineSeat(m, ps)) return false;
    const gd = ps?.gd || m?.gd;
    const minLp = this.hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : HYPER_WARM_MIN_LP;
    if ((ps?.lp ?? 0) < minLp) return false;
    return deckCountingBonds(gd).some((b) => !!ps?.bonds?.[b]?.active);
  }

  /** @returns {boolean} */
  prefersRetriggerOverSidegrade(m, ps) {
    return this.isDesignatedEngineSeat(m, ps);
  }

  /** @returns {number} */
  cycleMomentumBonus(m, ps, gd) {
    if (!this.isDesignatedEngineSeat(m, ps)) return 0;
    const g = gd || ps?.gd || m?.gd;
    if (!g) return 0;

    for (const b of deckCountingBonds(g)) {
      if (!ps?.bonds?.[b]?.active) continue;
      const rec = typeof g.bond === 'function' ? g.bond(b) : g.bonds?.[b];
      const milestones = Array.isArray(rec?.layerMilestones) ? rec.layerMilestones : [];
      const curLayers = ps?.layers?.[b] || 0;
      const hasUnreached = milestones.some((ms) => curLayers < (ms?.layer ?? Infinity));
      if (!hasUnreached) continue;
      if (b !== INVESTOR_BOND || hasRoundGainPrinter(g, ps, b)) {
        return 0.15;
      }
    }
    if (this.holdsCheapCyclePairs(m, ps, g) || canFieldActiveConverter(g, ps)) {
      return 0.25;
    }
    return 0;
  }

  /** @returns {boolean} */
  resellsCycleFodderAggressively(m, ps) {
    return this.isDesignatedEngineSeat(m, ps)
      && hasActiveEngineBond(m, ps, ps?.gd || m?.gd);
  }

  /**
   * True when at least one active deck-counting engine bond on `ps` has crossed its
   * infinite-unlock threshold (derived strictly from `data/bonds.json` buff keys).
   * @param {any} m
   * @param {any} ps
   * @param {any} [gd]
   * @returns {boolean}
   */
  hasUnlockedEngine(m, ps, gd) {
    return hasUnlockedEngine(m, ps, gd);
  }

  /** @returns {number} */
  maxCycleNetSpend(m, ps, gd) {
    const g = gd || ps?.gd || m?.gd;
    if (!g || !this.isDesignatedEngineSeat(m, ps)) return 0;
    const round = m?.round ?? 0;
    const bossRound = g.bossRound ?? 14;
    const lastRound = g.hiddenRound ?? bossRound ?? 15;
    const unlocked = this.hasUnlockedEngine(m, ps, g);
    const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : 12;
    if (round < 8 || round > lastRound || (ps?.lp ?? 0) < minLp) return 0;

    // Two-regime discipline: once any full infinite unlock is active, preserve rolling cash
    // strictly for cash-neutral/profit units unless overflowing (>= 25g pre-boss, >= 12g/4g R14, >= 0g R15).
    if (unlocked) {
      const bossConverterLive = round >= bossRound && canFieldActiveConverter(g, ps);
      const isFinalNonRefresh = round >= lastRound && bossConverterLive && !hasFreeRefreshEngine(g, ps);
      const cashOutFloor = isFinalNonRefresh
        ? 0
        : (bossConverterLive ? (round >= lastRound ? 18 : 20) : 25);
      return (ps?.funds ?? 0) >= cashOutFloor ? 1 : 0;
    }

    // Close-to-unlock push: if 1-2 buys from crossing the unlock threshold with a live printer,
    // allow -2g net (e.g. a 3g unit) so PRTS doesn't stall just below 100 and burn dead refreshes.
    const gapInfo = closingUnlockGap(m, ps, g);
    if (gapInfo.closing && gapInfo.gap <= 12 && gapInfo.bondId && hasRoundGainPrinter(g, ps, gapInfo.bondId)) {
      return 2;
    }

    // Pre-unlock ramp regime: allow -1g net stack fodder to cross the first unlock threshold.
    for (const b of deckCountingBonds(g)) {
      if (!ps?.bonds?.[b]?.active) continue;
      const rec = typeof g.bond === 'function' ? g.bond(b) : g.bonds?.[b];
      const milestones = Array.isArray(rec?.layerMilestones) ? rec.layerMilestones : [];
      const curLayers = ps?.layers?.[b] ?? ps?.bonds?.[b]?.layers ?? 0;
      const hasUnreached = milestones.some((ms) => curLayers < (ms?.layer ?? Infinity));
      if (!hasUnreached) continue;

      if (hasRoundGainPrinter(g, ps, b)) return 1;
      const topMs = milestones.reduce((mx, ms) => Math.max(mx, Number(ms?.layer ?? 0) || 0), 0);
      if (topMs >= 100 && curLayers >= 40) return 1;
      const buffs = Array.isArray(rec?.buffs) ? rec.buffs : [];
      if (buffs.some((bf) => bf?.key === 'bond_refresh_shop_next_free') && curLayers >= 30) return 1;
    }
    return 0;
  }

  /** @returns {number} */
  cheapStackCycleBonus(_m, _ps, _gd) {
    return 1.1;
  }

  /** @returns {boolean} */
  enforcesCycleCashDiscipline(m, ps) {
    return this.isDesignatedEngineSeat(m, ps)
      && hasActiveEngineBond(m, ps, ps?.gd || m?.gd);
  }

  /** @returns {boolean} */
  usesSelfishEconomyJudge(m, ps) {
    const gd = ps?.gd || m?.gd;
    const unlocked = this.hasUnlockedEngine(m, ps, gd);
    const minLp = unlocked ? HYPER_UNLOCKED_MIN_LP : 20;
    return this.isDesignatedEngineSeat(m, ps)
      && (ps?.lp ?? 0) >= minLp
      && this.hasInfinityStonesOnline(m, ps, gd);
  }

  /** @returns {boolean} */
  holdsCheapCyclePairs(m, ps, gd) {
    const g = gd || ps?.gd || m?.gd;
    if (!g || !this.isDesignatedEngineSeat(m, ps)) return false;
    if ((m?.round ?? 0) > (g.hiddenRound ?? g.bossRound ?? 15)) return false;
    for (const id of deckCountingBonds(g)) {
      const bondRec = typeof g.bond === 'function' ? g.bond(id) : g.bonds?.[id];
      const buffs = Array.isArray(bondRec?.buffs) ? bondRec.buffs : [];
      const curLayers = ps?.layers?.[id] ?? ps?.bonds?.[id]?.layers ?? 0;
      for (const buff of buffs) {
        if (buff?.key !== 'bond_multi_layer_char_goods_price_bond_discount') continue;
        // Permanently latched in sim/content/bonds/addon/meta.js once layer2 is reached.
        const layer2 = Number(buff.bb?.layer2 ?? 0) || 0;
        if (layer2 > 0 && curLayers >= layer2) return true;
      }
    }
    return false;
  }

  /** @returns {boolean} */
  locksActiveRoundGainPrintersOnBoard(m, ps) {
    const gd = ps?.gd || m?.gd;
    if (!gd || !this.isDesignatedEngineSeat(m, ps)) return false;
    const minLp = this.hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : 12;
    if ((ps?.lp ?? 0) < minLp || (m?.round ?? 0) >= (gd.bossRound ?? 14)) return false;
    return hasActiveEngineBond(m, ps, gd);
  }

  /** @returns {boolean} */
  relaxesPlanHoldForEngine(m, ps) {
    const gd = ps?.gd || m?.gd;
    const unlocked = this.hasUnlockedEngine(m, ps, gd);
    const closing = !unlocked && closingUnlockGap(m, ps, gd).closing;
    const latePrinterRamp = !unlocked
      && !!gd
      && (m?.round ?? 0) >= 10
      && (m?.round ?? 0) < (gd.bossRound ?? 14)
      && deckCountingBonds(gd).some((b) => !!ps?.bonds?.[b]?.active
        && (ps.layers?.[b] || 0) >= 30
        && hasRoundGainPrinter(gd, ps, b));
    return this.isDesignatedEngineSeat(m, ps)
      && (ps?.lp ?? 0) >= (unlocked ? HYPER_UNLOCKED_MIN_LP : 12)
      && (unlocked || closing || latePrinterRamp);
  }

  /** @returns {boolean} */
  countsUnitSellInCashBack(_m, _ps) {
    return true;
  }

  /** @returns {number} */
  engineMultiplierBuyBonus(m, ps, gd, rec, info) {
    if (!gd || !rec || !info?.roleTag) return 0;
    const round = m?.round ?? 0;
    const bossRound = gd.bossRound ?? 14;
    const minLp = this.hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : 10;
    if (round < 6 || round >= bossRound || (ps?.lp ?? 0) < minLp) return 0;
    const tag = info.roleTag;
    const wantConverterCopy = tag.isConverter && round >= 8 && !gd.isGolden?.(rec.id);
    const wantCopyFinCopy = tag.isCopyPrepFin && info.hasPrinter && (info.copyFinCount || 0) < 2;
    if (info.owned && !info.merges && !wantConverterCopy && !wantCopyFinCopy) return 0;

    const hasActiveEngine = hasActiveEngineBond(m, ps, gd);
    let bonus = 0;

    if (tag.isEnginePrinter && !tag.isConverter) {
      const targets = Array.isArray(tag.targetEngineBonds) ? tag.targetEngineBonds : [];
      for (const bondId of targets) {
        if (isBondBlockedSimple(m, gd, bondId)) continue;
        const bondRec = typeof gd.bond === 'function' ? gd.bond(bondId) : gd.bonds?.[bondId];
        const milestones = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
        const topMs = milestones.reduce(
          (mx, ms) => ((ms?.layer ?? 0) >= 100 ? Math.max(mx, ms.layer) : mx),
          0,
        ) || 150;
        const curLayers = ps?.layers?.[bondId] ?? ps?.bonds?.[bondId]?.layers ?? 0;
        if (curLayers < topMs && ps?.bonds?.[bondId]?.active) {
          bonus = Math.max(bonus, 55);
        }
      }
    }

    if (hasActiveEngine) {
      if (tag.isRetrigger) {
        bonus = Math.max(bonus, 50);
      }
      if (tag.isCopyPrepFin && info.hasPrinter) {
        bonus = Math.max(bonus, 44);
      }
      if (tag.isCopyPrepStart && info.hasPrepStartTrigger) {
        bonus = Math.max(bonus, 44);
      }
      if (tag.isBattleStackDoubler && round >= 7) {
        bonus = Math.max(bonus, 42);
      }
      if (tag.isConverter && round >= 8) {
        bonus = Math.max(bonus, 40);
      }
    }

    const focusBond = ps?.botStrategyState?.prts?.focus;
    const hasActiveCore = !!focusBond && !!ps?.bonds?.[focusBond]?.active;
    const recBonds = Array.isArray(rec.bonds) ? rec.bonds : [];
    const sharesActiveOrFocusBond = recBonds.some((b) => !!ps?.bonds?.[b]?.active || (!!focusBond && b === focusBond));
    if ((hasActiveEngine || hasActiveCore) && round >= 7) {
      if (tag.isPositionStacker && sharesActiveOrFocusBond) {
        bonus = Math.max(bonus, 36);
      }
      if (tag.isBattleStackGrant) {
        bonus = Math.max(bonus, 36);
      }
    }

    return bonus;
  }

  /**
   * Pure data-driven Hyper core suitability delta: penalizes item-gated combat cores and cores
   * without per-stack offensive scaling; rewards cores with meta converters, obtain stackers,
   * unit printers, position stackers, battle stackers, and unbanned `BOARD_AND_DECK` bridges.
   * @returns {number}
   */
  scoreCoreFocusAdjustment(_m, _ps, _gd, ctx) {
    const p = ctx?.profile;
    if (!p) return 0;
    if (p.allCombatItemGated) return -16;
    if (!p.hasPerStackDamage) return -14;

    const raw = Math.min(8, (p.obtainStackers || 0) * 2)
      + Math.min(6, (p.metaConverters || 0) * 3)
      + ((p.obtainUnitPrinters || 0) > 0 ? 4 : 0)
      + ((p.posStackers || 0) > 0 ? 4 : 0)
      + ((p.battleStackers || 0) >= 3 ? 6 : 0)
      + Math.min(6, (p.unbannedDeckEngineBridges || 0) * 2);
    let delta = Math.min(18, raw);
    if (delta > 0 && (ctx.frontlineBonus || 0) > 0) {
      delta += ctx.frontlineBonus * 0.5;
    }
    if (ctx.ownsKeyScaler) delta += 8;
    return delta;
  }

  /**
   * Flexible Hyper core locking: avoids hard-locking early bodies before R7 so Hyper can pivot
   * into scaling cores, then hard-locks at R7+ once meaningfully stacked or committed.
   * @returns {{ lockedPrev: boolean, lockBonus: number }}
   */
  focusLockBonus(_m, _ps, ctx) {
    if (!ctx?.isPrevFocus) {
      return { lockedPrev: false, lockBonus: 0 };
    }
    const round = ctx.round ?? 0;
    const ownedCount = ctx.ownedCount ?? 0;
    const layers = ctx.layers ?? 0;
    const hyperDelta = ctx.hyperFocusDelta ?? 0;

    if (round <= 6) {
      if (layers >= 40) {
        return { lockedPrev: false, lockBonus: 40 };
      }
      return { lockedPrev: false, lockBonus: hyperDelta > 0 ? 12 : 4 };
    }

    const hardLock = layers < 999 && (
      layers >= 50
      || (ownedCount >= 4 && hyperDelta > 0)
      || (round >= 10 && (layers >= 35 || (ownedCount >= 3 && (layers >= 20 || hyperDelta > 0))))
    );
    if (hardLock) {
      return { lockedPrev: true, lockBonus: 120 };
    }
    if (layers >= 999) {
      return { lockedPrev: false, lockBonus: 0 };
    }
    if ((ownedCount >= 3 || layers >= 25) && hyperDelta > 0) {
      return { lockedPrev: false, lockBonus: 60 };
    }
    return { lockedPrev: false, lockBonus: 12 };
  }

  /** @returns {boolean} */
  deckCountingBondUsesZeroBoardSlots(m, ps) {
    if ((m?.round ?? 0) >= 7) return true;
    const gd = ps?.gd || m?.gd;
    if (!gd) return false;
    return hasActiveEngineBond(m, ps, gd);
  }

  /** @returns {number} */
  maxUnactivatedDeckSecondAlliances(m, _ps) {
    return (m?.round ?? 0) >= 11 ? 0 : 1;
  }

  /** @returns {boolean} */
  includeAllDeckEnginesInPlan(m, ps) {
    const round = m?.round ?? 0;
    const gd = ps?.gd || m?.gd;
    return round >= 5 && round <= 9 && !!gd && hasActiveEngineBond(m, ps, gd);
  }

  /** @returns {boolean} */
  usesRefreshDiscountInEngineRoll(_m, _ps) {
    return true;
  }

  /** @returns {boolean} */
  keepsMultipliersWhenTeamLow(m, ps) {
    const gd = ps?.gd || m?.gd;
    const minLp = this.hasUnlockedEngine(m, ps, gd) ? HYPER_UNLOCKED_MIN_LP : 12;
    return (ps?.lp ?? 0) >= minLp && hasActiveEngineBond(m, ps, gd);
  }

  /**
   * Keeps Hyper R4-R8 gold on leveling and engine setup, and routes R9+ T3+ gear through prtsSpendPlan.
   * @param {any} m
   * @param {any} _ps
   * @returns {{ minRound: number, allowLooseInBuyLoop: boolean, looseReserve: number, minTier: number }}
   */
  combatGearPolicy(m, _ps) {
    if ((m?.round ?? 0) < 9) {
      return {
        minRound: 6,
        allowLooseInBuyLoop: false,
        looseReserve: 6,
        minTier: 4,
      };
    }
    return {
      minRound: 4,
      allowLooseInBuyLoop: false,
      looseReserve: 4,
      minTier: 3,
    };
  }
}
