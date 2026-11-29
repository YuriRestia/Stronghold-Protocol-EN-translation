// test/content/steam-knight.test.js — the Steam Knight ally slice (server/sim/content/steamKnight.js): dev sandbox only,
// behind battle.flags.steamKnight. Run: node --test test/content/steam-knight.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { COLS } from '../../server/sim/constants.js';
import { spawnSteamKnight, callSteamKnight, neediest, weakestBlocker, weakest, STEAM_KNIGHT_ID, airOffsets, airSpan } from '../../server/sim/content/steamKnight.js';

// panel values of a test run (the sandbox panel sets them for real: none has an official source)
// (gaugeSec 0.04: the steam gauge alone reaches its 90 % reward leap 22.5 s after he lands, near the old 25 s leap timer)
const PANEL = { enabled: true, dashSpeed: 6, dmgPerTile: 0.5, sideDamage: 0.5, shoveDist: 1.5, blockCnt: 1, gaugeSec: 0.04 };
const ENEMIES = {
  enemy_elite: enemyRec({ key: 'enemy_elite', rank: 'ELITE', hp: 1e7, speed: 0, def: 0 }),
  enemy_norm: enemyRec({ key: 'enemy_norm', hp: 1e6, speed: 0, def: 0 }),
  enemy_armored: enemyRec({ key: 'enemy_armored', hp: 1e7, speed: 0, def: 400 }),
};

function field({ panel = PANEL, enemies = [] } = {}) {
  const h = makeBattle({
    defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: panel },
    units: [], enemies,
  });
  h.step();
  return h;
}

test('flag off: spawnSteamKnight does nothing', () => {
  const h = field({ panel: null });
  assert.equal(spawnSteamKnight(h.b, 'p1'), null);
});

test('the knight drops, stands in the bunker stance, dashes and hits the elite harder with distance', () => {
  const h = field();
  h.spawn('enemy_elite', { pos: [10, 9] });
  const e = h.enemy('enemy_elite');
  const k = spawnSteamKnight(h.b, 'p1');
  assert.ok(k, 'spawned');
  k.mem.sk.beginLanding(5, 10, [0, 1]);   // Vina's tile: the lane of row 10
  assert.equal(k.defId, STEAM_KNIGHT_ID);
  const phases = new Set();
  const hp0 = e.hp;
  h.runUntil((b) => { phases.add(k.mem.sk.phase); return k.mem.sk.phase === 'fight' && b.time > 3; }, 20);
  assert.ok(phases.has('drop') && phases.has('stance') && phases.has('dash') && phases.has('blow'), [...phases].join());
  assert.ok(e.hp < hp0, 'the elite took the blow');
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the side enemies are shoved and hit, a friendly operator never is, and every landing starts a bunker', () => {
  const h = makeBattle({
    defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3, hooks: ['damaged'], captureNoisy: true,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: PANEL },
    units: [{ uid: 1, chessId: 'chess_char_4_07_b', row: 10, col: 3 }],
  });
  h.step();
  const elite = h.spawn('enemy_elite', { pos: [10, 9] });
  const side = h.spawn('enemy_norm', { pos: [11, 7] });   // one row beside the lane of row 10
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  k.mem.sk.gauge = 1;   // (a full gauge: his own leap after the first bunker)
  const y0 = side.y;
  const phases = [];
  h.runUntil((b) => { const p = k.mem.sk.phase; if (phases[phases.length - 1] !== p) phases.push(p); return b.time > 42; }, 50);   // the leap at 25 s (after his swing and a Pile Driver), its landing, then the official 5 s stance
  assert.ok(Math.abs(side.y - y0) > 0.5 || side.hp < side.s.maxHp, 'the side enemy was thrown or hit');
  assert.ok(elite.hp < elite.s.maxHp, 'the elite took the blow');
  const hurt = h.hooksOf('damaged').filter((c) => c.source === k && c.target.side === 'ally');
  assert.equal(hurt.length, 0, 'he never damages a friendly unit');
  // the first drop and the leap's landing both run the whole bunker
  assert.ok(phases.filter((p) => p === 'dash').length >= 2, phases.join());
  assert.ok(phases.includes('leapUp'), phases.join());
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a cleared panel value switches that part off: no dash without a dash speed', () => {
  const h = field({ panel: { enabled: true } });
  h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  const hp0 = h.enemy('enemy_elite').hp;
  h.run(8);
  assert.notEqual(k.mem.sk.phase, 'dash');
  assert.equal(h.enemy('enemy_elite').hp, hp0, 'no bunker blow without a dash');
});

test('he holds an enemy while he charges the pile', () => {
  const h = field();
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'stance', 10);
  const e = h.spawn('enemy_norm', { pos: [10, 6] });
  e.x = k.x + 0.6; e.y = k.y;
  h.runUntil(() => e.blockedBy === k, 2);
  assert.equal(e.blockedBy, k, `blocked while charging (phase ${k.mem.sk.phase}, gap ${Math.hypot(e.x - k.x, e.y - k.y).toFixed(2)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the panel\'s block distance: blocked at the dome\'s edge along his lane, the next row is not his', () => {
  const run = (blockDist, dx, dy) => {
    const h = field({ panel: { ...PANEL, blockDist } });
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'stance', 10);
    const e = h.spawn('enemy_norm', { pos: [10, 6] });
    e.x = k.x + dx; e.y = k.y + dy;
    h.run(0.1);
    return e.blockedBy === k;
  };
  assert.ok(run(1.12, 1.05, 0));
  assert.ok(!run(undefined, 1.05, 0), 'cleared: the official radius');
  assert.ok(!run(1.12, 0, 1), 'the next row walks on');
});

test('a stun in the stance ends the bunker: no blow from a stunned knight', () => {
  const h = field();
  const e = h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'stance', 10);
  const hp0 = e.hp;
  h.b.addBuff(k, { key: 'test:stun', duration: 2, flags: { stun: true } });
  h.step();
  assert.equal(k.mem.sk.phase, 'fight');
  h.run(1.5);
  assert.equal(e.hp, hp0, 'no blow while stunned');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a normal enemy within reach that nobody blocks: he steps into contact and blocks it', () => {
  const h = field();
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);   // the landing and its bunker (no target: it ends) are over
  assert.equal(k.mem.sk.phase, 'fight');
  const e = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 1.2; e.y = k.y;   // inside his reach, outside the block radius
  h.runUntil(() => e.blockedBy === k, 8);   // a swing that had started ends first, then he walks (0.8 move speed)
  assert.equal(e.blockedBy, k, `blocked by contact (gap ${Math.hypot(e.x - k.x, e.y - k.y).toFixed(2)}, phase ${k.mem.sk.phase}, e at ${e.x},${e.y} alive ${e.alive})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he walks up to a standing enemy out of his range, even one only a diagonal away (the round\'s last, held by another)', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5; k.y = 9;
  const e = h.spawn('enemy_norm', { pos: [10, 6] });   // a diagonal: 1.41 tiles off, outside his tile and the 4 around it
  const x0 = k.x, y0 = k.y;
  h.run(4);
  assert.ok(Math.hypot(k.x - x0, k.y - y0) > 0.2, `he moved (${k.x.toFixed(2)}, ${k.y.toFixed(2)})`);
  h.runUntil(() => e.hp < e.s.maxHp, 15);
  assert.ok(e.hp < e.s.maxHp, 'and hit it');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he never moves while a swing plays, nor after an enemy that walks past', () => {
  const h = field();
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.y = k.y + 0.9; e.x = k.x + 1;
  Object.defineProperty(e, 'moving', { get: () => true, set() {} });   // (the engine clears it on an enemy the test moves)
  const x0 = k.x, y0 = k.y;
  for (let i = 0; i < 90; i++) { e.x -= 0.02; h.step(); }
  assert.ok(Math.abs(k.x - x0) < 1e-9 && Math.abs(k.y - y0) < 1e-9, `he stayed (${k.x - x0}, ${k.y - y0})`);
});

test('the boost hit pushes a survivor by the force rule: a heavy enemy less, no force none', () => {
  const pushed = (massLevel, pushForce) => {
    const h = makeBattle({ defs: { enemies: { enemy_big: { ...enemyRec({ key: 'enemy_big', rank: 'ELITE', hp: 1e7, speed: 0, def: 0 }) } } }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, pushForce } }, units: [], enemies: [] });
    h.step();
    const e = h.spawn('enemy_big', { pos: [10, 8] });
    e.base.massLevel = massLevel; e._dirty = true;
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'dash', 20);
    const x0 = e.x;
    h.runUntil(() => k.mem.sk.phase === 'blow', 5);
    h.run(0.1);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return e.x - x0;
  };
  const light = pushed(1, 5), heavy = pushed(5, 5), none = pushed(1, undefined);
  assert.ok(light > heavy + 0.5 && heavy > 0.5, `light ${light}, heavy ${heavy}`);
  assert.equal(none, 0);
});

/** One boost along row 10 at an elite, with normal enemies in the lane; the state just before the blow and after the pushes. */
function boost({ panel, eliteHp = 1e7, normHp = 1e6, lane = [7, 7.4] }) {
  const h = makeBattle({
    defs: { enemies: { ...ENEMIES, enemy_elite: enemyRec({ key: 'enemy_elite', rank: 'ELITE', hp: eliteHp, speed: 0, def: 0 }), enemy_norm: enemyRec({ key: 'enemy_norm', hp: normHp, speed: 0, def: 0 }) } },
    timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, pushForce: 5, ...panel } }, units: [], enemies: [],
  });
  h.step();
  const elite = h.spawn('enemy_elite', { pos: [10, 9] });
  const norms = lane.map((x) => { const e = h.spawn('enemy_norm', { pos: [10, Math.round(x)] }); e.x = x; return e; });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'dash', 20);
  let before = null;
  h.runUntil(() => { if (k.mem.sk.phase === 'dash') before = { elite: elite.x, norms: norms.map((e) => e.x), y: norms.map((e) => e.y), dragged: k.mem.sk.dash.dragged.length }; return k.mem.sk.phase === 'blow'; }, 5);
  h.run(0.15);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  return { h, k, elite, norms, before };
}

test('the boost drags normal enemies up to the block count; they take the blow and the push with the target', () => {
  const { norms, elite, before } = boost({ panel: { blockCnt: 2, sideDamage: 0 } });
  assert.equal(before.dragged, 2);
  for (const [i, e] of norms.entries()) {
    assert.ok(before.norms[i] > 7.5 && Math.abs(before.y[i] - 10) < 0.5, `carried along the lane (${before.norms[i]})`);
    assert.ok(e.hp < e.s.maxHp, 'took the blow');
    assert.ok(e.x > before.norms[i] + 0.5, `pushed on (${before.norms[i]} → ${e.x})`);
  }
  assert.ok(elite.hp < elite.s.maxHp && elite.x > before.elite + 0.5);
  assert.equal(boost({ panel: { blockCnt: 1 } }).before.dragged, 1, 'no more than the block count');
  assert.equal(boost({ panel: { blockCnt: 2, drag: false } }).before.dragged, 0, 'the panel turns it off');
});

test('the killed are pushed too: the target and the dragged leave bodies that slide along the boost', () => {
  const { norms, elite, before, h } = boost({ panel: { blockCnt: 2, sideDamage: 0 }, eliteHp: 10, normHp: 10 });
  assert.ok(!elite.alive && norms.every((e) => !e.alive));
  assert.ok(elite.x > before.elite + 0.5, `the target's body (${before.elite} → ${elite.x})`);
  norms.forEach((e, i) => assert.ok(e.x > before.norms[i] + 0.5, `a dragged body (${before.norms[i]} → ${e.x})`));
  checkInvariants(h.b);
});

test('a target killed mid-boost: he goes on at the next best, then the dragged, and ends only with none left', () => {
  const run = ({ second, norm }) => {
    const h = field({ panel: { ...PANEL, blockCnt: 2, sideDamage: 0 } });
    const first = h.spawn('enemy_elite', { pos: [10, 11] });
    const next = second ? h.spawn('enemy_elite', { pos: [10, 10] }) : null;
    const n = norm ? h.spawn('enemy_norm', { pos: [10, 6] }) : null;
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'dash', 20);
    h.run(0.1);
    h.b.kill(first);
    h.step();
    const phases = new Set([k.mem.sk.phase]);
    h.runUntil(() => { phases.add(k.mem.sk.phase); return k.mem.sk.phase === 'fight'; }, 6);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return { struck: phases.has('blow'), next, n };
  };
  const a = run({ second: true });
  assert.ok(a.struck && a.next.hp < a.next.s.maxHp, 'the next elite took the blow');
  const b = run({ norm: true });
  assert.ok(b.struck && b.n.hp < b.n.s.maxHp, 'the dragged enemy took the blow');
  assert.ok(!run({}).struck, 'nobody left: no blow');
});

// (2026-11-29, the leader-field plan: a leader no push moves is no longer run through — the charge stops at it and its
// blow lands there; this test asserted the old pass-through and was brought up to the new rule)
test('an elite that is not the target is dragged too; a leader no push moves stops the charge and takes the blow', () => {
  const run = (immovable) => {
    const h = field({ panel: { ...PANEL, blockCnt: 2, pushForce: 5 } });
    const far = h.spawn('enemy_elite', { pos: [10, 9] }), near = h.spawn('enemy_elite', { pos: [10, 7] });
    if (immovable) near.isBoss = true;
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'dash', 20);
    assert.equal(k.mem.sk.dash.target, immovable ? near : far);
    h.runUntil(() => k.mem.sk.phase === 'blow', 5);
    h.run(0.15);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return { x: near.x, hurt: near.hp < near.s.maxHp };
  };
  const a = run(false), b = run(true);
  assert.ok(a.x > 8 && a.hurt, `the near elite came along and took the blow (${a.x})`);
  assert.ok(Math.abs(b.x - 7) < 1e-9 && b.hurt, `the immovable one stayed and took the blow (${b.x})`);
});

test('the leap may land on an operator\'s tile: an operator there does not change the landing', () => {
  const land = (units) => {
    const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: PANEL }, units, enemies: [] });
    h.step();
    h.spawn('enemy_elite', { pos: [10, 9] });
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'leapUp', 60);   // (a full gauge: his own leap)
    h.runUntil(() => k.mem.sk.phase === 'drop', 5);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return [Math.round(k.y), Math.round(k.x)];
  };
  const free = land([]);
  assert.deepEqual(land([{ uid: 1, chessId: 'chess_char_4_07_b', row: free[0], col: free[1] }]), free);
});

test('the Pile Driver pushes what it hits by its own force, and not without one', () => {
  const run = (zanPushForce) => {
    const h = field({ panel: { ...PANEL, blockCnt: 1, zanPushForce } });
    const k = spawnSteamKnight(h.b, 'p1');
    h.run(12);
    const e = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
    e.x = k.x + 0.6; e.y = k.y;
    k.mem.sk.zanReady = true;
    h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
    const x0 = e.x;
    h.run(0.15);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return e.x - x0;
  };
  const weak = run(0), strong = run(2);
  assert.ok(strong > weak + 0.3 && weak > 0.3, `force 0 ${weak}, force 2 ${strong}`);
  assert.equal(run(undefined), 0);
});

test('he attacks every enemy he blocks (the Centurion rule), not just one', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);   // the landing and its bunker (no target: it ends) are over
  const e1 = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  const e2 = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) - 1] });
  e1.x = k.x + 0.6; e1.y = k.y; e2.x = k.x - 0.6; e2.y = k.y;   // both inside the block radius
  const hp1 = e1.hp, hp2 = e2.hp;
  h.runUntil(() => e1.hp < hp1 && e2.hp < hp2, 20);
  assert.ok(e1.hp < hp1, 'the first blocked enemy took a hit');
  assert.ok(e2.hp < hp2, 'the second blocked enemy took a hit');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/** The knight's 'steamKnight' fx of a kind in the harness events (['fx', 'steamKnight', x, y, extra]). */
const skFx = (h, kind) => h.events.filter((e) => e[0] === 'fx' && e[1] === 'steamKnight' && e[4]?.kind === kind).map((e) => ({ ...e[4], x: e[2], y: e[3] }));

test('the artillery spreads its shells: each on an enemy no shell is coming for, doubling up only when it must', () => {
  const spread = (n) => {
    const h = field({ panel: { ...PANEL, artyDmg: 1, artyFall: 3 } });
    for (let i = 0; i < n; i++) h.spawn('enemy_norm', { pos: [7 + (i % 2) * 4, 9 + i] });
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'stance', 15);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return skFx(h, 'artyShot').map((s) => s.targets[0]);
  };
  const six = spread(6);
  assert.equal(new Set(six).size, 5, `5 shells on 6 enemies: 5 different (${six})`);
  const two = spread(2);
  assert.equal(new Set(two).size, 2, `on 2 enemies both are shelled (${two})`);
  assert.ok(Math.abs(two.filter((t) => t === two[0]).length - two.filter((t) => t !== two[0]).length) <= 1, 'shared evenly');
});

test('the artillery opening: after a landing 5 shells, one enemy each, then the stance', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1 } });
  const foes = [];
  for (let i = 0; i < 6; i++) foes.push(h.spawn('enemy_norm', { pos: [7 + (i % 2) * 4, 9 + i] }));
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  const hp0 = foes.map((e) => e.hp);
  const phases = [];
  h.runUntil(() => { if (phases.at(-1) !== k.mem.sk.phase) phases.push(k.mem.sk.phase); return k.mem.sk.phase === 'stance'; }, 15);
  assert.deepEqual(phases.slice(0, 3), ['drop', 'arty', 'stance']);
  const shots = skFx(h, 'artyShot');
  assert.equal(shots.length, 5, 'five shells');
  for (const s of shots) assert.equal(s.targets.length, 1, 'one shell a shot');
  assert.equal(skFx(h, 'artyHit').length, 0, 'no shell lands while he still shoots');
  // no panel fall: the official mark's 4.767 s after the last shot, then one a shot gap; the stance began at the last
  // shot + one gap
  const shotAt = h.b.time;
  h.run(4.767 + 4 * 0.5333 + 0.2);
  assert.equal(skFx(h, 'artyHit').length, 5, `5 shells (${(h.b.time - shotAt).toFixed(2)} s on)`);
  // (counted by the shells' own hits: by then his boost, 5 s after the stance began, has struck too)
  assert.equal(new Set(skFx(h, 'artyHit').map((f) => f.target)).size, 5, 'five different enemies took a shell');
  assert.ok(foes.filter((e, i) => e.hp < hp0[i]).length >= 5, 'and lost health');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the artillery aims each burst when it lands: an enemy that arrives during the barrage is shelled', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1 } });
  h.spawn('enemy_norm', { pos: [7, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'arty', 3);
  h.run(3);   // every shell is in the air, none down yet
  const late = h.spawn('enemy_norm', { pos: [11, 12] });
  const hp0 = late.hp;
  h.run(8);
  assert.ok(late.hp < hp0, 'the late enemy was shelled');
  assert.ok(skFx(h, 'artyHit').some((f) => f.target === late.id));
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the artillery is guided: a marked enemy that moves away is still hit where it went', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1 } });
  const e = h.spawn('enemy_norm', { pos: [7, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => skFx(h, 'artyShot').length > 0 || (h.step(), false), 10);
  assert.ok(skFx(h, 'artyShot')[0].targets.includes(e.id), 'marked');
  e.x += 3; e.y += 2;   // gone elsewhere before the shell lands
  const hp0 = e.hp;
  h.run(4.767 + 4 * 0.5333 + 0.5);   // its shell lands after the last shot
  assert.ok(e.hp < hp0, 'the shell followed it');
  const hits = skFx(h, 'artyHit').filter((f) => f.target === e.id);
  assert.ok(hits.length >= 1 && Math.hypot(hits[0].x - 9, hits[0].y - 7) > 1, `it landed on the enemy, away from where it was marked (${hits[0]?.x}, ${hits[0]?.y})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the artillery shells are blasts: an enemy within the radius of the impact is hit too, one further out is not', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1, artyFall: 1, artyRadius: 0.8 } });
  const a = h.spawn('enemy_norm', { pos: [7, 9] });
  const near = h.spawn('enemy_norm', { pos: [7, 9] });
  const out = h.spawn('enemy_norm', { pos: [7, 9] });
  h.b.on('tick', () => { a.x = 9; a.y = 7; near.x = 9.6; near.y = 7.4; out.x = 9; out.y = 8.2; });   // 0.72 and 1.2 from a
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  const hp = [a.hp, near.hp, out.hp];
  h.runUntil(() => k.mem.sk.phase === 'arty', 3);
  h.runUntil(() => skFx(h, 'artyHit').length > 0 || (h.step(), false), 10);
  const first = skFx(h, 'artyHit')[0];
  assert.equal(first.r, 0.8, 'the blast carries its radius for the ring');
  const t = [a, near, out].find((e) => e.id === first.target);
  for (const e of [a, near, out]) {
    const d = Math.hypot(e.x - t.x, e.y - t.y);
    if (d <= 0.8) assert.ok(e.hp < hp[[a, near, out].indexOf(e)], `within ${d.toFixed(2)}: hit`);
  }
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the airstrike: he stays up for 3 waves, each down before the next, covering every enemy with spread blasts, then lands', () => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 0.5, airRadius: 1 } }, units: [], enemies: [] });
  h.step();
  const elite = h.spawn('enemy_elite', { pos: [10, 9] });
  const near = h.spawn('enemy_norm', { pos: [11, 9] });   // in the 3x3 around the elite
  const far = h.spawn('enemy_norm', { pos: [7, 12] });   // out of it
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'leapUp', 60);   // (a full gauge: his own leap)
  const hp0 = near.hp, farHp = far.hp;
  h.runUntil(() => k.mem.sk.phase === 'air', 3);
  const t0 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'drop', 8);
  // a wave = its 0.5 s fall + the 0.5333 s its missiles land over
  assert.ok(Math.abs(h.b.time - t0 - 3 * (0.5 + 0.5333)) < 0.1, `up ${(h.b.time - t0).toFixed(2)} s for the waves`);
  assert.equal(skFx(h, 'airShot').length, 3);
  // a wave's missiles land on a steady 0.12 s beat
  // (no salvo values: one at a time on the 0.12 s beat; each missile's landing after the fall is in `offs`)
  for (const s of skFx(h, 'airShot')) assert.deepEqual(s.offs.map((o) => Math.round(o * 1000) / 1000), [0, 0.12]);
  // every wave's missiles are down before the next wave is fired
  assert.equal(skFx(h, 'airHit').length, 6, 'all landed before he comes down');
  // the two side by side share one missile; the far one gets its own
  for (const s of skFx(h, 'airShot')) assert.equal(s.targets.length, 2, `spread: ${s.targets}`);
  for (const s of skFx(h, 'airShot')) assert.ok(s.targets.includes(far.id) && (s.targets.includes(elite.id) !== s.targets.includes(near.id)));
  h.run(1);
  assert.equal(skFx(h, 'airHit').length, 6, '3 waves x 2 missiles');
  assert.ok(far.hp < farHp, 'the far enemy is hit');
  // the neighbour, covered by the other's blast: 3 hits of 0.5 ATK, once a wave
  const dmg = hp0 - near.hp;
  assert.ok(Math.abs(dmg - 3 * 0.5 * k.s.atk) < 1e-6 * k.s.atk + 1, `${dmg} = 3 x 0.5 ATK`);
  assert.ok(elite.alive);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('each airstrike missile launches from his flight path, from where he leapt to where he lands', () => {
  // (the user, 2026-11-28: "it feels like he's just hovers in place in the air above the screen ... then immediately
  // lands"; "make it so the missiles starts along his flight path, so that it actually feels like he's flying and shooting")
  const strike = (extra) => {
    const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
      flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 0.4, airRadius: 1, airPerWave: 16, airSalvo: 4, airSalvoGap: 0.04, airSalvoEvery: 0.36, ...extra } }, units: [], enemies: [] });
    h.step();
    h.spawn('enemy_elite', { pos: [10, 9] });
    h.spawn('enemy_norm', { pos: [7, 12] });
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'air', 60);   // (a full gauge: his own leap)
    const from = { x: k.x, y: k.y };
    h.runUntil(() => k.mem.sk.phase === 'drop', 20);
    const to = skFx(h, 'landing').at(-1);
    assert.ok(Math.hypot(to.x - from.x, to.y - from.y) > 1, `he travels: ${JSON.stringify([from, to])}`);
    // every launch point on the line from `from` to `to`, at its share of the way (fx values are rounded to 0.01)
    const L = Math.hypot(to.x - from.x, to.y - from.y), fs = [];
    for (const w of skFx(h, 'airShot')) {
      assert.equal(w.ox.length, w.targets.length);
      w.ox.forEach((x, j) => {
        const f = ((x - from.x) * (to.x - from.x) + (w.oy[j] - from.y) * (to.y - from.y)) / (L * L);
        const off = Math.abs((x - from.x) * (to.y - from.y) - (w.oy[j] - from.y) * (to.x - from.x)) / L;
        assert.ok(off < 0.02 && f > -0.01 && f < 1.01, `launch ${x}, ${w.oy[j]} off his path`);
        fs.push(f);
      });
    }
    // launched in order along the way: from the start (where he leapt) to near its end (his last missile's dive before he lands)
    for (let j = 1; j < fs.length; j++) assert.ok(fs[j] >= fs[j - 1] - 0.01, `in order: ${fs.map((f) => f.toFixed(2))}`);
    // (the first leaves a tick into the air phase; the last 0.4 s, its dive, before he comes down)
    assert.ok(fs[0] < 0.05 && fs.at(-1) > 0.75, `the whole way: ${fs[0].toFixed(2)} to ${fs.at(-1).toFixed(2)}`);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return fs;
  };
  strike({});
  // one long salvo: still spread over the whole way, not one point
  const one = strike({ airWaves: 1, airSalvo: 16, airSalvoGap: 0.1 });
  assert.ok(new Set(one.map((f) => f.toFixed(2))).size > 10, `spread: ${one.map((f) => f.toFixed(2))}`);
});

test('the airstrike lands in salvos and its waves can overlap, as the panel sets them', () => {
  const panel = { ...PANEL, airDmg: 0.5, airFall: 0.5, airRadius: 0.2, airPerWave: 6, airWaves: 2, airSalvo: 3, airSalvoGap: 0.05, airSalvoEvery: 0.4, airOverlap: 0.3 };
  // the plan itself: salvo k·0.4 s, missile j of a salvo +j·0.05 s
  assert.deepEqual(airOffsets(panel, 6).map((o) => Math.round(o * 1000) / 1000), [0, 0.05, 0.1, 0.4, 0.45, 0.5]);
  // the next wave fires its fall + last landing less the overlap after this one: 0.5 + 0.5333 − 0.3
  assert.ok(Math.abs(airSpan(panel, 0.5, airOffsets(panel, 6)) - (0.5 + 0.5333 - 0.3)) < 1e-9);
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: panel }, units: [], enemies: [] });
  h.step();
  const pos = [3, 5, 7, 9, 11, 13].map((c) => [10, c]);
  const foes = pos.map((p) => h.spawn('enemy_norm', { pos: p }));
  h.b.on('tick', () => { foes.forEach((e, i) => { e.x = pos[i][1]; e.y = pos[i][0]; }); });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'air', 60);   // (a full gauge: his own leap)
  const t0 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'drop', 20);
  const waves = skFx(h, 'airShot');
  assert.equal(waves.length, 2, 'two waves');
  for (const w of waves) assert.equal(w.targets.length, 6);
  // every missile hit, and he came down only after the second wave's last one (0.5 + 0.5 s after its firing)
  assert.equal(skFx(h, 'airHit').length, 12);
  const up = h.b.time - t0, want = (0.5 + 0.5333 - 0.3) + 0.5 + 0.5;
  assert.ok(Math.abs(up - want) < 0.1, `up ${up.toFixed(2)} s, want ${want.toFixed(2)}`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/** Six enemies a tile apart in one lane under a whole airstrike; returns { h, k, foes, hp0 } once he drops. */
const packedStrike = (extra = {}) => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 0.5, airRadius: 1, airPerWave: 10, ...extra } }, units: [], enemies: [] });
  h.step();
  const pos = [3, 4, 5, 6, 7, 8].map((c) => [10, c]);
  const foes = pos.map((p) => h.spawn('enemy_norm', { pos: p }));
  h.b.on('tick', () => { foes.forEach((e, i) => { e.x = pos[i][1]; e.y = pos[i][0]; }); });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'air', 60);   // (a full gauge: his own leap)
  const hp0 = foes.map((e) => e.hp);
  h.runUntil(() => k.mem.sk.phase === 'drop', 20);
  return { h, k, foes, hp0 };
};

/** Each enemy's damage is 0.5 ATK for every blast that reached it. */
const blastsEach = (h, k, foes, hp0) => {
  const hits = skFx(h, 'airHit');
  foes.forEach((e, i) => {
    const n = hits.filter((d) => (e.x - d.x) ** 2 + (e.y - d.y) ** 2 <= d.r * d.r + 1e-9).length;
    assert.ok(n > 3, `more than one hit a wave: ${n}`);
    assert.ok(Math.abs(hp0[i] - e.hp - n * 0.5 * k.s.atk) < 1e-6 * k.s.atk + 1, `${hp0[i] - e.hp} = ${n} x 0.5 ATK`);
  });
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
};

test('every airstrike missile hits every enemy its blast reaches, salvos or not (the user, 2026-11-28: "Each missile hits")', () => {
  // (and: "you get hit by 2 missiles, and yet you take damage from 1??? that's plain stupid")
  { const { h, k, foes, hp0 } = packedStrike(); assert.equal(skFx(h, 'airHit').length, 30); blastsEach(h, k, foes, hp0); }
  { const { h, k, foes, hp0 } = packedStrike({ airSalvo: 10, airSalvoGap: 0.02 }); blastsEach(h, k, foes, hp0); }
});

/** G1: what `foes` took from the blasts `hits` (fx with x, y, r, target): its own target `scale` × ATK, others in reach half. */
const g1Expected = (hits, foes, scale, atk) => foes.map((e) => hits.reduce((s, d) => s + (d.target === e.id ? 1 : (e.x - d.x) ** 2 + (e.y - d.y) ** 2 <= d.r * d.r + 1e-9 ? 0.5 : 0), 0) * scale * atk);

test('G1 blast falloff: a missile\'s own target takes the whole hit, the others in its blast half', () => {
  const { h, k, foes, hp0 } = packedStrike({ splashShare: 0.5 });
  const want = g1Expected(skFx(h, 'airHit'), foes, 0.5, k.s.atk);
  foes.forEach((e, i) => assert.ok(Math.abs(hp0[i] - e.hp - want[i]) < 1e-6 * k.s.atk + 1, `${hp0[i] - e.hp} vs ${want[i]}`));
  // (packed a tile apart, every enemy is in neighbours' blasts: with no falloff each would take 0.5 ATK a blast)
  const full = foes.map((e) => skFx(h, 'airHit').filter((d) => (e.x - d.x) ** 2 + (e.y - d.y) ** 2 <= d.r * d.r + 1e-9).length * 0.5 * k.s.atk);
  assert.ok(foes.every((e, i) => want[i] < full[i] - 1), `less than the full hit from every blast (${want.map(Math.round)} vs ${full.map(Math.round)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('G1 blast falloff: an artillery shell\'s own target takes the whole hit, the others in its blast half', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1, artyFall: 1, artyRadius: 0.8, splashShare: 0.5 } });
  const a = h.spawn('enemy_norm', { pos: [7, 9] }), near = h.spawn('enemy_norm', { pos: [7, 9] });
  h.b.on('tick', () => { a.x = 9; a.y = 7; near.x = 9.6; near.y = 7.4; });   // 0.72 apart: in each other's blast
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'arty', 3);
  const hp0 = [a.hp, near.hp];
  h.runUntil(() => k.mem.sk.phase !== 'arty', 12);
  h.run(3);   // (the last shells' fall)
  const hits = skFx(h, 'artyHit');
  assert.ok(hits.length > 0);
  const want = g1Expected(hits, [a, near], 1, k.s.atk);
  [a, near].forEach((e, i) => assert.ok(Math.abs(hp0[i] - e.hp - want[i]) < 1e-6 * k.s.atk + 1, `${hp0[i] - e.hp} vs ${want[i]}`));
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the airstrike fires its whole airPerWave even when the enemies stand packed, every missile hitting', () => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 0.5, airRadius: 1, airPerWave: 10, airSalvo: 10, airSalvoGap: 0.02 } }, units: [], enemies: [] });
  h.step();
  // six enemies a tile apart in one lane: every one is under a neighbour's blast (the user, 2026-11-28: "very few
  // missiles actually strike" — the cover rule alone stopped a wave at 3 here)
  const pos = [3, 4, 5, 6, 7, 8].map((c) => [10, c]);
  const foes = pos.map((p) => h.spawn('enemy_norm', { pos: p }));
  h.b.on('tick', () => { foes.forEach((e, i) => { e.x = pos[i][1]; e.y = pos[i][0]; }); });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'air', 60);   // (a full gauge: his own leap)
  const hp0 = foes.map((e) => e.hp);
  h.runUntil(() => k.mem.sk.phase === 'drop', 20);
  const waves = skFx(h, 'airShot');
  assert.equal(waves.length, 3);
  for (const w of waves) assert.equal(w.targets.length, 10, `a full wave: ${w.targets}`);
  // every enemy drew a missile, and none more than twice in a wave (spread before doubling up)
  for (const w of waves) {
    const n = new Map();
    for (const t of w.targets) n.set(t, (n.get(t) || 0) + 1);
    assert.equal(n.size, 6);
    assert.ok(Math.max(...n.values()) <= 2, JSON.stringify([...n]));
  }
  // every blast that reached an enemy hit it
  blastsEach(h, k, foes, hp0);
});

test('the airstrike waves hold at most airPerWave missiles, spread: the enemies the last waves missed come first', () => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 0.5, airRadius: 0.5, airPerWave: 2 } }, units: [], enemies: [] });
  h.step();
  const foes = [[3, 3], [3, 12], [9, 3], [9, 12]].map(([r, c]) => h.spawn('enemy_norm', { pos: [r, c] }));
  h.b.on('tick', () => { for (const [i, e] of foes.entries()) { e.x = [3, 12, 3, 12][i]; e.y = [3, 3, 9, 9][i]; } });   // held apart
  const k = spawnSteamKnight(h.b, 'p1');
  // (a full gauge: his own leap. 2026-11-29: a 100 % leap never lands within 1.5 tiles of him — no hop — and his entrance
  // put him beside the one enemy on the field, so he starts this one from a few tiles off)
  h.runUntil(() => k.mem.sk.phase === 'fight', 15);
  k.x = 8;
  k.mem.sk.gauge = 1;
  h.runUntil(() => k.mem.sk.phase === 'drop' && skFx(h, 'airShot').length > 0, 60);
  const waves = skFx(h, 'airShot');
  assert.equal(waves.length, 3);
  for (const w of waves) assert.equal(w.targets.length, 2, 'two a wave');
  // the first two waves take all four, none twice
  assert.equal(new Set([...waves[0].targets, ...waves[1].targets]).size, 4, `${waves[0].targets} / ${waves[1].targets}`);
  // and a wave's two are the far apart pair, not neighbours: their distance is the field's diagonal
  const at = (id) => foes.find((e) => e.id === id);
  const [p, q] = waves[0].targets.map(at);
  assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 10, 'the first wave spreads across the field');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the artillery spreads: with shells in the air the next goes to the enemy furthest from their targets', () => {
  const h = field({ panel: { ...PANEL, artyDmg: 1, artyFall: 3, artyRadius: 0.5 } });
  const foes = [[7, 9], [7, 10], [2, 2]].map(([r, c]) => h.spawn('enemy_norm', { pos: [r, c] }));
  h.b.on('tick', () => { for (const [i, e] of foes.entries()) { e.x = [9, 10, 2][i]; e.y = [7, 7, 2][i]; } });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => skFx(h, 'artyShot').length >= 2 || (h.step(), false), 10);
  const [s0, s1] = skFx(h, 'artyShot').map((s) => s.targets[0]);
  // whichever the first took, the second is not its next-door neighbour when a far one is free
  const pair = new Set([foes[0].id, foes[1].id]);
  assert.ok(!(pair.has(s0) && pair.has(s1)), `the second shell went far: ${s0}, ${s1}`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the airstrike is guided: a missile comes down on its enemy where it has gone', () => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, airDmg: 0.5, airFall: 2 } }, units: [], enemies: [] });
  h.step();
  h.spawn('enemy_elite', { pos: [10, 9] });
  const runner = h.spawn('enemy_norm', { pos: [7, 10] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.gauge = 1; h.runUntil(() => k.mem.sk.phase === 'air', 60);   // (a full gauge: his own leap)
  h.runUntil(() => skFx(h, 'airShot').length > 0 || (h.step(), false), 2);
  const hp0 = runner.hp;
  // away from the tile it stood on when the volley was fired, and held there (the engine walks it back to its route)
  h.b.on('tick', () => { runner.x = 13; });
  h.run(2.5);
  const hits = skFx(h, 'airHit').filter((f) => f.target === runner.id);
  assert.ok(hits.length >= 1 && Math.abs(hits[0].x - 13) < 0.01, `it landed on the enemy where it went (${hits[0]?.x})`);
  assert.ok(runner.hp < hp0, 'and hit it');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// ---- combat flow v2, piece 1: the entrance on need (steam-knight-flow-v2.md A)
// Vina (tier 6), Horn (tier 5) and Mint (tier 3) stand for the Victoria bond's members
const VICS = [
  { uid: 1, chessId: 'chess_char_6_07_b', row: 10, col: 3 },
  { uid: 2, chessId: 'chess_char_5_08_b', row: 9, col: 3 },
  { uid: 3, chessId: 'chess_char_3_08_b', row: 11, col: 3 },
];
function victorians(panel) {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: panel }, units: VICS, enemies: [] });
  h.step();
  const [vina, horn, mint] = [1, 2, 3].map((uid) => h.b.allyUnits.find((u) => u.uid === uid));
  return { h, vina, horn, mint, members: [vina, horn, mint] };
}
const knightOf = (h) => h.b.allyUnits.find((u) => u.defId === STEAM_KNIGHT_ID) ?? null;

test('the entrance lands as a free 100 % reward: the reward landing, 10 % steam back, then the full overdrive', () => {
  // (the user, 2026-11-29: "it should be a free 'reward' drop to set him off for the rest of the fight"; "use 100% entrance")
  const { h, horn, members } = victorians({ ...PANEL, gaugeSec: 0, airDmg: 0.5, airFall: 0.4, airPerWave: 2, odDur: 5, odExtra: 5, odAspd: 100, rewardReach: 1.5 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  horn.hp = horn.s.maxHp * 0.5;
  h.step();
  const k = knightOf(h);
  let td = null, od = null, land = null, boostA = 0;
  const t0 = h.b.time;
  while (!od && h.b.time < t0 + 40) {
    h.step();
    land ??= skFx(h, 'landing')[0] ?? null;
    boostA += skFx(h, 'boost').length;
    td ??= skFx(h, 'touchdown')[0] ?? null;
    od ??= skFx(h, 'overdrive')[0] ?? null;
    if (td && td.gauge == null) td.gauge = k.mem.sk.gauge;
  }
  assert.ok(td && td.reward, 'a reward touchdown');
  assert.equal(td.overflow, 0.1);
  assert.ok(Math.abs(td.gauge - 0.1) < 1e-9, `10 % steam back (${td.gauge})`);
  assert.ok(od, 'his overdrive after the landing\'s sequence');
  assert.equal(od.dur, 10, 'the 100 % overdrive: 5 s + the 5 s extra');
  // he arrived pressurized (the user, 2026-11-29: "I think he should arrive already pressurized"), with no Boost_A, and
  // keeps it through the overdrive; at its end the pressure goes (`vent`, why 'overdrive')
  assert.ok(k.mem.sk.boosted && k.mem.sk.rewardHold, 'pressurized, held');
  assert.equal(land?.pressurized, true, 'the landing tells the view he comes down pressurized');
  assert.equal(land?.reward, true, 'and that it is a reward landing (the view\'s crest)');
  assert.equal(boostA, 0, 'no Boost_A of his own');
  let vent = null;
  const t1 = h.b.time;
  // (the overdrive's clock stops in his Pile Drivers: overdriveTick)
  while (!vent && h.b.time < t1 + 40) { h.step(); vent = skFx(h, 'vent').find((f) => f.why === 'overdrive') ?? null; }
  assert.ok(vent, `the pressure goes at the overdrive's end (od ${JSON.stringify(k.mem.sk.od)}, phase ${k.mem.sk.phase}, ${(h.b.time - t1).toFixed(1)} s)`);
  assert.ok(!k.mem.sk.boosted);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('entrance on need: nothing of him until a Victorian is at half HP, then the airstrike, then the drop on that operator', () => {
  const { h, horn, members } = victorians({ ...PANEL, airDmg: 0.5, airFall: 0.4, airPerWave: 2 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  h.run(3);
  assert.equal(knightOf(h), null, 'not called while nobody is in danger');
  horn.hp = horn.s.maxHp * 0.5;   // at half: in danger
  h.step();
  const k = knightOf(h);
  assert.ok(k, 'called');
  const [ent] = skFx(h, 'entrance');
  assert.ok(ent, 'the entrance fx');
  assert.equal(ent.called.by, 'need');
  assert.equal(ent.called.target, horn.id);
  assert.ok(k.hidden, 'above the screen: nothing of his shows');
  const spawned = () => h.events.filter((e) => e[0] === 'spawn' && e[1]?.id === k.id).length;
  assert.equal(spawned(), 0, 'the client is not told of him before the drop (it would draw him)');
  const t0 = h.b.time;
  while (!skFx(h, 'landing').length && h.b.time < t0 + 10) h.step();
  assert.equal(spawned(), 1, 'his spawn event comes with the landing');
  const sp = h.events.find((e) => e[0] === 'spawn' && e[1]?.id === k.id)[1];
  assert.deepEqual([sp.y, sp.x], [9, 3], 'where he lands');
  while (!skFx(h, 'touchdown').length && h.b.time < t0 + 10) h.step();   // (step drains the events each tick)
  // the music's beat drop: his feet touch the ground touchdownIn after the entrance fx (a tick of slack)
  assert.ok(Math.abs(h.b.time - t0 - ent.touchdownIn) <= 1e-6, `touchdown ${(h.b.time - t0).toFixed(4)} s, planned ${ent.touchdownIn.toFixed(4)}: on the tick`);
  assert.equal(skFx(h, 'airShot').length, 3, 'the entrance airstrike: its 3 waves');
  assert.ok(!k.hidden);
  assert.deepEqual([Math.round(k.y), Math.round(k.x)], [9, 3], "on Horn's tile");
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('entrance: a knocked-out Victorian calls him too, and he lands over the body', () => {
  const { h, mint, members } = victorians({ ...PANEL });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  h.run(1);
  h.b.kill(mint);
  assert.ok(h.b.isDown(mint));
  h.step();
  const [ent] = skFx(h, 'entrance');
  assert.equal(ent.called.target, mint.id);
  assert.ok(Math.abs(ent.touchdownIn - (1 / 30 + 0.4)) < 1e-6, `no airstrike set: straight down next tick, then the landing clip's touchdown (${ent.touchdownIn})`);
  h.run(1);
  const k = knightOf(h);
  assert.deepEqual([Math.round(k.y), Math.round(k.x)], [11, 3]);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('entrance: Vina first, then the highest tier, then the lowest HP %', () => {
  const { h, vina, horn, mint, members } = victorians({ ...PANEL });
  vina.hp = vina.s.maxHp * 0.5; horn.hp = horn.s.maxHp * 0.1; mint.hp = mint.s.maxHp * 0.05;
  assert.equal(neediest(h.b, members), vina);
  vina.hp = vina.s.maxHp;
  assert.equal(neediest(h.b, members), horn, 'tier 5 before tier 3, whatever the HP');
  horn.hp = horn.s.maxHp;
  assert.equal(neediest(h.b, members), mint);
  mint.hp = mint.s.maxHp * 0.51;
  assert.equal(neediest(h.b, members), null, 'above half: nobody');
});

test('entrance: of two Victorians of one tier, the lower HP % first', () => {
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: PANEL },
    units: [{ uid: 1, chessId: 'chess_char_5_08_b', row: 9, col: 3 }, { uid: 2, chessId: 'chess_char_5_03_b', row: 10, col: 3 }], enemies: [] });
  h.step();
  const [a, b] = [1, 2].map((uid) => h.b.allyUnits.find((u) => u.uid === uid));
  a.hp = a.s.maxHp * 0.4; b.hp = b.s.maxHp * 0.2;
  assert.equal(neediest(h.b, [a, b]), b);
  b.hp = b.s.maxHp * 0.45;
  assert.equal(neediest(h.b, [a, b]), a);
});

test('entrance: the fallback timer brings him onto the weakest blocking Victorian, else the weakest, else the nearest the blue box', () => {
  const timed = victorians({ ...PANEL, entranceAfter: 5 });
  timed.h.spawn('enemy_elite', { pos: [10, 9] });
  timed.mint.hp = timed.mint.s.maxHp * 0.6;   // above half: no need, but the lowest HP
  callSteamKnight(timed.h.b, 'p1', timed.members);
  timed.h.runUntil(() => knightOf(timed.h), 8);
  const [ent] = skFx(timed.h, 'entrance');
  assert.equal(ent.called.by, 'timer');
  assert.equal(ent.called.target, timed.mint.id, 'nobody blocks: the lowest HP Victorian');
  assert.ok(Math.abs(timed.h.b.time - 5) < 2 / 30, `at ${timed.h.b.time.toFixed(2)} s`);
  timed.h.run(1);
  assert.deepEqual([Math.round(knightOf(timed.h).y), Math.round(knightOf(timed.h).x)], [11, 3], "Mint's tile");
  // all at full HP: the one nearest the blue box
  const full = victorians({ ...PANEL });
  const ends = [[11, 2]];
  assert.equal(weakest(full.members, ends), full.mint);
  assert.equal(weakest(full.members, [[9, 2]]), full.horn);
  // a Victorian blocking an enemy: the lowest HP one of those, whatever the crowd elsewhere
  const blk = victorians({ ...PANEL, entranceAfter: 3 });
  const foe = blk.h.spawn('enemy_norm', { pos: [10, 9] });
  const foe2 = blk.h.spawn('enemy_norm', { pos: [9, 9] });
  blk.mint.blocking.push(foe); blk.horn.blocking.push(foe2);
  blk.mint.hp = blk.mint.s.maxHp * 0.8; blk.horn.hp = blk.horn.s.maxHp * 0.7;   // both above half: no need
  blk.vina.hp = blk.vina.s.maxHp * 0.55;   // lower, but she blocks nothing
  assert.equal(weakestBlocker(blk.members), blk.horn);
  callSteamKnight(blk.h.b, 'p1', blk.members);
  blk.h.runUntil(() => knightOf(blk.h), 5);
  assert.equal(skFx(blk.h, 'entrance')[0].called.target, blk.horn.id, 'the weakest blocker first');
  const none = victorians({ ...PANEL });
  callSteamKnight(none.h.b, 'p1', none.members);
  none.h.run(30);
  assert.equal(knightOf(none.h), null, 'no timer, nobody in danger: he never comes');
  assert.equal(timed.h.b.errors.length + none.h.b.errors.length, 0);
});

// ---- piece 2: the landing hit (decision B)
test('the landing hit: enemies within his block reach take its damage at touchdown and are pushed away; one further out is not', () => {
  const h = field({ panel: { ...PANEL, blockDist: 1.12, landDmg: 1, landForce: -1 } });
  const near = h.spawn('enemy_norm', { pos: [10, 6] });   // 1 tile right of where he lands (col 5, row 10), inside 1.12
  const far = h.spawn('enemy_norm', { pos: [10, 7] });    // 2 tiles: outside
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  const hp0 = near.hp, x0 = near.x, farHp = far.hp;
  // (spawnSteamKnight's own drop lands elsewhere at the same moment: this test's landing is the one at col 5)
  const at5 = (kind) => skFx(h, kind).filter((f) => f.x === 5);
  while (!at5('landingHit').length && h.b.time < 3) h.step();
  const [td] = at5('touchdown'), [lh] = at5('landingHit');
  assert.equal(td.r, 1.12, 'his block distance');
  assert.equal(lh.r, 1.12);
  assert.deepEqual(lh.targets, [near.id]);
  assert.equal(lh.reward, false);
  assert.ok(Math.abs(hp0 - near.hp - k.s.atk) < 1e-6 * k.s.atk + 1, `${hp0 - near.hp} = 1 x ATK`);
  assert.equal(far.hp, farHp, 'out of reach');
  h.run(1);
  // 微小力 −1 on a weight-1 enemy: 受力等级 −2, 0.12 tiles, away from him
  assert.ok(near.x - x0 > 0.1, `pushed away (${(near.x - x0).toFixed(3)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('no landing hit with its damage cleared', () => {
  const h = field({ panel: { ...PANEL, blockDist: 1.12, landForce: -1 } });
  const near = h.spawn('enemy_norm', { pos: [10, 6] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  const hp0 = near.hp;
  h.run(1);
  assert.equal(skFx(h, 'landingHit').length, 0);
  assert.equal(near.hp, hp0);
});

test('the Pile Driver cut at both ends: the charge clip ends at frame 131, the thrust starts at its frame 8, the strike that much sooner', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, pileDrawFrom: 1.5, pileDrawTo: 4.367, pileThrustFrom: 0.267 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  h.runUntil(() => k.blocking.includes(e), 5);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 10);
  const t0 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow', 6);
  const t1 = h.b.time;
  h.runUntil(() => k.mem.sk.zanHit, 2);
  const t2 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'fight', 4);
  const t3 = h.b.time, tick = 1 / 30 + 1e-9;
  assert.ok(Math.abs(t1 - t0 - (4.367 - 1.5)) <= tick, `the wind-up: 1.5 → 4.367 s of the charge clip (${(t1 - t0).toFixed(3)} s)`);
  assert.ok(Math.abs(t2 - t1 - (0.7 - 0.267)) <= tick, `the strike 0.433 s into the cut thrust (${(t2 - t1).toFixed(3)} s)`);
  assert.ok(Math.abs(t3 - t1 - (2.5 - 0.267)) <= tick, `the rest of the thrust clip (${(t3 - t1).toFixed(3)} s)`);
  const blow = h.events.find((x) => x[0] === 'fx' && x[1] === 'phase' && x[4]?.form === 'skBlow' && x[4]?.id === k.id);
  assert.equal(blow[4].lead, 0.267, 'the view starts the thrust clip at frame 8');
  const [ps] = skFx(h, 'pileStance');
  assert.ok(Math.abs(ps.castDur - (4.367 - 1.5 + 0.7 - 0.267)) < 1e-9 && ps.thrust === 0.267, `pileStance castDur ${ps.castDur}`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the Pile Driver falloff counts only the rest of its area, not the enemies he blocks: three held, the 1st beyond still takes 80 %', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 3, gaugeSec: 0, pileDrawFrom: 1.5, pileDrop: 0.2, pileMin: 0.2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const at = (key, dx, dy = 0) => { const e = h.spawn(key, { pos: [Math.round(k.y + dy), Math.min(10, Math.round(k.x + dx))] }); e.x = k.x + dx; e.y = k.y + dy; return e; };
  const held = [at('enemy_armored', 0.5), at('enemy_armored', 0.6), at('enemy_armored', 0.4, 0.3)];
  const b1 = at('enemy_norm', 1.6), b2 = at('enemy_norm', 2.6);
  h.runUntil(() => held.every((e) => k.blocking.includes(e)), 5);
  assert.ok(held.every((e) => k.blocking.includes(e)), 'he holds all three');
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  const share = (e) => skFx(h, 'zanHit').find((f) => f.target === e.id)?.k;
  assert.deepEqual([share(b1), share(b2)], [0.8, 0.6]);
  assert.deepEqual(held.map(share), [1, 1, 1]);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// ---- piece 4: the Pile Driver (decision D)
test('the Pile Driver: the draw cut to its last 3.5 s, one 3.75 ATK hit through his blocked enemy into the rest of its area with the L4 falloff', () => {
  // (2026-11-29, the user's "replace the current debuff … with fragile": no DEF crack of his own; the panel's debuff, Fragile)
  // (2026-11-29: the area is Ch'en's Chi Xiao - Unsheath range — his tile and 3 ahead in his lane — so `out`, 4 ahead, is not hit)
  const PILE = { pileDrawFrom: 1.5, pileDrop: 0.2, pileMin: 0.2, pilePierce: 0.5, blowDebuff: 1, debuffAmt: 0.3, debuffDur: 5 };
  const h = field({ panel: { ...PANEL, blockCnt: 1, ...PILE } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);   // the landing and its bunker are over
  const at = (key, dx) => { const e = h.spawn(key, { pos: [Math.round(k.y), Math.min(10, Math.round(k.x + dx))] }); e.x = k.x + dx; e.y = k.y; return e; };
  const held = at('enemy_armored', 0.6);   // blocked
  // the line: 1, 2 behind (the 1st armoured: the piercing and the crack reach the line too); out of reach
  const b1 = at('enemy_armored', 1.6), b2 = at('enemy_norm', 2.6), out = at('enemy_norm', 4.0);
  h.runUntil(() => k.blocking.includes(held), 5);
  const def0 = held.s.def;
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 10);
  const t0 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow', 6);
  // (2026-11-29, "W1: draw only": the draw shortens with his attack speed above his normal 200 — pressurized here)
  const want = 3.5 / Math.max(1, k.s.aspd / 200);
  assert.ok(Math.abs(h.b.time - t0 - want) < 2 / 30, `the draw: the clip from 1.5 s, ${(h.b.time - t0).toFixed(2)} s (want ${want.toFixed(2)})`);
  const st = h.events.find((e) => e[0] === 'fx' && e[1] === 'phase' && e[4]?.form === 'skStance' && e[4]?.lead === 1.5);
  assert.ok(st && st[4].dur === 5, 'the stance clip at its own length, started 1.5 s in');
  const hp = [held, b1, b2, out].map((e) => e.hp);
  h.runUntil(() => k.mem.sk.zanHit, 2);
  const A = k.s.atk * 3.75, got = [held, b1, b2, out].map((e, i) => hp[i] - e.hp);
  const near = (a, b) => Math.abs(a - b) < 1e-6 * A + 1;
  assert.ok(near(got[0], A - 400 * 0.5), `blocked: whole, half its DEF ignored (${got[0]} vs ${A - 200})`);
  assert.ok(near(got[1], 0.8 * A - 400 * 0.5), `1 passed: 80 %, half its DEF ignored too (${got[1]} vs ${0.8 * A - 200})`);
  assert.ok(near(got[2], 0.6 * A), `2 passed: 60 % (${got[2] / A})`);
  assert.equal(got[3], 0, 'beyond the reach');
  assert.ok(Math.abs(held.s.dmgTakenMul - 1.3) < 1e-6, `Fragile +30 % (${held.s.dmgTakenMul})`);
  assert.ok(Math.abs(b1.s.dmgTakenMul - 1.3) < 1e-6, `and the line's: every enemy hit (${b1.s.dmgTakenMul})`);
  assert.ok(Math.abs(out.s.dmgTakenMul - 1) < 1e-9, 'not one beyond the reach');
  assert.ok(Math.abs(held.s.def - def0) < 1e-6, 'no DEF crack of his own any more');
  const hits = skFx(h, 'zanHit');
  assert.deepEqual(hits.map((f) => [f.target, f.k, f.blocked]), [[held.id, 1, true], [b1.id, 0.8, false], [b2.id, 0.6, false]]);
  assert.equal(skFx(h, 'pileStance').length, 1);
  h.run(5.1);
  assert.ok(Math.abs(held.s.dmgTakenMul - 1) < 1e-9, 'the debuff wears off');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the Breakthrough Charge\'s blow breaks armour too: the same piercing and debuff as the Pile Driver', () => {
  const run = (panel) => {
    const h = field({ panel: { ...PANEL, blockCnt: 1, sideDamage: 0, dmgPerTile: 0, ...panel } });
    const t = h.spawn('enemy_armored', { pos: [10, 9] });   // DEF 400
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'dash', 20);
    // (the blow's own tick: a swing of his can land between the dash's start and the blow)
    let hp0 = t.hp;
    while (!skFx(h, 'impactHit').length && h.b.time < 60) { hp0 = t.hp; h.step(); }
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    // (the blow's own multiplier, from its event: 3.75 and the distance part)
    return { got: hp0 - t.hp, def: t.s.def, taken: t.s.dmgTakenMul, A: k.s.atk * skFx(h, 'impactHit')[0].scale };
  };
  const plain = run({}), broke = run({ pilePierce: 0.5, blowDebuff: 1, debuffAmt: 0.3, debuffDur: 5 });
  assert.ok(Math.abs(plain.got - (plain.A - 400)) < 1, `no piercing set: DEF whole (${plain.got} vs ${plain.A - 400})`);
  assert.ok(Math.abs(broke.got - (broke.A - 200)) < 1, `half its DEF ignored (${broke.got} vs ${broke.A - 200})`);
  assert.ok(Math.abs(broke.taken - 1.3) < 1e-6, `and Fragile +30 % after it (${broke.taken})`);
  // another of the panel's picks: DEF down 30 % (the old crack, now one of the game's statuses)
  const defDown = run({ blowDebuff: 5, debuffAmt: 0.3, debuffDur: 5 });
  assert.ok(Math.abs(defDown.def - 280) < 1e-6, `DEF down 30 % (${defDown.def})`);
});

/** The view's length of his swing clip at his attack speed (ai.js allyCastWindup's scale over Attack_A). */
const swingLen = (k) => { const a = k.def.attackAnim, max = Number.isFinite(a.maxScale) ? a.maxScale : 2.5; return a.dur * Math.min(max, Math.max(0.1, k.s.interval / a.dur)); };

test('his swing plays at its natural speed: never stretched slower than its clip, faster with high attack speed', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  assert.equal(k.def.attackAnim.maxScale, 1);
  assert.ok(Math.abs(swingLen(k) - 2) < 1e-9, `unpressurized (interval ${k.s.interval}): the 2 s clip at 1×`);
  h.b.addBuff(k, { key: 'test:fast', persist: true, mods: { aspd: 300 } });
  assert.ok(swingLen(k) < 2 - 1e-9, `very fast (interval ${k.s.interval}): quicker than its clip (${swingLen(k)})`);
});
/** Fight a blocked enemy until `kind` fires; returns what happened on the way. */
function swingThen(h, k, kind, before = () => {}, onCast = null) {
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  let casts = 0, strikes = 0, lastCast = k.lastCastAt, lastStrikeAt = -1, midSwing = false;
  h.b.on('hit', (c) => { if (c.source === k && c.dmg?.isAttack && c.target === e) { strikes++; lastStrikeAt = h.b.time; } });
  while (!skFx(h, kind).length && h.b.time < 60) {
    h.step();
    if (k.lastCastAt !== lastCast) { casts++; lastCast = k.lastCastAt; if (onCast && k.cast) onCast(casts); }
    if (before() && k.cast) midSwing = true;
  }
  return { fired: skFx(h, kind).length > 0, casts, strikes, lastStrikeAt, midSwing };
}

for (const fast of [false, true]) {
  test(`a leap due mid-swing is queued: the swing lands, plays out, no new swing, then he takes off${fast ? ' (attack speed +300)' : ''}`, () => {
    // (no gauge fill of its own: the test fills it to the reward mid-swing — his second swing's cast)
    const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0 } });
    const k = spawnSteamKnight(h.b, 'p1');
    if (fast) h.b.addBuff(k, { key: 'test:fast', persist: true, mods: { aspd: 300 } });
    h.run(12);
    // somewhere to leap to — put there after his entrance (2026-11-29: his entrance charge now reaches any target, at an
    // angle or around corners, and would have taken him to it)
    h.spawn('enemy_elite', { pos: [10, 9] });
    k.mem.sk.boosted = true;   // (Boost_A has its own test)
    const r = swingThen(h, k, 'leapUp', () => k.mem.sk.gauge >= 1, (n) => { if (n === 2) k.mem.sk.gauge = 1; });
    assert.ok(r.fired, 'he leapt');
    assert.ok(r.casts > 0, 'he was swinging before the leap');
    assert.ok(r.midSwing, 'the leap came due while a swing was in progress (the case under test)');
    assert.equal(r.casts, r.strikes, `no swing cut: ${r.casts} started, ${r.strikes} struck`);
    // off once the swing clip has played out at his speed — after its hit, never cut short, never a swing later
    const left = h.b.time - k.lastCastAt;
    assert.ok(Math.abs(left - swingLen(k)) <= 2 / 30 + 1e-9, `took off at the clip's end: ${left.toFixed(3)} s after the cast, clip ${swingLen(k).toFixed(3)} s`);
    assert.ok(h.b.time >= r.lastStrikeAt);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  });

  test(`the Pile Driver follows the same rule: the charging swing plays out, then the draw${fast ? ' (attack speed +300)' : ''}`, () => {
    const h = field({ panel: { ...PANEL, blockCnt: 1, pileDrawFrom: 1.5, gaugeSec: 0 } });
    const k = spawnSteamKnight(h.b, 'p1');
    if (fast) h.b.addBuff(k, { key: 'test:fast', persist: true, mods: { aspd: 300 } });
    h.run(12);
    const r = swingThen(h, k, 'pileStance');
    assert.ok(r.fired, 'the Pile Driver came');
    assert.equal(r.casts, 4, 'charged by 4 swings, no fifth');
    assert.equal(r.strikes, 4);
    const left = h.b.time - k.lastCastAt;
    assert.ok(Math.abs(left - swingLen(k)) <= 2 / 30 + 1e-9, `the draw at the clip's end: ${left.toFixed(3)} s after the cast, clip ${swingLen(k).toFixed(3)} s`);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  });
}

// ---- piece 3: one ranged attack per leap (decision C)
test('one ranged attack per leap: the entrance airstrike, then artillery leap, airstrike leap, alternating', () => {
  const { h, members } = victorians({ ...PANEL, entranceAfter: 1, airDmg: 0.5, airFall: 0.4, airPerWave: 2, artyDmg: 0.01, artyFall: 0.5 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  // (a full gauge whenever he is back to fighting: his own leap again and again)
  h.b.on('tick', () => { const k = knightOf(h); if (k && k.mem.sk.phase === 'fight') k.mem.sk.gauge = 1; });
  // each landing in order, with what came between it and the next: [air phases before it, arty phases after it]
  const seq = [];
  let last = null;
  h.b.on('tick', () => {
    const k = knightOf(h);
    const p = k?.mem.sk.phase;
    if (p && p !== last) { if (p === 'air' || p === 'arty' || p === 'drop' || p === 'leapUp') seq.push(p); last = p; }
  });
  h.run(105);   // entrance at 1 s, leaps 25 s and 70 s after he arrives
  const k = knightOf(h);
  assert.ok(k, 'called');
  // entrance: air → drop, no arty; leap 1: leapUp → drop → arty; leap 2: leapUp → air → drop, no arty
  assert.deepEqual(seq.slice(0, 8), ['air', 'drop', 'leapUp', 'drop', 'arty', 'leapUp', 'air', 'drop'], seq.join(' '));
  assert.notEqual(seq[8], 'arty', 'no artillery after the airstrike leap');
  assert.deepEqual(skFx(h, 'leapUp').map((f) => f.ranged).slice(0, 4), ['arty', 'air', 'arty', 'air']);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he turns: walking to an enemy on his left he faces left, and the snapshot publishes his facing (no moonwalk)', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 7; k.y = 10;   // mid-field, with room on both sides
  assert.equal(k.dir, 'RIGHT');
  const e = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) - 3] });
  e.x = k.x - 3; e.y = k.y;
  h.runUntil(() => k.moving, 10);
  h.step();
  assert.equal(k.dir, 'LEFT', 'facing the way he walks');
  const face = h.b.snapshot().face ?? [];
  assert.deepEqual(face.find((f) => f[0] === k.id), [k.id, -1], 'published for the view');
  // and back to the right for an enemy there, once he has dealt with this one
  e.hp = 0; h.b.kill(e);
  const r = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.min(10, Math.round(k.x) + 3)] });
  r.x = k.x + 3; r.y = k.y;
  h.runUntil(() => k.dir === 'RIGHT', 10);
  assert.equal(k.dir, 'RIGHT');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// ---- piece 5: the steam gauge (decision E: E5 + E2 + E6, the reward at 90 %)
test('the gauge event marks the zones as it fills: early from 50 %, reward from 90 %', () => {
  // (no dash speed: no leap, so it fills on; pressurized from 50 % only his landed swings feed it)
  const h = field({ panel: { ...PANEL, gaugeSec: 0.1, gaugeHit: 0.1, dashSpeed: undefined } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(1);
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  h.runUntil(() => k.mem.sk.gauge >= 0.95, 60);
  const g = skFx(h, 'gauge');
  assert.ok(g.some((x) => x.v < 0.5 && !x.early && !x.reward));
  assert.ok(g.some((x) => x.v >= 0.5 && x.v < 0.9 && x.early && !x.reward));
  assert.ok(g.some((x) => x.v >= 0.9 && x.early && x.reward === true));
  for (let i = 1; i < g.length; i++) assert.ok(g[i].v >= g[i - 1].v - 1e-9, `only rising here (${g[i - 1].v} → ${g[i].v})`);
});

test('the steam gauge: no gauge, no leap — the old timer is gone', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: undefined } });
  h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(60);
  assert.equal(skFx(h, 'leapUp').length, 0, 'no leap without steam');
  assert.equal(k.mem.sk.gauge, 0);
});

test('the steam gauge fills from his swings, hits taken and kills, once a swing; its event carries v, pips and the zones', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, gaugeHit: 0.1, gaugeHurt: 0.01, gaugeKill: 0.2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.mem.sk.boosted = true;   // (Boost_A has its own test)
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  const g0 = k.mem.sk.gauge;
  h.runUntil(() => k.mem.sk.attacks >= 1, 10);
  assert.ok(Math.abs(k.mem.sk.gauge - g0 - 0.1) < 1e-9, `one swing: +0.1 (${k.mem.sk.gauge})`);
  // a hit taken
  const g1 = k.mem.sk.gauge;
  h.b.dealDamage(e, k, { amount: 10, type: 'true' });
  assert.ok(Math.abs(k.mem.sk.gauge - g1 - 0.01) < 1e-9, 'a hit taken: +0.01');
  // a kill of his
  const g2 = k.mem.sk.gauge;
  e.hp = 1;
  h.runUntil(() => !e.alive, 10);
  assert.ok(k.mem.sk.gauge - g2 >= 0.2 - 1e-9, `a kill: +0.2 (${(k.mem.sk.gauge - g2).toFixed(3)})`);
  const g = skFx(h, 'gauge').at(-1);
  assert.ok(Math.abs(g.v - Math.round(k.mem.sk.gauge * 1000) / 1000) < 1e-9 && g.pips >= 1 && typeof g.early === 'boolean');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('on his own only at 100 %; a reward leap (90 %+) resets the gauge, gives back the steam above 90 % at the touchdown, pays no Charge, and holds his pressure through the overdrive', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: 0, leapCost: 0.15, chargeCost: 0.1, landDmg: 0.01, blockDist: 1.12, odDur: 2, odExtra: 0, odAspd: 100 } });
  h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.mem.sk.boosted = true;   // (pressurized: the lock has its own test)
  k.mem.sk.gauge = 0.97;
  h.run(2);
  assert.equal(skFx(h, 'leapUp').length, 0, 'not on his own below 100 % with nobody calling');
  k.mem.sk.gauge = 1;
  while (!skFx(h, 'leapUp').length && h.b.time < 40) h.step();
  const [up] = skFx(h, 'leapUp');
  assert.equal(up.why, 'full');
  assert.equal(up.reward, true);
  assert.equal(k.mem.sk.gauge, 0, 'the whole tank spent at take-off');
  assert.ok(k.mem.sk.boosted, 'his pressure held');
  assert.equal(skFx(h, 'vent').length, 0, 'no vent at take-off (it would end his Boost look)');
  while (skFx(h, 'touchdown').length < 2 && h.b.time < 60) h.step();
  const td = skFx(h, 'touchdown').at(-1);
  assert.equal(td.reward, true);
  assert.ok(Math.abs(td.overflow - 0.1) < 1e-9, `the 10 % above 90 % (${td.overflow})`);
  assert.ok(Math.abs(k.mem.sk.gauge - 0.1) < 1e-9, `refunded at the touchdown (${k.mem.sk.gauge})`);
  assert.equal(skFx(h, 'landingHit').at(-1).reward, true);
  while (!skFx(h, 'dashStart').length && h.b.time < 60) h.step();
  assert.ok(Math.abs(k.mem.sk.gauge - 0.1) < 1e-6, `no Breakthrough Charge cost (${k.mem.sk.gauge})`);
  assert.ok(k.mem.sk.boosted, 'still pressurized: held through the sequence');
  while (!skFx(h, 'overdrive').length && h.b.time < 80) h.step();
  assert.ok(k.mem.sk.boosted, 'and through the overdrive');
  while (!skFx(h, 'vent').length && h.b.time < 90) h.step();
  const [v] = skFx(h, 'vent');
  assert.equal(v.why, 'overdrive');
  assert.ok(Math.abs(v.left - 0.1) < 1e-9, `he keeps the steam he has (${v.left})`);
  assert.equal(k.mem.sk.boosted, false, 'the pressure released once the overdrive is over');
  assert.equal(k.findBuff('sk:boosted'), null);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/** A leap's landing at (10, 5), a reward one with `overflow` (steam above 90 %) or not; what the touchdown did. */
function rewardLanding(overflow, panel = {}) {
  const h = field({ panel: { ...PANEL, gaugeSec: 0, landDmg: 1, landForce: -1, blockDist: 1.12, rewardDmg: 2, rewardReach: 1.5, rewardForce: 0, odDur: 5, odExtra: 5, odAspd: 100, ...panel } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e = h.spawn('enemy_norm', { pos: [10, 6] });
  e.x = 6.5; e.y = 10;   // 1.5 tiles off: past his block distance (1.12), inside 1.5 × it (1.68)
  const hp0 = e.hp, aspd0 = k.s.aspd ?? 0, ends0 = skFx(h, 'bunkerEnd').length;
  k.mem.sk.rewardLeap = overflow == null ? null : { overflow };
  k.mem.sk.beginLanding(5, 10, [0, 1], true, 'stance');
  while (!skFx(h, 'touchdown').some((f) => f.x === 5) && h.b.time < 40) h.step();
  h.step();
  const hit = hp0 - e.hp, atTouchdown = skFx(h, 'overdrive').length, odTouchdown = skFx(h, 'overdrive')[0] ?? null;
  // (the overdrive is on from the touchdown, paused through the landing's sequence: back to fighting at its bunkerEnd)
  while (skFx(h, 'bunkerEnd').length <= ends0 && h.b.time < 60) h.step();
  const end = h.b.time;
  h.step();
  const td = skFx(h, 'touchdown').at(-1), od = skFx(h, 'overdrive').at(-1) ?? null;
  const r = { h, k, td, od, hit, atTouchdown, odTouchdown, end, aspd: (k.s.aspd ?? 0) - aspd0, buff: k.findBuff('sk:overdrive') };
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  return r;
}

test('R3: a reward landing hits harder and wider than a normal one', () => {
  const plain = rewardLanding(null), reward = rewardLanding(0);
  assert.ok(Math.abs(plain.td.r - 1.12) < 1e-9 && Math.abs(reward.td.r - 1.68) < 1e-9, `reach ${plain.td.r} → ${reward.td.r}`);
  assert.equal(plain.hit, 0, 'a normal landing does not reach 1.5 tiles');
  assert.ok(Math.abs(reward.hit - 2 * reward.k.s.atk) < 1e-6, `2 × the landing damage (${reward.hit})`);
  assert.equal(reward.td.reward, true);
});

test('R5: overdrive from a reward touchdown, paused through the landing\'s sequence; 5 s at 90 % up to 10 s at 100 %, faster attacks; none after a normal landing', () => {
  assert.equal(rewardLanding(null).od, null);
  const at90 = rewardLanding(0), at95 = rewardLanding(0.05), at100 = rewardLanding(0.1);
  assert.deepEqual([at90.od.dur, at95.od.dur, at100.od.dur], [5, 7.5, 10]);
  // (the user, 2026-11-29: "his overdrive gauge and glow isnt on until he finished to boost … the scripted sequences
  // dont drain it, like how pile driver is"): on at the touchdown, its clock paused until he is back to his swings
  assert.ok(at100.atTouchdown >= 1, 'on at the touchdown');
  assert.equal(at100.odTouchdown?.paused, true, 'paused through the landing\'s sequence');
  assert.equal(at100.odTouchdown?.dur, 10, 'none of it spent before he fights');
  assert.ok(at100.buff, 'the overdrive buff is on, back to fighting');
  assert.equal(at100.buff.mods.aspd, 100);
  // its clock runs only in his swings: 10 s of fighting, however long a Pile Driver (or any sequence) takes
  const { h, k } = at100;
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  k.mem.sk.zanReady = true;
  let running = 0, piling = 0;
  while (k.findBuff('sk:overdrive') && h.b.time < 120) {
    const fighting = k.mem.sk.phase === 'fight', inPile = k.mem.sk.phase === 'zan' || k.mem.sk.phase === 'zanBlow';
    h.step();
    if (fighting) running += 1 / 30; else if (inPile) piling += 1 / 30;
  }
  assert.ok(piling > 3, `a Pile Driver played during it (${piling.toFixed(2)} s)`);
  assert.ok(Math.abs(running - 10) <= 2 / 30 + 1e-9, `10 s of it in his swings (${running.toFixed(3)} s)`);
  const marks = skFx(h, 'overdrive').map((f) => f.paused);
  assert.ok(marks.includes(true) && marks.at(-1) === false, `paused and resumed (${marks})`);
  // (its end releasing a reward leap's held pressure: the reward leap test; this landing had no take-off to hold it)
  assert.equal(rewardLanding(0.1, { odDur: undefined }).od, null, 'no time set: no overdrive');
});

test('pressurized he burns steam only idle or walking, and loses his pressure at 0 %', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, gaugeDrain: 0.1 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  k.mem.sk.gauge = 0.6;
  while (!skFx(h, 'boost').length && h.b.time < 30) h.step();
  h.run(1.5);
  const g0 = k.mem.sk.gauge;
  h.run(3);
  assert.ok(k.mem.sk.gauge >= g0 - 1e-9, `fighting: no drain (${g0} → ${k.mem.sk.gauge})`);
  e.hp = 0; h.b.kill(e);   // nobody left: idle, once what he is doing (a swing, a Pile Driver) is over
  h.runUntil(() => k.mem.sk.phase === 'fight' && !k.cast, 15);
  h.step();
  const g1 = k.mem.sk.gauge;
  h.run(2);
  // idle: 10 % a second (from the first idle tick: his swing in progress ends first)
  const burnt = g1 - k.mem.sk.gauge;
  assert.ok(burnt > 0.1 && burnt <= 0.2 + 1e-9, `idle: up to 10 % a second (${g1} → ${k.mem.sk.gauge})`);
  while (!skFx(h, 'vent').length && h.b.time < 60) h.step();
  const [v] = skFx(h, 'vent');
  assert.equal(v.why, 'empty');
  assert.equal(k.mem.sk.gauge, 0);
  assert.equal(k.findBuff('sk:boosted'), null, 'the pressure is gone');
  assert.equal(k.mem.sk.boosted, false);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('from 50 %, a Victorian in danger elsewhere calls him early (onto them); below 50 % nobody does', () => {
  const { h, horn, members } = victorians({ ...PANEL, gaugeSec: 0, entranceAfter: 0.5 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  h.runUntil(() => knightOf(h) && knightOf(h).mem.sk.phase === 'fight', 15);
  const k = knightOf(h);
  k.mem.sk.boosted = true;
  // he stands on Vina's tile (the timer's pick: nobody blocks, all full: the nearest the blue box... any); move him away
  k.x = 8; k.y = 10;
  horn.hp = horn.s.maxHp * 0.3;
  k.mem.sk.gauge = 0.45;
  h.run(2);
  assert.equal(skFx(h, 'leapUp').length, 0, 'below 50 %: he stays');
  k.mem.sk.gauge = 0.55;
  while (!skFx(h, 'leapUp').length && h.b.time < 60) h.step();
  assert.equal(skFx(h, 'leapUp')[0].why, 'need');
  while (!skFx(h, 'touchdown').filter((f) => f.y === 9 && f.x === 3).length && h.b.time < 60) h.step();
  assert.ok(skFx(h, 'touchdown').some((f) => f.y === 9 && f.x === 3), "onto Horn's tile");
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// (2026-11-29, the user: "his artillery shots should face the direction of his main target, back then, I asked for it to
// always face right cause the shell gets detached" — this test asserted the old always-right rule and follows the new one)
test('he fires the artillery facing his main target; with no enemy, the field\'s way', () => {
  const arty = (pos, dir0) => {
    const h = field({ panel: { ...PANEL, gaugeSec: 0, artyDmg: 1 } });
    const k = spawnSteamKnight(h.b, 'p1');
    h.run(12);
    if (pos) h.spawn('enemy_elite', { pos });
    k.dir = dir0;
    k.mem.sk.beginLanding(6, 10, [0, -1], true, 'arty');
    h.runUntil(() => k.mem.sk.phase === 'arty', 5);
    assert.equal(k.mem.sk.phase, 'arty');
    const dirs = new Set();
    while (k.mem.sk.phase === 'arty' && h.b.time < 60) { dirs.add(k.dir); h.step(); }
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return [...dirs];
  };
  assert.deepEqual(arty([10, 3], 'RIGHT'), ['LEFT'], 'its target on his left: he faces left');
  assert.deepEqual(arty([10, 9], 'LEFT'), ['RIGHT'], 'on his right: right');
  assert.deepEqual(arty(null, 'LEFT'), ['RIGHT'], 'no enemy: the field\'s way');
});

test('he only lands where a melee operator could stand: a Victorian on a walkway floor gets him on the tile beside her', () => {
  const { h, horn, members } = victorians({ ...PANEL, gaugeSec: 0, entranceAfter: 0.5 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  h.runUntil(() => knightOf(h) && knightOf(h).mem.sk.phase === 'fight', 15);
  const k = knightOf(h);
  k.mem.sk.boosted = true;
  k.x = 8; k.y = 10;
  // Horn's tile (9, 3) made a `tile_floor` (act1autochess_m03's raised walkway): walkable, LOW, but no operator goes there
  const i = 9 * COLS + 3, floor = { ...h.b.grid.tiles[i], key: 'tile_floor', build: 'NONE' };
  h.b.grid.tiles[i] = floor;
  assert.equal(h.b.grid.blockable(9, 3), false);
  horn.hp = horn.s.maxHp * 0.3;
  k.mem.sk.gauge = 0.55;
  while (!skFx(h, 'leapUp').length && h.b.time < 60) h.step();
  assert.equal(skFx(h, 'leapUp')[0]?.why, 'need');
  const n0 = skFx(h, 'touchdown').length;
  while (skFx(h, 'touchdown').length <= n0 && h.b.time < 80) h.step();
  const td = skFx(h, 'touchdown').at(-1);
  assert.ok(!(td.y === 9 && td.x === 3), `not on the walkway floor (${td.x},${td.y})`);
  assert.ok(h.b.grid.blockable(td.y, td.x), 'on ground a melee operator could stand on');
  assert.ok(Math.hypot(td.x - 3, td.y - 9) <= 1.5, `beside Horn (${td.x},${td.y})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a knocked-out Victorian calls no rescue leap (only his entrance): there is nobody left to protect', () => {
  const { h, horn, mint, members } = victorians({ ...PANEL, gaugeSec: 0, entranceAfter: 0.5 });
  h.spawn('enemy_elite', { pos: [10, 9] });
  callSteamKnight(h.b, 'p1', members);
  h.runUntil(() => knightOf(h) && knightOf(h).mem.sk.phase === 'fight', 15);
  const k = knightOf(h);
  k.mem.sk.boosted = true;
  k.x = 8; k.y = 10;
  h.b.kill(horn);
  assert.ok(h.b.isDown(horn));
  k.mem.sk.gauge = 0.6;
  h.run(4);
  assert.equal(skFx(h, 'leapUp').length, 0, 'Horn is down: no leap for her');
  mint.hp = mint.s.maxHp * 0.3;   // a living one in danger still calls him
  while (!skFx(h, 'leapUp').length && h.b.time < 60) h.step();
  assert.equal(skFx(h, 'leapUp')[0]?.why, 'need');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('Boost_A locks his leaps: a leap ready before this cycle\'s Boost_A waits for it — boost first, then the leap', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const at = {};
  k.mem.sk.gauge = 0.95;   // the reward leap is ready, and he has not boosted this cycle
  while (!skFx(h, 'leapUp').length && h.b.time < 40) {
    h.step();
    if (at.boost == null && skFx(h, 'boost').length) at.boost = h.b.time;
  }
  at.leap = h.b.time;
  assert.ok(at.boost != null, 'Boost_A first');
  assert.ok(at.leap - at.boost >= 1 - 1e-9, `then the leap, after its 1 s (${(at.leap - at.boost).toFixed(2)} s)`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/**
 * Threat prioritization: he holds `held` walkers (route 1, from the far corner) with his block count `blockCnt`; `threat`
 * walkers come down route 0 (row 9) toward the blue box at column 2 [test/helpers/battleHarness.js flatRoutes]. Returns
 * the first leap (or null) and where he came down.
 */
function stayOrGo({ held = [], threat = [], blockCnt = 1, secs = 6, gauge = 0.6, from = [9, 7], at = [12, 9], routes = undefined, heldFrom = null }) {
  const walker = (key, hp) => enemyRec({ key, hp, speed: 0.3, def: 0 });
  const h = makeBattle({ defs: { enemies: { ...ENEMIES, enemy_strong: walker('enemy_strong', 1e7), enemy_weak: walker('enemy_weak', 2e6) } }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, blockCnt, gaugeSec: 0 } }, units: [], enemies: [], ...(routes ? { routes } : {}) });
  h.step();
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = at[1]; k.y = at[0];
  k.mem.sk.boosted = true;
  // (`heldFrom`: [route, row, col] where his own start; default route 1 from its start)
  const mine = held.map((key) => h.spawn(key, heldFrom ? { routeIndex: heldFrom[0], pos: [heldFrom[1], heldFrom[2]] } : { routeIndex: 1, pos: [12, 10] }));
  h.runUntil(() => mine.every((e) => k.blocking.includes(e)), 10);
  assert.ok(mine.every((e) => k.blocking.includes(e)), 'he holds his enemies');
  const coming = threat.map((key) => h.spawn(key, { routeIndex: 0, pos: from }));
  k.mem.sk.gauge = gauge;
  const t0 = h.b.time;
  while (!skFx(h, 'leapUp').length && h.b.time < t0 + secs) h.step();
  const leap = skFx(h, 'leapUp')[0] ?? null;
  let down = null;
  // (the leap's own landing: the touchdowns before it are his first drop at the spawn)
  const tds0 = skFx(h, 'touchdown').length;
  if (leap) { while (skFx(h, 'touchdown').length <= tds0 && h.b.time < t0 + secs + 20) h.step(); down = skFx(h, 'touchdown')[tds0] ?? null; }
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  return { leap, down, coming };
}

test('threat: an enemy nobody stops on its way to the blue box calls him off one that never leaks; he lands ahead of it', () => {
  const r = stayOrGo({ held: ['enemy_armored'], threat: ['enemy_strong'] });   // (his held enemy stands still: it never leaks)
  assert.equal(r.leap?.why, 'threat');
  assert.equal(r.down.y, 9, 'on its row');
  assert.ok(r.down.x < 7, `between it and the blue box (${r.down.x})`);
});

test('threat: never onto the blue box, even for one two tiles from it; and no hop to where he already is', () => {
  // (the blue box is at row 9, column 2; the threat walks row 9 toward it. Two tiles out the old spot, "ahead of it",
  // was the box tile itself; one tile out it is past any spot before he is down, so he would stay)
  const close = stayOrGo({ threat: ['enemy_strong'], from: [9, 4] });
  assert.equal(close.leap?.why, 'threat');
  assert.ok(!(close.down.y === 9 && close.down.x === 2), `not on the box tile (${close.down.x},${close.down.y})`);
  const beside = stayOrGo({ threat: ['enemy_strong'], from: [9, 5], at: [9, 4] });   // he is one tile ahead of it
  assert.equal(beside.leap, null, 'already there: he fights where he stands');
});

test('threat: lives first — he stays when letting his own go would leak more than the threat', () => {
  // (2026-11-29, the user's "Yes, leave them": the threat leap now lands just before the blue box, where every walker of
  // the test field passes, so it caught his own again there and going no longer leaked more. His own walk to a second box
  // here (route 1 to row 12): leaving them still lets them through)
  const routes = [
    { motion: 'WALK', start: [9, 10], end: [9, 2], checkpoints: [] },
    { motion: 'WALK', start: [12, 10], end: [12, 2], checkpoints: [] },
    { motion: 'FLY', start: [9, 10], end: [9, 2], checkpoints: [] },
    { motion: 'FLY', start: [12, 10], end: [12, 2], checkpoints: [] },
  ];
  const r = stayOrGo({ held: ['enemy_strong', 'enemy_strong'], threat: ['enemy_strong'], blockCnt: 2, routes });
  assert.equal(r.leap, null);
});

test('threat: equal lives, strength decides — he goes for a strong threat, stays for a weak one', () => {
  const strong = stayOrGo({ held: ['enemy_weak'], threat: ['enemy_strong'] });
  assert.equal(strong.leap?.why, 'threat', 'lets a weak one go for a strong one');
  const weak = stayOrGo({ held: ['enemy_strong'], threat: ['enemy_weak'] });
  assert.equal(weak.leap, null, 'keeps a strong one over a weak one');
});

test('his walk: the official base move speed 0.5 + his own 0.3, 0.4 tiles/s; boosted 0.55 tiles/s (the user\'s numbers)', () => {
  // (the game data, not a test record: the official enemy_1533_stmkgt moveSpeed 0.5 [src: data/enemies.json])
  const h = makeBattle({ timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, gaugeSec: 0 } }, units: [], enemies: [] });
  h.step();
  const k = spawnSteamKnight(h.b, 'p1');
  h.step();
  assert.equal(k.base.moveSpeed, 0.5, 'the official base');
  const tiles = (u) => Math.round(u.s.moveSpeed * 0.5 * 1000) / 1000;   // × MOVE_SCALE 0.5 [src: server/sim/constants.js]
  assert.equal(tiles(k), 0.4);
  h.b.addBuff(k, { key: 'sk:boosted', persist: true, mods: { moveFlat: 0.3 } });   // (the Boost's step, as the pressurized buff)
  assert.equal(tiles(k), 0.55);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('pressurized (Boost_A to 0 %): +100 attack speed (his second form\'s), 30 % less damage taken, +1 block, the Pile Driver charging double', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 2, gaugeSec: 0, gaugeDrain: 0.5 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  h.spawn('enemy_elite', { pos: [10, 9] });   // somewhere to leap to (after his entrance: its charge would reach it now)
  const iv0 = k.s.interval, block0 = k.s.blockCnt;
  const hurt = () => { const hp = k.hp; h.b.dealDamage(null, k, { amount: 1000, type: 'true' }); const d = hp - k.hp; k.hp = k.s.maxHp; return d; };
  const d0 = hurt();
  k.mem.sk.gauge = 0.6;
  while (!skFx(h, 'boost').length && h.b.time < 30) h.step();
  assert.ok(skFx(h, 'boost').length, 'boosted');
  // the Boost's +100 is his from spawn; pressurized adds his second form's +100: 200 → 300 attack speed
  assert.ok(Math.abs(k.s.interval - iv0 * 2 / 3) < 1e-9, `second form's +100 attack speed (${iv0} → ${k.s.interval})`);
  assert.equal(k.s.blockCnt, block0 + 1, 'B5: +1 block');
  assert.ok(Math.abs(hurt() - d0 * 0.7) < 1e-6, 'B1: 30 % less damage taken');
  // B4: a landed swing charges the Pile Driver by 2
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  const a0 = k.mem.sk.attacks;
  h.runUntil(() => k.mem.sk.attacks > a0, 10);
  assert.equal(k.mem.sk.attacks - a0, 2, 'B4: double charge');
  // all gone with the pressure: nobody left, he burns his steam down to 0
  e.hp = 0; h.b.kill(e);
  while (!skFx(h, 'vent').length && h.b.time < 80) h.step();
  assert.ok(Math.abs(k.s.interval - iv0) < 1e-9 && k.s.blockCnt === block0, 'back to unpressurized at 0 %');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he stays pressurized after a leap\'s landing, and only leaps when he can pay for the leap and its Breakthrough Charge', () => {
  const h = field({ panel: { ...PANEL, gaugeSec: 0, leapCost: 0.15, chargeCost: 0.1 } });
  h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.mem.sk.gauge = 1;
  // the leap, then its touchdown (the first touchdown is the spawn's)
  while (!skFx(h, 'leapUp').length && h.b.time < 60) h.step();
  while (skFx(h, 'touchdown').length < 2 && h.b.time < 60) h.step();
  assert.ok(k.findBuff('sk:boosted'), 'still pressurized on the ground');
  assert.equal(skFx(h, 'vent').length, 0, 'nothing vented: he still has steam');
  // too little for leap + charge: no leap, even at a need
  k.mem.sk.gauge = 0.2;
  assert.equal(k.mem.sk.boosted, true);
  h.run(5);
  assert.equal(skFx(h, 'leapUp').length, 1, 'no second leap he cannot pay for');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('Boost_A at 50 %: once a cycle, after the swing in progress, his swings held for its 1 s', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, gaugeDrain: 0.5 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const len0 = swingLen(k);   // his swing at his unboosted speed (the boost doubles it: B2)
  const r = swingThen(h, k, 'boost', () => k.mem.sk.gauge >= 0.5, (n) => { if (n === 2) k.mem.sk.gauge = 0.6; });
  assert.ok(r.fired, 'Boost_A played');
  assert.equal(r.casts, r.strikes, 'no swing cut');
  assert.ok(Math.abs(h.b.time - k.lastCastAt - len0) <= 2 / 30 + 1e-9, 'after the swing played out');
  const [b] = skFx(h, 'boost');
  assert.equal(b.dur, 1);
  const t0 = h.b.time, c0 = k.lastCastAt;
  h.run(0.95);
  assert.equal(k.lastCastAt, c0, 'no swing while it plays');
  h.run(10);
  assert.equal(skFx(h, 'boost').length, 1, 'once a cycle');
  assert.ok(k.lastCastAt > t0, 'he swings again after it');
  // boosted: the Boost's +0.3 move speed once more until the vent (the user: 0.4 tiles/s unboosted, 0.55 boosted —
  // (0.5 + 0.3 [+ 0.3]) × MOVE_SCALE 0.5; this test's data has no base speed for him, so the step is checked)
  const boosted = k.s.moveSpeed;
  for (const f of h.b.enemies) { f.hp = 0; h.b.kill(f); }   // nobody left: he burns his steam down
  while (!skFx(h, 'vent').length && h.b.time < 80) h.step();
  assert.ok(Math.abs(boosted - k.s.moveSpeed - 0.3) < 1e-9, `boosted ${boosted}, after losing the pressure ${k.s.moveSpeed}`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// ---- the preview fixes (the user, 2026-11-28, on the round 13 link)

test('one swing charges the Pile Driver once, however many enemies it hits', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 2, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e1 = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  const e2 = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x) - 1] });
  e1.x = k.x + 0.6; e1.y = k.y; e2.x = k.x - 0.6; e2.y = k.y;
  const a0 = k.mem.sk.attacks, hp1 = e1.hp, hp2 = e2.hp;
  h.runUntil(() => e1.hp < hp1 && e2.hp < hp2, 20);
  assert.ok(e1.hp < hp1 && e2.hp < hp2, 'one swing hit both');
  assert.equal(k.mem.sk.attacks - a0, 1);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/** The Pile Driver on one blocked enemy `dx` tiles off him along his row; where it ends, its HP, the wall hits. */
function pileOn(dx, { at = null, panel = {} } = {}) {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2, ...panel } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  if (at != null) k.x = at;
  const e = h.spawn('enemy_norm', { pos: [Math.round(k.y), Math.round(k.x + dx)] });
  e.x = k.x + dx; e.y = k.y;
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  const x0 = e.x, hp0 = e.hp;
  h.run(0.2);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  return { k, e, x0, hit: hp0 - e.hp, walls: skFx(h, 'wallHit').length };
}

// (2026-11-29, U1 — the user: "i want U1": every push straight away from him, toward the blue box too; these Pile Driver
// tests asserted the old "box side only takes the hit" rule and now follow U1)
test('P1: the Pile Driver pushes the way he aims, either way, the blue box side too', () => {
  // (the field's blue box is at column 2 [test/helpers/battleHarness.js flatRoutes])
  const front = pileOn(0.6, { at: 5 });
  assert.ok(front.e.x > front.x0 + 1, `away from the box: pushed on (${front.x0} → ${front.e.x})`);
  const behind = pileOn(-0.6, { at: 5 });
  assert.ok(behind.e.x < behind.x0 - 1, `his box side: pushed toward the box (${behind.x0} → ${behind.e.x})`);
  assert.ok(behind.e.hp < behind.e.s.maxHp, 'and hit');
});

test('a push a wall cuts short hurts: the wall hit, physical, only with the panel value', () => {
  const free = pileOn(0.6, { at: 5, panel: { wallDmg: 1 } });
  assert.equal(free.walls, 0, 'room to slide: no wall hit');
  const walled = pileOn(0.6, { at: 9, panel: { wallDmg: 1 } });   // the field's edge 1.5 tiles on
  assert.equal(walled.walls, 1);
  const none = pileOn(0.6, { at: 9, panel: { wallDmg: undefined } });
  assert.equal(none.walls, 0);
  assert.ok(walled.hit > none.hit + 1, `the wall hit hurt (${walled.hit} vs ${none.hit})`);
});

/** A landing at (row, col) facing right; the first Breakthrough Charge after it: its target and direction. */
function chargeFrom(row, col, place) {
  const defs = {
    ...ENEMIES,
    enemy_tank: enemyRec({ key: 'enemy_tank', hp: 1e7, speed: 0, def: 0 }),                       // a normal one, very tough
    enemy_frail_elite: enemyRec({ key: 'enemy_frail_elite', rank: 'ELITE', hp: 1e5, speed: 0, def: 0 }),
    enemy_crawler: enemyRec({ key: 'enemy_crawler', hp: 1e5, speed: 0.02, def: 0 }),             // walking to the box
  };
  const h = makeBattle({ defs: { enemies: defs }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, gaugeSec: 0 } }, units: [], enemies: [] });
  h.step();
  const foes = place(h);
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(col, row, [0, 1]);
  let before = null;   // his facing the tick before the launch
  while (!skFx(h, 'dashStart').length && h.b.time < 30) { before = k.dir; h.step(); }
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  const [s] = skFx(h, 'dashStart');
  return { s, foes, before, target: s ? h.b.enemies.find((e) => e.id === s.target) : null };
}

test('he faces the way he will charge while he winds up: the launch turns nothing', () => {
  const r = chargeFrom(10, 6, (h) => ({ left: h.spawn('enemy_tank', { pos: [10, 3] }) }));   // (he lands facing right)
  assert.equal(r.before, 'LEFT');
});

test('P1: the Pile Driver pushes the way he aims on his box side too, the one he holds and the one beyond', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2, pileDrop: 0.2, pileMin: 0.2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 6;
  const held = h.spawn('enemy_norm', { pos: [Math.round(k.y), 5] }), far = h.spawn('enemy_norm', { pos: [Math.round(k.y), 4] });
  held.x = k.x - 0.6; held.y = k.y; far.x = k.x - 2; far.y = k.y;   // (the blue box is to the left, column 2)
  h.runUntil(() => k.blocking.includes(held), 5);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  const farX = far.x, heldX = held.x;
  h.run(0.2);
  assert.ok(held.x < heldX - 0.5, `the held one pushed away from him, toward the box (${heldX} → ${held.x}, he is at ${k.x})`);
  assert.ok(far.x < farX - 0.5, `the farther one too (${farX} → ${far.x})`);
  const hit = skFx(h, 'zanHit').map((f) => f.target);
  assert.ok(hit.includes(held.id) && hit.includes(far.id), 'both were hit');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// (the user, 2026-11-29: the Pile Driver aims up, down, left or right — "A": his body keeps its left / right clip — and
// strikes Ch'en's Chi Xiao - Unsheath range turned that way; his reach is his tile and the 8 around it)
test('A: a target straight above him — the Pile Driver aims up, strikes Ch\'en\'s area that way and pushes up; his body stays left or right', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2, pileDrop: 0.2, pileMin: 0.2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 6; k.y = 9;   // (the field's ground: rows 9-12, columns 3-10)
  const at = (dr, dc) => { const e = h.spawn('enemy_norm', { pos: [9 + dr, 6 + dc] }); e.x = 6 + dc; e.y = 9 + dr; return e; };
  // up is +row (dir.js); the area turned up: his column rows +0..+3, and columns 5 / 7 at rows +0..+1
  const t = at(1, 0), side = at(1, 1), far = at(3, 0), out = at(3, 1);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  assert.equal(k.mem.sk.pileAim, 'UP', 'aimed up');
  assert.ok(k.dir === 'LEFT' || k.dir === 'RIGHT', `his body keeps a left / right facing (${k.dir})`);
  const share = (e) => skFx(h, 'zanHit').find((f) => f.target === e.id)?.k;
  assert.deepEqual([share(t), share(side), share(far), share(out)], [1, 0.8, 0.6, undefined]);
  const tx = t.x, ty = t.y;
  h.run(0.2);
  assert.ok(t.y > ty + 0.5 && Math.abs(t.x - tx) < 0.05, `pushed straight up (${tx},${ty} → ${t.x},${t.y})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('F2: the Pile Driver\'s aim turns with him through the wind-up — what he holds moves to his left, the stake strikes left', () => {
  // (the user, 2026-11-29: "tick 4277, why he facing left during the pile driver release but the gunshatter behind him get pushed?")
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 6; k.y = 10;
  const at = (dx) => { const e = h.spawn('enemy_norm', { pos: [10, Math.round(6 + dx)] }); e.x = 6 + dx; e.y = 10; return e; };
  const held = at(0.6), left = at(-1), right = at(2);
  h.runUntil(() => k.blocking.includes(held), 5);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 10);
  assert.equal(k.mem.sk.pileAim, 'RIGHT', 'aimed right as he commits');
  held.x = 5.5;   // what he holds is now on his left
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  assert.equal(k.dir, 'LEFT');
  assert.equal(k.mem.sk.pileAim, 'LEFT', 'the aim turned with him');
  const hit = skFx(h, 'zanHit').map((f) => f.target);
  assert.ok(hit.includes(left.id) && !hit.includes(right.id), `the stake went left (hit ${hit}; left ${left.id}, right ${right.id})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he blocks before he swings: a free enemy standing on a diagonal 1.3 tiles off — he walks in and blocks it', () => {
  // (the user, 2026-11-29: "he doesn't move to block enemies anymore" — in his 9-tile reach he swung at it from where he stood)
  const h = field({ panel: { ...PANEL, blockCnt: 2, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 6; k.y = 10;
  const e = h.spawn('enemy_norm', { pos: [11, 7] });
  e.x = 6.9; e.y = 10.9;   // 1.27 tiles off, its tile the diagonal one: in his range
  h.runUntil(() => k.blocking.includes(e), 8);
  assert.ok(k.blocking.includes(e), `blocked (he is at ${k.x.toFixed(2)},${k.y.toFixed(2)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// (the user, 2026-11-29: interception — he steps onto the path of an enemy walking to the blue box, ahead of it, only
// where he gets first; one that would leak anywhere he can win the race, one someone else would block within his 9 tiles)
function interceptField(speed) {
  const defs = { ...ENEMIES, enemy_walker: enemyRec({ key: 'enemy_walker', hp: 1e6, speed, def: 0 }) };
  const h = makeBattle({ defs: { enemies: defs }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, blockCnt: 2, gaugeSec: 0 } }, units: [], enemies: [] });
  h.step();
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  // (its path: (12,10) (12,9) (11,8) (11,7) (11,6) (10,5) (10,4) (9,3) to the blue box at (9,2) — 1.41 tiles from him at
  // (12,5) at the closest, never into contact: only an interception blocks it)
  k.x = 5; k.y = 12;
  const e = h.spawn('enemy_walker', { routeIndex: 1 });
  return { h, k, e };
}

test('interception: a slow walker heading for the blue box past him 1.4 tiles off, nobody else in its way — he steps across and blocks it', () => {
  const { h, k, e } = interceptField(0.4);
  h.runUntil(() => k.blocking.includes(e), 30);
  assert.ok(k.blocking.includes(e), `blocked (he is at ${k.x.toFixed(2)},${k.y.toFixed(2)}; it at ${e.x.toFixed(2)},${e.y.toFixed(2)})`);
  assert.ok(e.x > 3, `before it got past him toward the box (${e.x.toFixed(2)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('interception: a walker too fast for him to beat to its path — he does not chase it', () => {
  const { h, k, e } = interceptField(6);
  const x0 = k.x, y0 = k.y;
  h.runUntil(() => e.x < 4 || !e.alive, 10);
  assert.ok(!k.blocking.includes(e), 'not blocked');
  assert.ok(Math.hypot(k.x - x0, k.y - y0) < 0.6, `he did not run after it (moved ${Math.hypot(k.x - x0, k.y - y0).toFixed(2)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('his reach is his tile and the 8 around it: one on a diagonal tile 1.8 tiles off is struck from where he stands', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 6; k.y = 10;
  const e = h.spawn('enemy_norm', { pos: [11, 7] });
  e.x = 7.3; e.y = 11.2;   // its tile is the diagonal one; 1.77 tiles off (out of the old 1.5)
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  assert.ok(Math.abs(k.x - 6) < 0.05 && Math.abs(k.y - 10) < 0.05, `he did not walk (${k.x},${k.y})`);
  assert.ok(skFx(h, 'zanHit').some((f) => f.target === e.id), 'struck');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('charged, he walks until his target is in his 9 tiles before he starts the Pile Driver', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, zanPushForce: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 4; k.y = 10;
  const e = h.spawn('enemy_norm', { pos: [11, 7] });   // 3 columns and a row off: out of his 9 tiles
  k.mem.sk.zanReady = true;
  let at = null;
  h.runUntil(() => { if (!at && k.mem.sk.phase === 'zan') at = [Math.round(k.y), Math.round(k.x)]; return k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit; }, 30);
  assert.ok(at, 'he started one');
  assert.ok(Math.abs(at[0] - Math.round(e.y)) <= 1 && Math.abs(at[1] - Math.round(e.x)) <= 1, `started with it in his 9 tiles (him ${at}, it ${[e.y, e.x]})`);
  assert.ok(skFx(h, 'zanHit').some((f) => f.target === e.id), 'struck');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('his facing is locked through each swing: a swing raised to the left strikes to the left, he turns after its clip', () => {
  const h = field({ panel: { ...PANEL, blockCnt: 3, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const at = (dx) => { const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x + dx)] }); e.x = k.x + dx; e.y = k.y; return e; };
  at(-0.6);   // one on his left
  h.runUntil(() => k.dir === 'LEFT' && !!k.cast, 15);
  assert.equal(k.dir, 'LEFT');
  const cast = k.lastCastAt;
  at(0.6); at(0.65);   // two on his right, mid-swing: their mean is now to his right
  const end = cast + swingLen(k);
  const dirs = new Set();
  while (h.b.time < end - 1 / 30) { h.step(); dirs.add(k.dir); }
  assert.deepEqual([...dirs], ['LEFT'], 'no turn while the swing plays');
  h.runUntil(() => k.dir === 'RIGHT', 2);
  assert.equal(k.dir, 'RIGHT', 'and he turns once it is over');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the Breakthrough Charge goes for the strongest, not the elite: a tough normal enemy over a frail elite', () => {
  const r = chargeFrom(10, 5, (h) => ({ tank: h.spawn('enemy_tank', { pos: [10, 7] }), elite: h.spawn('enemy_frail_elite', { pos: [10, 9] }) }));
  assert.equal(r.target, r.foes.tank);
});

test('the Breakthrough Charge looks in every direction: an enemy only to his left takes him left', () => {
  const r = chargeFrom(10, 6, (h) => ({ left: h.spawn('enemy_tank', { pos: [10, 3] }) }));
  assert.equal(r.target, r.foes.left);
  assert.deepEqual([r.s.dr, r.s.dc], [0, -1]);
});

test('the Breakthrough Charge takes the most urgent threat to the blue box before the strongest', () => {
  // (row 9 is route 0's lane to the blue box at column 2: the crawler walks it and nobody else blocks it)
  const r = chargeFrom(9, 6, (h) => ({ tank: h.spawn('enemy_tank', { pos: [9, 9] }), crawler: h.spawn('enemy_crawler', { routeIndex: 0, pos: [9, 4] }) }));
  assert.equal(r.target, r.foes.crawler);
  assert.deepEqual([r.s.dr, r.s.dc], [0, -1]);
});

test('a full gauge waits while leaving would let his enemies through; with nothing to lose he leaps on his own', () => {
  // (2026-11-29, "Yes, leave them": his 100 % leap takes any landing that lets nobody through, and one on its path would
  // catch it again — so he holds it beside the blue box, column 2, where no tile is left between it and the box)
  assert.equal(stayOrGo({ held: ['enemy_strong'], gauge: 1, at: [9, 3], heldFrom: [0, 9, 4] }).leap, null, 'holding one that would walk to the box: he stays');
  assert.equal(stayOrGo({ held: ['enemy_armored'], gauge: 1 }).leap?.why, 'full', 'holding one that stands: he goes');
});

test('with nobody standing, he walks to meet an enemy still on its way to the blue box, never one already past him', () => {
  const run = (k0, from) => {
    const h = makeBattle({ defs: { enemies: { ...ENEMIES, enemy_walker: enemyRec({ key: 'enemy_walker', hp: 1e7, speed: 0.3, def: 0 }) } }, timeLimit: 600, autoFinish: false, seed: 3,
      flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, gaugeSec: 0 } }, units: [], enemies: [] });
    h.step();
    const k = spawnSteamKnight(h.b, 'p1');
    h.run(12);
    k.x = k0; k.y = 9;
    const e = h.spawn('enemy_walker', { routeIndex: 0, pos: [9, from] });
    h.run(2);
    assert.ok(e.moving, 'it walks');
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return k.x - k0;
  };
  const coming = run(4, 9), past = run(8, 5);
  assert.ok(coming > 0.2, `walked to meet it (${coming})`);
  assert.ok(Math.abs(past) < 1e-9, `stayed for one past him (${past})`);
});

// ---- the leader fields (the user, 2026-11-29: "he is so confused in final assaults and hidden cores"; the plan's
// "Build it"): a leader no one blocks, as OpFor: Gun (server/sim/content/bosses.js 'boss:unblockable')
const LEADER_DEFS = { ...ENEMIES, enemy_leader: enemyRec({ key: 'enemy_leader', rank: 'BOSS', hp: 1e9, speed: 0, def: 0 }) };
function leaderField(opts = {}) {
  const h = makeBattle({ defs: { enemies: LEADER_DEFS }, timeLimit: 600, autoFinish: false, seed: 3,
    flags: { dpPerSec: 0, dpMax: 999, steamKnight: { ...PANEL, gaugeSec: 0, ...opts.panel } }, units: [], enemies: [], ...opts.battle });
  h.step();
  return h;
}
const leaderAt = (h, x, y) => {
  const e = h.spawn('enemy_leader', { pos: [Math.round(y), Math.round(x)] });
  e.x = x; e.y = y; e.isBoss = true;
  h.b.addBuff(e, { key: 'test:unblockable', persist: true, flags: { unblockable: true } });
  return e;
};

test('holding nobody, he walks up to a leader no one can block and stops once it is in his range', () => {
  const h = leaderField();
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 8, k.y);
  h.run(10);
  assert.ok(!k.blocking.includes(e), 'never blocked');
  assert.ok(k.x >= 6.4 && k.x <= 8, `walked into range of it (${k.x})`);
  const x1 = k.x;
  h.run(3);
  assert.ok(Math.abs(k.x - x1) < 1e-9, `and stays there (${x1} → ${k.x})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the Pile Driver lands whole on a leader in reach that he does not block', () => {
  const h = leaderField({ panel: { blockCnt: 1, zanPushForce: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 6, k.y);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 25);
  const hit = skFx(h, 'zanHit').find((f) => f.target === e.id);
  assert.ok(hit, 'the leader was hit');
  assert.equal(hit.k, 1, 'the whole hit');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// (2026-11-29, idea 1 — the user: "let him to damage to the partner boss as well, but his main target will be his owner's":
// another leader no longer stops the charge; this test asserted the old stop and follows the new rule)
test('idea 1: a leader that steps into his lane during the Breakthrough Charge is run past — side damage, not moved — and the blow lands on his target', () => {
  // (the leader field's enemy records: `field` has no enemy_leader, which then walked as a default enemy)
  const h = leaderField({ panel: { blockCnt: 2, pushForce: 5, dashSpeed: 2, gaugeSec: 0.04 } });
  const far = h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(3, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'dash', 20);
  assert.equal(k.mem.sk.dash.target, far);
  const e = leaderAt(h, k.x + 2, 10);
  const ex = e.x;
  h.runUntil(() => k.mem.sk.phase === 'blow', 8);
  assert.equal(k.mem.sk.target, far, 'his target stayed his target');
  assert.ok(k.x > ex, `he ran past the leader (${k.x} vs ${ex})`);
  assert.ok(e.hp < e.s.maxHp, `the leader took the side damage (${e.hp} of ${e.s.maxHp})`);
  assert.ok(Math.abs(e.x - ex) < 1e-9, `and stayed put (${ex} → ${e.x})`);
  h.run(0.15);
  assert.ok(far.hp < far.s.maxHp, 'the blow landed on his target');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('charged, a leader in his range but past 1.5 tiles gets the Pile Driver: he does not stand there holding it', () => {
  // (the user's Hidden Core round, tick 4734: OpFor: Gun 2.05 tiles off, its collider on his range's tile; he held his
  // swings for the Pile Driver, which reached only 1.5, and did not walk, it being "in range")
  const h = leaderField({ panel: { blockCnt: 1 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 6.55, k.y);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 4);
  assert.equal(k.mem.sk.phase, 'zan', 'the Pile Driver started');
  assert.equal(k.mem.sk.target, e);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('charged, the Pile Driver waits for a standing leader he can walk to, not the one beside him', () => {
  const h = leaderField({ panel: { blockCnt: 1 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const side = h.spawn('enemy_norm', { pos: [Math.round(k.y), 6] });
  side.x = 5.8; side.y = k.y;
  h.b.addBuff(side, { key: 'test:unblockable', persist: true, flags: { unblockable: true } });   // a Gunshatter
  const e = leaderAt(h, 8.5, k.y);
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 25);
  assert.equal(k.mem.sk.target, e, 'the leader, once he got there');
  assert.ok(k.x > 6, `he walked to it (${k.x})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('his swing keeps a leader he cannot block beside the one he blocks', () => {
  const h = leaderField({ panel: { blockCnt: 2 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const held = h.spawn('enemy_norm', { pos: [Math.round(k.y), 6] });
  held.x = 5.6; held.y = k.y;
  const e = leaderAt(h, 4, k.y);
  h.runUntil(() => k.blocking.includes(held), 5);
  assert.ok(k.blocking.includes(held), 'he blocks the normal one');
  const hp = held.hp;
  h.runUntil(() => held.hp < hp, 15);
  assert.ok(held.hp < hp, 'his swing hit the blocked one');
  assert.ok(e.hp < e.s.maxHp, 'and the leader beside him');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a leader that walks out of reach during the wind-up: the Pile Driver still strikes the one in reach', () => {
  // (the user's Hidden Core link: 2 of 22 hit nothing — the wait for the leader left the strike no target)
  const h = leaderField({ panel: { blockCnt: 1 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 6, k.y);
  const side = h.spawn('enemy_norm', { pos: [Math.round(k.y), 6] });
  side.x = 5.9; side.y = k.y;
  h.b.addBuff(side, { key: 'test:unblockable', persist: true, flags: { unblockable: true } });
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 5);
  assert.equal(k.mem.sk.target, e);
  e.x = 8.6;   // it walks off, out of his reach and range
  h.runUntil(() => k.mem.sk.phase === 'zanBlow' && k.mem.sk.zanHit, 10);
  h.run(0.1);
  const hit = skFx(h, 'zanHit').map((f) => f.target);
  assert.ok(hit.includes(side.id), `the strike hit the one in reach (${hit})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a leader 1.5 tiles off on a diagonal, no Pile Driver charged: he steps into range instead of standing', () => {
  const h = leaderField({ panel: { blockCnt: 1 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 6, k.y + 1);
  h.run(4);
  const inR = h.b.enemiesInKeys(k.rangeKeys, k, { canHitFly: false });
  assert.ok(inR.includes(e), `it is in his range now (he is at ${k.x}, ${k.y})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('Hidden Core: the Pile Driver takes the hit that costs the boss most — a Gunshatter with its shield down over the boss at ×0.2', () => {
  // (the user, 2026-11-29: "Most boss damage"; a Gunshatter passes every damage it takes on to OpFor: Gun, bosses.js
  // PART_TRANSFER, and its shield cuts damage to its talent 1.damage_scale; the boss takes ×0.2 while one lives)
  const pick = (shield) => {
    const h = leaderField({ panel: { blockCnt: 1 } });
    const k = spawnSteamKnight(h.b, 'p1');
    h.run(12);
    k.x = 5;
    const boss = leaderAt(h, 5.9, k.y);
    h.b.addBuff(boss, { key: 'test:confession', persist: true, mods: { physTakenMul: 0.2 } });
    const spring = h.spawn('enemy_norm', { pos: [Math.round(k.y), 4] });
    spring.x = 4.1; spring.y = k.y;
    spring.def = { ...spring.def, talents: { bb: { '1.damage_scale': 0.1 } } };
    h.b.addBuff(spring, { key: 'boss:springUnblockable', persist: true, flags: { unblockable: true } });
    if (shield) h.b.addBuff(spring, { key: 'boss:springShield', persist: true });
    k.mem.sk.zanReady = true;
    h.runUntil(() => k.mem.sk.phase === 'zan', 5);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return k.mem.sk.target === spring ? 'spring' : k.mem.sk.target === boss ? 'boss' : String(k.mem.sk.target?.defId);
  };
  assert.equal(pick(false), 'spring', 'shield down: the Gunshatter (its whole hit passes to the boss)');
  assert.equal(pick(true), 'boss', 'shield up: the boss (0.2 beats 0.1)');
});

test('on a leader field the Breakthrough Charge goes at an angle to a leader off his four lanes', () => {
  const h = leaderField();
  const e = leaderAt(h, 8, 11.4);   // 1.4 rows off his row, 3 columns off his column
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => skFx(h, 'dashStart').length > 0, 15);
  const [s] = skFx(h, 'dashStart');
  assert.ok(s, 'he charged (no wind-up then cancel)');
  assert.equal(s.target, e.id);
  assert.ok(s.dr !== 0 && s.dc !== 0, `at an angle (${s.dr}, ${s.dc})`);
  h.runUntil(() => k.mem.sk.phase === 'blow', 5);
  h.run(0.15);
  assert.ok(e.hp < e.s.maxHp, 'and the blow landed');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('no walkable line to the leader: he holds the charge 20 s, then a free fallback leap lands him where he can charge it', () => {
  const h = leaderField();
  const R = h.b.grid.rect;
  for (let r = R.r0; r <= R.r1; r++) { const i = r * COLS + 7; h.b.grid.tiles[i] = { ...h.b.grid.tiles[i], pass: 'NONE' }; }   // a wall at column 7
  const e = leaderAt(h, 9, 10);
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'stance', 10);
  const t0 = h.b.time, g0 = k.mem.sk.gauge;
  h.runUntil(() => k.mem.sk.phase !== 'stance', 30);   // (h.events fills between runs: wait on his phase)
  const held = h.b.time - t0;
  assert.ok(held >= 5 + 20 - 0.1 && held <= 5 + 20 + 0.2, `the wind-up, then held 20 s (${held})`);
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 3);
  assert.equal(skFx(h, 'chargeTimeout').length, 1, 'the hold timed out');
  assert.equal(skFx(h, 'dashStart').length, 0, 'no charge through the wall');
  const [up] = skFx(h, 'leapUp');
  assert.equal(up?.why, 'reach', 'the fallback leap');
  assert.equal(k.mem.sk.gauge, g0, 'free');
  h.runUntil(() => skFx(h, 'dashStart').length > 0, 30);
  const land = skFx(h, 'touchdown').at(-1);
  assert.ok(land.x > 7, `landed past the wall (${land.x})`);
  assert.equal(skFx(h, 'dashStart')[0].target, e.id, 'and charged the leader');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('no straight way to the target: the Breakthrough Charge runs the walking path around the wall, never over it', () => {
  // (the user, 2026-11-29: "his breakthrough charge should be able to turn corners"; "Your picks, no limit")
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  const R = h.b.grid.rect;
  for (let r = R.r0; r < R.r1; r++) { const i = r * COLS + 7; h.b.grid.tiles[i] = { ...h.b.grid.tiles[i], pass: 'NONE' }; }   // a wall, open at the last row
  const e = h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(5, 10, [0, 1]);
  let offGround = 0;
  while (k.mem.sk.phase !== 'blow' && h.b.time < 25) {
    h.step();
    if (k.mem.sk.phase === 'dash' && !h.b.grid.groundPassable(Math.round(k.y), Math.round(k.x))) offGround++;
  }
  const [s] = skFx(h, 'dashStart');
  assert.ok(s?.path, 'a charge along the path');
  assert.equal(s.target, e.id);
  assert.ok(skFx(h, 'dashTurn').length >= 2, `it turned (${skFx(h, 'dashTurn').length})`);
  assert.equal(offGround, 0, 'never on the wall');
  h.run(0.15);
  assert.ok(k.x > 7 && e.hp < e.s.maxHp, `past the wall, the blow landed (${k.x}, ${k.y})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('his first defeat is a revive: 8 s untouchable, then his second form — full HP, pressurized and overdrive for good, 30 % more resistance, 15 s invincible; the second defeat is his death', () => {
  // (the user, 2026-11-29: "let's try having his phase 2 mode active with permanent overdrive and the 30% damage
  // resistance from phase 2"; official reborn.duration 8, reborn_invincible 15)
  const h = field({ panel: { ...PANEL, gaugeSec: 0, odAspd: 50 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const hurt = () => { const hp = k.hp; h.b.dealDamage(null, k, { amount: 1000, type: 'true' }); return hp - k.hp; };
  const d0 = hurt();
  k.hp = k.s.maxHp;
  h.b.dealDamage(null, k, { amount: 1e12, type: 'true' });
  assert.ok(k.alive, 'not dead');
  assert.equal(k.mem.sk.phase, 'reborn');
  assert.ok(k.s.flags.untargetable && k.s.flags.invulnerable, 'untouchable while he revives');
  h.run(8 - 0.2);
  assert.equal(k.mem.sk.phase, 'reborn', 'still reviving just before 8 s');
  h.run(0.3);
  assert.ok(k.mem.sk.form2, 'second form');
  assert.equal(k.hp, k.s.maxHp, 'full HP');
  assert.ok(k.mem.sk.boosted && k.findBuff('sk:boosted'), 'pressurized');
  assert.ok(k.findBuff('sk:overdrive'), 'overdrive');
  assert.equal(hurt(), 0, 'invincible right after');
  h.run(15);
  k.mem.sk.gauge = 0;
  h.b.dealDamage(null, k, { amount: 1, type: 'true' });   // (a spend to 0 would end a first-form pressure)
  k.hp = k.s.maxHp;
  const d2 = hurt();
  assert.ok(Math.abs(d2 - d0 * 0.7 * 0.7) < 1e-6, `pressure's 30 % and the second form's 30 % (${d0} → ${d2})`);
  assert.ok(k.findBuff('sk:boosted') && k.findBuff('sk:overdrive'), 'still pressurized and in overdrive');
  h.b.dealDamage(null, k, { amount: 1e12, type: 'true' });
  assert.ok(!k.alive, 'the second defeat is his death');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('fighting a leader he cannot block, his steam stays full and the 100 % leap comes: it lands where he can charge the leader', () => {
  // (the user, 2026-11-29: "he would get to 100% steam, but since he's the one tanking the boss, nothing triggers his
  // leap"; "both L1 and L2")
  const h = leaderField({ panel: { blockCnt: 1, gaugeDrain: 0.5 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  const e = leaderAt(h, 6, k.y);
  k.mem.sk.boosted = true;
  k.mem.sk.gauge = 1;
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 6);
  assert.equal(k.mem.sk.phase, 'leapUp', 'he leapt');
  assert.ok(k.mem.sk.leap?.run, 'the 100 % leap, onto a run-up landing (R1)');
  h.runUntil(() => k.mem.sk.phase === 'dash', 25);
  assert.equal(k.mem.sk.dash?.target, e, 'and charged the leader after it');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('a Victorian in a revive state (Blaze the Igniting Spark down, climbing back) does not call him', () => {
  // (the user, 2026-11-29: "he should just ignore it")
  const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: PANEL },
    units: [{ uid: 1, chessId: 'chess_char_5_03_b', row: 10, col: 3 }] });
  h.step();
  const a = h.b.allyUnits.find((u) => u.uid === 1 || u.chessId === 'chess_char_5_03_b');
  a.hp = a.s.maxHp * 0.2;
  assert.equal(neediest(h.b, [a]), a, 'low HP: in danger');
  a.mem.downed = true;
  assert.equal(neediest(h.b, [a]), null, 'in her revive state: not');
});

test('the Pile Driver\'s draw shortens with his attack speed above his normal 200, the thrust keeps its timing', () => {
  // (the user, 2026-11-29: "the extra attack speed should let him do the windup for pile driver faster"; "W1: draw only")
  const draw = (aspd) => {
    const h = field({ panel: { ...PANEL, blockCnt: 1, gaugeSec: 0, pileDrawFrom: 1.5, pileDrawTo: 4.367 } });
    const k = spawnSteamKnight(h.b, 'p1');
    h.run(12);
    if (aspd) h.b.addBuff(k, { key: 'test:aspd', persist: true, mods: { aspd } });
    const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
    e.x = k.x + 0.6; e.y = k.y;
    k.mem.sk.zanReady = true;
    h.runUntil(() => k.mem.sk.phase === 'zan', 10);
    const t0 = h.b.time;
    h.runUntil(() => k.mem.sk.phase === 'zanBlow', 10);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return h.b.time - t0;
  };
  const w0 = 4.367 - 1.5, tick = 1 / 30 + 1e-9;
  assert.ok(Math.abs(draw(0) - w0) <= tick, `normal (200): the whole draw (${draw(0)})`);
  assert.ok(Math.abs(draw(100) - w0 * 2 / 3) <= tick, `pressurized (300): 2/3 (${draw(100)})`);
  assert.ok(Math.abs(draw(200) - w0 / 2) <= tick, `overdrive too (400): half (${draw(200)})`);
  assert.ok(Math.abs(draw(-50) - w0) <= tick, `slowed: never longer than the draw (${draw(-50)})`);
});

test('team scaling: a share of his Victorians\' ATK at battle start and the Victoria bond\'s per-stack damage; the switch turns both off', () => {
  // (the user, 2026-11-29: "maybe he gets a percentage of every victorian operator ATK stat? And yeah let his damage grow
  // with victoria stacks as well. Let's give that a test, with a toggle to disable it")
  const run = (teamScale) => {
    const v = victorians({ ...PANEL, entranceAfter: 1, atkShare: 0.3, teamScale });
    const sum = v.members.reduce((s, a) => s + a.s.atk, 0);
    callSteamKnight(v.h.b, 'p1', v.members);
    v.h.runUntil(() => knightOf(v.h), 5);
    const k = knightOf(v.h);
    assert.equal(v.h.b.errors.length, 0, JSON.stringify(v.h.b.errors[0]));
    return { k, sum };
  };
  const on = run(true);
  assert.ok(Math.abs(on.k.findBuff('sk:teamAtk').mods.atkFlat - on.sum * 0.3) < 1e-6, `30 % of their ATK (${on.sum})`);
  assert.ok(Math.abs(on.k.findBuff('sk:victoriaStacks').mods.dmgDealtMul - 1.25) < 1e-9, 'no stacks: the bond\'s base 1.25');
  const off = run(false);
  assert.ok(!off.k.findBuff('sk:teamAtk') && !off.k.findBuff('sk:victoriaStacks'), 'switched off: neither');
});

test('E1: pressurized and tanking a leader, his per-second steam keeps coming', () => {
  // (the user, 2026-11-29: "Let's go with E1")
  const h = leaderField({ panel: { blockCnt: 1, gaugeSec: 0.01, gaugeHit: 0, gaugeHurt: 0, gaugeKill: 0, gaugeDrain: 0.03 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 5;
  leaderAt(h, 6, k.y);
  k.mem.sk.boosted = true;
  k.mem.sk.gauge = 0.6;
  h.run(3);
  assert.ok(k.mem.sk.gauge > 0.6 + 0.02, `rose (${k.mem.sk.gauge})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('U1: the Breakthrough Charge\'s blow pushes away from him, toward the blue box too', () => {
  // (the user, 2026-11-29: "i want U1"; the blue box is at column 2)
  const charge = (col) => {
    const h = field({ panel: { ...PANEL, gaugeSec: 0, pushForce: 5, dmgPerTile: 0 } });
    const e = h.spawn('enemy_armored', { pos: [10, col] });
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(6, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'blow', 20);
    const x0 = e.x;
    h.run(0.3);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return { moved: e.x - x0, hurt: e.hp < e.s.maxHp };
  };
  const out = charge(9), home = charge(3);
  assert.ok(out.hurt && out.moved > 0.5, `away from the box: pushed on (${out.moved})`);
  // (it stands a tile from the box at column 2: the push carries it toward the box until the ground runs out there)
  assert.ok(home.hurt && home.moved < -0.1, `toward the box: pushed that way too (${home.moved})`);
});

test('P1: the Breakthrough Charge\'s blow pushes the way he ran', () => {
  // (the user, 2026-11-29: "The P1 is okay" — each blow pushes the way it travels)
  const h = field({ panel: { ...PANEL, gaugeSec: 0, pushForce: 5, dmgPerTile: 0 } });
  const e = h.spawn('enemy_armored', { pos: [12, 9] });   // up and to the right of his landing: a slanted run
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(6, 9, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'blow', 20);
  const [imp] = skFx(h, 'impact');
  assert.ok(imp, 'the blow landed');
  const x0 = e.x, y0 = e.y;
  h.run(0.3);
  const mx = e.x - x0, my = e.y - y0, m = Math.hypot(mx, my);
  assert.ok(m > 0.5, `pushed (${m})`);
  assert.ok((my * imp.dr + mx * imp.dc) / m > 0.99, `along his run [${imp.dr}, ${imp.dc}] (moved ${my}, ${mx})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('he stands still while Boost_A plays and walks after it', () => {
  // (the user, 2026-11-29: "he was moving while doing the pressurize animation, which is wrong")
  const h = leaderField({ panel: { blockCnt: 1, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.runUntil(() => k.mem.sk.phase === 'fight', 15);
  k.x = 3;
  leaderAt(h, 8, k.y);   // something to walk to
  k.mem.sk.gauge = 0.6;   // Boost_A now (GAUGE_EARLY)
  h.runUntil(() => k.mem.sk.boostUntil > h.b.time, 3);
  assert.ok(k.mem.sk.boostUntil > h.b.time, 'Boost_A started');
  const x0 = k.x;
  while (h.b.time < k.mem.sk.boostUntil - 1e-9) { h.step(); assert.equal(k.x, x0, `still at ${h.b.time.toFixed(2)}`); }
  h.run(2);
  assert.ok(k.x > x0 + 0.2, `and walked after it (${x0} → ${k.x})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// B (the user, 2026-11-29: "it feels wasteful if he ended up dumping the big charge onto a weak mob"; "he should reacquire
// the moment the target becomes targetable again, not when he arrives")
test('B: his target turns untargetable and moves off his line mid-charge — he takes it again the tick it shows, the blow is its', () => {
  const h = leaderField({ panel: { dashSpeed: 2, blockCnt: 1 } });
  const tgt = h.spawn('enemy_elite', { pos: [10, 9] });
  const mob = h.spawn('enemy_norm', { pos: [10, 8] });   // a weak one left in his old lane
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(3, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'dash', 20);
  assert.equal(k.mem.sk.dash.target, tgt);
  h.b.addBuff(tgt, { key: 'test:blink', duration: 0.3, flags: { untargetable: true } });
  tgt.y = 11.6;   // off his line (a blink)
  h.run(0.2);
  assert.ok(k.mem.sk.dash?.hunting, 'heading for where it was while it cannot be targeted');
  const until = h.b.time + 0.2;
  while (h.b.time < until) h.step();
  h.step(); h.step();
  assert.ok(!k.mem.sk.dash?.hunting && k.mem.sk.dash?.target === tgt, 'back at it as soon as it shows');
  h.runUntil(() => k.mem.sk.phase === 'blow', 8);
  assert.equal(k.mem.sk.target ?? tgt, tgt);
  const [hit] = skFx(h, 'impact');
  assert.equal(hit?.target, tgt.id, 'the blow on his target, not the weak one');
  assert.ok(mob.alive);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('B: his target dies mid-charge — the strongest one left, not the next in the lane', () => {
  const h = leaderField({ panel: { dashSpeed: 2, blockCnt: 1 } });
  const tgt = h.spawn('enemy_elite', { pos: [10, 9] });
  const mob = h.spawn('enemy_norm', { pos: [10, 8] });            // next in the lane, weak (1e6 HP)
  const tank = h.spawn('enemy_armored', { pos: [12, 7] });         // off the lane, strong (1e7 HP, DEF 400)
  const k = spawnSteamKnight(h.b, 'p1');
  k.mem.sk.beginLanding(3, 10, [0, 1]);
  h.runUntil(() => k.mem.sk.phase === 'dash', 20);
  tgt.hp = 0; h.b.kill(tgt);
  h.step(); h.step();
  assert.equal(k.mem.sk.dash?.target, tank, `the strongest left (${k.mem.sk.dash?.target?.defId})`);
  assert.ok(mob.alive);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('the Pile Driver empties his dial\'s charge counter as it starts', () => {
  // (the user, 2026-11-29: the counter stayed at 4 through the Pile Driver until his next swing)
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  h.runUntil(() => k.mem.sk.phase === 'zan', 40);
  assert.equal(k.mem.sk.phase, 'zan');
  const pips = skFx(h, 'gauge').map((g) => g.pips);
  assert.equal(pips.at(-1), 0, `the last counter sent is 0 (${pips.slice(-4)})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('his 100 % leap lands for a long run-up: the Breakthrough Charge after it runs most of the field to his target', () => {
  // (the user, 2026-11-29: "account for damage from the charge distance when leaping, cause as it is, he just leaps a
  // short distance"; R1)
  const h = field({ panel: { ...PANEL, gaugeSec: 0 } });
  const e = h.spawn('enemy_elite', { pos: [10, 9] });
  const k = spawnSteamKnight(h.b, 'p1');
  h.runUntil(() => k.mem.sk.phase === 'fight', 15);
  k.x = 7; k.y = 10;
  k.mem.sk.boosted = true;
  k.mem.sk.gauge = 1;
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 6);
  assert.ok(k.mem.sk.leap?.run, 'the run-up landing');
  const n0 = skFx(h, 'impact').length;
  h.runUntil(() => skFx(h, 'impact').length > n0, 30);
  const hit = skFx(h, 'impact')[n0];
  assert.equal(hit?.target, e.id);
  assert.ok(hit.tiles >= 4, `a long run (${hit.tiles} tiles)`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('on a pair field his 100 % leap may land on his partner\'s half for a longer run at the leader on his own', () => {
  // (the user, 2026-11-29: "make him be able to use the other side of the field as well for his charges … As long has he
  // still prioritizes the owner's boss"; "Yes, build it")
  const h = leaderField({ battle: { kind: 'boss', players: [
    { playerId: 'p1', seat: 0, side: 'L', colOffset: 0, units: [] },
    { playerId: 'p2', seat: 1, side: 'R', colOffset: 8, units: [] },
  ] } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.runUntil(() => k.mem.sk.phase === 'fight', 15);
  k.x = 4; k.y = 2;
  const mine = leaderAt(h, 3, 2);
  k.mem.sk.boosted = true;
  k.mem.sk.gauge = 1;
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 6);
  const spot = k.mem.sk.leap?.spot;
  assert.ok(spot && spot.c >= 11, `landed across, on column ${spot?.c}`);
  assert.equal(spot.e, mine, 'charging his own half\'s leader');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

// (2026-11-29, idea 1: another leader no longer stops his charge, so a landing with the partner's leader on the run is
// fine — this test asserted the old "never in the way" rule and now checks the charge runs past it to his own)
test('idea 1: a run-up landing may have the partner\'s leader on the run; the charge runs past it to his own', () => {
  const h = leaderField({ battle: { kind: 'boss', players: [
    { playerId: 'p1', seat: 0, side: 'L', colOffset: 0, units: [] },
    { playerId: 'p2', seat: 1, side: 'R', colOffset: 8, units: [] },
  ] } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.runUntil(() => k.mem.sk.phase === 'fight', 15);
  k.x = 4; k.y = 2;
  const mine = leaderAt(h, 3, 2), theirs = leaderAt(h, 13, 2);
  k.mem.sk.boosted = true;
  k.mem.sk.gauge = 1;
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 6);
  const s = k.mem.sk.leap?.spot;
  assert.ok(s, 'he leapt');
  assert.equal(s.e, mine);
  const n0 = skFx(h, 'impact').length;
  h.runUntil(() => skFx(h, 'impact').length > n0, 30);
  const hit = skFx(h, 'impact')[n0];
  assert.equal(hit?.target, mine.id, 'the blow on his own leader');
  if (s.c > theirs.x) assert.ok(theirs.hp < theirs.s.maxHp, `landed at column ${s.c}, past the partner's: it took the side damage on the way`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('on a pair field he goes for the leader on his own half, even when his partner\'s is nearer', () => {
  const h = leaderField({ battle: { kind: 'boss', players: [
    { playerId: 'p1', seat: 0, side: 'L', colOffset: 0, units: [] },
    { playerId: 'p2', seat: 1, side: 'R', colOffset: 8, units: [] },
  ] } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);
  k.x = 10; k.y = 2;
  const mine = leaderAt(h, 6, 2), theirs = leaderAt(h, 13, 2);
  h.run(4);
  assert.ok(k.x < 10 - 0.5, `walked toward his own half's leader (${k.x}; his at ${mine.x}, the partner's at ${theirs.x})`);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});
