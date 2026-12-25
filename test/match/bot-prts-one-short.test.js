// (fork) PRTS rehearses her main alliance one member below a threshold she reaches (crew-docs/PRTS-playbook.md row
// RH4; server/match/botPrtsPlacement.js buildOneShortLineup, prtsArrangeSteps): the lineup with one member benched for
// her best non-member is among the candidates the rehearsal simulates, and the judge order of her role (RH2) picks
// between them. The alliance and the operators are picked by data properties (count mode, thresholds, members), never by
// name. A constructed co-op seat at a round 8 wave: no recording, no full match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../../server/match/bot.js';
import { pieceBonds, thresholdsOf } from '../../server/match/bondsMeta.js';
import { prtsChooseLineup } from '../../server/match/botPrtsEconomy.js';
import { buildOneShortLineup, prtsArrangeSteps } from '../../server/match/botPrtsPlacement.js';
import { pickOutcomes } from '../../server/match/botRehearsalPool.js';
import { createRng } from '../../server/sim/rng.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

const plain = (c) => !c.isGolden && !c.isHidden && c.visible !== false && !c.isDiy && Number.isInteger(c.tier);
const byId = (a, b) => (a.chessId < b.chessId ? -1 : 1);

/**
 * A core alliance counted on the board only (upward thresholds), whose first threshold is at least 2, with one member
 * more than that threshold, and the lowest-tier members first (the first in id order).
 */
function pickAlliance() {
  const chess = Object.values(DATA.chess).filter(plain).sort(byId);
  for (const bond of Object.values(DATA.bonds).sort((a, b) => (a.bondId < b.bondId ? -1 : 1))) {
    const th = thresholdsOf(bond);
    if (!bond.isCore || bond.countMode !== 'BOARD' || bond.thresholdTemplate !== 'count_threshold_upward' || th[0] < 2) continue;
    const seen = new Set();
    const members = chess.filter((c) => (c.bonds || []).includes(bond.bondId))
      .sort((a, b) => a.tier - b.tier || byId(a, b))
      .filter((c) => !seen.has(c.chessId) && seen.add(c.chessId));
    if (members.length > th[0] && !th.includes(th[0] + 1)) return { bond: bond.bondId, at: th[0], members };
  }
  return null;
}

/** Non-members of `bond` (no alliance shared with it), lowest tier first. */
function outsiders(bond) {
  return Object.values(DATA.chess).filter((c) => plain(c) && !(c.bonds || []).includes(bond))
    .sort((a, b) => a.tier - b.tier || byId(a, b));
}

/**
 * Seat 0 of a co-op ABYSS match at a round 8 wave, her focus `bond`, `n` of its members on the board, the rest of her
 * deploy cap with non-members, and `bench` non-members in the hand.
 */
function seat({ bond, members, n, bench = 1, role = 'hyper', count = 8 }) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 20101, seats: botSeats(4), botStrategy: 'prts', botRehearsal: count });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = 8;
  m.wave = buildNormalWave(gd, createRng(77), m.factions || [], m.round);
  m.disabledBonds = [];
  p0.lp = 25;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = 5;
  p0.botStrategyState = { prts: { role, designatedRole: role, focus: bond, foresight: true } };
  for (const c of members.slice(0, n)) give(m, p0, c.chessId, 'board', legalTileFor(m, p0, c.chessId));
  const others = outsiders(bond);
  let i = 0;
  while (p0.deployCount < p0.deployCap && i < others.length) {
    const id = others[i++].chessId;
    const at = legalTileFor(m, p0, id);
    if (at) give(m, p0, id, 'board', at);
  }
  for (let k = 0; k < bench && i < others.length; k++) give(m, p0, others[i++].chessId, 'hand');
  p0.recompute();
  return { h, m, gd, p0 };
}

/** Focus members in a set of pieces. */
const membersIn = (gd, m, set, bond) => set.filter((p) => pieceBonds(gd, p, m.rules).includes(bond)).length;

test('PRTS one short: at a threshold, the lineup one member below it with her best non-member in', () => {
  const al = pickAlliance();
  assert.ok(al, 'an alliance with thresholds and enough members exists in the data');
  const { h, m, gd, p0 } = seat({ ...al, n: al.at });
  try {
    const chosen = prtsChooseLineup(m, p0).set;
    assert.equal(membersIn(gd, m, chosen, al.bond), al.at, 'her lineup fields the alliance exactly at its threshold');
    const short = buildOneShortLineup(m, p0, chosen);
    assert.ok(short, 'a one-short lineup');
    assert.equal(short.bond, al.bond);
    assert.equal(short.count, al.at - 1);
    assert.equal(short.set.length, chosen.length, 'the same number of units');
    assert.equal(membersIn(gd, m, short.set, al.bond), al.at - 1, 'one member fewer');
    assert.equal(short.ins.length, 1);
    assert.ok(!pieceBonds(gd, short.ins[0], m.rules).includes(al.bond), 'the one brought in is a non-member');
    assert.ok(!chosen.some((p) => p.uid === short.ins[0].uid), 'from the bench');
    assert.deepEqual(short.swaps, [[chosen.find((p) => !short.set.includes(p)).uid, short.ins[0].uid]]);
  } finally {
    h.m.dispose();
  }
});

test('PRTS one short: none above a threshold, none without a bench non-member', () => {
  const al = pickAlliance();
  const over = seat({ ...al, n: al.at + 1 });
  try {
    const chosen = prtsChooseLineup(over.m, over.p0).set;
    assert.equal(membersIn(over.gd, over.m, chosen, al.bond), al.at + 1, 'one above the threshold');
    assert.equal(buildOneShortLineup(over.m, over.p0, chosen), null, 'one fewer would not drop a tier');
  } finally {
    over.h.m.dispose();
  }
  const bare = seat({ ...al, n: al.at, bench: 0 });
  try {
    const chosen = prtsChooseLineup(bare.m, bare.p0).set;
    const benched = bare.p0.allChess().filter((p) => !chosen.some((q) => q.uid === p.uid));
    assert.ok(benched.every((p) => pieceBonds(bare.gd, p, bare.m.rules).includes(al.bond)), 'no non-member on the bench');
    assert.equal(buildOneShortLineup(bare.m, bare.p0, chosen), null, 'no replacement: no candidate');
  } finally {
    bare.h.m.dispose();
  }
});

test('PRTS one short: the candidate is rehearsed, and the judge order of her role picks it or not', () => {
  const al = pickAlliance();
  const { h, m, gd, p0 } = seat({ ...al, n: al.at, count: 6 });
  try {
    const job = runSteps(prtsArrangeSteps(m, p0, { final: true, defer: true }));
    assert.ok(job, 'a rehearsal job');
    const limit = job.inputs.length;
    assert.ok(limit <= 6, 'the prep count bounds the candidates');
    const at = job.plans.findIndex((pl) => pl.lineup && membersIn(gd, m, job.chosen.filter((p) => pl.lineup.has(p.uid)), al.bond) === al.at - 1);
    assert.ok(at > 0 && at < limit, `the one-short candidate is among the ${limit} simulated (at ${at})`);
    assert.equal(job.plans.filter((pl) => pl.lineup && pl.lineup.size && pl.swaps).length, 1, 'one extra lineup candidate');
    // its battle gains more stacks and leaks; every other one clears clean with fewer stacks
    const outcome = (gain, leaks) => ({
      kind: 'normal', timeLimit: 120,
      result: { reason: 'cleared', time: 50, perPlayer: { [p0.playerId]: {
        leaked: Array.from({ length: leaks }, () => ({ counted: true })), killed: 9, deaths: 0, layerGains: { [al.bond]: gain },
      } } },
    });
    const outcomes = job.plans.map((_, i) => (i === at ? outcome(12, 2) : outcome(4, 0)));
    assert.equal(pickOutcomes(outcomes, p0.playerId, job.limits.order).index, at, 'a hyper takes the stacks');
    assert.equal(job.limits.order, 'hyper');
    assert.equal(pickOutcomes(outcomes, p0.playerId, 'anchor').index, 0, 'an anchor keeps the clean clear');
  } finally {
    h.m.dispose();
  }
});
