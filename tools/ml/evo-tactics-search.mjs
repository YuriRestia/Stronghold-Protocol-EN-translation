#!/usr/bin/env node
// (fork) #197 Cycle 1 Pilot A: Budget-aware MAP-Elites + adaptive evolutionary search over Tactics v2.
// Evaluates candidate genomes on fixed paired solo:ABYSS seeds via botbench.mjs and updates a 4x4 MAP-Elites archive.
// Usage: node tools/ml/evo-tactics-search.mjs --archive ARCHIVE.json --best BEST.json --seed N --out OUT.json [--surrogate S.json] [--eval-seeds 16] [--max-cpu-hrs 40]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildEvoProfileDef } from '../../server/match/botTacticsV2.js';

function parseArgs(argv) {
  const opt = {
    evalSeeds: 16,
    baseSeed: 960001,
    maxCpuHrs: 40,
    configs: 'solo:ABYSS',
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

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function writeAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, filePath);
}

const GENE_SPECS_V2 = {
  sellFromRound: { min: 4, max: 13, int: true, sigma: 1.5 },
  sellMaxTier: { min: 1, max: 4, int: true, sigma: 0.8 },
  itemSetIdx: { min: 0, max: 2, int: true, sigma: 0.7 },
  itemFromRound: { min: 1, max: 11, int: true, sigma: 1.5 },
  itemReserve: { min: 0, max: 20, int: true, sigma: 3.0 },
  lvlFromRound: { min: 1, max: 8, int: true, sigma: 1.2 },
  lvlMaxRound: { min: 6, max: 14, int: true, sigma: 1.5 },
  lvlTarget: { min: 3, max: 6, int: true, sigma: 0.8 },
  lvlReserve: { min: 0, max: 18, int: true, sigma: 2.5 },
  lvlMinLp: { min: 0, max: 25, int: true, sigma: 4.0 },
  econEarlyCut: { min: 2, max: 9, int: true, sigma: 1.2 },
  econMaxRefreshEarly: { min: 0, max: 5, int: true, sigma: 1.0 },
  econKeepInterest: { min: 0, max: 16, int: true, sigma: 2.5 },
  useCompRouter: { min: 0, max: 1, int: true, sigma: 0.6 },
  useComboIso: { min: 0, max: 1, int: true, sigma: 0.6 },
  diyIdx: { min: 0, max: 3, int: true, sigma: 0.8 },
  fieldDiyFromRound: { min: 4, max: 11, int: true, sigma: 1.5 },
  surrogateTopM: { min: 0, max: 4, int: true, sigma: 0.9 },
};

const GENE_SPECS_V3 = {
  sellFromRound: { min: 4, max: 13, int: true, sigma: 1.5 },
  sellMaxTier: { min: 1, max: 4, int: true, sigma: 0.8 },
  itemSetIdx: { min: 0, max: 2, int: true, sigma: 0.7 },
  itemFromRound: { min: 1, max: 11, int: true, sigma: 1.5 },
  itemReserve: { min: 0, max: 20, int: true, sigma: 3.0 },
  lvlFromRound: { min: 1, max: 14, int: true, sigma: 1.5 },
  lvlMaxRound: { min: 6, max: 14, int: true, sigma: 1.5 },
  lvlTarget: { min: 2, max: 6, int: true, sigma: 0.8 },
  lvlReserve: { min: 0, max: 24, int: true, sigma: 3.0 },
  lvlMinLp: { min: 0, max: 35, int: true, sigma: 4.5 },
  econEarlyCut: { min: 2, max: 9, int: true, sigma: 1.2 },
  econMaxRefreshEarly: { min: 0, max: 5, int: true, sigma: 1.0 },
  econKeepInterest: { min: 0, max: 16, int: true, sigma: 2.5 },
  useComboIso: { min: 0, max: 1, int: true, sigma: 0.6 },
  diyIdx: { min: 0, max: 3, int: true, sigma: 0.8 },
  fieldDiyFromRound: { min: 4, max: 11, int: true, sigma: 1.5 },
  usePrtsDraft: { min: 0, max: 1, int: true, sigma: 0.6 },
  prtsDiyT6: { min: 0, max: 1, int: true, sigma: 0.6 },
  usePrtsItems: { min: 0, max: 1, int: true, sigma: 0.6 },
  usePrtsPlace: { min: 0, max: 1, int: true, sigma: 0.6 },
  useVStateLevel: { min: 0, max: 1, int: true, sigma: 0.6 },
  vstateLevelMin: { min: 0.005, max: 0.04, int: false, sigma: 0.006 },
};

const ANCHOR_GENOMES_V2 = [
  // 1. evobot baseline
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useCompRouter: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, surrogateTopM: 0 },
  // 2. evobot + surrogate-arrange
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useCompRouter: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, surrogateTopM: 3 },
  // 3. evobot + level-curve-v2 + econ-guard-v2
  { sellFromRound: 8, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 4, itemReserve: 8, lvlFromRound: 2, lvlMaxRound: 12, lvlTarget: 5, lvlReserve: 4, lvlMinLp: 8, econEarlyCut: 4, econMaxRefreshEarly: 1, econKeepInterest: 10, useCompRouter: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, surrogateTopM: 2 },
  // 4. comp-router + combo-iso + surrogate
  { sellFromRound: 8, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 4, itemReserve: 8, lvlFromRound: 2, lvlMaxRound: 12, lvlTarget: 6, lvlReserve: 3, lvlMinLp: 6, econEarlyCut: 4, econMaxRefreshEarly: 1, econKeepInterest: 8, useCompRouter: 1, useComboIso: 1, diyIdx: 0, fieldDiyFromRound: 6, surrogateTopM: 3 },
  // 5. diy classic + combo-iso + level-curve-v2
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 2, lvlMaxRound: 12, lvlTarget: 6, lvlReserve: 4, lvlMinLp: 6, econEarlyCut: 4, econMaxRefreshEarly: 2, econKeepInterest: 0, useCompRouter: 0, useComboIso: 1, diyIdx: 1, fieldDiyFromRound: 6, surrogateTopM: 2 },
];

const ANCHOR_GENOMES_V3 = [
  // 1. pure evobot baseline
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 0, prtsDiyT6: 0, usePrtsItems: 0, usePrtsPlace: 0, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 2. evobot + prts-draft
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 1, prtsDiyT6: 0, usePrtsItems: 0, usePrtsPlace: 0, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 3. evobot + prts-items
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 0, prtsDiyT6: 0, usePrtsItems: 1, usePrtsPlace: 0, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 4. evobot + prts-placement
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 0, prtsDiyT6: 0, usePrtsItems: 0, usePrtsPlace: 1, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 5. full fair hybrid: evobot + prts-draft + prts-diy-t6 + prts-items + prts-placement
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 1, prtsDiyT6: 1, usePrtsItems: 1, usePrtsPlace: 1, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 6. evobot + prts-placement + combo-isomorph
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 1, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 0, prtsDiyT6: 0, usePrtsItems: 0, usePrtsPlace: 1, useVStateLevel: 0, vstateLevelMin: 0.015 },
  // 7. evobot + vstate-level-only (0.015) + prts-placement
  { sellFromRound: 9, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 5, itemReserve: 9, lvlFromRound: 14, lvlMaxRound: 14, lvlTarget: 2, lvlReserve: 24, lvlMinLp: 35, econEarlyCut: 2, econMaxRefreshEarly: 5, econKeepInterest: 0, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 0, prtsDiyT6: 0, usePrtsItems: 0, usePrtsPlace: 1, useVStateLevel: 1, vstateLevelMin: 0.015 },
  // 8. level-curve-v2 + prts-draft + prts-items + prts-placement
  { sellFromRound: 8, sellMaxTier: 2, itemSetIdx: 2, itemFromRound: 4, itemReserve: 8, lvlFromRound: 2, lvlMaxRound: 12, lvlTarget: 5, lvlReserve: 4, lvlMinLp: 8, econEarlyCut: 4, econMaxRefreshEarly: 1, econKeepInterest: 8, useComboIso: 0, diyIdx: 0, fieldDiyFromRound: 6, usePrtsDraft: 1, prtsDiyT6: 0, usePrtsItems: 1, usePrtsPlace: 1, useVStateLevel: 0, vstateLevelMin: 0.015 },
];

const opt = parseArgs(process.argv.slice(2));
const useV3 = Boolean(opt.v3);
const GENE_SPECS = useV3 ? GENE_SPECS_V3 : GENE_SPECS_V2;
const ANCHOR_GENOMES = useV3 ? ANCHOR_GENOMES_V3 : ANCHOR_GENOMES_V2;

function clampGenome(g) {
  const out = {};
  for (const [k, sp] of Object.entries(GENE_SPECS)) {
    let v = Number.isFinite(g[k]) ? g[k] : sp.min;
    if (v < sp.min) v = sp.min;
    if (v > sp.max) v = sp.max;
    out[k] = sp.int ? Math.round(v) : Math.round(v * 10000) / 10000;
  }
  if (out.lvlMaxRound < out.lvlFromRound) out.lvlMaxRound = out.lvlFromRound;
  if (useV3) {
    out.surrogateTopM = 0;
    out.useCompRouter = 0;
  }
  return out;
}

/** 4x4 MAP-Elites descriptor. */
function cellKeyOf(g) {
  const econBin = g.lvlTarget <= 3 ? 0 : g.lvlTarget === 4 ? 1 : g.lvlReserve >= 6 ? 2 : 3;
  if (useV3) {
    const modBin = (g.usePrtsPlace ? 2 : 0) + ((g.usePrtsItems || g.usePrtsDraft) ? 1 : 0);
    return `${econBin}:${modBin}`;
  }
  const stratBin = (g.useCompRouter ? 1 : 0) + (g.useComboIso ? 2 : 0);
  return `${econBin}:${stratBin}`;
}

function mutateGenome(parent, rng, scale = 1.0) {
  const child = { ...parent };
  for (const [k, sp] of Object.entries(GENE_SPECS)) {
    if (rng() < 0.35) {
      child[k] = parent[k] + gaussian(rng) * sp.sigma * scale;
    }
  }
  return clampGenome(child);
}

function crossover(a, b, rng) {
  const child = {};
  for (const k of Object.keys(GENE_SPECS)) child[k] = rng() < 0.5 ? a[k] : b[k];
  return mutateGenome(child, rng, 0.7);
}

if (!opt.archive || !opt.out) {
  console.error('usage: node tools/ml/evo-tactics-search.mjs --archive ARCHIVE.json --best BEST.json --out OUT.json [--v3] [--surrogate S.json] [--vstate V.json] [--seed N]');
  process.exit(2);
}

const archivePath = path.resolve(String(opt.archive));
const bestPath = opt.best ? path.resolve(String(opt.best)) : null;
const outPath = path.resolve(String(opt.out));
const surrogateModel = !useV3 && opt.surrogate && fs.existsSync(String(opt.surrogate))
  ? JSON.parse(fs.readFileSync(String(opt.surrogate), 'utf8'))
  : null;
const vstateModel = opt.vstate && fs.existsSync(String(opt.vstate))
  ? JSON.parse(fs.readFileSync(String(opt.vstate), 'utf8'))
  : null;
const seedArchivePath = opt['seed-from-archive'] ?? opt.seedFromArchive;
let seedElites = [];
if (seedArchivePath && fs.existsSync(String(seedArchivePath))) {
  try {
    const sa = JSON.parse(fs.readFileSync(String(seedArchivePath), 'utf8'));
    seedElites = Object.values(sa.cells || {})
      .sort((a, b) => (b.fitness ?? -1e9) - (a.fitness ?? -1e9))
      .map((e) => e.genome)
      .filter(Boolean);
  } catch {}
}

const chunkSeed = Number(opt.seed) || 1;
const evalSeeds = Math.max(4, Number(opt['eval-seeds'] ?? opt.evalSeeds) || 16);
const baseSeed = Number(opt['base-seed'] ?? opt.baseSeed) || 960001;
const maxCpuHrs = Math.max(1, Number(opt['max-cpu-hrs'] ?? opt.maxCpuHrs) || 40);
const benchJobs = Math.max(1, Number(opt['bench-jobs'] ?? opt.benchJobs) || 1);
const rng = mulberry32(chunkSeed * 7919 + 17);

const loadArchive = () => {
  if (fs.existsSync(archivePath)) {
    try { return JSON.parse(fs.readFileSync(archivePath, 'utf8')); } catch {}
  }
  return { version: 1, totalEvals: 0, totalCpuHrs: 0, maxCpuHrs, cells: {}, best: null, history: [] };
};

const arch0 = loadArchive();
if ((arch0.totalCpuHrs || 0) >= maxCpuHrs) {
  console.log(`evo-tactics-search: budget cap reached (${arch0.totalCpuHrs.toFixed(2)} >= ${maxCpuHrs} CPU-hrs); skipping.`);
  writeAtomic(outPath, { skipped: 'budget_cap', totalCpuHrs: arch0.totalCpuHrs, maxCpuHrs, best: arch0.best });
  process.exit(0);
}

// Pick candidate genome: seed-from-archive elites or anchors first, then MAP-Elites sampling + mutation/crossover
let genome;
let origin;
if (seedElites.length && chunkSeed >= 1 && chunkSeed <= seedElites.length) {
  genome = clampGenome(seedElites[chunkSeed - 1]);
  origin = `seed-elite-${chunkSeed - 1}`;
} else if (!seedElites.length && chunkSeed >= 1 && chunkSeed <= ANCHOR_GENOMES.length) {
  genome = clampGenome(ANCHOR_GENOMES[chunkSeed - 1]);
  origin = `anchor-${chunkSeed - 1}`;
} else {
  const cellVals = Object.values(arch0.cells || {});
  if (!cellVals.length) {
    const pool = seedElites.length ? seedElites : ANCHOR_GENOMES;
    genome = clampGenome(pool[(chunkSeed - 1) % pool.length]);
    origin = 'anchor-fallback';
  } else if (cellVals.length >= 2 && rng() < 0.3) {
    const p1 = cellVals[Math.floor(rng() * cellVals.length)].genome;
    const p2 = cellVals[Math.floor(rng() * cellVals.length)].genome;
    genome = crossover(p1, p2, rng);
    origin = 'crossover';
  } else {
    const p = cellVals[Math.floor(rng() * cellVals.length)].genome;
    genome = mutateGenome(p, rng, 1.0);
    origin = 'mutate';
  }
}

const candId = `evo-${chunkSeed}`;
const profileDef = buildEvoProfileDef(candId, genome, { surrogateModel, vstateModel });
const tmpDir = path.join(path.dirname(outPath), '.tmp-evo');
fs.mkdirSync(tmpDir, { recursive: true });
const profFile = path.join(tmpDir, `${candId}-${process.pid}.profile.json`);
const benchFile = path.join(tmpDir, `${candId}-${process.pid}.bench.json`);
fs.writeFileSync(profFile, JSON.stringify(profileDef));

const t0 = Date.now();
try {
  execFileSync(process.execPath, [
    'tools/botbench.mjs',
    '--configs', String(opt.configs || 'solo:ABYSS'),
    '--profile', profFile,
    '--seeds', String(evalSeeds),
    '--seed', String(baseSeed),
    '--jobs', String(benchJobs),
    '--json', benchFile,
    '--quiet',
  ], { stdio: 'inherit' });
} finally {
  fs.rmSync(profFile, { force: true });
}
const wallHrs = ((Date.now() - t0) / 3600000) * benchJobs;

const rows = JSON.parse(fs.readFileSync(benchFile, 'utf8'));
fs.rmSync(benchFile, { force: true });
const n = rows.length || 1;
const wins = rows.filter((r) => r.victory).length;
const hidden = rows.filter((r) => r.hidden).length;
const avgRounds = rows.reduce((s, r) => s + (r.roundsPassed || 0), 0) / n;
let prepMsSum = 0;
let prepCnt = 0;
for (const r of rows) {
  for (const p of r.preps || []) { prepMsSum += p.ms || 0; prepCnt++; }
}
const avgPrepMs = prepCnt ? prepMsSum / prepCnt : 0;
const winrate = wins / n;
const hiddenRate = hidden / n;
const prepLimitMs = String(opt.configs || '').startsWith('coop') ? 4000 : (useV3 ? 2500 : 1200);
const prepPenalty = avgPrepMs > prepLimitMs ? (avgPrepMs - prepLimitMs) * 0.01 : 0;
const fitness = Math.round((winrate * 100 + hiddenRate * 15 + avgRounds * 0.5 - prepPenalty) * 1000) / 1000;
const cellKey = cellKeyOf(genome);

const entry = {
  evalId: chunkSeed,
  origin,
  cellKey,
  fitness,
  winrate: Math.round(winrate * 1000) / 10,
  hiddenRate: Math.round(hiddenRate * 1000) / 10,
  avgRounds: Math.round(avgRounds * 100) / 100,
  avgPrepMs: Math.round(avgPrepMs),
  evalSeeds: n,
  wallHrs: Math.round(wallHrs * 1e4) / 1e4,
  at: new Date().toISOString(),
  genome,
};

// Re-read archive immediately before atomic write so concurrent workers do not clobber updates
const arch = loadArchive();
arch.totalEvals = (arch.totalEvals || 0) + 1;
arch.totalCpuHrs = Math.round(((arch.totalCpuHrs || 0) + wallHrs) * 1e4) / 1e4;
arch.maxCpuHrs = maxCpuHrs;
arch.cells ||= {};
if (!arch.cells[cellKey] || entry.fitness > arch.cells[cellKey].fitness) {
  arch.cells[cellKey] = entry;
}
let isNewBest = false;
if (!arch.best || entry.fitness > arch.best.fitness) {
  arch.best = entry;
  isNewBest = true;
}
arch.history ||= [];
arch.history.push({ evalId: entry.evalId, origin, cellKey, fitness, winrate: entry.winrate, avgRounds: entry.avgRounds, avgPrepMs: entry.avgPrepMs, at: entry.at });
if (arch.history.length > 200) arch.history = arch.history.slice(-200);
writeAtomic(archivePath, arch);

if (isNewBest && bestPath) {
  const bestProf = buildEvoProfileDef('evo-best', genome, { surrogateModel, vstateModel });
  writeAtomic(bestPath, bestProf);
}

writeAtomic(outPath, entry);
console.log(`evo-tactics #${chunkSeed} (${origin}, cell=${cellKey}): win=${entry.winrate}% hidden=${entry.hiddenRate}% avgR=${entry.avgRounds} prep=${entry.avgPrepMs}ms fit=${fitness}${isNewBest ? ' [NEW BEST]' : ''} (totalCpu=${arch.totalCpuHrs.toFixed(2)}/${maxCpuHrs}h)`);
