#!/usr/bin/env node
// (fork) rlbot #197: static HTML dashboard with inline SVG charts, live compute activity, and bot/teacher comparisons.
//   node tools/ml/rlbot-dashboard.mjs [--out compute/out/rlbot-dashboard.html] [--stamp compute/out/rlbot-dashboard/1.json]

import fs from 'node:fs';
import path from 'node:path';

function argVal(flag, def = null) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const outPath = path.resolve(argVal('--out', 'compute/out/rlbot-dashboard.html'));
const stampArg = argVal('--stamp', null);

function readJson(p) {
  try { return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; } catch { return null; }
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'n/a';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
}

function countFiles(dir, ext) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) n += countFiles(p, ext);
      else if (name.endsWith(ext)) n++;
    } catch {}
  }
  return n;
}

function readTail(filePath, maxBytes = 65536) {
  if (!fs.existsSync(filePath)) return '';
  const st = fs.statSync(filePath);
  const start = Math.max(0, st.size - maxBytes);
  const len = st.size - start;
  if (len <= 0) return '';
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function loadActiveJobs() {
  const byId = new Map();
  for (const d of ['compute/jobs', 'compute/local/jobs']) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort()) {
      const j = readJson(path.join(d, f));
      if (!j || j.id == null) continue;
      const prev = byId.get(j.id);
      byId.set(j.id, prev ? { ...prev, ...j } : j);
    }
  }
  return [...byId.values()].filter((j) => !j.disabled && Array.isArray(j.argv));
}

function scanOutStats(job) {
  const root = path.join('compute/out', job.id);
  const ext = `.${job.ext ?? (job.capture ? 'txt' : 'json')}`;
  if (!fs.existsSync(root)) return { count: 0, latestMtime: 0 };
  const dirs = Array.isArray(job.variants) && job.variants.length
    ? job.variants.map((v) => path.join(root, v.name))
    : [root];
  let count = 0;
  let latestMtime = 0;
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith(ext)) continue;
      count++;
      try {
        const mtime = fs.statSync(path.join(d, f)).mtimeMs;
        if (mtime > latestMtime) latestMtime = mtime;
      } catch {}
    }
  }
  return { count, latestMtime };
}

function daemonStatus() {
  try {
    const pid = Number(fs.readFileSync('compute/run.pid', 'utf8'));
    if (pid > 0) {
      process.kill(pid, 0);
      return { running: true, pid };
    }
  } catch {}
  return { running: false, pid: null };
}

function parseRunLog() {
  const lines = readTail('compute/run.log').split(/\r?\n/).filter(Boolean);
  const doneEvents = [];
  const errorEvents = [];
  const lastByJob = new Map();
  for (const line of lines) {
    const m = /^compute:\s+([^:\s]+):(\S+)\s+done in\s+(\d+)s$/.exec(line);
    if (m) {
      const ev = { job: m[1], chunk: m[2], secs: Number(m[3]), raw: line };
      doneEvents.push(ev);
      lastByJob.set(ev.job, ev);
    } else if (/fail|error|kill|oom|abort|fatal/i.test(line)) {
      errorEvents.push(line);
    }
  }
  return {
    recentDone: doneEvents.slice(-25).reverse(),
    recentErrors: errorEvents.slice(-10).reverse(),
    lastByJob,
  };
}

function collectBenchDir(dir, { limitLast = null, filterBot = null } = {}) {
  const stats = new Map();
  if (!fs.existsSync(dir)) return stats;
  let files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => {
    const na = parseInt(a, 10), nb = parseInt(b, 10);
    return Number.isFinite(na) && Number.isFinite(nb) && na !== nb ? na - nb : a.localeCompare(b);
  });
  if (limitLast && files.length > limitLast) files = files.slice(-limitLast);
  for (const f of files) {
    const rows = readJson(path.join(dir, f));
    for (const r of Array.isArray(rows) ? rows : []) {
      const bot = r.botStrategy || 'unknown';
      if (filterBot && bot !== filterBot) continue;
      let s = stats.get(bot);
      if (!s) {
        s = { n: 0, wins: 0, rp: 0, maxRP: 0, zeroU: 0, err: 0 };
        stats.set(bot, s);
      }
      s.n++;
      if (r.victory) s.wins++;
      const rp = r.roundsPassed || 0;
      s.rp += rp;
      if (rp > s.maxRP) s.maxRP = rp;
      const r4 = r.rounds?.[3];
      if (r4 && (r4.units ?? 1) === 0) s.zeroU++;
      s.err += r.errors || 0;
    }
  }
  return stats;
}

function mergeStats(list) {
  const out = { n: 0, wins: 0, rp: 0, maxRP: 0, zeroU: 0, err: 0 };
  for (const s of list) {
    if (!s) continue;
    out.n += s.n;
    out.wins += s.wins;
    out.rp += s.rp;
    if (s.maxRP > out.maxRP) out.maxRP = s.maxRP;
    out.zeroU += s.zeroU;
    out.err += s.err;
  }
  return out;
}

function fmtBenchRow(label, s, note = '') {
  if (!s || !s.n) return '';
  const wr = (100 * s.wins) / s.n;
  const se = 100 * Math.sqrt(((s.wins / s.n) * (1 - s.wins / s.n)) / s.n);
  const avgRP = s.rp / s.n;
  return `<tr><td><b>${esc(label)}</b>${note ? ` <span class="muted">${esc(note)}</span>` : ''}</td><td>${s.n}</td><td>${s.wins}</td><td>${wr.toFixed(1)}% ± ${se.toFixed(1)}%</td><td>${avgRP.toFixed(2)}</td><td>${s.maxRP}</td><td>${s.zeroU}</td><td>${s.err}</td></tr>`;
}

function rlbotNum(name) {
  const m = /^rlbot-(\d+)$/.exec(name);
  return m ? Number(m[1]) : -1;
}

function lineSvg(title, seriesList, yLabel = 'Loss', xLabel = 'step') {
  const w = 520, h = 220, padL = 52, padR = 16, padT = 26, padB = 30;
  const allPts = seriesList.flatMap((s) => s.pts);
  if (!allPts.length) return `<div class="card"><h3>${title}</h3><p class="muted">No data yet.</p></div>`;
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
  const legend = seriesList.map((s, idx) => `<span style="color:${colors[idx % colors.length]};margin-right:10px;">■ ${esc(s.name)}</span>`).join('');
  return `<div class="card"><h3>${title}</h3><div class="legend">${legend}</div>
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#999"/>
      <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#999"/>
      <text x="6" y="${padT + 10}" font-size="11" fill="#666">${maxY.toFixed(3)}</text>
      <text x="6" y="${h - padB}" font-size="11" fill="#666">${minY.toFixed(3)} ${esc(yLabel)}</text>
      <text x="${w - 84}" y="${h - 8}" font-size="11" fill="#666">${esc(xLabel)} ${maxX}</text>
      ${paths}
    </svg></div>`;
}

const nowMs = Date.now();
const nowIso = new Date(nowMs).toISOString();
const daemon = daemonStatus();
const logInfo = parseRunLog();
const activeJobs = loadActiveJobs();
const activeIds = new Set(activeJobs.map((j) => j.id));

const activityRows = activeJobs.map((j) => {
  const out = scanOutStats(j);
  const last = logInfo.lastByJob.get(j.id);
  const age = out.latestMtime ? fmtAge(nowMs - out.latestMtime) : 'n/a';
  return `<tr><td><code>${esc(j.id)}</code></td><td>${out.count}</td><td>${last ? `#${esc(last.chunk)}` : '—'}</td><td>${last ? `${last.secs}s` : '—'}</td><td>${age}</td></tr>`;
}).join('');

const recentLogHtml = logInfo.recentDone.map((ev) => `<tr><td><code>${esc(ev.job)}</code></td><td>#${esc(ev.chunk)}</td><td>${ev.secs}s</td></tr>`).join('');

// Models & training curves
const surrV2Sizes = ['large-v2', 'xlarge-v2'];
const surrV1Sizes = ['small', 'medium', 'large', 'xlarge'];
const dpSizes = ['small', 'medium', 'large', 'xlarge'];

const surrV2Loss = [];
const surrV2Acc = [];
const surrV2Boss = [];
for (const sz of surrV2Sizes) {
  const m = readJson(`compute/out/rlbot-models/surrogate/${sz}-latest.json`);
  const hist = m?.trainMeta?.history || [];
  if (hist.length) {
    surrV2Loss.push({ name: `${sz} train`, pts: hist.map((x) => ({ x: x.step, y: x.trainLoss })) });
    surrV2Loss.push({ name: `${sz} val`, dashed: true, pts: hist.map((x) => ({ x: x.step, y: x.valLoss })) });
    surrV2Acc.push({ name: `${sz} clean%`, pts: hist.map((x) => ({ x: x.step, y: (x.valCleanAcc ?? 0) * 100 })) });
    const bossPts = hist.filter((x) => x.valBossMae != null).map((x) => ({ x: x.step, y: x.valBossMae }));
    if (bossPts.length) surrV2Boss.push({ name: `${sz} bossMAE`, pts: bossPts });
  }
}

const surrV1Series = [];
for (const sz of surrV1Sizes) {
  const m = readJson(`compute/out/rlbot-models/surrogate/${sz}-latest.json`);
  const hist = m?.trainMeta?.history || [];
  if (hist.length) {
    surrV1Series.push({ name: `${sz} train`, pts: hist.map((x) => ({ x: x.step, y: x.trainLoss })) });
    surrV1Series.push({ name: `${sz} val`, dashed: true, pts: hist.map((x) => ({ x: x.step, y: x.valLoss })) });
  }
}

const dpSeries = [];
for (const sz of dpSizes) {
  const m = readJson(`compute/out/rlbot-models/dp/${sz}-latest.json`);
  const hist = m?.trainMeta?.history || [];
  if (hist.length) {
    dpSeries.push({ name: `${sz} train`, pts: hist.map((x) => ({ x: x.step, y: x.trainLoss })) });
    dpSeries.push({ name: `${sz} val`, dashed: true, pts: hist.map((x) => ({ x: x.step, y: x.valLoss })) });
  }
}

const surrBest = readJson('compute/out/rlbot-models/surrogate/best.json');
const dpBest = readJson('compute/out/rlbot-models/dp/best.json');
const modelRows = [];
for (const [kind, list, bestId] of [
  ['surrogate', [...surrV2Sizes, ...surrV1Sizes], surrBest?.modelId],
  ['dp', dpSizes, dpBest?.modelId],
]) {
  for (const sz of list) {
    const m = readJson(`compute/out/rlbot-models/${kind}/${sz}-latest.json`);
    if (!m) continue;
    const tm = m.trainMeta || {};
    const last = tm.history?.at(-1) || {};
    const jobId = `rlbot-train-${kind}-${sz}`;
    const isBest = m.modelId === bestId;
    const badge = isBest ? '<span class="badge green">ACTIVE BEST</span>'
      : activeIds.has(jobId) ? '<span class="badge blue">TRAINING</span>'
        : '<span class="badge gray">RETIRED</span>';
    const accStr = kind === 'surrogate'
      ? `${((tm.valCleanAcc ?? 0) * 100).toFixed(2)}%`
      : `${((tm.valTop1Acc ?? 0) * 100).toFixed(2)}%`;
    const extraStr = kind === 'surrogate'
      ? `leak ${tm.valLeakMae ?? '—'}${tm.valBossMae != null ? ` / boss ${tm.valBossMae} (n=${tm.valBossSamples})` : ''}`
      : `valAcc`;
    modelRows.push(`<tr><td><code>${kind}-${sz}</code></td><td>${badge}</td><td>${tm.steps ?? 0}</td><td>${last.trainLoss ?? '—'}</td><td><b>${tm.valLoss ?? '—'}</b></td><td>${accStr}</td><td>${extraStr}</td><td>${tm.recordsSeen ?? 0}</td><td>${last.at ? fmtAge(nowMs - Date.parse(last.at)) : '—'}</td></tr>`);
  }
}

// Natural Solo ABYSS Benchmark (evobot vs sampled vs DIY vs rlbot snapshots)
const latestSnap = readJson('compute/out/rlbot-snapshots/rlbot-latest.json');
const evobotSolo = collectBenchDir('compute/out/orca-gate-g1-solo/evobot').get('evobot');
const crSolo = collectBenchDir('compute/out/orca-gate-g1-solo/comp-router').get('evobot-comp-router');
const sampledSolo = collectBenchDir('compute/out/rlbot-data-diverse', { limitLast: 100 }).get('sampled');

const diyLive = {};
for (const preset of ['nothing', 'classic', 'oldmeta', 'newmeta']) {
  const m = collectBenchDir(path.join('compute/out/rlbot-data-diy', preset));
  diyLive[preset] = mergeStats([...m.values()]);
}

const evalByBot = collectBenchDir('compute/out/rlbot-eval-latest');
const evalRlbotAll = mergeStats([...evalByBot.entries()].filter(([k]) => k.startsWith('rlbot-')).map(([, v]) => v));
const evalLatestSnaps = [...evalByBot.entries()].filter(([k]) => rlbotNum(k) >= 0).sort((a, b) => rlbotNum(b[0]) - rlbotNum(a[0]));

const natRows = [
  fmtBenchRow('evobot', evobotSolo, '(Gate G1 solo baseline)'),
  fmtBenchRow('evobot-comp-router', crSolo, '(Gate G1 reference)'),
  fmtBenchRow('sampled', sampledSolo, '(diverse teacher, last 100 chunks)'),
  ...['newmeta', 'oldmeta', 'classic', 'nothing'].map((p) => fmtBenchRow(`diy:${p}`, diyLive[p], '(live)')),
  fmtBenchRow('rlbot (all)', evalRlbotAll, '(natural ABYSS eval)'),
  ...evalLatestSnaps.slice(0, 5).map(([k, s]) => fmtBenchRow(k, s)),
].filter(Boolean).join('');

// Curated Gift Scenarios (teacher-combo-iso vs evobot vs rlbot)
const giftDir = 'compute/out/rlbot-data-isomorph-gift';
const giftByBot = new Map();
const giftScenarios = new Map();
if (fs.existsSync(giftDir)) {
  for (const sub of fs.readdirSync(giftDir)) {
    const subPath = path.join(giftDir, sub);
    if (!fs.statSync(subPath).isDirectory()) continue;
    const prefix = sub.startsWith('teacher-') ? 'teacher' : sub.startsWith('rlbot-') ? 'rlbot' : 'other';
    const scen = sub.replace(/^(teacher|rlbot)-/, '');
    const m = collectBenchDir(subPath);
    for (const [bot, s] of m) {
      const prev = giftByBot.get(bot);
      giftByBot.set(bot, mergeStats([prev, s]));
      if (prefix === 'teacher' || prefix === 'rlbot') {
        const cur = giftScenarios.get(scen) || { scen, teacher: { n: 0, wins: 0, rp: 0, maxRP: 0, zeroU: 0, err: 0 }, rlbot: { n: 0, wins: 0, rp: 0, maxRP: 0, zeroU: 0, err: 0 } };
        cur[prefix] = mergeStats([cur[prefix], s]);
        giftScenarios.set(scen, cur);
      }
    }
  }
}

const giftRlbotAll = mergeStats([...giftByBot.entries()].filter(([k]) => k.startsWith('rlbot-')).map(([, v]) => v));
const giftDiyAll = mergeStats([...giftByBot.entries()].filter(([k]) => k.startsWith('diy-')).map(([, v]) => v));
const giftSnaps = [...giftByBot.entries()].filter(([k]) => rlbotNum(k) >= 0).sort((a, b) => rlbotNum(b[0]) - rlbotNum(a[0]));

const giftRows = [
  fmtBenchRow('teacher-combo-iso', giftByBot.get('teacher-combo-iso'), '(curated teacher)'),
  fmtBenchRow('evobot', giftByBot.get('evobot'), '(gift baseline)'),
  fmtBenchRow('diy-* (combined)', giftDiyAll),
  fmtBenchRow('rlbot (all)', giftRlbotAll, '(all snapshots)'),
  ...giftSnaps.slice(0, 5).map(([k, s]) => fmtBenchRow(k, s)),
].filter(Boolean).join('');

// Snapshot progression chart (Avg RP on natural ABYSS vs curated gift)
const allSnapNums = [...new Set([
  ...evalLatestSnaps.map(([k]) => rlbotNum(k)),
  ...giftSnaps.map(([k]) => rlbotNum(k)),
])].filter((n) => n >= 0).sort((a, b) => a - b);

const progSeries = [
  {
    name: 'Natural ABYSS Avg RP',
    pts: allSnapNums.filter((n) => evalByBot.get(`rlbot-${n}`)?.n).map((n) => {
      const s = evalByBot.get(`rlbot-${n}`);
      return { x: n, y: s.rp / s.n };
    }),
  },
  {
    name: 'Curated Gift Avg RP',
    pts: allSnapNums.filter((n) => giftByBot.get(`rlbot-${n}`)?.n).map((n) => {
      const s = giftByBot.get(`rlbot-${n}`);
      return { x: n, y: s.rp / s.n };
    }),
  },
].filter((s) => s.pts.length);

const topGiftScenarios = [...giftScenarios.values()]
  .filter((x) => x.teacher.n > 0 && x.rlbot.n > 0)
  .sort((a, b) => (b.teacher.wins + b.rlbot.wins) - (a.teacher.wins + a.rlbot.wins) || (b.teacher.n + b.rlbot.n) - (a.teacher.n + a.rlbot.n))
  .slice(0, 12)
  .map((x) => {
    const tWr = (100 * x.teacher.wins) / x.teacher.n;
    const rWr = (100 * x.rlbot.wins) / x.rlbot.n;
    return `<tr><td><code>${esc(x.scen)}</code></td><td>${x.teacher.wins}/${x.teacher.n} (${tWr.toFixed(1)}%)</td><td>${(x.teacher.rp / x.teacher.n).toFixed(2)}</td><td>${x.rlbot.wins}/${x.rlbot.n} (${rWr.toFixed(1)}%)</td><td>${(x.rlbot.rp / x.rlbot.n).toFixed(2)}</td></tr>`;
  }).join('');

const recCounts = {
  diverse: countFiles('compute/out/rlbot-records/diverse', '.json.gz'),
  diy: countFiles('compute/out/rlbot-records/diy', '.json.gz'),
  gift: countFiles('compute/out/rlbot-records/gift', '.json.gz'),
  eval: countFiles('compute/out/rlbot-records/eval', '.json.gz'),
  ff: countFiles('compute/out/rlbot-records/ff', '.json.gz'),
  human: countFiles('logs/records', '.json.gz'),
};

function summarizeBenchDir(dir) {
  if (!fs.existsSync(dir)) return null;
  let n = 0;
  let wins = 0;
  let hidden = 0;
  let rp = 0;
  let prepMs = 0;
  let prepN = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const rows = readJson(path.join(dir, f));
    for (const r of Array.isArray(rows) ? rows : []) {
      n++;
      if (r.victory) wins++;
      if (r.hidden) hidden++;
      rp += r.roundsPassed || 0;
      for (const p of r.preps || []) { prepMs += p.ms || 0; prepN++; }
    }
  }
  if (!n) return null;
  return {
    n,
    wins,
    wr: ((100 * wins) / n).toFixed(1),
    hwr: ((100 * hidden) / n).toFixed(1),
    avgR: (rp / n).toFixed(2),
    prepMs: prepN ? Math.round(prepMs / prepN) : 0,
  };
}

const cycle1BenchSpecs = [
  ['solo:ABYSS prts (baseline)', 'compute/out/ml-baseline-prts-solo/prts'],
  ['solo:ABYSS evobot (baseline)', 'compute/out/ml-baseline-prts-solo/evobot'],
  ['solo:ABYSS legacy (baseline)', 'compute/out/ml-baseline-prts-solo/legacy'],
  ['solo:ABYSS vstate-gbdt', 'compute/out/ml-eval-vstate'],
  ['solo:ABYSS evo-best (confirm)', 'compute/out/ml-evo-confirm'],
  ['coop4:ABYSS prts (baseline)', 'compute/out/ml-baseline-prts-coop/prts'],
  ['coop4:ABYSS evobot (baseline)', 'compute/out/ml-baseline-prts-coop/evobot'],
];
const cycle1Rows = cycle1BenchSpecs.map(([label, dir]) => {
  const s = summarizeBenchDir(dir);
  if (!s) return `<tr><td>${esc(label)}</td><td colspan="5" class="muted">pending</td></tr>`;
  return `<tr><td><b>${esc(label)}</b></td><td>${s.n}</td><td>${s.wins} (${s.wr}%)</td><td>${s.hwr}%</td><td>${s.avgR}</td><td>${s.prepMs} ms</td></tr>`;
}).join('');

const renderBenchRows = (specs) => specs.map(([label, dir]) => {
  const s = summarizeBenchDir(dir);
  if (!s) return `<tr><td>${esc(label)}</td><td colspan="5" class="muted">pending</td></tr>`;
  return `<tr><td><b>${esc(label)}</b></td><td>${s.n}</td><td>${s.wins} (${s.wr}%)</td><td>${s.hwr}%</td><td>${s.avgR}</td><td>${s.prepMs} ms</td></tr>`;
}).join('');

const cycle2Rows = renderBenchRows([
  ['solo:ABYSS prts-anchor-fast', 'compute/out/ml-c2-prts-fast-solo/prts-anchor-fast'],
  ['solo:ABYSS prts-noplan', 'compute/out/ml-c2-prts-fast-solo/prts-noplan'],
  ['solo:ABYSS prts-r1plan', 'compute/out/ml-c2-prts-fast-solo/prts-r1plan'],
  ['solo:ABYSS c2-evo-s32 (confirm)', 'compute/out/ml-c2-evo-confirm-s32'],
  ['coop4:ABYSS prts-noplan', 'compute/out/ml-c2-prts-fast-coop/prts-noplan'],
  ['coop4:ABYSS prts-r1plan', 'compute/out/ml-c2-prts-fast-coop/prts-r1plan'],
]);

const cycle3Rows = renderBenchRows([
  ['c3-hybrid-solo: evobot', 'compute/out/ml-c3-hybrid-solo/evobot'],
  ['c3-hybrid-solo: evo+prts-draft', 'compute/out/ml-c3-hybrid-solo/evo-prts-draft'],
  ['c3-hybrid-solo: evo+prts-items', 'compute/out/ml-c3-hybrid-solo/evo-prts-items'],
  ['c3-hybrid-solo: evo+prts-place', 'compute/out/ml-c3-hybrid-solo/evo-prts-place'],
  ['c3-hybrid-solo: evo+prts-hybrid', 'compute/out/ml-c3-hybrid-solo/evo-prts-hybrid'],
  ['c3-hybrid-solo: prts-fair-only', 'compute/out/ml-c3-hybrid-solo/prts-fair-only'],
  ['c3-hybrid-coop: evobot', 'compute/out/ml-c3-hybrid-coop/evobot'],
  ['c3-hybrid-coop: evo+prts-place', 'compute/out/ml-c3-hybrid-coop/evo-prts-place'],
  ['c3-hybrid-coop: evo+prts-hybrid', 'compute/out/ml-c3-hybrid-coop/evo-prts-hybrid'],
  ['c3-hybrid-coop: prts-fair-only', 'compute/out/ml-c3-hybrid-coop/prts-fair-only'],
  ['c3-vstate: clean-loose', 'compute/out/ml-c3-eval-vstate-clean/vstate-clean-loose'],
  ['c3-vstate: clean-strict', 'compute/out/ml-c3-eval-vstate-clean/vstate-clean-strict'],
  ['c3-vstate: level-only', 'compute/out/ml-c3-eval-vstate-clean/vstate-level-only'],
  ['c3-confirm-solo: evobot', 'compute/out/ml-c3-confirm-solo/evobot'],
  ['c3-confirm-solo: evo-solo-best', 'compute/out/ml-c3-confirm-solo/c3-evo-solo-best'],
  ['c3-confirm-solo: evo-coop-best', 'compute/out/ml-c3-confirm-solo/c3-evo-coop-best'],
  ['c3-confirm-coop: evobot', 'compute/out/ml-c3-confirm-coop/evobot'],
  ['c3-confirm-coop: prts-r1plan', 'compute/out/ml-c3-confirm-coop/prts-r1plan'],
  ['c3-confirm-coop: evo-coop-best', 'compute/out/ml-c3-confirm-coop/c3-evo-coop-best'],
  ['c3-confirm-coop: evo-solo-best', 'compute/out/ml-c3-confirm-coop/c3-evo-solo-best'],
  ['c3b-400-solo: evobot', 'compute/out/ml-c3b-confirm-solo-400/evobot'],
  ['c3b-400-solo: evo-s64-best', 'compute/out/ml-c3b-confirm-solo-400/c3b-evo-solo-s64-best'],
  ['c3b-multimode: evobot', 'compute/out/ml-c3b-multimode/evobot'],
  ['c3b-multimode: evo-s64-best', 'compute/out/ml-c3b-multimode/c3b-evo-solo-s64-best'],
  ['c3b-multimode: evo-coop-best', 'compute/out/ml-c3b-multimode/c3-evo-coop-best'],
]);

const evoArch = readJson('compute/out/ml-v2/evo-archive.json');
const evoArchC2 = readJson('compute/out/ml-v2/evo-archive-s32.json');
const evoArchC3Solo = readJson('compute/out/ml-v3/evo-archive-solo-s24.json');
const evoArchC3Coop = readJson('compute/out/ml-v3/evo-archive-coop-s12.json');
const evoArchC3S64 = readJson('compute/out/ml-v3/evo-archive-solo-s64.json');
const vstateBest = readJson('compute/out/ml-v2/vstate/best.json');
const vstateLatest = readJson('compute/out/ml-v2/vstate/latest.json');
const vstateHist = vstateLatest?.trainMeta?.history || [];
const vstateLast = vstateHist.at(-1);
const vstateC3Best = readJson('compute/out/ml-v3/vstate/best.json');
const vstateC3Latest = readJson('compute/out/ml-v3/vstate/latest.json');
const vstateC3V2Best = readJson('compute/out/ml-v3/vstate-v2/best.json');
const vstateC3V2Latest = readJson('compute/out/ml-v3/vstate-v2/latest.json');
const evoCellsFilled = evoArch?.cells ? Object.keys(evoArch.cells).length : 0;
const formatEvoPilot = (label, a) => `<tr><td><b>${esc(label)}</b></td><td>${a ? `${a.totalEvals || 0} evals · ${(a.totalCpuHrs || 0).toFixed(2)}/${a.maxCpuHrs || '?'} CPU-hrs` : 'pending'}</td><td>${a?.best ? `fit ${a.best.fitness} (${a.best.winrate}% WR, ${a.best.avgRounds} RP)` : '-'}</td><td>${a ? `cells=${Object.keys(a.cells || {}).length}/16 · cell=${esc(a.best?.cellKey ?? '-')}` : '-'}</td></tr>`;
const formatVsPilot = (label, best, latest) => {
  const last = latest?.trainMeta?.history?.at(-1);
  return `<tr><td><b>${esc(label)}</b></td><td>${latest ? `${latest.trainMeta?.trees || 0} trees (${last?.trainSamples || 0} train / ${last?.valSamples || 0} val)` : 'pending'}</td><td>${best?.trainMeta?.valRmse != null ? `RMSE ${best.trainMeta.valRmse} · AUC ${best.trainMeta.valWinAuc ?? '-'}` : '-'}</td><td>${last?.valBrier != null ? `Brier ${last.valBrier}` : '-'}</td></tr>`;
};

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>rlbot Training Dashboard</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 20px 24px; background: #f8fafc; color: #0f172a; font-size: 14px; }
  h1 { margin: 0 0 8px 0; }
  h3 { margin: 0 0 10px 0; font-size: 15px; }
  .meta { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; line-height: 1.6; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(520px, 1fr)); gap: 16px; margin-bottom: 16px; }
  .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
  th { color: #475569; font-weight: 600; }
  .legend { font-size: 12px; margin-bottom: 6px; }
  .muted { color: #64748b; font-size: 12px; font-weight: 400; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .green { background: #dcfce7; color: #166534; }
  .blue { background: #dbeafe; color: #1e40af; }
  .gray { background: #e2e8f0; color: #475569; }
  .red { background: #fee2e2; color: #991b1b; }
</style></head><body>
<h1>rlbot (#197) Local Training Dashboard</h1>
<div class="meta">
  <div>
    <b>Daemon:</b> <span class="badge ${daemon.running ? 'green' : 'red'}">${daemon.running ? `RUNNING (pid ${daemon.pid})` : 'NOT RUNNING'}</span>
    | <b>Errors in log tail:</b> <span class="badge ${logInfo.recentErrors.length ? 'red' : 'green'}">${logInfo.recentErrors.length}</span>
    | <b>Snapshot:</b> <b>${esc(latestSnap?.id ?? 'none')}</b> (DIY: <b>${esc(latestSnap?.diyPreset ?? 'none')}</b>, Surrogate: <code>${esc(latestSnap?.surrogateId ?? 'none')}</code>, DP: <code>${esc(latestSnap?.dpId ?? 'none')}</code>)
  </div>
  <div>
    <b>Updated:</b> ${nowIso} (<span id="age-counter">just now</span>, refreshes ~60s)
    | <b>Records (.json.gz):</b> diverse=${recCounts.diverse} · diy=${recCounts.diy} · gift=${recCounts.gift} · eval=${recCounts.eval} · ff=${recCounts.ff} · human=${recCounts.human}
  </div>
</div>

<div class="grid">
  <div class="card"><h3>Active Compute Jobs (Live Queue)</h3>
    <table><tr><th>Job ID</th><th>Chunks Done</th><th>Last Done</th><th>Dur</th><th>Last Output</th></tr>${activityRows || '<tr><td colspan="5">No active jobs.</td></tr>'}</table>
  </div>
  <div class="card"><h3>What Recently Ran (Last 25 Chunks)</h3>
    <div style="max-height:280px;overflow-y:auto;">
      <table><tr><th>Job ID</th><th>Chunk</th><th>Duration</th></tr>${recentLogHtml || '<tr><td colspan="3">No recent chunks in run.log.</td></tr>'}</table>
    </div>
    ${logInfo.recentErrors.length ? `<div style="margin-top:8px;color:#991b1b;font-size:12px;"><b>Recent Errors:</b><br>${logInfo.recentErrors.map(esc).join('<br>')}</div>` : ''}
  </div>
</div>

<div class="grid">
  <div class="card"><h3>Cycle 1: PRTS Baseline, Evo-Tactics &amp; GBDT V(state)</h3>
    <table><tr><th>Bench</th><th>Games</th><th>Wins (%)</th><th>Hidden %</th><th>Avg RP</th><th>Avg Prep</th></tr>${cycle1Rows}</table>
  </div>
  <div class="card"><h3>Cycle 1 Pilots Status (Budget-Aware)</h3>
    <table>
      <tr><th>Pilot</th><th>Progress / Budget</th><th>Best Metric</th><th>Details</th></tr>
      <tr>
        <td><b>Pilot A: MAP-Elites Tactics v2</b></td>
        <td>${evoArch ? `${evoArch.totalEvals || 0} evals · ${(evoArch.totalCpuHrs || 0).toFixed(2)}/${evoArch.maxCpuHrs || 40} CPU-hrs` : 'pending'}</td>
        <td>${evoArch?.best ? `fit ${evoArch.best.fitness} (${evoArch.best.winrate}% WR, ${evoArch.best.avgRounds} RP)` : '-'}</td>
        <td>${evoArch ? `cells=${evoCellsFilled}/16 · cell=${esc(evoArch.best?.cellKey ?? '-')}` : '-'}</td>
      </tr>
      <tr>
        <td><b>Pilot B: GBDT V(state)</b></td>
        <td>${vstateLatest ? `${vstateLatest.trainMeta?.trees || 0} trees (${vstateLast?.trainSamples || 0} train / ${vstateLast?.valSamples || 0} val)` : 'pending'}</td>
        <td>${vstateBest?.trainMeta?.valRmse != null ? `RMSE ${vstateBest.trainMeta.valRmse} · AUC ${vstateBest.trainMeta.valWinAuc ?? '-'}` : '-'}</td>
        <td>${vstateLast?.valBrier != null ? `Brier ${vstateLast.valBrier}` : '-'}</td>
      </tr>
    </table>
  </div>
</div>

<div class="grid">
  <div class="card"><h3>Cycle 2 Final Scorecard</h3>
    <table><tr><th>Bench</th><th>Games</th><th>Wins (%)</th><th>Hidden %</th><th>Avg RP</th><th>Avg Prep</th></tr>${cycle2Rows}</table>
  </div>
  <div class="card"><h3>Cycle 3 Pilots (Fair Modular Tactics v3 &amp; Clean V(state))</h3>
    <table>
      <tr><th>Pilot</th><th>Progress / Budget</th><th>Best Metric</th><th>Details</th></tr>
      ${formatEvoPilot('C2 MAP-Elites s32', evoArchC2)}
      ${formatVsPilot('C3 V(state) 400t', vstateC3Best, vstateC3Latest)}
      ${formatEvoPilot('C3 MAP-Elites Solo s24', evoArchC3Solo)}
      ${formatEvoPilot('C3 MAP-Elites Coop s12', evoArchC3Coop)}
      ${formatEvoPilot('C3b MAP-Elites Solo s64', evoArchC3S64)}
      ${formatVsPilot('C3c V(state) v2 400t', vstateC3V2Best, vstateC3V2Latest)}
    </table>
  </div>
</div>

<div class="card" style="margin-bottom:16px;"><h3>Cycle 3 Live Benchmarks (Hybridization, Clean V(state), Confirmations &amp; Multi-Mode)</h3>
  <table><tr><th>Bench</th><th>Games</th><th>Wins (%)</th><th>Hidden %</th><th>Avg RP</th><th>Avg Prep</th></tr>${cycle3Rows}</table>
</div>

<div class="grid">
  <div class="card"><h3>Model Leaderboard (Surrogate &amp; DP)</h3>
    <table><tr><th>Model</th><th>Status</th><th>Steps</th><th>Train Loss</th><th>Val Loss</th><th>Val Acc</th><th>Extra</th><th>Recs</th><th>Updated</th></tr>${modelRows.join('') || '<tr><td colspan="9">No models yet.</td></tr>'}</table>
  </div>
  ${lineSvg('rlbot Snapshot Progression (Avg Rounds Passed)', progSeries, 'RP', 'rlbot-')}
</div>

<div class="grid">
  ${lineSvg('Battle Surrogate v2 (Train vs Val Loss)', surrV2Loss)}
  ${lineSvg('Battle Surrogate v2 (Val Boss MAE)', surrV2Boss, 'MAE')}
  ${lineSvg('Battle Surrogate v2 (Val Clean Acc %)', surrV2Acc, '%')}
  ${lineSvg('Decision Point (Train vs Val Loss)', dpSeries)}
  ${lineSvg('Battle Surrogate v1 Archive (Train vs Val Loss)', surrV1Series)}
</div>

<div class="grid">
  <div class="card"><h3>Natural Solo ABYSS: evobot vs Sampled vs DIY vs rlbot</h3>
    <table><tr><th>Bot / Snapshot</th><th>Games</th><th>Wins</th><th>Winrate</th><th>Avg RP</th><th>Max RP</th><th>Zero-U</th><th>Err</th></tr>${natRows || '<tr><td colspan="8">No data yet.</td></tr>'}</table>
  </div>
  <div class="card"><h3>Curated Gift Scenarios: teacher-combo-iso vs evobot vs rlbot</h3>
    <table><tr><th>Bot / Snapshot</th><th>Games</th><th>Wins</th><th>Winrate</th><th>Avg RP</th><th>Max RP</th><th>Zero-U</th><th>Err</th></tr>${giftRows || '<tr><td colspan="8">No gift runs yet.</td></tr>'}</table>
  </div>
</div>

<div class="card"><h3>Curated Gift Top Scenarios (teacher-combo-iso vs rlbot)</h3>
  <table><tr><th>Scenario</th><th>Teacher Wins</th><th>Teacher Avg RP</th><th>rlbot Wins</th><th>rlbot Avg RP</th></tr>${topGiftScenarios || '<tr><td colspan="5">No paired gift scenarios yet.</td></tr>'}</table>
</div>

<script>
const genAt = ${nowMs};
const el = document.getElementById('age-counter');
function tick() {
  const s = Math.max(0, Math.floor((Date.now() - genAt) / 1000));
  el.textContent = s < 60 ? s + 's ago' : Math.floor(s / 60) + 'm ' + (s % 60) + 's ago';
}
tick();
setInterval(tick, 1000);
</script>
</body></html>`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tmp = `${outPath}.${process.pid}.tmp`;
fs.writeFileSync(tmp, html);
fs.renameSync(tmp, outPath);

if (stampArg) {
  const stampPath = path.resolve(stampArg);
  fs.mkdirSync(path.dirname(stampPath), { recursive: true });
  const stampTmp = `${stampPath}.${process.pid}.tmp`;
  fs.writeFileSync(stampTmp, JSON.stringify({
    updatedAt: nowIso,
    snapshotId: latestSnap?.id ?? null,
    activeJobs: activeJobs.length,
    recentCount: logInfo.recentDone.length,
  }));
  fs.renameSync(stampTmp, stampPath);
}

console.log(`Dashboard updated (${Date.now() - nowMs}ms) -> ${outPath}`);
