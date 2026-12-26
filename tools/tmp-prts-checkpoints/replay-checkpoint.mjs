#!/usr/bin/env node
// Temporary branch-only Option A exact human-record replay harness for PRTS Hyper checkpoints.
// Replays R0..R(until-1) of all 4 seats from recorded human inputs (with INFO_CHECK loadout ordering,
// bandSkip alignment, and historical perfect-clear battle sync strictly while m.round < until),
// checks the hand-off checksum against rec.rounds[until-2], then hands the seats over to native PRTS.
// Remove this directory and .github/workflows/prts-checkpoints.yml before merging into staging.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Match } from '../../server/match/Match.js';
import { VirtualScheduler } from '../../server/match/scheduler.js';
import { getData } from '../../server/data.js';
import { designatedPrtsRole, effectivePrtsRole } from '../../server/match/botPrtsRoles.js';
import { prtsEngineState } from '../../server/match/botPrtsRetrigger.js';
import { prtsJudgeOrder } from '../../server/match/botPrtsJudge.js';
import { prtsAnchorsQuiet } from '../../server/match/botPrtsLeakSignal.js';
import {
  evalPrtsPrepEndExact,
  getPrtsPrepEndBuildDiag,
  prtsPrepEndState,
  rehearsePrtsBossWithPrepEnd,
  resetPrtsPrepEndBuildDiag,
} from '../../server/match/botPrtsPlacement.js';
import { cheapStateSig, equipLastPrepByExactO, findBestSingleBoardMove } from '../../server/match/botPrtsLastPrep.js';
import { classifyEngineRole } from '../../server/match/botPrtsTraits.js';
import { forkShadow } from '../../server/match/botPrtsPlanner.js';
import { hasFreeEquipSlot } from '../../server/match/botPrtsItems.js';
import { createRehearsalSteps, faRehearsalSeed, LayoutPlan } from '../../server/match/bot.js';
import { outcomeKeys, RehearsalRun } from '../../server/sim/rehearsal.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REC_DIR = path.join(HERE, 'records');

const PRESETS = {
  '5601840b': { file: '5601840b9ba2.json.gz', seat: 's1', until: 11, label: '5601840b (s1 band_cannot R11->end)' },
  '85cc8284': { file: '85cc8284b80c.json.gz', seat: 's3', until: 9, label: '85cc8284 (s3 band_justin R9->end)' },
  '0abc7250': { file: '0abc7250f0bf.json.gz', seat: 's2', until: 11, label: '0abc7250 (s2 band_lisa R11->end)' },
  '5601840b-r15': { file: '5601840b9ba2.json.gz', seat: 's1', until: 15, label: '5601840b-r15 (s1 band_cannot R15 fixed start)' },
  '85cc8284-r15': { file: '85cc8284b80c.json.gz', seat: 's3', until: 15, label: '85cc8284-r15 (s3 band_justin R15 fixed start)' },
  '0abc7250-r15': { file: '0abc7250f0bf.json.gz', seat: 's2', until: 15, label: '0abc7250-r15 (s2 band_lisa R15 fixed start)' },
};

const PS_CALLS = {
  buy: (a) => ['buy', [a.slot]],
  refresh: () => ['refresh', []],
  freeze: () => ['freeze', []],
  levelUp: () => ['levelUp', []],
  sell: (a) => ['sell', [a.uid]],
  move: (a) => ['move', [a.uid, a.to, a.dir]],
  destroy: (a) => ['destroy', [a.uid]],
  equip: (a) => ['equip', a.replace != null ? [a.itemUid, a.uid, a.replace] : [a.itemUid, a.uid]],
  art: (a) => ['useArt', [a.itemUid, a.row, a.col, a.dir]],
  unequip: (a) => ['unequip', [a.itemUid]],
  reward: (a) => ['pickReward', [a.idx]],
};

function readRec(file) {
  const buf = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
}

function sumLayers(layersObj) {
  if (!layersObj || typeof layersObj !== 'object') return 0;
  return Object.values(layersObj).reduce((acc, v) => acc + (Number(v) || 0), 0);
}

function sumActiveLayers(bondsObj, layersObj) {
  if (!bondsObj || !layersObj || typeof layersObj !== 'object') return 0;
  let total = 0;
  for (const [k, b] of Object.entries(bondsObj)) {
    if (b?.active) total += Number(layersObj[k]) || 0;
  }
  return total;
}

function topBonds(layersObj, limit = 6) {
  return Object.entries(layersObj || {})
    .filter(([, v]) => (Number(v) || 0) > 0)
    .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
    .slice(0, limit)
    .map(([k, v]) => `${k}:${v}`);
}

function runStepsLocal(gen) {
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

function medianOf(nums) {
  if (!nums.length) return null;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function roundMs(v) {
  return Number.isFinite(v) ? Number(v.toFixed(2)) : null;
}

/**
 * Amendment v2.6 Part A/D (harness-only): rehearse the final boss-round board twice —
 * once as today (raw seat layers/funds) and once with the seat's `onPrepEnd` layers/funds applied
 * via a detached proxy before `bossCandidateOpts` runs. Measures cold + warm rehearsal timings.
 */
function rehearseBossBothWays(m, ps, { warmReps = 3 } = {}) {
  const g = typeof m.bossGroupOf === 'function' ? m.bossGroupOf(ps) : null;
  if (!g?.wave) return null;
  const board = ps.board;
  const placed = [...board.entries()].filter(([, p]) => p?.kind === 'chess');
  if (!placed.length) return { error: 'empty_board' };
  const chosen = placed.map(([, p]) => p);
  const plan = new LayoutPlan();
  for (const [k, p] of placed) {
    plan.set(p.uid, k);
    plan.dirs.set(p.uid, p.dir || 'RIGHT');
  }
  const dummyPlan = new LayoutPlan();
  const groupSeats = g.players.map((id) => {
    const p = m.players.get(id);
    return p ? `s${p.seat}` : id;
  });
  const partnerSeat = groupSeats.find((s) => s !== `s${ps.seat}`) || null;

  const summarizeInput = (opts) => {
    const myIdx = g.players.indexOf(ps.playerId);
    const myInput = myIdx >= 0 ? opts?.players?.[myIdx] : opts?.players?.[0];
    const bonds = myInput?.bonds || {};
    let myInputTotalLayers = 0;
    let myInputActiveLayers = 0;
    for (const b of Object.values(bonds)) {
      const lv = Number(b?.layers) || 0;
      myInputTotalLayers += lv;
      if (b?.active) myInputActiveLayers += lv;
    }
    return {
      myInputFunds: myInput?.contentInfo?.funds ?? null,
      myInputActiveLayers,
      myInputTotalLayers,
      poolMax: opts?.boss?.poolMax ?? null,
      groupSeats,
      partnerSeat,
    };
  };

  const runSingleBossCandidate = (matchArg, seatArg) => {
    const rehMatch = matchArg.botRehearsal > 0
      ? matchArg
      : new Proxy(matchArg, {
          get(t, k) {
            if (k === 'botRehearsal') return 40;
            const v = Reflect.get(t, k, t);
            return typeof v === 'function' ? v.bind(t) : v;
          },
        });
    const job = runStepsLocal(createRehearsalSteps(rehMatch, seatArg, chosen, [plan, dummyPlan], {
      limits: { order: 'boss', outcomes: [] },
      candidateLimit: 2,
      maxCandidates: 2,
    }));
    const opts0 = job?.inputs?.[0];
    const cap = job?.cap;
    if (!opts0) return { error: 'no_opts' };

    const runOne = () => {
      const t0 = performance.now();
      let lastBattle = null;
      const outcomes = [];
      const factory = () => {
        lastBattle = m.newBattle(opts0, { preview: true });
        return lastBattle;
      };
      const run = new RehearsalRun([factory], seatArg.playerId, cap, { order: 'boss', outcomes });
      run.run();
      const ms = performance.now() - t0;
      const keys = outcomeKeys(outcomes[0], seatArg.playerId);
      const res = lastBattle?.result?.() || null;
      const perPlayer = {};
      for (const [pidKey, pp] of Object.entries(res?.perPlayer || {})) {
        const pObj = m.players.get(pidKey);
        const label = pObj ? `s${pObj.seat}` : pidKey;
        perPlayer[label] = {
          bossDamage: Math.round(Number(pp?.bossDamage) || 0),
          leaks: (pp?.leaked || []).filter((l) => l && l.counted !== false).length,
          killed: pp?.killed || 0,
          deaths: Number(pp?.deaths) || 0,
        };
      }
      return {
        ms,
        ticks: run.totalTicks,
        cap,
        reason: res?.reason ?? null,
        killTime: Number.isFinite(keys?.time) ? Number(keys.time.toFixed(3)) : null,
        killed: Number.isFinite(keys?.time),
        ownBossDamage: Math.round(keys?.boss ?? 0),
        totalBossDamage: Math.round(Object.values(perPlayer).reduce((s, x) => s + x.bossDamage, 0)),
        poolMax: opts0.boss?.poolMax ?? null,
        leaks: keys?.leaks ?? null,
        perPlayer,
      };
    };

    const cold = runOne();
    const warmMs = [];
    for (let i = 0; i < warmReps; i++) {
      warmMs.push(runOne().ms);
    }
    const warmMean = warmMs.length ? warmMs.reduce((s, x) => s + x, 0) / warmMs.length : null;
    const { ms: coldMs, ...rest } = cold;
    return {
      ...rest,
      coldMs: roundMs(coldMs),
      warmMs: warmMs.map(roundMs),
      warmMeanMs: roundMs(warmMean),
      warmMedianMs: roundMs(medianOf(warmMs)),
      inputSummary: summarizeInput(opts0),
    };
  };

  const preActiveLayers = sumActiveLayers(ps.bonds, ps.layers);
  const preTotalLayers = sumLayers(ps.layers);
  const asToday = runSingleBossCandidate(m, ps);
  const withPrepEnd = rehearsePrtsBossWithPrepEnd(m, ps, board);
  const verifiedPatch = !!withPrepEnd?.verifiedPatch;

  return {
    round: m.round,
    seat: `s${ps.seat}`,
    rehearsal: m.botRehearsal,
    preActiveLayers,
    preTotalLayers,
    preFunds: Number(ps.funds) || 0,
    postActiveLayers: withPrepEnd?.activeLayers ?? null,
    postTotalLayers: withPrepEnd?.totalLayers ?? null,
    postFunds: withPrepEnd?.funds ?? null,
    verifiedPatch,
    asToday,
    withPrepEnd,
  };
}

function parseArgs(argv) {
  const out = {
    id: null,
    record: null,
    seat: null,
    until: null,
    rehearsal: 6,
    dryHandoff: false,
    humanR15: false,
    outFile: null,
    strict: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--id') out.id = argv[++i];
    else if (a === '--record') out.record = argv[++i];
    else if (a === '--seat') out.seat = argv[++i];
    else if (a === '--until') out.until = Number(argv[++i]);
    else if (a === '--rehearsal') out.rehearsal = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    else if (a === '--dry-handoff') out.dryHandoff = true;
    else if (a === '--human-r15') out.humanR15 = true;
    else if (a === '--out') out.outFile = argv[++i];
    else if (a === '--no-strict') out.strict = false;
  }
  if (out.id && PRESETS[out.id]) {
    const p = PRESETS[out.id];
    if (!out.record) out.record = path.join(REC_DIR, p.file);
    if (!out.seat) out.seat = p.seat;
    if (out.until == null) out.until = p.until;
  }
  if (!out.record || !out.seat || !Number.isFinite(out.until)) {
    throw new Error('Usage: replay-checkpoint.mjs --id <5601840b|85cc8284|0abc7250> [--rehearsal 6] [--dry-handoff] [--out file.json]');
  }
  return out;
}

function runCheckpoint(cfg) {
  const t0 = Date.now();
  resetPrtsPrepEndBuildDiag();
  const quiet = { info() {}, debug() {}, warn() {}, error() {} };
  const gd = getData({ log: quiet });
  const rec = readRec(cfg.record);
  const sched = new VirtualScheduler();
  const pid = (s) => `p_${Number(String(s).slice(1))}`;
  const targetPid = pid(cfg.seat);

  const seats = rec.seats.map((s) => ({
    seat: Number(String(s.seat).slice(1)),
    playerId: pid(s.seat),
    name: s.seat,
    isBot: false,
    connected: true,
    ...(s.setup?.loadout ? { loadout: s.setup.loadout } : {}),
    ...(s.setup?.ops ? { ops: s.setup.ops } : {}),
    ...(s.setup?.notOwned ? { notOwned: s.setup.notOwned } : {}),
    ...(s.setup?.diy ? { diy: s.setup.diy } : {}),
  }));

  let summary = null;
  const errors = [];
  const matchLog = {
    info() {},
    debug() {},
    warn() {},
    error: (...args) => errors.push(args.map(String).join(' ').slice(0, 200)),
  };

  const m = new Match({
    roomCode: 'CKPT',
    mode: rec.mode,
    difficulty: rec.difficulty,
    seats,
    seed: rec.seed,
    data: gd,
    log: matchLog,
    scheduler: sched,
    lobbyRules: rec.lobbyRules ?? {},
    ...(rec.rules ? { rules: rec.rules } : {}),
    clientCombat: false,
    botStrategy: 'prts',
    botStrategySeats: {},
    botRehearsal: cfg.rehearsal,
    send: () => true,
    broadcast: () => {},
    onEnd: (s) => { summary = s; },
  });

  // Historical normal-battle lookup (active strictly during R0..R(until-1) replay only).
  const recBattles = new Map();
  const battleSeatsByRound = new Map();
  for (const b of rec.battles || []) {
    if (b.kind === 'normal' && b.out) {
      if (!battleSeatsByRound.has(b.r)) battleSeatsByRound.set(b.r, new Set());
      for (const [s, o] of Object.entries(b.out)) {
        recBattles.set(`${b.r}:${s}`, o);
        battleSeatsByRound.get(b.r).add(s);
      }
    }
  }
  const recRoundRows = new Map((rec.rounds || []).filter((r) => !r.final && !r.noSettle).map((r) => [r.r, r]));
  let replayMode = true;
  const battleSyncPatches = [];
  const leavePatches = [];
  const settleSyncPatches = [];
  const fundsSyncPatches = [];
  const uidSyncPatches = [];
  const cardSyncPatches = [];
  let settleSyncedRound = 0;
  let leaveCheckedRound = 0;
  let realR15Battle = null;
  let r15PoolRef = null;
  let realR14Battle = null;
  let r14PoolRef = null;
  let r14TeamLpBefore = null;
  let r14OwnLpBefore = null;
  const r14LayoutCandidates = [];

  const snapshotBossPool = (poolRef, fallbackMax = null) => {
    const poolStartHp = poolRef?.maxHp ?? fallbackMax ?? null;
    if (!poolRef) {
      return {
        poolStartHp,
        poolEndHp: null,
        poolTotalDealt: null,
        poolByPlayer: null,
        poolCreditedTotal: null,
        poolUncreditedDamage: null,
      };
    }
    const poolEndHp = Math.max(0, Math.round(Number(poolRef.hp) || 0));
    const poolTotalDealt = Math.round((Number(poolRef.maxHp) || 0) - poolEndHp);
    const poolByPlayer = {};
    let poolCreditedTotal = 0;
    for (const [pidKey, dmg] of poolRef.byPlayer?.entries() || []) {
      const pObj = m.players.get(pidKey);
      const label = pObj ? `s${pObj.seat}` : pidKey;
      const val = Math.round(Number(dmg) || 0);
      poolByPlayer[label] = val;
      poolCreditedTotal += val;
    }
    return {
      poolStartHp: Math.round(Number(poolRef.maxHp) || 0),
      poolEndHp,
      poolTotalDealt,
      poolByPlayer,
      poolCreditedTotal,
      poolUncreditedDamage: Math.round(poolTotalDealt - poolCreditedTotal),
    };
  };

  const reconstructBoardFromInput = (playerInput, seatObj) => {
    const board = new Map();
    const units = Array.isArray(playerInput?.units) ? playerInput.units : [];
    for (const u of units) {
      if (!u || u.kind !== 'chess') continue;
      const loc = seatObj.find(u.uid);
      if (!loc?.piece || loc.piece.kind !== 'chess') continue;
      const r = Number(u.row);
      const c = Number(u.col);
      if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
      board.set(`${r},${c}`, { ...loc.piece, dir: u.dir || loc.piece.dir || 'RIGHT' });
    }
    return board;
  };

  const origNewBattle = m.newBattle.bind(m);
  m.newBattle = (opts, meta) => {
    const b = origNewBattle(opts, meta);
    // Step U2 Part H (measurement only): capture target seat's R14 layout rehearsal candidates.
    if (meta?.preview && m.round === m.gd.bossRound && m.round !== m.gd.hiddenRound && opts?.kind === 'boss') {
      const tSeatObj = m.players.get(targetPid);
      if (tSeatObj && opts.seed === faRehearsalSeed(m, tSeatObj) && Array.isArray(opts.players)) {
        const myIdx = opts.players.findIndex((p) => p?.playerId === targetPid);
        if (myIdx >= 0) {
          const candIdx = r14LayoutCandidates.length;
          const candBoard = reconstructBoardFromInput(opts.players[myIdx], tSeatObj);
          const post = candBoard.size ? evalPrtsPrepEndExact(m, tSeatObj, candBoard) : null;
          const origCandResult = b.result.bind(b);
          let recorded = false;
          b.result = () => {
            const res = origCandResult();
            if (!recorded) {
              recorded = true;
              const killed = res?.reason === 'cleared' && Number.isFinite(res?.time);
              const myPp = res?.perPlayer?.[targetPid];
              r14LayoutCandidates.push({
                idx: candIdx,
                killed,
                killTime: killed ? Number(res.time.toFixed(3)) : null,
                ownBossDamage: Math.round(Number(myPp?.bossDamage) || 0),
                leaks: (myPp?.leaked || []).filter((l) => l && l.counted !== false).length,
                activeLayers: post && !post.cannotBuild ? post.activeLayers : null,
                totalLayers: post && !post.cannotBuild ? post.totalLayers : null,
                boardSize: candBoard.size,
              });
            }
            return res;
          };
        }
      }
    }
    // Step U2 Part H (measurement only): capture real R14 Final Assault battle.
    if (!meta?.preview && m.round === m.gd.bossRound && m.round !== m.gd.hiddenRound && opts?.kind === 'boss'
      && Array.isArray(opts?.players) && opts.players.some((p) => p?.playerId === targetPid)) {
      r14PoolRef = m.bossPool || null;
      r14TeamLpBefore = m.teamLp ?? null;
      r14OwnLpBefore = m.players.get(targetPid)?.lp ?? null;
      const origR14Result = b.result.bind(b);
      b.result = () => {
        const res = origR14Result();
        const perPlayer = {};
        let fieldLeaks = 0;
        for (const [pidKey, pp] of Object.entries(res?.perPlayer || {})) {
          const pObj = m.players.get(pidKey);
          const label = pObj ? `s${pObj.seat}` : pidKey;
          const lk = (pp?.leaked || []).filter((l) => l && l.counted !== false).length;
          fieldLeaks += lk;
          perPlayer[label] = {
            bossDamage: Math.round(Number(pp?.bossDamage) || 0),
            leaks: lk,
            killed: pp?.killed || 0,
            deaths: Number(pp?.deaths) || 0,
          };
        }
        const ownLeaks = (res?.perPlayer?.[targetPid]?.leaked || []).filter((l) => l && l.counted !== false).length;
        const poolSnap = snapshotBossPool(r14PoolRef, opts.boss?.poolMax ?? null);
        const killed = (poolSnap.poolEndHp === 0) || (res?.reason === 'cleared' && Number.isFinite(res?.time));
        realR14Battle = {
          round: m.round,
          fieldId: opts.fieldId ?? null,
          kind: opts.kind,
          reason: res?.reason ?? null,
          killed,
          killTime: Number.isFinite(res?.time) ? Number(res.time.toFixed(3)) : null,
          ownBossDamage: Math.round(Number(res?.perPlayer?.[targetPid]?.bossDamage) || 0),
          totalBossDamage: Math.round(Object.values(perPlayer).reduce((s, x) => s + x.bossDamage, 0)),
          leaks: ownLeaks,
          ownLeaks,
          fieldLeaks,
          teamLpBefore: r14TeamLpBefore,
          teamLpAfter: m.teamLp ?? null,
          teamLpLost: (r14TeamLpBefore != null && m.teamLp != null) ? Math.max(0, r14TeamLpBefore - m.teamLp) : null,
          ownLpBefore: r14OwnLpBefore,
          ownLpAfter: m.players.get(targetPid)?.lp ?? null,
          ownLpLost: (r14OwnLpBefore != null && m.players.get(targetPid)?.lp != null) ? Math.max(0, r14OwnLpBefore - m.players.get(targetPid).lp) : null,
          ...poolSnap,
          perPlayer,
        };
        return res;
      };
    }
    if (!meta?.preview && m.round === m.gd.hiddenRound && (opts?.kind === 'hidden' || opts?.kind === 'boss')
      && Array.isArray(opts?.players) && opts.players.some((p) => p?.playerId === targetPid)) {
      r15PoolRef = m.bossPool || null;
      const origBossResult = b.result.bind(b);
      b.result = () => {
        const res = origBossResult();
        const perPlayer = {};
        for (const [pidKey, pp] of Object.entries(res?.perPlayer || {})) {
          const pObj = m.players.get(pidKey);
          const label = pObj ? `s${pObj.seat}` : pidKey;
          perPlayer[label] = {
            bossDamage: Math.round(Number(pp?.bossDamage) || 0),
            leaks: (pp?.leaked || []).filter((l) => l && l.counted !== false).length,
            killed: pp?.killed || 0,
            deaths: Number(pp?.deaths) || 0,
          };
        }
        const killed = res?.reason === 'cleared' && Number.isFinite(res?.time);
        const poolSnap = snapshotBossPool(r15PoolRef, opts.boss?.poolMax ?? null);
        realR15Battle = {
          round: m.round,
          fieldId: opts.fieldId ?? null,
          kind: opts.kind,
          reason: res?.reason ?? null,
          killed,
          killTime: killed ? Number(res.time.toFixed(3)) : null,
          ownBossDamage: Math.round(Number(res?.perPlayer?.[targetPid]?.bossDamage) || 0),
          totalBossDamage: Math.round(Object.values(perPlayer).reduce((s, x) => s + x.bossDamage, 0)),
          poolMax: poolSnap.poolStartHp,
          ...poolSnap,
          leaks: (res?.perPlayer?.[targetPid]?.leaked || []).filter((l) => l && l.counted !== false).length,
          perPlayer,
        };
        return res;
      };
    }
    if (!replayMode || meta?.preview || opts?.kind !== 'normal' || m.round >= cfg.until) return b;
    const fId = String(opts.fieldId || '');
    const matchPid = fId.startsWith('n:') ? fId.slice(2) : null;
    const ps = matchPid ? m.players.get(matchPid) : null;
    if (!ps) return b;
    const seatKey = `s${ps.seat}`;
    const want = recBattles.get(`${m.round}:${seatKey}`);
    if (!want || want.perfect !== true || want.leaks !== 0) return b;
    const origResult = b.result.bind(b);
    b.result = () => {
      const res = origResult();
      const pp = res?.perPlayer?.[matchPid];
      if (!pp) return res;
      const leakedCount = (pp.leaked || []).filter((l) => l && l.counted !== false).length;
      if (leakedCount > 0) {
        let extraCoins = 0;
        for (const l of pp.leaked || []) {
          const bc = Number(l?.mods?.bountyCoins ?? l?.bounty?.coins ?? 0) || 0;
          if (bc > 0) extraCoins += Math.trunc(bc);
        }
        battleSyncPatches.push({ round: m.round, seat: seatKey, leakedPatched: leakedCount, extraCoins });
        pp.leaked = [];
        pp.perfect = true;
        if (want.killed != null) {
          pp.killed = want.killed;
          if (typeof res.killed === 'number') res.killed = want.killed;
        }
        if (extraCoins > 0) pp.coins = (Number(pp.coins) || 0) + extraCoins;
      }
      return res;
    };
    return b;
  };

  let readyBefore = 0;
  let infoDone = false;
  const drive = (pred, maxSteps = 5e5) => {
    for (let i = 0; i < maxSteps; i++) {
      if (replayMode && m.phase === 'SETTLE' && m.round < cfg.until && m.round > settleSyncedRound) {
        settleSyncedRound = m.round;
        const rr = recRoundRows.get(m.round)?.seats;
        if (rr) {
          for (const ps of m.players.values()) {
            const sk = `s${ps.seat}`;
            const want = rr[sk];
            if (want && want.alive === true && ps.alive && ps.lp !== want.lp) {
              settleSyncPatches.push({ round: m.round, seat: sk, from: ps.lp, to: want.lp });
              ps.lp = want.lp;
            }
          }
        }
      }
      if (pred() || summary) return pred();
      for (const ps of m.players.values()) {
        if (ps.left) continue;
        if (infoDone && m.phase === 'INFO_CHECK' && !ps.infoReady) {
          m.handle(ps.playerId, { t: 'g.infoReady' });
        }
      }
      if (replayMode && m.phase === 'PREP' && m.round < readyBefore && m.round > leaveCheckedRound) {
        leaveCheckedRound = m.round;
        const rr = recRoundRows.get(m.round)?.seats;
        const fought = battleSeatsByRound.get(m.round);
        if (rr) {
          for (const ps of m.players.values()) {
            const sk = `s${ps.seat}`;
            if (ps.alive && !ps.left && rr[sk]?.alive === false && !fought?.has(sk)) {
              leavePatches.push({ round: m.round, seat: sk });
              m.onLeave(ps.playerId);
            }
          }
        }
      }
      for (const ps of m.players.values()) {
        if (ps.left) continue;
        if (m.phase === 'PREP' && m.round < readyBefore && ps.alive && !ps.ready) {
          if (!ps.tempEmpty) ps.resolveTemp();
          m.handle(ps.playerId, { t: 'g.ready', ready: true });
        }
      }
      if (pred() || summary) return pred();
      if (!sched.runNext()) return pred();
    }
    return pred();
  };

  const toRound = (r) => {
    readyBefore = r;
    return drive(() => m.round > r || (m.round === r && (m.phase === 'SP_DRAFT' || m.phase === 'PREP')))
      && m.round === r;
  };
  const toPrep = (r) => {
    readyBefore = r;
    return drive(() => m.round > r || (m.round === r && m.phase === 'PREP'))
      && m.phase === 'PREP' && m.round === r;
  };

  m.start();

  // Phase 1: replay historical R0..R(until-1) actions across all 4 seats.
  let shopsOk = 0;
  let shopsDiff = 0;
  const shopDiffSamples = [];
  let actionsReplayed = 0;
  let replayError = null;
  const acts = rec.actions || [];
  const handledCardIdx = new Set();
  for (let i = 0; i < acts.length; i++) {
    if (handledCardIdx.has(i)) continue;
    const a = acts[i];
    if (cfg.humanR15 ? a.r > cfg.until : a.r >= cfg.until) break;
    const ps = m.players.get(pid(a.s));
    if (!ps) {
      replayError = `unknown seat ${a.s}`;
      break;
    }
    if (a.a === 'loadout' && a.r === 0) {
      const res = m.setLoadout(ps.playerId, a.loadout, a.ops);
      if (res?.error) {
        replayError = `R0 ${a.s} loadout ${res.error}`;
        break;
      }
      actionsReplayed++;
      continue;
    }
    if (!infoDone) infoDone = true;
    if (a.a === 'band') {
      drive(() => m.phase === 'BAND_DRAFT');
      let guard = 0;
      while (m.phase === 'BAND_DRAFT' && m.draftTurn() !== ps.playerId && guard++ < 8) {
        m.handle(m.draftTurn(), { t: 'g.bandSkip' });
      }
      const res = m.handle(ps.playerId, { t: 'g.band', bandId: a.id });
      if (res?.error) {
        replayError = `R0 ${a.s} band ${a.id}: ${res.error}`;
        break;
      }
    } else if (a.a === 'card') {
      readyBefore = a.r;
      if (!drive(() => m.round > a.r || (m.phase === 'SP_DRAFT' && m.round === a.r)) || m.phase !== 'SP_DRAFT') {
        replayError = `R${a.r} ${a.s} card: no SP_DRAFT`;
        break;
      }
      // Play all recorded card picks for this round in the live match's spTurn() order.
      while (m.phase === 'SP_DRAFT' && m.round === a.r) {
        const turnPid = m.spTurn();
        if (!turnPid) break;
        const turnSeat = `s${m.players.get(turnPid)?.seat}`;
        let matchIdx = -1;
        for (let j = i; j < acts.length && acts[j].r === a.r; j++) {
          if (!handledCardIdx.has(j) && acts[j].a === 'card' && acts[j].s === turnSeat) {
            matchIdx = j;
            break;
          }
        }
        if (matchIdx < 0) break;
        const ca = acts[matchIdx];
        handledCardIdx.add(matchIdx);
        if (replayMode && (cfg.humanR15 ? m.round <= cfg.until : m.round < cfg.until) && ca.kind && ca.id) {
          const curCard = m.sp?.cards?.[ca.idx];
          if (!curCard || curCard.kind !== ca.kind || curCard.id !== ca.id) {
            let syncedCard = null;
            if (ca.kind === 'item') {
              const itemRec = m.gd.item(ca.id);
              syncedCard = {
                idx: ca.idx,
                kind: 'item',
                family: 'shop',
                id: ca.id,
                name: itemRec?.name || ca.id,
                desc: '',
                tier: itemRec?.tier ?? null,
              };
            } else if (ca.kind === 'bounty') {
              const bountyList = Array.isArray(m.gd.choices?.cards?.bounty) ? m.gd.choices.cards.bounty : [];
              const bountyRec = bountyList.find((c) => c.effectId === ca.id) || {};
              syncedCard = {
                ...bountyRec,
                idx: ca.idx,
                kind: 'bounty',
                family: 'bounty',
                id: ca.id,
              };
            } else if (ca.kind === 'tactic') {
              const eff = m.gd.effect(ca.id);
              syncedCard = {
                idx: ca.idx,
                kind: 'tactic',
                family: 'tactic',
                id: ca.id,
                name: eff?.name || ca.id,
                desc: eff?.desc || '',
                team: !!eff?.team,
              };
            }
            if (syncedCard && m.sp?.cards) {
              while (m.sp.cards.length <= ca.idx) m.sp.cards.push(null);
              m.sp.cards[ca.idx] = syncedCard;
              cardSyncPatches.push({
                round: ca.r,
                seat: ca.s,
                idx: ca.idx,
                from: curCard ? `${curCard.kind}:${curCard.id}` : null,
                to: `${ca.kind}:${ca.id}`,
              });
            }
          }
        }
        const res = m.handle(turnPid, { t: 'g.choice', idx: ca.idx });
        if (res?.error) {
          replayError = `R${ca.r} ${ca.s} card ${ca.idx}: ${res.error}`;
          break;
        }
        actionsReplayed++;
        drive(() => m.phase !== 'SP_DRAFT' || m.round !== a.r || m.spTurn() !== turnPid);
      }
      if (replayError) break;
      continue;
    } else if (a.a === 'shop') {
      const next = acts[i + 1];
      if (!toRound(a.r)) {
        replayError = `R${a.r} ${a.s} shop: failed to reach round`;
        break;
      }
      if (!(next?.a === 'shop' && next.s === a.s && next.after)) {
        const allNull = Array.isArray(a.ids) && a.ids.every((x) => x == null);
        if (!allNull) {
          const ids = ps.shop.slots.map((x) => (x ? x.id : null));
          if (JSON.stringify(ids) === JSON.stringify(a.ids)) {
            shopsOk++;
          } else {
            shopsDiff++;
            if (shopDiffSamples.length < 5) {
              shopDiffSamples.push({ r: a.r, s: a.s, got: ids, want: a.ids });
            }
          }
        }
      }
    } else if (a.a === 'gain' || a.a === 'autoplay' || a.a === 'rehearsal') {
      // observations only
    } else if (a.a === 'loadout') {
      if (!toRound(a.r)) {
        replayError = `R${a.r} ${a.s} loadout: no round`;
        break;
      }
      const res = m.setLoadout(ps.playerId, a.loadout, a.ops);
      if (res?.error) {
        replayError = `R${a.r} ${a.s} loadout: ${res.error}`;
        break;
      }
    } else if (PS_CALLS[a.a]) {
      if (!toPrep(a.r)) {
        replayError = `R${a.r} ${a.s} ${a.a}: failed to reach PREP`;
        break;
      }
      const [fn, args] = PS_CALLS[a.a](a);
      const findById = (wantId, { item = false } = {}) => {
        if (!wantId) return null;
        const pool = item
          ? [...(ps.hand || []), ...(ps.temp || [])].filter((p) => p?.kind === 'item')
          : ps.allChess().filter((p) => p?.kind === 'chess');
        return pool.find((p) => p.id === wantId) || null;
      };
      if (a.a === 'equip' && a.item) {
        const itemLoc = ps.find(args[0]);
        if (!itemLoc || itemLoc.piece?.id !== a.item) {
          const altItem = findById(a.item, { item: true });
          if (altItem) {
            uidSyncPatches.push({ round: a.r, seat: a.s, action: 'equip.item', from: args[0], to: altItem.uid, id: a.item });
            args[0] = altItem.uid;
          }
        }
        const tgtLoc = ps.find(args[1]);
        if (!tgtLoc || (a.id && tgtLoc.piece?.id !== a.id)) {
          const altTgt = findById(a.id);
          if (altTgt) {
            uidSyncPatches.push({ round: a.r, seat: a.s, action: 'equip.target', from: args[1], to: altTgt.uid, id: a.id });
            args[1] = altTgt.uid;
          }
        }
      } else if (['sell', 'move', 'destroy', 'unequip'].includes(a.a) && a.id) {
        const loc = ps.find(args[0]);
        if (!loc || loc.piece?.id !== a.id) {
          const alt = findById(a.id, { item: a.a === 'destroy' || a.a === 'unequip' });
          if (alt) {
            uidSyncPatches.push({ round: a.r, seat: a.s, action: a.a, from: args[0], to: alt.uid, id: a.id });
            args[0] = alt.uid;
          }
        }
      }
      let res = ps[fn](...args);
      if (res?.error === 'NO_FUNDS' && ['buy', 'refresh', 'levelUp'].includes(a.a)) {
        const needed = Number(a.price ?? 0) || 0;
        const delta = needed - ps.funds;
        if (delta > 0 && delta <= 6) {
          fundsSyncPatches.push({ round: a.r, seat: a.s, action: a.a, delta });
          ps.funds += delta;
          res = ps[fn](...args);
        }
      }
      if (res?.error) {
        replayError = `R${a.r} ${a.s} ${a.a}: ${res.error}${res.detail ? ` (${res.detail})` : ''}`;
        break;
      }
    } else {
      replayError = `R${a.r} ${a.s} unknown action ${a.a}`;
      break;
    }
    actionsReplayed++;
  }

  if (!replayError) {
    infoDone = true;
    toPrep(cfg.until);
  }

  const tps = m.players.get(targetPid);
  const recPrev = (rec.rounds || []).find((r) => r.r === cfg.until - 1)?.seats?.[cfg.seat] || null;
  const recCur = (rec.rounds || []).find((r) => r.r === cfg.until)?.seats?.[cfg.seat] || null;
  const recFinalRow = (rec.rounds || []).filter((r) => r.seats?.[cfg.seat]).at(-1)?.seats?.[cfg.seat] || null;

  const equippedCount = (ps) => [...ps.board.values()]
    .filter((p) => p?.kind === 'chess')
    .reduce((n, p) => n + (p.items?.length || 0), 0);

  const handoff = {
    phase: m.phase,
    round: m.round,
    seat: cfg.seat,
    band: tps.bandId,
    actionsReplayed,
    shopsOk,
    shopsDiff,
    shopDiffSamples,
    battleSyncPatches,
    leavePatches,
    settleSyncPatches,
    fundsSyncPatches,
    uidSyncPatches,
    cardSyncPatches,
    replayError,
    got: {
      lp: tps.lp,
      level: tps.shop.level,
      funds: tps.funds,
      totalLayers: sumLayers(tps.layers),
      perBond: Object.fromEntries(Object.entries(tps.layers || {}).filter(([, v]) => (Number(v) || 0) > 0)),
      topBonds: topBonds(tps.layers),
      handCount: tps.hand.filter(Boolean).length,
      boardCount: [...tps.board.values()].filter((p) => p?.kind === 'chess').length,
      equippedItems: equippedCount(tps),
    },
    recPrevEnd: recPrev ? {
      lp: recPrev.lp,
      level: recPrev.level,
      funds: recPrev.funds,
      totalLayers: recPrev.layers,
    } : null,
    recCurEndRef: recCur ? {
      lp: recCur.lp,
      level: recCur.level,
      funds: recCur.funds,
      totalLayers: recCur.layers,
    } : null,
  };

  console.log(`=== CHECKPOINT ${cfg.id || path.basename(cfg.record)} (${cfg.seat} R${cfg.until}->end, rehearsal=${cfg.rehearsal}) ===`);
  console.log(`Hand-off: ${handoff.phase} R${handoff.round} | actions=${actionsReplayed} | shopsOk=${shopsOk} shopsDiff=${shopsDiff} | sync(b=${battleSyncPatches.length},lv=${leavePatches.length},lp=${settleSyncPatches.length},g=${fundsSyncPatches.length},u=${uidSyncPatches.length},c=${cardSyncPatches.length}) | err=${replayError}`);
  if (battleSyncPatches.length) {
    console.log(`  battle sync: ${battleSyncPatches.map((p) => `R${p.round} ${p.seat} -${p.leakedPatched}L`).join(', ')}`);
  }
  if (leavePatches.length) {
    console.log(`  leave sync: ${leavePatches.map((p) => `R${p.round} ${p.seat}`).join(', ')}`);
  }
  if (settleSyncPatches.length) {
    console.log(`  settle LP sync: ${settleSyncPatches.map((p) => `R${p.round} ${p.seat} ${p.from}->${p.to}`).join(', ')}`);
  }
  if (fundsSyncPatches.length) {
    console.log(`  funds sync: ${fundsSyncPatches.map((p) => `R${p.round} ${p.seat} ${p.action} +${p.delta}g`).join(', ')}`);
  }
  console.log(`  PRTS start (R${cfg.until} prep): LP=${handoff.got.lp} lv=${handoff.got.level} funds=${handoff.got.funds} L=${handoff.got.totalLayers} board=${handoff.got.boardCount} hand=${handoff.got.handCount} items=${handoff.got.equippedItems} [${handoff.got.topBonds.join(', ')}]`);
  if (handoff.recPrevEnd) {
    console.log(`  Human R${cfg.until - 1} end:       LP=${handoff.recPrevEnd.lp} lv=${handoff.recPrevEnd.level} funds=${handoff.recPrevEnd.funds} L=${handoff.recPrevEnd.totalLayers}`);
  }
  if (shopDiffSamples.length) {
    console.log(`  Shop diffs (first ${shopDiffSamples.length}):`, JSON.stringify(shopDiffSamples));
  }

  if (cfg.strict && (replayError || shopsDiff > 0)) {
    m.dispose();
    const out = { cfg, handoff, failed: true, elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)) };
    if (cfg.outFile) {
      fs.mkdirSync(path.dirname(path.resolve(cfg.outFile)), { recursive: true });
      fs.writeFileSync(cfg.outFile, JSON.stringify(out, null, 2));
    }
    process.exitCode = 1;
    return out;
  }

  if (cfg.humanR15) {
    const recFinalRowH = (rec.rounds || []).filter((r) => r.seats?.[cfg.seat]).at(-1)?.seats?.[cfg.seat] || null;
    const handoffH = {
      phase: m.phase,
      round: m.round,
      seat: cfg.seat,
      band: tps.bandId,
      actionsReplayed,
      shopsOk,
      shopsDiff,
      shopDiffSamples,
      battleSyncPatches,
      leavePatches,
      settleSyncPatches,
      fundsSyncPatches,
      uidSyncPatches,
      cardSyncPatches,
      replayError,
    };
    console.log(`=== HUMAN R15 ${cfg.id || path.basename(cfg.record)} (${cfg.seat} R${cfg.until}, rehearsal=${cfg.rehearsal}) ===`);
    console.log(`Replay: ${handoffH.phase} R${handoffH.round} | actions=${actionsReplayed} | shopsOk=${shopsOk} shopsDiff=${shopsDiff} | err=${replayError}`);
    let uv37BossRehearsal = null;
    let prepEndChecksH = [];
    let realEnd = null;
    if (!replayError && m.phase === 'PREP' && m.round === cfg.until) {
      uv37BossRehearsal = rehearseBossBothWays(m, tps);
      const shadowPre = prtsPrepEndState(m, tps, tps.board, { applyRig: false, allowBoss: true });
      for (const ps of m.players.values()) {
        if (ps.left || !ps.alive) continue;
        if (!ps.tempEmpty) ps.resolveTemp();
        if (!ps.ready) m.handle(ps.playerId, { t: 'g.ready', ready: true });
      }
      drive(() => m.phase !== 'PREP' || m.round > cfg.until, 5e4);
      const realActive = sumActiveLayers(tps.bonds, tps.layers);
      const realTotal = sumLayers(tps.layers);
      const realFunds = Number(tps.funds) || 0;
      const diffs = [];
      if (shadowPre && !shadowPre.cannotBuild) {
        const allBonds = new Set([...Object.keys(shadowPre.layers || {}), ...Object.keys(tps.layers || {})]);
        for (const b of allBonds) {
          const sv = shadowPre.layers?.[b] || 0;
          const rv = tps.layers?.[b] || 0;
          if (sv !== rv) diffs.push(`${b}:${sv}!=${rv}`);
        }
      }
      prepEndChecksH = [{
        round: cfg.until,
        ok: !!shadowPre && !shadowPre.cannotBuild && diffs.length === 0 && shadowPre.activeLayers === realActive && shadowPre.funds === realFunds,
        shadowActive: shadowPre?.activeLayers ?? null,
        realActive,
        shadowFunds: shadowPre?.funds ?? null,
        realFunds,
        diffs,
      }];
      realEnd = {
        totalLayers: realTotal,
        activeLayers: realActive,
        perBond: Object.fromEntries(Object.entries(tps.layers || {}).filter(([, v]) => (Number(v) || 0) > 0)),
        activeBonds: Object.fromEntries(Object.entries(tps.bonds || {}).filter(([, b]) => b?.active).map(([k]) => [k, tps.layers?.[k] || 0])),
        lp: tps.lp,
        level: tps.shop.level,
        funds: realFunds,
        board: [...tps.board.values()].filter((p) => p?.kind === 'chess').map((p) => p.id),
      };
      console.log(`  Boss rehearsal (asToday):    kill=${uv37BossRehearsal?.asToday?.killTime}s dmg=${uv37BossRehearsal?.asToday?.ownBossDamage}/${uv37BossRehearsal?.asToday?.totalBossDamage} pool=${uv37BossRehearsal?.asToday?.poolMax} cold=${uv37BossRehearsal?.asToday?.coldMs}ms warm=${uv37BossRehearsal?.asToday?.warmMeanMs}ms`);
      console.log(`  Boss rehearsal (withPrepEnd): kill=${uv37BossRehearsal?.withPrepEnd?.killTime}s dmg=${uv37BossRehearsal?.withPrepEnd?.ownBossDamage}/${uv37BossRehearsal?.withPrepEnd?.totalBossDamage} pool=${uv37BossRehearsal?.withPrepEnd?.poolMax} cold=${uv37BossRehearsal?.withPrepEnd?.coldMs}ms warm=${uv37BossRehearsal?.withPrepEnd?.warmMeanMs}ms verifiedPatch=${uv37BossRehearsal?.verifiedPatch}`);
      console.log(`  EndPrep active=${realActive} total=${realTotal} vs record=${recFinalRowH?.layers ?? 'n/a'} parity=${prepEndChecksH[0].ok}`);
    }
    const buildDiagH = getPrtsPrepEndBuildDiag();
    const elapsedSecH = Number(((Date.now() - t0) / 1000).toFixed(2));
    m.dispose();
    const outH = {
      cfg,
      humanR15: true,
      handoff: handoffH,
      uv37BossRehearsal,
      prepEndChecks: prepEndChecksH,
      prepEndMismatches: prepEndChecksH.filter((c) => !c.ok).length,
      step1Gate: {
        evalBuildFailuresGlobal: buildDiagH.count,
        evalBuildFailureSamplesGlobal: buildDiagH.samples,
      },
      final: realEnd,
      humanFinal: recFinalRowH ? {
        totalLayers: recFinalRowH.layers,
        lp: recFinalRowH.lp,
        level: recFinalRowH.level,
        victory: !!rec.result?.victory,
        roundsPassed: rec.result?.roundsPassed ?? 0,
        teamLp: rec.result?.teamLp ?? null,
      } : null,
      errors: errors.slice(0, 10),
      elapsedSec: elapsedSecH,
    };
    if (cfg.outFile) {
      fs.mkdirSync(path.dirname(path.resolve(cfg.outFile)), { recursive: true });
      fs.writeFileSync(cfg.outFile, JSON.stringify(outH, null, 2));
    }
    if (cfg.strict && (replayError || shopsDiff > 0)) process.exitCode = 1;
    return outH;
  }

  if (cfg.dryHandoff) {
    m.dispose();
    const out = { cfg, handoff, dryHandoff: true, elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)) };
    if (cfg.outFile) {
      fs.mkdirSync(path.dirname(path.resolve(cfg.outFile)), { recursive: true });
      fs.writeFileSync(cfg.outFile, JSON.stringify(out, null, 2));
    }
    return out;
  }

  // Phase 2: disable historical battle sync and flip non-left seats to native PRTS.
  replayMode = false;
  const labelOf = (id) => `${m.gd.isGolden(id) ? '*' : ''}${m.gd.chess(id)?.name || id}`;
  const engHandoff = prtsEngineState(m, tps);
  handoff.diag = {
    board: [...tps.board.values()].filter((p) => p?.kind === 'chess').map((p) => ({ uid: p.uid, id: p.id, name: labelOf(p.id) })),
    hand: (tps.hand || []).filter((p) => p?.kind === 'chess').map((p) => ({ uid: p.uid, id: p.id, name: labelOf(p.id) })),
    engine: {
      active: engHandoff.active,
      lpDanger: engHandoff.lpDanger,
      engine: engHandoff.engine ? labelOf(engHandoff.engine.id) : null,
      retriggers: (engHandoff.retriggers || []).map((r) => labelOf(r.id)),
    },
    judgeOrder: prtsJudgeOrder(m, tps),
    anchorsQuiet: prtsAnchorsQuiet(m, tps),
    mates: (m.order || []).map((p) => {
      const lr = m.lastResults?.get?.(p.playerId);
      return {
        seat: p.seat,
        name: p.name,
        alive: p.alive !== false,
        lp: p.lp,
        leakSig: p._botLeakSignal ?? null,
        lastPerfect: lr?.perfect ?? null,
        lastLeaks: Array.isArray(lr?.leaked) ? lr.leaked.filter((l) => l && l.counted !== false).length : 0,
      };
    }),
  };

  const planByRound = new Map();
  m.onBotTrace = (entry) => {
    if (!entry || entry.seat !== cfg.seat || entry.stage !== 'PLANNER') return;
    planByRound.set(entry.round, {
      goal: entry.goal || null,
      reason: entry.reason || null,
      top: Array.isArray(entry.plannerTop) ? entry.plannerTop.slice(0, 4) : [],
      branches: Array.isArray(entry.plannerBranches) ? entry.plannerBranches : [],
      funnel: entry.plannerFunnel || null,
    });
  };

  const diagSells = [];
  const soldImprovingCopiers = [];
  const origSell = tps.sell.bind(tps);
  tps.sell = (uid) => {
    const loc = tps.find?.(uid);
    const piece = loc?.piece || null;
    // Amendment v2.5 Part F: check sold prep-end copiers using the corrected evaluator BEFORE removing them.
    if (m.round === m.gd.hiddenRound && piece?.kind === 'chess') {
      const rec = m.gd.chess(piece.id);
      if (rec && classifyEngineRole(m.gd, rec).isCopyPrepFin) {
        const curEval = evalPrtsPrepEndExact(m, tps, tps.board);
        if (curEval && !curEval.cannotBuild) {
          if (loc.area === 'hand' || loc.area === 'temp') {
            const mv = findBestSingleBoardMove(m, tps, { onlyIncomingUids: new Set([piece.uid]), curO: curEval.activeLayers });
            if (mv && mv.oAfter > curEval.activeLayers) {
              soldImprovingCopiers.push({
                id: piece.id,
                uid: piece.uid,
                area: loc.area,
                oBefore: curEval.activeLayers,
                oAfter: mv.oAfter,
                r: mv.r,
                c: mv.c,
                dir: mv.dir,
              });
            }
          } else if (loc.area === 'board') {
            const { sm: csm, sps: csps } = forkShadow(m, tps);
            csps.ready = false;
            const cr = csps.sell(piece.uid);
            if (cr?.ok !== false && !cr?.error) {
              const afterEval = evalPrtsPrepEndExact(csm, csps, csps.board);
              if (afterEval && !afterEval.cannotBuild && afterEval.activeLayers < curEval.activeLayers) {
                soldImprovingCopiers.push({
                  id: piece.id,
                  uid: piece.uid,
                  area: loc.area,
                  oBefore: curEval.activeLayers,
                  oAfter: afterEval.activeLayers,
                });
              }
            }
          }
        }
      }
    }
    const res = origSell(uid);
    if (piece?.kind === 'chess' && res?.ok !== false && diagSells.length < 150) {
      const rec = m.gd.chess(piece.id);
      const base = m.gd.baseIdOf(piece.id);
      const bonds = rec?.bonds || [];
      const tier = m.gd.tierOf(piece.id) || 1;
      const notable = tier >= 4
        || m.gd.isGolden(piece.id)
        || base === 'chess_char_5_10_a'
        || base === 'chess_char_5_11_a'
        || bonds.includes('yanShip')
        || bonds.includes('investShip');
      if (notable) {
        const rawStack = (new Error().stack || '').split('\n').slice(2).find((l) => l.includes('botPrts'))?.trim() || 'other';
        const shortCaller = rawStack.replace(/^.*server\/match\//, '').slice(0, 120);
        diagSells.push({ r: m.round, uid, id: piece.id, name: labelOf(piece.id), from: loc?.area || '?', caller: shortCaller });
      }
    }
    return res;
  };

  // Action log of the tested seat on the real match (the planner's shadow matches use other PlayerState objects):
  // every shop action in order with the funds before and after, the shop a refresh or level-up showed, and a snapshot
  // at the seat's first action of each round (what it held after the round-start grants). Read-only; capped.
  const ACTION_LOG_MAX = 6000;
  const actionLog = [];
  const loggedRounds = new Set();
  const shopIds = () => (tps.shop?.slots || []).map((s) => (s && !s.sold ? s.id : null));
  const idOfUid = (uid) => tps.find?.(uid)?.piece?.id ?? null;
  const totalLayersNow = () => Object.values(tps.layers || {}).reduce((s, n) => s + (Number(n) || 0), 0);
  const logRoundStart = () => {
    if (loggedRounds.has(m.round) || actionLog.length >= ACTION_LOG_MAX) return;
    loggedRounds.add(m.round);
    actionLog.push({
      r: m.round,
      a: 'start',
      funds: tps.funds,
      level: tps.shop?.level ?? null,
      shop: shopIds(),
      hand: (tps.hand || []).filter(Boolean).map((p) => p.id),
      temp: (tps.temp || []).filter(Boolean).map((p) => p.id),
      board: [...tps.board.values()].map((p) => ({ id: p.id, items: (p.items || []).map((i) => i.id) })),
      layers: { ...(tps.layers || {}) },
    });
  };
  const logAction = (name, describe, after) => {
    const orig = tps[name];
    if (typeof orig !== 'function') return;
    const bound = orig.bind(tps);
    tps[name] = (...args) => {
      logRoundStart();
      const pre = describe ? describe(args) : {};
      const f0 = tps.funds;
      const res = bound(...args);
      if (actionLog.length < ACTION_LOG_MAX) {
        actionLog.push({
          r: m.round,
          a: name,
          ...pre,
          ...(after ? after() : {}),
          ok: res?.ok !== false,
          f0,
          f1: tps.funds,
          hand: (tps.hand || []).filter(Boolean).length,
          layers: totalLayersNow(),
        });
      }
      return res;
    };
  };
  logAction('buy', ([slot]) => ({ id: tps.shop?.slots?.[slot]?.id ?? null }));
  logAction('sell', ([uid]) => ({ id: idOfUid(uid) }));
  logAction('refresh', null, () => ({ shop: shopIds() }));
  logAction('levelUp', null, () => ({ to: tps.shop?.level ?? null, shop: shopIds() }));
  logAction('freeze');
  logAction('destroy', ([uid]) => ({ id: idOfUid(uid) }));
  logAction('equip', ([itemUid, targetUid]) => ({ item: idOfUid(itemUid), id: idOfUid(targetUid) }));
  logAction('pickReward', ([idx]) => {
    const offer = tps.offers?.[0] || tps.shop?.rewardOffer;
    const slots = offer?.slots || [];
    return { source: offer?.source ?? null, pick: slots[idx]?.id ?? null, offer: slots.map((s) => s?.id ?? null) };
  });

  // Stage E read-only telemetry: overflow lost above cap, pre-end unspent funds/loose items, and exact shadow endPrep parity.
  const overflowByRound = new Map();
  const origAddLayers = tps.addLayers.bind(tps);
  tps.addLayers = (bondId, n, opts) => {
    const canAdd = m.gd.bond(bondId) && Number.isFinite(n) && n > 0 && (!opts?.requireActive || tps.bonds?.[bondId]?.active);
    const want = canAdd ? Math.floor(n) : 0;
    const added = origAddLayers(bondId, n, opts);
    if (want > added) {
      overflowByRound.set(m.round, (overflowByRound.get(m.round) || 0) + (want - added));
    }
    return added;
  };

  const preEndByRound = new Map();
  const preBattleLpByRound = new Map();
  const prepEndChecks = [];
  let uv37BossRehearsal = null;
  let realisedSig = null;
  const origEndPrep = m.endPrep.bind(m);
  m.endPrep = () => {
    const r = m.round;
    if (r >= cfg.until && m.phase === 'PREP') {
      preBattleLpByRound.set(r, {
        seatLp: tps.lp,
        teamLp: m.teamLp ?? null,
        seatLps: (m.order || []).map((p) => ({ seat: p.seat, name: p.name, lp: p.lp, alive: p.alive !== false })),
      });
    }
    let shadow = null;
    const checkThis = r >= cfg.until && tps.alive && m.phase === 'PREP';
    if (checkThis) {
      const looseItemsArr = (tps.hand || []).filter((p) => p?.kind === 'item');
      let looseItemsWithLegalCarrier = 0;
      for (const it of looseItemsArr) {
        const iRec = m.gd.item(it.id);
        if (!iRec) continue;
        const forbidsDiy = itemForbidsDiy(iRec);
        const hasCarrier = [...tps.board.values()].some((p) => (
          p?.kind === 'chess'
          && !(forbidsDiy && chessIsDiy(m.gd.chess(p.id)))
          && hasFreeEquipSlot(m, tps, p, iRec)
        ));
        if (hasCarrier) looseItemsWithLegalCarrier++;
      }
      let benchedItemsWithLegalFieldedCarrier = 0;
      const benchedItemsList = [];
      const benchedItemsReport = [];
      let copierCheck = null;
      const preEndShadow = evalPrtsPrepEndExact(m, tps, tps.board);
      const preEndO = preEndShadow?.activeLayers ?? 0;
      const freeHandNow = (tps.hand || []).filter((x) => !x).length;
      for (const bp of tps.hand || []) {
        if (!bp || bp.kind !== 'chess' || !(bp.items?.length > 0)) continue;
        const legalCarried = bp.items.filter((it) => {
          const iRec = m.gd.item(it.id);
          if (!iRec) return false;
          const forbidsDiy = itemForbidsDiy(iRec);
          return [...tps.board.values()].some((p) => (
            p?.kind === 'chess'
            && !(forbidsDiy && chessIsDiy(m.gd.chess(p.id)))
            && hasFreeEquipSlot(m, tps, p, iRec)
          ));
        });
        if (!legalCarried.length) continue;
        for (const it of legalCarried) {
          benchedItemsWithLegalFieldedCarrier++;
          benchedItemsList.push(`${bp.id}:${it.id}`);
        }
        const itemIds = bp.items.map((x) => x.id);
        if (freeHandNow + 1 < bp.items.length) {
          benchedItemsReport.push({
            pieceId: bp.id,
            items: itemIds,
            reason: 'no_hand_room',
            oBefore: preEndO,
            oAfter: null,
            oCost: null,
          });
        } else {
          const { sm: bsm, sps: bsps } = forkShadow(m, tps);
          bsps.ready = false;
          const itemUids = bp.items.map((x) => x.uid);
          const sellRes = bsps.sell(bp.uid);
          if (sellRes?.ok !== false && !sellRes?.error) {
            equipLastPrepByExactO(bsm, bsps, { equipZeroGain: true });
            const oAfterEval = evalPrtsPrepEndExact(bsm, bsps, bsps.board);
            const oAfter = (oAfterEval && !oAfterEval.cannotBuild) ? oAfterEval.activeLayers : null;
            const stranded = itemUids.some((iuid) => {
              const iLoc = bsps.find(iuid);
              if (!iLoc || (iLoc.area !== 'hand' && iLoc.area !== 'temp')) return false;
              const iRec = m.gd.item(iLoc.piece?.id);
              if (!iRec) return false;
              const forbidsDiy = itemForbidsDiy(iRec);
              return [...bsps.board.values()].some((p) => (
                p?.kind === 'chess'
                && !(forbidsDiy && chessIsDiy(m.gd.chess(p.id)))
                && hasFreeEquipSlot(bsm, bsps, p, iRec)
              ));
            });
            benchedItemsReport.push({
              pieceId: bp.id,
              items: itemIds,
              reason: oAfter == null ? 'eval_cannot_build' : (oAfter < preEndO ? 'sale_lowers_O' : (stranded ? 'item_stranded' : 'no_gain_or_other')),
              oBefore: preEndO,
              oAfter,
              oCost: oAfter == null ? null : (preEndO - oAfter),
            });
          } else {
            benchedItemsReport.push({
              pieceId: bp.id,
              items: itemIds,
              reason: `sell_failed:${sellRes?.error || 'unknown'}`,
              oBefore: preEndO,
              oAfter: null,
              oCost: null,
            });
          }
        }
      }
      if (r === m.gd.hiddenRound) {
        const handCopiers = (tps.hand || []).filter((p) => {
          if (!p || p.kind !== 'chess') return false;
          const rec = m.gd.chess(p.id);
          return !!rec && classifyEngineRole(m.gd, rec).isCopyPrepFin;
        });
        const improvingInHand = [];
        for (const hc of handCopiers) {
          const mv = findBestSingleBoardMove(m, tps, { onlyIncomingUids: new Set([hc.uid]), curO: preEndO });
          if (mv && mv.oAfter > preEndO) {
            improvingInHand.push({
              id: hc.id,
              uid: hc.uid,
              oBefore: preEndO,
              oAfter: mv.oAfter,
              kind: mv.kind,
              outId: mv.outPiece?.id ?? null,
              r: mv.r,
              c: mv.c,
              dir: mv.dir,
            });
          }
        }
        const soldCopiers = actionLog
          .filter((e) => e.r === r && e.a === 'sell' && e.ok !== false && e.id && classifyEngineRole(m.gd, m.gd.chess(e.id)).isCopyPrepFin)
          .map((e) => e.id);
        copierCheck = {
          ok: improvingInHand.length === 0 && soldImprovingCopiers.length === 0,
          handCopiers: handCopiers.map((p) => p.id),
          improvingInHand,
          soldCopiers,
          soldImprovingCopiers,
        };
      }
      preEndByRound.set(r, {
        funds: tps.funds,
        looseItems: looseItemsArr.map((p) => p.id),
        looseItemsWithLegalCarrier,
        benchedItemsWithLegalFieldedCarrier,
        benchedItemsList,
        benchedItemsReport,
        copierCheck,
        boardCount: [...tps.board.values()].filter((p) => p?.kind === 'chess').length,
      });
      shadow = preEndShadow;
      if (r === m.gd.hiddenRound && !uv37BossRehearsal) {
        realisedSig = cheapStateSig(tps);
        uv37BossRehearsal = rehearseBossBothWays(m, tps, { warmReps: 0 });
      }
    }
    origEndPrep();
    if (checkThis) {
      const realLayers = { ...(tps.layers || {}) };
      const realActive = sumActiveLayers(tps.bonds, tps.layers);
      const realFunds = Number(tps.funds) || 0;
      const diffs = [];
      if (shadow) {
        const allBonds = new Set([...Object.keys(shadow.layers || {}), ...Object.keys(realLayers)]);
        for (const b of allBonds) {
          const sv = shadow.layers?.[b] || 0;
          const rv = realLayers[b] || 0;
          if (sv !== rv) diffs.push(`${b}:${sv}!=${rv}`);
        }
      }
      const ok = !!shadow
        && diffs.length === 0
        && shadow.activeLayers === realActive
        && shadow.funds === realFunds;
      prepEndChecks.push({
        round: r,
        ok,
        shadowActive: shadow?.activeLayers ?? null,
        realActive,
        shadowFunds: shadow?.funds ?? null,
        realFunds,
        diffs,
      });
    }
  };

  const computeWindowShop = (r) => {
    let shopsSeen = 0;
    let emptyShops = 0;
    let affordableOpsPassed = 0;
    let paidRefreshesWithBuyable = 0;
    let curSlots = [];
    let boughtThisShop = false;
    const countAffordable = (funds) => {
      let count = 0;
      for (const id of curSlots) {
        if (!id || !m.gd.chess(id)) continue;
        const base = m.gd.baseIdOf(id);
        const price = m.gd.chessPrice(base);
        if (Number.isFinite(price) && price <= funds) count++;
      }
      return count;
    };
    const closeShop = (funds) => {
      if (!curSlots.length) return;
      if (!boughtThisShop) emptyShops++;
      affordableOpsPassed += countAffordable(funds);
    };
    const rActs = actionLog.filter((e) => e.r === r);
    let lastFunds = 0;
    for (const e of rActs) {
      if (e.a === 'start') {
        curSlots = Array.isArray(e.shop) ? e.shop.slice() : [];
        boughtThisShop = false;
        shopsSeen++;
        lastFunds = e.funds ?? 0;
      } else if (e.a === 'buy' && e.ok !== false && e.id) {
        const idx = curSlots.indexOf(e.id);
        if (idx >= 0) curSlots[idx] = null;
        boughtThisShop = true;
        lastFunds = e.f1 ?? lastFunds;
      } else if (e.a === 'refresh' && e.ok !== false) {
        const aff = countAffordable(e.f0 ?? lastFunds);
        if ((e.f0 ?? 0) > (e.f1 ?? 0) && aff > 0) paidRefreshesWithBuyable++;
        closeShop(e.f0 ?? lastFunds);
        curSlots = Array.isArray(e.shop) ? e.shop.slice() : [];
        boughtThisShop = false;
        shopsSeen++;
        lastFunds = e.f1 ?? lastFunds;
      } else if (e.a === 'levelUp' && e.ok !== false) {
        closeShop(e.f0 ?? lastFunds);
        curSlots = Array.isArray(e.shop) ? e.shop.slice() : [];
        boughtThisShop = false;
        shopsSeen++;
        lastFunds = e.f1 ?? lastFunds;
      } else if (e.f1 != null) {
        lastFunds = e.f1;
      }
    }
    if (rActs.length) closeShop(lastFunds);
    return { shopsSeen, emptyShops, affordableOpsPassed, paidRefreshesWithBuyable };
  };

  const prtsRounds = [];
  const recRoundMap =new Map((rec.rounds || []).map((r) => [r.r, r.seats?.[cfg.seat] || null]));
  const roundStats = new Map();
  const snapRound = (r) => {
    if (roundStats.has(r)) return;
    const ref = recRoundMap.get(r);
    const boardPieces = [...tps.board.values()]
      .filter((p) => p?.kind === 'chess')
      .map((p) => labelOf(p.id));
    const handPieces = (tps.hand || [])
      .filter((p) => p?.kind === 'chess')
      .map((p) => labelOf(p.id));
    const activeBonds = Object.entries(tps.bonds || {})
      .filter(([, b]) => b?.active)
      .map(([k, b]) => `${k}(c${b.count}/t${b.tier}/${tps.layers?.[k] || 0}L)`);
    const eng = prtsEngineState(m, tps);
    const mates = (m.order || []).map((p) => {
      const sig = p._botLeakSignal?.round === m.round ? (p._botLeakSignal.leak ? 'sigL' : 'sig0') : 'nosig';
      const pf = m.lastResults?.get?.(p.playerId)?.perfect ? 1 : 0;
      return `${p.name}:lp${p.lp}/${p.alive !== false ? 'A' : 'D'}/${sig}/p${pf}`;
    });
    const heldItems = (tps.hand || []).filter((p) => p?.kind === 'item').map((p) => p.id);
    const eqItems = [...tps.board.values(), ...(tps.hand || [])]
      .filter((p) => p?.kind === 'chess' && p.items?.length)
      .flatMap((p) => p.items.map((it) => `${labelOf(p.id)}:${it.id}`));
    const planInfo = planByRound.get(r) || null;
    const preEnd = preEndByRound.get(r) || null;
    const activeLayers = sumActiveLayers(tps.bonds, tps.layers);
    const totalLayers = sumLayers(tps.layers);
    const looseItemIds = preEnd ? preEnd.looseItems : heldItems;
    const keepsLeftover = Array.isArray(m.gd.leftoverKeptBands) && m.gd.leftoverKeptBands.includes(tps.bandId);
    const inv1UnspentFunds = preEnd && preEnd.funds > 0 && !keepsLeftover ? preEnd.funds : 0;
    const inv2WindowShop = computeWindowShop(r);
    const lpBefore = preBattleLpByRound.get(r) || null;
    const ownLastRes = m.lastResults?.get?.(tps.playerId);
    const chosenId = planInfo?.goal?.match(/->\s*([^\s(]+)/)?.[1] || 'base';
    const baseBranch = planInfo?.branches?.find((b) => b.id === 'base') || null;
    const chosenBranch = planInfo?.branches?.find((b) => b.id === chosenId) || baseBranch;
    const realLeaks = Array.isArray(ownLastRes?.leaked)
      ? ownLastRes.leaked.filter((l) => l && l.counted !== false).length
      : null;
    const leakCheck = m.phase === 'SETTLE'
      ? {
        predictedBaseLeaks: baseBranch?.leaks ?? null,
        predictedChosenId: chosenId,
        predictedChosenLeaks: chosenBranch?.leaks ?? null,
        realLeaks,
        realLpLost: lpBefore ? Math.max(0, lpBefore.seatLp - tps.lp) : null,
        teamLpLost: (lpBefore && m.teamLp != null && lpBefore.teamLp != null)
          ? Math.max(0, lpBefore.teamLp - m.teamLp)
          : null,
        matesRealLeaks: (m.order || []).map((p) => {
          const lr = m.lastResults?.get?.(p.playerId);
          const lk = Array.isArray(lr?.leaked) ? lr.leaked.filter((l) => l && l.counted !== false).length : null;
          return { seat: p.seat, name: p.name, leaks: lk, lp: p.lp };
        }),
      }
      : null;
    const row = {
      round: r,
      phase: m.phase,
      role: `${designatedPrtsRole(m, tps)}/${effectivePrtsRole(m, tps)}`,
      lp: tps.lp,
      teamLp: m.teamLp ?? null,
      seatLps: (m.order || []).map((p) => ({ seat: p.seat, name: p.name, lp: p.lp, alive: p.alive !== false })),
      lpBeforeBattle: lpBefore,
      leakCheck,
      level: tps.shop.level,
      funds: tps.funds,
      unspentEnd: preEnd?.funds ?? null,
      overflowLost: overflowByRound.get(r) || 0,
      idleLayers: totalLayers - activeLayers,
      freeHand: (tps.hand || []).filter((p) => !p).length,
      roundGained: tps.round?.gainedChess ?? 0,
      roundSpent: tps.round?.spent ?? 0,
      buys: tps.stats?.buys || 0,
      refreshes: tps.stats?.refreshes || 0,
      totalLayers,
      activeLayers,
      topBonds: topBonds(tps.layers, 5),
      activeBonds,
      board: boardPieces,
      hand: handPieces,
      items: heldItems.concat(eqItems),
      invariants: {
        inv1UnspentFunds,
        inv2WindowShop,
        inv3LooseItemsEnd: looseItemIds.length,
        looseItemIds,
      },
      plan: planInfo,
      judge: prtsJudgeOrder(m, tps),
      quiet: prtsAnchorsQuiet(m, tps),
      eng: {
        act: eng.active,
        lpd: eng.lpDanger,
        tgt: eng.engine ? labelOf(eng.engine.id) : null,
        ret: (eng.retriggers || []).map((x) => labelOf(x.id)),
      },
      mates,
      human: ref ? { lp: ref.lp, level: ref.level, funds: ref.funds, totalLayers: ref.layers } : null,
    };
    roundStats.set(r, row);
    prtsRounds.push(row);
  };

  for (const ps of m.players.values()) {
    if (ps.left) continue;
    ps.isBot = true;
    ps.connected = true;
    m.kickBot(ps);
  }
  m.loneHuman = false;
  readyBefore = -1;

  let lastSnapRound = -1;
  let r14Finalized = false;
  drive(() => {
    const isSnapPhase = m.phase === 'SETTLE' || m.phase === 'FINAL_ASSAULT' || m.phase === 'HIDDEN_CORE';
    if (isSnapPhase && m.round >= cfg.until && m.round !== lastSnapRound) {
      lastSnapRound = m.round;
      snapRound(m.round);
    }
    if (realR14Battle && !r14Finalized && m.phase !== 'FINAL_ASSAULT') {
      r14Finalized = true;
      const poolSnap = snapshotBossPool(r14PoolRef, realR14Battle.poolStartHp);
      realR14Battle = {
        ...realR14Battle,
        ...poolSnap,
        killed: (poolSnap.poolEndHp === 0) || realR14Battle.killed,
        teamLpAfter: m.teamLp ?? realR14Battle.teamLpAfter,
        teamLpLost: (r14TeamLpBefore != null && m.teamLp != null) ? Math.max(0, r14TeamLpBefore - m.teamLp) : realR14Battle.teamLpLost,
        ownLpAfter: tps.lp ?? realR14Battle.ownLpAfter,
        ownLpLost: (r14OwnLpBefore != null && tps.lp != null) ? Math.max(0, r14OwnLpBefore - tps.lp) : realR14Battle.ownLpLost,
      };
    }
    return summary != null;
  }, 5e6);

  if (realR15Battle && r15PoolRef) {
    const poolSnap = snapshotBossPool(r15PoolRef, realR15Battle.poolStartHp);
    realR15Battle = {
      ...realR15Battle,
      poolMax: poolSnap.poolStartHp,
      ...poolSnap,
    };
  }

  if (m.round >= cfg.until && !roundStats.has(m.round)) {
    snapRound(m.round);
  }

  const finalLayers = sumLayers(tps.layers);
  const finalActiveLayers = sumActiveLayers(tps.bonds, tps.layers);
  const humanFinalLayers = recFinalRow?.layers ?? null;
  const beatHuman = humanFinalLayers != null ? finalLayers > humanFinalLayers : null;
  const beatHumanActive = humanFinalLayers != null ? finalActiveLayers > humanFinalLayers : null;
  const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(2));

  console.log('\nRound-by-round (PRTS vs Human):');
  for (const row of prtsRounds) {
    const hStr = row.human ? `Human L=${row.human.totalLayers} lv=${row.human.level} LP=${row.human.lp}` : 'Human n/a';
    const dStr = row.human ? ` (act ${row.activeLayers - row.human.totalLayers >= 0 ? '+' : ''}${row.activeLayers - row.human.totalLayers}L / all ${row.totalLayers - row.human.totalLayers >= 0 ? '+' : ''}${row.totalLayers - row.human.totalLayers}L)` : '';
    console.log(`  R${row.round} [${row.role}] PRTS act=${row.activeLayers} all=${row.totalLayers} lv=${row.level} LP=${row.lp} f=${row.funds} [${row.topBonds.join(' ')}] | ${hStr}${dStr}`);
    console.log(`    board: ${row.board.join(', ')}`);
  }

  console.log('\nStage E invariants & waste:');
  for (const row of prtsRounds) {
    const ws = row.invariants.inv2WindowShop;
    console.log(`  R${row.round}: unspent=${row.unspentEnd ?? 'n/a'} overflow=${row.overflowLost} idle=${row.idleLayers} | shops=${ws.shopsSeen} empty=${ws.emptyShops} passed=${ws.affordableOpsPassed} paidRefBuy=${ws.paidRefreshesWithBuyable} | looseItems=${row.invariants.inv3LooseItemsEnd}`);
  }
  const prepEndMismatches = prepEndChecks.filter((c) => !c.ok).length;
  console.log(`PrepEnd parity: ${prepEndChecks.length - prepEndMismatches}/${prepEndChecks.length} exact`);
  if (prepEndMismatches > 0) {
    for (const c of prepEndChecks.filter((x) => !x.ok)) {
      console.log(`  MISMATCH R${c.round}: shadow=${c.shadowActive}/${c.shadowFunds} real=${c.realActive}/${c.realFunds} [${c.diffs.join(', ')}]`);
    }
  }

  const invariantsSummary = {
    totalUnspentFunds: prtsRounds.reduce((s, r) => s + (r.invariants.inv1UnspentFunds || 0), 0),
    totalOverflowLost: prtsRounds.reduce((s, r) => s + (r.overflowLost || 0), 0),
    finalIdleLayers: prtsRounds.at(-1)?.idleLayers ?? 0,
    totalEmptyShops: prtsRounds.reduce((s, r) => s + (r.invariants.inv2WindowShop.emptyShops || 0), 0),
    totalAffordableOpsPassed: prtsRounds.reduce((s, r) => s + (r.invariants.inv2WindowShop.affordableOpsPassed || 0), 0),
    totalPaidRefreshesWithBuyable: prtsRounds.reduce((s, r) => s + (r.invariants.inv2WindowShop.paidRefreshesWithBuyable || 0), 0),
    totalLooseItemsRounds: prtsRounds.reduce((s, r) => s + (r.invariants.inv3LooseItemsEnd || 0), 0),
    rewardOffersLogged: actionLog.filter((e) => e.a === 'pickReward' && Array.isArray(e.offer) && e.offer.length > 0).length,
    rewardPicksTotal: actionLog.filter((e) => e.a === 'pickReward').length,
  };

  const lastRoundRow = prtsRounds.at(-1) || null;
  const lastPreEnd = lastRoundRow ? preEndByRound.get(lastRoundRow.round) : null;
  const lastPrepLog = tps._prtsLastPrepLog ?? null;
  const lastPrepMoves = Array.isArray(lastPrepLog?.moves) ? lastPrepLog.moves : [];
  const movesLoweringO = lastPrepMoves.filter((mv) => Number.isFinite(mv.oBefore) && Number.isFinite(mv.oAfter) && mv.oAfter < mv.oBefore).length;
  const step1Gate = {
    inv1UnspentFunds: lastRoundRow?.invariants?.inv1UnspentFunds ?? null,
    paidRefreshesWithBuyable: lastRoundRow?.invariants?.inv2WindowShop?.paidRefreshesWithBuyable ?? null,
    looseItemsWithLegalCarrier: lastPreEnd?.looseItemsWithLegalCarrier ?? 0,
    benchedItemsWithLegalFieldedCarrier: lastPreEnd?.benchedItemsWithLegalFieldedCarrier ?? 0,
    benchedItemsList: lastPreEnd?.benchedItemsList ?? [],
    benchedItemsReport: lastPreEnd?.benchedItemsReport ?? [],
    copierCheck: lastPreEnd?.copierCheck ?? null,
    timingsMs: lastPrepLog?.timingsMs ?? null,
    passes: lastPrepLog?.passes ?? 0,
    movesLoweringO,
    movesCount: lastPrepMoves.length,
    chosenPlan: lastPrepLog?.chosenPlan ?? null,
    chosenLine: lastPrepLog?.chosenLine ?? null,
    chosenBoard: lastPrepLog?.chosenBoard ?? null,
    chosenO: lastPrepLog?.chosenO ?? null,
    chosenEval: lastPrepLog?.chosenEval ?? null,
    chosenSig: lastPrepLog?.chosenSig ?? null,
    realisedSig,
    sigMatches: lastPrepLog?.chosenSig != null ? (lastPrepLog.chosenSig === realisedSig) : null,
    seatMode: lastPrepLog?.seatMode ?? null,
    noRehearsal: !!lastPrepLog?.noRehearsal,
    droppedCandidates: lastPrepLog?.droppedCandidates ?? [],
    cdPolish: lastPrepLog?.cdPolish ?? null,
    passHistory: lastPrepLog?.passHistory ?? [],
    startBoardEval: lastPrepLog?.startBoardEval ?? null,
    candidates: lastPrepLog?.candidates ?? [],
    realR15Battle,
    realisedO: prepEndChecks.at(-1)?.realActive ?? null,
    realisedVsChosen: (lastPrepLog?.chosenO != null && prepEndChecks.length > 0)
      ? (prepEndChecks.at(-1).realActive - lastPrepLog.chosenO)
      : null,
    evalBuildFailures: lastPrepLog?.evalBuildFailures ?? 0,
    evalBuildFailureSamples: lastPrepLog?.evalBuildFailureSamples ?? [],
    evalBuildFailuresGlobal: getPrtsPrepEndBuildDiag().count,
    evalBuildFailureSamplesGlobal: getPrtsPrepEndBuildDiag().samples,
    g0O: lastPrepLog?.g0O ?? null,
    g0RawO: lastPrepLog?.g0RawO ?? null,
    baseOptO: lastPrepLog?.baseOptO ?? null,
    firstPricedO: lastPrepLog?.firstPricedO ?? null,
    boardOptStats: lastPrepLog?.boardOptStats ?? null,
    chosenVsG0: (lastPrepLog?.chosenO != null && lastPrepLog?.g0O != null) ? (lastPrepLog.chosenO - lastPrepLog.g0O) : null,
    planMismatchesCount: Array.isArray(lastPrepLog?.planMismatches) ? lastPrepLog.planMismatches.length : 0,
    planMismatches: lastPrepLog?.planMismatches ?? [],
    bossChecksCount: Array.isArray(lastPrepLog?.bossChecks) ? lastPrepLog.bossChecks.length : 0,
    bossChecks: lastPrepLog?.bossChecks ?? [],
    uv35ChecksCount: Array.isArray(lastPrepLog?.uv35Checks) ? lastPrepLog.uv35Checks.length : 0,
    uv35Checks: lastPrepLog?.uv35Checks ?? [],
    generatorStats: lastPrepLog?.generatorStats ?? [],
    prepEndMismatches,
    lastPrepElapsedMs: lastPrepLog?.elapsedMs ?? 0,
  };

  console.log('\nStep 1 (v2.1) gate:');
  console.log(`  plan=${step1Gate.chosenPlan} O=${step1Gate.chosenO} vs G0=${step1Gate.g0O} sigMatch=${step1Gate.sigMatches} | unspent=${step1Gate.inv1UnspentFunds} mismatches=${step1Gate.planMismatchesCount} prepEndMismatches=${step1Gate.prepEndMismatches} lastPrepMs=${step1Gate.lastPrepElapsedMs}`);
  if (uv37BossRehearsal?.withPrepEnd || realR15Battle) {
    console.log(`  UV37 predicted: kill=${uv37BossRehearsal?.withPrepEnd?.killTime}s dmg=${uv37BossRehearsal?.withPrepEnd?.ownBossDamage} act=${uv37BossRehearsal?.withPrepEnd?.activeLayers} | realR15: kill=${realR15Battle?.killTime}s dmg=${realR15Battle?.ownBossDamage}`);
  }

  console.log('\nFINAL:');
  console.log(`  PRTS:  act=${finalActiveLayers} all=${finalLayers} | LP=${tps.lp} | lv=${tps.shop.level} | ${summary?.victory ? 'WIN' : 'LOSS'} ${summary?.roundsPassed ?? 0}R teamLp=${summary?.teamLp ?? 'n/a'} | ${elapsedSec}s`);
  if (recFinalRow) {
    const diff = finalLayers - recFinalRow.layers;
    const diffAct = finalActiveLayers - recFinalRow.layers;
    console.log(`  Human: L=${recFinalRow.layers} | LP=${recFinalRow.lp} | lv=${recFinalRow.level} | ${rec.result?.victory ? 'WIN' : 'LOSS'} ${rec.result?.roundsPassed ?? 0}R teamLp=${rec.result?.teamLp ?? 'n/a'}`);
    console.log(`  DELTA: act ${diffAct >= 0 ? '+' : ''}${diffAct}L (${beatHumanActive ? 'PRTS BEATS HUMAN' : 'PRTS BELOW HUMAN'}) | all ${diff >= 0 ? '+' : ''}${diff}L`);
  }
  if (errors.length) console.log(`  Match errors (${errors.length}): ${errors.slice(0, 3).join(' | ')}`);

  m.dispose();
  const out = {
    cfg,
    handoff,
    prtsRounds,
    diagSells,
    actions: actionLog,
    prepEndChecks,
    prepEndMismatches,
    uv37BossRehearsal,
    realR15Battle,
    realR14Battle,
    r14LayoutCandidates,
    step1Gate,
    lastPrepLog,
    invariantsSummary,
    final: {
      totalLayers: finalLayers,
      activeLayers: finalActiveLayers,
      perBond: Object.fromEntries(Object.entries(tps.layers || {}).filter(([, v]) => (Number(v) || 0) > 0)),
      activeBonds: Object.fromEntries(Object.entries(tps.bonds || {}).filter(([, b]) => b?.active).map(([k]) => [k, tps.layers?.[k] || 0])),
      lp: tps.lp,
      level: tps.shop.level,
      victory: !!summary?.victory,
      roundsPassed: summary?.roundsPassed ?? 0,
      teamLp: summary?.teamLp ?? null,
      seatLps: (m.order || []).map((p) => ({ seat: p.seat, name: p.name, lp: p.lp, alive: p.alive !== false })),
    },
    humanFinal: recFinalRow ? {
      totalLayers: recFinalRow.layers,
      lp: recFinalRow.lp,
      level: recFinalRow.level,
      victory: !!rec.result?.victory,
      roundsPassed: rec.result?.roundsPassed ?? 0,
      teamLp: rec.result?.teamLp ?? null,
    } : null,
    deltaLayers: humanFinalLayers != null ? finalLayers - humanFinalLayers : null,
    deltaActiveLayers: humanFinalLayers != null ? finalActiveLayers - humanFinalLayers : null,
    beatHuman,
    beatHumanActive,
    errors: errors.slice(0, 10),
    elapsedSec,
  };
  if (cfg.outFile) {
    fs.mkdirSync(path.dirname(path.resolve(cfg.outFile)), { recursive: true });
    fs.writeFileSync(cfg.outFile, JSON.stringify(out, null, 2));
  }
  return out;
}

runCheckpoint(parseArgs(process.argv.slice(2)));
