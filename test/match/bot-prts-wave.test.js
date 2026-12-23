// (fork) PRTS reads the coming wave per route and from the sim (server/match/botPrtsWave.js, playbook rows 6l / 6l2) and
// turns it into layout candidates (server/match/botPrtsPlacement.js prtsRefinedPlans). Real battles (no fake sim): the
// trait reader fights each enemy once in a probe battle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LayoutPlan, rangeTiles } from '../../server/match/bot.js';
import { legalTiles, parseKey, placeClass, tileKey } from '../../server/match/board.js';
import { prtsRefinedPlans } from '../../server/match/botPrtsPlacement.js';
import { prtsEnemyTraits, prtsWaveRoutes, prtsWaveSummary } from '../../server/match/botPrtsWave.js';
import { DATA, makeMatch } from './harness.js';

const STAGE = 'act2autochess_m02';
// the stage's two gates (data/stages.json groundPaths '9,10->9,2', '12,10->9,2') and a short flying lane on row 12
const ROUTES = [
  { motion: 'WALK', start: [9, 10], end: [9, 2], checkpoints: [] },
  { motion: 'WALK', start: [12, 10], end: [9, 2], checkpoints: [] },
  { motion: 'FLY', start: [12, 10], end: [12, 6], checkpoints: [] },
];
const DIRS = ['RIGHT', 'LEFT', 'UP', 'DOWN'];

let waveNo = 0;
/** A prep on STAGE with the given spawns ([key, routeIndex, count, time]). */
function seat() {
  const h = makeMatch({ mode: 'solo', seed: 7 });
  h.start();
  h.toPrep(2);
  h.setStage(STAGE);
  return { h, m: h.m, ps: h.m.order[0] };
}
function setWave(m, spawns) {
  m.wave = {
    templateId: `wave-test-${++waveNo}`, routes: ROUTES, timeLimit: 60, overrides: {},
    spawns: spawns.map(([enemyKey, routeIndex, count = 3, time = 3]) => ({ time, enemyKey, routeIndex, count, interval: 2, mods: {} })),
  };
  m._botPath = null;
}
const chessBy = (name) => Object.values(DATA.chess).find((c) => c.appellation === name && !c.isGolden && c.visible !== false);
const legalKeys = (ps, rec) => legalTiles(ps.deployMap(), placeClass(ps, rec)).map(([r, c]) => tileKey(r, c));
const dist = (a, b) => { const [ar, ac] = parseKey(a); const [br, bc] = parseKey(b); return Math.hypot(ar - br, ac - bc); };
const cover = (rec, key, dir, tiles) => { const [r, c] = parseKey(key); const area = new Set(rangeTiles(rec, r, c, dir)); return tiles.filter((k) => area.has(k)).length; };

test('PRTS wave routes: each lane carries the enemies of its own routes, in spawn order, over the tiles fieldModel traces', () => {
  const { h, m } = seat();
  // the round's own generated wave: every counted spawn is in the lane of its route, nothing else
  const own = m.wave;
  setWave(m, [['enemy_1010_demon', 0, 2, 12], ['enemy_1305_mhslim', 1, 5, 3], ['enemy_1267_nhpbr', 0, 4, 2], ['enemy_1005_yokai_2', 2, 3, 7]]);
  const lanes = prtsWaveRoutes(m);
  assert.equal(lanes.length, 3, 'two ground lanes and one flying lane');
  const a = lanes.find((l) => !l.fly && l.gate === '9,10');
  const b = lanes.find((l) => !l.fly && l.gate === '12,10');
  const air = lanes.find((l) => l.fly);
  assert.deepEqual(a.groups.map((g) => [g.key, g.count, g.time]), [['enemy_1267_nhpbr', 4, 2], ['enemy_1010_demon', 2, 12]]);
  assert.deepEqual(b.groups.map((g) => [g.key, g.count]), [['enemy_1305_mhslim', 5]]);
  assert.equal(b.groups[0].until, 3 + 4 * 2, 'the last of 5 spawns 2 s apart');
  assert.deepEqual(b.tiles, ['12,10', '12,9', '12,8', '12,7', '11,7', '10,7', '9,7', '9,6', '9,5', '9,4', '9,3'], 'the stage ground path, objective left out');
  assert.deepEqual(air.tiles, ['12,10', '12,9', '12,8', '12,7']);
  assert.ok(air.groups.every((g) => g.air));
  const w = prtsWaveSummary(m, m.order[0]);
  const la = w.lanes.find((l) => l.id === a.id);
  const lb = w.lanes.find((l) => l.id === b.id);
  assert.equal(la.reach, 0, 'no ranged enemy on the upper lane');
  assert.equal(lb.reach, 1.8, '灼热源石虫 rangeRadius 1.8 on the lower lane only');
  assert.equal(la.deathR, 2, '萨卡兹枯朽战士 death fog on the upper lane');
  assert.equal(w.lanes.find((l) => l.fly).airN, 3);
  assert.match(w.text, /^wave: lane 9,10: 6 enemies, 4 death area r2; lane 12,10: 5 enemies, 5 ranged \(reach 1\.8\); air lane 12,10: 3 enemies, 3 ranged \(reach [\d.]+\), 3 air/);
  // the generated wave of a real round: per lane, every spawn of the lane's routes
  m.wave = own;
  m._botPath = null;
  const real = prtsWaveRoutes(m);
  const counted = own.spawns.filter((s) => s.tag !== 'part').reduce((n, s) => n + s.count, 0);
  assert.equal(real.reduce((n, l) => n + l.groups.reduce((x, g) => x + g.count, 0), 0), counted);
  for (const l of real) for (const g of l.groups) assert.ok(l.routes.includes(g.routeIndex));
  h.m.dispose();
});

test('PRTS enemy traits: each class is read from the sim on a real enemy, with the sim\'s own radii', () => {
  const { h, m } = seat();
  setWave(m, [['enemy_1010_demon', 0]]);
  const t = (key, ri = 0) => prtsEnemyTraits(m, key, ri);
  // ranged reach and armour: the record's stats
  const tank = t('enemy_1272_nhtank');
  assert.equal(tank.reach, 2.2);
  assert.equal(tank.def, DATA.enemies.enemy_1272_nhtank.stats.def);
  // an attack area: 萨卡兹枯朽战车's attacks leave a pollution zone (r 1.7, 10 s) on its target
  assert.deepEqual(tank.alive.map((a) => [a.kind, a.r, a.seconds]), [['pollution', 1.7, 10]]);
  // death areas: 萨卡兹枯朽战士's fog (PollutedDie.projectile_range 2, life 8 s), 烹泉's blast (times.js TEA_BOOM_RADIUS
  // 1.25) and its 4 青瓷茶器, 冰爆源石虫's blast (its rawRangeRadius 1.75)
  assert.deepEqual(t('enemy_1267_nhpbr').death.map((a) => [a.kind, a.r, a.seconds]), [['pollution', 2, 8]]);
  const tea = t('enemy_1203_sfhu');
  assert.deepEqual(tea.death.map((a) => [a.kind, a.r]), [['teaBoom', 1.25]]);
  assert.deepEqual(tea.spawn, [{ key: 'enemy_1204_msfhu', n: 4 }]);
  assert.deepEqual(tea.alive.map((a) => [a.kind, a.r]), [['artsSplash', 1]], 'its attack splashes r 1 (helpers.js TEA_SPLASH_RADIUS)');
  assert.deepEqual(t('enemy_1067_snslime').death.map((a) => [a.kind, a.r]), [['deathBoom', 1.75]]);
  // flying, stealth, control, a husk on knock-out, a hoverer that cannot be blocked
  assert.equal(t('enemy_1005_yokai_2', 2).fly, true);
  assert.equal(t('enemy_1009_lurker').stealth, true);
  assert.deepEqual(t('enemy_1045_hammer').control.map((c) => c.status), ['stun']);
  const ember = t('enemy_1288_duskls');
  assert.ok(ember.spawn.some((s) => s.key === 'husk') && ember.rebirth > 0);
  const parrot = t('enemy_10045_parrot');
  assert.ok(parrot.hover && parrot.unblockable);
  // a handbook line the sim gives no geometry: 萨卡兹百夫长 "同时攻击两个目标"
  assert.deepEqual(t('enemy_1501_demonk').noGeometry.map((x) => x.cls), ['targeting']);
  // a plain enemy has none of them
  const plain = t('enemy_1010_demon');
  assert.ok(!plain.reach && !plain.alive.length && !plain.death.length && !plain.control.length && !plain.stealth && plain.probed);
  h.m.dispose();
});

test('PRTS enemy traits (RD1): adjacent ally, buff observer, and HP step detect splash, auras, delayed boss skills, and HP triggers', () => {
  const { h, m } = seat();
  setWave(m, [['enemy_1010_demon', 0]]);
  const t = (key, ri = 0) => prtsEnemyTraits(m, key, ri);

  const tidmag = t('enemy_1161_tidmag', 0);
  assert.ok(tidmag.alive.some((a) => a.r >= 1), `tidmag should report splash alive hazard, got ${JSON.stringify(tidmag.alive)}`);
  assert.equal(tidmag.noGeometry.some((x) => x.cls === 'area'), false, `tidmag area should be confirmed, got ${JSON.stringify(tidmag.noGeometry)}`);

  const frostd = t('enemy_1042_frostd', 2);
  assert.ok(frostd.alive.some((a) => a.r === 2.5), `frostd should report r=2.5 aura hazard, got ${JSON.stringify(frostd.alive)}`);
  assert.equal(frostd.noGeometry.some((x) => x.cls === 'area'), false, `frostd area should be confirmed, got ${JSON.stringify(frostd.noGeometry)}`);

  const mousek = t('enemy_1509_mousek', 0);
  assert.ok(mousek.alive.some((a) => a.kind === 'driftSand' && a.r >= 1), `mousek should trigger delayed DriftSand cross, got ${JSON.stringify(mousek.alive)}`);
  assert.equal(mousek.noGeometry.some((x) => x.cls === 'area'), false, `mousek area should be confirmed, got ${JSON.stringify(mousek.noGeometry)}`);

  const trslim = t('enemy_10001_trslim', 0);
  assert.equal(trslim.unblockable, true, 'trslim should trigger unblockable after 45% HP step');
  assert.equal(trslim.noGeometry.some((x) => x.cls === 'unblockable'), false, `trslim unblockable should be confirmed, got ${JSON.stringify(trslim.noGeometry)}`);

  // Multi-target centurion must NOT be misclassified as splash.
  const demonk = t('enemy_1501_demonk', 0);
  assert.equal(demonk.alive.length, 0, `demonk should stay non-splash, got ${JSON.stringify(demonk.alive)}`);
  assert.deepEqual(demonk.noGeometry.map((x) => x.cls), ['targeting']);
  h.m.dispose();
});

test('PRTS candidates: ranged enemies on one lane move the frail medic only when she stands in that lane\'s reach (row 6l2 a)', () => {
  const { h, m, ps } = seat();
  const [lisk, tex, ven] = [chessBy('Liskarm'), chessBy('Texas'), chessBy('Vendela')];
  // Liskarm holds the upper lane at 9,8, Texas the lower one at 12,8: the walking tiles are 9,10 / 9,9 and 12,10 / 12,9
  const plan = new LayoutPlan([[401, '9,8'], [402, '12,8'], [403, '10,8']]);
  const chosen = [lisk, tex, ven].map((c, i) => ({ uid: 401 + i, id: c.chessId, kind: 'chess' }));
  assert.ok(legalKeys(ps, ven).includes('10,8'));
  // Vendela at 10,8: 1.41 from the upper lane's 9,9, 2 and more from the lower lane's walking tiles
  plan.dirs.set(403, DIRS.find((d) => cover(ven, '10,8', d, ['9,8', '12,8']) > 0) || 'UP');
  // 灼热源石虫 (reach 1.8) on the lower lane only, melee on the upper: she is out of their reach, nothing moves her
  setWave(m, [['enemy_1010_demon', 0], ['enemy_1305_mhslim', 1]]);
  const lower = prtsRefinedPlans(m, ps, chosen, plan);
  assert.ok(lower.every((v) => v.get(403) === '10,8'), 'no variant moves her for a lane whose enemies cannot reach her');
  // the same enemies on the upper lane: a variant takes her out of their reach
  setWave(m, [['enemy_1305_mhslim', 0], ['enemy_1010_demon', 1]]);
  const upper = prtsRefinedPlans(m, ps, chosen, plan);
  const moved = upper.find((v) => v.get(403) !== '10,8');
  assert.ok(moved, 'a variant moves her');
  assert.ok(['9,10', '9,9'].every((k) => dist(k, moved.get(403)) > 1.8), `${moved.get(403)} is out of reach`);
  assert.ok(upper.indexOf(moved) <= 1, 'among the first two refined copies (a count of 6 rehearses it)');
  h.m.dispose();
});

test('PRTS candidates: flyers on a lane no anti-air unit covers get a variant that covers it (row 6l2 b)', () => {
  const { h, m, ps } = seat();
  const [lisk, arch] = [chessBy('Liskarm'), chessBy('Archetto')];
  assert.ok(arch.canHitFly);
  setWave(m, [['enemy_1010_demon', 0], ['enemy_1005_yokai_2', 2]]);
  const air = prtsWaveRoutes(m).find((l) => l.fly).tiles;
  // Archetto on a legal tile from which no facing reaches the flying lane (row 12), while another tile does
  const spot = legalKeys(ps, arch).find((k) => k !== '9,8' && DIRS.every((d) => cover(arch, k, d, air) === 0));
  assert.ok(spot, 'a tile out of the flying lane');
  assert.ok(legalKeys(ps, arch).some((k) => DIRS.some((d) => cover(arch, k, d, air) > 0)));
  const plan = new LayoutPlan([[401, '9,8'], [402, spot]]);
  plan.dirs.set(402, 'LEFT');
  const chosen = [lisk, arch].map((c, i) => ({ uid: 401 + i, id: c.chessId, kind: 'chess' }));
  const out = prtsRefinedPlans(m, ps, chosen, plan);
  const aa = out.find((v) => cover(arch, v.get(402), v.dirOf(402), air) > 0);
  assert.ok(aa, 'a variant brings her range onto the flyers\' lane');
  assert.ok(out.indexOf(aa) <= 1, 'among the first two refined copies');
  // no flyers: no such variant
  setWave(m, [['enemy_1010_demon', 0]]);
  assert.ok(prtsRefinedPlans(m, ps, chosen, plan).every((v) => cover(arch, v.get(402), v.dirOf(402), air) === 0));
  h.m.dispose();
});

test('PRTS candidates: enemies with a death blast get a variant with the units behind the blocker off its area (row 6l2 c)', () => {
  const { h, m, ps } = seat();
  const [lisk, arch] = [chessBy('Liskarm'), chessBy('Archetto')];
  // Liskarm holds the upper lane at 9,8; Archetto right behind her at 10,8, inside 冰爆源石虫's death blast (r 1.75,
  // its rawRangeRadius: a radius only the sim's kit gives, the data names none)
  const plan = new LayoutPlan([[401, '9,8'], [402, '10,8']]);
  plan.dirs.set(402, DIRS.find((d) => cover(arch, '10,8', d, ['9,8']) > 0) || 'UP');
  const chosen = [lisk, arch].map((c, i) => ({ uid: 401 + i, id: c.chessId, kind: 'chess' }));
  setWave(m, [['enemy_1067_snslime', 0, 5]]);
  const w = prtsWaveSummary(m, ps);
  assert.equal(w.lanes.find((l) => l.gate === '9,10').deathR, 1.75);
  const out = prtsRefinedPlans(m, ps, chosen, plan);
  const off = out.find((v) => dist(v.get(402), '9,8') > 1.75);
  assert.ok(off, 'a variant takes her off the blast area');
  assert.ok(cover(arch, off.get(402), off.dirOf(402), ['9,8']) > 0, 'still hitting the enemies Liskarm holds');
  assert.equal(off.get(401), '9,8', 'the blocker holds');
  // melee enemies without a death effect: no such variant
  setWave(m, [['enemy_1010_demon', 0, 5]]);
  assert.ok(prtsRefinedPlans(m, ps, chosen, plan).every((v) => dist(v.get(402), '9,8') <= 1.75));
  h.m.dispose();
});

test('PRTS wave trace: one bounded WAVE line per seat and round on onBotTrace', () => {
  const { h, m, ps } = seat();
  const got = [];
  m.onBotTrace = (e) => got.push(e);
  setWave(m, [['enemy_1305_mhslim', 1, 6], ['enemy_1267_nhpbr', 0, 4]]);
  const plan = new LayoutPlan([[401, '9,8']]);
  const chosen = [{ uid: 401, id: chessBy('Liskarm').chessId, kind: 'chess' }];
  prtsRefinedPlans(m, ps, chosen, plan);
  prtsRefinedPlans(m, ps, chosen, plan);
  const lines = got.filter((e) => e.stage === 'WAVE');
  assert.equal(lines.length, 1);
  assert.match(lines[0].reason, /lane 12,10: 6 enemies, 6 ranged \(reach 1\.8\)/);
  assert.ok(lines[0].reason.length <= 300);
  h.m.dispose();
});
