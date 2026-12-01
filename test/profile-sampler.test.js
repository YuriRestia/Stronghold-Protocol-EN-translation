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
      if (space === 'tempo-engines') assert.equal(a.knobs.bond, 'none', 'the shipped-bot space never pushes an Alliance');
      assert.equal(ids.includes('take-members'), a.knobs.members === 'buy');
      seen.add(JSON.stringify(a.knobs));
    }
    assert.ok(seen.size > 1, `${space}: the knobs vary`);
  }
  assert.throws(() => sampleProfile('nope', 1), /unknown sampler space/);
});
