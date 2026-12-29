#!/usr/bin/env node
// tools/prts-unit-profiles.mjs — (fork) the PRTS operator profile table: every operator of the data (normal and elite
// form) measured at every round band by server/match/botPrtsUnitProfile.js, written as one compact, deterministic JSON
// file. Meant for GitHub runners (.github/workflows/botbench-matrix.yml, input `job: unit-profiles`), not a home PC.
//
// Two passes (the supported hold, the heal probe's blocker and the condition suppliers are chosen from measurements):
//   node tools/prts-unit-profiles.mjs --pass 1 --shard 3/32 --out p1-3.json        pass 1: what needs no table
//   node tools/prts-unit-profiles.mjs --merge p1-*.json --out pass1.json             the pass-1 table
//   node tools/prts-unit-profiles.mjs --pass 2 --context pass1.json --shard 3/32 --out p2-3.json
//   node tools/prts-unit-profiles.mjs --merge p2-*.json --out prts-unit-profiles.json [--summary summary.json]
// Pass 2 measures every item again with the context of each band (botPrtsUnitProfile.js prtsProfileContext of the
// pass-1 table: the median healer and back-line dealer, the median healable defender, the measured suppliers) and the
// final table carries that context per band (`context`), so a live profile later uses the same one.
//   options: --bands 0,1,2,3   --forms normal,elite   --ids chess_a,chess_b (a smoke subset)
//            --max-seconds 2400 (wall-clock cap of one run)   --max-bytes 16000000 (output size cap)
//
// PRTS's own custom (自选) picks are items too (diyPickItems: every pick of botPrtsMacro.js PRTS_DIY_POOL in each slot
// its `tableSlots` lists, with every skill the operator has in that slot, her module kept), measured with that pick in
// the slot; their rows are
// keyed by botPrtsUnitProfile.js prtsDiyKey (`diy:<slot>:<charId>:<skillIndex>:<uniEquipId or ->`) and the pick list is
// part of the input hash. An --ids subset leaves them out.
// The boss probes (one per leader the data's hardest co-op mode can draw: botPrtsUnitProfile.js bossReadings) run in
// pass 2 for the last band's items only, both forms and the custom picks; the other bands' rows carry null there. Each
// pass-2 run first fights the leaders with the two reference dealers (prtsBossBenchmarks: 2 × the leaders' battles, once
// per run) and stores which leaders are damage benchmarks in the last band's `context.bossBench`; the ranks read only
// those. A unit that fields a summon in its lane run costs one battle more (the summons' hold with no wall), plus one
// per run, band and window for its reference.
// Items are (operator, form, band) in a fixed order (sorted ids, normal before elite, bands ascending); shard i/n takes
// the items whose index ≡ i (mod n). One process measures one shard, item after item (one worker). Over a cap the run
// stops, deletes its partial output and exits 2; the merge refuses a missing, duplicate or foreign shard (exit 2).
// Every file carries `hash`: the inputs the profiles depend on (the data files in HASH_FILES and the profile module's
// PRTS_UNIT_PROFILE_VERSION); test/match/bot-prts-unit-table.test.js fails when a committed table's hash is stale.
// No timestamps, numbers rounded (round2), rows sorted: the same inputs give the same bytes.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkDiyPick } from '../shared/diy.js';
import { PRTS_DIY_POOL } from '../server/match/botPrtsMacro.js';
import { prtsDiyKey } from '../server/match/botPrtsUnitProfile.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Data files the measurement reads (operators, their kits' data, enemies, stages, waves, factions, modes). */
export const HASH_FILES = Object.freeze([
  'data/backups.json', 'data/bosses.json', 'data/chess.json', 'data/config.json', 'data/enemies.json', 'data/factions.json',
  'data/stages.json', 'data/tokens.json', 'data/tuning.json', 'data/waves.json',
]);
/** Default caps (bot tuning): one run's wall-clock seconds and one output file's bytes. */
const MAX_SECONDS = 2400;
const MAX_BYTES = 16_000_000;
const FORMAT = 1;

/** Skill indices tried per custom pick (data skill slots are 0-2; a wider range costs nothing: checkDiyPick refuses). */
const DIY_SKILL_TRIES = 10;

/**
 * PRTS's own custom (自选) picks as table items, every skill the operator has in that slot: one item per distinct
 * (slot, operator, module) of botPrtsMacro.js PRTS_DIY_POOL (imported, not copied: each pick in every slot of its
 * `tableSlots`), and per skill index the pick check accepts (shared/diy.js checkDiyPick: a prototype keeps its locked
 * skill only), whatever skill rule she plays it with, the module PRTS uses kept (null where she uses none). Sorted by
 * key. [{ key, slot, pick: { charId, skillIndex, uniEquipId } }]; the key is botPrtsUnitProfile.js prtsDiyKey (slot
 * chess id + charId + skillIndex + uniEquipId).
 * @param {object} data the parsed data files (chess, backups)
 * @param {{ pool?: ReadonlyArray<{ charId: string, uniEquipId: string|null, tableSlots: readonly string[] }> }} [opts]
 */
export function diyPickItems(data, { pool = PRTS_DIY_POOL } = {}) {
  const seen = new Map();
  for (const p of pool) {
    for (const slot of p.tableSlots) {
      for (let skillIndex = 0; skillIndex < DIY_SKILL_TRIES; skillIndex++) {
        const ok = checkDiyPick(slot, { charId: p.charId, skillIndex, uniEquipId: p.uniEquipId ?? null }, data);
        if (!ok.ok || ok.pick.skillIndex !== skillIndex) continue;
        const pick = { charId: ok.pick.charId, skillIndex, uniEquipId: ok.pick.uniEquipId ?? null };
        const key = prtsDiyKey(null, slot, pick);
        if (!seen.has(key)) seen.set(key, { key, slot, pick });
      }
    }
  }
  return [...seen.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The data files diyPickItems reads, from disk. */
function diyDataOf(root) {
  const read = (n) => JSON.parse(fs.readFileSync(path.join(root, `data/${n}.json`), 'utf8'));
  return { chess: read('chess'), backups: read('backups') };
}

/**
 * The inputs' hash: sha256 over each HASH_FILES file (path + bytes), the profile module version and her custom pick
 * items (diyPickItems: a changed pick list makes a table stale); 16 hex digits.
 */
export function unitTableHash(root, version, picks = diyPickItems(diyDataOf(root))) {
  const h = createHash('sha256');
  h.update(`v${version}\n`);
  for (const f of HASH_FILES) {
    const p = path.join(root, f);
    h.update(`${f}\n`);
    h.update(fs.existsSync(p) ? fs.readFileSync(p) : Buffer.from('missing'));
  }
  h.update(`diy\n${picks.map((x) => x.key).join('\n')}\n`);
  return h.digest('hex').slice(0, 16);
}

const num0 = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const round2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
// shares of a multi-million pool are small: 4 decimals
const round4 = (x) => (Number.isFinite(x) ? Math.round(x * 10000) / 10000 : null);
const roundAll = (o, f = round2) => Object.fromEntries(Object.entries(o || {}).sort().map(([k, v]) => [k, f(v)]));

/** The per-leader cells of a profile's boss readings (COLS `bosses`), keyed by boss id, in id order. */
function bossCells(boss) {
  return Object.fromEntries(Object.entries(boss.bosses || {}).sort().map(([id, b]) => [id, {
    d: round2(b.dps), di: round2(b.dpsInSkill), do: round2(b.dpsOutSkill), s: round4(b.share), p: round2(b.partDps),
    e: round2(b.escortDps), k: b.escortKills, c: b.casts, st: roundAll(b.statuses), x: roundAll(b.refused, (v) => v),
    el: roundAll(b.element), r: round4(b.rank), a: round4(b.armour ?? null), b: b.benchmark ? 1 : 0,
  }]));
}

/** The boss benchmark flags (botPrtsUnitProfile.js prtsBossBenchmarks) as the last band's context stores them, rounded. */
function benchOf(v) {
  if (!v) return null;
  return {
    refs: { ...v.refs }, min: v.min,
    bosses: Object.fromEntries(Object.entries(v.bosses).sort().map(([id, b]) => [id, {
      ratio: round4(b.ratio), benchmark: b.benchmark,
      by: Object.fromEntries(Object.entries(b.by).sort().map(([k, x]) => [k, { ratio: round4(x.ratio), hits: x.hits }])),
    }])),
  };
}

/** The hold of a profile's summons in one lane run (COLS summonLane / summonNoWall): [blocked enemy-s, most up at once,
 * made, knocked out, leaks, first leak (s), held with no leak (s)], or null for a run that did not happen. */
const summonCells = (d) => (d
  ? [round2(d.summonBlocked), d.summonsMax, d.summonsMade, d.summonsDown, d.leaks, round2(d.firstLeakAt), round2(d.heldFor)]
  : null);

function args(argv) {
  const o = { bands: null, forms: ['normal', 'elite'], ids: null, shard: [0, 1], out: null, merge: null, summary: null, maxSeconds: MAX_SECONDS, maxBytes: MAX_BYTES, pass: 2, context: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === '--bands') o.bands = v().split(',').map(Number);
    else if (a === '--forms') o.forms = v().split(',');
    else if (a === '--ids') o.ids = v().split(',');
    else if (a === '--shard') {
      const [s, n] = v().split('/').map(Number);
      if (!(Number.isInteger(s) && Number.isInteger(n) && n > 0 && s >= 0 && s < n)) fail(`bad --shard (i/n with 0 <= i < n)`);
      o.shard = [s, n];
    } else if (a === '--pass') {
      o.pass = Number(v());
      if (o.pass !== 1 && o.pass !== 2) fail('bad --pass (1 or 2)');
    } else if (a === '--context') o.context = v();
    else if (a === '--stability') o.stability = v();
    else if (a === '--top') o.top = Number(v());
    else if (a === '--out') o.out = v();
    else if (a === '--summary') o.summary = v();
    else if (a === '--merge') {
      o.merge = [];
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) o.merge.push(argv[++i]);
    } else if (a === '--max-seconds') o.maxSeconds = Number(v());
    else if (a === '--max-bytes') o.maxBytes = Number(v());
    else fail(`unknown option ${a}`);
  }
  if (!o.out) fail('--out is required');
  if (!o.merge && !o.stability && o.pass === 2 && !o.context) fail('--pass 2 needs --context <the merged pass-1 table>');
  return o;
}

function fail(msg) {
  console.error(`prts-unit-profiles: ${msg}`);
  process.exit(2);
}

/** Write `obj` to `file` through a temporary file, refusing more than `maxBytes` (nothing left behind on failure). */
function writeCapped(file, obj, maxBytes) {
  const text = `${JSON.stringify(obj)}\n`;
  const bytes = Buffer.byteLength(text);
  if (bytes > maxBytes) fail(`output ${bytes} bytes is over the cap of ${maxBytes}; nothing written`);
  const tmp = `${file}.partial`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    fail(`write failed: ${e.message}`);
  }
  return bytes;
}

/** The table's columns (one row per item). */
export const COLS = Object.freeze([
  'id', 'band', 'elite', 'round', 'window', 'tier', 'price', 'profession', 'subProfessionId', 'blockCnt',
  'traits', 'dependsOn', 'targetPriority', 'summons', 'allyBuff', 'attackKind', 'basePosition',
  'soloHeld', 'soloStep', 'soloHp', 'soloRungs',
  'holdHeld', 'holdStep', 'holdHp', 'holdRungs', 'holdBlocked', 'holdAbsorbed', 'holdRefBlocked', 'holdHealedByOthers', 'holdHealedSelf',
  'summonLane', 'summonNoWall', 'summonRefBlocked',
  'position', 'shelter', 'behindOverFront', 'frontDps', 'behindDps', 'positionDummyDps',
  'dps', 'dpsInSkill', 'dpsOutSkill', 'airDps', 'summonDps', 'split',
  'dummyDps', 'skillDmgPerCast', 'topDps', 'laneKills', 'laneLeaks', 'crowd', 'summonsMade',
  'stTarget', 'stDps', 'stDpsInSkill', 'stDpsOutSkill', 'stKills', 'stTtk', 'groundEvades',
  'stVsPlain', 'stVsHighDef', 'stVsHighRes',
  'bossRank', 'bossMinRank', 'hiddenRank', 'hiddenMinRank', 'bosses',
  'vsPlain', 'vsHighDef', 'vsHighRes', 'hpScaled', 'hpRealPerSec',
  'vsDef', 'vsRes', 'flatPerSec',
  'hps', 'summonHps', 'healTargets', 'blockerGain',
  'skillState', 'casts', 'firstCast', 'uptime',
  'conditions', 'supplied', 'suppliesStatus', 'suppliesElement', 'bursts',
  'answers', 'jobs',
  // version 11 (added last, so an older table's column indices stay valid)
  'skillCycle', 'hpsInSkill', 'hpsOutSkill',
]);

/**
 * The skill cycle cell (version 11; botPrtsUnitProfile.js skillCycleOf of the damage reading's probe): its numbers
 * rounded, null without a skill.
 */
function cycleCell(c) {
  if (!c) return null;
  return {
    kind: c.kind,
    spType: c.spType,
    cost: c.cost,
    charges: c.charges,
    manual: c.manual,
    castAttack: c.castAttack,
    dur: round2(c.dur),
    spRate: round4(c.spRate),
    atkRate: round4(c.atkRate),
    uptime: round4(c.uptime),
    casts: c.casts,
  };
}

/** One table row of a profile (COLS order). */
function rowOf(p, band, elite, P) {
  const d = p.deal;
  const a = p.lane || d;
  const win = d ? Math.max(1, d.window - d.t0) : 1;
  const per = (list) => (list && list.some((x) => x > 0) ? list.map((x) => round2(x / win)) : null);
  const jobs = P.prtsUnitJobs(null, p);
  const ans = P.prtsUnitAnswers(p);
  const traits = Object.entries(p.mech.trait).filter(([, v]) => v).map(([k]) => k).sort();
  return [
    p.id, band, elite ? 1 : 0, p.round, p.window, p.tier, p.price, p.mech.profession, p.mech.subProfessionId, p.mech.blockCnt,
    traits, [...p.mech.dependsOn].sort(), p.mech.targetPriority ?? null,
    p.mech.summonIds.length + num0(p.seen.summons), round2(p.supplies.allyBuffSeconds + p.supplies.shield),
    p.mech.attackKind ?? null, p.mech.position ?? null,
    p.solo?.held ?? 0, p.solo?.heldStep ?? 0, round2(p.solo?.hpAtHeld ?? 0),
    (p.solo?.rungs || []).map((r) => [r.step, round2(r.fellAt), r.leaks, round2(r.hpEnd)]),
    // the supported hold (pass 2; null in pass 1): rungs fully held, their top step, HP there; per rung [step, fellAt,
    // leaks, blocked enemy-s, absorbed, pair hits, pair fallen]; totals and the standard blocker's blocked total
    p.supported ? p.supported.held : null, p.supported ? p.supported.heldStep : null, p.supported ? round2(p.supported.hpAtHeld) : null,
    p.supported ? p.supported.rungs.map((r) => [r.step, round2(r.fellAt), r.leaks, round2(r.blockSeconds), Math.round(r.absorbed), r.pairHits, r.pairFell]) : null,
    p.supported ? round2(p.supported.blocked) : null, p.supported ? Math.round(p.supported.absorbed) : null,
    p.holdRef ? round2(p.holdRef.blocked) : null,
    p.supported ? Math.round(p.supported.healedByOthers) : null, p.supported ? Math.round(p.supported.healedSelf) : null,
    // the hold of its summons (version 10): in the lane run (the wall there) and in the no-wall run (a unit that fielded
    // a summon only, else null); the standard blocker's blocked enemy-s alone in the no-wall lane (holdsBySummons' unit)
    summonCells(p.lane), summonCells(p.summonHold), p.summonRef ? round2(p.summonRef.blocked) : null,
    // the position: real-HP lane runs in each position (version 9); the dummies' plain-target damage [front, behind]
    p.position?.best ?? null, p.position?.shelter ? 1 : 0, round2(p.position?.ratio ?? null),
    round2(p.position?.front?.dps ?? null), round2(p.position?.behind?.dps ?? null),
    p.position ? [round2(p.position.front?.dummyDps ?? null), round2(p.position.behind?.dummyDps ?? null)] : null,
    round2(p.dps), round2(p.dpsInSkill), round2(p.dpsOutSkill), round2(p.airDps), round2(p.summonDps),
    // the damage split per second of the lane reading (real HP), the dummy probe's without one
    a ? Object.fromEntries(Object.entries(a.dmg).map(([k, v]) => [k, round2(v / win)])) : null,
    // the immortal-dummy reading; damage per cast in skill; the lane at the top hold step (uncapped); the lane's
    // knock-outs and counted leaks; enemies in range [dummy mean, dummy max, lane mean, lane max]; summons that took the
    // field [dummy, lane]
    round2(p.dummyDps), round2(p.skillDmgPerCast), round2(p.topDps), p.lane?.kills ?? null, p.lane?.leaks ?? null,
    d ? [round2(d.crowd.mean), d.crowd.max, round2(p.lane?.crowd?.mean ?? null), p.lane?.crowd?.max ?? null] : null,
    d ? [d.summonsMade, p.lane?.summonsMade ?? null] : null,
    // the single target [enemy key, real HP], its damage per second (all, in, out of skill), knock-outs, first one (s)
    p.stTarget ? [p.stTarget.key, Math.round(p.stTarget.hp)] : null,
    round2(p.stDps), round2(p.stDpsInSkill), round2(p.stDpsOutSkill), p.stKills, round2(p.stTtk),
    round2(p.seen.groundEvades),
    // the single target's damage per second against the band's plain / high-DEF / high-RES targets
    round2(p.stVs?.plain?.total ?? null), round2(p.stVs?.highDef?.total ?? null), round2(p.stVs?.highRes?.total ?? null),
    // the leaders (the last band only, else null): the ranks (botPrtsUnitProfile.js bossReadings) and per leader
    // { d: dmg/s on it, di / do: in / out of skill, s: share of its pool removed, p: on its parts, e: on the escorts
    // (dmg/s), k: escorts knocked out, c: casts, st: { status: uptime share }, x: { status: refused }, el: { element:
    // build-up per s }, r: rank, a: its direct hits' armour ratio, b: 1 = a damage benchmark, read by the ranks }
    p.boss ? round4(p.boss.rank) : null, p.boss ? round4(p.boss.min) : null,
    p.boss ? round4(p.boss.hiddenRank) : null, p.boss ? round4(p.boss.hiddenMin) : null,
    p.boss ? bossCells(p.boss) : null,
    round2(p.vs.plain.total), round2(p.vs.highDef.total), round2(p.vs.highRes.total),
    // the HP check: the damage types whose amount per hit moved with the target's HP; the lane's damage per second
    p.hpCheck?.scaledTypes ?? [], round2(p.hpCheck?.realPerSec ?? null),
    per(d?.vsDef), per(d?.vsRes), d ? round2((d.flat + d.dmg.hpLoss) / win) : 0,
    round2(p.hps), round2(p.summonHps), p.support?.healTargets ?? 0, round2(p.blockerGain),
    p.skill?.state ?? 'none', p.skill?.casts ?? 0, round2(p.skill?.firstCast ?? null), round2(p.skill?.uptime ?? 0),
    p.conditions.map((c) => [c.condition, round2(c.ratio), c.alone ? (c.aloneInferred ? 2 : 1) : 0, round2(c.online)]),
    p.supplied.map((s) => [s.condition, s.supplier, round2(s.dps), round2(s.alone)]),
    Object.fromEntries(Object.entries(p.supplies.statuses).sort().map(([k, v]) => [k, round2(v)])),
    Object.fromEntries(Object.entries(p.supplies.element).sort().map(([k, v]) => [k, round2(v)])),
    p.supplies.bursts,
    Object.fromEntries(Object.entries(ans).map(([k, v]) => [k, round2(v)])),
    Object.fromEntries(Object.entries(jobs).map(([k, v]) => [k, round2(v)])),
    // version 11: the damage reading's skill cycle and the heal per second in / out of skill
    cycleCell(p.skillCycle), round2(p.hpsInSkill), round2(p.hpsOutSkill),
  ];
}

async function measure(o) {
  const t0 = Date.now();
  const c0 = process.cpuUsage();
  const { makeMatch } = await import(pathToFileURL(path.join(ROOT, 'test/match/harness.js')).href);
  const P = await import(pathToFileURL(path.join(ROOT, 'server/match/botPrtsUnitProfile.js')).href);
  const hash = unitTableHash(ROOT, P.PRTS_UNIT_PROFILE_VERSION);
  const h = makeMatch({ mode: 'solo', seed: 7 });
  h.start();
  h.toPrep(2);
  const m = h.m;
  const gd = m.gd;
  const bands = o.bands ?? P.PRTS_PROFILE_BANDS.map((_, i) => i);
  const ids = (o.ids ?? Object.values(gd.raw.chess).filter((r) => !r.isGolden && !r.isHidden && r.visible !== false && !r.isDiy).map((r) => r.chessId)).sort();
  const items = [];
  for (const id of ids) {
    for (const form of ['normal', 'elite']) {
      if (!o.forms.includes(form)) continue;
      if (form === 'elite' && !gd.goldenIdOf?.(id)) continue;
      for (const band of bands) items.push([id, form === 'elite', band, null]);
    }
  }
  // her own custom picks, every skill (diyPickItems), after the pool, in key order; left out of an --ids smoke subset
  if (!o.ids) {
    for (const d of diyPickItems(gd.raw)) {
      for (const form of ['normal', 'elite']) {
        if (!o.forms.includes(form)) continue;
        if (form === 'elite' && !gd.goldenIdOf?.(d.slot)) continue;
        for (const band of bands) items.push([d.slot, form === 'elite', band, d]);
      }
    }
  }
  const [si, sn] = o.shard;
  const mine = items.filter((_, i) => i % sn === si);
  // pass 2: each band's context from the merged pass-1 table (same inputs, same version, all its items)
  const context = {};
  if (o.pass === 2) {
    let t1;
    try {
      t1 = JSON.parse(fs.readFileSync(o.context, 'utf8'));
    } catch (e) {
      fail(`cannot read the pass-1 table ${o.context}: ${e.message}`);
    }
    if (t1.pass !== 1 || t1.hash !== hash || t1.version !== P.PRTS_UNIT_PROFILE_VERSION) fail(`${o.context} is not a pass-1 table of these inputs`);
    for (const band of bands) context[band] = P.prtsProfileContext(t1, band);
  }
  const rows = [];
  const p0 = P.prtsUnitProfileProbes();
  // the last band's boss benchmark flags (prtsBossBenchmarks: 2 reference dealers × the data's leaders, once per run,
  // counted in `probes`), stored in its context so the table carries them and every item of the run reads the same ones
  const last = P.PRTS_PROFILE_BANDS.length - 1;
  if (o.pass === 2 && context[last]) context[last].bossBench = benchOf(P.prtsBossBenchmarks(m));
  for (const [id, elite, band, d] of mine) {
    if ((Date.now() - t0) / 1000 > o.maxSeconds) {
      fs.rmSync(o.out, { force: true });
      fail(`over the time cap of ${o.maxSeconds} s after ${rows.length}/${mine.length} items; partial output deleted`);
    }
    const prof = P.prtsUnitProfile(m, id, {
      elite, round: P.PRTS_PROFILE_BANDS[band][1], phase: o.pass, context: context[band] || null, diy: d ? d.pick : null,
    });
    if (!prof) continue;
    const row = rowOf(prof, band, elite, P);
    // a custom pick's row is keyed by its pick (prtsDiyKey), not by the slot's chess id
    if (d) row[0] = d.key;
    rows.push(row);
  }
  const c = process.cpuUsage(c0);
  h.m.dispose();
  const out = {
    format: FORMAT, version: P.PRTS_UNIT_PROFILE_VERSION, hash, pass: o.pass, shard: [si, sn], items: items.length, measured: mine.length,
    probes: P.prtsUnitProfileProbes() - p0, cpuSeconds: round2((c.user + c.system) / 1e6),
    ...(o.pass === 2 ? { context } : {}), cols: COLS, rows,
  };
  const bytes = writeCapped(o.out, out, o.maxBytes);
  console.log(`pass ${o.pass} shard ${si}/${sn}: ${rows.length} rows of ${mine.length} items, ${out.probes} probe battles, ${out.cpuSeconds} s CPU, ${bytes} bytes`);
}

function merge(o) {
  const parts = o.merge.map((f) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      return fail(`cannot read shard ${f}: ${e.message}`);
    }
  });
  if (!parts.length) fail('no shard files');
  const { hash, version, items, format, pass } = parts[0];
  const n = parts[0].shard?.[1];
  const ctx = JSON.stringify(parts[0].context ?? null);
  const seen = new Set();
  for (const p of parts) {
    if (p.hash !== hash || p.version !== version || p.format !== format || p.items !== items || p.shard?.[1] !== n || p.pass !== pass) fail(`shard ${p.shard} was built from other inputs, another pass or another split`);
    if (JSON.stringify(p.context ?? null) !== ctx) fail(`shard ${p.shard} was measured with another context`);
    if (seen.has(p.shard[0])) fail(`shard ${p.shard[0]} given twice`);
    seen.add(p.shard[0]);
  }
  const missing = [];
  for (let i = 0; i < n; i++) if (!seen.has(i)) missing.push(i);
  if (missing.length) fail(`missing shard(s) ${missing.join(', ')} of ${n}`);
  const rows = parts.flatMap((p) => p.rows);
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || a[2] - b[2] || a[1] - b[1]);
  const measured = parts.reduce((s, p) => s + p.measured, 0);
  if (measured !== items) fail(`shards cover ${measured} of ${items} items`);
  const out = { format, version, hash, pass, items, ...(parts[0].context ? { context: parts[0].context } : {}), cols: parts[0].cols, rows };
  const bytes = writeCapped(o.out, out, o.maxBytes);
  const cpuSeconds = round2(parts.reduce((s, p) => s + p.cpuSeconds, 0));
  const summary = { hash, version, pass, rows: rows.length, items, shards: n, probes: parts.reduce((s, p) => s + p.probes, 0), cpuSeconds, bytes };
  if (o.summary) writeCapped(o.summary, summary, 100_000);
  console.log(JSON.stringify(summary));
}

/** Rank change (places) over which the stability check flags an operator. */
const STABILITY_MAX_SHIFT = 3;

/**
 * The stability check of a final table (`--stability <table> --out <report> [--top 15] [--bands …]`): per band, the top
 * holders by `holds` (normal form) measured again with the SECOND plain pair (each role's `alt` of the table context:
 * the next plain unit of the role) by botPrtsUnitProfile.js prtsSupportedHold; their ranks under both pairs and a flag
 * where a rank moved more than STABILITY_MAX_SHIFT places. Writes { bands: { band: { pairA, pairB, rows, flagged } } }.
 */
async function stability(o) {
  const { makeMatch } = await import(pathToFileURL(path.join(ROOT, 'test/match/harness.js')).href);
  const P = await import(pathToFileURL(path.join(ROOT, 'server/match/botPrtsUnitProfile.js')).href);
  let t;
  try {
    t = JSON.parse(fs.readFileSync(o.stability, 'utf8'));
  } catch (e) {
    return fail(`cannot read ${o.stability}: ${e.message}`);
  }
  if (t.version !== P.PRTS_UNIT_PROFILE_VERSION || t.pass !== 2 || !t.context) fail(`${o.stability} is not a final table of this version`);
  const h = makeMatch({ mode: 'solo', seed: 7 });
  h.start();
  h.toPrep(2);
  const ix = Object.fromEntries(t.cols.map((c, i) => [c, i]));
  const top = Number.isInteger(o.top) && o.top > 0 ? o.top : 15;
  const out = { hash: t.hash, version: t.version, top, maxShift: STABILITY_MAX_SHIFT, bands: {} };
  for (const band of (o.bands ?? Object.keys(t.context).map(Number)).sort((a, b) => a - b)) {
    const a = t.context[band];
    if (!a?.roles?.healer?.alt || !a?.roles?.dealer?.alt) continue;
    const b = { ...a, healer: a.roles.healer.alt, dealer: a.roles.dealer.alt, roles: { ...a.roles, healer: { ...a.roles.healer, alt: a.healer }, dealer: { ...a.roles.dealer, alt: a.dealer } } };
    const rows = t.rows.filter((r) => r[ix.band] === band && r[ix.elite] === 0 && !String(r[ix.id]).startsWith(P.DIY_KEY_PREFIX))
      .map((r) => ({ id: r[ix.id], a: r[ix.jobs]?.holds ?? 0 }))
      .sort((x, y) => y.a - x.a || (x.id < y.id ? -1 : 1)).slice(0, top);
    for (const r of rows) r.b = round2(P.prtsSupportedHold(h.m, r.id, { round: P.PRTS_PROFILE_BANDS[band][1], context: b })?.holds ?? 0);
    const rankB = [...rows].sort((x, y) => y.b - x.b || (x.id < y.id ? -1 : 1)).map((r) => r.id);
    rows.forEach((r, i) => {
      r.rankA = i + 1;
      r.rankB = rankB.indexOf(r.id) + 1;
      r.flag = Math.abs(r.rankA - r.rankB) > STABILITY_MAX_SHIFT;
    });
    out.bands[band] = { pairA: { healer: a.healer, dealer: a.dealer }, pairB: { healer: b.healer, dealer: b.dealer }, rows, flagged: rows.filter((r) => r.flag).map((r) => r.id) };
  }
  h.m.dispose();
  writeCapped(o.out, out, 1_000_000);
  const flagged = Object.values(out.bands).reduce((n, x) => n + x.flagged.length, 0);
  console.log(`stability: ${flagged} of the top ${top} per band moved more than ${STABILITY_MAX_SHIFT} places under the second plain pair`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const o = args(process.argv.slice(2));
  if (o.merge) merge(o);
  else if (o.stability) await stability(o);
  else await measure(o);
}
