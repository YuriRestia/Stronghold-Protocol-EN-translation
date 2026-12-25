// server/match/match/botTasks.js — (fork) Match methods: a bot seat's prep played in a human's browser
// (docs/host-browser-bots.md). The real bot code runs against a restored copy of the match (server/match/shadowMatch.js);
// this side reserves what the copy needs, sends the snapshot (server/match/botWorld.js) and applies the returned moves
// as the same `g.*` intents a human sends.
//
// Seat streams: a refresh's cards come from `rngShop`, and the bot reacts to them in the same prep, so the copy has to
// roll what the server will roll. While a bot seat's moves run, on both sides, that seat draws from random streams of its
// own and takes uids from a reserved block (`withSeatStreams`). Human seats keep the shared streams.
//
// A bot's band or card pick is a small task on the same frames: one `final` batch with one move (design B10).
//
// Live frames: b.botTask → b.botReceived (at once) → b.botMoves { batch: 'plan' } → b.botAck → b.botMoves { batch: 'final' }.
// (fork) A PRTS seat's plan batch may carry a memo with its leak forecast of the round (botWorld.js applyPlanMemo).
// A receipt with `starting: true` says the page's Worker is still starting: b.botLoaded then opens the plan window, and
// BOT_START_MS bounds the wait for it, so a Worker that never comes up still fails over.
// b.botHurry stops the rehearsal at the best layout so far, b.botCancel drops the task. No receipt, a silent executor, a
// failed task, a hidden tab or a lost connection moves the seat to the next human with a fresh snapshot; moves already
// applied stay. With nobody left, the seat keeps its board and readies up: the server makes no bot decision.
//
// Installed on Match.prototype by server/match/Match.js (a method container: never instantiated; `this` is the match).

import { PHASE, ERR } from '../../../shared/constants.js';
import { validateC2S } from '../../../shared/protocol.js';
import { createRng, deriveSeed } from '../../sim/rng.js';
import { buildWorld, seatHash, applyMemo, applyPlanMemo } from '../botWorld.js';
import { DELAYS, OK, fail } from './common.js';

/** Uids reserved per task: far more pieces than a prep can create (a batch holds at most MAX_BATCH_MOVES moves). */
export const BOT_UID_BLOCK = 4096;
/** The most moves one batch may carry. The traced maximum is 43 for a whole prep; a batch past this is refused. */
export const MAX_BATCH_MOVES = 200;
/** Fresh snapshots a seat gets per prep before it keeps its board and readies up (design B7). */
export const MAX_BOT_ATTEMPTS = 3;
/** Wall-clock ms for b.botReceived. 2 s lost tasks in a real game: a page's main thread can be that busy at the start of a prep. */
export const BOT_RECEIPT_MS = 5000;
/** Wall-clock ms for the plan batch after the receipt (or after b.botLoaded, when the Worker was starting): the plan on a slow device. */
export const BOT_PLAN_MS = 10000;
/**
 * Wall-clock ms for b.botLoaded after a `starting` receipt: the page waits for its screen to settle (botHost.js
 * BOT_SCREEN_WAIT_MS, 10 s) and then loads the Worker, about 16 s on 5 Mbps / 100 ms. [ASSUMED] With BOT_PLAN_MS after it, a
 * first task ends within 40 s of its receipt even when the Worker never comes up.
 */
export const BOT_START_MS = 30000;
/** Wall-clock ms on top of a seat's rehearsal budget for the final batch to arrive. */
export const BOT_GRACE_MS = 3000;
/**
 * (fork, the owner's decision 2026-12-19; docs/host-browser-bots.md B14) A PRTS seat played in a browser thinks for this
 * long from its plan ack, beside the other PRTS seats (each on its share of the page's simulation pool), not after them.
 * The humans' all-Ready hurry does not cut it.
 */
export const PRTS_WINDOW_MS = 15000;
/** That window always ends this long before the prep timer. */
export const PRTS_PREP_MARGIN_MS = 3000;

/** What a bot's move list may contain. Never g.leave, g.autoplay, g.pause or g.test. */
const BOT_INTENTS = new Set(['g.buy', 'g.refresh', 'g.freeze', 'g.levelUp', 'g.sell', 'g.move', 'g.equip', 'g.art',
  'g.destroy', 'g.unequip', 'g.reward', 'g.choice', 'g.ready', 'g.band']);
/** The one move with no intent: the rule-level temp resolve bot.js calls (`ps.resolveTemp`). Only this path accepts it. */
const RESOLVE_TEMP = 'bot.resolveTemp';

/** (fork) The most candidates a rehearsal mark may name (botRehearsalPool.js POOL_MAX_CANDIDATES). */
const MARK_MAX = 64;
const markInt = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);

/** (fork) The most passes and wall ms a probe summary may name (botPrtsProbe.js PROBE_PASSES 3, PROBE_STAGE_MS 3 s, with room). */
const PROBE_MARK_PASSES = 8;
const PROBE_MARK_MS = 60000;

/**
 * (fork, docs/host-browser-bots.md B14) A PRTS seat's buy-probe summary in its rehearsal mark, checked:
 * `{ asked, completed, passes, ms, changed }` (at most 64 probes, completed and changed within them), or null.
 */
function probeMark(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const asked = markInt(raw.asked, MARK_MAX);
  if (asked == null) return null;
  const completed = markInt(raw.completed, asked);
  const changed = markInt(raw.changed, asked);
  const passes = markInt(raw.passes, PROBE_MARK_PASSES);
  const ms = markInt(raw.ms, PROBE_MARK_MS);
  if (completed == null || changed == null || passes == null || ms == null) return null;
  return { asked, completed, passes, ms, changed };
}

/**
 * (fork) A final batch's rehearsal mark, checked: `{ candidates, completed, choice, simulated: [index…], pooled?, probes? }`
 * with every number inside the candidate count (at most 64), or null. What a re-run needs to pick the same layout: which
 * candidates the live window simulated, and which it chose. `probes` (B14): what the seat's buy probes asked of the pool
 * and got back; a malformed one is dropped and the rest of the mark kept.
 */
export function rehearsalMark(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const candidates = markInt(raw.candidates, MARK_MAX);
  if (candidates == null) return null;
  const completed = markInt(raw.completed, candidates);
  const choice = markInt(raw.choice, Math.max(0, candidates - 1));
  if (completed == null || choice == null || !Array.isArray(raw.simulated) || raw.simulated.length > candidates) return null;
  const simulated = [...new Set(raw.simulated)].filter((i) => markInt(i, candidates - 1) != null).sort((a, b) => a - b);
  if (simulated.length !== raw.simulated.length) return null;
  const probes = probeMark(raw.probes);
  return { candidates, completed, choice, simulated, ...(raw.pooled === true ? { pooled: 1 } : {}), ...(probes ? { probes } : {}) };
}

/** A strategy whose decision hooks throw: what the server holds in host mode. Its id and external `decide` stay usable. */
export function guardBotStrategy(strategy) {
  const hooks = {};
  for (const hook of ['pickBand', 'pickCard', 'prepBegin', 'prepEnd']) {
    hooks[hook] = { value: () => { throw new Error(`bot code on the server in host mode: ${hook}`); } };
  }
  return Object.create(strategy, hooks);
}

export class MatchBotTasks {
  /**
   * A seat's task: its streams and uid block for this prep. The seeds are derived, so both sides start from the same
   * state; `attempt` gives a retry different rolls than the attempt that went stale.
   */
  newBotTask(ps) {
    const key = `${this.round}:${ps.seat}`;
    const attempt = this._botAttempts.get(key) ?? 0;
    this._botAttempts.set(key, attempt + 1);
    const seeds = {
      shop: deriveSeed(this.seed, `botShop:${key}:${attempt}`),
      meta: deriveSeed(this.seed, `botMeta:${key}:${attempt}`),
      bots: deriveSeed(this.seed, `botRng:${key}:${attempt}`),
    };
    const uidBase = this.uidSeq;
    this.uidSeq += BOT_UID_BLOCK;
    return {
      id: `${this.battlePrefix}.bot.${key}.${attempt}`, playerId: ps.playerId, round: this.round, attempt, seeds, uidBase,
      uidCursor: uidBase, rngShop: createRng(seeds.shop), rngMeta: createRng(seeds.meta), rngBots: createRng(seeds.bots),
    };
  }

  /** Run `fn` with the task's streams and uid block in place of the match's (always restored; synchronous only). */
  withSeatStreams(task, fn) {
    const { rngShop, rngMeta, rngBots, uidSeq } = this;
    this.rngShop = task.rngShop;
    this.rngMeta = task.rngMeta;
    this.rngBots = task.rngBots;
    this.uidSeq = task.uidCursor;
    try {
      return fn();
    } finally {
      task.uidCursor = this.uidSeq;
      this.rngShop = rngShop;
      this.rngMeta = rngMeta;
      this.rngBots = rngBots;
      this.uidSeq = uidSeq;
      if (task.uidCursor - task.uidBase > BOT_UID_BLOCK) this.reportError(`bot ${task.playerId}`, new RangeError('uid block overrun'));
    }
  }

  /** Run a pick on the seat's streams when the match uses them, as its task on the executor does (the parity test compares them). */
  _onBotSeat(ps, fn) {
    return this.seatStreams ? this.withSeatStreams(this.newBotTask(ps), fn) : fn();
  }

  /** Host mode: a band or card pick. `fallback` is the rule's own pick, for when nobody can make it. */
  _startBotPick(ps, pick, live, fallback) {
    this.cancelBotTasks(); // a pick still running belongs to a turn that is over
    this._startBotTask({ ps, pick, live: () => live() && ps.botControlled, fallback });
  }

  /** Tell the first executor early, so the first pick of a match does not wait for a Worker to start. */
  _botWarm() {
    if (this.botExecution !== 'host' && this.botBattles !== 'host') return;
    if (this.botExecutor || !this.order.some((p) => p.isBot)) return;
    const pid = this._botExecutorFor();
    if (pid) this.sendTo(pid, { t: 'b.botWarm', ...this._botContent() });
  }

  /** Host mode: this seat plays its prep on an executor, one seat at a time per room (each bot changes the shared pool). */
  queueBotPrep(ps) {
    ps._botPrepToken = (ps._botPrepToken || 0) + 1;
    this._botQueue.push({ ps, token: ps._botPrepToken, round: this.round });
    if (this._botActive || this._botPumpQueued) return;
    this._botPumpQueued = true;
    this.later(this.scaled(DELAYS.BOT_ACTION), () => { this._botPumpQueued = false; this._pumpBotQueue(); });
  }

  /**
   * Start the next seat that still wants its prep. One seat at a time plans (its buys change the shared pool the next one
   * rolls from); (fork) a PRTS seat past its plan rehearses beside the next ones (`_botRehearsing`), and a seat of another
   * strategy waits until none rehearses, so it plays exactly as before.
   */
  _pumpBotQueue() {
    while (!this._botActive && this._botQueue.length) { // loop-cap: the queue (one shift a pass)
      const entry = this._botQueue[0];
      if (this._botRehearsing.size && this._botEntryLive(entry) && !this._botParallel(entry)) break;
      this._botQueue.shift();
      if (this._botEntryLive(entry)) this._startBotTask(entry);
    }
    this._botFlushFinals();
  }

  /** (fork) A seat whose rehearsal runs beside the others: a PRTS prep played in a human's browser. */
  _botParallel(entry) {
    return !this.botExecutor && !entry.pick && this.botFor(entry.ps)?.id === 'prts';
  }

  /** (fork) The task of `taskId`: the one planning, or a PRTS seat rehearsing beside it. */
  _botActiveOf(taskId) {
    if (this._botActive && this._botActive.task.id === taskId) return this._botActive;
    return this._botRehearsing.get(taskId) || null;
  }

  /** (fork) The task is still the match's (planning or rehearsing). */
  _botLive(active) {
    return this._botActive === active || this._botRehearsing.get(active.task.id) === active;
  }

  /** (fork) A PRTS seat's window from its plan ack: PRTS_WINDOW_MS, ending PRTS_PREP_MARGIN_MS before the prep timer. */
  _botWindowMs() {
    if (!(this.deadline > 0)) return PRTS_WINDOW_MS;
    return Math.max(0, Math.min(PRTS_WINDOW_MS, Math.floor(this.deadline - this.sched.now() - PRTS_PREP_MARGIN_MS)));
  }

  /**
   * (fork) A PRTS seat's final batch waits while a seat still plans or is still to plan (its sales could make that plan
   * stale), and in a boss round also for the seats that started before it (their final stage buys items from the shared
   * stock in seat order). Otherwise it is applied as it comes: a seat done early readies early.
   */
  _botHoldFinal(active) {
    if (this._botActive || this._botQueue.some((e) => this._botEntryLive(e))) return true;
    if (this.wave) return false;
    for (const other of this._botRehearsing.values()) {
      if (other === active) return false;
      if (other.entry.ps.alive) return true;
    }
    return false;
  }

  /** (fork) Apply the held final batches that may go now, in the order their seats started. */
  _botFlushFinals() {
    for (const active of [...this._botRehearsing.values()]) {
      if (!active.heldFinal || this._botHoldFinal(active)) continue;
      const held = active.heldFinal;
      active.heldFinal = null;
      this.receiveBotBatch(active.task.id, held);
    }
  }

  _botEntryLive({ ps, token, round, live }) {
    if (live) return live();
    return this.phase === PHASE.PREP && this.round === round && ps.alive && !ps.ready && ps.botControlled && ps._botPrepToken === token;
  }

  /** Send one seat's snapshot to the executor. With no executor the seat keeps its board and readies up. */
  _startBotTask(entry) {
    // (fork) a PRTS seat whose executor was lost while it rehearsed comes back with the browsers it already tried
    const executor = this.botExecutor ? null : this._botExecutorFor(entry.tried, entry.ps ? [entry.ps.playerId] : null);
    if (!this.botExecutor && !executor) {
      this.botTaskStats.noHost++;
      this._finishBotSeat(entry);
      return;
    }
    const task = this.newBotTask(entry.ps);
    const tried = new Set([...(entry.tried || []), ...(executor ? [executor] : [])]);
    this._botActive = { entry, task, stale: 0, executor, tried, timer: null, hurried: false };
    this._submitBotTask(this._botActive);
  }

  _submitBotTask(active) {
    let world;
    try {
      world = buildWorld(this, active.entry.ps, active.task);
      if (active.entry.pick) world.pick = active.entry.pick;
    } catch (e) {
      this.reportError(`bot ${active.entry.ps.playerId} task`, e);
      this._endBotTask(active);
      return;
    }
    if (this.botExecutor) {
      try {
        this.botExecutor.submit({ taskId: active.task.id, playerId: active.entry.ps.playerId, world });
      } catch (e) {
        this.reportError(`bot ${active.entry.ps.playerId} task`, e);
        this._endBotTask(active);
      }
      return;
    }
    // (fork) a PRTS seat gets its own window (re-set at its plan ack: _botWindowMs) and rehearses beside the next seats
    active.parallel = this._botParallel(active.entry);
    active.budgetMs = active.entry.pick ? 0 : active.parallel ? this._botWindowMs() : this._botSeatBudgetMs();
    active.hurried = this._botHurryRound === this.round;
    this.botTaskStats.sent++;
    // armed first: an answer that comes back with the frame itself cannot race the timeout
    this._armBotTimer(active, BOT_RECEIPT_MS);
    if (!this.sendTo(active.executor, { t: 'b.botTask', taskId: active.task.id, world, budgetMs: active.budgetMs, ...this._botContent(),
      ...(active.parallel ? { parallel: true, fullWindow: true } : {}) })) this._botFailover(active);
  }

  /**
   * A seat's rehearsal budget (design B8): 40 % of the prep time within 15–60 s (30 s untimed) is the bot budget of the whole
   * prep, shared among the seats still to play, so a fast bot's savings go to the next one. Once every human is Ready: none.
   */
  _botSeatBudgetMs() {
    if (this._botHurryRound === this.round) return 0;
    const now = this.sched.now();
    if (this._botBudgetRound !== this.round) {
      const prepMs = this.deadline > 0 ? this.deadline - now : 0;
      const total = prepMs > 0 ? Math.min(prepMs, Math.max(this.scaled(15000), Math.min(this.scaled(60000), prepMs * 0.4))) : this.scaled(30000);
      this._botBudgetRound = this.round;
      this._botBudgetUntil = now + total;
    }
    const seats = 1 + this._botQueue.filter((e) => this._botEntryLive(e)).length;
    return Math.max(0, Math.floor((this._botBudgetUntil - now) / seats));
  }

  /** `ms` is real time: a browser's work does not speed up with the match's timer scale. */
  _armBotTimer(active, ms) {
    this._clearBotTimer(active);
    active.timerAt = this.sched.now() + ms;
    active.timer = this.later(ms, () => {
      active.timer = null;
      if (!this._botLive(active)) return;
      this.botTaskStats.timeouts++;
      this.log.warn?.(`[match ${this.roomCode}] bot ${active.entry.ps.playerId}: ${active.executor} went silent`);
      this._botHostStrike(active.executor);
      this._botFailover(active);
    });
  }

  _clearBotTimer(active) {
    if (active.timer) { this.cancel(active.timer); active.timer = null; }
  }

  /** The executor is out for this seat: tell it to stop, and hand the seat to the next human with a fresh snapshot. */
  _botFailover(active) {
    this._clearBotTimer(active);
    if (active.executor) this.sendTo(active.executor, { t: 'b.botCancel', taskId: active.task.id });
    // (fork) a PRTS seat that was rehearsing beside the others: back to the front of the queue with a fresh snapshot (its
    // plan's moves stay), so the seat planning now is not displaced
    if (this._botRehearsing.get(active.task.id) === active) {
      this._botRehearsing.delete(active.task.id);
      if (!this._botEntryLive(active.entry)) { this.later(0, () => this._pumpBotQueue()); return; }
      this.botTaskStats.failovers++;
      this._botQueue.unshift({ ...active.entry, tried: active.tried });
      this.later(0, () => this._pumpBotQueue());
      return;
    }
    const next = this._botEntryLive(active.entry) ? this._botExecutorFor(active.tried, active.entry.ps ? [active.entry.ps.playerId] : null) : null;
    if (!next) { this._endBotTask(active); return; }
    this.botTaskStats.failovers++;
    active.executor = next;
    active.tried.add(next);
    active.task = this.newBotTask(active.entry.ps);
    this._submitBotTask(active);
  }

  /** The active task, when this frame is from its executor and names it; anything else is stale or forged and changes nothing. */
  _botTaskOf(ps, taskId) {
    const active = this._botActiveOf(taskId);
    return active && active.executor === ps.playerId ? active : null;
  }

  /**
   * b.botReceived: the page has the task. With `starting` its Worker is still coming up: the plan window waits for b.botLoaded,
   * BOT_START_MS at most. (fork review) `starting` counts only until that executor's Worker has been up once on this
   * connection (b.botLoaded, a plain receipt, a plan): after that a page that claims it on every task would hold each bot
   * seat for BOT_START_MS + BOT_PLAN_MS with no strike. A reconnect, a hidden tab or a departure clears it
   * (_botTaskHostLost): a reloaded page's Worker really is cold. Once every human is Ready the start window is BOT_PLAN_MS.
   */
  _onBotReceived(ps, msg) {
    const active = this._botTaskOf(ps, msg.taskId);
    // once per task, and never after its plan: a repeated receipt must not re-open the window (an executor looping frames
    // would stall an untimed prep)
    if (!active || active.receivedId === msg.taskId || active.plannedId === msg.taskId) return OK;
    active.receivedId = msg.taskId;
    if (msg.starting === true && !this._botWorkerUp.has(ps.playerId)) {
      active.startingId = msg.taskId;
      this._armBotTimer(active, active.hurried ? BOT_PLAN_MS : BOT_START_MS);
      return OK;
    }
    this._botWorkerUp.add(ps.playerId);
    this._armBotTimer(active, BOT_PLAN_MS);
    return OK;
  }

  /**
   * b.botLoaded: the Worker of a `starting` receipt can take the task now, so the plan window starts. Once per task. A
   * hurried seat's window already counts from the hurry (or its receipt): it is not opened again.
   */
  _onBotLoaded(ps, msg) {
    const active = this._botTaskOf(ps, msg.taskId);
    if (!active || active.startingId !== msg.taskId || active.loadedId === msg.taskId || active.plannedId === msg.taskId) return OK;
    active.loadedId = msg.taskId;
    this._botWorkerUp.add(ps.playerId);
    if (!active.hurried) this._armBotTimer(active, BOT_PLAN_MS);
    return OK;
  }

  /** b.botMoves: a batch of a seat's moves from its executor, or `error: true` when that browser could not play it. */
  _onBotMoves(ps, msg) {
    const active = this._botTaskOf(ps, msg.taskId);
    if (!active) return OK;
    // one plan batch per task: a repeat applies nothing and does not re-arm the budget window
    if (msg.batch === 'plan' && !msg.error) {
      if (active.plannedId === msg.taskId) return OK;
      active.plannedId = msg.taskId;
      this._botWorkerUp.add(ps.playerId); // a plan came from a running Worker
    }
    if (msg.error) {
      this.botTaskStats.errors++;
      this._botHostStrike(ps.playerId);
      this._botFailover(active);
      return OK;
    }
    const res = this.receiveBotBatch(msg.taskId, msg);
    if (res.error) {
      this.botTaskStats.errors++;
      this._botHostStrike(ps.playerId);
      this._botFailover(active);
      return OK;
    }
    if (msg.batch !== 'plan') return OK;
    if (res.stale) this.botTaskStats.stale++;
    // (fork) a PRTS seat's window counts from this ack, beside the next seats: the next one plans at once
    const parallel = !res.stale && this._botActive === active && active.parallel;
    if (parallel) active.budgetMs = this._botWindowMs();
    this.sendTo(ps.playerId, { t: 'b.botAck', taskId: msg.taskId, ...(res.stale ? { stale: true } : {}),
      ...(parallel ? { budgetMs: active.budgetMs } : {}) });
    if (parallel) {
      this._botActive = null;
      this._botRehearsing.set(active.task.id, active);
      this._armBotTimer(active, active.budgetMs + BOT_GRACE_MS);
      this.later(0, () => this._pumpBotQueue());
    } else if (!res.stale && this._botActive === active) {
      // the frame may have crossed a hurry: the Worker hears of it now
      if (this._botHurryRound === this.round && !active.hurried) this._botSendHurry(active);
      this._armBotTimer(active, active.budgetMs + BOT_GRACE_MS);
    }
    return OK;
  }

  /** b.botHidden: a hidden tab may be frozen (phones freeze them), so it is not asked while hidden and loses what it holds at once, except live boss fields (Workers keep running in background tabs and BOSS_SILENCE_MS covers a frozen tab). */
  _onBotHidden(ps, msg) {
    if (!msg.hidden) { this._botHostHidden.delete(ps.playerId); return OK; }
    this._botHostHidden.add(ps.playerId);
    this.botTaskStats.hidden++;
    this._botTaskHostLost(ps);
    if (this.clientCombat) this._botBattleHostLost(ps, { hidden: true });
    return OK;
  }

  /** An executor disconnected, left or went hidden. */
  _botTaskHostLost(ps) {
    this._botWorkerUp.delete(ps.playerId); // (fork review) its next page starts a Worker of its own
    // (fork) every task of that browser: the one planning and the PRTS seats rehearsing beside it
    const lost = [...this._botRehearsing.values(), ...(this._botActive ? [this._botActive] : [])].filter((a) => a.executor === ps.playerId);
    for (const active of lost) if (this._botLive(active)) this._botFailover(active);
  }

  _botSendHurry(active) {
    active.hurried = true;
    // (fork review) a seat still in its start window: the humans wait for it now, so it gets the plan window from here,
    // as before b.botLoaded existed (the page stops waiting for the screen too)
    const starting = active.startingId === active.task.id && active.loadedId !== active.task.id && active.plannedId !== active.task.id;
    if (starting && active.timer && active.timerAt - this.sched.now() > BOT_PLAN_MS) this._armBotTimer(active, BOT_PLAN_MS);
    this.sendTo(active.executor, { t: 'b.botHurry', taskId: active.task.id });
  }

  /** Every human is Ready (design B8): nobody waits out a budget. Called whenever a Ready changes. */
  _botMaybeHurry() {
    if (this.botExecution !== 'host' || this.botExecutor || this._botHurryRound === this.round || this.phase !== PHASE.PREP) return;
    const humans = this.alivePlayers().filter((p) => !p.botControlled && !this._absent(p));
    if (!humans.length || !humans.every((p) => p.ready)) return;
    this._botHurryRound = this.round;
    const active = this._botActive;
    if (active && active.executor && !active.hurried) this._botSendHurry(active);
  }

  /**
   * One batch of a seat's moves came back: `plan` (economy and the default layout) or `final` (the rehearsed layout and
   * Ready). A plan move that is refused, or whose result differs from what the copy computed, means the world changed
   * underneath it: applying stops, moves already applied stay, and the seat gets a fresh snapshot.
   * @returns {{ ok: true, applied: number } | { ok: true, applied: number, stale: string } | { error: string, detail?: string }}
   */
  receiveBotBatch(taskId, { batch, moves, memo, rehearsal } = {}) {
    const active = this._botActiveOf(taskId);
    if (!active) return { ok: true, applied: 0, stale: 'gone' };
    if ((batch !== 'plan' && batch !== 'final') || !Array.isArray(moves) || moves.length > MAX_BATCH_MOVES) return fail(ERR.BAD_MSG, 'bad bot batch');
    if (!this._botEntryLive(active.entry)) { this._endBotTask(active); return { ok: true, applied: 0, stale: 'gone' }; }
    // (fork) a rehearsing PRTS seat sends no plan, and its final may have to wait for the seats still planning
    if (this._botActive !== active && batch === 'plan') return fail(ERR.BAD_MSG, 'bad bot batch');
    if (batch === 'final' && this._botActive !== active && this._botHoldFinal(active)) {
      this._clearBotTimer(active); // the executor is done; nothing more is waited for from it
      active.heldFinal = { batch, moves, memo, rehearsal };
      return { ok: true, applied: 0, held: true };
    }
    const { ps } = active.entry;
    if (batch === 'final' && rehearsal) this._noteBotRehearsal(ps, active.task, rehearsal); // (fork) the record's mark
    let applied = 0;
    let stale = null;
    for (const move of moves) {
      const reason = this._applyBotMove(active.task, ps, move);
      if (reason && batch === 'plan') { stale = reason; break; }
      if (!reason) applied++;
      if (ps.ready) break;
    }
    if (batch === 'final') applyMemo(ps, memo);
    // (fork, PRTS playbook RH5) a plan that stands carries the seat's leak forecast to the seats after it (their
    // snapshots are built after this ack); a stale plan's is dropped with it, the fresh attempt sends its own
    else if (!stale) applyPlanMemo(ps, memo, this.round);
    try { this.flush(); } catch (e) { this.reportError('flush', e); }
    if (stale) {
      if (++active.stale >= MAX_BOT_ATTEMPTS) { this._endBotTask(active); return { ok: true, applied, stale }; }
      active.task = this.newBotTask(ps);
      this._submitBotTask(active);
      return { ok: true, applied, stale };
    }
    if (batch === 'final') this._endBotTask(active);
    return { ok: true, applied };
  }

  /** @returns {string|null} why the move does not stand, null when it applied as computed */
  _applyBotMove(task, ps, move) {
    if (!move || typeof move !== 'object') return 'malformed';
    const { x, ...msg } = move;
    if (msg.t !== RESOLVE_TEMP) {
      if (!BOT_INTENTS.has(msg.t)) return `not allowed: ${String(msg.t).slice(0, 32)}`;
      const bad = validateC2S(msg);
      if (bad) return `invalid: ${bad}`;
    }
    let res;
    try {
      res = this.withSeatStreams(task, () => (msg.t === RESOLVE_TEMP ? ps.resolveTemp() : this._handle(ps, msg)));
    } catch (e) {
      this.reportError(`bot ${ps.playerId} ${msg.t}`, e);
      return 'threw';
    }
    if (res && res.error) return `refused: ${res.error}`;
    if (x !== undefined && x !== seatHash(ps)) return `differs after ${msg.t}`;
    return null;
  }

  /**
   * (fork) A PRTS seat's rehearsal mark from its final batch: what was simulated and chosen (docs/host-browser-bots.md
   * B14). The record observes this call (records.js); nothing in the match reads it. A malformed mark is dropped.
   */
  _noteBotRehearsal(ps, task, raw) {
    void ps; void task;
    return rehearsalMark(raw);
  }

  _endBotTask(active) {
    this._clearBotTimer(active);
    if (this._botActive === active) this._botActive = null;
    if (this._botRehearsing.get(active.task.id) === active) this._botRehearsing.delete(active.task.id);
    this._finishBotSeat(active.entry);
    this.later(0, () => this._pumpBotQueue());
  }

  /** The rule-level finish, as when the prep's own routine ends (scheduleBotPrep `ready`): no bot decision is made here. */
  _finishBotSeat(entry) {
    const { ps } = entry;
    if (!this._botEntryLive(entry)) return;
    if (entry.pick) { entry.fallback(); return; }
    this.autoPickPersonalChoice(ps, 'random');
    ps.resolveTemp();
    ps.setReady(true);
  }

  /** The prep ended, or the seat changed hands: nothing queued or running for it may still apply. */
  cancelBotTasks(playerId = null) {
    this._botQueue = playerId ? this._botQueue.filter((e) => e.ps.playerId !== playerId) : [];
    // (fork) the PRTS seats rehearsing beside the others, a held final included
    for (const active of [...this._botRehearsing.values()]) {
      if (playerId && active.entry.ps.playerId !== playerId) continue;
      this._clearBotTimer(active);
      this._botRehearsing.delete(active.task.id);
      if (active.executor) this.sendTo(active.executor, { t: 'b.botCancel', taskId: active.task.id });
    }
    if (this._botActive && (!playerId || this._botActive.entry.ps.playerId === playerId)) {
      const active = this._botActive;
      this._clearBotTimer(active);
      this._botActive = null;
      if (active.executor) this.sendTo(active.executor, { t: 'b.botCancel', taskId: active.task.id });
      try { this.botExecutor?.cancel?.(active.task.id); } catch (e) { this.reportError('bot cancel', e); }
      this.later(0, () => this._pumpBotQueue());
    }
  }
}
