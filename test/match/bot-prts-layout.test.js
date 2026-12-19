// (fork) PRTS's own rehearsal judge and refined layout candidates (server/sim/rehearsal.js order 'losses',
// server/match/botPrtsPlacement.js prtsRefinedPlans; crew-docs/PRTS-playbook.md rows 6c2, 6k, 6l, 6m, 6n). Small
// synthetic boards: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldModel, LayoutPlan, rangeTiles } from '../../server/match/bot.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { PRTS_REHEARSAL_LIMITS, prtsRefinedPlans } from '../../server/match/botPrtsPlacement.js';
import { RehearsalRun, RehearsalScore } from '../../server/sim/rehearsal.js';
import { DATA, makeMatch } from './harness.js';

/** A finished stand-in battle: `deaths` own operators lost, cleared at `time` game seconds. */
const fakeBattle = ({ leaks = 0, kills = 9, deaths = 0, time = 50, gains = {} }) => ({
  kind: 'normal',
  timeLimit: 120,
  finished: true,
  step() {},
  result: () => ({
    time, reason: 'cleared',
    perPlayer: { s0: { leaked: Array.from({ length: leaks }, () => ({ counted: true })), killed: kills, deaths, layerGains: gains } },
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
