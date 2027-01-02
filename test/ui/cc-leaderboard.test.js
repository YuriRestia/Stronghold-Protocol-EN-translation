// test/ui/cc-leaderboard.test.js — UI tests for UpdateNews carousel, NewsFullModal, and CcLeaderboardModal (#250).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RAW_MARKUP = /<[@$]|<\/>/;
const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));

class FakeNode {
  constructor(t) {
    this.nodeType = t;
    this.childNodes = [];
    this.parentNode = null;
    this.style = new Proxy({ setProperty() {}, removeProperty() {} }, { set: (o, k, v) => ((o[k] = v), true) });
    this.attributes = {};
    this.dataset = {};
    this._l = {};
    this.className = '';
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.childNodes.indexOf(this); return p.childNodes[i + 1] ?? null; }
  get previousSibling() { const p = this.parentNode; if (!p) return null; const i = p.childNodes.indexOf(this); return i > 0 ? p.childNodes[i - 1] : null; }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c);
    else this.childNodes.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; }
  remove() { this.parentNode?.removeChild(this); }
  replaceChild(n, o) { this.insertBefore(n, o); this.removeChild(o); return o; }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; if (k.startsWith('data-')) delete this.dataset[k.slice(5)]; }
  hasAttribute(k) { return k in this.attributes; }
  setAttributeNS(_, k, v) { this.setAttribute(k, v); }
  removeAttributeNS(_, k) { this.removeAttribute(k); }
  addEventListener(k, f) { (this._l[k] ||= []).push(f); }
  removeEventListener(k, f) { this._l[k] = (this._l[k] || []).filter((x) => x !== f); }
  dispatch(k, extra = {}) {
    const lk = k.toLowerCase();
    for (const [key, fns] of Object.entries(this._l)) {
      if (key.toLowerCase() !== lk) continue;
      for (const f of [...fns]) f.call(this, { type: key, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...extra });
    }
  }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel) {
    const out = [];
    const visit = (n) => {
      if (n.nodeType !== 1) return;
      if (n.matches(sel)) out.push(n);
      for (const c of n.childNodes) visit(c);
    };
    for (const c of this.childNodes) visit(c);
    return out;
  }
  matches(sel) {
    const dm = sel.match(/^\[data-testid="([^"]+)"\]$/);
    if (dm) return this.attributes['data-testid'] === dm[1];
    if (sel.startsWith('.')) return String(this.className || this.attributes.class || '').split(/\s+/).includes(sel.slice(1));
    return this.localName === sel;
  }
  focus() {}
  blur() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 20, right: 100, bottom: 20 }; }
  closest() { return null; }
  get ownerDocument() { return globalThis.document; }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(globalThis.document.createTextNode(String(v))); }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join(''); }
}

function installFakeDom() {
  const winListeners = {};
  const doc = {
    createElement: (t) => Object.assign(new FakeNode(1), { localName: t, nodeName: t.toUpperCase(), tagName: t.toUpperCase(), onclick: null }),
    createElementNS: (_, t) => doc.createElement(t),
    createTextNode: (d) => Object.assign(new FakeNode(3), { data: String(d) }),
    createComment: () => new FakeNode(8),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    activeElement: null,
  };
  doc.body = doc.createElement('body');
  doc.documentElement = doc.createElement('html');
  globalThis.document = doc;
  globalThis.window = globalThis;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.HTMLElement = FakeNode;
  globalThis.addEventListener = (k, f) => { (winListeners[k] ||= []).push(f); };
  globalThis.removeEventListener = (k, f) => { winListeners[k] = (winListeners[k] || []).filter((x) => x !== f); };
  globalThis.dispatch = (k, ev = {}) => {
    for (const f of [...(winListeners[k] || [])]) f({ type: k, target: doc.body, preventDefault() {}, stopPropagation() {}, ...ev });
  };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  return doc;
}

const SAMPLE_PREVIEW = {
  v: 1,
  updatedAt: '2026-12-30T10:00:00.000Z',
  recentBest: {
    bucket: 'solo:vanilla-unseeded',
    buckets: ['solo:vanilla-unseeded'],
    entry: {
      id: 'rec-1',
      risk: 35,
      hiddenCleared: true,
      date: '2026-12-30',
      durationMs: 725000,
      players: [{ seat: 's0', human: true, publicName: null, lp: 12, alive: true }],
    },
  },
  randomTop: {
    bucket: 'party2to4:no-cheat-seeded',
    entry: {
      id: 'rec-2',
      risk: 28,
      hiddenCleared: false,
      date: '2026-12-29',
      durationMs: 910000,
      players: [
        { seat: 's0', human: true, publicName: 'DoctorFish', lp: 5, alive: true },
        { seat: 's1', human: false, botPersonality: 'evobot', lp: 0, alive: false },
      ],
    },
  },
  nonEmptyCount: 2,
};

const SAMPLE_STORE = {
  v: 1,
  limit: 100,
  updatedAt: '2026-12-30T10:00:00.000Z',
  buckets: {
    'solo:vanilla-unseeded': [
      {
        id: 'run-1',
        risk: 35,
        baseRisk: 32,
        autoRisk: 3,
        hiddenReached: true,
        hiddenCleared: true,
        partyBucket: 'solo',
        ruleBuckets: ['vanilla-unseeded', 'no-cheat-unseeded', 'no-cheat-seeded', 'some-cheat-seeded'],
        clearedAt: '2026-12-30T10:00:00.000Z',
        date: '2026-12-30',
        durationMs: 725000,
        appVersion: '0.3.4-13',
        stageId: 'act1autochess_m03',
        bossId: 'enemy_1533_stmkgt',
        hiddenBossId: 'enemy_2048_smgrd',
        bans: ['lateranoShip'],
        riskTags: { ccPatriot: 3 },
        awarded: { ccSwift: 1 },
        lobbyRules: { ccPatriot: 3, autoAward: true },
        players: [
          {
            seat: 's0',
            human: true,
            publicName: null,
            botPersonality: null,
            bandId: 'band_pith',
            lp: 12,
            alive: true,
            bonds: [{ id: 'egirShip', tier: 2, layers: 24, count: 6 }],
            lineup: [{ id: 'chess_char_6_03_a', golden: true, tier: 6, items: ['chess_item_3_10_e_b'] }],
          },
          {
            seat: 's1',
            human: false,
            publicName: null,
            botPersonality: 'evobot',
            bandId: 'band_amiya',
            lp: 0,
            alive: false,
            bonds: [],
            lineup: null,
          },
        ],
      },
    ],
    'party2to4:some-cheat-seeded': [
      {
        id: 'run-legacy',
        risk: 18,
        baseRisk: 18,
        autoRisk: 0,
        hiddenReached: false,
        hiddenCleared: false,
        partyBucket: 'party2to4',
        ruleBuckets: ['some-cheat-seeded'],
        clearedAt: '2026-12-01T00:00:00.000Z',
        date: '2026-12-01',
        durationMs: null,
        appVersion: null,
        stageId: null,
        bossId: null,
        hiddenBossId: null,
        bans: [],
        riskTags: {},
        awarded: {},
        lobbyRules: {},
        players: [
          { seat: 's0', human: true, publicName: 'Komi', lp: null, alive: true, bonds: [], lineup: null },
        ],
      },
    ],
  },
  recentBest: [],
};

async function setup() {
  const doc = installFakeDom();
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/api/cc-leaderboard/preview')) {
      return { ok: true, status: 200, json: async () => SAMPLE_PREVIEW };
    }
    if (s.includes('/api/cc-leaderboard')) {
      return { ok: true, status: 200, json: async () => SAMPLE_STORE };
    }
    const name = s.split('/').pop();
    for (const d of ['data', 'public/i18n', 'shared']) {
      try {
        const body = readFileSync(path.join(ROOT, d, name), 'utf8');
        return { ok: true, status: 200, json: async () => JSON.parse(body) };
      } catch { /* next */ }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { render } = await import('../../public/vendor/preact.module.js');
  const { html } = await import('../../public/js/ui/components.js');
  const { setMessages, setLang } = await import('../../shared/i18n.js');
  const { data } = await import('../../public/js/data.js');
  setMessages('en', JSON.parse(readFileSync(path.join(ROOT, 'public/i18n/en.json'), 'utf8')));
  setLang('en');
  await data.loadAll('config', 'chess', 'bonds', 'items', 'bands', 'stages', 'bosses', 'enemies', 'backups', 'assets');
  return { doc, mem, render, html };
}

test('UpdateNews 2-slide carousel: auto-swipe, manual controls, arrow keys, and expand hint', async () => {
  const { doc, mem, render, html } = await setup();
  const { UpdateNews } = await import('../../public/js/ui/matchSearch.js');
  const { CC_HINT_BOX_PREF } = await import('../../public/js/ui/ccLeaderboard.js');
  const mount = doc.createElement('div');

  render(html`<${UpdateNews} autoSwipeMs=${60} initialPreview=${SAMPLE_PREVIEW} />`, mount);
  try {
    await flush(15);
    assert.match(mount.textContent.replace(/\u2060/g, ''), /Update 0\.3\.4-13/);
    assert.equal(mount.querySelectorAll('[data-testid="news-expand-hint"]').length, 1);

    // Auto-swipe advances to slide 1 (SPA-CC Leaderboard preview) after 1 interval (60ms < 90ms < 120ms)
    await flush(80);
    assert.ok(mount.textContent.includes('SPA-CC Leaderboard'));
    assert.ok(mount.textContent.includes('[REDACTED]'));
    assert.ok(mount.textContent.includes('DoctorFish'));

    // Clicking prev returns to slide 0 and disables auto-swipe permanently
    mount.querySelector('[data-testid="news-prev"]').dispatch('click');
    await flush(25);
    assert.match(mount.textContent.replace(/\u2060/g, ''), /Update 0\.3\.4-13/);
    await flush(100);
    assert.match(mount.textContent.replace(/\u2060/g, ''), /Update 0\.3\.4-13/, 'auto-swipe stays off after interaction');

    // ArrowRight while hovering switches to slide 1
    const aside = mount.querySelector('aside');
    aside.dispatch('mouseenter');
    await flush(10);
    globalThis.window.dispatch('keydown', { key: 'ArrowRight' });
    await flush(15);
    assert.ok(mount.textContent.includes('SPA-CC Leaderboard'));

    // Clicking stage opens CcLeaderboardModal and permanently disables the "Click to expand" hint
    mount.querySelector('[data-testid="news-stage"]').dispatch('click');
    await flush(20);
    assert.equal(mem.get('sp.pref.' + CC_HINT_BOX_PREF), 'true');
    assert.equal(mount.querySelectorAll('[data-testid="news-expand-hint"]').length, 0);
    assert.equal(mount.querySelectorAll('[data-testid="cc-lb-list"]').length, 1);
  } finally {
    render(null, mount);
  }
});

test('CcLeaderboardModal: 3x4 matrix, (?) guide, row expand, [REDACTED] privacy note, and legacy fallback', async () => {
  const { doc, mem, render, html } = await setup();
  const { CcLeaderboardModal, CC_HINT_ROW_PREF, formatDuration } = await import('../../public/js/ui/ccLeaderboard.js');
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(725000), '12:05');

  const mount = doc.createElement('div');
  render(html`<${CcLeaderboardModal} open=${true} onClose=${() => {}} initialData=${SAMPLE_STORE} />`, mount);
  await flush(20);

  // All 12 category buttons exist
  assert.equal(mount.querySelectorAll('.cc-lb-cat').length, 12);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-row"]').length, 1);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-row-hint"]').length, 1);

  // Toggle (?) category guide
  mount.querySelector('[data-testid="cc-lb-help-btn"]').dispatch('click');
  await flush(15);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-help"]').length, 1);

  // Expand first row -> removes hint permanently, renders full details + red 0 LP + AUTO chip + [REDACTED] (?) note
  mount.querySelector('.cc-lb-row__summary').dispatch('click');
  await flush(20);
  assert.equal(mem.get('sp.pref.' + CC_HINT_ROW_PREF), 'true');
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-row-hint"]').length, 0);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-detail"]').length, 1);
  assert.ok(mount.textContent.includes('[REDACTED]'));
  assert.ok(mount.textContent.includes('Evobot'));
  assert.ok(mount.textContent.includes('AUTO'));
  assert.equal(mount.querySelectorAll('.cc-lb-lp--dead').length, 1);

  mount.querySelector('[data-testid="cc-lb-privacy-btn"]').dispatch('click');
  await flush(15);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-privacy-note"]').length, 1);
  assert.doesNotMatch(mount.textContent, RAW_MARKUP, 'zero raw markup leaked');

  // Switch to bucket with legacy record missing duration/boss/lineup
  mount.querySelector('[data-testid="cc-cat-party2to4:some-cheat-seeded"]').dispatch('click');
  await flush(20);
  assert.equal(mount.querySelectorAll('[data-testid="cc-lb-row"]').length, 1);
  mount.querySelector('.cc-lb-row__summary').dispatch('click');
  await flush(20);
  assert.ok(mount.textContent.includes('Komi'));
  assert.ok(mount.textContent.includes('—'));

  render(null, mount);
});
