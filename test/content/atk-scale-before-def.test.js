// 「攻击力提升至 / 当次攻击的攻击力」is an attack-scale on dmg.amount (before DEF).
// A physical hit into DEF 80 separates that reading from a post-mitigation dmg.mul.
// (fork) Ported from upstream: the cases for operators in our default data. Upstream's 第一期 (act1autochess) cases, its
// 规程 (Season 3) operator / enemy cases and the Season 3 动能 crossbow items are left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { mitigate } from '../../server/sim/attack/calculation.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const DEFAULT = getData({ log: QUIET });

const DEF = 80;
const AMT = 100;

function skillIndex(data, id, skillId) {
  const s = (data.chess[id].skills || []).find((x) => x && x.skillId === skillId);
  if (!s || s.index == null) throw new Error(`${id} has no ${skillId}`);
  return s.index;
}

function use(t, data) {
  setGameData(data);
  t.after(() => setGameData(null));
}

function forceProc(h) {
  const orig = h.b.rng;
  h.b.rng = Object.assign(() => 0, orig, { chance() { return true; } });
}

/** HP removed by one physical attack of `AMT` (the two readings differ only against DEF). */
function strike(h, source, enemy) {
  const before = enemy.hp;
  h.b.dealDamage(source, enemy, { amount: AMT, type: 'phys', isAttack: true });
  return before - enemy.hp;
}

function assertPreDef(label, dealt, scale) {
  assert.equal(typeof scale, 'number', `${label}: scale`);
  assert.ok(scale > 1, `${label}: scale ${scale} does not separate the readings`);
  const want = mitigate(AMT * scale, 'phys', { def: DEF });
  const wrong = mitigate(AMT, 'phys', { def: DEF }) * scale;
  assert.ok(Math.abs(want - wrong) > 1, `${label}: pre ${want} vs post ${wrong}`);
  assert.ok(Math.abs(dealt - want) < 1e-6, `${label}: dealt ${dealt}, pre-DEF ${want}, post-mitigation ${wrong}`);
}

function armorRec(opts = {}) {
  // enemyRec hardcodes tags: []. Defs are frozen, so the drone tag has to be on the record.
  const rec = enemyRec({ key: 'armor', hp: 1e6, def: DEF, speed: 0, atk: 0, ...(opts.enemy || {}) });
  if (opts.tags) rec.tags = opts.tags;
  return rec;
}

function field(data, id, opts = {}) {
  const rec = data.chess[id];
  const src = {
    ...data,
    chess: { ...data.chess, [id]: { ...rec, garrisonIds: [] } },
    enemies: {
      ...data.enemies,
      armor: armorRec(opts),
    },
  };
  const h = makeBattle({
    data: new DataSource(src),
    seed: 1, autoFinish: false, timeLimit: 12,
    units: [{
      uid: 1, chessId: id, row: 10, col: 4,
      ...(opts.skillIndex == null ? {} : { skillIndex: opts.skillIndex }),
    }],
  });
  h.step();
  const unit = h.unit(1);
  const enemy = h.spawn('armor', { pos: [10, 5] });
  return { h, unit, enemy };
}

function finish(h) {
  assert.deepEqual(h.b.errors.map((e) => `${e.label} ${e.message}`), []);
}

test('寒芒克洛丝 中的: atk_scale is this attack\'s ATK, before DEF', (t) => {
  use(t, DEFAULT);
  const id = 'chess_char_4_06_a';
  const { h, unit, enemy } = field(DEFAULT, id);
  forceProc(h);
  const scale = unit.def.talents[0].bb.atk_scale;
  assertPreDef('kroos2', strike(h, unit, enemy), scale);
  finish(h);
});

test('风笛 精密填弹: the boosted attack\'s ATK is raised before DEF', (t) => {
  use(t, DEFAULT);
  const { h, unit, enemy } = field(DEFAULT, 'chess_char_4_07_a');
  unit.mem.bpBoost = true;
  const scale = unit.def.talents[0].bb.atk_scale;
  assertPreDef('bpipe', strike(h, unit, enemy), scale);
  finish(h);
});

test('歌蕾蒂娅 弱肉强食: ATK vs light enemies is raised before DEF', (t) => {
  use(t, DEFAULT);
  const { h, unit, enemy } = field(DEFAULT, 'chess_char_4_12_a');
  assert.ok(enemy.s.massLevel <= unit.def.talents[1].bb.value);
  const scale = unit.def.talents[1].bb.atk_scale;
  assertPreDef('glady', strike(h, unit, enemy), scale);
  finish(h);
});

test('佩佩 module: splash-count ATK scale is applied before DEF', (t) => {
  use(t, DEFAULT);
  const { h, unit, enemy } = field(DEFAULT, 'chess_char_6_06_b');
  unit.mem.pepeBoost = true;
  const scale = unit.def.traitBb.atk_scale_e;
  assertPreDef('pepe', strike(h, unit, enemy), scale);
  finish(h);
});

test('瑕光 仁慈: ATK against a sleeper is raised before DEF', (t) => {
  use(t, DEFAULT);
  const { h, unit, enemy } = field(DEFAULT, 'chess_char_3_12_a');
  assert.equal(unit.profile.hitSleep, true);
  enemy.s.flags.sleep = true;
  const scale = unit.def.talents[1].bb.atk_scale;
  assertPreDef('blemsh', strike(h, unit, enemy), scale);
  finish(h);
});

test('伺夜 S2: the wolf\'s gifted attack ATK is raised before DEF', (t) => {
  use(t, DEFAULT);
  const id = 'chess_char_3_19_a';
  const { h, unit, enemy } = field(DEFAULT, id, { skillIndex: skillIndex(DEFAULT, id, 'skchr_vigil_2') });
  assert.equal(unit.skill.id, 'skchr_vigil_2');
  const wolf = unit.trait.reinforcement;
  assert.ok(wolf?.alive, 'the pack is on the field');
  const scale = unit.skill.bb['vigil_wolf_s_2.atk_scale'];
  wolf.mem.vigilGiftOn = { scale, paid: false };
  assertPreDef('vigil', strike(h, wolf, enemy), scale);
  finish(h);
});

test('百炼嘉维尔 t4: ATK against a blocked enemy is raised before DEF', (t) => {
  use(t, DEFAULT);
  const { h, unit, enemy } = field(DEFAULT, 'chess_char_4_23_b');
  enemy.blockedBy = unit;
  const scale = unit.def.traitBb.atk_scale;
  assertPreDef('gvial2', strike(h, unit, enemy), scale);
  finish(h);
});
