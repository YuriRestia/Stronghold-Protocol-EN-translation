// Real-server browser E2E of the room's layout around the seats (user, 2026-12-11): the lobby rules once had a row of
// their own between the seat cards and the bottom bar and made every card smaller. In the team room and the Grand
// Alliance room, on the user's monitors' viewport, a small window and a phone: nothing stands between the seats and the
// bars, the rules button sits in the bottom pill left of the ⚙ with its whole text (a phone: its icon) and costs the
// seats no height, the pill overlaps neither the chat nor the big button, the dialog opens over everything, and AI
// filling is offered beside 添加 AI 队友 only (never in a Grand Alliance room, which takes no AI).
//
//   SP_E2E=1 node --test test/ui/room-rules-button.e2e.test.js
import { seedReleaseRead } from '../helpers/releaseNotes.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { gpuArgs } from '../../tools/perfbench.mjs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);
const ROOMS = { team: { mode: 'coop', difficulty: 'HARD' }, 'Grand Alliance': { mode: 'coop', difficulty: 'HARD', capacity: 8 } };
const SCREENS = { monitor: [2319, 1356], laptop: [1366, 768], phone: [844, 390] };

describe('the room\'s layout around the seats (real server, headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
  let srv, browser;
  const largeBefore = process.env.SP_LARGE_ROOMS;
  before(async () => {
    process.env.SP_LARGE_ROOMS = '1';
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio', ...gpuArgs()] });
  });
  after(async () => {
    await browser?.close();
    await srv?.close();
    if (largeBefore === undefined) delete process.env.SP_LARGE_ROOMS; else process.env.SP_LARGE_ROOMS = largeBefore;
  });

  async function open(lang, [width, height], body) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const touch = height <= 520;
    await page.setViewport({ width, height, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument((l) => {
      localStorage.setItem('sp.name', 'Kaltsit');
      sessionStorage.setItem('sp.entered', '1');
      localStorage.setItem('sp.pref.lang', JSON.stringify(l));
    }, lang);
    await seedReleaseRead(page);
    await page.goto(`http://127.0.0.1:${srv.port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online' && !!document.querySelector('.lobby-screen'), { timeout: 30000 });
    assert.equal(await page.evaluate((b) => globalThis.__SP__.net.request('room.create', b).then(() => 'ok', (e) => e?.code || String(e)), body), 'ok');
    await page.waitForSelector('.room-screen .rules-open', { visible: true, timeout: 15000 });
    await page.waitForFunction(() => !document.getAnimations()
      .some((a) => /^(rs|tr|rseat)-/.test(String(a.animationName)) && a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity), { timeout: 8000 });
    await page.evaluate(() => document.fonts.ready);
    return { ctx, page };
  }

  /** The boxes the layout rule is about, and the seats' height with the rules button taken out. */
  const layout = (page) => page.evaluate(() => {
    const box = (sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b && b.width ? { l: b.left, r: b.right, t: b.top, b: b.bottom } : null; };
    const pill = [...document.querySelector('.rs-pill').children];
    const at = pill.findIndex((e) => e.querySelector('.rules-open'));
    const name = document.querySelector('.rs-pill__rulesname').getBoundingClientRect();
    const out = {
      top: box('.rs-top'), seats: box('.rs-seats'), foot: box('.rs-foot'), pill: box('.rs-pill'), go: box('.rs-foot__right'), chat: box('.clog'),
      rules: box('.rules-open'), gear: box('.rs-pill__gear'), next: pill[at + 1]?.className || '', name: { l: name.left, r: name.right },
      fill: document.querySelectorAll('[data-testid="room-fill-ai"]').length, left: document.querySelector('.rs-foot__left').textContent,
    };
    pill[at].style.display = 'none';
    out.seatsWithout = document.querySelector('.rs-seats').getBoundingClientRect().height;
    pill[at].style.display = '';
    return out;
  });

  for (const [kind, body] of Object.entries(ROOMS)) {
    for (const [screen, size] of Object.entries(SCREENS)) {
      // the longest pill is English's, the widest glyphs Japanese's; a phone's is the same in all (its icon)
      for (const lang of screen === 'phone' ? ['en'] : ['en', 'zh', 'ja', 'ko', 'zh-TW']) {
        test(`${kind} room, ${screen}, ${lang}`, { timeout: 90000 }, async () => {
          const { ctx, page } = await open(lang, size, body);
          try {
            const l = await layout(page);
            assert.ok(Math.abs(l.seats.t - l.top.b) <= 1 && Math.abs(l.foot.t - l.seats.b) <= 1, `the seats take all the room between the bars: ${JSON.stringify(l)}`);
            assert.ok(Math.abs(l.seats.b - l.seats.t - l.seatsWithout) <= 1, `the rules button costs the seats no height: ${l.seats.b - l.seats.t} with it, ${l.seatsWithout} without`);
            assert.match(l.next, /rs-pill__gear/, 'the rules button is left of the ⚙');
            assert.ok(l.rules.l >= l.pill.l && l.gear.r <= l.pill.r + 1 && l.pill.l >= 0, `inside the pill: ${JSON.stringify(l)}`);
            if (screen !== 'phone') assert.ok(l.name.r - l.name.l > 20 && l.name.l >= l.rules.l && l.name.r <= l.rules.r, 'its text shows whole');
            assert.ok(l.pill.r <= l.go.r && (l.pill.r <= l.go.l + 1 || l.pill.t >= l.go.b || l.pill.b <= l.go.t), `the pill clears the big button: ${JSON.stringify(l)}`);
            if (l.chat) assert.ok(l.chat.r <= l.pill.l + 1 || l.chat.b <= l.pill.t, `the pill clears the chat: ${JSON.stringify(l)}`);
            assert.equal(l.fill, kind === 'team' ? 3 : 0, '全部填满 on each free seat of a team room only');
            await page.click('.room-screen .rules-open');
            await page.waitForSelector('.rules-dialog', { visible: true });
            await page.waitForFunction(() => !document.querySelector('.rules-dialog').getAnimations().some((a) => a.playState === 'running'), { timeout: 5000 });
            assert.equal(await page.evaluate(() => {
              const b = document.querySelector('.rules-dialog .modal__title').getBoundingClientRect();
              return !!document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.rules-dialog');
            }), true, 'the dialog opens over the bars');
          } finally {
            await ctx.close();
          }
        });
      }
    }
  }

  // (user, 2026-12-11: the prompt was 26rem wide and ran off the screen)
  for (const [kind, press] of [['team', '.rs-foot__right .rs-go'], ['Grand Alliance', '[data-testid="room-public"]']]) {
    for (const [screen, size] of Object.entries(SCREENS)) {
      test(`${kind} room, ${screen}: the vanilla or modded prompt is inside the screen, over the bars`, { timeout: 60000 }, async () => {
        const { ctx, page } = await open('en', size, ROOMS[kind]);
        try {
          if (kind !== 'team') await page.click('[data-testid="room-access-menu"]');
          await page.click(press);
          await page.waitForSelector('[data-testid="open-vanilla"]', { visible: true, timeout: 5000 });
          await page.waitForFunction(() => !document.querySelector('.open-kind').getAnimations().some((a) => a.playState === 'running'), { timeout: 5000 });
          const d = await page.evaluate(() => {
            const b = document.querySelector('.open-kind').getBoundingClientRect();
            const btns = [...document.querySelectorAll('.open-kind__opts .btn')].map((e) => e.getBoundingClientRect());
            const at = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); };
            return { w: innerWidth, h: innerHeight, l: b.left, r: b.right, t: b.top, b: b.bottom, rows: new Set(btns.map((r) => Math.round(r.top))).size, n: btns.length,
              inside: btns.every((r) => r.left >= b.left && r.right <= b.right), exitCovered: !!at('.rs-exit')?.closest('.modal'), goCovered: !!at('.rs-go')?.closest('.modal') };
          });
          assert.ok(d.l >= 0 && d.t >= 0 && d.r <= d.w && d.b <= d.h && d.r - d.l < d.w * .65, `inside the screen: ${JSON.stringify(d)}`);
          assert.deepEqual([d.n, d.rows, d.inside, d.exitCovered, d.goCovered], [2, 2, true, true, true], `the two choices one under the other, over both bars: ${JSON.stringify(d)}`);
          await page.click('[data-testid="open-modded"]');
          await page.waitForFunction(() => !document.querySelector('.open-kind'));
          await page.waitForFunction((ga) => { const r = globalThis.__SP__.store.get().room; return ga ? r.locked !== true : r.searching === true; }, { timeout: 8000 }, kind !== 'team');
        } finally {
          await ctx.close();
        }
      });
    }
  }

  // (user, 2026-12-12: a private Grand Alliance's password and a server's name in the ping pushed the tools to a second
  // row, which came out of the seats)
  for (const [screen, size] of [['monitor', SCREENS.monitor], ['laptop', SCREENS.laptop]]) {
    test(`Grand Alliance room, ${screen}: the top bar stays on one row with a private room's password and full badges`, { timeout: 60000 }, async () => {
      const { ctx, page } = await open('en', size, { ...ROOMS['Grand Alliance'], password: 'DEGS' });
      try {
        const d = await page.evaluate(() => {
          const add = (sel, html, before) => document.querySelector(sel).insertAdjacentHTML(before ? 'beforebegin' : 'beforeend', html);
          add('.rs-clock__ping .ping__value', '<span class="ping__region">Singapore</span>', true);
          add('.rs-loadout', '<span class="lo-entry__n num">13</span><span class="lo-entry__own">Custom <b class="num">4</b></span>');
          const box = (sel) => document.querySelector(sel).getBoundingClientRect();
          const mid = (r) => r.top + r.height / 2;
          return { password: !!document.querySelector('[data-testid="room-password"]'), tools: Math.abs(mid(box('.rs-tools')) - mid(box('.rs-exit'))), chip: Math.abs(mid(box('.plugtag')) - mid(box('.rs-exit'))),
            gap: box('.rs-loadout').left - box('.plugtag').right, key: innerWidth - box('.rs-key').right };
        });
        assert.equal(d.password, true);
        assert.ok(d.tools < 8 && d.chip < 8 && d.gap > 0 && d.key >= 0, `one row: ${JSON.stringify(d)}`);
      } finally {
        await ctx.close();
      }
    });
  }

  test('rules in force light the button and are counted and named; 全部填满 seats the AI', { timeout: 90000 }, async () => {
    const { ctx, page } = await open('en', SCREENS.laptop, ROOMS.team);
    try {
      assert.match(await page.$eval('.rules-open', (e) => e.getAttribute('aria-label')), /^Lobby rules · Original rules$/);
      assert.equal(await page.evaluate(() => globalThis.__SP__.net.request('room.setRules', { rules: { extraFunds: true, extraDeploy: true } }).then(() => 'ok', (e) => e?.code)), 'ok');
      await page.waitForSelector('.rules-open.is-on .rs-pill__rulesn');
      assert.equal(await page.$eval('.rs-pill__rulesn', (e) => e.textContent), '2');
      assert.match(await page.$eval('.rules-open', (e) => e.getAttribute('aria-label')), /^Lobby rules · .+ · .+ · WITH CHEATS$/);
      await page.click('[data-testid="room-fill-ai"]');
      await page.waitForFunction(() => document.querySelectorAll('.rseat.is-bot').length === 3, { timeout: 10000 });
      assert.equal(await page.$('[data-testid="room-fill-ai"]'), null);
    } finally {
      await ctx.close();
    }
  });
});
