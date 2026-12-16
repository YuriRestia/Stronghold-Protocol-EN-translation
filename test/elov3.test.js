import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SET_RULES, LISTS, entries, setWeight, score, format, MAX_SCORE } from '../tools/elov3.mjs';
import { normalizeRules } from '../shared/rules.js';

test('18 entries: two plain Ultimate ones of 100 and 16 sets of 50, worth 1000 in all', () => {
  const es = entries();
  assert.equal(es.length, 18);
  assert.equal(es.filter((e) => e.set === 'ULT').length, 2);
  assert.equal(es.filter((e) => e.list === 'solo' && e.set !== 'ULT').length, 8);
  assert.equal(setWeight(), 50);
  assert.equal(es.reduce((n, e) => n + e.weight, 0), MAX_SCORE);
  for (const l of Object.values(LISTS)) for (const s of l.sets) assert.ok(SET_RULES[s], s);
  assert.deepEqual(es.filter((e) => e.set === 'ULT').map((e) => e.rules), ['', '']);
});

test('every set string is the one of grinder-definition.md and a valid set of lobby rules', () => {
  const doc = fs.readFileSync(new URL('../fish-edition/spacc/grinder-definition.md', import.meta.url), 'utf8');
  for (const [name, rules] of Object.entries(SET_RULES)) {
    assert.ok(doc.includes(`| ${name.replace(/^/, '')}`) || doc.includes(`**${name}**`) || doc.includes(name), `${name} in the doc`);
    assert.ok(doc.includes('`' + rules + '`'), `${name}: the doc holds the same string`);
    const parsed = Object.fromEntries(rules.split(',').map((kv) => kv.split('=')).map(([k, v]) => [k, Number(v)]));
    const norm = normalizeRules(parsed);
    for (const [k, v] of Object.entries(parsed)) assert.equal(norm[k], v, `${name}: ${k}=${v} is a rule level`);
  }
});

test('score: weight × win rate, SDs in quadrature, missing entries listed', () => {
  const all = entries().map((e) => ({ list: e.list, set: e.set, wins: 50, n: 100 }));
  const s = score(all);
  assert.ok(Math.abs(s.total - 500) < 1e-9);
  assert.ok(Math.abs(s.sd - 0.05 * Math.sqrt(2 * 100 ** 2 + 16 * 50 ** 2)) < 1e-9);
  assert.deepEqual(s.missing, []);
  const part = score(all.slice(0, 4));
  assert.equal(part.rows.length, 4); assert.equal(part.missing.length, 14);
  assert.match(format(part, { bot: 'x', seeds: 100, seed: 1 }), /14 entries not run/);
  assert.equal(score(entries().map((e) => ({ list: e.list, set: e.set, wins: 10, n: 10 }))).total, 1000);
  // evobot's measured rates (#197, grinder doc §6): plain 44 / 73, solo sets 33 13 19 16, co-op sets 63 30 55 15 15 5
  const evo = { 'solo-ULT': 44, 'coop-ULT': 73, 'solo-H5': 33, 'solo-H10': 13, 'solo-F9': 19, 'solo-C3': 16, 'coop-H5': 63, 'coop-H10': 30, 'coop-C3': 55, 'coop-CB2': 15, 'coop-H10B': 15, 'coop-CO10': 5 };
  const e = score(entries().map((x) => ({ list: x.list, set: x.set, wins: evo[`${x.list}-${x.set}`] ?? 0, n: 100 })));
  assert.ok(Math.abs(e.total - 249) < 1, `evobot ${e.total}`);
});
