// Frame rate cap setting (`30 / 60 / 120 / Uncapped`, default `60`) + paused 15 fps throttle.
// Run: node --test test/ui/fps-cap.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, FPS_CAPS, sanitizeSettings } from '../../public/js/ui/gameLogic.js';
import { resolveMaxFps } from '../../public/js/render/app/host.js';
import { buildDiagnostics } from '../../public/js/diag.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

describe('fpsCap setting and resolveMaxFps', () => {
  test('DEFAULT_SETTINGS and sanitizeSettings validate fpsCap', () => {
    assert.deepEqual(FPS_CAPS, [30, 60, 120, 0]);
    assert.equal(DEFAULT_SETTINGS.fpsCap, 60);
    assert.equal(sanitizeSettings(null).fpsCap, 60);
    assert.equal(sanitizeSettings({}).fpsCap, 60);

    for (const cap of [30, 60, 120, 0]) {
      assert.equal(sanitizeSettings({ fpsCap: cap }).fpsCap, cap);
    }

    for (const bad of [999, '60', -1, 15, 144, null, undefined, NaN, {}]) {
      assert.equal(sanitizeSettings({ fpsCap: bad }).fpsCap, 60, String(bad));
    }
  });

  test('resolveMaxFps handles frozen throttle and normal caps', () => {
    assert.equal(resolveMaxFps({ fpsCap: 60, frozen: false }), 60);
    assert.equal(resolveMaxFps({ fpsCap: 30, frozen: false }), 30);
    assert.equal(resolveMaxFps({ fpsCap: 120, frozen: false }), 120);
    assert.equal(resolveMaxFps({ fpsCap: 0, frozen: false }), 0);
    assert.equal(resolveMaxFps({ fpsCap: 999, frozen: false }), 60);
    assert.equal(resolveMaxFps({}), 60);

    assert.equal(resolveMaxFps({ fpsCap: 60, frozen: true }), 15);
    assert.equal(resolveMaxFps({ fpsCap: 120, frozen: true }), 15);
    assert.equal(resolveMaxFps({ fpsCap: 0, frozen: true }), 15);
    assert.equal(resolveMaxFps({ fpsCap: 30, frozen: true }), 15);
    assert.equal(resolveMaxFps({ fpsCap: 10, frozen: true }), 10);
  });

  test('diag.js reports non-default fpsCap', () => {
    const state = { me: {}, room: null, match: { public: null, battle: null }, connection: { status: 'online' } };
    const line = (settings) => buildDiagnostics({ state, env: {}, settings }).split('\n').find((l) => l.startsWith('settings:'));

    assert.equal(line({ quality: 'high', fpsCap: 60, damageNumbers: true }), 'settings: quality high | damage numbers');
    assert.equal(line({ quality: 'high', fpsCap: 120, damageNumbers: true }), 'settings: quality high | fps 120 | damage numbers');
    assert.equal(line({ quality: 'high', fpsCap: 30, damageNumbers: false }), 'settings: quality high | fps 30');
    assert.equal(line({ quality: 'high', fpsCap: 0, damageNumbers: true }), 'settings: quality high | fps uncapped | damage numbers');
  });

  test('settings modal UI and 5-language i18n include frame rate cap', () => {
    const ui = read('public/js/ui/settings.js');
    assert.ok(ui.includes("t('帧率上限')"));
    assert.ok(ui.includes('<${MicroLabel}>FRAME RATE<//>'));
    assert.ok(ui.includes('data-testid="fps-cap"'));
    assert.ok(ui.indexOf("t('画面质量')") < ui.indexOf("t('帧率上限')"), 'placed right after quality');
    assert.ok(ui.includes("N_('不限')"));

    for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
      const pack = JSON.parse(read(`public/i18n/${lang}.json`));
      assert.ok(typeof pack['帧率上限'] === 'string' && pack['帧率上限'].length > 0, `${lang}: 帧率上限`);
      assert.ok(typeof pack['不限'] === 'string' && pack['不限'].length > 0, `${lang}: 不限`);
    }
  });

  test('sandbox and battle-perf wire fpsCap properly', () => {
    const sandbox = read('public/dev/sandbox.js');
    assert.match(sandbox, /q\.get\('fps'\)/);
    assert.match(sandbox, /fpsCap/);

    const perf = read('public/dev/battle-perf.js');
    assert.match(perf, /fpsCap:\s*0/);
  });
});
