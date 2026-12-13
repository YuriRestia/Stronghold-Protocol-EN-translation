// test/render/vfx-projectile-body.test.js — (fork, 2026-12-13) a projectile's own art: the older projectiles draw a
// SpriteRenderer `Body` on the projectile prefab itself instead of a flying effect (流星's projectile_arrow: no
// `_mainEffect`, its Body sprite projectile_arrow_new, turned 90° about z, scale 0.4) [src: official CN
// [uc]projectiles.ab]. tools/local-extract/fx.py exports such a prefab as a descriptor under the projectile's key
// (index.json projectiles[k].body) with the sprite's FullRect quad as a mesh; the runtime draws it as a mesh, keeps it
// for as long as the shot flies and turns it as the client turns the projectile (MapUtil.FaceToWithCameraForward:
// Quaternion.LookRotation(camera forward, direction)). Before, her arrow flew invisible.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';
import { projectileParts, faceCameraRotation } from '../../public/js/render/vfx/flight.js';
import { familyOf } from '../../public/js/render/vfx/materials.js';
import { FAMILIES } from '../../public/js/render/vfx/glsl.js';
import { FX_BINDINGS, bindingEffects } from '../../public/js/render/vfx/skills.js';

const SPRITE_MAT = (tex) => ({
  name: 'sprites_default', shader: 'Torappu/UI/Sprites/Default',
  passes: [{ blend: ['One', 'OneMinusSrcAlpha', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'LessEqual', zWrite: false, cull: 'Off', colorMask: 15 }],
  queue: 'Transparent', keywords: [], floats: {}, colors: { _Color: [1, 1, 1, 1], _RendererColor: [1, 1, 1, 1] },
  textures: { _MainTex: { tex, st: [1, 1, 0, 0] } },
});

/** projectile_arrow as fx.py writes it (the root's projectile behaviours, the Body node's sprite renderer). */
function arrowDesc() {
  const nodes = [
    { id: 0, name: 'projectile_arrow', parent: null, children: [1], active: true, pos: [-3.3612, -3.71515, -9.28027], rot: [0, 0, 0, 1], scale: [1, 1, 1],
      behaviours: [{ class: 'SimpleProjectile', enabled: true, fields: { _mainEffect: '', _lifeTimeType: 1, _lifeTime: 5 } },
        { class: 'ParacurveMovement', enabled: true, fields: { _rotateToTarget: 1 } },
        { class: 'EffectBehaviour', enabled: true, fields: { _effectsWhenHit: ['common_hit_01'] } }] },
    { id: 1, name: 'Body', parent: 0, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0.707107, 0.707107], scale: [0.4, 0.4, 0.4],
      spriteRenderer: { m_Enabled: true, m_SortingLayer: 0, m_SortingOrder: 0, materials: [1], m_Color: [1, 1, 1, 1],
        sprite: { name: 'projectile_arrow_new', texture: 'projectile_arrow_new-t', mesh: 'projectile_arrow_new-m', pixelsToUnits: 100, pivot: [0.5, 0.5], size: [128, 128] } } },
  ];
  return { format: 'fx-prefab', version: 1, key: 'projectile_arrow', nodes, materials: [SPRITE_MAT(null), SPRITE_MAT('projectile_arrow_new-t')],
    clips: [], textures: ['projectile_arrow_new-t'], meshes: ['projectile_arrow_new-m'], refs: [], stats: {} };
}

/** q · v (a unit quaternion [x, y, z, w] turning v). */
function turn(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
const close = (a, b, eps = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) < eps);

describe('official effects: a projectile\'s own sprite body', () => {
  test('its sprite renderer compiles to a mesh draw of the sprite quad with the sprite material', () => {
    const def = compileEffect(arrowDesc());
    assert.equal(def.mesh[1]?.mesh, 'projectile_arrow_new-m');
    assert.deepEqual(def.mesh[1]?.mats, [1]);
    assert.equal(def.mesh[1]?.enabled, true);
    assert.equal(def.body, true);
  });
  test('it lives until the flight stops it (a projectile prefab loops)', () => {
    const def = compileEffect(arrowDesc());
    assert.equal(def.isLoop, true);
    const fx = new Effect(def, { seed: 1 });
    for (let i = 0; i < 90; i++) fx.update(1 / 30);
    assert.equal(fx.done, false, 'still flying after 3 s');
    fx.kill();
    assert.equal(fx.done, true);
  });
  test('an effect prefab without a projectile class keeps its own life', () => {
    const d = arrowDesc();
    d.nodes[0].behaviours = [];
    assert.equal(compileEffect(d).body, false);
  });
  test('the sprite material draws with the sprite family', () => {
    assert.equal(familyOf('Torappu/UI/Sprites/Default').family, 'sprite');
    assert.ok(FAMILIES.sprite && /u_RendererColor/.test(FAMILIES.sprite.src()));
  });
  test('projectileParts names the body beside the flying effect', () => {
    const arrow = { main: null, body: 'projectile_arrow', behaviours: [{ class: 'SimpleProjectile', fields: { _mainEffect: '', _lifeTimeType: 1, _lifeTime: 5 } }] };
    const p = projectileParts(arrow);
    assert.equal(p.main, null);
    assert.equal(p.body, 'projectile_arrow');
    const s2 = { main: 'shotst_skill_02_trail', body: 'projectile_shotst_s2', behaviours: [{ class: 'SimpleProjectile', fields: { _mainEffect: 'shotst_skill_02_trail' } }] };
    assert.deepEqual([projectileParts(s2).main, projectileParts(s2).body], ['shotst_skill_02_trail', 'projectile_shotst_s2']);
    assert.equal('body' in projectileParts({ main: 'x', behaviours: [] }), false, 'no body: the parts keep their old shape');
  });
  test('流星 S2\'s volley flies her skill\'s projectile from her to each target, its art preloaded', () => {
    const b = FX_BINDINGS.skchr_shotst_2?.volley;
    assert.deepEqual(b?.fan, { projectile: 'projectile_shotst_s2', from: 'id', to: 'targets' });
    const idx = { projectiles: { projectile_shotst_s2: { main: 'shotst_skill_02_trail', body: 'projectile_shotst_s2', effects: ['shotst_skill_02_trail'] } } };
    assert.deepEqual(bindingEffects(idx, b).sort(), ['projectile_shotst_s2', 'shotst_skill_02_trail']);
  });
  test('faceCameraRotation: local +z the camera forward, local +y the flight made square to it', () => {
    const tl = 30 * Math.PI / 180, f = [0, Math.sin(tl), Math.cos(tl)];
    // flying right along the board: +y turns onto +x, +z onto the camera's forward
    const q = faceCameraRotation(f, [1, 0, 0], [0, 0, 0, 1]);
    assert.ok(close(turn(q, [0, 1, 0]), [1, 0, 0]), `up ${turn(q, [0, 1, 0])}`);
    assert.ok(close(turn(q, [0, 0, 1]), f), `forward ${turn(q, [0, 0, 1])}`);
    // flying up the board (+y): +y is the part of +y square to the camera's forward
    const q2 = faceCameraRotation(f, [0, 1, 0], [0, 0, 0, 1]);
    const up = turn(q2, [0, 1, 0]);
    assert.ok(Math.abs(up[0]) < 1e-6 && up[1] > 0 && Math.abs(up[0] * f[0] + up[1] * f[1] + up[2] * f[2]) < 1e-6);
    // a direction along the camera's forward keeps the rotation it had
    const keep = [0.1, 0.2, 0.3, 0.927];
    assert.deepEqual(faceCameraRotation(f, f.slice(), keep.slice()), keep);
  });
});
