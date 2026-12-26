// (fork) PRTS's own rehearsal judge and refined layout candidates (server/sim/rehearsal.js order 'losses',
// server/match/botPrtsPlacement.js prtsRefinedPlans and prtsPrepEndState, server/match/botPrtsWave.js;
// crew-docs/PRTS-playbook.md rows 6a, 6c2, 6k, 6l, 6m, 6n). Small synthetic boards: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fieldModel, LAYOUT_PARAMS, LayoutPlan, rangeTiles, runSteps } from '../../server/match/bot.js';
import { basePositionClass, legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import {
  PRTS_REHEARSAL_LIMITS,
  LAYOUT_RECORD_CHARS_MAX,
  buildOneShortLineup,
  buildThresholdUpLineup,
  prtsArrangeSteps,
  prtsDevourPlan,
  prtsHiddenCoreArrangeSteps,
  prtsLayoutRecord,
  prtsNormalSustainArrangeSteps,
  prtsPlanDevour,
  prtsPlanLayoutSteps,
  prtsPrepEndState,
  prtsRefinedPlans,
  prtsStackAreaPlan,
} from '../../server/match/botPrtsPlacement.js';
import { prtsRouteExposureTiles } from '../../server/match/botPrtsExposure.js';
import { devourAlliance, devourFactors, devourOfLayout, devourSetup, devourUnits, devourWorth } from '../../server/match/botPrtsDevour.js';
import { prtsCenterpiece } from '../../server/match/botPrtsSecondAlliance.js';
import { allianceDamageMul } from '../../server/match/botPrtsTraits.js';
import { prtsUnitRow } from '../../server/match/botPrtsUnitProfile.js';
import { buildNormalWave } from '../../server/match/waves.js';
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
  // the theater's layout record: the turned copy names its rule and the unit no longer faces away; the first
  // candidate's unit is listed as facing away from every lane
  const ch = turned.label.ch.find((c) => c.u === 201);
  assert.equal(turned.label.k, 'refined');
  assert.ok(ch && ch.r.length > 0 && ch.r.every((r) => typeof r === 'string'), 'the change names the step that made it');
  assert.equal(ch.d0, pick.away);
  assert.equal(ch.d, turned.dirOf(201));
  assert.equal(ch.a, undefined, 'the new facing reaches the lane');
  const rec = prtsLayoutRecord(m, ps, { plans: [plan, turned], best: turned, chosen, limits: { order: 'losses' } });
  assert.equal(rec.win, 1);
  assert.deepEqual(rec.awayFirst.map((a) => a.u), [201], 'her first layout faces away from the lane');
  assert.deepEqual(rec.away, [], 'the fielded one does not');
  assert.equal(rec.chg[0].u, 201);
  assert.deepEqual(rec.chg[0].r, ch.r, 'the winner\'s change carries its rule');
  assert.equal(rec.ids[201], sniper.chessId);
  assert.equal(rec.beat, 'unknown', 'no outcome was simulated');
  h.m.dispose();
});

/** uid → 'tile:facing' of a plan. */
const placesOf = (pl) => new Map([...pl].map(([u, k]) => [u, `${k}:${pl.dirOf(u)}`]));

test('PRTS candidates carry their kind; every moved or turned unit of a refined copy carries its rule (two boards)', (t) => {
  const boards = [{ seed: 101, round: 8 }, { seed: 202, round: 6 }];
  let refined = 0;
  for (const { seed, round } of boards) {
    const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', fake: true, seed, botStrategy: 'prts',
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }] });
    try {
      h.start();
      h.toPrep(round);
      const m = h.m;
      const ps = m.order[0];
      assert.ok(m.wave, 'a prep with a wave');
      m.botRehearsal = 16;
      const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
      assert.ok(job, 'a rehearsal job');
      for (const pl of job.plans) assert.ok(pl.label && typeof pl.label.k === 'string', `seed ${seed}: every candidate has a kind`);
      assert.ok(job.plans.some((pl) => pl.label.k === 'default'), 'her planner\'s base layout is labelled');
      // every refined copy of the first candidate (prtsRefinedPlans): its kind, its steps, and per changed unit the rule
      const base = job.plans[0];
      const copies = prtsRefinedPlans(m, ps, job.chosen, base);
      for (const pl of copies) {
        assert.equal(pl.label.k, 'refined');
        assert.ok(pl.label.st.length > 0);
        const before = placesOf(base);
        const changed = [...placesOf(pl)].filter(([u, x]) => before.get(u) !== x).map(([u]) => u).sort((a, b) => a - b);
        const listed = pl.label.ch.map((c) => c.u).sort((a, b) => a - b);
        assert.deepEqual(listed, changed.slice(0, 12), `seed ${seed}: every moved or turned unit is listed`);
        for (const c of pl.label.ch) {
          assert.ok(c.r.length > 0 && c.r.every((r) => pl.label.st.includes(r)), 'a change names a step of its copy');
          assert.ok(c.f !== c.t || c.d0 !== c.d, 'a change changes something');
        }
        refined++;
      }
      t.diagnostic(`seed ${seed} R${round}: ${job.plans.length} candidates, kinds ${[...new Set(job.plans.map((p) => p.label.k))].join(', ')}, `
        + `${copies.length} refined copies of the first`);
    } finally {
      h.m.dispose();
    }
  }
  assert.ok(refined > 0, 'the boards produced refined copies');
});

test('PRTS layout record: the same choices with recording on and off; the record names the winner and its outcome', (t) => {
  /** One prep's final arrangement at seed 101 round 8 with 6 layouts rehearsed, traced or not. */
  const prep = (traced) => {
    const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', fake: true, seed: 101, botStrategy: 'prts',
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }] });
    try {
      h.start();
      h.toPrep(8);
      const m = h.m;
      const ps = m.order[0];
      m.botRehearsal = 6;
      if (traced) m._prtsTrace = [];
      const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
      job.run();
      const board = [...ps.board].map(([k, p]) => `${p.uid}@${k}:${p.dir}`).sort().join(' ');
      const plans = job.plans.map((pl) => [...placesOf(pl)].sort((a, b) => a[0] - b[0]).join(' '));
      return { choice: job.stats.choice, best: job.plans.indexOf(job.best), board, plans, rec: traced ? prtsLayoutRecord(m, ps, job) : null,
        record: job.limits?.record ?? null, enumerable: Object.keys(job.limits || {}) };
    } finally {
      h.m.dispose();
    }
  };
  const off = prep(false);
  const on = prep(true);
  assert.equal(on.choice, off.choice, 'the same rehearsal choice');
  assert.equal(on.best, off.best);
  assert.deepEqual(on.plans, off.plans, 'the same candidates');
  assert.equal(on.board, off.board, 'the same board (moves) after the arrangement');
  assert.equal(off.record, null, 'nothing recorded without a trace');
  assert.ok(!on.enumerable.includes('record'), 'the record never crosses a frame (not enumerable)');
  assert.ok(on.record.filter(Boolean).length >= 2, 'outcomes recorded');
  const rec = on.rec;
  assert.equal(rec.win, on.best, 'the record names the fielded candidate');
  assert.ok(rec.cands.some((c) => c.i === rec.win) && rec.cands.some((c) => c.i === 0));
  const w = rec.cands.find((c) => c.i === rec.win);
  assert.ok(w.o && (w.o.stop != null || Number.isInteger(w.o.leaks)), 'the winner\'s outcome');
  assert.ok(['first', 'better', 'tied', 'worse'].includes(rec.beat), `beat ${rec.beat}`);
  assert.ok(JSON.stringify(rec).length <= LAYOUT_RECORD_CHARS_MAX, 'within its cap');
  t.diagnostic(`record ${JSON.stringify(rec).length} chars: ${JSON.stringify(rec).slice(0, 600)}`);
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

// ---- LAY1: the battle-start devour (server/match/botPrtsDevour.js) ------------------------------------------------

test('PRTS devour model: order, chain, gains, knock-outs and revives as the sim runs them (core.js devour)', () => {
  const setup = { id: 'x', hit: 5000, hpMul: 1, revives: 1, rowFirst: false, itemBuff: null };
  const unit = (uid, member, hp, baseAtk, tier = 2) => [uid, {
    uid, id: `u${uid}`, member, tier, hp, loss: 4000, baseAtk, atk: baseAtk, block: 1, fourWay: false, respawn: 60, deals: 1,
  }];
  // A B C (members) and D (not one) in a row from the left, all facing right
  const units = new Map([unit(1, true, 9000, 100), unit(2, true, 3000, 200), unit(3, true, 9000, 300), unit(4, false, 100, 50, 1)]);
  const tiles = new Map([[1, '9,2'], [2, '9,3'], [3, '9,4'], [4, '9,5']]);
  const dv = devourOfLayout(setup, units, (uid) => tiles.get(uid), () => 'RIGHT');
  assert.deepEqual(dv.order, [1, 2, 3], 'members act from the left (egirOrder)');
  assert.deepEqual(dv.markedBy.get(1), [2, 3, 4], 'the back member marks the line through the members');
  assert.deepEqual(dv.markedBy.get(2), [3, 4]);
  assert.deepEqual(dv.markedBy.get(3), [4], 'a non-member ends the chain');
  assert.equal(dv.gains.get(1).atk, 550, 'the marker gains the marked base ATK');
  assert.equal(dv.gains.get(3).atk, 50);
  assert.equal(dv.hits.get(3), 2, 'one mark from every member behind it');
  // B falls to the first mark; C takes two (9000 - 2 x 4000 > 0); D falls to the first and its later marks cancel
  assert.deepEqual([...dv.knocked].sort(), [2, 4]);
  assert.deepEqual([...dv.revived], [2], 'the one revive goes to the member');
  assert.deepEqual([...dv.down], [4], 'a non-member stays down');
  assert.equal(dv.stacks, 2 + 2 + 1, 'each devoured operator adds its tier once');
  const none = devourOfLayout({ ...setup, revives: 0 }, units, (uid) => tiles.get(uid), () => 'RIGHT');
  assert.deepEqual([...none.down].sort(), [2, 4], 'without the second tier the member stays down too');
  // the factor: the back member's damage x (ATK + gain) / ATK; a member down misses its redeploy time of the battle
  const f = devourFactors(units, none, 120);
  assert.equal(f.get(1), 1 + 550 / 100);
  assert.equal(f.get(2), (1 + 350 / 200) * (1 - 60 / 120));
});

/** The second-alliance fixture's Ægir board at round 10 (its members by measured deals, top threshold), seed `seed`. */
function devourSeat(seed) {
  const core = Object.keys(DATA.bonds).find((b) => b === devourAlliance()?.id);
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: false, seed,
    seats: Array.from({ length: 4 }, (_, i) => ({ seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true })),
    botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = 10;
  m.disabledBonds = [];
  m.wave = buildNormalWave(gd, m.rngWaves, m.factions, 10);
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.shop.level = 5;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  const top = Math.max(...gd.bond(core).thresholds.filter((t) => t <= 8));
  const members = gd.bond(core).members.filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
    .map((id) => ({ id, deals: prtsUnitRow(gd, id, { round: 10 })?.jobs?.deals || 0 }))
    .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1)).slice(0, top);
  for (const { id } of members) {
    const piece = p0.newPiece('chess', id, { poolCopies: 0 });
    const free = legalTiles(p0.deployMap(), placeClass(p0, gd.chess(id))).map(([r, c]) => tileKey(r, c))
      .filter((k) => !p0.board.has(k)).sort((a, b) => parseKey(b)[0] - parseKey(a)[0] || parseKey(a)[1] - parseKey(b)[1]);
    p0.board.set(free[0], piece);
  }
  p0.recompute();
  m.botRehearsal = 8;
  const job = runSteps(prtsArrangeSteps(m, p0, { final: true, defer: true }));
  return { h, m, gd, p0, core, job, chosen: job.chosen || [...p0.board.values()].filter((p) => p.kind === 'chess') };
}

test('PRTS devour: her model of her first candidate gives each marker the base ATK and block the sim gives it (LAY1)', () => {
  const { h, m, p0, job, chosen } = devourSeat(777);
  try {
    const dv = prtsPlanDevour(m, p0, chosen, job.plans[0]);
    assert.ok(dv, 'the devour is active on the board');
    const b = m.newBattle(job.inputs[0], { preview: true });
    b.start();
    let markers = 0;
    for (const u of b.players[0].units) {
      if (u.kind !== 'op') continue;
      const buff = (u.buffs || []).find((x) => x.key === 'bond:egir:devour');
      const g = dv.gains.get(u.uid);
      assert.equal(buff?.mods?.atkFinal ?? 0, g?.atk ?? 0, `uid ${u.uid}: the base ATK it gained`);
      assert.equal(buff?.mods?.blockCnt ?? 0, g?.block ?? 0, `uid ${u.uid}: the block count it gained`);
      if (g?.atk > 0) markers++;
    }
    assert.ok(markers >= 2, 'a chain on the board');
  } finally {
    h.m.dispose();
  }
});

test('PRTS devour copy: the members re-ordered along a scrambled chain read more devour worth (LAY1)', () => {
  const { h, m, gd, p0, job, chosen } = devourSeat(777);
  try {
    const plan = job.plans[0];
    const dv = prtsPlanDevour(m, p0, chosen, plan);
    const setup = devourSetup(gd, p0, p0.bonds);
    const units = devourUnits(gd, p0, chosen, setup, m.round);
    const worth = (pl) => devourWorth(units, prtsPlanDevour(m, p0, chosen, pl), m.wave.timeLimit);
    // the receiver (most base ATK gained) trades tiles with the member that gains least, both legal on the other's
    const byGain = [...dv.gains].sort((a, b) => b[1].atk - a[1].atk).map(([uid]) => uid);
    const legal = (uid, key) => legalTiles(p0.deployMap(), placeClass(p0, gd.chess(chosen.find((p) => p.uid === uid).id)))
      .some(([r, c]) => tileKey(r, c) === key);
    const top = byGain[0];
    const low = byGain.slice().reverse().find((u) => u !== top && legal(u, plan.get(top)) && legal(top, plan.get(u)));
    assert.ok(low != null, 'a legal trade');
    const scrambled = new LayoutPlan(plan);
    for (const [uid, dir] of plan.dirs) scrambled.dirs.set(uid, dir);
    scrambled.set(top, plan.get(low));
    scrambled.set(low, plan.get(top));
    scrambled.dirs.set(top, plan.dirOf(low));
    scrambled.dirs.set(low, plan.dirOf(top));
    const copy = prtsDevourPlan(m, p0, chosen, scrambled);
    assert.ok(copy, 'the copy is made');
    assert.ok(worth(copy) > worth(scrambled) + 0.01, `devour worth ${worth(copy)} over ${worth(scrambled)}`);
    // only members trade, and each takes its new tile's facing: the set of tiles and facings stays
    const shape = (pl) => [...pl].map(([uid, k]) => `${k}:${pl.dirOf(uid)}`).sort().join(' ');
    assert.equal(shape(copy), shape(scrambled));
  } finally {
    h.m.dispose();
  }
});

test('PRTS devour reading: the line\'s back member carries the gain, the centerpiece reads it (LAY1)', () => {
  const { h, m, p0, core } = devourSeat(42);
  try {
    const cp = prtsCenterpiece(m, p0, core);
    assert.ok(cp.devour, 'the core devours');
    const back = cp.devour.line[0];
    assert.ok(cp.devour.factors.get(back) > 1, 'the back of the line gains');
    const dealsOf = (id) => prtsUnitRow(m.gd, id, { round: m.round })?.jobs?.deals || 0;
    const top = cp.carriers.map((u) => u.id).sort((a, b) => dealsOf(b) - dealsOf(a))[0];
    assert.equal(back, top, 'the most measured deals at the back');
    const onBoard = [...p0.board.values()].find((p) => p.kind === 'chess' && p.id === back);
    assert.ok(onBoard, 'the back member is fielded');
    const read = allianceDamageMul(m, p0, null, back);
    assert.ok(read.devour > 1, 'her multiplier for it carries the devour');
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

test('PRTS route exposure: ground stops at a full blocker, overflows when heavy or crowded, flyers pass through (LAY2)', () => {
  const params = { hold: 4, secondHold: 0.5, healHold: 0.5, spread: 99 };
  const route = { tiles: ['0,0', '0,1', '0,2', '0,3'], tileTime: 1, dwell: 0, fly: false, n: 1, blockWeight: 1 };
  const coverBehind = new Map([['0,3', { g: 100, a: 100 }]]);
  const coverFront = new Map([['0,0', { g: 100, a: 100 }]]);
  const coverAtBlocker = new Map([['0,1', { g: 100, a: 100 }]]);
  const heal = new Map();
  const fullBlock = new Map([['0,1', 2]]);

  // Full blocker stops single ground enemy (blk 2 >= concurrent 1): tile 0,3 behind it gets 0 exposure.
  assert.equal(prtsRouteExposureTiles(route, coverBehind, heal, fullBlock, params), 0);
  // Tile before blocker still receives full walk exposure.
  assert.equal(prtsRouteExposureTiles(route, coverFront, heal, fullBlock, params), 100);
  // Blocker tile receives walk + hold exposure (1 + 4 * 2 = 9 s * 100 = 900).
  assert.equal(prtsRouteExposureTiles(route, coverAtBlocker, heal, fullBlock, params), 900);

  // Heavy enemy (blockWeight 3 > blk 2): heldShare = 2/3, remaining = 1/3 leaks past to 0,3.
  const heavyExp = prtsRouteExposureTiles({ ...route, blockWeight: 3 }, coverBehind, heal, fullBlock, params);
  assert.ok(Math.abs(heavyExp - (100 / 3)) < 1e-6, `heavy overflow exposure ${heavyExp}`);

  // Crowded route (n = 9 -> concurrent = 1 + 8*0.25 = 3 > blk 2): 1/3 leaks past to 0,3.
  const crowdExp = prtsRouteExposureTiles({ ...route, n: 9 }, coverBehind, heal, fullBlock, params);
  assert.ok(Math.abs(crowdExp - (100 / 3)) < 1e-6, `crowded overflow exposure ${crowdExp}`);

  // Flyers ignore ground blockers and accrue air cover across every tile.
  const flyExp = prtsRouteExposureTiles({ ...route, fly: true }, coverBehind, heal, fullBlock, params);
  assert.equal(flyExp, 100);
});

test('PRTS native placement: front-lane blockers and dealers face incoming ground enemies instead of behind the line (LAY2)', () => {
  const { h, m, ps } = prepSeat();
  try {
    const pool = Object.entries(DATA.chess).filter(([, c]) => c && !c.isGolden && !c.diyFor && c.visible !== false && c.attackKind !== 'heal');
    const blocker = pool.find(([, c]) => (c.stats?.blockCnt ?? 0) >= 2 && (c.position === 'MELEE' || c.position === 'ALL'));
    const ranged = pool.filter(([, c]) => c.position === 'RANGED' && (c.rangeGrid?.length || 0) >= 6).slice(0, 2);
    const chosen = [blocker, ...ranged].filter(Boolean);
    assert.ok(chosen.length >= 2, 'found blocker and ranged units in data');
    const pieces = [];
    for (const [id] of chosen) {
      const p = give(m, ps, id, 'hand');
      if (p) pieces.push(p);
    }
    assert.ok(pieces.length >= 2, 'placed sample units');
    const plan = runSteps(prtsPlanLayoutSteps(m, ps, pieces));
    for (const p of pieces) {
      const k = plan.get(p.uid);
      if (k) ps.move(p.uid, { zone: 'board', tile: k, dir: plan.dirs.get(p.uid) || 'RIGHT' });
    }
    const rec = prtsLayoutRecord(m, ps, { plans: [plan], best: plan });
    assert.ok(rec, 'layout record produced');
    assert.equal(rec.away.length, 0, `expected no unit facing away, got ${JSON.stringify(rec.away)}`);
  } finally {
    h.m.dispose();
  }
});

test('PRTS route exposure: minRemaining keeps overflow walk exposure downstream while upstream dominates (LAY3)', () => {
  const params = { hold: 4, secondHold: 0.5, healHold: 0.5, spread: 99, minRemaining: 0.25 };
  const route = { tiles: ['0,0', '0,1', '0,2', '0,3'], tileTime: 1, dwell: 0, fly: false, n: 1, blockWeight: 1 };
  const coverFront = new Map([['0,0', { g: 100, a: 100 }]]);
  const coverAtBlocker = new Map([['0,1', { g: 100, a: 100 }]]);
  const coverBehind = new Map([['0,3', { g: 100, a: 100 }]]);
  const heal = new Map();
  const fullBlock = new Map([['0,1', 2]]);

  const front = prtsRouteExposureTiles(route, coverFront, heal, fullBlock, params);
  const atBlock = prtsRouteExposureTiles(route, coverAtBlocker, heal, fullBlock, params);
  const behind = prtsRouteExposureTiles(route, coverBehind, heal, fullBlock, params);

  assert.equal(front, 100);
  assert.equal(atBlock, 900);
  assert.equal(behind, 25);
  assert.ok(front > behind && atBlock > front, 'upstream exposure dominates overflow tail');

  // Clamped to [0, 1] and default 0 remains unchanged.
  assert.equal(prtsRouteExposureTiles(route, coverBehind, heal, fullBlock, { ...params, minRemaining: 0 }), 0);
  assert.equal(prtsRouteExposureTiles(route, coverBehind, heal, fullBlock, { ...params, minRemaining: -1 }), 0);
  assert.equal(prtsRouteExposureTiles(route, coverBehind, heal, fullBlock, { ...params, minRemaining: 2 }), 100);
});

test('PRTS native placement: medic prefers supported road tile covering allies over off-road tile covering none (LAY3)', () => {
  const { h, m, ps, model } = prepSeat();
  try {
    const rt = model.routes.filter((r) => !r.fly && r.tiles.length >= 3).sort((a, b) => b.tiles.length - a.tiles.length)[0];
    assert.ok(rt, 'a ground route with at least 3 tiles');

    const bIdx = 1;
    const rIdx = 2;
    const prevKey = rt.tiles[bIdx - 1];
    const bKey = rt.tiles[bIdx];
    const rKey = rt.tiles[rIdx];
    const [br, bc] = parseKey(bKey);
    const [rr, rc] = parseKey(rKey);

    const blockerEntry = Object.entries(DATA.chess).find(([, c]) => {
      if (!c || c.isGolden || c.diyFor || c.visible === false || c.attackKind === 'heal') return false;
      if ((c.stats?.blockCnt ?? 0) < 2 || (c.position !== 'MELEE' && c.position !== 'ALL')) return false;
      return ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => {
        const cov = new Set(rangeTiles(c, br, bc, dir));
        return cov.has(rKey) && cov.has(bKey) && cov.has(prevKey);
      });
    });
    const medicEntry = Object.entries(DATA.chess).find(([, c]) => {
      if (!c || c.isGolden || c.diyFor || c.visible === false || c.attackKind !== 'heal') return false;
      return ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => rangeTiles(c, rr, rc, dir).includes(bKey));
    });
    assert.ok(blockerEntry && medicEntry, 'found blocker covering adjacent road tiles and medic covering blocker');

    const [medicId, medicRec] = medicEntry;
    const [blockerId] = blockerEntry;
    const blocker = give(m, ps, blockerId, 'hand');
    const medic = give(m, ps, medicId, 'hand');
    assert.ok(blocker && medic, 'created blocker and medic pieces');

    // Pick an off-road tile well outside medic range of bKey.
    const allKeys = [...ps.deployMap().keys()];
    const farKey = allKeys.find((k) => {
      if (model.ground.has(k) || k === bKey || k === rKey) return false;
      const [fr, fc] = parseKey(k);
      return ['RIGHT', 'LEFT', 'UP', 'DOWN'].every((dir) => !rangeTiles(medicRec, fr, fc, dir).includes(bKey));
    });
    assert.ok(farKey, 'found an off-road tile out of range of the blocker');

    const testMap = new Map([
      [bKey, 'melee'],
      [rKey, 'all'],
      [farKey, 'ranged'],
    ]);
    const wrappedPs = Object.create(ps);
    wrappedPs.deployMap = () => testMap;

    const plan = runSteps(prtsPlanLayoutSteps(m, wrappedPs, [blocker, medic]));
    assert.equal(plan.get(blocker.uid), bKey, 'blocker stands on the forward road tile');
    assert.equal(plan.get(medic.uid), rKey, 'medic prefers supported road tile covering ally over empty off-road tile');
  } finally {
    h.m.dispose();
  }
});

test('PRTS native placement: token pieces respect summonRange and summonExcluded (LAY3)', () => {
  const { h, m, ps } = prepSeat();
  try {
    const tokEntry = Object.entries(DATA.tokens).find(([, t]) => t && t.placeable && t.position === 'ALL');
    assert.ok(tokEntry, 'found a placeable ALL-position token in data');
    const [tokId] = tokEntry;
    const legal = legalTiles(ps.deployMap(), 'all').map(([r, c]) => tileKey(r, c));
    assert.ok(legal.length >= 3, 'enough legal tiles on map');
    const [excludedKey, allowedKey] = legal;
    const piece = { uid: 99001, id: tokId, kind: 'token' };

    const psRange = Object.create(ps);
    psRange.summonRange = () => new Set([allowedKey]);
    psRange.summonExcluded = () => null;
    const planRange = runSteps(prtsPlanLayoutSteps(m, psRange, [piece]));
    assert.equal(planRange.get(piece.uid), allowedKey, 'token restricted to summonRange');

    const psExcl = Object.create(ps);
    psExcl.summonRange = () => new Set([excludedKey, allowedKey]);
    psExcl.summonExcluded = () => new Set([excludedKey]);
    const planExcl = runSteps(prtsPlanLayoutSteps(m, psExcl, [piece]));
    assert.equal(planExcl.get(piece.uid), allowedKey, 'token skips summonExcluded tile');

    const psEmpty = Object.create(ps);
    psEmpty.summonRange = () => new Set();
    psEmpty.summonExcluded = () => null;
    const planEmpty = runSteps(prtsPlanLayoutSteps(m, psEmpty, [piece]));
    assert.equal(planEmpty.has(piece.uid), false, 'token not placed when summonRange is empty');
  } finally {
    h.m.dispose();
  }
});

test('PRTS placement cleanup: no planLayoutSteps or legacy boss helper references and wave rehearsals carry native lay2 candidates without legacy labels (LAY3)', () => {
  const src = readFileSync(new URL('../../server/match/botPrtsPlacement.js', import.meta.url), 'utf8');
  for (const name of ['planLayoutSteps', 'leaderChainPlan', 'leaderHoldPlansSteps', 'devourFeedSteps']) {
    assert.equal(new RegExp(`\\b${name}\\b`).test(src), false, `botPrtsPlacement.js has no ${name} references`);
  }

  for (const stepsFn of [prtsArrangeSteps, prtsNormalSustainArrangeSteps]) {
    const h = makeMatch({
      mode: 'solo',
      difficulty: 'ABYSS',
      fake: true,
      seed: 101,
      botStrategy: 'prts',
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }],
    });
    try {
      h.start();
      h.toPrep(8);
      const m = h.m;
      const ps = m.order[0];
      assert.ok(m.wave, 'a prep with a wave');
      m.botRehearsal = 16;
      const job = runSteps(stepsFn(m, ps, { final: true, defer: true }));
      assert.ok(job && job.plans.length > 0, 'rehearsal job produced candidates');
      const kinds = job.plans.map((pl) => pl.label?.k);
      assert.equal(kinds.some((k) => k === 'legacy' || k === 'legacy-safe' || k === 'legacy-variant'), false,
        `unexpected legacy label in ${kinds.join(', ')}`);
      // When LAY2 yields a layout distinct from default, it appears tagged 'lay2-soft' or 'lay2'.
      const nativeTags = new Set(kinds);
      assert.ok(nativeTags.has('default'), 'default candidate present');
      assert.ok(src.includes("'lay2-soft'") && src.includes("'lay2'"), 'native lay2 tags wired');
    } finally {
      h.m.dispose();
    }
  }
});

test('PRTS native placement: seeded pre-placed blockers let medics pick covering tile/facing without adding seeded uids to out', () => {
  const { h, m, ps, model } = prepSeat();
  try {
    const rt = model.routes.filter((r) => !r.fly && r.tiles.length >= 3).sort((a, b) => b.tiles.length - a.tiles.length)[0];
    assert.ok(rt, 'a ground route with at least 3 tiles');

    const bKey = rt.tiles[1];
    const rKey = rt.tiles[2];
    const [rr, rc] = parseKey(rKey);

    const blockerEntry = Object.entries(DATA.chess).find(([, c]) => (
      c && !c.isGolden && !c.diyFor && c.visible !== false && c.attackKind !== 'heal'
      && (c.stats?.blockCnt ?? 0) >= 2 && (c.position === 'MELEE' || c.position === 'ALL')
    ));
    const medicEntry = Object.entries(DATA.chess).find(([, c]) => (
      c && !c.isGolden && !c.diyFor && c.visible !== false && c.attackKind === 'heal'
      && ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => rangeTiles(c, rr, rc, dir).includes(bKey))
    ));
    assert.ok(blockerEntry && medicEntry, 'found blocker and medic covering bKey from rKey');

    const [blockerId] = blockerEntry;
    const [medicId, medicRec] = medicEntry;
    const blocker = give(m, ps, blockerId, 'hand');
    const medic = give(m, ps, medicId, 'hand');
    assert.ok(blocker && medic, 'created blocker and medic pieces');

    const farKey = [...ps.deployMap().keys()].find((k) => {
      if (model.ground.has(k) || k === bKey || k === rKey) return false;
      const [fr, fc] = parseKey(k);
      return ['RIGHT', 'LEFT', 'UP', 'DOWN'].every((dir) => !rangeTiles(medicRec, fr, fc, dir).includes(bKey));
    });
    assert.ok(farKey, 'found an off-road tile outside medic range of bKey');

    const testMap = new Map([
      [bKey, 'melee'],
      [rKey, 'all'],
      [farKey, 'ranged'],
    ]);
    const wrappedPs = Object.create(ps);
    wrappedPs.deployMap = () => testMap;

    // Without seeded, occupied hides the blocker so the medic prefers the empty off-road tile.
    const unseeded = runSteps(prtsPlanLayoutSteps(
      m,
      wrappedPs,
      [medic],
      LAYOUT_PARAMS,
      { occupied: new Set([bKey]) },
    ));
    assert.equal(unseeded.get(medic.uid), farKey, 'without seeded, medic falls back to off-road tile');

    // With seeded, the medic sees the pre-placed blocker and picks the tile/facing that heals it.
    const seededPlan = runSteps(prtsPlanLayoutSteps(
      m,
      wrappedPs,
      [medic],
      LAYOUT_PARAMS,
      {
        occupied: new Set([bKey]),
        seeded: [{ piece: blocker, key: bKey, dir: 'RIGHT' }],
      },
    ));
    assert.equal(seededPlan.has(blocker.uid), false, 'seeded blocker is not emitted into out');
    assert.equal(seededPlan.get(medic.uid), rKey, 'medic chooses tile covering seeded blocker');
    assert.equal(
      rangeTiles(medicRec, rr, rc, seededPlan.dirOf(medic.uid)).includes(bKey),
      true,
      'chosen facing covers the seeded blocker',
    );
  } finally {
    h.m.dispose();
  }
});

test('PRTS native placement: preferHigh stays active even when roadPenalty === 0 so all-class melee-base units avoid lethal boss roads', () => {
  const { h, m, ps, model } = prepSeat();
  try {
    const rt = model.routes.filter((r) => !r.fly && r.tiles.length >= 3).sort((a, b) => b.tiles.length - a.tiles.length)[0];
    assert.ok(rt, 'a ground route with at least 3 tiles');

    const unitEntry = Object.entries(DATA.chess).find(([, c]) => (
      c && !c.isGolden && !c.diyFor && c.visible !== false && c.attackKind !== 'heal'
      && basePositionClass(c) === 'melee' && placeClass(ps, c) === 'all'
    ));
    assert.ok(unitEntry, 'found an all-class melee-base operator in data');
    const [unitId, unitRec] = unitEntry;
    const unit = give(m, ps, unitId, 'hand');
    assert.ok(unit, 'created unit piece');

    const groundKey = rt.tiles[1];
    // Find an off-road tile that covers at least one ground tile (for preferHigh), but NOT groundKey.
    const highKey = [...ps.deployMap().keys()].find((k) => {
      if (model.ground.has(k) || k === groundKey) return false;
      const [hr, hc] = parseKey(k);
      return ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => {
        const cov = rangeTiles(unitRec, hr, hc, dir);
        return cov.some((ck) => model.ground.has(ck)) && !cov.includes(groundKey);
      });
    });
    assert.ok(highKey, 'found a high tile covering another ground tile but not groundKey');

    const testMap = new Map([
      [groundKey, 'melee'],
      [highKey, 'ranged'],
    ]);
    const wrappedPs = Object.create(ps);
    wrappedPs.deployMap = () => testMap;

    const holdTiles = new Set([groundKey]);
    const withPenalty = runSteps(prtsPlanLayoutSteps(
      m,
      wrappedPs,
      [unit],
      { ...LAYOUT_PARAMS, roadPenalty: 0.05, body: 1000, holdTiles },
    ));
    assert.equal(withPenalty.get(unit.uid), highKey, 'roadPenalty > 0 keeps preferHigh active');

    const zeroPenalty = runSteps(prtsPlanLayoutSteps(
      m,
      wrappedPs,
      [unit],
      { ...LAYOUT_PARAMS, roadPenalty: 0, body: 1000, holdTiles },
    ));
    assert.equal(zeroPenalty.get(unit.uid), highKey, 'roadPenalty === 0 still keeps preferHigh active');
  } finally {
    h.m.dispose();
  }
});

test('PRTS prep-end cache: reuses lineup-only key on non-positional boards and separates placements on positional boards', () => {
  const h = makeMatch({
    mode: 'solo',
    difficulty: 'ABYSS',
    fake: true,
    seed: 101,
    botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }],
  });
  try {
    h.start();
    h.toPrep(4);
    const m = h.m;
    const ps = m.order[0];
    const gd = m.gd;
    assert.ok(m.wave, 'a prep with a wave');

    const isPositional = (id) => (gd.chess(id)?.garrisonIds || []).some((gid) => {
      const g = gd.garrison(gid);
      return g?.eventType === 'SERVER_PREP_FIN'
        && (g.effectKey === 'SERVER_ADD_BOND_POSITION'
          || g.effectKey === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN'
          || g.bbStr?.add_method === 'same_row');
    });

    const plainIds = Object.keys(DATA.chess).filter((id) => {
      const rec = gd.chess(id);
      return rec && !rec.isGolden && !rec.diyFor && rec.visible !== false
        && !isPositional(id) && legalKeys(ps, rec).length >= 2;
    }).slice(0, 2);
    const posId = Object.keys(DATA.chess).find((id) => {
      const rec = gd.chess(id);
      return rec && !rec.isGolden && !rec.diyFor && rec.visible !== false
        && isPositional(id) && legalKeys(ps, rec).length >= 2;
    });
    assert.equal(plainIds.length, 2, 'found two non-positional operators');
    assert.ok(posId, 'found a positional SERVER_PREP_FIN operator');

    let botForCalls = 0;
    const origBotFor = m.botFor.bind(m);
    m.botFor = (p) => {
      botForCalls += 1;
      return origBotFor(p);
    };

    const a = give(m, ps, plainIds[0], 'hand');
    const b = give(m, ps, plainIds[1], 'hand');
    const aTiles = legalKeys(ps, gd.chess(a.id));
    const bTiles = legalKeys(ps, gd.chess(b.id));
    const pair1 = [aTiles[0], bTiles.find((k) => k !== aTiles[0])];
    const pair2 = [aTiles.find((k) => k !== pair1[0] && k !== pair1[1]) ?? aTiles[1], pair1[0]];

    const plainBoard1 = new Map([[pair1[0], { ...a, dir: 'RIGHT' }], [pair1[1], { ...b, dir: 'RIGHT' }]]);
    const plainBoard2 = new Map([[pair2[0], { ...a, dir: 'LEFT' }], [pair2[1], { ...b, dir: 'UP' }]]);
    const r1 = prtsPrepEndState(m, ps, plainBoard1);
    const afterFirst = botForCalls;
    assert.ok(afterFirst > 0, 'first non-positional call builds one shadow clone');
    const r2 = prtsPrepEndState(m, ps, plainBoard2);
    assert.equal(botForCalls, afterFirst, 'second placement of same non-positional lineup hits cache');
    assert.deepEqual(r2, r1, 'cached result matches first');

    const pos = give(m, ps, posId, 'hand');
    const posTiles = legalKeys(ps, gd.chess(pos.id));
    const aSet = new Set(aTiles);
    const bSet = new Set(bTiles);
    const posSet = new Set(posTiles);

    let midKey = null;
    let leftKey = null;
    let rightKey = null;
    for (const k of posTiles) {
      const [r, c] = k.split(',').map(Number);
      const lk = `${r},${c - 1}`;
      const rk = `${r},${c + 1}`;
      if (aSet.has(lk) && bSet.has(rk)) {
        midKey = k;
        leftKey = lk;
        rightKey = rk;
        break;
      }
      if (aSet.has(rk) && bSet.has(lk)) {
        midKey = k;
        leftKey = rk;
        rightKey = lk;
        break;
      }
    }
    const apartKey = posTiles.find((k) => {
      if (k === midKey || k === leftKey || k === rightKey) return false;
      const [r, c] = k.split(',').map(Number);
      const adj = [`${r},${c - 1}`, `${r},${c + 1}`, `${r - 1},${c}`, `${r + 1},${c}`];
      return !adj.includes(leftKey) && !adj.includes(rightKey);
    }) ?? posTiles.find((k) => k !== midKey && k !== leftKey && k !== rightKey);
    assert.ok(midKey && leftKey && rightKey && apartKey && posSet.has(midKey), 'found adjacent neighbor tiles for positional piece');

    const posBoard1 = new Map([
      [leftKey, { ...a, dir: 'RIGHT' }],
      [rightKey, { ...b, dir: 'RIGHT' }],
      [apartKey, { ...pos, dir: 'RIGHT' }],
    ]);
    const posBoard2 = new Map([
      [leftKey, { ...a, dir: 'RIGHT' }],
      [rightKey, { ...b, dir: 'RIGHT' }],
      [midKey, { ...pos, dir: 'RIGHT' }],
    ]);
    const posBoard3 = new Map([
      [leftKey, { ...a, dir: 'RIGHT' }],
      [rightKey, { ...b, dir: 'RIGHT' }],
      [midKey, { ...pos, dir: 'LEFT' }],
    ]);
    prtsPrepEndState(m, ps, posBoard1);
    const afterPos1 = botForCalls;
    assert.ok(afterPos1 > afterFirst, 'positional board builds its own shadow clone');
    prtsPrepEndState(m, ps, posBoard2);
    const afterPos2 = botForCalls;
    assert.ok(afterPos2 > afterPos1, 'different neighbor target on positional board misses cache');
    prtsPrepEndState(m, ps, posBoard3);
    const afterPos3 = botForCalls;
    assert.ok(afterPos3 > afterPos2, 'different facing relative to neighbors on positional board misses cache');
  } finally {
    h.m.dispose();
  }
});

test('PRTS rehearsal budget: keeps full botRehearsal count on R4 and R8 without an early-round cap', () => {
  const probeAtRound = (round, capUnits = 0) => {
    const h = makeMatch({
      mode: 'solo',
      difficulty: 'ABYSS',
      fake: true,
      seed: 101,
      botStrategy: 'prts',
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }],
    });
    try {
      h.start();
      h.toPrep(round);
      const m = h.m;
      const ps = m.order[0];
      assert.ok(m.wave, `round ${round} has a wave`);
      if (capUnits > 0) {
        const extraIds = Object.keys(DATA.chess).filter((id) => {
          const rec = m.gd.chess(id);
          return rec && !rec.isGolden && !rec.diyFor && rec.visible !== false
            && (m.gd.tierOf(id) || 1) <= 3 && legalKeys(ps, rec).length >= 3;
        }).slice(0, capUnits);
        for (const id of extraIds) {
          const p = give(m, ps, id, 'hand');
          if (!p) continue;
          const tile = legalKeys(ps, m.gd.chess(id)).find((k) => !ps.board.has(k));
          if (tile) {
            const [r, c] = parseKey(tile);
            ps.move(p.uid, { area: 'board', row: r, col: c }, 'RIGHT');
          }
        }
      }
      m.botRehearsal = 40;
      const job = runSteps(prtsArrangeSteps(m, ps, { final: true, defer: true }));
      assert.ok(job, `round ${round} returned a rehearsal job`);
      return { count: job.plans.length, limit: job.limits?.candidateLimit ?? job.plans.length };
    } finally {
      h.m.dispose();
    }
  };

  const r4 = probeAtRound(4, 5);
  assert.ok(r4.limit > 12 && r4.limit <= 40, `R4 candidateLimit ${r4.limit} (expected 13..40)`);
  assert.ok(r4.count > 12, `R4 built ${r4.count} plans (expected > 12)`);
  const r8 = probeAtRound(8);
  assert.ok(r8.limit > 12 && r8.limit <= 40, `R8 candidateLimit ${r8.limit} (expected 13..40)`);
  assert.ok(r8.count > 12, `R8 built ${r8.count} plans (expected > 12)`);
});

test('PRTS boss candidates: prtsHiddenCoreArrangeSteps tags generators explicitly instead of generic boss', () => {
  const { h, m, p0, gd } = devourSeat(777);
  try {
    const bossWave = m.wave;
    m.round = gd.bossRound;
    m.wave = null;
    m.bossId = 'boss_1';
    m.bossGroupOf = () => ({ wave: bossWave, side: 'L', id: 'g0', players: [p0.playerId] });
    m.botRehearsal = 16;
    const job = runSteps(prtsHiddenCoreArrangeSteps(m, p0, { final: true, defer: true }));
    assert.ok(job && job.plans.length >= 2, 'boss round returned multiple candidates');
    const kinds = job.plans.map((pl) => pl.label?.k);
    assert.equal(kinds.includes('boss'), false, `expected no generic 'boss' tag, got: ${kinds.join(', ')}`);
    assert.ok(kinds.includes('default'), `expected 'default' candidate, got: ${kinds.join(', ')}`);
  } finally {
    h.m.dispose();
  }
});

test('AN3: buildOneShortLineup handles 6->5 and 7->5 while buildThresholdUpLineup handles 5->6 for kjeragShip', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 777,
    botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }],
  });
  const m = h.m;
  try {
    h.start();
    h.toPrep(10);
    const ps = m.order[0];
    const gd = m.gd;
    for (const p of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
      if (p?.kind === 'chess') ps.sell(p.uid);
    }
    ps.botStrategyState = { prts: { focus: 'kjeragShip', role: 'anchor' } };
    const kj = (gd.bond('kjeragShip')?.members || [])
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    const outsiders = Object.keys(DATA.chess).filter((id) => {
      const rec = gd.chess(id);
      return rec && !rec.isGolden && !rec.diyFor && rec.visible !== false
        && !(rec.bonds || []).includes('kjeragShip');
    });
    assert.ok(kj.length >= 7 && outsiders.length >= 3, 'enough Kjerag and non-Kjerag units');

    // 6 -> 5 (exact threshold step-down)
    const six = kj.slice(0, 6).map((id) => give(m, ps, id, 'hand'));
    give(m, ps, outsiders[0], 'hand');
    ps.recompute();
    const down6 = buildOneShortLineup(m, ps, six);
    assert.ok(down6 && down6.count === 5 && down6.swaps.length === 1, `expected 6->5 in 1 swap, got ${JSON.stringify(down6?.count)}`);

    // 7 -> 5 (bidirectional 2-swap step-down for suppressor over threshold)
    const seven = [...six, give(m, ps, kj[6], 'hand')];
    give(m, ps, outsiders[1], 'hand');
    ps.recompute();
    const down7 = buildOneShortLineup(m, ps, seven);
    assert.ok(down7 && down7.count === 5 && down7.swaps.length === 2, `expected 7->5 in 2 swaps, got count=${down7?.count} swaps=${down7?.swaps?.length}`);

    // 5 -> 6 (threshold-up step when a unique benched Kjerag member exists)
    const five = [...kj.slice(0, 5).map((id) => ps.allChess().find((p) => p.id === id)), ps.allChess().find((p) => p.id === outsiders[0])];
    ps.recompute();
    const up5 = buildThresholdUpLineup(m, ps, five);
    assert.ok(up5 && up5.count >= 6 && up5.swaps.length === 1, `expected 5->6 in 1 swap, got count=${up5?.count} swaps=${up5?.swaps?.length}`);
  } finally {
    m.dispose();
  }
});

// ---- UV3: positional stack areas (adjacent alliance auras & front-tile stack grants) ------------------------------

function stackAreaTestSeat(seed, layers) {
  const h = makeMatch({
    mode: 'solo',
    difficulty: 'ABYSS',
    fake: true,
    seed,
    botStrategy: 'prts',
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true }],
  });
  h.start();
  h.toPrep(8);
  const m = h.m;
  const ps = m.order[0];
  const gd = m.gd;
  m.disabledBonds = [];
  for (const p of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (p?.kind === 'chess') ps.sell(p.uid);
  }
  ps.layers = { skillfulShip: layers };
  const members = (gd.bond('skillfulShip')?.members || [])
    .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor && gd.chess(id)?.visible !== false);
  const rangedCarry = Object.keys(DATA.chess)
    .map((id) => gd.chess(id))
    .filter((rec) => rec && !rec.isGolden && !rec.diyFor && rec.visible !== false
      && !(rec.bonds || []).includes('skillfulShip')
      && rec.position === 'RANGED'
      && (prtsUnitRow(gd, rec.chessId, { round: 8 })?.jobs?.deals || 0) > 0)
    .sort((a, b) => (prtsUnitRow(gd, b.chessId, { round: 8 })?.jobs?.deals || 0)
      - (prtsUnitRow(gd, a.chessId, { round: 8 })?.jobs?.deals || 0))[0];
  assert.ok(members.length >= 2 && rangedCarry, 'fixture has skillfulShip members and a non-member ranged carry');
  const pA = give(m, ps, members[0], 'hand');
  const pB = give(m, ps, members[1], 'hand');
  const pCarry = give(m, ps, rangedCarry.chessId, 'hand');
  return { h, m, ps, gd, pA, pB, pCarry };
}

test('UV3: prtsStackAreaPlan moves an uncovered carry into N4 aura, respects N8 diagonal coverage, and works on boss rounds', () => {
  const { h, m, ps, gd, pA, pB, pCarry } = stackAreaTestSeat(777, 10);
  try {
    const recA = gd.chess(pA.id);
    const recB = gd.chess(pB.id);
    const recC = gd.chess(pCarry.id);
    const legalA = legalKeys(ps, recA);
    const legalB = new Set(legalKeys(ps, recB));
    const legalC = new Set(legalKeys(ps, recC));
    const isOrth = (k1, k2) => {
      const [r1, c1] = parseKey(k1);
      const [r2, c2] = parseKey(k2);
      return Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1;
    };
    const isDiag = (k1, k2) => {
      const [r1, c1] = parseKey(k1);
      const [r2, c2] = parseKey(k2);
      return Math.abs(r1 - r2) === 1 && Math.abs(c1 - c2) === 1;
    };
    const isAdj8 = (k1, k2) => isOrth(k1, k2) || isDiag(k1, k2);
    const model = fieldModel(m, ps, false);
    const touchesLane = (k) => ['RIGHT', 'LEFT', 'UP', 'DOWN'].some((dir) => {
      const [r, c] = parseKey(k);
      return rangeTiles(recC, r, c, dir).some((t) => model.index.has(t));
    });

    // Find a member tile kA with a legal diagonal carry tile kDiag (not orthogonal to kA/kB)
    // and an empty legal orthogonal carry tile kOrth adjacent to kA, both reaching a lane.
    let setup = null;
    for (const kA of legalA) {
      const kOrth = [...legalC].find((k) => k !== kA && isOrth(kA, k) && touchesLane(k));
      if (!kOrth) continue;
      const kDiag = [...legalC].find((k) => k !== kA && k !== kOrth && isDiag(kA, k) && touchesLane(k));
      if (!kDiag) continue;
      const kB = [...legalB].find((k) => k !== kA && k !== kOrth && k !== kDiag && !isAdj8(k, kDiag));
      if (!kB) continue;
      setup = { kA, kB, kOrth, kDiag };
      break;
    }
    assert.ok(setup, 'found legal N4/N8 test geometry');

    const chosen = [pA, pB, pCarry];
    const base = new LayoutPlan([[pA.uid, setup.kA], [pB.uid, setup.kB], [pCarry.uid, setup.kDiag]]);
    base.dirs.set(pA.uid, 'RIGHT');
    base.dirs.set(pB.uid, 'RIGHT');
    base.dirs.set(pCarry.uid, 'RIGHT');

    // At 10 stacks (N4), diagonal is NOT covered -> prtsStackAreaPlan proposes a move covering the carry.
    const moved = prtsStackAreaPlan(m, ps, chosen, base);
    assert.ok(moved, 'proposes a stack-area candidate at 10 stacks');
    assert.equal(base.get(pCarry.uid), setup.kDiag, 'base plan is not mutated');
    const coveredAfter = (pl) => isOrth(pl.get(pCarry.uid), pl.get(pA.uid)) || isOrth(pl.get(pCarry.uid), pl.get(pB.uid));
    assert.ok(coveredAfter(moved), 'carry ends orthogonally adjacent to a skillfulShip member');
    assert.ok(legalC.has(moved.get(pCarry.uid)), 'carry stays on a legal tile');

    // prtsRefinedPlans exposes a stackArea candidate on normal waves.
    const refined = prtsRefinedPlans(m, ps, chosen, base);
    assert.ok(refined.some((pl) => pl.label?.st?.includes('stackArea')), 'prtsRefinedPlans emits stackArea step');

    // Works on boss rounds (m.wave === null).
    const savedWave = m.wave;
    m.round = gd.bossRound;
    m.wave = null;
    m.bossId = 'boss_1';
    m.bossGroupOf = () => ({ wave: savedWave, side: 'L', id: 'g0', players: [ps.playerId] });
    const bossPlan = prtsStackAreaPlan(m, ps, chosen, base);
    assert.ok(bossPlan && coveredAfter(bossPlan), 'works on boss rounds with m.wave === null');
    m.wave = savedWave;
    m.round = 8;

    // At 40 stacks (N8), the diagonal tile IS already covered -> returns null (takes no slot).
    ps.layers = { skillfulShip: 40 };
    assert.equal(prtsStackAreaPlan(m, ps, chosen, base), null, 'N8 diagonal carry needs no move');

    // With no active adjacent stack area, returns null (takes no slot).
    ps.layers = {};
    assert.equal(prtsStackAreaPlan(m, ps, [pA, pCarry], new LayoutPlan([[pA.uid, setup.kA], [pCarry.uid, setup.kDiag]])), null,
      'inactive bond produces no candidate');
  } finally {
    h.m.dispose();
  }
});
