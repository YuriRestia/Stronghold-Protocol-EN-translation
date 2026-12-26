// Unit tests for Stage C.1 (cashOutFloor=0 on non-free-refresh last prep) and Stage A
// (multi-round copier targeting, redundant converter eviction, priced hand unclog, anchor isolation, R14 econPin fallback).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isMeaningfulDeckBond,
  isRedundantConverter,
  marginalCopierGainOverMatch,
} from '../../server/match/botPrtsValue.js';
import {
  makePrtsHandRoom,
  prtsChooseLineup,
  prtsSellBench,
} from '../../server/match/botPrtsEconomy.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { prtsEffectivePolicy } from '../../server/match/botPrtsPolicy.js';
import { legalTiles } from '../../server/match/board.js';
import { DATA, give, giveItem, makeMatch } from './harness.js';

const ASTGENNE = 'chess_char_6_16_a';
const ASTGENNE_ELITE = 'chess_char_6_16_b';
const DUSK = 'chess_char_5_12_a';
const DUSK_ELITE = 'chess_char_5_12_b';
const GRAIN_BUDS = 'chess_char_2_04_a';
const GRAIN_BUDS_ELITE = 'chess_char_2_04_b';
const SARIA = 'chess_char_5_11_a';
const SARIA_ELITE = 'chess_char_5_11_b';
const SUZURAN = 'chess_char_5_10_a';
const FLAMETAIL_ELITE = 'chess_char_4_19_b';
const SWIRE_ALTER_ELITE = 'chess_char_3_04_b';
const MOUNTAIN = 'chess_char_5_17_a';
const SILVERASH = 'chess_char_5_14_a';
const AROMA = 'chess_char_4_10_a';
const WARFARIN = 'chess_char_4_26_a';
const RECORD_KEEPER = 'chess_char_5_23_a';
const EXECUTOR_ALTER = 'chess_char_5_01_a';
const SELECTED_OP_1 = 'chess_char_6_diy1_a';
const DAMAZTI = 'chess_item_6_09_e_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function clearSeat(ps) {
  for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.offers = [];
  ps.recompute();
}

function makeSeat({ round, bossRound = false, bandId = 'band_lisa', role = 'hyper', funds = 20 } = {}) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 50501, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 6, data: DATA,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = round;
  if (bossRound) m.wave = null;
  m.disabledBonds = [];
  p0.bandId = bandId;
  p0.lp = 15;
  p0.shop.level = 6;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role, designatedRole: role, foresight: true } };
  clearSeat(p0);
  p0.funds = funds;
  p0.round.spent = 58;
  p0.round.gainedChess = 42;
  return { h, m, gd, p0 };
}

function placeLegal(m, ps, ids) {
  const tiles = legalTiles(ps.deployMap(), 'all');
  const placed = [];
  for (let i = 0; i < ids.length; i++) {
    const p = give(m, ps, ids[i], 'board', tiles[i]);
    p.dir = 'RIGHT';
    placed.push(p);
  }
  return placed;
}

test('Stage A: marginalCopierGainOverMatch chooses *Astgenne over *Dusk on R14 when Yan/Arcane near cap', () => {
  const { m, gd, p0 } = makeSeat({ round: 14, bossRound: true, bandId: 'band_lisa' });
  p0.layers.yanShip = 654;
  p0.layers.arcaneShip = 337;
  p0.layers.skillfulShip = 69;

  const [dusk, ast] = placeLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, GRAIN_BUDS_ELITE, AROMA, SWIRE_ALTER_ELITE]);
  p0.recompute();

  const board = [...p0.board.values()].filter((p) => p?.kind === 'chess');
  const duskGain = marginalCopierGainOverMatch(m, p0, gd, dusk, board);
  const astGain = marginalCopierGainOverMatch(m, p0, gd, ast, board);
  assert.ok(astGain > duskGain, `expected *Astgenne (${astGain}) > *Dusk (${duskGain}) on R14`);

  // Spec v2 Step 2: with zero measured inputs and no prep history, zero assumed floor remains.
  p0.round.spent = 0;
  p0.round.gainedChess = 0;
  delete p0.botStrategyState.prts.prepHistory;
  assert.equal(marginalCopierGainOverMatch(m, p0, gd, dusk, board), 0, 'zero inputs with no history must return 0 (no floor)');
  assert.equal(marginalCopierGainOverMatch(m, p0, gd, ast, board), 0, 'zero inputs with no history must return 0 (no floor)');
});

test('Stage A: isRedundantConverter flags lower-tier Grain Buds when *Dusk + *Astgenne cover Yan/Agile', () => {
  const { m, gd, p0 } = makeSeat({ round: 12, bossRound: false, bandId: 'band_justin' });
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 200;
  p0.layers.skillfulShip = 100;

  const [dusk, ast, gb] = placeLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, GRAIN_BUDS]);
  p0.recompute();

  const all = p0.allChess();
  assert.equal(isRedundantConverter(m, p0, gd, gb, all), true, 'non-golden Grain Buds is redundant under *Dusk + *Astgenne');
  assert.equal(isRedundantConverter(m, p0, gd, dusk, all), false, 'golden *Dusk is never redundant');
  assert.equal(isRedundantConverter(m, p0, gd, ast, all), false, 'golden *Astgenne is never redundant');
});

test('Stage A: 85cc8284-style 10/10 hand frees room cleanly without breaking active investShip', () => {
  const { m, gd, p0 } = makeSeat({ round: 12, bossRound: false, bandId: 'band_justin', funds: 25 });
  p0.layers.yanShip = 400;
  p0.layers.arcaneShip = 300;
  p0.layers.skillfulShip = 150;
  p0.layers.investShip = 110;
  p0.layers.miraShip = 0;

  placeLegal(m, p0, [DUSK_ELITE, ASTGENNE_ELITE, SARIA, SWIRE_ALTER_ELITE, AROMA, MOUNTAIN, SILVERASH, EXECUTOR_ALTER]);
  // Fill all 10 hand slots: 2 Damazti, 2 0L miraShip, Saria#2, Astgenne#2, Grain Buds, etc.
  giveItem(m, p0, DAMAZTI, 'hand');
  giveItem(m, p0, DAMAZTI, 'hand');
  give(m, p0, WARFARIN, 'hand');
  give(m, p0, RECORD_KEEPER, 'hand');
  give(m, p0, SARIA, 'hand');
  give(m, p0, ASTGENNE, 'hand');
  give(m, p0, GRAIN_BUDS, 'hand');
  give(m, p0, DUSK, 'hand');
  give(m, p0, 'chess_char_1_08_a', 'hand');
  give(m, p0, 'chess_char_1_07_a', 'hand');
  p0.recompute();

  assert.equal(isMeaningfulDeckBond(gd, p0, 'miraShip'), false, '0L miraShip is not meaningful');
  assert.equal(isMeaningfulDeckBond(gd, p0, 'investShip'), true, '110L investShip is meaningful');
  assert.equal(p0.hand.filter((x) => !x).length, 0, 'starts 10/10 full');

  prtsSellBench(m, p0, { role: 'hyper' });
  const freed = makePrtsHandRoom(m, p0);
  assert.ok(freed || p0.hand.some((x) => !x), 'must free at least one hand slot from 10/10 deadlock');
  assert.equal(p0.bonds.investShip?.active, true, 'must keep active investShip intact');
});

test('Stage A: R14 econPin yields unmerged 1-star zero-bond DIY piece to field Suzuran #2', () => {
  const { m, gd, p0 } = makeSeat({ round: 14, bossRound: true, bandId: 'band_lisa' });
  m.round = gd.bossRound;
  p0.layers.yanShip = 650;
  p0.layers.arcaneShip = 330;
  p0.layers.skillfulShip = 145;
  p0.layers.investShip = 157;

  // Board has 8 units including 1-star Selected Operator (0 native bonds); Suzuran #2 waits in hand.
  placeLegal(m, p0, [
    FLAMETAIL_ELITE, SUZURAN, DUSK_ELITE, ASTGENNE_ELITE, SARIA_ELITE, GRAIN_BUDS_ELITE, AROMA, SELECTED_OP_1,
  ]);
  const suz2 = give(m, p0, SUZURAN, 'hand');
  give(m, p0, SWIRE_ALTER_ELITE, 'hand');
  give(m, p0, MOUNTAIN, 'hand');
  give(m, p0, SILVERASH, 'hand');
  p0.recompute();

  const chosen = prtsChooseLineup(m, p0);
  assert.ok(chosen.set.some((p) => p.uid === suz2.uid), 'R14 econPin must field Suzuran #2 over 1-star zero-bond DIY slot');
});

test('Stage C.1: cashOutFloor is 0 on non-free-refresh last prep and stays 18 with free-refresh Foresight', () => {
  const policy = new PrtsHyperPolicy();
  const s1 = makeSeat({ round: 15, bossRound: true, bandId: 'band_lisa', funds: 10 });
  s1.m.round = s1.gd.hiddenRound;
  s1.p0.layers.investShip = 157;
  s1.p0.layers.arcaneShip = 300;
  s1.p0.layers.skillfulShip = 145;
  s1.p0.layers.visiShip = 0;
  placeLegal(s1.m, s1.p0, [ASTGENNE_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH]);
  s1.p0.recompute();
  assert.equal(policy.maxCycleNetSpend(s1.m, s1.p0, s1.gd), 1, 'non-free-refresh R15 allows -1g net below 18g');

  const s2 = makeSeat({ round: 15, bossRound: true, bandId: 'band_cannot', funds: 10 });
  s2.m.round = s2.gd.hiddenRound;
  s2.p0.layers.investShip = 157;
  s2.p0.layers.arcaneShip = 300;
  s2.p0.layers.skillfulShip = 145;
  s2.p0.layers.visiShip = 200;
  placeLegal(s2.m, s2.p0, [ASTGENNE_ELITE, GRAIN_BUDS, AROMA, SWIRE_ALTER_ELITE, MOUNTAIN, SILVERASH, EXECUTOR_ALTER, 'chess_char_4_04_a']);
  s2.p0.recompute();
  s2.p0.funds = 10;
  assert.equal(policy.maxCycleNetSpend(s2.m, s2.p0, s2.gd), 0, 'free-refresh R15 preserves 18g bankroll floor');
});

test('Anchor isolation: prtsEffectivePolicy().plannerIsHyperBattery(m, ps) returns false for anchor seats', () => {
  const anchor = makeSeat({ round: 15, bossRound: true, bandId: 'band_justin', role: 'anchor', funds: 12 });
  anchor.m.round = anchor.gd.hiddenRound;
  const pol = prtsEffectivePolicy(anchor.m, anchor.p0, { rawRole: 'anchor' });
  assert.equal(typeof pol.plannerIsHyperBattery, 'function', 'plannerIsHyperBattery must be called as a method');
  assert.equal(pol.plannerIsHyperBattery(anchor.m, anchor.p0), false, 'anchor seat must never activate hyper last-prep maximizer');
});
