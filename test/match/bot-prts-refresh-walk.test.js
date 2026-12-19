// PRTS's refresh walk (playbook row SP17, the user's seed-42 round-2 report): two copies of one operator in a shop are
// two cards of the spending plan (the second valued as the next copy really is), a card the plan walks to is valued with
// the funds she has on arrival (so the plan's value of it is its value when she gets there), and a walk that is worth
// less than buying what is on the way is not taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildContext, prtsSpendPlan } from '../../server/match/botPrtsEconomy.js';
import { isHealerRec, isTeamSustainRec } from '../../server/match/botPrtsMacro.js';
import { DATA, give, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

// the tolerance of "the same value": the plan sums the same floating-point terms in another order
const EPS = 1e-6;

/** A co-op ABYSS PRTS seat 0 at `round`, shop `level` and `funds`, emptied, with a band that changes no price. */
function seat(seed, { round = 2, level = 2, funds = 5 } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  p0.bandId = 'band_justin';
  p0.lp = 25;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = level;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  p0.funds = funds;
  const { chess, item } = gd.shopSlots(level);
  const slot = (id) => (id ? { kind: 'chess', id, basePrice: gd.chessPrice(id), frozen: false, sold: false } : null);
  const slotsOf = (ids = []) => [
    ...Array.from({ length: chess }, (_, i) => slot(ids[i] ?? null)),
    ...Array.from({ length: item }, () => null),
  ];
  const setShop = (ids = []) => {
    p0.shop.slots = slotsOf(ids);
    p0.shop.layout = { chess, item };
  };
  // operators no rule here cares about: traits that act only in battle, no healer, three copies to merge, copies left
  const quiet = (id) => (gd.chess(id)?.garrisonIds || []).every((g) => gd.garrison(g)?.eventType === 'IN_BATTLE')
    && !(gd.chess(id)?.bonds || []).some((b) => ['skillfulShip', 'yanShip', 'investShip'].includes(b))
    && !isHealerRec(gd.chess(id)) && !isTeamSustainRec(gd.chess(id));
  const plain = Object.keys(DATA.chess).filter((id) => gd.tierOf(id) <= level && !gd.isGolden(id)
    && !gd.chess(id)?.diyFor && quiet(id) && gd.mergeCount(id) === 3 && h.m.pool.left(gd.baseIdOf(id)) >= 4);
  const plan = (shops = []) => prtsSpendPlan(h.m, p0, buildContext(h.m, p0), { shops });
  return { h, gd, p0, slotsOf, setShop, plain, plan };
}

test('SP17: two copies of one operator in a shop are two cards; the second is valued as the next copy and both are bought', () => {
  const { h, gd, p0, setShop, plain, plan } = seat(17001);
  try {
    const x = plain[0];
    const price = gd.chessPrice(x);
    p0.funds = 2 * price;
    setShop([x, x]);
    const both = plan();
    const first = both.options.find((o) => o.idx === 0);
    const copy = both.options.find((o) => o.idx === 1);
    assert.ok(first && !first.copy, `the first copy is a card: ${JSON.stringify(both.options)}`);
    assert.ok(copy && copy.copy === 1 && copy.dep === 0, 'the second copy is a card of its own, after the first');
    assert.deepEqual(both.buys, [0, 1], 'both copies (a body now and a pair)');

    // the second copy is worth in the plan what it is worth once the first is really owned (funds after that buy)
    assert.ok(p0.buy(0).ok);
    const after = plan();
    assert.deepEqual(after.buys, [1]);
    assert.ok(Math.abs(both.total - (first.v + after.total)) < EPS,
      `planned ${both.total} = first ${first.v} + the second once the first is owned ${after.total}`);
  } finally {
    h.m.dispose();
  }
});

test('SP17: a further copy is never bought without the copy before it', () => {
  const { h, gd, p0, setShop, plain, plan } = seat(17002);
  try {
    const x = plain[1];
    // funds for one copy only: the plan takes the first slot's copy, not the second's
    p0.funds = gd.chessPrice(x);
    setShop([x, x]);
    const one = plan();
    assert.ok(!one.buys.includes(1) || one.buys.includes(0), `buys ${JSON.stringify(one.buys)}`);
    assert.ok(one.buys.includes(0), 'the first copy');
  } finally {
    h.m.dispose();
  }
});

test('SP17: a card the plan walks to is worth on arrival what the plan valued it at (pair ticket by arrival funds)', () => {
  const { h, gd, p0, slotsOf, setShop, plain, plan } = seat(17003, { funds: 7 });
  try {
    const x = plain[2];
    give(h.m, p0, x, 'hand');
    const paid = 3 * (gd.refreshPrice ?? 1);
    setShop([]);
    const walk = plan([{ slots: slotsOf() }, { slots: slotsOf() }, { slots: slotsOf([x]) }]);
    assert.equal(walk.horizon, 3, 'the walk to the pair copy three shops out');

    // on arrival: the refreshes paid, the same card in the shop
    p0.funds -= paid;
    setShop([x]);
    const arrived = plan();
    assert.deepEqual(arrived.buys, [0]);
    assert.ok(Math.abs(walk.total + paid - arrived.total) < EPS,
      `planned ${walk.total} + ${paid} refreshes = ${arrived.total} on arrival`);

    // the copy's value moves with the funds she holds when she buys it (what the plan used to read at the start)
    p0.funds += paid;
    const before = plan();
    assert.ok(before.total > arrived.total + 1, `with the start funds ${before.total}, on arrival ${arrived.total}`);
  } finally {
    h.m.dispose();
  }
});

test('SP17: a walk worth less than the card on the way is refused, though at the start funds it looked better', () => {
  let checked = false;
  const seen = [];
  for (const seed of [17004, 17005, 17006]) {
    const { h, gd, p0, slotsOf, setShop, plain, plan } = seat(seed, { funds: 4 });
    try {
      // the walked-to copy pairs a member of her focus alliance (a pair ticket worth walking for, as in the report)
      const x = plain.find((id) => (gd.chess(id)?.bonds || []).length > 0) ?? plain[0];
      p0.botStrategyState.prts.focus = gd.chess(x).bonds[0];
      give(h.m, p0, x, 'hand');
      const paid = 3 * (gd.refreshPrice ?? 1);
      const funds = paid + gd.chessPrice(x);
      p0.funds = funds;
      const shops = [{ slots: slotsOf() }, { slots: slotsOf() }, { slots: slotsOf([x]) }];
      // the walk alone, its card at the start funds (the old reading), and each card on the way alone
      setShop([]);
      const walk = plan(shops).total;
      setShop([x]);
      const oldWalk = plan().total - paid;
      // a card on the way and the walk cannot both be paid (funds: the refreshes and the walked-to copy exactly)
      const focus = p0.botStrategyState.prts.focus;
      for (const y of plain.filter((id) => gd.baseIdOf(id) !== gd.baseIdOf(x) && gd.chessPrice(id) <= funds
        && !(gd.chess(id)?.bonds || []).includes(focus))) {
        setShop([y]);
        const onTheWay = plan().total;
        seen.push(`${seed} ${y}: way ${onTheWay.toFixed(1)} walk ${walk.toFixed(1)} old ${oldWalk.toFixed(1)}`);
        if (!(oldWalk > onTheWay + 1 && onTheWay > walk + 1)) continue;
        // both in view: she buys the card on the way, no refresh
        const both = plan(shops);
        assert.deepEqual(both.buys, [0], `seed ${seed}: ${y} (${onTheWay}) over the walk (${walk}; ${oldWalk} at the start funds)`);
        assert.equal(both.horizon, 0);
        checked = true;
        break;
      }
    } finally {
      h.m.dispose();
    }
    if (checked) break;
  }
  assert.ok(checked, `a card on the way between the walk on arrival and the walk at the start funds: ${seen.join('; ')}`);
});
