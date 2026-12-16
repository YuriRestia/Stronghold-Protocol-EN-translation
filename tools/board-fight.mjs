#!/usr/bin/env node
// (fork) T9, board bench at fight level: score a board against one recorded boss fight with no match around it (about
// 0.25 s a fight). Ported from fish-edition/untracked/boss-board-2026-11/lib.mjs (the 2026-11-19 ceiling test).
//
//   node tools/board-fight.mjs human --templates DIR --boards FILE[,FILE…] [--layers 999] [--seeds 4] [--base-seed N] [--only id,id]
//        Every human board (boards-*.json of the ceiling test: stageId, bossId, units) is put into each template of ITS stage
//        (a recorded ultimate-difficulty (ABYSS) boss fight: tools/… bot-records, one per stage x boss), once with the
//        Alliance Stacks of the template and once with every active Alliance at --layers (the go-infinite end state).
//        Prints one row per board x template. A template's own fight is the ruler: p120 = % of the boss pool killed in 120 s.
//
// API: load(), templatesOf(dir), fightBoard(L, template, units, opts).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function load(repo = ROOT) {
  const imp = (p) => import(pathToFileURL(path.join(repo, p)).href);
  const { createBattleFromSpec, buildBattleSpec, LocalBossPool } = await imp('server/sim/spec.js');
  const { getData } = await imp('server/data.js');
  const { DataSource } = await imp('server/sim/simdata.js');
  const { GameData } = await imp('server/match/gamedata.js');
  const { computeBonds } = await imp('server/match/bondsMeta.js');
  const { diyGameData } = await imp('server/match/player/diy.js');
  const { diyRecord } = await imp('shared/diy.js');
  const raw = getData({ log: { warn() {}, error() {}, info() {} } });
  const ds = new DataSource(raw, null);
  // the pool whose HP falls with the damage and wraps at each "kill": the damage dealt is read off it
  class WrapPool extends LocalBossPool {
    get hp() { return this.maxHp - (this.cum % this.maxHp); }
    set hp(v) { void v; }
  }
  return { raw, ds, GameData, computeBonds, diyGameData, diyRecord, createBattleFromSpec, buildBattleSpec, WrapPool };
}

/** The boss fights of `dir`'s records (*.json.gz, each with battles of kind 'boss'): Map "stage|boss" → { spec, modeId, lobbyRules }. */
export function templatesOf(dir, { rounds = null, difficulty = 'ABYSS' } = {}) {
  const out = new Map();
  for (const f of fs.readdirSync(dir).sort()) {
    let r; try { r = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))); } catch { continue; }
    if (difficulty && r.difficulty && r.difficulty !== difficulty) continue;
    for (const b of r.battles ?? []) {
      if (b.kind !== 'boss' || r.mode !== 'solo' || (rounds && !rounds.includes(b.spec.round))) continue;
      const k = `${b.spec.stageId}|${b.spec.bossId}`;
      if (!out.has(k)) out.set(k, { key: k, spec: b.spec, modeId: b.spec.modeId, lobbyRules: r.lobbyRules });
    }
  }
  return out;
}

/**
 * One fight: the template's boss and the player's `units` (spec unit objects: chessId, row, col, dir, items, …).
 * Always recounts active Alliances from `units` (applying any `u.diy` overlays and `tpl.lobbyRules`).
 * opts.layers: a number gives that many Stacks to every active Alliance (the go-infinite end state); null uses
 * `opts.stacks` (if provided) or the template's per-Alliance Stack counts. opts.seed: battle seed.
 * Returns { p120, tKill, bonds }.
 */
export function fightBoard(L, tpl, units, { layers = null, stacks = null, seed = null } = {}) {
  let gd = new L.GameData(L.raw, tpl.modeId);
  const diyRecs = new Map();
  for (const u of units) {
    if (!u.diy) continue;
    const rec = L.diyRecord(u.chessId, u.diy, { data: L.raw });
    if (rec) diyRecs.set(u.chessId, rec);
  }
  if (diyRecs.size) gd = L.diyGameData(gd, diyRecs);
  const pl0 = tpl.spec.players[0];
  const board = new Map(units.map((u) => [`${u.row},${u.col}`, { kind: 'chess', id: u.chessId, items: u.items ?? [], grantedBonds: u.grantedBonds }]));
  const bondIds = gd.bondIds ?? Object.keys(pl0.bonds);
  const layerMap = layers != null
    ? Object.fromEntries(bondIds.map((b) => [b, layers]))
    : stacks ?? Object.fromEntries(Object.entries(pl0.bonds).map(([b, s]) => [b, s?.layers ?? 0]));
  const bonds = L.computeBonds(gd, { board, hand: [], layers: layerMap, m: { rules: tpl.lobbyRules } });
  const spec = { ...tpl.spec, seed: seed ?? tpl.spec.seed, players: [{ ...pl0, bonds, units }] };
  const s = L.buildBattleSpec(spec);
  const poolReal = tpl.spec.boss?.poolMax;
  if (!poolReal) throw new Error(`template ${tpl.key}: no boss pool size in the record`);
  const pool = new L.WrapPool(poolReal, poolReal, s.boss?.risk ?? null);
  const battle = L.createBattleFromSpec(s, L.ds, { recordEvents: false, quiet: true, sharedBoss: pool });
  const scale = gd.combatTimeScale;
  let tKill = null;
  battle.on('damaged', () => { if (tKill == null && pool.cum >= poolReal - 1) tKill = Math.round(10 * battle.time / scale) / 10; }, { priority: -1000, owner: 'bf' });
  battle.runToEnd((gd.bossLevelTime(s.round) || 120) * scale);
  return { p120: Math.round(1000 * pool.cum / poolReal) / 10, tKill, bonds };
}

async function human(opt) {
  const L = await load();
  const tpls = templatesOf(opt.templates, { rounds: [14] });
  const boards = Object.assign({}, ...String(opt.boards).split(',').map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))));
  const only = opt.only ? String(opt.only).split(',') : null;
  const seeds = Number(opt.seeds ?? 4), base = Number(opt['base-seed'] ?? 20261208), layers = Number(opt.layers ?? 999);
  console.log('| board | stage | boss | own stacks p120 | all active at ' + layers + ' p120 | tKill |\n|---|---|---|---|---|---|');
  for (const [id, b] of Object.entries(boards)) {
    if (only && !only.includes(id)) continue;
    for (const tpl of tpls.values()) {
      if (!tpl.key.startsWith(`${b.stageId}|`)) continue;
      const ownStacks = b.layers ?? (b.bonds ? Object.fromEntries(Object.entries(b.bonds).map(([k, v]) => [k, v?.layers ?? 0])) : null);
      const mean = (o) => { let p = 0, t = 0, n = 0; for (let i = 0; i < seeds; i++) { const r = fightBoard(L, tpl, b.units, { ...o, seed: base + i }); p += r.p120; if (r.tKill != null) { t += r.tKill; n++; } } return { p120: p / seeds, tKill: n ? t / n : null }; };
      const a = mean({ stacks: ownStacks }), c = mean({ layers });
      console.log(`| ${id} | ${b.stageId} | ${tpl.spec.bossId} | ${a.p120.toFixed(0)} | ${c.p120.toFixed(0)} | ${c.tKill?.toFixed(1) ?? '-'} |`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  if (cmd === 'human' && opt.templates && opt.boards) await human(opt);
  else { console.error('usage: board-fight.mjs human --templates DIR --boards FILE[,FILE] (see the header)'); process.exit(2); }
}
