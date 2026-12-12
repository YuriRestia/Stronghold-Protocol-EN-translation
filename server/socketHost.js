// server/socketHost.js — (fork) the game socket on a host of its own for a single server, without regions (DESIGN §8.7
// "One server's socket host"). Off unless the operator sets SP_SOCKET_HOST; a server with regions ignores it, because
// there SP_REGION_SOCKETS decides (server/regions.js).
//
//   SP_SOCKET_HOST         play.example.com   browsers open the game socket and the ping test there, and the page's own
//                                            host while it cannot be reached (public/js/regions.js, the same fallback
//                                            as a region's socket host). The page and its art stay on the page's host.
//   SP_SOCKET_PASS_SECRET  <text, 32+ chars>  for a page behind a password: the socket host takes a socket only with a
//                                            pass. /healthz (behind the password) hands the page a pass signed with this
//                                            secret, valid for SOCKET_PASS_TTL_MS; never in git.
//
// The gate. The proxy in front of the socket host marks every request it passes on with the header X-SP-Socket-Gate
// (Caddy: `header_up X-SP-Socket-Gate 1`, which replaces whatever the browser sent). A marked request is served only as
// the game socket with a valid pass: anything else gets 404, a socket without a valid pass 403, and a server without the
// secret refuses every marked socket. Unmarked requests (the page's own host) are not affected, so a server without
// these settings behaves exactly as before.
//
// What a pass is and what a leaked one allows. `<expiry ms, base 36>.<HMAC-SHA256 of it, base64url>`: no player, no
// address, no use count. Anyone holding one may open game sockets on the socket host until it expires (and the ping
// test's sockets), as often as they like: a browser reconnects and pings with the same pass, so it cannot be one-use.
// That is all it gives: the socket host serves nothing else, and the page, its code and /healthz (where new passes come
// from) stay behind the password. A pass is not bound to the address because a browser may reach the page and the
// socket host over different paths (IPv6 to the proxy in front, IPv4 to the socket host). The page fetches /healthz
// every minute (ui/buildGuard.js BUILD_CHECK_MS) and uses the newest pass at each connect, so a short life costs nothing.
// To void every pass at once, change the secret and restart the server.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isRegionHost, isLocalHost } from '../shared/regions.js';

export const SOCKET_PASS_TTL_MS = 30 * 60_000;
export const SOCKET_PASS_SECRET_MIN_LEN = 32;
/** The header the socket host's proxy sets on every request it passes on (lower case: Node's req.headers). */
export const SOCKET_GATE_HEADER = 'x-sp-socket-gate';
const PASS_RE = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{43})$/;

/**
 * @param {Record<string, string | undefined>} [env]
 * @param {{ warn?: (text: string) => void }} [log]
 * @param {{ regions?: unknown }} [o] regions: this server's region settings; with them the setting is ignored
 * @returns {{ host: string, secret: string | null } | null}
 */
export function socketHostConfigFrom(env = process.env, log = {}, { regions = null } = {}) {
  const host = String(env.SP_SOCKET_HOST || '').trim();
  let secret = String(env.SP_SOCKET_PASS_SECRET || '').trim() || null;
  if (secret && secret.length < SOCKET_PASS_SECRET_MIN_LEN) {
    log.warn?.(`[socket-host] SP_SOCKET_PASS_SECRET ignored: at least ${SOCKET_PASS_SECRET_MIN_LEN} characters are required; every socket the gate marks is refused`);
    secret = null;
  }
  if (!host) return secret ? { host: '', secret } : null;
  if (regions) {
    log.warn?.('[socket-host] SP_SOCKET_HOST ignored: this server has regions (SP_REGIONS), whose socket hosts come from SP_REGION_SOCKETS');
    return secret ? { host: '', secret } : null;
  }
  if (!isRegionHost(host)) {
    log.warn?.(`[socket-host] SP_SOCKET_HOST "${host}" ignored: not a host name`);
    return secret ? { host: '', secret } : null;
  }
  return { host, secret };
}

const sign = (secret, exp) => createHmac('sha256', secret).update(`sp-socket-pass.${exp}`).digest('base64url');

/** A pass valid until `now + ttlMs`. @param {string} secret @param {number} now @param {number} [ttlMs] */
export function issueSocketPass(secret, now, ttlMs = SOCKET_PASS_TTL_MS) {
  const exp = Math.floor(now + ttlMs);
  return `${exp.toString(36)}.${sign(secret, exp)}`;
}

/**
 * Is `pass` one this secret signed, and still valid at `now`? One that claims a life longer than a pass gets is refused
 * too (it cannot be ours).
 * @param {string | null} secret @param {unknown} pass @param {number} now @param {number} [ttlMs]
 */
export function checkSocketPass(secret, pass, now, ttlMs = SOCKET_PASS_TTL_MS) {
  if (!secret || typeof pass !== 'string') return false;
  const m = PASS_RE.exec(pass);
  if (!m) return false;
  const exp = parseInt(m[1], 36);
  if (!Number.isSafeInteger(exp) || exp <= now || exp > now + ttlMs + 60_000) return false;
  const want = Buffer.from(sign(secret, exp));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Did the socket host's proxy pass this request on? @param {import('node:http').IncomingMessage} req */
export const isGated = (req) => req?.headers?.[SOCKET_GATE_HEADER] != null;

/**
 * The gate for a socket upgrade: null to go on, or the status to refuse with. An unmarked request always goes on.
 * @param {ReturnType<typeof socketHostConfigFrom>} config @param {import('node:http').IncomingMessage} req
 * @param {string} query the request's query (no '?') @param {number} [now]
 */
export function socketGateRefusal(config, req, query, now = Date.now()) {
  if (!isGated(req)) return null;
  let pass;
  try { pass = new URLSearchParams(query || '').get('pass'); } catch { pass = null; }
  return checkSocketPass(config?.secret ?? null, pass, now) ? null : 403;
}

/** The sources the page's policy adds to connect-src for the socket host (server/http/csp.js). */
export function socketHostConnectSources(config) {
  if (!config?.host) return [];
  return [`${isLocalHost(config.host) ? 'ws' : 'wss'}://${config.host}`];
}

/** What /healthz tells the page: the host, and a fresh pass when the socket host needs one. */
export function socketHostReport(config, now = Date.now()) {
  if (!config?.host) return null;
  return config.secret ? { host: config.host, pass: issueSocketPass(config.secret, now) } : { host: config.host };
}
