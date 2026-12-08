import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// botbench --seat-bots (a strategy per bot seat) and --band in coop configs (forced per seat or for every seat).
const root = new URL('../', import.meta.url);
const run = (...extra) => spawnSync(process.execPath, ['tools/botbench.mjs', '--configs', 'coop2:NORMAL', '--seeds', '1', '--jobs', '1', '--quiet', '--json', '-', ...extra],
  { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

test('--band 0:ID forces only seat 0, --seat-bots gives seat 1 its own strategy', () => {
  const child = run('--band', '0:band_cannot', '--seat-bots', '1:evobot');
  assert.ok(child.status === 0 || child.status === 1, child.stderr);
  const rec = JSON.parse(child.stdout)[0];
  assert.deepEqual(rec.seatBots, { 1: 'evobot' });
  assert.equal(rec.players[0].band, 'band_cannot');
  assert.notEqual(rec.players[1].band, 'band_cannot', 'seat 1 picked its own band');
});

test('a seat that the config does not have is refused before any match runs', () => {
  assert.match(run('--band', '3:band_cannot').stderr, /--band: seat 3 does not exist in coop2:NORMAL/);
  assert.match(run('--seat-bots', '2:legacy').stderr, /--seat-bots: seat 2 does not exist/);
  assert.match(run('--seat-bots', '-1:legacy').stderr, /--seat-bots: seat -1 does not exist/);
  assert.match(run('--band', ':band_cannot').stderr, /--band: seat  does not exist/);
});
