import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleProfile, SAMPLER_SPACES } from '../tools/profile-sampler.mjs';
import { profileFromData } from '../server/match/botStrategies.js';

test('sampleProfile: deterministic per seed, a valid profile, knobs match the tactics', () => {
  for (const space of SAMPLER_SPACES) {
    const seen = new Set();
    for (let seed = 1; seed <= 200; seed++) {
      const a = sampleProfile(space, seed), b = sampleProfile(space, seed);
      assert.deepEqual(a, b);
      profileFromData(a.def); // throws on an unknown tactic or a bad parameter
      const ids = a.def.tactics.map((t) => t.tactic);
      assert.equal(ids.includes('take-engines'), a.knobs.engines === 'yan');
      assert.equal(ids.includes('plan-bond'), a.knobs.bond !== 'none');
      assert.equal(ids.includes('level-first'), a.knobs.tempo > 0);
      if (space === 'tempo-engines' || space === 'alloc-v1') assert.equal(a.knobs.bond, 'none', 'a shipped-bot space never pushes an Alliance');
      assert.equal(ids.includes('take-members'), a.knobs.members === 'buy');
      seen.add(JSON.stringify(a.knobs));
    }
    assert.ok(seen.size > 1, `${space}: the knobs vary`);
  }
  assert.throws(() => sampleProfile('nope', 1), /unknown sampler space/);
});

test('alloc-v1: the budget knobs reach the legacy tactics they name, and every value of each is drawn', () => {
  const caps = new Set(), l5 = new Set(), res = new Set();
  for (let seed = 1; seed <= 300; seed++) {
    const { def, knobs } = sampleProfile('alloc-v1', seed);
    const by = Object.fromEntries(def.tactics.map((x) => [x.tactic, x.params]));
    assert.equal(by['legacy-buy'].maxRefreshes, knobs.refreshCap);
    assert.equal(by['legacy-level'].level5From, knobs.level5From);
    assert.equal(by['plan-items'].reserve, knobs.itemsReserve);
    caps.add(knobs.refreshCap); l5.add(knobs.level5From); res.add(knobs.itemsReserve);
  }
  assert.deepEqual([...caps].sort((a, b) => a - b), [2, 4, 8, 16]);
  assert.deepEqual([...l5].sort((a, b) => a - b), [8, 9, 11]);
  assert.deepEqual([...res].sort((a, b) => a - b), [3, 9, 15]);
  assert.equal(sampleProfile('tempo-engines', 1).def.tactics.some((x) => x.tactic === 'legacy-buy'), false, 'other spaces do not touch the legacy knobs');
});
