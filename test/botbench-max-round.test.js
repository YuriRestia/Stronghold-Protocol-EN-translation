import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { renderEarlyMid } from '../tools/botbench-earlymid.mjs';

// (fork) botbench --max-round N: each match ends cleanly after round N's settlement; the rounds played stay valid, the
// record says it ended there, and the tables print n/a for the win, boss and Hidden Core columns. One short match.
const root = new URL('../', import.meta.url);

test('botbench --max-round stops after that round; results, records and the summaries stay honest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botbench-maxround-'));
  try {
    const json = path.join(dir, 'run.json');
    const args = ['tools/botbench.mjs', '--configs', 'solo:FUNNY', '--seeds', '1', '--seed', '11', '--jobs', '1', '--quiet',
      '--max-round', '3', '--records', dir, '--json', json];
    const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    assert.equal(child.status, 0, child.stderr);
    const [rec] = JSON.parse(fs.readFileSync(json, 'utf8'));
    assert.equal(rec.stoppedAfter, 3, 'the record is marked');
    assert.equal(rec.errors, 0, 'a clean end, no "match did not end"');
    assert.equal(rec.victory, false);
    assert.deepEqual(rec.rounds.map((r) => r.round), [1, 2, 3], 'every round played has its row, none after');
    assert.ok(Array.isArray(rec.prepStats) && rec.prepStats.every((p) => p.round <= 3), 'prepStats of the rounds played');
    const full = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'legacy-solo_FUNNY-11.json.gz'))));
    assert.equal(full.result.reason, 'stopped');
    assert.ok(full.actions.every((a) => !(a.r > 3)), 'no action after round 3');
    // the main table: labelled, n/a in the outcome columns
    assert.match(child.stdout, /\| solo:FUNNY \| run \(stopped after round 3\) \| 1 \| n\/a \| n\/a \| n\/a \| n\/a \|/);
    const cmp = spawnSync(process.execPath, ['tools/botbench.mjs', '--compare', json, json], { cwd: root, encoding: 'utf8' });
    assert.equal(cmp.status, 0, cmp.stderr);
    assert.match(cmp.stdout, /stopped after round 3/);
    // the early/mid section: labelled; the mid rounds were not played, so they read n/a
    const lines = renderEarlyMid([{ suite: 'default', bots: [{ bot: 'legacy', rows: [rec] }] }]).join('\n');
    assert.match(lines, /Early game \(rounds 1-5\) \(stopped after round 3\)/);
    assert.match(lines, /Seats still alive after round 10 \| n\/a \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('botbench --max-round refuses a round outside 1-15', () => {
  const child = spawnSync(process.execPath, ['tools/botbench.mjs', '--configs', 'solo:FUNNY', '--seeds', '1', '--max-round', '0', '--json', '-'],
    { cwd: root, encoding: 'utf8' });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /--max-round/);
});
