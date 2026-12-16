// public/js/render/fx/nukeCounter.js — Viviana Mod V ("Glimmering Touch") boss-round nuke counter VFX.
// Ported faithfully from fish-edition/untracked/damage-text-fx-2.json + text-fx-editor/{core,effects,preview}.js.
// Installed on FxSystem.prototype by ./system.js (a method container: never instantiated; `this` is the effect system).

import { clamp } from './limits.js';

const NUKE_CFG = Object.freeze({
  maxValue: 12238700,
  yOffset: 90,
  growth: { mode: 'pow', exp: 0.25 },
  text: {
    fontFamily: 'Georgia',
    fontWeight: 'bold',
    size: 26,
    size$: 110,
    spacing: -10,
    spacing$: -10,
    tabular: true,
    gradDir: 'vertical',
    fillA: '#000000',
    fillB: '#b51a00',
    byValue: true,
    toA: '#ff6a00',
    toB: '#f5ec00',
    strokeColor: '#0b0f0e',
    strokeW: 0,
    strokeW$: 0,
    shadowOn: true,
    shadowColor: '#000000',
    shadowBlur: 2,
    shadowBlur$: 10,
    shadowDist: 2,
    shadowDist$: 6,
    shadowAngle: 60,
    shadowAlpha: 0.7,
  },
  glow: {
    color: '#ffa57d',
    radius: 3, radius$: 14,
    alpha: 0.25, alpha$: 0.9,
    thick: 0, thick$: 8,
    gFrom: 0, gTo: 8, gFade: 0.4,
  },
  shake: {
    amp: 0, amp$: 3,
    freq: 24,
    gFrom: 6.5, gTo: 8, gFade: 0.4,
  },
  glitch: {
    split: 0, split$: 4,
    chance: 0, chance$: 0.18,
    bandH: 3,
    shift: 0, shift$: 14,
    rate: 32,
    scanA: 0, scanA$: 0.35,
    scanH: 2,
    scanC: '#39ffd0',
    scanTint: 0, scanTint$: 0.35,
    gFrom: 6, gTo: 8, gFade: 0.4,
  },
  embers: {
    rate: 0, rate$: 400,
    colorA: '#e32400', colorB: '#fffbb9',
    size: 4, speed: 110, life: 1.1, spread: 50,
    gFrom: 5, gTo: 8, gFade: 0.4,
  },
  punch: {
    thresholds: [1e3, 1e4, 1e5, 1e6, 1e7, 1e8],
    amount: 0.1, dur: 0.4,
    ring: true, ringColor: '#fffbb9', ringR: 140,
  },
  drop: {
    dur: 0.7, dist: 150, angle: 10, ease: 2, scaleEnd: 1,
  },
  det: {
    chargeTime: 0.7, chargeShake: 5, chargeColor: '#ffffff', chargeAmt: 0.55,
    flashColor: '#fff2c0', flashAlpha: 0.6, flashDur: 0.3,
    textScale: 1.3, textDur: 0.6, textFade: 1,
    rings: 3, ringColor: '#ffd04a', ringR: 280, ringW: 7, ringDur: 0.8,
    shards: 80, shardA: '#ffd04a', shardB: '#ff5a2c', shardSpeed: 560, shardSize: 5, shardGrav: 650, shardLife: 1,
    worldShake: 14, worldDur: 0.5,
  },
});

const GLITCH_FRAG = `
  precision highp float;
  varying vec2 vTextureCoord; uniform sampler2D uSampler; uniform vec4 inputSize;
  uniform float uSlot, uSplit, uBand, uBandH, uShift, uScanA, uScanH, uScanTint; uniform vec3 uScanC;
  float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
  void main() {
    vec2 uv = vTextureCoord; float py = uv.y * inputSize.y; float row = floor(py / uBandH);
    float on = step(1.0 - uBand, h(row * 3.17 + uSlot * 7.31));
    float off = (h(row * 1.71 + uSlot * 2.9) - 0.5) * 2.0 * uShift * on;
    vec2 o = vec2(off * inputSize.z, 0.0), sp = vec2(uSplit * inputSize.z, 0.0);
    vec4 a = texture2D(uSampler, uv + o + sp), b = texture2D(uSampler, uv + o), c = texture2D(uSampler, uv + o - sp);
    vec4 col = vec4(a.r, b.g, c.b, max(a.a, max(b.a, c.a)));
    float line = step(0.5, fract(py / (2.0 * uScanH)));
    col.rgb *= 1.0 - uScanA * line;
    col.rgb += uScanC * col.a * uScanTint * (1.0 - line);
    gl_FragColor = col;
  }`;

const MAX_COUNTER_PARTS = 600;
const noise = (t) => Math.sin(t * 6.2832 + 1.3) * 0.6 + Math.sin(t * 11.7 + 4.1) * 0.4;
const rnd = (a, b) => a + Math.random() * (b - a);
const hexNum = (s) => parseInt(String(s).replace('#', ''), 16) || 0;
const mixHex = (a, b, t) => {
  const A = hexNum(a), B = hexNum(b);
  const k = clamp(t, 0, 1);
  const c = (sh) => Math.round(((A >> sh) & 255) + (((B >> sh) & 255) - ((A >> sh) & 255)) * k);
  return (c(16) << 16) | (c(8) << 8) | c(0);
};
const cssHex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');
const gateOf = (p, v) => {
  const L = Math.log10(1 + Math.max(0, v));
  const f = Math.max(0.05, p.gFade);
  const a = p.gFrom <= 0 ? 1 : (L - p.gFrom) / f;
  const b = p.gTo >= 8 ? 1 : (p.gTo - L) / f;
  return clamp(a, 0, 1) * clamp(b, 0, 1);
};
const growVal = (p, id, g, act = 1) => {
  const hi = p[`${id}$`];
  if (hi == null) return p[id];
  return (p[id] + (hi - p[id]) * g) * act;
};

/** Single-character Text row supporting per-character layout and additive mirror glow. */
class CounterRow {
  constructor(P) {
    this.P = P;
    this.c = new P.Container();
    this.t = [];
    this.n = 0;
    this.width = 0;
    this.fontSize = NUKE_CFG.text.size$;
    this.scale = 1;
    this.cache = new Map();
    this.sig = '';
    this.base = [];
    this.style = null;
  }

  _grow(n, style) {
    const res = Math.max(2, globalThis.devicePixelRatio || 1);
    while (this.t.length < n) {
      const tx = new this.P.Text('', style);
      tx.anchor.set(0.5);
      tx.resolution = res;
      this.t.push(tx);
      this.c.addChild(tx);
    }
    for (let i = 0; i < this.t.length; i++) this.t[i].visible = i < n;
  }

  _measure(ch, style) {
    const TM = this.P.TextMetrics;
    if (TM && typeof TM.measureText === 'function') return TM.measureText(ch, style).width;
    return Math.max(8, (style.fontSize || 48) * 0.62);
  }

  setText(str, style, spacing, tabular, sig) {
    if (sig !== this.sig) { this.cache.clear(); this.sig = sig; }
    this.n = str.length;
    this.fontSize = style.fontSize;
    this._grow(this.n, style);
    const adv = (ch) => {
      const k = (tabular && ch >= '0' && ch <= '9') ? '#' : ch;
      let w = this.cache.get(k);
      if (w == null) {
        w = this._measure(k === '#' ? '0' : k, style);
        if (k === '#') for (const d of '123456789') w = Math.max(w, this._measure(d, style));
        this.cache.set(k, w);
      }
      return w;
    };
    let total = 0;
    const ws = [];
    for (let i = 0; i < this.n; i++) { const w = adv(str[i]); ws.push(w); total += w; }
    if (this.n > 1) total += spacing * (this.n - 1);
    this.width = total;
    let x = -total / 2;
    this.base = [];
    for (let i = 0; i < this.n; i++) {
      const tx = this.t[i];
      if (tx.text !== str[i]) tx.text = str[i];
      tx.style = style;
      this.base.push(x + ws[i] / 2);
      x += ws[i] + spacing;
    }
  }

  place() {
    for (let i = 0; i < this.n; i++) {
      const tx = this.t[i];
      tx.position.set(this.base[i], 0);
      tx.scale.set(1, 1);
      tx.rotation = 0;
      tx.alpha = 1;
      tx.tint = 0xffffff;
    }
  }

  /** Become a tinted white copy of `src` for blurred additive glow (never uses .copyFrom). */
  mirror(src, { tint, alpha, thick }) {
    if (!this.style) this.style = this.P.TextStyle ? new this.P.TextStyle() : {};
    const st = this.style;
    const s0 = src.t[0] ? src.t[0].style : null;
    if (!s0) return;
    Object.assign(st, {
      fontFamily: s0.fontFamily, fontWeight: s0.fontWeight, fontSize: s0.fontSize,
      fill: 0xffffff, stroke: 0xffffff, strokeThickness: Math.round(thick * 2) / 2,
      lineJoin: 'round', dropShadow: false,
    });
    this._grow(src.n, st);
    for (let i = 0; i < src.n; i++) {
      const a = src.t[i], b = this.t[i];
      if (b.text !== a.text) b.text = a.text;
      b.style = st;
      b.position.set(a.position.x, a.position.y);
      b.scale.set(a.scale.x, a.scale.y);
      b.rotation = a.rotation;
      b.alpha = a.alpha * alpha;
      b.tint = tint;
    }
  }
}

function createNuke(fx, key, x, y, ex) {
  const P = fx.P;
  const ADD = P.BLEND_MODES?.ADD ?? 1;
  const root = new P.Container();
  const back = new P.Container();
  const group = new P.Container();
  const front = new P.Container();
  const ringGfx = new P.Graphics();
  ringGfx.blendMode = ADD;
  front.addChild(ringGfx);
  root.addChild(back, group, front);

  const glowRow = new CounterRow(P);
  const mainRow = new CounterRow(P);
  glowRow.c.blendMode = ADD;
  let blur = null;
  if (typeof P.BlurFilter === 'function' && fx.quality !== 'low') {
    blur = new P.BlurFilter(8, 3);
    glowRow.c.filters = [blur];
  }
  group.addChild(glowRow.c, mainRow.c);

  let glitchFilter = null;
  if (typeof P.Filter === 'function' && fx.quality !== 'low') {
    glitchFilter = new P.Filter(undefined, GLITCH_FRAG, {
      uSlot: 0, uSplit: 0, uBand: 0, uBandH: NUKE_CFG.glitch.bandH,
      uShift: 0, uScanA: 0, uScanH: NUKE_CFG.glitch.scanH, uScanTint: 0, uScanC: [0.22, 1, 0.82],
    });
  }

  fx.ctx.layers.text.addChild(root);
  const initVal = Number.isFinite(ex.val) ? Math.max(0, Math.round(ex.val)) : 0;
  const dur = Number.isFinite(ex.dur) ? Math.max(0.4, ex.dur) : 25;
  return {
    key, root, back, group, front, ringGfx, glowRow, mainRow, blur, glitchFilter,
    styleObj: P.TextStyle ? new P.TextStyle() : {}, styleSig: '',
    tx: Number.isFinite(x) ? x : 0, ty: Number.isFinite(y) ? y : 0,
    targetId: ex.targetId ?? null,
    val: initVal, punchPrev: initVal, punchT: -9,
    dur, leftGame: Number.isFinite(ex.left) ? Math.max(0, ex.left) : dur,
    phase: 'build', animT: 0, detT: 0, emberAcc: 0, uiScale: 1,
    groupX: 0, groupY: 0, parts: [], partPool: [], rings: [],
    detShardsDone: false, shakeX: 0, shakeY: 0, flashAlpha: 0,
  };
}

function nukeAnchor(fx, rec) {
  const cam = fx.ctx.cam();
  const v = fx._viewOf(rec.targetId);
  const p = v
    ? cam.project(v.x, v.y, (v.z || 0) + (v.hover || 0) + (v._headTiles || 1.4), fx._p)
    : cam.project(rec.tx, rec.ty, fx._groundZ(rec.tx, rec.ty) + 1.2, fx._p);
  rec.uiScale = clamp((p.s || 72) / 72, 0.45, 1.35);
  return { x: p.x, y: p.y, us: rec.uiScale };
}

function emitNukePart(fx, rec, o) {
  if (rec.parts.length >= MAX_COUNTER_PARTS) return;
  const P = fx.P;
  const tex = fx.tex?.dot || P.Texture?.WHITE;
  const sp = rec.partPool.pop() || new P.Sprite(tex);
  sp.texture = tex;
  sp.anchor.set(0.5);
  sp.visible = true;
  sp.blendMode = P.BLEND_MODES?.ADD ?? 1;
  sp.tint = o.color;
  (o.layer === 'back' ? rec.back : rec.front).addChild(sp);
  rec.parts.push({
    sp, x: o.x, y: o.y, vx: o.vx, vy: o.vy, ay: o.ay,
    age: 0, life: Math.max(0.05, o.life),
    s0: o.size, s1: o.size * (o.size1 ?? 0), a: o.alpha ?? 1,
  });
}

function detonateNuke(fx, rec) {
  rec.phase = 'det';
  rec.detT = 0;
  rec.leftGame = 0;
  if (rec.detShardsDone) return;
  rec.detShardsDone = true;
  const d = NUKE_CFG.det;
  const { x, y, us } = nukeAnchor(fx, rec);
  const cy = y - NUKE_CFG.yOffset * us + NUKE_CFG.drop.dist * us;

  for (let i = 0; i < d.rings; i++) {
    rec.rings.push({
      x, y: cy, r0: 10 * us, r1: d.ringR * us * (1 - i * 0.18),
      w: Math.max(1, d.ringW * us), color: hexNum(d.ringColor),
      dur: d.ringDur * (1 + i * 0.2), alpha: 0.95, age: -i * 0.08,
    });
  }
  const count = fx.quality === 'low' ? Math.round(d.shards * 0.3) : fx.load >= 2 ? Math.round(d.shards * 0.6) : d.shards;
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = d.shardSpeed * us * rnd(0.3, 1);
    emitNukePart(fx, rec, {
      layer: 'front', x: x + Math.cos(a) * 20 * us, y: cy + Math.sin(a) * 10 * us,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 100 * us,
      ay: d.shardGrav * us, life: d.shardLife * rnd(0.5, 1.2),
      size: d.shardSize * us * rnd(0.5, 1.4), size1: 0.5,
      color: mixHex(d.shardA, d.shardB, Math.random()), alpha: 1,
    });
  }
}

function stepNuke(fx, rec, dt) {
  rec.animT += dt;
  if (rec.phase === 'build') {
    rec.leftGame = Math.max(0, rec.leftGame - dt * fx._ts());
  } else {
    rec.detT += dt;
  }

  const { x, y, us } = nukeAnchor(fx, rec);
  const gx0 = x;
  const gy0 = y - NUKE_CFG.yOffset * us;

  const gRaw = Math.pow(clamp(rec.val / NUKE_CFG.maxValue, 0, 1), NUKE_CFG.growth.exp);
  const dCfg = NUKE_CFG.det;
  const drCfg = NUKE_CFG.drop;
  const cCharge = rec.phase === 'build' && dCfg.chargeTime > 0
    ? clamp((dCfg.chargeTime - rec.leftGame) / dCfg.chargeTime, 0, 1)
    : 0;
  const kDrop = rec.phase === 'det'
    ? 1
    : clamp((drCfg.dur - rec.leftGame) / drCfg.dur, 0, 1);
  const dropEase = Math.pow(kDrop, drCfg.ease);

  const anchorX = gx0;
  const anchorY = gy0 + drCfg.dist * us * dropEase;
  rec.groupX = anchorX;
  rec.groupY = anchorY;

  let dx = 0, dy = 0, scaleMul = 1, rot = (drCfg.angle * Math.PI / 180) * dropEase;
  scaleMul *= 1 + (drCfg.scaleEnd - 1) * dropEase;
  let alpha = 1, fillMix = null;
  rec.shakeX = 0; rec.shakeY = 0; rec.flashAlpha = 0;

  // Punch on decade milestones
  const pCfg = NUKE_CFG.punch;
  for (const th of pCfg.thresholds) {
    if (rec.punchPrev < th && rec.val >= th) {
      rec.punchT = rec.animT;
      if (pCfg.ring) {
        rec.rings.push({
          x: anchorX, y: anchorY, r0: 10 * us, r1: pCfg.ringR * us,
          w: Math.max(1, 4 * us), color: hexNum(pCfg.ringColor), dur: 0.55, alpha: 0.9, age: 0,
        });
      }
    }
  }
  rec.punchPrev = rec.val;
  const pk = 1 - clamp((rec.animT - rec.punchT) / pCfg.dur, 0, 1);
  scaleMul *= 1 + pCfg.amount * pk * pk;

  // Shake
  const sCfg = NUKE_CFG.shake;
  const actShake = gateOf(sCfg, rec.val);
  if (actShake > 0.001) {
    const a = growVal(sCfg, 'amp', gRaw, actShake) * us;
    dx += noise(rec.animT * sCfg.freq) * a;
    dy += noise(rec.animT * sCfg.freq + 7.7) * a;
  }

  // Charge-up & Detonation
  if (rec.phase === 'build') {
    if (cCharge > 0) {
      const cs = dCfg.chargeShake * us * cCharge;
      dx += noise(rec.animT * 40) * cs;
      dy += noise(rec.animT * 40 + 5) * cs;
      fillMix = { color: dCfg.chargeColor, amt: dCfg.chargeAmt * cCharge };
      scaleMul *= 1 + 0.04 * cCharge * Math.sin(rec.animT * 30);
    }
  } else {
    const dtd = rec.detT;
    const kt = clamp(dtd / dCfg.textDur, 0, 1);
    const et = 1 - (1 - kt) * (1 - kt);
    scaleMul *= 1 + (dCfg.textScale - 1) * et;
    alpha *= 1 - clamp(dtd / dCfg.textFade, 0, 1);
    fillMix = { color: dCfg.flashColor, amt: 0.7 * (1 - clamp(dtd / 0.5, 0, 1)) };
    const sk = 1 - clamp(dtd / dCfg.worldDur, 0, 1);
    rec.shakeX = noise(rec.animT * 50) * dCfg.worldShake * us * sk;
    rec.shakeY = noise(rec.animT * 50 + 3) * dCfg.worldShake * us * sk;
    rec.flashAlpha = dCfg.flashAlpha * (1 - clamp(dtd / dCfg.flashDur, 0, 1));
  }

  // Style & text layout (quantize g / fillMix to avoid redundant canvas re-rasterizing)
  const tCfg = NUKE_CFG.text;
  const ref = tCfg.size$;
  const size = growVal(tCfg, 'size', gRaw, 1);
  const sizeScale = Math.max(0.05, size / ref);
  const gStyle = Math.round(gRaw * 100) / 100;
  let fillA = tCfg.fillA, fillB = tCfg.fillB;
  if (tCfg.byValue) {
    fillA = cssHex(mixHex(tCfg.fillA, tCfg.toA, gStyle));
    fillB = cssHex(mixHex(tCfg.fillB, tCfg.toB, gStyle));
  }
  if (fillMix) {
    const amtQ = Math.round(fillMix.amt * 50) / 50;
    fillA = cssHex(mixHex(fillA, fillMix.color, amtQ));
    fillB = cssHex(mixHex(fillB, fillMix.color, amtQ));
  }
  const styleProps = {
    fontFamily: `${tCfg.fontFamily}, sans-serif`,
    fontWeight: tCfg.fontWeight,
    fontSize: ref,
    fill: [fillA, fillB],
    fillGradientType: 0,
    stroke: tCfg.strokeColor,
    strokeThickness: 0,
    lineJoin: 'round',
    miterLimit: 3,
    padding: 8,
    dropShadow: true,
    dropShadowColor: tCfg.shadowColor,
    dropShadowBlur: Math.round(growVal(tCfg, 'shadowBlur', gStyle, 1) / sizeScale),
    dropShadowDistance: Math.round((growVal(tCfg, 'shadowDist', gStyle, 1) / sizeScale) * 2) / 2,
    dropShadowAngle: tCfg.shadowAngle * Math.PI / 180,
    dropShadowAlpha: tCfg.shadowAlpha,
  };
  const propSig = JSON.stringify(styleProps);
  if (propSig !== rec.styleSig) {
    Object.assign(rec.styleObj, styleProps);
    rec.styleSig = propSig;
  }

  const totalScale = sizeScale * scaleMul * us;
  rec.mainRow.scale = totalScale;
  const spacing = tCfg.spacing / sizeScale;
  const formatted = Math.max(0, Math.round(rec.val)).toLocaleString('en-US');
  rec.mainRow.setText(formatted, rec.styleObj, spacing, tCfg.tabular, `${tCfg.fontFamily}|${ref}`);
  rec.mainRow.place();

  // Embers (only while visible text is alive in build)
  const eCfg = NUKE_CFG.embers;
  const actEmber = rec.phase === 'build' ? gateOf(eCfg, rec.val) : 0;
  if (actEmber > 0.001 && fx.quality !== 'low') {
    const rateScale = fx.load >= 2 ? 0.45 : 1;
    rec.emberAcc += growVal(eCfg, 'rate', gRaw, actEmber) * rateScale * dt;
    const w = rec.mainRow.width * totalScale;
    const h = rec.mainRow.fontSize * totalScale * 0.5;
    while (rec.emberAcc >= 1) {
      rec.emberAcc -= 1;
      emitNukePart(fx, rec, {
        layer: 'back',
        x: anchorX + rnd(-w / 2, w / 2),
        y: anchorY - h * rnd(0.2, 1),
        vx: rnd(-eCfg.spread, eCfg.spread) * us,
        vy: -eCfg.speed * us * rnd(0.5, 1.2),
        ay: -20 * us,
        life: eCfg.life * rnd(0.6, 1.2),
        size: eCfg.size * us * rnd(0.5, 1.2),
        size1: 0,
        color: mixHex(eCfg.colorA, eCfg.colorB, Math.random()),
        alpha: 0.95,
      });
    }
  }

  // Glitch + scanlines shader
  const glCfg = NUKE_CFG.glitch;
  const actGlitch = gateOf(glCfg, rec.val);
  if (rec.glitchFilter && actGlitch > 0.001 && alpha > 0.01) {
    const u = rec.glitchFilter.uniforms;
    const c = hexNum(glCfg.scanC);
    u.uSlot = Math.floor(rec.animT * glCfg.rate);
    u.uSplit = growVal(glCfg, 'split', gRaw, actGlitch) * us;
    u.uBand = growVal(glCfg, 'chance', gRaw, actGlitch);
    u.uBandH = glCfg.bandH;
    u.uShift = growVal(glCfg, 'shift', gRaw, actGlitch) * us;
    u.uScanA = growVal(glCfg, 'scanA', gRaw, actGlitch);
    u.uScanH = glCfg.scanH;
    u.uScanTint = growVal(glCfg, 'scanTint', gRaw, actGlitch);
    u.uScanC = [(c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
    rec.glitchFilter.padding = 40 + Math.ceil(u.uShift + u.uSplit);
    if (!rec.group.filters || rec.group.filters[0] !== rec.glitchFilter) rec.group.filters = [rec.glitchFilter];
  } else if (rec.group.filters) {
    rec.group.filters = null;
  }

  rec.group.position.set(anchorX + dx, anchorY + dy);
  rec.group.scale.set(totalScale, totalScale);
  rec.group.rotation = rot;
  rec.group.alpha = alpha;

  // Glow mirror after final CharRow layout
  const gCfg = NUKE_CFG.glow;
  const actGlow = gateOf(gCfg, rec.val);
  if (actGlow > 0.001 && alpha > 0.01) {
    rec.glowRow.c.visible = true;
    if (rec.blur) rec.blur.blur = Math.max(0.01, growVal(gCfg, 'radius', gRaw, actGlow) * totalScale * 0.5);
    rec.glowRow.mirror(rec.mainRow, {
      tint: hexNum(gCfg.color),
      alpha: clamp(growVal(gCfg, 'alpha', gRaw, actGlow), 0, 1),
      thick: growVal(gCfg, 'thick', gRaw, actGlow),
    });
  } else {
    rec.glowRow.c.visible = false;
  }

  // Update particles
  for (let i = rec.parts.length - 1; i >= 0; i--) {
    const q = rec.parts[i];
    q.age += dt;
    if (q.age >= q.life) {
      q.sp.parent?.removeChild(q.sp);
      q.sp.visible = false;
      rec.partPool.push(q.sp);
      rec.parts.splice(i, 1);
      continue;
    }
    q.vy += q.ay * dt;
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    const k = q.age / q.life;
    const s = (q.s0 + (q.s1 - q.s0) * k) / 8;
    q.sp.position.set(q.x, q.y);
    q.sp.scale.set(s, s);
    q.sp.alpha = clamp(q.a * (1 - k) * (1 - k * 0.3), 0, 1);
  }

  // Update Graphics rings
  const g = rec.ringGfx;
  g.clear();
  for (let i = rec.rings.length - 1; i >= 0; i--) {
    const r = rec.rings[i];
    r.age += dt;
    if (r.age >= r.dur) { rec.rings.splice(i, 1); continue; }
    if (r.age < 0) continue;
    const k = r.age / r.dur;
    const e = 1 - (1 - k) * (1 - k) * (1 - k);
    g.lineStyle(Math.max(0.5, r.w * (1 - k)), r.color, r.alpha * (1 - k));
    g.drawCircle(r.x, r.y, r.r0 + (r.r1 - r.r0) * e);
  }
}

function destroyNuke(rec) {
  rec.group.filters = null;
  rec.glowRow.c.filters = null;
  rec.blur?.destroy?.();
  rec.glitchFilter?.destroy?.();
  for (const q of rec.parts) q.sp.destroy?.();
  for (const sp of rec.partPool) sp.destroy?.();
  rec.parts.length = 0;
  rec.partPool.length = 0;
  rec.rings.length = 0;
  rec.root.destroy({ children: true });
}

export class FxNukeCounter {
  /** Create, update, or detonate a boss-round Viviana V nuke counter keyed by `ex.key`. */
  nukeCounter(x, y, ex = {}) {
    const key = String(ex.key ?? ex.id ?? 'vvanaNuke');
    const phase = ex.phase || 'tick';
    let rec = this._nukes.get(key);

    if (!rec && phase === 'det') {
      rec = createNuke(this, key, x, y, ex);
      this._nukes.set(key, rec);
    } else if (!rec || (phase === 'start' && rec.phase === 'det')) {
      if (rec) destroyNuke(rec);
      rec = createNuke(this, key, x, y, ex);
      this._nukes.set(key, rec);
    }

    if (Number.isFinite(x)) rec.tx = x;
    if (Number.isFinite(y)) rec.ty = y;
    if (ex.targetId != null) rec.targetId = ex.targetId;
    if (Number.isFinite(ex.val)) rec.val = Math.max(0, Math.round(ex.val));
    if (Number.isFinite(ex.left)) rec.leftGame = Math.max(0, ex.left);
    if (phase === 'det' && rec.phase !== 'det') detonateNuke(this, rec);
  }

  _updateNukeCounters(dt) {
    let sx = 0, sy = 0, flash = 0;
    const maxDetT = Math.max(NUKE_CFG.det.textFade, NUKE_CFG.det.ringDur + 0.16, NUKE_CFG.det.shardLife * 1.2, NUKE_CFG.det.worldDur) + 0.1;
    for (const [key, rec] of this._nukes) {
      stepNuke(this, rec, dt);
      sx += rec.shakeX;
      sy += rec.shakeY;
      if (rec.flashAlpha > flash) flash = rec.flashAlpha;
      if (rec.phase === 'det' && rec.detT >= maxDetT && !rec.parts.length && !rec.rings.length) {
        destroyNuke(rec);
        this._nukes.delete(key);
      }
    }
    this._worldShake.x = sx;
    this._worldShake.y = sy;

    if (flash > 0.001 && this.ctx.layers?.screen) {
      const P = this.P;
      if (!this._nukeFlash) {
        this._nukeFlash = new P.Sprite(P.Texture?.WHITE);
        this._nukeFlash.blendMode = P.BLEND_MODES?.ADD ?? 1;
        this.ctx.layers.screen.addChild(this._nukeFlash);
      }
      const sz = this.ctx.screenSize ? this.ctx.screenSize() : { width: 1920, height: 1080 };
      this._nukeFlash.width = sz.width;
      this._nukeFlash.height = sz.height;
      this._nukeFlash.tint = hexNum(NUKE_CFG.det.flashColor);
      this._nukeFlash.alpha = flash;
    } else if (this._nukeFlash) {
      this._nukeFlash.alpha = 0;
    }
  }

  _clearNukeCounters() {
    for (const rec of this._nukes.values()) destroyNuke(rec);
    this._nukes.clear();
    this._worldShake.x = 0;
    this._worldShake.y = 0;
    if (this._nukeFlash) this._nukeFlash.alpha = 0;
  }

  /** Active camera shake offset in pixels from Viviana Mod V detonations (zero when idle). */
  worldShakeOffset() {
    return this._worldShake;
  }
}
