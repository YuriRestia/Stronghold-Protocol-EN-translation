#!/usr/bin/env node
// (Fish Edition) The one command that keeps a machine busy with research compute, with no AI involved (issue #50).
//
//   node tools/compute.mjs                run until Ctrl+C or `stop` (this terminal)
//   node tools/compute.mjs --detach       same, but survives the terminal closing (log: compute/run.log)
//   node tools/compute.mjs stop           ask a running one to stop after its running chunks (separate terminal)
//   node tools/compute.mjs status         what is running, what is done
//   node tools/compute.mjs dashboard      build compute/dashboard.html (--serve [--port 3847] for live HTTP)
//   node tools/compute.mjs help | -h      print CLI help and job JSON reference
//   node tools/compute.mjs config [...]   view or live-update runtime limits (--cpu, --mem, --max, --boost-cpu/--boost-hours, --allow-quiet/--no-allow-quiet, --pause/--resume, --clear) without restarting
//   node tools/compute.mjs --cpu 80 --mem 80 --max 8 [--allow-quiet]     limits (percent, percent, most chunks at once)
//
// The entry point never changes; the work does. A JOB is a JSON file in compute/jobs/ (committed) or compute/local/jobs/
// (this machine only, gitignored; an AI or a person can add files there):
//   { "id": "evobot-solo", "ref": "mini/0.3.4-5" (optional: branch or commit, default the current checkout),
//     "argv": ["tools/botbench.mjs", "--configs", "solo:ABYSS", "--bot", "evobot", "--seeds", "{size}", "--seed", "{seed}",
//              "--jobs", "1", "--json", "{out}", "--quiet"],
//     "seed": 900001, "size": 4, "count": 500 (optional: omit to go on forever), "disabled": false }
// Chunk i runs `node <argv>` with seed = seed + i*size and writes compute/out/<id>/<seed>.json. {out} is a temporary
// path that is renamed when the command succeeds, so a half-written file never counts. A chunk whose file exists is
// skipped: a restart (or a reboot) resumes where it stopped. A chunk that runs 10 minutes is killed.
// A `ref` job runs in its own sibling worktree (made here, so nobody has to know git worktrees).
//
// Other kinds of job (all optional fields of the same file; placeholders: {seed} {size} {out} {outDir} {id} {index} {n} {variant}
// {item} {prev}, and the keys of a variant's "vars"; child env also receives SP_COMPUTE_OUT=<coordinator compute/out>):
//   "variants": [{ "name": "A-none", "args": ["--scenario", "a.json"], "vars": {...} }, …]   arms. Every seed chunk runs
//        once per arm, the arms of one seed right after each other (paired seeds). Output compute/out/<id>/<name>/<seed>.json.
//        "count" is then seed chunks per arm.
//   "sequential": true     one chunk at a time, in order; {prev} is the previous chunk's output ("none" for the first).
//        For training that continues from a checkpoint.
//   "after": ["other-id"]  starts when those jobs are finished (they need a "count"): a merge or analysis step.
//   "exclusive": true      runs alone: the others are drained first and held back meanwhile (timing runs).
//   "items": { "dir": "path", "ext": ".json.gz" }   chunk i is the i-th file of the folder ({item}), in place of seeds.
//        Output compute/out/<id>/<file name>.json. Local files only; nothing is copied.
//   "capture": true        the command's stdout is the output (default "ext": "txt"); "keepOnFail": true stores it
//        with a last line `exit N` when the command fails, and the chunk counts as done (a test run's failures are results).
//   "env": { "SHARD": "{index}" }   environment variables of the command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeDashboard } from './compute-dashboard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'compute');
const JOB_DIRS = [path.join(DIR, 'jobs'), path.join(DIR, 'local', 'jobs')];
const OUT = path.join(DIR, 'out');
const PID = path.join(DIR, 'run.pid');
const STOP = path.join(DIR, 'STOP');
const RUNTIME_CFG = path.join(DIR, 'local', 'runtime.json');
const STATUS_FILE = path.join(DIR, 'status.json');
const HARD_CAP_MS = 10 * 60 * 1000;
const TICK_MS = 5000;

/** Resolve effective runtime limits from startup defaults plus optional live `compute/local/runtime.json` overrides. */
export function resolveRuntimeLimits(base, cfg = null, now = Date.now()) {
  const pct = (v, fb) => (Number.isFinite(Number(v)) && Number(v) >= 1 && Number(v) <= 100 ? Number(v) : fb);
  const maxInt = (v, fb) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fb);
  const cpuBase = pct(cfg?.cpu, pct(base?.cpu, 80));
  const mem = pct(cfg?.mem, pct(base?.mem, 80));
  const maxBase = maxInt(cfg?.max, maxInt(base?.max, 1));
  const paused = Boolean(cfg?.paused);
  const allowQuiet = cfg?.allowQuiet !== undefined
    ? Boolean(cfg.allowQuiet)
    : cfg?.['allow-quiet'] !== undefined
      ? Boolean(cfg['allow-quiet'])
      : Boolean(base?.allowQuiet);

  let boostCpu = Number(base?.boostCpu) || 0;
  let boostMax = maxInt(base?.boostMax, 0);
  let boostUntil = Number(base?.boostUntil) || 0;
  if (cfg && (cfg.boostCpu !== undefined || cfg.boostMax !== undefined || cfg.boostUntil !== undefined)) {
    if (Number(cfg.boostCpu) === 0 || Number(cfg.boostUntil) === 0 || cfg.boostUntil === null) {
      boostCpu = 0;
      boostMax = 0;
      boostUntil = 0;
    } else {
      if (Number.isFinite(Number(cfg.boostCpu)) && Number(cfg.boostCpu) >= 1 && Number(cfg.boostCpu) <= 100) {
        boostCpu = Number(cfg.boostCpu);
      }
      if (Number.isInteger(Number(cfg.boostMax)) && Number(cfg.boostMax) >= 1) {
        boostMax = Number(cfg.boostMax);
      }
      if (cfg.boostUntil != null) {
        const parsed = typeof cfg.boostUntil === 'number' ? cfg.boostUntil : Date.parse(String(cfg.boostUntil));
        if (Number.isFinite(parsed)) boostUntil = parsed;
      }
    }
  }
  const boostActive = boostCpu > 0 && boostUntil > now;
  return {
    cpu: boostActive ? boostCpu : cpuBase,
    mem,
    max: boostActive && boostMax >= 1 ? boostMax : maxBase,
    paused,
    allowQuiet,
    boostActive,
    boostUntil: boostActive ? boostUntil : 0,
  };
}

/** Stable signature for a job definition (excluding transient counters) to detect on-disk edits. */
export function jobSignature(job) {
  return JSON.stringify({ ...job, failed: undefined, disabledByTimeouts: undefined });
}

export const isSoftLimit = (job) => Boolean((job?.['limit-is-soft'] ?? job?.limitIsSoft) && !job?.items && job?.count != null && job.count > 0);
export function timeoutLimitOf(job) {
  const n = Number(job?.['disable-after-n-timeouts'] ?? job?.disableAfterNTimeouts);
  return Number.isInteger(n) && n > 0 ? n : null;
}
export function softMultiple(job, chunkIndex) {
  if (!isSoftLimit(job)) return 1;
  const base = totalChunks(job);
  return base > 0 ? Math.floor(Math.max(0, chunkIndex) / base) + 1 : 1;
}
export function jobWeight(job, chunkIndex) {
  const n = softMultiple(job, chunkIndex);
  return 1 / (n * n);
}
/** Smooth Weighted Round-Robin picker over `{ job, weight }` candidates. */
export function pickWeightedJob(candidates, credits = new Map()) {
  if (!candidates.length) return null;
  let totalWeight = 0;
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const c of candidates) {
    const w = c.weight > 0 ? c.weight : 1;
    totalWeight += w;
    const next = (credits.get(c.job.id) || 0) + w;
    credits.set(c.job.id, next);
    if (next > bestScore) {
      bestScore = next;
      best = c;
    }
  }
  credits.set(best.job.id, bestScore - totalWeight);
  return best;
}

export function formatHelp() {
  return [
    'Usage: node tools/compute.mjs [command] [options]',
    '',
    'Commands:',
    '  (default)             Run unfinished compute jobs in resumable chunks',
    '  status                Show running state, active runtime config, and job progress',
    '  dashboard [options]   Build compute/dashboard.html (--serve [--port 3847] for live HTTP)',
    '  stop                  Request graceful stop after running chunks finish',
    '  config [options]      View or live-update compute/local/runtime.json (reloaded every 5s)',
    '  help, -h, --help      Show this help message and exit',
    '',
    'Run options:',
    '  --detach              Run in background (logs to compute/run.log)',
    '  --cpu N               CPU utilization limit % (default 80)',
    '  --mem N               Memory utilization limit % (default 80)',
    '  --max N               Max concurrent chunks (default cpus - 1)',
    '  --boost-cpu N         Temporary CPU limit % for --boost-hours H',
    '  --boost-max N         Temporary max concurrent chunks during boost',
    '  --boost-hours H       Duration in hours for --boost-cpu',
    '  --allow-quiet         Allow idling/exiting when all finite chunks finish (do not extend limit-is-soft jobs)',
    '',
    'Config options (live reload without restart):',
    '  --cpu N               Override CPU limit % (1-100)',
    '  --mem N               Override memory limit % (1-100)',
    '  --max N               Override max concurrent chunks',
    '  --boost-cpu N         Set temporary CPU boost % (0 or --clear-boost to clear)',
    '  --boost-max N         Set temporary max concurrent chunks during boost',
    '  --boost-hours H       Set boost duration in hours from now',
    '  --allow-quiet         Enable allow-quiet mode live',
    '  --no-allow-quiet      Disable allow-quiet mode live (resume limit-is-soft expansion)',
    '  --pause / --resume    Pause or resume launching new chunks',
    '  --clear               Delete compute/local/runtime.json and revert to startup limits',
    '',
    'Key job JSON fields (compute/jobs/*.json, compute/local/jobs/*.json):',
    '  id, ref, argv, seed, size, count, sequential, after, variants, items, exclusive, disabled,',
    '  maxConcurrent, minIntervalMs, maxCpuShare, limit-is-soft, disable-after-n-timeouts',
    '  Placeholders: {seed} {size} {out} {outDir} {id} {index} {n} {variant} {item} {prev} (env: SP_COMPUTE_OUT)',
  ].join('\n');
}

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const nVariants = (job) => job.variants?.length || 1;
const itemList = (job) => {
  if (!job.items) return null;
  if (!job._items) {
    const dir = path.resolve(ROOT, job.items.dir);
    const ext = job.items.ext ?? '';
    job._items = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).sort().map((f) => path.join(dir, f)) : [];
  }
  return job._items;
};
/** Number of chunks, or null when the job goes on forever. */
export const totalChunks = (job) => (job.items ? itemList(job).length * nVariants(job) : job.count == null ? null : job.count * nVariants(job));

/** Output file path of chunk i (O(1), non-recursive). */
export function chunkFile(job, i) {
  const si = Math.floor(i / nVariants(job));
  const variant = job.variants?.[i % nVariants(job)];
  const item = job.items ? itemList(job)[si] : null;
  const seed = job.items ? null : job.seed + si * job.size;
  const name = item ? path.basename(item) : String(seed);
  const ext = job.ext ?? (job.capture ? 'txt' : 'json');
  return path.join(OUT, job.id, ...(variant ? [variant.name] : []), `${name}.${ext}`);
}
/** Everything about chunk i: its seed or item, arm, output path and the placeholder values. */
export function chunkInfo(job, i) {
  const si = Math.floor(i / nVariants(job));
  const variant = job.variants?.[i % nVariants(job)];
  const item = job.items ? itemList(job)[si] : null;
  const seed = job.items ? null : job.seed + si * job.size;
  const file = chunkFile(job, i);
  const prev = i > 0 ? chunkFile(job, i - 1) : 'none';
  const vars = { seed, size: job.size, id: job.id, index: i, n: i + 1, variant: variant?.name ?? '', item: item ?? '', prev, outDir: OUT, ...variant?.vars };
  return { seed, item, variant, file, vars };
}
/** The argv of one chunk. */
export function chunkArgv(job, i, out) {
  const { vars, variant } = chunkInfo(job, i);
  return [...job.argv, ...(variant?.args ?? [])].map((a) => fill(a, { ...vars, out }));
}
export const chunkSeed = (job, i) => chunkInfo(job, i).seed;

/** First chunk with no output file yet (running or not), or -1 when the job is finished. */
export function firstMissing(job, exists = fs.existsSync) {
  const total = totalChunks(job);
  for (let i = 0; total == null || i < total; i++) if (!exists(chunkFile(job, i))) return i;
  return -1;
}
export const isDone = (job, exists) => firstMissing(job, exists) === -1;
/** How many chunks of `job` already have output files (handles out-of-order completion). */
export function countDone(job, exists = fs.existsSync, { includeSoft = false } = {}) {
  const total = totalChunks(job);
  if (total != null && !(includeSoft && isSoftLimit(job))) {
    let done = 0;
    for (let i = 0; i < total; i++) if (exists(chunkFile(job, i))) done++;
    return done;
  }
  if (exists === fs.existsSync) {
    const ext = `.${job.ext ?? (job.capture ? 'txt' : 'json')}`;
    const dirs = job.variants ? job.variants.map((v) => path.join(OUT, job.id, v.name)) : [path.join(OUT, job.id)];
    let done = 0;
    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) {
        if (!f.endsWith(ext)) continue;
        const n = Number(f.slice(0, -ext.length));
        if (Number.isInteger(n) && n >= job.seed && (n - job.seed) % job.size === 0) done++;
      }
    }
    return done;
  }
  let done = 0;
  while (exists(chunkFile(job, done))) done++;
  return done;
}
/** The chunk to start next, or -1 when there is none now (a sequential job waits for its running chunk). */
export function nextChunk(job, running = new Set(), exists = fs.existsSync, { allowSoft = false } = {}) {
  const total = allowSoft && isSoftLimit(job) ? null : totalChunks(job);
  if (job.sequential) {
    for (let i = 0; total == null || i < total; i++) {
      if (!exists(chunkFile(job, i))) return running.has(`${job.id}:${i}`) ? -1 : i;
    }
    return -1;
  }
  for (let i = 0; total == null || i < total; i++) if (!exists(chunkFile(job, i)) && !running.has(`${job.id}:${i}`)) return i;
  return -1;
}
/** A job is ready when everything it waits for is finished. */
export const ready = (job, all, exists) => (job.after ?? []).every((id) => { const o = all.find((j) => j.id === id); return o && isDone(o, exists); });
/** Whether `job` is throttled by `maxConcurrent`, `minIntervalMs`, or `maxCpuShare`. */
export function jobThrottled(job, { runningCount = 0, now = Date.now(), lastLaunch = 0, jobWallMs = 0, totalWallMs = 0, hasUnboundedOther = false } = {}) {
  if (job.maxConcurrent != null && runningCount >= job.maxConcurrent) return true;
  if (job.minIntervalMs != null && lastLaunch > 0 && now - lastLaunch < job.minIntervalMs) return true;
  if (job.maxCpuShare != null && hasUnboundedOther && totalWallMs > 1000 && (jobWallMs / totalWallMs) > job.maxCpuShare) return true;
  return false;
}

/** Whether the run loop is finished ('done'), has at least one ready job ('runnable'), or cannot make progress ('stuck'). */
export function loopState(jobs, all, exists = fs.existsSync, { allowQuiet = false } = {}) {
  const hasWork = (j) => !isDone(j, exists) || (!allowQuiet && isSoftLimit(j));
  if (!jobs.some(hasWork)) return 'done';
  if (jobs.some((j) => !j.disabled && !j.disabledByTimeouts && (j.failed || 0) < 3 && hasWork(j) && ready(j, all, exists))) return 'runnable';
  return 'stuck';
}

export function loadJobs(dirs = JOB_DIRS) {
  const byId = new Map();
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort()) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
        if (j.id == null) { console.error(`compute: skipping ${f}: needs id`); continue; }
        const prev = byId.get(j.id);
        const merged = prev ? { ...prev, ...j, file: f } : { threads: 1, size: 1, ...j, file: f };
        byId.set(j.id, merged);
      } catch (e) { console.error(`compute: skipping ${f}: ${e.message}`); }
    }
  }
  const jobs = [];
  for (const j of byId.values()) {
    if (j.disabled) continue;
    const seeded = Number.isInteger(j.seed) && j.size > 0;
    if (!Array.isArray(j.argv) || !(seeded || j.items?.dir)) {
      console.error(`compute: skipping ${j.file}: needs argv, and either an integer seed and a size, or items.dir`);
      continue;
    }
    jobs.push(j);
  }
  for (const j of jobs) for (const id of j.after ?? []) {
    const o = jobs.find((x) => x.id === id);
    if (!o || totalChunks(o) == null) { console.error(`compute: job ${j.id}: "after" ${id} is missing or has no count, job dropped`); j.disabled = true; }
  }
  return jobs.filter((j) => !j.disabled);
}

// --- load sampling: CPU from os.cpus() deltas, memory from os.freemem() (both work on Windows and Linux) ---
const cpuTimes = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
let lastCpu = cpuTimes();
export function sampleLoad() {
  const now = cpuTimes();
  const total = now.total - lastCpu.total, idle = now.idle - lastCpu.idle;
  lastCpu = now;
  return { cpu: total > 0 ? 100 * (1 - idle / total) : 0, mem: 100 * (1 - os.freemem() / os.totalmem()) };
}
/** Target number of parallel chunks: one more when both loads are under the limit, one less when either is over. */
export const retarget = (target, load, lim, max) => (load.cpu > lim.cpu || load.mem > lim.mem ? Math.max(0, target - 1) : Math.min(max, target + 1));

// --- worktrees for jobs with a ref ---
const git = (args, cwd = ROOT) => spawnSync('git', args, { cwd, encoding: 'utf8' });
function checkoutFor(job) {
  if (!job.ref) return ROOT;
  let r = git(['rev-parse', '--verify', '--quiet', `${job.ref}^{commit}`]);
  if (r.status !== 0) {
    git(['fetch', '--quiet', '--all']);
    const remotes = (git(['remote']).stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const cand of [job.ref, ...remotes.map((rem) => `${rem}/${job.ref}`)]) {
      r = git(['rev-parse', '--verify', '--quiet', `${cand}^{commit}`]);
      if (r.status === 0) break;
    }
  }
  if (r.status !== 0) return null;
  const sha = r.stdout.trim().slice(0, 9);
  const dir = path.join(path.dirname(ROOT), `${path.basename(ROOT)}-compute-${sha}`);
  if (!fs.existsSync(dir)) {
    if (git(['worktree', 'add', '--detach', dir, sha]).status !== 0) return null;
    try { fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction'); } catch { /* the job may not need it */ }
    const vendor = path.join(ROOT, 'public', 'vendor');
    if (fs.existsSync(vendor)) try { fs.symlinkSync(vendor, path.join(dir, 'public', 'vendor'), 'junction'); } catch { /* optional */ }
  }
  const wtOut = path.join(dir, 'compute', 'out');
  if (!fs.existsSync(wtOut)) {
    try {
      fs.mkdirSync(OUT, { recursive: true });
      fs.mkdirSync(path.dirname(wtOut), { recursive: true });
      fs.symlinkSync(OUT, wtOut, 'junction');
    } catch { /* optional */ }
  }
  return dir;
}

/** Check whether `pid` is an active `compute.mjs` process (guarded against PID reuse on Linux). */
export function isComputePid(pid, { platform = process.platform, killCheck = (p) => process.kill(p, 0), readCmdline = (p) => fs.readFileSync(`/proc/${p}/cmdline`, 'utf8') } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { killCheck(pid); } catch { return false; }
  if (platform === 'linux') {
    try {
      const cmd = String(readCmdline(pid) || '').replace(/\0/g, ' ');
      return cmd.includes('compute.mjs');
    } catch {
      return false;
    }
  }
  return true;
}

const alive = (pid) => isComputePid(pid);
const readPid = () => { try { return Number(fs.readFileSync(PID, 'utf8')); } catch { return 0; } };

let lastCfgErr = '';
function loadRuntimeConfig() {
  if (!fs.existsSync(RUNTIME_CFG)) { lastCfgErr = ''; return null; }
  try {
    const parsed = JSON.parse(fs.readFileSync(RUNTIME_CFG, 'utf8'));
    lastCfgErr = '';
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    if (e.message !== lastCfgErr) {
      lastCfgErr = e.message;
      console.error(`compute: ignoring invalid ${RUNTIME_CFG}: ${e.message}`);
    }
    return null;
  }
}

function readStatusFile() {
  if (!fs.existsSync(STATUS_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { return null; }
}

function writeStatusFile(data) {
  try {
    fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true });
    const tmp = `${STATUS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data)}\n`);
    fs.renameSync(tmp, STATUS_FILE);
  } catch { /* best-effort */ }
}

function firstErrorLine(jobId) {
  try {
    const p = path.join(OUT, jobId, '.last-error.log');
    if (!fs.existsSync(p)) return '';
    return fs.readFileSync(p, 'utf8').split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 120) || '';
  } catch { return ''; }
}

function status() {
  const jobs = loadJobs();
  const pid = readPid();
  const isRunning = !!(pid && alive(pid));
  console.log(isRunning ? `compute: running (pid ${pid})` : 'compute: not running');
  const cfg = loadRuntimeConfig();
  if (cfg) console.log(`  runtime config (${RUNTIME_CFG}): ${JSON.stringify(cfg)}`);
  const live = isRunning ? readStatusFile() : null;
  if (live && live.limits) {
    const l = live.limits;
    const loadStr = live.load ? ` cpu=${live.load.cpu?.toFixed?.(1) ?? '?'}% mem=${live.load.mem?.toFixed?.(1) ?? '?'}%` : '';
    const boostStr = l.boostActive ? ` boostUntil=${new Date(l.boostUntil).toISOString()}` : '';
    console.log(`  active: limits(cpu=${l.cpu}% mem=${l.mem}% max=${l.max}${boostStr}) target=${live.target} running=${live.running?.length ?? 0}${loadStr}`);
  }
  const runningByJob = new Map();
  if (live && Array.isArray(live.running)) {
    for (const r of live.running) runningByJob.set(r.jobId, (runningByJob.get(r.jobId) || 0) + 1);
  }
  for (const j of jobs) {
    const total = totalChunks(j);
    const soft = isSoftLimit(j);
    const done = countDone(j, fs.existsSync, { includeSoft: soft });
    const totalStr = total != null ? ` of ${total}${soft ? '*' : ''}` : '';
    const unmet = (j.after ?? []).filter((id) => { const o = jobs.find((x) => x.id === id); return !o || !isDone(o, fs.existsSync); });
    const waitStr = unmet.length ? ` (waiting on ${unmet.join(', ')})` : '';
    const rc = runningByJob.get(j.id) || 0;
    const runStr = rc > 0 ? ` [running: ${rc}]` : '';
    const jst = live?.jobs?.[j.id];
    let errStr = '';
    if (jst?.disabledByTimeouts) errStr = ' [TIMEOUT-DISABLED]';
    else if ((jst?.failed || 0) >= 3) errStr = ` [FAILED x${jst.failed}: ${jst.lastError || 'unknown'}]`;
    else if ((jst?.failed || 0) > 0) errStr = ` [retrying x${jst.failed}: ${jst.lastError || 'unknown'}]`;
    else if (!isDone(j, fs.existsSync)) {
      const le = firstErrorLine(j.id);
      if (le) errStr = ` [last-error: ${le}]`;
    }
    console.log(`  ${j.id}: ${done}${totalStr} chunks done${soft ? ' (soft limit)' : ''}${j.ref ? ` (ref ${j.ref})` : ''}${j.after ? ` (after ${j.after.join(', ')})` : ''}${waitStr}${runStr}${errStr}`);
  }
  if (!jobs.length) console.log('  no jobs (compute/jobs/*.json, compute/local/jobs/*.json)');
}

async function run(opts) {
  const all = loadJobs();
  const initialAllowSoft = !(opts.allowQuiet || loadRuntimeConfig()?.allowQuiet || loadRuntimeConfig()?.['allow-quiet']);
  const jobs = all.filter((j) => !isDone(j) || (initialAllowSoft && isSoftLimit(j)));
  if (!jobs.length) {
    console.error('\n!!!!!!!! compute: NOTHING TO DO: no job in compute/jobs/ or compute/local/jobs/ has an unfinished chunk. Exiting. !!!!!!!!\n');
    process.exit(2);
  }
  if (readPid() && alive(readPid())) { console.error(`compute: already running (pid ${readPid()}). \`node tools/compute.mjs stop\` ends it.`); process.exit(1); }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(PID, String(process.pid));
  fs.rmSync(STOP, { force: true });
  let stopping = false;
  const stopNow = () => { stopping = true; };
  process.on('SIGINT', stopNow); process.on('SIGTERM', stopNow);

  const running = new Map(); // key -> { child, started, job }
  const jobStats = new Map(); // id -> { failed, timeouts, disabledByTimeouts, lastLaunch, wallMs, sig }
  const weightCredits = new Map();
  const statsFor = (id) => {
    let s = jobStats.get(id);
    if (!s) { s = { failed: 0, timeouts: 0, disabledByTimeouts: false, lastLaunch: 0, wallMs: 0, sig: '' }; jobStats.set(id, s); }
    return s;
  };
  const boostCpu = opts.boostCpu > 0 ? opts.boostCpu : 0;
  const boostMax = opts.boostMax > 0 ? opts.boostMax : 0;
  const boostHours = opts.boostHours > 0 ? opts.boostHours : 0;
  const baseOpts = {
    cpu: opts.cpu,
    mem: opts.mem,
    max: opts.max,
    allowQuiet: Boolean(opts.allowQuiet),
    boostCpu,
    boostMax,
    boostUntil: boostCpu && boostHours ? Date.now() + boostHours * 3600 * 1000 : 0,
  };
  let eff = resolveRuntimeLimits(baseOpts, loadRuntimeConfig(), Date.now());
  const lim = { cpu: eff.cpu, mem: eff.mem };
  let effMax = eff.max;
  let lastEffSig = `${eff.cpu}:${eff.mem}:${eff.max}:${eff.paused}:${eff.allowQuiet}:${eff.boostActive}`;
  let target = 1, drain = null;
  let lastDashMs = 0;
  const refreshDashboard = (force = false) => {
    const now = Date.now();
    if (!force && now - lastDashMs < 15_000) return;
    lastDashMs = now;
    try { writeDashboard({ root: ROOT }); } catch { /* dashboard failure must never stop compute */ }
  };
  console.log(`compute: ${jobs.length} job(s), limits cpu ${lim.cpu}% mem ${lim.mem}%, at most ${effMax} at once${eff.allowQuiet ? ' [allow-quiet]' : ''}. Ctrl+C or \`node tools/compute.mjs stop\` ends it.`);
  refreshDashboard(true);
  if (eff.boostActive) {
    console.log(`compute: cpu boost active: ${eff.cpu}% (until ${new Date(eff.boostUntil).toISOString()}), then reverting to ${opts.cpu}%.`);
  }

  const launch = (job, { allowSoft = false } = {}) => {
    const i = nextChunk(job, new Set(running.keys()), fs.existsSync, { allowSoft });
    if (i === -1) return false;
    const cwd = checkoutFor(job);
    if (!cwd) { console.error(`compute: job ${job.id}: ref ${job.ref} not found, job dropped`); job.disabled = true; return false; }
    const info = chunkInfo(job, i);
    fs.mkdirSync(path.dirname(info.file), { recursive: true });
    const tmp = `${info.file}.tmp`;
    const key = `${job.id}:${i}`;
    const fd = job.capture ? fs.openSync(tmp, 'w') : null;
    const env = { ...process.env, SP_COMPUTE_OUT: OUT };
    for (const [k, v] of Object.entries(job.env ?? {})) env[k] = fill(v, info.vars);
    const child = spawn(process.execPath, chunkArgv(job, i, tmp), { cwd, env, stdio: ['ignore', fd ?? 'ignore', 'pipe'], windowsHide: true });
    let errBuf = '';
    child.stderr?.on('data', (d) => { if (errBuf.length < 4096) errBuf += d.toString(); });
    const st = statsFor(job.id);
    const started = Date.now();
    st.lastLaunch = started;
    const rec = { child, started, job };
    running.set(key, rec);
    let timedOut = false;
    const capMs = job.timeoutMs > 0
      ? Math.min(30 * 60 * 1000, Number(job.timeoutMs))
      : job.timeoutMin > 0
        ? Math.min(30, Number(job.timeoutMin)) * 60 * 1000
        : HARD_CAP_MS;
    const timer = setTimeout(() => { timedOut = true; console.error(`compute: ${key} hit the ${Math.round(capMs / 60000)} minute cap, killed`); child.kill(); }, capMs);
    let settled = false;
    const finish = (code, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); running.delete(key);
      if (fd != null) try { fs.closeSync(fd); } catch { /* already closed */ }
      const ms = Math.max(0, Date.now() - rec.started);
      st.wallMs += ms;
      const secs = Math.round(ms / 1000);
      if (!err && code === 0 && fs.existsSync(tmp)) {
        try {
          fs.renameSync(tmp, info.file); job.failed = 0; st.failed = 0; st.lastError = '';
          console.log(`compute: ${key} done in ${secs}s`);
        } catch (renErr) {
          if (renErr?.code === 'ENOENT' && fs.existsSync(info.file)) {
            job.failed = 0; st.failed = 0; st.lastError = '';
            console.log(`compute: ${key} done in ${secs}s (output already present)`);
          } else {
            fs.rmSync(tmp, { force: true });
            st.failed += 1; job.failed = st.failed; st.lastError = renErr.message;
            console.error(`compute: ${key} rename failed (${renErr.message}), ${st.failed} in a row`);
          }
        }
      } else if (!err && job.capture && job.keepOnFail && code != null && fs.existsSync(tmp)) {
        try {
          fs.appendFileSync(tmp, `\nexit ${code}\n`); fs.renameSync(tmp, info.file); job.failed = 0; st.failed = 0; st.lastError = '';
          console.log(`compute: ${key} finished with exit ${code} (kept) in ${secs}s`);
        } catch (renErr) {
          if (renErr?.code === 'ENOENT' && fs.existsSync(info.file)) {
            job.failed = 0; st.failed = 0; st.lastError = '';
            console.log(`compute: ${key} finished with exit ${code} (kept, output already present) in ${secs}s`);
          } else {
            fs.rmSync(tmp, { force: true });
            st.failed += 1; job.failed = st.failed; st.lastError = renErr.message;
            console.error(`compute: ${key} rename failed (${renErr.message}), ${st.failed} in a row`);
          }
        }
      } else {
        fs.rmSync(tmp, { force: true });
        st.failed += 1;
        job.failed = st.failed;
        if (timedOut) {
          st.timeouts += 1;
          const tLim = timeoutLimitOf(job);
          if (tLim != null && st.timeouts >= tLim && !st.disabledByTimeouts) {
            st.disabledByTimeouts = true;
            job.disabledByTimeouts = true;
            console.error(`compute: ${job.id} hit ${st.timeouts} timeout(s) (limit ${tLim}), auto-disabled until config changes`);
          }
        }
        if (errBuf) {
          try { fs.writeFileSync(path.join(OUT, job.id, '.last-error.log'), errBuf); } catch { /* best-effort */ }
        }
        const firstLine = errBuf.split(/\r?\n/).find((l) => l.trim()) || '';
        st.lastError = firstLine ? firstLine.slice(0, 120) : (err ? err.message : `exit ${code}`);
        console.error(`compute: ${key} failed (${err ? err.message : `exit ${code}`}), ${st.failed} in a row${firstLine ? `: ${firstLine.slice(0, 120)}` : ''}`);
      }
    };
    child.on('error', (err) => finish(null, err));
    child.on('exit', (code) => finish(code, null));
    return true;
  };

  while (true) {
    if (fs.existsSync(STOP)) stopping = true;
    if (!stopping) {
      // Live-reload job definitions and runtime limits so edits apply within 5s without restarting.
      const freshAll = loadJobs();
      for (const j of freshAll) {
        const st = statsFor(j.id);
        const sig = jobSignature(j);
        if (st.sig && st.sig !== sig) {
          if (st.failed > 0 || st.disabledByTimeouts) {
            console.log(`compute: ${j.id} edited on disk, resetting failure/timeout counters (failed=${st.failed}, timeouts=${st.timeouts})`);
          }
          st.failed = 0;
          st.timeouts = 0;
          st.disabledByTimeouts = false;
        }
        st.sig = sig;
        j.failed = st.failed;
        j.disabledByTimeouts = st.disabledByTimeouts;
      }
      eff = resolveRuntimeLimits(baseOpts, loadRuntimeConfig(), Date.now());
      lim.cpu = eff.cpu;
      lim.mem = eff.mem;
      effMax = eff.max;
      const allowSoft = !eff.allowQuiet;
      const freshJobs = freshAll.filter((j) => !isDone(j) || (allowSoft && isSoftLimit(j)));
      const effSig = `${eff.cpu}:${eff.mem}:${eff.max}:${eff.paused}:${eff.allowQuiet}:${eff.boostActive}`;
      if (effSig !== lastEffSig) {
        lastEffSig = effSig;
        console.log(`compute: runtime config -> cpu ${eff.cpu}% mem ${eff.mem}% max ${effMax}${eff.allowQuiet ? ' [allow-quiet]' : ''}${eff.paused ? ' [PAUSED]' : ''}${eff.boostActive ? ` [BOOST until ${new Date(eff.boostUntil).toISOString()}]` : ''}`);
      }
      const loadNow = sampleLoad();
      target = retarget(target, loadNow, lim, effMax);
      if (drain && (drain.disabled || drain.disabledByTimeouts || (drain.failed || 0) >= 3 || (isDone(drain) && !(allowSoft && isSoftLimit(drain))))) drain = null;
      const runKeys = () => new Set(running.keys());
      const state = loopState(freshJobs, freshAll, fs.existsSync, { allowQuiet: eff.allowQuiet });
      if (state === 'done' && !running.size) { console.log('compute: every job is finished.'); break; }
      if (state === 'stuck' && !running.size && !drain) {
        console.error('\n!!!!!!!! compute: no runnable job left (failing, disabled, or blocked on "after"), exiting !!!!!!!!\n');
        process.exitCode = 2;
        break;
      }
      const live = freshJobs.filter((j) => !j.disabled && !j.disabledByTimeouts && (j.failed || 0) < 3 && ready(j, freshAll));
      const openAll = eff.paused ? [] : live.filter((j) => nextChunk(j, runKeys(), fs.existsSync, { allowSoft }) !== -1);
      const now = Date.now();
      let totalWallMs = 0;
      for (const s of jobStats.values()) totalWallMs += s.wallMs;
      for (const r of running.values()) totalWallMs += Math.max(0, now - r.started);
      const hasUnboundedOther = openAll.some((j) => j.maxCpuShare == null);
      const isOpenJob = (j) => {
        const runningCount = [...running.values()].filter((r) => r.job.id === j.id).length;
        const st = statsFor(j.id);
        return !jobThrottled(j, { runningCount, now: Date.now(), lastLaunch: st.lastLaunch, jobWallMs: st.wallMs, totalWallMs, hasUnboundedOther });
      };
      const exclusiveOn = [...running.values()].some((r) => r.job.exclusive);
      if (drain) { if (!running.size) { launch(drain, { allowSoft }); drain = null; } }
      else if (!exclusiveOn) {
        let guard = Math.max(1, target - running.size);
        while (running.size < target && guard-- > 0) {
          const candidates = openAll.filter(isOpenJob).map((j) => {
            const idx = nextChunk(j, runKeys(), fs.existsSync, { allowSoft });
            return { job: j, idx, weight: idx === -1 ? 0 : jobWeight(j, idx) };
          }).filter((c) => c.idx !== -1);
          if (!candidates.length) break;
          const picked = pickWeightedJob(candidates, weightCredits);
          const j = picked.job;
          if (j.exclusive && running.size) { drain = j; break; }
          launch(j, { allowSoft });
          if (j.exclusive) break;
        }
      }
      writeStatusFile({
        pid: process.pid,
        updatedAt: new Date().toISOString(),
        limits: eff,
        target,
        load: loadNow,
        running: [...running.entries()].map(([key, r]) => ({ key, jobId: r.job.id, started: r.started })),
        jobs: Object.fromEntries(freshAll.map((j) => {
          const st = statsFor(j.id);
          return [j.id, { failed: st.failed, timeouts: st.timeouts, disabledByTimeouts: st.disabledByTimeouts, lastError: st.lastError || '' }];
        })),
      });
      refreshDashboard(false);
      if (!running.size && !drain && loopState(freshJobs, freshAll, fs.existsSync, { allowQuiet: eff.allowQuiet }) === 'stuck') {
        console.error('\n!!!!!!!! compute: no runnable job left (failing, disabled, or blocked on "after"), exiting !!!!!!!!\n');
        process.exitCode = 2;
        break;
      }
    } else if (!running.size) break;
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
  fs.rmSync(PID, { force: true }); fs.rmSync(STOP, { force: true }); fs.rmSync(STATUS_FILE, { force: true });
  refreshDashboard(true);
  console.log('compute: stopped.');
}

function handleConfig(a) {
  const val = (k) => { const i = a.indexOf(k); return i >= 0 && a[i + 1] != null ? Number(a[i + 1]) : null; };
  const clear = a.includes('--clear');
  if (clear) {
    fs.rmSync(RUNTIME_CFG, { force: true });
    console.log('compute: cleared runtime config overrides (reverted to startup limits within 5s).');
    return;
  }
  const cpu = val('--cpu');
  const mem = val('--mem');
  const max = val('--max');
  const boostCpu = val('--boost-cpu');
  const boostMax = val('--boost-max');
  const boostHours = val('--boost-hours');
  const pause = a.includes('--pause');
  const resume = a.includes('--resume');
  const allowQuiet = a.includes('--allow-quiet');
  const noAllowQuiet = a.includes('--no-allow-quiet');
  const clearBoost = a.includes('--clear-boost');
  const hasChange = [cpu, mem, max, boostCpu, boostMax, boostHours].some((v) => v != null) || pause || resume || allowQuiet || noAllowQuiet || clearBoost;
  if (!hasChange) {
    const cur = loadRuntimeConfig();
    console.log(cur ? `compute: runtime config (${RUNTIME_CFG}): ${JSON.stringify(cur)}` : 'compute: runtime config: defaults (no compute/local/runtime.json)');
    return;
  }
  const cur = loadRuntimeConfig() || {};
  const next = { ...cur };
  if (cpu != null && Number.isFinite(cpu)) next.cpu = cpu;
  if (mem != null && Number.isFinite(mem)) next.mem = mem;
  if (max != null && Number.isInteger(max)) next.max = max;
  if (pause) next.paused = true;
  if (resume) next.paused = false;
  if (allowQuiet) next.allowQuiet = true;
  if (noAllowQuiet) next.allowQuiet = false;
  if (clearBoost) { delete next.boostCpu; delete next.boostMax; delete next.boostUntil; }
  else {
    if (boostCpu != null && Number.isFinite(boostCpu)) next.boostCpu = boostCpu;
    if (boostMax != null && Number.isInteger(boostMax) && boostMax >= 1) next.boostMax = boostMax;
    if (boostHours != null && Number.isFinite(boostHours) && boostHours > 0) {
      next.boostUntil = new Date(Date.now() + boostHours * 3600 * 1000).toISOString();
    }
  }
  fs.mkdirSync(path.dirname(RUNTIME_CFG), { recursive: true });
  const tmp = `${RUNTIME_CFG}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, RUNTIME_CFG);
  console.log(`compute: updated ${RUNTIME_CFG} (takes effect within 5s): ${JSON.stringify(next)}`);
}

function main() {
  const a = process.argv.slice(2);
  const val = (k, d) => { const i = a.indexOf(k); return i >= 0 ? Number(a[i + 1]) : d; };
  if (a[0] === 'help' || a.includes('-h') || a.includes('--help')) {
    console.log(formatHelp());
    return;
  }
  if (a[0] === 'status') return status();
  if (a[0] === 'dashboard') {
    const dashScript = fileURLToPath(new URL('./compute-dashboard.mjs', import.meta.url));
    const res = spawnSync(process.execPath, [dashScript, ...a.slice(1)], { stdio: 'inherit' });
    process.exitCode = res.status ?? 0;
    return;
  }
  if (a[0] === 'config') return handleConfig(a.slice(1));
  if (a[0] === 'stop') {
    const pid = readPid();
    if (!pid || !alive(pid)) { console.log('compute: not running'); return; }
    fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STOP, '');
    console.log(`compute: stop requested; pid ${pid} ends after its running chunks (at most about 10 minutes).`); return;
  }
  if (a.includes('--detach')) {
    fs.mkdirSync(DIR, { recursive: true });
    const log = fs.openSync(path.join(DIR, 'run.log'), 'a');
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...a.filter((x) => x !== '--detach')], { detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.unref();
    console.log(`compute: started in the background (pid ${child.pid}), log compute/run.log. \`node tools/compute.mjs stop\` ends it.`); return;
  }
  run({
    cpu: val('--cpu', 80),
    mem: val('--mem', 80),
    max: val('--max', Math.max(1, os.cpus().length - 1)),
    boostCpu: val('--boost-cpu', 0),
    boostMax: val('--boost-max', 0),
    boostHours: val('--boost-hours', 0),
    allowQuiet: a.includes('--allow-quiet'),
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
