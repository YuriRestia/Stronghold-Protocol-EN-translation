// (fork) PRTS's healing need from the planner's first rehearsal (crew-docs/PRTS-playbook.md row UV4;
// server/match/botPrtsEconomy.js prtsNoteBleed, prtsBoardNeedGrades, prtsNeedGain, prtsLineupScore): when that rehearsal
// shows her operators falling past what her healing returned, a further healer gets a buy value and a lineup value; a
// calm board changes nothing. Healers are picked by their table rows (heals score), never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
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

/** A seat stand-in for the grades: `ids` fielded, and the PRTS state's bleed reading. */
function standIn(ids, bleed = null) {
  const board = new Map(ids.map((id, i) => [`${i},0`, { uid: 100 + i, kind: 'chess', id, items: [] }]));
  return { board, botStrategyState: { prts: { bleed } } };
}

/** The bleed reading of a round whose operators fell: damage taken far past the healing done. */
const BLEEDING = { round: ROUND, deaths: 2, taken: 60000, healed: 12000, time: 60 };

test('PRTS bleed: the first rehearsal\'s facts are kept, operators only', () => {
  const ps = {};
  prtsNoteBleed({ round: ROUND }, ps, {
    time: 42,
    pp: {
      deaths: 3, healingDone: 900,
      unitStats: [{ kind: 'op', taken: 1000 }, { kind: 'op', taken: 500 }, { kind: 'token', taken: 7000 }],
    },
  });
  assert.deepEqual(ps.botStrategyState.prts.bleed, { round: ROUND, deaths: 3, taken: 1500, healed: 900, time: 42 });
  prtsNoteBleed({ round: ROUND }, ps, { pp: null });
  assert.equal(ps.botStrategyState.prts.bleed, null, 'no battle result: no reading');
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
    // the same reading with nobody knocked out, or of another round, changes nothing either
    for (const b of [{ ...BLEEDING, deaths: 0 }, { ...BLEEDING, round: ROUND - 1 }]) {
      const c = ctxOf(standIn(ids, b));
      assert.equal(c.needs.bleed, null);
      assert.equal(prtsNeedGain(m, standIn(ids, b), c, h3.c.chessId).points, gCalm.points);
    }
    // bleeding: the need grows by (taken - healed) / seconds over the table's reference demand
    const bled = ctxOf(standIn(ids, BLEEDING));
    const b = bled.needs.bleed;
    assert.ok(b && b.demand > 0, 'a reference demand from the table');
    assert.ok(Math.abs(b.uncovered - (BLEEDING.taken - BLEEDING.healed) / BLEEDING.time) < 1e-9);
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
