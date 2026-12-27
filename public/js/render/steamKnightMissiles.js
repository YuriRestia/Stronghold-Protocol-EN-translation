// public/js/render/steamKnightMissiles.js — (fork) the Steam Knight's airstrike missile designs, drawn on a 2D canvas once
// each (render/steamKnightFx.js makes a texture of it). The user's four picks of 2026-11-28 from the design rounds
// (crew-docs/steam-knight-missile-designs-r5.html, "1, 2, 7, 8 has potential"): modern missile shapes built the Victorian
// way — present-day guidance and electronics (datalink blades, a seeker, cable runs, an electronics housing) with steampunk
// construction (brass collars, rivets, copper) — in his dark steel with one red accent each. Drawn as the game's own
// projectiles are (Horn's outfit shell, the armour piercer's drill): painted cel shading with a hard highlight line, a
// dark outer line, thinner darker-than-fill lines inside, bevels, hatched bands, light wear and a faint warm halo.
// The missile points down (its nose at the canvas bottom, its nozzle at the top), as the falling missile's texture does.

/** Design units: 90 × 180, drawn at 1.6× (a 144 × 288 canvas). */
const W = 90, H = 180, S = 1.6, CX = W / 2;
const OUTLINE = '#130d0a';
const P = {
  GUN: { dark: '#2a2c31', mid: '#474b52', light: '#787e87', hi: '#cfd4da', line: '#16171a' },
  DARK: { dark: '#1b1c20', mid: '#2e3036', light: '#50545c', hi: '#a3a8b0', line: '#0b0b0d' },
  IRON: { dark: '#1d1d20', mid: '#35363a', light: '#5b5d63', hi: '#a9acb2', line: '#0c0c0e' },
  STEEL: { dark: '#3a3f46', mid: '#646b74', light: '#9aa1ab', hi: '#e2e6ea', line: '#1c1f23' },
  BRASS: { dark: '#5a4117', mid: '#8c692c', light: '#c49d55', hi: '#f2dfa4', line: '#2c1f0a' },
  COPPER: { dark: '#55291a', mid: '#87472a', light: '#bd784c', hi: '#f0bf98', line: '#2a1309' },
  RED: { dark: '#4e0b08', mid: '#8e1a12', light: '#c63426', hi: '#ff9a80', line: '#240403' },
};
let g = null, seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// cel-shaded round metal across x0..x1: dark rim, lit band (light from the upper left), a hard highlight line, mid, shadow
const cyl = (x0, x1, p) => {
  const l = g.createLinearGradient(x0, 0, x1, 0);
  [[0, p.dark], [0.09, p.dark], [0.12, p.mid], [0.17, p.light], [0.3, p.light], [0.31, p.hi], [0.345, p.hi], [0.36, p.light], [0.5, p.light],
    [0.53, p.mid], [0.74, p.mid], [0.77, p.dark], [1, p.dark]].forEach(([k, c]) => l.addColorStop(k, c));
  return l;
};
const vgrad = (y0, y1, a, b) => { const l = g.createLinearGradient(0, y0, 0, y1); l.addColorStop(0, a); l.addColorStop(1, b); return l; };
const path = (fn) => { g.beginPath(); fn(); };
const rectP = (x, y, w, h) => () => g.rect(x, y, w, h);
const polyP = (pts) => () => { g.moveTo(pts[0][0], pts[0][1]); for (const q of pts.slice(1)) g.lineTo(q[0], q[1]); g.closePath(); };
const stroke = (w = 3.2) => { g.lineWidth = w; g.strokeStyle = OUTLINE; g.lineJoin = 'round'; g.stroke(); };
const fillOut = (fn, fill, w = 3.2) => { path(fn); g.fillStyle = fill; g.fill(); stroke(w); };
const clip = (fn, draw) => { g.save(); path(fn); g.clip(); draw(); g.restore(); };
const ln = (x0, y0, x1, y1, c, w = 1.1) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.stroke(); };
const seam = (x0, x1, y, p) => { ln(x0, y, x1, y, p.line, 1.3); ln(x0 + 1, y + 1.3, x1 - 1, y + 1.3, 'rgba(255,245,225,.28)', 0.8); };
const band = (x0, x1, y, h, p, hatch = false, body = null) => {
  clip(body || rectP(x0, y, x1 - x0, h), () => {
    g.fillStyle = cyl(x0, x1, p); g.fillRect(x0, y, x1 - x0, h);
    if (hatch) { g.save(); g.beginPath(); g.rect(x0, y, x1 - x0, h); g.clip(); for (let x = x0 - h; x < x1 + h; x += 3.2) ln(x, y + h, x + h, y, 'rgba(0,0,0,.45)', 1); g.restore(); }
  });
  seam(x0, x1, y, p); ln(x0, y + h, x1, y + h, p.line, 1.3);
};
const rivets = (x0, x1, y, n, p) => {
  for (let i = 0; i < n; i++) {
    const x = x0 + (x1 - x0) * (i + 0.5) / n;
    g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fillStyle = p.dark; g.fill();
    g.beginPath(); g.arc(x - 0.4, y - 0.4, 1.0, 0, 7); g.fillStyle = p.hi; g.fill();
  }
};
const wear = (fn, x0, x1, y0, y1, n = 10) => clip(fn, () => {
  for (let i = 0; i < n; i++) { const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0); ln(x, y, x + 1 + rnd() * 3, y + (rnd() - 0.5) * 2, 'rgba(20,12,6,.28)', 0.8); }
  g.fillStyle = vgrad(y0, y1, 'rgba(0,0,0,0)', 'rgba(30,18,8,.18)'); g.fillRect(x0, y0, x1 - x0, y1 - y0);
});
const fin = (pts, p, lit = true) => {
  const f = polyP(pts);
  fillOut(f, p.mid);
  clip(f, () => {
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]); g.lineTo(pts[2][0], pts[2][1]); g.closePath();
    g.fillStyle = lit ? p.light : p.dark; g.fill();
    ln(pts[1][0], pts[1][1], pts[0][0], pts[0][1], 'rgba(255,245,225,.35)', 0.9);
  });
  path(f); stroke();
};
const tube = (x, y, w, h, p, seams = []) => {
  const f = rectP(x, y, w, h);
  fillOut(f, cyl(x, x + w, p));
  for (const sy of seams) seam(x, x + w, sy, p);
  wear(f, x, x + w, y, y + h, Math.round(h / 8));
  path(f); stroke();
  return f;
};
const ogive = (x0, x1, y0, tip, p) => {
  const cx = (x0 + x1) / 2, f = () => { g.moveTo(x0, y0); g.quadraticCurveTo(x0, tip - 4, cx, tip); g.quadraticCurveTo(x1, tip - 4, x1, y0); g.closePath(); };
  fillOut(f, cyl(x0, x1, p));
  clip(f, () => { g.fillStyle = vgrad(y0, tip, 'rgba(0,0,0,0)', 'rgba(0,0,0,.22)'); g.fillRect(x0, y0, x1 - x0, tip - y0); });
  path(f); stroke();
  return f;
};
const nozzle = (cx, y, w, p = P.IRON) => {
  fillOut(polyP([[cx - w / 2, y], [cx + w / 2, y], [cx + w / 2 - 2, y + 8], [cx - w / 2 + 2, y + 8]]), cyl(cx - w / 2, cx + w / 2, p));
  ln(cx - w / 2 + 2, y + 3, cx + w / 2 - 2, y + 3, p.line, 1);
};
// a blade antenna, as missiles carry them: a short swept fin standing off the body side (the user, 2026-11-28: a whip
// antenna with a ball "looks way too out of place. Missiles don't tend to have that kind of thing")
const blade = (x, y, side, p = P.DARK) => {
  fillOut(polyP([[x, y + 7], [x, y], [x + side * 5, y - 3], [x + side * 6, y - 1]]), cyl(Math.min(x, x + side * 6), Math.max(x, x + side * 6), p), 2.2);
  ln(x + side * 0.8, y + 1, x + side * 4.6, y - 1.8, 'rgba(255,245,225,.35)', 0.7);
};
// a cable run along the body with brass clips
const conduit = (x, y0, y1) => {
  ln(x, y0, x, y1, OUTLINE, 3.6); ln(x, y0, x, y1, '#3c3a36', 2); ln(x - 0.6, y0, x - 0.6, y1, 'rgba(255,240,210,.3)', 0.6);
  for (let y = y0 + 8; y < y1; y += 18) fillOut(rectP(x - 2.4, y, 4.8, 3), P.BRASS.light, 1.2);
};
// a glowing red seeker with bloom
const glowLens = (fn, x0, x1, y0, y1) => {
  g.save(); g.shadowColor = 'rgba(255,40,20,.9)'; g.shadowBlur = 9;
  const rg = g.createRadialGradient((x0 + x1) / 2 - 2, y0 + (y1 - y0) * 0.35, 0.5, (x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) * 0.7);
  rg.addColorStop(0, '#ffd3b5'); rg.addColorStop(0.25, '#ff5a3a'); rg.addColorStop(0.7, '#b8140c'); rg.addColorStop(1, '#3e0303');
  path(fn); g.fillStyle = rg; g.fill(); g.restore(); path(fn); stroke(2.6);
};

/**
 * The designs by their number on the sheet. `seeker`: where a lit seeker sits, as a share of the canvas height from its
 * middle toward the nose (render/steamKnightFx.js blinks its glow there), or null.
 */
export const MISSILE_DESIGNS = Object.freeze({
  1: { name: 'Radio-guided rocket', seeker: null, draw() {
    for (const s of [-1, 1]) fin([[CX + s * 10, 40], [CX + s * 27, 22], [CX + s * 27, 6], [CX + s * 10, 10]], P.GUN, s < 0);
    nozzle(CX, 0, 16);
    blade(CX + 10, 46, 1);
    tube(CX - 10, 6, 20, 124, P.STEEL, [62, 92]);
    rivets(CX - 9, CX + 9, 16, 4, P.STEEL); rivets(CX - 9, CX + 9, 122, 4, P.STEEL);
    band(CX - 11, CX + 11, 30, 7, P.BRASS, true); band(CX - 11, CX + 11, 100, 7, P.BRASS, true);
    for (const s of [-1, 1]) fin([[CX + s * 9, 138], [CX + s * 21, 126], [CX + s * 21, 118], [CX + s * 9, 120]], P.GUN, s < 0);
    const n = ogive(CX - 10, CX + 10, 130, 176, P.STEEL);
    band(CX - 10, CX + 10, 136, 5, P.RED, false, n);
  } },
  2: { name: 'Sensor-dome missile', seeker: (159 - H / 2) / H, draw() {
    for (const s of [-1, 1]) fin([[CX + s * 10, 34], [CX + s * 25, 20], [CX + s * 25, 6], [CX + s * 10, 12]], P.DARK, s < 0);
    nozzle(CX, 0, 16);
    tube(CX - 11, 6, 22, 140, P.DARK, [40, 116]);
    band(CX - 13, CX + 13, 56, 16, P.COPPER);
    for (let y = 59; y < 72; y += 3) ln(CX - 12, y, CX + 12, y, P.COPPER.line, 1);
    conduit(CX + 7, 76, 140);
    for (const s of [-1, 1]) fin([[CX + s * 11, 108], [CX + s * 24, 94], [CX + s * 24, 80], [CX + s * 11, 86]], P.DARK, s < 0);
    fillOut(rectP(CX - 11, 140, 22, 6), cyl(CX - 11, CX + 11, P.BRASS), 2.4);
    glowLens(() => { g.moveTo(CX - 11, 146); g.quadraticCurveTo(CX - 11, 172, CX, 172); g.quadraticCurveTo(CX + 11, 172, CX + 11, 146); g.closePath(); }, CX - 11, CX + 11, 146, 172);
    g.beginPath(); g.ellipse(CX - 4, 153, 2.5, 4, -0.3, 0, 7); g.fillStyle = 'rgba(255,255,255,.75)'; g.fill();
  } },
  7: { name: 'Drill-head missile', seeker: null, draw() {
    for (const s of [-1, 1]) fin([[CX + s * 12, 38], [CX + s * 28, 18], [CX + s * 28, 8], [CX + s * 10, 14]], P.DARK, s < 0);
    nozzle(CX, 0, 18);
    tube(CX - 13, 8, 26, 80, P.DARK, [50]); band(CX - 14, CX + 14, 26, 7, P.STEEL, true);
    fillOut(rectP(CX - 15, 86, 30, 16), cyl(CX - 15, CX + 15, P.RED)); ln(CX - 15, 94, CX + 15, 94, P.RED.line, 1);
    for (const x of [CX - 9, CX - 3, CX + 3, CX + 9]) ln(x, 89, x, 92, 'rgba(255,220,200,.55)', 1);
    blade(CX + 15, 88, 1);
    band(CX - 15, CX + 15, 102, 6, P.BRASS);
    const f = polyP([[CX - 14, 108], [CX + 14, 108], [CX, 178]]); fillOut(f, cyl(CX - 14, CX + 14, P.STEEL));
    clip(f, () => {
      for (let i = 0; i < 6; i++) {
        const y = 108 + i * 11;
        g.beginPath(); g.moveTo(CX - 16, y); g.lineTo(CX + 16, y + 9); g.lineTo(CX + 16, y + 13); g.lineTo(CX - 16, y + 4); g.closePath();
        g.fillStyle = i % 2 ? '#d9a63c' : '#f0cf73'; g.fill(); ln(CX - 16, y, CX + 16, y + 9, P.STEEL.line, 1.2);
      }
    });
    path(f); stroke();
  } },
  8: { name: 'Bunker buster', seeker: null, draw() {
    for (const s of [-1, 1]) fin([[CX + s * 18, 34], [CX + s * 32, 18], [CX + s * 32, 6], [CX + s * 16, 14]], P.DARK, s < 0);
    nozzle(CX, 0, 24);
    blade(CX + 20, 74, 1);
    tube(CX - 20, 6, 40, 124, P.DARK, [68]); band(CX - 21, CX + 21, 36, 7, P.BRASS, true); band(CX - 21, CX + 21, 100, 7, P.BRASS, true);
    rivets(CX - 18, CX + 18, 58, 7, P.DARK); rivets(CX - 18, CX + 18, 90, 7, P.DARK);
    conduit(CX - 13, 46, 128);
    const n = polyP([[CX - 20, 130], [CX + 20, 130], [CX + 13, 166], [CX - 13, 166]]);
    fillOut(n, cyl(CX - 20, CX + 20, P.RED)); wear(n, CX - 20, CX + 20, 130, 166, 6); seam(CX - 17, CX + 17, 146, P.RED); path(n); stroke();
    fillOut(rectP(CX - 13, 164, 26, 6), cyl(CX - 13, CX + 13, P.STEEL), 2.6);
  } },
});

/**
 * A design drawn onto a new canvas (144 × 288, nose down), with a faint warm halo round its outline as Horn's outfit
 * shell has; null for an unknown number or without a DOM.
 * @param {number} id the design's number on the sheet (1, 2, 7, 8)
 * @returns {HTMLCanvasElement | null}
 */
export function drawMissileDesign(id) {
  const d = MISSILE_DESIGNS[id];
  if (!d || typeof document === 'undefined') return null;
  const a = document.createElement('canvas'); a.width = W * S; a.height = H * S;
  g = a.getContext('2d');
  if (!g) return null;
  g.scale(S, S); seed = 7;
  d.draw();
  const c = document.createElement('canvas'); c.width = a.width; c.height = a.height;
  const h = c.getContext('2d');
  h.shadowColor = 'rgba(255,210,140,.55)'; h.shadowBlur = 7; h.drawImage(a, 0, 0); h.shadowBlur = 0; h.drawImage(a, 0, 0);
  g = null;
  return c;
}
