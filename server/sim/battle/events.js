// server/sim/battle/events.js — Battle methods: client events (DESIGN §8.2 tuples, bounded buffer), the snapshot, field
// meta, fx and the sim log.
// Installed on Battle.prototype by server/sim/Battle.js (a method container: never instantiated; `this` is the battle).

import { bondTimerView } from '../content/bonds/timers.js';
import { EVENT_BUFFER_CAP } from '../constants.js';
import { elementView } from '../attack.js';
import { unitInfo, snapshotUnits, ammoView, wolfView, signView, extraSpView, negView, moteView, tileStackView, coinView, statusView, shieldView, mysticView, layerView, chargeView, fxStateView } from '../snapshot.js';

export class BattleEvents {
  fx(kind, params = {}) {
    const { x = 0, y = 0, ...extra } = params || {};
    this._ev(['fx', kind, Math.round(x * 100) / 100, Math.round(y * 100) / 100, extra]);
  }

  /**
   * (fork) One tick of an official buff's periodic trigger (ON_BUFF_TRIGGER: a lasting skill's damage / heal tick), which
   * the client otherwise never sees (a dmg / heal event names no source): fx 'tick' { id: the unit whose skill it is, on:
   * the unit the official effect plays on, skill: the kit's tag, key?: only that effect key of the skill's tick rows }.
   * Display only (render/vfx/skillfx.js plays the plan's 'tick' rows on `on`, also after the skill ended; audio.js
   * fxSounds 'tick|<tag>' its sound; `src`: the unit whose sound table has it when `owner` is a summon).
   */
  tickFx(owner, on, skill, key = null, src = null) {
    if (!owner || !on) return;
    this.fx('tick', { x: on.x, y: on.y, id: owner.id, on: on.id, skill, ...(key ? { key } : {}), ...(src ? { src: src.id } : {}) });
  }

  /**
   * (fork) The official buff `buff` (the client's key: buff_template_holder, index.json uses' `buff`) on `unit` turns on
   * or off — the lasting effects of a moment the client never sees, shown while it lasts (b.snap `fxs`, snapshot.js
   * fxStateView). `src`: the unit whose skill or talent made it (default: the carrier); `look`: the official branch the
   * kit reached (skills.js STATE_BUFFS), changed in place by calling again; `dur`: it ends by itself that many seconds
   * from now (the official buff's lifeTime). Display only: no sim state reads it, it sends no event and the golden canon
   * leaves the snapshot table out. It lasts the unit's deployment at most.
   */
  fxState(unit, buff, on, { src = null, look = null, dur = Infinity } = {}) {
    if (!unit || typeof buff !== 'string' || !buff) return;
    if (!on) { unit.fxStates?.delete(buff); return; }
    const srcId0 = src == null ? null : typeof src === 'object' ? src.id : src;
    const srcId = srcId0 === unit.id ? null : srcId0;
    const was = unit.fxStates?.get(buff);
    const until = dur > 0 ? this.time + dur : Infinity;
    if (was && was.src === srcId && was.look === look && was.seq === unit.deploySeq && was.until === until) return;
    (unit.fxStates || (unit.fxStates = new Map())).set(buff, { src: srcId, look, seq: unit.deploySeq, until });
  }

  /**
   * (fork) The same as fxState for a state the kit already keeps (a charge count, a mark, a mode …): `probe(unit)` is
   * read only when a snapshot is taken (snapshot.js fxStateView) — false / null: off, true: on, a string: on, in that
   * official branch (`look`), { src, look? }: on, given by unit (or id) src, in branch look. The giver: `src(unit)` when
   * passed (a summon's owner), else the object's src; none / null / the carrier itself: the carrier. Nothing runs in the
   * battle's ticks (the bots' budget). One probe per buff and unit (a later call replaces it).
   */
  fxProbe(unit, buff, probe, src = null) {
    if (!unit || typeof buff !== 'string' || !buff || typeof probe !== 'function') return;
    const list = unit.fxProbes || (unit.fxProbes = []);
    const i = list.findIndex((p) => p.buff === buff);
    const p = { buff, probe, src: typeof src === 'function' ? src : null };
    if (i >= 0) list[i] = p; else list.push(p);
  }

  log(msg) {
    const k = 'log:' + msg;
    if (this._errKeys.has(k)) return;
    this._errKeys.add(k);
    if (this.opts.verbose) this.logger.warn?.(`[sim] ${msg}`);
  }

  _ev(tuple) {
    if (!this.recordEvents) return;
    this._evq.push(tuple);
    if (this._evq.length > EVENT_BUFFER_CAP) this._evq.splice(0, this._evq.length - EVENT_BUFFER_CAP / 2);
  }

  /** Client-facing events since the last drain (DESIGN §8.2 tuples). */
  /**
   * Emit ['rate', id, seconds] for every unit whose own attack interval changed since the last tick (a skill turning on or
   * off, an attack-speed buff or debuff landing, a form change): the renderer paces the attack clip over the sim value
   * instead of guessing it from the operator record. Display only — nothing in the sim reads these tuples, and a unit's
   * first value already travels in its UnitInfo (`atkInterval`, snapshot.js unitInfo).
   *
   * The flag is raised where the interval is computed (units.js `_recalc`), so a tick with no stat change costs one
   * property read per unit — the heavy-field budget (test/sim/performance.test.js) does not move.
   */
  _emitRateChanges() {
    if (!this.recordEvents) return;
    for (const u of this.units) {
      if (!u._rateDirty) continue;
      u._rateDirty = false;
      if (!u.alive || !u.deployed) continue;
      const iv = Number(u.s && u.s.interval);
      if (!(iv > 0)) continue;
      const r = Math.round(iv * 1000) / 1000;
      // unitInfo seeds the birth value; the first changed value must reach the client too.
      if (u._rateSent === r) continue;
      u._rateSent = r;
      this._ev(['rate', u.id, r]);
    }
  }

  drainEvents() {
    const ev = this._evq;
    this._evq = [];
    return ev;
  }

  /**
   * Record that an enemy's attack recovery (atkStandUntil) is cut or ignored now — snapshot `standCut`, display metadata
   * (render/interp.js); never changes the attack's timing or state.
   */
  _cutAttackStand(unit) {
    if (unit.side === 'enemy' && Number.isFinite(unit.atkStandUntil) && unit.atkStandUntil > this.time) {
      unit.atkStandCutAt = this.time;
    }
  }

  /**
   * Compact full snapshot of this field (DESIGN §8.2 b.snap), plus (only when non-empty):
   *   down: [[id, respawnAt, respawnTime, state, row, col]] — operators that left the field waiting to redeploy (isDown): the
   *         game time their respawn timer ends, its length (s), constants.js DOWN_STATE and the tile they lie on (and
   *         come back on: _layBody — where they fell, or their home);
   *   elem: [[id, element, fill, cooldownEnd, cooldown]] — the element gauge each unit shows (attack/element.js elementView);
   *   ammo: [[id, rounds left, rounds in the magazine]] — a running ammo skill, whole rounds (snapshot.js ammoView): the segmented bar;
   *   wolves: [[id, 狼影 left, the talent's maximum]] — 伺夜's 狼群 (snapshot.js wolfView): the pips under the HP bar;
   *   sign: [[id, Sign left, max Sign]] — Typhon Mod V's Sign pips (snapshot.js signView): bottom-left of her sprite;
 *   extraSp: [[id, [[sp, spMax, state], ...]]] — extra SP bars for multi-skill allies (snapshot.js extraSpView);
   *   neg: [[id, fill]] — the share of its cap a negative-HP pool holds (snapshot.js negView; 斩业星熊's 我执): the red bar;
   *   st: [[id, status, endsAt, duration, value]] — the time left and the strength of each status icon (snapshot.js
   *       statusView): the ring around the icon and its number;
   *   sh: [[id, barrier]] — the 屏障 HP a unit holds (snapshot.js shieldView): the barrier over its HP bar;
   *   energy: [[id, stored, the trait's maximum]] — a 秘术师's stored attack energies (snapshot.js mysticView): the
   *         count under the HP bar;
   *   layers: [[id, n]] — the hit-negating 护盾 layers a unit holds (snapshot.js layerView: 泥岩's): the official layer
   *         effect it shows;
   *   charges: [[id, stored, maximum]] — the charges an ally's charge skill stores (snapshot.js chargeView: 卡涅利安's): the
   *         official sand armour of her charges;
   *   fxs: [[id, buff, src, look]] — (fork) the official buffs whose lasting effects a unit shows now (snapshot.js
   *         fxStateView, Battle.fxState: the moments the client never sees), by the client's buff key; src the unit that
   *         made it (null: itself), look the official branch (null: every effect of the buff);
   *   bondTimers: [[id, [{ id: effectId, count, remaining }]]] — selected-unit timed bond readouts (#746);
   *         count + next expiry in simulation seconds; omitted when no declared effect is active.
   *   motes: [[id, count, wide]] — the orbiting 「微尘」 of a unit (snapshot.js moteView; 魔王's T1 过往尘埃): how many
   *         still circle her and whether S2's wider radius is up (display only: render/motes.js draws them);
   *   tiles: [[id, [[row, col, n], …]]] — (fork) the stacks a unit's ability keeps on field tiles (snapshot.js
   *         tileStackView; 圣聆初雪's 积雪 layers per tile): render/vfx/tilefx.js plays the official ground effect of
   *         each tile's layer count (display only);
   *   stand: [[id, until]] — when each enemy's attack recovery ends (atkStandUntil; alive, deployed, visible, not
   *         feared or stunned) — display metadata (render/interp.js holds the position until then);
   *   standCut: [[id, at]] — the latest time each listed enemy's recovery was cut or ignored (_cutAttackStand), the
   *         dying ones in their death window included;
   *   notes: [[noteId, ownerId, x, y, hx, hy, look, state, targetId]] — the free-flight notes in the air (notes.js, 丰川祥子): position,
   *         heading, the owner's look key (`data.look`: the prefab's trail family), 0 wander / 1 trace / 2 passby and the
   *         enemy it is locked on (null: none; the client eases the note's height to that enemy's body);
   *   fever: [[ownerId, fill, active]] — the Fever gauge each Ave Mujica member shows (kits/ops/op-oblvns.js; per field):
   *         fill 0..1 of the 450 points, active 1 while Fever runs;
   *   face: [[id, ±1]] — a scripted horizontal sign (心虚设计师, mem.publishFacing): the model turns with the front
   *         cut while it stands. Display only; the nine-field tuples and the golden canon omit it.
   * ammo / wolves / sign / neg / motes / tiles / st / sh / energy / layers / charges / stand / standCut / notes / fever / face are display
   * only: no sim state reads them, and the nine-field unit tuples are unchanged. bondTimers is also display only (golden
   * canon excludes it).
   */
  snapshot() {
    const snap = {
      fieldId: this.fieldId,
      t: Math.round(this.time * 1000) / 1000,
      units: snapshotUnits(this.units, this.time),
      dp: this.players.length ? Math.floor(this.players[0].dp) : 0,
      killed: this.killed,
      total: this.total,
      // the HUD capsule's numerator (DESIGN §14): the field's own scheduled enemies that are 已解决 (down or leaked).
      // `killed` above counts every counted knock-out (runtime splits / summons too) and may exceed `total`.
      resolved: this.resolved,
    };
    if (this.players.length > 1) {
      snap.dps = {};
      for (const p of this.players) snap.dps[p.playerId] = Math.floor(p.dp);
    }
    if (this.sharedBoss) snap.boss = { hp: Math.max(0, Math.round(this.sharedBoss.hp)), max: Math.round(this.sharedBoss.maxHp) };
    // the SPA-CC Blood Ledger (content/risk.js installFamiglia): [value, max, liquidating 0/1, permanent 0/1] — display only
    if (this.ledger) snap.bl = [Math.round(this.ledger.value), this.ledger.max, this.ledger.liquidating ? 1 : 0, this.ledger.permanent ? 1 : 0];
    const r2 = (v) => Math.round(v * 100) / 100;
    let down = null;
    for (const u of this.allyUnits) {
      if (!this.isDown(u)) continue;
      (down || (down = [])).push([u.id, r2(u.respawnAt), r2(Math.max(0, u.respawnAt - u.deathAt)), this._downState(u), ...this.restTile(u)]);
    }
    if (down) snap.down = down;
    let elem = null, ammo = null, wolves = null, neg = null, motes = null, st = null, sh = null, energy = null, stand = null, standCut = null, face = null;
    let listed = null;   // the ids in snap.units, built for the first enemy with a cut to report
    for (const u of this.units) {
      if (u.side === 'enemy' && u.atkStandCutAt >= 0) {
        const cutAt = Math.round(u.atkStandCutAt * 1000) / 1000;
        if (cutAt <= snap.t && (listed || (listed = new Set(snap.units.map((x) => x[0])))).has(u.id)) (standCut || (standCut = [])).push([u.id, cutAt]);
      }
      if (!u.alive || !u.deployed || u.hidden) continue;
      if (u.mem.publishFacing) (face || (face = [])).push([u.id, u.facing]);
      const until = Math.round(u.atkStandUntil * 1000) / 1000;
      if (u.side === 'enemy' && !u.s.flags.fear && !u.s.flags.stun && Number.isFinite(until) && until > snap.t) {
        (stand || (stand = [])).push([u.id, until]);
      }
      const timers = bondTimerView(u, this.time);
      if (timers.length) (snap.bondTimers || (snap.bondTimers = [])).push([u.id, timers]);
      const v = elementView(u, this.time);
      if (v) (elem || (elem = [])).push([u.id, v[0], v[1], v[2], v[3]]);
      const am = ammoView(u);
      if (am) (ammo || (ammo = [])).push([u.id, am[0], am[1]]);
      const wv = wolfView(u);
      if (wv) (wolves || (wolves = [])).push([u.id, wv[0], wv[1]]);
      const sg = signView(u);
      if (sg) (snap.sign || (snap.sign = [])).push([u.id, sg[0], sg[1]]);
      const esp = extraSpView(u);
      if (esp) (snap.extraSp || (snap.extraSp = [])).push([u.id, esp]);
      const ng = negView(u);
      if (ng) (neg || (neg = [])).push([u.id, ng]);
      const bar = shieldView(u);
      if (bar) (sh || (sh = [])).push([u.id, bar]);
      const sv = u.buffs.length ? statusView(u, this.time) : null;
      if (sv) for (const row of sv) (st || (st = [])).push([u.id, ...row]);
      const mo = moteView(u);
      if (mo) (motes || (motes = [])).push([u.id, mo[0], mo[1]]);
      const ts = tileStackView(u);
      if (ts) (snap.tiles || (snap.tiles = [])).push([u.id, ts]);
      const purse = coinView(u);
      if (purse) (snap.coins || (snap.coins = [])).push([u.id, ...purse]);
      const en = mysticView(u);
      if (en) (energy || (energy = [])).push([u.id, en[0], en[1]]);
      const ly = layerView(u);
      if (ly) (snap.layers || (snap.layers = [])).push([u.id, ly]);
      const ch = chargeView(u);
    if (motes) snap.motes = motes;
      if (ch) (snap.charges || (snap.charges = [])).push([u.id, ch[0], ch[1]]);
      const fs = u.fxStates?.size || u.fxProbes || u.buffs.length ? fxStateView(u, this.time) : null;
      if (fs) for (const row of fs) (snap.fxs || (snap.fxs = [])).push([u.id, ...row]);
    }
    if (elem) snap.elem = elem;
    if (ammo) snap.ammo = ammo;
    if (wolves) snap.wolves = wolves;
    if (neg) snap.neg = neg;
    if (st) snap.st = st;
    if (sh) snap.sh = sh;
    if (energy) snap.energy = energy;
    if (stand) snap.stand = stand;
    if (standCut) snap.standCut = standCut;
    if (this.notes.list.length) {
      const NS = { free: 0, trace: 1, passby: 2 };
      snap.notes = this.notes.list.filter((n) => !n.dead).map((n) => [n.id, n.owner ? n.owner.id : null, r2(n.x), r2(n.y), r2(n.hx), r2(n.hy), n.data?.look ?? '', NS[n.state] ?? 0, n.target ? n.target.id : null]);
    }
    if (this.fever) {
      const fv = this.fever.view(this);
      if (fv.length) snap.fever = fv;
    }
    if (face) snap.face = face;
    return snap;
  }

  /**
   * Field meta for m.field: { fieldId, kind, rect, stageId, units: UnitInfo[] } — the units on the field, knocked-out
   * operators waiting to redeploy included (a client joining mid-battle shows them down).
   */
  fieldMeta() {
    return {
      fieldId: this.fieldId, kind: this.kind, rect: { ...this.rect }, stageId: this.stageId,
      units: this.units.filter((u) => (u.alive && u.deployed && !u.hidden) || this.isDown(u)).map(unitInfo),
    };
  }
}
