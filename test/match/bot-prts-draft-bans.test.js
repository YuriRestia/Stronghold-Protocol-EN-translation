// PRTS strategy draft under the match's bans (botPrtsDraft.js prtsBandWorth): what each strategy is worth when the
// drawn bans take its alliances, granted operators or engine operators, and how her pick and the team's hyper ranking
// use it. The owner's examples come out of the generic function: Sciurus with Kjerag banned, Suzuran with Kazimierz
// banned (her best engine operator, Flametail, is Kazimierz only).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { prtsBandWorth } from '../../server/match/botPrtsDraft.js';
import { pickPrtsBand, prtsRoleOf } from '../../server/match/botPrtsMacro.js';
import * as prtsRoles from '../../server/match/botPrtsRoles.js';
import { makeMatch } from './harness.js';

const HYPER_LEANING = new Set(['band_jesica', 'band_mlyss', 'band_lisa', 'band_duyaoy', 'band_cannot']);

/** A started co-op ABYSS match of four PRTS seats (INFO_CHECK: the bans are drawn and public). */
function teamMatch(seed = 42) {
  const seats = Array.from({ length: 4 }, (_, i) => ({
    seat: i,
    playerId: `ai_${i}`,
    name: `S${i}`,
    isBot: true,
    connected: true,
  }));
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats, botStrategy: 'prts' });
  h.start();
  return h;
}

function setBands(h, bands) {
  h.m.order.forEach((p, i) => {
    p.bandId = bands[i] ?? null;
  });
}

test('PRTS draft bans: the bans are public before the strategy draft', () => {
  const h = teamMatch();
  // drawn at match setup (MatchCore.js drawDisabledBonds), published in the briefing that comes before the draft
  assert.equal(h.m.phase, 'INFO_CHECK');
  assert.ok(h.m.disabledBonds.length > 0);
  const view = h.m.publicView();
  assert.deepEqual(view.drawnDisabledBonds, h.m.disabledBonds);
  for (const b of h.m.disabledBonds) assert.ok(view.disabledBonds.includes(b), b);
});

test('PRTS draft bans: Sciurus needs Kjerag, so with Kjerag banned it is worth 0; unbanned it is worth 1', () => {
  const h = teamMatch();
  h.m.disabledBonds = [];
  assert.equal(prtsBandWorth(h.m, h.m.gd, 'band_sciurus').factor, 1);
  h.m.disabledBonds = ['kjeragShip'];
  const w = prtsBandWorth(h.m, h.m.gd, 'band_sciurus');
  assert.equal(w.factor, 0);
  assert.deepEqual(w.parts.find((p) => p.kind === 'needs').bonds, ['kjeragShip']);
});

test('PRTS draft bans: Suzuran loses its best engine operator with Kazimierz, read from the trait data', () => {
  const h = teamMatch();
  const gd = h.m.gd;
  h.m.disabledBonds = [];
  assert.equal(prtsBandWorth(h.m, gd, 'band_lisa').factor, 1);
  h.m.disabledBonds = ['kazimierzShip'];
  const w = prtsBandWorth(h.m, gd, 'band_lisa');
  const engine = w.parts.find((p) => p.kind === 'engine');
  assert.ok(engine, w.reason);
  assert.ok(engine.factor < 0.9, `engine x${engine.factor}`);
  // the operator the stream lost is one whose every alliance is Kazimierz (no name in the logic)
  assert.ok(engine.lost.length >= 1);
  for (const id of engine.lost) assert.deepEqual(gd.chess(id).bonds, ['kazimierzShip'], id);
  assert.ok(w.factor < 0.85 && w.factor > 0, `x${w.factor}`);
  assert.match(w.reason, /engine operator .* banned/);
  // a ban that touches none of its links leaves it whole
  h.m.disabledBonds = ['egirShip'];
  assert.equal(prtsBandWorth(h.m, gd, 'band_lisa').factor, 1);
});

test('PRTS draft bans: Paganini\'s Laterano grant under bans follows the pool the game rolls from', () => {
  const h = teamMatch();
  const gd = h.m.gd;
  h.m.disabledBonds = ['lateranoShip'];
  const one = prtsBandWorth(h.m, gd, 'band_paganini', 'hyper');
  const grant = one.parts.find((p) => p.kind === 'grant');
  assert.ok(grant, one.reason);
  // Laterano alone banned keeps every tier 4+ Laterano operator with a second, unbanned alliance in the pool: the grant
  // is copy-weighted among them, not certain
  const ids = grant.outcomes.map((o) => o.id).sort();
  const expected = gd.visibleChess.filter((id) => gd.tierOf(id) >= 4 && gd.chess(id).bonds.includes('lateranoShip')
    && gd.chess(id).bonds.some((b) => b !== 'lateranoShip')).sort();
  assert.deepEqual(ids, expected);
  assert.ok(grant.outcomes.every((o) => o.p < 0.5));
  // with each of those second alliances but Foresight banned too, only the Foresight one is left: certain, and worth
  // more to a hyper seat than the unbanned grant
  const second = [...new Set(expected.flatMap((id) => gd.chess(id).bonds))].filter((b) => b !== 'lateranoShip' && b !== 'visiShip');
  h.m.disabledBonds = ['lateranoShip', ...second];
  const all = prtsBandWorth(h.m, gd, 'band_paganini', 'hyper');
  const g2 = all.parts.find((p) => p.kind === 'grant');
  assert.equal(g2.outcomes.length, 1);
  assert.ok(gd.chess(g2.outcomes[0].id).bonds.includes('visiShip'));
  assert.ok(g2.factor > 1, `grant x${g2.factor}`);
  assert.ok(all.effect > one.effect);
  assert.ok(all.factor > prtsBandWorth(h.m, gd, 'band_paganini', 'anchor').factor, 'the engine bridge counts for a hyper');
  // a ban that empties the pool leaves the grant worth nothing (the game's rollPool then grants none)
  h.m.disabledBonds = ['lateranoShip', ...second, 'visiShip'];
  assert.equal(prtsBandWorth(h.m, gd, 'band_paganini', 'hyper').effect, 0);
});

test('PRTS draft bans: with Kazimierz banned her hyper pick is another hyper-leaning strategy, not Suzuran', () => {
  const h = teamMatch();
  setBands(h, []);
  const p0 = h.m.order[0];
  h.m.disabledBonds = [];
  assert.equal(pickPrtsBand(h.m, p0), 'band_lisa');
  h.m.disabledBonds = ['kazimierzShip'];
  const id = pickPrtsBand(h.m, p0);
  assert.notEqual(id, 'band_lisa');
  assert.ok(HYPER_LEANING.has(id), id);
});

test('PRTS draft bans: every hyper-leaning strategy hit still fills the hyper pick with the best remaining', () => {
  const h = teamMatch();
  setBands(h, []);
  // the alliances the hyper-leaning strategies are linked to most
  h.m.disabledBonds = ['kazimierzShip', 'kjeragShip', 'yanShip', 'arcaneShip', 'lateranoShip', 'siracusaShip'];
  const id = pickPrtsBand(h.m, h.m.order[0]);
  assert.ok(id && h.m.gd.band(id), id);
  assert.ok(prtsBandWorth(h.m, h.m.gd, id).factor > 0);
});

test('PRTS draft bans: with no ban the draft is the one before this change (fixed seeds)', () => {
  // recorded on the code before botPrtsDraft.js (I:/ClaudeCrew/work/lead-prts/draftbans/nobans-old.txt, 2026-12-19)
  const before = {
    1: 'band_amedic,band_lisa,band_jesica,band_sciurus',
    2: 'band_damaztic,band_amedic,band_jesica,band_lisa',
    3: 'band_jesica,band_lisa,band_amedic,band_sciurus',
    4: 'band_lisa,band_amedic,band_jesica,band_damaztic',
  };
  for (const [seed, picks] of Object.entries(before)) {
    const h = teamMatch(Number(seed));
    // recorded with the fixed 2-hyper mix, the default then (the auto mode is botPrtsRoles.js prtsHyperMode)
    h.m.prtsHypers = 2;
    h.m.disabledBonds = [];
    h.runToPhase('BATTLE_CHECK');
    assert.equal(h.m.order.map((p) => p.bandId).join(','), picks, `seed ${seed}`);
  }
});

test('PRTS draft bans: a crippled forced strategy loses its hyper slot to a healthy one', () => {
  const h = teamMatch();
  const gd = h.m.gd;
  setBands(h, ['band_lisa', 'band_duyaoy', 'band_justin', 'band_amedic']);
  // the forced 2-hyper mix: two slots to rank for (the auto mode drops a crippled strategy from the count instead:
  // bot-prts-roles-team.test.js)
  h.m.prtsHypers = 2;
  h.m.disabledBonds = [];
  const plain = h.m.order.map((p) => prtsRoleOf(h.m, p));
  assert.deepEqual(plain, ['hyper', 'hyper', 'anchor', 'support']);
  // Kazimierz and Siracusa: Suzuran's two engine alliances and its two top focuses
  h.m.disabledBonds = ['kazimierzShip', 'siracusaShip'];
  const f = prtsBandWorth(h.m, gd, 'band_lisa').factor;
  assert.ok(prtsRoles.bandHyperAffinity(gd, 'band_lisa') * f < prtsRoles.bandHyperAffinity(gd, 'band_justin'), `x${f}`);
  assert.deepEqual(h.m.order.map((p) => prtsRoleOf(h.m, p)), ['anchor', 'hyper', 'hyper', 'support']);
  // without the factor (the neutral default) the map is the affinity one
  assert.equal(prtsRoles.prtsTeamRoles(h.m, gd).get(h.m.order[0]), 'hyper');
});

test('PRTS draft bans: every seat and every view of the match computes the same worth', () => {
  const a = teamMatch(5);
  const b = teamMatch(9);
  const bans = ['kazimierzShip', 'lateranoShip', 'kjeragShip'];
  a.m.disabledBonds = bans;
  b.m.disabledBonds = [...bans].reverse();
  const ids = a.m.gd.bandIds();
  const wa = ids.map((id) => prtsBandWorth(a.m, a.m.gd, id).factor);
  // a later state of the match (round, bought copies) changes nothing: the worth reads the bans and the data only
  b.m.round = 9;
  for (const [base, e] of b.m.pool.entries) if (e.tier === 4) b.m.pool.take(base, e.left);
  const wb = ids.map((id) => prtsBandWorth(b.m, b.m.gd, id).factor);
  assert.deepEqual(wb, wa);
  setBands(a, ['band_lisa', 'band_duyaoy', 'band_justin', 'band_amedic']);
  const roles = a.m.order.map((p) => prtsRoleOf(a.m, p));
  const map = prtsRoles.prtsTeamRoles(a.m, a.m.gd, { bandFactor: (id) => prtsBandWorth(a.m, a.m.gd, id).factor });
  assert.deepEqual(roles.slice(0, 3), a.m.order.slice(0, 3).map((p) => map.get(p)));
});
