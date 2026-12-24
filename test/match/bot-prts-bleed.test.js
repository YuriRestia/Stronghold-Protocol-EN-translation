// (fork) PRTS's healing need from the planner's first rehearsal (crew-docs/PRTS-playbook.md row UV4;
// server/match/botPrtsEconomy.js prtsNoteBleed, prtsBoardNeedGrades, prtsNeedGain, prtsLineupScore): when that rehearsal
// shows her operators falling past what her healing returned, a further healer gets a buy value and a lineup value; a
// calm board changes nothing. Healers are picked by their table rows (heals score), never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLEED_CARRY_ROUNDS,
  BLEED_DECAY,
  NEED_EQUAL,
  NEED_JOB_WORTH,
  buildContext,
  prtsBoardNeedGrades,
  prtsLineupScore,
  prtsNeedGain,
  prtsNoteBleed,
} from '../../server/match/botPrtsEconomy.js';
import { PRTS_UNIT_PROFILE_VERSION, prtsUnitRow, prtsUnitTable } from '../../server/match/botPrtsUnitProfile.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

// the committed table read as the current profile version (as test/match/bot-prts-needs.test.js reads it)
const TABLE = DATA['prts-unit-profiles'];
const DATA_CUR = { ...DATA, 'prts-unit-profiles': { ...TABLE, version: PRTS_UNIT_PROFILE_VERSION } };
const ROUND = 8;

function prepMatch() {
  const h = makeMatch({ mode: 'solo', seed: 7, data: DATA_CUR });
  h.start();
  h.toPrep(2);
  return h;
}

/** Three healers of distinct operators, by their table row at ROUND: heals score at least half a lane's need. */
function healers(gd) {
  const seen = new Set();
  return Object.values(DATA.chess)
    .filter((c) => !c.isGolden && !c.isHidden && c.visible !== false && !c.isDiy)
    .sort((a, b) => (a.chessId < b.chessId ? -1 : 1))
    .map((c) => ({ c, row: prtsUnitRow(gd, c.chessId, { round: ROUND }) }))
    .filter((x) => x.row && x.row.jobs.heals >= 0.5 && !seen.has(gd.baseIdOf(x.c.chessId)) && seen.add(gd.baseIdOf(x.c.chessId)))
    .slice(0, 3);
}

/** A seat stand-in for the grades: `ids` fielded, and the PRTS state's bleed readings (`prts` extra fields). */
function standIn(ids, bleed = null, prts = {}) {
  const board = new Map(ids.map((id, i) => [`${i},0`, { uid: 100 + i, kind: 'chess', id, items: [] }]));
  return { board, botStrategyState: { prts: { bleed, ...prts } } };
}

/**
 * The bleed reading of a round whose operators fell: damage taken far past the healing done, of which the operators
 * that fell account for `fallen` (their HP; the rest is what the survivors lost and kept standing).
 */
const BLEEDING = { round: ROUND, deaths: 2, taken: 60000, healed: 12000, time: 60, fallen: 30000 };

/** A rehearsal result as botPrtsPlanner.js simulateBranchCombat returns it, for prtsNoteBleed. */
const simOf = ({ deaths, taken, healed, time, fallen }) => ({
  time,
  fallenHp: fallen,
  pp: { deaths, healingDone: healed, unitStats: [{ kind: 'op', taken }] },
});

// Rebuilt 2026-12-20 with the same intent (the reading now also keeps `fallen`, the HP of the operators that fell).
test('PRTS bleed: the first rehearsal\'s facts are kept, operators only', () => {
  const ps = {};
  prtsNoteBleed({ round: ROUND }, ps, {
    time: 42,
    fallenHp: 700,
    pp: {
      deaths: 3, healingDone: 900,
      unitStats: [{ kind: 'op', taken: 1000 }, { kind: 'op', taken: 500 }, { kind: 'token', taken: 7000 }],
    },
  });
  assert.deepEqual(ps.botStrategyState.prts.bleed, { round: ROUND, deaths: 3, leaks: null, taken: 1500, healed: 900, time: 42, fallen: 700 });
  prtsNoteBleed({ round: ROUND }, ps, { pp: null });
  assert.equal(ps.botStrategyState.prts.bleed, null, 'no battle result: no reading');
});

test('PRTS bleed: only the HP of the operators that fell counts, so survivors\' losses no longer overstate it', () => {
  const h = prepMatch();
  try {
    const gd = h.m.gd;
    const [h1, h2] = healers(gd);
    const m = Object.create(h.m, { round: { value: ROUND }, wave: { value: null } });
    const ids = [h1.c.chessId, h2.c.chessId];
    // one battle, noted from a planner-shaped result: the board lost 48000 net, the two that fell 30000 of it
    const ps = standIn(ids);
    prtsNoteBleed(m, ps, simOf(BLEEDING));
    const now = prtsBoardNeedGrades(m, ps, gd).bleed;
    assert.ok(Math.abs(now.uncovered - BLEEDING.fallen / BLEEDING.time) < 1e-9, 'the fallen operators\' HP per second');
    // the same board total with nothing measured on who fell (the first version's reading) overstates it
    const old = prtsBoardNeedGrades(m, standIn(ids, { ...BLEEDING, fallen: null }), gd).bleed;
    assert.ok(Math.abs(old.uncovered - (BLEEDING.taken - BLEEDING.healed) / BLEEDING.time) < 1e-9);
    assert.ok(now.extra < old.extra, `${now.extra} < ${old.extra}`);
    assert.ok(Math.abs(now.extra / old.extra - BLEEDING.fallen / (BLEEDING.taken - BLEEDING.healed)) < 1e-9);
    // never more than the board's net loss (healing that landed elsewhere cannot raise it)
    const capped = prtsBoardNeedGrades(m, standIn(ids, { ...BLEEDING, fallen: 1e9 }), gd).bleed;
    assert.ok(Math.abs(capped.uncovered - old.uncovered) < 1e-9);
  } finally {
    h.m.dispose();
  }
});

test('PRTS bleed: the need decays over the clean rounds after it and keeps a bought healer fielded for one', () => {
  const h = prepMatch();
  try {
    const m = h.m;
    const gd = m.gd;
    const p0 = m.order[0];
    const [h1, h2, h3] = healers(gd);
    for (const q of [...p0.board.values(), ...p0.hand]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
    }
    for (const x of [h1, h2, h3]) give(m, p0, x.c.chessId, 'board', legalTileFor(m, p0, x.c.chessId));
    p0.recompute();
    const all = p0.allChess();
    const two = all.filter((p) => p.id !== h3.c.chessId);
    p0.botStrategyState = { prts: {} };
    // round R bled; round R + 1's rehearsal is clean (nobody fell)
    m.round = ROUND;
    prtsNoteBleed(m, p0, simOf(BLEEDING));
    const atR = buildContext(m, p0).needs.bleed;
    assert.ok(atR && atR.weight === 1 && atR.from === ROUND);
    m.round = ROUND + 1;
    prtsNoteBleed(m, p0, simOf({ ...BLEEDING, deaths: 0, fallen: 0 }));
    const st = p0.botStrategyState.prts;
    assert.equal(st.bleedPast.length, 1, 'the bleeding reading is kept');
    const ctx1 = buildContext(m, p0);
    const b1 = ctx1.needs.bleed;
    assert.ok(b1, 'one clean rehearsal does not drop the need');
    assert.equal(b1.from, ROUND);
    assert.equal(b1.weight, BLEED_DECAY);
    assert.ok(Math.abs(b1.extra - atR.extra * BLEED_DECAY) < 1e-9, 'it decays by BLEED_DECAY');
    // the third healer, bought for the need, still adds lineup value over the two (so it is not benched or sold)
    p0.botStrategyState = { prts: {} };
    const calm = buildContext(m, p0);
    const calmGain = prtsLineupScore(m, p0, all, calm) - prtsLineupScore(m, p0, two, calm);
    p0.botStrategyState = { prts: st };
    const carriedGain = prtsLineupScore(m, p0, all, ctx1) - prtsLineupScore(m, p0, two, ctx1);
    assert.ok(carriedGain > calmGain, `the carried need keeps the third healer worth fielding: ${carriedGain} > ${calmGain}`);
    // past BLEED_CARRY_ROUNDS clean rounds the reading is gone, and the kept list stays bounded
    for (let r = ROUND + 2; r <= ROUND + BLEED_CARRY_ROUNDS + 1; r++) {
      m.round = r;
      prtsNoteBleed(m, p0, simOf({ ...BLEEDING, deaths: 0, fallen: 0 }));
    }
    assert.ok(st.bleedPast.length <= BLEED_CARRY_ROUNDS);
    assert.equal(buildContext(m, p0).needs.bleed, null, `no need ${BLEED_CARRY_ROUNDS + 1} rounds on`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS bleed: the lookahead\'s reading of the next round counts at the decay, and never once that round passed', () => {
  const h = prepMatch();
  try {
    const gd = h.m.gd;
    const [h1, h2] = healers(gd);
    const ids = [h1.c.chessId, h2.c.chessId];
    const at = (round) => Object.create(h.m, { round: { value: round }, wave: { value: null } });
    const ps = standIn(ids);
    prtsNoteBleed(at(ROUND), ps, simOf(BLEEDING), { ahead: true });
    assert.equal(ps.botStrategyState.prts.bleedAhead.round, ROUND + 1, 'kept as a reading of the next round');
    const b = prtsBoardNeedGrades(at(ROUND), ps, gd).bleed;
    assert.ok(b && b.from === ROUND + 1 && b.weight === BLEED_DECAY, 'read ahead at the decay');
    assert.ok(prtsBoardNeedGrades(at(ROUND + 1), ps, gd).bleed.weight === BLEED_DECAY, 'an estimate never counts in full');
    assert.equal(prtsBoardNeedGrades(at(ROUND + 2), ps, gd).bleed, null, 'of no use once its round passed');
    prtsNoteBleed(at(ROUND), ps, null, { ahead: true });
    assert.equal(ps.botStrategyState.prts.bleedAhead, null, 'no lookahead battle: no reading ahead');
  } finally {
    h.m.dispose();
  }
});

test('PRTS bleed: a bleeding rehearsal gives a further healer a buy value, a calm one gives none', () => {
  const h = prepMatch();
  try {
    const gd = h.m.gd;
    assert.ok(prtsUnitTable(gd), 'the shipped table loads');
    const [h1, h2, h3] = healers(gd);
    assert.ok(h3, 'three healers in the table');
    const m = Object.create(h.m, { round: { value: ROUND }, wave: { value: null } });
    const ids = [h1.c.chessId, h2.c.chessId];
    const ctxOf = (ps) => ({ gd, needs: prtsBoardNeedGrades(m, ps, gd), owned: { bases: new Set(ids.map((id) => gd.baseIdOf(id))) } });
    // calm: the base need (half a heals unit per lane, two lanes without a wave) is covered; no reading, no change
    const calm = ctxOf(standIn(ids));
    assert.notEqual(calm.needs.grade.heals, 'short', 'two healers cover the base healing need');
    assert.equal(calm.needs.bleed, null);
    const gCalm = prtsNeedGain(m, standIn(ids), calm, h3.c.chessId);
    assert.ok(!gCalm.fills.includes('heals'), 'a calm board: no healing value for a further healer');
    // the same reading with nobody knocked out, of a later round, or older than the carry, changes nothing either
    // (rebuilt 2026-12-20: an earlier round's reading now carries at the decay, its own test below)
    for (const b of [{ ...BLEEDING, deaths: 0 }, { ...BLEEDING, round: ROUND + 1 },
      { ...BLEEDING, round: ROUND - BLEED_CARRY_ROUNDS - 1 }]) {
      const c = ctxOf(standIn(ids, b));
      assert.equal(c.needs.bleed, null);
      assert.equal(prtsNeedGain(m, standIn(ids, b), c, h3.c.chessId).points, gCalm.points);
    }
    // bleeding: the need grows by the fallen operators' HP (at most the board's net loss) per second over the table's
    // reference demand
    const bled = ctxOf(standIn(ids, BLEEDING));
    const b = bled.needs.bleed;
    assert.ok(b && b.demand > 0, 'a reference demand from the table');
    assert.ok(Math.abs(b.uncovered - Math.min(BLEEDING.fallen, BLEEDING.taken - BLEEDING.healed) / BLEEDING.time) < 1e-9);
    assert.ok(Math.abs(b.extra - b.uncovered / b.demand) < 1e-9);
    assert.ok(Math.abs(bled.needs.need.heals - (calm.needs.need.heals + b.extra)) < 1e-9, 'the healing need grew');
    assert.equal(bled.needs.grade.heals, 'short');
    const gBled = prtsNeedGain(m, standIn(ids, BLEEDING), bled, h3.c.chessId);
    assert.ok(gBled.fills.includes('heals'), 'the further healer fills the grown need');
    const heals = h3.row.jobs.heals;
    assert.ok(heals >= NEED_EQUAL);
    assert.ok(Math.abs(gBled.points - gCalm.points - NEED_JOB_WORTH * Math.min(heals, b.deficit)) < 1e-9,
      `a buy value of ${gBled.points - gCalm.points}`);
    assert.ok(gBled.points > gCalm.points);
  } finally {
    h.m.dispose();
  }
});

test('PRTS bleed: the lineup values a further healer only while the rehearsal bled', () => {
  const h = prepMatch();
  try {
    const m = h.m;
    const gd = m.gd;
    const p0 = m.order[0];
    const [h1, h2, h3] = healers(gd);
    for (const q of [...p0.board.values(), ...p0.hand]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
    }
    for (const x of [h1, h2]) give(m, p0, x.c.chessId, 'board', legalTileFor(m, p0, x.c.chessId));
    give(m, p0, h3.c.chessId, 'hand');
    p0.recompute();
    m.round = ROUND;
    const pieces = p0.allChess();
    const two = pieces.filter((p) => p.id !== h3.c.chessId);
    const three = pieces;
    p0.botStrategyState = { prts: {} };
    const calm = buildContext(m, p0);
    const calm2 = prtsLineupScore(m, p0, two, calm);
    const calm3 = prtsLineupScore(m, p0, three, calm);
    p0.botStrategyState = { prts: { bleed: { ...BLEEDING } } };
    const bled = buildContext(m, p0);
    assert.ok(bled.needs.bleed, 'the reading is read');
    const gain3 = prtsLineupScore(m, p0, three, bled) - calm3;
    const gain2 = prtsLineupScore(m, p0, two, bled) - calm2;
    assert.ok(gain3 > gain2, `fielding the third healer gains ${gain3} against ${gain2}`);
    assert.ok(gain2 >= 0);
  } finally {
    h.m.dispose();
  }
});
