// Audio manager (public/js/audio.js): BGM selection, manifest resolution, SFX limiter, and the manager's
// never-throw behaviour with a fake Web Audio implementation.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bgmKeyFor, resolveBgm, SfxLimiter, AudioManager, normalAttackSfx, installAudio, audio, combatTrackFor, COMBAT_TRACK_SWITCH_ROUND, VoiceGate, resultSpeaker, resultVoiceSlot, VOICE_PRIORITY, VOICE_COOLDOWN_MS, voiceLangsOf, effectiveVoiceLang, voiceLine, VOICE_TREES, POP_FADE_S, HELD_ATTACK_LAYERS } from '../../public/js/audio.js';
import { mediaUrl } from '../../public/js/media.js';
import { PHASE } from '../../shared/constants.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'assets.json'), 'utf8'));

// audio.js 取音频时**先请求无扩展名的 /media/…**（正是为了躲开下载管理器对 .mp3 后缀的嗅探），
// 只有那样 404 了才回退到 manifest 里的原始地址。所以「某个音效响了没有」不能拿原始地址去比对——
// 那样断言的是一个客户端永远不会请求的 URL。下面两个助手把比对放到同一条换算上。
/** 这个 manifest 地址被请求过吗（/media/ 形式或 404 后的原始形式）。 */
const asked = (urls, raw) => urls.includes(mediaUrl(raw)) || urls.includes(raw);
/** 这个 manifest 地址被请求了几次。 */
const askedCount = (urls, raw) => urls.filter((u) => u === mediaUrl(raw) || u === raw).length;

describe('bgm selection', () => {
  test('route and phase → key', () => {
    assert.equal(bgmKeyFor('title', null), 'lobby');
    assert.equal(bgmKeyFor('room', null), 'lobby');
    assert.equal(bgmKeyFor('game', null), 'lobby');
    assert.equal(bgmKeyFor('game', { phase: PHASE.INFO_CHECK }), 'lobby');
    assert.equal(bgmKeyFor('game', { phase: PHASE.PREP }), 'prep');
    assert.equal(bgmKeyFor('game', { phase: PHASE.SP_DRAFT }), 'prep');
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT }), 'combat');
    // 联防 has its own track: the official escaped_single / escaped_multi levels declare bgmEvent = corrosion
    assert.equal(bgmKeyFor('game', { phase: PHASE.UNITE }), 'unite');
    // 开战 BGM: the round's own track (combatTrackFor) indexes the manifest's `bgm.combatAlts`
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT }, 0), 'combat:0');
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT }, 1), 'combat:1');
    assert.equal(bgmKeyFor('game', { phase: PHASE.UNITE }, 1), 'unite', '联防 keeps its own track, not the round index');
    assert.equal(bgmKeyFor('game', { phase: PHASE.PREP }, 1), 'prep');
    assert.equal(bgmKeyFor('game', { phase: PHASE.FINAL_ASSAULT, bossId: 'boss_4' }, 1), 'boss:boss_4');
    assert.equal(bgmKeyFor('game', { phase: PHASE.FINAL_ASSAULT, bossId: 'boss_4' }), 'boss:boss_4');
    assert.equal(bgmKeyFor('game', { phase: PHASE.FINAL_ASSAULT }), 'boss');
    assert.equal(bgmKeyFor('game', { phase: PHASE.HIDDEN_CORE, bossId: 'boss_1', hiddenBossId: 'boss_9' }, 1), 'boss:boss_9');
    assert.equal(bgmKeyFor('game', { phase: PHASE.RESULT }), 'lobby');
    assert.equal(bgmKeyFor('weird', null), null);
  });
  test('开战 BGM: the track is fixed per round, not drawn (无畏者 1–7, 骑士之日 8–13)', () => {
    // The mode does not draw its battle theme: the official schedule plays 无畏者 through the early rounds and
    // 骑士之日 from round 8 on (reviewer note — review had this as a per-match 0.5 draw before).
    for (const r of [1, 2, 3, 4, 5, 6, 7]) assert.equal(combatTrackFor(r), 1, `round ${r} plays 无畏者`);
    for (const r of [8, 9, 10, 11, 12, 13]) assert.equal(combatTrackFor(r), 0, `round ${r} plays 骑士之日`);
    assert.equal(COMBAT_TRACK_SWITCH_ROUND, 7, 'the switch sits between round 7 and 8');
    // the boss rounds (14 最终攻势 / 15 隐秘核心) have their own tracks and never ask for combat:<i>
    assert.equal(bgmKeyFor('game', { phase: PHASE.FINAL_ASSAULT, round: 14 }, combatTrackFor(14)), 'boss');
    // an unknown round falls back to the manifest's plain combat track (older manifest / no round yet)
    for (const bad of [null, undefined, 0, -1, NaN, 'x']) assert.equal(combatTrackFor(bad), null, `${bad} ⇒ no index`);
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT, round: 3 }, combatTrackFor(null)), 'combat');
    // both ends of a real run: a solo 标准 match is 9 rounds, so it hears 无畏者 and then 骑士之日
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT, round: 7 }, combatTrackFor(7)), 'combat:1');
    assert.equal(bgmKeyFor('game', { phase: PHASE.COMBAT, round: 8 }, combatTrackFor(8)), 'combat:0');
    // the index↔track mapping this table assumes, from docs/ASSETS.md: combatAlts[0] = m_bat_kazimierz2_1 骑士之日,
    // combatAlts[1] = m_bat_kazimierz2_2 无畏者 (a reordering upstream breaks this test, not the players' ears)
    const alt = manifest.audio.bgm.combatAlts;
    assert.ok(alt[0].loop.includes('m_bat_kazimierz2_1'), `combatAlts[0] is 骑士之日: ${alt[0].loop}`);
    assert.ok(alt[1].loop.includes('m_bat_kazimierz2_2'), `combatAlts[1] is 无畏者: ${alt[1].loop}`);
  });
  test('resolveBgm uses the manifest (boss fallback, intro optional)', () => {
    const lobby = resolveBgm(manifest, 'lobby');
    assert.ok(lobby && typeof lobby.loop === 'string');
    const b4 = resolveBgm(manifest, 'boss:boss_4');
    assert.equal(b4.loop, manifest.audio.bossBgm.boss_4.loop);
    assert.equal(resolveBgm(manifest, 'boss:nope').loop, manifest.audio.bgm.boss.loop);
    // 开战 BGM: combat:<i> → bgm.combatAlts[i], and back to the default combat track when the index (or the whole
    // array, e.g. an older manifest) is missing
    const alts = manifest.audio.bgm.combatAlts;
    assert.ok(Array.isArray(alts) && alts.length >= 2, 'manifest carries the mode’s own battle tracks');
    assert.equal(resolveBgm(manifest, 'combat:0').loop, alts[0].loop);
    assert.equal(resolveBgm(manifest, 'combat:1').loop, alts[1].loop);
    assert.notEqual(alts[0].loop, manifest.audio.bgm.combat.loop, 'a real battle track, not the shop loop');
    assert.equal(resolveBgm(manifest, 'combat:9').loop, manifest.audio.bgm.combat.loop);
    assert.equal(resolveBgm({ audio: { bgm: { combat: { loop: '/shop.mp3' } } } }, 'combat:0').loop, '/shop.mp3');
    assert.equal(resolveBgm(manifest, 'prep').intro, manifest.audio.bgm.prep.intro ?? null);
    // 联防's own track (bgm.unite = corrosion, the official escaped levels' bgmEvent), and the fallback for an older
    // manifest that has no `unite` entry (the music must not go silent)
    const unite = manifest.audio.bgm.unite;
    assert.ok(unite && typeof unite.loop === 'string', 'the manifest carries 联防’s own track');
    assert.equal(resolveBgm(manifest, 'unite').loop, unite.loop);
    assert.equal(resolveBgm(manifest, 'unite').intro, unite.intro ?? null);
    assert.notEqual(unite.loop, manifest.audio.bgm.combat.loop, 'not the shop / default combat loop');
    assert.equal(resolveBgm({ audio: { bgm: { combat: { loop: '/shop.mp3' } } } }, 'unite').loop, '/shop.mp3');
    assert.equal(resolveBgm(null, 'lobby'), null);
    assert.equal(resolveBgm(manifest, null), null);
    assert.equal(resolveBgm(manifest, 'nope'), null);
  });
  test('installAudio: the round\'s own 开战 track, fixed per round and the same on every client', () => {
    const calls = [];
    const origPlay = audio.playBgm;
    audio.playBgm = (k) => { calls.push(k); };
    try {
      const pub = (o) => ({ phase: PHASE.PREP, round: 1, stageId: 'st1', players: [{ playerId: 'p1' }], ...o });
      const state = { route: 'game', match: { public: pub({}) } };
      let fire = null;
      /** One client: its own store subscription (the expected keys below are what its own round yields — the point of
       * the test is that the track follows the round, never moves inside a battle and never differs between clients). */
      const wire = () => installAudio({
        getManifest: () => manifest, getState: () => state, selectRoute: (s) => s.route,
        subscribe: (fn) => { fire = fn; return () => {}; },
      });
      wire();
      assert.equal(calls.at(-1), 'prep', 'the prep keeps the shop track');
      // round 1 ⇒ 无畏者 (combatAlts[1])
      state.match.public = pub({ phase: PHASE.COMBAT });
      fire(state, {}); assert.equal(calls.at(-1), 'combat:1');
      // a re-render / teammate view inside the same battle never moves
      fire(state, {}); assert.equal(calls.at(-1), 'combat:1');
      // 联防 has its OWN track (#110, the official escaped levels' `bgmEvent = corrosion`) — it does not inherit the
      // round's 开战 track
      state.match.public = pub({ phase: PHASE.UNITE });
      fire(state, {}); assert.equal(calls.at(-1), 'unite');
      // …and back to the round's own track in the 作战
      state.match.public = pub({ phase: PHASE.COMBAT });
      fire(state, {}); assert.equal(calls.at(-1), 'combat:1', "back to the round's own track");
      // a second client of the same room hears the same track (its own installAudio, same round)
      calls.length = 0; wire();
      assert.deepEqual(calls, ['combat:1'], 'every client of the match hears the same track');
      // round 7 is the last on 无畏者, round 8 switches to 骑士之日 (combatAlts[0]) — whoever sits in seat 1
      state.match.public = pub({ round: 7, phase: PHASE.COMBAT });
      fire(state, {}); assert.equal(calls.at(-1), 'combat:1');
      state.match.public = pub({ round: 8, phase: PHASE.COMBAT });
      fire(state, {}); assert.equal(calls.at(-1), 'combat:0');
      state.match.public = pub({ round: 8, phase: PHASE.COMBAT, players: [{ playerId: 'p2' }] });
      fire(state, {}); assert.equal(calls.at(-1), 'combat:0', 'the track does not depend on the seats');
      // the boss rounds keep their own tracks
      state.match.public = pub({ phase: PHASE.FINAL_ASSAULT, bossId: 'boss_4' });
      fire(state, {}); assert.equal(calls.at(-1), 'boss:boss_4');
    } finally { audio.playBgm = origPlay; }
  });
});

describe('SfxLimiter', () => {
  test('caps concurrent voices', () => {
    const l = new SfxLimiter({ maxVoices: 3, unitCooldownMs: 0, urlGapMs: 0 });
    assert.ok(l.tryAcquire(0, 1, 'a'));
    assert.ok(l.tryAcquire(0, 2, 'b'));
    assert.ok(l.tryAcquire(0, 3, 'c'));
    assert.equal(l.tryAcquire(0, 4, 'd'), false);
    l.release();
    assert.ok(l.tryAcquire(0, 4, 'd'));
    l.release(); l.release(); l.release(); l.release(); l.release();
    assert.equal(l.active, 0, 'never negative');
  });
  test('(fork) the default budget is the official 32 voices (globalgamemanagers AudioManager m_RealVoiceCount)', () => {
    const l = new SfxLimiter({ unitCooldownMs: 0, urlGapMs: 0 });
    assert.equal(l.maxVoices, 32);
    for (let i = 0; i < 32; i++) assert.ok(l.tryAcquire(0, i, `s${i}`), `voice ${i + 1} plays`);
    assert.equal(l.tryAcquire(0, 99, 'one-more'), false, 'the 33rd waits');
    l.release('s0');
    assert.ok(l.tryAcquire(0, 99, 'one-more'), 'a freed voice is taken');
  });
  test('per-unit cooldown and per-url gap', () => {
    const l = new SfxLimiter({ maxVoices: 99, unitCooldownMs: 100, urlGapMs: 30 });
    assert.ok(l.tryAcquire(0, 'u1', 'x'));
    assert.equal(l.tryAcquire(50, 'u1', 'y'), false, 'same unit too soon');
    assert.equal(l.tryAcquire(10, 'u2', 'x'), false, 'same url too soon');
    assert.ok(l.tryAcquire(40, 'u2', 'x'));
    assert.ok(l.tryAcquire(120, 'u1', 'z'));
    assert.ok(l.tryAcquire(121, null, 'w'), 'no unit key ⇒ only url gap');
  });
  test('at most 2 overlapping copies of one sound (official banks: maxSoundAllowed 2)', () => {
    const l = new SfxLimiter({ maxVoices: 99, unitCooldownMs: 0, urlGapMs: 0 });
    assert.equal(l.maxPerUrl, 2);
    assert.ok(l.tryAcquire(0, 'a', 'heal'));
    assert.ok(l.tryAcquire(1, 'b', 'heal'));
    assert.equal(l.tryAcquire(2, 'c', 'heal'), false, 'a third copy waits');
    assert.ok(l.tryAcquire(2, 'c', 'other'), 'other sounds are not affected');
    l.release('heal');
    assert.ok(l.tryAcquire(3, 'c', 'heal'), 'one ended: room again');
  });
});

// ---- operator battle voice (manifest audio.voice; official priorities, audio_data.json battleVoice) ---------

describe('operator battle voice', () => {
  test('resultVoiceSlot: 完美作战 / 高难 / 漏怪 / 全灭', () => {
    assert.equal(resultVoiceSlot({ perfect: true }), 'resultThree');
    assert.equal(resultVoiceSlot({ perfect: true, hard: true }), 'resultFour', '绝境 / 终极 报 完成高难行动');
    assert.equal(resultVoiceSlot({ perfect: false, leaked: 2, killed: 10, total: 12 }), 'resultTwo');
    assert.equal(resultVoiceSlot({ perfect: false, leaked: 0, killed: 0, total: 12 }), 'resultLose');
    assert.equal(resultVoiceSlot({ perfect: false, leaked: 0, killed: 5, total: 5 }), 'resultThree', 'no leak ⇒ the 完美 line');
    assert.equal(resultVoiceSlot(), 'resultThree');
  });

  test('resultSpeaker: the operators of THAT battle (survivors first), never the field on screen', () => {
    // `mine.unitsEnd` of the finished own battle: operators (char_*) and the board's summon pieces (token_*, no voice)
    const mine = { unitsEnd: [
      { defId: 'char_fallen', alive: false },
      { defId: 'token_1001', alive: true },
      { defId: 'char_a', alive: true },
      { defId: 'char_b', alive: true },
    ] };
    assert.equal(resultSpeaker(mine, () => 0), 'char_a');
    assert.equal(resultSpeaker(mine, () => 0.999), 'char_b', 'a drawn operator, still only the ones standing');
    assert.equal(resultSpeaker(mine, () => 0.4), 'char_a');
    const drawn = new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => resultSpeaker(mine, () => r)));
    assert.deepEqual([...drawn].sort(), ['char_a', 'char_b'], 'a fallen operator or a summon never speaks');
    // the whole squad fell: only then does a fallen operator report the result
    const wiped = { unitsEnd: [{ defId: 'char_fallen', alive: false }, { defId: 'char_also', alive: false }] };
    assert.equal(resultSpeaker(wiped, () => 0), 'char_fallen');
    assert.equal(resultSpeaker(wiped, () => 0.999), 'char_also');
    // no operator on that field at all — summons only, an empty list, or a payload without `unitsEnd` (an older
    // server): no line. There is deliberately NO fallback to the operators currently tracked for the field on screen —
    // that fallback is what made a watched team-mate's operator say the viewer's line (review on #73).
    assert.equal(resultSpeaker({ unitsEnd: [{ defId: 'token_1', alive: true }] }, () => 0), null);
    assert.equal(resultSpeaker({ unitsEnd: [] }), null);
    assert.equal(resultSpeaker({}), null);
    assert.equal(resultSpeaker(null), null);
    assert.equal(resultSpeaker(undefined), null);
    assert.equal(resultSpeaker({ unitsEnd: [{ alive: true }] }, () => 0), null, 'a unit without a defId');
    assert.equal(resultSpeaker({ unitsEnd: [{ defId: 'enemy_1007_slime', alive: true }] }, () => 0), null, 'an enemy');
  });

  test('resultSpeaker on a real battle result: unitsEnd names the chess, the chess record gives the speaking operator', () => {
    // the sim reports each unit by its chess id (sim/Battle.js unitsEnd defId = the chess record's id), so the line needs
    // the chess → charId step the game screen passes (data.lookup('chess', id).charId); without it no battle ever spoke
    const chessTable = JSON.parse(readFileSync(path.join(ROOT, 'data', 'chess.json'), 'utf8'));
    const id = 'chess_char_1_01_a';
    assert.equal(chessTable[id]?.charId, 'char_498_inside');
    const h = makeBattle({ defs: { chess: { [id]: chessRec({ id }) } }, units: [{ chessId: id, row: 10, col: 4 }], content: 'none' });
    const mine = Object.values(h.runToEnd(30).perPlayer)[0];
    assert.equal(mine.unitsEnd[0].defId, id, 'the result carries the chess id, not the charId');
    assert.equal(resultSpeaker(mine, () => 0), null, 'no chess → charId step: silent (the 0.1.4 bug)');
    assert.equal(resultSpeaker(mine, () => 0, (defId) => chessTable[defId]?.charId ?? null), 'char_498_inside');
  });

  test('VoiceGate: one line at a time, a global gap, per-unit cooldowns, higher priority takes over', () => {
    assert.ok(VOICE_PRIORITY.start > VOICE_PRIORITY.skill1 && VOICE_PRIORITY.skill1 > VOICE_PRIORITY.place, 'the official order');
    assert.ok(VOICE_PRIORITY.resultThree > VOICE_PRIORITY.skill1 && VOICE_PRIORITY.resultThree < VOICE_PRIORITY.faceEnemy);
    assert.equal(VOICE_COOLDOWN_MS.skill1, 10000, 'official SKILL_ACTIVE 10 s');
    const g = new VoiceGate({ gapMs: 1000 });
    assert.equal(g.request('start', 1, 0), 'play');
    g.start('start', 1, 0);
    assert.equal(g.request('skill1', 2, 500), 'drop', 'one voice at a time (a lower priority waits)');
    assert.equal(g.request('start', 3, 500), 'drop', 'the same priority does not interrupt');
    assert.equal(g.request('faceEnemy', 3, 500), 'drop', '90 < 100 + margin');
    g.release();
    assert.equal(g.request('place', 1, 900), 'drop', 'the global gap is not over');
    assert.equal(g.request('place', 1, 1000), 'play');
    g.release();
    const g2 = new VoiceGate({ gapMs: 0 });
    assert.equal(g2.request('skill1', 'u1', 0), 'play');
    g2.start('skill1', 'u1', 0);
    g2.release();
    assert.equal(g2.request('skill1', 'u1', 5000), 'drop', 'the unit cooldown');
    assert.equal(g2.request('skill1', 'u2', 5000), 'play', 'another unit is unaffected');
    g2.release();
    assert.equal(g2.request('skill1', 'u1', 10000), 'play', 'cooldown over');
    g2.release();
    g2.reset();
    assert.equal(g2.request('skill1', 'u1', 10001), 'play', 'a new battle inherits no cooldown');
  });

  test('选中干员 on every tap (0.2.2; official FOCUS_CHAR: priority 10, cooldown 0): the prep speaks too, an idle channel always answers, a newer tap replaces it, a higher line is never interrupted', async () => {
    // the owner's request of 2026-10-08 「添加一下干员点击上去的语气一样的语音」: the game screen lets the detail panel speak
    // in every phase — a tap on a piece in the field / hand, a shop card — not only while a battle runs
    const game = readFileSync(path.join(ROOT, 'public/js/screens/game.js'), 'utf8');
    assert.match(game, /<\$\{DetailPanel\}[^`]*?voice=\$\{true\}/, 'the detail panel speaks outside battle too');
    assert.doesNotMatch(game, /voice=\$\{combat\}/);
    assert.equal(VOICE_PRIORITY.select, 10, 'official FOCUS_CHAR priority');
    assert.equal(VOICE_COOLDOWN_MS.select, 0, 'official FOCUS_CHAR cooldown 0');
    const g = new VoiceGate();                     // the real 1.2 s global gap
    assert.equal(g.request('select', null, 0), 'play');
    g.start('select', null, 0); g.release();       // tap A, its line ended
    assert.equal(g.request('select', null, 300), 'play', 'an idle channel: the global gap never drops a tap');
    g.start('select', 'u1', 300); g.release();
    assert.equal(g.request('select', 'u1', 400), 'play', 'no cooldown either, keyed or not');
    g.start('select', null, 400);
    assert.equal(g.request('select', null, 600), 'preempt', 'a newer tap replaces the 选中 line on air (overlapIfSamePriority)');
    g.start('select', null, 600);
    assert.equal(g.request('place', 'u2', 700), 'preempt', '部署 (20) still takes the channel from 选中 (10)');
    g.start('place', 'u2', 700);
    assert.equal(g.request('select', null, 800), 'drop', 'a tap never interrupts a higher-priority line');
    g.reset();
    g.start('skill1', 'u3', 0);
    assert.equal(g.request('select', null, 100), 'drop', '… nor a 作战中 line');
    g.reset();
    // a tap starts no gap of its own (review of fb7-voices): a 部署 at 0 holds the battle lines until 1200; a tap at 500
    // answers, its short line ends at 944, and a 作战中 the battle asks for once at 1300 still plays (it was dropped: the
    // tap had moved the gap's start to 500)
    g.start('place', 'u4', 0); g.release();
    assert.equal(g.request('select', null, 500), 'play');
    g.start('select', null, 500); g.release();
    assert.equal(g.request('skill1', 'u5', 1100), 'drop', 'inside the 部署 gap a battle line still waits');
    assert.equal(g.request('skill1', 'u5', 1300), 'play', 'the gap ends where the 部署 put it: the tap did not restart it');
    g.reset();
    g.start('select', null, 0); g.release();
    assert.equal(g.request('place', 'u6', 100), 'play', 'a battle line right after a tap: no gap behind a 选中 line');
    g.reset();
    // the manager: two taps 0.3 s apart in the prep (no battle, the real gate) both speak, the second replacing the first
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const vm = { audio: { sfx: { ui: {}, battle: {}, units: {} }, voice: { char_a: { select: '/v/a_sel.mp3' }, char_b: { select: '/v/b_sel.mp3' } } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voice('char_a', 'select'), true, 'tap A');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_sel.mp3');
      assert.equal(a.voice('char_b', 'select'), true, 'tap B while A still speaks');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/b_sel.mp3', 'B replaced A');
      a._stopVoice();                              // B ended
      assert.equal(a.voice('char_a', 'select'), true, 'tap A again right after: no gap');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('语音语言 (0.2.2): 日本語 plays audio.voiceJp — the same slots and file names — and falls back to the Chinese line per slot and per line', async () => {
    const audioM = {
      voice: { char_a: { select: ['/a/voice/cn/char_a/cn_021.mp3', '/a/voice/cn/char_a/cn_022.mp3'], place: '/a/voice/cn/char_a/cn_023.mp3', start: '/a/voice/cn/char_a/cn_019.mp3' } },
      voiceJp: { char_a: { select: ['/a/voice/jp/char_a/cn_021.mp3', '/a/voice/jp/char_a/cn_022.mp3'], place: '/a/voice/jp/char_a/cn_023.mp3' } },
    };
    assert.deepEqual(voiceLine(audioM, 'char_a', 'place'), { url: '/a/voice/cn/char_a/cn_023.mp3', fallback: null }, '中文 by default');
    assert.deepEqual(voiceLine(audioM, 'char_a', 'place', 'cn'), { url: '/a/voice/cn/char_a/cn_023.mp3', fallback: null });
    assert.deepEqual(voiceLine(audioM, 'char_a', 'place', 'jp'), { url: '/a/voice/jp/char_a/cn_023.mp3', fallback: '/a/voice/cn/char_a/cn_023.mp3' });
    // a drawn line keeps its Chinese twin as the fallback (选中干员2 ⇒ 选中干员2)
    assert.deepEqual(voiceLine(audioM, 'char_a', 'select', 'jp', () => 0.99), { url: '/a/voice/jp/char_a/cn_022.mp3', fallback: '/a/voice/cn/char_a/cn_022.mp3' });
    assert.deepEqual(voiceLine(audioM, 'char_a', 'select', 'jp', () => 0), { url: '/a/voice/jp/char_a/cn_021.mp3', fallback: '/a/voice/cn/char_a/cn_021.mp3' });
    assert.deepEqual(voiceLine(audioM, 'char_a', 'start', 'jp'), { url: '/a/voice/cn/char_a/cn_019.mp3', fallback: null }, 'a slot the JP tree lacks: the Chinese line');
    assert.equal(voiceLine(audioM, 'char_zz', 'select', 'jp'), null, 'an operator no dub voices (stand-ins, 盟约·辅助干员, summons) stays silent');
    assert.equal(voiceLine({ voice: {} }, 'char_a', 'select', 'jp'), null);
    assert.equal(voiceLine(null, 'char_a', 'select', 'jp'), null);
    assert.deepEqual(voiceLine({ voice: audioM.voice }, 'char_a', 'place', 'jp'), { url: '/a/voice/cn/char_a/cn_023.mp3', fallback: null }, 'a manifest without voiceJp');
    // the real manifest: every operator with a Chinese line has its Japanese twin
    const real = voiceLine(manifest.audio, 'char_263_skadi', 'select', 'jp', () => 0);
    assert.match(real.url, /^\/assets\/audio\/voice\/jp\/char_263_skadi\/cn_021\.mp3$/);
    assert.equal(real.fallback, '/assets/audio/voice/cn/char_263_skadi/cn_021.mp3');

    // the manager: the setting picks the tree; a JP file the host lacks (404) plays the Chinese one, holding the channel
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    const missing = new Set(['/a/voice/jp/char_a/cn_023.mp3', mediaUrl('/a/voice/jp/char_a/cn_023.mp3')]);
    globalThis.fetch = async (u) => { urls.push(u); return missing.has(u) ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const tick = () => new Promise((r) => setTimeout(r, 10));
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => ({ audio: { sfx: { ui: {}, battle: {}, units: {} }, ...audioM } }) });
      a.voiceGate = new VoiceGate({ gapMs: 0 });   // the gap itself is covered above
      a.install();
      fw.fire('pointerdown');
      await tick();
      assert.equal(a.voiceLang, 'cn');
      a.setVoiceLang('jp');
      assert.equal(a.voiceLang, 'jp');
      assert.equal(a.voice('char_a', 'select'), true);
      await tick();
      assert.match(a.voiceNode?.url ?? '', /^\/a\/voice\/jp\/char_a\/cn_02[12]\.mp3$/, '日本語: the JP line');
      a._stopVoice();
      assert.equal(a.voice('char_a', 'place', { unitKey: 1 }), true);
      await tick(); await tick();
      assert.ok(asked(urls, '/a/voice/jp/char_a/cn_023.mp3'), 'the JP file was asked for first');
      assert.equal(a.voiceNode?.url, '/a/voice/cn/char_a/cn_023.mp3', 'the host lacks it: the Chinese line of the same name plays');
      assert.equal(a.voice('char_a', 'place', { unitKey: 2 }), false, 'the fallback holds the channel like any line');
      a._stopVoice();
      a.setVoiceLang('cn');
      assert.equal(a.voice('char_a', 'select'), true);
      await tick();
      assert.match(a.voiceNode?.url ?? '', /^\/a\/voice\/cn\/char_a\/cn_02[12]\.mp3$/, '中文 again');
      a._stopVoice();
      a.setVoiceLang('kr');
      assert.equal(a.voiceLang, 'kr', '한국어 is a dub');
      a.setVoiceLang('xx');
      assert.equal(a.voiceLang, 'cn', 'an unknown value stays 中文');
      // the settings store hands the choice over (installAudio and ui/settings.js)
      const settings = readFileSync(path.join(ROOT, 'public/js/ui/settings.js'), 'utf8');
      assert.match(settings, /audio\.setVoiceLang\(s\.voiceLang, s\.voiceOverrides\)/);
      assert.match(settings, /t\('语音语言'\)/);
      assert.match(settings, /audio\.setVoiceNative\(s\.voiceNative\)/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('English, Korean and the own-language dub use the same fallback as 日本語; 试听 skips the gate', async () => {
    assert.deepEqual(VOICE_TREES, { jp: 'voiceJp', en: 'voiceEn', kr: 'voiceKr', native: 'voiceNative' });
    const id = 'char_102_texas';
    const audioM = {
      voice: { [id]: { select: '/a/voice/cn/char_a/cn_021.mp3', place: '/a/voice/cn/char_a/cn_023.mp3' } },
      voiceEn: { [id]: { select: '/a/voice/en/char_a/cn_021.mp3' } },
      voiceKr: { [id]: { place: '/a/voice/kr/char_a/cn_023.mp3' } },
      voiceNative: { [id]: { select: '/a/voice/native/char_a_ita/cn_021.mp3' } },
    };
    assert.deepEqual(voiceLine(audioM, id, 'select', 'en'), { url: '/a/voice/en/char_a/cn_021.mp3', fallback: '/a/voice/cn/char_a/cn_021.mp3' });
    assert.deepEqual(voiceLine(audioM, id, 'place', 'kr'), { url: '/a/voice/kr/char_a/cn_023.mp3', fallback: '/a/voice/cn/char_a/cn_023.mp3' });
    assert.deepEqual(voiceLine(audioM, id, 'select', 'native'), { url: '/a/voice/native/char_a_ita/cn_021.mp3', fallback: '/a/voice/cn/char_a/cn_021.mp3' });
    assert.deepEqual(voiceLine(audioM, id, 'place', 'en'), { url: '/a/voice/cn/char_a/cn_023.mp3', fallback: null }, 'a slot the EN tree lacks: the Chinese line');
    assert.deepEqual(voiceLine(audioM, id, 'place', 'native'), { url: '/a/voice/cn/char_a/cn_023.mp3', fallback: null });

    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    const tick = () => new Promise((r) => setTimeout(r, 10));
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => ({ audio: { sfx: { ui: {}, battle: {}, units: {} }, ...audioM } }) });
      a.voiceGate = new VoiceGate({ gapMs: 60_000 });
      a.install();
      fw.fire('pointerdown');
      await tick();
      assert.equal(a.voice(id, 'place', { unitKey: 1 }), true);
      await tick();
      assert.equal(a.voice(id, 'place', { unitKey: 1 }), false, 'the battle line is on cooldown');
      assert.equal(a.previewVoice(id, 'en'), true, '试听 takes the channel and skips the cooldown');
      await tick();
      assert.equal(a.voiceNode?.url, '/a/voice/en/char_a/cn_021.mp3');
      a.setVoiceLang('cn', { [id]: 'native' });
      a.setVoiceNative(false);
      assert.equal(a.previewVoice(id), true, 'no lang: the operator\'s own choice');
      await tick();
      assert.equal(a.voiceNode?.url, '/a/voice/native/char_a_ita/cn_021.mp3');
      a.setVoiceLang('kr', {});
      a.setVoiceNative(true);
      assert.equal(a.voice(id, 'select'), true, '本土语言 wins over the global KR dub');
      await tick();
      assert.equal(a.voiceNode?.url, '/a/voice/native/char_a_ita/cn_021.mp3');
      a.volumes.muted = true;
      assert.equal(a.previewVoice(id, 'en'), false, 'muted stays silent');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('(fork) the Operator Loadout lines: a line by index, the line count, and the takeover past the gate', async () => {
    const id = 'char_a', key = 'char_a_skin#1';
    const audioM = {
      voice: { [id]: { select: ['/v/cn/a/cn_021.mp3', '/v/cn/a/cn_022.mp3'], place: '/v/cn/a/cn_023.mp3' },
        [key]: { select: ['/v/cn/s/cn_021.mp3', '/v/cn/s/cn_022.mp3'] } },
      voiceEn: { [id]: { select: ['/v/en/a/cn_021.mp3', '/v/en/a/cn_022.mp3'] }, [key]: { select: ['/v/en/s/cn_022.mp3'] } },
    };
    assert.equal(voiceLine(audioM, id, 'select', 'en', 1).url, '/v/en/a/cn_022.mp3', 'a whole number picks that line');
    assert.equal(voiceLine(audioM, id, 'select', 'en', 2).url, '/v/en/a/cn_021.mp3', 'modulo the count');
    assert.equal(voiceLine(audioM, id, 'select', 'cn', 1).url, '/v/cn/a/cn_022.mp3');
    assert.deepEqual(voiceLine(audioM, key, 'select', 'en', 0), { url: '/v/en/s/cn_022.mp3', fallback: '/v/cn/s/cn_022.mp3' });

    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    globalThis.fetch = async (u) => { urls.push(String(u)); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const tick = () => new Promise((r) => setTimeout(r, 10));
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => ({ audio: { sfx: { ui: {}, battle: {}, units: {} }, ...audioM } }) });
      a.install();
      fw.fire('pointerdown');
      await tick();
      a.setVoiceLang('en', {});
      assert.equal(a.voiceCount(id, 'select'), 2);
      assert.equal(a.voiceCount(id, 'place'), 1, 'a slot the dub lacks: the Chinese lines');
      assert.equal(a.voiceCount(id, 'skill1'), 0);
      assert.equal(a.voiceCount(id, 'select', key), 1, 'the outfit set in its dub');
      assert.equal(a.voiceCount(id, 'place', key), 0, 'a slot the outfit set lacks: none (the caller falls back)');
      assert.equal(a.voice(id, 'place', { voiceKey: null, line: 0, takeover: true }), true);
      await tick();
      assert.equal(a.voiceNode?.url, '/v/cn/a/cn_023.mp3');
      // a battle line on air would refuse a 选中 tap (priority); the Loadout's takeover cuts it off instead
      assert.equal(a.voice(id, 'select', { voiceKey: null, line: 1, takeover: true }), true);
      await tick();
      assert.equal(a.voiceNode?.url, '/v/en/a/cn_022.mp3');
      assert.equal(a.voice(id, 'select', { voiceKey: key, line: 0, takeover: true }), true);
      await tick();
      assert.equal(a.voiceNode?.url, '/v/en/s/cn_022.mp3', 'the outfit voice set');
      a.volumes.muted = true;
      assert.equal(a.voice(id, 'select', { line: 0, takeover: true }), false, 'muted stays silent');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('AudioManager.voice: manifest slots (a drawn array), the gate, and the battle events that drive them', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    try {
      const vm = { audio: { sfx: { ui: {}, battle: {}, units: {} }, voice: {
        char_a: { start: '/v/a_start.mp3', place: ['/v/a_p1.mp3', '/v/a_p2.mp3'], skill3: '/v/a_s3.mp3', faceEnemy: '/v/a_face.mp3' },
        char_b: { place: '/v/b_p1.mp3', skill1: '/v/b_s1.mp3' },
      } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm });
      a.voiceGate = new VoiceGate({ gapMs: 0 });   // the gap itself is covered above
      a.install();
      assert.equal(a.voice('char_a', 'place'), false, 'locked: nothing is requested');
      assert.equal(urls.length, 0);
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voice('char_a', 'start', { unitKey: 1 }), true);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, '/v/a_start.mp3'));
      assert.equal(a.voice('char_b', 'place', { unitKey: 2 }), false, '部署 cannot interrupt 行动出发');
      assert.equal(a.voice('char_a', 'faceEnemy', { unitKey: 3 }), false, '接敌 cannot either');
      a._stopVoice();
      assert.equal(a.voice('char_a', 'place', { unitKey: 1 }), true, 'the channel is free again');
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, '/v/a_p1.mp3') || asked(urls, '/v/a_p2.mp3'), 'a drawn 部署 line');
      assert.equal(a.voice('char_a', 'nope', { unitKey: 1 }), false, 'unknown slot');
      assert.equal(a.voice('char_zz', 'place', { unitKey: 1 }), false, 'unknown operator');
      a._stopVoice(); a.voiceGate.reset();
      // the battle events drive the lines: 行动出发 (the first deploy), 部署 (the rest), 行动开始, 作战中N
      a.setFieldUnits([{ id: 11, side: 'ally', spine: 'model_other', voice: 'char_a', kind: 'op', skillIndex: 2 }, { id: 12, side: 'ally', spine: 'char_b', kind: 'op' }]);
      a.handleBattleEvents([['deploy', 11]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_start.mp3', 'the first operator deployed says 行动出发');
      a.handleBattleEvents([['deploy', 12]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_start.mp3', 'a 部署 line never interrupts it (lower priority)');
      a._stopVoice(); a.voiceGate.reset();
      a.handleBattleEvents([['engage', 11], ['skill', 12, 1]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_face.mp3', '首次接敌 ⇒ 行动开始 (a 作战中 line never interrupts it)');
      a._stopVoice(); a.voiceGate.reset();
      a.handleBattleEvents([['skill', 11, 1]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_s3.mp3', '作战中N follows the unit skillIndex (2 ⇒ 作战中3)');
      a._stopVoice(); a.voiceGate.reset();
      a.handleBattleEvents([['skill', 12, 1]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/b_s1.mp3', 'a unit without skillIndex falls back to 作战中1');
      a._stopVoice(); a.voiceGate.reset();
      a.setFieldUnits([{ id: 21, side: 'ally', spine: 'char_a', kind: 'op' }]);
      a.handleBattleEvents([['deploy', 21]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.voiceNode?.url, '/v/a_start.mp3', 'a new battle starts with 行动出发 again');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('voice: a stale callback never frees the channel the newest line holds (review on #73)', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    // holds named URLs open: the first request for one waits on the promise in `held`, later ones (the manager caches a
    // decoded URL) do not. `fail` answers 404, i.e. `_buffer` resolves null.
    const held = new Map();
    const fail = new Set();
    globalThis.fetch = async (u) => {
      if (fail.has(u)) return { ok: false, status: 404 };
      const h = held.get(u);
      if (h) { held.delete(u); await h; }   // the manager caches per URL, so only the first call waits
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    const tick = () => new Promise((r) => setTimeout(r, 10));
    try {
      const vm = { audio: { sfx: { ui: {}, battle: {}, units: {} }, voice: {
        char_a: { place: '/v/a_p1.mp3', start: '/v/a_start.mp3', faceEnemy: '/v/a_face.mp3', select: '/v/a_sel.mp3' },
      } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm });
      a.voiceGate = new VoiceGate({ gapMs: 0 });   // the gap itself is covered above
      a.install();
      fw.fire('pointerdown');
      await tick();
      // 部署 (20) starts with its LOAD HELD OPEN, so 行动出发 (100) takes the channel over while it is still loading
      let openA;
      held.set('/v/a_p1.mp3', new Promise((r) => { openA = r; }));
      assert.equal(a.voice('char_a', 'place', { unitKey: 1 }), true);
      assert.equal(a.voice('char_a', 'start', { unitKey: 2 }), true, 'a higher priority line takes the channel over');
      await tick();
      assert.equal(a.voiceNode?.url, '/v/a_start.mp3', 'the replacement is on air');
      openA();                                     // the preempted line's load finally finishes
      await tick();
      assert.equal(a.voiceNode?.url, '/v/a_start.mp3', 'a stale callback never starts its own line');
      assert.equal(a.voice('char_a', 'place', { unitKey: 3 }), false, 'and never freed the channel it lost');

      // the safety timer / onended of a line that was STOPPED must not free the line that replaced it either
      const ringing = a.voiceNode;                 // 行动出发 on air
      a._stopVoice();                              // the stop path releases the gate itself and moves the token on
      assert.equal(a.voice('char_a', 'place', { unitKey: 4 }), true, 'the channel is free again');
      await tick();
      const now = a.voiceNode;
      assert.equal(now?.url, '/v/a_p1.mp3');
      ringing.src.onended?.();                     // the stopped line's own end lands late (or its safety timer fires)
      ringing.src.onended?.();                     // …and a second time, like timer + onended both firing
      await tick();
      assert.equal(a.voiceNode, now, 'the line on air is untouched');
      assert.equal(a.voice('char_a', 'place', { unitKey: 5 }), false, 'and its channel is still held');

      // a load that FAILS after the takeover (404 ⇒ null buffer): same rule
      fail.add('/v/a_sel.mp3');
      a._stopVoice();
      assert.equal(a.voice('char_a', 'select', { unitKey: 6 }), true);
      assert.equal(a.voice('char_a', 'place', { unitKey: 7 }), true, 'a higher priority line takes over while it loads');
      await tick();
      assert.equal(a.voiceNode?.url, '/v/a_p1.mp3');
      await tick();
      assert.equal(a.voice('char_a', 'place', { unitKey: 8 }), false, 'the failed load kept out of the newest line\'s way');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

// ---- fake Web Audio -------------------------------------------------------------------------------------

function fakeWindow() {
  const listeners = new Map();
  const made = { sources: 0, started: 0 };
  // the value is the last one scheduled; `log` keeps every automation call ([kind, value]) for the tests that need the shape
  class Param {
    constructor() { this.value = 1; this.log = []; }
    setValueAtTime(v) { this.value = v; this.log.push(['set', v]); }
    linearRampToValueAtTime(v) { this.value = v; this.log.push(['ramp', v]); }
    setTargetAtTime(v) { this.value = v; this.log.push(['target', v]); }
    cancelScheduledValues() {}
  }
  class Node { connect() {} disconnect() {} }
  class Gain extends Node { constructor() { super(); this.gain = new Param(); } }
  class Src extends Node { constructor() { super(); this.playbackRate = new Param(); made.sources++; } start() { made.started++; } stop() {} }
  class Ctx {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = new Node(); }
    createGain() { return new Gain(); }
    createBufferSource() { return new Src(); }
    decodeAudioData(ab, ok) { ok({ duration: 1.5 }); }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
  }
  return {
    made,
    win: {
      AudioContext: Ctx,
      document: { hidden: false, addEventListener() {} },
      addEventListener(t, fn) { listeners.set(t, fn); },
      removeEventListener(t) { listeners.delete(t); },
    },
    fire(t) { listeners.get(t)?.(); },
  };
}

describe('AudioManager', () => {
  test('丰川祥子 (committed manifest): each note type its official bank; the notes own every impact (no generic hit), her swing is attack.0.1, S3 its own', () => {
    const u = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx.units.char_4182_oblvns;
    const f = (url) => url?.split('/').pop();
    const want = {
      attack: [undefined, 'p_imp_mjckyrdnt.mp3'], talent: ['p_atk_mjckyrdnt.mp3', 'p_imp_mjckyrdnt.mp3'],
      s1: [undefined, 'p_imp_mjckyrdglsnt.mp3'], s2: ['p_atk_mjckyrdnt_r.mp3', 'p_imp_mjckyrdnt_r.mp3'],
      s2_slow: ['p_atk_mjckyrdnt_p.mp3', 'p_imp_mjckyrdnt_p.mp3'], s3_phy: ['p_atk_mjckyrdnt_r.mp3', 'p_imp_mjckyrdslnt.mp3'],
      s3_mag: ['p_atk_mjckyrdnt_p.mp3', 'p_imp_mjckyrdslnt.mp3'],
    };
    for (const [look, [born, hit]] of Object.entries(want)) assert.deepEqual([f(u.notes[look]?.born), f(u.notes[look]?.hit)], [born, hit], look);
    assert.equal(u.hit, undefined); assert.equal(u.hits, undefined);
    assert.equal(f(u.attack), 'p_atk_mjckyrdnt_h.mp3');
    assert.equal(f(u.attacks?.[2]), 'p_atk_mjckyrdslnt.mp3');
  });

  test('丰川祥子: per-note born / hit sounds on their official bank pools (max 2, the oldest gives way, pitch 0.8–1.2); the Fever song starts at full volume over the round track, a second Fever changes nothing (no queue), resets with the field', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      let roll = 0;
      const bank = (file) => ({ maxSoundAllowed: 2, popOldest: true, sounds: { [file]: { minPitch: 0.8, maxPitch: 1.2, delay: 0 } } });
      const vm = { audio: {
        bgm: { combat: { loop: '/b/combat.mp3' }, fever: { intro: '/b/fever.mp3', loop: '/b/fever.mp3' } },
        sfx: { ui: {}, battle: {}, pools: { s1h: bank('s1_hit.mp3'), tb: bank('t_born.mp3') },
          units: { char_4182_oblvns: { notes: { s1: { hit: '/assets/audio/sfx/s1_hit.mp3', hitPool: 's1h' },
            talent: { born: '/assets/audio/sfx/t_born.mp3', bornPool: 'tb' } } } } },
      } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => roll });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      a.setFieldUnits([{ id: 3, kind: 'op', side: 'ally', defId: 'chess_char_6_diy1_a', spine: 'char_4182_oblvns' }]);
      const plays = [];
      const play = a._playBank.bind(a);
      a._playBank = (url, pool, vol) => { plays.push([url, pool, vol]); return play(url, pool, vol); };
      const ev = [];
      for (let i = 0; i < 30; i++) ev.push(['fx', 'note', 5, 10, { id: i, owner: 3, look: 's1_' + ((i % 8) + 1), on: 'hit', tgt: 9 }]);
      ev.push(['fx', 'note', 5, 10, { id: 99, owner: 3, look: 'unknown', on: 'born' }]);
      const before = fw.made.started;
      a.handleBattleEvents(ev);
      assert.equal(plays.length, 30, 'every note hit reaches its bank');
      assert.ok(plays.every(([u, p]) => u.endsWith('/s1_hit.mp3') && p === 's1h'), 'S1 notes share the s1 hit bank');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(fw.made.started - before, 30, 'each starts (the battle limiter drops none)');
      assert.equal(a.stingVoices.get('s1h').length, 2, 'official cap: 2 at once, the oldest giving way');
      // the official pitch range of the played file
      const srcs = [];
      const mk = a.ctx.createBufferSource.bind(a.ctx);
      a.ctx.createBufferSource = () => { const s = mk(); srcs.push(s); return s; };
      roll = 1;
      a.handleBattleEvents([['fx', 'note', 5, 10, { id: 100, owner: 3, look: 'talent', on: 'born' }]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.stingVoices.get('tb').length, 1, 'the talent born bank is its own pool');
      assert.ok(Math.abs(srcs[0].playbackRate.value - 1.2) < 1e-9, 'pitch drawn in the file\'s 0.8–1.2');
      roll = 0;
      // Fever: the song starts at once at full volume (no fade in), the round track drops out
      a.playBgm('combat');
      await new Promise((r) => setTimeout(r, 10));
      a.handleBattleEvents([['fx', 'fever', 0, 0, { on: 1 }]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(a.fever && a.fever.node, 'the Fever song plays');
      const shape = a.fever.node.gain.gain.log;
      assert.deepEqual(shape[0], ['set', 1], 'full volume from the start at official MainMixer level (no SONG_DUCK boost)');
      assert.ok(!shape.some(([k, v]) => k === 'ramp' && v > 0), 'nothing ramps it up');
      assert.deepEqual(shape[shape.length - 1], ['ramp', 0], 'only a click guard at its very end');
      const first = a.fever;
      a.handleBattleEvents([['fx', 'fever', 0, 0, { on: 0 }], ['fx', 'fever', 0, 0, { on: 1 }]]);
      assert.equal(a.fever, first, 'Fever ending does nothing; a new Fever neither restarts nor queues it');
      assert.equal(a.fever.queued, undefined);
      // her targetless 持续攻击 (target id 0) plays no attack sound — only an attack on an enemy does (owner 2026-10-16)
      const calls = [];
      const unit = a.unit.bind(a);
      a.unit = (...args) => { calls.push(args[1]); return unit(...args); };
      a.handleBattleEvents([['atk', 3, 0, 'note']]);
      assert.equal(calls.length, 0, 'no attack sound without a target');
      a.handleBattleEvents([['atk', 3, 9, 'note']]);
      assert.deepEqual(calls, ['attack'], 'an attack on an enemy has one');
      a.unit = unit;
      a.setFieldUnits([]);
      assert.equal(a.fever, null, 'a new field stops it');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('塔露拉 (committed manifest): S2 and S3 have their cast sounds by index only, and her kit fx their official banks and pools', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const u = m.units.char_4247_oxi;
    assert.equal(u.skill, undefined, 'no primary cast sound: by index only');
    // S2 has no ON_SKILL_START bank: its cast is its ability's start, ON_ABILITY_START.skchr_oxi_2 (tools/assets/plan.mjs
    // SKILL_ABILITY_SOUNDS, dc9f0dbd; now tools/assets/skillSounds.mjs); S1's ability start is her S1 swing (attacks[0]), no cast sound
    assert.deepEqual(Object.keys(u.skills), ['1', '2']);
    assert.match(u.skills[1], /p_skill_xtlfgbw_h\.mp3$/);
    assert.equal(u.skillGroups[1], 'Battle_P_SAtk', 'on its official bank\'s mixer group');
    assert.match(u.skills[2], /p_skill_xtlfgbw_s\.mp3$/);
    assert.match(u.fxSounds['heatwave|oxi:heatwave'].url, /p_atk_xtlfgbwfb_s\.mp3$/);
    assert.match(u.fxSounds['blast|oxi:heatwave'].url, /p_imp_xtlfgbwfb_s\.mp3$/);
    assert.match(u.fxSounds['overload|'].url, /p_skill_xtlfgbwvl_s\.mp3$/);
    for (const e of Object.values(u.fxSounds)) assert.ok(m.pools[e.pool], `the pool of ${e.url}`);
    // S2's strike back is another sound than S3's blast: its ability's hit, ON_ABILITY_HIT.skchr_oxi_2 (dc9f0dbd)
    assert.match(u.fxSounds['blast|oxi:retaliate'].url, /p_imp_xtlfgbwfb_h\.mp3$/);
    assert.equal(u.fxSounds['blast|oxi:retaliate'].pool, 'battle.ON_ABILITY_HIT.skchr_oxi_2');
  });

  test("(fork) periodic tick hits (committed manifest): each kit's fx tick plays the official buff trigger's sound on its pool", () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const want = {
      char_450_necras: ['tick|necras:s2', 'p_imp_prlfrhlrd_h'],
      char_4151_tinman: ['tick|tinman:s1', 'p_imp_stmpnklchbm'],
      char_1039_thorn2: ['tick|thorn2:s2', 'p_imp_trshldacy_n'],
      char_1042_phatm2: ['tick|phatm2:s2', 'p_imp_dmgrct_h'],   // her summon's ticks name her (src)
      char_1044_hsgma2: ['tick|hsgma2:s2', 'p_imp_ktsldghstlp'],
      char_4056_titi: ['tick|titi:s3', 'p_imp_sdycrtlswk'],
      char_4202_haruka: ['tick|haruka:t1', 'p_imp_gfshblcrt'],
      char_249_mlyss: ['tick|mlyss:s3', 'p_atk_wtrlimepull'],
    };
    for (const [id, [key, file]] of Object.entries(want)) {
      const e = m.units[id]?.fxSounds?.[key];
      assert.ok(e, `${id} ${key}`);
      assert.equal(e.url?.split('/').pop(), `${file}.mp3`, `${id} ${key}`);
      assert.ok(m.pools[e.pool], `${id}: the pool ${e.pool}`);
    }
    assert.match(m.units.char_4151_tinman.fxSounds['tick|tinman:s2'].url, /p_imp_stmpnklchbm\.mp3$/);
  });

  test('丰川祥子 (committed manifest): the skill stings — S1 d1/d2/d3 40/30/30, S2 h1 only (into organ), S3 s1/s2 50/50 + its loop, each on its official pool', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const u = m.units.char_4182_oblvns;
    const st = u.stings;
    const f = (c) => [c.url.split('/').pop(), c.w];
    assert.deepEqual(st[0].clips.map(f), [['p_skill_mjckyrdglsnt_d1.mp3', 40], ['p_skill_mjckyrdglsnt_d2.mp3', 30], ['p_skill_mjckyrdglsnt_d3.mp3', 30]]);
    assert.deepEqual(st[1].clips.map(f), [['p_skill_mjckyrdslnt_h1.mp3', 1]], 'h2 (back into piano) is never shipped: S2 switches once');
    assert.deepEqual(st[2].clips.map(f), [['p_skill_mjckyrdslnt_s1.mp3', 50], ['p_skill_mjckyrdslnt_s2.mp3', 50]]);
    assert.equal(st[2].loop.split('/').pop(), 'p_atk_mjckyrdslnt_lp.mp3');
    assert.deepEqual([m.pools[st[0].pool].maxSoundAllowed, m.pools[st[0].pool].popOldest], [2, true], 'S1: max 2, the oldest gives way');
    assert.equal(m.pools[st[2].pool].maxSoundAllowed, 0);
    assert.equal(u.skill, undefined, 'no duplicate primary skill slot colliding with S1 sting');
    assert.equal(u.skills, undefined, 'no duplicate skills map colliding with S1 sting');
  });

  test('塔露拉 S3: each kit fx plays its own sound on its pool; another skill\'s fx of that kind and another unit\'s stay silent; the cast rings on S3 only', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const fxSounds = { 'heatwave|oxi:heatwave': { url: '/s/born.mp3', pool: 'b' }, 'blast|oxi:heatwave': { url: '/s/hit.mp3', pool: 'h' }, 'overload|': { url: '/s/over.mp3', pool: 'o' } };
      const pools = { b: { maxSoundAllowed: 1, popOldest: true, sounds: {} }, h: { maxSoundAllowed: 2, popOldest: true, sounds: {} }, o: { maxSoundAllowed: 2, popOldest: true, sounds: {} } };
      const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools, units: { char_4247_oxi: { fxSounds, skills: { 2: '/s/cast.mp3' } } } } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => 0 });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      const oxi = (id, skillIndex) => ({ id, kind: 'op', side: 'ally', defId: 'chess_char_6_diy1_a', spine: 'char_4247_oxi', skillIndex });
      a.setFieldUnits([oxi(3, 2), oxi(4, 0), { id: 5, kind: 'op', side: 'ally', defId: 'char_x', spine: 'char_x', skillIndex: 0 }]);
      const plays = [];
      const play = a._playBank.bind(a);
      a._playBank = (url, pool, vol) => { plays.push([url, pool]); return play(url, pool, vol); };
      const units = [];
      const unit = a.unit.bind(a);
      a.unit = (def, role, key, skillIndex, active) => { if (role === 'skill') units.push([def, skillIndex]); return unit(def, role, key, skillIndex, active); };
      const fx = (kind, ex) => a.handleBattleEvents([['fx', kind, 5, 9, ex]]);
      fx('heatwave', { id: 3, skill: 'oxi:heatwave', lanes: [] });
      fx('blast', { id: 3, skill: 'oxi:heatwave', shot: 1 });
      fx('overload', { id: 3 });
      assert.deepEqual(plays, [['/s/born.mp3', 'b'], ['/s/hit.mp3', 'h'], ['/s/over.mp3', 'o']]);
      plays.length = 0;
      fx('blast', { id: 3, skill: 'oxi:retaliate' });
      fx('shield', { id: 3 });
      fx('overload', { id: 5 });
      fx('blast', { skill: 'oxi:heatwave' });
      assert.deepEqual(plays, [], 'nothing else rings');
      a.handleBattleEvents([['skill', 3, 1]]);
      a.handleBattleEvents([['skill', 4, 1]]);
      assert.deepEqual(units.map((u) => u[1]), [2, 0], 'the cast asks for its own skill index');
      assert.equal(vm.audio.sfx.units.char_4247_oxi.skill, undefined);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('(fork) element bursts (committed manifest): the official ep_break_<el>_audio banks, operator side only except apoptosis', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const leaf = (e) => e.url.split('/').pop();
    assert.deepEqual(Object.keys(m.burst).sort(), ['apoptosis.char', 'apoptosis.enemy', 'burn.char', 'erosion.char', 'neural.char'],
      'an enemy\'s burn / neural / erosion burst has no sound (its ep_break_<el>_enemy template signals none)');
    assert.deepEqual(m.burst['burn.char'].map(leaf), ['b_char_fireharm.mp3', 'e_imp_dmfttrb_d.mp3'], 'ON_BUFF_START + ON_BUFF_SHOW_EFFECT');
    assert.deepEqual(m.burst['neural.char'].map(leaf), ['b_char_energyharm.mp3']);
    assert.deepEqual(m.burst['erosion.char'].map(leaf), ['b_char_waterharm.mp3']);
    assert.deepEqual(m.burst['apoptosis.char'].map(leaf), ['b_char_darkharm.mp3']);
    assert.deepEqual(m.burst['apoptosis.enemy'].map(leaf), ['b_char_darkharm.mp3']);
    assert.equal(m.burst['apoptosis.char'][0].vol, 0.8, 'the dark bank plays at volume 0.8');
    for (const list of Object.values(m.burst)) for (const e of list) assert.ok(m.pools[e.pool], `the pool of ${e.url}`);
    assert.equal(m.pools['battle.ON_BUFF_START.ep_break_water_audio'].maxSoundAllowed, 1);
  });

  test('(fork) an element burst plays its side\'s official sounds on their pools; an enemy\'s burn burst and unknown units stay silent', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const burst = { 'burn.char': [{ url: '/s/fire.mp3', pool: 'f' }, { url: '/s/fire2.mp3', pool: 'f2' }], 'apoptosis.enemy': [{ url: '/s/dark.mp3', pool: 'd', vol: 0.8 }] };
      const pools = { f: { maxSoundAllowed: 2, popOldest: true, sounds: {} }, f2: { maxSoundAllowed: 2, popOldest: true, sounds: {} }, d: { maxSoundAllowed: 1, popOldest: false, sounds: {} } };
      const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools, units: {}, burst } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => 0 });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      a.setFieldUnits([{ id: 1, kind: 'op', side: 'ally', defId: 'chess_char_x', spine: 'char_x' },
        { id: 2, kind: 'enemy', side: 'enemy', defId: 'enemy_1007_slime' }]);
      const plays = [];
      a._playBank = (url, pool, vol) => { plays.push([url, pool, vol]); };
      const fx = (ex) => a.handleBattleEvents([['fx', 'burst', 5, 9, ex]]);
      fx({ id: 1, element: 'burn' });
      assert.deepEqual(plays, [['/s/fire.mp3', 'f', 1], ['/s/fire2.mp3', 'f2', 1]], 'an operator\'s burn burst: both banks');
      plays.length = 0;
      fx({ id: 2, element: 'apoptosis' });
      assert.deepEqual(plays, [['/s/dark.mp3', 'd', 0.8]], 'an enemy\'s apoptosis burst, at its bank volume');
      plays.length = 0;
      fx({ id: 2, element: 'burn' });
      fx({ id: 1, element: 'apoptosis' });
      fx({ id: 9, element: 'burn' });
      fx({ id: 1 });
      assert.deepEqual(plays, [], 'no entry, an untracked unit or no element: silent');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('(fork) 塔露拉 S2 stack: while the kit counts a layer (buffLayers oxi:stack) her normal attacks are BuffedAttack\'s — its impact hits[1]; at 0 her own again', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const u = m.units.char_4247_oxi;
    assert.match(u.hits[1], /p_imp_xtlfgbw_h\.mp3$/, 'BuffedAttack (attack.0.1) lands p_imp_xtlfgbw_h');
    assert.equal(u.hitPools[1], 'battle.ON_ABILITY_HIT.char_4247_oxi.attack.0.1');
    assert.match(u.hit, /p_imp_xtlfgbw_n\.mp3$/, 'Attack (attack.0.2) lands _n');
    assert.deepEqual(HELD_ATTACK_LAYERS.char_4247_oxi, { 'oxi:stack': 1 });
    const a = new AudioManager({ win: fakeWindow().win, getManifest: () => ({ audio: { bgm: {}, sfx: m } }), random: () => 0 });
    a.ctx = {};   // past the gate: unit() is spied, nothing is decoded
    a.setFieldUnits([{ id: 3, kind: 'op', side: 'ally', defId: 'chess_char_6_diy1_a', spine: 'char_4247_oxi', skillIndex: 1 },
      { id: 9, kind: 'enemy', side: 'enemy', defId: 'enemy_x', spine: 'enemy_x' }]);
    const calls = [];
    a.unit = (def, role, key, skillIndex, active) => { calls.push([role, skillIndex, active]); return true; };
    const strike = () => { calls.length = 0; a.handleBattleEvents([['atk', 3, 9, 'none'], ['dmg', 9, 100, 'arts']]); return calls.slice(); };
    const layers = (n) => a.handleBattleEvents([['fx', 'buffLayers', 5, 9, { id: 3, n, max: 5, skill: 'oxi:stack' }]]);
    assert.deepEqual(strike(), [['attack', 1, false], ['hit', 1, false]], 'no layer: her own attack');
    layers(2);
    assert.deepEqual(strike(), [['attack', 1, true], ['hit', 1, true]], 'a layer: the skill\'s own swing and impact');
    layers(0);
    assert.deepEqual(strike(), [['attack', 1, false], ['hit', 1, false]], 'the last layer gone');
    a.handleBattleEvents([['fx', 'buffLayers', 5, 9, { id: 3, n: 6, max: 6, skill: 'oxi:rage' }]]);
    assert.deepEqual(strike(), [['attack', 1, false], ['hit', 1, false]], '怒火 changes no attack');
  });

  test('(fork) 莫斯提马 / 蕾缪安 (committed manifest): their official impact, skill-mode, skill start / end and kit fx banks', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const leaf = (u) => (typeof u === 'string' ? u : u?.url || '').split('/').pop();
    const mo = m.units.char_213_mostma, le = m.units.char_4193_lemuen;
    assert.equal(leaf(mo.hit), 'p_imp_timewand_n.mp3', 'her impact is her attack\'s ON_ABILITY_ON');
    assert.deepEqual(Object.keys(mo.attacks), ['2'], 'S2 keeps her normal attack (its mode is S3\'s: shared/fxModes.js)');
    assert.deepEqual(mo.quietHits, [2], 'the S3 ripple has its swing only');
    assert.equal(leaf(mo.skillOn[1]), 'p_skill_blacktimewand_layer.mp3');
    assert.equal(mo.skillOn[1].hold, true);
    assert.equal(leaf(mo.skillOn[2]), 'p_skill_whitetimewand.mp3');
    assert.equal(leaf(mo.fxSounds['timeLock|']), 'p_skill_blacktimewand_shot.mp3');
    assert.equal(leaf(mo.fxSounds['timeLockHit|']), 'p_imp_blacktimewand_s.mp3');
    assert.equal(leaf(le.attacks[1]), 'p_atk_lmwlcrstr_h.mp3', 'S2\'s plain shots are attack.2.2');
    assert.deepEqual([leaf(le.hits[0]), leaf(le.hits[1])], ['p_imp_lmwlcrstr_d.mp3', 'p_imp_lmwlcrstr_d.mp3']);
    assert.deepEqual(Object.keys(le.skillOff), ['0', '1', '2']);
    assert.equal(leaf(le.skillOff[2]), 'b_char_boostclose.mp3');
    assert.deepEqual(Object.fromEntries(Object.entries(le.fxSounds).map(([k, e]) => [k, leaf(e)])), {
      'lock|#1': 'p_atk_lmwlcrstrcg_h.mp3', 'crit|#1': 'p_atk_lmwlcrstrcgst_h.mp3', 'lock|#2': 'p_atk_lmwlcrstrst_s.mp3',
      'bombardShell|': 'p_atk_lmwlcrstr_s.mp3', 'bombard|': 'p_imp_lmwlcrstr_s.mp3', 'wanted|': 'p_imp_lmwlcrstrmk.mp3',
    });
    for (const e of [...Object.values(mo.fxSounds), ...Object.values(le.fxSounds), ...Object.values(mo.skillOn), ...Object.values(le.skillOff)]) {
      assert.ok(m.pools[e.pool], `the pool of ${e.url}`);
    }
  });

  test('(fork) 烛煌 (committed manifest): S1 swing / impact, S2 / S3 bolt impacts, S3 activation and closing (audio_data banks)', () => {
    const m = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).audio.sfx;
    const leaf = (u) => (typeof u === 'string' ? u : u?.url || '').split('/').pop();
    const bz = m.units.char_1040_blaze2;
    assert.equal(leaf(bz.hit), 'p_imp_hcnsrfr_n.mp3', 'her normal bolt');
    assert.equal(leaf(bz.attacks[0]), 'p_atk_hcnsrfr_d.mp3', 'S1: ON_ABILITY_START.skchr_blaze2_1');
    assert.equal(leaf(bz.hits[0]), 'p_imp_hcnsrfr_d.mp3', 'S1: ON_ABILITY_HIT.skchr_blaze2_1');
    assert.equal(leaf(bz.hits[1]), 'p_imp_hcnsrfr_h.mp3', 'S2: ON_PROJECTILE_HIT.projectile_chr_blaze2_s2 (was her normal impact)');
    assert.equal(leaf(bz.hits[2]), 'p_imp_hcnsrfr_s.mp3', 'S3: ON_PROJECTILE_HIT.projectile_chr_blaze2_s3 (was her normal impact)');
    assert.equal(leaf(bz.skillOn[2]), 'p_skill_hcnsrfrsr.mp3', 'S3 activation: ON_ABILITY_START.skchr_blaze2_3');
    assert.equal(leaf(bz.skillOff[2]), 'b_char_boostclose.mp3', 'S3 (ammo) closes: ON_SKILL_SPECIAL_POINT');
    assert.deepEqual((bz.skillOff[2].more || []).map(leaf), ['p_skill_hcnsrfrfld.mp3'], 'and its ability ends: ON_ABILITY_END.skchr_blaze2_3');
    assert.deepEqual(Object.fromEntries(Object.entries(bz.fxSounds || {}).map(([k, e]) => [k, leaf(e)])), {
      'downed|': 'p_atk_hcnsrfrvv.mp3', 'revive|': 'p_imp_hcnsrfrvv.mp3', 'meltdown|': 'p_imp_hcnsrfrbm.mp3',
    }, 'T2 knocked down / standing up (reborn_start, reborn_finish), T1 a burn burst (fire_ep_break)');
    for (const e of [...Object.values(bz.skillOn), ...Object.values(bz.skillOff), ...(bz.skillOff[2].more || []), ...Object.values(bz.fxSounds || {})]) {
      assert.ok(m.pools[e.pool], `the pool of ${e.url}`);
    }
    for (const k of ['0', '1', '2']) assert.ok(m.pools[bz.hitPools?.[k]], `S${Number(k) + 1} impact pool`);
  });

  test('(fork) a sound its bank pops (popOldest) fades out over POP_FADE_S instead of a hard cut (a click)', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const pools = { one: { maxSoundAllowed: 1, popOldest: true, sounds: {} } };
      const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools, units: { char_x: { attack: '/assets/audio/sfx/a.mp3', pools: { attack: 'one' } } } } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => 0 });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      const made = [];
      const mkS = a.ctx.createBufferSource.bind(a.ctx), mkG = a.ctx.createGain.bind(a.ctx);
      a.ctx.createBufferSource = () => { const s = mkS(); s.stops = []; s.stop = (t) => s.stops.push(t ?? 'now'); made.push(['src', s]); return s; };
      a.ctx.createGain = () => { const g = mkG(); made.push(['gain', g]); return g; };
      a.ctx.currentTime = 5;
      let n = 0;
      for (const run of [() => a.unit('char_x', 'attack', `u${++n}`), () => a._playBank('/assets/audio/sfx/b.mp3', 'one', 1)]) {
        made.length = 0;
        run(); await new Promise((r) => setTimeout(r, 60));
        const si = made.findIndex(([k]) => k === 'src'), first = made[si][1], firstGain = made.slice(si).find(([k]) => k === 'gain')[1];   // its own gain: made right after it
        run(); await new Promise((r) => setTimeout(r, 60));
        assert.deepEqual(firstGain.gain.log.slice(-1), [['ramp', 0]], 'faded to silence');
        assert.ok(first.stops.length === 1 && Math.abs(first.stops[0] - (5 + POP_FADE_S + 0.005)) < 1e-9, 'stopped once the fade is over');
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('(fork) kit fx sounds by the shooter and the equipped skill; a skill\'s own start / end sounds; a quiet skill impact', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const pools = { p: { maxSoundAllowed: 0, popOldest: false, sounds: {} } };
      const lemuen = { fxSounds: { 'lock|#1': { url: '/s/aim.mp3', pool: 'p' }, 'lock|#2': { url: '/s/lock.mp3', pool: 'p' }, 'wanted|': { url: '/s/mark.mp3', pool: 'p' } },
        skillOff: { 1: { url: '/s/close.mp3', pool: 'p', more: [{ url: '/s/end.mp3', pool: 'p' }] } } };
      const mostima = { hit: '/s/imp_n.mp3', quietHits: [2], skillOn: { 1: { url: '/s/layer.mp3', pool: 'p', hold: true }, 2: { url: '/s/s3.mp3', pool: 'p' } } };
      const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools, units: { char_4193_lemuen: lemuen, char_213_mostma: mostima } } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => 0 });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      const op = (id, spine, skillIndex) => ({ id, kind: 'op', side: 'ally', defId: 'x', spine, skillIndex });
      a.setFieldUnits([op(1, 'char_4193_lemuen', 1), op(2, 'char_4193_lemuen', 2), op(3, 'char_213_mostma', 1), op(4, 'char_213_mostma', 2),
        { id: 9, kind: 'enemy', side: 'enemy', defId: 'enemy_1', spine: 'enemy_1' }]);
      const plays = [], loops = [], plain = [];
      const pb = a._playBank.bind(a), sl = a._stingLoop.bind(a), pl = a._play.bind(a);
      a._playBank = (url, pool, vol) => { plays.push(url); return pb(url, pool, vol); };
      a._stingLoop = (id, url, group, o) => { loops.push([id, url, o?.loop]); return sl(id, url, group, o); };
      a._play = (url, o) => { plain.push(url); return pl(url, o); };
      const fx = (kind, ex) => a.handleBattleEvents([['fx', kind, 5, 9, ex]]);
      fx('lock', { id: 9, src: 1 });
      fx('lock', { id: 9, src: 2, hold: 1 });
      fx('wanted', { id: 9, src: 2 });
      fx('wanted', { id: 9 });
      assert.deepEqual(plays, ['/s/aim.mp3', '/s/lock.mp3', '/s/mark.mp3'], 'by the shooter (src), S2 / S3 by the equipped index; no shooter, no sound');
      plays.length = 0;
      a.handleBattleEvents([['skill', 1, 0]]);
      assert.deepEqual(plays, [], 'an end without a start rings nothing');
      a.handleBattleEvents([['skill', 1, 1], ['skill', 1, 0]]);
      assert.deepEqual(plays, ['/s/close.mp3', '/s/end.mp3'], 'her last bullet: the closing sound, and every other bank of that end (`more`)');
      plays.length = 0;
      a.handleBattleEvents([['skill', 3, 1], ['skill', 4, 1]]);
      assert.deepEqual(loops, [[3, '/s/layer.mp3', false]], 'S2\'s time lock: held, not looped');
      assert.deepEqual(plays, ['/s/s3.mp3'], 'S3\'s activation');
      a.handleBattleEvents([['atk', 4, 9], ['dmg', 9, 100, 'arts']]);
      a.handleBattleEvents([['atk', 3, 9], ['dmg', 9, 100, 'arts']]);
      assert.deepEqual(plain, ['/s/imp_n.mp3'], 'no impact while the ripple runs; S2 attacks land her normal impact');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('丰川祥子: a cast cue plays one weighted sting on its pool; no cue, no sting; S3 holds its loop until the skill ends / she dies / the field changes', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      let roll = 0;
      const pools = { p1: { maxSoundAllowed: 2, popOldest: true, sounds: {} }, p3: { maxSoundAllowed: 0, popOldest: false, sounds: {} } };
      const stings = {
        0: { clips: [{ url: '/s/d1.mp3', w: 40 }, { url: '/s/d2.mp3', w: 30 }, { url: '/s/d3.mp3', w: 30 }], pool: 'p1' },
        2: { clips: [{ url: '/s/s1.mp3', w: 50 }, { url: '/s/s2.mp3', w: 50 }], pool: 'p3', loop: '/s/lp.mp3' },
      };
      const vm = { audio: { bgm: {}, sfx: { ui: {}, battle: {}, pools, units: { char_4182_oblvns: { skills: { 0: '/s/d1.mp3' }, stings } } } } };
      const a = new AudioManager({ win: fw.win, getManifest: () => vm, random: () => roll });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      const sak = (id, skillIndex) => ({ id, kind: 'op', side: 'ally', defId: 'chess_char_6_diy1_a', spine: 'char_4182_oblvns', skillIndex });
      a.setFieldUnits([sak(3, 0), sak(4, 2)]);
      const plays = [], unitCalls = [];
      const play = a._playBank.bind(a), pl = a._play.bind(a);
      a._playBank = (url, pool, vol) => { plays.push([url, pool]); return play(url, pool, vol); };
      a._play = (url, o) => { unitCalls.push(url); return pl(url, o); };
      const tick = () => new Promise((r) => setTimeout(r, 10));
      // the draw follows the weights: 0.39 → d1 (0–40), 0.4 → d2 (40–70), 0.95 → d3; never double-plays via u.skills[0]
      for (const r of [0.39, 0.4, 0.95]) { roll = r; a.handleBattleEvents([['skill', 3, 1, { sting: 1 }]]); }
      assert.deepEqual(plays, [['/s/d1.mp3', 'p1'], ['/s/d2.mp3', 'p1'], ['/s/d3.mp3', 'p1']]);
      assert.deepEqual(unitCalls, [], 'Sakiko S1 never double-plays through u.skills[0]');
      await tick();
      // S1's bank holds 2 and the oldest gives way: never more than 2 at once, and the battle limiter never drops one
      assert.equal(a.stingVoices.get('p1').length, 2, 'S1: max 2 at once');
      // a burst of casts right after one another (迅捷) each still start: the unit / URL gaps do not apply
      const before = fw.made.started;
      for (let i = 0; i < 4; i++) { roll = 0.1; a.handleBattleEvents([['skill', 3, 1, { sting: 1 }]]); }
      await tick();
      assert.equal(fw.made.started - before, 4, 'every cast of a burst starts its sting');
      assert.equal(a.stingVoices.get('p1').length, 2);
      plays.length = 0;
      a.handleBattleEvents([['skill', 3, 1]]);
      assert.deepEqual(plays, [], 'a cast without a cue plays no sting');
      // S3: the sting and the held loop together; its end stops the loop
      roll = 0.6;
      a.handleBattleEvents([['skill', 4, 1, { sting: 1, loop: 1 }]]);
      await tick();
      assert.deepEqual(plays, [['/s/s2.mp3', 'p3']]);
      assert.equal(a.stingVoices.get('p3').length, 1, 'the S3 sting plays');
      const held = a.stingLoops.get(4);
      assert.ok(held?.node?.src.loop, 'the loop plays, looped');
      a.handleBattleEvents([['skill', 4, 0]]);
      assert.equal(a.stingLoops.has(4), false, 'the skill ended: the loop stops');
      assert.deepEqual(held.node.gain.gain.log.at(-1), ['ramp', 0], 'with a fade (0.2 s)');
      // a Fever-gated cast (no `loop`) starts no loop; death and a new field stop a running one
      a.handleBattleEvents([['skill', 4, 1, { sting: 1 }]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(a.stingLoops.has(4), false, 'no loop without the cue');
      a.handleBattleEvents([['skill', 4, 1, { sting: 1, loop: 1 }]]);
      await new Promise((r) => setTimeout(r, 10));
      a.handleBattleEvents([['die', 4]]);
      assert.equal(a.stingLoops.has(4), false, 'her death stops it');
      a.handleBattleEvents([['skill', 4, 1, { sting: 1, loop: 1 }]]);
      await new Promise((r) => setTimeout(r, 10));
      a.setFieldUnits([]);
      assert.equal(a.stingLoops.size, 0, 'a new field stops it');
      assert.equal(a.stingVoices.size, 0, 'and its stings');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('no AudioContext / no manifest: every call is a silent no-op', () => {
    const a = new AudioManager({ win: null, getManifest: () => null });
    a.install();
    a.playBgm('prep');
    a.sfx('buy');
    a.battle('enemyDie');
    assert.equal(a.unit('char_x', 'attack', 1), false);
    a.handleBattleEvents([['atk', 1, 2, 'arrow'], 'junk', null]);
    a.setVolumes({ bgm: 5, sfx: -1, muted: true });
    assert.deepEqual(a.volumes, { bgm: 1, sfx: 0, voice: 0.8, muted: true });
    assert.equal(a.unlocked, false);
  });
  test('unlocks on the first gesture, then plays BGM and SFX from the manifest', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
      a.install();
      a.playBgm('prep'); // remembered while locked
      assert.equal(urls.length, 0);
      fw.fire('pointerdown');
      assert.equal(a.unlocked, true);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, manifest.audio.bgm.prep.loop), 'BGM fetched after unlock');
      a.sfx('buy');
      a.sfx('nonexistent');
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, manifest.audio.sfx.ui.buy));
      // same loop URL ⇒ no restart
      const before = fw.made.started;
      a.playBgm('combat');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(fw.made.started, before, 'prep → combat shares the loop');
      // battle events map to unit sounds (UnitInfo.spine = char id)
      const charId = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('char_') && normalAttackSfx(k, manifest.audio.sfx.units[k].attack));
      a.setFieldUnits([{ id: 1, side: 'ally', spine: charId }, { id: 2, side: 'enemy', spine: 'enemy_nope' }]);
      a.handleBattleEvents([['atk', 1, 2, 'arrow'], ['dmg', 2, 100, 'phys'], ['die', 2], ['spawn', { id: 3, side: 'enemy', spine: 'x' }], ['bounty', 'p', 1]]);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, manifest.audio.sfx.units[charId].attack));
      assert.ok(asked(urls, manifest.audio.sfx.battle.enemyDie), 'fallback death sound');
      assert.ok(a.limiter.active <= a.limiter.maxVoices);
      a.setVolumes({ muted: true });
      const n = urls.length;
      a.sfx('refresh');
      assert.equal(urls.length, n, 'muted ⇒ nothing requested');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
  test('BGM is not downloaded while the music is muted or at volume 0; the wanted track starts once it is audible', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const tick = () => new Promise((r) => setTimeout(r, 10));
    const lobby = manifest.audio.bgm.lobby.loop;
    const prep = manifest.audio.bgm.prep.loop;
    assert.notEqual(lobby, prep, 'premise: two different loops');
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
      a.setVolumes({ muted: true });
      a.install();
      a.playBgm('lobby');
      fw.fire('pointerdown');
      await tick();
      assert.equal(a.unlocked, true);
      assert.equal(a.bgmSilent, true);
      assert.ok(!asked(urls, lobby) && !asked(urls, manifest.audio.bgm.lobby.intro), 'muted: nothing fetched at unlock');
      a.playBgm('prep');
      await tick();
      assert.ok(!asked(urls, prep), 'muted: a phase change fetches nothing');
      assert.equal(a.wantBgm, 'prep', 'the wanted track is remembered');
      a.setVolumes({ muted: false });
      await tick();
      assert.ok(asked(urls, prep), 'unmuted: the track the screen wants now is fetched');
      assert.ok(!asked(urls, lobby), 'never the track wanted before');
      assert.equal(a.bgm?.loopUrl, prep);

      // BGM volume 0 is silent too: another track stops and is not fetched; SFX keep playing
      a.setVolumes({ bgm: 0 });
      a.playBgm('lobby');
      await tick();
      assert.ok(!asked(urls, lobby), 'BGM volume 0: no download');
      assert.equal(a.bgm, null, 'the other track stopped');
      a.sfx('buy');
      await tick();
      assert.ok(asked(urls, manifest.audio.sfx.ui.buy), 'SFX are not gated by the BGM volume');
      a.setVolumes({ bgm: 0.5 });
      await tick();
      assert.ok(asked(urls, lobby), 'audible again: fetched');
      assert.equal(a.bgm?.loopUrl, lobby);

      // the loop that already plays keeps playing through a silent phase change, and is not fetched again
      a.setVolumes({ muted: true });
      const n = urls.length;
      const started = fw.made.started;
      a.playBgm('lobby');
      a.setVolumes({ muted: false });
      await tick();
      assert.equal(a.bgm?.loopUrl, lobby);
      assert.equal(urls.length, n, 'no new request');
      assert.equal(fw.made.started, started, 'no restart');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
  test('fetch failures are swallowed', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline'); };
    const origWarn = console.warn;
    let warns = 0;
    console.warn = () => { warns++; };
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
      a.install();
      fw.fire('keydown');
      a.playBgm('lobby');
      a.sfx('buy');
      a.sfx('buy');
      await new Promise((r) => setTimeout(r, 20));
      assert.ok(warns >= 1);
    } finally {
      globalThis.fetch = origFetch;
      console.warn = origWarn;
    }
  });
  test('a served manifest\'s content-hashed audio URL is fetched as /media/~<hash>/…, falling back to the hashed .mp3 URL', async () => {
    const H = '0123456789abcdef';
    const raw = manifest.audio.bgm.prep.loop.replace(/^\/assets\//, `/assets/~${H}/`);
    const served = { ...manifest, audio: { ...manifest.audio, bgm: { ...manifest.audio.bgm, prep: { loop: raw } } } };
    const fw = fakeWindow();
    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u) => { urls.push(u); return u.startsWith('/media/') ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => served });
      a.install();
      fw.fire('pointerdown');
      a.playBgm('prep');
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(urls, [raw.replace(/^\/assets\/(~[0-9a-f]{16})\/audio\/(.+)\.mp3$/, '/media/$1/$2'), raw]);
      assert.match(urls[0], new RegExp(`^/media/~${H}/bgm/`));
      assert.equal(a.bgm?.loopUrl, raw);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
  test('音频先走无扩展名的 /media/ 路由；只有它 404 才回退到带扩展名的原地址', async () => {
    const raw = manifest.audio.bgm.prep.loop;
    const media = mediaUrl(raw);
    assert.notEqual(media, raw, '前提：manifest 地址确实会被换算成 /media/ 路径');

    // 第一发 404：必须看到 /media/ 在前、原地址在后，两者都请求过
    {
      const fw = fakeWindow();
      const urls = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (u) => {
        urls.push(u);
        return u === media ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
      };
      try {
        const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
        a.install();
        fw.fire('pointerdown');
        a.playBgm('prep');
        await new Promise((r) => setTimeout(r, 25));
        const first = urls.indexOf(media);
        const fallback = urls.indexOf(raw);
        assert.ok(first !== -1, '先试无扩展名路径');
        assert.ok(fallback !== -1, '404 后回退到原地址');
        assert.ok(first < fallback, '顺序必须是先 /media/ 再原地址');
      } finally { globalThis.fetch = origFetch; }
    }

    // 第一发 200：不该再去碰带扩展名的地址（否则白白多一次请求，也正是 IDM 会拦的那个 URL）
    {
      const fw = fakeWindow();
      const urls = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
      try {
        const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
        a.install();
        fw.fire('pointerdown');
        a.playBgm('prep');
        await new Promise((r) => setTimeout(r, 25));
        assert.ok(urls.includes(media), '走了 /media/');
        assert.ok(!urls.includes(raw), '/media/ 成功就不该再请求 .mp3 地址');
      } finally { globalThis.fetch = origFetch; }
    }

    // 第一发 200 但内容不是音频：有些静态托管对不存在的路径回 200 + index.html，解码会静默失败，也要回退。
    {
      const fw = fakeWindow();
      const urls = [];
      let cancelled = 0;
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (u) => {
        urls.push(u);
        if (u !== media) return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
        return {
          ok: true,
          status: 200,
          headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
          body: { cancel: async () => { cancelled += 1; } },
          arrayBuffer: async () => new ArrayBuffer(8),
        };
      };
      try {
        const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
        a.install();
        fw.fire('pointerdown');
        a.playBgm('prep');
        await new Promise((r) => setTimeout(r, 25));
        assert.ok(urls.includes(raw), '内容不是音频时回退到原地址');
        assert.equal(cancelled, 1, '丢掉那个用不上的响应，别把连接挂着');
      } finally { globalThis.fetch = origFetch; }
    }

    // /media/ 直接给出 audio/*（服务端真实行为）：不回退，也不去 cancel 一个能用的响应
    {
      const fw = fakeWindow();
      const urls = [];
      let cancelled = 0;
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (u) => {
        urls.push(u);
        return {
          ok: true,
          status: 200,
          headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'audio/mpeg' : null) },
          body: { cancel: async () => { cancelled += 1; } },
          arrayBuffer: async () => new ArrayBuffer(8),
        };
      };
      try {
        const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
        a.install();
        fw.fire('pointerdown');
        a.playBgm('prep');
        await new Promise((r) => setTimeout(r, 25));
        assert.ok(urls.includes(media));
        assert.ok(!urls.includes(raw), 'audio/* 就是成功，不该再回退');
        assert.equal(cancelled, 0);
      } finally { globalThis.fetch = origFetch; }
    }
  });

  // 「技能音效有时候不触发」 (PR #292 by @LimitlessHPPK): the sim emits the cast of a deployment that fires inside its own first
  // tick (`initSp` already at `spCost`, 宴's deploy-timed skill, 银灰 S3 真银斩 …) before the unit's `['spawn', unitInfo]` — the
  // same batch, or the next — so `handleBattleEvents` used to skip the cue for good: that first cast was silent and every
  // later one played. The cue is held and answered once, when the unit is tracked (`_track`); it never outlives its field.
  test('a cast that arrives before its unit is known is held and plays once when the unit is tracked', () => {
    const vm = { audio: { sfx: { ui: {}, battle: {}, units: { char_a: { skill: '/s/a_skill.mp3' } } },
      voice: { char_a: { skill3: '/v/a_s3.mp3' } } } };
    const a = new AudioManager({ win: null, getManifest: () => vm });
    a.ctx = {};                                   // unlocked: every path below is the real one
    const played = [], voiced = [];
    a._play = (url) => { played.push(url); };     // the cue itself, and the 作战中 line that goes with it
    a.voice = (charId, slot, o) => { voiced.push([charId, slot, o.unitKey]); return true; };
    /** UnitInfo of the operator `char_a` (spine = the sfx.units key; skillIndex picks its 作战中N slot). */
    const info = (id, skillIndex) => ({ id, side: 'ally', spine: 'char_a', kind: 'op', skillIndex });

    // (1) the sim's order inside one batch: the cast, then the unit's spawn — the cast waits, then sounds once
    a.handleBattleEvents([['skill', 8, 1]]);
    assert.deepEqual(played, [], 'nothing to play yet: the unit is unknown');
    a.handleBattleEvents([['spawn', info(8, 2)]]);
    assert.deepEqual(played, ['/s/a_skill.mp3'], 'the held cast plays as soon as the unit is tracked');
    assert.deepEqual(voiced, [['char_a', 'skill3', 8]], 'with the 作战中N line its skillIndex picks');
    a.handleBattleEvents([['skill', 7, 1], ['atk', 7, 8, 'none'], ['spawn', info(7, 0)]]);
    assert.equal(played.length, 2, 'the same batch: the cast waits for the spawn of its own batch');
    assert.deepEqual(voiced.at(-1), ['char_a', 'skill1', 7]);
    // (2) once: a unit that is told about again (a repeated spawn) never replays it; a later cast plays directly
    a.handleBattleEvents([['spawn', info(8, 2)], ['spawn', info(7, 0)]]);
    assert.equal(played.length, 2, 'no second cue for the held cast');
    a.handleBattleEvents([['skill', 8, 1]]);
    assert.equal(played.length, 3, 'a later cast of a known unit plays through');
    assert.deepEqual(voiced.at(-1), ['char_a', 'skill3', 8], 'and sounds the same as the replayed one');
    // (3) skill off (`['skill', id, 0]`) is no cast: nothing is held for it
    a.handleBattleEvents([['skill', 9, 0]]);
    a.handleBattleEvents([['spawn', info(9, 0)]]);
    assert.equal(played.length, 3, 'the off event holds nothing');
    assert.equal(a.pendingSkill.size, 0);
  });

  test('a held cast does not outlive its field: a unit of the next field that shares its id does not sound it', () => {
    const vm = { audio: { sfx: { ui: {}, battle: {}, units: { char_a: { skill: '/s/a_skill.mp3' } } }, voice: {} } };
    const a = new AudioManager({ win: null, getManifest: () => vm });
    a.ctx = {};
    const played = [];
    a._play = (url) => { played.push(url); };
    a.voice = () => true;
    const info = (id) => ({ id, side: 'ally', spine: 'char_a', kind: 'op' });
    a.handleBattleEvents([['skill', 9, 1]]);          // a cast whose unit never appeared on this field
    assert.equal(a.pendingSkill.size, 1);
    a.setFieldUnits([info(9)]);                       // another battle: unit ids are per battle, 9 is a different unit
    assert.equal(a.pendingSkill.size, 0, 'the field change drops the hold');
    a.handleBattleEvents([['spawn', info(9)]]);
    assert.deepEqual(played, [], 'the old field\'s cast never sounds in the new one');
    // the hold is bounded: casts of units that never appear cannot pile up
    for (let id = 100; id < 400; id++) a.handleBattleEvents([['skill', id, 1]]);
    assert.ok(a.pendingSkill.size <= 64, `${a.pendingSkill.size} holds`);
    assert.ok(a.pendingSkill.has(399) && !a.pendingSkill.has(100), 'the oldest holds go first');
  });

  test('a real battle: the deploy-tick cast of a deployment-activated skill is heard, once', () => {
    // The reported shape in 0.2.0's own sim: 宴's kit activates its skill on deployment (activateOnDeploy, PR #109), and
    // `sim/battle/deploy.js` runs `skill.reset()` (→ `activate` → `['skill', id, 1]`) BEFORE it emits
    // `['spawn', unitInfo]` — three events earlier in 宴's case (a status and an fx come between). Fed to the audio as
    // the socket delivers it, that cast used to be dropped for good.
    const chessId = 'chess_char_1_18_a';   // 宴 (char_337_utage): a deploy-timed skill with a skill sound
    const h = makeBattle({ seed: 7, autoFinish: false, timeLimit: 5, units: [{ chessId, row: 9, col: 5 }] });
    h.step(3);
    const ev = h.events;
    const iCast = ev.findIndex((e) => e[0] === 'skill' && e[2]);
    const iSpawn = ev.findIndex((e) => e[0] === 'spawn');
    assert.ok(iCast >= 0 && iSpawn > iCast, `the sim emits the deploy-tick cast before the unit info (${iCast} < ${iSpawn})`);
    // the cast's sound, resolved as `unit()` does (the equipped skill's own ON_SKILL_START file, else its `skill`)
    const info = ev[iSpawn][1];
    const rec = manifest.audio.sfx.units[info.spine];
    const url = (Number.isInteger(info.skillIndex) && rec?.skills ? rec.skills[info.skillIndex] : null) ?? rec?.skill;
    assert.ok(typeof url === 'string', `前提：${info.spine} 有技能音效`);
    const played = [];
    const a = new AudioManager({ win: null, getManifest: () => manifest });
    a.ctx = {};
    a._play = (u) => { played.push(u); };
    a.voice = () => true;
    a.handleBattleEvents(ev);
    assert.equal(played.filter((u) => u === url).length, 1, 'the cast of the deployment is heard, exactly once');
  });
});

// user playtest #4 item 6: 纯烬艾雅法拉's skill sound rang outside her skill — her manifest `hit` is her S3 impact
// (p_imp_gtshpbrnch_s, the audio bank ON_ABILITY_HIT.attack.2) and every damage on an ally she had just healed was
// attributed to her ('atk' healer → ally), so ordinary enemy hits on healed allies played it.
describe('impact sounds (user playtest #4 item 6)', () => {
  const AGOAT2 = 'char_1016_agoat2';
  async function rig(units) {
    const fw = fakeWindow();
    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
    a.install();
    fw.fire('pointerdown');
    a.setFieldUnits(units);
    const settle = () => new Promise((r) => setTimeout(r, 5));
    return { a, urls, settle, restore: () => { globalThis.fetch = origFetch; } };
  }

  test('an operator never plays a skill-mode file (_d / _h / _s) as its normal attack or impact; enemies keep their _h', () => {
    const u = manifest.audio.sfx.units;
    // her impact: the S3 file (built before tools/assets/audio.mjs preferred normal-mode banks) is refused, the normal
    // one (projectile_chr_agoat2: p_imp_gtshpbrnch_n) plays
    assert.equal(normalAttackSfx(AGOAT2, '/assets/audio/sfx/player/p_imp/p_imp_gtshpbrnch_s.mp3'), false);
    assert.equal(normalAttackSfx(AGOAT2, '/assets/audio/sfx/player/p_imp/p_imp_gtshpbrnch_n.mp3'), true);
    if (u[AGOAT2].hit) assert.equal(normalAttackSfx(AGOAT2, u[AGOAT2].hit), !/_s\.mp3$/.test(u[AGOAT2].hit));
    assert.equal(normalAttackSfx(AGOAT2, u[AGOAT2].attack), true, 'p_atk_gtshpbrnch_n');
    assert.equal(normalAttackSfx('char_1014_nearl2', '/x/p_atk_goldspear_s.mp3'), false);
    assert.equal(normalAttackSfx('char_1028_texas2', '/x/p_imp_reticentsword_h.mp3'), false);
    assert.equal(normalAttackSfx('char_1045_svash2', '/x/p_atk_snwlprdg_n1.mp3'), true);
    assert.equal(normalAttackSfx('enemy_1045_hammer', '/x/e_atk_bigaxe_h.mp3'), true, 'enemy _h = heavy weapon');
    assert.equal(normalAttackSfx('char_x', null), false);
  });

  test('a heal never makes the healer the author of the next damage on the healed ally', async () => {
    const enemyId = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('enemy_') && manifest.audio.sfx.units[k].hit);
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: AGOAT2 }, { id: 2, side: 'ally', kind: 'chess', spine: 'char_x' },
      { id: 3, side: 'enemy', kind: 'enemy', spine: enemyId },
    ]);
    try {
      // 她的技能形态（_s）文件：这条断言要盯住它们一个都没响，所以先确认音效表里真的有 _s ——
      // 否则集合为空，断言会永远成立、形同虚设。
      const ownSkill = Object.values(manifest.audio.sfx.units[AGOAT2]).filter((x) => typeof x === 'string' && /_s\.mp3$/.test(x));
      assert.ok(ownSkill.length > 0, '前提：她的音效表里确实有 _s（技能形态）文件');
      a.handleBattleEvents([['atk', 1, 2, 'orb'], ['heal', 2, 300], ['dmg', 2, 120, 'phys'], ['dmg', 2, 80, 'arts']]);
      await settle();
      assert.ok(asked(urls, manifest.audio.sfx.units[AGOAT2].attack), 'her cast sound');
      assert.ok(!asked(urls, manifest.audio.sfx.units[AGOAT2].hit), 'no impact sound of hers on the ally');
      assert.ok(!ownSkill.some((p) => asked(urls, p)), 'nothing of her S3');
      // a hostile attack still authors its impact — once, and only for a real hit (not an element gauge fill)
      a.handleBattleEvents([['atk', 3, 2, 'none'], ['dmg', 2, 900, 'burn']]);
      await settle();
      assert.ok(!asked(urls, manifest.audio.sfx.units[enemyId].hit), 'a gauge fill is no impact');
      a.handleBattleEvents([['dmg', 2, 200, 'phys']]);
      await settle();
      assert.equal(askedCount(urls, manifest.audio.sfx.units[enemyId].hit), 1, 'the impact');
      a.limiter.lastByUnit.clear(); a.limiter.lastByUrl.clear();
      a.handleBattleEvents([['dmg', 2, 50, 'phys']]);
      await settle();
      assert.equal(askedCount(urls, manifest.audio.sfx.units[enemyId].hit), 1, 'a later tick is not the same attack\'s impact');
    } finally { restore(); }
  });

  test('a chain bounce plays no attack sound of the previous target; a stale attack is no impact', async () => {
    const enemyId = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('enemy_') && manifest.audio.sfx.units[k].attack && manifest.audio.sfx.units[k].hit);
    const charId = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('char_') && normalAttackSfx(k, manifest.audio.sfx.units[k].hit) && manifest.audio.sfx.units[k].hit);
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: charId }, { id: 5, side: 'enemy', kind: 'enemy', spine: enemyId },
      { id: 6, side: 'enemy', kind: 'enemy', spine: enemyId },
    ]);
    const perf = globalThis.performance;
    let fakeNow = 1000;
    globalThis.performance = { now: () => fakeNow };
    try {
      a.handleBattleEvents([['atk', 5, 6, 'chain']]);
      await settle();
      assert.ok(!asked(urls, manifest.audio.sfx.units[enemyId].attack), 'the bounce is not an enemy attack');
      a.handleBattleEvents([['atk', 1, 5, 'arrow']]);
      fakeNow += 4000;
      a.handleBattleEvents([['dmg', 5, 100, 'phys']]);
      await settle();
      assert.ok(!asked(urls, manifest.audio.sfx.units[charId].hit), '4 s later: not that attack\'s impact');
    } finally { globalThis.performance = perf; restore(); }
  });
});

// 司霆惊蛰's S3 attack had no sound: she is 解放者 (she only attacks while a skill runs) and the official client has no
// normal-mode bank of hers at all — every attack of hers is a skill mode's (`attacks`, tools/assets/audio.mjs
// pickModeAttacks). 赤刃明霄陈's S3 slashes are the other half of the same idea: the mode's IMPACT differs too (`hits`,
// pickModeHits) — without it her S3 still landed with p_imp_hljdswd_n, i.e. it sounded like her normal attack. Both
// tables play only while that skill is active (the ['skill', id, 1] / 0 events).
describe('the running skill\'s own attack / impact sound (sfx.units[id].attacks / hits)', () => {
  const LEIZI2 = 'char_1043_leizi2';
  const CHEN3 = 'char_1050_chen3';
  const enemyId = () => Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('enemy_') && manifest.audio.sfx.units[k].attack);
  async function rig(units) {
    const fw = fakeWindow();
    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
    a.install();
    fw.fire('pointerdown');
    a.setFieldUnits(units);
    const settle = () => new Promise((r) => setTimeout(r, 5));
    return { a, urls, settle, restore: () => { globalThis.fetch = origFetch; } };
  }
  const clear = (a) => { a.limiter.lastByUnit.clear(); a.limiter.lastByUrl.clear(); };
  // …and forget the decoded buffers too: these assertions count REQUESTS, and a sound the manager already holds is
  // played from the cache without a second fetch (a real battle hears it either way).
  const fresh = (a) => { clear(a); a.buffers.clear(); };
  /** One attack plus the impact that belongs to it (the dmg inside IMPACT_WINDOW_MS). */
  const swingAndHit = (a) => a.handleBattleEvents([['atk', 1, 2, 'none'], ['dmg', 2, 120, 'phys']]);


  test('司霆惊蛰 S3: her attack rings the S3 mode\'s file while the skill runs, and only then', async () => {
    const u = manifest.audio.sfx.units[LEIZI2];
    assert.equal(u.attack, undefined, '前提：她没有普通形态的攻击音（这正是那次「没有音效」）');
    assert.ok(u.attacks['2'] && /_s\.mp3$/.test(u.attacks['2']), '前提：清单带 S3 形态的攻击音');
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: LEIZI2, skillIndex: 2 }, { id: 2, side: 'enemy', kind: 'enemy', spine: enemyId() },
    ]);
    try {
      // 技能没开（解放者本就不攻击，模拟里也不会发 atk；真发了也仍然是静的）
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), 0, '没有技能就没有她的攻击音');
      // S3 开启 → ['skill', id, 1]
      a.handleBattleEvents([['skill', 1, 1]]);
      await settle();
      const before = askedCount(urls, u.attacks['2']);
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), before + 1, 'S3 期间她的攻击响 S3 的形态音');
      assert.ok(!asked(urls, u.skill), '技能发动音是另一条事件（这次没发），别混进攻击音');
      // Same-batch multi-target atk tuples ring once; a subsequent rapid attack batch bypasses the 160 ms gate
      a.buffers.clear();
      a.handleBattleEvents([['atk', 1, 2, 'none'], ['atk', 1, 3, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), before + 2, '多目标同批攻击只响一次');
      a.buffers.clear();
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), before + 3, '下一批快速攻击不再受 160 ms 限制');
      // S3 结束 → ['skill', 1, 0]
      clear(a);
      a.handleBattleEvents([['skill', 1, 0]]);
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), before + 3, '技能结束后又静音');
    } finally { restore(); }
  });

  test('a unit with both banks: the mode file inside the skill, its normal attack outside it', async () => {
    const id = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('char_') && manifest.audio.sfx.units[k].attack && manifest.audio.sfx.units[k].attacks?.['2']);
    const u = manifest.audio.sfx.units[id];
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: id, skillIndex: 2 }, { id: 2, side: 'enemy', kind: 'enemy', spine: enemyId() },
    ]);
    try {
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attack), 1, `${id}: 技能外是普通攻击音`);
      assert.equal(askedCount(urls, u.attacks['2']), 0, `${id}: 技能外不响形态音`);
      clear(a);
      a.handleBattleEvents([['skill', 1, 1]]);
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), 1, `${id}: 技能期间响形态音`);
      assert.equal(askedCount(urls, u.attack), 1, `${id}: 形态音取代、而不是叠加普通攻击音`);
    } finally { restore(); }
  });

  test('a unit whose manifest has no attacks table for that slot keeps its normal bank (and no crash)', async () => {
    const id = Object.keys(manifest.audio.sfx.units).find((k) => k.startsWith('char_') && manifest.audio.sfx.units[k].attack && !manifest.audio.sfx.units[k].attacks?.['2']);
    const u = manifest.audio.sfx.units[id];
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: id, skillIndex: 2 }, { id: 2, side: 'enemy', kind: 'enemy', spine: enemyId() },
    ]);
    try {
      a.handleBattleEvents([['skill', 1, 1]]);
      a.handleBattleEvents([['atk', 1, 2, 'none']]);
      await settle();
      assert.equal(askedCount(urls, u.attack), 1, `${id}: 没有形态音就用普通攻击音`);
    } finally { restore(); }
  });

  test('赤刃明霄陈 S3: 挥砍与斩击都用 S3 的 `_s` 对，技能外回到普通 `_n` 对', async () => {
    const u = manifest.audio.sfx.units[CHEN3];
    assert.ok(u.attacks['2'] && u.hits['2'] && /_s\.mp3$/.test(u.attacks['2']) && /_s\.mp3$/.test(u.hits['2']), '前提：清单带 S3 的挥砍与斩击');
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: CHEN3, skillIndex: 2 }, { id: 2, side: 'enemy', kind: 'enemy', spine: enemyId() },
    ]);
    try {
      fresh(a);
      swingAndHit(a);
      await settle();
      assert.equal(askedCount(urls, u.attack), 1, '技能外：普通挥砍');
      assert.equal(askedCount(urls, u.hit), 1, '技能外：普通命中');
      fresh(a);
      a.handleBattleEvents([['skill', 1, 1]]);       // S3 开启
      swingAndHit(a);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), 1, 'S3：挥砍换成 S3 的');
      assert.equal(askedCount(urls, u.hits['2']), 1, 'S3：斩击（命中）也换成 S3 的');
      assert.equal(askedCount(urls, u.attack), 1, 'S3：没有叠加普通挥砍');
      assert.equal(askedCount(urls, u.hit), 1, 'S3：没有叠加普通命中');
      fresh(a);
      a.handleBattleEvents([['skill', 1, 0]]);       // S3 结束
      swingAndHit(a);
      await settle();
      assert.equal(askedCount(urls, u.attack), 2, '技能结束：普通挥砍回来了');
      assert.equal(askedCount(urls, u.hit), 2, '技能结束：普通命中回来了');
      assert.equal(askedCount(urls, u.hits['2']), 1, '技能结束：不再用 S3 的斩击');
    } finally { restore(); }
  });

  test('a mode without a hits entry keeps the unit\'s normal impact while the skill runs', async () => {
    const u = manifest.audio.sfx.units[LEIZI2];
    assert.ok(u.attacks['2'] && !u.hits?.['2'], '前提：她的 S3 有挥砍、没有命中 bank（官方就没有）');
    const { a, urls, settle, restore } = await rig([
      { id: 1, side: 'ally', kind: 'chess', spine: LEIZI2, skillIndex: 2 }, { id: 2, side: 'enemy', kind: 'enemy', spine: enemyId() },
    ]);
    try {
      a.handleBattleEvents([['skill', 1, 1]]);
      swingAndHit(a);
      await settle();
      assert.equal(askedCount(urls, u.attacks['2']), 1, 'S3 的挥砍');
      assert.equal(askedCount(urls, u.hit), 1, '命中仍是普通的那条');
    } finally { restore(); }
  });
});

// =====================================================================================================================
// 漏怪 sound (user request "接下来加漏怪的音效", then "应该是原版明日方舟关卡中的怪进蓝门的音效"). The sim emits
// `['leak', id]` when an enemy reaches its goal (Battle.leak) — NOT a `die` — so until now an escape was completely
// silent, for the player's own field and for a 联防 the helpers could not hold alike.
//
// The cue is the ORIGINAL Arknights stage alarm an enemy entering the exit plays in any normal stage: the manifest's
// `sfx.battle.leak`, bank `battle.ON_ENEMY_REACHED_EXIT`, file `Battle/b_ui/b_ui_alarmenter`. (The autochess banks
// have nothing named for an escape — all 13,948 SFX banks searched — but the stage itself does.) The official bank is
// a one-shot: `maxSoundAllowed: 1` with `popOldest: true` on the `Battle_UI_Important` mixer.

describe('漏怪 sound', () => {
  async function rig() {
    const fw = fakeWindow();
    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    const a = new AudioManager({ win: fw.win, getManifest: () => manifest });
    a.install();
    fw.fire('pointerdown');
    const settle = () => new Promise((r) => setTimeout(r, 10));
    return { a, fw, urls, settle, restore: () => { globalThis.fetch = origFetch; } };
  }

  test('an escaped enemy plays the original stage exit alarm — and no death sound (a leak is not a `die`)', async () => {
    const { a, urls, settle, restore } = await rig();
    try {
      const url = manifest.audio.sfx.battle.leak;
      assert.ok(url, '前提：清单里有 sfx.battle.leak');
      assert.match(url, /b_ui_alarmenter\.mp3$/, '就是原版关卡里怪进蓝门那一声');
      a.handleBattleEvents([['leak', 7]]);
      await settle();
      assert.ok(asked(urls, url), `漏怪 plays ${url}`);
      assert.equal(askedCount(urls, manifest.audio.sfx.battle.enemyDie), 0, 'a leak is not a death — no death sound');
    } finally { restore(); }
  });

  test('leaks of one disaster are ONE alarm (the cue is 1.44 s long), a later one rings again', async () => {
    const { a, fw, urls, settle, restore } = await rig();
    try {
      const url = manifest.audio.sfx.battle.leak;
      a.handleBattleEvents([['leak', 1]]);
      await settle();
      assert.equal(askedCount(urls, url), 1, 'the first escape rings');
      // the plays themselves, not the fetches: the buffer is cached after the first one
      const before = fw.made.started;
      // six more at once — a wiped board, or a 联防 the helpers could not hold
      a.handleBattleEvents([['leak', 2], ['leak', 3], ['leak', 4], ['leak', 5], ['leak', 6], ['leak', 7]]);
      await settle();
      assert.equal(fw.made.started - before, 0, 'one disaster never stacks alarms (the official bank allows 1)');
      // a genuine later leak is a new disaster and rings again, once the cue (1.44 s) has finished
      await new Promise((r) => setTimeout(r, 1600));
      a.handleBattleEvents([['leak', 8]]);
      await settle();
      assert.equal(fw.made.started - before, 1, 'a later leak rings again');
      assert.ok(a.limiter.active <= a.limiter.maxVoices);
    } finally { restore(); }
  });
});

// ---- 语音语言 (the per-operator voice picker, public/js/ui/voiceLang.js) -----------------------------------

describe('voice language', () => {
  const V = '/assets/audio/voice/cn/char_102_texas/cn_019.mp3';
  const X = '/assets/audio/voice/cn/char_x/cn_021.mp3';
  const as = (lang, url) => url.replace('/voice/cn/', `/voice/${lang}/`);
  // char_102_texas: every dub; char_x: CN + JP only (not on the global server yet)
  const am = { voice: { char_102_texas: { select: V }, char_x: { select: X } },
    voiceJp: { char_102_texas: { select: as('jp', V) }, char_x: { select: as('jp', X) } },
    voiceEn: { char_102_texas: { select: as('en', V) } }, voiceKr: { char_102_texas: { select: as('kr', V) } },
    voiceNative: { char_102_texas: { select: '/assets/audio/voice/native/char_102_texas_ita/cn_019.mp3' } },
    voiceNativeLangType: { char_102_texas: 'ITA' } };

  test('which languages an operator has, and which one it speaks', () => {
    assert.deepEqual(voiceLangsOf(am, 'char_102_texas'), ['cn', 'jp', 'en', 'kr', 'native'], 'button order');
    assert.deepEqual(voiceLangsOf(am, 'char_x'), ['cn', 'jp']);
    assert.deepEqual(voiceLangsOf({ voice: am.voice }, 'char_x'), ['cn'], 'a manifest with no dub tree: only 中文');
    assert.deepEqual(voiceLangsOf({ voice: am.voice, voiceJp: am.voiceJp }, 'char_102_texas'), ['cn', 'jp'], '--no-optional-voice: master\'s trees');
    assert.deepEqual(voiceLangsOf({ ...am, voiceEn: { char_x: {} } }, 'char_x'), ['cn', 'jp'], 'an empty entry is no dub');
    assert.deepEqual(voiceLangsOf(am, 'char_none'), []);
    const pref = { default: 'en', byChar: { char_102_texas: 'native' } };
    assert.equal(effectiveVoiceLang(am, 'char_102_texas', pref), 'native', 'its own pick');
    assert.equal(effectiveVoiceLang(am, 'char_x', pref), 'jp', 'an EN default it lacks ⇒ JP (not on global yet)');
    assert.equal(effectiveVoiceLang(am, 'char_x', { default: 'cn' }), 'cn');
    assert.equal(effectiveVoiceLang(am, 'char_x', { default: 'kr' }), 'jp', 'a KR default it lacks ⇒ JP (voiceLangFor)');
    assert.equal(effectiveVoiceLang(am, 'char_102_texas', null), 'en', 'no settings ⇒ EN');
    assert.equal(effectiveVoiceLang(am, 'char_x', null), 'jp');
    assert.equal(effectiveVoiceLang({ voice: am.voice }, 'char_x', pref), 'cn', 'only the base dub ⇒ CN');
    assert.equal(effectiveVoiceLang(am, 'char_none', pref), null);
    assert.equal(effectiveVoiceLang(am, 'char_102_texas', { default: 'en', native: true }), 'native', '本土语言 on: its own-language dub');
    assert.equal(effectiveVoiceLang(am, 'char_x', { default: 'en', native: true }), 'jp', '本土语言 on, no such dub: the default\'s fallback');
    assert.equal(effectiveVoiceLang(am, 'char_102_texas', { default: 'en', native: true, byChar: { char_102_texas: 'kr' } }), 'kr', 'a pick still wins');
  });

  test("voiceLine: every dub is a tree like master's voiceJp (VOICE_TREES), the Chinese file of the same name its fallback", () => {
    assert.deepEqual(VOICE_TREES, { jp: 'voiceJp', en: 'voiceEn', kr: 'voiceKr', native: 'voiceNative' });
    assert.deepEqual(voiceLine(am, 'char_x', 'select', 'jp'), { url: as('jp', X), fallback: X }, 'audio.voiceJp, as on master');
    assert.deepEqual(voiceLine(am, 'char_102_texas', 'select', 'en'), { url: as('en', V), fallback: V });
    assert.deepEqual(voiceLine(am, 'char_102_texas', 'select', 'kr'), { url: as('kr', V), fallback: V });
    assert.deepEqual(voiceLine(am, 'char_102_texas', 'select', 'native'),
      { url: '/assets/audio/voice/native/char_102_texas_ita/cn_019.mp3', fallback: V });
    assert.deepEqual(voiceLine(am, 'char_x', 'select', 'kr'), { url: X, fallback: null }, 'a dub the operator lacks: the Chinese line');
    assert.deepEqual(voiceLine(am, 'char_102_texas', 'select', 'cn'), { url: V, fallback: null });
    assert.deepEqual(voiceLine(am, 'char_102_texas', 'select', 'xx'), { url: V, fallback: null }, 'an unknown dub: the Chinese line');
  });

  test('the audio manager: an operator\'s override wins over the settings dub, which falls back to JP, then CN', () => {
    const a = new AudioManager({ win: fakeWindow().win, getManifest: () => ({ audio: am }) });
    a.setVoiceLang('en');
    assert.equal(a._voiceLangOf('char_102_texas'), 'en');
    assert.equal(a._voiceLangOf('char_x'), 'jp', 'no EN dub ⇒ JP');
    a.setVoiceLang('en', { char_102_texas: 'native' });
    assert.equal(a._voiceLangOf('char_102_texas'), 'native');
    a.setVoiceLang('cn', {});
    assert.equal(a._voiceLangOf('char_102_texas'), 'cn');
    assert.equal(a._voiceLangOf('char_x'), 'cn', 'a 中文 global stays 中文');
  });

  test('battle lines play in the picked language, a missing line falls back to the base one; 试听 skips the gate', async () => {
    const fw = fakeWindow();
    const origFetch = globalThis.fetch;
    const urls = [];
    const missing = (u) => u.includes('/voice/kr/');
    globalThis.fetch = async (u) => { urls.push(u); return missing(u) ? { ok: false, status: 404, headers: { get: () => 'text/html' }, body: null }
      : { ok: true, status: 200, headers: { get: () => 'audio/mpeg' }, arrayBuffer: async () => new ArrayBuffer(8) }; };
    try {
      const a = new AudioManager({ win: fw.win, getManifest: () => ({ audio: am }) });
      a.voiceGate = new VoiceGate({ gapMs: 0 });
      a.install();
      fw.fire('pointerdown');
      await new Promise((r) => setTimeout(r, 10));
      a.setVoiceLang('jp');
      assert.equal(a.voice('char_102_texas', 'select'), true);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, '/assets/audio/voice/jp/char_102_texas/cn_019.mp3'), 'the JP line');
      assert.ok(!asked(urls, V), 'the base line is not fetched when the picked one exists');
      a._stopVoice();
      a.setVoiceLang('kr');
      urls.length = 0;
      assert.equal(a.voice('char_102_texas', 'select'), true);
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, '/assets/audio/voice/kr/char_102_texas/cn_019.mp3'));
      assert.ok(asked(urls, V), 'the KR line is missing here ⇒ the CN line');
      assert.ok(a.voiceNode, 'and it plays');
      // 试听: outside a battle, over a line on air, in the asked language
      urls.length = 0;
      assert.ok(a.voiceNode, 'a line is on air');
      assert.equal(a.previewVoice('char_102_texas', 'native'), true, 'a preview takes it over');
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(asked(urls, '/assets/audio/voice/native/char_102_texas_ita/cn_019.mp3'));
      assert.equal(a.previewVoice('char_none', 'jp'), false, 'no voice ⇒ nothing');
      a.setVolumes({ muted: true });
      assert.equal(a.previewVoice('char_102_texas', 'jp'), false, 'muted ⇒ silent');
    } finally { globalThis.fetch = origFetch; }
  });
});

// (fork) audio_data's ON_SKILL_START banks are per skill: a unit with `skills` plays by index only. Before, a lone bank on
// any skill but the primary never reached the client (about two dozen operators stayed silent on it), and the primary's
// file rang on every skill without a bank of its own (54 operators).
describe('the cast sound belongs to its own skill', () => {
  const castOf = (m, def, skillIndex) => {
    const played = [];
    const a = new AudioManager({ win: null, getManifest: () => m });
    a.ctx = {};
    a._play = (u, o) => { played.push({ url: u, group: o?.group }); };
    return { heard: a.unit(def, 'skill', 1, skillIndex), played };
  };
  const units = (u) => ({ audio: { sfx: { units: { op: u } } } });

  test('an index without a sound is silent: `skill` never stands in for it', () => {
    const m = units({ skill: 'first.mp3', skills: { 0: 'first.mp3', 2: 'third.mp3' }, skillGroups: { 2: 'Battle_P_Field' } });
    assert.deepEqual(castOf(m, 'op', 0).played.map((p) => p.url), ['first.mp3']);
    assert.deepEqual(castOf(m, 'op', 2).played, [{ url: 'third.mp3', group: 'Battle_P_Field' }]);
    const gap = castOf(m, 'op', 1);
    assert.equal(gap.heard, false, 'no sound of its own');
    assert.deepEqual(gap.played, []);
  });

  test('without `skills` or without an index, `skill` still plays', () => {
    assert.deepEqual(castOf(units({ skill: 'a.mp3' }), 'op', 1).played.map((p) => p.url), ['a.mp3'], 'a plugin or a one-skill record');
    assert.deepEqual(castOf(units({ skill: 'a.mp3', skills: { 0: 'a.mp3' } }), 'op').played.map((p) => p.url), ['a.mp3'], 'a unit with no skillIndex');
  });

  test('data/assets.json: an operator whose lone bank is not on its primary skill keeps it, by index', () => {
    // (fork, every skill's own sounds: tools/assets/skillSounds.mjs) 13 of the original 23 have official ability banks on
    // their other skills too (陈 S3, 泥岩 S1, 银灰 S2 …) and left this list; the ten below still have one bank in all
    const LONE = {
      char_1033_swire2: [2, 'battle/b_char/b_char_atkboost.mp3'], char_135_halo: [1, 'battle/b_char/b_char_atkboost.mp3'],
      char_196_sunbr: [1, 'battle/b_char/b_char_healboost.mp3'], char_2027_wang: [2, 'player/p_skill/p_skill_stwctp_s.mp3'],
      char_4054_malist: [0, 'battle/b_char/b_char_atkboost.mp3'], char_4098_vvana: [1, 'battle/b_char/b_char_atkboost.mp3'],
      char_4139_papyrs: [1, 'battle/b_char/b_char_healboost.mp3'], char_4244_tocka: [2, 'battle/b_char/b_char_rylntbw_s.mp3'],
      char_449_glider: [1, 'battle/b_char/b_char_healboost.mp3'], char_473_mberry: [1, 'battle/b_char/b_char_healboost.mp3'],
    };
    assert.equal(Object.keys(LONE).length, 10);
    for (const [id, [index, file]] of Object.entries(LONE)) {
      const rec = manifest.audio.sfx.units[id];
      assert.equal(rec.skill, undefined, `${id}: its primary skill has no bank`);
      assert.deepEqual(Object.keys(rec.skills), [String(index)], `${id}: only that skill`);
      assert.equal(castOf(manifest, id, index).played[0]?.url, `/assets/audio/sfx/${file}`, id);
      assert.deepEqual(castOf(manifest, id, index === 0 ? 1 : 0).played, [], `${id}: not on another skill`);
    }
  });

  test('data/assets.json: the primary skill\'s sound stays off the skills without a bank', () => {
    // (fork) 新约能天使 S1 / S3 and 余 S1 cast their official ability banks now (ON_ABILITY_START.skchr_angel2_1 …,
    // tools/assets/skillSounds.mjs): the skills below still have no bank of any kind
    const GAPS = [['char_202_demkni', 1, [0]], ['char_4087_ines', 1, [0, 2]]];
    for (const [id, own, silent] of GAPS) {
      assert.equal(castOf(manifest, id, own).played[0]?.url, manifest.audio.sfx.units[id].skills[own], `${id}: S${own + 1} keeps its sound`);
      for (const i of silent) assert.deepEqual(castOf(manifest, id, i).played, [], `${id}: S${i + 1} has no bank`);
    }
  });
});
