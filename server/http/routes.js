// server/http/routes.js — the node:http request listener. Every response gets the security headers (common.js), then:
// (i18n-ignore-file: the error pages are bilingual by design, 中文 · English — docs/I18N.md)
//
//   * a URL longer than 4096 characters → 414; one that does not parse → 400;
//   * /studio and /studio/… → the plugin studio (server/studio/index.js: for this machine and the local network only — any
//     other client gets the 404 page; its API also takes POST / PUT / DELETE), when the server has one;
//   * /admin and /admin/… → the admin dashboard (server/admin/index.js, GitHub #249: match records over the web, login-
//     gated; off unless SP_ADMIN_TOKENS names an admin — its API also takes POST), when the server has one;
//   * any method but GET / HEAD → 405 with `Allow: GET, HEAD`;
//   * GET /healthz → JSON status (protocol `version`, release `app`, uptime, the served `build`, the vanilla content
//     hash `content.vanilla`, the modded content sets in use `content.sets` and — only when there are some — how many
//     unofficial plugins the server has, `content.plugins` (the title screen's count before any hello) — DESIGN §32 —,
//     sockets, sessions, rooms, matches; behind the router also its `gen` and `retiring`; `versions: { enabled, default,
//     hosts }` only when the server enables another official version than 第二期下半 — DESIGN §35.23), never cached;
//     `?traffic=1` adds the traffic counters (traffic.js: bytes by category since the start, WebSocket wire and payload
//     bytes), (fork) the event loop's lateness (loopStats.js `loop`) and the server-side simulation time
//     (match/simMeter.js `sim`) for a loopback or private-network client only — the maintainer's decision of 2026-10-12:
//     the figures are the host's, so any other client, also one a tunnel or proxy on this machine forwards, gets the
//     plain report (net.js clientAddress, honouring TRUST_PROXY like the WebSocket limits);
//   * everything else → the static files (static.js).
// A generation prefix (`/_build/<gen>/…`, shared/gen.js) is stripped first; `/_build/<gen>` → 301 to its slash form.
// Every response's body bytes count in the traffic counters (traffic.js meter). A route that throws is logged and
// answers 500.

import { PROTOCOL_VERSION, APP_VERSION } from '../../shared/constants.js';
import { splitGenPath } from '../../shared/gen.js';
import { buildTag } from './buildTag.js';
import { setSecurityHeaders, sendError, sendJson, splitUrl } from './common.js';
import { withScriptNonce } from './csp.js';
import { clientAddress, isLocalIp } from '../net.js';
import { regionsReport } from '../regions.js';
import { SYNC_PATH } from '../peerLink.js';
import { isGated, socketPassReport } from '../socketPass.js';

const MAX_URL_LENGTH = 4096;

/** `{ plugins: n }` when the server has n > 0 unofficial plugins (the lobby's visual sets count them), else nothing. */
function pluginCount(lobby) {
  let n;
  try { n = Number(lobby?.plugins?.unofficial?.()) || 0; } catch { n = 0; }
  let notices = false;
  try { notices = lobby?.plugins?.hasNotices?.() === true; } catch { /* optional catalogue hint */ }
  return { ...(n > 0 ? { plugins: n } : {}), ...(notices ? { notices: true } : {}) };
}

/** The content sets with gameplay plugins rooms hold now (DESIGN §32.6; 0 without any). */
function contentSets(lobby) {
  try { return Number(lobby?.plugins?.contentInUse?.()) || 0; } catch { return 0; }
}

/**
 * The GET /healthz body (`withTraffic`: plus the traffic counters and the asset index's state, `?traffic=1`).
 * @param {{ startedAt: number, network: import('../net.js').Network, registry: import('../net.js').SessionRegistry,
 *           lobby: import('../lobby.js').Lobby, content?: { cs: string } | null,
 *           traffic?: ReturnType<typeof import('./traffic.js').createTrafficCounter>,
 *           trafficDetail?: ReturnType<typeof import('./trafficDetail.js').createTrafficDetail> | null,
 *           assetIndex?: ReturnType<typeof import('./assetIndex.js').createAssetIndex> | null,
 *           views?: ReturnType<typeof import('./assetViews.js').createManifestViews> | null, trusted?: any,
 *           versions?: ReturnType<typeof import('../versions.js').createVersionSets> | null,
 *           versionHosts?: { stats: () => object } | null,
 *           generation?: { gen: string, retiring: boolean } | null,
 *           loop?: ReturnType<typeof import('./loopStats.js').createLoopStats> | null,
 *           sim?: ReturnType<typeof import('../match/simMeter.js').createSimMeter> | null,
 *           maintenance?: import('../maintenance.js').MaintenanceBoard | null,
 *           regions?: ReturnType<typeof import('../regions.js').regionConfigFrom>,
 *           socketPass?: ReturnType<typeof import('../socketPass.js').socketPassConfigFrom>,
 *           peer?: import('../peerLink.js').PeerLink | null }} health
 *   content: the server's vanilla content (server/plugins/identity.js); versions / versionHosts: the official versions
 *   and their match hosts (DESIGN §35.23)
 * @param {boolean} [withTraffic]
 */
export function healthReport({ startedAt, network, registry, lobby, content = null, traffic, trafficDetail = null, assetIndex, views, trusted, versions = null, versionHosts = null, generation = null, loop = null, sim = null, maintenance = null, regions = null, socketPass = null, peer = null }, withTraffic = false) {
  // (fork) a fresh pass for the regions' hosts that skip the page's password (server/socketPass.js)
  const pass = regions ? socketPassReport(socketPass) : null;
  const report = {
    ok: true, version: PROTOCOL_VERSION, app: APP_VERSION, uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    // the runtime the server is serving right now (public/js/ui/buildGuard.js): a page whose own build is
    // older than this reloads itself, so a deploy reaches clients that never reload
    build: buildTag(),
    // what its rooms play (DESIGN §32): the vanilla content hash, and how many content sets with gameplay plugins rooms
    // hold now (P1c, §32.6 — a room's cosmetic plugins leave its cs the vanilla one, §32.3); how many unofficial plugins
    // it has, when it has some (a page's title screen says so; P1a)
    ...(content ? { content: { vanilla: content.cs, sets: contentSets(lobby), ...pluginCount(lobby) } } : {}),
    sockets: network.connectionCount, sessions: registry.size, ...lobby.stats(),
    // behind the router (server/generation.js): which generation this is, and whether a newer one replaced it
    ...(generation ? { gen: generation.gen, retiring: generation.retiring } : {}),
    // planned maintenance (scripts/maintenance.mjs): { at, closed, stopWhenIdle } or null
    maintenance: maintenance?.report() ?? null,
    // (fork) several servers (server/regions.js): which region this is, and the others (a page reads this to pick one)
    ...(regions ? { regions: { ...regionsReport(regions), ...(pass ? { pass } : {}) } } : {}),
    ...(peer ? { peer: peer.report() } : {}),
  };
  if (trusted && Object.keys(trusted).length) report.plugins = trusted;
  // the official versions (DESIGN §35.23): only when another one than 第二期下半 is enabled
  if (versions && versions.nonDefault.length) {
    report.versions = { enabled: [...versions.ids], default: versions.defaultId,
      hosts: versionHosts ? versionHosts.stats() : { workers: 0, matches: 0, transport: 'process' } };
  }
  if (withTraffic && traffic) report.traffic = traffic.snapshot();
  // (fork) the dev traffic meter (trafficDetail.js), only when SP_TRAFFIC_METER=1 on a dev server
  if (withTraffic && trafficDetail) report.trafficDetail = trafficDetail.snapshot();
  // content-hashed asset URLs (assetIndex.js / assetViews.js): off, building, or ready with how many files and URLs
  if (withTraffic) report.assetHashes = assetIndex ? { ...assetIndex.stats(), views: views ? views.stats() : null } : null;
  // (fork) the main thread's lateness and the server's own simulation time, per minute (loopStats.js, simMeter.js)
  if (withTraffic) { report.loop = loop ? loop.snapshot() : null; report.sim = sim ? sim.snapshot() : null; }
  return report;
}

/** Does the query ask for the traffic counters (`traffic`, `traffic=1`, `traffic=true`)? */
const wantsTraffic = (query) => /(?:^|&)traffic(?:=(?:1|true|yes))?(?:&|$)/i.test(query || '');

/**
 * The request listener for `http.createServer`.
 * @param {{ serveStatic: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse,
 *             rawPath: string, query: string, gen?: ReturnType<typeof splitGenPath> | null) => Promise<void>,
 *           health: Parameters<typeof healthReport>[0], log: object, trustProxy?: 'auto' | boolean,
 *           csp?: string | null, cspNonce?: boolean,
 *           studio?: { handles: (rawPath: string) => boolean, handle: (req: any, res: any, rawPath: string, query: string) => Promise<void> } | null,
 *           admin?: { handles: (rawPath: string) => boolean, handle: (req: any, res: any, rawPath: string, query: string) => Promise<void> } | null }} deps
 *   trustProxy: whose forwarding headers name the client (net.js clientAddress; the server's TRUST_PROXY); studio: the
 *   plugin studio (server/studio/index.js), or none; admin: the admin dashboard (server/admin/index.js, GitHub #249),
 *   or none; cspNonce: (fork) each response's policy gets a fresh script nonce (csp.js withScriptNonce, SP_CSP_NONCE=1)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void}
 */
export function createRequestHandler({ serveStatic, health, log, trustProxy = 'auto', studio = null, admin = null, devReplay = null, ccLeaderboard = null, csp = null, cspNonce = false, trustedRuntime = null }) {
  async function handleRequest(req, res) {
    const url = req.url || '/';
    if (url.length > MAX_URL_LENGTH) { sendError(req, res, 414, '请求地址过长 · URI too long'); return; }
    const parts = splitUrl(url);
    if (!parts) { sendError(req, res, 400, '请求地址无效 · Bad request'); return; }
    // (fork) a gated host's proxy marked it (server/socketPass.js): that host serves the game socket and the signed link
    // between the servers only
    if (isGated(req) && parts.rawPath !== SYNC_PATH) { sendError(req, res, 404, '未找到 · Not found'); return; }
    // (fork) the servers of other regions (server/peerLink.js): signed; absent, this path is an ordinary 404
    if (health.peer && parts.rawPath === SYNC_PATH) { await health.peer.handleHttp(req, res); return; }
    if (trustedRuntime && parts.rawPath.startsWith('/x/') && await trustedRuntime.route(req,res,parts.rawPath)) return;
    if (studio && studio.handles(parts.rawPath)) { await studio.handle(req, res, parts.rawPath, parts.query); return; }
    if (admin && admin.handles(parts.rawPath)) { await admin.handle(req, res, parts.rawPath, parts.query); return; }
    if (devReplay && devReplay.handles(parts.rawPath)) { await devReplay.handle(req, res, parts.rawPath, parts.query); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendError(req, res, 405, '不支持的请求方法 · Method not allowed');
      return;
    }
    const g = splitGenPath(parts.rawPath);
    if (g.redirect) {
      res.writeHead(301, { Location: g.redirect + (parts.query ? `?${parts.query}` : ''), 'Cache-Control': 'no-cache', 'Content-Length': 0 });
      res.end();
      return;
    }
    if (g.rest === '/healthz') {
      const local = isLocalIp(clientAddress(req, trustProxy).ip);
      const withTraffic = wantsTraffic(parts.query) && local;
      // (fork) ?trafficReset=1 from the machine itself: the dev traffic meter starts counting again (between test matches)
      if (local && health.trafficDetail && /(?:^|&)trafficReset=1(?:&|$)/.test(parts.query || '')) health.trafficDetail.reset();
      sendJson(req, res, 200, healthReport(health, withTraffic));
      return;
    }
    if (ccLeaderboard && ccLeaderboard.handles(g.rest)) {
      await ccLeaderboard.handle(req, res, g.rest, parts.query);
      return;
    }
    await serveStatic(req, res, g.rest, parts.query, g.gen ? g : null);
  }

  return (req, res) => {
    setSecurityHeaders(res);
    if (csp) res.setHeader('Content-Security-Policy', cspNonce ? withScriptNonce(csp) : csp);
    if (health.traffic) health.traffic.meter(res, splitUrl(req.url || '/')?.rawPath || '/');
    handleRequest(req, res).catch((e) => {
      log.error('[http] request failed', e);
      sendError(req, res, 500, '服务器内部错误 · Internal error');
    });
  };
}
