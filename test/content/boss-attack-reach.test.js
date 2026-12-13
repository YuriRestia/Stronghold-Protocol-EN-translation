// test/content/boss-attack-reach.test.js — the leaders' own target picks use the reach of their normal attack: the data
// range radius + the operator's 0.25 collider (ai.js enemyAttack, docs/SIM.md "Enemy attacks"). Until 2026-12-09 their
// kits listed operators within the bare radius, so one standing in that 0.25 ring could be shot but was never picked: the
// 铳 kept shooting a target whose DEF it had already eroded to 0 while a higher-DEF operator stood 2.1 tiles away.
// Every case below puts one operator in the ring (radius < distance ≤ radius + 0.25).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';

const E = JSON.parse(fs.readFileSync(new URL('../../data/enemies.json', import.meta.url), 'utf8'));
const NOATK = () => ({ trait: { noAttack: true } });
const WALL = (id, o) => chessRec({ id, profession: 'TANK', stats: { atk: 0, maxHp: 1e9, def: 0, res: 0, blockCnt: 0, ...o }, rangeGrid: [[0, 0]], skill: null });
const skill = (key, prefabKey) => E[key].skills.find((s) => s.prefabKey === prefabKey);

/** Walls `t_a`, `t_b`, … on the boss field, one per entry of `walls`: { row, col, stats }. */
function field(walls, hooks = []) {
  const ids = walls.map((_, i) => `t_${'abcd'[i]}`);
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 7, autoFinish: false, timeLimit: 900, kind: 'boss', hooks,
    sharedBoss: { hp: 1e9, maxHp: 1e9, damage(pid, a) { this.hp = Math.max(0, this.hp - a); } },
    defs: { chess: Object.fromEntries(ids.map((id, i) => [id, WALL(id, walls[i].stats)])) },
    kits: Object.fromEntries(ids.map((id) => [id, NOATK])), enemies: [],
    units: walls.map((w, i) => ({ chessId: ids[i], row: w.row, col: w.col })),
  });
  h.step();
  return h;
}

/** Spawn `key` standing exactly `dist` tiles right of the wall `id` (same row). */
function putAt(h, key, id, dist) {
  const w = h.unit(id);
  const e = h.spawn(key, { pos: [w.y, Math.round(w.x + dist)], routeIndex: 0, mods: { speedMul: 0 }, tag: 'boss' });
  e.x = w.x + dist; e.y = w.y;
  return e;
}
const taken = (h, id) => h.unit(id).stats.taken;

for (const key of ['enemy_9017_achunt', 'enemy_9017_achunt_2']) {
  test(`${key} 铳: the highest DEF within its attack's reach, the operator in the 0.25 ring included`, () => {
    const h = field([{ row: 10, col: 6, stats: { def: 500 } }, { row: 10, col: 7, stats: { def: 100 } }]);
    const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.14);
    // (the 隐秘核心 one shoots only after 【盲信之誓】: give both the same clean start)
    e.atkCd = 0;
    h.runUntil(() => taken(h, 't_a') > 0 || taken(h, 't_b') > 0, 120);
    assert.ok(taken(h, 't_a') > 0, 'the DEF 500 operator in the ring is shot');
    assert.equal(taken(h, 't_b'), 0, 'the DEF 100 one nearer is not');
  });

  test(`${key} 铳: an operator past the ring is still out of reach`, () => {
    const h = field([{ row: 10, col: 6, stats: { def: 500 } }, { row: 10, col: 7, stats: { def: 100 } }]);
    const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.3);
    e.atkCd = 0;
    h.runUntil(() => taken(h, 't_a') > 0 || taken(h, 't_b') > 0, 120);
    assert.equal(taken(h, 't_a'), 0);
    assert.ok(taken(h, 't_b') > 0);
  });
}

test('enemy_9013_acstmk 胄: its random attack picks the operator in the ring too, and 灭顶之灾 its ATK', () => {
  const key = 'enemy_9013_acstmk';
  const h = field([{ row: 10, col: 4, stats: { atk: 900 } }, { row: 10, col: 9, stats: { atk: 100 } }]);
  const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.2);
  h.runUntil(() => h.eventsOf('fx').some((f) => f[1] === 'shell'), skill(key, '1').initCooldown + 2 * e.s.interval);
  const shell = h.eventsOf('fx').find((f) => f[1] === 'shell');
  assert.ok(shell, '灭顶之灾 cast');
  const near = h.unit('t_b');
  assert.ok(Math.abs(shell[4].tx - near.x) > 1, `the shell goes to the highest ATK, in the ring (${JSON.stringify(shell[4])})`);
  h.runUntil(() => taken(h, 't_a') > 0 && taken(h, 't_b') > 0, 60);
  assert.ok(taken(h, 't_a') > 0 && taken(h, 't_b') > 0, 'the random attack reaches both');
});

for (const key of ['enemy_9014_acstma', 'enemy_9015_acstmb']) {
  test(`${key}: its attack hits every operator within its reach, the one in the ring included`, () => {
    const h = field([{ row: 10, col: 6 }, { row: 10, col: 7 }]);
    putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.15);
    const e = h.enemies().find((u) => u.defId === key);
    h.runUntil(() => e.stats.attacks >= 1, 10);
    h.run(0.5);                                                      // both of the one attack's shots land
    assert.equal(e.stats.attacks, 1);
    assert.ok(taken(h, 't_b') > 0, 'the near one');
    assert.ok(taken(h, 't_a') > 0, 'the one in the ring');
  });
}

test('enemy_9032_aclionk 阿利斯泰尔: 王权号令 and the sword strike an operator in the ring', () => {
  const key = 'enemy_9032_aclionk';
  const h = field([{ row: 10, col: 6 }]);
  const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.2);
  const decree = e.mem.ab.list.find((a) => a && a.atk && !a.sk);
  h.runUntil(() => (decree.casts ?? 0) > 0, skill(key, 'equip').spCost + 3 * e.s.interval);
  assert.ok((decree.casts ?? 0) > 0, 'the decree is cast at it');

  const h2 = field([{ row: 10, col: 6 }]);
  const e2 = putAt(h2, key, 't_a', E[key].stats.rangeRadius + 0.2);
  e2.profile.noAttack = true;
  h2.spawn('enemy_10028_vtswd', { pos: [3, 12], routeIndex: 0, mods: { speedMul: 0 }, tag: 'part' });
  h2.run(2.2);
  assert.equal(taken(h2, 't_a'), e2.s.atk * skill(key, 'store').bb.atk_scale, 'the sword strike lands');
});

test('enemy_1516_jakill 狱警: its 4th attack stuns the second operator, in the ring', () => {
  const key = 'enemy_1516_jakill';
  const h = field([{ row: 10, col: 6 }, { row: 10, col: 7 }], ['statusApplied']);
  const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.15);
  const iron = skill(key, 'ironsandstorm');
  h.runUntil(() => e.stats.attacks >= iron.spCost + 1, 60);
  const stunned = new Set(h.hooksOf('statusApplied').filter((c) => c.status === 'stun' && c.source === e).map((c) => c.target.id));
  assert.deepEqual([...stunned].sort(), [h.unit('t_a').id, h.unit('t_b').id].sort());
});

test('enemy_1513_dekght_2 凋零骑士: 爆炸箭 takes the operator in the ring as one of its three targets', () => {
  const key = 'enemy_1513_dekght_2';
  // two tiles from its neighbour: the other arrow's 周围四格 splash does not reach it
  const h = field([{ row: 10, col: 5 }, { row: 10, col: 7 }]);
  const e = putAt(h, key, 't_a', E[key].stats.rangeRadius + 0.15);
  const s = skill(key, 'TripleAttack');
  h.runUntil(() => h.eventsOf('fx').some((f) => f[1] === 'telegraph' && f[4].kind === 'blastArrow'), s.initCooldown + 2 * e.s.interval);
  const to = h.eventsOf('fx').filter((f) => f[1] === 'telegraph' && f[4].kind === 'blastArrow').map((f) => f[4].to).sort();
  assert.deepEqual(to, [h.unit('t_a').id, h.unit('t_b').id].sort());
});
