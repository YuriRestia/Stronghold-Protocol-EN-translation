#!/usr/bin/env node
// (fork) rlbot #197: static HTML dashboard with inline SVG charts for human inspection.
//   node tools/ml/rlbot-dashboard.mjs [--out compute/out/rlbot-dashboard.html]

import fs from 'node:fs';
import path from 'node:path';

const outArgIdx = process.argv.indexOf('--out');
const outPath = path.resolve(outArgIdx >= 0 && process.argv[outArgIdx + 1] ? process.argv[outArgIdx + 1] : 'compute/out/rlbot-dashboard.html');

function readJson(p) {
  try { return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; } catch { return null; }
}

function countGz(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) n += countGz(p);
      else if (name.endsWith('.json.gz')) n++;
    } catch {}
  }
  return n;
}

function lineSvg(title, seriesList, yLabel = 'Loss') {
  const w = 520, h = 220, padL = 48, padR = 16, padT = 26, padB = 30;
  const allPts = seriesList.flatMap((s) => s.pts);
  if (!allPts.length) return `<div class="card"><h3>${title}</h3><p>No training history yet.</p></div>`;
  const minX = Math.min(...allPts.map((p) => p.x));
  const maxX = Math.max(minX + 1, ...allPts.map((p) => p.x));
  const maxY = Math.max(0.01, ...allPts.map((p) => p.y));
  const minY = Math.min(0, ...allPts.map((p) => p.y));
  const sx = (x) => padL + ((x - minX) / (maxX - minX)) * (w - padL - padR);
  const sy = (y) => h - padB - ((y - minY) / Math.max(1e-6, maxY - minY)) * (h - padT - padB);
  const colors = ['#2563eb', '#16a34a', '#dc2626', '#9333ea', '#d97706', '#0891b2', '#be185d', '#4f46e5'];
  const paths = seriesList.map((s, idx) => {
    const d = s.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
    const c = colors[idx % colors.length];
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" ${s.dashed ? 'stroke-dasharray="4,3"' : ''}/>`;
  }).join('');
  const legend = seriesList.map((s, idx) => `<span style="color:${colors[idx % colors.length]};margin-right:10px;">■ ${s.name}</span>`).join('');
  return `<div class="card"><h3>${title}</h3><div class="legend">${legend}</div>
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#999"/>
      <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#999"/>
      <text x="6" y="${padT + 10}" font-size="11" fill="#666">${maxY.toFixed(3)}</text>
      <text x="6" y="${h - padB}" font-size="11" fill="#666">${minY.toFixed(3)} ${yLabel}</text>
      <text x="${w - 60}" y="${h - 8}" font-size="11" fill="#666">step ${maxX}</text>
      ${paths}
    </svg></div>`;
}

const sizes = ['small', 'medium', 'large', 'xlarge', 'large-v2', 'xlarge-v2'];
const surrSeries = [];
for (const sz of sizes) {
  const m = readJson(`compute/out/rlbot-models/surrogate/${sz}-latest.json`);
  const hist = m?.trainMeta?.history || [];
  if (hist.length) {
    surrSeries.push({ name: `${sz} train`, pts: hist.map((x) => ({ x: x.step, y: x.trainLoss })) });
    surrSeries.push({ name: `${sz} val`, dashed: true, pts: hist.map((x) => ({ x: x.step, y: x.valLoss })) });
  }
}

const dpSeries = [];
for (const sz of sizes) {
  const m = readJson(`compute/out/rlbot-models/dp/${sz}-latest.json`);
  const hist = m?.trainMeta?.history || [];
  if (hist.length) {
    dpSeries.push({ name: `${sz} train`, pts: hist.map((x) => ({ x: x.step, y: x.trainLoss })) });
    dpSeries.push({ name: `${sz} val`, dashed: true, pts: hist.map((x) => ({ x: x.step, y: x.valLoss })) });
  }
}

const latestSnap = readJson('compute/out/rlbot-snapshots/rlbot-latest.json');
const evalDir = 'compute/out/rlbot-eval-latest';
let evalN = 0, evalWins = 0;
if (fs.existsSync(evalDir)) {
  for (const f of fs.readdirSync(evalDir)) {
    if (!f.endsWith('.json')) continue;
    const rows = readJson(path.join(evalDir, f));
    for (const r of Array.isArray(rows) ? rows : []) { evalN++; if (r.victory) evalWins++; }
  }
}

const diyRows = Object.entries(latestSnap?.diySummary || {}).map(([k, v]) => `<tr><td>${k}</td><td>${v.n}</td><td>${v.wins}</td><td>${v.winrate}% ± ${v.se}%</td></tr>`).join('');

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>rlbot Training Dashboard</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #f8fafc; color: #0f172a; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(520px, 1fr)); gap: 16px; }
  .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; }
  table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #e2e8f0; }
  .legend { font-size: 12px; margin-bottom: 6px; }
</style></head><body>
<h1>rlbot (#197) Local Training Dashboard</h1>
<p>Updated: ${new Date().toISOString()} | Snapshot: <b>${latestSnap?.id ?? 'none'}</b> (DIY: <b>${latestSnap?.diyPreset ?? 'none'}</b>) | Eval: <b>${evalWins}/${evalN}</b> (${evalN ? (100 * evalWins / evalN).toFixed(1) : '0.0'}%)</p>
<p>Records: diverse=${countGz('compute/out/rlbot-records/diverse')} | diy=${countGz('compute/out/rlbot-records/diy')} | ff=${countGz('compute/out/rlbot-records/ff')} | eval=${countGz('compute/out/rlbot-records/eval')}</p>
<div class="grid">
  ${lineSvg('Battle Surrogate (Train vs Val Loss)', surrSeries)}
  ${lineSvg('Decision Point (Train vs Val Loss)', dpSeries)}
  <div class="card"><h3>Custom Operator Presets</h3><table><tr><th>Preset</th><th>Games</th><th>Wins</th><th>Winrate</th></tr>${diyRows || '<tr><td colspan="4">No DIY runs yet.</td></tr>'}</table></div>
  <div class="card"><h3>How to Tell Model Size (Underfit vs Overfit)</h3>
    <ul>
      <li><b>Too small (underfitting):</b> Both <i>train</i> and <i>val</i> loss plateau high together, and a larger size achieves clearly lower val loss.</li>
      <li><b>Too big (overfitting):</b> <i>train</i> loss keeps dropping while <i>val</i> loss rises or stays significantly above smaller models.</li>
      <li><b>Actions:</b> Halt a size by setting <code>"disabled": true</code> in its <code>compute/local/jobs/rlbot-train-*.json</code> (live-reloaded, no restart needed).</li>
    </ul>
  </div>
</div></body></html>`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tmp = `${outPath}.${process.pid}.tmp`;
fs.writeFileSync(tmp, html);
fs.renameSync(tmp, outPath);
console.log(`Dashboard updated -> ${outPath}`);
