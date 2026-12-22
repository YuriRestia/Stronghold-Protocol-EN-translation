#!/usr/bin/env node
// (fork) rlbot #197: snapshot builder (`rlbot-0`, `rlbot-1`, ... + `rlbot-latest.json`).
// Combines the best Battle Surrogate checkpoint, best Decision-Point checkpoint, and highest-winrate DIY preset.
// Refreshes `compute/out/rlbot-dashboard.html` automatically.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { dpProfileTactics } from '../../server/match/botTacticsDp.js';

function parseArgs(argv) {
  const opt = {
    surrogateBest: 'compute/out/rlbot-models/surrogate/best.json',
    dpBest: 'compute/out/rlbot-models/dp/best.json',
    diyDir: 'compute/out/rlbot-data-diy',
    config: 'compute/local/rlbot-config.json',
    outDir: 'compute/out/rlbot-snapshots',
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

function summarizeDiyPresets(diyDir) {
  const presets = ['nothing', 'classic', 'oldmeta', 'newmeta'];
  const summary = {};
  for (const name of presets) {
    const dir = path.join(diyDir, name);
    let n = 0;
    let wins = 0;
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        try {
          const rows = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
          for (const r of Array.isArray(rows) ? rows : []) {
            n++;
            if (r.victory) wins++;
          }
        } catch {}
      }
    }
    const rate = n ? wins / n : 0;
    const se = n ? Math.sqrt((rate * (1 - rate)) / n) : 0;
    summary[name] = { n, wins, winrate: Math.round(rate * 1000) / 10, se: Math.round(se * 1000) / 10 };
  }
  let bestPreset = 'nothing';
  let bestRate = -1;
  for (const name of presets) {
    if (summary[name].n >= 4 && summary[name].winrate > bestRate) {
      bestRate = summary[name].winrate;
      bestPreset = name;
    }
  }
  return { bestPreset, summary };
}

function writeAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, filePath);
}

const opt = parseArgs(process.argv.slice(2));
const outDir = path.resolve(String(opt.outDir));
fs.mkdirSync(outDir, { recursive: true });

let cfg = { dpIncludeFastForward: false, surrogateTopM: 3, surrogateGenerateN: 20, enableRecipes: false, enableCompRouter: false };
if (fs.existsSync(String(opt.config))) {
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(String(opt.config), 'utf8')) }; } catch {}
}

const surrogate = fs.existsSync(String(opt.surrogateBest)) ? JSON.parse(fs.readFileSync(String(opt.surrogateBest), 'utf8')) : null;
const dp = fs.existsSync(String(opt.dpBest)) ? JSON.parse(fs.readFileSync(String(opt.dpBest), 'utf8')) : null;
const { bestPreset, summary: diySummary } = summarizeDiyPresets(path.resolve(String(opt.diyDir)));

const existing = fs.readdirSync(outDir)
  .map((f) => /^rlbot-(\d+)\.json$/.exec(f))
  .filter(Boolean)
  .map((m) => Number(m[1]));
const nextNum = existing.length ? Math.max(...existing) + 1 : 0;
const id = `rlbot-${nextNum}`;

const tactics = [];
if (bestPreset !== 'nothing') {
  tactics.push({ tactic: 'diy-picks', params: { preset: bestPreset } });
  tactics.push({ tactic: 'field-picks', params: { fromRound: 6, max: 2 } });
}
if (cfg.enableCompRouter) tactics.push({ tactic: 'comp-router', params: { mode: 'adaptive' } });
if (dp) tactics.push(...dpProfileTactics());
if (cfg.enableRecipes) tactics.push({ tactic: 'recipe-arrange', params: { maxRecipes: 2 } });
if (surrogate) {
  tactics.push({
    tactic: 'surrogate-arrange',
    params: { generateN: cfg.surrogateGenerateN ?? 20, topM: cfg.surrogateTopM ?? 3 },
  });
}
if (!tactics.length) {
  tactics.push({ tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } }, { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: 9 } });
}

const snapshot = {
  id,
  createdAt: new Date().toISOString(),
  diyPreset: bestPreset,
  diySummary,
  surrogateId: surrogate?.modelId ?? null,
  dpId: dp?.modelId ?? null,
  models: { ...(surrogate ? { surrogate } : {}), ...(dp ? { dp } : {}) },
  tactics,
};

const snapFile = path.join(outDir, `${id}.json`);
const latestFile = path.join(outDir, 'rlbot-latest.json');
writeAtomic(snapFile, snapshot);
writeAtomic(latestFile, snapshot);
if (opt.out && path.resolve(String(opt.out)) !== latestFile) writeAtomic(path.resolve(String(opt.out)), { id, diyPreset: bestPreset, surrogateId: snapshot.surrogateId, dpId: snapshot.dpId });

try {
  execFileSync(process.execPath, [path.resolve('tools/ml/rlbot-dashboard.mjs')], { stdio: 'inherit' });
} catch {}

console.log(`Snapshot ${id}: diy=${bestPreset}, surrogate=${snapshot.surrogateId ?? 'none'}, dp=${snapshot.dpId ?? 'none'} -> ${snapFile}`);
