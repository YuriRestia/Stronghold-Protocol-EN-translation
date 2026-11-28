// public/js/render/steamKnightGauge.js — MOCK-UP (dev sandbox only, `&sk-gaugeMock=1`): the Steam Knight's steam
// pressure dial and Pile Driver pips beside his HP bar, and the body cue (steam from his vents growing with the gauge).
// The user, 2026-11-28, picked "F6 + body cue" for combat flow v2 (crew-docs/steam-knight-flow-v2.md §F): "I want to see
// what you'll make". Nothing in the sim feeds it yet: with the flag the gauge and the pips run a fixed demo cycle; without
// it nothing is drawn. The zones follow the leap rules the user picked (E5 + E2 + E6): below 50 % he stays, from 50 % a
// Victorian in danger or a breach can call him, full = the reward leap (R3 + R5).

import { fxAtlas } from './textures.js';

/** The demo cycle (s): the gauge fills over FILL, holds full for HOLD; a pip every PIP s, all four held for PIP_HOLD. */
const DEMO = Object.freeze({ fill: 11, hold: 3, pip: 2, pipHold: 2 });
/** The dial's sweep (rad, screen angles, 0 = right, clockwise): from lower left round over the top to lower right. */
const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5;
const ZONES = Object.freeze([[0, 0.5, '#6d7378'], [0.5, 0.9, '#d9a13a'], [0.9, 1, '#e0442c']]);
const MAX_PUFFS = 48;

// read once as the module loads: the sandbox rewrites the page's query from its panel later (sandbox.js replaceState),
// which drops this flag before his HUD is built
const MOCK = (() => {
  try { return new URLSearchParams(globalThis.location?.search || '').get('sk-gaugeMock') === '1'; } catch { return false; }
})();
export const gaugeMockOn = () => MOCK;

let _dialTex = null;
/** The dial face (brass rim, dark face, the three zones, ticks), drawn once: 128 px. */
function dialTexture(P) {
  if (_dialTex) return _dialTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), C = 64;
  // brass rim
  const rim = g.createLinearGradient(0, 0, 128, 128);
  rim.addColorStop(0, '#f1d58a'); rim.addColorStop(0.45, '#b8913f'); rim.addColorStop(1, '#5e4519');
  g.beginPath(); g.arc(C, C, 62, 0, Math.PI * 2); g.fillStyle = rim; g.fill();
  g.beginPath(); g.arc(C, C, 62, 0, Math.PI * 2); g.lineWidth = 3; g.strokeStyle = '#000'; g.stroke();
  // face
  const face = g.createRadialGradient(C - 10, C - 14, 6, C, C, 54);
  face.addColorStop(0, '#3a3128'); face.addColorStop(1, '#14100c');
  g.beginPath(); g.arc(C, C, 52, 0, Math.PI * 2); g.fillStyle = face; g.fill();
  // zones
  for (const [a, b, col] of ZONES) {
    g.beginPath(); g.arc(C, C, 43, A0 + SWEEP * a, A0 + SWEEP * b); g.lineWidth = 12; g.strokeStyle = col; g.stroke();
  }
  // ticks: every 10 %, long at 0 / 50 / 100
  for (let i = 0; i <= 10; i++) {
    const a = A0 + SWEEP * (i / 10), long = i % 5 === 0, r0 = long ? 28 : 33;
    g.beginPath(); g.moveTo(C + Math.cos(a) * r0, C + Math.sin(a) * r0); g.lineTo(C + Math.cos(a) * 37, C + Math.sin(a) * 37);
    g.lineWidth = long ? 4 : 2; g.strokeStyle = '#e9dcc0'; g.stroke();
  }
  _dialTex = P.Texture.from(c);
  return _dialTex;
}

let _needleTex = null;
function needleTexture(P) {
  if (_needleTex) return _needleTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 12;
  const g = c.getContext('2d');
  // pivot at x 10 (the hub); points right
  g.beginPath(); g.moveTo(2, 6); g.lineTo(10, 2); g.lineTo(62, 6); g.lineTo(10, 10); g.closePath();
  g.fillStyle = '#f3ead6'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#000'; g.stroke();
  g.beginPath(); g.arc(10, 6, 5, 0, Math.PI * 2); g.fillStyle = '#c9a24c'; g.fill(); g.strokeStyle = '#000'; g.stroke();
  _needleTex = P.Texture.from(c);
  return _needleTex;
}

/** Build the mock gauge into the unit's HUD container `hud`; returns { update(dt, t, o), destroy() } or null when off. */
export function steamKnightGauge(P, hud) {
  if (!gaugeMockOn() || typeof document === 'undefined') return null;
  const root = new P.Container();
  hud.addChild(root);
  const atlas = fxAtlas();
  // the puffs under the dial (the body cue)
  const steam = new P.Container();
  root.addChild(steam);
  const glow = new P.Sprite(atlas.tex.glow);
  glow.anchor.set(0.5); glow.tint = 0xff4a2a; glow.blendMode = P.BLEND_MODES.ADD;
  root.addChild(glow);
  const dial = new P.Sprite(dialTexture(P));
  dial.anchor.set(0.5);
  root.addChild(dial);
  const needle = new P.Sprite(needleTexture(P));
  needle.anchor.set(10 / 64, 0.5);
  root.addChild(needle);
  // the Pile Driver's 4 pips
  const pips = [];
  for (let i = 0; i < 4; i++) {
    const back = new P.Sprite(P.Texture.WHITE), fill = new P.Sprite(P.Texture.WHITE);
    back.tint = 0x3a3f44; back.alpha = 0.95; fill.tint = 0xf0c15a;
    for (const s of [back, fill]) { s.anchor.set(0, 0.5); root.addChild(s); }
    pips.push({ back, fill });
  }
  const pipGlow = new P.Sprite(atlas.tex.glow);
  pipGlow.anchor.set(0.5); pipGlow.tint = 0xffd36a; pipGlow.blendMode = P.BLEND_MODES.ADD;
  root.addChild(pipGlow);
  const puffs = [];
  let clock = 0, emitAcc = 0;

  const puff = (x, y, s, jet) => {
    if (puffs.length >= MAX_PUFFS) { const old = puffs.shift(); old.sp.destroy(); }
    const sp = new P.Sprite(atlas.tex.smoke);
    sp.anchor.set(0.5); sp.tint = 0xf4f6f8;
    steam.addChild(sp);
    const side = Math.random() < 0.5 ? -1 : 1;
    puffs.push({ sp, x, y, age: 0, life: jet ? 0.55 : 1.0, vx: side * (jet ? 0.25 : 0.12) * s, vy: -(jet ? 1.6 : 0.55) * s, size: (jet ? 0.42 : 0.3) * s, jet });
  };

  return {
    /**
     * o: { show, x0, bw, cy, bh, x, y, feetY, s } — the HP bar's left end, width, centre line and height, and the unit's
     * screen x, head y, feet y and scale (units.js _updateHud).
     */
    update(dt, t, o) {
      root.visible = !!o.show;
      if (!o.show) return;
      clock += dt;
      // demo values
      const cyc = DEMO.fill + DEMO.hold, ph = clock % cyc;
      const gauge = Math.min(1, ph / DEMO.fill);
      const pcyc = DEMO.pip * 4 + DEMO.pipHold, pph = clock % pcyc;
      const nPips = Math.min(4, Math.floor(pph / DEMO.pip));
      const full = gauge >= 0.999;
      // the dial: right of the HP bar, its centre on the bar's line
      const d = Math.max(30, o.bw * 0.42), r = d / 2;
      const dx = o.x0 + o.bw + r + 3, dy = o.cy;
      dial.position.set(dx, dy); dial.width = dial.height = d;
      const shake = full ? Math.sin(t * 70) * 0.04 : 0;
      needle.position.set(dx, dy); needle.rotation = A0 + SWEEP * gauge + shake;
      needle.scale.set((r * 0.86) / (64 - 10), (r * 0.18) / 12 * 2.2);
      glow.visible = full;
      if (full) { glow.position.set(dx, dy); glow.scale.set((d * 2.4) / 128); glow.alpha = 0.45 + 0.35 * Math.sin(t * 8); }
      // the pips: under the HP bar, where an operator's SP bar sits
      const gap = 3, ph2 = Math.max(5, o.bh * 0.9), pw = (o.bw - gap * 3) / 4, py = o.cy + o.bh / 2 + ph2 / 2 + 1.5;
      pips.forEach((p, i) => {
        const px = o.x0 + i * (pw + gap);
        p.back.position.set(px - 1, py); p.back.width = pw + 2; p.back.height = ph2 + 2;
        p.fill.position.set(px, py); p.fill.width = pw; p.fill.height = ph2;
        p.fill.visible = i < nPips;
      });
      pipGlow.visible = nPips >= 4;
      if (nPips >= 4) { pipGlow.position.set(o.x0 + o.bw, py); pipGlow.scale.set((ph2 * 6) / 128); pipGlow.alpha = 0.5 + 0.35 * Math.sin(t * 6); }
      // the body cue: steam from two vents on his back, faster and bigger through the zones; a jet when full
      // (two vents on his back, below the bar: measured off the bar, as `y`/`feetY` meet at the bar line here)
      const vents = [[o.x0 + o.bw * 0.22, o.cy + o.bw * 0.5], [o.x0 + o.bw * 0.72, o.cy + o.bw * 0.42]];
      const ps = o.bw;   // the puffs' scale
      const every = full ? 0.05 : gauge >= 0.5 ? 0.28 : 1.1;
      emitAcc += dt;
      while (emitAcc >= every) {
        emitAcc -= every;
        for (const [vx, vy] of vents) if (full || Math.random() < 0.7) puff(vx, vy, ps, full);
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.age += dt;
        const k = p.age / p.life;
        if (k >= 1) { p.sp.destroy(); puffs.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.sp.position.set(p.x, p.y);
        const sz = p.size * (0.6 + 1.6 * k);
        p.sp.width = p.sp.height = sz;
        p.sp.alpha = (p.jet ? 0.9 : 0.75) * (1 - k) * Math.min(1, k * 6);
      }
    },
    destroy() { for (const p of puffs) p.sp.destroy(); puffs.length = 0; root.destroy({ children: true }); },
  };
}
