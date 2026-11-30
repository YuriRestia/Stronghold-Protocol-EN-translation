#!/usr/bin/env node
// (Fish Edition) elov3: the SPA-CC grinder score of one bot (#124 level 3, #197's "elov3"; the rubric is fish-edition/spacc/grinder-definition.md).
//
//   node tools/elov3.mjs --bot ID|PROFILE.json [--seeds 200] [--seed S] [--jobs N] [--out DIR] [--only solo|coop|ULT|H5,H10,…] [--list]
//
// Plays the bot on every entry, the same seeds in every entry, through tools/botbench.mjs, and prints each entry's win rate (± 1 SD) and the
// total out of 1,000 (Fish, 2026-12-01: elov3 is the one score that tells players how strong a bot is): the plain Ultimate win rate solo × 100
// plus the plain Ultimate win rate of a team of 4 × 100, plus the SPA-CC sets. The 800 of the grinder doc's §4 that the sets share are split
// 50/50 between the solo list and the co-op list (§6), 8 sets each, so a set is worth 50: total = Σ weight × win rate, the SD of independent
// entries added in quadrature.
//
// Resumable (fish-edition/ incremental-experiments rule): with --out DIR each entry's result is written to DIR/<list>-<set>.json as soon as it
// is done, and a rerun with the same --bot/--seeds/--seed skips what is there. A PID lock (DIR/elov3.pid) keeps two runs apart.
// Cost: a solo match is about 20 CPU s, a co-op one about 55 (TODO.md "SPA-CC grinder"): 18 entries at 200 seeds is about 37.5 CPU h (10 solo + 27.5 co-op; about 5 h wall on 8 cores, 1.6 h on shark's 24 threads), so use shark for
// more than a few seeds, and --only for a quick look.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The sets of grinder-definition.md "Running a set" (kept equal to it by test/elov3.test.js). */
export const SET_RULES = Object.freeze({
  H5: 'ccSwift=1,ccForesight=1,ccDeepInfiltration=1,ccLowEfficiency=1,ccStrategyLate=1',
  H10: 'ccSwift=1,ccForesight=1,ccStrategyLate=2,ccUpgrade=1,ccDeepInfiltration=1,ccLowEfficiency=1,ccJunk=2,ccLastLine=1',
  F9: 'ccInvestorBench=2,ccUpgrade=2,ccDeepInfiltration=1,ccSwift=1,ccTier1Price=1,ccOzArts=1,ccLowEfficiency=1',
  C3: 'ccSpRecovery=1,ccVengeance=1,ccOzPhys=1',
  H15: 'ccSwift=1,ccForesight=1,ccStrategyLate=2,ccUpgrade=1,ccSpRecovery=1,ccBoss=1,ccDeepInfiltration=1,ccLowEfficiency=1,ccLastLine=1,ccJunk=2,ccOzArts=1,ccLockout=1,ccVengeance=1',
  H18: 'ccSwift=1,ccForesight=1,ccStrategyLate=2,ccTier1Price=1,ccUpgrade=2,ccSpRecovery=1,ccBoss=1,ccLeaderDr=1,ccDeepInfiltration=1,ccLowEfficiency=1,ccLastLine=1,ccJunk=2,ccLockout=1,ccFamiglia=1,ccVengeance=1',
  S5: 'ccInvestorBench=2,ccSwift=1,ccForesight=1,ccStrategyLate=2,ccTier1Price=1,ccLeaderDr=2,ccDeepInfiltration=1,ccLowEfficiency=1,ccLockout=3,ccFamiglia=1',
  S6: 'ccBoss=1,ccLeaderDr=1,ccLockout=1,ccPatriot=1,ccFamiglia=4,ccSpRecovery=3,ccVengeance=3,ccDelegation=3',
  CB2: 'ccBoss=1,ccPatriot=1',
  H10B: 'ccSwift=1,ccForesight=1,ccStrategyLate=2,ccUpgrade=1,ccDeepInfiltration=1,ccLowEfficiency=1,ccJunk=2,ccLastLine=1,ccBoss=1',
  CO10: 'ccSwift=1,ccForesight=1,ccStrategyLate=2,ccTier1Price=1,ccUpgrade=1,ccSpRecovery=1,ccBoss=1,ccJunk=1,ccPatriot=1',
  CO15: 'ccSwift=1,ccForesight=1,ccTier1Price=1,ccUpgrade=2,ccSpRecovery=1,ccBoss=1,ccLeaderDr=1,ccJunk=2,ccOzArts=1,ccOzPhys=1,ccLockout=1,ccFamiglia=1,ccVengeance=1',
});
export const LISTS = Object.freeze({
  solo: { config: 'solo:ABYSS', sets: ['H5', 'H10', 'F9', 'C3', 'H15', 'H18', 'S5', 'S6'] },
  coop: { config: 'coop4:ABYSS', sets: ['H5', 'H10', 'C3', 'S6', 'CB2', 'H10B', 'CO10', 'CO15'] },
});
export const MAX_SCORE = 1000;
/** The plain Ultimate entries (no rules), one per mode, 100 each; the sets share the rest. */
export const PLAIN = Object.freeze([{ list: 'solo', set: 'ULT', config: 'solo:ABYSS', weight: 100 }, { list: 'coop', set: 'ULT', config: 'coop4:ABYSS', weight: 100 }]);
/** Points one tag set is worth at a 100 % win rate: what the plain entries leave, split over every set of both lists. */
export const setWeight = () => (MAX_SCORE - PLAIN.reduce((n, e) => n + e.weight, 0)) / Object.values(LISTS).reduce((n, l) => n + l.sets.length, 0);

/** Every entry as { list, set, config, rules, weight }: the two plain ones first. */
export const entries = () => [
  ...PLAIN.map((e) => ({ ...e, rules: '' })),
  ...Object.entries(LISTS).flatMap(([list, l]) => l.sets.map((set) => ({ list, set, config: l.config, rules: SET_RULES[set].split(',').sort().join(','), weight: setWeight() }))),
];

/**
 * The score from the per-entry results `{ list, set, wins, n }` (entries without a result count as 0 wins of 0 and are listed as missing).
 * @returns {{ total: number, sd: number, max: number, rows: { list: string, set: string, n: number, wins: number, rate: number, sd: number, points: number }[], missing: string[] }}
 */
export function score(results) {
  const by = new Map(results.map((r) => [`${r.list}-${r.set}`, r]));
  let total = 0, variance = 0;
  const rows = [], missing = [];
  for (const e of entries()) {
    const r = by.get(`${e.list}-${e.set}`);
    if (!r || !(r.n > 0)) { missing.push(`${e.list}-${e.set}`); continue; }
    const p = r.wins / r.n, sdp = Math.sqrt(p * (1 - p) / r.n);
    total += e.weight * p; // points = weight × rate (rate in 0..1)
    variance += (e.weight * sdp) ** 2;
    rows.push({ list: e.list, set: e.set, n: r.n, wins: r.wins, rate: 100 * p, sd: 100 * sdp, points: e.weight * p });
  }
  return { total, sd: Math.sqrt(variance), max: MAX_SCORE, rows, missing };
}

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };

function runEntry(e, { bot, n, seed, jobs, tmp }) {
  const sel = fs.existsSync(bot) ? ['--profile', path.resolve(bot)] : ['--bot', bot];
  const out = path.join(tmp, `${e.list}-${e.set}.json`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/botbench.mjs'), '--configs', e.config, '--seeds', String(n), '--seed', String(seed),
    '--jobs', String(jobs), ...sel, ...(e.rules ? ['--rules', e.rules] : []), '--json', out, '--quiet'], { stdio: ['ignore', 'ignore', 'inherit'], cwd: ROOT });
  if (r.status !== 0) throw new Error(`botbench failed for ${e.list}-${e.set} (exit ${r.status})`);
  const rows = JSON.parse(fs.readFileSync(out, 'utf8'));
  const won = new Map();
  for (const row of rows) if (row.errors === 0 || row.errors == null) won.set(row.seed, won.get(row.seed) || !!row.victory);
  const errors = rows.filter((row) => row.errors > 0).length;
  return { list: e.list, set: e.set, n, wins: Array.from({ length: n }, (_, i) => (won.get(seed + i) ? 1 : 0)).reduce((a, b) => a + b, 0), errors };
}

export function format(s, { bot, seeds, seed }) {
  const lines = [`elov3 for ${bot}: ${seeds} seeds per entry from ${seed}`, ''];
  lines.push('list  set    n    wins   rate ± SD      points');
  for (const r of s.rows) lines.push(`${r.list.padEnd(5)} ${r.set.padEnd(5)} ${String(r.n).padStart(4)} ${String(r.wins).padStart(5)}  ${r.rate.toFixed(1).padStart(5)} ± ${r.sd.toFixed(1).padEnd(5)}  ${r.points.toFixed(1).padStart(6)}`);
  lines.push('', `elov3 = ${s.total.toFixed(0)} of ${s.max} (± ${s.sd.toFixed(0)})${s.missing.length ? `; ${s.missing.length} entries not run: ${s.missing.join(', ')}` : ''}`);
  return lines.join('\n');
}

async function main() {
  if (process.argv.includes('--list')) { for (const e of entries()) console.log(`${e.list}-${e.set}\t${e.config}\t${e.rules}`); return; }
  const bot = arg('bot');
  if (!bot) { console.error('usage: node tools/elov3.mjs --bot ID|PROFILE.json [--seeds 200] [--seed S] [--jobs N] [--out DIR] [--only solo|coop|ULT|H5,H10,…] [--list]'); process.exit(2); }
  const n = Number(arg('seeds', 200)), seed = Number(arg('seed', 417731));
  const jobs = Number(arg('jobs', Math.max(1, os.cpus().length - 1)));
  const only = arg('only', null)?.split(',');
  const pick = (e) => !only || only.includes(e.list) || only.includes(e.set) || only.includes(`${e.list}-${e.set}`);
  const dir = arg('out', null);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elov3-'));
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    const lock = path.join(dir, 'elov3.pid');
    if (fs.existsSync(lock)) { try { process.kill(Number(fs.readFileSync(lock, 'utf8')), 0); console.error('already running here'); process.exit(1); } catch { /* stale */ } }
    fs.writeFileSync(lock, String(process.pid));
    process.on('exit', () => { try { fs.rmSync(lock); } catch { /* gone */ } });
  }
  const key = { bot: path.basename(bot).replace(/\.json$/, ''), n, seed };
  const results = [];
  for (const e of entries().filter(pick)) {
    const file = dir ? path.join(dir, `${e.list}-${e.set}.json`) : null;
    if (file && fs.existsSync(file)) {
      const old = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (old.bot === key.bot && old.n === n && old.seed === seed && old.rules === e.rules) { results.push(old); console.error(`${e.list}-${e.set}: kept`); continue; }
    }
    console.error(`${e.list}-${e.set}: ${n} seeds…`);
    const r = { ...runEntry(e, { bot, n, seed, jobs, tmp }), ...key, rules: e.rules };
    if (file) fs.writeFileSync(file, JSON.stringify(r));
    results.push(r);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  const s = score(results);
  console.log(format(s, { bot: key.bot, seeds: n, seed }));
  if (results.some((r) => r.errors > 0)) console.error('warning: some matches had errors');
  if (dir) fs.writeFileSync(path.join(dir, 'elov3-total.json'), JSON.stringify(s, null, 1));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
