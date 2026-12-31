// tools/backfill-cc-leaderboard.mjs — (fork, GitHub #250) Idempotently backfill SPA-CC leaderboard entries
// from existing anonymous match records (.json / .json.gz) in logs/records/.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { CcLeaderboardStore, CC_LEADERBOARD_DEFAULT_PATH } from '../server/ccLeaderboard.js';
import { CC_DEFAULT_LIMIT } from '../shared/ccLeaderboard.js';

const gunzip = promisify(zlib.gunzip);

function parseArgs(argv) {
  const opts = {
    recordsDir: path.resolve('logs/records'),
    outFile: path.resolve(CC_LEADERBOARD_DEFAULT_PATH),
    limit: CC_DEFAULT_LIMIT,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--records' && argv[i + 1]) opts.recordsDir = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outFile = path.resolve(argv[++i]);
    else if (a === '--limit' && argv[i + 1]) opts.limit = Math.max(1, Math.min(1000, Number(argv[++i]) || CC_DEFAULT_LIMIT));
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function collectRecordFiles(dir) {
  const out = [];
  async function walk(cur) {
    let entries;
    try { entries = await fs.promises.readdir(cur, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.isFile() && (ent.name.endsWith('.json') || ent.name.endsWith('.json.gz'))) out.push(full);
    }
  }
  await walk(dir);
  return out;
}

async function readRecordFile(file) {
  const buf = await fs.promises.readFile(file);
  const raw = file.endsWith('.gz') ? await gunzip(buf) : buf;
  return JSON.parse(raw.toString('utf8'));
}

export async function runBackfill({ recordsDir, outFile, limit = CC_DEFAULT_LIMIT, dryRun = false }) {
  const store = new CcLeaderboardStore({ file: dryRun ? null : outFile, limit });
  if (dryRun) {
    try {
      const existing = new CcLeaderboardStore({ file: outFile, limit });
      store.data = existing.snapshot();
    } catch { /* ignore */ }
  }
  const files = await collectRecordFiles(recordsDir);
  let scanned = 0;
  let added = 0;
  let skipped = 0;
  let errors = 0;

  for (const file of files) {
    scanned++;
    try {
      const rec = await readRecordFile(file);
      const rel = path.relative(recordsDir, file).replace(/\\/g, '/');
      if (store.ingestRecord(rec, { id: `rec:${rel}` })) added++;
      else skipped++;
    } catch {
      errors++;
    }
  }

  if (!dryRun && added > 0) await store.flush();
  return { scanned, added, skipped, errors, outFile, dryRun };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  const res = await runBackfill(opts);
  console.log(`[cc-leaderboard:backfill] scanned=${res.scanned} added=${res.added} skipped=${res.skipped} errors=${res.errors}${res.dryRun ? ' (dry-run)' : ` -> ${res.outFile}`}`);
}
