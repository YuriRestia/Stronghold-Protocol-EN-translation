// public/js/replay/theaterApp.js — the live match theater (theater.html): a seeded bot-only match runs in the replay
// Worker (replayWorker.js live-start → server/match/replayMatchEnv.js runLiveMatch) and is shown on the REAL match
// screen (screens/game.js). The page plays the server's part the way dev/game-mock.js does: a step's m.public and the
// shown seat's m.private go into the store (store.me = that seat: it impersonates it, it is no spectator), a battle
// step's b.start goes through net._emit to the battle runner (a display replica: never authoritative, no reports), and
// net.request swallows every intent (watching only) except the read-only g.unitStats / g.deck, which the Worker answers
// while the newest step is on screen.
// Every step of every seat is taped (liveTape.js, capped: the oldest rounds drop first). The page owns the playhead: play
// / pause / step / speed / jump move it over the tape, any seat can be shown at any step, a past battle replays from its
// start or is skipped (no seeking inside it). The Worker runs at most LIVE_LEAD steps ahead of the furthest step shown
// ("Run to end" lifts that). Loading a record re-runs it from its seed and settings and compares every action; a record
// that cannot be re-run, or diverges, can open in the classic theater (replay.html?handoff=1, the file by postMessage).

import '../ui/compat.js';
import { render } from '../../vendor/preact.module.js';
import { useEffect, useReducer, useRef, useState } from '../../vendor/hooks.module.js';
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
import { GAME_FILES } from '../ui/gameComponents.js';
import { battleRunner } from '../battle/runner.js';
import { initLang, tickerText } from '../ui/lang.js';
import { unpackRecordFile, packRecordGzip, describeAction } from './recordModel.js';
import { createReplayWorkerClient } from './replayHost.js';
import { createLiveTape } from './liveTape.js';

const DIFFS = ['ABYSS', 'HARD', 'NORMAL', 'FUNNY'];
const SPEEDS = [0.5, 1, 2, 4, 8];
const NOTES_MAX = 200;
const TICKER_KEEP = 20;
/** real ms the playhead waits before a step of that kind, at speed 1 */
const DELAYS = { action: 900, phase: 1200, battle: 400, end: 600, afterBattle: 1500 };
const BATTLE_PHASES = new Set(['COMBAT', 'UNITE', 'FINAL_ASSAULT', 'HIDDEN_CORE']);
/** intents the Worker answers (read-only) */
const QUERIES = { 'g.unitStats': 'unitStats', 'g.deck': 'deck' };
/** requests the screen sends on its own (no player's move): swallowed without the "watching only" note */
const PASSIVE = new Set(['g.watch', 'g.unitStats', 'g.deck', 'g.test']);

const qs = new URLSearchParams(location.search);
const client = createReplayWorkerClient();
const tape = createLiveTape();

// ---- theater state (outside preact: Worker callbacks and timers write it) -------------------------------------------
const T = {
  booted: false, bootError: null, bots: [], appVersion: null,
  launcher: true, running: false, ended: false, liveId: 0, opts: null,
  playing: true, speed: 1, seat: Math.max(0, Math.min(3, Number(qs.get('seat')) || 0)), muted: false,
  at: -1, tapeRev: 0, battle: null, record: null, errors: [], diverged: null, loaded: null, fallback: null,
  showForesight: true, showSteps: true, showNotes: false, notes: [], error: null, runToEnd: false,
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

const cx = (...parts) => parts.filter(Boolean).join(' ');
const chessName = (id) => data.lookup('chess', id)?.name || id || '';
const itemName = (id) => data.lookup('items', id)?.name || id || '';
const slotName = (s) => (s.kind === 'item' ? itemName(s.id) : chessName(s.id));
const stepLabel = (step) => (step?.kind === 'battle' ? 'Battle' : step?.act ? describeAction(step.act, data).label : step?.phase || 'Step');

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
/** the battle on screen: { battleId, waiting } (waiting: the playhead holds until it ends) */
let shown = null;

/** Put step `abs` of seat `seat` on the real screen. `forward`: reached by playing (its tickers run). */
function showStep(abs, seat = T.seat, { forward = false, playBattle = false } = {}) {
  const v = tape.view(abs, seat);
  if (!v || !v.pub) return;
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
  if (!BATTLE_PHASES.has(v.step.phase)) shown = null;
  if (playBattle && v.battle) startBattle(v.battle, forward);
  if (T.running) client.post({ t: 'live-ctl', id: T.liveId, op: 'playhead', seq: v.step.seq });
  setT({ at: abs, seat: v.seat, battle: v.battle ? { battleId: v.battle.battleId, kind: v.battle.kind } : null });
}

/** (Re)start a battle on screen from its start (the runner drops whatever it showed). */
function startBattle(msg, wait) {
  if (!battleRunner) return;
  battleRunner.clear();
  pinned = null;
  shown = { battleId: msg.battleId, waiting: !!wait };
  net._emit('b.start', msg);
}

function skipBattle() {
  if (shown) shown.waiting = false;
  if (T.playing) schedulePlay(0);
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

client.onMessage((msg) => {
  if (!msg || msg.id !== T.liveId) return;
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
    setT({ running: false, ended: true, record: msg.record, errors: msg.errors || [], diverged: msg.diverged || T.diverged });
    if (msg.diverged && T.loaded) toast('The re-run did not match the loaded record', 'warn');
  } else if (msg.t === 'failed') setT({ running: false, error: msg.message || 'The match failed', launcher: true });
  else if (msg.t === 'cancelled') setT({ running: false });
});

function runToEnd() {
  if (!T.running) return;
  setT({ runToEnd: true });
  client.post({ t: 'live-ctl', id: T.liveId, op: 'runToEnd' });
}

function resetScreen() {
  clearTimeout(playTimer);
  playTimer = null;
  shown = null;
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
    liveId, running: true, ended: false, opts, record: null, errors: [], diverged: null, loaded, fallback: null,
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

function optsFromRecord(rec) {
  const botStrategySeats = {};
  rec.seats.forEach((s, i) => {
    const id = rec.botIds?.[s.seat];
    if (typeof id === 'string' && id) botStrategySeats[i] = id;
  });
  const lobby = rec.lobbyRules && typeof rec.lobbyRules === 'object' && Object.keys(rec.lobbyRules).length ? rec.lobbyRules : undefined;
  return {
    mode: rec.mode === 'solo' ? 'solo' : 'coop',
    players: rec.seats.length,
    difficulty: rec.difficulty || 'ABYSS',
    seed: rec.seed,
    botStrategy: rec.botStrategy,
    botStrategySeats,
    botRehearsal: Number.isInteger(rec.botRehearsal) ? rec.botRehearsal : 2,
    seatStreams: typeof rec.seatStreams === 'boolean' ? rec.seatStreams : rec.actions.some((a) => a && a.a === 'task'),
    rules: lobby,
  };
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
    await startLive(optsFromRecord(rec), { expectActions: rec.actions, loaded: { name: file.name, actions: rec.actions.length, guessed, file } });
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
    const blob = await packRecordGzip(rec);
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
// 1-4 = seat, space = play / pause (never while typing in a field)
window.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || T.launcher || T.at < 0) return;
  if (e.key === 'ArrowLeft') stepBy(-1);
  else if (e.key === 'ArrowRight') stepBy(1);
  else if (e.key === 'PageUp') roundBy(-1);
  else if (e.key === 'PageDown') roundBy(1);
  else if (e.key === ' ') setPlaying(!T.playing);
  else if (/^[1-4]$/.test(e.key) && tape.at(T.at)?.seats.some((s) => s.seat === Number(e.key) - 1)) switchSeat(Number(e.key) - 1);
  else return;
  e.preventDefault();
});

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
  const [rehearsal, setRehearsal] = useState(qs.has('rehearsal') ? Number(qs.get('rehearsal')) : 2);
  const [seatStreams, setSeatStreams] = useState(qs.get('seatStreams') === '1');
  const [seatBots, setSeatBots] = useState({});
  const fileRef = useRef(null);
  const bots = th.bots;
  const botId = bot && bots.includes(bot) ? bot : (bots.includes('prts') ? 'prts' : bots[0] || 'legacy');
  const seatCount = mode === 'solo' ? 1 : players;
  const run = () => {
    const overrides = {};
    for (let i = 0; i < seatCount; i++) if (seatBots[i]) overrides[i] = seatBots[i];
    startLive({ mode, players: seatCount, difficulty, seed: Number(seed) || 1, botStrategy: botId, botStrategySeats: overrides, botRehearsal: Number(rehearsal), seatStreams });
  };
  useEffect(() => {
    if (th.booted && qs.get('autorun') === '1' && !th.liveId) run();
  }, [th.booted]);
  if (!th.launcher) return null;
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
          <option value="6">6 layouts (full)</option><option value="2">2 layouts (fast)</option><option value="1">1 layout</option><option value="0">0 (heuristic only)</option></select></label>
        <label>Seed<span><input type="number" min="1" step="1" value=${seed} style="width:110px" onInput=${(e) => setSeed(Number(e.target.value) || 1)} /> <button type="button" onClick=${() => setSeed(randomSeed())}>Random</button></span></label>
        <label>Bot<select value=${botId} disabled=${!bots.length} onChange=${(e) => setBot(e.target.value)}>${(bots.length ? bots : ['loading...']).map((b) => html`<option value=${b}>${b}</option>`)}</select></label>
        <label>Start on seat<select value=${th.seat} onChange=${(e) => setT({ seat: Number(e.target.value) })}>${Array.from({ length: seatCount }, (_, i) => html`<option value=${i}>Seat ${i + 1}</option>`)}</select></label>
        <label><span><input type="checkbox" checked=${seatStreams} onChange=${(e) => setSeatStreams(e.target.checked)} /> Per-seat RNG streams</span></label>
      </div>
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

function TheaterBar() {
  const th = useTheater();
  const step = tape.at(th.at);
  const seats = step?.seats || [];
  const pubPlayers = step?.pub?.players || [];
  const isLive = th.at >= 0 && th.at === tape.last();
  return html`<div class="th-bar">
    ${seats.map((s) => {
      const p = pubPlayers.find((x) => x.seat === s.seat);
      return html`<button type="button" class=${s.seat === th.seat ? 'on' : ''} title=${`Show ${p?.name || `seat ${s.seat + 1}`} (key ${s.seat + 1})`}
        onClick=${() => switchSeat(s.seat)}>Seat ${s.seat + 1}${p?.alive === false ? ' (out)' : ''}</button>`;
    })}
    <span class="th-sep"></span>
    <button type="button" disabled=${th.at < 0} onClick=${() => setPlaying(!th.playing)}>${th.playing ? 'Pause' : 'Play'}</button>
    <button type="button" disabled=${th.at < 0} title="Previous step of this seat (left arrow)" onClick=${() => stepBy(-1)}>Prev step</button>
    <button type="button" disabled=${th.at < 0} title="Next step of this seat (right arrow)" onClick=${() => stepBy(1)}>Next step</button>
    <select value=${th.speed} title="Speed" onChange=${(e) => { setT({ speed: Number(e.target.value) }); if (th.playing) schedulePlay(); }}>
      ${SPEEDS.map((s) => html`<option value=${s}>${s}x</option>`)}
    </select>
    <button type="button" class=${isLive ? 'on' : ''} disabled=${th.at < 0} title="Jump to the newest step and play on" onClick=${goLive}>Live</button>
    ${th.battle ? html`<button type="button" title="Play this field's battle again from its start" onClick=${() => { const v = tape.view(th.at, th.seat); if (v?.battle) startBattle(v.battle, th.playing); }}>Replay battle</button>
      <button type="button" title="Go on without waiting for the battle on screen" onClick=${skipBattle}>Skip battle</button>` : null}
    <button type="button" disabled=${!th.running || th.runToEnd} title="Simulate the rest of the match now (battles are not shown) so every step can be browsed" onClick=${runToEnd}>Run to end</button>
    <span class="th-sep"></span>
    <button type="button" onClick=${() => setMuted(!th.muted)}>${th.muted ? 'Unmute' : 'Mute'}</button>
    <button type="button" class=${th.showSteps ? 'on' : ''} onClick=${() => setT({ showSteps: !th.showSteps })}>Steps</button>
    <button type="button" class=${th.showForesight ? 'on' : ''} onClick=${() => setT({ showForesight: !th.showForesight })}>Foresight</button>
    <button type="button" class=${th.showNotes ? 'on' : ''} onClick=${() => setT({ showNotes: !th.showNotes })}>Notes</button>
    <button type="button" disabled=${!th.record} title=${th.record ? 'Download this match as .json.gz' : 'Available when the match has ended'} onClick=${exportRecord}>Export .json.gz</button>
    <button type="button" onClick=${() => setT({ launcher: true })}>New / Load</button>
    <span class="th-status">${statusText(th, step, isLive)}</span>
  </div>`;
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
  if (!th.showSteps || th.at < 0) return null;
  const step = tape.at(th.at);
  const rounds = tape.rounds();
  const list = tape.seatSteps(th.seat, step.round);
  const cur = tape.nearest(th.seat, th.at);
  const dropped = tape.dropped;
  return html`<div class="th-panel is-steps">
    <h4>Steps · seat ${th.seat + 1}</h4>
    <div class="th-actions" style="display:flex;gap:4px;align-items:center">
      <button type="button" title="Previous round (Page Up)" onClick=${() => roundBy(-1)}>Prev round</button>
      <select value=${step.round} onChange=${(e) => jumpTo(tape.roundStart(Number(e.target.value)))}>
        ${rounds.map((r) => html`<option value=${r}>Round ${r}</option>`)}
      </select>
      <button type="button" title="Next round (Page Down)" onClick=${() => roundBy(1)}>Next round</button>
    </div>
    ${dropped.length ? html`<div class="th-empty">Round${dropped.length > 1 ? 's' : ''} ${dropped.join(', ')} dropped from the tape (memory cap).</div>` : null}
    <ol class="th-steps" ref=${listRef}>
      <li class=${cx(th.at === tape.roundStart(step.round) && 'is-on')} onClick=${() => jumpTo(tape.roundStart(step.round))}><small>start</small> Round ${step.round} begins</li>
      ${list.map((i) => {
        const s = tape.at(i);
        return html`<li class=${cx(i === cur && 'is-on', s.kind === 'battle' && 'is-battle')} onClick=${() => jumpTo(i)}><small>${s.phase}</small> ${stepLabel(s)}</li>`;
      })}
      ${list.length ? null : html`<li class="th-empty">No steps of this seat in this round yet.</li>`}
    </ol>
  </div>`;
}

function ForesightPanel() {
  const th = useTheater();
  if (!th.showForesight || th.at < 0) return null;
  const v = tape.view(th.at, th.seat);
  if (!v) return null;
  const last = tape.lastActOf(th.seat, th.at);
  const rewards = tape.rewardsOf(th.seat, th.at);
  return html`<div class="th-panel">
    <h4>PRTS foresight · seat ${th.seat + 1}</h4>
    ${v.foresight ? v.foresight.map((row) => html`<div class="th-row"><b>After ${row.step} refresh${row.step > 1 ? 'es' : ''}</b>
      <div class="th-slots">${row.slots.map((s) => (s ? html`<span class=${cx('th-slot', s.kind === 'item' && 'is-item')}>${slotName(s)} <i>${s.price}</i></span>` : html`<span class="th-slot th-empty">-</span>`))}</div></div>`)
      : html`<div class="th-empty">Shown during the preparation phase.</div>`}
    <h4>Last action</h4>
    <div>${last ? `R${last.r}: ${describeAction(last, data).label}` : html`<span class="th-empty">None yet</span>`}</div>
    <h4>Merge rewards</h4>
    ${rewards.length ? rewards.map((r) => html`<div class="th-row">R${r.r}${r.source ? ` · ${r.source}` : ''}: ${(r.offer || []).map((id, i) => html`<span class="th-slot">${i === r.idx ? html`<b>${chessName(id) || '-'}</b>` : chessName(id) || '-'}${i < r.offer.length - 1 ? ', ' : ''}</span>`)}</div>`)
      : html`<div class="th-empty">None yet</div>`}
  </div>`;
}

function NotesPanel() {
  const th = useTheater();
  const [text, setText] = useState('');
  if (!th.showNotes) return null;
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
  return html`<div class="th-panel is-notes">
    <h4>Notes (${th.notes.length}/${NOTES_MAX})</h4>
    <textarea value=${text} placeholder="What did you see?" onInput=${(e) => setText(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add(); }}></textarea>
    <div class="th-actions" style="display:flex;gap:6px;margin-top:4px">
      <button type="button" onClick=${add}>Add note</button>
      <button type="button" disabled=${!th.notes.length} onClick=${copy}>Copy all notes</button>
      <button type="button" disabled=${!th.notes.length} onClick=${() => setT({ notes: [] })}>Clear</button>
    </div>
    <ul class="th-notes-list">${th.notes.map((n) => html`<li><small>${meta(n)}</small> ${n.text}</li>`)}</ul>
  </div>`;
}

function TheaterChrome() {
  return html`<${TheaterBar} /><${Banner} /><${StepsPanel} /><${ForesightPanel} /><${NotesPanel} /><${Launcher} />`;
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
    render(html`<div class="app-root"><div class="app-bg" aria-hidden="true"></div><${GameScreen} /><${ToastHost} /><${UiHosts} /><${GuideHost} /></div>`, document.getElementById('app'));
    const info = await client.init();
    setT({ booted: true, bots: info.bots || ['legacy'], appVersion: info.appVersion || null });
  } catch (err) {
    setT({ bootError: `Could not start: ${err?.message || err}` });
  }
  globalThis.__THEATER__ = { T, tape, store, client };
}
boot();
