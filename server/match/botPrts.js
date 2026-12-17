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
  pickPrtsBand,
  pickPrtsCard,
  PRTS_DIY_PICKS,
  PRTS_DIY_T5_BY_SEAT,
  PRTS_LEVEL_TARGET,
  prtsDiyPicksForSeat,
  prtsDiyT5PicksForSeat,
  prtsLevelUp,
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
  buyPriorityMorphOrProjection,
  equipPrtsItems,
  prtsBossItemHunt,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  buyStockfishEnginePieces,
  maybeLevelEngineToSix,
  naturalInfiniteSteps,
  shouldRunNaturalInfinite,
} from './botPrtsEngine.js';
import {
  prtsFinishLayout,
  prtsHiddenCoreArrangeSteps,
} from './botPrtsPlacement.js';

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

export const PRTS_ENGINE = defineTactic({
  id: 'prts-engine',
  describe: 'PRTS state sync, immediate consumables, Investor/R14 trades, R15 boss gear hunt, and engine tunables',
  tunables: () => ({
    ENGINE_BONUS: 14,
    TRADE_MIN: 2.5,
    CORE_TOP_TIER: 38,
  }),
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        syncPrtsState(m, ps);
        useImmediateConsumables(m, ps);
      }
      return ctx.next(...ctx.args);
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (ps.isBot && !ps.autoplay && !opts.fillOnly) {
        const gd = gdOf(m, ps);
        const reserve = fundsReserveOf(m, ps);
        if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
          useImmediateConsumables(m, ps);
          for (let guard = 0; guard < 2; guard++) {
            if (freeSlot(ps.hand) < 0) break;
            const mergeIdx = ps.shop.slots.findIndex((sl) => sl && !sl.sold
              && sl.kind === 'chess' && ps.completesChessMerge(sl.id) && ps.priceOf(sl) <= ps.funds - reserve);
            if (mergeIdx < 0 || !tryAction(() => ps.buy(mergeIdx))) break;
            yield;
          }
          for (let guard = 0; guard < 2; guard++) {
            if (!buyPriorityMorphOrProjection(m, ps)) break;
            yield;
          }
          return yield* ctx.next();
        }

        useImmediateConsumables(m, ps);
        if (maybeLevelEngineToSix(m, ps, { reserve })) yield;
        if (buyStockfishEnginePieces(m, ps, { maxBuys: 3, reserve })) yield;
        if (shouldRunNaturalInfinite(m, ps)) {
          yield* naturalInfiniteSteps(m, ps, {
            maxActions: 120,
            reserve,
            profitOnly: true,
          });
        }
        if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6 })) yield;
        for (let guard = 0; guard < 3; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps)) break;
          yield;
        }
        const res = yield* ctx.next();
        if (m.round >= 8 && m.round <= gd.bossRound
          && (ps.funds >= 4 + reserve || ps.shop.freeRefreshes > 0)
          && shouldRunNaturalInfinite(m, ps)) {
          yield* naturalInfiniteSteps(m, ps, {
            maxActions: 180,
            reserve,
            profitOnly: false,
          });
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
          prtsBossItemHunt(m, ps, { sellBench: false });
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
