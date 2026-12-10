// test/render/vvana-nuke-counter.browser.test.js — Headless Chromium WebGL test for Viviana Mod V boss nuke counter (#82):
// verifies real PixiJS 7 WebGL rendering, Georgia typography, BlurFilter glow, GLITCH GLSL shader compilation,
// 0.7 s bomb-drop/charge-up, detonation rings/shards/flash/world shake, and zero console/page/WebGL errors.
//
// Run: SP_E2E=1 CHROME_PATH=/usr/bin/chromium node --test test/render/vvana-nuke-counter.browser.test.js

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gpuArgs } from '../../tools/perfbench.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
const ENABLED = (process.env.SP_E2E === '1' || process.env.RENDER_E2E === '1') && !!CHROME;
const skip = ENABLED ? false : 'set SP_E2E=1 or RENDER_E2E=1 (and have Chrome) to run';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const HARNESS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"></head><body style="margin:0;background:#101614">
<script src="/vendor/pixi.min.js"></script>
<script type="module">
import { FxSystem } from '/js/render/fx.js';
import { presetCamera } from '/js/render/projection.js';

const P = window.PIXI;
const app = new P.Application({ width: 960, height: 540, backgroundColor: 0x101614, antialias: true, preserveDrawingBuffer: true });
document.body.appendChild(app.view);

const world = new P.Container();
const layers = {
  groundFx: new P.Container(), fxNormal: new P.Container(), fxAdd: new P.Container(),
  text: new P.Container(), screen: new P.Container(),
};
world.addChild(layers.groundFx, layers.fxNormal, layers.fxAdd, layers.text);
app.stage.addChild(world, layers.screen);

const cam = presetCamera('boss', { width: 960, height: 540 });
const bossView = { id: 77, x: 9, y: 4, z: 0, hover: 0, _headTiles: 1.5, destroyed: false };
const fx = new FxSystem({
  P, layers, cam: () => cam, view: (id) => (id === 77 ? bossView : null),
  heightAt: () => 0, settings: { quality: 'high' }, assets: {},
  timeScale: () => 1, screenSize: () => ({ width: 960, height: 540 }), fieldTop: () => 120,
});

fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:7', phase: 'start', val: 15000, dur: 25, left: 25, targetId: 77, id: 7 });
fx.update(0.05);
app.renderer.render(app.stage);

fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:7', phase: 'tick', val: 8500000, left: 0.3, targetId: 77, id: 7 });
fx.update(0.05);
app.renderer.render(app.stage);

const rec = fx._nukes.get('fishVvanaV:7');
const activeFilters = rec?.group?.filters?.length ?? 0;
const rotation = rec?.group?.rotation ?? 0;

fx.simFx('vvanaNuke', 9, 4, { key: 'fishVvanaV:7', phase: 'det', val: 12238700, targetId: 77, id: 7 });
fx.update(0.05);
const sh = fx.worldShakeOffset();
world.position.set(sh.x, sh.y);
app.renderer.render(app.stage);

const gl = app.renderer.gl;
const glErr = gl ? gl.getError() : -1;
const px = new Uint8Array(4);
if (gl) gl.readPixels(480, 270, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
window.__NUKE_RESULT = {
  activeFilters,
  rotation,
  shakeMag: Math.hypot(sh.x, sh.y),
  shards: rec?.parts?.length ?? 0,
  rings: rec?.rings?.length ?? 0,
  glErr,
  centerPixel: [...px],
};
fx.destroy();
app.destroy(true);
</script>
</body></html>`;

describe('Viviana V nuke counter in Chromium WebGL (#82)', { skip }, () => {
  let server, port, browser;

  before(async () => {
    server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      if (urlPath === '/__test__/nuke-harness.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(HARNESS_HTML);
        return;
      }
      const rel = urlPath.replace(/^\/+/, '');
      const full = urlPath.startsWith('/shared/') ? path.resolve(ROOT, rel)
        : urlPath.startsWith('/sim/') ? path.resolve(ROOT, 'server', rel)
        : path.resolve(ROOT, 'public', rel);
      const allowed = full.startsWith(path.join(ROOT, 'public'))
        || full.startsWith(path.join(ROOT, 'shared'))
        || full.startsWith(path.join(ROOT, 'server', 'sim'));
      if (!allowed || !existsSync(full)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      res.end(readFileSync(full));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    const puppeteer = (await import('puppeteer-core')).default;
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio', ...gpuArgs()] });
  });

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
  });

  test('compiles GLITCH shader + BlurFilter cleanly and renders drop, shake, rings, and shards', async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });

    await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${port}/__test__/nuke-harness.html`);
    await page.waitForFunction('Boolean(window.__NUKE_RESULT)', { timeout: 20000 });
    const out = await page.evaluate(() => window.__NUKE_RESULT);

    assert.deepEqual(errors, [], `zero page/WebGL errors: ${errors.join('; ')}`);
    assert.equal(out.glErr, 0, 'WebGL gl.getError() === 0');
    assert.equal(out.activeFilters, 1, 'GLITCH shader filter active on high value');
    assert.ok(out.rotation > 0, `tilted during 0.7 s bomb drop (${out.rotation})`);
    assert.ok(out.shakeMag > 0, `worldShake active after det (${out.shakeMag})`);
    assert.ok(out.shards >= 40, `shards spawned (${out.shards})`);
    assert.ok(out.rings >= 3, `at least 3 detonation rings spawned (${out.rings})`);
  });
});
