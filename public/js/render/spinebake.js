// render/spinebake.js — (fork) baked bone poses for the battle units (docs/design/client.md "Rendering").
//
// After GPU skinning (render/spinegpu.js) the units' largest CPU cost left was the animation itself: every frame each
// unit's AnimationState applied all its timelines and the skeleton computed every bone's world transform (constraints
// included) — 4–7 ms of a crowded 4K frame (crew-docs/combat-render-gpu/data/lf-ga-4k.json). Here each clip a unit plays
// is posed once, ahead of time, on a private skeleton (setup pose + that clip alone, as render/spine.js's clip bounds
// sampler poses it) and every bone's skeleton-space matrix is kept: at BAKE_HZ, at each stepped key and the instant
// before it, and wherever the straight blend of two samples misses the pose at their midpoint by more than BAKE_TOL_PX /
// BAKE_TOL_M (a fast spin). A unit then fills its bones' matrices from the two samples around its clip time (6 numbers
// per bone, linear) and its AnimationState applies only the timelines that are not bones' (attachments, colours,
// deforms, draw order, events): the same events and slots; 99.97 % of bone-frames within 1.5 skeleton px of the exact
// pose (a battle unit is drawn at about a third of that), the rest single frames inside keys authored a fraction of a
// millisecond apart (test/render/spine-bake.test.js, 8 models, every clip at 60 fps).
//
// Used only where AnimationState would apply each timeline directly (MixBlend.first): track 0 alone, at full weight, no
// crossfade running, no clip set this frame, the skeleton at its origin. Anything else (a crossfade's 0.06–0.12 s, a clip
// not baked yet, the memory cap reached) poses exactly as before.
//   bakeOf(spineData, Skeleton)   the skeleton data's Bake (one per data)
//   applyBaked(state, skeleton, bake)  pose this frame from the bake; false: pose it the exact way
//   stepBakes(budgetMs)           once per frame: bake the clips asked for, within the budget
//   bakeStats()                   { clips, bytes, queued }

export const BAKE_HZ = 15;
/** Bytes of baked poses kept at most: past it a new clip is not baked (it poses the exact way); a skeleton data no unit
 * has used for BAKE_IDLE_MS is let go. */
export const BAKE_MAX_BYTES = 48 * 1024 * 1024;

const BONE_TYPES = new Set([0, 1, 2, 3, 9, 10, 11, 12, 13]);   // rotate, translate, scale, shear; ik, transform, path ×3
const bakes = new Map();   // skeleton data → Bake (insertion order = least recently used first)
const queue = [];          // clips to bake: { bake, clip }
let bytes = 0;

/** A key and the instant before it are both sampled: a bone can jump there (a stepped key). */
export const KEY_LEAD_S = 0.0002;
/** Key-time samples per clip at most, on top of the even ones (thinned evenly past it). */
export const KEY_SAMPLES_MAX = 480;

/**
 * The times a clip is posed at: every 1/BAKE_HZ s from 0 to its duration, plus each key of its bones' and constraints'
 * timelines and the instant before it, so a stepped key switches where the clip switches it, not between two samples.
 */
export function bakeTimes(anim, d) {
  const n = d > 0 ? Math.max(1, Math.ceil(d * BAKE_HZ)) : 0;
  const even = [];
  for (let i = 0; i <= n; i++) even.push(n ? (d * i) / n : 0);
  if (!(d > 0) || !Array.isArray(anim.timelines)) return Float64Array.from(even);
  const keys = [];
  for (const tl of anim.timelines) {
    if (!(typeof tl.getPropertyId === 'function' && BONE_TYPES.has(tl.getPropertyId() >>> 24))) continue;
    const f = tl.frames;
    let count = 0, stride = 0;
    try {
      if (typeof tl.getFrameEntries === 'function') { stride = tl.getFrameEntries(); count = f.length / stride; }
      else if (typeof tl.getFrameCount === 'function') { count = tl.getFrameCount(); stride = count > 0 ? f.length / count : 0; }
    } catch { continue; }
    if (!(count > 0) || !Number.isInteger(stride) || stride < 1) continue;
    // only where the pose can jump: the key that ends a stepped segment (3.8 CurveTimeline.getCurveType 1); a runtime
    // that does not say gives every key. Smooth segments are left to the midpoint checks (Bake._bake).
    const typed = typeof tl.getCurveType === 'function';
    for (let k = 1; k < count; k++) {
      let stepped = !typed;
      if (typed) { try { stepped = tl.getCurveType(k - 1) === 1; } catch { stepped = true; } }
      const t = f[k * stride];
      if (stepped && Number.isFinite(t) && t > 0 && t <= d) keys.push(t);
    }
  }
  keys.sort((x, y) => x - y);
  const lead = [];
  for (let i = 0; i < keys.length; i++) {
    const t = keys[i];
    if (i && t - keys[i - 1] <= KEY_LEAD_S / 2) continue;
    if (t - KEY_LEAD_S > 0) lead.push(t - KEY_LEAD_S);
    if (t < d) lead.push(t);
  }
  const picked = lead.length > KEY_SAMPLES_MAX
    ? Array.from({ length: KEY_SAMPLES_MAX }, (_, i) => lead[Math.floor((i * lead.length) / KEY_SAMPLES_MAX)]) : lead;
  // an even sample within half a lead of a key (or of the instant before it) gives way to it: 13/30 s lies 1 µs before
  // a key at 0.433334 s on the far side of its step (Inés's Attack)
  const near = (t) => { let lo = 0, hi = picked.length; while (lo < hi) { const m = (lo + hi) >> 1; if (picked[m] < t) lo = m + 1; else hi = m; } return (lo < picked.length && picked[lo] - t <= KEY_LEAD_S / 2) || (lo > 0 && t - picked[lo - 1] <= KEY_LEAD_S / 2); };
  const all = even.filter((t, i) => i === 0 || i === even.length - 1 || !near(t)).concat(picked).sort((x, y) => x - y);
  const out = [];
  for (const t of all) if (!out.length || t - out[out.length - 1] > KEY_LEAD_S / 2) out.push(t);
  return Float64Array.from(out);
}

/** A sample is added between two whose straight blend misses the pose at their midpoint by more than this (skeleton px). */
export const BAKE_TOL_PX = 1;
/** …or by more than this in a matrix term (rotation / scale / shear). */
export const BAKE_TOL_M = 0.02;
/** Samples are never closer than this (s), nor more than 4× the even ones (+64) per clip. */
export const BAKE_MIN_DT = 0.001;

class Clip {
  constructor(anim, nBones) {
    this.anim = anim;
    this.d = Number.isFinite(anim.duration) && anim.duration > 0 ? anim.duration : 0;
    this.base = bakeTimes(anim, this.d);   // the even and key times (bakeTimes), posed first
    this.B = nBones;
    this.samples = [];     // { t, m } while baking
    this.stack = null;     // intervals still to check (pairs of samples)
    this.i = 0;            // the next base time to pose
    this.times = null;     // ascending sample times, from 0 to d (when ready)
    this.f = null;         // their matrices, 6 per bone per sample
    this.n = 0;
    this.ready = false;
    this.failed = false;
  }

  /** The bones' matrices at clip time t (clamped to the clip): the two samples around it, linearly. */
  fill(bones, t) {
    const n = this.n, B = this.B, f = this.f, T = this.times;
    let i0 = 0, i1 = 0, w = 0;
    if (n > 0 && t > 0) {
      if (t >= T[n]) { i0 = i1 = n; }
      else {
        let lo = 0, hi = n;   // T[lo] <= t < T[hi]
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
        // between a key and the instant before it the pose holds the earlier sample: a stepped key switches at the key
        i0 = lo; i1 = hi; w = T[hi] - T[lo] <= KEY_LEAD_S * 1.5 ? 0 : (t - T[lo]) / (T[hi] - T[lo]);
      }
    }
    let o0 = i0 * B * 6, o1 = i1 * B * 6;
    for (let b = 0; b < B; b++, o0 += 6, o1 += 6) {
      const m = bones[b].matrix;
      m.a = f[o0] + (f[o1] - f[o0]) * w;
      m.b = f[o0 + 1] + (f[o1 + 1] - f[o0 + 1]) * w;
      m.c = f[o0 + 2] + (f[o1 + 2] - f[o0 + 2]) * w;
      m.d = f[o0 + 3] + (f[o1 + 3] - f[o0 + 3]) * w;
      m.tx = f[o0 + 4] + (f[o1 + 4] - f[o0 + 4]) * w;
      m.ty = f[o0 + 5] + (f[o1 + 5] - f[o0 + 5]) * w;
    }
  }
}

class Bake {
  constructor(sd, Skeleton) {
    this.sd = sd;
    this.Skeleton = Skeleton;
    this.clips = new Map();   // Animation → Clip
    this.lite = new Map();    // Animation → its timelines without the bones' ones
    this.skel = null;
    this.bytes = 0;
    this.usedAt = performance.now();
  }

  /** The clip's baked poses when ready; else queues it and returns null. */
  clip(anim) {
    let c = this.clips.get(anim);
    if (c) return c.ready ? c : null;
    if (bytes > BAKE_MAX_BYTES) return null;   // full: this clip poses the exact way (nothing evicted while in use)
    const nb = this.sd.bones ? this.sd.bones.length : 0;
    if (!nb) return null;
    c = new Clip(anim, nb);
    this.clips.set(anim, c);
    queue.push({ bake: this, clip: c });
    return null;
  }

  /** The clip's timelines that are not the bones' (kept in its own order). */
  liteOf(anim) {
    let l = this.lite.get(anim);
    if (!l) {
      l = anim.timelines.filter((tl) => !(typeof tl.getPropertyId === 'function' && BONE_TYPES.has(tl.getPropertyId() >>> 24)));
      this.lite.set(anim, l);
    }
    return l;
  }

  /**
   * Bake `c` until `end` (ms); true when it is done. First the base times (bakeTimes), then every interval whose straight
   * blend misses the pose at its midpoint (BAKE_TOL_PX / BAKE_TOL_M: a fast spin) is split there, until it does not.
   */
  _bake(c, end) {
    if (!this.skel) this.skel = new this.Skeleton(this.sd);
    const sk = this.skel, B = c.B;
    const pose = (t) => {
      c.anim.apply(sk, t, t, false, null, 1, 0, 0);   // MixBlend.setup, MixDirection.mixIn: the clip's own pose at t
      sk.updateWorldTransform();
      const m = new Float32Array(B * 6), bones = sk.bones;
      for (let b = 0, o = 0; b < B; b++, o += 6) {
        const x = bones[b].matrix;
        m[o] = x.a; m[o + 1] = x.b; m[o + 2] = x.c; m[o + 3] = x.d; m[o + 4] = x.tx; m[o + 5] = x.ty;
      }
      return m;
    };
    if (c.i === 0 && !c.stack) sk.setToSetupPose();   // unkeyed bones stay at the setup pose (as on track 0)
    while (c.i < c.base.length) {
      c.samples.push({ t: c.base[c.i], m: pose(c.base[c.i]) });
      c.i++;
      if (performance.now() >= end) return false;
    }
    if (!c.stack) {
      c.stack = [];
      for (let k = 0; k + 1 < c.samples.length; k++) {
        const a = c.samples[k], b = c.samples[k + 1];
        if (b.t - a.t > KEY_LEAD_S * 1.5) c.stack.push(a, b);   // a key's lead interval holds (fill), never blends
      }
    }
    const cap = c.base.length * 4 + 64;
    while (c.stack.length) {
      const b = c.stack.pop(), a = c.stack.pop();
      const tm = (a.t + b.t) / 2, m = pose(tm);
      if (b.t - a.t > BAKE_MIN_DT * 2 && c.samples.length < cap && missed(a.m, b.m, m)) {
        const s = { t: tm, m };
        c.samples.push(s);
        c.stack.push(a, s, s, b);
      }
      if (performance.now() >= end) return false;
    }
    c.samples.sort((x, y) => x.t - y.t);
    const n = c.samples.length;
    c.times = Float64Array.from(c.samples, (s) => s.t);
    c.f = new Float32Array(n * B * 6);
    for (let k = 0; k < n; k++) c.f.set(c.samples[k].m, k * B * 6);
    c.n = n - 1;
    c.samples = null; c.stack = null; c.base = null;
    return true;
  }
}

/** Whether the straight blend of a and b at their midpoint misses the pose m there. */
function missed(a, b, m) {
  for (let o = 0; o < m.length; o += 6) {
    for (let k = 0; k < 4; k++) if (Math.abs((a[o + k] + b[o + k]) / 2 - m[o + k]) > BAKE_TOL_M) return true;
    if (Math.abs((a[o + 4] + b[o + 4]) / 2 - m[o + 4]) > BAKE_TOL_PX || Math.abs((a[o + 5] + b[o + 5]) / 2 - m[o + 5]) > BAKE_TOL_PX) return true;
  }
  return false;
}

/** A skeleton data's bake no unit has used for this long (ms) is let go (stepBakes looks every BAKE_SWEEP_MS). */
export const BAKE_IDLE_MS = 60000;
const BAKE_SWEEP_MS = 5000;
let sweptAt = 0;

function sweep(now) {
  sweptAt = now;
  for (const [sd, b] of bakes) {
    if (now - b.usedAt < BAKE_IDLE_MS) continue;
    bakes.delete(sd);
    bytes -= b.bytes;
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].bake === b) queue.splice(i, 1);
  }
}

/** The Bake of a skeleton data (made on first ask; marked most recently used). Null without a runtime to pose with. */
export function bakeOf(sd, Skeleton) {
  if (!sd || typeof Skeleton !== 'function') return null;
  let b = bakes.get(sd);
  if (b) { b.usedAt = performance.now(); return b; }
  b = new Bake(sd, Skeleton);
  bakes.set(sd, b);
  return b;
}

/**
 * Pose this frame from the bake when that is exact (see the header): the state applies its clip's non-bone timelines
 * and the bones take the baked matrices. False (nothing done): pose it the exact way.
 */
export function applyBaked(state, sk, bake) {
  if (!bake || state.animationsChanged) { poses.other++; return false; }
  const tr = state.tracks;
  const e = tr[0];
  if (!e || e.mixingFrom || e.alpha !== 1 || e.delay > 0 || e.reverse || !(e.trackTime < e.trackEnd)) { poses.other++; return false; }
  for (let i = 1; i < tr.length; i++) if (tr[i]) { poses.other++; return false; }
  if (sk.x !== 0 || sk.y !== 0 || sk.scaleX !== 1 || sk.scaleY !== 1) { poses.other++; return false; }
  const anim = e.animation;
  const c = bake.clip(anim);
  bake.used = true;
  if (!c) { poses.notReady++; return false; }
  poses.baked++;
  const full = anim.timelines;
  anim.timelines = bake.liteOf(anim);
  try { state.apply(sk); } finally { anim.timelines = full; }
  c.fill(sk.bones, e.getAnimationTime());
  return true;
}

/** Bake the queued clips for up to `budgetMs` of this frame. */
export function stepBakes(budgetMs) {
  const now = performance.now();
  if (now - sweptAt > BAKE_SWEEP_MS) {
    for (const b of bakes.values()) if (b.used) { b.usedAt = now; b.used = false; }   // used since the last sweep
    sweep(now);
  }
  if (!queue.length) return;
  const end = performance.now() + budgetMs;
  while (queue.length) {
    const j = queue[0];
    let done;
    try { done = j.bake._bake(j.clip, end); } catch { done = true; j.clip.failed = true; }
    if (done) {
      queue.shift();
      if (!j.clip.failed && j.clip.f) {
        j.clip.ready = true;
        j.bake.bytes += j.clip.f.byteLength; bytes += j.clip.f.byteLength;
      }
    }
    if (performance.now() >= end) break;
  }
}

/**
 * (dev) Poses since the page loaded, by how applyBaked posed them: `baked` (from a bake), `notReady` (its clip not baked
 * yet: the exact way), `other` (a blend, a second track, a moved root, no bake: the exact way, by design).
 */
const poses = { baked: 0, notReady: 0, other: 0 };

/** (dev) What is baked: clips ready, bytes held, clips queued, and the poses' counts (see `poses`). */
export function bakeStats() {
  let clips = 0;
  for (const b of bakes.values()) for (const c of b.clips.values()) if (c.ready) clips++;
  return { clips, bytes, queued: queue.length, poses: { ...poses } };
}

/** (tests) Forget every bake. */
export function clearBakes() { bakes.clear(); queue.length = 0; bytes = 0; poses.baked = poses.notReady = poses.other = 0; }
