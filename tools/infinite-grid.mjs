#!/usr/bin/env node
// (fork) T9, the "go infinite" engine: how often does a bot with the go-infinite tactic (server/match/botTacticsInfinite.js)
// turn a start state of W Funds and X / Y / Z Stacks of Foresight / Marvel / Investor into Alliances at the Stack cap in ONE prep?
// (Funds do not carry between rounds, so the end state of the prep is the measure; Fish 2026-12-07.)
//
//   node tools/infinite-grid.mjs make  [--f 0,150] [--m 0,274] [--i 0,100] [--w 100] [--round 13] [--difficulty NORMAL]
//                                      [--seeds-per-chunk 4] [--count 5] [--seed 910001] [--bank 3000] [--id infinite-grid]
//        writes compute/local/gi/<id>/<cell>.json (the start-state scenarios), profile.json and the compute job
//        compute/local/jobs/<id>.json (one arm per cell, the arms sharing seeds); then `node tools/compute.mjs` runs it.
//   node tools/infinite-grid.mjs table [--id infinite-grid] [--round 13]
//        reads compute/out/<id>/<cell>/<seed>.json (botbench --layers records) and prints one row per cell.
//
// A start state gifts the six members that switch the three Alliances on (Foresight 2, Marvel 2, Investor 3 distinct
// operators; only these three count members from the hand), the shop level 6 and the Stacks, at the jump round's prep.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEMBERS = ['chess_char_2_02_a', 'chess_char_1_11_a', 'chess_char_2_11_a', 'chess_char_1_16_a', 'chess_char_3_04_a', 'chess_char_5_17_a'];
const CAP = 999;
const CORE = ['visiShip', 'miraShip', 'investShip'];

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = {};
for (let i = 1; i < argv.length; i++) if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
const list = (v, d) => String(v ?? d).split(',').map(Number);
const id = String(opt.id ?? 'infinite-grid');
const round = Number(opt.round ?? 13);

export const cellName = (f, m, i, w) => `f${f}-m${m}-i${i}-w${w}`;

/** The start-state scenario of a cell (botbench --scenario). */
export function cellScenario(f, m, i, w, r = 13) {
  const gifts = [{ round: r, level: 6 }, ...(w > 0 ? [{ round: r, funds: w }] : []), ...MEMBERS.map((c) => ({ round: r, chess: c }))];
  for (const [bond, n] of [['visiShip', f], ['miraShip', m], ['investShip', i]]) if (n > 0) gifts.push({ round: r, layers: bond, count: n });
  return { id: cellName(f, m, i, w), jump: { round: r }, gifts };
}

function make() {
  const dir = path.join(ROOT, 'compute', 'local', 'gi', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'compute', 'local', 'jobs'), { recursive: true });
  const profile = path.join(dir, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({ id: 'go-infinite', tactics: [{ tactic: 'go-infinite', params: { maxActions: 100000, bank: Number(opt.bank ?? 3000), patience: 3000 } }] }));
  const variants = [];
  for (const f of list(opt.f, '0,150')) for (const m of list(opt.m, '0,274')) for (const i of list(opt.i, '0,100')) for (const w of list(opt.w, '100')) {
    const name = cellName(f, m, i, w);
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(cellScenario(f, m, i, w, round)));
    variants.push({ name, args: ['--scenario', file, '--profile', profile] });
  }
  const size = Number(opt['seeds-per-chunk'] ?? 4);
  const job = { id, argv: ['tools/botbench.mjs', '--configs', `solo:${String(opt.difficulty ?? 'NORMAL').toUpperCase()}`, '--seeds', '{size}', '--seed', '{seed}', '--jobs', '1', '--layers', '--json', '{out}', '--quiet'],
    seed: Number(opt.seed ?? 910001), size, count: Number(opt.count ?? 5), threads: 1, variants };
  fs.writeFileSync(path.join(ROOT, 'compute', 'local', 'jobs', `${id}.json`), JSON.stringify(job, null, 1));
  console.log(`${variants.length} cells x ${job.count * size} seeds: compute/local/jobs/${id}.json`);
}

/** End-of-prep measures of one botbench record (layerTrace.snapshots, phase beforeEndPrep of `round`), or null. */
export function measure(rec, r = 13) {
  const snap = (rec.layerTrace?.snapshots ?? []).find((s) => s.round === r && s.phase === 'beforeEndPrep');
  if (!snap) return null;
  const layers = snap.layers ?? {};
  const atCap = Object.keys(layers).filter((b) => layers[b] >= CAP);
  const units = rec.rounds?.find((x) => x.round === r)?.players?.[snap.pid]?.units ?? null;
  return { atCap: atCap.length, core: CORE.every((b) => layers[b] >= CAP), funds: snap.funds, units, refreshes: rec.economy?.find((e) => e.round === r)?.refreshes ?? 0, disabled: rec.disabledBonds ?? null };
}

function table() {
  const base = path.join(ROOT, 'compute', 'out', id);
  if (!fs.existsSync(base)) throw new Error(`no output: ${base}`);
  const rows = [];
  for (const cell of fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    const ms = [];
    for (const f of fs.readdirSync(path.join(base, cell)).filter((n) => n.endsWith('.json'))) for (const rec of JSON.parse(fs.readFileSync(path.join(base, cell, f), 'utf8'))) { const x = measure(rec, round); if (x) ms.push(x); }
    if (!ms.length) continue;
    const n = ms.length, mean = (k) => ms.reduce((a, x) => a + (x[k] ?? 0), 0) / n;
    const share = (p) => ms.filter(p).length / n;
    const poolOk = ms.filter((x) => x.disabled && !x.disabled.includes('kazimierzShip'));
    rows.push({ cell, n, core3: share((x) => x.core), ge5: share((x) => x.atCap >= 5), ge6: share((x) => x.atCap >= 6), mean: mean('atCap'), funds: mean('funds'), units: mean('units'),
      kazOk: poolOk.length / n, core3OkPool: poolOk.length ? poolOk.filter((x) => x.core).length / poolOk.length : null });
  }
  const f = (v, d = 2) => (v == null ? '-' : Number(v).toFixed(d));
  console.log('| cell | n | P(Foresight+Marvel+Investor at cap) | P(>=5 at cap) | P(>=6) | mean at cap | funds left | units | Kazimierz in pool | P(core | Kazimierz in pool) |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.cell} | ${r.n} | ${f(r.core3)} | ${f(r.ge5)} | ${f(r.ge6)} | ${f(r.mean)} | ${f(r.funds, 0)} | ${f(r.units, 1)} | ${f(r.kazOk)} | ${f(r.core3OkPool)} |`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (cmd === 'make') make();
  else if (cmd === 'table') table();
  else { console.error('usage: infinite-grid.mjs make|table [options] (see the header)'); process.exit(2); }
}
