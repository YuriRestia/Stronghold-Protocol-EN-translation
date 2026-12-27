// public/dev/clip-viewer.js — dev page: Spine clips of one model, each in its own labelled cell, so a clip can be judged
// on its own (the Steam Knight slice's review: which official clip goes where; the user, 2026-11-28: "add the controls
// to the clip viewer, and let me select other enemies and clips as well").
// Query: ?id=<model id, default enemy_1533_stmkgt> &clips=<name,name,…> (default: all) &cols=<n> &speed=<x> &scale=<x>
//        &time=<s> (paused at that clip time in every cell) &label=0 (no labels and no control bar: clean frames)
// Controls (the bar): the model (any enemy, operator or summon with a model), the clips shown, play / pause (Space),
// a scrub slider, one frame back / on (← / →, Shift: 0.1 s), the speed, and the view: wheel to zoom at the pointer,
// drag to pan, double-click or "Reset view" for the whole grid. One clock drives every cell; a cell loops its own clip,
// and shows its clip time and frame (at 30 fps: Spine clips are timed in seconds, the frame is time × 30).
// Puppeteer hook: window.__clips = { ready, error, names, seek(t), time() }

import { ensurePixi } from '../js/render/app/pixi.js';
import { assets } from '../js/assets.js';
import { genUrl } from '../js/gen.js';

const FPS = 30;
const q = new URLSearchParams(location.search);
const api = { ready: false, error: null, names: [], seek: () => {}, time: () => 0 };
window.__clips = api;
const $ = (id) => document.getElementById(id);
const clean = q.get('label') === '0';
if (clean) { $('bar').style.display = 'none'; $('field').style.top = '0'; }
// the view starts under the bar, however many lines it wraps to
else {
  const fit = () => { $('field').style.top = `${$('bar').offsetHeight}px`; $('clipsPanel').style.top = `${$('bar').offsetHeight + 8}px`; };
  fit();
  new ResizeObserver(fit).observe($('bar'));
}

/** Go to the same page with these query changes (a null value drops the key). */
const go = (changes) => {
  const n = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(changes)) { if (v == null || v === '') n.delete(k); else n.set(k, v); }
  location.search = n.toString();
};

(async () => {
  try {
    const P = await ensurePixi();
    await assets.ready?.();
    await assets.local?.();
    const id = q.get('id') || 'enemy_1533_stmkgt';

    // ---- the model picker: every manifest id with a model, enemies first, as "English name · id" (the user, 2026-11-28:
    // "can the enemy name be … the actual thing name along with the internal code name? so it's easier to find things").
    // Names: the English game data (data/i18n/en.json: enemies and summons by id, operators through their chess piece)
    const m = assets.manifest || {};
    const enName = new Map();
    try {
      const [en, chess] = await Promise.all(['/data/i18n/en.json', '/data/chess.json'].map((u) => fetch(genUrl(u)).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
      const f = en?.files || {};
      for (const k of ['enemies', 'tokens']) for (const [eid, rec] of Object.entries(f[k] || {})) if (rec?.name) enName.set(eid, rec.name);
      for (const [cid, rec] of Object.entries(chess || {})) {   // (data/chess.json: pieces by chess id, each with its charId)
        const charId = rec?.charId, nm = f.chess?.[cid]?.name;
        if (charId && nm && !enName.has(charId)) enName.set(charId, nm);
      }
    } catch { /* ids only */ }
    const label = (k) => (enName.has(k) ? `${enName.get(k)} · ${k}` : k);
    const ids = [...Object.keys(m.enemies || {}), ...Object.keys(m.chars || {}), ...Object.keys(m.tokens || {})].filter((k) => { try { return !!assets.spineEntry(k, { back: false }); } catch { return false; } });
    $('models').append(...ids.map((k) => Object.assign(document.createElement('option'), { value: label(k) })));
    $('model').value = label(id);
    document.title = `${label(id)} · clip viewer`;
    // (the id is the last word: "OpFor: Mirror · enemy_9011_acrefr" or a bare id typed in)
    $('model').addEventListener('change', () => { const v = $('model').value.trim().split(/\s*·\s*/).pop(); if (v && v !== id) go({ id: v, clips: null, time: null }); });

    const entry = assets.spineEntry(id, { back: false });
    if (!entry) throw new Error(`no model for ${id}`);
    const data = await assets.spine.acquire(entry);
    const host = $('field');
    const app = new P.Application({ resizeTo: host, backgroundColor: 0x1a201e, antialias: true });
    host.appendChild(app.view);
    const all = (data.animations || []).map((a) => a.name).filter((n) => !/(^|_)Default$/.test(n));   // (the empty set-up poses)
    const want = (q.get('clips') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const names = want.length ? want.filter((n) => all.includes(n)) : all;
    api.names = names;

    // ---- the clip picker
    const list = $('clipList');
    for (const n of all) {
      const dur = data.findAnimation(n)?.duration ?? 0;
      const l = document.createElement('label');
      l.innerHTML = '<input type="checkbox" /><span></span>';
      l.firstChild.checked = names.includes(n);
      l.firstChild.dataset.clip = n;
      l.lastChild.textContent = `${n}  (${dur.toFixed(2)} s)`;
      list.append(l);
    }
    const boxes = () => [...list.querySelectorAll('input')];
    $('clipsBtn').onclick = () => $('clipsPanel').classList.toggle('open');
    $('all').onclick = () => boxes().forEach((b) => { b.checked = true; });
    $('none').onclick = () => boxes().forEach((b) => { b.checked = false; });
    $('apply').onclick = () => {
      const pick = boxes().filter((b) => b.checked).map((b) => b.dataset.clip);
      go({ clips: pick.length && pick.length < all.length ? pick.join(',') : null, time: null });
    };

    // ---- the cells, in one world container the view zooms and pans
    const world = new P.Container();
    app.stage.addChild(world);
    const cols = Math.max(1, Number(q.get('cols')) || Math.min(names.length, Math.ceil(Math.sqrt(names.length * 16 / 9))));
    const rows = Math.max(1, Math.ceil(names.length / cols));
    const cells = [];
    for (const name of names) {
      const sp = new P.spine.Spine(data);
      sp.autoUpdate = false;
      sp.state.setAnimation(0, name, true);
      const box = new P.Graphics();
      const dur = data.findAnimation(name)?.duration ?? 0;
      const txt = new P.Text(`${name}  ${dur.toFixed(2)} s`, { fill: 0xe8f0ec, fontFamily: 'Bender, sans-serif', fontSize: 16 });
      const at = new P.Text('', { fill: 0xffd76a, fontFamily: 'Bender, sans-serif', fontSize: 14 });
      if (clean) { txt.visible = false; at.visible = false; }
      world.addChild(box, sp, txt, at);
      cells.push({ sp, box, txt, at, dur, name });
    }
    const layout = () => {
      const W = app.renderer.width, H = app.renderer.height, cw = W / cols, ch = H / rows;
      const s = (Number(q.get('scale')) || 1) * Math.min(cw, ch) / 900;
      cells.forEach((c, i) => {
        const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
        c.sp.position.set(x + cw / 2, y + ch * 0.86);
        c.sp.scale.set(s);
        c.box.clear().lineStyle(1, 0x3a4742).drawRect(x + 1, y + 1, cw - 2, ch - 2);
        const fs = Math.max(12, Math.min(22, Math.round(ch / 16)));
        c.txt.style.fontSize = fs; c.txt.position.set(x + 8, y + 6);
        c.at.style.fontSize = Math.max(11, Math.round(fs * 0.85)); c.at.position.set(x + 8, y + 10 + fs);
      });
    };
    layout();
    window.addEventListener('resize', layout);
    app.renderer.on?.('resize', layout);

    // ---- one clock for every cell (each loops its own clip)
    const longest = Math.max(0.001, ...cells.map((c) => c.dur));
    let t = q.get('time') != null ? Math.max(0, Number(q.get('time')) || 0) : 0;
    let playing = q.get('time') == null;
    let speed = Number(q.get('speed')) > 0 ? Number(q.get('speed')) : 1;
    const sel = $('speed');
    if (![...sel.options].some((o) => Number(o.value) === speed)) sel.append(new Option(String(speed)));
    sel.value = String(speed);
    sel.onchange = () => { speed = Number(sel.value) || 1; };
    const scrub = $('scrub');
    scrub.max = String(longest);
    const fr = (s) => Math.round(s * FPS);
    const draw = () => {
      for (const c of cells) {
        const ct = c.dur > 0 ? (playing ? t % c.dur : Math.min(t, c.dur)) : 0;
        const tr = c.sp.state.tracks[0];
        // (a looping track at exactly its length shows frame 0: the last frame is drawn a hair before it)
        if (tr) tr.trackTime = Math.min(ct, Math.max(0, c.dur - 1e-4));
        c.sp.update(0);
        c.at.text = `${ct.toFixed(3)} s · frame ${fr(ct)} / ${fr(c.dur)}`;
      }
      const shown = playing ? t % longest : Math.min(t, longest);
      scrub.value = String(shown);
      $('now').textContent = `${shown.toFixed(3)} s · frame ${fr(shown)}`;
      $('play').textContent = playing ? '❚❚' : '▶︎';
    };
    const pause = () => { if (playing) { t %= longest; playing = false; } };
    const seek = (v) => { pause(); t = Math.max(0, Math.min(longest, v)); draw(); };
    api.seek = seek;
    api.time = () => t;
    $('play').onclick = () => { if (playing) pause(); else { playing = true; } draw(); };
    $('back').onclick = () => seek(t - 1 / FPS);
    $('fwd').onclick = () => seek(t + 1 / FPS);
    scrub.oninput = () => seek(Number(scrub.value));
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); seek(t - (e.shiftKey ? 0.1 : 1 / FPS)); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); seek(t + (e.shiftKey ? 0.1 : 1 / FPS)); }
    });
    app.ticker.add(() => { if (playing) t += app.ticker.deltaMS / 1000 * speed; draw(); });

    // ---- zoom at the pointer and pan
    const view = app.view;
    const resetView = () => { world.scale.set(1); world.position.set(0, 0); };
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      const k = Math.exp(-e.deltaY * 0.0015), s = Math.max(0.2, Math.min(12, world.scale.x * k)), r = s / world.scale.x;
      world.position.set(e.offsetX - (e.offsetX - world.position.x) * r, e.offsetY - (e.offsetY - world.position.y) * r);
      world.scale.set(s);
    }, { passive: false });
    let drag = null;
    view.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: world.position.x, oy: world.position.y }; view.setPointerCapture(e.pointerId); });
    view.addEventListener('pointermove', (e) => { if (drag) world.position.set(drag.ox + e.clientX - drag.x, drag.oy + e.clientY - drag.y); });
    view.addEventListener('pointerup', () => { drag = null; });
    view.addEventListener('dblclick', resetView);
    $('reset').onclick = resetView;

    draw();
    api.ready = true;
  } catch (err) {
    api.error = String(err && err.message || err);
    document.body.append(Object.assign(document.createElement('pre'), { textContent: api.error, style: 'color:#f88; position: fixed; top: 50px; left: 10px' }));
  }
})();
