#!/usr/bin/env node
// (Fish Edition) The one command that keeps a machine busy with research compute, with no AI involved (issue #50).
//
//   node tools/compute.mjs                run until Ctrl+C or `stop` (this terminal)
//   node tools/compute.mjs --detach       same, but survives the terminal closing (log: compute/run.log)
//   node tools/compute.mjs stop           ask a running one to stop after its running chunks (separate terminal)
//   node tools/compute.mjs status         what is running, what is done
//   node tools/compute.mjs --cpu 80 --mem 80 --max 8     limits (percent, percent, most chunks at once)
//
// The entry point never changes; the work does. A JOB is a JSON file in compute/jobs/ (committed) or compute/local/jobs/
// (this machine only, gitignored; an AI or a person can add files there):
//   { "id": "evobot-solo", "ref": "mini/0.3.4-5" (optional: branch or commit, default the current checkout),
//     "argv": ["tools/botbench.mjs", "--configs", "solo:ABYSS", "--bot", "evobot", "--seeds", "{size}", "--seed", "{seed}",
//              "--jobs", "1", "--json", "{out}", "--quiet"],
//     "seed": 900001, "size": 4, "count": 500 (optional: omit to go on forever), "threads": 1, "disabled": false }
// Chunk i runs `node <argv>` with seed = seed + i*size and writes compute/out/<id>/<seed>.json. {out} is a temporary
// path that is renamed when the command succeeds, so a half-written file never counts. A chunk whose file exists is
// skipped: a restart (or a reboot) resumes where it stopped. A chunk that runs 10 minutes is killed.
// A `ref` job runs in its own sibling worktree (made here, so nobody has to know git worktrees).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'compute');
const JOB_DIRS = [path.join(DIR, 'jobs'), path.join(DIR, 'local', 'jobs')];
const OUT = path.join(DIR, 'out');
const PID = path.join(DIR, 'run.pid');
const STOP = path.join(DIR, 'STOP');
const HARD_CAP_MS = 10 * 60 * 1000;
const TICK_MS = 5000;

/** The chunk list of a job as seed starts, lazily: chunk i. */
export const chunkSeed = (job, i) => job.seed + i * job.size;
const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
/** The argv of one chunk (a template with {seed}, {size}, {out}, {id}). */
export const chunkArgv = (job, i, out) => job.argv.map((a) => fill(a, { seed: chunkSeed(job, i), size: job.size, out, id: job.id }));
const outFile = (job, i) => path.join(OUT, job.id, `${chunkSeed(job, i)}.json`);

/** First chunk index at or after `from` that has no file yet and is not running, or -1 when the job is finished. */
export function nextChunk(job, running = new Set(), exists = fs.existsSync) {
  for (let i = 0; job.count == null || i < job.count; i++) {
    if (!exists(outFile(job, i)) && !running.has(`${job.id}:${i}`)) return i;
    if (job.count == null && i > 1e7) return -1;
  }
  return -1;
}

export function loadJobs() {
  const jobs = [];
  for (const d of JOB_DIRS) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort()) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
        if (j.disabled || j.id == null || !Array.isArray(j.argv) || !Number.isInteger(j.seed) || !(j.size > 0)) {
          if (!j.disabled) console.error(`compute: skipping ${f}: needs id, argv, an integer seed and a size`);
          continue;
        }
        jobs.push({ threads: 1, ...j, file: f });
      } catch (e) { console.error(`compute: skipping ${f}: ${e.message}`); }
    }
  }
  return jobs;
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
  if (r.status !== 0) { git(['fetch', '--quiet', '--all']); r = git(['rev-parse', '--verify', '--quiet', `origin/${job.ref}^{commit}`]); }
  if (r.status !== 0) return null;
  const sha = r.stdout.trim().slice(0, 9);
  const dir = path.join(path.dirname(ROOT), `${path.basename(ROOT)}-compute-${sha}`);
  if (!fs.existsSync(dir)) {
    if (git(['worktree', 'add', '--detach', dir, sha]).status !== 0) return null;
    try { fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction'); } catch { /* the job may not need it */ }
  }
  return dir;
}

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
const readPid = () => { try { return Number(fs.readFileSync(PID, 'utf8')); } catch { return 0; } };

function status() {
  const jobs = loadJobs();
  const pid = readPid();
  console.log(pid && alive(pid) ? `compute: running (pid ${pid})` : 'compute: not running');
  for (const j of jobs) {
    const dir = path.join(OUT, j.id);
    const done = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).length : 0;
    console.log(`  ${j.id}: ${done}${j.count != null ? ` of ${j.count}` : ''} chunks done${j.ref ? ` (ref ${j.ref})` : ''}`);
  }
  if (!jobs.length) console.log('  no jobs (compute/jobs/*.json, compute/local/jobs/*.json)');
}

async function run(opts) {
  const jobs = loadJobs().filter((j) => nextChunk(j) !== -1);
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

  const running = new Map(); // key -> { child, started }
  const lim = { cpu: opts.cpu, mem: opts.mem };
  let target = 1, rr = 0;
  console.log(`compute: ${jobs.length} job(s), limits cpu ${lim.cpu}% mem ${lim.mem}%, at most ${opts.max} at once. Ctrl+C or \`node tools/compute.mjs stop\` ends it.`);

  const launch = (job) => {
    const i = nextChunk(job, new Set(running.keys()));
    if (i === -1) return false;
    const cwd = checkoutFor(job);
    if (!cwd) { console.error(`compute: job ${job.id}: ref ${job.ref} not found, job dropped`); job.disabled = true; return false; }
    const dir = path.join(OUT, job.id);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${outFile(job, i)}.tmp`;
    const key = `${job.id}:${i}`;
    const child = spawn(process.execPath, chunkArgv(job, i, tmp), { cwd, stdio: 'ignore', windowsHide: true });
    const rec = { child, started: Date.now(), job };
    running.set(key, rec);
    const timer = setTimeout(() => { console.error(`compute: ${key} hit the 10 minute cap, killed`); child.kill(); }, HARD_CAP_MS);
    child.on('exit', (code) => {
      clearTimeout(timer); running.delete(key);
      if (code === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, outFile(job, i)); console.log(`compute: ${key} done in ${Math.round((Date.now() - rec.started) / 1000)}s`); }
      else { fs.rmSync(tmp, { force: true }); job.failed = (job.failed || 0) + 1; console.error(`compute: ${key} failed (exit ${code}), ${job.failed} in a row for this job`); }
      if (code === 0) job.failed = 0;
    });
    return true;
  };

  while (true) {
    if (fs.existsSync(STOP)) stopping = true;
    if (!stopping) {
      target = retarget(target, sampleLoad(), lim, opts.max);
      const live = jobs.filter((j) => !j.disabled && (j.failed || 0) < 3 && nextChunk(j, new Set(running.keys())) !== -1);
      if (!live.length && !running.size) { console.log('compute: every job is finished.'); break; }
      let guard = live.length;
      while (live.length && running.size < target && guard-- > 0) { launch(live[rr++ % live.length]); }
      if (!live.length && !running.size) break;
      if (jobs.every((j) => j.disabled || (j.failed || 0) >= 3) && !running.size) { console.error('\n!!!!!!!! compute: every job is failing, exiting !!!!!!!!\n'); break; }
    } else if (!running.size) break;
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
  fs.rmSync(PID, { force: true }); fs.rmSync(STOP, { force: true });
  console.log('compute: stopped.');
}

function main() {
  const a = process.argv.slice(2);
  const val = (k, d) => { const i = a.indexOf(k); return i >= 0 ? Number(a[i + 1]) : d; };
  if (a[0] === 'status') return status();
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
  run({ cpu: val('--cpu', 80), mem: val('--mem', 80), max: val('--max', Math.max(1, os.cpus().length - 1)) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
