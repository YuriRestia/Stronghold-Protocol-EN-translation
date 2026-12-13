// (fork) Official clip crossfades by model (public/js/render/spine.js OFFICIAL_MODEL_MIX / officialModelMix): 锏's default
// model and her outfit's cut between clips (official SkeletonDataAsset defaultMix 0, no pairs — CN chararts /
// skinpack char_4116_blkkgt.ab), so her Skill_3_Begin plays out before Skill_3_Loop hides her body; every other model
// keeps the fork's fixed blends (null).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { officialModelMix, OFFICIAL_MODEL_MIX } from '../../public/js/render/spine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'assets.json'), 'utf8'));

test('her default model and her outfit take the official crossfade 0, from their manifest entries', () => {
  const def = manifest.chars.char_4116_blkkgt.spine;
  assert.equal(officialModelMix(def.front), 0);
  assert.equal(officialModelMix(def.back), 0);
  const outfit = manifest.outfits.chars['char_4116_blkkgt@witch#5'];
  assert.ok(outfit, 'the outfit entry');
  assert.equal(officialModelMix(outfit.spine.front), 0);
});

test('a served URL with a content-hash segment names the same model; other models keep the fork blends', () => {
  assert.equal(officialModelMix({ skel: '/assets/~1a2b3c/spine/op/char_4116_blkkgt/front/char_4116_blkkgt.skel' }), 0);
  assert.equal(officialModelMix({ skel: '/assets/spine/op/char_102_texas/front/char_102_texas.skel' }), null);
  assert.equal(officialModelMix(null), null);
  assert.ok(Object.isFrozen(OFFICIAL_MODEL_MIX));
});
