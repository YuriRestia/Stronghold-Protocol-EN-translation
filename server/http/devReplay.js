// server/http/devReplay.js — (dev-only) local HTTP endpoint (/dev/replay-record) backed by tools/replay-record.mjs.
//
// Strictly off in production (NODE_ENV=production, SP_GEN, or packaged release marker), restricted to localhost IPs and
// same-origin fetches, with a capped JSON body size. Lazy-loads tools/replay-record.mjs only on a dev request so
// production startup, memory, CPU, and bandwidth cost stay zero.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { LLM_RELEASE_MARKER } from '../match/llmRelease.js';
import { clientAddress, isLocalIp } from '../net.js';
import { sendJson } from './common.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEV_REPLAY_PATH = '/dev/replay-record';
export const DEV_RECORDS_PATH = '/dev/replay-records';
export const DEV_LOADOUT_PATH = '/dev/loadout.json';
export const MAX_REPLAY_BODY_BYTES = 32 * 1024 * 1024;
export const MAX_LOADOUT_BODY_BYTES = 512 * 1024;
export const MAX_RECORDS_LIST = 50;
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'same-site', 'none']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_FILE_RE = /^[0-9a-f]{12}\.json\.gz$/;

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
 * List up to `MAX_RECORDS_LIST` newest local `.json.gz` records inside `recordsDir`.
 * @param {string} recordsDir
 */
function listLocalRecords(recordsDir) {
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

/**
 * Build the dev-only /dev/replay-record, /dev/replay-records, and /dev/loadout.json handler,
 * matching createStudio / createAdmin semantics.
 * @param {{ trustProxy?: 'auto' | boolean, data?: object | null, log?: object | null, env?: object, root?: string, recordsDir?: string, loadoutFile?: string }} [opts]
 */
export function createDevReplayHandler({
  trustProxy = 'auto',
  data = null,
  log = null,
  env = process.env,
  root = REPO_ROOT,
  recordsDir = join(root, 'logs', 'records'),
  loadoutFile = join(root, '.cache', 'sandbox-loadout.json'),
} = {}) {
  if (!devReplayEnabled(env, root)) return null;
  let replayModP = null;
  const loadReplayMod = () => (replayModP ??= import('../../tools/replay-record.mjs'));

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
      return pathname === DEV_REPLAY_PATH || pathname === DEV_RECORDS_PATH || pathname === DEV_LOADOUT_PATH;
    },
    async handle(req, res, pathname = DEV_REPLAY_PATH) {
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
        if (typeof body.recordPath === 'string') {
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
