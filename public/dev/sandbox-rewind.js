// public/dev/sandbox-rewind.js — (dev-only) Deterministic Snapshot Ring Buffer ("Rewind Tape")
// Stores recorded battle snapshots, spawn metadata, event batches, Battle Meter snapshots, and
// captured Spine animation poses per tick so the dev sandbox works as a 60 fps video slider.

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
  /** @type {{ tick: number, gt: number, snap: any, ev: any[], meter: any, poses: Map<any, any> | null }[]} */
  let frames = [];
  /** @type {{ tick: number, gt: number, ev: any[] }[]} */
  let events = [];
  /** @type {Map<number | string, any>} */
  const spawnMap = new Map();
  /** @type {Map<number | string, number>} */
  const spawnTimes = new Map();
  const CP_STEP = 64;
  /** @type {{ eIdx: number, skillSince: Map, latestSkill: Map, formMap: Map, latestForm: Map, dieMap: Map, rateMap: Map }[]} */
  let checkpoints = [];

  function reset(fieldMeta = null) {
    frames = [];
    events = [];
    spawnMap.clear();
    spawnTimes.clear();
    checkpoints = [];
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
    if (cut > 0) {
      events.splice(0, cut);
      checkpoints = [];
    }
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
      poses: null,
    };
    const last = frames[frames.length - 1];
    if (!last || tick > last.tick) {
      frames.push(entry);
    } else if (tick === last.tick) {
      entry.ev = last.ev;
      entry.poses = last.poses;
      if (!entry.meter && last.meter) entry.meter = last.meter;
      frames[frames.length - 1] = entry;
    } else {
      const idx = findIndexLE(tick);
      if (idx >= 0 && frames[idx].tick === tick) {
        entry.ev = frames[idx].ev;
        entry.poses = frames[idx].poses;
        if (!entry.meter && frames[idx].meter) entry.meter = frames[idx].meter;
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
      const keepCps = Math.floor((events.length - 1) / CP_STEP);
      if (checkpoints.length > keepCps) checkpoints.length = keepCps;
    } else {
      const eIdx = findIndexLE(tick, events);
      if (eIdx >= 0 && events[eIdx].tick === tick) {
        events[eIdx].ev.push(...list);
        const keepCps = Math.floor(eIdx / CP_STEP);
        if (checkpoints.length > keepCps) checkpoints.length = keepCps;
      } else {
        events.splice(eIdx + 1, 0, { tick, gt, ev: list.slice() });
        const keepCps = Math.floor((eIdx + 1) / CP_STEP);
        if (checkpoints.length > keepCps) checkpoints.length = keepCps;
      }
    }
    if (frames.length) {
      const idx = findIndexLE(tick);
      if (idx >= 0 && Math.abs(frames[idx].tick - tick) <= 2) {
        frames[idx].ev.push(...list);
      }
    }
  }

  function recordAnimPoses(tick, posesMap) {
    if (!frames.length || !Number.isFinite(tick) || !posesMap) return false;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    if (idx < 0 || frames[idx].tick !== t) return false;
    frames[idx].poses = posesMap;
    return true;
  }

  function getAnimPoses(tick) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    if (idx < 0) return null;
    if (frames[idx].tick === t && frames[idx].poses) return frames[idx].poses;
    if (Math.abs(frames[idx].tick - t) <= 1 && frames[idx].poses) return frames[idx].poses;
    if (idx - 1 >= 0 && Math.abs(frames[idx - 1].tick - t) <= 1 && frames[idx - 1].poses) {
      return frames[idx - 1].poses;
    }
    if (idx + 1 < frames.length && Math.abs(frames[idx + 1].tick - t) <= 1 && frames[idx + 1].poses) {
      return frames[idx + 1].poses;
    }
    return null;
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

  function nearestMeter(hitIdx) {
    let meter = frames[hitIdx]?.meter ?? null;
    if (meter) return meter;
    const minJ = Math.max(0, hitIdx - 45);
    for (let j = hitIdx - 1; j >= minJ; j--) {
      if (frames[j]?.meter) return frames[j].meter;
    }
    const maxJ = Math.min(frames.length - 1, hitIdx + 15);
    for (let j = hitIdx + 1; j <= maxJ; j++) {
      if (frames[j]?.meter) return frames[j].meter;
    }
    return null;
  }

  function at(tick) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const hitIdx = idx >= 0 ? idx : 0;
    const rawFrame = frames[hitIdx];
    const meter = rawFrame.meter || nearestMeter(hitIdx);
    const frame = meter === rawFrame.meter ? rawFrame : { ...rawFrame, meter };
    const prevFrame = hitIdx > 0 ? frames[hitIdx - 1] : null;
    const { spawns, spawnTimes: times } = spawnsFor(collectIds(frame.snap));
    return { frame, prevFrame, spawns, spawnTimes: times };
  }

  function range(fromTick, toTick) {
    if (!frames.length || !Number.isFinite(fromTick) || !Number.isFinite(toTick) || toTick <= fromTick) {
      return { frames: [], events: [], spawns: [], spawnTimes: {} };
    }
    const loTick = Math.round(fromTick);
    const hiTick = Math.round(toTick);
    const loIdx = findIndexLE(loTick);
    const startIdx = (loIdx >= 0 && frames[loIdx].tick <= loTick) ? loIdx + 1 : Math.max(0, loIdx);
    const endIdx = findIndexLE(hiTick);
    if (endIdx < startIdx) return { frames: [], events: [], spawns: [], spawnTimes: {} };
    const slice = frames.slice(startIdx, endIdx + 1);
    const minGt = slice[0].gt;
    const maxGt = slice[slice.length - 1].gt;
    const outEvents = [];
    const ids = new Set();
    for (const f of slice) {
      for (const id of collectIds(f.snap)) ids.add(id);
    }
    const eStart = Math.max(0, findIndexLE(loTick, events));
    const eEnd = findIndexLE(hiTick, events);
    for (let i = eStart; i <= eEnd && i < events.length; i++) {
      const evRec = events[i];
      if (evRec.gt <= minGt - 1e-6 && evRec.tick <= loTick) continue;
      if (evRec.gt > maxGt + 1e-6) break;
      outEvents.push({ tick: evRec.tick, gt: evRec.gt, ev: evRec.ev });
      for (const e of evRec.ev) {
        if (Array.isArray(e) && e[0] === 'spawn' && e[1]?.id != null) ids.add(e[1].id);
      }
    }
    const { spawns, spawnTimes: times } = spawnsFor(ids);
    return { frames: slice, events: outEvents, spawns, spawnTimes: times };
  }

  function window(tick, { prerollSec = 4.5, stepStride = 1 } = {}) {
    if (!frames.length || !Number.isFinite(tick)) return null;
    const t = Math.round(tick);
    const idx = findIndexLE(t);
    const targetIdx = idx >= 0 ? idx : 0;
    const rawFrame = frames[targetIdx];
    const meter = rawFrame.meter || nearestMeter(targetIdx);
    const frame = meter === rawFrame.meter ? rawFrame : { ...rawFrame, meter };
    const prevFrame = targetIdx > 0 ? frames[targetIdx - 1] : null;
    const startGt = Math.max(0, frame.gt - Math.max(0, Number(prerollSec) || 0));
    const startIdx = Math.max(0, findIndexLE(tickOf(startGt)));
    const stride = Math.max(1, Math.trunc(Number(stepStride) || 1));
    const prerollFrames = stride <= 1 ? frames.slice(startIdx, targetIdx + 1) : [];
    if (stride > 1) {
      for (let i = startIdx; i < targetIdx; i += stride) prerollFrames.push(frames[i]);
      prerollFrames.push(frames[targetIdx]);
    }
    const windowStartGt = prerollFrames[0].gt;
    const prerollEvents = [];
    const windowSkillIds = new Set();
    const windowFormIds = new Set();
    const ids = new Set();
    for (const f of prerollFrames) {
      for (const id of collectIds(f.snap)) ids.add(id);
    }
    const eStart = Math.max(0, findIndexLE(Math.max(0, tickOf(windowStartGt) - 2), events));
    const eEnd = findIndexLE(t, events);
    for (let i = eStart; i <= eEnd && i < events.length; i++) {
      const evRec = events[i];
      if (evRec.gt <= windowStartGt - 1e-6) continue;
      if (evRec.gt > frame.gt + 1e-6) break;
      prerollEvents.push({ tick: evRec.tick, gt: evRec.gt, ev: evRec.ev });
      for (const e of evRec.ev) {
        if (!Array.isArray(e)) continue;
        if (e[0] === 'spawn' && e[1]?.id != null) ids.add(e[1].id);
        else if (e[0] === 'skill' && e[1] != null) windowSkillIds.add(e[1]);
        else if (e[0] === 'fx' && e[1] === 'form' && e[2] != null) windowFormIds.add(e[2]);
      }
    }
    // Seed sustained skills & form changes that began before the preroll window so long buffs stay visible on rewind.
    let eBefore = findIndexLE(tickOf(windowStartGt), events);
    while (eBefore >= 0 && events[eBefore].gt > windowStartGt - 1e-6) eBefore--;
    let latestSkill = new Map();
    let latestForm = new Map();
    if (eBefore >= 0) {
      ensureCheckpoints(eBefore);
      const cpNum = Math.floor((eBefore + 1) / CP_STEP) - 1;
      const cp = cpNum >= 0 && cpNum < checkpoints.length ? checkpoints[cpNum] : null;
      if (cp) {
        latestSkill = new Map(cp.latestSkill);
        latestForm = new Map(cp.latestForm);
      }
      const seedStart = cp ? cp.eIdx + 1 : 0;
      for (let i = seedStart; i <= eBefore && i < events.length; i++) {
        for (const e of events[i].ev) {
          if (!Array.isArray(e)) continue;
          if (e[0] === 'skill' && e[1] != null) latestSkill.set(e[1], e);
          else if (e[0] === 'fx' && e[1] === 'form' && e[2] != null) latestForm.set(e[2], e);
        }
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

  function applyLongEvent(evRec, skillSince, latestSkill, formMap, latestForm, dieMap, rateMap) {
    for (const e of evRec.ev) {
      if (!Array.isArray(e)) continue;
      const kind = e[0];
      if (kind === 'skill' && e[1] != null) {
        latestSkill.set(e[1], e);
        if (e[2]) skillSince.set(e[1], evRec.gt);
        else skillSince.delete(e[1]);
      } else if (kind === 'fx' && e[1] === 'form' && e[2] != null) {
        formMap.set(e[2], e[3] || null);
        latestForm.set(e[2], e);
      } else if (kind === 'rate' && e[1] != null && Number.isFinite(e[2])) {
        rateMap.set(e[1], e[2]);
      } else if (kind === 'die' && e[1] != null) {
        dieMap.set(e[1], evRec.gt);
      } else if (kind === 'revive' && e[1] != null) {
        dieMap.delete(e[1]);
      }
    }
  }

  function ensureCheckpoints(upToIdx) {
    const targetCps = Math.floor((Math.min(upToIdx, events.length - 1) + 1) / CP_STEP);
    while (checkpoints.length < targetCps) {
      const cpNum = checkpoints.length;
      const prev = cpNum > 0 ? checkpoints[cpNum - 1] : null;
      const skillSince = prev ? new Map(prev.skillSince) : new Map();
      const latestSkill = prev ? new Map(prev.latestSkill) : new Map();
      const formMap = prev ? new Map(prev.formMap) : new Map();
      const latestForm = prev ? new Map(prev.latestForm) : new Map();
      const dieMap = prev ? new Map(prev.dieMap) : new Map();
      const rateMap = prev ? new Map(prev.rateMap) : new Map();
      const startI = prev ? prev.eIdx + 1 : 0;
      const endI = (cpNum + 1) * CP_STEP - 1;
      for (let i = startI; i <= endI && i < events.length; i++) {
        applyLongEvent(events[i], skillSince, latestSkill, formMap, latestForm, dieMap, rateMap);
      }
      checkpoints.push({ eIdx: endI, skillSince, latestSkill, formMap, latestForm, dieMap, rateMap });
    }
  }

  function poseHintsAt(tick, snap, prevSnap = null) {
    const out = new Map();
    if (!snap || !Number.isFinite(snap.gt)) return out;
    const t = Math.round(tick);
    const gt = snap.gt;
    const prevPos = new Map();
    if (Array.isArray(prevSnap?.units)) {
      for (const u of prevSnap.units) if (Array.isArray(u) && u[0] != null) prevPos.set(u[0], u);
    }
    const downIds = new Set();
    if (Array.isArray(snap.down)) {
      for (const d of snap.down) if (Array.isArray(d) && d[0] != null) downIds.add(d[0]);
    }
    const ids = new Set(downIds);
    const unitMap = new Map();
    if (Array.isArray(snap.units)) {
      for (const u of snap.units) {
        if (Array.isArray(u) && u[0] != null) {
          ids.add(u[0]);
          unitMap.set(u[0], u);
        }
      }
    }
    const eEnd = findIndexLE(t, events);
    ensureCheckpoints(eEnd);
    const cpNum = Math.floor((eEnd + 1) / CP_STEP) - 1;
    const cp = cpNum >= 0 && cpNum < checkpoints.length ? checkpoints[cpNum] : null;
    const skillSince = cp ? new Map(cp.skillSince) : new Map();
    const latestSkill = cp ? new Map(cp.latestSkill) : new Map();
    const formMap = cp ? new Map(cp.formMap) : new Map();
    const latestForm = cp ? new Map(cp.latestForm) : new Map();
    const dieMap = cp ? new Map(cp.dieMap) : new Map();
    const rateMap = cp ? new Map(cp.rateMap) : new Map();
    const startI = cp ? cp.eIdx + 1 : 0;
    for (let i = startI; i <= eEnd && i < events.length; i++) {
      const evRec = events[i];
      if (evRec.gt > gt + 1e-6) break;
      applyLongEvent(evRec, skillSince, latestSkill, formMap, latestForm, dieMap, rateMap);
    }
    const lastAtk = new Map();
    for (let i = eEnd; i >= 0; i--) {
      const evRec = events[i];
      if (gt - evRec.gt > 5.0) break;
      if (evRec.gt > gt + 1e-6) continue;
      for (let k = evRec.ev.length - 1; k >= 0; k--) {
        const e = evRec.ev[k];
        if (!Array.isArray(e) || e[0] !== 'atk' || e[1] == null) continue;
        if (!lastAtk.has(e[1])) {
          lastAtk.set(e[1], { gt: evRec.gt, interval: rateMap.get(e[1]) ?? null });
        }
      }
    }
    for (const id of ids) {
      const u = unitMap.get(id);
      const prev = prevPos.get(id);
      const moving = !!(u && prev && Math.hypot(u[1] - prev[1], u[2] - prev[2]) > 1e-4);
      const flags = u ? Number(u[8]) || 0 : 0;
      const skillOn = !!(flags & UF_SKILL);
      const dead = downIds.has(id);
      const dieAt = dieMap.get(id);
      out.set(id, {
        gt,
        spawnTime: spawnTimes.get(id) ?? 0,
        moving,
        skillOn,
        skillSince: skillOn ? (skillSince.get(id) ?? null) : null,
        lastAtk: !dead ? (lastAtk.get(id) ?? null) : null,
        form: formMap.get(id) ?? null,
        dead,
        dieElapsed: dead ? (dieAt != null ? Math.max(0, gt - dieAt) : 30) : 0,
      });
    }
    return out;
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
    if (evKeep < events.length) {
      events.length = evKeep;
      while (checkpoints.length && checkpoints[checkpoints.length - 1].eIdx >= evKeep) {
        checkpoints.pop();
      }
    }
    return dropped;
  }

  return {
    reset,
    recordSnap,
    recordEvents,
    recordAnimPoses,
    getAnimPoses,
    bounds,
    has,
    at,
    range,
    window,
    poseHintsAt,
    truncateAfter,
  };
}
