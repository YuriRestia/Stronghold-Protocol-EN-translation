#!/usr/bin/env node
// (fork) #197 Cycle 1 Pilot B: Incremental GBDT V(state) trainer for compute.mjs `sequential: true`.
// Backfills .v1.json cache in bounded batches, splits by whole match (seed % 10 === 0 -> val, excluding 5001..5300),
// trains +20 trees per chunk up to --max-trees, and emits a runnable vstate-profile.json alongside best.json.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { createGbdtModel, gbdtPredictBatch, trainGbdtTrees } from '../../server/match/ml/gbdt.js';
import { STATE_FEATURE_DIM, extractStateRowsFromRecord } from '../../server/match/ml/stateFeatures.js';

function parseArgs(argv) {
  const opt = {
    treesPerChunk: 20,
    maxTrees: 200,
    maxCacheBackfill: 2500,
    maxTrainFiles: 3000,
    maxValFiles: 1200,
    maxTrainRows: 80000,
    maxValRows: 15000,
    lr: 0.08,
    maxDepth: 4,
    seed: 42,
  };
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

function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function reservoirPush(arr, seenCount, limit, item, rng) {
  if (arr.length < limit) { arr.push(item); return; }
  const j = Math.floor(rng() * (seenCount + 1));
  if (j < limit) arr[j] = item;
}

function writeAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, filePath);
}

/** Exact rank-based ROC AUC for binary `labels` (0/1) against continuous `scores`. */
function computeAuc(scores, labels) {
  const idx = [];
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < labels.length; i++) {
    idx.push(i);
    if (labels[i]) pos++;
    else neg++;
  }
  if (!pos || !neg) return null;
  idx.sort((a, b) => scores[a] - scores[b]);
  let rankSum = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i + 1;
    while (j < idx.length && scores[idx[j]] === scores[idx[i]]) j++;
    const avgRank = 0.5 * (i + 1 + j);
    for (let k = i; k < j; k++) if (labels[idx[k]]) rankSum += avgRank;
    i = j;
  }
  return Math.round(((rankSum - (pos * (pos + 1)) / 2) / (pos * neg)) * 1e4) / 1e4;
}

const opt = parseArgs(process.argv.slice(2));
if (!opt.out || !opt.records) {
  console.error('usage: node tools/ml/vstate-train.mjs --records D1,D2 --out OUT.json [--in PREV] [--cache DIR] [--best BEST.json] [--latest LATEST.json]');
  process.exit(2);
}

const QUIET = { warn() {}, error() {}, info() {} };
const gd = new GameData(getData({ log: QUIET }));
const cacheDir = opt.cache ? path.resolve(String(opt.cache)) : null;
if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true });

const inPath = opt.in && opt.in !== 'none' && fs.existsSync(String(opt.in)) ? String(opt.in) : null;
const model = inPath
  ? JSON.parse(fs.readFileSync(inPath, 'utf8'))
  : createGbdtModel({
      inputDim: STATE_FEATURE_DIM,
      learningRate: Number(opt.lr) || 0.08,
      maxDepth: Number(opt['max-depth'] ?? opt.maxDepth) || 4,
    });

const meta = (model.trainMeta ||= { trees: 0, recordsSeen: 0, samplesSeen: 0, valRmse: null, valWinAuc: null, history: [] });
const maxTrees = Math.max(10, Number(opt['max-trees'] ?? opt.maxTrees) || 200);
const treesPerChunk = Math.max(1, Number(opt['trees-per-chunk'] ?? opt.treesPerChunk) || 20);
const maxBackfill = Math.max(100, Number(opt['max-cache-backfill'] ?? opt.maxCacheBackfill) || 2500);
const maxTrainFiles = Math.max(1, Number(opt['max-train-files'] ?? opt.maxTrainFiles) || 3000);
const maxValFiles = Math.max(1, Number(opt['max-val-files'] ?? opt.maxValFiles) || 1200);
const maxTrainRows = Math.max(100, Number(opt['max-train-rows'] ?? opt.maxTrainRows) || 80000);
const maxValRows = Math.max(50, Number(opt['max-val-rows'] ?? opt.maxValRows) || 15000);

const files = collectGz(String(opt.records).split(',').map((s) => s.trim()).filter(Boolean))
  .sort((a, b) => fnv1a(path.basename(a)) - fnv1a(path.basename(b)));

// Stage A: stratified bounded cache backfill
let backfilled = 0;
if (cacheDir) {
  for (const file of files) {
    if (backfilled >= maxBackfill) break;
    const stem = path.basename(file, '.json.gz');
    const cacheFile = path.join(cacheDir, `${stem}.v2.json`);
    if (fs.existsSync(cacheFile)) continue;
    let rec;
    try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { continue; }
    const seed = Number(rec.seed) || 0;
    const isFf = !!rec.fastForward;
    const rows = isFf ? [] : extractStateRowsFromRecord(rec, gd);
    writeAtomic(cacheFile, { seed, isFf, rows });
    backfilled++;
  }
}

const loadCachedOrParse = (file) => {
  if (cacheDir) {
    const cacheFile = path.join(cacheDir, `${path.basename(file, '.json.gz')}.v2.json`);
    if (fs.existsSync(cacheFile)) {
      try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
    }
  }
  if (cacheDir) return null; // keep runs bounded when cache is still backfilling
  let rec;
  try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { return null; }
  const isFf = !!rec.fastForward;
  return { seed: Number(rec.seed) || 0, isFf, rows: isFf ? [] : extractStateRowsFromRecord(rec, gd) };
};

const availableFiles = cacheDir
  ? files.filter((f) => fs.existsSync(path.join(cacheDir, `${path.basename(f, '.json.gz')}.v2.json`)))
  : files;

const trainX = [];
const trainY = [];
const valX = [];
const valY = [];
const valWin = [];
let trainSeen = 0;
let valSeen = 0;

const valFiles = availableFiles.slice(0, maxValFiles);
const valRng = mulberry32(7331);
let valFilesLoaded = 0;
for (const file of valFiles) {
  const c = loadCachedOrParse(file);
  if (!c || c.isFf || (c.seed >= 5001 && c.seed <= 5300) || c.seed % 10 !== 0) continue;
  valFilesLoaded++;
  for (const r of c.rows || []) {
    const idx = valSeen++;
    if (valX.length < maxValRows) {
      valX.push(r.x);
      valY.push(r.y);
      valWin.push(r.victory ? 1 : 0);
    } else {
      const j = Math.floor(valRng() * (idx + 1));
      if (j < maxValRows) { valX[j] = r.x; valY[j] = r.y; valWin[j] = r.victory ? 1 : 0; }
    }
  }
}

const trainShuffleRng = mulberry32((Number(opt.seed) || 42) + model.trees.length * 97 + 1);
const trainCand = [...availableFiles];
for (let i = trainCand.length - 1; i > 0; i--) {
  const j = Math.floor(trainShuffleRng() * (i + 1));
  const tmp = trainCand[i];
  trainCand[i] = trainCand[j];
  trainCand[j] = tmp;
}
const trainRng = mulberry32((Number(opt.seed) || 42) + model.trees.length * 131 + 7);
let trainFilesLoaded = 0;
for (const file of trainCand.slice(0, maxTrainFiles)) {
  const c = loadCachedOrParse(file);
  if (!c || c.isFf || (c.seed >= 5001 && c.seed <= 5300) || c.seed % 10 === 0) continue;
  trainFilesLoaded++;
  for (const r of c.rows || []) {
    const idx = trainSeen++;
    reservoirPush(trainX, idx, maxTrainRows, r.x, trainRng);
    reservoirPush(trainY, idx, maxTrainRows, r.y, trainRng);
  }
}

if (trainX.length && model.trees.length < maxTrees) {
  const addTrees = Math.min(treesPerChunk, maxTrees - model.trees.length);
  trainGbdtTrees(model, trainX, trainY, {
    numTrees: addTrees,
    seed: (Number(opt.seed) || 42) + model.trees.length * 17,
  });
}

// Evaluate validation metrics
let valRmse = null;
let valBrier = null;
let valWinAuc = null;
if (valX.length) {
  const preds = gbdtPredictBatch(model, valX);
  let se = 0;
  let brier = 0;
  for (let i = 0; i < valX.length; i++) {
    const d = preds[i] - valY[i];
    se += d * d;
    const dw = preds[i] - valWin[i];
    brier += dw * dw;
  }
  valRmse = Math.round(Math.sqrt(se / valX.length) * 1e5) / 1e5;
  valBrier = Math.round((brier / valX.length) * 1e5) / 1e5;
  valWinAuc = computeAuc(preds, valWin);
}

meta.trees = model.trees.length;
meta.recordsSeen = files.length;
meta.samplesSeen = trainX.length + valX.length;
meta.valRmse = valRmse;
meta.valBrier = valBrier;
meta.valWinAuc = valWinAuc;
model.modelId = `gbdt-vstate-${meta.trees}`;
meta.history.push({
  trees: meta.trees,
  at: new Date().toISOString(),
  valRmse,
  valBrier,
  valWinAuc,
  trainSamples: trainX.length,
  valSamples: valX.length,
  backfilled,
});
if (meta.history.length > 200) meta.history = meta.history.slice(-200);

writeAtomic(path.resolve(String(opt.out)), model);
if (opt.latest) writeAtomic(path.resolve(String(opt.latest)), model);

let isBest = false;
if (opt.best) {
  const bestPath = path.resolve(String(opt.best));
  let prevBest = Infinity;
  let prevValSamples = 0;
  if (fs.existsSync(bestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(bestPath, 'utf8'));
      prevBest = prev.trainMeta?.valRmse ?? Infinity;
      prevValSamples = prev.trainMeta?.history?.at(-1)?.valSamples ?? 0;
    } catch {}
  }
  if ((valRmse != null && valRmse <= prevBest) || valX.length > prevValSamples * 1.25 || !fs.existsSync(bestPath)) {
    writeAtomic(bestPath, model);
    isBest = true;
  }
}

// Emit runnable vstate-profile.json bundling best vstate + surrogate (if present) + evobot base
if (opt.profile) {
  const bestModel = opt.best && fs.existsSync(String(opt.best))
    ? JSON.parse(fs.readFileSync(String(opt.best), 'utf8'))
    : model;
  const surr = opt.surrogate && fs.existsSync(String(opt.surrogate))
    ? JSON.parse(fs.readFileSync(String(opt.surrogate), 'utf8'))
    : null;
  const prof = {
    id: 'vstate-gbdt',
    models: { vstate: bestModel, ...(surr ? { surrogate: surr } : {}) },
    tactics: [
      { tactic: 'vstate-shop', params: { buyGainMin: 0.005, levelGainMin: 0.01, fromRound: 2 } },
      { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
      { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
      ...(surr ? [{ tactic: 'surrogate-arrange', params: { generateN: 16, topM: 3 } }] : []),
    ],
  };
  writeAtomic(path.resolve(String(opt.profile)), prof);
}

// Emit 3 clean (no surrogate-arrange) ablation profiles if --profile-dir is given
const profileDirOpt = opt['profile-dir'] ?? opt.profileDir;
if (profileDirOpt) {
  const bestModel = opt.best && fs.existsSync(String(opt.best))
    ? JSON.parse(fs.readFileSync(String(opt.best), 'utf8'))
    : model;
  const pdir = path.resolve(String(profileDirOpt));
  const cleanSpecs = [
    {
      file: 'vstate-clean-loose.json',
      id: 'vstate-clean-loose',
      buyGainMin: 0.005,
      levelGainMin: 0.01,
    },
    {
      file: 'vstate-clean-strict.json',
      id: 'vstate-clean-strict',
      buyGainMin: 0.02,
      levelGainMin: 0.03,
    },
    {
      file: 'vstate-level-only.json',
      id: 'vstate-level-only',
      buyGainMin: 0.99,
      levelGainMin: 0.015,
    },
  ];
  for (const sp of cleanSpecs) {
    writeAtomic(path.join(pdir, sp.file), {
      id: sp.id,
      models: { vstate: bestModel },
      tactics: [
        { tactic: 'vstate-shop', params: { buyGainMin: sp.buyGainMin, levelGainMin: sp.levelGainMin, fromRound: 2 } },
        { tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } },
        { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } },
      ],
    });
  }
}

console.log(`vstate-train (trees=${meta.trees}/${maxTrees}, backfilled=${backfilled}): files=${trainFilesLoaded}+${valFilesLoaded} train=${trainX.length} val=${valX.length} valRmse=${valRmse} valAuc=${valWinAuc} valBrier=${valBrier}${isBest ? ' [BEST]' : ''}`);
