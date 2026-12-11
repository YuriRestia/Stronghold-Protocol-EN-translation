// test/ui/deck.e2e.test.js — GitHub #132: the shop's 牌库 button opens the shared deck popup; an m.deck answer fills it,
// by class, with each operator's copies left. Through the mock harness (public/dev/game-mock.html) in headless Chrome:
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
    await page.click('[data-testid="shop-deck"]');
    await page.waitForSelector('.deck');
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
      groups: document.querySelectorAll('.deck__group').length,
      out: document.querySelectorAll('.deck__op.is-out').length,
    }));
    assert.equal(got.ops, n);
    assert.ok(got.groups >= 2);
    assert.equal(got.out, Math.ceil(n / 4));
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
});
