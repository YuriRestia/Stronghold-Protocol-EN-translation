// (fork) rlbot #197: tests for SurrogateBattle, surrogate-arrange (M=1 skips rehearsal), inject-random, and DIY_PRESETS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { validateDiyPicks } from '../../shared/diy.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { DIY_PRESETS } from '../../server/match/botTacticsDiy.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { initMlp } from '../../server/match/ml/mlp.js';
import { GameData } from '../../server/match/gamedata.js';
import { DP_HEAD_SPECS, DP_STATE_DIM, extractDpRowsFromRecord } from '../../server/match/ml/dpFeatures.js';
import { DP_BUY, dpProfileTactics } from '../../server/match/botTacticsDp.js';
import { registerModel, clearModels } from '../../server/match/ml/modelRegistry.js';
import { RECIPES_MODEL_KEY } from '../../server/match/botTacticsRecipes.js';
import { COMP_GOALS_MODEL_KEY } from '../../server/match/botCompRouter.js';
import { getModel } from '../../server/match/ml/modelRegistry.js';
import { SURROGATE_FEATURE_NAMES, extractBattleFeatures } from '../../server/match/ml/surrogateFeatures.js';
import { createSurrogateBattleClass } from '../../server/match/ml/SurrogateBattle.js';
import { makeMatch, checkInvariants } from './harness.js';

const QUIET = { info() {}, debug() {}, warn() {}, error() {} };
const DATA = getData({ log: QUIET });

test('DIY_PRESETS: nothing, classic, oldmeta, newmeta all pass validateDiyPicks with KITTED_CHARS', () => {
  for (const [name, picks] of Object.entries(DIY_PRESETS)) {
    if (name === 'nothing') {
      assert.equal(picks, null);
      continue;
    }
    const res = validateDiyPicks(picks, { data: DATA, kitted: KITTED_CHARS });
    assert.ok('ok' in res && res.ok, `${name} failed validateDiyPicks: ${JSON.stringify(res)}`);
    assert.deepEqual(Object.keys(res.picks).sort(), ['chess_char_5_diy1_a', 'chess_char_5_diy2_a']);
  }
});

test('SurrogateBattle: runs a full solo match without real Battle stepping', () => {
  const model = initMlp({
    kind: 'battle-surrogate', modelId: 'ff-test', size: 'small',
    hiddenSizes: [16, 8], inputDim: SURROGATE_FEATURE_NAMES.length, outputDim: 3, seed: 13,
  });
  const BattleClass = createSurrogateBattleClass(model, DATA);
  const h = makeMatch({
    mode: 'solo', difficulty: 'ABYSS', botStrategy: 'evobot', seed: 105, BattleClass, botRehearsal: 0,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    h.start();
    const ended = h.runToEnd();
    assert.ok(ended, 'fast-forward match must finish');
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
  } finally {
    h.m.dispose();
  }
});

test('surrogate-arrange with topM=1 turns off rehearsal completely', () => {
  const surrogate = initMlp({
    kind: 'battle-surrogate', modelId: 'surr-m1', size: 'small',
    hiddenSizes: [16, 8], inputDim: SURROGATE_FEATURE_NAMES.length, outputDim: 3, seed: 19,
  });
  const strategy = profileFromData({
    id: 'surr-m1-profile',
    models: { surrogate },
    tactics: [{ tactic: 'surrogate-arrange', params: { generateN: 10, topM: 1 } }],
  });
  const h = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed: 31, botRehearsal: 6,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  let previewBattles = 0;
  const origNewBattle = h.m.newBattle.bind(h.m);
  h.m.newBattle = (o, opts) => {
    if (opts?.preview) previewBattles++;
    return origNewBattle(o, opts);
  };
  try {
    h.start();
    h.runToEnd();
    assert.equal(previewBattles, 0, 'M=1 must not launch any rehearsal preview battles');
  } finally {
    h.m.dispose();
  }
});

test('inject-random: deterministic per seed across full match', () => {
  const run = (seed) => {
    const strategy = profileFromData({
      id: 'inject-det-test',
      tactics: [{ tactic: 'inject-random', params: { maxActions: 3, prob: 0.5, fromRound: 1 } }],
    });
    const h = makeMatch({
      mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: strategy, seed,
      seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
    });
    try {
      h.start();
      h.runToEnd();
      return JSON.stringify(h.m.order[0].stats);
    } finally { h.m.dispose(); }
  };
  assert.equal(run(202), run(202), 'same seed must inject identical actions');
});

test('extractDpRowsFromRecord: end-of-round pass keeps remaining funds, not next-round or start-of-round funds', () => {
  const gd = new GameData(DATA);
  const rec = {
    mode: 'solo',
    bossRound: 14,
    seats: [{ seat: 's0', band: 'band_cannot' }],
    result: { victory: true, roundsPassed: 10 },
    rounds: [
      { r: 1, seats: { s0: { lp: 30, level: 1, funds: 0, deployed: 2, value: 4, elites: 0, items: 0, units: ['chess_char_1_17_a', 'chess_char_1_09_a'], bonds: [], layers: 0 } } },
      { r: 2, seats: { s0: { lp: 30, level: 1, funds: 1, deployed: 3, value: 6, elites: 0, items: 0, units: ['chess_char_1_17_a', 'chess_char_1_09_a', 'chess_char_1_12_a'], bonds: [], layers: 0 } } },
    ],
    actions: [
      { r: 0, s: 's0', a: 'band', id: 'band_cannot' },
      { r: 1, s: 's0', a: 'shop', lvl: 1, ids: ['chess_char_1_17_a', 'chess_char_1_09_a', 'chess_char_1_14_a'] },
      { r: 1, s: 's0', a: 'buy', slot: 0, id: 'chess_char_1_17_a', price: 2 },
      { r: 1, s: 's0', a: 'buy', slot: 1, id: 'chess_char_1_09_a', price: 2 },
      { r: 2, s: 's0', a: 'shop', lvl: 1, ids: ['chess_char_1_12_a', 'chess_char_1_01_a'] },
    ],
  };
  const rows = extractDpRowsFromRecord(rec, gd);
  const buyRows = rows.buy.filter((r) => r.y >= 1 && r.y <= 5);
  const passRows = rows.buy.filter((r) => r.y === 0);
  assert.equal(buyRows.length, 2);
  assert.equal(passRows.length, 2);
  // First buy starts with 4 gold (0 end + 4 spent), slot 0 affordable = 1, leftoverKept = 1
  assert.ok(Math.abs(buyRows[0].x[2] - 4 / 20) < 1e-6);
  assert.equal(buyRows[0].x[DP_STATE_DIM + 4], 1);
  assert.equal(buyRows[0].x[30], 1);
  assert.ok(buyRows[0].x[4] > 0, 'upgradePrice s[4] must be populated');
  assert.equal(buyRows[0].x[11], 1, 'hasFreeHandSlot s[11] must be 1');
  // R1 end-of-round pass after spending all 4 gold must have funds=0 and slot 2 affordable=0
  assert.equal(passRows[0].x[2], 0, 'R1 pass must see funds=0, not R1 start funds');
  assert.equal(passRows[0].x[DP_STATE_DIM + 2 * 10 + 4], 0, 'R1 pass must see unaffordable slot 2');
  // R2 level negative uses start-of-round sv (1 fund in R2)
  assert.equal(rows.level.length, 2);
  assert.ok(rows.level.every((r) => r.y === 0));
  assert.ok(Math.abs(rows.level[1].x[2] - 1 / 20) < 1e-6);
});

test('DP_BUY grouped selection: buys when total buy probability mass beats pass, passes when pass dominates', () => {
  const mkBuyModel = (id, passBias, slotBias) => {
    const m = initMlp({
      kind: 'dp-buy', modelId: id, size: 'small', hiddenSizes: [],
      inputDim: DP_HEAD_SPECS.buy.inputDim, outputDim: DP_HEAD_SPECS.buy.outputDim, seed: 1,
    });
    m.layers[0].w.fill(0);
    m.layers[0].b = [passBias, slotBias, slotBias, slotBias, slotBias, slotBias, -10];
    return { kind: 'decision-point', version: 1, modelId: id, heads: { buy: m } };
  };

  const noopBot = { id: 'noop-test-bot', prepBegin() {}, prepEnd() {} };

  // Case 1: 5 slots each at -0.7 => 5 * exp(-0.7) ≈ 2.48 > exp(0) = 1 => must buy
  registerModel('test-dp-buy-mass', mkBuyModel('test-dp-buy-mass', 0, -0.7));
  const h1 = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: noopBot, seed: 404,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    h1.start();
    assert.ok(h1.drive(() => h1.m.round >= 1 && h1.m.phase === 'PREP'));
    const ps = h1.m.players.get('ai_0');
    const gen = DP_BUY.at.buyLoopSteps({ match: h1.m, player: ps, params: { modelKey: 'test-dp-buy-mass' }, args: [{}] });
    for (const _ of gen) break;
    assert.ok(ps.stats.buys >= 1, 'grouped buy probability mass must trigger a purchase');
  } finally {
    h1.m.dispose();
    clearModels();
  }

  // Case 2: pass at +2.5 vs 5 slots at 0 => exp(2.5) ≈ 12.18 > 5 => must pass without buying
  registerModel('test-dp-pass-dom', mkBuyModel('test-dp-pass-dom', 2.5, 0));
  const h2 = makeMatch({
    mode: 'solo', difficulty: 'NORMAL', fake: true, botStrategy: noopBot, seed: 405,
    seats: [{ seat: 0, playerId: 'ai_0', name: 'AI', isBot: true, connected: true }],
  });
  try {
    h2.start();
    assert.ok(h2.drive(() => h2.m.round >= 1 && h2.m.phase === 'PREP'));
    const ps = h2.m.players.get('ai_0');
    const gen = DP_BUY.at.buyLoopSteps({ match: h2.m, player: ps, params: { modelKey: 'test-dp-pass-dom' }, args: [{}] });
    for (const _ of gen) {}
    assert.equal(ps.stats.buys, 0, 'dominant pass logit must pass strictly');
  } finally {
    h2.m.dispose();
    clearModels();
  }
});

test('profileFromData binds models.recipes and models.compGoals cleanly', () => {
  const recipes = { version: 1, buckets: { 'act2autochess_m04|boss|boss_7': [] } };
  const compGoals = { version: 1, goals: [{ id: 'test_goal', coreBond: 'kjeragShip' }] };
  const strat = profileFromData({
    id: 'test-bind-recipes-goals',
    models: { recipes, compGoals },
    tactics: [
      { tactic: 'comp-router', params: { mode: 'adaptive' } },
      { tactic: 'recipe-arrange', params: { maxRecipes: 2 } },
    ],
  });
  try {
    assert.ok(strat);
    assert.deepEqual(getModel('test-bind-recipes-goals:recipes'), recipes);
    assert.deepEqual(getModel(COMP_GOALS_MODEL_KEY), compGoals);
    assert.equal(getModel(RECIPES_MODEL_KEY), null, 'recipe-arrange uses profile-scoped key, not global default');
  } finally {
    clearModels();
  }
});

test('extractBattleFeatures: resolves RouteSpec spatial geometry, high ground, and boss pool/mirror', () => {
  const idx = Object.fromEntries(SURROGATE_FEATURE_NAMES.map((n, i) => [n, i]));
  // Normal battle on act2autochess_m04: ground path 9,10->9,2 goes through (9,9) and (10,8)...(10,4),(9,4),(9,3)
  const normalSpec = {
    kind: 'normal',
    round: 6,
    stageId: 'act2autochess_m04',
    routes: [{ motion: 'WALK', start: [9, 10], end: [9, 2], checkpoints: [] }],
    players: [{
      playerId: 's0',
      units: [
        // Melee blocker standing on road tile (10, 4) facing RIGHT
        { uid: 1, kind: 'chess', chessId: 'chess_char_1_02_a', row: 10, col: 4, dir: 'RIGHT', items: [] },
        // Ranged unit on HIGH ground (10, 2) facing RIGHT covering road tiles (9..11, 3..4)
        { uid: 2, kind: 'chess', chessId: 'chess_char_1_01_a', row: 10, col: 2, dir: 'RIGHT', items: [] },
      ],
    }],
    spawns: [{ enemyKey: 'enemy_1007_slime', count: 5 }],
  };
  const fn = extractBattleFeatures(normalSpec, normalSpec.players[0], DATA);
  assert.ok(fn[idx.routeCoverDps] > 0, `expected routeCoverDps > 0, got ${fn[idx.routeCoverDps]}`);
  assert.equal(fn[idx.roadBlockers], 1, 'melee blocker on road tile (10,4) should count');
  assert.ok(fn[idx.roadBlockCap] >= 1, 'roadBlockCap should be >= 1');
  assert.equal(fn[idx.meleeOnRoad], 1, 'meleeOnRoad should be 1');
  assert.equal(fn[idx.rangedHighGround], 1, 'ranged unit on HIGH tile (10,2) should count');
  assert.ok(fn[idx.rangeOverlapOnRoute] >= 1, 'two units covering (10,4) should give overlap >= 1');

  // Boss battle with spec.boss.poolMax (as in saved records) and board-coord units on side L and mirrored side R
  const bossSpec = {
    kind: 'boss',
    round: 14,
    stageId: 'act2autochess_m04',
    boss: { poolHp: 4000000, poolMax: 4000000 },
    routes: [{ motion: 'WALK', start: [2, 10], end: [1, 3], checkpoints: [] }],
    players: [
      {
        playerId: 's0',
        side: 'L',
        units: [{ uid: 1, kind: 'chess', chessId: 'chess_char_1_17_a', row: 9, col: 6, dir: 'RIGHT', items: [] }],
      },
      {
        playerId: 's1',
        side: 'R',
        mirror: true,
        units: [{ uid: 2, kind: 'chess', chessId: 'chess_char_1_17_a', row: 9, col: 6, dir: 'RIGHT', items: [] }],
      },
    ],
    spawns: [{ enemyKey: 'enemy_1007_slime', count: 1 }],
  };
  const fbL = extractBattleFeatures(bossSpec, bossSpec.players[0], DATA);
  const fbR = extractBattleFeatures(bossSpec, bossSpec.players[1], DATA);
  assert.equal(fbL[idx.bossPoolHpNorm], 4, 'bossPoolHpNorm should read spec.boss.poolMax');
  assert.ok(fbL[idx.routeCoverDps] > 0, `expected boss L routeCoverDps > 0, got ${fbL[idx.routeCoverDps]}`);
  assert.equal(fbR[idx.avgCol], fbL[idx.avgCol], 'avgCol stays board-relative across L/R');
});
