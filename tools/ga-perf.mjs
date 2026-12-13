#!/usr/bin/env node
// tools/ga-perf.mjs — (fork) frame times of a Grand Alliance prep → battle with the real game UI, recorded where a player
// sees them: the game page (HUD, shop, cards, the field view), not public/dev/battle-perf.html.
//
// One run, about 2 minutes:
//   1. the e2e fast server (test/e2e/fastServer.mjs) with 8-seat rooms on and battles at the game's own 2× (GAME_SPEED),
//      jumping the match straight to --round (SP_START_ROUND); every Doctor's starter kit is a captured relay board
//      (public/dev/perf/ga-relay-r13.json: its two boards, alternating), placed by the bots' layout planner at level 6;
//   2. one measured Chrome (the real GPU, the 4K setting 2319×1356 @ 1.5 by default) with a frame recorder and a trace of
//      every GL call over 1 ms (its caller) installed before the page loads; it creates the room;
//   3. seven light protocol players (Node sockets, no browser): they join, ready, and ready again each prep;
//   4. the phases before the round are ended at once (the harness, test/e2e/harnessControl.mjs); the round's prep is
//      recorded for --prep seconds, then everyone readies and the battle switch and --battle seconds of battle follow.
// Every frame is tagged with the match phase it fell in; frames over --long ms are attributed (in their animation frame
// and between frames) from a CPU profile of the same window, aligned to the page clock.
//
// Usage: CHROME_PATH=<chrome> node tools/ga-perf.mjs [--round 13] [--prep 15] [--battle 45] [--dpr 1.5] [--width 2319]
//        [--height 1356] [--long 25] [--tag ga-r13] [--out test/e2e/out/ga-perf] [--headed]
// --relay [--own 10]: after --own s of the round's own battles, the captured 80-enemy relay (联防; the test server's
// SP_FORCE_RELAY), the measured Doctor helping; the prep, the own battle and --battle s of the relay are recorded.
// --headed opens a visible window (top-left of the main screen) instead of headless Chrome: the monitor's refresh rate
// caps its fps, so compare headed runs only with headed runs. Don't minimise or cover it while it records.
// Writes <out>/<tag>.json (≤ 4 MB, else only the summary) and prints one line per phase. Bounded: one Chrome, a 300 s cap.
// Needs the downloaded assets (public/assets) and, for the official effects, the extracted ones (data/local-fx.json).

/* global window, document, __m, __alignMarker -- page.evaluate callbacks run in the page */
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gpuArgs, STAGES } from './perfbench.mjs';
import { startRealServer, sleep } from '../test/e2e/client.mjs';
import { seedReleaseRead } from '../test/helpers/releaseNotes.js';
import { PROTOCOL_VERSION } from '../shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const ROUND = Math.max(2, Number(opt('round', 13)) || 13);
const PREP_S = Math.min(60, Math.max(3, Number(opt('prep', 15)) || 15));
const BATTLE_S = Math.min(120, Math.max(5, Number(opt('battle', 45)) || 45));
const DPR = Number(opt('dpr', 1.5)) || 1.5, W = Number(opt('width', 2319)) || 2319, H = Number(opt('height', 1356)) || 1356;
const LONG = Number(opt('long', 25)) || 25;
// --label "<text>": with --headed, a box in the window's corner says which run this is, the phase and the live frame rate
const LABEL = opt('label', '').slice(0, 120);
// --board "<sandbox link>" (public/dev/sandbox.html): the measured Doctor's exact board — operators on their tiles and
// facings with their skills, items and outfits — its bond stacks (&layers), its map (&map, every match's stage) and its
// enemies (&enemies: every normal battle fields that capture's wave, the forced relay its leaks)
const BOARD = (() => {
  const raw = opt('board', '');
  if (!raw) return null;
  const q = new URL(raw).searchParams;
  const units = String(q.get('units') || '').split(';').filter(Boolean).map((s) => {
    const [head, ...flags] = s.split('|');
    const [core, items = ''] = head.split('!');
    const [chess, tile, skill, dir, ...skin] = core.split(':');
    const [row, col] = tile.split(',').map(Number);
    return { chessId: chess.split('~')[0], row, col, dir: dir || 'RIGHT', skill: skill === undefined || skill === '' ? null : Number(skill),
      items: items ? items.split(',') : [], skin: skin.length ? skin.join(':') : null, flags };
  });
  const layers = Object.fromEntries(String(q.get('layers') || '').split(',').filter(Boolean).map((x) => x.split(':')).map(([k, v]) => [k, Number(v)]));
  return { map: q.get('map') || 'act2autochess_m01', enemies: q.get('enemies') || 'hard-normal-r13', units, layers };
})();
// --difficulty FUNNY|NORMAL|HARD|ABYSS (shared/constants.js DIFFICULTIES; default ABYSS, 终极模拟, user 2026-12-13)
const DIFFICULTY = opt('difficulty', 'ABYSS');
// --wave <file>: the own battles' enemies — the file's wave when it exists, else this run's drawn wave is saved there
// (test/e2e/fastServer.mjs SP_FORCE_WAVE / SP_SAVE_WAVE), so the runs after it, either build, fight the same enemies
const WAVE = opt('wave', '');
// --wave-mods <file>: the --wave's enemies take that wave's multipliers per slot (e.g. a saved Abyss round-13 wave: the
// difficulty's real HP / ATK / speed for the same enemies); --enemy-hp <x>: their HP × x on top (user, 2026-12-13:
// "abyss stat, with x5 enemy HP" — a strong board otherwise empties the field early)
const WAVE_MODS = opt('wave-mods', '');
const ENEMY_HP = Math.min(100, Math.max(0.01, Number(opt('enemy-hp', 1)) || 1));
// --inf-hp: the measured Doctor's operators never die (user, 2026-12-13: "since we are testing perf, I think operators
// should have infinite HP") — the sandbox's ∞ HP (public/dev/sandbox.js: Battle kill skipped, HP refilled each step),
// patched into the page's and its battle workers' own Battle module (the one /sim/Battle.js URL they loaded)
const INF_HP = argv.includes('--inf-hp');
// --maximized (with --headed): the shown window fills the screen (its page area is then the screen's, rec.screen)
const MAXIMIZED = argv.includes('--maximized');
// --fx-uncapped: the official effects' tier caps lifted (render/vfx/system.js MAX_EFFECTS / MAX_PARTICLES, frozen at
// load: kept unfrozen from the page's start, then raised) and every frame's effects and live particles tracked, so a
// run shows the real peak (user, 2026-12-13: "measure the uncapped peak first", to size the safety cap)
const FX_UNCAPPED = argv.includes('--fx-uncapped');
const FX_UNFREEZE = `(() => {
  const f = Object.freeze;
  Object.freeze = function (o) {
    if (o && typeof o === 'object' && Object.keys(o).join() === 'lite,full' && typeof o.lite === 'number') return o;
    return f.call(Object, o);
  };
})();`;
const FX_LIFT = () => (async () => {
  try {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/js\/render\/vfx\/system\.js(\?|$)/.test(n));
    if (!url) return 'system.js not loaded';
    const m = await import(url);
    if (Object.isFrozen(m.MAX_EFFECTS) || Object.isFrozen(m.MAX_PARTICLES)) return 'caps frozen';
    m.MAX_EFFECTS.full = m.MAX_EFFECTS.lite = 1e6;
    m.MAX_PARTICLES.full = m.MAX_PARTICLES.lite = 1e8;
    const peak = window.__fxPeak = { effects: 0, particles: 0, at: 0 };
    const up = m.OfficialFx.prototype.update;
    m.OfficialFx.prototype.update = function (...a) {
      const r = up.apply(this, a);
      const e = this.effects.length;
      if (e > peak.effects) { peak.effects = e; peak.at = performance.now(); }
      if (this.particles > peak.particles) peak.particles = this.particles;
      return r;
    };
    return 'caps lifted';
  } catch (e) { return `error ${e && e.message}`; }
})();
const INF_HP_PATCH = (me) => (async () => {
  try {
    // the module the sim loaded: /sim/Battle.js under the same generation prefix as this scope's own scripts
    // (js/battle/simLoader.js: genUrl('/sim/')); a worker's own URL, or the page's module scripts
    // (the page: a /sim/ file it fetched — the INJECT keeps the resource list from overflowing — the prefix included)
    const simSeen = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/sim\/[^?#]+\.js/.test(n));
    const scriptUrl = typeof document === 'undefined' ? String(globalThis.location.href) : simSeen;
    if (!scriptUrl) return 'no sim loaded here';
    const url = scriptUrl.replace(/\/(js|sim)\/.*$/, '/sim/Battle.js');
    const { Battle } = await import(url);
    if (!Battle) return 'no Battle export';
    if (Battle.prototype.kill.__infHp) return 'already';
    const own = (u) => u && u.kind === 'op' && u.ownerId === me && u.s;
    const k = Battle.prototype.kill;
    const kill = function (unit, killer) { if (own(unit)) { unit.hp = unit.s.maxHp; return undefined; } return k.call(this, unit, killer); };
    kill.__infHp = true;
    Battle.prototype.kill = kill;
    const st = Battle.prototype.step;
    Battle.prototype.step = function (...a) {
      const r = st.apply(this, a);
      for (const u of this.allyUnits || []) if (own(u) && u.alive && u.hp < u.s.maxHp) u.hp = u.s.maxHp;
      return r;
    };
    return 'patched';
  } catch (e) { return `error ${e && e.message}`; }
})();
const HEADED = argv.includes('--headed');
const RELAY = argv.includes('--relay');
const TAG = opt('tag', `ga-r${ROUND}${RELAY ? '-relay' : ''}${HEADED ? '-headed' : ''}`);
const OUT = path.resolve(ROOT, opt('out', 'test/e2e/out/ga-perf'));
const CAP_MS = 300000, OUT_MAX = 4 * 1024 * 1024, SEATS = 8, ROOM_PASSWORD = 'PERF';
// --relay: the own battles' seconds before the relay (what a helper has fought and its page built by then), and the
// longest wait for the relay after the prep (those seconds + the battle-end pause)
const RELAY_OWN_S = Math.min(60, Math.max(0, Number(opt('own', 10)) || 0));
const RELAY_WAIT_MS = (RELAY_OWN_S + 20) * 1000;
fs.mkdirSync(OUT, { recursive: true });
const killer = setTimeout(() => { console.error('[ga-perf] run cap 300 s hit'); process.exit(3); }, CAP_MS);

// ---- the page instrumentation (installed before the page's own scripts) ------------------------------------------

// every animation frame's start and JS time (all rAF callbacks), the GPU time of each WebGL2 canvas, a clock marker for
// the profile; and the match phase / round as the page's store has them, on every change
const INJECT = `(() => {
  const ctxs = [];
  const origGet = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const gl = origGet.call(this, type, attrs);
    if (gl && type === 'webgl2' && !ctxs.some((c) => c.gl === gl)) ctxs.push({ gl, ext: gl.getExtension('EXT_disjoint_timer_query_webgl2'), pending: [], canvas: this });
    return gl;
  };
  // runs: frames seen (recording or not); qErr: GPU timer query failures (a context lost, or one the game destroyed) —
  // a failing query never costs the frame its callbacks
  const M = window.__m = { frames: [], gpu: [], phases: [], recording: false, runs: 0, qErr: 0, qErrMsg: '' };
  try { performance.setResourceTimingBufferSize(20000); } catch { /* ignore */ }
  // the watch box's counts (--headed --label): frames this second, its slowest, long frames while recording
  const HUD = { n: 0, worst: 0, prev: 0, l17: 0, l33: 0, l50: 0 };
  setInterval(() => {
    const label = window.__perfLabel;
    if (!label || !document.body) return;
    let el = document.getElementById('__perfHud');
    if (!el) {
      el = document.createElement('div'); el.id = '__perfHud';
      el.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;pointer-events:none;white-space:pre;font:600 14px/1.4 Consolas,monospace;color:#e8f6ff;background:rgba(0,0,0,.75);padding:8px 12px;border-radius:6px';
      document.body.appendChild(el);
    }
    const ph = M.phases.length ? M.phases[M.phases.length - 1] : null;
    el.textContent = 'PERF RUN  ' + label + '\\n'
      + 'phase ' + (ph && ph[1] ? ph[1] + (ph[2] != null ? ' r' + ph[2] : '') : 'lobby') + '  ·  ' + (M.recording ? 'recording' : 'not recording yet') + '\\n'
      + 'last second: ' + HUD.n + ' fps  ·  slowest frame ' + HUD.worst.toFixed(1) + ' ms\\n'
      + 'long frames while recording: ' + HUD.l17 + ' over 16.7 ms  ·  ' + HUD.l33 + ' over 33  ·  ' + HUD.l50 + ' over 50';
    HUD.n = 0; HUD.worst = 0;
  }, 1000);
  const rq = window.requestAnimationFrame.bind(window);
  const guard = (f) => { try { return f(); } catch (e) { M.qErr++; if (!M.qErrMsg) M.qErrMsg = String(e && e.message || e).slice(0, 160); return null; } };
  // the page's callbacks keep ids of their own: a cancelAnimationFrame(id) of the page's never reaches the browser's
  // (it would cancel this recorder's own frame, and every animation of the page with it)
  let list = [], scheduled = false, nextId = 1;
  const run = (t) => {
    scheduled = false;
    M.runs++;
    const cbs = list.map((e) => e.cb); list = [];
    const live = ctxs.filter((c) => c.ext && c.canvas.isConnected && !c.gl.isContextLost());
    const qs = M.recording ? live.map((c) => guard(() => { const q = c.gl.createQuery(); c.gl.beginQuery(c.ext.TIME_ELAPSED_EXT, q); return [c, q]; })).filter(Boolean) : [];
    const t0 = performance.now();
    const dtH = HUD.prev ? t0 - HUD.prev : 0;
    HUD.prev = t0; HUD.n++; if (dtH > HUD.worst) HUD.worst = dtH;
    if (M.recording) { if (dtH >= 16.7) HUD.l17++; if (dtH >= 33) HUD.l33++; if (dtH >= 50) HUD.l50++; }
    for (const cb of cbs) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }); } }
    const js = performance.now() - t0;
    for (const [c, q] of qs) guard(() => { c.gl.endQuery(c.ext.TIME_ELAPSED_EXT); c.pending.push({ q, f: M.frames.length }); });
    if (M.recording && M.frames.length < 40000) M.frames.push([t0, js]);
    for (const c of ctxs) {
      guard(() => {
        while (c.pending.length) {
          const p = c.pending[0];
          if (!c.gl.getQueryParameter(p.q, c.gl.QUERY_RESULT_AVAILABLE)) break;
          const disjoint = c.gl.getParameter(c.ext.GPU_DISJOINT_EXT);
          const ns = c.gl.getQueryParameter(p.q, c.gl.QUERY_RESULT);
          c.gl.deleteQuery(p.q); c.pending.shift();
          if (!disjoint && M.gpu.length < 80000) M.gpu.push([p.f, ns / 1e6]);
        }
      });
      if (c.pending.length > 64) c.pending.splice(0, c.pending.length - 64);
    }
  };
  window.requestAnimationFrame = (cb) => { const id = nextId++; list.push({ id, cb }); if (!scheduled) { scheduled = true; rq(run); } return id; };
  window.cancelAnimationFrame = (id) => { list = list.filter((e) => e.id !== id); };
  window.__alignMarker = function __alignMarker() { const s = performance.now(); while (performance.now() - s < 3) {} return s; };
  // the page's fetches while recording: path, start, time to the response (which files a battle start loads)
  M.fetches = [];
  const of = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const t0 = performance.now(), url = String(input && input.url || input).replace(/^https?:\\/\\/[^/]+/, '').slice(0, 120);
    const p = of(input, init);
    if (M.recording && M.fetches.length < 400) p.then((r) => { M.fetches.push([Math.round(t0), Math.round(performance.now() - t0), url, Number(r.headers.get('content-length')) || 0]); }, () => {});
    return p;
  };
  // the field view's unit count, once a second while recording (view.raw.stats: the units drawn, enemies included)
  M.units = [];
  setInterval(() => {
    if (!M.recording || M.units.length > 900) return;
    try {
      const s = globalThis.__SP_VIEW__?.raw?.stats?.(), o = s?.officialFx;
      // the official effects of the last frame: effects, live particles, systems drawing, draw calls, GPU / CPU quads
      if (s) M.units.push([performance.now(), s.units, s.bake || null, o ? [o.effects, o.particles, o.systems, o.draws, o.gpuQuads, o.cpuQuads] : null, s.warm || null]);
      // the warm-up's calls (render/warm.js via view.warm: the relay hint's b.next among them), when and with what
      const raw = globalThis.__SP_VIEW__?.raw;
      if (raw && raw.warm && !raw.__warmLogged) {
        raw.__warmLogged = true;
        const w = raw.warm;
        M.warmCalls = [];
        raw.warm = function (list) { if (M.warmCalls.length < 40) M.warmCalls.push([performance.now(), (list || []).length, (list || []).slice(0, 16).map((x) => (Array.isArray(x) ? x[0] : x))]); return w.call(this, list); };
      }
    } catch { /* no view yet */ }
  }, 1000);
  let last = '';
  setInterval(() => {
    let p = null;
    try { p = globalThis.__SP__?.store?.get?.()?.match?.public || null; } catch { p = null; }
    const k = p ? p.phase + '|' + p.round : '';
    if (k !== last && M.phases.length < 400) { last = k; M.phases.push([performance.now(), p ? p.phase : null, p ? p.round : null]); }
  }, 50);
})();`;

// every GL call over 1 ms with its caller (the slow one-offs: program links, link-status waits, texture uploads)
const TRACE = `(() => {
  const P = WebGL2RenderingContext.prototype, out = window.__slowGl = [];
  // a slow program call names its program by the uniforms its shaders declare (which renderer's shader it is)
  // (three.js: its SHADER_NAME and USE_* defines; others: the first uniforms)
  // (a program or a shader: its type/name defines and the uniforms three.js does not add itself)
  const BUILTIN = new Set(['modelMatrix', 'modelViewMatrix', 'projectionMatrix', 'viewMatrix', 'normalMatrix', 'cameraPosition', 'isOrthographic', 'toneMappingExposure', 'logDepthBufFC']);
  const sigOf = (gl, x) => {
    try {
      const src = x instanceof WebGLShader ? (gl.getShaderSource(x) || '') : (gl.getAttachedShaders(x) || []).map((s) => gl.getShaderSource(s) || '').join(' ');
      const name = [...src.matchAll(/#define SHADER_(?:NAME|TYPE) (\\w+)/g)].map((m) => m[1]).join('/');
      const own = [...new Set([...src.matchAll(/uniform\\s+\\w+\\s+(\\w+)/g)].map((m) => m[1]).filter((u) => !BUILTIN.has(u)))].slice(0, 12);
      return (name + ' ' + own.join(',')).trim().slice(0, 240);
    } catch { return undefined; }
  };
  const wrap = (name) => { const f = P[name]; P[name] = function (...a) { const t0 = performance.now(); const r = f.apply(this, a); const d = performance.now() - t0;
    if (d >= 1 && out.length < 600) out.push({ fn: name, ms: Math.round(d * 10) / 10, t: Math.round(t0), at: (new Error().stack || '').split('\\n').slice(2, 6).map((l) => l.trim().replace(/https?:\\/\\/[^/]+/, '')).join(' < '),
      sig: a[0] instanceof WebGLProgram || a[0] instanceof WebGLShader ? sigOf(this, a[0]) : undefined }); return r; }; };
  for (const n of ['linkProgram', 'getProgramParameter', 'getProgramInfoLog', 'getShaderParameter', 'getShaderInfoLog', 'compileShader', 'texImage2D', 'texSubImage2D', 'getUniformLocation', 'getParameter']) wrap(n);
})();`;

// ---- the drafts -------------------------------------------------------------------------------------------------

// A Grand Alliance draft runs one lane per squad, each turn on its own timer (server/match/match/largeRoom.js), so the
// harness's endPhase cannot end it: every Doctor, the measured one too, takes its own turns. Candidates in data order;
// one the mode does not allow or a squadmate holds is refused and the next one is tried.
const BAND_IDS = (() => { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/bands.json'), 'utf8')); return Object.keys(j.bands || j); })();

/** The move a Doctor owes the draft on screen (`tried`: per-turn candidates already refused), or null. */
function draftMove(pub, me, tried) {
  const laneOf = (stage) => (stage.lanes || []).find((l) => (l.order || []).includes(me)) || stage;
  if (pub?.phase === 'BAND_DRAFT' && pub.draft) {
    const lane = laneOf(pub.draft);
    if (lane.turn !== me || pub.draft.picks?.[me]) return null;
    const held = new Set(Object.values(lane.picks || {}));
    const id = BAND_IDS.find((b) => !held.has(b) && !tried.has(b));
    if (!id) return null;
    tried.add(id);
    return { t: 'g.band', f: { bandId: id } };
  }
  if (pub?.phase === 'SP_DRAFT' && pub.sp) {
    const lane = laneOf(pub.sp);
    if (lane.turn !== me || pub.sp.picks?.[me] != null) return null;
    const card = (lane.cards || []).find((c) => lane.taken?.[c.idx] == null && !c.soldOut && !tried.has(`sp${c.idx}`));
    if (!card) return null;
    tried.add(`sp${card.idx}`);
    return { t: 'g.choice', f: { idx: card.idx } };
  }
  return null;
}

/** Per-turn memory of refused candidates: a new phase, round or turn starts empty. */
function draftTries() {
  let key = '', tried = new Set();
  return (pub) => { const k = `${pub?.phase}:${pub?.round}`; if (k !== key) { key = k; tried = new Set(); } return tried; };
}

// ---- the light players ---------------------------------------------------------------------------------------

/** A Doctor without a browser: hello, join, ready; takes its draft turns and readies each prep (m.public frames). */
async function lightPlayer(base, name, code) {
  const { WebSocket } = await import('ws');
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
  let rid = 0, readyFor = null, me = null, busy = false, last = null;
  const tries = draftTries();
  const draft = async () => {
    if (busy || !me) return;
    busy = true;
    try {
      for (let k = 0; k < BAND_IDS.length + 8; k++) {
        const mv = draftMove(last, me, tries(last));
        if (!mv) break;
        if (await request(mv.t, mv.f).then(() => true, () => false)) break;
      }
    } finally { busy = false; }
  };
  const waits = new Map();
  const request = (t, f = {}) => new Promise((resolve, reject) => {
    const id = ++rid;
    waits.set(id, { resolve, reject });
    ws.send(JSON.stringify({ ...f, t, rid: id }));
    setTimeout(() => { if (waits.delete(id)) reject(new Error(`${name}: ${t} timed out`)); }, 15000);
  });
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(String(data)); } catch { return; }
    if (m.rid != null && waits.has(m.rid)) {
      const w = waits.get(m.rid); waits.delete(m.rid);
      if (m.t === 'error') w.reject(new Error(`${name}: ${m.code} ${m.detail || ''}`)); else w.resolve(m);
    }
    if (m.t === 'welcome') me = m.playerId;
    if (m.t === 'b.next' && nextHints.length < 8 && name === 'Doctor1') nextHints.push({ at: Math.round(performance.now()), models: (m.models || []).length });
    if (m.t === 'b.start' && m.spec?.kind === 'normal' && ownKinds.size < 64) for (const s of m.spec.spawns || []) if (s.enemyKey) ownKinds.add(s.enemyKey);
    if (m.t === 'b.start' && m.spec?.kind === 'unite' && !relays.has(m.battleId)) {
      relays.set(m.battleId, { enemies: (m.spec.spawns || []).reduce((a, s) => a + (s.count || 1), 0), helpers: (m.spec.players || []).map((p) => p.playerId),
        kinds: [...new Set((m.spec.spawns || []).map((s) => s.enemyKey))] });
    }
    if (m.t === 'm.public' && (m.phase === 'BAND_DRAFT' || m.phase === 'SP_DRAFT')) { last = m; draft(); }
    if (m.t === 'm.public' && m.phase === 'PREP' && readyFor !== m.round) {
      readyFor = m.round;
      setTimeout(() => { try { ws.send(JSON.stringify({ t: 'g.ready', ready: true })); } catch { /* closed */ } }, 300);
    }
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  await request('hello', { name, version: PROTOCOL_VERSION });
  await request('room.join', { code, password: ROOM_PASSWORD });
  await request('room.ready', { ready: true });
  return { close: () => { try { ws.close(); } catch { /* ignore */ } } };
}

// ---- the profile → per-frame attribution (as tools/perfbench.mjs STAGES name them) ------------------------------

const EXTRA = [
  ['shader', 'shader compile / link (GL)', (cf) => /^(compileShader|linkProgram|getProgramParameter|getShaderParameter|getProgramInfoLog|getUniformLocation)$/.test(cf.functionName) && !cf.url],
  ['texUpload', 'texture upload (GL)', (cf) => /^(texImage2D|texSubImage2D|texStorage2D)$/.test(cf.functionName) && !cf.url],
  ['ui', 'the game UI (preact, ui/, screens/)', (cf) => /js\/(ui|screens)\/|preact|htm/.test(cf.url || '')],
  ['net', 'socket and store (net.js, store.js)', (cf) => /js\/(net|store)\.js/.test(cf.url || '')],
];
const ALL = [...STAGES.map((s) => [s.key || s[0], s.label || s[1], s.test || s[2]]), ...EXTRA].filter((s) => typeof s[2] === 'function');

function attribute(profile, frames, gpu, markerAt) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const ts = []; let acc = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) { acc += profile.timeDeltas[i] || 0; ts.push(acc / 1000); }
  let off = null;
  for (let i = 0; i < profile.samples.length && off == null; i++) {
    for (let id = profile.samples[i]; id != null; id = parent.get(id)) if (nodes.get(id).callFrame.functionName === '__alignMarker') { off = ts[i] - markerAt; break; }
  }
  if (off == null) throw new Error('profile marker not found');
  const pageT = ts.map((t) => t - off);
  const memo = new Map();
  const info = (i) => {
    const leaf = profile.samples[i];
    let s = memo.get(leaf);
    if (!s) {
      const hit = new Set();
      for (let id = leaf; id != null; id = parent.get(id)) { const f = nodes.get(id).callFrame; for (const [k, , test] of ALL) if (test(f)) hit.add(k); }
      const cf = nodes.get(leaf).callFrame;
      s = { hit: [...hit], fn: `${cf.functionName || '(anon)'} ${cf.url ? cf.url.replace(/^[a-z]+:\/\/[^/]+/, '') + ':' + (cf.lineNumber + 1) : ''}`.trim(), idle: cf.functionName === '(idle)' };
      memo.set(leaf, s);
    }
    return s;
  };
  const gpuBy = new Map();
  for (const [f, ms] of gpu) gpuBy.set(f, (gpuBy.get(f) || 0) + ms);
  const out = [];
  let si = 0;
  for (let k = 0; k + 1 < frames.length; k++) {
    const [t0, js] = frames[k], t1 = frames[k + 1][0];
    const fr = { t0, delta: t1 - t0, js, gpu: gpuBy.get(k) ?? null, inRaf: {}, between: {}, fnIn: {}, fnBetween: {} };
    while (si < pageT.length && pageT[si] < t0) si++;
    for (let j = si; j < pageT.length && pageT[j] < t1; j++) {
      const dt = (profile.timeDeltas[j + 1] || 0) / 1000;
      const s = info(j);
      if (s.idle) continue;
      const inside = pageT[j] <= t0 + js;
      const st = inside ? fr.inRaf : fr.between, fn = inside ? fr.fnIn : fr.fnBetween;
      for (const h of s.hit) st[h] = (st[h] || 0) + dt;
      st._busy = (st._busy || 0) + dt;
      fn[s.fn] = (fn[s.fn] || 0) + dt;
    }
    out.push(fr);
  }
  return out;
}

const r2 = (x) => Math.round(x * 100) / 100;

/** Mean ms a frame per stage over `list` (attributed frames): { inRaf: [[stage, ms]…], between: […] }, largest first. */
function stageMeans(list) {
  const sum = (key) => {
    const acc = {};
    for (const f of list) for (const [k, v] of Object.entries(f[key])) acc[k] = (acc[k] || 0) + v;
    return Object.entries(acc).map(([k, v]) => [k, r2(v / Math.max(1, list.length))]).sort((a, b) => b[1] - a[1]).slice(0, 14);
  };
  // fnIn: the leaf functions inside the frame (self time), the 24 largest
  const fns = {};
  for (const f of list) for (const [k, v] of Object.entries(f.fnIn)) fns[k] = (fns[k] || 0) + v;
  const fnIn = Object.entries(fns).map(([k, v]) => [k, r2(v / Math.max(1, list.length))]).sort((a, b) => b[1] - a[1]).slice(0, 24);
  return { inRaf: sum('inRaf'), between: sum('between'), fnIn };
}

/** The official effects' once-a-second counts in a phase: mean and most of each. */
function fxIn(samples, phase, phaseAt) {
  const keys = ['effects', 'particles', 'systems', 'draws', 'gpuQuads', 'cpuQuads'];
  const rows = samples.filter((s) => s[3] && phaseAt(s[0]) === phase).map((s) => s[3]);
  if (!rows.length) return null;
  return Object.fromEntries(keys.map((k, i) => [k, { mean: Math.round(rows.reduce((a, r) => a + (r[i] || 0), 0) / rows.length), max: Math.max(...rows.map((r) => r[i] || 0)) }]));
}

/** The pose counts of a phase (its last bakeStats sample less the one before it) and the bakes held at its end. */
function bakeIn(samples, phase, phaseAt) {
  const idx = samples.map((s, i) => [s, i]).filter(([s]) => s[2] && phaseAt(s[0]) === phase).map(([, i]) => i);
  if (!idx.length) return null;
  const end = samples[idx[idx.length - 1]][2], start = idx[0] > 0 && samples[idx[0] - 1][2] ? samples[idx[0] - 1][2] : samples[idx[0]][2];
  const d = (k) => (end.poses?.[k] ?? 0) - (start.poses?.[k] ?? 0);
  return { baked: d('baked'), notReady: d('notReady'), other: d('other'), clips: end.clips, mb: r2((end.bytes || 0) / 1048576), queued: end.queued };
}
const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, r2(v)]);
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

// ---- the run ------------------------------------------------------------------------------------------------

const rec = { tag: TAG, round: ROUND, prepS: PREP_S, battleS: BATTLE_S, width: W, height: H, dpr: DPR, long: LONG, steps: [] };
const step = (what) => { rec.steps.push([Math.round(performance.now()), what]); console.log(`[ga-perf] ${what}`); };
const capture = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/dev/perf/ga-relay-r13.json'), 'utf8'));
const boards = (capture.spec || capture).players.map((p) => p.units.map((u) => u.chessId)).filter((b) => b.length);
const kits = Array.from({ length: SEATS }, (_, i) => boards[i % boards.length]);
if (BOARD) kits[0] = BOARD.units.map((u) => u.chessId);
let waveFile = WAVE && fs.existsSync(WAVE) ? path.resolve(WAVE) : null;
if (waveFile && (WAVE_MODS || ENEMY_HP !== 1)) {
  const w = JSON.parse(fs.readFileSync(waveFile, 'utf8'));
  const spec = w.spec || w;
  const bySlot = new Map();
  if (WAVE_MODS) for (const s of JSON.parse(fs.readFileSync(WAVE_MODS, 'utf8')).spawns || []) if (s.mods) bySlot.set(s.mods.slot, s.mods);
  for (const s of spec.spawns || []) {
    const base = bySlot.get(s.mods?.slot) || s.mods || {};
    s.mods = { ...base, hpMul: (Number(base.hpMul) || 1) * ENEMY_HP };
  }
  waveFile = path.join(OUT, `${TAG}-wave.json`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(waveFile, JSON.stringify(spec));
  rec.waveMods = { from: WAVE_MODS || null, enemyHp: ENEMY_HP, sample: spec.spawns?.[0]?.mods || null };
}
const boardEnv = {
  ...(BOARD ? { SP_START_BOARDS: JSON.stringify([BOARD.units]), SP_START_LAYERS: JSON.stringify([BOARD.layers]), SP_STAGE: BOARD.map } : {}),
  ...(waveFile ? { SP_FORCE_WAVE: waveFile } : WAVE ? { SP_SAVE_WAVE: path.resolve(WAVE) } : {}),
};
rec.difficulty = DIFFICULTY;
rec.wave = WAVE ? { file: WAVE, forced: !!boardEnv.SP_FORCE_WAVE } : null;
// the alliances the match bans: chosen (the room's `bans` rule, shared/rules.js) among those the board does not use, so
// the draw never takes one of the board's (pool.js drawDisabledBonds fills its count from the chosen first, id order)
let bansRule = null;
if (BOARD) {
  rec.board = BOARD;
  const chess = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/chess.json'), 'utf8'));
  const bondsRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/bonds.json'), 'utf8'));
  const all = bondsRaw.bonds || bondsRaw;
  const ids = Array.isArray(all) ? all.map((b) => b.bondId || b.id) : Object.keys(all);
  const used = new Set(BOARD.units.flatMap((u) => chess[u.chessId]?.bonds || []));
  bansRule = ids.filter((id) => !used.has(id)).slice(0, 12);
  rec.bansRule = bansRule;
  // the outfits: the page's own saved choice (sp.pref.skins, ui/skins.js), which it sends on joining as a player's does
  rec.skinsPref = Object.fromEntries(BOARD.units.filter((u) => u.skin && chess[u.chessId]?.charId).map((u) => [chess[u.chessId].charId, u.skin]));
}
// the local art (data/local-assets.json, from the local extraction, not in git): without it the page draws the 2D
// board and no official effects — a run like that measures another game, so it stops here
if (!fs.existsSync(path.join(ROOT, 'data/local-assets.json'))) throw new Error('no data/local-assets.json in this checkout: copy the local art lists first');
/** --relay: each relay field's enemy count and helpers, as its b.start spec lists them (seen by the light players) */
const relays = new Map();
/** --relay: the enemy kinds of the round's own battles (what a helper's page has seen before the relay) */
const ownKinds = new Set();
/** --relay: the b.next hints one light Doctor got (the relay's models named at the battle-end pause, unitePhase.js) */
const nextHints = [];
let srv = null, browser = null, userDataDir = null, page = null, chromeProc = null;
const players = [];
try {
  srv = await startRealServer({
    // log: the server's log lines (srv.logs, the last 400) — a failed run keeps its match lines (rec.serverLog)
    fast: { timerScale: 1, combatSpeed: 2, startRound: ROUND, kits, autoPlace: true, level: 6, log: true },
    // --relay: the test server's SP_FORCE_RELAY (test/e2e/fastServer.mjs): the prep goes straight to the captured relay,
    // the measured Doctor and the next one helping with their captured boards against its 80 enemies
    env: { SP_LARGE_ROOMS: '1', ...boardEnv, ...(RELAY ? { SP_FORCE_RELAY: path.join(ROOT, 'public/dev/perf/ga-relay-r13.json'), SP_FORCE_RELAY_AFTER: String(RELAY_OWN_S) } : {}) },
  });
  step(`server ${srv.base}`);
  const puppeteer = (await import('puppeteer-core')).default;
  // the throwaway profile: SP_BROWSER_DIR (the crew's Chrome profile folder) when set, else next to the output
  userDataDir = path.join(process.env.SP_BROWSER_DIR || OUT, `.ga-perf-chrome-${process.pid}`);
  // --headed: a window to watch. Its frames are paced by the monitor (vsync) and include presenting to the screen, so
  // a headed run compares only with headed runs; a hidden window is never slowed down (the two backgrounding switches)
  const args = [...gpuArgs(), `--window-size=${W},${H + (HEADED ? 88 : 0)}`,
    ...(HEADED ? ['--window-position=0,0', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] : [])];
  if (HEADED) {
    // puppeteer.launch spawns Chrome with windowsHide on Windows (@puppeteer/browsers launch.js), so its "headed"
    // window never shows there: start Chrome ourselves, shown, and attach through its DevTools port
    fs.mkdirSync(userDataDir, { recursive: true });
    // an app window (no tab strip or toolbar), so the game's area can reach the target size on the screen; the
    // watched window has sound (user, 2026-12-13: "why is there no audio? ... that doesnt sound very realistic");
    // --mute-audio only silences the output, the game's audio work runs either way
    chromeProc = spawn(process.env.CHROME_PATH, [...args.filter((a) => a !== '--mute-audio'), `--user-data-dir=${userDataDir}`, '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', '--app=about:blank'], { stdio: 'ignore', windowsHide: false });
    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { await sleep(200); try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]) || null; } catch {} }
    if (!port) throw new Error('the shown Chrome wrote no DevToolsActivePort in 20 s');
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null, protocolTimeout: 90000 });
  } else {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, userDataDir, args, protocolTimeout: 90000 });
  }
  page = (await browser.pages())[0] || await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warn' && /\[field\]/.test(m.text()))) errors.push(m.text().slice(0, 200)); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  if (!HEADED) await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR });
  else {
    // a shown window draws at the screen's own scale: no emulated size (it left an empty band beside the game); the
    // window is sized so its page area is W×H where the screen has room, and rec.screen records what it really was
    const cw = await page.createCDPSession();
    const { windowId } = await cw.send('Browser.getWindowForTarget');
    const [dw, dh] = await page.evaluate(() => [window.outerWidth - window.innerWidth, window.outerHeight - window.innerHeight]);
    if (MAXIMIZED) await cw.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } }).catch(() => {});
    else {
      await cw.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }).catch(() => {});
      await cw.send('Browser.setWindowBounds', { windowId, bounds: { left: 0, top: 0, width: W + dw, height: H + dh } }).catch(() => {});
    }
    await cw.detach().catch(() => {});
    if (LABEL) await page.evaluateOnNewDocument((l) => { window.__perfLabel = l; }, LABEL);
  }
  await page.bringToFront();   // a background tab gets no animation frames
  if (FX_UNCAPPED) await page.evaluateOnNewDocument(FX_UNFREEZE);
  await page.evaluateOnNewDocument(INJECT);
  await page.evaluateOnNewDocument(TRACE);
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('sp.pref.room.findMates', 'false'); } catch { /* ignore */ }
    try { localStorage.setItem('sp.pref.settings', JSON.stringify({ ...(JSON.parse(localStorage.getItem('sp.pref.settings') || '{}')), officialFx: 'full', quality: 'high' })); } catch { /* ignore */ }
  });
  if (rec.skinsPref && Object.keys(rec.skinsPref).length) {
    // 时装 / outfits (docs/OUTFITS.md, ui/outfits.js: sp.pref.outfits = { outfits: { charId: outfitId } }) — the sandbox
    // link's outfit ids; not the official skins (sp.pref.skins), a different choice
    await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('sp.pref.outfits', JSON.stringify({ outfits: s })); } catch { /* ignore */ } }, rec.skinsPref);
  }
  await seedReleaseRead(page);
  await page.goto(srv.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!globalThis.__SP__ && !!document.querySelector('.title-login input'), { timeout: 30000 });
  await page.type('.title-login input', 'Measured');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.lobby-screen', { timeout: 30000 });
  step('measured player in the lobby');
  const req = (t, f = {}) => page.evaluate((type, fields) => globalThis.__SP__.net.request(type, fields, { timeout: 30000 }).then(() => true), t, f);
  // a Grand Alliance room is created locked (私密) unless public: its 4 letters for the light players' joins
  await req('room.create', { mode: 'coop', capacity: SEATS, password: ROOM_PASSWORD, difficulty: DIFFICULTY });
  if (bansRule) await req('room.setRules', { rules: { bans: bansRule } });
  const code = await page.waitForFunction(() => globalThis.__SP__.store.get().room?.code || null, { timeout: 15000 }).then((h) => h.jsonValue());
  step(`room ${code}`);
  for (let i = 1; i < SEATS; i++) players.push(await lightPlayer(srv.base, `Doctor${i}`, code));
  step(`${players.length} light players joined`);
  await req('room.ready', { ready: true }).catch(() => {});
  await req('room.start', {});
  step('match started');
  // the phases before the round: ended as their deadlines would (the jump to ROUND happens at the first round)
  const state = () => page.evaluate(() => { const p = globalThis.__SP__.store.get().match?.public; return p ? { phase: p.phase, round: p.round } : null; });
  // the measured Doctor's own draft turns (draftMove), sent as its page would
  const draftView = () => page.evaluate(() => { const g = globalThis.__SP__.store.get(); return { pub: g.match?.public || null, me: g.me?.playerId || null }; });
  const tries = draftTries();
  for (const t0 = Date.now(); ;) {
    const s = await state();
    if (s && s.phase === 'PREP' && s.round >= ROUND) break;
    if (Date.now() - t0 > 90000) throw new Error(`no round ${ROUND} prep after 90 s: ${JSON.stringify(s)}`);
    if (s && (s.phase === 'BAND_DRAFT' || s.phase === 'SP_DRAFT')) {
      const { pub, me } = await draftView();
      const mv = draftMove(pub, me, tries(pub));
      if (mv) { await req(mv.t, mv.f).catch(() => {}); continue; }
    } else if (s && s.phase !== 'PREP') await srv.endPhase(code, s.phase).catch(() => {});   // only the phase seen: never the prep that followed it
    await sleep(500);
  }
  step(`round ${ROUND} prep`);
  // what the page shows: one small JPEG at the prep and one in the battle (<tag>-prep.jpg, <tag>-battle.jpg)
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${TAG}-${name}.jpg`), type: 'jpeg', quality: 60 }).catch(() => {});
  await shot('prep');
  // the field view the page mounted: 'engine' (the renderer measured here), 'fallback' (the simplified view) or none yet
  rec.screen = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio }));
  const fieldView = () => page.evaluate(() => { const v = globalThis.__SP_VIEW__; return { kind: v?.kind ?? null, fallbackReason: v?.fallbackReason ?? null, canvases: document.querySelectorAll('canvas').length, visibility: document.visibilityState }; });
  // the 3D board (its own three.js canvas beside the field's): a page without it draws the 2D board, another game
  for (const t0 = Date.now(); Date.now() - t0 < 15000 && (await fieldView()).canvases < 2;) await sleep(250);
  rec.fieldView = await fieldView();
  if (rec.fieldView.canvases < 2) throw new Error(`no 3D board on the page after 15 s (${JSON.stringify(rec.fieldView)}): the local art did not load`);
  if (BOARD) rec.exactBoard = srv.logs.filter((l) => /\[fast\] exact board/.test(l)).slice(-12);
  // record: the prep, the switch and the battle
  const cdp = await page.createCDPSession();
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  await page.evaluate(() => { __m.frames.length = 0; __m.gpu.length = 0; __m.recording = true; });
  const markerAt = await page.evaluate(() => __alignMarker());
  await sleep(PREP_S * 1000);
  step('ready');
  await req('g.ready', { ready: true }).catch(() => {});
  for (const t0 = Date.now(); Date.now() - t0 < 20000;) {
    const s = await state();
    if (s && (s.phase === 'COMBAT' || s.phase === 'UNITE')) break;   // shared/constants.js PHASE (UNITE: the relay round)
    if (s && s.phase === 'PREP' && Date.now() - t0 > 5000) await srv.endPhase(code, 'PREP').catch(() => {});
    await sleep(250);
  }
  step('battle');
  // --inf-hp: the page and every battle worker it has (a parked one is reused for the relay)
  const infHp = async (when) => {
    if (!INF_HP) return;
    const myId = await page.evaluate(() => globalThis.__SP__.store.get().me?.playerId || null);
    const out = [await page.evaluate(INF_HP_PATCH, myId).catch((e) => `page: ${e.message}`)];
    for (const w of page.workers()) out.push(await w.evaluate(INF_HP_PATCH, myId).catch((e) => `worker: ${e.message}`));
    (rec.infHp ||= []).push([when, ...out]);
    step(`infinite HP (${when}): ${out.join(', ')}`);
  };
  await infHp('battle');
  if (FX_UNCAPPED) { rec.fxUncapped = await page.evaluate(FX_LIFT).catch((e) => `page: ${e.message}`); step(`effects: ${rec.fxUncapped}`); }  // the outfits the page holds for its own Doctor: its saved choice and the match's public copy the view draws from
  rec.skinsSeen = await page.evaluate(() => {
    const g = globalThis.__SP__.store.get();
    let saved = null; try { saved = JSON.parse(localStorage.getItem('sp.pref.outfits') || 'null'); } catch { /* ignore */ }
    const mine = (g.match?.public?.players || []).find((p) => p.playerId === g.me?.playerId) || {};
    return { saved, public: mine.outfits || null };
  }).catch((e) => ({ error: e.message }));
  step(`outfits: saved ${JSON.stringify(rec.skinsSeen.saved)}, match ${JSON.stringify(rec.skinsSeen.public)}`);
  if (RELAY) {
    // the own battles run on (the leakers' until their wave has walked through), then the relay: --battle s of it
    let s = null;
    for (const t0 = Date.now(); Date.now() - t0 < RELAY_WAIT_MS; await sleep(250)) {
      s = await state();
      if (s && s.phase !== 'COMBAT') break;
    }
    if (!s || s.phase !== 'UNITE') throw new Error(`no relay after the prep: ${JSON.stringify(s)}`);
    step('relay');
    await infHp('relay');
  }
  await sleep(BATTLE_S * 1000);
  await shot('end');
  if (FX_UNCAPPED) rec.fxPeak = await page.evaluate(() => window.__fxPeak || null).catch(() => null);
  const m = await page.evaluate(() => { __m.recording = false; return { frames: __m.frames, phases: __m.phases, units: __m.units, fetches: __m.fetches, warmCalls: __m.warmCalls, runs: __m.runs, qErr: __m.qErr, qErrMsg: __m.qErrMsg }; });
  if (RELAY) {
    const me = await page.evaluate(() => globalThis.__SP__.store.get().me?.playerId || null);
    rec.relays = [...relays.values()].map((r) => ({ ...r, measuredHelps: r.helpers.includes(me) }));
    rec.nextHints = nextHints;
    step(`b.next hints: ${nextHints.map((h) => `${h.models} models`).join(', ') || 'none'}`);
    for (const r of rec.relays) {
      r.kindsSeenBefore = r.kinds.filter((k) => ownKinds.has(k));
      step(`relay field: ${r.enemies} enemies, helpers ${r.helpers.join(', ')}${r.measuredHelps ? ' (the measured Doctor among them)' : ''}; enemy kinds ${r.kinds.length}, ${r.kindsSeenBefore.length} of them in the own battles`);
    }
  }
  // what the page shows, after the recording (a screenshot inside it would be a long frame of the tool's own)
  await shot(RELAY ? 'relay' : 'battle');
  rec.recorder = { frames: m.frames.length, runs: m.runs, queryErrors: m.qErr, queryError: m.qErrMsg || undefined };
  if (m.frames.length < 2) throw new Error(`the frame recorder saw ${m.frames.length} frames (${m.runs} rAF runs, ${m.qErr} query errors: ${m.qErrMsg})`);
  const { profile } = await cdp.send('Profiler.stop');
  await sleep(300);
  const gpu = await page.evaluate(() => __m.gpu);
  const slowGl = await page.evaluate(() => window.__slowGl || []);
  const view = await page.evaluate(() => { try { const v = globalThis.__SP_VIEW__?.raw?.stats?.(); return v ? { units: v.units, officialFx: v.officialFx, spineGpu: v.spineGpu && { units: v.spineGpu.units, draws: v.spineGpu.draws } } : null; } catch { return null; } });
  step('recorded');
  await cdp.detach().catch(() => {});

  // ---- per frame: its phase (the store's phase at the frame's start), attribution of the long ones ----
  const frames = attribute(profile, m.frames, gpu, markerAt);
  const phaseAt = (t) => { let p = 'other'; for (const [pt, ph, rd] of m.phases) { if (pt > t) break; p = ph ? `${ph}${rd != null ? ` r${rd}` : ''}` : 'lobby'; } return p; };
  const byPhase = new Map();
  for (const f of frames) {
    f.phase = phaseAt(f.t0);
    if (!byPhase.has(f.phase)) byPhase.set(f.phase, []);
    byPhase.get(f.phase).push(f);
  }
  const t00 = frames.length ? frames[0].t0 : 0;
  rec.phases = m.phases.map(([t, ph, rd]) => [Math.round(t - t00), ph, rd]);
  rec.summary = [...byPhase].map(([phase, list]) => {
    const d = list.map((f) => f.delta), js = list.map((f) => f.js), g = list.filter((f) => f.gpu != null).map((f) => f.gpu);
    return {
      phase, frames: list.length, secs: r2(d.reduce((a, b) => a + b, 0) / 1000), fps: r2(list.length / Math.max(0.001, d.reduce((a, b) => a + b, 0) / 1000)),
      frameP50: r2(pct(d, 0.5)), frameP95: r2(pct(d, 0.95)), frameP99: r2(pct(d, 0.99)), worst: r2(Math.max(0, ...d)),
      jsMean: r2(js.reduce((a, b) => a + b, 0) / Math.max(1, js.length)), jsP95: r2(pct(js, 0.95)),
      gpuMean: r2(g.reduce((a, b) => a + b, 0) / Math.max(1, g.length)),
      over25: d.filter((x) => x >= 25).length, over50: d.filter((x) => x >= 50).length, over100: d.filter((x) => x >= 100).length,
      unitsMax: Math.max(0, ...(m.units || []).filter(([t]) => phaseAt(t) === phase).map(([, n]) => n)),
      // the mean ms a frame each stage took (inside the animation frame, and between frames), over the phase's frames
      stages: stageMeans(list),
      // the units' poses in the phase (render/spinebake.js bakeStats: from a bake / its clip not baked yet / blend etc.)
      // and the bakes held at its end
      bake: bakeIn(m.units || [], phase, phaseAt),
      fx: fxIn(m.units || [], phase, phaseAt),
    };
  });
  rec.long = frames.filter((f) => f.delta >= LONG).map((f) => ({
    t: Math.round(f.t0 - t00), phase: f.phase, delta: r2(f.delta), js: r2(f.js), gpu: f.gpu == null ? null : r2(f.gpu),
    inRaf: top(f.inRaf, 10), between: top(f.between, 6), fnIn: top(f.fnIn, 6), fnBetween: top(f.fnBetween, 4),
  }));
  rec.slowGl = slowGl.map((x) => ({ ...x, t: Math.round(x.t - t00) }));
  rec.fetches = (m.fetches || []).map(([t, ms, url, bytes]) => ({ t: Math.round(t - t00), ms, url, bytes }));
  rec.warmCalls = (m.warmCalls || []).map(([t, n, keys]) => ({ t: Math.round(t - t00), n, keys }));
  // the warm-up's models held and work pending, once a second (app.js stats().warm)
  rec.warmSamples = (m.units || []).filter((s) => s[4]).map((s) => [Math.round(s[0] - t00), s[4].models, s[4].pending]);
  // the units drawn, once a second (operators and enemies): when a battle fills and when it empties
  rec.unitsTimeline = (m.units || []).map((s) => [Math.round((s[0] - t00) / 100) / 10, s[1]]);
  rec.view = view;
  rec.errors = errors.slice(0, 10);
  for (const s of rec.summary) console.log(`[ga-perf] ${s.phase.padEnd(16)} ${String(s.frames).padStart(5)} frames  ${String(s.fps).padStart(6)} fps  frame p50/p95/p99 ${s.frameP50}/${s.frameP95}/${s.frameP99} worst ${s.worst} ms  JS ${s.jsMean} (p95 ${s.jsP95})  GPU ${s.gpuMean}  ≥25/50/100 ms: ${s.over25}/${s.over50}/${s.over100}  units ≤ ${s.unitsMax}`);
  for (const s of rec.summary) {
    console.log(`[ga-perf]   ${s.phase} stages in the frame: ${s.stages.inRaf.map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (s.fx) console.log(`[ga-perf]   ${s.phase} effects (mean/most a frame): ${Object.entries(s.fx).map(([k, v]) => `${k} ${v.mean}/${v.max}`).join(', ')}`);
    if (s.bake) console.log(`[ga-perf]   ${s.phase} poses: baked ${s.bake.baked}, clip not baked yet ${s.bake.notReady}, exact by design ${s.bake.other}; bakes ${s.bake.clips} clips ${s.bake.mb} MB, ${s.bake.queued} queued`);
  }
  console.log(`[ga-perf] slow GL calls: ${rec.slowGl.length}, ${r2(rec.slowGl.reduce((a, x) => a + x.ms, 0))} ms; page errors: ${errors.length}`);
} catch (e) {
  rec.error = String(e && e.stack || e).slice(0, 600);
  // what a failed run saw: the page's phases, the light Doctors' battles, the server's match lines
  if (page) rec.phases = await page.evaluate(() => globalThis.__m?.phases || null).catch(() => null);
  if (srv) rec.serverLog = srv.logs.filter((l) => /match|unite|联防|relay|reject|leak|settle|error/i.test(l)).slice(-60).map((l) => l.slice(0, 240));
  console.error('[ga-perf] failed:', rec.error);
} finally {
  for (const p of players) p.close();
  if (browser) await browser.close().catch(() => {});
  if (chromeProc && chromeProc.exitCode == null) {
    await Promise.race([new Promise((r) => chromeProc.once('exit', r)), sleep(5000)]);
    if (chromeProc.exitCode == null) chromeProc.kill();
    await sleep(500);
  }
  if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  if (srv) await srv.stop().catch(() => {});
  let txt = JSON.stringify(rec);
  if (txt.length > OUT_MAX) { delete rec.long; delete rec.slowGl; rec.trimmed = true; txt = JSON.stringify(rec); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), txt);
  console.log(`[ga-perf] wrote ${path.join(OUT, `${TAG}.json`)}`);
  clearTimeout(killer);
  process.exit(rec.error ? 1 : 0);
}
