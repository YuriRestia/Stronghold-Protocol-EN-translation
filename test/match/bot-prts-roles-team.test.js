// PRTS team roles from the strategies the seats hold (playbook rows 7b-7d): the hyper / anchor mix of a team, her own
// strategy pick by role fit, and that every seat's view computes the same assignment. Also the owner's standing rule on a
// seat handed to the AI: PRTS never destroys the human's items.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as engine from '../../server/match/botPrtsEngine.js';
import { pickPrtsBand, prtsRoleOf } from '../../server/match/botPrtsMacro.js';
import * as humanItems from '../../server/match/botPrtsHumanItems.js';
import * as prtsRoles from '../../server/match/botPrtsRoles.js';
import { give, giveItem, legalTileFor, makeMatch } from './harness.js';

const HYPER_LEANING = new Set(['band_jesica', 'band_mlyss', 'band_lisa', 'band_duyaoy', 'band_cannot']);

/**
 * A co-op ABYSS match; `humans` lists the seats a human plays. Bans are cleared so every strategy is legal. `hypers` sets
 * the tuning switch: 2 (the forced mix the earlier tests were written for) unless given; 'auto' leaves it unset (the
 * default auto mode).
 */
function teamMatch(humans = [], { hypers = 2 } = {}) {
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
  if (hypers === 'auto') delete h.m.prtsHypers;
  else h.m.prtsHypers = hypers;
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

test('PRTS strategy pick: a 4-PRTS draft ends with two hyper-leaning strategies and Touch on the first anchor pick', () => {
  const h = teamMatch();
  try {
    for (const order of [[0, 1, 2, 3], [2, 0, 3, 1], [3, 2, 1, 0]]) {
      const bands = draft(h, order);
      assert.equal(bands.filter((b) => HYPER_LEANING.has(b)).length, 2, `order ${order}: ${bands}`);
      assert.equal(bands[order[0]], 'band_lisa', 'Suzuran is her first hyper pick');
      assert.equal(bands.filter((b) => b === 'band_amedic').length, 1, `exactly one Touch (order ${order}: ${bands})`);
      assert.equal(bands[order[2]], 'band_amedic', 'the first pick after the hyper slots takes Touch');
      const r = roles(h);
      bands.forEach((b, i) => {
        const want = b === 'band_amedic' ? 'support' : HYPER_LEANING.has(b) ? 'hyper' : 'anchor';
        assert.equal(r[i], want, `seat ${i} ${b}`);
      });
      assert.deepEqual([count(r, 'hyper'), count(r, 'anchor'), count(r, 'support')], [2, 1, 1]);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS strategy pick: Touch held by a human or not selectable means no second Touch', () => {
  const held = teamMatch([0]);
  try {
    const bands = draft(held, [1, 2, 3], { 0: 'band_amedic' });
    assert.equal(bands.filter((b) => b === 'band_amedic').length, 1, `${bands}`);
    assert.equal(bands.slice(1).filter((b) => HYPER_LEANING.has(b)).length, 2, `${bands}`);
  } finally {
    held.m.dispose();
  }
  const barred = teamMatch();
  try {
    const taken = barred.m.bandTaken.bind(barred.m);
    barred.m.bandTaken = (id, pid) => id === 'band_amedic' || taken(id, pid);
    const bands = draft(barred, [1, 3, 0, 2]);
    assert.ok(!bands.includes('band_amedic'), `${bands}`);
    assert.equal(bands.filter((b) => HYPER_LEANING.has(b)).length, 2, `${bands}`);
  } finally {
    barred.m.dispose();
  }
});

test('PRTS tuning switch: prtsHypers 1 gives the team one hyper, 2 two; absent or invalid plays auto', () => {
  assert.equal(prtsRoles.prtsHyperSlots({ prts: 4, humans: 0, hyperHumans: 0, target: 1 }), 1);
  assert.equal(prtsRoles.prtsHyperSlots({ prts: 3, humans: 1, hyperHumans: 0, target: 1 }), 1);
  assert.equal(prtsRoles.prtsHyperSlots({ prts: 4, humans: 0, hyperHumans: 0 }), 2);
  const h = teamMatch();
  try {
    const lineups = [
      ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'],
      ['band_duyaoy', 'band_cannot', 'band_chiave', 'band_jesica'],
      ['band_jesica', 'band_amedic', 'band_lisa', 'band_mlyss'],
    ];
    const byOption = (value) => {
      if (value === undefined) delete h.m.prtsHypers;
      else h.m.prtsHypers = value;
      const out = lineups.map((bands) => {
        setBands(h, bands);
        return roles(h);
      });
      out.push(draft(h, [2, 0, 3, 1]));
      return out;
    };
    const absent = byOption(undefined);
    assert.deepEqual(byOption(3), absent, 'an invalid value is ignored');
    assert.deepEqual(byOption(null), absent);
    assert.deepEqual(byOption('auto'), absent);
    const two = byOption(2);
    for (const r of two.slice(0, 3)) assert.equal(count(r, 'hyper'), 2, `${r}`);
    assert.equal(two[3].filter((b) => HYPER_LEANING.has(b)).length, 2, `${two[3]}`);
    assert.notDeepEqual(two, absent, 'auto is not the forced 2');
    const one = byOption(1);
    for (const r of one.slice(0, 3)) assert.equal(count(r, 'hyper'), 1, `${r}`);
    const bands = one[3];
    assert.equal(bands.filter((b) => HYPER_LEANING.has(b)).length, 1, `${bands}`);
    assert.equal(bands.filter((b) => b === 'band_amedic').length, 1, `${bands}`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS auto hypers: the carry line is the two-thirds majority and keeps the five hyper-leaning strategies', () => {
  assert.ok(Math.abs(prtsRoles.CARRY_SUITED_AFFINITY - 200 / 3) < 1e-9);
  const h = teamMatch([], { hypers: 'auto' });
  try {
    assert.equal(prtsRoles.prtsHyperMode(h.m), 'auto', 'absent = auto');
    for (const id of HYPER_LEANING) assert.equal(prtsRoles.isCarrySuited(h.m.gd, id), true, id);
    for (const id of ['band_justin', 'band_paganini', 'band_emperor', 'band_amedic', 'band_kirara']) {
      assert.equal(prtsRoles.isCarrySuited(h.m.gd, id), false, id);
    }
    assert.equal(prtsRoles.isCarrySuited(h.m.gd, 'band_cannot', 0.9), false, 'a dented Cannot falls below the line');
  } finally {
    h.m.dispose();
  }
});

test('PRTS auto hypers: her own 4-PRTS draft ends with one carry strategy, Touch on the first anchor pick, two anchors', () => {
  const h = teamMatch([], { hypers: 'auto' });
  try {
    for (const order of [[0, 1, 2, 3], [2, 0, 3, 1], [3, 2, 1, 0]]) {
      const bands = draft(h, order);
      assert.equal(bands.filter((b) => prtsRoles.isCarrySuited(h.m.gd, b)).length, 1, `order ${order}: ${bands}`);
      assert.equal(bands[order[0]], 'band_lisa', 'Suzuran is her one hyper pick');
      assert.equal(bands[order[1]], 'band_amedic', 'the first anchor pick takes Touch');
      assert.equal(bands.filter((b) => b === 'band_amedic').length, 1, `${bands}`);
      const r = roles(h);
      assert.equal(r[order[0]], 'hyper');
      assert.deepEqual([count(r, 'hyper'), count(r, 'anchor'), count(r, 'support')], [1, 2, 1], `${bands} ${r}`);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS auto hypers: a forced lineup plays as many hypers as it holds carry strategies, 1 to 2', () => {
  const h = teamMatch([], { hypers: 'auto' });
  try {
    // three carry strategies: the two best (Jessica 84, Muelsyse 77) carry, Suzuran 73 anchors (one anchor kept anyway)
    setBands(h, ['band_jesica', 'band_lisa', 'band_mlyss', 'band_chiave']);
    assert.deepEqual(roles(h), ['hyper', 'anchor', 'hyper', 'anchor']);
    // two carry strategies: both
    setBands(h, ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini']);
    assert.deepEqual(roles(h), ['anchor', 'hyper', 'hyper', 'anchor']);
    // one carry strategy: one hyper
    setBands(h, ['band_chiave', 'band_pepe', 'band_jesica', 'band_sciurus']);
    assert.deepEqual(roles(h), ['anchor', 'anchor', 'hyper', 'anchor']);
    // none carry-suited: the best ranked still plays hyper (Justin Jr. 50 over Paganini 40)
    setBands(h, ['band_paganini', 'band_chiave', 'band_justin', 'band_pepe']);
    assert.deepEqual(roles(h), ['anchor', 'anchor', 'hyper', 'anchor']);
    // every seat's view computes the same map
    const team = prtsRoles.prtsTeamRoles(h.m, h.m.gd);
    h.m.order.forEach((p, i) => assert.equal(team.get(p), roles(h)[i]));
  } finally {
    h.m.dispose();
  }
});

test('PRTS auto hypers: a ban that zeroes a carry strategy\'s worth takes it out of the count', () => {
  const h = teamMatch([], { hypers: 'auto' });
  try {
    setBands(h, ['band_duyaoy', 'band_chiave', 'band_jesica', 'band_pepe']);
    assert.deepEqual(roles(h), ['hyper', 'anchor', 'hyper', 'anchor'], 'unbanned: Du Yaoye and Jessica carry');
    // Du Yaoye's effect names Yan (botPrtsDraft.js prtsBandWorth: worth 0 with Yan banned)
    h.m.disabledBonds = ['yanShip'];
    assert.deepEqual(roles(h), ['anchor', 'anchor', 'hyper', 'anchor'], 'Yan banned: only Jessica carries');
  } finally {
    h.m.dispose();
  }
});

test('PRTS auto hypers: a human on a carry strategy counts toward the two, and she then drafts no hyper', () => {
  const h = teamMatch([0], { hypers: 'auto' });
  try {
    setBands(h, ['band_jesica', 'band_lisa', 'band_mlyss', 'band_chiave']);
    assert.deepEqual(roles(h), [null, 'anchor', 'hyper', 'anchor'], 'the human on Jessica + Muelsyse 77 make the two');
    setBands(h, ['band_chiave', 'band_lisa', 'band_mlyss', 'band_pepe']);
    assert.deepEqual(roles(h), [null, 'hyper', 'hyper', 'anchor'], 'a human off carry: both PRTS carry strategies carry');
    const bands = draft(h, [1, 2, 3], { 0: 'band_jesica' });
    assert.equal(bands.slice(1).filter((b) => prtsRoles.isCarrySuited(h.m.gd, b)).length, 0, `${bands}`);
    assert.equal(bands.filter((b) => b === 'band_amedic').length, 1, `${bands}`);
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

/**
 * Seat `seat` in PREP with one operator on the board wearing two pieces of equipment (Laser Emitter, Riot Shield) and
 * `extraId` in the hand, its other pieces cleared. Returns { ps, carrier, worn }.
 */
function fullCarrierSeat(h, seat, extraId) {
  const ps = h.m.order[seat];
  for (const k of [...ps.board.keys()]) ps.board.delete(k);
  ps.hand.fill(null);
  ps.temp.fill(null);
  const chessId = 'chess_char_3_01_a';
  const carrier = give(h.m, ps, chessId, 'board', legalTileFor(h.m, ps, chessId));
  const worn = ['chess_item_3_03_e_a', 'chess_item_4_05_e_a'].map((itemId) => {
    const it = giveItem(h.m, ps, itemId);
    assert.equal(ps.equip(it.uid, carrier.uid).ok, true, `equip ${itemId}`);
    return it.uid;
  });
  giveItem(h.m, ps, extraId);
  ps.funds = 0;
  return { ps, carrier, worn };
}

test('PRTS on a human seat handed to the AI never destroys the human\'s equipped items', () => {
  const seats = [0, 1, 2, 3].map((i) => ({
    seat: i,
    playerId: i ? `ai_${i}` : 'p_0',
    name: `S${i}`,
    isBot: i > 0,
    connected: true,
  }));
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 42, seats, botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(1);
    // the alliance coin (chess_item_1_03_e_a) is cracked on an operator at the start of her natural engine run
    // (botPrtsEngine.js crackCoinItems): on her own seat a full carrier loses its oldest piece, the game's replace rule
    const bot = fullCarrierSeat(h, 1, 'chess_item_1_03_e_a');
    engine.naturalInfiniteSteps(h.m, bot.ps, { maxActions: 1 }).next();
    assert.ok(!bot.carrier.items.some((x) => x.uid === bot.worn[0]), 'her own seat: the oldest piece was replaced');
    // the human's seat under AI control: both pieces stay worn, the coin stays in the hand
    const human = fullCarrierSeat(h, 0, 'chess_item_1_03_e_a');
    human.ps.autoplay = true;
    engine.naturalInfiniteSteps(h.m, human.ps, { maxActions: 1 }).next();
    assert.deepEqual(human.carrier.items.map((x) => x.uid), human.worn, 'the human\'s pieces are still worn');
    const coin = human.ps.hand.find((p) => p?.id === 'chess_item_1_03_e_a');
    assert.ok(coin, 'the coin waits in the hand');
    // the gate itself: a full carrier is refused on the AI-controlled human seat, allowed on a seat a human plays
    const piece = giveItem(h.m, human.ps, 'chess_item_4_06_e_a');
    assert.equal(humanItems.prtsEquip(h.m, human.ps, piece, human.carrier), false);
    assert.deepEqual(human.carrier.items.map((x) => x.uid), human.worn);
    human.ps.autoplay = false;
    assert.equal(humanItems.prtsEquip(h.m, human.ps, piece, human.carrier), true);
  } finally {
    h.m.dispose();
  }
});

test('Slice 5c: at R8+ a dead designated Hyper keeps occupying its slot instead of promoting an Anchor', () => {
  const h = teamMatch([], { hypers: 1 });
  try {
    setBands(h, ['band_jesica', 'band_justin', 'band_paganini', 'band_chiave']);
    h.m.round = 1;
    assert.deepEqual(roles(h), ['hyper', 'anchor', 'anchor', 'anchor']);

    // Kill the designated Hyper at R9: surviving Anchor stays 'anchor' and dead seat stays out of the returned map.
    h.m.order[0].alive = false;
    h.m.round = 9;
    const r9Map = prtsRoles.prtsTeamRoles(h.m, h.m.gd);
    assert.equal(r9Map.has(h.m.order[0]), false, 'dead seat omitted from returned roles map');
    assert.equal(r9Map.get(h.m.order[1]), 'anchor', 'surviving Anchor stays anchor at R9');
    assert.equal(r9Map.get(h.m.order[2]), 'anchor');
    assert.equal(r9Map.get(h.m.order[3]), 'anchor');

    // At R1 behavior is unchanged: the dead seat is excluded and the next-best alive seat becomes hyper.
    h.m.round = 1;
    const r1Map = prtsRoles.prtsTeamRoles(h.m, h.m.gd);
    assert.equal(r1Map.has(h.m.order[0]), false, 'dead seat omitted at R1');
    assert.equal(r1Map.get(h.m.order[1]), 'hyper', 'R1 promotes surviving best-ranked seat');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1-m v7: seat with live warm engine outranks cold higher-affinity bands and all seats agree', () => {
  const h = teamMatch([], { hypers: 2 });
  try {
    setBands(h, ['band_amedic', 'band_lisa', 'band_mlyss', 'band_justin']);
    h.m.round = 9;
    const s3 = h.m.order[3];
    s3.layers.visiShip = 121;
    s3.layers.investShip = 30;
    s3.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 121 };
    s3.bonds.investShip = { count: 3, active: true, tier: 1, layers: 30 };

    const refMap = prtsRoles.prtsTeamRoles(h.m, h.m.gd);
    assert.equal(refMap.get(s3), 'hyper', 'warm+active engine seat must be designated hyper despite lower band affinity');
    assert.equal(refMap.get(h.m.order[0]), 'support', 'Touch stays support');

    for (const seat of h.m.order) {
      assert.equal(prtsRoleOf(h.m, seat), refMap.get(seat), `seat ${seat.seat} agrees with public team role map`);
    }
  } finally {
    h.m.dispose();
  }
});
