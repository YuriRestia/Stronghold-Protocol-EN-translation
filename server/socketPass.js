// server/socketPass.js — (fork) a signed pass for the game socket on hosts without the page's password (DESIGN §8.7
// "Socket hosts behind a password"). Off unless the operator sets SP_SOCKET_PASS_SECRET; a server without it behaves
// exactly as before.
//
//   SP_SOCKET_PASS_SECRET  <text, 32+ chars>  for regions whose page is behind a password: the region hosts and socket
//                                            hosts that skip it (DNS only, no password: a browser sends a password
//                                            only to the address it was typed for) take a socket only with a pass.
//                                            /healthz (behind the password) hands the page a pass signed with it,
//                                            valid SOCKET_PASS_TTL_MS. The same on every region; never in git.
//
// The gate. The proxy in front of such a host marks every request it passes on with the header X-SP-Socket-Gate
// (Caddy: `header_up X-SP-Socket-Gate 1`, which replaces whatever the browser sent). A marked request is served only as
// the game socket with a valid pass, or as the link between the servers (`/_peer/sync`, signed with SP_PEER_SECRET,
// server/peerLink.js): anything else gets 404, a socket without a valid pass 403, and a server without the secret
// refuses every marked socket. Unmarked requests (the page's own host) are not affected.
//
// What a pass is and what a leaked one allows. `<expiry ms, base 36>.<HMAC-SHA256 of it, base64url>`: no player, no
// address, no use count. Anyone holding one may open game sockets on the gated hosts until it expires (and the ping
// test's sockets), as often as they like: a browser reconnects and pings with the same pass, so it cannot be one-use.
// That is all it gives: a gated host serves nothing else, and the page, its code and /healthz (where new passes come
// from) stay behind the password. A pass is not bound to the address because a browser may reach the page and the
// socket host over different paths (IPv6 to the proxy in front, IPv4 to the socket host). The page fetches /healthz
// every minute (ui/buildGuard.js BUILD_CHECK_MS) and uses the newest pass at each connect, so a short life costs nothing.
// To void every pass at once, change the secret on every region and restart them.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const SOCKET_PASS_TTL_MS = 30 * 60_000;
export const SOCKET_PASS_SECRET_MIN_LEN = 32;
/** The header a gated host's proxy sets on every request it passes on (lower case: Node's req.headers). */
export const SOCKET_GATE_HEADER = 'x-sp-socket-gate';
const PASS_RE = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{43})$/;

/**
 * @param {Record<string, string | undefined>} [env] @param {{ warn?: (text: string) => void }} [log]
 * @returns {{ secret: string } | null}
 */
export function socketPassConfigFrom(env = process.env, log = {}) {
  const secret = String(env.SP_SOCKET_PASS_SECRET || '').trim();
  if (!secret) return null;
  if (secret.length < SOCKET_PASS_SECRET_MIN_LEN) {
    log.warn?.(`[socket-pass] SP_SOCKET_PASS_SECRET ignored: at least ${SOCKET_PASS_SECRET_MIN_LEN} characters are required; every socket the gate marks is refused`);
    return null;
  }
  return { secret };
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

/** Did a gated host's proxy pass this request on? @param {import('node:http').IncomingMessage} req */
export const isGated = (req) => req?.headers?.[SOCKET_GATE_HEADER] != null;

/**
 * The gate for a socket upgrade: null to go on, or the status to refuse with. An unmarked request always goes on.
 * @param {ReturnType<typeof socketPassConfigFrom>} config @param {import('node:http').IncomingMessage} req
 * @param {string} query the request's query (no '?') @param {number} [now]
 */
export function socketGateRefusal(config, req, query, now = Date.now()) {
  if (!isGated(req)) return null;
  let pass;
  try { pass = new URLSearchParams(query || '').get('pass'); } catch { pass = null; }
  return checkSocketPass(config?.secret ?? null, pass, now) ? null : 403;
}

/** A fresh pass for /healthz (the page's regions report), or null without the secret. */
export function socketPassReport(config, now = Date.now()) {
  return config?.secret ? issueSocketPass(config.secret, now) : null;
}
