// server/match/replayMatchEnv.js — browser-safe Match runner & recorder for the Web Worker replay viewer.
// Runs in Node and in a browser Worker: zero Node APIs, zero llmGate/botStrategies imports.

import { MatchCore } from './MatchCore.js';
import { VirtualScheduler } from './scheduler.js';
import { installRecorder, finishRecord } from './records.js';
import { BUILTIN_BOTS, builtinBotStrategy } from './botStrategyList.js';
import { GameData } from './gamedata.js';
import { Battle } from '../sim/Battle.js';
import { DataSource } from '../sim/simdata.js';
import { getDefaultRegistry } from './effectsMeta.js';
import { registerDslMeta } from './dslMeta.js';

const NOOP_LOG = Object.freeze({ info() {}, debug() {}, warn() {}, error() {} });

/** Built-in bot strategy IDs available in the browser environment (legacy first, deduplicated). */
export function listReplayBots() {
  const seen = new Set(['legacy']);
  const out = ['legacy'];
  for (const b of BUILTIN_BOTS) {
    if (!b || typeof b.id !== 'string' || seen.has(b.id)) continue;
    seen.add(b.id);
    out.push(b.id);
  }
  return out;
}

/**
 * Static game data environment for the browser replay Worker (mirrors botWorkerEnv.createBotWorkerEnv).
 * @param {any} data frozen game data
 */
export function createReplayWorkerEnv(data) {
  const ds = new DataSource(data, null);
  const registry = getDefaultRegistry();
  for (const [pluginId, specs] of Object.entries(data?.dsl ?? {})) {
    for (const spec of specs) registerDslMeta(registry, spec, { pluginId });
  }
  /** @type {Map<string, GameData>} */
  const gds = new Map();
  return {
    data,
    ds,
    registry,
    envFor(modeId) {
      if (!gds.has(modeId)) gds.set(modeId, new GameData(data, modeId));
      return { data, gd: gds.get(modeId), ds, registry, BattleClass: Battle, strategyOf: builtinBotStrategy };
    },
  };
}

/** Compact public header fields needed by replay HUD alongside a seat private snapshot. */
function compactPublic(m) {
  return {
    phase: m.phase,
    round: m.round,
    lastRound: m.gd.lastRound,
    stageId: m.stageId,
    teamLp: m.teamLp,
    bossId: m.bossId,
    hiddenBossId: m.hiddenBossId,
    players: m.order.map((ps) => ({
      playerId: ps.playerId,
      seat: ps.seat,
      name: ps.name,
      isBot: ps.isBot,
      alive: ps.alive,
      lp: ps.lp,
      ready: ps.ready,
      bandId: ps.bandId,
      level: ps.shop.level,
      deployCount: ps.deployCount,
    })),
  };
}

/** Compact seat private snapshot for one action step (caches heavy invariant/round-level fields externally). */
function compactPrivate(ps) {
  const pv = ps.privateView();
  // Omit static / bulky per-match loadout maps & round-static nextEnemies here (stored separately once per seat/round).
  const { nextEnemies, loadout, ops, standIns, diy, diyBanned, ...rest } = pv;
  void nextEnemies;
  void loadout;
  void ops;
  void standIns;
  void diy;
  void diyBanned;
  return rest;
}

function wrapNonEnum(obj, key, fn) {
  Object.defineProperty(obj, key, { value: fn, writable: true, configurable: true, enumerable: false });
}

/**
 * Run a deterministic bot match using VirtualScheduler in time-sliced chunks, producing a standard
 * anonymous record + optional per-action snapshots + optional bot thought-bubble traces.
 *
 * @param {ReturnType<typeof createReplayWorkerEnv>} env
 * @param {object} [opts]
 * @param {{ yield?: () => Promise<void>, onProgress?: (info: object) => void, isCancelled?: () => boolean, appVersion?: string | null }} [hooks]
 */
export async function runBrowserMatch(env, opts = {}, hooks = {}) {
  const mode = opts.mode === 'solo' ? 'solo' : 'coop';
  const players = mode === 'solo' ? 1 : Math.max(1, Math.min(4, Math.trunc(Number(opts.players) || 4)));
  const difficulty = String(opts.difficulty || 'ABYSS').toUpperCase();
  const seed = (Number(opts.seed) >>> 0) || 1;
  const botStrategy = typeof opts.botStrategy === 'string' && opts.botStrategy ? opts.botStrategy : 'legacy';
  const botStrategySeats = opts.botStrategySeats && typeof opts.botStrategySeats === 'object' ? opts.botStrategySeats : {};
  const rehearsal = Number.isInteger(opts.botRehearsal) && opts.botRehearsal >= 0 ? Math.min(8, opts.botRehearsal) : 2;
  const seatStreams = opts.seatStreams === true;
  const captureSnapshots = opts.captureSnapshots !== false;
  const traceOn = opts.trace !== false;
  const rules = opts.rules && typeof opts.rules === 'object' ? opts.rules : undefined;
  const sliceMs = Number.isFinite(opts.sliceMs) && opts.sliceMs > 0 ? opts.sliceMs : 28;
  const maxSteps = Number.isFinite(opts.maxSteps) && opts.maxSteps > 0 ? opts.maxSteps : 5e6;

  const sched = new VirtualScheduler();
  const seats = [];
  for (let i = 0; i < players; i++) {
    seats.push({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true });
  }

  let summary = null;
  const errors = [];
  const traces = [];
  let traceCounter = 0;
  let m = null;

  const mLog = {
    ...NOOP_LOG,
    error: (...a) => errors.push(a.map(String).join(' ').slice(0, 240)),
  };

  m = new MatchCore({
    roomCode: 'REPLAY',
    mode,
    difficulty,
    seats,
    seed,
    data: env.data,
    log: mLog,
    scheduler: sched,
    clientCombat: true,
    botRehearsal: rehearsal,
    seatStreams,
    rules,
    lobbyRules: rules,
    botStrategy,
    botStrategySeats,
    send: () => true,
    broadcast: () => {},
    onEnd: (s) => { summary = s; },
    onBotTrace: traceOn ? (entry) => {
      const actionIndex = m?._record?.actions ? m._record.actions.length : 0;
      traces.push({ seq: traceCounter++, actionIndex, ...entry });
    } : null,
  });

  const rec = installRecorder(m);

  /** Per-seat static loadout info + per-round static nextEnemies + per-round prep-start baseline + per-action snapshots. */
  const seatMeta = {};
  const roundStart = {};
  const nextEnemiesByRound = {};
  const actionSnapshots = {};

  if (captureSnapshots) {
    for (const ps of m.order) {
      const pv = ps.privateView();
      seatMeta[`s${ps.seat}`] = {
        loadout: pv.loadout,
        ops: pv.ops,
        standIns: pv.standIns,
        diy: pv.diy,
        diyBanned: pv.diyBanned,
      };
    }

    const captureAction = (actionIndex) => {
      const e = rec.actions[actionIndex];
      if (!e || !e.s) return;
      const seatIdx = Number(String(e.s).slice(1));
      const ps = m.order.find((p) => p.seat === seatIdx);
      if (!ps) return;
      actionSnapshots[actionIndex] = {
        r: m.round,
        ph: m.phase,
        s: e.s,
        priv: compactPrivate(ps),
        pub: compactPublic(m),
      };
    };

    const wrapMethod = (target, name, isPlayer = false, afterHook = null) => {
      const orig = target[name];
      if (typeof orig !== 'function') return;
      wrapNonEnum(target, name, function (...args) {
        if (isPlayer && this !== target) return orig.apply(this, args);
        if (!isPlayer && this !== target) return orig.apply(this, args);
        const before = rec.actions.length;
        const res = orig.apply(this, args);
        const after = rec.actions.length;
        for (let idx = before; idx < after; idx++) captureAction(idx);
        if (afterHook) afterHook(res);
        return res;
      });
    };

    for (const ps of m.order) {
      for (const name of ['buy', 'refresh', 'freeze', 'levelUp', 'sell', 'move', 'equip', 'useArt', 'destroy', 'unequip', 'pickReward', 'rollShop', 'acquireChess', 'acquireItem']) {
        wrapMethod(ps, name, true);
      }
    }
    for (const name of ['_applyCard', '_applyBand', 'pickPersonalChoice', 'requestOffer', 'requestOfferRefresh', 'setAutoplay']) {
      wrapMethod(m, name, false);
    }

    const captureRoundPrepStart = () => {
      const rKey = String(m.round);
      const pub = compactPublic(m);
      const seatsSnap = {};
      const enemiesSnap = {};
      for (const ps of m.order) {
        const sKey = `s${ps.seat}`;
        seatsSnap[sKey] = compactPrivate(ps);
        enemiesSnap[sKey] = m.nextEnemiesFor(ps);
      }
      roundStart[rKey] = {
        actionOffset: rec.actions.length,
        pub,
        seats: seatsSnap,
      };
      nextEnemiesByRound[rKey] = enemiesSnap;
    };

    wrapMethod(m, 'enterPrep', false, () => captureRoundPrepStart());
    // Also capture draft/roundStart nextEnemies if a boss round previews before enterPrep
    const origStartRound = m.startRound;
    if (typeof origStartRound === 'function') {
      wrapNonEnum(m, 'startRound', function (...args) {
        const before = rec.actions.length;
        const res = origStartRound.apply(this, args);
        for (let idx = before; idx < rec.actions.length; idx++) captureAction(idx);
        const rKey = String(m.round);
        if (!nextEnemiesByRound[rKey]) {
          const enemiesSnap = {};
          for (const ps of m.order) enemiesSnap[`s${ps.seat}`] = m.nextEnemiesFor(ps);
          nextEnemiesByRound[rKey] = enemiesSnap;
        }
        return res;
      });
    }
  }

  m.start();

  const perfNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  let lastProgressAt = 0;
  let cancelled = false;
  let sliceStart = perfNow();

  for (let step = 0; step < maxSteps && !summary; step++) {
    if (hooks.isCancelled?.()) {
      cancelled = true;
      break;
    }
    if (!sched.runNext()) break;
    const now = perfNow();
    if (now - lastProgressAt >= 120) {
      lastProgressAt = now;
      hooks.onProgress?.({
        round: m.round,
        lastRound: m.gd?.lastRound ?? 14,
        phase: m.phase,
        actions: rec.actions.length,
        battles: rec.battles.length,
      });
    }
    if (typeof hooks.yield === 'function' && now - sliceStart >= sliceMs) {
      await hooks.yield();
      sliceStart = perfNow();
    }
  }

  if (cancelled) {
    m.dispose();
    return { cancelled: true };
  }

  const record = finishRecord(m, summary);
  if (hooks.appVersion) record.app = hooks.appVersion;

  const botIds = {};
  for (const ps of m.order) {
    botIds[`s${ps.seat}`] = m.botFor(ps)?.id ?? botStrategy;
  }
  record.botStrategy = m.bot.id;
  record.botIds = botIds;

  m.dispose();

  return {
    cancelled: false,
    record,
    errors,
    botIds,
    traces,
    snapshots: captureSnapshots ? { seatMeta, roundStart, nextEnemiesByRound, actionSnapshots } : null,
  };
}
