// (fork) PRTS board needs from the measured profile table (server/match/botPrtsEconomy.js prtsBoardNeedGrades,
// prtsNeedGain; crew-docs/PRTS-playbook.md rows UV4, UV16-UV18). Every operator and enemy here is picked by a data
// property or a table flag, never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NEED_EQUAL,
  buildContext,
  prtsBoardNeedGrades,
  prtsBuyScore,
  prtsNeedGain,
  prtsSpendPlan,
} from '../../server/match/botPrtsEconomy.js';
import { basePositionClass } from '../../server/match/board.js';
import { PRTS_DIY_POOL } from '../../server/match/botPrtsMacro.js';
import { recRevealsStealth } from '../../server/match/botPrtsWave.js';
import {
  PRTS_UNIT_PROFILE_VERSION,
  prtsDiyKey,
  prtsUnitLookup,
  prtsUnitProfileProbes,
  prtsUnitRow,
  prtsUnitTable,
} from '../../server/match/botPrtsUnitProfile.js';
import { DATA, makeMatch } from './harness.js';

// The committed table may be of an older profile version (not used until the workflow rebuilds it); its rows have the
// same columns, so these tests read it as the current version.
const TABLE = DATA['prts-unit-profiles'];
const DATA_CUR = { ...DATA, 'prts-unit-profiles': { ...TABLE, version: PRTS_UNIT_PROFILE_VERSION } };

function prepMatch(o = {}) {
  const h = makeMatch({ mode: 'solo', seed: 7, data: DATA_CUR, ...o });
  h.start();
  h.toPrep(2);
  return h;
}

const pool = () => Object.values(DATA.chess).filter((c) => !c.isGolden && !c.isHidden && c.visible !== false && !c.isDiy);
const byId = (a, b) => (a.chessId < b.chessId ? -1 : 1);
const melee = (c) => basePositionClass(c) === 'melee' && (c.stats?.blockCnt ?? 1) > 0;

/** Operators of the table with their row for `round`, by a row / record predicate. */
function rowsWhere(gd, round, pred) {
  return pool()
    .map((c) => ({ c, row: prtsUnitRow(gd, c.chessId, { round }) }))
    .filter((x) => x.row && pred(x.c, x.row))
    .sort((a, b) => byId(a.c, b.c));
}

/** A seat stand-in: only the board the grades read (and the owned bases prtsNeedGain skips). */
function boardOf(ids) {
  const board = new Map(ids.map((id, i) => [`${i},0`, { uid: 100 + i, kind: 'chess', id, items: [] }]));
  return { board };
}

/** A context with the needs of `ids` fielded on round `round` (no wave: the default two ground lanes). */
function needsCtx(h, ids, round, wave = null) {
  const m = Object.create(h.m, { round: { value: round }, wave: { value: wave } });
  const ps = boardOf(ids);
  const needs = prtsBoardNeedGrades(m, ps, h.m.gd);
  return { m, ps, ctx: { gd: h.m.gd, needs, owned: { bases: new Set(ids.map((id) => h.m.gd.baseIdOf(id))) } } };
}

test('PRTS needs: a shelter-only front is short on holding; one real blocker makes it enough; a second adds nothing', () => {
  const h = prepMatch();
  const gd = h.m.gd;
  assert.ok(prtsUnitTable(gd), 'the shipped table loads');
  // rounds 1-3: holding is only "has a blocker / has none"
  const shelter = rowsWhere(gd, 2, (c, r) => melee(c) && r.shelter === 1)[0];
  const blockers = rowsWhere(gd, 2, (c, r) => melee(c) && r.shelter === 0 && r.jobs.holds > 0);
  assert.ok(shelter && blockers.length >= 2, 'a shelter-flagged melee unit and two real blockers exist');
  const [b1, b2] = blockers;
  const alone = needsCtx(h, [shelter.c.chessId], 2);
  assert.equal(alone.ctx.needs.grade.holds, 'short', 'the shelter-flagged unit holds nothing');
  assert.equal(alone.ctx.needs.supply.holds, 0);
  const g1 = prtsNeedGain(alone.m, alone.ps, alone.ctx, b1.c.chessId);
  assert.ok(g1.fills.includes('holds') && g1.role, 'a real blocker fills the holding need');
  const with1 = needsCtx(h, [shelter.c.chessId, b1.c.chessId], 2);
  assert.equal(with1.ctx.needs.grade.holds, 'enough');
  assert.equal(with1.ctx.needs.deficit.holds, 0);
  const g2 = prtsNeedGain(with1.m, with1.ps, with1.ctx, b2.c.chessId);
  assert.ok(!g2.fills.includes('holds'), 'a second blocker adds no holding value');
  h.m.dispose();
});

test('PRTS needs: with holding short a high-holds candidate gains over an equal-price unit without holding; enough: zero', () => {
  const h = prepMatch();
  const gd = h.m.gd;
  const round = 5;
  // the price with both a holder (highest hold score) and a unit that cannot hold (data: not on the road)
  const holders = rowsWhere(gd, round, (c, r) => melee(c) && r.shelter === 0).sort((a, b) => b.row.jobs.holds - a.row.jobs.holds);
  const top = holders.find((x) => rowsWhere(gd, round, (c, r) => !melee(c) && r.price === x.row.price).length);
  const other = rowsWhere(gd, round, (c, r) => !melee(c) && r.price === top.row.price)[0];
  assert.ok(top.row.jobs.holds >= NEED_EQUAL, 'the holder has a real hold score');
  // only the holding need is left open, so the comparison is the holding share alone
  const open = needsCtx(h, [], round);
  open.ctx.needs.deficit = { ...open.ctx.needs.deficit, deals: 0, reaches: 0, heals: 0 };
  open.ctx.needs.traits = {};
  assert.equal(open.ctx.needs.grade.holds, 'short');
  const gTop = prtsNeedGain(open.m, open.ps, open.ctx, top.c.chessId);
  const gOther = prtsNeedGain(open.m, open.ps, open.ctx, other.c.chessId);
  assert.ok(gTop.points > gOther.points, `${gTop.points} over ${gOther.points}`);
  assert.equal(gOther.points, 0);
  // holding enough: the same candidate gains nothing for it
  const full = needsCtx(h, holders.slice(0, 12).map((x) => x.c.chessId), round);
  assert.notEqual(full.ctx.needs.grade.holds, 'short', 'a board of the best holders holds the lanes');
  full.ctx.owned.bases = new Set();
  assert.ok(!prtsNeedGain(full.m, full.ps, full.ctx, top.c.chessId).fills.includes('holds'));
  h.m.dispose();
});

test('PRTS needs (Yuri\'s case): a shelter-flagged dealer beside an unhealable real blocker is never wanted for holding', () => {
  const h = prepMatch();
  const gd = h.m.gd;
  const round = 5;
  // by data: a TANK whose trait says it cannot be healed by allies, measured as a real blocker (no shelter flag)
  const unhealable = rowsWhere(gd, round, (c, r) => melee(c) && r.shelter === 0 && c.profession === 'TANK'
    && /无法被友方角色治疗|不成为其他角色的治疗目标/.test(c.trait?.desc || ''))[0];
  const shelter = rowsWhere(gd, round, (c, r) => melee(c) && r.shelter === 1 && r.jobs.deals > 0)[0];
  assert.ok(unhealable && shelter, 'both exist in the table');
  const board = needsCtx(h, [unhealable.c.chessId, shelter.c.chessId], round);
  const nd = board.ctx.needs;
  assert.equal(nd.supply.holds, unhealable.row.jobs.holds, 'the shelter-flagged unit adds nothing to holding');
  // a second copy of the shelter-flagged operator, or one she does not own yet, never fills holding
  board.ctx.owned.bases = new Set();
  for (const r of rowsWhere(gd, round, (c, row) => row.shelter === 1)) {
    assert.ok(!prtsNeedGain(board.m, board.ps, board.ctx, r.c.chessId).fills.includes('holds'), r.c.chessId);
  }
  h.m.dispose();
});

test('PRTS needs: a stealth wave needs a true official revealer; melee blockers no longer mask it (UV16)', () => {
  const h = prepMatch();
  const gd = h.m.gd;
  const round = 5;
  // by data: the first enemy whose movement classes include INVISIBLE, on the coming wave's first route
  const key = Object.keys(DATA.enemies).sort().find((k) => (DATA.enemies[k].acTypes || []).includes('INVISIBLE'));
  assert.ok(key && h.m.wave?.routes?.length, 'a stealth enemy and a wave route exist');
  const ri = h.m.wave.routes.findIndex((r) => r.motion !== 'FLY');
  const wave = { ...h.m.wave, spawns: [{ enemyKey: key, count: 3, time: 0, interval: 2, routeIndex: ri }] };
  const revealer = rowsWhere(gd, round, (c) => recRevealsStealth(c))[0];
  const blockerMasking = rowsWhere(gd, round, (c, r) => !recRevealsStealth(c) && melee(c) && r.answers.stealth >= 0.5)[0];
  assert.ok(revealer && blockerMasking, 'expected both a true revealer and a melee blocker with raw v11 stealth >= 0.5');
  const open = needsCtx(h, [blockerMasking.c.chessId], round, wave);
  assert.equal(open.ctx.needs.traits.stealth?.grade, 'short', 'melee blocker alone must leave stealth unanswered');
  assert.equal(open.ctx.needs.traits.stealth?.answered, 0);
  const gBlocker = prtsNeedGain(open.m, open.ps, { ...open.ctx, owned: { bases: new Set() } }, blockerMasking.c.chessId);
  assert.equal(gBlocker.fills.includes('stealth'), false, 'non-revealer melee blocker must not fill stealth need');
  const g = prtsNeedGain(open.m, open.ps, open.ctx, revealer.c.chessId);
  assert.ok(g.fills.includes('stealth') && g.points > 0 && g.role);
  const answered = needsCtx(h, [blockerMasking.c.chessId, revealer.c.chessId], round, wave);
  assert.notEqual(answered.ctx.needs.traits.stealth.grade, 'short');
  answered.ctx.owned.bases = new Set();
  assert.ok(!prtsNeedGain(answered.m, answered.ps, answered.ctx, revealer.c.chessId).fills.includes('stealth'));
  h.m.dispose();
});

test('PRTS needs: heavy flying waves (4+ air enemies) raise the fly answer target to 1.5x ANSWERED_AT (UV16)', () => {
  const h = prepMatch();
  const gd = h.m.gd;
  const round = 6;
  const flyKey = Object.keys(DATA.enemies).sort().find((k) => DATA.enemies[k].stats?.motion === 'FLY');
  const flyRoute = h.m.wave.routes.findIndex((r) => r.motion === 'FLY');
  const ri = flyRoute >= 0 ? flyRoute : 0;
  assert.ok(flyKey && h.m.wave?.routes?.length, 'a flying enemy and a wave route exist');
  // Find an anti-air unit with 0.5 <= answers.fly < 0.75, or pair two smaller ones.
  const singleMid = rowsWhere(gd, round, (c, r) => r.answers.fly >= 0.5 && r.answers.fly < 0.75)[0];
  let boardIds = [];
  if (singleMid) {
    boardIds = [singleMid.c.chessId];
  } else {
    const smalls = rowsWhere(gd, round, (c, r) => r.answers.fly >= 0.25 && r.answers.fly < 0.45);
    assert.ok(smalls.length >= 2, 'expected anti-air operators to compose 0.5 <= sum < 0.75');
    boardIds = [smalls[0].c.chessId, smalls[1].c.chessId];
  }
  const lightWave = { ...h.m.wave, spawns: [{ enemyKey: flyKey, count: 2, time: 0, interval: 2, routeIndex: ri }] };
  const heavyWave = { ...h.m.wave, spawns: [{ enemyKey: flyKey, count: 4, time: 0, interval: 2, routeIndex: ri }] };
  const light = needsCtx(h, boardIds, round, lightWave);
  const heavy = needsCtx(h, boardIds, round, heavyWave);
  assert.equal(light.ctx.needs.traits.fly?.target, 0.5);
  assert.equal(heavy.ctx.needs.traits.fly?.target, 0.75);
  assert.equal(heavy.ctx.needs.traits.fly?.grade, 'short', '0.5..0.74 fly supply should still be short on 4+ flyers');
  assert.ok(heavy.ctx.needs.traits.fly?.deficit > 0);
  const extraAa = rowsWhere(gd, round, (c, r) => !boardIds.includes(c.chessId) && r.answers.fly >= 0.2)[0];
  assert.ok(extraAa);
  assert.ok(prtsNeedGain(heavy.m, heavy.ps, heavy.ctx, extraAa.c.chessId).fills.includes('fly'));
  h.m.dispose();
});

test('PRTS needs: without a table the plan is today\'s (no needs, class terms, no throw, no probe battle)', () => {
  const data = { ...DATA };
  delete data['prts-unit-profiles'];
  const h = prepMatch({ data });
  const ps = h.m.order[0];
  const probes = prtsUnitProfileProbes();
  const ctx = buildContext(h.m, ps);
  assert.equal(prtsUnitTable(h.m.gd), null);
  assert.equal(ctx.needs, null);
  assert.equal(prtsNeedGain(h.m, ps, ctx, pool()[0].chessId).points, 0);
  // the class blocker term is live: +16 below two blockers, as before the table
  const blocker = pool().filter((c) => melee(c) && c.attackKind !== 'none').sort(byId)[0];
  const few = prtsBuyScore(h.m, ps, blocker.chessId, { ...ctx, roles: { ...ctx.roles, blockers: 0 } });
  const two = prtsBuyScore(h.m, ps, blocker.chessId, { ...ctx, roles: { ...ctx.roles, blockers: 2 } });
  assert.equal(few - two, 16);
  assert.doesNotThrow(() => prtsSpendPlan(h.m, ps, ctx));
  assert.equal(prtsUnitProfileProbes(), probes, 'nothing was measured live');
  h.m.dispose();
});

test('PRTS custom picks: her own pick resolves from the table, an unknown one from data; no probe battle either way', () => {
  // a pick of her pool in a slot the table measures it in, at its first agreed skill, and a table row for it (a copy of
  // the first row, keyed by the pick)
  const poolPick = (e) => ({ charId: e.charId, skillIndex: e.skills[0], uniEquipId: e.uniEquipId });
  const first = PRTS_DIY_POOL.find((e) => PRTS_DIY_POOL.some((o) => o !== e && o.tableSlots.includes(e.tableSlots[0])));
  const slot = first.tableSlots[0];
  const pick = poolPick(first);
  const key = prtsDiyKey(null, slot, pick);
  const ix = Object.fromEntries(TABLE.cols.map((c, i) => [c, i]));
  const src = TABLE.rows.find((r) => r[ix.band] === 1 && r[ix.elite] === 0);
  const row = src.slice();
  row[ix.id] = key;
  // a pick the table lacks (a human's seat under AI control can hold any operator of the custom pool): another pick of
  // the same slot, with its own rows taken out of this test's table (the shipped table holds all of her picks)
  const otherEntry = PRTS_DIY_POOL.find((e) => e !== first && e.tableSlots.includes(slot));
  assert.ok(otherEntry, 'another pick of the same slot');
  const other = poolPick(otherEntry);
  const otherKey = prtsDiyKey(null, slot, other);
  const rows = TABLE.rows.filter((r) => r[ix.id] !== key && r[ix.id] !== otherKey);
  const data = { ...DATA_CUR, 'prts-unit-profiles': { ...DATA_CUR['prts-unit-profiles'], rows: [...rows, row] } };
  const h = prepMatch({ data });
  const probes = prtsUnitProfileProbes();
  const own = prtsUnitLookup(h.m, slot, { round: 5, diy: pick });
  assert.equal(own.source, 'table');
  assert.deepEqual(own.jobs, src[ix.jobs]);
  const unknown = prtsUnitLookup(h.m, slot, { round: 5, diy: other });
  assert.equal(unknown.source, 'data');
  assert.equal(unknown.jobs, null, 'unmeasured, not zero');
  assert.equal(unknown.answers, null);
  assert.ok(unknown.mech && typeof unknown.mech.profession === 'string', 'the mechanics layer from the composed record');
  assert.equal(prtsUnitProfileProbes(), probes, 'no probe battle ran');
  h.m.dispose();
});
