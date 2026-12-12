// test/socket-pass.test.js — (fork) the pass for region hosts that skip the page's password (server/socketPass.js): the
// setting, the pass, the gate on a gated host's requests, /healthz, and a real server (page host, gated host, the link).
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';

import {
  socketPassConfigFrom, issueSocketPass, checkSocketPass, socketGateRefusal, socketPassReport, SOCKET_PASS_TTL_MS, SOCKET_GATE_HEADER,
} from '../server/socketPass.js';
import { regionConfigFrom } from '../server/regions.js';
import { SYNC_PATH } from '../server/peerLink.js';
import { healthReport, createRequestHandler } from '../server/http/routes.js';
import { attachWebSocket } from '../server/http/websocket.js';

const SECRET = 's'.repeat(40);
const NOW = 1_800_000_000_000;
const gated = () => ({ headers: { [SOCKET_GATE_HEADER]: '1' } });
const HEALTH = {
  startedAt: Date.now(), network: { connectionCount: 0 }, registry: { size: 0 }, lobby: { stats: () => ({}) },
  traffic: null, assetIndex: null, views: null, trusted: null,
};
const REGIONS = regionConfigFrom({ SP_REGIONS: 'sg=page.example.com,us=us.example.com', SP_REGION: 'sg', SP_REGION_SOCKETS: 'sg=sg.example.com' });

describe('the setting', () => {
  test('nothing set: off; /healthz and every request as before', () => {
    assert.equal(socketPassConfigFrom({}), null);
    assert.equal(socketPassReport(null), null);
    assert.equal(socketGateRefusal(null, { headers: {} }, ''), null);
    assert.equal(healthReport({ ...HEALTH, regions: REGIONS }).regions.pass, undefined);
  });

  test('a secret of 32 characters or more; a shorter one is ignored with a warning', () => {
    const warned = [];
    assert.deepEqual(socketPassConfigFrom({ SP_SOCKET_PASS_SECRET: SECRET }), { secret: SECRET });
    assert.equal(socketPassConfigFrom({ SP_SOCKET_PASS_SECRET: 'short' }, { warn: (t) => warned.push(t) }), null);
    assert.equal(warned.length, 1);
  });
});

describe('the pass', () => {
  test('valid until it expires, and only for the secret that signed it', () => {
    const pass = issueSocketPass(SECRET, NOW);
    assert.equal(checkSocketPass(SECRET, pass, NOW), true);
    assert.equal(checkSocketPass(SECRET, pass, NOW + SOCKET_PASS_TTL_MS - 1), true);
    assert.equal(checkSocketPass(SECRET, pass, NOW + SOCKET_PASS_TTL_MS), false, 'expired');
    assert.equal(checkSocketPass('t'.repeat(40), pass, NOW), false, 'another secret: a new secret voids every pass');
    assert.equal(checkSocketPass(null, pass, NOW), false, 'no secret: nothing is valid');
  });

  test('a changed expiry, a changed signature, a pass claiming a longer life or junk is refused', () => {
    const pass = issueSocketPass(SECRET, NOW);
    const [exp, sig] = pass.split('.');
    assert.equal(checkSocketPass(SECRET, `${(parseInt(exp, 36) + 1000).toString(36)}.${sig}`, NOW), false);
    assert.equal(checkSocketPass(SECRET, `${exp}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, NOW), false);
    assert.equal(checkSocketPass(SECRET, issueSocketPass(SECRET, NOW, 24 * 3600_000), NOW), false, 'longer than a pass lives');
    for (const junk of [undefined, '', 'x', `${exp}.`, `.${sig}`, `${exp}.${sig}.x`, 42]) assert.equal(checkSocketPass(SECRET, junk, NOW), false);
  });

  test('/healthz: a fresh pass in the regions report, never the secret; none without regions', () => {
    const report = healthReport({ ...HEALTH, regions: REGIONS, socketPass: { secret: SECRET } });
    assert.equal(checkSocketPass(SECRET, report.regions.pass, Date.now()), true);
    assert.equal(report.regions.list[0].socket, 'sg.example.com');
    assert.equal(JSON.stringify(report).includes(SECRET), false);
    assert.equal(healthReport({ ...HEALTH, socketPass: { secret: SECRET } }).regions, undefined);
  });
});

describe('the gate', () => {
  test('an unmarked request is never asked for a pass', () => {
    assert.equal(socketGateRefusal({ secret: SECRET }, { headers: {} }, ''), null);
  });

  test('a marked socket needs a valid pass; without the secret every marked socket is refused', () => {
    const pass = issueSocketPass(SECRET, NOW);
    assert.equal(socketGateRefusal({ secret: SECRET }, gated(), `pass=${encodeURIComponent(pass)}`, NOW), null);
    assert.equal(socketGateRefusal({ secret: SECRET }, gated(), '', NOW), 403);
    assert.equal(socketGateRefusal({ secret: SECRET }, gated(), `pass=${pass}`, NOW + SOCKET_PASS_TTL_MS), 403);
    assert.equal(socketGateRefusal(null, gated(), `pass=${pass}`, NOW), 403);
  });
});

describe('a real server', () => {
  const socketPass = { secret: SECRET };
  const served = [];
  const linked = [];
  const peer = { report: () => ({}), handleHttp: async (req, res) => { linked.push(req.method); res.writeHead(200); res.end('{}'); } };
  const handler = createRequestHandler({
    serveStatic: async (req, res, rawPath) => { served.push(rawPath); res.writeHead(200); res.end('page'); },
    health: { ...HEALTH, regions: REGIONS, socketPass, peer }, log: { error() {} },
  });
  const server = http.createServer(handler);
  attachWebSocket(server, {
    network: { admission: () => null, handleConnection: (ws) => ws.close() },
    log: { error() {} }, socketPass,
  });
  const ready = new Promise((done) => server.listen(0, '127.0.0.1', done));
  after(() => server.close());
  const base = () => `127.0.0.1:${server.address().port}`;
  const mark = { [SOCKET_GATE_HEADER]: '1' };

  const request = (path, { headers = {}, method = 'GET' } = {}) => new Promise((done, fail) => {
    const req = http.request(`http://${base()}${path}`, { headers, method }, (res) => { let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => done({ status: res.statusCode, body })); });
    req.on('error', fail);
    req.end();
  });
  const open = (path, headers = {}) => new Promise((done) => {
    const ws = new WebSocket(`ws://${base()}${path}`, { headers });
    ws.on('open', () => { done('open'); ws.close(); });
    ws.on('unexpected-response', (req, res) => { done(res.statusCode); req.destroy(); });
    ws.on('error', () => done('error'));
  });

  test('the page\'s host: page, /healthz and socket as before; /healthz hands out a pass', async () => {
    await ready;
    assert.equal((await request('/')).status, 200);
    assert.ok(JSON.parse((await request('/healthz')).body).regions.pass);
    assert.equal(await open('/ws'), 'open');
  });

  test('a gated host: no page, no /healthz, a socket only with a valid pass', async () => {
    await ready;
    const before = served.length;
    assert.equal((await request('/', { headers: mark })).status, 404);
    assert.equal((await request('/healthz', { headers: mark })).status, 404);
    assert.equal(served.length, before, 'nothing was served');
    assert.equal(await open('/ws', mark), 403);
    assert.equal(await open('/ws?pass=0.x', mark), 403);
    const pass = JSON.parse((await request('/healthz')).body).regions.pass;
    assert.equal(await open(`/ws?pass=${encodeURIComponent(pass)}`, mark), 'open');
  });

  test('the link between the servers passes the gate: it is signed with the peer secret (server/peerLink.js)', async () => {
    await ready;
    const n = linked.length;
    assert.equal((await request(SYNC_PATH, { headers: mark, method: 'POST' })).status, 200);
    assert.equal(linked.length, n + 1);
  });
});
