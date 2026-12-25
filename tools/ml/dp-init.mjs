#!/usr/bin/env node
// (fork) rlbot #197: initialize a multi-head Decision-Point MLP bundle checkpoint.
//   node tools/ml/dp-init.mjs --size small|medium|large|xlarge --out FILE [--seed 42]

import fs from 'node:fs';
import path from 'node:path';
import { initMlp } from '../../server/match/ml/mlp.js';
import { DP_HEAD_SPECS } from '../../server/match/ml/dpFeatures.js';

const PRESET_SIZES = { small: [32, 16], medium: [64, 32], large: [128, 64], xlarge: [192, 96] };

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

export function createDpBundle({ size = 'medium', hiddenSizes = null, seed = 42 } = {}) {
  const hs = hiddenSizes || PRESET_SIZES[size] || PRESET_SIZES.medium;
  const heads = {};
  let idx = 0;
  for (const [phase, spec] of Object.entries(DP_HEAD_SPECS)) {
    idx++;
    heads[phase] = initMlp({
      kind: `dp-${phase}`,
      modelId: `dp-${size}-${phase}-0`,
      size,
      hiddenSizes: hs,
      inputDim: spec.inputDim,
      outputDim: spec.outputDim,
      seed: seed + idx * 101,
    });
  }
  return {
    kind: 'decision-point',
    version: 1,
    modelId: `dp-${size}-0`,
    size,
    hiddenSizes: [...hs],
    heads,
    trainMeta: { steps: 0, recordsSeen: 0, samplesSeen: 0, includeFastForward: false, valLoss: null, history: [] },
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('dp-init.mjs')) {
  const opt = parseArgs(process.argv.slice(2));
  if (!opt.out) {
    console.error('usage: node tools/ml/dp-init.mjs --size small|medium|large --out FILE [--seed N]');
    process.exit(2);
  }
  const hiddenSizes = opt.hidden ? String(opt.hidden).split(',').map((s) => Math.max(4, Math.floor(Number(s)))) : null;
  const bundle = createDpBundle({ size: String(opt.size), hiddenSizes, seed: Number(opt.seed) || 42 });
  const outPath = path.resolve(String(opt.out));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmp = `${outPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bundle));
  fs.renameSync(tmp, outPath);
  console.log(`Initialized DP bundle (${opt.size}, hidden=${bundle.hiddenSizes.join('x')}, heads=${Object.keys(bundle.heads).length}) -> ${outPath}`);
}
