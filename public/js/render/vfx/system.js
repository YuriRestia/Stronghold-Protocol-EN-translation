// render/vfx/system.js — the official battle effects layer (设置「官方特效」; client docs: the fx layer, DESIGN §33):
// owns the effect instances, their library (render/vfx/library.js) and the WebGL2 renderer (render/vfx/gl.js), and
// draws them as two Pixi display objects of the field view — a ground pass under the units (flat ranges / decals) and
// an over pass above them — with the shared battle camera (render/projection.js; the prefabs are authored for it).
// Verified standing backgrounds can instead draw inside their owner's root, before its body but after its tile row.
//
//   const ofx = new OfficialFx({ P, renderer, assets, cam, heightAt })
//   ofx.ground / ofx.over                       Pixi containers to add to the layers (they draw through raw GL)
//   ofx.setTier('off' | 'lite' | 'full')        精简 = half-size textures, emission × 0.5, FxLODSetting, exotic
//                                                shaders fall back (render/vfx/materials.js)
//   await ofx.init() → ofx.available             the extracted effects exist (data/local-fx.json lists prefabs)
//   ofx.spawn(key, place, opts) → handle         handle.effect (once loaded), handle.stop(o), handle.kill(), handle.place(o)
//   ofx.update(dt)                               battle seconds (paused battle: 0)
//   ofx.clear(); ofx.stats(); ofx.destroy()
//
// Pooling and caps: compiled prefabs are shared (library); instances are cheap records over them. The live effects are
// capped per tier (MAX_EFFECTS) and so is the sum of live particles (MAX_PARTICLES): past it, new one-shot effects are
// skipped (loops and projectiles still start). A prefab not loaded yet starts when it arrives if that is within
// LATE_START s (else a one-shot is dropped); the battle's units preload their effects at the prep → battle switch.
// (fork) Crowd budget: the field view reports its animated units (setCrowd, render/app.js). Past CROWD_UNITS — a
// Grand Alliance relay field, a big boss fight — a one-shot that repeats on the same unit within CROWD_MERGE_S plays
// once (the first one stands for both: an Agile stack's fast hits on one target), and new one-shots stop at
// CROWD_PARTICLES live particles instead of MAX_PARTICLES. Loops, projectiles and other important effects never wait.
// Effects never touch the sim: they only read the views (render/vfx/wiring.js).

import { FxLibrary } from './library.js';
import { FxGL } from './gl.js';
import { Effect } from './effect.js';
import { FrameData, cameraBasis } from './geom.js';
import { mat4, mat4Mul } from './math.js';

export const TIERS = Object.freeze(['off', 'lite', 'full']);
export const MAX_EFFECTS = Object.freeze({ lite: 90, full: 220 });
export const MAX_PARTICLES = Object.freeze({ lite: 2500, full: 6000 });
/** (fork) Animated units on the field from which the crowd budget applies. */
export const CROWD_UNITS = 60;
/** (fork) Live particles past which a crowded field starts no new one-shot. */
export const CROWD_PARTICLES = Object.freeze({ lite: 800, full: 1200 });
/** (fork) Battle seconds in which a crowded field plays a one-shot only once per unit it lands on. */
export const CROWD_MERGE_S = 0.1;
/** Battle seconds a pending one-shot may start late (its prefab still loading) before it is dropped. */
export const LATE_START = 0.6;
/** Finished instances kept per prefab for reuse (at most; `_preloadCnt` sets the share of each). */
export const POOL_MAX = 12;
/** Battle seconds a one-shot without an authored duration (it loops) may play before it is stopped. */
export const ONE_SHOT_TTL = 4;
/** Battle seconds a looping effect nobody owns lasts at most (the wiring stops a cast loop at its end event). */
export const LOOP_TTL = 8;
/** Real milliseconds per frame spent compiling programs / uploading textures ahead of their first draw. */
export const WARM_MS = 2;

/** Unity battle frame → board frame (x + 10, y + 9, −z) as a column-major matrix. */
const U2B = (() => { const m = mat4(); m[10] = -1; m[12] = 10; m[13] = 9; return m; })();

/**
 * View-projection of a projection.js Camera for a W × H CSS px viewport (board frame → clip space), exactly
 * Camera.project's pinhole with an OpenGL depth range [near, far] along the view axis.
 */
export function boardViewProj(cam, W, H, near = 0.5, far = 80, out = mat4()) {
  const t = cam.tilt * Math.PI / 180, s = Math.sin(t), c = Math.cos(t);
  const k = cam.scale * cam.dist;
  const P = cam.position();
  const ax = 2 * cam.cx / W - 1, ay = 1 - 2 * cam.cy / H;
  const A = (far + near) / (far - near), B = -2 * far * near / (far - near);
  // rows: x = (2k/W)·r + ax·f, y = (2k/H)·u + ay·f, z = A·f (+B), w = f; with r = (1,0,0), u = (0,c,s), f = (0,s,−c)
  const rx = [2 * k / W, ax * s, -ax * c];
  const ry = [0, (2 * k / H) * c + ay * s, (2 * k / H) * s - ay * c];
  const rz = [0, A * s, -A * c];
  const rw = [0, s, -c];
  const dot = (r) => r[0] * P.x + r[1] * P.y + r[2] * P.z;
  out[0] = rx[0]; out[4] = rx[1]; out[8] = rx[2]; out[12] = -dot(rx);
  out[1] = ry[0]; out[5] = ry[1]; out[9] = ry[2]; out[13] = -dot(ry);
  out[2] = rz[0]; out[6] = rz[1]; out[10] = rz[2]; out[14] = -dot(rz) + B;
  out[3] = rw[0]; out[7] = rw[1]; out[11] = rw[2]; out[15] = -dot(rw);
  return out;
}

/** The same for points in the Unity battle frame. */
export function unityViewProj(cam, W, H, near, far, out = mat4()) {
  return mat4Mul(boardViewProj(cam, W, H, near, far, _vpb), U2B, out);
}
const _vpb = mat4();

const noTest = new WeakMap();
/**
 * (fork) A material without its depth test against the board, for an effect spawned with `onBody`: one that lies on its
 * unit's own drawn body, which the board never hides (the Steam Knight's pile swings back over the raised tiles).
 */
function untested(mat) {
  let m = noTest.get(mat);
  if (!m) noTest.set(mat, m = { ...mat, state: { ...mat.state, zTest: null } });
  return m;
}

/** Board heightfield triangles (tile tops + the walls of raised tiles) for the depth pre-pass. */
export function heightfield(heightAt, rows = 19, cols = 21, bias = 0.02) {
  const out = [];
  const h = (r, c) => (r < 0 || c < 0 || r >= rows || c >= cols ? 0 : Math.max(0, Number(heightAt(r, c)) || 0));
  const quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const z = h(r, c) - bias;
    quad([c - 0.5, r - 0.5, z], [c + 0.5, r - 0.5, z], [c + 0.5, r + 0.5, z], [c - 0.5, r + 0.5, z]);
    // walls towards lower neighbours (front and sides: the camera looks from −y)
    for (const [dr, dc] of [[-1, 0], [0, -1], [0, 1], [1, 0]]) {
      const zn = h(r + dr, c + dc) - bias;
      if (zn >= z - 1e-3) continue;
      if (dr === -1) quad([c - 0.5, r - 0.5, zn], [c + 0.5, r - 0.5, zn], [c + 0.5, r - 0.5, z], [c - 0.5, r - 0.5, z]);
      else if (dr === 1) quad([c - 0.5, r + 0.5, zn], [c + 0.5, r + 0.5, zn], [c + 0.5, r + 0.5, z], [c - 0.5, r + 0.5, z]);
      else if (dc === -1) quad([c - 0.5, r - 0.5, zn], [c - 0.5, r + 0.5, zn], [c - 0.5, r + 0.5, z], [c - 0.5, r - 0.5, z]);
      else quad([c + 0.5, r - 0.5, zn], [c + 0.5, r + 0.5, zn], [c + 0.5, r + 0.5, z], [c + 0.5, r - 0.5, z]);
    }
  }
  return new Float32Array(out);
}

/**
 * Pixi's GL state is stale after raw GL calls: its program, VAO, texture and render-state caches are reset so its
 * systems rebind on their next use. Not `renderer.reset()`: that also rebinds the render target, which syncs Pixi's
 * global uniforms while our program is still bound (WebGL INVALID_OPERATION).
 */
export function resetPixi(renderer) {
  try { renderer.shader.reset(); } catch { /* ignore */ }
  try { renderer.batch.reset(); } catch { /* ignore */ }
  try { renderer.geometry.reset(); } catch { /* ignore */ }
  try { renderer.texture.reset(); } catch { /* ignore */ }
  try { renderer.state.reset(); } catch { /* ignore */ }
}

/** Draw order of two items: sorting layer, sorting order, render queue, then back to front (Unity's transparent sort). */
function byUnityOrder(a, b) {
  return (a.layer - b.layer) || (a.order - b.order) || (a.queue - b.queue) || (b.dist - a.dist) || (a.seq - b.seq);
}

export class OfficialFx {
  /**
   * @param {{ P: any, renderer: any, assets?: any, cam: () => any, heightAt?: (r: number, c: number) => number,
   *           fieldRect?: () => any, lib?: FxLibrary, tier?: string, rate?: () => number,
   *           depthLayer?: any, depthKey?: (x: number, y: number) => number }} ctx
   * `depthLayer`, `depthKey` (fork): the units' sorted layer and a field point's depth key in it (depthSorted)
   * `rate`: the battle speed (the client's Time.timeScale, 2 at 2×): an effect's playback-speed cap counts in real time
   * (Effect.setPlayback)
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.P = ctx.P;
    this.renderer = ctx.renderer;
    this.lib = ctx.lib || new FxLibrary({ assets: ctx.assets });
    this.glr = null;
    /** (fork) (key) => void at every spawn of a known effect, before the caps (render/app.js: audio.js fxKey) */
    this.onSpawn = null;
    this.unsupported = false;
    this.tier = TIERS.includes(ctx.tier) ? ctx.tier : 'off';
    this.effects = [];
    this.pending = [];
    this.remap = null;         // (fork) (key, owner) → the key an owner's chained effects play (FxWiring: its outfit twin)
    this.time = 0;
    this.frameNo = 0;
    this.prepared = -1;
    this.depthDone = -1;
    this.fd = new FrameData();
    this.items = { ground: [], over: [] };
    this.unitBack = new Map(); // owner view → { container, items }: depth-sorted with that owner, not below high ground
    // (fork) standing pieces drawn in the units' painter order (an entry's `depthAt`, render/vfx/effect.js): depth key →
    // { container (a child of ctx.depthLayer, the units' sorted layer, its zIndex the key), items, frame (last used) }.
    // ctx.depthKey(x, y) → the zIndex a unit standing at that field point has. Without both, such a piece is drawn
    // over the units (the effect viewer).
    this.depthSorted = new Map();
    this.needDepth = false;
    this.particles = 0;
    this.dropped = 0;
    this.crowded = false;
    this.merged = 0;
    this.recent = new Map();   // (fork) key → [{ owner, t, handle }] of a crowded field's latest one-shots (CROWD_MERGE_S)
    this.hfSig = null;
    this.paused = false;
    this.vpB = mat4(); this.vpU = mat4();
    this.camU = [0, 0, 0];
    this.seed = 1;
    this.warmQueue = [];       // { kind, mat } programs / { tex } textures to put on the GPU ahead of their first draw
    this.pool = new Map();     // compiled prefab → finished instances to reuse (this tier's)
    this.pooled = 0;
    const mk = (pass) => {
      const c = new this.P.Container();
      c._render = (renderer) => this.renderPass(pass, renderer);
      return c;
    };
    this.ground = mk('ground');
    this.over = mk('over');
  }

  /** Load the file list; resolves to `available`. */
  init() { return this.lib.init(); }

  get available() { return this.lib.available; }

  /** Effects are drawn: a tier is on, the files exist and the context is WebGL2. */
  get active() { return this.tier !== 'off' && !this.unsupported && this.lib.available; }

  get lite() { return this.tier === 'lite'; }

  /** (fork) The field's animated units (render/app.js, every 30 frames): the crowd budget applies past CROWD_UNITS. */
  setCrowd(n) {
    const on = n > CROWD_UNITS;
    if (on === this.crowded) return;
    this.crowded = on;
    this.recent.clear();
  }

  /** (fork) A crowded field's one-shot `k` on `owner` already started within CROWD_MERGE_S: its handle, else null. */
  _merge(k, owner, handle) {
    const now = this.time;
    let list = this.recent.get(k);
    if (list) {
      for (let i = list.length - 1; i >= 0; i--) if (now - list[i].t > CROWD_MERGE_S || now < list[i].t) list.splice(i, 1);
      const hit = list.find((e) => e.owner === owner && !e.handle.cancelled);
      if (hit) return hit.handle;
    } else this.recent.set(k, list = []);
    if (handle) list.push({ owner, t: now, handle });
    return null;
  }

  setTier(t) {
    const tier = TIERS.includes(t) ? t : 'off';
    if (tier === this.tier) return;
    const wasLite = this.tier === 'lite';
    this.tier = tier;
    if (tier === 'off') this.clear();
    else if (wasLite !== (tier === 'lite')) this.clear(); // the instances were built for the other tier
    if (wasLite !== (tier === 'lite')) this.pool.clear();
  }

  /**
   * Start an effect. place: { pos (Unity), yaw, pitch, mirror, groundZ }; opts: { loop?: boolean (keep pending until
   * it loads), important?: boolean, seed?: number, track?: fn, onFinish?: fn, data?: any, skip?: s to start it in,
   * owner?: the unit it plays on (PauseAnotherEffect pauses by it), clientDelay?: boolean (Effect.holdParticles) }.
   * Returns a handle (its `effect` is null until the prefab is loaded) or null when off / absent / over the caps.
   */
  spawn(key, place, opts = {}) {
    if (!this.active || !key) return null;
    const k = String(key).toLowerCase();
    if (!this.lib.has(k)) return null;
    // (fork, enemy sound audit) the effect's moment, before the crowd merge and the caps may drop its picture: an enemy
    // skill impact's official sound (audio.js fxKey) rings even when its effect does not show
    if (this.onSpawn) { try { this.onSpawn(k); } catch { /* sound is optional */ } }
    const lim = MAX_EFFECTS[this.tier] || 200;
    const important = !!opts.loop || !!opts.important;
    // [ASSUMED] Author loops never bypass tier budgets; pending plugin loads also count toward 128 instances.
    if (k.startsWith('plugin:') && (this.effects.length + this.pending.length >= Math.min(128, lim) || this.particles >= (MAX_PARTICLES[this.tier] || 5000))) { this.dropped++; return null; }
    const crowd = this.crowded && !important && opts.owner != null;
    if (crowd) {
      const same = this._merge(k, opts.owner, null);
      if (same) { this.merged++; return same; }
    }
    const maxParts = this.crowded ? CROWD_PARTICLES[this.tier] || 1200 : MAX_PARTICLES[this.tier] || 5000;
    if (!important && (this.effects.length >= lim || this.particles >= maxParts)) { this.dropped++; return null; }
    const handle = new FxHandle(this, k, place, opts);
    if (crowd) this._merge(k, opts.owner, handle);
    const def = this.lib.def(k);
    if (def) handle._start(def);
    else if (def === null && this.lib.defs.has(k)) return null; // known absent
    else {
      handle.t0 = this.time;
      this.pending.push(handle);
      this.lib.load(k).then((d) => {
        const i = this.pending.indexOf(handle);
        if (i < 0) return;
        this.pending.splice(i, 1);
        if (!d || handle.cancelled || !this.active) return;
        if (!important && this.time - handle.t0 > LATE_START) return;
        handle._start(d);
      }, () => {});
    }
    return handle;
  }

  _add(fx) {
    const lim = MAX_EFFECTS[this.tier] || 200;
    if (this.effects.length >= lim * 1.25) {
      // over the hard limit: the oldest one-shot goes
      const i = this.effects.findIndex((e) => !e.def.loops);
      if (i >= 0) this.effects.splice(i, 1)[0].kill();
    }
    this.effects.push(fx);
  }

  /** Advance every effect by dt battle seconds. */
  /**
   * (fork) Place the `onBody` effects again, once the frame's models are posed (render/app.js): update() runs before
   * them, so an effect on a fast-moving bone was drawn where that bone was a frame ago.
   */
  refollow() {
    for (const fx of this.effects) {
      if (!fx.onBody || !fx.track || fx.done) continue;
      try { fx.track(fx); fx.reframe(); } catch { /* the owner went away: the effect stays where it was */ }
    }
  }

  update(dt) {
    const d = dt > 0 ? Math.min(dt, 0.25) : 0;
    this.time += d;
    this.frameNo++;
    let w = 0, parts = 0;
    for (const fx of this.effects) {
      if (d > 0) fx.update(d);
      if (fx.done) { if (fx.handle) { fx.handle.effect = null; fx.handle.done = true; } this._recycle(fx); continue; }
      for (const s of fx.sys) if (s) parts += s.count;
      this.effects[w++] = fx;
    }
    this.effects.length = w;
    for (const [owner, bucket] of this.unitBack) {
      if (owner.root?.destroyed || !this.effects.some(fx => fx.owner === owner)) {
        if (!bucket.container.destroyed) bucket.container.destroy();
        this.unitBack.delete(owner);
      }
    }
    // (fork) a depth nothing was drawn at for a few frames: its container goes
    for (const [z, bucket] of this.depthSorted) {
      if (this.frameNo - bucket.frame > 3) { if (!bucket.container.destroyed) bucket.container.destroy(); this.depthSorted.delete(z); }
    }
    this.particles = parts;
    this._pauseOthers();
  }

  /**
   * PauseAnotherEffect (effect.js `def.pauses`, DESIGN §33.11): an effect playing on a unit (`owner`, FxWiring.playOn)
   * pauses that unit's effects of the keys it names once its `_preDelay` has passed, until it stops — the client's way to
   * show one variant of a stack (泥岩's and 鼠王's shield layers: the top layer's effect pauses the lower ones) or to put
   * a skill's range in place of a talent's aura (塑心 S3, 调香师 S2). A paused effect keeps running but is not drawn
   * [ASSUMED: the client's pause hides it; `_checkUpdate` 0 — check at the start only — is treated as 1].
   */
  _pauseOthers() {
    let pausers = null;
    for (const fx of this.effects) {
      fx.pausedBy = false;
      if (fx.def.pauses?.length && fx.owner != null && fx.state === 'play') (pausers || (pausers = [])).push(fx);
    }
    if (!pausers) return;
    for (const p of pausers) {
      for (const q of p.def.pauses) {
        if (p.time < q.delay) continue;
        for (const fx of this.effects) if (fx !== p && fx.owner === p.owner && fx.def.key === q.key) fx.pausedBy = true;
      }
    }
  }

  /**
   * Programs and textures of these prefabs go to the GPU ahead of their first draw, a few per frame (WARM_MS of each
   * frame's pass): a battle's effects compile at its start instead of hitching when each first plays. (fork) Where the
   * GL compiles in parallel (FxGL.parallel) every queued program starts at once and stays queued until it is built.
   */
  warm(keys) {
    const seenP = new Set(this.warmQueue.map((w) => w.id));
    for (const key of keys) {
      const def = this.lib.def(key);
      if (!def) continue;
      const add = (kind, mi) => {
        if (mi == null) return;
        const mat = def.material(mi, this.lite);
        if (!mat) return;
        const id = `${kind}|${mat.key}`;
        if (!seenP.has(id)) { seenP.add(id); this.warmQueue.push({ id, kind, mat }); }
        for (const t of mat.textures) if (t.key && !seenP.has('t|' + t.key)) { seenP.add('t|' + t.key); this.warmQueue.push({ id: 't|' + t.key, tex: t.key, tries: 0 }); }
      };
      for (let i = 0; i < def.n; i++) {
        const r = def.psr[i];
        if (r && r.enabled && r.mode !== 'none') { add(r.mode === 'mesh' ? 'mesh' : 'quad', r.mats[0]); if (def.ps[i]?.trail) add('strip', r.mats[1]); }
        for (const x of [def.mesh[i]]) if (x) for (const mi of x.mats) add('mesh', mi);
        for (const x of [def.skinned[i], def.trail[i], def.line[i]]) if (x) for (const mi of x.mats) add('strip', mi);
      }
    }
  }

  /**
   * (fork) One pass over the queue per frame: a program whose build runs in parallel starts (or is asked whether it is
   * done) whatever the budget, as that costs well under a millisecond; a blocking build and a texture upload only while
   * the frame's WARM_MS lasts. What isn't done stays queued in order (in place: app.js empties it with length = 0).
   */
  _warmStep() {
    const q = this.warmQueue, glr = this.glr;
    if (!q.length || !glr) return;
    const t0 = performance.now();
    let budget = true, w2 = 0;
    for (let i = 0; i < q.length; i++) {
      const w = q[i];
      let keep;
      if (w.kind && glr.parallel) { glr.program(w.kind, w.mat); keep = glr.building(w.kind, w.mat); }
      else if (!budget) keep = true;
      else if (w.kind) { glr.program(w.kind, w.mat); keep = false; }
      else keep = !glr.texture(w.tex, this.lite) && ++w.tries < 120; // its image still loads
      if (keep) q[w2++] = w;
      if (budget && performance.now() - t0 >= WARM_MS) budget = false;
    }
    q.length = w2;
  }

  /** Keep a finished instance for the next play of its prefab (up to its `_preloadCnt`, POOL_MAX). */
  _recycle(fx) {
    if (fx.lite !== this.lite) return;
    let list = this.pool.get(fx.def);
    if (!list) { list = []; this.pool.set(fx.def, list); }
    const cap = Math.min(POOL_MAX, Math.max(2, Number((fx.def.pe || fx.def.proj || {})._preloadCnt) || 2));
    if (list.length < cap) { fx.handle = null; fx.track = null; fx.onFinish = null; list.push(fx); }
  }

  /** A pooled instance of a prefab, reset for another play (null when none is free). */
  _take(def, seed) {
    const list = this.pool.get(def);
    const fx = list && list.pop();
    if (!fx) return null;
    this.pooled++;
    return fx.reset(seed);
  }

  /** Stop persistent effects and late loads; existing one-shots finish on the presentation clock. */
  finish() {
    for (const h of this.pending) h.cancelled = true;
    this.pending.length = 0;
    for (const fx of this.effects) if (fx.handle?.opts.loop || fx.def.loops) fx.stop();
    this.timers = [];
  }

  /**
   * Remove every effect (battle reset). (fork) The geometry prepared for the last drawn frame goes too, and the next draw
   * prepares again (`prepared` = -1). Without that, a draw after the clear could repeat the old geometry: the prep board
   * advances no `frameNo` (update runs in battle only), and renderPass keeps drawing while the warm queue has work. A
   * battle that ended in a hidden tab ends that way: the deaths the backlog delivers on return start their effects, prep
   * clears them, then the warm-up of the late spawns' prefabs (wiring.more) lands. The death bursts stayed on the bench
   * and the lanes, frozen (player report 2026-11-13).
   */
  clear() {
    for (const fx of this.effects) fx.kill();
    this.effects.length = 0;
    for (const h of this.pending) h.cancelled = true;
    this.pending.length = 0;
    this.recent.clear();
    for (const bucket of this.unitBack.values()) if (!bucket.container.destroyed) bucket.container.destroy();
    this.unitBack.clear();
    for (const bucket of this.depthSorted.values()) if (!bucket.container.destroyed) bucket.container.destroy();
    this.depthSorted.clear();
    this.items.ground.length = 0;
    this.items.over.length = 0;
    this.prepared = -1;
  }

  /** Raw-GL geometry already uses world coordinates; the container contributes only its owner's painter order. */
  _unitBackground(owner) {
    if (!owner?.root?.addChildAt || owner.root.destroyed) return null;
    let bucket = this.unitBack.get(owner);
    if (!bucket) {
      const container = new this.P.Container();
      bucket = { container, items: [] };
      container._render = renderer => this.renderPass('unitBack', renderer, bucket.items);
      owner.root.addChildAt(container, 0);
      this.unitBack.set(owner, bucket);
    }
    return bucket.items;
  }

  /**
   * (fork) The draw list of the units' painter order at a point of the floor ([x, y], Unity frame), or null without the
   * units' layer and its depth key (ctx.depthLayer, ctx.depthKey). One container per depth key (rounded to a whole
   * unit, 1/50 of a row), sorted into the layer at once: it is drawn in this same frame.
   */
  _depthBucket(at) {
    const layer = this.ctx.depthLayer, keyOf = this.ctx.depthKey;
    if (!layer?.addChild || layer.destroyed || typeof keyOf !== 'function') return null;
    const z = Math.round(keyOf(at[0] + 10, at[1] + 9));
    if (!Number.isFinite(z)) return null;
    let bucket = this.depthSorted.get(z);
    if (!bucket || bucket.container.destroyed) {
      const container = new this.P.Container();
      bucket = { container, items: [], frame: this.frameNo };
      container.zIndex = z;
      container._render = renderer => this.renderPass('unitBack', renderer, bucket.items);
      layer.addChild(container);
      layer.sortChildren?.();
      this.depthSorted.set(z, bucket);
    }
    bucket.frame = this.frameNo;
    return bucket.items;
  }

  /** The board's heights for the ZTest materials' depth pre-pass (rebuilt when they change). */
  setGround(heightAt, sig) {
    if (sig !== undefined && sig === this.hfSig) return;
    this.hfSig = sig;
    this._hf = heightfield(heightAt);
    if (this.glr) this.glr.setHeightfield(this._hf);
  }

  /** Build and upload this frame's geometry, sorted per pass (once per frame, by the first pass drawn). */
  _prepare(renderer) {
    this.prepared = this.frameNo;
    const cam = this.ctx.cam();
    const W = renderer.screen.width, H = renderer.screen.height;
    boardViewProj(cam, W, H, 0.5, cam.dist + 60, this.vpB);
    mat4Mul(this.vpB, U2B, this.vpU);
    const P = cam.position();
    this.camU[0] = P.x - 10; this.camU[1] = P.y - 9; this.camU[2] = -P.z;
    const basis = cameraBasis(cam.tilt, this.camU, H, 2 * Math.atan(H / 2 / Math.max(1e-6, cam.scale * cam.dist)));
    const fd = this.fd;
    fd.reset();
    const g = this.items.ground, o = this.items.over;
    g.length = 0; o.length = 0;
    for (const bucket of this.unitBack.values()) bucket.items.length = 0;
    for (const bucket of this.depthSorted.values()) bucket.items.length = 0;
    let seq = 0, depth = false;
    const sink = (e) => {
      e.seq = seq++;
      if (e.effect.onBody && e.mat.state.zTest) e.mat = untested(e.mat);
      if (e.effect.underMesh && e.part === 'mesh') e.ground = true;   // (fork) its flat meshes under the units (a thruster)
      if (e.mat.state.zTest) depth = true;
      ((e.depthAt && this._depthBucket(e.depthAt)) || (e.unitBack ? this._unitBackground(e.effect.owner) || g : e.ground ? g : o)).push(e);
    };
    for (const fx of this.effects) fx.gather(basis, sink);
    const lists = [g, ...[...this.unitBack.values()].map(bucket => bucket.items), ...[...this.depthSorted.values()].map(bucket => bucket.items), o];
    for (const list of lists) list.sort(byUnityOrder);
    // geometry in draw order: neighbours of one material and kind become one draw (their ranges are contiguous)
    const frameNo = this.frameNo;
    for (const list of lists) {
      let w = 0, prev = null;
      for (const e of list) {
        const r = e.effect.build(e, basis, fd, frameNo);
        if (!r || !r.count) continue;
        e.kind = r.kind; e.first = r.first; e.count = r.count;
        if (prev && prev.mat === e.mat && prev.kind === e.kind && !prev.ov && !e.ov && prev.meshKey === e.meshKey && prev.submesh === e.submesh
          && prev.first + prev.count === e.first) { prev.count += e.count; continue; }
        list[w++] = e;
        prev = e;
      }
      list.length = w;
    }
    this.needDepth = depth;
    this.glr.upload(fd);
  }

  /** Draw one pass from inside Pixi's render (see the header). */
  renderPass(pass, renderer, selectedItems = null) {
    if (!this.active || (!this.effects.length && !this.warmQueue.length)) return;
    const gl = renderer.gl;
    if (!this.glr) {
      if (!gl || renderer.context?.webGLVersion !== 2) { this.unsupported = true; return; }
      try {
        this.glr = new FxGL(gl, this.lib);
        if (this._hf) this.glr.setHeightfield(this._hf);
      } catch (err) { console.warn('[fx] renderer unavailable', err); this.unsupported = true; return; }
    }
    renderer.batch.flush();
    try {
      if (pass === 'ground' || this.prepared !== this.frameNo) this._warmStep();
      if (this.prepared !== this.frameNo) this._prepare(renderer);
      const items = selectedItems || this.items[pass];
      if (this.needDepth && this.depthDone !== this.frameNo) { this.glr.depthPrepass(this.vpB); this.depthDone = this.frameNo; }
      if (items.length) this.glr.draw(items, { vp: this.vpU, cam: this.camU, time: this.time, half: this.lite, pass: this.frameNo * 3 + (pass === 'over' ? 2 : pass === 'unitBack' ? 1 : 0) });
    } catch (err) {
      if (!this._warned) { this._warned = true; console.error('[fx] render failed', err); }
    } finally {
      resetPixi(renderer);
    }
  }

  stats() {
    let systems = 0;
    for (const fx of this.effects) for (const s of fx.sys) if (s && s.count) systems++;
    return {
      tier: this.tier, available: this.available, effects: this.effects.length, pending: this.pending.length, particles: this.particles, reused: this.pooled,
      systems, dropped: this.dropped, crowded: this.crowded, merged: this.merged, draws: this.glr ? this.glr.stats.draws : 0, programs: this.glr ? this.glr.stats.programs : 0,
      textures: this.glr ? this.glr.stats.textures : 0, texMB: this.glr ? Math.round(this.glr.stats.texBytes / 1048576) : 0,
    };
  }

  /** Per-frame counters reset (draw counts are per frame). */
  frameStats() { if (this.glr) { this.glr.stats.draws = 0; this.glr.stats.tris = 0; } }

  /** The GL context was lost / restored: drop GPU objects (rebuilt lazily). */
  contextLost() {
    this.glr = null;
    this.lib.dropImages();
  }

  destroy() {
    this.clear();
    try { this.glr?.destroy(); } catch { /* the context may be gone */ }
    this.glr = null;
    this.ground.destroy();
    this.over.destroy();
  }
}

/** A started (or pending) effect, as the wiring keeps it. */
export class FxHandle {
  constructor(sys, key, place, opts) {
    this.sys = sys;
    this.key = key;
    this.placeArgs = place || {};
    this.opts = opts;
    this.effect = null;
    this.cancelled = false;
    this.done = false;
    this.t0 = 0;
  }

  _start(def) {
    const s = this.sys;
    const seed = this.opts.seed ?? ((s.seed = (s.seed * 1103515245 + 12345) >>> 0) || 1);
    const fx = s._take(def, seed) || new Effect(def, { lite: s.lite, lib: s.lib, seed });
    fx.place(this.placeArgs);
    fx.track = this.opts.track || null;
    fx.owner = this.opts.owner ?? null;
    fx.handle = this;
    // a one-shot nobody stops is capped: its authored duration (plus its linger), else ONE_SHOT_TTL; a looping prefab
    // nobody owns (the wiring stops it at its end event) ends after LOOP_TTL at the latest
    if (!this.opts.loop && !this.opts.important) {
      const d = Number(def.stats?.duration);
      fx.ttl = def.isLoop ? LOOP_TTL : Number.isFinite(d) && d > 0 ? Math.min(ONE_SHOT_TTL * 2, d + def.delayToPlay + 0.5) : ONE_SHOT_TTL;
    }
    fx.data = this.opts.data ?? null;
    fx.onBody = !!this.opts.onBody;
    // (fork) a uniform scale on the root (default 1): an effect on a model drawn at another size than the official's
    // (render/steamKnightFx.js: his pile's glow on a body 1/320 ÷ 0.0028 times the official)
    fx.rootScale = this.opts.rootScale > 0 ? this.opts.rootScale : 1;
    fx.underMesh = !!this.opts.underMesh;
    if (this.opts.onFinish) fx.onFinish = this.opts.onFinish;
    // a chained effect of the prefab itself (OnPlayEmitter) starts with the same placement and owner; a looping one
    // stops with it (OnFinishEmitter's start where it finished)
    this.children = [];
    const own = { track: this.opts.track, data: this.opts.data, loop: this.opts.loop, important: this.opts.important, owner: this.opts.owner, rootScale: this.opts.rootScale };
    // (fork) an outfit prefab's emitter names its children by their plain keys; the client plays the owner's outfit
    // replacements of them (蕾缪安's Requiem Vesperis S1 loop: lemuen_skill_01_buff_02 → its _ambiencesynesthesia#7 twin)
    const twin = (k) => (s.remap && this.opts.owner != null ? s.remap(k, this.opts.owner) || k : k);
    for (const e of def.onPlay) for (const k of e.keys) if (k !== def.key) { const c = s.spawn(twin(k), this.placeArgs, own); if (c) this.children.push(c); }
    const prev = fx.onFinish;
    fx.onFinish = (f) => {
      prev?.(f);
      this._stopChildren();
      for (const k of def.onFinish) if (k !== def.key) s.spawn(twin(k), { pos: f.anchor.slice(), yaw: f.yaw, mirror: f.mirror, groundZ: f.groundZ }, { track: this.opts.track, owner: this.opts.owner });
    };
    this.effect = fx;
    // started late (a cast whose wind-up began past the clip's start): advanced to where it would be
    // (fork) `clientDelay`: its `_delayToPlay` holds only its main particle system, as the client's (Effect.holdParticles)
    if (this.opts.clientDelay) fx.holdParticles();
    // (fork) an ability's effect plays at its playback speed (an attack: its clip's speed, SpineActor.abilitySpeed)
    if (this.opts.speed > 0 && this.opts.speed !== 1) {
      const r = Number(s.ctx?.rate?.());
      fx.setPlayback(this.opts.speed, Number.isFinite(r) && r > 0 ? r : 1);
    }
    // (fork) a cast that began `lead` s before it was shown (an attack not wound up): its FxDelay counts from there (in
    // the effect's own time, which runs at its speed)
    if (this.opts.lead > 0) fx.delayLead = Math.min(2, this.opts.lead) * fx.speed;
    // (fork) `delayShift`: its FxDelay nodes wait this many s longer (negative: shorter) — a twin prefab timed for
    // another clip played on this one (render/vfx/wiring.js EMPIRE_DELAY)
    if (Number.isFinite(this.opts.delayShift) && this.opts.delayShift) fx.delayLead -= this.opts.delayShift * fx.speed;
    if (this.opts.skip > 0) fx.update(Math.min(1, this.opts.skip));
    if (this.stopped) fx.stop(this.stopped);
    s._add(fx);
    return fx;
  }

  place(o) { Object.assign(this.placeArgs, o); this.effect?.place(o); return this; }

  stop(o = {}) { this.stopped = o; this.cancelled = !this.effect; this.effect?.stop(o); this._stopChildren(); }

  kill() { this.cancelled = true; this.effect?.kill(); for (const c of this.children || []) c.kill(); }

  /** The looping chained effects end with this one (a one-shot child plays out). */
  _stopChildren() {
    for (const c of this.children || []) if (this.sys.lib.def(c.key)?.isLoop) c.stop();
  }

  get alive() { return !this.cancelled && !this.done && (!this.effect || !this.effect.done); }
}
