// public/js/replay/theaterApp.js — the live match theater (theater.html): a seeded bot-only match runs in the replay
// Worker (replayWorker.js live-start → server/match/replayMatchEnv.js runLiveMatch) and is shown on the REAL match
// screen (screens/game.js). The page plays the server's part the way dev/game-mock.js does: a step's m.public and the
// shown seat's m.private go into the store (store.me = that seat: it impersonates it, it is no spectator), a battle
// step's b.start goes through net._emit to the battle runner (a display replica: never authoritative, no reports), and
// net.request swallows every intent (watching only) except the read-only g.unitStats / g.deck, which the Worker answers
// while the newest step is on screen.
// Every step of every seat is taped (liveTape.js, capped: the oldest rounds drop first). The page owns the playhead: play
// / pause / step / speed / jump move it over the tape, any seat can be shown at any step, a past battle replays from its
// start or is skipped. The Worker runs at most LIVE_LEAD steps ahead of the furthest step shown ("Run to end" lifts
// that). Loading a record re-runs it from its seed and settings and compares every action; a record that cannot be
// re-run, or diverges, can open in the classic theater (replay.html?handoff=1, the file by postMessage).
// The theater's own chrome floats over the game screen and leaves it clear: a draggable control bar and draggable,
// collapsible panels (steps, foresight with what PRTS aims at, her thoughts, her plan: needs, card values, funds held,
// notes), their places kept in localStorage
// (LAYOUT_KEY, one small versioned JSON). H hides all of it. A battle on screen plays at 1x-16x (the runner's setSpeed),
// F held runs it at 16x, +5 s / +15 s and the time bar step the sim forward in bounded catch-up slices (stepPaused), and a
// jump back restarts the battle with b.start `elapsed` (the runner's silent catch-up: a deterministic re-simulation).
// The start form can force each seat's strategy (opts.bandSeats: replayMatchEnv.js forceBands, the sweeps' band override;
// presets from shared/botLineups.js); the seat buttons, the thoughts header and the form's seat table show each seat's
// strategy and PRTS role as the tape has them. A record keeps its forced strategies (record.bandSeats) for a re-run.

import '../ui/compat.js';
import { render } from '../../vendor/preact.module.js';
import { useEffect, useErrorBoundary, useReducer, useRef, useState } from '../../vendor/hooks.module.js';
import { installDeviceSupport } from '../ui/device.js';
import { html, UiHosts } from '../ui/components.js';
import { ToastHost, toast } from '../ui/toasts.js';
import { GuideHost } from '../ui/guide.js';
import { GameScreen } from '../screens/game.js';
import { store, selectRoute } from '../store.js';
import { net } from '../net.js';
import { data } from '../data.js';
import { installAudio, audio } from '../audio.js';
import { settingsStore } from '../ui/settings.js';
import { GAME_FILES, BandIcon } from '../ui/gameComponents.js';
import { battleRunner } from '../battle/runner.js';
import { initLang, tickerText } from '../ui/lang.js';
import { unpackRecordFile, packRecordGzip, describeAction, liveOptsFromRecord, readReasoning, withReasoning } from './recordModel.js';
import { createReplayWorkerClient } from './replayHost.js';
import { layoutLines, noteText } from './thoughtNotes.js';
import { createLiveTape, BATTLE_SPEEDS, SEEK_SLICE_TICKS, SKIP_AHEAD_S, seekPlan, skipTarget, ticksTo, fmtBattleTime } from './liveTape.js';
import { NO_TOUCH_LINEUP, TOP_TEAM_LINEUPS } from '../../../shared/botLineups.js';

const DIFFS = ['ABYSS', 'HARD', 'NORMAL', 'FUNNY'];
const SPEEDS = [0.5, 1, 2, 4, 8];
/** Layout rehearsal counts offered (MatchCore / replayMatchEnv cap: 64, botRehearsalPool.js POOL_MAX_CANDIDATES). */
const REHEARSALS = [[64, '64 layouts (most, slowest)'], [40, '40 layouts'], [16, '16 layouts'], [6, '6 layouts (game default)'],
  [2, '2 layouts (fast)'], [1, '1 layout'], [0, '0 (heuristic only)']];
const NOTES_MAX = 200;
const TICKER_KEEP = 20;
/** page-side errors kept in the error strip (the newest) */
const ERRORS_KEPT = 5;
/** real ms the playhead waits before a step of that kind, at speed 1 */
const DELAYS = { action: 900, phase: 1200, battle: 400, end: 600, afterBattle: 1500 };
const BATTLE_PHASES = new Set(['COMBAT', 'UNITE', 'FINAL_ASSAULT', 'HIDDEN_CORE']);
/** intents the Worker answers (read-only) */
const QUERIES = { 'g.unitStats': 'unitStats', 'g.deck': 'deck' };
/** requests the screen sends on its own (no player's move): swallowed without the "watching only" note */
const PASSIVE = new Set(['g.watch', 'g.unitStats', 'g.deck', 'g.test']);
/** the battle speed F runs at while held */
const FAST_SPEED = BATTLE_SPEEDS[BATTLE_SPEEDS.length - 1];

const qs = new URLSearchParams(location.search);
const client = createReplayWorkerClient();
const tape = createLiveTape();

// ---- the floating layout (localStorage, one versioned JSON; positions in CSS px) -------------------------------------
const LAYOUT_KEY = 'sp.theater.layout';
const LAYOUT_VERSION = 1;
const PANELS = ['steps', 'foresight', 'thoughts', 'plan', 'notes'];
const PANEL_TITLES = { steps: 'Steps', foresight: 'Foresight', thoughts: 'Thoughts', plan: 'Her plan', notes: 'Notes' };
const PANEL_W = 300;
const TOP = 46;

function loadLayout() {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
    if (!raw || raw.v !== LAYOUT_VERSION || !raw.p || typeof raw.p !== 'object') return {};
    const out = {};
    for (const id of ['bar', ...PANELS]) {
      const e = raw.p[id];
      if (!e || typeof e !== 'object') continue;
      out[id] = {};
      if (Number.isFinite(e.x) && Number.isFinite(e.y)) Object.assign(out[id], { x: e.x, y: e.y });
      if (typeof e.c === 'boolean') out[id].c = e.c;
      if (typeof e.h === 'boolean') out[id].h = e.h;
    }
    return out;
  } catch {
    return {};
  }
}

function saveLayout(layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ v: LAYOUT_VERSION, p: layout }));
  } catch { /* storage refused: the layout lasts this page only */ }
}

/** Default places: the bar top centre-left (clear of the player icons), panels on the right, notes as a small tab. */
function defaultOf(id) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const right = Math.max(8, W - PANEL_W - 8);
  switch (id) {
    case 'bar': return { x: Math.round(Math.max(120, W * 0.2)), y: 4, c: false, h: false, maxH: 0 };
    case 'steps': return { x: right, y: TOP, c: false, h: false, maxH: Math.round(H * 0.3) };
    case 'foresight': return { x: right, y: Math.round(TOP + H * 0.3 + 40), c: false, h: false, maxH: Math.round(H * 0.3) };
    case 'thoughts': return { x: Math.max(8, right - PANEL_W - 8), y: TOP, c: false, h: false, maxH: Math.round(H * 0.6) };
    // the plan card: left of the thoughts, starting collapsed so the default layout keeps the screen as clear as before
    case 'plan': return { x: Math.max(8, right - 2 * (PANEL_W + 8)), y: TOP, c: true, h: false, maxH: Math.round(H * 0.7) };
    default: return { x: Math.max(8, right - PANEL_W - 8), y: Math.round(H * 0.68), c: true, h: false, maxH: Math.round(H * 0.3) };
  }
}

/** Keeps a box of width `w` inside the window (its header reachable). */
function clampPos(x, y, w = PANEL_W) {
  return {
    x: Math.round(Math.max(0, Math.min(x, window.innerWidth - Math.min(w, window.innerWidth)))),
    y: Math.round(Math.max(0, Math.min(y, window.innerHeight - 28))),
  };
}

function posOf(id) {
  const d = defaultOf(id);
  const s = T.layout[id] || {};
  const p = clampPos(s.x ?? d.x, s.y ?? d.y, id === 'bar' ? 200 : PANEL_W);
  const maxH = Math.max(120, Math.min(d.maxH || 400, window.innerHeight - p.y - 40));
  return { ...p, c: s.c ?? d.c, h: s.h ?? d.h, maxH };
}

function setPanel(id, patch) {
  const layout = { ...T.layout, [id]: { ...(T.layout[id] || {}), ...patch } };
  saveLayout(layout);
  setT({ layout });
}

function resetLayout() {
  saveLayout({});
  setT({ layout: {} });
}

/** Drag a floating box by its header: pointer capture, clamped to the window, saved on release. */
function startDrag(e, id) {
  if (e.button !== 0 || e.target.closest?.('button, select, input, textarea, a')) return;
  const head = e.currentTarget;
  const box = head.closest('.th-float');
  if (!box) return;
  const r = box.getBoundingClientRect();
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  let at = { x: r.left, y: r.top };
  try { head.setPointerCapture(e.pointerId); } catch { /* no capture: moves still arrive while over the header */ }
  const move = (ev) => {
    at = clampPos(ev.clientX - dx, ev.clientY - dy, r.width);
    box.style.left = `${at.x}px`;
    box.style.top = `${at.y}px`;
  };
  const up = () => {
    head.removeEventListener('pointermove', move);
    head.removeEventListener('pointerup', up);
    head.removeEventListener('pointercancel', up);
    setPanel(id, { x: at.x, y: at.y });
  };
  head.addEventListener('pointermove', move);
  head.addEventListener('pointerup', up);
  head.addEventListener('pointercancel', up);
  e.preventDefault();
}

// ---- theater state (outside preact: Worker callbacks and timers write it) -------------------------------------------
const T = {
  booted: false, bootError: null, bots: [], appVersion: null,
  launcher: true, running: false, ended: false, liveId: 0, opts: null,
  playing: true, speed: 1, seat: Math.max(0, Math.min(3, Number(qs.get('seat')) || 0)), muted: false,
  at: -1, tapeRev: 0, battle: null, record: null, errors: [], diverged: null, loaded: null, fallback: null,
  notes: [], error: null, runToEnd: false,
  // her reasoning: this run's (the Worker's live-done, for the export) and a loaded file's (recordModel.js readReasoning)
  reasoning: null, fileReasoning: null,
  // page-side errors (reportError) and the Worker's failure while a match was on screen (the tape stays browsable)
  pageErrors: [], workerError: null,
  layout: loadLayout(), bare: false, vw: 0, bspeed: 1, fast: false, seeking: false,
  // the start form's forced strategies (seat → band id; a seat absent: her own pick) and the run settings a loaded
  // record hands the form (formFrom)
  bandSeats: {}, bandPreset: null, formFrom: null,
};
const subs = new Set();
function setT(patch) {
  Object.assign(T, patch);
  for (const fn of [...subs]) fn();
}
function useTheater() {
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    subs.add(tick);
    return () => subs.delete(tick);
  }, []);
  return T;
}
window.addEventListener('resize', () => setT({ vw: window.innerWidth }));

const cx = (...parts) => parts.filter(Boolean).join(' ');
const chessName = (id) => data.lookup('chess', id)?.name || id || '';
const itemName = (id) => data.lookup('items', id)?.name || id || '';
const bondName = (id) => data.lookup('bonds', id)?.name || id || '';
const bandName = (id) => data.lookup('bands', id)?.name || id || '';
const slotName = (s) => (s.kind === 'item' ? itemName(s.id) : chessName(s.id));
const stepLabel = (step) => (step?.kind === 'battle' ? 'Battle' : step?.act ? describeAction(step.act, data).label : step?.phase || 'Step');
const roleName = (r) => (r ? r[0].toUpperCase() + r.slice(1) : null);
const shortName = (s, n = 11) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The strategies a seat may draft in this mode, by sortId (GameData.bandAllowed / bandIds: bands.json modeTypeList
 * lists MULTI for co-op, SINGLE for solo).
 */
function legalBands(mode) {
  const type = mode === 'solo' ? 'SINGLE' : 'MULTI';
  return Object.entries(data.get('bands') || {})
    .filter(([, b]) => !Array.isArray(b?.modeTypeList) || b.modeTypeList.includes(type))
    .sort(([a, x], [b, y]) => (Number(x?.sortId) || 99) - (Number(y?.sortId) || 99) || (a < b ? -1 : 1))
    .map(([id]) => id);
}

/** At most this many custom picks are listed per seat (the data has four slots). */
const DIY_SHOWN_MAX = 4;

/**
 * The seat's custom (自选) picks as the match fixed them (its private view's `diy`: slot → { charId, skillIndex }), in
 * slot order: the operator's name from the page's data and the skill as "S1".."S3" (skillIndex is 0-based).
 */
function diyPicksOf(priv) {
  const diy = priv?.diy && typeof priv.diy === 'object' ? priv.diy : {};
  const units = data.get('backups')?.units || {};
  return Object.keys(diy).sort().slice(0, DIY_SHOWN_MAX).map((slot) => {
    const p = diy[slot] || {};
    return { slot, name: units[p.charId]?.name || p.charId || '?', skill: Number.isInteger(p.skillIndex) ? `S${p.skillIndex + 1}` : '' };
  });
}

/**
 * What the tape says of `seat` at step `abs`: the strategy it drafted (null before its pick), whether the run forced
 * one, PRTS's role now and its changes ([round, role] pairs), and its custom picks with their skills.
 */
function seatInfo(abs, seat) {
  const v = abs >= 0 ? tape.view(abs, seat) : null;
  const p = v?.pub?.players?.find((x) => x.seat === seat);
  const t = v?.thoughts;
  const forced = T.opts?.bandSeats?.[seat] ?? null;
  return {
    seat, name: p?.name || `Seat ${seat + 1}`, band: p?.bandId || null, forced, alive: p?.alive !== false,
    prts: !!t?.prts, role: t?.prts ? t.role || null : null, roles: t?.prts && Array.isArray(t.roles) ? t.roles : [],
    diy: diyPicksOf(v?.priv),
  };
}

const roleHistory = (info) => (info.roles.length ? info.roles.map(([r, x]) => `R${r} ${x}`).join(' → ') : '');

/** The seat button's tooltip: full strategy name, forced or her own pick, role and its history. */
function seatTitle(info) {
  const band = info.band ? bandName(info.band) : 'picking…';
  const how = info.forced ? (info.band && info.band !== info.forced ? ` (forced ${bandName(info.forced)}: taken, she got the first free one)` : ' (forced)') : info.band ? ' (her own pick)' : '';
  const role = info.role ? ` · role ${roleName(info.role)}${info.roles.length > 1 ? ` (${roleHistory(info)})` : ''}` : info.prts ? ' · role not known yet' : '';
  return `Seat ${info.seat + 1}: ${info.name} · ${band}${how}${role}${info.alive ? '' : ' · out'} (key ${info.seat + 1})`;
}

/** Icon + short strategy name ("picking…" before the draft), then the role once known. */
function SeatTag({ info, n = 11 }) {
  if (!info.band) return html`<span class="th-tag-band th-why">picking…</span>`;
  const name = bandName(info.band);
  return html`<span class="th-tag-band"><${BandIcon} bandId=${info.band} size="sm" /> ${shortName(name, n)}${info.forced ? '*' : ''}</span>${info.role ? html` <b class=${cx('th-role', `is-${info.role}`)}>${roleName(info.role)}</b>` : null}`;
}
const ENGINE_LABELS = { infinite: 'Infinite engine possible', econ_hybrid: 'Economy hybrid', pos_stack: 'Positional stacking' };
/** The names her notes read through (thoughtNotes.js noteText). */
const tokenName = (id) => data.lookup('tokens', id)?.name || chessName(id);
const NOTE_NAMES = {
  bond: bondName, chess: chessName, token: tokenName, band: bandName, engine: (mode) => ENGINE_LABELS[mode] || 'her economy plan',
};

/**
 * A seat's thoughts at a step with what a loaded file's reasoning adds where the tape has none (an older or diverged
 * re-run): its notes of that round and its layout record. The tape's own thoughts win.
 */
function withFileReasoning(t, seat, round, th) {
  const f = th.fileReasoning?.get(`${seat}|${round}`);
  if (!t || !t.prts || !f) return t;
  const traces = t.traces?.length ? t.traces : f.notes.slice(-6);
  const rehearsal = t.rehearsal ?? (f.layout?.r === round ? f.layout : null);
  return { ...t, traces, rehearsal, plan: t.plan ?? f.plan };
}
/** A heading per note stage (thoughtNotes.js NOTE_STAGES). */
const NOTE_TITLES = {
  SECOND: 'Second alliances', MACRO: 'Round stance', PLANNER: 'Buying plan', PLACEMENT: 'Layout', BOSS_PREP: 'Hidden Core',
  INFINITE: 'Funds engine', FORESIGHT: 'Looking ahead', BAND_DRAFT: 'Strategy draft', SP_DRAFT: 'Tactic draft',
  MERGE: 'Merge', PROBE: 'Buy test', ENGINE: 'Re-trigger engine', WAVE: 'Wave read', LAYOUT: 'Layout chosen',
};
const NR = () => html`<span class="th-nr">not recorded</span>`;

// ---- the fake server side ---------------------------------------------------------------------------------------------
let blockedAt = 0;
function noteBlocked() {
  const now = Date.now();
  if (now - blockedAt < 4000) return;
  blockedAt = now;
  toast('Watching only: the theater sends no moves', 'info');
}

net.request = async (type, body) => {
  const kind = QUERIES[type];
  // the Worker holds only the newest state: a past step gets no answer (the card keeps its record stats)
  if (kind) {
    if (T.running && T.at === tape.last()) client.post({ t: 'live-query', id: T.liveId, kind, seat: T.seat, seq: Number.isInteger(body?.seq) ? body.seq : null });
  } else if (typeof type === 'string' && !PASSIVE.has(type)) noteBlocked();
  return {};
};
net.send = () => true;

/** serverNow the timers read: the shown step's virtual time, held there (a battle on screen: running from it). */
let pinned = null;
setInterval(() => {
  if (pinned == null) return;
  const offset = pinned - Date.now();
  const cur = store.get().clock;
  if (cur?.offset !== offset) store.set({ clock: { ...cur, offset } });
}, 250);

let tickerSeq = 0;
let playTimer = null;
/** the battle on screen: { battleId, waiting, base, msg } (waiting: the playhead holds until it ends; base: its own pace) */
let shown = null;

/**
 * A page-side failure, shown in the error strip (at most ERRORS_KEPT kept) and the console; the theater stays usable.
 * An error that happens again keeps one entry with its count.
 */
function reportError(where, err) {
  const text = `${where}: ${err?.message || String(err)}`.slice(0, 300);
  console.error(`[theater] ${where}`, err);
  const list = T.pageErrors.slice();
  const same = list.find((e) => e.text === text);
  if (same) same.n++;
  else list.push({ text, n: 1 });
  setT({ pageErrors: list.slice(-ERRORS_KEPT) });
}
window.addEventListener('error', (e) => reportError('page error', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportError('unhandled promise', e.reason));

/**
 * Put step `abs` of seat `seat` on the real screen. `forward`: reached by playing (its tickers run). A failure while
 * putting it up is reported, and the playhead still moves there, so the controls keep working.
 */
function showStep(abs, seat = T.seat, opts = {}) {
  try {
    putStep(abs, seat, opts);
  } catch (err) {
    reportError(`showing step ${abs - tape.first() + 1}`, err);
    const v = tape.view(abs, seat);
    if (v) setT({ at: abs, seat: v.seat, battle: null });
  }
}

function putStep(abs, seat, { forward = false, playBattle = false }) {
  const v = tape.view(abs, seat);
  if (!v || !v.pub) return;
  // leaving a battle (a jump to a prep step, a skip): drop its seek and its field first
  if (!BATTLE_PHASES.has(v.step.phase)) leaveBattle();
  const s = store.get();
  if (s.me.playerId !== v.playerId) {
    const name = v.pub.players?.find((p) => p.playerId === v.playerId)?.name || v.playerId;
    store.set({ me: { ...s.me, playerId: v.playerId, name } });
  }
  if (!s.room?.seats?.length || s.room.seats.length !== v.pub.players.length) {
    store.set({
      room: {
        code: 'THEATER', hostId: v.pub.players[0]?.playerId ?? null, mode: v.pub.players.length === 1 ? 'solo' : 'coop',
        difficulty: T.opts?.difficulty || 'ABYSS', inMatch: true,
        seats: v.pub.players.map((p) => ({ seat: p.seat, playerId: p.playerId, name: p.name, isBot: p.isBot, ready: true, connected: true })),
      },
    });
  }
  const serverNow = Number(v.pub.serverNow) || Date.now();
  store.set({ clock: { ...store.get().clock, offset: serverNow - Date.now(), synced: true } });
  pinned = serverNow;
  const result = v.step.result ? { ...v.step.result, playerId: v.playerId } : null;
  store.patch('match', { public: v.pub, private: v.priv, result });
  if (forward && Array.isArray(v.step.tickers) && v.step.tickers.length) {
    store.set((st) => ({
      ticker: [...st.ticker, ...v.step.tickers.map((msg) => ({
        id: ++tickerSeq, text: tickerText(msg), at: Date.now(), type: msg.type ?? null, playerId: msg.playerId ?? null,
        round: v.step.round, priority: Number(msg.priority) || 0,
      }))].slice(-TICKER_KEEP),
    }));
  }
  if (playBattle && v.battle) startBattle(v.battle, forward);
  if (T.running) client.post({ t: 'live-ctl', id: T.liveId, op: 'playhead', seq: v.step.seq });
  setT({ at: abs, seat: v.seat, battle: v.battle ? { battleId: v.battle.battleId, kind: v.battle.kind } : null });
}

/**
 * (Re)start a battle on screen (the runner drops whatever it showed) at the theater's battle speed; `elapsed` (game s)
 * starts it there: the runner catches a new battle up silently before it is shown.
 */
function startBattle(msg, wait, elapsed = 0) {
  if (!battleRunner) return;
  seekJob = null;
  // a seek's hold would keep the new battle paused
  holdBattle(false);
  if (T.seeking) setT({ seeking: false });
  battleRunner.clear();
  pinned = null;
  const base = Number(msg.speed) > 0 ? Number(msg.speed) : 2;
  shown = { battleId: msg.battleId, waiting: !!wait, base, msg };
  net._emit('b.start', { ...msg, speed: base * (T.fast ? FAST_SPEED : T.bspeed), elapsed: Math.max(0, Number(elapsed) || 0) });
}

function skipBattle() {
  seekJob = null;
  if (shown) shown.waiting = false;
  if (T.playing) schedulePlay(0);
}

/** The game time and end time of the battle on screen (end: the Worker's result, else the spec's time limit). */
function battleClock() {
  const cb = battleRunner?.currentBattle?.();
  if (!cb || !shown || cb.battleId !== shown.battleId) return null;
  const limit = Number(cb.spec?.timeLimit);
  const end = tape.battleEnd(cb.battleId);
  return { time: cb.time, total: end ?? (Number.isFinite(limit) && limit > 0 && limit < 1e6 ? limit : null), known: end != null };
}

/** The battle on screen at `mult` × its own pace (F held: FAST_SPEED until released). */
function applyBattleSpeed() {
  if (!shown || !battleRunner) return;
  battleRunner.setSpeed(shown.base * (T.fast ? FAST_SPEED : T.bspeed));
}
function setBattleSpeed(mult) {
  setT({ bspeed: mult });
  applyBattleSpeed();
}

/**
 * Hold (or release) the battle on screen through m.public.hold. The runner follows m.public on every store change
 * (runner.js: setPaused(pub.paused || pub.hold), the browser test harness's hold), so a bare setPaused(true) was undone
 * at once by the store patch its own publishState makes; the hold has to live in m.public.
 */
function holdBattle(on) {
  const pub = store.get().match?.public;
  if (!pub || !!pub.hold === on) return;
  store.patch('match', { public: { ...pub, hold: on } });
}

/** A forward seek in progress: the battle is held (holdBattle) and stepped in catch-up slices, one per frame. */
let seekJob = null;
function seekBattle(target) {
  const c = battleClock();
  if (!c || c.time == null || store.get().match?.battle?.done) return;
  const plan = seekPlan(c.time, target, c.total);
  if (plan.mode === 'none') return;
  if (plan.mode === 'restart') {
    // back: the same battle again from its start, caught up silently to the target (no effects, no sound on the way)
    startBattle(shown.msg, shown.waiting, plan.target);
    return;
  }
  const job = { battleId: shown.battleId, target: plan.target, slices: 0 };
  seekJob = job;
  setT({ seeking: true });
  const done = () => {
    if (seekJob === job) seekJob = null;
    holdBattle(false);
    setT({ seeking: false });
  };
  const slice = () => {
    if (seekJob !== job) { done(); return; }
    const now = battleClock();
    const n = now && now.time != null ? ticksTo(now.time, job.target) : 0;
    // bounded: a seek never needs more slices than its plan (a slice that moves nothing would otherwise loop for good)
    if (!now || !shown || shown.battleId !== job.battleId || n <= 0 || job.slices++ > plan.slices + 2 || store.get().match?.battle?.done) {
      done();
      return;
    }
    // a step shown meanwhile put a fresh m.public without the hold: hold it again each slice
    holdBattle(true);
    battleRunner.stepPaused(Math.min(SEEK_SLICE_TICKS, n));
    requestAnimationFrame(slice);
  };
  slice();
}

/**
 * Stop whatever the battle on screen was doing (a seek, the wait for its end): the playhead leaves it. The field
 * itself stays until the step's phase clears it (the runner drops it at the next prep, as in a match).
 */
function leaveBattle() {
  seekJob = null;
  if (T.seeking) setT({ seeking: false });
  shown = null;
}

// the battle on screen ended: the playhead may go on
store.subscribe((s) => {
  const b = s.match?.battle;
  if (!shown?.waiting || !b || !b.done || b.battleId !== shown.battleId) return;
  shown.waiting = false;
  if (T.playing) schedulePlay(DELAYS.afterBattle / T.speed);
});

/** The next step the playhead stops at after `abs` for the shown seat: its own actions, phases, battles, the end. */
function nextStop(abs, seat) {
  const key = `s${seat}`;
  for (let i = Math.max(abs + 1, tape.first()); i <= tape.last(); i++) {
    const s = tape.at(i);
    if (s.kind !== 'action' || s.act?.s === key) return i;
  }
  return -1;
}

function schedulePlay(ms = null) {
  clearTimeout(playTimer);
  playTimer = null;
  if (!T.playing || shown?.waiting) return;
  const next = nextStop(T.at, T.seat);
  if (next < 0) {
    // the tape end, or only other seats' steps after the playhead: those count as seen, so the Worker's brake (it runs
    // LIVE_LEAD steps past the furthest step shown) lets it go on; the next step from the Worker calls this again
    const lastSeq = tape.at(tape.last())?.seq;
    if (T.running && lastSeq != null) client.post({ t: 'live-ctl', id: T.liveId, op: 'playhead', seq: lastSeq });
    return;
  }
  const kind = tape.at(next).kind;
  playTimer = setTimeout(() => {
    playTimer = null;
    if (!T.playing || shown?.waiting) return;
    const n = nextStop(T.at, T.seat);
    if (n < 0) return;
    showStep(n, T.seat, { forward: true, playBattle: tape.at(n).kind === 'battle' });
    schedulePlay();
  }, ms ?? (DELAYS[kind] ?? DELAYS.phase) / T.speed);
}

function setPlaying(on) {
  setT({ playing: on });
  if (on) schedulePlay();
  else clearTimeout(playTimer);
}

/** Jump (pauses playback). A battle step's battle is shown from its start, not waited for. */
function jumpTo(abs) {
  if (abs < tape.first() || abs > tape.last()) return;
  setPlaying(false);
  showStep(abs, T.seat, { playBattle: tape.at(abs).kind === 'battle' });
}

/** Show another seat at the same moment; in a battle, that seat's own field from its start. */
function switchSeat(seat) {
  if (T.at < 0) {
    setT({ seat });
    return;
  }
  const inBattle = !!tape.battleFor(T.at, seat);
  showStep(T.at, seat, { playBattle: inBattle, forward: false });
  if (inBattle && shown) shown.waiting = T.playing;
  if (T.playing) schedulePlay();
}

/** Prev / next entry of the shown seat's step list (its actions and the battles), across rounds. */
function stepBy(dir) {
  if (T.at < 0) return;
  const key = `s${T.seat}`;
  for (let i = T.at + dir; i >= tape.first() && i <= tape.last(); i += dir) {
    const s = tape.at(i);
    if (s.kind === 'battle' || (s.kind === 'action' && s.act?.s === key)) {
      jumpTo(i);
      return;
    }
  }
}

function roundBy(dir) {
  const rounds = tape.rounds();
  const cur = tape.at(T.at)?.round;
  const i = rounds.indexOf(cur);
  const r = rounds[Math.max(0, Math.min(rounds.length - 1, i + dir))];
  if (r != null && r !== cur) jumpTo(tape.roundStart(r));
}

function goLive() {
  if (tape.last() < 0) return;
  showStep(tape.last(), T.seat, { playBattle: !!tape.battleFor(tape.last(), T.seat) });
  setPlaying(true);
}

/**
 * The Worker stopped the match (an exception in the match, or the Worker itself crashed). With steps on the tape the
 * theater stays open on them (the error is shown in the strip); with none the start form shows it.
 */
function workerFailed(message) {
  const text = message || 'The match failed';
  console.error('[theater] worker:', text);
  clearTimeout(playTimer);
  playTimer = null;
  if (tape.last() < 0) setT({ running: false, error: text, launcher: true });
  else setT({ running: false, playing: false, workerError: text });
}

client.onMessage((msg) => {
  if (!msg) return;
  // the Worker crashed (replayHost.js worker-crashed): whatever match it ran is gone
  if (msg.t === 'worker-crashed') {
    if (T.running) workerFailed(`The simulation Worker crashed: ${msg.message || 'no message'}`);
    return;
  }
  if (msg.id !== T.liveId) return;
  try {
    onWorkerMessage(msg);
  } catch (err) {
    reportError(`handling the Worker's ${msg.t}`, err);
  }
});

function onWorkerMessage(msg) {
  if (msg.t === 'live-step') {
    tape.push(msg.step);
    if (T.at >= 0 && T.at < tape.first()) T.at = tape.first(); // the step shown was dropped by the cap
    if (T.at < 0) showStep(tape.first(), T.seat, { forward: true });
    if (msg.step.diverged && !T.diverged) T.diverged = msg.step.diverged;
    if (T.playing && !playTimer && !shown?.waiting) schedulePlay();
    // the panels follow the tape without a re-render per step while running to the end
    if (!T.runToEnd || msg.step.seq % 50 === 0 || msg.step.kind === 'end') setT({ tapeRev: T.tapeRev + 1 });
  } else if (msg.t === 'live-answer' && msg.msg?.t) net._emit(msg.msg.t, msg.msg);
  else if (msg.t === 'live-done') {
    setT({ running: false, ended: true, record: msg.record, reasoning: msg.reasoning || null, errors: msg.errors || [], diverged: msg.diverged || T.diverged });
    if (msg.diverged && T.loaded) toast('The re-run did not match the loaded record', 'warn');
  } else if (msg.t === 'failed') workerFailed(msg.message);
  else if (msg.t === 'cancelled') setT({ running: false });
}

function runToEnd() {
  if (!T.running) return;
  setT({ runToEnd: true });
  client.post({ t: 'live-ctl', id: T.liveId, op: 'runToEnd' });
}

function resetScreen() {
  clearTimeout(playTimer);
  playTimer = null;
  shown = null;
  seekJob = null;
  pinned = null;
  tape.clear();
  battleRunner?.clear?.();
  store.set({ match: { public: null, private: null, field: null, result: null, battle: null }, ticker: [], emotes: [] });
}

async function startLive(opts, { expectActions = null, loaded = null } = {}) {
  if (T.running) client.post({ t: 'cancel', id: T.liveId });
  resetScreen();
  const liveId = T.liveId + 1;
  setT({
    liveId, running: true, ended: false, opts, record: null, reasoning: null, fileReasoning: loaded ? T.fileReasoning : null,
    errors: [], diverged: null, loaded, fallback: null,
    launcher: false, error: null, at: -1, battle: null, runToEnd: false,
  });
  await client.post({ t: 'live-start', id: liveId, opts, ...(expectActions ? { expectActions } : {}) });
}

// ---- loading a record ---------------------------------------------------------------------------------------------
/** Why a record cannot be re-run here (null: it can be tried). */
function rerunBlocker(rec) {
  if (!rec || !Array.isArray(rec.actions) || !Array.isArray(rec.seats)) return 'it is not a match record';
  if (rec.seats.some((s) => s && s.human)) return 'it has human seats (the theater re-runs bot-only matches)';
  if (typeof rec.botStrategy !== 'string') return 'it names no bot strategy (it was not made by the theater)';
  if (rec.cs) return 'it played a gameplay plugin content set';
  if (rec.app && T.appVersion && rec.app !== T.appVersion) return `it was made on app ${rec.app}; this page runs ${T.appVersion}`;
  return null;
}

async function loadFile(file) {
  try {
    const payload = await unpackRecordFile(file);
    const rec = payload.record;
    const why = rerunBlocker(rec);
    if (why) {
      setT({ fallback: { file, why }, launcher: true });
      return;
    }
    const guessed = !Number.isInteger(rec.botRehearsal);
    const opts = liveOptsFromRecord(rec);
    // the form shows what the file runs with (its strategies included), so a new run can start from it; her reasoning
    // in the file (an export that has it) fills the panels wherever the re-run's tape has none
    setT({ formFrom: opts, bandSeats: { ...opts.bandSeats }, bandPreset: null, fileReasoning: readReasoning(rec) });
    await startLive(opts, { expectActions: rec.actions, loaded: { name: file.name, actions: rec.actions.length, guessed, file } });
  } catch (err) {
    setT({ error: err?.message || 'Could not read the file', launcher: true });
  }
}

/** The classic theater in a new tab, handed the file (replay.html?handoff=1 asks for it with theater-ready). */
function openClassic(file) {
  const w = window.open('/replay.html?handoff=1', '_blank');
  if (!w) {
    toast('The browser blocked the new tab: open /replay.html and load the file there', 'warn');
    return;
  }
  const onMsg = (ev) => {
    if (ev.source !== w || ev.origin !== location.origin || ev.data?.t !== 'theater-ready') return;
    window.removeEventListener('message', onMsg);
    w.postMessage({ t: 'theater-file', file }, location.origin);
  };
  window.addEventListener('message', onMsg);
}

async function exportRecord() {
  const rec = T.record;
  if (!rec) return;
  try {
    // her reasoning per seat and round rides in the file (`record.reasoning`), older readers ignore it
    const blob = await packRecordGzip(withReasoning(rec, T.reasoning));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.mode}-${rec.difficulty}-seed-${rec.seed}.json.gz`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (err) {
    toast(err?.message || 'Export failed', 'error');
  }
}

function setMuted(muted) {
  audio.setVolumes({ muted });
  setT({ muted });
}

// keyboard: left / right = previous / next step of the shown seat, Page Up / Page Down = previous / next round,
// 1-4 = seat, space = play / pause, H = hide / show the theater's chrome, F held = battle at FAST_SPEED
// (never while typing in a field)
const typing = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
window.addEventListener('keydown', (e) => {
  if (typing(e.target) || T.launcher || T.at < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowLeft') stepBy(-1);
  else if (k === 'ArrowRight') stepBy(1);
  else if (k === 'PageUp') roundBy(-1);
  else if (k === 'PageDown') roundBy(1);
  else if (k === ' ') {
    // a focused button would also take the space as a click
    e.target?.blur?.();
    setPlaying(!T.playing);
  } else if (k === 'h' || k === 'H') setT({ bare: !T.bare });
  else if (k === 'f' || k === 'F') {
    if (!e.repeat && !T.fast) {
      setT({ fast: true });
      applyBattleSpeed();
    }
  } else if (/^[1-4]$/.test(k) && tape.at(T.at)?.seats.some((s) => s.seat === Number(k) - 1)) switchSeat(Number(k) - 1);
  else return;
  e.preventDefault();
});
const endFast = () => {
  if (!T.fast) return;
  setT({ fast: false });
  applyBattleSpeed();
};
window.addEventListener('keyup', (e) => { if (e.key === 'f' || e.key === 'F') endFast(); });
window.addEventListener('blur', endFast);

// ---- UI --------------------------------------------------------------------------------------------------------------
function randomSeed() {
  return Math.max(1, Math.floor(Math.random() * 2147483646));
}

function Launcher() {
  const th = useTheater();
  const [mode, setMode] = useState(qs.get('mode') === 'solo' ? 'solo' : 'coop');
  const [players, setPlayers] = useState(Number(qs.get('players')) || 4);
  const [difficulty, setDifficulty] = useState(String(qs.get('difficulty') || 'ABYSS').toUpperCase());
  const [seed, setSeed] = useState(Number(qs.get('seed')) || 42);
  const [bot, setBot] = useState(qs.get('bot') || '');
  // reviewed at her best: the most layouts and per-seat streams unless the URL says otherwise
  const [rehearsal, setRehearsal] = useState(qs.has('rehearsal') ? Number(qs.get('rehearsal')) : REHEARSALS[0][0]);
  const [seatStreams, setSeatStreams] = useState(qs.get('seatStreams') !== '0');
  const [seatBots, setSeatBots] = useState({});
  const fileRef = useRef(null);
  const bots = th.bots;
  const botId = bot && bots.includes(bot) ? bot : (bots.includes('prts') ? 'prts' : bots[0] || 'legacy');
  const seatCount = mode === 'solo' ? 1 : players;
  const bands = th.booted ? legalBands(mode) : [];
  // the forced strategies of the seats this run has, and only those this mode offers
  const forcedSeats = () => {
    const out = {};
    for (let i = 0; i < seatCount; i++) if (th.bandSeats[i] && bands.includes(th.bandSeats[i])) out[i] = th.bandSeats[i];
    return out;
  };
  const run = () => {
    const overrides = {};
    for (let i = 0; i < seatCount; i++) if (seatBots[i]) overrides[i] = seatBots[i];
    startLive({ mode, players: seatCount, difficulty, seed: Number(seed) || 1, botStrategy: botId, botStrategySeats: overrides, botRehearsal: Number(rehearsal), seatStreams, bandSeats: forcedSeats() });
  };
  useEffect(() => {
    if (th.booted && qs.get('autorun') === '1' && !th.liveId) run();
  }, [th.booted]);
  // a loaded record's settings fill the form (its strategies are in th.bandSeats already)
  useEffect(() => {
    const o = th.formFrom;
    if (!o) return;
    setMode(o.mode);
    setPlayers(o.players);
    setDifficulty(o.difficulty);
    setSeed(o.seed);
    setBot(o.botStrategy);
    setRehearsal(o.botRehearsal);
    setSeatStreams(o.seatStreams);
    setSeatBots({ ...(o.botStrategySeats || {}) });
  }, [th.formFrom]);
  if (!th.launcher) return null;
  const options = REHEARSALS.some(([n]) => n === rehearsal) ? REHEARSALS : [...REHEARSALS, [rehearsal, `${rehearsal} layouts`]];
  return html`<div class="th-backdrop" role="dialog" aria-modal="true" aria-label="Live match theater">
    <div class="th-modal">
      <h2>Live Match Theater</h2>
      <p class="th-hint">A bot-only match runs in your browser and plays on the real match screen. Every seat's steps are kept, so you can switch seats and jump back at any time. Watching only: nothing you click is sent. <a href="/replay.html">Classic theater</a></p>
      <h3>Run a bot match</h3>
      <div class="th-grid">
        <label>Mode<select value=${mode} onChange=${(e) => setMode(e.target.value)}><option value="coop">Co-op</option><option value="solo">Solo</option></select></label>
        <label>Seats<select value=${seatCount} disabled=${mode === 'solo'} onChange=${(e) => setPlayers(Number(e.target.value))}>${[1, 2, 3, 4].map((n) => html`<option value=${n}>${n}</option>`)}</select></label>
        <label>Difficulty<select value=${difficulty} onChange=${(e) => setDifficulty(e.target.value)}>${DIFFS.map((d) => html`<option value=${d}>${d}</option>`)}</select></label>
        <label>Layout rehearsal<select value=${rehearsal} onChange=${(e) => setRehearsal(Number(e.target.value))}>
          ${options.map(([n, label]) => html`<option value=${n}>${label}</option>`)}</select></label>
        <label>Seed<span><input type="number" min="1" step="1" value=${seed} style="width:110px" onInput=${(e) => setSeed(Number(e.target.value) || 1)} /> <button type="button" onClick=${() => setSeed(randomSeed())}>Random</button></span></label>
        <label>Bot<select value=${botId} disabled=${!bots.length} onChange=${(e) => setBot(e.target.value)}>${(bots.length ? bots : ['loading...']).map((b) => html`<option value=${b}>${b}</option>`)}</select></label>
        <label>Start on seat<select value=${th.seat} onChange=${(e) => setT({ seat: Number(e.target.value) })}>${Array.from({ length: seatCount }, (_, i) => html`<option value=${i}>Seat ${i + 1}</option>`)}</select></label>
        <label><span><input type="checkbox" checked=${seatStreams} onChange=${(e) => setSeatStreams(e.target.checked)} /> Per-seat RNG streams</span></label>
      </div>
      <p class="th-hint">More layouts play PRTS at her strongest; each prep then simulates that many battles per seat, so the match runs slower.</p>
      <${StrategyPicker} seatCount=${seatCount} bands=${bands} />
      <${SeatTable} />
      ${seatCount > 1 ? html`<details><summary class="th-hint" style="cursor:pointer">Per-seat bot overrides</summary><div class="th-grid">
        ${Array.from({ length: seatCount }, (_, i) => html`<label>Seat ${i + 1}<select value=${seatBots[i] || ''} onChange=${(e) => setSeatBots({ ...seatBots, [i]: e.target.value })}>
          <option value="">Default (${botId})</option>${bots.map((b) => html`<option value=${b}>${b}</option>`)}</select></label>`)}
      </div></details>` : null}
      <div class="th-actions">
        <button type="button" class="th-go" disabled=${!th.booted || !bots.length} onClick=${run}>${th.booted ? 'Start and watch' : 'Loading the simulation...'}</button>
        <button type="button" disabled=${!th.booted} onClick=${() => fileRef.current?.click()}>Load .json.gz</button>
        <input ref=${fileRef} type="file" accept=".json,.gz,.json.gz" hidden onChange=${(e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ''; }} />
        ${th.liveId ? html`<button type="button" onClick=${() => setT({ launcher: false })}>Close</button>` : null}
      </div>
      <p class="th-hint">A loaded record is run again from its seed and settings on this page's version, and every action is compared. A record that cannot be run again, or that runs differently, can open in the classic theater.</p>
      ${th.fallback ? html`<div class="th-error">This file cannot be re-run on the real screen: ${th.fallback.why}.
        <button type="button" onClick=${() => openClassic(th.fallback.file)}>Open it in the classic theater</button></div>` : null}
      ${th.error || th.bootError ? html`<div class="th-error">${th.error || th.bootError}</div>` : null}
    </div>
  </div>`;
}

/**
 * The start form's strategy per seat: her own pick (the default) or one the mode offers, forced the sweeps' way
 * (opts.bandSeats). A strategy goes to one seat only (the draft refuses a teammate's: 队友已选), so another seat's forced
 * one is greyed out. Presets: all her own picks, the No Touch lineup, a random top-team lineup (shared/botLineups.js).
 */
function StrategyPicker({ seatCount, bands }) {
  const th = useTheater();
  const picks = th.bandSeats;
  const setPick = (seat, id) => {
    const next = { ...picks };
    if (id) next[seat] = id;
    else delete next[seat];
    setT({ bandSeats: next, bandPreset: null });
  };
  const lineup = (ids, label) => {
    const next = {};
    ids.slice(0, seatCount).forEach((id, i) => { if (bands.includes(id)) next[i] = id; });
    setT({ bandSeats: next, bandPreset: label });
  };
  const randomTop = () => {
    const k = Math.floor(Math.random() * TOP_TEAM_LINEUPS.length);
    lineup(TOP_TEAM_LINEUPS[k], `Top-team lineup ${k + 1} of ${TOP_TEAM_LINEUPS.length}`);
  };
  const seatOf = (id) => Object.entries(picks).find(([s, b]) => b === id && Number(s) < seatCount)?.[0];
  const unknown = Object.entries(picks).filter(([s, id]) => Number(s) < seatCount && !bands.includes(id));
  const forcedAny = Object.keys(picks).some((s) => Number(s) < seatCount);
  return html`<h3>Strategies</h3>
    <div class="th-actions" style="margin-top:0">
      <button type="button" onClick=${() => setT({ bandSeats: {}, bandPreset: null })}>Her own picks</button>
      <button type="button" disabled=${!bands.length} title=${NO_TOUCH_LINEUP.map(bandName).join(', ')} onClick=${() => lineup(NO_TOUCH_LINEUP, 'No Touch lineup')}>No Touch lineup</button>
      <button type="button" disabled=${!bands.length} title="One of the frozen top 10% human team lineups the sweeps play, seat k gets its strategy k" onClick=${randomTop}>Random top-team lineup</button>
      ${th.bandPreset ? html`<span class="th-hint">${th.bandPreset}</span>` : null}
    </div>
    <div class="th-grid">
      ${Array.from({ length: seatCount }, (_, i) => html`<label>Seat ${i + 1} strategy
        <span class="th-band-pick">${picks[i] ? html`<${BandIcon} bandId=${picks[i]} size="sm" />` : null}
        <select value=${picks[i] || ''} disabled=${!bands.length} onChange=${(e) => setPick(i, e.target.value)}>
          <option value="">Her own pick</option>
          ${bands.map((id) => {
            const at = seatOf(id);
            const other = at != null && Number(at) !== i;
            return html`<option value=${id} disabled=${other}>${bandName(id)}${other ? ` (seat ${Number(at) + 1})` : ''}</option>`;
          })}
        </select></span></label>`)}
    </div>
    ${unknown.length ? html`<div class="th-error">${unknown.map(([s, id]) => `Seat ${Number(s) + 1}: ${bandName(id)}`).join(', ')}: not offered in this mode, the seat drafts her own pick.</div>` : null}
    <p class="th-hint">A forced strategy is drafted the way the sweeps force it, and her role follows the strategy she holds. A strategy goes to one seat only.${forcedAny ? ' A seat on her own pick drafts in the random draft order and can take a strategy forced on a later seat; that seat then gets the first free strategy (the seat buttons say so).' : ''}</p>`;
}

/** The seats of the match on screen: strategy and role at the newest step, to pick a seat to watch by role. */
function SeatTable() {
  const th = useTheater();
  const abs = tape.last();
  const step = tape.at(abs);
  if (!th.liveId || !step) return null;
  const infos = step.seats.map((s) => seatInfo(abs, s.seat));
  return html`<h3>This match (seed ${th.opts?.seed ?? '-'}, R${step.round})</h3>
    <table class="th-seat-table"><thead><tr><th>Seat</th><th>Strategy</th><th>Role</th><th>Custom picks</th><th></th></tr></thead><tbody>
      ${infos.map((info) => html`<tr class=${cx(info.seat === th.seat && 'is-on')}>
        <td>${info.seat + 1}${info.alive ? '' : ' (out)'}</td>
        <td title=${seatTitle(info)}>${info.band ? html`<${BandIcon} bandId=${info.band} size="sm" /> ${bandName(info.band)}` : html`<span class="th-why">picking…</span>`}
          <span class="th-why">${info.forced ? (info.band && info.band !== info.forced ? ` forced ${bandName(info.forced)} (taken)` : ' forced') : info.band ? ' her own pick' : ''}</span></td>
        <td>${info.role ? html`<b class=${cx('th-role', `is-${info.role}`)}>${roleName(info.role)}</b>${info.roles.length > 1 ? html` <span class="th-why">${roleHistory(info)}</span>` : null}` : html`<span class="th-why">${info.prts ? 'not known yet' : 'not a PRTS seat'}</span>`}</td>
        <td>${info.diy.length ? info.diy.map((d) => `${d.name} ${d.skill}`).join(', ') : html`<span class="th-why">none</span>`}</td>
        <td><button type="button" onClick=${() => { switchSeat(info.seat); setT({ launcher: false }); }}>Watch</button></td>
      </tr>`)}
    </tbody></table>`;
}

/** A draggable, collapsible floating panel; only its own box takes pointer events. */
function Float({ id, title, head = null, children }) {
  const th = useTheater();
  const pos = posOf(id);
  if (th.bare || pos.h || th.launcher) return null;
  return html`<section class=${cx('th-float', 'th-panel', `is-${id}`, pos.c && 'is-collapsed')} style=${`left:${pos.x}px;top:${pos.y}px`} aria-label=${title}>
    <header class="th-head" title="Drag to move" onPointerDown=${(e) => startDrag(e, id)}>
      <span class="th-grip" aria-hidden="true">::</span><b class="th-title">${title}</b>${head}
      <span class="th-grow"></span>
      <button type="button" class="th-mini" title=${pos.c ? 'Expand' : 'Collapse'} onClick=${() => setPanel(id, { c: !pos.c })}>${pos.c ? '+' : '-'}</button>
      <button type="button" class="th-mini" title="Hide (the Panels menu shows it again)" onClick=${() => setPanel(id, { h: true })}>x</button>
    </header>
    ${pos.c ? null : html`<div class="th-body" style=${`max-height:${pos.maxH}px`}>${children}</div>`}
  </section>`;
}

function PanelsMenu({ onClose }) {
  const th = useTheater();
  const act = (fn) => () => { fn(); onClose(); };
  return html`<div class="th-menu" role="menu">
    ${PANELS.map((id) => {
      const hidden = posOf(id).h;
      return html`<label class="th-menu-row"><input type="checkbox" checked=${!hidden} onChange=${() => setPanel(id, { h: !hidden })} /> ${PANEL_TITLES[id]}</label>`;
    })}
    <button type="button" onClick=${act(resetLayout)}>Reset layout</button>
    <hr />
    <button type="button" disabled=${!th.running || th.runToEnd} title="Simulate the rest of the match now (battles are not shown) so every step can be browsed" onClick=${act(runToEnd)}>Run to end</button>
    <button type="button" disabled=${!th.record} title=${th.record ? 'Download this match as .json.gz' : 'Available when the match has ended'} onClick=${act(exportRecord)}>Export .json.gz</button>
    <button type="button" onClick=${act(() => setT({ launcher: true }))}>New match or load...</button>
    <hr />
    <div class="th-menu-keys">Keys: arrows step, Page Up / Down round, 1-4 seat, space play / pause, H hide all, F hold for fast battle</div>
  </div>`;
}

/** The battle controls: speed, fast-forward jumps, a time readout and bar (a jump back restarts the battle there). */
function BattleControls() {
  const th = useTheater();
  const [, tick] = useReducer((n) => n + 1, 0);
  const [drag, setDrag] = useState(null);
  useEffect(() => {
    const iv = setInterval(tick, 250);
    return () => clearInterval(iv);
  }, []);
  const c = battleClock();
  const replay = () => { const v = tape.view(th.at, th.seat); if (v?.battle) startBattle(v.battle, th.playing); };
  const time = c?.time ?? null;
  const total = c?.total ?? null;
  return html`<span class="th-group th-battle">
    <span class="th-label">Battle</span>
    <select value=${th.bspeed} title="Battle speed (hold F for ${FAST_SPEED}x)" onChange=${(e) => setBattleSpeed(Number(e.target.value))}>
      ${BATTLE_SPEEDS.map((s) => html`<option value=${s}>${s}x</option>`)}
    </select>
    ${SKIP_AHEAD_S.map((s) => html`<button type="button" disabled=${time == null || th.seeking} title=${`${s} s of battle time forward`} onClick=${() => seekBattle(skipTarget(battleClock()?.time, s))}>+${s} s</button>`)}
    ${total != null ? html`<input class="th-seek" type="range" min="0" max=${Math.ceil(total)} step="1" value=${drag ?? Math.floor(time ?? 0)}
        title="Battle time: drag to jump (back restarts the battle and catches up to that time)"
        onInput=${(e) => setDrag(Number(e.target.value))}
        onChange=${(e) => { const v = Number(e.target.value); setDrag(null); seekBattle(v); }} />` : null}
    <span class="th-time" title=${c && !c.known ? 'End time not known yet: the time limit is shown' : 'Battle time / end'}>${fmtBattleTime(drag ?? time)} / ${total != null ? `${c.known ? '' : '≤'}${fmtBattleTime(total)}` : '?'}${th.seeking ? ' · catching up' : ''}${th.fast ? ` · ${FAST_SPEED}x` : ''}</span>
    <button type="button" title="Play this field's battle again from its start" onClick=${replay}>Replay battle</button>
    <button type="button" title="Go on without waiting for the battle on screen" onClick=${skipBattle}>Skip battle</button>
  </span>`;
}

function TheaterBar() {
  const th = useTheater();
  const [menu, setMenu] = useState(false);
  if (th.launcher) return null;
  if (th.bare) {
    return html`<button type="button" class="th-unhide" title="Show the theater panels (H)" onClick=${() => setT({ bare: false })}>Theater hidden · H</button>`;
  }
  const step = tape.at(th.at);
  const seats = step?.seats || [];
  const isLive = th.at >= 0 && th.at === tape.last();
  const pos = posOf('bar');
  const off = th.at < 0;
  return html`<section class="th-float th-bar" style=${`left:${pos.x}px;top:${pos.y}px`} aria-label="Theater controls">
    <span class="th-grip th-head" title="Drag to move" onPointerDown=${(e) => startDrag(e, 'bar')}>::</span>
    <span class="th-group">
      ${seats.map((s) => {
        const info = seatInfo(th.at, s.seat);
        return html`<button type="button" class=${cx('th-seat', s.seat === th.seat && 'on')} title=${seatTitle(info)}
          onClick=${() => switchSeat(s.seat)}>${s.seat + 1} <small><${SeatTag} info=${info} n=${10} /></small>${info.alive ? '' : ' (out)'}</button>`;
      })}
    </span>
    <span class="th-group">
      <button type="button" disabled=${off} title="Previous round (Page Up)" onClick=${() => roundBy(-1)}>« Round</button>
      <button type="button" disabled=${off} title="Previous step of this seat (left arrow)" onClick=${() => stepBy(-1)}>‹ Step</button>
      <button type="button" class="th-play" disabled=${off} title="Play / pause (space)" onClick=${() => setPlaying(!th.playing)}>${th.playing ? 'Pause' : 'Play'}</button>
      <button type="button" disabled=${off} title="Next step of this seat (right arrow)" onClick=${() => stepBy(1)}>Step ›</button>
      <button type="button" disabled=${off} title="Next round (Page Down)" onClick=${() => roundBy(1)}>Round »</button>
      <button type="button" class=${isLive ? 'on' : ''} disabled=${off} title="Jump to the newest step and play on" onClick=${goLive}>Live</button>
      <select value=${th.speed} title="Playback speed of the steps" onChange=${(e) => { setT({ speed: Number(e.target.value) }); if (th.playing) schedulePlay(); }}>
        ${SPEEDS.map((s) => html`<option value=${s}>${s}x</option>`)}
      </select>
    </span>
    ${th.battle ? html`<${BattleControls} />` : null}
    <span class="th-group">
      <button type="button" onClick=${() => setMuted(!th.muted)}>${th.muted ? 'Unmute' : 'Mute'}</button>
      <span class="th-menu-wrap">
        <button type="button" class=${menu ? 'on' : ''} aria-haspopup="menu" aria-expanded=${menu} onClick=${() => setMenu(!menu)}>Panels ▾</button>
        ${menu ? html`<${PanelsMenu} onClose=${() => setMenu(false)} />` : null}
      </span>
    </span>
    <span class="th-status">${statusText(th, step, isLive)}</span>
  </section>`;
}

function statusText(th, step, isLive) {
  const seed = th.opts?.seed ?? '-';
  if (!step) return th.running ? `Seed ${seed} · starting...` : `Seed ${seed}`;
  const where = isLive ? (th.ended ? 'end' : 'live') : `step ${th.at - tape.first() + 1}/${tape.size}`;
  const sim = th.ended ? ' · match simulated' : th.running ? ` · simulated to R${tape.at(tape.last())?.round}` : '';
  const errs = th.errors.length ? ` · ${th.errors.length} errors` : '';
  return `Seed ${seed} · R${step.round} ${step.phase} · ${where}${sim}${errs}`;
}

function Banner() {
  const th = useTheater();
  if (th.bare) return null;
  if (th.diverged && th.loaded) {
    const d = th.diverged;
    return html`<div class="th-banner">The re-run of ${th.loaded.name} left the record at action ${d.at + 1} (recorded ${d.want}, re-run ${d.got}):
      from there this is not the recorded match.${th.loaded.guessed ? ' The file does not say its rehearsal count; 2 was assumed.' : ''}
      <button type="button" onClick=${() => openClassic(th.loaded.file)}>Open it in the classic theater</button></div>`;
  }
  if (th.loaded && th.ended && !th.diverged) {
    return html`<div class="th-banner">The re-run matched all ${th.loaded.actions} recorded actions of ${th.loaded.name}.
      <button type="button" onClick=${() => setT({ loaded: null })}>OK</button></div>`;
  }
  if (th.loaded && th.running && !th.runToEnd) {
    return html`<div class="th-banner">Re-running ${th.loaded.name}: the steps fill as it runs.
      <button type="button" onClick=${runToEnd}>Run to end</button> to browse the whole file now (battles are not shown).</div>`;
  }
  return null;
}

function StepsPanel() {
  const th = useTheater();
  const listRef = useRef(null);
  useEffect(() => { listRef.current?.querySelector('.is-on')?.scrollIntoView?.({ block: 'nearest' }); });
  const step = th.at >= 0 ? tape.at(th.at) : null;
  const rounds = tape.rounds();
  const head = step ? html`<span class="th-head-ctl">
    <button type="button" class="th-mini" title="Previous round (Page Up)" onClick=${() => roundBy(-1)}>‹</button>
    <select value=${step.round} title="Round" onChange=${(e) => jumpTo(tape.roundStart(Number(e.target.value)))}>
      ${rounds.map((r) => html`<option value=${r}>R${r}</option>`)}
    </select>
    <button type="button" class="th-mini" title="Next round (Page Down)" onClick=${() => roundBy(1)}>›</button>
  </span>` : null;
  let body;
  if (!step) body = html`<div class="th-empty">No step yet.</div>`;
  else {
    const list = tape.seatSteps(th.seat, step.round);
    const cur = tape.nearest(th.seat, th.at);
    const dropped = tape.dropped;
    body = html`${dropped.length ? html`<div class="th-empty">Round${dropped.length > 1 ? 's' : ''} ${dropped.join(', ')} dropped from the tape (memory cap).</div>` : null}
      <ol class="th-steps" ref=${listRef}>
        <li class=${cx(th.at === tape.roundStart(step.round) && 'is-on')} onClick=${() => jumpTo(tape.roundStart(step.round))}><small>start</small> Round ${step.round} begins</li>
        ${list.map((i) => {
          const s = tape.at(i);
          return html`<li class=${cx(i === cur && 'is-on', s.kind === 'battle' && 'is-battle')} onClick=${() => jumpTo(i)}><small>${s.phase}</small> ${stepLabel(s)}</li>`;
        })}
        ${list.length ? null : html`<li class="th-empty">No steps of this seat in this round yet.</li>`}
      </ol>`;
  }
  return html`<${Float} id="steps" title=${`Steps · seat ${th.seat + 1}`} head=${head}>${body}</${Float}>`;
}

/** One shop card with what she makes of it: plans to buy / refreshing toward / on her snipe list / bought later. */
function AimSlot({ slot, mark, row, horizon, bought, read = null, offer = null }) {
  if (!slot) return html`<span class="th-slot th-empty">-</span>`;
  const tags = [];
  if (mark?.buy) tags.push(['is-buy', 'plans to buy']);
  else if (mark?.snipe != null && row > 0 && row <= horizon) tags.push(['is-aim', 'refreshing toward this']);
  else if (mark?.snipe != null) tags.push(['is-snipe', 'on her snipe list']);
  if (bought) tags.push(['is-bought', 'bought later']);
  return html`<span class=${cx('th-slot', slot.kind === 'item' && 'is-item', slot.sold && 'is-sold', tags.length && 'is-marked', tags[0]?.[0])}
    title=${mark?.snipe != null ? `Snipe score ${mark.snipe}` : ''}>
    ${slotName(slot)} <i>${slot.price ?? ''}</i>${slot.sold ? ' (sold)' : ''}
    ${tags.map(([c, t]) => html` <em class=${cx('th-tag', c)}>${t}</em>`)}
    ${mark?.why ? html` <span class="th-why">${mark.why}</span>` : null}
    ${read ? html`<${ReadLine} read=${read} now=${row === 0} />` : null}
    ${offer ? html`<span class="th-why th-gives">merge offer if bought now: ${offerText(offer)}</span>` : null}
  </span>`;
}

/** A merge offer she read (ids, pick): "A, B, C; she wants B". */
function offerText(offer) {
  const list = offer.ids.length ? offer.ids.map(chessName).join(', ') : 'none';
  const want = Number.isInteger(offer.pick) && offer.ids[offer.pick] ? `; she wants ${chessName(offer.ids[offer.pick])}` : '';
  return `${list}${want}`;
}

/**
 * What an item gives (her read of its result, botPrtsItems.js readItemResults): the plan's line when she plans it
 * (buy, equip on that carrier), else each carrier's result. `now`: a card of the shop now (a later shop's card is read
 * on the stream as it stands now). A result that completes a merge also shows the reward offer it would roll and her
 * pick (`read.offers`, row SP17); with her line, only its result's.
 */
function ReadLine({ read, now }) {
  const pick = read.pick;
  const each = read.results.map(([carrier, id]) => `${chessName(id)} on ${chessName(carrier)}`).join(' · ');
  const offers = (read.offers || []).filter((o) => !pick || o.id === pick.gives);
  return html`<span class="th-why th-gives" title=${each}>${pick
    ? html`gives <b>${chessName(pick.gives)}</b> on ${chessName(pick.carrier) || 'a carrier'} (her line)`
    : html`gives ${each}`}${now ? '' : ' (as read now)'}</span>${offers.map((o) => html`<span class="th-why th-gives">${
    pick ? 'merge offer if used now' : `${chessName(o.id)} merges, offer if used now`}: ${offerText(o)}</span>`)}`;
}

function ForesightPanel() {
  const th = useTheater();
  const v = th.at >= 0 ? tape.view(th.at, th.seat) : null;
  let body = html`<div class="th-empty">No step yet.</div>`;
  if (v) {
    const t = v.thoughts;
    const aim = v.aim;
    const bought = tape.boughtAfter(v.seat, th.at);
    const markOf = (row, idx, slot) => aim?.marks?.find((m) => m.row === row && m.idx === idx && slot && m.id === slot.id) || null;
    const horizon = aim?.horizon ?? 0;
    let plan;
    if (!v.foresight) plan = null;
    else if (t && t.prts === false) plan = html`<div class="th-empty">Seat ${v.seat + 1} is no PRTS seat: no spending plan.</div>`;
    else if (!aim) plan = html`<div>Spending plan: ${NR()}</div>`;
    else {
      plan = html`<div class="th-plan">Spending plan: ${aim.buys.length ? `buy ${aim.buys.length} card${aim.buys.length > 1 ? 's' : ''} now` : 'buy nothing now'}${aim.horizon ? `, refresh ${aim.horizon} time${aim.horizon > 1 ? 's' : ''} for the cards after` : ', no refresh'}
        <span class="th-why">(plan score ${aim.total}, looks ${aim.depth} shop${aim.depth === 1 ? '' : 's'} ahead${aim.reserve ? `, keeps ${aim.reserve} funds` : ''}${aim.freezeLook ? '; a free refresh to find a card to freeze' : ''})</span></div>`;
    }
    const now = v.priv?.shop?.slots || [];
    const rows = v.foresight ? [{ step: 0, slots: now.map((s) => (s ? { kind: s.kind, id: s.id, price: s.price ?? s.basePrice, sold: !!s.sold } : null)) }, ...v.foresight] : null;
    const last = tape.lastActOf(th.seat, th.at);
    const rewards = tape.rewardsOf(th.seat, th.at);
    const readOf = (row, idx, slot) => aim?.reads?.find((r) => r.row === row && r.idx === idx && slot && r.id === slot.id) || null;
    const offerOf = (row, idx, slot) => (row === 0 && slot ? aim?.merge?.offers?.find((o) => o.idx === idx && o.id === slot.id) || null : null);
    const waiting = v.priv?.shop?.rewardOffer;
    // Fixed sections, each its own element, inside a wrapper keyed by the step: the panel's top-level children used to
    // switch between null, one element and arrays from step to step, and Preact's diff of that list threw
    // (insertBefore: "not a child of this node", seed 42 seat 1 from R7) and left the whole page un-rendered.
    body = html`<div class="th-fs" key=${`${th.at}:${th.seat}`}>
      <div class="th-sec">${plan}</div>
      <div class="th-sec">${rows ? rows.map((row, ri) => html`<div class=${cx('th-row', ri > 0 && ri <= horizon && 'in-plan')}>
        <b>${ri === 0 ? 'Shop now' : `After ${row.step} refresh${row.step > 1 ? 'es' : ''}`}</b>
        <span class="th-why">${ri > 0 && ri <= horizon ? ' within her plan' : ''}</span>
        <div class="th-slots">${row.slots.map((s, i) => html`<${AimSlot} slot=${s} row=${ri} horizon=${horizon} mark=${markOf(ri, i, s)}
          bought=${!!(s && bought.get(s.id))} read=${readOf(ri, i, s)} offer=${offerOf(ri, i, s)} />`)}</div></div>`)
        : html`<div class="th-empty">Shown during the preparation phase.</div>`}</div>
      <div class="th-sec">${aim?.held?.length ? html`<h4>Items she holds</h4>
        ${aim.held.map((h) => html`<div class="th-row"><span class="th-slot is-item">${itemName(h.id)} <${ReadLine} read=${h} now=${true} /></span></div>`)}` : ''}</div>
      <h4>Last action</h4>
      <div>${last ? `R${last.r}: ${describeAction(last, data).label}` : html`<span class="th-empty">None yet</span>`}</div>
      <h4>Merge rewards</h4>
      <div class="th-sec">${aim?.merge ? html`<div class="th-why">A merge now brings a free pick of ${aim.merge.count} tier ${aim.merge.tier} operators. She reads the offer ahead from the shop stream and values the merge by the pick she wants from it (a merge she cannot read, or a later one, by an average operator of that tier). "Merge offer if bought now" on a card is her read.</div>` : ''}</div>
      <div class="th-sec">${waiting?.slots?.length ? html`<div class="th-row"><b>Offer waiting</b>${waiting.label ? ` · ${waiting.label}` : ''}: ${waiting.slots.map((s) => slotName(s)).join(', ')}</div>` : ''}</div>
      <div class="th-sec">${rewards.length ? rewards.map((r) => html`<div class="th-row">R${r.r}${r.source ? ` · ${r.source}` : ''}: ${(r.offer || []).map((id, i) => html`<span class="th-slot">${i === r.idx ? html`<b>${chessName(id) || '-'}</b>` : chessName(id) || '-'}${i < r.offer.length - 1 ? ', ' : ''}</span>`)}</div>`)
        : html`<div class="th-empty">None yet</div>`}</div>
    </div>`;
  }
  return html`<${Float} id="foresight" title=${`Foresight · seat ${th.seat + 1}`}>${body}</${Float}>`;
}

const bondLine = (b) => (b ? html`${bondName(b.id)} <span class="th-why">${b.count}/${b.top ?? '?'}${b.active ? ' active' : ''}${b.layers ? ` · ${b.layers} stacks` : ''}</span>` : html`<span class="th-empty">none</span>`);
const pieceList = (ids) => (ids && ids.length ? ids.map(chessName).join(', ') : html`<span class="th-empty">none</span>`);

/**
 * Why she fielded this layout, in plain sentences (thoughtNotes.js layoutLines of the layout record): the candidate,
 * one line per operator she moved or turned against her first layout (an operator facing away from the enemy's path
 * marked), the expected outcome against her first layout, and the other candidates tried, collapsed.
 */
function LayoutWhy({ layout }) {
  const l = layout ? layoutLines(layout, NOTE_NAMES) : null;
  if (!l) return null;
  const awayTag = html` <em class="th-tag is-aim" title="Its range reaches none of the lanes this wave uses">faces away from the enemy's path</em>`;
  return html`<div>
    <div class="th-row">${l.head}</div>
    ${l.changes.map((c) => html`<div class="th-row">${c.text}${c.away ? awayTag : null}</div>`)}
    ${l.outcome ? html`<div class="th-row">${l.outcome}</div>` : null}
    ${l.away.length ? html`<div class="th-row">${l.away.map((x) => html`<div>${x}${awayTag}</div>`)}</div>` : null}
    ${l.others.length ? html`<details><summary class="th-hint" style="cursor:pointer">Other layouts tried (${l.others.length})${l.tried ? ` · ${l.tried}` : ''}</summary>
      ${l.others.map((x) => html`<div class="th-why">${x}</div>`)}</details>` : (l.tried ? html`<div class="th-why">${l.tried}</div>` : null)}
  </div>`;
}

function ThoughtsPanel() {
  const th = useTheater();
  const v = th.at >= 0 ? tape.view(th.at, th.seat) : null;
  const t = v ? withFileReasoning(v.thoughts, v.seat, v.step.round, th) : null;
  let body;
  if (!v) body = html`<div class="th-empty">No step yet.</div>`;
  else if (!t) body = html`<div>Thoughts: ${NR()}</div>`;
  else if (!t.prts) body = html`<div class="th-empty">Seat ${v.seat + 1} plays ${t.bot || 'an unknown bot'}: PRTS thoughts are recorded for PRTS seats only.</div>`;
  else {
    const lv = t.level || {};
    const changes = t.roles?.length > 1 ? t.roles.map(([r, x]) => `R${r} ${x}`).join(' → ') : 'unchanged this match';
    const reh = t.rehearsal;
    const pl = t.planner;
    body = html`<dl class="th-kv">
        <dt>Role</dt><dd>${t.role ? html`<b>${roleName(t.role)}</b>${t.designated && t.designated !== t.role ? html` <span class="th-why">(designated ${t.designated})</span>` : null} <span class="th-why">· ${changes}</span>` : NR()}</dd>
        <dt>Focus</dt><dd>${t.focus ? bondLine(t.focus) : html`<span class="th-empty">none yet</span>`}</dd>
        <dt>Second</dt><dd>${t.seconds?.length
          ? t.seconds.map((b, i) => html`${i ? ' · ' : ''}${bondLine(b)}`)
          : (t.second ? bondLine(t.second) : html`<span class="th-empty">none yet</span>`)}</dd>
        <dt>Strategy</dt><dd>${t.band ? bandName(t.band) : NR()}</dd>
        <dt title="How she plans to make funds and stacks this match">Economy plan</dt><dd>${t.engine ? ENGINE_LABELS[t.engine] || t.engine : NR()}</dd>
        <dt>Shop level</dt><dd>L${lv.now ?? '?'}${lv.target != null ? ` · target L${lv.target} this round` : ''}${lv.cap != null ? ` · cap L${lv.cap}` : ''}</dd>
        <dt title="Special plans she is following this round">Plan flags</dt><dd>${t.flags?.length ? t.flags.join(' · ') : html`<span class="th-empty">none</span>`}${t.reserve ? ` · keeps ${t.reserve} funds in reserve` : ''}</dd>
        <dt title="Operators her plan keeps and will not sell">Protected</dt><dd>${pieceList(t.keep)}</dd>
        <dt title="Operators she may not sell this round (for example, needed for an active alliance tier)">Sale-locked</dt><dd>${pieceList(t.locked)}</dd>
        <dt title="Operators one more copy away from a merge, kept for it">Pairs held</dt><dd>${pieceList(t.pairs)}</dd>
      </dl>
      <h4>Her notes this round</h4>
      ${t.traces?.length ? html`<ul class="th-traces">${t.traces.map((x) => {
        const note = noteText(x, NOTE_NAMES, { band: t.band });
        return html`<li class=${cx(x.step === v.step.seq && 'is-now')}>
          <b>${NOTE_TITLES[x.stage] || 'Note'}</b>${x.step === v.step.seq ? html` <em class="th-tag is-buy">this step</em>` : null}${note.away ? html` <em class="th-tag is-aim">faces away from the enemy's path</em>` : null}
          <div>${note.text}</div>
          ${note.raw ? html`<details><summary class="th-hint" style="cursor:pointer">raw</summary><div class="th-why">${note.raw}</div></details>` : null}
        </li>`;
      })}</ul>` : html`<div class="th-empty">None this round yet.</div>`}
      <h4>Planner</h4>
      <div>${pl ? html`Picked <b>${pl.best ?? 'base'}</b> (${pl.tape} op${pl.tape === 1 ? '' : 's'} replayed, ${pl.n} branches${pl.alt != null ? `, best alternative ${pl.alt >= 0 ? '+' : ''}${pl.alt} vs base` : ''})` : html`<span class="th-empty">No planner run this round yet.</span>`}</div>
      <h4>Layout rehearsal</h4>
      <div>${reh ? (reh.rehearsed
        ? html`Final layout: candidate ${reh.pick != null ? reh.pick + 1 : '?'}${reh.alt ? ' (an alternative lineup)' : ''}${reh.swaps ? `, ${reh.swaps} swap${reh.swaps > 1 ? 's' : ''}` : ''}${reh.done === false ? ' (rehearsal not finished)' : ''} · path ${reh.path || '?'}`
        : html`Final layout without a rehearsal (path ${reh.path || '?'})`)
        : html`<span class="th-empty">No layout rehearsed yet this round.</span>`}
        ${reh?.rehearsed ? (reh.layout
          ? html`<${LayoutWhy} layout=${reh.layout} />`
          : html`<div class="th-why">She tries up to ${t.cap ?? '?'} layouts. Which ones she tried and how each was expected to go is not recorded.</div>`) : null}</div>`;
  }
  // strategy and role up front, in the header line (it stays when the panel is collapsed)
  const info = v ? seatInfo(th.at, v.seat) : null;
  const head = info ? html`<span class="th-head-seat" title=${seatTitle(info)}><${SeatTag} info=${info} n=${16} /></span>` : null;
  // keyed by the step, like the foresight body: a new step mounts a fresh body instead of diffing a changed shape
  return html`<${Float} id="thoughts" title=${`Thoughts · seat ${th.seat + 1}`} head=${head}><div key=${`${th.at}:${th.seat}`}>${body}</div></${Float}>`;
}

// ---- the "her plan" card (server/match/replayMatchEnv.js planCardOf and aimOf `values` / `funds`) -----------------------
const ORDER_LABELS = {
  anchor: 'anchor (fewest leaks first)',
  hyper: 'hyper (stacks first, her anchors clear)',
  unite: 'unite (a teammate may leak: ready to help)',
  boss: 'boss (leader damage first)',
  losses: 'solo (fewest losses)',
};
const JOB_LABELS = { holds: 'Holding', deals: 'Damage', heals: 'Healing', reaches: 'Reach' };
const num = (x) => (Number.isFinite(x) ? String(Math.round(x * 100) / 100) : '?');

/** Her leak reading: her own forecast and what she takes each teammate to do (forecast or last battle). */
function leakLine(leak) {
  if (!leak) return NR();
  const own = leak.own == null ? 'no forecast yet' : leak.own ? 'she expects to leak' : 'she expects no leak';
  const mates = (leak.mates || []).map((x) => `seat ${x.seat + 1} ${x.leak ? 'may leak' : 'clean'} (${x.from})`).join(' · ');
  return html`${own}${mates ? html` <span class="th-why">· ${mates}</span>` : null}`;
}

/** The board needs: per job need / supply / grade, the wave traits, and the healing need's bleed and its source. */
function NeedsBlock({ needs }) {
  if (!needs) return html`<div class="th-empty">No profile table loaded: needs not read.</div>`;
  const bleed = needs.bleed;
  return html`<div>
    ${Object.entries(needs.jobs || {}).map(([k, j]) => html`<div class="th-row">
      <b>${JOB_LABELS[k] || k}</b> ${num(j.supply)} of ${num(j.need)}
      <em class=${cx('th-tag', j.grade === 'short' && 'is-buy')}>${j.grade || '?'}</em></div>`)}
    ${needs.traits?.length ? html`<div class="th-why">Wave traits: ${needs.traits.map((x) => `${x.k} ×${x.enemies} (${x.grade})`).join(' · ')}</div>` : null}
    <div class="th-why">${bleed
      ? `Healing need +${num(bleed.extra)} from the round ${bleed.from} rehearsal${bleed.weight < 1 ? ` (counted at ${Math.round(bleed.weight * 100)} %: ${bleed.from > (needs.round ?? bleed.from) ? 'read ahead' : 'carried'})` : ''}`
      : 'No extra healing need (no operator fell in her rehearsals).'} ${needs.lanes ? `· ${needs.lanes} ground lane${needs.lanes > 1 ? 's' : ''}` : ''}</div>
  </div>`;
}

/** Each card of the shop now: her buy score, the plan's value when kept, the needs it fills and its reason. */
function ValueRow({ value, slot }) {
  const tags = [];
  if (value.plan != null) tags.push(`plan ${value.plan}`);
  if (value.merge) tags.push(`merge: ${value.merge}`);
  if (value.protect) tags.push('needed member');
  if (value.fills?.length) tags.push(`fills ${value.fills.map((f) => JOB_LABELS[f] || f).join(', ')}`);
  return html`<div class="th-row"><span class=${cx('th-slot', slot?.kind === 'item' && 'is-item')}>${slot ? slotName(slot) : value.id}
    <i>${slot?.price ?? ''}</i></span>
    ${value.score != null ? html` <b>${value.score}</b>` : null}
    ${tags.length ? html` <span class="th-why">${tags.join(' · ')}</span>` : null}
    ${value.why ? html` <span class="th-why">(${value.why})</span>` : null}</div>`;
}

/** Funds now and why they are held: the plan's later buys, a level-up it kept, the band reserve, the leftover pass. */
function FundsBlock({ aim, leftover }) {
  const f = aim?.funds;
  const later = f ? Math.max(0, f.planHeld - f.nowSpend) : 0;
  return html`<div>
    ${f ? html`<div class="th-row"><b>${f.now}</b> funds · plan spends ${f.nowSpend} now${later ? `, holds ${later} for ${aim.horizon ? `the cards ${aim.horizon} refresh${aim.horizon > 1 ? 'es' : ''} on` : 'later buys'}` : ''}</div>` : html`<div>Spending plan: ${NR()}</div>`}
    ${f?.level ? html`<div class="th-why">Level-up ${f.level.price}: ${f.level.kept ? 'kept by the plan (its funds are held)' : 'weighed and passed for buys'}</div>` : null}
    ${aim?.reserve ? html`<div class="th-why">Keeps ${aim.reserve} funds: her strategy carries funds to the next prep</div>` : null}
    ${leftover ? html`<div class="th-why">${leftover.kept
      ? `After placement: ${leftover.from} funds carried (her strategy keeps them), none spent`
      : `After placement: ${leftover.from} funds would lapse${leftover.level ? `; level-up ${leftover.level}` : ''}${leftover.buys.length ? `; bought ${leftover.buys.map((b) => `${chessName(b.id)} (${b.score})`).join(', ')}` : ''}; ${leftover.left} left`}</div>` : null}
  </div>`;
}

const PATH_LABELS = {
  boss: 'boss-round lineup',
  sustain: 'co-op sustain layout',
  hyper: 'hyper layout',
  default: 'standard layout',
};

/** Why a second alliance row is played or not, from the pick rule (worth above 0 at an option whose slots fit). */
function secondReason(row, played) {
  if (row.picked) return 'played: it adds more than its board slots cost';
  if (played) return 'played for another reason (see the plan flags)';
  if (row.worth <= 0) return 'not played: it adds nothing once its board slots are paid for';
  return 'not played: not enough board slots left after the ones above';
}

/** One second alliance: worth, tier, outside slots, stacks now and projected, redeploys measured, and why. */
function SecondRow({ row, played }) {
  const bits = [`worth ${row.worth}`, `tier ${row.tier}`, `${row.slots} board slot${row.slots === 1 ? '' : 's'} for operators from outside her core`];
  bits.push(`${row.now} stacks now`);
  if (row.stacks != null) bits.push(`about ${row.stacks} a battle until the boss round`);
  if (row.boss != null) bits.push(`about ${row.boss} at the boss round`);
  if (row.redeploys) bits.push(`${row.redeploys} redeploys measured a battle`);
  // the worth's parts by kind (botPrtsSecondAlliance.js tierWorth `kinds`) less what its outsiders' board slots cost
  const parts = row.kinds ? Object.entries(row.kinds).map(([k, v]) => `${WORTH_KIND_LABELS[k] || 'other'} ${v}`) : [];
  return html`<div class="th-row">${row.picked || played ? html`<b>${bondName(row.id)}</b>` : bondName(row.id)}
    <span class="th-why">${bits.join(' · ')}</span>
    ${parts.length || row.cost ? html`<div class="th-why">Worth: ${parts.length ? parts.join(' + ') : 'nothing'}${row.cost ? `, less ${row.cost} for the board slots` : ''}</div>` : null}
    ${row.out?.length ? html`<div class="th-why">Fields from outside her core: ${row.out.map(chessName).join(', ')}</div>` : null}
    <div class="th-why">${secondReason(row, played)}</div></div>`;
}

/** The kinds a second alliance's worth is made of (botPrtsSecondAlliance.js addKind: the table's effect kinds and its own). */
const WORTH_KIND_LABELS = {
  atk: 'attack', aspd: 'attack speed', dmgMul: 'damage', trueDamage: 'true damage', penetrate: 'penetration', def: 'defence',
  hp: 'health', block: 'block', control: 'control', dmgTaken: 'damage taken', artsTaken: 'arts taken', ammo: 'ammo', sp: 'skill uptime',
  spCost: 'skill cost', summon: 'summons', stealth: 'stealth', revive: 'revives', redeploy: 'redeploys', deploy: 'redeploy buffs',
  knockout: 'knock-out stacks', stacks: 'stacks', funds: 'funds', price: 'discounts', refresh: 'refreshes', items: 'items',
  memberCount: 'member count', traitRepeat: 'trait repeats',
};

/** The core's centerpiece: the carriers she counts on and the core's own stacks. */
function CoreBlock({ core }) {
  if (!core) return html`<div class="th-empty">Not read this round yet.</div>`;
  return html`<div>
    <div class="th-row">${core.id ? html`<b>${bondName(core.id)}</b> tier ${core.tier}` : 'No core alliance'}
      ${core.id ? html` <span class="th-why">${core.now} stacks now · about ${core.stacks} a battle until the boss round${core.boss != null ? ` · about ${core.boss} at the boss round` : ''}</span>` : null}</div>
    <div class="th-row">Carried by ${core.carriers.length
      ? core.carriers.map((c, i) => html`${i ? ', ' : ''}${chessName(c.id)} <span class="th-why">(damage rating ${c.deals})</span>`)
      : html`<span class="th-empty">nobody yet</span>`}</div>
  </div>`;
}

/** The layout she took into battle: which candidate won, of what kind the trace tells, and what she judged it on. */
function LayoutBlock({ reh, cap, order }) {
  if (!reh) return html`<div class="th-empty">Not yet this round.</div>`;
  const path = PATH_LABELS[reh.path] || reh.path || '?';
  if (!reh.rehearsed) return html`<div>No rehearsal: ${path}</div>`;
  const kind = [];
  if (reh.alt) kind.push('a lineup with other operators');
  if (reh.swaps) kind.push(`${reh.swaps} operator${reh.swaps > 1 ? 's' : ''} swapped in`);
  return html`<div>
    <div class="th-row">Candidate <b>${reh.pick != null ? reh.pick + 1 : '?'}</b> of ${reh.layout ? reh.layout.n : `up to ${cap ?? '?'}`} · ${path}${kind.length ? ` · ${kind.join(', ')}` : ''}${reh.done === false ? ' (rehearsal not finished)' : ''}</div>
    ${reh.layout
      ? html`<div class="th-why">Judged as ${ORDER_LABELS[reh.layout.order] || ORDER_LABELS[order] || order || '?'}.</div><${LayoutWhy} layout=${reh.layout} />`
      : html`<div class="th-why">Judged as ${ORDER_LABELS[order] || order || '?'}. How many candidates ran, what kind each was and their leaks, operators still down, stacks and times: not recorded.</div>`}
  </div>`;
}

/** Operators whose being down at the end her rehearsals do not count as a loss, and the alliance that brings them back. */
function ExemptBlock({ exempt }) {
  if (!exempt) return html`<div class="th-empty">None: every operator down at the end counts as lost.</div>`;
  const gates = exempt.gates.map((g) => `${bondName(g.id)} tier ${g.tier} (${g.on ? 'active now' : 'not active now'})`).join(' or ');
  return html`<div>
    <div class="th-why">Not counted as lost while ${gates} brings them back and an alliance they feed is active:</div>
    ${exempt.units.map((u) => html`<div class="th-row">${chessName(u.id) || 'unknown'} <span class="th-why">feeds ${u.feeds.map(bondName).join(', ')}${u.on ? '' : ' (none active now)'}</span></div>`)}
  </div>`;
}

function PlanPanel() {
  const th = useTheater();
  const v = th.at >= 0 ? tape.view(th.at, th.seat) : null;
  const t = v ? withFileReasoning(v.thoughts, v.seat, v.step.round, th) : null;
  const p = t?.plan;
  let body;
  if (!v) body = html`<div class="th-empty">No step yet.</div>`;
  else if (!t) body = html`<div>Plan: ${NR()}</div>`;
  else if (!t.prts) body = html`<div class="th-empty">Seat ${v.seat + 1} plays ${t.bot || 'an unknown bot'}: the plan card is recorded for PRTS seats only.</div>`;
  else {
    const aim = v.aim;
    const slots = v.priv?.shop?.slots || [];
    const info = seatInfo(th.at, v.seat);
    const played = new Set((t.seconds || []).filter(Boolean).map((b) => b.id));
    const fold = (title, inner) => html`<details><summary class="th-hint" style="cursor:pointer">${title}</summary>${inner}</details>`;
    body = html`<dl class="th-kv">
        <dt>Role</dt><dd>${t.role ? html`<b>${roleName(t.role)}</b>` : NR()}</dd>
        <dt>Judged as</dt><dd>${p?.order ? ORDER_LABELS[p.order] || p.order : NR()}</dd>
        <dt>Leaks</dt><dd>${leakLine(p?.leak)}</dd>
        <dt>Core</dt><dd>${t.focus ? bondLine(t.focus) : html`<span class="th-empty">none yet</span>`}</dd>
        <dt>Seconds</dt><dd>${p?.seconds?.length
          ? p.seconds.map((r, i) => html`${i ? ' · ' : ''}${r.picked ? html`<b>${bondName(r.id)}</b>` : bondName(r.id)} <span class="th-why">${r.worth} (tier ${r.tier}, ${r.slots} slot${r.slots === 1 ? '' : 's'})</span>`)
          : html`<span class="th-empty">not read this round</span>`}</dd>
        <dt>Custom</dt><dd>${info.diy.length ? info.diy.map((d) => `${d.name} ${d.skill}`).join(', ') : html`<span class="th-empty">none</span>`}</dd>
      </dl>
      ${fold('Why these second alliances', p?.seconds?.length
        ? p.seconds.map((r) => html`<${SecondRow} row=${r} played=${played.has(r.id)} />`)
        : html`<div class="th-empty">Not read this round.</div>`)}
      ${fold('Her core and its carriers', html`<${CoreBlock} core=${p?.core} />`)}
      ${fold('The layout she chose', html`<${LayoutBlock} reh=${t.rehearsal} cap=${t.cap} order=${p?.order} />`)}
      ${fold('Operators not counted as lost', html`<${ExemptBlock} exempt=${p?.exempt} />`)}
      <h4>Board needs</h4>
      <${NeedsBlock} needs=${p?.needs ? { ...p.needs, round: tape.at(th.at)?.round } : null} />
      <h4>Shop cards (score, plan value)</h4>
      ${aim?.values?.length
        ? aim.values.map((x) => html`<${ValueRow} value=${x} slot=${slots[x.idx]} />`)
        : html`<div class="th-empty">Shown during the preparation phase.</div>`}
      <h4>Funds</h4>
      <${FundsBlock} aim=${aim} leftover=${p?.leftover} />`;
  }
  return html`<${Float} id="plan" title=${`Her plan · seat ${th.seat + 1}`}><div key=${`${th.at}:${th.seat}`}>${body}</div></${Float}>`;
}

function NotesPanel() {
  const th = useTheater();
  const [text, setText] = useState('');
  const step = tape.at(th.at);
  const add = () => {
    if (!text.trim()) return;
    if (th.notes.length >= NOTES_MAX) {
      toast(`At most ${NOTES_MAX} notes: copy and clear them first`, 'warn');
      return;
    }
    const note = { text: text.trim(), seed: th.opts?.seed ?? null, seat: th.seat + 1, round: step?.round ?? null, phase: step?.phase ?? null, step: step?.actions ?? null };
    setT({ notes: [...th.notes, note] });
    setText('');
  };
  const meta = (n) => `[seed ${n.seed} · seat ${n.seat} · R${n.round} ${n.phase} · step ${n.step}]`;
  const line = (n) => `${meta(n)} ${n.text}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(th.notes.map(line).join('\n'));
      toast('Notes copied', 'success');
    } catch {
      toast('The browser refused the clipboard', 'warn');
    }
  };
  return html`<${Float} id="notes" title=${`Notes (${th.notes.length}/${NOTES_MAX})`}>
    <textarea value=${text} placeholder="What did you see? (Ctrl+Enter adds it)" onInput=${(e) => setText(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add(); }}></textarea>
    <div class="th-actions" style="display:flex;gap:6px;margin-top:4px">
      <button type="button" onClick=${add}>Add note</button>
      <button type="button" disabled=${!th.notes.length} onClick=${copy}>Copy all notes</button>
      <button type="button" disabled=${!th.notes.length} onClick=${() => setT({ notes: [] })}>Clear</button>
    </div>
    <ul class="th-notes-list">${th.notes.map((n) => html`<li><small>${meta(n)}</small> ${n.text}</li>`)}</ul>
  </${Float}>`;
}

/**
 * Catches a render error of one part of the page (a panel, the bar, the game screen): an uncaught one used to stop
 * every later render of the page, so the theater looked frozen. The part is reported in the error strip, left out, and
 * tried again when the shown step or seat changes.
 */
function Guard({ name, fallback = null, children }) {
  const th = useTheater();
  const [error, reset] = useErrorBoundary((err) => reportError(`the ${name}`, err));
  const at = `${th.at}:${th.seat}`;
  const failedAt = useRef(null);
  if (error && failedAt.current == null) failedAt.current = at;
  useEffect(() => {
    if (error && failedAt.current !== at) {
      failedAt.current = null;
      reset();
    }
  }, [at, error]);
  if (error) return fallback;
  return children;
}

/** The Worker's failure and the page's own errors: shown, never fatal (the controls keep working). */
function ErrorStrip() {
  const th = useTheater();
  if (th.bare || th.launcher || (!th.workerError && !th.pageErrors.length)) return null;
  return html`<div class="th-banner th-errors" role="alert">
    ${th.workerError ? html`<div><b>The match stopped:</b> ${th.workerError}. The steps taped so far can still be browsed; start a new match from the Panels menu.</div>` : null}
    ${th.pageErrors.map((e) => html`<div><b>Page error</b> (${e.text})${e.n > 1 ? ` ×${e.n}` : ''}</div>`)}
    <button type="button" onClick=${() => setT({ pageErrors: [], workerError: null })}>Dismiss</button>
  </div>`;
}

/** The game screen, guarded: a step it cannot draw shows a note in its place and the theater goes on. */
function TheaterScreen() {
  const note = html`<div class="th-screen-failed">The match screen could not draw this step (see the error strip). Go to another step.</div>`;
  return html`<${Guard} name="match screen" fallback=${note}><${GameScreen} /></${Guard}>`;
}

function TheaterChrome() {
  return html`<${Guard} name="control bar"><${TheaterBar} /></${Guard}>
    <${ErrorStrip} />
    <${Guard} name="banner"><${Banner} /></${Guard}>
    <${Guard} name="steps panel"><${StepsPanel} /></${Guard}>
    <${Guard} name="foresight panel"><${ForesightPanel} /></${Guard}>
    <${Guard} name="thoughts panel"><${ThoughtsPanel} /></${Guard}>
    <${Guard} name="plan panel"><${PlanPanel} /></${Guard}>
    <${Guard} name="notes panel"><${NotesPanel} /></${Guard}>
    <${Launcher} />`;
}

// ---- boot ------------------------------------------------------------------------------------------------------------
async function boot() {
  store.set({
    session: { entered: true },
    me: { playerId: null, name: '', token: null },
    connection: { status: 'online', ping: 0, attempt: 0, retryAt: 0, lastError: null, everOnline: true },
    clock: { offset: 0, rtt: 0, synced: true },
  });
  render(html`<${TheaterChrome} />`, document.getElementById('theater'));
  try {
    await initLang().catch((err) => console.warn('[theater] language setup failed', err));
    await data.loadAll(GAME_FILES);
    installDeviceSupport();
    // opened to be watched: sound on (the browser starts it at the first click, e.g. Start), with a mute button
    installAudio({ getManifest: () => data.get('assets'), subscribe: store.subscribe, getState: store.get, selectRoute, settings: settingsStore.get() });
    audio.setVolumes({ muted: false });
    render(html`<div class="app-root"><div class="app-bg" aria-hidden="true"></div><${TheaterScreen} /><${ToastHost} /><${UiHosts} /><${GuideHost} /></div>`, document.getElementById('app'));
    const info = await client.init();
    setT({ booted: true, bots: info.bots || ['legacy'], appVersion: info.appVersion || null });
  } catch (err) {
    setT({ bootError: `Could not start: ${err?.message || err}` });
  }
  globalThis.__THEATER__ = { T, tape, store, client };
}
boot();
