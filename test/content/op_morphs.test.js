// 莫菲丝 (char_4152_morphs) on the default data (CN 2.8.01 operator tables), fielded as a 自选 pick.
// (fork) Upstream's test/kits/morphs.test.js ran these on 第三期下半 data; same cases here, minus its last block (deploying
// an operator onto a 卡尔顿 through Battle.spawnOperator, the 第三期 bench switch: this fork has neither — no deploy of
// ours can land on a living summon's tile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { GHOST, MAX_STACKS } from '../../server/sim/content/kits/ops/op-morphs.js';
import { fxStateView } from '../../server/sim/snapshot.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';

const BACKUPS = JSON.parse(readFileSync(new URL('../../data/backups.json', import.meta.url), 'utf8'));
const CHAR = 'char_4152_morphs';
const MOD = 'uniequip_002_morphs';
const SLOT = { 5: 'chess_char_5_diy1_a', 6: 'chess_char_6_diy1_a' };

function approx(actual, expected, eps = 1, msg = '') {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < eps,
    `${msg} expected ${expected} got ${actual} (eps ${eps})`);
}

function field({ tier = 6, elite = true, mod = null, skill = 0, row = 10, col = 3, seed = 1 } = {}) {
  const h = makeBattle({
    seed, autoFinish: false, timeLimit: 80,
    flags: { dpPerSec: 0, dpMax: 99, startOpCooldown: 30 },
    hooks: ['damaged', 'death', 'attack'], captureNoisy: true,
    units: [{ uid: 1, diy: { slot: SLOT[tier], charId: CHAR, skillIndex: skill, uniEquipId: mod }, elite, row, col }],
  });
  h.step();
  return { h, u: h.unit(1) };
}

function foe(h, row, col, o = {}) {
  return h.spawn('enemy_reg_b2', {
    pos: [row, col],
    def: enemyRec({
      hp: o.hp ?? 80000, def: 0, res: o.res ?? 0, atk: o.atk ?? 100, speed: 0, mass: 0,
    }),
  });
}

function killAt(h, row, col) {
  const e = foe(h, row, col);
  h.b.kill(e, null);
  return e;
}

const ghosts = (u) => (u.mem.morphs?.ghosts ?? []).filter((g) => g.alive);
function quiet(h) {
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
}

test('莫菲丝 is an owned 6★ 自选 pick with a kit (CN 2.8.01 operator tables), her 卡尔顿 a 自选 summon', () => {
  assert.ok(BACKUPS.diy.ownedPool.includes(CHAR));
  assert.ok(KITTED_CHARS.includes(CHAR));
  assert.ok(BACKUPS.tokens[GHOST]);
});

test('莫菲丝 is fielded from a 自选 pick: kit, stats, bonds, three skills, 卡尔顿 stats', () => {
  const { h, u } = field({ skill: 0, mod: MOD });
  assert.equal(u.def.charId, CHAR);
  assert.equal(!!u.kit.generic, false);
  assert.equal(u.skill.id, 'skchr_morphs_1');
  assert.equal(u.skill.kind, 'charges');
  assert.equal(u.skill.maxCharges, 2);
  assert.deepEqual([u.base.maxHp, u.base.atk, u.base.def, u.base.res], [1586 + 180, 666 + 60, 130, 20]);
  assert.equal(u.profile.dmgType, 'arts');
  assert.equal(u.profile.attack, 'ranged');
  assert.equal(u.profile.canHitFly, true);
  // S1's 「可以攻击沉睡的敌人」 is its own damage (PRTS 备注), not her normal attacks (upstream round 109, its design §37.508)
  assert.ok(!u.profile.hitSleep);
  assert.deepEqual(u.def.bonds, ['victoriaShip']);
  assert.equal(u.def.profession, 'CASTER');
  const form = BACKUPS.units[CHAR].forms['2/60/7/3'];
  assert.deepEqual(Object.keys(u.kit.skills).sort(), form.skills.map((s) => s.skillId).sort());
  killAt(h, 10, 5);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  assert.equal(g.defId, GHOST);
  assert.deepEqual([g.base.maxHp, g.base.atk, g.base.def, g.base.res, g.s.blockCnt], [1697, 141, 207, 0, 1]);
  assert.equal(g.profile.dmgType, 'arts');
  assert.equal(g.profile.attack, 'melee');
  quiet(h);
});

test('击倒召唤卡尔顿直到上限，再堆一层阻挡；范围外不召唤；她离场召唤物退场', () => {
  const { h, u } = field({ skill: 1 });
  const tiles = [[10, 5], [10, 4], [9, 4], [11, 4]];
  for (const [r, c] of tiles) {
    killAt(h, r, c);
    h.run(0.2);
  }
  assert.equal(ghosts(u).length, 4);
  const first = ghosts(u).slice().sort((a, b) => a.deploySeq - b.deploySeq)[0];
  assert.equal(first.s.blockCnt, 1);
  killAt(h, 10, 6);
  h.run(0.2);
  assert.equal(ghosts(u).length, 4);
  assert.equal(first.mem.morphsStacks, 1);
  assert.equal(first.s.blockCnt, 2);
  const before = ghosts(u).length;
  killAt(h, 10, 8);
  h.run(0.2);
  assert.equal(ghosts(u).length, before);
  h.b.kill(u, null);
  assert.equal(ghosts(u).length, 0);
  quiet(h);
});

test('S1 打到范围内的敌人和卡尔顿，击倒层数加上下一次', () => {
  const { h, u } = field({ skill: 0 });
  killAt(h, 10, 5);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  const tank = foe(h, 10, 4, { res: 0 });
  // The enemy index is rebuilt at the start of the ally phase. A foe spawned after the last tick is not in it yet.
  h.b._buildEnemyIndex();
  const atk = u.s.atk;
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.charges, 2);
  const hp0 = tank.hp;
  assert.equal(u.skill.activate('test'), true);
  approx(hp0 - tank.hp, atk * 5, 1, 'S1 base');
  assert.equal(g.alive, false);
  assert.equal(u.mem.morphs.s1, 1);
  assert.equal(u.skill.charges, 1);
  const hp1 = tank.hp;
  assert.equal(u.skill.activate('test'), true);
  // tpl morphs_s_1[atk_scale]: base × (1 + extra × stacks) — 5 × 1.15, not 5 + 0.15 (the client, 2026-12-12)
  approx(hp1 - tank.hp, atk * 5 * 1.15, 1, 'S1 next cast');
  assert.equal(u.mem.morphs.s1, 0);
  assert.equal(u.skill.charges, 0);
  quiet(h);
});

test('S1 的技能伤害打得到沉睡的敌人，她的普通攻击打不到；卡尔顿的随机撞击伤害得到沉睡单位（PRTS 备注，round 109）', () => {
  const { h, u } = field({ skill: 0, mod: MOD });
  const sleeper = foe(h, 10, 4, { res: 0, hp: 200000 });
  h.b._buildEnemyIndex();
  h.b.applyStatus(sleeper, 'sleep', { duration: 60, source: null });
  assert.ok(sleeper.findBuff('sleep'));
  const hp0 = sleeper.hp;
  h.run(2);
  assert.equal(sleeper.hp, hp0, 'a sleeper is no target of her normal attacks');
  assert.equal(u.stats.attacks, 0);
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.ok(sleeper.hp < hp0, 'S1 hits the sleeper');
  // a 卡尔顿 knocked out beside the sleeper: its random crash (随机撞击) hurts the sleeper too
  killAt(h, 11, 4);
  h.run(0.12);
  const g = ghosts(u).find((x) => x.tileR === 11 && x.tileC === 4);
  assert.ok(g);
  const hp1 = sleeper.hp;
  h.b.kill(g, null);
  h.run(0.25);
  const crash = h.hooks.damaged.filter((c) => c.target === sleeper && c.dmg?.tags?.includes('morphs:crash'));
  assert.ok(crash.length >= 1 && sleeper.hp < hp1, 'the crash damages the sleeper');
  // (fork) display: the crash names her, the falling 卡尔顿 and its enemy (the client's projectile_chr_morphs_ghost_dead)
  const shots = h.eventsOf('fx').filter((e) => e[1] === 'ghostCrash').map((e) => e[e.length - 1]);
  assert.ok(shots.some((x) => x.id === u.id && x.from === g.id && x.targets.length === 1 && x.targets[0] === sleeper.id),
    `a ghostCrash fx from the 卡尔顿 at the sleeper (${JSON.stringify(shots)})`);
  quiet(h);
});

test('S2 沉睡变为噩梦，优先打噩梦，醒来溅射，进入时多一个卡尔顿', () => {
  const { h, u } = field({ skill: 1 });
  const bb = BACKUPS.units[CHAR].forms['2/60/7/3'].skills.find((s) => s.skillId === 'skchr_morphs_2').bb;
  assert.equal(bb['attack@sleep_prob'], 0.2);
  assert.equal(bb['attack@sleep'], 3.5);
  killAt(h, 9, 3);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  approx(u.s.atk, u.base.atk * (1 + bb.atk), 1, 'S2 atk');
  approx(u.s.aspd, u.base.aspd + bb.attack_speed, 1, 'S2 aspd');
  const orig = h.b.rng.chance;
  h.b.rng.chance = (p) => (p >= 0.2 ? true : orig(p));
  const sleeper = foe(h, 10, 6, { res: 0 });
  const near = foe(h, 10, 4, { res: 0 });
  const neighbor = foe(h, 10, 7, { res: 0 });
  h.b.dealDamage(g, sleeper, { amount: 40, type: 'arts' });
  assert.ok(sleeper.findBuff('sleep'));
  assert.ok(sleeper.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')));
  h.b._buildEnemyIndex();
  u.atkCd = 99;
  const nAtk = h.hooks.attack.length;
  assert.equal(h.b.forceAttack(u), true);
  const volley = h.hooks.attack.slice(nAtk).find((c) => c.attacker === u);
  assert.equal(volley.targets[0], sleeper);
  assert.ok(volley.targets.includes(near));
  assert.equal(volley.targets.includes(neighbor), false);
  const n0 = h.hooks.damaged.length;
  h.run(0.4);
  const hers = h.hooks.damaged.slice(n0).filter((c) => c.source === u && c.target && c.target.side === 'enemy');
  assert.ok(hers.some((c) => c.target === near));
  assert.equal(hers.some((c) => c.target === neighbor), false);
  h.b.applyStatus(u, 'stun', { duration: 30, source: u });
  h.run(0.12);
  assert.ok(ghosts(u).some((x) => x.tileR === 10 && x.tileC === 6));
  const mark = h.hooks.damaged.length;
  h.run(4);
  const wake = h.hooks.damaged.slice(mark).filter((c) => c.target === neighbor && c.dmg?.tags?.includes('morphs:wake'));
  assert.ok(wake.length >= 1);
  approx(wake[0].amount, u.s.atk * bb['attack@wake_atk_scale'], 1, 'wake splash');
  quiet(h);
});

test('S3 开场召唤不超过提高后的上限，溅射，伤害转移，模组倍率与穿透', () => {
  const { h, u } = field({ skill: 2, mod: MOD });
  assert.ok(!u.profile.hitSleep, 'S3 attacks sleeping enemies only during the skill');
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.equal(u.profile.hitSleep, true);
  // tpl morphs_s_3[spawn]: the four opening summons go through the 0.1 s queue
  assert.equal(ghosts(u).length, 0);
  h.run(0.45);
  assert.equal(ghosts(u).length, 4);
  assert.equal(u.skill.active, true);
  const list = ghosts(u);
  const low = list[0];
  const high = list[1];
  low.hp = 1000;
  high.hp = high.s.maxHp;
  const foeSrc = foe(h, 9, 5, { atk: 1000, res: 0 });
  const hp0 = u.hp;
  h.b.dealDamage(foeSrc, u, { amount: 1000, type: 'arts' });
  approx(hp0 - u.hp, 80, 1, 'she keeps 10%');
  approx(1000 - low.hp, 720, 1, 'lowest 卡尔顿 takes 90%');
  assert.equal(high.hp, high.s.maxHp);
  const main = foe(h, 10, 6, { res: 0 });
  const neighbor = foe(h, 10, 7, { res: 0 });
  u.atkCd = 99;
  const n0 = h.hooks.damaged.length;
  assert.equal(h.b.forceAttack(u, [main]), true);
  h.run(0.4);
  const splash = h.hooks.damaged.slice(n0).filter((c) => c.target === neighbor && c.dmg?.tags?.includes('morphs:s3splash'));
  assert.ok(splash.length >= 1);
  approx(splash[0].amount, u.s.atk * 1.05, 1, 'S3 splash');
  quiet(h);

  const modBattle = field({ skill: 2, mod: MOD, row: 10, col: 3, seed: 2 });
  const mu = modBattle.u;
  assert.equal(mu.base.atk, 726);
  killAt(modBattle.h, 10, 4);
  modBattle.h.run(0.12);
  const summoned = ghosts(mu)[0];
  assert.ok(summoned);
  assert.deepEqual([summoned.tileR, summoned.tileC], [10, 4]);
  const victim = foe(modBattle.h, 10, 6, { res: 10, hp: 200000 });
  modBattle.h.b.dealDamage(summoned, victim, { amount: 10, type: 'arts' });
  assert.equal(victim.mem.morphsPen[mu.id], 1);
  victim.blockedBy = summoned;
  const before = victim.hp;
  modBattle.h.b.dealDamage(mu, victim, { amount: mu.s.atk, type: 'arts' });
  const penRes = Math.max(0, 10 - 1.2);
  const expected = mu.s.atk * 1.15 * (1 - penRes / 100);
  approx(before - victim.hp, expected, 1, 'trait ×1.15 and one pen stack');
  const beside = foe(modBattle.h, 11, 4, { res: 0, hp: 200000 });
  // MorphsGhostDeadSelector: one random enemy within range x-1 (2 steps) of the 卡尔顿's tile. `victim` (2 steps) is
  // hidden so `beside` (1 step) is the only one left; `far` (3 steps) is outside the range
  const far = foe(modBattle.h, 10, 7, { res: 0, hp: 200000 });
  modBattle.h.b.addBuff(victim, { key: 'test:untargetable', flags: { untargetable: true } });
  modBattle.h.step();          // the tile index (enemiesInKeys) sees the new enemies from the next tick
  modBattle.h.b.kill(summoned, null);
  modBattle.h.run(0.25);
  const crashes = modBattle.h.hooks.damaged.filter((c) => c.dmg?.tags?.includes('morphs:crash'));
  assert.ok(crashes.every((c) => c.target !== far), 'no crash outside x-1');
  const crashHits = crashes.filter((c) => c.target === beside);
  assert.ok(crashHits.length >= 1);
  approx(crashHits[0].amount, mu.s.atk * 0.19, 1, 'module crash');
  quiet(modBattle.h);
});

// The CN client's rules (buff_template_holder morphs_*, charpack char_4152_morphs; 2026-12-12)
test('a stack heals the 卡尔顿 to full and adds a hit per attack; a lethal hit on a stacked one takes a stack instead', () => {
  const { h, u } = field({ skill: 1 });
  for (const [r, c] of [[10, 5], [10, 4], [9, 4], [11, 4]]) { killAt(h, r, c); h.run(0.2); }
  const first = ghosts(u).slice().sort((a, b) => a.deploySeq - b.deploySeq)[0];
  first.hp = 100;
  killAt(h, 10, 6); h.run(0.2);   // at the cap: UpgradeToken
  assert.equal(first.mem.morphsStacks, 1);
  assert.equal(first.hp, first.s.maxHp, 'tpl morphs_t_1[upgrade]: HealViaMaxHpRatio hp_ratio 1');
  // (fork) display: the client's buff with the stack count rides on b.snap fxs (its body effect swaps by it)
  assert.deepEqual(fxStateView(first), [['morphs_t_1[upgrade]', null, 1]]);
  // combo: one attack = the normal hit + one more per stack
  const target = foe(h, 10, 5, { hp: 1e7, res: 0 });
  const n0 = h.hooks.damaged.filter((c) => c.source === first && c.target === target).length;
  first.atkCd = 99;
  assert.equal(h.b.forceAttack(first, [target]), true);
  h.run(0.1);
  const hits = h.hooks.damaged.filter((c) => c.source === first && c.target === target).length - n0;
  assert.equal(hits, 2, 'tpl morphs_ghost_t_1[combo]');
  // guard: lethal damage → no knock-out, one stack less, full HP again
  h.b.dealDamage(target, first, { amount: 1e9, type: 'true' });
  assert.ok(first.alive);
  assert.equal(first.mem.morphsStacks, 0);
  assert.equal(first.hp, first.s.maxHp);
  assert.equal(fxStateView(first), null, 'no stack left: no row');
  quiet(h);
});

test('a 卡尔顿 rebirth at the cap becomes a stack; only this 莫菲丝 herself is "her" kill', () => {
  const { h, u } = field({ skill: 1 });
  for (const [r, c] of [[10, 5], [10, 4], [9, 4], [11, 4]]) { killAt(h, r, c); h.run(0.2); }
  assert.equal(ghosts(u).length, 4);
  const orig = h.b.rng.chance;
  h.b.rng.chance = () => false;   // spawn_prob 68 % misses; spawn_prob_morphs 1 needs no roll
  const g = ghosts(u)[0];
  h.b.kill(g, u);                  // her own kill: rebirth on its tile, below the cap again (3 + 1)
  h.run(0.2);
  assert.equal(ghosts(u).length, 4, 'reborn');
  const g2 = ghosts(u)[0];
  h.b.kill(g2, null);              // nobody's kill: spawn_prob, which misses here
  h.run(0.2);
  assert.equal(ghosts(u).length, 3, 'no rebirth');
  h.b.rng.chance = orig;
  quiet(h);
});

// NecromancerUpgradeTokenSelector (MORPHS; GameAssembly OnPostFilter): shuffled, then the fewest stacks, then the queued
// tile — on it, one step from it, anywhere else
test('at the cap a stack goes to the 卡尔顿 with the fewest stacks, the one next to the knock-out first', () => {
  const { h, u } = field({ skill: 1 });
  for (const [r, c] of [[10, 5], [10, 4], [9, 4], [11, 4]]) { killAt(h, r, c); h.run(0.2); }
  assert.equal(ghosts(u).length, 4);
  const stacks = (r, c) => ghosts(u).find((g) => g.tileR === r && g.tileC === c).mem.morphsStacks ?? 0;
  const all = () => [[10, 5], [10, 4], [9, 4], [11, 4]].map(([r, c]) => stacks(r, c));
  killAt(h, 10, 6);            // one step from (10, 5) only
  h.run(0.2);
  assert.deepEqual(all(), [1, 0, 0, 0]);
  killAt(h, 10, 6);            // (10, 5) has more stacks now: one of the other three
  h.run(0.2);
  assert.equal(stacks(10, 5), 1);
  assert.equal(all().reduce((a, b) => a + b, 0), 2);
  const free = stacks(11, 4) === 0;
  killAt(h, 11, 5);            // one step from (11, 4) and (10, 5)
  h.run(0.2);
  assert.ok(all().every((n) => n <= 1), 'fewest stacks first');
  if (free) assert.equal(stacks(11, 4), 1, 'next to the knock-out first');
  quiet(h);
});

// morphs_t_1[upgrade]: overrideType STACK, maxStackCnt 1 (CN charpack); BuffContainer.NewBuff runs Buff.OnStart (the heal)
// before the override group merges the new buff — so a 卡尔顿 never holds two stacks, and its body never shows _03
test('a 卡尔顿 holds one stack at most; an upgrade on a full one still heals it', () => {
  const { h, u } = field({ skill: 1 });
  for (const [r, c] of [[10, 5], [10, 4], [9, 4], [11, 4]]) { killAt(h, r, c); h.run(0.2); }
  for (let i = 0; i < 4; i++) { killAt(h, 10, 6); h.run(0.2); }   // every 卡尔顿 has its stack
  assert.ok(ghosts(u).every((g) => g.mem.morphsStacks === MAX_STACKS), 'one stack each');
  for (const g of ghosts(u)) g.hp = 100;
  killAt(h, 10, 6); h.run(0.2);                                      // one more upgrade
  assert.ok(ghosts(u).every((g) => g.mem.morphsStacks === 1), 'still one stack each');
  assert.equal(ghosts(u).filter((g) => g.hp === g.s.maxHp).length, 1, 'the upgraded one is healed to full');
  assert.ok(ghosts(u).every((g) => g.s.blockCnt <= 2), 'block count stays at base + one stack');
  for (const g of ghosts(u)) assert.deepEqual(fxStateView(g), [['morphs_t_1[upgrade]', null, 1]]);
  quiet(h);
});
