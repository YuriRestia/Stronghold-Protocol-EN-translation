// (fork) rlbot #197: tests for SurrogateBattle, surrogate-arrange (M=1 skips rehearsal), inject-random, and DIY_PRESETS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { validateDiyPicks } from '../../shared/diy.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { DIY_PRESETS } from '../../server/match/botTacticsDiy.js';
import { profileFromData } from '../../server/match/botStrategies.js';
import { initMlp } from '../../server/match/ml/mlp.js';
import { SURROGATE_FEATURE_NAMES } from '../../server/match/ml/surrogateFeatures.js';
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
