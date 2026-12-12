// (fork) The preload's lane controller (public/js/resources/lanes.js): finds the knee of the rate curve by doubling,
// steps back when a doubling stops paying, re-probes, and backs off when the device struggles (failures, a late main
// thread, stricter in a match, memory). A fake clock and a model connection: rateOf(lanes) bytes per second.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLaneController, fixedLanes, MIN_LANES, START_LANES, MAX_LANES, HOLD_WINDOWS, LAG_LIMIT_MS, MATCH_LAG_LIMIT_MS, SLOW } from '../public/js/resources/lanes.js';

/**
 * Feed `ctl` for `seconds` of model time: every 100 ms, `limit` files sharing rateOf(limit) × 0.1 s of bytes, each
 * taking `fileMs` ms; `short`: the queue is shorter than the lanes (the run's tail).
 */
function feed(ctl, clock, rateOf, seconds, ok = () => true, fileMs = 100, short = false) {
  for (let step = 0; step < seconds * 10; step++) {
    clock.t += 100;
    const n = ctl.limit;
    const each = (rateOf(n) * 0.1) / n;
    for (let i = 0; i < n; i++) ctl.fileDone(each, ok(clock.t), fileMs, short);
  }
}
const make = (pressure = null) => {
  const clock = { t: 0 };
  return { clock, ctl: createLaneController({ now: () => clock.t, pressure }) };
};

test('bounds come from the 2026-12-12 measurements: start 8, never above 64, never under 2', () => {
  assert.equal(START_LANES, 8);
  assert.equal(MAX_LANES, 64);
  assert.equal(MIN_LANES, 2);
});

test('a connection that keeps paying for more lanes: 8 → 16 → 32 → 64, then it holds at the ceiling', () => {
  const { clock, ctl } = make();
  assert.equal(ctl.limit, START_LANES);
  feed(ctl, clock, (n) => n * 100e3, 10);
  assert.equal(ctl.limit, MAX_LANES);
  assert.deepEqual(ctl.history.slice(0, 3).map((h) => [h.from, h.to, h.reason]), [[8, 16, 'grow'], [16, 32, 'grow'], [32, 64, 'grow']]);
});

test('the knee: a doubling that adds under 10 % steps back to the level before it (this PC: ~32–64; a slow line: 8)', () => {
  // rate flat above 24 lanes: 32 still gains over 16, 64 adds nothing over 32 → back to 32
  let m = make();
  feed(m.ctl, m.clock, (n) => Math.min(n, 24) * 100e3, 8);
  assert.equal(m.ctl.limit, 32);
  assert.equal(m.ctl.history.at(-1).reason, 'knee');
  // a phone on a slow line: flat above 6 lanes → 16 buys nothing → stays at 8
  m = make();
  feed(m.ctl, m.clock, (n) => Math.min(n, 6) * 100e3, 8);
  assert.equal(m.ctl.limit, 8);
});

test('after HOLD_WINDOWS windows it probes one doubling again, and comes back if it still does not pay', () => {
  const { clock, ctl } = make();
  const rate = (n) => Math.min(n, 24) * 100e3;
  feed(ctl, clock, rate, 4); // 8 → 16 → 32 → 64 → knee 32
  assert.equal(ctl.limit, 32);
  feed(ctl, clock, rate, HOLD_WINDOWS);
  assert.equal(ctl.history.at(-1).reason, 'probe');
  assert.equal(ctl.limit, 64);
  feed(ctl, clock, rate, 1);
  assert.equal(ctl.limit, 32);
});

test('while holding, files that take over SLOW× as long with no gain in rate (they only queue) halve the lanes', () => {
  const { clock, ctl } = make();
  const rate = (n) => Math.min(n, 24) * 100e3;
  feed(ctl, clock, rate, 4); // → knee 32
  assert.equal(ctl.limit, 32);
  feed(ctl, clock, rate, 1, () => true, 100); // the hold's reference window
  feed(ctl, clock, rate, 1, () => true, 150);
  assert.equal(ctl.limit, 32, '1.5× slower files: within the noise, kept');
  feed(ctl, clock, rate, 1, () => true, 300);
  assert.equal(ctl.limit, 16);
  assert.equal(ctl.history.at(-1).reason, 'slow');
  assert.equal(SLOW, 2);
});

test('windows at the run\'s tail (fewer files left than lanes) decide nothing', () => {
  const { clock, ctl } = make();
  feed(ctl, clock, (n) => Math.min(n, 24) * 100e3, 4);
  assert.equal(ctl.limit, 32);
  const before = ctl.history.length;
  feed(ctl, clock, () => 10e3, 5, () => true, 900, true);
  assert.equal(ctl.limit, 32);
  assert.equal(ctl.history.length, before);
});

test('a late main thread backs off: over 100 ms in the menus, over 33 ms during a match (the game\'s responsiveness)', () => {
  let p = { lagMs: 40, match: false };
  let m = make(() => p);
  feed(m.ctl, m.clock, (n) => n * 100e3, 2);
  assert.equal(m.ctl.limit, 32, '40 ms late in the menus is no strain: it keeps growing');
  p = { lagMs: 40, match: true };
  m.clock.t += 0;
  feed(m.ctl, m.clock, (n) => n * 100e3, 1);
  assert.equal(m.ctl.limit, 16, '40 ms late in a match: halved');
  assert.equal(m.ctl.history.at(-1).reason, 'lag');
  assert.ok(MATCH_LAG_LIMIT_MS < 40 && LAG_LIMIT_MS > 40);
  p = { lagMs: null, match: true }; // a hidden tab: no verdict
  m = make(() => p);
  feed(m.ctl, m.clock, (n) => n * 100e3, 2);
  assert.equal(m.ctl.limit, 32);
});

test('failed files and memory pressure halve the lanes, never under MIN_LANES', () => {
  let m = make();
  feed(m.ctl, m.clock, (n) => n * 100e3, 1, () => false);
  assert.equal(m.ctl.limit, 4);
  assert.equal(m.ctl.history.at(-1).reason, 'failed');
  feed(m.ctl, m.clock, (n) => n * 100e3, 5, () => false);
  assert.equal(m.ctl.limit, MIN_LANES);
  m = make(() => ({ lagMs: 0, heap: 0.9 }));
  feed(m.ctl, m.clock, (n) => n * 100e3, 1);
  assert.equal(m.ctl.limit, 4);
  assert.equal(m.ctl.history.at(-1).reason, 'memory');
});

test('onChange hears each new limit; fixedLanes never changes', () => {
  const { clock, ctl } = make();
  const seen = [];
  ctl.onChange((n) => seen.push(n));
  feed(ctl, clock, (n) => n * 100e3, 3);
  assert.deepEqual(seen, [16, 32, 64]);
  const f = fixedLanes(4);
  f.fileDone(100, false);
  assert.equal(f.limit, 4);
});
