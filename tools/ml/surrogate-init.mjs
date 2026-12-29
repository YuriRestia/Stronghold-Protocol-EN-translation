#!/usr/bin/env node
// (fork) rlbot #197: initialize a deterministic Battle Surrogate MLP checkpoint.
//   node tools/ml/surrogate-init.mjs --size small|medium|large|xlarge --out FILE [--seed 42] [--hidden 64,32]

import fs from 'node:fs';
import path from 'node:path';
import { initMlp } from '../../server/match/ml/mlp.js';
import { SURROGATE_FEATURE_NAMES, SURROGATE_FEATURE_VERSION } from '../../server/match/ml/surrogateFeatures.js';

const PRESET_SIZES = {
  small: [32, 16],
  medium: [64, 32],
  large: [128, 64],
  xlarge: [192, 96],
};

function parseArgs(argv) {
  const opt = { size: 'medium', seed: 42 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    opt[k] = v;
  }
  return opt;
}

const opt = parseArgs(process.argv.slice(2));
if (!opt.out) {
  console.error('usage: node tools/ml/surrogate-init.mjs --size small|medium|large --out FILE [--seed N]');
  process.exit(2);
}

const hiddenSizes = opt.hidden
  ? String(opt.hidden).split(',').map((s) => Math.max(4, Math.floor(Number(s))))
  : (PRESET_SIZES[opt.size] || PRESET_SIZES.medium);
const seed = Number(opt.seed) || 42;
const model = initMlp({
  kind: 'battle-surrogate',
  modelId: `surrogate-${opt.size}-0`,
  size: String(opt.size),
  hiddenSizes,
  inputDim: SURROGATE_FEATURE_NAMES.length,
  outputDim: 3, // [clean01, leakFrac, bossDmgFrac]
  featureNames: SURROGATE_FEATURE_NAMES,
  seed,
});
model.featureVersion = SURROGATE_FEATURE_VERSION;

const outPath = path.resolve(String(opt.out));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tmp = `${outPath}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(model));
fs.renameSync(tmp, outPath);
console.log(`Initialized battle surrogate (${opt.size}, hidden=${hiddenSizes.join('x')}, dim=${SURROGATE_FEATURE_NAMES.length}) -> ${outPath}`);
