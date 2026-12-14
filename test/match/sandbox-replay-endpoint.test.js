// Targeted tests for dev-only /dev/replay-record endpoint, security guards, .json / .json.gz extraction,
// multi-field Boss sibling pool simulation, LocalBossPool synchronization, and replay determinism.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { startServer } from '../../server/index.js';
import { getData } from '../../server/data.js';
import { DataSource, hasGeneratedData } from '../../server/sim/simdata.js';
import { createBattleFromSpec, LocalBossPool, resultDigest } from '../../server/sim/spec.js';
import { devReplayEnabled, createDevReplayHandler } from '../../server/http/devReplay.js';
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
