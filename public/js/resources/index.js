// public/js/resources/index.js — the page side of the optional asset preload (Settings ▸ Preload assets): the preference,
// the Service Worker, the download run and the state the panel shows (ui/preload.js). Rules: shared/resources.js.
//
// Preference `sp.pref.preload` = { started, paused, voice }. Lifecycle (owner's decision, 2026-10-09): the player starts
// the download, may pause and resume it, and every file saved so far is used at once; a finished set stays and is used
// until the player clears it (Clear Cache deletes the files; the worker, public/sw.js, stays for imported art). There is no "off" in between.
// `started` keeps the worker registered; unless `paused`, every page load resumes the download, which after a deploy
// fetches the changed files only. `voice` is the ticked voice packs, or null to follow the voice language settings (the
// default language plus every per-operator pick, settings.voiceOverrides) until the player edits the list.
// Visuals and music are always part of it. One tab downloads at a time (Web Locks). (fork) Every run is the player's own
// download (only their Start sets `started`; a page load or a return to the tab resumes that same download), so it runs
// as fast as the device and connection allow, everywhere, matches included (the user, 2026-12-12: "they already
// clicked on the button, it's clear they want it done FAST"): lanes.js adapts the lane count, with this page's
// responsiveness (devicePressure) as its back-off signal, stricter during a match.

import { createStore, loadPref, savePref, store, selectRoute } from '../store.js';
import { settingsStore } from '../ui/settings.js';
import { voicePrefOf } from '../ui/voiceLang.js';
import { effectiveVoiceLang } from '../audio.js';
import { data } from '../data.js';
import { ALL_PACKS, BASE_PACKS, LIVE2D_PACK, MANIFEST_URL, OUTFITS_PACK, SUMMARY_URL, VOICE_PACKS, parseManifest, resourceKey } from '../../../shared/resources.js';
import { PreloadStore, isQuotaError } from './store.js';
import { openZip } from '../assetPack.js';
import { dataUrl, hasDataHash } from '../dataUrls.js';

// (fork) the origin's one worker (public/sw.js, which loads /resource-sw.js): the asset import registers the same one
export const SW_URL = '/sw.js';
export const DOWNLOAD_LOCK = 'sp-resources-preload';

/** @param {any} v */
export function sanitizePreloadPref(v) {
  const voice = Array.isArray(v?.voice) ? VOICE_PACKS.filter((p) => v.voice.includes(p)) : null;
  // (fork) the optional outfits pack (docs/OUTFITS.md): stored only while ticked (off by default)
  return { started: v?.started === true, paused: v?.paused === true, voice, ...(v?.outfits === true ? { outfits: true } : null),
    // (fork) the optional Live2D card art pack: stored only while ticked (off by default)
    ...(v?.live2d === true ? { live2d: true } : null) };
}

/**
 * The voice packs the voice language settings use: the default language (settings 语音语言), every per-operator pick
 * and, with the manifest's `audio`, the dub each voiced operator really speaks — an operator without the default's dub
 * falls back to JP (voicePrefs.js voiceLangFor), so an EN default also needs the JP pack (`audio.voiceJp`);
 * the 本土语言 switch (`native`) adds the own-language pack.
 * @param {{ default?: string, native?: boolean, byChar?: Record<string, string> } | null | undefined} pref
 * @param {any} [a] data/assets.json `audio`
 */
export function voicePacksOf(pref, a = null) {
  const used = new Set([pref?.default, pref?.native ? 'native' : null, ...Object.values(pref?.byChar || {})]);
  for (const charId of Object.keys(a?.voice || {})) used.add(effectiveVoiceLang(a, charId, pref));
  return VOICE_PACKS.filter((p) => used.has(p));
}

export const preloadPref = createStore(sanitizePreloadPref(loadPref('preload', null)));
preloadPref.subscribe((s) => savePref('preload', sanitizePreloadPref(s)));

/** The ticked voice packs right now. */
export const tickedVoicePacks = () => preloadPref.get().voice ?? voicePacksOf(voicePrefOf(settingsStore.get()), data.get('assets')?.audio);
/** The optional packs ticked (the voice packs, then the outfits pack when on): what a preload adds to BASE_PACKS. */
export const tickedPacks = () => [...tickedVoicePacks(), ...(preloadPref.get().outfits ? [OUTFITS_PACK] : []),
  ...(preloadPref.get().live2d ? [LIVE2D_PACK] : [])];

/** Tick or untick the outfits pack (fork, docs/OUTFITS.md). */
export function setOutfitsPack(on) {
  preloadPref.set({ ...preloadPref.get(), outfits: !!on });
}

/** Tick or untick the Live2D card art pack (fork). */
export function setLive2dPack(on) {
  preloadPref.set({ ...preloadPref.get(), live2d: !!on });
}

/**
 * What the panel renders. phase: idle | checking | download | foreign (another tab downloads) | ready | paused | error.
 * message: a msgid key of ui/preload.js MESSAGES (plus `detail` for its {0}); packs: per-pack counters of the store.
 */
export const preloadState = createStore({
  phase: 'idle', message: '', detail: '', packs: null, savedBytes: 0, failed: 0, version: '',
  storage: null, persisted: null, unsupported: '', worker: '',
});

/** Why this browser cannot preload ('' = it can): a message key. */
export function unsupportedReason(g = globalThis) {
  if (!g.isSecureContext) return 'needsHttps';
  if (!g.caches || !g.navigator?.serviceWorker || !g.crypto?.subtle) return 'noSupport';
  return '';
}

let contextPromise = null;
let controller = null;
let running = null;

/** The manifest and its store (once per page; a failure is retried next time). */
function context() {
  contextPromise ??= (async () => {
    // (fork) its content-hashed URL when the page knows it (dataUrls.js): a CDN keeps that one
    const res = hasDataHash('resource-manifest.json') ? await fetch(dataUrl('resource-manifest.json')) : await fetch(MANIFEST_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new PreloadStore(parseManifest(await res.json()));
  })().catch((err) => { contextPromise = null; throw err; });
  return contextPromise;
}

/** (fork) The lane controller's decisions in this page's last download run (lanes.js history; diagnostics). */
export async function preloadLaneHistory() {
  const st = await (contextPromise ?? Promise.resolve(null)).catch(() => null);
  return st?.lanes?.history ?? [];
}

/** Bytes the current selection still needs, from a status. */
export function missingBytes(packs, voice) {
  if (!packs) return 0;
  return [...BASE_PACKS, ...voice].reduce((n, p) => n + Math.max(0, (packs[p]?.bytes || 0) - (packs[p]?.doneBytes || 0)), 0);
}

/** navigator.storage.estimate() → { quota, usage, free } or null. */
async function estimate() {
  try {
    const e = await globalThis.navigator?.storage?.estimate?.();
    if (!e || !Number.isFinite(e.quota)) return null;
    const usage = Number.isFinite(e.usage) ? e.usage : 0;
    return { quota: e.quota, usage, free: Math.max(0, e.quota - usage) };
  } catch { return null; }
}

function notifyWorker() {
  try {
    const sw = globalThis.navigator?.serviceWorker;
    sw?.controller?.postMessage('sp-resources-changed');
    sw?.getRegistration?.('/').then((reg) => reg?.active?.postMessage('sp-resources-changed')).catch(() => {});
  } catch { /* the worker is optional */ }
}

async function ensureWorker() {
  try {
    await globalThis.navigator.serviceWorker.register(SW_URL, { scope: '/', updateViaCache: 'none' });
    preloadState.set({ worker: '' });
  } catch (err) {
    console.warn('[preload] service worker not registered', err);
    preloadState.set({ worker: String(err?.message || err) });
  }
}

/**
 * Clear Cache: the worker stays (public/sw.js also serves imported art); only a registration of the old stand-alone
 * /resource-sw.js is dropped. With the cache emptied the preload's rules answer nothing.
 */
async function dropWorker() {
  try {
    for (const reg of await globalThis.navigator.serviceWorker.getRegistrations()) {
      const url = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
      if (url.endsWith('/resource-sw.js')) await reg.unregister();
    }
  } catch { /* the worker is optional */ }
  notifyWorker();
}

/**
 * The title screen's look before any download: the per-pack totals (a 1 KB summary instead of the ~300 KB file list)
 * with nothing saved. A preload that was started reads the real counters instead (inspectPreload).
 */
export async function inspectPreloadLight() {
  if (unsupportedReason()) { preloadState.set({ unsupported: unsupportedReason() }); return; }
  if (preloadPref.get().started || preloadState.get().packs) { await inspectPreload(); return; }
  try {
    const res = await fetch(SUMMARY_URL, { cache: 'no-cache' });
    if (!res.ok) return;
    const doc = await res.json();
    if (preloadState.get().packs) return;
    const packs = Object.fromEntries(ALL_PACKS.map((p) => {
      const v = doc?.packs?.[p];
      return [p, { files: Number(v?.files) || 0, bytes: Number(v?.bytes) || 0, doneFiles: 0, doneBytes: 0 }];
    }));
    preloadState.set({ packs, savedBytes: 0, storage: await estimate() });
  } catch { /* the card shows no sizes */ }
}

/** Refresh the counters and the storage estimate (opening the panel, after a change). */
export async function inspectPreload() {
  const unsupported = unsupportedReason();
  if (unsupported) { preloadState.set({ unsupported, phase: 'error', message: unsupported }); return; }
  try {
    const st = await (await context()).status();
    const busy = ['download', 'checking', 'foreign'].includes(preloadState.get().phase);
    preloadState.set({ packs: st.packs, savedBytes: st.savedBytes, version: st.version, storage: await estimate(),
      ...(busy ? {} : { phase: 'idle', message: '' }) });
  } catch (err) {
    preloadState.set({ phase: 'error', message: 'manifestFailed', detail: String(err?.message || err) });
  }
}

/** Start or resume the download. `force` skips the "does it fit" check. */
export function startPreload({ force = false } = {}) {
  if (running) return running;
  preloadPref.set({ ...preloadPref.get(), started: true, paused: false });
  controller = new AbortController();
  running = run(controller.signal, force).finally(() => { running = null; controller = null; });
  return running;
}

/** Pause the download: what is saved stays in use; a page load does not resume it until the player does. */
export function pausePreload() {
  preloadPref.set({ ...preloadPref.get(), paused: true });
  controller?.abort();
}

/** Delete every saved file and unregister the worker: assets load from the network again until the next download. */
export async function clearPreload() {
  controller?.abort();
  await running?.catch(() => {});
  preloadPref.set({ ...preloadPref.get(), started: false, paused: false });
  await dropWorker();
  try { await (await context()).clear(); } catch { await globalThis.caches?.delete?.('sp-resources-v1'); }
  await inspectPreload();
  preloadState.set({ message: 'cleared' });
}

/** Keep the worker's capture list in step with the checklist (only once a download was started). */
function syncCapturePacks() {
  if (!preloadPref.get().started) return;
  context().then((st) => st.setCapturePacks([...BASE_PACKS, ...tickedPacks()])).catch(() => {});
}
preloadPref.subscribe(syncCapturePacks);
// after the module graph ran: ui/settings.js → ui/preload.js → here is a cycle, its store is not there yet at this line
queueMicrotask(() => settingsStore.subscribe(syncCapturePacks));

/** Tick or untick a voice pack (the list stops following the voice settings from here on). */
export function setVoicePack(pack, on) {
  if (!VOICE_PACKS.includes(pack)) return;
  const cur = new Set(tickedVoicePacks());
  if (on) cur.add(pack); else cur.delete(pack);
  preloadPref.set({ ...preloadPref.get(), voice: VOICE_PACKS.filter((p) => cur.has(p)) });
}

/** Go back to the voice settings' packs. */
export function followVoiceSettings() {
  preloadPref.set({ ...preloadPref.get(), voice: null });
}

/** Delete the saved files of unticked voice packs. */
export async function removeVoicePacks(packs) {
  if (running) return;
  const st = await context();
  await st.removePacks(packs.filter((p) => VOICE_PACKS.includes(p)));
  notifyWorker();
  await inspectPreload();
}

/**
 * (fork, docs/OUTFITS.md) Delete the saved files of the Outfits pack while it is unticked — its own button, apart from
 * the voices' (the user's call, 2026-10-12). A ticked pack is kept.
 */
export async function removeOutfitsPack() {
  if (running || preloadPref.get().outfits) return;
  const st = await context();
  await st.removePacks([OUTFITS_PACK]);
  notifyWorker();
  await inspectPreload();
}

/** (fork) Delete the saved files of the Live2D pack while it is unticked — its own button, like the Outfits'. */
export async function removeLive2dPack() {
  if (running || preloadPref.get().live2d) return;
  const st = await context();
  await st.removePacks([LIVE2D_PACK]);
  notifyWorker();
  await inspectPreload();
}

/**
 * (fork) A zip entry's name as a site path of the manifest: up to its last `public/` stripped (the pack of
 * `npm run package:preload`, a full zip, a zipped public/ folder), else an `assets/…` / `fonts/…` path as is. Null for
 * anything else (README.txt, code, data).
 */
export function zipEntryPath(name) {
  const p = String(name || '').replace(/\\/g, '/');
  if (!p || p.endsWith('/') || p.split('/').includes('..')) return null;
  const at = p.lastIndexOf('public/');
  const rel = at >= 0 ? p.slice(at + 'public/'.length) : p.replace(/^\.?\/+/, '');
  if (!rel.startsWith('assets/') && !rel.startsWith('fonts/')) return null;
  return resourceKey(`/${rel}`);
}

/** The import's state for the manager: phase idle | reading | importing | done | error, and its counters. */
export const preloadImport = createStore({ phase: 'idle', total: 0, done: 0, saved: 0, mismatched: 0, skipped: 0, error: '' });
let importing = null;
let importAbort = null;

/**
 * (fork) Import an asset zip into the preload's cache (the manager's 导入 zip): the files whose size and SHA-1 match the
 * manifest count as downloaded; the rest still downloads. Waits for a running download to pause first. Afterwards the
 * preload counts as started and paused, so the worker keeps answering and Resume fetches what the zip lacked.
 * @param {Blob} file
 */
export function importPreloadZip(file) {
  if (importing) return importing;
  importAbort = new AbortController();
  importing = (async () => {
    const unsupported = unsupportedReason();
    if (unsupported) { preloadImport.set({ phase: 'error', error: unsupported }); return; }
    if (running) { pausePreload(); await running.catch(() => {}); }
    preloadImport.set({ phase: 'reading', total: 0, done: 0, saved: 0, mismatched: 0, skipped: 0, error: '' });
    try {
      const st = await context();
      const zip = await openZip(file);
      if (!zip.ok) { preloadImport.set({ phase: 'error', error: 'badZip' }); return; }
      const entries = [];
      let other = 0;
      for (const e of zip.entries) {
        const path = zipEntryPath(e.name);
        if (path) entries.push({ path, read: () => zip.read(e) });
        else if (!String(e.name).endsWith('/')) other++;
      }
      await ensureWorker();
      preloadPref.set({ ...preloadPref.get(), started: true, paused: true });
      await st.setCapturePacks([...BASE_PACKS, ...tickedPacks()]).catch(() => {});
      await Promise.resolve(globalThis.navigator.storage?.persist?.()).catch(() => null);
      preloadImport.set({ phase: 'importing' });
      const r = await st.importEntries(entries, { signal: importAbort.signal,
        onProgress: (p) => preloadImport.set({ ...p, skipped: p.skipped + other }) });
      preloadImport.set({ phase: 'done', ...r, skipped: r.skipped + other });
    } catch (err) {
      const error = err?.name === 'AbortError' ? 'cancelled' : isQuotaError(err) ? 'quota' : String(err?.message || err);
      preloadImport.set({ phase: error === 'cancelled' ? 'idle' : 'error', error });
    } finally {
      notifyWorker();
      await inspectPreload();
    }
  })().finally(() => { importing = null; importAbort = null; });
  return importing;
}

/** Stop a running import (what it saved stays). */
export function cancelPreloadImport() { importAbort?.abort(); }

/** (fork) How often the page checks its own timers' lateness during a download. */
const LAG_TICK_MS = 100;
/** (fork) At most this many lateness samples kept between two reads (a window is ~1 s: ~10). */
const LAG_SAMPLES_MAX = 600;

/**
 * (fork) The device signals of the lane controller (lanes.js) while a download runs: `lagMs` = the 95th percentile of how
 * late a LAG_TICK_MS timer fired since the last read (the main thread's stalls: long tasks, frames the game could not
 * draw); null while the tab is or was hidden (background tabs delay timers on purpose); `heap` = used / limit of the
 * JS heap where the browser tells (Chrome); `match` = a match is on screen (the stricter limit). `stop()` ends it.
 */
export function devicePressure(g = globalThis) {
  let samples = [];
  let hidden = false;
  let timer = null;
  let due = 0;
  const perf = g.performance;
  const clock = () => (perf?.now ? perf.now() : Date.now());
  const tick = () => {
    const t = clock();
    if (g.document?.visibilityState === 'hidden') hidden = true;
    else if (samples.length < LAG_SAMPLES_MAX) samples.push(Math.max(0, t - due));
    due = t + LAG_TICK_MS;
    timer = g.setTimeout(tick, LAG_TICK_MS);
  };
  due = clock() + LAG_TICK_MS;
  timer = g.setTimeout(tick, LAG_TICK_MS);
  return {
    pressure() {
      const s = samples.sort((a, b) => a - b);
      const lagMs = hidden || !s.length ? null : s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
      samples = [];
      hidden = g.document?.visibilityState === 'hidden';
      const mem = perf?.memory;
      const heap = mem && mem.jsHeapSizeLimit > 0 ? mem.usedJSHeapSize / mem.jsHeapSizeLimit : null;
      let match = false;
      try { match = selectRoute(store.get()) === 'game'; } catch { /* no route yet */ }
      return { lagMs, heap, match };
    },
    stop() { if (timer != null) g.clearTimeout(timer); timer = null; },
  };
}

async function withLock(job) {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return job();
  return locks.request(DOWNLOAD_LOCK, { ifAvailable: true }, (lock) => (lock ? job() : { busy: true }));
}

function recheckOnVisible() {
  const doc = globalThis.document;
  if (!doc?.addEventListener) return;
  const again = () => {
    if (doc.visibilityState !== 'visible') return;
    doc.removeEventListener('visibilitychange', again);
    const p = preloadPref.get();
    if (p.started && !p.paused) void startPreload({ force: true });
  };
  doc.addEventListener('visibilitychange', again);
}

async function run(signal, force) {
  const unsupported = unsupportedReason();
  if (unsupported) { preloadState.set({ unsupported, phase: 'error', message: unsupported }); return; }
  preloadState.set({ phase: 'checking', message: 'checking', failed: 0 });
  let st;
  try { st = await context(); } catch (err) {
    preloadState.set({ phase: 'error', message: 'manifestFailed', detail: String(err?.message || err) });
    return;
  }
  await ensureWorker();
  const voice = tickedPacks();
  const packs = [...BASE_PACKS, ...voice];
  // the worker saves what the game fetches meanwhile, for these packs only
  await st.setCapturePacks(packs).catch(() => {});
  const before = await st.status();
  // persist(): Chrome / Firefox then keep the files when the disk runs low (Safari decides by itself)
  const persisted = await Promise.resolve(globalThis.navigator.storage?.persist?.()).then((v) => v ?? null, () => null);
  const storage = await estimate();
  preloadState.set({ packs: before.packs, savedBytes: before.savedBytes, version: before.version, storage, persisted });
  const need = missingBytes(before.packs, voice);
  if (!force && storage && need > storage.free) {
    preloadState.set({ phase: 'error', message: 'noRoom' });
    return;
  }
  if (signal.aborted) { preloadState.set({ phase: 'paused', message: 'paused' }); return; }
  preloadState.set({ phase: 'download', message: '' });
  const device = devicePressure();
  try {
    const outcome = await withLock(() => st.download({
      packs, signal,
      pressure: device.pressure,
      onFlush: notifyWorker,
      onProgress: (p) => preloadState.set({ packs: p.packs, savedBytes: p.savedBytes, failed: p.failed }),
    }));
    if (outcome?.busy) {
      preloadState.set({ phase: 'foreign', message: 'otherTab' });
      recheckOnVisible();
      return;
    }
    notifyWorker();
    preloadState.set({ phase: 'ready', message: outcome.failed ? 'someFailed' : 'done', storage: await estimate() });
  } catch (err) {
    notifyWorker();
    const now = await st.status().catch(() => null);
    const counters = now ? { packs: now.packs, savedBytes: now.savedBytes } : {};
    if (err?.name === 'AbortError') preloadState.set({ ...counters, phase: 'paused', message: 'paused' });
    else if (isQuotaError(err)) preloadState.set({ ...counters, phase: 'error', message: 'quota', storage: await estimate() });
    else preloadState.set({ ...counters, phase: 'error', message: 'failed', detail: String(err?.message || err) });
  } finally {
    device.stop();
  }
}

/**
 * Boot (main.js): a started preload keeps its worker and, unless paused, resumes; a stray worker of a cleared one goes.
 * @param {Promise<unknown>} [openingLoaded] (fork) settled once what the opening needs is in: the download waits for it
 */
export function installPreload(openingLoaded = Promise.resolve()) {
  if (unsupportedReason()) return;
  const p = preloadPref.get();
  if (p.started) {
    void ensureWorker();
    // after the first screen and the opening's files: the boot's own requests go first
    if (!p.paused) openingLoaded.finally(() => setTimeout(() => { void startPreload({ force: true }); }, 4000));
  } else {
    void dropWorker();
  }
}
