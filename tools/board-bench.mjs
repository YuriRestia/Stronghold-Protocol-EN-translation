#!/usr/bin/env node
// (fork) T9: bench candidate endgame boards for the go-infinite tactic, one layout and one boss at a time.
//
//   node tools/board-bench.mjs make  --file candidates.json [--id board-bench] [--seeds-per-chunk 4] [--count 5] [--seed 920001] [--difficulty ABYSS]
//   node tools/board-bench.mjs table [--id board-bench]
//
// candidates.json: { "stage": "act1autochess_m03", "boss": "boss_5", "round": 14 (optional: the boss round),
//                    "candidates": [ { "name": "human-1", "board": [ { "chess", "row", "col", "dir"?, "items"? } ] }, … ] }
// Every candidate is a start state at the boss round's prep: shop level 6, every Alliance of the pool at the 999 cap (the
// go-infinite end state, funds do not matter), the board, no Funds. An arm "none" (no gifted board: the bot's own) is always
// added as the last candidate. `make` writes the scenarios and the compute job compute/local/jobs/<id>.json (one arm per
// candidate, the arms sharing seeds); `node tools/compute.mjs` runs it; `table` reads compute/out/<id>/<arm>/*.json.
// SANITY (Fish 2026-12-07): put known HUMAN boards in as candidates. Human boards are often not optimal, so searched boards
// that do not beat them point at the bench (scoring, setup, pinning), not at the boards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The scenario of one candidate (botbench --scenario). */
export function candidateScenario(spec, cand) {
  const r = spec.round;
  const gifts = [{ round: r, level: 6 }, { round: r, layers: '*', count: 999 }];
  if (cand.board?.length) gifts.push({ round: r, board: cand.board, hold: true });
  return { id: `${spec.stage}-${spec.boss}-${cand.name}`, stage: spec.stage, boss: spec.boss, jump: { round: r }, gifts };
}

/** Per arm: n, wins, mean LP left of the botbench records of compute/out/<id>/<arm>/*.json. */
export function summarize(recs) {
  const n = recs.length;
  const wins = recs.filter((x) => x.victory).length;
  const last = (x) => Object.values(x.rounds?.at(-1)?.players ?? {})[0]?.lp ?? 0;   // LP after the last round played
  const lp = recs.reduce((a, x) => a + last(x), 0) / (n || 1);
  return { n, wins, winRate: n ? wins / n : 0, lpLeft: lp };
}

function make(opt) {
  if (!opt.file) throw new Error('--file candidates.json');
  const spec = JSON.parse(fs.readFileSync(opt.file, 'utf8'));
  if (!spec.stage || !spec.boss || !Array.isArray(spec.candidates) || !spec.candidates.length) throw new Error('candidates.json: stage, boss and candidates');
  const id = String(opt.id ?? 'board-bench');
  const dir = path.join(ROOT, 'compute', 'local', 'board', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'compute', 'local', 'jobs'), { recursive: true });
  const bossRound = spec.round ?? 14;
  const cands = [...spec.candidates.filter((c) => c.name !== 'none'), { name: 'none' }];
  const variants = cands.map((c) => {
    const file = path.join(dir, `${c.name}.json`);
    fs.writeFileSync(file, JSON.stringify(candidateScenario({ ...spec, round: bossRound }, c)));
    return { name: c.name, args: ['--scenario', file] };
  });
  const size = Number(opt['seeds-per-chunk'] ?? 4);
  const job = { id, argv: ['tools/botbench.mjs', '--configs', `solo:${String(opt.difficulty ?? 'ABYSS').toUpperCase()}`, '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--json', '{out}', '--quiet'], seed: Number(opt.seed ?? 920001), size, count: Number(opt.count ?? 5), threads: 1, variants };
  fs.writeFileSync(path.join(ROOT, 'compute', 'local', 'jobs', `${id}.json`), JSON.stringify(job, null, 1));
  console.log(`${variants.length} arms x ${job.count * size} seeds: compute/local/jobs/${id}.json`);
}

function table(opt) {
  const base = path.join(ROOT, 'compute', 'out', String(opt.id ?? 'board-bench'));
  if (!fs.existsSync(base)) throw new Error(`no output: ${base}`);
  console.log('| board | n | wins | LP left |\n|---|---|---|---|');
  for (const arm of fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    const recs = fs.readdirSync(path.join(base, arm)).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(base, arm, f), 'utf8')));
    const s = summarize(recs);
    console.log(`| ${arm} | ${s.n} | ${s.wins} (${(100 * s.winRate).toFixed(0)}%) | ${s.lpLeft.toFixed(1)} |`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  if (cmd === 'make') make(opt); else if (cmd === 'table') table(opt); else { console.error('usage: board-bench.mjs make|table (see the header)'); process.exit(2); }
}
