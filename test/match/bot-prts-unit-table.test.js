// (fork) Staleness guard of the PRTS operator profile table (tools/prts-unit-profiles.mjs): a committed
// data/prts-unit-profiles.json must have been built from the current data files and profile module version. No table
// committed yet: passes. Fast: hashes files only, runs no probe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRTS_UNIT_PROFILE_VERSION } from '../../server/match/botPrtsUnitProfile.js';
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

test('PRTS unit profile table: the input hash changes with the module version', () => {
  assert.notEqual(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION + 1));
  assert.equal(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION));
});
