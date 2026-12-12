// test/regions.test.js — (fork) several servers, one game (DESIGN §8.7, §90.2): keys that name their server, the signed link,
// counts over it, key joins and matchmaking across two real server processes' worth of stack in this process.
import { describe, test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { startServer } from '../server/index.js';
import { StubMatch } from '../server/match/StubMatch.js';
import { TestClient } from './helpers/wsClient.js';
import { parseRegions, regionLetters, regionOfCode, regionSocketUrl } from '../shared/regions.js';
import { regionConfigFrom, regionConnectSources, regionsReport } from '../server/regions.js';
import { Net, NetError } from '../public/js/net.js';
import { createRegions } from '../public/js/regions.js';
import { GenerationWatch } from '../server/generation.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PeerLink, signBody, verifyBody, signTicket, verifyTicket, compatible, SYNC_PATH, PEER_FRESH_MS, peerRoomRow } from '../server/peerLink.js';
import { planCross } from '../server/crossMatch.js';
import { CODE_ALPHABET, ERR, MAX_SEATS, PROTOCOL_VERSION } from '../shared/constants.js';
import { siteCsp } from '../server/http/csp.js';

const SECRET = 'x'.repeat(40);
const quiet = { info() {}, warn() {}, debug() {}, error() {} };
const LIST = [{ id: 'sg', host: 'a.example' }, { id: 'us', host: 'b.example' }];

describe('keys name their server', () => {
  test('two regions split the alphabet in half, and every letter names exactly one', () => {
    assert.equal(regionLetters(LIST, 'sg'), 'ABCDEFGHJKLM');
    assert.equal(regionLetters(LIST, 'us'), 'NPQRSTUVWXYZ');
    for (const c of CODE_ALPHABET) assert.equal(regionOfCode(`${c}AAA`, LIST), regionLetters(LIST, 'sg').includes(c) ? 'sg' : 'us');
  });

  test('a key in lower case or with spaces still names its server; a stray character names none', () => {
    assert.equal(regionOfCode(' nabc', LIST), 'us');
    assert.equal(regionOfCode('1ABC', LIST), null);
    assert.equal(regionOfCode('ABCD', []), null);
  });

  test('three regions leave no letter out', () => {
    const three = [...LIST, { id: 'eu', host: 'c.example' }];
    assert.equal(['sg', 'us', 'eu'].map((id) => regionLetters(three, id)).join(''), CODE_ALPHABET);
  });

  test('for any number of regions, the letters and the lookup agree, and no letter is left out', () => {
    for (let n = 2; n <= CODE_ALPHABET.length; n++) {
      const list = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, host: `h${i}.example` }));
      assert.equal(list.map((r) => regionLetters(list, r.id)).join(''), CODE_ALPHABET, `${n} regions`);
      for (const r of list) for (const c of regionLetters(list, r.id)) assert.equal(regionOfCode(`${c}AAA`, list), r.id, `${n} regions, ${c}`);
    }
  });

  test('parseRegions refuses anything it cannot use: one server, as without the setting', () => {
    assert.deepEqual(parseRegions('sg=a.example,us=b.example:8443').map((r) => r.host), ['a.example', 'b.example:8443']);
    for (const bad of ['', 'sg=a.example', 'sg=a.example,sg=b.example', 'sg=a.example,us=a.example', 'sg=a b,us=c', 'nonsense', null]) {
      assert.deepEqual(parseRegions(bad), [], String(bad));
    }
  });

  test('a socket uses wss from an https page, and ws for this machine', () => {
    assert.equal(regionSocketUrl('us.example', '/_build/g/_/ws', true), 'wss://us.example/_build/g/_/ws');
    assert.equal(regionSocketUrl('localhost:3001', '/ws', true), 'ws://localhost:3001/ws');
  });
});

describe('the operator\'s settings', () => {
  const env = { SP_REGIONS: 'sg=a.example,us=b.example', SP_REGION: 'us' };

  test('off without SP_REGIONS, and off with a region not in the list', () => {
    assert.equal(regionConfigFrom({}), null);
    assert.equal(regionConfigFrom({ ...env, SP_REGION: 'eu' }), null);
  });

  test('the first region is the arbiter; a server knows its own letters', () => {
    const c = regionConfigFrom(env);
    assert.equal(c.arbiter, 'sg');
    assert.equal(c.letters, 'NPQRSTUVWXYZ');
    assert.equal(c.auto, false);
  });

  test('cross-region matchmaking needs a long enough secret', () => {
    assert.equal(regionConfigFrom({ ...env, SP_CROSS_MATCH: '1' }).crossMatch, false);
    assert.equal(regionConfigFrom({ ...env, SP_CROSS_MATCH: '1', SP_PEER_SECRET: 'short' }).secret, null);
    assert.equal(regionConfigFrom({ ...env, SP_CROSS_MATCH: '1', SP_PEER_SECRET: SECRET }).crossMatch, true);
  });

  test('a page may reach the other regions\' sockets only, and /healthz never shows the secret', () => {
    const c = regionConfigFrom({ ...env, SP_PEER_SECRET: SECRET });
    assert.deepEqual(regionConnectSources(c), ['wss://a.example']);
    assert.equal(JSON.stringify(regionsReport(c)).includes(SECRET), false);
    assert.match(siteCsp('public', { connectSources: ['wss://a.example'] }), /connect-src 'self' wss:\/\/a\.example/);
    assert.match(siteCsp('public'), /connect-src 'self'[;"]?/);
  });
});

describe('signatures and tickets', () => {
  test('a body verifies only with its secret, its text and a recent time', () => {
    const now = 1_000_000;
    const sig = signBody(SECRET, now, 'body');
    assert.equal(verifyBody(SECRET, now, sig, 'body', now), true);
    assert.equal(verifyBody(SECRET, now, sig, 'other', now), false);
    assert.equal(verifyBody('y'.repeat(40), now, sig, 'body', now), false);
    assert.equal(verifyBody(SECRET, now, sig, 'body', now + 60_000), false);
    assert.equal(verifyBody(SECRET, 'x', sig, 'body', now), false);
    assert.equal(verifyBody(SECRET, now, undefined, 'body', now), false);
  });

  test('a ticket is refused when forged, edited or late', () => {
    const t = signTicket(SECRET, { rid: 'r', code: 'ABCD', exp: 2000 });
    assert.equal(verifyTicket(SECRET, t, 1000).rid, 'r');
    assert.equal(verifyTicket(SECRET, t, 3000), null);
    assert.equal(verifyTicket('y'.repeat(40), t, 1000), null);
    assert.equal(verifyTicket(SECRET, `A${t}`, 1000), null);
    for (const bad of [null, 5, '', 'nodot', '.']) assert.equal(verifyTicket(SECRET, bad, 1000), null);
  });

  test('servers on another generation, protocol or game data never share a match', () => {
    const a = { gen: 'g1', proto: 1, cs: 'c' };
    assert.equal(compatible(a, { ...a }), true);
    for (const b of [{ ...a, gen: 'g2' }, { ...a, proto: 2 }, { ...a, cs: 'd' }]) assert.equal(compatible(a, b), false);
    assert.equal(compatible(a, null), false);
  });
});

describe('planCross', () => {
  const room = (code, humans, wait = 20_000, bots = 0, difficulty = 'NORMAL') => ({ code, humans, bots, difficulty, wait });
  const solo = (id, wait = 20_000, difficulty = 'NORMAL') => ({ id, difficulty, wait });
  const plan = (sg, us, opts = {}) => planCross([{ id: 'sg', ...sg }, { id: 'us', ...us }], 1_000_000, { crossAfterMs: 15_000, ...opts });

  test('an exact fill across regions goes where most of the humans are', () => {
    const [p, ...rest] = plan({ rooms: [room('AAAA', 1)], solos: [] }, { rooms: [room('NNNN', 3)], solos: [] });
    assert.equal(rest.length, 0);
    assert.equal(p.target, 'us');
    assert.deepEqual(p.members.find((m) => m.region === 'sg').rooms, ['AAAA']);
  });

  test('a tie goes to the longest wait', () => {
    assert.equal(plan({ rooms: [room('AAAA', 2, 40_000)], solos: [] }, { rooms: [room('NNNN', 2, 20_000)], solos: [] })[0].target, 'sg');
    assert.equal(plan({ rooms: [room('AAAA', 2, 20_000)], solos: [] }, { rooms: [room('NNNN', 2, 40_000)], solos: [] })[0].target, 'us');
  });

  test('a search younger than the local-first wait stays out', () => {
    assert.deepEqual(plan({ rooms: [room('AAAA', 2, 14_000)], solos: [] }, { rooms: [room('NNNN', 2)], solos: [] }), []);
  });

  test('never a partial merge: nobody moves into a room that would not start', () => {
    assert.deepEqual(plan({ rooms: [room('AAAA', 1)], solos: [] }, { rooms: [room('NNNN', 1)], solos: [] }), []);
    assert.deepEqual(plan({ rooms: [room('AAAA', 3)], solos: [] }, { rooms: [room('NNNN', 3)], solos: [] }), []);
  });

  test('one region\'s own full plan is left to that region\'s matchmaker', () => {
    assert.deepEqual(plan({ rooms: [room('AAAA', 2), room('BBBB', 2)], solos: [] }, { rooms: [], solos: [] }), []);
  });

  test('different difficulties never meet', () => {
    assert.deepEqual(plan({ rooms: [room('AAAA', 2, 20_000, 0, 'HARD')], solos: [] }, { rooms: [room('NNNN', 2)], solos: [] }), []);
  });

  test('solos across regions make a room of four; bots count toward the fill', () => {
    const [p] = plan({ rooms: [], solos: [solo('a'), solo('b'), solo('c')] }, { rooms: [], solos: [solo('d')] });
    assert.equal(p.target, 'sg');
    assert.equal(p.members.reduce((n, m) => n + m.humans, 0), MAX_SEATS);
    const [q] = plan({ rooms: [room('AAAA', 1, 20_000, 2)], solos: [] }, { rooms: [], solos: [solo('d')] });
    assert.deepEqual(q.members.find((m) => m.region === 'us').solos, ['d']);
    assert.equal(q.target, 'sg'); // a tie of one human each: the longer wait, then the name
  });

  test('members already in a plan stay out of the next', () => {
    const busy = new Set(['room:AAAA']);
    assert.deepEqual(plan({ rooms: [room('AAAA', 2)], solos: [] }, { rooms: [room('NNNN', 2)], solos: [] }, { busy }), []);
  });
});

describe('only the current generation speaks for a region', () => {
  const config = (self) => ({ self, list: LIST, letters: regionLetters(LIST, self), arbiter: 'sg', auto: true, crossMatch: true, secret: SECRET, crossAfterMs: 0 });
  const link = (self, more = {}) => new PeerLink({ config: config(self), network: { connectionCount: 1 }, lobby: {}, log: quiet, ...more });

  test('a generation that is prepared or retiring posts nothing', async () => {
    let posts = 0;
    let active = false;
    const l = link('us', { isActive: () => active, fetch: async () => { posts++; return { ok: true, json: async () => ({ region: 'sg' }) }; } });
    l.tick();
    await new Promise((done) => setTimeout(done, 5));
    assert.equal(posts, 0);
    active = true;
    l.tick();
    await new Promise((done) => setTimeout(done, 5));
    assert.equal(posts, 1);
  });

  test('a generation is active only once players are sent to it, and until it retires', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-regions-'));
    const file = path.join(dir, 'generations.json');
    const write = (table) => fs.writeFileSync(file, JSON.stringify(table));
    const lobby = { retire() {}, stats: () => ({ humanMatches: 0 }) };
    const watch = new GenerationWatch({ gen: 'b', file, registry: { all: () => [] }, lobby, log: quiet });
    try {
      write({ current: 'a', gens: { a: { port: 1 }, b: { port: 2, prepared: true } } });
      await watch.check();
      assert.equal(watch.active(), false, 'prepared');
      assert.equal(watch.retiring, false, 'and it does not retire');
      write({ current: 'b', gens: { a: { port: 1, retiringSince: 1 }, b: { port: 2 } } });
      await watch.check();
      assert.equal(watch.active(), true, 'current');
      write({ current: 'c', gens: { b: { port: 2 }, c: { port: 3 } } });
      await watch.check();
      assert.equal(watch.active(), false, 'retiring');
    } finally {
      watch.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the room browser: the rooms of another region only while it is heard from and on this build, only their known fields', () => {
    let now = 1_000_000;
    const changed = [];
    const lobby = { largeRooms: true, ownRoomList: () => [], roomListChanged: () => changed.push(now) };
    const l = link('sg', { lobby, now: () => now });
    const row = { code: 'NPQR', host: 'Kal', seats: 2, capacity: 8, difficulty: 'HARD', squads: [1, 1], locked: true, at: 5, password: 'WXYZ', extra: 1 };
    l.onSync({ region: 'us', gen: null, proto: PROTOCOL_VERSION, cs: null, rooms: [row, { code: 'bad key!', seats: 1, capacity: 8 }] });
    assert.deepEqual(l.peerRooms(), [{ code: 'NPQR', host: 'Kal', seats: 2, capacity: 8, difficulty: 'HARD', squads: [1, 1], locked: true, at: 5, region: 'us' }]);
    assert.equal(changed.length, 1, 'the watchers hear of it');
    l.onSync({ region: 'us', gen: null, proto: PROTOCOL_VERSION, cs: null, rooms: [row] });
    assert.equal(changed.length, 1, 'nothing new: no resend');
    // another build: other rules, so its rooms are not offered here
    l.onSync({ region: 'us', gen: 'other', proto: PROTOCOL_VERSION, cs: null, rooms: [row] });
    assert.deepEqual(l.peerRooms(), []);
    assert.equal(changed.length, 2);
    // a link that went quiet: the list falls back to this server's rooms on the next tick
    l.onSync({ region: 'us', gen: null, proto: PROTOCOL_VERSION, cs: null, rooms: [row] });
    now += PEER_FRESH_MS + 1;
    l.tick();
    assert.deepEqual(l.peerRooms(), []);
    assert.equal(changed.at(-1), now);
    assert.equal(peerRoomRow({ code: 'NPQR', seats: 1.5, capacity: 8 }, 'us'), null);
    // (fork) a One for All room keeps its badge and a modded room its mark (the browser hides it from vanilla-only players)
    const marked = peerRoomRow({ ...row, oneForAll: true, modded: true }, 'us');
    assert.equal(marked.oneForAll, true);
    assert.equal(marked.modded, true);
    assert.deepEqual(Object.keys(peerRoomRow({ ...row, oneForAll: 'yes', modded: 1 }, 'us')).filter((k) => k === 'oneForAll' || k === 'modded'), [], 'only a real true');
    // this server's own rooms ride along with its state, for the other regions
    lobby.ownRoomList = () => [row];
    assert.deepEqual(l.state().rooms, [row]);
    lobby.largeRooms = false;
    assert.equal(l.state().rooms, null, 'none while Grand Alliances are off here');
  });

  test('a command planned for a generation that was replaced fails instead of reaching the new one', () => {
    const results = [];
    const l = link('sg');
    l.onResult = (region, r) => results.push([region, r]);
    l.onSync({ region: 'us', gen: 'old' });
    l.send('us', { id: 'p1', kind: 'move', member: 'us' });
    const reply = l.onSync({ region: 'us', gen: 'new' });
    assert.deepEqual(reply.cmds, []);
    assert.deepEqual(results, [['us', { id: 'p1', kind: 'move', ok: false, member: 'us' }]]);
    l.send('us', { id: 'p2', kind: 'move', member: 'us' });
    assert.deepEqual(l.onSync({ region: 'us', gen: 'new' }).cmds.map((c) => c.id), ['p2'], 'the same generation gets it');
  });
});

/**
 * Two regions in this process, each a full server joined by real HTTP. Starting one loads all the game data, so the tests
 * share one pair and set what they need here: `cross` is matchmaking on or off, `usGen` the US server's generation.
 */
let shared = null;
async function startPair() {
  const opts = { MatchClass: StubMatch, port: 0, host: '127.0.0.1', log: quiet, quiet: true, noticeFile: null, assetIndex: false, peerPollMs: 40, presencePollMs: 30, presenceRefreshMs: 0, matchTickMs: 20 };
  const config = (self, hosts) => ({ self, list: hosts, letters: regionLetters(hosts, self), arbiter: 'sg', auto: true, crossMatch: true, secret: SECRET, crossAfterMs: 0 });
  const sgConfig = config('sg', [{ id: 'sg', host: 'localhost:1' }, { id: 'us', host: 'localhost:2' }]);
  const sg = await startServer({ ...opts, regions: sgConfig });
  const usConfig = config('us', [{ id: 'sg', host: `localhost:${sg.port}` }, { id: 'us', host: 'localhost:2' }]);
  const us = await startServer({ ...opts, regions: usConfig });
  return { sg, us, sgConfig, usConfig };
}
async function twoRegions({ crossAfterMs = 0, cross = true, usGen = null, large = false } = {}) {
  shared ??= await startPair();
  const { sg, us, sgConfig } = shared;
  sgConfig.crossAfterMs = crossAfterMs;
  for (const s of [sg, us]) {
    s.lobby.largeRooms = large;
    s.lobby.crossTicket = cross ? (payload) => signTicket(SECRET, payload) : null;
    s.lobby.crossVerify = cross ? (ticket) => verifyTicket(SECRET, ticket, Date.now()) : null;
  }
  us.peer.gen = usGen;
  return { sg, us, close: async () => {} };
}

const open = new Set();
async function player(server, name) {
  const c = await TestClient.connect(`ws://127.0.0.1:${server.port}/ws`);
  open.add(c);
  const w = await c.hello(name);
  c.id = w.playerId;
  c.token = w.token;
  return c;
}
const ok = async (c, msg) => { const r = await c.request(msg); assert.equal(r.t, 'ok', `${msg.t}: ${JSON.stringify(r)}`); return r; };
/** A searching room of `n` humans on `server`. */
async function searching(server, n, tag) {
  const host = await player(server, `${tag}0`);
  await ok(host, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL' });
  const { code } = await host.waitFor('room.state', (s) => s.hostId === host.id);
  const members = [host];
  for (let i = 1; i < n; i++) {
    const c = await player(server, `${tag}${i}`);
    await ok(c, { t: 'room.join', code });
    await ok(c, { t: 'room.ready', ready: true });
    members.push(c);
  }
  await ok(host, { t: 'room.search', on: true });
  return { code, members };
}

describe('two servers', () => {
  afterEach(async () => {
    await Promise.all([...open].map((c) => c.terminate().catch(() => {})));
    open.clear();
    await new Promise((done) => setTimeout(done, 60)); // the servers see those sockets go before the next test searches
  });
  after(async () => { await Promise.all([shared?.sg.close(), shared?.us.close()]); shared = null; });

  test('each server\'s keys start with its own letters, and /healthz names the regions', async () => {
    const r = await twoRegions({ cross: false });
    try {
      for (const [server, letters] of [[r.sg, 'ABCDEFGHJKLM'], [r.us, 'NPQRSTUVWXYZ']]) {
        const c = await player(server, 'Doc');
        await ok(c, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL' });
        const { code } = await c.waitFor('room.state');
        assert.ok(letters.includes(code[0]), code);
      }
      const h = await (await fetch(`http://127.0.0.1:${r.us.port}/healthz`)).json();
      assert.equal(h.regions.self, 'us');
    } finally { await r.close(); }
  });

  test('a room is on one server only, whichever key was asked', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const a = await player(r.us, 'Host');
      await ok(a, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL' });
      const { code } = await a.waitFor('room.state');
      assert.equal(regionOfCode(code, [{ id: 'sg' }, { id: 'us' }]), 'us');
      const b = await player(r.us, 'Friend');
      await ok(b, { t: 'room.join', code });
      assert.equal((await r.sg.lobby.rooms.get(code)), undefined, 'the room is on one server only');
    } finally { await r.close(); }
  });

  test('sys.online adds the other server\'s players', async () => {
    const r = await twoRegions({ cross: false });
    try {
      await player(r.sg, 'A');
      await player(r.us, 'B');
      await player(r.us, 'C');
      const seen = await player(r.sg, 'D');
      const m = await seen.waitFor('sys.online', (x) => x.online === 4);
      assert.equal(m.online, 4);
      // each server's own count too (the lobby's tooltip), from either side of the link
      assert.deepEqual(m.regions, { sg: 2, us: 2 });
      const fromUs = await player(r.us, 'E');
      const byUs = await fromUs.waitFor('sys.online', (x) => x.online === 5);
      assert.deepEqual(byUs.regions, { sg: 2, us: 3 });
      const h = await (await fetch(`http://127.0.0.1:${r.us.port}/healthz`)).json();
      assert.equal(h.peer.up, true);
    } finally { await r.close(); }
  });

  test('a wrong signature is refused, and the link never takes an unsigned post', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const url = `http://127.0.0.1:${r.sg.port}${SYNC_PATH}`;
      assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 403);
      const at = Date.now();
      const body = JSON.stringify({ region: 'us' });
      assert.equal((await fetch(url, { method: 'POST', body, headers: { 'x-sp-peer-time': String(at), 'x-sp-peer-sig': signBody('z'.repeat(40), at, body) } })).status, 403);
      assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify({ region: 'sg' }), headers: { 'x-sp-peer-time': String(at), 'x-sp-peer-sig': signBody(SECRET, at, JSON.stringify({ region: 'sg' })) } })).status, 400, 'not from another region');
      assert.equal((await fetch(`http://127.0.0.1:${r.sg.port}${SYNC_PATH}`)).status, 404, 'GET is no route');
    } finally { await r.close(); }
  });

  test('searches on two servers that fill a room meet on the server with more humans, and it starts', async () => {
    const r = await twoRegions();
    try {
      const big = await searching(r.us, 3, 'U');
      const small = await searching(r.sg, 1, 'S');
      const mover = small.members[0];
      const move = await mover.waitFor('room.move');
      assert.equal(move.region, 'us');
      assert.equal(move.code, big.code);
      const closed = await mover.waitFor('room.closed');
      assert.equal(closed.reason, 'moved');
      const arrived = await player(r.us, 'S0');
      await ok(arrived, { t: 'room.join', code: move.code, ticket: move.ticket });
      await big.members[0].waitFor('room.state', (s) => s.inMatch === true);
      const state = await arrived.waitFor('room.state', (s) => s.inMatch === true);
      assert.equal(state.seats.filter((s) => s && !s.isBot).length, 4);
      assert.equal(r.sg.lobby.rooms.has(small.code), false, 'the source room is gone');
    } finally { await r.close(); }
  });

  test('a local fill comes first: nothing crosses while a search is younger than the wait', async () => {
    const r = await twoRegions({ crossAfterMs: 60_000 });
    try {
      const a = await searching(r.us, 2, 'U');
      await searching(r.sg, 2, 'S');
      await new Promise((ok_) => setTimeout(ok_, 300));
      assert.equal(a.members[0].inbox.some((m) => m.t === 'room.move'), false);
      assert.equal(r.us.lobby.rooms.get(a.code).reservations ?? null, null);
    } finally { await r.close(); }
  });

  test('held seats keep a stranger out, and a ticket from elsewhere is refused', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const lobby = r.us.lobby;
      lobby.crossTicket = (p) => signTicket(SECRET, p);
      lobby.crossVerify = (x) => verifyTicket(SECRET, x, Date.now());
      const room = await searching(r.us, 3, 'U');
      const held = lobby.crossReserve({ difficulty: 'NORMAL', rooms: [room.code], solos: [], humans: 1, bots: 0, ttlMs: 5000 });
      assert.equal(held.ok, true);
      const stranger = await player(r.us, 'X');
      const refused = await stranger.request({ t: 'room.join', code: room.code });
      assert.equal(refused.code, ERR.ROOM_FULL);
      const forged = await stranger.request({ t: 'room.join', code: room.code, ticket: signTicket('y'.repeat(40), { rid: held.rid, code: room.code, exp: Date.now() + 5000 }) });
      assert.equal(forged.code, ERR.ROOM_FULL);
      const other = signTicket(SECRET, { rid: 'nope', code: room.code, exp: Date.now() + 5000 });
      assert.equal((await stranger.request({ t: 'room.join', code: room.code, ticket: other })).code, ERR.ROOM_FULL);
      await ok(stranger, { t: 'room.join', code: room.code, ticket: held.ticket });
      await room.members[0].waitFor('room.state', (s) => s.inMatch === true);
    } finally { await r.close(); }
  });

  test('a group that never arrives frees the seats, and the room searches on', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const lobby = r.us.lobby;
      lobby.crossTicket = (p) => signTicket(SECRET, p);
      lobby.crossVerify = (x) => verifyTicket(SECRET, x, Date.now());
      const room = await searching(r.us, 2, 'U');
      const held = lobby.crossReserve({ difficulty: 'NORMAL', rooms: [room.code], solos: [], humans: 1, bots: 1, ttlMs: 10 });
      assert.equal(held.ok, true);
      const target = lobby.rooms.get(room.code);
      assert.equal(target.seats.filter((s) => s?.isBot).length, 1, 'the group\'s AI seat is there at once');
      await room.members[0].waitFor('room.state', (s) => s.seats.filter(Boolean).length === 2 && !target.reservations);
      assert.equal(target.searching, true);
      assert.equal(target.seats.filter((s) => s?.isBot).length, 0, 'it leaves with the reservation');
    } finally { await r.close(); }
  });

  test('a plan refuses when a member stopped waiting, before anything moves', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const lobby = r.us.lobby;
      lobby.crossTicket = (p) => signTicket(SECRET, p);
      const room = await searching(r.us, 2, 'U');
      await ok(room.members[0], { t: 'room.search', on: false });
      assert.equal(lobby.crossReserve({ difficulty: 'NORMAL', rooms: [room.code], solos: [], humans: 2, bots: 0, ttlMs: 5000 }).ok, false);
      assert.equal(lobby.crossMove({ region: 'sg', code: 'AAAA', ticket: 't', rooms: [room.code], solos: [] }).ok, false);
      assert.equal(lobby.rooms.has(room.code), true);
    } finally { await r.close(); }
  });

  test('a source that gained a Doctor since the plan refuses the move, so nobody is left without a room', async () => {
    const r = await twoRegions({ cross: false });
    try {
      const lobby = r.us.lobby;
      const room = await searching(r.us, 2, 'U');
      assert.equal(lobby.crossMove({ region: 'sg', code: 'AAAA', ticket: 't', rooms: [room.code], solos: [], humans: 1, bots: 0 }).ok, false);
      assert.equal(lobby.rooms.has(room.code), true);
      assert.equal(room.members[0].inbox.some((m) => m.t === 'room.move'), false);
      assert.equal(lobby.crossMove({ region: 'sg', code: 'AAAA', ticket: 't', rooms: [room.code], solos: [], humans: 2, bots: 1 }).ok, false, 'an AI seat counts too');
      assert.equal(lobby.crossMove({ region: 'sg', code: 'AAAA', ticket: 't', rooms: [room.code], solos: [], humans: 2, bots: 0 }).ok, true, 'as planned, it goes');
    } finally { await r.close(); }
  });

  test('the real client joining across: the second socket is replaced and the seat never shows as gone', async () => {
    const r = await twoRegions({ cross: false });
    const memory = (seed = {}) => {
      const m = new Map(Object.entries(seed));
      return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    };
    const cfg = { self: 'sg', list: [{ id: 'sg', host: `127.0.0.1:${r.sg.port}` }, { id: 'us', host: `127.0.0.1:${r.us.port}` }], auto: false };
    const identity = { t: null, getToken() { return this.t; }, getTokenClaim: () => ({ noReplace: false }), clearToken() { this.t = null; }, saveToken(x) { this.t = x; }, loadName: () => 'Joiner' };
    const probes = [];
    const net = new Net({ getToken: () => identity.getToken(), getTokenClaim: () => identity.getTokenClaim(), getUrl: () => regions.getUrl(), p2p: { enabled: false } });
    const regions = createRegions({
      net, identity, local: memory({ 'sp.regions': JSON.stringify(cfg) }), session: memory(), search: '', socketPath: () => '/ws', secure: () => false,
      makeNet: (url) => { const p = new Net({ url, p2p: { enabled: false } }); probes.push(p); return p; }, makeError: (code) => new NetError(code),
    });
    try {
      const host = await player(r.us, 'Host');
      await ok(host, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL' });
      const { code } = await host.waitFor('room.state');
      await new Promise((done) => {
        net.on('welcome', (m) => { identity.saveToken(m.token); regions.onWelcome(m); done(); });
        net.setName('Joiner');
      });
      assert.equal(regions.snapshot().current, 'sg');
      await regions.join('room.join', { code });
      assert.equal(regions.snapshot().current, 'us');
      assert.equal(net.status, 'online');
      assert.equal(probes.length, 1);
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(probes[0].status, 'closed', 'the second socket is gone');
      const seat = r.us.lobby.rooms.get(code).seatOf(net.playerId);
      assert.ok(seat, 'the main socket holds the seat the second socket took');
      assert.equal(seat.connected, true);
      const gone = host.inbox.filter((m) => m.t === 'room.state').flatMap((m) => m.seats).filter((s) => s && s.name === 'Joiner' && s.connected === false);
      assert.deepEqual(gone, [], 'nobody saw the seat drop');
    } finally {
      net.close();
      for (const p of probes) p.close();
      await r.close();
    }
  });

  // Player report 2026-11-27: Clementia (a 自选 pick) missing after a cross-region match. The joining socket has no token,
  // so the target seats a new session, and the match starts on that join — before the main socket's welcome resends. The
  // home server signs the settings it holds into room.move (Lobby.crossCarry); the page hands them back in its join.
  test('a queued Doctor moved to another server brings its settings: the match it fills starts with its 自选 picks and card', async () => {
    const r = await twoRegions();
    const memory = (seed = {}) => {
      const m = new Map(Object.entries(seed));
      return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    };
    const cfg = { self: 'sg', list: [{ id: 'sg', host: `127.0.0.1:${r.sg.port}` }, { id: 'us', host: `127.0.0.1:${r.us.port}` }], auto: false };
    const identity = { t: null, getToken() { return this.t; }, getTokenClaim: () => ({ noReplace: false }), clearToken() { this.t = null; }, saveToken(x) { this.t = x; }, loadName: () => 'Mover' };
    const probes = [];
    const PICKS = { chess_char_6_diy1_a: { charId: 'char_4231_clemnt', skillIndex: 0 } };
    const net = new Net({ getToken: () => identity.getToken(), getTokenClaim: () => identity.getTokenClaim(), getUrl: () => regions.getUrl(), p2p: { enabled: false } });
    const regions = createRegions({
      net, identity, local: memory({ 'sp.regions': JSON.stringify(cfg) }), session: memory(), search: '', socketPath: () => '/ws', secure: () => false,
      makeNet: (url) => { const p = new Net({ url, p2p: { enabled: false } }); probes.push(p); return p; }, makeError: (code) => new NetError(code),
      busy: () => true, // in the queue: the socket stays where it is until the move
    });
    try {
      const room = await searching(r.us, 3, 'D');
      await new Promise((done) => {
        net.on('welcome', (m) => { identity.saveToken(m.token); regions.onWelcome(m); done(); });
        net.setName('Mover');
      });
      // what the page's syncs sent its own server long before the move
      await net.request('room.diy', { picks: PICKS });
      await net.request('room.card', { charId: 'char_4231_clemnt' });
      let move = null;
      net.on('room.move', (m) => { move = m; regions.follow(m); });
      await net.request('queue.join', { difficulty: 'NORMAL' });
      const target = r.us.lobby.rooms.get(room.code);
      for (let i = 0; i < 100 && !target.match; i++) await new Promise((done) => setTimeout(done, 50));
      assert.equal(typeof move?.carry, 'string', 'room.move carries the signed settings');
      assert.ok(target.match, 'the moved Doctor filled the room and it started');
      const moved = [...target.match.players.values()].find((p) => p.name === 'Mover');
      assert.ok(moved, 'the moved Doctor plays');
      assert.deepEqual(moved.diy, { chess_char_6_diy1_a: { charId: 'char_4231_clemnt', skillIndex: 0, uniEquipId: null } }, 'the picks reached the match');
      assert.equal(target.seatOf(moved.playerId).card, 'char_4231_clemnt', 'and the seat card');
    } finally {
      net.close();
      for (const p of probes) p.close();
      await r.close();
    }
  });

  test('a queued Doctor moves with a ticket and leaves the queue', async () => {
    const r = await twoRegions();
    try {
      const room = await searching(r.us, 3, 'U');
      const solo = await player(r.sg, 'Solo');
      await ok(solo, { t: 'queue.join', difficulty: 'NORMAL' });
      const move = await solo.waitFor('room.move');
      assert.equal(move.code, room.code);
      const q = await solo.waitFor('queue.state', (m) => m.queued === false);
      assert.equal(q.placed, true);
    } finally { await r.close(); }
  });

  test('the Grand Alliance browser lists the rooms of both servers, each naming its server; a locked one on the other server takes its password', async () => {
    const r = await twoRegions({ cross: false, large: true });
    try {
      const sgHost = await player(r.sg, 'SgHost');
      await ok(sgHost, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8 });
      const sgCode = (await sgHost.waitFor('room.state')).code;
      const usHost = await player(r.us, 'UsHost');
      await ok(usHost, { t: 'room.create', mode: 'coop', difficulty: 'HARD', capacity: 8, password: 'WXYZ' });
      const usCode = (await usHost.waitFor('room.state')).code;
      for (const [server, name] of [[r.sg, 'SgWatch'], [r.us, 'UsWatch']]) {
        const w = await player(server, name);
        await ok(w, { t: 'rooms.watch', on: true });
        const list = await w.waitFor('rooms.list', (m) => m.rooms.length === 2, 3000);
        const by = Object.fromEntries(list.rooms.map((x) => [x.code, x]));
        assert.equal(by[sgCode].region, 'sg', `${name}: the Singapore room`);
        assert.equal(by[usCode].region, 'us', `${name}: the US room`);
        assert.equal(by[usCode].locked, true);
        assert.equal(by[usCode].host, 'UsHost');
        assert.ok(!JSON.stringify(list).includes('WXYZ'), 'never the password');
        assert.ok(list.rooms.every((x) => !('at' in x)), 'no server times for pages');
      }
      // Join from the list: the key names the US server (public/js/regions.js join), which asks for the password
      assert.equal(regionOfCode(usCode, [{ id: 'sg' }, { id: 'us' }]), 'us');
      const guest = await player(r.us, 'Guest');
      const refused = await guest.request({ t: 'room.join', code: usCode });
      assert.equal(refused.code, ERR.ROOM_LOCKED);
      await ok(guest, { t: 'room.join', code: usCode, password: 'WXYZ' });
      // a started or full room leaves both lists
      await ok(usHost, { t: 'room.setLock', on: false });
      const sgWatch = await player(r.sg, 'SgWatch2');
      await ok(sgWatch, { t: 'rooms.watch', on: true });
      await sgWatch.waitFor('rooms.list', (m) => m.rooms.some((x) => x.code === usCode && x.seats === 2 && !x.locked), 3000);
    } finally { await r.close(); }
  });

  test('a One for All Grand Alliance takes a One for All Doctor queued on the other server, and starts as One for All', async () => {
    const r = await twoRegions({ large: true });
    try {
      const host = await player(r.sg, 'OfaHost');
      await ok(host, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8, password: 'ABCD', oneForAll: true });
      const { code } = await host.waitFor('room.state', (s) => s.hostId === host.id);
      for (let i = 1; i < 7; i++) {
        const c = await player(r.sg, `Ofa${i}`);
        await ok(c, { t: 'room.join', code, password: 'ABCD' });
        await ok(c, { t: 'room.ready', ready: true });
      }
      await ok(host, { t: 'room.search', on: true });
      // a Doctor who opted in to Grand Alliances but not to One for All is never placed there
      const plain = await player(r.us, 'Plain');
      await ok(plain, { t: 'queue.join', difficulty: 'NORMAL', large: true });
      await new Promise((done) => setTimeout(done, 300));
      assert.equal(plain.inbox.some((m) => m.t === 'room.move'), false);
      await plain.terminate();
      const solo = await player(r.us, 'OfaSolo');
      await ok(solo, { t: 'queue.join', difficulty: 'NORMAL', large: true, oneForAll: true });
      const move = await solo.waitFor('room.move', undefined, 3000);
      assert.equal(move.region, 'sg');
      assert.equal(move.code, code);
      const arrived = await player(r.sg, 'OfaSolo');
      await ok(arrived, { t: 'room.join', code: move.code, ticket: move.ticket, ...(Number.isInteger(move.squad) ? { squad: move.squad } : {}) });
      const state = await host.waitFor('room.state', (s) => s.inMatch === true, 3000);
      assert.equal(state.oneForAll, true);
      assert.equal(state.seats.filter(Boolean).length, 8);
    } finally { await r.close(); }
  });

  test('(2026-12-12) Grand Alliances fill partly across servers: a Doctor joins one of 6, two rooms of 3 merge, and each searches on', async () => {
    const r = await twoRegions({ large: true });
    /** A searching Grand Alliance of n humans in squad A, password ABCD. */
    const ga = async (server, n, tag) => {
      const host = await player(server, `${tag}0`);
      await ok(host, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8, password: 'ABCD' });
      const { code } = await host.waitFor('room.state', (s) => s.hostId === host.id);
      const members = [host];
      for (let i = 1; i < n; i++) {
        const c = await player(server, `${tag}${i}`);
        await ok(c, { t: 'room.join', code, password: 'ABCD' });
        await ok(c, { t: 'room.ready', ready: true });
        members.push(c);
      }
      await ok(host, { t: 'room.search', on: true });
      return { code, members };
    };
    const follow = async (server, mover, name) => {
      const move = await mover.waitFor('room.move', undefined, 3000);
      assert.equal(move.region, server === r.sg ? 'sg' : 'us');
      const c = await player(server, name);
      await ok(c, { t: 'room.join', code: move.code, ticket: move.ticket, ...(Number.isInteger(move.squad) ? { squad: move.squad } : {}) });
      return move;
    };
    try {
      const six = await ga(r.sg, 6, 'P');
      const solo = await player(r.us, 'PSolo');
      await ok(solo, { t: 'queue.join', difficulty: 'NORMAL', large: true });
      const move = await follow(r.sg, solo, 'PSolo');
      assert.equal(move.code, six.code);
      const room = r.sg.lobby.rooms.get(six.code);
      await six.members[0].waitFor('room.state', (s) => s.seats.filter(Boolean).length === 7, 3000);
      assert.equal(room.searching, true, 'it searches on for the last seat');
      assert.equal(room.match ?? null, null);
      assert.equal(r.sg.lobby.crossDigest().rooms.find((x) => x.code === six.code).crossed, true, 'it holds a Doctor who crossed');
      for (const c of six.members) await c.terminate();
      await new Promise((done) => setTimeout(done, 100));
      for (const rm of [...r.sg.lobby.rooms.values()]) r.sg.lobby.disposeRoom(rm, 'test');

      const a = await ga(r.sg, 3, 'Q');
      const b = await ga(r.us, 3, 'R');
      const mv = await b.members[0].waitFor('room.move', undefined, 3000);
      assert.equal(mv.region, 'sg', 'the longer search hosts');
      assert.equal(mv.code, a.code);
      for (const [i, c] of b.members.entries()) {
        const m = i === 0 ? mv : await c.waitFor('room.move', undefined, 3000);
        const n = await player(r.sg, `R${i}`);
        await ok(n, { t: 'room.join', code: m.code, ticket: m.ticket, ...(Number.isInteger(m.squad) ? { squad: m.squad } : {}) });
      }
      const state = await a.members[0].waitFor('room.state', (s) => s.seats.filter(Boolean).length === 6, 3000);
      assert.deepEqual([state.seats.slice(0, 4).filter(Boolean).length, state.seats.slice(4).filter(Boolean).length], [3, 3], 'each squad whole');
      assert.equal(r.sg.lobby.rooms.get(a.code).searching, true);
    } finally { await r.close(); }
  });

  test('the other server\'s One for All and modded Grand Alliances keep their marks in the browser', async () => {
    const r = await twoRegions({ cross: false, large: true });
    try {
      const ofaHost = await player(r.sg, 'OfaMark');
      await ok(ofaHost, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8, oneForAll: true });
      const ofa = (await ofaHost.waitFor('room.state', (s) => s.hostId === ofaHost.id)).code;
      const modHost = await player(r.sg, 'ModMark');
      await ok(modHost, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8 });
      const mod = (await modHost.waitFor('room.state', (s) => s.hostId === modHost.id)).code;
      await ok(modHost, { t: 'room.setLock', on: false, kind: 'modded' });
      const w = await player(r.us, 'MarkWatch');
      await ok(w, { t: 'rooms.watch', on: true });
      const list = await w.waitFor('rooms.list', (m) => m.rooms.some((x) => x.code === ofa) && m.rooms.some((x) => x.code === mod && x.modded), 3000);
      assert.equal(list.rooms.find((x) => x.code === ofa).oneForAll, true);
      assert.equal(list.rooms.find((x) => x.code === mod).region, 'sg');
    } finally { await r.close(); }
  });

  test('seats held for a group from the other server show as taken in the Grand Alliance browser', async () => {
    const r = await twoRegions({ cross: false, large: true });
    try {
      const host = await player(r.sg, 'HeldHost');
      await ok(host, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8 });
      const { code } = await host.waitFor('room.state', (s) => s.hostId === host.id);
      const room = r.sg.lobby.rooms.get(code);
      room.reservations = [{ id: 'held', seats: 2, total: 2, bots: [], exp: Date.now() + 60_000, squads: [1, 1] }];
      r.sg.lobby.broadcastState(room);
      const w = await player(r.us, 'HeldWatch');
      await ok(w, { t: 'rooms.watch', on: true });
      const list = await w.waitFor('rooms.list', (m) => m.rooms.some((x) => x.code === code && x.seats === 3), 3000);
      assert.deepEqual(list.rooms.find((x) => x.code === code).squads, [2, 1]);
      // held up to the last seat: the room leaves the list, as a full one does
      room.reservations = [{ id: 'held', seats: 7, total: 7, bots: [], exp: Date.now() + 60_000, squads: [3, 4] }];
      r.sg.lobby.broadcastState(room);
      await w.waitFor('rooms.list', (m) => !m.rooms.some((x) => x.code === code), 3000);
      room.reservations = null;
    } finally { await r.close(); }
  });

  test('a peer on another build, or none, leaves the Grand Alliance browser with the rooms of this server', async () => {
    const r = await twoRegions({ cross: false, large: true, usGen: 'other-gen' });
    try {
      const usHost = await player(r.us, 'UsHost');
      await ok(usHost, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8 });
      const sgHost = await player(r.sg, 'SgHost');
      await ok(sgHost, { t: 'room.create', mode: 'coop', difficulty: 'NORMAL', capacity: 8 });
      const sgCode = (await sgHost.waitFor('room.state')).code;
      await new Promise((done) => setTimeout(done, 200)); // several posts of the link
      const w = await player(r.sg, 'Watch');
      await ok(w, { t: 'rooms.watch', on: true });
      const list = await w.waitFor('rooms.list');
      // (the shared pair may still hold an earlier test's Singapore rooms)
      assert.ok(list.rooms.some((x) => x.code === sgCode));
      assert.deepEqual(list.rooms.filter((x) => x.region !== 'sg'), [], 'no room of the US server on another build');
    } finally { await r.close(); }
  });

  test('a server on another generation is left out of the plans; each stays local', async () => {
    const r = await twoRegions({ usGen: 'other-gen' });
    try {
      const a = await searching(r.us, 2, 'U');
      await searching(r.sg, 2, 'S');
      await new Promise((ok_) => setTimeout(ok_, 300));
      assert.equal(a.members[0].inbox.some((m) => m.t === 'room.move'), false);
    } finally { await r.close(); }
  });
});

describe('no link', () => {
  test('without a secret a server has regions and keys but no link, and the sync path is no route', async () => {
    const server = await startServer({ MatchClass: StubMatch, port: 0, host: '127.0.0.1', log: quiet, quiet: true, noticeFile: null, assetIndex: false,
      regions: { self: 'sg', list: LIST, letters: regionLetters(LIST, 'sg'), arbiter: 'sg', auto: false, crossMatch: false, secret: null, crossAfterMs: 0 } });
    try {
      const h = await (await fetch(`http://127.0.0.1:${server.port}/healthz`)).json();
      assert.equal(h.regions.self, 'sg');
      assert.equal(h.peer, undefined);
      assert.equal((await fetch(`http://127.0.0.1:${server.port}${SYNC_PATH}`, { method: 'POST', body: '{}' })).status, 405);
    } finally { await server.close(); }
  });
});
