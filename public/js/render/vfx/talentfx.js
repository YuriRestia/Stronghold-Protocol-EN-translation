// render/vfx/talentfx.js — the official talent and ability effects in a battle (DESIGN §33.16; index.json version 3,
// §33.17): the bindings of render/vfx/talents.js played on the signals the field view already receives.
// render/vfx/wiring.js owns one (`FxWiring.talents`) and calls it from its entry points; client only — no sim, protocol
// or golden change.
//
//   const t = new TalentFx(wiring)
//   t.of(v)                  the unit's bindings and state (resolved once per battle id), or null
//   t.deployed(v)            'deploy' (an operator, a summon placed) / 'spawn' (an enemy, a summon): the deploy bindings'
//                            one-shots once per life ('born' triggers too); from then on the unit stands
//   t.release(v)             death / leak / retreat: every loop of the unit stops
//   t.form(v, form, extra)   a sim form fx: a 重生's knock-out ('reborn', 'stone') and stand-up ('form2', 'fly'), a husk's
//                            revival ('revived')
//   t.fx(kind, extra, x, y)  a kit fx naming the unit (`extra.id`): the nodes a template casts on it (talents.js
//                            triggerKinds: 'substitute', 'undying', 'swap', 'dollEnd'), a talent's added attack ('extraAttack'),
//                            and a point strike at the fx's (x, y) (talents.js POINT_TRIGGERS: 新约能天使's 火力电台
//                            'airstrike' with `talent: true` — PR #861; S3's unmarked 'airstrike' keeps the procedural blast)
//   t.skill(v, on)           the owner's skill turned on: its ON_SKILL_START triggers
//   t.sync(views)            once per frame: the loops of every binding in force (passive and deploy ones while the unit
//                            stands, a mode's copy while that mode is on, toggles while their checkers hold, a 重生's
//                            无敌 window, the buffs a 重生 leaves), their one-shots as they turn on and the end rows as
//                            they turn off
//   t.keys(views) / t.clear()
//
// What plays when (talents.js header for the `when` values): the loops are declared each frame from the bindings in
// force and reconciled with the ones playing (one effect key on one spot plays once, whichever binding wants it: a mode
// switch from a node's copy to another's keeps it running); a binding turning on plays its one-shot start and range rows
// (a deploy binding only at the deploy itself), turning off its end rows. A trigger casts a node's rows once (a held row
// for SKILL_CAST_S, a loop for TRIGGER_HOLD_S). [ASSUMED] (no client data says): TRIGGER_HOLD_S; a binding with no
// signal of its own (a template's cast at an event the client never sees, a talent attack no kit fx marks) never plays.

import { talentBindings, toggleOn, triggerKinds, pointKinds, bindable, bindingKeys, nodeUses, summonTargets } from './talents.js';
import { slotKey, lifeOf, stateEntries, stateRow, planUses, emptyPlan } from './skills.js';
import { UF } from '../../../../shared/constants.js';

/** Battle seconds a held (non-oneshot) row of a talent's single cast lasts (SkillFx's SKILL_CAST_S). */
export const TALENT_CAST_S = 0.6;
/** Battle seconds a looping row of a triggered node lasts [ASSUMED: the trigger names no end]. */
export const TRIGGER_HOLD_S = 3;
/** The sim's knock-out and stand-up forms of an enemy 重生 (content/enemies/archetypes.js reborn, statue, husk). */
const KO_FORMS = new Set(['reborn', 'stone']);
const UP_FORMS = new Set(['form2', 'fly']);
const DIRS = ['UP', 'RIGHT', 'DOWN', 'LEFT'];
/** Buff events at which a template creates a per-layer buff (talentfx _layerOrder). */
const LAYER_EVENTS = new Set(['ON_BUFF_START', 'ON_BUFF_TRIGGER']);
/** A loop a buff creates with CreateBuff(s) at a layer event: a candidate of a per-layer stack (TalentFx._layerOrder). */
const layerCandidate = (e) => /^CreateBuffs?$/.test(e.action || '') && LAYER_EVENTS.has(e.event);

/** (fork) A FX_SHIELDS loop as a held entry on the owner. */
const SHIELD_ENTRIES = new Map();
const shieldEntry = (key) => {
  if (!SHIELD_ENTRIES.has(key)) SHIELD_ENTRIES.set(key, Object.freeze({ key, role: 'loop', at: 'owner', hold: 'skill', loop: true }));
  return SHIELD_ENTRIES.get(key);
};
const idOf = (v) => v?.info?.id ?? v?.id;
const uniq = (list) => { const seen = new Set(); return list.filter((e) => { const k = `${e.key}|${e.at}|${e.hold}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
/** A use carried by a reborn talent's own buffs (`RebornTalent._buffs`): it plays after the stand-up. */
const isPost = (e) => /^\w*RebornTalent\._buffs\b/.test(e.from || '');

/**
 * (fork) A view's stack count of a client buff: its b.snap fxs row of that buff (sim fxState / a buff's `fx`) — the
 * row's `look` when it is a count (op-morphs.js writes the 卡尔顿's stacks so), 1 for a row without one, 0 without a row.
 */
export function stackCount(v, buff) {
  if (!Array.isArray(v?.fxs)) return 0;
  const row = v.fxs.find((r) => Array.isArray(r) && r[0] === buff);
  if (!row) return 0;
  const n = Number(row[2]);
  return row[2] != null && Number.isFinite(n) ? Math.max(0, n) : 1;
}

/** MathUtil.CompareFP by Torappu CompareType: 0 LT, 1 LE, 2 GT, 3 GE, 4 EQUALS [src: CN dump.cs enum CompareType]. */
const compare = (a, cmp, b) => (cmp === 0 ? a < b : cmp === 1 ? a <= b : cmp === 2 ? a > b : cmp === 3 ? a >= b : a === b);

/**
 * (fork) The effect a SwitchableMultiEffectByBuffStackCnt (effect.js `stackSwitch`) shows for `count` stacks: the
 * first row whose compare holds, else null (the effect itself). token_10073_morphs_ghost_01: 1 → _02 (EQUALS 1),
 * 2 and more → _03 (GE 2), 0 → itself [src: CN btl_pfb_fx_token_3 token_10073_morphs_ghost_01 `_effects`].
 */
export function stackVariant(sw, count) {
  for (const r of sw?.effects || []) if (compare(count, r.cmp, r.n)) return r.key;
  return null;
}

const VARIANT_ENTRIES = new WeakMap();
/** A wanted loop entry played as its stack variant `key` (same placement and hold). */
const variantEntry = (e, key) => {
  let m = VARIANT_ENTRIES.get(e);
  if (!m) VARIANT_ENTRIES.set(e, m = new Map());
  if (!m.has(key)) m.set(key, Object.freeze({ ...e, key, directionType: null, slots: null }));
  return m.get(key);
};

/**
 * (fork) Talent shields the sim keeps in a kit buff of its own — no b.snap `layers` (snapshot.js layerView sums the
 * engine's shieldHits) —, by unit: the official loop that holds while the unit has a layer, counted from the kit's fx
 * ('shield' a layer gained, 'shieldBreak' one spent; the kit sends 'shield' only below its cap). 薇薇安娜's 散华
 * (op-vvana.js 'talent:vvana:shield'; the client's vvana_t_2 CreateBuff vvana_t_2[block_melee] at ON_OUTPUT_DAMAGE, its
 * effect vvana_buff_01 — no client signal reaches that event, so the binding never played).
 */
export const FX_SHIELDS = Object.freeze({ char_4098_vvana: 'vvana_buff_01' });

/**
 * (fork) Kit buffs whose layer count the sim sends (fx 'buffLayers' { id, n, max, skill: tag }, at every change), by
 * unit → tag → the official loops held on the owner while it has at least `min` layers ('max': every one). No client
 * signal reaches the events the client's templates create these buffs at. 塔露拉 (op-oxi.js): 【怒火】 'oxi:rage' —
 * oxi_t_1_arcane_manager stacks oxi_t_1_arcane_stack (overrideEffectKey oxi_buff_02) from one layer and, at max_stack_cnt,
 * adds oxi_t_1_arcane_full_fx (oxi_buff_03), which her next normal attack finishes (oxi_t_1_attack_completed); her S2
 * stack 'oxi:stack' — oxi_s_2_stack carries oxi_skill_02_buff_01 while a layer is left (SkillFx leaves that loop to this).
 */
export const FX_LAYERS = Object.freeze({
  char_4247_oxi: Object.freeze({
    'oxi:rage': Object.freeze([Object.freeze({ key: 'oxi_buff_02', min: 1 }), Object.freeze({ key: 'oxi_buff_03', min: 'max' })]),
    'oxi:stack': Object.freeze([Object.freeze({ key: 'oxi_skill_02_buff_01', min: 1 })]),
  }),
});
const NO_KEYS = Object.freeze(new Set());
const LAYER_KEYS = new Map(Object.entries(FX_LAYERS).map(([unit, tags]) => [unit, new Set(Object.values(tags).flat().map((r) => r.key))]));
/** The loop keys a unit's layer counts hold (FX_LAYERS), an empty set for any other unit. */
export const layerKeysOf = (unitKey) => LAYER_KEYS.get(unitKey) ?? NO_KEYS;
/** The FX_LAYERS rows a count holds now: n ≥ min ('max': n ≥ max, max ≥ 1). */
export function layerRowsOn(rows, n, max) {
  return (rows || []).filter((r) => (r.min === 'max' ? max >= 1 && n >= max : n >= r.min));
}

export class TalentFx {
  constructor(w) {
    this.w = w;
    this.units = new Map();   // battle id → U | null
    this.wasActive = false;
  }

  active() { return !!this.w.ofx.active && !!this.w.idx; }

  clear() {
    for (const U of this.units.values()) if (U) this._stopAll(U);
    this.units.clear();
  }

  // ---- resolution -------------------------------------------------------------------------------------------------

  /** The record of a battle unit, or null when none of its talents or abilities can play. */
  of(v) {
    if (!v || !this.w.idx) return null;
    const id = idOf(v);
    if (id == null) return null;
    let U = this.units.get(id);
    if (U === undefined) {
      U = null;
      const info = v.info || null;
      if (info && info.kind !== 'device' && info.kind !== 'item') {
        const key = this.w.unitKeyOf(v);
        let rec = null;
        try { rec = typeof this.w.opts.record === 'function' ? this.w.opts.record(info) || null : null; } catch { rec = null; }
        const all = key ? talentBindings(this.w.idx, key, { info, rec }) : [];
        // (a 驭械术士's floating unit — the passive general ability beside her funnel shot — is FunnelFx's to draw)
        const binds = all.filter((b) => (bindable(b).ok || b.when === 'attack') && !this.w.funnels?.owns(key, b));
        // (rows a b.snap fxs row holds — on other units, a state the sim signals, an unmapped row of such a buff: targetRows)
        const hasTargets = all.some((b) => b.plan?.targets?.length || b.plan?.state?.length
          || b.plan?.unmapped?.some((e) => e.buff && stateRow(e.buff, e.key)));
        const hasBuffHits = key ? Object.values(this.w.idx?.units?.[key]?.talents || {})
          .some((t) => Array.isArray(t?.uses) && t.uses.some((u) => u && (u.role === 'hit' || u.role === 'trigger'))) : false;
        if (binds.length || FX_LAYERS[key] || hasTargets || hasBuffHits) {
          U = {
            id, key, v, binds, binds0: all, rec, standing: false, born: false,
            loops: new Map(),   // `${key}|${at}` → { h, e }
            sloops: new Map(),  // (fork) `${summon id}|${key}` → { h, e }: rows played on its summons (onSummons)
            act: new Map(),     // binding id → on last frame
            mem: new Map(),     // binding id → toggle memory
            held: [],           // a 重生's handler loops (until the stand-up)
            post: [],           // entries the 重生 left on (INFINITY buffs) — while the unit stands
            inv: null,          // { until, entries } the 无敌 window after a 重生
          };
        }
      }
      this.units.set(id, U);
    }
    if (U) U.v = v;
    return U;
  }

  // ---- playing ----------------------------------------------------------------------------------------------------

  _key(e, v) {
    if (!e.directionType || !Array.isArray(e.slots) || !e.slots.some(Boolean)) return e.key;
    return slotKey(e, DIRS[this.w._dirIndex(e.directionType, v)]);
  }

  /** Play an entry on a view: a loop follows the unit's mount point and is never dropped; a held row stops after a cast. */
  _play(e, v, o = {}) {
    if (!v) return null;
    const k = this._key(e, v);
    if (!k) return null;
    const loop = !!o.loop;
    const h = this.w.playOn(k, v, { follow: loop || e.hold === 'cast', loop, important: loop || e.hold === 'cast', toward: o.toward, flipFrom: o.flipFrom, by: o.by });
    if (h && !loop && (e.hold === 'cast' || e.loop)) this._later(o.holdS ?? TALENT_CAST_S, () => h.stop());
    return h;
  }

  _later(s, fn) {
    const ofx = this.w.ofx;
    (ofx.timers || (ofx.timers = [])).push({ at: ofx.time + Math.max(0, s), fn });
  }

  /** The one-shot rows of a binding: start / range rows that are not loops, its attacks' casts (on the owner). */
  _shots(b, v, { attacks = true } = {}) {
    let drew = false;
    const rows = [...b.plan.start, ...b.plan.range].filter((e) => e.hold !== 'skill' && !isPost(e));
    if (attacks) for (const a of b.plan.attacks) rows.push(...a.cast, ...a.range);
    for (const e of uniq(rows)) if (this._play(e, v)) drew = true;
    return drew;
  }

  /** The loop entries a binding keeps while it is in force (hold 'skill'), placed on the owner. */
  _loopsOf(b) {
    return [...b.plan.loop, ...b.plan.start, ...b.plan.range].filter((e) => e.hold === 'skill' && !isPost(e));
  }

  /**
   * The layer order of a binding's per-layer loops (DESIGN §33.16), bottom to top, or null: loops its buffs create with
   * CreateBuff(s) at a buff event whose prefabs pause one another (PauseAnotherEffect — 泥岩's talent: mudrok_t_1[init] /
   * [recharge] create a buff per 护盾 layer, mudrok_buff_01_start pauses _02 and _03, _02 pauses _03: the bottom one
   * pauses none). undefined while a prefab still loads (asked again next frame).
   */
  _layerOrder(b, loops) {
    if (b.layerOrder !== undefined) return b.layerOrder;
    const keys = [...new Set(loops.filter(layerCandidate).map((e) => e.key))];
    if (keys.length < 2) return (b.layerOrder = null);
    // (fork, 2026-12-13) FxLibrary.def answers null both for a prefab not loaded yet and for a missing one: wait (and
    // ask for the load) until each key has an answer — judged on the first frame, before the loops had loaded, the
    // order was cached as none and 泥岩 showed all three layer loops (_01, the three-layer look, on top) from her deploy
    // whatever her layers, none included
    const lib = this.w.ofx.lib;
    const pending = typeof lib.loaded === 'function' ? keys.filter((k) => !lib.loaded(k)) : [];
    if (pending.length) { for (const k of pending) lib.load?.(k)?.catch?.(() => {}); return undefined; }
    const defs = keys.map((k) => lib.def(k));
    const pauses = defs.map((d) => new Set((d?.pauses || []).map((q) => q.key).filter((k) => keys.includes(k))));
    if (!pauses.some((p) => p.size)) return (b.layerOrder = null);
    return (b.layerOrder = keys.map((k, i) => ({ k, n: pauses[i].size })).sort((x, y) => x.n - y.n).map((x) => x.k));
  }

  /**
   * The loops a binding keeps now: a per-layer stack (_layerOrder) on an ally plays its lowest n for the n hit-negating
   * layers the sim reports (b.snap `layers`; the top one shows — system.js pauses the rest): 1 → mudrok_buff_03_start,
   * 2 → _02, 3 → _01, none at 0; each layer gained plays the binding's start one-shots again (mudrok_buff_01_begin, the
   * [recharge] template's CreateEffect). An enemy keeps the whole stack while its barrier holds (鼠王, 泥岩 boss: the top
   * variant until 'shieldBreak' — our barrier is one part, the client's three [ASSUMED]).
   */
  _layerLoops(U, b, v, loops) {
    const order = this._layerOrder(b, loops);
    // (fork, 2026-12-13) while the layer prefabs still load, none of the per-layer candidates plays: before, all of them
    // did for those frames, the three-layer look on top at any layer count
    if (order === undefined) return loops.filter((e) => !layerCandidate(e));
    if (!order || v.isEnemy || v.info?.side === 'enemy') return loops;
    const n = Math.max(0, Number(v.layers) | 0);
    const mem = U.layerN || (U.layerN = new Map());
    const was = mem.get(b.id);
    mem.set(b.id, n);
    if (was !== undefined && n > was) this._shots(b, v, { attacks: false });
    const keep = new Set(order.slice(0, n));
    return loops.filter((e) => !order.includes(e.key) || keep.has(e.key));
  }

  _stopAll(U) {
    for (const t of U.loops.values()) t.h.stop();
    U.loops.clear();
    for (const t of U.sloops?.values() || []) t.h.stop();
    U.sloops?.clear();
    for (const h of U.held) h.stop();
    U.held = [];
    U.post = [];
    U.inv = null;
    U.act.clear();
    U.layerN?.clear();
  }

  // ---- signals ----------------------------------------------------------------------------------------------------

  /** 'deploy' / 'spawn': the unit stands; the deploy bindings' one-shots and 'born' triggers, once per life. */
  deployed(v) {
    const U = this.of(v);
    if (!U) return false;
    const first = !U.born;
    U.standing = true;
    U.born = true;
    if (!first || !this.active()) return false;
    let drew = false;
    for (const b of U.binds) {
      if (b.when === 'deploy' && this._modeOk(U, b)) { if (this._shots(b, v)) drew = true; U.act.set(b.id, true); }
      else if (triggerKinds(b).includes('born') && this._fire(U, b, v)) drew = true;
    }
    return drew;
  }

  /** Death / leak / retreat: the unit's loops stop; its next deploy is a new life. */
  release(v) {
    const id = idOf(v);
    const U = id != null ? this.units.get(id) : null;
    if (!U) return;
    this._stopAll(U);
    U.standing = false;
    U.born = false;
    U.fxShield = 0;
    U.fxLayers = null;
    U.stacks = null;
  }

  /**
   * (fork) Wanted loops whose prefab swaps by a buff's stack count (effect.js `stackSwitch`, the client's
   * SwitchableMultiEffectByBuffStackCnt): the variant the count picks plays in the effect's place — the client pauses
   * the original while it shows another — and the prefab's `_switchEffect` plays on the unit at each change (at the
   * first look only with `onInit`). The count is read every `interval` s of battle time, as the client's Update does.
   * The client resumes the paused original when the count falls back; here it starts again.
   */
  _stackSwap(U, v, want, now) {
    const lib = this.w.ofx?.lib;
    if (!lib || !want.size) return;
    for (const [k, e] of [...want]) {
      const sw = lib.def(e.key)?.stackSwitch;
      if (!sw) continue;
      const st = U.stacks || (U.stacks = new Map());
      let s = st.get(k);
      if (!s || now >= s.next) {
        const key = stackVariant(sw, stackCount(v, sw.buff)) || e.key;
        if (sw.switchKey && (s ? key !== s.key : sw.onInit)) this._play({ key: sw.switchKey }, v);
        s = { key, next: now + sw.interval };
        st.set(k, s);
      }
      if (s.key !== e.key) {
        want.delete(k);
        const ve = variantEntry(e, s.key);
        want.set(`${ve.key}|${ve.at}`, ve);
      }
    }
  }

  /** A triggered node casts: its rows once (held rows for a cast, loops for TRIGGER_HOLD_S). */
  _fire(U, b, v) {
    let drew = this._shots(b, v);
    for (const e of uniq(this._loopsOf(b))) {
      const h = this._play(e, v, { loop: true });
      if (h) { drew = true; this._later(TRIGGER_HOLD_S, () => h.stop()); }
    }
    return drew;
  }

  /**
   * A kit fx naming the unit (`extra.id`) at (x, y): the nodes its template triggers cast (talents.js triggerKinds) — a
   * talent strike's (pointKinds: 新约能天使's 'airstrike' marked `talent`) hits on the ground at (x, y) —, or a talent's added attack —
   * 'extraAttack' (守林人's 受选之人) plays the talent attack's casts on the owner and its hits on the target of the attack
   * just made (FxWiring.lastTarget). Returns true when something official drew (the procedural fx is skipped).
   */
  fx(kind, extra, x = NaN, y = NaN) {
    if (!this.active() || !extra || typeof extra !== 'object' || extra.id == null) return false;
    const U = this.units.get(extra.id) ?? (this.w.view(extra.id) ? this.of(this.w.view(extra.id)) : null);
    if (!U || !U.v) return false;
    // (fork) a talent shield counted from its fx (FX_SHIELDS): its loop holds while a layer is left (sync)
    const sk = FX_SHIELDS[U.key];
    if (sk && (kind === 'shield' || kind === 'shieldBreak')) {
      U.fxShield = Math.max(0, (U.fxShield | 0) + (kind === 'shield' ? 1 : -1));
      return kind === 'shield' && this.w.ofx.lib.has(this.w.skinKey(sk, U.v));
    }
    // (fork) a kit buff's layer count (FX_LAYERS): its loops hold from it (sync); nothing is drawn at the fx itself
    if (kind === 'buffLayers') {
      const tag = typeof extra.skill === 'string' ? extra.skill : '';
      if (!FX_LAYERS[U.key]?.[tag]) return false;
      (U.fxLayers || (U.fxLayers = new Map())).set(tag, { n: Math.max(0, Number(extra.n) || 0), max: Math.max(0, Number(extra.max) || 0) });
      return true;
    }
    // an arts barrier (the sim's artsBarrier: 'phase' kind 'artsBarrier' as it is raised, 'shieldBreak' as it breaks):
    // the loops of a barrier talent (its key names a shield) last while it holds [ASSUMED: the client's buff ends there]
    if (kind === 'shieldBreak') { U.broken = true; return false; }
    if (kind === 'phase' && extra.kind === 'artsBarrier') { U.broken = false; return false; }
    let drew = false;
    if (kind === 'extraAttack') {
      const tgt = this.w.lastTarget(U.id);
      for (const b of U.binds) {
        if (b.when !== 'attack' || !this._modeOk(U, b)) continue;
        for (const a of b.plan.attacks) {
          for (const e of uniq([...a.cast, ...a.range])) if (this._play(e, U.v, { toward: tgt || undefined })) drew = true;
          if (tgt) for (const e of uniq(a.hit[0] || [])) if (this._play(e, tgt, { flipFrom: U.v })) drew = true;
        }
      }
      return drew;
    }
    // (fork) 圣聆初雪 T2 death-save ('blessing', chess_char_6_02-sbell2.js): passive buff sbell2_t2[escape_dead]
    // plays its ON_BUFF_FINISH effect (sbell2_revive) when the fatal blow is prevented [src: official index.json
    // char_1046_sbell2.talents['2']].
    if (kind === 'blessing') {
      for (const b of U.binds) {
        if (b.source !== 'talent' || !this._modeOk(U, b, true)) continue;
        for (const e of uniq(b.plan?.end || [])) {
          if (this._play(e, U.v, { holdS: TRIGGER_HOLD_S })) drew = true;
        }
      }
      return drew;
    }
    // (fork) a kit's 'ability' fx: the bindings its template triggers (talents.js triggerKinds), else a binding without a
    // trigger whose rows carry that buff (a trait's _activeBuffsWhenProjectileComeback: 娜仁图亚's narant_s_3[AOE])
    if (kind === 'ability' && typeof extra.name === 'string') {
      const name = extra.name;
      kind = `ability:${name}`;
      let any = false;
      for (const b of U.binds0 || U.binds) {
        if (triggerKinds(b).length || !this._modeOk(U, b, true)) continue;
        const rows = uniq([...(b.plan?.start || []), ...(b.plan?.loop || [])]).filter((e) => e.buff === name);
        for (const e of rows) if (this._play(e, U.v, { holdS: TALENT_CAST_S })) any = true;
      }
      // (fork) …else an ability binding the kit names by its key (the index ability's name: 重犯's LibertyOthersAbility at
      // its first liberation, whose cast effect is a start row with no buff) — its start rows, once
      if (!any) {
        for (const b of U.binds0 || U.binds) {
          if (b.source !== 'ability' || b.key !== name || triggerKinds(b).length || !this._modeOk(U, b, true)) continue;
          for (const e of uniq(b.plan?.start || [])) if (this._play(e, U.v, { holdS: TALENT_CAST_S })) any = true;
        }
      }
      if (any) return true;
    }
    for (const b of U.binds) {
      if (!triggerKinds(b).includes(kind) || !this._modeOk(U, b, true)) continue;
      const point = pointKinds(b).includes(kind);
      if (point && !extra.talent) continue;   // the same kind of a skill's (新约能天使's S3 delivery)
      if (point ? this._strike(b, U.v, x, y) : this._fire(U, b, U.v)) drew = true;
    }
    return drew;
  }

  /** A talent strike at (x, y): its attacks' first hit group on the ground there (the struck spot), turned from `src`. */
  _strike(b, src, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const at = this.w.skills._ground(x, y);
    let drew = false;
    for (const a of b.plan.attacks) for (const e of uniq(a.hit[0] || [])) if (this._play(e, at, { flipFrom: src })) drew = true;
    return drew;
  }

  /** The owner's skill turned on: its ON_SKILL_START triggers. */
  skill(v, on) {
    const U = on ? this.of(v) : null;
    if (!U || !this.active()) return false;
    let drew = false;
    for (const b of U.binds) if (triggerKinds(b).includes('skill') && this._fire(U, b, v)) drew = true;
    return drew;
  }

  /**
   * A sim form fx of the unit: a 重生's knock-out — 'reborn' (the leaders' 重生) / 'stone' (守墓石像) — plays the reborn
   * talent's handler rows (its emitter's ON_CAST_START rows, held until the stand-up) and `_effects`; the stand-up —
   * 'form2' / 'fly' — stops them and plays the end rows, then the talent's buffs: the 无敌 loop for its blackboard time
   * (index v3 `life.key` → our record's talents.bb), an INFINITY buff while the unit stands, an IMMEDIATELY one once; a
   * husk's revival ('revived') plays its ManualTriggerRebornTalent's `_effects`. Returns true when something drew.
   */
  form(v, form, extra = null) {
    const U = this.of(v);
    if (!U || typeof form !== 'string') return false;
    const reborn = U.binds.filter((b) => b.when === 'reborn');
    if (!reborn.length || !this.active()) return false;
    let drew = false;
    if (KO_FORMS.has(form)) {
      for (const h of U.held) h.stop();
      U.held = [];
      for (const b of reborn) {
        if (b.class === 'ManualTriggerRebornTalent' || b.class === 'RallyPointRebornTalent') continue;
        for (const e of uniq([...b.plan.start, ...b.plan.range, ...b.plan.loop].filter((x) => !isPost(x)))) {
          // the handler's rows (ON_CAST_START … ON_CAST_END) last the 重生; a buff it gives once (IMMEDIATELY) plays once
          const held = e.life?.type !== 'IMMEDIATELY' && (e.hold === 'cast' || e.hold === 'skill' || e.loop);
          const h = this._play({ ...e, hold: held ? null : e.hold }, v, { loop: held });
          if (!h) continue;
          drew = true;
          if (held) U.held.push(h);
        }
      }
      // a 重生 without a stand-up fx (the battle ended): its loops end with the knock-out's duration, or after 10 s
      const dur = Number(extra?.dur);
      const held = U.held.slice();
      if (held.length) this._later(dur > 0 ? dur + 1 : 10, () => { for (const h of held) h.stop(); });
      return drew;
    }
    if (UP_FORMS.has(form) || form === 'revived') {
      for (const h of U.held) h.stop();
      U.held = [];
      const now = this.w.ofx.time;
      for (const b of reborn) {
        const manual = b.class === 'ManualTriggerRebornTalent';
        if ((form === 'revived') !== manual || b.class === 'RallyPointRebornTalent') continue;
        if (manual) { if (this._shots(b, v, { attacks: false })) drew = true; continue; }
        for (const e of uniq(b.plan.end)) if (this._play(e, v)) drew = true;
        for (const e of uniq([...b.plan.loop, ...b.plan.start, ...b.plan.range].filter(isPost))) {
          const life = lifeOf(e.life, U.rec?.talents?.bb, b.bb);
          if (life?.once) { if (this._play({ ...e, hold: null }, v)) drew = true; }
          else if (life?.s > 0) { U.inv = U.inv || { until: 0, entries: [] }; U.inv.until = Math.max(U.inv.until, now + life.s); U.inv.entries.push(e); drew = true; }
          else if (life?.skill || !e.life) { U.post.push(e); drew = true; }
        }
      }
      return drew;
    }
    return false;
  }

  // ---- the frame --------------------------------------------------------------------------------------------------

  /** The unit's attack mode now (FxWiring.mode: its skill's mode, a form's, else Default), once per frame. */
  _modeName(U) {
    if (U.modeAt === this.w.skills.frame) return U.modeName;
    const u = this.w.unitOf(U.v);
    const m = u ? this.w.mode(u, U.v) : null;
    U.modeAt = this.w.skills.frame;
    U.modeName = m?.name ?? null;
    return U.modeName;
  }

  /** Whether a binding's mode holds: a node in a mode only while that mode is on, a general ability while one of its. */
  _modeOk(U, b, triggered = false) {
    if (!b.mode && !b.modes) return true;
    // a triggered node in a mode casts as the trigger comes (the trigger often switches to that mode: 风丸's 替身)
    if (triggered) return true;
    const name = this._modeName(U);
    return b.modes ? b.modes.includes(name) : b.mode === name;
  }

  /** Whether a binding is in force now (its loops play): passive and deploy while standing, toggles while they hold. */
  _inForce(U, b, v, now) {
    if (U.broken && /shield|barrier/i.test(b.key || '')) return false;
    if (b.when === 'passive' || b.when === 'deploy') return this._modeOk(U, b);
    if (b.when === 'toggle') {
      if (!this._modeOk(U, b)) return false;
      let mem = U.mem.get(b.id);
      if (!mem) { mem = {}; U.mem.set(b.id, mem); }
      return toggleOn(b, v, mem, now, { bb: U.rec?.talents?.bb, prefix: b.bb }, UF) === true;
    }
    return false;
  }

  sync(views) {
    const active = this.active();
    if (!active) {
      if (this.wasActive) for (const U of this.units.values()) if (U) { for (const t of [...U.loops.values(), ...U.sloops.values()]) t.h.stop(); U.loops.clear(); U.sloops.clear(); }
      this.wasActive = false;
      for (const v of views) v.officialBody = false;
      return;
    }
    this.wasActive = true;
    const now = this.w.ofx.time;
    views = [...views];
    // (fork) the battle's live summons by summoner (UnitInfo summonerId): an onSummons binding's rows play on them
    const summons = new Map();
    for (const s of views) {
      const by = s?.info?.summonerId;
      if (by == null || s.alive === false || s.destroyed || s.down) continue;
      (summons.get(by) || summons.set(by, []).get(by)).push(s);
    }
    for (const v of views) {
      v.officialBody = false;
      const U = this.of(v);
      if (!U) continue;
      const up = v.alive !== false && !v.destroyed && !v.down;
      if (!up) { if (U.standing || U.loops.size || U.sloops.size) this.release(v); continue; }
      if (!U.standing) { U.standing = true; U.born = true; }   // a view built mid-battle: its loops, not its deploy rows
      const want = new Map();
      const wantS = new Map();
      // (fork) an idle buff the owner's skill finishes while it is on (SkillFx.idleOff: char_1046_sbell2's sbell2_idle)
      const hide = this.w.skills?.idleOff?.(v) || null;
      for (const b of U.binds) {
        const on = this._inForce(U, b, v, now);
        const was = !!U.act.get(b.id);
        if (on && !was && b.when !== 'deploy') this._shots(b, v, { attacks: false });
        if (!on && was) for (const e of uniq(b.plan.end)) this._play(e, v);
        U.act.set(b.id, on);
        if (!on) continue;
        // (fork) onSummons (talents.js summonTargets): its target rows on each live summon of this unit; a row held for the
        // skill only while the owner's skill is on [ASSUMED: kalts_s_N[token_eff] lasts its skill]
        const st = summonTargets(b);
        if (st) {
          const skillOn = !!this.w.skills?.state?.(v)?.on;
          for (const s of summons.get(U.id) || []) for (const e of st) if (e.hold !== 'skill' || skillOn) wantS.set(`${s.info?.id ?? s.id}|${e.key}`, { e, s });
          continue;
        }
        for (const e of this._layerLoops(U, b, v, this._loopsOf(b))) if (!hide?.has(e.buff)) want.set(`${e.key}|${e.at}`, e);
      }
      for (const e of U.post) want.set(`${e.key}|${e.at}`, e);
      if (U.fxShield > 0 && FX_SHIELDS[U.key]) { const e = shieldEntry(FX_SHIELDS[U.key]); want.set(`${e.key}|${e.at}`, e); }
      if (U.fxLayers) {
        for (const [tag, c] of U.fxLayers) {
          for (const r of layerRowsOn(FX_LAYERS[U.key]?.[tag], c.n, c.max)) { const e = shieldEntry(r.key); want.set(`${e.key}|${e.at}`, e); }
        }
      }
      if (U.inv && now < U.inv.until) for (const e of U.inv.entries) want.set(`${e.key}|${e.at}`, e);
      else if (U.inv) U.inv = null;
      this._stackSwap(U, v, want, now);
      // (a prefab that does not loop plays once while it is wanted — its record stays, so it is not started again)
      for (const [k, t] of U.loops) if (!want.has(k) || (!t.h.alive && t.e.loop)) { if (!want.has(k)) t.h.stop(); U.loops.delete(k); }
      for (const [k, e] of want) {
        if (U.loops.has(k)) continue;
        const h = this._play(e, v, { loop: true });
        if (h) U.loops.set(k, { h, e });
      }
      // (fork) a talent's or ability's loop plays on it: a model whose own clips hide it (the 卡尔顿: spine.js
      // restoreFlatHiddenAlpha `flatHidden`) gives way to that effect, its body in the game (render/units.js `bodyOff`)
      for (const t of U.loops.values()) if (t.e.loop && t.h.alive !== false) { v.officialBody = true; break; }
      for (const [k, t] of U.sloops) if (!wantS.has(k) || (!t.h.alive && t.e.loop)) { if (!wantS.has(k)) t.h.stop(); U.sloops.delete(k); }
      for (const [k, { e, s }] of wantS) {
        if (U.sloops.has(k)) continue;
        const h = this._play(e, s, { loop: true, by: v });
        if (h) U.sloops.set(k, { h, e });
      }
    }
  }

  /**
   * (fork) The target rows of `v`'s talent and ability bindings for buff `buff` (plan.targets with that `buff`): what a
   * b.snap fxs row [buff, src = v] shows on its carrier (SkillFx._states; the sim's fxState at the moment the client gives
   * that buff — 帕拉斯's 峰值状态, 缄默德克萨斯's 刀伤 …), filtered as a skill's plan.state (skills.js stateEntries:
   * STATE_BUFFS, a `look` keeps its branch's keys).
   */
  targetRows(v, buff, look = null) {
    const U = this.of(v);
    if (!U || typeof buff !== 'string') return [];
    const rows = [];
    for (const b of U.binds0 || U.binds) {
      const p = b.plan;
      // (fork) Tools 2: and the buff hit rows (each.hit with a `buff`: 'Gunshatter''s trample hit)
      const hits = (p?.each?.hit || []).flat().filter((e) => e?.buff);
      for (const e0 of [...(p?.state || []), ...(p?.targets || []), ...(p?.start || []), ...(p?.loop || []), ...(p?.unmapped || []), ...hits]) {
        // (an unmapped or state row — a condition the client checks — is a plain record: its loop from the prefab)
        const e = 'loop' in e0 ? e0 : { ...e0, loop: this.w.idx?.prefabs?.[e0.key]?.looping !== false };
        if (e.buff === buff && !rows.some((x) => x.key === e.key)) rows.push(e);
      }
    }
    if (!rows.length) rows.push(...this._childRows(U, buff));
    return stateEntries(rows, buff, look);
  }

  /**
   * (fork) The rows of buff `buff` from the unit's talent uses no binding's target rows hold — a use on a child of its
   * talent's node (an ActiveAbilityWrapper's inner ability: 深池伙友卫队's `Talent/traitAbility/TauntLevelUp`, which
   * nodeUses does not match), or one planned at an event (plan.trigger) — planned like a binding's, for a b.snap fxs row
   * the sim signals (targetRows; cached per unit and buff).
   */
  _childRows(U, buff) {
    const memo = U.childRows || (U.childRows = new Map());
    if (memo.has(buff)) return memo.get(buff);
    const out = [];
    for (const [name, t] of Object.entries(this.w.idx?.units?.[U.key]?.talents || {})) {
      const uses = (Array.isArray(t?.uses) ? t.uses : []).filter((u) => u && u.buff === buff);
      if (!uses.length) continue;
      const p = planUses(this.w.idx, emptyPlan(U.key, name), uses, { mode: null, abilities: t.abilities });
      // (and a talent's rows at an event the client never sees — 吉兆飞鳞's sprint at its first damage taken: plan.trigger)
      for (const e0 of [...p.state, ...p.targets, ...p.start, ...p.loop, ...p.unmapped, ...p.trigger]) {
        const e = 'loop' in e0 ? e0 : { ...e0, loop: this.w.idx?.prefabs?.[e0.key]?.looping !== false };
        if (e.buff === buff && !out.some((x) => x.key === e.key)) out.push(e);
      }
    }
    memo.set(buff, out);
    return out;
  }

  /**
   * (fork) The rows of `v`'s talents and abilities whose template matches `buff` (checking the innermost `→ template`
   * step in `from`, else the outer `buff`), whatever their place in the plan: what a 'dmg' event's hint [template, src = v]
   * plays on its target (sim attack/health.js pushHitFx — e.g. clemnt_t1[dice_damage] → clemnt_talent_hit_01, or
   * child-node tile listeners like sbell2_t1[enemy_enter] → sbell2_t1[s2_dot]). Cached per unit and buff.
   */
  buffRows(v, buff) {
    const U = this.of(v);
    if (!U || typeof buff !== 'string') return [];
    const memo = U.buffRows || (U.buffRows = new Map());
    if (memo.has(buff)) return memo.get(buff);
    const out = [];
    const add = (e) => {
      if (e && innerTemplate(e) === buff && e.key && !out.some((x) => x.key === e.key)) out.push(e);
    };
    for (const b of U.binds0 || U.binds) {
      const p = b.plan;
      if (!p) continue;
      for (const list of [p.state, p.targets, p.start, p.loop, p.end, p.trigger, p.unmapped]) for (const e of list || []) add(e);
      for (const g of p.each?.hit || []) for (const e of g || []) add(e);
    }
    if (!out.length) {
      for (const [name, t] of Object.entries(this.w.idx?.units?.[U.key]?.talents || {})) {
        const uses = (Array.isArray(t?.uses) ? t.uses : []).filter((u) => u && innerTemplate(u) === buff);
        if (!uses.length) continue;
        const p = planUses(this.w.idx, emptyPlan(U.key, name), uses, { mode: null, abilities: t.abilities });
        for (const e of [...p.state, ...p.targets, ...p.start, ...p.loop, ...p.unmapped, ...p.trigger, ...(p.each?.hit || []).flat()]) {
          add(e);
        }
      }
    }
    memo.set(buff, out);
    return out;
  }

  /** Every key the battle's units' talents and abilities can play (preloading). */
  keys(views) {
    const out = new Set();
    for (const v of views) {
      const U = this.of(v);
      if (!U) continue;
      for (const b of U.binds) for (const k of bindingKeys(b)) out.add(k);
      // (fork) and the rows a b.snap fxs row can hold (targetRows: an unbindable binding's state rows — OpFor: BlackCloud's
      // ammo glow): unloaded, their first particles drew untextured (black shards)
      for (const b of U.binds0 || []) for (const e of [...(b.plan?.state || []), ...(b.plan?.unmapped || [])]) if (e?.buff && e.key && stateRow(e.buff, e.key)) out.add(e.key);
      // Child-node talent hit/trigger uses (e.g. SnowAccumulation sbell2_buff_01_hit_01/02) are resolved via buffRows
      for (const t of Object.values(this.w.idx?.units?.[U.key]?.talents || {})) {
        for (const u of t?.uses || []) {
          if ((u?.role === 'hit' || u?.role === 'trigger') && Array.isArray(u.keys)) {
            for (const k of u.keys) if (typeof k === 'string') out.add(k);
          }
        }
      }
      if (FX_SHIELDS[U.key]) out.add(FX_SHIELDS[U.key]);
      for (const k of layerKeysOf(U.key)) out.add(k);
    }
    return [...out];
  }
}

/** Innermost template key in a use's `from` chain (`'A → template B → template C'` → `'C'`), else its outer `buff`. */
function innerTemplate(e) {
  const m = /→\s*template\s+([^\s→]+)\s*$/.exec(String(e?.from || ''));
  return m ? m[1] : (e?.buff ?? null);
}

export { nodeUses };
