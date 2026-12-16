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

test('createRewindTape: recordAnimPoses, range, poseHintsAt, and non-destructive merge', () => {
  const tape = createRewindTape({ maxFrames: 500 });
  tape.reset({ units: [{ id: 1, kind: 'op', side: 'ally', defId: 'chess_char_5_03_b', ownerId: 's1' }] });
  tape.recordEvents({ gt: 0.5, ev: [['skill', 1, 'skchr_blaze2_3', 10]] });
  tape.recordEvents({ gt: 2.0, ev: [['spawn', { id: 2, kind: 'enemy', side: 'enemy', defId: 'enemy_1007_slime' }], ['rate', 1, 1.0]] });
  for (let t = 1; t <= 90; t++) {
    const gt = t / 30;
    const units = [[1, 10, 4, 1000, 1000, 10, 30, 0, t >= 15 ? 4 : 0]];
    if (t >= 60) units.push([2, 8 - (t - 60) * 0.02, 4, 500, 500, 0, 0, 0, 0]);
    tape.recordSnap({ gt, units }, t === 30 ? { totals: { dmg: 50 } } : null);
    if (t === 70) tape.recordEvents({ gt, ev: [['atk', 1, 2, 'atk', 100]] });
  }
  const mockPose = new Map([[1, { actor: { clip: 'Skill_2_Loop', trackTime: 0.42 } }]]);
  assert.equal(tape.recordAnimPoses(30, mockPose), true);
  assert.equal(tape.getAnimPoses(30), mockPose);
  assert.equal(tape.getAnimPoses(31), mockPose, 'nearest +-1 tick pose lookup falls back cleanly');

  // Re-recording the same tick with null meter preserves both existing meter and recorded poses
  tape.recordSnap({ gt: 1, units: [[1, 10, 4, 1000, 1000, 10, 30, 0, 4]] }, null);
  assert.equal(tape.at(30).frame.meter.totals.dmg, 50);
  assert.equal(tape.getAnimPoses(30), mockPose);

  const r = tape.range(60, 75);
  assert.equal(r.frames.length, 15);
  assert.equal(r.frames[0].tick, 61);
  assert.equal(r.frames[14].tick, 75);
  assert.ok(r.events.some((e) => e.ev.some((x) => x[0] === 'atk' && x[1] === 1)));

  const hit = tape.at(75);
  const hints = tape.poseHintsAt(75, hit.frame.snap, hit.prevFrame.snap);
  assert.equal(hints.get(1).skillOn, true);
  assert.equal(hints.get(1).skillSince, 0.5);
  assert.equal(hints.get(1).lastAtk.interval, 1.0);
  assert.equal(hints.get(2).moving, true);
  assert.equal(hints.get(2).spawnTime, 2.0);
});

test('createRewindTape: nearest-meter inheritance and checkpointed poseHintsAt across >100 events', () => {
  const tape = createRewindTape({ maxFrames: 500 });
  tape.reset({ units: [{ id: 1, kind: 'op', side: 'ally', defId: 'chess_char_5_03_b', ownerId: 's1' }] });
  tape.recordEvents({ gt: 0.1, ev: [['spawn', { id: 2, kind: 'enemy', side: 'enemy', defId: 'enemy_1007_slime' }], ['fx', 'form', 1, 'armed'], ['rate', 1, 0.8]] });
  tape.recordEvents({ gt: 1.0, ev: [['skill', 1, 'skchr_blaze2_3', 15]] });
  for (let t = 0; t <= 160; t++) {
    const gt = t / 30;
    const units = [[1, 10, 4, 1000, 1000, 10, 30, 0, t >= 30 ? 4 : 0]];
    const down = t >= 120 ? [[2, 8, 4]] : [];
    if (t < 120) units.push([2, 8, 4, 500, 500, 0, 0, 0, 0]);
    const meterSnap = (t % 15 === 0) ? { totals: { dmg: t * 10, heal: 0, taken: 0, stacks: 0 }, rows: [], other: [], byBond: [] } : null;
    tape.recordSnap({ gt, units, down }, meterSnap);
    if (t === 120) tape.recordEvents({ gt, ev: [['die', 2]] });
    else if (t > 5 && t < 155) tape.recordEvents({ gt, ev: [['atk', 1, 2, 'atk', 25]] });
  }

  // Non-multiple-of-15 tick inherits nearest sampled meter in both at() and window()
  const h = tape.at(67);
  assert.equal(h.frame.meter?.totals?.dmg, 600, 'at(67) should inherit sampled meter at tick 60');
  const w = tape.window(67, { prerollSec: 1.5 });
  assert.equal(w.frame.meter?.totals?.dmg, 600, 'window(67) should inherit sampled meter at tick 60');

  // Checkpointed poseHintsAt (>100 events) matches exact skill/form/death/lastAtk state
  const hLate = tape.at(150);
  const hintsLate = tape.poseHintsAt(150, hLate.frame.snap, hLate.prevFrame.snap);
  assert.equal(hintsLate.get(1).skillOn, true);
  assert.equal(hintsLate.get(1).skillSince, 1.0);
  assert.equal(hintsLate.get(1).form, 'armed');
  assert.equal(hintsLate.get(1).lastAtk?.interval, 0.8);
  assert.equal(hintsLate.get(2).dead, true);
  assert.ok(Math.abs(hintsLate.get(2).dieElapsed - 1.0) < 1e-6);

  // Truncate invalidates later checkpoints cleanly
  tape.truncateAfter(100);
  const hMid = tape.at(95);
  const hintsMid = tape.poseHintsAt(95, hMid.frame.snap, hMid.prevFrame.snap);
  assert.equal(hintsMid.get(2).dead, false);

  // stepStride > 1 in window() keeps start + exact final target frame, preserves all prerollEvents, and seeds pre-window sustained skills/forms
  const strided = tape.window(95, { prerollSec: 1.0, stepStride: 2 });
  assert.equal(strided.frame.tick, 95);
  assert.equal(strided.prerollFrames[strided.prerollFrames.length - 1].tick, 95);
  assert.ok(strided.prerollFrames.length < 31 && strided.prerollFrames.length >= 15);
  assert.ok(strided.prerollEvents.length > 0);
  assert.ok(strided.seedEvents.some((e) => e[0] === 'skill' && e[1] === 1));
  assert.ok(strided.seedEvents.some((e) => e[0] === 'fx' && e[1] === 'form' && e[2] === 1));
});
