// server/match/botPrtsPlanner.js — Deterministic ShadowMatch beam-search prep planner for PRTS:
// clones the live Match seat onto an isolated ShadowMatch with bit-exact PRNGs, evaluates
// divergent macro prep trajectories (base, engine-cycle, refresh-hunt-engine, level-first,
// merge-tempo) through real onPrepEnd + combat simulation verification, and replays only
// survival-verified winning tapes onto the live seat. The `base` branch is the live main pass itself
// (botPrtsEconomy.js prtsMainBuySteps), so an alternative replaces exactly what the seat would do without a tape.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import {
  LAYOUT_PARAMS,
  planLayoutSteps,
  runSteps,
} from './bot.js';
import { countFree, freeSlot, parseKey } from './board.js';
import { pieceBonds } from './bondsMeta.js';
import { decode, encode, MATCH_FIELDS } from './botWorld.js';
import { ShadowMatch } from './shadowMatch.js';
import { EffectDispatcher } from './effectsMeta.js';
import { PlayerState } from './PlayerState.js';
import { SharedItemPool, SharedPool } from './pool.js';
import { diyGameData, DiyStock } from './player/diy.js';
import { QUICK_CLEAR, quickClear, rehearsalCap, rehearsalLeaks } from '../sim/rehearsal.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { buildNormalWave } from './waves.js';
import { prtsLossExempt, prtsOperatorsLost } from './botPrtsKnockouts.js';
import { converterTargetBonds, prtsNoteBattleGains, traitsOf } from './botPrtsTraits.js';
import { battleStackRoomWorthFarming, measuredPrtsPrepInputs } from './botPrtsValue.js';
import {
  fundsReserveOf,
  gdOf,
  hasTeamMedic,
  isTeamSustainRec,
  prtsMergesNow,
  prtsStabilizeHold,
  prtsState,
  syncPrtsState,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import {
  analyzeChessGarrisons,
  buyInvestorMembersFirst,
  investorFirstSteps,
  makePrtsHandRoom,
  prtsBuyLoopSteps,
  prtsChooseLineup,
  prtsInvestorTradeLoop,
  prtsMainBuySteps,
  prtsNativeSellJunk,
  prtsNoteBleed,
  prtsPlanAllowsRefresh,
  prtsPlanHold,
  prtsPlanHoldFn,
  prtsPrepPreamble,
  prtsTakeOffers,
  protectPrtsEnginePieces,
} from './botPrtsEconomy.js';
import { nnueScoreBoard } from './botPrtsNnue.js';
import {
  buyInfiniteCycleItem,
  buyNeededCoopHealer,
  buyPriorityMorphOrProjection,
  equipPrtsItemsFull,
  useImmediateConsumables,
  withMimicryProbe,
} from './botPrtsItems.js';
import {
  ENGINE_BONDS,
  engineOpportunity,
  isHotInfinitePaidRoll,
  naturalInfiniteSteps,
  shouldRunNaturalInfinite,
} from './botPrtsEngine.js';
import { foresightHasCycleHit, foresightSmartLevelSix } from './botPrtsForesight.js';
import { prtsCombatWeights, prtsJudgeOrder, prtsLpPenalty } from './botPrtsJudge.js';
import { prtsPublishLeakForecast } from './botPrtsLeakSignal.js';
import { applyHyperMultiplierRig, evalPrtsPrepEndExact, infectionTilesOf } from './botPrtsPlacement.js';
import { inheritPrtsProbe } from './botPrtsProbe.js';
import { frontOf } from '../sim/dir.js';
import { prtsDesignatedPolicy, prtsPolicyForRole } from './botPrtsPolicy.js';
import {
  ASTGENNE_BASE,
  CIVILIGHT_BASE,
  DUSK_BASE,
  effectivePrtsRole,
  EXECUTOR_ALTER_BASE,
  hasActiveEngineBond,
  hasUnlockedEngine,
  HYPER_UNLOCKED_MIN_LP,
  HYPER_WARM_MIN_LP,
  INES_BASE,
  INVESTOR_BOND,
  isBondBlockedSimple,
  MIRA_BOND,
  MOUNTAIN_BASE,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
  VISI_BOND,
} from './botPrtsRoles.js';

const TAPED_OPS = Object.freeze([
  'buy',
  'sell',
  'refresh',
  'levelUp',
  'pickReward',
  'pickChoice',
  'equip',
  'unequip',
  'useArt',
  'destroy',
  'freeze',
]);

const LIVE_TIME_BUDGET_MS = 2500;

function drainGen(gen, maxYields = 200) {
  if (!gen || typeof gen.next !== 'function') return;
  for (let i = 0; i < maxYields; i++) {
    const step = gen.next();
    if (!step || step.done) return step?.value;
  }
}

const PLAN_SKIP_SEAT_KEYS = new Set(['m', 'gd', '_deployMap', '_botRangeRecs', '_prtsLastPrepLog']);
const FAST_FORK_SKIP_SEAT_KEYS = new Set([...PLAN_SKIP_SEAT_KEYS, '_diyRecords', 'diy']);

function encodeSeatForPlan(ps) {
  const out = {};
  for (const k of Object.keys(ps)) {
    if (PLAN_SKIP_SEAT_KEYS.has(k)) continue;
    if (typeof ps[k] === 'function') continue;
    out[k] = encode(ps[k], `seat.${k}`);
  }
  return out;
}

function buildPlanSnapshot(m, ps) {
  const match = {};
  for (const k of MATCH_FIELDS) {
    if (m[k] !== undefined && typeof m[k] !== 'function') {
      match[k] = encode(m[k], `plan.${k}`);
    }
  }

  const stratMap = new Map();
  const strategies = {};
  for (const p of m.order) {
    const bot = m.botFor(p);
    if (bot?.id) {
      strategies[p.seat] = bot.id;
      stratMap.set(bot.id, bot);
    }
  }

  const world = {
    v: 1,
    seat: ps.seat,
    task: {
      id: 'prts-plan',
      attempt: 0,
      seeds: { shop: 1, meta: 1, bots: 1 },
      uidBase: m.uidSeq,
      count: m.botRehearsal ?? 0,
    },
    now: m.sched?.now ? m.sched.now() : 0,
    soloUnlimited: m.opts?.soloUnlimited === true,
    strategies,
    match,
    pool: [...m.pool.entries].map(([id, e]) => [id, e.cap, e.left, e.tier]),
    itemDebt: [...m.itemPool.debt],
    seats: m.order.map(encodeSeatForPlan),
  };

  const env = {
    data: m.data,
    gd: m.gd,
    ds: m.ds,
    registry: m.registry,
    BattleClass: m.BattleClass,
    strategyOf: (id) => stratMap.get(id) ?? m.botFor(ps),
  };

  return { world, env };
}

function instantiateShadow(snapshot, m, ps, { isolateProbe = false } = {}) {
  const sm = new ShadowMatch(snapshot.world, snapshot.env);
  sm.rngShop = m.rngShop.clone();
  sm.rngMeta = m.rngMeta.clone();
  sm.rngBots = m.rngBots.clone();
  sm.uidSeq = m.uidSeq;
  sm._botPrtsPlanning = true;
  // the buy probes' budget, memo and timed flag hold across the copies of one prep (botPrtsProbe.js, row 6p2)
  inheritPrtsProbe(m, sm, { isolate: isolateProbe });
  return { sm, sps: sm.order[ps.seat] };
}

/**
 * Clone the live match and seat into an isolated `ShadowMatch` with bit-exact PRNGs and `uidSeq`.
 * Never reads fields outside `MATCH_FIELDS` / `ShadowMatch` so strict `misses` checks stay clean.
 */
export function cloneShadowForPlan(m, ps) {
  return instantiateShadow(buildPlanSnapshot(m, ps), m, ps);
}

function fastCloneValue(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = fastCloneValue(v[i]);
    return out;
  }
  if (v instanceof Map) {
    const out = new Map();
    for (const [k, val] of v.entries()) out.set(fastCloneValue(k), fastCloneValue(val));
    return out;
  }
  if (v instanceof Set) {
    const out = new Set();
    for (const val of v.values()) out.add(fastCloneValue(val));
    return out;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) {
    const out = proto === null ? Object.create(null) : {};
    for (const k of Object.keys(v)) out[k] = fastCloneValue(v[k]);
    return out;
  }
  if (v instanceof DiyStock || v.entries instanceof Map) {
    const stock = new DiyStock();
    stock.entries = fastCloneValue(v.entries);
    return stock;
  }
  return decode(encode(v, 'fork'), { stock: () => new DiyStock() });
}

function fastCloneSeat(ps, nm) {
  const cps = Object.create(PlayerState.prototype);
  for (const k of Object.keys(ps)) {
    if (FAST_FORK_SKIP_SEAT_KEYS.has(k)) continue;
    const val = ps[k];
    if (typeof val === 'function') continue;
    cps[k] = fastCloneValue(val);
  }
  cps.m = nm;
  cps._diyRecords = ps._diyRecords;
  cps.diy = ps.diy;
  cps.gd = ps.gd || (cps._diyRecords?.size ? diyGameData(nm.gd, cps._diyRecords) : nm.gd);
  cps._deployMap = null;
  return cps;
}

const noopSilent = () => undefined;

/**
 * Fast bit-exact single-seat shadow fork (zero 4-seat encode/decode serialization).
 * Clones only the active seat, SharedPool counts, SharedItemPool debt, and RNG streams.
 * Teammate objects remain shared read-only references (never mutated).
 */
export function forkShadow(m, ps) {
  const nm = Object.create(ShadowMatch.prototype);
  if (m instanceof ShadowMatch) {
    nm.world = m.world;
    for (const k of MATCH_FIELDS) {
      if (m[k] !== undefined && typeof m[k] !== 'function') nm[k] = m[k];
    }
    nm.opts = m.opts;
    nm.strategies = m.strategies;
    nm.strategyOf = m.strategyOf;
    nm.botRehearsal = m.botRehearsal;
    nm.sched = m.sched;
    nm.log = m.log;
    nm.stage = m.stage;
  } else {
    for (const k of MATCH_FIELDS) {
      if (m[k] !== undefined && typeof m[k] !== 'function') nm[k] = m[k];
    }
    const stratMap = new Map();
    const strategies = {};
    for (const p of m.order) {
      const bot = m.botFor(p);
      if (bot?.id) {
        strategies[p.seat] = bot.id;
        stratMap.set(bot.id, bot);
      }
    }
    nm.opts = { soloUnlimited: m.opts?.soloUnlimited === true };
    nm.strategies = strategies;
    nm.strategyOf = (id) => stratMap.get(id) ?? m.botFor(ps);
    nm.botRehearsal = m.botRehearsal ?? 0;
    const nowVal = m.sched?.now ? m.sched.now() : 0;
    nm.sched = { now: () => nowVal, instant: false, virtual: true };
    nm.log = {};
    nm.stage = m.stage ?? (nm.stageId ? m.gd.stage(nm.stageId) : null);
  }

  nm.data = m.data;
  nm.gd = m.gd;
  nm.ds = m.ds;
  nm.registry = m.registry;
  nm.BattleClass = m.BattleClass;
  nm.rngShop = m.rngShop.clone();
  nm.rngMeta = m.rngMeta.clone();
  nm.rngBots = m.rngBots.clone();
  nm.uidSeq = m.uidSeq;
  nm.botRehearsalDelegate = false;
  nm.simPool = null;
  nm.candidatePool = null;
  nm.externalAI = null;
  nm.fields = [];
  nm.test = false;
  nm.ended = false;
  nm.disposed = false;
  nm.errors = [];
  nm.errorCount = 0;
  nm.later = noopSilent;
  nm._privDirty = new Set();
  nm._botPrtsPlanning = true;
  nm.dispatcher = new EffectDispatcher(nm, m.registry);

  const pool = Object.create(SharedPool.prototype);
  pool.gd = m.pool.gd;
  pool.banned = m.pool.banned;
  pool.entries = new Map();
  for (const [id, e] of m.pool.entries) {
    pool.entries.set(id, { cap: e.cap, left: e.left, tier: e.tier });
  }
  nm.pool = pool;

  const ip = Object.create(SharedItemPool.prototype);
  ip.gd = m.itemPool.gd;
  ip.scale = m.itemPool.scale;
  ip.players = () => nm.order;
  ip.debt = new Map(m.itemPool.debt);
  nm.itemPool = ip;

  const sps = fastCloneSeat(ps, nm);
  nm.order = m.order.map((p) => (p.seat === ps.seat ? sps : p));
  nm.players = new Map(nm.order.map((p) => [p.playerId, p]));
  inheritPrtsProbe(m, nm, { isolate: false });
  return { sm: nm, sps };
}

function attachTapeRecorder(sps) {
  const tape = [];
  let recording = true;
  for (const op of TAPED_OPS) {
    const orig = sps[op];
    if (typeof orig !== 'function') continue;
    sps[op] = (...args) => {
      const res = orig.apply(sps, args);
      if (recording && res?.ok) tape.push({ op, args: args.slice() });
      return res;
    };
  }
  return {
    tape,
    stopRecording() {
      recording = false;
    },
  };
}

/**
 * Replay a validated ShadowMatch economy move tape onto the live `PlayerState` seat.
 */
export function* replayPrtsTapeSteps(ps, tape) {
  if (!ps || !Array.isArray(tape) || !tape.length) return;
  for (let i = 0; i < tape.length; i++) {
    const step = tape[i];
    if (!step || typeof ps[step.op] !== 'function') continue;
    if (i > 0) yield;
    tryAction(() => ps[step.op](...(step.args || [])));
  }
}

/**
 * drainGen for a shadow seat's prep generator, with the designated hyper seat's missing Investor members bought after
 * every step (investorFirstSteps), as the live hooks do, so the recorded tape holds those buys.
 */
function drainSeat(sm, sps, gen, maxYields = 200, { isHyperBattery = false } = {}) {
  const cap = isHyperBattery && !!sps?.bonds?.[INVESTOR_BOND]?.active
    ? Math.max(maxYields, 400)
    : maxYields;
  return drainGen(investorFirstSteps(sm, sps, gen, { reserve: fundsReserveOf(sm, sps) }), cap);
}

/**
 * The planner's `base` branch: the live main pass itself (prtsMainBuySteps, the same options), drained to its end on
 * the shadow seat, so the branch takes exactly the actions the live seat takes when no alternative tape wins.
 * @returns the main pass's result
 */
export function runPrtsBaseBranch(sm, sps, { role = 'anchor', reserve = 0, useForesight = true, maxRefreshes = 24 } = {}) {
  const steps = prtsMainBuySteps(sm, sps, { role, reserve, useForesight, maxRefreshes });
  // loop-cap: the main pass's own guards and its buy loop's pass limit bound the generator
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

function buyFlexibleEngineBridge(sm, sps, reserve, { aggressive = false } = {}) {
  const gd = gdOf(sm, sps);
  const minLp = hasUnlockedEngine(sm, sps, gd) ? HYPER_UNLOCKED_MIN_LP : (aggressive ? 12 : 14);
  if ((sps.lp ?? 0) < minLp || freeSlot(sps.hand) < 0) return false;
  const opp = engineOpportunity(sm, sps);
  if (!opp.hasInvest && !(opp.hasVisi && opp.hasMira)) return false;

  const ownedBases = new Set();
  const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
  let ex501Count = 0;
  let swire304Count = 0;
  let hasPrinter = false;
  for (const p of sps.allChess()) {
    const base = gd.baseIdOf(p.id);
    if (base === EXECUTOR_ALTER_BASE && !gd.isGolden(p.id)) ex501Count++;
    if (base === SWIRE_ALTER_BASE) swire304Count++;
    if (base === MOUNTAIN_BASE || base === INES_BASE || base === DUSK_BASE || base === ASTGENNE_BASE) {
      hasPrinter = true;
    }
    if (ownedBases.has(base)) continue;
    ownedBases.add(base);
    for (const b of gd.chess(p.id)?.bonds || []) {
      if (ownedByBond.has(b)) ownedByBond.set(b, ownedByBond.get(b) + 1);
    }
  }

  const investActive = !!sps.bonds?.[INVESTOR_BOND]?.active;
  const visiActive = !!sps.bonds?.[VISI_BOND]?.active;
  const miraActive = !!sps.bonds?.[MIRA_BOND]?.active;
  const invL = sps.layers?.[INVESTOR_BOND] || 0;
  const wantSwireBank = sm.round <= 11
    && (opp.hasInvest || !isBondBlockedSimple(sm, gd, 'yanShip'))
    && swire304Count < 4;
  const wantDusk = sm.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlockedSimple(sm, gd, 'yanShip') || !isBondBlockedSimple(sm, gd, 'arcaneShip'))
    && !ownedBases.has(DUSK_BASE);
  const wantAstgenne = sm.round >= 8
    && (investActive || visiActive || swire304Count >= 2)
    && (!isBondBlockedSimple(sm, gd, 'arcaneShip') || !isBondBlockedSimple(sm, gd, 'skillfulShip'))
    && !ownedBases.has(ASTGENNE_BASE);

  let bestIdx = -1;
  let bestScore = 0;
  (sps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    const base = gd.baseIdOf(slot.id);
    // row 6e: a pair held for a higher shop level is no merge buy (prtsHoldMerge)
    const merges = prtsMergesNow(sm, sps, slot.id);
    const visiFarm = battleStackRoomWorthFarming(sm, sps, gd, VISI_BOND);
    const isExtra501 = base === EXECUTOR_ALTER_BASE && opp.hasVisi && visiFarm.worth && (ex501Count < 2 || merges);
    const isSwireExtra = base === SWIRE_ALTER_BASE && wantSwireBank;
    if (ownedBases.has(base) && !merges && !isExtra501 && !isSwireExtra) return;
    const price = sps.priceOf(slot);
    if (price > sps.funds - reserve) return;
    const rec = gd.chess(slot.id);
    const bonds = rec?.bonds || [];
    const completesAnyEngine = bonds.some((b) => {
      if (!ENGINE_BONDS.includes(b) || sps.bonds?.[b]?.active) return false;
      const th = gd.bond(b)?.thresholds?.[0] ?? 2;
      return (ownedByBond.get(b) || 0) >= th - 1;
    });
    if (!merges && !completesAnyEngine && !isExtra501 && !aggressive && countFree(sps.hand) < 2) return;

    let sc = 0;
    if (isSwireExtra) sc += (merges || completesAnyEngine) ? 140 : 118;
    if (opp.hasInvest && bonds.includes(INVESTOR_BOND) && !investActive) sc += 135;
    if (opp.hasInvest && investActive && invL < 100 && base === MOUNTAIN_BASE) sc += 130;
    if (base === ASTGENNE_BASE && wantAstgenne) sc += 132;
    if (base === DUSK_BASE && wantDusk) sc += 122;
    if (opp.hasVisi && visiFarm.worth && base === EXECUTOR_ALTER_BASE && (!ownedBases.has(base) || isExtra501)) {
      sc += ex501Count === 0 ? (visiFarm.urgent ? 135 : 95) : (visiFarm.urgent ? 110 : 80);
    }
    if (opp.hasVisi && visiFarm.worth && base === CIVILIGHT_BASE && ex501Count >= 1 && !ownedBases.has(base)) {
      sc += visiFarm.urgent ? 115 : 85;
    }
    if (opp.hasVisi && visiFarm.urgent && base === INES_BASE && !ownedBases.has(base)) sc += 110;
    if (base === SARIA_BASE && hasPrinter && !ownedBases.has(base) && sm.round >= 7) sc += 105;
    if (opp.hasVisi && bonds.includes(VISI_BOND) && !visiActive) sc += 95;
    if (opp.hasMira && bonds.includes(MIRA_BOND) && !miraActive && sm.round >= 6) sc += 80;
    if ((investActive || visiActive) && (base === 'chess_char_5_21_a' || base === INES_BASE)) {
      sc += 85;
    }
    if (sc <= 0) return;
    if (!hasTeamMedic(sm, gd) && (base === 'chess_char_2_02_a' || base === 'chess_char_4_26_a'
      || base === 'chess_char_5_04_a' || base === 'chess_char_4_15_a' || base === 'chess_char_5_23_a')) {
      sc += 28;
    }
    if (completesAnyEngine) sc += 45;
    if (merges) sc += 40;
    sc -= price * 3;
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = idx;
    }
  });

  if (bestIdx < 0 || !tryAction(() => sps.buy(bestIdx))) return false;
  prtsTakeOffers(sm, sps);
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  return true;
}

// Row 6o: a branch's purchases before its buy loop leave the funds the shadow seat's spending plan holds (prtsPlanHoldFn:
// `hold(idx)` for the paths that buy a named slot, `held()` for those that take a number), and its refreshes outside
// the plan throw away none of the plan's buys (prtsPlanAllowsRefresh). The branches stay alternatives the planner
// compares; none of them spends before the plan has seen the shops.
function branchHold(sm, sps, reserve, foresight = null, { relaxForEngine = false } = {}) {
  if (relaxForEngine) {
    return {
      hold: null,
      held: () => reserve,
      runLimits: () => ({
        reserve,
        floor: 0,
        mayRefresh: null,
      }),
    };
  }
  const hold = prtsPlanHoldFn(sm, sps, { foresight });
  return {
    hold,
    held: () => (hold ? Math.max(reserve, hold()) : reserve),
    // a natural infinite run's limits (botPrtsEngine.js naturalInfiniteSteps `floor`, `mayRefresh`)
    runLimits: () => ({
      reserve,
      floor: hold ? hold() : 0,
      mayRefresh: hold ? () => prtsPlanAllowsRefresh(sm, sps, { foresight: true }) : null,
    }),
  };
}

function runEngineCycleBranch(sm, sps, { reserve, useForesight, isHyperBattery = false }) {
  const relaxForEngine = isHyperBattery && prtsDesignatedPolicy(sm, sps).relaxesPlanHoldForEngine(sm, sps);
  const { hold, held, runLimits } = branchHold(sm, sps, reserve, useForesight, { relaxForEngine });
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  buyNeededCoopHealer(sm, sps, { reserve, hold });
  for (let guard = 0; guard < 3; guard++) {
    if (!buyFlexibleEngineBridge(sm, sps, held())) break;
  }
  if (shouldRunNaturalInfinite(sm, sps)) {
    const runReserve = held();
    drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
      maxActions: 480,
      ...runLimits(),
      takeOffers: () => prtsTakeOffers(sm, sps),
      freeHandRoom: () => makePrtsHandRoom(sm, sps),
      checkPaidRoll: useForesight
        ? (mm, pp) => isHotInfinitePaidRoll(mm, pp, {
          fallback: (m2, p2) => foresightHasCycleHit(m2, p2, { maxDepth: 3, reserve: runReserve }),
        })
        : null,
    }), 560, { isHyperBattery });
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 6, hold });
  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 420, { isHyperBattery });
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: false, hold })) break;
  }
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true, hold })) break;
  }
}

function runRefreshHuntEngineBranch(sm, sps, { reserve, useForesight, isHyperBattery = false }) {
  const gd = gdOf(sm, sps);
  const focus = prtsState(sps).focus ?? null;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;
  const relaxForEngine = isHyperBattery && prtsDesignatedPolicy(sm, sps).relaxesPlanHoldForEngine(sm, sps);
  const { hold, held, runLimits } = branchHold(sm, sps, reserve, useForesight, { relaxForEngine });

  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  buyNeededCoopHealer(sm, sps, { reserve, hold });

  for (let roll = 0; roll < 6; roll++) {
    buyInvestorMembersFirst(sm, sps, { reserve, hold });
    for (let guard = 0; guard < 3; guard++) {
      if (!buyFlexibleEngineBridge(sm, sps, held())) break;
    }
    buyPriorityMorphOrProjection(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps), spareOnly: false, hold });

    for (let step = 0; step < 3 && freeSlot(sps.hand) >= 0; step++) {
      let bestIdx = -1;
      let bestScore = 0;
      const huntReserve = held();
      (sps.shop?.slots || []).forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = sps.priceOf(slot);
        if (price > sps.funds - huntReserve) return;
        const rec = gd.chess(slot.id);
        if (!rec) return;
        const econ = analyzeChessGarrisons(sm, sps, rec, focus, null);
        const merges = prtsMergesNow(sm, sps, slot.id);
        // row 6e: the held pair's third copy would merge on arrival
        if (!merges && sps.completesChessMerge?.(slot.id)) return;
        const inFocus = !!focus && (rec.bonds || []).includes(focus);
        let sc = (merges ? 90 : 0) + econ.gainMorph * 35 + econ.gainLayersActive * 1.5
          + (econ.isGainCountEngine ? 22 : 0) + (econ.isRefreshEngine ? 18 : 0)
          + (inFocus && (sps.allChess().length < sps.deployCap || merges) && focusTop > 0 ? 18 : 0)
          - price * 2;
        if (!merges && !inFocus && econ.gainMorph === 0 && econ.recurringEngine === 0) sc = 0;
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = idx;
        }
      });
      if (bestIdx < 0 || !tryAction(() => sps.buy(bestIdx))) break;
      prtsTakeOffers(sm, sps);
      useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
    }

    if (shouldRunNaturalInfinite(sm, sps)) {
      const runReserve = held();
      drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
        maxActions: 240,
        ...runLimits(),
        takeOffers: () => prtsTakeOffers(sm, sps),
        freeHandRoom: () => makePrtsHandRoom(sm, sps),
        checkPaidRoll: useForesight
          ? (mm, pp) => isHotInfinitePaidRoll(mm, pp, {
            fallback: (m2, p2) => foresightHasCycleHit(m2, p2, { maxDepth: 2, reserve: runReserve }),
          })
          : null,
      }), 320, { isHyperBattery });
    }

    buyInvestorMembersFirst(sm, sps, { reserve, hold });
    const cost = sps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (!relaxForEngine && !prtsPlanAllowsRefresh(sm, sps, { foresight: useForesight })) break;
    if (sps.funds < cost + reserve + 3 || !tryAction(() => sps.refresh())) break;
  }

  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 20 }), 360, { isHyperBattery });
}

function runLevelFirstBranch(sm, sps, { reserve, role, isHyperBattery = false }) {
  const relaxForEngine = isHyperBattery && prtsDesignatedPolicy(sm, sps).relaxesPlanHoldForEngine(sm, sps);
  const { hold, runLimits } = branchHold(sm, sps, reserve, null, { relaxForEngine });
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  // the branch's level-up comes first, from the funds the plan does not hold (the plan does not model level-ups)
  const upgrade = Math.max(0, sps.shop?.upgradePrice || 0);
  if (prtsPolicyForRole(role).isLevelUpAllowed(sm, sps, { forPlannerBranch: true, reserve })
    && (upgrade === 0 || !hold || sps.funds - upgrade >= prtsPlanHold(sm, sps, { foresight: true, levelUp: true }))) {
    tryAction(() => sps.levelUp());
  }
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
      maxActions: isHyperBattery ? 420 : 180,
      ...runLimits(),
      takeOffers: () => prtsTakeOffers(sm, sps),
      freeHandRoom: () => makePrtsHandRoom(sm, sps),
      checkPaidRoll: null,
    }), isHyperBattery ? 520 : 260, { isHyperBattery });
  }
  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 400, { isHyperBattery });
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: false, hold });
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: true, hold });
}

function runMergeTempoBranch(sm, sps, { reserve }) {
  const { hold, runLimits } = branchHold(sm, sps, reserve);
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  const gd = gdOf(sm, sps);
  const ownsSustain = sps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
  if (!ownsSustain) {
    buyNeededCoopHealer(sm, sps, { reserve, hold });
  }
  if (sm.round >= 8 && countFree(sps.hand) <= 2) {
    prtsNativeSellJunk(sm, sps, { role: 'anchor', maxSingleTier: 2, singleFromRound: 8 });
  }
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
      maxActions: 160,
      ...runLimits(),
      takeOffers: () => prtsTakeOffers(sm, sps),
      freeHandRoom: () => makePrtsHandRoom(sm, sps),
      checkPaidRoll: null,
    }), 240);
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 6, hold });
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: false, hold })) break;
  }
  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 420);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true, hold })) break;
  }
}

function runSpinBeforeL6Branch(sm, sps, { reserve, role = 'hyper', useForesight = true, isHyperBattery = true }) {
  const gd = gdOf(sm, sps);
  const relaxForEngine = isHyperBattery && prtsDesignatedPolicy(sm, sps).relaxesPlanHoldForEngine(sm, sps);
  const { hold, runLimits } = branchHold(sm, sps, reserve, null, { relaxForEngine });
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  if (!sm.isSolo && !hasTeamMedic(sm, gd) && sm.round >= 5) {
    const ownsSustain = sps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
    if (!ownsSustain) buyNeededCoopHealer(sm, sps, { reserve, hold });
  }
  drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
    maxActions: isHyperBattery ? 460 : 220,
    ...runLimits(),
    allowLevelUp: false,
    buyCycleItem: (opts) => buyInfiniteCycleItem(sm, sps, opts),
    takeOffers: () => prtsTakeOffers(sm, sps),
    freeHandRoom: () => makePrtsHandRoom(sm, sps),
    checkPaidRoll: null,
  }), isHyperBattery ? 560 : 300, { isHyperBattery });

  if ((sps.shop?.level || 1) === 5
    && prtsPolicyForRole(role).isLevelUpAllowed(sm, sps, { forPlannerBranch: true, reserve })) {
    const upgraded = useForesight
      ? foresightSmartLevelSix(sm, sps, { reserve, role })
      : false;
    if (!upgraded && (sps.shop?.level || 1) === 5) {
      const upCost = Math.max(0, sps.shop?.upgradePrice || 0);
      if (sps.funds >= upCost + reserve + 4) {
        tryAction(() => sps.levelUp());
      }
    }
  }
  if ((sps.shop?.level || 1) >= 6 && shouldRunNaturalInfinite(sm, sps)) {
    drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
      maxActions: 240,
      ...runLimits(),
      allowLevelUp: true,
      buyCycleItem: (opts) => buyInfiniteCycleItem(sm, sps, opts),
      takeOffers: () => prtsTakeOffers(sm, sps),
      freeHandRoom: () => makePrtsHandRoom(sm, sps),
      checkPaidRoll: null,
    }), 320, { isHyperBattery });
  }
  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 420, { isHyperBattery });
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: false, hold });
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: true, hold });
}

function runHyperEngineCommitBranch(sm, sps, { reserve, role = 'hyper', isHyperBattery = true }) {
  const gd = gdOf(sm, sps);
  const relaxForEngine = isHyperBattery && prtsDesignatedPolicy(sm, sps).relaxesPlanHoldForEngine(sm, sps);
  const { hold, held, runLimits } = branchHold(sm, sps, reserve, null, { relaxForEngine });
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  if (!sm.isSolo && !hasTeamMedic(sm, gd) && sm.round >= 5) {
    const ownsSustain = sps.allChess().some((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
    if (!ownsSustain) buyNeededCoopHealer(sm, sps, { reserve, hold });
  }

  const maxEngineRolls = sm.round <= 7 ? 3 : ((sps.lp ?? 0) >= 20 ? 8 : 6);
  for (let roll = 0; roll < maxEngineRolls; roll++) {
    buyInvestorMembersFirst(sm, sps, { reserve, hold });
    for (let guard = 0; guard < 3; guard++) {
      if (!buyFlexibleEngineBridge(sm, sps, held(), { aggressive: true })) break;
    }
    buyPriorityMorphOrProjection(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps), spareOnly: false, hold });
    if (shouldRunNaturalInfinite(sm, sps)) {
      drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
        maxActions: 640,
        ...runLimits(),
        takeOffers: () => prtsTakeOffers(sm, sps),
        freeHandRoom: () => makePrtsHandRoom(sm, sps),
        checkPaidRoll: null,
      }), 720, { isHyperBattery });
    }
    const needInvest = !sps.bonds?.[INVESTOR_BOND]?.active;
    const needVisi = !sps.bonds?.[VISI_BOND]?.active;
    const needMira = !sps.bonds?.[MIRA_BOND]?.active;
    if (!needInvest && (!needVisi || !needMira)) break;
    buyInvestorMembersFirst(sm, sps, { reserve, hold });
    const cost = sps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (!relaxForEngine && !prtsPlanAllowsRefresh(sm, sps)) break;
    if (sps.funds < cost + reserve + 2 || !tryAction(() => sps.refresh())) break;
  }

  protectPrtsEnginePieces(sm, sps, { role, force: false });
  if (sps.shop?.level === 5 && sm.round >= 9 && sm.round < gd.bossRound
    && (!!sps.bonds?.[INVESTOR_BOND]?.active || isBondBlockedSimple(sm, gd, INVESTOR_BOND) || sm.round >= 12)
    && ((sps.layers?.[VISI_BOND] || 0) >= 80 || (sps.layers?.[INVESTOR_BOND] || 0) >= 100
      || (!!sps.bonds?.[INVESTOR_BOND]?.active && sm.round >= 11))
    && sps.funds >= Math.max(0, sps.shop?.upgradePrice || 0) + held() + 6
    && prtsPolicyForRole(role).isLevelUpAllowed(sm, sps)) {
    tryAction(() => sps.levelUp());
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 10, hold });
  drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 420);
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
      maxActions: 640,
      ...runLimits(),
      takeOffers: () => prtsTakeOffers(sm, sps),
      freeHandRoom: () => makePrtsHandRoom(sm, sps),
      checkPaidRoll: null,
    }), 720, { isHyperBattery });
  }
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true, hold })) break;
  }
}

function deployEvaluatedLineup(sm, sps) {
  const { set } = prtsChooseLineup(sm, sps, undefined, { fast: true });
  const infectionTiles = infectionTilesOf(sm, sps);
  let plan = runSteps(planLayoutSteps(
    sm,
    sps,
    set,
    LAYOUT_PARAMS,
    infectionTiles.size > 0 ? { occupied: infectionTiles } : {},
  ));
  if (!plan || plan.size < set.length) {
    plan = runSteps(planLayoutSteps(sm, sps, set, LAYOUT_PARAMS));
  }
  const targetSet = new Set(set.map((p) => p.uid));
  const displaced = [...sps.board.values()].filter((p) => p?.kind === 'chess' && !targetSet.has(p.uid));
  const offBoard = set.filter((p) => sps.find(p.uid)?.area !== 'board');

  for (const inn of offBoard) {
    const k = plan?.get(inn.uid);
    if (!k) continue;
    const [r, c] = parseKey(k);
    const dir = plan?.dirs?.get(inn.uid) || 'LEFT';
    if (sps.deployCount < sps.deployCap && tryAction(() => sps.move(inn.uid, { area: 'board', row: r, col: c }, dir))) {
      continue;
    }
    const out = displaced.shift();
    if (!out) continue;
    const outLoc = sps.find(out.uid);
    if (outLoc?.area === 'board') {
      const [or, oc] = parseKey(outLoc.key);
      tryAction(() => sps.move(inn.uid, { area: 'board', row: or, col: oc }, dir));
    }
  }

    for (let pass = 0; pass < 2; pass++) {
    let moved = false;
    for (const p of set) {
      const k = plan?.get(p.uid);
      if (!k) continue;
      const loc = sps.find(p.uid);
      const dir = plan?.dirs?.get(p.uid) || 'LEFT';
      if (!loc || (loc.area === 'board' && loc.key === k && loc.dir === dir)) continue;
      const [r, c] = parseKey(k);
      if (tryAction(() => sps.move(p.uid, { area: 'board', row: r, col: c }, dir))) moved = true;
    }
    if (!moved) break;
  }
  applyHyperMultiplierRig(sm, sps);
}

/**
 * Build a legal board (size <= sps.deployCap) prioritizing distinct-base owned
 * pieces carrying `bondId`, then owned converters targeting `bondId`, then
 * currently fielded pieces. Used solely to test via `evalPrtsPrepEndExact`
 * whether an inactive alliance can be activated right now by a legal board.
 */
function buildLegalBoardForBond(sm, sps, gd, bondId) {
  const deployCap = sps.deployCap || 0;
  if (deployCap <= 0) return new Map();

  const allOwned = (sps.allChess() || []).filter((p) => p && p.kind === 'chess');
  const onBoardByUid = new Map();
  for (const [k, p] of sps.board.entries()) {
    if (p && p.kind === 'chess') {
      onBoardByUid.set(p.uid, { key: k, dir: p.dir || 'RIGHT' });
    }
  }

  const pickBest = (list) => list.sort((a, b) => (
    (onBoardByUid.has(b.uid) ? 1 : 0) - (onBoardByUid.has(a.uid) ? 1 : 0)
    || (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
    || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1)
    || a.uid - b.uid
  ))[0];

  const byBase = new Map();
  for (const p of allOwned) {
    if (!pieceBonds(gd, p, sm.rules).includes(bondId)) continue;
    const base = gd.baseIdOf(p.id);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(p);
  }
  const bondPieces = [];
  const usedUids = new Set();
  for (const list of byBase.values()) {
    const rep = pickBest(list);
    if (!rep) continue;
    bondPieces.push(rep);
    usedUids.add(rep.uid);
  }

  const convPieces = [];
  for (const p of allOwned) {
    if (usedUids.has(p.uid)) continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    if (converterTargetBonds(gd, rec).includes(bondId)) {
      convPieces.push(p);
      usedUids.add(p.uid);
    }
  }

  const existingBoardPieces = [];
  for (const p of sps.board.values()) {
    if (!p || p.kind !== 'chess' || usedUids.has(p.uid)) continue;
    existingBoardPieces.push(p);
    usedUids.add(p.uid);
  }

  const chosen = [...bondPieces, ...convPieces, ...existingBoardPieces].slice(0, deployCap);
  const allKeys = [...sps.deployMap().keys()];
  const piecesWithTiles = chosen.map((p) => {
    const legal = [];
    for (const k of allKeys) {
      const [r, c] = parseKey(k);
      if (sps._legal(p, r, c)) legal.push(k);
    }
    return { p, legal };
  });
  piecesWithTiles.sort((a, b) => a.legal.length - b.legal.length || a.p.uid - b.p.uid);

  const taken = new Set();
  const board = new Map();
  for (const { p, legal } of piecesWithTiles) {
    const prev = onBoardByUid.get(p.uid);
    const tile = (prev && !taken.has(prev.key) && legal.includes(prev.key))
      ? prev.key
      : (legal.find((k) => !taken.has(k)) || null);
    if (!tile) continue;
    taken.add(tile);
    const clonePiece = { ...p, dir: prev?.dir || p.dir || 'RIGHT' };
    board.set(tile, clonePiece);
  }
  return board;
}

/**
 * Set of bond IDs that have at least one battle-stack source (or battle-stack
 * trait granter) currently fielded on `sps.board`.
 */
function fieldedBattleSourceBonds(gd, sps) {
  const out = new Set();
  for (const p of sps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    for (const t of traitsOf(gd, rec)) {
      if (t.kind === 'battleStacks' && Array.isArray(t.bonds)) {
        for (const b of t.bonds) out.add(b);
      } else if (t.kind === 'grant' && t.grants?.kind === 'battleStacks' && Array.isArray(t.grants.bonds)) {
        for (const b of t.grants.bonds) out.add(b);
      }
    }
  }
  return out;
}

/**
 * Spec v2 Step 2 pure-stack leaf for hyper seats:
 *   leaf = O(shadow state now) + sum over a in endSet of min(room_a, gain_a)
 *
 * Uses `evalPrtsPrepEndExact` for O(now), legal-board endSet activation checks,
 * and per-round prep gains under the seat's own measured last-2-prep mean inputs.
 * Battle stacks use the seat's last real battle `layerGains` when a source is
 * fielded. Zero assumed inputs, zero floors, zero weights.
 */
export function evaluateHyperEconomyLeaf(sm, sps) {
  const gd = gdOf(sm, sps);
  const postNow = evalPrtsPrepEndExact(sm, sps, sps.board);
  const okNow = !!postNow && !postNow.cannotBuild;
  const oNow = okNow ? postNow.activeLayers : 0;
  const postLayers = okNow ? postNow.layers : (sps.layers || {});
  const preLayers = sps.layers || {};

  const hiddenCanFollow = !!gd.hiddenRound
    && !!sm.hiddenBossId
    && !!gd.hiddenCore?.difficulties?.includes(gd.difficulty);
  const endRound = hiddenCanFollow ? gd.hiddenRound : (gd.bossRound ?? sm.round);
  const prepsLeft = Math.max(0, endRound - sm.round);
  const lastBattleRound = hiddenCanFollow ? gd.bossRound : ((gd.bossRound ?? sm.round) - 1);
  const battlesLeft = Math.max(0, lastBattleRound - sm.round + 1);

  const endSet = new Set();
  const activeNow = new Set();
  const inactiveLegalBoards = new Map();
  for (const [bId, bState] of Object.entries(postNow?.bonds || {})) {
    if (bState?.active) {
      endSet.add(bId);
      activeNow.add(bId);
    }
  }

  const owned = (sps.allChess() || []).filter((p) => p && p.kind === 'chess');
  const ownedBondIds = new Set();
  for (const p of owned) {
    for (const bId of pieceBonds(gd, p, sm.rules)) ownedBondIds.add(bId);
  }
  for (const bId of gd.bondIds || []) {
    if (activeNow.has(bId)) continue;
    if (gd.bond(bId)?.countMode === 'BOARD_AND_DECK') continue;
    if (!ownedBondIds.has(bId)) continue;
    const candBoard = buildLegalBoardForBond(sm, sps, gd, bId);
    if (!candBoard || candBoard.size === 0) continue;
    const ev = evalPrtsPrepEndExact(sm, sps, candBoard);
    if (ev && !ev.cannotBuild && ev.bonds?.[bId]?.active) {
      endSet.add(bId);
      inactiveLegalBoards.set(bId, candBoard);
    }
  }

  const prepGainByBond = new Map();
  const measured = measuredPrtsPrepInputs(sps, sm.round);
  if (prepsLeft > 0 && endSet.size > 0) {
    const { sm: pm, sps: pps } = forkShadow(sm, sps);
    if (!pps.round) pps.round = { refreshes: 0, buys: 0, sells: 0, spent: 0, gainedChess: 0, arts: 0 };
    pps.round.spent = measured.spent;
    pps.round.gainedChess = measured.gainedChess;
    const meanPost = evalPrtsPrepEndExact(pm, pps, pps.board);
    const okMeanPost = !!meanPost && !meanPost.cannotBuild;
    for (const bId of endSet) {
      if (activeNow.has(bId)) {
        const g = okMeanPost ? Math.max(0, (meanPost.layers[bId] || 0) - (preLayers[bId] || 0)) : 0;
        prepGainByBond.set(bId, g);
      } else {
        const meanAlt = evalPrtsPrepEndExact(pm, pps, inactiveLegalBoards.get(bId));
        const g = (meanAlt && !meanAlt.cannotBuild)
          ? Math.max(0, (meanAlt.layers[bId] || 0) - (preLayers[bId] || 0))
          : 0;
        prepGainByBond.set(bId, g);
      }
    }
  }

  const lastBattle = sm.lastResults instanceof Map ? sm.lastResults.get(sps.playerId) : null;
  const lastLayerGains = lastBattle?.layerGains || null;
  const fieldedSources = battlesLeft > 0 ? fieldedBattleSourceBonds(gd, sps) : null;

  let futureStacks = 0;
  const alliances = {};
  for (const bId of endSet) {
    const stacksNow = postLayers[bId] || 0;
    const room = Math.max(0, BOND_LAYER_CAP - stacksNow);
    const prepPerRound = prepGainByBond.get(bId) || 0;
    const battlePerRound = (battlesLeft > 0 && fieldedSources?.has(bId) && lastLayerGains)
      ? Math.max(0, Number(lastLayerGains[bId]) || 0)
      : 0;
    const gain = prepPerRound * prepsLeft + battlePerRound * battlesLeft;
    const capped = room > 0 ? Math.min(room, gain) : 0;
    if (room > 0) futureStacks += capped;
    alliances[bId] = {
      active: activeNow.has(bId),
      stacksNow,
      room,
      prepPerRound,
      battlePerRound,
      capped,
    };
  }

  const leaf = oNow + futureStacks;
  return {
    leaf,
    activeLayers: oNow,
    endSet,
    prepsLeft,
    battlesLeft,
    breakdown: {
      oNow,
      futureStacks,
      leaf,
      prepsLeft,
      battlesLeft,
      measured: {
        spent: measured.spent,
        gainedChess: measured.gainedChess,
        samples: measured.samples,
      },
      alliances,
    },
  };
}

function evaluateEconomyLeaf(sm, sps, { isHyperBattery = false } = {}) {
  const gd = gdOf(sm, sps);
  // the leaf's items as the live equipItems owner places them
  equipPrtsItemsFull(sm, sps);
  deployEvaluatedLineup(sm, sps);

  if (isHyperBattery) {
    const hyper = evaluateHyperEconomyLeaf(sm, sps);
    sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
    sps.recompute();

    const invTier = sps.bonds?.[INVESTOR_BOND]?.active ? sps.bonds[INVESTOR_BOND].tier : 0;
    const visiActive = sps.bonds?.[VISI_BOND]?.active ? 1 : 0;
    const miraActive = sps.bonds?.[MIRA_BOND]?.active ? 1 : 0;
    const ownedBases = new Set();
    let invCnt = 0;
    let visiCnt = 0;
    let miraCnt = 0;
    for (const p of sps.allChess()) {
      if (!p || p.kind !== 'chess') continue;
      const base = gd.baseIdOf(p.id);
      if (ownedBases.has(base)) continue;
      ownedBases.add(base);
      const bonds = gd.chess(p.id)?.bonds || [];
      if (bonds.includes(INVESTOR_BOND)) invCnt++;
      if (bonds.includes(VISI_BOND)) visiCnt++;
      if (bonds.includes(MIRA_BOND)) miraCnt++;
    }
    let elites = 0;
    let boardValue = 0;
    let exDeployed = 0;
    let mtnDeployed = false;
    let civPairsEx = false;
    for (const [k, p] of sps.board.entries()) {
      if (!p || p.kind !== 'chess') continue;
      const golden = gd.isGolden(p.id);
      if (golden) elites++;
      const base = gd.baseIdOf(p.id);
      boardValue += gd.chessPrice(base) * (golden ? (gd.goldenCopies || 3) : 1);
      if (base === EXECUTOR_ALTER_BASE) exDeployed++;
      if (base === MOUNTAIN_BASE) mtnDeployed = true;
      if (base === CIVILIGHT_BASE) {
        const [r, c] = parseKey(k);
        const [fr, fc] = frontOf(r, c, p.dir || 'RIGHT');
        const front = sps.board.get(`${fr},${fc}`);
        if (front && gd.baseIdOf(front.id) === EXECUTOR_ALTER_BASE) civPairsEx = true;
      }
    }
    const engineProgress = invCnt + visiCnt + miraCnt
      + (invTier >= 1 ? 3 : 0) + visiActive * 2 + miraActive * 2
      + Math.min(2, exDeployed) + (mtnDeployed ? 1 : 0) + (civPairsEx ? 1 : 0);
    return {
      score: hyper.leaf,
      activeLayers: hyper.activeLayers,
      invTier,
      visiActive,
      elites,
      boardValue,
      engineProgress,
      nnueBonus: 0,
      leafDetail: hyper.breakdown,
    };
  }

  sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
  sps.recompute();

  const nnue = nnueScoreBoard(sm, sps);
  const nnueBonus = Math.max(-60, Math.min(90,
    nnue.faLogit * 14 + nnue.hcWinLogit * 16 + (nnue.logSeatLayers - 0.55) * 90));

  const activeLayers = sps.activatedLayers();
  const invTier = sps.bonds?.[INVESTOR_BOND]?.active ? sps.bonds[INVESTOR_BOND].tier : 0;
  const visiActive = sps.bonds?.[VISI_BOND]?.active ? 1 : 0;
  const miraActive = sps.bonds?.[MIRA_BOND]?.active ? 1 : 0;
  const earlyHealthy = sm.round <= 12 && (sps.lp ?? 0) >= 18;
  const nextGold = (sps.pendingFunds || 0)
    + (sps.shop?.freeRefreshes || 0)
    + (gd.leftoverKeptBands?.includes(sps.bandId) ? Math.min(sps.funds, 10) : 0);

  const ownedBases = new Set();
  const copyCounts = new Map();
  let invCnt = 0;
  let visiCnt = 0;
  let miraCnt = 0;
  for (const p of sps.allChess()) {
    if (!p || p.kind !== 'chess') continue;
    const base = gd.baseIdOf(p.id);
    const isG = gd.isGolden(p.id);
    if (!isG) copyCounts.set(base, (copyCounts.get(base) || 0) + 1);
    if (ownedBases.has(base)) continue;
    ownedBases.add(base);
    const bonds = gd.chess(p.id)?.bonds || [];
    if (bonds.includes(INVESTOR_BOND)) invCnt++;
    if (bonds.includes(VISI_BOND)) visiCnt++;
    if (bonds.includes(MIRA_BOND)) miraCnt++;
  }
  let pairs = 0;
  for (const c of copyCounts.values()) {
    if (c === 2) pairs++;
  }

  let elites = 0;
  let boardValue = 0;
  let boardItems = 0;
  let exDeployed = 0;
  let mtnDeployed = false;
  let civPairsEx = false;
  for (const [k, p] of sps.board.entries()) {
    if (!p || p.kind !== 'chess') continue;
    const golden = gd.isGolden(p.id);
    if (golden) elites++;
    boardValue += gd.chessPrice(gd.baseIdOf(p.id)) * (golden ? (gd.goldenCopies || 3) : 1);
    boardItems += (p.items || []).length;
    const base = gd.baseIdOf(p.id);
    if (base === EXECUTOR_ALTER_BASE) exDeployed++;
    if (base === MOUNTAIN_BASE) mtnDeployed = true;
    if (base === CIVILIGHT_BASE) {
      const [r, c] = parseKey(k);
      const [fr, fc] = frontOf(r, c, p.dir || 'RIGHT');
      const front = sps.board.get(`${fr},${fc}`);
      if (front && gd.baseIdOf(front.id) === EXECUTOR_ALTER_BASE) civPairsEx = true;
    }
  }
  const bondTiers = Object.values(sps.bonds || {}).reduce((acc, b) => acc + (b?.active ? b.tier || 0 : 0), 0);
  const lv = sps.shop?.level || 1;
  const invBonus = earlyHealthy ? (invTier === 2 ? 45 : invTier === 1 ? 20 : 0) : invTier * 15;
  const cycleBonus = earlyHealthy ? visiActive * 20 + miraActive * 15 : 0;

  const engineEdgeScore = invBonus + cycleBonus;
  const engineProgress = invCnt + visiCnt + miraCnt
    + (invTier >= 1 ? 3 : 0) + visiActive * 2 + miraActive * 2
    + Math.min(2, exDeployed) + (mtnDeployed ? 1 : 0) + (civPairsEx ? 1 : 0);

  const score = activeLayers
    + engineEdgeScore
    + nnueBonus
    + nextGold * 2
    + elites * 52
    + pairs * 10
    + bondTiers * 22
    + boardItems * 12
    + Math.min(6, lv) * 6
    + boardValue * 2.2;
  return { score, activeLayers, invTier, visiActive, elites, boardValue, engineProgress, nnueBonus, leafDetail: null };
}

/**
 * The maximum HP of the seat's operators the battle ended with knocked out (playbook UV4, the healing need): a fallen
 * operator took exactly its HP plus every heal it received (sim/attack/health.js clamps `taken` at the HP left, line
 * 104; sim/attack/heal.js counts only the HP a heal restored), so this is the damage her healing did not return on the
 * operators it failed to keep standing. Operators that stood are left out.
 */
function fallenOperatorHp(battle, playerId) {
  const side = (battle.players || []).find((p) => p && p.playerId === playerId);
  let hp = 0;
  for (const u of side?.units || []) {
    if (u && u.kind === 'op' && !u.alive) hp += Math.max(0, Number(u.s?.maxHp) || 0);
  }
  return hp;
}

/**
 * Simulate the prepared ShadowMatch board against the current round wave and read
 * real per-player leaks, kills, bounty coins, and battle layer gains. `fallenHp`: fallenOperatorHp.
 */
export function simulateBranchCombat(sm, sps, { maxLeaks = Infinity } = {}) {
  try {
    const opts = {
      ...sm._normalOpts(sps, { preview: true, board: sps.board }),
      fieldId: `r:${sps.playerId}`,
    };
    const battle = sm.newBattle(opts, { preview: true });
    const cap = Math.min(Math.max(1950, rehearsalCap(sm.wave?.timeLimit)), 3600);
    let ticks = 0;
    while (!battle.finished && ticks < cap) {
      battle.step();
      ticks++;
      if (ticks % 60 === 0 && Number.isFinite(maxLeaks) && rehearsalLeaks(battle, sps.playerId) > maxLeaks) {
        break;
      }
    }
    const res = battle.result();
    const pp = res?.perPlayer?.[sps.playerId] || null;
    const leaks = pp ? (pp.leaked || []).filter((l) => l && l.counted !== false).length : 0;
    const kills = pp?.killed ?? res?.killed ?? 0;
    const layerGains = pp?.layerGains || {};
    const simLayers = Object.values(layerGains).reduce((a, n) => a + (Number(n) || 0), 0);
    const coins = Math.max(0, Number(pp?.coins) || 0);
    // the judge order's other keys (playbook RH2): own operators lost (UV31: the rehearsal's own count,
    // botPrtsKnockouts.js prtsOperatorsLost: down at the end less her exemption; a stand-in battle with no units of its
    // own: BattleResult perPlayer.deaths, every knock-out), the clear's unused share of the time limit
    // (quickClear / QUICK_CLEAR: 0..1, 0 when not cleared), and the battle's enemies (the bound of leaks and kills)
    const deaths = Array.isArray(battle.players)
      ? prtsOperatorsLost(battle, sps.playerId, prtsLossExempt(gdOf(sm, sps), sps))
      : Math.max(0, Number(pp?.deaths) || 0);
    const quick = quickClear(battle, res) / QUICK_CLEAR;
    const enemies = Math.max(0, Number(pp?.total ?? res?.total) || 0);
    const fallenHp = fallenOperatorHp(battle, sps.playerId);
    return {
      leaks, kills, simLayers, layerGains, coins, deaths, quick, enemies, time: Number(res?.time) || 0, pp, fallenHp,
    };
  } catch {
    return {
      leaks: 0, kills: 0, simLayers: 0, layerGains: {}, coins: 0, deaths: 0, quick: 0, enemies: 0, time: 0, pp: null,
      fallenHp: 0,
    };
  }
}

function advanceOneRoundAndEvaluate(sm, sps, sim, { role, useForesight, maxR2Leaks = Infinity }) {
  const gd = gdOf(sm, sps);
  if (sm.round + 1 >= gd.bossRound) {
    return { hasR2: false, alive: true, score: 0, r2Layers: sps.activatedLayers(), r2OpeningFunds: 0, r2Elites: 0, r2Leaks: 0, r2SimLayers: 0, leafDetail: null };
  }
  try {
    sps.endPrep();
    const loss = Math.min(sim.leaks || 0, gd.lpCapPerRound ?? 10);
    sps.lp = Math.max(0, (sps.lp || 0) - loss);
    if (sps.lp <= 0) {
      return { hasR2: true, alive: false, score: -1000, r2Layers: 0, r2OpeningFunds: 0, r2Elites: 0, r2Leaks: 0, r2SimLayers: 0, leafDetail: null };
    }
    for (const [bondId, gain] of Object.entries(sim.layerGains || {})) {
      if (gain > 0) sps.addLayers(bondId, gain, { reason: 'battle' });
    }
    if ((sim.coins || 0) > 0) {
      sps.pendingFunds = (sps.pendingFunds || 0) + sim.coins;
    }
    sm.dispatch(sps, 'onBattleResult', {
      result: sim.pp || {
        leaked: [],
        killed: sim.kills || 0,
        perfect: (sim.leaks || 0) === 0,
        layerGains: sim.layerGains || {},
        coins: sim.coins || 0,
      },
      lpLoss: loss,
      perfect: (sim.leaks || 0) === 0 && sim.pp?.perfect !== false,
      unite: null,
    });

    sm.round += 1;
    sm.wave = buildNormalWave(sm.gd, createRng(deriveSeed(sm.seed || 1, sm.round + 1000)), sm.factions || [], sm.round);
    sps.startRound(sm.round);
    sm.dispatch(sps, 'onRoundStart', { round: sm.round });
    sps.checkItemMerges();
    sps.recompute();
    sm.dispatch(sps, 'onPrepStart', { round: sm.round });
    sps.recompute();

    const r2OpeningFunds = (sps.funds || 0) + (sps.shop?.freeRefreshes || 0);
    const nextReserve = fundsReserveOf(sm, sps);
    // the next round's prep opens as a live one does: the preamble builds that round's plan and protection
    const prevSkipProbe = sm._prtsSkipRedeployProbe;
    sm._prtsSkipRedeployProbe = true;
    try {
      prtsPrepPreamble(sm, sps, { stance: role, foresight: useForesight });
    } finally {
      sm._prtsSkipRedeployProbe = prevSkipProbe;
    }
    if (shouldRunNaturalInfinite(sm, sps)) {
      drainSeat(sm, sps, naturalInfiniteSteps(sm, sps, {
        maxActions: 80,
        reserve: nextReserve,
        takeOffers: () => prtsTakeOffers(sm, sps),
        freeHandRoom: () => makePrtsHandRoom(sm, sps),
        checkPaidRoll: null,
      }), 100);
    }
    drainSeat(sm, sps, prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 8 }), 120);
    buyPriorityMorphOrProjection(sm, sps, { spareOnly: false });
    const leaf2 = evaluateEconomyLeaf(sm, sps, { isHyperBattery: prtsPolicyForRole(role).plannerIsHyperBattery(sm, sps) });
    const sim2 = simulateBranchCombat(sm, sps, { maxLeaks: maxR2Leaks });
    const r2Loss = Math.min(sim2.leaks || 0, gd.lpCapPerRound ?? 10);
    const r2Alive = (sps.lp || 0) - r2Loss > 0;
    return {
      hasR2: true,
      alive: r2Alive,
      score: leaf2.score,
      r2Layers: leaf2.activeLayers,
      r2OpeningFunds,
      r2Elites: leaf2.elites,
      r2Leaks: sim2.leaks,
      r2SimLayers: sim2.simLayers,
      r2Sim: sim2,
      leafDetail: leaf2.leafDetail ?? null,
    };
  } catch {
    return { hasR2: false, alive: true, score: 0, r2Layers: sps.activatedLayers(), r2OpeningFunds: 0, r2Elites: 0, r2Leaks: 0, r2SimLayers: 0, leafDetail: null };
  }
}

function tapeSig(tape) {
  return tape.map((s) => `${s.op}:${JSON.stringify(s.args || [])}`).join('|');
}

/** The planner's per-layer weight of this round's rehearsal and of the next round's (bot tuning, unchanged). */
const R1_LAYER_WEIGHT = 1.4;
const R2_LAYER_WEIGHT = 1.1;

/**
 * One rehearsed battle's combat term by the judge order (playbook RH2, botPrtsJudge.js prtsCombatWeights): layers gained,
 * counted leaks, own losses, the quicker clear and kills, each weighted under one step of the criterion above it.
 * 'losses' (solo) keeps today's term: layers − leaks × lpPenalty + kills × 0.5.
 */
function combatTerm(order, sim, { layer, lpPenalty, deployCap }) {
  const w = prtsCombatWeights(order, { layer, lpPenalty, enemies: sim.enemies, deployCap });
  return (sim.simLayers || 0) * w.layer
    - (sim.leaks || 0) * w.leak
    - (sim.deaths || 0) * w.death
    + (sim.quick || 0) * w.quick
    + (sim.kills || 0) * w.kill;
}

function computeBranchTotalDetail(f, sim, r2, lpPenalty, { isHyperBattery = false, visiL = 0, invL = 0, order = 'losses', deployCap = 0 } = {}) {
  const farmBoost = isHyperBattery
    ? ((visiL < 850 ? (sim.layerGains?.[VISI_BOND] || 0) * (visiL < 150 ? 2.5 : 1.2) : 0)
      + (invL < 100 ? (sim.layerGains?.[INVESTOR_BOND] || 0) * 2.5 : 0))
    : 0;
  const r1Rehearsal = combatTerm(order, sim, { layer: R1_LAYER_WEIGHT, lpPenalty, deployCap });
  const r1Combat = r1Rehearsal + farmBoost;
  if (!r2.hasR2) {
    return {
      r1Leaf: Math.round(f.econScore ?? 0),
      r1Rehearsal: Number(r1Rehearsal.toFixed(2)),
      farmBoost: Number(farmBoost.toFixed(2)),
      hasR2: false,
      r2Alive: !!r2.alive,
      r2Skipped: !!r2.r2Skipped,
      r2Leaf: null,
      r2Combat: null,
      r2Funds: 0,
      total: f.econScore + r1Combat,
    };
  }
  const r2Combat = r2.r2Sim && order !== 'losses'
    ? combatTerm(order, r2.r2Sim, { layer: R2_LAYER_WEIGHT, lpPenalty, deployCap })
    : r2.r2SimLayers * R2_LAYER_WEIGHT - r2.r2Leaks * lpPenalty;
  const r2Funds = isHyperBattery ? 0 : r2.r2OpeningFunds * 2;
  const r2Value = r2.alive
    ? r2.score + r2Combat + r2Funds
    : -1000;
  return {
    r1Leaf: Math.round(f.econScore ?? 0),
    r1Rehearsal: Number(r1Rehearsal.toFixed(2)),
    farmBoost: Number(farmBoost.toFixed(2)),
    hasR2: true,
    r2Alive: !!r2.alive,
    r2Skipped: !!r2.r2Skipped,
    r2Leaf: Math.round(r2.score ?? 0),
    r2Combat: Number(r2Combat.toFixed(2)),
    r2Funds,
    total: r1Combat + r2Value,
  };
}

function computeBranchTotal(f, sim, r2, lpPenalty, { isHyperBattery = false, visiL = 0, invL = 0, order = 'losses', deployCap = 0 } = {}) {
  const farmBoost = isHyperBattery
    ? ((visiL < 850 ? (sim.layerGains?.[VISI_BOND] || 0) * (visiL < 150 ? 2.5 : 1.2) : 0)
      + (invL < 100 ? (sim.layerGains?.[INVESTOR_BOND] || 0) * 2.5 : 0))
    : 0;
  const r1Combat = combatTerm(order, sim, { layer: R1_LAYER_WEIGHT, lpPenalty, deployCap }) + farmBoost;
  if (!r2.hasR2) return f.econScore + r1Combat;
  // the next round's rehearsal by the same role order; 'losses' (solo) keeps its term of layers − leaks
  const r2Combat = r2.r2Sim && order !== 'losses'
    ? combatTerm(order, r2.r2Sim, { layer: R2_LAYER_WEIGHT, lpPenalty, deployCap })
    : r2.r2SimLayers * R2_LAYER_WEIGHT - r2.r2Leaks * lpPenalty;
  const r2Value = r2.alive
    ? r2.score + r2Combat + (isHyperBattery ? 0 : r2.r2OpeningFunds * 2)
    : -1000;
  return r1Combat + r2Value;
}

/**
 * Search divergent macro prep branches inside an isolated `ShadowMatch` tailored to the seat's
 * role (`anchor` survival/tempo vs `hyper` infinite engine & Executor Alter farming), verify combat
 * + Round `r + 1` lookahead, and return a validated replay tape when superior. `bestId` is `base` when the live main
 * pass (prtsMainBuySteps, `maxRefreshes` paid refreshes) stays the best.
 */
export function planPrtsPrep(m, ps, { role = 'anchor', useForesight = true, maxRefreshes = 24 } = {}) {
  const gd = gdOf(m, ps);
  if (!ps || !m.wave || m._botPrtsPlanning) return null;
  const effRole = effectivePrtsRole(m, ps, { rawRole: role });
  const effPolicy = prtsPolicyForRole(effRole);
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  const keepEngine = desigPolicy.keepsEngineThroughTeamLpDip(m, ps);
  const isHyperBattery = (keepEngine ? desigPolicy : effPolicy).plannerIsHyperBattery(m, ps);
  const minRound = 6;
  if (m.round < minRound || m.round >= gd.bossRound) return null;

  const reserve = fundsReserveOf(m, ps);
  const liveClock = m.sched?.virtual === false;
  const t0 = liveClock ? Date.now() : 0;
  const opp = engineOpportunity(m, ps);
  const visiL = ps.layers?.[VISI_BOND] || 0;
  const invL = ps.layers?.[INVESTOR_BOND] || 0;
  const investActive = !!ps.bonds?.[INVESTOR_BOND]?.active;

  const branches = [
    { id: 'base', run: (sm, sps) => runPrtsBaseBranch(sm, sps, { role: effRole, reserve, useForesight, maxRefreshes }) },
  ];
  if (isHyperBattery) {
    if (opp.hasInvest || opp.hasVisi || opp.hasMira) {
      branches.push({
        id: 'hyper-engine-commit',
        run: (sm, sps) => runHyperEngineCommitBranch(sm, sps, { reserve, role: effRole, isHyperBattery }),
      });
    }
    branches.push(
      { id: 'engine-cycle', run: (sm, sps) => runEngineCycleBranch(sm, sps, { reserve, useForesight, isHyperBattery }) },
      { id: 'refresh-hunt-engine', run: (sm, sps) => runRefreshHuntEngineBranch(sm, sps, { reserve, useForesight, isHyperBattery }) },
    );
    if ((ps.shop?.level || 1) === 5 && m.round >= 10 && m.round < gd.bossRound && shouldRunNaturalInfinite(m, ps)) {
      branches.push({
        id: 'spin-before-l6',
        run: (sm, sps) => runSpinBeforeL6Branch(sm, sps, { reserve, role: effRole, useForesight, isHyperBattery }),
      });
    }
  } else if (effPolicy.shouldAddAnchorEngineCycle(m, ps) && shouldRunNaturalInfinite(m, ps)) {
    branches.push({ id: 'engine-cycle', run: (sm, sps) => runEngineCycleBranch(sm, sps, { reserve, useForesight }) });
  }

  const lv = ps.shop?.level || 1;
  const upCost = Math.max(0, ps.shop?.upgradePrice || 0);
  const eliteCount = ps.allChess().filter((p) => gd.isGolden(p.id)).length;
  const targets = effPolicy.levelTargets(m, ps);
  const target = targets?.[Math.min(targets.length - 1, m.round)] ?? lv + 1;
  const stabilizeHoldLv = lv < 5 && prtsStabilizeHold(m, ps, {
    curLv: lv,
    nextLv: lv + 1,
    target,
    eliteCount,
    price: upCost,
    effRole,
  });
  const investReadyOrR12 = investActive || isBondBlockedSimple(m, gd, INVESTOR_BOND) || m.round >= 12;
  const miraL = ps.layers?.[MIRA_BOND] || 0;
  const anyEngineActive = hasActiveEngineBond(m, ps, gd);
  const canLevelBranch = isHyperBattery
    ? ((!stabilizeHoldLv && lv < 5 && m.round >= 6 && ps.funds >= upCost + reserve + 2)
      || (lv === 5 && m.round >= 9 && (investReadyOrR12 || visiL >= 80 || miraL >= 50) && (
        (upCost <= 4 && ps.funds >= upCost + reserve + 3)
        || ((visiL >= 80 || invL >= 100 || miraL >= 50) && ps.funds >= upCost + reserve + 4)
        || (m.round >= 10 && anyEngineActive && ps.funds >= upCost + reserve + 6)
        || (m.round >= 11 && investActive && ps.funds >= upCost + reserve + 4)
        || (m.round >= 12 && ps.lp >= 16 && ps.funds >= upCost + reserve + 2)
      )))
    : ((!stabilizeHoldLv && lv < 5 && m.round >= 6 && ps.funds >= upCost + reserve + 2)
      || (lv === 5 && m.round >= 9 && (
        ps.funds >= upCost + reserve + 10
        || (useForesight && m.round >= 11 && ps.lp >= 20 && ps.funds >= upCost + reserve + 4)
        || (m.round >= 12 && ps.lp >= 16 && ps.funds >= upCost + reserve + 2)
      )));
  const levelUpAllowed = canLevelBranch ? effPolicy.isLevelUpAllowed(m, ps, { forPlannerBranch: true, reserve }) : null;
  if (canLevelBranch && levelUpAllowed) {
    branches.push({ id: 'level-first', run: (sm, sps) => runLevelFirstBranch(sm, sps, { reserve, role: effRole, isHyperBattery }) });
  }
  branches.push({ id: 'merge-tempo', run: (sm, sps) => runMergeTempoBranch(sm, sps, { reserve }) });

  const funnel = {
    built: branches.map((b) => b.id),
    levelBranchCheck: {
      allowed: !!(canLevelBranch && levelUpAllowed),
      canLevelBranch: !!canLevelBranch,
      isLevelUpAllowed: levelUpAllowed,
      lv,
      upCost,
      funds: ps.funds,
      reserve,
      lp: ps.lp,
      invL,
      visiL,
      miraL,
      investActive,
      anyEngineActive,
    },
    dropped: [],
    evaluated: [],
    rehearsed: [],
    cutAtUniqueAlts: [],
  };

  const snapshot = buildPlanSnapshot(m, ps);
  const candidates = [];
  const seenSigs = new Set();
  const sigToId = new Map();
  let ply2Seed = null;
  for (let i = 0; i < branches.length; i++) {
    const branch = branches[i];
    if (i > 0 && liveClock && Date.now() - t0 > LIVE_TIME_BUDGET_MS) {
      funnel.dropped.push({ id: branch.id, reason: 'time_budget', dupOf: null });
      continue;
    }
    const { sm, sps } = instantiateShadow(snapshot, m, ps, { isolateProbe: i > 0 });
    const recorder = attachTapeRecorder(sps);
    syncPrtsState(sm, sps, { stance: effRole, foresight: useForesight });
    const mimicryCands = withMimicryProbe(null, () => branch.run(sm, sps));
    recorder.stopRecording();
    const sig = tapeSig(recorder.tape);
    if (i > 0 && (!recorder.tape.length || seenSigs.has(sig))) {
      funnel.dropped.push({
        id: branch.id,
        reason: !recorder.tape.length ? 'empty_tape' : 'duplicate_tape',
        dupOf: !recorder.tape.length ? null : (sigToId.get(sig) ?? null),
      });
      continue;
    }
    seenSigs.add(sig);
    sigToId.set(sig, branch.id);

    let midSnapshot = null;
    if (isHyperBattery
      && (branch.id === 'hyper-engine-commit' || branch.id === 'engine-cycle')
      && (sps.funds >= reserve + 3 || shouldRunNaturalInfinite(sm, sps) || sps.shop.freeRefreshes > 0)) {
      midSnapshot = { snapshot: buildPlanSnapshot(sm, sps), sm, sps, parentTape: recorder.tape.slice() };
    }

    const leaf = evaluateEconomyLeaf(sm, sps, { isHyperBattery });
    const cand = {
      id: branch.id,
      sm,
      sps,
      tape: recorder.tape,
      sig,
      econScore: leaf.score,
      activeLayers: leaf.activeLayers,
      invTier: leaf.invTier,
      visiActive: leaf.visiActive,
      elites: leaf.elites,
      engineProgress: leaf.engineProgress,
      leafDetail: leaf.leafDetail ?? null,
      mimicryCands,
      branchRef: branch,
    };
    candidates.push(cand);
    funnel.evaluated.push({
      id: branch.id,
      leaf: Math.round(leaf.score),
      activeLayers: leaf.activeLayers,
      tapeLen: recorder.tape.length,
    });
    if (midSnapshot && (!ply2Seed || branch.id === 'hyper-engine-commit')) {
      ply2Seed = { ...midSnapshot, econScore: leaf.score };
    }
  }

  // True Foresight Mimicry branches: when a branch faced >= 2 eligible Mimicry pair bases,
  // test up to 2 alternative carrier choices through the real merge, offer, and combat rehearsal.
  const mimicSeed = candidates.find((c) => c.mimicryCands?.length >= 2);
  if (mimicSeed && (!liveClock || Date.now() - t0 < LIVE_TIME_BUDGET_MS * 0.8)) {
    for (const altBase of mimicSeed.mimicryCands.slice(1, 3)) {
      const mId = `mimicry-${altBase}`;
      funnel.built.push(mId);
      const { sm, sps } = instantiateShadow(snapshot, m, ps, { isolateProbe: true });
      const recorder = attachTapeRecorder(sps);
      syncPrtsState(sm, sps, { stance: effRole, foresight: useForesight });
      withMimicryProbe(altBase, () => mimicSeed.branchRef.run(sm, sps));
      recorder.stopRecording();
      const sig = tapeSig(recorder.tape);
      if (!recorder.tape.length || seenSigs.has(sig)) {
        funnel.dropped.push({
          id: mId,
          reason: !recorder.tape.length ? 'empty_tape' : 'duplicate_tape',
          dupOf: !recorder.tape.length ? null : (sigToId.get(sig) ?? null),
        });
        continue;
      }
      seenSigs.add(sig);
      sigToId.set(sig, mId);
      const leaf = evaluateEconomyLeaf(sm, sps, { isHyperBattery });
      candidates.push({
        id: mId,
        sm,
        sps,
        tape: recorder.tape,
        sig,
        econScore: leaf.score,
        activeLayers: leaf.activeLayers,
        invTier: leaf.invTier,
        visiActive: leaf.visiActive,
        elites: leaf.elites,
        engineProgress: leaf.engineProgress,
        leafDetail: leaf.leafDetail ?? null,
        isMimicryAlt: true,
      });
      funnel.evaluated.push({
        id: mId,
        leaf: Math.round(leaf.score),
        activeLayers: leaf.activeLayers,
        tapeLen: recorder.tape.length,
      });
    }
  }

  // True 2-ply Snapshot Beam Expansion on the designated Hyper seat before leaf combat checks.
  if (isHyperBattery && ply2Seed && (!liveClock || Date.now() - t0 < LIVE_TIME_BUDGET_MS * 0.65)) {
    funnel.built.push('hyper-ply2');
    const { sm: ply2Sm, sps: ply2Sps } = instantiateShadow(ply2Seed.snapshot, ply2Seed.sm, ply2Seed.sps, { isolateProbe: true });
    const ply2Rec = attachTapeRecorder(ply2Sps);
    if ((ply2Sps.shop?.level || 1) < 5) {
      const up = Math.max(0, ply2Sps.shop?.upgradePrice || 0);
      if (ply2Sps.funds >= up + reserve + 2 && effPolicy.isLevelUpAllowed(ply2Sm, ply2Sps)) {
        tryAction(() => ply2Sps.levelUp());
      }
    }
    if (shouldRunNaturalInfinite(ply2Sm, ply2Sps)) {
      drainSeat(ply2Sm, ply2Sps, naturalInfiniteSteps(ply2Sm, ply2Sps, {
        maxActions: 480,
        reserve,
        takeOffers: () => prtsTakeOffers(ply2Sm, ply2Sps),
        freeHandRoom: () => makePrtsHandRoom(ply2Sm, ply2Sps),
        checkPaidRoll: null,
      }), 540, { isHyperBattery });
    }
    drainSeat(ply2Sm, ply2Sps, prtsBuyLoopSteps(ply2Sm, ply2Sps, { fillOnly: false, maxRefreshes: 12 }), 220, { isHyperBattery });
    ply2Rec.stopRecording();
    const combinedTape = [...ply2Seed.parentTape, ...ply2Rec.tape];
    const combinedSig = tapeSig(combinedTape);
    if (ply2Rec.tape.length && !seenSigs.has(combinedSig)) {
      seenSigs.add(combinedSig);
      sigToId.set(combinedSig, 'hyper-ply2');
      const leaf2 = evaluateEconomyLeaf(ply2Sm, ply2Sps, { isHyperBattery });
      candidates.push({
        id: 'hyper-ply2',
        sm: ply2Sm,
        sps: ply2Sps,
        tape: combinedTape,
        sig: combinedSig,
        econScore: leaf2.score,
        activeLayers: leaf2.activeLayers,
        invTier: leaf2.invTier,
        visiActive: leaf2.visiActive,
        elites: leaf2.elites,
        engineProgress: leaf2.engineProgress,
        leafDetail: leaf2.leafDetail ?? null,
      });
      funnel.evaluated.push({
        id: 'hyper-ply2',
        leaf: Math.round(leaf2.score),
        activeLayers: leaf2.activeLayers,
        tapeLen: combinedTape.length,
      });
    } else {
      funnel.dropped.push({
        id: 'hyper-ply2',
        reason: !ply2Rec.tape.length ? 'empty_tape' : 'duplicate_tape',
        dupOf: !ply2Rec.tape.length ? null : (sigToId.get(combinedSig) ?? null),
      });
    }
  }

  const base = candidates[0];
  if (!base) return null;

  const altPool = candidates.slice(1).sort((a, b) => b.econScore - a.econScore);
  const uniqueAlts = [];
  if (altPool.length) {
    uniqueAlts.push(altPool[0]);
    const tempoAlt = altPool.find((c) => c.id === 'merge-tempo' && c !== altPool[0]);
    if (tempoAlt) uniqueAlts.push(tempoAlt);
    else if (altPool[1]) uniqueAlts.push(altPool[1]);
    for (const mAlt of altPool.filter((c) => c.isMimicryAlt && !uniqueAlts.includes(c)).slice(0, 2)) {
      uniqueAlts.push(mAlt);
    }
    const spinAlt = altPool.find((c) => c.id === 'spin-before-l6');
    if (spinAlt && !uniqueAlts.includes(spinAlt)) {
      uniqueAlts.push(spinAlt);
    }
  }
  funnel.rehearsed = [base.id, ...uniqueAlts.map((c) => c.id)];
  funnel.cutAtUniqueAlts = altPool
    .filter((c) => !uniqueAlts.includes(c))
    .map((c) => ({
      id: c.id,
      leaf: Math.round(c.econScore),
      activeLayers: c.activeLayers,
      leafDetail: c.leafDetail ?? null,
    }));

  const aliveMates = (m.order || []).filter((p) => p?.alive !== false);
  const avgTeamLp = aliveMates.reduce((a, p) => a + (p.lp || 0), 0) / Math.max(1, aliveMates.length);
  const minMateLp = aliveMates.reduce((mn, p) => Math.min(mn, p.lp || 0), 99);
  const teamHasMedic = hasTeamMedic(m, gd);
  const hyperAnchorBacked = isHyperBattery && m.round >= 7 && m.round <= 10 && (
    teamHasMedic
      ? (aliveMates.length >= 3 && avgTeamLp >= 22 && ps.lp >= 24 && minMateLp >= 14)
      : (aliveMates.length >= 4 && avgTeamLp >= 24 && ps.lp >= 25 && minMateLp >= 16)
  );
  const hyperLeakAllowance = hyperAnchorBacked ? 1 : 0;
  const r1AllowExtra = Math.max(hyperLeakAllowance, (ps.lp >= 26 && m.round <= 11) ? 1 : 0);

  const lpPenalty = prtsLpPenalty(ps);
  const scores = [];
  // her judge order by role (playbook RH2): the combat term's weights follow it; an active Infinity-Stones Hyper
  // seat uses stacks-first inside the economy branch gates regardless of teammates' leak forecasts.
  const order = prtsJudgeOrder(m, ps);
  const hyperOrder = order === 'hyper';
  const selfishEcon = isHyperBattery && prtsDesignatedPolicy(m, ps).usesSelfishEconomyJudge(m, ps);
  const econHyperOrder = hyperOrder || selfishEcon;
  // the orders that rank the leaks first ('unite': the anchor's order when a teammate may leak, RH5)
  const leaksFirstOrder = order === 'anchor' || order === 'unite';
  const econLeaksFirst = !selfishEcon && leaksFirstOrder;
  const econOrder = selfishEcon ? 'hyper' : order;
  const totalOpts = { isHyperBattery, visiL, invL, order: econOrder, deployCap: ps.deployCap };

  const simBase = simulateBranchCombat(base.sm, base.sps);
  // UV4: what the first rehearsal of the base board says about her healing (read before the lookahead moves on)
  prtsNoteBleed(m, ps, simBase);
  // RH5: that rehearsal is her forecast of this round's leaks, for the PRTS seats after her (botPrtsLeakSignal.js)
  prtsPublishLeakForecast(m, ps, simBase.leaks);
  // UV1: the stacks that rehearsal gained per alliance, for the stack reader's event sources (botPrtsTraits.js)
  prtsNoteBattleGains(m, ps, simBase);
  const r2Base = (!liveClock || Date.now() - t0 <= LIVE_TIME_BUDGET_MS)
    ? advanceOneRoundAndEvaluate(base.sm, base.sps, simBase, { role: effRole, useForesight })
    : { hasR2: false, alive: true, score: 0, r2Layers: base.activeLayers, r2OpeningFunds: 0, r2Elites: base.elites, r2Leaks: 0, r2SimLayers: 0 };
  // UV4 (carried need): the lookahead's own battle of the base branch one round on, if it ran (no extra battle), is her
  // reading of the next round's healing need; botPrtsEconomy.js prtsBleedNeed weighs it below this round's
  prtsNoteBleed(m, ps, r2Base.hasR2 ? r2Base.r2Sim : null, { ahead: true });
  base.leaks = simBase.leaks;
  base.deaths = simBase.deaths;
  base.kills = simBase.kills;
  base.simLayers = simBase.simLayers;
  base.visiSimGain = simBase.layerGains?.[VISI_BOND] || 0;
  base.r2Alive = r2Base.alive;
  base.r2Layers = r2Base.r2Layers;
  base.r2OpeningFunds = r2Base.r2OpeningFunds;
  base.r2Leaks = r2Base.r2Leaks;
  base.total = computeBranchTotal(base, simBase, r2Base, lpPenalty, totalOpts);
  scores.push({
    id: base.id,
    econScore: base.econScore,
    leaks: base.leaks,
    r2Layers: base.r2Layers,
    r2OpeningFunds: base.r2OpeningFunds,
    r2Leaks: base.r2Leaks,
    total: base.total,
    leafDetail: base.leafDetail ?? null,
    r2LeafDetail: r2Base.leafDetail ?? null,
    totalParts: computeBranchTotalDetail(base, simBase, r2Base, lpPenalty, totalOpts),
  });

  const totalLayersOf = (cand) => (cand.activeLayers || 0) + (cand.simLayers || 0);
  const moreHyperLayers = (cand) => (cand.simLayers > base.simLayers)
    || (totalLayersOf(cand) >= totalLayersOf(base) + 6)
    || (selfishEcon && (
      (cand.r2Layers || 0) >= (base.r2Layers || 0) + 10
      || (cand.engineProgress || 0) > (base.engineProgress || 0)
      || (cand.total || 0) >= (base.total || 0) + 200
    ));

  const lpCap = gd.lpCapPerRound ?? 10;
  const lpLossOf = (leaks) => Math.min(Math.max(0, leaks || 0), lpCap);
  const baseLpLoss = lpLossOf(base.leaks);
  const unlockedNow = hasUnlockedEngine(m, ps, gd);
  const demotesHyperCheck = (loss) => (
    !unlockedNow
    && (ps.lp ?? 0) >= HYPER_WARM_MIN_LP
    && ((ps.lp ?? 0) - baseLpLoss) >= HYPER_WARM_MIN_LP
    && ((ps.lp ?? 0) - loss) < HYPER_WARM_MIN_LP
  );

  const survivingAlts = [];
  for (const alt of uniqueAlts) {
    if (!alt.tape.length) continue;
    // RH2: a hyper ranks the layers gained above the leaks, so her alternative's battle runs to its end (a leak cut
    // short would hide the layers it was leaking for)
    const sim = simulateBranchCombat(alt.sm, alt.sps, { maxLeaks: econHyperOrder ? Infinity : base.leaks + r1AllowExtra });
    const altLpLoss = lpLossOf(sim.leaks);
    const fatalAlt = altLpLoss >= ps.lp && !(baseLpLoss >= ps.lp && altLpLoss < baseLpLoss);
    const demotesHyperAlt = demotesHyperCheck(altLpLoss);
    const overLeakR1 = !selfishEcon && sim.leaks > base.leaks + r1AllowExtra && !(econHyperOrder && moreHyperLayers({ ...alt, simLayers: sim.simLayers }));
    const r2 = (!fatalAlt && !demotesHyperAlt && !overLeakR1 && (!liveClock || Date.now() - t0 <= LIVE_TIME_BUDGET_MS))
      ? advanceOneRoundAndEvaluate(alt.sm, alt.sps, sim, {
        role: effRole,
        useForesight,
        maxR2Leaks: econHyperOrder ? Infinity : base.r2Leaks + r1AllowExtra + 1,
      })
      : { hasR2: false, alive: !fatalAlt, score: 0, r2Layers: alt.activeLayers, r2OpeningFunds: 0, r2Elites: alt.elites, r2Leaks: 0, r2SimLayers: 0, r2Skipped: true };
    alt.leaks = sim.leaks;
    alt.deaths = sim.deaths;
    alt.kills = sim.kills;
    alt.simLayers = sim.simLayers;
    alt.visiSimGain = sim.layerGains?.[VISI_BOND] || 0;
    alt.r2Alive = r2.alive;
    alt.r2Layers = r2.r2Layers;
    alt.r2OpeningFunds = r2.r2OpeningFunds;
    alt.r2Leaks = r2.r2Leaks;
    const rawTotal = computeBranchTotal(alt, sim, r2, lpPenalty, totalOpts);
    alt.total = r2.r2Skipped ? Math.min(base.total - 1, rawTotal - 2000) : rawTotal;
    const altParts = computeBranchTotalDetail(alt, sim, r2, lpPenalty, totalOpts);
    altParts.rawTotal = Number(rawTotal.toFixed(2));
    altParts.total = Number(alt.total.toFixed(2));
    scores.push({
      id: alt.id,
      econScore: alt.econScore,
      leaks: alt.leaks,
      r2Layers: alt.r2Layers,
      r2OpeningFunds: alt.r2OpeningFunds,
      r2Leaks: r2.r2Skipped ? -1 : alt.r2Leaks,
      total: alt.total,
      leafDetail: alt.leafDetail ?? null,
      r2LeafDetail: r2.leafDetail ?? null,
      totalParts: altParts,
    });
    if (!r2.r2Skipped) survivingAlts.push(alt);
  }

  let winner = base;
  for (const alt of survivingAlts) {
    const altLpLoss = lpLossOf(alt.leaks);
    const fatalAlt = altLpLoss >= ps.lp && !(baseLpLoss >= ps.lp && altLpLoss < baseLpLoss);
    if (fatalAlt || demotesHyperCheck(altLpLoss)) continue;
    if (!alt.r2Alive && base.r2Alive) continue;

    const altTwoRdLeaks = alt.leaks + alt.r2Leaks;
    const baseTwoRdLeaks = base.leaks + base.r2Leaks;
    if (alt.isMimicryAlt && (ps.lp - altLpLoss < HYPER_WARM_MIN_LP) && (alt.leaks > base.leaks || altTwoRdLeaks > baseTwoRdLeaks)) continue;
    let maxExtraLeaks = 0;
    if (hyperAnchorBacked
      && altTwoRdLeaks <= 3
      && altTwoRdLeaks < ps.lp - 14
      && (alt.invTier > base.invTier
        || alt.visiActive > base.visiActive
        || alt.visiSimGain >= base.visiSimGain + 18
        || alt.activeLayers >= base.activeLayers + 50
        || alt.r2Layers >= base.r2Layers + 90)) {
      maxExtraLeaks = hyperLeakAllowance;
    } else if (ps.lp >= 26
      && m.round <= 11
      && altTwoRdLeaks < ps.lp - 10
      && (alt.r2Layers >= base.r2Layers + 40 || alt.r2OpeningFunds >= base.r2OpeningFunds + 6)) {
      maxExtraLeaks = 1;
    }
    // RH2 gates, the first criterion of her order strict against the base branch: a hyper's alternative that gains more
    // layers (in-battle simLayers or >= +6 total prep+battle layers) passes the leak gates (stacks before leaks, no LP
    // floor; elimination above still stops it); an anchor's alternative never leaks more than the base this round.
    if (alt.leaks > base.leaks + (econLeaksFirst ? 0 : maxExtraLeaks)) {
      if (!(econHyperOrder && moreHyperLayers(alt))) continue;
    }
    // RH5, the unite order (own losses right after the leaks): at the base's leaks, an alternative that loses more own
    // operators this round does not take its place
    if (order === 'unite' && !selfishEcon && alt.leaks === base.leaks && (alt.deaths || 0) > (base.deaths || 0)) continue;
    if (altTwoRdLeaks > baseTwoRdLeaks + maxExtraLeaks && !(econHyperOrder && moreHyperLayers(alt))) continue;

    const beatMargin = (isHyperBattery && alt.engineProgress > base.engineProgress) ? 15 : 25;
    const beatsTotal = alt.total >= base.total + beatMargin;
    const savedLeaks = baseTwoRdLeaks - altTwoRdLeaks;
    // a hyper saves leaks only at no cost in layers (her order puts the layers first)
    const saferClear = baseTwoRdLeaks > 0
      && (savedLeaks >= 2 || (savedLeaks >= 1 && (ps.lp <= 18 || base.leaks >= ps.lp)))
      && !(econHyperOrder && alt.simLayers < base.simLayers)
      && alt.total >= base.total + 5;
    // RH2 for a hyper: more layers (in-battle or >= +6 total) take the base's place on the margin saferClear uses
    const greedier = econHyperOrder && moreHyperLayers(alt) && alt.total >= base.total + 5;
    if ((beatsTotal || saferClear || greedier) && alt.total > winner.total) {
      winner = alt;
    }
  }

  if (winner === base || !winner.tape.length) return { bestId: 'base', tape: null, scores, funnel };
  return { bestId: winner.id, tape: winner.tape, scores, funnel };
}
