// Targeted tests for dev-only /dev/replay-record endpoint, security guards, .json / .json.gz extraction,
// multi-field Boss sibling pool simulation, LocalBossPool synchronization, and replay determinism.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { startServer } from '../../server/index.js';
import { getData } from '../../server/data.js';
import { DataSource, hasGeneratedData } from '../../server/sim/simdata.js';
import { createBattleFromSpec, LocalBossPool, resultDigest } from '../../server/sim/spec.js';
import {
  devReplayEnabled, createDevReplayHandler,
  DEV_RECORDS_PATH, DEV_LOADOUT_PATH, DEV_REMOTE_SERVERS_PATH, DEV_REMOTE_RECORDS_PATH, MAX_LOADOUT_BODY_BYTES,
} from '../../server/http/devReplay.js';
import { createAdmin } from '../../server/admin/index.js';
import { RecordStore } from '../../server/records.js';
import { inspectRecord, extractRecordBattle, parseRecordPayload, simulateMultiFieldBossPool } from '../../tools/replay-record.mjs';
import { createSiblingPoolDriver } from '../../public/dev/sandbox-match.js';
import { makeMatch } from './harness.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const HAS_DATA = hasGeneratedData();

function requestLocal(url, { method = 'POST', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}

test('devReplayEnabled stays off in production, SP_GEN, or packaged release markers', () => {
  assert.equal(devReplayEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(devReplayEnabled({ SP_GEN: 'gen_42' }), false);
  assert.equal(devReplayEnabled({ NODE_ENV: 'development' }), true);
  assert.equal(createDevReplayHandler({ env: { NODE_ENV: 'production' } }), null);
});

test('/dev/replay-record HTTP endpoint rejects non-POST / cross-site and extracts .json and .json.gz records', { skip: !HAS_DATA }, async () => {
  const raw = getData({ log: QUIET });
  const seats = [0, 1, 2, 3].map((i) => ({ seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true }));
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'FUNNY',
    seats,
    seed: 17,
    lobbyRules: { ccOzArts: 1, ccLockout: 1 },
    record: true,
    clientCombat: true,
    botRehearsal: 0,
    captureFrames: false,
  });
  h.m.start();
  h.run(() => h.ended != null, { maxSteps: 5e6 });
  assert.ok(h.ended?.record, 'recorded 4p match ended');
  const rec = parseRecordPayload(h.ended.record);
  const summary = inspectRecord(rec);
  assert.ok(summary.bossRound && summary.rounds.some((r) => r.r === summary.bossRound));

  const srv = await startServer({ port: 0, quiet: true, assetIndex: false, studio: false, admin: false });
  try {
    const endpoint = `${srv.url}/dev/replay-record`;

    // Method & CSRF guards
    const getRes = await requestLocal(endpoint, { method: 'GET' });
    assert.equal(getRes.status, 405);
    const csrfRes = await requestLocal(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ action: 'inspect', record: rec }),
    });
    assert.equal(csrfRes.status, 403);

    // .json.gz base64 inspect over HTTP
    const gzB64 = gzipSync(Buffer.from(JSON.stringify(rec))).toString('base64');
    const insRes = await requestLocal(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inspect', contentBase64: gzB64, gzip: true }),
    });
    assert.equal(insRes.status, 200);
    assert.equal(insRes.json.ok, true);
    assert.equal(insRes.json.summary.seed, 17);

    // Extract multi-field boss round & verify sibling boss pool simulation matches lockstep SharedBossPool
    const extRes = await requestLocal(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'extract', record: rec, round: summary.bossRound, field: 'b1', simulateSiblings: true }),
    });
    assert.equal(extRes.status, 200);
    const ext = extRes.json;
    assert.equal(ext.ok, true);
    assert.equal(ext.round, summary.bossRound);
    assert.equal(ext.kind, 'boss');
    assert.ok(ext.siblings.length >= 1, 'boss round includes sibling field(s)');
    assert.ok(ext.poolFrames.length > 10, 'sibling boss pool keyframes captured');

    // Replay single-field b1 with LocalBossPool fed by sibling poolFrames and confirm identical pool trajectory
    const ds = new DataSource(raw, null);
    const pool = new LocalBossPool(ext.spec.boss.poolMax, ext.spec.boss.poolHp, ext.spec.boss.risk ?? null);
    const battle = createBattleFromSpec(ext.spec, ds, { sharedBoss: pool, logger: QUIET });
    const driver = createSiblingPoolDriver(ext.poolFrames, ext.field, (msg) => {
      pool.sync(msg.hp, msg.acked?.[ext.field], msg.risk, false);
    });
    const maxTick = ext.poolFrames[ext.poolFrames.length - 1].tick;
    for (let t = 0; t <= maxTick && !battle.finished; t++) {
      driver.syncAt(battle.time, pool.cum);
      battle.step();
    }
    const lastFrame = ext.poolFrames[ext.poolFrames.length - 1];
    assert.ok(Math.abs(pool.hp - lastFrame.hp) <= 50, `single-field LocalBossPool HP (${pool.hp}) tracks multi-field SharedBossPool (${lastFrame.hp})`);
    if (lastFrame.risk) {
      assert.deepEqual(pool.risk.res, lastFrame.risk.res, 'CC risk threshold reproduced tick-for-tick');
    }

    // Normal battle determinism from extracted BattleSpec verbatim
    const normalRow = rec.battles.find((b) => b.kind === 'normal' && b.spec);
    assert.ok(normalRow);
    const normalExt = extractRecordBattle(rec, { round: normalRow.r, field: normalRow.field, data: raw });
    const bDet1 = createBattleFromSpec(normalExt.spec, ds, { logger: QUIET });
    const bDet2 = createBattleFromSpec(normalExt.spec, ds, { logger: QUIET });
    while (!bDet1.finished) bDet1.step();
    while (!bDet2.finished) bDet2.step();
    assert.equal(resultDigest(bDet1.result()).hash, normalRow.digest, 'extracted normal BattleSpec replays to recorded digest');
    assert.equal(resultDigest(bDet1.result()).hash, resultDigest(bDet2.result()).hash, 'replay is strictly deterministic');

    // Direct call to simulateMultiFieldBossPool returns empty on non-boss list cleanly
    assert.deepEqual(simulateMultiFieldBossPool([], 'b1'), []);
  } finally {
    await srv.close();
  }
});

test('/dev/replay-records lists local records safely, rejects traversal, and /dev/loadout.json round-trips cleanly', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'sp-dev-replay-'));
  const recordsDir = join(tmp, 'records');
  const loadoutFile = join(tmp, '.cache', 'sandbox-loadout.json');
  const handler = createDevReplayHandler({ recordsDir, loadoutFile, env: { NODE_ENV: 'development' } });
  assert.ok(handler);
  assert.equal(handler.handles(DEV_RECORDS_PATH), true);
  assert.equal(handler.handles(DEV_LOADOUT_PATH), true);

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    handler.handle(req, res, u.pathname);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const base = `http://127.0.0.1:${port}`;

    // Empty when missing
    const emptyRes = await requestLocal(`${base}${DEV_RECORDS_PATH}`, { method: 'GET' });
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(emptyRes.json, { ok: true, records: [] });

    // Create valid + invalid entries inside isolated temp recordsDir
    mkdirSync(join(recordsDir, '2026-12-15'), { recursive: true });
    mkdirSync(join(recordsDir, 'not-a-day'), { recursive: true });
    writeFileSync(join(recordsDir, '2026-12-15', 'ignored.json.gz'), gzipSync(Buffer.from('{}')));
    const sampleRec = {
      mode: 'coop',
      difficulty: 'ABYSS',
      seed: 99,
      seats: [{ seat: 's0' }, { seat: 's1' }],
      battles: [{ r: 1 }, { r: 2 }],
    };
    writeFileSync(join(recordsDir, '2026-12-15', 'abcdef012345.json.gz'), gzipSync(Buffer.from(JSON.stringify(sampleRec))));

    const listRes = await requestLocal(`${base}${DEV_RECORDS_PATH}`, { method: 'GET' });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.records.length, 1);
    assert.equal(listRes.json.records[0].relPath, '2026-12-15/abcdef012345.json.gz');
    assert.equal(listRes.json.records[0].mode, 'coop');
    assert.equal(listRes.json.records[0].difficulty, 'ABYSS');
    assert.equal(listRes.json.records[0].rounds, 2);
    assert.equal(listRes.json.records[0].seats, 2);

    // Path traversal blocked cleanly
    const travRes = await requestLocal(`${base}/dev/replay-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inspect', recordPath: '../.cache/sandbox-loadout.json' }),
    });
    assert.equal(travRes.status, 400);

    // /dev/loadout.json missing → 200 missing: true (no noisy 404 console error)
    const missRes = await requestLocal(`${base}${DEV_LOADOUT_PATH}`, { method: 'GET' });
    assert.equal(missRes.status, 200);
    assert.equal(missRes.json.missing, true);
    assert.equal(missRes.json.payload, null);

    // /dev/loadout.json save + load round-trip
    const payload = { loadout: { v: 2, byChar: { char_1: { skill: 2 } } }, skins: { char_1: 'skin_1' } };
    const saveRes = await requestLocal(`${base}${DEV_LOADOUT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.ok, true);

    const readRes = await requestLocal(`${base}${DEV_LOADOUT_PATH}`, { method: 'GET' });
    assert.equal(readRes.status, 200);
    assert.deepEqual(readRes.json.payload, payload);

    // Payload cap enforcement
    const bigPayload = JSON.stringify({ pad: 'x'.repeat(MAX_LOADOUT_BODY_BYTES + 1024) });
    const bigRes = await requestLocal(`${base}${DEV_LOADOUT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigPayload,
    });
    assert.equal(bigRes.status, 413);

    // Direct fake non-local IP check returns 403
    let nonLocalStatus = 0;
    const fakeReq = {
      method: 'GET',
      headers: {},
      socket: { remoteAddress: '203.0.113.5' },
    };
    const fakeRes = {
      writeHead(code) { nonLocalStatus = code; },
      setHeader() {},
      end() {},
    };
    await handler.handle(fakeReq, fakeRes, DEV_RECORDS_PATH);
    assert.equal(nonLocalStatus, 403);
  } finally {
    await new Promise((r) => srv.close(r));
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('remote server profiles (/dev/remote-servers), remote records listing + single fetch + legacy 404 ZIP fallback', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'sp-remote-replay-'));
  const remoteRecordsDir = join(tmp, 'remote-records-store');
  const store = new RecordStore({ dir: remoteRecordsDir, app: '0.3.4-13', now: () => Date.parse('2026-12-15T12:00:00Z') });
  const sampleBattle = {
    seed: 777,
    mode: 'coop',
    difficulty: 'HARD',
    seats: [{ seat: 's0', playerId: 'p1', name: 'Tester' }],
    battles: [],
  };
  const writtenPath = await store.write(sampleBattle);
  assert.ok(writtenPath);
  const relPath = `2026-12-15/${writtenPath.split(/[/\\]/).pop()}`;

  const ADMIN_TOK = 'r'.repeat(24);
  const admin = createAdmin({
    lobby: { records: store },
    publicDir: 'public',
    tokensEnv: `yuri:${ADMIN_TOK}`,
  });
  let simulateLegacyServer = false;
  const adminSrv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (simulateLegacyServer && (u.pathname === '/admin/api/records' || u.pathname === '/admin/api/record')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    admin.handle(req, res, u.pathname, u.search.slice(1));
  });
  await new Promise((r) => adminSrv.listen(0, '127.0.0.1', r));
  const remoteBaseUrl = `http://127.0.0.1:${adminSrv.address().port}`;

  const devHandler = createDevReplayHandler({
    recordsDir: join(tmp, 'local-records'),
    loadoutFile: join(tmp, '.cache', 'loadout.json'),
    remotesFile: join(tmp, '.cache', 'remotes.json'),
    remoteCacheDir: join(tmp, '.cache', 'remote-cache'),
    env: { NODE_ENV: 'development' },
  });
  const devSrv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    devHandler.handle(req, res, u.pathname, u.search.slice(1));
  });
  await new Promise((r) => devSrv.listen(0, '127.0.0.1', r));

  try {
    const devBase = `http://127.0.0.1:${devSrv.address().port}`;

    // 1. Save server profile & confirm adminToken is never leaked back
    const saveRes = await requestLocal(`${devBase}${DEV_REMOTE_SERVERS_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save',
        server: { id: 'staging', label: 'Staging', baseUrl: remoteBaseUrl, adminName: 'yuri', adminToken: ADMIN_TOK },
      }),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.servers.length, 1);
    assert.equal(saveRes.json.servers[0].hasToken, true);
    assert.equal(saveRes.json.servers[0].adminToken, undefined);

    // 2. Direct /admin/api/records path + POST /dev/replay-record inspect
    const listApi = await requestLocal(`${devBase}${DEV_REMOTE_RECORDS_PATH}?server=staging`, { method: 'GET' });
    assert.equal(listApi.status, 200);
    assert.equal(listApi.json.source, 'api');
    assert.equal(listApi.json.activeDay, '2026-12-15');
    assert.equal(listApi.json.records.length, 1);
    assert.equal(listApi.json.records[0].relPath, relPath);

    const inspectApi = await requestLocal(`${devBase}/dev/replay-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inspect', remoteServer: 'staging', recordPath: relPath }),
    });
    assert.equal(inspectApi.status, 200);
    assert.equal(inspectApi.json.ok, true);
    assert.equal(inspectApi.json.summary.seed, 777);

    // 3. Legacy server (404 on /admin/api/records) falls back seamlessly to /admin/api/download ZIP + cache
    rmSync(join(tmp, '.cache', 'remote-cache'), { recursive: true, force: true });
    simulateLegacyServer = true;
    const listZip = await requestLocal(`${devBase}${DEV_REMOTE_RECORDS_PATH}?server=staging`, { method: 'GET' });
    assert.equal(listZip.status, 200);
    assert.equal(listZip.json.source, 'zip-fallback');
    assert.equal(listZip.json.records.length, 1);
    assert.equal(listZip.json.records[0].relPath, relPath);

    const inspectCached = await requestLocal(`${devBase}/dev/replay-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inspect', remoteServer: 'staging', recordPath: relPath }),
    });
    assert.equal(inspectCached.status, 200);
    assert.equal(inspectCached.json.summary.seed, 777);

    // 4. Delete server profile
    const delRes = await requestLocal(`${devBase}${DEV_REMOTE_SERVERS_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id: 'staging' }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.servers.length, 0);
  } finally {
    await new Promise((r) => devSrv.close(r));
    await new Promise((r) => adminSrv.close(r));
    rmSync(tmp, { recursive: true, force: true });
  }
});
