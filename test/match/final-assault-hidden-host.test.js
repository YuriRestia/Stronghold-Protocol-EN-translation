// test/match/final-assault-hidden-host.test.js — (fork) staging report 2026-12-13: one human and 3 AI in the Final Assault,
// the human's tab goes to the background mid-fight; live botHost boss field stays alive, first silence re-offers to sole
// eligible human, occluded desktop pump advances rAF-paused authoritative fields, CreditPool catch-up preserves boss HP
// threshold, and LocalBossPool replica mode prevents visual boss death while the server pool still holds HP.
// Run: node --test test/match/final-assault-hidden-host.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataSource } from '../../server/sim/simdata.js';
import { GameData } from '../../server/match/gamedata.js';
import { SharedBossPool, CreditPool } from '../../server/match/finalAssault.js';
import { buildBossWave, setupMatchWaves } from '../../server/match/waves.js';
import { createRng } from '../../server/sim/rng.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { BOSS_SILENCE_MS } from '../../server/match/fields.js';
import { GEO } from '../../shared/constants.js';
import { createBattleRunner } from '../../public/js/battle/runner.js';
import { createStore, initialState } from '../../public/js/store.js';
import * as specMod from '../../server/sim/spec.js';
import { validateC2S } from '../../shared/protocol.js';
import { attachFakeBattleHost } from './fakeBotHost.js';
import { FakeBattle } from './fakeBattle.js';
import { DATA, makeMatch } from './harness.js';

const human = (seat) => ({ seat, playerId: `p_${seat}`, name: `P${seat}`, isBot: false, connected: true });
const bot = (seat) => ({ seat, playerId: `ai_${seat}`, name: `A${seat}`, isBot: true, connected: true });
const DS = new DataSource(DATA, null);
const botOnly = (h) => h.m.fields.find((f) => f.players.every((pid) => h.m.players.get(pid).isBot));

test('hidden host keeps its live botHost boss field on p_0 and Final Assault ends cleared', () => {
  const h = makeMatch({
    mode: 'coop', difficulty: 'FUNNY', seats: [human(0), bot(1), bot(2), bot(3)], seed: 9108,
    fake: true, clientCombat: true, instant: false, hostId: 'p_0',
    script: (b) => (b.kind === 'boss' ? { bossDps: 6000 } : { duration: 2 }),
    botBattles: 'host', botBattleAnswerMs: 1000,
  });
  h.fake = attachFakeBattleHost(h, { ds: DS, BattleClass: FakeBattle });
  h.autoHumans().start();
  assert.ok(h.drive(() => h.m.phase === 'FINAL_ASSAULT'), `reached ${h.m.phase}`);
  const b1 = botOnly(h);
  assert.ok(b1 && b1.botHost);
  assert.equal(b1.authority, 'p_0');

  h.sched.advance(2000);
  h.m.handle('p_0', { t: 'b.botHidden', hidden: true });
  assert.equal(b1.authority, 'p_0', 'hidden host keeps live botHost boss field');
  assert.equal(b1.mode, 'client');
  assert.equal(b1.done, false);

  // human's own field goes silent past BOSS_SILENCE_MS → server takeover, while hidden p_0's Worker keeps b1 live
  h.clients.get('p_0').o.mute = true;
  h.sched.advance(BOSS_SILENCE_MS + 2000);
  assert.equal(b1.done, false, 'b1 stays live while Worker still reports');

  assert.ok(h.run(() => h.m.phase !== 'FINAL_ASSAULT', { maxSteps: 3e6 }));
  assert.equal(h.m._finalEnding, 'cleared');
  assert.equal(h.m.bossPool.hp, 0);
  assert.equal(b1.resultSource, 'client');
  h.m.dispose();
});

test('1st silence re-offers botHost boss field live to sole connected non-demoted human; 2nd silence gives up', () => {
  let mute = true;
  const h = makeMatch({
    mode: 'coop', difficulty: 'FUNNY', seats: [human(0), bot(1), bot(2), bot(3)], seed: 9108,
    fake: true, clientCombat: true, instant: false, hostId: 'p_0',
    script: (b) => (b.kind === 'boss' ? { bossDps: 200 } : { duration: 2 }),
    botBattles: 'host', botBattleAnswerMs: 1000,
  });
  h.fake = attachFakeBattleHost(h, { ds: DS, BattleClass: FakeBattle });
  h.fake.mute = () => mute;
  h.autoHumans().start();
  assert.ok(h.drive(() => h.m.phase === 'FINAL_ASSAULT'), `reached ${h.m.phase}`);
  const b1 = botOnly(h);
  assert.equal(b1.authority, 'p_0');

  // 1st silence: strike 1 (< BOT_HOST_STRIKES), re-offered live to p_0 instead of giving up
  h.sched.advance(BOSS_SILENCE_MS + 500);
  assert.equal(h.m._botHostStrikes.get('p_0'), 1);
  assert.equal(h.m._botHostDemoted.has('p_0'), false);
  assert.equal(b1.authority, 'p_0');
  assert.equal(b1.done, false);
  const frames = h.allTo('p_0', 'b.botBattle').filter((m) => m.battleId === b1.battleId);
  assert.equal(frames.length, 2, 'b1 re-offered to p_0 on 1st silence');
  assert.ok(frames[1].live.elapsed > 0);

  // If still silent past 2nd BOSS_SILENCE_MS → 2nd strike demotes p_0 → synthetic give-up
  h.sched.advance(BOSS_SILENCE_MS + 500);
  assert.equal(h.m._botHostStrikes.get('p_0'), 2);
  assert.equal(h.m._botHostDemoted.has('p_0'), true);
  assert.equal(b1.done, true);
  assert.equal(b1.resultSource, 'none');
  assert.deepEqual(h.m.fields.filter((f) => f.botHost && !f.done), []);
  h.m.dispose();
});

test('occluded desktop window (doc.hidden === false, rAF paused): pump() steps authoritative battle past 500 ms', async () => {
  let t = 1000;
  const frames = [];
  const intervals = [];
  const sent = [];
  const handlers = new Map();
  const net = {
    on(type, fn) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(fn); return () => handlers.get(type).delete(fn); },
    emit(type, msg) { for (const fn of handlers.get(type) || []) fn({ t: type, ...msg }); },
    send(type, fields) { const msg = { ...fields, t: type }; assert.equal(validateC2S(msg), null); sent.push(msg); return true; },
    request(type, fields) { const msg = { ...fields, t: type, rid: 1 }; assert.equal(validateC2S(msg), null); sent.push(msg); return Promise.resolve({ t: 'ok' }); },
  };
  const runner = createBattleRunner({
    net, store: createStore(initialState), doc: { hidden: false, addEventListener() {} },
    now: () => t,
    raf: (fn) => { frames.push(fn); return frames.length; }, caf: () => {},
    setInterval: (fn) => { intervals.push(fn); return intervals.length; }, clearInterval: () => {},
    loadSim: async () => ({ spec: specMod, ds: DS }),
    logger: { error() {}, warn() {}, info() {}, debug() {} },
  });
  const spec = {
    battleId: 'occ.14.1.b2', fieldId: 'b2', kind: 'boss', seed: 1, modeId: 'mode_multi_funny', round: 14, stageId: 'act2autochess_m01',
    rect: { ...GEO.BOSS_RECT }, timeLimit: null,
    players: [{ playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {}, playerEffects: [] }],
    spawns: [{ time: 0, enemyKey: 'enemy_9033_acdeer', count: 1, interval: 1, routeIndex: 0, tag: 'boss' }],
    routes: [{ motion: 'WALK', start: [3, 10], end: [2, 2], checkpoints: [[2, 3]], steps: [{ t: 'wait', s: 999 }, { t: 'move', p: [2, 3] }] }],
    flags: { layerGainsEnabled: false, dpInit: 10, dpPerSec: 1, dpMax: 99 },
    boss: { poolHp: 100000, poolMax: 100000 },
  };
  await runner.onStart({ battleId: spec.battleId, fieldId: 'b2', kind: 'boss', spec, authoritative: true, elapsed: 0, speed: 2 });
  const e = runner._entries.get(spec.battleId);
  assert.ok(e && e.battle);
  assert.equal(e.battle.tickCount, 0);

  // Within 500 ms of lastFrameAt, pump() does not double-step while rAF is expected
  t += 250;
  for (const fn of intervals) fn();
  assert.equal(e.battle.tickCount, 0);

  // rAF never fires (window occluded while doc.hidden === false): past 500 ms pump() takes over stepping & b.progress
  t += 400;
  for (const fn of intervals) fn();
  assert.ok(e.battle.tickCount > 0, 'pump stepped occluded authoritative battle');
  assert.ok(sent.some((m) => m.t === 'b.progress' && m.battleId === spec.battleId), 'b.progress sent while occluded');
  runner.dispose();
});

test('Item #3: CreditPool catch-up avoids early Samivilin Madness at t=0, and replica LocalBossPool never kills boss while serverHp > 0', async () => {
  // 1) CreditPool catch-up on Samivilin (boss_7) when shared pool is already < 50% HP
  const gd = new GameData(DATA, 'mode_multi_hard');
  const setup = setupMatchWaves(gd, createRng(3));
  const wave = buildBossWave(gd, createRng(1), setup.factions, 14, { bossId: 'boss_7', solo: false });
  const maxHp = gd.boss('boss_7').bloodPoint.HARD;
  const spec = buildBattleSpec({
    battleId: 't.samivilin', fieldId: 'b2', kind: 'boss', seed: 11, modeId: 'mode_multi_hard', round: 14, stageId: 'act2autochess_m01',
    rect: { ...GEO.BOSS_RECT }, timeLimit: null,
    players: [
      { playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {}, playerEffects: [] },
      { playerId: 'ai_2', seat: 1, side: 'R', colOffset: 8, units: [], bonds: {}, playerEffects: [] },
    ],
    spawns: wave.spawns.filter((s) => s && gd.enemy(s.enemyKey)),
    routes: wave.routes, flags: { layerGainsEnabled: false, ...gd.dp }, enemyOverrides: wave.overrides, waveId: wave.templateId,
    bossId: 'boss_7', boss: { poolHp: maxHp, poolMax: maxHp },
  });
  const pool = new SharedBossPool(maxHp);
  pool.damage('ai_1', maxHp * 0.35);
  pool.damage('p_0', maxHp * 0.30); // real pool at 35% HP (< 50% Madness threshold)
  const credit = new CreditPool(pool, { acked: maxHp * 0.30 });
  assert.equal(credit.hp, maxHp * 0.65, 'catch-up hp includes this field\'s un-replayed acked damage');
  const srvBattle = createBattleFromSpec(spec, undefined, { sharedBoss: credit, recordEvents: false, quiet: true });
  for (let i = 0; i < 60; i++) srvBattle.step();
  const deer = srvBattle.enemies.find((e) => e.alive && e.isBoss);
  assert.ok(deer, 'Samivilin spawned');
  assert.equal(deer.buffs.some((b) => b.key === 'boss:madness'), false, 'no false Madness at t=0 during CreditPool catch-up');

  // 2) LocalBossPool replica mode after b.end takeover prevents client battle from locally killing Samivilin while serverHp > 0
  let t = 1000;
  const frames = [];
  const snaps = [];
  const handlers = new Map();
  const net = {
    on(type, fn) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(fn); return () => handlers.get(type).delete(fn); },
    emit(type, msg) { for (const fn of handlers.get(type) || []) fn({ t: type, ...msg }); },
    send() { return true; },
    request() { return Promise.resolve({ t: 'ok' }); },
  };
  const runner = createBattleRunner({
    net, store: createStore(initialState), doc: { hidden: false, addEventListener() {} },
    now: () => t, raf: (fn) => { frames.push(fn); return frames.length; }, caf: () => {},
    setInterval: () => 1, clearInterval: () => {}, loadSim: async () => ({ spec: specMod, ds: DS }),
    logger: { error() {}, warn() {}, info() {}, debug() {} },
  });
  runner.on('snap', (s) => snaps.push(s));
  await runner.onStart({ battleId: spec.battleId, fieldId: 'b2', kind: 'boss', spec, authoritative: true, elapsed: 0, speed: 2 });
  const e = runner._entries.get(spec.battleId);
  assert.equal(e.battle.sharedBoss.replica, false);

  // Server takes over b2 and broadcasts pool with remaining HP = 10000
  net.emit('b.pool', { hp: 10000, max: maxHp, teamLp: 50, acked: { b2: 0 } });
  net.emit('b.end', { battleId: spec.battleId, fieldId: 'b2', reason: 'takeover' });
  assert.equal(e.authoritative, false);
  assert.equal(e.battle.sharedBoss.replica, true);

  // Even if the client replica deals > 10000 local damage, Samivilin stays alive and HUD/snap.boss holds 10000
  const localDeer = (() => {
    for (let i = 0; i < 60 && !e.battle.enemies.some((x) => x.alive && x.isBoss); i++) e.battle.step();
    return e.battle.enemies.find((x) => x.alive && x.isBoss);
  })();
  assert.ok(localDeer);
  e.battle.dealDamage(null, localDeer, { amount: 50000, type: 'true' });
  t += 100;
  for (const fn of frames.splice(0)) fn(t);
  assert.equal(e.battle.sharedBoss.hp, 10000, 'replica never subtracts local cum - acked below serverHp');
  assert.equal(localDeer.alive, true, 'Samivilin stays alive on screen while server pool > 0');
  assert.equal(e.battle.finished, false);
  assert.equal(snaps.at(-1).boss.hp, 10000);

  // Only when the server pool reaches 0 does the replica kill Samivilin and clear
  net.emit('b.pool', { hp: 0, max: maxHp, teamLp: 50, acked: { b2: 50000 } });
  t += 100;
  for (const fn of frames.splice(0)) fn(t);
  assert.equal(e.battle.sharedBoss.hp, 0);
  assert.equal(localDeer.alive, false);
  assert.equal(e.battle.finished, true);
  assert.equal(e.battle.reason, 'cleared');
  runner.dispose();
});
