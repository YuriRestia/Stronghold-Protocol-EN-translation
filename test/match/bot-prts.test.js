// test/match/bot-prts.test.js — Targeted verification for PRTS strategy registration, browser-Worker
// compatibility, DIY loadout legality, co-op Band/consumable/bridge mechanics, and deterministic matches.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BOT_STRATEGIES } from '../../server/match/botStrategies.js';
import { builtinBotStrategy } from '../../server/match/botStrategyList.js';
import { profileOf } from '../../server/match/botTactics.js';
import { botModuleFiles } from '../../server/http/botModules.js';
import { PRTS_BOT } from '../../server/match/botPrts.js';
import { pickPrtsBand } from '../../server/match/botPrtsMacro.js';
import { equipPrtsItems, useImmediateConsumables } from '../../server/match/botPrtsItems.js';
import { applyMemo, encodeMemo } from '../../server/match/botWorld.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { validateDiyPicks } from '../../shared/diy.js';
import { DATA, checkInvariants, give, giveItem, legalTileFor, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function playFakeMatch(opts) {
  const h = makeMatch({ fake: true, botStrategy: 'prts', ...opts });
  try {
    h.start();
    const ended = h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    return JSON.stringify({
      ended,
      round: h.m.round,
      seats: h.m.order.map((ps) => ({
        lp: ps.lp,
        funds: ps.funds,
        level: ps.shop.level,
        band: ps.bandId,
        state: ps.botStrategyState,
        units: ps.allChess().map((p) => `${p.id}@${p.area}:${p.key ?? ''}`).sort(),
        stats: ps.stats,
      })),
    });
  } finally {
    h.m.dispose();
  }
}

test('prts is registered in BOT_STRATEGIES, builtinBotStrategy, and passes Worker botModuleFiles walk', () => {
  assert.ok(Object.hasOwn(BOT_STRATEGIES, 'prts'));
  assert.equal(BOT_STRATEGIES.prts.id, 'prts');
  assert.equal(builtinBotStrategy('prts').id, 'prts');
  assert.equal(PRTS_BOT.id, 'prts');

  const walked = botModuleFiles();
  assert.ok(walked.has('botPrts.js'));
  assert.ok(walked.has('botPrtsMacro.js'));
  assert.ok(walked.has('botPrtsItems.js'));
  assert.ok(walked.has('botPrtsPlacement.js'));
});

test('prts diyPicks validates against official DATA and KITTED_CHARS', () => {
  const profile = profileOf('prts');
  assert.ok(profile?.diyPicks);
  const res = validateDiyPicks(profile.diyPicks, {
    data: { chess: DATA.chess, backups: DATA.backups },
    kitted: KITTED_CHARS,
  });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(Object.keys(res.picks), [
    'chess_char_5_diy1_a',
    'chess_char_5_diy2_a',
    'chess_char_6_diy1_a',
    'chess_char_6_diy2_a',
  ]);
});

test('prts co-op band draft deconflicts teammates, guarantees band_amedic, and handles departed seats', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 42, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    for (const p of h.m.order) {
      p.bandId = null;
      if (h.m.draft?.picks) delete h.m.draft.picks[p.playerId];
    }
    const [p0, p1, p2, p3] = h.m.order;
    const b0 = pickPrtsBand(h.m, p0);
    assert.ok(b0 && b0 !== 'band_amedic');
    p0.bandId = b0;
    if (h.m.draft?.picks) h.m.draft.picks[p0.playerId] = b0;

    // Seat 1 is second in draft and should secure Touch when free.
    const b1 = pickPrtsBand(h.m, p1);
    assert.equal(b1, 'band_amedic');
    p1.bandId = b1;
    if (h.m.draft?.picks) h.m.draft.picks[p1.playerId] = b1;

    // Seat 2 picks a third distinct strong co-op band.
    const b2 = pickPrtsBand(h.m, p2);
    assert.ok(b2 && b2 !== b0 && b2 !== b1);
    p2.bandId = b2;
    if (h.m.draft?.picks) h.m.draft.picks[p2.playerId] = b2;

    // Departed seat 3 picks Touch if unpicked, else never band_sarkazb.
    p3.alive = false;
    const b3 = pickPrtsBand(h.m, p3);
    assert.notEqual(b3, 'band_sarkazb');
  } finally {
    h.m.dispose();
  }
});

test('prts cracks Piggy Bank immediately, uses co-op Paging Module, and bridges Damazti Isomorph', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 19, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(4);
    const ps = h.m.order[0];
    ps.funds = 5;

    // Deploy a Yan chess so focus can be yanShip.
    const yanChess = [...h.m.pool.entries.keys()].find((id) => (h.m.gd.chess(id)?.bonds || []).includes('yanShip') && h.m.gd.tierOf(id) <= 3);
    assert.ok(yanChess);
    const tileYan = legalTileFor(h.m, ps, yanChess);
    assert.ok(tileYan);
    give(h.m, ps, yanChess, 'board', tileYan);

    giveItem(h.m, ps, 'chess_item_3_12_e_a'); // Piggy Bank: +1..6 coins immediately
    useImmediateConsumables(h.m, ps);
    assert.ok(ps.funds > 5, `expected Piggy Bank coins immediately, got funds=${ps.funds}`);

    // Co-op Paging Module grants a free 3-option shop offer immediately when carrier has non-empty bonds.
    giveItem(h.m, ps, 'chess_item_4_01_e_a');
    useImmediateConsumables(h.m, ps);
    assert.ok(ps.offers.length > 0, 'expected co-op Paging Module to produce a reward offer');
    while (ps.offers.length) ps.pickReward(0);

    // Damazti Isomorph + Yanese Dagger pair together on a non-Yan carry lacking equip bond.
    const diyId = 'chess_char_5_diy1_a'; // Togawa Sakiko (emptyShip, lacks yanShip)
    const tileDiy = legalTileFor(h.m, ps, diyId);
    assert.ok(tileDiy);
    const carry = give(h.m, ps, diyId, 'board', tileDiy);
    giveItem(h.m, ps, 'chess_item_3_04_e_a'); // Yanese Dagger (giveBondId: yanShip)
    giveItem(h.m, ps, 'chess_item_6_09_e_a'); // Damazti Isomorph (canGiveBond: true)
    equipPrtsItems(h.m, ps);
    const carriedIds = (carry.items || []).map((it) => it.id);
    assert.ok(carriedIds.includes('chess_item_6_09_e_a'), 'expected Damazti Isomorph equipped on carry');
    assert.ok(carriedIds.includes('chess_item_3_04_e_a'), 'expected faction bond item equipped with Isomorph');
  } finally {
    h.m.dispose();
  }
});

test('prts plays deterministic solo:ABYSS and coop4:ABYSS matches with zero errors and round-trips botStrategyState', () => {
  const soloA = playFakeMatch({ mode: 'solo', difficulty: 'ABYSS', seed: 101, seats: botSeats(1) });
  const soloB = playFakeMatch({ mode: 'solo', difficulty: 'ABYSS', seed: 101, seats: botSeats(1) });
  assert.equal(soloA, soloB, 'solo:ABYSS should be deterministic per seed');

  const coopA = playFakeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 102, seats: botSeats(4) });
  const coopB = playFakeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 102, seats: botSeats(4) });
  assert.equal(coopA, coopB, 'coop4:ABYSS should be deterministic per seed');

  // Verify botWorld memo round-trip preserves prts botStrategyState cleanly.
  const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', fake: true, seed: 101, seats: botSeats(1), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(5);
    h.run(() => h.m.order[0].ready);
    const ps = h.m.order[0];
    const memo = encodeMemo(ps);
    const before = structuredClone(ps.botStrategyState);
    ps.botStrategyState = {};
    applyMemo(ps, memo);
    assert.deepEqual(ps.botStrategyState, before);
  } finally {
    h.m.dispose();
  }
});
