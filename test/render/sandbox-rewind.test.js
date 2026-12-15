import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRewindTape } from '../../public/dev/sandbox-rewind.js';

test('createRewindTape: records snapshots, retrieves spawns across death, and truncates cleanly', () => {
  const tape = createRewindTape({ maxFrames: 5 });
  tape.reset({
    units: [
      { id: 1, kind: 'op', side: 'ally', defId: 'chess_char_5_03_b', ownerId: 's1' },
    ],
  });
  assert.deepEqual(tape.bounds(), { minTick: null, maxTick: null, count: 0 });
  assert.equal(tape.has(1), false);

  tape.recordEvents({ gt: 0.1, ev: [['spawn', { id: 2, kind: 'enemy', side: 'enemy', defId: 'enemy_1007_slime' }]] });
  tape.recordSnap({ gt: 1 / 30, units: [[1, 10, 4, 1000, 1000, 0, 30, 0, 'idle']] }, { totals: { dmg: 0, heal: 0, taken: 0, stacks: 0 }, rows: [], other: [], byBond: [] });
  tape.recordSnap({ gt: 3 / 30, units: [[1, 10, 4, 900, 1000, 1, 30, 0, 'idle'], [2, 8, 4, 500, 500, 0, 0, 0, 'move']] }, { totals: { dmg: 120, heal: 0, taken: 100, stacks: 0 }, rows: [], other: [], byBond: [] });
  tape.recordSnap({ gt: 4 / 30, units: [[1, 10, 4, 900, 1000, 2, 30, 0, 'idle']] }, { totals: { dmg: 620, heal: 0, taken: 100, stacks: 0 }, rows: [], other: [], byBond: [] });

  assert.deepEqual(tape.bounds(), { minTick: 1, maxTick: 4, count: 3 });
  assert.equal(tape.has(3), true);
  assert.equal(tape.has(5), false);

  // Lookup at tick 3 after enemy #2 died at tick 4 still restores enemy #2's spawn metadata!
  const hit = tape.at(3);
  assert.equal(hit.frame.tick, 3);
  assert.equal(hit.prevFrame.tick, 1);
  assert.deepEqual(hit.spawns.map((s) => s.id).sort((a, b) => a - b), [1, 2]);
  assert.equal(hit.frame.meter.totals.dmg, 120);

  // Eviction when exceeding maxFrames
  for (let t = 5; t <= 8; t++) {
    tape.recordSnap({ gt: t / 30, units: [[1, 10, 4, 900, 1000, t, 30, 0, 'idle']] });
  }
  assert.deepEqual(tape.bounds(), { minTick: 4, maxTick: 8, count: 5 });
  assert.equal(tape.has(3), false);

  // Truncate after tick 6
  const dropped = tape.truncateAfter(6);
  assert.equal(dropped, 2);
  assert.deepEqual(tape.bounds(), { minTick: 4, maxTick: 6, count: 3 });
});

test('createRewindTape.window: preserves preroll frames, coarse-stepped events, spawnTimes, and sustained skill seedEvents', () => {
  const tape = createRewindTape({ maxFrames: 500 });
  tape.reset({
    units: [{ id: 1, kind: 'op', side: 'ally', defId: 'chess_char_5_03_b', ownerId: 's1' }],
  });
  // Snapshots spaced 4 ticks apart (4x playback), with intermediate events in between
  tape.recordSnap({ gt: 0, units: [[1, 10, 4, 1000, 1000, 0, 30, 0, 0]] });
  tape.recordEvents({ gt: 1 / 30, ev: [['skill', 1, 'skchr_blaze2_3', 10]] });
  tape.recordEvents({ gt: 1.0, ev: [['spawn', { id: 9, kind: 'enemy', side: 'enemy', defId: 'enemy_1007_slime' }]] });
  for (let t = 4; t <= 180; t += 4) {
    const gt = t / 30;
    const units = [[1, 10, 4, 1000, 1000, 10, 30, 0, 4]]; // bit 4 (UF.SKILL) remains active
    if (t >= 30) units.push([9, 8 - (t - 30) * 0.02, 4, 500, 500, 0, 0, 0, 0]);
    tape.recordSnap({ gt, units });
    if (t === 152) tape.recordEvents({ gt: 153 / 30, ev: [['atk', 1, 9, 'blaze2_3', 120]] });
  }

  // Rewind to tick 160 (~5.33 s) with a 2 s preroll -> window starts near ~3.33 s, long after the t=1/30 s skill event
  const win = tape.window(160, { prerollSec: 2 });
  assert.equal(win.frame.tick, 160);
  assert.ok(win.prerollFrames.length >= 10);
  assert.equal(win.spawnTimes[1], 0);
  assert.equal(win.spawnTimes[9], 1.0);
  assert.ok(win.prerollEvents.some((r) => r.ev.some((e) => e[0] === 'atk' && e[1] === 1)));
  assert.ok(win.seedEvents.some((e) => e[0] === 'skill' && e[1] === 1), 'should seed active skill started before preroll window');
});
