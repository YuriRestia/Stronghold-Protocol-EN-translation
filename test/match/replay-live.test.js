// The live theater (theater.html): the Worker side (server/match/replayMatchEnv.js runLiveMatch / createLeadGate) tapes a
// step for every seat's action with the real m.public / m.private shapes of EVERY seat and PRTS' foresight,
// deterministically for a seed; the page's tape (public/js/replay/liveTape.js) gives back exactly those views for any
// seat at any step and enforces its caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutLines, NOTE_STAGES, noteRaw, noteText } from '../../public/js/replay/thoughtNotes.js';
import { createReplayWorkerEnv, runBrowserMatch, runLiveMatch, createLeadGate, liveActionKey } from '../../server/match/replayMatchEnv.js';
import {
  createLiveTape, seekPlan, skipTarget, ticksTo, fmtBattleTime, BATTLE_TICK, BATTLE_SPEEDS, SEEK_SLICE_TICKS, SKIP_AHEAD_S,
} from '../../public/js/replay/liveTape.js';
import { getData } from '../../server/data.js';
import { packRecordGzip, unpackRecordFile, liveOptsFromRecord, readReasoning, withReasoning } from '../../public/js/replay/recordModel.js';
import { NO_TOUCH_LINEUP, TOP_TEAM_LINEUPS as SHARED_TOP_TEAMS } from '../../shared/botLineups.js';
import { TOP_TEAM_LINEUPS, BOTBENCH_SUITE_PACKS } from '../../tools/botbench-suites.mjs';

const data = getData({ log: { info() {}, warn() {}, error() {}, debug() {} } });
// the page's name helpers for her notes (theaterApp.js NOTE_NAMES): the official English names by id
const EN = JSON.parse(readFileSync(new URL('../../data/i18n/en.json', import.meta.url), 'utf8')).files;
const enName = (file) => (id) => EN[file]?.[id]?.name || id;
const ENGINE_WORDS = { infinite: 'Infinite engine possible', econ_hybrid: 'Economy hybrid', pos_stack: 'Positional stacking' };
const NOTE_NAMES = {
  bond: enName('bonds'), chess: enName('chess'), token: enName('tokens'), band: enName('bands'),
  engine: (mode) => ENGINE_WORDS[mode] || 'her economy plan',
};
const env = createReplayWorkerEnv(data);
const OPTS = { mode: 'coop', players: 4, difficulty: 'FUNNY', seed: 11, botStrategy: 'legacy', botRehearsal: 0, maxRound: 2 };

/** The steps as the Worker posts them (a structured clone, like postMessage). */
async function collect(opts = OPTS) {
  const steps = [];
  const out = await runLiveMatch(env, opts, { step: (s) => steps.push(structuredClone(s)) });
  return { out, steps };
}

test('runLiveMatch steps: every seat taped with real views, foresight in prep, battle starts per seat', async () => {
  const { out, steps } = await collect();
  assert.equal(out.stopped, true);
  assert.deepEqual(out.errors, []);
  assert.equal(out.steps, steps.length);
  assert.deepEqual(steps.map((s) => s.seq), steps.map((_, i) => i + 1));
  const first = steps[0];
  assert.ok(first.pub && Array.isArray(first.pub.players) && first.pub.players.length === 4 && first.pub.t === undefined);
  assert.deepEqual(first.seats.map((s) => s.seat), [0, 1, 2, 3]);
  for (const s of first.seats) assert.ok(s.priv && Array.isArray(s.priv.board) && s.priv.shop, 'every seat private view');
  // a step after an action of every seat, not only one watched seat
  const actors = new Set(steps.filter((s) => s.kind === 'action').map((s) => s.act?.s));
  for (const k of ['s0', 's1', 's2', 's3']) assert.ok(actors.has(k), `steps for ${k}`);
  const prep = steps.filter((s) => s.phase === 'PREP');
  assert.ok(prep.length > 0);
  for (const s of prep) for (const st of s.seats) {
    assert.deepEqual(st.foresight.map((r) => r.step), [1, 2, 3, 4]);
    for (const row of st.foresight) for (const slot of row.slots) if (slot) assert.ok(typeof slot.id === 'string' && Number.isFinite(slot.price));
  }
  const battle = steps.find((s) => s.kind === 'battle');
  assert.ok(battle, 'a battle step');
  for (const seat of [0, 1, 2, 3]) {
    const b = battle.battles[seat];
    assert.equal(b.t, 'b.start');
    assert.equal(b.authoritative, false);
    assert.equal(b.elapsed, 0);
    assert.ok(b.spec.players.some((p) => p.playerId === `ai_${seat}`), `seat ${seat} gets its own field`);
  }
});

test('runLiveMatch is deterministic for a seed and reports a divergence from expected actions', async () => {
  const a = await collect();
  const b = await collect();
  assert.deepEqual(a.steps.map((s) => JSON.stringify({ ...s, serverNow: 0 })), b.steps.map((s) => JSON.stringify({ ...s, serverNow: 0 })));
  assert.equal(a.out.diverged, null);
  const ref = await runLiveMatch(env, { ...OPTS, maxRound: 1, expect: ['x|y|z|'] }, {});
  assert.equal(ref.diverged.at, 0);
  assert.equal(ref.diverged.want, 'x|y|z|');
  assert.equal(liveActionKey({ r: 1, s: 's0', a: 'shop', ids: ['a', null] }), '1|s0|shop|a,');
});

test('liveTape: one entry per step, jumping and seat switching return the views as emitted', async () => {
  const views = [];
  const steps = [];
  // what each seat's screen showed at each step, built from the live match at that moment (no null shortcuts)
  await runLiveMatch(env, OPTS, { step: (s) => steps.push(structuredClone(s)) });
  const tape = createLiveTape();
  const resolved = new Map();
  let pub = null;
  for (const s of steps) {
    tape.push(s);
    pub = s.pub ?? pub;
    for (const st of s.seats) if (st.priv) resolved.set(st.seat, st.priv);
    views.push({ pub, privs: [0, 1, 2, 3].map((k) => resolved.get(k)), seats: s.seats });
  }
  assert.equal(tape.size, steps.length);
  assert.equal(tape.last() - tape.first() + 1, steps.length);
  for (const i of [0, Math.floor(steps.length / 3), Math.floor(steps.length / 2), steps.length - 1]) {
    for (const seat of [0, 1, 2, 3]) {
      const v = tape.view(i, seat);
      assert.equal(v.seat, seat);
      assert.equal(v.playerId, `ai_${seat}`);
      assert.deepEqual(v.priv, views[i].privs[seat], `step ${i} seat ${seat} private view`);
      assert.deepEqual({ ...v.pub, serverNow: 0 }, { ...views[i].pub, serverNow: 0 });
      assert.deepEqual(v.foresight, views[i].seats[seat].foresight);
    }
  }
  // a seat switch at a past prep step: that seat's own private view at that same moment
  const past = steps.findIndex((s) => s.phase === 'PREP' && s.kind === 'action' && s.act?.s === 's2');
  const v0 = tape.view(past, 0);
  const v2 = tape.view(past, 2);
  assert.notDeepEqual(v0.priv, v2.priv);
  assert.deepEqual(v2.priv, views[past].privs[2]);
  // the step list of a seat holds its own actions; nearest lands on its step at or before the moment
  const round = steps[past].round;
  const list1 = tape.seatSteps(1, round);
  assert.ok(list1.length > 0);
  for (const i of list1) assert.ok(tape.at(i).kind === 'battle' || tape.at(i).act.s === 's1');
  const n1 = tape.nearest(1, past);
  assert.ok(list1.includes(n1));
  // in a battle every seat replays its own field
  const bi = steps.findIndex((s) => s.kind === 'battle');
  for (const seat of [0, 1, 2, 3]) assert.ok(tape.view(bi, seat).battle.spec.players.some((p) => p.playerId === `ai_${seat}`));
});

test('liveTape caps: steps and bytes, the oldest round dropped first', () => {
  const step = (seq, round, bytes = 10) => ({ seq, round, kind: 'action', phase: 'PREP', pub: { round }, seats: [{ seat: 0, playerId: 'ai_0', priv: { seq } }], bytes });
  const tape = createLiveTape({ maxSteps: 5, maxBytes: 1e9 });
  for (let i = 1; i <= 3; i++) tape.push(step(i, 1));
  for (let i = 4; i <= 6; i++) tape.push(step(i, 2));
  assert.equal(tape.size, 3, 'round 1 dropped whole');
  assert.deepEqual(tape.dropped, [1]);
  assert.equal(tape.at(tape.first()).seq, 4);
  assert.equal(tape.view(5, 0).priv.seq, 6);
  const small = createLiveTape({ maxSteps: 100, maxBytes: 25 });
  for (let i = 1; i <= 4; i++) small.push(step(i, 3));
  assert.ok(small.bytes <= 25);
  assert.equal(small.size, 2);
  assert.equal(small.at(small.last()).seq, 4);
});

test('a full live run re-runs a batch record exactly (the .json.gz load path) and exports the same format', async () => {
  const opts = { ...OPTS, maxRound: undefined, seed: 5, captureSnapshots: false, trace: false };
  const batch = await runBrowserMatch(env, opts);
  let n = 0;
  const live = await runLiveMatch(env, { ...opts, expect: batch.record.actions.map(liveActionKey) }, { step: () => { n++; } });
  assert.equal(live.diverged, null);
  assert.equal(live.steps, n);
  assert.deepEqual(live.record.actions, batch.record.actions);
  assert.deepEqual(Object.keys(live.record).sort(), Object.keys(batch.record).sort());
  assert.equal(live.record.botRehearsal, 0);
  assert.equal(live.record.seatStreams, false);
});

// her notes from rounds this file's match does not reach (the owner's live round 6 lines, botPrts.js MACRO / PLANNER)
test('her notes: round 6 stance and planner lines read in plain words', () => {
  const ids = /Ship|chess_char_|band_|econ_|ShadowMatch|\bL\d|\d+g\b|\bt\d\b/;
  const macro = noteText({
    stage: 'MACRO', goal: 'R6 ANCHOR stance', role: 'anchor', engine: 'econ_hybrid', seconds: ['preciShip'],
    reason: 'LP 24 · 1-Touch · Engine: econ_hybrid (Inv 0, Visi 0) · Addon: preciShip.', gate: 'L3 · 9g (res 0g)',
  }, NOTE_NAMES);
  assert.equal(macro.text, 'Round 6, playing anchor. 24 life points. The team has Touch (a free Medic on every board). Economy plan: Economy hybrid. '
    + 'Second alliances: Precision. Shop level 3, 9 funds, none reserved.');
  const kept = noteText({
    stage: 'PLANNER', goal: 'ShadowMatch -> base', gate: 'L3 · 9g (res 0g)',
    reason: 'Base scored 262 (L1 leaks 1, R2 layers 28, R2 10g); no alt beat margin.',
    top: [{ label: 'base (L1:1 L2:3 R2L:28)', score: 262 }],
  }, NOTE_NAMES);
  assert.equal(kept.text, 'Kept her first buying plan: no alternative beat it. She expects 1 leak in this round\'s battle, and 28 stacks '
    + 'and 10 funds next round. Plans compared: her first buying plan 262 (1 leak this round, 3 next round, 28 stacks).');
  const moved = noteText({
    stage: 'PLANNER', goal: 'ShadowMatch -> level-first (4 ops)',
    reason: 'level-first scored 300 vs base 262 (L1 leaks 0 vs 1, R2 layers 30 vs 28, R2 6g vs 10g; 4 ops).',
  }, NOTE_NAMES);
  assert.match(moved.text, /^Chose levelling the shop first over her first buying plan \(300 to 262\)/);
  for (const x of [macro, kept, moved]) {
    assert.equal(x.parsed, true);
    assert.doesNotMatch(x.text, ids);
  }
});

// PRTS with a rehearsal, so her role, focus, trace lines, spending plan and layout rehearsal all show up
const PRTS_OPTS = { mode: 'coop', players: 4, difficulty: 'FUNNY', seed: 11, botStrategy: 'prts', botRehearsal: 2, maxRound: 3 };

test('PRTS thoughts and aim: taped for every seat, resolved by the tape, and the match is the same without them', async (t) => {
  const steps = [];
  const taped = await runLiveMatch(env, PRTS_OPTS, { step: (s) => steps.push(structuredClone(s)) });
  const plain = await runLiveMatch(env, PRTS_OPTS, {});
  assert.deepEqual(taped.errors, []);
  // collecting the panels' data draws no random number and changes nothing: the same actions, to the last field
  assert.equal(JSON.stringify(taped.actions), JSON.stringify(plain.actions));
  assert.ok(taped.actions.length > 50);
  const tape = createLiveTape();
  for (const s of steps) tape.push(s);
  const last = tape.last();
  for (const seat of [0, 1, 2, 3]) {
    const t = tape.view(last, seat).thoughts;
    assert.equal(t.prts, true, `seat ${seat} has PRTS thoughts`);
    assert.ok(['anchor', 'hyper', 'support'].includes(t.role), `seat ${seat} role ${t.role}`);
    assert.ok(t.focus && typeof t.focus.id === 'string', `seat ${seat} focus`);
    assert.ok(Array.isArray(t.roles) && t.roles.length >= 1 && t.roles.length <= 16);
    assert.ok(t.flags.length <= 12 && t.locked.length <= 12 && t.pairs.length <= 12 && t.traces.length <= 6);
    assert.ok(JSON.stringify(t).length < 6000, 'thoughts stay small');
  }
  // her trace lines and a final-layout rehearsal reached the tape; aim rows only in prep, marks bounded
  const all = steps.flatMap((s) => s.seats.map((x) => x.thoughts)).filter(Boolean);
  assert.ok(all.some((t) => t.traces?.length), 'trace lines');
  assert.ok(all.some((t) => t.rehearsal?.rehearsed), 'a rehearsed final layout');
  // the "her plan" card (replayMatchEnv.js planCardOf): judge order, leak reading, needs, second alliances' worth and
  // the leftover pass, bounded per step
  const plans = all.filter((t) => t.prts).map((t) => t.plan);
  assert.ok(plans.length > 0 && plans.every(Boolean), 'every PRTS thought carries the plan card');
  for (const p of plans) {
    assert.ok(['anchor', 'hyper', 'unite', 'boss', 'losses'].includes(p.order), `judge order ${p.order}`);
    assert.ok(Array.isArray(p.leak.mates) && p.leak.mates.length <= 8);
    for (const x of p.leak.mates) assert.ok(typeof x.leak === 'boolean' && ['forecast', 'last battle'].includes(x.from));
    if (p.needs) {
      assert.deepEqual(Object.keys(p.needs.jobs), ['holds', 'deals', 'heals', 'reaches']);
      assert.ok(p.needs.traits.length <= 12);
    }
    assert.ok(p.seconds == null || (p.seconds.length <= 12 && p.seconds.every((r) => typeof r.id === 'string' && Number.isFinite(r.worth))));
    if (p.seconds) {
      // every picked row first, then at most three not picked; stacks now from the seat, the rest from her reading
      const first = p.seconds.findIndex((r) => !r.picked);
      assert.ok(first < 0 || p.seconds.slice(first).every((r) => !r.picked), 'picked rows first');
      assert.ok(p.seconds.filter((r) => !r.picked).length <= 3);
      for (const r of p.seconds) {
        assert.ok(Number.isFinite(r.now) && (r.stacks == null || Number.isFinite(r.stacks)));
        assert.ok(r.redeploys == null || Number.isFinite(r.redeploys));
      }
    }
    if (p.core) {
      assert.ok(p.core.carriers.length <= 12 && p.core.carriers.every((c) => typeof c.id === 'string' && Number.isFinite(c.deals)));
      assert.ok(Number.isInteger(p.core.tier) && Number.isFinite(p.core.stacks));
    }
    if (p.exempt) {
      assert.ok(p.exempt.gates.length >= 1 && p.exempt.gates.every((g) => typeof g.id === 'string' && Number.isInteger(g.tier)));
      assert.ok(p.exempt.units.length <= 12 && p.exempt.units.every((u) => Array.isArray(u.feeds) && typeof u.on === 'boolean'));
    }
    assert.ok(p.leftover == null || (p.leftover.buys.length <= 4 && Number.isInteger(p.leftover.left)));
    assert.ok(JSON.stringify(p).length < 4000, 'the plan card stays small');
  }
  assert.ok(plans.some((p) => p.needs), 'board needs read');
  assert.ok(plans.some((p) => p.seconds), 'second alliances\' worth read');
  assert.ok(plans.some((p) => p.seconds?.some((r) => r.stacks != null)), 'the SECOND trace line\'s stacks joined the rows');
  assert.ok(plans.some((p) => p.core?.carriers.length), 'the core\'s carriers read');
  // one example of each part, for the report of a change to the card
  const ex = (f) => JSON.stringify(plans.find(f) ?? null).slice(0, 1200);
  t.diagnostic(`plan seconds ${ex((p) => p.seconds?.length > 1)}`);
  t.diagnostic(`plan exempt ${JSON.stringify(plans.find((p) => p.exempt)?.exempt ?? null)}`);
  t.diagnostic(`rehearsal ${JSON.stringify(all.find((x) => x.rehearsal?.rehearsed)?.rehearsal ?? null)} cap ${all[0]?.cap}`);
  // her notes in plain words (public/js/replay/thoughtNotes.js): every stage of this match's trace lines reads, and no
  // game-data id reaches the text; a raw toggle is never cut mid-word
  const notes = new Map();
  for (const th of all) for (const x of th.traces || []) notes.set(x.n, { x, band: th.band });
  const stages = new Set([...notes.values()].map(({ x }) => x.stage));
  assert.ok(stages.size >= 3, `stages seen: ${[...stages].join(', ')}`);
  const shown = new Map();
  for (const { x, band } of notes.values()) {
    assert.ok(NOTE_STAGES.includes(x.stage), `a renderer for ${x.stage}`);
    const out = noteText(x, NOTE_NAMES, { band });
    assert.ok(out.parsed, `${x.stage} note reads: ${noteRaw(x)}`);
    assert.doesNotMatch(out.text, /Ship|chess_char_|band_|econ_|ShadowMatch|\bL\d|\d+g\b|\bt\d\b/, `${x.stage}: ${out.text}`);
    for (const s of [x.goal, x.reason]) assert.ok(!s || s.length <= 240 || s.endsWith('…'));
    if (!shown.has(x.stage)) shown.set(x.stage, `${x.stage} | before: ${noteRaw(x)} | after: ${out.text}`);
  }
  for (const line of shown.values()) t.diagnostic(line);
  // a stage nobody renders, or a format the renderer does not know, goes to the raw toggle
  const odd = noteText({ stage: 'NEW', goal: 'x', reason: 'y' }, NOTE_NAMES);
  assert.equal(odd.parsed, false);
  assert.equal(odd.raw, 'x — y');
  assert.ok(plans.some((p) => p.leftover), 'a leftover pass after placement reached the tape');
  const prep = steps.filter((s) => s.phase === 'PREP');
  for (const seat of [0, 1, 2, 3]) {
    const aims = prep.map((s) => tape.view(tape.first() + steps.indexOf(s), seat).aim).filter(Boolean);
    assert.ok(aims.length > 0, `seat ${seat} has an aim in prep`);
    for (const a of aims) {
      assert.ok(Array.isArray(a.buys) && Number.isInteger(a.horizon) && a.marks.length <= 40);
      for (const m of a.marks) assert.ok(m.row >= 0 && m.row <= 4 && typeof m.id === 'string');
      // the plan card's shop values (one per card of the shop now) and the funds the plan holds
      assert.ok(Array.isArray(a.values) && a.values.length <= 40);
      for (const x of a.values) assert.ok(Number.isInteger(x.idx) && typeof x.id === 'string' && Array.isArray(x.fills));
      assert.ok(Number.isInteger(a.funds.now) && a.funds.planHeld >= 0 && a.funds.nowSpend >= 0);
    }
    assert.ok(aims.some((a) => a.values.some((x) => x.score != null)), `seat ${seat}: a card scored`);
  }
  const battle = steps.findIndex((s) => s.kind === 'battle');
  assert.equal(tape.view(battle, 0).aim, null, 'no aim outside prep');
  // the cards bought after a prep step come from the steps' buys
  const buyAt = steps.findIndex((s) => s.buys?.some(([k]) => k === 's1'));
  assert.ok(buyAt > 0);
  const id = steps[buyAt].buys.find(([k]) => k === 's1')[1];
  assert.ok(tape.boughtAfter(1, buyAt - 1).get(id) >= 1);
  // the battle end times reached the tape
  const b = steps[battle].battles[0];
  assert.ok(Number.isFinite(tape.battleEnd(b.battleId)), 'battle end time');
});

test('her reasoning: the layout record reaches the thoughts, the export keeps notes and layouts, an old export still loads', async (t) => {
  const steps = [];
  const taped = await runLiveMatch(env, PRTS_OPTS, { step: (s) => steps.push(structuredClone(s)) });
  assert.deepEqual(taped.errors, []);
  const all = steps.flatMap((s) => s.seats.map((x) => x.thoughts)).filter(Boolean);
  // the layout record of a rehearsed final layout (botPrtsPlacement.js prtsLayoutRecord) in the thoughts
  const reh = all.map((x) => x.rehearsal).find((r) => r?.layout);
  assert.ok(reh, 'a rehearsed layout carries its record');
  const l = reh.layout;
  assert.equal(l.win, reh.pick, 'the record names the pick');
  assert.ok(l.cands.some((c) => c.i === l.win) && l.cands.some((c) => c.i === 0), 'the winner and the first candidate are listed');
  for (const c of l.cands) assert.ok(typeof c.k === 'string', 'every listed candidate has a kind');
  // in plain words, no game-data id on screen
  const lines = layoutLines(l, NOTE_NAMES);
  const text = [lines.head, ...lines.changes.map((c) => c.text), lines.outcome, ...lines.others, ...lines.away].filter(Boolean).join(' ');
  assert.doesNotMatch(text, /Ship|chess_char_|token_|band_|undefined|NaN/);
  t.diagnostic(`layout words: ${text.slice(0, 700)}`);
  // the export: notes, layout and plan card per seat and round, within the cap
  const rs = taped.reasoning;
  assert.ok(rs && rs.v === 1 && Array.isArray(rs.rounds) && rs.rounds.length > 0);
  assert.ok(JSON.stringify(rs).length <= rs.cap, 'within its cap');
  assert.ok(rs.rounds.some((x) => x.notes.length > 0) && rs.rounds.some((x) => x.layout?.layout) && rs.rounds.some((x) => x.plan));
  const seats = [0, 1, 2, 3].map((seat) => ({ seat, playerId: `ai_${seat}`, name: `AI${seat}`, bot: true }));
  const record = { mode: 'coop', difficulty: 'FUNNY', seed: 11, botStrategy: 'prts', botRehearsal: 2, seats, actions: taped.actions };
  const before = (await packRecordGzip(record)).size;
  const blob = await packRecordGzip(withReasoning(record, rs));
  const loaded = await unpackRecordFile(blob);
  assert.deepEqual(loaded.record.actions, record.actions, 'the record\'s own fields are untouched');
  const read = readReasoning(loaded.record);
  assert.equal(read.size, rs.rounds.length);
  const x = rs.rounds.find((r) => r.layout?.layout);
  assert.deepEqual(read.get(`${x.s}|${x.r}`).layout, x.layout, 'the layout record round-trips');
  assert.deepEqual(read.get(`${x.s}|${x.r}`).notes, x.notes, 'the notes round-trip');
  assert.deepEqual(liveOptsFromRecord(loaded.record), liveOptsFromRecord(record), 'the re-run options ignore it');
  t.diagnostic(`export gz ${before} → ${blob.size} bytes; reasoning ${JSON.stringify(rs).length} chars raw over ${rs.rounds.length} seat-rounds`);
  // an older export (no reasoning) still loads and re-runs
  const old = await unpackRecordFile(await packRecordGzip(record));
  assert.equal(readReasoning(old.record), null);
  assert.equal(withReasoning(record, null), record, 'no reasoning: the record as it is');
  assert.deepEqual(liveOptsFromRecord(old.record), liveOptsFromRecord(record));
});

// seed 5 (FUNNY co-op, the unedited legacy bot, whose freezes do not move with PRTS tuning): seats 0 and 2 freeze their
// shops in the round 2 prep. The tape code is the same for every strategy.
test('a frozen shop is taped unfrozen from the next round start on, and the tape keeps advancing', async () => {
  const steps = [];
  const out = await runLiveMatch(env, { ...OPTS, seed: 5, maxRound: 3 }, { step: (s) => steps.push(structuredClone(s)) });
  assert.deepEqual(out.errors, []);
  assert.deepEqual(steps.map((s) => s.seq), steps.map((_, i) => i + 1));
  const tape = createLiveTape();
  for (const s of steps) tape.push(s);
  const freezes = steps.filter((s) => s.act?.a === 'freeze' && s.act.on);
  assert.ok(freezes.length > 0, 'a seat froze its shop');
  for (const fz of freezes) {
    const seat = Number(fz.act.s.slice(1));
    const at = tape.first() + steps.indexOf(fz);
    assert.equal(tape.view(at, seat).priv.shop.frozen, true, 'the freeze step shows the frozen shop');
    // from the seat's own round start step on (the seats start their rounds in seat order), every step of the next
    // round shows the freeze over (player/round.js startRound)
    const next = steps.filter((s) => s.round === fz.round + 1);
    if (!next.length) continue;
    const own = next.findIndex((s) => s.act?.s === fz.act.s);
    assert.ok(own >= 0, `the next round has a step of ${fz.act.s}`);
    for (const s of next.slice(own)) {
      const v = tape.view(tape.first() + steps.indexOf(s), seat);
      if (s.act?.s === fz.act.s && s.act.a === 'freeze') break;
      assert.equal(v.priv.shop.frozen, false, `step ${s.seq} (${s.phase} ${s.act?.s}:${s.act?.a}) shows the old freeze`);
      assert.ok(v.priv.shop.slots.every((x) => !x || !x.frozen), `step ${s.seq} shows a frozen slot`);
    }
    if (next.some((s) => s.phase === 'PREP')) {
      assert.ok(next.some((s) => s.phase === 'PREP' && s.act?.s === fz.act.s), `${fz.act.s} acts in the next prep`);
    }
  }
});

test('battle playback arithmetic: forward slices, a jump back restarts, clamped to the end', () => {
  assert.equal(ticksTo(10, 15), 150);
  assert.equal(ticksTo(15, 10), 0);
  const fwd = seekPlan(10, 25, 60);
  assert.equal(fwd.mode, 'forward');
  assert.equal(fwd.ticks, 450);
  assert.equal(fwd.slices, Math.ceil(450 / SEEK_SLICE_TICKS));
  const back = seekPlan(40, 12.5, 60);
  assert.equal(back.mode, 'restart');
  assert.ok(Math.abs(back.target - 12.5) < 1e-9);
  assert.ok(Math.abs(seekPlan(50, 90, 60).target - 60) < 1e-9, 'clamped to the end');
  assert.equal(seekPlan(5, -3, null).mode, 'restart');
  assert.equal(seekPlan(5, -3, null).target, 0);
  assert.equal(seekPlan(20, 20.01, 60).mode, 'none');
  assert.ok(Math.abs(BATTLE_TICK - 1 / 30) < 1e-12);
  assert.deepEqual(BATTLE_SPEEDS, [1, 2, 4, 8, 16]);
  assert.equal(fmtBattleTime(75.9), '1:15');
  assert.equal(fmtBattleTime(null), '-');
  // the skip-ahead buttons: the battle clock when pressed + their seconds, a forward seek of that many ticks
  assert.deepEqual(SKIP_AHEAD_S, [10, 30]);
  assert.equal(skipTarget(7, 10), 17);
  assert.equal(skipTarget(null, 10), null);
  assert.equal(skipTarget(undefined, 10), null);
  const skip = seekPlan(7, skipTarget(7, 10), 90);
  assert.equal(skip.mode, 'forward');
  assert.equal(skip.ticks, 300);
});

// The foresight panel's item reads (botPrtsItems.js readItemResults) and merge offer peeks (replayMatchEnv.js
// mergeOffersOf): what the tape says an item or a merge will give is what the next step shows it gave.
test('foresight item reads and merge offer peeks: the operator an item gives and the offer a merge rolls', async () => {
  const steps = [];
  // seed 12: a run whose first 6 rounds hold both an item read that is used and a peeked merge bought (seed 11 lost its
  // item read when her custom loadouts became seed-drawn, 2026-12-20)
  const out = await runLiveMatch(env, { ...PRTS_OPTS, seed: 12, maxRound: 6 }, { step: (s) => steps.push(structuredClone(s)) });
  assert.deepEqual(out.errors, []);
  const tape = createLiveTape();
  for (const s of steps) tape.push(s);
  let reads = 0;
  let merges = 0;
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i].act;
    if (!a) continue;
    const seat = Number(a.s.slice(1));
    const before = tape.view(i - 1, seat).aim;
    for (const r of [...(before?.reads || []), ...(before?.held || [])]) {
      assert.ok(r.results.length >= 1 && r.results.length <= 6);
      for (const [carrier, id] of r.results) assert.ok(typeof carrier === 'string' && typeof id === 'string');
    }
    if (a.a === 'equip') {
      const h = before?.held?.find((x) => x.uid === a.itemUid);
      const want = h?.results.find(([carrier]) => carrier === a.id)?.[1];
      if (want) {
        reads++;
        // the copy it gives can finish a merge on arrival: then the elite of that operator comes back
        const got = a.got?.[0]?.id;
        const base = (id) => (data.chess[id]?.isGolden ? data.chess[id].baseId : id);
        assert.equal(base(got), want, `R${a.r} ${a.s}: ${a.item} on ${a.id} gives the operator read before`);
        // row SP17: a result that completes a merge rolls the offer the tape showed for it (when this run has one)
        const o = h.offers?.find((x) => x.id === want);
        if (o) {
          const rolled = (tape.view(i, seat).priv.shop.rewardOffer?.slots || []).map((x) => x.id);
          assert.deepEqual(rolled, o.ids, `R${a.r} ${a.s}: ${a.item} on ${a.id} merges with the offer shown`);
        }
      }
    }
    for (const r of [...(before?.reads || []), ...(before?.held || [])]) {
      for (const o of r.offers || []) {
        assert.ok(typeof o.id === 'string' && Array.isArray(o.ids) && o.ids.length <= 6);
        assert.ok(o.pick === null || (Number.isInteger(o.pick) && o.pick < o.ids.length));
      }
    }
    if (a.a === 'buy') {
      const o = before?.merge?.offers?.find((x) => x.idx === a.slot && x.id === a.id);
      if (o) {
        merges++;
        const got = (tape.view(i, seat).priv.shop.rewardOffer?.slots || []).map((x) => x.id);
        assert.deepEqual(got, o.ids, `R${a.r} ${a.s}: the merge of ${a.id} offers what the peek showed`);
      }
    }
  }
  assert.ok(reads > 0, 'an item read was used');
  assert.ok(merges > 0, 'a peeked merge was bought');
});

test('createLeadGate: the match waits while it is more than `lead` steps ahead of the playhead', async () => {
  const gate = createLeadGate({ lead: 2 });
  await gate.gate(2);
  let passed = false;
  const g = gate.gate(5).then(() => { passed = true; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(passed, false);
  gate.setPlayhead(3);
  await g;
  gate.setPlayhead(1); // browsing back never pulls the brake below the furthest step shown
  await gate.gate(5);
  const g2 = gate.gate(100);
  gate.runToEnd();
  await g2;
  gate.cancel();
});

// (fork) forced strategies (opts.bandSeats: the sweeps' band override, replayMatchEnv.js forceBands)
const bandActions = (actions) => Object.fromEntries(actions.filter((a) => a.a === 'band').map((a) => [a.s, a.id]));

test('bandSeats: forced strategies land on their seats, the taped views and her thoughts carry them', async () => {
  const forced = Object.fromEntries(NO_TOUCH_LINEUP.map((id, i) => [i, id]));
  const steps = [];
  const out = await runLiveMatch(env, { ...OPTS, botStrategy: 'prts', maxRound: 1, bandSeats: forced }, { step: (s) => steps.push(structuredClone(s)) });
  assert.deepEqual(out.errors, []);
  assert.deepEqual(bandActions(out.actions), { s0: 'band_justin', s1: 'band_mlyss', s2: 'band_duyaoy', s3: 'band_cannot' });
  const tape = createLiveTape();
  for (const s of steps) tape.push(s);
  for (const seat of [0, 1, 2, 3]) {
    const v = tape.view(tape.last(), seat);
    assert.equal(v.pub.players.find((p) => p.seat === seat).bandId, NO_TOUCH_LINEUP[seat], `seat ${seat} public band`);
    assert.equal(v.thoughts.band, NO_TOUCH_LINEUP[seat], `seat ${seat} thoughts band`);
    assert.ok(['anchor', 'hyper', 'support'].includes(v.thoughts.role), `seat ${seat} role ${v.thoughts.role}`);
  }
  // before the draft the seats hold no strategy yet (the page shows "picking...")
  assert.ok(steps[0].pub.players.every((p) => !p.bandId));
  // a strategy this mode does not offer fails the run instead of playing a plain match
  await assert.rejects(runLiveMatch(env, { ...OPTS, maxRound: 1, bandSeats: { 0: 'band_nope' } }, {}), /does not offer/);
});

test('bandSeats: no forcing plays exactly as before (absent, empty or other seats only)', async () => {
  const plain = await runLiveMatch(env, OPTS, {});
  const empty = await runLiveMatch(env, { ...OPTS, bandSeats: {} }, {});
  const junk = await runLiveMatch(env, { ...OPTS, bandSeats: { 7: 'band_cannot', 1: '' } }, {});
  assert.equal(JSON.stringify(empty.actions), JSON.stringify(plain.actions));
  assert.equal(JSON.stringify(junk.actions), JSON.stringify(plain.actions));
});

test('bandSeats: export -> load -> re-run keeps the forced strategies and the own picks', async () => {
  // seats 1 and 3 forced, seats 0 and 2 on their own pick (their recorded band must not be forced on the re-run)
  const opts = { ...OPTS, maxRound: undefined, seed: 5, bandSeats: { 1: 'band_cannot', 3: 'band_justin' } };
  const first = await runLiveMatch(env, opts, {});
  assert.equal(first.diverged, null);
  assert.deepEqual(first.record.bandSeats, { 1: 'band_cannot', 3: 'band_justin' });
  const picks = bandActions(first.record.actions);
  assert.equal(picks.s1, 'band_cannot');
  assert.equal(picks.s3, 'band_justin');
  const file = await packRecordGzip(first.record);
  const { record } = await unpackRecordFile(file);
  const again = liveOptsFromRecord(record);
  assert.deepEqual(again.bandSeats, { 1: 'band_cannot', 3: 'band_justin' });
  const rerun = await runLiveMatch(env, { ...again, expect: record.actions.map(liveActionKey) }, {});
  assert.equal(rerun.diverged, null);
  assert.deepEqual(rerun.record.actions, first.record.actions);
  assert.deepEqual(bandActions(rerun.record.actions), picks);
  // a record with nothing forced carries no bandSeats and re-runs on her own picks
  const own = await runBrowserMatch(env, { ...OPTS, maxRound: undefined, seed: 5, captureSnapshots: false, trace: false });
  assert.equal(own.record.bandSeats, undefined);
  assert.deepEqual(liveOptsFromRecord(own.record).bandSeats, {});
});

test('shared/botLineups.js matches tools/botbench-suites.mjs (the theater presets cannot drift from the sweeps)', () => {
  assert.deepEqual(SHARED_TOP_TEAMS.map((l) => [...l]), TOP_TEAM_LINEUPS.map((l) => [...l]));
  const notouch = BOTBENCH_SUITE_PACKS.all3.find((e) => e.id === 'notouch');
  const seats = Object.fromEntries(notouch.band.split(',').map((kv) => kv.split(':')));
  assert.deepEqual([...NO_TOUCH_LINEUP], [0, 1, 2, 3].map((i) => seats[i]));
  assert.ok(Object.isFrozen(SHARED_TOP_TEAMS) && SHARED_TOP_TEAMS.every((l) => Object.isFrozen(l) && l.length === 4));
});
