// server/match/botPrts.js — Native PRTS AI strategy (Kaneko's Bot Challenge):
// layered atop evobot's proven high-merge chassis with co-op Band/SP_DRAFT intelligence,
// Damazti Isomorph bridges, Doctor's Projection, natural infinite detection, and R15 Hidden Core boss DPS rehearsal.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic } from './botTactics.js';
import { PLAN_ITEMS } from './botTacticsEvo.js';
import { planProtected } from './aiEconomy.js';
import { freeSlot } from './board.js';
import {
  fundsReserveOf,
  gdOf,
  hasDuckLordLobby,
  hasTeamMedic,
  isTeamSustainRec,
  pickPrtsBand,
  pickPrtsCard,
  PRTS_DIY_PICKS,
  PRTS_DIY_T5_BY_SEAT,
  PRTS_DIY_T6_BY_SEAT,
  prtsDiyPicksForSeat,
  prtsDiyT5PicksForSeat,
  prtsDiyT6PicksForSeat,
  prtsLevelUp,
  prtsRoleOf,
  syncPrtsState,
  tryAction,
} from './botPrtsMacro.js';
import {
  prtsBuyLoopSteps,
  prtsInvestorTradeLoop,
  prtsMaybeFreeze,
  prtsNativeSellJunk,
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
  sustainNeedOf,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  buyEngineBridgeUnit,
  canHoldEngineBridges,
  ENGINE_BONDS,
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
  describe: 'PRTS per-seat sim-tuned custom operator rosters',
  diyPicks: () => PRTS_DIY_PICKS,
  diyPicksForSeat: (_params, seat) => prtsDiyPicksForSeat(seat),
  tunables: () => ({ DIY_PIECE_BONUS: 24 }),
});

export const PRTS_DIY_T5 = defineTactic({
  id: 'prts-diy-t5',
  describe: 'PRTS per-seat 2-slot T5-only custom operator rosters (zero Shop-L6 waste)',
  diyPicks: () => PRTS_DIY_T5_BY_SEAT[0],
  diyPicksForSeat: (_params, seat) => prtsDiyT5PicksForSeat(seat),
  tunables: () => ({ DIY_PIECE_BONUS: 16 }),
});

export const PRTS_DIY_T6 = defineTactic({
  id: 'prts-diy-t6',
  describe: 'PRTS per-seat 2-slot T6-only DIY carries (zero Shop-L5 dilution, free L5 merge rewards)',
  diyPicks: () => PRTS_DIY_T6_BY_SEAT[0],
  diyPicksForSeat: (_params, seat) => prtsDiyT6PicksForSeat(seat),
  tunables: () => ({ DIY_PIECE_BONUS: 10 }),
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
  if (!ps?.isBot || ps.autoplay || m.isSolo || m.round < 3) return [];
  const gd = gdOf(m, ps);
  if (hasTeamMedic(m, gd)) return [];
  return ps.allChess()
    .filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))
    .sort((a, b) => {
      const ra = gd.chess(a.id);
      const rb = gd.chess(b.id);
      const sa = (gd.isGolden(a.id) ? 100 : 0)
        + (gd.tierOf(a.id) || 1) * 10
        + (ra?.subProfessionId === 'incantationmedic' || ra?.subProfessionId === 'guardian' ? 12
          : ra?.subProfessionId === 'ringhealer' || ra?.subProfessionId === 'chainhealer'
            || ra?.subProfessionId === 'wandermedic' ? 8 : 0)
        + (a.items?.length || 0) * 5;
      const sb = (gd.isGolden(b.id) ? 100 : 0)
        + (gd.tierOf(b.id) || 1) * 10
        + (rb?.subProfessionId === 'incantationmedic' || rb?.subProfessionId === 'guardian' ? 12
          : rb?.subProfessionId === 'ringhealer' || rb?.subProfessionId === 'chainhealer'
            || rb?.subProfessionId === 'wandermedic' ? 8 : 0)
        + (b.items?.length || 0) * 5;
      return sb - sa || a.uid - b.uid;
    });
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
function protectZeroTouchSustain(m, ps) {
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
 * Protects distinct unbanned Investor / Foresight / Marvel bridge units on the designated hyper
 * engine seat via `_advisorBought.uids` without adding `plan.keep` deploy bias.
 */
export function protectPrtsEnginePieces(m, ps, { role = 'anchor' } = {}) {
  if (!canHoldEngineBridges(m, ps, { role, forBuy: false })) return 0;
  const gd = gdOf(m, ps);

  const byBase = new Map();
  for (const p of ps.allChess()) {
    if (p?.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    const activeEngines = (rec.bonds || []).filter((b) => ENGINE_BONDS.includes(b)
      && !gd.modeInactiveBonds?.has(b) && !m.disabledBonds?.has?.(b));
    if (!activeEngines.length) continue;
    const base = gd.baseIdOf(p.id);
    const cur = byBase.get(base);
    const engPrio = (activeEngines.includes('investShip') ? 300 : 0)
      + (activeEngines.includes('visiShip') ? 150 : 0)
      + (activeEngines.includes('miraShip') ? 80 : 0);
    const pRank = engPrio + (gd.isGolden(p.id) ? 100 : 0) - (gd.tierOf(p.id) || 1);
    if (!cur || pRank > cur.rank) byBase.set(base, { p, rank: pRank });
  }
  if (!byBase.size) return 0;

  const sorted = [...byBase.values()].sort((a, b) => b.rank - a.rank || a.p.uid - b.p.uid);
  const uids = ensureAdvisorUids(m, ps);
  let added = 0;
  for (const { p } of sorted.slice(0, 4)) {
    if (!uids.has(p.uid)) {
      uids.add(p.uid);
      added++;
    }
  }
  return added;
}

/**
 * Protects owned T6 DIY carries from R9-R13 bench/hand pruning via `_advisorBought.uids`
 * without adding them to `plan.keep` (which would force normal-round deployment over stackers).
 */
export function protectPrtsBenchDiy(m, ps) {
  if (!ps?.isBot || ps.autoplay) return 0;
  const gd = gdOf(m, ps);
  if (m.round < 9 || m.round >= gd.bossRound) return 0;
  const diyT6 = ps.allChess().filter(
    (p) => p?.kind === 'chess' && !!gd.chess(p.id)?.diyFor && (gd.tierOf(p.id) || 1) >= 6,
  );
  if (!diyT6.length) return 0;
  const uids = ensureAdvisorUids(m, ps);
  let added = 0;
  for (const p of diyT6.slice(0, 2)) {
    if (!uids.has(p.uid)) {
      uids.add(p.uid);
      added++;
    }
  }
  return added;
}

const PRTS_STACK_ITEMS = Object.freeze([
  'chess_item_1_04_e_a',
  'chess_item_2_06_e_a',
  'chess_item_4_01_e_a',
]);
const PRTS_COIN_ITEMS = Object.freeze(['chess_item_2_07_e_a', 'chess_item_3_12_e_a']);
const PRTS_EARLY_DOLL = 'chess_item_2_05_e_a';

function seedPrtsPlanItemsBuy(m, ps, { fromRound = 5 } = {}) {
  const gd = gdOf(m, ps);
  if (m.round < fromRound || m.round >= gd.bossRound) return;
  const own = ps._botSelf?.round === m.round ? ps._botSelf : null;
  const plan = own?.plan || {};
  const items = plan.items || {};
  const add = [
    ...PRTS_STACK_ITEMS,
    ...PRTS_COIN_ITEMS,
    ...(gd.bossRound - m.round >= 5 ? [PRTS_EARLY_DOLL] : []),
  ];
  const buy = Object.freeze([...new Set([...(items.buy || []), ...add])].slice(0, 8));
  ps._botSelf = {
    round: m.round,
    plan: Object.freeze({ ...plan, items: Object.freeze({ ...items, buy }) }),
  };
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
        const role = prtsRoleOf(m, ps, { stance });
        syncPrtsState(m, ps, { stance, foresight: useForesight });
        useImmediateConsumables(m, ps);
        protectZeroTouchSustain(m, ps);
        protectPrtsBenchDiy(m, ps);
        protectPrtsEnginePieces(m, ps, { role });
        seedPrtsPlanItemsBuy(m, ps);
        prtsNativeSellJunk(m, ps, { role });
        return;
      }
      return ctx.next(...ctx.args);
    },
    levelUp(ctx) {
      const { player: ps } = ctx;
      if (ps.isBot && !ps.autoplay && ps.shop?.level >= 5) return;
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
        for (let guard = 0; guard < 2; guard++) {
          if (!buyNeededCoopHealer(m, ps, { reserve })) break;
          yield;
        }
        protectZeroTouchSustain(m, ps);
        for (let guard = 0; guard < 2; guard++) {
          if (!buyEngineBridgeUnit(m, ps, { reserve, role })) break;
          yield;
        }
        protectPrtsEnginePieces(m, ps, { role });
        protectPrtsBenchDiy(m, ps);
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          yield;
        }
        if (shouldRunNaturalInfinite(m, ps)) {
          yield* naturalInfiniteSteps(m, ps, {
            maxActions: role === 'hyper' ? 280 : 180,
            reserve,
            takeOffers: () => prtsTakeOffers(m, ps),
            checkPaidRoll: useForesight
              ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 3, reserve })
              : null,
          });
        }
        if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6 })) yield;
        for (let guard = 0; guard < 3; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: false })) break;
          yield;
        }
        const res = yield* ctx.next();
        for (let guard = 0; guard < 2; guard++) {
          if (!buyNeededCoopHealer(m, ps, { reserve })) break;
          yield;
        }
        protectZeroTouchSustain(m, ps);
        for (let guard = 0; guard < 2; guard++) {
          if (!buyEngineBridgeUnit(m, ps, { reserve, role })) break;
          yield;
        }
        protectPrtsEnginePieces(m, ps, { role });
        protectPrtsBenchDiy(m, ps);
        if (shouldRunNaturalInfinite(m, ps)) {
          yield* naturalInfiniteSteps(m, ps, {
            maxActions: role === 'hyper' ? 200 : 120,
            reserve,
            takeOffers: () => prtsTakeOffers(m, ps),
            checkPaidRoll: useForesight
              ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 3, reserve })
              : null,
          });
        }
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          yield;
        }
        for (let guard = 0; guard < 2; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: true })) break;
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
      if (ps.isBot && !ps.autoplay) {
        equipPrtsItems(m, ps);
        return;
      }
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
        const isZeroTouchFinalAssault = opts.final
          && !m.wave
          && !m.isSolo
          && m.round === gd.bossRound
          && m.botRehearsal > 0
          && !hasTeamMedic(m, gd)
          && !!m.bossGroupOf?.(ps)?.wave
          && ps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
        if (isHiddenBoss || isZeroTouchFinalAssault) {
          return yield* prtsHiddenCoreArrangeSteps(m, ps, opts);
        }
        const isNormalCoopSustain = !m.isSolo
          && !!m.wave
          && m.round >= 4
          && m.round < gd.bossRound
          && (infectionTilesOf(m, ps).size > 0
            || (hasDuckLordLobby(m, gd) && m.round >= 5)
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

/**
 * Sustain-aware single-copy bench pruning: behaves identically to evobot's SELL_SINGLES when 1-Touch is active,
 * and spares `planProtected` plus the seat's best `0-Touch` team-sustain piece from R9 onward.
 */
export const PRTS_SELL_SINGLES = defineTactic({
  id: 'prts-sell-singles',
  describe: 'PRTS single-copy low-tier hand shedding preserving planProtected and 0-Touch team sustain',
  params: {
    fromRound: { type: 'int', min: 0, max: 14, default: 9 },
    maxTier: { type: 'int', min: 1, max: 5, default: 2 },
  },
  at: {
    sellJunk(ctx) {
      const r = ctx.next();
      const { match: m, player: ps, params: p } = ctx;
      if (m.round < p.fromRound) return r;
      const gd = gdOf(m, ps);
      const copies = new Map();
      for (const piece of ps.allChess()) {
        if (gd.isGolden(piece.id)) continue;
        const b = gd.baseIdOf(piece.id);
        copies.set(b, (copies.get(b) || 0) + 1);
      }
      const protectedSustainUid = bestZeroTouchSustainPiece(m, ps)?.uid ?? null;
      for (const piece of ps.hand) {
        if (!piece || piece.kind !== 'chess' || gd.isGolden(piece.id)) continue;
        if ((gd.tierOf(piece.id) || 0) > p.maxTier || (copies.get(gd.baseIdOf(piece.id)) || 0) >= 2) continue;
        if (planProtected(m, ps, piece) || piece.uid === protectedSustainUid) continue;
        tryAction(() => ps.sell(piece.uid));
      }
      return r;
    },
  },
});

export const PRTS_TACTICS = Object.freeze([
  PRTS_DIY,
  PRTS_DIY_T6,
  PRTS_DRAFT,
  PRTS_ENGINE,
  PRTS_SELL_SINGLES,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
]);

export const PRTS_BOT = defineProfile({
  id: 'prts',
  tactics: [
    PRTS_DRAFT,
    PRTS_DIY_T6,
    PRTS_ENGINE,
    { tactic: PLAN_ITEMS, params: { set: 'both', fromRound: 5, reserve: 9 } },
    PRTS_ITEMS,
    PRTS_PLACEMENT,
  ],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
