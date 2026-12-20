// (fork) PRTS's own rehearsal judge and refined layout candidates (server/sim/rehearsal.js order 'losses',
// server/match/botPrtsPlacement.js prtsRefinedPlans and prtsPrepEndState, server/match/botPrtsWave.js;
// crew-docs/PRTS-playbook.md rows 6a, 6c2, 6k, 6l, 6m, 6n). Small synthetic boards: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldModel, LayoutPlan, rangeTiles, runSteps } from '../../server/match/bot.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { PRTS_REHEARSAL_LIMITS, prtsArrangeSteps, prtsNormalSustainArrangeSteps, prtsRefinedPlans } from '../../server/match/botPrtsPlacement.js';
import { REHEARSAL_MAX_CANDIDATES } from '../../shared/constants.js';
import { POOL_MAX_CANDIDATES } from '../../server/match/botRehearsalPool.js';
import { RehearsalRun, RehearsalScore } from '../../server/sim/rehearsal.js';
import { prtsWaveSummary } from '../../server/match/botPrtsWave.js';
import { DATA, give, makeMatch } from './harness.js';

/**
 * A finished stand-in battle: `deaths` own operators lost (knocked out and down at the end: the `down` list the PRTS
 * orders read since UV31), cleared at `time` game seconds.
 */
const fakeBattle = ({ leaks = 0, kills = 9, deaths = 0, time = 50, gains = {} }) => ({
  kind: 'normal',
  timeLimit: 120,
  finished: true,
  step() {},
  result: () => ({
    time, reason: 'cleared',
    perPlayer: { s0: {
      leaked: Array.from({ length: leaks }, () => ({ counted: true })), killed: kills, deaths, layerGains: gains,
      down: Array.from({ length: deaths }, (_, i) => 100 + i), active: [],
    } },
  }),
});

test('PRTS judge: on equal leaks the candidate with fewer own losses wins, then the quicker clear', () => {
  const slowSafe = fakeBattle({ deaths: 0, time: 60 });
  const fastLossy = fakeBattle({ deaths: 2, time: 45 });
  // the default ranking takes the quicker clear (GitHub #117) whatever it cost
  const plain = new RehearsalScore('s0');
  plain.note(fastLossy, 0);
  plain.note(slowSafe, 1);
  assert.equal(plain.index, 0, 'default order unchanged: the quicker clear');
  // PRTS's ranking: fewer own losses first
  const prts = new RehearsalScore('s0', { order: PRTS_REHEARSAL_LIMITS.order });
  prts.note(fastLossy, 0);
  prts.note(slowSafe, 1);
  assert.equal(prts.index, 1, 'fewer own losses beat a quicker clear');
  // equal losses: the quicker clear, even when it comes later in the list
  const tie = new RehearsalScore('s0', { order: 'losses' });
  tie.note(fakeBattle({ deaths: 1, time: 58 }), 0);
  tie.note(fakeBattle({ deaths: 1, time: 52 }), 1);
  assert.equal(tie.index, 1, 'the quicker clear on equal losses');
  // leaks and layer gains still rank first
  const leak = new RehearsalScore('s0', { order: 'losses' });
  leak.note(fakeBattle({ leaks: 0, deaths: 3, time: 70 }), 0);
  leak.note(fakeBattle({ leaks: 1, deaths: 0, time: 40 }), 1);
  assert.equal(leak.index, 0, 'a leak still outranks own losses');
  const gain = new RehearsalScore('s0', { order: 'losses' });
  gain.note(fakeBattle({ deaths: 2, gains: { b: 3 } }), 0);
  gain.note(fakeBattle({ deaths: 0 }), 1);
  assert.equal(gain.index, 0, 'layers gained still outrank own losses');
  // the run takes the order from its limits and refuses an unknown one
  const run = new RehearsalRun([() => fastLossy, () => slowSafe], 's0', 100, PRTS_REHEARSAL_LIMITS);
  assert.equal(run.run(), true);
  assert.equal(run.score.index, 1, 'RehearsalRun ranks by limits.order');
  assert.throws(() => new RehearsalRun([], 's0', 100, { order: 'nope' }), RangeError);
});

/** A solo seat at a prep with a wave, its field model and the enemy road tiles sorted toward the gate. */
function prepSeat() {
  const h = makeMatch({ mode: 'solo', fake: true, seed: 7 });
  h.start();
  h.toPrep(2);
  const m = h.m;
  const ps = m.order[0];
  assert.ok(m.wave, 'a prep with a wave');
  const model = fieldModel(m, ps);
  return { h, m, ps, model };
}

const chessBy = (name) => Object.values(DATA.chess).find((c) => c.appellation === name && !c.isGolden && c.visible !== false);

/** Free legal tiles of a chess, as keys. */
function legalKeys(ps, rec) {
  return legalTiles(ps.deployMap(), placeClass(ps, rec)).map(([r, c]) => tileKey(r, c));
}

test('PRTS candidates: a healing summon gets a variant next to the front-line allies', () => {
  const { h, m, ps, model } = prepSeat();
  const silence = chessBy('Silence');
  const defenders = [chessBy('Liskarm'), chessBy('Texas')];
  assert.ok(silence && defenders.every(Boolean), 'data has the operators');
  const roadAll = [...model.ground.keys()].filter((k) => defenders.every((d) => legalKeys(ps, d).includes(k)));
  const near = (a, b) => { const [ar, ac] = parseKey(a); const [br, bc] = parseKey(b); return Math.max(Math.abs(ar - br), Math.abs(ac - bc)) <= 1; };
  const allTiles = legalTiles(ps.deployMap(), 'all').map(([r, c]) => tileKey(r, c));
  // two road tiles that one other legal tile has both inside its 3x3
  let road = null;
  for (const a of roadAll) {
    for (const b of roadAll) {
      if (!road && a !== b && near(a, b) && allTiles.some((k) => k !== a && k !== b && near(k, a) && near(k, b))) road = [a, b];
    }
  }
  assert.ok(road, 'two road tiles one tile can heal together');
  const plan = new LayoutPlan();
  const chosen = [];
  defenders.forEach((d, i) => {
    chosen.push({ uid: 101 + i, id: d.chessId, kind: 'chess' });
    plan.set(101 + i, road[i]);
  });
  const silenceKey = legalKeys(ps, silence).find((k) => !road.includes(k) && !near(k, road[0]) && !near(k, road[1]));
  chosen.push({ uid: 110, id: silence.chessId, kind: 'chess' });
  plan.set(110, silenceKey);
  // the drone on the free tile farthest from the defenders: it heals nobody there
  const dist = (a, b) => { const [ar, ac] = parseKey(a); const [br, bc] = parseKey(b); return Math.max(Math.abs(ar - br), Math.abs(ac - bc)); };
  const used = new Set(plan.values());
  const far = legalTiles(ps.deployMap(), 'all').map(([r, c]) => tileKey(r, c)).filter((k) => !used.has(k))
    .sort((a, b) => Math.min(...road.slice(0, 2).map((k) => dist(b, k))) - Math.min(...road.slice(0, 2).map((k) => dist(a, k))))[0];
  chosen.push({ uid: 111, id: 'token_10000_silent_healrb', kind: 'token', ownerUid: 110 });
  plan.set(111, far);
  const drone = m.gd.token('token_10000_silent_healrb');
  const covered = (key) => { const [r, c] = parseKey(key); const area = new Set(rangeTiles(drone, r, c, 'RIGHT')); return [101, 102].filter((u) => area.has(plan.get(u))).length; };
  assert.equal(covered(far), 0, 'the drone starts out of reach');
  const variants = prtsRefinedPlans(m, ps, chosen, plan);
  const moved = variants.find((v) => v.get(111) !== far);
  assert.ok(moved, 'a variant moves the drone');
  assert.equal(covered(moved.get(111)), 2, `drone at ${moved.get(111)} covers both front-line defenders`);
  assert.equal(plan.get(111), far, 'the default candidate is untouched');
  h.m.dispose();
});

test('PRTS candidates: a ranged dealer facing away from the lane gets a variant facing it', () => {
  const { h, m, ps, model } = prepSeat();
  const sniper = chessBy('Provence');
  assert.ok(sniper, 'data has the operator');
  const reach = (key, dir) => { const [r, c] = parseKey(key); return rangeTiles(sniper, r, c, dir).filter((k) => model.index.has(k)).length; };
  // a legal tile where one facing reaches the lane and the opposite one does not
  const opposite = { RIGHT: 'LEFT', LEFT: 'RIGHT', UP: 'DOWN', DOWN: 'UP' };
  let pick = null;
  for (const k of legalKeys(ps, sniper)) {
    for (const dir of ['RIGHT', 'LEFT', 'UP', 'DOWN']) {
      if (!pick && reach(k, dir) >= 2 && reach(k, opposite[dir]) === 0) pick = { k, away: opposite[dir] };
    }
  }
  assert.ok(pick, 'a tile with a lane on one side only');
  const plan = new LayoutPlan([[201, pick.k]]);
  plan.dirs.set(201, pick.away);
  const chosen = [{ uid: 201, id: sniper.chessId, kind: 'chess' }];
  const variants = prtsRefinedPlans(m, ps, chosen, plan);
  const turned = variants.find((v) => v.dirOf(201) !== pick.away);
  assert.ok(turned, 'a variant turns her');
  assert.ok(reach(pick.k, turned.dirOf(201)) >= 2, `facing ${turned.dirOf(201)} reaches the lane`);
  // a unit already facing its lane gets no facing variant
  const good = new LayoutPlan([[201, pick.k]]);
  good.dirs.set(201, turned.dirOf(201));
  assert.equal(prtsRefinedPlans(m, ps, chosen, good).length, 0, 'nothing to refine');
  h.m.dispose();
});

/**
 * The candidates of one final arrangement (prtsArrangeSteps, deferred: the job is built, nothing is simulated) at a
 * rehearsal count, on the same solo seat at round 8's prep (the rounds before played with rehearsal off).
 */
function candidatesAt(count, steps = prtsArrangeSteps) {
  const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', fake: true, seed: 101, botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }] });
  try {
    h.start();
    h.toPrep(8);
    const m = h.m;
    assert.ok(m.wave, 'a prep with a wave');
    m.botRehearsal = count;
    const job = runSteps(steps(m, m.order[0], { final: true, defer: true }));
    assert.ok(job, 'the arrangement returns a rehearsal job');
    return job.plans.map((pl) => [...pl.entries()].sort((a, b) => a[0] - b[0]).map(([u, k]) => `${u}@${k}:${pl.dirOf(u)}`).join(' '));
  } finally {
    h.m.dispose();
  }
}

test('PRTS candidates: a sweep count above 8 rehearses more distinct layouts; 6 and 8 are unchanged', (t) => {
  const six = candidatesAt(6);
  const eight = candidatesAt(8);
  const sixteen = candidatesAt(REHEARSAL_MAX_CANDIDATES);
  assert.ok(six.length <= 6 && eight.length <= 8, `counts of up to 8 stay within their count (${six.length}, ${eight.length})`);
  assert.ok(sixteen.length > 8 && sixteen.length <= REHEARSAL_MAX_CANDIDATES, `16 fills more than 8 slots (${sixteen.length})`);
  assert.equal(new Set(sixteen).size, sixteen.length, 'every candidate is a distinct layout');
  assert.deepEqual(sixteen.slice(0, 1), eight.slice(0, 1), 'the default candidate is the same');
  assert.deepEqual(candidatesAt(REHEARSAL_MAX_CANDIDATES), sixteen, 'the same seed builds the same list');
  // sweeps at 40 (and the 64 ceiling): every candidate distinct, never more than the count, the start unchanged
  const forty = candidatesAt(40);
  const sixtyFour = candidatesAt(POOL_MAX_CANDIDATES);
  for (const [n, list] of [[40, forty], [POOL_MAX_CANDIDATES, sixtyFour]]) {
    assert.ok(list.length <= n, `${n}: never more than the count`);
    assert.equal(new Set(list).size, list.length, `${n}: no duplicates`);
    assert.deepEqual(list.slice(0, 1), eight.slice(0, 1), `${n}: the default candidate first`);
  }
  assert.ok(forty.length >= sixteen.length && sixtyFour.length >= forty.length, 'a larger count never builds fewer');
  t.diagnostic(`candidates at 6 / 8 / 16 / 40 / 64: ${six.length} / ${eight.length} / ${sixteen.length} / ${forty.length} / ${sixtyFour.length}`);
  // the sustain / hyper path on the same board
  const sustain = [8, 16, 40, 64].map((n) => candidatesAt(n, prtsNormalSustainArrangeSteps));
  for (const list of sustain) assert.equal(new Set(list).size, list.length, 'sustain path: no duplicates');
  t.diagnostic(`sustain path candidates at 8 / 16 / 40 / 64: ${sustain.map((l) => l.length).join(' / ')}`);
});

test('PRTS wave reading: ranged reach, death hazards and flyers come from the enemy records (rows 6a, 6l)', () => {
  const { h, m, ps } = prepSeat();
  const base = m.wave;
  const withEnemy = (key) => ({ ...base, spawns: base.spawns.map((s) => ({ ...s, enemyKey: key })) });
  m.wave = withEnemy('enemy_1275_dwlock_2'); // 萨卡兹王庭军精锐术师: RANGED, rangeRadius 2.5
  let w = prtsWaveSummary(m, ps);
  assert.equal(w.groundReach, 2.5);
  assert.equal(w.hazardRadius, 0);
  m.wave = withEnemy('enemy_1267_nhpbr'); // 萨卡兹枯朽战士: MELEE, PollutedDie.projectile_range 2
  w = prtsWaveSummary(m, ps);
  assert.equal(w.reach, 0, 'a melee enemy reaches nobody');
  assert.deepEqual(w.hazards.map((x) => [x.key, x.radius, x.seconds]), [['enemy_1267_nhpbr', 2, 8]]);
  m.wave = withEnemy('enemy_1272_nhtank'); // 萨卡兹枯朽战车: ALL, 2.2
  assert.equal(prtsWaveSummary(m, ps).groundReach, 2.2);
  m.wave = base;
  h.m.dispose();
});

test('PRTS candidates: a frail attack-to-heal medic in ranged reach gets a variant behind the blockers, not without ranged enemies (row 6a)', () => {
  const { h, m, ps, model } = prepSeat();
  const vendela = chessBy('Vendela');
  const defenders = [chessBy('Liskarm'), chessBy('Texas')];
  assert.ok(vendela && defenders.every(Boolean), 'data has the operators');
  assert.equal(vendela.subProfessionId, 'incantationmedic');
  // the longest ground route; both defenders on its first legal road tiles from the 5th on (the enemies walk 4 tiles
  // first: on this stage's small board the whole road is within 2.5 tiles of the back, so the hold must come early)
  const rt = model.routes.filter((r) => !r.fly).sort((a, b) => b.tiles.length - a.tiles.length)[0];
  const legalD = defenders.map((d) => new Set(legalKeys(ps, d)));
  const roadIdx = rt.tiles.map((k, i) => [k, i]).filter(([k, i]) => i >= 4 && legalD.every((s) => s.has(k)));
  assert.ok(roadIdx.length >= 2, 'road tiles for the blockers');
  const [[k1, i1], [k2]] = roadIdx;
  const plan = new LayoutPlan([[401, k1], [402, k2]]);
  const chosen = defenders.map((d, i) => ({ uid: 401 + i, id: d.chessId, kind: 'chess' }));
  const held = Math.min(i1, rt.tiles.indexOf(k2));
  const upstream = rt.tiles.slice(0, held).map(parseKey);
  const dist = (k) => { const [r, c] = parseKey(k); return Math.min(...upstream.map(([ur, uc]) => Math.hypot(r - ur, c - uc))); };
  // Vendela on a free legal tile right beside the walking enemies, her range on the road
  const taken = new Set(plan.values());
  const spot = legalKeys(ps, vendela).filter((k) => !taken.has(k) && dist(k) <= 1.5).find((k) => {
    const [r, c] = parseKey(k);
    return ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => rangeTiles(vendela, r, c, dir).some((t) => model.index.has(t)));
  });
  assert.ok(spot, 'a forward tile for her');
  plan.set(403, spot);
  plan.dirs.set(403, ['RIGHT', 'LEFT', 'UP', 'DOWN'].find((dir) => { const [r, c] = parseKey(spot); return rangeTiles(vendela, r, c, dir).some((t) => model.index.has(t)); }));
  chosen.push({ uid: 403, id: vendela.chessId, kind: 'chess' });
  const base = m.wave;
  const withEnemy = (key) => ({ ...base, spawns: base.spawns.map((s) => ({ ...s, enemyKey: key })) });
  // ranged enemies come: a variant takes her out of their reach (2.5 tiles of the road they walk before the blockers)
  m.wave = withEnemy('enemy_1275_dwlock_2');
  const ranged = prtsRefinedPlans(m, ps, chosen, plan);
  const back = ranged.find((v) => v.get(403) !== spot);
  assert.ok(back, 'a variant moves her');
  assert.ok(dist(back.get(403)) > 2.5, `${back.get(403)} is out of reach of the walking enemies`);
  assert.ok(ranged.indexOf(back) <= 1, 'the threat variant is among the first two (a count of 6 rehearses it)');
  assert.equal(plan.get(403), spot, 'the default candidate is untouched');
  // no ranged enemy (and no death hazard): she may stay forward, no variant moves her
  m.wave = withEnemy('enemy_1010_demon'); // 萨卡兹大剑手: MELEE
  const melee = prtsRefinedPlans(m, ps, chosen, plan);
  assert.ok(melee.every((v) => v.get(403) === spot), 'no variant moves her without ranged enemies');
  m.wave = base;
  h.m.dispose();
});

test('PRTS rehearsal: the candidates fight with the layers and funds the prep end leaves (助力 +2 on every active bond)', () => {
  const h = makeMatch({ mode: 'solo', fake: true, seed: 90, botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }] });
  try {
    h.start();
    h.toPrep(1);
    const m = h.m;
    const ps = m.order[0];
    assert.ok(m.wave, 'a prep with a wave');
    for (const p of [...ps.board.values(), ...ps.hand.filter(Boolean)]) if (p.kind === 'chess') ps.returnCopies(p);
    ps.board.clear();
    ps.hand.fill(null);
    ps.layers = {};
    // two 助力 and two 精准 (test/content/bonds_addon.test.js 助力 meta): 助力 adds 2 layers to both at the prep end
    for (const id of ['chess_char_1_13_a', 'chess_char_6_14_a', 'chess_char_1_09_a', 'chess_char_4_06_a']) give(m, ps, id, 'hand');
    ps.funds = 7;
    ps.recompute();
    m.botRehearsal = 2;
    const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
    assert.ok(job && job.inputs.length >= 2, 'a rehearsal job with candidates');
    // the board of the first candidate is on the live board (the deferred job applies it); the real prep end follows,
    // as Match.endPrep runs it, and the battle's input is built from what it leaves
    assert.ok(ps.bonds.deputShip?.active, '助力 is active on the board');
    m.dispatch(ps, 'onPrepEnd', { round: m.round });
    ps.endPrep();
    const real = m._normalOpts(ps).players[0];
    const reh = job.inputs[0].players[0];
    const layersOf = (input) => Object.fromEntries(Object.entries(input.bonds).map(([id, b]) => [id, b.layers]));
    assert.equal(real.bonds.deputShip.layers, 2, 'the prep end added layers');
    assert.deepEqual(layersOf(reh), layersOf(real), 'the rehearsal fights with the battle\'s layers');
    assert.equal(reh.contentInfo.funds, real.contentInfo.funds, 'and its funds');
    assert.equal(job.inputs[0].seed, m._normalOpts(ps).seed, 'on the battle\'s seed');
  } finally {
    h.m.dispose();
  }
});

test('PRTS candidates: Match takes a rehearsal count up to POOL_MAX_CANDIDATES (64)', () => {
  for (const [want, got] of [[6, 6], [8, 8], [12, 12], [40, 40], [99, POOL_MAX_CANDIDATES]]) {
    const h = makeMatch({ mode: 'solo', fake: true, botRehearsal: want });
    assert.equal(h.m.botRehearsal, got, `botRehearsal ${want}`);
    h.m.dispose();
  }
});
