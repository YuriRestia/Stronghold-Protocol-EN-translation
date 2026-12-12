// public/js/regions.js — (fork) which server's socket this page uses (DESIGN §8.7; keys: shared/regions.js; the server's
// side: server/regions.js). The page itself never moves: storage, art cache and stats stay on the main domain, and only the
// socket goes to a region. Without regions in /healthz everything here is idle and the socket is the page's own, as ever.
//
// Three names for a region:
//   * current: the region of the live socket (a room lives there, whoever's key it was);
//   * home: where this browser makes rooms and searches — ?region=<id> for this tab (the operator's private test), else
//     the player's setting, else the faster server by ping (only while the operator has turned that on), else the page's;
//   * a token's region: a reconnect token is valid on one server, so a reload or a reopened tab goes back to that server.
//
// A join by key to another region opens a second socket first and joins there, and only then leaves the old room, so a bad
// key never costs a room: that session's token then moves to the main socket (the new hello replaces the probe socket).
// A page that loses another region's server falls back to the page's own, sooner when it has never reached it, and never
// while it holds a seat there: that seat outlives a short outage.
//
// (fork) A region may have its own socket host (`socket`, SP_REGION_SOCKETS), used for the socket and the ping test.
// Until this page has reached it once, one not welcomed within DIRECT_CONNECT_MS (refused or silent) sends this browser
// back to the region's host for DIRECT_RETRY_MS. A failure after a welcome there is an outage and changes nothing.
// Meanwhile the socket host is pinged again in the background (at load, then every RECHECK_MS, never in a room or a
// match); once it answers, the browser moves back to it at once.
//
// (fork) One server with a socket host of its own and no regions (`/healthz.socket`, SP_SOCKET_HOST,
// server/socketHost.js): the same machinery runs on a one-entry list that the page never shows (no picker, no ping pill,
// no region in a key or a token). Its socket host may need a pass (`socket.pass`, a page behind a password): the newest
// pass /healthz gave rides on every socket to it, and without one yet (a return visit before /healthz answers) the
// socket stays on the page's own host and moves over once a pass arrives, never in a room or a match.
//
// Kept free of the store and the DOM (injected), so test/ui/regions.test.js can drive it.

import { ERR } from '../../shared/constants.js';
import { regionOfCode, regionSocketUrl, isRegionHost } from '../../shared/regions.js';

const K_CONFIG = 'sp.regions';      // localStorage: the last /healthz regions, so a return visit connects to the right server at once
const K_TOKENS = 'sp.regionTokens'; // localStorage: { [token]: region id }, newest last
const K_BEST = 'sp.regionBest';     // localStorage: the region the last ping test chose
export const K_PREF = 'sp.pref.region'; // localStorage: 'auto' (the default) or a region id
const SS_FORCE = 'sp.regionForce';  // sessionStorage: ?region=<id>, this tab only
const K_ROUTE = 'sp.regionRoute';   // (fork) localStorage: { [region id]: ms } the socket host is skipped until then

const TOKENS_MAX = 8;
/** A switch of home needs this much better ping, so a browser between two servers does not flip on every load. */
export const SWITCH_GAIN_MS = 20;
export const PROBE_SAMPLES = 3;
export const PROBE_TIMEOUT_MS = 4000;
/** Failed reconnects before another region is given up: a server restart gets its time, a dead first connect does not. */
export const FALLBACK_ATTEMPTS = 6;
export const FALLBACK_ATTEMPTS_FIRST = 2;
/** A region given up is tried again after this long, or as soon as a ping test reaches it. */
export const DOWN_MS = 5 * 60_000;
const WELCOME_WAIT_MS = 8000;
/** (fork) A socket host not welcomed by then (and never reached on this page) gives way to the region's host. */
export const DIRECT_CONNECT_MS = 6000;
/** (fork) How long a browser that fell back keeps to the region's host before it tries the socket host again. */
export const DIRECT_RETRY_MS = 6 * 60 * 60_000;
/** (fork) While a browser keeps to the region's host, how often it pings the socket host again in the background. */
export const RECHECK_MS = 10 * 60_000;
/** After a welcome the server resends a resumed room at once: this long without one means there is no seat to keep. */
export const SETTLE_GRACE_MS = 1500;

const readJson = (store, key, fallback) => {
  try { const v = JSON.parse(store?.getItem(key) ?? 'null'); return v ?? fallback; } catch { return fallback; }
};
const write = (store, key, value) => {
  try { if (value == null) store?.removeItem(key); else store?.setItem(key, typeof value === 'string' ? value : JSON.stringify(value)); } catch { /* private mode */ }
};
const read = (store, key) => { try { return store?.getItem(key) ?? null; } catch { return null; } };

/** A /healthz `regions` body, or null when it is not one. */
export function parseConfig(raw) {
  if (!raw || typeof raw.self !== 'string' || !Array.isArray(raw.list) || raw.list.length < 2) return null;
  if (!raw.list.every((r) => r && typeof r.id === 'string' && typeof r.host === 'string')) return null;
  if (!raw.list.some((r) => r.id === raw.self)) return null;
  // (fork) `socket`: the region's socket host, when it has a valid one of its own
  const list = raw.list.map((r) => (isRegionHost(r.socket) && r.socket !== r.host ? { id: r.id, host: r.host, socket: r.socket } : { id: r.id, host: r.host }));
  return { self: raw.self, list, auto: raw.auto === true };
}

/** (fork) The id of the one-entry list of a single server's socket host: never a region, never shown. */
export const SINGLE_ID = 'page';
const PASS_RE = /^[0-9a-z]{1,12}\.[A-Za-z0-9_-]{43}$/;

/**
 * (fork) A /healthz `socket` body (one server's socket host, server/socketHost.js) → the one-entry list, or null.
 * `gated`: the host needs a pass. The pass itself is not part of it (it changes every minute and is never stored).
 */
export function parseSocketHost(raw) {
  if (!raw || !isRegionHost(raw.host)) return null;
  return { self: SINGLE_ID, list: [{ id: SINGLE_ID, host: '', socket: raw.host }], auto: false, single: true, gated: raw.pass !== undefined };
}

/** (fork) What `sp.regions` held at the last visit: a regions list, or a single server's socket host. */
function restoreConfig(raw) {
  if (raw?.single !== true) return parseConfig(raw);
  const c = parseSocketHost({ host: raw.list?.[0]?.socket });
  return c && { ...c, gated: raw.gated === true };
}

/**
 * The region a ping test picks: the fastest, but `previous` keeps its place unless another beats it by `gain`.
 * @param {Record<string, number>} rtts @param {string | null} previous @returns {string | null}
 */
export function pickRegion(rtts, previous, gain = SWITCH_GAIN_MS) {
  let best = null;
  for (const [id, ms] of Object.entries(rtts)) if (Number.isFinite(ms) && (best == null || ms < rtts[best])) best = id;
  if (best == null) return null;
  const old = previous != null ? rtts[previous] : NaN;
  return Number.isFinite(old) && old - rtts[best] < gain ? previous : best;
}

/**
 * @param {{ net: any, identity: any, makeNet: (url: string) => any, socketPath: () => string, secure: () => boolean,
 *   pageHost?: () => string,
 *   local?: any, session?: any, search?: string, WebSocket?: any, now?: () => number, setTimeout?: Function,
 *   clearTimeout?: Function, busy?: () => boolean, inMatch?: () => boolean, notify?: (what: string, region: string) => void,
 *   makeError: (code: string) => Error, [more: string]: any }} deps
 *   busy: this player is in a room, a queue or a match (their socket stays where it is); notify: tell the player something
 *   ('down': that region was given up; 'move-failed': a matched group could not be reached)
 */
export function createRegions(deps) {
  const { net, identity, local = null, session = null } = deps;
  const now = deps.now || (() => Date.now());
  const setTimer = deps.setTimeout || ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimer = deps.clearTimeout || ((id) => globalThis.clearTimeout(id));
  const busy = () => !!deps.busy?.();
  const inMatch = () => !!deps.inMatch?.();
  const notify = (what, region) => deps.notify?.(what, region);

  let config = restoreConfig(readJson(local, K_CONFIG, null));
  /** (fork) the newest pass for a single server's socket host (/healthz `socket.pass`); null: none yet */
  let socketPass = null;
  /** (fork) Net has asked for a URL: a socket is open or opening (a move needs one to move) */
  let asked = false;
  /** the region the socket is on or connecting to; null: the page's own, regions unknown */
  let current = null;
  /** @type {Map<string, number>} regions given up, and when */
  const down = new Map();
  /** /healthz has answered on this page: until then `config` is only what the last visit saw */
  let confirmed = false;
  let probing = null;
  let probedOnce = false;
  /** @type {Record<string, number>} the last ping test's round trips by region (Infinity: no answer) */
  let lastRtts = {};
  let everOnline = false;
  /** a join or a move on another region is under way: the socket is about to change, leave it alone */
  let crossing = 0;
  /** when the server of the current socket last welcomed this page; 0: not yet */
  let welcomedAt = 0;
  /** @type {Set<(info: object) => void>} */
  const listeners = new Set();

  const has = (id) => !!config?.list.some((r) => r.id === id);
  // (fork) a single server's entry has no host of its own: it is the page's
  const hostOf = (id) => { const r = config?.list.find((x) => x.id === id); return r ? r.host || deps.pageHost?.() || '' : null; };
  const usable = (id) => {
    if (!has(id)) return false;
    if (down.has(id) && now() - down.get(id) < DOWN_MS) return false;
    down.delete(id);
    return true;
  };
  // (fork) the socket host (SP_REGION_SOCKETS) unless this browser fell back from it; proxyUrlOf: always the region's host
  const directOf = (id) => config?.list.find((r) => r.id === id)?.socket ?? null;
  const routeUntil = () => { const v = readJson(local, K_ROUTE, {}); return v && typeof v === 'object' ? v : {}; };
  /** (fork) a socket host that needs a pass this page does not have yet cannot be used */
  const passMissing = () => !!config?.gated && !socketPass;
  const isDirect = (id) => {
    if (!directOf(id) || passMissing()) return false;
    const until = Number(routeUntil()[id]);
    return !(Number.isFinite(until) && until > now());
  };
  /** (fork) the socket host's URL, with the pass when it needs one */
  const directUrlOf = (id) => regionSocketUrl(directOf(id), deps.socketPath(), deps.secure())
    + (config?.gated && socketPass ? `?pass=${encodeURIComponent(socketPass)}` : '');
  const urlOf = (id) => (isDirect(id) ? directUrlOf(id) : regionSocketUrl(hostOf(id), deps.socketPath(), deps.secure()));
  const proxyUrlOf = (id) => regionSocketUrl(hostOf(id), deps.socketPath(), deps.secure());
  /** @type {Set<string>} (fork) regions whose socket host this page has reached: a later failure there is an outage */
  const reached = new Set();
  /** (fork) the main socket's last connect: its region, and whether it went to the socket host */
  let lastRoute = null;
  /** (fork) the running wait for a first welcome on a socket host: { id, timer } */
  let directWatch = null;
  function useProxy(id) {
    if (!directOf(id) || reached.has(id)) return false;
    const map = routeUntil();
    map[id] = now() + DIRECT_RETRY_MS;
    write(local, K_ROUTE, map);
    console.info(`[regions] the socket host of ${id} cannot be reached from here: using ${hostOf(id)}`);
    return true;
  }
  /** (fork) A ping test of the socket hosts this browser fell back from; one that answers is used again. */
  let rechecking = false;
  let recheckTimer = null;
  async function recheck() {
    if (rechecking || !config || passMissing() || busy() || inMatch() || crossing > 0) return;
    const ids = config.list.filter((r) => r.socket && !isDirect(r.id)).map((r) => r.id);
    if (!ids.length) return;
    rechecking = true;
    try {
      for (const id of ids) {
        const ms = await pingUrl(directUrlOf(id));
        if (!Number.isFinite(ms) || !config || isDirect(id)) continue;
        const map = routeUntil();
        delete map[id];
        write(local, K_ROUTE, Object.keys(map).length ? map : null);
        reached.add(id);
        console.info(`[regions] the socket host of ${id} answers again: using it`);
        // the same server on its other host: the token and the seat stay valid
        if (id === current && !busy() && !inMatch() && crossing === 0) net.switchServer();
        emit();
      }
    } finally {
      rechecking = false;
    }
  }
  function scheduleRecheck() {
    if (recheckTimer != null || !config?.list.some((r) => r.socket)) return;
    recheckTimer = setTimer(() => { recheckTimer = null; void recheck().finally(scheduleRecheck); }, RECHECK_MS);
    recheckTimer?.unref?.(); // (Node, in tests) nothing waits for it
  }

  function endDirectWatch() {
    if (directWatch) clearTimer(directWatch.timer);
    directWatch = null;
  }
  /** The main socket goes to `id`'s socket host: give it DIRECT_CONNECT_MS to be welcomed, unless it already was. */
  function watchDirect(id) {
    if (reached.has(id) || directWatch?.id === id) return;
    endDirectWatch();
    const watch = { id, timer: null };
    directWatch = watch;
    watch.timer = setTimer(() => {
      if (directWatch !== watch) return;
      directWatch = null;
      if (reached.has(id) || current !== id || !useProxy(id)) return;
      emit();
      net.switchServer();
    }, DIRECT_CONNECT_MS);
  }

  const pref = () => read(local, K_PREF) || 'auto';
  const force = () => read(session, SS_FORCE);

  function home() {
    if (!config) return null;
    const forced = force();
    if (forced && usable(forced)) return forced;
    if (config.auto) {
      const p = pref();
      if (p !== 'auto' && usable(p)) return p;
      const best = read(local, K_BEST);
      if (best && usable(best)) return best;
    }
    return config.self;
  }

  const tokenRegions = () => { const v = readJson(local, K_TOKENS, {}); return v && typeof v === 'object' ? v : {}; };
  function rememberToken(token, id) {
    // (fork) one server: a token is that server's whatever host its socket uses
    if (typeof token !== 'string' || !id || config?.single) return;
    const map = tokenRegions();
    delete map[token];
    map[token] = id;
    const keys = Object.keys(map);
    for (const k of keys.slice(0, Math.max(0, keys.length - TOKENS_MAX))) delete map[k];
    write(local, K_TOKENS, map);
  }

  /** Net asks this at every connect: the token's region when the token has one, else home. */
  function getUrl() {
    asked = true;
    if (!config) { current = null; return null; }
    let token;
    try { token = identity.getToken(); } catch { token = null; }
    const owner = token && !config.single ? tokenRegions()[token] : null;
    // The list is from the last visit: the operator may have turned regions off since. One failed connect is enough to try
    // the page's own socket, unless a token says a seat may be waiting there; /healthz settles it either way.
    if (!confirmed && !owner && (net.attempt ?? 0) > 0) { current = config.self; return null; }
    current = owner && usable(owner) ? owner : home();
    if (owner && owner !== current) { try { identity.clearToken(); } catch { /* its server is gone */ } }
    // (fork) a first connect to a socket host is watched (DIRECT_CONNECT_MS); any other needs no watch
    const direct = isDirect(current);
    lastRoute = { id: current, direct };
    if (direct) watchDirect(current);
    else if (directWatch) endDirectWatch();
    // (fork) one server off its socket host: the page's own socket, exactly as without regions
    if (config.single && !direct) return null;
    return urlOf(current);
  }

  function emit() {
    const info = snapshot();
    for (const fn of listeners) { try { fn(info); } catch (e) { console.warn('[regions] listener failed', e); } }
  }

  /** Move the socket to `id`'s server. Without a room there is nothing to keep, so the old token goes too. */
  function moveTo(id) {
    if (!usable(id) || id === current) return false;
    try { identity.clearToken(); } catch { /* none */ }
    welcomedAt = 0;
    net.switchServer();
    emit();
    return true;
  }

  /** Nobody is in a room here and the socket is not at home: go home. */
  function settle() {
    if (!config || crossing > 0 || busy()) return false;
    const target = home();
    if (!target || current == null || target === current) return false;
    // A token may have a seat behind it (a reload in a room, a reopened tab): moving would lose it, so hear from its server
    // first. onWelcome comes back here once a resumed room would have arrived.
    let token;
    try { token = identity.getToken(); } catch { token = null; }
    if (token && !welcomedAt) return false;
    if (welcomedAt && now() - welcomedAt < SETTLE_GRACE_MS) return false;
    return moveTo(target);
  }

  // ---- ping test ---------------------------------------------------------------------------------------------------

  /**
   * Round trip of a `ping` to region `id`. (fork) On its socket host; when that gives no answer and this page has never
   * reached it, once more on the region's host, and an answer there makes this browser use that one.
   */
  async function pingOnce(id) {
    const direct = isDirect(id);
    const ms = await pingUrl(urlOf(id));
    if (!direct) return ms;
    if (Number.isFinite(ms)) { reached.add(id); return ms; }
    if (reached.has(id)) return ms;
    const via = await pingUrl(proxyUrlOf(id));
    if (Number.isFinite(via)) useProxy(id);
    return via;
  }

  /** Round trip of a `ping` on a short socket of its own (no hello: no session, no seat). Infinity: no answer. */
  function pingUrl(url) {
    return new Promise((resolve) => {
      const WS = deps.WebSocket || globalThis.WebSocket;
      let best = Infinity;
      let left = PROBE_SAMPLES;
      let ws = null;
      let timer = null;
      let at = 0;
      const finish = () => {
        clearTimer(timer);
        try { ws?.close(1000, 'probe'); } catch { /* ignore */ }
        resolve(best);
      };
      const next = () => {
        if (left-- <= 0) { finish(); return; }
        at = now();
        try { ws.send(JSON.stringify({ t: 'ping', c: at })); } catch { finish(); }
      };
      timer = setTimer(finish, PROBE_TIMEOUT_MS);
      try { ws = new WS(url); } catch { finish(); return; }
      ws.onopen = next;
      ws.onerror = finish;
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev?.data); } catch { return; }
        if (m?.t !== 'pong') return;
        best = Math.min(best, now() - at);
        next();
      };
    });
  }

  /** The background ping test: never awaited by the page's start, and only while it can change something. */
  function probe() {
    if (probing) return probing;
    if (!config?.auto || force() || pref() !== 'auto') return Promise.resolve(null);
    return measure();
  }

  /**
   * Ping every region now, whatever the preference (the lobby's server picker shows each one's time). The fastest becomes
   * what 自动 picks; the socket moves only as settle() allows.
   */
  function measure() {
    if (probing) return probing;
    if (!config?.auto) return Promise.resolve(null);
    probing = (async () => {
      const ids = config.list.map((r) => r.id); // a region given up too: an answer brings it back
      const times = await Promise.all(ids.map(pingOnce));
      const rtts = Object.fromEntries(ids.map((id, i) => [id, times[i]]));
      ids.forEach((id, i) => { if (Number.isFinite(times[i])) down.delete(id); });
      lastRtts = rtts;
      const chosen = pickRegion(rtts, read(local, K_BEST));
      if (chosen) write(local, K_BEST, chosen);
      settle();
      return rtts;
    })().finally(() => { probing = null; emit(); });
    emit(); // measuring
    return probing;
  }

  // ---- joining another region --------------------------------------------------------------------------------------

  /**
   * Send a join to `id`'s server on a second socket; once it is answered ok, leave this server's room and bring the main
   * socket over. On any failure nothing here has changed: the reason is thrown.
   */
  async function requestAcross(id, type, fields) {
    if (!usable(id)) throw deps.makeError('REGION_DOWN');
    crossing++;
    let probeNet = null;
    let token;
    try {
      // (fork) the socket host first; a connection that fails there, never reached on this page, retries on the
      // region's host once (and this browser keeps to it, as for the main socket)
      for (let tries = 0; ; tries++) {
        const direct = isDirect(id);
        probeNet = deps.makeNet(urlOf(id));
        probeNet.on('welcome', (m) => { token = m?.token ?? token; });
        try {
          probeNet.setName(net.helloName || net.name || identity.loadName());
          await probeNet.request(type, fields);
          if (direct) reached.add(id);
          break;
        } catch (err) {
          try { probeNet.close(); } catch { /* ignore */ }
          if (err?.code === 'TIMEOUT' || err?.code === 'OFFLINE' || err?.code === 'DISCONNECTED' || err?.code === 'CLOSED') {
            if (tries === 0 && direct && useProxy(id)) { emit(); continue; }
            throw deps.makeError('REGION_DOWN');
          }
          throw err;
        }
      }
      // a socket that is away would only hold this up; its seat goes with its grace time
      if (net.status === 'online' && busy()) { try { await net.request('room.leave'); } catch { /* this server just went away */ } }
      identity.saveToken(token);
      rememberToken(token, id);
      welcomedAt = 0;
      await new Promise((resolve) => {
        let timer = null;
        const done = () => { clearTimer(timer); net.off('welcome', done); resolve(); };
        timer = setTimer(done, WELCOME_WAIT_MS);
        net.on('welcome', done);
        net.switchServer();
      });
      // the main socket's hello replaced this one (server close 4001); if it did not, nothing may keep the seat's old socket
      try { probeNet.close(); } catch { /* ignore */ }
      emit();
    } finally {
      crossing--;
    }
  }

  /**
   * A join by key from anywhere. The key names the region; a room a server does not know gets one try on the others, so
   * a room older than the split, or a changed region list, still works.
   * @param {string} type 'room.join' | 'room.spectate' @param {{ code: string }} fields
   */
  async function join(type, fields) {
    const target = config?.single ? null : regionOfCode(fields.code, config?.list || []);
    if (!target) return net.request(type, fields);
    const here = current ?? config.self;
    const order = [target, ...config.list.map((r) => r.id).filter((id) => id !== target)];
    if (order[0] !== here && inMatch()) throw deps.makeError(ERR.ROOM_STARTED);
    let first = null;
    for (const id of order) {
      if (!usable(id)) continue;
      try {
        return await (id === here ? net.request(type, fields) : requestAcross(id, type, fields));
      } catch (err) {
        if (err?.code !== ERR.ROOM_NOT_FOUND && err?.code !== 'REGION_DOWN') throw err;
        first = first ?? err;
      }
    }
    throw first ?? deps.makeError(ERR.ROOM_NOT_FOUND);
  }

  /** room.move: matchmaking placed this group on another server (server/crossMatch.js). */
  async function follow(msg) {
    // (fork) a Grand Alliance: the squad the server held this seat in
    // (fork) `carry`: this player's settings, signed by its own server, handed back as they came (server/lobby.js
    // crossCarry): the join's new session on the target has none, and the match may start on this very join
    const fields = { code: msg.code, ticket: msg.ticket, ...(msg.squad === 0 || msg.squad === 1 ? { squad: msg.squad } : {}),
      ...(typeof msg.carry === 'string' ? { carry: msg.carry } : {}) };
    try {
      if (msg.region === current) await net.request('room.join', fields);
      else await requestAcross(msg.region, 'room.join', fields);
      return true;
    } catch (err) {
      console.warn('[regions] a matched group could not be reached', err);
      notify('move-failed', msg.region);
      settle();
      return false;
    }
  }

  // ---- wiring ------------------------------------------------------------------------------------------------------

  /** Every /healthz body the page reads (ui/buildGuard.js). */
  function onHealth(h) {
    confirmed = true;
    // (fork) regions first; else one server's own socket host
    const next = parseConfig(h?.regions) ?? parseSocketHost(h?.socket);
    const changed = JSON.stringify(next) !== JSON.stringify(config);
    config = next;
    socketPass = next?.gated && typeof h?.socket?.pass === 'string' && PASS_RE.test(h.socket.pass) ? h.socket.pass : null;
    if (changed) write(local, K_CONFIG, next);
    if (!next) { current = null; return; }
    if (current == null) {
      // connected before the regions were known: to the page's own server, and that is where this token belongs
      current = next.self;
      try { rememberToken(identity.getToken(), current); } catch { /* none yet */ }
    }
    if (changed) emit();
    // (fork) one server: a socket opened on the page's host before its socket host was known (or before a pass came)
    // moves there; the same server, so the token and any seat stay valid. Never in a room, a queue or a match.
    if (next.single && asked && lastRoute?.direct !== true && isDirect(next.self) && !busy() && !inMatch() && crossing === 0) {
      current = next.self;
      net.switchServer();
      emit();
    }
    settle(); // a tab that asked for a region before the regions were known
    // once per page: a return visit re-measures in the background, the first visit measures at all
    if (!probedOnce) { probedOnce = true; void probe(); }
    // (fork) a browser that fell back from a socket host tries it again now, and every RECHECK_MS
    void recheck();
    scheduleRecheck();
  }

  /** @param {{ token?: string }} msg welcome */
  function onWelcome(msg) {
    everOnline = true;
    // (fork) the socket host answered: from now on a failure there is an outage
    if (lastRoute?.direct && lastRoute.id === current) { reached.add(current); if (directWatch?.id === current) endDirectWatch(); }
    welcomedAt = now();
    if (config && current) rememberToken(msg?.token, current);
    emit();
    setTimer(settle, SETTLE_GRACE_MS + 50);
  }

  /** The main socket's status (Net 'status'). */
  function onStatus(snap) {
    // (fork) a socket host this page never reached refuses outright: the region's host, before the region itself is
    // given up below. A silent one is the watch's (watchDirect).
    if (config && current && snap?.status === 'reconnecting' && lastRoute?.direct && lastRoute.id === current
      && !reached.has(current) && (snap.attempt ?? 0) >= FALLBACK_ATTEMPTS_FIRST && useProxy(current)) {
      endDirectWatch();
      emit();
      net.switchServer();
      return;
    }
    if (!config || !current || current === config.self || snap?.status !== 'reconnecting') return;
    // a seat outlives a short outage (the server keeps it for 10 minutes): in a room or a match, keep trying, as on one server
    if (everOnline && busy()) return;
    if ((snap.attempt ?? 0) < (everOnline ? FALLBACK_ATTEMPTS : FALLBACK_ATTEMPTS_FIRST)) return;
    const lost = current;
    const at = now();
    down.set(lost, at);
    // it may be back by then: measure again and go home, unless this page is in a room
    const retry = setTimer(() => { if (now() - at >= DOWN_MS) { void probe(); settle(); } }, DOWN_MS + 50);
    retry?.unref?.(); // (Node, in tests) nothing waits for it
    notify('down', lost);
    try { identity.clearToken(); } catch { /* none */ }
    everOnline = false;
    welcomedAt = 0;
    net.switchServer();
    emit();
  }

  /** The player's setting. Out of a room it applies now; in one, when they leave. @param {string} value 'auto' or an id */
  function setPreference(value) {
    write(local, K_PREF, value === 'auto' ? null : value);
    if (value === 'auto') void probe();
    settle();
    emit();
  }

  function snapshot() {
    return {
      // (fork) one server's socket host is no region: nothing of it is shown (route below still tells which host)
      enabled: !!config && !config.single,
      auto: !!config?.auto,
      list: config && !config.single ? config.list.map((r) => r.id) : [],
      current: config ? current ?? config.self : null,
      /** (fork) which host the socket uses for `current`: 'direct' (its socket host) or 'host' (the region's host) */
      route: config ? (isDirect(current ?? config.self) ? 'direct' : 'host') : null,
      home: home(),
      preference: pref(),
      forced: force(),
      /** what 自动 picks now (the last ping test's choice while it is usable, else the page's own server) */
      best: config ? (() => { const b = read(local, K_BEST); return b && usable(b) ? b : config.self; })() : null,
      /** the last ping test's round trips (ms) by region; Infinity: no answer; {} before the first */
      rtts: { ...lastRtts },
      measuring: !!probing,
    };
  }

  // ?region=<id> this tab only; ?region=auto ends it
  try {
    const asked = new URLSearchParams(deps.search || '').get('region');
    if (asked === 'auto') write(session, SS_FORCE, null);
    else if (asked && /^[a-z][a-z0-9-]{0,15}$/.test(asked)) write(session, SS_FORCE, asked);
  } catch { /* no URL parser */ }

  return {
    getUrl, home, join, follow, probe, measure, settle, onHealth, onWelcome, onStatus, setPreference, snapshot,
    /** main.js: what the store knows (busy, inMatch) and how to tell the player (notify). */
    configure(more) { Object.assign(deps, more); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Regions known and not given up: the settings list. */
    usable: () => (config && !config.single ? config.list.map((r) => r.id).filter(usable) : []),
  };
}
