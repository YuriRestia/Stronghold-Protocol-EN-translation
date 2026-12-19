// PRTS team roles from the strategies the seats hold (playbook rows 7b-7d): the hyper / anchor mix of a team, her own
// strategy pick by role fit, and that every seat's view computes the same assignment.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickPrtsBand, prtsRoleOf } from '../../server/match/botPrtsMacro.js';
import * as prtsRoles from '../../server/match/botPrtsRoles.js';
import { makeMatch } from './harness.js';

const HYPER_LEANING = new Set(['band_jesica', 'band_mlyss', 'band_lisa', 'band_duyaoy', 'band_cannot']);

/** A co-op ABYSS match; `humans` lists the seats a human plays. Bans are cleared so every strategy is legal. */
function teamMatch(humans = []) {
  const seats = Array.from({ length: 4 }, (_, i) => ({
    seat: i,
    playerId: humans.includes(i) ? `p_${i}` : `ai_${i}`,
    name: `S${i}`,
    isBot: !humans.includes(i),
    connected: true,
  }));
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 42, seats, botStrategy: 'prts' });
  h.start();
  h.m.disabledBonds = [];
  return h;
}

function setBands(h, bands) {
  h.m.order.forEach((p, i) => {
    p.bandId = bands[i] ?? null;
    if (h.m.draft?.picks) {
      if (p.bandId) h.m.draft.picks[p.playerId] = p.bandId;
      else delete h.m.draft.picks[p.playerId];
    }
  });
}

/** Roles of the AI seats in seat order (null for a human seat). */
function roles(h) {
  return h.m.order.map((p) => (p.isBot || p.autoplay ? prtsRoleOf(h.m, p) : null));
}

function count(list, role) {
  return list.filter((r) => r === role).length;
}

test('PRTS team roles: the affinity table cites the top-team shares and leans unknown strategies to anchor', () => {
  const table = prtsRoles.HYPER_AFFINITY;
  assert.ok(table, 'HYPER_AFFINITY exported');
  assert.equal(table.band_jesica, 84);
  assert.equal(table.band_mlyss, 77);
  assert.equal(table.band_lisa, 73);
  assert.equal(table.band_duyaoy, 73);
  assert.equal(table.band_cannot, 67);
  assert.equal(table.band_justin, 50);
  assert.equal(table.band_amedic, 0, 'Touch is a support strategy');
  const h = teamMatch();
  try {
    assert.ok(prtsRoles.bandHyperAffinity(h.m.gd, 'band_kirara') < prtsRoles.HYPER_LEANING_AFFINITY,
      'a strategy without data is anchor-leaning');
    for (const id of HYPER_LEANING) assert.equal(prtsRoles.isHyperLeaningBand(h.m.gd, id), true, id);
    assert.equal(prtsRoles.isHyperLeaningBand(h.m.gd, 'band_justin'), false);
  } finally {
    h.m.dispose();
  }
});

test('PRTS team roles: a 4-PRTS team gets 2 hypers + 2 anchors, the highest-affinity strategies hyper', () => {
  const h = teamMatch();
  try {
    // a top-team lineup (tools/botbench-suites.mjs TOP_TEAM_LINEUPS): Muelsyse 77 and Suzuran 73 outrank Justin Jr. 50
    setBands(h, ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini']);
    assert.deepEqual(roles(h), ['anchor', 'hyper', 'hyper', 'anchor']);
    setBands(h, ['band_chiave', 'band_pepe', 'band_jesica', 'band_sciurus']);
    const r = roles(h);
    assert.equal(count(r, 'hyper'), 2);
    assert.equal(r[2], 'hyper', 'Jessica plays hyper');
  } finally {
    h.m.dispose();
  }
});

test('PRTS team roles: permuting which seat holds which strategy moves the roles with the strategies', () => {
  const h = teamMatch();
  try {
    const lineup = ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'];
    for (let k = 0; k < 4; k++) {
      const bands = lineup.map((_, i) => lineup[(i + k) % 4]);
      setBands(h, bands);
      const r = roles(h);
      bands.forEach((b, i) => {
        assert.equal(r[i], b === 'band_lisa' || b === 'band_mlyss' ? 'hyper' : 'anchor', `rotation ${k} seat ${i} ${b}`);
      });
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS team roles: every seat computes the same assignment, from public state only', () => {
  const h = teamMatch();
  try {
    setBands(h, ['band_duyaoy', 'band_cannot', 'band_chiave', 'band_jesica']);
    const ref = roles(h);
    assert.equal(count(ref, 'hyper'), 2);
    // each seat's own evaluation, in another order, with private state (funds, shop, hand) changed in between
    for (const seat of [3, 1, 0, 2]) {
      const p = h.m.order[seat];
      p.funds += 17;
      p.shop.level = 4;
      assert.equal(prtsRoleOf(h.m, p), ref[seat], `seat ${seat}`);
    }
    // the assignment map is the same whichever seat asks
    const team = prtsRoles.prtsTeamRoles(h.m, h.m.gd);
    h.m.order.forEach((p, i) => assert.equal(team.get(p), ref[i]));
  } finally {
    h.m.dispose();
  }
});

test('PRTS team roles: 3 PRTS + 1 human gets 2 PRTS hypers + 1 anchor whatever the human holds', () => {
  const h = teamMatch([0]);
  try {
    setBands(h, ['band_chiave', 'band_jesica', 'band_duyaoy', 'band_sciurus']);
    assert.deepEqual(roles(h), [null, 'hyper', 'hyper', 'anchor']);
    // the owner's mix for one human: 2 hypers + 1 anchor among the PRTS seats, the human plays what they want
    setBands(h, ['band_jesica', 'band_lisa', 'band_mlyss', 'band_sciurus']);
    assert.deepEqual(roles(h), [null, 'hyper', 'hyper', 'anchor']);
  } finally {
    h.m.dispose();
  }
});

test('PRTS team roles: other compositions aim at 2 hypers in all, a hyper-leaning human counting as one', () => {
  const two = teamMatch([0, 1]);
  try {
    setBands(two, ['band_chiave', 'band_pepe', 'band_lisa', 'band_mlyss']);
    assert.deepEqual(roles(two), [null, null, 'anchor', 'hyper'], 'one PRTS anchor at least');
    setBands(two, ['band_jesica', 'band_pepe', 'band_lisa', 'band_mlyss']);
    assert.deepEqual(roles(two), [null, null, 'anchor', 'hyper']);
    setBands(two, ['band_jesica', 'band_duyaoy', 'band_lisa', 'band_mlyss']);
    assert.deepEqual(roles(two), [null, null, 'anchor', 'anchor'], 'two hyper humans already make the 2');
    // equal affinity (Suzuran 73, Du Yaoye 73): the strategy whose alliance is a hyper focus (Yan) wins, not the seat
    setBands(two, ['band_chiave', 'band_pepe', 'band_lisa', 'band_duyaoy']);
    assert.deepEqual(roles(two), [null, null, 'anchor', 'hyper']);
    setBands(two, ['band_chiave', 'band_pepe', 'band_duyaoy', 'band_lisa']);
    assert.deepEqual(roles(two), [null, null, 'hyper', 'anchor']);
  } finally {
    two.m.dispose();
  }
  const lone = teamMatch([0, 1, 2]);
  try {
    setBands(lone, ['band_chiave', 'band_pepe', 'band_sciurus', 'band_lisa']);
    assert.deepEqual(roles(lone), [null, null, null, 'hyper'], 'no human hyper: the lone PRTS greeds');
    setBands(lone, ['band_jesica', 'band_pepe', 'band_sciurus', 'band_lisa']);
    assert.deepEqual(roles(lone), [null, null, null, 'anchor'], 'a human hyper: the lone PRTS anchors');
  } finally {
    lone.m.dispose();
  }
});

test('PRTS team roles: Touch stays support, a takeover re-evaluates, banned engines keep everyone anchor', () => {
  const h = teamMatch([0]);
  try {
    setBands(h, ['band_jesica', 'band_amedic', 'band_lisa', 'band_mlyss']);
    assert.deepEqual(roles(h), [null, 'support', 'hyper', 'hyper']);
    // the human hands the seat to the AI: four PRTS seats, Jessica 84 and Muelsyse 77 hyper, Suzuran anchors
    h.m.order[0].autoplay = true;
    assert.deepEqual(roles(h), ['hyper', 'support', 'anchor', 'hyper']);
    h.m.disabledBonds = ['investShip', 'visiShip'];
    assert.deepEqual(roles(h), ['anchor', 'support', 'anchor', 'anchor']);
  } finally {
    h.m.dispose();
  }
});

/** Runs pickPrtsBand for the AI seats in `order`, humans keeping the bands given. Returns the bands by seat. */
function draft(h, order, humanBands = {}) {
  setBands(h, h.m.order.map((p, i) => humanBands[i] ?? null));
  for (const seat of order) {
    const p = h.m.order[seat];
    const id = pickPrtsBand(h.m, p);
    p.bandId = id;
    if (h.m.draft?.picks) h.m.draft.picks[p.playerId] = id;
  }
  return h.m.order.map((p) => p.bandId);
}

test('PRTS strategy pick: a 4-PRTS draft ends with two hyper-leaning strategies, Suzuran first', () => {
  const h = teamMatch();
  try {
    for (const order of [[0, 1, 2, 3], [2, 0, 3, 1]]) {
      const bands = draft(h, order);
      assert.equal(bands.filter((b) => HYPER_LEANING.has(b)).length, 2, `order ${order}: ${bands}`);
      assert.equal(bands[order[0]], 'band_lisa', 'Suzuran is her first hyper pick');
      assert.ok(!bands.includes('band_amedic'), 'no forced Touch in a multi-PRTS team');
      const r = roles(h);
      bands.forEach((b, i) => assert.equal(r[i], HYPER_LEANING.has(b) ? 'hyper' : 'anchor', `seat ${i} ${b}`));
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS strategy pick: with humans she fills the hyper picks the mix still needs, anchors otherwise', () => {
  const one = teamMatch([0]);
  try {
    const bands = draft(one, [1, 2, 3], { 0: 'band_jesica' });
    assert.equal(bands.slice(1).filter((b) => HYPER_LEANING.has(b)).length, 2, `${bands}`);
  } finally {
    one.m.dispose();
  }
  const lone = teamMatch([0, 1, 2]);
  try {
    let bands = draft(lone, [3], { 0: 'band_chiave', 1: 'band_pepe', 2: 'band_sciurus' });
    assert.ok(HYPER_LEANING.has(bands[3]), `no human hyper: she picks a hyper strategy (${bands[3]})`);
    bands = draft(lone, [3], { 0: 'band_jesica', 1: 'band_mlyss', 2: 'band_bldsk' });
    assert.ok(!HYPER_LEANING.has(bands[3]), `human hypers: she picks an anchor strategy (${bands[3]})`);
  } finally {
    lone.m.dispose();
  }
});
