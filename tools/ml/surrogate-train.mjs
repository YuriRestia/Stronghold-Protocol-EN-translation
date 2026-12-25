#!/usr/bin/env node
// (fork) rlbot #197: incremental, resumable Battle Surrogate MLP trainer for compute.mjs `sequential: true`.
// Never trains on held-out seeds 5001-5300 or fast-forward synthetic battles.
// Validation split is deterministic by whole match seed (`seed % 10 === 0`).

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getData } from '../../server/data.js';
import { extractBattleFeatures, SURROGATE_FEATURE_NAMES, SURROGATE_FEATURE_VERSION } from '../../server/match/ml/surrogateFeatures.js';
import { initMlp, createAdamState, fitNorm, mlpTrainBatch, mlpForward, roundMlpWeights } from '../../server/match/ml/mlp.js';

function parseArgs(argv) {
  const opt = { size: 'medium', steps: 250, batch: 128, lr: 0.001, seed: 42, snapEvery: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    opt[k] = v;
  }
  return opt;
}

const PRESET_SIZES = { small: [32, 16], medium: [64, 32], large: [128, 64], xlarge: [192, 96] };

function collectGz(dirs) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.json.gz')) out.push(p);
    }
  };
  for (const d of dirs) walk(d);
  return out;
}

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function writeAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, filePath);
}

const opt = parseArgs(process.argv.slice(2));
if (!opt.out || !opt.records) {
  console.error('usage: node tools/ml/surrogate-train.mjs --records D1,D2 --out OUT.json [--in PREV] [--size small|medium|large] [--cache DIR] [--best BEST.json] [--global-best GB.json] [--snapshots DIR]');
  process.exit(2);
}

const QUIET = { warn() {}, error() {}, info() {} };
const gd = getData({ log: QUIET });

const size = String(opt.size || 'medium');
const inPath = opt.in && opt.in !== 'none' && fs.existsSync(String(opt.in)) ? String(opt.in) : null;
const initPath = opt.init && fs.existsSync(String(opt.init)) ? String(opt.init) : null;

let model;
if (inPath) {
  model = JSON.parse(fs.readFileSync(inPath, 'utf8'));
} else if (initPath) {
  model = JSON.parse(fs.readFileSync(initPath, 'utf8'));
} else {
  const hiddenSizes = PRESET_SIZES[size] || PRESET_SIZES.medium;
  model = initMlp({
    kind: 'battle-surrogate',
    modelId: `surrogate-${size}-0`,
    size,
    hiddenSizes,
    inputDim: SURROGATE_FEATURE_NAMES.length,
    outputDim: 3,
    featureNames: SURROGATE_FEATURE_NAMES,
    seed: Number(opt.seed) || 42,
  });
}
model.featureVersion = SURROGATE_FEATURE_VERSION;

const cacheDir = opt.cache ? path.resolve(String(opt.cache)) : null;
if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true });

const files = collectGz(String(opt.records).split(',').map((s) => s.trim()).filter(Boolean));
const trainRows = [];
const valRows = [];
let filesLoaded = 0;

for (const file of files) {
  const cacheKey = cacheDir ? path.join(cacheDir, `${path.basename(file, '.json.gz')}.v${SURROGATE_FEATURE_VERSION}.json`) : null;
  let cached = null;
  if (cacheKey && fs.existsSync(cacheKey)) {
    try { cached = JSON.parse(fs.readFileSync(cacheKey, 'utf8')); } catch { cached = null; }
  }
  if (!cached) {
    let rec;
    try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { continue; }
    if (rec.fastForward) {
      cached = { skip: true, seed: rec.seed ?? 0, rows: [] };
    } else {
      const seed = Number(rec.seed) || 0;
      const rows = [];
      const bossBattles = (rec.battles || []).filter((b) => !b.synthetic && (b.kind === 'boss' || b.kind === 'hidden'));
      for (const bt of rec.battles || []) {
        if (bt.synthetic || !bt.spec?.players) continue;
        const bossLike = bt.kind === 'boss' || bt.kind === 'hidden';
        if (!bossLike && !bt.out) continue;
        const poolMax = bt.spec?.sharedBoss?.maxHp || bt.spec?.boss?.poolMax || 0;
        for (const pl of bt.spec.players) {
          const o = bt.out?.[pl.playerId] ?? null;
          if (!bossLike && !o) continue;
          const x = extractBattleFeatures(bt.spec, pl, gd);
          const clean01 = o ? (o.leaks === 0 ? 1 : 0) : null;
          const leakFrac = o ? (o.total > 0 ? Math.min(1, o.leaks / o.total) : 0) : null;
          let bossDmgFrac = null;
          if (bossLike && poolMax > 0) {
            const seatRow = rec.seats?.find((s) => s.seat === pl.playerId);
            if (seatRow?.stats?.bossDamage != null) {
              if (bossBattles.length === 1) {
                bossDmgFrac = Math.min(1.5, Math.max(0, seatRow.stats.bossDamage / poolMax));
              } else if (bossBattles.length === 2 && (rec.seats?.length ?? 0) === 1) {
                if (bt.kind === 'boss') bossDmgFrac = 1.0;
                else {
                  const r14Max = bossBattles[0]?.spec?.boss?.poolMax || bossBattles[0]?.spec?.sharedBoss?.maxHp || 0;
                  bossDmgFrac = Math.min(1.5, Math.max(0, Math.max(0, seatRow.stats.bossDamage - r14Max) / poolMax));
                }
              }
            }
          }
          if (clean01 == null && leakFrac == null && bossDmgFrac == null) continue;
          rows.push({ x, y: [clean01, leakFrac, bossDmgFrac] });
        }
      }
      cached = { skip: false, seed, rows };
    }
    if (cacheKey) writeAtomic(cacheKey, cached);
  }
  if (cached.skip || (cached.seed >= 5001 && cached.seed <= 5300)) continue;
  filesLoaded++;
  const target = cached.seed % 10 === 0 ? valRows : trainRows;
  for (const r of cached.rows) target.push(r);
}

const meta = (model.trainMeta ||= { steps: 0, recordsSeen: 0, samplesSeen: 0, valLoss: null, history: [] });

if (!trainRows.length) {
  console.log(`surrogate-train (${size}): no real training rows found yet (${files.length} files scanned); passing checkpoint through.`);
  writeAtomic(path.resolve(String(opt.out)), model);
  if (opt.latest) writeAtomic(path.resolve(String(opt.latest)), model);
  process.exit(0);
}

if (meta.steps === 0) {
  fitNorm(model, trainRows.map((r) => r.x));
}

const steps = Math.max(1, Number(opt.steps) || 250);
const batchSize = Math.max(8, Math.min(trainRows.length, Number(opt.batch) || 128));
const baseLr = Number(opt.lr) || 0.001;
const effLr = Math.max(baseLr * 0.1, baseLr / (1 + meta.steps / 30000));
const optState = createAdamState(model);
const rnd = mulberry32((Number(opt.seed) || 42) + meta.steps);

let lastTrainLoss = 0;
for (let st = 0; st < steps; st++) {
  const bx = new Array(batchSize);
  const by = new Array(batchSize);
  for (let i = 0; i < batchSize; i++) {
    const row = trainRows[Math.floor(rnd() * trainRows.length)];
    bx[i] = row.x;
    by[i] = row.y;
  }
  lastTrainLoss = mlpTrainBatch(model, bx, by, null, optState, { lr: effLr, weightDecay: 1e-4, lossType: 'surrogate' });
}

roundMlpWeights(model);

// Evaluate validation metrics
const evalRows = valRows.length ? valRows : trainRows.slice(0, Math.min(500, trainRows.length));
let valLoss = 0;
let leakMae = 0;
let leakCount = 0;
let cleanRight = 0;
let cleanCount = 0;
let bossMae = 0;
let bossCount = 0;
for (const r of evalRows) {
  const p = mlpForward(model, r.x);
  if (r.y[0] != null) {
    valLoss += 0.5 * (p[0] - r.y[0]) * (p[0] - r.y[0]);
    cleanCount++;
    if ((p[0] >= 0.5 ? 1 : 0) === r.y[0]) cleanRight++;
  }
  if (r.y[1] != null) {
    valLoss += 0.5 * (p[1] - r.y[1]) * (p[1] - r.y[1]);
    leakMae += Math.abs(Math.max(0, Math.min(1, p[1])) - r.y[1]);
    leakCount++;
  }
  if (r.y[2] != null) {
    valLoss += 0.5 * (p[2] - r.y[2]) * (p[2] - r.y[2]);
    bossMae += Math.abs(Math.max(0, Math.min(1.5, p[2])) - r.y[2]);
    bossCount++;
  }
}
valLoss /= evalRows.length;
leakMae = leakCount ? leakMae / leakCount : 0;
const valCleanAcc = cleanCount ? cleanRight / cleanCount : 0;
const valBossMae = bossCount ? Math.round((bossMae / bossCount) * 1e5) / 1e5 : null;

meta.steps += steps;
meta.recordsSeen = filesLoaded;
meta.samplesSeen = trainRows.length + valRows.length;
meta.valLoss = Math.round(valLoss * 1e5) / 1e5;
meta.valCleanAcc = Math.round(valCleanAcc * 1e4) / 1e4;
meta.valLeakMae = Math.round(leakMae * 1e5) / 1e5;
meta.valBossMae = valBossMae;
meta.valBossSamples = bossCount;
model.modelId = `surrogate-${size}-${meta.steps}`;
meta.history.push({
  step: meta.steps,
  at: new Date().toISOString(),
  trainLoss: Math.round(lastTrainLoss * 1e5) / 1e5,
  valLoss: meta.valLoss,
  valCleanAcc: meta.valCleanAcc,
  valLeakMae: meta.valLeakMae,
  valBossMae: meta.valBossMae,
  valBossSamples: bossCount,
  trainSamples: trainRows.length,
  valSamples: valRows.length,
});
if (meta.history.length > 500) meta.history = meta.history.slice(-500);

const outPath = path.resolve(String(opt.out));
writeAtomic(outPath, model);
if (opt.latest) writeAtomic(path.resolve(String(opt.latest)), model);

if (opt.best) {
  const bestPath = path.resolve(String(opt.best));
  let prevBest = Infinity;
  let prevValSamples = 0;
  if (fs.existsSync(bestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(bestPath, 'utf8'));
      prevBest = prev.trainMeta?.valLoss ?? Infinity;
      prevValSamples = prev.trainMeta?.history?.at(-1)?.valSamples ?? 0;
    } catch {}
  }
  if (meta.valLoss <= prevBest || evalRows.length > prevValSamples * 1.25 || !fs.existsSync(bestPath)) {
    writeAtomic(bestPath, model);
  }
}

if (opt['global-best']) {
  const gbPath = path.resolve(String(opt['global-best']));
  let prevGb = Infinity;
  let prevValSamples = 0;
  let prevFeatVer = 1;
  if (fs.existsSync(gbPath)) {
    try {
      const gb = JSON.parse(fs.readFileSync(gbPath, 'utf8'));
      prevGb = gb.trainMeta?.valLoss ?? Infinity;
      prevValSamples = gb.trainMeta?.history?.at(-1)?.valSamples ?? 0;
      prevFeatVer = gb.featureVersion ?? 1;
    } catch {}
  }
  const curFeatVer = model.featureVersion ?? 1;
  const promote = !fs.existsSync(gbPath)
    || (prevFeatVer < curFeatVer && meta.valCleanAcc >= 0.80)
    || (prevFeatVer === curFeatVer && (meta.valLoss <= prevGb || evalRows.length > prevValSamples * 1.25));
  if (promote) {
    writeAtomic(gbPath, model);
  }
}

if (opt.snapshots) {
  const snapEvery = Math.max(1, Number(opt['snap-every'] ?? opt.snapEvery) || 5);
  const chunkIdx = Math.round(meta.steps / steps);
  if (chunkIdx % snapEvery === 0) {
    const snapPath = path.resolve(String(opt.snapshots), `surrogate-${size}-step${meta.steps}.json`);
    writeAtomic(snapPath, model);
  }
}

console.log(`surrogate-train (${size} step=${meta.steps}): files=${filesLoaded} train=${trainRows.length} val=${valRows.length} trainLoss=${lastTrainLoss.toFixed(4)} valLoss=${valLoss.toFixed(4)} valCleanAcc=${(100 * valCleanAcc).toFixed(1)}% valBossMae=${valBossMae != null ? valBossMae.toFixed(4) : 'n/a'} (bossVal=${bossCount})`);
