// test/ui/rules-modz.e2e.test.js — (Fish Edition) Custom Lobby Modifications dialog's tabs, inline Mod Z picker,
// hover/click status glossary popups, Update 0.3.4-13 news, Preference button placement, and Юрий/YuriRestia issue links
// in headless Chrome against a real server.
import { seedReleaseRead } from '../helpers/releaseNotes.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { gpuArgs } from '../../tools/perfbench.mjs';
import { MODZ } from '../../shared/modZ.js';

const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
const ENABLED = process.env.SP_E2E === '1' && !!CHROME;

test('rules dialog: tabs, inline Mod Z with hoverable glossary terms, Preference placement, news and bug-report links', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run', timeout: 90000 }, async () => {
  const { startServer } = await import('../../server/index.js');
  const puppeteer = (await import('puppeteer-core')).default;
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio', ...gpuArgs()] });
  const errors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const txt = m.text();
      if (txt.includes('Failed to load resource:') || txt.includes('/fonts/fonts.css')) return;
      errors.push(`console.error: ${txt}`);
    });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('sp.name', 'Kaltsit');
      sessionStorage.setItem('sp.entered', '1');
      localStorage.setItem('sp.pref.lang', JSON.stringify('en'));
    });
    await seedReleaseRead(page);
    await page.goto(`http://127.0.0.1:${srv.port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online' && !!document.querySelector('.lobby-screen'), { timeout: 30000 });

    // 1. Update news banner (#256) and Preference: Vanilla only position above matchmaking (#252)
    await page.waitForSelector('.search-news__title');
    assert.match(await page.$eval('.search-news__title', (e) => e.textContent.replace(/\u2060/g, '')), /Update 0\.3\.4-13/);
    const prefCheck = await page.evaluate(() => {
      const area = document.querySelector('.hub-entries-area');
      const pref = area?.querySelector('[data-testid="mods-pref"]');
      const entries = area?.querySelector('.hub-entries');
      if (!area || !pref || !entries) return null;
      const pr = pref.getBoundingClientRect();
      const er = entries.getBoundingClientRect();
      return { prefText: pref.textContent.trim(), above: pr.bottom <= er.top + 2 };
    });
    assert.ok(prefCheck && prefCheck.above, `Preference button must sit inside .hub-entries-area above .hub-entries: ${JSON.stringify(prefCheck)}`);

    // 2. Settings → Report a bug link targets YuriRestia with 0.3.4-13 (#257)
    await page.click('.lobby-settings');
    await page.waitForSelector('[data-testid="issue-bug"]');
    const bugHref = await page.$eval('[data-testid="issue-bug"]', (e) => e.getAttribute('href'));
    assert.match(bugHref, /^https:\/\/github\.com\/YuriRestia\/Stronghold-Protocol-EN-translation\/issues\/new\?template=BugReport\.en\.yml&version=0\.3\.4-13/);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="issue-bug"]'));

    // 3. Create room, open Custom Lobby Modifications, check Mod Z inline list + glossary hover (#253, #254, #255)
    assert.equal(await page.evaluate(() => globalThis.__SP__.net.request('room.create', { mode: 'coop', difficulty: 'NORMAL' }).then(() => 'ok', (e) => e?.code || String(e))), 'ok');
    await page.waitForSelector('.room-screen .rules-open', { visible: true, timeout: 15000 });
    await page.click('.room-screen .rules-open');
    await page.waitForSelector('.rules-dialog .rules-tabs');
    const tabs = () => page.$$eval('.rules-dialog .rules-tabs [role=tab]', (els) => els.map((e) => e.textContent.trim()));
    assert.deepEqual(await tabs(), ['Cheats', 'Mod Z', 'Alliance', 'Less luck', 'Risk']);
    assert.ok(await page.$('.rules-dialog [data-rule="extraDeploy"], .rules-dialog .rules-sec'), 'the cheats tab first');
    assert.equal(await page.$('.rules-dialog [data-modz]'), null, 'one tab at a time');

    const tab = (label) => page.evaluate((l) => [...document.querySelectorAll('.rules-dialog .rules-tabs [role=tab]')].find((b) => b.textContent.trim().startsWith(l)).click(), label);
    await tab('Mod Z');
    await page.waitForSelector('.rules-dialog [data-modz]');
    assert.equal((await page.$$('.rules-dialog [data-modz]')).length, MODZ.length, 'one toggle button per module');
    const dialogText = await page.$eval('.rules-dialog', (e) => e.textContent);
    assert.doesNotMatch(dialogText, /<[@$]|<\/>/, 'zero raw rich-text markup in Mod Z dialog');
    assert.doesNotMatch(dialogText, /\(draft\)/i, 'no stale (draft) label');
    assert.doesNotMatch(dialogText, /\bAdjustment\b/, 'no Adjustment label (#72)');
    assert.match(dialogText, /Overrides the module selected in the Operator Loadout menu, for all Doctors who are using this operator in this match\./, 'Mod Z intro text (#75)');
    assert.match(dialogText, /Viviana's Mod V/, 'Mod V label (#72)');
    assert.match(dialogText, /Grants Mlynar membership in \[Durable\]/, 'Viviana V Mlynar Durable grant (#80)');
    assert.match(dialogText, /These memberships are granted while you own a promoted Viviana/, 'Viviana V Alliance explanation (#80)');
    assert.match(dialogText, /Combo: Degenbrecher\. Degenbrecher can be redeployed/, 'Degenbrecher combo uses Degenbrecher (#79)');
    assert.doesNotMatch(dialogText, /Combo: Degenbrecher\. he /i, 'Degenbrecher never uses he (#79)');
    assert.match(dialogText, /Typhon.*SilverAsh/s, 'Typhon V inline text visible');
    const rosaAttrs = await page.$eval('.rules-dialog [data-modz-attrs="uniequip_fishz_poca"]', (e) => e.textContent);
    assert.match(rosaAttrs, /ATK \+700/, 'Mod Z stat bonus visible for Rosa Z (#73)');
    const vvAttrs = await page.$eval('.rules-dialog [data-modz-attrs="uniequip_fishv_vvana"]', (e) => e.textContent);
    assert.match(vvAttrs, /Max HP \+500/, 'Mod V stat bonus visible for Viviana V (#73)');
    assert.match(vvAttrs, /ATK \+100/, 'Mod V stat bonus visible for Viviana V (#73)');
    assert.equal(await page.$('.rules-dialog [data-modz-attrs="uniequip_fishz_kalts2"]'), null, 'no empty attr row for Kaltsit2 Z');

    // Hover and click a status term inside Typhon W inline description
    const coldTerm = await page.$('.rules-dialog [data-modz-op="char_2012_typhon"] [data-term="ba.cold"]');
    assert.ok(coldTerm, 'Typhon W Cold term rendered with [data-term="ba.cold"]');
    await coldTerm.scrollIntoViewIfNeeded();
    await page.hover('.rules-dialog [data-modz-op="char_2012_typhon"] [data-term="ba.cold"]');
    await page.waitForSelector('.term-tip', { visible: true, timeout: 5000 });
    assert.match(await page.$eval('.term-tip__name', (e) => e.textContent), /Cold/);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.term-tip'));

    await page.click('.rules-dialog [data-modz="uniequip_fishz_weedy"]');
    await page.waitForFunction(() => (globalThis.__SP__.store.get().room?.rules?.modZ ?? []).includes('uniequip_fishz_weedy'), { timeout: 10000 });
    await page.click('.rules-dialog [data-modz="uniequip_fishz_typhon"]');
    await page.waitForFunction(() => (globalThis.__SP__.store.get().room?.rules?.modZ ?? []).length === 2, { timeout: 10000 });
    await page.click('.rules-dialog [data-modz="uniequip_fishw_typhon"]');
    await page.waitForFunction(() => (globalThis.__SP__.store.get().room?.rules?.modZ ?? []).includes('uniequip_fishw_typhon'), { timeout: 10000 });
    assert.deepEqual(await page.evaluate(() => globalThis.__SP__.store.get().room.rules.modZ), ['uniequip_fishw_typhon', 'uniequip_fishz_weedy'], 'Typhon W replaces his Z');
    assert.match(await tabs().then((l) => l[1]), /2$/, 'the tab counts the allowed modules');
    assert.match(await page.$eval('.room-screen .rules-open', (e) => e.getAttribute('aria-label')), /Mod Z: Typhon W, Weedy Z/);
    await page.click('.rules-dialog [data-modz="uniequip_fishz_weedy"]');
    await page.waitForFunction(() => (globalThis.__SP__.store.get().room?.rules?.modZ ?? []).length === 1, { timeout: 10000 });

    await tab('Risk');
    await page.waitForFunction(() => !document.querySelector('.rules-dialog [data-modz]'));
    assert.ok(await page.$('.rules-dialog .rules-sec'), 'the risk tab shows its section');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.rules-dialog'));

    // 4. Co-op wide AI seat bot profile picker & info button do not collapse or overlap (#74)
    assert.equal(await page.evaluate(() => globalThis.__SP__.net.request('room.addBot', { lang: 'en' }).then(() => 'ok', (e) => e?.code || String(e))), 'ok');
    await page.waitForSelector('.rseat.is-bot [data-testid="seat-bot"]', { visible: true, timeout: 10000 });
    for (const vp of [{ width: 1280, height: 720 }, { width: 1024, height: 600 }]) {
      await page.setViewport({ ...vp, deviceScaleFactor: 1 });
      await new Promise((r) => setTimeout(r, 80));
      const box = await page.evaluate(() => {
        const seat = document.querySelector('.rseat.is-bot');
        const pick = seat?.querySelector('[data-testid="seat-bot"]');
        const info = seat?.querySelector('[data-testid="seat-bot-info"]');
        const who = seat?.querySelector('.rseat__who');
        if (!seat || !pick || !info || !who) return null;
        const sr = seat.getBoundingClientRect().toJSON();
        const pr = pick.getBoundingClientRect().toJSON();
        const ir = info.getBoundingClientRect().toJSON();
        const wr = who.getBoundingClientRect().toJSON();
        return { sr, pr, ir, wr };
      });
      assert.ok(box, `bot seat controls visible at ${vp.width}x${vp.height}`);
      assert.ok(box.pr.width >= 100 && box.pr.height >= 16, `bot picker collapsed at ${vp.width}x${vp.height}: ${JSON.stringify(box.pr)}`);
      assert.ok(box.ir.left >= box.pr.right - 1, `bot info overlaps picker at ${vp.width}x${vp.height}: ${JSON.stringify(box)}`);
      assert.ok(box.pr.left >= box.sr.left && box.ir.right <= box.sr.right + 1, `bot bar exceeds card bounds at ${vp.width}x${vp.height}`);
      if (vp.width >= 1280) assert.ok(box.wr.width >= 40, `bot name crushed at ${vp.width}x${vp.height}: ${box.wr.width}`);
    }
    await page.select('.rseat.is-bot [data-testid="seat-bot"]', 'evobot');
    await page.waitForFunction(() => document.querySelector('.rseat.is-bot [data-testid="seat-bot"]')?.value === 'evobot', { timeout: 10000 });
    await page.click('.rseat.is-bot [data-testid="seat-bot-info"]');
    await page.waitForSelector('.botinfo__bot', { visible: true, timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.botinfo__bot'));

    assert.deepEqual(errors, [], 'no browser console/page errors');
    await page.screenshot({ path: process.env.SP_SHOT ?? '/dev/null' }).catch(() => {});
  } finally { await browser.close(); await srv.close(); }
});
