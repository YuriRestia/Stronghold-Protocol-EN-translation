// render/vfx/gpuparticles.js — (fork, 2026-12-13) the official effects' billboard particles expanded on the GPU.
//
// geom.js buildParticles turns every live particle, every frame, into a quad record (QUAD_STRIDE floats: centre, the two
// half axes, colour, sheet rect, custom streams): the over-lifetime and by-speed curves, the texture-sheet frame, the
// per-field randoms and the alignment maths, on the CPU. Here the CPU writes only what the simulation knows of a
// particle (RAW_TEXELS: position, velocity, age, life, start size, roll, start colour, its two seeds, its system) and
// once a frame a few texels per system (DYN_TEXELS: its axes, mirror, tint, matrix); the renderer's and the curves'
// static data go once into a persistent texture (CurveStore). A fragment pass (ParticleExpander) then renders the very
// quad records geom.js would write straight into the frame's instance texture (render/vfx/gl.js, glsl.js INST_FETCH),
// after the CPU-built ones: every material shader and draw reads them unchanged.
//
// The GPU path takes a system whose renderer is a billboard, stretched, horizontal or vertical one without custom vertex
// streams and whose colour gradients are blended (a fixed gradient is evaluated exactly on the CPU: curves.js
// GradientLut); anything else — mesh particles, custom streams, fixed gradients, a GL without float render targets, the
// animated illustrations' own effects — keeps geom.js buildParticles. The maths is geom.js's line for line: the curves'
// 64-sample tables read with the same linear lookup (curves.js lut), rng.js hashRand / unityRand on 32-bit integers.
//
//   gpuParticlesOk(ps, r)                    whether system ps with renderer info r takes this path
//   buildParticlesGpu(ps, r, cam, fd)        its raw records → { kind: 'gquad', first, count } (system.js moves `first`
//                                            past the CPU-built quads and makes the kind 'quad')
//   new ParticleExpander(gl).run(fd, tex, base, rows)   the frame's records into instance texture `tex` from texel `base`

import { LUT_N, MM, MG } from './curves.js';
import { RF, UR } from './rng.js';
import { ROLL_SIGN, particleOrder, SHEET_EPS } from './geom.js';

export const RAW_TEXELS = 5;   // pos 3, age | velocity 3, life | size x, size y, roll, system | colour 4 | seeds
export const DYN_TEXELS = 7;   // static block, mirror | local x | local y | tint | matrix columns 0–2 (w: local space)
const QUAD_TEXELS = 7;         // geom.js QUAD_STRIDE / 4
const ROW = 1024;              // texels a row, as glsl.js INST_ROW

const colorFixed = (c) => !!c && ((c.a && c.a.fixed) || (c.b && c.b.fixed));

/** Whether system ps drawn by renderer info r is expanded on the GPU (see the header). */
export function gpuParticlesOk(ps, r) {
  if (!r || r.mode === 'mesh' || r.streams) return false;
  const def = ps.def;
  // (fork) a billboard turned in 3D (X / Y rotation: 3D start rotation, or rotation over lifetime per axis) is built on
  // the CPU (geom.js), which turns the quad in its alignment frame
  if (def.rot3D || def.rotation?.sep || def.rotBySpeed?.sep) return false;
  return !colorFixed(def.color) && !(def.colorBySpeed && colorFixed(def.colorBySpeed.c));
}

/** The persistent float data: curve tables and the renderers' static blocks, RGBA texels, written once each. */
export class CurveStore {
  constructor() {
    this.buf = new Float32Array(ROW * 4 * 4);
    this.n = 0;                    // texels written
    this.luts = new WeakMap();     // a curve table → its first texel
    this.blocks = new WeakMap();   // a system def → Map(its size curve → block texel)
  }
  _room(texels) {
    const need = (this.n + texels) * 4;
    if (need <= this.buf.length) return;
    const b = new Float32Array(Math.max(need, this.buf.length * 2));
    b.set(this.buf.subarray(0, this.n * 4));
    this.buf = b;
  }
  /** A 64-sample table (scalar: 16 texels, 4 samples each; RGBA: 64 texels): its first texel. */
  lut(table) {
    let o = this.luts.get(table);
    if (o !== undefined) return o;
    const texels = table.length / 4;
    this._room(texels);
    o = this.n;
    this.buf.set(table, o * 4);
    this.n += texels;
    this.luts.set(table, o);
    return o;
  }
}

// a MinMaxCurve as two texels: (mode, table a, table b, scalar), (constant, min, max, extra)
function putMM(S, o, m, extra = 0) {
  if (!m) { S.buf.set([MM.CONST, 0, 0, 1, 1, 1, 1, extra], o * 4); return; }
  const a = m.a ? S.lut(m.a) : 0, b = m.b ? S.lut(m.b) : 0;
  const B = S.buf;   // after the tables: registering one may grow the buffer
  B[o * 4] = m.mode; B[o * 4 + 1] = a; B[o * 4 + 2] = b; B[o * 4 + 3] = m.scalar;
  B[o * 4 + 4] = m.c; B[o * 4 + 5] = m.min; B[o * 4 + 6] = m.max; B[o * 4 + 7] = extra;
}

// a MinMaxGradient as three texels: (mode or −1 when absent, table a, table b, 0), colour or min, max
function putMG(S, o, c) {
  if (!c) { S.buf.set([-1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1], o * 4); return; }
  const a = c.a ? S.lut(c.a.t) : 0, b = c.b ? S.lut(c.b.t) : 0;
  const B = S.buf;
  B[o * 4] = c.mode; B[o * 4 + 1] = a; B[o * 4 + 2] = b; B[o * 4 + 3] = 0;
  const lo = c.mode === MG.TWO_COLORS ? c.min : c.c, hi = c.mode === MG.TWO_COLORS ? c.max : c.c;
  B.set(lo, o * 4 + 4); B.set(hi, o * 4 + 8);
}

const BLOCK_TEXELS = 27;
const ALIGN = { world: 1, local: 2, velocity: 2, horizontal: 3, facing: 4, vertical: 5 };

/**
 * The static block of system ps with renderer info r (texels, as the shader reads them):
 *   0 (stretched, alignment, pivot x, pivot y)   1 (flip x, flip y, min size, max size)
 *   2 (length scale, velocity scale, has sheet, has colour by speed)
 *   3–4 size x, 5–6 size y (sep in 4.w)   7–8 by-speed x, 9–10 by-speed y   11 (has by-speed, sep, range 0, range 1)
 *   12–14 colour over lifetime   15–17 colour by speed   18 (its range 0, range 1)
 *   19 (tiles x, tiles y, frames, time mode)   20 (fps, cycles, speed range 0, 1)   21 (row, row mode, row index)
 *   22 (flip u, flip v)   23–24 start frame   25–26 frame over time
 * Written once per system def and size curve (a clip binding gives a system a private size curve: psys.js sizeX).
 */
function staticBlock(S, ps, r) {
  const def = ps.def;
  let per = S.blocks.get(def);
  if (!per) S.blocks.set(def, per = new Map());
  const key = ps.sizeX || null;
  let o = per.get(key);
  if (o !== undefined) return o;
  S._room(BLOCK_TEXELS);
  o = S.n;
  S.n += BLOCK_TEXELS;
  const w = (t, a, b, c, d) => { const B = S.buf; B[(o + t) * 4] = a; B[(o + t) * 4 + 1] = b; B[(o + t) * 4 + 2] = c; B[(o + t) * 4 + 3] = d; };
  const stretch = r.mode === 'stretch';
  const align = r.mode === 'horizontal' ? 3 : r.mode === 'vertical' ? 5 : (ALIGN[r.align] || 0);
  const pv = r.pivot || [0, 0];
  w(0, stretch ? 1 : 0, align, pv[0] || 0, pv[1] || 0);
  w(1, r.flip ? r.flip[0] || 0 : 0, r.flip ? r.flip[1] || 0 : 0, r.minSize || 0, r.maxSize || 0);
  w(2, r.lengthScale, r.velocityScale, def.uv ? 1 : 0, def.colorBySpeed ? 1 : 0);
  const Sz = def.size;
  putMM(S, o + 3, Sz ? ps.sizeX : null, Sz && Sz.sep ? 1 : 0);
  putMM(S, o + 5, Sz && Sz.sep ? Sz.y : null);
  const BS = def.sizeBySpeed;
  putMM(S, o + 7, BS ? BS.x : null);
  putMM(S, o + 9, BS && BS.sep ? BS.y : null);
  w(11, BS ? 1 : 0, BS && BS.sep ? 1 : 0, BS ? BS.range[0] : 0, BS ? BS.range[1] : 1);
  putMG(S, o + 12, def.color);
  putMG(S, o + 15, def.colorBySpeed ? def.colorBySpeed.c : null);
  w(18, def.colorBySpeed ? def.colorBySpeed.range[0] : 0, def.colorBySpeed ? def.colorBySpeed.range[1] : 1, 0, 0);
  const U = def.uv;
  w(19, U ? U.tx : 1, U ? U.ty : 1, U ? U.frames : 1, U ? U.timeMode : 0);
  w(20, U ? U.fps : 0, U ? U.cycles : 1, U ? U.speedRange[0] : 0, U ? U.speedRange[1] : 1);
  w(21, U && U.row ? 1 : 0, U ? U.rowMode : 0, U ? U.rowIndex : 0, 0);
  w(22, U ? U.flipU : 0, U ? U.flipV : 0, 0, 0);
  putMM(S, o + 23, U ? U.start : null);
  putMM(S, o + 25, U ? U.over : null);
  per.set(key, o);
  return o;
}

/** Room for n more raw records / one more system record in fd; their first index. */
function rawRoom(fd, n) {
  const need = (fd.ng + n) * RAW_TEXELS * 4;
  if (!fd.raw || need > fd.raw.length) { const a = new Float32Array(Math.max(need, fd.raw ? fd.raw.length * 2 : ROW * 4 * 8)); if (fd.raw) a.set(fd.raw.subarray(0, fd.ng * RAW_TEXELS * 4)); fd.raw = a; }
  const o = fd.ng; fd.ng += n; return o;
}
function dynRoom(fd) {
  const need = (fd.nd + 1) * DYN_TEXELS * 4;
  if (!fd.dyn || need > fd.dyn.length) { const a = new Float32Array(Math.max(need, fd.dyn ? fd.dyn.length * 2 : ROW * 4)); if (fd.dyn) a.set(fd.dyn.subarray(0, fd.nd * DYN_TEXELS * 4)); fd.dyn = a; }
  return fd.nd++;
}

const _p = [0, 0, 0];
const ONE4 = [1, 1, 1, 1];

/**
 * The particles of system ps as raw records (sorted as geom.js sorts them), with its system record: { kind: 'gquad',
 * first, count } in the frame's GPU-expanded quads, or null.
 */
export function buildParticlesGpu(ps, r, cam, fd) {
  const n = ps.count;
  if (!n) return null;
  const S = fd.store || (fd.store = new CurveStore());
  const order = particleOrder(ps, r.sortMode, cam);
  const m = ps.m;
  // the system's world axes and mirror sign, as geom.js buildParticles
  let lx0 = m[0], lx1 = m[1], lx2 = m[2], ly0 = m[4], ly1 = m[5], ly2 = m[6];
  const nx = Math.hypot(lx0, lx1, lx2) || 1, ny = Math.hypot(ly0, ly1, ly2) || 1;
  lx0 /= nx; lx1 /= nx; lx2 /= nx; ly0 /= ny; ly1 /= ny; ly2 /= ny;
  const mirror = (m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5])) < 0 ? -1 : 1;
  const sys = dynRoom(fd), D = fd.dyn, d = sys * DYN_TEXELS * 4;
  const tint = r.tint || ONE4;
  D[d] = staticBlock(S, ps, r); D[d + 1] = mirror; D[d + 2] = 0; D[d + 3] = 0;
  D[d + 4] = lx0; D[d + 5] = lx1; D[d + 6] = lx2; D[d + 7] = 0;
  D[d + 8] = ly0; D[d + 9] = ly1; D[d + 10] = ly2; D[d + 11] = 0;
  D[d + 12] = tint[0]; D[d + 13] = tint[1]; D[d + 14] = tint[2]; D[d + 15] = tint[3];
  const local = ps.def.space !== 1 ? 1 : 0;
  D[d + 16] = m[0]; D[d + 17] = m[1]; D[d + 18] = m[2]; D[d + 19] = local;
  D[d + 20] = m[4]; D[d + 21] = m[5]; D[d + 22] = m[6]; D[d + 23] = 0;
  D[d + 24] = m[8]; D[d + 25] = m[9]; D[d + 26] = m[10]; D[d + 27] = 0;
  const k0 = ps.sizeScale(0), k1 = ps.sizeScale(1);
  const first = rawRoom(fd, n), R = fd.raw;
  for (let k = 0; k < n; k++) {
    const i = order[k], o = (first + k) * RAW_TEXELS * 4;
    ps.worldPos(i, _p);
    R[o] = _p[0]; R[o + 1] = _p[1]; R[o + 2] = _p[2]; R[o + 3] = ps.age[i];
    R[o + 4] = ps.tvx[i]; R[o + 5] = ps.tvy[i]; R[o + 6] = ps.tvz[i]; R[o + 7] = ps.life[i];
    R[o + 8] = ps.sx[i] * k0; R[o + 9] = ps.sy[i] * k1; R[o + 10] = ps.rz[i]; R[o + 11] = sys;
    R[o + 12] = ps.cr[i]; R[o + 13] = ps.cg[i]; R[o + 14] = ps.cb[i]; R[o + 15] = ps.ca[i];
    const s = ps.seed[i], us = ps.useed ? ps.useed[i] : s;
    R[o + 16] = s >>> 16; R[o + 17] = s & 0xffff; R[o + 18] = us >>> 16; R[o + 19] = us & 0xffff;
  }
  return { kind: 'gquad', first, count: n };
}

// ---- the GPU side -------------------------------------------------------------------------------------------------

const VS = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const u = (x) => `${x >>> 0}u`;
const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uRaw;
uniform sampler2D uDyn;
uniform sampler2D uStat;
uniform int uBase;
uniform int uCount;
uniform vec3 uCamPos;
uniform vec3 uR;
uniform vec3 uU;
uniform vec3 uF;
uniform float uTanHalf;
out vec4 o;
ivec2 at(int i) { return ivec2(i & ${ROW - 1}, i >> 10); }
vec4 tx(sampler2D s, int i) { return texelFetch(s, at(i), 0); }
uint seedOf(float hi, float lo) { return (uint(hi) << 16u) | uint(lo); }
// rng.js hashRand
float hashRand(uint s, uint f) {
  uint h = (s ^ ((f + 1u) * 0x9e3779b1u)) * 0x85ebca6bu;
  h ^= h >> 13u; h *= 0xc2b2ae35u; h ^= h >> 16u;
  return float(h) / 4294967296.0;
}
// rng.js unityRand: the first draw of Unity's Random seeded with s + c, its low 23 bits
float unityRand(uint s, uint c) {
  uint x = s + c;
  uint y = x * 0x6c078965u + 1u;
  uint z = y * 0x6c078965u + 1u;
  uint w = z * 0x6c078965u + 1u;
  uint t = x ^ (x << 11u);
  return float((w ^ (w >> 19u) ^ t ^ (t >> 8u)) & 0x7fffffu) / 8388608.0;
}
float sampleS(int off, int i) { vec4 v = tx(uStat, off + (i >> 2)); int c = i & 3; return c == 0 ? v.x : c == 1 ? v.y : c == 2 ? v.z : v.w; }
// curves.js lut over a ${LUT_N}-sample table
float lutS(int off, float t) {
  if (!(t > 0.0)) return sampleS(off, 0);
  if (t >= 1.0) return sampleS(off, ${LUT_N - 1});
  float x = t * ${LUT_N - 1}.0; int i = int(x); float f = x - float(i);
  float a = sampleS(off, i);
  return a + (sampleS(off, i + 1) - a) * f;
}
vec4 lutC(int off, float t) {
  if (!(t > 0.0)) return tx(uStat, off);
  if (t >= 1.0) return tx(uStat, off + ${LUT_N - 1});
  float x = t * ${LUT_N - 1}.0; int i = int(x); float f = x - float(i);
  vec4 a = tx(uStat, off + i);
  return a + (tx(uStat, off + i + 1) - a) * f;
}
// curves.js MinMax.at
float mm(int b, float t, float r) {
  vec4 h = tx(uStat, b), v = tx(uStat, b + 1);
  int mode = int(h.x);
  if (mode == ${MM.CONST}) return v.x;
  if (mode == ${MM.TWO_CONST}) return v.y + (v.z - v.y) * r;
  if (mode == ${MM.CURVE}) return lutS(int(h.y), t) * h.w;
  float x = lutS(int(h.y), t), y = lutS(int(h.z), t);
  return (x + (y - x) * r) * h.w;
}
// curves.js MinMaxColor.at (mode −1: absent, white)
vec4 mg(int b, float t, float r) {
  vec4 h = tx(uStat, b);
  int mode = int(h.x);
  if (mode < 0) return vec4(1.0);
  if (mode == ${MG.COLOR}) return tx(uStat, b + 1);
  if (mode == ${MG.TWO_COLORS}) { vec4 a = tx(uStat, b + 1); return a + (tx(uStat, b + 2) - a) * r; }
  if (mode == ${MG.GRADIENT}) return lutC(int(h.y), t);
  if (mode == ${MG.RANDOM}) return lutC(int(h.y), r);
  vec4 a = lutC(int(h.y), t);
  return a + (lutC(int(h.z), t) - a) * r;
}
float unit01(float v, float r0, float r1) { float d = r1 - r0; return clamp((v - r0) / (d != 0.0 ? d : 1.0), 0.0, 1.0); }
void main() {
  int i = int(gl_FragCoord.y) * ${ROW} + int(gl_FragCoord.x) - uBase;
  if (i < 0 || i >= uCount * ${QUAD_TEXELS}) discard;
  int p = i / ${QUAD_TEXELS}, k = i - p * ${QUAD_TEXELS};
  int q = p * ${RAW_TEXELS};
  vec4 r0 = tx(uRaw, q), r1 = tx(uRaw, q + 1), r2 = tx(uRaw, q + 2), r3 = tx(uRaw, q + 3), r4 = tx(uRaw, q + 4);
  vec3 P = r0.xyz; float age = r0.w; vec3 tv = r1.xyz; float life = r1.w;
  uint s = seedOf(r4.x, r4.y), us = seedOf(r4.z, r4.w);
  int d = int(r2.w) * ${DYN_TEXELS};
  vec4 d0 = tx(uDyn, d);
  int B = int(d0.x); float mirror = d0.y;
  float t = age / life;
  float sp = length(tv);
  vec4 b0 = tx(uStat, B), b1 = tx(uStat, B + 1), b2 = tx(uStat, B + 2);
  // colour: start × over lifetime × by speed × tint, each channel within 0…1 (geom.js particleColor)
  vec4 c = r3 * mg(B + 12, t, hashRand(s, ${u(RF.COLOR_OL)}));
  if (b2.w > 0.5) { vec4 rr = tx(uStat, B + 18); c *= mg(B + 15, unit01(sp, rr.x, rr.y), hashRand(s, ${u(RF.COLOR_SPEED)})); }
  c = clamp(c * tx(uDyn, d + 3), 0.0, 1.0);
  // size multipliers (geom.js sizeMul; x and y: a quad has no depth)
  float x = mm(B + 3, t, hashRand(s, ${u(RF.SIZE_OL)}));
  float y = tx(uStat, B + 4).w > 0.5 ? mm(B + 5, t, hashRand(s, ${u(RF.SIZE_OL_Y)})) : x;
  vec4 b11 = tx(uStat, B + 11);
  if (b11.x > 0.5) {
    float uu = unit01(sp, b11.z, b11.w), rr = hashRand(s, ${u(RF.SIZE_SPEED)});
    float bx = mm(B + 7, uu, rr);
    if (b11.y > 0.5) { x *= bx; y *= mm(B + 9, uu, rr); } else { x *= bx; y *= bx; }
  }
  float sx = r2.x * x, sy = r2.y * y;
  float fx = b1.x > 0.0 && hashRand(s, ${u(RF.FLIP_X)}) < b1.x ? -1.0 : 1.0;
  float fy = b1.y > 0.0 && hashRand(s, ${u(RF.FLIP_Y)}) < b1.y ? -1.0 : 1.0;
  // the on-screen size clamp
  if (b1.w > 0.0 || b1.z > 0.0) {
    float depth = max(0.05, dot(P - uCamPos, uF));
    float view = 2.0 * depth * uTanHalf;
    float big = max(sx, sy);
    if (b1.w > 0.0 && big > b1.w * view) { float kk = b1.w * view / big; sx *= kk; sy *= kk; }
    if (b1.z > 0.0 && big < b1.z * view && big > 0.0) { float kk = b1.z * view / big; sx *= kk; sy *= kk; }
  }
  vec3 C = P, ax, ay;
  vec2 pv = b0.zw;
  bool stretch = b0.x > 0.5;
  if (stretch) {
    vec3 v = tv;
    vec4 m0 = tx(uDyn, d + 4);
    if (m0.w > 0.5) v = mat3(m0.xyz, tx(uDyn, d + 5).xyz, tx(uDyn, d + 6).xyz) * tv;
    float spw = length(v);
    float len = sy * b2.x + spw * b2.y;
    vec3 D = spw > 1e-12 ? v / spw : uR;
    vec3 W = cross(D, P - uCamPos);
    float wl = length(W);
    W /= wl != 0.0 ? wl : 1.0;
    ax = D * len; ay = W * sx;
    C -= D * len / 2.0;
    if (pv.x != 0.0 || pv.y != 0.0) C += W * (pv.x * sx) + D * (pv.y * sy);
  } else {
    int align = int(b0.y);
    vec3 X, Y;
    if (align == 1) { X = vec3(1.0, 0.0, 0.0); Y = vec3(0.0, 1.0, 0.0); }
    else if (align == 2) { X = tx(uDyn, d + 1).xyz; Y = tx(uDyn, d + 2).xyz; }
    else if (align == 3) { X = vec3(1.0, 0.0, 0.0); Y = vec3(0.0, 0.0, 1.0); }
    else if (align == 4 || align == 5) {
      vec3 n = P - uCamPos;
      float nl = length(n);
      n /= nl != 0.0 ? nl : 1.0;
      vec3 up = align == 5 ? vec3(0.0, 1.0, 0.0) : uU;
      X = cross(up, n);
      float xl = length(X);
      X /= xl != 0.0 ? xl : 1.0;
      Y = align == 5 ? vec3(0.0, 1.0, 0.0) : cross(n, X);
    } else { X = uR; Y = uU; }
    float a = ${ROLL_SIGN.toFixed(1)} * r2.z * mirror;
    float ca = cos(a), sa = sin(a);
    vec3 rx = ca * X + sa * Y, ry = -sa * X + ca * Y;
    ax = rx * (sx * fx * mirror); ay = ry * (sy * fy);
    if (pv.x != 0.0 || pv.y != 0.0) C += ax * pv.x + ay * pv.y;
  }
  // the texture-sheet frame (geom.js sheetRect)
  vec4 uvr = vec4(0.0, 0.0, 1.0, 1.0);
  if (b2.z > 0.5) {
    vec4 u0 = tx(uStat, B + 19), u1 = tx(uStat, B + 20), u2 = tx(uStat, B + 21), u3 = tx(uStat, B + 22);
    float tilesX = u0.x, tilesY = u0.y, frames = u0.z;
    int mode = int(u0.w);
    float xx;
    if (mode == 2) xx = fract(age * u1.x / frames);
    else if (mode == 1) xx = unit01(sp, u1.z, u1.w);
    else xx = fract(t * u1.y);
    float f = mm(B + 23, t, unityRand(us, ${u(UR.START_FRAME)})) + mm(B + 25, xx, unityRand(us, ${u(UR.FRAME)}));
    float frame = min(frames - 1.0, floor((f - floor(f)) * frames + frames * ${SHEET_EPS.toExponential()}));  // geom.js SHEET_EPS
    float col, row;
    if (u2.x > 0.5) {
      col = frame;
      row = int(u2.y) == 1 ? min(tilesY - 1.0, floor(unityRand(us, ${u(UR.ROW)}) * tilesY)) : min(tilesY - 1.0, u2.z);
    } else { col = frame - tilesX * floor(frame / tilesX); row = floor(frame / tilesX); }
    float du = 1.0 / tilesX, dv = 1.0 / tilesY;
    uvr = vec4(col * du, 1.0 - (row + 1.0) * dv, du, dv);
    if (u3.x > 0.0 && hashRand(s, ${u(RF.FLIP_U)}) < u3.x) { uvr.x += uvr.z; uvr.z = -uvr.z; }
    if (u3.y > 0.0 && hashRand(s, ${u(RF.FLIP_V)}) < u3.y) { uvr.y += uvr.w; uvr.w = -uvr.w; }
  }
  if (stretch) { uvr.x += uvr.z; uvr.z = -uvr.z; }
  // the quad record (glsl.js quad kind): centre, ax, ay, colour, sheet rect, no custom streams
  if (k == 0) o = vec4(C, ax.x);
  else if (k == 1) o = vec4(ax.yz, ay.xy);
  else if (k == 2) o = vec4(ay.z, c.rgb);
  else if (k == 3) o = vec4(c.a, uvr.xyz);
  else if (k == 4) o = vec4(uvr.w, 0.0, 0.0, 0.0);
  else o = vec4(0.0);
}`;

/** A growable RGBA32F data texture ROW texels wide (one GL texture). */
function texRows(gl, it, data, texels) {
  const rows = Math.max(1, Math.ceil(texels / ROW));
  if (!it.tex) {
    it.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, it.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    it.rows = 0;
  } else gl.bindTexture(gl.TEXTURE_2D, it.tex);
  if (it.rows < rows) {
    const cap = Math.max(rows, it.rows * 2, 2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ROW, cap, 0, gl.RGBA, gl.FLOAT, null);
    it.rows = cap;
  }
}

/** Upload texels [from, to) of data into it (whole rows, the last one in part). */
function texUpload(gl, it, data, from, to) {
  if (to <= from) return;
  const r0 = Math.floor(from / ROW), full = Math.floor(to / ROW), rem = to - full * ROW;
  if (full > r0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r0, ROW, full - r0, gl.RGBA, gl.FLOAT, data, r0 * ROW * 4);
  if (rem) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, full, rem, 1, gl.RGBA, gl.FLOAT, data, full * ROW * 4);
}

const RING = 4;   // raw and system textures used in turn, one a frame (as gl.js INST_RING)

/** The expansion pass (see the header). `ok` false: the GL cannot render to float textures (the CPU path then). */
export class ParticleExpander {
  constructor(gl) {
    this.gl = gl;
    this.ok = !!(gl && gl.getExtension && gl.getExtension('EXT_color_buffer_float'));
    this.prog = null; this.u = null; this.vao = null; this.fbo = null; this.fboTex = null;
    this.raw = Array.from({ length: RING }, () => ({ tex: null, rows: 0 }));
    this.dyn = Array.from({ length: RING }, () => ({ tex: null, rows: 0 }));
    this.k = 0;
    this.stat = { tex: null, rows: 0 };
    this.statSent = 0;
    this.runs = 0;
    // the program builds from the start, off the main thread where the GL offers KHR_parallel_shader_compile: nothing
    // asks for its status until the driver says it is done (ready()), so its link never stalls a frame — linked at its
    // first use it cost a battle's first effects frame 427 ms (crew-docs/combat-render-gpu/data/lf-now.json slowGl)
    this.parallel = this.ok ? gl.getExtension('KHR_parallel_shader_compile') : null;
    this.building = null;
    if (this.ok) {
      try { this._start(); } catch { this.ok = false; }
    }
  }

  _start() {
    const gl = this.gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.linkProgram(p);
    this.building = { p, vs, fs };
  }

  /**
   * True once the program is linked. While the driver still builds it (KHR_parallel_shader_compile's
   * COMPLETION_STATUS_KHR, a query that never waits) false: the frame's particles take the CPU path.
   */
  ready() {
    if (this.prog) return true;
    if (!this.ok || !this.building) return false;
    const gl = this.gl;
    if (this.parallel && !gl.getProgramParameter(this.building.p, this.parallel.COMPLETION_STATUS_KHR)) return false;
    try { this._init(); } catch (err) { this.ok = false; console.warn('[fx] GPU particles unavailable', err); return false; }
    return true;
  }

  _init() {
    const gl = this.gl;
    const { p, vs, fs } = this.building;
    this.building = null;
    try {
      for (const s of [vs, fs]) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteProgram(p); throw new Error('[gpuparticles] ' + log); }
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { const log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error('[gpuparticles] ' + log); }
    } finally {
      gl.deleteShader(vs); gl.deleteShader(fs);
    }
    this.prog = p;
    const L = (n) => gl.getUniformLocation(p, n);
    this.u = { raw: L('uRaw'), dyn: L('uDyn'), stat: L('uStat'), base: L('uBase'), count: L('uCount'), camPos: L('uCamPos'), r: L('uR'), up: L('uU'), f: L('uF'), tanHalf: L('uTanHalf') };
    this.vao = gl.createVertexArray();
    this.fbo = gl.createFramebuffer();
  }

  /**
   * Render fd's GPU-expanded quads (fd.ng raw records, fd.nd system records) into instance texture `tex` (`rows` rows)
   * from texel `base`, with camera `cam` (geom.js cameraBasis). `host` is the caller's target to restore — { fb (GL
   * framebuffer or null), vp: [x, y, w, h], stencil (a stencil mask is on) } — taken from Pixi's own state: a
   * gl.getParameter here is a synchronous round trip to Chrome's GPU process (about 1 ms a frame, 21 ms once:
   * crew-docs/combat-render-gpu/data/lf-after.json). Scissor, depth, cull and colour mask are left as Pixi keeps them in a
   * field view's effect pass (off, off, off, all); blend on. Texture units 0–2 are left bound to this pass's data.
   */
  run(fd, cam, tex, base, rows, host) {
    const gl = this.gl;
    if (!this.ready()) throw new Error('[gpuparticles] the program is not built');
    this.k = (this.k + 1) % RING;
    const S = fd.store;
    // the data: new static texels (persistent), this frame's raw and system records (the rings' next textures)
    gl.activeTexture(gl.TEXTURE2);
    const stRows = this.stat.rows;
    texRows(gl, this.stat, S.buf, S.n);
    if (this.stat.rows !== stRows) this.statSent = 0;   // a new texture: all of it again
    texUpload(gl, this.stat, S.buf, this.statSent, S.n);
    this.statSent = S.n;
    const raw = this.raw[this.k], dyn = this.dyn[this.k];
    gl.activeTexture(gl.TEXTURE0);
    texRows(gl, raw, fd.raw, fd.ng * RAW_TEXELS);
    texUpload(gl, raw, fd.raw, 0, fd.ng * RAW_TEXELS);
    gl.activeTexture(gl.TEXTURE1);
    texRows(gl, dyn, fd.dyn, fd.nd * DYN_TEXELS);
    texUpload(gl, dyn, fd.dyn, 0, fd.nd * DYN_TEXELS);
    // render into the instance texture's rows from `base`
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    if (this.fboTex !== tex) { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); this.fboTex = tex; }
    const end = base + fd.ng * QUAD_TEXELS;
    const r0 = Math.floor(base / ROW), r1 = Math.ceil(end / ROW);
    gl.viewport(0, 0, ROW, rows);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, r0, ROW, r1 - r0);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.useProgram(this.prog);
    const U = this.u;
    gl.uniform1i(U.raw, 0); gl.uniform1i(U.dyn, 1); gl.uniform1i(U.stat, 2);
    gl.uniform1i(U.base, base); gl.uniform1i(U.count, fd.ng);
    gl.uniform3f(U.camPos, cam.pos[0], cam.pos[1], cam.pos[2]);
    gl.uniform3f(U.r, cam.right[0], cam.right[1], cam.right[2]);
    gl.uniform3f(U.up, cam.up[0], cam.up[1], cam.up[2]);
    gl.uniform3f(U.f, cam.fwd[0], cam.fwd[1], cam.fwd[2]);
    gl.uniform1f(U.tanHalf, cam.tanHalf);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, host.fb);
    gl.viewport(host.vp[0], host.vp[1], host.vp[2], host.vp[3]);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    if (host.stencil) gl.enable(gl.STENCIL_TEST);
    this.runs++;
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    for (const it of [...this.raw, ...this.dyn, this.stat]) if (it.tex) gl.deleteTexture(it.tex);
    if (this.prog) gl.deleteProgram(this.prog);
    if (this.building) { gl.deleteProgram(this.building.p); gl.deleteShader(this.building.vs); gl.deleteShader(this.building.fs); }
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
  }
}
