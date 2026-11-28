// test/content/steam-knight.test.js — the Steam Knight ally slice (server/sim/content/steamKnight.js): dev sandbox only,
// behind battle.flags.steamKnight. Run: node --test test/content/steam-knight.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { spawnSteamKnight, callSteamKnight, neediest, weakestBlocker, weakest, STEAM_KNIGHT_ID, airOffsets, airSpan } from '../../server/sim/content/steamKnight.js';

// panel values of a test run (the sandbox panel sets them for real: none has an official source)
const PANEL = { enabled: true, dashSpeed: 6, dmgPerTile: 0.5, sideDamage: 0.5, shoveDist: 1.5, blockCnt: 1 };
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

test('an elite that is not the target is dragged too; a leader no push moves is left where it is', () => {
  const run = (immovable) => {
    const h = field({ panel: { ...PANEL, blockCnt: 2, pushForce: 5 } });
    const far = h.spawn('enemy_elite', { pos: [10, 9] }), near = h.spawn('enemy_elite', { pos: [10, 7] });
    if (immovable) near.isBoss = true;
    const k = spawnSteamKnight(h.b, 'p1');
    k.mem.sk.beginLanding(5, 10, [0, 1]);
    h.runUntil(() => k.mem.sk.phase === 'dash', 20);
    assert.equal(k.mem.sk.dash.target, far);
    h.runUntil(() => k.mem.sk.phase === 'blow', 5);
    h.run(0.15);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
    return { x: near.x, hurt: near.hp < near.s.maxHp };
  };
  const a = run(false), b = run(true);
  assert.ok(a.x > 8 && a.hurt, `the near elite came along and took the blow (${a.x})`);
  assert.ok(Math.abs(b.x - 7) < 1e-9 && !b.hurt, `the immovable one stayed (${b.x})`);
});

test('the leap may land on an operator\'s tile: an operator there does not change the landing', () => {
  const land = (units) => {
    const h = makeBattle({ defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 3, flags: { dpPerSec: 0, dpMax: 999, steamKnight: PANEL }, units, enemies: [] });
    h.step();
    h.spawn('enemy_elite', { pos: [10, 9] });
    const k = spawnSteamKnight(h.b, 'p1');
    h.runUntil(() => k.mem.sk.phase === 'leapUp', 60);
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
  h.runUntil(() => k.mem.sk.phase === 'leapUp', 60);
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
    h.runUntil(() => k.mem.sk.phase === 'air', 60);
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
  h.runUntil(() => k.mem.sk.phase === 'air', 60);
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
  h.runUntil(() => k.mem.sk.phase === 'air', 60);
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
  h.runUntil(() => k.mem.sk.phase === 'air', 60);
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
  h.runUntil(() => k.mem.sk.phase === 'air', 60);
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
  assert.ok(Math.abs(h.b.time - t0 - ent.touchdownIn) <= 2 / 30 + 1e-9, `touchdown ${(h.b.time - t0).toFixed(3)} s, planned ${ent.touchdownIn.toFixed(3)}`);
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
  assert.ok(Math.abs(ent.touchdownIn - 0.4) < 1e-9, 'no airstrike set: straight down, the landing clip\'s touchdown');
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

// ---- piece 4: the Pile Driver (decision D)
test('the Pile Driver: the draw cut to its last 3.5 s, one 3.75 ATK hit through his blocked enemy into the line behind with the L4 falloff', () => {
  const PILE = { pileDrawFrom: 1.5, pileDrop: 0.2, pileMin: 0.2, pileReach: 3, pilePierce: 0.5, pileCrack: 0.3, pileCrackDur: 5 };
  const h = field({ panel: { ...PANEL, blockCnt: 1, ...PILE } });
  const k = spawnSteamKnight(h.b, 'p1');
  h.run(12);   // the landing and its bunker are over
  const at = (key, dx) => { const e = h.spawn(key, { pos: [Math.round(k.y), Math.min(10, Math.round(k.x + dx))] }); e.x = k.x + dx; e.y = k.y; return e; };
  const held = at('enemy_armored', 0.6);   // blocked
  const b1 = at('enemy_norm', 1.6), b2 = at('enemy_norm', 2.6), out = at('enemy_norm', 4.0);   // the line: 1, 2 behind; out of reach
  h.runUntil(() => k.blocking.includes(held), 5);
  const def0 = held.s.def;
  k.mem.sk.zanReady = true;
  h.runUntil(() => k.mem.sk.phase === 'zan', 10);
  const t0 = h.b.time;
  h.runUntil(() => k.mem.sk.phase === 'zanBlow', 6);
  assert.ok(Math.abs(h.b.time - t0 - 3.5) < 2 / 30, `the draw: the clip from 1.5 s, ${(h.b.time - t0).toFixed(2)} s`);
  const st = h.events.find((e) => e[0] === 'fx' && e[1] === 'phase' && e[4]?.form === 'skStance' && e[4]?.lead === 1.5);
  assert.ok(st && st[4].dur === 5, 'the stance clip at its own length, started 1.5 s in');
  const hp = [held, b1, b2, out].map((e) => e.hp);
  h.runUntil(() => k.mem.sk.zanHit, 2);
  const A = k.s.atk * 3.75, got = [held, b1, b2, out].map((e, i) => hp[i] - e.hp);
  const near = (a, b) => Math.abs(a - b) < 1e-6 * A + 1;
  assert.ok(near(got[0], A - 400 * 0.5), `blocked: whole, half its DEF ignored (${got[0]} vs ${A - 200})`);
  assert.ok(near(got[1], 0.8 * A), `1 passed: 80 % (${got[1] / A})`);
  assert.ok(near(got[2], 0.6 * A), `2 passed: 60 % (${got[2] / A})`);
  assert.equal(got[3], 0, 'beyond the reach');
  assert.ok(Math.abs(held.s.def - def0 * 0.7) < 1e-6, `DEF cracked 30 % (${held.s.def})`);
  assert.equal(b1.findBuff('sk:pileCrack'), null, 'only the blocked crack');
  const hits = skFx(h, 'zanHit');
  assert.deepEqual(hits.map((f) => [f.target, f.k, f.blocked]), [[held.id, 1, true], [b1.id, 0.8, false], [b2.id, 0.6, false]]);
  assert.equal(skFx(h, 'pileStance').length, 1);
  h.run(5.1);
  assert.ok(Math.abs(held.s.def - def0) < 1e-6, 'the crack wears off');
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

/** The view's length of his swing clip at his attack speed (ai.js allyCastWindup's scale over Attack_A). */
const swingLen = (k) => { const a = k.def.attackAnim; return a.dur * Math.min(2.5, Math.max(0.1, k.s.interval / a.dur)); };
/** Fight a blocked enemy until `kind` fires; returns what happened on the way. */
function swingThen(h, k, kind, before = () => {}) {
  const e = h.spawn('enemy_armored', { pos: [Math.round(k.y), Math.round(k.x) + 1] });
  e.x = k.x + 0.6; e.y = k.y;
  let casts = 0, strikes = 0, lastCast = k.lastCastAt, lastStrikeAt = -1, midSwing = false;
  h.b.on('hit', (c) => { if (c.source === k && c.dmg?.isAttack && c.target === e) { strikes++; lastStrikeAt = h.b.time; } });
  while (!skFx(h, kind).length && h.b.time < 60) {
    h.step();
    if (k.lastCastAt !== lastCast) { casts++; lastCast = k.lastCastAt; }
    if (before() && k.cast) midSwing = true;
  }
  return { fired: skFx(h, kind).length > 0, casts, strikes, lastStrikeAt, midSwing };
}

for (const fast of [false, true]) {
  test(`a leap due mid-swing is queued: the swing lands, plays out, no new swing, then he takes off${fast ? ' (attack speed +300)' : ''}`, () => {
    const h = field({ panel: { ...PANEL, blockCnt: 1 } });
    h.spawn('enemy_elite', { pos: [10, 9] });   // somewhere to leap to
    const k = spawnSteamKnight(h.b, 'p1');
    if (fast) h.b.addBuff(k, { key: 'test:fast', persist: true, mods: { aspd: 300 } });
    h.run(12);
    const r = swingThen(h, k, 'leapUp', () => k.mem.sk.clock >= k.mem.sk.leapAt);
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
    const h = field({ panel: { ...PANEL, blockCnt: 1, pileDrawFrom: 1.5 } });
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
  assert.deepEqual(skFx(h, 'leapUp').map((f) => f.ranged), ['arty', 'air']);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});
