// (Fish Edition) tools/compute.mjs: chunk seeds and argv templates, the next unfinished chunk, and the load rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkSeed, chunkArgv, nextChunk, retarget } from '../tools/compute.mjs';

const job = { id: 'j', argv: ['b.mjs', '--seed', '{seed}', '--seeds', '{size}', '--json', '{out}'], seed: 100, size: 4, count: 3 };

test('chunk i starts at seed + i*size and fills the template', () => {
  assert.equal(chunkSeed(job, 2), 108);
  assert.deepEqual(chunkArgv(job, 1, 'o.tmp'), ['b.mjs', '--seed', '104', '--seeds', '4', '--json', 'o.tmp']);
});

test('nextChunk skips finished and running chunks, and ends at count', () => {
  const done = new Set(['100.json', '108.json']);
  const exists = (p) => [...done].some((d) => p.endsWith(`${'/j/'}${d}`) || p.endsWith(`\\j\\${d}`));
  assert.equal(nextChunk(job, new Set(), exists), 1);
  assert.equal(nextChunk(job, new Set(['j:1']), exists), -1);
  assert.equal(nextChunk({ ...job, count: null }, new Set(['j:1']), exists), 3);
});

test('load rule: up when both are under the limit, down when either is over, within 0..max', () => {
  const lim = { cpu: 80, mem: 80 };
  assert.equal(retarget(1, { cpu: 10, mem: 10 }, lim, 4), 2);
  assert.equal(retarget(4, { cpu: 10, mem: 10 }, lim, 4), 4);
  assert.equal(retarget(3, { cpu: 90, mem: 10 }, lim, 4), 2);
  assert.equal(retarget(0, { cpu: 10, mem: 95 }, lim, 4), 0);
});
