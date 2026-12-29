// render/spinegpu.js — (fork) the battle field's Spine units skinned and drawn on the GPU (WebGL2).
//
// pixi-spine gives every slot of every unit a Pixi Sprite or Mesh and, each frame, skins the vertices on the CPU,
// transforms them again to the screen, packs them into a batch and uploads them: at a Grand Alliance relay field (80
// units) that was about half of the frame's main-thread time (crew-docs/combat-render-gpu/report.md §2). Here the CPU
// keeps only the animation (spine-core's AnimationState and the bones' world transforms); the rest is the GPU's:
//   per skeleton data, once: render/spineskin.js's tables (every attachment's vertices as bone weights, page UVs, slot),
//     a static vertex buffer and a weights texture;
//   per frame, all units in shared float textures: bone matrices (2 texels a bone), each slot's colour and its deform
//     row (2 texels a slot), the deform offsets of the slots an animation deforms, and the draw order as one index list;
//   per unit: one draw call per run of slots with the same blend mode (a clipping attachment adds a stencil pass).
// The look is pixi-spine's own: a slot's colour is the bytes Pixi's batch packs for its Sprite / Mesh (tint × slot ×
// attachment colour through utils.rgb2hex, × alpha with Color.toPremultiplied when the page is premultiplied), its blend
// state Pixi's premultiplyBlendMode of the slot's blend mode, and the fragment stage texture × colour, as Pixi's batch
// shader. Slots the eyelid fallback or the crossfade guard hide (render/spine.js: their slot container's `visible`) stay
// hidden; a clipping attachment cuts through the stencil buffer (bit STENCIL_BIT, even-odd, restored after its end slot)
// while the actor's clipping is on.
//
//   const gpu = createSpineGpu(renderer)        // null without WebGL2 (the units then draw through pixi-spine)
//   gpu.adopt(actor)                            // a SpineActor's Spine draws through the GPU from now on (false: kept)
//   gpu.stats() ; gpu.destroy()

import { buildSkinTables, deformValues, unpackRaw, VERT_FLOATS } from './spineskin.js';
import { bakeOf, applyBaked } from './spinebake.js';

const ROW = 1024;            // texels per row of the data textures
const ROW_SHIFT = 10;
const MAX_WEIGHTS = 32;      // weight entries per vertex the shader loops over (the battle census: at most 8)
const DATA_UNITS = 4;        // texture units 0–3: bones, weights, deform, slots; the atlas pages from 4
// (fork) data textures per kind used in turn, one a flush (a frame has a few: other display objects between the units)
const DATA_RING = 8;
const MAX_PAGES = 12;        // 16 units (Pixi's own batch cap) minus the data units; more → pixi-spine draws it
const STENCIL_BIT = 0x80;    // a bit Pixi's masks (stencil levels 1, 2, …) do not reach in a field view
const CLIPPING = 6;          // spine-core 3.8 AttachmentType.Clipping
// (fork) the deform keyframes held in the models' weights textures at most (texels, RGBA32F: 32 MB); past it a slot's
// deform is copied each frame as before
const DEFORM_TEXELS_MAX = 1 << 21;
let deformTexels = 0;
const SLOT_TEXELS = 3;       // a slot's texels a frame: colour; deform base and absolute flag; baked deform frames A, B, weight
const A_W = 0, A_UV = 1;     // attribute locations (bound before linking: one VAO serves every page count)

const VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(location = 0) in vec4 aW;     // weight start, count, entry offset in the attachment, slot
layout(location = 1) in vec3 aUvP;   // page u, v, page
uniform sampler2D uBones;
uniform sampler2D uWeights;
uniform sampler2D uDeform;
uniform sampler2D uSlots;
uniform int uBoneBase;
uniform int uSlotBase;
uniform mat3 uXform;                 // skeleton px → clip
uniform float uDepthZ;               // unit plane NDC Z against board depth buffer
out vec2 vUv;
out vec4 vColor;
out float vPage;
ivec2 at(int i) { return ivec2(i & ${ROW - 1}, i >> ${ROW_SHIFT}); }
void main(void) {
  int start = int(aW.x), n = int(aW.y), rel = int(aW.z);
  int s = uSlotBase + ${SLOT_TEXELS} * int(aW.w);
  vColor = texelFetch(uSlots, at(s), 0);
  vec4 sd = texelFetch(uSlots, at(s + 1), 0);   // this frame's deform base (uDeform); .y = 1: absolute (an unweighted mesh's positions)
  vec4 sb = texelFetch(uSlots, at(s + 2), 0);   // (fork) baked deform: keyframes A and B (uWeights texels), their blend weight
  int def = int(sd.x), ka = int(sb.x), kb = int(sb.y);
  bool absDef = sd.y > 0.5;
  vec2 p = vec2(0.0);
  for (int k = 0; k < ${MAX_WEIGHTS}; k++) {
    if (k >= n) break;
    vec4 w = texelFetch(uWeights, at(start + k), 0);
    vec2 l = w.yz;
    if (ka >= 0) {
      vec2 dv = mix(texelFetch(uWeights, at(ka + rel + k), 0).xy, texelFetch(uWeights, at(kb + rel + k), 0).xy, sb.z);
      l = absDef ? dv : l + dv;
    } else if (def >= 0) { vec2 dv = texelFetch(uDeform, at(def + rel + k), 0).xy; l = absDef ? dv : l + dv; }
    int b = uBoneBase + 2 * int(w.x);
    vec4 m = texelFetch(uBones, at(b), 0);
    vec2 t = texelFetch(uBones, at(b + 1), 0).xy;
    p += (vec2(m.x * l.x + m.z * l.y, m.y * l.x + m.w * l.y) + t) * w.w;
  }
  gl_Position = vec4((uXform * vec3(p, 1.0)).xy, uDepthZ, 1.0);
  vUv = aUvP.xy;
  vPage = aUvP.z;
}`;

/** Pixi's batch fragment stage (texture × vertex colour), the page picked by vPage as BatchShaderGenerator does. */
function fragmentSource(pages) {
  let pick = '';
  for (let i = 0; i < pages; i++) {
    if (i > 0) pick += '\n  else ';
    if (i < pages - 1) pick += `if (vPage < ${i}.5)`;
    pick += ` { c = texture(uPages[${i}], vUv); }`;
  }
  return `#version 300 es
precision mediump float;
in vec2 vUv;
in vec4 vColor;
in float vPage;
uniform sampler2D uPages[${pages}];
out vec4 o;
void main(void) {
  vec4 c;
  ${pick}
  o = c * vColor;
}`;
}

const CLIP_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
const CLIP_FS = `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0); }`;

const BOARD_DEPTH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uVp;
void main() { gl_Position = uVp * vec4(aPos, 1.0); }`;
const BOARD_DEPTH_FS = `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0); }`;

/** (fork) A clip's deform timelines: slot index → (attachment → timeline). */
const deformTimelines = new WeakMap();
function deformIndex(anim) {
  let byClip = deformTimelines.get(anim);
  if (byClip) return byClip;
  byClip = new Map();
  for (const tl of anim.timelines || []) {
    if (!tl || !tl.frameVertices || !tl.attachment || !Number.isInteger(tl.slotIndex)) continue;
    let bySlot = byClip.get(tl.slotIndex);
    if (!bySlot) byClip.set(tl.slotIndex, bySlot = new Map());
    bySlot.set(tl.attachment, tl);
  }
  deformTimelines.set(anim, byClip);
  return byClip;
}

/**
 * (fork, 2026-12-13) A deformed slot of a unit posed from clip `anim`'s bake this frame. When `anim` keys the slot's
 * attachment (its deform attachment, as spine-core 3.8 matches it), the two keyframes around clip time `t` and their
 * weight — what DeformTimeline.apply computes for track 0 alone at full weight, slot.deform = prev + (next − prev) × the
 * curve's percent — go into out[o], out[o + 1] (the keyframes' first texels in the model's weights texture, held by
 * Model.deformFrames) and out[o + 2]; the shader blends them. False: not keyed by it, or not held — copied as before.
 */
export function deformKeys(m, anim, slot, att, d, t, out, o) {
  const tl = deformIndex(anim).get(slot.data.index)?.get(att.deformAttachment || att);
  if (!tl || !slot.bone.active) return false;
  const fr = tl.frames, F = fr ? fr.length : 0;
  if (!F || !(t >= fr[0])) return false;
  const E = d.unweighted ? d.vCount : d.wCount;
  const first = m.deformFrames(tl, E);
  if (first == null) return false;
  if (m.framesDirty >= 0) dirtyModels.add(m);
  if (t >= fr[F - 1]) { out[o] = out[o + 1] = first + (F - 1) * E; out[o + 2] = 0; return true; }
  let lo = 0, hi = F - 1;   // fr[lo] <= t < fr[hi] (spine-core's binarySearch: the first frame after t)
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fr[mid] <= t) lo = mid; else hi = mid; }
  out[o] = first + lo * E; out[o + 1] = first + hi * E;
  out[o + 2] = tl.getCurvePercent(lo, 1 - (t - fr[hi]) / (fr[lo] - fr[hi]));
  return true;
}
/** (fork) Models with deform keyframes not uploaded yet (SpineGpu._upload). */
const dirtyModels = new Set();

/** Whether a Pixi renderer can run the GPU path (WebGL2). */
export function spineGpuSupported(renderer) {
  const gl = renderer && renderer.gl;
  return !!gl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
}

/**
 * A slot's colour as Pixi's batch packs it for pixi-spine's Sprite / Mesh: rgb = utils.rgb2hex(tint × slot ×
 * attachment) (each channel truncated to a byte), then Color.toPremultiplied(alpha, premultiplied page): × alpha
 * rounded, alpha truncated to a byte. Written as 0…1 floats into `out` at `o`. Returns false for alpha ≤ 0 (Pixi
 * renders nothing of a container whose world alpha is 0).
 */
export function slotColor(tint, c, ac, alpha, pm, out, o) {
  if (!(alpha > 0)) return false;
  let r = byte(tint[0] * c.r * (ac ? ac.r : 1)), g = byte(tint[1] * c.g * (ac ? ac.g : 1)), b = byte(tint[2] * c.b * (ac ? ac.b : 1));
  let a = 255;
  if (alpha < 1) {
    a = (alpha * 255) | 0;
    if (pm) { r = (r * alpha + 0.5) | 0; g = (g * alpha + 0.5) | 0; b = (b * alpha + 0.5) | 0; }
  }
  out[o] = r / 255; out[o + 1] = g / 255; out[o + 2] = b / 255; out[o + 3] = a / 255;
  return true;
}

/** A channel as utils.rgb2hex writes it: × 255 truncated, within a byte. */
function byte(x) { const v = (x * 255) | 0; return v < 0 ? 0 : v > 255 ? 255 : v; }

/**
 * A growable RGBA32F texture, ROW texels wide; `buf` holds its CPU copy. (fork, 2026-12-13) With `ring` > 1 it is that
 * many GL textures used in turn (`next()` before each flush's data): a flush never writes into a texture the GPU may
 * still read for an earlier draw, which made the upload wait for the GPU.
 */
class DataTexture {
  /** @param {2 | 4} comps floats a texel: 4 = RGBA32F, 2 = RG32F (the deform offsets: x, y only) */
  constructor(comps = 4, ring = 1) {
    this.comps = comps; this.tex = null; this.rows = 0; this.buf = new Float32Array(ROW * comps);
    this.ring = Array.from({ length: ring }, () => ({ tex: null, rows: 0 }));
    this.k = 0;
  }
  /** The ring's next texture is the current one (`tex`, `rows`). */
  next() {
    this.ring[this.k].tex = this.tex; this.ring[this.k].rows = this.rows;
    this.k = (this.k + 1) % this.ring.length;
    this.tex = this.ring[this.k].tex; this.rows = this.ring[this.k].rows;
  }
  /** The GL textures are gone (context lost). */
  lost() { for (const s of this.ring) { s.tex = null; s.rows = 0; } this.tex = null; this.rows = 0; }
  /** Room for `texels` texels in `buf` (keeps the content). */
  ensure(texels) {
    const need = Math.ceil(texels / ROW) * ROW * this.comps;
    if (need <= this.buf.length) return;
    const b = new Float32Array(Math.max(need, this.buf.length * 2));
    b.set(this.buf);
    this.buf = b;
  }
  /** Upload texels [from, to) (whole rows), growing the GL texture first when needed. */
  upload(gl, from, to) {
    if (to <= from) return;
    // Pixi leaves UNPACK_PREMULTIPLY_ALPHA on after a page with alphaMode UNPACK: the browser would multiply these floats
    // (a bone's a, b, c by its d, …) by their fourth component
    unpackRaw(gl);
    const C = this.comps, fmt = C === 2 ? gl.RG : gl.RGBA, ifmt = C === 2 ? gl.RG32F : gl.RGBA32F;
    const rowsNeeded = this.buf.length / (ROW * C);
    if (!this.tex || this.rows < rowsNeeded) {
      if (!this.tex) this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, ROW, rowsNeeded, 0, fmt, gl.FLOAT, this.buf);
      this.rows = rowsNeeded;
      return;
    }
    const r0 = from >> ROW_SHIFT, r1 = (to - 1) >> ROW_SHIFT;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r0, ROW, r1 - r0 + 1, fmt, gl.FLOAT, this.buf, r0 * ROW * C);
  }
  drop(gl) {
    this.ring[this.k].tex = this.tex;
    for (const s of this.ring) { if (s.tex && gl) gl.deleteTexture(s.tex); s.tex = null; s.rows = 0; }
    this.tex = null; this.rows = 0;
  }
}

/** One skeleton data's static GPU side (shared by every unit wearing it). */
class Model {
  constructor(sd) {
    const P = globalThis.PIXI;
    this.sd = sd;
    this.t = buildSkinTables(P, sd);
    // 16-bit indices (half the per-frame index upload); a model past 65,535 vertices stays on pixi-spine (adopt)
    this.idx16 = this.t.vertCount < 65536 ? Uint16Array.from(this.t.indices) : null;
    this.refs = 0;
    this.vao = null; this.vbo = null; this.weights = null;
    // a page's alpha mode decides the colour packing and the blend table, as Pixi's batch does per texture
    this.pm = this.t.pages.map((bt) => !!bt && bt.alphaMode > 0);
    // (fork) the draw lists units of this model have drawn (SpineGpu._list): hash → [{ n, codes, runs, clip }]
    this.lists = new Map();
    let k = 0;
    for (const d of this.t.drawables.values()) d.gid = k++;
  }
  build(gl, ibo) {
    if (this.vao) return;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.t.verts, gl.STATIC_DRAW);
    const S = VERT_FLOATS * 4;
    gl.enableVertexAttribArray(A_W); gl.vertexAttribPointer(A_W, 4, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(A_UV); gl.vertexAttribPointer(A_UV, 3, gl.FLOAT, false, S, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.weights = new DataTexture();
    this.weights.ensure(this.t.weightCount);
    this.weights.buf.set(this.t.weights);
    this.weights.upload(gl, 0, Math.max(1, this.t.weightCount));
    this._resetFrames();
  }
  /** (fork) No deform keyframes held (a new weights texture). */
  _resetFrames() {
    deformTexels -= this.frameTexels || 0;
    this.frames = new Map();       // deform timeline → texel of its first keyframe in `weights` (null: not held)
    this.frameEnd = this.t.weightCount;   // the next free texel after the weights
    this.frameTexels = 0;
    this.framesDirty = -1;         // the first texel not uploaded yet (−1: all up)
  }
  /**
   * (fork, 2026-12-13) The texel of a deform timeline's first keyframe in this model's weights texture, its keyframes
   * appended there on first use (one texel per entry, .xy: an unweighted mesh's bone-space positions, a weighted one's
   * offsets — spine-core 3.8 keeps them so; frame f at first + f × entries) and uploaded with the frame's data
   * (SpineGpu._upload). Null past DEFORM_TEXELS_MAX in all or for an empty timeline.
   */
  deformFrames(tl, entries) {
    let at = this.frames.get(tl);
    if (at !== undefined) return at;
    const F = tl.frames ? tl.frames.length : 0, fv = tl.frameVertices;
    const need = F * entries;
    if (!F || !fv || fv.length < F || deformTexels + need > DEFORM_TEXELS_MAX) { this.frames.set(tl, null); return null; }
    at = this.frameEnd;
    this.weights.ensure(at + need);
    const B = this.weights.buf;
    for (let f = 0; f < F; f++) {
      const v = fv[f], o = (at + f * entries) * 4;
      if (!v || v.length < entries * 2) { this.frames.set(tl, null); return null; }
      for (let k = 0; k < entries; k++) { B[o + k * 4] = v[k * 2]; B[o + k * 4 + 1] = v[k * 2 + 1]; B[o + k * 4 + 2] = 0; B[o + k * 4 + 3] = 0; }
    }
    this.frameEnd = at + need;
    this.frameTexels += need; deformTexels += need;
    if (this.framesDirty < 0 || at < this.framesDirty) this.framesDirty = at;
    this.frames.set(tl, at);
    return at;
  }
  drop(gl) {
    if (gl && this.vao) { gl.deleteVertexArray(this.vao); gl.deleteBuffer(this.vbo); }
    this.vao = null; this.vbo = null;
    if (this.weights) this.weights.drop(gl);
    this.weights = null;
    if (this.frames) this._resetFrames();
  }
}

class SpineGpu {
  constructor(renderer) {
    const P = globalThis.PIXI;
    this.renderer = renderer;
    this.gl = renderer.gl;
    this.P = P;
    // Pixi's ObjectRenderer contract (BatchSystem.setObjectRenderer: stop() on the previous one, start() on this one)
    this.queue = [];
    this.models = new Map();     // skeleton data → Model
    this.programs = new Map();   // page count → { prog, u }
    this.building = new Map();   // page count → { prog, vs, fs }: a program warm() started, linked on first use
    this.bakeOn = true;          // (fork) baked bone poses (render/spinebake.js); app.js settings.bakeAnims false turns them off
    this.deformKeysOn = true;    // (fork) a baked unit's deforms drawn from its clip's keyframes (deformKeys); dev compare: off
    this.clipProg = null;
    this.bones = new DataTexture(4, DATA_RING); this.slots = new DataTexture(4, DATA_RING); this.deform = new DataTexture(2, DATA_RING);
    // (fork, 2026-12-13) the index buffer keeps every draw list a unit has drawn (_list), each written and uploaded once:
    // a unit whose attachments, draw order, blend modes and clips are those of an earlier frame draws that list again,
    // only its bones, slot colours and deforms are packed. 16-bit indices (a model has fewer than 65,536 vertices: Model)
    this.idx = new Uint16Array(1 << 16);
    this.lcur = 0; this.lsent = 0;          // indices written / uploaded
    this.codes = new Int32Array(512); this.cds = [];   // the unit being packed: its list's codes, their drawables,
    this.cn = 0; this.ch = 0;                           // their count and hash (FNV-1a over the codes)
    this._put = (c, d) => {
      if (this.cn === this.codes.length) { const b = new Int32Array(this.cn * 2); b.set(this.codes); this.codes = b; }
      this.codes[this.cn] = c; this.cds[this.cn++] = d;
      this.ch = Math.imul(this.ch ^ c, 16777619);
    };
    this.ibo = null; this.iboSize = 0;
    this.clipVao = null; this.clipBuf = null;
    this.clipPts = new Float32Array(64);
    this.recs = [];
    this.at = { bones: 0, slots: 0, deform: 0, idx: 0 };       // this frame's cursors (texels / indices)
    this.sent = { bones: 0, slots: 0, deform: 0, idx: 0 };     // what is uploaded already
    this.blend = P.utils.premultiplyBlendMode;
    this.hasDepth = !!(renderer.gl.getContextAttributes && renderer.gl.getContextAttributes()?.depth);
    this._depthProg = null; this._depthVpLoc = null;
    this._depthVao = null; this._depthVbo = null; this._depthIbo = null;
    this._depthVersion = -1; this._depthIdxCount = 0; this._depthIdxType = 0;
    this._depthVp = null; this._depthFrame = -1; this._depthDrawnFrame = -1;
    this.counts = { frames: 0, units: 0, draws: 0, flushes: 0, fallback: 0, models: 0, deformKeyed: 0, deformCopied: 0 };
    this._prerender = { prerender: () => this._newFrame() };
    this._ctx = { contextChange: () => this._lost() };
    renderer.runners.prerender.add(this._prerender);
    renderer.runners.contextChange.add(this._ctx);
  }

  // ---- Pixi ObjectRenderer -------------------------------------------------------------------------------------

  start() {}
  stop() { this.flush(); }
  render(spine) { this.queue.push(spine); }

  flush() {
    if (!this.queue.length) return;
    const gl = this.gl, r = this.renderer;
    try {
      gl.bindVertexArray(null);   // the element-buffer binding below must not land in a VAO Pixi has bound
      this._ensureGl();
      // this flush's data from texel 0 of the rings' next textures (DataTexture)
      const a = this.at, s = this.sent;
      a.bones = a.slots = a.deform = 0;
      s.bones = s.slots = s.deform = 0;
      this.bones.next(); this.slots.next(); this.deform.next();
      this.recs.length = 0;
      for (const sp of this.queue) { const rec = this._pack(sp); if (rec) this.recs.push(rec); }
      this._upload();
      this._draw();
      this.counts.flushes++;
    } catch (err) {
      if (!this._warned) { this._warned = true; console.error('[spinegpu] draw failed', err); }
    } finally {
      this.queue.length = 0;
      this._resetPixi(r);
    }
  }

  // ---- adopting units ------------------------------------------------------------------------------------------

  /**
   * Draw this SpineActor's skeleton on the GPU from now on: its Spine keeps the skeleton and the animation state, poses
   * on update (no per-slot meshes), and renders through this object renderer. False (and nothing changed) when the
   * skeleton needs more atlas pages than one draw can sample.
   */
  adopt(actor) {
    const sp = actor && actor.spine;
    if (!sp || sp.__gpu || !sp.spineData) return false;
    let m = this.models.get(sp.spineData);
    if (!m) {
      try { m = new Model(sp.spineData); } catch (err) { console.warn('[spinegpu] model failed', err); return false; }
      if (m.t.pages.length > MAX_PAGES || m.t.pages.some((bt) => !bt) || !m.idx16) { this.counts.fallback++; return false; }
      this.models.set(sp.spineData, m);
      this.counts.models = this.models.size;
    }
    m.refs++;
    sp.__gpu = { model: m, actor };
    const self = this;
    const boxes = sp.slotContainers || [];
    const Container = this.P.Container;
    // spine-core's own steps (pixi-spine's Spine.update without its per-slot Sprite / Mesh work); a slot container
    // shows exactly when its slot has an attachment, as pixi-spine sets it, so the eyelid fallback and the crossfade
    // guard (render/spine.js) can hide one for the frame
    // (fork) the bones from the clip's baked poses where that is exact (render/spinebake.js), else posed as spine-core poses
    const bake = this.bakeOn ? bakeOf(sp.spineData, sp.skeleton && sp.skeleton.constructor) : null;
    const g = sp.__gpu;
    sp.update = function update(dt) {
      this.state.update(dt);
      if (!applyBaked(this.state, this.skeleton, bake)) {
        this.state.apply(this.skeleton);
        this.skeleton.updateWorldTransform();
        g.dAnim = null;
      } else {
        // (fork) the clip and its time this frame: the deforms it keys can be drawn from its keyframes (_pack)
        const e = this.state.tracks[0];
        g.dAnim = e.animation; g.dTime = e.getAnimationTime();
      }
      const slots = this.skeleton.slots;
      for (let i = 0; i < slots.length; i++) { const b = boxes[i]; if (b) b.visible = !!slots[i].attachment; }
    };
    // the slot containers leave the display list: Pixi walks, transforms and renders none of them
    sp.removeChildren();
    sp.interactiveChildren = false;
    sp._render = function _render(renderer) {
      renderer.batch.setObjectRenderer(self);
      self.render(this);
    };
    sp._calculateBounds = function _calculateBounds() { self._bounds(this); };
    const destroy = sp.destroy.bind(sp);
    sp.destroy = function (options) {
      const g = this.__gpu;
      if (g) { this.__gpu = null; self._release(g.model); }
      // the slot containers back as children, so pixi-spine's own destroy frees them (once) as it would have
      for (const b of boxes) { if (b && !b.destroyed && !b.parent) Container.prototype.addChild.call(this, b); }
      destroy(options);
    };
    return true;
  }

  /**
   * (fork) Make a skeleton ready before its first unit appears (render/warm.js): its weight tables, the program of its
   * page count (compiled in the background: the browser compiles until something asks for the result) and its atlas
   * pages on the GPU. Holds the model until unwarm(); false when the GPU path would not draw it.
   */
  warm(sd) {
    if (!sd) return false;
    let m = this.models.get(sd);
    if (!m) {
      try { m = new Model(sd); } catch { return false; }
      if (m.t.pages.length > MAX_PAGES || m.t.pages.some((bt) => !bt) || !m.idx16) return false;
      this.models.set(sd, m);
      this.counts.models = this.models.size;
    }
    m.refs++;
    this._beginProgram(Math.max(1, m.t.pages.length));
    const tex = this.renderer.texture, uid = this.renderer.CONTEXT_UID;
    for (const bt of m.t.pages) if (bt.valid && !bt._glTextures?.[uid]) tex.bind(bt, 0);
    return true;
  }

  /** Let go of a model warm() held (a unit drawing it keeps its own hold). */
  unwarm(sd) {
    const m = sd && this.models.get(sd);
    if (m) this._release(m);
  }

  _release(m) {
    if (--m.refs > 0) return;
    m.drop(this.gl);
    this.models.delete(m.sd);
    this.counts.models = this.models.size;
  }

  /** Bounds of the drawn attachments (rarely asked: getBounds / getLocalBounds). */
  _bounds(sp) {
    const sk = sp.skeleton;
    if (!sk) return;
    const boxes = sp.slotContainers || [];
    let buf = this._bbuf || (this._bbuf = new Float32Array(256));
    for (const slot of sk.drawOrder) {
      const att = slot.attachment;
      if (!att || att.type === CLIPPING || (boxes[slot.data.index] && !boxes[slot.data.index].visible)) continue;
      let n = 0;
      if (att.type === 0 && typeof att.computeWorldVertices === 'function') {
        if (typeof att.updateOffset === 'function' && !att.offset?.some((v) => v)) att.updateOffset();
        att.computeWorldVertices(slot, buf, 0, 2); n = 8;
      } else if (att.worldVerticesLength > 0 && typeof att.computeWorldVertices === 'function') {
        n = att.worldVerticesLength;
        if (buf.length < n) buf = this._bbuf = new Float32Array(n);
        att.computeWorldVertices(slot, 0, n, buf, 0, 2);
      }
      if (n) sp._bounds.addVerticesMatrix(sp.worldTransform, buf, 0, n);
    }
  }

  // ---- one frame -----------------------------------------------------------------------------------------------

  _newFrame() {
    const a = this.at, s = this.sent;
    a.bones = a.slots = a.deform = a.idx = 0;
    s.bones = s.slots = s.deform = s.idx = 0;
    // the kept lists past LIST_CAP indices (lists of skeletons gone, rare attachment states): written again as drawn
    if (this.lcur > LIST_CAP) this._dropLists();
    this.counts.frames++;
  }

  _dropLists() {
    for (const m of this.models.values()) m.lists.clear();
    this.lcur = 0; this.lsent = 0;
  }

  _ensureGl() {
    const gl = this.gl;
    if (!this.ibo) { this.ibo = gl.createBuffer(); this.iboSize = 0; }
    if (!this.clipVao) {
      this.clipVao = gl.createVertexArray();
      this.clipBuf = gl.createBuffer();
      gl.bindVertexArray(this.clipVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clipBuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  /** (fork) Compile and link a program without asking for the result: the browser builds it meanwhile (warm()). */
  _beginProgram(pages) {
    if (this.programs.has(pages) || this.building.has(pages)) return;
    const gl = this.gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, fragmentSource(pages));
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    for (const [name, loc] of [['aW', A_W], ['aUvP', A_UV]]) gl.bindAttribLocation(prog, loc, name);
    gl.linkProgram(prog);
    this.building.set(pages, { prog, vs, fs });
  }

  _program(pages) {
    let p = this.programs.get(pages);
    if (p) return p;
    const gl = this.gl;
    let prog;
    const b = this.building.get(pages);
    if (b) {
      this.building.delete(pages);
      if (!gl.getProgramParameter(b.prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(b.prog) || gl.getShaderInfoLog(b.vs) || gl.getShaderInfoLog(b.fs);
        throw new Error('[spinegpu] ' + log);
      }
      gl.deleteShader(b.vs); gl.deleteShader(b.fs);
      prog = b.prog;
    } else prog = link(gl, VS, fragmentSource(pages), [['aW', A_W], ['aUvP', A_UV]]);
    const u = (n) => gl.getUniformLocation(prog, n);
    p = { prog, u: { bones: u('uBones'), weights: u('uWeights'), deform: u('uDeform'), slots: u('uSlots'), boneBase: u('uBoneBase'), slotBase: u('uSlotBase'), xform: u('uXform'), depthZ: u('uDepthZ'), pages: u('uPages') } };
    gl.useProgram(prog);
    gl.uniform1i(p.u.bones, 0); gl.uniform1i(p.u.weights, 1); gl.uniform1i(p.u.deform, 2); gl.uniform1i(p.u.slots, 3);
    gl.uniform1iv(p.u.pages, Int32Array.from({ length: pages }, (_, i) => DATA_UNITS + i));
    this.programs.set(pages, p);
    return p;
  }

  /** This frame's data of one unit: bones, slot colours, deforms and its indices; the draw runs. */
  _pack(sp) {
    const g = sp.__gpu;
    if (!g || !sp.skeleton) return null;
    const m = g.model, sk = sp.skeleton, t = m.t, at = this.at;
    if (!m.vao) m.build(this.gl, this.ibo);
    // bones (pixi-spine keeps each bone's world transform in `matrix`, y-down applied)
    const bones = sk.bones, boneBase = at.bones;
    this.bones.ensure(boneBase + bones.length * 2);
    const B = this.bones.buf;
    for (let i = 0, o = boneBase * 4; i < bones.length; i++, o += 8) {
      const x = bones[i].matrix;
      B[o] = x.a; B[o + 1] = x.b; B[o + 2] = x.c; B[o + 3] = x.d; B[o + 4] = x.tx; B[o + 5] = x.ty;
    }
    at.bones += bones.length * 2;
    // slots in draw order
    const slots = sk.slots, slotBase = at.slots;
    at.slots += slots.length * SLOT_TEXELS;
    // (fork) a unit posed from its clip's bake this frame (sp.update): that clip's deform keys can be drawn from the
    // weights texture (deformKeys) instead of copying the slot's deform
    const bakedClip = this.deformKeysOn ? g.dAnim || null : null, bakedT = g.dTime;
    this.slots.ensure(at.slots);
    const S = this.slots.buf;
    const order = sk.drawOrder, boxes = sp.slotContainers || [];
    const tint = sp.tintRgb || ONE, wa = sp.worldAlpha;
    const clipOn = g.actor ? g.actor.clipOn !== false : true;
    const spotSlot = g.actor?.inspectSpotlightSlot;
    const spotDim = spotSlot != null ? Math.max(0.02, Math.min(1, g.actor?.inspectDimAlpha ?? 0.12)) : 1;
    const rec = { sp, m, boneBase, slotBase, depthZ: Number.isFinite(g.depthZ) ? g.depthZ : null, runs: null };
    let clipEnd = null;
    // this frame's draw list as codes (a drawn slot: drawable id × 256 + blend mode; a clip's start: −2 − its slot
    // index; a clip's end: −1) and their hash; the indices and runs come from the list kept for those codes (_list)
    this.cn = 0; this.ch = 0x811c9dc5;
    const put = this._put;
    for (let pos = 0; pos < order.length; pos++) {
      const slot = order[pos];
      const att = slot.attachment;
      const box = boxes[slot.data.index];
      if (att && slot.bone.active && (!box || box.visible)) {
        if (att.type === CLIPPING) {
          // a clip without an end slot, or ending at its own slot, cuts to the end of the draw order: spine-core's
          // clipEnd is never reached for it (the clip slot itself is skipped), and pixi-spine draws it so
          if (clipOn && !clipEnd) { put(-2 - slot.data.index, null); clipEnd = att.endSlot && att.endSlot !== slot.data ? att.endSlot : TO_END; continue; }
        } else {
          const d = t.drawables.get(att);
          const so = (slotBase + slot.data.index * SLOT_TEXELS) * 4;
          const pm = m.pm[d ? d.page : 0];
          const spotMul = (spotSlot != null && slot.data.index !== spotSlot) ? spotDim : 1;
          if (d && slotColor(tint, slot.color, att.color, wa * slot.color.a * (att.color ? att.color.a : 1) * spotMul, pm, S, so)) {
            // deform (spine-core 3.8: slot.deform holds this attachment's values when it is deformed)
            const def = slot.deform;
            S[so + 8] = -1;
            if (def && def.length && d.att.vertices && def.length >= (d.unweighted ? d.vCount : d.wCount) * 2) {
              S[so + 5] = d.unweighted ? 1 : 0;   // .y = 1: an unweighted mesh's values are positions, not offsets
              if (bakedClip && deformKeys(m, bakedClip, slot, att, d, bakedT, S, so + 8)) {
                S[so + 4] = -1;
                this.counts.deformKeyed++;
              } else {
                const base = at.deform;
                at.deform += d.wCount;
                this.deform.ensure(at.deform);
                deformValues(d, def, this.deform.buf, base);   // (fork) the values as they are, one copy
                S[so + 4] = base;
                this.counts.deformCopied++;
              }
            } else { S[so + 4] = -1; S[so + 5] = 0; }
            put(d.gid * 256 + (this.blend[pm ? 1 : 0][slot.blendMode | 0] & 255), d);
          }
        }
      }
      if (clipEnd && slot.data === clipEnd) { put(-1, null); clipEnd = null; }
    }
    if (clipEnd) put(-1, null);
    const e = this._list(m, this.codes, this.cds, this.cn, this.ch >>> 0);
    at.idx += e.count;
    // a clip's run names this unit's own slot and its clipping attachment
    rec.runs = e.clip ? e.runs.map((r) => (r.clipSlot >= 0 ? { clip: sk.slots[r.clipSlot].attachment, slot: sk.slots[r.clipSlot] } : r)) : e.runs;
    return rec;
  }

  /**
   * The kept draw list of these codes for model m, else a new one: its indices written after the kept ones (uploaded
   * by _upload), its runs — one per stretch of drawn slots with one blend mode, a clip's start and end between — as
   * the per-frame list made them.
   */
  _list(m, codes, ds, n, h) {
    let bucket = m.lists.get(h);
    if (bucket) {
      for (const e of bucket) {
        if (e.n !== n) continue;
        const c = e.codes;
        let k = 0;
        while (k < n && c[k] === codes[k]) k++;
        if (k === n) return e;
      }
    } else m.lists.set(h, bucket = []);
    let total = 0;
    for (let k = 0; k < n; k++) if (codes[k] >= 0) total += ds[k].iCount;
    if (this.idx.length < this.lcur + total) {
      const b = new Uint16Array(Math.max(this.idx.length * 2, this.lcur + total));
      b.set(this.idx.subarray(0, this.lcur));
      this.idx = b;
    }
    const I = this.idx, runs = [];
    let run = null, clip = false;
    for (let k = 0; k < n; k++) {
      const c = codes[k];
      if (c === -1) { runs.push(CLIP_END); run = null; continue; }
      if (c < -1) { runs.push({ clipSlot: -2 - c }); run = null; clip = true; continue; }
      const d = ds[k], mode = c & 255;
      I.set(d.iv || (d.iv = m.idx16.subarray(d.iStart, d.iStart + d.iCount)), this.lcur);
      if (run && run.mode === mode) run.count += d.iCount;
      else { run = { first: this.lcur, count: d.iCount, mode }; runs.push(run); }
      this.lcur += d.iCount;
    }
    const e = { n, codes: codes.slice(0, n), runs, clip, count: total };
    bucket.push(e);
    return e;
  }

  _upload() {
    const gl = this.gl, a = this.at, s = this.sent;
    // (fork) deform keyframes newly held in models' weights textures (Model.deformFrames): once each
    for (const m of dirtyModels) {
      if (m.weights && m.framesDirty >= 0) m.weights.upload(gl, m.framesDirty, m.frameEnd);
      m.framesDirty = -1;
    }
    dirtyModels.clear();
    this.bones.upload(gl, s.bones, a.bones); s.bones = a.bones;
    this.slots.upload(gl, s.slots, a.slots); s.slots = a.slots;
    if (a.deform > s.deform) { this.deform.upload(gl, s.deform, a.deform); s.deform = a.deform; }
    else if (!this.deform.tex) this.deform.upload(gl, 0, 1);
    // only the lists new since the last upload (_list); a grown buffer goes up whole
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    if (this.iboSize < this.idx.byteLength) {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.idx, gl.STATIC_DRAW);
      this.iboSize = this.idx.byteLength;
    } else if (this.lcur > this.lsent) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, this.lsent * 2, this.idx, this.lsent, this.lcur - this.lsent);
    this.lsent = this.lcur;
    s.idx = a.idx;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  setSceneDepth(geom) {
    if (!this.hasDepth) return;
    if (!geom || !geom.position || !geom.index || !geom.index.length) {
      this._depthIdxCount = 0;
      this._depthVersion = -1;
      return;
    }
    const ver = geom.version ?? 0;
    if (ver === this._depthVersion && this._depthIdxCount > 0) return;
    const gl = this.gl;
    if (!this._depthProg) {
      this._depthProg = link(gl, BOARD_DEPTH_VS, BOARD_DEPTH_FS, [['aPos', 0]]);
      this._depthVpLoc = gl.getUniformLocation(this._depthProg, 'uVp');
    }
    if (!this._depthVao) {
      this._depthVao = gl.createVertexArray();
      this._depthVbo = gl.createBuffer();
      this._depthIbo = gl.createBuffer();
      gl.bindVertexArray(this._depthVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._depthVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._depthIbo);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this._depthVbo);
    gl.bufferData(gl.ARRAY_BUFFER, geom.position, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._depthIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.index, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this._depthIdxCount = geom.index.length | 0;
    this._depthIdxType = geom.index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    this._depthVersion = ver;
    this._depthDrawnFrame = -1;
  }

  setFrameDepth(vpBoard, frameNo) {
    this._depthVp = vpBoard || null;
    this._depthFrame = frameNo | 0;
  }

  _runDepthPrepass() {
    if (!this.hasDepth || !this._depthProg || !this._depthIdxCount || !this._depthVp) return;
    if (this._depthDrawnFrame === this._depthFrame) return;
    const gl = this.gl;
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this._depthProg);
    gl.uniformMatrix4fv(this._depthVpLoc, false, this._depthVp);
    gl.colorMask(false, false, false, false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 2);
    gl.bindVertexArray(this._depthVao);
    gl.drawElements(gl.TRIANGLES, this._depthIdxCount, this._depthIdxType, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    this._depthDrawnFrame = this._depthFrame;
  }

  _draw() {
    const gl = this.gl, r = this.renderer;
    const anyDepth = this.hasDepth && this._depthIdxCount > 0 && !!this._depthVp && this.recs.some((rec) => rec.depthZ != null);
    if (anyDepth) this._runDepthPrepass();
    const tex = r.texture;
    // the data textures on units 0–3 (Pixi is told below: its record of those units is reset after the flush)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.bones.tex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.deform.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.slots.tex);
    tex.currentLocation = -1;
    r.state.setBlend(true);
    r.state.setDepthTest(false);
    r.state.setCullFace(false);
    const proj = r.projection.projectionMatrix;
    const X = this._x || (this._x = new Float32Array(9));
    const M = this._m || (this._m = new this.P.Matrix());
    let prog = null, weights = null;
    for (const rec of this.recs) {
      const m = rec.m, t = m.t;
      const p = this._program(Math.max(1, t.pages.length));
      if (p !== prog) { prog = p; gl.useProgram(p.prog); }
      if (m.weights !== weights) {
        weights = m.weights;
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, weights.tex);
        tex.currentLocation = -1;
      }
      for (let i = 0; i < t.pages.length; i++) tex.bind(t.pages[i], DATA_UNITS + i);
      gl.bindVertexArray(m.vao);
      M.copyFrom(proj).append(rec.sp.worldTransform);
      X[0] = M.a; X[1] = M.b; X[2] = 0; X[3] = M.c; X[4] = M.d; X[5] = 0; X[6] = M.tx; X[7] = M.ty; X[8] = 1;
      gl.uniformMatrix3fv(p.u.xform, false, X);
      gl.uniform1i(p.u.boneBase, rec.boneBase);
      gl.uniform1i(p.u.slotBase, rec.slotBase);
      const useDepth = anyDepth && rec.depthZ != null;
      if (useDepth) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        gl.uniform1f(p.u.depthZ, rec.depthZ);
      } else {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.uniform1f(p.u.depthZ, 0.0);
      }
      let clip = null;
      for (const run of rec.runs) {
        if (run.clip) {
          if (useDepth) gl.disable(gl.DEPTH_TEST);
          clip = this._clipStart(run.clip, run.slot, M) ? run : null;
          gl.useProgram(p.prog); gl.bindVertexArray(m.vao);
          if (useDepth) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); }
          continue;
        }
        if (run.clipEnd) {
          if (clip) {
            if (useDepth) gl.disable(gl.DEPTH_TEST);
            this._clipEnd();
            gl.useProgram(p.prog); gl.bindVertexArray(m.vao);
            if (useDepth) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); }
          }
          clip = null; continue;
        }
        r.state.setBlendMode(run.mode);
        gl.drawElements(gl.TRIANGLES, run.count, gl.UNSIGNED_SHORT, run.first * 2);
        this.counts.draws++;
      }
      if (clip) {
        if (useDepth) gl.disable(gl.DEPTH_TEST);
        this._clipEnd();
      }
      this.counts.units++;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    r.state.setDepthTest(false);
    gl.bindVertexArray(null);
  }

  /** Stencil bit STENCIL_BIT = inside the clipping polygon (even-odd through INVERT: concave polygons too). */
  _clipStart(clip, slot, M) {
    const gl = this.gl, r = this.renderer;
    if (r.stencil && r.stencil.getStackLength && r.stencil.getStackLength() > 0) return false;   // inside a Pixi mask
    const n = clip.worldVerticesLength | 0, pts = n >> 1;
    if (pts < 3) return false;
    const w = this._cw && this._cw.length >= n ? this._cw : (this._cw = new Float32Array(n));
    clip.computeWorldVertices(slot, 0, n, w, 0, 2);
    const need = (pts - 2) * 6;
    if (this.clipPts.length < need) this.clipPts = new Float32Array(need);
    const T = this.clipPts;
    const cx = (i) => M.a * w[i * 2] + M.c * w[i * 2 + 1] + M.tx;
    const cy = (i) => M.b * w[i * 2] + M.d * w[i * 2 + 1] + M.ty;
    let o = 0;
    for (let i = 1; i < pts - 1; i++) { T[o++] = cx(0); T[o++] = cy(0); T[o++] = cx(i); T[o++] = cy(i); T[o++] = cx(i + 1); T[o++] = cy(i + 1); }
    this._clipCount = o / 2;
    if (!this.clipProg) this.clipProg = link(gl, CLIP_VS, CLIP_FS, [['aPos', 0]]);
    gl.useProgram(this.clipProg);
    gl.bindVertexArray(this.clipVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.clipBuf);
    gl.bufferData(gl.ARRAY_BUFFER, T.subarray(0, o), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this._stencilPolygon();
    gl.stencilFunc(gl.EQUAL, STENCIL_BIT, STENCIL_BIT);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.stencilMask(0);
    return true;
  }

  /** The polygon's bit back to 0 (the same triangles inverted again): no stencil clear. */
  _clipEnd() {
    const gl = this.gl;
    gl.useProgram(this.clipProg);
    gl.bindVertexArray(this.clipVao);
    this._stencilPolygon();
    gl.disable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);
  }

  _stencilPolygon() {
    const gl = this.gl;
    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, STENCIL_BIT);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
    gl.stencilMask(STENCIL_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, this._clipCount);
    gl.colorMask(true, true, true, true);
  }

  /** Pixi's cached GL state after our raw calls (as render/vfx/system.js resetPixi). */
  _resetPixi(r) {
    try { r.shader.reset(); } catch { /* ignore */ }
    try { r.geometry.reset(); } catch { /* ignore */ }
    try { r.texture.reset(); } catch { /* ignore */ }
    try { r.state.reset(); } catch { /* ignore */ }
  }

  /** WebGL context restored: every GL object is gone; rebuilt on the next draw. */
  _lost() {
    this.gl = this.renderer.gl;
    for (const m of this.models.values()) { m.vao = null; m.vbo = null; m.weights = null; }
    this.programs.clear();
    this.building.clear();
    this.clipProg = null; this.clipVao = null; this.clipBuf = null; this.ibo = null; this.iboSize = 0;
    this._depthProg = null; this._depthVpLoc = null; this._depthVao = null; this._depthVbo = null; this._depthIbo = null;
    this._depthVersion = -1; this._depthIdxCount = 0; this._depthDrawnFrame = -1;
    this._dropLists();   // the kept lists were in the lost index buffer
    this.bones.lost(); this.slots.lost(); this.deform.lost();
  }

  stats() {
    return { ...this.counts, bonesKB: Math.round(this.at.bones * 16 / 1024), slotsKB: Math.round(this.at.slots * 16 / 1024), deformKB: Math.round(this.at.deform * 8 / 1024), indices: this.at.idx, keptIndices: this.lcur };
  }

  destroy() {
    const gl = this.gl, r = this.renderer;
    try { r.runners.prerender.remove(this._prerender); r.runners.contextChange.remove(this._ctx); } catch { /* ignore */ }
    if (!gl || gl.isContextLost?.()) return;
    for (const m of this.models.values()) m.drop(gl);
    this.models.clear();
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    for (const b of this.building.values()) { gl.deleteProgram(b.prog); gl.deleteShader(b.vs); gl.deleteShader(b.fs); }
    this.building.clear();
    this.programs.clear();
    if (this.clipProg) gl.deleteProgram(this.clipProg);
    if (this.clipVao) gl.deleteVertexArray(this.clipVao);
    if (this.clipBuf) gl.deleteBuffer(this.clipBuf);
    if (this.ibo) gl.deleteBuffer(this.ibo);
    if (this._depthProg) gl.deleteProgram(this._depthProg);
    if (this._depthVao) gl.deleteVertexArray(this._depthVao);
    if (this._depthVbo) gl.deleteBuffer(this._depthVbo);
    if (this._depthIbo) gl.deleteBuffer(this._depthIbo);
    this.bones.drop(gl); this.slots.drop(gl); this.deform.drop(gl);
  }
}

const ONE = new Float32Array([1, 1, 1]);
const TO_END = Object.freeze({});   // a clip's end that no slot reaches: it cuts to the end of the draw order
const CLIP_END = Object.freeze({ clipEnd: true });
// (fork) kept draw lists up to this many indices (2 MB); past it they are dropped at a frame's start and written again
// as units draw them (a battle's set: 45,507 indices drawn a frame at the Grand Alliance relay, spineGpu.stats)
const LIST_CAP = 1 << 20;

function link(gl, vs, fs, attribs) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('[spinegpu] ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  for (const [name, loc] of attribs) gl.bindAttribLocation(p, loc, name);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('[spinegpu] ' + gl.getProgramInfoLog(p));
  return p;
}

/** The GPU renderer of a field view's Pixi renderer, or null without WebGL2. */
export function createSpineGpu(renderer) {
  if (!spineGpuSupported(renderer) || !globalThis.PIXI) return null;
  return new SpineGpu(renderer);
}
