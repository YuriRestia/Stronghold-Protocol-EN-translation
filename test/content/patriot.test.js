// test/content/patriot.test.js — 爱国者 (Patriot), the Fish Edition pilot enemy for SPA-CC (server/sim/content/enemies/leaders.js
// kitPatriot; data via tools/build-data.mjs FORK_ENEMY_KEYS): 强化 on every other enemy, 行军姿态 (buffs, 4 hits), the 60 s
// revive with its true-damage pulse, then 毁灭姿态 (rage buffs, stun / freeze / levitate immunity, the pulse, and the spear at
// the farthest unit on high ground).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const DEFS = { enemies: { enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e7, speed: 0 }) } };

function field({ walk = false } = {}) {
  const h = makeBattle({
    defs: DEFS, autoFinish: false, timeLimit: 400, seed: 3,
    units: [{ chessId: 'chess_char_3_01_a', row: 10, col: 2 }, { chessId: 'chess_char_3_08_a', row: 10, col: 6 }],
  });
  h.step(1);
  const p = h.spawn('enemy_1506_patrt', { pos: [10, 7], routeIndex: 0, mods: walk ? {} : { speedMul: 0 } });
  const d = h.spawn('enemy_dummy', { pos: [11, 9], routeIndex: 0, mods: { speedMul: 0 } });
  h.run(0.5);
  return { h, p, d };
}

test('the data and the kit are there: 爱国者 is a leader with his own kit', async () => {
  const { LEADER_KITS } = await import('../../server/sim/content/enemies/leaders.js');
  assert.ok(LEADER_KITS.enemy_1506_patrt);
});

test('行军姿态: his buffs, 强化 on the other enemies, and 4 hits per attack', () => {
  const { h, p, d } = field({ walk: true });
  assert.ok(p.buffs.some((b) => b.key === 'ab:patriotMarch'), '行军姿态');
  assert.ok(d.buffs.some((b) => b.key.startsWith('ab:patriotStrength')), '强化 on another enemy');
  assert.ok(!p.buffs.some((b) => b.key.startsWith('ab:patriotStrength')), 'not on himself');
  // a blocker that outlives the four hits (each hit would stop at its death)
  const mint = h.unit('chess_char_3_08_a');
  h.b.addBuff(mint, { key: 'test:wall', persist: true, mods: { hpFlat: 1e8, defFlat: 5000 } });
  mint.hp = mint.s.maxHp;
  const hits = [];
  h.b.on('hit', (c) => { if (c.source === p && c.target.side === 'ally') hits.push(c.dmg.tags?.includes('secondHit') ? 'extra' : 'attack'); });
  h.run(20);
  const attacks = hits.filter((x) => x === 'attack').length, extra = hits.filter((x) => x === 'extra').length;
  assert.ok(attacks >= 1, `attacked ${attacks}`);
  assert.equal(extra, attacks * 3, '3 more hits per attack');
});

test('KO: a 60 s revive with the true-damage pulse, then 毁灭姿态 with its immunities and the spear on high ground', () => {
  const { h, p } = field();
  h.b.dealDamage(null, p, { amount: p.hp + 1, type: 'true', sourceless: true });
  h.step(1);
  assert.ok(p.buffs.some((b) => b.key === 'ab:reborn'), 'reviving');
  assert.ok(p.alive);
  const pulses = [];
  h.b.on('hit', (c) => { if (c.source === p && c.dmg.tags?.includes('patriotPulse')) pulses.push(h.b.time); });
  h.run(30);
  assert.ok(pulses.length > 0, 'the pulse during the revive');
  assert.ok(Math.abs(p.hp / p.s.maxHp - 0.5) < 0.05, `the HP bar refills over the revive: ${(p.hp / p.s.maxHp).toFixed(2)} at 30 of 60 s`);
  h.run(32);
  assert.ok(!p.buffs.some((b) => b.key === 'ab:reborn'), 'stood up after 60 s');
  assert.ok(p.buffs.some((b) => b.key === 'ab:patriotRage'), '毁灭姿态');
  assert.ok(!p.buffs.some((b) => b.key === 'ab:patriotMarch'), '行军 buffs gone');
  assert.ok(p.mem.ab.immune.has('stun') && p.mem.ab.immune.has('frozen'));
  const spears = [];
  h.b.on('hit', (c) => { if (c.source === p && c.dmg.tags?.includes('patriotSpear')) spears.push(c.target); });
  h.run(45);
  const fx = h.eventsOf('fx').map((ev) => ev[1]);
  assert.ok(fx.includes('patriotSpearMark') && fx.includes('patriotSpear') && fx.includes('patriotSpearHit'), 'the wind-up mark, the throw and the impact are shown');
  assert.ok(spears.length >= 1, 'a spear');
  assert.ok(spears.every((t) => t.ground === false), 'at the unit on high ground');
});

// DESIGN §37.112: throwspear[Rage] is a RangedAttack on his Skill clip (fx/index.json; 3.433 s, data/assets.json), so it
// takes the attack's turn like §35.52's enemies: no strike while the clip plays, its cooldown counted from the clip's end
test('毁灭姿态: the spear throw takes the attack\'s turn with his Skill clip (DESIGN §37.112)', () => {
  const { h, p } = field();
  const spear = p.mem.ab.list.find((a) => a && a.id === 'spear');
  assert.equal(spear.atk, true, 'an attack-class skill');
  assert.equal(spear.clip, 3.433, 'his Skill clip');
  assert.equal(spear.own, true, 'its own selector (the farthest unit on high ground)');
  // the high-ground target and the blocker outlive the minute (a dead target leaves the throw nothing to aim at)
  for (const id of ['chess_char_3_01_a', 'chess_char_3_08_a']) {
    const u = h.unit(id);
    h.b.addBuff(u, { key: 'test:wall', persist: true, mods: { hpFlat: 1e8, defFlat: 5000 } });
    u.hp = u.s.maxHp;
  }
  h.b.dealDamage(null, p, { amount: p.hp + 1, type: 'true', sourceless: true });
  h.run(62);                                                     // the 60 s revive, then 毁灭姿态
  assert.ok(p.buffs.some((b) => b.key === 'ab:patriotRage'), '毁灭姿态');
  const casts = [], attacks = [];
  let n = spear.casts ?? 0, a = p.stats.attacks;
  for (let t = 0; t < 60 * 30 && p.alive; t++) {
    h.step();
    if ((spear.casts ?? 0) > n) { casts.push(h.b.time); n = spear.casts; }
    if (p.stats.attacks > a) { attacks.push(h.b.time); a = p.stats.attacks; }
  }
  assert.ok(casts.length >= 2, `throws: ${casts.length}`);
  assert.ok(attacks.length >= 1, `attacks between the throws: ${attacks.length}`);
  for (const c of casts) assert.ok(!attacks.some((x) => x > c + 1e-9 && x < c + 3.433 - 1e-9), `no strike inside the clip after the throw at ${c.toFixed(2)}`);
  for (let i = 1; i < casts.length; i++) assert.ok(casts[i] - casts[i - 1] >= spear.sk.cd + 3.433 - 1e-6, 'its cooldown counts from the clip\'s end');
  const ev = h.eventsOf('cast').filter((x) => x[1] === p.id);
  assert.ok(ev.length >= casts.length && ev.every((x) => x.length === 5 && x[4] === 3.433), 'each throw sends its clip with the cast');
});
