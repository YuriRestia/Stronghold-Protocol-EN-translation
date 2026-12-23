#!/usr/bin/env node
// (fork) rlbot #197: Gate P1 offline held-out boss-damage ceiling evaluation for Case-Based Placement Recipes.
// Usage:
//   node tools/eval-gate-p1.mjs --recipes data/bot-placement-recipes.json --human logs/records --bot compute/out/rlbot-records --out compute/out/orca-gate-p1/report.json

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { load, fightBoard } from './board-fight.mjs';
import { Match } from '../server/match/Match.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { ruleLabels } from '../shared/rules.js';
import { planLayoutSteps, LAYOUT_PARAMS } from '../server/match/bot.js';
import { applyRecipeSteps } from '../server/match/botTacticsRecipes.js';

function parseArgs(argv) {
  const opt = {
    recipes: 'data/bot-placement-recipes.json',
    human: 'logs/records',
    bot: 'compute/out/rlbot-records',
    'max-human': '60',
    'max-bot': '200',
    out: 'compute/out/orca-gate-p1/report.json',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    opt[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return opt;
}

function collectGz(dirs) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.json.gz')) out.push(p);
    }
  };
  for (const d of dirs) walk(d);
  return out;
}

function drivePlan(gen) {
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

function planToUnits(plan, origUnits) {
  if (!plan || !plan.size) return null;
  const byUid = new Map(origUnits.map((u) => [u.uid, u]));
  const out = [];
  for (const [uid, val] of plan) {
    if (typeof val !== 'string') continue;
    const orig = byUid.get(uid);
    if (!orig) continue;
    const [rc, dir] = val.split(':');
    const [rStr, cStr] = rc.split(',');
    out.push({ ...orig, row: Number(rStr), col: Number(cStr), dir: dir || orig.dir || 'RIGHT' });
  }
  return out.length ? out : null;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrapMedianCI(arr, samples = 1000, seed = 20261223) {
  if (!arr.length) return [0, 0];
  const rng = mulberry32(seed);
  const meds = new Array(samples);
  const n = arr.length;
  const draw = new Array(n);
  for (let s = 0; s < samples; s++) {
    for (let i = 0; i < n; i++) draw[i] = arr[Math.floor(rng() * n)];
    meds[s] = median(draw);
  }
  meds.sort((a, b) => a - b);
  return [meds[Math.floor(0.025 * samples)], meds[Math.floor(0.975 * samples)]];
}

function collectHeldOutBoards(dirs, { wantHuman, maxCount, recipes }) {
  const out = [];
  const files = collectGz(dirs);
  for (const file of files) {
    if (out.length >= maxCount) break;
    let rec;
    try { rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { continue; }
    const seed = Number(rec.seed) || 0;
    if ((seed >= 5001 && seed <= 5300) || seed % 5 !== 0) continue;
    const { cheats } = ruleLabels(rec.lobbyRules || {}, rec.awarded);
    if (cheats) continue;

    const seatIsHuman = new Map((rec.seats || []).map((s) => [s.seat, s.human !== false]));
    for (const bt of rec.battles || []) {
      if (out.length >= maxCount) break;
      if (bt.synthetic || bt.kind !== 'boss' || !bt.spec?.players?.length || !bt.spec?.boss?.poolMax) continue;
      const key = `${bt.spec.stageId}|boss|${bt.spec.bossId || ''}`;
      const bucket = recipes.buckets?.[key];
      if (!bucket || !bucket.length) continue;

      for (const pl of bt.spec.players) {
        if (out.length >= maxCount) break;
        const isHuman = seatIsHuman.get(pl.playerId) ?? seatIsHuman.get(pl.seat) ?? false;
        if (wantHuman && !isHuman) continue;
        if (!wantHuman && isHuman) continue;
        const colOff = pl.colOffset || 0;
        const units = (pl.units || [])
          .filter((u) => !u.kind || u.kind === 'chess')
          .map((u, idx) => ({ ...u, uid: u.uid ?? (idx + 1), col: (u.col ?? 0) - colOff }));
        if (units.length < 2) continue;
        out.push({ file, seed, key, bucket: bucket.slice(0, 2), bt, pl, units, lobbyRules: rec.lobbyRules || {} });
      }
    }
  }
  return out;
}

const opt = parseArgs(process.argv.slice(2));
const recipes = JSON.parse(fs.readFileSync(path.resolve(String(opt.recipes)), 'utf8'));
const maxHuman = Math.max(1, Number(opt['max-human']) || 60);
const maxBot = Math.max(1, Number(opt['max-bot']) || 200);

const humanDirs = String(opt.human || '').split(',').map((s) => s.trim()).filter(Boolean);
const botDirs = String(opt.bot || '').split(',').map((s) => s.trim()).filter(Boolean);

const humanBoards = collectHeldOutBoards(humanDirs, { wantHuman: true, maxCount: maxHuman, recipes });
const botBoards = collectHeldOutBoards(botDirs, { wantHuman: false, maxCount: maxBot, recipes });

const L = await load();
const quietLog = { info() {}, debug() {}, warn() {}, error() {} };
const matchCache = new Map();

function getPlannerMatch(stageId, bossId, modeId, round, units) {
  const mk = `${stageId}|${bossId}|${modeId}`;
  let m = matchCache.get(mk);
  if (!m) {
    m = new Match({
      roomCode: 'P1',
      mode: 'solo',
      difficulty: 'ABYSS',
      modeId: modeId || 'act2autochess',
      seats: [{ seat: 0, playerId: 'ai_0', name: 'P1', isBot: true, connected: true }],
      seed: 101,
      data: L.raw,
      log: quietLog,
      scheduler: new VirtualScheduler(),
      botRehearsal: 0,
      send: () => true,
      broadcast: () => {},
      onEnd: () => {},
    });
    matchCache.set(mk, m);
  }
  m.stageId = stageId;
  m.stage = m.gd.stage(stageId);
  m.bossId = bossId;
  m.round = round || m.gd.bossRound || 14;
  m.wave = null;
  m._botPath = null;
  const ps = m.players.get('ai_0');
  ps.invalidateDeployMap();
  ps.board.clear();
  const chosen = [];
  for (const u of units) {
    const piece = {
      uid: u.uid,
      kind: 'chess',
      id: u.chessId,
      items: u.items || [],
      diy: u.diy,
      potential: u.potential,
      cultivate: u.cultivate,
    };
    ps.board.set(`${u.row},${u.col}`, piece);
    chosen.push(piece);
  }
  return { m, ps, chosen };
}

function evalSplit(boards, label) {
  const rows = [];
  let errors = 0;
  let firstError = null;
  for (const item of boards) {
    const { bt, pl, units, bucket, lobbyRules } = item;
    const stacks = Object.fromEntries(Object.entries(pl.bonds || {}).map(([b, s]) => [b, s?.layers ?? 0]));
    const tpl = {
      key: `${bt.spec.stageId}|${bt.spec.bossId}`,
      spec: { ...bt.spec, players: [{ ...pl, colOffset: 0, units }] },
      modeId: bt.spec.modeId,
      lobbyRules,
    };
    try {
      const recRes = fightBoard(L, tpl, units, { stacks, seed: bt.spec.seed });
      const { m, ps, chosen } = getPlannerMatch(bt.spec.stageId, bt.spec.bossId, bt.spec.modeId, bt.spec.round, units);

      const legPlan = drivePlan(planLayoutSteps(m, ps, chosen, LAYOUT_PARAMS));
      const legUnits = planToUnits(legPlan, units) || units;
      const legRes = fightBoard(L, tpl, legUnits, { stacks, seed: bt.spec.seed });

      const recDmgs = [];
      for (const recipe of bucket) {
        const rPlan = drivePlan(applyRecipeSteps(m, ps, chosen, recipe));
        const rUnits = planToUnits(rPlan, units);
        if (rUnits) recDmgs.push(fightBoard(L, tpl, rUnits, { stacks, seed: bt.spec.seed }).p120);
      }
      const bestWithRecipes = Math.max(legRes.p120, ...recDmgs);
      const liftPct = legRes.p120 > 0 ? (100 * (bestWithRecipes - legRes.p120)) / legRes.p120 : 0;
      const gap = recRes.p120 - legRes.p120;
      const gapClosedPct = gap > 0.5 ? (100 * (bestWithRecipes - legRes.p120)) / gap : null;
      rows.push({
        recordedP120: recRes.p120,
        legacyP120: legRes.p120,
        bestWithRecipesP120: bestWithRecipes,
        liftPct,
        gapClosedPct,
      });
    } catch (err) {
      errors++;
      if (!firstError) firstError = String(err?.message || err);
    }
  }
  const lifts = rows.map((r) => r.liftPct);
  const gaps = rows.map((r) => r.gapClosedPct).filter((v) => v != null);
  const ci = bootstrapMedianCI(lifts);
  return {
    label,
    n: rows.length,
    errors,
    ...(firstError ? { firstError } : {}),
    medianRecordedP120: +median(rows.map((r) => r.recordedP120)).toFixed(2),
    medianLegacyP120: +median(rows.map((r) => r.legacyP120)).toFixed(2),
    medianWithRecipesP120: +median(rows.map((r) => r.bestWithRecipesP120)).toFixed(2),
    medianLiftPct: +median(lifts).toFixed(2),
    meanLiftPct: +mean(lifts).toFixed(2),
    medianLiftCi95: [+ci[0].toFixed(2), +ci[1].toFixed(2)],
    medianGapClosedPct: gaps.length ? +median(gaps).toFixed(1) : null,
  };
}

const humanSummary = evalSplit(humanBoards, 'human');
const botSummary = evalSplit(botBoards, 'bot');
const combinedLift = humanSummary.n > 0 ? humanSummary.medianLiftPct : botSummary.medianLiftPct;
const verdict = combinedLift >= 10 ? 'PASS (>= +10%)' : combinedLift >= 5 ? 'BORDERLINE (+5%..+10%)' : 'FAIL/CANCEL (< +5%)';

const report = {
  generatedAt: new Date().toISOString(),
  recipesFile: opt.recipes,
  human: humanSummary,
  bot: botSummary,
  verdict,
};

const outPath = path.resolve(String(opt.out));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

console.log('=== GATE P1 REPORT ===');
console.log(JSON.stringify(report, null, 2));
