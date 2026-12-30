// (Fish Edition) tools/compute.mjs: chunk seeds and argv templates, the next unfinished chunk, and the load rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  chunkSeed, chunkArgv, chunkInfo, chunkFile, countDone, nextChunk, totalChunks, ready, loopState,
  retarget, jobThrottled, loadJobs, resolveRuntimeLimits, jobSignature, isComputePid,
  formatHelp, isSoftLimit, timeoutLimitOf, softMultiple, jobWeight, pickWeightedJob,
} from '../tools/compute.mjs';

const job = { id: 'j', argv: ['b.mjs', '--seed', '{seed}', '--seeds', '{size}', '--json', '{out}'], seed: 100, size: 4, count: 3 };

test('chunk i starts at seed + i*size and fills the template', () => {
  assert.equal(chunkSeed(job, 2), 108);
  assert.deepEqual(chunkArgv(job, 1, 'o.tmp'), ['b.mjs', '--seed', '104', '--seeds', '4', '--json', 'o.tmp']);
});

test('nextChunk skips finished and running chunks, and ends at count', () => {
  const done = new Set(['100.json', '108.json']);
  const exists = (p) => [...done].some((d) => p.endsWith(`${'/j/'}${d}`) || p.endsWith(`\\j\\${d}`));
  assert.equal(nextChunk(job, new Set(), exists), 1);
  assert.equal(nextChunk(job, new Set(['j:1']), exists), -1);
  assert.equal(nextChunk({ ...job, count: null }, new Set(['j:1']), exists), 3);
});

test('load rule: up when both are under the limit, down when either is over, within 0..max', () => {
  const lim = { cpu: 80, mem: 80 };
  assert.equal(retarget(1, { cpu: 10, mem: 10 }, lim, 4), 2);
  assert.equal(retarget(4, { cpu: 10, mem: 10 }, lim, 4), 4);
  assert.equal(retarget(3, { cpu: 90, mem: 10 }, lim, 4), 2);
  assert.equal(retarget(0, { cpu: 10, mem: 95 }, lim, 4), 0);
});

const exists = (set) => (p) => [...set].some((d) => p.replace(/\\/g, '/').endsWith(d));

test('variants: arms of one seed run together, output per arm, count is seed chunks', () => {
  const j = { id: 'v', argv: ['b', '{seed}', '{variant}', '{k}'], seed: 5, size: 2, count: 2, variants: [{ name: 'A', args: ['--a'], vars: { k: 'ka' } }, { name: 'B', vars: { k: 'kb' } }] };
  assert.equal(totalChunks(j), 4);
  assert.deepEqual([0, 1, 2, 3].map((i) => chunkInfo(j, i).seed), [5, 5, 7, 7]);
  assert.deepEqual(chunkArgv(j, 0, 'o'), ['b', '5', 'A', 'ka', '--a']);
  assert.match(chunkInfo(j, 1).file.replace(/\\/g, '/'), /out\/v\/B\/5\.json$/);
});

test('sequential: one chunk at a time, in order, {prev} is the previous output', () => {
  const j = { id: 's', sequential: true, argv: ['{prev}'], seed: 1, size: 1, count: 3 };
  assert.equal(chunkInfo(j, 0).vars.prev, 'none');
  assert.equal(chunkInfo(j, 1).vars.prev, chunkInfo(j, 0).file);
  assert.equal(nextChunk(j, new Set(), exists(new Set(['/s/1.json']))), 1);
  assert.equal(nextChunk(j, new Set(['s:1']), exists(new Set(['/s/1.json']))), -1);
});

test('after: ready only when the listed jobs are finished', () => {
  const a = { id: 'a', argv: [], seed: 1, size: 1, count: 1 };
  const m = { id: 'm', after: ['a'], argv: [], seed: 1, size: 1, count: 1 };
  assert.equal(ready(m, [a, m], exists(new Set())), false);
  assert.equal(ready(m, [a, m], exists(new Set(['/a/1.json']))), true);
  assert.equal(ready(a, [a, m]), true);
});

test('capture jobs write .txt by default; shard index reaches the env placeholders', () => {
  const j = { id: 'c', capture: true, env: { SHARD: '{index}' }, argv: [], seed: 0, size: 1, count: 4 };
  assert.match(chunkInfo(j, 3).file, /3\.txt$/);
  assert.equal(chunkInfo(j, 3).vars.index, 3);
});

test('chunkInfo is O(1) without recursion and works at large chunk indices', () => {
  const j = { id: 'long', argv: ['{prev}'], seed: 1, size: 4, count: null };
  const info = chunkInfo(j, 20000);
  assert.equal(info.seed, 1 + 20000 * 4);
  assert.equal(info.vars.prev, chunkFile(j, 19999));
});

test('countDone counts out-of-order completed chunks for finite jobs', () => {
  const j = { id: 'p', argv: [], seed: 100, size: 4, count: 5 };
  assert.equal(countDone(j, exists(new Set(['/p/104.json', '/p/112.json', '/p/116.json']))), 3);
  assert.equal(countDone(j, exists(new Set())), 0);
});

test('loopState distinguishes done, runnable, and stuck (failing, blocked after, or circular after)', () => {
  const a = { id: 'a', argv: [], seed: 1, size: 1, count: 1 };
  const b = { id: 'b', after: ['a'], argv: [], seed: 1, size: 1, count: 1 };
  assert.equal(loopState([a, b], [a, b], exists(new Set())), 'runnable');
  assert.equal(loopState([a, b], [a, b], exists(new Set(['/a/1.json', '/b/1.json']))), 'done');

  const failing = { ...a, failed: 3 };
  assert.equal(loopState([failing], [failing], exists(new Set())), 'stuck', 'a failing job is stuck, not done');
  assert.equal(loopState([failing, b], [failing, b], exists(new Set())), 'stuck', 'a job waiting on a failing after-dep is stuck');

  const c1 = { id: 'c1', after: ['c2'], argv: [], seed: 1, size: 1, count: 1 };
  const c2 = { id: 'c2', after: ['c1'], argv: [], seed: 1, size: 1, count: 1 };
  assert.equal(loopState([c1, c2], [c1, c2], exists(new Set())), 'stuck', 'circular after dependencies are stuck');
});

test('jobThrottled enforces maxConcurrent, minIntervalMs, and maxCpuShare', () => {
  assert.equal(jobThrottled({ maxConcurrent: 2 }, { runningCount: 2 }), true);
  assert.equal(jobThrottled({ maxConcurrent: 2 }, { runningCount: 1 }), false);
  assert.equal(jobThrottled({ minIntervalMs: 5000 }, { now: 10000, lastLaunch: 8000 }), true);
  assert.equal(jobThrottled({ minIntervalMs: 5000 }, { now: 10000, lastLaunch: 4000 }), false);
  assert.equal(jobThrottled({ maxCpuShare: 0.15 }, { jobWallMs: 3000, totalWallMs: 10000, hasUnboundedOther: true }), true);
  assert.equal(jobThrottled({ maxCpuShare: 0.15 }, { jobWallMs: 1000, totalWallMs: 10000, hasUnboundedOther: true }), false);
  // If no other unbounded job exists, allow bounded job to use spare capacity
  assert.equal(jobThrottled({ maxCpuShare: 0.15 }, { jobWallMs: 3000, totalWallMs: 10000, hasUnboundedOther: false }), false);
});

test('loadJobs merges by id so later dirs can override/disable earlier jobs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-compute-'));
  try {
    const d1 = path.join(tmp, 'jobs');
    const d2 = path.join(tmp, 'local');
    fs.mkdirSync(d1); fs.mkdirSync(d2);
    fs.writeFileSync(path.join(d1, 'a.json'), JSON.stringify({ id: 'a', argv: ['x'], seed: 1, size: 1 }));
    fs.writeFileSync(path.join(d1, 'b.json'), JSON.stringify({ id: 'b', argv: ['x'], seed: 1, size: 1 }));
    fs.writeFileSync(path.join(d2, 'disable-a.json'), JSON.stringify({ id: 'a', disabled: true }));
    const loaded = loadJobs([d1, d2]);
    assert.deepEqual(loaded.map((j) => j.id), ['b']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resolveRuntimeLimits applies live overrides, boost expiry, and pause', () => {
  const now = 1_700_000_000_000;
  const base = { cpu: 80, mem: 80, max: 23, boostCpu: 0, boostUntil: 0 };
  assert.deepEqual(resolveRuntimeLimits(base, null, now), {
    cpu: 80, mem: 80, max: 23, paused: false, allowQuiet: false, boostActive: false, boostUntil: 0,
  });
  const activeBoost = resolveRuntimeLimits(base, {
    cpu: 70, mem: 75, max: 12, paused: true, boostCpu: 95, boostUntil: new Date(now + 60000).toISOString(),
  }, now);
  assert.deepEqual(activeBoost, {
    cpu: 95, mem: 75, max: 12, paused: true, allowQuiet: false, boostActive: true, boostUntil: now + 60000,
  });
  const expiredBoost = resolveRuntimeLimits(base, {
    cpu: 70, mem: 75, max: 12, boostCpu: 95, boostUntil: new Date(now - 1000).toISOString(),
  }, now);
  assert.deepEqual(expiredBoost, {
    cpu: 70, mem: 75, max: 12, paused: false, allowQuiet: false, boostActive: false, boostUntil: 0,
  });
  const clearedBoost = resolveRuntimeLimits({ ...base, boostCpu: 95, boostUntil: now + 60000 }, { boostCpu: 0 }, now);
  assert.equal(clearedBoost.boostActive, false);
  assert.equal(clearedBoost.cpu, 80);
});

test('jobSignature ignores transient failed count and detects config edits', () => {
  const a = { id: 'j', argv: ['x'], seed: 1, size: 1, count: 10, failed: 0 };
  const b = { id: 'j', argv: ['x'], seed: 1, size: 1, count: 10, failed: 3 };
  const c = { id: 'j', argv: ['x'], seed: 1, size: 1, count: 20, failed: 0 };
  assert.equal(jobSignature(a), jobSignature(b));
  assert.notEqual(jobSignature(a), jobSignature(c));
});

test('isComputePid validates killCheck and rejects reused non-compute PIDs on linux', () => {
  assert.equal(isComputePid(0), false);
  assert.equal(isComputePid(123, { killCheck: () => { throw new Error('ESRCH'); } }), false);
  assert.equal(isComputePid(123, {
    platform: 'linux',
    killCheck: () => {},
    readCmdline: () => '/usr/local/bin/node\x00tools/compute.mjs\x00--cpu\x0080\x00',
  }), true);
  assert.equal(isComputePid(123, {
    platform: 'linux',
    killCheck: () => {},
    readCmdline: () => '/usr/bin/sleep\x0060\x00',
  }), false);
});

test('formatHelp and -h / --help CLI exit 0 with usage', () => {
  const help = formatHelp();
  for (const needle of ['--help', '--allow-quiet', 'limit-is-soft', 'disable-after-n-timeouts', 'config']) {
    assert.ok(help.includes(needle), `help should mention ${needle}`);
  }
  const outShort = execFileSync(process.execPath, ['tools/compute.mjs', '-h'], { encoding: 'utf8' });
  const outLong = execFileSync(process.execPath, ['tools/compute.mjs', '--help'], { encoding: 'utf8' });
  assert.equal(outShort, outLong);
  assert.ok(outShort.includes('Usage: node tools/compute.mjs'));
});

test('limit-is-soft, 1/N^2 weighting, and after unblocking at original count', () => {
  const soft = { id: 's', argv: ['x'], seed: 100, size: 1, count: 2, 'limit-is-soft': true };
  const dep = { id: 'd', after: ['s'], argv: ['x'], seed: 1, size: 1, count: 1 };
  assert.equal(isSoftLimit(soft), true);
  assert.equal(softMultiple(soft, 0), 1);
  assert.equal(softMultiple(soft, 1), 1);
  assert.equal(softMultiple(soft, 2), 2);
  assert.equal(softMultiple(soft, 4), 3);
  assert.equal(jobWeight(soft, 0), 1);
  assert.equal(jobWeight(soft, 2), 0.25);
  assert.equal(jobWeight(soft, 4), 1 / 9);

  const done2 = exists(new Set(['/s/100.json', '/s/101.json']));
  assert.equal(ready(dep, [soft, dep], done2), true, 'after-dep unblocks once original count is done');
  assert.equal(nextChunk(soft, new Set(), done2, { allowSoft: false }), -1);
  assert.equal(nextChunk(soft, new Set(), done2, { allowSoft: true }), 2);

  assert.equal(loopState([soft], [soft], done2, { allowQuiet: false }), 'runnable');
  assert.equal(loopState([soft], [soft], done2, { allowQuiet: true }), 'done');
});

test('pickWeightedJob schedules 1 vs 0.25 at exact 4:1 ratio', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const credits = new Map();
  const counts = { a: 0, b: 0 };
  for (let i = 0; i < 10; i++) {
    const picked = pickWeightedJob([{ job: a, weight: 1 }, { job: b, weight: 0.25 }], credits);
    counts[picked.job.id]++;
  }
  assert.deepEqual(counts, { a: 8, b: 2 });
});

test('resolveRuntimeLimits allowQuiet and timeoutLimitOf parsing', () => {
  const res = resolveRuntimeLimits({ cpu: 80, mem: 80, max: 4, allowQuiet: false }, { 'allow-quiet': true });
  assert.equal(res.allowQuiet, true);
  assert.equal(timeoutLimitOf({ 'disable-after-n-timeouts': 3 }), 3);
  assert.equal(timeoutLimitOf({ disableAfterNTimeouts: 2 }), 2);
  assert.equal(timeoutLimitOf({}), null);
});

test('resolveRuntimeLimits boostMax overrides max while boostActive and reverts after expiry', () => {
  const now = 1_700_000_000_000;
  const base = { cpu: 80, mem: 80, max: 24, boostCpu: 0, boostMax: 0, boostUntil: 0 };
  const active = resolveRuntimeLimits(base, {
    boostCpu: 100, boostMax: 28, boostUntil: new Date(now + 60000).toISOString(),
  }, now);
  assert.equal(active.boostActive, true);
  assert.equal(active.cpu, 100);
  assert.equal(active.max, 28);
  const expired = resolveRuntimeLimits(base, {
    boostCpu: 100, boostMax: 28, boostUntil: new Date(now - 1000).toISOString(),
  }, now);
  assert.equal(expired.boostActive, false);
  assert.equal(expired.cpu, 80);
  assert.equal(expired.max, 24);
});

test('chunkInfo exposes vars.outDir and chunkArgv substitutes {outDir}', async () => {
  const { chunkInfo, chunkArgv } = await import('../tools/compute.mjs');
  const job = { id: 'sample', argv: ['tools/run.mjs', '--out-dir', '{outDir}', '--json', '{out}'], seed: 10, size: 2 };
  const info = chunkInfo(job, 0);
  assert.equal(typeof info.vars.outDir, 'string');
  assert.equal(info.vars.outDir.endsWith('/compute/out') || info.vars.outDir.endsWith('\\compute\\out'), true);
  const argv = chunkArgv(job, 0, '/tmp/out.json');
  assert.equal(argv[2], info.vars.outDir);
  assert.equal(argv[4], '/tmp/out.json');
});
