// The Steam Knight's gauge state (public/js/render/steamKnightGauge.js gaugeEvent): what the dial shows from the sim's
// `gauge` / `vent` fx (combat flow v2 contract, steam-knight-flow-v2-build.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaugeEvent, gaugeZone } from '../../public/js/render/steamKnightGauge.js';

test('steam knight gauge: a gauge event sets the fill, the pips and the early flag', () => {
  const s = gaugeEvent(null, { kind: 'gauge', v: 0.55, pips: 2, early: true });
  assert.equal(s.seen, true);
  assert.equal(s.real, true);
  assert.equal(s.v, 0.55);
  assert.equal(s.pips, 2);
  assert.equal(s.early, true);
});

test('steam knight gauge: out-of-range values are clamped; early follows v when absent', () => {
  const s = gaugeEvent(null, { kind: 'gauge', v: 1.7, pips: 9 });
  assert.equal(s.v, 1);
  assert.equal(s.pips, 4);
  assert.equal(s.early, true);
  gaugeEvent(s, { kind: 'gauge', v: -1, pips: -2 });
  assert.equal(s.v, 0);
  assert.equal(s.pips, 0);
  assert.equal(s.early, false);
});

test('steam knight gauge: a vent empties the gauge and keeps the pips', () => {
  const s = gaugeEvent(null, { kind: 'gauge', v: 1, pips: 3 });
  gaugeEvent(s, { kind: 'vent', full: true });
  assert.equal(s.v, 0);
  assert.equal(s.pips, 3);
  assert.equal(s.vents, 1);
  assert.equal(s.fullVent, true);
});

test('steam knight gauge: the demo feed stops once a real event came', () => {
  const s = gaugeEvent(null, { kind: 'gauge', v: 0.3, pips: 1 }, true);
  assert.equal(s.real, false);
  gaugeEvent(s, { kind: 'gauge', v: 0.1, pips: 0 });
  gaugeEvent(s, { kind: 'gauge', v: 0.9, pips: 4 }, true);
  assert.equal(s.v, 0.1);
  assert.equal(s.pips, 0);
});

test('steam knight gauge: zones are blue below 50 %, amber to 89 %, red (the reward) from 90 %', () => {
  assert.equal(gaugeZone(0.49), 0);
  assert.equal(gaugeZone(0.5), 1);
  assert.equal(gaugeZone(0.89), 1);
  assert.equal(gaugeZone(0.9), 2);
  assert.equal(gaugeZone(1), 2);
});

test('steam knight gauge: the sim\'s reward flag wins over the 90 % line', () => {
  assert.equal(gaugeEvent(null, { kind: 'gauge', v: 0.92, pips: 0, reward: false }).reward, false);
  assert.equal(gaugeEvent(null, { kind: 'gauge', v: 0.85, pips: 0, reward: true }).reward, true);
  assert.equal(gaugeEvent(null, { kind: 'gauge', v: 0.9, pips: 0 }).reward, true);
});

test('steam knight gauge: a vent keeps what it carries over to the next cycle', () => {
  const s = gaugeEvent(null, { kind: 'gauge', v: 0.97, pips: 1 });
  gaugeEvent(s, { kind: 'vent', full: true, left: 0.07 });
  assert.equal(s.v, 0.07);
  assert.equal(s.reward, false);
  assert.equal(s.vents, 1);
});

test('steam knight gauge: overdrive keeps its full length through pauses and ends at its vent', () => {
  const s = gaugeEvent(null, { kind: 'overdrive', dur: 10 });
  assert.deepEqual(s.od, { total: 10, left: 10, paused: false });
  gaugeEvent(s, { kind: 'overdrive', dur: 7.4, paused: true });   // a Pile Driver pauses it
  assert.deepEqual(s.od, { total: 10, left: 7.4, paused: true });
  gaugeEvent(s, { kind: 'overdrive', dur: 7.4 });                 // and resumes it
  assert.deepEqual(s.od, { total: 10, left: 7.4, paused: false });
  gaugeEvent(s, { kind: 'vent', full: true, left: 0.2 });         // a plain vent leaves it running
  assert.equal(s.od.total, 10);
  gaugeEvent(s, { kind: 'vent', full: true, left: 0.2, why: 'overdrive' });
  assert.equal(s.od, null);
  gaugeEvent(s, { kind: 'overdrive', dur: 6 });                   // a new one starts afresh
  assert.equal(s.od.total, 6);
});
