// (fork) rlbot #197: fast-forward Battle stand-in backed by a trained Battle Surrogate MLP.
// Compatible with Match (`opts.BattleClass`) and `test/match/fakeBattle.js`'s Battle surface.
// Pure ESM, browser-safe: uses only `mlpForward` + `extractBattleFeatures`.

import { TICK } from '../../sim/constants.js';
import { mlpForward } from './mlp.js';
import { extractBattleFeatures } from './surrogateFeatures.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Predict `[cleanScore (0..1), leakFrac (0..1), bossDmgFrac (0..1.5)]` for one player input on `spec`.
 */
export function predictBattleOutcome(model, spec, playerInput, gd) {
  const x = extractBattleFeatures(spec, playerInput, gd);
  const out = mlpForward(model, x);
  return {
    cleanScore: clamp(out[0] ?? 0.5, 0, 1),
    leakFrac: clamp(out[1] ?? 0, 0, 1),
    bossDmgFrac: clamp(out[2] ?? 0.25, 0, 1.5),
  };
}

/**
 * Build a `BattleClass` constructor using fixed surrogate `model` and GameData `gd`.
 */
export function createSurrogateBattleClass(model, gd) {
  return class SurrogateBattle {
    constructor(opts = {}) {
      this.opts = opts;
      this.kind = opts.kind ?? 'normal';
      this.fieldId = opts.fieldId ?? null;
      this.round = opts.round ?? 0;
      this.players = (opts.players ?? []).map((p) => p.playerId);
      this.spawns = opts.spawns ?? [];
      this.sharedBoss = opts.sharedBoss ?? null;
      this.timeLimit = Number.isFinite(opts.timeLimit) && opts.timeLimit > 0 ? opts.timeLimit : Infinity;
      this.time = 0;
      this.tickCount = 0;
      this.finished = false;
      this.reason = null;
      this.errorCount = 0;
      this.errors = [];
      this._hooks = {};
      this._perPlayer = {};
    }

    on(name, fn) {
      (this._hooks[name] ||= []).push(fn);
      return { name, fn };
    }

    off() {}

    _emit(name, ctx) {
      for (const fn of this._hooks[name] || []) fn(ctx, this);
    }

    step() {
      if (this.finished) return;
      this.tickCount = 1;
      this.time = TICK * 10;
      const bossLike = this.kind === 'boss' || this.kind === 'hidden';
      const playerInputs = this.opts.players || [];

      for (const pl of playerInputs) {
        const pid = pl.playerId;
        const pred = predictBattleOutcome(model, this.opts, pl, gd);
        const spawnsOf = this.spawns.filter((s) => (s.ownerPlayerId ?? pid) === pid);
        let total = 0;
        for (const s of this.kind === 'unite' ? this.spawns : spawnsOf) total += Math.max(1, s.count || 1);
        if (this.kind === 'unite' && this.players.indexOf(pid) > 0) total = 0;

        let leaks = 0;
        if (!bossLike && total > 0) {
          leaks = pred.cleanScore >= 0.65 && pred.leakFrac < 0.04 ? 0 : clamp(Math.round(pred.leakFrac * total), 0, total);
        }
        const leaked = [];
        for (let i = 0; i < leaks; i++) {
          const s = spawnsOf[i % Math.max(1, spawnsOf.length)] || { enemyKey: 'enemy_1007_slime', mods: null };
          leaked.push({ enemyKey: s.enemyKey, mods: s.mods ?? null, lpr: 1, sourcePlayerId: pid, tag: s.tag ?? null, counted: true, spawned: true });
        }

        let bossDmg = 0;
        if (bossLike && this.sharedBoss) {
          const share = clamp(pred.bossDmgFrac, 0.02, 1.5);
          bossDmg = Math.round(share * (this.sharedBoss.maxHp || 1));
          this.sharedBoss.damage(pid, bossDmg);
        }

        const units = (pl.units || []).filter((u) => !u.kind || u.kind === 'chess');
        this._perPlayer[pid] = {
          killed: Math.max(0, total - leaks),
          total,
          resolved: total,
          leaked,
          perfect: leaks === 0,
          layerGains: {},
          coins: 0,
          damageDealt: bossDmg || (units.length * 5000),
          bossDamage: bossDmg,
          healingDone: 0,
          deaths: 0,
          downs: 0,
          unitsEnd: units.map((u) => ({ uid: u.uid, id: u.uid, defId: u.chessId, hpPct: 0.8, sp: 5, skillActive: false, alive: true })),
          unitStats: units.map((u) => ({ id: u.uid, uid: u.uid, defId: u.chessId, name: u.chessId, kind: 'op', dmg: Math.round((bossDmg || 10000) / Math.max(1, units.length)), kills: 1, heal: 0, taken: 10, attacks: 5 })),
        };
      }

      if (bossLike && this.sharedBoss && this.sharedBoss.hp > 0) {
        this._emit('enemyLeak', { enemy: { lpr: 10, defId: 'enemy_boss_ff', isBoss: true } });
        this._emit('lpLoss', { amount: 100, reason: 'surrogate_ff', source: null });
      }

      this.finished = true;
      this.reason = bossLike && this.sharedBoss && this.sharedBoss.hp <= 0 ? 'cleared'
        : Object.values(this._perPlayer).some((p) => p.leaked.length > 0) ? 'timeout' : 'cleared';
    }

    forceEnd(reason = 'forced') {
      if (this.finished) return;
      this.finished = true;
      this.reason = reason;
    }

    result() {
      const res = {
        time: this.time,
        reason: this.reason ?? 'cleared',
        perPlayer: this._perPlayer,
        killed: 0,
        total: 0,
        errors: 0,
        surrogateFastForward: true,
      };
      if (this.sharedBoss) res.bossHpLeft = Math.max(0, this.sharedBoss.hp);
      return res;
    }

    snapshot() {
      return { fieldId: this.fieldId, t: this.time, units: [], dp: 10, killed: 0, total: this.spawns.length };
    }

    drainEvents() { return []; }

    fieldMeta() {
      return { fieldId: this.fieldId, kind: this.kind, rect: this.opts.rect ?? null, stageId: this.opts.stageId ?? null, units: [] };
    }
  };
}
