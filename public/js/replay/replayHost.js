// public/js/replay/replayHost.js — Browser Web Worker match-simulation client and
// deterministic BattleSpec rewind player (drives FieldView + RewindTape + BattleMetrics).

import { genUrl } from '../gen.js';
import { fetchBotDataFiles } from '../battle/botHost.js';
import { loadBrowserSim } from '../battle/simLoader.js';
import { rosterOf } from '../battle/runner.js';
import { trackCombat } from '../battle/metrics.js';
import { createRewindTape } from './rewindTape.js';

const TPS = 30;
const WORKER_URL = genUrl('/js/replay/replayWorker.js');

function cloneMeter(m) {
  if (!m) return null;
  return {
    seconds: Number(m.seconds) || 0,
    owners: Array.isArray(m.owners) ? m.owners.slice() : [],
    rows: Array.isArray(m.rows) ? m.rows.map((r) => ({ ...r, types: { ...r.types } })) : [],
  };
}

/**
 * Browser Web Worker host for simulating deterministic 4-bot matches locally on the user's CPU.
 */
export function createReplayWorkerClient({ createWorker = () => new Worker(WORKER_URL, { type: 'module' }) } = {}) {
  let worker = null;
  let initPromise = null;
  let readyPromise = null;
  let cachedBots = [];
  let cachedAppVersion = null;
  let jobSeq = 0;
  let activeJob = null;
  /** @type {Set<(msg: any) => void>} */
  const listeners = new Set();

  function resetWorker() {
    if (worker) {
      try { worker.terminate(); } catch { /* ignore */ }
    }
    worker = null;
    initPromise = null;
    readyPromise = null;
    if (activeJob) {
      const j = activeJob;
      activeJob = null;
      j.reject(new Error('Match run aborted'));
    }
  }

  async function boot() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      worker = createWorker();
      readyPromise = new Promise((resolve, reject) => {
        const onMsg = (ev) => {
          const m = ev.data;
          if (!m || typeof m !== 'object') return;
          // (live theater) every message also goes to the page's own listeners (theaterApp.js: live-* frames)
          for (const fn of [...listeners]) {
            try { fn(m); } catch (err) { console.warn('[replay] worker listener failed', err); }
          }
          if (m.t === 'ready') {
            resolve();
          } else if (m.t === 'loaded') {
            cachedBots = Array.isArray(m.bots) ? m.bots : ['legacy'];
            cachedAppVersion = m.appVersion || null;
            loadedResolve?.({ bots: cachedBots, appVersion: cachedAppVersion });
          } else if (m.t === 'load-failed') {
            const err = new Error(m.message || 'Replay worker failed to load');
            reject(err);
            loadedReject?.(err);
          } else if (activeJob && m.id === activeJob.id) {
            if (m.t === 'progress') {
              activeJob.onProgress?.(m);
            } else if (m.t === 'match-done') {
              const j = activeJob;
              activeJob = null;
              j.resolve(m.payload);
            } else if (m.t === 'cancelled') {
              const j = activeJob;
              activeJob = null;
              j.reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
            } else if (m.t === 'failed') {
              const j = activeJob;
              activeJob = null;
              j.reject(new Error(m.message || 'Match simulation failed'));
            }
          }
        };
        worker.onmessage = onMsg;
        // (live theater) a crash or a message that cannot be read reaches the page's listeners too, so a live match on
        // screen is not left waiting for steps that never come
        const tell = (message) => {
          for (const fn of [...listeners]) {
            try { fn({ t: 'worker-crashed', message }); } catch (err) { console.warn('[replay] worker listener failed', err); }
          }
        };
        worker.onmessageerror = () => tell('a Worker message could not be read');
        worker.onerror = (e) => {
          tell(e?.message || 'Replay worker crashed');
          const err = new Error(e?.message || 'Replay worker crashed');
          reject(err);
          loadedReject?.(err);
          if (activeJob) {
            const j = activeJob;
            activeJob = null;
            j.reject(err);
          }
        };
      });

      let loadedResolve = null;
      let loadedReject = null;
      const loadedPromise = new Promise((res, rej) => {
        loadedResolve = res;
        loadedReject = rej;
      });

      await readyPromise;

      const healthP = globalThis.fetch(genUrl('/healthz')).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      // the optional files (BOT_OPTIONAL_DATA_FILES: the PRTS profile table) are left out when missing
      const files = await fetchBotDataFiles(genUrl, { cache: 'no-cache' });
      const health = await healthP;
      const appVersion = health?.version || null;
      const transfer = Object.values(files);
      worker.postMessage({ t: 'content', content: { files, appVersion } }, transfer);
      return await loadedPromise;
    })();
    return initPromise;
  }

  return {
    async init() {
      return boot();
    },
    getBots() {
      return cachedBots;
    },
    getAppVersion() {
      return cachedAppVersion;
    },
    async runMatch(opts, onProgress) {
      await boot();
      if (activeJob) throw new Error('Another simulation is already running');
      const id = ++jobSeq;
      return new Promise((resolve, reject) => {
        activeJob = { id, resolve, reject, onProgress };
        worker.postMessage({ t: 'run-match', id, opts });
      });
    },
    /** (live theater) Post a message to the booted Worker. */
    async post(msg) {
      await boot();
      worker.postMessage(msg);
    },
    /** (live theater) Listen to every Worker message; returns the unsubscribe. */
    onMessage(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    cancelMatch() {
      if (!activeJob || !worker) return;
      try { worker.postMessage({ t: 'cancel', id: activeJob.id }); } catch { /* ignore */ }
    },
    dispose() {
      resetWorker();
    },
  };
}

function camKindForBattle(kind) {
  if (kind === 'boss' || kind === 'hidden') return kind === 'hidden' ? 'hidden' : 'boss';
  if (kind === 'unite') return 'unite';
  return 'normal';
}

/**
 * Pre-baked BattleSpec player driving FieldView + RewindTape + BattleMetrics for smooth 60 fps rewind & scrubbing.
 */
export function createBattlePlayer({ view, audio = null, onState = null } = {}) {
  const tape = createRewindTape({ maxFrames: 5400 });
  let simPromise = null;
  let loadToken = 0;
  let rafId = 0;
  let settleTimer = 0;

  let activeField = null;
  let activeSpec = null;
  let playing = false;
  let speed = 1;
  let curTick = 0;
  let gtCursor = 0;
  let maxTick = 0;
  let baking = false;
  let camSide = 'ALL';
  let lastFrameMs = 0;
  let lastDragVfxMs = 0;
  let lastDragVfxAt = 0;
  let snapUnits = new Map();
  let lastHitFrame = null;

  const ensureSim = () => {
    if (!simPromise) simPromise = loadBrowserSim();
    return simPromise;
  };

  const emitState = () => {
    const bounds = tape.bounds();
    const hit = lastHitFrame || tape.at(curTick);
    const snap = hit?.frame?.snap || null;
    if (Array.isArray(snap?.units)) {
      snapUnits = new Map(snap.units.filter(Array.isArray).map((u) => [u[0], u]));
    }
    onState?.({
      active: !!activeField,
      playing,
      speed,
      baking,
      tick: curTick,
      maxTick: bounds.maxTick ?? maxTick,
      gt: hit?.frame?.gt ?? curTick / TPS,
      camSide,
      fieldKind: activeSpec?.kind || 'normal',
      meter: hit?.frame?.meter || null,
      snap,
      unitsCount: snapUnits.size,
      result: activeField?.result || null,
    });
  };

  const stopRaf = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const clearSettle = () => {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = 0;
    }
  };

  const settleVfxAt = (tick) => {
    if (!activeField) return false;
    const win = tape.window(tick, { prerollSec: 1.8 });
    if (!win?.frame?.snap) return false;
    lastHitFrame = win;
    view.seekSnapshot?.(win.frame.snap, {
      prevSnap: win.prevFrame?.snap || null,
      spawns: win.spawns,
      spawnTimes: win.spawnTimes,
      prerollFrames: win.prerollFrames,
      prerollEvents: win.prerollEvents,
      seedEvents: win.seedEvents,
      animPoses: tape.getAnimPoses(win.frame.tick),
      poseHints: tape.poseHintsAt(win.frame.tick, win.frame.snap, win.prevFrame?.snap),
      lightSeek: false,
      clearFx: true,
    });
    emitState();
    return true;
  };

  const applySeek = (targetTick, { dragging = false } = {}) => {
    const bounds = tape.bounds();
    if (!bounds.count || bounds.minTick == null || bounds.maxTick == null) return false;
    const clamped = Math.max(bounds.minTick, Math.min(bounds.maxTick, Math.round(Number(targetTick) || 0)));
    const prevTick = curTick;
    curTick = clamped;
    gtCursor = clamped / TPS;
    clearSettle();

    // Small forward delta during scrubbing can use incremental stepping smoothly
    if (clamped > prevTick && clamped - prevTick <= (dragging ? 6 : 24)) {
      const delta = tape.range(prevTick, clamped);
      const hit = tape.at(clamped);
      if (delta.frames.length && hit?.frame?.snap) {
        lastHitFrame = hit;
        view.seekSnapshot?.(hit.frame.snap, {
          spawns: delta.spawns,
          prerollFrames: delta.frames,
          prerollEvents: delta.events,
          incremental: true,
          skipBoardDraw: dragging,
          clearFx: false,
        });
        const captured = view.captureAnimPoses?.();
        if (captured?.size) tape.recordAnimPoses(hit.frame.tick, captured);
        emitState();
        return true;
      }
    }

    const hit = tape.at(clamped);
    if (!hit?.frame?.snap) return false;
    lastHitFrame = hit;

    if (dragging) {
      const nowMs = performance.now();
      const paceMs = Math.min(60, Math.max(24, lastDragVfxMs * 2));
      const runLiveVfx = lastDragVfxMs <= 14 || (nowMs - lastDragVfxAt) >= paceMs;
      const win = runLiveVfx ? tape.window(clamped, { prerollSec: 0.9, stepStride: 2 }) : null;
      if (win?.frame?.snap) {
        const t0 = performance.now();
        view.seekSnapshot?.(win.frame.snap, {
          prevSnap: win.prevFrame?.snap || null,
          spawns: win.spawns,
          spawnTimes: win.spawnTimes,
          prerollFrames: win.prerollFrames,
          prerollEvents: win.prerollEvents,
          seedEvents: win.seedEvents,
          animPoses: tape.getAnimPoses(win.frame.tick),
          poseHints: tape.poseHintsAt(win.frame.tick, win.frame.snap, win.prevFrame?.snap),
          lightSeek: false,
          skipBoardDraw: true,
          clearFx: true,
        });
        const dtMs = performance.now() - t0;
        lastDragVfxMs = lastDragVfxMs ? lastDragVfxMs * 0.6 + dtMs * 0.4 : dtMs;
        lastDragVfxAt = performance.now();
      } else {
        view.seekSnapshot?.(hit.frame.snap, {
          prevSnap: hit.prevFrame?.snap || null,
          spawns: hit.spawns,
          spawnTimes: hit.spawnTimes,
          animPoses: tape.getAnimPoses(hit.frame.tick),
          poseHints: tape.poseHintsAt(hit.frame.tick, hit.frame.snap, hit.prevFrame?.snap),
          lightSeek: true,
          clearFx: false,
        });
      }
      settleTimer = setTimeout(() => {
        settleTimer = 0;
        if (activeField && curTick === clamped && !playing) settleVfxAt(clamped);
      }, 140);
      emitState();
      return true;
    }

    return settleVfxAt(clamped);
  };

  const pump = (nowMs) => {
    rafId = 0;
    if (!playing || !activeField) return;
    if (!lastFrameMs) lastFrameMs = nowMs;
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    const bounds = tape.bounds();
    const limit = bounds.maxTick ?? maxTick;
    const prevTick = curTick;
    gtCursor = Math.min(limit > 0 ? limit / TPS : 180, gtCursor + dt * speed * 2); // 1x matches official 2x combat speed
    const nextTick = Math.min(limit, Math.floor(gtCursor * TPS + 1e-6));

    if (nextTick > prevTick) {
      const slice = tape.range(prevTick, nextTick);
      if (slice.frames.length) {
        view.setFrozen?.(false);
        for (const evRec of slice.events) {
          view.pushEvents?.({ t: 'b.ev', fieldId: activeField.fieldId, gt: evRec.gt, ev: evRec.ev });
          audio?.handleBattleEvents?.(evRec.ev);
        }
        const lastF = slice.frames[slice.frames.length - 1];
        view.pushSnapshot?.(lastF.snap);
        const captured = view.captureAnimPoses?.();
        if (captured?.size) tape.recordAnimPoses(lastF.tick, captured);
        curTick = lastF.tick;
        lastHitFrame = tape.at(curTick);
      } else {
        curTick = nextTick;
      }
      emitState();
    }

    if (curTick >= limit && !baking) {
      playing = false;
      view.setFrozen?.(true);
      audio?.setBattlePaused?.(true);
      emitState();
      return;
    }
    rafId = requestAnimationFrame(pump);
  };

  function setCameraForSide(side = camSide) {
    camSide = side || 'ALL';
    if (!activeField) return;
    const kind = camKindForBattle(activeSpec?.kind);
    const isSplit = kind === 'unite' || kind === 'boss' || kind === 'hidden';
    if (isSplit && (camSide === 'L' || camSide === 'R')) {
      view.setCamera?.(kind, { rect: activeField.rect, side: camSide, instant: false });
    } else {
      view.setCamera?.(kind, { rect: activeField.rect, instant: false });
    }
    emitState();
  }

  async function load(battleEntry, { preferredSeatId = 's0', autoplay = true } = {}) {
    const token = ++loadToken;
    stopRaf();
    clearSettle();
    playing = false;
    baking = true;
    curTick = 0;
    gtCursor = 0;
    maxTick = 0;
    snapUnits.clear();
    lastHitFrame = null;

    if (!battleEntry?.spec) {
      activeField = null;
      activeSpec = null;
      baking = false;
      emitState();
      return false;
    }

    const loaded = await ensureSim();
    if (token !== loadToken) return false;

    const battleSpec = battleEntry.spec;
    activeSpec = battleSpec;
    const b = loaded.spec.createBattleFromSpec(battleSpec, loaded.ds, { resourceNumbers: true });
    let meta;
    try { meta = b.fieldMeta(); } catch { meta = { units: [] }; }
    const fieldId = battleEntry.field || battleSpec.fieldId || 'replay';
    const field = {
      t: 'm.field',
      ...meta,
      fieldId,
      kind: battleEntry.kind || battleSpec.kind || 'normal',
      rect: meta.rect ?? battleSpec.rect,
      stageId: meta.stageId ?? battleSpec.stageId,
      live: true,
      battleId: battleSpec.battleId || `replay.${battleEntry.r}.${fieldId}`,
      players: (battleSpec.players || []).map((p) => p.playerId),
      local: true,
      speed: speed * 2,
      effects: [],
      roster: rosterOf(battleSpec),
      sides: Object.fromEntries(
        (battleSpec.players || [])
          .filter((p) => p && p.playerId)
          .map((p) => [p.playerId, p.side === 'R' || Number(p.colOffset) >= 8 ? 'R' : 'L'])
      ),
    };
    activeField = field;
    tape.reset(field);
    view.setFrozen?.(false);
    view.setLocalFeed?.({ on: true, speed: speed * 2, oneClock: true });
    view.enterBattle?.(field);
    audio?.setFieldUnits?.(field.units);

    const isSplit = field.kind === 'unite' || field.kind === 'boss' || field.kind === 'hidden';
    if (isSplit) {
      camSide = field.sides?.[preferredSeatId] || 'ALL';
      setCameraForSide(camSide);
    } else {
      camSide = 'ALL';
      view.setCamera?.('normal', { rect: field.rect, instant: true });
    }

    const meterRead = trackCombat(b);
    const snap0 = b.snapshot();
    const { t: gt0, ...rest0 } = snap0 || {};
    const wire0 = { ...rest0, t: 'b.snap', fieldId, gt: Number.isFinite(gt0) ? gt0 : 0 };
    const m0 = cloneMeter(meterRead());
    tape.recordSnap(wire0, m0);
    view.pushSnapshot?.(wire0);
    lastHitFrame = tape.at(0);

    const maxBakeTicks = Math.min(5400, Math.max(900, Math.ceil((battleSpec.timeLimit || 180) * TPS)));
    emitState();

    // Start playback right away if requested while baking remaining ticks in fast chunks
    if (autoplay) {
      playing = true;
      audio?.setBattlePaused?.(false);
      lastFrameMs = 0;
      rafId = requestAnimationFrame(pump);
    } else {
      view.setFrozen?.(true);
      audio?.setBattlePaused?.(true);
    }

    while (!b.finished && (b.tickCount || 0) < maxBakeTicks) {
      if (token !== loadToken) return false;
      for (let step = 0; step < 30 && !b.finished && (b.tickCount || 0) < maxBakeTicks; step++) {
        b.step();
        const tick = b.tickCount || 0;
        const snap = b.snapshot();
        const { t: gtRaw, ...rest } = snap || {};
        const gt = Number.isFinite(gtRaw) ? gtRaw : tick / TPS;
        const wireSnap = { ...rest, t: 'b.snap', fieldId, gt };
        const evs = b.drainEvents?.() || [];
        if (evs.length) tape.recordEvents({ t: 'b.ev', fieldId, gt, ev: evs });
        const sampledMeter = (b.finished || tick % 15 === 0) ? cloneMeter(meterRead()) : null;
        tape.recordSnap(wireSnap, sampledMeter);
        maxTick = tick;
      }
      emitState();
      await new Promise((r) => setTimeout(r, 0));
    }

    if (token !== loadToken) return false;
    meterRead.stop?.();
    activeField.result = b.result?.() || null;
    maxTick = tape.bounds().maxTick ?? maxTick;
    baking = false;
    emitState();
    return true;
  }

  return {
    load,
    play() {
      if (!activeField) return;
      const bounds = tape.bounds();
      const limit = bounds.maxTick ?? maxTick;
      if (curTick >= limit && limit > 0) {
        applySeek(0, { dragging: false });
      }
      playing = true;
      view.setFrozen?.(false);
      view.setLocalFeed?.({ on: true, speed: speed * 2, oneClock: true });
      audio?.setBattlePaused?.(false);
      lastFrameMs = 0;
      if (!rafId) rafId = requestAnimationFrame(pump);
      emitState();
    },
    pause() {
      playing = false;
      stopRaf();
      view.setFrozen?.(true);
      audio?.setBattlePaused?.(true);
      emitState();
    },
    setSpeed(s) {
      speed = Math.max(0.25, Math.min(4, Number(s) || 1));
      if (activeField) activeField.speed = speed * 2;
      view.setLocalFeed?.({ on: true, speed: speed * 2, oneClock: true });
      emitState();
    },
    scrubTo(tick, opts = {}) {
      playing = false;
      stopRaf();
      view.setFrozen?.(true);
      audio?.setBattlePaused?.(true);
      return applySeek(tick, opts);
    },
    stepBy(deltaTicks) {
      playing = false;
      stopRaf();
      view.setFrozen?.(true);
      audio?.setBattlePaused?.(true);
      return applySeek(curTick + deltaTicks, { dragging: false });
    },
    setCameraSide: setCameraForSide,
    stop() {
      loadToken++;
      playing = false;
      baking = false;
      stopRaf();
      clearSettle();
      audio?.setBattlePaused?.(true);
      activeField = null;
      activeSpec = null;
      snapUnits.clear();
      lastHitFrame = null;
      emitState();
    },
    getSnapUnit(unitId) {
      return snapUnits.get(unitId) || null;
    },
  };
}
