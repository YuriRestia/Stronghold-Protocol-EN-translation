// (fork) Official clip crossfades by model, 锏's case (data/spine-mix.json through public/js/render/spinemix.js
// officialMix; first a two-model table in spine.js, folded into the per-model table on 2026-12-13): her default model and
// her outfit cut between clips (official SkeletonDataAsset defaultMix 0, no pairs — CN chararts / skinpack
// char_4116_blkkgt.ab), so her Skill_3_Begin plays out before Skill_3_Loop hides her body; a model the table does not
// list keeps the fork's fixed blends (null).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { officialMix, setSpineMix } from '../../public/js/render/spinemix.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'assets.json'), 'utf8'));
before(() => setSpineMix(JSON.parse(readFileSync(path.join(ROOT, 'data', 'spine-mix.json'), 'utf8'))));
after(() => setSpineMix(null));

const cut = { d: 0, pairs: [] };

test('her default model and her outfit take the official crossfade 0, from their manifest entries', () => {
  const def = manifest.chars.char_4116_blkkgt.spine;
  assert.deepEqual(officialMix(def.front), cut);
  assert.deepEqual(officialMix(def.back), cut);
  const outfit = manifest.outfits.chars['char_4116_blkkgt@witch#5'];
  assert.ok(outfit, 'the outfit entry');
  assert.deepEqual(officialMix(outfit.spine.front), cut);
});

test('a served URL with a content-hash segment names the same model; a model not in the table keeps the fork blends', () => {
  assert.deepEqual(officialMix({ skel: '/assets/~1a2b3c/spine/op/char_4116_blkkgt/front/char_4116_blkkgt.skel' }), cut);
  assert.equal(officialMix({ skel: '/assets/plugin/x/front/not_a_client_model.skel' }), null);
  assert.equal(officialMix(null), null);
});
