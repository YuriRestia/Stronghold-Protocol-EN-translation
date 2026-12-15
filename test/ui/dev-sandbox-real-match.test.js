// Targeted unit + simulation tests for Phase 2 Sandbox real-match parity:
// Abyss live waves, Potential 6 / Cultivate 3 defaults, all 40 Strategies + bandProgress, CC Risks & Rules,
// playerEffects[] + bounties, deviceOverrides, standIn / grantedBonds / itemProgress / morphPairing, Unite & 8p GA & OFA.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import * as waves from '../../server/match/waves.js';
import { computeBonds } from '../../server/match/bondsMeta.js';
import { bossPoolHp } from '../../server/match/finalAssault.js';
import { bossRiskConfig, initialRiskView } from '../../server/sim/bossRisk.js';
import { createRng } from '../../server/sim/rng.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { DataSource, hasGeneratedData } from '../../server/sim/simdata.js';
import { effectiveStage } from '../../public/js/ui/gameLogic/placement.js';
import * as W from '../../public/dev/sandbox-waves.js';
import * as U from '../../public/dev/sandbox-units.js';
import { filterOperatorGroups, denseItemEntries, operatorGroups } from '../../public/dev/sandbox-ui.js';
import * as SM from '../../public/dev/sandbox-match.js';
import { GEO } from '../../shared/constants.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const HAS_DATA = hasGeneratedData();

test('live Abyss wave generator produces R3+ 1.15x speed scaling, boss/hidden waves, and deterministic seeds', { skip: !HAS_DATA }, () => {
  const raw = getData({ log: QUIET });
  const gd = new GameData(raw, 'mode_multi_abyss');
  const rng1 = createRng(777);
  const rng2 = createRng(777);
  const r5a = W.generateLiveWave(waves, gd, rng1, { modeId: 'mode_multi_abyss', round: 5, kind: 'normal', stageId: 'act1autochess_m03' });
  const r5b = W.generateLiveWave(waves, gd, rng2, { modeId: 'mode_multi_abyss', round: 5, kind: 'normal', stageId: 'act1autochess_m03' });
  assert.equal(r5a.difficulty, 'ABYSS');
  assert.equal(r5a.spec.flags.enemyScale.speedMul, 1.15);
  assert.ok(r5a.spec.flags.enemyScale.hpMul > 1.4);
  assert.deepEqual(r5a.spec.spawns, r5b.spec.spawns, 'same seed yields deterministic wave spawns');
  assert.deepEqual(r5a.spec.rect, GEO.NORMAL_RECT);

  const uniteW = W.generateLiveWave(waves, gd, createRng(779), { modeId: 'mode_multi_abyss', round: 8, kind: 'unite', stageId: 'act1autochess_m03', helperCount: 2 });
  assert.deepEqual(uniteW.spec.rect, GEO.UNITE_RECT);

  const bossW = W.generateLiveWave(waves, gd, createRng(888), { modeId: 'mode_multi_abyss', round: 14, kind: 'boss', stageId: 'act1autochess_m03', bossId: 'boss_6' });
  assert.equal(bossW.kind, 'boss');
  assert.equal(bossW.bossId, 'boss_6');
  assert.deepEqual(bossW.spec.rect, GEO.BOSS_RECT);
  assert.ok(bossW.spec.spawns.length > 0);

  const hiddenW = W.generateLiveWave(waves, gd, createRng(889), { modeId: 'mode_multi_abyss', round: 15, kind: 'hidden', stageId: 'act1autochess_m03', bossId: 'boss_8' });
  assert.deepEqual(hiddenW.spec.rect, GEO.BOSS_RECT);
});

test('cultivation defaults (P6 / C3), per-unit overrides, standIn, grantedBonds, and Victoria quick-equip affect real Battle units', { skip: !HAS_DATA }, () => {
  const raw = getData({ log: QUIET });
  const ds = new DataSource(raw, null);
  const gd = new GameData(raw, 'mode_multi_abyss');

  // Default Pot 6 / Cultivate 3 vs P1 / C0 changes deployed HP/ATK in Battle
  const baseUnit = { chessId: 'chess_char_1_02_a', row: 9, col: 3, skillIndex: 0, dir: 'RIGHT', items: [] };
  const rawUnit = { ...baseUnit, potential: 1, cultivate: 0 };

  const specMax = SM.assembleRealMatchSpec({
    buildBattleSpecFn: buildBattleSpec,
    gd,
    computeBondsFn: computeBonds,
    kind: 'normal',
    modeId: 'mode_multi_abyss',
    round: 1,
    stageId: 'act1autochess_m01',
    me: { playerId: 'sandbox', units: [baseUnit], bandId: 'band_amiya' },
    defaultPotential: 6,
    defaultCultivate: 3,
  });
  const specRaw = SM.assembleRealMatchSpec({
    buildBattleSpecFn: buildBattleSpec,
    gd,
    computeBondsFn: computeBonds,
    kind: 'normal',
    modeId: 'mode_multi_abyss',
    round: 1,
    stageId: 'act1autochess_m01',
    me: { playerId: 'sandbox', units: [rawUnit], bandId: 'band_amiya' },
  });

  assert.equal(specMax.players[0].units[0].potential, 6);
  assert.equal(specMax.players[0].units[0].cultivate, 3);
  assert.equal(specRaw.players[0].units[0].potential, 1);
  assert.equal(specRaw.players[0].units[0].cultivate, 0);

  const bMax = createBattleFromSpec(specMax, ds, { logger: QUIET });
  const bRaw = createBattleFromSpec(specRaw, ds, { logger: QUIET });
  bMax.step();
  bRaw.step();
  const uMax = bMax.allyUnits.find((u) => u.kind === 'op');
  const uRaw = bRaw.allyUnits.find((u) => u.kind === 'op');
  assert.ok(uMax && uRaw);
  assert.ok(uMax.s.maxHp > uRaw.s.maxHp || uMax.s.atk > uRaw.s.atk, 'P6/C3 increases real unit combat stats over P1/C0');

  // Quick-equip Victoria Bond Setup + Stackable Pack itemProgress + standIn + grantedBonds + URL round-trip
  let sq = [
    { chessId: 'chess_char_6_01_a', row: 9, col: 3, skillIndex: 0, dir: 'RIGHT', items: [], potential: 6, cultivate: 3, grantedBonds: ['kjeragShip'] },
    { chessId: 'chess_char_4_14_a', row: 10, col: 3, skillIndex: 0, dir: 'RIGHT', items: [], standIn: true },
  ];
  sq = SM.applyQuickEquipPreset(sq, 'victoria_vickers', { selectedIndex: 0 });
  assert.equal(sq[0].items[0], 'chess_item_6_05_e_a');
  assert.ok(sq[1].items.includes('chess_item_3_09_e_a'));

  const sqPack = SM.applyQuickEquipPreset(sq, 'stackable_pack', { selectedIndex: 1 });
  assert.equal(sqPack[1].itemProgress[0].id, 'chess_item_5_07_e_a');
  assert.equal(sqPack[1].itemProgress[0].current, 4);

  const encoded = U.unitsParam(sqPack);
  const decoded = U.parseUnits(encoded);
  assert.equal(decoded[0].potential, 6);
  assert.equal(decoded[0].cultivate, 3);
  assert.deepEqual(decoded[0].grantedBonds, ['kjeragShip']);
  assert.equal(decoded[1].standIn, true);
  assert.deepEqual(decoded[1].itemProgress, [{ id: 'chess_item_5_07_e_a', current: 4, total: 8 }]);
});

test('all 40 strategies, bandProgress, CC risks/rules, playerEffects, and deviceOverrides wire cleanly into Battle', { skip: !HAS_DATA }, () => {
  const raw = getData({ log: QUIET });
  const ds = new DataSource(raw, null);
  const gd = new GameData(raw, 'mode_multi_abyss');

  const bands = SM.bandsCatalog(raw.bands);
  assert.equal(bands.length, 40, 'all 40 strategies from data/bands.json loaded');

  const bp = SM.buildBandProgress('band_chiave', { current: 5, total: 3, roundCurrent: 1, roundTotal: 2 }, raw.bands.band_chiave);
  assert.deepEqual(bp, { progress: { current: 2, total: 3 }, roundProgress: { current: 1, total: 2 } });

  const fxEntry = SM.makePlayerEffectEntry('allybuff_select_18', { index: 1, prepOk: true });
  assert.equal(fxEntry.id, 'choice:allybuff_select_18#1');
  assert.equal(fxEntry.key, 'choice:allybuff_select_18');
  assert.equal(fxEntry.source, 'spDraft');
  assert.deepEqual(fxEntry.params, { prepOk: true });

  // Verify stage device catalog & effectiveStage crate toggle on act1autochess_m01
  const m01 = raw.stages.act1autochess_m01;
  const devs = SM.stageDeviceCatalog(m01);
  const crate = devs.find((d) => d.alias === 'trap_1105_accrate#001');
  assert.ok(crate && crate.defaultActive === true);
  const devOvr = { 'trap_1105_accrate#001': false };
  const effStage = effectiveStage(m01, { deviceOverrides: devOvr });
  assert.equal(effStage.devices.find((d) => d.alias === 'trap_1105_accrate#001').active, false);

  let rules = SM.normalizeRules({});
  rules = SM.updateRuleValue(rules, 'ccSpRecovery', 2);
  rules = SM.updateRuleValue(rules, 'ccBoss', 2);
  rules = SM.updateRuleValue(rules, 'ccOzArts', 1);
  rules = SM.updateRuleValue(rules, 'victoriaMod', 'C');
  assert.equal(SM.totalRuleRisk(rules), 5);

  const spec = SM.assembleRealMatchSpec({
    buildBattleSpecFn: buildBattleSpec,
    gd,
    computeBondsFn: computeBonds,
    bossPoolHpFn: bossPoolHp,
    bossRiskConfigFn: bossRiskConfig,
    initialRiskViewFn: initialRiskView,
    kind: 'boss',
    modeId: 'mode_multi_abyss',
    round: 14,
    stageId: 'act1autochess_m01',
    bossId: 'boss_1',
    rules,
    me: {
      playerId: 'sandbox',
      units: [{ chessId: 'chess_char_1_02_a', row: 9, col: 3, skillIndex: 0, dir: 'RIGHT', items: [] }],
      bandId: 'band_chiave',
      bandProgress: bp,
      playerEffects: [fxEntry],
      deviceOverrides: devOvr,
    },
    bossOpts: { aliveCount: 4, lpForBoss: 55 },
    morphPairing: 'plus',
  });

  assert.equal(spec.morphPairing, 'plus');
  assert.equal(spec.players[0].lpForBoss, 55);
  assert.equal(spec.players[0].bandId, 'band_chiave');
  assert.deepEqual(spec.players[0].bandProgress, bp);
  assert.equal(spec.players[0].playerEffects.length, 1);
  assert.equal(spec.players[0].deviceOverrides['trap_1105_accrate#001'], false);
  assert.equal(spec.flags.rules.ccSpRecovery, 2);
  assert.ok(spec.boss.poolMax > raw.bosses.boss_1.bloodPoint.ABYSS);

  const b = createBattleFromSpec(spec, ds, { logger: QUIET });
  b.step();
  assert.equal(b.players[0].morphPairing, 'plus');
  // Crate trap_1105_accrate#001 disabled via deviceOverrides should not block its obstacle tile in Battle grid
  assert.equal(b.allyUnits.some((u) => u.kind === 'device' && u.def?.key === 'trap_1105_accrate' && u.tileR === crate.row && u.tileC === crate.col), false);
});

test('Unite (L/R helper boards), 8-player Grand Alliance boss scaling, and One For All shared bandId work end-to-end', { skip: !HAS_DATA }, () => {
  const raw = getData({ log: QUIET });
  const ds = new DataSource(raw, null);
  const gd = new GameData(raw, 'mode_multi_abyss');

  const leaked = [{ enemyKey: 'enemy_1007_slime', sourcePlayerId: 's2', count: 2 }];
  const uniteWave = W.generateLiveWave(waves, gd, createRng(99), {
    modeId: 'mode_multi_abyss',
    round: 8,
    kind: 'unite',
    stageId: 'act1autochess_m01',
    helperCount: 2,
    leaked,
  });
  const uniteSpec = SM.assembleRealMatchSpec({
    buildBattleSpecFn: buildBattleSpec,
    gd,
    computeBondsFn: computeBonds,
    kind: 'unite',
    modeId: 'mode_multi_abyss',
    round: 8,
    stageId: 'act1autochess_m01',
    spawns: uniteWave.spec.spawns,
    routes: uniteWave.spec.routes,
    me: { playerId: 'sandbox', units: [{ chessId: 'chess_char_1_02_a', row: 9, col: 4, skillIndex: 0, dir: 'RIGHT', items: [], down: true }] },
    unite: {
      helperCount: 2,
      feverCarry: 300,
      leftUnits: [{ chessId: 'chess_char_1_13_a', row: 10, col: 4, skillIndex: 0, dir: 'RIGHT', items: [], hpPct: 0.6, sp: 10 }],
    },
    grandAlliance: { enabled: true, seats: 8, relayRound: 2, helpers: 5 },
    oneForAll: { enabled: true, bandId: 'band_amiya' },
  });

  assert.equal(uniteSpec.kind, 'unite');
  assert.equal(uniteSpec.players.length, 2);
  assert.equal(uniteSpec.players[0].colOffset, 8, 'first Unite helper on Right colOffset 8');
  assert.equal(uniteSpec.players[1].colOffset, 0, 'second Unite helper on Left colOffset 0');
  assert.equal(uniteSpec.players[0].bandId, 'band_amiya', 'One For All syncs bandId to Right helper');
  assert.equal(uniteSpec.players[1].bandId, 'band_amiya', 'One For All syncs bandId to Left helper');
  assert.equal(uniteSpec.players[0].feverCarry, 300);
  assert.equal(uniteSpec.players[0].units[0].carryState.down, true);
  assert.equal(uniteSpec.players[1].units[0].carryState.hpPct, 0.6);

  const bUnite = createBattleFromSpec(uniteSpec, ds, { logger: QUIET });
  for (let i = 0; i < 15; i++) bUnite.step();
  assert.ok(bUnite.allyUnits.length >= 2);

  // 8-Player Grand Alliance scales Boss Pool to 2x of 4-player pool
  const pool4 = SM.computeSandboxBossPool({ bossId: 'boss_1', modeId: 'mode_multi_abyss', aliveCount: 4, seats: 4, gd, bossPoolHpFn: bossPoolHp });
  const pool8 = SM.computeSandboxBossPool({ bossId: 'boss_1', modeId: 'mode_multi_abyss', aliveCount: 8, seats: 8, gd, bossPoolHpFn: bossPoolHp });
  assert.equal(pool8.poolMax, pool4.poolMax * 2);
});

test('UX overhaul helpers: pickAutoPlaceTile, filterOperatorGroups, and denseItemEntries behave deterministically', () => {
  const tiles = new Map([
    ['9,2', 'melee'],
    ['9,3', 'ranged'],
    ['10,2', 'melee'],
    ['10,3', 'ranged'],
  ]);
  const allows = (rec, key) => {
    const cls = tiles.get(key);
    return cls === 'melee' || rec.position !== 'MELEE';
  };
  const taken = new Set(['9,2']);
  assert.deepEqual(U.pickAutoPlaceTile({ position: 'MELEE' }, tiles, taken, allows), [10, 2], 'melee op skips taken melee tile and picks next legal melee');
  assert.deepEqual(U.pickAutoPlaceTile({ position: 'RANGED' }, tiles, taken, allows), [9, 3], 'ranged op prefers ranged tile first');

  const opGroups = [
    {
      key: 'kjerag',
      title: 'Kjerag',
      bondId: 'kjeragShip',
      isCore: true,
      entries: [
        { key: 'a', label: 'Ashlock', sub: 'T5', pick: { chess: { tier: 5 }, name: 'Ashlock', bonds: ['kjeragShip'] } },
        { key: 'b', label: 'Gnosis', sub: 'Custom T6', pick: { charId: 'char_206_gnosis', tiers: [6], name: 'Gnosis' } },
      ],
    },
    {
      key: 'diy',
      title: 'Custom Squad picks',
      bondId: null,
      isCore: false,
      entries: [
        { key: 'c', label: 'Sakiko', sub: 'Custom T6', pick: { charId: 'char_4182_oblvns', tiers: [6], name: 'Sakiko' } },
      ],
    },
  ];
  const t6 = filterOperatorGroups(opGroups, { tier: 6 });
  assert.equal(t6.length, 2);
  assert.deepEqual(t6[0].entries.map((e) => e.label), ['Gnosis']);
  const customFlat = filterOperatorGroups(opGroups, { customOnly: true, flat: true });
  assert.equal(customFlat.length, 1);
  assert.equal(customFlat[0].entries.length, 2);

  const items = [
    { id: 'i1', name: 'Vickers Blade', tier: 6, isGolden: false },
    { id: 'i2', name: 'Vickers Blade', tier: 6, isGolden: true },
    { id: 'i3', name: 'Aegis Shield', tier: 3, isGolden: false },
  ];
  const eliteOnly = denseItemEntries(items, { form: 'elite', tier: 6 });
  assert.equal(eliteOnly.length, 1);
  assert.equal(eliteOnly[0].key, 'i2');
  assert.equal(denseItemEntries(items, { q: 'shield' }).length, 1);

  // Custom Squad picks are grouped by Arknights class (Vanguard -> Specialist)
  const poolSample = [
    { chess: { chessId: 'chess_char_1_02_a', tier: 1, bonds: ['kjeragShip'], isGolden: false }, name: 'Courier', label: 'Courier · T1' },
    { charId: 'char_4182_oblvns', tiers: [6], rec: { profession: 'WARRIOR' }, name: 'Sakiko Togawa', label: 'Sakiko Togawa · Custom T6' },
    { charId: 'char_206_gnosis', tiers: [6], rec: { profession: 'SUPPORT' }, name: 'Gnosis', label: 'Gnosis · Custom T6' },
    { charId: 'char_4065_judge', tiers: [6], rec: { profession: 'PIONEER' }, name: 'Penance', label: 'Penance · Custom T6' },
  ];
  const grouped = operatorGroups(poolSample, ['kjeragShip']);
  const customTitles = grouped.filter((g) => g.isCustom).map((g) => g.title);
  assert.deepEqual(customTitles, ['Custom · Vanguard', 'Custom · Guard', 'Custom · Supporter']);
  const customOnly = filterOperatorGroups(grouped, { customOnly: true });
  assert.equal(customOnly.length, 3);
  assert.deepEqual(customOnly.map((g) => g.title), ['Custom · Vanguard', 'Custom · Guard', 'Custom · Supporter']);
});
