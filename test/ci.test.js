// test/ci.test.js — tools/ci.mjs (the local run of .github/workflows/ci.yml): its step list is ci.yml's, the reader of
// the workflow, the arguments, the tiers, the env and the summary; tools/test-tier.mjs (the test step: the quick tier's
// files, shards). Nothing here boots a server or runs a step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CI_SHARD_ENV, CI_TEST_ENV, ROOT, SKIPPED_CI_STEPS, SMOKE_PATHS, STEPS, TEST_FILES, TEST_JOBS, binPath, formatDuration,
  formatSummary, isSkippedCiStep, parseArgs, parseMatrix, parseWorkflow, selectSteps, stepEnv, runStep,
} from '../tools/ci.mjs';
import { SHARD_COUNT } from '../tools/ci-shards.mjs';
import * as tier from '../tools/test-tier.mjs';
import * as ci from '../tools/ci-already-tested.mjs';

const workflowText = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n?/g, '\n');
const workflow = parseWorkflow(workflowText);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
/**
 * (fork) When a job of the full tier runs: by hand, a pull request into dev-0.2, a push to anything but feature/** (the
 * push trigger lists dev-0.2, staging and feature/**).
 */
const FULL_TIER = "github.event_name == 'workflow_dispatch' || github.base_ref == 'dev-0.2' || (github.event_name == 'push' && !startsWith(github.ref, 'refs/heads/feature/'))";
/** (fork, 2026-12-13) Not a dev-0.2 push whose code a green staging run already tested (job tested). */
const NOT_TESTED = "needs.tested.outputs.tested != 'yes'";
/** (fork) The full tier's jobs: after job tested, skipped when it answered yes. */
const FULL_JOB_IF = `    needs: [tested]\n    if: \${{ !cancelled() && ${NOT_TESTED} && (${FULL_TIER}) }}\n`;
/** (fork) A feature/** push whose branch has no open pull request (job open-pr), the quick tier's other trigger. */
const FEATURE_PUSH = "needs.open-pr.result != 'skipped' && needs.open-pr.outputs.covered != 'yes'";
/** The ci.yml jobs a local step mirrors: its own and `alsoIn`. */
const jobsOf = (l) => [l.ci.job, ...(l.alsoIn || [])];

/** ci.yml's smoke run block as smoke() in tools/ci.mjs mirrors it (lines trimmed, comments dropped). */
const SMOKE_CI_RUN = [
  'node server/index.js > server.log 2>&1 &',
  'pid=$!',
  'ok=',
  'for i in $(seq 1 30); do',
  'if curl -fsS http://127.0.0.1:3000/healthz; then ok=1; break; fi',
  'sleep 1',
  'done',
  'echo',
  '[ -n "$ok" ] || { cat server.log; exit 1; }',
  'curl -fsS -o index.out http://127.0.0.1:3000/',
  "grep -qi '<html' index.out",
  'curl -fsS -o /dev/null http://127.0.0.1:3000/vendor/pixi.min.js',
  'node tools/doctor.mjs || true',
  'kill $pid || true',
];

test('every ci.yml step is mirrored by a tools/ci.mjs step or skipped on purpose, and none is invented', () => {
  const ciSteps = Object.entries(workflow.jobs).flatMap(([job, j]) => j.steps.map((s) => ({ job, ...s })));
  assert.ok(ciSteps.length >= 6, 'ci.yml was read');
  const mirror = (s) => STEPS.find((l) => jobsOf(l).includes(s.job) && l.ci.name === s.name);
  const unknown = ciSteps.filter((s) => !isSkippedCiStep(s) && !mirror(s));
  assert.deepEqual(unknown.map((s) => `${s.job}: ${s.name || s.uses}`), [], 'ci.yml steps tools/ci.mjs does not run');
  for (const l of STEPS) {
    for (const job of jobsOf(l)) assert.ok(ciSteps.some((s) => s.job === job && s.name === l.ci.name), `${l.id} mirrors no ci.yml step (${job}: ${l.ci.name})`);
  }
  for (const k of SKIPPED_CI_STEPS) assert.ok(ciSteps.some((s) => isSkippedCiStep(s) && (k.uses ? s.uses?.startsWith(k.uses) : s.name === k.name)), `stale skip ${k.uses || k.name}`);
  // the local order is the workflow's (job test, job quick, then job tooling; a step two jobs share counts once)
  const order = [...new Set(ciSteps.filter((s) => !isSkippedCiStep(s)).map((s) => mirror(s).id))];
  assert.deepEqual(order, STEPS.map((s) => s.id));
});

test('the commands match ci.yml: the run lines, the npm scripts ci.yml calls, the smoke script, the job env, no step config', () => {
  const run = (job, name) => workflow.jobs[job].steps.find((s) => s.name === name).run;
  for (const l of STEPS) {
    const r = run(l.ci.job, l.ci.name);
    if (l.npm) {
      assert.equal(r, `npm run ${l.npm}`, l.id);
      assert.equal(pkg.scripts[l.npm], l.describe, `package.json script ${l.npm} is what ${l.id} runs`);
    } else if (l.id !== 'smoke') assert.equal(r, l.ciArgs ? `${l.describe} ${l.ciArgs}` : l.describe, l.id);
    // a step two jobs share is the same step in both
    for (const job of l.alsoIn || []) assert.equal(run(job, l.ci.name), r, `${l.id}: job ${job} runs it the same way as job ${l.ci.job}`);
  }
  const smokeRun = run('test', STEPS.find((s) => s.id === 'smoke').ci.name);
  const urls = [...smokeRun.matchAll(/http:\/\/127\.0\.0\.1:3000([^\s;]*)/g)].map((m) => m[1] || '/');
  assert.deepEqual([...new Set(urls)].sort(), [...SMOKE_PATHS].sort());
  // The whole smoke script, comments and indentation aside: any edit to it (the wait loop, the page check, …) fails
  // here, so that smoke() in tools/ci.mjs is looked at and this copy updated with it.
  const normalized = smokeRun.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(normalized, SMOKE_CI_RUN, "ci.yml's smoke step changed: update smoke() in tools/ci.mjs and SMOKE_CI_RUN");
  // job env: ci.yml's job test env is CI_TEST_ENV plus the matrix's shard, job quick's CI_TEST_ENV; any other job has
  // none (stepEnv gives the tooling steps nothing)
  for (const [job, j] of Object.entries(workflow.jobs)) {
    assert.deepEqual(j.env, job === 'test' ? { ...CI_TEST_ENV, ...CI_SHARD_ENV } : TEST_JOBS.includes(job) ? CI_TEST_ENV : {}, `env of job ${job}`);
  }
  // per-step config (env, if, continue-on-error, working-directory, with, …) on a mirrored step is not mirrored
  for (const l of STEPS) {
    for (const job of jobsOf(l)) {
      const s = workflow.jobs[job].steps.find((x) => x.name === l.ci.name);
      assert.deepEqual(s.other || [], [], `${l.id} (${job}): ci.yml step keys tools/ci.mjs does not mirror`);
      assert.ok(!s.shell || l.id === 'smoke', `${l.id}: shell: ${s.shell}`);
    }
  }
  assert.equal(pkg.scripts.ci, 'node tools/ci.mjs');
});

test('the full Golden check runs independently once on Ubuntu / Node 22 and cannot update or hide differences', () => {
  const golden = workflow.jobs.golden;
  assert.ok(golden, 'ci.yml must have a separate golden job');
  assert.deepEqual(golden.env, {});
  assert.deepEqual(golden.steps, [
    { uses: workflow.jobs.test.steps[0].uses },
    { uses: workflow.jobs.test.steps[1].uses, other: ['with'] },
    { name: 'Install (npm ci → postinstall copies public/vendor)', run: 'npm ci --no-audit --no-fund' },
    { name: 'Full Golden regression check', run: 'npm run golden' },
  ]);
  // The small workflow reader deliberately ignores job settings and nested action inputs: pin this job's here.
  const jobText = workflowText.match(/^  golden:\n((?:\n| {4}[^\n]*\n)*)/m)?.[1];
  assert.ok(jobText, 'golden job settings were read');
  assert.match(jobText, /^    runs-on: ubuntu-latest$/m);
  assert.match(jobText, /^    timeout-minutes: 15$/m);
  assert.match(jobText, /^          node-version: 22$/m);
  assert.match(jobText, /^          cache: npm$/m);
  // (fork) the full tier only, like the test shards (GitHub #43); feature/** pushes get the fast subset instead
  assert.ok(jobText.includes(FULL_JOB_IF), jobText);
  assert.doesNotMatch(jobText, /^\s*(strategy|continue-on-error|defaults|env):/m);
  assert.equal(pkg.scripts.golden, 'node tools/golden.mjs');
  assert.deepEqual(STEPS.map((s) => s.id), ['setup', 'test', 'smoke', 'quick', 'guards', 'lint', 'imports', 'typecheck']);
});

test('the separate Golden skip is scoped to its job, step name and unfiltered comparison command', () => {
  const step = { job: 'golden', name: 'Full Golden regression check', run: 'npm run golden' };
  assert.equal(isSkippedCiStep(step), true);
  for (const changed of [
    { ...step, job: 'test' }, { ...step, job: 'tooling' }, { ...step, job: undefined },
    { ...step, name: 'Another check' }, { ...step, run: undefined },
    { ...step, run: 'npm run golden:update' }, { ...step, run: 'npm run golden -- --fast' },
    { ...step, run: 'npm run golden -- --family roster' }, { ...step, run: 'npm run golden || true' },
    { job: 'golden', name: 'Another check', run: 'node --test' },
  ]) assert.equal(isSkippedCiStep(changed), false, JSON.stringify(changed));
});

test('npm test runs every test file and nothing else under test/: no helper, no child-process entry, no Forge fixture', () => {
  // `npm test` is tools/test-run.mjs, which runs node --test over TEST_FILES (test/test-run.test.js checks that side:
  // SHARD unset is the whole suite, SHARD=n is one shard of it)
  assert.equal(pkg.scripts.test, 'node tools/test-run.mjs');
  assert.equal(STEPS.find((s) => s.id === 'test').describe, 'node tools/test-run.mjs');
  // what Node's test runner expands them to (the same glob, node_modules left out the way --test leaves it out)
  const picked = tier.testFiles();
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  const underTest = walk('test');
  const tests = [...underTest, ...walk('plugins/_template')].filter((f) => f.endsWith('.test.js'));
  assert.deepEqual(picked, [...tests].sort());
  assert.ok(!picked.some((f) => /^test\/(fixtures|helpers)\/|\/fixtures\//.test(f)), 'a fixture or helper would run as a test');
  // (fork, 2026-11-11) test/shelved/: tests of shelved features (*.shelved.js), run by hand only (test/shelved/README.md)
  assert.ok(!picked.some((f) => f.startsWith('test/shelved/')), 'a shelved test would run');
  // every other module under test/ is imported by the tests (or is untrusted bait): one that uses node:test is a test
  // file the globs miss — name it *.test.js
  for (const f of underTest.filter((x) => /\.[cm]?js$/.test(x) && !picked.includes(x) && !x.startsWith('test/shelved/'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /['"]node:test['"]/, `${f} uses node:test but npm test does not run it`);
  }
});

test('the test matrix runs every shard exactly once, on both systems, for node 22', () => {
  const matrix = parseMatrix(workflowText);
  assert.deepEqual(Object.keys(matrix), ['test'], 'only the test job is a matrix');
  const m = matrix.test;
  // The shard numbers, not the count: a matrix that listed [0, 1, 3] would run three quarters of the suite and stay
  // green — the table's own guard (test/ci-shards.test.js) only proves the partition inside ci-shards.json.
  assert.deepEqual((m.shard ?? []).map(Number), [...Array(SHARD_COUNT).keys()], 'matrix.shard must list 0..SHARD_COUNT-1 once each');
  assert.deepEqual(m.os, ['ubuntu-latest', 'windows-latest']);
  assert.deepEqual((m.node ?? []).map(Number), [22], 'the full suite runs on node 22; node 24 has its own lane');
  // the job hands its shard to tools/test-run.mjs, which is what turns the number into files
  assert.equal(workflow.jobs.test.env.SHARD, '${{ matrix.shard }}');
  // the node 24 lane is a job of its own, with the guards and without the suite
  assert.ok(workflow.jobs.node24, 'ci.yml has the node 24 lane');
  assert.deepEqual(workflow.jobs.node24.env, {}, 'the node 24 lane needs no job env');
  assert.ok(workflow.jobs.node24.steps.some((s) => s.run === 'npm run test:guards'), 'the node 24 lane runs the guards');
  assert.ok(!workflow.jobs.node24.steps.some((s) => s.run === 'npm run test'), 'the node 24 lane does not run the suite');
});

test('the matrix reader: flow lists, block lists, include/exclude left out, other jobs ignored', () => {
  const yml = [
    'name: X', 'jobs:', '  a:', '    runs-on: x', '    strategy:', '      fail-fast: false', '      matrix:',
    '        os: [ubuntu-latest, windows-latest]', '        node: [22]', "        shard: ['0', 1]", '        extra:',
    '          - one', '          - "two"', '        include:', '          - os: z', '    steps:', '      - run: x',
    '  b:', '    steps:', '      - run: y',
  ].join('\r\n');
  assert.deepEqual(parseMatrix(yml), {
    a: { os: ['ubuntu-latest', 'windows-latest'], node: ['22'], shard: ['0', '1'], extra: ['one', 'two'] },
  });
  assert.deepEqual(parseMatrix('name: no jobs\n'), {});
  assert.deepEqual(parseMatrix('jobs:\n  a:\n    steps:\n      - run: x\n'), {}, 'a job without a matrix is left out');
});

test('the workflow reader: jobs, flat env, named and uses steps, run blocks; comments and nested blocks skipped, other step keys named', () => {
  const yml = [
    'name: X', 'on:', '  push:', 'jobs:', '  a:', '    runs-on: x', '    env:', "      K: '1'", '      L: "two"', '    steps:',
    '      - uses: actions/checkout@v7', '      - uses: actions/setup-node@v7', '        with:', '          node-version: 22',
    '      # a comment', '      - name: One', '        if: always()', '        run: echo 1', '        env:', '          X: 1',
    '      - name: Block', '        shell: bash', '        run: |',
    '          a', '', '            b', '          c', '  b:', '    steps:', '      - run: x', 'other: 1', '  ignored: 2',
  ].join('\r\n');
  assert.deepEqual(parseWorkflow(yml), {
    jobs: {
      a: { env: { K: '1', L: 'two' }, steps: [
        { uses: 'actions/checkout@v7' }, { uses: 'actions/setup-node@v7', other: ['with'] }, { name: 'One', run: 'echo 1', other: ['if', 'env'] },
        { name: 'Block', shell: 'bash', run: 'a\n\n  b\nc' },
      ] },
      b: { env: {}, steps: [{ run: 'x' }] },
    },
  });
  assert.deepEqual(parseWorkflow('name: no jobs\n'), { jobs: {} });
});

test('arguments: --keep-going, --only (comma list, repeated, = form) in workflow order, --list, --help; bad ones throw', () => {
  assert.deepEqual(parseArgs([]), { keepGoing: false, only: null, quick: false, list: false, help: false });
  assert.deepEqual(parseArgs(['-k', '--only', 'lint,test', '--only=smoke']), { keepGoing: true, only: ['lint', 'test', 'smoke'], quick: false, list: false, help: false });
  assert.equal(parseArgs(['--quick']).quick, true);
  assert.deepEqual(selectSteps(['lint', 'test', 'smoke']).map((s) => s.id), ['test', 'smoke', 'lint']);
  // the tiers: the full one by default (the whole suite), the quick one with --quick (the quick tests instead)
  assert.deepEqual(selectSteps(null).map((s) => s.id), ['setup', 'test', 'smoke', 'guards', 'lint', 'imports', 'typecheck']);
  assert.deepEqual(selectSteps(null, true).map((s) => s.id), ['setup', 'smoke', 'quick', 'lint', 'imports', 'typecheck']);
  assert.deepEqual(selectSteps(['quick'], false).map((s) => s.id), ['quick'], '--only names any step');
  assert.equal(parseArgs(['--list']).list, true);
  assert.equal(parseArgs(['-h']).help, true);
  assert.throws(() => parseArgs(['--only', 'golden']), /unknown step "golden"/);
  assert.throws(() => parseArgs(['--only']), /needs step names/);
  assert.throws(() => parseArgs(['--fast']), /unknown option --fast/);
});

test("env: the job test steps get ci.yml's env for unset keys only; the tooling steps get the caller's env as is", () => {
  const test_ = STEPS.find((s) => s.id === 'test');
  const lint = STEPS.find((s) => s.id === 'lint');
  assert.deepEqual(stepEnv(test_, { PATH: 'p', SP_E2E: '1' }), { PATH: 'p', SP_E2E: '1', SP_REAL_E2E: '0', RENDER_E2E: '0', NO_COLOR: '1' });
  assert.deepEqual(stepEnv(lint, { PATH: 'p' }), { PATH: 'p' });
  assert.equal(stepEnv(STEPS.find((s) => s.id === 'quick'), {}).SP_E2E, '0', 'job quick has the same env');
});

test("the workflow's tiers: the full suite in 4 shards on every OS, the quick tier and the two summary checks", () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  /** One job block of ci.yml: from `  <id>:` to the blank line before the next job (or its comment). */
  const job = (id) => { const at = yml.indexOf(`\n  ${id}:\n`); assert.ok(at >= 0, id); const m = /\n\n {2}(?=[#\w])/.exec(yml.slice(at + 1)); return yml.slice(at, m ? at + 1 + m.index : undefined); };
  // (fork, 2026-12-12) push runs: dev-0.2 and staging (full tier), feature/** (quick tier + fast Golden); pull requests
  // and runs by hand as upstream has them
  assert.match(yml, /\non:\n {2}push:\n {4}branches: \[dev-0.2, staging, 'feature\/\*\*'\]\n {2}pull_request:\n {2}workflow_dispatch:\n/);
  const test_ = job('test');
  assert.match(test_, /shard: \[0, 1, 2, 3\]/);
  assert.match(test_, /SHARD: \$\{\{ matrix\.shard \}\}/);
  for (const id of ['test', 'node24', 'golden']) assert.ok(job(id).includes(FULL_JOB_IF), `${id}: the full tier's condition`);
  const PR_QUICK = "(github.event_name == 'pull_request' && github.base_ref != 'dev-0.2')";
  assert.ok(job('quick').includes(`needs: [open-pr]\n    if: \${{ !cancelled() && (${PR_QUICK} || (${FEATURE_PUSH})) }}`), job('quick'));
  assert.match(job('full'), /name: full CI\n {4}needs: \[tested, test, node24, golden, tooling\]/);
  assert.ok(job('full').includes(`if: \${{ !cancelled() && (${FULL_TIER}) }}`), job('full'));
  assert.match(job('quick-ci'), /name: quick CI\n {4}needs: \[open-pr, quick, golden-fast, tooling\]/);
  assert.ok(job('quick-ci').includes(`if: \${{ !cancelled() && (${PR_QUICK} || (${FEATURE_PUSH})) }}`), job('quick-ci'));
  // a pull request's quick CI is quick + tooling, as before; a feature push's also needs the fast Golden subset
  assert.ok(job('quick-ci').includes('test "${{ needs.quick.result }}" = success && test "${{ needs.tooling.result }}" = success && { test "${{ github.event_name }}" = pull_request || test "${{ needs.golden-fast.result }}" = success; }'));
  // tooling runs in both tiers, except on a feature push whose pull request runs CI already and on a dev-0.2 push a
  // green staging run already tested
  assert.ok(job('tooling').includes(`needs: [open-pr, tested]\n    if: \${{ !cancelled() && needs.open-pr.outputs.covered != 'yes' && ${NOT_TESTED} }}`), job('tooling'));
});

test('(fork) dev-0.2 pushes: job tested runs there only, read-only, never red; full CI passes on its yes with the link', () => {
  const yml = workflowText;
  const job = (id) => { const at = yml.indexOf(`\n  ${id}:\n`); assert.ok(at >= 0, id); const m = /\n\n {2}(?=[#\w])/.exec(yml.slice(at + 1)); return yml.slice(at, m ? at + 1 + m.index : undefined); };
  const t = job('tested');
  assert.ok(t.includes("    if: github.event_name == 'push' && github.ref == 'refs/heads/dev-0.2'\n"), 'dev-0.2 pushes only: pull requests, runs by hand, staging and feature pushes are unchanged');
  assert.match(t, /\n {4}continue-on-error: true\n/, 'a broken look-up leaves the output empty (= the full tier), not a red run');
  assert.match(t, /\n {4}permissions:\n {6}actions: read\n {6}contents: read\n {4}outputs:/, 'read-only token');
  assert.match(t, /\n {6}tested: \$\{\{ steps\.staging\.outputs\.tested \}\}\n {6}run_url: \$\{\{ steps\.staging\.outputs\.run_url \}\}\n/);
  assert.deepEqual(workflow.jobs.tested.steps.at(-1), { name: 'Look for a green staging run of this code', run: 'node tools/ci-already-tested.mjs', other: ['id', 'env'] });
  assert.doesNotMatch(t, /\b(gh (pr|issue|run) (create|edit|close|merge|comment|rerun)|write|git push)\b/, 'read-only');
  assert.equal(isSkippedCiStep({ job: 'tested', name: 'Look for a green staging run of this code', run: 'x' }), true);
  // the summary check: green on yes (naming the staging run), else every job of the full tier as before
  const full = job('full');
  assert.ok(full.includes('TESTED: ${{ needs.tested.outputs.tested }}') && full.includes('STAGING_RUN: ${{ needs.tested.outputs.run_url }}'), full);
  assert.ok(full.includes('if [ "$TESTED" = yes ]; then echo "already tested on staging: $STAGING_RUN"; exit 0; fi\n'), full);
  assert.ok(full.includes('test "${{ needs.test.result }}" = success && test "${{ needs.node24.result }}" = success && test "${{ needs.golden.result }}" = success && test "${{ needs.tooling.result }}" = success'), full);
  // check names stay what the rulesets require
  assert.match(full, /\n {4}name: full CI\n/);
  assert.match(job('quick-ci'), /\n {4}name: quick CI\n/);
});

test('(fork) ci-already-tested: same tree or changelog-only diff skips; any other file, no green run or an error runs the full tier', async () => {
  const run = (sha, at, more = {}) => ({ id: Number(at), head_sha: sha, html_url: `https://x/runs/${at}`, event: 'push', head_branch: 'staging', status: 'completed', conclusion: 'success', created_at: `2026-12-1${at}T00:00:00Z`, ...more });
  const greenJobs = async () => [{ name: 'test (ubuntu-latest, node 22, shard 0)', conclusion: 'success' }, { name: 'full CI', conclusion: 'success' }];
  const io = (runs, diffs, jobs = greenJobs) => ({ listRuns: async () => runs, diffNames: (sha) => { if (diffs[sha] instanceof Error) throw diffs[sha]; return diffs[sha]; }, runJobs: jobs });
  // the changelog files: the release's fold (FORK-CHANGELOG.md, changes/) and Fish Edition's (CHANGELOG*.md at the root)
  for (const f of ['FORK-CHANGELOG.md', 'CHANGELOG.md', 'CHANGELOG.en.md', 'changes/a.md', 'changes/README.md']) assert.equal(ci.isChangelogFile(f), true, f);
  for (const f of ['docs/CHANGELOG.md', 'server/index.js', 'fish-edition/CHANGELOG.md', 'FORK-CHANGELOG.txt', 'changes.md', '.github/workflows/ci.yml']) assert.equal(ci.isChangelogFile(f), false, f);
  // identical tree → skip, naming the run
  let r = await ci.alreadyTested(io([run('aaa', 2)], { aaa: [] }));
  assert.deepEqual([r.tested, r.run], [true, { id: 2, url: 'https://x/runs/2', sha: 'aaa' }]);
  assert.match(r.why, /the same tree .*https:\/\/x\/runs\/2/);
  // changelog-only diff (the release's fold commit) → skip
  r = await ci.alreadyTested(io([run('aaa', 2)], { aaa: ['FORK-CHANGELOG.md', 'changes/x.md', 'CHANGELOG.en.md'] }));
  assert.equal(r.tested, true);
  assert.match(r.why, /apart from 3 changelog files/);
  // any other file → full tier
  r = await ci.alreadyTested(io([run('aaa', 2)], { aaa: ['FORK-CHANGELOG.md', 'server/index.js'] }));
  assert.deepEqual([r.tested, r.run], [false, null]);
  assert.match(r.why, /1 other file differ \(server\/index\.js\)/);
  // the newest run differs, an older green one is the same code → skip with the older one
  r = await ci.alreadyTested(io([run('new', 3), run('old', 1)], { new: ['shared/x.js'], old: ['changes/y.md'] }));
  assert.deepEqual([r.tested, r.run?.sha], [true, 'old']);
  // no green staging run: none at all, or only red / cancelled / running ones, other branches, pull requests
  for (const runs of [[], [run('aaa', 2, { conclusion: 'failure' }), run('aaa', 3, { conclusion: 'cancelled' }), run('aaa', 4, { status: 'in_progress', conclusion: null }), run('aaa', 5, { head_branch: 'dev-0.2' }), run('aaa', 6, { event: 'pull_request' })]]) {
    r = await ci.alreadyTested(io(runs, { aaa: [] }));
    assert.equal(r.tested, false);
    assert.match(r.why, /no green full CI run on staging/);
  }
  // a green run whose full CI job did not pass (or is missing) does not count
  for (const jobs of [async () => [{ name: 'full CI', conclusion: 'skipped' }], async () => [{ name: 'other', conclusion: 'success' }]]) {
    assert.equal((await ci.alreadyTested(io([run('aaa', 2)], { aaa: [] }, jobs))).tested, false);
  }
  // API errors → full tier: the run list, the jobs; a failed git diff rules out that run only
  r = await ci.alreadyTested({ listRuns: async () => { throw new Error('GitHub API 403'); }, diffNames: () => [], runJobs: greenJobs });
  assert.deepEqual([r.tested, r.run], [false, null]);
  assert.match(r.why, /could not list the staging runs \(GitHub API 403\)/);
  r = await ci.alreadyTested(io([run('aaa', 2)], { aaa: [] }, async () => { throw new Error('GitHub API 500'); }));
  assert.equal(r.tested, false);
  assert.match(r.why, /jobs could not be read \(GitHub API 500\)/);
  r = await ci.alreadyTested(io([run('aaa', 2)], { aaa: new Error('git fetch exit 128') }));
  assert.equal(r.tested, false);
  assert.match(r.why, /diff failed \(git fetch exit 128\)/);
  // candidates: newest first, one per commit, capped
  const many = Array.from({ length: 15 }, (_, i) => run(`s${i % 12}`, String(i).padStart(2, '0')));
  const c = ci.candidateRuns(many);
  assert.equal(c.length, ci.MAX_CANDIDATES);
  assert.equal(new Set(c.map((x) => x.head_sha)).size, c.length);
  assert.ok(c.every((x, i) => i === 0 || String(c[i - 1].created_at) >= String(x.created_at)));
});

test('(fork) feature/** pushes: open-pr looks up a pull request read-only, golden-fast compares the fast subset', () => {
  const yml = workflowText;
  const job = (id) => { const at = yml.indexOf(`\n  ${id}:\n`); assert.ok(at >= 0, id); const m = /\n\n {2}(?=[#\w])/.exec(yml.slice(at + 1)); return yml.slice(at, m ? at + 1 + m.index : undefined); };
  const pr = job('open-pr');
  // only feature pushes; read-only on pull requests; a failed lookup is "no pull request" (the push run then runs)
  assert.ok(pr.includes("if: github.event_name == 'push' && startsWith(github.ref, 'refs/heads/feature/')"), pr);
  assert.match(pr, /permissions:\n {6}pull-requests: read\n/);
  assert.match(pr, /covered: \$\{\{ steps\.pr\.outputs\.covered \}\}/);
  assert.ok(pr.includes('pulls?state=open&head=$GITHUB_REPOSITORY_OWNER:$GITHUB_REF_NAME'), 'same-repository pull requests from this branch');
  assert.match(pr, /n=0;; esac/);
  assert.doesNotMatch(pr, /\b(gh (pr|issue|run) (create|edit|close|merge|comment|rerun)|write)\b/, 'read-only');
  // the workflow's own token stays read-only for contents
  assert.match(yml, /\npermissions:\n {2}contents: read\n/);
  const gf = workflow.jobs['golden-fast'];
  assert.deepEqual(gf.steps, [
    { uses: workflow.jobs.test.steps[0].uses },
    { uses: workflow.jobs.test.steps[1].uses, other: ['with'] },
    { name: 'Install (npm ci → postinstall copies public/vendor)', run: 'npm ci --no-audit --no-fund' },
    { name: 'Fast Golden regression check', run: 'npm run golden:fast' },
  ]);
  assert.equal(pkg.scripts['golden:fast'], 'node tools/golden.mjs --fast');
  assert.ok(job('golden-fast').includes(`needs: [open-pr]\n    if: \${{ !cancelled() && ${FEATURE_PUSH} }}`));
  // the local CI knows both steps as GitHub's own (skipped on purpose)
  assert.equal(isSkippedCiStep({ job: 'golden-fast', name: 'Fast Golden regression check', run: 'npm run golden:fast' }), true);
  assert.equal(isSkippedCiStep({ job: 'golden-fast', name: 'Fast Golden regression check', run: 'npm run golden:update' }), false);
  assert.equal(isSkippedCiStep({ job: 'open-pr', name: 'Look for an open pull request from this branch', run: 'x' }), true);
});

test('test-tier: --quick leaves out the slow files (each of them a test file), --shard k/n; bad arguments throw', () => {
  const files = tier.testFiles();
  assert.deepEqual(tier.SLOW_TEST_FILES, [...new Set(tier.SLOW_TEST_FILES)].sort(), 'sorted, no duplicates');
  for (const f of tier.SLOW_TEST_FILES) assert.ok(files.includes(f), `${f} is not a test file (renamed or removed?)`);
  const quick = tier.selectFiles(files, true);
  assert.equal(quick.length, files.length - tier.SLOW_TEST_FILES.length);
  assert.ok(!quick.includes('test/match/fullmatch-coop.test.js') && quick.includes('test/ci.test.js'));
  assert.deepEqual(tier.selectFiles(files, false), files);
  assert.deepEqual(tier.parseArgs([]), { quick: false, shard: null, help: false });
  assert.deepEqual(tier.parseArgs(['--quick', '--shard', '2/3']), { quick: true, shard: { index: 2, total: 3 }, help: false });
  assert.deepEqual(tier.parseArgs(['--shard=1/1']).shard, { index: 1, total: 1 });
  for (const bad of [['--shard', '0/3'], ['--shard', '4/3'], ['--shard'], ['--shard', 'x']]) assert.throws(() => tier.parseArgs(bad), /--shard needs k\/n/);
  assert.throws(() => tier.parseArgs(['--fast']), /unknown option --fast/);
  // the warning about a slow file outside the list
  const ms = new Map([['test/ui/a.test.js', 25_000], ['test/ui/b.test.js', 3_000], [tier.SLOW_TEST_FILES[0], 90_000]]);
  assert.deepEqual(tier.slowUnlisted(ms), [{ file: 'test/ui/a.test.js', s: 25 }]);
});

test('summary: one row per step (status, name, duration, note), the failed steps named; durations', () => {
  assert.equal(formatDuration(42.4), '42ms');
  assert.equal(formatDuration(1234), '1.2s');
  assert.equal(formatDuration(125_000), '2m05s');
  const s = formatSummary([
    { id: 'setup', status: 'ok', ms: 400 },
    { id: 'test', status: 'fail', ms: 61_000, note: 'exit 1' },
    { id: 'typecheck', status: 'not run' },
  ]);
  assert.equal(s, [
    '', '── ci summary ──',
    '  ok    setup        400ms',
    '  FAIL  test         1m01s  exit 1',
    '  -     typecheck',
    'FAILED: test', '',
  ].join('\n'));
  assert.match(formatSummary([{ id: 'lint', status: 'ok', ms: 1 }]), /all steps passed/);
});

test('the eslint and tsc entry points come from their package.json bin; a missing package says to run npm ci', () => {
  assert.ok(fs.existsSync(binPath('eslint', 'eslint')));
  assert.ok(fs.existsSync(binPath('typescript', 'tsc')));
  assert.throws(() => binPath('no-such-package-sp', 'x'), /npm ci/);
});

test('node tools/ci.mjs --list and a bad option run without npm (exit 0 / 2)', () => {
  const list = spawnSync(process.execPath, ['tools/ci.mjs', '--list'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  for (const s of STEPS) assert.match(list.stdout, new RegExp(`^${s.id} `, 'm'));
  const bad = spawnSync(process.execPath, ['tools/ci.mjs', '--only', 'nope'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown step "nope"/);
});


test('local CI clears residual shard and JUnit settings before invoking the full test runner', () => {
  const base = { PATH: 'p', SHARD: '2', JUNIT: 'unexpected.xml' };
  const env = stepEnv(STEPS.find(s => s.id === 'test'), base);
  assert.equal(Object.hasOwn(env, 'SHARD'), false);
  assert.equal(Object.hasOwn(env, 'JUNIT'), false);
  assert.equal(env.PATH, 'p');
  assert.equal(base.SHARD, '2', 'the caller environment is unchanged');
});


test('the local CI dispatcher executes its declared guard and full-test commands', async () => {
  for (const id of ['guards', 'test']) {
    const step = STEPS.find(s => s.id === id), env = { NO_COLOR: '1' };
    let invoked = false;
    const result = await runStep(step, env, async (args, childEnv) => {
      invoked = true;
      assert.deepEqual(args, step.describe.slice('node '.length).split(' '));
      assert.equal(childEnv, env);
      return 0;
    });
    assert.equal(invoked, true, id);
    assert.equal(result, 0);
  }
});
