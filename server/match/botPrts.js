// server/match/botPrts.js — Native PRTS AI strategy (Kaneko's Bot Challenge): co-op Band/SP_DRAFT intelligence,
// Damazti Isomorph bridges, Doctor's Projection, natural infinite detection, the ShadowMatch prep planner and the
// boss-round DPS rehearsal.
//
// The `prts` profile is sealed (botTactics.js `base: 'none'`): no legacy code runs under it. Each decision point has
// exactly one PRTS owner function, and no PRTS tactic hands a point on (no ctx.next()). A seat the profile plays is
// played by PRTS whoever sits there: a bot, or a human seat handed to the AI (AI 托管) or left behind.
// Pure ESM (browser Worker safe): no Node imports, deterministic per seed, JSON state only on ps.botStrategyState.

import { defineProfile, defineTactic, PASS } from './botTactics.js';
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
  PRTS_DIY_ALL_SLOTS,
  PRTS_DIY_T5_SLOTS,
  PRTS_DIY_T6_SLOTS,
  prtsDiyPicksFor,
  prtsLevelUp,
  prtsRoleOf,
  prtsSecondList,
  prtsState,
  tryAction,
} from './botPrtsMacro.js';
import {
  bestZeroTouchSustainPiece,
  buildContext,
  naturalInfinitePass,
  prtsAfterTapeSteps,
  prtsChooseLineup,
  prtsFillBuySteps,
  prtsLeftoverSpend,
  prtsMainBuySteps,
  prtsMaybeFreeze,
  prtsPlanHold,
  prtsPrepPreamble,
  prtsSellBench,
  prtsSpendDown,
  prtsTakeOffers,
  protectInvestorMembers,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
} from './botPrtsEconomy.js';
import { shouldRunNaturalInfinite } from './botPrtsEngine.js';
import { planPrtsPrep, replayPrtsTapeSteps } from './botPrtsPlanner.js';
import {
  beginHook,
  endHook,
  firstThisRound,
  hookRecOf,
  noteHook,
  prtsTraceOf,
  pushPrtsTrace,
  rememberArrangeJob,
  takeArrangeJob,
  tracePiece,
} from './botPrtsTrace.js';
import {
  buyOneBossGearOrProjection,
  equipPrtsItemsFull,
  liquidateHiddenRoundDeadPieces,
  prtsBossItemHunt,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  prtsEffectivePolicy,
} from './botPrtsPolicy.js';
import {
  equipLastPrepByExactO,
  finishPrtsLastPrepBoardAndItems,
  freeLastPrepHandSlotByExactO,
  runPrtsLastPrepSearchSteps,
  runPrtsNonHyperLastPrepSteps,
} from './botPrtsLastPrep.js';
import { isLastPrep, recordPrtsRealPrepInputs } from './botPrtsValue.js';
import {
  deckCountingBonds,
  designatedPrtsRole,
  effectivePrtsRole,
} from './botPrtsRoles.js';
import {
  infectionTilesOf,
  prtsDefaultArrangeSteps,
  prtsFinishLayout,
  prtsHiddenCoreArrangeSteps,
  prtsLayoutRecord,
  prtsNormalSustainArrangeSteps,
} from './botPrtsPlacement.js';
import { foresightBestHiddenCoreTarget } from './botPrtsForesight.js';
import { prtsFreeHandSlot, prtsResolveTemp } from './botPrtsPrepEnd.js';
import { prtsPagerKeeps } from './botPrtsPager.js';
import { prtsEngineFollowThrough, prtsEngineSync } from './botPrtsRetrigger.js';
import { prtsBountyKillChance } from './botPrtsOdds.js';

export {
  bestZeroTouchSustainPiece,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
};

/**
 * The main buy pass's paid refresh cap of the sealed `prts` profile [src: server/match/botPrts.js before the split:
 * PRTS_ENGINE's legacy tunable MAX_REFRESHES 24, which set the same pass's cap].
 */
export const PRTS_MAX_REFRESHES = 24;

/** The first round the main buy pass asks the planner [src: server/match/botPrtsPlanner.js planPrtsPrep minRound 6]. */
const MIN_PLAN_ROUND = 6;

/**
 * The Hidden Core spend-down's refresh cap [src: server/match/botPrts.js before the split: PRTS_ENGINE.spendDown's
 * prtsBossItemHunt maxRefreshes 24].
 */
const HIDDEN_CORE_SPEND_REFRESHES = 24;

// ---- hook counters (botPrtsTrace.js): measurement only, nothing below runs differently while a trace is on ----

/**
 * Runs `fn`, the one PRTS owner of decision point `h`, and while a tool traces the match records the call as one
 * 'hook' entry: who 'prts', why `why` (a branch inside may rename it, traceWhy), the call's actions as PRTS's. An owner
 * that answered PASS sends the call to the sealed profile's bottom (botTactics.js sealedMiss): that entry reads
 * who 'legacy', why 'sealed miss'. Untraced, one falsy check.
 */
function ownHook(h, ctx, why, fn) {
  const rec = beginHook(ctx.match, ctx.player, h, { isProtected: planProtected });
  if (!rec) return fn();
  noteHook(rec, why);
  let result;
  try {
    result = fn();
  } finally {
    if (result === PASS) {
      rec.hooked = false;
      rec.why = 'sealed miss';
    }
    endHook(rec);
  }
  return result;
}

/** ownHook for a step-generator point: `steps` is the owner's generator. */
function* ownSteps(h, ctx, why, steps) {
  const rec = beginHook(ctx.match, ctx.player, h, { isProtected: planProtected });
  if (!rec) return yield* steps;
  noteHook(rec, why);
  let result;
  try {
    result = yield* steps;
  } finally {
    if (result === PASS) {
      rec.hooked = false;
      rec.why = 'sealed miss';
    }
    endHook(rec);
  }
  return result;
}

/** While tracing: names the branch of the owner that decided this call (the entry's `why`). */
function traceWhy(ctx, why) {
  const rec = hookRecOf(ctx.match, ctx.player);
  if (rec) noteHook(rec, why);
}

/** The pieces PRTS's prep-end sales never sell: this prep's protection (planProtected) and the Jessica seat's keeps. */
function prtsKeeps(m, ps, piece) {
  return planProtected(m, ps, piece) || prtsPagerKeeps(m, ps, piece);
}

/** The seat's effective role this prep under the tactic's stance parameter. */
function roleOf(ctx) {
  const { match: m, player: ps } = ctx;
  const stance = ctx.params?.stance ?? 'auto';
  return effectivePrtsRole(m, ps, { stance, rawRole: prtsState(ps).role || prtsRoleOf(m, ps, { stance }) });
}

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

function tracePlannerOutcome(m, ps, role, reserve, planned) {
  if (!m?.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  const lv = ps.shop?.level ?? 1;
  const scores = Array.isArray(planned?.scores) ? planned.scores : [];
  const sorted = scores.slice().sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
  const plannerTop = sorted.slice(0, 4).map((s) => ({
    label: `${s.id} (leaf:${Math.round(s.econScore ?? 0)} L1:${s.leaks ?? 0} L2:${s.r2Leaks ?? 0} R2L:${s.r2Layers ?? 0})`,
    score: Math.round(s.total ?? 0),
  }));
  const best = sorted.find((s) => s.id === planned?.bestId) || sorted[0] || null;
  const base = scores.find((s) => s.id === 'base') || null;
  const tapeLen = planned?.tape?.length || 0;
  let reason = tapeLen
    ? `Winning branch replays ${tapeLen} op(s).`
    : 'Keeping the base main pass (no alternative trajectory beat leak/economy margin).';
  if (best && base && best !== base) {
    reason = `${best.id} scored ${Math.round(best.total)} vs base ${Math.round(base.total)} (L1 leaks ${best.leaks} vs ${base.leaks}, R2 layers ${best.r2Layers} vs ${base.r2Layers}, R2 ${best.r2OpeningFunds}g vs ${base.r2OpeningFunds}g; ${tapeLen} ops).`;
  } else if (base) {
    reason = `Base scored ${Math.round(base.total)} (L1 leaks ${base.leaks}, R2 layers ${base.r2Layers}, R2 ${base.r2OpeningFunds}g); no alt beat margin.`;
  }
  emitPrtsTrace(m, ps, {
    stage: 'PLANNER',
    role,
    targetBond: st.focus || null,
    secondBond: st.second || null,
    secondBonds: prtsSecondList(st),
    engineMode: st.engineMode || 'none',
    econGate: `L${lv} · ${ps.funds}g (res ${reserve}g)`,
    goal: tapeLen ? `ShadowMatch -> ${planned.bestId} (${tapeLen} ops)` : 'ShadowMatch -> base',
    reason,
    plannerTop,
    plannerBranches: sorted.map((s) => ({
      id: s.id,
      econScore: Math.round(s.econScore ?? 0),
      leaks: s.leaks ?? 0,
      r2Leaks: s.r2Leaks ?? 0,
      r2Layers: s.r2Layers ?? 0,
      r2OpeningFunds: s.r2OpeningFunds ?? 0,
      total: Math.round(s.total ?? 0),
      leafDetail: s.leafDetail ?? null,
      r2LeafDetail: s.r2LeafDetail ?? null,
      totalParts: s.totalParts ?? null,
    })),
    plannerFunnel: planned?.funnel ?? null,
  });
}

/**
 * Hook counters: the planner's answer for one main buy pass of rounds 6 to the boss round: the winning branch
 * (`base` when no alternative beat the live main pass), the replayed ops, and each branch's total.
 */
function tracePlanChoice(m, ps, planned) {
  const trace = prtsTraceOf(m);
  if (!trace) return;
  const scores = Array.isArray(planned?.scores) ? planned.scores : [];
  const base = scores.find((s) => s.id === 'base') || null;
  const entry = {
    k: 'plan',
    r: m.round,
    s: ps.seat,
    best: planned ? planned.bestId : null,
    tape: planned?.tape?.length || 0,
    n: scores.length,
    c: scores.map((s) => [s.id, Math.round(s.total ?? 0)]),
  };
  const others = scores.filter((s) => s !== base).map((s) => s.total ?? 0);
  if (base && others.length) entry.alt = Math.round(Math.max(...others) - (base.total ?? 0));
  pushPrtsTrace(trace, entry);
}

/**
 * Hook counters: the focus and second bonds the seat plays this round (`second` the first, `seconds` all of them,
 * best first), once per seat and round. All come from the
 * seat's own round plan (botPrtsMacro.js buildPrtsRoundPlan, built by the prep preamble).
 */
function traceFocus(m, ps) {
  const trace = prtsTraceOf(m);
  if (!trace || !firstThisRound(ps, 'focus', m.round)) return;
  const st = prtsState(ps);
  const source = st.focus ? 'prts plan' : 'none';
  pushPrtsTrace(trace, {
    k: 'focus',
    r: m.round,
    s: ps.seat,
    focus: st.focus || null,
    second: st.second || null,
    seconds: prtsSecondList(st),
    source,
  });
}

// ---- opt-in lineup trace (botPrtsTrace.js): runs only while a tool sets m._prtsTrace ----

/** Opens the trace entry of a seat's final arrangement: the pieces it owns now; the branch fills in `path`. */
function startArrangeTrace(trace, m, ps) {
  const note = { k: 'arrange', r: m.round, s: ps.seat, path: 'default', owned: ps.allChess().map((p) => p.uid) };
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
 * (fork, the theater's brief, item 6) One LAYOUT note per traced arrangement with a rehearsal: the fielded candidate, its
 * kind, its outcome against the first candidate's, and the operators of it that face away from every lane the wave uses
 * (`layout.away`, flagged so the notes show it). Written after the layout stands; changes nothing.
 */
function traceLayoutNote(m, ps, layout) {
  const w = layout.cands.find((x) => x.i === layout.win) || null;
  const f = layout.cands.find((x) => x.i === 0) || null;
  const kind = layout.label?.k ?? 'other';
  const keys = (o) => (!o ? 'none' : o.stop != null ? `stopped at ${o.stop} leaks` : `leaks ${o.leaks} lost ${o.lost} gain ${o.gain}`);
  const tok = new Set(layout.tok || []);
  emitPrtsTrace(m, ps, {
    stage: 'LAYOUT',
    goal: `Layout ${layout.win + 1} of ${layout.n} (${kind}${layout.label?.st ? ` ${layout.label.st.join('+')}` : ''})`,
    reason: `${layout.beat} by ${layout.order || 'default'}: ${keys(w?.o)} vs first ${keys(f?.o)}; away `
      + `${layout.away.map((a) => `${a.u}@${a.t}:${a.d}`).join(' ') || 'none'}`,
    layout: {
      win: layout.win, n: layout.n, k: kind, st: layout.label?.st ?? null, beat: layout.beat, order: layout.order,
      w: w?.o ?? null, f: f?.o ?? null, moved: layout.chg.length,
      away: layout.away.map((a) => ({ ...a, id: layout.ids[a.u] ?? null, ...(tok.has(a.u) ? { tok: 1 } : {}) })),
    },
  });
}

/**
 * The board the seat takes into battle, compared with the PRTS chooser's last answer (if this prep's arrangement used
 * it), the rehearsal's pick and the pieces that arrived after the arrangement; then the PRTS lineup rule's answer on
 * exactly this board ('audit' entry), which changes nothing.
 */
function traceBattleBoard(trace, m, ps) {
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
    // (fork, the theater's brief) which candidates she tried, how each was expected to go and why the fielded one won
    // (botPrtsPlacement.js prtsLayoutRecord: labels and outcomes only, read after the job; nothing decides on it)
    let layout;
    try {
      layout = prtsLayoutRecord(m, ps, job);
    } catch {
      layout = null;
    }
    if (layout) {
      entry.rehearsal.layout = layout;
      traceLayoutNote(m, ps, layout);
    }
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
    entry.via = 'no PRTS lineup answer';
  }
  pushPrtsTrace(trace, entry);
  if (m.wave) prtsChooseLineup(m, ps, buildContext(m, ps), { traceAs: 'audit' });
}

// ---- the tactics ----

// Custom (自选) picks: the loadout of a seat is drawn from her one pool for the match and seat (botPrtsMacro.js
// prtsDiyPicksFor, playbook DR7); the tactics differ only in the slots they fill.

export const PRTS_DIY = defineTactic({
  id: 'prts-diy',
  describe: 'PRTS custom operators in all four slots, drawn from her pool per match and seat',
  diyPicks: () => prtsDiyPicksFor(null, 0, PRTS_DIY_ALL_SLOTS),
  diyPicksForSeat: (_params, seat, m) => prtsDiyPicksFor(m, seat, PRTS_DIY_ALL_SLOTS),
  tunables: () => ({ DIY_PIECE_BONUS: 24 }),
});

export const PRTS_DIY_T5 = defineTactic({
  id: 'prts-diy-t5',
  describe: 'PRTS custom operators in the two tier 5 slots only (zero Shop-L6 waste), drawn from her pool',
  diyPicks: () => prtsDiyPicksFor(null, 0, PRTS_DIY_T5_SLOTS),
  diyPicksForSeat: (_params, seat, m) => prtsDiyPicksFor(m, seat, PRTS_DIY_T5_SLOTS),
  tunables: () => ({ DIY_PIECE_BONUS: 16 }),
});

/**
 * The `prts` profile's custom operator picks: the two tier 6 slots, drawn from her pool per match and seat. No legacy
 * tunable (legacy's DIY_PIECE_BONUS is read only by legacy code, which no longer runs under the profile).
 */
export const PRTS_DIY_T6 = defineTactic({
  id: 'prts-diy-t6',
  describe: 'PRTS custom operators in the two tier 6 slots only (zero Shop-L5 dilution, free L5 merge rewards), drawn from her pool',
  diyPicks: () => prtsDiyPicksFor(null, 0, PRTS_DIY_T6_SLOTS),
  diyPicksForSeat: (_params, seat, m) => prtsDiyPicksFor(m, seat, PRTS_DIY_T6_SLOTS),
});

/** Owner of the draft points: the band and card picks and the bounty kill odds. */
export const PRTS_DRAFT = defineTactic({
  id: 'prts-draft',
  describe: 'PRTS co-op/solo Band and SP_DRAFT card selection, and its own bounty kill odds',
  at: {
    pickBand(ctx) {
      const { match: m, player: ps } = ctx;
      return ownHook('pickBand', ctx, 'draft', () => pickPrtsBand(m, ps) ?? gdOf(m, ps).defaultBandId);
    },
    pickCard(ctx) {
      const [cards, available] = ctx.args;
      return ownHook('pickCard', ctx, 'draft', () => pickPrtsCard(ctx.match, ctx.player, cards, available));
    },
    bountyKillChance(ctx) {
      const [card] = ctx.args;
      return ownHook('bountyKillChance', ctx, 'odds', () => prtsBountyKillChance(ctx.match, ctx.player, card));
    },
  },
});

/** Owner of the prep preamble and the economy points: offers, bench sale, both buy passes, level-ups, spending, freeze. */
export const PRTS_ECONOMY = defineTactic({
  id: 'prts-economy',
  describe: 'PRTS native prep preamble, offers, bench sale, buy passes, planner, leveling, spend-down and freeze',
  params: {
    foresight: { type: 'bool', default: true },
    stance: { type: 'choice', choices: ['auto', 'anchor', 'hyper', 'support'], default: 'auto' },
  },
  at: {
    prepPreamble(ctx) {
      const { match: m, player: ps } = ctx;
      return ownHook('prepPreamble', ctx, 'preamble', () => {
        if (isLastPrepCompleted(m, ps)) {
          traceWhy(ctx, 'lastPrepU2Done');
          return;
        }
        prtsPrepPreamble(m, ps, { stance: ctx.params?.stance ?? 'auto', foresight: ctx.params?.foresight !== false });
        // row 8d: the re-trigger engine's lock, then its free units (kept as merge progress or sold before the buys)
        prtsEngineSync(m, ps);
        const gdPre = gdOf(m, ps);
        // Step U3 Part A: on the last prep, leave the live start-of-prep board untouched until the judge compares it;
        // spending lines (and the non-hyper shadow copy running with _prtsBypassLastPrepJudge) run follow-through on copies.
        if (!isLastPrep(m, gdPre) || ps._prtsBypassLastPrepJudge) {
          runPrtsFollowThrough(m, ps);
        }
        traceFocus(m, ps);
      });
    },
    takeOffers(ctx) {
      const { match: m, player: ps } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        return ownHook('takeOffers', ctx, 'lastPrepU2Done', () => {
          protectPrtsBenchDiy(m, ps);
        });
      }
      return ownHook('takeOffers', ctx, ps.offers?.length ? 'offers' : 'no offers', () => {
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
        prtsTakeOffers(m, ps);
      });
    },
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      const gd = gdOf(m, ps);
      if (!ps._prtsBypassLastPrepJudge && (isLastPrep(m, gd) || isLastPrepCompleted(m, ps))) {
        return ownHook('sellJunk', ctx, 'lastPrep', () => {
          protectPrtsBenchDiy(m, ps);
        });
      }
      return ownHook('sellJunk', ctx, 'bench', () => prtsSellBench(m, ps, { role: roleOf(ctx) }));
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      const h = opts.fillOnly ? 'buyLoopSteps:fill' : 'buyLoopSteps:main';
      if (isLastPrepCompleted(m, ps)) {
        return yield* ownSteps(h, ctx, 'lastPrepU2Done', noSteps());
      }
      const gd = gdOf(m, ps);
      if (isLastPrep(m, gd)) {
        if (opts.fillOnly) {
          return yield* ownSteps(h, ctx, 'lastPrep:fill', (() => {
            protectPrtsBenchDiy(m, ps);
            return noSteps();
          })());
        }
        if (!ps._prtsBypassLastPrepJudge) {
          if (isHyperLastPrepCtx(ctx)) {
            return yield* ownSteps(h, ctx, 'lastPrepSearch', runPrtsLastPrepSearchSteps(m, ps, {
              runFollowThrough: runPrtsFollowThrough,
            }));
          }
          const role = roleOf(ctx);
          const useForesight = ctx.params?.foresight !== false;
          const steps = runPrtsNonHyperLastPrepSteps(m, ps, {
            role,
            useForesight,
            runLegacyPath: (sm, sps) => runNonHyperLegacyR15OnShadow(sm, sps),
          });
          return yield* ownSteps(h, ctx, 'lastPrepNonHyper', steps);
        }
      }
      const steps = opts.fillOnly
        ? prtsFillBuySteps(m, ps, { reserve: fundsReserveOf(m, ps), foresight: ctx.params?.foresight !== false })
        : prtsMainPassSteps(ctx, opts);
      return yield* ownSteps(h, ctx, opts.fillOnly ? 'fill' : 'main', steps);
    },
    levelUp(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      return ownHook(opts.spare ? 'levelUp:spare' : 'levelUp', ctx, 'level', () => {
        if (isLastPrepCompleted(m, ps)) {
          traceWhy(ctx, 'lastPrepU2Done');
          return;
        }
        // row 6o: a paid level-up leaves the funds the spending plan holds for its buys (the plan does not model it)
        const hold = ctx.params?.foresight !== false ? prtsPlanHold(m, ps, { foresight: true, levelUp: true }) : 0;
        prtsLevelUp(m, ps, { ...opts, role: roleOf(ctx), hold });
      });
    },
    *planSpendSteps(ctx) {
      // a no-op: PRTS's item buys (findBestPrtsShopItem in the buy loop and the spend-down) cover what legacy's plan
      // buys did
      return yield* ownSteps('planSpendSteps', ctx, 'none', noSteps());
    },
    spendDown(ctx) {
      const { match: m, player: ps } = ctx;
      return ownHook('spendDown', ctx, 'spend', () => {
        if (isLastPrepCompleted(m, ps)) {
          traceWhy(ctx, 'lastPrepU2Done');
          return;
        }
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
        const gd = gdOf(m, ps);
        if (isLastPrep(m, gd)) {
          if (ps._prtsBypassLastPrepJudge) {
            const role = roleOf(ctx);
            const useForesight = ctx.params?.foresight !== false;
            if (shouldRunNaturalInfinite(m, ps) && ps.funds >= 2) {
              const infGen = naturalInfinitePass(m, ps, {
                role,
                reserve: 0,
                useForesight,
                maxActions: 240,
                hold: null,
              });
              let guard = 0;
              while (guard++ < 240 && !infGen.next().done) {
                // Drain second infinite pass synchronously on shadow copy.
              }
            }
            prtsBossItemHunt(m, ps, {
              sellBench: false,
              maxRefreshes: HIDDEN_CORE_SPEND_REFRESHES,
              checkRefresh: null,
              takeOffers: () => prtsTakeOffers(m, ps),
            });
            traceWhy(ctx, 'hiddenCoreSpend');
            return;
          }
          if (isHyperLastPrepCtx(ctx)) {
            if (ps.funds >= 1) {
              const lpGen = runPrtsLastPrepSearchSteps(m, ps, { runFollowThrough: runPrtsFollowThrough });
              while (!lpGen.next().done) {
                // Drain exact last-prep search.
              }
            }
            traceWhy(ctx, 'lastPrepSearch');
            return;
          }
          const role = roleOf(ctx);
          const useForesight = ctx.params?.foresight !== false;
          const nhGen = runPrtsNonHyperLastPrepSteps(m, ps, {
            role,
            useForesight,
            runLegacyPath: (sm, sps) => runNonHyperLegacyR15OnShadow(sm, sps),
          });
          while (!nhGen.next().done) {
            // Drain non-hyper UV37 comparison.
          }
          traceWhy(ctx, 'lastPrepNonHyper');
          return;
        }
        prtsSpendDown(m, ps, { foresight: ctx.params?.foresight !== false });
      });
    },
    maybeFreeze(ctx) {
      const { match: m, player: ps } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        return ownHook('maybeFreeze', ctx, 'lastPrepU2Done', () => {});
      }
      return ownHook('maybeFreeze', ctx, 'freeze', () => prtsMaybeFreeze(m, ps));
    },
  },
});

/** Run engine follow-through on a seat (live normal prep, or a disposable shadow copy on last prep). */
function runPrtsFollowThrough(m, ps) {
  const follow = prtsEngineFollowThrough(m, ps, { isProtected: prtsKeeps });
  prtsState(ps).engineFollow = { round: m.round, kept: follow.kept, sold: follow.sold };
  return follow;
}

/** True when the current seat has already completed a judged last-prep plan on this round (Step U2 Part A). */
function isLastPrepCompleted(m, ps) {
  if (ps?._prtsBypassLastPrepJudge) return false;
  return !!(ps?._prtsLastPrepLog?.round === m?.round && ps._prtsLastPrepLog.completed);
}

/** True when the current seat is a Hyper battery on the match's final prep (Spec v2 Step 1). */
function isHyperLastPrepCtx(ctx) {
  const { match: m, player: ps } = ctx;
  if (ps?._prtsBypassLastPrepJudge) return false;
  const gd = gdOf(m, ps);
  return isLastPrep(m, gd)
    && prtsEffectivePolicy(m, ps, { rawRole: roleOf(ctx) }).plannerIsHyperBattery(m, ps);
}

/**
 * Step U3 Part F: run the non-hyper R15 Hidden Core path through the exact same `prepBegin` / `prepEnd`
 * hook sequence as live prep (`PRTS_BOT`), using `_prtsBypassLastPrepJudge` so the shadow copy never
 * re-enters the UV37 judge and never touches `bot.js`.
 */
export function runNonHyperLegacyR15OnShadow(sm, sps) {
  const bot = (typeof sm.botFor === 'function' ? sm.botFor(sps) : null) || PRTS_BOT;
  sps._prtsBypassLastPrepJudge = true;
  try {
    const beginGen = bot.prepBegin(sm, sps, { delegate: false, pooled: false });
    let step = beginGen.next();
    while (!step.done) {
      step = beginGen.next();
    }
    const job = step.value;
    if (job && typeof job.run === 'function') job.run();
    const endGen = bot.prepEnd(sm, sps, job);
    while (!endGen.next().done) {
      // Drain prepEnd synchronously on shadow copy.
    }
  } finally {
    delete sps._prtsBypassLastPrepJudge;
    sps.ready = false;
  }
}

/** No steps (the planSpendSteps owner). */
// eslint-disable-next-line require-yield
function* noSteps() {
  return undefined;
}

/**
 * The main buy pass: the Hidden Core's own hunt; from round 6 to the boss round the planner's winning tape, replayed
 * as recorded; otherwise the native main pass (prtsMainBuySteps, which the planner's `base` branch also runs).
 */
function* prtsMainPassSteps(ctx, opts) {
  const { match: m, player: ps } = ctx;
  const gd = gdOf(m, ps);
  const reserve = fundsReserveOf(m, ps);
  const useForesight = ctx.params?.foresight !== false;
  const role = roleOf(ctx);
  const maxRefreshes = Number.isInteger(opts.maxRefreshes) ? opts.maxRefreshes : PRTS_MAX_REFRESHES;
  if (m.onBotTrace && !m._botPrtsPlanning) {
    const st = prtsState(ps);
    const invL = ps.layers?.investShip || 0;
    const visiL = ps.layers?.visiShip || 0;
    emitPrtsTrace(m, ps, {
      stage: 'MACRO',
      role,
      targetBond: st.focus || null,
      secondBond: st.second || null,
      secondBonds: prtsSecondList(st),
      engineMode: st.engineMode || 'none',
      econGate: `L${ps.shop?.level ?? 1} · ${ps.funds}g (res ${reserve}g)`,
      goal: `R${m.round} ${role.toUpperCase()} stance`,
      reason: `LP ${ps.lp} · ${hasTeamMedic(m, gd) ? '1-Touch' : '0-Touch'} · Engine: ${st.engineMode || 'none'} (Inv ${invL}, Visi ${visiL})${st.second ? ` · Addon: ${prtsSecondList(st).join(', ')}` : ''}.`,
    });
  }

  if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
    if (isHyperLastPrepCtx(ctx)) {
      yield* runPrtsLastPrepSearchSteps(m, ps, { runFollowThrough: runPrtsFollowThrough });
      traceWhy(ctx, 'lastPrepSearch');
      return undefined;
    }
    liquidateHiddenRoundDeadPieces(m, ps);
    if (shouldRunNaturalInfinite(m, ps)) {
      useImmediateConsumables(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
      prtsTakeOffers(m, ps);
      yield* naturalInfinitePass(m, ps, {
        role,
        reserve: 0,
        useForesight,
        maxActions: 520,
        hold: null,
      });
    }
    traceWhy(ctx, 'hiddenCore');
    return yield* hiddenCoreBuySteps(m, ps, gd, { useForesight });
  }

  let why = !m.wave ? 'no wave' : (m.round < MIN_PLAN_ROUND ? 'r<6' : (m.round >= gd.bossRound ? 'boss round' : 'planner skipped'));
  if (m.wave && m.round >= MIN_PLAN_ROUND && m.round < gd.bossRound && !m._botPrtsPlanning) {
    const planned = planPrtsPrep(m, ps, { role, useForesight, maxRefreshes });
    if (planned) tracePlannerOutcome(m, ps, role, reserve, planned);
    tracePlanChoice(m, ps, planned);
    why = planned ? planned.bestId : 'no plan';
    if (planned?.tape?.length) {
      traceWhy(ctx, `tape:${planned.bestId}`);
      // the tape is replayed as recorded (the shadow branches ran the same Investor checks, so their buys are on it; a
      // buy between its steps would change the pool its later refreshes draw from); one check after it
      yield* replayPrtsTapeSteps(ps, planned.tape);
      yield* prtsAfterTapeSteps(m, ps, { role, reserve, useForesight });
      return undefined;
    }
  }
  traceWhy(ctx, why);
  return yield* prtsMainBuySteps(m, ps, { role, reserve, useForesight, maxRefreshes });
}

/** Owner of the equipItems point: every item of the seat (equipPrtsItemsFull). */
export const PRTS_ITEMS = defineTactic({
  id: 'prts-items',
  describe: 'PRTS item assignment: consumables, Damazti Isomorph bridges, Doctor Projection and every carrier',
  at: {
    equipItems(ctx) {
      const { match: m, player: ps } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        return ownHook('equipItems', ctx, 'lastPrepU2Done', () => {});
      }
      if (isHyperLastPrepCtx(ctx)) {
        return ownHook('equipItems', ctx, 'lastPrep', () => equipLastPrepByExactO(m, ps));
      }
      return ownHook('equipItems', ctx, 'items', () => equipPrtsItemsFull(m, ps));
    },
  },
});

/**
 * The arrangement's path: 'boss' (every boss round), 'sustain' (co-op waves from round 4 with infection tiles, or
 * without Touch holding a sustain piece), 'hyper' (the hyper printer rig) or 'default' (prtsDefaultArrangeSteps).
 */
function arrangePath(m, ps) {
  const gd = gdOf(m, ps);
  if (!m.wave && (m.round === gd.hiddenRound || m.round === gd.bossRound)) return 'boss';
  const infCount = infectionTilesOf(m, ps).size;
  const isNormalCoopSustain = !m.isSolo
    && !!m.wave
    && m.round >= 4
    && m.round < gd.bossRound
    && (infCount > 0
      || (!hasTeamMedic(m, gd)
        && ps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)))));
  if (isNormalCoopSustain) return 'sustain';
  const hasActiveHyperEngine = deckCountingBonds(gd).some((id) => !!ps.bonds?.[id]?.active);
  const isHyperNormalArrange = !m.isSolo
    && !!m.wave
    && m.round >= 7
    && m.round < gd.bossRound
    && prtsEffectivePolicy(m, ps, { rawRole: prtsRoleOf(m, ps) }).canUseHyperArrange(m, ps)
    && !hasDuckLordLobby(m, gd)
    && (ps.lp ?? 0) >= 12
    && hasActiveHyperEngine;
  return isHyperNormalArrange ? 'hyper' : 'default';
}

/** The optional replay Thought Bubble line of a final arrangement. */
function emitArrangeTrace(m, ps, path) {
  if (!m.onBotTrace || m._botPrtsPlanning) return;
  const st = prtsState(ps);
  const goals = {
    boss: 'Boss-round lineup rehearsal',
    sustain: 'Co-op sustain layout',
    hyper: 'Hyper rig & sustain layout',
    default: 'Standard exposure layout',
  };
  emitPrtsTrace(m, ps, {
    stage: 'PLACEMENT',
    role: st.role || 'anchor',
    targetBond: st.focus || null,
    goal: goals[path],
    reason: `Rehearsing PRTS placement candidates (cap ${m.botRehearsal} layouts).`,
  });
}

/** Owner of the placement points: the arrangement, the temp row, a free hand slot and the finishing tweaks. */
export const PRTS_PLACEMENT = defineTactic({
  id: 'prts-placement',
  describe: 'PRTS arrangement on every board (boss, sustain, hyper and default paths), temp row and hand slot',
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        protectPrtsBenchDiy(m, ps);
        return yield* ownSteps(opts.final ? 'arrangeSteps:final' : 'arrangeSteps', ctx, 'lastPrepU2Done', noSteps());
      }
      const trace = opts.final ? prtsTraceOf(m) : null;
      const note = trace ? startArrangeTrace(trace, m, ps) : null;
      // the arrangement's withdrawals honour planProtected: keep Investor members and custom tier 6 operators off the
      // sale
      protectInvestorMembers(m, ps);
      protectPrtsBenchDiy(m, ps);
      const path = arrangePath(m, ps);
      if (note) note.path = path;
      if (opts.final) emitArrangeTrace(m, ps, path);
      let steps;
      if (path === 'boss') steps = prtsHiddenCoreArrangeSteps(m, ps, opts);
      else if (path === 'default') steps = prtsDefaultArrangeSteps(m, ps, opts);
      else steps = prtsNormalSustainArrangeSteps(m, ps, opts);
      const job = yield* ownSteps(opts.final ? 'arrangeSteps:final' : 'arrangeSteps', ctx, path, steps);
      return keepArrangeJob(note, ps, job);
    },
    resolveTemp(ctx) {
      const { match: m, player: ps } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        return ownHook('resolveTemp', ctx, 'lastPrepU2Done', () => {
          protectPrtsBenchDiy(m, ps);
        });
      }
      return ownHook('resolveTemp', ctx, 'temp', () => {
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
        prtsResolveTemp(m, ps, { isProtected: prtsKeeps });
      });
    },
    freeHandSlot(ctx) {
      const { match: m, player: ps } = ctx;
      if (isLastPrepCompleted(m, ps)) {
        return ownHook('freeHandSlot', ctx, 'lastPrepU2Done', () => {});
      }
      if (isHyperLastPrepCtx(ctx)) {
        return ownHook('freeHandSlot', ctx, 'lastPrep', () => {
          freeLastPrepHandSlotByExactO(m, ps);
        });
      }
      return ownHook('freeHandSlot', ctx, 'hand', () => {
        prtsFreeHandSlot(m, ps, { isProtected: prtsKeeps });
      });
    },
    finishLayout(ctx) {
      const { match: m, player: ps } = ctx;
      ownHook('finishLayout', ctx, 'finish', () => {
        if (isLastPrepCompleted(m, ps)) {
          traceWhy(ctx, 'lastPrepU2Done');
          recordPrtsRealPrepInputs(m, ps);
          prtsState(ps).seen = ps.allChess().map((p) => p.uid);
          return;
        }
        const gd = gdOf(m, ps);
        const hyperLast = !ps._prtsBypassLastPrepJudge
          && isLastPrep(m, gd)
          && prtsEffectivePolicy(m, ps, { rawRole: prtsRoleOf(m, ps) }).plannerIsHyperBattery(m, ps);
        if (hyperLast) {
          finishPrtsLastPrepBoardAndItems(m, ps);
          if ((ps.temp || []).some(Boolean)) prtsResolveTemp(m, ps, { isProtected: prtsKeeps });
          if (freeSlot(ps.hand) < 0) freeLastPrepHandSlotByExactO(m, ps);
          recordPrtsRealPrepInputs(m, ps);
          prtsState(ps).seen = ps.allChess().map((p) => p.uid);
          return;
        }
        prtsFinishLayout(m, ps, { takeOffers: () => prtsTakeOffers(m, ps) });
        // playbook SP15: the funds the prep end would lose, spent once the layout stands (botPrtsEconomy.js
        // prtsLeftoverSpend); a merge it completes may put a reward in the temp row, which Ready refuses, so the temp
        // row and a hand slot are settled again as resolveTemp / freeHandSlot do
        protectInvestorMembers(m, ps);
        protectPrtsBenchDiy(m, ps);
        prtsLeftoverSpend(m, ps);
        if ((ps.temp || []).some(Boolean)) prtsResolveTemp(m, ps, { isProtected: prtsKeeps });
        if (freeSlot(ps.hand) < 0) prtsFreeHandSlot(m, ps, { isProtected: prtsKeeps });
        recordPrtsRealPrepInputs(m, ps);
        // the seen list: what the seat owns as its prep ends (botPrtsPrepEnd.js keepFresh reads it next prep)
        prtsState(ps).seen = ps.allChess().map((p) => p.uid);
      });
      const trace = prtsTraceOf(m);
      if (trace) traceBattleBoard(trace, m, ps);
    },
  },
});

export const PRTS_TACTICS = Object.freeze([
  PRTS_DIY,
  PRTS_DIY_T6,
  PRTS_DRAFT,
  PRTS_ECONOMY,
  PRTS_ITEMS,
  PRTS_PLACEMENT,
]);

/**
 * The `prts` strategy: a sealed profile (no legacy underneath, PRTS_MAX_REFRESHES paid refreshes in the main pass),
 * one PRTS owner per decision point.
 */
export const PRTS_BOT = defineProfile({
  id: 'prts',
  base: 'none',
  maxRefreshes: PRTS_MAX_REFRESHES,
  tactics: [
    PRTS_DRAFT,
    PRTS_DIY_T6,
    PRTS_ECONOMY,
    PRTS_ITEMS,
    PRTS_PLACEMENT,
  ],
});

export const PRTS_PROFILES = Object.freeze([PRTS_BOT]);
