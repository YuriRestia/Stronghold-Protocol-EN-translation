// (fork) PRTS tests her buys in rehearsal (server/match/botPrtsProbe.js; crew-docs/PRTS-playbook.md row 6p2): a probe
// equals the real battle on that board, the simulation promotes a buy the static score ranked a little lower, the probes
// stay inside the prep's rehearsal count, and nothing live changes. A constructed board (no recording): seat 0 of a
// co-op ABYSS match of PRTS seats with real battles, set to a round 8 wave it cannot hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LEGACY_PREP_ACTIONS, runSteps } from '../../server/match/bot.js';
import { freeSlot } from '../../server/match/board.js';
import { buildContext, prtsBuyLoopSteps, prtsSpendPlan } from '../../server/match/botPrtsEconomy.js';
import { PRTS_REHEARSAL_LIMITS, prtsArrangeSteps } from '../../server/match/botPrtsPlacement.js';
import {
  PROBE_MARGIN,
  prtsProbeAllowance,
  prtsProbeBuyPick,
  prtsProbeStats,
  prtsProbeWave,
} from '../../server/match/botPrtsProbe.js';
import { RehearsalRun, rehearsalCap } from '../../server/sim/rehearsal.js';
import { createRng } from '../../server/sim/rng.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

// These fixtures (Gravel / Meteor and the count-6 shop) were chosen for their static order before her buy value read the
// profile table's board needs (botPrtsEconomy.js prtsNeedGain), which moves that order; the probe mechanism is tested on
// those close calls, so the matches here run without the table (test/match/bot-prts-needs.test.js covers the needs).
// Gravel took Kazemaru's place once an operator that merges at 2 copies (data mergeCount) held a pair ticket from its
// first copy, which put Kazemaru past the margin; Gravel merges at the default 3, so the pair does not depend on it.
const DATA_NO_TABLE = Object.fromEntries(Object.entries(DATA).filter(([k]) => k !== 'prts-unit-profiles'));

// operators by id (appellations from data/i18n/en.json)
const INSIDER = 'chess_char_1_01_a';
const GUM = 'chess_char_1_10_a';
const GRAVEL = 'chess_char_2_12_a';
const SKADI = 'chess_char_3_05_a';
const BLEMISHINE = 'chess_char_3_12_a';
const METEOR = 'chess_char_3_17_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** Seat 0 at a round 8 prep (a fixed wave), two tier-1 units fielded, shop level 3, `funds`, the shop `ids`. */
function seat({ count = 16, funds = 30, ids = [] } = {}) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 20101, seats: botSeats(4), botStrategy: 'prts', botRehearsal: count, data: DATA_NO_TABLE,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = 8;
  m.wave = buildNormalWave(gd, createRng(77), m.factions || [], m.round);
  m.disabledBonds = [];
  p0.bandId = 'band_justin';
  p0.lp = 25;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = 3;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  p0.funds = funds;
  for (const id of [INSIDER, GUM]) give(m, p0, id, 'board', legalTileFor(m, p0, id));
  const { chess, item } = gd.shopSlots(3);
  p0.shop.slots = [
    ...Array.from({ length: chess }, (_, i) => (ids[i]
      ? { kind: 'chess', id: ids[i], basePrice: gd.chessPrice(ids[i]), frozen: false, sold: false }
      : null)),
    ...Array.from({ length: item }, () => null),
  ];
  p0.shop.layout = { chess, item };
  p0.recompute();
  return { h, m, gd, p0 };
}

/** Everything a probe must not change: the seat, the pool, the uid counter and the next draw of each random stream. */
function digest(m, ps) {
  const piece = (p) => (p ? `${p.uid}:${p.id}:${p.dir || ''}` : '-');
  return JSON.stringify({
    funds: ps.funds,
    board: [...ps.board].map(([k, p]) => `${k}=${piece(p)}`),
    hand: ps.hand.map(piece),
    temp: ps.temp.map(piece),
    shop: ps.shop.slots.map((s) => (s ? `${s.id}:${s.sold}` : '-')),
    layers: ps.layers,
    bonds: ps.bonds,
    uidSeq: m.uidSeq,
    rng: [m.rngShop, m.rngMeta, m.rngBots].map((r) => r.clone()()),
    pool: [...m.pool.entries].map(([id, e]) => `${id}:${e.left}`),
    phase: m.phase,
  });
}

/** The first chess bought by `steps` on the live seat. */
function firstBuy(p0, steps) {
  const bought = [];
  const real = p0.buy.bind(p0);
  p0.buy = (idx) => {
    const id = p0.shop.slots[idx]?.id;
    const r = real(idx);
    if (r?.ok && id) bought.push(id);
    return r;
  };
  runSteps(steps);
  p0.buy = real;
  return bought[0] ?? null;
}

test('PRTS probe: the result equals the real battle on that board', () => {
  const { h, m, p0 } = seat({ ids: [SKADI] });
  try {
    const probe = prtsProbeWave(m, p0, { add: 0 });
    assert.ok(probe, 'the probe ran');
    assert.equal(probe.added, SKADI);
    // the same buy and the same layout on the live seat, then the real prep end and the real (non-preview) battle
    assert.ok(p0.buy(0).ok);
    const chosen = p0.allChess().filter((p) => probe.plan.has(p.uid));
    for (const [, p] of [...p0.board]) {
      if (p.kind === 'chess' && !probe.plan.has(p.uid)) p0.move(p.uid, { area: 'hand', idx: freeSlot(p0.hand) });
    }
    runSteps(LEGACY_PREP_ACTIONS.applyPlanSteps(m, p0, chosen, probe.plan));
    m.dispatch(p0, 'onPrepEnd', { round: m.round });
    p0.endPrep();
    const run = new RehearsalRun([() => m.newBattle(m._normalOpts(p0))], p0.playerId, rehearsalCap(m.wave.timeLimit),
      PRTS_REHEARSAL_LIMITS);
    run.run();
    const real = run.score;
    assert.ok(real.leaks > 0, 'a wave the board cannot hold (the comparison is not trivial)');
    assert.deepEqual(
      { leaks: probe.leaks, kills: probe.kills, deaths: probe.deaths, lost: probe.lost, time: probe.time, gain: probe.gain },
      { leaks: real.leaks, kills: real.kills, deaths: real.deaths, lost: real.lost, time: real.time, gain: real.gain },
    );
  } finally {
    h.m.dispose();
  }
});

test('PRTS probe: a buy the simulation finds strictly better wins within the margin', () => {
  // the static score prefers Gravel; on this wave Meteor leaks fewer
  const { h, m, gd, p0 } = seat({ ids: [GRAVEL, METEOR] });
  try {
    const plan = prtsSpendPlan(m, p0, buildContext(m, p0), { shops: [] });
    const vOf = (id) => plan.options.find((o) => p0.shop.slots[o.idx].id === id)?.v;
    assert.equal(p0.shop.slots[plan.buys[0]].id, GRAVEL, 'the static pick');
    assert.ok(vOf(GRAVEL) - vOf(METEOR) <= PROBE_MARGIN, 'the two are within the margin');
    const pick = prtsProbeBuyPick(m, p0, plan);
    assert.ok(pick && pick.changed, 'the probe changed the pick');
    assert.equal(p0.shop.slots[pick.slot].id, METEOR);
    assert.match(pick.line, /^probe: Gravel \d+ leaks .* vs Meteor \d+ leaks/);
    assert.ok(pick.line.length <= 200, 'a bounded trace line');
  } finally {
    h.m.dispose();
  }
  // the buy loop itself buys Meteor first (a fresh seat: nothing memoised)
  const b = seat({ ids: [GRAVEL, METEOR] });
  try {
    const first = firstBuy(b.p0, prtsBuyLoopSteps(b.m, b.p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    assert.equal(first, METEOR, `first buy ${b.gd.chess(first)?.appellation}`);
    assert.ok(prtsProbeStats(b.m, b.p0).sims >= 2);
  } finally {
    b.h.m.dispose();
  }
  // the timed path (a server simulation pool, or the host browser's Worker) keeps the static order
  const t = seat({ ids: [GRAVEL, METEOR] });
  try {
    t.m.simPool = {};
    const first = firstBuy(t.p0, prtsBuyLoopSteps(t.m, t.p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    assert.equal(first, GRAVEL, `first buy ${gd.chess(first)?.appellation}`);
    assert.equal(prtsProbeStats(t.m, t.p0).sims, 0, 'nothing simulated in the timed path');
  } finally {
    t.h.m.dispose();
  }
});

test('PRTS probe: the probes stay inside the prep rehearsal count and the layout rehearsal gives them up', () => {
  const count = 6;
  const { h, m, p0 } = seat({ count, ids: [BLEMISHINE, SKADI, METEOR] });
  try {
    const allowance = prtsProbeAllowance(m);
    assert.equal(allowance, 3, 'half of a count of 6');
    runSteps(prtsBuyLoopSteps(m, p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    const { sims } = prtsProbeStats(m, p0);
    assert.equal(sims, allowance, 'the first decision used the whole allowance');
    // past the budget nothing more is simulated
    assert.equal(prtsProbeWave(m, p0, { add: null, drop: -1 }), null);
    assert.equal(prtsProbeStats(m, p0).sims, sims);
    // the final layout rehearsal takes the rest of the count
    const job = runSteps(prtsArrangeSteps(m, p0, { final: true, defer: true }));
    const layouts = job ? job.inputs.length : 0;
    assert.ok(layouts + sims <= count, `${layouts} layouts + ${sims} probes within ${count}`);
  } finally {
    h.m.dispose();
  }
  // below the narrow count nothing is probed
  const low = seat({ count: 5, ids: [BLEMISHINE, SKADI] });
  try {
    assert.equal(prtsProbeAllowance(low.m), 0);
    runSteps(prtsBuyLoopSteps(low.m, low.p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    assert.equal(prtsProbeStats(low.m, low.p0).sims, 0);
  } finally {
    low.h.m.dispose();
  }
});

// Kjerag (data/chess.json prices 3 and 2) and the strategy with the first-Kjerag-buy price (data/bands.json
// band_sciurus: first_buy_in_round_char_price_change { price 1, bond kjeragShip })
const KJ_CLIFFHEART = 'chess_char_2_03_a';
const KJ_MATTERHORN = 'chess_char_1_02_a';

/** Seat 0 as seat() builds it, a Kjerag focus, strategy `band`, the shop Matterhorn then Cliffheart. */
function tokenSeat(band, funds) {
  const s = seat({ funds, ids: [KJ_MATTERHORN, KJ_CLIFFHEART] });
  s.p0.bandId = band;
  s.p0.counters = {};
  s.p0.botStrategyState.prts.focus = 'kjeragShip';
  s.p0.recompute();
  return s;
}

test('PRTS probe: while the first-buy price is unspent the probe never moves it off its card (alliance step 4)', () => {
  // 3 funds: Cliffheart at 1 with the token, then Matterhorn at 2. Matterhorn first would take the token (saving 1, not
  // 2) and leave Cliffheart at 3, which the funds no longer reach.
  const { h, m, p0 } = tokenSeat('band_sciurus', 3);
  try {
    const plan = prtsSpendPlan(m, p0, buildContext(m, p0), { shops: [] });
    const opt = (id) => plan.options.find((o) => p0.shop.slots[o.idx].id === id);
    assert.equal(plan.token?.unused, true);
    assert.equal(plan.token.card, opt(KJ_CLIFFHEART).idx, 'the token saves most on Cliffheart');
    assert.equal(plan.buys[0], plan.token.card, 'bought first');
    assert.equal(plan.held, 3, '1 + 2');
    assert.ok(opt(KJ_CLIFFHEART).v - opt(KJ_MATTERHORN).v <= PROBE_MARGIN, 'Matterhorn is within the margin');
    const pick = prtsProbeBuyPick(m, p0, plan);
    assert.ok(!pick || pick.slot === plan.token.card, `the probe keeps the token card first (${pick?.line})`);
  } finally {
    h.m.dispose();
  }
  // the buy loop buys Cliffheart first and both cards for the planned funds
  const b = tokenSeat('band_sciurus', 3);
  try {
    const first = firstBuy(b.p0, prtsBuyLoopSteps(b.m, b.p0, { fillOnly: false, maxRefreshes: 0, infinite: false }));
    assert.equal(first, KJ_CLIFFHEART, `first buy ${b.gd.chess(first)?.appellation}`);
    assert.ok(b.p0.shop.slots[0].sold && b.p0.shop.slots[1].sold, 'both bought');
    assert.equal(b.p0.funds, 0, 'funds after the buys: 3 - 3, as planned');
  } finally {
    b.h.m.dispose();
  }
  // without the token the probe weighs the two as before
  const n = tokenSeat('band_justin', 5);
  try {
    const plan = prtsSpendPlan(n.m, n.p0, buildContext(n.m, n.p0), { shops: [] });
    assert.equal(plan.token, undefined, 'no token');
    assert.ok(prtsProbeBuyPick(n.m, n.p0, plan), 'Matterhorn is probed against Cliffheart');
    assert.ok(prtsProbeStats(n.m, n.p0).sims >= 2);
  } finally {
    n.h.m.dispose();
  }
});

test('PRTS probe: no live state changes, and a repeated probe is memoised', () => {
  const { h, m, p0 } = seat({ ids: [BLEMISHINE, SKADI] });
  try {
    const before = digest(m, p0);
    const plan = prtsSpendPlan(m, p0, buildContext(m, p0), { shops: [] });
    const mid = digest(m, p0);
    assert.ok(prtsProbeBuyPick(m, p0, plan));
    const a = prtsProbeWave(m, p0, { add: 1 });
    assert.equal(digest(m, p0), mid, 'probing changed nothing live');
    assert.equal(mid, before);
    const sims = prtsProbeStats(m, p0).sims;
    const b = prtsProbeWave(m, p0, { add: 1 });
    assert.equal(b, a, 'the same result object from the memo');
    assert.equal(prtsProbeStats(m, p0).sims, sims, 'no second simulation');
  } finally {
    h.m.dispose();
  }
});
