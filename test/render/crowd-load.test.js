// test/render/crowd-load.test.js — (fork) the adaptive load level (render/crowd.js stepLoad, render/app.js adaptLoad;
// user-approved timings of 2026-11-15, after Dev 44's Grand Alliance measurement): it ignores a battle's loading frames,
// needs 3 s of slow frames to step up and 2 s of calm frames to step down, and starts again at 0 every battle. (fork,
// 2026-12-12) It no longer switches units to impostors (render/spinegpu.js draws them all): the procedural particles
// read it (render/fx/particles.js).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LOAD_MAX, LOAD_GRACE_S, LOAD_UP_S, LOAD_DOWN_S, createLoadMeter, startBattleLoad, stepLoad } from '../../public/js/render/crowd.js';

const FPS = 60;
/** Feed `secs` seconds of frames at `workMs` (a field with `busy` units) and return the level after each step. */
function feed(m, secs, workMs, busy = true) {
  const steps = [];
  for (let i = 0; i < Math.round(secs * FPS); i++) { const s = stepLoad(m, 1 / FPS, workMs, busy); if (s) steps.push(m.level); }
  return steps;
}

describe('load level timings (render/crowd.js stepLoad)', () => {
  test('the user-approved values', () => {
    assert.deepEqual([LOAD_GRACE_S, LOAD_UP_S, LOAD_DOWN_S, LOAD_MAX], [3, 3, 2, 3]);
  });

  test('a battle\'s loading frames never step the level up', () => {
    const m = createLoadMeter();
    startBattleLoad(m);
    assert.deepEqual(feed(m, LOAD_GRACE_S - 0.05, 30), [], '3 s of 30 ms loading frames: still level 0');
    assert.equal(m.level, 0);
    assert.equal(m.slowFor, 0, 'the grace period does not count toward a step');
  });

  test('stepping up needs 3 s of slow frames; a shorter spell or a calm frame in between does not', () => {
    const m = createLoadMeter();               // no battle start seen: no grace
    assert.deepEqual(feed(m, 2.5, 22), [], '2.5 s slow (the old rule stepped up after 1 s)');
    feed(m, 0.1, 10);                          // one calm moment resets the spell
    assert.deepEqual(feed(m, 2.9, 22), []);
    assert.deepEqual(feed(m, 0.2, 22), [1], '2.9 + 0.2 s = 3.1 s in a row: level 1');
  });

  test('stepping down takes 2 s of calm frames per level, whatever the level', () => {
    const m = createLoadMeter();
    feed(m, 3.1 * 3, 25);
    assert.equal(m.level, 3);
    assert.deepEqual(feed(m, 1.9, 10), [], 'not before 2 s');
    assert.deepEqual(feed(m, 0.2, 10), [2], '2 s at level 3 (was 18 s)');
    assert.deepEqual(feed(m, 4.2, 10), [1, 0], 'then 2 s per level (was 12 s + 6 s)');
  });

  test('every battle starts again at level 0 (it never reset before)', () => {
    const m = createLoadMeter();
    feed(m, 3.1 * 2, 25);
    assert.equal(m.level, 2);
    startBattleLoad(m);
    assert.equal(m.level, 0);
    assert.deepEqual([m.slowFor, m.fastFor, m.battleFor], [0, 0, 0]);
  });

  test('Dev 44\'s round-12 runs (per-second workMs as measured) no longer step up', () => {
    // [src: I:/ClaudeCrew/proofs/dev-44/ga-impostor-clean-c12{a,b,c}.csv workMs] — each second's mean, seconds 1–8; the
    // old rule stepped up in all three runs (0→1 at 1.2–1.4 s, run b to level 3 by 5.3 s)
    const runs = {
      a: [26.67, 18.08, 17.43, 21.23, 21.08, 9.9, 6.75, 5.6],
      b: [26.39, 15.74, 19.97, 21.31, 24.41, 15.18, 11.66, 12.25],
      c: [23.83, 12.3, 15.58, 15.18, 17.03, 9.66, 14.44, 10.72],
    };
    for (const [run, secs] of Object.entries(runs)) {
      const m = createLoadMeter();
      startBattleLoad(m);
      const steps = secs.flatMap((w) => feed(m, 1, w));
      assert.deepEqual(steps, [], `run ${run}`);
    }
  });
});

test('the impostor rules and 设置「简化单位动画」 are gone (render/crowd.js exports the load meter only)', async () => {
  const crowd = await import('../../public/js/render/crowd.js');
  for (const name of ['impostorBase', 'impostorInterval', 'crowdIntervals', 'loadFloor', 'SPRITE_ANIM_MODES', 'IMPOSTOR_BASE', 'ROOMY_HIGH']) {
    assert.equal(crowd[name], undefined, name);
  }
  const { sanitizeSettings, DEFAULT_SETTINGS } = await import('../../public/js/ui/gameLogic/settings.js');
  assert.equal('spriteAnim' in DEFAULT_SETTINGS, false);
  assert.equal('spriteAnim' in sanitizeSettings({ spriteAnim: 'quality' }), false, 'a stored value from before is dropped');
});
