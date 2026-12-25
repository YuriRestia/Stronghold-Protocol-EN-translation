// server/match/replayMatchEnv.js — browser-safe Match runner & recorder for the Web Worker replay viewer.
// Runs in Node and in a browser Worker: zero Node APIs, zero llmGate/botStrategies imports.

import { MatchCore } from './MatchCore.js';
import { VirtualScheduler } from './scheduler.js';
import { installRecorder, finishRecord } from './records.js';
import { BUILTIN_BOTS, builtinBotStrategy } from './botStrategyList.js';
import { defineBotStrategy } from './botStrategyContract.js';
import { GameData } from './gamedata.js';
import { Battle } from '../sim/Battle.js';
import { DataSource } from '../sim/simdata.js';
import { getDefaultRegistry } from './effectsMeta.js';
import { registerDslMeta } from './dslMeta.js';
import { peekFutureShops, predictMergeOffer, scoreForesightSlot } from './botPrtsForesight.js';
import { fundsReserveOf, prtsSecondDetail, topBondThreshold } from './botPrtsMacro.js';
import {
  buildContext, MERGE_OFFER_NOW, prtsBoardNeedGrades, prtsBuyScore, prtsMergeOfferRead, prtsSpendPlan,
} from './botPrtsEconomy.js';
import { prtsJudgeOrder } from './botPrtsJudge.js';
import { LEAK_SIGNAL_FIELD, prtsLeakedLastRound } from './botPrtsLeakSignal.js';
import { ENGINE_BONDS } from './botPrtsEngine.js';
import { readItemResults } from './botPrtsItems.js';
import { prtsLossExempt } from './botPrtsKnockouts.js';
import {
  effectivePrtsRole, hyperLevelCapOf, isAssemblingInvestor, isHyperFarmingActive, levelTargetsOf,
  saleLockedUids, SWIRE_ALTER_BASE, INVESTOR_BOND,
} from './botPrtsRoles.js';
import { POOL_MAX_CANDIDATES } from './botRehearsalPool.js';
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
    // (fork) up to MatchCore's own cap (POOL_MAX_CANDIDATES, 64): the theater reviews PRTS at her sweep settings
    rehearsal: Number.isInteger(opts.botRehearsal) && opts.botRehearsal >= 0 ? Math.min(POOL_MAX_CANDIDATES, opts.botRehearsal) : 2,
    seatStreams: opts.seatStreams === true,
    rules: opts.rules && typeof opts.rules === 'object' ? opts.rules : undefined,
    bandSeats: bandSeatsOf(opts.bandSeats),
  };
}

/** (fork) `opts.bandSeats` ({ seat: band id }) normalized: integer seats 0-3 with a non-empty id; null when none. */
function bandSeatsOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [seat, id] of Object.entries(raw)) {
    if (/^[0-3]$/.test(seat) && typeof id === 'string' && id) out[seat] = id;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * (fork) Force a seat's strategy draft the way the sweeps do (tools/botbench.mjs `--band` / `--band-by-seed`): every
 * strategy is wrapped with a pickBand that returns the forced band for that seat and otherwise calls its own pick, so
 * a seat left to her own pick draws exactly as before. The strategy ids stay the same (botFor, PRTS's role code). An id
 * the mode does not offer fails the run.
 */
function forceBands(m, bandSeats) {
  if (!bandSeats) return;
  const legal = new Set(m.gd.bandIds());
  for (const [seat, id] of Object.entries(bandSeats)) {
    if (!legal.has(id)) throw new Error(`bandSeats: seat ${Number(seat) + 1} names ${id}, which this mode does not offer`);
  }
  const force = (s) => defineBotStrategy({ id: s.id, base: s, pickBand: (mm, ps) => bandSeats[ps.seat] ?? s.pickBand(mm, ps) });
  m.bot = force(m.bot);
  m.seatBots = Object.freeze(Object.fromEntries(Object.entries(m.seatBots).map(([seat, s]) => [seat, force(s)])));
}

/** A bot-only MatchCore on a virtual clock (every seat `ai_<n>`), with the recorder installed by the caller. */
function createReplayMatch(env, opts, { sched, errors, onEnd, onBotTrace = null, broadcast = () => {} }) {
  const o = replayOptions(opts);
  const seats = [];
  for (let i = 0; i < o.players; i++) {
    seats.push({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true });
  }
  const m = new MatchCore({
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
  forceBands(m, o.bandSeats);
  return m;
}

/**
 * The finished record plus the theater's own run settings (botStrategy / botIds as before; botRehearsal and
 * seatStreams so a loaded file can be run again with the same settings; (fork) `bandSeats`, the forced strategies, only
 * when some were forced: a seat absent from it drafted her own pick).
 */
function closeRecord(m, summary, appVersion, { botStrategy, rehearsal, seatStreams, bandSeats }) {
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
  if (bandSeats) record.bandSeats = { ...bandSeats };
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
  const { botStrategy, rehearsal, seatStreams, bandSeats } = replayOptions(opts);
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

  const { record, botIds } = closeRecord(m, summary, hooks.appVersion, { botStrategy, rehearsal, seatStreams, bandSeats });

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
/**
 * The player actions a step is taken after (runBrowserMatch's snapshot points). `startRound` comes first so its round
 * start roll is taped once the round start is done: the roll keeps the frozen slots and only then clears the freeze
 * (player/round.js startRound), and a step taken after the roll alone showed last round's freeze on the seat's own step.
 */
const LIVE_PS_METHODS = ['startRound', 'buy', 'refresh', 'freeze', 'levelUp', 'sell', 'move', 'equip', 'useArt', 'destroy', 'unequip', 'pickReward', 'rollShop', 'acquireChess', 'acquireItem'];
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

// Bounds of the theater's thoughts per seat and step (a few hundred bytes; unchanged thoughts are sent as null).
const THOUGHT_TEXT_MAX = 240;
const THOUGHT_TRACES_MAX = 6;
const THOUGHT_LIST_MAX = 12;
const THOUGHT_ROLES_MAX = 16;
const THOUGHT_MARKS_MAX = 40;
const THOUGHT_ERRORS_MAX = 20;
/** Item reads and merge offer peeks per seat and step (each a handful of ids), and results per item. */
const THOUGHT_READS_MAX = 12;
const THOUGHT_RESULTS_MAX = 6;
/** The plan card: teammates' leak readings at most (a room's seats), and the board need jobs it shows. */
const THOUGHT_SEATS_MAX = 8;
const NEED_JOBS = Object.freeze(['holds', 'deals', 'heals', 'reaches']);
/** A layout record the thoughts carry (botPrtsPlacement.js LAYOUT_RECORD_CHARS_MAX keeps it under this). */
const LAYOUT_JSON_MAX = 2400;
/** A LAYOUT note's facts (botPrts.js traceLayoutNote: at most 12 operators facing away). */
const LAYOUT_NOTE_JSON_MAX = 1600;
// The export's reasoning (createThinker reasoning()): what one match file keeps of her notes, layouts and plan cards.
// 14 rounds (+ the hidden one) × 4 seats is 60 entries; the char cap is the brief's ~2 MB raw of added data.
const REASONING_VERSION = 1;
const REASONING_ENTRIES_MAX = 128;
const REASONING_NOTES_MAX = 32;
const REASONING_CHARS_MAX = 2_000_000;

/** The opt-in lineup trace (m._prtsTrace) keeps the current round only, and never more than this many entries. */
const LIVE_PRTS_TRACE_MAX = 2000;

/** The plan card's second alliance rows: every picked one, then this many of the best not picked. */
const SECOND_UNPICKED_MAX = 3;

const cutText = (s) => (typeof s === 'string' ? s.slice(0, THOUGHT_TEXT_MAX) : null);

/** A note's text within THOUGHT_TEXT_MAX, cut at a word boundary with an ellipsis, never mid-word. */
function cutWords(s) {
  if (typeof s !== 'string') return null;
  if (s.length <= THOUGHT_TEXT_MAX) return s;
  const head = s.slice(0, THOUGHT_TEXT_MAX - 1);
  const at = head.lastIndexOf(' ');
  return `${(at > 0 ? head.slice(0, at) : head).replace(/[\s,;:(]+$/, '')}…`;
}

// The `SECOND` trace line (botPrtsSecondAlliance.js secondAllianceTraceLine): the core she read and each ranked second
// alliance as `[*]id worth (tT, N slot[s], L<stacks>[, R redeploys])`, `*` when picked; L is the mean of the stacks she
// projects for the battles left to the boss round (projectedStacks `layers`).
const SECOND_CORE_RE = /^core (\S+) t(\d+) L(-?\d+): carry (.*?) \(arts /;
const SECOND_ROW_RE = /(\*?)([^\s,*]+) (-?[\d.]+) \(t(\d+), (\d+) slots?, L(-?\d+)(?:, (-?[\d.]+) redeploys)?\)/g;

/** The core and the ranked rows of one `SECOND` trace line, or null when it does not read as one. */
function parseSecondLine(text) {
  if (typeof text !== 'string') return null;
  const core = SECOND_CORE_RE.exec(text);
  if (!core) return null;
  const carriers = core[4] === 'none' ? [] : core[4].split(', ')
    .map((s) => /^(\S+) (-?[\d.]+)$/.exec(s))
    .filter(Boolean)
    .map((x) => ({ id: x[1], deals: Number(x[2]) }));
  const at = text.indexOf('; seconds ');
  const rows = [];
  if (at >= 0) {
    for (const x of text.slice(at).matchAll(SECOND_ROW_RE)) {
      if (rows.length >= THOUGHT_LIST_MAX) break;
      rows.push({
        id: x[2], worth: Number(x[3]), tier: Number(x[4]), slots: Number(x[5]), stacks: Number(x[6]),
        redeploys: x[7] != null ? Number(x[7]) : 0, picked: x[1] === '*',
      });
    }
  }
  return {
    core: { id: core[1] === 'none' ? null : core[1], tier: Number(core[2]), stacks: Number(core[3]), carriers },
    rows,
  };
}

/**
 * PRTS's thoughts for the live theater, per seat and step: read from her own state (ps.botStrategyState.prts, the
 * role helpers of botPrtsRoles.js, her round plan ps._botSelf), her trace lines (m.onBotTrace, the classic theater's
 * Thought Bubble) and the opt-in lineup trace (m._prtsTrace, botPrtsTrace.js: the final arrangement's rehearsal pick,
 * the planner's branches), plus what she aims at in the shown shops: her spending plan (botPrtsEconomy.js
 * prtsSpendPlan) and her snipe list (botPrtsForesight.js scoreForesightSlot), both called read-only on the live state —
 * no rng draw (peekFutureShops clones the shop rng), no write; the plan runs with both trace hooks detached so it adds
 * no trace line of its own. Nothing a seat does not hold is filled in: a missing value stays null ("not recorded").
 * @param {() => any} getM the match
 * @param {string[]} errors the run's error list (a failure here is reported, never thrown into the match)
 */
function createThinker(getM, errors) {
  const last = new Map();
  const roles = new Map();
  const traces = new Map();
  const arranged = new Map();
  const planned = new Map();
  const aims = new Map();
  // per seat: the last `SECOND` trace line read (parseSecondLine) and its round
  const secondReads = new Map();
  // the export's reasoning (reasoning() below): per seat and round, in the order they began
  const archive = new Map();
  function archiveOf(seat, round) {
    const key = `${seat}|${round}`;
    let a = archive.get(key);
    if (!a) {
      if (archive.size >= REASONING_ENTRIES_MAX) archive.delete(archive.keys().next().value);
      archive.set(key, (a = { s: seat, r: round, notes: [], layout: null, plan: null }));
    }
    return a;
  }
  let traceN = 0;
  let read = 0;
  let failures = 0;
  const fail = (what, e) => {
    if (failures++ < THOUGHT_ERRORS_MAX) errors.push(`thoughts ${what}: ${String(e?.message || e).slice(0, 200)}`);
  };

  /** The lineup trace's new entries: each seat's last final arrangement ('final') and planner choice ('plan'). */
  function readTrace(m) {
    const tr = m._prtsTrace;
    if (!Array.isArray(tr)) return;
    for (; read < tr.length; read++) {
      const e = tr[read];
      if (!e || !Number.isInteger(e.s)) continue;
      if (e.k === 'final') {
        const r = e.rehearsal;
        const value = {
          r: e.r, path: e.path ?? null, via: cutText(e.via),
          rehearsed: !!r, done: r ? !!r.done : null, pick: r && Number.isInteger(r.pick) ? r.pick : null,
          alt: r ? !!r.alt : null, swaps: r && Array.isArray(r.swaps) ? r.swaps.length : null,
          // the layout record (botPrtsPlacement.js prtsLayoutRecord, within its own LAYOUT_RECORD_CHARS_MAX)
          layout: r?.layout && JSON.stringify(r.layout).length <= LAYOUT_JSON_MAX ? r.layout : null,
        };
        arranged.set(e.s, value);
        archiveOf(e.s, e.r).layout = value;
      } else if (e.k === 'plan') {
        planned.set(e.s, {
          r: e.r, best: e.best ?? null, tape: e.tape ?? 0, n: e.n ?? 0, alt: Number.isFinite(e.alt) ? e.alt : null,
          c: Array.isArray(e.c) ? e.c.slice(0, 6) : [],
        });
      }
    }
  }

  const bondOf = (ps, gd, id) => (id ? {
    id, count: ps.bonds?.[id]?.count ?? 0, active: !!ps.bonds?.[id]?.active, layers: ps.layers?.[id] ?? 0,
    top: Number.isFinite(topBondThreshold(gd, id)) ? topBondThreshold(gd, id) : null,
  } : null);

  /**
   * Playbook RH5: what she takes each alive teammate to do this round (botPrtsLeakSignal.js prtsMateMayLeak's rule: an
   * earlier seat's forecast of this round, else its last real battle) and her own forecast (null before her planner ran).
   */
  function leakOf(m, ps) {
    const order = Array.isArray(m.order) ? m.order : [];
    const me = order.indexOf(ps);
    const mates = order
      .filter((p) => p && p !== ps && p.alive !== false)
      .slice(0, THOUGHT_SEATS_MAX)
      .map((p) => {
        const own = p[LEAK_SIGNAL_FIELD];
        const forecast = order.indexOf(p) < me && own?.round === m.round && typeof own.leak === 'boolean';
        return {
          seat: p.seat,
          leak: forecast ? own.leak : prtsLeakedLastRound(m, p),
          from: forecast ? 'forecast' : 'last battle',
        };
      });
    const mine = ps[LEAK_SIGNAL_FIELD];
    return { own: mine?.round === m.round ? !!mine.leak : null, mates };
  }

  /**
   * Her board needs as the buy score reads them (botPrtsEconomy.js prtsBoardNeedGrades): per job need, supply and grade,
   * the wave traits she must answer, and the healing need's bleed (its extra, the round of the reading that set it and
   * that reading's weight: 1 this round, less when carried or read ahead). null without a profile table.
   */
  function needsOf(m, ps) {
    const g = prtsBoardNeedGrades(m, ps);
    if (!g) return null;
    const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
    const jobs = {};
    for (const k of NEED_JOBS) jobs[k] = { need: r2(g.need[k]), supply: r2(g.supply[k]), grade: g.grade[k] ?? null };
    const traits = Object.entries(g.traits || {})
      .slice(0, THOUGHT_LIST_MAX)
      .map(([k, t]) => ({ k, enemies: t.enemies, answered: r2(t.answered), grade: t.grade }));
    const bleed = g.bleed ? { extra: r2(g.bleed.extra), from: g.bleed.from, weight: g.bleed.weight } : null;
    return { lanes: g.lanes, jobs, traits, bleed };
  }

  /**
   * The second alliance rows of the plan card: prtsState `secondWorth` (the reading's ranking, its first rows) and the
   * `SECOND` trace line's rows of the same reading (more of them, with the mean stacks she projects to the boss round
   * and the redeploys she measured), each with the stacks she holds now (ps.layers). Every picked row first, then the
   * best SECOND_UNPICKED_MAX not picked; null before her reading this round.
   */
  function secondRowsOf(ps, worthRows, read, detail = null) {
    if (!worthRows && !read) return null;
    const traced = new Map((read?.rows || []).map((r) => [r.id, r]));
    // the reading's detail (botPrtsMacro.js prtsSecondDetail): the worth's parts by kind, the slot cost, the boss-round
    // stacks and the outsiders, for the rows it covers (the reading's first rows)
    const more = new Map((detail?.rows || []).map((r) => [r.id, r]));
    const rows = (worthRows || []).map((r) => ({ ...r }));
    for (const r of read?.rows || []) {
      if (!rows.some((x) => x.id === r.id)) rows.push({ id: r.id, worth: r.worth, tier: r.tier, slots: r.slots, picked: r.picked });
    }
    const out = rows.map((r) => ({
      ...r,
      now: ps.layers?.[r.id] ?? 0,
      stacks: traced.get(r.id)?.stacks ?? null,
      redeploys: traced.get(r.id)?.redeploys ?? null,
      kinds: more.get(r.id)?.kinds ?? null,
      cost: more.get(r.id)?.cost ?? null,
      boss: more.get(r.id)?.boss ?? null,
      out: more.get(r.id)?.out ?? null,
    }));
    const picked = out.filter((r) => r.picked);
    const rest = out.filter((r) => !r.picked).slice(0, SECOND_UNPICKED_MAX);
    return [...picked, ...rest].slice(0, THOUGHT_LIST_MAX);
  }

  /**
   * Playbook UV31: the operators whose being down at the end is no loss in her rehearsals this prep (botPrtsKnockouts.js
   * prtsLossExempt, the same call her rehearsal limits make, botPrtsJudge.js prtsRehearsalLimits), each with the
   * alliances its knock-out feeds, and the redeploy alliances that gate it with their tier. `on`: the gate is active at
   * that tier / one of the fed alliances is active on her board now (the battle decides per candidate). null when she
   * holds no such operator.
   */
  function exemptOf(m, ps) {
    const ex = prtsLossExempt(ps.gd || m.gd, ps);
    if (!ex) return null;
    const idOfUid = new Map(ps.allChess().map((p) => [p.uid, p.id]));
    const tierOf = (id) => (ps.bonds?.[id]?.active ? ps.bonds[id].tier ?? 0 : 0);
    return {
      gates: ex.gate.slice(0, THOUGHT_LIST_MAX).map(([id, tier]) => ({ id, tier, on: tierOf(id) >= tier })),
      units: ex.units.slice(0, THOUGHT_LIST_MAX).map(([uid, feeds]) => ({
        id: idOfUid.get(uid) ?? null,
        feeds: feeds.slice(0, THOUGHT_LIST_MAX),
        on: feeds.some((b) => !!ps.bonds?.[b]?.active),
      })),
    };
  }

  /**
   * The theater's "her plan" card, per step (bounded: a few hundred bytes): her judge order this prep
   * (botPrtsJudge.js prtsJudgeOrder: anchor / hyper / unite / boss / losses), the leak reading it follows, her board
   * needs, the second alliances' worth this round (prtsState `secondWorth`, botPrtsMacro.js buildPrtsRoundPlan, with the
   * `SECOND` trace line's stacks and redeploys: secondRowsOf), the core's carriers and stacks (`core`, that trace line),
   * the operators her rehearsals do not count as lost (`exempt`, exemptOf) and the
   * leftover pass of this prep once it ran (`leftover`, botPrtsEconomy.js prtsLeftoverSpend). The shop cards' values
   * and the funds the spending plan holds are in her `aim` (aimOf); her custom picks are in the seat's private view.
   */
  function planCardOf(m, ps, st) {
    const sw = st.secondWorth;
    const lo = st.leftover;
    const sr = secondReads.get(ps.seat);
    const read = sr && sr.r === m.round ? sr : null;
    const dt = prtsSecondDetail(ps);
    const detail = dt && dt.round === m.round ? dt : null;
    return {
      order: prtsJudgeOrder(m, ps),
      leak: leakOf(m, ps),
      needs: needsOf(m, ps),
      seconds: secondRowsOf(ps, sw?.round === m.round && Array.isArray(sw.rows) ? sw.rows : null, read, detail),
      core: read ? {
        ...read.core,
        now: read.core.id ? ps.layers?.[read.core.id] ?? 0 : null,
        carriers: read.core.carriers.slice(0, THOUGHT_LIST_MAX),
        // the core's projected stacks at the boss round (the same reading's projection)
        boss: detail && detail.core.id === read.core.id ? detail.core.boss : null,
      } : null,
      exempt: exemptOf(m, ps),
      leftover: lo?.round === m.round ? {
        kept: !!lo.kept, from: lo.from, level: lo.level, left: lo.left,
        buys: (lo.buys || []).slice(0, THOUGHT_LIST_MAX),
      } : null,
    };
  }

  function thoughtsOf(m, ps) {
    readTrace(m);
    const bot = m.botFor(ps)?.id ?? null;
    const st = ps.botStrategyState?.prts;
    if (bot !== 'prts' || !st || typeof st !== 'object') return { bot, prts: false };
    const gd = ps.gd || m.gd;
    // a seat not synced yet has no role: shown as not recorded, never a default
    const role = st.role ? effectivePrtsRole(m, ps, { rawRole: st.role }) : null;
    const designated = st.designatedRole || st.role || null;
    let log = roles.get(ps.seat);
    if (!log) roles.set(ps.seat, (log = []));
    if (role && (!log.length || log[log.length - 1][1] !== role)) {
      log.push([m.round, role]);
      if (log.length > THOUGHT_ROLES_MAX) log.shift();
    }
    const flags = [];
    if (role && isHyperFarmingActive(m, ps, role)) flags.push('Hyper farming window');
    if (designated && isAssemblingInvestor(m, ps, designated)) flags.push('Assembling Investor');
    if (st.bankedCoinRound === m.round) flags.push('Banked leftover funds in Alliance coins');
    if (st.prep?.round === m.round && st.prep.faHuntDone) flags.push('Final Assault item hunt done');
    if (st.pagerSeat === true) flags.push('Pager (Kjerag) seat');
    if (st.foresight === false) flags.push('Foresight off');
    const reserve = fundsReserveOf(m, ps);
    const target = role ? levelTargetsOf(m, ps, role)?.[m.round] : null;
    const cap = role ? hyperLevelCapOf(m, ps, role) : Infinity;
    const owned = ps.allChess();
    const idOfUid = new Map(owned.map((p) => [p.uid, p.id]));
    const locked = [...saleLockedUids(m, ps)].map((uid) => idOfUid.get(uid)).filter(Boolean).slice(0, THOUGHT_LIST_MAX);
    const keep = Array.isArray(ps._botSelf?.plan?.keep) ? ps._botSelf.plan.keep.slice(0, THOUGHT_LIST_MAX) : [];
    const copies = new Map();
    for (const p of owned) {
      if (gd.isGolden(p.id)) continue;
      const base = gd.baseIdOf(p.id);
      copies.set(base, (copies.get(base) || 0) + 1);
    }
    const pairs = [...copies].filter(([b, k]) => k + 1 >= (gd.mergeCount(b) || 3)).map(([b]) => b).slice(0, THOUGHT_LIST_MAX);
    const tl = traces.get(ps.seat);
    const pl = planned.get(ps.seat);
    const ar = arranged.get(ps.seat);
    let card = null;
    try {
      card = planCardOf(m, ps, st);
    } catch (e) {
      fail('plan card', e);
    }
    // the export keeps the round's last plan card of the seat (reasoning())
    if (card && Number.isInteger(m.round)) archiveOf(ps.seat, m.round).plan = card;
    return {
      bot, prts: true, role, designated, roles: log.slice(), plan: card,
      focus: bondOf(ps, gd, st.focus),
      second: bondOf(ps, gd, st.second),
      // playbook UV19: every second alliance she plays, best first (`second` is the first)
      seconds: (Array.isArray(st.seconds) ? st.seconds : (st.second ? [st.second] : [])).map((b) => bondOf(ps, gd, b)),
      band: ps.bandId ?? null,
      engine: st.engineMode ?? null,
      level: { now: ps.shop?.level ?? null, target: Number.isFinite(target) ? target : null, cap: Number.isFinite(cap) ? cap : null },
      reserve, flags, locked, keep, pairs,
      traces: tl && tl.r === m.round ? tl.lines.slice() : [],
      planner: pl && pl.r === m.round ? pl : null,
      rehearsal: ar && ar.r === m.round ? ar : null,
      cap: m.botRehearsal ?? null,
    };
  }

  /** Why a marked card matters, from the card itself (merge, focus, custom, engine ...); null when none of those. */
  function whyOf(ps, gd, slot, ctx) {
    if (slot.kind === 'item') return gd.item(slot.id)?.canGiveBond ? 'alliance item' : 'item';
    const rec = gd.chess(slot.id);
    const bonds = rec?.bonds || [];
    if (ps.completesChessMerge?.(slot.id)) return 'merge copy';
    if (ctx.focus && bonds.includes(ctx.focus)) return 'focus member';
    if (rec?.diyFor) return 'custom operator';
    if (bonds.includes(INVESTOR_BOND)) return 'Investor piece';
    if (bonds.some((b) => ENGINE_BONDS.includes(b))) return 'engine piece';
    if (bonds.some((b) => (ctx.seconds || (ctx.second ? [ctx.second] : [])).includes(b))) return 'second alliance member';
    return null;
  }

  /** Her spending plan over the shown shops and her snipe list's hits in them (row 0: the shop now, 1-4: the next ones). */
  function aimOf(m, ps, raw) {
    const gd = ps.gd || m.gd;
    const st = ps.botStrategyState.prts;
    const ctx = buildContext(m, ps);
    const reserve = fundsReserveOf(m, ps);
    const plan = prtsSpendPlan(m, ps, ctx, { reserve });
    const role = effectivePrtsRole(m, ps, { rawRole: st.role });
    // the snipe list's inputs as prtsSpendPlan builds them
    const ownedCounts = new Map();
    const ownedInvestBases = new Set();
    let ownedSwire304 = 0;
    for (const piece of ps.allChess()) {
      const pb = gd.baseIdOf(piece.id);
      if (!gd.isGolden(piece.id)) ownedCounts.set(pb, (ownedCounts.get(pb) || 0) + 1);
      if (pb === SWIRE_ALTER_BASE) ownedSwire304++;
      if ((gd.chess(piece.id)?.bonds || []).includes(INVESTOR_BOND)) ownedInvestBases.add(pb);
    }
    const snipeOpts = { role, focus: ctx.focus, ownedCounts, ownedInvestBases, ownedSwire304 };
    const marks = [];
    [ps.shop.slots, ...raw.map((r) => r.slots)].forEach((slots, row) => {
      (slots || []).forEach((slot, idx) => {
        if (!slot || slot.sold || !slot.id || marks.length >= THOUGHT_MARKS_MAX) return;
        const buy = row === 0 && plan.buys.includes(idx);
        const hit = scoreForesightSlot(m, ps, gd, slot, snipeOpts);
        if (!buy && !hit) return;
        marks.push({ row, idx, id: slot.id, buy, snipe: hit ? hit.score : null, why: whyOf(ps, gd, slot, ctx) });
      });
    });
    // rows 6i, 6j2, 6o: the operator each item gives on each carrier (botPrtsItems.js readItemResults, a clone of the
    // meta stream: the draw as it stands now), for the shop cards and the items she holds; `pick` is the plan's line for
    // a card of the shop now (buy it, equip it on that carrier)
    const pieceId = new Map(ps.allChess().map((p) => [p.uid, p.id]));
    // one entry per carrier operator and result (two copies of a carrier read the same)
    const resultsOf = (id) => {
      const out = new Map();
      for (const r of readItemResults(m, ps, id) || []) {
        const k = `${r.carrier.id}|${r.id}`;
        if (!out.has(k) && out.size < THOUGHT_RESULTS_MAX) out.set(k, [r.carrier.id, r.id]);
      }
      return [...out.values()];
    };
    const lines = new Map();
    for (const o of plan.options || []) if (o.reads) lines.set(o.idx, { gives: o.reads, carrier: pieceId.get(o.carrier) ?? null });
    // row SP17: a result that completes a merge rolls its reward offer from the shop stream as it stands (the item's
    // draw is on the meta stream): her read of that offer (predictMergeOffer) and the pick she would take, per result
    // operator, for the items of the shop now and the items she holds (a later shop's item is read as it stands now, so
    // no offer is shown for it). Its own context: the plan's has spent its merge read budget (MERGE_READS_PER_CTX).
    let offerCtx = null;
    const offersOf = (results) => {
      const out = [];
      for (const [, id] of results) {
        if (out.length >= THOUGHT_RESULTS_MAX || out.some((o) => o.id === id)) continue;
        const offer = predictMergeOffer(m, ps, id);
        if (!offer) continue;
        offerCtx ??= buildContext(m, ps);
        const read = prtsMergeOfferRead(m, ps, id, offerCtx, MERGE_OFFER_NOW);
        const ids = offer.ids.slice(0, THOUGHT_RESULTS_MAX);
        out.push({ id, ids, pick: read && read.pick < ids.length ? read.pick : null });
      }
      return out;
    };
    const reads = [];
    [ps.shop.slots, ...raw.map((r) => r.slots)].forEach((slots, row) => {
      (slots || []).forEach((slot, idx) => {
        if (!slot || slot.sold || slot.kind !== 'item' || reads.length >= THOUGHT_READS_MAX) return;
        const results = resultsOf(slot.id);
        if (!results.length) return;
        const offers = row === 0 ? offersOf(results) : [];
        reads.push({
          row, idx, id: slot.id, results, pick: row === 0 ? lines.get(idx) ?? null : null,
          ...(offers.length ? { offers } : {}),
        });
      });
    });
    const held = [];
    for (const p of [...ps.hand, ...(ps.temp || [])]) {
      if (!p || p.kind !== 'item' || held.length >= THOUGHT_READS_MAX) continue;
      const results = resultsOf(p.id);
      if (!results.length) continue;
      const offers = offersOf(results);
      held.push({ uid: p.uid, id: p.id, results, ...(offers.length ? { offers } : {}) });
    }
    // the plan card: each card of the shop now with her buy score (prtsBuyScore; a merge at its tier value, no offer read:
    // the plan's reads are in `options`), the plan's value of it when the plan kept it (net of price, needs included),
    // the needs it fills, whether its merge value rests on a read offer, and the card's own reason (whyOf)
    const r1 = (x) => Math.round(x * 10) / 10;
    const values = [];
    (ps.shop.slots || []).forEach((slot, idx) => {
      if (!slot || slot.sold || !slot.id || values.length >= THOUGHT_MARKS_MAX) return;
      const o = (plan.options || []).find((x) => x.idx === idx) || null;
      values.push({
        idx,
        id: slot.id,
        score: slot.kind === 'chess' ? r1(prtsBuyScore(m, ps, slot.id, ctx)) : null,
        plan: o && Number.isFinite(o.v) ? r1(o.v) : null,
        fills: Array.isArray(o?.fills) ? o.fills.slice(0, THOUGHT_RESULTS_MAX) : [],
        merge: o?.mergeId ? (o.unread ? 'tier value' : 'read offer') : null,
        protect: !!o?.protect,
        why: whyOf(ps, gd, slot, ctx),
      });
    });
    // the funds the plan holds (prtsPlanHold reads `held`): its buys in this shop, the rest for later shops and their
    // paid refreshes; a level-up the plan weighed (`level`: its price and whether the plan kept it)
    const nowSpend = plan.buys.reduce((a, idx) => a + ((plan.options || []).find((o) => o.idx === idx)?.price || 0), 0);
    return {
      buys: plan.buys.slice(), horizon: plan.horizon, depth: plan.depth, total: Math.round(plan.total * 10) / 10,
      freezeLook: !!plan.freezeLook, reserve, marks, reads, held, merge: mergeOffersOf(m, ps, gd),
      values,
      funds: {
        now: ps.funds,
        planHeld: Math.max(0, plan.held || 0),
        nowSpend,
        level: plan.level ? { price: plan.level.price, kept: !!plan.level.kept } : null,
      },
    };
  }

  /**
   * What a merge pays: the reward offer's tier (gamedata rewardOffer: min(shop level + tierOffset, maxTier)) and, for
   * each card of the shop now that completes a merge, the offer it would roll if bought now. Her own read
   * (botPrtsForesight.js predictMergeOffer, the one she values the merge by: the real path's pool and 自选 stock takes,
   * then `count` different operators from a clone of m.rngShop), with the pick she would take (`pick`, an index into
   * `ids`, or null when she reads no pick; economy prtsMergeOfferRead).
   */
  function mergeOffersOf(m, ps, gd) {
    if (typeof gd.rewardOffer !== 'function' || !m.rngShop?.clone || !m.pool) return null;
    const ro = gd.rewardOffer();
    const tier = Math.min((ps.shop?.level ?? 1) + ro.tierOffset, ro.maxTier);
    const offers = [];
    let ctx = null;
    (ps.shop.slots || []).forEach((slot, idx) => {
      if (!slot || slot.sold || slot.kind !== 'chess' || !slot.id) return;
      const offer = predictMergeOffer(m, ps, slot.id);
      if (!offer) return;
      ctx ??= buildContext(m, ps);
      const read = prtsMergeOfferRead(m, ps, slot.id, ctx, MERGE_OFFER_NOW);
      const ids = offer.ids.slice(0, THOUGHT_RESULTS_MAX);
      const pick = read && read.pick < ids.length ? read.pick : null;
      offers.push({ idx, id: slot.id, ids, pick });
    });
    return { tier, count: ro.count, offers };
  }

  /** What her aim depends on: her seat, the shown shops, and the teammates her context reads. */
  function aimKey(m, ps, raw) {
    const own = ps.allChess().map((p) => `${p.uid}:${p.id}`).join();
    const shop = (ps.shop.slots || []).map((s) => (s ? `${s.id}:${s.sold ? 1 : 0}` : '-')).join();
    const next = raw.map((r) => r.slots.map((s) => (s ? s.id : '-')).join()).join('|');
    const team = m.order.map((p) => `${p.alive ? 1 : 0}:${p.lp}:${p.bandId}:${JSON.stringify(p.bonds || {})}`).join('|');
    const st = ps.botStrategyState?.prts || {};
    // the item reads and the merge offer peeks draw on clones of the meta and shop streams: their positions count too
    const held = [...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item').map((p) => p.id).join();
    const streams = `${m.rngMeta?.state?.() ?? '-'}:${m.rngShop?.state?.() ?? '-'}`;
    return [m.round, m.phase, ps.funds, ps.shop.level, ps.shop.freeRefreshes, ps.hand.filter(Boolean).length, own, shop,
      next, team, st.role, st.focus, (st.seconds || [st.second]).join('+'), held, streams].join('#');
  }

  return {
    /** A trace line of the classic theater's Thought Bubble (m.onBotTrace), first shown at step `step`. */
    onTrace(entry, step) {
      const seat = Number(String(entry?.seat || '').slice(1));
      if (!Number.isInteger(seat)) return;
      // the SECOND line is read in full (its text runs past THOUGHT_TEXT_MAX): the page renders it from these facts
      const read = entry.stage === 'SECOND' ? parseSecondLine(entry.reason) : null;
      if (read) secondReads.set(seat, { r: entry.round, ...read });
      let tl = traces.get(seat);
      if (!tl || tl.r !== entry.round) traces.set(seat, (tl = { r: entry.round, lines: [] }));
      const ids = (x) => (Array.isArray(x) ? x.filter((s) => typeof s === 'string').slice(0, THOUGHT_TRACES_MAX) : null);
      // a LAYOUT line's facts (botPrts.js traceLayoutNote): the page writes its sentence from them
      const lay = entry.stage === 'LAYOUT' && entry.layout && typeof entry.layout === 'object'
        && JSON.stringify(entry.layout).length <= LAYOUT_NOTE_JSON_MAX ? entry.layout : null;
      const line = {
        n: ++traceN, step, stage: cutText(entry.stage), goal: cutWords(entry.goal), reason: cutWords(entry.reason),
        gate: cutText(entry.econGate),
        top: Array.isArray(entry.plannerTop) ? entry.plannerTop.slice(0, 4).map((c) => ({ label: cutText(c?.label), score: Number(c?.score) || 0 })) : null,
        // the structured fields the trace entry carries (botPrts.js MACRO / PLANNER, botPrtsEconomy.js INFINITE ...)
        role: cutText(entry.role ?? null),
        focus: cutText(entry.targetBond ?? null),
        seconds: ids(entry.secondBonds),
        engine: cutText(entry.engineMode ?? null),
        second: read ? { core: { ...read.core, carriers: read.core.carriers.slice(0, 4) }, rows: read.rows.slice(0, 6) } : null,
        ...(lay ? { layout: lay } : {}),
      };
      tl.lines.push(line);
      if (tl.lines.length > THOUGHT_TRACES_MAX) tl.lines.shift();
      // the export keeps every line of the round (up to REASONING_NOTES_MAX a seat and round), not only the last ones
      if (Number.isInteger(entry.round)) {
        const a = archiveOf(seat, entry.round);
        if (a.notes.length < REASONING_NOTES_MAX) a.notes.push(line);
      }
    },
    /** The seat's thoughts now, or null when unchanged since its previous step. */
    thoughts(ps) {
      const m = getM();
      let value;
      try {
        value = thoughtsOf(m, ps);
      } catch (e) {
        fail('state', e);
        value = { bot: null, prts: false, failed: true };
      }
      const json = JSON.stringify(value);
      if (last.get(ps.seat) === json) return null;
      last.set(ps.seat, json);
      return { value, bytes: json.length };
    },
    /** What she aims at in the shop now and the next shops `raw` (peekFutureShops rows); null for a non-PRTS seat. */
    aim(ps, raw) {
      const m = getM();
      if (m.botFor(ps)?.id !== 'prts' || !ps.botStrategyState?.prts?.role || !ps.isBot) return null;
      const key = aimKey(m, ps, raw);
      const prev = aims.get(ps.seat);
      if (prev && prev.key === key) return prev.value;
      let value = null;
      const trace = m._prtsTrace;
      const onTrace = m.onBotTrace;
      m._prtsTrace = null;
      m.onBotTrace = null;
      try {
        value = aimOf(m, ps, raw);
      } catch (e) {
        fail('aim', e);
      } finally {
        m._prtsTrace = trace;
        m.onBotTrace = onTrace;
      }
      aims.set(ps.seat, { key, value });
      return value;
    },
    /**
     * Her reasoning for the export (theaterApp.js exportRecord puts it in the file as `record.reasoning`): per seat and
     * round her notes, the layout record and the round's last plan card, oldest first, within REASONING_CHARS_MAX as
     * JSON. Over it the oldest detail goes first: the oldest rounds' plan cards, then their layouts' other candidates,
     * then their notes, then whole rounds; `trimmed` names what went. null when nothing was kept.
     */
    reasoning() {
      const rounds = [...archive.values()].map((a) => ({
        s: a.s, r: a.r, notes: a.notes.slice(), layout: a.layout ? { ...a.layout } : null, plan: a.plan,
      }));
      if (!rounds.length) return null;
      const out = { v: REASONING_VERSION, cap: REASONING_CHARS_MAX, rounds, trimmed: null };
      // sizes per entry (+1 for its comma), so a trim re-measures only the entry it changed
      const sizeOf = (x) => JSON.stringify(x).length + 1;
      const sizes = new Map(rounds.map((x) => [x, sizeOf(x)]));
      let size = 128;
      for (const n of sizes.values()) size += n;
      const trimmed = { plans: 0, candidates: 0, notes: 0, rounds: 0 };
      const drop = (fn) => {
        for (const x of out.rounds) { // loop-cap: REASONING_ENTRIES_MAX entries
          if (size <= REASONING_CHARS_MAX) return;
          if (!fn(x)) continue;
          const n = sizeOf(x);
          size += n - sizes.get(x);
          sizes.set(x, n);
        }
      };
      drop((x) => { if (!x.plan) return false; x.plan = null; trimmed.plans++; return true; });
      drop((x) => {
        const cands = x.layout?.layout?.cands;
        if (!Array.isArray(cands) || cands.length <= 2) return false;
        trimmed.candidates += cands.length - 2;
        x.layout = { ...x.layout, layout: { ...x.layout.layout, cands: cands.slice(0, 2) } };
        return true;
      });
      drop((x) => { if (!x.notes.length) return false; trimmed.notes += x.notes.length; x.notes = []; return true; });
      while (size > REASONING_CHARS_MAX && out.rounds.length > 1) { // loop-cap: REASONING_ENTRIES_MAX entries
        size -= sizes.get(out.rounds.shift());
        trimmed.rounds++;
      }
      if (trimmed.plans || trimmed.candidates || trimmed.notes || trimmed.rounds) out.trimmed = trimmed;
      return out;
    },
    /** After a step: the lineup trace keeps the current round only (and at most LIVE_PRTS_TRACE_MAX entries). */
    afterStep() {
      const m = getM();
      const tr = m._prtsTrace;
      if (!Array.isArray(tr)) return;
      readTrace(m);
      let k = 0;
      while (k < tr.length && !(tr[k]?.r >= m.round)) k++;
      if (tr.length - k > LIVE_PRTS_TRACE_MAX) k = tr.length - LIVE_PRTS_TRACE_MAX;
      if (k) {
        tr.splice(0, k);
        read = Math.max(0, read - k);
      }
    },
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
 * While taping, each seat entry also carries PRTS's `thoughts` (createThinker: role, focus / second alliance, plan
 * flags, trace lines, the rehearsal pick; null when unchanged) and in prep her `aim` (spending plan and snipe hits over
 * the shop now and the four foresight rows; left out when unchanged), and a step lists the `buys` [seat key, id] it
 * holds. Both are read-only: the record is the same with or without them (test/match/replay-live.test.js).
 *
 * opts: runBrowserMatch's match options, plus `expect` (liveActionKey of a loaded record's actions: the first
 * difference is reported as `diverged`), `maxRound` (stop once the match is past that round; tests; the stopped
 * result carries the actions so far) and `thoughts: false` (tape without the thoughts).
 * @param {ReturnType<typeof createReplayWorkerEnv>} env
 * @param {object} [opts]
 * @param {{ step?: (s: object) => void, gate?: (seq: number) => Promise<void>,
 *   attach?: (api: { query: (kind: string, seq?: number|null, seat?: number) => object|null }) => void,
 *   isCancelled?: () => boolean, yield?: () => Promise<void>, appVersion?: string | null }} [hooks]
 */
export async function runLiveMatch(env, opts = {}, hooks = {}) {
  const { botStrategy, rehearsal, seatStreams, bandSeats } = replayOptions(opts);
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
  const taping = typeof hooks.step === 'function';
  // her thoughts per seat and step (thoughtsOf / aimOf below): only while taping, `thoughts: false` turns them off
  const thinking = taping && opts.thoughts !== false;
  const thinker = thinking ? createThinker(() => m, errors) : null;
  const m = createReplayMatch(env, opts, {
    sched,
    errors,
    onEnd: (s) => { summary = s; },
    onBotTrace: thinker ? (entry) => thinker.onTrace(entry, seq + 1) : null,
    broadcast: (msg) => {
      if (!msg || msg.t !== 'm.ticker') return;
      tickers.push(stripT(msg));
      if (tickers.length > LIVE_TICKERS_MAX) tickers.shift();
    },
  });
  const rec = installRecorder(m);
  // the opt-in lineup trace (botPrtsTrace.js): the final arrangement's rehearsal pick and the planner's branches
  if (thinker && m.order.some((ps) => m.botFor(ps)?.id === 'prts')) m._prtsTrace = [];
  let scanned = 0;
  let diverged = null;
  let seq = 0;
  let lastPubJson = null;
  const lastPriv = new Map();
  const lastAim = new Map();
  const endedAt = new Set();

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

  /** The next four shops (peekFutureShops), as raw rows (her aim reads them) and as the tape's compact rows. */
  function foresightOf(ps) {
    if (m.phase !== PHASE.PREP || !ps.alive) return null;
    try {
      const raw = peekFutureShops(m, ps, 4);
      return {
        raw,
        rows: raw.map((row) => ({
          step: row.step,
          slots: row.slots.map((s) => (s ? { kind: s.kind, id: s.id, price: s.basePrice } : null)),
        })),
      };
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
    const buys = [];
    for (; scanned < rec.actions.length; scanned++) {
      const a = rec.actions[scanned];
      if (expect && !diverged && liveActionKey(a) !== expect[scanned]) {
        diverged = { at: scanned, want: expect[scanned] ?? 'end of record', got: liveActionKey(a) };
      }
      if (a.a === 'task') continue;
      if (a.a === 'buy' && a.id && buys.length < 16) buys.push([a.s, a.id]);
      if (a.a === 'shop') shop = a;
      else act = a;
    }
    const pick = act || shop;
    return { act: pick ? { ...pick } : null, buys };
  }

  function takeStep(kind) {
    const { act, buys } = scanActions();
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
      const fs = foresightOf(ps);
      if (fs) bytes += 400;
      const out = { seat: ps.seat, playerId: ps.playerId, priv: same ? null : priv, foresight: fs ? fs.rows : null };
      if (thinker) {
        // her thoughts (unchanged since the seat's previous step: null, like priv) and what she aims at in these shops
        const th = thinker.thoughts(ps);
        if (th) bytes += th.bytes;
        out.thoughts = th ? th.value : null;
        // her aim: sent when it changed (the same object comes back while its inputs are unchanged), else left out
        const aim = fs ? thinker.aim(ps, fs.raw) : null;
        if (!lastAim.has(ps.seat) || lastAim.get(ps.seat) !== aim) {
          lastAim.set(ps.seat, aim);
          out.aim = aim;
          if (aim) bytes += JSON.stringify(aim).length;
        }
      }
      return out;
    });
    thinker?.afterStep();
    // the game time each field's battle ended at (its result), once: the page's battle time readout and seek bar
    let ends = null;
    for (const f of m.fields || []) {
      const time = f?.result?.time;
      if (!f?.battleId || !Number.isFinite(time) || endedAt.has(f.battleId)) continue;
      endedAt.add(f.battleId);
      (ends ||= []).push([f.battleId, Math.round(time * 100) / 100]);
    }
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
      ...(buys.length ? { buys } : {}),
      ...(ends ? { ends } : {}),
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
    // the actions so far (a stopped run has no record): tests compare runs with and without the tape
    return { cancelled, stopped, errors, diverged, steps: seq, actions: rec.actions, reasoning: thinker ? thinker.reasoning() : null };
  }
  if (expect && !diverged && scanned !== expect.length) {
    diverged = { at: Math.min(scanned, expect.length), want: expect[scanned] ?? 'end of record', got: scanned < expect.length ? 'end of match' : liveActionKey(rec.actions[expect.length]) };
  }
  takeStep('end');
  const { record, botIds } = closeRecord(m, summary, hooks.appVersion, { botStrategy, rehearsal, seatStreams, bandSeats });
  m.dispose();
  // her reasoning per seat and round, for the export (the record itself is the same with or without the tape)
  const reasoning = thinker ? thinker.reasoning() : null;
  return { cancelled: false, stopped: false, record, errors, botIds, diverged, steps: seq, reasoning };
}
