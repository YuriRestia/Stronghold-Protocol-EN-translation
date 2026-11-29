// (fork) A standing piece of an effect built in code is drawn in the units' painter order at its place on the floor
// (a mesh renderer's `depthAt`, render/vfx/effect.js; render/vfx/system.js depthSorted): in front of the units behind
// it, behind the units in front of it. Without the units' layer (the effect viewer) it is drawn over the units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';
import { cameraBasis } from '../../public/js/render/vfx/geom.js';
import { OfficialFx } from '../../public/js/render/vfx/system.js';

const material = { name: 'rock', shader: 'Torappu/Particles/AlphaBlend', queue: 'Transparent',
  passes: [{ blend: ['SrcAlpha', 'OneMinusSrcAlpha'], zTest: 'Disabled', zWrite: false, cull: 'Off' }], floats: {}, colors: {}, textures: {} };
// a card standing a little off the floor's plane (a mesh with no depth of its own, near the floor, is a floor decal)
const mesh = { positions: [-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, -0.15, 0.5, 1, -0.15], uv0: [0, 0, 1, 0, 0, 1, 1, 1], submeshes: [[0, 3, 1, 3, 0, 2]] };
const lib = { mesh: () => mesh };
function fixture() {
  const node = (name, parent, pos = [0, 0, 0]) => ({ name, parent, pos, active: true, rot: [0, 0, 0, 1], scale: [1, 1, 1], children: [] });
  const nodes = [node('landing', null), node('far', 0, [0, 2, 0]), node('near', 0, [0, -2, 0]), node('decal', 0), node('flying', 0, [0, 0, -1])];
  const mr = (order, extra = {}) => ({ m_Enabled: true, m_SortingLayer: 0, m_SortingOrder: order, materials: [0], ...extra });
  // (the standing pieces have a material of their own: neighbours of one material are merged into one draw)
  nodes[1].meshFilter = 'card'; nodes[1].meshRenderer = mr(11, { depthAt: [0, 2], materials: [1] });
  nodes[2].meshFilter = 'card'; nodes[2].meshRenderer = mr(11, { depthAt: [0, -2], materials: [1] });
  nodes[3].meshFilter = 'card'; nodes[3].meshRenderer = mr(-1);
  nodes[4].meshFilter = 'card'; nodes[4].meshRenderer = mr(5);
  return { key: 'sk_test_landing', root: 0, nodes, materials: [material, { ...material, name: 'piece' }], textures: [], meshes: [] };
}

class Container {
  constructor(name = '') { this.name = name; this.children = []; this.parent = null; this.destroyed = false; this.zIndex = 0; this.sorted = 0; }
  addChild(child) { this.children.push(child); child.parent = this; }
  sortChildren() { this.children.sort((a, b) => a.zIndex - b.zIndex); this.sorted++; }
  destroy() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; this.destroyed = true; }
}

test('a mesh with depthAt carries its floor point through the root and is not a floor decal', () => {
  const def = compileEffect(fixture(), lib), fx = new Effect(def, { lib, seed: 1 });
  fx.update(1 / 30);
  const rows = new Map();
  fx.gather(cameraBasis(30, [0, -5, -8], 720, 0.7), (e) => rows.set(def.nodes[e.node].name, e));
  assert.deepEqual(rows.get('far').depthAt, [0, 2]);
  assert.deepEqual(rows.get('near').depthAt, [0, -2]);
  assert.equal(rows.get('far').ground, false);
  assert.equal(rows.get('decal').depthAt, undefined);
  assert.equal(rows.get('decal').ground, true, 'a negative order still draws under the units');
  assert.equal(rows.get('flying').depthAt, undefined);
});

test('depth-sorted pieces draw between the units by their place on the floor; their containers go with the effect', () => {
  const cam = { tilt: 30, cx: 360, cy: 240, scale: 40, dist: 20, position: () => ({ x: 10, y: -5, z: 8 }) };
  const units = new Container('units');
  // a unit's key: farther up the field (greater y) sorts earlier — as render/units.js unitDepthKey does
  const depthKey = (x, y) => -y * 50;
  const ofx = new OfficialFx({ P: { Container }, lib: { ...lib, available: true }, cam: () => cam, tier: 'full', depthLayer: units, depthKey });
  const renderer = { screen: { width: 720, height: 480 }, batch: { flush() {} } };
  const drawn = [];
  ofx.glr = { upload() {}, draw(items) { for (const e of items) drawn.push(e.effect.def.nodes[e.node].name); } };
  // a unit standing where the effect is (the Unity frame's origin is field (10, 9))
  const unit = new Container('unit'); unit.zIndex = depthKey(10, 9); unit._render = () => drawn.push('unit'); units.addChild(unit);
  const fx = new Effect(compileEffect(fixture(), lib), { lib, seed: 1 });
  fx.update(1 / 30); ofx.effects.push(fx);
  ofx.ground._render(renderer);
  assert.ok(units.sorted > 0, 'a new depth container is sorted into the layer in the frame it is made');
  for (const child of [...units.children]) child._render(renderer);
  ofx.over._render(renderer);
  assert.deepEqual(drawn, ['decal', 'far', 'unit', 'near', 'flying']);
  assert.equal(ofx.depthSorted.size, 2);
  assert.equal(ofx.items.over.some((e) => e.depthAt), false);
  // the effect ends: after a few frames with nothing drawn at those depths, their containers are gone
  fx.kill();
  for (let i = 0; i < 6; i++) { ofx.update(1 / 30); ofx.frameNo++; }
  assert.equal(ofx.depthSorted.size, 0);
  assert.deepEqual(units.children.map((c) => c.name), ['unit']);
  ofx.clear();
});

test('without the units\' layer a depth-sorted piece is drawn over the units', () => {
  const cam = { tilt: 30, cx: 360, cy: 240, scale: 40, dist: 20, position: () => ({ x: 10, y: -5, z: 8 }) };
  const ofx = new OfficialFx({ P: { Container }, lib: { ...lib, available: true }, cam: () => cam, tier: 'full' });
  const renderer = { screen: { width: 720, height: 480 }, batch: { flush() {} } };
  ofx.glr = { upload() {}, draw() {} };
  const fx = new Effect(compileEffect(fixture(), lib), { lib, seed: 1 });
  fx.update(1 / 30); ofx.effects.push(fx);
  ofx.ground._render(renderer);
  assert.equal(ofx.depthSorted.size, 0);
  assert.equal(ofx.items.over.some((e) => e.depthAt), true);
  assert.equal(ofx.items.ground.some((e) => e.depthAt), false);
  ofx.clear();
});
