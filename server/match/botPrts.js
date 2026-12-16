// server/match/botPrts.js — The PRTS AI strategy (Kaneko's Bot Challenge):
// modular tactics built on legacy's validated PlayerState executor, keeping legacy/evobot bit-identical.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic } from './botTactics.js';
import { engineFor, LEGACY_PREP_ACTIONS } from './bot.js';
import { planOf } from './aiPlan.js';
import {
  buildPrtsRoundPlan,
  gdOf,
  pickPrtsBand,
  pickPrtsCard,
  PRTS_DIY_PICKS,
  PRTS_LEVEL_TARGET,
  prtsLevelUp,
  prtsState,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import {
  buyPrtsPriorityItemsSteps,
  equipPrtsItems,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  prtsCandidatePlansSteps,
  prtsFinishLayout,
} from './botPrtsPlacement.js';

function copyCountsMap(gd, ps) {
  const counts = new Map();
  for (const piece of ps.allChess()) {
    if (gd.isGolden(piece.id)) continue;
    const base = gd.baseIdOf(piece.id);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  return counts;
}

function sellPrtsLowSingles(m, ps) {
  if (!ps.isBot || ps.autoplay || m.round < 8) return;
  const gd = gdOf(m, ps);
  const focus = prtsState(ps).focus ?? null;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
  const focusBases = new Set();
  for (const piece of ps.allChess()) {
    const base = gd.baseIdOf(piece.id);
    if (focus && (gd.chess(piece.id)?.bonds || []).includes(focus)) focusBases.add(base);
  }
  const focusIncomplete = !!focus && focusBases.size < focusTop;
  const counts = copyCountsMap(gd, ps);
  const keepList = planOf(m, ps).keep || [];
  const diySlots = new Set(Object.keys(ps.diy || {}));

  for (const piece of ps.hand) {
    if (!piece || piece.kind !== 'chess' || gd.isGolden(piece.id)) continue;
    if ((piece.items || []).length > 0) continue;
    if ((gd.tierOf(piece.id) || 0) > 2) continue;
    const base = gd.baseIdOf(piece.id);
    if ((counts.get(base) || 0) >= 2) continue;
    if (diySlots.has(base) || keepList.includes(piece.id)) continue;
    const rec = gd.chess(piece.id);
    if (rec && focusIncomplete && (rec.bonds || []).includes(focus)) continue;
    if (rec && focus && m.round < gd.bossRound && engineFor(m, rec, focus)) continue;
    tryAction(() => ps.sell(piece.uid));
  }
}

export const PRTS_DIY = defineTactic({
  id: 'prts-diy',
  describe: 'PRTS custom operator roster and Shop-L6/bridge tunables',
  diyPicks: () => PRTS_DIY_PICKS,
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

export const PRTS_MACRO = defineTactic({
  id: 'prts-macro',
  describe: 'PRTS co-op deconflicted round plan, consumable prep cracking, smart single shedding, and dynamic Shop-L6 leveling',
  at: {
    takeOffers(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        buildPrtsRoundPlan(m, ps);
        const r = ctx.next(...ctx.args);
        useImmediateConsumables(m, ps, {
          takeOffers: () => LEGACY_PREP_ACTIONS.takeOffers(m, ps),
        });
        return r;
      }
      return ctx.next(...ctx.args);
    },
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        buildPrtsRoundPlan(m, ps);
        useImmediateConsumables(m, ps, {
          takeOffers: () => LEGACY_PREP_ACTIONS.takeOffers(m, ps),
        });
      }
      const r = ctx.next(...ctx.args);
      sellPrtsLowSingles(m, ps);
      return r;
    },
    levelUp(ctx) {
      const { match: m, player: ps } = ctx;
      const [opts] = ctx.args;
      if (ps.isBot && !ps.autoplay) {
        buildPrtsRoundPlan(m, ps);
        prtsLevelUp(m, ps, opts || {});
        return;
      }
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_ITEMS = defineTactic({
  id: 'prts-items',
  describe: 'PRTS priority shop item buying (Damazti Isomorph, bridges, consumables) and smart equipping',
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps } = ctx;
      const [opts] = ctx.args;
      yield* buyPrtsPriorityItemsSteps(m, ps, {
        ...(opts || {}),
        takeOffers: () => LEGACY_PREP_ACTIONS.takeOffers(m, ps),
      });
      return yield* ctx.next(...ctx.args);
    },
    equipItems(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) equipPrtsItems(m, ps);
      return ctx.next(...ctx.args);
    },
  },
});

export const PRTS_PLACEMENT = defineTactic({
  id: 'prts-placement',
  describe: 'PRTS band-aware and leak-responsive layout candidates plus safe DIY/Hidden Core finishLayout',
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps } = ctx;
      const [opts = {}] = ctx.args;
      if (ps.isBot && !ps.autoplay && opts.final && m.wave && m.botRehearsal > 1 && !opts.candidatePlans) {
        return yield* ctx.next({ ...opts, candidatePlans: prtsCandidatePlansSteps });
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
  PRTS_MACRO,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
]);

export const PRTS_BOT = defineProfile({
  id: 'prts',
  tactics: [...PRTS_TACTICS],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
