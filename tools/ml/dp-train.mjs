#!/usr/bin/env node
// (fork) rlbot #197: incremental advantage-weighted Decision-Point MLP trainer for compute.mjs `sequential: true`.
// Respects `dpIncludeFastForward` (default: false) in `--config` or `--include-fast-forward`.
// Never trains on held-out seeds 5001-5300. Whole-match split: `seed % 10 === 0` -> validation.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { extractDpRowsFromRecord } from '../../server/match/ml/dpFeatures.js';
import { createAdamState, fitNorm, mlpTrainBatch, mlpForward, roundMlpWeights } from '../../server/match/ml/mlp.js';
import { createDpBundle } from './dp-init.mjs';

function parseArgs(argv) {
  const opt = { size: 'medium', steps: 200, batch: 128, lr: 0.001, seed: 42, snapEvery: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    opt[k] = v;
  }
  return opt;
}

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
  console.error('usage: node tools/ml/dp-train.mjs --records D1,D2 --out OUT.json [--config FILE] [--include-fast-forward] [--in PREV] [--size small|medium|large]');
  process.exit(2);
}

let includeFastForward = !!opt['include-fast-forward'];
if (!includeFastForward && opt.config && fs.existsSync(String(opt.config))) {
  try {
    const cfg = JSON.parse(fs.readFileSync(String(opt.config), 'utf8'));
    includeFastForward = !!cfg.dpIncludeFastForward;
  } catch {}
}

const QUIET = { warn() {}, error() {}, info() {} };
const gd = new GameData(getData({ log: QUIET }));
const size = String(opt.size || 'medium');

const inPath = opt.in && opt.in !== 'none' && fs.existsSync(String(opt.in)) ? String(opt.in) : null;
const initPath = opt.init && fs.existsSync(String(opt.init)) ? String(opt.init) : null;
let bundle = inPath ? JSON.parse(fs.readFileSync(inPath, 'utf8'))
  : initPath ? JSON.parse(fs.readFileSync(initPath, 'utf8'))
  : createDpBundle({ size, seed: Number(opt.seed) || 42 });

const cacheDir = opt.cache ? path.resolve(String(opt.cache)) : null;
const CLS_PHASES = ['buy', 'spend', 'sell', 'level', 'freeze', 'equip'];
const REG_PHASES = ['band', 'card', 'offer'];
const TRAIN_PHASES = [...CLS_PHASES, ...REG_PHASES];
const trainByPhase = Object.fromEntries(TRAIN_PHASES.map((p) => [p, []]));
const valByPhase = Object.fromEntries(TRAIN_PHASES.map((p) => [p, []]));

const files = collectGz(String(opt.records).split(',').map((s) => s.trim()).filter(Boolean));
let filesLoaded = 0;

for (const file of files) {
  const stem = path.basename(file, '.json.gz');
  const cacheFile = cacheDir ? path.join(cacheDir, `${stem}.v4.json`) : null;
  let cached = null;
  if (cacheFile && fs.existsSync(cacheFile)) {
    try { cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { cached = null; }
  }
  if (!cached) {
    let rec;
    try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { continue; }
    const seed = Number(rec.seed) || 0;
    const isFf = !!rec.fastForward;
    const extracted = extractDpRowsFromRecord(rec, gd);
    cached = { seed, isFf, extracted };
    if (cacheFile) writeAtomic(cacheFile, cached);
  }
  if (cached.seed >= 5001 && cached.seed <= 5300) continue;
  if (cached.isFf && !includeFastForward) continue;
  filesLoaded++;
  const bucket = cached.seed % 10 === 0 ? valByPhase : trainByPhase;
  for (const ph of TRAIN_PHASES) {
    for (const row of cached.extracted[ph] || []) bucket[ph].push(row);
  }
}

const meta = (bundle.trainMeta ||= { steps: 0, recordsSeen: 0, samplesSeen: 0, includeFastForward, valLoss: null, history: [] });
meta.includeFastForward = includeFastForward;

const totalTrain = TRAIN_PHASES.reduce((s, p) => s + trainByPhase[p].length, 0);
if (!totalTrain) {
  console.log(`dp-train (${size}): no training rows found yet (files=${files.length}, includeFF=${includeFastForward}); passing checkpoint through.`);
  writeAtomic(path.resolve(String(opt.out)), bundle);
  if (opt.latest) writeAtomic(path.resolve(String(opt.latest)), bundle);
  process.exit(0);
}

const steps = Math.max(1, Number(opt.steps) || 200);
const batchSize = Math.max(8, Number(opt.batch) || 128);
const lr = Number(opt.lr) || 0.001;
const rnd = mulberry32((Number(opt.seed) || 42) + meta.steps);

let totalLoss = 0;
let lossTerms = 0;
let valLossSum = 0;
let valAccSum = 0;
let valCount = 0;
let buyValAcc = null;
let levelValAcc = null;

for (const ph of TRAIN_PHASES) {
  const rows = trainByPhase[ph];
  const head = bundle.heads[ph];
  if (!head || !rows.length) continue;
  const isReg = REG_PHASES.includes(ph);
  if (meta.steps === 0) fitNorm(head, rows.map((r) => r.x));
  const optState = createAdamState(head);
  const phSteps = Math.max(10, Math.round(steps * Math.min(1, rows.length / 400)));
  const bs = Math.min(batchSize, rows.length);
  for (let st = 0; st < phSteps; st++) {
    const bx = new Array(bs);
    const by = new Array(bs);
    const bw = new Array(bs);
    for (let i = 0; i < bs; i++) {
      const r = rows[Math.floor(rnd() * rows.length)];
      bx[i] = r.x;
      by[i] = r.y;
      bw[i] = r.w ?? 1;
    }
    const l = mlpTrainBatch(head, bx, by, bw, optState, { lr, weightDecay: 1e-4, lossType: isReg ? 'surrogate' : 'softmax_ce' });
    if (st === phSteps - 1) { totalLoss += l; lossTerms++; }
  }
  roundMlpWeights(head);

  const vRows = valByPhase[ph].length ? valByPhase[ph] : rows.slice(0, Math.min(300, rows.length));
  let phValAcc = 0;
  for (const r of vRows) {
    const logits = mlpForward(head, r.x);
    if (isReg) {
      const diff = logits[0] - r.y[0];
      valLossSum += 0.5 * diff * diff;
      if ((logits[0] >= 0.5) === (r.y[0] >= 0.5)) { valAccSum++; phValAcc++; }
      valCount++;
      continue;
    }
    let best = 0;
    let maxL = -Infinity;
    for (let o = 0; o < logits.length; o++) {
      if (logits[o] > maxL) { maxL = logits[o]; best = o; }
    }
    let sumE = 0;
    for (let o = 0; o < logits.length; o++) sumE += Math.exp(Math.max(-30, Math.min(30, logits[o] - maxL)));
    const pT = Math.max(1e-7, Math.exp(Math.max(-30, Math.min(30, logits[r.y] - maxL))) / sumE);
    valLossSum += -Math.log(pT);
    if (best === r.y) { valAccSum++; phValAcc++; }
    valCount++;
  }
  if (ph === 'buy' && vRows.length) buyValAcc = phValAcc / vRows.length;
  if (ph === 'level' && vRows.length) levelValAcc = phValAcc / vRows.length;
}

const meanTrainLoss = lossTerms ? totalLoss / lossTerms : 0;
const meanValLoss = valCount ? valLossSum / valCount : meanTrainLoss;
const meanValAcc = valCount ? valAccSum / valCount : 0;

meta.steps += steps;
meta.recordsSeen = filesLoaded;
meta.samplesSeen = totalTrain + TRAIN_PHASES.reduce((s, p) => s + valByPhase[p].length, 0);
meta.valLoss = Math.round(meanValLoss * 1e5) / 1e5;
meta.valTop1Acc = Math.round(meanValAcc * 1e4) / 1e4;
bundle.modelId = `dp-${size}-${meta.steps}`;
meta.history.push({
  step: meta.steps,
  at: new Date().toISOString(),
  trainLoss: Math.round(meanTrainLoss * 1e5) / 1e5,
  valLoss: meta.valLoss,
  valTop1Acc: meta.valTop1Acc,
  includeFastForward,
  trainSamples: totalTrain,
  valSamples: valCount,
});
if (meta.history.length > 500) meta.history = meta.history.slice(-500);

const outPath = path.resolve(String(opt.out));
writeAtomic(outPath, bundle);
if (opt.latest) writeAtomic(path.resolve(String(opt.latest)), bundle);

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
  if (meta.valLoss <= prevBest || valCount > prevValSamples * 1.25 || !fs.existsSync(bestPath)) writeAtomic(bestPath, bundle);
}

if (opt['global-best']) {
  const gbPath = path.resolve(String(opt['global-best']));
  let prevGb = Infinity;
  let prevSize = size;
  let prevValSamples = 0;
  if (fs.existsSync(gbPath)) {
    try {
      const gb = JSON.parse(fs.readFileSync(gbPath, 'utf8'));
      prevGb = gb.trainMeta?.valLoss ?? Infinity;
      prevSize = gb.size ?? size;
      prevValSamples = gb.trainMeta?.history?.at(-1)?.valSamples ?? 0;
    } catch {}
  }
  if (meta.valLoss <= prevGb || prevSize === size || valCount > prevValSamples * 1.25 || !fs.existsSync(gbPath)) writeAtomic(gbPath, bundle);
}

if (opt.snapshots) {
  const snapEvery = Math.max(1, Number(opt['snap-every'] ?? opt.snapEvery) || 5);
  const chunkIdx = Math.round(meta.steps / steps);
  if (chunkIdx % snapEvery === 0) {
    writeAtomic(path.resolve(String(opt.snapshots), `dp-${size}-step${meta.steps}.json`), bundle);
  }
}

const buyStr = buyValAcc == null ? '' : ` buyAcc=${(100 * buyValAcc).toFixed(1)}%`;
const lvlStr = levelValAcc == null ? '' : ` levelAcc=${(100 * levelValAcc).toFixed(1)}%`;
console.log(`dp-train (${size} step=${meta.steps} includeFF=${includeFastForward}): files=${filesLoaded} train=${totalTrain} val=${valCount} trainLoss=${meanTrainLoss.toFixed(4)} valLoss=${meanValLoss.toFixed(4)} valAcc=${(100 * meanValAcc).toFixed(1)}%${buyStr}${lvlStr}`);
