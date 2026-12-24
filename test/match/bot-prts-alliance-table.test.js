// PRTS alliance reach-and-condition table (server/match/botPrtsAllianceTable.js): every alliance of data/bonds.json
// has a row, every field it names exists in that alliance's bonds.json numbers, every value is from the closed
// vocabularies, and every cited sim file exists with the cited lines inside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  ALLIANCE_CONDITIONS,
  ALLIANCE_FORMS,
  ALLIANCE_KINDS,
  ALLIANCE_REACH,
  ALLIANCE_TABLE,
  REDEPLOY_CAUSES,
  STACK_TRIGGERS,
  adjacentStackAreaInfo,
} from '../../server/match/botPrtsAllianceTable.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BONDS = JSON.parse(readFileSync(path.join(ROOT, 'data/bonds.json'), 'utf8'));

/** Every bb field name an effect names: base, perStack and each param. */
const fieldsOf = (e) => [e.base, e.perStack, ...Object.values(e.params || {})].filter((x) => x != null);

const lineCount = new Map();
function linesOf(file) {
  if (!lineCount.has(file)) lineCount.set(file, readFileSync(path.join(ROOT, file), 'utf8').split('\n').length);
  return lineCount.get(file);
}

/** A `file:a-b` / `file:a` reference: the file exists and the lines are inside it. */
function checkSrc(where, ref) {
  const [file, lines] = ref.split(':');
  assert.ok(existsSync(path.join(ROOT, file)), `${where}: ${file} exists`);
  if (!lines) return;
  const [a, b = a] = lines.split('-').map(Number);
  assert.ok(a >= 1 && b >= a && b <= linesOf(file), `${where}: ${ref} inside the file`);
}

test('PRTS alliance table: one row per alliance of data/bonds.json, and no other', () => {
  assert.deepEqual(Object.keys(ALLIANCE_TABLE).sort(), Object.keys(BONDS).sort());
});

test('PRTS alliance table: every named field exists in that alliance\'s bonds.json numbers', () => {
  for (const [id, r] of Object.entries(ALLIANCE_TABLE)) {
    const bb = BONDS[id].bb || {};
    const tiers = (BONDS[id].thresholds || []).length;
    r.effects.forEach((e, i) => {
      for (const f of fieldsOf(e)) assert.ok(f in bb, `${id} effect ${i}: bb.${f}`);
      if (e.condition.param) assert.ok(e.condition.param in bb, `${id} effect ${i}: condition bb.${e.condition.param}`);
      assert.ok(e.tier >= 1 && e.tier <= tiers, `${id} effect ${i}: tier ${e.tier} of ${tiers}`);
      if (e.replaces != null) assert.ok(e.replaces >= 0 && e.replaces < r.effects.length && e.replaces !== i);
    });
    for (const t of r.stackTrigger) for (const f of t.fields) assert.ok(f in bb, `${id} stack trigger: bb.${f}`);
  }
});

test('PRTS alliance table: values come from the closed vocabularies', () => {
  for (const [id, r] of Object.entries(ALLIANCE_TABLE)) {
    r.effects.forEach((e, i) => {
      const at = `${id} effect ${i}`;
      assert.ok(ALLIANCE_REACH.includes(e.reach), `${at}: reach ${e.reach}`);
      assert.ok(ALLIANCE_KINDS.includes(e.kind), `${at}: kind ${e.kind}`);
      assert.ok(ALLIANCE_FORMS.includes(e.form), `${at}: form ${e.form}`);
      assert.ok(ALLIANCE_CONDITIONS.includes(e.condition.type), `${at}: condition ${e.condition.type}`);
      if (e.condition.event) assert.ok(STACK_TRIGGERS.includes(e.condition.event), `${at}: event ${e.condition.event}`);
    });
    for (const t of r.stackTrigger) assert.ok(STACK_TRIGGERS.includes(t.event), `${id}: trigger ${t.event}`);
  }
});

test('PRTS alliance table: every cited sim file exists and the lines are inside it', () => {
  for (const [id, r] of Object.entries(ALLIANCE_TABLE)) {
    assert.ok(r.src.length > 0, `${id}: cites a file`);
    for (const f of r.src) checkSrc(id, f);
    r.effects.forEach((e, i) => checkSrc(`${id} effect ${i}`, e.src));
    for (const t of r.stackTrigger) checkSrc(`${id} stack trigger`, t.src);
  }
});

test('PRTS alliance table: redeploys, deploy caps and stack-gated steps name real fields and files (UV23, UV27)', () => {
  for (const [id, r] of Object.entries(ALLIANCE_TABLE)) {
    const bond = BONDS[id];
    const bb = bond.bb || {};
    if (r.redeploys) {
      const rd = r.redeploys;
      assert.ok(REDEPLOY_CAUSES.includes(rd.cause), `${id}: redeploy cause ${rd.cause}`);
      assert.ok(ALLIANCE_REACH.includes(rd.who), `${id}: redeploy reach ${rd.who}`);
      assert.ok(rd.tier >= 1 && rd.tier <= (bond.thresholds || []).length, `${id}: redeploy tier ${rd.tier}`);
      for (const f of fieldsOf(rd)) assert.ok(f in bb, `${id} redeploys: bb.${f}`);
      checkSrc(`${id} redeploys`, rd.src);
    }
    r.effects.forEach((e, i) => {
      if (e.deployCap != null) assert.ok(['battle', 'deploy'].includes(e.deployCap), `${id} effect ${i}: deployCap`);
      const ms = e.condition.milestoneEffect;
      if (ms) assert.ok((bond.layerMilestones || []).some((x) => x.effect === ms), `${id} effect ${i}: milestone ${ms}`);
    });
  }
  // the three alliances whose code redeploys an operator, and only they
  assert.deepEqual(Object.keys(ALLIANCE_TABLE).filter((id) => ALLIANCE_TABLE[id].redeploys).sort(),
    ['egirShip', 'indomShip', 'raidShip']);
  // Raid's jump is a retreat plus a free redeploy (the cited lines call battle.redeploy with keepSp)
  const battle = readFileSync(path.join(ROOT, 'server/sim/content/bonds/addon/battle.js'), 'utf8').split('\n');
  const [a, b] = ALLIANCE_TABLE.raidShip.redeploys.src.split(':')[1].split('-').map(Number);
  assert.ok(battle.slice(a - 1, b).join('\n').includes('keepSp: true'), 'the jump redeploys with SP kept');
});

test('PRTS alliance table: the rows read in the code say what the code runs', () => {
  const core = readFileSync(path.join(ROOT, 'server/sim/content/bonds/core.js'), 'utf8').split('\n');
  const slice = (ref) => {
    const [, lines] = ref.split(':');
    const [a, b = a] = lines.split('-').map(Number);
    return core.slice(a - 1, b).join('\n');
  };
  // the Kjerag multiplier against cold / frozen enemies reads these fields and flags inside its cited lines
  const kj = ALLIANCE_TABLE.kjeragShip.effects[1];
  const text = slice(kj.src);
  for (const f of [kj.base, kj.perStack]) assert.ok(text.includes(f), `kjeragShip cites ${f}`);
  for (const s of kj.condition.statuses) assert.ok(text.includes(`f.${s}`), `kjeragShip checks ${s}`);
  // Victoria's condition: the receiving member's own items
  assert.ok(slice(ALLIANCE_TABLE.victoriaShip.effects[0].src).includes('S.itemsOf(u).length >= 1'));
  // the devour's receiver: the marker gains the marked operators' base ATK
  assert.ok(slice(ALLIANCE_TABLE.egirShip.effects[1].src).includes('mods.atkFinal = atk'));
});

test('PRTS alliance table: adjacentStackAreaInfo reads 4-tile vs 8-tile milestone and strength (UV3)', () => {
  const gd = { bond: (id) => BONDS[id] || null };
  const narrow = adjacentStackAreaInfo(gd, 'skillfulShip', 1, 10);
  assert.ok(narrow, 'skillfulShip has an adjacent-reach effect');
  assert.equal(narrow.bondId, 'skillfulShip');
  assert.equal(narrow.wide, false, 'below 40 stacks uses 4-tile orthogonal area');
  assert.equal(narrow.strength, 10 + 1 * 10);
  assert.equal(narrow.kind, 'aspd');

  const wide = adjacentStackAreaInfo(gd, 'skillfulShip', 1, 40);
  assert.ok(wide);
  assert.equal(wide.wide, true, 'at >= 40 stacks expands to 8-tile surrounding area');
  assert.equal(wide.strength, 10 + 1 * 40);

  assert.equal(adjacentStackAreaInfo(gd, 'yanShip', 2, 100), null, 'non-adjacent bond returns null');
  assert.equal(adjacentStackAreaInfo(gd, 'skillfulShip', 0, 40), null, 'inactive tier 0 returns null');
  assert.equal(adjacentStackAreaInfo(gd, 'unknownBond', 1, 50), null, 'unknown bond returns null');
});
