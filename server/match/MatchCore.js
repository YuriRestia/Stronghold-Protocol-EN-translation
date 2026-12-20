// server/match/MatchCore.js — browser-safe match & meta engine (shared by Node Match and browser replay Worker):
// state machine, timers, round loop, co-op orchestration, broadcasting views (DESIGN §6, §8).
// Rules are documented in ./Match.js and docs/META.md.
//
// Zero Node APIs, zero process.env reads, zero llmGate / externalAI imports: platform-only wiring (SP_* env reading,
// external AI registry, test/prod external host) is injected by Match.js via internal opts hooks.

import { isContentHash } from '../../shared/plugins/identity.js';
import { ruleDataPatch, rulesChangeData } from '../../shared/ruleData.js';
import { PHASE, modeIdFor, normalizeRules } from '../../shared/constants.js';
import { POOL_MAX_CANDIDATES } from './botRehearsalPool.js';
import { DEFAULT_VERSION, versionById } from '../../shared/versions.js';
import { Battle } from '../sim/Battle.js';
import { DataSource } from '../sim/simdata.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { GameData } from './gamedata.js';
import { RealScheduler } from './scheduler.js';
import { SharedPool, SharedItemPool, drawDisabledBonds } from './pool.js';
import { PlayerState } from './PlayerState.js';
import { EffectDispatcher, getDefaultRegistry } from './effectsMeta.js';
import { setupMatchWaves } from './waves.js';
import { defineBotStrategy } from './botStrategyContract.js';
import { builtinBotStrategy } from './botStrategyList.js';
import { profileOf } from './botTactics.js';
import { GAME_SPEED, HEADLESS_SLICE_MS } from './fields.js';
import { MatchPlatform } from './match/platform.js';
import { MatchInfra } from './match/infra.js';
import { MatchMessaging } from './match/messaging.js';
import { MatchViews } from './match/views.js';
import { MatchWatch } from './match/watch.js';
import { MatchIntents } from './match/intents.js';
import { MatchPause } from './match/pause.js';
import { MatchPhases } from './match/phases.js';
import { MatchSetupVote } from './match/setupVote.js';
import { MatchSpDraft } from './match/spDraft.js';
import { MatchPrep } from './match/prep.js';
import { MatchCombat } from './match/combat.js';
import { MatchClientCombat } from './match/clientCombat.js';
import { MatchRehearsal, REHEARSAL_ANSWER_MS } from './match/rehearsal.js';
import { MatchBotTasks, guardBotStrategy } from './match/botTasks.js';
import { MatchBotBattles, BOT_BATTLE_ANSWER_MS } from './match/botBattles.js';
import { MatchReports } from './match/reports.js';
import { MatchUnite } from './match/unitePhase.js';
import { MatchBoss } from './match/bossRounds.js';
import { MatchSettle } from './match/settle.js';
import { installTestTrace } from './testTrace.js';
import { installRecorder } from './records.js';
import { MatchTestCommands } from './match/testCommands.js';
import { MatchOffers } from './match/offers.js';
import { MatchLargeRoom } from './match/largeRoom.js';
import { MatchOneForAll } from './match/oneForAll.js';

export { FLOW_TICKER_PRIORITY, DELAYS, BAND_TURN_SECONDS } from './match/common.js';

/**
 * §37.47 [ASSUMED]: 6 (was 3) — every distinct layout variant of a normal round (the positional plan and the five
 * REHEARSAL_VARIANTS; 8 rehearsed exactly the same games). In one rehearsal of six the winner was past the third candidate
 * (终极 solo, 419 rehearsals: hold 8 and kill 3 won 12 %); 终极 1–320 solo +2.19 ± 0.90, co-op +5.60 ± 1.65 (wins 73 → 92),
 * for about a third more rehearsal time per prep. More layouts only in the Final Assault changed nothing.
 */
const BOT_REHEARSAL_DEFAULT = 6;
/** Wall-clock ms of bot layout rehearsal per scheduler callback (real time; virtual time runs it in one go). */
const BOT_SLICE_MS = 8;
const noopLog = { info() {}, warn() {}, error() {}, debug() {} };

/** (fork) SP_BOT_REHEARSAL → layouts a bot rehearses per prep: an integer 0…8, anything else = unset. @param {unknown} v */
export function parseBotRehearsal(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,2}$/.test(s)) return undefined;
  const n = Number(s);
  return n >= 0 && n <= 8 ? n : undefined;
}

/** SP_VERIFY → 'off' | 'sample' | 'all'. */
export function parseVerify(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'all' || s === 'sample' ? s : 'off';
}

function defaultResolveBotStrategy(selection = 'legacy') {
  if (selection === '' || selection == null) return builtinBotStrategy('legacy');
  if (selection && typeof selection === 'object') return defineBotStrategy(selection);
  return builtinBotStrategy(selection);
}

function defaultResolveBotStrategySeats(selection, resolveBot = defaultResolveBotStrategy) {
  const out = {};
  if (selection == null || selection === '') return Object.freeze(out);
  let entries;
  if (typeof selection === 'string') {
    entries = selection.split(',').map((part) => {
      const at = part.indexOf(':');
      if (at < 0) throw new Error(`Bot strategy seats: expected seat:id, got "${part.trim()}"`);
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    });
  } else if (typeof selection === 'object' && !Array.isArray(selection)) entries = Object.entries(selection);
  else throw new Error('Bot strategy seats: a seat:id list or a { seat: id } object is required');
  if (entries.length > 4) throw new Error('Bot strategy seats: at most 4 seats');
  for (const [seat, choice] of entries) {
    if (!/^[0-3]$/.test(seat)) throw new Error(`Bot strategy seats: seat must be 0..3, got "${seat}"`);
    if (Object.hasOwn(out, seat)) throw new Error(`Bot strategy seats: seat ${seat} is listed twice`);
    if (choice == null || choice === '') throw new Error(`Bot strategy seats: seat ${seat} needs a strategy id`);
    try { out[seat] = resolveBot(choice); }
    catch (cause) { throw new Error(`Bot strategy seats: seat ${seat}: ${cause.message}`, { cause }); }
  }
  return Object.freeze(out);
}

const dsCache = new WeakMap();
function dataSourceFor(data) {
  if (!data || typeof data !== 'object' || !data.chess) return undefined;
  let ds = dsCache.get(data);
  if (!ds) { ds = new DataSource(data, null); dsCache.set(data, ds); }
  return ds;
}

export class MatchCore {
  /** @param {object} opts see MATCH INTERFACE in Match.js */
  constructor(opts, hooks = {}) {
    if (!opts || !Array.isArray(opts.seats) || opts.seats.length === 0) throw new TypeError('Match: seats required');
    if (typeof opts.send !== 'function' || typeof opts.broadcast !== 'function' || typeof opts.onEnd !== 'function') {
      throw new TypeError('Match: send/broadcast/onEnd callbacks required');
    }
    const readEnv = typeof hooks.env === 'function' ? hooks.env : () => undefined;
    const resolveBot = typeof hooks.resolveBotStrategy === 'function' ? hooks.resolveBotStrategy : defaultResolveBotStrategy;
    const resolveSeatBots = typeof hooks.resolveBotStrategySeats === 'function'
      ? hooks.resolveBotStrategySeats
      : (sel) => defaultResolveBotStrategySeats(sel, resolveBot);
    const createExt = typeof hooks.createExternalAI === 'function' ? hooks.createExternalAI : null;

    this.opts = opts;
    this.roomCode = opts.roomCode ?? '----';
    this.mode = opts.mode === 'solo' ? 'solo' : 'coop';
    this.difficulty = opts.difficulty;
    this.modeId = opts.modeId || modeIdFor(this.mode, opts.difficulty);
    /** lobby rules (shared/constants.js RULE_KEYS), fixed for the whole match */
    this.lobbyRules = normalizeRules(opts.lobbyRules);
    this.seed = (Number(opts.seed) >>> 0) || 1;
    // (fork) the server-wide match number (lobby: every match this server process created); 0 = not counted
    this.serverMatchNo = Number.isInteger(opts.serverMatchNo) && opts.serverMatchNo > 0 ? opts.serverMatchNo : 0;
    if (opts.altArtChance !== undefined) this.altArtChance = opts.altArtChance === 'every' || opts.altArtChance === 'picked' ? opts.altArtChance : null;
    this.log = opts.log || noopLog;
    this.sendFn = opts.send;
    this.broadcastFn = opts.broadcast;
    this.onEndFn = opts.onEnd;
    /** Opt-in diagnostic hook for bot thought bubbles; completely no-op unless supplied. */
    this.onBotTrace = typeof opts.onBotTrace === 'function' ? opts.onBotTrace : null;
    this.data = opts.data && typeof opts.data === 'object' ? opts.data : {};
    if (this.data.config?.version && !Object.hasOwn(this.data.config.modes || {}, this.modeId)) {
      throw new RangeError(`Match: mode ${this.modeId} is unavailable in ${this.data.config.version.id}`);
    }
    /** the room's content hash (opts.cs, DESIGN §32): every BattleSpec carries it */
    this.cs = isContentHash(opts.cs) ? opts.cs : null;
    /** the room's visual set (opts.vs, DESIGN §32.6): every BattleSpec names it */
    this.vs = isContentHash(opts.vs) ? opts.vs : null;
    /** a room with gameplay plugins (opts.requireCs): a client result must name this match's cs (reports.js) */
    this.requireCs = opts.requireCs === true && !!this.cs;
    /** a non-default official version's id (opts.version, DESIGN §35.23), else null (the default, act2autochess) */
    this.version = typeof opts.version === 'string' && opts.version !== DEFAULT_VERSION && versionById(opts.version) ? opts.version : null;
    if (Array.isArray(opts.kitted)) this.diyKitted = Object.freeze(opts.kitted.filter((id) => typeof id === 'string'));
    if (opts.rules && typeof opts.rules === 'object' && !Array.isArray(opts.rules)) this.rules = Object.freeze({ ...opts.rules });
    this.offers = Array.isArray(opts.offers) ? opts.offers : [];
    /** @type {any[]} the windows open right now (MatchOffers) */
    this.offerWin = [];
    /** @type {Map<object, any>} window → its deadline timer (tracked so dispose cancels it) */
    this._offerTimers = new Map();
    /** what runs once the last open window closes (a held-back round start / prep) */
    this._offerResume = null;
    /** window sequence (diagnostics and messages) */
    this.offerSeq = 0;
    // the rebalanced alliances of the lobby rules (shared/ruleData.js): this match's records, the shared data untouched
    if (rulesChangeData(this.lobbyRules)) {
      const patch = ruleDataPatch(this.data, this.lobbyRules);
      this.data = { ...this.data, chess: { ...(this.data.chess || {}), ...patch.chess }, garrisons: { ...(this.data.garrisons || {}), ...patch.garrisons }, bonds: { ...(this.data.bonds || {}), ...patch.bonds }, items: { ...(this.data.items || {}), ...patch.items } };
    }
    this.gd = new GameData(this.data, this.modeId);
    if (!this.difficulty) this.difficulty = this.gd.difficulty;
    this.isSolo = this.mode === 'solo' || this.gd.isSolo;
    /** 「AI 队友最后选择」 (opts.aiPicksLast, GitHub #338): humans draft before AI seats (MatchPhases.humansFirst) */
    this.aiPicksLast = !this.isSolo && opts.aiPicksLast === true;
    this.ownsScheduler = !opts.scheduler;
    this.sched = opts.scheduler || new RealScheduler({ now: opts.now || Date.now, onError: (e) => this.reportError('timer', e) });
    this.registry = opts.registry || getDefaultRegistry();
    this.dispatcher = new EffectDispatcher(this, this.registry);
    this.BattleClass = typeof opts.BattleClass === 'function' ? opts.BattleClass : Battle;
    this.battleContent = opts.battleContent || 'full';
    this.timerScale = Number.isFinite(opts.timerScale) && opts.timerScale >= 0 ? opts.timerScale : 1;
    this.gameSpeed = Number.isFinite(opts.combatSpeed) && opts.combatSpeed > 0 ? Math.min(opts.combatSpeed, 200) : GAME_SPEED;
    /**
     * layouts a bot rehearses per prep with the real simulation (bot.js; 0 = heuristic placement only). (fork) The
     * option goes up to POOL_MAX_CANDIDATES (64, the live per-prep cap of a pooled PRTS rehearsal) for sweeps and tests;
     * SP_BOT_REHEARSAL stays 0…8 and host-run seats use botTaskLayouts (still at most 8). The legacy bot's candidate
     * lists stop at 8 whatever the count.
     */
    const wantRehearsal = opts.botRehearsal ?? parseBotRehearsal(readEnv('SP_BOT_REHEARSAL'));
    this.botRehearsal = Number.isInteger(wantRehearsal) && wantRehearsal >= 0 ? Math.min(wantRehearsal, POOL_MAX_CANDIDATES) : BOT_REHEARSAL_DEFAULT;
    /**
     * (fork) PRTS tuning switch for sweeps (tools/botbench.mjs --prts-hypers): forces the team's hyper slots to 1 or 2
     * (botPrtsRoles.js prtsHyperMode). Any other value, 'auto' or none (live rooms), plays the default auto mode.
     */
    if (opts.prtsHypers === 1 || opts.prtsHypers === 2) this.prtsHypers = opts.prtsHypers;
    /**
     * (fork) PRTS measurement switch for sweeps (tools/botbench.mjs --prts-hyper-judge): 'anchor' judges a designated
     * hyper's rehearsals, probes and planner by the anchor order, 'always' by the hyper order whatever her anchors
     * signal (botPrtsJudge.js prtsHyperJudge). Any other value, 'signal' or none (live rooms), keeps the default: the
     * hyper order while her anchors are taken to clear without a leak. It travels in the bot world (botWorld.js
     * MATCH_FIELDS), so the planner's shadow and a host-run copy read it too.
     */
    if (opts.prtsHyperJudge === 'anchor' || opts.prtsHyperJudge === 'always') this.prtsHyperJudge = opts.prtsHyperJudge;
    this.bot = resolveBot(opts.botStrategy ?? readEnv('SP_BOT_STRATEGY'));
    /** per-seat overrides of this.bot (seat → strategy; empty by default — botFor) */
    this.seatBots = resolveSeatBots(opts.botStrategySeats ?? readEnv('SP_BOT_STRATEGY_SEATS'));
    /** wall-clock budget of one rehearsal slice (scheduleBotPrep) */
    this.botSliceMs = Number.isFinite(opts.botSliceMs) && opts.botSliceMs > 0 ? opts.botSliceMs : this.sched.virtual ? Infinity : BOT_SLICE_MS;
    this.botRehearsalDelegate = opts.botRehearsalDelegate != null
      ? !!opts.botRehearsalDelegate
      : String(readEnv('SP_BOT_REHEARSAL') || '').trim().toLowerCase() === 'host';
    /** wall-clock ms the host has to answer a delegated rehearsal (engine option: tests shorten it) */
    this.botRehearsalDelegateMs = Number.isFinite(opts.botRehearsalDelegateMs) && opts.botRehearsalDelegateMs > 0 ? opts.botRehearsalDelegateMs : REHEARSAL_ANSWER_MS;
    /** the room's current host (opts.hostId; server/lobby.js room.hostId — setHost follows a migration) */
    this.hostId = typeof opts.hostId === 'string' ? opts.hostId : null;
    this.test = opts.test === true;
    if (this.test) {
      this.testTimers = true;
      this.testActions = 0;
      /** @type {{ seq: number, playerId: string, cmd: string, args: object, at: number, ok: boolean, code?: string }[]} */
      this.testLog = [];
      /** @type {Map<string, number[]>} command → scheduler timestamps inside the rate window */
      this._testRate = new Map();
      this._testSeq = 0;
      this._testHeld = null;
      this._testArmed = null;
      this.testReplayable = true;
      this._testSliceBudget = null;
      this._testSliceCount = 0;
    }
    this.botExecution = opts.botExecution === 'host' ? 'host' : 'local';
    this.seatStreams = opts.seatStreams === true || this.botExecution === 'host';
    if (this.botExecution === 'host') {
      const hostBot = String(opts.hostBotStrategy ?? readEnv('SP_HOST_BOT_STRATEGY') ?? '').trim();
      if (hostBot) this.bot = resolveBot(hostBot);
      this.bot = guardBotStrategy(this.bot);
      this.seatBots = Object.freeze(Object.fromEntries(Object.entries(this.seatBots).map(([seat, s]) => [seat, guardBotStrategy(s)])));
    }
    /** (fork) layouts a bot rehearses when its prep runs on the executor (every `m.botRehearsal` gate reads this on the copy) */
    this.botTaskLayouts = Number.isInteger(opts.botTaskLayouts) && opts.botTaskLayouts >= 0 ? Math.min(opts.botTaskLayouts, 8) : BOT_REHEARSAL_DEFAULT;
    /** (fork) who plays a bot seat's prep in host mode: submit({ taskId, playerId, world }), cancel(taskId); null = nobody */
    this.botExecutor = opts.botExecutor ?? null;
    /** (fork) 'host': a field no connected human plays runs in a human's browser, never here (match/botBattles.js; default 'server') */
    this.botBattles = String(opts.botBattles ?? readEnv('SP_BOT_BATTLES') ?? '').trim().toLowerCase() === 'host' ? 'host' : 'server';
    this.botBattleAnswerMs = Number.isFinite(opts.botBattleAnswerMs) && opts.botBattleAnswerMs > 0 ? opts.botBattleAnswerMs : BOT_BATTLE_ANSWER_MS;
    this.botBattleStats = { sent: 0, done: 0, rejected: 0, timeouts: 0, synthetic: 0 };
    /** @type {Map<string, number>} timeouts per human; at BOT_HOST_STRIKES they are not asked again this match */
    this._botHostStrikes = new Map();
    /** @type {Set<string>} */
    this._botHostDemoted = new Set();
    /** @type {Set<string>} humans whose tab is hidden (b.botHidden): not asked while it stays so */
    this._botHostHidden = new Set();
    /** @type {Set<string>} (fork) humans whose bot Worker is up this connection: their `starting` receipts no longer count */
    this._botWorkerUp = new Set();
    this.botTaskStats = { sent: 0, stale: 0, failovers: 0, timeouts: 0, errors: 0, hidden: 0, noHost: 0 };
    this._botHurryRound = -1;
    this._botBudgetRound = -1;
    this._botBudgetUntil = 0;
    /** @type {Array<{ ps: any, token: number, round: number }>} seats waiting for the executor, one at a time */
    this._botQueue = [];
    /** @type {null | { entry: any, task: any, stale: number }} the seat the executor is playing */
    this._botActive = null;
    /** @type {Map<string, any>} (fork) PRTS seats past their plan, rehearsing beside the seat planning (match/botTasks.js) */
    this._botRehearsing = new Map();
    this._botPumpQueued = false;
    /** @type {Map<string, number>} 'round:seat' → tasks started (a retry rolls differently from the attempt that went stale) */
    this._botAttempts = new Map();
    /** @type {Map<string, { id: string, job: any, executor: string, timer: any }>} delegated rehearsals in flight */
    this._rehearsalTasks = new Map();
    this._rehearsalSeq = 0;
    /** how this match's delegated rehearsals ended (the log lines above; the tests read it) */
    this.rehearsalStats = { delegated: 0, answered: 0, takeovers: 0 };
    this.simPool = opts.simPool || null;
    /** how the bot rehearsals that were offered to `simPool` ended — separate from rehearsalStats (its keys are asserted) */
    this.rehearsalPoolStats = { pooled: 0, accepted: 0, fallbacks: 0 };
    this.ds = dataSourceFor(this.data);
    /** client-side combat (DESIGN §14) — see Match.js header */
    this.clientCombat = opts.clientCombat != null ? !!opts.clientCombat : String(readEnv('SP_COMBAT') || '').toLowerCase() !== 'server';
    this.verifyMode = parseVerify(opts.verify ?? readEnv('SP_VERIFY'));
    /** wall-clock ms per slice of a server-run normal / 联防 field (virtual time: at once) */
    this.headlessSliceMs = Number.isFinite(opts.headlessSliceMs) && opts.headlessSliceMs > 0 ? opts.headlessSliceMs : this.sched.virtual ? Infinity : HEADLESS_SLICE_MS;
    this.verifyStats = { checked: 0, mismatches: 0, rejected: 0, takeovers: 0 };
    this._battleSeq = 0;
    this.paused = false;
    this.pauseQuiet = false;
    this._pausedAt = 0;
    this.pausedMs = 0;
    this._bossPubTimer = null;
    this._bossPubAt = -Infinity;
    this._bossClockOn = false;
    this.battlePrefix = `${this.seed.toString(36)}${Number.isInteger(opts.matchNo) && opts.matchNo > 0 ? `-${opts.matchNo.toString(36)}` : ''}`;
    this._progressTimer = null;
    this._bossClock = null;
    this._lastPoolAt = -Infinity;
    this._poolTimer = null;
    this._lastPoolKey = '';
    this.pacer = null;

    const rng = (name) => createRng(deriveSeed(this.seed, name));
    this.rngSetup = rng('setup');
    this.rngShop = rng('shop');
    this.rngWaves = rng('waves');
    this.rngDraft = rng('draft');
    this.rngBots = rng('bots');
    this.rngMeta = rng('meta');

    /** @type {Map<string, PlayerState>} */
    this.players = new Map();
    const seen = new Set();
    for (const s of opts.seats) {
      if (!s || typeof s.playerId !== 'string' || seen.has(s.playerId)) continue;
      seen.add(s.playerId);
      this.players.set(s.playerId, new PlayerState(this, s));
    }
    if (!this.players.size) throw new TypeError('Match: seats required');
    this.order = [...this.players.values()].sort((a, b) => a.seat - b.seat);
    /**
     * @type {Map<string, { playerId: string, isBot: false, left: false, alive: false, connected: true, spectator: true }>}
     */
    this.spectators = new Map();
    for (const id of Array.isArray(opts.spectators) ? opts.spectators : []) this._spectator(id);
    this.loneHuman = this.order.filter((p) => !p.isBot).length === 1;
    this._initLargeRoom(opts);
    this._initOneForAll(opts);

    // per-match setup (DESIGN §6.5)
    const setup = setupMatchWaves(this.gd, this.rngSetup, { stageId: this.lobbyRules.stage });
    this.stageId = setup.stageId;
    this.stage = this.stageId ? this.gd.stage(this.stageId) : null;
    this.factions = setup.factions;
    this.bossId = setup.bossId;
    this.hiddenBossId = setup.hiddenBossId;
    const bans = drawDisabledBonds(this.gd, this.rngSetup, { picks: this.lobbyRules.bans });
    this.disabledBonds = bans.drawn;
    this.staticInactiveBonds = bans.staticOff;
    this.bannedChess = bans.banned;
    this.pool = new SharedPool(this.gd, { banned: bans.banned, scale: this.roomScale });
    this.itemPool = new SharedItemPool(this.gd, () => this.order, this.roomScale);
    for (const ps of this.order) {
      const prof = ps.isBot ? profileOf(this.botFor(ps)) : null;
      // the match itself goes along: a per-seat picker may draw its loadout from the seed (botPrtsMacro.js prtsDiyPicksFor)
      const picks = prof ? (typeof prof.diyPicksFor === 'function' ? prof.diyPicksFor(ps.seat, this) : prof.diyPicks) : null;
      if (picks) ps.setDiy(picks, { bot: true, ...(this.diyKitted ? { kitted: this.diyKitted } : {}) });
    }
    const off = new Set([...bans.drawn, ...bans.staticOff]);
    for (const ps of this.order) ps.initDiyStock(off);

    this.phase = PHASE.LOBBY;
    this.round = 0;
    this.deadline = 0;
    this.overtimeAt = 0;
    this.uidSeq = 0;
    this.ended = false;
    this.disposed = false;
    this.startedAt = this.sched.now();
    /** @type {Set<any>} */
    this._timers = new Set();
    this._phaseTimer = null;
    this._infoAdvanceTimer = null;
    this.setupRevision = 0;
    this.setupVote = null;
    this._setupVoteSeq = 0;
    /** @type {Map<string, number>} last accepted 重刷本局 start per seat (30 s cooldown; DESIGN §28.21) */
    this._rerollStartAt = new Map();
    /** (fork) 'public' | 'matchmade' | null: no setup reroll in a room strangers could join (Lobby.rerollLock) */
    this.rerollLock = opts.rerollLock === 'public' || opts.rerollLock === 'matchmade' ? opts.rerollLock : null;
    this._turnTimer = null;
    this._pubDirty = false;
    this._pubTimer = null;
    this._lastPubAt = -Infinity;
    this._lastPubJson = '';
    /** @type {Set<PlayerState>} */
    this._privDirty = new Set();
    this.errors = [];
    this.errorCount = 0;
    this.simErrors = 0;
    /** @type {Map<string, { label: string, who: string, message: string, stack: string|null, battles: number, count: number }>} */
    this.simErrorLog = new Map();
    this._prepEndQueued = false;

    this.draft = null;
    this.sp = null;
    this.wave = null;
    this.bossWaves = null;
    this.bossPairs = null;
    this.bossPairsRound = null;
    this.fields = [];
    this.runner = null;
    /** playerId → fieldId */
    this.watchers = new Map();
    this.watchPref = new Map();
    this.lastResults = new Map();
    this.unitePlan = null;
    this._uniteWatchdog = null;
    this._uniteWatchdogArm = null;
    this.uniteResultView = null;
    this._uniteLeftKey = null;
    this._uniteBounds = null;
    this.teamLp = null;
    this.bossPool = null;
    this.hiddenLayerSum = 0;
    this.hiddenReached = false;
    this.outcome = null;
    this._turnToken = 0;
    this.externalAI = createExt ? createExt(this, opts) : null;
    if (this.test && opts.journal !== false) installTestTrace(this, opts);
    if (opts.record === true) installRecorder(this);
  }

  /**
   * Emit an opt-in diagnostic trace entry for replay thought bubbles; zero-cost no-op when untraced.
   * @param {any} seatOrPlayerId PlayerState, numeric seat, or playerId string
   * @param {object} entry trace metadata (role, targetBond, econGate, plannerTop, reason, ...)
   */
  recordBotTrace(seatOrPlayerId, entry) {
    if (!this.onBotTrace || !entry || typeof entry !== 'object') return;
    let ps = null;
    if (seatOrPlayerId && typeof seatOrPlayerId === 'object' && 'seat' in seatOrPlayerId) ps = seatOrPlayerId;
    else if (typeof seatOrPlayerId === 'number') ps = this.order.find((p) => p.seat === seatOrPlayerId) || null;
    else if (typeof seatOrPlayerId === 'string') ps = this.players.get(seatOrPlayerId) || null;
    const seat = ps ? `s${ps.seat}` : (typeof seatOrPlayerId === 'number' ? `s${seatOrPlayerId}` : String(seatOrPlayerId || 's0'));
    try {
      this.onBotTrace({ round: this.round, phase: this.phase, seat, ...entry });
    } catch { /* diagnostics must never disrupt a match */ }
  }
}

// the method modules, in this order (a name defined twice is an error, never a silent override)
for (const part of [MatchPlatform, MatchInfra, MatchMessaging, MatchViews, MatchWatch, MatchIntents, MatchPause, MatchPhases, MatchSetupVote, MatchSpDraft, MatchPrep, MatchCombat, MatchClientCombat, MatchRehearsal, MatchBotTasks, MatchBotBattles, MatchReports, MatchUnite, MatchBoss, MatchSettle, MatchTestCommands, MatchOffers, MatchLargeRoom, MatchOneForAll]) {
  for (const key of Reflect.ownKeys(part.prototype)) {
    if (key === 'constructor') continue;
    if (Object.prototype.hasOwnProperty.call(MatchCore.prototype, key)) throw new Error(`Match.${String(key)} is defined twice`);
    Object.defineProperty(MatchCore.prototype, key, Object.getOwnPropertyDescriptor(part.prototype, key));
  }
}
