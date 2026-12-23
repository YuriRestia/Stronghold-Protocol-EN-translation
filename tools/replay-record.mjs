#!/usr/bin/env node
// tools/replay-record.mjs — (fork, GitHub #104) rebuild a recorded match (server/match/records.js) from its seed, its
// lobby rules, each seat's setup and the seats' actions, and continue it from any round.
//
// Usage:
//   node tools/replay-record.mjs FILE                  replay every action; report the first divergence
//   node tools/replay-record.mjs FILE --until R        stop at round R's prep (before its actions) and print the state
//   node tools/replay-record.mjs FILE --until R --bot ID
//                                                      … then hand every seat to the bot ID (AI 托管, server/match/
//                                                      botStrategies.js) and play to the end; prints both results
//   --reseed S  with --bot: the match continues on seed S from the handover (Fish's seed re-randomisation, #104): what
//            is already drawn stays (stage, leader, the rounds' types, bans, the shop on screen); the shop rolls, drafts,
//            battles and the bot's own draws after it come from S, so one human board gives many different endgames
//   --json   the report as JSON
//
// It replays what the record keeps: the band and 机变 drafts, every prep action of every seat (bots and 托管 included),
// the personal choices and the plugin offers, with each seat's loadout, 潜能 / 练度, 补位 list and 自选 picks (`setup`;
// a record from before #104 has none, so its seats play on the defaults: see "Limits"). Every seat replays as an offline
// human, so the battles run on the server and no bot decides anything until --bot. Checks on the way: each recorded
// shop roll (`shop`) must show the same cards, each round's SETTLE the recorded LP and shop level of every seat, and
// each normal battle the recorded leaks and kills (a record keeps battles when the match ran client combat). The first that
// differs ends the replay (`diverged`): from there on the state is no longer the recorded match.
//
// Limits (#104: "a future update breaks the behaviour of that match, in which case the future version will not be able
// to replay it"): a record replays exactly only on the app version that made it (`app` in the record). An older record
// usually diverges within a few rounds: the waves of a seed, prices or a kit changed. A gameplay plugin room (`cs`)
// needs that content set; this tool runs the built-in content only. A match whose AI seats played in a browser replays
// from its `task` / `st` marks (records.js); a record from before them diverges at the first AI turn. A player who left
// mid-match, a 机变 or 教鞭 pick the clock made, and an AI battle no browser ran (`synthetic`) are not replayed as they went.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Match } from '../server/match/Match.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { getData } from '../server/data.js';
import { createRng, deriveSeed } from '../server/sim/rng.js';
import { buildBattleSpec, createBattleFromSpec } from '../server/sim/spec.js';
import { TICK } from '../server/sim/constants.js';
import { DataSource } from '../server/sim/simdata.js';
import { SharedBossPool, CreditPool } from '../server/match/finalAssault.js';
import { bossRiskConfig } from '../server/sim/bossRisk.js';
import { CC } from '../shared/ruleData.js';
import { morphBattleOpt } from '../shared/plugins/rules.js';
import { installRecorder, finishRecord } from '../server/match/records.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_PAYLOAD_BYTES = 32 * 1024 * 1024;

/** A record file (`.json` or `.json.gz`). */
export function readRecord(file) {
  const buf = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
}

/** The app version of this checkout (package.json), to compare with a record's `app`. */
export function appVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? null; } catch { return null; }
}

/** The prep actions of PlayerState: record name → [method, args from the record entry]. */
const PS_CALLS = {
  buy: (a) => ['buy', [a.slot]],
  refresh: () => ['refresh', []],
  freeze: () => ['freeze', []],
  levelUp: () => ['levelUp', []],
  sell: (a) => ['sell', [a.uid]],
  move: (a) => ['move', [a.uid, a.to, a.dir]],
  destroy: (a) => ['destroy', [a.uid]],
  equip: (a) => ['equip', a.replace != null ? [a.itemUid, a.uid, a.replace] : [a.itemUid, a.uid]],
  art: (a) => ['useArt', [a.itemUid, a.row, a.col, a.dir]],
  unequip: (a) => ['unequip', [a.itemUid]],
  reward: (a) => ['pickReward', [a.idx]],
};

const refused = (res) => res && typeof res === 'object' && res.error;

/**
 * Replay `rec`. Returns { replayed, total, checks: { shops, battles }, diverged, stopped: { phase, round }, seats, result? }.
 * @param {any} rec a record (readRecord)
 * @param {{ until?: number, bot?: string|null, botNative?: boolean, data?: any, maxSteps?: number }} [opts]
 */
export function replayRecord(rec, {
  until = Infinity,
  bot = null,
  botNative = false,
  reseed = null,
  data = null,
  maxSteps = 5e6,
  onBattle = null,
  botRehearsal = undefined,
  seatStreams = undefined,
  prtsHyperJudge = undefined,
  recordOut = null,
  traceOut = null,
} = {}) {
  const sched = new VirtualScheduler();
  const pid = (s) => `p_${Number(String(s).slice(1))}`;
  const seats = rec.seats.map((s) => ({
    seat: Number(String(s.seat).slice(1)), playerId: pid(s.seat), name: s.seat, isBot: false, connected: false,
    ...(s.setup?.loadout ? { loadout: s.setup.loadout } : {}), ...(s.setup?.ops ? { ops: s.setup.ops } : {}),
    ...(s.setup?.notOwned ? { notOwned: s.setup.notOwned } : {}), ...(s.setup?.diy ? { diy: s.setup.diy } : {}),
  }));
  let summary = null;
  const errors = [];
  const log = { info() {}, debug() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ').slice(0, 200)) };
  const useSeatStreams = seatStreams ?? !!rec.seatStreams;
  const m = new Match({
    roomCode: 'REPLAY', mode: rec.mode, difficulty: rec.difficulty, seats, seed: rec.seed, data: data ?? getData({ log }), log,
    scheduler: sched, lobbyRules: rec.lobbyRules ?? {}, ...(rec.rules ? { rules: rec.rules } : {}),
    clientCombat: false, botStrategy: bot || 'legacy', botStrategySeats: {},
    seatStreams: useSeatStreams,
    ...(botRehearsal != null ? { botRehearsal } : {}),
    ...(prtsHyperJudge ? { prtsHyperJudge } : {}),
    send: () => true, broadcast: () => {}, onEnd: (s) => { summary = s; },
  });
  if (recordOut) installRecorder(m, { detail: true });
  if (traceOut) m._prtsTrace = [];
  if (typeof onBattle === 'function') {
    const origNewBattle = m.newBattle.bind(m);
    m.newBattle = (opts, meta) => {
      if (!meta?.preview && opts) onBattle(opts, m);
      return origNewBattle(opts, meta);
    };
  }
  const P = (s) => m.players.get(pid(s));
  // the round's normal battles: checked against the record once the round has settled
  const recBattles = new Map();
  for (const b of rec.battles || []) if (b.kind === 'normal' && b.out) for (const [s, o] of Object.entries(b.out)) recBattles.set(`${b.r}:${s}`, o);
  const recRounds = new Map((rec.rounds || []).filter((x) => !x.final && !x.noSettle).map((x) => [x.r, x.seats || {}]));
  const checks = { shops: 0, battles: 0, rounds: 0 };
  let checkedRound = 0;
  let readyBefore = 0; // seats get ready in every PREP of a round below this
  const checkBattles = () => {
    if (checkedRound >= m.round || m.phase !== 'SETTLE') return null;
    checkedRound = m.round;
    // the round's row (records.js roundRow, taken at SETTLE): LP and shop level of every seat
    const row = recRounds.get(m.round);
    if (row) {
      for (const ps of m.players.values()) {
        const want = row[`s${ps.seat}`];
        if (want && (want.lp !== ps.lp || want.level !== ps.shop.level)) return `R${m.round} s${ps.seat} at SETTLE: LP ${ps.lp}, level ${ps.shop.level} (record: ${want.lp}, ${want.level})`;
      }
      checks.rounds++;
    }
    for (const ps of m.players.values()) {
      const want = recBattles.get(`${m.round}:s${ps.seat}`);
      const got = m.lastResults?.get(ps.playerId);
      if (!want || !got) continue;
      const leaks = (got.leaked || []).filter((l) => l && l.counted !== false).length;
      const killed = got.killed ?? null;
      if (leaks !== want.leaks || (killed != null && want.killed != null && killed !== want.killed)) {
        return `R${m.round} s${ps.seat} battle: ${killed} killed, ${leaks} leaks (record: ${want.killed}, ${want.leaks})`;
      }
      checks.battles++;
    }
    return null;
  };
  let battleDiff = null;
  let checking = true; // off once the bot plays: its rounds are its own
  const drive = (pred) => {
    for (let i = 0; i < maxSteps; i++) {
      if (checking) battleDiff ||= checkBattles();
      if (battleDiff || pred() || summary) return !battleDiff && pred();
      for (const ps of m.players.values()) {
        if (ps.left) continue;
        if (m.phase === 'INFO_CHECK' && !ps.infoReady) m.handle(ps.playerId, { t: 'g.infoReady' });
        if (m.phase === 'PREP' && m.round < readyBefore && ps.alive && !ps.ready) {
          if (!ps.tempEmpty) ps.resolveTemp();
          m.handle(ps.playerId, { t: 'g.ready', ready: true });
        }
      }
      if (pred()) return true;
      if (!sched.runNext()) return pred();
    }
    return pred();
  };
  const inRound = (r) => m.round === r && (m.phase === 'SP_DRAFT' || m.phase === 'PREP');
  const toRound = (r) => { readyBefore = r; return drive(() => m.round > r || inRound(r)) && m.round === r; };
  const toPrep = (r) => { readyBefore = r; return drive(() => m.round > r || (m.round === r && m.phase === 'PREP')) && m.phase === 'PREP' && m.round === r; };

  // an AI seat that played in a browser drew from streams of its own (match/botTasks.js): the seat's latest `task`
  const tasks = new Map();
  const onStreams = (a, ps, fn) => (a.st && tasks.has(ps.playerId) ? m.withSeatStreams(tasks.get(ps.playerId), fn) : fn());

  m.start();
  let n = 0;
  let diverged = null;
  const actions = rec.actions || [];
  const stopAt = Number.isFinite(until) ? until : Infinity;
  for (const [i, a] of actions.entries()) {
    if (a.r >= stopAt) break;
    const ps = P(a.s);
    let why = null;
    if (!ps) why = `unknown seat ${a.s}`;
    else if (a.a === 'task') {
      // the turn's own streams and uid block start here, so every later piece has the recorded uid
      readyBefore = a.r;
      if (!drive(() => m.round > a.r || (m.round === a.r && m.phase === a.ph)) || m.round !== a.r) why = `no ${a.ph} in R${a.r}`;
      else tasks.set(ps.playerId, m.newBotTask(ps));
    } else if (a.a === 'band') {
      if (!drive(() => m.phase === 'BAND_DRAFT' && m.draftTurn() === ps.playerId)) why = 'no band draft turn';
      else if (refused(onStreams(a, ps, () => m.handle(ps.playerId, { t: 'g.band', bandId: a.id }))) || m.draft?.picks?.[ps.playerId] !== a.id) why = `band ${a.id} not taken`;
    } else if (a.a === 'card') {
      readyBefore = a.r;
      if (!drive(() => m.round > a.r || (m.phase === 'SP_DRAFT' && m.round === a.r && m.spTurn() === ps.playerId)) || m.phase !== 'SP_DRAFT') why = `no 机变 turn in R${a.r}`;
      else if (a.id && m.sp?.cards?.[a.idx]?.id !== a.id) why = `机变 card ${a.idx} is ${m.sp?.cards?.[a.idx]?.id}, record ${a.id}`;
      else if (refused(onStreams(a, ps, () => m.handle(ps.playerId, { t: 'g.choice', idx: a.idx })))) why = `机变 card ${a.idx} refused`;
    } else if (a.a === 'shop') {
      // the refresh's own effects changed this roll (records.js `after`): the refresh is replayed whole, so only the shop
      // it left, the next entry, can be compared
      const next = actions[i + 1];
      if (!toRound(a.r)) why = `no round ${a.r}`;
      else if (!(next?.a === 'shop' && next.s === a.s && next.after)) {
        const ids = ps.shop.slots.map((x) => (x ? x.id : null));
        if (JSON.stringify(ids) !== JSON.stringify(a.ids)) why = `R${a.r} ${a.s} shop ${JSON.stringify(ids)}, record ${JSON.stringify(a.ids)}`;
        else checks.shops++;
      }
    } else if (a.a === 'gain' || a.a === 'autoplay' || a.a === 'rehearsal') {
      // an observation / a seat setting: the replay acts for every seat itself ((fork) `rehearsal`: what a PRTS seat's
      // browser simulated and chose; its layout moves are the recorded actions)
    } else if (a.a === 'loadout') {
      if (!toRound(a.r === 0 ? 0 : a.r)) why = `no round ${a.r}`;
      else if (refused(m.setLoadout(ps.playerId, a.loadout, a.ops))) why = 'loadout refused';
    } else if (a.a === 'choice') {
      if (!toPrep(a.r)) why = `no PREP R${a.r}`;
      else if (refused(onStreams(a, ps, () => m.pickPersonalChoice(ps, a.idx, ps.personalChoice?.id)))) why = 'personal choice refused';
    } else if (a.a === 'offer' || a.a === 'offerRefresh') {
      if (!toPrep(a.r)) why = `no PREP R${a.r}`;
      else if (refused(a.a === 'offer' ? m.requestOffer(ps, a.offerId, a.idx) : m.requestOfferRefresh(ps, a.offerId, a.idx))) why = `${a.a} refused`;
    } else if (PS_CALLS[a.a]) {
      if (!toPrep(a.r)) why = `no PREP R${a.r}`;
      else {
        const [name, args] = PS_CALLS[a.a](a);
        const res = onStreams(a, ps, () => ps[name](...args));
        if (refused(res)) why = `${a.a} refused: ${res.error}${res.detail ? ` (${res.detail})` : ''}`;
      }
    } else why = `unknown action ${a.a}`;
    if (battleDiff) why = battleDiff;
    if (why) { diverged = { at: n, round: a.r, seat: a.s, action: a.a, why }; break; }
    n++;
  }
  // stop at `until`'s prep — then optionally continue with the bot; without `until`, play the record's last rounds out
  // (a final round often has no action) to compare the result
  if (!diverged && Number.isFinite(until)) {
    if (!toPrep(until) && !summary) diverged = { at: n, round: until, why: battleDiff || `no PREP R${until} (${m.phase} R${m.round})` };
  } else if (!diverged && !bot) {
    readyBefore = Infinity;
    drive(() => summary != null);
    if (battleDiff) diverged = { at: n, round: m.round, why: battleDiff };
  }
  const state = () => [...m.players.values()].map((ps) => ({
    seat: `s${ps.seat}`, alive: ps.alive, lp: ps.lp, level: ps.shop.level, funds: ps.funds, band: ps.bandId,
    board: [...ps.board.values()].filter((p) => p.kind === 'chess').map((p) => p.id).sort(),
    layers: Object.values(ps.layers || {}).reduce((s, x) => s + (Number(x) || 0), 0),
  }));
  const out = {
    app: rec.app ?? null, appNow: appVersion(), replayed: n, total: actions.length, checks, diverged,
    stopped: { phase: m.phase, round: m.round }, seats: state(), errors: errors.slice(0, 5),
  };
  if (bot && !summary) {
    out.botFrom = m.round;
    if (reseed != null) reseedMatch(m, reseed);
    for (const ps of m.players.values()) {
      if (ps.left) continue;
      // botNative: hand the seat over as a native bot (isBot from construction) instead of AI-托管 (setAutoplay).
      // bot.js deliberately withholds several isBot-only strategic behaviors from autoplay seats (selfPlan,
      // freeHandSlot, planItemRoomFor, faHunts) -- setAutoplay understates a native bot's continuation (GitHub
      // issue: replay-record --bot handover plays weaker than a native bot).
      if (botNative) { ps.isBot = true; ps.connected = true; m.kickBot(ps); } else { m.setAutoplay(ps, true); }
    }
    // server/aiTakeover.js recomputes this on every isBot flip (transferAiSeat); do the same here instead of
    // leaving the construction-time value (every replay seat starts isBot: false, so it's stale either way).
    if (botNative) m.loneHuman = m.order.filter((p) => !p.isBot && !p.left).length === 1;
    readyBefore = -1; // the bot readies its seats itself
    checking = false;
    drive(() => summary != null);
  }
  if (summary || bot || !Number.isFinite(until)) {
    out.result = summary ? { victory: !!summary.victory, roundsPassed: summary.roundsPassed ?? 0, teamLp: summary.teamLp ?? null } : null;
    out.recordResult = rec.result ?? null;
  }
  if (recordOut) {
    fs.mkdirSync(path.dirname(path.resolve(recordOut)), { recursive: true });
    const full = finishRecord(m, summary);
    const buf = Buffer.from(JSON.stringify(full), 'utf8');
    fs.writeFileSync(recordOut, recordOut.endsWith('.gz') ? zlib.gzipSync(buf) : buf);
  }
  if (traceOut && Array.isArray(m._prtsTrace)) {
    fs.mkdirSync(path.dirname(path.resolve(traceOut)), { recursive: true });
    const lines = [
      JSON.stringify({
        kind: 'header',
        seed: m.seed,
        mode: rec.mode,
        difficulty: rec.difficulty,
        bot: bot || 'legacy',
        handoverFrom: out.botFrom ?? null,
        botRehearsal: m.botRehearsal ?? null,
        seatStreams: !!m.seatStreams,
        prtsHyperJudge: m.prtsHyperJudge ?? null,
      }),
      ...m._prtsTrace.map((e) => JSON.stringify(e)),
      JSON.stringify({
        kind: 'end',
        partial: !summary,
        victory: !!summary?.victory,
        roundsPassed: summary?.roundsPassed ?? 0,
        traceEntries: m._prtsTrace.length,
      }),
    ];
    const buf = Buffer.from(`${lines.join('\n')}\n`, 'utf8');
    fs.writeFileSync(traceOut, traceOut.endsWith('.gz') ? zlib.gzipSync(buf) : buf);
  }
  m.dispose?.();
  return out;
}

/**
 * Continue `m` on another seed: the battle seeds (deriveSeed of m.seed) and the match's later draws (shop, waves, drafts,
 * bots, effects) change; what was drawn at the setup stays.
 */
export function reseedMatch(m, seed) {
  m.seed = (Number(seed) >>> 0) || 1;
  for (const k of ['Shop', 'Waves', 'Draft', 'Bots', 'Meta']) m[`rng${k}`] = createRng(deriveSeed(m.seed, `reseed:${k.toLowerCase()}`));
  m.reseeded = m.seed;
}

const isGzipBuf = (b) => b && b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

/**
 * Parse a match record payload supplied as an object, JSON string, Buffer/Uint8Array (raw JSON or `.json.gz`),
 * or `{ content, contentBase64, gzip }`. Caps decoded size at MAX_PAYLOAD_BYTES.
 */
export function parseRecordPayload(input, { maxBytes = MAX_PAYLOAD_BYTES } = {}) {
  let rec = input;
  if (rec == null) throw new TypeError('Record payload is required');
  if (typeof Buffer !== 'undefined' && (Buffer.isBuffer(rec) || rec instanceof Uint8Array)) {
    if (rec.byteLength > maxBytes) throw new RangeError(`Record exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
    const buf = isGzipBuf(rec) ? zlib.gunzipSync(rec, { maxOutputLength: maxBytes }) : Buffer.from(rec);
    rec = JSON.parse(buf.toString('utf8'));
  } else if (typeof rec === 'string') {
    if (Buffer.byteLength(rec, 'utf8') > maxBytes) throw new RangeError(`Record exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
    rec = JSON.parse(rec);
  } else if (typeof rec === 'object' && !Array.isArray(rec)) {
    if (typeof rec.contentBase64 === 'string') {
      const raw = Buffer.from(rec.contentBase64, 'base64');
      if (raw.byteLength > maxBytes) throw new RangeError(`Record exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
      const buf = rec.gzip || isGzipBuf(raw) ? zlib.gunzipSync(raw, { maxOutputLength: maxBytes }) : raw;
      rec = JSON.parse(buf.toString('utf8'));
    } else if (typeof rec.content === 'string') {
      if (Buffer.byteLength(rec.content, 'utf8') > maxBytes) throw new RangeError(`Record exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
      rec = JSON.parse(rec.content);
    }
  }
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new TypeError('Invalid match record JSON object');
  if (!Array.isArray(rec.seats) && !Array.isArray(rec.battles)) throw new TypeError('Match record missing seats/battles');
  return rec;
}

/** Map synthetic replay IDs `p_0` -> `s0` cleanly so reconstructed specs match finished records. */
function anonymizeSpecPlayerIds(spec) {
  const mapPid = (id) => {
    if (typeof id !== 'string') return id;
    const m = /^p_(\d+)$/.exec(id);
    return m ? `s${m[1]}` : id;
  };
  const copy = structuredClone(spec);
  for (const p of copy.players || []) {
    if (p.playerId) p.playerId = mapPid(p.playerId);
    if (typeof p.name === 'string') p.name = mapPid(p.name);
  }
  for (const sp of copy.spawns || []) {
    if (sp.ownerPlayerId) sp.ownerPlayerId = mapPid(sp.ownerPlayerId);
    if (sp.sourcePlayerId) sp.sourcePlayerId = mapPid(sp.sourcePlayerId);
  }
  return copy;
}

/**
 * Reconstruct battle specs up through `untilRound` for compact action-only records lacking `rec.battles[].spec`.
 */
export function captureRecordBattles(rec, { untilRound = Infinity, data = null } = {}) {
  const quiet = { info() {}, debug() {}, warn() {}, error() {} };
  const raw = data ?? getData({ log: quiet });
  const captured = [];
  const roundStop = Number.isFinite(untilRound) ? untilRound + 1 : Infinity;
  replayRecord(rec, {
    until: roundStop,
    data: raw,
    onBattle(opts, m) {
      const boss = opts.kind === 'boss' || opts.kind === 'hidden'
        ? (opts.sharedBoss ? { poolHp: opts.sharedBoss.hp, poolMax: opts.sharedBoss.maxHp } : opts.boss ?? null)
        : null;
      const spec = buildBattleSpec({
        ...opts,
        ...morphBattleOpt(m.rules),
        battleId: `rec_${opts.round}_${opts.fieldId || captured.length}`,
        fieldId: opts.fieldId || `f${captured.length}`,
        content: m.battleContent || 'full',
        boss,
        cs: m.cs ?? null,
        vs: m.vs ?? null,
        version: raw.config?.version?.id ?? null,
      });
      if (opts.sharedBoss && typeof opts.sharedBoss.riskView === 'function' && spec.boss) {
        const rv = opts.sharedBoss.riskView();
        if (rv) spec.boss.risk = rv;
      }
      captured.push({
        r: opts.round,
        kind: opts.kind,
        field: spec.fieldId,
        spec: anonymizeSpecPlayerIds(spec),
        synthetic: false,
      });
    },
  });
  return captured;
}

/**
 * Summarize rounds, fields, seats, rules, and modes inside a match record for the Sandbox replay picker.
 */
export function inspectRecord(rec) {
  const parsed = parseRecordPayload(rec);
  const battles = Array.isArray(parsed.battles) ? parsed.battles : [];
  const byRound = new Map();
  const ensureRound = (r) => {
    let row = byRound.get(r);
    if (!row) {
      row = { r, kinds: new Set(), stageId: null, bossId: null, fields: [], reconstructable: false };
      byRound.set(r, row);
    }
    return row;
  };
  for (const b of battles) {
    if (!b || !Number.isInteger(b.r)) continue;
    const row = ensureRound(b.r);
    if (b.kind) row.kinds.add(b.kind);
    const sp = b.spec;
    if (sp && !row.stageId && sp.stageId) row.stageId = sp.stageId;
    if (sp && !row.bossId && sp.bossId) row.bossId = sp.bossId;
    row.fields.push({
      field: b.field ?? sp?.fieldId ?? `f${row.fields.length}`,
      kind: b.kind ?? sp?.kind ?? 'normal',
      stageId: sp?.stageId ?? null,
      bossId: sp?.bossId ?? null,
      players: (sp?.players || []).map((p) => p.playerId),
      unitCount: (sp?.players || []).reduce((n, p) => n + (Array.isArray(p.units) ? p.units.length : 0), 0),
      boss: sp?.boss ? { poolHp: sp.boss.poolHp, poolMax: sp.boss.poolMax } : null,
      digest: b.digest ?? null,
      hasSpec: !!(sp && typeof sp === 'object'),
      synthetic: !!b.synthetic,
    });
  }
  if (byRound.size === 0 && Array.isArray(parsed.rounds)) {
    for (const r of parsed.rounds) {
      if (!r || !Number.isInteger(r.r)) continue;
      const row = ensureRound(r.r);
      row.reconstructable = true;
      const kind = r.r === parsed.bossRound ? 'boss' : r.r === parsed.hiddenRound ? 'hidden' : 'normal';
      row.kinds.add(kind);
      const seatIds = Object.keys(r.seats || {});
      for (const s of seatIds) {
        row.fields.push({
          field: kind === 'boss' || kind === 'hidden' ? 'b1' : `p_${s}`,
          kind,
          stageId: null,
          bossId: null,
          players: [s],
          unitCount: Array.isArray(r.seats[s]?.units) ? r.seats[s].units.length : 0,
          boss: null,
          digest: null,
          hasSpec: false,
          synthetic: false,
          reconstructable: true,
        });
      }
    }
  }
  const rounds = [...byRound.values()]
    .sort((a, b) => a.r - b.r)
    .map((row) => ({ ...row, kinds: [...row.kinds] }));
  return {
    v: parsed.v ?? 1,
    mode: parsed.mode ?? null,
    difficulty: parsed.difficulty ?? null,
    modeId: parsed.modeId ?? null,
    seed: parsed.seed ?? null,
    bossRound: parsed.bossRound ?? null,
    hiddenRound: parsed.hiddenRound ?? null,
    rules: parsed.rules ?? null,
    lobbyRules: parsed.lobbyRules ?? null,
    seats: (parsed.seats || []).map((s) => ({
      seat: s.seat,
      human: !!s.human,
      band: s.band ?? null,
      roundsPassed: s.roundsPassed ?? 0,
      left: !!s.left,
    })),
    result: parsed.result ?? null,
    rounds,
    battleCount: battles.length,
    needsReconstruction: battles.every((b) => !b?.spec),
  };
}

/**
 * Headlessly simulate all boss/hidden fields of one round sharing one SharedBossPool so the target field receives
 * exact tick-by-tick cross-field damage deltas and CC Risk state transitions for LocalBossPool playback.
 */
export function simulateMultiFieldBossPool(entries, targetField, { data = null, maxSeconds = 420 } = {}) {
  const list = (entries || []).filter((e) => e && e.spec);
  if (!list.length) return [];
  const target = list.find((e) => e.field === targetField) || list[0];
  const bossMeta = target.spec.boss;
  if (!bossMeta || !(Number(bossMeta.poolMax) > 0)) return [];
  const quiet = { info() {}, debug() {}, warn() {}, error() {} };
  const ds = data instanceof DataSource ? data : new DataSource(data ?? getData({ log: quiet }), null);
  const rules = target.spec.flags?.rules || {};
  let simTime = 0;
  let lockReleaseAt = null;
  const pool = new SharedBossPool(Number(bossMeta.poolMax), {
    risk: bossRiskConfig(rules),
    onRisk(changes) {
      if (Array.isArray(changes) && changes.includes('inv') && lockReleaseAt == null) {
        lockReleaseAt = simTime + CC.lockout.seconds;
      }
    },
  });
  if (Number.isFinite(bossMeta.poolHp) && bossMeta.poolHp >= 0 && bossMeta.poolHp < pool.maxHp) {
    const preDmg = pool.maxHp - bossMeta.poolHp;
    if (preDmg > 0) pool.damage('_pre', preDmg, 'true');
  }
  const fields = list.map((e) => {
    const credit = new CreditPool(pool);
    const battle = createBattleFromSpec(e.spec, ds, { sharedBoss: credit });
    return { field: e.field, spec: e.spec, credit, battle };
  });
  const targetEntry = fields.find((f) => f.field === target.field) || fields[0];
  const frames = [];
  let prevKey = '';
  const pushFrame = (tick) => {
    const hp = Math.max(0, Math.round(pool.hp));
    const targetAcked = Math.round(targetEntry.credit.cum);
    let siblingCum = 0;
    for (const f of fields) if (f !== targetEntry) siblingCum += f.credit.cum;
    siblingCum = Math.round(siblingCum);
    const risk = pool.risk ? pool.riskView() : null;
    const key = `${hp}|${targetAcked}|${siblingCum}|${risk ? `${risk.res}:${risk.def}:${risk.inv}:${risk.hold}:${risk.floor}` : ''}`;
    if (tick > 0 && key === prevKey) return;
    prevKey = key;
    frames.push({
      tick,
      t: Number(simTime.toFixed(4)),
      hp,
      max: Math.round(pool.maxHp),
      targetAcked,
      siblingCum,
      ...(risk ? { risk } : {}),
    });
  };
  pushFrame(0);
  const maxTicks = Math.max(1, Math.ceil(maxSeconds / TICK));
  for (let tick = 1; tick <= maxTicks; tick++) {
    let anyAlive = false;
    for (const f of fields) {
      if (!f.battle.finished) {
        f.battle.step();
        if (!f.battle.finished) anyAlive = true;
      }
    }
    simTime = tick * TICK;
    if (lockReleaseAt != null && simTime >= lockReleaseAt) {
      lockReleaseAt = null;
      pool.releaseLock();
    }
    pushFrame(tick);
    if (!anyAlive || pool.hp <= 0) break;
  }
  return frames;
}

/** Convert an extracted BattleSpec into Sandbox manual UI hydration state. */
export function buildReplayHydrateState(spec, rec = null, targetField = null) {
  const s = spec || {};
  const players = (s.players || []).map((p) => ({
    playerId: p.playerId,
    name: p.name ?? p.playerId,
    side: p.side ?? 'L',
    colOffset: Number(p.colOffset) || 0,
    rowOffset: Number(p.rowOffset) || 0,
    coords: p.coords ?? 'board',
    bandId: p.bandId ?? null,
    bandProgress: p.bandProgress ?? null,
    feverCarry: Number(p.feverCarry) || 0,
    lpForBoss: Number.isFinite(p.lpForBoss) ? p.lpForBoss : null,
    playerEffects: Array.isArray(p.playerEffects) ? structuredClone(p.playerEffects) : [],
    deviceOverrides: p.deviceOverrides && typeof p.deviceOverrides === 'object' ? { ...p.deviceOverrides } : {},
    bonds: p.bonds && typeof p.bonds === 'object' ? structuredClone(p.bonds) : {},
    units: (p.units || []).map((u) => ({ ...u })),
  }));
  return {
    modeId: s.modeId ?? rec?.modeId ?? null,
    difficulty: rec?.difficulty ?? null,
    round: s.round ?? null,
    kind: s.kind ?? 'normal',
    seed: s.seed ?? rec?.seed ?? 1,
    stageId: s.stageId ?? null,
    bossId: s.bossId ?? null,
    waveId: s.waveId ?? null,
    rect: s.rect ? { ...s.rect } : null,
    fieldId: targetField ?? s.fieldId ?? null,
    morphPairing: s.morphPairing ?? null,
    rules: structuredClone(s.flags?.rules || rec?.lobbyRules || rec?.rules || {}),
    lobbyRules: structuredClone(rec?.lobbyRules || {}),
    flags: structuredClone(s.flags || {}),
    boss: s.boss ? { ...s.boss } : null,
    players,
  };
}

/**
 * Extract one battle's verbatim BattleSpec (reconstructing from actions when `rec.battles` lacks specs) and, for
 * multiplayer boss/hidden rounds with sibling fields, simulate all fields together for exact LocalBossPool playback.
 */
export function extractRecordBattle(rec, { round = null, field = null, seat = null, simulateSiblings = true, data = null } = {}) {
  const parsed = parseRecordPayload(rec);
  const quiet = { info() {}, debug() {}, warn() {}, error() {} };
  const gd = data ?? getData({ log: quiet });
  let battles = (Array.isArray(parsed.battles) ? parsed.battles : []).filter((b) => b && b.spec);
  if (!battles.length) {
    battles = captureRecordBattles(parsed, { untilRound: round != null ? Number(round) : Infinity, data: gd });
  }
  if (!battles.length) throw new Error('Match record contains no battles to extract');
  const wantedRound = round != null ? Number(round) : battles[battles.length - 1].r;
  const inRound = battles.filter((b) => b.r === wantedRound);
  if (!inRound.length) throw new Error(`Round ${wantedRound} not found in match record`);
  let target = null;
  if (field != null) target = inRound.find((b) => (b.field ?? b.spec?.fieldId) === field) || null;
  if (!target && seat != null) {
    target = inRound.find((b) => (b.spec?.players || []).some((p) => p.playerId === seat)) || null;
  }
  if (!target) target = inRound[0];
  const targetField = target.field ?? target.spec?.fieldId ?? 'f0';
  const siblings = inRound.filter((b) => b !== target && b.kind === target.kind);
  let poolFrames = [];
  if (simulateSiblings && (target.kind === 'boss' || target.kind === 'hidden') && siblings.length > 0) {
    const entries = [target, ...siblings].map((b) => ({ field: b.field ?? b.spec?.fieldId, spec: b.spec }));
    poolFrames = simulateMultiFieldBossPool(entries, targetField, { data: gd });
  }
  return {
    ok: true,
    round: target.r,
    field: targetField,
    kind: target.kind ?? target.spec?.kind ?? 'normal',
    digest: target.digest ?? null,
    spec: structuredClone(target.spec),
    siblings: siblings.map((b) => ({
      field: b.field ?? b.spec?.fieldId,
      players: (b.spec?.players || []).map((p) => p.playerId),
      digest: b.digest ?? null,
    })),
    poolFrames,
    hydrate: buildReplayHydrateState(target.spec, parsed, targetField),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const json = args.includes('--json');
  if (json) args.splice(args.indexOf('--json'), 1);
  const until = flag('--until');
  const bot = flag('--bot');
  const reseed = flag('--reseed');
  const rehearsalRaw = flag('--rehearsal');
  const prtsHyperJudge = flag('--prts-hyper-judge');
  const recordOut = flag('--record-out');
  const traceOut = flag('--trace-out');
  const seatStreams = args.includes('--seat-streams');
  if (seatStreams) args.splice(args.indexOf('--seat-streams'), 1);
  const native = args.includes('--native');
  if (native) args.splice(args.indexOf('--native'), 1);
  const [file] = args;
  if (!file) {
    console.error('usage: node tools/replay-record.mjs FILE [--until R] [--bot ID] [--native] [--reseed S] [--rehearsal N] [--seat-streams] [--prts-hyper-judge J] [--record-out F] [--trace-out F] [--json]');
    process.exit(2);
  }
  const rec = readRecord(file);
  const out = replayRecord(rec, {
    until: until != null ? Number(until) : Infinity,
    bot: bot ?? null,
    botNative: native,
    reseed: reseed != null ? Number(reseed) : null,
    botRehearsal: rehearsalRaw != null ? Math.max(0, Math.floor(Number(rehearsalRaw) || 0)) : undefined,
    seatStreams: seatStreams ? true : undefined,
    prtsHyperJudge: prtsHyperJudge || undefined,
    recordOut: recordOut || null,
    traceOut: traceOut || null,
  });
  if (json) { console.log(JSON.stringify(out, null, 1)); return; }
  console.log(`${path.basename(file)}: app ${out.app} (this checkout ${out.appNow}), ${rec.mode} ${rec.difficulty}, seed ${rec.seed}`);
  console.log(`replayed ${out.replayed} of ${out.total} actions; as recorded: ${out.checks.shops} shop rolls, ${out.checks.rounds} rounds (LP, level), ${out.checks.battles} battles`);
  console.log(out.diverged ? `diverged at R${out.diverged.round}${out.diverged.seat ? ` ${out.diverged.seat}` : ''}: ${out.diverged.why}` : 'no divergence');
  console.log(`stopped at ${out.stopped.phase} R${out.stopped.round}`);
  for (const s of out.seats) console.log(`  ${s.seat}: ${s.alive ? 'alive' : 'out'}, LP ${s.lp}, level ${s.level}, funds ${s.funds}, ${s.layers} stacks, board ${s.board.join(' ')}`);
  if (out.result !== undefined) {
    const f = (r) => (r ? `${r.victory ? 'won' : 'lost'}, ${r.roundsPassed} rounds, team LP ${r.teamLp}` : 'not finished');
    console.log(`${bot ? `bot ${bot} from R${out.botFrom}${reseed != null ? ` on seed ${reseed}` : ''}` : 'replay'}: ${f(out.result)}; record: ${f(out.recordResult)}`);
  }
  if (out.errors.length) console.log(`match errors: ${out.errors.join(' | ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
