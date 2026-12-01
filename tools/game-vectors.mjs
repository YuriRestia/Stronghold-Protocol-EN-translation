#!/usr/bin/env node
// tools/game-vectors.mjs — rlbot #197 research tool: a game as an N-vector of numeric features, then compare vectors.
// Orca's note ai-players/13 "Game vectors". Reads the same records as rlbot-goals (botbench --records, a human room's
// SP_RECORDS), so bot games and human games sit in one table. Dependency free, deterministic, never writes records.
//
//   node tools/game-vectors.mjs extract OUT.jsonl LABEL=DIR_OR_FILE...   # one row per seat per game
//   node tools/game-vectors.mjs analyse [--top N] [--where players=1,difficulty=ABYSS,plain=1,y_rounds>=3] LABEL=OUT.jsonl...  (compare like with like)
//
// Columns: meta (label, seed, human, players, difficulty, plain = no lobby rule on: always filter plain=1 when comparing), `y_*` = outcome or late facts (never used as features),
// `f_*` = features known by the end of round K (default 9). Only rounds <= K feed f_*, so a predicted "win" cannot be
// read off the finished board. Seeds 5001-5300 are held out of fitting (and reported apart); other seeds split by
// seed % 5 == 0 as test.
//
// analyse prints: group sizes and win rates; per-group mean vector (z-scored over all rows) with its top features;
// the cosine between group mean vectors; a ridge-logistic fit of y_win on f_* (test AUC, top coefficients);
// the top 2 principal components (what spreads the games out) and where each group sits on them.

import fs from 'node:fs';
import path from 'node:path';
import { readRecord } from './replay-record.mjs';

/** Every .json.gz under the given folders (human rooms keep theirs in dated subfolders) or files. */
function collectFiles(args) {
  const out = [];
  const walk = (p) => {
    if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p).sort()) walk(path.join(p, f));
    else if (p.endsWith('.json.gz')) out.push(p);
  };
  for (const a of args) walk(a);
  return out;
}

const BONDS = ['yanShip', 'lateranoShip', 'victoriaShip', 'kazimierzShip', 'sargonShip', 'egirShip', 'siracusaShip', 'kjeragShip',
  'investShip', 'visiShip', 'miraShip', 'steadShip', 'swiftShip', 'preciShip', 'raidShip', 'indomShip', 'arcaneShip'];
const HELD_OUT = (seed) => seed >= 5001 && seed <= 5300;

/** One row per seat: meta, y_* outcomes, f_* features from rounds 1..K. */
export function rowsOf(rec, label, K = 9) {
  const out = [];
  for (const seat of rec.seats) {
    const sid = seat.seat;
    const mine = rec.actions.filter((a) => a.s === sid);
    // plain = no lobby rule is on (extra funds, tier start, booster packs, Risk tags... change the economy: compare plain with plain)
    const plain = Object.values(rec.lobbyRules || {}).every((v) => !v || v === 'off' || v === 'A' || (Array.isArray(v) && !v.length)) ? 1 : 0;
    const row = { label, seed: rec.seed, human: seat.human ? 1 : 0, players: rec.seats.length, difficulty: rec.difficulty, plain };
    const count = (name, r) => mine.filter((a) => a.a === name && a.r === r).length;
    const upto = (name) => mine.filter((a) => a.a === name && a.r >= 1 && a.r <= K).length;
    const rounds = new Map(rec.rounds.map((x) => [x.r, x?.seats?.[sid]]));
    // a game that ends before round K keeps its last state (not zeros); y_rounds says how far it got
    for (let r = 2, last = rounds.get(1); r <= K; r++) { if (rounds.get(r)) last = rounds.get(r); else if (last) rounds.set(r, last); }
    // outcomes and late facts (labels)
    row.y_win = rec.result?.victory ? 1 : 0;
    row.y_rounds = seat.roundsPassed;
    row.y_lpLost = seat.stats?.lpLost ?? 0;
    for (const b of BONDS) row[`y_peak_${b}`] = Math.max(0, ...rec.rounds.map((x) => x?.seats?.[sid]?.bonds?.find((q) => q.id === b)?.layers ?? 0));
    // features, rounds <= K
    for (const r of [3, 5, 7, K]) {
      const s = rounds.get(Math.min(r, rec.rounds.length));
      row[`f_level_r${r}`] = s?.level ?? 0;
      row[`f_value_r${r}`] = s?.value ?? 0;
      row[`f_deployed_r${r}`] = s?.deployed ?? 0;
      row[`f_layers_r${r}`] = s?.layers ?? 0;
    }
    row.f_buys = upto('buy'); row.f_refreshes = upto('refresh'); row.f_sells = upto('sell'); row.f_levelUps = upto('levelUp');
    row.f_equips = upto('equip'); row.f_freezes = upto('freeze'); row.f_cards = upto('card'); row.f_rewards = upto('reward');
    row.f_funds_left = Math.max(0, ...Array.from({ length: K }, (_, i) => rounds.get(i + 1)?.funds ?? 0));
    row.f_buys_max_round = Math.max(0, ...Array.from({ length: K }, (_, i) => count('buy', i + 1)));
    row.f_firstL5 = (() => { for (let r = 1; r <= K; r++) if ((rounds.get(r)?.level ?? 0) >= 5) return r; return K + 1; })();
    const gold = mine.filter((a) => a.r >= 1 && a.r <= K && ['buy', 'refresh', 'levelUp'].includes(a.a)).reduce((s, a) => s + (Number(a.price) || 0), 0);
    row.f_spent = gold;
    const topBond = (r) => { const bs = rounds.get(r)?.bonds ?? []; return bs.length ? Math.max(...bs.map((b) => b.layers)) : 0; };
    row.f_topLayers_rK = topBond(K); row.f_topCount_rK = Math.max(0, ...(rounds.get(K)?.bonds ?? []).map((b) => b.count));
    row.f_activeBonds_rK = (rounds.get(K)?.bonds ?? []).filter((b) => b.tier > 0).length;
    for (const b of BONDS) row[`f_bond_${b}_rK`] = rounds.get(K)?.bonds?.find((q) => q.id === b)?.count ?? 0;
    out.push(row);
  }
  return out;
}

function extract(outFile, specs, K = 9) {
  const lines = [];
  let bad = 0;
  for (const spec of specs) {
    const [label, ...rest] = spec.split('=');
    const target = rest.join('=');
    for (const f of collectFiles([target])) {
      try {
        // a sampled run's knobs (botbench --sampler, tools/profile-sampler.mjs) sit beside the record: k_* columns
        const sc = f.replace(/\.json\.gz$/, '.knobs.json');
        const knobs = fs.existsSync(sc) ? JSON.parse(fs.readFileSync(sc, 'utf8')) : {};
        const k = Object.fromEntries(Object.entries(knobs).filter(([, v]) => typeof v === 'number' || typeof v === 'string').map(([n, v]) => [`k_${n}`, v]));
        for (const r of rowsOf(readRecord(f), label, K)) lines.push(JSON.stringify({ ...r, ...k }));
      } catch (e) { bad++; console.error(`skip ${path.basename(f)}: ${e.message}`); }
    }
  }
  fs.writeFileSync(outFile, lines.join('\n') + '\n');
  console.log(`${lines.length} rows -> ${outFile} (${bad} files skipped)`);
}

// ---- small numeric helpers ----------------------------------------------------------------------------------------
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const norm = (a) => Math.sqrt(dot(a, a));
const cosine = (a, b) => (norm(a) && norm(b) ? dot(a, b) / (norm(a) * norm(b)) : 0);

/** AUC by rank (ties averaged). */
function auc(scores, ys) {
  const idx = scores.map((s, i) => [s, ys[i]]).sort((a, b) => a[0] - b[0]);
  let rankSum = 0, pos = 0;
  for (let i = 0; i < idx.length;) {
    let j = i; while (j < idx.length && idx[j][0] === idx[i][0]) j++;
    const r = (i + j + 1) / 2;
    for (let k = i; k < j; k++) if (idx[k][1]) { rankSum += r; pos++; }
    i = j;
  }
  const neg = idx.length - pos;
  return pos && neg ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : NaN;
}

/** Ridge logistic regression by full-batch gradient descent on z-scored features. */
function fitLogistic(X, y, lambda = 0.05, iters = 600, lr = 0.5) {
  const n = X.length, d = X[0].length, w = new Array(d).fill(0);
  let b = 0;
  for (let it = 0; it < iters; it++) {
    const g = new Array(d).fill(0); let gb = 0;
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(-(dot(w, X[i]) + b))), e = p - y[i];
      for (let j = 0; j < d; j++) g[j] += e * X[i][j];
      gb += e;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (g[j] / n + lambda * w[j]);
    b -= lr * gb / n;
  }
  return { w, b, score: (x) => dot(w, x) + b };
}

/** Top-k principal axes of z-scored rows by power iteration (deterministic start). */
function pca(X, k = 2) {
  const d = X[0].length, axes = [];
  const cov = (v) => { const out = new Array(d).fill(0); for (const x of X) { const s = dot(x, v); for (let j = 0; j < d; j++) out[j] += s * x[j]; } return out.map((q) => q / X.length); };
  for (let c = 0; c < k; c++) {
    let v = Array.from({ length: d }, (_, j) => 1 + ((j * 7 + c * 3) % 5) / 10);
    for (let it = 0; it < 200; it++) {
      let u = cov(v);
      for (const a of axes) { const s = dot(u, a.v); u = u.map((q, j) => q - s * a.v[j]); }
      const nu = norm(u) || 1; v = u.map((q) => q / nu);
    }
    axes.push({ v, var: dot(cov(v), v) });
  }
  return axes;
}

function analyse(args) {
  let top = 8, where = [];
  const specs = [];
  for (let i = 0; i < args.length; i++) { if (args[i] === '--top') top = +args[++i]; else if (args[i] === '--window') ++i; else if (args[i] === '--where') where = args[++i].split(',').map((q) => /^(\w+)(>=|<=|=)(.*)$/.exec(q).slice(1)); else specs.push(args[i]); }
  const rows = [];
  for (const s of specs) {
    const file = s.includes('=') ? s.slice(s.indexOf('=') + 1) : s; // the label is stored in each row
    for (const l of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) rows.push(JSON.parse(l));
  }
  if (where.length) for (let i = rows.length - 1; i >= 0; i--) if (!where.every(([k, op, v]) => (op === '=' ? String(rows[i][k]) === v : op === '>=' ? rows[i][k] >= +v : rows[i][k] <= +v))) rows.splice(i, 1);
  if (!rows.length) { console.error('no rows'); process.exit(2); }
  const fcols = Object.keys(rows[0]).filter((k) => k.startsWith('f_'));
  // log1p tames the heavy tails (Stacks, buys), then z-score over every row.
  const raw = rows.map((r) => fcols.map((c) => Math.log1p(Math.max(0, r[c] ?? 0))));
  const mu = fcols.map((_, j) => mean(raw.map((x) => x[j])));
  const sd = fcols.map((_, j) => (Math.sqrt(mean(raw.map((x) => (x[j] - mu[j]) ** 2))) || 1e-12) > 1e-9 ? Math.sqrt(mean(raw.map((x) => (x[j] - mu[j]) ** 2))) : 1);
  const Z = raw.map((x) => x.map((v, j) => (v - mu[j]) / sd[j]));
  const labels = [...new Set(rows.map((r) => r.label))];

  console.log(`## Groups (${rows.length} rows, ${fcols.length} features)`);
  const centroid = {};
  for (const L of labels) {
    const ix = rows.map((r, i) => (r.label === L ? i : -1)).filter((i) => i >= 0);
    centroid[L] = fcols.map((_, j) => mean(ix.map((i) => Z[i][j])));
    console.log(`${L}: ${ix.length} seats, win rate ${(100 * mean(ix.map((i) => rows[i].y_win))).toFixed(1)}%`);
  }
  console.log('\n## What each group does differently (mean z-score, top features by size)');
  for (const L of labels) {
    const top8 = fcols.map((c, j) => [c, centroid[L][j]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, top);
    console.log(`${L}: ${top8.map(([c, v]) => `${c.slice(2)} ${v >= 0 ? '+' : ''}${v.toFixed(2)}`).join(', ')}`);
  }
  if (labels.length > 1) {
    console.log('\n## Cosine between group mean vectors');
    for (let a = 0; a < labels.length; a++) for (let b = a + 1; b < labels.length; b++) console.log(`${labels[a]} ~ ${labels[b]}: ${cosine(centroid[labels[a]], centroid[labels[b]]).toFixed(2)}`);
  }

  // Fit y_win; held-out seeds and seed % 5 == 0 are the test set.
  const test = rows.map((r) => HELD_OUT(r.seed) || r.seed % 5 === 0);
  const tr = rows.map((_, i) => i).filter((i) => !test[i]), te = rows.map((_, i) => i).filter((i) => test[i]);
  const winners = rows.filter((r) => r.y_win).length;
  console.log(`\n## Win predicted from rounds <= K features (${tr.length} train, ${te.length} test; ${winners} wins)`);
  if (winners > 5 && winners < rows.length - 5 && te.length > 10) {
    const m = fitLogistic(tr.map((i) => Z[i]), tr.map((i) => rows[i].y_win));
    console.log(`test AUC ${auc(te.map((i) => m.score(Z[i])), te.map((i) => rows[i].y_win)).toFixed(3)} (0.5 = no signal); train AUC ${auc(tr.map((i) => m.score(Z[i])), tr.map((i) => rows[i].y_win)).toFixed(3)}`);
    for (const L of labels) {
      const g = te.filter((i) => rows[i].label === L), w = g.filter((i) => rows[i].y_win).length;
      console.log(`  test AUC within ${L}: ${w > 3 && g.length - w > 3 ? auc(g.map((i) => m.score(Z[i])), g.map((i) => rows[i].y_win)).toFixed(3) : 'n/a'} (${g.length} seats, ${w} wins)`);
    }
    const co = fcols.map((c, j) => [c.slice(2), m.w[j]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, top);
    console.log(`the winning direction: ${co.map(([c, v]) => `${c} ${v >= 0 ? '+' : ''}${v.toFixed(2)}`).join(', ')}`);
    for (const L of labels) console.log(`  cosine(${L} mean, winning direction) = ${cosine(centroid[L], m.w).toFixed(2)}`);
  } else console.log('too few wins or losses to fit');

  console.log('\n## Principal axes (what spreads games apart)');
  const ax = pca(Z, 2), tot = fcols.length;
  ax.forEach((a, c) => {
    const lead = fcols.map((q, j) => [q.slice(2), a.v[j]]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 5);
    console.log(`PC${c + 1} (${(100 * a.var / tot).toFixed(0)}% of spread): ${lead.map(([q, v]) => `${q} ${v >= 0 ? '+' : ''}${v.toFixed(2)}`).join(', ')}`);
    console.log('  group means: ' + labels.map((L) => `${L} ${dot(centroid[L], a.v).toFixed(2)}`).join(', '));
  });
}

const [cmd, ...rest] = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}`) {
  if (cmd === 'extract' && rest.length >= 2) {
    const wi = rest.indexOf('--window'); let K = 9;
    if (wi >= 0) { K = +rest[wi + 1]; rest.splice(wi, 2); }
    extract(rest[0], rest.slice(1), K);
  } else if (cmd === 'analyse') analyse(rest);
  else { console.error('usage: game-vectors.mjs extract [--window K] OUT.jsonl LABEL=DIR...  |  analyse [--top N] LABEL=OUT.jsonl...'); process.exit(2); }
}
