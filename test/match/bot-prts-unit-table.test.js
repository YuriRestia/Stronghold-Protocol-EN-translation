// (fork) Staleness guard of the PRTS operator profile table (tools/prts-unit-profiles.mjs): a committed
// data/prts-unit-profiles.json must have been built from the current data files and profile module version. No table
// committed yet: passes. Fast: hashes files only, runs no probe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRTS_UNIT_PROFILE_VERSION, prtsProfileContext } from '../../server/match/botPrtsUnitProfile.js';
import { COLS, unitTableHash } from '../../tools/prts-unit-profiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TABLE = path.join(ROOT, 'data/prts-unit-profiles.json');

test('PRTS unit profile table: a committed table matches the current inputs', (t) => {
  if (!fs.existsSync(TABLE)) {
    t.diagnostic('no data/prts-unit-profiles.json committed yet: nothing to check');
    return;
  }
  const table = JSON.parse(fs.readFileSync(TABLE, 'utf8'));
  const now = unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION);
  assert.equal(table.version, PRTS_UNIT_PROFILE_VERSION,
    `data/prts-unit-profiles.json was built by profile version ${table.version}, the module is ${PRTS_UNIT_PROFILE_VERSION}: rebuild it (botbench-matrix workflow, job unit-profiles)`);
  assert.equal(table.hash, now,
    `data/prts-unit-profiles.json is stale: built from inputs ${table.hash}, the data files now hash to ${now}; rebuild it (botbench-matrix workflow, job unit-profiles)`);
  assert.deepEqual(table.cols, [...COLS], 'the table columns are the generator\'s');
  assert.equal(table.pass, 2, 'the committed table is the final (pass 2) one, with the measured context');
  assert.ok(table.context && Object.keys(table.context).length > 0, 'it carries the context it was measured with');
});

test('PRTS unit profile context: a unit with control, healing or summons is never the standard dealer or healer', () => {
  // a pass-1 table of band 0 (synthetic rows in the generator's columns): five back-line dealers, of which the median
  // by damage would be the one that heals and puts enemies to sleep; three healers, the median one deals damage too
  const row = (o) => COLS.map((c) => (c in o ? o[c] : null));
  const base = { band: 0, elite: 0, position: 'behind', hps: 0, suppliesStatus: {}, suppliesElement: {}, bursts: 0, summons: 0, summonDps: 0, summonHps: 0, conditions: [], dependsOn: [], allyBuff: 0, targetPriority: null, traits: [] };
  const rows = [
    row({ ...base, id: 'd1', vsPlain: 100 }),
    row({ ...base, id: 'd2', vsPlain: 200 }),
    row({ ...base, id: 'dx', vsPlain: 300, hps: 40, suppliesStatus: { sleep: 12 } }),
    row({ ...base, id: 'd4', vsPlain: 400 }),
    row({ ...base, id: 'ds', vsPlain: 350, summons: 1, summonDps: 50 }),
    row({ ...base, id: 'h1', position: 'behind', vsPlain: 0, hps: 50 }),
    row({ ...base, id: 'hx', position: 'behind', vsPlain: 80, hps: 60 }),
    row({ ...base, id: 'h2', position: 'behind', vsPlain: 0, hps: 70 }),
    row({ ...base, id: 'h3', position: 'behind', vsPlain: 0, hps: 90 }),
  ];
  const ctx = prtsProfileContext({ cols: [...COLS], rows }, 0);
  assert.ok(!['dx', 'ds', 'hx'].includes(ctx.dealer), `dealer ${ctx.dealer} is plain`);
  assert.equal(ctx.dealer, 'd2', 'the median of the plain dealers d1, d2, d4');
  assert.equal(ctx.healer, 'h2', 'the median of the plain healers h1, h2, h3');
  // candidates: the five dealers and the healer that also deals damage behind a blocker
  assert.deepEqual([ctx.roles.dealer.plain, ctx.roles.dealer.candidates, ctx.roles.dealer.fallback], [3, 6, false]);
  // fewer than 3 plain candidates: the plainest, flagged
  const few = prtsProfileContext({ cols: [...COLS], rows: rows.filter((r) => !['d1', 'd4'].includes(r[0])) }, 0);
  assert.equal(few.roles.dealer.fallback, true);
  assert.equal(few.roles.dealer.extras, 0, 'still a plain one while there is one');
});

test('PRTS unit profile table: the input hash changes with the module version', () => {
  assert.notEqual(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION + 1));
  assert.equal(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION));
});
