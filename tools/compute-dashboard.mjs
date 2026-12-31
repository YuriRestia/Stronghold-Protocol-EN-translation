#!/usr/bin/env node
// (fork) Unified compute & ML dashboard: static HTML generator + optional localhost HTTP server.
//   node tools/compute-dashboard.mjs [--out compute/dashboard.html] [--serve] [--port 3847]

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const EVOBOT_ELOV3_REF = Object.freeze({
  total: '243.5 ± 6.6',
  solo: { ULT: 44.5, H5: 32.0, H10: 16.5 },
  coop: { ULT: 71.0 },
});

const RECENT_DONE_WINDOW_MS = 48 * 3600 * 1000;

function readJson(file) {
  try {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'n/a';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m ago`;
  return `${Math.floor(h / 24)}d ${h % 24}h ago`;
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform === 'linux') {
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
      return cmd.includes('compute.mjs');
    } catch {
      return false;
    }
  }
  return true;
}

function readTail(filePath, maxBytes = 65536) {
  if (!fs.existsSync(filePath)) return '';
  try {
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
  } catch {
    return '';
  }
}

function countFiles(dir, ext) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) n += countFiles(p, ext);
    else if (ent.isFile() && ent.name.endsWith(ext)) n++;
  }
  return n;
}

function loadMergedJobs(computeDir) {
  const byId = new Map();
  for (const d of [path.join(computeDir, 'jobs'), path.join(computeDir, 'local', 'jobs')]) {
    if (!fs.existsSync(d)) continue;
    let files;
    try {
      files = fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const j = readJson(path.join(d, f));
      if (!j || j.id == null) continue;
      const prev = byId.get(j.id);
      byId.set(j.id, prev ? { ...prev, ...j } : j);
    }
  }
  return [...byId.values()].filter((j) => !j.disabled && Array.isArray(j.argv));
}

function scanJobOut(outDir, job) {
  const root = path.join(outDir, job.id);
  const ext = `.${job.ext ?? (job.capture ? 'txt' : 'json')}`;
  if (!fs.existsSync(root)) return { done: 0, latestMtime: 0 };
  const dirs = Array.isArray(job.variants) && job.variants.length
    ? job.variants.map((v) => path.join(root, v.name))
    : [root];
  let done = 0;
  let latestMtime = 0;
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    let files;
    try {
      files = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(ext)) continue;
      done++;
      try {
        const mtime = fs.statSync(path.join(d, f)).mtimeMs;
        if (mtime > latestMtime) latestMtime = mtime;
      } catch { /* ignore stat race */ }
    }
  }
  return { done, latestMtime };
}

function parseRunLog(logPath) {
  const lines = readTail(logPath).split(/\r?\n/).filter(Boolean);
  const done = [];
  const errors = [];
  for (const line of lines) {
    const m = /^compute:\s+([^:\s]+):(\S+)\s+done in\s+(\d+)s(?:\s+\(.*\))?$/.exec(line);
    if (m) done.push({ job: m[1], chunk: m[2], secs: Number(m[3]), raw: line });
    else if (/fail|error|kill|oom|abort|fatal|dropped|stuck/i.test(line)) errors.push(line);
  }
  return {
    recentDone: done.slice(-25).reverse(),
    recentErrors: errors.slice(-15).reverse(),
  };
}

function summarizeBenchDir(dir) {
  if (!fs.existsSync(dir)) return [];
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  /** @type {Map<string, { config: string, wins: number, total: number }>} */
  const byConfig = new Map();
  for (const f of files) {
    const rows = readJson(path.join(dir, f));
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const config = String(r.config || 'all');
      const cur = byConfig.get(config) || { config, wins: 0, total: 0 };
      cur.total++;
      if (r.victory || r.win) cur.wins++;
      byConfig.set(config, cur);
    }
  }
  return [...byConfig.values()].map((c) => {
    const p = c.total > 0 ? c.wins / c.total : 0;
    const sd = c.total > 0 ? Math.sqrt((p * (1 - p)) / c.total) * 100 : 0;
    return { ...c, rate: p * 100, sd };
  });
}

const BENCH_DIR_RE = /^(ml-c\d+[a-z]*-(confirm|multimode|elov3|eval|hybrid)|ml-baseline|ml-eval|ml-evo)/;

function collectBenchmarks(outDir) {
  if (!fs.existsSync(outDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(outDir, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
  const benches = [];
  for (const ent of entries) {
    if (!BENCH_DIR_RE.test(ent.name)) continue;
    const jobDir = path.join(outDir, ent.name);
    let subdirs;
    try {
      subdirs = fs.readdirSync(jobDir, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }
    /** @type {Array<{ arm: string, config: string, wins: number, total: number, rate: number, sd: number, deltaVsEvobot: number | null }>} */
    const rows = [];
    if (subdirs.length) {
      for (const sub of subdirs) {
        for (const stat of summarizeBenchDir(path.join(jobDir, sub.name))) {
          rows.push({ arm: sub.name, ...stat, deltaVsEvobot: null });
        }
      }
    } else {
      for (const stat of summarizeBenchDir(jobDir)) {
        rows.push({ arm: 'default', ...stat, deltaVsEvobot: null });
      }
    }
    if (!rows.length) continue;

    /** @type {Map<string, number>} */
    const evoByConfig = new Map();
    for (const r of rows) {
      if (r.arm === 'evobot' && r.total > 0) evoByConfig.set(r.config, r.rate);
    }
    for (const r of rows) {
      const ref = evoByConfig.get(r.config);
      if (ref != null && r.arm !== 'evobot') r.deltaVsEvobot = r.rate - ref;
    }

    let latestMtime = 0;
    try {
      latestMtime = fs.statSync(jobDir).mtimeMs;
    } catch { /* ignore */ }

    benches.push({ id: ent.name, rows, latestMtime });
  }
  return benches.sort((a, b) => b.latestMtime - a.latestMtime || a.id.localeCompare(b.id));
}

function collectEvolutionArchives(outDir) {
  if (!fs.existsSync(outDir)) return [];
  let dirs;
  try {
    dirs = fs.readdirSync(outDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^ml-v\d+/.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
  const out = [];
  for (const cycle of dirs) {
    const cycleDir = path.join(outDir, cycle);
    let files;
    try {
      files = fs.readdirSync(cycleDir).filter((f) => /^evo-archive.*\.json$/.test(f)).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const raw = readJson(path.join(cycleDir, f));
      if (!raw || !Array.isArray(raw.history) || !raw.history.length) continue;
      const history = raw.history.map((h, idx) => ({
        evalId: Number(h.evalId) || idx + 1,
        winrate: Number(h.winrate) || 0,
        fitness: Number(h.fitness) || 0,
        origin: String(h.origin || ''),
      }));
      out.push({
        id: `${cycle}/${f.replace(/\.json$/, '')}`,
        totalEvals: Number(raw.totalEvals) || history.length,
        totalCpuHrs: Number(raw.totalCpuHrs) || 0,
        maxCpuHrs: Number(raw.maxCpuHrs) || 0,
        best: raw.best ? {
          evalId: raw.best.evalId ?? null,
          winrate: Number(raw.best.winrate) || 0,
          hiddenRate: Number.isFinite(raw.best.hiddenRate) ? Number(raw.best.hiddenRate) : null,
          fitness: Number(raw.best.fitness) || 0,
          evalSeeds: raw.best.evalSeeds ?? null,
          avgRounds: raw.best.avgRounds ?? null,
          avgPrepMs: raw.best.avgPrepMs ?? null,
        } : null,
        history,
      });
    }
  }
  return out;
}

function collectLegacyRlbot(outDir) {
  const recDir = path.join(outDir, 'rlbot-records');
  const modelDir = path.join(outDir, 'rlbot-models');
  let trainJobs = 0;
  try {
    if (fs.existsSync(outDir)) {
      trainJobs = fs.readdirSync(outDir).filter((n) => n.startsWith('rlbot-train-')).length;
    }
  } catch { /* ignore */ }
  return {
    records: countFiles(recDir, '.json'),
    models: countFiles(modelDir, '.json'),
    trainJobs,
  };
}

/**
 * Collect live compute daemon state, job progress, held-out benchmarks, frozen elov3 comparisons,
 * and evolution archive histories.
 * @param {string} [root]
 */
export function buildDashboardData(root = DEFAULT_ROOT) {
  const now = Date.now();
  const computeDir = path.join(root, 'compute');
  const outDir = path.join(computeDir, 'out');

  const pidNum = (() => {
    try {
      return Number(fs.readFileSync(path.join(computeDir, 'run.pid'), 'utf8').trim());
    } catch {
      return null;
    }
  })();
  const running = isPidAlive(pidNum);
  const statusJson = readJson(path.join(computeDir, 'status.json'));
  const runtimeCfg = readJson(path.join(computeDir, 'local', 'runtime.json'));

  const boostUntilMs = runtimeCfg?.boostUntil ? Date.parse(String(runtimeCfg.boostUntil)) : 0;
  const boostActive = Number.isFinite(boostUntilMs) && boostUntilMs > now && Number(runtimeCfg?.boostCpu) > 0;

  const runningByJob = new Map();
  for (const r of statusJson?.running ?? []) {
    runningByJob.set(r.jobId, (runningByJob.get(r.jobId) || 0) + 1);
  }

  const jobs = loadMergedJobs(computeDir).map((j) => {
    const nVariants = Array.isArray(j.variants) && j.variants.length ? j.variants.length : 1;
    const total = j.count == null ? null : j.count * nVariants;
    const scanned = scanJobOut(outDir, j);
    const live = statusJson?.jobs?.[j.id] ?? {};
    const runningCount = running ? (runningByJob.get(j.id) || 0) : 0;
    const isFinished = total != null && scanned.done >= total;
    const recent = scanned.latestMtime > 0 && now - scanned.latestMtime <= RECENT_DONE_WINDOW_MS;
    return {
      id: j.id,
      ref: j.ref ?? null,
      after: Array.isArray(j.after) ? j.after : [],
      done: scanned.done,
      total,
      running: runningCount,
      failed: live.failed || 0,
      timeouts: live.timeouts || 0,
      lastError: live.lastError || '',
      latestMtime: scanned.latestMtime,
      isFinished,
      isRecent: recent,
    };
  });

  const activeJobs = jobs
    .filter((j) => j.running > 0 || !j.isFinished || j.isRecent)
    .sort((a, b) => (b.running - a.running) || (Number(a.isFinished) - Number(b.isFinished)) || (b.latestMtime - a.latestMtime) || a.id.localeCompare(b.id));
  const historicalJobs = jobs
    .filter((j) => j.running === 0 && j.isFinished && !j.isRecent)
    .sort((a, b) => b.latestMtime - a.latestMtime || a.id.localeCompare(b.id));

  const benchmarks = collectBenchmarks(outDir);
  const elov3Solo = benchmarks.find((b) => b.id === 'ml-c4-elov3-solo') ?? null;
  const elov3Coop = benchmarks.find((b) => b.id === 'ml-c4-elov3-coop') ?? null;

  return {
    generatedAt: new Date(now).toISOString(),
    root,
    daemon: {
      running,
      pid: running ? pidNum : null,
      cpu: statusJson?.load?.cpu ?? null,
      mem: statusJson?.load?.mem ?? null,
      target: statusJson?.target ?? null,
      runningCount: statusJson?.running?.length ?? 0,
      limits: statusJson?.limits ?? runtimeCfg ?? null,
      boostActive,
      boostCpu: boostActive ? Number(runtimeCfg.boostCpu) : null,
      boostMax: boostActive && Number(runtimeCfg.boostMax) > 0 ? Number(runtimeCfg.boostMax) : null,
      boostRemainingMs: boostActive ? boostUntilMs - now : 0,
    },
    activeJobs,
    historicalJobs,
    benchmarks,
    elov3: {
      ref: EVOBOT_ELOV3_REF,
      solo: elov3Solo,
      coop: elov3Coop,
    },
    archives: collectEvolutionArchives(outDir),
    log: parseRunLog(path.join(computeDir, 'run.log')),
    legacyRlbot: collectLegacyRlbot(outDir),
  };
}

function renderEvolutionSvg(archive) {
  const W = 540;
  const H = 150;
  const pad = { l: 38, r: 12, t: 14, b: 22 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const hist = archive.history;
  const maxEval = Math.max(1, ...hist.map((h) => h.evalId));
  const maxWr = Math.max(60, ...hist.map((h) => h.winrate));
  const xOf = (ev) => pad.l + ((ev - 1) / Math.max(1, maxEval - 1)) * iw;
  const yOf = (wr) => pad.t + ih - (Math.max(0, Math.min(maxWr, wr)) / maxWr) * ih;

  let bestSoFar = 0;
  const bestPts = [];
  const dots = [];
  for (const h of hist) {
    if (h.winrate > bestSoFar) bestSoFar = h.winrate;
    const x = xOf(h.evalId).toFixed(1);
    bestPts.push(`${x},${yOf(bestSoFar).toFixed(1)}`);
    dots.push(`<circle cx="${x}" cy="${yOf(h.winrate).toFixed(1)}" r="2.1" fill="#60a5fa" opacity="0.55" />`);
  }

  const gridLines = [0, 25, 50, 75].filter((v) => v <= maxWr).map((v) => {
    const y = yOf(v).toFixed(1);
    return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="#273244" stroke-dasharray="3,3" />
      <text x="${pad.l - 6}" y="${Number(y) + 3}" text-anchor="end" font-size="10" fill="#94a3b8">${v}%</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="150" role="img" aria-label="${esc(archive.id)} evolution winrate">
    ${gridLines}
    ${dots.join('')}
    <polyline fill="none" stroke="#34d399" stroke-width="2" points="${bestPts.join(' ')}" />
    <text x="${pad.l}" y="${H - 5}" font-size="10" fill="#94a3b8">eval 1</text>
    <text x="${W - pad.r}" y="${H - 5}" text-anchor="end" font-size="10" fill="#94a3b8">eval ${maxEval}</text>
  </svg>`;
}

/**
 * Render self-contained HTML for the unified compute & ML dashboard.
 * @param {ReturnType<typeof buildDashboardData>} data
 */
export function renderDashboardHtml(data) {
  const now = Date.now();
  const d = data.daemon;
  const statusPill = d.running
    ? `<span class="pill ok">RUNNING (pid ${d.pid})</span>`
    : '<span class="pill warn">STOPPED</span>';
  const boostText = d.boostActive
    ? `${d.boostCpu}% CPU / max ${d.boostMax ?? '?'} (${fmtDuration(d.boostRemainingMs)} left)`
    : 'Inactive';

  const jobRows = (list) => list.map((j) => {
    const pct = j.total ? Math.min(100, (100 * j.done) / j.total).toFixed(1) : '—';
    const progressLabel = j.total != null ? `${j.done} / ${j.total} (${pct}%)` : `${j.done} (unbounded)`;
    const stateBadge = j.running > 0
      ? `<span class="pill ok">${j.running} running</span>`
      : j.isFinished
        ? '<span class="pill muted">done</span>'
        : j.after.length
          ? `<span class="pill wait">waiting (${esc(j.after.join(', '))})</span>`
          : '<span class="pill warn">pending</span>';
    return `<tr>
      <td><code>${esc(j.id)}</code>${j.ref ? ` <span class="tag">${esc(j.ref)}</span>` : ''}</td>
      <td>${progressLabel}<div class="bar"><div class="bar-fill" style="width:${j.total ? Math.min(100, (100 * j.done) / j.total) : 0}%"></div></div></td>
      <td>${stateBadge}${j.timeouts ? ` <span class="pill warn">${j.timeouts} timeout</span>` : ''}${j.failed ? ` <span class="pill err">${j.failed} err</span>` : ''}</td>
      <td>${j.latestMtime ? fmtAge(now - j.latestMtime) : '—'}</td>
    </tr>`;
  }).join('');

  const elov3Html = (() => {
    const sRows = data.elov3.solo?.rows ?? [];
    const cRows = data.elov3.coop?.rows ?? [];
    if (!sRows.length && !cRows.length) return '<p class="muted">No frozen elov3 results yet.</p>';
    const rowHtml = (label, r, refPct) => {
      const delta = refPct != null ? r.rate - refPct : null;
      const dStr = delta == null ? '—' : `<span class="${delta >= 0 ? 'pos' : 'neg'}">${delta >= 0 ? '+' : ''}${delta.toFixed(1)} pp</span>`;
      return `<tr>
        <td>${esc(label)}</td>
        <td><strong>${r.rate.toFixed(1)}%</strong> ± ${r.sd.toFixed(1)}% (${r.wins}/${r.total})</td>
        <td>${refPct != null ? `${refPct.toFixed(1)}%` : '—'}</td>
        <td>${dStr}</td>
      </tr>`;
    };
    const items = [
      ...sRows.map((r) => rowHtml(`Solo ${r.arm}`, r, data.elov3.ref.solo[r.arm] ?? null)),
      ...cRows.map((r) => rowHtml(`Co-op 4 ${r.arm}`, r, data.elov3.ref.coop[r.arm] ?? null)),
    ].join('');
    return `<table>
      <thead><tr><th>Set</th><th>c4-evo-solo-best</th><th>evobot Ref (#239)</th><th>Delta</th></tr></thead>
      <tbody>${items}</tbody>
    </table>`;
  })();

  const benchHtml = data.benchmarks.map((b) => {
    const rows = b.rows.map((r) => {
      const delta = r.deltaVsEvobot == null
        ? '—'
        : `<span class="${r.deltaVsEvobot >= 0 ? 'pos' : 'neg'}">${r.deltaVsEvobot >= 0 ? '+' : ''}${r.deltaVsEvobot.toFixed(1)} pp</span>`;
      return `<tr>
        <td><code>${esc(r.arm)}</code></td>
        <td>${esc(r.config)}</td>
        <td><strong>${r.rate.toFixed(1)}%</strong> ± ${r.sd.toFixed(1)}% <span class="muted">(${r.wins}/${r.total})</span>
          <div class="bar"><div class="bar-fill" style="width:${Math.min(100, r.rate).toFixed(1)}%"></div></div>
        </td>
        <td>${delta}</td>
      </tr>`;
    }).join('');
    return `<div class="subcard">
      <div class="subhead"><strong>${esc(b.id)}</strong> <span class="muted">${b.latestMtime ? fmtAge(now - b.latestMtime) : ''}</span></div>
      <table><thead><tr><th>Arm</th><th>Config</th><th>Win Rate</th><th>vs evobot</th></tr></thead><tbody>${rows}</tbody></table>
    </div>`;
  }).join('');

  const archiveHtml = data.archives.map((a) => `
    <div class="subcard">
      <div class="subhead">
        <strong>${esc(a.id)}</strong>
        <span class="muted">evals ${a.totalEvals} · ${a.totalCpuHrs.toFixed(1)}/${a.maxCpuHrs || '?'} CPUh</span>
      </div>
      ${a.best ? `<div class="best-line">Best eval #${esc(a.best.evalId)}: <strong>${a.best.winrate.toFixed(1)}%</strong> win${a.best.hiddenRate != null ? ` · ${a.best.hiddenRate.toFixed(1)}% hidden` : ''} · fitness ${a.best.fitness.toFixed(2)}${a.best.avgPrepMs ? ` · ${a.best.avgPrepMs}ms prep` : ''}</div>` : ''}
      ${renderEvolutionSvg(a)}
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Stronghold Compute & ML Dashboard</title>
<style>
  :root { color-scheme: dark; --bg:#0b1120; --card:#111827; --sub:#0f172a; --bd:#1e293b; --tx:#e2e8f0; --mut:#94a3b8; --acc:#38bdf8; --ok:#34d399; --warn:#fbbf24; --err:#f87171; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--tx); padding: 20px; }
  .wrap { max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; align-items: center; background: var(--card); border: 1px solid var(--bd); border-radius: 10px; padding: 14px 18px; }
  h1 { margin: 0; font-size: 18px; }
  h2 { margin: 0 0 10px; font-size: 15px; color: var(--acc); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--bd); border-radius: 10px; padding: 14px 16px; }
  .subcard { background: var(--sub); border: 1px solid var(--bd); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
  .subhead { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
  .stat-k { font-size: 12px; color: var(--mut); }
  .stat-v { font-size: 20px; font-weight: 700; margin-top: 2px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1e293b; }
  .pill.ok { background: rgba(52,211,153,.16); color: var(--ok); }
  .pill.warn { background: rgba(251,191,36,.16); color: var(--warn); }
  .pill.err { background: rgba(248,113,113,.18); color: var(--err); }
  .pill.wait { background: rgba(56,189,248,.16); color: var(--acc); }
  .pill.muted { color: var(--mut); }
  .tag { font-size: 11px; color: var(--acc); background: rgba(56,189,248,.12); padding: 1px 6px; border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--bd); vertical-align: middle; }
  th { color: var(--mut); font-weight: 600; font-size: 12px; }
  .bar { height: 5px; background: #1e293b; border-radius: 4px; overflow: hidden; margin-top: 4px; }
  .bar-fill { height: 100%; background: linear-gradient(90deg, #38bdf8, #34d399); }
  .pos { color: var(--ok); font-weight: 600; }
  .neg { color: var(--err); font-weight: 600; }
  .muted { color: var(--mut); }
  .best-line { font-size: 13px; margin-bottom: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .controls { display: flex; gap: 10px; align-items: center; font-size: 13px; }
  select { background: var(--sub); color: var(--tx); border: 1px solid var(--bd); border-radius: 6px; padding: 4px 8px; }
  ul.feed { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow: auto; font-size: 12px; }
  ul.feed li { padding: 4px 0; border-bottom: 1px solid var(--bd); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Stronghold Compute & ML Dashboard</h1>
      <div class="muted">Updated ${esc(data.generatedAt)} · <code>${esc(data.root)}</code></div>
    </div>
    <div class="controls">
      ${statusPill}
      <label>Auto-refresh:
        <select id="refreshSel">
          <option value="0">Off</option>
          <option value="30000">30s</option>
          <option value="60000">60s</option>
        </select>
      </label>
    </div>
  </header>

  <section class="grid">
    <div class="card"><div class="stat-k">CPU / Memory</div><div class="stat-v">${d.cpu != null ? `${d.cpu}%` : '—'} / ${d.mem != null ? `${d.mem}%` : '—'}</div><div class="muted">Target ${d.target ?? '—'} · Running ${d.runningCount}</div></div>
    <div class="card"><div class="stat-k">Boost</div><div class="stat-v" style="font-size:16px">${esc(boostText)}</div><div class="muted"><code>node tools/compute.mjs config --boost-cpu 100 --boost-hours 12</code></div></div>
    <div class="card"><div class="stat-k">Active / Recent Jobs</div><div class="stat-v">${data.activeJobs.length}</div><div class="muted">${data.historicalJobs.length} older completed jobs</div></div>
    <div class="card"><div class="stat-k">Quick Commands</div><div style="margin-top:4px"><code>node tools/compute.mjs status</code><br><code>node tools/compute.mjs dashboard --serve</code></div></div>
  </section>

  <section class="card">
    <h2>Active & Recent Compute Jobs</h2>
    ${data.activeJobs.length ? `<table><thead><tr><th>Job</th><th>Progress</th><th>Status</th><th>Last Output</th></tr></thead><tbody>${jobRows(data.activeJobs)}</tbody></table>` : '<p class="muted">No active or recent jobs.</p>'}
    ${data.historicalJobs.length ? `<details style="margin-top:10px"><summary class="muted">Historical Completed Jobs (${data.historicalJobs.length})</summary><table style="margin-top:8px"><thead><tr><th>Job</th><th>Progress</th><th>Status</th><th>Last Output</th></tr></thead><tbody>${jobRows(data.historicalJobs)}</tbody></table></details>` : ''}
  </section>

  <section class="two">
    <div class="card">
      <h2>Frozen elov3 Benchmark (200 seeds/set, seed 417731)</h2>
      ${elov3Html}
      <p class="muted" style="margin:8px 0 0">evobot baseline (#239): total ${esc(data.elov3.ref.total)}</p>
    </div>
    <div class="card">
      <h2>Evolution Progress</h2>
      ${archiveHtml || '<p class="muted">No evolution archives found.</p>'}
    </div>
  </section>

  <section class="card">
    <h2>Held-Out Benchmarks</h2>
    ${benchHtml || '<p class="muted">No held-out benchmark outputs found.</p>'}
  </section>

  <section class="two">
    <div class="card">
      <h2>Recent Completions (${data.log.recentDone.length})</h2>
      <ul class="feed">${data.log.recentDone.map((e) => `<li><code>${esc(e.raw)}</code></li>`).join('') || '<li class="muted">None</li>'}</ul>
    </div>
    <div class="card">
      <h2>Recent Errors / Timeouts (${data.log.recentErrors.length})</h2>
      <ul class="feed">${data.log.recentErrors.map((e) => `<li><code class="neg">${esc(e)}</code></li>`).join('') || '<li class="muted">None</li>'}</ul>
    </div>
  </section>

  <details class="card">
    <summary class="muted">Archived Legacy RLBot (${data.legacyRlbot.records} records · ${data.legacyRlbot.models} models · ${data.legacyRlbot.trainJobs} train dirs)</summary>
    <p class="muted" style="margin-bottom:0">Legacy RLBot files are preserved in <code>compute/out/rlbot-*</code>.</p>
  </details>
</div>
<script>
  (function () {
    const sel = document.getElementById('refreshSel');
    const key = 'sp_compute_dash_refresh';
    const def = ${d.running ? '30000' : '0'};
    const saved = localStorage.getItem(key);
    sel.value = saved != null ? saved : String(def);
    let timer = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      const ms = Number(sel.value) || 0;
      if (ms > 0) timer = setTimeout(() => location.reload(), ms);
    };
    sel.addEventListener('change', () => { localStorage.setItem(key, sel.value); arm(); });
    arm();
  })();
</script>
</body>
</html>
`;
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Build and write `compute/dashboard.html` atomically, plus a redirect at `compute/out/rlbot-dashboard.html`.
 * @param {{ root?: string, outPath?: string, legacyRedirect?: boolean }} [opts]
 */
export function writeDashboard({ root = DEFAULT_ROOT, outPath = path.join(root, 'compute', 'dashboard.html'), legacyRedirect = true } = {}) {
  const data = buildDashboardData(root);
  const html = renderDashboardHtml(data);
  writeAtomic(outPath, html);
  if (legacyRedirect) {
    const oldPath = path.join(root, 'compute', 'out', 'rlbot-dashboard.html');
    const rel = path.relative(path.dirname(oldPath), outPath).replace(/\\/g, '/');
    const redirectHtml = `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${esc(rel)}"><title>Redirecting…</title><p>Moved to <a href="${esc(rel)}">${esc(rel)}</a></p>\n`;
    writeAtomic(oldPath, redirectHtml);
  }
  return { outPath, data };
}

function argVal(argv, flag, def = null) {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const out = path.resolve(argVal(argv, '--out', path.join(DEFAULT_ROOT, 'compute', 'dashboard.html')));
  if (argv.includes('--serve')) {
    const port = Number(argVal(argv, '--port', '3847')) || 3847;
    const server = http.createServer((req, res) => {
      if (req.url === '/api/data') {
        const body = JSON.stringify(buildDashboardData(DEFAULT_ROOT));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }
      const { data } = writeDashboard({ root: DEFAULT_ROOT, outPath: out });
      const body = renderDashboardHtml(data);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`compute dashboard: http://127.0.0.1:${port}/ (file: ${out})`);
    });
  } else {
    const { outPath } = writeDashboard({ root: DEFAULT_ROOT, outPath: out });
    console.log(`compute dashboard: file://${outPath}`);
  }
}
