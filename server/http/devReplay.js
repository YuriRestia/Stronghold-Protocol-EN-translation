// server/http/devReplay.js — (dev-only) local HTTP endpoint (/dev/replay-record) backed by tools/replay-record.mjs.
//
// Strictly off in production (NODE_ENV=production, SP_GEN, or packaged release marker), restricted to localhost IPs and
// same-origin fetches, with a capped JSON body size. Lazy-loads tools/replay-record.mjs only on a dev request so
// production startup, memory, CPU, and bandwidth cost stay zero.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { LLM_RELEASE_MARKER } from '../match/llmRelease.js';
import { clientAddress, isLocalIp } from '../net.js';
import { unzipFiles } from '../plugins/zip.js';
import { sendJson } from './common.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEV_REPLAY_PATH = '/dev/replay-record';
export const DEV_RECORDS_PATH = '/dev/replay-records';
export const DEV_LOADOUT_PATH = '/dev/loadout.json';
export const DEV_REMOTE_SERVERS_PATH = '/dev/remote-servers';
export const DEV_REMOTE_RECORDS_PATH = '/dev/remote-records';
export const MAX_REPLAY_BODY_BYTES = 32 * 1024 * 1024;
export const MAX_LOADOUT_BODY_BYTES = 512 * 1024;
export const MAX_RECORDS_LIST = 50;
export const MAX_REMOTE_SERVERS = 10;
export const MAX_REMOTE_CONFIG_BYTES = 64 * 1024;
export const MAX_REMOTE_ZIP_BYTES = 25 * 1024 * 1024;
export const MAX_REMOTE_CACHE_BYTES = 100 * 1024 * 1024;
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'same-site', 'none']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_FILE_RE = /^[0-9a-f]{12}\.json\.gz$/;
const SERVER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/**
 * Whether /dev/replay-record may be enabled for this process.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [root]
 */
export function devReplayEnabled(env = process.env, root = REPO_ROOT) {
  if (env.NODE_ENV === 'production' || env.SP_GEN) return false;
  if (existsSync(join(root, LLM_RELEASE_MARKER))) return false;
  return existsSync(join(root, 'tools', 'replay-record.mjs'));
}

function readJsonBody(req, maxBytes = MAX_REPLAY_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (status, msg) => {
      if (settled) return;
      settled = true;
      const err = new Error(msg);
      err.status = status;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        const capLabel = maxBytes >= 1024 * 1024
          ? `${Math.round(maxBytes / 1024 / 1024)} MB`
          : `${Math.round(maxBytes / 1024)} KB`;
        fail(413, `Payload exceeds ${capLabel} limit`);
        req.pause?.();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks, size).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        const err = new SyntaxError(`Invalid JSON body: ${e.message}`);
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', (err) => fail(400, err?.message || 'Request stream error'));
  });
}

/**
 * Validate a relative record path (`YYYY-MM-DD/12hex.json.gz`) and resolve it strictly inside `recordsDir`.
 * Returns `null` for any invalid segment or traversal attempt.
 * @param {string} recordsDir
 * @param {string} relPath
 * @returns {string | null}
 */
function resolveSafeRecordPath(recordsDir, relPath) {
  if (typeof relPath !== 'string') return null;
  const parts = relPath.trim().replace(/\\/g, '/').split('/');
  if (parts.length !== 2) return null;
  const [day, name] = parts;
  if (!DAY_RE.test(day) || !RECORD_FILE_RE.test(name)) return null;
  return join(recordsDir, day, name);
}

/**
 * Summarize a gzipped local record header for listing without running simulation.
 * @param {string} filePath
 */
function peekRecordHeader(filePath) {
  const gz = readFileSync(filePath);
  if (gz.length > MAX_REPLAY_BODY_BYTES) return null;
  const parsed = JSON.parse(gunzipSync(gz).toString('utf8'));
  return {
    mode: parsed?.mode || null,
    difficulty: parsed?.difficulty || null,
    seed: Number.isFinite(parsed?.seed) ? parsed.seed : null,
    rounds: Array.isArray(parsed?.battles)
      ? new Set(parsed.battles.map((b) => b?.r).filter((r) => Number.isInteger(r))).size
      : 0,
    seats: Array.isArray(parsed?.seats) ? parsed.seats.length : 0,
  };
}

/**
 * List up to `MAX_RECORDS_LIST` newest local `.json.gz` records inside `recordsDir`, optionally scoped to `onlyDay`.
 * @param {string} recordsDir
 * @param {string | null} [onlyDay]
 */
function listLocalRecords(recordsDir, onlyDay = null) {
  if (!recordsDir || !existsSync(recordsDir)) return [];
  let dayDirs;
  try {
    dayDirs = readdirSync(recordsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries = [];
  for (const d of dayDirs) {
    if (!d.isDirectory() || !DAY_RE.test(d.name)) continue;
    if (onlyDay && d.name !== onlyDay) continue;
    const dayPath = join(recordsDir, d.name);
    let files;
    try {
      files = readdirSync(dayPath);
    } catch {
      continue;
    }
    for (const name of files) {
      if (!RECORD_FILE_RE.test(name)) continue;
      const fullPath = join(dayPath, name);
      try {
        const st = statSync(fullPath);
        if (!st.isFile() || st.size > MAX_REPLAY_BODY_BYTES) continue;
        entries.push({
          relPath: `${d.name}/${name}`,
          day: d.name,
          name,
          fullPath,
          bytes: st.size,
          mtimeMs: st.mtimeMs || st.birthtimeMs || 0,
        });
      } catch { /* ignore stat errors */ }
    }
  }
  entries.sort((a, b) => (b.day !== a.day ? (b.day < a.day ? -1 : 1) : b.mtimeMs - a.mtimeMs));
  const capped = entries.slice(0, MAX_RECORDS_LIST);
  return capped.map((e) => {
    let meta = {};
    try {
      meta = peekRecordHeader(e.fullPath) || {};
    } catch { /* corrupt gzip still surfaces safely */ }
    return {
      relPath: e.relPath,
      day: e.day,
      name: e.name,
      bytes: e.bytes,
      mode: meta.mode ?? null,
      difficulty: meta.difficulty ?? null,
      seed: meta.seed ?? null,
      rounds: meta.rounds ?? 0,
      seats: meta.seats ?? 0,
    };
  });
}

function normalizeBaseUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Server URL must start with http:// or https://');
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

function slugServerId(label, baseUrl) {
  const raw = String(label || baseUrl || 'server').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return SERVER_ID_RE.test(raw) ? raw : `srv-${Date.now().toString(36).slice(-6)}`;
}

function extractAdminCookie(headers) {
  const rawList = typeof headers?.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers?.get?.('set-cookie') ? [headers.get('set-cookie')] : []);
  for (const line of rawList) {
    const m = /(?:^|,\s*)sp_admin=([^;,\s]+)/.exec(String(line || ''));
    if (m && m[1]) return `sp_admin=${m[1]}`;
  }
  return null;
}

function pruneCacheDir(cacheRoot, maxBytes = MAX_REMOTE_CACHE_BYTES) {
  if (!cacheRoot || !existsSync(cacheRoot)) return;
  const files = [];
  let total = 0;
  try {
    for (const srvDir of readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!srvDir.isDirectory() || !SERVER_ID_RE.test(srvDir.name)) continue;
      const srvPath = join(cacheRoot, srvDir.name);
      for (const dayDir of readdirSync(srvPath, { withFileTypes: true })) {
        if (!dayDir.isDirectory() || !DAY_RE.test(dayDir.name)) continue;
        const dayPath = join(srvPath, dayDir.name);
        for (const name of readdirSync(dayPath)) {
          if (!RECORD_FILE_RE.test(name)) continue;
          const file = join(dayPath, name);
          try {
            const st = statSync(file);
            if (!st.isFile()) continue;
            total += st.size;
            files.push({ file, day: dayDir.name, bytes: st.size, mtimeMs: st.mtimeMs || 0 });
          } catch { /* ignore */ }
        }
      }
    }
  } catch { return; }
  if (total <= maxBytes) return;
  files.sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.mtimeMs - b.mtimeMs));
  for (const f of files) {
    if (total <= maxBytes) break;
    try { rmSync(f.file, { force: true }); total -= f.bytes; } catch { /* ignore */ }
  }
}

/**
 * Build the dev-only /dev/replay-record, /dev/replay-records, /dev/remote-servers, /dev/remote-records,
 * and /dev/loadout.json handler, matching createStudio / createAdmin semantics.
 * @param {{ trustProxy?: 'auto' | boolean, data?: object | null, log?: object | null, env?: object, root?: string, recordsDir?: string, loadoutFile?: string, remotesFile?: string, remoteCacheDir?: string, fetchImpl?: typeof fetch }} [opts]
 */
export function createDevReplayHandler({
  trustProxy = 'auto',
  data = null,
  log = null,
  env = process.env,
  root = REPO_ROOT,
  recordsDir = join(root, 'logs', 'records'),
  loadoutFile = join(root, '.cache', 'sandbox-loadout.json'),
  remotesFile = join(root, '.cache', 'sandbox-remotes.json'),
  remoteCacheDir = join(root, '.cache', 'remote-records'),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!devReplayEnabled(env, root)) return null;
  let replayModP = null;
  const loadReplayMod = () => (replayModP ??= import('../../tools/replay-record.mjs'));
  const sessionCookies = new Map();

  function loadRemotes() {
    const out = [];
    const byId = new Map();
    const pushEntry = (e) => {
      if (!e || typeof e !== 'object' || out.length >= MAX_REMOTE_SERVERS) return;
      try {
        const id = SERVER_ID_RE.test(String(e.id || '')) ? String(e.id) : slugServerId(e.label, e.baseUrl);
        const baseUrl = normalizeBaseUrl(e.baseUrl);
        const label = String(e.label || id).trim().slice(0, 48) || id;
        const adminName = String(e.adminName || '').trim().slice(0, 48);
        const adminToken = String(e.adminToken || '').trim();
        if (!adminName || !adminToken) return;
        const rec = { id, label, baseUrl, adminName, adminToken };
        if (byId.has(id)) out[byId.get(id)] = rec;
        else { byId.set(id, out.length); out.push(rec); }
      } catch { /* skip invalid entry */ }
    };
    if (env.SP_SANDBOX_REMOTES) {
      try {
        const parsed = JSON.parse(env.SP_SANDBOX_REMOTES);
        if (Array.isArray(parsed)) parsed.forEach(pushEntry);
      } catch { /* ignore invalid env json */ }
    }
    if (existsSync(remotesFile)) {
      try {
        const st = statSync(remotesFile);
        if (st.isFile() && st.size <= MAX_REMOTE_CONFIG_BYTES) {
          const parsed = JSON.parse(readFileSync(remotesFile, 'utf8'));
          if (Array.isArray(parsed?.servers)) parsed.servers.forEach(pushEntry);
        }
      } catch { /* ignore unreadable remotes file */ }
    }
    return out;
  }

  function saveRemotes(list) {
    mkdirSync(dirname(remotesFile), { recursive: true });
    writeFileSync(remotesFile, JSON.stringify({ servers: list }, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  function redactServers(list) {
    return list.map(({ id, label, baseUrl, adminName, adminToken }) => ({
      id,
      label,
      baseUrl,
      adminName,
      hasToken: !!adminToken,
    }));
  }

  async function remoteLogin(srv) {
    const resp = await fetchImpl(`${srv.baseUrl}/admin/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: srv.adminName, token: srv.adminToken }),
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      let msg = `Admin login failed on "${srv.label}" (HTTP ${resp.status})`;
      try { const j = await resp.json(); if (j?.error) msg = `${srv.label}: ${j.error}`; } catch { /* ignore */ }
      const err = new Error(msg);
      err.status = resp.status === 401 || resp.status === 403 ? 401 : 502;
      throw err;
    }
    const cookie = extractAdminCookie(resp.headers);
    if (!cookie) {
      const err = new Error(`Remote server "${srv.label}" did not set an admin session cookie`);
      err.status = 502;
      throw err;
    }
    sessionCookies.set(srv.id, cookie);
    return cookie;
  }

  async function remoteFetch(srv, pathAndQuery) {
    let cookie = sessionCookies.get(srv.id) || await remoteLogin(srv);
    let resp = await fetchImpl(`${srv.baseUrl}${pathAndQuery}`, {
      method: 'GET',
      headers: { Cookie: cookie },
      signal: AbortSignal.timeout(25000),
    });
    if (resp.status === 401) {
      sessionCookies.delete(srv.id);
      cookie = await remoteLogin(srv);
      resp = await fetchImpl(`${srv.baseUrl}${pathAndQuery}`, {
        method: 'GET',
        headers: { Cookie: cookie },
        signal: AbortSignal.timeout(25000),
      });
    }
    return resp;
  }

  async function cacheRemoteDayZip(srv, day, dayBytes = 0) {
    if (!DAY_RE.test(String(day || ''))) {
      const err = new Error('Invalid remote day filter');
      err.status = 400;
      throw err;
    }
    if (dayBytes > MAX_REMOTE_ZIP_BYTES) {
      const err = new Error(`Day ${day} is ${Math.round(dayBytes / 1048576)} MB, over the ${Math.round(MAX_REMOTE_ZIP_BYTES / 1048576)} MB sandbox pull cap`);
      err.status = 413;
      throw err;
    }
    const resp = await remoteFetch(srv, `/admin/api/download?days=${encodeURIComponent(day)}`);
    if (!resp.ok) {
      const err = new Error(`Remote ZIP download failed on "${srv.label}" (HTTP ${resp.status})`);
      err.status = resp.status === 404 ? 404 : 502;
      throw err;
    }
    const zipBuf = Buffer.from(await resp.arrayBuffer());
    if (zipBuf.length > MAX_REMOTE_ZIP_BYTES) {
      const err = new Error(`Downloaded day ZIP exceeds ${Math.round(MAX_REMOTE_ZIP_BYTES / 1048576)} MB cap`);
      err.status = 413;
      throw err;
    }
    const srvCache = join(remoteCacheDir, srv.id);
    const entries = unzipFiles(zipBuf);
    for (const ent of entries) {
      const dest = resolveSafeRecordPath(srvCache, ent.name);
      if (!dest || ent.data.length > MAX_REPLAY_BODY_BYTES) continue;
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, ent.data);
    }
    pruneCacheDir(remoteCacheDir);
    return srvCache;
  }

  async function handleRemoteServers(req, res) {
    if (req.method === 'GET') {
      sendJson(req, res, 200, { ok: true, servers: redactServers(loadRemotes()) });
      return;
    }
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req, MAX_REMOTE_CONFIG_BYTES);
        const action = body?.action === 'delete' ? 'delete' : 'save';
        const current = loadRemotes();
        if (action === 'delete') {
          const targetId = String(body.id || body.server?.id || '').trim();
          const next = current.filter((s) => s.id !== targetId);
          sessionCookies.delete(targetId);
          saveRemotes(next);
          sendJson(req, res, 200, { ok: true, servers: redactServers(next) });
          return;
        }
        const s = body?.server && typeof body.server === 'object' ? body.server : body;
        const baseUrl = normalizeBaseUrl(s.baseUrl);
        const label = String(s.label || '').trim().slice(0, 48);
        const adminName = String(s.adminName || '').trim().slice(0, 48);
        if (!label || !adminName) {
          sendJson(req, res, 400, { ok: false, error: 'Label and Admin Name are required' });
          return;
        }
        const id = SERVER_ID_RE.test(String(s.id || '')) ? String(s.id) : slugServerId(label, baseUrl);
        const existing = current.find((x) => x.id === id) || null;
        const adminToken = String(s.adminToken || '').trim() || existing?.adminToken || '';
        if (!adminToken) {
          sendJson(req, res, 400, { ok: false, error: 'Admin Token is required for a new server' });
          return;
        }
        const entry = { id, label, baseUrl, adminName, adminToken };
        const next = existing
          ? current.map((x) => (x.id === id ? entry : x))
          : (current.length < MAX_REMOTE_SERVERS ? [...current, entry] : null);
        if (!next) {
          sendJson(req, res, 400, { ok: false, error: `Maximum ${MAX_REMOTE_SERVERS} saved servers reached` });
          return;
        }
        sessionCookies.delete(id);
        saveRemotes(next);
        sendJson(req, res, 200, { ok: true, serverId: id, servers: redactServers(next) });
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 400;
        sendJson(req, res, status, { ok: false, error: err?.message || 'Failed to save remote server' });
      }
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    sendJson(req, res, 405, { ok: false, error: 'Method not allowed' });
  }

  async function handleRemoteRecords(req, res, query) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(req, res, 405, { ok: false, error: 'Method not allowed; use GET /dev/remote-records' });
      return;
    }
    try {
      const sp = new URLSearchParams(query || '');
      const serverId = String(sp.get('server') || '').trim();
      const srv = loadRemotes().find((s) => s.id === serverId);
      if (!srv) {
        sendJson(req, res, 404, { ok: false, error: 'Remote server profile not found' });
        return;
      }
      const statsResp = await remoteFetch(srv, '/admin/api/stats');
      if (!statsResp.ok) {
        sendJson(req, res, 502, { ok: false, error: `Remote stats failed on "${srv.label}" (HTTP ${statsResp.status})` });
        return;
      }
      const statsJson = await statsResp.json();
      const days = Array.isArray(statsJson?.days)
        ? [...statsJson.days].filter((d) => d && DAY_RE.test(d.day)).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
        : [];
      const reqDay = String(sp.get('day') || '').trim();
      const activeDay = DAY_RE.test(reqDay) ? reqDay : (days[0]?.day || null);
      if (!activeDay) {
        sendJson(req, res, 200, { ok: true, server: srv.id, on: !!statsJson?.on, days, activeDay: null, records: [] });
        return;
      }
      const listResp = await remoteFetch(srv, `/admin/api/records?day=${encodeURIComponent(activeDay)}&limit=${MAX_RECORDS_LIST}&peek=1`);
      if (listResp.ok) {
        const listJson = await listResp.json();
        sendJson(req, res, 200, {
          ok: true,
          server: srv.id,
          on: true,
          source: 'api',
          days,
          activeDay,
          records: Array.isArray(listJson?.records) ? listJson.records : [],
        });
        return;
      }
      if (listResp.status === 404) {
        const dayStats = days.find((d) => d.day === activeDay);
        const srvCache = await cacheRemoteDayZip(srv, activeDay, dayStats?.bytes || 0);
        const records = listLocalRecords(srvCache, activeDay);
        sendJson(req, res, 200, { ok: true, server: srv.id, on: true, source: 'zip-fallback', days, activeDay, records });
        return;
      }
      sendJson(req, res, 502, { ok: false, error: `Remote records listing failed (HTTP ${listResp.status})` });
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 502;
      sendJson(req, res, status, { ok: false, error: err?.message || 'Remote records fetch failed' });
    }
  }

  async function handleLoadout(req, res) {
    if (req.method === 'GET') {
      if (!existsSync(loadoutFile)) {
        sendJson(req, res, 200, { ok: true, missing: true, payload: null });
        return;
      }
      try {
        const st = statSync(loadoutFile);
        if (!st.isFile() || st.size > MAX_LOADOUT_BODY_BYTES) {
          sendJson(req, res, 413, { ok: false, error: 'Saved loadout file exceeds size cap' });
          return;
        }
        const payload = JSON.parse(readFileSync(loadoutFile, 'utf8'));
        sendJson(req, res, 200, { ok: true, payload });
      } catch (err) {
        sendJson(req, res, 500, { ok: false, error: err?.message || 'Failed to read saved loadout' });
      }
      return;
    }
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req, MAX_LOADOUT_BODY_BYTES);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(req, res, 400, { ok: false, error: 'Loadout payload must be a JSON object' });
          return;
        }
        mkdirSync(dirname(loadoutFile), { recursive: true });
        writeFileSync(loadoutFile, JSON.stringify(body, null, 2), 'utf8');
        sendJson(req, res, 200, { ok: true });
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 400;
        sendJson(req, res, status, { ok: false, error: err?.message || 'Failed to store loadout' });
      }
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    sendJson(req, res, 405, { ok: false, error: 'Method not allowed; use GET or POST /dev/loadout.json' });
  }

  return {
    handles(pathname) {
      return pathname === DEV_REPLAY_PATH
        || pathname === DEV_RECORDS_PATH
        || pathname === DEV_LOADOUT_PATH
        || pathname === DEV_REMOTE_SERVERS_PATH
        || pathname === DEV_REMOTE_RECORDS_PATH;
    },
    async handle(req, res, pathname = DEV_REPLAY_PATH, query = '') {
      const addr = clientAddress(req, trustProxy);
      if (!addr || !isLocalIp(addr.ip)) {
        sendJson(req, res, 403, { ok: false, error: 'Dev replay endpoint is restricted to localhost' });
        return;
      }
      const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (fetchSite && !ALLOWED_FETCH_SITES.has(fetchSite)) {
        sendJson(req, res, 403, { ok: false, error: 'Cross-site requests are not allowed' });
        return;
      }
      if (pathname === DEV_LOADOUT_PATH) {
        await handleLoadout(req, res);
        return;
      }
      if (pathname === DEV_REMOTE_SERVERS_PATH) {
        await handleRemoteServers(req, res);
        return;
      }
      if (pathname === DEV_REMOTE_RECORDS_PATH) {
        await handleRemoteRecords(req, res, query);
        return;
      }
      if (pathname === DEV_RECORDS_PATH) {
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET');
          sendJson(req, res, 405, { ok: false, error: 'Method not allowed; use GET /dev/replay-records' });
          return;
        }
        sendJson(req, res, 200, { ok: true, records: listLocalRecords(recordsDir) });
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendJson(req, res, 405, { ok: false, error: 'Method not allowed; use POST /dev/replay-record' });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_REPLAY_BODY_BYTES);
        const mod = await loadReplayMod();
        let rawInput;
        if (typeof body.remoteServer === 'string' && typeof body.recordPath === 'string') {
          const srv = loadRemotes().find((s) => s.id === body.remoteServer.trim());
          if (!srv) {
            const err = new Error('Remote server profile not found');
            err.status = 404;
            throw err;
          }
          const srvCache = join(remoteCacheDir, srv.id);
          const safeCacheFile = resolveSafeRecordPath(srvCache, body.recordPath);
          if (!safeCacheFile) {
            const err = new Error('Invalid record path');
            err.status = 400;
            throw err;
          }
          let buf;
          if (existsSync(safeCacheFile)) {
            buf = readFileSync(safeCacheFile);
          } else {
            const recResp = await remoteFetch(srv, `/admin/api/record?path=${encodeURIComponent(body.recordPath.trim())}`);
            if (recResp.ok) {
              buf = Buffer.from(await recResp.arrayBuffer());
              mkdirSync(dirname(safeCacheFile), { recursive: true });
              writeFileSync(safeCacheFile, buf);
              pruneCacheDir(remoteCacheDir);
            } else if (recResp.status === 404) {
              const day = body.recordPath.trim().split('/')[0];
              await cacheRemoteDayZip(srv, day);
              if (!existsSync(safeCacheFile)) {
                const err = new Error('Record file not found on remote server');
                err.status = 404;
                throw err;
              }
              buf = readFileSync(safeCacheFile);
            } else {
              const err = new Error(`Failed to fetch remote record (HTTP ${recResp.status})`);
              err.status = 502;
              throw err;
            }
          }
          rawInput = { contentBase64: buf.toString('base64'), gzip: true };
        } else if (typeof body.recordPath === 'string') {
          const safeFile = resolveSafeRecordPath(recordsDir, body.recordPath);
          if (!safeFile || !existsSync(safeFile)) {
            const err = new Error('Record file not found');
            err.status = safeFile ? 404 : 400;
            throw err;
          }
          const buf = readFileSync(safeFile);
          rawInput = { contentBase64: buf.toString('base64'), gzip: true };
        } else {
          rawInput = body.record !== undefined ? body.record
            : body.contentBase64 !== undefined ? { contentBase64: body.contentBase64, gzip: !!body.gzip }
              : body.content !== undefined ? { content: body.content }
                : body;
        }
        const rec = mod.parseRecordPayload(rawInput, { maxBytes: MAX_REPLAY_BODY_BYTES });
        const action = body.action === 'inspect' ? 'inspect' : 'extract';
        if (action === 'inspect') {
          sendJson(req, res, 200, { ok: true, summary: mod.inspectRecord(rec) });
          return;
        }
        const extracted = mod.extractRecordBattle(rec, {
          round: body.round ?? null,
          field: body.field ?? null,
          seat: body.seat ?? null,
          simulateSiblings: body.simulateSiblings !== false,
          data,
        });
        sendJson(req, res, 200, extracted);
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : (err instanceof TypeError || err instanceof SyntaxError || err instanceof RangeError ? 400 : 500);
        if (status >= 500) log?.warn?.('[dev-replay] failed', err);
        sendJson(req, res, status, { ok: false, error: err?.message || 'Replay extraction failed' });
      }
    },
  };
}
