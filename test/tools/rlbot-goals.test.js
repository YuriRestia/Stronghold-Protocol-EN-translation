// rlbot #197 I5: the goal tracker (tools/rlbot-goals.mjs) reads a record's facts correctly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../../server/match/Match.js';
import { VirtualScheduler } from '../../server/match/scheduler.js';
import { getData } from '../../server/data.js';
import { finishRecord, installRecorder } from '../../server/match/records.js';
import { collectFiles, factsOf, summarizeWinrate, ALLIANCES, TRANSMITTER_IDS, DIY_DEF_IDS } from '../../tools/rlbot-goals.mjs';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

/** A real solo bot match (isBot: true, like botbench), recorded. */
function botRecord(seed, difficulty = 'FUNNY') {
  let summary = null;
  const seats = [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }];
  const m = new Match({
    roomCode: 'GOALTEST', mode: 'solo', difficulty, seats, seed, data: DATA, log: QUIET, scheduler: new VirtualScheduler(),
    clientCombat: false, botStrategy: 'legacy', botStrategySeats: {},
    send: () => true, broadcast: () => {}, onEnd: (s) => { summary = s; },
  });
  installRecorder(m);
  m.start();
  for (let i = 0; i < 5e6 && !summary; i++) if (!m.sched.runNext()) break;
  assert.ok(summary, 'match ended');
  return finishRecord(m, summary);
}

test('ALLIANCES names every bondId real (server/data.js bonds)', () => {
  for (const id of Object.values(ALLIANCES)) assert.ok(DATA.bonds[id], id);
  assert.equal(Object.keys(ALLIANCES).length, 17, 'all 17 #197 Playstyle alliances');
});

test('TRANSMITTER_IDS names the real 信标 item ids', () => {
  for (const id of TRANSMITTER_IDS) assert.ok(DATA.items[id], id);
});

test('factsOf: one row per seat, with ultimate/victory/bonds/transmitterUses/funds read correctly', () => {
  const rec = botRecord(1, 'FUNNY');
  const [fact] = [...factsOf(rec)];
  assert.equal(fact.ultimate, false, 'FUNNY is not Ultimate');
  assert.equal(fact.players, 1);
  assert.equal(typeof fact.victory, 'boolean');
  assert.equal(typeof fact.lpLost, 'number');
  assert.equal(typeof fact.transmitterUses, 'number');
  assert.ok(fact.transmitterUses >= 0);
  assert.equal(typeof fact.fundsGame, 'number');
  assert.ok(fact.fundsGame >= 0);
  // every goal's bondOf(id) call must be safe even for an alliance never reached (bondsMeta.js only lists active ones)
  for (const id of Object.values(ALLIANCES)) {
    const b = fact.bondOf(id);
    assert.equal(typeof b.layers, 'number');
    assert.equal(typeof b.count, 'number');
  }
});

test('factsOf: bondOf is the peak over every round, not just the final one (orca, #197 2026-11-30)', () => {
  const rec = {
    difficulty: 'ABYSS', lobbyRules: {}, awarded: null, actions: [],
    seats: [{ seat: 0, human: false, roundsPassed: 3, stats: { lpLost: 0, gold: 0 }, left: false }],
    rounds: [
      { seats: { 0: { bonds: [{ id: 'yanShip', tier: 2, layers: 500, count: 5 }] } } },
      { seats: { 0: { bonds: [{ id: 'yanShip', tier: 2, layers: 200, count: 9 }] } } },
    ],
    result: { victory: true },
  };
  const [fact] = [...factsOf(rec)];
  const b = fact.bondOf('yanShip');
  assert.equal(b.layers, 500, 'max layers across rounds, not the last round\'s 200');
  assert.equal(b.count, 9, 'max count across rounds, not the first round\'s 5');
});

test('factsOf: customOpDmg is the max FA/Hidden-Core damage among diy-slot defIds, never an ordinary operator\'s', () => {
  const [diySlotId] = [...DIY_DEF_IDS];
  assert.ok(diySlotId, 'at least one 自选 slot id');
  const rec = {
    difficulty: 'ABYSS', lobbyRules: {}, awarded: null, actions: [],
    seats: [{ seat: 0, human: false, roundsPassed: 10, stats: {
      lpLost: 0, gold: 0,
      faUnitStats: [
        { round: 7, hidden: false, units: [{ uid: 1, defId: diySlotId, dmg: 500, kills: 0, heal: 0, taken: 0, attacks: 1 }, { uid: 2, defId: 'char_1050_chen3', dmg: 9999, kills: 0, heal: 0, taken: 0, attacks: 1 }] },
        { round: 14, hidden: true, units: [{ uid: 1, defId: diySlotId, dmg: 800, kills: 0, heal: 0, taken: 0, attacks: 1 }] },
      ],
    } }],
    rounds: [],
    result: { victory: true },
  };
  const [fact] = [...factsOf(rec)];
  assert.equal(fact.customOpDmg, 800, 'the peak across both FA rounds\' diy-slot units, not the ordinary operator\'s 9999');
});

test('factsOf: ABYSS is Ultimate, and a co-op record yields one row per seat', () => {
  let summary = null;
  const seats = [0, 1].map((seat) => ({ seat, playerId: `ai_${seat}`, name: `AI${seat}`, isBot: true, connected: true }));
  const m = new Match({
    roomCode: 'GOALTEST2', mode: 'coop', difficulty: 'ABYSS', seats, seed: 2, data: DATA, log: QUIET, scheduler: new VirtualScheduler(),
    clientCombat: false, botStrategy: 'legacy', botStrategySeats: {},
    send: () => true, broadcast: () => {}, onEnd: (s) => { summary = s; },
  });
  installRecorder(m);
  m.start();
  for (let i = 0; i < 5e6 && !summary; i++) if (!m.sched.runNext()) break;
  const rec = finishRecord(m, summary);
  const facts = [...factsOf(rec)];
  assert.equal(facts.length, 2);
  for (const f of facts) { assert.equal(f.ultimate, true); assert.equal(f.players, 2); }
});

test('collectFiles: recurses into RecordStore YYYY-MM-DD day subdirectories and ignores non-record files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-goals-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '2026-12-01'), { recursive: true });
  const a = path.join(dir, '2026-12-01', 'a.json.gz');
  const b = path.join(dir, 'top.json.gz');
  fs.writeFileSync(a, '');
  fs.writeFileSync(b, '');
  fs.writeFileSync(path.join(dir, '2026-12-01', 'notes.txt'), '');
  assert.deepEqual(collectFiles([dir]), [a, b]);
});

test('summarizeWinrate: counts one match per 4-player record (not 4x player-rows) and excludes Risk-tag matches', () => {
  const mkRec = (seats, victory, lobbyRules = {}) => ({
    difficulty: 'ABYSS', lobbyRules, awarded: null, actions: [], rounds: [],
    seats: Array.from({ length: seats }, (_, i) => ({ seat: `s${i}`, human: false, roundsPassed: 10, stats: { lpLost: 0, gold: 0 }, left: false })),
    result: { victory },
  });
  const facts = [
    ...factsOf(mkRec(4, true)),
    ...factsOf(mkRec(4, false)),
    ...factsOf(mkRec(4, false, { ccSwift: 1 })), // Risk tag: must not pollute plain Ultimate winrate
    ...factsOf(mkRec(1, true)),
    ...factsOf(mkRec(1, false, { ccSwift: 1 })),
  ];
  const coop = summarizeWinrate(facts, 'coop4');
  assert.equal(coop.n, 2, '2 plain 4-player matches, not 8 player-rows and not counting the Risk match');
  assert.equal(coop.wins, 1);
  assert.equal(coop.score, 50);
  assert.ok(Math.abs(coop.se - 100 * Math.sqrt(0.25 / 2)) < 1e-9, 'match-level SE, not halved by 4x seat rows');

  const solo = summarizeWinrate(facts, 'solo');
  assert.equal(solo.n, 1, 'Risk-tag solo match excluded from plain Ultimate score');
  assert.equal(solo.score, 100);
});
