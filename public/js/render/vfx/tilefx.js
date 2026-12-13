// render/vfx/tilefx.js — (fork, 2026-12-13) the effects an ability keeps on field tiles, as the client draws them:
// its AttachListenerToTileAbility puts a listener on each tile it casts on and plays, on that tile, the effect of the
// highest `_effectSettings` row whose `castedTimeThreshold` the tile's cast count has reached; a new row's effect
// replaces the old one (`_dontCreateNewEffectWhenCastedTimesSame` 1: the same key is not started again), and the
// effect goes with the listener. render/vfx/wiring.js owns one (`FxWiring.tiles`) and calls it from its entry points;
// client only — the sim's display list b.snap `tiles` (server/sim/snapshot.js tileStackView) says which tiles hold how
// many stacks, no sim state, event count or golden result changes.
//
//   const t = new TileFx(wiring)
//   t.sync(views)      once per frame: for every view with b.snap `tiles` (render/units.js UnitView.tiles
//                      [[row, col, n]…]) whose unit TILE_STACK_FX lists, the looping ground effect of each tile's count
//   t.claims(extra)    true when the kit's 'snow' fx of that unit is drawn here (its procedural zone is skipped)
//   t.release(v) / t.keys(views) / t.clear()
//
// Index.json does not carry the `_effectSettings` table (the ground keys are the talent's `unclassified` effects), so
// TILE_STACK_FX transcribes it from the client's prefab.

const ID_ROT = Object.freeze([0, 0, 0, 1]);
const idOf = (v) => v?.info?.id ?? v?.id;

/**
 * Unit key → the AttachListenerToTileAbility `_effectSettings` rows [castedTimeThreshold, effectKey], ascending.
 * 圣聆初雪 (char_1046_sbell2) T1 无垠的雪景, node Others/Direction/Talents/1/SnowAccumulation: one cast per 积雪 layer, 1 →
 * sbell2_ground_01, 2 / 3 / 4 → sbell2_ground_02, 5 → sbell2_ground_03; no audioSignal on any row
 * [src: official CN charpack/char_1046_sbell2.ab SnowAccumulation AttachListenerToTileAbility `_effectSettings`,
 * `_dontCreateNewEffectWhenCastedTimesSame` 1, read 2026-12-13; layers cap at the talent's max_cast_cnt 5]. Not played
 * yet: the ability's own `_audioSignal` sbell2_snow_refresh_audio (`_playAudioWhenEffectChanged` 1). Her outfit's
 * twins (`…_ambiencesynesthesia#8`) come through FxWiring.skinKey (index.json skinFx).
 */
export const TILE_STACK_FX = Object.freeze({
  char_1046_sbell2: Object.freeze([
    [1, 'sbell2_ground_01'], [2, 'sbell2_ground_02'], [3, 'sbell2_ground_02'], [4, 'sbell2_ground_02'], [5, 'sbell2_ground_03'],
  ]),
});

/** The stage crate (阻隔工事), whose tile keeps snow. */
const CRATE_KEY = 'trap_1105_accrate';

/**
 * A crate's tile height: the crate rewrites its tile's height (not its height type), and the ground effects follow it
 * (FollowTileHeight) [src: official pkgrps/btl_pfb_tokens_4.ab trap_1105_accrate TokenMode `_rewriteTileHeight` 1,
 * `_rewriteHeight` 0.4, `_rewriteTileHeightType` 0].
 */
export const CRATE_TILE_H = 0.4;

/** The effect key of the highest row of `rows` whose threshold `n` reaches, or null (n below the first). */
export function stackKey(rows, n) {
  let key = null;
  for (const [at, k] of rows || []) if (n >= at) key = k;
  return key;
}

export class TileFx {
  constructor(w) {
    this.w = w;
    this.units = new Map();   // battle id → { v, tiles: Map('row,col' → { key, h }) }
  }

  /** The `_effectSettings` rows of a view's unit, or null. */
  _rows(v) {
    const k = this.w.unitKeyOf(v);
    return (k && TILE_STACK_FX[k]) || null;
  }

  /**
   * Ground z (Unity battle frame) of tile (row, col): the board's height there, as FollowTileHeight keeps it, raised to
   * a standing crate's tile height (`crates`: the 'row,col' slots of live crates).
   */
  _ground(row, col, crates) {
    const heightAt = this.w.ofx.ctx?.heightAt;
    let h = typeof heightAt === 'function' ? Number(heightAt(row, col)) : NaN;
    if (!(Number.isFinite(h) && h > 0)) h = 0;
    if (crates?.has(`${row},${col}`)) h += CRATE_TILE_H;
    return h > 0 ? -h : 0;
  }

  sync(views) {
    const ofx = this.w.ofx;
    if (!ofx.active || !this.w.idx) { this.clear(); return; }
    const seen = new Set();
    let crates = null;
    for (const v of views) {
      if (v?.info?.defId !== CRATE_KEY || v.alive === false || v.destroyed) continue;
      (crates || (crates = new Set())).add(`${Math.round(v.y)},${Math.round(v.x)}`);
    }
    for (const v of views) {
      const id = idOf(v);
      const list = v?.tiles;
      if (id == null || !Array.isArray(list) || !list.length || v.alive === false || v.destroyed) continue;
      const rows = this._rows(v);
      if (!rows) continue;
      seen.add(id);
      let r = this.units.get(id);
      if (!r) { r = { v, tiles: new Map() }; this.units.set(id, r); }
      r.v = v;
      const here = new Set();
      for (const [row, col, n] of list) {
        const base = stackKey(rows, n);
        if (!base || !ofx.lib.has(base)) continue;
        const key = this.w.skinKey(base, v);
        const slot = `${row},${col}`;
        here.add(slot);
        const z = this._ground(row, col, crates);
        const cur = r.tiles.get(slot);
        if (cur && cur.key === key && cur.z === z && cur.h?.alive) continue;   // the same row: not started again
        cur?.h?.stop();
        r.tiles.set(slot, { key, z, h: this._spawn(key, row, col, z, id) });
      }
      for (const [slot, cur] of r.tiles) if (!here.has(slot)) { cur.h?.stop(); r.tiles.delete(slot); }
    }
    for (const [id, r] of this.units) if (!seen.has(id)) { this._stop(r); this.units.delete(id); }
  }

  /** A tile's looping ground effect, on the tile's centre at ground z `z` (_ground). */
  _spawn(key, row, col, z, owner) {
    return this.w.ofx.spawn(key, { pos: [col - 10, row - 9, z], groundZ: z, rootRot: ID_ROT }, { loop: true, important: true, owner });
  }

  _stop(r) {
    for (const cur of r.tiles.values()) cur.h?.stop();
    r.tiles.clear();
  }

  /** b.ev 'snow' fx of a unit whose tiles are drawn here: the official layer stands for it (no procedural zone). */
  claims(extra) {
    if (!this.w.ofx.active || !this.w.idx || extra?.id == null) return false;
    const v = this.w.view(extra.id);
    const rows = v ? this._rows(v) : null;
    return !!(rows && rows.some(([, k]) => this.w.ofx.lib.has(k)));
  }

  release(v) {
    const id = idOf(v);
    const r = this.units.get(id);
    if (r) { this._stop(r); this.units.delete(id); }
  }

  /** The ground effects the battle's units can show (the wiring adds the outfits' twins). */
  keys(views) {
    const out = new Set();
    if (!this.w.idx) return out;
    for (const v of views) {
      const rows = this._rows(v);
      if (rows) for (const [, k] of rows) out.add(k);
    }
    return out;
  }

  clear() {
    for (const r of this.units.values()) this._stop(r);
    this.units.clear();
  }
}
