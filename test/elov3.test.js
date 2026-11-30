import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SET_RULES, LISTS, entries, entryWeight, score, format, MAX_SCORE } from '../tools/elov3.mjs';
import { normalizeRules } from '../shared/rules.js';

test('16 entries, 8 solo and 8 co-op, worth 1000 in all', () => {
  assert.equal(entries().length, 16);
  assert.equal(entries().filter((e) => e.list === 'solo').length, 8);
  assert.equal(entryWeight() * 16, MAX_SCORE);
  for (const l of Object.values(LISTS)) for (const s of l.sets) assert.ok(SET_RULES[s], s);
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
  assert.ok(Math.abs(s.sd - Math.sqrt(16) * entryWeight() * 0.05) < 1e-9);
  assert.deepEqual(s.missing, []);
  const part = score(all.slice(0, 4));
  assert.equal(part.rows.length, 4); assert.equal(part.missing.length, 12);
  assert.match(format(part, { bot: 'x', seeds: 100, seed: 1 }), /12 entries not run/);
  assert.equal(score(entries().map((e) => ({ list: e.list, set: e.set, wins: 10, n: 10 }))).total, 1000);
});
