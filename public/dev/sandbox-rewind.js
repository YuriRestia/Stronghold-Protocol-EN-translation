// public/dev/sandbox-rewind.js — (dev-only) Deterministic Snapshot Ring Buffer ("Rewind Tape")
// Stores recorded battle snapshots, spawn metadata, event batches, and battle meter totals per tick so the
// dev sandbox can scrub backwards/forwards cleanly without restarting from t = 0.

const TPS = 30;

function tickOf(gt) {
  const n = Number(gt);
  return Number.isFinite(n) ? Math.max(0, Math.round(n * TPS)) : 0;
}

function collectIds(snap) {
  const ids = new Set();
  if (Array.isArray(snap?.units)) {
    for (const u of snap.units) if (Array.isArray(u) && u[0] != null) ids.add(u[0]);
  }
  if (Array.isArray(snap?.down)) {
    for (const d of snap.down) if (Array.isArray(d) && d[0] != null) ids.add(d[0]);
  }
  return ids;
}

/**
 * Create a bounded snapshot tape for instant battle scrubbing and frame-by-frame rewind.
 * @param {{ maxFrames?: number }} [opts]
 */
export function createRewindTape({ maxFrames = 5400 } = {}) {
  const cap = Math.max(2, Math.trunc(Number(maxFrames) || 5400));
  /** @type {{ tick: number, gt: number, snap: any, ev: any[], meter: any }[]} */
  let frames = [];
  /** @type {Map<number | string, any>} */
  const spawnMap = new Map();

  function reset(fieldMeta = null) {
    frames = [];
    spawnMap.clear();
    if (Array.isArray(fieldMeta?.units)) {
      for (const u of fieldMeta.units) {
        if (u && u.id != null) spawnMap.set(u.id, u);
      }
    }
  }

  function findIndexLE(tick) {
    let lo = 0;
    let hi = frames.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].tick <= tick) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  function recordSnap(snap, meterSnap = null) {
    if (!snap || !Number.isFinite(snap.gt)) return null;
    const tick = tickOf(snap.gt);
    const entry = {
      tick,
      gt: snap.gt,
      snap,
      ev: [],
      meter: meterSnap ?? null,
    };
    const last = frames[frames.length - 1];
    if (!last || tick > last.tick) {
      frames.push(entry);
    } else if (tick === last.tick) {
      entry.ev = last.ev;
      frames[frames.length - 1] = entry;
    } else {
      const idx = findIndexLE(tick);
      if (idx >= 0 && frames[idx].tick === tick) {
        entry.ev = frames[idx].ev;
        frames[idx] = entry;
      } else {
        frames.splice(idx + 1, 0, entry);
      }
    }
    if (frames.length > cap) {
      frames.splice(0, frames.length - cap);
    }
    return entry;
  }

  function recordEvents(evFrame) {
    const list = Array.isArray(evFrame?.ev) ? evFrame.ev : (Array.isArray(evFrame) ? evFrame : null);
    if (!list || !list.length) return;
    for (const e of list) {
      if (Array.isArray(e) && e[0] === 'spawn' && e[1]?.id != null) {
        spawnMap.set(e[1].id, e[1]);
      }
    }
    if (Number.isFinite(evFrame?.gt) && frames.length) {
      const tick = tickOf(evFrame.gt);
      const idx = findIndexLE(tick);
      if (idx >= 0 && Math.abs(frames[idx].tick - tick) <= 2) {
        frames[idx].ev.push(...list);
      }
    }
  }

  function bounds() {
    if (!frames.length) return { minTick: null, maxTick: null, count: 0 };
    return {
      minTick: frames[0].tick,
      maxTick: frames[frames.length - 1].tick,
      count: frames.length,
    };
  }

  function has(tick) {
    if (!frames.length || !Number.isFinite(tick)) return false;
    const t = Math.round(tick);
    return t >= frames[0].tick && t <= frames[frames.length - 1].tick;
  }

  function at(tick) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const hitIdx = idx >= 0 ? idx : 0;
    const frame = frames[hitIdx];
    const prevFrame = hitIdx > 0 ? frames[hitIdx - 1] : null;
    const needed = collectIds(frame.snap);
    const spawns = [];
    for (const id of needed) {
      const info = spawnMap.get(id);
      if (info) spawns.push(info);
    }
    return { frame, prevFrame, spawns };
  }

  function truncateAfter(tick) {
    if (!frames.length || !Number.isFinite(tick)) return 0;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const keepCount = idx >= 0 ? idx + 1 : 0;
    const dropped = frames.length - keepCount;
    if (dropped > 0) frames.length = keepCount;
    return dropped;
  }

  return {
    reset,
    recordSnap,
    recordEvents,
    bounds,
    has,
    at,
    truncateAfter,
  };
}
