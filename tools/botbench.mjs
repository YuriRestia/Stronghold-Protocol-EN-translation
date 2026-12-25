#!/usr/bin/env node
// tools/botbench.mjs — measure the AI player (server/match/bot.js): seeded bot-only matches (virtual time, the real
// simulation, the match's default layout rehearsal) with the bot's outcomes, its economy and its decision time.
//
// Usage:
//   node tools/botbench.mjs [--configs solo:FUNNY,solo:HARD,coop4:FUNNY,coop4:HARD] [--seeds N] [--seed S]
//                           [--rehearsal N] [--bot ID] [--json out.json] [--quiet]
//   node tools/botbench.mjs --compare old.json new.json      A/B tables (markdown) of two --json runs
//   --version   official version id (default: act2autochess); workers and JSON records carry it
//   --configs   comma list of <solo|coopN>:<FUNNY|NORMAL|HARD|ABYSS> (coopN = N bot seats, 1–4)
//   --seeds N   matches per config (seeds S..S+N−1, default 10)
//   --seed-list (fork) named suite (`abyss-full64`, `abyss-duck32`) or comma-separated seeds (overrides --seeds/--seed)
//   --rehearsal layouts each bot rehearses per prep (default: the Match default; (fork) up to 64, the legacy bot uses 8 at most)
//   --max-round N (fork) end each match after round N's battle and settlement (1-15): the rounds played stay valid in
//               the JSON, records and prepStats; `stoppedAfter: N` marks the record, and the tables print n/a for the
//               win, boss and Hidden Core columns ("stopped after round N")
//   --json F    write the raw per-match records to F (the input of --compare)
//   --bot ID    registered strategy ID (docs/BOT_STRATEGIES.md); default legacy (SP_BOT_STRATEGY and
//               SP_BOT_STRATEGY_SEATS are not read)
//   --profile F (fork) a tactics profile as JSON instead of --bot: { "id": "…", "tactics": [{ "tactic": "legacy-buy",
//               "params": { "mergeHit": 40 } }, …] }, top first, legacy below (server/match/botStrategies.js
//               profileFromData; the tactics: botTacticsBasic.js, botTacticsLegacy.js)
//   --layers   include per-bond layer events, their nested sources, spending and prep/settlement snapshots in JSON;
//              diagnostic only (timings include tracing overhead). No gameplay or RNG changes.
//   --records D every match is also saved in D as a replayable record, <config>-<seed>.json.gz (the match's own recorder,
//               server/match/records.js: the same shape a human room leaves; reuse them for analysis and training)
//   --trace     (fork, with --records) the PRTS lineup decision trace (server/match/botPrtsTrace.js) of every match, as
//               <record stem>.trace.jsonl.gz beside its record: a header line, the trace entries, a line per round
//               (LP, leaks) and an end line; at most 20 MB of JSON lines per match, then a `truncated` line. Off: nothing
//               is traced or written and the output is unchanged
//   --jobs N    run the matches in N worker threads (outcomes are identical; the timings are then inflated by the
//               parallel load — measure decision time with --jobs 1)
//   --rules R   lobby rules for every match, as key=value pairs (shared/rules.js RULES; e.g. ccPatriot=1,ccBoss=2;
//               a bare key = 1): the SPA-CC tags, cheats and other modifiers. The bot plays as usual (it does not know
//               the tags), so this measures how much a tag costs a tag-unaware player
//   --scenario F (fork) a scenario test as JSON (tools/scenario.mjs): gifts of operators, items or funds to the bot
//               seats at a round's prep start, the same on every seed; records carry rec.scenario (what was given)
//   --seat-bots S  (fork) a different registered strategy per bot seat: `0:legacy,1:evobot` (Match botStrategySeats; the
//               seats not listed play --bot / --profile / legacy). Records carry rec.seatBots.
//   --seat-streams (fork) enable per-seat RNG streams and reserved UID blocks (`Match seatStreams: true`), matching
//               host-browser determinism (`docs/host-browser-bots.md` Part B3). Records carry `rec.seatStreams`.
//   --band ID   force the opening pickBand hook (e.g. band_cannot) in every bot seat, or per seat: `0:band_a,1:band_b` (the
//               seats not listed pick as usual; any config, solo or coop); keep gd.bandIds() and
//               gd.bandBondIds() intact for later effects. Previously these were replaced with [ID] and [] for
//               the entire match. These are different experiments; rerun both sides when comparing old results.
//               The forced hook also skips the weighted picker's RNG draw. See docs/BOT_STRATEGIES.md.
//   --band-by-seed L (fork) a band lineup per seed, `10001=band_a+band_b+band_c+band_d,10002=...` (seat order, band ids
//               checked against data/bands.json); every seed of the run needs an entry. Not with --band.
//   --prts-hypers N (fork) PRTS tuning switch: the team's hyper slots, 1 or 2 forced, or auto (Match option
//               prtsHypers, botPrtsRoles.js prtsHyperMode; absent = auto, the default). Records carry rec.prtsHypers
//               when given.
//   --prts-hyper-judge J (fork) PRTS measurement switch: how a designated hyper is judged, signal (the default: the
//               stacks-first order while her anchors signal no leak, else the anchor order), anchor (always the anchor
//               order) or always (always the stacks-first order) (Match option prtsHyperJudge, botPrtsJudge.js
//               prtsHyperJudge). Records carry rec.prtsHyperJudge when given.
//
// Per match: victory, rounds passed, LP left (the alive players at the end; a won Final Assault: the team LP), and per
// bot and round: LP, shop level, deployed units, active bonds and Σ bond tiers, activated layers, board value (Σ shop
// price of the deployed chess, an elite = goldenCopies copies), elites deployed, items equipped, funds lost at the prep
// end (leftover funds are lost, PlayerState.endPrep), leaks (bounty leaks apart) and the bounty cards taken — with the
// bot's own kill-chance estimate when the bot has one (bot.bountyKillChance) for a calibration table, and the best
// estimate among the draft's cards (was a likelier card on offer?).
// Decision time: every bot prep runs in one scheduler callback in virtual time (Match.scheduleBotPrep); the tool times
// those callbacks (Match.later on the instance; wall clock and process CPU time) and splits off the rehearsal battles'
// stepping (Battle.step of the rehearsal fields 'r:<pid>') — "heuristics" = the prep minus the rehearsal. A 机变 pick is
// the SP_DRAFT callback in which a bot's pick landed. Wall-clock numbers depend on the host load: compare runs made
// back to back with --jobs 1.

import { createSurrogateBattleClass } from '../server/match/ml/SurrogateBattle.js';
import { parseScenario, applyScenario } from './scenario.mjs';
import { toolVersion } from './versions/runtime.mjs';
import { DEFAULT_VERSION } from '../shared/versions.js';
import { performance } from 'node:perf_hooks';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { installRecorder, finishRecord } from '../server/match/records.js';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { traceLayers } from './ai/layer-trace.mjs';
import { runMatch, strategyMetrics, aggregateStrategies } from './ai/run-match.mjs';
import { Match } from '../server/match/Match.js';
import { defineBotStrategy } from '../server/match/botStrategyContract.js';
import { profileFromData } from '../server/match/botStrategies.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { getData } from '../server/data.js';
import { parseBandBySeed, resolveSeedList } from './botbench-suites.mjs';
import { prepStatsOf } from './botbench-earlymid.mjs';

const argv = isMainThread ? process.argv.slice(2) : workerData.argv;
const opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  opt[k] = v;
}

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
};
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

if (opt.compare) {
  const files = [opt.compare, ...argv.filter((a) => !a.startsWith('--') && a !== opt.compare)];
  compare(files.map((f) => JSON.parse(readFileSync(f, 'utf8'))), files.map((f) => f.replace(/^.*\//, '').replace(/\.json$/, '')));
  process.exit(0);
}

const data = getData({ log: { warn() {}, error() {}, info() {} } });
const configs = String(opt.configs || 'solo:FUNNY,solo:HARD,coop4:FUNNY,coop4:HARD').split(',').map((s) => {
  const [m, d] = s.split(':');
  const solo = m === 'solo';
  return { name: s, mode: solo ? 'solo' : 'coop', players: solo ? 1 : Math.max(1, Math.min(4, Number(m.replace('coop', '')) || 4)), difficulty: String(d || 'NORMAL').toUpperCase() };
});
const seeds = Math.max(1, Number(opt.seeds) || 10);
const seed0 = Number(opt.seed) || 1;
const seedList = opt['seed-list'] && opt['seed-list'] !== true ? resolveSeedList(opt['seed-list']) : null;
const rules = opt.rules && opt.rules !== true
  ? Object.fromEntries(String(opt.rules).split(',').filter(Boolean).map((kv) => {
    const [k, v] = kv.split('=');
    return [k, v === undefined ? 1 : v === 'true' ? true : v === 'false' ? false : Number.isNaN(Number(v)) ? v : Number(v)];
  }))
  : undefined;
// (fork) --profile: built once per thread from the same file, so every worker plays the same profile
const profile = opt.profile ? profileFromData(JSON.parse(readFileSync(String(opt.profile), 'utf8'))) : null;
if (profile && opt.bot) throw new Error('--bot and --profile: give one');
// (fork) --sampler SPACE: a profile drawn per match from its seed (tools/profile-sampler.mjs); the knobs are logged with it
if (opt.sampler && (profile || opt.bot)) throw new Error('--sampler replaces --bot and --profile');
const sampler = opt.sampler ? (await import('./profile-sampler.mjs')).sampleProfile : null;
// (fork) --seat-bots / --band by seat: checked against every config's seat count, so a typo never runs a plain bench
const seatBots = opt['seat-bots'] && opt['seat-bots'] !== true ? String(opt['seat-bots']) : null;
const bandList = opt.band && opt.band !== true && String(opt.band).includes(':') ? Object.fromEntries(String(opt.band).split(',').map((kv) => kv.split(':').map((x) => x.trim()))) : null;
// (fork) --band-by-seed: a band lineup per seed, `10001=band_a+band_b+band_c+band_d,10002=...` (seat order); every seed
// of the run needs a full entry, so a typo or a missing seed fails before any match runs
const bandBySeed = opt['band-by-seed'] && opt['band-by-seed'] !== true ? parseBandBySeed(String(opt['band-by-seed'])) : null;
if (bandBySeed && opt.band) throw new Error('--band-by-seed and --band: give one');
const bandFor = (seat, seed) => (bandBySeed ? bandBySeed.get(seed)?.[seat] : bandList ? bandList[seat] : opt.band && opt.band !== true ? String(opt.band) : undefined);
for (const [what, seats] of [['--seat-bots', seatBots ? seatBots.split(',').map((p) => p.split(':')[0].trim()) : []], ['--band', bandList ? Object.keys(bandList) : []]]) {
  for (const s of seats) for (const c of configs) if (!/^\d+$/.test(s) || Number(s) >= c.players) throw new Error(`${what}: seat ${s} does not exist in ${c.name}`);
}
const scenarioRaw = opt.scenario ? JSON.parse(readFileSync(String(opt.scenario), 'utf8')) : null;
const scenario = scenarioRaw ? parseScenario(scenarioRaw) : null;
const recordsDir = opt.records && opt.records !== true ? String(opt.records) : null;
if (recordsDir && isMainThread) mkdirSync(recordsDir, { recursive: true });
const surrogateModelPath = opt['surrogate-battle'] && opt['surrogate-battle'] !== true ? String(opt['surrogate-battle']) : null;
const surrogateModel = surrogateModelPath ? JSON.parse(readFileSync(surrogateModelPath, 'utf8')) : null;
const surrogateBattleClass = surrogateModel ? createSurrogateBattleClass(surrogateModel, data) : null;
// (fork) --trace: the PRTS lineup trace of each match beside its record (traceFileText)
const traceOn = opt.trace === true || opt.trace === 'true' || opt.trace === '1';
if (traceOn && !recordsDir) throw new Error('--trace needs --records D (the trace files go beside the records)');
const TRACE_FILE_MAX = 20 * 1000 * 1000;
const rehearsal = opt.rehearsal != null && opt.rehearsal !== true
  ? Math.max(0, Math.floor(Number(opt.rehearsal) || 0))
  : surrogateBattleClass ? 0 : undefined;
const seatStreams = opt['seat-streams'] === true || opt['seat-streams'] === 'true' || opt['seat-streams'] === '1';
// (fork) --max-round N: each match ends cleanly after round N's battle and settlement (a truncated run: no win, boss or
// Hidden Core numbers; the summaries print n/a for them and say "stopped after round N")
const maxRound = opt['max-round'] != null && opt['max-round'] !== true && String(opt['max-round']).trim() !== ''
  ? Math.trunc(Number(opt['max-round'])) : null;
if (maxRound != null && !(maxRound >= 1 && maxRound <= 15)) throw new Error('--max-round: a round from 1 to 15');
// (fork) --prts-hypers N: the PRTS team's hyper slots for this sweep (1 or 2 forced, or auto); absent, the match
// default (auto)
const prtsHypersRaw = opt['prts-hypers'] != null && opt['prts-hypers'] !== true ? String(opt['prts-hypers']).trim() : '';
const prtsHypers = prtsHypersRaw === '' ? null : prtsHypersRaw === 'auto' ? 'auto' : Number(prtsHypersRaw);
if (prtsHypers != null && prtsHypers !== 1 && prtsHypers !== 2 && prtsHypers !== 'auto') {
  throw new Error('--prts-hypers: 1, 2 or auto');
}
// (fork) --prts-hyper-judge J: how a designated hyper is judged for this sweep (signal, anchor or always); absent, the
// match default (signal)
const prtsHyperJudgeRaw = opt['prts-hyper-judge'] != null && opt['prts-hyper-judge'] !== true
  ? String(opt['prts-hyper-judge']).trim()
  : '';
const prtsHyperJudge = prtsHyperJudgeRaw === '' ? null : prtsHyperJudgeRaw;
if (prtsHyperJudge != null && !['signal', 'anchor', 'always'].includes(prtsHyperJudge)) {
  throw new Error('--prts-hyper-judge: signal, anchor or always');
}

async function runOne(cfg, seed) {
  const sched = new VirtualScheduler();
  const sampled = sampler ? sampler(String(opt.sampler), seed) : null;
  const seats = [];
  for (let i = 0; i < cfg.players; i++) seats.push({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true });
  let summary = null;
  const errors = [];
  const log = { info() {}, debug() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ')) };
  const m = new Match({
    roomCode: 'BENCH', mode: cfg.mode, difficulty: cfg.difficulty, seats, seed, data, log, scheduler: sched, botRehearsal: rehearsal, rules, lobbyRules: rules,
    ...(surrogateBattleClass ? { BattleClass: surrogateBattleClass } : {}),
    seatStreams,
    ...(prtsHypers != null ? { prtsHypers } : {}),
    ...(prtsHyperJudge != null ? { prtsHyperJudge } : {}),
    botStrategy: sampled ? profileFromData(sampled.def) : profile || opt.bot || 'legacy', botStrategySeats: seatBots ?? {},
    send: () => true, broadcast: () => {}, onEnd: (s) => { summary = s; },
  });
  // Test-only band forcing overrides the selected picker, preserving real band metadata for custom strategies.
  if (opt.band || bandBySeed) {
    const force = (s) => defineBotStrategy({ id: s.id, base: s, pickBand: (mm, ps) => bandFor(ps.seat, seed) ?? s.pickBand(mm, ps) });
    m.bot = force(m.bot);
    m.seatBots = Object.freeze(Object.fromEntries(Object.entries(m.seatBots).map(([seat, s]) => [seat, force(s)])));
  }
  // detail mode: funds by source, bench, PRTS roles, battle ends, joint defence (records.js header); the live server never sets it
  if (recordsDir) installRecorder(m, { detail: true });
  if (traceOn) m._prtsTrace = [];
  const rec = { config: cfg.name, botStrategy: m.bot.id, ...(seatStreams ? { seatStreams: true } : {}), ...(prtsHypers != null ? { prtsHypers } : {}), ...(prtsHyperJudge != null ? { prtsHyperJudge } : {}), ...(seatBots ? { seatBots: Object.fromEntries(Object.entries(m.seatBots).map(([s, b]) => [s, b.id])) } : {}), seed, ...(sampled ? { knobs: sampled.knobs } : {}), stageId: m.stageId, bossId: m.bossId, hiddenBossId: m.hiddenBossId, preps: [], economy: [], picks: [], rounds: [], bounties: [] };
  if (scenario) { parseScenario(scenarioRaw, m.gd); rec.scenario = { id: scenario.id, given: applyScenario(m, scenario) }; rec.stageId = m.stageId; rec.bossId = m.bossId; }
  rec.disabledBonds = [...(m.disabledBonds ?? [])];   // the match's random Alliance bans: their operators are not in the pool
  // (fork) each seat's custom (自选) loadout as fielded: pid -> [[slot, charId, skillIndex], …] (at most 4 a seat;
  // seats without picks left out); the sweep summary's custom pick table reads it (botbench-earlymid.mjs)
  const diy = m.order.filter((ps) => Object.keys(ps.diy || {}).length)
    .map((ps) => [ps.playerId, Object.entries(ps.diy).slice(0, 4).map(([slot, p]) => [slot, p.charId, p.skillIndex])]);
  if (diy.length) rec.diy = Object.fromEntries(diy);
  if (toolVersion !== DEFAULT_VERSION) rec.version = toolVersion;
  const traceSnapshot = opt.layers ? traceLayers(m, rec) : null;
  // rehearsal stepping time (Battle.step of the rehearsal fields)
  let rehMs = 0;
  const newBattle = m.newBattle.bind(m);
  m.newBattle = (o) => {
    const b = newBattle(o);
    if (o && typeof o.fieldId === 'string' && o.fieldId.startsWith('r:') && typeof b.step === 'function') {
      const step = b.step.bind(b);
      b.step = () => { const t0 = performance.now(); try { return step(); } finally { rehMs += performance.now() - t0; } };
    }
    return b;
  };
  // every scheduler callback timed; a callback during which a bot became ready in PREP was that bot's prep
  const later = m.later.bind(m);
  let calMs = 0; // the tool's own calibration work inside a callback (subtracted)
  m.later = (ms, fn) => later(ms, () => {
    const before = new Map([...m.players.values()].map((p) => [p.playerId, p.ready]));
    const picked = m.sp ? Object.keys(m.sp.picks).length : 0;
    const phase = m.phase;
    const round = m.round;
    const r0 = rehMs;
    const c0 = calMs;
    const u0 = process.cpuUsage();
    const t0 = performance.now();
    fn();
    const wall = performance.now() - t0;
    const u = process.cpuUsage(u0);
    const dt = wall - (calMs - c0);
    // CPU time of the callback (less sensitive to the host load than wall clock; the rehearsal's share by wall ratio)
    const cpu = Math.max(0, (u.user + u.system) / 1000 - (calMs - c0));
    if (phase === 'SP_DRAFT' && m.sp && Object.keys(m.sp.picks).length > picked) rec.picks.push({ round, ms: dt });
    if (phase !== 'PREP') return;
    for (const p of m.players.values()) {
      if (p.isBot && before.get(p.playerId) === false && p.ready) rec.preps.push({ round, pid: p.playerId, ms: dt, rehMs: rehMs - r0, cpu, rehCpu: dt > 0 ? cpu * ((rehMs - r0) / dt) : 0 });
    }
  });
  // 机变 picks (cheap, timed per call) and bounties taken
  const apply = m._applyCard.bind(m);
  m._applyCard = (ps, idx) => {
    const card = m.sp && m.sp.cards[idx];
    if (card && card.kind === 'bounty') {
      // the bot's own kill-chance estimate (when this bot version has one), for the calibration table
      const c0 = performance.now();
      const p = m.bot.bountyKillChance(m, ps, card);
      // the best estimate among the draft's bounty cards still untaken (was a likelier one on offer?)
      const best = p == null ? null : Math.max(p, ...m.sp.cards.filter((c) => c && c.kind === 'bounty' && m.sp.taken[c.idx] == null).map((c) => m.bot.bountyKillChance(m, ps, c)));
      calMs += performance.now() - c0;
      rec.bounties.push({ round: m.round, pid: ps.playerId, enemyKey: card.enemyKey, count: card.count, tier: card.tier, payout: card.payout, battles: card.rounds, p, best });
    }
    return apply(ps, idx);
  };
  // funds a player still holds when the prep ends (lost unless its band keeps them)
  const lost = {};
  for (const ps of m.players.values()) {
    const endPrep = ps.endPrep.bind(ps);
    ps.endPrep = () => {
      const expired = m.gd.leftoverKeptBands.includes(ps.bandId) ? 0 : ps.funds;
      (lost[m.round] ||= {})[ps.playerId] = expired;
      rec.economy.push({ round: m.round, pid: ps.playerId, bandId: ps.bandId, level: ps.shop.level,
        lost: expired, refreshes: ps.round.refreshes });
      return endPrep();
    };
  }
  // --max-round: the settlement of round N finishes the match instead of starting round N + 1 (the match's own finish:
  // its result, record and summary are those of a match that ended there). A boss round has no settlement and plays out.
  let stopped = false;
  if (maxRound != null) {
    const afterSettle = m.afterSettle.bind(m);
    m.afterSettle = () => {
      if (m.round >= maxRound && m.alivePlayers().length && !m.ended) {
        stopped = true;
        m.finish({ victory: false, reason: 'stopped' });
        return;
      }
      afterSettle();
    };
  }
  let last = '';
  const t0 = performance.now();
  m.start();
  await runMatch(m, () => {
    const key = `${m.phase}:${m.round}`;
    if (key !== last) {
      last = key;
      if (['SETTLE', 'RESULT'].includes(m.phase)) traceSnapshot?.();
      if (m.phase === 'SETTLE' || (m.phase === 'RESULT' && (m.round === m.gd.bossRound || m.round === m.gd.hiddenRound))) {
        const row = { round: m.round, players: {} };
        for (const ps of m.order) {
          const r = m.lastResults.get(ps.playerId);
          let value = 0;
          let elites = 0;
          for (const p of ps.board.values()) {
            if (p.kind !== 'chess') continue;
            const golden = m.gd.isGolden(p.id);
            if (golden) elites++;
            value += m.gd.chessPrice(m.gd.baseIdOf(p.id)) * (golden ? m.gd.goldenCopies : 1);
          }
          const active = Object.values(ps.bonds).filter((b) => b.active);
          const leaked = r ? (r.leaked || []).filter((l) => l.counted !== false) : [];
          row.players[ps.playerId] = {
            lp: ps.lp, alive: ps.alive, level: ps.shop.level, units: ps.deployCount, bonds: active.length,
            tiers: active.reduce((s, b) => s + (b.tier || 0), 0), layers: ps.activatedLayers(), value, elites,
            items: [...ps.board.values()].reduce((s, p) => s + (p.kind === 'chess' ? (p.items || []).length : 0), 0),
            lost: lost[m.round] ? lost[m.round][ps.playerId] ?? null : null,
            killed: r ? r.killed : null, total: r ? r.total : null,
            leaks: leaked.length, bountyLeaks: leaked.filter((l) => l.tag === 'bounty').length,
            bountyKeys: leaked.filter((l) => l.tag === 'bounty').map((l) => l.enemyKey),
          };
          // a PRTS seat's designated role this round (botPrtsMacro.js syncPrtsState), for the per-strategy role share
          const prtsSt = ps.botStrategyState?.prts;
          const role = prtsSt?.designatedRole || prtsSt?.role;
          if (role) row.players[ps.playerId].role = role;
        }
        if (m.teamLp != null) row.teamLp = m.teamLp;
        rec.rounds.push(row);
      }
    }
    return summary != null;
  }, { maxSteps: 5e6 });
  if (!summary) errors.push('match did not end');
  rec.strategyMetrics = strategyMetrics(m, summary);
  rec.external = m.externalAI?.metrics;
  rec.ms = performance.now() - t0;
  rec.errors = errors.length + m.errorCount;
  // Keep diagnostics in the JSON so a nonzero benchmark count is actionable.
  if (errors.length) rec.errorMessages = errors;
  if (m.errors.length) rec.matchErrors = m.errors;
  if (stopped) rec.stoppedAfter = maxRound; // the summaries print n/a for win, boss and Hidden Core numbers
  rec.victory = !!(summary && summary.victory);
  rec.roundsPassed = summary ? summary.roundsPassed : 0;
  rec.hidden = !!(summary && summary.hiddenReached);
  rec.hiddenWin = !!(summary && summary.hiddenCleared);
  rec.bossRound = m.gd.bossRound;
  const bossRow = rec.rounds.find((row) => row.round === m.gd.bossRound);
  rec.r14Layers = bossRow
    ? Object.values(bossRow.players || {}).reduce((sum, p) => sum + (p.layers || 0), 0)
    : null;
  const alive = m.order.filter((p) => p.alive);
  rec.lpLeft = rec.victory && m.teamLp != null ? m.teamLp : alive.reduce((s, p) => s + Math.max(0, p.lpAtFinal ?? p.lp), 0);
  rec.players = (summary && summary.players ? summary.players : []).map((p) => ({ pid: p.playerId, band: p.bandId, rounds: p.roundsPassed, merges: p.stats.merges, spent: p.stats.gold }));
  if (surrogateModel) rec.fastForward = { modelId: surrogateModel.modelId ?? 'surrogate', steps: surrogateModel.trainMeta?.steps ?? 0, size: surrogateModel.size ?? null };
  if (recordsDir && summary) {
    const full = finishRecord(m, summary);
    if (full && surrogateModel) full.fastForward = { ...rec.fastForward, file: surrogateModelPath };
    // rounds 1-10 only, a few numbers per seat and round: the sweep summary's "Early and mid game" section reads it
    if (full) rec.prepStats = prepStatsOf(full);
    const scenTag = scenario?.id ? `-${String(scenario.id).replace(/[^A-Za-z0-9_.-]/g, '_')}` : '';
    const stem = `${recordsDir}/${rec.botStrategy}${scenTag}-${cfg.name.replace(/[^A-Za-z0-9_.-]/g, '_')}-${seed}`;
    if (full) writeFileSync(`${stem}.json.gz`, gzipSync(JSON.stringify(full)));
    if (full && sampled) writeFileSync(`${stem}.knobs.json`, JSON.stringify(sampled.knobs)); // read by game-vectors extract
  }
  if (traceOn) {
    const stem = `${recordsDir}/${rec.botStrategy}-${cfg.name.replace(/[^A-Za-z0-9_.-]/g, "_")}-${seed}`;
    writeFileSync(`${stem}.trace.jsonl.gz`, gzipSync(traceFileText(m, rec, summary)));
  }
  m.dispose();
  return rec;
}

/**
 * (fork) --trace: one match's PRTS lineup trace as JSON lines — a header, the entries, a settle line per round (each
 * seat's LP and counted leaks) and an end line — cut at TRACE_FILE_MAX bytes with a `truncated` line.
 */
function traceFileText(m, rec, summary) {
  const seatOf = new Map(m.order.map((ps) => [ps.playerId, ps.seat]));
  const lines = [{
    kind: 'header', seed: rec.seed, config: rec.config, bot: rec.botStrategy, stageId: rec.stageId, bossId: rec.bossId,
    hiddenBossId: rec.hiddenBossId, disabledBonds: rec.disabledBonds, bands: Object.fromEntries(m.order.map((ps) => [ps.seat, ps.bandId])),
  }];
  const out = [];
  let bytes = 0;
  let truncated = false;
  const add = (o) => {
    const line = JSON.stringify(o) + '\n';
    if (bytes + line.length > TRACE_FILE_MAX) {
      truncated = true;
      return false;
    }
    out.push(line);
    bytes += line.length;
    return true;
  };
  for (const o of lines) add(o);
  for (const e of m._prtsTrace) if (!add(e)) break;
  for (const row of rec.rounds) {
    if (truncated) break;
    const seats = Object.entries(row.players).map(([pid, p]) => ({ s: seatOf.get(pid), lp: p.lp, alive: p.alive, leaks: p.leaks, killed: p.killed, total: p.total }));
    add({ kind: 'settle', r: row.round, seats });
  }
  if (!truncated) {
    add({ kind: 'end', partial: !summary, victory: rec.victory, roundsPassed: rec.roundsPassed, traceEntries: m._prtsTrace.length });
  }
  if (truncated) out.push(JSON.stringify({ kind: 'truncated', bytes }) + '\n');
  return out.join('');
}

if (bandBySeed) {
  const run = seedList ?? Array.from({ length: seeds }, (_, i) => seed0 + i);
  for (const sd of run) {
    const lineup = bandBySeed.get(sd);
    if (!lineup) throw new Error(`--band-by-seed: no lineup for seed ${sd}`);
    for (const c of configs) if (lineup.length < c.players) throw new Error(`--band-by-seed: seed ${sd} has ${lineup.length} bands for ${c.name}`);
  }
}

const tasks = [];
for (const cfg of configs) {
  if (seedList) {
    for (const s of seedList) tasks.push([cfg, s]);
  } else {
    for (let i = 0; i < seeds; i++) tasks.push([cfg, seed0 + i]);
  }
}
const jobs = Math.max(1, Math.min(16, Number(opt.jobs) || 1));
if (!isMainThread) {
  for (const i of workerData.indexes) parentPort.postMessage({ i, rec: await runOne(...tasks[i]) });
} else {
  const all = new Array(tasks.length);
  const note = (r) => { if (!opt.quiet) process.stderr.write(`${r.config} seed ${r.seed}: ${r.victory ? 'WIN ' : 'loss'} rounds ${r.roundsPassed} lp ${r.lpLeft} · ${Math.round(r.ms)} ms\n`); };
  if (jobs === 1) {
    for (let i = 0; i < tasks.length; i++) { all[i] = await runOne(...tasks[i]); note(all[i]); }
  } else {
    await Promise.all(Array.from({ length: jobs }, (_, j) => new Promise((resolve, reject) => {
      const indexes = tasks.map((_, i) => i).filter((i) => i % jobs === j);
      const w = new Worker(new URL(import.meta.url), { workerData: { argv, indexes } });
      w.on('message', ({ i, rec }) => { all[i] = rec; note(rec); });
      w.on('error', reject);
      w.on('exit', resolve);
    })));
  }
  if (opt.json === '-') { console.log(JSON.stringify(all)); process.exitCode = all.some(r => r.errors) ? 1 : 0; }
  else {
    if (opt.json) writeFileSync(opt.json, JSON.stringify(all));
    compare([all], ['run']);
    if (all.some(r => r.errors)) process.exitCode = 1;
  }
}

// ---- tables ---------------------------------------------------------------------------------------------------
/** (fork) "stopped after round N" when any record of these was cut by --max-round, else ''. */
function stoppedLabel(records) {
  const at = [...new Set(records.filter((r) => r && r.stoppedAfter != null).map((r) => r.stoppedAfter))].sort((a, b) => a - b);
  return at.length ? `stopped after round ${at.join(' / ')}` : '';
}

function stats(records) {
  const preps = records.flatMap((r) => r.preps);
  const heur = preps.map((p) => p.ms - p.rehMs);
  const rounds = records.flatMap((r) => r.rounds.flatMap((row) => Object.values(row.players).filter((p) => p.alive || p.leaks != null).map((p) => ({ ...p, round: row.round }))));
  const at = (rd, f) => avg(rounds.filter((p) => p.round === rd && p.alive).map(f));
  const economy = records.flatMap(r => r.economy || []);
  const lostPerPrep = economy.length ? economy.map(p => p.lost) : rounds.filter((p) => p.lost != null).map((p) => p.lost);
  const merges = records.flatMap((r) => r.players.map((p) => p.merges));
  const bountyLeaks = records.reduce((s, r) => s + r.rounds.reduce((t, row) => t + Object.values(row.players).reduce((u, p) => u + (p.bountyLeaks || 0), 0), 0), 0);
  const leaksAll = records.reduce((s, r) => s + r.rounds.reduce((t, row) => t + Object.values(row.players).reduce((u, p) => u + (p.leaks || 0), 0), 0), 0);
  const hiddenWins = records.filter((r) => {
    if (r.hiddenWin != null) return !!r.hiddenWin;
    return !!(r.victory && r.hidden && r.roundsPassed > r.bossRound);
  }).length;
  const r14LayersList = records.map((r) => {
    if (r.r14Layers != null) return r.r14Layers;
    const row = (r.rounds || []).find((x) => x.round === r.bossRound);
    return row ? Object.values(row.players || {}).reduce((sum, p) => sum + (p.layers || 0), 0) : null;
  }).filter((v) => v != null);
  return {
    n: records.length,
    wins: records.filter((r) => r.victory).length,
    rounds: avg(records.map((r) => r.roundsPassed)),
    lpLeft: avg(records.map((r) => r.lpLeft)),
    // alive when the Final Assault began: rounds passed ≥ boss round − 1 (results.js: a lost Final Assault = bossRound − 1)
    reachedBoss: records.filter((r) => r.roundsPassed >= r.bossRound - 1).length,
    hidden: records.filter((r) => r.hidden).length,
    hiddenWins,
    r14Layers: r14LayersList.length ? avg(r14LayersList) : null,
    lost: avg(lostPerPrep),
    refreshes: economy.length ? avg(economy.map(p => p.refreshes)) : null,
    merges: avg(merges),
    leaks: leaksAll / Math.max(1, records.length),
    bounties: records.reduce((s, r) => s + r.bounties.length, 0),
    bountyLeaks,
    errors: records.reduce((s, r) => s + r.errors, 0),
    value: [4, 7, 10, 13].map((rd) => at(rd, (p) => p.value)),
    tiers: [4, 7, 10, 13].map((rd) => at(rd, (p) => p.tiers)),
    layers: [4, 7, 10, 13].map((rd) => at(rd, (p) => p.layers)),
    elites: [4, 7, 10, 13].map((rd) => at(rd, (p) => p.elites)),
    level: [4, 7, 10, 13].map((rd) => at(rd, (p) => p.level)),
    prepN: preps.length,
    prepP50: pct(preps.map((p) => p.ms), 50), prepP95: pct(preps.map((p) => p.ms), 95),
    // the same rounds for both bots: R1–R10 (a stronger bot plays more of the expensive late rounds)
    early: (() => { const e = preps.filter((p) => p.round <= 10); return { n: e.length, p50: pct(e.map((p) => p.ms), 50), p95: pct(e.map((p) => p.ms), 95), h50: pct(e.map((p) => p.ms - p.rehMs), 50), h95: pct(e.map((p) => p.ms - p.rehMs), 95) }; })(),
    cpuP50: pct(preps.map((p) => p.cpu ?? 0), 50), cpuP95: pct(preps.map((p) => p.cpu ?? 0), 95),
    hcpuP50: pct(preps.map((p) => (p.cpu ?? 0) - (p.rehCpu ?? 0)), 50), hcpuP95: pct(preps.map((p) => (p.cpu ?? 0) - (p.rehCpu ?? 0)), 95),
    cpuSum: preps.reduce((a, p) => a + (p.cpu ?? 0), 0), hcpuSum: preps.reduce((a, p) => a + (p.cpu ?? 0) - (p.rehCpu ?? 0), 0),
    pickP50: pct(records.flatMap((r) => r.picks.map((x) => x.ms)), 50), pickP95: pct(records.flatMap((r) => r.picks.map((x) => x.ms)), 95),
    pickN: records.reduce((n, r) => n + r.picks.length, 0),
    heurP50: pct(heur, 50), heurP95: pct(heur, 95),
    rehP50: pct(preps.map((p) => p.rehMs), 50), rehP95: pct(preps.map((p) => p.rehMs), 95),
    ms: records.reduce((s, r) => s + r.ms, 0),
  };
}

function compare(runs, names) {
  console.log('strategy outcomes (means per seat; wins and IO totals):');
  runs.forEach((records, i) => console.log(JSON.stringify({ run: names[i], strategies: aggregateStrategies(records) })));
  const cfgs = [...new Set(runs.flatMap((rs) => rs.map((r) => r.config)))];
  const f1 = (x) => x.toFixed(1);
  const f2 = (x) => x.toFixed(2);
  const four = (a, f = f1) => a.map(f).join(' / ');
  console.log('\n| config | run | matches | wins | HC unlock | HC win | boss layers | rounds passed | LP left | reached boss | leaks/match | bounties (leaked) | funds lost/prep | refreshes/prep | merges/bot | errors |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const c of cfgs) runs.forEach((rs, i) => {
    const recs = rs.filter((r) => r.config === c);
    const s = stats(recs);
    if (!s.n) return;
    // (fork) --max-round: a truncated match has no win, boss or Hidden Core outcome
    const cut = stoppedLabel(recs);
    const hcUnlPct = Math.round((100 * s.hidden) / s.n);
    const hcWinPct = Math.round((100 * s.hiddenWins) / s.n);
    const bossL = cut || s.r14Layers == null ? 'n/a' : s.r14Layers.toFixed(0);
    const na = (text) => (cut ? 'n/a' : text);
    console.log(`| ${c} | ${names[i]}${cut ? ` (${cut})` : ''} | ${s.n} | ${na(`${s.wins} (${Math.round((100 * s.wins) / s.n)} %)`)} | ${na(`${s.hidden} (${hcUnlPct} %)`)} | ${na(`${s.hiddenWins} (${hcWinPct} %)`)} | ${bossL} | ${f2(s.rounds)} | ${f1(s.lpLeft)} | ${na(String(s.reachedBoss))} | ${f1(s.leaks)} | ${s.bounties} (${s.bountyLeaks}) | ${f2(s.lost)} | ${s.refreshes == null ? 'n/a' : f2(s.refreshes)} | ${f2(s.merges)} | ${s.errors} |`);
  });
  console.log('\n| config | run | shop level R4/7/10/13 | board value R4/7/10/13 | Σ bond tiers | activated layers | elites deployed |');
  console.log('|---|---|---|---|---|---|---|');
  for (const c of cfgs) runs.forEach((rs, i) => {
    const s = stats(rs.filter((r) => r.config === c));
    if (!s.n) return;
    console.log(`| ${c} | ${names[i]} | ${four(s.level)} | ${four(s.value)} | ${four(s.tiers)} | ${four(s.layers, (x) => x.toFixed(0))} | ${four(s.elites)} |`);
  });
  console.log('\n| config | run | leaks per alive bot and round R1…R15 |');
  console.log('|---|---|---|');
  for (const c of cfgs) runs.forEach((rs, i) => {
    const recs = rs.filter((r) => r.config === c);
    if (!recs.length) return;
    const cells = [];
    for (let rd = 1; rd <= 15; rd++) {
      const v = recs.flatMap((r) => r.rounds.filter((row) => row.round === rd).flatMap((row) => Object.values(row.players).filter((p) => p.leaks != null && p.total != null)));
      if (v.length) cells.push(`${rd}:${avg(v.map((p) => p.leaks)).toFixed(1)}`);
    }
    console.log(`| ${c} | ${names[i]} | ${cells.join(' ')} |`);
  });
  const calib = runs.map((rs) => {
    const bins = [[0, 0.2], [0.2, 0.5], [0.5, 0.8], [0.8, 0.95], [0.95, 1.01]].map(([lo, hi]) => ({ lo, hi, n: 0, units: 0, leaked: 0 }));
    for (const r of rs) for (const b of r.bounties) {
      if (b.p == null) continue;
      const bin = bins.find((x) => b.p >= x.lo && b.p < x.hi);
      const battles = Math.max(1, Math.min(2, b.battles || 1));
      let leaked = 0;
      for (const row of r.rounds) if (row.round >= b.round && row.round < b.round + battles) leaked += ((row.players[b.pid] || {}).bountyKeys || []).filter((k) => k === b.enemyKey).length;
      bin.n++; bin.units += (b.count || 1) * battles; bin.leaked += leaked;
    }
    return bins;
  });
  if (calib.some((bins) => bins.some((b) => b.n))) {
    console.log('\n| run | bounty kill-chance estimate (bot.bountyKillChance) → share of bounty enemies actually killed, picks per bin |');
    console.log('|---|---|');
    runs.forEach((rs, i) => { if (calib[i].some((b) => b.n)) console.log(`| ${names[i]} | ${calib[i].filter((b) => b.n).map((b) => `p ${b.lo}–${Math.min(1, b.hi)}: ${(100 * (1 - b.leaked / Math.max(1, b.units))).toFixed(0)} % (${b.n})`).join(' · ')} |`); });
    // the picks against what the draft offered (records with `best`)
    console.log('\n| config | run | bounty picks | p < 0.5 picked while a p ≥ 0.5 card was offered | drafts with no card p ≥ 0.5 |');
    console.log('|---|---|---|---|---|');
    for (const c of cfgs) runs.forEach((rs, i) => {
      const b = rs.filter((r) => r.config === c).flatMap((r) => r.bounties).filter((x) => x.best != null);
      if (b.length) console.log(`| ${c} | ${names[i]} | ${b.length} | ${b.filter((x) => x.p < 0.5 && x.best >= 0.5).length} | ${b.filter((x) => x.best < 0.5).length} |`);
    });
  }
  console.log('\n| config | run | bot preps | prep CPU ms p50 / p95 | heuristics CPU ms p50 / p95 | Σ prep CPU s | Σ heuristics CPU s | per match: prep CPU s |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const c of cfgs) runs.forEach((rs, i) => {
    const s = stats(rs.filter((r) => r.config === c));
    if (!s.n) return;
    console.log(`| ${c} | ${names[i]} | ${s.prepN} | ${f1(s.cpuP50)} / ${f1(s.cpuP95)} | ${f1(s.hcpuP50)} / ${f1(s.hcpuP95)} | ${f1(s.cpuSum / 1000)} | ${f1(s.hcpuSum / 1000)} | ${f2(s.cpuSum / 1000 / s.n)} |`);
  });
  console.log('\n| config | run | bot preps | prep ms p50 / p95 | heuristics ms p50 / p95 | rehearsal ms p50 / p95 | R1–R10 preps: prep / heuristics p50 / p95 | 机变 pick ms p50 / p95 (n) | match wall s |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const c of cfgs) runs.forEach((rs, i) => {
    const s = stats(rs.filter((r) => r.config === c));
    if (!s.n) return;
    const e = s.early;
    console.log(`| ${c} | ${names[i]} | ${s.prepN} | ${f1(s.prepP50)} / ${f1(s.prepP95)} | ${f1(s.heurP50)} / ${f1(s.heurP95)} | ${f1(s.rehP50)} / ${f1(s.rehP95)} | ${e.n}: ${f1(e.p50)} / ${f1(e.p95)} · ${f1(e.h50)} / ${f1(e.h95)} | ${f2(s.pickP50)} / ${f2(s.pickP95)} (${s.pickN}) | ${f1(s.ms / 1000)} |`);
  });
}
