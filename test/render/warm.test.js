// test/render/warm.test.js — render/warm.js ModelWarmer (a battle's models readied before they spawn) and
// battle/runner.js rosterOf (the enemies a battle spec spawns), against fake assets: one file load at a time, one piece
// of work per step, every hold released on clear, spare actors handed out once and destroyed when unused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelWarmer, SPARE_MAX } from '../../public/js/render/warm.js';
import { rosterOf } from '../../public/js/battle/runner.js';

const tick = () => new Promise((r) => setImmediate(r));

function fakeAssets() {
  const held = new Map(), loads = [];
  const datas = new Map();
  return {
    held, loads,
    spineEntry: (id, o) => (id === 'none' ? null : { skel: `/s/${id}${o?.back ? '_b' : ''}.skel` }),
    spine: {
      acquire(entry) {
        loads.push(entry.skel);
        held.set(entry.skel, (held.get(entry.skel) || 0) + 1);
        if (!datas.has(entry.skel)) datas.set(entry.skel, { skel: entry.skel, animations: [] });
        return Promise.resolve(datas.get(entry.skel));
      },
      release(entry) { held.set(entry.skel, held.get(entry.skel) - 1); },
    },
  };
}

function setup() {
  const assets = fakeAssets();
  const gpu = { warmed: [], unwarmed: [], warm(d) { this.warmed.push(d.skel); return true; }, unwarm(d) { this.unwarmed.push(d.skel); } };
  const built = [];
  const w = new ModelWarmer({
    assets, spineGpu: gpu, lookupModel: (k) => k.replace('enemy_', 'model_'),
    makeActor: (d) => { const a = { d, destroyed: false, destroy() { this.destroyed = true; } }; built.push(a); return a; },
  });
  return { assets, gpu, built, w };
}

async function run(w, steps) { for (let i = 0; i < steps; i++) { w.step(); await tick(); } }

test('models load one at a time, are readied (GPU tables) and get their spare actors, one piece per step', async () => {
  const { assets, gpu, built, w } = setup();
  w.want([['enemy_a', 1], ['enemy_b', 5], ['none', 1]]);
  w.step(); await tick();
  assert.deepEqual(assets.loads, ['/s/model_a.skel'], 'the first file only');
  w.step(); await tick();   // a readied; nothing else in this step
  assert.deepEqual(gpu.warmed, ['/s/model_a.skel']);
  assert.equal(built.length, 0);
  await run(w, 10);
  assert.deepEqual(assets.loads, ['/s/model_a.skel', '/s/model_b.skel'], 'each file once, the unknown model skipped');
  assert.equal(built.filter((a) => a.d.skel === '/s/model_a.skel').length, 1);
  assert.equal(built.filter((a) => a.d.skel === '/s/model_b.skel').length, SPARE_MAX, 'spares capped');
  assert.equal(w.pending(), 0);
});

test('a spare is handed out once; clear releases every hold and destroys the unused spares', async () => {
  const { assets, gpu, built, w } = setup();
  w.want([['enemy_a', 2]]);
  w.want([['enemy_a', 2]]);   // asked again (the pen, then the battle's roster): no second load
  await run(w, 8);
  assert.equal(assets.loads.length, 1);
  const data = built[0].d;
  const a1 = w.take(data), a2 = w.take(data);
  assert.ok(a1 && a2 && a1 !== a2);
  assert.equal(w.take(data), null, 'no third');
  await run(w, 3);
  assert.equal(built.length, 2, 'a taken spare is not rebuilt beyond the count wanted');
  w.want([['enemy_c', 1]]);
  await run(w, 4);
  w.clear();
  assert.ok([...assets.held.values()].every((n) => n === 0), 'every acquire released');
  assert.deepEqual(gpu.unwarmed.sort(), ['/s/model_a.skel', '/s/model_c.skel']);
  assert.equal(built.find((a) => a.d.skel === '/s/model_c.skel').destroyed, true, 'the unused spare destroyed');
  assert.equal(a1.destroyed, false, 'a spare in use is the unit\'s');
});

test('a load that lands after clear is released at once', async () => {
  const { assets, w } = setup();
  w.want([['enemy_a', 1]]);
  w.step();          // the load starts
  w.clear();         // the battle ends before it lands
  await tick(); await tick();
  assert.equal(assets.held.get('/s/model_a.skel'), 0);
  await run(w, 3);
  assert.equal(w.models.size, 0);
});

test('switched off (no assets): nothing is loaded or held', async () => {
  const w = new ModelWarmer({ assets: null, makeActor: () => ({}) });
  w.want([['enemy_a', 1]]);
  await run(w, 3);
  w.clear();
  assert.equal(w.pending(), 0);
});

test('role clips queued for baking: an unset role and the skill slots list never reach findAnimation as a non-name', async () => {
  // pixi-spine's findAnimation throws on a null name: thrown inside frameBody it stopped every frame (GA relay, 4K)
  const asked = [];
  const data = { skel: '/s/model_a.skel', bones: [], findAnimation(n) { if (n == null) throw new Error('animationName cannot be null.'); asked.push(n); return null; } };
  const anims = { idle: 'Idle', move: 'Move', skill: null, skills: ['Skill_1', null], die: 'Die' };
  const assets = {
    spineEntry: () => ({ skel: '/s/model_a.skel', anims }),
    spine: { acquire: () => Promise.resolve(data), release() {} },
  };
  class Skel {}
  const w = new ModelWarmer({
    assets, spineGpu: { bakeOn: true, warm: () => true, unwarm() {} }, lookupModel: (k) => k,
    makeActor: () => ({ spine: { skeleton: new Skel() }, destroy() {} }),
  });
  w.want([['enemy_a', 1]]);
  await run(w, 4);
  assert.deepEqual(asked.sort(), ['Die', 'Idle', 'Move', 'Skill_1']);
  w.clear();
});

test('rosterOf: each enemy once with its count, in first-spawn order, capped', () => {
  const spec = { spawns: [
    { time: 5, enemyKey: 'enemy_b', count: 2 }, { time: 1, enemyKey: 'enemy_a' }, { time: 6, enemyKey: 'enemy_b' }, { time: 2, enemyKey: null },
  ] };
  assert.deepEqual(rosterOf(spec), [['enemy_a', 1], ['enemy_b', 3]]);
  assert.deepEqual(rosterOf(spec, 1), [['enemy_a', 1]]);
  assert.deepEqual(rosterOf({}), []);
});
