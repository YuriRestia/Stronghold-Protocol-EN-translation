// server/admin/index.js — (fork, GitHub #249) the admin dashboard: download match records from the web UI without
// ssh-ing into the server, see a per-day disk-usage chart, and delete exactly what was just downloaded.
//
//   GET  /admin/                    the page (public/admin/, only when the dashboard is on)
//   GET  /admin/<asset>             its own css/js
//   POST /admin/api/login           { name, token } -> a session cookie (server/admin/auth.js)
//   POST /admin/api/logout
//   GET  /admin/api/me              { name } of the current session (else 401)
//   GET  /admin/api/stats           per-day { day, files, bytes } (server/records.js statsByDay) -- the chart's data
//   GET  /admin/api/download?days=  a zip of the named days ('all', or a comma list of YYYY-MM-DD) -- streamed
//                                    (server/admin/zip.js: store only, since every record is already gzipped; one
//                                    file read into memory at a time, written to the response as it goes, never the
//                                    whole archive at once) and refused outright past DOWNLOAD_MAX_BYTES as a
//                                    sanity cap on how long a single download runs
//   POST /admin/api/delete          { downloadId } -> deletes exactly the files that download covered, and only for
//                                    the session that made it (server/admin/auth.js createDownload/download)
//
// On: SP_ADMIN_TOKENS (server/admin/auth.js) names at least one admin, AND SP_ADMIN is not 'off' -- the operator's
// own kill switch independent of the tokens ("turn it off from the command line, not from within the panel",
// GitHub #249), so a server owner unsure the feature is ready for production can flip it off without losing the
// tokens they already generated. Either one missing -> the whole /admin/ answers the 404 of a page that does not
// exist, same as the plugin studio when SP_STUDIO=off (server/studio/gate.js) -- public/admin/ is also kept out of
// the static file mount unconditionally (server/admin/paths.js isAdminPath, mirrors isStudioPath), so a disabled
// dashboard's own page/js/css are never served as plain static files either. No secret-URL "obscurity": a URL shows
// up in a screen recording's address bar regardless, so the real gate is the login, not the path.
//
// Transport: every /admin/ request must be HTTPS (a trusted X-Forwarded-Proto, honoured only from the peers
// net.js's trustProxy would also trust) or from a client net.js's clientAddress calls local/private -- a login
// token, and the session cookie it sets, are refused a path to leak in the clear over the open internet. This reuses
// clientAddress's single-header read, not the plugin studio's every-hop gate.js check: a raw TCP tunnel on this
// machine (frp tcp, ssh -R …) still arrives as loopback and passes as "local" over plain HTTP, same as it would for
// any other route (DEPLOY.md/.en.md say so). The cookie itself is HttpOnly; SameSite=Strict; Path=/admin (Secure
// too, whenever the request actually was HTTPS). SameSite=Strict already blocks the cookie on a cross-*site*
// request, but a different origin on the same site (another subdomain, or http vs https) still counts as the same
// site -- so the state-changing routes (delete; logout, cheaply) also check the request is same-origin and JSON
// (isSameOrigin: mirrors server/studio/gate.js isStudioChange's Sec-Fetch-Site / Origin check), which a plain
// cross-site <form> POST can never satisfy (it cannot set a JSON content type without a CORS preflight we never
// answer). Login needs no ambient cookie to begin with, so cross-site POSTs to it can forge nothing but failed
// attempts against someone else's throttle; it is checked anyway, for consistency's sake.
//
// Login throttling, session TTL and the scoped-download bookkeeping all live in server/admin/auth.js. Every login,
// download and delete is logged with the admin's name (GitHub #249's audit-trail ask).

import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { sendError, sendJson } from '../http/common.js';
import { serveFile, CompressCache } from '../http/files.js';
import { streamZip, ZIP_MAX_ENTRIES } from './zip.js';
import { clientAddress, isLocalIp, normalizeIp } from '../net.js';
import { adminTokensFrom, whoIs, createAdminState, SESSION_TTL_MS } from './auth.js';
import { ADMIN_URL, ADMIN_API, isAdminPath } from './paths.js';

const gunzipAsync = promisify(zlib.gunzip);

export { ADMIN_URL, ADMIN_API, isAdminPath };
const COOKIE = 'sp_admin';
const COOKIE_PATH = '/admin';
/** A single download past this many bytes is refused outright: a sanity cap on how long one download runs, now that
 * streaming (see the header) means memory is no longer the concern maxBytes alone would have been. */
export const DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024;
/** Classic ZIP EOCD holds entry counts in 16 bits (65,535): refuse more files up front rather than crash mid-stream. */
export const DOWNLOAD_MAX_FILES = ZIP_MAX_ENTRIES;

const noopLog = { info() {}, warn() {}, error() {} };

/** SP_ADMIN: 'off' (0/false/no too) turns the dashboard off regardless of SP_ADMIN_TOKENS -- the operator's own kill switch. */
export function adminMode(env = process.env) {
  return /^(0|off|false|no)$/i.test(String(env.SP_ADMIN ?? '').trim()) ? 'off' : 'on';
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_FILE_RE = /^[0-9a-f]{12}\.json\.gz$/;
const RECORDS_LIST_MAX = 100;
const RECORDS_PEEK_MAX_BYTES = 4 * 1024 * 1024;
const RECORD_GET_MAX_BYTES = 32 * 1024 * 1024;
/** Strip ASCII control characters (including CR/LF) from untrusted text before writing it to the audit log. */
const safeLogText = (s, max = 40) => [...String(s).slice(0, max)].map((c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? '?' : c)).join('');

function queryParam(query, key) {
  const m = new RegExp(`(?:^|&)${key}=([^&]*)`).exec(query || '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]).trim(); } catch { return ''; }
}

function dayFilterFromQuery(query) {
  const raw = queryParam(query, 'day');
  if (raw == null || raw === '' || raw === 'all') return 'all';
  return DAY_RE.test(raw) ? [raw] : null;
}

function limitFromQuery(query, def = 50) {
  const raw = queryParam(query, 'limit');
  if (raw == null || raw === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1, Math.min(RECORDS_LIST_MAX, Math.trunc(n))) : def;
}

function singleRecordPath(query) {
  const raw = queryParam(query, 'path');
  if (!raw) return null;
  const parts = raw.replace(/\\/g, '/').split('/');
  if (parts.length !== 2) return null;
  const [day, name] = parts;
  if (!DAY_RE.test(day) || !RECORD_FILE_RE.test(name)) return null;
  return { day, name, relPath: `${day}/${name}` };
}

/** A request's day list from `?days=...`: `'all'` when omitted or `'all'`, up to 400 YYYY-MM-DD strings, or `null` when
 * explicitly empty or malformed (never silently fall back to `'all'` on `?days=` — an empty client selection must not
 * download and subsequently delete every record on the server). */
function daysFromQuery(query) {
  const m = /(?:^|&)days=([^&]*)/.exec(query || '');
  if (!m) return 'all';
  let v;
  try { v = decodeURIComponent(m[1]).trim(); } catch { return null; }
  if (!v) return null;
  if (v === 'all') return 'all';
  const days = v.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 400);
  if (!days.length || !days.every((d) => DAY_RE.test(d))) return null;
  return days;
}

function parseCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    const k = (i < 0 ? part : part.slice(0, i)).trim();
    if (k === name) {
      try { return decodeURIComponent((i < 0 ? '' : part.slice(i + 1)).trim()); } catch { return null; }
    }
  }
  return null;
}

/** Is this request's own transport HTTPS? Honours X-Forwarded-Proto only from the peers net.js's clientAddress would. */
function isHttps(req, trustProxy) {
  if (req.socket?.encrypted) return true;
  const peer = normalizeIp(req?.socket?.remoteAddress);
  const local = !peer || isLocalIp(peer);
  if (!(trustProxy === true || (trustProxy !== false && local))) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

/** HTTPS, or a client this server already treats as local/private (net.js clientAddress, the same trustProxy rule). */
function transportAllowed(req, trustProxy) {
  return isHttps(req, trustProxy) || isLocalIp(clientAddress(req, trustProxy).ip);
}

/** Is a state-changing request this page's own (mirrors server/studio/gate.js isStudioChange, minus its key check)? */
function isSameOrigin(req, trustProxy) {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  const origin = req.headers.origin;
  if (origin === undefined) return true; // no Origin header: not a browser cross-site request
  try {
    const u = new URL(String(origin));
    const wantProto = isHttps(req, trustProxy) ? 'https:' : 'http:';
    return u.protocol === wantProto && u.host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch { return false; }
}
/** A JSON POST body is the one shape a cross-site <form> can never send without a CORS preflight we never answer. */
const isJsonContentType = (req) => /^application\/json(?:;|$)/i.test(String(req.headers['content-type'] || '').trim());

/** A small JSON request body, at most `limit` bytes. Resolves `{ over: true }` if the body exceeds `limit` (never
 * parses a truncated prefix as if it were the whole body). */
function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let n = 0;
    let over = false;
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) {
        if (!over) { over = true; chunks.length = 0; req.resume(); finish({ over: true, buf: Buffer.alloc(0) }); }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => finish({ over, buf: over ? Buffer.alloc(0) : Buffer.concat(chunks) }));
    req.on('error', () => finish({ over: false, buf: Buffer.alloc(0) }));
  });
}
async function readJson(req, limit = 4096) {
  const { over, buf } = await readBody(req, limit);
  if (over) return { over: true, body: null };
  try { const v = JSON.parse(buf.toString('utf8') || '{}'); return { over: false, body: v && typeof v === 'object' ? v : {} }; }
  catch { return { over: false, body: {} }; }
}

/**
 * The admin dashboard of one server (see the header).
 * @param {{ lobby: { records?: import('../records.js').RecordStore | null }, log?: object, trustProxy?: 'auto' | boolean,
 *   publicDir: string, tokensEnv?: string, adminEnv?: string, now?: () => number }} opts
 */
export function createAdmin({ lobby, log = noopLog, trustProxy = 'auto', publicDir, tokensEnv = process.env.SP_ADMIN_TOKENS, adminEnv = process.env.SP_ADMIN, now = Date.now }) {
  const pageDir = path.join(path.resolve(publicDir), 'admin');
  const compress = new CompressCache();
  let tokens = null;
  if (adminMode({ SP_ADMIN: adminEnv }) !== 'off') {
    try { tokens = adminTokensFrom(tokensEnv); } catch (e) { log.error?.(`[admin] ${e.message} — the admin dashboard stays off`); }
  }
  const state = createAdminState(now);

  const handles = (rawPath) => !!tokens && isAdminPath(rawPath);

  /** The session a request's cookie names, else null. */
  function sessionOf(req) {
    const id = parseCookie(req, COOKIE);
    const s = id ? state.session(id) : null;
    return s ? { id, name: s.name } : null;
  }
  function setSessionCookie(res, req, id) {
    const secure = isHttps(req, trustProxy) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`);
  }
  function clearSessionCookie(res, req) {
    const secure = isHttps(req, trustProxy) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=0${secure}`);
  }

  async function login(req, res) {
    const { ip, key } = clientAddress(req, trustProxy);
    const throttleKey = key ?? ip;
    if (state.throttled(throttleKey)) { sendJson(req, res, 429, { error: 'too many failed logins — wait a few minutes' }); return; }
    const { over, body } = await readJson(req);
    if (over) { sendJson(req, res, 413, { error: 'request body too large' }); return; }
    const name = whoIs(tokens, body.name, body.token);
    if (!name) {
      state.recordFail(throttleKey);
      log.warn?.(`[admin] login failed from ${ip}${typeof body.name === 'string' ? ` (as ${safeLogText(body.name)})` : ''}`);
      sendJson(req, res, 401, { error: 'wrong name or token' });
      return;
    }
    const prev = sessionOf(req);
    if (prev) state.destroySession(prev.id);
    state.clearFails(throttleKey);
    setSessionCookie(res, req, state.createSession(name));
    log.info?.(`[admin] ${name}: logged in from ${ip}`);
    sendJson(req, res, 200, { name });
  }

  function logout(req, res) {
    const s = sessionOf(req);
    if (s) { state.destroySession(s.id); log.info?.(`[admin] ${s.name}: logged out`); }
    clearSessionCookie(res, req);
    sendJson(req, res, 200, { ok: true });
  }

  async function stats(req, res) {
    const records = lobby.records;
    sendJson(req, res, 200, { on: !!records, days: records ? await records.statsByDay() : [] });
  }

  /** List up to `RECORDS_LIST_MAX` newest stored match records, optionally peeking compressed headers. */
  async function listRecords(req, res, query) {
    const records = lobby.records;
    if (!records) { sendJson(req, res, 200, { ok: true, on: false, records: [] }); return; }
    const days = dayFilterFromQuery(query);
    if (!days) { sendJson(req, res, 400, { error: 'invalid day parameter' }); return; }
    const limit = limitFromQuery(query, 50);
    const peek = queryParam(query, 'peek') === '1';
    const entries = await records.filesForDays(days);
    entries.sort((a, b) => (b.day !== a.day ? (b.day < a.day ? -1 : 1) : b.ageMs - a.ageMs));
    const sliced = entries.slice(0, limit);
    const out = [];
    for (const e of sliced) {
      const name = path.basename(e.file);
      const row = { relPath: `${e.day}/${name}`, day: e.day, name, bytes: e.bytes };
      if (peek && e.bytes <= RECORDS_PEEK_MAX_BYTES) {
        try {
          const gz = await fsp.readFile(e.file);
          const parsed = JSON.parse((await gunzipAsync(gz)).toString('utf8'));
          row.mode = parsed?.mode ?? null;
          row.difficulty = parsed?.difficulty ?? null;
          row.seed = Number.isFinite(parsed?.seed) ? parsed.seed : null;
          row.rounds = Array.isArray(parsed?.battles)
            ? new Set(parsed.battles.map((b) => b?.r).filter((r) => Number.isInteger(r))).size
            : 0;
          row.seats = Array.isArray(parsed?.seats) ? parsed.seats.length : 0;
        } catch { /* ignore unreadable/corrupt peek */ }
      }
      out.push(row);
    }
    sendJson(req, res, 200, { ok: true, on: true, records: out });
  }

  /** Stream a single `.json.gz` match record inside a validated `YYYY-MM-DD/12hex.json.gz` path. */
  async function getRecord(req, res, query, session) {
    const records = lobby.records;
    if (!records) { sendJson(req, res, 404, { error: 'SP_RECORDS is not set' }); return; }
    const target = singleRecordPath(query);
    if (!target) { sendJson(req, res, 400, { error: 'invalid record path' }); return; }
    const entries = await records.filesForDays([target.day]);
    const match = entries.find((e) => path.basename(e.file) === target.name);
    if (!match) { sendJson(req, res, 404, { error: 'record not found' }); return; }
    let buf;
    try {
      buf = await fsp.readFile(match.file);
    } catch {
      sendJson(req, res, 404, { error: 'record not found' });
      return;
    }
    if (buf.length > RECORD_GET_MAX_BYTES) {
      sendJson(req, res, 413, { error: 'record exceeds single-fetch size limit' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Cache-Control': 'no-store',
      'Content-Length': buf.length,
    });
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(buf);
    log.info?.(`[admin] ${session.name}: fetched record ${target.relPath}`);
  }

  async function download(req, res, query, session) {
    const records = lobby.records;
    if (!records) { sendJson(req, res, 404, { error: 'SP_RECORDS is not set — there is nothing to download' }); return; }
    const days = daysFromQuery(query);
    if (!days) { sendJson(req, res, 400, { error: 'invalid days parameter' }); return; }
    let entries = await records.filesForDays(days);
    const onlyChallenges = queryParam(query, 'only') === 'challenges';
    if (onlyChallenges) {
      const filtered = [];
      for (const e of entries) {
        try {
          const gz = await fsp.readFile(e.file);
          const parsed = JSON.parse((await gunzipAsync(gz)).toString('utf8'));
          if (parsed?.customChallenge) filtered.push(e);
        } catch { /* ignore unreadable record */ }
      }
      entries = filtered;
    }
    if (entries.length > DOWNLOAD_MAX_FILES) {
      sendJson(req, res, 413, { error: `that is ${entries.length} records, over this dashboard's ${DOWNLOAD_MAX_FILES} files limit per download — pick fewer days` });
      return;
    }
    const bytes = entries.reduce((n, e) => n + e.bytes, 0);
    if (bytes > DOWNLOAD_MAX_BYTES) {
      sendJson(req, res, 413, { error: `that is ${Math.round(bytes / 1048576)} MB, over this dashboard's ${Math.round(DOWNLOAD_MAX_BYTES / 1048576)} MB limit per download — pick fewer days` });
      return;
    }
    if (!entries.length) { sendJson(req, res, 404, { error: onlyChallenges ? 'no custom challenge records for that range' : 'no records for that range' }); return; }
    const labelBase = days === 'all' ? 'all-time' : days.length === 1 ? days[0] : `${days.length}-days`;
    const label = onlyChallenges ? `challenges-${labelBase}` : labelBase;
    if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store' }); res.end(); return; }
    const downloadId = state.createDownload(session.id, entries.map((e) => e.file));
    res.writeHead(200, {
      'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="records-${label}.zip"`, 'X-SP-Download-Id': downloadId,
    });
    const completed = await streamZip(res, entries.map((e) => ({ name: `${e.day}/${path.basename(e.file)}`, file: e.file })));
    if (!completed) {
      state.destroyDownload(downloadId);
      log.warn?.(`[admin] ${session.name}: download aborted mid-stream (${label})`);
      return;
    }
    log.info?.(`[admin] ${session.name}: downloaded ${entries.length} record(s), ${label} (${Math.round(bytes / 1048576)} MB)`);
  }

  async function del(req, res, session) {
    const { over, body } = await readJson(req);
    if (over) { sendJson(req, res, 413, { error: 'request body too large' }); return; }
    const d = typeof body.downloadId === 'string' ? state.download(body.downloadId, session.id) : null;
    if (!d) { sendJson(req, res, 404, { error: 'unknown or expired download' }); return; }
    // Destroyed before the async delete, not after: otherwise two concurrent requests for the same downloadId both
    // pass the lookup above and both call deleteFiles, double-counting the same files as "deleted" in the audit log.
    state.destroyDownload(body.downloadId);
    const records = lobby.records;
    const result = records ? await records.deleteFiles(d.files) : { deleted: 0, failed: d.files };
    log.info?.(`[admin] ${session.name}: deleted ${result.deleted} downloaded record(s)${result.failed.length ? ` (${result.failed.length} failed)` : ''}`);
    sendJson(req, res, 200, result);
  }

  /** Serve a file of the page (public/admin/): plain asset types only, no traversal (mirrors the studio's own servePage). */
  async function servePage(req, res, rel, query) {
    const segments = rel.split('/').filter(Boolean);
    if (!segments.length) segments.push('index.html');
    const last = segments[segments.length - 1];
    if (segments.some((s) => s === '..' || s === '.' || s.startsWith('.')) || !/\.(?:html|js|css)$/i.test(last)) return false;
    const abs = path.join(pageDir, ...segments);
    if (!abs.startsWith(pageDir + path.sep)) return false;
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) return false;
    await serveFile(req, res, abs, st, 'admin', segments, query, compress, log, { cacheControl: 'no-cache' });
    return true;
  }

  async function handle(req, res, rawPath, query) {
    try {
      if (!transportAllowed(req, trustProxy)) { sendError(req, res, 403, 'Refused: the admin dashboard needs HTTPS, or a local/private-network connection'); return; }
      if (!rawPath.startsWith(ADMIN_API)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { sendError(req, res, 405, 'Method not allowed'); return; }
        if (await servePage(req, res, rawPath.slice(ADMIN_URL.length), query)) return;
        sendError(req, res, 404, 'Not found');
        return;
      }
      const route = rawPath.slice(ADMIN_API.length);
      if (route === 'login') {
        if (req.method !== 'POST') { sendError(req, res, 405, 'Method not allowed'); return; }
        if (!isSameOrigin(req, trustProxy) || !isJsonContentType(req)) { sendError(req, res, 403, 'Refused: cross-site request'); return; }
        await login(req, res); return;
      }
      if (route === 'logout') {
        if (req.method !== 'POST') { sendError(req, res, 405, 'Method not allowed'); return; }
        if (!isSameOrigin(req, trustProxy) || !isJsonContentType(req)) { sendError(req, res, 403, 'Refused: cross-site request'); return; }
        logout(req, res); return;
      }
      const s = sessionOf(req);
      if (!s) { sendJson(req, res, 401, { error: 'not logged in' }); return; }
      if (route === 'me') {
        if (req.method !== 'GET' && req.method !== 'HEAD') { sendError(req, res, 405, 'Method not allowed'); return; }
        sendJson(req, res, 200, { name: s.name }); return;
      }
      if (route === 'stats' && (req.method === 'GET' || req.method === 'HEAD')) { await stats(req, res); return; }
      if (route === 'records' && (req.method === 'GET' || req.method === 'HEAD')) { await listRecords(req, res, query); return; }
      if (route === 'record' && (req.method === 'GET' || req.method === 'HEAD')) { await getRecord(req, res, query, s); return; }
      if (route === 'download' && (req.method === 'GET' || req.method === 'HEAD')) { await download(req, res, query, s); return; }
      if (route === 'delete' && req.method === 'POST') {
        if (!isSameOrigin(req, trustProxy) || !isJsonContentType(req)) { sendError(req, res, 403, 'Refused: cross-site request'); return; }
        await del(req, res, s); return;
      }
      sendError(req, res, 404, 'Not found');
    } catch (e) {
      log.error?.('[admin] request failed', e);
      if (!res.headersSent) sendError(req, res, 500, 'Internal error');
      else if (!res.writableEnded) res.destroy();
    }
  }

  return { handles, handle, on: !!tokens };
}
