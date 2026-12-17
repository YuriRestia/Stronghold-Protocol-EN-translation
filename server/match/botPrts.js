// server/match/botPrts.js — Native PRTS AI strategy (Kaneko's Bot Challenge):
// layered atop evobot's proven high-merge chassis with co-op Band/SP_DRAFT intelligence,
// Damazti Isomorph bridges, Doctor's Projection, natural infinite detection, and R15 Hidden Core boss DPS rehearsal.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic } from './botTactics.js';
import { PLAN_ITEMS, SELL_SINGLES } from './botTacticsEvo.js';
import { freeSlot } from './board.js';
import {
  fundsReserveOf,
  gdOf,
  hasTeamMedic,
  isTeamSustainRec,
  pickPrtsBand,
  pickPrtsCard,
  PRTS_DIY_PICKS,
  PRTS_DIY_T5_BY_SEAT,
  PRTS_LEVEL_TARGET,
  prtsDiyPicksForSeat,
  prtsDiyT5PicksForSeat,
  prtsLevelUp,
  prtsRoleOf,
  syncPrtsState,
  tryAction,
} from './botPrtsMacro.js';
import {
  prtsBuyLoopSteps,
  prtsInvestorTradeLoop,
  prtsMaybeFreeze,
  prtsSellJunk,
  prtsSpendDown,
  prtsTakeOffers,
} from './botPrtsEconomy.js';
import {
  buyNeededCoopHealer,
  buyOneBossGearOrProjection,
  buyPriorityMorphOrProjection,
  equipPrtsItems,
  prtsBossItemHunt,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  naturalInfiniteSteps,
  shouldRunNaturalInfinite,
} from './botPrtsEngine.js';
import {
  infectionTilesOf,
  prtsFinishLayout,
  prtsHiddenCoreArrangeSteps,
  prtsNormalSustainArrangeSteps,
} from './botPrtsPlacement.js';
import {
  foresightBestHiddenCoreTarget,
  foresightHasCycleHit,
  foresightSmartLevelSix,
  foresightSnipeSteps,
} from './botPrtsForesight.js';

export const PRTS_DIY = defineTactic({
  id: 'prts-diy',
  describe: 'PRTS per-seat custom operator rosters and Shop-L6 tunables',
  diyPicks: () => PRTS_DIY_PICKS,
  diyPicksForSeat: (_params, seat) => prtsDiyPicksForSeat(seat),
  tunables: () => ({
    BOT_MAX_LEVEL: 6,
    DIY_PIECE_BONUS: 24,
    ENGINE_BONUS: 14,
    CORE_TOP_TIER: 38,
    CORE_LOCK: 20,
    CORE_MEMBER: 12,
    TRADE_MIN: 2.5,
    LEVEL_TARGET: PRTS_LEVEL_TARGET,
  }),
});

export const PRTS_DIY_T5 = defineTactic({
  id: 'prts-diy-t5',
  describe: 'PRTS per-seat 2-slot T5-only custom operator rosters (zero Shop-L6 waste)',
  diyPicks: () => PRTS_DIY_T5_BY_SEAT[0],
  diyPicksForSeat: (_params, seat) => prtsDiyT5PicksForSeat(seat),
  tunables: () => ({ DIY_PIECE_BONUS: 16 }),
});

export const PRTS_DRAFT = defineTactic({
  id: 'prts-draft',
  describe: 'PRTS co-op/solo Band and SP_DRAFT card selection',
  at: {
    pickBand(ctx) {
      return pickPrtsBand(ctx.match, ctx.player);
    },
    pickCard(ctx) {
      const [cards, available] = ctx.args;
      return pickPrtsCard(ctx.match, ctx.player, cards, available);
    },
  },
});

export const PRTS_ECONOMY = defineTactic({
  id: 'prts-economy',
  describe: 'PRTS native offer, bench, stack-cycling shop, leveling, spend-down, and freeze decisions',
  at: {
    takeOffers(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        prtsTakeOffers(m, ps);
        return;
      }
      return ctx.next(...ctx.args);
    },
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        prtsSellJunk(m, ps);
        return;
      }
      return ctx.next(...ctx.args);
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const [opts = {}] = ctx.args;
        yield* prtsBuyLoopSteps(m, ps, opts);
        return;
      }
      return yield* ctx.next(...ctx.args);
    },
    levelUp(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const [opts = {}] = ctx.args;
        prtsLevelUp(m, ps, opts);
        return;
      }
      return ctx.next(...ctx.args);
    },
    spendDown(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        prtsSpendDown(m, ps);
        return;
      }
      return ctx.next(...ctx.args);
    },
    maybeFreeze(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        prtsMaybeFreeze(m, ps);
        return;
      }
      return ctx.next(...ctx.args);
    },
  },
});

function hasLiveHighTierPair(gd, m, ps) {
  const counts = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id) || (gd.tierOf(p.id) || 1) < 4) continue;
    const base = gd.baseIdOf(p.id);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  const poolOf = (base) => (typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool)?.left?.(base) ?? 0;
  for (const [base, count] of counts) {
    if (count + 1 >= (gd.mergeCount(base) || 3) && poolOf(base) > 0) return true;
  }
  return false;
}

function* hiddenCoreBuySteps(m, ps, gd, { useForesight = true } = {}) {
  useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
  let refreshesDone = 0;

  for (let pass = 0; pass < 3; pass++) {
    for (let guard = 0; guard < 4; guard++) {
      if (freeSlot(ps.hand) < 0) break;
      const mergeIdx = ps.shop.slots.findIndex((sl) => sl && !sl.sold
        && sl.kind === 'chess' && ps.completesChessMerge(sl.id) && ps.priceOf(sl) <= ps.funds);
      if (mergeIdx < 0 || !tryAction(() => ps.buy(mergeIdx))) break;
      yield;
    }
    for (let guard = 0; guard < 4; guard++) {
      if (!buyOneBossGearOrProjection(m, ps)) break;
      yield;
    }

    const nextMax = Math.max(1, 2 - refreshesDone);
    const hasForesightHit = useForesight && !!foresightBestHiddenCoreTarget(m, ps, { maxDepth: nextMax, reserve: 0 });
    const shouldRefresh = hasLiveHighTierPair(gd, m, ps) || hasForesightHit;
    if (refreshesDone >= 2 || freeSlot(ps.hand) < 0 || !shouldRefresh) break;
    const refreshCost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (ps.funds < refreshCost + 10 || !tryAction(() => ps.refresh())) break;
    refreshesDone++;
    yield;
  }
}

export const PRTS_ENGINE = defineTactic({
  id: 'prts-engine',
  describe: 'PRTS state sync, immediate consumables, Investor/R14 trades, R15 boss gear hunt, role stance, and foresight',
  tunables: () => ({
    ENGINE_BONUS: 14,
    TRADE_MIN: 2.5,
    CORE_TOP_TIER: 38,
    MAX_REFRESHES: 24,
  }),
  params: {
    foresight: { type: 'bool', default: true },
    stance: { type: 'choice', choices: ['auto', 'anchor', 'hyper', 'support'], default: 'auto' },
  },
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const useForesight = ctx.params?.foresight !== false;
        const stance = ctx.params?.stance ?? 'auto';
        syncPrtsState(m, ps, { stance, foresight: useForesight });
        useImmediateConsumables(m, ps);
      }
      return ctx.next(...ctx.args);
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (ps.isBot && !ps.autoplay && !opts.fillOnly) {
        const gd = gdOf(m, ps);
        const reserve = fundsReserveOf(m, ps);
        const useForesight = ctx.params?.foresight !== false;
        const stance = ctx.params?.stance ?? 'auto';
        const role = prtsRoleOf(m, ps, { stance });
        syncPrtsState(m, ps, { stance, foresight: useForesight });

        if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
          yield* hiddenCoreBuySteps(m, ps, gd, { useForesight });
          return;
        }

        useImmediateConsumables(m, ps);
        if (buyNeededCoopHealer(m, ps, { reserve })) {
          yield;
        }
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          yield;
        }
        if (shouldRunNaturalInfinite(m, ps)) {
          yield* naturalInfiniteSteps(m, ps, {
            maxActions: role === 'hyper' ? 240 : 180,
            reserve,
            checkPaidRoll: useForesight
              ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 4, reserve })
              : null,
          });
        }
        if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6 })) yield;
        for (let guard = 0; guard < 3; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps)) break;
          yield;
        }
        const res = yield* ctx.next();
        if (buyNeededCoopHealer(m, ps, { reserve })) {
          yield;
        }
        for (let guard = 0; guard < 2; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps)) break;
          yield;
        }
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          yield;
        }
        if (useForesight && ps.funds >= reserve + 4) {
          yield* foresightSnipeSteps(m, ps, {
            reserve,
            role,
            maxDepth: role === 'hyper' ? 4 : 2,
            maxSnipes: role === 'hyper' ? 2 : 1,
          });
        }
        if (m.round === gd.bossRound && ps.funds >= 2 + reserve) {
          if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6, postBuy: true })) yield;
        }
        return res;
      }
      return yield* ctx.next();
    },
    spendDown(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const gd = gdOf(m, ps);
        if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
          prtsBossItemHunt(m, ps, { sellBench: false, maxRefreshes: 24, checkRefresh: null });
          return;
        }
      }
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_ITEMS = defineTactic({
  id: 'prts-items',
  describe: 'PRTS smart equipment, Damazti Isomorph bridges, and Doctor Projection targeting',
  at: {
    equipItems(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) equipPrtsItems(m, ps);
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_PLACEMENT = defineTactic({
  id: 'prts-placement',
  describe: 'PRTS R15 Hidden Core multi-lineup boss rehearsal and R15 boss item hunt',
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const gd = gdOf(m, ps);
        const isHiddenBoss = opts.final
          && !m.wave
          && m.round === gd.hiddenRound
          && m.round !== gd.bossRound
          && m.botRehearsal > 0
          && !!m.bossGroupOf?.(ps)?.wave;
        if (isHiddenBoss) {
          return yield* prtsHiddenCoreArrangeSteps(m, ps, opts);
        }
        const isNormalCoopSustain = !m.isSolo
          && !!m.wave
          && m.round >= 4
          && m.round < gd.bossRound
          && (infectionTilesOf(m, ps).size > 0
            || (!hasTeamMedic(m, gd)
              && ps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))));
        if (isNormalCoopSustain) {
          return yield* prtsNormalSustainArrangeSteps(m, ps, opts);
        }
      }
      return yield* ctx.next();
    },
    finishLayout(ctx) {
      prtsFinishLayout(ctx.match, ctx.player);
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_TACTICS = Object.freeze([
  PRTS_DRAFT,
  PRTS_ENGINE,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
]);

export const PRTS_BOT = defineProfile({
  id: 'prts',
  tactics: [
    PRTS_DRAFT,
    PRTS_ENGINE,
    { tactic: SELL_SINGLES, params: { fromRound: 9, maxTier: 2 } },
    { tactic: PLAN_ITEMS, params: { set: 'both', fromRound: 5, reserve: 9 } },
    PRTS_ITEMS,
    PRTS_PLACEMENT,
  ],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
