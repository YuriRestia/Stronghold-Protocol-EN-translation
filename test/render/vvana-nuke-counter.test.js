// test/render/vvana-nuke-counter.test.js — Viviana Mod V ("Glimmering Touch") boss nuke counter:
//   1) sim emits `vvanaNuke` (start / <= 10 Hz throttled tick / det) ONLY on `sharedBoss` battles,
//   2) non-boss battles keep `telegraph` + `aoe` with zero `vvanaNuke` events,
//   3) FxSystem mounts, formats, scales, drops/charges over the last 0.7 s, detonates with world shake & screen flash, and cleans up.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, enemyRec, chessRec } from '../helpers/battleHarness.js';
import { LocalBossPool } from '../../server/sim/spec.js';
import { getDefaultSource } from '../../server/sim/simdata.js';
import { MODZ_INSTALLED } from '../../server/sim/content/modZ.js';
import { FxSystem } from '../../public/js/render/fx.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';

const ds = getDefaultSource();
const backups = ds.rawBackups();
const T6 = Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6);
const V = 'uniequip_fishv_vvana';

const op = (charId, uniEquipId, skillIndex, row, col) => ({
  diy: { slot: T6, charId, skillIndex, uniEquipId }, elite: true, row, col, dir: 'RIGHT',
});

describe('Viviana V boss nuke counter — sim emission (#82)', () => {
  const DEFS = {
    enemies: {
      enemy_tank: enemyRec({ key: 'enemy_tank', hp: 5000000, atk: 100, def: 0, res: 0, speed: 0.12 }),
    },
    chess: {
      chess_char_5_19_b: chessRec('chess_char_5_19_b', ds),
    },
  };

  test('boss battle (sharedBoss) emits start, <=10 Hz throttled tick updates, and det matching explosion math', () => {
    assert.ok(MODZ_INSTALLED.includes(V));
    const units = [
      op('char_4098_vvana', V, 1, 9, 4),
      { chessId: 'chess_char_5_19_b', row: 9, col: 5, dir: 'RIGHT' },
    ];
    const events = [];
    const sharedBoss = new LocalBossPool(1e8, 1e8);
    const h = makeBattle({
      seed: 3, defs: DEFS, autoFinish: false, timeLimit: 40, hooks: [],
      kind: 'boss', sharedBoss, units,
    });
    const b = h.b;
    const origFx = b.fx.bind(b);
    b.fx = (kind, params) => {
      if (kind === 'vvanaNuke') events.push({ t: b.time, ...params });
      return origFx(kind, params);
    };
    h.step();
    const [viv] = b.allyUnits.filter((a) => a.def?.charId === 'char_4098_vvana');
    const pp = b._pp(viv.ownerId);
    h.spawn('enemy_tank', { pos: [Math.round(viv.y), Math.round(viv.x) + 1], route: 0 });

    h.run(2);
    const start = events.find((e) => e.phase === 'start');
    assert.ok(start, 'start event emitted once queued on boss round');
    assert.equal(start.dur, 25);
    assert.equal(start.val, Math.round(viv.s.atk * 15));

    // Inject periodic boss damage across several intervals so tick updates fire and stay throttled <= 10 Hz.
    for (let step = 0; step < 20; step++) {
      pp.bossDamage += 5000;
      h.run(0.05);
    }
    const ticks = events.filter((e) => e.phase === 'tick');
    assert.ok(ticks.length >= 2, `tick updates emitted (${ticks.length})`);
    for (let i = 1; i < ticks.length; i++) {
      assert.ok(ticks[i].t - ticks[i - 1].t >= 0.1 - 1e-6, `throttled <= 10 Hz (${ticks[i].t - ticks[i - 1].t})`);
    }
    assert.ok(ticks.at(-1).val > start.val, 'counter value grows as boss takes damage');

    const dmgLog = [];
    const origDeal = b.dealDamage.bind(b);
    b.dealDamage = (ctx, ...rest) => {
      if (ctx?.tags && [...ctx.tags].includes('fishVvanaV')) dmgLog.push(ctx.amount);
      return origDeal(ctx, ...rest);
    };
    h.run(26);
    const det = events.find((e) => e.phase === 'det');
    assert.ok(det, 'det event emitted on explosion');
    assert.ok(dmgLog.length > 0, 'explosion dealt damage');
    assert.equal(det.val, Math.round(dmgLog[0]), 'det value matches exact explosion formula');
  });

  test('non-boss battle (no sharedBoss) emits zero vvanaNuke events', () => {
    const units = [
      op('char_4098_vvana', V, 1, 9, 4),
      { chessId: 'chess_char_5_19_b', row: 9, col: 5, dir: 'RIGHT' },
    ];
    const events = [];
    const h = makeBattle({
      seed: 3, defs: DEFS, autoFinish: false, timeLimit: 40, hooks: [],
      kind: 'normal', units,
      enemies: [{ key: 'enemy_tank', time: 0, pos: [9, 5], count: 1 }],
    });
    const b = h.b;
    const origFx = b.fx.bind(b);
    b.fx = (kind, params) => {
      if (kind === 'vvanaNuke' || params?.skill === 'fishVvanaV') events.push({ kind, ...params });
      return origFx(kind, params);
    };
    h.run(30);
    assert.equal(events.filter((e) => e.kind === 'vvanaNuke').length, 0, 'no nuke counter off boss rounds');
    assert.ok(events.some((e) => e.kind === 'telegraph'), 'telegraph still emitted');
    assert.ok(events.some((e) => e.kind === 'aoe'), 'aoe still emitted');
  });
});

describe('FxNukeCounter renderer lifecycle (#82)', () => {
  function fakeEnv(bossView = null) {
    const fake = installFakePixi();
    const P = {
      BLEND_MODES: { ADD: 1, NORMAL: 0 },
      MIPMAP_MODES: { ON: 1 },
      ...fake.P,
      ParticleContainer: fake.P.ParticleContainer || fake.P.Container,
      BitmapFont: fake.P.BitmapFont || { from() {} },
    };
    globalThis.PIXI = P;
    const cam = presetCamera('boss', { width: 1920, height: 1080 });
    const baseCtx = fakeViewCtx(P, {
      cam: () => cam,
      view: (id) => (bossView && id === bossView.id ? bossView : null),
      screenSize: () => ({ width: 1920, height: 1080 }),
      fieldTop: () => 160,
    });
    const fx = new FxSystem(baseCtx);
    return {
      fx, layers: baseCtx.layers,
      restoreDoc: () => fake.restore(),
    };
  }

  test('builds through milestones, tilts/drops in last 0.7 s, detonates with worldShake & flash, and cleans up', () => {
    const bossView = { id: 901, x: 9, y: 4, z: 0, hover: 0, _headTiles: 1.5, destroyed: false };
    const { fx, layers, restoreDoc } = fakeEnv(bossView);
    try {
      fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:1', phase: 'start', val: 15000, dur: 25, left: 25, targetId: 901, id: 1 });
      assert.equal(fx._nukes.size, 1);
      assert.equal(layers.text.children.length, 1);

      fx.update(0.05);
      const rec = fx._nukes.get('fishVvanaV:1');
      assert.equal(rec.mainRow.t.slice(0, rec.mainRow.n).map((t) => t.text).join(''), '15,000');
      assert.equal(rec.group.rotation, 0, 'no drop tilt early in countdown');
      const earlyY = rec.group.position.y;

      // Jump past multiple decades into the 0.7 s lock / bomb drop window
      fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:1', phase: 'tick', val: 12238700, left: 0.35, targetId: 901, id: 1 });
      fx.update(0.05);
      assert.equal(rec.mainRow.t.slice(0, rec.mainRow.n).map((t) => t.text).join(''), '12,238,700');
      assert.ok(rec.rings.length >= 1, 'milestone punch ring emitted');
      assert.ok(rec.group.rotation > 0, `tilts during last 0.7 s (${rec.group.rotation})`);
      assert.ok(rec.group.position.y > earlyY, 'drops toward boss during last 0.7 s');

      // Detonation
      fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:1', phase: 'det', val: 12238700, targetId: 901, id: 1 });
      fx.update(0.05);
      const sh = fx.worldShakeOffset();
      assert.ok(Math.hypot(sh.x, sh.y) > 0, `worldShakeOffset non-zero on det (${sh.x}, ${sh.y})`);
      assert.ok(rec.parts.length > 0, 'detonation shards spawned');
      assert.ok(fx._nukeFlash && fx._nukeFlash.alpha > 0, 'detonation screen flash active');

      // Advance past fade/ring/shard lifetime -> self-destroys cleanly
      for (let i = 0; i < 40; i++) fx.update(0.05);
      assert.equal(fx._nukes.size, 0, 'counter removed after detonation fades');
      assert.equal(layers.text.children.length, 0, 'display tree detached');
      assert.deepEqual(fx.worldShakeOffset(), { x: 0, y: 0 }, 'worldShake returned to zero');
      assert.equal(fx._nukeFlash.alpha, 0, 'flash cleared');
    } finally {
      fx.destroy();
      restoreDoc();
    }
  });

  test('fx.clear() mid-countdown destroys counter and resets worldShakeOffset to zero', () => {
    const { fx, layers, restoreDoc } = fakeEnv();
    try {
      fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:2', phase: 'det', val: 5000000, dur: 25, id: 2 });
      fx.update(0.05);
      assert.ok(Math.hypot(fx.worldShakeOffset().x, fx.worldShakeOffset().y) > 0);
      fx.clear();
      assert.equal(fx._nukes.size, 0);
      assert.equal(layers.text.children.length, 0);
      assert.deepEqual(fx.worldShakeOffset(), { x: 0, y: 0 });
    } finally {
      fx.destroy();
      restoreDoc();
    }
  });
});

test('shader source syntax sanity: GLITCH_FRAG declares expected uniforms and gl_FragColor', () => {
  const src = readFileSync(new URL('../../public/js/render/fx/nukeCounter.js', import.meta.url), 'utf8');
  assert.match(src, /uniform float uSlot, uSplit, uBand, uBandH, uShift, uScanA, uScanH, uScanTint;/);
  assert.match(src, /gl_FragColor = col;/);
  assert.doesNotMatch(src, /\.copyFrom\(/, 'never uses Point.copyFrom (incompatible with fakepixi.js)');
});
