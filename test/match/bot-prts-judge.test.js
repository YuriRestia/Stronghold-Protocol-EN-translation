// (fork) PRTS's judge order by role (crew-docs/PRTS-playbook.md row RH2; server/sim/rehearsal.js orders 'anchor',
// 'hyper', 'boss'; server/match/botPrtsJudge.js): a hyper takes more stacks over a leak-free clear, an anchor the reverse,
// a boss round the quickest boss kill whatever else; the pool, the probes and the planner's weights follow the same order.
// Stand-in battles and a constructed co-op seat: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeTiers,
  compareRehearsalOutcomes,
  downAtEnd,
  isLossExempt,
  LOSS_EXEMPT_UNITS_MAX,
  operatorsLost,
  REHEARSAL_ORDERS,
  RehearsalRun,
  RehearsalScore,
} from '../../server/sim/rehearsal.js';
import { ALLIANCE_TABLE, fieldControlSuppressorThreshold } from '../../server/match/botPrtsAllianceTable.js';
import { pickOutcomes, poolableLimits } from '../../server/match/botRehearsalPool.js';
import {
  prtsBossRound,
  prtsCombatWeights,
  prtsHyperJudge,
  prtsJudgeOrder,
  prtsRehearsalLimits,
} from '../../server/match/botPrtsJudge.js';
import { prtsOperatorsLost } from '../../server/match/botPrtsKnockouts.js';
import { cloneShadowForPlan } from '../../server/match/botPrtsPlanner.js';
import { prtsProbeCompare } from '../../server/match/botPrtsProbe.js';
import { designatedPrtsRole } from '../../server/match/botPrtsRoles.js';
import { makeMatch } from './harness.js';

/**
 * A stand-in battle of seat s0: `kind` 'normal' or a boss field ('boss' / 'hidden'), its result as given. `deaths`
 * operators knocked out and still down at the end (UV31: the PRTS orders read the down list, `down`, as a pooled
 * outcome carries it; `active` its alliances), unless `down` is given.
 */
const fake = ({
  kind = 'normal', leaks = 0, kills = 9, deaths = 0, time = 50, gains = {}, boss = 0, reason = 'cleared',
  down = null, active = [],
}) => ({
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
        down: down ?? Array.from({ length: deaths }, (_, i) => 100 + i),
        active,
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
  const a = { leaks: 0, boss: 0, gain: 9, kills: 5, deaths: 3, lost: 3, time: 50 };
  const b = { leaks: 0, boss: 0, gain: 2, kills: 5, deaths: 0, lost: 0, time: 50 };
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

// UV31 step 4b (the owner's approval, 2026-12-20): PRTS's orders count her own operators lost as the operators still
// down at the end less her exemption (server/sim/rehearsal.js operatorsLost); her planner counts by the same function
// (botPrtsKnockouts.js prtsOperatorsLost); `perPlayer.deaths` and the default order are untouched
const EXIT = Object.keys(ALLIANCE_TABLE).find((b) => ALLIANCE_TABLE[b]?.redeploys?.cause === 'exit');
const OTHER = Object.keys(ALLIANCE_TABLE).find((b) => b !== EXIT);

test('PRTS judge: operators lost are those still down at the end, less the exempt stackers while the gate holds (UV31)', () => {
  // a battle stand-in with units and a bond snapshot, as the sim's battle has them
  const unit = (uid, alive, reason = null, kind = 'op') => ({ uid, kind, alive, removeReason: reason });
  const battle = (units, bonds) => ({ players: [{ playerId: 'p1', units }], getPlayer: () => ({ bonds }) });
  const units = [
    unit(1, true, 'killed'), // knocked out and back (any redeploy): not down
    unit(2, false, 'killed'), // knocked out, not back: down
    unit(3, false, 'retreat'), // retreated: no knock-out
    unit(4, false, 'killed'), // the stacker, down at the end
    unit(5, false, 'killed', 'token'), // a summon is no operator
  ];
  const on = { [EXIT]: { active: true, tier: 1 }, [OTHER]: { active: true, tier: 2 } };
  const b = battle(units, on);
  assert.deepEqual(downAtEnd(b, 'p1'), [2, 4]);
  assert.deepEqual(activeTiers(b, 'p1').map(([id]) => id), [EXIT, OTHER].sort());
  const exempt = { gate: [[EXIT, 1]], units: [[4, [EXIT]]] };
  assert.equal(isLossExempt(exempt), true);
  assert.equal(operatorsLost(downAtEnd(b, 'p1'), activeTiers(b, 'p1'), null), 2, 'no exemption: both down');
  assert.equal(prtsOperatorsLost(b, 'p1', exempt), 1, 'the stacker under an active gate is no loss');
  // the gate closed (the exit alliance not active on this candidate's board): it is a loss again
  assert.equal(prtsOperatorsLost(battle(units, { [OTHER]: { active: true, tier: 2 } }), 'p1', exempt), 2);
  // the gate at a tier the board does not reach: a loss
  assert.equal(prtsOperatorsLost(b, 'p1', { gate: [[EXIT, 2]], units: [[4, [EXIT]]] }), 2);
  // its fed alliance not active: a loss
  assert.equal(prtsOperatorsLost(b, 'p1', { gate: [[EXIT, 1]], units: [[4, ['nonexistentShip']]] }), 2);
  // malformed or over the caps: refused by the run
  assert.equal(isLossExempt({ gate: [], units: Array.from({ length: LOSS_EXEMPT_UNITS_MAX + 1 }, (_, i) => [i, []]) }), false);
  assert.equal(isLossExempt({ gate: [['x', 0]], units: [] }), false);
  assert.throws(() => new RehearsalRun([], 'p1', 10, { order: 'unite', lossExempt: { gate: 'x' } }), RangeError);
  // the orders keep their names; 'deaths' is still recorded, the PRTS orders rank by 'lost'
  assert.deepEqual([...REHEARSAL_ORDERS], [null, 'losses', 'anchor', 'hyper', 'boss', 'unite']);
  const x = { leaks: 0, boss: 0, gain: 1, kills: 1, deaths: 9, lost: 0, time: 50 };
  const y = { ...x, deaths: 0, lost: 1 };
  for (const order of ['losses', 'anchor', 'hyper', 'unite']) {
    assert.ok(compareRehearsalOutcomes(order, x, y) < 0, `${order}: ranks by lost, not by deaths`);
  }
});

test('PRTS judge: five knock-outs that came back under Resilient against a clean board with fewer stacks (UV31)', () => {
  // equal leaks (none). A: the stacker was knocked out five times and came back each time (down at the end: none),
  // 20 stacks gained. B: no knock-out at all, 8 stacks gained
  const a = fake({ leaks: 0, deaths: 5, down: [], gains: { b: 20 }, active: [[EXIT, 1]] });
  const b = fake({ leaks: 0, deaths: 0, gains: { b: 8 }, active: [[EXIT, 1]] });
  const exempt = { gate: [[EXIT, 1]], units: [[7, [EXIT]]] };
  const outcomes = (list) => list.map((x) => ({ kind: x.kind, timeLimit: x.timeLimit, result: x.result() }));
  for (const list of [[a, b], [b, a]]) {
    const ia = list.indexOf(a);
    // hyper: more stacks first; anchor: no leaks, then more stacks; unite: no leaks, then the fewest casualties, then
    // more stacks: A has none (everything came back), so its stacks decide; the old count (5 knock-outs) picked B
    for (const order of ['hyper', 'anchor', 'unite']) {
      assert.equal(pickOutcomes(outcomes(list), 's0', order, exempt).index, ia, `${order}: A`);
    }
    // the stacker still down at the end: exempt while Resilient is active, so unite still takes A
    const aDown = fake({ leaks: 0, deaths: 5, down: [7], gains: { b: 20 }, active: [[EXIT, 1]] });
    const swapped = list.map((x) => (x === a ? aDown : x));
    assert.equal(pickOutcomes(outcomes(swapped), 's0', 'unite', exempt).index, ia, 'unite: an exempt stacker down is no casualty');
    // without Resilient active on that board it is one casualty, and unite takes the clean board B
    const aNoGate = fake({ leaks: 0, deaths: 5, down: [7], gains: { b: 20 }, active: [] });
    const closed = list.map((x) => (x === a ? aNoGate : x));
    assert.equal(pickOutcomes(outcomes(closed), 's0', 'unite', exempt).index, list.indexOf(b), 'unite: a real casualty');
    // the battle-level route scores the same as the pool's (RehearsalScore on the stand-in battles)
    const s = new RehearsalScore('s0', { order: 'unite', lossExempt: exempt });
    list.forEach((x, i) => s.note(x, i));
    assert.equal(s.index, ia);
  }
});

test('AN3: fieldControlSuppressorThreshold and conditional unite toggle for suppressor focus', () => {
  const seats = [
    { seat: 0, playerId: 'ai_0', name: 'AI0', isBot: true, connected: true },
    { seat: 1, playerId: 'ai_1', name: 'AI1', isBot: true, connected: true },
    { seat: 2, playerId: 'ai_2', name: 'AI2', isBot: true, connected: true },
    { seat: 3, playerId: 'ai_3', name: 'AI3', isBot: true, connected: true },
  ];
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 777, seats, botStrategy: 'prts' });
  const m = h.m;
  try {
    h.start();
    h.toPrep(8);
    const gd = m.gd;
    assert.equal(fieldControlSuppressorThreshold(gd, 'kjeragShip'), 6, 'kjeragShip is a tier-2 suppressor at threshold 6');
    for (const b of ['yanShip', 'sargonShip', 'siracusaShip', 'lateranoShip', null]) {
      assert.equal(fieldControlSuppressorThreshold(gd, b), 0, `${String(b)} is not a field-control suppressor`);
    }

    const anchor = m.order.find((p) => designatedPrtsRole(m, p) !== 'hyper');
    const mate = m.order.find((p) => p !== anchor);
    assert.ok(anchor && mate, 'found anchor and teammate seats');
    m.lastResults = new Map([[mate.playerId, { leaked: [{ enemyKey: 'enemy_1001_liskam' }] }]]);
    anchor.botStrategyState = { prts: { focus: 'kjeragShip' } };

    const kj = (gd.bond('kjeragShip')?.members || [])
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    assert.ok(kj.length >= 6, 'at least 6 unique Kjerag bases exist');
    for (const p of [...anchor.board.values(), ...anchor.hand, ...(anchor.temp || [])]) {
      if (p?.kind === 'chess') anchor.sell(p.uid);
    }

    for (let i = 0; i < 4; i++) anchor.hand[i] = anchor.newPiece('chess', kj[i], { poolCopies: 0 });
    anchor.recompute();
    assert.equal(prtsJudgeOrder(m, anchor), 'unite', '4 Kjerag members still use unite when teammate may leak');

    anchor.hand[4] = anchor.newPiece('chess', kj[4], { poolCopies: 0 });
    anchor.recompute();
    assert.equal(prtsJudgeOrder(m, anchor), 'anchor', '5 Kjerag members keep anchor to farm stacks on 0-leak clears');

    anchor.hand[5] = anchor.newPiece('chess', kj[5], { poolCopies: 0 });
    anchor.recompute();
    assert.equal(prtsJudgeOrder(m, anchor), 'anchor', '6 Kjerag members keep anchor under teammate leak signal');

    anchor.botStrategyState.prts.focus = 'yanShip';
    assert.equal(prtsJudgeOrder(m, anchor), 'unite', 'non-suppressor focus still returns unite when teammate may leak');
  } finally {
    m.dispose();
  }
});
