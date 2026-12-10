import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_BOND, PLAN_BONDS, TAKE_ENGINES } from '../../server/match/botTacticsPlan.js';
import { TACTICS } from '../../server/match/botStrategies.js';
import { profileFromData } from '../../server/match/botStrategies.js';

const ctx = (round, over = {}) => ({ match: { round }, player: { isBot: true, autoplay: false, ...over }, params: { bond: 'yanShip', priority: 5, fromRound: 3 }, next: () => 'legacy' });

test('plan-bond is registered, and names real bonds only', () => {
  assert.equal(TACTICS['plan-bond'], PLAN_BOND);
  assert.ok(PLAN_BONDS.includes('yanShip') && PLAN_BONDS.includes('lateranoShip'));
  assert.throws(() => profileFromData({ id: 'x', tactics: [{ tactic: 'plan-bond', params: { bond: 'nonsense' } }] }), TypeError);
  assert.throws(() => profileFromData({ id: 'x', tactics: [{ tactic: 'plan-bond', params: { priority: 9 } }] }), TypeError);
});

test('plan-bond writes the bond into legacy\'s plan from its round on, once a prep, and always passes down', () => {
  const early = ctx(2);
  assert.equal(PLAN_BOND.at.sellJunk(early), 'legacy');
  assert.equal(early.player._botSelf, undefined, 'before fromRound: no plan');
  const c = ctx(3);
  assert.equal(PLAN_BOND.at.sellJunk(c), 'legacy');
  assert.deepEqual(c.player._botSelf.plan.bonds, [{ id: 'yanShip', priority: 5 }]);
  assert.equal(c.player._botSelf.round, 3);
  // legacy's own plan of this prep keeps its other fields; the bond is replaced, not repeated
  const d = ctx(3, { _botSelf: { round: 3, plan: { keep: ['a'], bonds: [{ id: 'yanShip', priority: 1 }, { id: 'arcaneShip', priority: 2 }] } } });
  PLAN_BOND.at.sellJunk(d);
  assert.deepEqual(d.player._botSelf.plan.keep, ['a']);
  assert.deepEqual(d.player._botSelf.plan.bonds, [{ id: 'arcaneShip', priority: 2 }, { id: 'yanShip', priority: 5 }]);
  // a human seat and an autoplay seat are left alone
  for (const over of [{ isBot: false }, { autoplay: true }]) { const e = ctx(5, over); PLAN_BOND.at.sellJunk(e); assert.equal(e.player._botSelf, undefined); }
});

test('take-engines is registered, validates its set, and passes down when nothing is offered', () => {
  assert.equal(TACTICS['take-engines'], TAKE_ENGINES);
  assert.throws(() => profileFromData({ id: 'x', tactics: [{ tactic: 'take-engines', params: { set: 'nonsense' } }] }), TypeError);
  const out = [...TAKE_ENGINES.at.buyLoopSteps({ match: { round: 3 }, player: { isBot: true, autoplay: true }, params: { set: 'yan', fromRound: 1, reserve: 0 }, args: [{}], next: function* () { yield 1; return 'legacy'; } })];
  assert.deepEqual(out, [1], 'an autoplay seat is left to legacy');
});
