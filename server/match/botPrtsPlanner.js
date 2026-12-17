// server/match/botPrtsPlanner.js — Deterministic ShadowMatch beam-search prep planner for PRTS:
// clones the live Match seat onto an isolated ShadowMatch with bit-exact PRNGs, evaluates
// divergent macro prep trajectories (legacy-safe, engine-cycle, refresh-hunt-engine, level-first,
// merge-tempo) through real onPrepEnd + combat simulation verification, and replays only
// survival-verified winning tapes onto the live seat.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import {
  buyLoopSteps as legacyBuyLoopSteps,
  equipItems as legacyEquipItems,
  LAYOUT_PARAMS,
  runSteps,
} from './bot.js';
import { countFree, freeSlot, parseKey } from './board.js';
import { encode, MATCH_FIELDS } from './botWorld.js';
import { ShadowMatch } from './shadowMatch.js';
import {
  fundsReserveOf,
  gdOf,
  prtsState,
  syncPrtsState,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import {
  analyzeChessGarrisons,
  prtsBuyLoopSteps,
  prtsChooseLineup,
  prtsInvestorTradeLoop,
  prtsTakeOffers,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
  protectZeroTouchSustain,
} from './botPrtsEconomy.js';
import {
  buyNeededCoopHealer,
  buyPriorityMorphOrProjection,
  equipPrtsItems,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  buyEngineBridgeUnit,
  ENGINE_BONDS,
  engineOpportunity,
  naturalInfiniteSteps,
  shouldRunNaturalInfinite,
} from './botPrtsEngine.js';
import {
  foresightHasCycleHit,
  foresightSmartLevelSix,
  foresightSnipeSteps,
} from './botPrtsForesight.js';
import { prtsPlanLayoutSteps } from './botPrtsPlacement.js';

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
const SIM_TICK_CAP = 3000;

function drainGen(gen, maxYields = 200) {
  if (!gen || typeof gen.next !== 'function') return;
  for (let i = 0; i < maxYields; i++) {
    const step = gen.next();
    if (!step || step.done) return step?.value;
  }
}

const PLAN_SKIP_SEAT_KEYS = new Set(['m', 'gd', '_deployMap', '_botRangeRecs']);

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

function instantiateShadow(snapshot, m, ps) {
  const sm = new ShadowMatch(snapshot.world, snapshot.env);
  sm.rngShop = m.rngShop.clone();
  sm.rngMeta = m.rngMeta.clone();
  sm.rngBots = m.rngBots.clone();
  sm.uidSeq = m.uidSeq;
  sm._botPrtsPlanning = true;
  return { sm, sps: sm.order[ps.seat] };
}

/**
 * Clone the live match and seat into an isolated `ShadowMatch` with bit-exact PRNGs and `uidSeq`.
 * Never reads fields outside `MATCH_FIELDS` / `ShadowMatch` so strict `misses` checks stay clean.
 */
export function cloneShadowForPlan(m, ps) {
  return instantiateShadow(buildPlanSnapshot(m, ps), m, ps);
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

function runLegacySafeBranch(sm, sps, { role, reserve, useForesight }) {
  useImmediateConsumables(sm, sps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyNeededCoopHealer(sm, sps, { reserve })) break;
  }
  protectZeroTouchSustain(sm, sps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyEngineBridgeUnit(sm, sps, { reserve, role })) break;
  }
  protectPrtsEnginePieces(sm, sps, { role });
  protectPrtsBenchDiy(sm, sps);
  if (useForesight) foresightSmartLevelSix(sm, sps, { reserve, role });
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainGen(naturalInfiniteSteps(sm, sps, {
      maxActions: role === 'hyper' ? 280 : 180,
      reserve,
      takeOffers: () => prtsTakeOffers(sm, sps),
      checkPaidRoll: useForesight ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 3, reserve }) : null,
    }), 320);
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 6 });
  for (let guard = 0; guard < 3; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: false })) break;
  }

  drainGen(legacyBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 260);

  for (let guard = 0; guard < 2; guard++) {
    if (!buyNeededCoopHealer(sm, sps, { reserve })) break;
  }
  protectZeroTouchSustain(sm, sps);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyEngineBridgeUnit(sm, sps, { reserve, role })) break;
  }
  protectPrtsEnginePieces(sm, sps, { role });
  protectPrtsBenchDiy(sm, sps);
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainGen(naturalInfiniteSteps(sm, sps, {
      maxActions: role === 'hyper' ? 200 : 120,
      reserve,
      takeOffers: () => prtsTakeOffers(sm, sps),
      checkPaidRoll: useForesight ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 3, reserve }) : null,
    }), 240);
  }
  if (useForesight) foresightSmartLevelSix(sm, sps, { reserve, role });
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true })) break;
  }
  if (useForesight && sps.funds >= reserve + 4) {
    drainGen(foresightSnipeSteps(sm, sps, {
      reserve,
      role,
      maxDepth: role === 'hyper' ? 4 : 2,
      maxSnipes: role === 'hyper' ? 2 : 1,
    }), 40);
  }
}

function buyFlexibleEngineBridge(sm, sps, reserve) {
  const gd = gdOf(sm, sps);
  if ((sps.lp ?? 0) < 14 || freeSlot(sps.hand) < 0) return false;
  const opp = engineOpportunity(sm, sps);
  if (!opp.hasInvest && !(opp.hasVisi && opp.hasMira)) return false;

  const ownedBases = new Set();
  const ownedByBond = new Map(ENGINE_BONDS.map((b) => [b, 0]));
  for (const p of sps.allChess()) {
    const base = gd.baseIdOf(p.id);
    if (ownedBases.has(base)) continue;
    ownedBases.add(base);
    for (const b of gd.chess(p.id)?.bonds || []) {
      if (ownedByBond.has(b)) ownedByBond.set(b, ownedByBond.get(b) + 1);
    }
  }

  let bestIdx = -1;
  let bestScore = 0;
  (sps.shop?.slots || []).forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'chess') return;
    const base = gd.baseIdOf(slot.id);
    const merges = !!sps.completesChessMerge?.(slot.id);
    if (ownedBases.has(base) && !merges) return;
    const price = sps.priceOf(slot);
    if (price > sps.funds - reserve) return;
    if (!merges && countFree(sps.hand) < 2) return;
    const rec = gd.chess(slot.id);
    const bonds = rec?.bonds || [];

    let sc = 0;
    if (opp.hasInvest && bonds.includes('investShip') && !sps.bonds?.investShip?.active) sc += 120;
    if (opp.hasVisi && bonds.includes('visiShip') && !sps.bonds?.visiShip?.active) sc += 95;
    if (opp.hasMira && bonds.includes('miraShip') && !sps.bonds?.miraShip?.active && sm.round >= 6) sc += 80;
    if (sc <= 0) return;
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

function runEngineCycleBranch(sm, sps, { reserve, useForesight }) {
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  buyNeededCoopHealer(sm, sps, { reserve });
  for (let guard = 0; guard < 3; guard++) {
    if (!buyFlexibleEngineBridge(sm, sps, reserve)) break;
  }
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainGen(naturalInfiniteSteps(sm, sps, {
      maxActions: 240,
      reserve,
      takeOffers: () => prtsTakeOffers(sm, sps),
      checkPaidRoll: useForesight ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 3, reserve }) : null,
    }), 320);
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 6 });
  drainGen(prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 420);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: false })) break;
  }
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true })) break;
  }
}

function runRefreshHuntEngineBranch(sm, sps, { reserve, useForesight }) {
  const gd = gdOf(sm, sps);
  const focus = prtsState(sps).focus ?? null;
  const focusTop = focus ? topBondThreshold(gd, focus) : Infinity;

  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  buyNeededCoopHealer(sm, sps, { reserve });

  for (let roll = 0; roll < 6; roll++) {
    for (let guard = 0; guard < 3; guard++) {
      if (!buyFlexibleEngineBridge(sm, sps, reserve)) break;
    }
    buyPriorityMorphOrProjection(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps), spareOnly: false });

    for (let step = 0; step < 3 && freeSlot(sps.hand) >= 0; step++) {
      let bestIdx = -1;
      let bestScore = 0;
      (sps.shop?.slots || []).forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'chess') return;
        const price = sps.priceOf(slot);
        if (price > sps.funds - reserve) return;
        const rec = gd.chess(slot.id);
        if (!rec) return;
        const econ = analyzeChessGarrisons(sm, sps, rec, focus, null);
        const merges = !!sps.completesChessMerge?.(slot.id);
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
      drainGen(naturalInfiniteSteps(sm, sps, {
        maxActions: 180,
        reserve,
        takeOffers: () => prtsTakeOffers(sm, sps),
        checkPaidRoll: useForesight ? (mm, pp) => foresightHasCycleHit(mm, pp, { maxDepth: 2, reserve }) : null,
      }), 260);
    }

    const cost = sps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (sps.funds < cost + reserve + 3 || !tryAction(() => sps.refresh())) break;
  }

  drainGen(prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 20 }), 360);
}

function runLevelFirstBranch(sm, sps, { reserve }) {
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  tryAction(() => sps.levelUp());
  if (shouldRunNaturalInfinite(sm, sps)) {
    drainGen(naturalInfiniteSteps(sm, sps, {
      maxActions: 180,
      reserve,
      takeOffers: () => prtsTakeOffers(sm, sps),
      checkPaidRoll: null,
    }), 260);
  }
  drainGen(prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 400);
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: false });
  buyPriorityMorphOrProjection(sm, sps, { spareOnly: true });
}

function runMergeTempoBranch(sm, sps, { reserve }) {
  useImmediateConsumables(sm, sps, { takeOffers: () => prtsTakeOffers(sm, sps) });
  for (let guard = 0; guard < 2; guard++) {
    if (!buyNeededCoopHealer(sm, sps, { reserve })) break;
  }
  prtsInvestorTradeLoop(sm, sps, { maxSteps: 6 });
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: false })) break;
  }
  drainGen(prtsBuyLoopSteps(sm, sps, { fillOnly: false, maxRefreshes: 24 }), 400);
  for (let guard = 0; guard < 2; guard++) {
    if (!buyPriorityMorphOrProjection(sm, sps, { spareOnly: true })) break;
  }
}

function deployEvaluatedLineup(sm, sps) {
  const { set } = prtsChooseLineup(sm, sps, undefined, { fast: true });
  const plan = runSteps(prtsPlanLayoutSteps(sm, sps, set, LAYOUT_PARAMS));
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
}

function evaluateEconomyLeaf(sm, sps) {
  const gd = gdOf(sm, sps);
  equipPrtsItems(sm, sps);
  legacyEquipItems(sm, sps);
  deployEvaluatedLineup(sm, sps);

  sm.dispatch(sps, 'onPrepEnd', { round: sm.round });
  sps.recompute();

  const activeLayers = sps.activatedLayers();
  const invTier = sps.bonds?.investShip?.active ? sps.bonds.investShip.tier : 0;
  const visiActive = sps.bonds?.visiShip?.active ? 1 : 0;
  const miraActive = sps.bonds?.miraShip?.active ? 1 : 0;
  const earlyHealthy = sm.round <= 12 && (sps.lp ?? 0) >= 18;
  const nextGold = (sps.pendingCoins || 0)
    + (sps.shop?.freeRefreshes || 0)
    + (gd.leftoverKeptBands?.includes(sps.bandId) ? Math.min(sps.funds, 10) : 0);

  let elites = 0;
  let boardValue = 0;
  let boardItems = 0;
  for (const p of sps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    const golden = gd.isGolden(p.id);
    if (golden) elites++;
    boardValue += gd.chessPrice(gd.baseIdOf(p.id)) * (golden ? (gd.goldenCopies || 3) : 1);
    boardItems += (p.items || []).length;
  }
  const bondTiers = Object.values(sps.bonds || {}).reduce((acc, b) => acc + (b?.active ? b.tier || 0 : 0), 0);
  const lv = sps.shop?.level || 1;
  const invBonus = earlyHealthy ? (invTier === 2 ? 90 : invTier === 1 ? 40 : 0) : invTier * 20;
  const cycleBonus = earlyHealthy ? visiActive * 35 + miraActive * 25 : 0;

  const score = activeLayers
    + invBonus
    + cycleBonus
    + nextGold * 3.5
    + elites * 38
    + bondTiers * 22
    + boardItems * 12
    + Math.min(5, lv) * 6
    + boardValue * 2.2;
  return { score, activeLayers, invTier, visiActive, elites, boardValue };
}

function simulateBranchCombat(sm, sps) {
  try {
    const opts = {
      ...sm._normalOpts(sps, { preview: true, board: sps.board }),
      fieldId: `r:${sps.playerId}`,
    };
    const battle = sm.newBattle(opts, { preview: true });
    let ticks = 0;
    while (!battle.ended && ticks < SIM_TICK_CAP) {
      battle.step();
      ticks++;
    }
    const res = battle.result();
    const leaks = (res?.leaked || []).filter((l) => l && l.counted !== false).length;
    const kills = res?.killed || 0;
    const simLayers = Object.values(res?.layerGains || {}).reduce((a, n) => a + (n || 0), 0);
    return { leaks, kills, simLayers };
  } catch {
    return { leaks: 0, kills: 0, simLayers: 0 };
  }
}

/**
 * Search 5 divergent macro prep branches inside an isolated `ShadowMatch` and return a validated
 * replay tape only when a non-legacy trajectory beats `legacy-safe` under the strict survival guard.
 */
export function planPrtsPrep(m, ps, { role = 'anchor', useForesight = true } = {}) {
  const gd = gdOf(m, ps);
  if (!ps?.isBot || ps.autoplay || !m.wave || m.round < 6 || m.round >= gd.bossRound || m._botPrtsPlanning) {
    return null;
  }

  const reserve = fundsReserveOf(m, ps);
  const liveClock = m.sched?.virtual === false;
  const t0 = liveClock ? Date.now() : 0;

  const branches = [
    { id: 'legacy-safe', run: (sm, sps) => runLegacySafeBranch(sm, sps, { role, reserve, useForesight }) },
    { id: 'engine-cycle', run: (sm, sps) => runEngineCycleBranch(sm, sps, { reserve, useForesight }) },
    { id: 'refresh-hunt-engine', run: (sm, sps) => runRefreshHuntEngineBranch(sm, sps, { reserve, useForesight }) },
  ];

  const lv = ps.shop?.level || 1;
  const upCost = Math.max(0, ps.shop?.upgradePrice || 0);
  const canLevelBranch = (lv < 5 && m.round >= 6 && ps.funds >= upCost + reserve + 2)
    || (lv === 5 && m.round >= 9 && (
      ps.funds >= upCost + reserve + 10
      || (useForesight && m.round >= 11 && ps.lp >= 24 && ps.funds >= upCost + reserve + 4)
    ));
  if (canLevelBranch) {
    branches.push({ id: 'level-first', run: (sm, sps) => runLevelFirstBranch(sm, sps, { reserve }) });
  }
  branches.push({ id: 'merge-tempo', run: (sm, sps) => runMergeTempoBranch(sm, sps, { reserve }) });

  const snapshot = buildPlanSnapshot(m, ps);
  const candidates = [];
  for (let i = 0; i < branches.length; i++) {
    if (i > 0 && liveClock && Date.now() - t0 > LIVE_TIME_BUDGET_MS) break;
    const branch = branches[i];
    const { sm, sps } = instantiateShadow(snapshot, m, ps);
    const recorder = attachTapeRecorder(sps);
    syncPrtsState(sm, sps, { stance: role, foresight: useForesight });
    branch.run(sm, sps);
    recorder.stopRecording();
    const leaf = evaluateEconomyLeaf(sm, sps);
    candidates.push({
      id: branch.id,
      sm,
      sps,
      tape: recorder.tape,
      econScore: leaf.score,
      activeLayers: leaf.activeLayers,
      invTier: leaf.invTier,
      elites: leaf.elites,
    });
  }

  const base = candidates[0];
  if (!base) return null;

  const topAlts = candidates.slice(1).sort((a, b) => b.econScore - a.econScore).slice(0, 2);
  const finalists = [base, ...topAlts];
  const lpPenalty = ps.lp <= 16 ? 45 : ps.lp <= 22 ? 25 : 12;

  const scores = [];
  for (const f of finalists) {
    const sim = simulateBranchCombat(f.sm, f.sps);
    const total = f.econScore + sim.simLayers * 1.2 + sim.kills * 0.4 - sim.leaks * lpPenalty;
    f.leaks = sim.leaks;
    f.kills = sim.kills;
    f.simLayers = sim.simLayers;
    f.total = total;
    scores.push({ id: f.id, econScore: f.econScore, leaks: f.leaks, total });
  }

  let winner = base;
  for (const alt of finalists.slice(1)) {
    if (!alt.tape.length) continue;
    const fatalAlt = alt.leaks >= ps.lp && !(base.leaks >= ps.lp && alt.leaks < base.leaks);
    if (fatalAlt) continue;
    const allowSingleEngineBleed = ps.lp >= 30
      && m.round <= 11
      && alt.leaks < ps.lp - 10
      && (alt.invTier >= 2 || alt.activeLayers >= base.activeLayers + 40);
    const maxExtraLeaks = allowSingleEngineBleed ? 1 : 0;
    if (alt.leaks > base.leaks + maxExtraLeaks) continue;

    const beatsTotal = alt.total >= base.total + 12;
    const saferClear = base.leaks > 0 && alt.leaks < base.leaks && alt.total >= base.total - 5;
    if ((beatsTotal || saferClear) && alt.total > winner.total) {
      winner = alt;
    }
  }

  if (winner === base || !winner.tape.length) return { bestId: 'legacy-safe', tape: null, scores };
  return { bestId: winner.id, tape: winner.tape, scores };
}
