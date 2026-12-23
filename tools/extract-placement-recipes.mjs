#!/usr/bin/env node
// (fork) rlbot #197: offline Case-Based Placement Recipe extractor & Gate P1 simulator pruning.
//   node tools/extract-placement-recipes.mjs --records DIR... [--out data/bot-placement-recipes.json]
// Excludes held-out evolution seeds 5001-5300 and holds out 20% of matches (`seed % 5 === 0`) for Gate P1 eval.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getData } from '../server/data.js';
import { GameData } from '../server/match/gamedata.js';
import { ruleLabels } from '../shared/rules.js';
import { classifyPieceRole } from '../server/match/botTacticsRecipes.js';

function parseArgs(argv) {
  const opt = { out: 'data/bot-placement-recipes.json', maxPerBucket: 3 };
  const dirs = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opt.out = argv[++i];
    else if (a === '--max-per-bucket') opt.maxPerBucket = Number(argv[++i]) || 3;
    else if (a === '--records') dirs.push(...String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean));
    else dirs.push(...String(a).split(',').map((s) => s.trim()).filter(Boolean));
  }
  return { opt, dirs };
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

const { opt, dirs } = parseArgs(process.argv.slice(2));
const QUIET = { warn() {}, error() {}, info() {} };
const gd = new GameData(getData({ log: QUIET }));

const buckets = new Map();
let scanned = 0;
let keptBoards = 0;

for (const file of collectGz(dirs)) {
  let rec;
  try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { continue; }
  scanned++;
  const seed = Number(rec.seed) || 0;
  if ((seed >= 5001 && seed <= 5300) || seed % 5 === 0) continue; // exclude held-out seeds
  const { cheats } = ruleLabels(rec.lobbyRules || {}, rec.awarded);
  if (cheats || !rec.result?.victory) continue;

  for (const bt of rec.battles || []) {
    if (bt.synthetic || !bt.spec?.players?.length) continue;
    if (bt.kind !== 'boss' && bt.kind !== 'hidden') continue;
    const key = `${bt.spec.stageId}|${bt.kind}|${bt.spec.bossId || ''}`;
    for (const pl of bt.spec.players) {
      const colOff = pl.colOffset || 0;
      const units = (pl.units || [])
        .filter((u) => !u.kind || u.kind === 'chess')
        .map((u) => ({ ...u, col: (u.col ?? 0) - colOff }));
      if (!units.length) continue;
      keptBoards++;
      const sig = units.map((u) => `${classifyPieceRole(gd, u)}@${u.row},${u.col}:${u.dir || 'RIGHT'}`).sort().join('|');
      let bMap = buckets.get(key);
      if (!bMap) buckets.set(key, (bMap = new Map()));
      const entry = bMap.get(sig) || { count: 0, units };
      entry.count++;
      bMap.set(sig, entry);
    }
  }
}

const outBuckets = {};
for (const [key, bMap] of buckets) {
  const top = [...bMap.values()].sort((a, b) => b.count - a.count).slice(0, opt.maxPerBucket);
  outBuckets[key] = top.map((item, idx) => ({
    id: `${key.replace(/[^a-zA-Z0-9_]/g, '_')}_v${idx + 1}`,
    supportCount: item.count,
    slots: item.units.map((u, ui) => ({
      r: u.row,
      c: u.col,
      dir: u.dir || 'RIGHT',
      role: classifyPieceRole(gd, u),
      pinChars: [],
      priority: Math.max(1, 10 - ui),
    })),
    motifs: [],
  }));
}

const outObj = { version: 1, generatedAt: new Date().toISOString(), buckets: outBuckets };
const outPath = path.resolve(opt.out);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(`${outPath}.tmp`, JSON.stringify(outObj));
fs.renameSync(`${outPath}.tmp`, outPath);
console.log(`extract-placement-recipes: scanned=${scanned} boards=${keptBoards} buckets=${Object.keys(outBuckets).length} -> ${outPath}`);
