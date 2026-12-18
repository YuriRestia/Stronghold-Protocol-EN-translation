// server/match/botPrts.js — Native PRTS AI strategy (Kaneko's Bot Challenge):
// layered atop evobot's proven high-merge chassis with co-op Band/SP_DRAFT intelligence,
// Damazti Isomorph bridges, Doctor's Projection, natural infinite detection, and R15 Hidden Core boss DPS rehearsal.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic } from './botTactics.js';
import { PLAN_ITEMS } from './botTacticsEvo.js';
import { planProtected } from './aiEconomy.js';
import { freeSlot } from './board.js';
import {
  emitPrtsTrace,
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
  prtsState,
  syncPrtsState,
  tryAction,
} from './botPrtsMacro.js';
import {
  bestZeroTouchSustainPiece,
  buildContext,
  buyInvestorMembersFirst,
  customKeepSteps,
  investorFirstSteps,
  prtsBuyLoopSteps,
  prtsChooseLineup,
  prtsInvestorSpendDown,
  prtsInvestorTradeLoop,
  prtsMaybeFreeze,
  prtsSellJunk,
  prtsSpendDown,
  prtsTakeOffers,
  protectInvestorMembers,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
  protectZeroTouchSustain,
} from './botPrtsEconomy.js';
import { planPrtsPrep, replayPrtsTapeSteps } from './botPrtsPlanner.js';
import {
  beginHook,
  endHook,
  firstThisRound,
  hookRecOf,
  meterNext,
  meterSteps,
  noteHook,
  ownBegin,
  ownEnd,
  prtsTraceOf,
  pushPrtsTrace,
  rememberArrangeJob,
  takeArrangeJob,
  tracePiece,
} from './botPrtsTrace.js';
import {
  buyNeededCoopHealer,
  buyOneBossGearOrProjection,
  buyPriorityMorphOrProjection,
  equipPrtsItems,
  prtsBossItemHunt,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  buyEngineBridgeUnit,
  ENGINE_BONDS,
  isHotInfinitePaidRoll,
  naturalInfiniteSteps,
  shouldRunNaturalInfinite,
} from './botPrtsEngine.js';
import {
  ASTGENNE_BASE,
  CIVILIGHT_BASE,
  designatedPrtsRole,
  DUSK_BASE,
  effectivePrtsRole,
  EXECUTOR_ALTER_BASE,
  HYPER_PRINTER_PRIORITY,
  INES_BASE,
  investorOfferPick,
  isBondBlockedSimple,
  isInfiniteViableSeed,
  isInvestorHyperSeat,
  MOUNTAIN_BASE,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
} from './botPrtsRoles.js';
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

export {
  bestZeroTouchSustainPiece,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
};

// ---- hook counters (botPrtsTrace.js): measurement only, nothing below runs differently while a trace is on ----

/**
 * A plain hook's chain, observed: one 'hook' entry per call while a tool traces the match. `hooked` is false for a
 * point no PRTS tactic handles.
 */
function observe(ctx, h, hooked = true) {
  const rec = beginHook(ctx.match, ctx.player, h, { isProtected: planProtected, hooked });
  if (!rec) return ctx.next(...ctx.args);
  try {
    return ctx.next(...ctx.args);
  } finally {
    endHook(rec);
  }
}

/** A step-generator hook's chain, observed. */
function* observeSteps(ctx, h) {
  const rec = beginHook(ctx.match, ctx.player, h, { isProtected: planProtected });
  if (!rec) return yield* ctx.next(...ctx.args);
  try {
    return yield* ctx.next(...ctx.args);
  } finally {
    endHook(rec);
  }
}

/** While tracing: names the branch of this PRTS tactic that decided the hook call (the entry's `why`). */
function traceWhy(ctx, why) {
  const rec = hookRecOf(ctx.match, ctx.player);
  if (rec) noteHook(rec, why);
}

/** `ctx.next(...)` of a plain hook; while tracing, counts what the rest of the chain does as the legacy part. */
function passDown(ctx, why) {
  const rec = hookRecOf(ctx.match, ctx.player);
  if (!rec) return ctx.next(...ctx.args);
  return meterNext(rec, why, () => ctx.next(...ctx.args));
}

/** `ctx.next()` of a step-generator hook, the same. */
function nextSteps(ctx, why) {
  const rec = hookRecOf(ctx.match, ctx.player);
  if (!rec) return ctx.next();
  return meterSteps(rec, why, ctx.next());
}

/**
 * Observer only, first in the PRTS profile: it passes every decision point down unchanged and, while a tool traces the
 * match, records one 'hook' entry per call of a PRTS bot seat (who decided, why, what the legacy part did). It adds no
 * behaviour; with no trace each point costs one falsy check.
 */
export const PRTS_TRACE = defineTactic({
  id: 'prts-trace',
  describe: 'Observer only: records which hook calls PRTS decides and which fall to legacy while a tool traces the match',
  at: {
    pickBand(ctx) {
      return observe(ctx, 'pickBand');
    },
    pickCard(ctx) {
      return observe(ctx, 'pickCard');
    },
    bountyKillChance(ctx) {
      return observe(ctx, 'bountyKillChance', false);
    },
    takeOffers(ctx) {
      return observe(ctx, 'takeOffers');
    },
    sellJunk(ctx) {
      return observe(ctx, 'sellJunk');
    },
    *buyLoopSteps(ctx) {
      return yield* observeSteps(ctx, ctx.args[0]?.fillOnly ? 'buyLoopSteps:fill' : 'buyLoopSteps:main');
    },
    levelUp(ctx) {
      return observe(ctx, ctx.args[0]?.spare ? 'levelUp:spare' : 'levelUp');
    },
    spendDown(ctx) {
      return observe(ctx, 'spendDown');
    },
    maybeFreeze(ctx) {
      return observe(ctx, 'maybeFreeze', false);
    },
    equipItems(ctx) {
      return observe(ctx, 'equipItems');
    },
    *arrangeSteps(ctx) {
      return yield* observeSteps(ctx, ctx.args[0]?.final ? 'arrangeSteps:final' : 'arrangeSteps');
    },
    finishLayout(ctx) {
      return observe(ctx, 'finishLayout');
    },
  },
});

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
      traceWhy(ctx, 'draft');
      return pickPrtsBand(ctx.match, ctx.player);
    },
    pickCard(ctx) {
      const [cards, available] = ctx.args;
      traceWhy(ctx, 'draft');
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
  const st = prtsState(ps);
  emitPrtsTrace(m, ps, {
    stage: 'BOSS_PREP',
    role: st.role || 'anchor',
    targetBond: st.focus || null,
    econGate: `L${ps.shop?.level ?? 1} · ${ps.funds}g`,
    goal: 'R15 Hidden Core prep',
    reason: 'Hunting merge completions, boss gear, and Doctor Projection before Hidden Core.',
  });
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

/**
 * The designated hyper seat assembling Investor: buys the members the shop shows that it does not own yet
 * (buyInvestorMembersFirst, making hand room when full), takes the offers they bring, and protects the members it
 * holds from this prep's sales.
 */
function* investorAssemblySteps(m, ps, reserve) {
  if (buyInvestorMembersFirst(m, ps, { reserve })) yield;
  protectInvestorMembers(m, ps);
}

function tracePlannerOutcome(m, ps, role, reserve, planned) {
  if (!m?.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  const lv = ps.shop?.level ?? 1;
  const scores = Array.isArray(planned?.scores) ? planned.scores : [];
  const sorted = scores.slice().sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
  const plannerTop = sorted.slice(0, 4).map((s) => ({
    label: `${s.id} (L1:${s.leaks ?? 0} L2:${s.r2Leaks ?? 0} R2L:${s.r2Layers ?? 0})`,
    score: Math.round(s.total ?? 0),
  }));
  const best = sorted.find((s) => s.id === planned?.bestId) || sorted[0] || null;
  const safe = scores.find((s) => s.id === 'legacy-safe') || null;
  const tapeLen = planned?.tape?.length || 0;
  let reason = tapeLen
    ? `Winning branch replays ${tapeLen} op(s).`
    : 'Keeping legacy-safe macro line (no alternative trajectory beat leak/economy margin).';
  if (best && safe && best !== safe) {
    reason = `${best.id} scored ${Math.round(best.total)} vs legacy-safe ${Math.round(safe.total)} (L1 leaks ${best.leaks} vs ${safe.leaks}, R2 layers ${best.r2Layers} vs ${safe.r2Layers}, R2 ${best.r2OpeningFunds}g vs ${safe.r2OpeningFunds}g; ${tapeLen} ops).`;
  } else if (safe) {
    reason = `Legacy-safe scored ${Math.round(safe.total)} (L1 leaks ${safe.leaks}, R2 layers ${safe.r2Layers}, R2 ${safe.r2OpeningFunds}g); no alt beat margin.`;
  }
  emitPrtsTrace(m, ps, {
    stage: 'PLANNER',
    role,
    targetBond: st.focus || null,
    secondBond: st.second || null,
    engineMode: st.engineMode || 'none',
    econGate: `L${lv} · ${ps.funds}g (res ${reserve}g)`,
    goal: tapeLen ? `ShadowMatch -> ${planned.bestId} (${tapeLen} ops)` : 'ShadowMatch -> legacy-safe',
    reason,
    plannerTop,
  });
}

/**
 * Hook counters: the planner's answer for one main buy pass of rounds 6 to the boss round: the winning branch
 * (`legacy-safe` when no alternative beat the baseline), the replayed ops, and each branch's total.
 */
function tracePlanChoice(m, ps, planned) {
  const trace = prtsTraceOf(m);
  if (!trace) return;
  const scores = Array.isArray(planned?.scores) ? planned.scores : [];
  const safe = scores.find((s) => s.id === 'legacy-safe') || null;
  const entry = {
    k: 'plan',
    r: m.round,
    s: ps.seat,
    best: planned ? planned.bestId : null,
    tape: planned?.tape?.length || 0,
    n: scores.length,
    c: scores.map((s) => [s.id, Math.round(s.total ?? 0)]),
  };
  const others = scores.filter((s) => s !== safe).map((s) => s.total ?? 0);
  if (safe && others.length) entry.alt = Math.round(Math.max(...others) - (safe.total ?? 0));
  pushPrtsTrace(trace, entry);
}

/**
 * Hook counters: the focus and second bond the seat plays this round and where the focus came from, once per seat and
 * round. syncPrtsState takes them from legacy's bondPlan (its cached answer is `ps._botFocus`, its memory
 * `ps._botFocusId`); the entry only reads those, so no native alternative is computed.
 */
function traceFocus(m, ps) {
  const trace = prtsTraceOf(m);
  if (!trace || !firstThisRound(ps, 'focus', m.round)) return;
  const st = prtsState(ps);
  let source = 'none';
  if (st.focus) {
    if (ps._botFocus?.focus === st.focus) source = 'legacy bondPlan';
    else if (ps._botFocusId === st.focus) source = 'legacy bondPlan memory';
    else source = 'kept previous';
  }
  pushPrtsTrace(trace, { k: 'focus', r: m.round, s: ps.seat, focus: st.focus || null, second: st.second || null, source });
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

// ---- opt-in lineup trace (botPrtsTrace.js): runs only while a tool sets m._prtsTrace ----

/** Opens the trace entry of a seat's final arrangement: the pieces it owns now; the branch fills in `path`. */
function startArrangeTrace(trace, m, ps) {
  const note = { k: 'arrange', r: m.round, s: ps.seat, path: 'legacy', owned: ps.allChess().map((p) => p.uid) };
  if (!ps.isBot || ps.autoplay) note.path = 'not a bot seat';
  pushPrtsTrace(trace, note);
  return note;
}

/** Keeps the final arrangement's rehearsal job for the battle-board entry while tracing; returns the job. */
function keepArrangeJob(note, ps, job) {
  if (note) rememberArrangeJob(ps, job);
  return job;
}

/** The index of the seat's last final-arrangement entry of this round, or -1. */
function lastArrangeIndex(trace, m, ps) {
  for (let j = trace.length - 1; j >= 0; j--) {
    const e = trace[j];
    if (e.k === 'arrange' && e.s === ps.seat && e.r === m.round) return j;
  }
  return -1;
}

/** The last 'lineup' answer of the PRTS chooser for this seat after its final arrangement began, or null. */
function lastLineupAnswer(trace, m, ps, from) {
  for (let j = trace.length - 1; j > from; j--) {
    const e = trace[j];
    if (e.k === 'promote' && e.s === ps.seat && e.r === m.round && e.call === 'lineup') return e;
  }
  return null;
}

/**
 * The board the seat takes into battle, compared with the PRTS chooser's last answer (if this prep's arrangement used
 * it), the rehearsal's pick and the pieces that arrived after the arrangement; then the PRTS lineup rule's answer on
 * exactly this board ('audit' entry), which changes nothing.
 */
function traceBattleBoard(trace, m, ps) {
  if (!ps.isBot || ps.autoplay) return;
  const from = lastArrangeIndex(trace, m, ps);
  const arrange = from >= 0 ? trace[from] : null;
  const chooser = from >= 0 ? lastLineupAnswer(trace, m, ps, from) : null;
  const job = takeArrangeJob(ps);
  const deployed = [...ps.board.values()].filter((p) => p?.kind === 'chess');
  const onBoard = new Set(deployed.map((p) => p.uid));
  const bench = ps.allChess().filter((p) => !onBoard.has(p.uid));
  const owned = new Set(arrange?.owned || []);
  const entry = {
    k: 'final',
    r: m.round,
    s: ps.seat,
    path: arrange?.path ?? null,
    designated: designatedPrtsRole(m, ps),
    role: effectivePrtsRole(m, ps, { rawRole: prtsState(ps).role }),
    band: ps.bandId ?? null,
    lv: ps.shop?.level ?? null,
    lp: ps.lp ?? null,
    deployed: deployed.map(tracePiece),
    bench: bench.map(tracePiece),
    late: arrange ? bench.filter((p) => !owned.has(p.uid)).map((p) => p.uid) : [],
  };
  if (job) {
    const best = job.best || null;
    entry.rehearsal = {
      done: !!job.done,
      pick: Array.isArray(job.plans) ? job.plans.indexOf(best) : null,
      alt: !!best?.lineup,
      swaps: best?.swaps ?? null,
    };
  }
  if (chooser) {
    const chosen = new Set(chooser.out);
    entry.chooser = chooser.out;
    entry.added = deployed.filter((p) => !chosen.has(p.uid)).map((p) => p.uid);
    entry.removed = chooser.out.filter((uid) => !onBoard.has(uid));
    if (entry.added.length || entry.removed.length) {
      if (entry.rehearsal?.alt) entry.via = 'rehearsal alternative lineup';
      else if (!entry.removed.length) entry.via = 'free slot filled after the lineup';
      else entry.via = 'changed after the lineup';
    }
  } else if (arrange) {
    entry.via = arrange.path === 'legacy' ? 'legacy lineup chooser' : 'no PRTS lineup answer';
  }
  pushPrtsTrace(trace, entry);
  if (m.wave) prtsChooseLineup(m, ps, buildContext(m, ps), { traceAs: 'audit' });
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
    takeOffers(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        protectInvestorMembers(m, ps);
        // the prep's first sale can be an offer pick making hand room: the custom tier 6 operators are kept from here
        protectPrtsBenchDiy(m, ps);
      }
      if (ps.isBot && !ps.autoplay && ps.offers?.length) {
        const gd = gdOf(m, ps);
        const stance = ctx.params?.stance ?? 'auto';
        const effRole = effectivePrtsRole(m, ps, { stance, rawRole: prtsRoleOf(m, ps, { stance }) });
        // assembling Investor (by the designated role, also when LP demotes the seat): an offer holding a member the
        // seat does not own yet goes to prtsTakeOffers, which picks it (a full hand sells its weakest unprotected
        // piece first)
        if (ps.offers.some((offer) => investorOfferPick(m, ps, offer) >= 0)) {
          traceWhy(ctx, 'investorOffer');
          prtsTakeOffers(m, ps);
          return;
        }
        if (effRole === 'hyper' && m.round < gd.bossRound && freeSlot(ps.hand) >= 0) {
          const offer = ps.offers[0];
          const visiL = ps.layers?.visiShip || 0;
          const invL = ps.layers?.investShip || 0;
          const investBlocked = isBondBlockedSimple(m, gd, 'investShip');
          const visiBlocked = isBondBlockedSimple(m, gd, 'visiShip');
          const ownedBases = new Set(ps.allChess().map((p) => gd.baseIdOf(p.id)));
          const swire304Count = ps.allChess().filter((p) => gd.baseIdOf(p.id) === SWIRE_ALTER_BASE).length;
          const has501 = ownedBases.has(EXECUTOR_ALTER_BASE);
          const hasPrinter = HYPER_PRINTER_PRIORITY.some((b) => ownedBases.has(b));
          const yanBlocked = isBondBlockedSimple(m, gd, 'yanShip');
          const convReady = !!ps.bonds?.investShip?.active || !!ps.bonds?.visiShip?.active || swire304Count >= 2;
          const wantsHyperOffer = (offer?.slots || []).some((sl) => {
            if (!sl || sl.sold || sl.kind !== 'chess') return false;
            const base = gd.baseIdOf(sl.id);
            const bonds = gd.chess(sl.id)?.bonds || [];
            if (!visiBlocked && visiL < 150 && base === EXECUTOR_ALTER_BASE) return true;
            if (m.round <= 11 && (!investBlocked || !yanBlocked) && base === SWIRE_ALTER_BASE && swire304Count < 4) {
              return true;
            }
            if (!investBlocked && !ps.bonds?.investShip?.active && bonds.includes('investShip') && !ownedBases.has(base)) {
              return true;
            }
            if (!investBlocked && ps.bonds?.investShip?.active && invL < 100 && base === MOUNTAIN_BASE && !ownedBases.has(base)) {
              return true;
            }
            if (m.round >= 8 && convReady && !ownedBases.has(base) && (base === ASTGENNE_BASE || base === DUSK_BASE)) {
              return true;
            }
            if (!visiBlocked && visiL < 150 && base === INES_BASE && !ownedBases.has(base)) return true;
            if (!visiBlocked && visiL < 150 && base === CIVILIGHT_BASE && has501 && !ownedBases.has(base)) return true;
            return base === SARIA_BASE && hasPrinter && !ownedBases.has(base);
          });
          if (wantsHyperOffer) {
            traceWhy(ctx, 'hyperOffer');
            prtsTakeOffers(m, ps);
            return;
          }
        }
      }
      return passDown(ctx, ps.offers?.length ? 'fallthrough' : 'no offers');
    },
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const useForesight = ctx.params?.foresight !== false;
        const stance = ctx.params?.stance ?? 'auto';
        const role = effectivePrtsRole(m, ps, { stance, rawRole: prtsRoleOf(m, ps, { stance }) });
        syncPrtsState(m, ps, { stance, foresight: useForesight });
        traceFocus(m, ps);
        useImmediateConsumables(m, ps);
        protectZeroTouchSustain(m, ps);
        protectPrtsBenchDiy(m, ps);
        protectPrtsEnginePieces(m, ps, { role, force: false });
      }
      return passDown(ctx, 'protect');
    },
    levelUp(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (ps.isBot && !ps.autoplay) {
        const stance = ctx.params?.stance ?? 'auto';
        const role = effectivePrtsRole(m, ps, { stance, rawRole: prtsRoleOf(m, ps, { stance }) });
        // the Investor hyper seat levels on the human curve (and within its cap) from level 1, not only from 5
        if ((ps.shop?.level ?? 1) >= 5 || isInvestorHyperSeat(m, ps, role)) {
          traceWhy(ctx, (ps.shop?.level ?? 1) >= 5 ? 'level>=5' : 'hyperSeat');
          prtsLevelUp(m, ps, { ...opts, role });
          return;
        }
      }
      return passDown(ctx, 'level<5');
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (ps.isBot && !ps.autoplay) {
        // assembling Investor on the hyper seat comes first in the prep, before the fill pass spends the funds
        yield* investorAssemblySteps(m, ps, fundsReserveOf(m, ps));
      }
      if (ps.isBot && !ps.autoplay && !opts.fillOnly) {
        const gd = gdOf(m, ps);
        const reserve = fundsReserveOf(m, ps);
        const useForesight = ctx.params?.foresight !== false;
        const stance = ctx.params?.stance ?? 'auto';
        const role = effectivePrtsRole(m, ps, { stance, rawRole: prtsRoleOf(m, ps, { stance }) });
        syncPrtsState(m, ps, { stance, foresight: useForesight });
        if (m.onBotTrace && !m._botPrtsPlanning) {
          const st = prtsState(ps);
          const invL = ps.layers?.investShip || 0;
          const visiL = ps.layers?.visiShip || 0;
          emitPrtsTrace(m, ps, {
            stage: 'MACRO',
            role,
            targetBond: st.focus || null,
            secondBond: st.second || null,
            engineMode: st.engineMode || 'none',
            econGate: `L${ps.shop?.level ?? 1} · ${ps.funds}g (res ${reserve}g)`,
            goal: `R${m.round} ${role.toUpperCase()} stance`,
            reason: `LP ${ps.lp} · ${hasTeamMedic(m, gd) ? '1-Touch' : '0-Touch'} · Engine: ${st.engineMode || 'none'} (Inv ${invL}, Visi ${visiL})${st.second ? ` · Addon: ${st.second}` : ''}.`,
          });
        }

        if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
          traceWhy(ctx, 'hiddenCore');
          yield* hiddenCoreBuySteps(m, ps, gd, { useForesight });
          return;
        }

        const minPlanRound = 6;
        // the branch that sends the pass to legacy's buy loop (the entry's `why`)
        let mainWhy = !m.wave ? 'no wave' : (m.round < minPlanRound ? 'r<6' : (m.round >= gd.bossRound ? 'boss round' : 'planner skipped'));
        if (m.wave && m.round >= minPlanRound && m.round < gd.bossRound && !m._botPrtsPlanning) {
          const planned = planPrtsPrep(m, ps, { role, useForesight });
          if (planned) tracePlannerOutcome(m, ps, role, reserve, planned);
          tracePlanChoice(m, ps, planned);
          mainWhy = planned ? planned.bestId : 'no plan';
          if (planned?.tape?.length) {
            traceWhy(ctx, `tape:${planned.bestId}`);
            // the tape is replayed as recorded (the shadow branches ran the same Investor checks, so their buys are
            // on it; a buy between its steps would change the pool its later refreshes draw from); one check after it
            yield* replayPrtsTapeSteps(ps, planned.tape);
            prtsTakeOffers(m, ps);
            buyInvestorMembersFirst(m, ps, { reserve });
            protectZeroTouchSustain(m, ps);
            protectPrtsEnginePieces(m, ps, { role, force: false });
            protectPrtsBenchDiy(m, ps);
            if (useForesight && ps.funds >= reserve + 4) {
              const maxDepth = role === 'hyper' ? 4 : (role === 'anchor' ? 3 : 2);
              const maxSnipes = role === 'support' ? 1 : 2;
              traceForesightSnipe(m, ps, role, reserve, maxDepth, maxSnipes);
              yield* investorFirstSteps(m, ps, foresightSnipeSteps(m, ps, {
                reserve,
                role,
                maxDepth,
                maxSnipes,
              }), { reserve });
            }
            return;
          }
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
        protectPrtsEnginePieces(m, ps, { role, force: false });
        protectPrtsBenchDiy(m, ps);
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          emitPrtsTrace(m, ps, {
            stage: 'FORESIGHT',
            role,
            targetBond: prtsState(ps).focus || null,
            goal: 'Foresight Shop L6 push',
            reason: `Upgraded to L${ps.shop?.level} because lookahead found high-value Tier-6/engine hits.`,
          });
          yield;
        }
        const infCheckPaid = (mm, pp) => isHotInfinitePaidRoll(mm, pp, {
          fallback: (m2, p2) => foresightHasCycleHit(m2, p2, { maxDepth: 3, reserve }),
        });
        if (shouldRunNaturalInfinite(m, ps)) {
          const maxActions = role === 'hyper' ? 600 : 180;
          traceInfiniteRun(m, ps, role, reserve, maxActions);
          yield* investorFirstSteps(m, ps, naturalInfiniteSteps(m, ps, {
            maxActions,
            reserve,
            takeOffers: () => prtsTakeOffers(m, ps),
            checkPaidRoll: useForesight ? infCheckPaid : null,
          }), { reserve });
        }
        if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6 })) yield;
        for (let guard = 0; guard < 3; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: false })) break;
          yield;
        }
        // the legacy buy loop refreshes and buys without an Investor check of its own, and sells for hand room
        // knowing only planProtected (customKeepSteps)
        const res = yield* investorFirstSteps(m, ps, customKeepSteps(m, ps, nextSteps(ctx, mainWhy)), { reserve });
        yield* investorAssemblySteps(m, ps, reserve);
        if (role === 'hyper' && (ps.shop?.level ?? 1) >= 5 && m.round < gd.bossRound) {
          prtsLevelUp(m, ps, { role, spare: true });
        }
        for (let guard = 0; guard < 2; guard++) {
          if (!buyNeededCoopHealer(m, ps, { reserve })) break;
          yield;
        }
        protectZeroTouchSustain(m, ps);
        for (let guard = 0; guard < 2; guard++) {
          if (!buyEngineBridgeUnit(m, ps, { reserve, role })) break;
          yield;
        }
        protectPrtsEnginePieces(m, ps, { role, force: false });
        protectPrtsBenchDiy(m, ps);
        if (shouldRunNaturalInfinite(m, ps)) {
          const maxActions = role === 'hyper' ? 420 : 120;
          traceInfiniteRun(m, ps, role, reserve, maxActions);
          yield* investorFirstSteps(m, ps, naturalInfiniteSteps(m, ps, {
            maxActions,
            reserve,
            takeOffers: () => prtsTakeOffers(m, ps),
            checkPaidRoll: useForesight ? infCheckPaid : null,
          }), { reserve });
        }
        if (useForesight && foresightSmartLevelSix(m, ps, { reserve, role })) {
          emitPrtsTrace(m, ps, {
            stage: 'FORESIGHT',
            role,
            targetBond: prtsState(ps).focus || null,
            goal: 'Foresight Shop L6 push',
            reason: `Upgraded to L${ps.shop?.level} because lookahead found high-value Tier-6/engine hits.`,
          });
          yield;
        }
        for (let guard = 0; guard < 2; guard++) {
          if (!buyPriorityMorphOrProjection(m, ps, { spareOnly: true })) break;
          yield;
        }
        if (useForesight && ps.funds >= reserve + 4) {
          const maxDepth = role === 'hyper' ? 4 : (role === 'anchor' ? 3 : 2);
          const maxSnipes = role === 'support' ? 1 : 2;
          traceForesightSnipe(m, ps, role, reserve, maxDepth, maxSnipes);
          yield* investorFirstSteps(m, ps, foresightSnipeSteps(m, ps, {
            reserve,
            role,
            maxDepth,
            maxSnipes,
          }), { reserve });
        }
        if (m.round === gd.bossRound && ps.funds >= 2 + reserve) {
          if (prtsInvestorTradeLoop(m, ps, { maxSteps: 6, postBuy: true })) yield;
        }
        return res;
      }
      // the fill pass (legacy's buy loop) gets the same Investor check after each of its refreshes and purchases
      if (ps.isBot && !ps.autoplay) {
        const fillSteps = customKeepSteps(m, ps, nextSteps(ctx, 'fill'));
        return yield* investorFirstSteps(m, ps, fillSteps, { reserve: fundsReserveOf(m, ps) });
      }
      return yield* ctx.next();
    },
    spendDown(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) {
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
        const gd = gdOf(m, ps);
        if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
          const st = prtsState(ps);
          emitPrtsTrace(m, ps, {
            stage: 'BOSS_PREP',
            role: st.role || 'anchor',
            targetBond: st.focus || null,
            econGate: `L${ps.shop?.level ?? 1} · ${ps.funds}g`,
            goal: 'R15 Hidden Core spend-down',
            reason: 'Rolling remaining shop gold for boss-round gear and carry items.',
          });
          traceWhy(ctx, 'hiddenCore');
          prtsBossItemHunt(m, ps, { sellBench: false, maxRefreshes: 24, checkRefresh: null });
          return;
        }
        // the designated hyper seat assembling Investor: legacy's spend-down rule with the Investor check before
        // each refresh (legacy's own refreshes would discard a member they show)
        if (prtsInvestorSpendDown(m, ps)) {
          traceWhy(ctx, 'investorSpend');
          return;
        }
      }
      return passDown(ctx, 'fallthrough');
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
      return passDown(ctx, 'gear first');
    },
  },
});

export const PRTS_PLACEMENT = defineTactic({
  id: 'prts-placement',
  describe: 'PRTS R15 Hidden Core multi-lineup boss rehearsal and R15 boss item hunt',
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      const trace = opts.final ? prtsTraceOf(m) : null;
      const note = trace ? startArrangeTrace(trace, m, ps) : null;
      // the hook counters' `why` when the arrangement falls to legacy's
      let legacyWhy = 'legacy';
      if (ps.isBot && !ps.autoplay) {
        // the arrangement's withdrawals (legacy's included) honour planProtected: keep Investor members off the sale,
        // and the custom tier 6 operators (the Final Assault's bench sale after the layout honours it too)
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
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
        const isGunBossFinalAssault = opts.final
          && !m.wave
          && !m.isSolo
          && m.round === gd.bossRound
          && m.botRehearsal > 0
          && m.bossId === 'boss_2'
          && !!m.bossGroupOf?.(ps)?.wave;
        if (isHiddenBoss || isZeroTouchFinalAssault || isGunBossFinalAssault) {
          if (m.onBotTrace && !m._botPrtsPlanning) {
            const st = prtsState(ps);
            const trigger = isHiddenBoss ? 'Hidden Core' : (isGunBossFinalAssault ? 'Gun Boss (boss_2)' : '0-Touch Final Assault');
            emitPrtsTrace(m, ps, {
              stage: 'PLACEMENT',
              role: st.role || 'anchor',
              targetBond: st.focus || null,
              goal: `${trigger} boss rehearsal`,
              reason: `Running multi-lineup boss rehearsal (${m.botRehearsal} layouts) on final boss wave.`,
            });
          }
          if (note) note.path = 'boss';
          traceWhy(ctx, 'boss');
          return keepArrangeJob(note, ps, yield* prtsHiddenCoreArrangeSteps(m, ps, opts));
        }
        const infCount = infectionTilesOf(m, ps).size;
        const isNormalCoopSustain = !m.isSolo
          && !!m.wave
          && m.round >= 4
          && m.round < gd.bossRound
          && (infCount > 0
            || (!hasTeamMedic(m, gd)
              && ps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))));
        const effRole = effectivePrtsRole(m, ps, { rawRole: prtsRoleOf(m, ps) });
        const hasActiveHyperEngine = !!ps.bonds?.investShip?.active
          || !!ps.bonds?.visiShip?.active
          || !!ps.bonds?.miraShip?.active;
        const isHyperNormalArrange = !m.isSolo
          && !!m.wave
          && m.round >= 7
          && m.round < gd.bossRound
          && effRole === 'hyper'
          && isInfiniteViableSeed(m, ps)
          && !hasDuckLordLobby(m, gd)
          && (ps.lp ?? 0) >= 18
          && hasActiveHyperEngine;
        if (isNormalCoopSustain || isHyperNormalArrange) {
          if (opts.final && m.onBotTrace && !m._botPrtsPlanning) {
            const st = prtsState(ps);
            const reasons = [];
            if (infCount > 0) reasons.push(`${infCount} infection tile(s)`);
            if (!hasTeamMedic(m, gd)) reasons.push('0-Touch sustain check');
            if (isHyperNormalArrange) reasons.push('Hyper printer rig');
            emitPrtsTrace(m, ps, {
              stage: 'PLACEMENT',
              role: effRole,
              targetBond: st.focus || null,
              goal: isHyperNormalArrange ? 'Hyper rig & sustain layout' : 'Co-op sustain layout',
              reason: `Rehearsing custom placement candidates (${reasons.join(', ')}; cap ${m.botRehearsal} layouts).`,
            });
          }
          if (note) note.path = isNormalCoopSustain ? 'sustain' : 'hyper';
          traceWhy(ctx, isNormalCoopSustain ? 'sustain' : 'hyper');
          return keepArrangeJob(note, ps, yield* prtsNormalSustainArrangeSteps(m, ps, opts));
        }
        if (opts.final && m.onBotTrace && !m._botPrtsPlanning) {
          const st = prtsState(ps);
          emitPrtsTrace(m, ps, {
            stage: 'PLACEMENT',
            role: effRole,
            targetBond: st.focus || null,
            goal: 'Standard exposure layout',
            reason: `Using exposure-model placement & finishing facing/tile tweaks (${m.botRehearsal} layouts).`,
          });
        }
        if (m.isSolo) legacyWhy = 'solo';
        else if (!m.wave) legacyWhy = 'boss round';
        else legacyWhy = m.round < 4 ? 'r<4' : (hasTeamMedic(m, gd) ? '1-touch' : '0-touch');
      }
      return keepArrangeJob(note, ps, yield* nextSteps(ctx, legacyWhy));
    },
    finishLayout(ctx) {
      prtsFinishLayout(ctx.match, ctx.player);
      const r = passDown(ctx, 'finish');
      const trace = prtsTraceOf(ctx.match);
      if (trace) traceBattleBoard(trace, ctx.match, ctx.player);
      return r;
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
      // while tracing: these sales are PRTS's own, not part of the legacy stretch they run inside
      const own = ownBegin(hookRecOf(m, ps), ps);
      // planProtected below then also covers the hyper seat's Investor members
      protectInvestorMembers(m, ps);
      const gd = gdOf(m, ps);
      const copies = new Map();
      const baseCounts = new Map();
      for (const piece of ps.allChess()) {
        const b = gd.baseIdOf(piece.id);
        baseCounts.set(b, (baseCounts.get(b) || 0) + 1);
        if (!gd.isGolden(piece.id)) copies.set(b, (copies.get(b) || 0) + 1);
      }
      const protectedSustainUid = bestZeroTouchSustainPiece(m, ps)?.uid ?? null;
      for (const piece of ps.hand) {
        if (!piece || piece.kind !== 'chess' || gd.isGolden(piece.id)) continue;
        const base = gd.baseIdOf(piece.id);
        if ((gd.tierOf(piece.id) || 0) > p.maxTier || (copies.get(base) || 0) >= 2) continue;
        if (planProtected(m, ps, piece) || piece.uid === protectedSustainUid) continue;
        const uniqueBase = (baseCounts.get(base) || 0) <= 1;
        const dropsActiveEngine = uniqueBase && (gd.chess(piece.id)?.bonds || []).some((b) => {
          if (!ENGINE_BONDS.includes(b) || !ps.bonds?.[b]?.active) return false;
          const th = gd.bond(b)?.thresholds?.[0] ?? 1;
          return (ps.bonds[b].count ?? 0) <= th;
        });
        if (dropsActiveEngine) continue;
        if (tryAction(() => ps.sell(piece.uid))) {
          baseCounts.set(base, Math.max(0, (baseCounts.get(base) || 1) - 1));
        }
      }
      ownEnd(own);
      return r;
    },
  },
});

export const PRTS_TACTICS = Object.freeze([
  PRTS_TRACE,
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
    PRTS_TRACE,
    PRTS_DRAFT,
    PRTS_DIY_T6,
    PRTS_ENGINE,
    { tactic: PRTS_SELL_SINGLES, params: { fromRound: 9, maxTier: 2 } },
    { tactic: PLAN_ITEMS, params: { set: 'both', fromRound: 5, reserve: 9 } },
    PRTS_ITEMS,
    PRTS_PLACEMENT,
  ],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
