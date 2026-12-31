// public/js/render/steamKnightGauge.js — the Steam Knight's steam pressure dial and Pile Driver pips beside his HP bar
// (combat flow v2, crew-docs/steam-knight-flow-v2.md §F: the user, 2026-11-28, picked "F6 + body cue").
//
// Fed by the sim's `fx 'steamKnight'` events (render/steamKnightFx.js passes them on; the contract is in
// steam-knight-flow-v2-build.md):
//   gauge { v, pips, early, reward? }  v = the steam gauge 0–1, pips = the Pile Driver charge 0–4, early = v ≥ 50 % (he can
//                                      be called), reward = the next leap is the reward leap (without it: v ≥ REWARD_AT)
//   vent  { full, left? }              take-off of a leap: the gauge vents down to `left` (the steam carried over to the
//                                      next cycle; 0 without it), the needle dropping with a burst of steam
// The zones follow the leap rules the user picked (E5 + E2 + E6): steam blue below 50 % (he stays), amber 50–89 % (a
// Victorian in danger or a breach can call him), red from 90 % (the next leap is the reward leap, R3 + R5; the user,
// 2026-11-28: "full reward is given from 90% ... the extra 10% can just go to the next cycle"). An arc fills up to the
// needle, each sector in its own colour.
//
// Nothing is drawn until his first `gauge` event. `&sk-gaugeMock=1` (dev sandbox) feeds a demo cycle through the same path
// until the sim sends real ones (the first real event ends the demo). Every number here is a look, not a rule.

import { fxAtlas } from './textures.js';

/** The demo feed, steam as fuel (the user's model of 2026-11-28): fills from 0 to TOP over FILL s with a pip every
 *  FILL / 4, holds for HOLD s, burns down to 0 over BURN s, then vents at empty. FILL / HOLD / BURN are the sandbox's
 *  `&sk-gaugeMockFill=` / `&sk-gaugeMockHold=` / `&sk-gaugeMockBurn=` (s) when given; the defaults leave his Boost room
 *  to play in order (the user, 2026-11-28: "you seriously need to slow the dial down", the 10 s fill rushed it). */
const DEMO = (() => {
  let q = null;
  try { q = new URLSearchParams(globalThis.location?.search || ''); } catch { /* no page */ }
  const sec = (k, d) => { const n = Number(q?.get(k)); return n > 0 ? n : d; };
  return Object.freeze({ fill: sec('sk-gaugeMockFill', 40), hold: sec('sk-gaugeMockHold', 8), burn: sec('sk-gaugeMockBurn', 20), top: 0.95 });
})();
/** The dial's sweep (rad, screen angles, 0 = right, clockwise): from lower left round over the top to lower right. */
const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5;
/** Where the reward zone starts when the sim sends no `reward` flag (the user, 2026-11-28: reward from 90 %). */
export const REWARD_AT = 0.9;
/** [from, to, dim colour, fill colour]: steam blue < 50 %, amber 50–89 %, red from 90 %. The arc fills up to the needle,
 *  each sector in its own colour (the user, 2026-11-28: "fill arc, with steam blue, but the 3 sectors have their own
 *  colors"). */
const ZONES = Object.freeze([[0, 0.5, '#2c3a42', 0x6fa6c4], [0.5, REWARD_AT, '#4a3a1c', 0xffb43a], [REWARD_AT, 1, '#4a1a12', 0xff4a2a]]);
/** The arc's radius and width as a share of the dial (the face texture's 43 and 12 of 128 px). */
const ARC_R = 43 / 128, ARC_W = 12 / 128;
/** The overdrive thermometer's radius and width as a share of the dial (just outside the brass rim, 62 of 128 px) and its
 *  sweep (a quarter). Looks, not rules. */
const OD_R = 70 / 128, OD_W = 9 / 128, OD_SPAN = Math.PI / 2;
/** The needle's follow (1/s: an exponential ease toward the gauge) and the vent's drop to 0 (s). */
const FOLLOW = 7, VENT_DROP = 0.35;
const MAX_PUFFS = 24;

// read once as the module loads: the sandbox rewrites the page's query from its panel later (sandbox.js replaceState),
// which drops this flag before his HUD is built
const MOCK = (() => {
  try { return new URLSearchParams(globalThis.location?.search || '').get('sk-gaugeMock') === '1'; } catch { return false; }
})();
export const gaugeMockOn = () => MOCK;

/** The zone a gauge value is in: 0 blue, 1 amber (≥ 50 %), 2 red (the reward: `reward`, else ≥ REWARD_AT). */
export const gaugeZone = (v, reward) => ((reward ?? v >= REWARD_AT - 1e-6) ? 2 : v >= 0.5 ? 1 : 0);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * The gauge state a view keeps (on the view, not the widget, so a HUD rebuild keeps it): the last `gauge` event's values
 * plus a count of vents. Pure: steamKnightFx.js calls it with each event.
 * @param {any} st the view's state (or null)
 * @param {{ kind: string, v?: number, pips?: number, early?: boolean, reward?: boolean, full?: boolean, left?: number }} d the sim event
 * @param {boolean} [demo] fed by the mock demo (once a real event came, the demo is ignored)
 */
export function gaugeEvent(st, d, demo = false) {
  const s = st || { v: 0, pips: 0, early: false, reward: false, vents: 0, fullVent: false, real: false, seen: false };
  if (!demo && d.kind === 'gauge') s.real = true;
  else if (demo && s.real) return s;
  if (demo || d.kind === 'gauge') s.seen = true;
  if (d.kind === 'gauge') {
    const v = Number(d.v);
    if (Number.isFinite(v)) s.v = clamp01(v);
    const p = Number(d.pips);
    if (Number.isFinite(p)) s.pips = Math.max(0, Math.min(4, Math.round(p)));
    s.early = d.early != null ? !!d.early : s.v >= 0.5;
    s.reward = gaugeZone(s.v, d.reward != null ? !!d.reward : undefined) === 2;
  } else if (d.kind === 'vent') {
    const left = Number(d.left);
    s.v = Number.isFinite(left) ? clamp01(left) : 0;
    s.early = s.v >= 0.5; s.reward = false; s.vents++; s.fullVent = !!d.full;
    if (d.why === 'overdrive') s.od = null;   // the overdrive is over: its held pressure goes
  } else if (d.kind === 'overdrive') {
    // { dur, paused? }: its start (dur = all of it), then again with what is left on each Pile Driver pause / resume.
    // The thermometer's full length is the start's `dur`; the widget runs `left` down while it is not paused.
    const dur = Math.max(0, Number(d.dur) || 0), od = s.od;
    const fresh = !od || od.left <= 0 || (!d.paused && !od.paused);
    s.od = { total: fresh ? dur : Math.max(od.total, dur), left: dur, paused: !!d.paused };
  }
  return s;
}

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const arc = (g, C, r, a, b, w, col) => { g.beginPath(); g.arc(C, C, r, A0 + SWEEP * a, A0 + SWEEP * b); g.lineWidth = w; g.strokeStyle = col; g.stroke(); };

let _tex = null;
/** The textures, drawn once: the dial face (128 px: brass rim, dark face, dim zones, ticks), the needle, the pip. */
function textures(P) {
  if (_tex) return _tex;
  const c = canvas(128, 128), g = c.getContext('2d'), C = 64;
  const rim = g.createLinearGradient(0, 0, 128, 128);
  rim.addColorStop(0, '#f1d58a'); rim.addColorStop(0.45, '#b8913f'); rim.addColorStop(1, '#5e4519');
  g.beginPath(); g.arc(C, C, 62, 0, Math.PI * 2); g.fillStyle = rim; g.fill();
  g.beginPath(); g.arc(C, C, 62, 0, Math.PI * 2); g.lineWidth = 3; g.strokeStyle = '#000'; g.stroke();
  for (let i = 0; i < 8; i++) {   // rivets on the rim
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    g.beginPath(); g.arc(C + Math.cos(a) * 57, C + Math.sin(a) * 57, 2.2, 0, Math.PI * 2); g.fillStyle = '#5a4116'; g.fill();
  }
  const face = g.createRadialGradient(C - 10, C - 14, 6, C, C, 54);
  face.addColorStop(0, '#3a3128'); face.addColorStop(1, '#14100c');
  g.beginPath(); g.arc(C, C, 52, 0, Math.PI * 2); g.fillStyle = face; g.fill();
  for (const [a, b, dim] of ZONES) arc(g, C, 43, a, b, 12, dim);
  for (let i = 0; i <= 10; i++) {   // ticks: every 10 %, long at 0 / 50 / 100
    const a = A0 + SWEEP * (i / 10), long = i % 5 === 0, r0 = long ? 27 : 32;
    g.beginPath(); g.moveTo(C + Math.cos(a) * r0, C + Math.sin(a) * r0); g.lineTo(C + Math.cos(a) * 37, C + Math.sin(a) * 37);
    g.lineWidth = long ? 4 : 2; g.strokeStyle = '#e9dcc0'; g.stroke();
  }
  // the needle: pivot at x 10 (the hub), points right
  const n = canvas(64, 12), ng = n.getContext('2d');
  ng.beginPath(); ng.moveTo(2, 6); ng.lineTo(10, 2); ng.lineTo(62, 6); ng.lineTo(10, 10); ng.closePath();
  ng.fillStyle = '#f3ead6'; ng.fill(); ng.lineWidth = 1.5; ng.strokeStyle = '#000'; ng.stroke();
  ng.beginPath(); ng.arc(10, 6, 5, 0, Math.PI * 2); ng.fillStyle = '#c9a24c'; ng.fill(); ng.strokeStyle = '#000'; ng.stroke();
  // a Pile Driver pip: a rounded cartridge (white, tinted) in a dark brass-edged slot
  const pc = canvas(32, 16), pg = pc.getContext('2d');
  pg.fillStyle = '#ffffff'; pg.beginPath(); pg.roundRect(1, 1, 30, 14, 4); pg.fill();
  const pe = canvas(32, 16), peg = pe.getContext('2d');
  peg.fillStyle = '#1d1a16'; peg.beginPath(); peg.roundRect(1, 1, 30, 14, 4); peg.fill();
  peg.lineWidth = 2; peg.strokeStyle = '#8a6a2c'; peg.stroke();
  _tex = { face: P.Texture.from(c), needle: P.Texture.from(n), pip: P.Texture.from(pc), pipBack: P.Texture.from(pe) };
  return _tex;
}

/**
 * Build the gauge into the unit's HUD container `hud`; returns { update(dt, t, o), destroy() } (null without a DOM).
 * Nothing shows until the view's gauge state has seen an event.
 */
export function steamKnightGauge(P, hud) {
  if (typeof document === 'undefined') return null;
  const T = textures(P), atlas = fxAtlas();
  const root = new P.Container();
  root.visible = false;
  hud.addChild(root);
  const steam = new P.Container();
  const glow = new P.Sprite(atlas.tex.glow);
  glow.anchor.set(0.5); glow.blendMode = P.BLEND_MODES.ADD;
  const dial = new P.Sprite(T.face);
  dial.anchor.set(0.5);
  // the fill arc (redrawn only when the needle or the dial's size moves) and a soft additive copy of it as its glow
  const fillGlow = new P.Graphics(), fill = new P.Graphics();
  fillGlow.blendMode = P.BLEND_MODES.ADD;
  let drawn = '';
  const drawFill = (dx, dy, d, v) => {
    const key = `${dx.toFixed(1)},${dy.toFixed(1)},${d.toFixed(1)},${v.toFixed(3)}`;
    if (key === drawn) return;
    drawn = key;
    fill.clear(); fillGlow.clear();
    const r = d * ARC_R, w = d * ARC_W;
    for (const [a, b, , col] of ZONES) {
      const e = Math.min(b, v);
      if (e <= a) continue;
      const s0 = A0 + SWEEP * a, s1 = A0 + SWEEP * e;
      for (const [g, lw, al] of [[fill, w, 1], [fillGlow, w * 2.2, 0.35]]) {
        g.lineStyle({ width: lw, color: col, alpha: al });
        g.moveTo(dx + Math.cos(s0) * r, dy + Math.sin(s0) * r);
        g.arc(dx, dy, r, s0, s1);
      }
    }
  };
  // The overdrive thermometer (the user, 2026-11-29: a quarter arc on the dial's top right, "more like a
  // thermometer look", with the dial's red glow): a curved glass tube from the top round to a bulb on the right, with
  // three brass ticks; red liquid fills it from the bulb and sinks back into the bulb as the overdrive runs out (held
  // while a Pile Driver pauses it). The tube is there whenever the dial is, empty outside an overdrive.
  const odTrack = new P.Graphics(), odGlow = new P.Graphics(), odRing = new P.Graphics(), odShine = new P.Graphics();
  odGlow.blendMode = P.BLEND_MODES.ADD;
  const ROUND = P.LINE_CAP?.ROUND ?? 'round';
  let odDrawn = '', trackDrawn = '';
  const OD_S0 = -Math.PI / 2, OD_E = OD_S0 + OD_SPAN, LIQUID = 0xff3a22;
  const at = (dx, dy, r, a) => [dx + Math.cos(a) * r, dy + Math.sin(a) * r];
  const drawTrack = (dx, dy, d) => {
    const key = `${dx.toFixed(1)},${dy.toFixed(1)},${d.toFixed(1)}`;
    if (key === trackDrawn) return;
    trackDrawn = key;
    odTrack.clear(); odShine.clear();
    const r = d * OD_R, w = d * OD_W, br = w * 1.05, [bx, by] = at(dx, dy, r, OD_E);
    // the tube in the dial's own style (the user, 2026-11-29: "the tube keeps the brass outline", "i want the style to
    // match the dial"): the rim's black edge and brass, the face's dark inside the liquid runs in (round ends)
    for (const [lw, col] of [[w + 4, 0x000000], [w + 2.5, 0xb8913f], [w * 0.7, 0x14100c]]) {
      odTrack.lineStyle({ width: lw, color: col, alpha: 1, cap: ROUND });
      odTrack.moveTo(...at(dx, dy, r, OD_S0));
      odTrack.arc(dx, dy, r, OD_S0, OD_E);
    }
    // the bulb at its right end, the same way
    odTrack.lineStyle(0);
    for (const [rr, col] of [[br + 2, 0x000000], [br + 1.25, 0xb8913f], [br * 0.72, 0x14100c]]) { odTrack.beginFill(col); odTrack.drawCircle(bx, by, rr); odTrack.endFill(); }
    // three brass ticks on the outside of the tube, at a quarter, a half and three quarters
    for (let i = 1; i <= 3; i++) {
      const a = OD_E - OD_SPAN * (i / 4), [x0, y0] = at(dx, dy, r + w * 0.75, a), [x1, y1] = at(dx, dy, r + w * 1.35, a);
      odTrack.lineStyle({ width: Math.max(1, w * 0.28), color: 0xc9a24c, alpha: 1 });
      odTrack.moveTo(x0, y0); odTrack.lineTo(x1, y1);
    }
    // the brass's light edge, as the rim's lit side (#f1d58a): along the tube's outer side and on the bulb's top left
    odShine.lineStyle({ width: Math.max(1, w * 0.18), color: 0xf1d58a, alpha: 0.8, cap: ROUND });
    odShine.moveTo(...at(dx, dy, r + w * 0.5, OD_S0 + 0.08));
    odShine.arc(dx, dy, r + w * 0.5, OD_S0 + 0.08, OD_E - 0.4);
    odShine.lineStyle({ width: Math.max(1, w * 0.18), color: 0xf1d58a, alpha: 0.8 });
    odShine.moveTo(...at(bx, by, br + 0.6, Math.PI * 1.05));
    odShine.arc(bx, by, br + 0.6, Math.PI * 1.05, Math.PI * 1.45);
  };
  const drawRing = (dx, dy, d, k) => {
    drawTrack(dx, dy, d);
    const key = `${dx.toFixed(1)},${dy.toFixed(1)},${d.toFixed(1)},${k.toFixed(3)}`;
    if (key === odDrawn) return;
    odDrawn = key;
    odRing.clear(); odGlow.clear();
    if (!(k > 0)) return;
    const r = d * OD_R, w = d * OD_W, br = w * 1.05, [bx, by] = at(dx, dy, r, OD_E), s1 = OD_E - OD_SPAN * k;
    // the liquid: the bulb full, the column up the tube from it (anticlockwise toward the top)
    odRing.lineStyle(0); odRing.beginFill(LIQUID); odRing.drawCircle(bx, by, br * 0.6); odRing.endFill();
    for (const [g, lw, al] of [[odRing, w * 0.5, 1], [odGlow, w * 2, 0.4]]) {
      g.lineStyle({ width: lw, color: LIQUID, alpha: al, cap: ROUND });
      g.moveTo(...at(dx, dy, r, OD_E));
      g.arc(dx, dy, r, OD_E, s1, true);
    }
  };
  const needle = new P.Sprite(T.needle);
  needle.anchor.set(10 / 64, 0.5);
  root.addChild(glow, odTrack, odGlow, odRing, odShine, dial, fillGlow, fill, needle, steam);
  const pips = [];
  for (let i = 0; i < 4; i++) {
    const back = new P.Sprite(T.pipBack), fill = new P.Sprite(T.pip);
    for (const s of [back, fill]) { s.anchor.set(0, 0.5); root.addChild(s); }
    pips.push({ back, fill, pop: 0, was: false });
  }
  const pipGlow = new P.Sprite(atlas.tex.glow);
  pipGlow.anchor.set(0.5); pipGlow.tint = 0xffd36a; pipGlow.blendMode = P.BLEND_MODES.ADD;
  root.addChild(pipGlow);
  const puffs = [];
  let shown = 0, vents = -1, drop = 0, dropFrom = 0, demo = null, demoClock = 0, lastZone = 0, flash = 0, odRef = null, odLeft = 0;

  const puff = (x, y, s) => {
    if (puffs.length >= MAX_PUFFS) puffs.shift().sp.destroy();
    const sp = new P.Sprite(atlas.tex.smoke);
    sp.anchor.set(0.5); sp.tint = 0xf4f6f8;
    steam.addChild(sp);
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, v0 = (1 + Math.random()) * s;
    puffs.push({ sp, x, y, age: 0, life: 0.5 + Math.random() * 0.3, vx: Math.cos(a) * v0, vy: Math.sin(a) * v0, size: 0.32 * s });
  };

  /** The demo feed (sk-gaugeMock=1): the events the sim will send, on a fixed cycle — fills to DEMO.top, holds there
   *  (the reward zone), burns down to 0, then vents at empty (`left` 0, as the sim does since steam is fuel). */
  const step5 = (v) => Math.round(v * 20) / 20;   // in 5 % steps, as the sim sends them
  const demoStep = (dt) => {
    const { fill, hold, burn, top } = DEMO, cyc = fill + hold + burn;
    demoClock += dt;
    if (demoClock >= cyc) { demoClock -= cyc; return { kind: 'vent', full: false, left: 0 }; }
    const t = demoClock, pips = Math.min(4, Math.floor(Math.min(1, t / fill) * 4 + 1e-6));
    if (t < fill) return { kind: 'gauge', v: step5(top * (t / fill)), pips };
    if (t < fill + hold) return { kind: 'gauge', v: step5(top), pips };
    return { kind: 'gauge', v: step5(top * (1 - (t - fill - hold) / burn)), pips };
  };

  return {
    /**
     * o: { show, x0, bw, cy, bh, g, feed(d) } — the HP bar's left end, width, centre line and height, the view's gauge state
     * and how the demo feeds it (units.js _updateHud).
     */
    update(dt, t, o) {
      let g = o.g;
      if (MOCK && !(g && g.real) && o.feed) {
        const d = demoStep(dt);
        if (!demo || d.kind === 'vent' || d.kind !== demo.kind || d.v !== demo.v || d.pips !== demo.pips) { g = o.feed(d); demo = d; }
      }
      const on = !!o.show && !!(g && g.seen);
      root.visible = on;
      if (!on) return;
      // the needle eases toward the gauge; a vent drops it to what is left (the carry-over) over VENT_DROP with a burst of
      // steam out of the dial
      if (g.vents !== vents) {
        if (vents >= 0) { drop = VENT_DROP; dropFrom = shown; flash = 1; }
        vents = g.vents;
      }
      if (drop > 0) {
        drop = Math.max(0, drop - dt);
        const k = drop / VENT_DROP;
        shown = g.v + (dropFrom - g.v) * k * k;
      } else shown += (g.v - shown) * (1 - Math.exp(-FOLLOW * dt));
      const zone = drop > 0 ? gaugeZone(g.v, false) : g.reward ? 2 : gaugeZone(g.v, false);
      // (the reward zone is the red arc alone: its glow and pulse are the overdrive's now)
      if (zone > lastZone && zone < 2) flash = 1;
      lastZone = zone;
      flash = Math.max(0, flash - dt * 2.5);
      // the overdrive: `left` from its last event, run down here while it is not paused
      if (g.od !== odRef) { odRef = g.od; odLeft = g.od ? g.od.left : 0; }
      if (g.od && !g.od.paused) odLeft = Math.max(0, odLeft - dt);
      const full = !!g.od && odLeft > 0;
      // the dial: right of the HP bar, its centre on the bar's line
      const d = Math.max(36, o.bw * 0.56), r = d / 2;
      const dx = o.x0 + o.bw + r + 2, dy = o.cy + o.bh * 0.6;
      dial.position.set(dx, dy); dial.width = dial.height = d;
      drawFill(dx, dy, d, shown);
      drawRing(dx, dy, d, full && g.od.total > 0 ? clamp01(odLeft / g.od.total) : 0);
      fillGlow.alpha = full ? 0.7 + 0.3 * Math.sin(t * 9) : 0.6 + 0.4 * flash;
      const shake = full ? Math.sin(t * 70) * 0.05 : 0;
      needle.position.set(dx, dy); needle.rotation = A0 + SWEEP * shown + shake;
      needle.scale.set((r * 0.86) / (64 - 10), (r * 0.4) / 12);
      glow.visible = full || flash > 0;
      if (glow.visible) {
        glow.tint = full ? ZONES[2][3] : ZONES[zone][3];
        glow.position.set(dx, dy); glow.scale.set((d * 2.4) / 128);
        glow.alpha = full ? 0.45 + 0.35 * Math.sin(t * 8) : 0.6 * flash;
      }
      if (drop > VENT_DROP * 0.3) for (let i = 0; i < 2; i++) puff(dx, dy - r * 0.8, d);
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.age += dt;
        const k = p.age / p.life;
        if (k >= 1) { p.sp.destroy(); puffs.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.sp.position.set(p.x, p.y);
        p.sp.width = p.sp.height = p.size * (0.6 + 1.8 * k);
        p.sp.alpha = 0.85 * (1 - k) * Math.min(1, k * 8);
      }
      // the pips: cartridges under the HP bar, where an operator's SP bar sits; a new one pops in, all four glow
      const gap = 3, ph = Math.max(6, o.bh * 1.1), pw = (o.bw - gap * 3) / 4, py = o.cy + o.bh / 2 + ph / 2 + 2;
      pips.forEach((p, i) => {
        const px = o.x0 + i * (pw + gap), lit2 = i < g.pips;
        if (lit2 && !p.was) p.pop = 1;
        p.was = lit2;
        p.pop = Math.max(0, p.pop - dt * 4);
        p.back.position.set(px - 1, py); p.back.width = pw + 2; p.back.height = ph + 2;
        const grow = 1 + 0.35 * p.pop;
        p.fill.position.set(px - (pw * (grow - 1)) / 2, py); p.fill.width = pw * grow; p.fill.height = ph * grow;
        p.fill.visible = lit2;
        p.fill.tint = g.pips >= 4 ? 0xffe08a : 0xf0c15a;
      });
      pipGlow.visible = g.pips >= 4;
      if (pipGlow.visible) { pipGlow.position.set(o.x0 + o.bw, py); pipGlow.scale.set((ph * 6) / 128); pipGlow.alpha = 0.5 + 0.35 * Math.sin(t * 6); }
    },
    destroy() { for (const p of puffs) p.sp.destroy(); puffs.length = 0; root.destroy({ children: true }); },
  };
}
