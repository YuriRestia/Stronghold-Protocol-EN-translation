// (fork) tools/scenario.mjs: scenario tests for the bot bench (fish-edition/TODO.md, Fish 2026-11-12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScenario, applyScenario } from '../tools/scenario.mjs';
import { makeMatch } from './match/harness.js';

test('parseScenario refuses mistakes instead of running a plain bench', () => {
  assert.throws(() => parseScenario({ gifts: [] }));
  assert.throws(() => parseScenario({ gifts: [{ round: 7 }] }), /exactly one/);
  assert.throws(() => parseScenario({ gifts: [{ round: 0, chess: 'x' }] }), /bad round/);
  assert.throws(() => parseScenario({ gifts: [{ round: 3, funds: -1 }] }), /bad funds/);
  const s = parseScenario({ id: 'mu', gifts: [{ round: 7, chess: 'chess_char_6_11_a' }, { round: 3, funds: 5, seats: [0] }] });
  assert.equal(s.gifts.length, 2);
  assert.deepEqual(s.gifts[1].seats, [0]);
});

test('applyScenario gives Muelsyse at round 7 through the gain path: her on-gain Isomorph arrives too', () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 5,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  try {
    assert.throws(() => parseScenario({ gifts: [{ round: 7, chess: 'chess_char_nope' }] }, h.m.gd), /unknown operator/);
    const log = applyScenario(h.m, parseScenario({ gifts: [{ round: 7, chess: 'chess_char_6_11_a' }, { round: 7, funds: 9 }] }));
    h.start();
    h.toPrep(6);
    const ps = h.m.order[0];
    assert.equal(log.length, 0, 'nothing before round 7');
    h.toPrep(7);
    assert.deepEqual(log.map((x) => [x.round, x.kind, x.ok]), [[7, 'chess', true], [7, 'funds', true]]);
    assert.ok(ps.allChess().some((q) => h.m.gd.baseIdOf(q.id) === 'chess_char_6_11_a'), 'Muelsyse owned');
    const items = [...ps.hand, ...ps.temp].filter((q) => q && q.kind === 'item').map((q) => q.id);
    assert.ok(items.includes('chess_item_6_09_e_a'), `her on-gain Isomorph: ${items}`);
  } finally { h.m.dispose(); }
});

test('a scenario fills the bots\' custom operator slots and gifts the piece (promoted: the module works there)', () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 5,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  try {
    const sc = parseScenario({ id: 'typhon-w', diy: [{ tier: 6, index: 0, charId: 'char_2012_typhon', skillIndex: 2, uniEquipId: 'uniequip_fishw_typhon' }],
      gifts: [{ round: 6, diy: 0, elite: true }] });
    assert.throws(() => parseScenario({ gifts: [{ round: 6, diy: 0 }] }), /diy list/, 'a gift names an entry of the diy list');
    assert.throws(() => parseScenario({ diy: [{ tier: 4, charId: 'x' }], gifts: [{ round: 6, funds: 1 }] }), /tier 5 or 6/);
    const log = applyScenario(h.m, sc);
    h.start();
    h.toPrep(6);
    const ps = h.m.order[0];
    assert.deepEqual(log.map((x) => [x.round, x.kind, x.ok]), [[6, 'diy', true]]);
    const owned = ps.allChess().map((q) => q.id);
    assert.ok(owned.some((id) => ps.gd.chess(id)?.diyFor), `a custom operator is owned: ${owned}`);
    const rec = ps.gd.chess(owned.find((id) => ps.gd.chess(id)?.diyFor));
    assert.equal(rec.charId, 'char_2012_typhon');
    assert.ok(JSON.stringify(rec).includes('uniequip_fishw_typhon'), 'with the W module');
  } finally { h.m.dispose(); }
});

test('a scenario can jump to a later round and give shop levels, layers and funds beyond 200 there', () => {
  assert.throws(() => parseScenario({ jump: { round: 1 }, gifts: [{ round: 2, funds: 5 }] }), /bad jump/);
  assert.throws(() => parseScenario({ gifts: [{ round: 3, level: 1 }] }), /bad shop level/);
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 5,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  try {
    const bond = Object.keys(h.m.gd._bonds).find((id) => !h.m.gd.modeInactiveBonds.has(id));
    assert.throws(() => parseScenario({ gifts: [{ round: 5, layers: 'bond_nope', count: 3 }] }, h.m.gd), /unknown Alliance/);
    const started = [];
    const sr = h.m.startRound.bind(h.m);
    h.m.startRound = (r, a) => { started.push(r); return sr(r, a); };
    const log = applyScenario(h.m, parseScenario({ jump: { round: 5 }, gifts: [{ round: 5, level: 4 }, { round: 5, layers: bond, count: 3 }, { round: 5, funds: 500 }] }, h.m.gd));
    h.start();
    h.toPrep(5);
    const ps = h.m.order[0];
    assert.equal(h.m.round, 5);
    assert.equal(started[0], 5, `the first round started: ${started}`);
    assert.deepEqual(log.map((x) => [x.kind, x.ok]), [['level', true], ['layers', true], ['funds', true]]);
    assert.ok(ps.shop.level >= 4, `shop level ${ps.shop.level}`);
    assert.equal(ps.layers[bond], 3);
    assert.ok(ps.funds >= 500);
  } finally { h.m.dispose(); }
});

test('a board gift puts the operators on their tiles and equips their items; bad entries are refused', () => {
  const mk = () => makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 1, seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  const probe = mk(); probe.start(); probe.toPrep(13);
  const tiles = [...probe.m.order[0].deployMap().keys()].slice(0, 2).map((k) => k.split(',').map(Number));
  probe.m.dispose();
  const h = mk();
  try {
    const board = [{ chess: 'chess_char_2_02_a', row: tiles[0][0], col: tiles[0][1], items: ['chess_item_1_01_e_a'] }, { chess: 'chess_char_1_11_a', row: tiles[1][0], col: tiles[1][1] }];
    const log = applyScenario(h.m, parseScenario({ jump: { round: 13 }, gifts: [{ round: 13, board }] }, h.m.gd));
    h.start(); h.toPrep(13);
    const ps = h.m.order[0];
    assert.equal(log[0].ok, true);
    assert.equal(ps.board.size, 2);
    assert.equal([...ps.board.values()].find((q) => q.id === 'chess_char_2_02_a').items.length, 1);
    assert.throws(() => parseScenario({ gifts: [{ round: 13, board: [{ chess: 'nope', row: 9, col: 3 }] }] }, h.m.gd), /unknown operator/);
    assert.throws(() => parseScenario({ gifts: [{ round: 13, board: [{ chess: 'chess_char_2_02_a', row: 9, col: 3, dir: 'DIAGONAL' }] }] }, h.m.gd), /bad dir/);
    assert.throws(() => parseScenario({ gifts: [{ round: 13, board: [] }] }), /1 to 30/);
  } finally { h.m.dispose(); }
});

test('board gift reports ok: false on illegal tile/equip, layers "*" succeeds even with existing stacks, and hold keeps bot prep off the board', () => {
  const mk = () => makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 1, seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  const probe = mk(); probe.start(); probe.toPrep(13);
  const validTile = [...probe.m.order[0].deployMap().keys()][0].split(',').map(Number);
  probe.m.dispose();

  const h1 = mk();
  try {
    const log = applyScenario(h1.m, parseScenario({ jump: { round: 13 }, gifts: [{ round: 13, board: [{ chess: 'chess_char_2_02_a', row: 99, col: 99 }] }] }, h1.m.gd));
    h1.start(); h1.toPrep(13);
    assert.equal(log[0].ok, false, 'illegal tile must report ok: false');
  } finally { h1.m.dispose(); }

  const h2 = mk();
  try {
    const bond = Object.keys(h2.m.gd._bonds).find((id) => !h2.m.gd.modeInactiveBonds.has(id) && !(h2.m.disabledBonds ?? []).includes(id));
    const log = applyScenario(h2.m, parseScenario({
      jump: { round: 13 },
      gifts: [
        { round: 13, layers: bond, count: 5 },
        { round: 13, layers: '*', count: 999 },
        { round: 13, board: [{ chess: 'chess_char_2_02_a', row: validTile[0], col: validTile[1], dir: 'LEFT' }], hold: true },
      ],
    }, h2.m.gd));
    h2.start(); h2.toPrep(13);
    const ps = h2.m.order[0];
    // Run the bot's prep on round 13: with hold: true it must leave the gifted tile and facing untouched.
    const gen = h2.m.botFor(ps).prepBegin(h2.m, ps, { delegate: false, pooled: false });
    let r = gen.next(); while (!r.done) r = gen.next();
    assert.equal(log[1].ok, true, 'layers "*" capping a bond that already had stacks must report ok: true');
    assert.equal(ps.board.size, 1, 'hold: true prevents the bot from adding extra operators');
    const placed = ps.board.get(`${validTile[0]},${validTile[1]}`);
    assert.equal(placed?.id, 'chess_char_2_02_a');
    assert.equal(placed?.dir, 'LEFT');
  } finally { h2.m.dispose(); }
});

test('a scenario pins the stage and the boss', () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', fake: true, seed: 1, seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }] });
  try {
    const stage = Object.keys(h.m.gd.raw.stages).find((s) => s !== h.m.stageId), boss = Object.keys(h.m.gd.raw.bosses).find((b) => b !== h.m.bossId);
    applyScenario(h.m, parseScenario({ stage, boss, gifts: [{ round: 3, funds: 5 }] }, h.m.gd));
    assert.equal(h.m.stageId, stage);
    assert.equal(h.m.stage.id, stage);
    assert.equal(h.m.bossId, boss);
    assert.throws(() => parseScenario({ stage: 'nope', gifts: [{ round: 3, funds: 5 }] }, h.m.gd), /unknown stage/);
  } finally { h.m.dispose(); }
});
