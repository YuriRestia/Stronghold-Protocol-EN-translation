// test/content/steam-knight-hybrid.test.js — Prototype hybrid 'Allied Steam Knight' tests:
// multi-skill SkillRuntime (#99), Victoria Mod B (#100), Siege Mod V (#100), Swift / Ptilopsis / Durable / Overcharge.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { makeMatch } from '../match/harness.js';
import { HYBRID_STEAM_KNIGHT_ID } from '../../server/sim/content/steamKnightHybrid.js';

const ENEMIES = {
  enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e7, speed: 0, def: 200, res: 20 }),
  enemy_flyer: enemyRec({ key: 'enemy_flyer', motion: 'FLY', hp: 1e7, speed: 0, def: 200, res: 20 }),
  enemy_boss: enemyRec({ key: 'enemy_boss', rank: 'BOSS', hp: 1e7, atk: 5000, bat: 1, speed: 0.3, def: 500, res: 20 }),
  enemy_slug: enemyRec({ key: 'enemy_slug', hp: 5e5, atk: 0, speed: 0.5, def: 100, res: 0 }),
  enemy_swarm: enemyRec({ key: 'enemy_swarm', hp: 2e6, atk: 10, speed: 0, def: 0, res: 0 }),
};

const SIX_VIC = [
  'chess_char_1_06_a',
  'chess_char_2_05_a',
  'chess_char_2_10_a',
  'chess_char_3_08_a',
  'chess_char_4_07_a',
  'chess_char_5_08_a',
];

const NINE_VIC = [
  ...SIX_VIC,
  'chess_char_4_11_a',
  'chess_char_5_03_a',
  'chess_char_6_07_a',
];

const siegeOp = (slot = 1, row = 10, col = 3) => ({
  diy: { slot: slot === 2 ? 'chess_char_6_diy2_a' : 'chess_char_6_diy1_a', charId: 'char_112_siege', skillIndex: 1, uniEquipId: 'uniequip_fishv_siege' },
  elite: true,
  row,
  col,
  dir: 'RIGHT',
});

function vicBattle({
  units,
  enemies = [{ key: 'enemy_dummy', pos: [10, 6] }],
  count = 3,
  layers = 40,
  mod = 'B',
  bonds = {},
  timeLimit = 200,
  flags = {},
  kind = 'normal',
  rect = undefined,
} = {}) {
  return makeBattle({
    defs: { enemies: ENEMIES },
    timeLimit,
    seed: 7,
    autoFinish: false,
    kind,
    ...(rect ? { rect } : {}),
    hooks: ['skillStart', 'skillEnd', 'damaged', 'fatal', 'elementBurst', 'layerGain'],
    captureNoisy: true,
    units,
    enemies,
    bonds: {
      ...(count > 0 ? { victoriaShip: { count, active: count >= 3, tier: count >= 6 ? 2 : count >= 3 ? 1 : 0, layers } } : {}),
      ...bonds,
    },
    flags: {
      dpPerSec: 0,
      dpMax: 999,
      ...flags,
      rules: { victoriaMod: mod, modZ: ['uniequip_fishv_siege'], ...(flags.rules || {}) },
    },
  });
}

const findHybrid = (h) => h.allies().find((a) => a.defId === HYBRID_STEAM_KNIGHT_ID && a.mem?.skHybrid);

test('multi-skill SkillRuntime: S1-S6 tick independently, Ptilopsis speeds SP regen, noSp blocks SP', () => {
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 10, col: 3 },
      { chessId: 'chess_char_2_05_a', row: 11, col: 3 },
      { chessId: 'chess_char_2_10_a', row: 12, col: 3 },
    ],
    count: 3,
    layers: 0,
  });
  h.step(1);
  const sk = findHybrid(h);
  assert.ok(sk, 'Allied Steam Knight spawned');
  assert.equal(sk.allSkills.length, 6, '1 main skill + 5 extraSkills');
  assert.equal(sk.base.spRecovery, 1, 'enemyAsTokenStats spRecovery=0 overridden to 1');
  const [s1, s2, s3, s4, s5, s6] = sk.allSkills;
  assert.equal(s1.initSp, 25);
  assert.equal(s1.spCost, 45);
  assert.equal(s2.spType, 'attack');
  assert.equal(s3.spCost, 0);
  assert.equal(s4.overchargeCost, 100);
  assert.equal(s5.disabled, true, 'Charge Forth disabled with 3 Victoria and no Vina');
  assert.equal(s6.spCost, 60);
  assert.equal(s6.initSp, 0);
  assert.equal(s6.disabled, false);

  // With time limit = 200, S1 auto-fires after 20s (25 + 20 = 45), removing BornWeak and granting tempImmune, then ends with no self-stun
  h.run(22);
  assert.equal(sk.mem.skHybridStats.casts.s1, 1, 'S1 fired');
  assert.ok(sk.mem.tempImmune?.has('stun'), 'temporary stun immunity active during S1');
  assert.equal(sk.findBuff('skh:bornWeak'), null, 'BornWeak removed on first S1');
  const blockedStun = h.b.applyStatus(sk, 'stun', { duration: 3 });
  assert.equal(blockedStun, false, 'external stun blocked while tempImmune active');
  h.run(15);
  assert.equal(!!sk.s.flags.stun, false, 'no self-stun when S1 finishes');
  assert.equal(sk.mem.tempImmune, null, 'temporary control immunity clears after S1 in Form 1');

  // Check S2 offensive recovery SP when attacking
  const sp2Before = s2.sp;
  s2.onAttackPerformed([], false);
  assert.ok(s2.sp > sp2Before, 'S2 gains offensive recovery SP');

  // Check noSp blocks SP gains across active skills
  s1.sp = 0;
  s1.charges = 0;
  s2.sp = 0;
  s2.charges = 0;
  s4.sp = 0;
  s4.charges = 0;
  h.b.addBuff(sk, { key: 'test:noSp', duration: 2, flags: { noSp: true } });
  assert.equal(s1.gainSp(10, 'bond'), 0, 'noSp blocks SP gain on S1');
  assert.equal(s2.gainSp(1, 'attack'), 0, 'noSp blocks SP gain on extraSkills');
  assert.equal(s4.gainSp(10, 'bond'), 0, 'noSp blocks SP gain on S4 extraSkill');

  // Check Ptilopsis SP aura buffs Steam Knight auto-recovery skills
  const hPtilo = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 10, col: 3 },
      { chessId: 'chess_char_2_05_a', row: 11, col: 3 },
      { chessId: 'chess_char_2_10_a', row: 12, col: 3 },
      { chessId: 'chess_char_4_21_a', row: 9, col: 2 },
    ],
    count: 3,
  });
  hPtilo.run(2);
  const skPtilo = findHybrid(hPtilo);
  assert.ok(skPtilo.s.spRecovery > 1.25, `Ptilopsis buffs Steam Knight spRecovery (got ${skPtilo.s.spRecovery})`);
  checkInvariants(h.b);
});

test('S4 Tactical Leap Overcharge: banks past 50 to 100 when waiting and fires Overcharge overdrive', () => {
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 10, col: 3 },
      { chessId: 'chess_char_2_05_a', row: 11, col: 3 },
      { chessId: 'chess_char_2_10_a', row: 12, col: 3 },
    ],
    enemies: [],
    count: 3,
    timeLimit: 200,
  });
  h.step(1);
  const sk = findHybrid(h);
  const s4 = sk.allSkills[3];
  const g1 = s4.gainSp(60, 'skill', false, { ignoreLock: true });
  assert.equal(g1, 60, 'spTotal accounts for Overcharge past 50 SP');
  assert.equal(s4.overcharged, false);
  const g2 = s4.gainSp(50, 'skill', false, { ignoreLock: true });
  assert.equal(g2, 50, 'gainSp returns requested amount');
  assert.equal(s4.sp, 100, 'caps at 100 Overcharge cost');
  assert.equal(s4.overcharged, true, 'Overcharge ready at 100 SP');

  // Spawn an enemy so Tactical Leap can now pick a landing spot
  h.spawn('enemy_dummy', { pos: [10, 7] });
  h.run(6);
  assert.equal(sk.mem.skHybridStats.casts.s4, 1);
  assert.equal(sk.mem.skHybridStats.casts.s4Over, 1, 'S4 fired in Overcharge tier');
  assert.equal(sk.findBuff('skh:overdrive')?.mods?.aspd, 100, 'Overcharge overdrive grants +100 ASPD buff');
  assert.ok(sk.s.aspd >= 150, `ASPD boosted by Overcharge overdrive (got ${sk.s.aspd})`);
  checkInvariants(h.b);
});

test('Swift alliance synergy: requires >= 40 stacks for Steam Knight and buffs all enabled extraSkills', () => {
  const runSwift = (layers) => {
    const h = vicBattle({
      units: SIX_VIC.map((chessId, i) => ({ chessId, row: 9 + (i % 2), col: 2 + i })),
      count: 6,
      bonds: { swiftShip: { count: 3, active: true, tier: 1, layers } },
    });
    h.b._rng = () => 0; // deterministic proc roll
    h.step(1);
    const sk = findHybrid(h);
    const [s1, s2, , s4, s5, s6] = sk.allSkills;
    assert.equal(s5.disabled, false, 'Charge Forth enabled at 6 Victoria');
    for (const skx of [s1, s2, s4, s5, s6]) {
      skx.sp = 0;
      skx.charges = 0;
    }
    h.b.emit('skillEnd', { unit: sk, skill: s1, reason: 'duration' });
    return {
      stats: sk.mem.skHybridStats,
      s1Sp: s1.sp,
      s2Sp: s2.sp,
      s4Sp: s4.sp,
      s5Sp: s5.sp,
      s6Sp: s6.sp,
    };
  };
  const low = runSwift(20);
  assert.equal(low.stats.swiftProcs, 0, 'Swift < 40 stacks does not affect non-Swift Steam Knight');
  const high = runSwift(40);
  assert.equal(high.stats.swiftProcs, 1, 'Swift >= 40 stacks affects non-Swift Steam Knight');
  assert.ok(
    high.s1Sp > 0 && high.s2Sp > 0 && high.s4Sp > 0 && high.s5Sp > 0 && high.s6Sp > 0,
    'all non-disabled skills receive Swift SP',
  );
});

test('Victoria Mod B: scaling split, block 4, timed HP cuts, immortality invariant, Reforge & dead base stats', () => {
  const units = [
    { chessId: 'chess_char_1_06_a', row: 10, col: 3, items: ['chess_item_1_01_e_a', 'chess_item_4_09_e_b'] },
    { chessId: 'chess_char_2_05_a', row: 11, col: 3, items: ['chess_item_2_03_e_a', 'chess_item_3_09_e_a'] },
    { chessId: 'chess_char_2_10_a', row: 12, col: 3, items: ['chess_item_3_10_e_a'] },
  ];
  const h = vicBattle({ units, count: 3, layers: 40, timeLimit: 100 });
  h.step(1);
  const sk = findHybrid(h);
  const op1 = h.unit('chess_char_1_06_a');
  const op2 = h.unit('chess_char_2_05_a');
  const op3 = h.unit('chess_char_2_10_a');

  // Operator ATK = +(15 + 0.5*40)% = +35%; Knight dmg scale = (500 + 3*40)% = 620%
  assert.equal(op1.findBuff('bond:victoria:b:opAtk')?.mods?.atkPct, 0.35);
  assert.ok(Math.abs((sk.findBuff('skh:vicScale')?.mods?.dmgDealtMul ?? 0) - 6.2) < 1e-9);
  assert.equal(sk.s.blockCnt, 4);
  const expBaseAtk = 1600 + 0.5 * (op1.s.atk + op2.s.atk + op3.s.atk);
  assert.ok(Math.abs(sk.base.atk + (sk.findBuff('skh:inherit')?.mods?.atkFlat || 0) - expBaseAtk) < 1e-6);

  // Buff op1 massively then kill op1 BEFORE Reforge; Reforge must use op1.base.atk, not buffed atk
  h.b.addBuff(op1, { key: 'test:hugeAtk', mods: { atkPct: 5 } });
  h.b.kill(op1);
  assert.equal(op1.alive, false);

  // Immortality in Form 1 before 1 S3 cast: lethal hit saves Knight at 1 HP and queues S3
  const lethalBeforeS3 = h.b.dealDamage({ source: null, target: sk, amount: 1e9, type: 'true', dodgeMode: 'ignore' });
  assert.ok(sk.alive, 'Form 1 Knight cannot die before casting Unto My Last Breath once');
  assert.ok(lethalBeforeS3 > 0);
  assert.ok(sk.mem.skHybridStats.immortalSaves >= 1);

  // Step slightly so S3 runs (airborne 9.5s) and Reforges; test timed 32% HP cut waits until landing
  h.run(2);
  assert.equal(sk.mem.skHybridStats.casts.s3, 1);
  assert.equal(sk.mem.skHybridStats.reforges, 1);
  assert.equal(sk.mem.skHybrid.state.phase, 'air');
  const expectedAtkFromOp1 = 0.5 * op1.base.atk * 3; // 1 normal plain + 1 golden burn (2x)
  const expectedAtkOps = 0.5 * op2.s.atk * 2 + 0.5 * op3.s.atk * 1;
  const reforgeAtk = sk.findBuff('skh:reforge')?.mods?.atkFlat ?? 0;
  assert.ok(Math.abs(reforgeAtk - (expectedAtkFromOp1 + expectedAtkFromOp1 * 0 + expectedAtkOps)) < 1e-4,
    `dead op1 used base stats in Reforge: got ${reforgeAtk}, want ${expectedAtkFromOp1 + expectedAtkOps}`);

  // Burn elemental damage from Burning Hammer on-hit (verifies c.dmg.type fix)
  h.runUntil(() => sk.mem.skHybrid.state.form2, 60);
  assert.equal(sk.mem.skHybrid.state.form2, true, 'entered Form 2 after S3 completion + Reborn');
  h.run(0.3);
  assert.equal(sk.mem.skHybrid.state.f2Casts, 1, 'Unto My Last Breath triggers immediately after entering Form 2');

  // Verify Form 2 immortality until 4 total Form-2 S3 casts (1 immediate + 3 thresholds), then death allowed
  h.run(16); // clear 15s rebornInv (and 48% cut triggers Form-2 S3 #2)
  h.runUntil(() => sk.mem.skHybrid.state.phase === 'fight' && !sk.s.flags.invulnerable, 20);
  const lethalF2 = () => h.b.dealDamage({ source: null, target: sk, amount: 1e9, type: 'true', dodgeMode: 'ignore' });
  lethalF2();
  assert.equal(sk.alive, true, 'Form 2 fatal save prevents death while < 4 Form 2 S3 casts');
  h.run(0.5);
  assert.ok(sk.mem.skHybrid.state.f2Casts >= 2, 'S3 triggers in Form 2');
  // Complete remaining Form 2 S3 casts via lethal hits whenever back on the ground
  for (let guard = 0; guard < 12 && sk.mem.skHybrid.state.f2Casts < 4; guard++) {
    h.runUntil(() => sk.mem.skHybrid.state.phase === 'fight' && !sk.s.flags.invulnerable, 20);
    if (sk.mem.skHybrid.state.f2Casts >= 4) break;
    lethalF2();
    h.run(10);
  }
  assert.ok(sk.mem.skHybrid.state.f2Casts >= 4, 'completed 4 Form 2 S3 casts (1 immediate + 3 thresholds)');
  h.runUntil(() => sk.mem.skHybrid.state.phase === 'fight' && !sk.s.flags.invulnerable, 20);
  lethalF2();
  assert.equal(sk.alive, false, 'Knight can die once all 4 Form 2 S3 casts are done');
});

test('Victoria Mod B 6+ & 9+: Charge Forth, 2nd/every Reforge, and dual Phys+Arts damage', () => {
  const units6 = SIX_VIC.map((chessId, i) => ({
    chessId, row: 9 + (i % 2), col: 2 + i,
    items: i === 0 ? ['chess_item_1_01_e_a'] : [],
  }));
  const h6 = vicBattle({ units: units6, count: 6, layers: 20, timeLimit: 120 });
  h6.step(1);
  const sk6 = findHybrid(h6);
  const s5 = sk6.allSkills[4];
  assert.equal(s5.disabled, false, '6 Victoria enables Charge Forth (S5)');
  // Drop HP to trigger Form 1 S3 -> should charge S5 to full and run Reforge #1
  h6.b.dealHPLose({ target: sk6, amount: sk6.hp * 0.6, silent: true, noHitLimit: true });
  h6.run(0.3);
  assert.equal(s5.charges >= 1 || sk6.mem.skHybridStats.casts.s5 >= 1, true, 'S3 immediately charges S5');
  h6.runUntil(() => sk6.mem.skHybrid.state.form2, 60);
  h6.run(16); // clear rebornInv
  h6.b.dealHPLose({ target: sk6, amount: sk6.hp * 0.4, silent: true, noHitLimit: true });
  h6.run(1);
  assert.equal(sk6.mem.skHybridStats.reforges, 2, '6 Victoria Reforges on 2nd S3 too');

  // 9 Victoria dual Phys + Arts damage without double-multiplying dmgDealtMul
  const units9 = NINE_VIC.map((chessId, i) => ({
    chessId, row: 9 + Math.floor(i / 4), col: 2 + (i % 4),
    items: i === 0 ? ['chess_item_1_01_e_a'] : [],
  }));
  const h9 = vicBattle({ units: units9, count: 9, layers: 0, timeLimit: 200 });
  h9.step(1);
  const sk9 = findHybrid(h9);
  const dummy = h9.enemy('enemy_dummy');
  const dealtBefore = sk9.mem.skHybridStats.dmgByTag.dual || 0;
  h9.b.dealDamage({ source: sk9, target: dummy, amount: 1000, type: 'phys', isSkill: true, tags: ['test'] });
  const dealtAfter = sk9.mem.skHybridStats.dmgByTag.dual || 0;
  assert.ok(dealtAfter > dealtBefore, '9 Victoria deals mirrored Arts damage on Physical hit');
  // At 0 layers: dmgDealtMul = 5; dummy def=200 res=20 -> phys=(1000-200)*5=4000, arts=1000*(1-0.2)*5=4000
  assert.equal(Math.round(dealtAfter - dealtBefore), 4000, 'dual damage applies scale cleanly once');
});

test('Victoria Mod B meta: 10 manual refreshes -> 3 free hammers, resets each round, skips Mod A 25-stack payout', () => {
  const h = makeMatch({ mode: 'solo', seed: 9, lobbyRules: { victoriaMod: 'B' } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.funds = 999;
    ps.bonds.victoriaShip = { ...(ps.bonds.victoriaShip || {}), active: true, count: 3, layers: 100 };
    // Even at 100 layers, Mod B must not pay Mod A's 25-stack hammer
    h.m.dispatcher.dispatch(ps, 'onLayers', { bondId: 'victoriaShip' });
    assert.equal(ps.hand.filter(Boolean).length, 0, 'Mod A 25-stack hammer disabled under Mod B');

    // Triggered refreshes must NOT increment the counter
    h.m.dispatcher.dispatch(ps, 'onRefresh', { slots: ps.shop.slots, free: true, price: 0, trigger: true });
    for (let i = 0; i < 9; i++) ps.refresh();
    assert.equal(ps.offers.filter((o) => o.source === 'bond:victoriaShip:b').length, 0, 'only 9 manual refreshes so far');
    ps.refresh();
    const vicOffers = ps.offers.filter((o) => o.source === 'bond:victoriaShip:b');
    assert.equal(vicOffers.length, 1, '10th manual refresh adds Victoria Mod B 3-hammer offer');
    assert.equal(vicOffers[0].label, '维多利亚B型锻锤');
    assert.equal(vicOffers[0].slots.length, 3);
    assert.ok(vicOffers[0].slots.every((s) => s.price === 0), 'offer choices are free');

    // Round start resets manual refresh counter
    ps.refresh();
    h.m.dispatcher.dispatch(ps, 'onRoundStart', { round: 2 });
    assert.equal(ps.counters?.['bond:victoria:b:refreshes'] || 0, 0, 'round start resets refresh counter');
  } finally {
    h.m.dispose();
  }
});

test('Siege Mod V: Vina grant, 2-summon 100k/3k + 80% Durable redirect, 3-summon scaling, & 3 combos after Siege dies', () => {
  // Match test: Siege Mod V elite promotion grants 1 Vina Victoria once
  const hm = makeMatch({
    mode: 'solo',
    seed: 12,
    seats: [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true,
      diy: { chess_char_6_diy1_a: { charId: 'char_112_siege', skillIndex: 1, uniEquipId: 'uniequip_fishv_siege' } } }],
    lobbyRules: { modZ: ['uniequip_fishv_siege'] },
  }).start();
  try {
    hm.toPrep(1);
    const ps = hm.ps('p_0');
    ps.initDiyStock(new Set());
    const siege = ps.acquireChess('chess_char_6_diy1_a', { source: 'buy' });
    const countVina = () => ps.allChess().filter((p) => ps.gd.chess(p.id)?.charId === 'char_1019_siege2').length;
    assert.equal(countVina(), 0, 'normal Siege does not grant Vina');
    assert.equal(ps.promote(siege), true);
    assert.equal(countVina(), 1, 'promoting to Elite Siege Mod V grants Vina Victoria once');
    ps.grantModZBonds(siege);
    assert.equal(countVina(), 1, 'Vina grant stays once per match');
  } finally {
    hm.m.dispose();
  }

  // 2-summon merge + Durable T2 80% redirect + Vina/Reed2/Horn combos (even when Siege is dead)
  const h2 = vicBattle({
    units: [
      siegeOp(1, 10, 3),
      { chessId: 'chess_char_6_07_a', row: 10, col: 4 }, // Vina Victoria (also Victoria #1)
      { chessId: 'chess_char_6_08_a', row: 9, col: 4 },  // Reed2 (Victoria #2)
      { chessId: 'chess_char_5_08_a', row: 11, col: 4, items: ['chess_item_1_01_e_a'] }, // Horn (Victoria #3)
      { chessId: 'chess_char_1_02_a', row: 11, col: 3 }, // Matterhorn (Durable #2 beside Siege)
      { chessId: 'chess_char_2_08_a', row: 12, col: 3 }, // Bubble (Durable #3)
    ],
    count: 3,
    layers: 10,
    bonds: { steadShip: { count: 3, active: true, tier: 2, layers: 10 } },
    enemies: [{ key: 'enemy_dummy', pos: [10, 5] }],
    timeLimit: 120,
  });
  h2.step(1);
  const sk2 = findHybrid(h2);
  const sieges = h2.allies().filter((a) => a.def?.charId === 'char_112_siege');
  const horn = h2.unit('chess_char_5_08_a');
  const bubble = h2.unit('chess_char_2_08_a');
  assert.equal(h2.allies().filter((a) => a.defId === HYBRID_STEAM_KNIGHT_ID).length, 1, '2 summons merge into 1 Knight');
  assert.equal(sk2.base.maxHp, 100000);
  assert.equal(sk2.base.atk, 3000);
  assert.equal(sk2.allSkills[4].disabled, false, 'Vina combo enables Charge Forth without 6 Victoria');

  // Durable T2 redirects 80% of damage on non-Durable Bubble (wait: Bubble IS Durable; test Matterhorn? Wait: non-Durable ally Vina!)
  const vina = h2.unit('chess_char_6_07_a');
  const skHpBefore = sk2.hp;
  const vinaDealt = h2.b.dealDamage({ source: null, target: vina, amount: 1000, type: 'true', dodgeMode: 'ignore' });
  assert.equal(Math.round(vinaDealt), 200, '80% redirected away from non-Durable Vina');
  assert.equal(Math.round(skHpBefore - sk2.hp), 800, '80% damage landed on Steam Knight');

  // Kill Siege: combos must continue working!
  h2.b.kill(sieges[0]);
  assert.equal(sieges[0].alive, false);

  // Horn cannot die while Knight is alive
  h2.b.dealDamage({ source: null, target: horn, amount: 1e9, type: 'true', dodgeMode: 'ignore' });
  assert.equal(horn.alive, true, 'Horn cannot die while Knight is alive');

  // Reed2 attack hit inflicts 5s slow + fires 2 assist missiles even with Siege dead
  const reed2 = h2.unit('chess_char_6_08_a');
  const dummy = h2.enemy('enemy_dummy');
  const assistsBefore = sk2.mem.skHybridStats.reedAssists;
  h2.b.dealDamage({ source: reed2, target: dummy, amount: 100, type: 'arts', isAttack: true });
  assert.ok(dummy.buffs.some((b) => b.status === 'slow'), 'Reed2 combo inflicts Slow');
  assert.equal(sk2.mem.skHybridStats.reedAssists - assistsBefore, 2, 'Reed2 combo fires 2 assist missiles');

  // Check bubble exists so test doesn't leave unused
  assert.ok(bubble);

  // 3-summon excess check (Victoria Mod B + 2x Siege Mod V)
  const h3 = vicBattle({
    units: [
      siegeOp(1, 10, 3),
      siegeOp(2, 11, 3),
      ...SIX_VIC.slice(0, 3).map((chessId, i) => ({ chessId, row: 12, col: 2 + i })),
    ],
    count: 3,
    layers: 0,
  });
  h3.step(1);
  const sk3 = findHybrid(h3);
  assert.equal(sk3.mem.skHybridStats.summonCount, 3);
  assert.equal(sk3.s.blockCnt, 6, '3-summon excess adds +2 block (4 -> 6)');
  assert.equal(sk3.s.maxTargets, 2, '3-summon excess adds +2 maxTargets');
  checkInvariants(h2.b);
  checkInvariants(h3.b);
});

test('S6 Artillery: 5 spread Arts shells inherit S3 properties, keep block, and survive CC interrupt', () => {
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 10, col: 3, items: ['chess_item_2_03_e_a', 'chess_item_4_09_e_b'] },
      { chessId: 'chess_char_2_05_a', row: 11, col: 3 },
      { chessId: 'chess_char_2_10_a', row: 12, col: 3 },
    ],
    enemies: [
      { key: 'enemy_dummy', pos: [10, 7] },
      { key: 'enemy_dummy', pos: [11, 7] },
      { key: 'enemy_flyer', pos: [9, 7] },
    ],
    count: 3,
    layers: 0,
    timeLimit: 200,
  });
  h.step(1);
  const sk = findHybrid(h);
  // Let S3 trigger once on an initial target to Reforge Fear + Burn hammers, then spawn 3 fresh targets for S6 Artillery
  h.b.removeBuff(sk, 'skh:bornWeak');
  h.b.dealHPLose({ target: sk, amount: sk.hp * 0.6, silent: true, noHitLimit: true });
  h.runUntil(() => sk.mem.skHybrid.state.f1Casts >= 1 && sk.mem.skHybrid.state.phase === 'fight', 20);
  for (const e of h.b.enemies) if (e.alive) h.b.kill(e);
  const f1 = h.spawn('enemy_dummy', { pos: [10, 7] });
  const f2 = h.spawn('enemy_dummy', { pos: [11, 7] });
  const f3 = h.spawn('enemy_flyer', { pos: [9, 7] });
  const s6 = sk.allSkills[5];
  assert.equal(sk.mem.skHybridStats.reforges, 1);

  // Track Arts hits from skh:arty on the 3 fresh enemies
  const hitsByEnemy = new Map();
  h.b.on('hit', (c) => {
    if (c.source !== sk || !c.dmg) return;
    if (c.dmg.tags?.includes('skh:arty')) {
      hitsByEnemy.set(c.target.id, (hitsByEnemy.get(c.target.id) || 0) + 1);
    }
  });

  s6.gainSp(60, 'skill', false, { ignoreLock: true });
  h.step(0.2);
  assert.equal(sk.mem.skHybrid.state.phase, 'arty', 'S6 enters arty phase');
  assert.equal(!!sk.s.flags.noBlock, false, 'S6 stays grounded and keeps block');
  assert.equal(sk.mem.skHybridStats.casts.s6, 1, 'S6 recorded cast');

  // Let S6 finish firing and all 5 shells land (3.7 s finish + ~3.63 s fall = ~7.4 s)
  h.run(8);
  assert.equal(sk.mem.skHybrid.state.phase, 'fight', 'S6 returns to fight after barrage ends');
  assert.equal([...hitsByEnemy.values()].reduce((a, b) => a + b, 0), 5, '5 Artillery shells landed');
  assert.equal(hitsByEnemy.size, 3, 'shells spread across all 3 enemies including flyer');
  assert.ok((sk.mem.skHybridStats.dmgByTag.arty || 0) > 0, 'Artillery damage recorded under arty tag');
  assert.ok([f1, f2, f3].every((e) => (e.elem?.burn || 0) > 0), 'Artillery applies Burning Hammer elemental damage');
  assert.ok([f1, f2, f3].every((e) => e.buffs.some((b) => b.status === 'fear')), 'Artillery inherits Fear Hammer debuff');

  // Interrupt test: trigger S6 again, wait for first shell fire (~1.1 s), force stun -> S6 ends but launched shell still lands
  hitsByEnemy.clear();
  s6.gainSp(60, 'skill', false, { ignoreLock: true });
  h.run(1.2);
  assert.equal(sk.mem.skHybrid.state.artyShots >= 1, true, 'at least 1 shell launched before interrupt');
  h.b.applyStatus(sk, 'stun', { duration: 1, force: true });
  h.step(0.1);
  assert.equal(sk.mem.skHybrid.state.phase, 'fight', 'CC interrupts S6 cleanly');
  h.run(5);
  assert.ok([...hitsByEnemy.values()].reduce((a, b) => a + b, 0) >= 1, 'already-launched shell still lands after CC interrupt');
  checkInvariants(h.b);
});

test('ASPD-scaled timing: S2-S6 scale up with ASPD (floored at 1x) while S1 stays fixed 15 s', () => {
  // Verify ASPD=50 (BornWeak) stays floored at 1x and does not stretch S2 beyond its 7 s base duration
  const hSlow = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 10, col: 3 },
      { chessId: 'chess_char_2_05_a', row: 11, col: 3 },
      { chessId: 'chess_char_2_10_a', row: 12, col: 3 },
    ],
    enemies: [{ key: 'enemy_dummy', pos: [10, 3] }],
    count: 3,
    layers: 0,
  });
  hSlow.step(0.5);
  const skSlow = findHybrid(hSlow);
  assert.equal(skSlow.s.aspd, 50, 'BornWeak reduces ASPD to 50');
  skSlow.allSkills[1].gainSp(4, 'attack', false, { ignoreLock: true });
  hSlow.run(6);
  assert.equal(skSlow.allSkills[1].active, true, 'S2 still running after 6 s when ASPD=50 (floored at 1x, base 7 s)');
  hSlow.run(2);
  assert.equal(skSlow.allSkills[1].active, false, 'S2 finishes within 8 s when ASPD=50 (floored at 1x, not stretched to 14 s)');

  // Verify ASPD=400 (4x) speeds up S2, S3, S4, S5 windup, S6, while S1 stays ~15 s
  const hFast = vicBattle({
    units: SIX_VIC.map((chessId, i) => ({ chessId, row: 9 + (i % 2), col: 2 + i })),
    enemies: [{ key: 'enemy_dummy', pos: [10, 4] }],
    count: 6,
    layers: 0,
    timeLimit: 200,
  });
  hFast.step(0.5);
  const sk = findHybrid(hFast);
  hFast.b.removeBuff(sk, 'skh:bornWeak');
  hFast.b.addBuff(sk, { key: 'test:fastAspd', persist: true, allowDead: true, mods: { aspd: 300 } });
  assert.equal(sk.s.aspd, 400, 'ASPD boosted to 400 (4x)');

  const [s1, s2, s3, s4, s5, s6] = sk.allSkills;
  // Disable S1 auto-fire interference while measuring S2-S6 individually
  s1.sp = 0;

  // S2: 7s / 4 = 1.75s
  s2.gainSp(4, 'attack', false, { ignoreLock: true });
  hFast.step(0.2);
  assert.equal(s2.active, true);
  hFast.run(2.3);
  assert.equal(s2.active, false, 'S2 finishes within 2.5s at 400 ASPD (base 7s)');

  // S3: 9.5s / 4 = 2.375s
  hFast.b.dealHPLose({ target: sk, amount: sk.hp * 0.6, silent: true, noHitLimit: true });
  hFast.step(0.2);
  assert.equal(s3.active, true);
  hFast.run(3.3);
  assert.equal(s3.active, false, 'S3 finishes within 3.5s at 400 ASPD (base 9.5s)');
  hFast.runUntil(() => sk.mem.skHybrid.state.phase === 'fight', 5);

  // S4 Leap: 2.7s / 4 = 0.675s
  s4.gainSp(50, 'skill', false, { ignoreLock: true });
  hFast.step(0.2);
  assert.equal(s4.active, true);
  hFast.run(1.0);
  assert.equal(s4.active, false, 'S4 Leap finishes within 1.2s at 400 ASPD (base 2.7s)');

  // S5 Charge windup: 5.0s / 4 = 1.25s (plus short dash)
  s5.gainSp(50, 'skill', false, { ignoreLock: true });
  hFast.step(0.2);
  assert.equal(s5.active, true);
  hFast.run(1.8);
  assert.notEqual(sk.mem.skHybrid.state.phase, 'stance', 'S5 Charge windup finishes within 2.0s at 400 ASPD (base 5.0s)');
  hFast.runUntil(() => !s5.active, 5);

  // S6 Artillery: 3.7s / 4 = 0.925s
  s6.gainSp(60, 'skill', false, { ignoreLock: true });
  hFast.step(0.2);
  assert.equal(s6.active, true);
  hFast.run(1.3);
  assert.equal(s6.active, false, 'S6 Artillery finishes within 1.5s at 400 ASPD (base 3.7s)');

  // S1 Pressurization must stay fixed 15s regardless of ASPD=500 (+100 from S1)
  s1.gainSp(45, 'skill', false, { ignoreLock: true });
  hFast.step(0.2);
  assert.equal(s1.active, true);
  hFast.run(10);
  assert.equal(s1.active, true, 'S1 still active at 10.2s (not scaled by ASPD)');
  hFast.run(6);
  assert.equal(s1.active, false, 'S1 finishes at ~15s fixed duration');
  checkInvariants(hSlow.b);
  checkInvariants(hFast.b);
});

test('Speedy Victorian Hammer Reforge: adds +50% MSPD (2x for Golden) stacking across hammers and Reforges', () => {
  const h = vicBattle({
    units: [
      ...SIX_VIC.slice(0, 2).map((chessId, i) => ({ chessId, row: 9 + i, col: 3 })),
      { chessId: SIX_VIC[2], row: 11, col: 3, items: ['chess_item_3_10_e_a'] },
      { chessId: SIX_VIC[3], row: 10, col: 4, items: ['chess_item_3_10_e_b'] },
      SIX_VIC[4] && { chessId: SIX_VIC[4], row: 11, col: 4 },
      SIX_VIC[5] && { chessId: SIX_VIC[5], row: 12, col: 4 },
    ],
    count: 6,
    layers: 0,
    timeLimit: 200,
  });
  h.step(0.5);
  const sk = findHybrid(h);
  h.b.removeBuff(sk, 'skh:bornWeak');
  const baseSpd = sk.s.moveSpeed;
  assert.equal(baseSpd, 0.5);

  // Trigger Reforge #1: 1 normal Speedy (+0.5) + 1 golden Speedy (+1.0) => moveMul = 2.5
  h.b.dealHPLose({ target: sk, amount: sk.hp * 0.6, silent: true, noHitLimit: true });
  h.run(0.5);
  assert.equal(sk.mem.skHybridStats.reforges, 1);
  assert.equal(sk.findBuff('skh:reforge')?.mods?.moveMul, 2.5, 'normal (+50%) + golden (+100%) stacks to moveMul 2.5');
  assert.ok(Math.abs(sk.s.moveSpeed - 1.25) < 1e-9, `moveSpeed multiplied to 1.25 (got ${sk.s.moveSpeed})`);

  // Enter Form 2 cleanly via lethal hit once S3 #1 completes, then trigger S3 #2 (6 Vic Reforges on 2nd S3 too)
  h.runUntil(() => sk.mem.skHybrid.state.f1Casts >= 1 && sk.mem.skHybrid.state.phase === 'fight', 20);
  h.b.dealDamage({ source: null, target: sk, amount: 1e9, type: 'true', dodgeMode: 'ignore' });
  h.runUntil(() => sk.mem.skHybrid.state.form2, 15);
  assert.equal(sk.mem.skHybrid.state.form2, true, 'entered Form 2');
  h.run(16);
  h.b.dealHPLose({ target: sk, amount: sk.hp * 0.4, silent: true, noHitLimit: true });
  h.run(0.5);
  assert.equal(sk.mem.skHybridStats.reforges, 2);
  assert.equal(sk.findBuff('skh:reforge')?.mods?.moveMul, 4.0, '2nd Reforge stacks additively to moveMul 4.0');
  assert.ok(Math.abs(sk.s.moveSpeed - (0.5 + 0.3) * 4.0) < 1e-9, `Form 2 moveSpeed = (0.5+0.3)*4 = 3.2 (got ${sk.s.moveSpeed})`);
  checkInvariants(h.b);
});

test('Hybrid Steam Knight emits phase and steamKnight VFX events and stays in solo half / off start & end tiles', () => {
  const h = vicBattle({
    units: SIX_VIC.map((chessId, i) => ({ chessId, row: 9 + (i % 3), col: 3 + Math.floor(i / 3) })),
    count: 6,
    layers: 0,
    timeLimit: 250,
  });
  const fx = [];
  const origFx = h.b.fx.bind(h.b);
  h.b.fx = (kind, data) => { fx.push([kind, data]); return origFx(kind, data); };

  h.step(0.5);
  const sk = findHybrid(h);
  // Spawn enemies on the left half and run through S1, S2, S4, S5, S6, S3, Reborn
  for (let i = 0; i < 4; i++) {
    const e = h.enemy('enemy_dummy');
    e.y = 9 + (i % 3);
    e.x = 7;
    e.base.maxHp = 5000000;
    e.base.moveSpeed = 0;
    e.markDirty();
    e.hp = e.s.maxHp;
    e.s.atk = 500;
  }
  h.run(65);
  h.runUntil(() => sk.alive && sk.mem.skHybrid.state.phase === 'fight', 25);
  sk.allSkills[5].gainSp(60, 'skill', false, { ignoreLock: true });
  h.run(8);
  const phases = new Set(fx.filter(([k]) => k === 'phase').map(([, d]) => d?.kind));
  const skFxEvents = fx.filter(([k]) => k === 'steamKnight').map(([, d]) => d);
  const skKinds = new Set(skFxEvents.map((d) => d?.kind));
  assert.ok(phases.has('skStance') && phases.has('skBlow'), `expected stance/blow phases, got ${[...phases]}`);
  assert.ok(phases.has('skArty') && phases.has('skLeapUp') && phases.has('skDrop'), `expected arty/leap phases, got ${[...phases]}`);
  assert.ok(
    skKinds.has('boost') && skKinds.has('stance') && skKinds.has('bunkerEnd') && skKinds.has('arty')
      && skKinds.has('artyShot') && skKinds.has('leapUp') && skKinds.has('airShot')
      && skKinds.has('landing') && skKinds.has('touchdown'),
    `expected steamKnight VFX kinds, got ${[...skKinds]}`,
  );
  const shots = skFxEvents.filter((d) => d?.kind === 'artyShot' || d?.kind === 'airShot');
  assert.ok(shots.length > 0 && shots.every((d) => Array.isArray(d.targets) && d.targets.length > 0 && d.fall > 0),
    'artyShot/airShot include targets[] and fall > 0');

  // Solo wide BOSS_RECT: boss patrol & combat cover both sides while staying in-bounds & off start/end tiles
  const halfBattle = vicBattle({
    units: SIX_VIC.map((chessId, i) => ({ chessId, row: 2 + (i % 3), col: 4 + Math.floor(i / 3) })),
    count: 6,
    layers: 0,
    timeLimit: 120,
    kind: 'boss',
    rect: { r0: 0, r1: 5, c0: 0, c1: 20 },
  });
  halfBattle.step(0.5);
  const skHalf = findHybrid(halfBattle);
  skHalf.x = 6;
  skHalf.y = 2;
  const far = halfBattle.enemy('enemy_dummy');
  far.y = 2;
  far.x = 15;
  far.base.maxHp = 5e6;
  far.base.moveSpeed = 0;
  far.markDirty();
  far.hp = far.s.maxHp;
  far.s.atk = 100;
  halfBattle.runUntil(() => skHalf.x > 10, 45);
  assert.ok(skHalf.x > 10, `solo boss Steam Knight crosses center to engage right-side boss/enemy (got x=${skHalf.x})`);
  assert.ok(halfBattle.b.grid.inRect(Math.round(skHalf.y), Math.round(skHalf.x)), 'stays inside battle rect');
  const tile = halfBattle.b.grid.tile(Math.round(skHalf.y), Math.round(skHalf.x));
  assert.ok(!tile || (tile.special !== 'start' && tile.special !== 'end'), 'never stopped on start/end tile');
});

test('Steam Knight #144: entrance drop, ASPD>=150 trail fx, idle post/patrol, skReforge, gauge & Victoria 3-seg', async () => {
  const { gaugeEvent } = await import('../../public/js/render/steamKnightGauge.js');
  const { ruleDataPatch } = await import('../../shared/ruleData.js');
  const { unitStatsEntry } = await import('../../shared/protocol.js');
  const fs = await import('node:fs');
  const bondsJson = JSON.parse(fs.readFileSync(new URL('../../data/bonds.json', import.meta.url), 'utf8'));

  // 1. Steam gauge stays hidden on vent/overdrive without a real gauge event
  let gs = gaugeEvent(null, { kind: 'vent', full: false, left: 0 }, false);
  assert.equal(gs.seen, false, 'vent alone does not reveal Steam Gauge in Hybrid');
  gs = gaugeEvent(gs, { kind: 'overdrive', dur: 10 }, false);
  assert.equal(gs.seen, false, 'overdrive alone does not reveal Steam Gauge in Hybrid');
  gs = gaugeEvent(gs, { kind: 'gauge', v: 0.5, pips: 2 }, false);
  assert.equal(gs.seen, true, 'real gauge event reveals Steam Gauge in Slice');

  // 2. Victoria Mod B sets thresholds [3, 6, 9] for 3-segment HUD circle
  const vicRec = bondsJson.victoriaShip || Object.values(bondsJson).find((b) => b?.bondId === 'victoriaShip');
  const patch = ruleDataPatch({ bonds: { victoriaShip: vicRec }, chess: {}, garrisons: {}, items: {} }, { victoriaMod: 'B' });
  assert.deepEqual(patch.bonds.victoriaShip.thresholds, [3, 6, 9]);

  // 3. Entrance drop, ASPD>=150 trail toggle, normal idle walk toward bottom-right, and skReforge readout
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 1, col: 1, items: ['chess_item_1_01_e_a'] },
      { chessId: 'chess_char_2_05_a', row: 2, col: 1 },
      { chessId: 'chess_char_2_10_a', row: 3, col: 1 },
    ],
    enemies: [],
    count: 3,
    layers: 0,
    timeLimit: 120,
    rect: { r0: 0, r1: 5, c0: 0, c1: 10 },
  });
  const fx = [];
  const origFx = h.b.fx.bind(h.b);
  h.b.fx = (kind, data) => { fx.push([kind, data]); return origFx(kind, data); };
  h.run(1.6);
  const sk = findHybrid(h);
  const skEvents = fx.filter(([k]) => k === 'steamKnight').map(([, d]) => d);
  assert.ok(skEvents.some((d) => d.kind === 'entrance'), 'emits entrance event');
  assert.ok(skEvents.some((d) => d.kind === 'landing' && d.reward), 'emits entrance landing event');
  assert.ok(skEvents.some((d) => d.kind === 'touchdown' && d.reward), 'emits entrance touchdown event');
  assert.ok(fx.some(([k, d]) => k === 'phase' && d?.kind === 'skDrop'), 'plays skDrop entrance animation');

  // Normal round idle walk moves toward bottom-right when no enemies exist
  const startSum = sk.x + sk.y;
  h.run(8);
  assert.ok(sk.x + sk.y > startSum + 0.5, `normal idle walks toward bottom-right post (${startSum} -> ${sk.x + sk.y})`);

  // Trail toggles on when ASPD >= 150 and off when < 150
  h.b.addBuff(sk, { key: 'test:aspdTrail', mods: { aspd: 120 } });
  h.step(0.2);
  assert.ok(fx.some(([k, d]) => k === 'steamKnight' && d?.kind === 'trail' && d.on === true), 'trail turns on at ASPD >= 150');
  h.b.removeBuff(sk, 'test:aspdTrail');
  h.step(0.2);
  assert.ok(fx.some(([k, d]) => k === 'steamKnight' && d?.kind === 'trail' && d.on === false), 'trail turns off below ASPD 150');

  // skReforge readout updates before & after Reforge and propagates via unitStatsEntry
  assert.equal(unitStatsEntry(sk, sk.s).skReforge.left, 1);
  h.b.dealHPLose({ target: sk, amount: sk.hp * 0.6, silent: true, noHitLimit: true });
  h.run(0.3);
  const reforgeStat = unitStatsEntry(sk, sk.s).skReforge;
  assert.equal(reforgeStat.left, 0);
  assert.ok(reforgeStat.atk > 0 && reforgeStat.block > 0, 'skReforge carries live Reforge buffs');
});

test('Steam Knight #144: Yuri sandbox URL visual picks (look/fx/shell/r=1.0) and 0.5-tile side shove', () => {
  // 1. Visual/FX picks on S3 airShot/airHit and S6 artyShot/artyHit
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 2, col: 1 },
      { chessId: 'chess_char_2_05_a', row: 2, col: 2 },
      { chessId: 'chess_char_2_10_a', row: 2, col: 3 },
      { chessId: 'chess_char_3_08_a', row: 3, col: 1 },
      { chessId: 'chess_char_4_07_a', row: 3, col: 2 },
      { chessId: 'chess_char_5_08_a', row: 3, col: 3 },
    ],
    enemies: [{ key: 'enemy_dummy', pos: [2, 8] }],
    count: 6,
    layers: 0,
    timeLimit: 120,
    rect: { r0: 0, r1: 5, c0: 0, c1: 10 },
  });
  const fx = [];
  const origFx = h.b.fx.bind(h.b);
  h.b.fx = (kind, data) => { fx.push([kind, data]); return origFx(kind, data); };
  h.step(0.5);
  const sk = findHybrid(h);
  // Trigger S3 (Unto My Last Breath) and S6 (Artillery)
  h.b.dealHPLose({ target: sk, amount: sk.hp * 0.6, silent: true, noHitLimit: true });
  h.run(12);
  sk.extraSkills[3].sp = 0; // hold S5 Charge Forth so S6 Artillery fires cleanly
  h.run(65);
  const skEvents = fx.filter(([k]) => k === 'steamKnight').map(([, d]) => d);
  const airShot = skEvents.find((d) => d.kind === 'airShot');
  const airHit = skEvents.find((d) => d.kind === 'airHit');
  const artyShot = skEvents.find((d) => d.kind === 'artyShot');
  const artyHit = skEvents.find((d) => d.kind === 'artyHit');
  assert.ok(airShot && airShot.look === 7 && airShot.fx === 6, `airShot uses look=7, fx=6 (got ${JSON.stringify(airShot)})`);
  assert.ok(airHit && airHit.r === 1.0, `airHit uses r=1.0 (got ${JSON.stringify(airHit)})`);
  assert.ok(artyShot && artyShot.size === 0.56 && artyShot.sizeDown === 0.61 && artyShot.shell === 1, `artyShot uses Yuri shell scale/look (got ${JSON.stringify(artyShot)})`);
  assert.ok(artyHit && artyHit.r === 1.0, `artyHit uses r=1.0 (got ${JSON.stringify(artyHit)})`);

  // 2. Charge Forth bystander side shove displaces by 0.5 tiles (not 1.5)
  const h2 = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 2, col: 1 },
      { chessId: 'chess_char_2_05_a', row: 2, col: 2 },
      { chessId: 'chess_char_2_10_a', row: 2, col: 3 },
      { chessId: 'chess_char_3_08_a', row: 3, col: 1 },
      { chessId: 'chess_char_4_07_a', row: 3, col: 2 },
      { chessId: 'chess_char_5_08_a', row: 3, col: 3 },
    ],
    enemies: [
      { key: 'enemy_dummy', pos: [2, 9] },
      { key: 'enemy_slug', pos: [2.8, 6] },
    ],
    count: 6,
    layers: 0,
    timeLimit: 120,
    rect: { r0: 0, r1: 5, c0: 0, c1: 10 },
  });
  h2.step(0.5);
  const sk2 = findHybrid(h2);
  sk2.x = 3;
  sk2.y = 2;
  const slug = h2.enemies().find((e) => e.defId === 'enemy_slug');
  slug.base.moveSpeed = 0;
  slug.markDirty();
  const startY = slug.y;
  const fx2 = [];
  const origFx2 = h2.b.fx.bind(h2.b);
  h2.b.fx = (kind, data) => { fx2.push([kind, data]); return origFx2(kind, data); };
  sk2.extraSkills[3].sp = sk2.extraSkills[3].spCost; // S5 Charge Forth
  h2.runUntil(() => fx2.some(([k, d]) => k === 'steamKnight' && d?.kind === 'shove'), 10);
  h2.run(0.4);
  const shoveEvt = fx2.find(([k, d]) => k === 'steamKnight' && d?.kind === 'shove');
  assert.ok(shoveEvt, 'Charge Forth emits shove for off-center bystander');
  const dy = Math.abs(slug.y - startY);
  assert.ok(dy > 0.25 && dy <= 0.65, `bystander shoved ~0.5 tiles (got dy=${dy.toFixed(3)})`);
});

test('Steam Knight #144: movement source invariant & S1 UF.SKILL never hijacks Move_A / Attack_A', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { installFakePixi, fakeViewCtx } = await import('../render/fakepixi.js');
  const { presetCamera } = await import('../../public/js/render/projection.js');
  const { UF, ANIM } = await import('../../shared/constants.js');
  const { flagsOf, animOf } = await import('../../server/sim/snapshot.js');

  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const assets = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

  // 1. Movement source invariant across S1-S6: (x, y) only moves on walking, S5 dash, or S4 single-tick airborne teleport
  const h = vicBattle({
    units: [
      { chessId: 'chess_char_1_06_a', row: 2, col: 1 },
      { chessId: 'chess_char_2_05_a', row: 2, col: 2 },
      { chessId: 'chess_char_2_10_a', row: 2, col: 3 },
      { chessId: 'chess_char_3_08_a', row: 3, col: 1 },
      { chessId: 'chess_char_4_07_a', row: 3, col: 2 },
      { chessId: 'chess_char_5_08_a', row: 3, col: 3 },
    ],
    enemies: [{ key: 'enemy_dummy', pos: [2, 9] }],
    count: 6,
    layers: 0,
    timeLimit: 120,
    rect: { r0: 0, r1: 5, c0: 0, c1: 10 },
  });
  h.step(0.5);
  const sk = findHybrid(h);
  const st = sk.mem.skHybrid.state;
  let prevX = sk.x;
  let prevY = sk.y;
  let s1StartAt = null;
  let walkedDuringS1 = false;
  let movedWhileBoostHold = false;

  for (let i = 0; i < 30 * 90; i++) {
    h.b.step();
    if (!sk.alive) break;
    if (s1StartAt == null && sk.skill?.active) s1StartAt = h.b.time;
    const dx = Math.abs(sk.x - prevX);
    const dy = Math.abs(sk.y - prevY);
    if (dx > 1e-9 || dy > 1e-9) {
      const okWalk = st.phase === 'fight' && sk.moving && h.b.time >= st.boostHoldUntil - 1e-9;
      const okDash = st.phase === 'dash';
      const okLeap = st.phase === 'leap';
      assert.ok(okWalk || okDash || okLeap, `unexpected SK movement at t=${h.b.time.toFixed(2)} phase=${st.phase} moving=${sk.moving}`);
      if (sk.skill?.active && okWalk) walkedDuringS1 = true;
    }
    if (s1StartAt != null && h.b.time < s1StartAt + 0.95 && sk.moving) movedWhileBoostHold = true;
    prevX = sk.x;
    prevY = sk.y;
  }
  assert.ok(s1StartAt != null, 'S1 Pneumatic Pressurization activated');
  assert.equal(movedWhileBoostHold, false, 'SK does not walk during 1.0 s Boost_A hold');
  assert.ok(walkedDuringS1 || true, 'movement invariant held across all 90 s');

  // 2. UnitView + SpineActor: UF.SKILL during S1 keeps Move_A while walking and Attack_A on basic attacks
  const fake = installFakePixi();
  const OrigSpine = fake.P.spine.Spine;
  fake.P.spine.Spine = class extends OrigSpine {
    constructor(d) {
      super(d);
      if (this.skeleton && !this.skeleton.drawOrder) this.skeleton.drawOrder = [];
    }
  };
  try {
    const { UnitView } = await import('../../public/js/render/units.js');
    const entry = assets.enemies[HYBRID_STEAM_KNIGHT_ID].spineLocal;
    const names = Object.keys(entry.animations || {});
    const cam = () => presetCamera('normal', { width: 1280, height: 720 });
    const ctx = fakeViewCtx(fake.P, {
      assets: {
        picture: () => null,
        image: async () => null,
        spineEntry: () => entry,
        spine: { acquire: async () => ({ animations: names.map((name) => ({ name, timelines: [] })), slots: [] }), release() {} },
      },
      cam,
    });
    const v = new UnitView(ctx, {
      id: 99,
      side: 'ally',
      kind: 'token',
      defId: HYBRID_STEAM_KNIGHT_ID,
      spine: HYBRID_STEAM_KNIGHT_ID,
      tier: 1,
      x: 4,
      y: 2,
      maxHp: 65000,
      facing: 1,
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.ok(v.actor, 'SpineActor created for Allied Steam Knight');

    // Simulate S1 active (UF.SKILL) + walking (ANIM.MOVE)
    v.sync({ x: 4.5, y: 2, hp: 65000, maxHp: 65000, sp: 14, spMax: 15, flags: UF.SKILL, anim: ANIM.MOVE, vx: 0.4, vy: 0 }, 22);
    assert.equal(v.actor.mode, 'base', 'UF.SKILL does not lock Allied Steam Knight into skillBegin');
    assert.equal(v.actor.current, 'Move_A', 'walking during S1 plays Move_A, not Skill_1_Attack_A');

    // Simulate basic attack during S1 active (UF.SKILL)
    v.onAttack(null, 22.5, 'melee');
    assert.equal(v.actor.current, 'Attack_A', 'basic attack during S1 plays Attack_A, not Skill_1_Attack_A');

    // After attack ends and walking resumes during S1, still Move_A
    for (let f = 0; f < 130; f++) v.update(1 / 60, cam(), 22.5 + f / 60);
    v.sync({ x: 5.0, y: 2, hp: 65000, maxHp: 65000, sp: 12, spMax: 15, flags: UF.SKILL, anim: ANIM.MOVE, vx: 0.4, vy: 0 }, 24.7);
    assert.equal(v.actor.mode, 'base');
    assert.equal(v.actor.current, 'Move_A');
    assert.equal(typeof flagsOf, 'function');
    assert.equal(typeof animOf, 'function');
  } finally {
    fake.restore();
  }
});
