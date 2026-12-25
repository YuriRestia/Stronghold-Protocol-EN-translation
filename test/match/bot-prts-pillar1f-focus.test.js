import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PrtsRoleBase } from '../../server/match/botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from '../../server/match/botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from '../../server/match/botPrtsRoleHyper.js';
import { anchorCoreProfile, buildPrtsRoundPlan, hyperCoreProfile, prtsState } from '../../server/match/botPrtsMacro.js';
import { prtsSecondAlliances } from '../../server/match/botPrtsSecondAlliance.js';
import { classifyEngineRole } from '../../server/match/botPrtsTraits.js';
import { prtsEngineSync } from '../../server/match/botPrtsRetrigger.js';
import { isSaleLocked } from '../../server/match/botPrtsRoles.js';
import { legalTiles, placeClass, tileKey } from '../../server/match/board.js';
import { give, makeMatch } from './harness.js';

const ARCHETTO = 'chess_char_3_21_a';
const AYERSCARPE = 'chess_char_3_02_a';
const THORNS_ALTER = 'chess_char_5_15_a';
const WARFARIN = 'chess_char_4_26_a';
const SILVERASH_ALTER = 'chess_char_5_14_a';
const EXECUTOR_ALTER = 'chess_char_5_01_a';
const PRAMANIX = 'chess_char_3_14_a';
const CIVILIGHT = 'chess_char_4_25_a';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function clearSeat(p0) {
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.recompute();
}

function setupCoop(seed, { round = 1, role = 'hyper', bandId = 'band_jesica', disabled = [] } = {}) {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  m.round = round;
  m.disabledBonds = [...disabled];
  const p0 = m.order[0];
  p0.bandId = bandId;
  p0.lp = 28;
  p0.funds = 20;
  p0.shop.level = round >= 8 ? 4 : 2;
  const st = prtsState(p0);
  st.role = role;
  st.designatedRole = role;
  st.foresight = true;
  clearSeat(p0);
  return { h, m, gd, p0, st };
}

test('Pillar 1f: base/anchor/support keep safe defaults while hyper enables Pillar 1f hooks', () => {
  const base = new PrtsRoleBase();
  const anchor = new PrtsAnchorPolicy();
  const support = new PrtsSupportPolicy();
  const hyper = new PrtsHyperPolicy();

  const { m, gd, p0 } = setupCoop(42, { round: 8, role: 'hyper' });

  for (const pol of [base, anchor, support]) {
    assert.equal(pol.scoreCoreFocusAdjustment(m, p0, gd, { bondId: 'yanShip', profile: { hasPerStackDamage: true } }), 0);
    assert.equal(pol.deckCountingBondUsesZeroBoardSlots(m, p0), false);
    assert.equal(pol.maxUnactivatedDeckSecondAlliances(m, p0), Infinity);
    assert.equal(pol.includeAllDeckEnginesInPlan(m, p0), false);
    const lock = pol.focusLockBonus(m, p0, { isPrevFocus: true, round: 7, ownedCount: 3, layers: 10 });
    assert.deepEqual(lock, { lockedPrev: true, lockBonus: 120 });
  }

  assert.equal(hyper.maxUnactivatedDeckSecondAlliances(m, p0), 1);
  m.round = 11;
  assert.equal(hyper.maxUnactivatedDeckSecondAlliances(m, p0), 0);
  m.round = 8;
  assert.equal(hyper.deckCountingBondUsesZeroBoardSlots(m, p0), true);
  assert.equal(hyper.includeAllDeckEnginesInPlan(m, p0), false);
  m.round = 4;
  assert.equal(hyper.deckCountingBondUsesZeroBoardSlots(m, p0), false);
  p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 10 };
  assert.equal(hyper.deckCountingBondUsesZeroBoardSlots(m, p0), true);
  assert.equal(hyper.includeAllDeckEnginesInPlan(m, p0), false);
  m.round = 6;
  assert.equal(hyper.deckCountingBondUsesZeroBoardSlots(m, p0), true);
  assert.equal(hyper.includeAllDeckEnginesInPlan(m, p0), true);
  m.round = 10;
  assert.equal(hyper.includeAllDeckEnginesInPlan(m, p0), false);
  p0.bonds.visiShip = { count: 0, active: false, tier: 0, layers: 0 };
  m.round = 7;
  assert.equal(hyper.deckCountingBondUsesZeroBoardSlots(m, p0), true);
  m.round = gd.bossRound;
  assert.equal(hyper.includeAllDeckEnginesInPlan(m, p0), false);
});

test('Pillar 1f: hyperCoreProfile ranks cores strictly from data without hardcoded names', () => {
  const { m, gd, p0 } = setupCoop(42, { round: 1, role: 'hyper', disabled: [] });
  const hyper = new PrtsHyperPolicy();

  const scoreOf = (bondId) => {
    const hProf = hyperCoreProfile(gd, bondId);
    const unbannedDeckEngineBridges = hProf.deckBridgeEntries.filter(
      (entry) => entry.deckBondIds.some((b) => !m.disabledBonds.includes(b)),
    ).length;
    return hyper.scoreCoreFocusAdjustment(m, p0, gd, {
      bondId,
      profile: { ...hProf, unbannedDeckEngineBridges },
      ownedCount: 0,
      layers: 0,
      round: 1,
      ownsKeyScaler: false,
      frontlineBonus: anchorCoreProfile(gd, bondId).frontlineBonus,
    });
  };

  const yan = scoreOf('yanShip');
  const kjerag = scoreOf('kjeragShip');
  const kazimierz = scoreOf('kazimierzShip');
  const laterano = scoreOf('lateranoShip');
  const siracusa = scoreOf('siracusaShip');
  const sargon = scoreOf('sargonShip');
  const egir = scoreOf('egirShip');
  const victoria = scoreOf('victoriaShip');

  assert.equal(kjerag, 21);
  assert.equal(yan, 18);
  assert.equal(kazimierz, 17.5);
  assert.equal(laterano, 14);
  assert.equal(siracusa, 6);
  assert.equal(sargon, -14);
  assert.equal(egir, -14);
  assert.equal(victoria, -16);
  assert.ok(kjerag > yan && yan > kazimierz && kazimierz > laterano);
  assert.ok(laterano > siracusa && siracusa > 0);
  assert.ok(0 > sargon && sargon >= egir && egir > victoria);
});

test('Pillar 1f: Hyper skips dead-end Victoria early and pivots cleanly to Laterano on Executor Alter', () => {
  const { m, gd, p0, st } = setupCoop(5, { round: 3, role: 'hyper', bandId: 'band_jesica', disabled: [] });
  // Restore real match disabledBonds so pool stock and bond flags match (seed 5 leaves Laterano, Victoria, and engines open).
  p0.diy = {};

  // Find 3 visible non-golden Victoria members for an early Victoria opening.
  const vicMembers = (gd.bond('victoriaShip')?.members || [])
    .filter((id) => {
      const r = gd.chess(id);
      return r && r.visible && !gd.isGolden(id) && !r.diyFor && (gd.tierOf(id) || 1) <= 3;
    })
    .slice(0, 3);
  assert.ok(vicMembers.length >= 2, 'Expected at least 2 low-tier Victoria members');

  // Even with 2 Victoria units at R3, Hyper should not choose victoriaShip when scaling cores are open.
  give(m, p0, vicMembers[0], 'hand');
  give(m, p0, vicMembers[1], 'hand');
  p0.recompute();
  buildPrtsRoundPlan(m, p0);
  assert.notEqual(st.focus, 'victoriaShip', 'Hyper should avoid locking Victoria at R3');

  // Even if Victoria was prevFocus with 3 low-tier bodies at R7 (low layers), pulling Executor Alter pivots Hyper to lateranoShip.
  m.round = 7;
  p0.shop.level = 4;
  st.focus = 'victoriaShip';
  if (vicMembers[2]) give(m, p0, vicMembers[2], 'hand');
  give(m, p0, EXECUTOR_ALTER, 'hand');
  p0.recompute();
  buildPrtsRoundPlan(m, p0);
  assert.equal(st.focus, 'lateranoShip', 'Hyper should pivot from unstacked Victoria to Laterano when owning Executor Alter');
});

test('Pillar 1f: Anchor retains Victoria core draft and non-zero deck bond slot accounting', () => {
  const { m, gd, p0, st } = setupCoop(77, { round: 3, role: 'anchor', bandId: 'band_damaztic', disabled: [] });
  p0.diy = {};

  const vicMembers = (gd.bond('victoriaShip')?.members || [])
    .filter((id) => {
      const r = gd.chess(id);
      return r && r.visible && !gd.isGolden(id) && !r.diyFor && (gd.tierOf(id) || 1) <= 3;
    })
    .slice(0, 3);
  for (const id of vicMembers) give(m, p0, id, 'hand');
  p0.recompute();
  buildPrtsRoundPlan(m, p0);
  assert.equal(st.focus, 'victoriaShip', 'Damazti Anchor with 3 Victoria units should still choose Victoria');

  // Anchor second-alliance reading must still charge real board slots for BOARD_AND_DECK engines.
  m.round = 8;
  p0.shop.level = 4;
  const anchorRead = prtsSecondAlliances(m, p0, 'yanShip');
  const visiOpt = anchorRead.ranked.find((o) => o.id === 'visiShip');
  if (visiOpt) {
    assert.ok(visiOpt.slots > 0, `Anchor visiShip must consume board slots, got ${visiOpt.slots}`);
  }
});

test('Pillar 1f/1g: Hyper treats BOARD_AND_DECK engine bonds as 0 board slots and caps unactivated deck engines to 1', () => {
  for (const focus of ['yanShip', 'kjeragShip', 'lateranoShip']) {
    const { m, p0 } = setupCoop(42, { round: 8, role: 'hyper', bandId: 'band_jesica', disabled: [] });
    p0.funds = 15;
    p0.shop.level = 4;
    const read = prtsSecondAlliances(m, p0, focus);
    const visi = read.ranked.find((o) => o.id === 'visiShip');
    assert.ok(visi, `${focus}: visiShip should be evaluated`);
    assert.equal(visi.slots, 0, `${focus}: visiShip should consume 0 board slots on Hyper`);
    assert.ok(visi.deckSlots > 0, `${focus}: visiShip should record deckSlots > 0`);
    assert.ok(read.picked.includes('visiShip'), `${focus}: visiShip should be picked`);
    assert.equal(read.picked.includes('miraShip'), false, `${focus}: miraShip should wait while visiShip is unactivated`);

    const nonDeckPicked = read.picked.filter((id) => !['investShip', 'visiShip', 'miraShip'].includes(id));
    assert.ok(
      nonDeckPicked.length >= 1,
      `${focus}: expected at least one non-deck second alliance alongside visiShip, got ${JSON.stringify(read.picked)}`,
    );
  }
});

test('Pillar 1g: Hyper ramps deck engines sequentially and caps unactivated deck seconds after Investor pin', () => {
  const { m, gd, p0, st } = setupCoop(42, { round: 8, role: 'hyper', bandId: 'band_jesica', disabled: [] });
  p0.funds = 15;
  p0.shop.level = 4;
  // Once visiShip is active, it no longer consumes the single unactivated deck slot so miraShip can join.
  p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 20 };
  const readActive = prtsSecondAlliances(m, p0, 'yanShip');
  assert.ok(readActive.picked.includes('visiShip'), 'Active visiShip should remain picked');
  assert.ok(readActive.picked.includes('miraShip'), 'miraShip should be eligible once visiShip is active');

  // With nothing active at R7, buildPrtsRoundPlan pins investShip and keeps at most 1 unactivated BOARD_AND_DECK bond.
  const r7 = setupCoop(42, { round: 7, role: 'hyper', bandId: 'band_jesica', disabled: [] });
  r7.p0.funds = 15;
  r7.p0.shop.level = 4;
  buildPrtsRoundPlan(r7.m, r7.p0);
  const secs = r7.st.seconds || [];
  const unactivatedDeck = secs.filter(
    (id) => r7.gd.bond(id)?.countMode === 'BOARD_AND_DECK' && !r7.p0.bonds?.[id]?.active,
  );
  assert.deepEqual(unactivatedDeck, ['investShip'], `Expected only pinned investShip unactivated, got ${JSON.stringify(secs)}`);
  const combatSecs = secs.filter((id) => r7.gd.bond(id)?.countMode !== 'BOARD_AND_DECK');
  assert.ok(combatSecs.length >= 1, `Expected combat second alliance alongside pinned investShip, got ${JSON.stringify(secs)}`);
  assert.equal(st.role, 'hyper');
  assert.ok(gd.bond('visiShip')?.countMode === 'BOARD_AND_DECK');
});

test('Pillar 1f: Hyper includes all picked BOARD_AND_DECK bonds in plan.bonds during early assembly', () => {
  const { m, p0, st } = setupCoop(42, { round: 6, role: 'hyper', bandId: 'band_jesica', disabled: [] });
  p0.funds = 15;
  p0.shop.level = 3;
  // Owned focus count < 3 while round >= 5.
  const plan = buildPrtsRoundPlan(m, p0);
  const bondIds = (plan?.plan?.bonds || []).map((b) => b.id);
  const pickedDeck = (st.seconds || []).filter((id) => m.gd.bond(id)?.countMode === 'BOARD_AND_DECK');
  assert.ok(pickedDeck.length >= 1, `Expected at least one deck engine in seconds, got ${JSON.stringify(st.seconds)}`);
  for (const id of pickedDeck) {
    assert.ok(bondIds.includes(id), `Expected plan.bonds to include ${id}, got ${JSON.stringify(bondIds)}`);
  }
});

test('Pillar 1f: classifyEngineRole detects position stackers and battle-stack grants without altering isInBattle', () => {
  const { m, gd, p0 } = setupCoop(42, { round: 8, role: 'hyper', disabled: [] });
  const hyper = new PrtsHyperPolicy();
  const anchor = new PrtsAnchorPolicy();

  for (const id of [ARCHETTO, AYERSCARPE, THORNS_ALTER]) {
    const rec = gd.chess(id);
    const tag = classifyEngineRole(gd, rec);
    assert.equal(tag.isPositionStacker, true, `${id} should be classified as isPositionStacker`);
  }

  for (const id of [WARFARIN, SILVERASH_ALTER]) {
    const rec = gd.chess(id);
    const tag = classifyEngineRole(gd, rec);
    assert.equal(tag.isBattleStackGrant, true, `${id} should be classified as isBattleStackGrant`);
  }

  // Warfarin grants a battle stack trait to the unit in front — she must NOT be flagged isInBattle herself.
  assert.equal(classifyEngineRole(gd, gd.chess(WARFARIN)).isInBattle, false);

  // Active core focus unlocks >= 36 buy bonus on Hyper at R7+ (0 on Anchor).
  p0.bonds.lateranoShip = { count: 3, active: true, tier: 1, layers: 20 };
  prtsState(p0).focus = 'lateranoShip';

  for (const id of [ARCHETTO, WARFARIN]) {
    const rec = gd.chess(id);
    const info = { owned: false, merges: false, roleTag: classifyEngineRole(gd, rec) };
    assert.ok(
      hyper.engineMultiplierBuyBonus(m, p0, gd, rec, info) >= 36,
      `Hyper should boost ${id} >= 36 at R8 with active core`,
    );
    assert.equal(
      anchor.engineMultiplierBuyBonus(m, p0, gd, rec, info),
      0,
      `Anchor should keep 0 engineMultiplierBuyBonus for ${id}`,
    );
  }
});

test('Pillar 1f: prtsEngineSync sale-locks Civilight Eterna for active focus in-battle stackers', () => {
  const { m, gd, p0 } = setupCoop(42, { round: 9, role: 'hyper', disabled: [] });
  const used = new Set();
  const place = (id) => {
    const cls = placeClass(gd.chess(id));
    const [r, c] = legalTiles(p0.deployMap(), cls).find(([rr, cc]) => !used.has(tileKey(rr, cc)));
    used.add(tileKey(r, c));
    return give(m, p0, id, 'board', [r, c]);
  };
  const civ = place(CIVILIGHT);
  place(PRAMANIX);
  prtsState(p0).focus = 'kjeragShip';
  p0.bonds.kjeragShip = { count: 3, active: true, tier: 1, layers: 40 };
  p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 20 };
  p0.recompute();
  // Ensure recompute doesn't clear synthetic active flag in unit test.
  p0.bonds.kjeragShip = { count: 3, active: true, tier: 1, layers: 40 };
  p0.bonds.visiShip = { count: 2, active: true, tier: 1, layers: 20 };

  prtsEngineSync(m, p0, { gd });
  assert.equal(
    isSaleLocked(m, p0, civ),
    true,
    'Civilight Eterna should stay sale-locked when Hyper has an active kjeragShip focus with Pramanix',
  );
});
