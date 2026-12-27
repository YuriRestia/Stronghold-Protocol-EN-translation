// public/dev/sandbox-steamknight-music.js — the Steam Knight music panel (flow v2 A2, the user's mock-up of 2026-11-28,
// "ok that panel is good"), a floating panel opened from a button on the Steam Knight panel: the track he fights to, its
// beat drop to the millisecond (typed, nudged, dragged on two waveform strips, ← / →), saved per track in the link as
// `&sk-drop-<key>=<s>`, each track's default (the analysis, or the user's own in this browser), a playhead, two listen
// buttons and a readout of how the entrance lines the drop up with his touchdown. sandbox.js reads `key()` and `drop()`.

import { steamKnightTrack } from '../js/audio.js';

/** Music picks: [value, label] (audio.js STEAM_KNIGHT_BGM). */
export const BGM_START = 'J';   // the user's pick, 2026-11-25
const BGM = Object.freeze([['J', 'J · 14-10 mid-battle scene "fightback", straight to its loud part (default)'], ['I', 'I · the same with its intro'], ['C', 'C · 14-10 battle'],
  ['K', 'K · 14-10 story "frontline"'], ['L', 'L · 14-10 story "batmeeting"'], ['M', 'M · 14-10 story "newhope01"'],
  ['A', 'A · Chapter 13 battle 1, Victoria'], ['B', 'B · Chapter 13 battle 2, Victoria'],
  ['D', 'D · Hortus de Escapismo'], ['E', 'E · Zwillingstürme im Herbst'], ['F', 'F · Museum event'], ['G', 'G · Crisis Contract'], ['H', 'H · Near Light, Blood Knight'],
  ['N', 'N · Centuries (your song)'],
  ['2', 'his own second-phase theme'], ['1', 'his own first-phase theme'], ['3', 'Alistair'], ['0', "off: the round's own music"]]);

/**
 * Each track's measured beat drop: [seconds on the track as it plays (intro, then the loop), how it was found, the next
 * candidates]. Measured by Dev 89 on 2026-11-28 from the files (mono 8 kHz, dB RMS per 50 ms, the intro then the loop as
 * the game plays them, a loop time 0.02 s earlier for the crossfade): the biggest rise of the 3 s after a point over the
 * 3 s before it, from 5 s in and only out of music already playing (above −40 dB), its onset to 10 ms; the candidates are
 * the next two such rises at least 8 s away. A loudness rise, not an ear's pick: the panel's buttons try the others.
 * A track not listed falls back to the intro's end, or 0:00 when it has no intro.
 */
const DROPS = Object.freeze({
  // Dev 65, 2026-11-28: the intro hands over to the loop here and the level rises 6 dB (m_bat_stmkgt_02_intro.mp3 is
  // 27.183 s); Dev 89's measure finds the same rise at 0:27.190 (+4.1 dB over 3 s)
  2: [27.183, 'where the intro hands over to the loop (+6 dB)', [46.82, 38.78]],
  1: [12.98, 'the biggest rise, +4.6 dB (−29 → −24 dB)', [24.0, 43.2]],
  3: [24.25, 'a rise of +8.8 dB (−31 → −22 dB); the same rise at 0:06.09 is the quiet opening coming in', [6.09, 42.97]],
  A: [15.75, 'the biggest rise, +7.3 dB (−25 → −17 dB)', [91.82, 33.93]],
  B: [140.69, 'the biggest rise, +7.0 dB (−29 → −22 dB)', [150.17, 13.45]],
  C: [66.6, 'the biggest rise, +10.7 dB (−29 → −18 dB)', [107.11, 41.11]],
  D: [38.375, 'where the intro hands over to the loop, +21.2 dB (−37 → −16 dB)', [137.58, 66.78]],
  E: [24.23, 'the biggest rise, +7.6 dB (−24 → −17 dB)', [145.04, 65.28]],
  F: [134.07, 'the biggest rise, only +3.1 dB (−18 → −15 dB): this track has no clear drop', [14.286, 146.79]],
  G: [104.75, 'the biggest rise, +9.2 dB (−22 → −12 dB)', [24.64, 8.99]],
  H: [194.04, 'the biggest rise, +8.2 dB (−25 → −17 dB)', [40.78, 129.39]],
  I: [32.78, 'the biggest rise, +12.8 dB (−33 → −20 dB), in the intro', [18.9, 52.01]],
  J: [0, 'the track start: it is loud all through (no rise above +1.8 dB), so it comes in on his touchdown', [16.24]],
  K: [5.64, 'the biggest rise, +11.9 dB (−31 → −19 dB)', [77.25, 88.48]],
  L: [121.09, 'the biggest rise, +7.2 dB (−23 → −16 dB)', [32.29, 15.88]],
  M: [35.13, 'the biggest rise, +6.0 dB (−29 → −23 dB)', [7.69, 56.57]],
  N: [164.63, 'the biggest rise, +29.4 dB (−39 → −10 dB), just after the intro\'s quiet end', [125.54, 326.2]],
});

/** The user's own default drop per track (this browser): { [key]: s }. */
const DEFAULTS_KEY = 'sp.dev.sandbox.skDrops';
const STEP = 0.05;    // the waveform's step (s)
const ZOOM = 4;       // the zoomed strip: this many s on each side of the drop
const fmt = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(3).padStart(6, '0')}`; };
const parse = (v) => { v = String(v).trim(); const m = v.match(/^(\d+):(\d+(?:\.\d+)?)$/); const n = m ? +m[1] * 60 + +m[2] : v === '' ? NaN : Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
const round3 = (s) => Math.round(s * 1000) / 1000;

/**
 * The loudness of a track as it plays (the intro, then one pass of the loop from the intro's end less the crossfade):
 * dB RMS per STEP, decoded here from the files (an OfflineAudioContext: no sound, no unlock). Cached per key.
 */
const waves = new Map();
function waveOf(key) {
  if (waves.has(key)) return waves.get(key);
  const track = steamKnightTrack(`steamKnight:${key}`);
  const p = !track ? Promise.resolve(null) : (async () => {
    const ctx = new OfflineAudioContext(1, 1, 22050);
    const dec = async (url) => (url ? ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()) : null);
    const [intro, loop] = await Promise.all([dec(track.intro), dec(track.loop)]);
    if (!loop) return null;
    const xf = intro ? Math.min(track.xfade ?? 1, intro.duration / 2) : 0;
    const loopAt = intro ? intro.duration - xf : 0;
    const len = loopAt + loop.duration;
    const n = Math.ceil(len / STEP);
    const db = new Float32Array(n);
    const sum = (buf, off, t0, t1) => {
      const sr = buf.sampleRate, a = Math.max(0, Math.floor((t0 - off) * sr)), b = Math.min(buf.length, Math.floor((t1 - off) * sr));
      let s = 0, k = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = a; i < b; i++) { s += d[i] * d[i]; k++; } }
      return [s, k];
    };
    for (let i = 0; i < n; i++) {
      const t0 = i * STEP, t1 = t0 + STEP;
      let s = 0, k = 0;
      for (const [buf, off] of [[intro, 0], [loop, loopAt]]) { if (buf) { const [a, b] = sum(buf, off, t0, t1); s += a; k += b; } }
      db[i] = k ? 10 * Math.log10(s / k + 1e-12) : -120;
    }
    const sorted = [...db].sort((a, b) => a - b);
    return { db, len, seam: intro ? intro.duration : null, lo: sorted[Math.floor(n * 0.05)], hi: sorted[n - 1] };
  })().catch(() => null);
  waves.set(key, p);
  return p;
}

/**
 * Put the music button into `host` and the music panel on the page. `opts`: { audio (the audio manager), speed() (the
 * sandbox's battle speed), float(el, grip, key) (sandbox.js floatPanel), mount (an element: the block goes in there, no
 * window or opener of its own; Dev 87's tuning panel, which calls shown() when it comes on screen),
 * touchdownIn() (battle s from the entrance to his touchdown with the panel's values, or null), onPick (a new track),
 * onChange (anything to save) }. Returns { key(), drop(), refresh(), reset(), write(p, on) }.
 */
export function mountSteamKnightMusic(host, q, opts = {}) {
  const mk = (tag, props = {}, kids = []) => {
    const el = document.createElement(tag);
    Object.assign(el, props);
    for (const k of kids) el.append(k);
    return el;
  };
  // (the user, 2026-11-28: "the music panel should be a button on the current panel which opens up its own panel"): the
  // Steam Knight panel keeps one button naming the pick; the block itself is a floating panel of its own, like the setup
  // panel and the battle bar (sandbox.js floatPanel via opts.float: drag its head, resize its corner, double-click to reset)
  const box = mk('div', { className: 'sk-music' });
  box.style.cssText = 'display:grid;gap:6px';
  const close = mk('button', { type: 'button', textContent: 'Close' });
  const head = mk('div', { className: 'sb-head sb-grip', title: 'Drag to move' }, [
    mk('span', { className: 'sb-grip__dots', textContent: '⠿', ariaHidden: 'true' }), mk('h1', { textContent: 'Steam Knight music' }), close]);
  const win = mk('section', { className: 'sb brackets', id: 'sk-music-win', ariaLabel: 'Steam Knight music', hidden: true }, [mk('div', { className: 'sb-body' }, [head, box])]);
  win.style.cssText = 'position:fixed;left:330px;width:640px;z-index:8';
  const opener = mk('button', { type: 'button', id: 'sk-music-open' });
  opener.style.cssText = 'width:100%;text-align:left';
  // `opts.mount` (Dev 87, the tuning panel; the user, 2026-11-29: "music beat drop already have its own panel, why not give it
  // its own place in the tuning panel as well"): the block goes into that element, no window and no opener of its own; it
  // counts as open while that element is on screen. Without it, its own window as before
  const mount = opts.mount || null;
  if (mount) mount.append(box);
  else {
    document.body.append(win);
    opts.float?.(win, head, 'skMusic');
    host.append(mk('div', { className: 'sb-check' }, [opener]));
  }
  const closed = () => (mount ? !mount.isConnected || mount.offsetParent === null : win.hidden);
  const setOpen = (on) => { win.hidden = !on; opener.setAttribute('aria-expanded', String(on)); if (on) load(); };
  opener.addEventListener('click', (ev) => { ev.preventDefault(); setOpen(win.hidden); });
  close.addEventListener('click', (ev) => { ev.preventDefault(); setOpen(false); });
  const music = mk('select', { id: 'sk-bgm' }, BGM.map(([v, label]) => mk('option', { value: v, textContent: label })));
  music.value = BGM.some(([v]) => v === q.get('sk-bgm')) ? q.get('sk-bgm') : BGM_START;
  // each track's default: the user's own when they made one (the user, 2026-11-28: "the default drop should also be
  // adjustable by me, in case your analysis sucks"; kept in this browser, DEFAULTS_KEY), else the analysis (DROPS)
  const mine = (() => { try { const o = JSON.parse(localStorage.getItem(DEFAULTS_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
  const saveMine = () => { try { localStorage.setItem(DEFAULTS_KEY, JSON.stringify(mine)); } catch { /* private mode */ } };
  // the drop of each track the user moved off its default (from the link); a track not in here is at its default
  const own = new Map();
  for (const [v] of BGM) { const n = parse(q.get(`sk-drop-${v}`) ?? ''); if (n !== null) own.set(v, round3(n)); }
  const info = new Map();   // key → its wave (once loaded)
  const measured = (v) => DROPS[v]?.[0] ?? info.get(v)?.seam ?? 0;
  const hasMine = (v) => Number.isFinite(mine[v]);
  const deflt = (v) => (hasMine(v) ? mine[v] : measured(v));
  const dropOf = (v) => (own.has(v) ? own.get(v) : deflt(v));

  const tIn = mk('input', { className: 'sb-num', id: 'sk-drop', value: '' });
  tIn.style.cssText = 'width:7.5em;font-variant-numeric:tabular-nums;text-align:right';
  const nudges = [-1, -0.1, -0.01, 0.01, 0.1, 1].map((d) => {
    const b = mk('button', { type: 'button', textContent: `${d > 0 ? '+' : '−'}${Math.abs(d)}${Math.abs(d) === 1 ? ' s' : ''}` });
    b.addEventListener('click', (ev) => { ev.preventDefault(); set(dropOf(music.value) + d); });
    return b;
  });
  const back = mk('button', { type: 'button', textContent: '↺ default', title: "back to this track's default drop" });
  back.addEventListener('click', (ev) => { ev.preventDefault(); own.delete(music.value); show(); opts.onChange?.(); });
  // the user's own default: this drop from now on (this browser), or back to the analysis
  const makeDefault = mk('button', { type: 'button', textContent: '★ Make this the default', title: "this drop becomes this track's default in this browser (the link no longer needs it)" });
  makeDefault.addEventListener('click', (ev) => { ev.preventDefault(); const v = music.value; mine[v] = dropOf(v); saveMine(); own.delete(v); show(); opts.onChange?.(); });
  const toAnalysis = mk('button', { type: 'button', title: "forget your default for this track: the analysis' drop again" });
  toAnalysis.addEventListener('click', (ev) => { ev.preventDefault(); const v = music.value; delete mine[v]; saveMine(); show(); opts.onChange?.(); });
  const meas = mk('div', { className: 'sb-hint' });
  // the next measured rises of the track (DROPS): one click puts the drop there, to try by ear
  const cands = mk('div', { id: 'sk-drop-cands' });
  cands.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px';
  const strip = (h, id) => {
    const el = mk('div', { id, tabIndex: 0 });
    el.style.cssText = `position:relative;height:${h}px;background:#121815;border:1px solid #26302b;cursor:crosshair;touch-action:none`;
    const c = mk('canvas');
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    el.append(c);
    return el;
  };
  const all = strip(46, 'sk-drop-all'), zoom = strip(70, 'sk-drop-zoom');
  const hear = mk('button', { type: 'button', textContent: `▶ Hear the drop (from ${ZOOM} s before)` });
  const entrance = mk('button', { type: 'button', textContent: '▶ Hear the entrance (silence, then the music, a click on his touchdown)' });
  const stop = mk('button', { type: 'button', textContent: '■ Stop' });
  const listenHint = mk('span', { className: 'sb-hint' });
  const readout = mk('div', { className: 'sb-hint', id: 'sk-music-readout' });
  readout.style.cssText = 'padding:0.4em 0.6em;border-left:3px solid #c8a04a;white-space:pre-line;font-variant-numeric:tabular-nums';
  const row = (kids) => { const r = mk('div', {}, kids); r.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap'; return r; };
  const dropRow = row([mk('label', {}, ['Beat drop at ', tIn]), ...nudges, back]);
  const defaultRow = row([makeDefault, toAnalysis]);
  box.append(
    mk('label', { className: 'sb-check' }, ['Music while he is on the field ', music]),
    dropRow, defaultRow, meas, cands, all,
    mk('div', { className: 'sb-hint', textContent: `Whole track: click or drag to move the drop. Below: ${ZOOM} s on each side of it, ticks every 0.1 s, drag to slide it. ← / → after clicking a strip: 0.01 s (Shift 0.1 s, Alt 1 s).` }),
    zoom, row([hear, entrance, stop, listenHint]), readout,
  );
  // the strips follow the panel's size (its resize corner)
  new ResizeObserver(() => { if (!closed()) show(); }).observe(box);

  const set = (s) => {
    const w = info.get(music.value);
    const v = round3(Math.min(w ? w.len : Infinity, Math.max(0, s)));
    if (Math.abs(v - deflt(music.value)) < 0.0005) own.delete(music.value); else own.set(music.value, v);
    show();
    opts.onChange?.();
  };

  function paint(el, t0, t1, ticks) {
    const c = el.querySelector('canvas'), r = el.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    c.width = r.width * dpr; c.height = r.height * dpr;
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    const W = r.width, H = r.height, x = (t) => (t - t0) / (t1 - t0) * W;
    const w = info.get(music.value);
    g.font = '10px system-ui';
    if (!w) { g.fillStyle = '#7f8c85'; g.fillText(music.value === '0' ? 'no track' : 'loading the waveform…', 6, H / 2 + 3); return; }
    g.fillStyle = '#3a8f74';
    const lvl = (v) => Math.max(0.04, Math.min(1, (v - w.lo) / (w.hi - w.lo || 1)));
    const i0 = Math.max(0, Math.floor(t0 / STEP)), i1 = Math.min(w.db.length, Math.ceil(t1 / STEP));
    const bw = Math.max(1, W / ((t1 - t0) / STEP) - (ticks ? 1 : 0));
    for (let i = i0; i < i1; i++) { const h = lvl(w.db[i]) * (H - 8); g.fillRect(x(i * STEP), (H - h) / 2, bw, h); }
    if (ticks) {
      g.fillStyle = '#7f8c85';
      for (let k = Math.ceil(t0 * 10); k <= t1 * 10; k++) {
        const t = k / 10, whole = k % 10 === 0;
        g.fillRect(x(t), 0, 1, whole ? 10 : 5);
        if (whole && t >= 0) g.fillText(fmt(t).replace('.000', ''), x(t) + 3, 9);
      }
    }
    if (w.seam != null) { g.fillStyle = '#c8a04a88'; g.fillRect(x(w.seam), 0, 1, H); }   // the intro / loop seam
    const d = dropOf(music.value);
    g.fillStyle = '#e06a4a'; g.fillRect(x(d) - 1, 0, 2, H);
    g.font = '11px system-ui'; g.fillText('drop', Math.min(W - 30, x(d) + 4), H - 4);
    // the playhead: where the music is now (white, with a dimmed played part on the whole-track strip)
    if (playAt != null && playAt >= t0 && playAt <= t1) {
      if (!ticks) { g.fillStyle = '#ffffff1f'; g.fillRect(0, 0, x(playAt), H); }
      g.fillStyle = '#ffffff'; g.fillRect(x(playAt) - 1, 0, 2, H);
    }
  }

  // ---- the playhead: the audio manager's own clock (audio.bgmPosition), each frame while the panel is open
  let playAt = null;   // s on the track, or null (this track is not playing)
  const nowEl = mk('div', { id: 'sk-music-now' });
  nowEl.style.cssText = 'font-variant-numeric:tabular-nums;font-size:13px;color:#e8efe9;min-height:1.4em';
  let raf = 0;
  const frame = () => {
    raf = 0;
    if (closed()) return;
    const p = opts.audio?.bgmPosition?.();
    const mine = p && music.value !== '0' && p.key === `steamKnight:${music.value}`;
    const next = mine && p.t >= 0 ? p.t : null;
    const d = dropOf(music.value);
    nowEl.textContent = !mine ? (p ? 'Now playing: another track (the round\'s music)' : 'Not playing')
      : p.t < 0 ? `▶ silence: the music comes in after ${(-p.t).toFixed(2)} s (drop in ${(d - p.t).toFixed(2)} s)`
        : `▶ ${fmt(p.t)}${p.t < d ? ` · the drop in ${(d - p.t).toFixed(2)} s` : ` · ${(p.t - d).toFixed(2)} s past the drop`}`;
    if (next !== playAt) { playAt = next; paintStrips(); }
    raf = requestAnimationFrame(frame);
  };
  const run = () => { if (!raf && !closed()) raf = requestAnimationFrame(frame); };
  readout.before(nowEl);
  const paintStrips = () => {
    const w = info.get(music.value), d = dropOf(music.value);
    paint(all, 0, w ? w.len : 1, false);
    paint(zoom, d - ZOOM, d + ZOOM, true);
  };

  const T = () => { const t = opts.touchdownIn?.(); return Number.isFinite(t) ? t : null; };
  function updateReadout() {
    const v = music.value;
    if (v === '0') { readout.textContent = "Off: the round's own music plays; his entrance is not timed."; return; }
    const t = T(), d = dropOf(v);
    if (t == null) { readout.textContent = 'Entrance timing: loading the sim…'; return; }
    const sp = Number(opts.speed?.()) || 1;
    const line = (s) => {
      const real = t / s, wait = real - d;
      const mark = s === sp ? ' (now)' : '';
      return wait >= 0 ? `${s}×${mark}: the airstrike starts in silence; the music comes in after ${wait.toFixed(2)} s from 0:00`
        : `${s}×${mark}: the music starts with the airstrike, ${fmt(-wait)} into the track`;
    };
    readout.textContent = [
      `Entrance: airstrike ${(t - 0.4).toFixed(2)} s + 0.40 s to his touchdown = ${t.toFixed(2)} s of battle time; touchdown on ${fmt(d)}`,
      ...[0.1, 1, 2, 4].map(line),
      'A speed change during the airstrike re-times the music once, with a short fade; his later leaps leave it alone.',
    ].join('\n');
  }

  function show() {
    const v = music.value, off = v === '0';
    const name = BGM.find(([k]) => k === v)?.[1] ?? v;
    opener.textContent = `♪ Music: ${name}${off ? '' : ` · drop ${fmt(dropOf(v))}`} ${closed() ? '▸' : '▾'}`;
    opener.title = 'Opens the music panel: the track, its beat drop, the listen buttons';
    for (const el of [dropRow, all, zoom, hear, entrance, stop]) el.style.opacity = off ? '0.4' : '';
    for (const el of [tIn, ...nudges, back, hear, entrance, stop]) el.disabled = off;
    const d = dropOf(v);
    if (document.activeElement !== tIn) tIn.value = fmt(d);
    const m = DROPS[v];
    const w = info.get(v);
    const analysis = m ? `the analysis: ${fmt(m[0])}, ${m[1]}` : w ? `not measured: ${w.seam != null ? `the intro's end, ${fmt(w.seam)}` : 'the track start, 0:00'}` : 'not measured';
    const meant = hasMine(v) ? `Default: yours, ${fmt(mine[v])} (${analysis}).` : `Default: ${analysis}.`;
    makeDefault.disabled = off || Math.abs(dropOf(v) - deflt(v)) < 0.0005;
    toAnalysis.hidden = off || !hasMine(v);
    toAnalysis.textContent = `Back to the analysis (${fmt(measured(v))})`;
    defaultRow.style.opacity = off ? '0.4' : '';
    const alts = off ? [] : m?.[2] ?? [];
    if (cands.dataset.key !== v) {
      cands.dataset.key = v;
      cands.replaceChildren(...(alts.length ? [mk('span', { className: 'sb-hint', textContent: 'Other rises:' }), ...[...(m ? [m[0]] : []), ...alts].map((t, i) => {
        const b = mk('button', { type: 'button', textContent: `${i === 0 ? '★ ' : ''}${fmt(t)}`, title: i === 0 ? 'the measured pick' : 'put the drop here' });
        b.addEventListener('click', (ev) => { ev.preventDefault(); set(t); });
        return b;
      })] : []));
    }
    meas.textContent = off ? '' : `${meant} ${own.has(v) ? `Moved to ${fmt(d)}: saved in the link (&sk-drop-${v}=${d}).` : `A drop you move is saved in the link (&sk-drop-${v}=…).`}`;
    paintStrips();
    updateReadout();
    run();
  }

  function load() {
    const v = music.value;
    show();
    // decoded ahead and kept by the audio manager (armBgm, once it has its context), so a listen or his entrance starts
    // on time: the 6-minute Centuries took about 2 s to decode, cut off the first press's run-up
    opts.audio?.armBgm?.(v !== '0' ? `steamKnight:${v}` : null);
    if (v === '0' || info.has(v)) return;
    waveOf(v).then((w) => { if (w) info.set(v, w); if (music.value === v) show(); });
  }

  tIn.addEventListener('change', () => { const n = parse(tIn.value); if (n !== null) set(n); else tIn.value = fmt(dropOf(music.value)); });
  tIn.addEventListener('blur', () => { tIn.value = fmt(dropOf(music.value)); });
  for (const el of [all, zoom]) {
    const isAll = el === all;
    let dragging = false, base = 0, x0 = 0;
    const at = (ev) => { const r = el.getBoundingClientRect(), k = (ev.clientX - r.left) / r.width; return k * (info.get(music.value)?.len ?? 0); };
    el.addEventListener('pointerdown', (ev) => {
      if (music.value === '0') return;
      dragging = true; el.setPointerCapture(ev.pointerId); el.focus();
      if (isAll) set(at(ev)); else { base = dropOf(music.value); x0 = ev.clientX; }
    });
    el.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      if (isAll) set(at(ev)); else { const r = el.getBoundingClientRect(); set(base - (ev.clientX - x0) / r.width * ZOOM * 2); }
    });
    el.addEventListener('pointerup', () => { dragging = false; });
    el.addEventListener('keydown', (ev) => {
      const d = ev.altKey ? 1 : ev.shiftKey ? 0.1 : 0.01;
      if (ev.key === 'ArrowLeft') { set(dropOf(music.value) - d); ev.preventDefault(); }
      if (ev.key === 'ArrowRight') { set(dropOf(music.value) + d); ev.preventDefault(); }
    });
  }
  addEventListener('resize', show);

  // the listen buttons: through the game's audio manager (its BGM volume); the screen's own track comes back after
  let stopTimer = 0;
  const listen = (inS, click, tail) => {
    const a = opts.audio;
    clearTimeout(stopTimer);
    const ok = a?.playBgmTimed?.(`steamKnight:${music.value}`, { dropAt: dropOf(music.value), inS, fade: 0.3, click, remember: false });
    if (!ok) { listenHint.textContent = a?.ctx ? 'The music is muted (settings) or the track is missing.' : 'Click anywhere on the page once first (the browser needs a gesture for sound).'; return; }
    listenHint.textContent = '';
    stopTimer = setTimeout(() => a.stopTimedBgm({ fade: 0.6 }), (inS + tail) * 1000);
  };
  hear.addEventListener('click', (ev) => { ev.preventDefault(); listen(ZOOM, false, ZOOM); });
  entrance.addEventListener('click', (ev) => {
    ev.preventDefault();
    const t = T();
    if (t == null) { listenHint.textContent = 'The sim is still loading.'; return; }
    listen(t / (Number(opts.speed?.()) || 1), true, 6);
  });
  stop.addEventListener('click', (ev) => { ev.preventDefault(); clearTimeout(stopTimer); opts.audio?.stopTimedBgm?.({ fade: 0.3 }); });
  music.addEventListener('change', () => { load(); opts.onPick?.(); });
  load();

  return {
    /** The audio manager's BGM key of the picked music (audio.js STEAM_KNIGHT_BGM), or null: the round's own. */
    key: () => (music.value !== '0' ? `steamKnight:${music.value}` : null),
    /** The picked track's beat drop (s on the track as it plays). */
    drop: () => dropOf(music.value),
    /** The readout again (the panel's airstrike values or the speed changed). */
    refresh: updateReadout,
    /** The select, for the panel's change listeners. */
    el: music,
    reset() { music.value = BGM_START; own.clear(); load(); },
    /** A mounted block came on screen (opts.mount): its waves and playhead start, as its own window's opening does. */
    shown() { load(); show(); run(); },
    write(p, on) {
      if (on && music.value !== BGM_START) p.set('sk-bgm', music.value); else p.delete('sk-bgm');
      for (const [v] of BGM) { if (on && own.has(v)) p.set(`sk-drop-${v}`, String(own.get(v))); else p.delete(`sk-drop-${v}`); }
    },
  };
}
