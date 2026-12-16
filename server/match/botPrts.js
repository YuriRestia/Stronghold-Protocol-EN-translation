// server/match/botPrts.js — Native PRTS v2 AI strategy (Kaneko's Bot Challenge):
// per-seat diverse DIY rosters, native garrison-driven economy & stack printing,
// layer-scaled multi-start lineup optimization, and map-aware placement/rehearsal.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic } from './botTactics.js';
import {
  pickPrtsBand,
  pickPrtsCard,
  PRTS_DIY_PICKS,
  PRTS_LEVEL_TARGET,
  prtsDiyPicksForSeat,
  prtsLevelUp,
} from './botPrtsMacro.js';
import {
  prtsBuyLoopSteps,
  prtsMaybeFreeze,
  prtsSellJunk,
  prtsSpendDown,
  prtsTakeOffers,
} from './botPrtsEconomy.js';
import { equipPrtsItems } from './botPrtsItems.js';
import {
  prtsArrangeSteps,
  prtsFinishLayout,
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
  describe: 'PRTS native map-aware placement, 4-candidate rehearsal, and R14+R15 boss hunt',
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const [opts = {}] = ctx.args;
        return yield* prtsArrangeSteps(m, ps, opts);
      }
      return yield* ctx.next(...ctx.args);
    },
    finishLayout(ctx) {
      prtsFinishLayout(ctx.match, ctx.player);
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_TACTICS = Object.freeze([
  PRTS_DIY,
  PRTS_DRAFT,
  PRTS_ECONOMY,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
]);

export const PRTS_BOT = defineProfile({
  id: 'prts',
  tactics: [...PRTS_TACTICS],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
