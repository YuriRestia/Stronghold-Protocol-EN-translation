// SkillSpec castIf (upstream round 108, its design §37.507):a skill's own cast condition, the client prefab's SkillTrigger
// that a MANUAL skill flagged `_useTriggerInManualMode` meets before any cast. The strategy's rule only says when to try;
// these skills still wait for a target their trigger's selector accepts (陈 S3, 艾丽妮 S2: ground only; 赤刃明霄陈 S2,
// 艾丽妮 S3: ground or air). Upstream's test (test/kits/r108-cast-if.test.js) runs on Season 3 data, which this fork
// does not ship; this one runs the same cases on the default data's 自选 picks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const WALK = enemyRec({ key: 'enemy_walk', motion: 'WALK', hp: 1e9, def: 0, res: 0, speed: 0, atk: 0 });
const FLY = enemyRec({ key: 'enemy_fly', motion: 'FLY', hp: 1e9, def: 0, res: 0, speed: 0, atk: 0 });

/** One 自选 6★ on [10, 5] (facing right) with `foe` (null / 'ground' / 'flyer') on [10, 6]. */
function field(charId, skillIndex, foe) {
  const h = makeBattle({
    autoFinish: false, timeLimit: 60, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 },
    defs: { enemies: { enemy_walk: WALK, enemy_fly: FLY } },
    units: [{ uid: 1, row: 10, col: 5, elite: true, diy: { slot: 'chess_char_6_diy1_a', charId, skillIndex, uniEquipId: null } }],
  });
  h.step();
  if (foe === 'ground') h.spawn('enemy_walk', { pos: [10, 6] });
  if (foe === 'flyer') h.spawn('enemy_fly', { pos: [10, 6] });
  return { h, u: h.unit(1) };
}

// [label, charId, skill index, its skill id, a flyer alone opens it — the trigger selector's `_targetMotion` 3]
const CASES = [
  ['陈 S3', 'char_010_chen', 2, 'skchr_chen_3', false],
  ['赤刃明霄陈 S2', 'char_1050_chen3', 1, 'skchr_chen3_2', true],
  ['艾丽妮 S2', 'char_4009_irene', 1, 'skchr_irene_2', false],
  ['艾丽妮 S3', 'char_4009_irene', 2, 'skchr_irene_3', true],
];

for (const [label, charId, idx, skillId, flyerOpens] of CASES) {
  test(`${label}: waits for a target its trigger accepts — with nobody there no cast, SP and charge kept`, () => {
    for (const foe of [null, 'flyer', 'ground']) {
      const { h, u } = field(charId, idx, foe);
      assert.equal(u.skill.id, skillId);
      u.skill.gainSp(999);
      const sp = u.skill.sp, charges = u.skill.charges;
      h.run(3);
      const cast = foe === 'ground' || (foe === 'flyer' && flyerOpens);
      assert.equal(u.skill.activations > 0, cast, `${foe ?? 'nobody'} in range: cast ${cast}`);
      if (!cast) {
        assert.equal(u.skill.sp, sp, 'SP kept');
        assert.equal(u.skill.charges, charges, 'charge kept');
        assert.equal(u.skill.activate('manual'), false, 'a direct activate() is refused too');
        assert.equal(u.skill.activations, 0);
      }
      assert.deepEqual(h.b.errors, []);
    }
  });
}

test('陈 S3: a ground enemy walking into the x-1 later gets the charge kept for it', () => {
  const { h, u } = field('char_010_chen', 2, null);
  u.skill.gainSp(999);
  h.run(3);
  assert.equal(u.skill.activations, 0, 'nobody to cut: waits');
  h.spawn('enemy_walk', { pos: [10, 6] });
  h.run(0.5);
  assert.equal(u.skill.activations, 1, 'cast once a ground enemy is in the x-1');
  assert.ok(u.skill.active, 'the slashes run');
});
