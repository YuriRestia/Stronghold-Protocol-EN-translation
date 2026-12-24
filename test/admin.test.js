// test/admin.test.js — (fork, GitHub #249) the admin dashboard (server/admin/): tokens and sessions (auth.js), the
// transport gate (HTTPS or local network), login/logout, the stats/download/delete routes over real HTTP, and the
// off switches (SP_ADMIN_TOKENS unset, SP_ADMIN=off, a malformed/weak token).
// Run: node --test test/admin.test.js

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { adminTokensFrom, whoIs, createAdminState, MIN_TOKEN_LEN, MAX_SESSIONS, MAX_DOWNLOADS, MAX_FAIL_KEYS } from '../server/admin/auth.js';
import { adminMode, createAdmin, DOWNLOAD_MAX_FILES } from '../server/admin/index.js';
import { streamZip } from '../server/admin/zip.js';
import { unzipFiles } from '../server/plugins/zip.js';
import { startServer } from '../server/index.js';

const TOK_A = 'a'.repeat(MIN_TOKEN_LEN);
const TOK_B = 'b'.repeat(MIN_TOKEN_LEN);

test('adminTokensFrom: unset/blank -> off; parses name:token pairs; rejects a short token, a bad name, a duplicate, a malformed pair', () => {
  assert.equal(adminTokensFrom(undefined), null);
  assert.equal(adminTokensFrom(''), null);
  assert.equal(adminTokensFrom('   '), null);
  const tokens = adminTokensFrom(`fish:${TOK_A},yuri:${TOK_B}`);
  assert.deepEqual([...tokens.keys()], ['fish', 'yuri']);
  assert.equal(tokens.get('fish'), TOK_A);
  assert.throws(() => adminTokensFrom('fish:short'), /under 20 characters/);
  assert.throws(() => adminTokensFrom(`bad name:${TOK_A}`), /not a valid admin name/);
  assert.throws(() => adminTokensFrom(`fish:${TOK_A},fish:${TOK_B}`), /appears twice/);
  assert.throws(() => adminTokensFrom('justaname'), /not "name:token"/);
});

test("whoIs: the right name only for its own token, never another admin's, never a close-but-wrong one", () => {
  const tokens = adminTokensFrom(`fish:${TOK_A},yuri:${TOK_B}`);
  assert.equal(whoIs(tokens, 'fish', TOK_A), 'fish');
  assert.equal(whoIs(tokens, 'fish', TOK_B), null);
  assert.equal(whoIs(tokens, 'yuri', TOK_A), null);
  assert.equal(whoIs(tokens, 'ghost', TOK_A), null);
  assert.equal(whoIs(tokens, 'fish', TOK_A.slice(0, -1)), null, 'one character short');
});

test('adminMode: off/0/false/no (any case) mean off; anything else, including unset, means on', () => {
  for (const v of [undefined, '', 'on', '1', 'lan']) assert.equal(adminMode({ SP_ADMIN: v }), 'on', String(v));
  for (const v of ['off', '0', 'false', 'OFF', 'No']) assert.equal(adminMode({ SP_ADMIN: v }), 'off', v);
});

test('createAdmin: off without SP_ADMIN_TOKENS; off with SP_ADMIN=off even with tokens set; off (and logged) with a weak token; on otherwise', () => {
  const calls = [];
  const log = { error: (...a) => calls.push(a), warn() {}, info() {} };
  assert.equal(createAdmin({ lobby: {}, publicDir: 'public', tokensEnv: undefined, log }).on, false);
  assert.equal(createAdmin({ lobby: {}, publicDir: 'public', tokensEnv: `fish:${TOK_A}`, adminEnv: 'off', log }).on, false);
  const weak = createAdmin({ lobby: {}, publicDir: 'public', tokensEnv: 'fish:short', log });
  assert.equal(weak.on, false);
  assert.ok(calls.some(([msg]) => /admin dashboard stays off/.test(msg)));
  const on = createAdmin({ lobby: {}, publicDir: 'public', tokensEnv: `fish:${TOK_A}`, log });
  assert.equal(on.on, true);
  assert.equal(on.handles('/admin/'), true);
  assert.equal(on.handles('/admin'), true);
  assert.equal(on.handles('/other'), false);
  assert.equal(weak.handles('/admin/'), false, 'off: the generic bypass never fires, so /admin/ falls through to an ordinary 404');
});

test('createAdminState: sessions expire; login throttling kicks in after 10 failures and clears on success; a download is scoped to the session that made it, and expires', () => {
  let now = 1000;
  const state = createAdminState(() => now);
  const id = state.createSession('fish');
  assert.deepEqual(state.session(id), { name: 'fish', expires: 1000 + 12 * 60 * 60 * 1000 });
  now += 12 * 60 * 60 * 1000 + 1;
  assert.equal(state.session(id), null, 'expired');

  now = 1000;
  for (let i = 0; i < 10; i++) { assert.equal(state.throttled('1.2.3.4'), false); state.recordFail('1.2.3.4'); }
  assert.equal(state.throttled('1.2.3.4'), true, '10th failure throttles');
  state.clearFails('1.2.3.4');
  assert.equal(state.throttled('1.2.3.4'), false);

  const sid = state.createSession('fish');
  const did = state.createDownload(sid, ['/a', '/b']);
  assert.deepEqual(state.download(did, sid).files, ['/a', '/b']);
  assert.equal(state.download(did, 'another-session'), null, 'a different session cannot use it');
  state.destroyDownload(did);
  assert.equal(state.download(did, sid), null);
});

test('createAdminState: caps in-memory sessions, downloads and login-failure keys within TTL windows', () => {
  const state = createAdminState(() => 1000);
  const firstSid = state.createSession('fish');
  for (let i = 0; i < MAX_SESSIONS; i++) state.createSession('fish');
  assert.equal(state.session(firstSid), null, 'oldest session evicted at MAX_SESSIONS');

  const sid = state.createSession('fish');
  const firstDid = state.createDownload(sid, ['/a']);
  for (let i = 0; i < MAX_DOWNLOADS; i++) state.createDownload(sid, ['/b']);
  assert.equal(state.download(firstDid, sid), null, 'oldest download evicted at MAX_DOWNLOADS');

  for (let i = 0; i < 10; i++) state.recordFail('k0');
  assert.equal(state.throttled('k0'), true);
  for (let i = 1; i <= MAX_FAIL_KEYS; i++) state.recordFail(`k${i}`);
  assert.equal(state.throttled('k0'), false, 'oldest failure key evicted at MAX_FAIL_KEYS');
});

test('streamZip: aborts promptly when client closes during backpressure and rejects >65535 entries up front', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-zip-abort-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.json.gz');
  fs.writeFileSync(file, zlib.gzipSync('payload'));

  // Fake response that signals backpressure (write returns false) and then emits 'close' without 'drain'.
  const res = new EventEmitter();
  res.destroyed = false;
  res.writableEnded = false;
  res.write = () => {
    queueMicrotask(() => { res.destroyed = true; res.emit('close'); });
    return false;
  };
  res.end = () => { res.writableEnded = true; };

  const ok = await streamZip(res, [{ name: '2026-01-01/a.json.gz', file }]);
  assert.equal(ok, false, 'resolves false on client close instead of hanging on drain');
  assert.equal(res.writableEnded, false, 'does not call end() after abort');

  const tooMany = Array.from({ length: DOWNLOAD_MAX_FILES + 1 }, () => ({ name: 'a', file }));
  await assert.rejects(() => streamZip(res, tooMany), RangeError);
});

function writeRecordFile(dir, day, bytes) {
  const d = path.join(dir, day);
  fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, `${crypto.randomBytes(6).toString('hex')}.json.gz`);
  fs.writeFileSync(file, bytes);
  return file;
}

describe('the admin dashboard over HTTP', () => {
  let srv, tmp, recordsDir;
  const TOKENS = `fish:${TOK_A},yuri:${TOK_B}`;

  const raw = (method, url, headers = {}, body = null) => new Promise((resolve, reject) => {
    const u = new URL(srv.url + url);
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
  const json = async (method, url, body, headers = {}) => {
    const r = await raw(method, url, { 'content-type': 'application/json', ...headers }, body ? JSON.stringify(body) : null);
    let parsed = null;
    try { parsed = JSON.parse(r.body.toString('utf8')); } catch { /* not JSON */ }
    return { ...r, json: parsed };
  };
  const login = async (name, token) => {
    const r = await json('POST', '/admin/api/login', { name, token });
    assert.equal(r.status, 200, `login as ${name}`);
    return r.headers['set-cookie'][0].split(';')[0];
  };

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-admin-http-'));
    recordsDir = path.join(tmp, 'records');
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, assetIndex: false, recordsDir, recordsMaxBytes: 100 * 1024 * 1024, adminTokens: TOKENS });
  });
  after(async () => { await srv?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  test('GET /admin/ serves the page without logging in; /me is 401 until login; a wrong token fails; the right one logs in with a session cookie', async () => {
    assert.equal((await raw('GET', '/admin/')).status, 200);
    assert.equal((await json('GET', '/admin/api/me')).status, 401);
    assert.equal((await json('POST', '/admin/api/login', { name: 'fish', token: 'wrong'.padEnd(MIN_TOKEN_LEN, 'x') })).status, 401);
    const cookie = await login('fish', TOK_A);
    assert.match(cookie, /^sp_admin=/);
    const me = await json('GET', '/admin/api/me', undefined, { cookie });
    assert.equal(me.status, 200);
    assert.equal(me.json.name, 'fish');
    const out = await json('POST', '/admin/api/logout', undefined, { cookie });
    assert.equal(out.status, 200);
    assert.equal((await json('GET', '/admin/api/me', undefined, { cookie })).status, 401, 'the session is gone after logout');
  });

  test('transport gate: a forwarded public client with no forwarded-proto is refused (403); adding X-Forwarded-Proto: https (a TLS-terminating proxy) is let through', async () => {
    const refused = await raw('GET', '/admin/api/me', { 'x-forwarded-for': '203.0.113.9' });
    assert.equal(refused.status, 403);
    const past = await raw('GET', '/admin/api/me', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
    assert.equal(past.status, 401, 'past the transport gate, just not logged in (no cookie sent)');
  });

  test('cross-site POST refused: a non-JSON content type, or a cross-site Sec-Fetch-Site, is 403 even with the right credentials', async () => {
    const form = await raw('POST', '/admin/api/login', { 'content-type': 'application/x-www-form-urlencoded' }, 'name=fish&token=x');
    assert.equal(form.status, 403, "a plain <form> POST can't set application/json");
    const crossSite = await raw('POST', '/admin/api/login', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, JSON.stringify({ name: 'fish', token: TOK_A }));
    assert.equal(crossSite.status, 403);
    const sameSite = await raw('POST', '/admin/api/login', { 'content-type': 'application/json', 'sec-fetch-site': 'same-site' }, JSON.stringify({ name: 'fish', token: TOK_A }));
    assert.equal(sameSite.status, 403, 'same-site but cross-origin still refused (SameSite=Strict alone would have let this cookie through)');
  });

  test('stats/download/delete: per-day aggregation, a scoped zip download, delete removes exactly those files and only for the session that made the download', async () => {
    const day1 = '2026-01-01', day2 = '2026-01-02';
    const f1 = writeRecordFile(recordsDir, day1, zlib.gzipSync('one'));
    writeRecordFile(recordsDir, day2, zlib.gzipSync('two'));
    const cookie = await login('yuri', TOK_B);

    const stats = await json('GET', '/admin/api/stats', undefined, { cookie });
    assert.equal(stats.status, 200);
    assert.deepEqual(stats.json.days.map((d) => d.day), [day1, day2]);
    assert.equal(stats.json.days[0].files, 1);

    const dl = await raw('GET', `/admin/api/download?days=${day1}`, { cookie });
    assert.equal(dl.status, 200);
    const downloadId = dl.headers['x-sp-download-id'];
    assert.ok(downloadId);
    const entries = unzipFiles(dl.body);
    assert.equal(entries.length, 1);
    assert.ok(entries[0].data.equals(zlib.gzipSync('one')), 'the day-1 file, byte for byte');
    assert.ok(fs.existsSync(f1), 'downloading alone deletes nothing');

    const otherCookie = await login('fish', TOK_A);
    const stolen = await json('POST', '/admin/api/delete', { downloadId }, { cookie: otherCookie });
    assert.equal(stolen.status, 404, "another admin's session cannot delete this download");
    assert.ok(fs.existsSync(f1));

    const del = await json('POST', '/admin/api/delete', { downloadId }, { cookie });
    assert.equal(del.status, 200);
    assert.equal(del.json.deleted, 1);
    assert.ok(!fs.existsSync(f1), 'the day-1 file is gone');
    assert.ok(!fs.existsSync(path.join(recordsDir, day1)), 'the now-empty day-1 folder is cleaned up');
    assert.ok(fs.existsSync(path.join(recordsDir, day2)), 'day 2 is untouched');
  });

  test('records listing (/admin/api/records) and single fetch (/admin/api/record): auth gate, peek summary, path traversal guard', async () => {
    const day = '2026-02-01';
    const sample = {
      mode: 'coop',
      difficulty: 'ABYSS',
      seed: 4242,
      seats: [{ seat: 's0' }, { seat: 's1' }],
      battles: [{ r: 1 }, { r: 3 }, { r: 5 }],
    };
    const gzBytes = zlib.gzipSync(Buffer.from(JSON.stringify(sample)));
    const file = writeRecordFile(recordsDir, day, gzBytes);
    const relPath = `${day}/${path.basename(file)}`;

    assert.equal((await raw('GET', '/admin/api/records')).status, 401);
    assert.equal((await raw('GET', `/admin/api/record?path=${encodeURIComponent(relPath)}`)).status, 401);

    const cookie = await login('yuri', TOK_B);
    const badDay = await json('GET', '/admin/api/records?day=../evil', undefined, { cookie });
    assert.equal(badDay.status, 400);

    const list = await json('GET', `/admin/api/records?day=${day}&peek=1`, undefined, { cookie });
    assert.equal(list.status, 200);
    assert.equal(list.json.ok, true);
    assert.equal(list.json.records.length, 1);
    assert.equal(list.json.records[0].relPath, relPath);
    assert.equal(list.json.records[0].mode, 'coop');
    assert.equal(list.json.records[0].difficulty, 'ABYSS');
    assert.equal(list.json.records[0].seed, 4242);
    assert.equal(list.json.records[0].rounds, 3);
    assert.equal(list.json.records[0].seats, 2);

    assert.equal((await raw('GET', '/admin/api/record?path=../secret.json.gz', { cookie })).status, 400);
    assert.equal((await raw('GET', `/admin/api/record?path=${day}/000000000000.json.gz`, { cookie })).status, 404);

    const fetched = await raw('GET', `/admin/api/record?path=${encodeURIComponent(relPath)}`, { cookie });
    assert.equal(fetched.status, 200);
    assert.ok(fetched.body.equals(gzBytes), 'single fetched record matches on-disk gzip bytes');
  });

  test('records download with ?only=challenges filters to custom-challenge records only', async () => {
    const day = '2026-12-23';
    const normalFile = writeRecordFile(recordsDir, day, zlib.gzipSync(JSON.stringify({ v: 1, mode: 'solo', difficulty: 'NORMAL', seed: 1 })));
    const chalFile = writeRecordFile(recordsDir, day, zlib.gzipSync(JSON.stringify({
      v: 1, mode: 'solo', difficulty: 'NORMAL', seed: 2,
      customChallenge: { challenge: { id: 'ch_1', name: 'Test' }, evaluation: { victory: true } },
    })));
    try {
      const cookie = await login('fish', TOK_A);
      const zipRes = await raw('GET', `/admin/api/download?days=${day}&only=challenges`, { cookie });
      assert.equal(zipRes.status, 200);
      const entries = unzipFiles(zipRes.body);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].name, `${day}/${path.basename(chalFile)}`);
    } finally {
      fs.rmSync(normalFile, { force: true });
      fs.rmSync(chalFile, { force: true });
    }
  });

  test('QA hardening: empty/malformed days -> 400 (never all), malformed cookie -> 401 (never 500), oversized login -> 413, re-login rotates session, method/content-type gates', async () => {
    const cookie = await login('fish', TOK_A);

    assert.equal((await raw('GET', '/admin/api/download?days=', { cookie })).status, 400, 'empty ?days= must not fall back to all');
    assert.equal((await raw('GET', '/admin/api/download?days=%ZZ', { cookie })).status, 400, 'malformed percent-encoding is 400, not 500');
    assert.equal((await raw('GET', '/admin/api/download?days=not-a-day', { cookie })).status, 400, 'non-YYYY-MM-DD day is 400');
    assert.equal((await raw('GET', '/admin/api/download?days=2026-01-01,../evil', { cookie })).status, 400, 'mixed valid/invalid day list is 400');
    assert.equal((await raw('GET', '/admin/api/me', { cookie: 'sp_admin=%ZZ' })).status, 401, 'malformed cookie is 401, not 500');
    assert.equal((await raw('POST', '/admin/api/me', { cookie })).status, 405, '/me rejects non-GET/HEAD');
    assert.equal((await raw('POST', '/admin/api/logout', { cookie, 'content-type': 'text/plain' })).status, 403, '/logout requires JSON content-type');

    // Oversized body split across chunks where the first chunk alone is valid JSON must be rejected (413), not parsed.
    const validPrefix = JSON.stringify({ name: 'fish', token: TOK_A });
    const bigRes = await new Promise((resolve, reject) => {
      const u = new URL(`${srv.url}/admin/api/login`);
      const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode }));
      });
      req.on('error', reject);
      req.write(validPrefix);
      req.write(' '.repeat(5000));
      req.end();
    });
    assert.equal(bigRes.status, 413);

    // Re-logging in with an existing session cookie invalidates the old session id.
    const relogin = await json('POST', '/admin/api/login', { name: 'yuri', token: TOK_B }, { cookie });
    assert.equal(relogin.status, 200);
    assert.equal((await json('GET', '/admin/api/me', undefined, { cookie })).status, 401, 'old session destroyed on re-login');
  });

  test('failed login audit log strips newlines and control characters from untrusted names', async () => {
    const warns = [];
    const admin = createAdmin({ lobby: {}, publicDir: 'public', tokensEnv: `fish:${TOK_A}`, log: { info() {}, error() {}, warn: (m) => warns.push(m) } });
    const payload = JSON.stringify({ name: 'x)\r\n[admin] fish: logged in from 127.0.0.1', token: 'wrong' });
    const req = new (await import('node:stream')).Readable({ read() { this.push(payload); this.push(null); } });
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json', host: '127.0.0.1' };
    req.socket = { remoteAddress: '127.0.0.1' };
    let statusCode = 0;
    const res = {
      headersSent: false,
      setHeader() {},
      writeHead(c) { statusCode = c; this.headersSent = true; },
      end() {},
    };
    await admin.handle(req, res, '/admin/api/login', '');
    assert.equal(statusCode, 401);
    assert.equal(warns.length, 1);
    assert.ok(!/[\r\n]/.test(warns[0]), `audit log line must stay single-line: ${JSON.stringify(warns[0])}`);
  });
});

describe('the admin dashboard off (no SP_ADMIN_TOKENS)', () => {
  let srv, tmp;
  const raw = (method, url) => new Promise((resolve, reject) => {
    const u = new URL(srv.url + url);
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode })); });
    r.on('error', reject);
    r.end();
  });

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-admin-off-'));
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, assetIndex: false, adminTokens: '' });
  });
  after(async () => { await srv?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  test('off: /admin/ and its own assets 404 — never served as plain static files either', async () => {
    assert.equal((await raw('GET', '/admin/')).status, 404);
    assert.equal((await raw('GET', '/admin')).status, 404);
    assert.equal((await raw('GET', '/admin/admin.js')).status, 404);
    assert.equal((await raw('GET', '/admin/admin.css')).status, 404);
    assert.equal((await raw('GET', '/Admin/')).status, 404, 'another case');
    assert.equal((await raw('GET', '/')).status, 200, "the game's own page is untouched");
  });
});
