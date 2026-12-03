#!/usr/bin/env node
// (fork) rlbot #197 I10: does a bot profile stay inside its prep-time budget? Reads a `botbench --jobs 1 --json F` file
// (run it with one job, or the CPU numbers include other matches) and prints prep CPU per match, p50 and p95 per prep
// against the budget. A script, not CI. Budget (Fish, 2026-11-25): about 3x evobot's measured prep time:
// 16 s CPU a match, p50 0.9 s, p95 5.3 s (fish-edition/ai-players/README.md).
//   node tools/bot-prep-budget.mjs bench.json [--budget-match 16] [--budget-p50 0.9] [--budget-p95 5.3]
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const file = args.find((a, i) => !a.startsWith('--') && !String(args[i - 1] ?? '').startsWith('--'));
if (!file) { console.error('usage: node tools/bot-prep-budget.mjs bench.json [--budget-match S] [--budget-p50 S] [--budget-p95 S]'); process.exit(2); }
const budget = { match: opt('budget-match', 16), p50: opt('budget-p50', 0.9), p95: opt('budget-p95', 5.3) };

export function pct(xs, p) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

const matches = JSON.parse(fs.readFileSync(file, 'utf8'));
const byConfig = new Map();
for (const m of matches) {
  const k = m.config ?? '?';
  if (!byConfig.has(k)) byConfig.set(k, []);
  byConfig.get(k).push(m);
}
let over = false;
for (const [config, ms] of byConfig) {
  const preps = ms.flatMap((m) => m.preps ?? []).map((p) => (p.cpu ?? 0) / 1000);
  const perMatch = ms.map((m) => (m.preps ?? []).reduce((a, p) => a + (p.cpu ?? 0), 0) / 1000);
  const row = { match: perMatch.reduce((a, b) => a + b, 0) / (perMatch.length || 1), p50: pct(preps, 50), p95: pct(preps, 95) };
  const flag = (v, b) => (v > b ? ' OVER' : '');
  if (row.match > budget.match || row.p50 > budget.p50 || row.p95 > budget.p95) over = true;
  console.log(`${config}: ${ms.length} matches, prep CPU a match ${row.match.toFixed(2)} s (budget ${budget.match}${flag(row.match, budget.match)}), p50 ${row.p50.toFixed(2)} s (${budget.p50}${flag(row.p50, budget.p50)}), p95 ${row.p95.toFixed(2)} s (${budget.p95}${flag(row.p95, budget.p95)})`);
}
process.exit(over ? 1 : 0);
