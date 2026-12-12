// test/socket-host.test.js — (fork) one server's own socket host and its pass (server/socketHost.js): the operator's
// setting, the pass, the gate on the socket host's requests, /healthz and the page's connect-src, and a real server.
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';

import {
  socketHostConfigFrom, issueSocketPass, checkSocketPass, socketGateRefusal, socketHostConnectSources, socketHostReport,
  SOCKET_PASS_TTL_MS, SOCKET_GATE_HEADER,
} from '../server/socketHost.js';
import { regionConfigFrom } from '../server/regions.js';
import { healthReport, createRequestHandler } from '../server/http/routes.js';
import { attachWebSocket } from '../server/http/websocket.js';

const SECRET = 's'.repeat(40);
const NOW = 1_800_000_000_000;
const gated = (headers = {}) => ({ headers: { [SOCKET_GATE_HEADER]: '1', ...headers } });
const HEALTH = {
  startedAt: Date.now(), network: { connectionCount: 0 }, registry: { size: 0 }, lobby: { stats: () => ({}) },
  traffic: null, assetIndex: null, views: null, trusted: null,
};

describe('the operator\'s setting', () => {
  test('nothing set: off, and /healthz, connect-src and every request are as before', () => {
    const c = socketHostConfigFrom({});
    assert.equal(c, null);
    assert.deepEqual(socketHostConnectSources(c), []);
    assert.equal(socketHostReport(c), null);
    assert.equal(socketGateRefusal(c, { headers: {} }, ''), null);
  });

  test('a host, with and without a secret; a short secret or a bad host is ignored with a warning', () => {
    const warned = [];
    const log = { warn: (t) => warned.push(t) };
    assert.deepEqual(socketHostConfigFrom({ SP_SOCKET_HOST: 'play.example.com' }), { host: 'play.example.com', secret: null });
    assert.deepEqual(socketHostConfigFrom({ SP_SOCKET_HOST: 'play.example.com', SP_SOCKET_PASS_SECRET: SECRET }), { host: 'play.example.com', secret: SECRET });
    assert.deepEqual(socketHostConfigFrom({ SP_SOCKET_HOST: 'play.example.com', SP_SOCKET_PASS_SECRET: 'short' }, log), { host: 'play.example.com', secret: null });
    assert.equal(socketHostConfigFrom({ SP_SOCKET_HOST: 'not a host' }, log), null);
    assert.equal(warned.length, 2);
  });

  test('with regions it is ignored: their socket hosts come from SP_REGION_SOCKETS, so live is unchanged', () => {
    const warned = [];
    const regions = regionConfigFrom({ SP_REGIONS: 'sg=example.com,us=us.example.com', SP_REGION: 'sg', SP_REGION_SOCKETS: 'sg=sg.example.com' });
    const c = socketHostConfigFrom({ SP_SOCKET_HOST: 'play.example.com' }, { warn: (t) => warned.push(t) }, { regions });
    assert.equal(c, null);
    assert.equal(warned.length, 1);
    const report = healthReport({ ...HEALTH, regions, socketHost: c });
    assert.equal(report.socket, undefined);
    assert.equal(report.regions.list[0].socket, 'sg.example.com');
  });

  test('the page may reach the socket host: wss, or ws for a local one', () => {
    assert.deepEqual(socketHostConnectSources({ host: 'play.example.com', secret: null }), ['wss://play.example.com']);
    assert.deepEqual(socketHostConnectSources({ host: 'localhost:3001', secret: null }), ['ws://localhost:3001']);
  });
});

describe('the pass', () => {
  test('valid until it expires, and only for the secret that signed it', () => {
    const pass = issueSocketPass(SECRET, NOW);
    assert.equal(checkSocketPass(SECRET, pass, NOW), true);
    assert.equal(checkSocketPass(SECRET, pass, NOW + SOCKET_PASS_TTL_MS - 1), true);
    assert.equal(checkSocketPass(SECRET, pass, NOW + SOCKET_PASS_TTL_MS), false, 'expired');
    assert.equal(checkSocketPass('t'.repeat(40), pass, NOW), false, 'another secret');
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

  test('/healthz carries the host and a fresh pass, never the secret', () => {
    const report = healthReport({ ...HEALTH, socketHost: { host: 'play.example.com', secret: SECRET } });
    assert.equal(report.socket.host, 'play.example.com');
    assert.equal(checkSocketPass(SECRET, report.socket.pass, Date.now()), true);
    assert.equal(JSON.stringify(report).includes(SECRET), false);
    assert.deepEqual(healthReport({ ...HEALTH, socketHost: { host: 'play.example.com', secret: null } }).socket, { host: 'play.example.com' });
  });
});

describe('the gate', () => {
  const config = { host: 'play.example.com', secret: SECRET };
  test('an unmarked request is never asked for a pass', () => {
    assert.equal(socketGateRefusal(config, { headers: {} }, ''), null);
  });

  test('a marked socket needs a valid pass; without the secret every marked socket is refused', () => {
    const pass = issueSocketPass(SECRET, NOW);
    assert.equal(socketGateRefusal(config, gated(), `pass=${encodeURIComponent(pass)}`, NOW), null);
    assert.equal(socketGateRefusal(config, gated(), '', NOW), 403);
    assert.equal(socketGateRefusal(config, gated(), `pass=${pass}`, NOW + SOCKET_PASS_TTL_MS), 403);
    assert.equal(socketGateRefusal({ host: 'play.example.com', secret: null }, gated(), `pass=${pass}`, NOW), 403);
    assert.equal(socketGateRefusal(null, gated(), `pass=${pass}`, NOW), 403);
  });
});

describe('a real server', () => {
  const socketHost = { host: 'play.example.com', secret: SECRET };
  const served = [];
  const connected = [];
  const handler = createRequestHandler({
    serveStatic: async (req, res, rawPath) => { served.push(rawPath); res.writeHead(200); res.end('page'); },
    health: { ...HEALTH, socketHost }, log: { error() {} },
  });
  const server = http.createServer(handler);
  attachWebSocket(server, {
    network: { admission: () => null, handleConnection: (ws) => { connected.push(ws); ws.close(); } },
    log: { error() {} }, socketHost,
  });
  const ready = new Promise((done) => server.listen(0, '127.0.0.1', done));
  after(() => server.close());
  const base = () => `127.0.0.1:${server.address().port}`;

  const get = (path, headers = {}) => new Promise((done, fail) => {
    http.get(`http://${base()}${path}`, { headers }, (res) => { let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => done({ status: res.statusCode, body })); }).on('error', fail);
  });
  const open = (path, headers = {}) => new Promise((done) => {
    const ws = new WebSocket(`ws://${base()}${path}`, { headers });
    ws.on('open', () => { done('open'); ws.close(); });
    ws.on('unexpected-response', (req, res) => { done(res.statusCode); req.destroy(); });
    ws.on('error', () => done('error'));
  });

  test('the page\'s host: page, /healthz and socket as before; /healthz hands out a pass', async () => {
    await ready;
    assert.equal((await get('/')).status, 200);
    const health = JSON.parse((await get('/healthz')).body);
    assert.equal(health.socket.host, 'play.example.com');
    assert.equal(await open('/ws'), 'open');
  });

  test('through the socket host\'s proxy: no page, no /healthz, a socket only with a valid pass', async () => {
    await ready;
    const mark = { [SOCKET_GATE_HEADER]: '1' };
    const before = served.length;
    assert.equal((await get('/', mark)).status, 404);
    assert.equal((await get('/healthz', mark)).status, 404);
    assert.equal(served.length, before, 'nothing was served');
    assert.equal(await open('/ws', mark), 403);
    assert.equal(await open('/ws?pass=0.x', mark), 403);
    const pass = JSON.parse((await get('/healthz')).body).socket.pass;
    const n = connected.length;
    assert.equal(await open(`/ws?pass=${encodeURIComponent(pass)}`, mark), 'open');
    assert.equal(connected.length, n + 1);
  });
});
