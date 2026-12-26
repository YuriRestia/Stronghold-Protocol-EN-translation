// test/match/bot-prts.test.js — Targeted verification for Native PRTS v2 registration, Worker safety,
// per-seat DIY rosters, stack-cycling economy, Damazti bridges, and deterministic matches.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BOT_STRATEGIES } from '../../server/match/botStrategies.js';
import { builtinBotStrategy } from '../../server/match/botStrategyList.js';
import { profileOf } from '../../server/match/botTactics.js';
import { botModuleFiles } from '../../server/http/botModules.js';
import {
  faItemMods,
  gainCountLayers,
  LAYOUT_PARAMS,
  rangeRec,
  rangeTiles,
  sellJunk,
} from '../../server/match/bot.js';
import { planProtected } from '../../server/match/aiEconomy.js';
import { planUnitWeight } from '../../server/match/aiPlan.js';
import {
  PRTS_BOT,
  PRTS_DIY,
  PRTS_DIY_T5,
  PRTS_DIY_T6,
  PRTS_ECONOMY,
  PRTS_MAX_REFRESHES,
  PRTS_PLACEMENT,
  protectPrtsBenchDiy,
  protectPrtsEnginePieces,
} from '../../server/match/botPrts.js';
import {
  buildPrtsRoundPlan,
  hasDuckLordLobby,
  hasTeamMedic,
  isSelfSustainRec,
  isTeamSustainRec,
  ownedBandSummary,
  pickPrtsBand,
  PRTS_DIY_POOL,
  prtsDiyPicksFor,
  prtsLevelUp,
  prtsRoleOf,
  syncPrtsState,
} from '../../server/match/botPrtsMacro.js';
import {
  customKeepUids,
  designatedPrtsRole,
  effectivePrtsRole,
  hyperLevelCapOf,
  investorKeepUids,
  investorOfferPick,
  levelTargetsOf,
  prtsLevelUpAllowed,
  ROLE_POLICY,
} from '../../server/match/botPrtsRoles.js';
import {
  analyzeChessGarrisons,
  buildContext,
  buyInvestorMembersFirst,
  findCycleCandidate,
  pairTicketValue,
  investorFirstSteps,
  prtsBuyLoopSteps,
  prtsInvestorSpendDown,
  prtsChooseLineup,
  prtsInvestorTradeLoop,
  prtsNativeSellJunk,
  prtsSellJunk,
  prtsTakeOffers,
  protectedBondTiers,
  protectInvestorMembers,
  protectZeroTouchSustain,
} from '../../server/match/botPrtsEconomy.js';
import {
  buyEngineBridgeUnit,
  buyMissingInvestorMember,
  canHoldEngineBridges,
  engineOpportunity,
  isDesignatedEngineSeat,
  isHotInfinitePaidRoll,
  isMultiplierUnit,
  naturalInfiniteSteps,
  neededHandEngineBonds,
  scoreCycleShopSlot,
  shouldRunNaturalInfinite,
} from '../../server/match/botPrtsEngine.js';
import { traitBuyValues } from '../../server/match/botPrtsTraits.js';
import { FIELD, legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { pieceBonds } from '../../server/match/bondsMeta.js';
import {
  buyNeededCoopHealer,
  buyPriorityMorphOrProjection,
  equipHyperFarmingItems,
  equipPrtsItems,
  equipPrtsItemsFull,
  findBestPrtsShopItem,
  noLaterRound,
  prtsBossItemHunt,
  sustainNeedOf,
  useImmediateConsumables,
} from '../../server/match/botPrtsItems.js';
import {
  cloneShadowForPlan,
  planPrtsPrep,
  replayPrtsTapeSteps,
  simulateBranchCombat,
} from '../../server/match/botPrtsPlanner.js';
import {
  applyHyperMultiplierRig,
  buildGunBossDecoyPlanSteps,
  buildOriginiumCarryPlanSteps,
  deployBenchedInvestorMembers,
  infectionTilesOf,
  optimizeLisaGainTrigger,
  prtsFinishLayout,
  prtsHiddenCoreArrangeSteps,
  prtsNormalSustainArrangeSteps,
  prtsPlanLayoutSteps,
} from '../../server/match/botPrtsPlacement.js';
import { frontOf } from '../../server/sim/dir.js';
import {
  foresightSmartLevelSix,
  foresightSnipeSteps,
  peekFutureShops,
} from '../../server/match/botPrtsForesight.js';
import {
  encodeLivePrtsFeatures,
  evalPrtsNnue,
  NNUE_FEATURE_DIM,
  nnueUnitPrior,
} from '../../server/match/botPrtsNnue.js';
import { applyMemo, encodeMemo } from '../../server/match/botWorld.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { GameData } from '../../server/match/gamedata.js';
import { setupMatchWaves } from '../../server/match/waves.js';
import { createRng, deriveSeed } from '../../server/sim/rng.js';
import { validateDiyPicks } from '../../shared/diy.js';
import { BOTBENCH_SUITE_PACKS, BOTBENCH_SUITES, resolveSeedList, resolveSuitePack } from '../../tools/botbench-suites.mjs';
import { DATA, checkInvariants, give, giveItem, legalTileFor, makeMatch } from './harness.js';
import { PRTS_TRACE_CAP } from '../../server/match/botPrtsTrace.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function runGen(gen) {
  let r;
  do r = gen.next();
  while (!r.done);
  return r.value;
}

/**
 * (PRTS split) The sealed `prts` profile's own owner of an economy decision point (PRTS_ECONOMY), called as the
 * profile calls it. Its `next` throws: a PRTS owner never hands a point on (to legacy or anything else).
 */
function econ(point, m, ps, args = [], params = {}) {
  return PRTS_ECONOMY.at[point]({
    match: m,
    player: ps,
    params: { foresight: true, stance: 'auto', ...params },
    args,
    next: () => {
      throw new Error(`a PRTS owner handed ${point} on`);
    },
  });
}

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
        diy: Object.values(ps.diy || {}).map((d) => d.charId),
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
  assert.ok(walked.has('botPrtsEconomy.js'));
  assert.ok(walked.has('botPrtsEngine.js'));
  assert.ok(walked.has('botPrtsItems.js'));
  assert.ok(walked.has('botPrtsPlacement.js'));
  assert.ok(walked.has('botPrtsNnue.js'));
  assert.ok(walked.has('botPrtsForesight.js'));
});

test('prts custom pick tactics draw valid loadouts from her pool for seats 0..3 and spread the pool over the team', () => {
  const profile = profileOf('prts');
  assert.ok(profile?.tactics?.length);
  assert.equal(typeof profile.diyPicksFor, 'function');
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 77, seats: botSeats(4), botStrategy: 'prts' });
  try {
    // a stand-in match of four PRTS seats on this data and table, as the tactics see it at setup
    const m = { seed: 77, gd: h.m.gd, order: h.m.order.map((ps) => ({ seat: ps.seat, isBot: true })), botFor: () => ({ id: 'prts' }) };
    const cases = [[PRTS_DIY, 'chess_char_', 4], [PRTS_DIY_T5, 'chess_char_5_diy', 2], [PRTS_DIY_T6, 'chess_char_6_diy', 2]];
    for (const [tactic, prefix, n] of cases) {
      assert.equal(typeof tactic.diyPicksForSeat, 'function');
      const seen = new Set();
      const sets = [];
      for (let seat = 0; seat < 4; seat++) {
        const picks = tactic.diyPicksForSeat({}, seat, m);
        const keys = Object.keys(picks);
        assert.equal(keys.length, n, `${tactic.id} seat ${seat}: ${n} slots`);
        assert.ok(keys.every((k) => k.startsWith(prefix)), `${tactic.id} seat ${seat}: only its own tier's slots`);
        const res = validateDiyPicks(picks, { data: { chess: DATA.chess, backups: DATA.backups }, kitted: KITTED_CHARS });
        assert.equal(res.ok, true, `${tactic.id} seat ${seat}: ${JSON.stringify(res)}`);
        sets.push(Object.values(res.picks).map((p) => p.charId).sort());
        for (const p of Object.values(res.picks)) seen.add(p.charId);
      }
      assert.notDeepEqual(sets[0], sets[1], `${tactic.id}: seat 0 and seat 1 hold different picks`);
      // two slots x four seats = 8 picks of a pool of 9, all different; four slots x four seats hold the whole pool
      assert.equal(seen.size, Math.min(PRTS_DIY_POOL.length, 4 * n), `${tactic.id}: as much of the pool as the team can field`);
      assert.deepEqual(tactic.diyPicks({}), prtsDiyPicksFor(null, 0, Object.keys(tactic.diyPicks({}))), `${tactic.id}: the static picks are seat 0 of seed 1`);
    }

    h.start();
    const diy0 = h.m.order[0].diy || {};
    const keys0 = Object.keys(diy0);
    assert.equal(keys0.length, 2, 'default prts profile equips 2 T6-only DIY slots (zero Shop-L5 dilution)');
    assert.ok(keys0.every((k) => k.startsWith('chess_char_6_diy')));
    assert.notDeepEqual(diy0, h.m.order[1].diy, 'seat 0 and seat 1 equip complementary T6 DIY rosters in-match');
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 7B restores 1-Touch + top-3 scaling bands in multi-bot lobbies while adapting to humans', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 42, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.m.disabledBonds = [];
    for (const p of h.m.order) {
      p.bandId = null;
      if (h.m.draft?.picks) delete h.m.draft.picks[p.playerId];
    }
    const [p0, p1, p2, p3] = h.m.order;
    // (playbook DR3b) one carry pick first (Suzuran), then the team's first anchor pick takes Touch, then anchor strategies
    const b0 = pickPrtsBand(h.m, p0);
    assert.equal(b0, 'band_lisa');
    p0.bandId = b0;
    if (h.m.draft?.picks) h.m.draft.picks[p0.playerId] = b0;

    const b1 = pickPrtsBand(h.m, p1);
    assert.equal(b1, 'band_amedic');
    p1.bandId = b1;
    if (h.m.draft?.picks) h.m.draft.picks[p1.playerId] = b1;

    const b2 = pickPrtsBand(h.m, p2);
    assert.equal(b2, 'band_sciurus');
    p2.bandId = b2;
    if (h.m.draft?.picks) h.m.draft.picks[p2.playerId] = b2;

    const b3Alive = pickPrtsBand(h.m, p3);
    assert.equal(b3Alive, 'band_damaztic');
    p3.bandId = b3Alive;
    assert.equal(hasTeamMedic(h.m), true);

    // Lone bot + 3 fragile low-LP humans (avg start LP <= 24) holding hyper strategies anchors and steps into Touch;
    // lone bot + 3 high-LP/sturdy humans skips Touch for the best anchor strategy.
    p0.isBot = false;
    p1.isBot = false;
    p2.isBot = false;
    p0.bandId = 'band_lisa';
    p1.bandId = 'band_jesica';
    p2.bandId = 'band_justin';
    if (h.m.draft?.picks) {
      h.m.draft.picks[p0.playerId] = p0.bandId;
      h.m.draft.picks[p1.playerId] = p1.bandId;
      h.m.draft.picks[p2.playerId] = p2.bandId;
    }
    assert.equal(pickPrtsBand(h.m, p3), 'band_amedic');

    p0.bandId = 'band_damaztic';
    p1.bandId = 'band_duyaoy';
    p2.bandId = 'band_mlyss';
    if (h.m.draft?.picks) {
      h.m.draft.picks[p0.playerId] = p0.bandId;
      h.m.draft.picks[p1.playerId] = p1.bandId;
      h.m.draft.picks[p2.playerId] = p2.bandId;
    }
    assert.equal(pickPrtsBand(h.m, p3), 'band_sciurus');

    p3.alive = false;
    const b3Departed = pickPrtsBand(h.m, p3);
    assert.equal(b3Departed, 'band_amedic');
  } finally {
    h.m.dispose();
  }
});

test('prts garrison analysis, Investor stack cycling, and freeze-free plan work cleanly', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 31, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(7);
    const ps = h.m.order[0];
    const planObj = buildPrtsRoundPlan(h.m, ps);
    assert.equal(planObj?.plan?.buy, undefined, 'must not pollute plan.buy with unaffordable targets');
    assert.equal(planObj?.plan?.items?.buy, undefined, 'must not pollute plan.items.buy');

    // Analyze Provence (SERVER_GAIN_FREE_REFRESH_COUNT) + Mudrock (SERVER_CHESS_SOLD: SERVER_ONCE_GOLD).
    const prov = analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_1_07_a'));
    assert.ok(prov.gainFreeRefresh >= 1);
    const mudrock = analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_4_18_a'));
    assert.ok(mudrock.gainGoldNext >= 2);

    // Put Dusk (round_gain_char) into hand (if space + pool) and verify prtsChooseLineup / prtsBuyLoopSteps keep invariants intact.
    if (ps.hand.some((x) => x == null) && h.m.pool.left('chess_char_5_12_a') > 0) {
      give(h.m, ps, 'chess_char_5_12_a', 'hand');
    }
    const lineup = prtsChooseLineup(h.m, ps);
    assert.ok(lineup.set.length >= 1);
    ps.funds = 10;
    runGen(prtsBuyLoopSteps(h.m, ps, { fillOnly: false, maxRefreshes: 2 }));
    checkInvariants(h.m);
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

    const yanChess = [...h.m.pool.entries.keys()].find((id) => (h.m.gd.chess(id)?.bonds || []).includes('yanShip') && h.m.gd.tierOf(id) <= 3);
    assert.ok(yanChess);
    const tileYan = legalTileFor(h.m, ps, yanChess);
    assert.ok(tileYan);
    give(h.m, ps, yanChess, 'board', tileYan);

    giveItem(h.m, ps, 'chess_item_3_12_e_a');
    useImmediateConsumables(h.m, ps);
    assert.ok(ps.funds > 5, `expected Piggy Bank coins immediately, got funds=${ps.funds}`);

    giveItem(h.m, ps, 'chess_item_4_01_e_a');
    useImmediateConsumables(h.m, ps);
    assert.ok(ps.offers.length > 0, 'expected co-op Paging Module to produce a reward offer');
    while (ps.offers.length) ps.pickReward(0);

    const diyId = 'chess_char_6_diy1_a'; // Seat 0 T6a: Togawa Sakiko (emptyShip, lacks yanShip)
    const tileDiy = legalTileFor(h.m, ps, diyId);
    assert.ok(tileDiy);
    const carry = give(h.m, ps, diyId, 'board', tileDiy);
    giveItem(h.m, ps, 'chess_item_3_04_e_a');
    giveItem(h.m, ps, 'chess_item_6_09_e_a');
    equipPrtsItems(h.m, ps);
    const carriedIds = (carry.items || []).map((it) => it.id);
    assert.ok(carriedIds.includes('chess_item_6_09_e_a'), 'expected Damazti Isomorph equipped on carry');
    assert.ok(carriedIds.includes('chess_item_3_04_e_a'), 'expected faction bond item equipped with Isomorph');
  } finally {
    h.m.dispose();
  }
});

test('prts plays deterministic solo:ABYSS and coop4:ABYSS (rehearsal 0 & default) and round-trips botStrategyState', () => {
  const soloA = playFakeMatch({ mode: 'solo', difficulty: 'ABYSS', seed: 101, seats: botSeats(1), botRehearsal: 0 });
  const soloB = playFakeMatch({ mode: 'solo', difficulty: 'ABYSS', seed: 101, seats: botSeats(1), botRehearsal: 0 });
  assert.equal(soloA, soloB, 'solo:ABYSS should be deterministic per seed');

  const coopA = playFakeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 102, seats: botSeats(4), botRehearsal: 0 });
  const coopB = playFakeMatch({ mode: 'coop', difficulty: 'ABYSS', seed: 102, seats: botSeats(4), botRehearsal: 0 });
  assert.equal(coopA, coopB, 'coop4:ABYSS should be deterministic per seed');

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

test('prts engine helpers classify unbanned opportunities, detect multipliers/hand engines, and run bounded cycles', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 55, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(8);
    const ps = h.m.order[0];
    h.m.disabledBonds = [];
    const opp = engineOpportunity(h.m, ps);
    assert.equal(opp.canInfinite, true);
    assert.equal(opp.mode, 'infinite');

    assert.equal(isMultiplierUnit(h.m.gd, h.m.gd.chess('chess_char_6_16_a')), true);
    assert.equal(isMultiplierUnit(h.m.gd, h.m.gd.chess('chess_char_5_11_a')), true);
    assert.equal(isMultiplierUnit(h.m.gd, h.m.gd.chess('chess_char_5_10_a')), true);

    assert.ok(analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_6_19_a'), 'kjeragShip').estLayersPerRound > 0);
    assert.ok(analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_5_07_a'), 'raidShip').estLayersPerRound > 0);
    assert.ok(analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_6_16_a'), 'arcaneShip').estLayersPerRound > 0);
    assert.ok(analyzeChessGarrisons(h.m, ps, h.m.gd.chess('chess_char_3_04_a'), 'yanShip', 'investShip').estGoldPerRound > 0);

    const engSeat = h.m.order.find((p) => isDesignatedEngineSeat(h.m, p)) || ps;
    for (const q of engSeat.allChess()) {
      if (h.m.gd.baseIdOf(q.id) === 'chess_char_1_11_a'
        || (h.m.gd.chess(q.id)?.bonds || []).some((b) => b === 'visiShip' || b === 'miraShip')) {
        engSeat.sell(q.uid);
      }
    }
    engSeat.recompute();
    engSeat.lp = 25;
    const earthNeeded = neededHandEngineBonds(h.m, engSeat, h.m.gd.chess('chess_char_1_11_a'));
    assert.ok(earthNeeded.includes('visiShip') || earthNeeded.includes('miraShip'));

    ps.funds = 10;
    ps.shop.freeRefreshes = 2;
    runGen(naturalInfiniteSteps(h.m, ps, { maxActions: 12, reserve: 0 }));
    checkInvariants(h.m);

    // Free 1-cost acquire cycle runs cleanly inside prtsBuyLoopSteps without losing board invariants.
    if (ps.hand.some((x) => x == null) && h.m.pool.left('chess_char_1_07_a') > 0) {
      const price = h.m.gd.chess('chess_char_1_07_a').price;
      ps.shop.slots[0] = { id: 'chess_char_1_07_a', kind: 'chess', basePrice: price, sold: false };
      runGen(prtsBuyLoopSteps(h.m, ps, { fillOnly: false, maxRefreshes: 0 }));
      checkInvariants(h.m);
    }
  } finally {
    h.m.dispose();
  }
});

test('prts builds its own round plan in prepBegin, defers R14 damage gear to its Final Assault hunt, and hunts gear on R15 Hidden Core', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'NORMAL',
    fake: true,
    seed: 88,
    seats: botSeats(4),
    botStrategy: 'prts',
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    h.toPrep(6);
    const ps = h.m.order[0];
    const gen = PRTS_BOT.prepBegin(h.m, ps, {});
    gen.next(); // preamble + takeOffers + yield
    gen.next(); // sellJunk + yield
    const st = ps.botStrategyState?.prts;
    assert.ok(st?.round === 6, 'the preamble builds the seat\'s own round plan into botStrategyState.prts');
    assert.equal(ps._botSelf?.round, 6, 'and this round\'s protection plan');
    assert.deepEqual(ps._botSelf.plan.bonds?.[0], st.focus ? { id: st.focus, priority: 5 } : undefined,
      'the protection plan plays her own focus bond');
    assert.equal(ps._botSelf.plan.items?.buy, undefined, 'evobot\'s PLAN_ITEMS is no longer in the profile');
    runGen(gen);

    h.toPrep(h.m.gd.bossRound);
    equipPrtsItemsFull(h.m, ps);
    assert.notEqual(ps.botStrategyState.prts.prep?.faHuntDone, true,
      'placing the items does not count as the Final Assault hunt, which runs at the prep end');
    assert.equal(Object.hasOwn(ps, '_botFaHunt'), false, 'legacy\'s hunt memory is never written');

    const liveBond = h.m.gd.bondIds.find((id) => h.m.gd.bond(id)?.isCore
      && !h.m.disabledBonds?.has?.(id) && !h.m.gd.modeInactiveBonds?.has?.(id)) || 'yanShip';
    for (const mate of h.m.order) {
      if (!mate.alive) continue;
      mate.bondCountBonus[liveBond] = (mate.bondCountBonus[liveBond] || 0) + 6;
      mate.layers[liveBond] = 500;
      mate.lp = 20;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);
    const dealer = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && (c.tier || 1) >= 4 && c.attackKind !== 'none' && c.attackKind !== 'heal';
    });
    assert.ok(dealer);
    const tile = legalTileFor(h.m, ps, dealer);
    if (tile && ps.deployCount < ps.deployCap) give(h.m, ps, dealer, 'board', tile);
    const faItemId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      const mods = faItemMods(rec);
      return rec && !rec.canGiveBond && !rec.giveBondId && (rec.tier || 1) >= 3 && rec.itemType === 'EQUIP'
        && !!mods && (mods.atk > 0 || mods.aspd > 0);
    });
    assert.ok(faItemId);
    const itemPrice = h.m.gd.item(faItemId).price || 2;
    const countBoardItems = () => [...ps.board.values()]
      .reduce((s, p) => s + (p?.items || []).reduce((a, it) => a + (h.m.gd.isGolden(it.id) ? 2 : 1), 0), 0);
    const benchPreserveTarget = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !c.isGolden && (c.tier || 1) === 4;
    });
    let keptBenchPiece = null;
    if (benchPreserveTarget && ps.hand.some((x) => x == null)) {
      keptBenchPiece = give(h.m, ps, benchPreserveTarget, 'hand');
    }
    const itemsBefore = countBoardItems();
    const fundsBefore = itemPrice + 10;
    ps.funds = fundsBefore;
    const itemSlotIdx = ps.shop.slots.findIndex((sl) => sl?.kind === 'item');
    const idx = itemSlotIdx >= 0 ? itemSlotIdx : ps.shop.slots.length - 1;
    ps.shop.slots[idx] = { id: faItemId, kind: 'item', basePrice: itemPrice, sold: false };
    // sellBench: false during spendDown keeps non-elite bench carries intact for R15 rehearsal while hunting boss gear.
    prtsBossItemHunt(h.m, ps, { sellBench: false });
    assert.ok(countBoardItems() > itemsBefore, 'expected sellBench: false boss item hunt to equip combat gear');
    if (keptBenchPiece) {
      assert.ok(ps.find(keptBenchPiece.uid), 'expected sellBench: false to preserve non-elite bench unit for R15 rehearsal');
    }
    ps.funds = fundsBefore;
    ps.shop.slots[idx] = { id: faItemId, kind: 'item', basePrice: itemPrice, sold: false };
    const r15Job = runGen(PRTS_BOT.prepBegin(h.m, ps, {}));
    PRTS_BOT.prepEnd(h.m, ps, r15Job);
    assert.ok(countBoardItems() > itemsBefore, 'expected R15 Hidden Core prep to buy and equip boss combat gear');
    assert.ok(ps.funds < fundsBefore, 'expected R15 Hidden Core prep to spend funds on boss gear hunt');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prtsInvestorTradeLoop doubles acquireLayers under active investShip and keeps invariants', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 91, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(7);
    const ps = h.m.order[0];
    ps.disabledBonds = [];
    const invHolders = [...h.m.pool.entries.keys()]
      .filter((id) => (h.m.gd.chess(id)?.bonds || []).includes('investShip') && h.m.gd.tierOf(id) <= 4);
    for (const id of invHolders.slice(0, 2)) {
      const t = legalTileFor(h.m, ps, id);
      if (t && ps.deployCount < ps.deployCap) give(h.m, ps, id, 'board', t);
    }
    const coreBond = h.m.gd.bondIds.find((id) => h.m.gd.bond(id)?.isCore
      && !h.m.disabledBonds?.has?.(id) && !h.m.gd.modeInactiveBonds?.has?.(id));
    if (ps.bonds.investShip?.active && coreBond) {
      ps.bondCountBonus[coreBond] = (ps.bondCountBonus[coreBond] || 0) + 3;
      ps.recompute();
      const targetUnit = [...h.m.pool.entries.keys()].find((id) => {
        const rec = h.m.gd.chess(id);
        return rec && (rec.bonds || []).includes(coreBond) && (rec.tier || 1) <= 3 && (rec.garrisonIds || []).length > 0;
      });
      if (targetUnit && ps.hand.some((x) => x == null)) {
        const layersBefore = ps.layers[coreBond] || 0;
        ps.funds = 10;
        ps.shop.slots[0] = { id: targetUnit, kind: 'chess', basePrice: h.m.gd.chess(targetUnit).price || 2, sold: false };
        prtsInvestorTradeLoop(h.m, ps, { maxSteps: 2 });
        assert.ok((ps.layers[coreBond] || 0) >= layersBefore, 'layers should not decrease');
        checkInvariants(h.m);
      }
    }
  } finally {
    h.m.dispose();
  }
});

test('prts SPA-NNUE feature encoder and evaluator are deterministic, finite, and support DIY priors', () => {
  assert.equal(NNUE_FEATURE_DIM, 86);
  assert.deepEqual(nnueUnitPrior('unknown_custom_unit'), { hcLift: 0, layerLift: 0, dpsShare: 0 });
  const diyPrior = nnueUnitPrior('chess_char_6_diy1_a');
  assert.ok(diyPrior.hcLift !== 0 || diyPrior.layerLift !== 0 || diyPrior.dpsShare > 0,
    'DIY slot chess_char_6_diy1_a must expose an empirical NNUE v2 prior');
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 57, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(8);
    const ps = h.m.order[0];
    const featsA = encodeLivePrtsFeatures(h.m, ps);
    const featsB = encodeLivePrtsFeatures(h.m, ps);
    assert.equal(featsA.length, NNUE_FEATURE_DIM);
    assert.deepEqual(Array.from(featsA), Array.from(featsB));
    for (const v of featsA) assert.equal(Number.isFinite(v), true);

    const outA = evalPrtsNnue(featsA);
    const outB = evalPrtsNnue(featsB);
    assert.deepEqual(outA, outB);
    for (const k of ['faLogit', 'hcUnlockLogit', 'hcWinLogit', 'logLayers', 'logSeatLayers', 'value']) {
      assert.equal(Number.isFinite(outA[k]), true);
    }
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 5C keeps _botSelf clean, preserves R15 boss gear funds, liquidates bench elites on R15, and builds R15 boss plans', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 63,
    seats: botSeats(4),
    botStrategy: 'prts',
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    h.toPrep(8);
    const ps = h.m.order[0];

    // 1) syncPrtsState must only mirror prts state without mutating _botSelf or clobbering PLAN_ITEMS.
    const frozenSelf = {
      round: 8,
      plan: Object.freeze({
        bonds: Object.freeze([Object.freeze({ id: 'yanShip', priority: 5 })]),
        items: Object.freeze({ buy: Object.freeze(['chess_item_2_07_e_a']) }),
      }),
    };
    ps._botSelf = frozenSelf;
    syncPrtsState(h.m, ps);
    assert.strictEqual(ps._botSelf, frozenSelf, 'syncPrtsState must leave _botSelf untouched');
    assert.equal(ps.botStrategyState?.prts?.round, 8);

    // 2) profitOnly: true must NOT spend funds on paid shop refreshes when freeRefreshes === 0 and Marvel < 120.
    ps.shop.freeRefreshes = 0;
    ps.shop.slots.fill(null);
    ps.funds = 25;
    const beforeRefFunds = ps.funds;
    runGen(naturalInfiniteSteps(h.m, ps, { maxActions: 10, reserve: 0, profitOnly: true }));
    // (a sale may add a fund: seat 0's strategy and role come from the role-fit draft)
    assert.ok(ps.funds >= beforeRefFunds, 'profitOnly loop must not burn paid refreshes pre-merge');

    // 3) Advance to R15 Hidden Core and verify R15 buyLoop preserves gold, prtsBossItemHunt sells unfielded elites, and arrange builds plans.
    const liveBond = h.m.gd.bondIds.find((id) => h.m.gd.bond(id)?.isCore
      && !h.m.disabledBonds?.has?.(id) && !h.m.gd.modeInactiveBonds?.has?.(id)) || 'yanShip';
    for (const mate of h.m.order) {
      if (!mate.alive) continue;
      mate.bondCountBonus[liveBond] = (mate.bondCountBonus[liveBond] || 0) + 6;
      mate.layers[liveBond] = 500;
      mate.lp = 25;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);

    const dealer = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && (c.tier || 1) >= 4 && c.attackKind !== 'none' && c.attackKind !== 'heal';
    });
    assert.ok(dealer);
    const tile = legalTileFor(h.m, ps, dealer);
    if (tile && ps.deployCount < ps.deployCap) give(h.m, ps, dealer, 'board', tile);

    // Place a non-BOARD_AND_DECK bench elite (no items) and a BOARD_AND_DECK bench piece.
    const nonEngineGoldBase = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) <= 2
        && !(c.bonds || []).some((b) => h.m.gd.bond(b)?.countMode === 'BOARD_AND_DECK');
    });
    const handBoardDeckId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id)
        && (c.bonds || []).some((b) => h.m.gd.bond(b)?.countMode === 'BOARD_AND_DECK');
    });
    const benchGoldPiece = nonEngineGoldBase && h.m.gd.goldenIdOf(nonEngineGoldBase) && ps.hand.some((x) => x == null)
      ? give(h.m, ps, h.m.gd.goldenIdOf(nonEngineGoldBase), 'hand')
      : null;
    const benchBoardDeckPiece = handBoardDeckId && ps.hand.some((x) => x == null)
      ? give(h.m, ps, handBoardDeckId, 'hand')
      : null;

    // On R15 the main buy pass's owner runs only the Hidden Core hunt and keeps the boss gear gold (econ's `next`
    // throws if the owner hands the point on).
    const fillerChess = [...h.m.pool.entries.keys()].find((id) => (h.m.gd.tierOf(id) || 1) <= 2 && id !== h.m.gd.baseIdOf(dealer));
    if (fillerChess) {
      useImmediateConsumables(h.m, ps);
      ps.shop.slots.fill({ id: fillerChess, kind: 'chess', basePrice: 1, sold: false });
      ps.shop.freeRefreshes = 0;
      ps.funds = 9;
      runGen(econ('buyLoopSteps', h.m, ps, [{}]));
      assert.equal(ps.funds, 9, 'R15 buyLoopSteps must preserve boss gear gold when no merges or items are offered');
    }

    // R15 prtsHiddenCoreArrangeSteps should build and apply a valid boss layout cleanly.
    const r15ArrJob = runGen(prtsHiddenCoreArrangeSteps(h.m, ps, { final: true }));
    if (r15ArrJob) r15ArrJob.run();
    assert.ok(ps.deployCount >= 1, 'R15 Hidden Core arrange should field combat units');

    // R15 sellBench: true must liquidate unfielded bench elites while preserving BOARD_AND_DECK members and equipping faItemMods gear.
    const faItemId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      const mods = faItemMods(rec);
      return rec && !rec.canGiveBond && !rec.giveBondId && (rec.tier || 1) >= 3 && rec.itemType === 'EQUIP'
        && !!mods && (mods.atk > 0 || mods.aspd > 0);
    });
    assert.ok(faItemId);
    const itemsBefore = [...ps.board.values()].reduce((s, p) => s + (p?.items || []).length, 0);
    ps.funds = 12;
    ps.shop.slots[0] = { id: faItemId, kind: 'item', basePrice: h.m.gd.item(faItemId).price || 2, sold: false };
    prtsBossItemHunt(h.m, ps, { sellBench: true, maxRefreshes: 10 });
    const itemsAfter = [...ps.board.values()].reduce((s, p) => s + (p?.items || []).length, 0);
    assert.ok(itemsAfter > itemsBefore, 'R15 sellBench: true boss item hunt should buy and equip boss gear');
    if (benchGoldPiece && ![...ps.board.values()].some((p) => p.uid === benchGoldPiece.uid)) {
      assert.equal(ps.find(benchGoldPiece.uid), null, 'R15 sellBench: true must liquidate unfielded bench elites without items');
    }
    if (benchBoardDeckPiece) {
      const targetBase = h.m.gd.baseIdOf(benchBoardDeckPiece.id);
      assert.ok(
        ps.find(benchBoardDeckPiece.uid)
          || ps.allChess().some((p) => h.m.gd.isGolden(p.id) && h.m.gd.baseIdOf(p.id) === targetBase),
        'R15 sellBench: true must preserve BOARD_AND_DECK bench units (or merge them to golden)',
      );
    }

    // Verify Stage 6D R15 prtsFinishLayout spends down expiring gold hunting boss gear rather than aborting early.
    ps.funds = 14;
    ps.shop.freeRefreshes = 0;
    ps.shop.slots.fill(null);
    prtsFinishLayout(h.m, ps);
    assert.ok(ps.funds <= 3, `expected R15 prtsFinishLayout to spend expiring gold down to <=3g, left=${ps.funds}`);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 6D unites band_amedic + top-3 scaling bands (sciurus/amiya fallback), tunes stack engine, and keeps band_lisa swap and leftover sellback', () => {
  // (PRTS split) the sealed profile sets no legacy tunable; the main pass keeps its 24 paid refreshes as its own cap
  assert.equal(profileOf('prts').tunables, null);
  assert.equal(profileOf('prts').sealed, true);
  assert.equal(PRTS_MAX_REFRESHES, 24);
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 52, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;
    for (const p of h.m.order) {
      p.bandId = null;
      if (h.m.draft?.picks) delete h.m.draft.picks[p.playerId];
    }
    h.m.disabledBonds = [];
    // two hyper-leaning strategies held (Jessica, Muelsyse): the last pick is an anchor one (role fit, playbook row 7b)
    p0.bandId = 'band_jesica';
    p1.bandId = 'band_amedic';
    p2.bandId = 'band_mlyss';
    if (h.m.draft?.picks) {
      h.m.draft.picks[p0.playerId] = p0.bandId;
      h.m.draft.picks[p1.playerId] = p1.bandId;
      h.m.draft.picks[p2.playerId] = p2.bandId;
    }
    assert.equal(pickPrtsBand(h.m, p3), 'band_sciurus');
    h.m.disabledBonds = ['kjeragShip'];
    assert.equal(pickPrtsBand(h.m, p3), 'band_damaztic');
    // (playbook DR3b) one hyper-leaning strategy held does not open a second hyper slot: pick the best anchor strategy
    h.m.disabledBonds = [];
    p0.bandId = 'band_justin';
    if (h.m.draft?.picks) h.m.draft.picks[p0.playerId] = p0.bandId;
    assert.equal(pickPrtsBand(h.m, p3), 'band_sciurus');

    h.m.disabledBonds = [];
    h.toPrep(6);
    p3.bandId = 'band_lisa';
    for (const p of [...p3.board.values(), ...p3.hand]) {
      if (p) p3.sell(p.uid);
    }

    // Place a high-gain SERVER_GAIN ranged op on the left and a lower-gain SERVER_GAIN ranged op on the right.
    const lowGainRanged = 'chess_char_1_07_a'; // Provence (ranged, free refresh SERVER_GAIN only)
    const highGainRanged = 'chess_char_4_10_a'; // Breeze/Aroma? Check two same-class SERVER_GAIN units dynamically
    const gainRangedIds = [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      if (!c || h.m.gd.isGolden(id) || c.attackKind === 'heal' || (c.stats?.blockCnt ?? 1) > 1) return false;
      const cls = placeClass(p3, c);
      return (cls === 'ranged' || cls === 'all')
        && (c.garrisonIds || []).some((gid) => h.m.gd.garrison(gid)?.eventType === 'SERVER_GAIN');
    });
    const tiles = legalTiles(p3.deployMap(), 'ranged')
      .map(([r, c]) => ({ k: tileKey(r, c), pos: [r, c] }))
      .sort((a, b) => (b.pos[1] - a.pos[1]) || (a.pos[0] - b.pos[0]));
    assert.ok(tiles.length >= 2);
    const rightTile = tiles[0];
    const leftTile = tiles[tiles.length - 1];
    assert.notEqual(rightTile.k, leftTile.k);

    // row 8d: the trait reader values a trigger target (botPrtsTraits.js obtainTriggerFunds): stacks on alliances that
    // are off are worth 0, Provence's free refresh one refresh price. The stacking operator stands on the trigger tile,
    // Provence on the left; the post-rehearsal step swaps the one the reader values more onto the trigger tile.
    const stackId = gainRangedIds.find((id) => id !== lowGainRanged && (h.m.gd.chess(id)?.garrisonIds || [])
      .some((gid) => h.m.gd.garrison(gid)?.effectKey === 'SERVER_ADD_BOND_CHESS_ALL'))
      || gainRangedIds.find((id) => id !== lowGainRanged)
      || highGainRanged;
    const stackOp = give(h.m, p3, stackId, 'board', rightTile.pos);
    const refreshOp = give(h.m, p3, lowGainRanged, 'board', leftTile.pos);
    assert.ok(stackOp && refreshOp);
    prtsFinishLayout(h.m, p3);
    assert.equal(p3.board.get(rightTile.k)?.uid, refreshOp.uid, 'the engine step must swap the better trigger target onto the trigger tile');
    assert.equal(optimizeLisaGainTrigger(h.m, p3), false, 'second pass should be a no-op once already optimal');

    // Verify naturalInfiniteSteps sells back cycle leftovers when investShip is already active.
    h.toPrep(8);
    const ps = h.m.order[0];
    const invHolders = [...h.m.pool.entries.keys()]
      .filter((id) => (h.m.gd.chess(id)?.bonds || []).includes('investShip') && h.m.gd.tierOf(id) <= 4);
    for (const id of invHolders.slice(0, 3)) {
      const t = legalTileFor(h.m, ps, id);
      if (t && ps.deployCount < ps.deployCap) give(h.m, ps, id, 'board', t);
    }
    ps.recompute();
    if (ps.bonds.investShip?.active && ps.hand.some((x) => x == null)) {
      const countBefore = ps.allChess().length;
      ps.shop.freeRefreshes = 0;
      ps.shop.slots.fill(null);
      ps.shop.slots[0] = { id: 'chess_char_3_03_a', kind: 'chess', basePrice: 3, sold: false };
      ps.funds = 8;
      runGen(naturalInfiniteSteps(h.m, ps, { maxActions: 10, reserve: 0, profitOnly: true }));
      assert.equal(ps.allChess().length, countBefore, 'active investShip cycle leftover must be sold back, not left clogging bench');
    }
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 6B role stances adapt to humans, peekFutureShops is exact and non-mutating, step-0 merges block skip-refreshes, and foresight toggle works', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10001, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;
    h.m.disabledBonds = [];
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_damaztic';
    p3.bandId = 'band_jesica';

    // (playbook rows 7b-7d) roles follow the strategies: Jessica 84 and Muelsyse 77 hyper, 2 + 2
    assert.equal(prtsRoleOf(h.m, p1), 'hyper');
    assert.equal(prtsRoleOf(h.m, p0), 'anchor');
    assert.equal(prtsRoleOf(h.m, p2), 'anchor');
    assert.equal(prtsRoleOf(h.m, p3), 'hyper');
    assert.equal(prtsRoleOf(h.m, p2, { stance: 'hyper' }), 'hyper');

    // Mixed lobby, two humans, one holding a hyper strategy (Jessica): one PRTS hyper (Muelsyse), one anchor.
    h.toPrep(6);
    h.m.disabledBonds = [];
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_damaztic';
    p3.bandId = 'band_jesica';
    p0.isBot = false;
    p3.isBot = false;
    p0.lp = 23;
    p3.lp = 22;
    h.m.lastResults.set(p0.playerId, { perfect: true, leaked: [] });
    h.m.lastResults.set(p3.playerId, { perfect: true, leaked: [] });
    assert.equal(prtsRoleOf(h.m, p1), 'hyper');
    assert.equal(prtsRoleOf(h.m, p2), 'anchor');

    // Lone bot beside 3 humans: it anchors while a human holds a hyper strategy (Jessica), whatever their LP.
    p2.isBot = false;
    p0.lp = 6;
    p2.lp = 8;
    p3.lp = 7;
    h.m.lastResults.set(p3.playerId, { perfect: false, leaked: [{ key: 'enemy_1', counted: true }] });
    assert.equal(prtsRoleOf(h.m, p1), 'anchor');
    p3.bandId = 'band_chiave';
    assert.equal(prtsRoleOf(h.m, p1), 'hyper', 'no human hyper strategy: the lone bot greeds');
    p3.bandId = 'band_jesica';

    // Restore bot flags and verify peekFutureShops matches ps.refresh() bit-for-bit with zero rngShop mutation.
    p0.isBot = true;
    p2.isBot = true;
    p3.isBot = true;
    const ps = p1;
    ps.shop.level = 5;
    ps.funds = 50;
    ps.shop.upgradePrice = 8;
    const rngBefore = JSON.stringify(h.m.rngShop.state());
    const peeked = peekFutureShops(h.m, ps, 3);
    assert.equal(peeked.length, 3);
    assert.equal(JSON.stringify(h.m.rngShop.state()), rngBefore, 'peekFutureShops must not mutate m.rngShop');

    const slotSignature = (s) => (s ? `${s.kind}:${s.id}` : null);
    assert.equal(ps.refresh().ok, true);
    assert.deepEqual(ps.shop.slots.map(slotSignature), peeked[0].slots.map(slotSignature));

    // Verify L5 -> L6 lookahead matches levelUp() + refresh() bit-for-bit.
    const peekL6 = peekFutureShops(h.m, ps, 1, { level: 6 });
    assert.equal(ps.levelUp().ok, true);
    assert.equal(ps.refresh().ok, true);
    assert.deepEqual(ps.shop.slots.map(slotSignature), peekL6[0].slots.map(slotSignature));

    // Verify foresightSmartLevelSix returns false cleanly at L6, step-0 merge blocks skip-refreshes,
    // and foresightSnipeSteps completes a confirmed step-2 merge when step-0 has no merge.
    assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'hyper' }), false);
    h.toPrep(9);
    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    ps.hand.fill(null);
    ps.temp.fill(null);
    ps.shop.freeRefreshes = 0;
    ps.funds = 60;
    let future = peekFutureShops(h.m, ps, 3);
    const pickT4 = (slots) => slots.find((s) => s && s.kind === 'chess' && !h.m.gd.isGolden(s.id)
      && !ps.gd.chess(s.id)?.diyFor && (h.m.gd.tierOf(s.id) || 1) >= 4);
    const hasStep1Priority = (slots) => (slots || []).some((s) => s && (
      (s.kind === 'chess' && ((ps.gd.tierOf(s.id) || 1) >= 5 || ps.gd.chess(s.id)?.diyFor))
      || (s.kind === 'item' && (h.m.gd.item(s.id)?.canGiveBond
        || h.m.gd.item(s.id)?.buffs?.[0]?.key === 'equip_round_start_upgrade_char'
        || h.m.gd.item(s.id)?.buffs?.[0]?.key === 'use_equip_upgrade_char'))
    ));
    const searchStep2 = () => {
      for (let guard = 0; guard < 24 && (
        !pickT4(future[1]?.slots || [])
        || hasStep1Priority(future[0]?.slots)
        || (future[1]?.slots || []).some((s) => s && s.kind === 'chess' && ps.gd.chess(s.id)?.diyFor)
      ); guard++) {
        ps.refresh();
        future = peekFutureShops(h.m, ps, 3);
      }
      return pickT4(future[1].slots)
        || future[1].slots.find((s) => s && s.kind === 'chess' && !h.m.gd.isGolden(s.id));
    };
    // The two copies given below leave the copy-weighted pool, so the snipe's own peek can differ from the one the
    // hit was picked from: keep a shop state whose step-2 hit survives them (the copies go back to the pool if not).
    let step2Chess = null;
    for (let attempt = 0; attempt < 12 && !step2Chess; attempt++) {
      const cand = searchStep2();
      assert.ok(cand);
      const copies = [give(h.m, ps, cand.id, 'hand'), give(h.m, ps, cand.id, 'hand')];
      if ((peekFutureShops(h.m, ps, 3)[1]?.slots || []).some((s) => s && s.id === cand.id)) {
        step2Chess = cand;
        break;
      }
      for (const q of copies) ps.sell(q.uid);
      ps.funds = 60;
      ps.refresh();
      future = peekFutureShops(h.m, ps, 3);
    }
    assert.ok(step2Chess);
    const step2Bond = (h.m.gd.chess(step2Chess.id)?.bonds || []).find((b) => h.m.gd.bond(b)?.isCore);
    if (step2Bond) {
      ps.botStrategyState = { ...(ps.botStrategyState || {}), prts: { ...(ps.botStrategyState?.prts || {}), focus: step2Bond } };
    }

    // Guard check: when an unbought step-0 merge sits on the live shelf, foresightSnipeSteps must not refresh past it.
    const savedSlot0 = ps.shop.slots[0];
    ps.shop.slots[0] = { id: step2Chess.id, kind: 'chess', basePrice: h.m.gd.chessPrice(step2Chess.id), frozen: false, sold: false };
    const guardRng = JSON.stringify(h.m.rngShop.state());
    runGen(foresightSnipeSteps(h.m, ps, { reserve: 0, role: 'hyper', maxDepth: 3, maxSnipes: 1 }));
    assert.equal(JSON.stringify(h.m.rngShop.state()), guardRng, 'foresightSnipeSteps must not refresh past a live step-0 merge');

    // Clear step-0 slot so snipe fires cleanly onto step-2.
    ps.shop.slots[0] = savedSlot0 && savedSlot0.id !== step2Chess.id ? savedSlot0 : null;
    ps.shop.slots.forEach((s, idx) => {
      if (s && s.id === step2Chess.id) ps.shop.slots[idx] = null;
    });
    const targetBase = h.m.gd.baseIdOf(step2Chess.id);
    runGen(foresightSnipeSteps(h.m, ps, { reserve: 0, role: 'hyper', maxDepth: 3, maxSnipes: 1 }));
    assert.ok(
      ps.allChess().some((q) => h.m.gd.isGolden(q.id) && h.m.gd.baseIdOf(q.id) === targetBase),
      'foresightSnipeSteps should snipe the confirmed step-2 merge',
    );

    // Verify foresight: false toggle preserves zero foresight lookahead (the prep preamble syncs the stance).
    ps.shop.freeRefreshes = 0;
    econ('prepPreamble', h.m, ps, [], { foresight: false, stance: 'anchor' });
    runGen(econ('buyLoopSteps', h.m, ps, [{}], { foresight: false, stance: 'anchor' }));
    assert.equal(ps.botStrategyState?.prts?.role, 'anchor');
    assert.equal(ps.botStrategyState?.prts?.foresight, false);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 7A detects Active Originium tiles, buys 1 co-op healer on 0-Touch waves, and avoids infection burn', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 108,
    seats: botSeats(4),
    botStrategy: 'prts',
    lobbyRules: { stage: 'act1autochess_m04' },
  });
  try {
    h.start();
    const [ps, mate] = h.m.order;
    h.toPrep(5);
    assert.equal(hasTeamMedic(h.m), true, 'multi-bot coop lobby keeps Touch drafted by default');
    for (const seat of h.m.order) {
      if (seat.bandId === 'band_amedic') seat.bandId = 'band_amiya';
    }
    assert.equal(hasTeamMedic(h.m), false);

    const infTiles = infectionTilesOf(h.m, ps);
    assert.ok(infTiles.has('10,6') && infTiles.has('11,6'), 'act1autochess_m04 must detect middle tile_infection squares');

    // Find a valid non-golden healer chess ID from pool.
    const healerId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && c.attackKind === 'heal';
    });
    const meleeId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && c.position === 'MELEE' && (c.stats?.blockCnt ?? 1) >= 2;
    });
    const dpsId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && c.position === 'RANGED' && c.attackKind !== 'heal' && c.attackKind !== 'none';
    });
    assert.ok(healerId && meleeId && dpsId);

    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    ps.hand.fill(null);
    ps.temp.fill(null);
    ps.funds = 40;
    ps.shop.slots[0] = { id: healerId, kind: 'chess', basePrice: h.m.gd.chessPrice(healerId), frozen: false, sold: false };
    assert.equal(buyNeededCoopHealer(h.m, ps, { reserve: 0 }), true, 'should buy 1 healer on 0-Touch R5 co-op wave');

    // Second buy call is a no-op once a healer is already owned.
    ps.shop.slots[1] = { id: healerId, kind: 'chess', basePrice: h.m.gd.chessPrice(healerId), frozen: false, sold: false };
    assert.equal(buyNeededCoopHealer(h.m, ps, { reserve: 0 }), false);

    // Clear and re-test Touch skip guard.
    for (const q of [...ps.hand]) {
      if (q) ps.sell(q.uid);
    }
    const prevBand = mate.bandId;
    mate.bandId = 'band_amedic';
    assert.equal(hasTeamMedic(h.m), true);
    assert.equal(buyNeededCoopHealer(h.m, ps, { reserve: 0 }), false, 'must skip buying shop healer when a teammate has Touch');
    mate.bandId = prevBand;

    // Place board with 0-rehearsal Stage 7A sustain arranger and verify Active Originium tiles stay clear when space permits.
    give(h.m, ps, meleeId, 'hand');
    give(h.m, ps, dpsId, 'hand');
    give(h.m, ps, healerId, 'hand');
    h.m.botRehearsal = 0;
    runGen(prtsNormalSustainArrangeSteps(h.m, ps, { final: true }));
    assert.ok(ps.board.size >= 2);
    for (const [k] of ps.board) {
      assert.equal(infTiles.has(k), false, `unit should avoid tile_infection square ${k} on m04`);
    }
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 7B R15 spendDown invests pre-rehearsal gold in boss gear while preserving bench elites', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 109,
    seats: botSeats(4),
    botStrategy: 'prts',
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    const ps = h.m.order[0];
    const liveBond = h.m.gd.bondIds.find((id) => h.m.gd.bond(id)?.isCore
      && !h.m.disabledBonds?.has?.(id) && !h.m.gd.modeInactiveBonds?.has?.(id)) || 'yanShip';
    for (const mate of h.m.order) {
      mate.bondCountBonus[liveBond] = (mate.bondCountBonus[liveBond] || 0) + 6;
      mate.layers[liveBond] = 500;
      mate.lp = 25;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);

    const dealer = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) >= 4 && c.attackKind !== 'none' && c.attackKind !== 'heal';
    });
    const benchEliteBase = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) <= 2 && h.m.gd.goldenIdOf(id);
    });
    const faItemId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      const mods = faItemMods(rec);
      return rec && !rec.canGiveBond && !rec.giveBondId && (rec.tier || 1) >= 3 && rec.itemType === 'EQUIP'
        && !!mods && (mods.atk > 0 || mods.aspd > 0);
    });
    assert.ok(dealer && benchEliteBase && faItemId);

    if (ps.deployCount >= ps.deployCap) {
      const firstBoard = [...ps.board.values()].find((p) => p?.kind === 'chess');
      if (firstBoard) ps.sell(firstBoard.uid);
    }
    const tile = legalTileFor(h.m, ps, dealer);
    assert.ok(tile);
    const boardCarrier = give(h.m, ps, dealer, 'board', tile);
    for (let i = 0; i < ps.hand.length; i++) {
      if (ps.hand[i]) ps.sell(ps.hand[i].uid);
    }
    const benchElite = give(h.m, ps, h.m.gd.goldenIdOf(benchEliteBase), 'hand');
    assert.ok(boardCarrier && benchElite);

    const totalBoardItems = () => [...ps.board.values()].reduce((s, p) => s + (p?.items || []).length, 0);
    const itemsBefore = totalBoardItems();
    ps.funds = 25;
    ps.shop.freeRefreshes = 0;
    ps.shop.slots.fill(null);
    ps.shop.slots[0] = { id: faItemId, kind: 'item', basePrice: h.m.gd.item(faItemId).price || 2, sold: false };

    econ('spendDown', h.m, ps);

    assert.ok(ps.find(benchElite.uid), 'R15 spendDown (sellBench: false) must preserve bench elites for rehearsal');
    // the bought gear goes on a deployed piece: one more item on the board, or the same count when it replaced an item
    // on a full carrier (a third item replaces one, META.md §6.2 Equipment)
    const faBase = h.m.gd.item(faItemId)?.baseId;
    const gearOnBoard = [...ps.board.values()].some((p) => (p?.items || []).some((it) => it.id === faItemId
      || (faBase && h.m.gd.item(it.id)?.baseId === faBase)));
    assert.ok(totalBoardItems() > itemsBefore || gearOnBoard, 'R15 spendDown must equip boss gear before rehearsal');
    assert.ok(ps.funds < 25, 'R15 spendDown should roll/invest expiring R15 gold pre-rehearsal');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('prts Stage 7C classifies team sustain vs solo self-heal, unlocks full-hand R15 spendDown slot, and spreads columns', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 112,
    seats: botSeats(4),
    botStrategy: 'prts',
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    const ps = h.m.order[0];
    const allIds = [...h.m.pool.entries.keys()];
    const findSub = (sub) => allIds.find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && c.subProfessionId === sub;
    });
    const incantId = findSub('incantationmedic');
    const guardId = findSub('guardian');
    const mushaId = findSub('musha');
    assert.ok(incantId && guardId && mushaId);
    assert.equal(isTeamSustainRec(h.m.gd.chess(incantId)), true, 'Incantation Medics count as team sustain');
    assert.equal(isTeamSustainRec(h.m.gd.chess(guardId)), true, 'Guardians count as team sustain');
    assert.equal(isTeamSustainRec(h.m.gd.chess(mushaId)), false, 'Musha only self-heals and must not count as team sustain');
    assert.equal(isSelfSustainRec(h.m.gd.chess(mushaId)), true);

    // R15 spendDown with FULL hand (all slots taken: elites + BOARD_AND_DECK + 1 expendable T2 single)
    const liveBond = h.m.gd.bondIds.find((id) => h.m.gd.bond(id)?.isCore
      && !h.m.disabledBonds?.has?.(id) && !h.m.gd.modeInactiveBonds?.has?.(id)) || 'yanShip';
    for (const mate of h.m.order) {
      mate.bondCountBonus[liveBond] = (mate.bondCountBonus[liveBond] || 0) + 6;
      mate.layers[liveBond] = 500;
      mate.lp = 25;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);

    const dealer = allIds.find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) >= 4 && c.attackKind !== 'none' && c.attackKind !== 'heal';
    });
    const eliteBase = allIds.find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) === 4 && h.m.gd.goldenIdOf(id);
    });
    const expSingle = allIds.find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) <= 2
        && !(c.bonds || []).some((b) => h.m.gd.bond(b)?.countMode === 'BOARD_AND_DECK');
    });
    const faItemId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      const mods = faItemMods(rec);
      return rec && !rec.canGiveBond && !rec.giveBondId && (rec.tier || 1) >= 3 && rec.itemType === 'EQUIP'
        && !!mods && (mods.atk > 0 || mods.aspd > 0);
    });
    assert.ok(dealer && eliteBase && expSingle && faItemId);

    if (ps.deployCount >= ps.deployCap) {
      const rm = [...ps.board.values()].find((p) => p?.kind === 'chess');
      if (rm) ps.sell(rm.uid);
    }
    give(h.m, ps, dealer, 'board', legalTileFor(h.m, ps, dealer));
    for (let i = 0; i < ps.hand.length; i++) {
      if (ps.hand[i]) ps.sell(ps.hand[i].uid);
    }
    const keptElites = [];
    while (ps.hand.filter((x) => x == null).length > 1) {
      const el = give(h.m, ps, h.m.gd.goldenIdOf(eliteBase), 'hand');
      if (el) keptElites.push(el);
    }
    const fodder = give(h.m, ps, expSingle, 'hand');
    assert.equal(ps.hand.some((x) => x == null), false, 'hand must be completely full before spendDown');

    const totalBefore = [...ps.board.values()].reduce((s, p) => s + (p?.items || []).length, 0);
    ps.funds = 20;
    ps.shop.freeRefreshes = 0;
    ps.shop.slots.fill(null);
    ps.shop.slots[0] = { id: faItemId, kind: 'item', basePrice: h.m.gd.item(faItemId).price || 2, sold: false };

    econ('spendDown', h.m, ps);

    assert.equal(ps.find(fodder.uid), null, 'expendable low-tier single should be sold to unlock 1 R15 buy slot');
    for (const el of keptElites) {
      assert.ok(ps.find(el.uid), 'R15 spendDown must preserve all golden elites');
    }
    const ownedAfter = [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]
      .reduce((s, p) => s + (p?.kind === 'chess' ? (p.items || []).length : p?.kind === 'item' ? 1 : 0), 0);
    assert.ok([...ps.board.values()].some((p) => (p?.items || []).some((it) => it.id === faItemId))
      || ownedAfter > totalBefore, 'R15 spendDown must buy and equip faItemId after unlocking a hand slot');

    // Column-spread layout option succeeds cleanly with all placed units.
    const boardPieces = [...ps.board.values()].filter((p) => p?.kind === 'chess');
    const spreadPlan = runGen(prtsPlanLayoutSteps(h.m, ps, boardPieces, {
      ...LAYOUT_PARAMS,
      sameColPenalty: 1.8 * 0.005 * 150,
    }));
    assert.equal(spreadPlan.size, boardPieces.length);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 8/9B foresightSmartLevelSix jackpot-only L6 gate, watchman sustain, levelUp L5 gate, spare gear, and 0-Touch sustain lock', () => {
  const h = makeMatch({
    modeId: 'ABYSS',
    seed: 9207,
    seats: botSeats(4),
    botStrategy: 'prts',
    botRehearsal: 0,
    script: () => ({}),
  });
  try {
    h.start();
    const ps = h.m.order[0];
    const focusId = h.m.gd.bondIds.find((b) => b !== 'yanShip' && h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b));
    const emblemId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      return rec && !rec.canGiveBond && rec.giveBondId === focusId && rec.itemType === 'EQUIP';
    });
    const combatGearId = Object.keys(DATA.items).find((id) => {
      const rec = h.m.gd.item(id);
      const mods = faItemMods(rec);
      return rec && !rec.canGiveBond && !rec.giveBondId && (rec.tier || 1) >= 3 && rec.itemType === 'EQUIP'
        && !!mods && (mods.atk > 0 || mods.aspd > 0);
    });
    const dealer = [...h.m.pool.entries.keys()].find((id) => {
      const rec = h.m.gd.chess(id);
      return rec && !h.m.gd.isGolden(id) && rec.subProfessionId !== 'physician' && rec.attackKind !== 'none'
        && !rec.diyFor;
    });
    const sustainT2 = [...h.m.pool.entries.keys()].find((id) => {
      const rec = h.m.gd.chess(id);
      return rec && !h.m.gd.isGolden(id) && (h.m.gd.tierOf(id) || 1) <= 2 && isTeamSustainRec(rec) && !rec.diyFor;
    });
    assert.ok(focusId && emblemId && combatGearId && dealer && sustainT2);

    // 1) buyPriorityMorphOrProjection: spareOnly:false skips speculative focus emblem; spareOnly:true buys with 2+ free slots.
    h.toPrep(6);
    for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') ps.destroy(q.uid);
      else if (q.kind === 'chess') ps.sell(q.uid);
    }
    // the items the sold carriers returned to the temp row (since the split PRTS equips every item itself)
    const held = () => [...ps.hand, ...ps.tempPieces()].filter((q) => q?.kind === 'item');
    for (const q of held()) ps.destroy(q.uid);
    assert.deepEqual(held(), [], 'precondition: no item held');
    ps.botStrategyState = { ...(ps.botStrategyState || {}), prts: { ...(ps.botStrategyState?.prts || {}), focus: focusId } };
    const distinctIds = [...h.m.pool.entries.keys()].filter((id) => !h.m.gd.isGolden(id) && (h.m.pool.left(id) || 0) >= 1);
    for (let i = 0; i < ps.hand.length - 1; i++) {
      give(h.m, ps, distinctIds[i], 'hand');
    }
    ps.shop.slots.fill(null);
    ps.shop.slots[0] = { id: emblemId, kind: 'item', basePrice: 3, sold: false };
    ps.funds = 60;
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: false }), false, 'pre-ctx.next skips speculative emblem without morph');
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: true }), false, 'must keep 2+ free hand slots before buying midgame emblem');
    ps.sell(ps.hand[0].uid);
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: false }), false, 'pre-ctx.next still skips speculative emblem');
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: true }), true, 'buys focus Bond Emblem with spareOnly and 2+ free slots');

    // 2) T3+ combat gear is also spareOnly-gated at R10+ and respects reserve + 4 buffer.
    h.toPrep(10);
    for (let i = 0; i < ps.hand.length; i++) {
      if (ps.hand[i]) ps.sell(ps.hand[i].uid);
    }
    if (ps.deployCount >= ps.deployCap) {
      const rm = [...ps.board.values()].find((p) => p?.kind === 'chess');
      if (rm) ps.sell(rm.uid);
    }
    give(h.m, ps, dealer, 'board', legalTileFor(h.m, ps, dealer));
    const gearPrice = h.m.gd.item(combatGearId).price || 3;
    ps.shop.slots.fill(null);
    ps.shop.slots[0] = { id: combatGearId, kind: 'item', basePrice: gearPrice, sold: false };
    ps.funds = gearPrice + 16;
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: false }), false, 'pre-ctx.next never siphons T3+ combat gear gold');
    ps.funds = gearPrice + 3;
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: true }), false, 'must respect reserve + 4 buffer on spare T3+ gear');
    ps.funds = gearPrice + 16;
    assert.equal(buyPriorityMorphOrProjection(h.m, ps, { spareOnly: true }), true, 'buys spare T3+ combat gear post-ctx.next');

    // 3) 0-Touch sustain lock preserves a T1/T2 team-sustain hand single at R10 when !hasTeamMedic, then sells once Touch joins.
    for (const mate of h.m.order) {
      if (mate.bandId === 'band_amedic') mate.bandId = 'band_justin';
    }
    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    const sustPiece = give(h.m, ps, sustainT2, 'hand');
    assert.ok(sustPiece);
    ps._botSelf = null;
    econ('sellJunk', h.m, ps);
    assert.ok(ps.find(sustPiece.uid), '0-Touch: the native bench sale keeps the best T1/T2 team-sustain hand single');
    h.m.order[1].bandId = 'band_amedic';
    ps._botSelf = null;
    ps._advisorBought = null;
    econ('sellJunk', h.m, ps);
    assert.equal(ps.find(sustPiece.uid), null, '1-Touch allows selling unprotected T1/T2 hand single cleanly');

    // 4) Watchman sustain classification + the levelUp owner levels natively at every level (econ's `next` throws if
    // it hands the point on) and takes no blind L6.
    assert.equal(isTeamSustainRec({ subProfessionId: 'watchman' }), true, 'watchman (Kaltsit Alter) counts as team sustain');
    ps.shop.level = 4;
    econ('levelUp', h.m, ps);
    assert.ok(ps.shop.level >= 4, 'the native level-up below level 5');
    ps.shop.level = 5;
    ps.shop.upgradePrice = 10;
    ps.funds = 12;
    econ('levelUp', h.m, ps);
    assert.equal(ps.shop.level, 5, 'no blind L6 at R10 on 12 funds');

    // 5) foresightSmartLevelSix skips non-jackpot L6 upgrades when funds <= upgradePrice + refreshCost + 3.
    h.toPrep(12);
    ps.shop.level = 5;
    ps.shop.freeRefreshes = 0;
    ps.shop.upgradePrice = 10;
    ps.funds = 14;
    ps.lp = 14;
    assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'hyper' }), false, 'non-jackpot R12 L6 skips without affordable step-1 hit');
    assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'anchor' }), false, 'anchor waits for confirmed foresight jackpot');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 9C protectPrtsBenchDiy spares R9-R13 T6 DIY without forcing deploy weight, foresight L6 blocks off-faction DIY greed, and R14 DIY boss-swap deploys on final:false', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 9301,
    seats: botSeats(4),
    botStrategy: 'prts',
    botRehearsal: 1,
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    const ps = h.m.order[0];
    // Seat 0 in PRTS_DIY_T6 carries chess_char_6_diy1_a (oxi, emptyShip) and chess_char_6_diy2_a (chen3, yanShip).
    h.toPrep(10);
    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    ps.hand.fill(null);
    ps.temp.fill(null);

    const benchDiy = give(h.m, ps, 'chess_char_6_diy1_a', 'hand');
    assert.ok(benchDiy);
    ps._botSelf = null;
    ps._advisorBought = null;
    assert.equal(protectPrtsBenchDiy(h.m, ps), 1, 'protectPrtsBenchDiy marks owned T6 DIY during R9-R13');
    assert.equal(planProtected(h.m, ps, benchDiy), true, 'planProtected protects marked T6 DIY from sellJunk/shed');
    assert.equal(planUnitWeight(h.m, ps, benchDiy.id), 0, 'T6 DIY must NOT receive plan.keep +18 deploy bias');
    sellJunk(h.m, ps);
    assert.ok(ps.find(benchDiy.uid), 'legacy sellJunk must keep _advisorBought-protected T6 DIY on bench');

    // Foresight L6: off-faction emptyShip T6 DIY alone on R11 must NOT trigger L6; merge or R13 +4g surplus DOES trigger.
    h.toPrep(11);
    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    ps.hand.fill(null);
    ps.temp.fill(null);
    ps.shop.level = 5;
    ps.shop.upgradePrice = 10;
    ps.shop.freeRefreshes = 0;
    ps.lp = 25;
    const isOffDiyT6 = (s) => s && s.kind === 'chess' && s.id === 'chess_char_6_diy1_a';
    const isPriority = (s) => {
      if (!s) return true;
      if (s.kind === 'item') {
        const it = h.m.gd.item(s.id);
        return !!(it?.canGiveBond || it?.buffs?.[0]?.key === 'equip_round_start_upgrade_char'
          || it?.buffs?.[0]?.key === 'use_equip_upgrade_char');
      }
      if (s.kind === 'chess') {
        const c = ps.gd.chess(s.id);
        return (c?.tier || 1) >= 6 && (!!c?.diyFor || (c?.bonds || []).some((b) => b === ps.botStrategyState?.prts?.focus));
      }
      return false;
    };
    let futureL6 = peekFutureShops(h.m, ps, 2, { level: 6 });
    for (let guard = 0; guard < 120; guard++) {
      const s0 = futureL6[0]?.slots || [];
      if (s0.some(isOffDiyT6) && !s0.some((s) => !isOffDiyT6(s) && isPriority(s))) break;
      ps.shop.freeRefreshes = 1;
      ps.refresh();
      futureL6 = peekFutureShops(h.m, ps, 2, { level: 6 });
    }
    if (futureL6[0]?.slots?.some(isOffDiyT6) && !futureL6[0].slots.some((s) => !isOffDiyT6(s) && isPriority(s))) {
      ps.shop.freeRefreshes = 1;
      ps.funds = 17; // 10g upgrade + 5g DIY copy, wrong round (R11) and < +4g surplus
      // the pre-curve hyper seat: with Investor live, Stage 14J caps the hyper seat at L5 through R12 whatever the shop
      const savedBans = h.m.disabledBonds;
      h.m.disabledBonds = [...(savedBans || []), 'investShip'];
      assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'hyper' }), false,
        'R11 un-merged 1-copy off-faction T6 DIY must not trigger 10g L5->L6 upgrade');
      const d1 = give(h.m, ps, 'chess_char_6_diy1_a', 'hand');
      const d2 = give(h.m, ps, 'chess_char_6_diy1_a', 'hand');
      assert.ok(d1 && d2 && ps.completesChessMerge('chess_char_6_diy1_a'));
      assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'hyper' }), true,
        'confirmed 3rd-copy T6 DIY merge triggers foresightSmartLevelSix');
      h.m.disabledBonds = savedBans;
      ps.sell(d1.uid);
      ps.sell(d2.uid);
      h.toPrep(13);
      for (const q of [...ps.board.values(), ...ps.hand]) {
        if (q?.kind === 'chess') ps.sell(q.uid);
      }
      ps.hand.fill(null);
      ps.temp.fill(null);
      ps.shop.level = 5;
      ps.shop.upgradePrice = 9;
      ps.shop.freeRefreshes = 0;
      ps.lp = 25;
      let r13L6 = peekFutureShops(h.m, ps, 2, { level: 6 });
      for (let guard = 0; guard < 120; guard++) {
        const s0 = r13L6[0]?.slots || [];
        if (s0.some(isOffDiyT6) && !s0.some((s) => !isOffDiyT6(s) && isPriority(s))) break;
        ps.shop.freeRefreshes = 1;
        ps.refresh();
        r13L6 = peekFutureShops(h.m, ps, 2, { level: 6 });
      }
      if (r13L6[0]?.slots?.some(isOffDiyT6) && !r13L6[0].slots.some((s) => !isOffDiyT6(s) && isPriority(s))) {
        ps.shop.freeRefreshes = 1;
        ps.funds = 9 + 5 + 4; // R13 surplus +4g buffer above upgrade + price
        assert.equal(foresightSmartLevelSix(h.m, ps, { reserve: 0, role: 'hyper' }), true,
          'R13 surplus buffer allows L5->L6 for off-faction T6 DIY');
      }
    }

    // (PRTS split) R14 Final Assault (1-Touch) and R15 Hidden Core both take PRTS's boss path
    // (prtsHiddenCoreArrangeSteps): no legacy boss placement any more.
    for (const mate of h.m.order) mate.lp = 25;
    h.toPrep(h.m.gd.bossRound);
    const activeFocus = h.m.gd.bondIds.find((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b)) || 'yanShip';
    for (const q of [...ps.board.values(), ...ps.hand]) {
      if (q?.kind === 'chess') ps.sell(q.uid);
    }
    ps.hand.fill(null);
    ps.temp.fill(null);
    const fillerPool = [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && (c.tier || 1) === 1 && !c.diyFor;
    });
    const r14Diy = give(h.m, ps, 'chess_char_6_diy1_a', 'hand');
    assert.ok(r14Diy && fillerPool.length >= ps.deployCap);
    for (let i = 0; i < ps.deployCap; i++) {
      const id = fillerPool[i];
      const tile = legalTileFor(h.m, ps, id);
      if (tile) give(h.m, ps, id, 'board', tile);
    }
    ps.botStrategyState = { ...(ps.botStrategyState || {}), prts: { ...(ps.botStrategyState?.prts || {}), focus: activeFocus } };
    let legacyFallbackCalls = 0;
    const countNext = () => ({
      [Symbol.iterator]() {
        return this;
      },
      next() {
        legacyFallbackCalls++;
        return { done: true, value: undefined };
      },
    });
    /** The final arrangement, traced: the path the owner took. */
    const arrangePath = () => {
      const trace = [];
      h.m._prtsTrace = trace;
      try {
        runGen(PRTS_PLACEMENT.at.arrangeSteps({
          match: h.m,
          player: ps,
          args: [{ final: true }],
          next: countNext,
        }));
      } finally {
        h.m._prtsTrace = null;
      }
      return trace.find((e) => e.k === 'arrange' && e.s === ps.seat)?.path;
    };
    assert.equal(arrangePath(), 'boss', 'R14 1-Touch takes PRTS\'s boss path');
    assert.equal(legacyFallbackCalls, 0, 'and never falls through');

    // R15 Hidden Core: routes into prtsHiddenCoreArrangeSteps without calling ctx.next().
    for (const mate of h.m.order) {
      mate.bondCountBonus[activeFocus] = (mate.bondCountBonus[activeFocus] || 0) + 6;
      mate.layers[activeFocus] = 500;
      mate.lp = 25;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);
    assert.equal(arrangePath(), 'boss', 'R15 Hidden Core must route through prtsHiddenCoreArrangeSteps');
    assert.equal(legacyFallbackCalls, 0);

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 10A/10B designated hyper engine bridge builder + zero-bias protection, 0g T1 infinite arbitrage, and unified dynamic sustain upgrades/pairs', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10001,
    seats: botSeats(4),
    botStrategy: 'prts',
    lobbyRules: { stage: 'act1autochess_m04' },
  });
  try {
    h.start();
    const [p0, p1, p2] = h.m.order;
    h.toPrep(8);
    p0.bandId = 'band_amedic';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_justin';
    h.m.order[3].bandId = 'band_sciurus';
    for (const mate of h.m.order) {
      mate.lp = 25;
      mate.shop.level = 5;
    }

    // 1) Engine builder drafts missing investShip bridge ONLY on designated hyper seat (p1) at L5+ R8+ with healthy LP
    //    and >= 3 free hand slots, and protectPrtsEnginePieces protects via _advisorBought.uids without deploy bias.
    h.m.disabledBonds?.delete?.('investShip');
    h.m.disabledBonds?.delete?.('visiShip');
    h.m.disabledBonds?.delete?.('miraShip');
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.funds = 25;
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_2_19_a', kind: 'chess', basePrice: 2, frozen: false, sold: false };

    assert.equal(buyEngineBridgeUnit(h.m, p2, { reserve: 0, role: 'anchor' }), false,
      'anchor seats must not hoard engine bridge units');
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), true,
      'designated hyper seat drafts missing investShip bridge unit');
    const bridgePiece = p1.allChess().find((q) => h.m.gd.baseIdOf(q.id) === 'chess_char_2_19_a');
    assert.ok(bridgePiece);
    p1._botSelf = null;
    p1._advisorBought = null;
    assert.equal(protectPrtsEnginePieces(h.m, p1, { role: 'hyper' }), 1);
    assert.equal(planProtected(h.m, p1, bridgePiece), true, 'engine bridge must be planProtected');
    assert.equal(planUnitWeight(h.m, p1, bridgePiece.id), 0, 'engine bridge must not receive plan.keep +18 deploy bias');
    econ('sellJunk', h.m, p1);
    assert.ok(p1.find(bridgePiece.uid), 'the native bench sale must spare the protected T2 engine bridge');

    // 2) visiShip >= 150 makes T1 shop units 0g -> scoreCycleShopSlot >= 960 and naturalInfiniteSteps turns them into net gold.
    h.toPrep(9);
    p1.shop.level = 5;
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    give(h.m, p1, 'chess_char_2_02_a', 'hand');
    give(h.m, p1, 'chess_char_3_03_a', 'hand');
    p1.recompute();
    p1.addLayers('visiShip', 160);
    p1.recompute();
    if (p1.bonds.visiShip?.active) {
      assert.equal(shouldRunNaturalInfinite(h.m, p1), true, 'visiShip >= 150 triggers infinite loop');
      p1.shop.freeRefreshes = 0;
      p1.shop.slots.fill(null);
      p1.shop.slots[0] = { id: 'chess_char_1_16_a', kind: 'chess', basePrice: 1, frozen: false, sold: false };
      assert.ok(p1.priceOf(p1.shop.slots[0]) === 0, 'visiShip >= 150 discounts T1 shop slots to 0g');
      // rows 6h2, 6h3 (committed in "PRTS: probe buys in rehearsal, read waves per lane, value traits"): a cycle scores
      // 640 + 60 per fund of what the trait reader says it pays, once that is above its price; a 0g copy pays its sale
      const tv0 = traitBuyValues(h.m, p1, { gd: h.m.gd, owned: ownedBandSummary(h.m, p1) }, 'chess_char_1_16_a', 0);
      assert.ok(tv0.buySell > 0, 'precondition: a 0g copy pays more than its price');
      assert.equal(scoreCycleShopSlot(h.m, p1, h.m.gd, p1.shop.slots[0], 1, 0, true), 640 + Math.min(610, tv0.buySell * 60),
        '0g T1 arbitrage scores what it pays, even in profitOnly mode (its sale comes back with profit)');
      const fundsBefore = p1.funds;
      // Tin Man (chess_char_1_16_a) is an Investor member: while Investor is inactive the hyper seat keeps its
      // first copy, so the seat already owns one and the cycled 0g copy is a spare duplicate
      const keptTinMan = give(h.m, p1, 'chess_char_1_16_a', 'hand');
      p1.funds = 4;
      runGen(naturalInfiniteSteps(h.m, p1, {
        maxActions: 6,
        reserve: 0,
        profitOnly: true,
        checkPaidRoll: () => false,
      }));
      assert.ok(p1.funds > 4, `0g T1 buy+sell must net +1g profit (was 4, now ${p1.funds})`);
      assert.ok(p1.find(keptTinMan.uid), 'the kept Investor member is not cycled away');
      p1.funds = fundsBefore;
    }

    // 3) Stage 10B sustainNeedOf is 0 with Touch (1-Touch), and 2 on m04 R5+ without Touch; upgrades T1 -> T4 AoE medic and buys pairs.
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 0, 'sustainNeedOf must stay 0 when Touch is active on lobby');
    for (const mate of h.m.order) {
      if (mate.bandId === 'band_amedic') mate.bandId = 'band_amiya';
    }
    const needR8 = sustainNeedOf(h.m, p0);
    assert.equal(needR8.isInfection, true);
    assert.equal(needR8.wantCount, 2, 'm04 R8 L5 without Touch requests 2 distinct sustain units');

    for (const q of [...p0.board.values(), ...p0.hand]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
    }
    p0.hand.fill(null);
    p0.temp.fill(null);
    p0.funds = 30;
    const t1Gummy = give(h.m, p0, 'chess_char_1_10_a', 'hand');
    const t2Papyrus = give(h.m, p0, 'chess_char_2_06_a', 'hand');
    assert.ok(t1Gummy && t2Papyrus);
    // Strict tier upgrade: T4 Ptilopsis replaces weak T1 Gummy benchmark even when 2 distinct sustain units are already owned.
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: 'chess_char_4_21_a', kind: 'chess', basePrice: 4, frozen: false, sold: false };
    assert.equal(buyNeededCoopHealer(h.m, p0, { reserve: 0 }), true,
      'must upgrade held T1 sustain into T4 AoE Medic when affordable');
    assert.ok(p0.allChess().some((q) => h.m.gd.baseIdOf(q.id) === 'chess_char_4_21_a'));

    // Pair/merge protection on zero-touch R8 keeps both distinct sustain slots + pair copies safe from the native bench
    // sale (the preamble protects the sustain pieces, as at every prep start).
    const t1Copy2 = give(h.m, p0, 'chess_char_1_10_a', 'hand');
    p0._botSelf = null;
    p0._advisorBought = null;
    econ('prepPreamble', h.m, p0);
    econ('sellJunk', h.m, p0);
    assert.ok(p0.find(t2Papyrus.uid) && p0.allChess().some((q) => h.m.gd.baseIdOf(q.id) === 'chess_char_4_21_a'));
    if (t1Copy2) {
      // Top-2 distinct sustain bases here are Ptilopsis (T4) and Papyrus (T2); T1 Gummy pair at R8 is below top-2 distinct quality.
      assert.ok(p0.find(t2Papyrus.uid), '2nd distinct sustain operator must remain protected');
    }

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 11 pre-stages Focus Bond Emblem & Damazti Isomorph onto off-faction T6 DIY carries (with replaceUid) and keeps DIY boss swaps bond-safe', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10002,
    seats: botSeats(4),
    botStrategy: 'prts',
    botRehearsal: 1,
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden' ? { bossDps: 1e9 } : {}),
  });
  try {
    h.start();
    const [p0, p1] = h.m.order;
    const focusBond = h.m.gd.bondIds.find((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b)) || 'victoriaShip';
    const morphId = Object.keys(DATA.items).find((id) => h.m.gd.item(id)?.canGiveBond);
    const emblemId = Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      return r && !r.canGiveBond && r.giveBondId === focusBond && r.itemType === 'EQUIP';
    });
    const fillerGearId = Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      const mods = faItemMods(r);
      return r && !r.canGiveBond && !r.giveBondId && r.itemType === 'EQUIP' && !!mods;
    });
    const nonDiyFiller = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && !(c.bonds || []).includes(focusBond);
    });
    assert.ok(morphId && emblemId && fillerGearId && nonDiyFiller);

    // 1) Order A (Emblem first -> Damazti later) on benched off-faction T6 DIY carry (oxi -> emptyShip).
    h.toPrep(9);
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { ...(p0.botStrategyState?.prts || {}), focus: focusBond } };
    give(h.m, p0, nonDiyFiller, 'board', legalTileFor(h.m, p0, nonDiyFiller));
    const benchOxi = give(h.m, p0, 'chess_char_6_diy1_a', 'hand');
    assert.ok(benchOxi);
    assert.equal(pieceBonds(h.m.gd, benchOxi, h.m.rules).includes(focusBond), false);

    giveItem(h.m, p0, emblemId, 'hand');
    equipPrtsItems(h.m, p0);
    assert.ok((benchOxi.items || []).some((it) => it.id === emblemId),
      'equipPrtsItems must pre-stage Focus Bond Emblem onto benched off-faction T6 DIY before legacy steals it');

    giveItem(h.m, p0, morphId, 'hand');
    equipPrtsItems(h.m, p0);
    assert.equal(pieceBonds(h.m.gd, benchOxi, h.m.rules).includes(focusBond), true,
      'Damazti Isomorph completes Focus core alliance on benched T6 DIY carry');

    // 2) Order B (Damazti first + filler gear in slot 2 -> Focus Emblem later replaces weak gear on p1).
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p1.destroy(q.uid);
      else if (q.kind === 'chess') p1.sell(q.uid);
    }
    p1.botStrategyState = { ...(p1.botStrategyState || {}), prts: { ...(p1.botStrategyState?.prts || {}), focus: focusBond } };
    const boardOblv = give(h.m, p1, 'chess_char_6_diy1_a', 'board', legalTileFor(h.m, p1, 'chess_char_6_diy1_a'));
    assert.ok(boardOblv);
    giveItem(h.m, p1, morphId, 'hand');
    equipPrtsItems(h.m, p1);
    assert.ok((boardOblv.items || []).some((it) => it.id === morphId),
      'equipPrtsItems must pre-stage lone Damazti Isomorph onto R9 off-faction T6 DIY');

    const fillerItem = giveItem(h.m, p1, fillerGearId, 'hand');
    if (fillerItem && (boardOblv.items || []).length < h.m.gd.equipPerChess) {
      p1.equip(fillerItem.uid, boardOblv.uid);
    }
    giveItem(h.m, p1, emblemId, 'hand');
    equipPrtsItems(h.m, p1);
    assert.equal(pieceBonds(h.m.gd, boardOblv, h.m.rules).includes(focusBond), true,
      'Focus Bond Emblem must replace weak non-bond slot on Damazti-bearing DIY carry');

    // 3) Bond-safe boss swap check on R15 Hidden Core: un-bridged DIY must NOT drop an active core bond tier,
    //    whereas a Damazti-bridged DIY joins the board cleanly while preserving the core bond.
    const liveCores = h.m.gd.bondIds.filter((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b));
    const coreSum = (player) => liveCores.reduce((s, b) => s + (player.bonds[b]?.tier || 0), 0);
    const thFirst = h.m.gd.bond(focusBond)?.thresholds?.[0] || 3;
    const membersFor = (bondId, excludeSet) => [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && !excludeSet.has(h.m.gd.baseIdOf(id))
        && (c.bonds || []).includes(bondId) && (c.tier || 1) <= 3;
    });

    for (const mate of h.m.order) {
      mate.bondCountBonus[focusBond] = (mate.bondCountBonus[focusBond] || 0) + 6;
      mate.layers[focusBond] = 500;
      mate.lp = 25;
      mate.recompute();
    }
    h.toPrep(h.m.gd.hiddenRound);
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }
    p0.bondCountBonus[focusBond] = 0;
    p0.layers[focusBond] = 500;
    const usedBases = new Set();
    let placed = 0;
    const packExact = (bondId, need) => {
      const avail = membersFor(bondId, usedBases);
      if (avail.length < need || placed + need > p0.deployCap) return false;
      for (const id of avail.slice(0, need)) {
        usedBases.add(h.m.gd.baseIdOf(id));
        give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
        placed++;
      }
      return true;
    };
    const packedFocus = packExact(focusBond, thFirst);
    for (const b of liveCores) {
      if (placed >= p0.deployCap) break;
      if (b === focusBond) continue;
      const need = h.m.gd.bond(b)?.thresholds?.[0] || 3;
      if (p0.deployCap - placed === 2 && need !== 2) continue;
      packExact(b, need);
    }
    const unbridgedDiy = give(h.m, p0, 'chess_char_6_diy1_a', 'hand');
    p0.recompute();
    if (packedFocus && placed === p0.deployCap && unbridgedDiy) {
      const tiersBefore = coreSum(p0);
      runGen(prtsHiddenCoreArrangeSteps(h.m, p0, { final: true }));
      assert.ok(coreSum(p0) >= tiersBefore && p0.bonds[focusBond]?.active,
        'R15 boss swap must NOT break an active core bond tier for an un-bridged DIY');

      giveItem(h.m, p0, emblemId, 'hand');
      giveItem(h.m, p0, morphId, 'hand');
      equipPrtsItems(h.m, p0);
      assert.equal(pieceBonds(h.m.gd, unbridgedDiy, h.m.rules).includes(focusBond), true);
      runGen(prtsHiddenCoreArrangeSteps(h.m, p0, { final: true }));
      assert.equal(p0.bonds[focusBond]?.active, true,
        'Damazti-bridged DIY swaps onto board while keeping active core bond intact');
    }

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 12 gates engine bridge hoarding to healthy L5+ R8+ hyper seats and caps secondary zero-Touch sustain bloat', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10007,
    seats: botSeats(4),
    botStrategy: 'prts',
    lobbyRules: { stage: 'act1autochess_m04' },
  });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;
    p0.bandId = 'band_amedic';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_justin';
    p3.bandId = 'band_sciurus';
    h.m.disabledBonds?.delete?.('investShip');
    h.m.disabledBonds?.delete?.('visiShip');
    h.m.disabledBonds?.delete?.('miraShip');

    h.toPrep(5);
    p0.bandId = 'band_amiya';
    p0.shop.level = 3;
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1, 'm04 R5 L3 requests only 1 sustain slot');
    p0.bandId = 'band_amedic';

    // 1) Engine bridge gate: blocked on anchor/support, allowed early (R4+ L2 / R5+ L3) on healthy hyper,
    //    rejected below L3 on R5+, rejected at lp=17 (forBuy), and rejected when lobby bleeds or < 3 alive.
    h.m.disabledBonds = [];
    h.toPrep(7);
    for (const mate of h.m.order) {
      mate.lp = 25;
      mate.shop.level = 5;
    }
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'anchor', forBuy: true }), false,
      'anchor seats must never hold or buy engine bridges');
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), true,
      'healthy infinite-viable hyper seat may collect engine bridges by R7');

    h.toPrep(8);
    h.m.disabledBonds = [];
    for (const mate of h.m.order) mate.lp = 25;
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.funds = 25;
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_2_19_a', kind: 'chess', basePrice: 2, frozen: false, sold: false };
    p1.shop.level = 2;
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), false,
      'must block R5+ engine bridge hoarding while shop level < 3');
    assert.equal(protectPrtsEnginePieces(h.m, p1, { role: 'hyper' }), 0);

    p1.shop.level = 5;
    p1.lp = 17;
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), false,
      'fragile hyper seat (lp=17) must not buy engine bridges');
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), false);

    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: false }), true,
      'protect holds existing bridges down to lp=14 while buy requires lp >= 18');

    p1.lp = 25;
    p0.lp = 5;
    p2.lp = 5;
    p3.lp = 10; // avg team LP = 11.25 < 16
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), false,
      'must block engine hoarding when average team LP is bleeding');

    p0.lp = 0;
    p0.alive = false;
    p2.lp = 0;
    p2.alive = false; // only 2 alive
    p3.lp = 25;
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), false,
      'must block engine hoarding when fewer than 3 seats are alive');

    p0.alive = true;
    p2.alive = true;
    for (const mate of h.m.order) mate.lp = 25;
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), true);

    p0.bandId = 'band_amiya';
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), true,
      'healthy 0-Touch hyper seat drafts missing investShip bridge');

    // 2) Zero-Touch sustainNeedOf gates 2nd healer to R8+ L5+ (even on m04) and protectZeroTouchSustain caps #2 base pairs.
    p0.shop.level = 4;
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1, 'm04 R8 L4 keeps wantCount=1 until L5');
    p0.shop.level = 5;
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 2, 'm04 R8 L5 enables wantCount=2');

    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.hand.fill(null);
    p0.temp.fill(null);
    const primA = give(h.m, p0, 'chess_char_4_21_a', 'hand');
    const primB = give(h.m, p0, 'chess_char_4_21_a', 'hand');
    const secA = give(h.m, p0, 'chess_char_2_06_a', 'hand');
    const secB = give(h.m, p0, 'chess_char_2_06_a', 'hand');
    assert.ok(primA && primB && secA && secB);
    p0._botSelf = null;
    p0._advisorBought = null;
    // the prep preamble is where the 0-Touch sustain protection is built (before the bench sale)
    econ('prepPreamble', h.m, p0);
    assert.equal(p0._advisorBought?.uids?.has(primA.uid), true);
    assert.equal(p0._advisorBought?.uids?.has(primB.uid), true, 'primary sustain duplicate pair stays locked in uids');
    const secLockedCount = [secA, secB].filter((p) => p0._advisorBought?.uids?.has(p.uid)).length;
    assert.equal(secLockedCount, 1, 'secondary sustain base locks at most 1 copy in _advisorBought.uids');

    // Non-infection stage: 2nd sustain slot activates only at L5 R8+ when lp <= 16 (restore stage tiles before checkInvariants).
    const origStage = h.m.stage;
    h.m.stage = { ...(origStage || {}), stageId: 'act1autochess_m01', tiles: {} };
    p0.lp = 20;
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1, 'non-infection R8 L5 at lp=20 wants 1 sustain');
    p0.lp = 16;
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 2, 'non-infection R8 L5 at lp<=16 unlocks 2nd sustain');
    h.m.stage = origStage;

    // When shop.level < 5 on m04 R8 (wantCount === 1), secondary sustain is not locked at all (primary stays protected).
    p0.shop.level = 4;
    p0._botSelf = null;
    p0._advisorBought = null;
    econ('prepPreamble', h.m, p0);
    assert.equal(planProtected(h.m, p0, primA), true);
    assert.equal(planProtected(h.m, p0, primB), true, 'primary sustain pair remains protected on L4');
    assert.equal(planProtected(h.m, p0, secA), false, 'L4 board drops secondary sustain lock when wantCount drops to 1');
    assert.equal(planProtected(h.m, p0, secB), false);

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 13A stratified botbench suites cover all 49 ABYSS (stage, boss) pairs and all 3 hidden bosses', () => {
  const gd = new GameData(DATA, 'mode_multi_abyss');
  const wantStages = gd.mode?.stages || [];
  const wantBosses = Object.keys(gd.mode?.bossWeights || {});
  const wantHidden = Object.keys(gd.mode?.hiddenBossWeights || {});

  const full64 = resolveSeedList('abyss-full64');
  assert.equal(full64.length, 64);
  assert.equal(new Set(full64).size, 64, 'abyss-full64 seeds must be unique');
  assert.ok(full64.every((s) => s >= 10001), 'abyss-full64 must keep 5001-5300 holdout untouched');

  const pairs = new Set();
  const hiddens = new Set();
  for (const seed of full64) {
    const setup = setupMatchWaves(gd, createRng(deriveSeed(seed, 'setup')), {});
    pairs.add(`${setup.stageId}|${setup.bossId}`);
    if (setup.hiddenBossId) hiddens.add(setup.hiddenBossId);
  }
  assert.equal(pairs.size, wantStages.length * wantBosses.length, 'abyss-full64 must cover all 49 (stage, boss) pairs');
  for (const hId of wantHidden) {
    assert.ok(hiddens.has(hId), `abyss-full64 must cover hidden boss ${hId}`);
  }

  const duck32 = BOTBENCH_SUITES['abyss-duck32'];
  assert.equal(duck32.length, 32);
  assert.equal(new Set(duck32).size, 32);
  const dStages = new Set();
  const dBosses = new Set();
  const dHiddens = new Set();
  for (const seed of duck32) {
    const setup = setupMatchWaves(gd, createRng(deriveSeed(seed, 'setup')), {});
    dStages.add(setup.stageId);
    dBosses.add(setup.bossId);
    if (setup.hiddenBossId) dHiddens.add(setup.hiddenBossId);
  }
  assert.equal(dStages.size, wantStages.length);
  assert.equal(dBosses.size, wantBosses.length);
  assert.equal(dHiddens.size, wantHidden.length);

  assert.deepEqual(resolveSeedList('10001, 10005, 10009'), [10001, 10005, 10009]);
  assert.throws(() => resolveSeedList(''));
  assert.throws(() => resolveSeedList('not-a-suite'));

  const all3Pack = resolveSuitePack('all3');
  assert.deepEqual(all3Pack.map((e) => e.id), ['notouch', 'duck32', '1touch']);
  assert.ok(BOTBENCH_SUITE_PACKS.all3.every((e) => resolveSeedList(e.seedSuite).length > 0));
  assert.throws(() => resolveSuitePack('unknown-pack'));
});

test('Stage 13B exposes full native equipItemsFull/prtsNativeSellJunk, boss_2 decoy, m04 Originium carry, and Duck Lord detection', () => {
  // (PRTS split) the full cutover: the native helpers own the points, the evobot floor left the profile
  const tacticIds = profileOf(PRTS_BOT).tactics.map((e) => e.tactic);
  assert.equal(tacticIds.includes('prts-sell-singles'), false, 'no sell-singles floor in the sealed profile');
  assert.ok(tacticIds.includes('prts-economy') && tacticIds.includes('prts-items'), 'the native economy and items own their points');

  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10016,
    seats: botSeats(4),
    botStrategy: 'prts',
    lobbyRules: { stage: 'act1autochess_m04' },
  });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;
    h.toPrep(9);
    for (const mate of h.m.order) {
      mate.lp = 25;
      mate.shop.level = 5;
    }

    // 1) Duck Lord lobby detection.
    p1.bandId = 'band_justin';
    p2.bandId = 'band_mlyss';
    p3.bandId = 'band_duyaoy';
    p0.bandId = 'band_cannot';
    assert.equal(hasDuckLordLobby(h.m), false);
    p3.bandId = 'band_ducklord';
    assert.equal(hasDuckLordLobby(h.m), true, 'hasDuckLordLobby must trigger when any teammate holds band_ducklord');

    // 2) Full native equipPrtsItemsFull handles Dusk Scroll MAGIC copy, combat gear, and off-faction Bond Emblem placement.
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }
    const tank = give(h.m, p0, 'chess_char_4_17_a', 'board', legalTileFor(h.m, p0, 'chess_char_4_17_a'));
    const carry = give(h.m, p0, 'chess_char_6_17_a', 'board', legalTileFor(h.m, p0, 'chess_char_6_17_a'));
    const healer = give(h.m, p0, 'chess_char_2_06_a', 'board', legalTileFor(h.m, p0, 'chess_char_2_06_a'));
    const beaconGift = give(h.m, p0, 'chess_char_4_01_a', 'hand');
    const giftItem = giveItem(h.m, p0, 'chess_item_1_01_e_a', 'hand');
    if (beaconGift && giftItem) p0.equip(giftItem.uid, beaconGift.uid);
    const junkSingle = give(h.m, p0, 'chess_char_1_01_a', 'hand');
    assert.ok(tank && carry && healer && junkSingle);

    const duskScroll = giveItem(h.m, p0, 'chess_item_6_02_m', 'hand');
    const combatGear = giveItem(h.m, p0, 'chess_item_1_01_e_a', 'hand');
    const sixCapFocus = h.m.gd.bondIds.find((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b)
      && (h.m.gd.bond(b)?.thresholds?.at(-1) || 6) <= p0.deployCap);
    const sixCapEmblemId = sixCapFocus ? Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      return r && !r.canGiveBond && r.giveBondId === sixCapFocus && r.itemType === 'EQUIP';
    }) : null;
    if (sixCapFocus) {
      p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { ...(p0.botStrategyState?.prts || {}), focus: sixCapFocus } };
    }
    const sixCapEmblem = sixCapEmblemId ? giveItem(h.m, p0, sixCapEmblemId, 'hand') : null;
    assert.ok(duskScroll && combatGear);
    const countBeforeScroll = p0.allChess().length;
    equipPrtsItemsFull(h.m, p0);
    assert.ok(p0.allChess().length > countBeforeScroll || !p0.find(duskScroll.uid), 'native MAGIC Dusk Scroll clones a deployed carry');
    assert.equal(Boolean(p0.find(combatGear.uid)), false, 'native equipPrtsItemsFull must equip combat gear onto board carriers');
    if (sixCapEmblem) {
      const equipped = p0.find(sixCapEmblem.uid);
      assert.equal(equipped?.area, 'equipped',
        'native equipPrtsItemsFull equips 6-cap Focus Bond Emblem on R9 instead of hoarding it');
      assert.equal(pieceBonds(h.m.gd, equipped.holder, h.m.rules).includes(sixCapFocus), false,
        'Bond Emblem must land on an off-faction carrier rather than a member who already holds that bond');
    }

    // 3) prtsNativeSellJunk trims low-tier unprotected hand singles while sparing board units, bench L-1 keepers, and Beacon gifts.
    const highTierKeeper = Object.keys(DATA.chess).find((id) => {
      const rec = h.m.gd.chess(id);
      if (!rec || rec.isGolden || rec.diyFor || (rec.tier || 0) < p0.shop.level - 1 || (rec.tier || 0) > 5) return false;
      const base = h.m.gd.baseIdOf(id);
      return ![tank, carry, healer, beaconGift, junkSingle].some((u) => u && h.m.gd.baseIdOf(u.id) === base);
    });
    const benchKeeper = highTierKeeper ? give(h.m, p0, highTierKeeper, 'hand') : null;
    prtsNativeSellJunk(h.m, p0, { role: 'anchor' });
    assert.equal(Boolean(p0.find(junkSingle.uid)), false, 'prtsNativeSellJunk sheds unprotected T1 single on R9');
    assert.ok(p0.find(tank.uid) && p0.find(carry.uid) && p0.find(healer.uid), 'prtsNativeSellJunk never sells deployed board units');
    if (beaconGift) {
      assert.ok(p0.find(beaconGift.uid), 'prtsNativeSellJunk must preserve equipped bench ops (Beacon gift resilience)');
    }
    if (benchKeeper) {
      assert.ok(p0.find(benchKeeper.uid), 'prtsNativeSellJunk preserves bench keeper at tier >= shop.level - 1');
    }

    // 4) act1autochess_m04 forward Active Originium carry + off-tile healer coverage plan.
    const infTiles = infectionTilesOf(h.m, p0);
    if (infTiles.size > 0) {
      const infModel = h.m.fieldModel ? h.m.fieldModel(p0) : { ground: new Set(), routes: [], index: new Map() };
      const origPlan = runGen(buildOriginiumCarryPlanSteps(h.m, p0, [tank, carry, healer], infTiles, infModel));
      assert.ok(origPlan && origPlan.size === 3, 'Originium carry plan must place full lineup');
      const carryKey = origPlan.get(carry.uid);
      const healerKey = origPlan.get(healer.uid);
      assert.ok(infTiles.has(carryKey), `carry (${carryKey}) must sit on Active Originium tile`);
      assert.ok(!infTiles.has(healerKey), `healer (${healerKey}) must sit off Active Originium tile`);
    }

    // 5) boss_2 decoy isolation pins highest-DEF unit on extreme top/bottom row while placing DPS elsewhere.
    const decoyPlan = runGen(buildGunBossDecoyPlanSteps(h.m, p0, [tank, carry, healer]));
    assert.ok(decoyPlan && decoyPlan.size === 3, 'boss_2 decoy plan must place full lineup');
    const [decoyR] = parseKey(decoyPlan.get(tank.uid));
    assert.ok(decoyR === FIELD.r0 || decoyR === FIELD.r1, `highest-DEF decoy row (${decoyR}) must isolate to edge row`);
    const [carryR] = parseKey(decoyPlan.get(carry.uid));
    assert.notEqual(carryR, decoyR, 'carry should avoid the decoy charge row when space permits');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A ShadowMatch planner clones bit-exactly, evaluates branches cleanly, and passes botModuleFiles', () => {
  const files = botModuleFiles();
  assert.ok(files.has('botPrtsPlanner.js'), 'botPrtsPlanner.js must be reachable by host browser Worker');

  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10004,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    h.toPrep(8);
    const p0 = h.m.order[0];
    const shopBefore = h.m.rngShop.state();
    const metaBefore = h.m.rngMeta.state();
    const uidBefore = h.m.uidSeq;
    const fundsBefore = p0.funds;

    // Regression: botbench.mjs & audit.js attach own wrapper functions like `ps.endPrep` on seats.
    for (const mate of h.m.order) {
      const orig = mate.endPrep.bind(mate);
      mate.endPrep = () => orig();
    }
    try {
      const wrappedClone = cloneShadowForPlan(h.m, p0);
      assert.equal(wrappedClone.sps.funds, fundsBefore, 'cloneShadowForPlan must tolerate own wrapped seat methods');
      const wrappedPlan = planPrtsPrep(h.m, p0, { role: 'anchor', useForesight: true });
      assert.ok(wrappedPlan && Array.isArray(wrappedPlan.scores) && wrappedPlan.scores.length >= 1,
        'planPrtsPrep must succeed when seats carry own wrapped methods');
    } finally {
      for (const mate of h.m.order) {
        delete mate.endPrep;
      }
    }

    const { sm, sps } = cloneShadowForPlan(h.m, p0);
    assert.equal(sm.rngShop.state(), shopBefore, 'ShadowMatch clone must copy rngShop state bit-exactly');
    assert.equal(sm.rngMeta.state(), metaBefore, 'ShadowMatch clone must copy rngMeta state bit-exactly');
    assert.equal(sm.uidSeq, uidBefore, 'ShadowMatch clone must copy uidSeq bit-exactly');
    assert.equal(sps.funds, fundsBefore, 'ShadowMatch clone must copy seat funds');

    const planned = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true });
    assert.ok(planned && Array.isArray(planned.scores) && planned.scores.length >= 1,
      'planPrtsPrep must return evaluated branch scores including the base branch');
    assert.equal(planned.scores.some((s) => s.id === 'base'), true);
    assert.equal(planned.scores.some((s) => s.id === 'legacy-safe'), false, 'no legacy baseline (PRTS split)');
    assert.equal(h.m.rngShop.state(), shopBefore, 'planPrtsPrep must leave live rngShop untouched');
    assert.equal(h.m.uidSeq, uidBefore, 'planPrtsPrep must leave live uidSeq untouched');
    assert.equal(p0.funds, fundsBefore, 'planPrtsPrep must leave live seat funds untouched');

    if (planned.tape?.length) {
      runGen(replayPrtsTapeSteps(p0, planned.tape));
    }
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A-2 native buy loop buys R10 deployed pairs and R8 combat gear above reserve', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10018,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    const p0 = h.m.order[0];
    h.toPrep(8);
    p0.lp = 25;
    p0.shop.level = 5;
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }

    // 1) R8 T2+ combat gear (`faItemMods`) is picked by findBestPrtsShopItem when a carry has a free slot.
    const carryId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && c.attackKind !== 'none' && (c.tier || 1) >= 3;
    });
    const carry = carryId ? give(h.m, p0, carryId, 'board', legalTileFor(h.m, p0, carryId)) : null;
    const combatGearId = Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      return r && (r.tier || 1) >= 2 && (r.tier || 1) <= 3 && r.itemType === 'EQUIP' && !r.canGiveBond && !r.giveBondId && !!faItemMods(r);
    });
    assert.ok(carry && combatGearId);
    p0.funds = 40;
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: combatGearId, kind: 'item', basePrice: h.m.gd.item(combatGearId)?.price || 2, frozen: false, sold: false };
    assert.equal(findBestPrtsShopItem(h.m, p0), null,
      'findBestPrtsShopItem should skip loose non-merging T2-T3 combat gear during active rolling');
    const pickedGear = findBestPrtsShopItem(h.m, p0, { allowLooseCombatGear: true });
    assert.ok(pickedGear && pickedGear.slotIdx === 0,
      'findBestPrtsShopItem must allow T2+ combat gear on R6-R13 spend-down above reserve');

    // 2) R10 deployed T2 non-focus pair is bought under boardFull by prtsBuyLoopSteps.
    h.toPrep(10);
    p0.lp = 25;
    p0.shop.level = 5;
    const focus = h.m.gd.bondIds.find((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b)) || 'victoriaShip';
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { ...(p0.botStrategyState?.prts || {}), focus } };

    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }

    const t2PairId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && (c.tier || 1) === 2 && !(c.bonds || []).includes(focus);
    });
    // the pair belongs to her plan: its alliances are her second alliances. (Rebuilt 2026-12-20: this pass relied on
    // her round plan happening to pick the unit's alliance, Precision, as a second alliance; the value reading of
    // playbook UV22 to UV27 picks Arcane for this seat, and a pair of no plan alliance is left in the shop by her
    // spending plan. The intent, the full-board pair gate of prtsBuyLoopSteps, is kept by stating the condition.)
    const pairSeconds = (h.m.gd.chess(t2PairId)?.bonds || []).filter((b) => b !== focus);
    Object.assign(p0.botStrategyState.prts, { seconds: pairSeconds, second: pairSeconds[0] ?? null });
    const fillerIds = [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && id !== t2PairId && (c.tier || 1) >= 2;
    });
    assert.ok(t2PairId && fillerIds.length >= p0.deployCap - 1);

    const t2Deployed = give(h.m, p0, t2PairId, 'board', legalTileFor(h.m, p0, t2PairId));
    assert.ok(t2Deployed);
    for (let i = 0; p0.deployCount < p0.deployCap && i < fillerIds.length; i++) {
      const tile = legalTileFor(h.m, p0, fillerIds[i]);
      if (tile) give(h.m, p0, fillerIds[i], 'board', tile);
    }
    assert.ok(p0.allChess().length >= p0.deployCap, 'test seat must reach boardFull before R10 pair check');

    const baseId = h.m.gd.baseIdOf(t2PairId);
    const copiesBefore = p0.countCopies(baseId);
    p0.funds = 25;
    p0.shop.frozen = true;
    p0.shop.freeRefreshes = 0;
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: t2PairId, kind: 'chess', basePrice: 2, frozen: false, sold: false };
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0 }));
    assert.ok(p0.countCopies(baseId) > copiesBefore,
      'prtsBuyLoopSteps must buy a 2nd copy pair of a deployed R10 T2 unit under boardFull');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A-3 simulateBranchCombat reports real leaks and planPrtsPrep evaluates 2-round lookahead without ShadowMatch misses', () => {
  const files = botModuleFiles();
  assert.ok(files.has('botPrtsPlanner.js'));

  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: false,
    seed: 10021,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    h.toPrep(8);
    const p0 = h.m.order[0];
    const roundBefore = h.m.round;
    const shopBefore = h.m.rngShop.state();
    const uidBefore = h.m.uidSeq;
    const fundsBefore = p0.funds;

    // 1) simulateBranchCombat on an empty board must report leaks > 0 (verifying battle.finished + perPlayer[pid].leaked).
    const emptyClone = cloneShadowForPlan(h.m, p0);
    for (const piece of [...emptyClone.sps.board.values()]) {
      if (piece?.kind === 'chess') emptyClone.sps.sell(piece.uid);
    }
    const emptySim = simulateBranchCombat(emptyClone.sm, emptyClone.sps);
    assert.ok(emptySim.leaks > 0, `empty R8 board combat sim must report real leaks > 0 (got ${emptySim.leaks})`);

    // 2) Full 2-round lookahead returns finite r2 metrics and leaves live match/seat completely untouched.
    // The lookahead needs a seat that survives the round it simulates. How much LP seat 0 has left by round 8 on this
    // seed depends on how she played rounds 1-7 (20 LP before the row SP17 spending change, 9 after it, where the base
    // branch's 9 leaks end her and no second round opens), so the seat starts this check at the strategy's full LP:
    // the test is about the lookahead's mechanics, not about that seed's first seven rounds.
    p0.lp = h.m.gd.band(p0.bandId)?.totalHp ?? 24;
    const planned = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true });
    assert.ok(planned && Array.isArray(planned.scores) && planned.scores.length >= 1);
    const baseScore = planned.scores.find((s) => s.id === 'base');
    assert.ok(baseScore && Number.isFinite(baseScore.r2Layers) && baseScore.r2OpeningFunds > 0,
      'planPrtsPrep must return 2-round lookahead r2Layers and r2OpeningFunds > 0');
    assert.equal(h.m.round, roundBefore, 'planPrtsPrep 2-round lookahead must not mutate live match.round');
    assert.equal(h.m.rngShop.state(), shopBefore, 'planPrtsPrep 2-round lookahead must not mutate live rngShop');
    assert.equal(h.m.uidSeq, uidBefore, 'planPrtsPrep 2-round lookahead must not mutate live uidSeq');
    assert.equal(p0.funds, fundsBefore, 'planPrtsPrep 2-round lookahead must not mutate live funds');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A-4 merge-first loop keeps bench pairs, R+1 combat sim runs cleanly, and boss_2 decoy stays ground-only', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: false,
    seed: 10035,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    const p0 = h.m.order[0];

    // 1) R8 fake:false planPrtsPrep returns finite r2Leaks from real Round r+1 combat without mutating live state.
    h.toPrep(8);
    const roundBefore = h.m.round;
    const shopBefore = h.m.rngShop.state();
    const uidBefore = h.m.uidSeq;
    const fundsBefore = p0.funds;
    const planned = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true });
    assert.ok(planned && Array.isArray(planned.scores) && planned.scores.length >= 1);
    const baseScore = planned.scores.find((s) => s.id === 'base');
    assert.ok(baseScore && Number.isInteger(baseScore.r2Leaks) && baseScore.r2Leaks >= 0,
      'planPrtsPrep must return finite non-negative r2Leaks from Round r+1 combat simulation');
    assert.equal(h.m.round, roundBefore);
    assert.equal(h.m.rngShop.state(), shopBefore);
    assert.equal(h.m.uidSeq, uidBefore);
    assert.equal(p0.funds, fundsBefore);

    // 2) prtsBuyLoopSteps buys an affordable shop merge ahead of loose T2-T4 gear and keeps an off-board T2 bench pair at R10.
    h.toPrep(10);
    p0.lp = 25;
    p0.shop.level = 5;
    const focus = h.m.gd.bondIds.find((b) => h.m.gd.bond(b)?.isCore
      && !h.m.disabledBonds?.has?.(b) && !h.m.gd.modeInactiveBonds?.has?.(b)) || 'victoriaShip';
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { ...(p0.botStrategyState?.prts || {}), focus } };
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }

    const fillerIds = [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && (c.tier || 1) >= 2;
    });
    const benchPairId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && (c.tier || 1) === 2 && !(c.bonds || []).includes(focus);
    });
    const mergePairId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && (c.tier || 1) === 2 && id !== benchPairId;
    });
    const looseGearId = Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      return r && (r.tier || 1) >= 2 && (r.tier || 1) <= 4 && r.itemType === 'EQUIP' && !r.canGiveBond && !r.giveBondId && !!faItemMods(r);
    });
    assert.ok(fillerIds.length >= p0.deployCap && benchPairId && mergePairId && looseGearId);

    for (let i = 0; p0.deployCount < p0.deployCap && i < fillerIds.length; i++) {
      if (fillerIds[i] === benchPairId || fillerIds[i] === mergePairId) continue;
      const tile = legalTileFor(h.m, p0, fillerIds[i]);
      if (tile) give(h.m, p0, fillerIds[i], 'board', tile);
    }
    give(h.m, p0, benchPairId, 'hand');
    give(h.m, p0, mergePairId, 'hand');
    give(h.m, p0, mergePairId, 'hand');
    assert.ok(p0.allChess().length >= p0.deployCap);

    // Leaves refresh budget after the 2g merge so the off-focus T2 pair clears minBuyScore under SP17 arrival-funds valuation.
    p0.funds = 6;
    p0.shop.frozen = true;
    p0.shop.freeRefreshes = 0;
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: looseGearId, kind: 'item', basePrice: 2, frozen: false, sold: false };
    p0.shop.slots[1] = { id: mergePairId, kind: 'chess', basePrice: 2, frozen: false, sold: false };
    p0.shop.slots[2] = { id: benchPairId, kind: 'chess', basePrice: 2, frozen: false, sold: false };
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 0 }));
    assert.ok(p0.allChess().some((p) => h.m.gd.baseIdOf(p.id) === h.m.gd.baseIdOf(mergePairId) && h.m.gd.isGolden(p.id)),
      'prtsBuyLoopSteps must prioritize completing affordable chess merge over loose gear');
    assert.ok(p0.countCopies(h.m.gd.baseIdOf(benchPairId)) >= 2,
      'prtsBuyLoopSteps must buy 2nd copy of R10 T2 bench pair when hand has room');

    // 3) buildGunBossDecoyPlanSteps chooses a ground-placeable decoy on a ground tile (never a ranged-only operator).
    const rangedId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && placeClass(p0, c) === 'ranged' && (c.tier || 1) >= 4;
    });
    const meleeId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && placeClass(p0, c) === 'melee';
    });
    assert.ok(rangedId && meleeId);
    const rangedUnit = { uid: 9001, kind: 'chess', id: rangedId, items: [{ id: looseGearId }, { id: looseGearId }] };
    const meleeUnit = { uid: 9002, kind: 'chess', id: meleeId, items: [] };
    const decoyPlan = runGen(buildGunBossDecoyPlanSteps(h.m, p0, [rangedUnit, meleeUnit], LAYOUT_PARAMS));
    assert.ok(decoyPlan && decoyPlan.has(meleeUnit.uid) && decoyPlan.has(rangedUnit.uid));
    const meleeKey = decoyPlan.get(meleeUnit.uid);
    const [mr, mc] = parseKey(meleeKey);
    const tileKind = p0.deployMap().get(`${mr},${mc}`);
    assert.ok(tileKind === 'melee' || tileKind === 'all',
      `boss_2 decoy must be placed on a ground-capable tile (got ${tileKind} at ${meleeKey})`);

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A-5 prtsPlanLayoutSteps covers frontline blockers, shop picks T4+/DuckLord T3 gear, and 0-touch DPS-drop arranges cleanly', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10041,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    const p0 = h.m.order[0];
    const nonMedicBand = Object.keys(DATA.bands || {}).find((b) => b !== 'band_medic' && b !== 'band_ducklord') || 'band_guard';
    for (const s of h.m.order) {
      if (s.bandId === 'band_medic' || s.bandId === 'band_ducklord') s.bandId = nonMedicBand;
    }

    h.toPrep(8);
    p0.lp = 25;
    p0.shop.level = 5;
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (!q) continue;
      if (q.kind === 'item') p0.destroy(q.uid);
      else if (q.kind === 'chess') p0.sell(q.uid);
    }

    // 1) prtsPlanLayoutSteps aims a medic to cover the frontline ground blocker over backline-only DPS.
    const blockerId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && placeClass(p0, c) === 'melee' && (c.stats?.blockCnt ?? 1) >= 2 && c.attackKind !== 'none';
    });
    const sniperId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && placeClass(p0, c) === 'ranged'
        && c.attackKind !== 'heal' && (c.tier || 1) >= 4;
    });
    const healerId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && c.attackKind === 'heal' && isTeamSustainRec(c);
    });
    assert.ok(blockerId && sniperId && healerId);

    const blockerUnit = { uid: 9101, kind: 'chess', id: blockerId, items: [] };
    const sniperUnit = { uid: 9102, kind: 'chess', id: sniperId, items: [] };
    const healerUnit = { uid: 9103, kind: 'chess', id: healerId, items: [] };
    const layout = runGen(prtsPlanLayoutSteps(h.m, p0, [blockerUnit, sniperUnit, healerUnit], LAYOUT_PARAMS));
    assert.ok(layout && layout.has(blockerUnit.uid) && layout.has(healerUnit.uid));
    const blockerKey = layout.get(blockerUnit.uid);
    const healerKey = layout.get(healerUnit.uid);
    const [hr, hc] = parseKey(healerKey);
    const healerCover = new Set(rangeTiles(rangeRec(p0, h.m.gd.chess(healerId)), hr, hc, layout.dirOf(healerUnit.uid)));
    assert.ok(healerCover.has(blockerKey),
      `medic at ${healerKey} facing ${layout.dirOf(healerUnit.uid)} should cover frontline blocker at ${blockerKey}`);

    // 2) findBestPrtsShopItem keeps T3-T4 gated during rolling outside Duck Lord, allows T5+, and unlocks T3 under Duck Lord lobby.
    const carry = give(h.m, p0, sniperId, 'board', legalTileFor(h.m, p0, sniperId));
    assert.ok(carry);
    const gearByTier = (tier) => Object.keys(DATA.items).find((id) => {
      const r = h.m.gd.item(id);
      return r && (r.tier || 1) === tier && r.itemType === 'EQUIP' && !r.canGiveBond && !r.giveBondId && !!faItemMods(r);
    });
    const t3Gear = gearByTier(3);
    const t4Gear = gearByTier(4);
    const t5Gear = gearByTier(5);
    assert.ok(t3Gear && t4Gear && t5Gear);

    p0.funds = 40;
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: t3Gear, kind: 'item', basePrice: h.m.gd.item(t3Gear)?.price || 3, frozen: false, sold: false };
    assert.equal(findBestPrtsShopItem(h.m, p0), null, 'T3 loose combat gear stays gated outside Duck Lord lobby');

    p0.shop.slots[0] = { id: t4Gear, kind: 'item', basePrice: h.m.gd.item(t4Gear)?.price || 4, frozen: false, sold: false };
    assert.equal(findBestPrtsShopItem(h.m, p0), null, 'T4 loose combat gear stays gated during active rolling outside Duck Lord');

    p0.shop.slots[0] = { id: t5Gear, kind: 'item', basePrice: h.m.gd.item(t5Gear)?.price || 5, frozen: false, sold: false };
    assert.equal(findBestPrtsShopItem(h.m, p0)?.slotIdx, 0, 'T5+ combat gear should be picked above reserve');

    p0.shop.slots[0] = { id: t3Gear, kind: 'item', basePrice: h.m.gd.item(t3Gear)?.price || 3, frozen: false, sold: false };
    h.m.order[1].bandId = 'band_ducklord';
    assert.equal(hasDuckLordLobby(h.m, h.m.gd), true);
    assert.equal(findBestPrtsShopItem(h.m, p0)?.slotIdx, 0, 'T3 combat gear unlocks under Duck Lord lobby');

    // 3) 0-Touch prtsNormalSustainArrangeSteps completes cleanly when weak healer vs bench DPS rehearsal swaps apply.
    h.m.order[1].bandId = nonMedicBand;
    const weakHealerId = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && isTeamSustainRec(c) && (c.tier || 1) <= 2;
    }) || healerId;
    give(h.m, p0, blockerId, 'board', legalTileFor(h.m, p0, blockerId));
    give(h.m, p0, weakHealerId, 'board', legalTileFor(h.m, p0, weakHealerId));
    const fillerPool = [...h.m.pool.entries.keys()].filter((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && !isTeamSustainRec(c) && (c.tier || 1) >= 2;
    });
    for (let i = 0; p0.deployCount < p0.deployCap && i < fillerPool.length; i++) {
      const t = legalTileFor(h.m, p0, fillerPool[i]);
      if (t) give(h.m, p0, fillerPool[i], 'board', t);
    }
    give(h.m, p0, sniperId, 'hand');
    runGen(prtsNormalSustainArrangeSteps(h.m, p0, { final: true }));
    assert.ok(p0.deployCount <= p0.deployCap);

    // 4) Stage 14A-6 prtsBuyLoopSteps does not burn the last 1g on a dead R10 paid refresh with no buyable copy budget.
    h.toPrep(10);
    // Clear leftover hand items and trim excess hand chess pieces so neither useImmediateConsumables nor the
    // near-full-hand room guard alters funds before the dead 1g paid-refresh assertion.
    for (const q of [...p0.hand]) {
      if (q?.kind === 'item') p0.destroy(q.uid);
    }
    const maxHandBefore = Math.max(0, h.m.gd.benchSize - 2);
    for (let i = 0; i < p0.hand.length && p0.hand.filter(Boolean).length > maxHandBefore; i++) {
      if (p0.hand[i]?.kind === 'chess') p0.sell(p0.hand[i].uid);
    }
    p0.funds = 1;
    p0.shop.frozen = false;
    p0.shop.freeRefreshes = 0;
    p0.shop.slots.fill(null);
    const refsBefore = p0.stats.refreshes;
    runGen(prtsBuyLoopSteps(h.m, p0, { fillOnly: false, maxRefreshes: 5 }));
    assert.equal(p0.funds, 1, 'prtsBuyLoopSteps must keep the last 1g instead of firing a dead R10 paid refresh');
    assert.equal(p0.stats.refreshes, refsBefore, 'dead 1g paid refresh count must remain unchanged');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14A-7 infinite engine scores real p=2/p=3 cyclers, nets value in naturalInfiniteSteps, and plans cleanly at R6', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: false,
    seed: 10042,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    const p0 = h.m.order[0];
    p0.bandId = 'band_mlyss';
    h.m.order[1].bandId = 'band_justin';
    h.m.order[2].bandId = 'band_duyaoy';
    h.m.order[3].bandId = 'band_cannot';
    h.m.disabledBonds?.delete?.('investShip');
    h.m.disabledBonds?.delete?.('visiShip');
    h.m.disabledBonds?.delete?.('miraShip');

    h.toPrep(6);
    for (const mate of h.m.order) {
      mate.lp = 26;
      mate.shop.level = 4;
    }

    // 1) Designated Hyper seat runs planPrtsPrep at Round 6 without mutating live RNG or funds.
    const hyperSeat = h.m.order.find((s) => isDesignatedEngineSeat(h.m, s)) || p0;
    const rngBefore = h.m.rngShop.state();
    const uidBefore = h.m.uidSeq;
    const fundsBefore = hyperSeat.funds;
    const r6Plan = planPrtsPrep(h.m, hyperSeat, { role: 'hyper', useForesight: true });
    assert.ok(r6Plan && Array.isArray(r6Plan.scores) && r6Plan.scores.length >= 1,
      'planPrtsPrep must run on designated Hyper seat at Round 6');
    assert.equal(h.m.rngShop.state(), rngBefore, 'R6 planPrtsPrep must preserve live rngShop');
    assert.equal(h.m.uidSeq, uidBefore, 'R6 planPrtsPrep must preserve live uidSeq');
    assert.equal(hyperSeat.funds, fundsBefore, 'R6 planPrtsPrep must preserve live funds');

    // 2) Season 2 Part 2 real-priced cyclers (p=2/p=3) score > 0 and net free refreshes/gold in naturalInfiniteSteps.
    h.toPrep(8);
    p0.shop.level = 5;
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.hand.fill(null);
    p0.temp.fill(null);

    const k1 = give(h.m, p0, 'chess_char_2_19_a', 'board', legalTileFor(h.m, p0, 'chess_char_2_19_a'));
    const k2 = give(h.m, p0, 'chess_char_3_04_a', 'hand');
    const k3 = give(h.m, p0, 'chess_char_5_17_a', 'hand');
    const k4 = give(h.m, p0, 'chess_char_2_02_a', 'hand');
    const k5 = give(h.m, p0, 'chess_char_4_04_a', 'hand');
    assert.ok(k1 && k2 && k3 && k4 && k5);
    const keptUids = [k1.uid, k2.uid, k3.uid, k4.uid, k5.uid];
    p0.recompute();

    p0.funds = 20;
    const cyclers = [
      ['chess_char_1_07_a', 2],
      ['chess_char_1_14_a', 2],
      ['chess_char_1_11_a', 2],
      ['chess_char_1_16_a', 2],
      ['chess_char_4_18_a', 3],
      ['chess_char_3_03_a', 3],
    ];
    // rows 6h2, 6h3 (committed with the trait reader): a cycler scores only when what obtaining and selling it pays on
    // this board is above its price; break-even is refused (Greyy at 2 even under Investor, which repeats obtain traits
    // only, effectsMeta.js investRepeat)
    let paying = 0;
    for (const [id, price] of cyclers) {
      const slot = { id, kind: 'chess', basePrice: price, frozen: false, sold: false };
      const sc = scoreCycleShopSlot(h.m, p0, h.m.gd, slot, 2, 0, false);
      const tv = traitBuyValues(h.m, p0, { gd: h.m.gd, owned: ownedBandSummary(h.m, p0) }, id, p0.priceOf(slot));
      assert.equal(sc > 0, tv.buySell > 1e-9, `${id} at real price ${price}: scores (${sc}) exactly when it pays (${tv.buySell})`);
      if (sc > 0) paying++;
    }
    const greyy = { id: 'chess_char_1_14_a', kind: 'chess', basePrice: 2, frozen: false, sold: false };
    assert.equal(scoreCycleShopSlot(h.m, p0, h.m.gd, greyy, 2, 0, false), -1, 'Greyy at 2 breaks even: not cycled');
    assert.ok(paying >= 1, 'at least one real-priced cycler pays on this board');

    p0.funds = 10;
    p0.pendingFunds = 0;
    p0.shop.freeRefreshes = 0;
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: 'chess_char_3_03_a', kind: 'chess', basePrice: 3, frozen: false, sold: false };
    p0.shop.slots[1] = { id: 'chess_char_4_18_a', kind: 'chess', basePrice: 3, frozen: false, sold: false };
    p0.shop.slots[2] = { id: 'chess_char_1_07_a', kind: 'chess', basePrice: 2, frozen: false, sold: false };
    // which of these pay under the trait reader, and which of those pay funds by a trait (next prep or on sale) rather
    // than refreshes: the plain sale price (the reader's entry { on: 'sell', kind: 'funds', sale: true }) is paid at
    // once and is no pending funds, so it does not make a card a funds payer
    const payers = p0.shop.slots.filter(Boolean).map((s) => ({
      id: s.id, tv: traitBuyValues(h.m, p0, { gd: h.m.gd, owned: ownedBandSummary(h.m, p0) }, s.id, p0.priceOf(s)),
    })).filter((x) => x.tv.buySell > 1e-9);
    const fundsPayer = payers.some((x) => x.tv.rewards.some((r) => r.kind === 'funds' && !r.sale && r.on !== 'hold'));
    const refsStart = p0.stats.refreshes;
    runGen(naturalInfiniteSteps(h.m, p0, {
      maxActions: 6,
      reserve: 0,
      checkPaidRoll: () => false,
    }));
    const state = `free=${p0.shop.freeRefreshes}, usedRefs=${p0.stats.refreshes - refsStart}, pending=${p0.pendingFunds}, funds=${p0.funds}`;
    assert.ok(payers.length >= 1, 'precondition: a cycler in this shop pays');
    assert.ok(p0.shop.freeRefreshes + (p0.stats.refreshes - refsStart) >= 2, `real-price cyclers generate free refreshes (${state})`);
    if (fundsPayer) assert.ok((p0.pendingFunds || 0) >= 2, `a funds-paying cycler generates pendingFunds (${state})`);
    for (const uid of keptUids) {
      assert.ok(p0.find(uid), `naturalInfiniteSteps must keep initial engine unit uid=${uid}`);
    }

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14B: NNUE v2 encodes Touch/DuckLord/m04 context features and evaluates planner leaves cleanly', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10003,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    h.toPrep(6);
    const [p0, p1] = h.m.order;
    p0.bandId = 'band_justin';
    p1.bandId = 'band_ducklord';
    h.m.stageId = 'act1autochess_m04';
    if (p0.deployCount >= p0.deployCap) {
      const first = [...p0.board.values()][0];
      if (first) p0.sell(first.uid);
    }
    const healerTile = legalTileFor(h.m, p0, 'chess_char_2_06_a');
    const healer = healerTile ? give(h.m, p0, 'chess_char_2_06_a', 'board', healerTile) : null;
    assert.ok(healer, 'must deploy test healer onto p0 board');

    const fNoTouch = encodeLivePrtsFeatures(h.m, p0);
    assert.equal(fNoTouch[70], 0, 'f[70] must be 0 when team has no Touch');
    assert.equal(fNoTouch[71], 1, 'f[71] must be 1 when teammate drafted Duck Lord');
    assert.equal(fNoTouch[72], 1, 'f[72] must be 1 on act1autochess_m04');
    assert.ok(fNoTouch[85] > 0, 'f[85] must reflect active healer under 0-Touch');

    p1.bandId = 'band_amedic';
    const fWithTouch = encodeLivePrtsFeatures(h.m, p0);
    assert.equal(fWithTouch[70], 1, 'f[70] must be 1 when teammate drafted Touch');
    assert.equal(fWithTouch[85], 0, 'f[85] stays 0 when team has Touch');

    const rngBefore = h.m.rngShop.state();
    const uidBefore = h.m.uidSeq;
    const plan = planPrtsPrep(h.m, p0, { role: 'hyper', useForesight: true });
    assert.ok(plan && Array.isArray(plan.scores) && plan.scores.length >= 1,
      'planPrtsPrep must produce valid scores with NNUE v2 leaf evaluation');
    assert.equal(h.m.rngShop.state(), rngBefore);
    assert.equal(h.m.uidSeq, uidBefore);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14C: faction sustain prioritization, dynamic multi-healer demand, R5+ engine persistence, and safe coin cracking', () => {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed: 10021,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  try {
    h.start();
    h.toPrep(6);
    const [p0, p1, p2, p3] = h.m.order;
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_duyaoy';
    p3.bandId = 'band_cannot';
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.hand.fill(null);
    p0.temp.fill(null);
    p0.lp = 25;
    p0.funds = 20;
    p0.shop.level = 4;

    // 1) Off-faction Perfumer swaps to Victoria Harold (chess_char_2_05_a) & protects Harold over Perfumer.
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { focus: 'victoriaShip', role: 'anchor', foresight: true } };
    const perfumer = give(h.m, p0, 'chess_char_2_14_a', 'board', legalTileFor(h.m, p0, 'chess_char_2_14_a'));
    assert.ok(perfumer);
    p0.shop.slots.fill(null);
    p0.shop.slots[0] = { id: 'chess_char_2_05_a', kind: 'chess', basePrice: 3, frozen: false, sold: false };
    assert.equal(buyNeededCoopHealer(h.m, p0, { reserve: 0 }), true,
      'Victoria 0-Touch seat must swap off-faction Perfumer for faction healer Harold');
    const harold = p0.allChess().find((p) => h.m.gd.baseIdOf(p.id) === 'chess_char_2_05_a');
    assert.ok(harold);
    const chosenPrimary = protectZeroTouchSustain(h.m, p0);
    assert.equal(chosenPrimary?.uid, harold.uid, 'protectZeroTouchSustain must rank in-faction Harold above Perfumer');

    // 2) Dynamic multi-healer demand triggers after >=3 last-round leaks on R6 and on R14 boss_2.
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 1);
    h.m.lastResults.set(p0.playerId, { leaked: [{}, {}, {}] });
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 2, 'R6 >=3 leaks must unlock 2nd sustain slot');

    // 3) Force-protected R6 engine bridges survive sellJunk (up to 6 distinct bridges) & crackCoinItems preserves full 2-item carry.
    h.m.disabledBonds = [];
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.lp = 25;
    const bridgeIds = ['chess_char_2_19_a', 'chess_char_3_04_a', 'chess_char_5_17_a', 'chess_char_2_02_a', 'chess_char_5_21_a'];
    const bridgePieces = bridgeIds.map((id) => give(h.m, p1, id, 'hand'));
    assert.ok(bridgePieces.every(Boolean));
    protectPrtsEnginePieces(h.m, p1, { role: 'hyper', force: true });
    econ('sellJunk', h.m, p1);
    for (const bp of bridgePieces) {
      assert.ok(p1.find(bp.uid), `R6 force-protected engine bridge ${bp.id} must survive the native bench sale`);
    }

    const fullCarry = give(h.m, p1, 'chess_char_4_19_a', 'board', legalTileFor(h.m, p1, 'chess_char_4_19_a'));
    const eq1 = giveItem(h.m, p1, 'chess_item_1_01_e_a', 'hand');
    const eq2 = giveItem(h.m, p1, 'chess_item_1_02_e_a', 'hand');
    const freeCarrier = give(h.m, p1, 'chess_char_1_07_a', 'hand');
    assert.ok(fullCarry && eq1 && eq2 && freeCarrier);
    p1.equip(eq1.uid, fullCarry.uid);
    p1.equip(eq2.uid, fullCarry.uid);
    giveItem(h.m, p1, 'chess_item_1_03_e_a', 'hand');
    p1.shop.slots.fill(null);
    runGen(naturalInfiniteSteps(h.m, p1, { maxActions: 1, reserve: 0, checkPaidRoll: () => false }));
    assert.equal(fullCarry.items.length, 2, 'crackCoinItems must never overwrite an existing 2-item carry slot');

    h.toPrep(h.m.gd.bossRound);
    h.m.bossId = 'boss_2';
    assert.equal(sustainNeedOf(h.m, p0).wantCount, 2, 'R14 boss_2 0-Touch must request 2 sustain units');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14D: clean role separation, Hyper L6 unlock, Executor Alter + Civilight Eterna + Saria rig, and 1g visi150 cycling', () => {
  const mods = botModuleFiles();
  assert.ok(mods.has('botPrtsRoles.js'), 'botModuleFiles() must include botPrtsRoles.js for browser Workers');
  assert.equal(ROLE_POLICY.anchor.allowEngineBridges, false);
  assert.equal(ROLE_POLICY.hyper.allowEngineBridges, true);

  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10002, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amiya';
    h.m.disabledBonds = [];

    // 1) Strictly 1 hyper on infinite-viable seeds; 0 hyper if both investShip and visiShip are disabled;
    //    effectivePrtsRole downgrades fragile LP < 14 back to anchor.
    h.toPrep(6);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amiya';
    h.m.disabledBonds = [];
    const roles = h.m.order.map((p) => prtsRoleOf(h.m, p));
    // (playbook DR3b) a 4-PRTS team plays 1 carry-suited hyper (Muelsyse 77); Justin Jr. 50 anchors with the rest
    assert.equal(roles.filter((r) => r === 'hyper').length, 1, '1 hyper seat in a 4-bot lobby under DR3b');
    assert.equal(roles[1], 'hyper', 'band_mlyss takes the hyper slot');
    assert.equal(roles[0], 'anchor', 'band_justin plays anchor under DR3b');

    h.m.disabledBonds = ['investShip', 'visiShip'];
    for (const p of h.m.order) {
      assert.equal(prtsRoleOf(h.m, p), 'anchor', 'all bots play anchor when investShip and visiShip are banned');
    }
    h.m.disabledBonds = [];
    p1.lp = 12;
    assert.equal(effectivePrtsRole(h.m, p1, { rawRole: 'hyper' }), 'anchor',
      'critical LP (< 14) downgrades hyper to anchor');
    p1.lp = 25;

    // 2) protectPrtsEnginePieces respects Array disabledBonds and blocks anchor bench clutter.
    assert.equal(protectPrtsEnginePieces(h.m, p0, { role: 'anchor' }), 0,
      'anchor seats must return 0 protected engine pieces');
    p1.funds = 40;
    p1.shop.level = 5;
    p1.shop.upgradePrice = 6;
    const invPiece = give(h.m, p1, 'chess_char_2_19_a', 'hand');
    assert.ok(invPiece);
    h.m.disabledBonds = ['investShip', 'visiShip'];
    assert.equal(protectPrtsEnginePieces(h.m, p1, { role: 'hyper' }), 0,
      'protectPrtsEnginePieces skips disabled Array bonds cleanly');
    h.m.disabledBonds = [];

    // 3) Role-specific L6: hyper upgrades L5 -> L6 at R9 with visiShip >= 80 while anchor stays at L5.
    h.toPrep(9);
    h.m.disabledBonds = [];
    p0.lp = 25;
    p0.funds = 30;
    p0.shop.level = 5;
    p0.shop.upgradePrice = 8;
    p1.lp = 25;
    p1.funds = 30;
    p1.shop.level = 5;
    p1.shop.upgradePrice = 8;
    p1.addLayers('visiShip', 90);
    prtsLevelUp(h.m, p0, { role: 'anchor' });
    assert.equal(p0.shop.level, 5, 'anchor holds L5 at R9 when upgradePrice=8');
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 5, 'hyper holds L5 at R9 while investShip is unbanned and inactive');
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.offers = [];
    p1.funds = 30;
    assert.ok(give(h.m, p1, 'chess_char_2_19_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_3_04_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_5_17_a', 'hand'));
    p1.recompute();
    assert.ok(p1.bonds?.investShip?.active, '3 distinct Investor pieces activate investShip');
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    // the hyper seat's human level curve caps R9 at level 4 (level 6 from R13): no fast L6 at R9 any more
    assert.equal(p1.shop.level, 5, 'hyper holds its level at R9 under the human curve cap even with investShip active');

    // 4) Farming lineup, item routing (4_03/4_08/5_02 -> 5_01), and frontOf positional rig (4_25 -> 5_01, 5_11 -> 5_17).
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.botStrategyState = { ...(p1.botStrategyState || {}), prts: { focus: 'lateranoShip', role: 'hyper', foresight: true } };
    const ex = give(h.m, p1, 'chess_char_5_01_a', 'board', legalTileFor(h.m, p1, 'chess_char_5_01_a'));
    const civ = give(h.m, p1, 'chess_char_4_25_a', 'hand');
    const mtn = give(h.m, p1, 'chess_char_5_17_a', 'board', legalTileFor(h.m, p1, 'chess_char_5_17_a'));
    const saria = give(h.m, p1, 'chess_char_5_11_a', 'hand');
    assert.ok(give(h.m, p1, 'chess_char_2_19_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_3_04_a', 'hand'));
    p1.recompute();
    assert.ok(p1.bonds?.investShip?.active, 'investShip must be active for Saria -> Mountain rig');
    assert.ok(ex && civ && mtn && saria);

    const lineup = prtsChooseLineup(h.m, p1);
    const chosenUids = new Set(lineup.set.map((p) => p.uid));
    assert.ok(chosenUids.has(ex.uid) && chosenUids.has(civ.uid) && chosenUids.has(mtn.uid) && chosenUids.has(saria.uid),
      'Hyper farming lineup must deploy 5_01, 4_25, 5_17, and 5_11');

    // Deploy all 4 onto distinct legal tiles before testing rig pairing & item routing.
    for (const u of [civ, saria]) {
      const tile = legalTileFor(h.m, p1, u.id);
      if (tile) p1.move(u.uid, { area: 'board', row: tile[0], col: tile[1] }, 'RIGHT');
    }
    giveItem(h.m, p1, 'chess_item_4_03_e_a', 'hand');
    giveItem(h.m, p1, 'chess_item_5_02_e_a', 'hand');
    equipHyperFarmingItems(h.m, p1);
    assert.deepEqual((ex.items || []).map((it) => it.id).sort(), ['chess_item_4_03_e_a', 'chess_item_5_02_e_a'],
      'equipHyperFarmingItems routes Finite Accelerator & Eternal Ice onto Executor Alter');

    const pairedCount = applyHyperMultiplierRig(h.m, p1);
    assert.ok(pairedCount >= 1, 'applyHyperMultiplierRig pairs multiplier supporters');
    const civLoc = p1.find(civ.uid);
    const exLoc = p1.find(ex.uid);
    const [cr, cc] = parseKey(civLoc.key);
    const [er, ec] = parseKey(exLoc.key);
    const civDir = civLoc.piece?.dir || civ.dir || 'RIGHT';
    const [cfr, cfc] = frontOf(cr, cc, civDir);
    assert.deepEqual([cfr, cfc], [er, ec],
      `Civilight Eterna (${civLoc.key}:${civDir}) must face Executor Alter (${exLoc.key}) [paired=${pairedCount}]`);

    const sariaLoc = p1.find(saria.uid);
    const mtnLoc = p1.find(mtn.uid);
    const [sr, sc] = parseKey(sariaLoc.key);
    const [mr, mc] = parseKey(mtnLoc.key);
    const sariaDir = sariaLoc.piece?.dir || saria.dir || 'RIGHT';
    const [sfr, sfc] = frontOf(sr, sc, sariaDir);
    assert.deepEqual([sfr, sfc], [mr, mc], 'Saria (5_11) faces directly into Mountain (5_17)');

    // 5) scoreCycleShopSlot treats 1g SERVER_GAIN T2 units as self-funding under visiShip >= 150.
    p1.addLayers('visiShip', 80); // now >= 150 and visiShip active via 4_04/5_01:
    give(h.m, p1, 'chess_char_4_04_a', 'hand');
    p1.recompute();
    p1.funds = 1;
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_2_03_a', kind: 'chess', basePrice: 2, frozen: false, sold: false };
    const unitRec = h.m.gd.chess('chess_char_2_03_a');
    if (p1.bonds?.visiShip?.active && (p1.layers?.visiShip || 0) >= 150 && (unitRec?.garrisonIds || []).length) {
      assert.ok(scoreCycleShopSlot(h.m, p1, h.m.gd, p1.shop.slots[0], 1, 5, true) > -1,
        'scores above -1 when a fielded piece gains stacks from obtain/spend and that alliance has room');
      const prevInvLayers = p1.layers?.investShip || 0;
      p1.layers.investShip = 999;
      p1.recompute();
      assert.equal(scoreCycleShopSlot(h.m, p1, h.m.gd, p1.shop.slots[0], 1, 5, true), -1,
        'scores -1 when nothing on the board gains from cycling it');
      p1.layers.investShip = prevInvLayers;
      p1.recompute();
    }

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14E: early R6 bench unchoke (cap 2), multi-copy Swire Alter bank, 6_16/5_12 converters, and visi150 paid-roll uncork', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10002, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const p1 = h.m.order[1];
    h.toPrep(5);
    p1.bandId = 'band_mlyss';
    p1.lp = 28;
    p1.funds = 20;
    h.m.disabledBonds = [];
    // 1) planPrtsPrep defers until R6 (never runs R5).
    assert.equal(planPrtsPrep(h.m, p1, { role: 'hyper' }), null, 'planPrtsPrep must return null at R5');

    // 2) R6 early bench cap (<= 2) expands to up to 5 at R8 and protects multiple Swire Alter copies.
    h.toPrep(6);
    p1.bandId = 'band_mlyss';
    p1.lp = 28;
    p1.funds = 30;
    p1.shop.level = 4;
    h.m.disabledBonds = [];
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);

    const swGolden = give(h.m, p1, 'chess_char_3_04_b', 'hand');
    const swN1 = give(h.m, p1, 'chess_char_3_04_a', 'hand');
    const mtn = give(h.m, p1, 'chess_char_5_17_a', 'hand');
    const tin = give(h.m, p1, 'chess_char_2_19_a', 'hand');
    const ex = give(h.m, p1, 'chess_char_5_01_a', 'hand');
    assert.ok(swGolden && swN1 && mtn && tin && ex);
    const addedR6 = protectPrtsEnginePieces(h.m, p1, { role: 'hyper', force: false });
    assert.equal(addedR6, 0, 'R6 protects 0 engine pieces so bench stays pure high-merge tempo');

    // 3) buyEngineBridgeUnit buys another 3_04 copy at R7 even when owning 3_04_b, and R7 protects <= 2.
    h.toPrep(7);
    p1.bandId = 'band_mlyss';
    p1.lp = 28;
    p1.funds = 30;
    p1.shop.level = 4;
    h.m.disabledBonds = [];
    const addedR7 = protectPrtsEnginePieces(h.m, p1, { role: 'hyper', force: false });
    assert.equal(addedR7, 2, 'R7 protects at most 2 engine pieces so bench keeps merge room');
    p1.sell(tin.uid);
    p1.sell(ex.uid); // >= 7 free hand slots
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_3_04_a', kind: 'chess', basePrice: 3, frozen: false, sold: false };
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), true,
      'hyper buys extra Swire Alter bank copy at R7 even with Golden 3_04_b owned');
    assert.equal(p1.allChess().filter((p) => h.m.gd.baseIdOf(p.id) === 'chess_char_3_04_a').length, 3,
      '3rd Swire Alter bank copy added cleanly');

    // 4) At R8+, protection allows up to 4 assembling bridges (5 when both invest+visi active) and buys 6_16 / 5_12.
    h.toPrep(9);
    p1.bandId = 'band_mlyss';
    p1.lp = 28;
    p1.funds = 40;
    p1.shop.level = 5;
    h.m.disabledBonds = [];
    p1._advisorBought = null;
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1.funds = 40;
    assert.ok(give(h.m, p1, 'chess_char_3_04_b', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_3_04_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_5_17_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_5_01_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_4_25_a', 'hand'));
    const addedR9 = protectPrtsEnginePieces(h.m, p1, { role: 'hyper', force: false });
    assert.equal(addedR9, 4, `R9 assembling protects up to 4 engine pieces (got ${addedR9})`);

    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_6_16_a', kind: 'chess', basePrice: 5, frozen: false, sold: false };
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), true,
      'hyper buys Astgenne Alter (6_16) gold-to-layer converter at R9');
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_5_12_a', kind: 'chess', basePrice: 5, frozen: false, sold: false };
    assert.equal(buyEngineBridgeUnit(h.m, p1, { reserve: 0, role: 'hyper' }), true,
      'hyper buys Dusk (5_12) converter at R9');

    // 5) visi150 paid-roll uncorked even with checkPaidRoll=null and invMul=1, and 1g non-gain buys for 5_17/6_16.
    p1.addLayers('visiShip', 160);
    const ex2 = give(h.m, p1, 'chess_char_4_04_a', 'board', legalTileFor(h.m, p1, 'chess_char_4_04_a'));
    assert.ok(ex2);
    p1.recompute();
    assert.ok(p1.bonds?.visiShip?.active && (p1.layers?.visiShip || 0) >= 150);
    assert.equal(isHotInfinitePaidRoll(h.m, p1, { fallback: () => false }), true,
      'isHotInfinitePaidRoll stays true at visiShip >= 150 without foresight hit');

    p1.funds = 10;
    p1.shop.freeRefreshes = 0;
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_1_01_a', kind: 'chess', basePrice: 2, frozen: false, sold: false }; // 1g non-gain at visi150
    if (p1.priceOf(p1.shop.slots[0]) === 1) {
      assert.ok(scoreCycleShopSlot(h.m, p1, h.m.gd, p1.shop.slots[0], 1, 0, false) > -1,
        'scores above -1 when a fielded piece gains stacks from obtain/spend and that alliance has room');
      const prevInvLayers = p1.layers?.investShip || 0;
      p1.layers.investShip = 999;
      p1.recompute();
      assert.equal(scoreCycleShopSlot(h.m, p1, h.m.gd, p1.shop.slots[0], 1, 0, false), -1,
        'scores -1 when nothing on the board gains from cycling it');
      p1.layers.investShip = prevInvLayers;
      p1.recompute();
    }
    const refBefore = p1.stats?.refreshes || 0;
    p1.shop.slots.fill(null);
    runGen(naturalInfiniteSteps(h.m, p1, { maxActions: 12, reserve: 0, checkPaidRoll: null }));
    assert.ok((p1.stats?.refreshes || 0) > refBefore,
      'naturalInfiniteSteps spins paid refreshes at visiShip >= 150 even with checkPaidRoll: null');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14F: keeps active visiShip/investShip bonds, holds L5 for 3/3 investShip, and snipes 3rd Investor', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10002, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const p1 = h.m.order[1];
    h.toPrep(10);
    p1.bandId = 'band_mlyss';
    p1.lp = 25;
    p1.funds = 40;
    p1.shop.level = 5;
    p1.shop.upgradePrice = 6;
    h.m.disabledBonds = [];
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    p1._advisorBought = null;

    // 1) Active visiShip (>= 150) and active investShip (>= 120) must ALL stay protected against sellJunk & SELL_SINGLES.
    const tin = give(h.m, p1, 'chess_char_2_19_a', 'hand');
    const tin1 = give(h.m, p1, 'chess_char_1_16_a', 'hand');
    const sw = give(h.m, p1, 'chess_char_3_04_a', 'hand');
    const sil = give(h.m, p1, 'chess_char_2_02_a', 'hand');
    const ines = give(h.m, p1, 'chess_char_4_04_a', 'hand');
    assert.ok(tin && tin1 && sw && sil && ines);
    p1.addLayers('visiShip', 165);
    p1.addLayers('investShip', 130);
    p1.recompute();
    assert.ok(p1.bonds?.visiShip?.active && p1.bonds?.investShip?.active);

    protectPrtsEnginePieces(h.m, p1, { role: 'hyper', force: false });
    econ('sellJunk', h.m, p1);
    p1.recompute();
    assert.ok(p1.find(tin1.uid) && p1.find(sil.uid),
      'the native bench sale + protectPrtsEnginePieces must never snap active T1/T2 investShip or visiShip');
    assert.ok(p1.bonds?.visiShip?.active && p1.bonds?.investShip?.active,
      'active visiShip >= 150 and investShip >= 120 must stay active after sellJunk');

    // 2) With investShip at 2/3, hyper holds L5 on foresightSmartLevelSix/prtsLevelUp and snipes/buys the 3rd Investor.
    p1.sell(tin1.uid);
    p1.recompute();
    assert.equal(!!p1.bonds?.investShip?.active, false);
    const lvlBefore = p1.shop.level;
    foresightSmartLevelSix(h.m, p1, { reserve: 0, role: 'hyper' });
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, lvlBefore, 'hyper holds L5 at R10 while investShip is 2/3');

    p1.funds = 25;
    p1.shop.freeRefreshes = 0;
    p1.shop.slots.fill(null);
    p1.shop.slots[0] = { id: 'chess_char_5_17_a', kind: 'chess', basePrice: 4, frozen: false, sold: false };
    runGen(naturalInfiniteSteps(h.m, p1, { maxActions: 5, reserve: 0, checkPaidRoll: () => false }));
    p1.recompute();
    assert.equal(!!p1.bonds?.investShip?.active, true,
      'naturalInfiniteSteps at visi >= 80 buys 3rd investShip base even before investShip is active');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14G: deploys hyper printers on 1-Touch m02, gates cold paid rolls, prevents R10 L6 bankruptcy, and caps bridges', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10035, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;

    // 1) R10 hyper holds L5 when L6 costs 12g out of 14g funds under cold inv(L3) + vis(L4).
    h.toPrep(10);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amedic';
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 25;
    }
    h.m.disabledBonds = [];
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    assert.ok(give(h.m, p1, 'chess_char_3_04_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_2_19_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_5_17_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_2_02_a', 'hand'));
    assert.ok(give(h.m, p1, 'chess_char_4_07_a', 'hand'));
    p1.lp = 22;
    p1.funds = 14;
    p1.shop.level = 5;
    p1.shop.upgradePrice = 12;
    p1.layers.investShip = 3;
    p1.layers.visiShip = 4;
    p1.recompute();
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 5, 'hyper holds L5 at R10 rather than spending 12/14g on an empty L6');

    // 2) isHotInfinitePaidRoll stays false on cold inv:3(L3) + vis:2(L4), turning true only at milestone thresholds.
    assert.equal(isHotInfinitePaidRoll(h.m, p1, { fallback: () => false }), false,
      'cold inv(L3) + vis(L4) must not bypass foresightHasCycleHit');
    p1.addLayers('investShip', 100);
    p1.recompute();
    assert.equal(isHotInfinitePaidRoll(h.m, p1, { fallback: () => false }), true,
      'hot inv(>=100L) enables uncorked paid rolling');

    // 3) PRTS_PLACEMENT.arrangeSteps on 1-Touch non-infection hyper seat deploys Mountain & Astgenne Alter.
    h.toPrep(11);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amedic';
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 25;
    }
    h.m.disabledBonds = [];
    for (const q of [...p1.board.values(), ...p1.hand, ...(p1.temp || [])]) {
      if (q?.kind === 'chess') p1.sell(q.uid);
      else if (q?.kind === 'item') p1.destroy(q.uid);
    }
    p1.hand.fill(null);
    p1.temp.fill(null);
    const fillerBases = ['chess_char_1_08_a', 'chess_char_1_19_a', 'chess_char_1_01_a', 'chess_char_1_18_a',
      'chess_char_2_13_a', 'chess_char_3_04_a', 'chess_char_2_19_a', 'chess_char_3_19_a'];
    for (const b of fillerBases) {
      const tile = legalTileFor(h.m, p1, b);
      assert.ok(give(h.m, p1, b, tile ? 'board' : 'hand', tile));
    }
    const mtn = give(h.m, p1, 'chess_char_5_17_a', 'hand');
    const ast = give(h.m, p1, 'chess_char_6_16_a', 'hand');
    assert.ok(mtn && ast);
    p1.recompute();
    assert.ok(p1.bonds?.investShip?.active, 'investShip active with Mountain + Swire Alter + Tin Man');

    h.m.botRehearsal = 0;
    runGen(PRTS_PLACEMENT.at.arrangeSteps({
      match: h.m,
      player: p1,
      args: [{ final: true }],
      next: () => { throw new Error('1-Touch hyper arrangeSteps must not fall through to legacy'); },
    }));
    const boardUids = new Set([...p1.board.values()].map((p) => p.uid));
    assert.ok(boardUids.has(mtn.uid) && boardUids.has(ast.uid),
      'hyper arrangeSteps deploys Mountain (5_17) and Astgenne Alter (6_16) onto the board');

    // 4) Policy guards enforce R7+ assembly and cap <= 4.
    assert.equal(ROLE_POLICY.hyper.minBridgeRound, 7);
    assert.equal(ROLE_POLICY.hyper.protectEngineMax, 4);

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14H: gates printers by active bonds & Duck Lord, caps excess engine junk, restores anchor foresight, and preserves full-bench swaps', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10035, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;

    const clearSeat = (ps) => {
      ps._advisorBought = null;
      for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
        if (q?.kind === 'chess') ps.sell(q.uid);
        else if (q?.kind === 'item') ps.destroy(q.uid);
      }
      ps.hand.fill(null);
      ps.temp.fill(null);
    };

    // 0) At R8, anchor foresight snipes T3 merges (score=88 >= 85).
    h.toPrep(8);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amedic';
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 26;
    }
    h.m.disabledBonds = [];
    clearSeat(p0);
    p0.lp = 25;
    p0.funds = 25;
    p0.shop.level = 5;
    p0.shop.freeRefreshes = 1;
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { focus: 'sargonShip', role: 'anchor', foresight: true } };
    let t3Hit = null;
    for (let guard = 0; guard < 12 && !t3Hit; guard++) {
      const f = peekFutureShops(h.m, p0, 1);
      const sl = f[0]?.slots.find((s) => s && !s.sold && s.kind === 'chess' && !h.m.gd.isGolden(s.id)
        && (h.m.gd.tierOf(s.id) || 1) === 3);
      if (sl) { t3Hit = sl.id; break; }
      p0.refresh();
      p0.shop.freeRefreshes = 1;
    }
    assert.ok(t3Hit, 'seed offers a T3 future-shop hit within bounded refreshes at R8');
    const t3Base = h.m.gd.baseIdOf(t3Hit);
    assert.ok(give(h.m, p0, t3Hit, 'hand') && give(h.m, p0, t3Hit, 'hand'));
    p0.shop.slots.fill(null);
    runGen(foresightSnipeSteps(h.m, p0, { reserve: 0, role: 'anchor', maxDepth: 3, maxSnipes: 1 }));
    assert.ok(p0.allChess().some((c) => h.m.gd.baseIdOf(c.id) === t3Base && h.m.gd.isGolden(c.id)),
      'anchor foresight snipes T3 merge at R8');

    // 1) Inactive-bond printers (Santalla/Ines/Dusk/Saria) do not displace stronger combat carries,
    //    while active-bond printers are fielded when safe (!duckLord && lp >= 20).
    h.toPrep(9);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amedic';
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 26;
    }
    h.m.disabledBonds = [];
    clearSeat(p1);
    p1.shop.level = 5;
    p1.botStrategyState = { ...(p1.botStrategyState || {}), prts: { focus: 'sargonShip', role: 'hyper', foresight: true } };

    const combatBases = [
      'chess_char_6_05_b',
      'chess_char_6_06_b',
      'chess_char_5_02_b',
      'chess_char_5_18_b',
      'chess_char_6_04_b',
      'chess_char_5_05_b',
      'chess_char_5_13_b',
      'chess_char_6_08_b',
    ];
    const combatUnits = combatBases.map((b, idx) => {
      const tile = idx < 4 ? legalTileFor(h.m, p1, b) : null;
      return give(h.m, p1, b, tile ? 'board' : 'hand', tile);
    });
    assert.ok(combatUnits.every(Boolean));
    const santalla = give(h.m, p1, 'chess_char_5_21_a', 'hand'); // visiShip (inactive 1/2)
    const ines = give(h.m, p1, 'chess_char_4_04_a', 'hand'); // visiShip + raidShip (inactive)
    const dusk = give(h.m, p1, 'chess_char_5_12_a', 'hand'); // yanShip + arcaneShip (inactive)
    const saria = give(h.m, p1, 'chess_char_5_11_a', 'hand'); // steadShip + soloShip
    assert.ok(santalla && ines && dusk && saria);
    p1.recompute();

    // Remove Ines so visiShip is inactive when checking Santalla + Dusk + Saria against golden combat core.
    p1.sell(ines.uid);
    p1.recompute();
    assert.equal(!!p1.bonds?.visiShip?.active, false, 'visiShip must be inactive with only Santalla');
    const chosenInactive = prtsChooseLineup(h.m, p1).set;
    const inactiveSet = new Set(chosenInactive.map((p) => p.uid));
    assert.equal(inactiveSet.has(dusk.uid), false, 'inactive-bond Dusk must not outrank stronger combat units');
    assert.equal(inactiveSet.has(saria.uid), false, 'Saria without active prep-end printer must not be forced onto board');

    // Now activate visiShip via Santalla + Ines (safe LP, no Duck Lord): Santalla & Saria both deploy.
    const ines2 = give(h.m, p1, 'chess_char_4_04_a', 'hand');
    assert.ok(ines2);
    p1.recompute();
    assert.equal(!!p1.bonds?.visiShip?.active, true, 'visiShip active with Santalla + Ines');
    const chosenActive = prtsChooseLineup(h.m, p1).set;
    const activeSet = new Set(chosenActive.map((p) => p.uid));
    assert.ok(activeSet.has(santalla.uid) && activeSet.has(saria.uid),
      'active visiShip deploys Santalla and Saria when safe');

    // 2) On Duck Lord lobby, PRTS_PLACEMENT skips isHyperNormalArrange and applyHyperMultiplierRig skips Saria.
    p0.bandId = 'band_ducklord';
    // (PRTS split) the combat arrangement is PRTS's own default (or sustain) path now, never legacy's
    const duckTrace = [];
    h.m._prtsTrace = duckTrace;
    try {
      runGen(PRTS_PLACEMENT.at.arrangeSteps({
        match: h.m,
        player: p1,
        args: [{ final: true }],
        next: () => assert.fail('the arrangement never falls through'),
      }));
    } finally {
      h.m._prtsTrace = null;
    }
    const duckPath = duckTrace.find((e) => e.k === 'arrange')?.path;
    assert.ok(duckPath && duckPath !== 'hyper', `Duck Lord lobby skips the hyper rig arrangement (path ${duckPath})`);
    assert.equal(applyHyperMultiplierRig(h.m, p1), 0, 'Duck Lord lobby skips Saria/Civilight rig rearrange');

    // Restore non-Duck lobby for steps 3-5.
    p0.bandId = 'band_justin';

    // 3) prtsSellJunk sells redundant normal Silence (2_02_a) when Golden 2_02_b is already on board
    //    instead of locking duplicate visiShip junk under keepHyperRig.
    clearSeat(p1);
    p1.funds = 25;
    p1.shop.level = 5;
    for (const b of [
      'chess_char_2_02_b', 'chess_char_4_04_a', 'chess_char_6_05_b', 'chess_char_6_06_b',
      'chess_char_5_02_b', 'chess_char_5_18_b', 'chess_char_6_04_b', 'chess_char_5_05_b',
    ]) {
      const tile = legalTileFor(h.m, p1, b);
      assert.ok(give(h.m, p1, b, tile ? 'board' : 'hand', tile));
    }
    const extraSilence = give(h.m, p1, 'chess_char_2_02_a', 'hand');
    assert.ok(extraSilence);
    extraSilence.boughtRound = h.m.round - 2;
    p1.recompute();
    assert.ok(p1.bonds?.visiShip?.active, 'visiShip active with Golden Silence + Ines');
    prtsSellJunk(h.m, p1);
    assert.equal(p1.find(extraSilence.uid), null,
      'prtsSellJunk sells duplicate normal T2 visiShip piece instead of hoarding under keepHyperRig');

    // 4) Anchor foresight snipes R9+ T6 focus pieces (score=92) instead of dropping < 85.
    clearSeat(p0);
    p0.lp = 25;
    p0.funds = 30;
    p0.shop.level = 6;
    p0.shop.freeRefreshes = 0;
    let t6Hit = null;
    for (let guard = 0; guard < 30 && !t6Hit; guard++) {
      const f = peekFutureShops(h.m, p0, 1);
      const sl = f[0]?.slots.find((s) => s && !s.sold && s.kind === 'chess' && !h.m.gd.isGolden(s.id)
        && (h.m.gd.tierOf(s.id) || 1) >= 6 && (h.m.gd.chess(s.id)?.bonds || []).length > 0);
      if (sl) { t6Hit = sl.id; break; }
      p0.refresh();
      p0.funds = 30;
    }
    assert.ok(t6Hit, 'seed offers a T6 focus candidate in future shop');
    const t6Bond = h.m.gd.chess(t6Hit).bonds[0];
    p0.botStrategyState = { ...(p0.botStrategyState || {}), prts: { focus: t6Bond, role: 'anchor', foresight: true } };
    p0.shop.slots.fill(null);
    p0.funds = 30;
    runGen(foresightSnipeSteps(h.m, p0, { reserve: 0, role: 'anchor', maxDepth: 3, maxSnipes: 1 }));
    assert.ok(p0.allChess().some((c) => c.id === t6Hit),
      'anchor foresight snipes T6 focus unit at R9 instead of dropping < 85');

    // 5) prtsNormalSustainArrangeSteps with a full bench (0 free hand slots) swaps without selling board pieces.
    clearSeat(p1);
    p1.funds = 0;
    p1.shop.level = 5;
    p1.botStrategyState = { ...(p1.botStrategyState || {}), prts: { focus: 'sargonShip', role: 'hyper', foresight: true } };
    const fillerBoard = give(h.m, p1, 'chess_char_1_01_a', 'board', legalTileFor(h.m, p1, 'chess_char_1_01_a'));
    assert.ok(fillerBoard);
    for (let i = 0; i < combatBases.length; i++) {
      const tile = i < 3 ? legalTileFor(h.m, p1, combatBases[i]) : null;
      assert.ok(give(h.m, p1, combatBases[i], tile ? 'board' : 'hand', tile));
    }
    const handFillers = ['chess_char_1_02_a', 'chess_char_1_03_a', 'chess_char_1_04_a',
      'chess_char_1_08_a', 'chess_char_1_18_a', 'chess_char_1_19_a'];
    for (const fb of handFillers) {
      if (!p1.hand.some((x) => !x)) break;
      assert.ok(give(h.m, p1, fb, 'hand'));
    }
    assert.equal(p1.hand.filter((x) => !x).length, 0, 'bench must be completely full before arrange');
    h.m.botRehearsal = 0;
    runGen(prtsNormalSustainArrangeSteps(h.m, p1, { final: true }));
    assert.ok(p1.find(fillerBoard.uid),
      'prtsNormalSustainArrangeSteps must swap off non-chosen board unit without selling it on full bench');
    assert.equal(p1.find(fillerBoard.uid).area, 'hand',
      'displaced non-chosen board unit ends up in hand after full-bench swap');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14I: unifies hyper seat order, unblocks L6/paid-roll snipes, enables 1-Touch boss_2 decoy, and drops banned focus', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10044, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const [p0, p1, p2, p3] = h.m.order;

    const clearSeat = (ps) => {
      ps._advisorBought = null;
      ps.offers = [];
      for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
        if (q?.kind === 'chess') ps.sell(q.uid);
        else if (q?.kind === 'item') ps.destroy(q.uid);
      }
      ps.hand.fill(null);
      ps.temp.fill(null);
    };

    // 1) isDesignatedEngineSeat agrees with prtsRoleOf/HYPER_BAND_ORDER and blocks anchor hand-engine locking.
    h.toPrep(8);
    p0.bandId = 'band_justin';
    p1.bandId = 'band_duyaoy';
    p2.bandId = 'band_sciurus';
    p3.bandId = 'band_amedic';
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 26;
      clearSeat(mate);
      mate.botStrategyState = { prts: {} };
    }
    h.m.disabledBonds = [];
    // (playbook DR3b) one carry-suited hyper beside Touch (Du Yaoye 73); Justin Jr. 50 and Sciurus anchor
    assert.equal(prtsRoleOf(h.m, p0), 'anchor');
    assert.equal(prtsRoleOf(h.m, p1), 'hyper');
    assert.equal(prtsRoleOf(h.m, p2), 'anchor');
    assert.equal(isDesignatedEngineSeat(h.m, p0), false, 'band_justin anchors under DR3b');
    assert.equal(isDesignatedEngineSeat(h.m, p1), true, 'the hyper seat is an engine seat');
    assert.equal(isDesignatedEngineSeat(h.m, p2), false, 'the anchor is no engine seat');
    const bridgeRec = h.m.gd.chess('chess_char_1_11_a');
    assert.ok(neededHandEngineBonds(h.m, p1, bridgeRec).length >= 2);
    assert.deepEqual(neededHandEngineBonds(h.m, p0, bridgeRec), [], 'anchor seat must not lock hand engine bridges');
    assert.deepEqual(neededHandEngineBonds(h.m, p2, bridgeRec), [], 'anchor seat must not lock hand engine bridges');

    // 2) foresightSnipeSteps triggers on a 1-paid-refresh R8 anchor T3 merge (score 88, net 84 >= 82).
    p1.funds = 25;
    p1.shop.level = 5;
    p1.shop.freeRefreshes = 0;
    p1.botStrategyState = { prts: { focus: 'sargonShip', role: 'anchor', foresight: true } };
    // band_duyaoy replaces a shop slot on the first 2 manual refreshes of a round (bands/meta.js
    // band_first_self_refresh_present_char), which no peek sees: spend them first, whatever the seat's own prep did
    for (let burn = 0; burn < 2; burn++) {
      p1.shop.freeRefreshes = 1;
      p1.refresh();
    }
    // the two copies given below leave the copy-weighted pool: keep a T3 hit the snipe's own peek still shows
    let t3Hit = null;
    for (let guard = 0; guard < 12 && !t3Hit; guard++) {
      const f = peekFutureShops(h.m, p1, 1);
      const sl = f[0]?.slots.find((s) => s && !s.sold && s.kind === 'chess' && !h.m.gd.isGolden(s.id)
        && (h.m.gd.tierOf(s.id) || 1) === 3);
      if (sl) {
        const copies = [give(h.m, p1, sl.id, 'hand'), give(h.m, p1, sl.id, 'hand')];
        if ((peekFutureShops(h.m, p1, 1)[0]?.slots || []).some((s) => s && s.id === sl.id)) {
          t3Hit = sl.id;
          break;
        }
        for (const q of copies) p1.sell(q.uid);
      }
      p1.shop.freeRefreshes = 1;
      p1.refresh();
    }
    assert.ok(t3Hit, 'seed offers a T3 hit at step 1');
    p1.shop.freeRefreshes = 0;
    p1.funds = 25;
    const t3Base = h.m.gd.baseIdOf(t3Hit);
    assert.equal(p1.hand.filter((q) => q && q.id === t3Hit).length, 2, 'the T3 pair sits in the hand');
    p1.shop.slots.fill(null);
    runGen(foresightSnipeSteps(h.m, p1, { reserve: 0, role: 'anchor', maxDepth: 3, maxSnipes: 1 }));
    assert.ok(p1.allChess().some((c) => h.m.gd.baseIdOf(c.id) === t3Base && h.m.gd.isGolden(c.id)),
      'anchor foresight executes 1-paid-refresh T3 merge snipe (net 84 >= 82)');

    // 3) syncPrtsState rejects a banned bond present in Array m.disabledBonds (e.g. siracusaShip on seed 10044).
    h.m.disabledBonds = ['siracusaShip'];
    p1.botStrategyState = { prts: { focus: 'siracusaShip' } };
    const stSynced = syncPrtsState(h.m, p1);
    assert.notEqual(stSynced.focus, 'siracusaShip', 'syncPrtsState must never keep a banned bond in st.focus');
    h.m.disabledBonds = [];

    // 4) prtsLevelUp unblocks L5 -> L6 at R11 with a T6 pair and at R12 for hyper even without investShip.
    h.toPrep(11);
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 22;
      clearSeat(mate);
    }
    p2.bandId = 'band_sciurus';
    p2.shop.level = 5;
    p2.shop.upgradePrice = 10;
    p2.funds = 12;
    const fillers = ['chess_char_1_01_a', 'chess_char_1_02_a', 'chess_char_1_03_a',
      'chess_char_1_04_a', 'chess_char_1_08_a'];
    for (const fb of fillers) {
      const tile = legalTileFor(h.m, p2, fb);
      assert.ok(give(h.m, p2, fb, tile ? 'board' : 'hand', tile));
    }
    const t6Id = [...h.m.pool.entries.keys()].find((id) => {
      const c = h.m.gd.chess(id);
      return c && !h.m.gd.isGolden(id) && !c.diyFor && (c.tier || 1) >= 6;
    });
    assert.ok(t6Id && give(h.m, p2, t6Id, 'hand') && give(h.m, p2, t6Id, 'hand'));
    prtsLevelUp(h.m, p2, { role: 'anchor' });
    assert.equal(p2.shop.level, 6, 'anchor holding a T6 pair at R11 upgrades L5 -> L6 at price 10');

    h.toPrep(12);
    for (const mate of [p0, p1, p2, p3]) {
      mate.alive = true;
      mate.lp = 22;
      clearSeat(mate);
    }
    p0.bandId = 'band_justin';
    p0.shop.level = 5;
    p0.shop.upgradePrice = 10;
    p0.funds = 12;
    for (const b of [
      'chess_char_6_05_b', 'chess_char_6_06_b', 'chess_char_5_02_b', 'chess_char_5_18_b',
      'chess_char_1_01_a', 'chess_char_1_02_a', 'chess_char_1_03_a',
    ]) {
      const tile = legalTileFor(h.m, p0, b);
      assert.ok(give(h.m, p0, b, tile ? 'board' : 'hand', tile));
    }
    p0.recompute();
    assert.equal(!!p0.bonds?.investShip?.active, false);
    prtsLevelUp(h.m, p0, { role: 'hyper' });
    // the hyper seat's human level curve caps R12 at level 5; the same board unlocks L6 from R13
    assert.equal(p0.shop.level, 5, 'hyper with 3 elites holds L5 at R12 under the human curve cap');
    h.m.round = 13;
    prtsLevelUp(h.m, p0, { role: 'hyper' });
    h.m.round = 12;
    assert.equal(p0.shop.level, 6, 'hyper with 3 elites at R13 unlocks L6 even if investShip never activated');

    // 5) 1-Touch R14 boss_2 runs prtsHiddenCoreArrangeSteps instead of falling through to legacy.
    h.toPrep(14);
    p3.bandId = 'band_amedic';
    h.m.bossId = 'boss_2';
    h.m.wave = null;
    h.m.botRehearsal = 6;
    let fellThrough = false;
    runGen(PRTS_PLACEMENT.at.arrangeSteps({
      match: h.m,
      player: p0,
      args: [{ final: true }],
      next: function* nextStub() {
        fellThrough = true;
        yield;
      },
    }));
    assert.equal(fellThrough, false, '1-Touch R14 boss_2 must run prtsHiddenCoreArrangeSteps decoy rehearsal');

    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14J: hyper seat follows the human level curve as a cap, assembles Investor from rewards and the shop, and keeps its members', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10002, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    const gd = h.m.gd;
    const [p0, p1] = h.m.order;
    const TIN_MAN = 'chess_char_1_16_a';
    const SWIRE = 'chess_char_3_04_a';
    const SILVERASH = 'chess_char_5_14_a';
    const MOUNTAIN = 'chess_char_5_17_a';
    const isMember = (id) => (gd.chess(id)?.bonds || []).includes('investShip');
    assert.ok([TIN_MAN, SWIRE, SILVERASH, MOUNTAIN].every(isMember), 'the four Investor members per the bond data');
    const plainOf = (tier) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier && !gd.isGolden(id)
      && !isMember(id) && !gd.chess(id)?.diyFor && h.m.pool.left(gd.baseIdOf(id)) >= 3);
    const clearSeat = (ps) => {
      ps._advisorBought = null;
      ps._botSelf = null;
      for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
        if (q?.kind === 'chess') ps.sell(q.uid);
        else if (q?.kind === 'item') ps.destroy(q.uid);
      }
      ps.hand.fill(null);
      ps.temp.fill(null);
      ps.offers = [];
    };
    const setUp = (round) => {
      h.m.round = round;
      h.m.disabledBonds = [];
      p0.bandId = 'band_justin';
      p1.bandId = 'band_mlyss';
      for (const mate of h.m.order) {
        mate.alive = true;
        mate.lp = 25;
        clearSeat(mate);
      }
      p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
      p1.botStrategyState = { prts: { role: 'hyper', foresight: true } };
    };

    h.toPrep(9);
    setUp(9);
    assert.equal(prtsRoleOf(h.m, p1), 'hyper', 'band_mlyss takes the designated hyper seat');
    assert.equal(prtsRoleOf(h.m, p0), 'anchor');

    // 1) Level cap: the human curve (R3 2, R4-R5 3, R6-R9 4, R10-R12 5, R13+ 6) on the Investor hyper seat.
    assert.deepEqual([3, 4, 6, 9, 10, 12, 13].map((r) => {
      h.m.round = r;
      return hyperLevelCapOf(h.m, p1, 'hyper');
    }), [2, 3, 4, 4, 5, 5, 6]);
    h.m.round = 9;
    assert.equal(hyperLevelCapOf(h.m, p0, 'anchor'), Infinity, 'anchor has no level cap');
    p1.shop.level = 4;
    p1.shop.upgradePrice = 5;
    p1.funds = 60;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 4, 'R9 hyper with 60 funds stays at level 4');
    econ('levelUp', h.m, p1, [{ spare: true }]);
    assert.equal(p1.shop.level, 4, 'the prep level-up owner respects the cap too');
    p1.shop.upgradePrice = 0;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 5, 'a free level-up is still taken');
    assert.equal(prtsLevelUpAllowed(h.m, p1, 'hyper'), false);
    assert.equal(foresightSmartLevelSix(h.m, p1, { reserve: 0, role: 'hyper' }), false, 'no foresight L6 at R9');

    h.m.round = 10;
    p1.shop.level = 4;
    p1.shop.upgradePrice = 5;
    p1.funds = 60;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 5, 'R10 hyper reaches level 5 and stops there');

    h.m.round = 12;
    p1.shop.upgradePrice = 4;
    p1.funds = 60;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 5, 'no level 6 before R13');
    h.m.round = 13;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.equal(p1.shop.level, 6, 'R13 hyper may take level 6');

    // Investor banned: the hyper seat keeps the old targets and has no cap.
    h.m.round = 9;
    h.m.disabledBonds = ['investShip'];
    assert.equal(effectivePrtsRole(h.m, p1, { rawRole: 'hyper' }), 'hyper', 'visiShip keeps the seat hyper');
    assert.equal(hyperLevelCapOf(h.m, p1, 'hyper'), Infinity);
    assert.deepEqual(levelTargetsOf(h.m, p1, 'hyper'), ROLE_POLICY.anchor.levelTargets);
    p1.shop.level = 4;
    p1.shop.upgradePrice = 5;
    p1.funds = 60;
    prtsLevelUp(h.m, p1, { role: 'hyper' });
    assert.ok(p1.shop.level >= 5, 'banned Investor: R9 hyper levels past 4 as before');
    h.m.disabledBonds = [];

    // Anchor: no cap; the levelUp owner levels it natively below level 5 too (PRTS split: no legacy levelling).
    p0.shop.level = 4;
    p0.shop.upgradePrice = 5;
    p0.funds = 60;
    econ('levelUp', h.m, p0);
    assert.equal(p0.shop.level, 5, 'anchor reaches level 5 at R9 through its own level-up');

    // 2) Merge rewards: a missing Investor member is picked (the higher tier first); owned members score normally.
    setUp(9);
    give(h.m, p1, TIN_MAN, 'hand');
    give(h.m, p1, SWIRE, 'hand');
    const [plain5] = plainOf(5);
    const [plain3] = plainOf(3);
    assert.ok(plain5 && plain3);
    const offer = p1.pushRewardOffer('merge', { ids: [plain5, SILVERASH, plain3] });
    assert.equal(investorOfferPick(h.m, p1, offer), 1, 'the missing Investor member is the pick');
    assert.equal(investorOfferPick(h.m, p0, offer, 'anchor'), -1, 'anchors keep their own offer scoring');
    prtsTakeOffers(h.m, p1);
    assert.ok(p1.allChess().some((q) => gd.baseIdOf(q.id) === gd.baseIdOf(SILVERASH)), 'SilverAsh taken');
    assert.ok(p1.bonds?.investShip?.active, 'three distinct members activate Investor');
    const ownedOffer = p1.pushRewardOffer('merge', { ids: [plain5, TIN_MAN, plain3] });
    assert.equal(investorOfferPick(h.m, p1, ownedOffer), -1, 'owned member / active Investor: normal scoring');
    p1.offers = [];

    setUp(9);
    give(h.m, p1, TIN_MAN, 'hand');
    const twoMembers = p1.pushRewardOffer('merge', { ids: [SWIRE, plain5, MOUNTAIN] });
    assert.equal(investorOfferPick(h.m, p1, twoMembers), 2, 'two missing members: the higher tier one');
    const tinOnly = p1.pushRewardOffer('merge', { ids: [TIN_MAN, plain5, plain3] });
    assert.equal(investorOfferPick(h.m, p1, tinOnly), -1, 'a member the seat owns is not forced');
    p1.offers = [];

    // 3) Shop: from R4, below the old bridge gates (R7 / level 4), one copy of each missing member.
    setUp(5);
    p1.shop.level = 3;
    p1.funds = 10;
    give(h.m, p1, TIN_MAN, 'hand');
    assert.equal(canHoldEngineBridges(h.m, p1, { role: 'hyper', forBuy: true }), false, 'the bridge gates stay closed at R5 L3');
    const shopSlot = (id) => ({ id, kind: 'chess', basePrice: gd.chessPrice(id), frozen: false, sold: false });
    p1.shop.slots = [shopSlot(plain3), shopSlot(TIN_MAN), shopSlot(SWIRE), null, null];
    // the assembly step the fill pass opens with (the rest of the pass is PRTS's own loop since the split, which may
    // still buy a second Tin Man as an ordinary pair)
    assert.equal(buyInvestorMembersFirst(h.m, p1, { reserve: 0 }), 1);
    assert.equal(p1.allChess().filter((q) => gd.baseIdOf(q.id) === gd.baseIdOf(SWIRE)).length, 1, 'R5 buys the missing Swire');
    assert.equal(p1.allChess().filter((q) => gd.baseIdOf(q.id) === gd.baseIdOf(TIN_MAN)).length, 1, 'no second Tin Man');
    p1.shop.slots = [shopSlot(SWIRE), null, null, null, null];
    assert.equal(buyMissingInvestorMember(h.m, p1, { reserve: 0 }), false, 'never a second copy of an owned member');
    h.m.round = 3;
    p1.shop.slots = [shopSlot(MOUNTAIN), null, null, null, null];
    p1.funds = 10;
    assert.equal(buyMissingInvestorMember(h.m, p1, { reserve: 0 }), false, 'not before R4');
    h.m.round = 5;
    p0.shop.slots = [shopSlot(SWIRE), null, null, null, null];
    p0.funds = 10;
    assert.equal(buyMissingInvestorMember(h.m, p0, { reserve: 0 }), false, 'anchors do not assemble Investor');

    // 4) Keep: a benched member survives every sale routine, before and after Investor turns active.
    setUp(10);
    const tin = give(h.m, p1, TIN_MAN, 'hand');
    const swire = give(h.m, p1, SWIRE, 'hand');
    for (const id of plainOf(1).slice(0, 4)) give(h.m, p1, id, 'hand');
    assert.ok(investorKeepUids(h.m, p1).has(tin.uid) && investorKeepUids(h.m, p1).has(swire.uid));
    const sellRoutines = () => {
      prtsSellJunk(h.m, p1);
      prtsNativeSellJunk(h.m, p1, { role: 'anchor', maxSingleTier: 2, singleFromRound: 8 });
      p1._advisorBought = null;
      econ('sellJunk', h.m, p1, [], { foresight: false });
    };
    sellRoutines();
    assert.ok(p1.find(tin.uid) && p1.find(swire.uid), 'members kept while Investor is inactive');

    // a full hand making room for a reward sells something else
    for (const id of plainOf(1).concat(plainOf(2))) {
      if (p1.hand.every(Boolean)) break;
      give(h.m, p1, id, 'hand');
    }
    assert.ok(p1.hand.every(Boolean), 'hand is full');
    p1.pushRewardOffer('merge', { ids: [plain5, plain3] });
    prtsTakeOffers(h.m, p1);
    assert.ok(p1.find(tin.uid) && p1.find(swire.uid), 'the reward hand-shed keeps the members');

    const spare = p1.hand.find((q) => q && !isMember(q.id));
    if (p1.hand.every(Boolean) && spare) p1.sell(spare.uid);
    const ash = give(h.m, p1, SILVERASH, 'hand');
    assert.ok(p1.bonds?.investShip?.active, 'Investor active');
    sellRoutines();
    assert.ok(p1.find(tin.uid) && p1.find(swire.uid) && p1.find(ash.uid), 'the three that keep Investor active stay');
    assert.equal(protectInvestorMembers(h.m, p0), 0, 'anchors get no Investor protection');

    // anchor seats still shed a lone T1 Tin Man (the native bench sale's single shed, from R9)
    const anchorTin = give(h.m, p0, TIN_MAN, 'hand');
    econ('sellJunk', h.m, p0);
    assert.equal(p0.find(anchorTin.uid), null, 'anchor sells its lone T1 Tin Man single');
  } finally {
    h.m.dispose();
  }
});

/** Stage 14J follow-up fixture: seat 0 anchor (band_justin), seat 1 the designated hyper seat (band_mlyss). */
function investorSeats(seed) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  const gd = h.m.gd;
  const [p0, p1] = h.m.order;
  const ids = {
    TIN_MAN: 'chess_char_1_16_a',
    SWIRE: 'chess_char_3_04_a',
    SILVERASH: 'chess_char_5_14_a',
  };
  const isMember = (id) => (gd.chess(id)?.bonds || []).includes('investShip');
  const plainOf = (tier) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier && !gd.isGolden(id)
    && !isMember(id) && !gd.chess(id)?.diyFor && h.m.pool.left(gd.baseIdOf(id)) >= 3);
  const shopSlot = (id) => (id ? { id, kind: 'chess', basePrice: gd.chessPrice(id), frozen: false, sold: false } : null);
  const owns = (ps, id) => ps.allChess().some((q) => gd.baseIdOf(q.id) === gd.baseIdOf(id));
  // the shop keeps its layout's slot count (chess slots first; the equipment slot stays empty)
  const setShop = (ps, ...chessIds) => {
    ps.shop.slots = ps.shop.slots.map((_, i) => shopSlot(chessIds[i] ?? null));
  };
  const setUp = (round) => {
    h.m.round = round;
    h.m.disabledBonds = [];
    p0.bandId = 'band_justin';
    p1.bandId = 'band_mlyss';
    for (const mate of h.m.order) {
      mate.alive = true;
      mate.lp = 25;
      mate._advisorBought = null;
      mate._botSelf = null;
      for (const q of [...mate.board.values(), ...mate.hand, ...(mate.temp || [])]) {
        if (q?.kind === 'chess') mate.sell(q.uid);
        else if (q?.kind === 'item') mate.destroy(q.uid);
      }
      mate.hand.fill(null);
      mate.temp.fill(null);
      mate.offers = [];
      mate.shop.freeRefreshes = 0;
      mate.shop.frozen = false;
    }
    p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
    p1.botStrategyState = { prts: { role: 'hyper', foresight: true } };
  };
  return { h, gd, p0, p1, ids, isMember, plainOf, setShop, owns, setUp };
}

test('Stage 14J follow-up: a hyper seat demoted by low LP keeps assembling Investor by its designated role', () => {
  const { h, gd, p0, p1, ids, plainOf, setShop, owns, setUp } = investorSeats(10002);
  try {
    h.toPrep(9);
    setUp(9);
    p1.lp = 10;
    assert.equal(effectivePrtsRole(h.m, p1), 'anchor', 'LP 10 demotes the hyper seat to anchor play');
    assert.equal(designatedPrtsRole(h.m, p1), 'hyper', 'its designated role stays hyper');

    // the planner's shadow syncs with the effective role as its stance; the designated role survives it
    syncPrtsState(h.m, p1, { stance: 'auto', foresight: false });
    h.m._botPrtsPlanning = true;
    try {
      syncPrtsState(h.m, p1, { stance: 'anchor', foresight: false });
      assert.equal(p1.botStrategyState.prts.role, 'anchor');
      assert.equal(designatedPrtsRole(h.m, p1), 'hyper', 'a shadow sync keeps the designated role');
    } finally {
      delete h.m._botPrtsPlanning;
    }

    // offer: the missing member is taken through the takeOffers hook
    give(h.m, p1, ids.TIN_MAN, 'hand');
    const [plain5] = plainOf(5);
    const [plain3] = plainOf(3);
    const offer = p1.pushRewardOffer('merge', { ids: [plain5, ids.SILVERASH, plain3] });
    assert.equal(investorOfferPick(h.m, p1, offer), 1, 'the demoted seat still picks the missing member');
    econ('takeOffers', h.m, p1, [], { foresight: false });
    assert.ok(owns(p1, ids.SILVERASH), 'SilverAsh taken from the offer');

    // shop: the demoted seat buys the missing member
    p1.funds = 10;
    setShop(p1, plain3, ids.SWIRE);
    assert.equal(buyInvestorMembersFirst(h.m, p1, { reserve: 0 }), 1, 'the demoted seat buys Swire');
    assert.ok(p1.bonds?.investShip?.active, 'three distinct members activate Investor');

    // keep: no sale routine sells the members while the seat is demoted
    for (const id of plainOf(1).slice(0, 4)) give(h.m, p1, id, 'hand');
    const members = p1.allChess().filter((q) => (gd.chess(q.id)?.bonds || []).includes('investShip'));
    assert.equal(members.length, 3);
    prtsSellJunk(h.m, p1);
    prtsNativeSellJunk(h.m, p1, { role: 'anchor', maxSingleTier: 2, singleFromRound: 8 });
    econ('sellJunk', h.m, p1, [], { foresight: false });
    assert.ok(members.every((q) => p1.find(q.uid)), 'the demoted seat keeps every member');

    // anchors and a match that bans Investor: unchanged
    p0.lp = 10;
    give(h.m, p0, ids.TIN_MAN, 'hand');
    p0.funds = 10;
    setShop(p0, ids.SWIRE);
    assert.equal(buyInvestorMembersFirst(h.m, p0, { reserve: 0 }), 0, 'anchors buy no member');
    assert.equal(investorOfferPick(h.m, p0, offer), -1);
    setUp(9);
    p1.lp = 10;
    h.m.disabledBonds = ['investShip'];
    give(h.m, p1, ids.TIN_MAN, 'hand');
    p1.funds = 10;
    setShop(p1, ids.SWIRE);
    assert.equal(buyInvestorMembersFirst(h.m, p1, { reserve: 0 }), 0, 'Investor banned: no assembly');
    assert.equal(investorKeepUids(h.m, p1).size, 0);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14J follow-up: a member a refresh shows inside a buy loop is bought before the next refresh, a full hand makes room', () => {
  const { h, p0, p1, ids, plainOf, setShop, owns, setUp } = investorSeats(10001);
  try {
    h.toPrep(8);

    // (b) the fill pass (PRTS's own loop since the split; no legacy loop to step through): the missing member the shop
    // shows is bought first, on the designated hyper seat only
    const [plain3] = plainOf(3);
    setUp(8);
    give(h.m, p1, ids.TIN_MAN, 'hand');
    p1.funds = 4;
    setShop(p1, plain3, plain3, ids.SWIRE);
    runGen(econ('buyLoopSteps', h.m, p1, [{ fillOnly: true, maxRefreshes: 0 }], { foresight: false }));
    assert.equal(owns(p1, ids.SWIRE), true, 'the fill pass buys the missing Swire');
    give(h.m, p0, ids.TIN_MAN, 'hand');
    p0.funds = 4;
    setShop(p0, plain3, plain3, ids.SWIRE);
    assert.equal(buyInvestorMembersFirst(h.m, p0, { reserve: 0 }), 0, 'the anchor seat assembles no member');

    // the generic wrapper behind every refreshing loop: checks before the first step and after each yield
    setUp(8);
    give(h.m, p1, ids.TIN_MAN, 'hand');
    p1.funds = 4;
    setShop(p1);
    const seen = [];
    function* refreshes() {
      setShop(p1, ids.SWIRE);
      yield 'a';
      seen.push(owns(p1, ids.SWIRE));
      return 'done';
    }
    const gen = investorFirstSteps(h.m, p1, refreshes(), { reserve: 0 });
    const yielded = [];
    let step = gen.next();
    while (!step.done) {
      yielded.push(step.value);
      step = gen.next();
    }
    assert.deepEqual(yielded, ['a'], 'the wrapper yields exactly what the loop yields');
    assert.equal(step.value, 'done');
    assert.deepEqual(seen, [true]);

    // spend-down: the member the shop shows is bought before legacy's rule refreshes the leftover funds
    setUp(8);
    give(h.m, p1, ids.TIN_MAN, 'hand');
    p1.funds = 4;
    setShop(p1, ids.SWIRE);
    assert.equal(prtsInvestorSpendDown(h.m, p1), true);
    assert.ok(owns(p1, ids.SWIRE), 'spend-down buys Swire first');
    assert.equal(prtsInvestorSpendDown(h.m, p0), false, 'anchors keep their own spend-down');

    // (c) a full hand sells its weakest unprotected piece to make room
    setUp(8);
    const tin = give(h.m, p1, ids.TIN_MAN, 'hand');
    for (const id of plainOf(1).concat(plainOf(2))) {
      if (p1.hand.every(Boolean)) break;
      give(h.m, p1, id, 'hand');
    }
    assert.ok(p1.hand.every(Boolean), 'hand is full');
    p1.funds = 4;
    setShop(p1, ids.SWIRE);
    assert.equal(buyMissingInvestorMember(h.m, p1, { reserve: 0 }), false, 'the primitive refuses a full hand');
    assert.equal(buyInvestorMembersFirst(h.m, p1, { reserve: 0 }), 1, 'the full hand makes room and buys');
    assert.ok(owns(p1, ids.SWIRE) && p1.find(tin.uid), 'Swire bought, Tin Man kept');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('Stage 14J follow-up: a free board slot takes a benched Investor member, never displacing a deployed piece', () => {
  const { h, gd, p0, p1, ids, isMember, plainOf, setUp } = investorSeats(10002);
  try {
    h.toPrep(9);
    setUp(9);
    const fillBoard = (ps, n) => {
      const placed = [];
      for (const id of plainOf(2).concat(plainOf(3))) {
        if (placed.length >= n) break;
        const at = legalTileFor(h.m, ps, id);
        if (at) placed.push(give(h.m, ps, id, 'board', at));
      }
      assert.equal(placed.length, n);
      return placed;
    };
    const boardSig = (ps) => [...ps.board].filter(([, q]) => q.kind === 'chess').map(([k, q]) => `${k}:${q.uid}`).sort();

    // one free slot, two benched members: the higher tier one (Swire) takes it, the rest of the board stays
    fillBoard(p1, p1.deployCap - 1);
    const tin = give(h.m, p1, ids.TIN_MAN, 'hand');
    const swire = give(h.m, p1, ids.SWIRE, 'hand');
    const before = boardSig(p1);
    assert.equal(deployBenchedInvestorMembers(h.m, p1), 1);
    assert.equal(p1.find(swire.uid)?.area, 'board', 'Swire fills the free slot');
    assert.equal(p1.find(tin.uid)?.area, 'hand', 'no slot left for Tin Man');
    const after = boardSig(p1);
    assert.ok(before.every((entry) => after.includes(entry)), 'every deployed piece kept its tile');
    assert.equal(p1.deployCount, p1.deployCap);

    // a full board: nothing moves
    assert.equal(deployBenchedInvestorMembers(h.m, p1), 0);
    assert.equal(p1.find(tin.uid)?.area, 'hand');

    // anchors: unchanged
    const anchorTin = give(h.m, p0, ids.TIN_MAN, 'hand');
    assert.equal(deployBenchedInvestorMembers(h.m, p0), 0);
    assert.equal(p0.find(anchorTin.uid)?.area, 'hand');
    assert.ok(isMember(ids.TIN_MAN) && gd.tierOf(ids.SWIRE) > gd.tierOf(ids.TIN_MAN));
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

/** Clears a seat and gives it `board` (legal tiles) and `bench` (hand) pieces; returns the pieces by id order. */
function seatFromLists(h, ps, board, bench) {
  for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.hand.fill(null);
  ps.temp.fill(null);
  const placed = board.map((id) => give(h.m, ps, id, 'board', legalTileFor(h.m, ps, id)));
  const benched = bench.map((id) => give(h.m, ps, id, 'hand'));
  ps.recompute();
  return { placed, benched };
}

test('PRTS lineup: a benched higher-tier operator replaces a deployed tier 1 elite filler (board replacement)', () => {
  const h = makeMatch({ fake: true, humans: 4, difficulty: 'ABYSS' });
  try {
    h.start();
    h.toPrep(1);
    const p0 = h.m.order[0];
    h.m.round = 10;
    p0.shop.level = 5;
    p0.lp = 25;
    p0.bandId = 'band_justin';
    p0.layers = {};
    p0.botStrategyState = { prts: { role: 'anchor' } };
    // the lineup climb alone kept the tier 1 elite 1_09_b over the benched tier 6 operator on this board
    const board = ['chess_char_1_09_b', 'chess_char_1_10_a', 'chess_char_3_01_a', 'chess_char_3_04_a',
      'chess_char_3_05_a', 'chess_char_4_01_a', 'chess_char_4_02_a', 'chess_char_4_06_a'];
    const { placed } = seatFromLists(h, p0, board, ['chess_char_6_02_a']);

    const chosen = prtsChooseLineup(h.m, p0).set.map((q) => q.id);
    assert.equal(chosen.length, p0.deployCap);
    assert.ok(chosen.includes('chess_char_6_02_a'), `the tier 6 operator is deployed: ${chosen.join(' ')}`);
    assert.ok(!chosen.includes('chess_char_1_09_b'), 'the tier 1 elite filler leaves the lineup');

    // a low unit carrying an item is never the one replaced
    const elite = placed[0];
    const item = giveItem(h.m, p0, 'chess_item_1_02_e_a', 'hand');
    p0.equip(item.uid, elite.uid);
    assert.equal((elite.items || []).length, 1, 'the item is on the tier 1 elite');
    p0.recompute();
    const withItem = prtsChooseLineup(h.m, p0).set.map((q) => q.uid);
    assert.ok(withItem.includes(elite.uid), 'the item holder keeps its place');
  } finally {
    h.m.dispose();
  }
});

test('PRTS pair ticket: worth the merge value times the chance of the third copy, zero once it cannot come', () => {
  const { h, gd, p0, setUp } = investorSeats(10002);
  try {
    h.toPrep(1);
    setUp(5);
    p0.shop.level = 2;
    const base = [...h.m.pool.entries.keys()].find((id) => gd.tierOf(id) === 1 && h.m.pool.entries.get(id).left >= 6);
    assert.ok(base, 'a tier 1 operator with copies in the pool');
    give(h.m, p0, base, 'hand');
    give(h.m, p0, base, 'hand');
    const ctx = buildContext(h.m, p0);
    const ticket = (funds) => {
      p0.funds = funds;
      return pairTicketValue(h.m, p0, base, ctx, 98, gd.chessPrice(base));
    };
    const poor = ticket(2);
    const rich = ticket(12);
    assert.ok(poor > 0 && poor < 98, `one round-start roll gives a partial ticket: ${poor}`);
    assert.ok(rich > poor, 'refreshes the funds pay for raise the chance');
    assert.ok(rich < 98);

    const entry = h.m.pool.entries.get(base);
    const left = entry.left;
    entry.left = 0;
    assert.equal(ticket(12), 0, 'no copy left in the pool: the pair is worth nothing');
    entry.left = left;

    h.m.round = gd.bossRound;
    assert.equal(ticket(2), 0, 'from the boss round no round-start roll is counted');
  } finally {
    h.m.dispose();
  }
});

test('PRTS sell junk: a benched tier 1 elite the full lineup no longer fields is sold from R7', () => {
  const { h, gd, p0, plainOf, setUp } = investorSeats(10003);
  try {
    h.toPrep(1);
    const handCounted = (id) => (gd.chess(id)?.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK');
    const highs = plainOf(5).concat(plainOf(6)).filter((id) => !handCounted(id));
    const lowElite = gd.chess(plainOf(1).find((id) => !handCounted(id)))?.goldenId;
    assert.ok(lowElite && gd.isGolden(lowElite), 'a tier 1 elite outside the hand-counted bonds');
    const run = (round) => {
      setUp(round);
      p0.shop.level = 5;
      const board = [];
      for (const id of highs) {
        if (board.length >= p0.deployCap) break;
        if (!board.some((x) => gd.baseIdOf(x) === gd.baseIdOf(id))) board.push(id);
      }
      const { benched } = seatFromLists(h, p0, board, [lowElite]);
      const elite = benched[0];
      const fielded = prtsChooseLineup(h.m, p0, buildContext(h.m, p0), { fast: true }).set.some((q) => q.uid === elite.uid);
      assert.equal(fielded, false, 'precondition: the full high-tier lineup leaves the tier 1 elite out');
      prtsSellJunk(h.m, p0);
      return !!p0.find(elite.uid);
    };
    assert.equal(run(10), false, 'R10: the replaced tier 1 elite is sold');
    assert.equal(run(6), true, 'R6: kept (the rule starts at R7)');
  } finally {
    h.m.dispose();
  }
});

const CUSTOM_T6 = 'chess_char_6_diy1_a';

/** The PRTS profile's sellJunk owner (the native bench sale with this prep's protection; no legacy sale since the split). */
function runPrtsSellJunk(m, ps) {
  econ('sellJunk', m, ps);
}

test('PRTS sell junk: a benched custom tier 6 operator is not sold, in the boss rounds and before them', () => {
  const { h, gd, p0, plainOf, setUp } = investorSeats(10003);
  try {
    h.toPrep(1);
    assert.ok(p0.gd.chess(CUSTOM_T6)?.diyFor, 'the seat has a custom tier 6 operator');
    const elites = plainOf(6).map((id) => gd.chess(id)?.goldenId).filter(Boolean);
    const seatWithFullBench = (round) => {
      setUp(round);
      p0.shop.level = 6;
      const cap = p0.deployCap;
      assert.ok(elites.length >= cap + 5, 'enough tier 6 elites for the board and the bench');
      // five tier 6 elites on the bench outrank the custom operator in legacy's bench budget (4 in co-op)
      const { benched } = seatFromLists(h, p0, elites.slice(0, cap), [CUSTOM_T6, ...elites.slice(cap, cap + 5)]);
      return benched[0];
    };
    // rounds: an early one, one of the old R9-R13 window, the Final Assault, the Hidden Core
    for (const round of [5, 10, gd.bossRound, gd.hiddenRound]) {
      const unprotected = seatWithFullBench(round);
      sellJunk(h.m, p0);
      assert.equal(!!p0.find(unprotected.uid), false, `R${round}: legacy's bench budget sells it when nothing protects it`);

      const custom = seatWithFullBench(round);
      assert.ok(customKeepUids(h.m, p0).has(custom.uid));
      runPrtsSellJunk(h.m, p0);
      assert.ok(p0.find(custom.uid), `R${round}: the PRTS bench sale keeps the custom tier 6 operator`);
      assert.equal(planProtected(h.m, p0, custom), true, `R${round}: it is under planProtected`);
    }
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom tier 6 operator: every hook that leads into a sale protects it, and the R15 bench sale sells it', () => {
  const { h, gd, p0, plainOf, setUp } = investorSeats(10003);
  try {
    h.toPrep(1);
    // (PRTS split) the profile's own owners of the points that lead into a sale; none hands a point on
    const noNext = () => assert.fail('a PRTS owner handed the point on');
    const hooks = {
      prepPreamble: () => econ('prepPreamble', h.m, p0),
      takeOffers: () => econ('takeOffers', h.m, p0),
      sellJunk: () => econ('sellJunk', h.m, p0),
      'buyLoopSteps (fill pass)': () => runGen(econ('buyLoopSteps', h.m, p0, [{ fillOnly: true, maxRefreshes: 0 }])),
      spendDown: () => econ('spendDown', h.m, p0),
      arrangeSteps: () => runGen(PRTS_PLACEMENT.at.arrangeSteps({
        match: h.m,
        player: p0,
        args: [{}],
        next: noNext,
      })),
      resolveTemp: () => PRTS_PLACEMENT.at.resolveTemp({ match: h.m, player: p0, args: [], next: noNext }),
    };
    for (const round of [gd.bossRound, gd.hiddenRound]) {
      for (const [name, run] of Object.entries(hooks)) {
        setUp(round);
        const { benched } = seatFromLists(h, p0, plainOf(5).slice(0, 2), [CUSTOM_T6]);
        const custom = benched[0];
        assert.equal(planProtected(h.m, p0, custom), false, 'precondition: nothing protects it yet this round');
        run();
        assert.equal(planProtected(h.m, p0, custom), true, `R${round} ${name}: the custom operator is protected`);
        assert.ok(p0.find(custom.uid), `R${round} ${name}: and still owned`);
      }
    }

    // the Hidden Core's bench sale after the final lineup, the match's last round: the unfielded custom operator is
    // sold with the other bench pieces (the Final Assault keeps it: the next test)
    setUp(gd.hiddenRound);
    const { benched } = seatFromLists(h, p0, plainOf(5).slice(0, 2), [CUSTOM_T6, plainOf(4)[0]]);
    prtsBossItemHunt(h.m, p0, { sellBench: true, maxRefreshes: 0 });
    assert.equal(!!p0.find(benched[0].uid), false, 'R15 bench sale sells the unfielded custom tier 6 operator');
    assert.equal(!!p0.find(benched[1].uid), false, 'R15 bench sale still sells a plain bench piece');

    // (PRTS split, owner's decision 7a.1) a human seat handed to the AI is played by PRTS and covered too
    setUp(10);
    const { benched: aiSeat } = seatFromLists(h, p0, [], [CUSTOM_T6]);
    p0.autoplay = true;
    assert.equal(customKeepUids(h.m, p0).has(aiSeat[0].uid), true);
    p0.autoplay = false;

    // the plan field protects one by its record before it is owned (a purchase and a sale in the same step)
    setUp(5);
    seatFromLists(h, p0, [], []);
    const unowned = { uid: -1, kind: 'chess', id: CUSTOM_T6, items: [] };
    assert.equal(planProtected(h.m, p0, unowned), false, 'precondition: no plan yet this round');
    protectPrtsBenchDiy(h.m, p0);
    assert.equal(planProtected(h.m, p0, unowned), true);
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

/** Yan engines on the board (小满 and 夕 elites gain layers per operator obtained) and tier 6 elites to fill it. */
const YAN_ENGINE_BOARD = ['chess_char_1_03_a', 'chess_char_2_04_b', 'chess_char_5_12_b'];

function seatYanEngineBoard(h, gd, ps, round) {
  h.m.round = round;
  ps.bandId = 'band_justin';
  ps.shop.level = 5;
  ps.lp = 25;
  const fillers = Object.keys(DATA.chess)
    .filter((id) => gd.tierOf(id) === 6 && !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && h.m.pool.left(gd.baseIdOf(id)) >= 3 && !(gd.chess(id)?.bonds || []).includes('yanShip'))
    .map((id) => gd.chess(id)?.goldenId)
    .filter(Boolean);
  const board = [...YAN_ENGINE_BOARD, ...fillers.slice(0, ps.deployCap - YAN_ENGINE_BOARD.length)];
  seatFromLists(h, ps, board, []);
  ps.funds = 10;
}

/** The shop shows only these chess ids (null: an empty slot), each at `price`. */
function setShopAt(ps, price, ...ids) {
  ps.shop.slots = ps.shop.slots.map((_, i) => (ids[i]
    ? { id: ids[i], kind: 'chess', basePrice: price, frozen: false, sold: false }
    : null));
}

test('PRTS custom tier 6 operator: the routines that buy to sell again never take one as fodder', () => {
  const { h, gd, p0, plainOf, setUp } = investorSeats(10003);
  try {
    h.toPrep(1);
    const plain = plainOf(4).find((id) => !(gd.chess(id)?.bonds || []).includes('yanShip'));
    const price = gd.chessPrice(CUSTOM_T6);
    const seat = (round) => {
      setUp(round);
      seatYanEngineBoard(h, gd, p0, round);
      assert.ok(gainCountLayers(h.m, p0) >= 4, 'precondition: the Yan engines gain layers per operator obtained');
    };

    // the buy loop's cycle (findCycleCandidate): a layer cycle at a price where it pays. Since the trait reader (rows
    // 6h2, 6h3) a cycle needs what obtaining and selling pays on the board above its price, so the price is the
    // highest at which the plain operator still pays, at most the custom operator's own
    seat(8);
    const ctx8 = buildContext(h.m, p0);
    let cyclePrice = 0;
    for (let p = price; p >= 0 && !cyclePrice; p--) {
      if (traitBuyValues(h.m, p0, ctx8, plain, p).buySell > 1e-9) cyclePrice = p;
    }
    assert.ok(cyclePrice > 0, 'precondition: a paid price at which the plain layer cycle pays');
    setShopAt(p0, cyclePrice, CUSTOM_T6);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), -1, 'no cycle buys the custom operator');
    setShopAt(p0, cyclePrice, plain);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'a plain operator at that price still cycles');

    // the natural cycle's score (naturalInfiniteSteps, isHotInfinitePaidRoll, the foresight's cycle hits): a free slot;
    // the seat's own game data (gdOf), which holds its custom records
    setShopAt(p0, 0, CUSTOM_T6);
    assert.equal(scoreCycleShopSlot(h.m, p0, p0.gd, p0.shop.slots[0], 1, 0, false), -1, 'a free custom operator scores none');
    setShopAt(p0, 0, plain);
    assert.ok(scoreCycleShopSlot(h.m, p0, p0.gd, p0.shop.slots[0], 1, 0, false) > 0, 'a free plain operator still scores');

    // the Investor trade loop's layer trades (R4-R13), priced 2 so the trade clears its 4 layers per fund
    seat(8);
    setShopAt(p0, 2, CUSTOM_T6);
    prtsInvestorTradeLoop(h.m, p0, { maxSteps: 1 });
    assert.equal(p0.shop.slots[0].sold, false, 'the trade loop does not buy the custom operator');
    assert.equal(p0.allChess().some((q) => q.id === CUSTOM_T6), false);
    seat(8);
    setShopAt(p0, 2, plain);
    prtsInvestorTradeLoop(h.m, p0, { maxSteps: 1 });
    assert.equal(p0.shop.slots[0].sold, true, 'a plain operator is still traded');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom tier 6 operator: the bench sale sells an unfielded one only when no later round can field it', () => {
  const { h, gd, p0, plainOf, setUp } = investorSeats(10003);
  try {
    h.toPrep(1);
    const hiddenBoss = h.m.hiddenBossId;
    assert.ok(gd.hiddenRound && hiddenBoss, 'precondition: this match can open the Hidden Core');
    const at = (round) => {
      h.m.round = round;
      return noLaterRound(h.m, gd);
    };
    assert.equal(at(10), false, 'a normal round');
    assert.equal(at(gd.bossRound), false, 'the Final Assault while a Hidden Core can follow');
    assert.equal(at(gd.hiddenRound), true, 'the Hidden Core, the last round');
    h.m.hiddenBossId = null;
    assert.equal(at(gd.bossRound), true, 'the Final Assault of a match with no hidden boss');
    h.m.hiddenBossId = hiddenBoss;

    const benchSale = (round) => {
      setUp(round);
      const { benched } = seatFromLists(h, p0, plainOf(5).slice(0, 2), [CUSTOM_T6]);
      prtsBossItemHunt(h.m, p0, { sellBench: true, maxRefreshes: 0 });
      return !!p0.find(benched[0].uid);
    };
    assert.equal(benchSale(gd.bossRound), true, 'the Final Assault keeps it for the Hidden Core');
    assert.equal(benchSale(gd.hiddenRound), false, 'the Hidden Core sells it');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('PRTS lineup: the Elite alliance does not block a board replacement, the focus bond still does', () => {
  // the guard itself: Elite (suntShip) is kept only as the focus or the second; any other bond from tier 2
  const tiers = { suntShip: { tier: 2 }, steadShip: { tier: 2 }, lateranoShip: { tier: 1 }, preciShip: { tier: 1 } };
  assert.deepEqual([...protectedBondTiers({ focus: null, second: null }, tiers)], [['steadShip', 2]]);
  assert.deepEqual(
    [...protectedBondTiers({ focus: 'lateranoShip', second: 'preciShip' }, tiers)],
    [['steadShip', 2], ['lateranoShip', 1], ['preciShip', 1]],
  );
  assert.equal(protectedBondTiers({ focus: null, second: 'suntShip' }, tiers).get('suntShip'), 2, 'Elite as the second bond');
  assert.equal(protectedBondTiers({ focus: 'suntShip', second: null }, tiers).get('suntShip'), 2, 'Elite as the focus');

  // seed 10003: the room bans neither Laterano nor Elite
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10003, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(1);
    const gd = h.m.gd;
    const p0 = h.m.order[0];
    h.m.round = 10;
    p0.shop.level = 5;
    p0.lp = 25;
    p0.bandId = 'band_justin';
    p0.layers = {};
    const elite = (id) => gd.chess(id).goldenId;
    // five elites (Elite at its 5-elite tier), three Laterano members (its first tier), a benched tier 6 operator
    const lowElite = elite('chess_char_1_01_a');
    const board = [lowElite, elite('chess_char_1_10_a'), elite('chess_char_3_01_a'), elite('chess_char_3_04_a'),
      elite('chess_char_3_05_a'), 'chess_char_4_01_a', 'chess_char_4_06_a', 'chess_char_4_03_a'];
    const high = 'chess_char_6_02_a';
    const lineupWith = (state) => {
      const { placed, benched } = seatFromLists(h, p0, board, [high]);
      p0.botStrategyState = { prts: { role: 'anchor', ...state } };
      assert.deepEqual(gd.bond('suntShip').thresholds, [2, 5]);
      assert.equal(p0.bonds.suntShip?.tier, 2, 'precondition: Elite is at its 5-elite tier');
      assert.equal(p0.bonds.lateranoShip?.tier, 1, 'precondition: Laterano holds its first tier with three members');
      const trace = [];
      h.m._prtsTrace = trace;
      const chosen = prtsChooseLineup(h.m, p0).set.map((q) => q.uid);
      h.m._prtsTrace = null;
      const call = trace.filter((e) => e.k === 'promote').pop();
      // every replacement the rule weighed for the tier 1 elite (first swap round)
      const pairs = call.it[0].pairs.filter((x) => x.l === placed[0].uid);
      return { chosen, pairs, low: placed[0], bench: benched[0] };
    };

    // the lineup climb fields the tier 6 operator for a tier 4 one, which the rule then weighs against the tier 1 elite
    const free = lineupWith({});
    const freePair = free.pairs.find((x) => x.res === 'ok');
    assert.ok(freePair, 'the evaluator rates a swap of the tier 1 elite higher and no guard stops it');
    assert.ok(
      freePair.bonds.some(([id, from, to]) => id === 'suntShip' && from === 2 && to === 1),
      'that swap takes Elite below its 5-elite tier',
    );
    assert.ok(free.chosen.includes(free.bench.uid), 'the benched tier 6 operator is fielded');
    assert.ok(!free.chosen.includes(free.low.uid), 'the tier 1 elite leaves the lineup');

    // with Laterano as the focus, whichever bench operator is weighed against the tier 1 elite, the focus guard
    // stops the swap
    const focused = lineupWith({ focus: 'lateranoShip' });
    assert.ok(focused.pairs.length > 0, 'a replacement of the tier 1 elite was weighed');
    for (const pair of focused.pairs) {
      assert.equal(pair.res, 'bond', 'the swap is stopped by a bond guard');
      assert.equal(pair.guard, 'lateranoShip', 'the focus bond would lose its tier');
    }
    assert.ok(focused.chosen.includes(focused.low.uid), 'the tier 1 elite that holds the focus tier stays');
  } finally {
    h.m.dispose();
  }
});

/** Plays one fake-battle coop4:ABYSS PRTS match; returns every seat action (intent, arguments, result) in order. */
function playLoggedMatch(seed, trace) {
  const INTENTS = ['buy', 'refresh', 'freeze', 'levelUp', 'sell', 'equip', 'useArt', 'destroy', 'move', 'pickReward', 'setReady'];
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 0 });
  const actions = [];
  try {
    if (trace) h.m._prtsTrace = trace;
    for (const ps of h.m.order) {
      for (const name of INTENTS) {
        const fn = ps[name].bind(ps);
        ps[name] = (...args) => {
          const res = fn(...args);
          actions.push(`${h.m.round} ${ps.seat} ${name} ${JSON.stringify(args)} ${!!res?.ok}`);
          return res;
        };
      }
    }
    h.start();
    const ended = h.runToEnd();
    actions.push(JSON.stringify({ ended, lp: h.m.order.map((ps) => ps.lp) }));
    return actions;
  } finally {
    h.m.dispose();
  }
}

test('PRTS lineup trace: off by default, and a traced match takes exactly the same actions', (t) => {
  const plain = playLoggedMatch(10005, null);
  const trace = [];
  const traced = playLoggedMatch(10005, trace);
  assert.ok(plain.length > 200, `the match took actions (${plain.length})`);
  assert.deepEqual(traced, plain, 'the trace changes no action, argument or result');

  assert.ok(trace.length > 0 && trace.length <= PRTS_TRACE_CAP, `trace size ${trace.length}`);
  const kinds = new Set(trace.map((e) => e.k));
  for (const k of ['promote', 'arrange', 'final']) assert.ok(kinds.has(k), `the trace has ${k} entries`);

  // the hook counters: one entry per hook call, who decided is one of three values
  const counts = {};
  for (const e of trace) counts[e.k] = (counts[e.k] || 0) + 1;
  t.diagnostic(`trace entries ${trace.length} (cap ${PRTS_TRACE_CAP}), ${Math.round(JSON.stringify(trace).length / 1024)} KB: ${JSON.stringify(counts)}`);
  const hooks = trace.filter((e) => e.k === 'hook');
  assert.ok(hooks.every((e) => ['prts', 'legacy', 'mixed'].includes(e.who)), 'every hook entry says who decided');
  assert.ok(hooks.every((e) => typeof e.why === 'string' && e.why.length > 0), 'every hook entry says why');
  const hooked = new Set(hooks.map((e) => e.h));
  for (const h of [
    'pickBand', 'pickCard', 'prepPreamble', 'takeOffers', 'sellJunk', 'buyLoopSteps:fill', 'buyLoopSteps:main', 'levelUp',
    'levelUp:spare', 'planSpendSteps', 'spendDown', 'maybeFreeze', 'equipItems', 'arrangeSteps', 'arrangeSteps:final',
    'resolveTemp', 'finishLayout',
  ]) assert.ok(hooked.has(h), `the trace has ${h} hook entries`);
  // (PRTS split) the sealed profile: every call is PRTS's own, legacy acts nowhere
  assert.ok(hooks.every((e) => e.who === 'prts'), 'every hook call is decided by PRTS');
  assert.ok(hooks.some((e) => e.dp && e.dp.b > 0), 'PRTS\'s own calls buy');
  assert.ok(hooks.every((e) => !e.d), 'no call has a legacy part');
  assert.ok(hooks.filter((e) => e.h === 'maybeFreeze').every((e) => e.why === 'freeze'), 'the freeze is PRTS\'s');
  assert.ok(trace.some((e) => e.k === 'plan' && typeof e.best === 'string'), 'a planner answer is recorded');
  const focus = trace.filter((e) => e.k === 'focus');
  assert.ok(focus.length > 0, 'the focus bond is recorded');
  assert.equal(new Set(focus.map((e) => `${e.r}:${e.s}`)).size, focus.length, 'one focus entry per seat and round');
  assert.equal(trace.some((e) => e.k === 'lsale' || e.k === 'lbuy'), false, 'no sale or purchase outside a PRTS owner');
  assert.ok(trace.some((e) => e.k === 'promote' && e.call === 'audit'), 'the battle board is audited');
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(trace)), 'entries are plain data');
  const final = trace.find((e) => e.k === 'final' && e.r >= 7);
  assert.ok(final && Array.isArray(final.deployed) && final.deployed.every((p) => typeof p.id === 'string'));
});
