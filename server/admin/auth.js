// server/admin/auth.js — (fork, GitHub #249) who may use the admin dashboard: SP_ADMIN_TOKENS, `name:token` pairs
// separated by commas (e.g. `fish:<random>,yuri:<random>`), set by whoever owns the server. Mirrors the plugin
// studio's key model (server/studio/key.js: a random token, timing-safe compare) but per-admin instead of one shared
// secret, since more than one person may need to log in to the same server.
//
// A token under MIN_TOKEN_LEN characters fails loud at config-read time (adminTokensFrom throws): a mistyped,
// short "token" like `fish:password123` must refuse to start the admin dashboard, not quietly accept a weak one.
//
// Sessions live in memory only (a random id, HttpOnly cookie): a server restart logs everyone out, which is fine —
// nothing about a session is meant to survive it. Failed logins are throttled per IP (not per name: a wrong name is
// itself an attempt), so a token guesser is slowed down even though the token compare itself cannot be timed to
// learn anything (sameToken: timingSafeEqual, same length check short-circuits only on a length that is public
// already — the configured names and that every token is MIN_TOKEN_LEN+ characters).

import { randomBytes, timingSafeEqual } from 'node:crypto';

/** A token under this many characters fails adminTokensFrom (a long random token is the whole point of this model). */
export const MIN_TOKEN_LEN = 20;
/** A session cookie's lifetime: a server restart logs everyone out regardless, so this just bounds an idle tab. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** A downloaded-but-not-yet-deleted file list is forgotten after this long (GitHub #249's scoped delete). */
export const DOWNLOAD_TTL_MS = 10 * 60 * 1000;
/** Failed logins from one IP in this window before it is throttled. */
export const LOGIN_MAX_FAILS = 10;
/** The window a login failure counts against (sliding by way of resetAt, not a true sliding window — close enough). */
export const LOGIN_WINDOW_MS = 10 * 60 * 1000;
/** Hard ceilings on the in-memory maps so sustained guessing or repeated downloads cannot grow RAM inside a TTL window. */
export const MAX_SESSIONS = 1000;
export const MAX_DOWNLOADS = 1000;
export const MAX_FAIL_KEYS = 10000;

/** An admin name: letters, digits, `_`, `-`, 1–40 chars (also what the audit log and the page show). */
export const NAME_RE = /^[a-zA-Z0-9_-]{1,40}$/;

/**
 * SP_ADMIN_TOKENS parsed into Map(name → token), or null when unset/blank (the admin dashboard is then entirely
 * off: GitHub #249's "turn it off from the environment, not from within the panel"). Throws on a malformed entry or
 * a token under MIN_TOKEN_LEN characters — the caller logs that and treats the dashboard as off, rather than start
 * with a broken or weak config.
 * @param {string | undefined} value
 * @returns {Map<string, string> | null}
 */
export function adminTokensFrom(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const out = new Map();
  for (const pair of v.split(',')) {
    const p = pair.trim();
    if (!p) continue;
    const i = p.indexOf(':');
    if (i < 1) throw new Error(`SP_ADMIN_TOKENS: "${p.slice(0, 40)}" is not "name:token"`);
    const name = p.slice(0, i).trim();
    const token = p.slice(i + 1).trim();
    if (!NAME_RE.test(name)) throw new Error(`SP_ADMIN_TOKENS: "${name.slice(0, 40)}" is not a valid admin name (letters, digits, _, - only)`);
    if (out.has(name)) throw new Error(`SP_ADMIN_TOKENS: "${name}" appears twice`);
    if (token.length < MIN_TOKEN_LEN) throw new Error(`SP_ADMIN_TOKENS: ${name}'s token is under ${MIN_TOKEN_LEN} characters — use a longer random one`);
    out.set(name, token);
  }
  return out.size ? out : null;
}

/** Constant-time string compare (a token against the configured one). */
function sameToken(given, token) {
  if (typeof given !== 'string' || !token) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The admin `name:token` identifies, or null when it does not match. @param {Map<string, string>} tokens */
export function whoIs(tokens, name, token) {
  if (typeof name !== 'string') return null;
  const want = tokens.get(name);
  return want && sameToken(token, want) ? name : null;
}

/**
 * In-memory sessions, login throttling and pending scoped-delete downloads for the admin dashboard (GitHub #249).
 * One instance per server; nothing here is persisted.
 * @param {() => number} [now]
 */
export function createAdminState(now = Date.now) {
  /** @type {Map<string, { name: string, expires: number }>} session id → who, until when */
  const sessions = new Map();
  /** @type {Map<string, { count: number, resetAt: number }>} client ip → recent failed logins */
  const fails = new Map();
  /** @type {Map<string, { sessionId: string, files: string[], expires: number }>} download id → its scope */
  const downloads = new Map();

  function sweepSessions() { const t = now(); for (const [id, s] of sessions) if (s.expires <= t) sessions.delete(id); }
  function sweepDownloads() { const t = now(); for (const [id, d] of downloads) if (d.expires <= t) downloads.delete(id); }
  // An unauthenticated failed login never clears itself any other way, so this map would otherwise grow forever
  // under sustained guessing (worse with IPv6, which hands an attacker endless distinct addresses) — swept on every
  // call, same as sessions/downloads above. The caller passes net.js's own per-network key (clientAddress().key),
  // not the raw address, so that key groups an IPv6 /64 the same way the connection limits already do. That key
  // comes from the same trust-proxy logic as the transport gate, so it inherits the same tradeoff: a peer the
  // server already treats as a trusted local proxy can rotate X-Forwarded-For to get a fresh key per attempt and
  // isn't actually slowed down by this. That's the existing "local peer = trusted proxy" tradeoff (see
  // server/admin/index.js's header comment and docs/DEPLOY.md), not a gap specific to this throttle.
  function sweepFails() { const t = now(); for (const [k, f] of fails) if (f.resetAt <= t) fails.delete(k); }
  function trimOldest(map, max) {
    while (map.size >= max) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  return {
    /** Is this key (net.js clientAddress().key, or the ip itself for a local/unkeyed peer) currently throttled? */
    throttled(key) {
      sweepFails();
      const f = fails.get(key);
      return !!f && f.count >= LOGIN_MAX_FAILS;
    },
    /** A login under this key failed (wrong name, wrong token, or no such name — all count the same). */
    recordFail(key) {
      sweepFails();
      const t = now();
      const f = fails.get(key);
      if (!f || f.resetAt <= t) {
        if (!f) trimOldest(fails, MAX_FAIL_KEYS);
        fails.set(key, { count: 1, resetAt: t + LOGIN_WINDOW_MS });
      } else f.count++;
    },
    /** A login under this key succeeded: its recent failures no longer count against it. */
    clearFails(key) { fails.delete(key); },

    /** A new session for `name`; returns its id (the cookie's value). */
    createSession(name) {
      sweepSessions();
      trimOldest(sessions, MAX_SESSIONS);
      const id = randomBytes(24).toString('base64url');
      sessions.set(id, { name, expires: now() + SESSION_TTL_MS });
      return id;
    },
    /** The session `id`'s state, or null when it does not exist or has expired. */
    session(id) {
      if (typeof id !== 'string' || !id) return null;
      const s = sessions.get(id);
      if (!s) return null;
      if (s.expires <= now()) { sessions.delete(id); return null; }
      return s;
    },
    destroySession(id) { sessions.delete(id); },

    /** Remembers which files a completed download covered, scoped to the session that made it. Returns its id. */
    createDownload(sessionId, files) {
      sweepDownloads();
      trimOldest(downloads, MAX_DOWNLOADS);
      const id = randomBytes(16).toString('base64url');
      downloads.set(id, { sessionId, files: [...files], expires: now() + DOWNLOAD_TTL_MS });
      return id;
    },
    /** The download `id`'s files, only when it belongs to `sessionId` and has not expired; else null. */
    download(id, sessionId) {
      sweepDownloads();
      const d = downloads.get(id);
      return d && d.sessionId === sessionId ? d : null;
    },
    destroyDownload(id) { downloads.delete(id); },
  };
}
