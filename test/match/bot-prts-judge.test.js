// (fork) PRTS's judge order by role (crew-docs/PRTS-playbook.md row RH2; server/sim/rehearsal.js orders 'anchor',
// 'hyper', 'boss'; server/match/botPrtsJudge.js): a hyper takes more stacks over a leak-free clear, an anchor the reverse,
// a boss round the quickest boss kill whatever else; the pool, the probes and the planner's weights follow the same order.
// Stand-in battles and a constructed co-op seat: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REHEARSAL_ORDERS, RehearsalScore, compareRehearsalOutcomes } from '../../server/sim/rehearsal.js';
import { pickOutcomes, poolableLimits } from '../../server/match/botRehearsalPool.js';
import {
  prtsBossRound,
  prtsCombatWeights,
  prtsHyperJudge,
  prtsJudgeOrder,
  prtsRehearsalLimits,
} from '../../server/match/botPrtsJudge.js';
import { prtsLossCounter } from '../../server/match/botPrtsKnockouts.js';
import { cloneShadowForPlan } from '../../server/match/botPrtsPlanner.js';
import { prtsProbeCompare } from '../../server/match/botPrtsProbe.js';
import { designatedPrtsRole } from '../../server/match/botPrtsRoles.js';
import { makeMatch } from './harness.js';

/** A stand-in battle of seat s0: `kind` 'normal' or a boss field ('boss' / 'hidden'), its result as given. */
const fake = ({ kind = 'normal', leaks = 0, kills = 9, deaths = 0, time = 50, gains = {}, boss = 0, reason = 'cleared' }) => ({
  kind,
  timeLimit: 120,
  finished: true,
  step() {},
  result: () => ({
    time, reason,
    perPlayer: {
      s0: {
        leaked: Array.from({ length: leaks }, () => ({ counted: true })),
        killed: kills, deaths, layerGains: gains, bossDamage: boss,
      },
    },
  }),
});

/** The index an order picks among `battles`, scored in list order. */
function pick(order, battles) {
  const s = new RehearsalScore('s0', { order });
  battles.forEach((b, i) => s.note(b, i));
  return s.index;
}

test('PRTS judge: a hyper takes more stacks over a leak-free clear, an anchor the leak-free clear', () => {
  const clean = fake({ leaks: 0, gains: { b: 2 } });
  const greedy = fake({ leaks: 3, gains: { b: 8 } });
  for (const list of [[clean, greedy], [greedy, clean]]) {
    const greedyAt = list.indexOf(greedy);
    assert.equal(pick('hyper', list), greedyAt, 'hyper: more layers gained first, whatever it leaks');
    assert.equal(pick('anchor', list), 1 - greedyAt, 'anchor: no leaks first');
    assert.equal(pick('losses', list), 1 - greedyAt, 'the old order (solo) still ranks leaks first');
  }
  // the keys below the first, in order
  assert.equal(pick('hyper', [fake({ leaks: 2, gains: { b: 4 } }), fake({ leaks: 1, gains: { b: 4 } })]), 1, 'hyper: then fewer leaks');
  assert.equal(pick('anchor', [fake({ gains: { b: 1 } }), fake({ gains: { b: 3 } })]), 1, 'anchor: then more layers');
  assert.equal(pick('anchor', [fake({ deaths: 2, time: 30 }), fake({ deaths: 1, time: 60 })]), 1, 'then fewer own losses');
  assert.equal(pick('hyper', [fake({ time: 60 }), fake({ time: 40 })]), 1, 'then the quicker clear');
  // leader damage and kills, which the order does not speak about, rank below the quicker clear
  assert.equal(pick('anchor', [fake({ time: 40, kills: 3 }), fake({ time: 60, kills: 20, boss: 500 })]), 0,
    'the quicker clear outranks kills and leader damage');
  assert.equal(pick('anchor', [fake({ kills: 3 }), fake({ kills: 9 })]), 1, 'kills still break a full tie');
});

test('PRTS judge: a boss round ranks the quickest boss kill, nothing else', () => {
  const slowKill = fake({ kind: 'boss', time: 80, boss: 9000, leaks: 0, gains: { b: 9 } });
  const fastKill = fake({ kind: 'boss', time: 60, boss: 8000, leaks: 12, deaths: 4 });
  assert.equal(pick('boss', [slowKill, fastKill]), 1, 'the boss pool emptied sooner wins over leaks, losses and stacks');
  // neither kills: the most leader damage, its leaks ignored (the old order discounts leaks, FA_LEAK_SECONDS)
  const careful = fake({ kind: 'boss', reason: 'timeout', time: 200, boss: 1000, leaks: 0 });
  const reckless = fake({ kind: 'boss', reason: 'timeout', time: 200, boss: 1010, leaks: 30 });
  assert.equal(pick('boss', [careful, reckless]), 1, 'more leader damage');
  assert.equal(pick('losses', [careful, reckless]), 0, 'the old order discounted the leaks');
  // on a boss field the role orders rank as the boss order
  assert.equal(pick('anchor', [careful, reckless]), 1);
  assert.equal(pick('hyper', [slowKill, fastKill]), 1);
});

test('PRTS judge: only an order ranking leaks first stops a leaking candidate early', () => {
  for (const order of ['losses', 'anchor', 'hyper']) {
    const s = new RehearsalScore('s0', { order });
    s.note(fake({ leaks: 0 }), 0);
    const running = { ...fake({ leaks: 3 }), finished: false };
    assert.equal(s.alive(running), order === 'hyper', `${order}: a candidate leaking more ${order === 'hyper' ? 'runs on' : 'stops'}`);
  }
  assert.deepEqual(REHEARSAL_ORDERS, [null, 'losses', 'anchor', 'hyper', 'boss', 'unite']);
});

test('PRTS judge: the pool takes every role order and picks what the sequential score picks', () => {
  const battles = [fake({ leaks: 0, gains: { b: 2 } }), fake({ leaks: 2, gains: { b: 6 } }), fake({ leaks: 1, gains: { b: 6 } })];
  const outcomes = battles.map((b) => ({ kind: b.kind, timeLimit: b.timeLimit, result: b.result() }));
  for (const order of ['anchor', 'hyper', 'boss']) {
    assert.equal(poolableLimits({ stage: 0, tickBudget: 0, order }), true, `${order} is poolable`);
    assert.equal(pickOutcomes(outcomes, 's0', order).index, pick(order, battles), `${order}: the same pick`);
  }
  assert.equal(pickOutcomes(outcomes, 's0', 'hyper').index, 2, 'hyper: the most layers, then the fewer leaks');
  assert.equal(poolableLimits({ stage: 0, tickBudget: 0, order: null }), false, 'the legacy ranking stays off the pool');
});

test('PRTS judge: the probes compare by the same order', () => {
  const greedy = { leaks: 1, boss: 0, gain: 10, kills: 5, deaths: 0, time: 50 };
  const clean = { leaks: 0, boss: 0, gain: 2, kills: 5, deaths: 0, time: 50 };
  assert.ok(prtsProbeCompare(greedy, clean, 'hyper') < 0, 'hyper: the greedy probe');
  assert.ok(prtsProbeCompare(greedy, clean, 'anchor') > 0, 'anchor: the clean probe');
  assert.ok(prtsProbeCompare(greedy, clean) > 0, 'the default order is unchanged');
  assert.equal(compareRehearsalOutcomes('anchor', clean, { ...clean }), 0);
});

test('PRTS judge: her order from the round data and her designated role, no LP floor', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seed: 5, seats: [0, 1].map((i) => ({
    seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
  })), botStrategy: 'prts' });
  try {
    h.start();
    const m = h.m;
    const ps = m.order[0];
    const gd = m.gd;
    // the boss rounds by their round record (isBoss / isHidden), every other round not
    const rounds = Array.from({ length: gd.lastRound + 1 }, (_, i) => i + 1);
    const bossRounds = rounds.filter((r) => gd.roundCfg(r)?.isBoss || gd.roundCfg(r)?.isHidden);
    assert.ok(bossRounds.length >= 1, 'the mode data flags a boss round');
    const waveRound = rounds.find((r) => gd.roundCfg(r) && !bossRounds.includes(r));
    // her teammate cleared its last battle without a leak (playbook RH5's signal: the hyper order holds, the anchor's
    // unite rank stays off); test/match/bot-prts-leak-signal.test.js covers the signal itself
    m.lastResults = new Map([['ai_1', { leaked: [], perfect: true }]]);
    ps.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper' } };
    m.round = bossRounds[0];
    assert.equal(prtsBossRound(m, ps), true);
    assert.equal(prtsJudgeOrder(m, ps), 'boss', 'a boss round: the boss order, either role');
    m.round = waveRound;
    assert.equal(prtsJudgeOrder(m, ps), 'hyper');
    ps.lp = 3;
    assert.equal(prtsJudgeOrder(m, ps), 'hyper', 'no LP floor: a hyper in LP danger keeps her order');
    assert.equal(prtsRehearsalLimits(m, ps).order, 'hyper');
    ps.botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor' } };
    assert.equal(prtsJudgeOrder(m, ps), 'anchor');
    ps.botStrategyState = { prts: { role: 'support', designatedRole: 'support' } };
    assert.equal(prtsJudgeOrder(m, ps), 'anchor', 'support plays the anchor order');
    assert.equal(prtsJudgeOrder(Object.create(m, { isSolo: { value: true } }), ps), 'losses', 'solo keeps the old order');
  } finally {
    h.m.dispose();
  }
});

test('PRTS judge: the prtsHyperJudge switch: anchor forces the anchor order, always the hyper order, the default reads the signal', () => {
  const seats = [0, 1].map((i) => ({ seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true }));
  const bounds = { layer: 1.4, lpPenalty: 25, enemies: 30, deployCap: 9 };
  /**
   * Her order, the order in the planner's shadow copy and the planner weights of one hyper seat on a wave round, her
   * anchor teammate's last battle `mateLeaked` or clean.
   */
  const read = (prtsHyperJudge, { mateLeaked = false } = {}) => {
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', seed: 5, seats, botStrategy: 'prts', prtsHyperJudge });
    try {
      h.start();
      const m = h.m;
      const ps = m.order[0];
      const gd = m.gd;
      m.round = Array.from({ length: gd.lastRound }, (_, i) => i + 1)
        .find((r) => gd.roundCfg(r) && !gd.roundCfg(r).isBoss && !gd.roundCfg(r).isHidden);
      m.lastResults = new Map([['ai_1', mateLeaked
        ? { leaked: [{ counted: true }], perfect: false }
        : { leaked: [], perfect: true }]]);
      ps.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper' } };
      m.order[1].botStrategyState = { prts: { role: 'anchor', designatedRole: 'anchor' } };
      const order = prtsJudgeOrder(m, ps);
      const { sm, sps } = cloneShadowForPlan(m, ps);
      return {
        field: m.prtsHyperJudge,
        order,
        limits: prtsRehearsalLimits(m, ps).order,
        shadow: prtsJudgeOrder(sm, sps),
        weights: prtsCombatWeights(order, bounds),
        role: designatedPrtsRole(m, ps),
      };
    } finally {
      h.m.dispose();
    }
  };
  const anchored = read('anchor');
  assert.equal(anchored.field, 'anchor', 'the Match option sets the field');
  assert.equal(anchored.order, 'anchor', 'a designated hyper gets the anchor order');
  assert.equal(anchored.limits, 'anchor', 'her layout rehearsal (and the pool) rank by it');
  assert.equal(anchored.shadow, 'anchor', 'the planner\'s shadow copy carries the switch');
  assert.deepEqual(anchored.weights, prtsCombatWeights('anchor', bounds), 'the planner weights of an anchor');
  assert.equal(anchored.role, 'hyper', 'her role stays hyper');
  assert.equal(read('anchor', { mateLeaked: false }).order, 'anchor', 'anchor: forced whatever the signal');
  for (const mateLeaked of [false, true]) {
    const always = read('always', { mateLeaked });
    assert.equal(always.field, 'always', 'the Match option sets the field');
    assert.equal(always.order, 'hyper', `always: the hyper order (anchor leaked: ${mateLeaked})`);
    assert.equal(always.limits, 'hyper');
    assert.equal(always.shadow, 'hyper', 'the planner\'s shadow copy carries the switch');
  }
  for (const value of [undefined, 'signal', 'hyper', 'bogus']) {
    const quiet = read(value);
    assert.equal(quiet.field, undefined, `${value}: no field on the match`);
    assert.equal(quiet.order, 'hyper', `${value}: her anchor clean, the hyper order`);
    assert.equal(quiet.limits, 'hyper');
    assert.equal(quiet.shadow, 'hyper');
    assert.deepEqual(quiet.weights, prtsCombatWeights('hyper', bounds));
    const loud = read(value, { mateLeaked: true });
    assert.equal(loud.order, 'anchor', `${value}: her anchor leaked, the anchor order`);
    assert.equal(loud.limits, 'anchor');
    assert.equal(loud.shadow, 'anchor', 'the shadow copy reads the same signal');
    assert.deepEqual(loud.weights, prtsCombatWeights('anchor', bounds));
  }
  // the reader: 'anchor' and 'always' switch, anything else is the signal
  assert.equal(prtsHyperJudge({ prtsHyperJudge: 'anchor' }), 'anchor');
  assert.equal(prtsHyperJudge({ prtsHyperJudge: 'always' }), 'always');
  assert.equal(prtsHyperJudge({ prtsHyperJudge: 'hyper' }), 'signal');
  assert.equal(prtsHyperJudge({}), 'signal');
  assert.equal(prtsHyperJudge(null), 'signal');
});

test('PRTS judge: the unite order ranks own losses right after the leaks; the anchor order is unchanged', () => {
  const lossless = fake({ leaks: 0, deaths: 0, gains: { b: 2 } });
  const greedy = fake({ leaks: 0, deaths: 3, gains: { b: 9 } });
  for (const list of [[lossless, greedy], [greedy, lossless]]) {
    assert.equal(pick('unite', list), list.indexOf(lossless), 'unite: fewer own losses before more layers');
    assert.equal(pick('anchor', list), list.indexOf(greedy), 'anchor: more layers before own losses, as before');
  }
  // leaks still first; then losses, then layers, then the clear time
  assert.equal(pick('unite', [fake({ leaks: 1, deaths: 0 }), fake({ leaks: 0, deaths: 5 })]), 1, 'unite: no leaks first');
  assert.equal(pick('unite', [fake({ gains: { b: 1 } }), fake({ gains: { b: 3 } })]), 1, 'unite: then more layers');
  assert.equal(pick('unite', [fake({ time: 60 }), fake({ time: 40 })]), 1, 'unite: then the quicker clear');
  // leaks first: a candidate leaking more is stopped early, as under the anchor order
  const s = new RehearsalScore('s0', { order: 'unite' });
  s.note(fake({ leaks: 0 }), 0);
  assert.equal(s.alive({ ...fake({ leaks: 3 }), finished: false }), false);
  // a boss field ranks as 'boss'
  const slowKill = fake({ kind: 'boss', time: 80, boss: 9000, deaths: 0 });
  const fastKill = fake({ kind: 'boss', time: 60, boss: 8000, deaths: 4 });
  assert.equal(pick('unite', [slowKill, fastKill]), 1);
  // the pool and the probes rank the same way
  const outcomes = [lossless, greedy].map((b) => ({ kind: b.kind, timeLimit: b.timeLimit, result: b.result() }));
  assert.equal(poolableLimits({ stage: 0, tickBudget: 0, order: 'unite' }), true);
  assert.equal(pickOutcomes(outcomes, 's0', 'unite').index, 0);
  const a = { leaks: 0, boss: 0, gain: 9, kills: 5, deaths: 3, time: 50 };
  const b = { leaks: 0, boss: 0, gain: 2, kills: 5, deaths: 0, time: 50 };
  assert.ok(prtsProbeCompare(b, a, 'unite') < 0, 'probes: the lossless one under unite');
  assert.ok(prtsProbeCompare(a, b, 'anchor') < 0, 'probes: the greedy one under anchor');
  // the planner weights: today's leak penalty first, every loss of a full board under one leak; the anchor's unchanged
  const bounds = { layer: 1.4, lpPenalty: 25, enemies: 30, deployCap: 9 };
  const un = prtsCombatWeights('unite', bounds);
  const an = prtsCombatWeights('anchor', bounds);
  assert.equal(un.leak, bounds.lpPenalty);
  assert.ok(bounds.deployCap * un.death < un.leak, 'unite: every loss under one leak');
  assert.ok(un.death > an.death, 'unite: a loss weighs more than under the anchor order');
  assert.equal(un.layer, an.layer, 'the layers keep the planner\'s weight');
  assert.equal(un.quick, an.quick);
  assert.equal(un.kill, an.kill);
  assert.deepEqual(an, { layer: 1.4, leak: 25, death: 1.4 / 11, quick: 1.4 / 11 / 2, kill: 1.4 / 11 / (2 * 31) },
    'the anchor weights are bit-for-bit today\'s');
});

test('PRTS judge: the planner weights keep each criterion under one step of the one above', () => {
  const bounds = { layer: 1.4, lpPenalty: 25, enemies: 30, deployCap: 9 };
  const hy = prtsCombatWeights('hyper', bounds);
  const an = prtsCombatWeights('anchor', bounds);
  const below = (w) => bounds.deployCap * w.death + w.quick + bounds.enemies * w.kill;
  assert.ok(bounds.enemies * hy.leak + below(hy) < hy.layer, 'hyper: every leak and everything below under one layer');
  assert.ok(below(hy) < hy.leak, 'hyper: every loss, the clear and the kills under one leak');
  assert.equal(an.leak, bounds.lpPenalty, 'anchor: the leak penalty is today\'s');
  assert.ok(below(an) < an.layer, 'anchor: every loss, the clear and the kills under one layer');
  assert.ok(bounds.enemies * an.kill < an.quick, 'kills under the quicker clear');
  assert.deepEqual(prtsCombatWeights('losses', bounds), { layer: 1.4, leak: 25, death: 0, quick: 0, kill: 0.5 }, 'solo: today\'s weights');
});

// UV31 step 4: the planner's own losses (botPrtsPlanner.js simulateBranchCombat) come from the battle's events; the
// layout rehearsal's ranking (server/sim/rehearsal.js ORDER_KEYS 'deaths' = BattleResult perPlayer.deaths) is the sim's
// and unchanged
test('PRTS judge: an operator that came back is no loss, nor a wanted knock-out (UV31)', () => {
  const hooks = { death: [], deploy: [] };
  const battle = { on: (ev, fn) => hooks[ev].push(fn) };
  const emit = (ev, c) => hooks[ev].forEach((fn) => fn(c));
  const op = (uid) => ({ uid, kind: 'op', ownerId: 'p1' });
  const c = prtsLossCounter(battle, 'p1', new Set([3]));
  // uid 1 knocked out and redeployed (a revive, an immediate or a timed redeploy): no loss
  emit('death', { unit: op(1), reason: 'killed' });
  emit('deploy', { unit: op(1), initial: false });
  assert.equal(c.lost(), 0);
  // uid 2 knocked out and not back: one loss; a retreat is no loss
  emit('death', { unit: op(2), reason: 'killed' });
  emit('death', { unit: { ...op(4) }, reason: 'retreat' });
  assert.equal(c.lost(), 1);
  // uid 3 is a wanted knock-out (a stacker under an exit alliance): never a loss; another player's never counts
  emit('death', { unit: op(3), reason: 'killed' });
  emit('death', { unit: { uid: 5, kind: 'op', ownerId: 'p2' }, reason: 'killed' });
  assert.equal(c.lost(), 1);
  // a move is no return; a battle without hooks has no counter
  emit('deploy', { unit: op(2), initial: false, move: true });
  assert.equal(c.lost(), 1);
  assert.equal(prtsLossCounter({}, 'p1'), null);
  // the legacy and PRTS rehearsal orders are as they were: 'deaths' is still a key of the sim's orders
  assert.deepEqual([...REHEARSAL_ORDERS], [null, 'losses', 'anchor', 'hyper', 'boss', 'unite']);
});
