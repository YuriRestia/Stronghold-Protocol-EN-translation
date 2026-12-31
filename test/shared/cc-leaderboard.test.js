import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

import {
  ALL_BUCKET_KEYS,
  buildPreviewPayload,
  compareLeaderboardEntries,
  createEmptyStore,
  extractEntryFromMatchEnd,
  extractEntryFromRecord,
  insertLeaderboardEntry,
  partyBucketOf,
  qualifyingRuleBuckets,
} from '../../shared/ccLeaderboard.js';
import { CcLeaderboardStore } from '../../server/ccLeaderboard.js';
import { createRequestHandler } from '../../server/http/routes.js';
import { runBackfill } from '../../tools/backfill-cc-leaderboard.mjs';

const gzip = promisify(zlib.gzip);

function makeSampleRecord(overrides = {}) {
  return {
    v: 1,
    app: '0.3.4-13',
    date: '2026-12-20',
    mode: 'solo',
    difficulty: 'ABYSS',
    modeId: 'mode_single_abyss',
    lobbyRules: { ccBoss: 2, ccSpRecovery: 1 },
    rules: null,
    awarded: { ccSwift: 1 },
    seed: 123456,
    seats: [
      { seat: 's0', human: true, band: 'band_amiya', roundsPassed: 16, left: false, autoplay: false, name: 'DoctorPublic' },
    ],
    result: { victory: true, reason: 'hidden_cleared', roundsPassed: 16, hiddenReached: true, hiddenCleared: true, teamLp: 12 },
    rounds: [
      {
        r: 15,
        teamLp: 12,
        seats: {
          s0: { lp: 12, alive: true, band: 'band_amiya', bonds: [{ id: 'bond_yan', tier: 2, layers: 20, count: 4 }], units: ['char_002_amiya'] },
        },
      },
    ],
    ...overrides,
  };
}

test('partyBucketOf maps 1, 2-4, and 5+ player counts', () => {
  assert.equal(partyBucketOf(0), null);
  assert.equal(partyBucketOf(1), 'solo');
  assert.equal(partyBucketOf(2), 'party2to4');
  assert.equal(partyBucketOf(4), 'party2to4');
  assert.equal(partyBucketOf(5), 'party5plus');
  assert.equal(partyBucketOf(8), 'party5plus');
});

test('qualifyingRuleBuckets enforces superset inclusion, autoAward, some-cheat, and disqualifiers', () => {
  assert.deepEqual(qualifyingRuleBuckets({}), [
    'vanilla-unseeded',
    'no-cheat-unseeded',
    'no-cheat-seeded',
    'some-cheat-seeded',
  ]);
  assert.deepEqual(qualifyingRuleBuckets({ autoAward: true, ccBoss: 3 }), [
    'vanilla-unseeded',
    'no-cheat-unseeded',
    'no-cheat-seeded',
    'some-cheat-seeded',
  ]);
  assert.deepEqual(qualifyingRuleBuckets({ lateranoMod: 'B' }), [
    'no-cheat-unseeded',
    'no-cheat-seeded',
    'some-cheat-seeded',
  ]);
  assert.deepEqual(qualifyingRuleBuckets({ stage: 'act1autochess_m03' }), [
    'no-cheat-seeded',
    'some-cheat-seeded',
  ]);
  assert.deepEqual(qualifyingRuleBuckets({ modZ: ['uniequip_fishv_typhon'], transmitterPlus: true, isoPlus: 'plus' }), [
    'some-cheat-seeded',
  ]);
  assert.deepEqual(qualifyingRuleBuckets({ isoPlus: 'plusplus' }), []);
  assert.deepEqual(qualifyingRuleBuckets({ extraDeploy: true }), []);
});

test('extractEntryFromRecord rejects non-ABYSS, defeats, test/customChallenge/oneForAll, and plugin rules', () => {
  assert.equal(extractEntryFromRecord(makeSampleRecord({ difficulty: 'HARD' })), null);
  assert.equal(extractEntryFromRecord(makeSampleRecord({ result: { victory: false, roundsPassed: 10 } })), null);
  assert.equal(extractEntryFromRecord(makeSampleRecord({ test: true })), null);
  assert.equal(extractEntryFromRecord(makeSampleRecord({ customChallenge: { challenge: {} } })), null);
  assert.equal(extractEntryFromRecord(makeSampleRecord({ mode: 'oneForAll' })), null);
  assert.equal(extractEntryFromRecord(makeSampleRecord({ rules: { somePlugin: true } })), null);

  const entry = extractEntryFromRecord(makeSampleRecord());
  assert.ok(entry);
  assert.equal(entry.risk, 4);
});

test('extractEntryFromRecord computes risk, autoRisk, and privacy cleanly', () => {
  const rec = makeSampleRecord({
    seats: [
      { seat: 's0', human: true, band: 'band_amiya', roundsPassed: 16, name: 'PublicOne' },
      { seat: 's1', human: true, band: 'band_amiya', roundsPassed: 16 },
      { seat: 's2', human: false, band: 'band_amiya', roundsPassed: 16 },
    ],
  });
  const entry = extractEntryFromRecord(rec);
  assert.ok(entry);
  assert.equal(entry.partyBucket, 'party2to4');
  assert.equal(entry.risk, 4);
  assert.equal(entry.baseRisk, 3);
  assert.equal(entry.autoRisk, 1);
  assert.equal(entry.players[0].publicName, 'PublicOne');
  assert.equal(entry.players[1].publicName, null);
  assert.equal(entry.players[2].human, false);
  assert.equal(entry.players[2].publicName, null);
});

test('extractEntryFromMatchEnd reads only publicName and never private name', () => {
  const entry = extractEntryFromMatchEnd({
    room: {
      rules: { ccBoss: 1 },
      seats: [
        { seat: 0, isBot: false, name: 'SecretName', publicName: null },
        { seat: 1, isBot: false, name: 'Secret2', publicName: 'Shown2' },
        { seat: 2, isBot: true, name: 'Bot', botProfile: 'evobot' },
      ],
    },
    summary: {
      victory: true,
      difficulty: 'ABYSS',
      hiddenReached: true,
      hiddenCleared: false,
      roundsPassed: 15,
      durationMs: 420000,
      stageId: 'act1autochess_m01',
      bossId: 'enemy_boss',
      hiddenBossId: 'enemy_hidden',
      teamLp: 8,
      seed: 999,
      players: [
        { seat: 0, isBot: false, lp: 5, alive: true, roundsPassed: 15, bandId: 'band_a', bonds: [], lineup: [] },
        { seat: 1, isBot: false, lp: 3, alive: true, roundsPassed: 15, bandId: 'band_b', bonds: [], lineup: [] },
        { seat: 2, isBot: true, lp: 0, alive: false, roundsPassed: 12, bandId: 'band_c', bonds: [], lineup: [] },
      ],
    },
    clearedAt: '2026-12-30T10:00:00.000Z',
    appVersion: '0.3.4-13',
  });
  assert.ok(entry);
  assert.equal(JSON.stringify(entry).includes('SecretName'), false);
  assert.equal(JSON.stringify(entry).includes('Secret2'), false);
  assert.equal(entry.players[0].publicName, null);
  assert.equal(entry.players[1].publicName, 'Shown2');
  assert.equal(entry.players[2].botPersonality, 'evobot');
});

test('compareLeaderboardEntries sorts by risk DESC, hiddenCleared DESC, clearedAt ASC, id ASC', () => {
  const list = [
    { id: 'c', risk: 10, hiddenCleared: false, clearedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'b', risk: 10, hiddenCleared: true, clearedAt: '2026-12-02T00:00:00.000Z' },
    { id: 'a', risk: 10, hiddenCleared: true, clearedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'd', risk: 12, hiddenCleared: false, clearedAt: '2026-12-05T00:00:00.000Z' },
  ];
  list.sort(compareLeaderboardEntries);
  assert.deepEqual(list.map((x) => x.id), ['d', 'a', 'b', 'c']);
});

test('insertLeaderboardEntry enforces cap, dedup, and recentBest', () => {
  const store = createEmptyStore(2);
  const e1 = extractEntryFromRecord(makeSampleRecord({ seed: 1, lobbyRules: { ccBoss: 1 }, awarded: null }), { id: 'e1', clearedAt: '2026-12-01T00:00:00.000Z' });
  const e2 = extractEntryFromRecord(makeSampleRecord({ seed: 2, lobbyRules: { ccBoss: 2 }, awarded: null }), { id: 'e2', clearedAt: '2026-12-02T00:00:00.000Z' });
  const e3 = extractEntryFromRecord(makeSampleRecord({ seed: 3, lobbyRules: { ccBoss: 3 }, awarded: null }), { id: 'e3', clearedAt: '2026-12-03T00:00:00.000Z' });

  assert.equal(insertLeaderboardEntry(store, e1).changed, true);
  assert.equal(insertLeaderboardEntry(store, e1).changed, false); // dedup
  assert.equal(insertLeaderboardEntry(store, e2).changed, true);
  assert.equal(insertLeaderboardEntry(store, e3).changed, true);

  assert.equal(store.buckets['solo:vanilla-unseeded'].length, 2);
  assert.deepEqual(store.buckets['solo:vanilla-unseeded'].map((x) => x.id), ['e3', 'e2']);
  assert.equal(store.recentBest[0].entry.id, 'e3');

  const prev = buildPreviewPayload(store, 0);
  assert.equal(prev.recentBest.entry.id, 'e3');
  assert.equal(prev.nonEmptyCount, 4); // all 4 solo buckets populated
});

test('CcLeaderboardStore persists, serves HTTP with ETag/304/bucket/preview/405, and backfills idempotently', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-cc-lb-'));
  try {
    const recDir = path.join(tmp, 'records', '2026-12-20');
    fs.mkdirSync(recDir, { recursive: true });
    const storeFile = path.join(tmp, 'cc-leaderboard.json');

    const r1 = makeSampleRecord({ seed: 101, lobbyRules: { ccBoss: 2 }, awarded: null });
    const r2 = makeSampleRecord({ seed: 102, lobbyRules: { ccBoss: 3, stage: 'act1autochess_m02' }, awarded: null });
    fs.writeFileSync(path.join(recDir, 'a.json'), JSON.stringify(r1));
    fs.writeFileSync(path.join(recDir, 'b.json.gz'), await gzip(JSON.stringify(r2)));

    const first = await runBackfill({ recordsDir: path.join(tmp, 'records'), outFile: storeFile, limit: 10 });
    assert.equal(first.scanned, 2);
    assert.equal(first.added, 2);

    const second = await runBackfill({ recordsDir: path.join(tmp, 'records'), outFile: storeFile, limit: 10 });
    assert.equal(second.scanned, 2);
    assert.equal(second.added, 0);

    const store = new CcLeaderboardStore({ file: storeFile, limit: 10 });
    assert.equal(ALL_BUCKET_KEYS.length, 12);
    assert.equal(store.snapshot().buckets['solo:vanilla-unseeded'].length, 1);
    assert.equal(store.snapshot().buckets['solo:no-cheat-seeded'].length, 2);

    const handler = createRequestHandler({
      serveStatic: async (_req, res) => { res.writeHead(404); res.end(); },
      health: {},
      log: { error() {}, info() {}, warn() {} },
      ccLeaderboard: store,
    });
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;

    try {
      const fullRes = await fetch(`http://127.0.0.1:${port}/api/cc-leaderboard`);
      assert.equal(fullRes.status, 200);
      const etag = fullRes.headers.get('etag');
      assert.ok(etag);
      const fullBody = await fullRes.json();
      assert.equal(fullBody.buckets['solo:vanilla-unseeded'][0].risk, 2);

      const notMod = await fetch(`http://127.0.0.1:${port}/api/cc-leaderboard`, {
        headers: { 'If-None-Match': etag },
      });
      assert.equal(notMod.status, 304);

      const bucketRes = await fetch(`http://127.0.0.1:${port}/api/cc-leaderboard?bucket=solo:no-cheat-seeded`);
      assert.equal(bucketRes.status, 200);
      const bucketBody = await bucketRes.json();
      assert.equal(bucketBody.entries.length, 2);
      assert.equal(bucketBody.entries[0].risk, 3);

      const previewRes = await fetch(`http://127.0.0.1:${port}/api/cc-leaderboard/preview`);
      assert.equal(previewRes.status, 200);
      const previewBody = await previewRes.json();
      assert.ok(previewBody.recentBest);
      assert.ok(previewBody.randomTop);

      const postRes = await fetch(`http://127.0.0.1:${port}/api/cc-leaderboard`, { method: 'POST' });
      assert.equal(postRes.status, 405);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
