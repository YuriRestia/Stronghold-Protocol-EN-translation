#!/usr/bin/env node
// scripts/release.mjs — (fork) the PC side of a release in one command, run by the operator in the project folder on
// dev-0.2. It ends with the new generation PREPARED on every server; switching players over stays a separate command.
//
//   node scripts/release.mjs                 the release (asks before anything unusual)
//   node scripts/release.mjs --dry-run       every read-only step against the real servers, then the plan: nothing is
//                                            committed, pushed, uploaded or prepared
//   node scripts/release.mjs --skip-ci       ship without looking at GitHub's checks (the code is untested as far as it knows)
//   node scripts/release.mjs --forget-sudo   delete the remembered sudo password(s) (scripts/release-sudo.mjs)
//   node scripts/release.mjs --english-only h1,p3   ship those update news lines in English in every language for now
//                                            (the lines a release stopped on for missing translations; step 1)
//   options: --hosts spa,usspa:no-art (default; SP_DEPLOY_HOSTS) · --ci-timeout <minutes> (default 45)
//
// Steps, in order; the first failure stops the release with what to do, and each step prints what it changed:
//   0. checks: on dev-0.2, no uncommitted change to tracked files, nothing on GitHub's dev-0.2 that this PC lacks; and
//      (fork, 2026-12-12) the full CI run of the staging commit this release contains (every staging push runs the full
//      tier, docs/CI.md): red or missing stops here, before the changelog and the news, unless --skip-ci
//   1. the changelog fragments folded into FORK-CHANGELOG.md (tools/changelog.mjs --write), shown and committed; and
//      the lobby's live update news in every language, drafted from their News blocks (scripts/release-news.mjs):
//      edited in Notepad, checked, saved in logs/; a line left without translations stops it (kept for the rerun),
//      unless --english-only names it. It goes live only with the news command printed at the end, after you activate. Nothing to fold: goes on.
//   2. dev-0.2 pushed to origin (only dev-0.2: the script pushes nothing else)
//   3. GitHub's checks (CI), read with `gh`. A release that is a staging commit's code with only the changelog fold on
//      top: that commit's full run decides; green goes on at once (the run the dev-0.2 push starts is not waited for),
//      running waits up to --ci-timeout, red or missing stops (only --skip-ci goes past it). A release with other
//      changes (merged into dev-0.2 another way): the checks on the pushed commit, waiting up to --ci-timeout; not
//      green stops, unless you answer y to "ship anyway?" or passed --skip-ci.
//   4. the art on the art server (the first host without :no-art; the US serves no art), file by file against its
//      own list (scripts/release-art.mjs): uploads only what it lacks, has at another size, or has at the same size
//      with other content (the art hashes: both sides' .cache/asset-hashes.json where current, else hashed), the 4
//      shared lists only when their content differs, re-checks and repeats (at most 3 rounds), then the gate: every
//      file of the release's data/assets.json on the server and public/ under 60,000 files. The clip bounds are
//      rebuilt on the PC only when stale and uploaded only when they differ. Replaced lists are backed up first in
//      /root/release-backups/<time>/ on the server. Sizes are printed before each upload; over 1 GB asks first. Last,
//      the art no version on the server needs any more (not the new one, the running one, or a kept one) is listed
//      and, on a typed y, moved to /root/release-backups/<time>-unused/ (public/assets/local only reported).
//   5. scripts/deploy-regions.mjs prepare on every server: prints the generation id, the private test URLs and the
//      activate command. Never activates.
//
// A server whose sudo asks for a password (the US one): typed once in a hidden prompt, stored encrypted for your Windows
// user only (DPAPI) or in your Mac's Keychain (Linux: not stored, each run asks), fed to `sudo -S` over ssh's stdin. Never on a command line, in the repo or a log.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { parseHosts, formatHosts, shQuote, statusCommand, prepare } from './deploy-regions.mjs';
import {
  SHARED_LISTS, CLIP_BOUNDS, ASK_ABOVE_BYTES, MAX_PACK_BYTES,
  parseFileStats, hashRecords, trustedHash, sameSizeFiles, prunePlan, parseVersions, SAFE_PATH, HASH_RE, MAX_PRUNE_SHARE,
  neededArt, artPlan, differingLists, parseSha256, artGate, macJunk, mb,
} from './release-art.mjs';
import { MAX_MANIFEST_FILES } from '../shared/resources.js';
import * as sudoStore from './release-sudo.mjs';
import { sudoLine, sudoRunners } from './ssh-sudo.mjs';
import { fragmentFiles } from '../tools/changelog.mjs';
import { bumpNews } from './release-news.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const BRANCH = 'dev-0.2';
export const DEFAULT_HOSTS = 'spa,usspa:no-art';
const APP = '/opt/stronghold/app';
const ART_ROUNDS = 3;
const CI_POLL_MS = 30_000;
/** A pushed commit whose CI run has not appeared after this long has none (e.g. Actions off for the fork). */
const CI_APPEAR_MS = 5 * 60_000;
const CAPTURE_MAX = 64 * 1024 * 1024;

// ---- pure parts (test/release.test.js) ------------------------------------------------------------------------

/**
 * The tar that packs the file list on its stdin to its stdout. A Mac's tar would also pack each file's Mac-only data, as
 * `._name` files beside the real ones: COPYFILE_DISABLE and --no-xattrs turn that off.
 * @param {string} [platform] @param {Record<string, string | undefined>} [env]
 */
export function tarCall(platform = process.platform, env = process.env) {
  const list = ['-cf', '-', '-T', '-'];
  if (platform === 'win32') return { cmd: join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), args: list, env };
  if (platform === 'darwin') return { cmd: 'tar', args: ['--no-xattrs', ...list], env: { ...env, COPYFILE_DISABLE: '1' } };
  return { cmd: 'tar', args: list, env };
}

/** The command line → options, or { error }. @param {string[]} argv @param {Record<string, string | undefined>} [env] */
export function parseReleaseArgs(argv, env = process.env) {
  const known = new Set(['--dry-run', '--skip-ci', '--forget-sudo', '--hosts', '--ci-timeout', '--root', '--english-only', '--help', '-h']);
  const o = { dryRun: false, skipCi: false, forgetSudo: false, help: false, ciTimeoutMin: 45, root: join(HERE, '..'), hosts: [], englishOnly: [] };
  let hostsRaw = env.SP_DEPLOY_HOSTS || DEFAULT_HOSTS;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!known.has(a)) return { error: `unknown option ${a}` };
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--skip-ci') o.skipCi = true;
    else if (a === '--forget-sudo') o.forgetSudo = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
      if (a === '--hosts') hostsRaw = v;
      else if (a === '--root') o.root = v;
      else if (a === '--english-only') {
        const labels = v.split(',').map((s) => s.trim()).filter(Boolean);
        if (!labels.length || labels.some((l) => !/^[hp][1-9]\d?$/.test(l))) return { error: '--english-only needs news lines like h1,p3 (h = highlight, p = point)' };
        o.englishOnly = [...new Set([...o.englishOnly, ...labels])];
      } else {
        const n = Number(v);
        if (!(n > 0 && n <= 180)) return { error: '--ci-timeout needs minutes, 1 to 180' };
        o.ciTimeoutMin = n;
      }
    }
  }
  o.hosts = parseHosts(hostsRaw);
  if (!o.hosts.length) return { error: 'no servers: --hosts spa,usspa:no-art' };
  if (o.hosts.some((h) => !/^[A-Za-z0-9._@-]+$/.test(h.host))) return { error: `not an ssh host name: ${formatHosts(o.hosts)}` };
  return o;
}

/** `git@github.com:o/r.git` / `https://github.com/o/r` → `o/r`, or null. @param {string} url */
export function githubRepo(url) {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

const OK_CONCLUSIONS = new Set(['success', 'skipped', 'neutral']);

/**
 * GitHub's checks on one commit, from `gh run list --json headSha,status,conclusion,workflowName,event,url,createdAt`:
 * the newest push run of each workflow on `sha`. none: no run yet; running: one still going; red: one did not pass;
 * green: every one passed.
 * @param {any[]} runs @param {string} sha
 * @returns {{ state: 'none'|'running'|'red'|'green', runs: any[], failed: string[] }}
 */
export function ciDecision(runs, sha) {
  const newest = new Map();
  for (const r of runs || []) {
    if (r?.headSha !== sha || r.event !== 'push') continue;
    const was = newest.get(r.workflowName);
    if (!was || String(r.createdAt) > String(was.createdAt)) newest.set(r.workflowName, r);
  }
  const mine = [...newest.values()].sort((a, b) => String(a.workflowName).localeCompare(String(b.workflowName)));
  if (!mine.length) return { state: 'none', runs: [], failed: [] };
  if (mine.some((r) => r.status !== 'completed')) return { state: 'running', runs: mine, failed: [] };
  const failed = mine.filter((r) => !OK_CONCLUSIONS.has(r.conclusion)).map((r) => `${r.workflowName} (${r.conclusion})`);
  return { state: failed.length ? 'red' : 'green', runs: mine, failed };
}

/**
 * Ship after the CI step? green ships; --skip-ci ships without looking; anything else ships only on a typed "y".
 * @param {'none'|'running'|'red'|'green'|'timeout'|'skipped'} state @param {{ skipCi?: boolean, override?: boolean }} o
 */
export function ciShips(state, { skipCi = false, override = false } = {}) {
  if (skipCi || state === 'green') return true;
  return override === true;
}

// (fork, 2026-12-12) Every push to `staging` runs the full CI tier (.github/workflows/ci.yml, docs/CI.md). A release
// whose code is exactly a staging commit's checks THAT run (step 0, again in step 3) instead of waiting for the run its
// own dev-0.2 push starts: green ships at once, running waits, red or missing stops.

/** The branch whose push runs the full tier a release checks. */
export const STAGING = 'staging';
/** The ci.yml job that sums up the full tier (`full CI`): green only when every job of the tier passed. */
export const FULL_CI_JOB = 'full CI';

/**
 * The files a release brings that staging's commit does not have, the release's own changelog fold aside (step 1
 * commits FORK-CHANGELOG.md and changes/ only). Empty: the release is that commit's tested code.
 * @param {string[]} files `git diff --name-only <staging commit> <release commit>`
 */
export function untestedFiles(files) {
  return (files || []).filter((f) => f && f !== 'FORK-CHANGELOG.md' && !f.startsWith('changes/'));
}

/**
 * The full-tier ci.yml run of one commit, from `gh run list --workflow ci.yml --commit <sha> --json
 * databaseId,headSha,headBranch,event,status,conclusion,url,createdAt`: the newest push run of staging or dev-0.2, or
 * one run by hand (all three run the full tier; a feature/** push or a pull request into another branch runs the quick one).
 * @param {any[]} runs @param {string} sha @returns {any|null}
 */
export function fullTierRun(runs, sha) {
  const full = (r) => r?.headSha === sha && (r.event === 'workflow_dispatch' || (r.event === 'push' && (r.headBranch === STAGING || r.headBranch === BRANCH)));
  return (runs || []).filter(full).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
}

/**
 * That run's state from its jobs (`gh run view <id> --json jobs`). green: finished and its `full CI` job passed; red:
 * finished otherwise, with the jobs that did not pass (a skipped job is fine: the other tier's); running; none: no run.
 * @param {any|null} run @param {{ name: string, status: string, conclusion: string }[]} [jobs]
 * @returns {{ state: 'none'|'running'|'red'|'green', failed: string[] }}
 */
export function fullTierState(run, jobs = []) {
  if (!run) return { state: 'none', failed: [] };
  if (run.status !== 'completed') return { state: 'running', failed: [] };
  // ci.yml's concurrency: a newer push to the same branch cancels the running one (every job then reads "cancelled")
  if (run.conclusion === 'cancelled') return { state: 'red', failed: ['the run was cancelled (a newer push to the branch stops a running one): re-run it on GitHub, or release the newer commit'] };
  const failed = jobs.filter((j) => j.status === 'completed' && !OK_CONCLUSIONS.has(j.conclusion)).map((j) => `${j.name} (${j.conclusion})`);
  const sum = jobs.find((j) => j.name === FULL_CI_JOB);
  if (sum?.conclusion === 'success' && !failed.length) return { state: 'green', failed: [] };
  return { state: 'red', failed: failed.length ? failed : [`${FULL_CI_JOB} (${sum ? sum.conclusion || sum.status : `no ${FULL_CI_JOB} job: the run was cancelled or is not a full-tier run`})`] };
}

/**
 * Read the full-tier CI of one commit with `gh` (read-only). Also used by the staging server's deploy (stronghold-en-
 * private tools/staging.mjs), which only prints it. Never throws: a gh problem is `{ state: 'unknown', error }`.
 * @param {string} repo `owner/name` @param {string} sha
 * @param {{ run?: (args: string[]) => { status: number|null, stdout: string, stderr?: string, error?: Error } }} [io]
 * @returns {{ state: 'none'|'running'|'red'|'green'|'unknown', failed: string[], run: any|null, error?: string }}
 */
export function readFullTierCi(repo, sha, io = {}) {
  const run = io.run || ((args) => spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: CAPTURE_MAX, timeout: 60_000 }));
  const json = (args) => {
    const r = run(args);
    if (r.error) return { error: `gh did not run (${r.error.message}); install GitHub CLI and sign in` };
    if (r.status !== 0) return { error: String(r.stderr || '').trim().split('\n').slice(-2).join(' ') || `gh exit ${r.status}` };
    try { return { value: JSON.parse(r.stdout) }; } catch { return { error: 'gh printed no JSON' }; }
  };
  const list = json(['run', 'list', '-R', repo, '--workflow', 'ci.yml', '--commit', sha, '-L', '20', '--json', 'databaseId,headSha,headBranch,event,status,conclusion,url,createdAt']);
  if (list.error) return { state: 'unknown', failed: [], run: null, error: list.error };
  const r = fullTierRun(list.value, sha);
  if (!r || r.status !== 'completed') return { ...fullTierState(r), run: r };
  const view = json(['run', 'view', String(r.databaseId), '-R', repo, '--json', 'jobs']);
  if (view.error) return { state: 'unknown', failed: [], run: r, error: view.error };
  return { ...fullTierState(r, view.value?.jobs || []), run: r };
}

/** One line for a full-tier CI result (the release and the staging deploy print it). @param {ReturnType<typeof readFullTierCi>} ci */
export function fullTierLine(ci) {
  const link = ci.run?.url ? `  ${ci.run.url}` : '';
  switch (ci.state) {
    case 'green': return `green: every job of the full tier passed${link}`;
    case 'running': return `still running${link}`;
    case 'red': return `RED: ${ci.failed.join(', ')}${link}`;
    case 'none': return 'no full CI run for this commit (was it pushed to staging? are Actions on?)';
    default: return `could not be read: ${ci.error}`;
  }
}

/**
 * The fold step: fold when there are fragments, else say so and go on.
 * @param {string[]} fragments file names in changes/ (README.md excluded)
 */
export function foldPlan(fragments) {
  if (!fragments.length) return { fold: false, say: 'changelog: nothing to fold (no fragments in changes/)' };
  return { fold: true, say: `changelog: ${fragments.length} fragment(s) to fold: ${fragments.join(', ')}` };
}

// sudoLine lives in scripts/ssh-sudo.mjs (shared with deploy-regions.mjs); re-exported for test/release.test.js
export { sudoLine };

/** sed expression (server) and its JS twin: the clip bounds without their `"generated"` time, to compare tables. */
const CLIP_STAMP_SED = 's/"generated":"[^"]*"//';
export const stripClipStamp = (text) => String(text).replace(/"generated":"[^"]*"/, '');

/** The head of data/clip-bounds.json → { generated, count, clips } (empty when unreadable). @param {string} head */
export function clipInfo(head) {
  const g = /"generated":"([^"]+)"/.exec(head), n = /"count":(\d+)/.exec(head), c = /"clips":(\d+)/.exec(head);
  return g ? { generated: g[1], count: Number(n?.[1]), clips: Number(c?.[1]) } : {};
}

/**
 * Upload the PC's clip bounds? same: equal tables (the time they were made aside): no; otherwise yes, the PC is the
 * source (art rules). server-newer only names the case of a table rebuilt on the server, so the release can say so.
 * @param {{ sum?: string, generated?: string }} mine @param {{ sum?: string, generated?: string }} theirs
 */
export function clipVerdict(mine, theirs) {
  if (theirs.sum && theirs.sum === mine.sum) return 'same';
  if (theirs.generated && mine.generated && theirs.generated > mine.generated) return 'server-newer';
  return 'upload';
}

/** The commit message of the fold commit (one line). @param {number} n @param {string} date YYYY-MM-DD */
export const foldMessage = (n, date) => `Fold ${n} changelog fragment${n === 1 ? '' : 's'} into FORK-CHANGELOG for the ${date} release`;

// ---- side effects -----------------------------------------------------------------------------------------------

class Stop extends Error {}
const stop = (msg) => { throw new Stop(msg); };
const say = (s) => console.log(s);
const head = (n, title) => say(`\n━━ ${n}. ${title} ━━`);

function git(root, args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: CAPTURE_MAX });
  if (r.status !== 0 && !allowFail) stop(`git ${args.join(' ')} failed: ${String(r.stderr || r.error?.message || '').trim()}`);
  return r.status === 0 ? String(r.stdout).trim() : null;
}

async function ask(question) {
  if (!process.stdin.isTTY) { say(`${question} [no terminal to answer: N]`); return false; }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`${question} y/N `)).trim()); } finally { rl.close(); }
}

/** One typed line (e.g. Enter after editing the news in Notepad). */
async function promptLine(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return await rl.question(question); } finally { rl.close(); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The runner of each host (scripts/ssh-sudo.mjs): a dry run skips a host whose password is not remembered here. */
const runnersFor = (hosts, { dryRun }) => sudoRunners(hosts, { allowMissing: dryRun, say, stop });

// -- step 0 ------------------------------------------------------------------------------------------------------

function preflight(o) {
  head(0, 'Checks');
  const branch = git(o.root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== BRANCH) stop(`this checkout is on ${branch}; a release runs on ${BRANCH} (git switch ${BRANCH})`);
  const dirty = git(o.root, ['status', '--porcelain', '--untracked-files=no']);
  if (dirty) {
    if (!o.dryRun) stop(`uncommitted changes to tracked files; commit or undo them first:\n${dirty}`);
    say(`  (dry run) uncommitted changes to tracked files; a real release stops here:\n${dirty.split('\n').map((l) => `    ${l}`).join('\n')}`);
  }
  const local = git(o.root, ['rev-parse', 'HEAD']);
  const remoteLine = git(o.root, ['ls-remote', 'origin', `refs/heads/${BRANCH}`]) || '';
  const remote = remoteLine.split(/\s+/)[0] || null;
  if (remote && remote !== local) {
    const known = git(o.root, ['cat-file', '-e', `${remote}^{commit}`], { allowFail: true }) !== null;
    if (!known || git(o.root, ['merge-base', '--is-ancestor', remote, local], { allowFail: true }) === null) {
      stop(`GitHub's ${BRANCH} has commits this PC lacks; pull them first (git pull --ff-only origin ${BRANCH})`);
    }
  }
  const ahead = remote && remote !== local ? Number(git(o.root, ['rev-list', '--count', `${remote}..${local}`])) : 0;
  const repo = githubRepo(git(o.root, ['remote', 'get-url', 'origin']));
  if (!repo) stop('origin is not a GitHub repository');
  say(`  ${BRANCH} here: ${git(o.root, ['log', '-1', '--format=%s', local])}`);
  say(`  GitHub (${repo}): ${remote === local ? 'the same commit' : remote ? `${ahead} commit(s) behind this PC` : `no ${BRANCH} yet`}`);
  const staging = stagingPreflight(o, repo, local);
  return { local, remote, ahead, repo, staging };
}

/**
 * (fork) Is this release staging's tested code? The newest staging commit it contains (merge-base with GitHub's
 * staging), the files it brings beyond that commit (the changelog fold aside) and that commit's full-tier CI run.
 * null: GitHub has no staging branch, or it shares nothing with this commit.
 */
function stagingState(o, repo, sha, { fetch = true } = {}) {
  if (fetch && git(o.root, ['fetch', '--quiet', 'origin', `+refs/heads/${STAGING}:refs/remotes/origin/${STAGING}`], { allowFail: true }) === null) return null;
  const base = git(o.root, ['merge-base', sha, `refs/remotes/origin/${STAGING}`], { allowFail: true });
  if (!base) return null;
  const untested = untestedFiles((git(o.root, ['diff', '--name-only', base, sha]) || '').split('\n'));
  return { base, subject: git(o.root, ['log', '-1', '--format=%h %s', base]), untested, ci: readFullTierCi(repo, base) };
}

const listFiles = (files, max = 8) => `${files.slice(0, max).join(', ')}${files.length > max ? ` … ${files.length - max} more` : ''}`;
const UNTESTED_WORDS = 'this release ships code no CI run was checked for: it is UNTESTED as far as this release knows';

/** Step 0's part: staging's CI, shown; red or missing stops here, before the changelog and the news are done. */
function stagingPreflight(o, repo, local) {
  if (o.skipCi) { say(`  CI: --skip-ci: ${UNTESTED_WORDS}`); return null; }
  const st = stagingState(o, repo, local);
  if (!st) { say(`  CI: GitHub has no ${STAGING} branch in common with this commit: step 3 waits for the run of the ${BRANCH} push`); return null; }
  say(`  ${STAGING}'s commit in this release: ${st.subject}`);
  say(`  its full CI: ${fullTierLine(st.ci)}`);
  if (st.untested.length) {
    say(`  this release also has ${st.untested.length} changed file(s) that commit lacks (merged into ${BRANCH} another way): ${listFiles(st.untested)}`);
    say(`  so step 3 waits for the CI run of the ${BRANCH} push, as before`);
    return st;
  }
  if (st.ci.state === 'red' || st.ci.state === 'none') {
    const why = st.ci.state === 'red' ? `${STAGING}'s full CI failed: ${st.ci.failed.join(', ')}${st.ci.run?.url ? ` (${st.ci.run.url})` : ''}` : `${STAGING}'s commit has no full CI run`;
    if (o.dryRun) say(`  (dry run) a real release stops here: ${why}`);
    else stop(`${why}. Nothing was changed. Fix it on ${STAGING} and merge again, or re-run the run on GitHub; --skip-ci releases it untested.`);
  } else if (st.ci.state === 'running') say(`  still running: the release goes on and waits for it in step 3 (the ${BRANCH} push's own run is not waited for)`);
  else if (st.ci.state === 'unknown') say('  step 3 reads it again');
  return st;
}

// -- step 1 ------------------------------------------------------------------------------------------------------

async function foldChangelog(o, runners) {
  head(1, 'Changelog and update news');
  const files = fragmentFiles(join(o.root, 'changes'));
  const plan = foldPlan(files);
  say(`  ${plan.say}`);
  if (plan.fold) {
    const check = spawnSync(process.execPath, ['tools/changelog.mjs', '--check'], { cwd: o.root, encoding: 'utf8', windowsHide: true });
    if (check.status !== 0) stop(`a fragment is not valid; fix it first:\n${String(check.stdout || '') + String(check.stderr || '')}`);
  }
  // the news is drafted from the fragments before they are folded away
  const news = await bumpNews({ root: o.root, fragments: files, dryRun: o.dryRun, live: files.length ? liveNews(o, runners) : null, ask, prompt: promptLine, englishOnly: o.englishOnly });
  if (!plan.fold) return { folded: 0, news };
  if (o.dryRun) { say('  (dry run) would run: node tools/changelog.mjs --write, then commit FORK-CHANGELOG.md and changes/'); return { folded: 0, news }; }
  const w = spawnSync(process.execPath, ['tools/changelog.mjs', '--write'], { cwd: o.root, encoding: 'utf8', windowsHide: true });
  say(String(w.stdout || '').trim());
  if (w.status !== 0) stop(`tools/changelog.mjs --write failed:\n${String(w.stderr || '')}`);
  git(o.root, ['add', '--', 'FORK-CHANGELOG.md', 'changes']);
  git(o.root, ['commit', '-q', '-m', foldMessage(files.length, new Date().toISOString().slice(0, 10))]);
  say(git(o.root, ['show', '--stat', '--format=  committed: %s', 'HEAD']));
  return { folded: files.length, news };
}

/**
 * The live news now on the first server we can read (its logs/news.json), parsed JSON or null (none, unreadable, or
 * no sudo for it in a dry run). Every server holds the same file (deploy-regions.mjs news puts it on all of them).
 */
function liveNews(o, runners) {
  const r = o.hosts.map((h) => runners.get(h.host)).find(Boolean);
  if (!r) { say('  news: no server readable (sudo password), drafting without the live news'); return null; }
  const got = r.capture(`sudo bash -c ${shQuote(`cd ${APP} && [ -f logs/news.json ] && head -c 65536 logs/news.json; true`)}`);
  if (got.status !== 0 || !got.stdout.trim()) return null;
  try { return JSON.parse(got.stdout); } catch { say(`  news: ${r.host}'s logs/news.json is not JSON; drafting without it`); return null; }
}

// -- step 2 ------------------------------------------------------------------------------------------------------

function push(o, pre) {
  head(2, `Push ${BRANCH}`);
  const local = git(o.root, ['rev-parse', 'HEAD']);
  const ahead = pre.remote ? Number(git(o.root, ['rev-list', '--count', `${pre.remote}..${local}`])) : null;
  if (pre.remote === local) { say('  GitHub already has this commit: nothing to push'); return local; }
  if (o.dryRun) { say(`  (dry run) would push ${ahead ?? 'every'} commit(s): git push origin ${BRANCH}`); return local; }
  // only dev-0.2, by its full name on both sides
  const r = spawnSync('git', ['push', 'origin', `refs/heads/${BRANCH}:refs/heads/${BRANCH}`], { cwd: o.root, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) stop(`git push failed (exit ${r.status})`);
  say(`  pushed ${ahead ?? ''} commit(s)`);
  return local;
}

// -- step 3 ------------------------------------------------------------------------------------------------------

function ghRuns(repo) {
  const r = spawnSync('gh', ['run', 'list', '-R', repo, '--branch', BRANCH, '-L', '40', '--json', 'headSha,status,conclusion,workflowName,event,url,createdAt'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: CAPTURE_MAX });
  if (r.error) stop(`gh is not installed or not on PATH (${r.error.message}); install GitHub CLI, or ship with --skip-ci`);
  if (r.status !== 0) return { error: String(r.stderr || '').trim() || `exit ${r.status}` };
  try { return { runs: JSON.parse(r.stdout) }; } catch { return { error: 'gh printed no JSON' }; }
}

const showCi = (d) => d.runs.map((r) => `    ${r.workflowName}: ${r.status === 'completed' ? r.conclusion : r.status}  ${r.url}`).join('\n');

/**
 * (fork) Step 3 when the release is exactly a staging commit's code: that commit's full-tier run decides. green ships
 * at once (the dev-0.2 push's own run is not waited for); running waits up to --ci-timeout; red, missing or still
 * running at the end stops. @returns {Promise<string>} the CI word of the summary line
 */
async function stagingCiStep(o, pre, st) {
  say(`  the code of ${STAGING}'s commit ${st.subject} (only the changelog fold on top): its full CI run decides`);
  let ci = st.ci;
  if (o.dryRun) { say(`  (dry run) ${fullTierLine(ci)}`); return `${STAGING} ${ci.state}`; }
  const t0 = Date.now(), until = t0 + o.ciTimeoutMin * 60_000;
  let last = '';
  for (;;) {
    const line = fullTierLine(ci);
    if (line !== last) { say(`  [${Math.floor((Date.now() - t0) / 60_000)} min] ${line}`); last = line; }
    if (ci.state === 'green' || ci.state === 'red' || ci.state === 'none') break;
    if (Date.now() > until) break;
    await sleep(CI_POLL_MS);
    ci = readFullTierCi(pre.repo, st.base);
  }
  if (ci.state === 'green') { say(`  CI green (${STAGING}'s full run): not waiting for the run of the ${BRANCH} push`); return `green (${STAGING}'s run)`; }
  const why = ci.state === 'red' ? `${STAGING}'s full CI failed: ${ci.failed.join(', ')}${ci.run?.url ? ` (${ci.run.url})` : ''}`
    : ci.state === 'none' ? `${STAGING}'s commit has no full CI run`
      : `${STAGING}'s full CI is not green after ${o.ciTimeoutMin} min (${fullTierLine(ci)})`;
  stop(`${why}. Nothing was prepared (${BRANCH} is pushed; that changes nothing for players). Run the release again once it is green, or pass --skip-ci to release it untested.`);
  return 'stopped';
}

async function ciStep(o, pre, sha) {
  head(3, "GitHub's checks (CI)");
  if (o.skipCi) { say(`  skipped (--skip-ci): ${UNTESTED_WORDS}`); return 'skipped: UNTESTED'; }
  if (pre.staging) {
    const untested = sha === pre.local ? pre.staging.untested : untestedFiles((git(o.root, ['diff', '--name-only', pre.staging.base, sha]) || '').split('\n'));
    if (!untested.length) return stagingCiStep(o, pre, pre.staging);
    say(`  ${untested.length} changed file(s) that ${STAGING}'s commit lacks: waiting for the run of the ${BRANCH} push`);
  }
  if (o.dryRun) {
    const pushed = pre.remote === sha;
    const target = pushed ? sha : pre.remote;
    if (!target) { say('  (dry run) nothing on GitHub yet; the push starts the first run'); return 'none'; }
    const got = ghRuns(pre.repo);
    if (got.error) { say(`  (dry run) gh could not read the runs: ${got.error}`); return 'none'; }
    const d = ciDecision(got.runs, target);
    say(`  ${pushed ? 'this commit' : `GitHub's current ${BRANCH} (the push would start a new run for this one)`}: ${d.state}`);
    if (d.runs.length) say(showCi(d));
    say(`  a real release waits up to ${o.ciTimeoutMin} min, then stops unless you answer y (or pass --skip-ci)`);
    return d.state;
  }
  const t0 = Date.now(), until = t0 + o.ciTimeoutMin * 60_000;
  let last = '', d = { state: 'none', runs: [], failed: [] }, state;
  say(`  waiting for the runs of this commit, at most ${o.ciTimeoutMin} min (Ctrl+C stops the release; nothing is prepared yet)`);
  for (;;) {
    const got = ghRuns(pre.repo);
    if (got.error) say(`  gh: ${got.error} (trying again)`);
    else d = ciDecision(got.runs, sha);
    const min = Math.floor((Date.now() - t0) / 60_000);
    const line = `${d.state}${d.runs.length ? `: ${d.runs.map((r) => `${r.workflowName} ${r.status === 'completed' ? r.conclusion : r.status}`).join(', ')}` : ''}`;
    if (line !== last) { say(`  [${min} min] ${line}`); last = line; }
    if (d.state === 'green' || d.state === 'red') { state = d.state; break; }
    if (d.state === 'none' && Date.now() - t0 > CI_APPEAR_MS) { state = 'none'; break; }
    if (Date.now() > until) { state = 'timeout'; break; }
    await sleep(CI_POLL_MS);
  }
  if (d.runs.length) say(showCi(d));
  if (state === 'green') { say(`  CI green after ${Math.round((Date.now() - t0) / 60_000)} min`); return state; }
  const why = state === 'red' ? `CI failed: ${d.failed.join(', ')}` : state === 'none' ? `no CI run appeared within ${CI_APPEAR_MS / 60_000} min` : `CI not finished after ${o.ciTimeoutMin} min`;
  say(`  ${why}`);
  if (!ciShips(state, { override: await ask('  Ship anyway (override CI)?') })) stop(`${why}. Nothing was prepared. Fix and run again, or answer y / pass --skip-ci to ship anyway.`);
  say('  shipping anyway: CI overridden by you');
  return state;
}

// -- step 4 ------------------------------------------------------------------------------------------------------

function walkFiles(root, rel, out = []) {
  let ents;
  try { ents = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walkFiles(root, p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}

function sha256(file) {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return undefined; }
}

/**
 * Free bytes from `df -B1 --output=avail <path>` (a header line, then one number). Anything else (no number, a failed
 * df, a path the user cannot stat) is an error naming the path, never a number: a NaN read as "not enough space" hid
 * the real cause. @param {{ status?: number|null, stdout?: string, stderr?: string }} res @param {string} path
 * @returns {{ free: number } | { error: string }}
 */
export function parseDfAvail(res, path) {
  const lines = String(res?.stdout ?? '').trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (res?.status === 0 && lines.length === 2 && /^\d+$/.test(last)) return { free: Number(last) };
  const why = String(res?.stderr ?? '').trim().split('\n').filter(Boolean).slice(-2).join(' / ') || `exit ${res?.status ?? '?'}, output "${lines.join(' / ').slice(0, 120)}"`;
  return { error: `could not read free space on ${path}: ${why}` };
}

/**
 * Where the art step writes: live's control checkout (the default, every generation links its art), or another folder
 * on the same server with its own art (the private staging test server: stronghold-en-private tools/staging.mjs).
 * owner: the user that unpacks (it owns the folders); backups: where replaced lists and moved-out unused files go; ref:
 * the commit whose data/assets.json says what art is needed (resolved in the PC's game folder); releases: the folder of
 * the kept versions (one git worktree each, scripts/generations.mjs), whose art the pruner keeps too ('' : none; the
 * default for any app folder but live's).
 */
export const LIVE_ART = Object.freeze({ app: APP, owner: 'stronghold', backups: '/root/release-backups', ref: 'HEAD', releases: '/opt/stronghold/releases' });

/** A target that is safe to put into a shell line, or an error. @param {Partial<typeof LIVE_ART>} t */
export function artTarget(t) {
  const out = { ...LIVE_ART, ...t };
  if (t?.releases === undefined && out.app !== LIVE_ART.app) out.releases = '';
  const path = /^\/[A-Za-z0-9/._-]+$/;
  if (!path.test(out.app) || out.app.includes('..')) throw new Error(`not an app folder: ${out.app}`);
  if (!path.test(out.backups) || out.backups.includes('..')) throw new Error(`not a backup folder: ${out.backups}`);
  if (out.releases !== '' && (!path.test(out.releases) || out.releases.includes('..'))) throw new Error(`not a releases folder: ${out.releases}`);
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(out.owner)) throw new Error(`not a user name: ${out.owner}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9/._^~-]*$/.test(out.ref)) throw new Error(`not a git ref: ${out.ref}`);
  return Object.freeze(out);
}

function serverState(r, t = LIVE_ART) {
  const app = t.app;
  const list = r.capture(`sudo bash -c ${shQuote(`cd ${app} && find public/assets public/fonts -type f -printf '%p\\t%s\\t%T@\\n'`)}`);
  if (list.status !== 0) stop(`${r.host}: cannot list the art: ${list.stderr.trim()}`);
  const stats = parseFileStats(list.stdout);
  // the game's own hash cache of its art (about 7 MB on live, 2026-12-12): the content check trusts only the records
  // that still match a file's size and mtime, and hashes the rest there (serverHashes)
  const cache = r.capture(`sudo bash -c ${shQuote(`cat ${app}/.cache/asset-hashes.json 2>/dev/null; true`)}`);
  const files = [...SHARED_LISTS, CLIP_BOUNDS];
  const sums = r.capture(`sudo bash -c ${shQuote(`cd ${app} && sha256sum ${files.join(' ')} 2>/dev/null; true`)}`);
  // the login user's home, then the app folder under sudo (the login user cannot stat /opt/stronghold/app)
  const free = [['$HOME', `df -B1 --output=avail "$HOME"`], [app, `sudo df -B1 --output=avail ${app}`]].map(([path, line]) => {
    const got = parseDfAvail(r.capture(line), path);
    if ('error' in got) stop(`${r.host}: ${got.error}`);
    return got.free;
  });
  const [homeFree, appFree] = free;
  const clip = r.capture(`sudo bash -c ${shQuote(`cd ${app} && [ -f ${CLIP_BOUNDS} ] && head -c 400 ${CLIP_BOUNDS} && echo && sed ${shQuote(CLIP_STAMP_SED)} ${CLIP_BOUNDS} | sha256sum; true`)}`);
  const [clipHead = '', clipSum = ''] = clip.stdout.split('\n');
  return {
    files: new Map([...stats].map(([p, s]) => [p, s.size])), stats, hashes: hashRecords(cache.stdout),
    sums: parseSha256(sums.stdout), homeFree, appFree,
    clip: { ...clipInfo(clipHead), sum: clipSum.split(/\s+/)[0] || undefined },
  };
}

/**
 * Paths per ssh line of the content check and the pruner: Windows refuses a command line over 32,767 characters, and
 * 200 art paths (about 60 characters each, quoted twice) stay near 14,000.
 */
export const PATH_BATCH = 200;

/** The hash of a record key: the path under public/ (`assets/…`), as server/http/assetIndex.js keys its cache. */
const recordKey = (p) => p.slice('public/'.length);

/**
 * The content hash (first 16 hex of the sha256, the game's art hash) of `paths` on the server: its own cache where the
 * record still matches the file, else `sha256sum` there at the lowest CPU and disk priority. A file it could not read
 * is left out (and then compared by size only, as before).
 * @returns {Map<string, string>}
 */
function serverHashes(r, t, srv, paths) {
  const out = new Map(), todo = [];
  for (const p of paths) {
    const h = trustedHash(srv.hashes[recordKey(p)], srv.stats.get(p));
    if (h) out.set(p, h); else todo.push(p);
  }
  if (!todo.length) return out;
  say(`  hashing ${todo.length} file(s), ${mb(todo.reduce((n, p) => n + (srv.files.get(p) ?? 0), 0))}, on ${r.host}: its cache has no current record of them`);
  for (let i = 0; i < todo.length; i += PATH_BATCH) {
    const batch = todo.slice(i, i + PATH_BATCH);
    const res = r.capture(`sudo bash -c ${shQuote(`cd ${t.app} && nice -n 19 ionice -c 3 sha256sum -- ${batch.map(shQuote).join(' ')} 2>/dev/null; true`)}`);
    for (const [p, hex] of Object.entries(parseSha256(res.stdout))) if (batch.includes(p)) out.set(p, hex.slice(0, 16));
  }
  return out;
}

/**
 * The same hash on the PC: the game folder's own cache (`.cache/asset-hashes.json`, kept by its local server) where the
 * record matches the file, else read and hashed here. `memo` keeps them across the art step's rounds.
 * @param {string} root @param {string[]} paths @param {Map<string, string>} memo
 */
function pcHashes(root, paths, memo) {
  let recs = null, hashed = 0, bytes = 0;
  for (const p of paths) {
    if (memo.has(p)) continue;
    let st;
    try { st = statSync(join(root, p)); } catch { continue; }
    if (recs === null) { try { recs = hashRecords(readFileSync(join(root, '.cache', 'asset-hashes.json'), 'utf8')); } catch { recs = {}; } }
    let h = trustedHash(recs[recordKey(p)], { size: st.size, mtimeMs: st.mtimeMs });
    if (!h) {
      try { h = createHash('sha256').update(readFileSync(join(root, p))).digest('hex').slice(0, 16); } catch { continue; }
      hashed++; bytes += st.size;
    }
    memo.set(p, h);
  }
  if (hashed) say(`  hashed ${hashed} file(s), ${mb(bytes)}, on this PC: its game cache has no current record of them`);
  return memo;
}

/**
 * The needed files whose content differs at the same size (an edit that kept the size: a size check missed it before
 * 2026-12-12). `unknown`: files one side could not hash; they stay as they are.
 */
function contentCheck(o, r, t, srv, needed, pc, memo) {
  const same = sameSizeFiles({ needed, pc, server: srv.files });
  const theirs = serverHashes(r, t, srv, same);
  const mine = pcHashes(o.root, same, memo);
  const differ = [];
  let unknown = 0;
  for (const f of same) {
    const a = mine.get(f), b = theirs.get(f);
    if (!a || !b || !HASH_RE.test(a) || !HASH_RE.test(b)) unknown++;
    else if (a !== b) differ.push(f);
  }
  return { compared: same.length, differ, unknown };
}

/**
 * The checkouts on the art server and their commits, one `<folder> <commit>` line each: the app folder and every kept
 * release (read as the owner: git refuses another user's repository). parseVersions reads it.
 * @param {typeof LIVE_ART} t
 */
export function versionsCommand(t) {
  const dirs = [t.app, ...(t.releases ? [`${t.releases}/*`] : [])].join(' ');
  return `sudo bash -c ${shQuote(`for d in ${dirs}; do [ -e "$d/.git" ] || continue; printf '%s %s\\n' "$d" "$(sudo -u ${t.owner} git -C "$d" rev-parse HEAD 2>&1 | head -c 200)"; done`)}`;
}

/**
 * The pruner's work on the server, as root: move each file (a regular file, not a link) out of the art folder into
 * `<backups>/<stamp>-unused/` under the same path, drop the folders that leaves empty, keep the newest BACKUPS_KEPT
 * backup folders. A move takes the name away, never the content: a hard-linked copy elsewhere (the staging server's
 * art, or live's under staging) keeps its file. Back: `cp -al <backups>/<stamp>-unused/public/. <app>/public/`.
 * pruneScript is the script, pruneCommand the line that runs it as root.
 * @param {string[]} paths SAFE_PATH only @param {string} stamp YYYYMMDD-HHMM @param {Partial<typeof LIVE_ART>} [target]
 */
export function pruneCommand(paths, stamp, target = LIVE_ART) {
  return `sudo bash -c ${shQuote(pruneScript(paths, stamp, target))}`;
}

/** @param {string[]} paths @param {string} stamp @param {Partial<typeof LIVE_ART>} [target] */
export function pruneScript(paths, stamp, target = LIVE_ART) {
  if (!/^\d{8}-\d{4}$/.test(stamp)) throw new Error(`not a backup stamp: ${stamp}`);
  const t = artTarget(target);
  for (const p of paths) if (!SAFE_PATH.test(p) || p.split('/').some((s) => s === '..' || s === '.' || s === '')) throw new Error(`not a path the pruner moves: ${p}`);
  if (!paths.length) throw new Error('nothing to move');
  const dest = `${t.backups}/${stamp}-unused`;
  const keepNewest = `find ${t.backups} -mindepth 1 -maxdepth 1 -type d -name '2*' | sort | head -n -${BACKUPS_KEPT} | xargs -r rm -rf --`;
  return `set -e; cd ${t.app}; n=0; for p in ${paths.map(shQuote).join(' ')}; do `
    + `if [ -f "$p" ] && [ ! -L "$p" ]; then mkdir -p "${dest}/$(dirname "$p")"; mv -- "$p" "${dest}/$p"; n=$((n+1)); `
    + `rmdir --ignore-fail-on-non-empty -- "$(dirname "$p")" 2>/dev/null || true; fi; done; `
    + `echo "moved $n file(s) to ${dest}"; ${keepNewest}`;
}

/**
 * The pruner, after the upload and the gate: what no version in use needs (the new one, and every checkout on the
 * server: the running version and the ones kept to go back to), listed by folder; moved out only on a typed y.
 * Anything it cannot be sure of (a version missing from this folder's git, an unreadable list, too large a share)
 * moves nothing.
 */
async function pruneStep(o, r, t, srv, needed, stamp) {
  const seen = parseVersions(r.capture(versionsCommand(t)).stdout);
  if ('error' in seen) { say(`  unused art: not looked for (${seen.error})`); return null; }
  const all = new Set(needed);
  for (const sha of seen.commits) {
    const text = git(o.root, ['show', `${sha}:data/assets.json`], { allowFail: true });
    let manifest = null;
    try { manifest = text == null ? null : JSON.parse(text); } catch { /* below */ }
    if (!manifest) { say(`  unused art: not looked for (version ${sha.slice(0, 12)} is on ${r.host} but its data/assets.json is not in this folder's git: git fetch origin, then run again)`); return null; }
    for (const f of neededArt(manifest, [])) all.add(f);
  }
  const plan = prunePlan({ server: srv.files, needed: all });
  say(`  unused art (no version in use needs it; ${seen.commits.length} version(s) on the server): ${plan.move.length} files, ${mb(plan.bytes)}`);
  if (plan.local.length) say(`    local/ files this PC no longer has, left in place: ${plan.local.length}, ${mb(plan.localBytes)}`);
  if (plan.odd.length) say(`    names the pruner will not put into a shell line, left in place: ${plan.odd.length} (first: ${plan.odd.slice(0, 3).join(', ')})`);
  if (!plan.move.length) return plan;
  if (plan.tooMany) { say(`    that is over ${MAX_PRUNE_SHARE * 100} % of the art: a wrong list, not a clean-up. Nothing moved`); return plan; }
  say(folderSummary(plan.move, srv.files));
  if (o.dryRun) { say('  (dry run) nothing moved'); return plan; }
  const dest = `${t.backups}/${stamp}-unused`;
  say('    the version running now keeps them in its preload list until it stops (live: until you activate the new one); a player preloading then may see a few files fail, which the next preload drops');
  if (!(await ask(`  Move them out of the art folder, into ${dest} (kept with the last ${BACKUPS_KEPT} backups)?`))) { say('  left in place'); return plan; }
  for (let i = 0; i < plan.move.length; i += PATH_BATCH) r.stream(pruneCommand(plan.move.slice(i, i + PATH_BATCH), stamp, t));
  say(`  to put them back: sudo cp -al ${dest}/public/. ${t.app}/public/`);
  return plan;
}

function folderSummary(files, pc) {
  const by = new Map();
  for (const f of files) {
    const k = f.split('/').slice(0, f.startsWith('public/assets/') ? 4 : 2).join('/');
    const e = by.get(k) || { n: 0, bytes: 0 };
    e.n++; e.bytes += pc.get(f) ?? 0; by.set(k, e);
  }
  return [...by].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12).map(([k, e]) => `    ${String(e.n).padStart(6)}  ${mb(e.bytes).padStart(9)}  ${k}`).join('\n');
}

/**
 * Stream `files` (paths relative to root) as one tar into a new file in the login user's home on the art server,
 * capped; returns the server path. Nothing is written on the PC.
 */
function sendTar(r, root, files, expectBytes) {
  const cap = Math.ceil(expectBytes + files.length * 2048 + 16 * 1024 * 1024);
  return new Promise((resolve, reject) => {
    const recv = `umask 077; f=$(mktemp "$HOME/sp-release-XXXXXX.tar") || exit 1; head -c ${cap + 1} > "$f"; echo "$f $(wc -c < "$f")"`;
    const ssh = spawn('ssh', [r.host, recv], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    const pack = tarCall();
    const tar = spawn(pack.cmd, pack.args, { cwd: root, env: pack.env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    let sent = 0, out = '', failed = null;
    const fail = (m) => { if (!failed) { failed = m; tar.kill(); ssh.stdin.destroy(); } };
    tar.stdin.end(`${files.join('\n')}\n`);
    tar.stdout.on('data', (c) => { sent += c.length; if (sent > cap) fail(`the pack passed its cap of ${mb(cap)}`); });
    tar.stdout.pipe(ssh.stdin);
    ssh.stdout.on('data', (c) => { if (out.length < 4096) out += c; });
    let left = 2, tarCode = null;
    const done = () => {
      if (--left) return;
      const [path, size] = out.trim().split(/\s+/);
      if (!failed && tarCode !== 0) failed = `tar failed (exit ${tarCode})`;
      if (!failed && (!/^\/[A-Za-z0-9/._-]+\/sp-release-[A-Za-z0-9]+\.tar$/.test(path || '') || Number(size) !== sent)) failed = `the server received ${size} of ${sent} bytes`;
      if (failed) {
        if (/^\/[A-Za-z0-9/._-]+\/sp-release-[A-Za-z0-9]+\.tar$/.test(path || '')) r.capture(`rm -f ${shQuote(path)}`);
        reject(new Stop(`upload to ${r.host} failed: ${failed}; the partial file was removed`));
      } else resolve({ path, sent });
    };
    tar.on('error', (e) => fail(`tar: ${e.message}`));
    ssh.on('error', (e) => fail(`ssh: ${e.message}`));
    tar.on('close', (code) => { tarCode = code; done(); });
    ssh.on('close', () => done());
  });
}

/** Release backup folders kept on the server (each about 17 MB: the 4 shared lists and the clip bounds); older ones go. */
export const BACKUPS_KEPT = 5;

/**
 * On the server, as root: back up the files of `replace` that exist (keeping the newest BACKUPS_KEPT backup folders),
 * unpack the tar as the target's owner, delete it. GNU tar's default (no --overwrite) unlinks a file it replaces and
 * writes a new one: a file hard-linked into another folder (the staging server's copy of live's art) keeps its old
 * content there. Never add --overwrite: it writes into the existing file, into both folders at once.
 * @param {string} tarPath @param {string[]} replace @param {string} stamp YYYYMMDD-HHMM (sorts by time)
 * @param {typeof LIVE_ART} [target] live's app folder by default
 */
export function unpackCommand(tarPath, replace, stamp, target = LIVE_ART) {
  if (!/^\d{8}-\d{4}$/.test(stamp)) throw new Error(`not a backup stamp: ${stamp}`);
  const t = artTarget(target);
  const backup = `${t.backups}/${stamp}`;
  const prune = `find ${t.backups} -mindepth 1 -maxdepth 1 -type d -name '2*' | sort | head -n -${BACKUPS_KEPT} | xargs -r rm -rf --`;
  const save = replace.length
    ? `mkdir -p ${backup} && for p in ${replace.map(shQuote).join(' ')}; do if [ -f "$p" ]; then cp -p --parents "$p" ${backup}/; fi; done && echo "backups: ${backup}" && ${prune} && `
    : '';
  return `sudo bash -c ${shQuote(`trap ${shQuote(`rm -f ${tarPath}`)} EXIT; cd ${t.app} && ${save}sudo -u ${t.owner} tar -xf - -C ${t.app} < ${tarPath}`)}`;
}

async function artStep(o, runners) {
  head(4, 'Art');
  const artHost = o.hosts.find((h) => !h.noArt);
  if (!artHost) { say('  every server is :no-art: nothing to do'); return null; }
  const r = runners.get(artHost.host);
  if (!r) { say(`  (dry run) skipped: ${artHost.host}'s sudo password is needed to read its art`); return null; }
  return artSync(o, r, LIVE_ART);
}

/**
 * The art of `target` on the server of runner `r`, file by file against the PC (the release's step 4, also used by the
 * private staging server's deploy): uploads what it lacks, has at another size or has with other content, and the
 * lists that differ, then the gate, the clip bounds and the pruner (pruneStep). o: { root: the PC's game folder,
 * dryRun? }. Stops (throws) on any problem.
 * @param {{ root: string, dryRun?: boolean }} o @param {ReturnType<import('./ssh-sudo.mjs').hostRunner>} r
 * @param {Partial<typeof LIVE_ART>} [target]
 * @returns {Promise<{ gate: ReturnType<typeof artGate>, plan: ReturnType<typeof artPlan>, prune: ReturnType<typeof prunePlan> | null }>}
 */
export async function artSync(o, r, target = LIVE_ART) {
  const t = artTarget(target);
  const artHost = { host: r.host };
  const sha = git(o.root, ['rev-parse', t.ref]);
  const manifestText = git(o.root, ['show', `${sha}:data/assets.json`]);
  const manifest = JSON.parse(manifestText);
  const local = walkFiles(o.root, 'public/assets/local');
  const needed = neededArt(manifest, local);
  const pc = new Map();
  for (const f of needed) { try { pc.set(f, statSync(join(o.root, f)).size); } catch { /* the PC lacks it */ } }
  for (const f of SHARED_LISTS) { try { pc.set(f, statSync(join(o.root, f)).size); } catch { stop(`missing on the PC: ${f}`); } }
  const pcSums = Object.fromEntries([...SHARED_LISTS].map((f) => [f, sha256(join(o.root, f))]));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
  say(`  ${artHost.host} is the art server${t.app === LIVE_ART.app ? '' : ` (folder ${t.app})`}; this ${t.app === LIVE_ART.app ? 'release' : 'version'} needs ${needed.size} files there`);

  let srv, plan;
  const pcMemo = new Map();
  for (let round = 1; ; round++) {
    srv = serverState(r, t);
    const content = contentCheck(o, r, t, srv, needed, pc, pcMemo);
    plan = artPlan({ needed, pc, server: srv.files, listsDiffer: differingLists(pcSums, srv.sums), contentDiffer: content.differ });
    say(`  round ${round}: the server has ${srv.files.size} art files; to upload: ${plan.upload.length} files, ${mb(plan.bytes)}`);
    say(`    content of the ${content.compared} files at the same size on both sides: ${content.differ.length} differ${content.differ.length ? ` (first: ${content.differ.slice(0, 3).join(', ')})` : ''}${content.unknown ? `; ${content.unknown} could not be hashed, compared by size only` : ''}`);
    if (round === 1 && plan.kept.length) say(`  kept on purpose (the server's copy is the right one): ${plan.kept.length} files (release-art.mjs KEEP_SERVER_COPY)`);
    const junk = macJunk(plan.upload);
    if (junk.length) stop(`files a Mac leaves in folders must not go to the server: ${junk.length} (first: ${junk.slice(0, 5).join(', ')}). Delete them and run again; in a Mac's terminal: find public/assets \\( -name '._*' -o -name .DS_Store \\) -delete`);
    if (plan.nowhere.length) stop(`MISSING ON BOTH PC AND SERVER: ${plan.nowhere.length} files (first: ${plan.nowhere.slice(0, 5).join(', ')}). Fetch or extract them on the PC first.`);
    if (!plan.upload.length) break;
    if (round > ART_ROUNDS) stop(`after ${ART_ROUNDS} uploads the server still differs in ${plan.upload.length} files (first: ${plan.upload.slice(0, 5).join(', ')})`);
    say(folderSummary(plan.upload, pc));
    const lists = plan.upload.filter((f) => SHARED_LISTS.includes(f));
    if (lists.length) say(`  shared lists replaced (backed up first): ${lists.join(', ')}`);
    if (o.dryRun) { say('  (dry run) nothing uploaded'); break; }
    const odd = plan.upload.filter((f) => /[^\x20-\x7e]/.test(f));
    if (odd.length) stop(`tar cannot be trusted with these file names (not plain ASCII): ${odd.slice(0, 5).join(', ')}`);
    if (plan.bytes > MAX_PACK_BYTES) stop(`the pack is ${mb(plan.bytes)}, over the ${mb(MAX_PACK_BYTES)} cap: the list is wrong, not the release`);
    if (plan.bytes > ASK_ABOVE_BYTES && !(await ask(`  The pack is ${mb(plan.bytes)} (over 1 GB). Upload it?`))) stop('upload declined');
    if (!(srv.homeFree > plan.bytes * 1.2 + 1e9 && srv.appFree > plan.bytes * 1.2 + 1e9)) stop(`not enough free space on ${r.host} for ${mb(plan.bytes)} (home ${mb(srv.homeFree)}, app ${mb(srv.appFree)} free)`);
    const up = await sendTar(r, o.root, plan.upload, plan.bytes);
    say(`  sent ${mb(up.sent)}`);
    r.stream(unpackCommand(up.path, lists, stamp, t));
  }

  const gate = artGate(manifest, srv.files);
  say(`  gate: missing ${gate.missing.length}, files the preload would list ${gate.preloadFiles} (limit ${MAX_MANIFEST_FILES})`);
  if (!gate.ok && !o.dryRun) stop(`the art gate failed:\n  ${gate.problems.join('\n  ')}`);
  if (!gate.ok) say(`  (dry run) a real release would stop here unless the upload above fixes it:\n    ${gate.problems.join('\n    ')}`);

  await clipBoundsStep(o, r, srv, stamp, t);
  const prune = await pruneStep(o, r, t, srv, needed, stamp);
  return { gate, plan, prune };
}

async function clipBoundsStep(o, r, srv, stamp, t) {
  const { checkClipBounds } = await import(pathToFileURL(join(o.root, 'tools', 'doctor.mjs')).href);
  let st = checkClipBounds(o.root);
  say(`  clip bounds on the PC: ${st.state}`);
  if (st.state === 'warn') {
    if (o.dryRun) say('  (dry run) stale: a release runs npm run clip-bounds here (several minutes of CPU) before comparing');
    else {
      say('  stale: npm run clip-bounds (several minutes)');
      const b = spawnSync(process.execPath, ['tools/assets/clip-bounds.mjs'], { cwd: o.root, stdio: 'inherit', windowsHide: true });
      if (b.status !== 0) stop('npm run clip-bounds failed');
      st = checkClipBounds(o.root);
      if (st.state !== 'ok') stop(`the clip bounds are still ${st.state} after the rebuild`);
    }
  }
  const file = join(o.root, CLIP_BOUNDS);
  if (!existsSync(file)) { say('  no clip bounds on the PC: nothing to upload'); return; }
  const text = readFileSync(file, 'utf8');
  const mine = { ...clipInfo(text.slice(0, 400)), sum: createHash('sha256').update(stripClipStamp(text)).digest('hex') };
  const theirs = srv.clip;
  const desc = (c) => (c.generated ? `${c.count} skeletons, ${c.clips} clips, made ${c.generated}` : 'none');
  say(`  clip bounds: PC ${desc(mine)}; server ${desc(theirs)}`);
  const verdict = clipVerdict(mine, theirs);
  if (verdict === 'same') { say('  the same table (only the time it was made differs, if at all): nothing to upload'); return; }
  // art rules: the clip bounds are made on the PC; a newer server table was rebuilt there (prepare's ensureAssets)
  if (verdict === 'server-newer') say("  the server's table differs and was made after the PC's (rebuilt on the server): the PC's replaces it, the PC is the source");
  const size = statSync(file).size;
  if (o.dryRun) { say(`  (dry run) would upload ${CLIP_BOUNDS} (${mb(size)}), the server's copy backed up first`); return; }
  const up = await sendTar(r, o.root, [CLIP_BOUNDS], size);
  r.stream(unpackCommand(up.path, [CLIP_BOUNDS], stamp, t));
  say(`  uploaded ${CLIP_BOUNDS} (${mb(size)})`);
}

// -- step 5 ------------------------------------------------------------------------------------------------------

function prepareStep(o, runners, sha) {
  head(5, 'Prepare on every server');
  if (o.dryRun) {
    for (const h of o.hosts) {
      const r = runners.get(h.host);
      if (r) r.stream(statusCommand()); else say(`\n=== ${h.host} ===\n  (dry run) status skipped: no sudo password remembered`);
    }
    say(`\n  (dry run) would run: node scripts/deploy-regions.mjs prepare --hosts ${formatHosts(o.hosts)} --ref ${sha.slice(0, 10)}`);
    say('  it prints the generation id, the private test URLs and the activate command; it never activates');
    return null;
  }
  const io = {
    ssh: (host, line) => runners.get(host).stream(line),
    capture: (host, line) => runners.get(host).capture(line),
  };
  return prepare({ hosts: o.hosts, ref: sha }, io);
}

export async function main(argv) {
  const o = parseReleaseArgs(argv);
  if (o.error || o.help) {
    if (o.error) console.error(`[release] ${o.error}`);
    say('usage: node scripts/release.mjs [--dry-run] [--skip-ci] [--hosts spa,usspa:no-art] [--ci-timeout <min>] [--english-only h1,p3]\n'
      + '       node scripts/release.mjs --forget-sudo');
    return o.error ? 1 : 0;
  }
  if (o.forgetSudo) {
    const gone = sudoStore.forget();
    say(gone.length ? `[sudo] forgotten: ${gone.join(', ')}` : '[sudo] no remembered password');
    return 0;
  }
  process.chdir(o.root); // prepare (deploy-regions.mjs) resolves the commit in the working directory
  say(`[release] ${o.dryRun ? 'DRY RUN: reads only; nothing is committed, pushed, uploaded or prepared' : 'release'} · servers ${formatHosts(o.hosts)}`);
  const pre = preflight(o);
  const runners = runnersFor(o.hosts, o);
  const folded = await foldChangelog(o, runners);
  const sha = push(o, pre);
  const ci = await ciStep(o, pre, sha);
  const art = await artStep(o, runners);
  const gen = prepareStep(o, runners, sha);
  say(`\n[release] ${o.dryRun ? 'dry run done: nothing changed' : `done: ${gen} is prepared on every server; activate stays your command`}`);
  if (folded.news?.file) {
    say(`  Update news: after you activate, put it live on every server (players on the old version would read it too early before):`);
    say(`    node scripts/deploy-regions.mjs news --hosts ${o.hosts.map((h) => h.host).join(',')} ${folded.news.file}`);
  }
  say(`  changelog: ${folded.folded ? `${folded.folded} fragment(s) folded` : 'nothing folded'} · news: ${folded.news?.say || '-'} · CI: ${ci} · art: ${art ? `${art.plan.upload.length} file(s) ${o.dryRun ? 'to upload' : 'uploaded'}, gate missing ${art.gate.missing.length}` : 'skipped'}`);
  return 0;
}

// realpath: node runs the real file, also when the folder is reached through a link (on a Mac, /tmp and /var are links)
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    console.error(`\n[release] stopped: ${e instanceof Stop ? e.message : e?.stack || e}`);
    console.error('Players are not affected: nothing is activated. Fix the cause and run the same command again.');
    process.exitCode = 1;
  });
}
