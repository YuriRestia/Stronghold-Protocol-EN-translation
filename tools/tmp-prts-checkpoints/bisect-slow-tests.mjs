#!/usr/bin/env node
// Temporary CI binary-search script to locate breaking commits for failing slow PRTS tests.
// Runs from /tmp so historical `git checkout --force <sha>` calls never remove the script.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = { autoWalkLo: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--auto-walk-lo') {
      out.autoWalkLo = true;
    } else if (k.startsWith('--')) {
      const name = k.slice(2);
      out[name] = argv[++i];
    }
  }
  return out;
}

function runGit(args, { allowFail = false } = {}) {
  const res = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return (res.stdout || '').trim();
}

function commitInfo(sha) {
  if (!sha) return null;
  const raw = runGit(['show', '-s', '--format=%H%n%cI%n%s', sha], { allowFail: true });
  if (!raw) return { sha, date: null, subject: null };
  const [fullSha, date, ...subjectParts] = raw.split(/\r?\n/);
  return { sha: fullSha || sha, date: date || null, subject: subjectParts.join(' ') || null };
}

function listLinearCommits(loSha, hiSha) {
  const loFull = runGit(['rev-parse', loSha]);
  const hiFull = runGit(['rev-parse', hiSha]);
  if (loFull === hiFull) return [loFull];
  const rest = runGit(['rev-list', '--first-parent', '--reverse', `${loFull}..${hiFull}`]);
  const list = [loFull];
  if (rest) {
    for (const line of rest.split(/\r?\n/)) {
      if (line.trim()) list.push(line.trim());
    }
  }
  if (list[list.length - 1] !== hiFull) {
    list.push(hiFull);
  }
  return list;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findIntroCommit(testName, testFile) {
  // Use a unique prefix of the test title to locate the earliest commit mentioning it.
  const needle = testName.slice(0, Math.min(testName.length, 42));
  const out = runGit(['log', '--reverse', '--format=%H', '-S', needle, '--', testFile], { allowFail: true });
  if (out) {
    const first = out.split(/\r?\n/).find((l) => l.trim());
    if (first) return first.trim();
  }
  // Fallback: shorter prefix before any comma or colon.
  const shortNeedle = testName.split(/[,:]/)[0].trim().slice(0, 32);
  if (shortNeedle && shortNeedle !== needle) {
    const out2 = runGit(['log', '--reverse', '--format=%H', '-S', shortNeedle, '--', testFile], { allowFail: true });
    if (out2) {
      const first2 = out2.split(/\r?\n/).find((l) => l.trim());
      if (first2) return first2.trim();
    }
  }
  return null;
}

function parseTapResults(tapText, targetNames) {
  const map = new Map();
  const lines = tapText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^(ok|not ok)\s+\d+\s+-\s+(.+?)(\s+#\s+.*)?$/.exec(lines[i]);
    if (!m) continue;
    const directive = m[3] || '';
    if (/#\s*(SKIP|TODO)\b/i.test(directive)) continue;
    const status = m[1] === 'ok' ? 'pass' : 'fail';
    const rawName = m[2].trim();
    if (!targetNames.includes(rawName)) continue;

    let excerpt = '';
    if (status === 'fail') {
      const yaml = [];
      let j = i + 1;
      if (j < lines.length && /^\s+---/.test(lines[j])) {
        j++;
        while (j < lines.length && !/^\s+\.\.\./.test(lines[j])) {
          yaml.push(lines[j].trim());
          j++;
        }
      }
      const errLines = yaml.filter((l) => /^(error:|code:|actual:|expected:|operator:|failureType:)/.test(l));
      excerpt = (errLines.length ? errLines : yaml.slice(0, 6)).join(' | ').slice(0, 500);
    }
    map.set(rawName, { status, excerpt });
  }
  return map;
}

function runTestsAtCommit(sha, testFile, testNames, cache) {
  const shortSha = sha.slice(0, 9);
  let byCommit = cache.get(sha);
  if (!byCommit) {
    byCommit = new Map();
    cache.set(sha, byCommit);
  }
  const needed = testNames.filter((t) => !byCommit.has(t));
  if (needed.length === 0) return byCommit;

  console.log(`[probe] checkout ${shortSha} for ${needed.length} test(s)`);
  runGit(['checkout', '--force', sha]);

  if (!fs.existsSync(testFile)) {
    for (const t of needed) byCommit.set(t, { status: 'missing', excerpt: 'test file missing at commit' });
    return byCommit;
  }

  const pattern = needed.map(escapeRegex).join('|');
  const res = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', '--test-concurrency=2', `--test-name-pattern=${pattern}`, testFile],
    { encoding: 'utf8', timeout: 240_000, maxBuffer: 64 * 1024 * 1024 },
  );

  const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
  if (res.error && res.error.code === 'ETIMEDOUT') {
    for (const t of needed) {
      byCommit.set(t, { status: 'error', excerpt: `timeout after 240s` });
    }
    console.log(`[probe] ${shortSha} TIMED OUT`);
    return byCommit;
  }

  const parsed = parseTapResults(combined, needed);
  for (const t of needed) {
    if (parsed.has(t)) {
      const r = parsed.get(t);
      byCommit.set(t, r);
      console.log(`  - ${r.status.toUpperCase()} | ${t.slice(0, 72)}${r.excerpt ? ` :: ${r.excerpt.slice(0, 140)}` : ''}`);
    } else {
      const errTail = (res.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 260);
      const isLoadError = res.status !== 0 && /ERR_|SyntaxError|ReferenceError|TypeError|Cannot find/i.test(combined);
      const entry = isLoadError
        ? { status: 'error', excerpt: errTail || `exit ${res.status}` }
        : { status: 'missing', excerpt: 'test not present in TAP output' };
      byCommit.set(t, entry);
      console.log(`  - ${entry.status.toUpperCase()} | ${t.slice(0, 72)} :: ${entry.excerpt.slice(0, 140)}`);
    }
  }
  return byCommit;
}

function writeOutputs(outBase, job, file, items) {
  const dir = path.dirname(outBase);
  fs.mkdirSync(dir, { recursive: true });
  const jsonPayload = { job, file, generatedAt: new Date().toISOString(), results: items };
  fs.writeFileSync(`${outBase}.json`, `${JSON.stringify(jsonPayload, null, 2)}\n`, 'utf8');

  const lines = [
    `# Slow-test bisect: ${job}`,
    '',
    `File: \`${file}\``,
    '',
    '| Test | Status | Last pass | First fail | Date | Subject | Excerpt |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const it of items) {
    const lp = it.lastPass?.sha ? `${it.lastPass.sha.slice(0, 9)}` : '—';
    const ff = it.firstFail?.sha ? `${it.firstFail.sha.slice(0, 9)}` : '—';
    const dt = it.firstFail?.date ? it.firstFail.date.slice(0, 10) : '—';
    const subj = (it.firstFail?.subject || '—').replace(/\|/g, '/');
    const exc = (it.failExcerpt || '—').replace(/\|/g, '/').replace(/\r?\n/g, ' ').slice(0, 180);
    lines.push(`| ${it.testName.replace(/\|/g, '/')} | ${it.status} | ${lp} | ${ff} | ${dt} | ${subj} | ${exc} |`);
  }
  lines.push('');
  fs.writeFileSync(`${outBase}.md`, `${lines.join('\n')}\n`, 'utf8');
}

function main() {
  const args = parseArgs(process.argv);
  const job = args.job || 'bisect';
  const testFile = args.file;
  const loSha = args.lo;
  const hiSha = args.hi;
  const outBase = (args.out || `/tmp/bisect-${job}`).replace(/\.(json|md)$/i, '');
  const testNames = JSON.parse(args.tests || '[]');
  const autoWalkLo = !!args.autoWalkLo;

  if (!testFile || !loSha || !hiSha || !testNames.length) {
    throw new Error('Usage: bisect-slow-tests.mjs --job <name> --file <testFile> --lo <sha> --hi <sha> --tests <jsonArray> --out <path> [--auto-walk-lo]');
  }

  const origRef = runGit(['rev-parse', 'HEAD']);
  const cache = new Map();
  const baseCommits = listLinearCommits(loSha, hiSha);
  console.log(`[bisect] job=${job} file=${testFile} baseCommits=${baseCommits.length} (${loSha}..${hiSha}) tests=${testNames.length} autoWalkLo=${autoWalkLo}`);

  // Build per-test state.
  const states = testNames.map((testName) => {
    let commits = baseCommits;
    let introSha = null;
    if (autoWalkLo) {
      introSha = findIntroCommit(testName, testFile);
      if (introSha) {
        commits = listLinearCommits(introSha, hiSha);
        console.log(`[intro] ${testName.slice(0, 60)} -> ${introSha.slice(0, 9)} (${commits.length} commits to ${hiSha.slice(0, 9)})`);
      }
    }
    return {
      testName,
      commits,
      introSha,
      loIdx: 0,
      hiIdx: commits.length - 1,
      loKnown: false,
      hiKnown: true, // Confirmed failing at hi by v2.6 CI history runs.
      probes: 0,
      status: 'pending',
      failExcerpt: '',
    };
  });

  try {
    // Check starting endpoints when --auto-walk-lo is enabled (detect always_failed_since_added).
    if (autoWalkLo) {
      const startGroups = new Map();
      for (const st of states) {
        const sha = st.commits[0];
        if (!startGroups.has(sha)) startGroups.set(sha, []);
        startGroups.get(sha).push(st);
      }
      for (const [sha, group] of startGroups.entries()) {
        const resMap = runTestsAtCommit(sha, testFile, group.map((g) => g.testName), cache);
        for (const st of group) {
          st.probes++;
          const r = resMap.get(st.testName);
          if (r?.status === 'pass') {
            st.loKnown = true;
          } else if (r?.status === 'fail') {
            st.status = 'always_failed_since_added';
            st.hiIdx = 0;
            st.failExcerpt = r.excerpt || '';
          } else {
            // Test missing or errored at intro commit; continue bisecting forward.
            st.loKnown = false;
          }
        }
      }
    } else {
      // Mark lo as confirmed passing from the v2.6 history matrix.
      for (const st of states) st.loKnown = true;
    }

    // Batched binary search loop.
    for (let round = 0; round < 32; round++) {
      const pending = states.filter((st) => st.status === 'pending' && st.loIdx + 1 < st.hiIdx);
      if (pending.length === 0) break;

      const byMidSha = new Map();
      for (const st of pending) {
        const midIdx = Math.floor((st.loIdx + st.hiIdx) / 2);
        const sha = st.commits[midIdx];
        if (!byMidSha.has(sha)) byMidSha.set(sha, []);
        byMidSha.get(sha).push({ st, midIdx });
      }

      // Probe the largest shared batch first so tests sharing commit arrays reuse one checkout/run.
      const batches = [...byMidSha.entries()].sort((a, b) => b[1].length - a[1].length);
      for (const [sha, batch] of batches) {
        const resMap = runTestsAtCommit(sha, testFile, batch.map((b) => b.st.testName), cache);
        for (const { st, midIdx } of batch) {
          st.probes++;
          const r = resMap.get(st.testName);
          if (r?.status === 'pass') {
            st.loIdx = midIdx;
            st.loKnown = true;
          } else if (r?.status === 'fail') {
            st.hiIdx = midIdx;
            st.failExcerpt = r.excerpt || st.failExcerpt;
          } else if (r?.status === 'missing') {
            // Treat missing as pre-introduction: search later commits.
            st.loIdx = midIdx;
          } else {
            // Treat load/timeout error as broken commit candidate (upper bound) with recorded excerpt.
            st.hiIdx = midIdx;
            st.failExcerpt = r?.excerpt || 'probe error';
          }
        }
      }
    }

    // Finalize statuses and enrich commit metadata.
    const finalResults = states.map((st) => {
      let status = st.status;
      if (status === 'pending') {
        status = st.loKnown ? 'found' : 'first_seen_failing';
      }
      const lastPassSha = status === 'found' ? st.commits[st.loIdx] : (st.loKnown ? st.commits[st.loIdx] : null);
      const firstFailSha = st.commits[st.hiIdx];
      return {
        file: testFile,
        testName: st.testName,
        status,
        introCommit: st.introSha ? commitInfo(st.introSha) : null,
        lastPass: lastPassSha ? commitInfo(lastPassSha) : null,
        firstFail: firstFailSha ? commitInfo(firstFailSha) : null,
        probes: st.probes,
        failExcerpt: st.failExcerpt,
      };
    });

    writeOutputs(outBase, job, testFile, finalResults);
    console.log(`[bisect] wrote ${outBase}.json and ${outBase}.md`);
  } finally {
    runGit(['checkout', '--force', origRef], { allowFail: true });
  }
}

main();
