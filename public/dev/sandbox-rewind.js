// public/dev/sandbox-rewind.js — (dev-only) Deterministic Snapshot Ring Buffer ("Rewind Tape")
// Stores recorded battle snapshots, spawn metadata, event batches, and battle meter totals per tick so the
// dev sandbox can scrub backwards/forwards cleanly without restarting from t = 0.

const TPS = 30;
const UF_SKILL = 4;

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
  /** @type {{ tick: number, gt: number, ev: any[] }[]} */
  let events = [];
  /** @type {Map<number | string, any>} */
  const spawnMap = new Map();
  /** @type {Map<number | string, number>} */
  const spawnTimes = new Map();

  function reset(fieldMeta = null) {
    frames = [];
    events = [];
    spawnMap.clear();
    spawnTimes.clear();
    if (Array.isArray(fieldMeta?.units)) {
      for (const u of fieldMeta.units) {
        if (u && u.id != null) {
          spawnMap.set(u.id, u);
          spawnTimes.set(u.id, 0);
        }
      }
    }
  }

  function findIndexLE(tick, list = frames) {
    let lo = 0;
    let hi = list.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].tick <= tick) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  function pruneOldEvents(minTick) {
    if (!events.length || minTick == null) return;
    let cut = 0;
    while (cut < events.length && events[cut].tick < minTick) cut++;
    if (cut > 0) events.splice(0, cut);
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
      pruneOldEvents(frames[0]?.tick);
    }
    return entry;
  }

  function recordEvents(evFrame) {
    const list = Array.isArray(evFrame?.ev) ? evFrame.ev : (Array.isArray(evFrame) ? evFrame : null);
    if (!list || !list.length) return;
    const gt = Number.isFinite(evFrame?.gt) ? evFrame.gt : (frames[frames.length - 1]?.gt ?? 0);
    const tick = tickOf(gt);
    for (const e of list) {
      if (Array.isArray(e) && e[0] === 'spawn' && e[1]?.id != null) {
        spawnMap.set(e[1].id, e[1]);
        if (!spawnTimes.has(e[1].id)) spawnTimes.set(e[1].id, gt);
      }
    }
    const lastEv = events[events.length - 1];
    if (!lastEv || tick > lastEv.tick || (tick === lastEv.tick && gt > lastEv.gt + 1e-6)) {
      events.push({ tick, gt, ev: list.slice() });
    } else if (tick === lastEv.tick) {
      lastEv.ev.push(...list);
    } else {
      const eIdx = findIndexLE(tick, events);
      if (eIdx >= 0 && events[eIdx].tick === tick) {
        events[eIdx].ev.push(...list);
      } else {
        events.splice(eIdx + 1, 0, { tick, gt, ev: list.slice() });
      }
    }
    if (frames.length) {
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

  function spawnsFor(ids) {
    const spawns = [];
    const times = {};
    for (const id of ids) {
      const info = spawnMap.get(id);
      if (info) spawns.push(info);
      if (spawnTimes.has(id)) times[id] = spawnTimes.get(id);
    }
    return { spawns, spawnTimes: times };
  }

  function at(tick) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const hitIdx = idx >= 0 ? idx : 0;
    const frame = frames[hitIdx];
    const prevFrame = hitIdx > 0 ? frames[hitIdx - 1] : null;
    const { spawns, spawnTimes: times } = spawnsFor(collectIds(frame.snap));
    return { frame, prevFrame, spawns, spawnTimes: times };
  }

  function window(tick, { prerollSec = 4.5 } = {}) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const targetIdx = idx >= 0 ? idx : 0;
    const frame = frames[targetIdx];
    const prevFrame = targetIdx > 0 ? frames[targetIdx - 1] : null;
    const startGt = Math.max(0, frame.gt - Math.max(0, Number(prerollSec) || 0));
    const startIdx = Math.max(0, findIndexLE(tickOf(startGt)));
    const prerollFrames = frames.slice(startIdx, targetIdx + 1);
    const windowStartGt = prerollFrames[0].gt;
    const prerollEvents = [];
    const windowSkillIds = new Set();
    const windowFormIds = new Set();
    const ids = new Set();
    for (const f of prerollFrames) {
      for (const id of collectIds(f.snap)) ids.add(id);
    }
    for (const evRec of events) {
      if (evRec.gt <= windowStartGt - 1e-6 || evRec.gt > frame.gt + 1e-6) continue;
      prerollEvents.push({ tick: evRec.tick, gt: evRec.gt, ev: evRec.ev });
      for (const e of evRec.ev) {
        if (!Array.isArray(e)) continue;
        if (e[0] === 'spawn' && e[1]?.id != null) ids.add(e[1].id);
        else if (e[0] === 'skill' && e[1] != null) windowSkillIds.add(e[1]);
        else if (e[0] === 'fx' && e[1] === 'form' && e[2] != null) windowFormIds.add(e[2]);
      }
    }
    // Seed sustained skills & form changes that began before the preroll window so long buffs stay visible on rewind.
    const latestSkill = new Map();
    const latestForm = new Map();
    for (const evRec of events) {
      if (evRec.gt > windowStartGt - 1e-6) break;
      for (const e of evRec.ev) {
        if (!Array.isArray(e)) continue;
        if (e[0] === 'skill' && e[1] != null) latestSkill.set(e[1], e);
        else if (e[0] === 'fx' && e[1] === 'form' && e[2] != null) latestForm.set(e[2], e);
      }
    }
    const seedEvents = [];
    const startSnap = prerollFrames[0].snap;
    if (Array.isArray(startSnap?.units)) {
      for (const u of startSnap.units) {
        if (!Array.isArray(u)) continue;
        const id = u[0];
        if (id == null) continue;
        if ((u[8] & UF_SKILL) && !windowSkillIds.has(id) && latestSkill.has(id)) {
          seedEvents.push(latestSkill.get(id));
        }
        if (!windowFormIds.has(id) && latestForm.has(id)) {
          seedEvents.push(latestForm.get(id));
        }
      }
    }
    const { spawns, spawnTimes: times } = spawnsFor(ids);
    return {
      frame,
      prevFrame,
      spawns,
      spawnTimes: times,
      prerollFrames,
      prerollEvents,
      seedEvents,
    };
  }

  function truncateAfter(tick) {
    if (!frames.length || !Number.isFinite(tick)) return 0;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const keepCount = idx >= 0 ? idx + 1 : 0;
    const dropped = frames.length - keepCount;
    if (dropped > 0) frames.length = keepCount;
    const evKeepGt = frames.length ? frames[frames.length - 1].gt : -1;
    let evKeep = events.length;
    while (evKeep > 0 && events[evKeep - 1].gt > evKeepGt + 1e-6) evKeep--;
    if (evKeep < events.length) events.length = evKeep;
    return dropped;
  }

  return {
    reset,
    recordSnap,
    recordEvents,
    bounds,
    has,
    at,
    window,
    truncateAfter,
  };
}
