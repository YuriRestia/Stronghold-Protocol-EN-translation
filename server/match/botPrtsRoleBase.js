// server/match/botPrtsRoleBase.js — Abstract base class for PRTS co-op role policies.
// Defines the complete Category A decision surface with safe non-hyper defaults so subclasses
// override only what differs (Open/Closed Principle, strictly acyclic leaf module).
// Pure ESM (browser Worker safe): zero imports, zero Math.random, zero Node built-ins.

/**
 * Base policy contract for a PRTS role ('anchor', 'support', 'hyper', or custom extensions).
 * Concrete subclasses are registered in `botPrtsPolicy.js` without modifying callers.
 */
export class PrtsRoleBase {
  /** @returns {string} */
  get id() {
    return 'base';
  }

  /**
   * Policy to fall back to when this role cannot execute safely (e.g., hyper demotion).
   * @param {any} _m
   * @param {any} _ps
   * @param {Map<string, PrtsRoleBase>} _registry
   * @returns {PrtsRoleBase}
   */
  fallbackPolicy(_m, _ps, _registry) {
    return this;
  }

  /**
   * Shop level target curve indexed by round, or null when unconfigured.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {readonly number[] | null}
   */
  levelTargets(_m, _ps, _ctx) {
    return null;
  }

  /**
   * Hard shop level cap for this seat in the current round (Infinity = uncapped).
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {number}
   */
  hyperLevelCap(_m, _ps, _ctx) {
    return Infinity;
  }

  /**
   * Whether a shop level-up is allowed under this role's curve cap rules.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  isLevelUpAllowed(_m, _ps, _ctx) {
    return true;
  }

  /**
   * Level 5 -> Level 6 policy gate.
   * When `ctx` is omitted, callers may check `allowed` / `earlyReturn` before gathering L6 inputs.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {{ allowed: boolean, allowFastL6: boolean, earlyReturn: number | null }}
   */
  allowLevelSix(_m, _ps, _ctx) {
    return { allowed: true, allowFastL6: false, earlyReturn: null };
  }

  /**
   * Whether leveling waits until the seat holds at least `deployCap` units.
   * @param {any} _m
   * @param {any} _ps
   * @param {number} _r
   * @param {boolean} _teammateMayLeak
   * @returns {boolean}
   */
  needsFullBoardBeforeLevel(_m, _ps, _r, _teammateMayLeak) {
    return false;
  }

  /**
   * Shared stabilize-hold rule for expensive paid upgrades (price > 6) to shop level 4+.
   * Phase 1 default implements `eco1c`: hold when LP <= 14 and eliteCount < 2.
   * @param {any} _m
   * @param {any} ps
   * @param {{ eliteCount: number, nextLv?: number, price?: number, teammateMayLeak?: boolean, leakedLastRound?: boolean }} info
   * @returns {boolean}
   */
  shouldStabilizeHold(_m, ps, info) {
    const lp = ps?.lp ?? 0;
    if (lp <= 8 && (info?.price ?? 0) > 6) return true;
    return lp <= 14 && (info?.eliteCount ?? 0) < 2;
  }

  /**
   * Role hook: returns the re-trigger engine's target shop level.
   * Default returns 0 so Anchors and Support never rush shop levels past AN1 via engineTarget.
   * @param {any} _m
   * @param {any} _ps
   * @param {() => number} _computeFn
   * @returns {number}
   */
  engineLevelTarget(_m, _ps, _computeFn) {
    return 0;
  }

  /**
   * Static engine-bridge & bench-protection policy bounds.
   * @returns {{
   *   allowEngineBridges: boolean,
   *   minBridgeRound: number,
   *   minBridgeLevel: number,
   *   earlyProtectEngineMax: number,
   *   protectEngineMax: number,
   *   maxFarmingLeaks: number,
   * }}
   */
  rolePolicyConfig() {
    return {
      allowEngineBridges: false,
      minBridgeRound: 99,
      minBridgeLevel: 99,
      earlyProtectEngineMax: 0,
      protectEngineMax: 0,
      maxFarmingLeaks: 0,
    };
  }

  /**
   * True while the seat is actively running its pre-boss farming window.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  isHyperFarmingActive(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True while the seat may run non-combat prepEnd multiplier rigs (including boss/hidden rounds).
   * @returns {boolean}
   */
  isHyperPrepEndRigActive(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when the seat is assembling/capping under the unbanned Investor engine curve.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  isInvestorHyperSeat(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when this seat is allowed to act as the match's designated engine seat.
   * @param {any} m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  isDesignatedEngineSeat(m, _ps, _ctx) {
    return !!m?.isSolo;
  }

  /**
   * True when normal co-op arrangement may use the hyper printer rig path.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  canUseHyperArrange(_m, _ps) {
    return false;
  }

  /**
   * True when wave rehearsal should add a combat-only alternative lineup (`ignoreHyperRig`).
   * @returns {boolean}
   */
  shouldIncludeCombatAltLineup() {
    return false;
  }

  /**
   * True when a `BOARD_AND_DECK` engine alliance should keep unique bench copies pre-boss.
   * @param {string} _bondId
   * @param {string | null} _obtainRepeat
   * @returns {boolean}
   */
  countsEngineAllianceInDeck(_bondId, _obtainRepeat) {
    return false;
  }

  /**
   * Action budget for natural infinite cycle bursts by pass phase ('pre', 'post', or 'loop').
   * @param {'pre' | 'post' | 'loop' | string} phase
   * @returns {number}
   */
  naturalInfiniteMaxActions(phase) {
    if (phase === 'pre') return 180;
    if (phase === 'post') return 120;
    return 160;
  }

  /**
   * True when the post-loop spare level-up step should run.
   * @param {any} _ps
   * @param {number} _bossRound
   * @param {any} _m
   * @returns {boolean}
   */
  shouldRunSpareLevelUp(_ps, _bossRound, _m) {
    return false;
  }

  /**
   * Extra score added by this role when evaluating SP_DRAFT / Pointing Stick cards.
   * @returns {number}
   */
  cardHyperBonus() {
    return 0;
  }

  /**
   * True when round-plan focus scoring should apply early-anchor frontline/item-gate terms.
   * @param {any} _m
   * @returns {boolean}
   */
  focusIsEarlyAnchor(_m) {
    return false;
  }

  /**
   * True when the designated engine alliance should be pinned as the first second alliance.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  shouldPinEngineAsFirstSecond(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when weak early claims from non-hyper teammates may be ignored.
   * @param {any} _ctx
   * @returns {boolean}
   */
  shouldSkipWeakMateClaim(_ctx) {
    return false;
  }

  /**
   * Number of preps over which economy alliance payouts count as board strength.
   * @param {number} preps
   * @returns {number}
   */
  secondAllianceHorizon(preps) {
    return Math.min(1, preps);
  }

  /**
   * True when an inactive economy-only second alliance should be blocked while leaking.
   * @param {boolean} _leaking
   * @param {boolean} _isActive
   * @param {boolean} _isEconOnly
   * @returns {boolean}
   */
  blocksLeakingEconAlliance(_leaking, _isActive, _isEconOnly) {
    return false;
  }

  /**
   * True when economy-only second alliances sort behind combat candidates.
   * @returns {boolean}
   */
  defersEconBehindCombat() {
    return false;
  }

  /**
   * Role hook for evaluating obtain-trait repeat effects (Slice 4a: Hyper extends with HY6/HY7).
   * Base keeps the owned-only repeat calculation.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _env
   * @param {any} _cp
   * @param {number} _times
   * @param {any[]} _units
   * @param {{ ownedRepeat?: () => any } | (() => any)} helpers
   * @returns {any}
   */
  valueTraitRepeat(_m, _ps, _env, _cp, _times, _units, helpers) {
    if (typeof helpers === 'function') return helpers();
    return typeof helpers?.ownedRepeat === 'function'
      ? helpers.ownedRepeat()
      : { points: 0, fundsPerPrep: 0 };
  }

  /**
   * Phase 1 parity hook for crediting inactive trigger stack sources (Slice 4a ready).
   * @param {any} _ctx
   * @param {string} _bondId
   * @returns {boolean}
   */
  allowInactiveTriggerStackCredit(_ctx, _bondId) {
    return false;
  }

  /**
   * Phase 1 parity hook for substitute engine acquisition (Slice 4a ready).
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  wantsSubstituteEngine(_m, _ps) {
    return false;
  }

  /**
   * Extra grant value (in funds) for engine-bridge operators during strategy drafting.
   * @param {any} _ctx
   * @returns {number}
   */
  grantWorthEngineBonus(_ctx) {
    return 0;
  }

  /**
   * Depth, refresh budget, and snipe count caps for foresight shop sniping.
   * @param {number} maxDepth
   * @returns {{ depth: number, highBudget: number, maxSnipes: number }}
   */
  foresightSnipeBudget(maxDepth) {
    return {
      depth: Math.min(3, maxDepth),
      highBudget: 6,
      maxSnipes: 2,
    };
  }

  /**
   * Maximum future-shop depth `prtsSpendPlan` peeks for this role (still bounded by affordable refreshes).
   * @param {any} _m
   * @param {any} _ps
   * @returns {number}
   */
  spendPlanMaxDepth(_m, _ps) {
    return 4;
  }

  /**
   * Role-specific slot scoring parameters used by `scoreForesightSlot`.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @param {any} _slot
   * @param {any} _state
   * @returns {{
   *   kind: string,
   *   t6FocusScore: number,
   *   allowTier5Focus: boolean,
   *   allowProjectionEngine: boolean,
   *   minOverrideScore: number,
   * }}
   */
  scoreForesightExtras(_m, _ps, _gd, _slot, _state) {
    return {
      kind: 'anchor',
      t6FocusScore: 86,
      allowTier5Focus: false,
      allowProjectionEngine: false,
      minOverrideScore: 0,
    };
  }

  /**
   * Role-specific parameters for foresight-gated Shop L5 -> L6 checks.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @param {number} upgradePrice
   * @param {number} _reserve
   * @returns {{
   *   allowed: boolean,
   *   denyBeforeCheck: boolean,
   *   peekDepth: number,
   *   allowTier5Spike: boolean,
   *   maxPaid: number,
   * }}
   */
  foresightSmartLevelSixPolicy(_m, _ps, _gd, upgradePrice, _reserve) {
    return {
      allowed: true,
      denyBeforeCheck: false,
      peekDepth: upgradePrice <= 10 ? 2 : 1,
      allowTier5Spike: false,
      maxPaid: 2,
    };
  }

  /**
   * Judge order for rehearsal and planner combat ranking on wave rounds.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} ctx
   * @returns {string}
   */
  judgeOrder(_m, _ps, ctx) {
    if (typeof ctx?.defaultOrder === 'function') return ctx.defaultOrder();
    return ctx?.defaultOrder || 'anchor';
  }

  /**
   * True when this role prepares dual-pick outcomes from one rehearsal pass.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  usesTwoPicks(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when the macro planner treats this seat as a hyper engine battery.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  plannerIsHyperBattery(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when the role values free-refresh chain rewards and marginal refresh stacks in `eventFunds` / `engineFreeRefreshesPerPrep`.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  valuesRefreshChainRewards(_m, _ps) {
    return false;
  }

  /**
   * Opportunity-cost bucket key for an alliance's economy-reach benefit in `tierWorth`.
   * Default preserves the shared `'economy'` bucket for Anchors and Support.
   * @param {any} _m
   * @param {any} _ps
   * @param {string} _bondId
   * @param {any} _row
   * @param {any} _ctx
   * @returns {string}
   */
  economyKindKey(_m, _ps, _bondId, _row, _ctx) {
    return 'economy';
  }

  /**
   * Shop slot index for assembling this role's engine alliance, or -1.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _opts
   * @returns {number}
   */
  assemblyShopPick(_m, _ps, _opts) {
    return -1;
  }

  /**
   * Offer option index for assembling this role's engine alliance, or -1.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _offer
   * @returns {number}
   */
  assemblyOfferPick(_m, _ps, _offer) {
    return -1;
  }

  /**
   * Uids kept from selling while assembling this role's engine alliance.
   * @param {any} _m
   * @param {any} _ps
   * @returns {Set<number>}
   */
  assemblyKeepUids(_m, _ps) {
    return new Set();
  }

  /**
   * True when this role uses the engine-assembly spend-down loop.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  wantsEngineSpendDown(_m, _ps) {
    return false;
  }

  /**
   * True when buying an unowned engine piece bypasses refresh/generic buy holds
   * (while still respecting a kept level-up hold).
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _ctx
   * @returns {boolean}
   */
  shouldBypassHoldForEnginePick(_m, _ps, _ctx) {
    return false;
  }

  /**
   * True when this role keeps its pinned engine bond in `plan.bonds` from R5+ even below 3 focus pieces.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  includePinnedEngineInPlan(_m, _ps) {
    return false;
  }

  /**
   * True when equal-worth second-alliance reads break ties by `!late` and lower `parts.commit`.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  prefersCheaperEconomyCommit(_m, _ps) {
    return false;
  }

  /**
   * Role-specific reserve adjustment over the data-driven coin carry-over base reserve.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @param {number} baseReserve
   * @returns {number}
   */
  fundsReserve(_m, _ps, _gd, baseReserve) {
    return baseReserve;
  }

  /**
   * Maximum paid shop refreshes allowed in the current round (Infinity = uncapped).
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @returns {number}
   */
  maxPaidRefreshesForRound(_m, _ps, _gd) {
    return Infinity;
  }

  /**
   * True when this role is a primary carry seat (e.g., hyper) for teammate claims and leak signals.
   * @returns {boolean}
   */
  isPrimaryCarryRole() {
    return false;
  }

  /**
   * Multiplier rig pairing config (Civilight / Saria / printer active bonds), or null when disabled.
   * @param {any} _m
   * @param {any} _ps
   * @returns {{
   *   minLp: number,
   *   civilightBase: string,
   *   civilightTargets: readonly string[],
   *   sariaBase: string,
   *   printerPriority: readonly string[],
   *   printerActiveBonds: Readonly<Record<string, readonly string[]>>,
   * } | null}
   */
  multiplierRigConfig(_m, _ps) {
    return null;
  }

  /**
   * True when a non-hyper seat may add the anchor `engine-cycle` planner branch.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  shouldAddAnchorEngineCycle(_m, _ps) {
    return false;
  }

  /**
   * True when this seat keeps its engine active even if teammates dip team average LP.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  keepsEngineThroughTeamLpDip(_m, _ps) {
    return false;
  }

  /**
   * True when this seat prefers acquiring a re-trigger operator ahead of a marginal sidegrade obtain op.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  prefersRetriggerOverSidegrade(_m, _ps) {
    return false;
  }

  /**
   * Per-cycle momentum bonus added to break-even shop cycles while an engine milestone remains unreached.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @returns {number}
   */
  cycleMomentumBonus(_m, _ps, _gd) {
    return 0;
  }

  /**
   * True when this role relaxes spending-plan hold/refresh gates for active engine cycling.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  relaxesPlanHoldForEngine(_m, _ps) {
    return false;
  }

  /**
   * True when shop cycle cash-back counts guaranteed unit sell value from `kind === 'unit'` grants.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  countsUnitSellInCashBack(_m, _ps) {
    return false;
  }

  /**
   * Data-driven buy score bonus for engine printers, retriggers, copiers, stack doublers, and converters.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @param {any} _rec
   * @param {any} _info
   * @returns {number}
   */
  engineMultiplierBuyBonus(_m, _ps, _gd, _rec, _info) {
    return 0;
  }

  /**
   * True when the natural infinite loop factors `bond_refresh_shop_next_free` probability into paid rolls.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  usesRefreshDiscountInEngineRoll(_m, _ps) {
    return false;
  }

  /**
   * True when lineup scoring keeps engine multipliers active even while team average LP is low.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  keepsMultipliersWhenTeamLow(_m, _ps) {
    return false;
  }

  /**
   * True when natural cycle leftovers are sold back without holding random focus fodder or bench-clogging engine singles.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  resellsCycleFodderAggressively(_m, _ps) {
    return false;
  }

  /**
   * Maximum net gold cost allowed per cheap shop cycle buy-sell when stacking toward an active engine milestone.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @returns {number}
   */
  maxCycleNetSpend(_m, _ps, _gd) {
    return 0;
  }

  /**
   * Bonus added only when a cheap net-negative stack cycle is allowed and generates active engine stacks.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @returns {number}
   */
  cheapStackCycleBonus(_m, _ps, _gd) {
    return 0;
  }

  /**
   * True when shop cycle buys must obey the real cash-loss cap (`maxCycleNetSpend`) instead of burning
   * liquid gold on stack-only units with negative cash-back.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  enforcesCycleCashDiscipline(_m, _ps) {
    return false;
  }

  /**
   * True when the economy branch planner judges active Infinity-Stones engine branches stacks-first
   * regardless of teammates' leak signals (while keeping fatal and R2-death guards intact).
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  usesSelfishEconomyJudge(_m, _ps) {
    return false;
  }

  /**
   * True when natural infinite cycling keeps 2-copy cheap fodder pairs (while hand space permits)
   * to cash free merge rewards under a global shop price discount milestone.
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @returns {boolean}
   */
  holdsCheapCyclePairs(_m, _ps, _gd) {
    return false;
  }

  /**
   * True when active `round_gain_char` printers are pinned onto the board ahead of `onPrepEnd`
   * so obtained-operator stacks are never lost to bench swaps.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  locksActiveRoundGainPrintersOnBoard(_m, _ps) {
    return false;
  }

  /**
   * Role adjustment applied to core focus scoring (0 on non-hyper roles).
   * @param {any} _m
   * @param {any} _ps
   * @param {any} _gd
   * @param {any} _ctx
   * @returns {number}
   */
  scoreCoreFocusAdjustment(_m, _ps, _gd, _ctx) {
    return 0;
  }

  /**
   * Role-specific previous-focus lock evaluation preserving default Anchor lock semantics.
   * @param {any} _m
   * @param {any} _ps
   * @param {{
   *   isPrevFocus?: boolean,
   *   round?: number,
   *   ownedCount?: number,
   *   layers?: number,
   *   itemGatedEarly?: boolean,
   *   equippedItems?: number,
   *   hyperFocusDelta?: number,
   * }} ctx
   * @returns {{ lockedPrev: boolean, lockBonus: number }}
   */
  focusLockBonus(_m, _ps, ctx) {
    if (!ctx?.isPrevFocus) {
      return { lockedPrev: false, lockBonus: 0 };
    }
    const round = ctx.round ?? 0;
    const ownedCount = ctx.ownedCount ?? 0;
    const layers = ctx.layers ?? 0;
    const lockedPrev = round >= 7 && (ownedCount >= 3 || layers >= 35);
    if (lockedPrev) {
      return { lockedPrev: true, lockBonus: 120 };
    }
    if (ownedCount >= 3 || layers >= 25) {
      const lockBonus = (ctx.itemGatedEarly && (ctx.equippedItems ?? 0) === 0 && layers < 20) ? 12 : 60;
      return { lockedPrev: false, lockBonus };
    }
    return { lockedPrev: false, lockBonus: 12 };
  }

  /**
   * True when `BOARD_AND_DECK` alliances consume zero board slots during second-alliance selection.
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  deckCountingBondUsesZeroBoardSlots(_m, _ps) {
    return false;
  }

  /**
   * Maximum number of unactivated `BOARD_AND_DECK` alliances allowed in `seconds` at once.
   * Default is Infinity (non-hyper roles already pay full board slots for deck-counting bonds).
   * @param {any} _m
   * @param {any} _ps
   * @returns {number}
   */
  maxUnactivatedDeckSecondAlliances(_m, _ps) {
    return Infinity;
  }

  /**
   * True when `buildPrtsRoundPlan` includes all picked `BOARD_AND_DECK` alliances in `plan.bonds`
   * during early core assembly (`focusOwned < 3`).
   * @param {any} _m
   * @param {any} _ps
   * @returns {boolean}
   */
  includeAllDeckEnginesInPlan(_m, _ps) {
    return false;
  }

  /**
   * Combat equipment purchase policy for this role.
   * All roles route loose gear through prtsSpendPlan and spend-down rather than Step 2 vacuuming.
   * @param {any} _m
   * @param {any} _ps
   * @returns {{ minRound: number, allowLooseInBuyLoop: boolean, looseReserve: number, minTier: number }}
   */
  combatGearPolicy(_m, _ps) {
    return {
      minRound: 4,
      allowLooseInBuyLoop: false,
      looseReserve: 4,
      minTier: 3,
    };
  }
}
