// (fork) 锏 (Degenbrecher)'s official sounds in the committed manifest and how the audio manager plays them: S3's dash
// (ExtraAbility0's ready swing, MultiAttack's held loop), slash hits, pulls and finisher; S1's strike (ON_ABILITY_ON
// at the 'atk'); a bank of several files drawn by its official weights (sfx.variants: her normal swing _n_1 / _n_2).
// Sources: official audio_data soundFXBanks battle.*.skchr_blkkgt_1 / _3*, battle.ON_PROJECTILE_HIT.projectile_chr_blkkgt_s3*,
// battle.ON_ABILITY_ON.char_4116_blkkgt.attack.0 (weights 50 / 50); tools/assets/plan.mjs FX_SOUND_BANKS /
// SKILL_STRIKE_BANKS / poolRef.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AudioManager } from '../../public/js/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'assets.json'), 'utf8'));
const SFX = manifest.audio.sfx;
const DEG = SFX.units.char_4116_blkkgt;
const file = (u) => String(u).split('/').pop();

/** An audio manager with a context, recording unit sounds (_play), bank sounds (_playBank) and held loops. */
function manager(rolls = [], opts = {}) {
  const ctx = opts.ctx ?? { currentTime: 0 };
  const a = new AudioManager({ win: null, getManifest: () => manifest, random: () => rolls.shift() ?? 0 });
  a.ctx = ctx;
  a.played = [];
  a.banks = [];
  a.loops = [];
  a._play = (url) => { a.played.push(file(url)); };
  a._playBank = (url, pool) => { a.banks.push([file(a._variant(url, pool)), pool]); };
  a._stingLoop = (id, url) => { a.loops.push([id, file(url)]); };
  return a;
}

test('the manifest carries S3\'s and S1\'s official banks', () => {
  const fx = DEG.fxSounds;
  assert.equal(file(fx['blkkgtDash|#2'].url), 'p_atk_blkswrdphycslrdy_s.mp3');
  assert.equal(file(fx['blkkgtDash|#2'].loop), 'p_atk_blkswrdphyclp_s.mp3');
  assert.equal(file(fx['slash|#2'].url), 'p_imp_blkswrdphyc_s.mp3');
  assert.equal(file(fx['blkkgtPull|#2'].url), 'p_imp_blkswrdphycdrg_s.mp3');
  // the finisher: EndAttack's swing fires at Skill_3_End ExecuteSpell (0.367 s, step 11), one tick before `finale` hits at 0.400 s
  assert.equal(file(DEG.skillOff[2].url), 'p_atk_blkswrdphycsl_s.mp3');
  assert.equal(DEG.skillOff[2].after, 0.367);
  assert.equal(DEG.skillPools[2], 'battle.ON_SKILL_START.skchr_blkkgt_3');
  assert.equal(SFX.pools[DEG.skillPools[2]].maxSoundAllowed, 0);
  assert.equal(file(fx['finale|#2'].url), 'p_imp_blkswrdphycsl_s.mp3');
  assert.equal(fx['finale|#2'].also, undefined);
  assert.equal(file(DEG.attackOn[0][0].url), 'p_atk_blkswrdphyc_d.mp3');
  assert.deepEqual(SFX.variants[DEG.pools.attack].map((x) => [file(x.url), x.w]),
    [['p_atk_blkswrdphyc_n_1.mp3', 50], ['p_atk_blkswrdphyc_n_2.mp3', 50]]);
});

test('S3: the dash rings its ready swing and holds the loop; slashes, pulls and the finisher ring their banks', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = { currentTime: 0 };
  const a = manager([], { ctx });
  a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4116_blkkgt', skillIndex: 2 }]);
  a.handleBattleEvents([['fx', 'blkkgtDash', 9, 4, { id: 1, dur: 3 }]]);
  assert.deepEqual(a.loops, [[1, 'p_atk_blkswrdphyclp_s.mp3']], 'the dash loop is held');
  a.handleBattleEvents([['fx', 'slash', 9, 4, { id: 1, n: 2 }], ['fx', 'blkkgtPull', 9, 4, { id: 1, n: 2 }]]);
  const names = [...a.played, ...a.banks.map((b) => b[0])];
  for (const f of ['p_atk_blkswrdphycslrdy_s.mp3', 'p_imp_blkswrdphyc_s.mp3', 'p_imp_blkswrdphycdrg_s.mp3']) {
    assert.ok(names.includes(f), f);
  }
  // the slashes end: EndAttack's swing waits 0.367 s (step 11 ExecuteSpell), does not fire early at t = 0
  const n0 = a.banks.length;
  a.handleBattleEvents([['skill', 1, 1], ['skill', 1, 0]]);
  assert.deepEqual(a.banks.slice(n0), [], 'silent at t = 0 before Skill_3_End OnAttack');
  for (let i = 0; i < 10; i++) { ctx.currentTime += 1 / 30; t.mock.timers.tick(34); }
  assert.deepEqual(a.banks.slice(n0), [], 'still waiting before 0.367 s');
  ctx.currentTime += 0.1; t.mock.timers.tick(100);
  assert.deepEqual(a.banks.slice(n0).map((b) => b[0]), ['p_atk_blkswrdphycsl_s.mp3'], 'rings at 0.367 s');
  a.handleBattleEvents([['fx', 'finale', 9, 4, { id: 1 }]]);
  const fin = [...a.played, ...a.banks.slice(n0 + 1).map((b) => b[0])];
  assert.ok(fin.includes('p_imp_blkswrdphycsl_s.mp3'), 'the finisher\'s hit');
  assert.ok(!fin.includes('p_atk_blkswrdphycsl_s.mp3'), 'no second swing at the strike');
  // 2x battle speed halves the wait; dying before 0.367 s cancels EndAttack swing cleanly
  const speedCtx = { currentTime: 0 };
  const s2 = manager([], { ctx: speedCtx });
  s2.setBattleView({ rate: () => 2 });
  s2.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4116_blkkgt', skillIndex: 2 }]);
  s2.handleBattleEvents([['skill', 1, 1], ['skill', 1, 0]]);
  for (let i = 0; i < 6; i++) { speedCtx.currentTime += 1 / 30; t.mock.timers.tick(34); }
  assert.deepEqual(s2.banks.map((b) => b[0]), ['p_atk_blkswrdphycsl_s.mp3'], 'at 2x speed, EndAttack swing rings in ~0.2 s real time');
  const dCtx = { currentTime: 0 };
  const dead = manager([], { ctx: dCtx });
  dead.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4116_blkkgt', skillIndex: 2 }]);
  dead.handleBattleEvents([['skill', 1, 1], ['skill', 1, 0]]);
  dead.handleBattleEvents([['die', 1]]);
  dCtx.currentTime += 1; t.mock.timers.tick(1000);
  assert.deepEqual(dead.banks, [], 'death before 0.367 s cancels EndAttack swing');
  // her S2 also sends 'slash': no S3 sound with S2 equipped
  const b = manager();
  b.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4116_blkkgt', skillIndex: 1 }]);
  b.handleBattleEvents([['fx', 'slash', 9, 4, { id: 1, n: 2 }]]);
  assert.deepEqual([...b.played, ...b.banks.map((x) => x[0])], []);
});

test('S1: the strike rings its ON bank once per hit while the skill runs, never on a normal attack', () => {
  const a = manager();
  a.setFieldUnits([{ id: 1, side: 'ally', kind: 'op', spine: 'char_4116_blkkgt', skillIndex: 0 }, { id: 2, side: 'enemy', kind: 'enemy', spine: 'enemy_1007_slime' }, { id: 3, side: 'enemy', kind: 'enemy', spine: 'enemy_1007_slime' }]);
  a.handleBattleEvents([['atk', 1, 2, 'none']]);
  assert.equal(a.banks.length, 0, 'a normal attack: no S1 strike');
  a.handleBattleEvents([['skill', 1, 1]]);
  a.handleBattleEvents([['atk', 1, 2, 'none'], ['atk', 1, 3, 'none']]);
  assert.deepEqual(a.banks.filter((b) => b[0] === 'p_atk_blkswrdphyc_d.mp3').length, 1, 'one strike for both targets of the hit');
});

test('a bank of several files draws one by its weights; a URL outside the bank stays', () => {
  const a = manager([0.2, 0.7, 0.999]);
  const pool = DEG.pools.attack;
  assert.equal(file(a._variant(DEG.attack, pool)), 'p_atk_blkswrdphyc_n_1.mp3', '0.2 of 50 / 50');
  assert.equal(file(a._variant(DEG.attack, pool)), 'p_atk_blkswrdphyc_n_2.mp3', '0.7 of 50 / 50');
  assert.equal(a._variant('/assets/audio/sfx/x/other.mp3', pool), '/assets/audio/sfx/x/other.mp3', 'an outfit\'s own file');
  assert.equal(a._variant(DEG.hit, DEG.pools.hit), DEG.hit, 'a one-file bank');
  // through the unit sound itself (its chance roll first, then the draw)
  const b = manager([0, 0.9]);
  b.unit('char_4116_blkkgt', 'attack', 'u1');
  assert.deepEqual(b.played, ['p_atk_blkswrdphyc_n_2.mp3']);
});
