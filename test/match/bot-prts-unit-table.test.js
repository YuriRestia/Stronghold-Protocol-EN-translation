// (fork) Staleness guard of the PRTS operator profile table (tools/prts-unit-profiles.mjs): a committed
// data/prts-unit-profiles.json must have been built from the current data files and profile module version. No table
// committed yet: passes. Fast: hashes files only, runs no probe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRTS_UNIT_PROFILE_READS_FROM,
  PRTS_UNIT_PROFILE_VERSION,
  prtsProfileContext,
} from '../../server/match/botPrtsUnitProfile.js';
import { COLS, diyPickItems, unitTableHash } from '../../tools/prts-unit-profiles.mjs';
import { DATA } from './harness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TABLE = path.join(ROOT, 'data/prts-unit-profiles.json');

test('PRTS unit profile table: a committed table matches the current inputs', (t) => {
  if (!fs.existsSync(TABLE)) {
    t.diagnostic('no data/prts-unit-profiles.json committed yet: nothing to check');
    return;
  }
  const table = JSON.parse(fs.readFileSync(TABLE, 'utf8'));
  const now = unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION);
  // a table of an older profile version waits for the workflow to rebuild it: from PRTS_UNIT_PROFILE_READS_FROM on it
  // is read by its own columns (the newer cells missing), before that it is not used (botPrtsUnitProfile.js
  // prtsUnitTable: null, she plays as without one); only a table of this version must match its inputs
  if (table.version < PRTS_UNIT_PROFILE_VERSION) {
    const use = table.version >= PRTS_UNIT_PROFILE_READS_FROM ? 'read without the newer columns' : 'not used';
    t.diagnostic(`data/prts-unit-profiles.json is of profile version ${table.version}, the module is ${PRTS_UNIT_PROFILE_VERSION}: ${use} until rebuilt (botbench-matrix workflow, job unit-profiles)`);
    return;
  }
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
  const base = {
    band: 0, elite: 0, tier: 1, position: 'behind', basePosition: 'RANGED', attackKind: 'ranged', profession: 'SNIPER', blockCnt: 1,
    hps: 0, suppliesStatus: {}, suppliesElement: {}, bursts: 0, summons: 0, summonDps: 0, summonHps: 0, conditions: [], dependsOn: [],
    allyBuff: 0, targetPriority: null, traits: [],
  };
  const heal = { attackKind: 'heal', profession: 'MEDIC' };
  const rows = [
    row({ ...base, id: 'd1', vsPlain: 100 }),
    row({ ...base, id: 'd2', vsPlain: 200 }),
    row({ ...base, id: 'dx', vsPlain: 300, hps: 40, suppliesStatus: { sleep: 12 } }),
    row({ ...base, id: 'd4', vsPlain: 400 }),
    row({ ...base, id: 'ds', vsPlain: 350, summons: 1, summonDps: 50 }),
    // a defender body behind the wall (blocks 3, area damage): never a reference dealer, however close its damage
    row({ ...base, id: 'dt', vsPlain: 300, profession: 'TANK', blockCnt: 3, basePosition: 'MELEE', attackKind: 'melee', traits: ['areaDamage', 'rangedWhenNotBlocking'] }),
    row({ ...base, id: 'da', vsPlain: 300, traits: ['areaDamage'] }),
    row({ ...base, ...heal, id: 'h1', vsPlain: 0, hps: 50 }),
    row({ ...base, ...heal, id: 'hx', vsPlain: 80, hps: 60 }),
    row({ ...base, ...heal, id: 'h2', vsPlain: 0, hps: 70 }),
    row({ ...base, ...heal, id: 'h3', vsPlain: 0, hps: 90 }),
  ];
  const ctx = prtsProfileContext({ cols: [...COLS], rows }, 0);
  assert.ok(!['dx', 'ds', 'dt', 'da', 'hx'].includes(ctx.dealer), `dealer ${ctx.dealer} is plain`);
  // typical = the median of the fielded candidates (d1, d2, dx, d4, ds: dt and da are no candidates) = 300; the plain
  // ones closest to it are d2 and d4 (100 off), then id
  assert.equal(ctx.roles.dealer.typical, 300);
  assert.equal(ctx.dealer, 'd2');
  // healers: typical 60 (40, 50, 60, 70, 90); the plain ones closest are h1 and h2 (10 off); the tie goes to the unit
  // preferred across bands (the median of the always-plain h1, h2, h3: h2)
  assert.equal(ctx.healer, 'h2');
  assert.equal(ctx.roles.healer.stable, true);
  assert.deepEqual([ctx.roles.dealer.plain, ctx.roles.dealer.candidates, ctx.roles.dealer.fallback], [3, 5, false]);
  // fewer than 3 plain candidates: the plainest, flagged
  const few = prtsProfileContext({ cols: [...COLS], rows: rows.filter((r) => !['d1', 'd4'].includes(r[0])) }, 0);
  assert.equal(few.roles.dealer.fallback, true);
  assert.equal(few.roles.dealer.extras, 0, 'still a plain one while there is one');
});

test('PRTS unit profile table: the input hash changes with the module version', () => {
  assert.notEqual(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION + 1));
  assert.equal(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION));
});

test('PRTS unit profile table: the input hash covers her custom picks (a changed pick list makes the table stale)', () => {
  const picks = diyPickItems(DATA);
  assert.ok(picks.length > 0, 'her custom picks are in the table input');
  assert.equal(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION, picks), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION));
  assert.notEqual(unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION, picks.slice(1)), unitTableHash(ROOT, PRTS_UNIT_PROFILE_VERSION));
  // every key is unique and a custom key; a pick of hers whose operator has three skills is listed with all three
  const keys = picks.map((p) => p.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of keys) assert.ok(k.startsWith('diy:'), k);
  const perOperator = new Map();
  for (const p of picks) perOperator.set(`${p.slot}:${p.pick.charId}`, (perOperator.get(`${p.slot}:${p.pick.charId}`) || 0) + 1);
  assert.ok([...perOperator.values()].some((n) => n >= 3), 'some pick is listed with three skills');
});
