// render/app/shake.js — (fork) the official battle camera shake.
//
// The client shakes the battle camera from a buff template's `ShakeCamera` action (Torappu.Battle.Action.Nodes.ShakeCamera:
// `_duration`, `_strength` (Vector3), `_vibrato`, `_randomness`), which calls CameraController.ShakeCamera: DOKill the
// camera's running tween (complete: it ends where it started) and DOTween's DOShakePosition(camera, duration, strength,
// vibrato, randomness, fadeOut = true, ShakeRandomnessMode.Full) [src: CN dump.cs Nodes.ShakeCamera.Execute RVA 0x1266B30;
// CN GameAssembly.dll CameraController.ShakeCamera RVA 0x6F61C0 → ShortcutExtensions.DOKill, DOShakePosition].
// shakePath below is that tween's path, read from the client's own DOTween (the vector overload: ignoreZAxis false,
// vectorBased true) [src: CN GameAssembly.dll DOTween.Shake RVA 0x44EBFD0 → 0x44EB870, DOTweenUtils.Vector3FromAngle RVA
// 0x4522AB0, SpecialPluginsUtils.SetShake RVA 0x451CB40 (linear ease) / SetCameraShakePosition RVA 0x451C530 (the
// waypoints turned by the camera's local rotation: offsets along the camera's own right / up / forward)].
//
// Of the client's nine templates with that action only Bishop Quintus's two are cast by a unit of ours (SKILL_SHAKES).

const DEG = Math.PI / 180;

/**
 * The shakes the official skills cast: enemy key → skill prefabKey (lower case) → { duration (s), strength [x, y, z] (the
 * camera's local axes, world units = tiles), vibrato, randomness (degrees) }. Bishop Quintus (enemy_1521_dslily): Rockfall
 * (and its G1 / G2 forms) and Doom each add a buff to their owner at ON_SPELL_ON (BuffToOwner `_runActionOnEvent` 4) whose
 * template shakes at ON_BUFF_START [src: CN battle/enm_pfb_18.ab Rockfall / RockfallG1 / RockfallG2 BuffToOwner `_buffs[0]`
 * templateKey dslily_shake, Doom `_buffs[1]` dslily_doom_shake; CN config/buff_template_holder.ab dslily_shake /
 * dslily_doom_shake ON_BUFF_START ShakeCamera fields].
 */
const DSLILY_SHAKE = Object.freeze({ duration: 1, strength: Object.freeze([0.05, 0.15, 0]), vibrato: 25, randomness: 0.15 });
const DSLILY_DOOM_SHAKE = Object.freeze({ duration: 5, strength: Object.freeze([0.1, 0.1, 0]), vibrato: 25, randomness: 0.15 });
export const SKILL_SHAKES = Object.freeze({
  enemy_1521_dslily: Object.freeze({ rockfall: DSLILY_SHAKE, rockfallg1: DSLILY_SHAKE, rockfallg2: DSLILY_SHAKE, doom: DSLILY_DOOM_SHAKE }),
});

/** The shake a 'cast' of skill slot `slot` makes (the enemy's data record: `key`, `skills[slot].prefabKey`), or null. */
export function shakeOf(rec, slot) {
  const by = rec && SKILL_SHAKES[rec.key];
  const pk = by && Array.isArray(rec.skills) && rec.skills[slot] && rec.skills[slot].prefabKey;
  return (pk && by[String(pk).toLowerCase()]) || null;
}

/** Unity's Vector3.ClampMagnitude, one component of it. */
function clampAxis(x, y, z, max, axis) {
  const sq = x * x + y * y + z * z;
  const v = axis === 0 ? x : axis === 1 ? y : z;
  return sq > max * max ? (v / Math.sqrt(sq)) * max : v;
}

/**
 * DOTween's vector shake with fadeOut and ShakeRandomnessMode.Full: `n` = max(2, ⌊vibrato · duration⌋) waypoints, each
 * turned about 180° from the last (± randomness), shrinking by |strength| / n a step, the last one the start; segment i
 * lasts ∝ i + 1 (fadeOut), the segments summing to `duration`. → { duration, ends (cumulative end times), pts ([x, y, z]
 * offsets in the camera's local axes) }. `rand()` in [0, 1) stands for UnityEngine.Random.
 */
export function shakePath(spec, rand = Math.random) {
  const duration = spec.duration;
  let sx = spec.strength[0], sy = spec.strength[1], sz = spec.strength[2];
  let mag = Math.hypot(sx, sy, sz);
  let n = Math.trunc(spec.vibrato * duration);
  if (n < 2) n = 2;
  const decay = mag / n;
  const durs = [];
  let sum = 0;
  for (let i = 0; i < n; i++) { const d = duration * ((i + 1) / n); durs.push(d); sum += d; }
  const ends = [];
  let acc = 0;
  for (let i = 0; i < n; i++) { acc += durs[i] * (duration / sum); ends.push(acc); }
  const range = (a, b) => a + (b - a) * rand();
  const r = spec.randomness;
  let ang = range(0, 360);
  const pts = [];
  for (let i = 0; i < n - 1; i++) {
    if (i > 0) ang = ang - 180 + range(-r, r);
    // Quaternion.AngleAxis(Random.Range(−r, r), Vector3.up) · Vector3FromAngle(ang, mag) (= (cos, sin, 0) · mag)
    const yaw = range(-r, r) * DEG;
    const fx = mag * Math.cos(ang * DEG), fy = mag * Math.sin(ang * DEG);
    let x = fx * Math.cos(yaw), y = fy, z = -fx * Math.sin(yaw);
    x = clampAxis(x, y, z, sx, 0);
    y = clampAxis(x, y, z, sy, 1);
    z = clampAxis(x, y, z, sz, 2);
    const len = Math.hypot(x, y, z);
    const k = len > 1e-5 ? mag / len : 0;   // .normalized (zero under 1e-5) · the step's magnitude
    pts.push([x * k, y * k, z * k]);
    mag -= decay;
    const sl = Math.hypot(sx, sy, sz);
    if (sl > mag) { const q = sl > 0 ? Math.max(0, mag) / sl : 0; sx *= q; sy *= q; sz *= q; }
  }
  pts.push([0, 0, 0]);
  return { duration, ends, pts };
}

/** The path's offset `t` s in (linear from the previous waypoint, the first from the start), into `out`. */
export function shakeAt(path, t, out = [0, 0, 0]) {
  const { ends, pts } = path;
  let i = 0;
  while (i < ends.length - 1 && t > ends[i]) i++;
  const t0 = i > 0 ? ends[i - 1] : 0, d = ends[i] - t0;
  const f = d > 0 ? Math.min(1, Math.max(0, (t - t0) / d)) : 1;
  const a = i > 0 ? pts[i - 1] : null, b = pts[i];
  for (let k = 0; k < 3; k++) { const a0 = a ? a[k] : 0; out[k] = a0 + (b[k] - a0) * f; }
  return out;
}

/** The camera's shake on a clock: start() replaces a running one (DOKill complete: it is back at the start), offset(). */
export class CameraShake {
  constructor(rand = Math.random) { this.rand = rand; this.path = null; this.t0 = 0; }
  get active() { return !!this.path; }
  start(spec, t) { this.path = shakePath(spec, this.rand); this.t0 = t; }
  stop() { this.path = null; }
  /** The offset at clock time `t` (camera local x, y, z), or null once the shake is over. */
  offset(t, out = [0, 0, 0]) {
    if (!this.path) return null;
    const dt = t - this.t0;
    if (dt >= this.path.duration) { this.path = null; return null; }
    return shakeAt(this.path, Math.max(0, dt), out);
  }
}

/**
 * Move render/projection.js Camera `cam` by `o` in its own axes — right = board x, up = (0, cos tilt, sin tilt), forward =
 * (0, sin tilt, −cos tilt) — eye and target together (the client moves the camera's transform); `sign` −1 takes it back.
 */
export function moveCamera(cam, o, sign = 1) {
  const t = cam.tilt * DEG, c = Math.cos(t), s = Math.sin(t);
  const dx = o[0] * sign, dy = (o[1] * c + o[2] * s) * sign, dz = (o[1] * s - o[2] * c) * sign;
  cam.tx += dx; cam.ty += dy; cam.tz += dz;
  cam.update();
}
