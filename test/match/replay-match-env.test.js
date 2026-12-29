// Tests for browser-safe MatchCore / replayMatchEnv and recordModel timeline reconstruction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { replayModuleFiles } from '../../server/http/botModules.js';
import { createReplayWorkerEnv, listReplayBots, runBrowserMatch } from '../../server/match/replayMatchEnv.js';
import { getData } from '../../server/data.js';
import { buildReplayTimeline, describeAction } from '../../public/js/replay/recordModel.js';

test('replayModuleFiles() includes MatchCore/replayMatchEnv and excludes Node/Match/LLM modules', () => {
  const files = replayModuleFiles();
  for (const name of ['replayMatchEnv.js', 'MatchCore.js', 'PlayerState.js', 'records.js', 'scheduler.js', 'match/infra.js']) {
    assert.ok(files.has(name), `expected ${name} in replayModuleFiles()`);
  }
  for (const name of ['Match.js', 'llmGate.js', 'llmRelease.js', 'botStrategies.js', 'externalAI.js', 'host/entry.js']) {
    assert.ok(!files.has(name), `${name} must not enter browser replay Worker`);
  }
  for (const [name, file] of files) {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      assert.ok(!/(?<![.\w])(process\.|Buffer\b|__dirname|__filename|require\()/.test(line), `${name}:${i + 1} ${line.trim()}`);
    });
  }
});

test('runBrowserMatch runs a deterministic 4-bot match with snapshots, traces, and reversible timeline', async () => {
  const data = getData({ log: { info() {}, warn() {}, error() {}, debug() {} } });
  const env = createReplayWorkerEnv(data);
  const bots = listReplayBots();
  assert.ok(bots.includes('legacy'));

  const out = await runBrowserMatch(env, {
    mode: 'coop',
    players: 4,
    difficulty: 'FUNNY',
    seed: 7,
    botStrategy: 'legacy',
    botRehearsal: 0,
    captureSnapshots: true,
    trace: true,
  });

  assert.equal(out.cancelled, false);
  assert.ok(out.record);
  assert.equal(out.record.seats.length, 4);
  assert.ok(out.record.rounds.length >= 1);
  assert.ok(out.record.actions.length > 0);
  assert.ok(out.record.battles.length > 0);
  assert.ok(out.snapshots && Object.keys(out.snapshots.actionSnapshots).length > 0);

  // Build timeline in Rich Snapshot Mode and scrub backward & forward
  const richTl = buildReplayTimeline({
    record: out.record,
    snapshots: out.snapshots,
    traces: out.traces,
    data,
  });
  assert.equal(richTl.meta.hasRichSnapshots, true);
  assert.ok(richTl.rounds.length >= 1);
  const r1Steps = richTl.rounds[0].prepBySeat.s0;
  assert.ok(r1Steps.length >= 1);
  const lastState = r1Steps[r1Steps.length - 1].getState();
  const firstState = r1Steps[0].getState();
  assert.ok(firstState.priv && firstState.priv.shop);
  assert.ok(lastState.priv && Array.isArray(lastState.priv.board));
  assert.ok(describeAction(r1Steps[r1Steps.length - 1].action, data).label.length > 0);

  // Build timeline in Pure .json.gz Mode (no snapshots) and verify step states still populate
  const pureTl = buildReplayTimeline({
    record: out.record,
    snapshots: null,
    traces: null,
    data,
  });
  assert.equal(pureTl.meta.hasRichSnapshots, false);
  const pureSteps = pureTl.rounds[0].prepBySeat.s0;
  const pureLast = pureSteps[pureSteps.length - 1].getState();
  assert.ok(pureLast.priv && Array.isArray(pureLast.priv.hand));
  assert.ok(pureTl.rounds[0].battleForSeat('s0')?.spec);
});

test('prts is exposed to replay Worker and trace mode is bit-exact zero-drift', async () => {
  const bots = listReplayBots();
  assert.ok(bots.includes('prts'), 'expected prts in listReplayBots()');

  const data = getData({ log: { info() {}, warn() {}, error() {}, debug() {} } });
  const env = createReplayWorkerEnv(data);
  const baseOpts = {
    mode: 'coop',
    players: 4,
    difficulty: 'ABYSS',
    seed: 42,
    botStrategy: 'prts',
    botRehearsal: 0,
    captureSnapshots: false,
  };

  const traced = await runBrowserMatch(env, { ...baseOpts, trace: true });
  const untraced = await runBrowserMatch(env, { ...baseOpts, trace: false });

  assert.equal(traced.cancelled, false);
  assert.equal(untraced.traces.length, 0);
  assert.deepEqual(traced.record.result, untraced.record.result, 'traces must not change match result');
  assert.equal(traced.record.actions.length, untraced.record.actions.length, 'traces must not change action count');

  const stages = new Set(traced.traces.map((t) => t.stage));
  for (const s of ['BAND_DRAFT', 'MACRO', 'PLANNER', 'PLACEMENT']) {
    assert.ok(stages.has(s), `expected PRTS trace stage ${s}`);
  }

  const tl = buildReplayTimeline({
    record: traced.record,
    snapshots: null,
    traces: traced.traces,
    data,
  });
  assert.equal(tl.meta.hasTraces, true);
  assert.ok(tl.rounds[0].tracesBySeat.s0.some((t) => t.stage === 'BAND_DRAFT'));
  assert.ok(tl.rounds.some((r) => (r.tracesBySeat.s0 || []).some((t) => t.stage === 'PLANNER')));
});
