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
