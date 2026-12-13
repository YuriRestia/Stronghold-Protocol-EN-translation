// The effect extractor writes floats exactly at the client's precision (tools/local-extract/fx.py f32,
// docs/design/vfx-format.md §33.2 "Numbers"): every float32 comes back from the JSON as the same float32.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools/local-extract');
const PY = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version']).status === 0);
const ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };

/** Runs fx.f32 over `values` (doubles) in Python and returns the JSON text it writes and the parsed numbers. */
function f32(values) {
  const code = `import sys, json\nsys.path.insert(0, ${JSON.stringify(TOOL)})\nimport fx\n`
    + 'vals = json.loads(sys.stdin.read())\n'
    + "print(json.dumps([fx.f32(v) for v in vals], separators=(',', ':')))\n";
  const r = spawnSync(PY, ['-I', '-B', '-c', code], { input: JSON.stringify(values), encoding: 'utf8', env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return { text: r.stdout.trim(), out: JSON.parse(r.stdout) };
}

test('fx.f32: every float32 round-trips exactly, in the shortest form', { skip: !PY && 'needs Python' }, () => {
  // client float32 values as UnityPy hands them over (the float32 widened to a double)
  const named = [1 / 3, 5 / 6, 0.1, 0.2, 1 / 30, 1 / 60, 0.0333, 2 / 3, 1 / 7, 6.2831853, 0.258819, 0.965926,
    3.4028234663852886e38, 1.1754943508222875e-38 * 1e27, 123456.789, -0.7, 1e-7].map(Math.fround);
  // a deterministic spread over many magnitudes (no Math.random: same values every run)
  const spread = [];
  let s = 12345;
  for (let i = 0; i < 4000; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const mant = 1 + (s >>> 8) / 2 ** 24;
    const exp = (i % 40) - 20;
    spread.push(Math.fround((i & 1 ? -1 : 1) * mant * 2 ** exp));
  }
  const vals = [...named, ...spread];
  const { out } = f32(vals);
  assert.equal(out.length, vals.length);
  for (let i = 0; i < vals.length; i++) {
    assert.equal(Math.fround(out[i]), vals[i], `value ${i}: ${vals[i]} came back as ${out[i]}`);
    // shortest: at most 9 significant digits, and one digit fewer would not round-trip (or it is already ≤ 6)
    const digits = (v) => Number(v).toExponential().split('e')[0].replace(/[-.]/g, '').replace(/0+$/, '').length;
    assert.ok(digits(out[i]) <= 9, `value ${i}: ${out[i]} has more than 9 digits`);
    const d = digits(out[i]);
    if (d > 6) assert.notEqual(Math.fround(Number(vals[i].toPrecision(d - 1))), vals[i], `value ${i}: ${out[i]} is not the shortest`);
  }
});

test('fx.f32: the values that were a hair off a whole number stay on it', { skip: !PY && 'needs Python' }, () => {
  const third = Math.fround(1 / 3), fiveSixths = Math.fround(5 / 6);
  const { text, out } = f32([third, fiveSixths, 3, 0.5, -0, 1e-13, NaN, Infinity, 2 ** 24]);
  // the texture sheet case (blkkgt_skill_03_start_01 `shadow`, 6 tiles): ⅓ × 6 is frame 2, ⅚ × 6 is frame 5
  assert.equal(Math.floor(Math.fround(out[0] * 6)), 2);
  assert.equal(Math.floor(Math.fround(out[1] * 6)), 5);
  assert.equal(Math.floor(out[0] * 6), 2, 'even in double maths the stored ⅓ × 6 is not below 2');
  // whole numbers stay integers; -0 and specks are 0; NaN / ∞ are null; JSON text has no float noise
  assert.deepEqual(out.slice(2), [3, 0.5, 0, 0, null, null, 2 ** 24]);
  assert.equal(text, '[0.33333334,0.8333333,3,0.5,0,0,null,null,16777216]');
});
