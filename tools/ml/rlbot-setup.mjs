#!/usr/bin/env node
// (fork) rlbot #197: idempotent bootstrap script for our unattended 0-token local ML compute loop.
// Generates `compute/local/rlbot-config.json`, `compute/local/jobs/*.json`, initial v2/DP checkpoints,
// an initial `rlbot-0` snapshot, and `compute/out/rlbot-dashboard.html` without overwriting existing files.
//   node tools/ml/rlbot-setup.mjs [--force] [--dry-run] [--jobs-only]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const dryRun = args.has('--dry-run');
const jobsOnly = args.has('--jobs-only');

const LOCAL_DIR = 'compute/local';
const JOBS_DIR = path.join(LOCAL_DIR, 'jobs');
const MANIFEST_PATH = 'tools/ml/scenarios/curated/manifest.json';

function writeIfNeeded(filePath, obj) {
  const exists = fs.existsSync(filePath);
  if (exists && !force) {
    console.log(`skip (exists): ${filePath}`);
    return false;
  }
  console.log(`${dryRun ? 'would write' : exists ? 'overwrite' : 'write'}: ${filePath}`);
  if (dryRun) return true;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`);
  return true;
}

function runIfMissing(targetPath, label, script, scriptArgs) {
  if (fs.existsSync(targetPath) && !force) {
    console.log(`skip (exists): ${targetPath}`);
    return;
  }
  console.log(`${dryRun ? 'would run' : 'run'}: ${label}`);
  if (dryRun) return;
  execFileSync(process.execPath, [script, ...scriptArgs], { stdio: 'inherit' });
}

const config = {
  dpIncludeFastForward: false,
  surrogateTopM: 3,
  surrogateGenerateN: 20,
  enableRecipes: false,
  enableCompRouter: false,
};

const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : { scenarios: [] };
const giftVariants = [];
for (const entry of manifest.scenarios || []) {
  const scenPath = entry.path || `tools/ml/scenarios/curated/${entry.id}.json`;
  const scenName = entry.id || path.basename(scenPath, '.json');
  giftVariants.push({
    name: `teacher-${scenName}`,
    args: [
      '--profile', 'tools/ml/profiles/teacher-combo-iso.json',
      '--scenario', scenPath,
      '--records', `compute/out/rlbot-records/gift/teacher-${scenName}`,
    ],
  });
  giftVariants.push({
    name: `rlbot-${scenName}`,
    args: [
      '--profile', 'compute/out/rlbot-snapshots/rlbot-latest.json',
      '--scenario', scenPath,
      '--records', `compute/out/rlbot-records/gift/rlbot-${scenName}`,
    ],
  });
}

const surrogateTrainJob = (sz) => ({
  id: `rlbot-train-surrogate-${sz}-v2`,
  argv: [
    'tools/ml/surrogate-train.mjs',
    '--size', sz,
    '--in', '{prev}',
    '--init', `compute/out/rlbot-models/surrogate/${sz}-v2-init.json`,
    '--records', 'compute/out/rlbot-records/diverse,compute/out/rlbot-records/diy,compute/out/rlbot-records/eval,logs/records,compute/out/rlbot-records/gift',
    '--cache', 'compute/out/rlbot-cache/surrogate',
    '--out', '{out}',
    '--latest', `compute/out/rlbot-models/surrogate/${sz}-v2-latest.json`,
    '--best', `compute/out/rlbot-models/surrogate/${sz}-v2-best.json`,
    '--global-best', 'compute/out/rlbot-models/surrogate/best.json',
    '--snapshots', 'compute/out/rlbot-models/surrogate/snapshots',
    '--steps', '200',
    '--snap-every', '5',
  ],
  seed: 1,
  size: 1,
  sequential: true,
  minIntervalMs: 120000,
});

const dpTrainJob = (sz) => ({
  id: `rlbot-train-dp-${sz}`,
  disabled: true,
  argv: [
    'tools/ml/dp-train.mjs',
    '--size', sz,
    '--in', '{prev}',
    '--init', `compute/out/rlbot-models/dp/${sz}-init.json`,
    '--config', 'compute/local/rlbot-config.json',
    '--records', 'compute/out/rlbot-records/diverse,compute/out/rlbot-records/diy,compute/out/rlbot-records/gift,compute/out/rlbot-records/ff,logs/records',
    '--cache', 'compute/out/rlbot-cache/dp',
    '--out', '{out}',
    '--latest', `compute/out/rlbot-models/dp/${sz}-latest.json`,
    '--best', `compute/out/rlbot-models/dp/${sz}-best.json`,
    '--global-best', 'compute/out/rlbot-models/dp/best.json',
    '--snapshots', 'compute/out/rlbot-models/dp/snapshots',
    '--steps', '200',
    '--snap-every', '5',
    '--weight-power', '4',
  ],
  seed: 1,
  size: 1,
  sequential: true,
  minIntervalMs: 60000,
});

const jobs = [
  ['disable-evobot-solo.json', { id: 'evobot-solo', disabled: true }],
  ['disable-legacy-solo.json', { id: 'legacy-solo', disabled: true }],
  ['rlbot-data-diverse.json', {
    id: 'rlbot-data-diverse',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS', '--sampler', 'diverse-v1',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--records', 'compute/out/rlbot-records/diverse', '--json', '{out}', '--quiet',
    ],
    seed: 810001,
    size: 4,
    maxConcurrent: 4,
  }],
  ['rlbot-data-diy.json', {
    id: 'rlbot-data-diy',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}',
      '--jobs', '1', '--records', 'compute/out/rlbot-records/diy', '--json', '{out}', '--quiet',
    ],
    seed: 850001,
    size: 2,
    maxConcurrent: 4,
    variants: [
      { name: 'nothing', args: ['--profile', 'tools/ml/profiles/diy-nothing.json'] },
      { name: 'classic', args: ['--profile', 'tools/ml/profiles/diy-classic.json'] },
      { name: 'oldmeta', args: ['--profile', 'tools/ml/profiles/diy-oldmeta.json'] },
      { name: 'newmeta', args: ['--profile', 'tools/ml/profiles/diy-newmeta.json'] },
    ],
  }],
  ['rlbot-data-ff.json', {
    id: 'rlbot-data-ff',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--surrogate-battle', 'compute/out/rlbot-models/surrogate/best.json',
      '--sampler', 'diverse-v1', '--seeds', '{size}', '--seed', '{seed}',
      '--jobs', '1', '--records', 'compute/out/rlbot-records/ff', '--json', '{out}', '--quiet',
    ],
    seed: 910001,
    size: 8,
    maxConcurrent: 1,
    minIntervalMs: 60000,
  }],
  ['rlbot-data-isomorph-gift.json', {
    id: 'rlbot-data-isomorph-gift',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet',
    ],
    seed: 880001,
    size: 2,
    maxConcurrent: 4,
    maxCpuShare: 0.25,
    variants: giftVariants,
  }],
  ['rlbot-train-surrogate-large-v2.json', { ...surrogateTrainJob('large'), disabled: true }],
  ['rlbot-train-surrogate-xlarge-v2.json', { ...surrogateTrainJob('xlarge'), minIntervalMs: 300000 }],
  ['rlbot-train-dp-large.json', dpTrainJob('large')],
  ['rlbot-train-dp-xlarge.json', dpTrainJob('xlarge')],
  ['ml-baseline-prts-solo.json', {
    id: 'ml-baseline-prts-solo',
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 970001,
    size: 4,
    count: 20,
    maxConcurrent: 4,
    variants: [
      { name: 'prts', args: ['--bot', 'prts'] },
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'legacy', args: ['--bot', 'legacy'] },
    ],
  }],
  ['ml-baseline-prts-coop.json', {
    id: 'ml-baseline-prts-coop',
    argv: ['tools/botbench.mjs', '--configs', 'coop4:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 975001,
    size: 2,
    count: 20,
    maxConcurrent: 4,
    variants: [
      { name: 'prts', args: ['--bot', 'prts'] },
      { name: 'evobot', args: ['--bot', 'evobot'] },
    ],
  }],
  ['ml-train-vstate-gbdt.json', {
    id: 'ml-train-vstate-gbdt',
    argv: [
      'tools/ml/vstate-train.mjs',
      '--in', '{prev}',
      '--records', 'compute/out/rlbot-records/diverse,compute/out/rlbot-records/diy,compute/out/rlbot-records/gift,compute/out/rlbot-records/eval,logs/records',
      '--cache', 'compute/out/ml-v2/cache/vstate',
      '--out', '{out}',
      '--latest', 'compute/out/ml-v2/vstate/latest.json',
      '--best', 'compute/out/ml-v2/vstate/best.json',
      '--profile', 'compute/out/ml-v2/vstate/vstate-profile.json',
      '--surrogate', 'compute/out/rlbot-models/surrogate/best.json',
      '--trees-per-chunk', '20',
      '--max-trees', '200',
      '--max-cache-backfill', '2500',
    ],
    seed: 1,
    size: 1,
    count: 10,
    sequential: true,
    minIntervalMs: 10000,
  }],
  ['ml-eval-vstate.json', {
    id: 'ml-eval-vstate',
    after: ['ml-train-vstate-gbdt'],
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--profile', 'compute/out/ml-v2/vstate/vstate-profile.json',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--json', '{out}', '--quiet',
    ],
    seed: 970001,
    size: 4,
    count: 20,
    maxConcurrent: 4,
  }],
  ['ml-evo-tactics.json', {
    id: 'ml-evo-tactics',
    argv: [
      'tools/ml/evo-tactics-search.mjs',
      '--archive', 'compute/out/ml-v2/evo-archive.json',
      '--best', 'compute/out/ml-v2/evo-best-profile.json',
      '--surrogate', 'compute/out/rlbot-models/surrogate/best.json',
      '--seed', '{seed}',
      '--eval-seeds', '16',
      '--max-cpu-hrs', '40',
      '--out', '{out}',
    ],
    seed: 1,
    size: 1,
    count: 120,
    maxConcurrent: 6,
  }],
  ['ml-evo-confirm.json', {
    id: 'ml-evo-confirm',
    after: ['ml-evo-tactics'],
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--profile', 'compute/out/ml-v2/evo-best-profile.json',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--json', '{out}', '--quiet',
    ],
    seed: 980001,
    size: 4,
    count: 10,
    maxConcurrent: 4,
  }],
  ['ml-c2-prts-fast-solo.json', {
    id: 'ml-c2-prts-fast-solo',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--json', '{out}', '--quiet',
    ],
    seed: 970001,
    size: 4,
    count: 20,
    maxConcurrent: 6,
    variants: [
      { name: 'prts-noplan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-noplan.json'] },
      { name: 'prts-anchor-fast', args: ['--profile', 'compute/out/ml-v2/profiles/prts-anchor-fast.json'] },
      { name: 'prts-r1plan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-r1plan.json'] },
    ],
  }],
  ['ml-c2-prts-fast-coop.json', {
    id: 'ml-c2-prts-fast-coop',
    argv: [
      'tools/botbench.mjs', '--configs', 'coop4:ABYSS',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--json', '{out}', '--quiet',
    ],
    seed: 975001,
    size: 1,
    count: 40,
    maxConcurrent: 4,
    variants: [
      { name: 'prts-noplan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-noplan.json'] },
      { name: 'prts-r1plan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-r1plan.json'] },
    ],
  }],
  ['ml-c2-evo-s32.json', {
    id: 'ml-c2-evo-s32',
    argv: [
      'tools/ml/evo-tactics-search.mjs',
      '--archive', 'compute/out/ml-v2/evo-archive-s32.json',
      '--best', 'compute/out/ml-v2/evo-best-s32.json',
      '--surrogate', 'compute/out/rlbot-models/surrogate/best.json',
      '--seed', '{seed}', '--eval-seeds', '32', '--max-cpu-hrs', '30', '--out', '{out}',
    ],
    seed: 1001,
    size: 1,
    count: 80,
    maxConcurrent: 6,
  }],
  ['ml-c2-evo-confirm-s32.json', {
    id: 'ml-c2-evo-confirm-s32',
    after: ['ml-c2-evo-s32'],
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--profile', 'compute/out/ml-v2/evo-best-s32.json',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--json', '{out}', '--quiet',
    ],
    seed: 970001,
    size: 4,
    count: 20,
    maxConcurrent: 4,
  }],
  ['rlbot-eval-latest.json', {
    id: 'rlbot-eval-latest',
    argv: [
      'tools/botbench.mjs', '--configs', 'solo:ABYSS',
      '--profile', 'compute/out/rlbot-snapshots/rlbot-latest.json',
      '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1',
      '--records', 'compute/out/rlbot-records/eval', '--json', '{out}', '--quiet',
    ],
    seed: 950001,
    size: 4,
    maxConcurrent: 1,
    maxCpuShare: 0.15,
    minIntervalMs: 300000,
  }],
  ['rlbot-snapshot.json', {
    id: 'rlbot-snapshot',
    argv: ['tools/ml/rlbot-snapshot.mjs', '--out', '{out}'],
    seed: 1,
    size: 1,
    sequential: true,
    minIntervalMs: 1800000,
  }],
  ['rlbot-dashboard.json', {
    id: 'rlbot-dashboard',
    argv: ['tools/ml/rlbot-dashboard.mjs', '--stamp', '{out}'],
    seed: 1,
    size: 1,
    sequential: true,
    minIntervalMs: 60000,
  }],
  // Cycle 3: Fair Modular evobot x prts Hybridization + Clean V(state) + Tactics v3
  ['ml-c3-hybrid-solo.json', {
    id: 'ml-c3-hybrid-solo',
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 971001,
    size: 4,
    count: 30,
    maxConcurrent: 6,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'evo-prts-draft', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-draft.json'] },
      { name: 'evo-prts-items', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-items.json'] },
      { name: 'evo-prts-place', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-place.json'] },
      { name: 'evo-prts-hybrid', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-hybrid.json'] },
      { name: 'prts-fair-only', args: ['--profile', 'compute/out/ml-v3/profiles/prts-fair-only.json'] },
    ],
  }],
  ['ml-c3-hybrid-coop.json', {
    id: 'ml-c3-hybrid-coop',
    argv: ['tools/botbench.mjs', '--configs', 'coop4:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 976001,
    size: 1,
    count: 60,
    maxConcurrent: 4,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'evo-prts-place', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-place.json'] },
      { name: 'evo-prts-hybrid', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-hybrid.json'] },
      { name: 'prts-fair-only', args: ['--profile', 'compute/out/ml-v3/profiles/prts-fair-only.json'] },
    ],
  }],
  ['ml-c3-train-vstate-400.json', {
    id: 'ml-c3-train-vstate-400',
    argv: [
      'tools/ml/vstate-train.mjs',
      '--in', '{prev}',
      '--records', 'compute/out/rlbot-records/diverse,compute/out/rlbot-records/diy,compute/out/rlbot-records/gift,compute/out/rlbot-records/eval,logs/records',
      '--cache', 'compute/out/ml-v2/cache/vstate',
      '--out', '{out}',
      '--latest', 'compute/out/ml-v3/vstate/latest.json',
      '--best', 'compute/out/ml-v3/vstate/best.json',
      '--profile-dir', 'compute/out/ml-v3/vstate',
      '--trees-per-chunk', '25',
      '--max-trees', '400',
      '--max-cache-backfill', '5000',
    ],
    seed: 1,
    size: 1,
    count: 16,
    sequential: true,
    minIntervalMs: 5000,
  }],
  ['ml-c3-eval-vstate-clean.json', {
    id: 'ml-c3-eval-vstate-clean',
    after: ['ml-c3-train-vstate-400'],
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 971001,
    size: 4,
    count: 30,
    maxConcurrent: 4,
    variants: [
      { name: 'vstate-clean-loose', args: ['--profile', 'compute/out/ml-v3/vstate/vstate-clean-loose.json'] },
      { name: 'vstate-clean-strict', args: ['--profile', 'compute/out/ml-v3/vstate/vstate-clean-strict.json'] },
      { name: 'vstate-level-only', args: ['--profile', 'compute/out/ml-v3/vstate/vstate-level-only.json'] },
    ],
  }],
  ['ml-c3-evo-solo-s24.json', {
    id: 'ml-c3-evo-solo-s24',
    after: ['ml-c3-train-vstate-400'],
    argv: [
      'tools/ml/evo-tactics-search.mjs', '--v3',
      '--archive', 'compute/out/ml-v3/evo-archive-solo-s24.json',
      '--best', 'compute/out/ml-v3/evo-best-solo-s24.json',
      '--vstate', 'compute/out/ml-v3/vstate/best.json',
      '--seed', '{seed}', '--eval-seeds', '24', '--bench-jobs', '2',
      '--base-seed', '960001', '--max-cpu-hrs', '90', '--out', '{out}',
    ],
    seed: 1,
    size: 1,
    count: 320,
    maxConcurrent: 4,
  }],
  ['ml-c3-evo-coop-s12.json', {
    id: 'ml-c3-evo-coop-s12',
    after: ['ml-c3-train-vstate-400'],
    argv: [
      'tools/ml/evo-tactics-search.mjs', '--v3', '--configs', 'coop4:ABYSS',
      '--archive', 'compute/out/ml-v3/evo-archive-coop-s12.json',
      '--best', 'compute/out/ml-v3/evo-best-coop-s12.json',
      '--vstate', 'compute/out/ml-v3/vstate/best.json',
      '--seed', '{seed}', '--eval-seeds', '12', '--bench-jobs', '4',
      '--base-seed', '965001', '--max-cpu-hrs', '90', '--out', '{out}',
    ],
    seed: 1,
    size: 1,
    count: 160,
    maxConcurrent: 2,
  }],
  ['ml-c3-confirm-solo.json', {
    id: 'ml-c3-confirm-solo',
    after: ['ml-c3-evo-solo-s24', 'ml-c3-evo-coop-s12'],
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 980001,
    size: 4,
    count: 50,
    maxConcurrent: 6,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'c3-evo-solo-best', args: ['--profile', 'compute/out/ml-v3/evo-best-solo-s24.json'] },
      { name: 'c3-evo-coop-best', args: ['--profile', 'compute/out/ml-v3/evo-best-coop-s12.json'] },
    ],
  }],
  ['ml-c3-confirm-coop.json', {
    id: 'ml-c3-confirm-coop',
    after: ['ml-c3-evo-solo-s24', 'ml-c3-evo-coop-s12'],
    argv: ['tools/botbench.mjs', '--configs', 'coop4:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 985001,
    size: 1,
    count: 80,
    maxConcurrent: 4,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'prts-r1plan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-r1plan.json'] },
      { name: 'c3-evo-coop-best', args: ['--profile', 'compute/out/ml-v3/evo-best-coop-s12.json'] },
      { name: 'c3-evo-solo-best', args: ['--profile', 'compute/out/ml-v3/evo-best-solo-s24.json'] },
    ],
  }],
  ['ml-c3b-evo-solo-s64.json', {
    id: 'ml-c3b-evo-solo-s64',
    after: ['ml-c3-confirm-solo'],
    argv: [
      'tools/ml/evo-tactics-search.mjs', '--v3',
      '--archive', 'compute/out/ml-v3/evo-archive-solo-s64.json',
      '--best', 'compute/out/ml-v3/evo-best-solo-s64.json',
      '--seed-from-archive', 'compute/out/ml-v3/evo-archive-solo-s24.json',
      '--vstate', 'compute/out/ml-v3/vstate/best.json',
      '--seed', '{seed}', '--eval-seeds', '64', '--bench-jobs', '4',
      '--base-seed', '961001', '--max-cpu-hrs', '220', '--out', '{out}',
    ],
    seed: 1,
    size: 1,
    count: 250,
    maxConcurrent: 3,
  }],
  ['ml-c3b-confirm-solo-400.json', {
    id: 'ml-c3b-confirm-solo-400',
    after: ['ml-c3b-evo-solo-s64'],
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 990001,
    size: 4,
    count: 100,
    maxConcurrent: 6,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'c3b-evo-solo-s64-best', args: ['--profile', 'compute/out/ml-v3/evo-best-solo-s64.json'] },
    ],
  }],
  ['ml-c3b-multimode.json', {
    id: 'ml-c3b-multimode',
    after: ['ml-c3b-evo-solo-s64'],
    argv: ['tools/botbench.mjs', '--configs', 'solo:HARD,coop4:HARD', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 992001,
    size: 2,
    count: 40,
    maxConcurrent: 4,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot'] },
      { name: 'c3b-evo-solo-s64-best', args: ['--profile', 'compute/out/ml-v3/evo-best-solo-s64.json'] },
      { name: 'c3-evo-coop-best', args: ['--profile', 'compute/out/ml-v3/evo-best-coop-s12.json'] },
    ],
  }],
  ['ml-c3-records-highwin-solo.json', {
    id: 'ml-c3-records-highwin-solo',
    after: ['ml-c3-hybrid-solo', 'ml-c3-hybrid-coop'],
    argv: ['tools/botbench.mjs', '--configs', 'solo:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 940001,
    size: 4,
    count: 150,
    'limit-is-soft': true,
    maxConcurrent: 2,
    minIntervalMs: 15000,
    variants: [
      { name: 'evobot', args: ['--bot', 'evobot', '--records', 'compute/out/ml-v3/records/evobot-solo'] },
      { name: 'evo-prts-hybrid', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-hybrid.json', '--records', 'compute/out/ml-v3/records/hybrid-solo'] },
    ],
  }],
  ['ml-c3-records-highwin-coop.json', {
    id: 'ml-c3-records-highwin-coop',
    after: ['ml-c3-hybrid-solo', 'ml-c3-hybrid-coop'],
    argv: ['tools/botbench.mjs', '--configs', 'coop4:ABYSS', '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'],
    seed: 945001,
    size: 1,
    count: 150,
    'limit-is-soft': true,
    maxConcurrent: 2,
    minIntervalMs: 15000,
    variants: [
      { name: 'prts-r1plan', args: ['--profile', 'compute/out/ml-v2/profiles/prts-r1plan.json', '--records', 'compute/out/ml-v3/records/prts-r1plan-coop'] },
      { name: 'evo-prts-hybrid', args: ['--profile', 'compute/out/ml-v3/profiles/evo-prts-hybrid.json', '--records', 'compute/out/ml-v3/records/hybrid-coop'] },
    ],
  }],
  ['ml-c3c-train-vstate-v2.json', {
    id: 'ml-c3c-train-vstate-v2',
    after: ['ml-c3-records-highwin-solo', 'ml-c3-records-highwin-coop'],
    argv: [
      'tools/ml/vstate-train.mjs',
      '--in', '{prev}',
      '--records', 'compute/out/rlbot-records/diverse,compute/out/rlbot-records/diy,compute/out/rlbot-records/gift,compute/out/rlbot-records/eval,logs/records,compute/out/ml-v3/records/evobot-solo,compute/out/ml-v3/records/hybrid-solo,compute/out/ml-v3/records/prts-r1plan-coop,compute/out/ml-v3/records/hybrid-coop',
      '--cache', 'compute/out/ml-v2/cache/vstate',
      '--out', '{out}',
      '--latest', 'compute/out/ml-v3/vstate-v2/latest.json',
      '--best', 'compute/out/ml-v3/vstate-v2/best.json',
      '--profile-dir', 'compute/out/ml-v3/vstate-v2',
      '--trees-per-chunk', '25',
      '--max-trees', '400',
      '--max-cache-backfill', '5000',
    ],
    seed: 1,
    size: 1,
    count: 16,
    sequential: true,
    minIntervalMs: 5000,
  }],
];

const c3Profiles = {
  'evo-prts-draft.json': {
    id: 'evo-prts-draft',
    tactics: [
      'prts-draft',
      { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
      { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
    ],
  },
  'evo-prts-items.json': {
    id: 'evo-prts-items',
    tactics: [
      { tactic: 'prts-preamble', params: { stance: 'auto' } },
      { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
      { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
      { tactic: 'prts-items', params: { useLastPrepSearch: false } },
    ],
  },
  'evo-prts-place.json': {
    id: 'evo-prts-place',
    tactics: [
      { tactic: 'prts-preamble', params: { stance: 'auto' } },
      { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
      { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
      { tactic: 'prts-placement', params: { useLastPrepSearch: false } },
    ],
  },
  'evo-prts-hybrid.json': {
    id: 'evo-prts-hybrid',
    tactics: [
      { tactic: 'prts-preamble', params: { stance: 'auto' } },
      'prts-draft',
      'prts-diy-t6',
      { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
      { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
      { tactic: 'prts-items', params: { useLastPrepSearch: false } },
      { tactic: 'prts-placement', params: { useLastPrepSearch: false } },
    ],
  },
  'prts-fair-only.json': {
    id: 'prts-fair-only',
    base: 'none',
    maxRefreshes: 24,
    tactics: [
      'prts-draft',
      'prts-diy-t6',
      { tactic: 'prts-economy', params: { foresight: false, usePlanner: false, useLastPrepSearch: false } },
      { tactic: 'prts-items', params: { useLastPrepSearch: false } },
      { tactic: 'prts-placement', params: { useLastPrepSearch: false } },
    ],
  },
};

writeIfNeeded(path.join(LOCAL_DIR, 'rlbot-config.json'), config);
for (const [file, prof] of Object.entries(c3Profiles)) writeIfNeeded(path.join('compute/out/ml-v3/profiles', file), prof);
for (const [file, job] of jobs) writeIfNeeded(path.join(JOBS_DIR, file), job);

if (!jobsOnly) {
  runIfMissing('compute/out/rlbot-models/surrogate/large-v2-init.json', 'surrogate-init large', 'tools/ml/surrogate-init.mjs', ['--size', 'large', '--seed', '142', '--out', 'compute/out/rlbot-models/surrogate/large-v2-init.json']);
  runIfMissing('compute/out/rlbot-models/surrogate/xlarge-v2-init.json', 'surrogate-init xlarge', 'tools/ml/surrogate-init.mjs', ['--size', 'xlarge', '--seed', '242', '--out', 'compute/out/rlbot-models/surrogate/xlarge-v2-init.json']);
  runIfMissing('compute/out/rlbot-models/dp/large-init.json', 'dp-init large', 'tools/ml/dp-init.mjs', ['--size', 'large', '--seed', '42', '--out', 'compute/out/rlbot-models/dp/large-init.json']);
  runIfMissing('compute/out/rlbot-models/dp/xlarge-init.json', 'dp-init xlarge', 'tools/ml/dp-init.mjs', ['--size', 'xlarge', '--seed', '242', '--out', 'compute/out/rlbot-models/dp/xlarge-init.json']);
  runIfMissing('compute/out/rlbot-snapshots/rlbot-latest.json', 'initial rlbot snapshot', 'tools/ml/rlbot-snapshot.mjs', []);
  runIfMissing('compute/out/rlbot-dashboard.html', 'initial rlbot dashboard', 'tools/ml/rlbot-dashboard.mjs', []);
}

console.log('rlbot-setup complete. Run `node tools/compute.mjs --detach` to start the loop.');
