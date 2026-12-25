// Pure ESM, Worker-safe native route exposure model for PRTS (playbook LAY2).
// Unlike legacy routeExposureTiles (bot.js), ground enemies stop at blockers up to
// their block capacity (weighted by enemy blockCnt [src: server/sim/battle/spawns.js:126])
// instead of passing through every blocker to accrue exposure on tiles behind the line.
import { FIELD, tileKey } from './board.js';

const inRect = (r, c) => r >= FIELD.r0 && r <= FIELD.r1 && c >= 0 && c <= FIELD.c1;

/**
 * Compute expected exposure (Σ time × DPS) accumulated along `route`'s tiles.
 * Flyers ignore blockers and use air cover across the whole route.
 * Ground enemies walk with `remaining = 1.0`, accrue walk exposure scaled by `remaining`,
 * and at each blocker hold up to `blk / concurrent` of the remaining share — so tiles
 * past a full blocker contribute 0 ground exposure.
 */
export function prtsRouteExposureTiles(route, cover, healCover, blockAt, p) {
  let exp = 0;
  const tiles = route?.tiles || [];
  if (!tiles.length) return 0;

  if (route.fly) {
    for (let i = 0; i < tiles.length; i++) {
      const k = tiles[i];
      const walkT = route.tileTime + (i < 2 && route.dwell ? route.dwell : 0);
      const c = cover.get(k);
      if (c && c.a > 0) exp += walkT * c.a;
    }
    return exp;
  }

  let remaining = 1.0;
  const minRemaining = Math.max(0, Math.min(1, Number(p?.minRemaining) || 0));
  const blockWeight = Math.max(1, Number(route.blockWeight) || 1);
  const concurrent = Math.max(1, 1 + Math.max(0, (Number(route.n) || 1) - 1) * 0.25) * blockWeight;
  let lastBlock = -Infinity;

  for (let i = 0; i < tiles.length && remaining > 1e-9; i++) {
    const k = tiles[i];
    const walkT = route.tileTime + (i < 2 && route.dwell ? route.dwell : 0);
    const c = cover.get(k);
    const dps = c ? c.g : 0;
    if (dps > 0) exp += remaining * walkT * dps;

    const blk = blockAt.get(k) || 0;
    if (blk > 0) {
      const fresh = i - lastBlock >= p.spread;
      const healMul = 1 + p.healHold * Math.min(2, healCover.get(k) || 0);
      const holdT = p.hold * blk * (fresh ? 1 : p.secondHold) * healMul;
      const heldShare = Math.min(remaining, blk / concurrent);
      if (dps > 0) exp += heldShare * holdT * dps;
      remaining = Math.max(minRemaining, remaining - heldShare);
      lastBlock = i;
    }
  }
  return exp;
}

/**
 * Compute HP/count-weighted enemy `blockWeight` (enemy `blockCnt ?? 1`
 * [src: server/sim/battle/spawns.js:126]) for each route in `model.routes`
 * without mutating `bot.js`'s cached `fieldModel`.
 *
 * Returns a Map keyed by `model.routes` index -> weight (>= 1).
 */
export function routeBlockWeights(m, gd, model) {
  const out = new Map();
  const routes = model?.routes || [];
  if (!routes.length) return out;

  const spawns = m?.wave?.spawns;
  const waveRoutes = m?.wave?.routes;
  if (!Array.isArray(spawns) || !spawns.length || !Array.isArray(waveRoutes) || !waveRoutes.length) {
    return out;
  }

  // Group spawn weights by wave routeIndex (skipping flyers and parts).
  const byWaveIdx = new Map();
  let globalWMass = 0;
  let globalMass = 0;
  for (const s of spawns) {
    if (!s || s.tag === 'part') continue;
    const e = gd?.enemy?.(s.enemyKey);
    if (!e || e.applyWay === 'FLY') continue;
    const n = Math.max(1, Number(s.count) || 1);
    const hp = Math.max(100, (Number(e.stats?.maxHp) || 1000) * (Number(s.mods?.hpMul) || 1));
    const w = Math.max(1, Number(e.blockCnt ?? 1) || 1);
    const mass = n * hp;
    const acc = byWaveIdx.get(s.routeIndex) || { wMass: 0, mass: 0, n: 0 };
    acc.wMass += w * mass;
    acc.mass += mass;
    acc.n += n;
    byWaveIdx.set(s.routeIndex, acc);
    globalWMass += w * mass;
    globalMass += mass;
  }
  const globalWeight = globalMass > 0 ? Math.max(1, globalWMass / globalMass) : 1;

  // Map ground path tile-string signatures (matching fieldModel's route tiles without mutating it)
  // to their weighted enemy blockWeight.
  const gpaths = (m?.stage && (m.stage.groundPathsWithDevices || m.stage.groundPaths)) || {};
  const byTiles = new Map();
  for (const [waveIdx, acc] of byWaveIdx) {
    const wr = waveRoutes[waveIdx];
    if (!wr || wr.motion === 'FLY' || !Array.isArray(wr.start) || !Array.isArray(wr.end)) continue;
    const pathKey = `${wr.start[0]},${wr.start[1]}->${wr.end[0]},${wr.end[1]}`;
    const raw = gpaths[pathKey];
    if (!Array.isArray(raw) || !raw.length) continue;
    const own = raw.filter(([r, c]) => inRect(r, c)).map(([r, c]) => tileKey(r, c));
    if (own.length > 1) own.pop();
    if (!own.length) continue;
    const sig = own.join('|');
    const prev = byTiles.get(sig) || { wMass: 0, mass: 0 };
    prev.wMass += acc.wMass;
    prev.mass += acc.mass;
    byTiles.set(sig, prev);
  }

  for (let i = 0; i < routes.length; i++) {
    const rt = routes[i];
    if (!rt || rt.fly) continue;
    if (rt.blockWeight != null && rt.blockWeight >= 1) {
      out.set(i, rt.blockWeight);
      continue;
    }
    const sig = Array.isArray(rt.tiles) ? rt.tiles.join('|') : '';
    const acc = sig ? byTiles.get(sig) : null;
    if (acc && acc.mass > 0) {
      out.set(i, Math.max(1, acc.wMass / acc.mass));
    } else {
      out.set(i, globalWeight);
    }
  }
  return out;
}
