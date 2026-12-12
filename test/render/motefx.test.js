// test/render/motefx.test.js — (fork, 2026-12-12) 魔王's 「微尘」 as the official layer draws them
// (public/js/render/vfx/motefx.js): which projectile's flying effect each skill shows, the outfit's twin, the count from
// b.snap `motes`, the flat circle at z 0 around her, and the sprite ring's `officialMotes` mark. A fake wiring stands in
// for FxWiring (no GL, no prefabs).
// Run: node --test test/render/motefx.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoteFx, moteProjectiles } from '../../public/js/render/vfx/motefx.js';
import { MOTE_ORBIT_TILES } from '../../public/js/render/motes.js';

const orbit = (main) => ({ main, movement: { class: 'RotateAroundMovement' }, behaviours: [{ class: 'SimpleProjectile', fields: { _mainEffect: main } }] });
// the shape of index.json for char_4134_cetsyr (public/assets/local/fx/index.json, client 2026-12)
const IDX = {
  projectiles: {
    projectile_chr_cetsyr_talent: orbit('cetsyr_trail_01'),
    projectile_chr_cetsyr_talent_s1: orbit('cetsyr_trail_01'),
    projectile_chr_cetsyr_talent_s2: orbit('cetsyr_skill_02_trail_01'),
    projectile_chr_cetsyr_talent_s3: orbit('cetsyr_skill_03_trail_01'),
    projectile_plain: { main: 'x_trail', movement: { class: 'TraceMovement' } },
  },
  units: {
    char_4134_cetsyr: {
      talents: { 1: { abilities: [{ class: 'AroundTargetRangedAttack', projectileKey: 'projectile_chr_cetsyr_talent' }] } },
      skills: {
        skchr_cetsyr_1: { projectiles: ['projectile_chr_cetsyr_talent_s1'] },
        skchr_cetsyr_2: { projectiles: ['projectile_chr_cetsyr_talent', 'projectile_chr_cetsyr_talent_s2'] },
        skchr_cetsyr_3: { projectiles: ['projectile_chr_cetsyr_talent', 'projectile_chr_cetsyr_talent_s3'] },
      },
    },
    char_other: { talents: { 1: { abilities: [{ projectileKey: 'projectile_plain' }] } }, skills: {} },
  },
};
const TWINS = new Set(['cetsyr_trail_01_epoque#50', 'cetsyr_skill_03_trail_01_epoque#50']);

function fakeWiring() {
  const spawned = [];
  const ofx = {
    active: true, time: 0,
    lib: { has: (k) => /^cetsyr_|^x_/.test(k) },
    spawn(key, place, opts) {
      const h = { key, place, opts, stopped: false, alive: true, stop() { this.stopped = true; this.alive = false; } };
      spawned.push(h);
      return h;
    },
  };
  const skillUnits = new Map();
  const w = {
    idx: IDX, ofx, spawned,
    unitKeyOf: (v) => v.info.unit,
    unitOf: (v) => IDX.units[v.info.unit] || null,
    skinKey: (k, v) => (v.info.model && TWINS.has(`${k}_epoque#50`) ? `${k}_epoque#50` : k),
    pose: (v) => ({ x: v.x, y: v.y, z: v.z || 0, left: false }),
    skills: { units: skillUnits, state: (v) => ({ on: !!v.skillOn }) },
  };
  return w;
}

const view = ({ info, ...o } = {}) => ({ info: { id: 7, unit: 'char_4134_cetsyr', ...(info || {}) }, id: 7, x: 4, y: 9, z: 0.4, alive: true, motes: { n: 3, wide: 0 }, ...o });

test('moteProjectiles: the talent ability\'s orbiting projectile, and each skill\'s own', () => {
  const p = moteProjectiles(IDX, IDX.units.char_4134_cetsyr);
  assert.equal(p.base, 'projectile_chr_cetsyr_talent');
  assert.deepEqual(p.bySkill, {
    skchr_cetsyr_1: 'projectile_chr_cetsyr_talent_s1',
    skchr_cetsyr_2: 'projectile_chr_cetsyr_talent_s2',
    skchr_cetsyr_3: 'projectile_chr_cetsyr_talent_s3',
  });
  assert.equal(moteProjectiles(IDX, IDX.units.char_other), null, 'no orbiting projectile: nothing to draw');
});

test('MoteFx: n loops of the talent\'s effect, the S3 one while S3 is on, the outfit\'s twin', () => {
  const w = fakeWiring();
  const m = new MoteFx(w);
  const v = view({ info: { model: 'char_4134_cetsyr@epoque#50' } });
  w.skills.units.set(7, { skillId: 'skchr_cetsyr_3' });
  m.sync([v]);
  assert.equal(v.officialMotes, true, 'the sprite ring gives way');
  assert.equal(w.spawned.length, 3);
  assert.ok(w.spawned.every((h) => h.key === 'cetsyr_trail_01_epoque#50' && h.opts.loop));
  // S3 on: the motes are fired again with its projectile
  v.skillOn = true;
  w.ofx.time = 0.5;
  m.sync([v]);
  assert.ok(w.spawned.slice(0, 3).every((h) => h.stopped), 'the talent\'s motes stop');
  const s3 = w.spawned.slice(3);
  assert.equal(s3.length, 3);
  assert.ok(s3.every((h) => h.key === 'cetsyr_skill_03_trail_01_epoque#50'));
  // one mote taken (b.snap motes drops): one loop stops
  v.motes = { n: 2, wide: 0 };
  m.sync([v]);
  assert.equal(s3.filter((h) => h.stopped).length, 1);
  // gone: everything stops, the mark goes
  v.motes = null;
  m.sync([v]);
  assert.ok(s3.every((h) => h.stopped));
  assert.equal(v.officialMotes, false);
});

test('MoteFx: a flat circle at z 0 around her, facing her (RotateAroundMovement)', () => {
  const w = fakeWiring();
  const m = new MoteFx(w);
  const v = view();
  m.sync([v]);
  const fx = { anchor: [0, 0, 0], yaw: 0 };
  const c = [v.x - 10, v.y - 9];
  for (const h of w.spawned) {
    h.opts.track(fx);
    assert.equal(fx.anchor[2], 0, 'the battle frame\'s z 0, not her tile\'s height');
    const d = Math.hypot(fx.anchor[0] - c[0], fx.anchor[1] - c[1]);
    assert.ok(Math.abs(d - MOTE_ORBIT_TILES.normal) < 1e-9, 'at the orbit radius');
    const toHer = Math.atan2(c[1] - fx.anchor[1], c[0] - fx.anchor[0]);
    assert.ok(Math.abs(Math.atan2(Math.sin(fx.yaw - toHer), Math.cos(fx.yaw - toHer))) < 1e-9, 'turned toward her');
  }
  // official effects off: nothing, the sprite ring draws
  w.ofx.active = false;
  m.sync([v]);
  assert.ok(w.spawned.every((h) => h.stopped));
  assert.equal(v.officialMotes, false);
});
