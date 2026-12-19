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
import { peekFutureShops } from './botPrtsForesight.js';
import { PHASE } from '../../shared/constants.js';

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

/** The match options both runners accept, normalized. */
function replayOptions(opts = {}) {
  const mode = opts.mode === 'solo' ? 'solo' : 'coop';
  return {
    mode,
    players: mode === 'solo' ? 1 : Math.max(1, Math.min(4, Math.trunc(Number(opts.players) || 4))),
    difficulty: String(opts.difficulty || 'ABYSS').toUpperCase(),
    seed: (Number(opts.seed) >>> 0) || 1,
    botStrategy: typeof opts.botStrategy === 'string' && opts.botStrategy ? opts.botStrategy : 'legacy',
    botStrategySeats: opts.botStrategySeats && typeof opts.botStrategySeats === 'object' ? opts.botStrategySeats : {},
    rehearsal: Number.isInteger(opts.botRehearsal) && opts.botRehearsal >= 0 ? Math.min(8, opts.botRehearsal) : 2,
    seatStreams: opts.seatStreams === true,
    rules: opts.rules && typeof opts.rules === 'object' ? opts.rules : undefined,
  };
}

/** A bot-only MatchCore on a virtual clock (every seat `ai_<n>`), with the recorder installed by the caller. */
function createReplayMatch(env, opts, { sched, errors, onEnd, onBotTrace = null, broadcast = () => {} }) {
  const o = replayOptions(opts);
  const seats = [];
  for (let i = 0; i < o.players; i++) {
    seats.push({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true });
  }
  return new MatchCore({
    roomCode: 'REPLAY',
    mode: o.mode,
    difficulty: o.difficulty,
    seats,
    seed: o.seed,
    data: env.data,
    log: { ...NOOP_LOG, error: (...a) => errors.push(a.map(String).join(' ').slice(0, 240)) },
    scheduler: sched,
    clientCombat: true,
    botRehearsal: o.rehearsal,
    seatStreams: o.seatStreams,
    rules: o.rules,
    lobbyRules: o.rules,
    botStrategy: o.botStrategy,
    botStrategySeats: o.botStrategySeats,
    send: () => true,
    broadcast,
    onEnd,
    onBotTrace,
  });
}

/**
 * The finished record plus the theater's own run settings (botStrategy / botIds as before; botRehearsal and
 * seatStreams so a loaded file can be run again with the same settings).
 */
function closeRecord(m, summary, appVersion, { botStrategy, rehearsal, seatStreams }) {
  const record = finishRecord(m, summary);
  if (appVersion) record.app = appVersion;
  const botIds = {};
  for (const ps of m.order) {
    botIds[`s${ps.seat}`] = m.botFor(ps)?.id ?? botStrategy;
  }
  record.botStrategy = m.bot.id;
  record.botIds = botIds;
  record.botRehearsal = rehearsal;
  record.seatStreams = seatStreams;
  return { record, botIds };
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
  const { botStrategy, rehearsal, seatStreams } = replayOptions(opts);
  const captureSnapshots = opts.captureSnapshots !== false;
  const traceOn = opts.trace !== false;
  const sliceMs = Number.isFinite(opts.sliceMs) && opts.sliceMs > 0 ? opts.sliceMs : 28;
  const maxSteps = Number.isFinite(opts.maxSteps) && opts.maxSteps > 0 ? opts.maxSteps : 5e6;

  const sched = new VirtualScheduler();
  let summary = null;
  const errors = [];
  const traces = [];
  let traceCounter = 0;
  let m = null;

  m = createReplayMatch(env, opts, {
    sched,
    errors,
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

  const { record, botIds } = closeRecord(m, summary, hooks.appVersion, { botStrategy, rehearsal, seatStreams });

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

// ---- live theater (public/theater.html): the real match screen fed step by step --------------------------------------

/** Phases whose fields the page plays through its own battle runner. */
const LIVE_BATTLE_PHASES = new Set([PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE]);
/** Ticker lines kept between two steps (the oldest drop first). */
const LIVE_TICKERS_MAX = 20;
/** Steps the Worker may run ahead of the page's playhead before it waits (runToEnd lifts it). */
export const LIVE_LEAD = 60;
/** The player actions a step is taken after (runBrowserMatch's snapshot points). */
const LIVE_PS_METHODS = ['buy', 'refresh', 'freeze', 'levelUp', 'sell', 'move', 'equip', 'useArt', 'destroy', 'unequip', 'pickReward', 'rollShop', 'acquireChess', 'acquireItem'];
const LIVE_M_METHODS = ['_applyCard', '_applyBand', 'pickPersonalChoice', 'requestOffer', 'requestOfferRefresh', 'setAutoplay'];

function stripT(msg) {
  if (!msg || typeof msg !== 'object') return msg;
  const { t, ...rest } = msg;
  void t;
  return rest;
}

/** The comparison key of one record action: round, seat, kind and (shop rolls) the cards shown. */
export function liveActionKey(a) {
  return `${a?.r}|${a?.s}|${a?.a}|${Array.isArray(a?.ids) ? a.ids.join(',') : ''}`;
}

/**
 * The Worker's brake for runLiveMatch: the match runs while it is at most `lead` steps ahead of the page's playhead
 * (the step the page shows; the page plays, pauses and jumps on its own tape), so browsing the past or a battle on
 * screen parks the match within `lead` steps. runToEnd() lifts the brake (the whole match fills the tape).
 * @param {{ lead?: number }} [opts]
 */
export function createLeadGate({ lead = LIVE_LEAD } = {}) {
  const st = { playhead: 0, lead, cancelled: false };
  let wake = null;
  const poke = () => {
    const w = wake;
    wake = null;
    if (w) w();
  };
  return {
    /** wait while step `seq` is more than `lead` steps ahead of the playhead */
    async gate(seq) {
      while (!st.cancelled && seq - st.playhead > st.lead) await new Promise((resolve) => { wake = resolve; });
    },
    setPlayhead(seq) {
      const v = Number(seq);
      if (Number.isFinite(v)) st.playhead = Math.max(st.playhead, v);
      poke();
    },
    runToEnd() { st.lead = Infinity; poke(); },
    cancel() { st.cancelled = true; poke(); },
    get cancelled() { return st.cancelled; },
  };
}

/**
 * Run a bot-only match for the live theater and tape it: after every recorded action of ANY seat (runBrowserMatch's
 * snapshot points), every phase change and every battle start it hands hooks.step a step — what the real match screen
 * gets for EACH seat at that moment (m.public, every seat's m.private, every seat's b.start in a battle step) plus PRTS'
 * foresight per seat (the next four shops, botPrtsForesight.js peekFutureShops), the action taken and the tickers. A
 * private view (or m.public) unchanged since the previous step comes as null (the page keeps the previous one), and
 * `bytes` is the step's new JSON size, for the page's tape cap. After each scheduler task it awaits hooks.gate(seq)
 * (createLeadGate: the page's playhead brakes it). The record at the end is the same as runBrowserMatch's for the same
 * options (steps only read the match; gates only wait).
 *
 * opts: runBrowserMatch's match options, plus `expect` (liveActionKey of a loaded record's actions: the first
 * difference is reported as `diverged`) and `maxRound` (stop once the match is past that round; tests).
 * @param {ReturnType<typeof createReplayWorkerEnv>} env
 * @param {object} [opts]
 * @param {{ step?: (s: object) => void, gate?: (seq: number) => Promise<void>,
 *   attach?: (api: { query: (kind: string, seq?: number|null, seat?: number) => object|null }) => void,
 *   isCancelled?: () => boolean, yield?: () => Promise<void>, appVersion?: string | null }} [hooks]
 */
export async function runLiveMatch(env, opts = {}, hooks = {}) {
  const { botStrategy, rehearsal, seatStreams } = replayOptions(opts);
  const sliceMs = Number.isFinite(opts.sliceMs) && opts.sliceMs > 0 ? opts.sliceMs : 28;
  const maxSteps = Number.isFinite(opts.maxSteps) && opts.maxSteps > 0 ? opts.maxSteps : 5e6;
  const maxRound = Number.isInteger(opts.maxRound) && opts.maxRound > 0 ? opts.maxRound : Infinity;
  // (fork) a live record's PRTS rehearsal marks (records.js `rehearsal`) come only from a browser's timed window; a re-run
  // here is count-based and makes none, so they are no divergence
  const expect = Array.isArray(opts.expect) ? opts.expect.filter((k) => !String(k).includes('|rehearsal|')) : null;

  const sched = new VirtualScheduler();
  let summary = null;
  const errors = [];
  const tickers = [];
  const m = createReplayMatch(env, opts, {
    sched,
    errors,
    onEnd: (s) => { summary = s; },
    broadcast: (msg) => {
      if (!msg || msg.t !== 'm.ticker') return;
      tickers.push(stripT(msg));
      if (tickers.length > LIVE_TICKERS_MAX) tickers.shift();
    },
  });
  const rec = installRecorder(m);

  const taping = typeof hooks.step === 'function';
  let scanned = 0;
  let diverged = null;
  let seq = 0;
  let lastPubJson = null;
  const lastPriv = new Map();

  const seatPs = (seat) => m.order.find((p) => p.seat === seat) || m.order[0];
  const fieldOfPs = (ps) => (m.fields || []).find((f) => f && Array.isArray(f.players) && f.players.includes(ps.playerId)) || null;
  const battleIds = () => (LIVE_BATTLE_PHASES.has(m.phase) ? (m.fields || []).filter((f) => f && f.spec).map((f) => f.battleId) : []);

  /** The b.start the real server would send this seat for its field (a display replica: never authoritative). */
  function battleStart(ps) {
    if (!LIVE_BATTLE_PHASES.has(m.phase)) return null;
    const own = fieldOfPs(ps);
    const f = own || (m.fields || []).find((x) => x && x.spec);
    if (!f || !f.spec) return null;
    const msg = m._startMsg(f, ps.playerId, { watch: !own });
    return { ...msg, authoritative: false, elapsed: 0, done: false, watch: !own };
  }

  function foresightOf(ps) {
    if (m.phase !== PHASE.PREP || !ps.alive) return null;
    try {
      return peekFutureShops(m, ps, 4).map((row) => ({
        step: row.step,
        slots: row.slots.map((s) => (s ? { kind: s.kind, id: s.id, price: s.basePrice } : null)),
      }));
    } catch (e) {
      errors.push(`foresight: ${String(e?.message || e).slice(0, 200)}`);
      return null;
    }
  }

  /** Scan the actions recorded since the last scan (divergence check); the step's own action: the last one that is no
   *  shop observation or task mark, else the last shop roll. */
  function scanActions() {
    let act = null;
    let shop = null;
    for (; scanned < rec.actions.length; scanned++) {
      const a = rec.actions[scanned];
      if (expect && !diverged && liveActionKey(a) !== expect[scanned]) {
        diverged = { at: scanned, want: expect[scanned] ?? 'end of record', got: liveActionKey(a) };
      }
      if (a.a === 'task') continue;
      if (a.a === 'shop') shop = a;
      else act = a;
    }
    const pick = act || shop;
    return pick ? { ...pick } : null;
  }

  function takeStep(kind) {
    const act = scanActions();
    if (!taping) return;
    const pubFull = stripT(m.publicView());
    const { serverNow, ...pubRest } = pubFull;
    const pubJson = JSON.stringify(pubRest);
    let bytes = 0;
    let pub = null;
    if (pubJson !== lastPubJson) {
      lastPubJson = pubJson;
      pub = pubRest;
      bytes += pubJson.length;
    }
    const seats = m.order.map((ps) => {
      let priv = null;
      try { priv = stripT(ps.privateView()); } catch (e) { errors.push(`privateView: ${String(e?.message || e).slice(0, 200)}`); }
      const json = JSON.stringify(priv);
      const same = lastPriv.get(ps.seat) === json;
      if (!same) {
        lastPriv.set(ps.seat, json);
        bytes += json.length;
      }
      const foresight = foresightOf(ps);
      if (foresight) bytes += 400;
      return { seat: ps.seat, playerId: ps.playerId, priv: same ? null : priv, foresight };
    });
    let battles = null;
    if (kind === 'battle') {
      battles = {};
      for (const ps of m.order) {
        const b = battleStart(ps);
        if (b) battles[ps.seat] = b;
      }
      bytes += JSON.stringify(battles).length;
    }
    hooks.step({
      seq: ++seq,
      kind,
      round: m.round,
      phase: m.phase,
      actions: rec.actions.length,
      serverNow,
      act,
      pub,
      seats,
      battles,
      tickers: tickers.splice(0),
      diverged,
      ended: !!summary,
      result: summary && m.lastResultMsg ? stripT(m.lastResultMsg) : null,
      bytes,
    });
  }

  /** Read-only answers the screen asks for (g.unitStats → m.unitStats, g.deck → m.deck) about a seat's live state. */
  function query(kind, qseq = null, seat = 0) {
    const ps = seatPs(Math.trunc(Number(seat)) || 0);
    const s = Number.isInteger(qseq) ? qseq : null;
    try {
      if (kind === 'unitStats') {
        if (!ps.alive || ![PHASE.ROUND_START, PHASE.SP_DRAFT, PHASE.PREP].includes(m.phase)) return null;
        return { t: 'm.unitStats', seq: s, round: m.round, units: m._unitStatsOf(ps) };
      }
      if (kind === 'deck') {
        const ops = [];
        for (const [id, e] of m.pool?.entries ?? []) ops.push([id, Math.max(0, e.left), e.cap]);
        return { t: 'm.deck', seq: s, round: m.round, ops };
      }
    } catch (e) {
      errors.push(`query ${kind}: ${String(e?.message || e).slice(0, 200)}`);
    }
    return null;
  }

  hooks.attach?.({ query });

  if (taping) {
    // a step after every recorded action (nested calls — a buy that merges — are part of their action)
    let depth = 0;
    const wrap = (target, name) => {
      const orig = target[name];
      if (typeof orig !== 'function') return;
      wrapNonEnum(target, name, function (...args) {
        if (this !== target) return orig.apply(this, args);
        const before = rec.actions.length;
        depth++;
        let res;
        try { res = orig.apply(this, args); } finally { depth--; }
        if (depth === 0 && rec.actions.length > before) takeStep('action');
        return res;
      });
    };
    for (const ps of m.order) for (const name of LIVE_PS_METHODS) wrap(ps, name);
    for (const name of LIVE_M_METHODS) wrap(m, name);
  }

  m.start();

  const perfNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  let sliceStart = perfNow();
  let lastPhase = null;
  let lastRound = -1;
  let lastBattles = '';
  let cancelled = false;
  let stopped = false;

  for (let step = 0; step < maxSteps && !summary; step++) {
    if (hooks.isCancelled?.()) {
      cancelled = true;
      break;
    }
    if (m.round > maxRound) {
      stopped = true;
      break;
    }
    if (!sched.runNext()) break;

    // actions no wrapped method covered (still a step of their own), then a new battle or phase
    const before = seq;
    if (scanned < rec.actions.length) takeStep('action');
    const battlesKey = battleIds().join(',');
    if (battlesKey && battlesKey !== lastBattles) {
      lastBattles = battlesKey;
      takeStep('battle');
    } else if (m.phase !== lastPhase || m.round !== lastRound) {
      takeStep('phase');
    }
    lastPhase = m.phase;
    lastRound = m.round;
    if (seq !== before && hooks.gate) {
      await hooks.gate(seq);
      sliceStart = perfNow();
    } else if (typeof hooks.yield === 'function' && perfNow() - sliceStart >= sliceMs) {
      await hooks.yield();
      sliceStart = perfNow();
    }
  }

  if (cancelled || stopped) {
    m.dispose();
    return { cancelled, stopped, errors, diverged, steps: seq };
  }
  if (expect && !diverged && scanned !== expect.length) {
    diverged = { at: Math.min(scanned, expect.length), want: expect[scanned] ?? 'end of record', got: scanned < expect.length ? 'end of match' : liveActionKey(rec.actions[expect.length]) };
  }
  takeStep('end');
  const { record, botIds } = closeRecord(m, summary, hooks.appVersion, { botStrategy, rehearsal, seatStreams });
  m.dispose();
  return { cancelled: false, stopped: false, record, errors, botIds, diverged, steps: seq };
}
