// render/vfx/motefx.js — (fork, 2026-12-12) 魔王's orbiting 「微尘」 as the client draws them: each mote is one of her
// talent's RotateAroundMovement projectiles, and what shows is that projectile's own flying effect (`_mainEffect`),
// in the outfit's twin when she wears one. render/vfx/wiring.js owns one (`FxWiring.motes`) and calls it from its
// entry points; client only — no sim, protocol or golden change.
//
//   const m = new MoteFx(wiring)
//   m.sync(views)      once per frame: for every view with b.snap `motes` (render/units.js UnitView.motes { n, wide })
//                      whose unit fires an orbiting projectile, n looping effects circling it; marks the view's
//                      `officialMotes` while they play (its sprite ring, render/motes.js, gives way)
//   m.release(v) / m.keys(views) / m.clear()
//
// Which projectile (CN client, config/buff_template_holder.ab, read 2026-12-12): her talent ability "1"
// (AroundTargetRangedAttack) fires `projectile_chr_cetsyr_talent`; the skill buffs' templates rewrite that ability's
// `next_projectile_key` and fire it again — cetsyr_s_3 at ON_BUFF_START from the buff's blackboard (S3:
// `projectile_chr_cetsyr_talent_s3`, main effect `cetsyr_skill_03_trail_01`), back to `default_projectile_key` and
// fired again at ON_BUFF_FINISH; cetsyr_s_2 the same way (S2: `_s2`), cetsyr_s_1[trigger_talent] at its start (S1:
// `_s1`). index.json lists each skill's projectiles (`units[id].skills[skillId].projectiles`, DESIGN §33.17 "魔王 S1–S3":
// a buff's blackboard names them), so the projectile of a skill is its orbiting one other than the talent's.
// Where (CN GameAssembly.dll RotateAroundMovement._CalculateProjectileRadiusAndRotate RVA 0xE54AE0): progress +=
// aroundSpeed × dt; transform.position = (traceTarget.worldPosition.x + cos(progress) × radius,
// traceTarget.worldPosition.y + sin(progress) × radius, 0) — a flat circle around her at the battle frame's z 0 (the
// prefabs lift their own art: cetsyr_trail_01's darkglow at z −0.25). Speeds and radii: render/motes.js (MOTE_SPEED,
// MOTE_ORBIT_TILES), the same the sprite ring turns at. Facing: the movement's `rotateToTarget` 1 and the
// Transform.RotateAround it calls each tick (OnTick RVA 0xE54190) keep each mote turned toward her.
// The client's radius eases to a new one by RADIUS_CHANGE_RATE (0.01) a tick; here it changes at once, as the sprite
// ring does.

import { MOTE_SPEED, MOTE_ORBIT_TILES, MOTE_MAX } from '../motes.js';
import { unitPoint } from './mounts.js';
import { projectileParts } from './flight.js';

const ID_ROT = Object.freeze([0, 0, 0, 1]);
const TAU = Math.PI * 2;
const lc = (s) => (typeof s === 'string' && s ? s.toLowerCase() : null);
const idOf = (v) => v?.info?.id ?? v?.id;
const isOrbit = (idx, key) => idx?.projectiles?.[key]?.movement?.class === 'RotateAroundMovement';

/**
 * The orbiting projectiles of index unit record `u` (null when its talents fire none): `base`, the one its talents'
 * abilities fire, and `bySkill[skillId]`, the orbiting one each skill's buff names instead (its listed orbiting
 * projectile other than `base`, else its only one).
 * @returns {{ base: string, bySkill: Record<string, string> } | null}
 */
export function moteProjectiles(idx, u) {
  if (!idx || !u) return null;
  let base = null;
  for (const t of Object.values(u.talents || {})) {
    for (const a of t?.abilities || []) {
      const k = lc(a?.projectileKey);
      if (k && isOrbit(idx, k)) { base = k; break; }
    }
    if (base) break;
  }
  if (!base) return null;
  const bySkill = {};
  for (const [sid, s] of Object.entries(u.skills || {})) {
    const orbit = (s?.projectiles || []).map(lc).filter((k) => k && isOrbit(idx, k));
    const own = orbit.find((k) => k !== base) || null;
    if (own) bySkill[sid] = own;
  }
  return { base, bySkill };
}

export class MoteFx {
  constructor(w) {
    this.w = w;
    this.units = new Map();   // battle id → { v, key, handles: [FxHandle], phase, t }
    this.plans = new Map();   // index unit key → moteProjectiles() | null
  }

  /** The mote plan of a view's unit, or null. */
  _plan(v) {
    const key = this.w.unitKeyOf(v);
    if (!key) return null;
    if (!this.plans.has(key)) this.plans.set(key, moteProjectiles(this.w.idx, this.w.unitOf(v)));
    return this.plans.get(key);
  }

  /** The flying effect the view's motes show now (its outfit's twin), or null. */
  _effectKey(v, plan) {
    // the skill as SkillFx resolved it (its own record only: never resolved from here, ahead of it)
    const s = this.w.skills;
    const U = s?.units?.get(idOf(v)) || null;
    const on = U && s.state ? s.state(v).on : false;
    const proj = (on && U.skillId && plan.bySkill[U.skillId]) || plan.base;
    const main = projectileParts(this.w.idx.projectiles[proj]).main;
    if (!main || !this.w.ofx.lib.has(main)) return null;
    return this.w.skinKey(main, v);
  }

  sync(views) {
    const ofx = this.w.ofx;
    if (!ofx.active || !this.w.idx) { this.clear(); return; }
    const seen = new Set();
    for (const v of views) {
      const id = idOf(v);
      const st = v?.motes;
      const live = id != null && st && st.n > 0 && v.alive !== false && !v.destroyed;
      const plan = live ? this._plan(v) : null;
      const key = plan ? this._effectKey(v, plan) : null;
      if (v) v.officialMotes = !!key;
      if (!key) continue;
      seen.add(id);
      let r = this.units.get(id);
      if (!r) { r = { v, key, handles: [], phase: 0, t: ofx.time }; this.units.set(id, r); }
      r.v = v;
      // the orbit turns on the effects' clock (battle seconds): MOTE_SPEED, S2's wide ring its own
      const dt = Math.max(0, ofx.time - r.t);
      r.t = ofx.time;
      r.wide = !!st.wide;
      r.phase = (r.phase + dt * (r.wide ? MOTE_SPEED.wide : MOTE_SPEED.normal)) % TAU;
      // another projectile (a skill turned on or off): the client fires the motes again with it
      if (r.key !== key) { this._stop(r); r.key = key; }
      const n = Math.max(0, Math.min(MOTE_MAX, Math.floor(st.n)));
      for (let i = 0; i < r.handles.length; i++) if (!r.handles[i]?.alive) r.handles[i] = null;
      while (r.handles.length > n) r.handles.pop()?.stop();
      for (let i = 0; i < n; i++) if (!r.handles[i]) r.handles[i] = this._spawn(r, i);
    }
    for (const [id, r] of this.units) if (!seen.has(id)) { this._stop(r); this.units.delete(id); }
  }

  /** Mote i of unit record r: a loop the wiring moves every frame (its place on the circle). */
  _spawn(r, i) {
    const at = this._place(r, i, [0, 0, 0]);
    return this.w.ofx.spawn(r.key, { pos: at.pos, yaw: at.yaw, groundZ: 0, rootRot: ID_ROT }, {
      loop: true, important: true, owner: idOf(r.v),
      track: (fx) => {
        const p = this._place(r, i, fx.anchor);
        fx.yaw = p.yaw;
        fx.mirror = false;
        fx.pitch = 0;
      },
    });
  }

  /** Where mote i of r is (Unity battle frame, into `out`): RotateAroundMovement's circle around her, z 0. */
  _place(r, i, out) {
    const n = Math.max(1, r.handles.length);
    const a = r.phase + (TAU * i) / n;
    const c = unitPoint(null, null, this.w.pose(r.v));
    const rad = r.wide ? MOTE_ORBIT_TILES.wide : MOTE_ORBIT_TILES.normal;
    out[0] = c[0] + Math.cos(a) * rad;
    out[1] = c[1] + Math.sin(a) * rad;
    out[2] = 0;
    return { pos: out, yaw: a + Math.PI };
  }

  _stop(r) {
    for (const h of r.handles) h?.stop();
    r.handles = [];
  }

  release(v) {
    const id = idOf(v);
    const r = this.units.get(id);
    if (r) { this._stop(r); this.units.delete(id); }
    if (v) v.officialMotes = false;
  }

  /** The flying effects the battle's orbiting units can show (the wiring adds the outfits' twins). */
  keys(views) {
    const out = new Set();
    if (!this.w.idx) return out;
    for (const v of views) {
      const plan = this._plan(v);
      if (!plan) continue;
      for (const p of [plan.base, ...Object.values(plan.bySkill)]) {
        const main = projectileParts(this.w.idx.projectiles[p]).main;
        if (main) out.add(main);
      }
    }
    return out;
  }

  clear() {
    for (const r of this.units.values()) { this._stop(r); if (r.v) r.v.officialMotes = false; }
    this.units.clear();
  }
}
