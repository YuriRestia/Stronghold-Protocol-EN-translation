import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// (fork) botbench --prts-hypers N: the PRTS tuning switch reaches the match (Match option prtsHypers), the record says
// so, and the team's own strategy picks follow it; absent, the default auto (her own draft: one carry). Four one-round
// co-op matches.
const root = new URL('../', import.meta.url);
const HYPER_LEANING = new Set(['band_jesica', 'band_mlyss', 'band_lisa', 'band_duyaoy', 'band_cannot']);

function bench(dir, name, extra = []) {
  const json = path.join(dir, `${name}.json`);
  const args = ['tools/botbench.mjs', '--configs', 'coop4:FUNNY', '--bot', 'prts', '--seeds', '1', '--seed', '11',
    '--jobs', '1', '--quiet', '--max-round', '1', ...extra, '--json', json];
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr);
  const [rec] = JSON.parse(fs.readFileSync(json, 'utf8'));
  const bands = rec.players.map((p) => p.band);
  return { rec, bands, hypers: bands.filter((b) => HYPER_LEANING.has(b)).length };
}

test('botbench --prts-hypers 2 gives the PRTS team two hyper picks; absent or auto, her own draft aims at one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botbench-prtshypers-'));
  try {
    const two = bench(dir, 'two', ['--prts-hypers', '2']);
    assert.equal(two.rec.prtsHypers, 2, 'the record carries the switch');
    assert.equal(two.hypers, 2, `${two.bands}`);
    assert.equal(two.bands.filter((b) => b === 'band_amedic').length, 1, `${two.bands}`);
    const one = bench(dir, 'one', ['--prts-hypers', '1']);
    assert.equal(one.rec.prtsHypers, 1);
    assert.equal(one.hypers, 1, `${one.bands}`);
    assert.equal(one.bands.filter((b) => b === 'band_amedic').length, 1, `${one.bands}`);
    const auto = bench(dir, 'auto', ['--prts-hypers', 'auto']);
    assert.equal(auto.rec.prtsHypers, 'auto');
    assert.equal(auto.hypers, 1, `${auto.bands}`);
    const plain = bench(dir, 'plain');
    assert.ok(!('prtsHypers' in plain.rec), 'no switch, no field');
    assert.equal(plain.hypers, 1, `${plain.bands}`);
    assert.equal(plain.bands.filter((b) => b === 'band_amedic').length, 1, `${plain.bands}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('botbench --prts-hyper-judge anchor / always reach the record; a value other than signal, anchor or always is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botbench-prtshyperjudge-'));
  try {
    const anchor = bench(dir, 'anchor', ['--prts-hyper-judge', 'anchor']);
    assert.equal(anchor.rec.prtsHyperJudge, 'anchor', 'the record carries the switch');
    const always = bench(dir, 'always', ['--prts-hyper-judge', 'always']);
    assert.equal(always.rec.prtsHyperJudge, 'always', 'the unconditional stacks-first order');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // 'hyper' named the unconditional default before the leak signal (playbook RH5): refused, so an old sweep input cannot
  // silently measure the new default under the old name
  for (const value of ['boss', 'hyper']) {
    const child = spawnSync(process.execPath, ['tools/botbench.mjs', '--configs', 'coop4:FUNNY', '--seeds', '1',
      '--prts-hyper-judge', value, '--json', '-'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(child.status, 0, value);
    assert.match(child.stderr, /--prts-hyper-judge/);
  }
});

test('botbench --prts-hypers refuses a value other than 1, 2 or auto', () => {
  const child = spawnSync(process.execPath, ['tools/botbench.mjs', '--configs', 'coop4:FUNNY', '--seeds', '1',
    '--prts-hypers', '3', '--json', '-'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /--prts-hypers/);
});
