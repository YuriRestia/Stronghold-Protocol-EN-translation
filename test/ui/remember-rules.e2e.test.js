// Real-server browser E2E — GitHub #143: a room this player creates starts with the lobby rules they last set (cheats
// too), and the rules dialog's "Clear all" sets them back to the original game (remembered too, so the next room starts
// plain). A vanilla search, which clears the room's rules, does not erase them; a guest who takes a room over neither
// gets their own rules there nor keeps that room's. The pure parts: test/ui/remember-rules.test.js.
//
//   SP_E2E=1 node --test test/ui/remember-rules.e2e.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Client, ROOT, hasChrome, sleep, startRealServer } from '../e2e/client.mjs';

const ENABLED = process.env.SP_E2E === '1' && hasChrome() && existsSync(path.join(ROOT, 'public/assets'));

const request = (c, t, body) => c.page.evaluate(async (t, body) => {
  const { net } = await import('/js/net.js');
  return net.request(t, body).then(() => 'ok', (e) => e?.code || 'error');
}, t, body);
/** Waits until the page's room rules satisfy `pred` (the store's room.state). */
const waitRules = (c, src, what) => c.page.waitForFunction(`(() => { const r = globalThis.__SP__.store.get().room?.rules; return !!r && (${src})(r); })()`, { timeout: 15000 })
  .catch((e) => { throw new Error(`${c.label}: ${what}: ${e.message}`); });
const pref = (c) => c.page.evaluate(() => JSON.parse(localStorage.getItem('sp.pref.lobby.rules') || 'null'));
/** Waits until the remembered extraFunds is `v` (saved once the server has answered, not with the room.state). */
const waitPref = (c, v, what) => c.page.waitForFunction((v) => JSON.parse(localStorage.getItem('sp.pref.lobby.rules') || 'null')?.extraFunds === v, { timeout: 10000 }, v)
  .catch((e) => { throw new Error(`${c.label}: ${what}: ${e.message}`); });
const leave = async (c) => {
  assert.equal(await request(c, 'room.leave', {}), 'ok');
  await c.page.evaluate(() => globalThis.__SP__.store.set({ room: null })); // as test/ui/sweep.e2e.test.js
};
const create = async (c) => {
  assert.equal(await request(c, 'room.create', { mode: 'coop', difficulty: 'NORMAL' }), 'ok');
  await c.waitFor((s) => !!s.room?.code, 'a room');
};

describe('#143 remembered lobby rules (real server)', { skip: !ENABLED && 'set SP_E2E=1 (Chrome + public/assets)' }, () => {
  test('the owner\'s rules come back in their next room, a vanilla search in between; Clear all; the next room is plain', { timeout: 3 * 60 * 1000 }, async () => {
    const srv = await startRealServer();
    const P = (await import('puppeteer-core')).default;
    const host = new Client(P, srv.base, 'host', { prefix: 'remember-rules' });
    try {
      await host.open();
      await host.enter('凯尔希');
      await create(host);
      await host.click('.rules-open');
      await host.click('[data-rule="extraFunds"]');
      await waitRules(host, '(r) => r.extraFunds === true', 'the cheat is on');
      await waitPref(host, true, 'and remembered');
      // a vanilla search clears the room's rules: not the owner's doing
      assert.equal(await request(host, 'room.search', { on: true }), 'ok');
      await waitRules(host, '(r) => r.extraFunds === false', 'the search cleared them');
      assert.equal(await request(host, 'room.search', { on: false }), 'ok');
      await sleep(1000);
      assert.equal((await pref(host)).extraFunds, true, 'still remembered');
      await leave(host);
      // room 2: the remembered rules come back by themselves
      await create(host);
      await waitRules(host, '(r) => r.extraFunds === true', 'room 2 restored');
      // Clear all, through the dialog
      await host.click('.rules-open');
      await host.click('.rules-clear');
      await waitRules(host, '(r) => r.extraFunds === false', 'cleared');
      await waitPref(host, false, 'remembered too');
      await host.shot('cleared');
      await leave(host);
      await create(host);
      await sleep(1500);
      await waitRules(host, '(r) => r.extraFunds === false', 'room 3 is plain');
    } finally {
      await host.close();
      await srv.close?.();
    }
  });

  test('a guest who takes the room over: their own rules stay out of it, its rules are not remembered', { timeout: 3 * 60 * 1000 }, async () => {
    const srv = await startRealServer();
    const P = (await import('puppeteer-core')).default;
    const host = new Client(P, srv.base, 'host', { prefix: 'remember-rules' });
    const guest = new Client(P, srv.base, 'guest', { prefix: 'remember-rules' });
    try {
      for (const [c, name] of [[host, '凯尔希'], [guest, '阿米娅']]) { await c.open(); await c.enter(name); }
      await guest.page.evaluate(() => localStorage.setItem('sp.pref.lobby.rules', JSON.stringify({ doubleLp: true })));
      await create(host);
      const code = await host.page.evaluate(() => globalThis.__SP__.store.get().room.code);
      await host.click('.rules-open');
      await host.click('[data-rule="extraFunds"]');
      await waitRules(host, '(r) => r.extraFunds === true', 'the host\'s cheat');
      assert.equal(await request(guest, 'room.join', { code }), 'ok');
      await waitRules(guest, '(r) => r.extraFunds === true', 'the guest sees it');
      await leave(host);
      await guest.page.waitForFunction(() => { const s = globalThis.__SP__.store.get(); return !!s.room?.hostId && s.room.hostId === s.me?.playerId; }, { timeout: 15000 });
      await sleep(1500);
      await waitRules(guest, '(r) => r.extraFunds === true && r.doubleLp === false', 'their own rules are not put on it');
      const p = await pref(guest);
      assert.ok(p.doubleLp === true && !p.extraFunds, `nor its rules remembered: ${JSON.stringify(p)}`);
      // the room they create next has their own
      await leave(guest);
      await create(guest);
      await waitRules(guest, '(r) => r.doubleLp === true && r.extraFunds === false', 'their own room');
    } finally {
      await host.close();
      await guest.close();
      await srv.close?.();
    }
  });
});
