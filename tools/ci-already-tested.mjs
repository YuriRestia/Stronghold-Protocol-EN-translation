#!/usr/bin/env node
// tools/ci-already-tested.mjs — (fork, 2026-12-13) job `tested` of .github/workflows/ci.yml, on a push to dev-0.2 only:
// was this exact code already tested by a green full CI run on `staging`?
//
// Every push to `staging` runs the full tier once, and a release merges staging into dev-0.2 (the same code plus the
// changelog fold commit). The dev-0.2 push then started the same full tier a second time. This looks at the newest
// green `ci.yml` push runs of `staging`; when the pushed commit's tree equals the tree of one of their commits, or
// differs from it only in changelog files (CHANGELOG_FILE), the full tier is skipped and the run links that staging run.
// Anything else (no green staging run, another file differs, an API or git error) answers "no": the full tier runs.
// One run too many beats an untested release.
//
// Outputs (GITHUB_OUTPUT): tested=yes|no, run_url=<the staging run that covered it>. It never exits non-zero: any
// failure is tested=no. Node built-ins only (the job runs without npm ci). Read-only: the API token needs actions:read,
// git fetches by commit id with the checkout's credentials. docs/CI.md "何时跑哪一档（fork）".

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The branch whose green push runs cover a dev-0.2 push. */
export const STAGING = 'staging';
/** The ci.yml job that sums up the full tier. */
export const FULL_CI_JOB = 'full CI';
/** How many green staging runs (distinct commits, newest first) are looked at. */
export const MAX_CANDIDATES = 10;
/** Caps: one API call or git command (ms), git output (bytes). */
const CALL_TIMEOUT_MS = 60_000;
const GIT_MAX_BUFFER = 1 << 20;

/**
 * A changelog file: what the release's fold commit (FORK-CHANGELOG.md, changes/) and the Fish Edition fold
 * (CHANGELOG.md, CHANGELOG.en.md) change. Files at the repository root only, apart from changes/**.
 * @param {string} f a path from `git diff --name-only`
 */
export const isChangelogFile = (f) => f === 'FORK-CHANGELOG.md' || /^CHANGELOG[^/]*\.md$/.test(f) || f.startsWith('changes/');

/** The files of a diff that are not changelog files. @param {string[]} files */
export const untestedFiles = (files) => files.filter((f) => f && !isChangelogFile(f));

/**
 * The green staging push runs worth comparing, from the Actions API's `workflow_runs`: event push, branch staging,
 * completed with conclusion success; newest first, one per commit, at most `max`.
 * @param {any[]} runs @param {number} [max]
 */
export function candidateRuns(runs, max = MAX_CANDIDATES) {
  const seen = new Set();
  return (runs || [])
    .filter((r) => r && r.event === 'push' && r.head_branch === STAGING && r.status === 'completed' && r.conclusion === 'success' && r.head_sha)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .filter((r) => (seen.has(r.head_sha) ? false : (seen.add(r.head_sha), true)))
    .slice(0, max);
}

/**
 * The decision. Each io function may throw: a failed run list is "no"; a failed diff or job list rules out that one
 * staging run only (another may still match).
 * @param {{
 *   listRuns: () => Promise<any[]>,
 *   diffNames: (stagingSha: string) => Promise<string[]> | string[],
 *   runJobs: (runId: number) => Promise<{ name: string, conclusion: string|null }[]>,
 *   max?: number,
 * }} io
 * @returns {Promise<{ tested: boolean, run: { id: number, url: string, sha: string } | null, why: string }>}
 */
export async function alreadyTested(io) {
  let runs;
  try { runs = await io.listRuns(); } catch (e) {
    return { tested: false, run: null, why: `could not list the staging runs (${msg(e)}): running the full tier` };
  }
  const candidates = candidateRuns(runs, io.max);
  if (!candidates.length) return { tested: false, run: null, why: 'no green full CI run on staging found: running the full tier' };
  const notes = [];
  for (const c of candidates) {
    const short = String(c.head_sha).slice(0, 12);
    let files;
    try { files = await io.diffNames(c.head_sha); } catch (e) { notes.push(`${short}: diff failed (${msg(e)})`); continue; }
    const other = untestedFiles(files);
    if (other.length) {
      notes.push(`${short}: ${other.length} other file${other.length === 1 ? '' : 's'} differ (${other.slice(0, 5).join(', ')}${other.length > 5 ? ', …' : ''})`);
      continue;
    }
    let jobs;
    try { jobs = await io.runJobs(c.id); } catch (e) { notes.push(`${short}: jobs could not be read (${msg(e)})`); continue; }
    const sum = (jobs || []).find((j) => j.name === FULL_CI_JOB);
    if (sum?.conclusion !== 'success') { notes.push(`${short}: its ${FULL_CI_JOB} job is ${sum ? sum.conclusion : 'missing'}`); continue; }
    const same = files.length ? `the same code apart from ${files.length} changelog file${files.length === 1 ? '' : 's'}` : 'the same tree';
    return { tested: true, run: { id: c.id, url: c.html_url, sha: c.head_sha }, why: `${same} as staging ${short}, whose full CI run passed: ${c.html_url}` };
  }
  return { tested: false, run: null, why: `no green staging run has this code: running the full tier. ${notes.join('; ')}` };
}

/** @param {unknown} e */
const msg = (e) => String(/** @type {any} */ (e)?.message || e).split('\n')[0].slice(0, 200);

/** @param {string[]} args @returns {string} */
function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', timeout: CALL_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args[0]} exit ${r.status}: ${String(r.stderr || '').trim().split('\n').pop()}`);
  return r.stdout;
}

/** The GitHub Actions run of this job, on the runner. */
async function main(env = process.env) {
  const repo = env.GITHUB_REPOSITORY;
  const head = env.GITHUB_SHA;
  const api = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  /** @param {string} path */
  const get = async (path) => {
    const res = await fetch(`${api}${path}`, {
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path.split('?')[0]}`);
    return res.json();
  };
  let result;
  if (!repo || !head) result = { tested: false, run: null, why: 'GITHUB_REPOSITORY / GITHUB_SHA not set: running the full tier' };
  else {
    try {
      result = await alreadyTested({
        listRuns: async () => (await get(`/repos/${repo}/actions/workflows/ci.yml/runs?branch=${STAGING}&event=push&status=success&per_page=30`)).workflow_runs || [],
        diffNames: (sha) => {
          git(['fetch', '--no-tags', '--quiet', '--depth=1', 'origin', sha]);
          return git(['diff', '--name-only', '--no-renames', sha, head]).split('\n').map((l) => l.trim()).filter(Boolean);
        },
        runJobs: async (id) => (await get(`/repos/${repo}/actions/runs/${id}/jobs?per_page=100`)).jobs || [],
      });
    } catch (e) { result = { tested: false, run: null, why: `unexpected error (${msg(e)}): running the full tier` }; }
  }
  console.log(result.tested ? `already tested: ${result.why}` : result.why);
  try {
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `tested=${result.tested ? 'yes' : 'no'}\nrun_url=${result.run?.url || ''}\n`);
    if (env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, result.tested
        ? `### Full tier skipped: already tested on staging\n\n${result.why}\n`
        : `### Full tier runs\n\n${result.why}\n`);
    }
  } catch (e) { console.log(`could not write the job outputs (${msg(e)}): the full tier runs`); }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = await main();
