// test/ui/deck.e2e.test.js — GitHub #132: the shop's 牌库 button opens the shared deck popup; an m.deck answer fills it,
// as a class × tier grid, with each operator's copies left. Through the mock harness (public/dev/game-mock.html) in headless Chrome:
// the mock has no pool, so the test answers the popup's g.deck itself. Opt-in: SP_E2E=1 (CHROME_PATH overrides).
//
//   SP_E2E=1 node --test test/ui/deck.e2e.test.js

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { gotoMock } from '../e2e/mockPage.mjs';
import { OUT } from '../e2e/client.mjs';
import { gpuArgs } from '../../tools/perfbench.mjs';

const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
const ENABLED = process.env.SP_E2E === '1' && !!CHROME;

describe('the shared deck popup (GitHub #132, mock harness, headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
  let srv;
  let browser;
  let base;
  before(async () => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    base = `http://127.0.0.1:${srv.port}`;
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-sandbox', ...gpuArgs()] });
  });
  after(async () => { await browser?.close(); await srv?.close(); });

  test('the 牌库 button asks for the deck and shows it by class, closing on [x], backdrop click and Esc (#78)', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
    await gotoMock(page, `${base}/dev/game-mock.html?shot=1&phase=PREP&render=fallback`);
    await page.waitForFunction(() => !!document.querySelector('.screen:not(.gload)') && !!globalThis.__SP_VIEW__, { timeout: 20000 });
    await page.evaluate(async () => {
      const { net } = await import('/js/net.js');
      const orig = net.request.bind(net);
      globalThis.__DECK__ = [];
      net.request = (t, body, ...rest) => (t === 'g.deck' ? (globalThis.__DECK__.push(body), Promise.resolve({})) : orig(t, body, ...rest));
    });
    // the HUD's entry (css/screens/game.css `.gm__hud.is-enter .shopbar`) still slides the shop up for about 2 s: click
    // the 牌库 button once it stands still, as a player would (the slim button can be missed while it moves)
    await page.waitForFunction(() => { const s = document.querySelector('.shopbar'); return !!s && s.getAnimations().every((a) => a.playState !== 'running'); }, { timeout: 10000 });
    await page.click('[data-testid="shop-deck"]');
    await page.waitForSelector('.deck');
    // the request goes out from the popup's effect, which Preact runs after the paint that put .deck in the page
    await page.waitForFunction(() => globalThis.__DECK__.length > 0, { timeout: 5000 });
    const asked = await page.evaluate(() => globalThis.__DECK__);
    assert.equal(asked.length, 1);
    const n = await page.evaluate(async (seq) => {
      const { net } = await import('/js/net.js');
      const { data } = await import('/js/data.js');
      const all = data.get('chess') || {};
      const pairs = (Array.isArray(all) ? all.map((c) => [c?.id ?? c?.chessId, c]) : Object.entries(all))
        .filter(([id, c]) => typeof id === 'string' && c && c.tier >= 1 && c.tier <= 6 && !c.isGolden && c.profession && data.lookup('chess', id)).slice(0, 40);
      net._emit('m.deck', { t: 'm.deck', seq, round: 3, ops: pairs.map(([id], i) => [id, i % 4, 3 + (i % 2)]) });
      const chess = pairs;
      return chess.length;
    }, asked[0].seq);
    await page.waitForSelector('.deck__op');
    const got = await page.evaluate(() => ({
      ops: document.querySelectorAll('.deck__op').length,
      rows: document.querySelectorAll('.deck__grid tbody tr').length,
      cols: document.querySelectorAll('.deck__grid thead th').length,
      out: document.querySelectorAll('.deck__op.is-out').length,
      label: document.querySelector('.deck__op')?.getAttribute('aria-label') || '',
    }));
    assert.equal(got.ops, n);
    assert.ok(got.rows >= 2, 'a row per class');
    assert.equal(got.cols, 6, 'a column per tier');
    assert.equal(got.out, Math.ceil(n / 4));
    assert.match(got.label, /\d+ \/ \d+/, 'the name and left / total for screen readers');
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: `${OUT}/deck-popup.png` });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.deck__op'));
    // GitHub #169 / #78: mounted outside .shopbar with pointer-events: auto and full viewport sizing (even when .gm.is-deploy-partial is set)
    await page.click('[data-testid="shop-deck"]');
    await page.waitForSelector('.deck [data-testid="modal-close"]');
    const hit = await page.evaluate(() => {
      const gm = document.querySelector('.gm');
      gm?.classList.add('is-deploy-partial');
      const modal = document.querySelector('.modal');
      const btn = document.querySelector('.deck [data-testid="modal-close"]');
      const mr = modal.getBoundingClientRect().toJSON();
      const br = btn.getBoundingClientRect().toJSON();
      const cx = br.left + br.width / 2;
      const cy = br.top + br.height / 2;
      const top = document.elementFromPoint(cx, cy);
      return {
        insideShopbar: !!modal.closest('.shopbar'),
        modalPE: getComputedStyle(modal).pointerEvents,
        btnPE: getComputedStyle(btn).pointerEvents,
        modalRect: mr,
        btnCenter: { cx, cy },
        hitInsideClose: !!top?.closest?.('[data-testid="modal-close"]'),
      };
    });
    assert.equal(hit.insideShopbar, false, 'DeckModal is mounted outside .shopbar');
    assert.equal(hit.modalPE, 'auto');
    assert.equal(hit.btnPE, 'auto');
    assert.ok(hit.modalRect.width >= 1919 && hit.modalRect.height >= 1079, `modal spans viewport: ${JSON.stringify(hit.modalRect)}`);
    assert.equal(hit.hitInsideClose, true, 'real pointer hit at close button center lands on close button');
    // Real mouse click on [x] closes it
    await page.mouse.click(hit.btnCenter.cx, hit.btnCenter.cy);
    await page.waitForFunction(() => !document.querySelector('.deck'));
    // Re-open and close via real mouse click on backdrop
    await page.click('[data-testid="shop-deck"]');
    await page.waitForSelector('.deck');
    await page.mouse.click(10, 10);
    await page.waitForFunction(() => !document.querySelector('.deck'));
  });

  // The user's pick "B" of 2026-12-12: 牌库 sits on the counter's line, 冻结 and 刷新 share the official row under it,
  // all right-aligned (in one grid with them, 牌库 had pushed 冻结 aside and 刷新 to a third row).
  test('the shop corner: 牌库 on the counter line, 冻结 and 刷新 in one row under it', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 2319, height: 1356, deviceScaleFactor: 1 });
    await gotoMock(page, `${base}/dev/game-mock.html?shot=1&phase=PREP&render=fallback`);
    await page.waitForSelector('[data-testid="shop-deck"]', { timeout: 20000 });
    const r = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      return { deck: box('[data-testid="shop-deck"]'), remain: box('.shopbar__remain'), ice: box('.shopbar__tools .toolbtn--ice'), amber: box('.shopbar__tools .toolbtn--amber') };
    });
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 2, `${what}: ${a} vs ${b} ${JSON.stringify(r)}`);
    near(r.deck.top, r.remain.top, '牌库 level with the counter');
    near(r.deck.bottom, r.remain.bottom, '牌库 as tall as the counter');
    assert.ok(r.deck.right <= r.remain.left, '牌库 left of the counter');
    near(r.ice.top, r.amber.top, '冻结 and 刷新 in one row');
    assert.ok(r.ice.right <= r.amber.left, '冻结 before 刷新');
    assert.ok(r.ice.top >= r.remain.bottom, 'the row under the counter line');
    near(r.amber.right, r.remain.right, 'right-aligned');
    await page.close();
  });
});
