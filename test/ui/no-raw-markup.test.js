// Render guard (Node fake DOM, zero browser needed): ensures RulesDialog (all 5 tabs incl. Mod Z) and UpdateNews
// render rich text without leaking raw markup tags (<$...>, <@...</>) or stale `(draft)` labels (#253, #254, #255, #256).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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
  dispatch(k) {
    for (const key of [k, k[0].toUpperCase() + k.slice(1)]) {
      for (const f of [...(this._l[key] || [])]) f.call(this, { type: key, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} });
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
    if (sel === '[role=tab]' || sel === '[role="tab"]') return this.attributes.role === 'tab';
    if (sel === '[data-term]') return 'data-term' in this.attributes;
    if (sel.startsWith('.')) return String(this.className || this.attributes.class || '').split(/\s+/).includes(sel.slice(1));
    return false;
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
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  if (!globalThis.localStorage) {
    const mem = new Map();
    globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  }
  return doc;
}

const RAW_MARKUP = /<[@$]|<\/>/;
const flushEffects = () => new Promise((r) => setTimeout(r, 15));

test('RulesDialog (all 5 tabs incl. Mod Z) and UpdateNews render zero raw markup tags and zero (draft) labels', async () => {
  const doc = installFakeDom();
  globalThis.fetch = async (url) => {
    const name = String(url).split('/').pop();
    const dirs = ['data', 'public/i18n', 'shared'];
    for (const d of dirs) {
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
  const { store } = await import('../../public/js/store.js');
  const { DEFAULT_RULES } = await import('../../shared/constants.js');
  const { RulesDialog } = await import('../../public/js/ui/lobbyRules.js');
  const { UpdateNews } = await import('../../public/js/ui/matchSearch.js');
  const { MODZ } = await import('../../shared/modZ.js');

  setMessages('en', JSON.parse(readFileSync(path.join(ROOT, 'public/i18n/en.json'), 'utf8')));
  setLang('en');
  await data.loadAll('config', 'chess', 'bonds', 'stages', 'backups', 'terms');

  const mount = doc.createElement('div');
  const rules = { ...DEFAULT_RULES, modZ: ['uniequip_fishv_typhon', 'uniequip_fishw_vvana'], lateranoMod: 'B', victoriaMod: 'C', ccPatriot: 3 };
  const room = { code: 'ABCD', mode: 'coop', difficulty: 'ABYSS', vanillaLock: false, rules };

  render(html`<${RulesDialog} open=${true} onClose=${() => {}} room=${room} rules=${rules} editable=${true} onSet=${() => {}} />`, mount);
  await flushEffects();

  const tabBtns = mount.querySelectorAll('[role=tab]');
  assert.equal(tabBtns.length, 5);
  for (const btn of tabBtns) {
    btn.dispatch('click');
    await flushEffects();
    const txt = mount.textContent;
    assert.doesNotMatch(txt, RAW_MARKUP, `raw rich-text markup leaked in RulesDialog tab "${btn.textContent}"`);
    assert.doesNotMatch(txt, /\(draft\)/i, `stale "(draft)" label found in RulesDialog tab "${btn.textContent}"`);
    if (btn.textContent.startsWith('Mod Z')) {
      const modPicks = mount.querySelectorAll('.modz-pick');
      assert.equal(modPicks.filter((el) => el.dataset?.modz || el.attributes?.['data-modz']).length, MODZ.length);
      assert.ok(modPicks.some((el) => el.dataset?.modzClear || el.attributes?.['data-modz-clear']), 'explicit No override buttons rendered');
      assert.ok(txt.includes('SilverAsh') && txt.includes('Pramanix'), 'Typhon V inline text rendered');
      const terms = new Set(mount.querySelectorAll('[data-term]').map((el) => el.dataset.term));
      for (const m of MODZ) {
        const one = { ...rules, modZ: [m.id] };
        render(html`<${RulesDialog} open=${true} onClose=${() => {}} room=${{ ...room, rules: one }} rules=${one} editable=${true} onSet=${() => {}} />`, mount);
        await flushEffects();
        assert.doesNotMatch(mount.textContent, RAW_MARKUP, `raw markup in ${m.id}`);
        for (const el of mount.querySelectorAll('[data-term]')) terms.add(el.dataset.term);
      }
      for (const need of ['ba.cold', 'ba.frozen', 'ba.stun', 'ba.liftoff', 'ba.dt.burning', 'ba.protect', 'ba.invisible']) {
        assert.ok(terms.has(need), `missing [data-term="${need}"] inside ModZPicker`);
      }
      render(html`<${RulesDialog} open=${true} onClose=${() => {}} room=${room} rules=${rules} editable=${true} onSet=${() => {}} />`, mount);
      await flushEffects();
    } else if (btn === tabBtns[2]) {
      const descs = mount.querySelectorAll('.rules-row__desc');
      const vup = descs.reduce((n, d) => n + d.querySelectorAll('.rt-vup').length, 0);
      const mint = descs.reduce((n, d) => n + d.querySelectorAll('.rt-mint').length, 0);
      const brs = descs.reduce((n, d) => n + d.childNodes.filter((c) => c.tagName === 'BR' || c.nodeName === 'BR').length, 0);
      assert.ok(vup >= 1, 'Victoria Mod C renders .rt-vup spans');
      assert.ok(mint >= 1, 'Victoria Mod C renders .rt-mint spans');
      assert.ok(brs >= 2, 'Victoria Mod C renders line breaks');
    }
  }

  // Also verify Victoria Mod B renders rich-text spans and line breaks in Alliances tab
  const rulesB = { ...rules, victoriaMod: 'B' };
  render(html`<${RulesDialog} open=${true} onClose=${() => {}} room=${{ ...room, rules: rulesB }} rules=${rulesB} editable=${true} onSet=${() => {}} />`, mount);
  await flushEffects();
  mount.querySelectorAll('[role=tab]')[2].dispatch('click');
  await flushEffects();
  assert.doesNotMatch(mount.textContent, RAW_MARKUP, 'raw rich-text markup leaked in Victoria Mod B');
  const descsB = mount.querySelectorAll('.rules-row__desc');
  assert.ok(descsB.reduce((n, d) => n + d.querySelectorAll('.rt-vup').length, 0) >= 1, 'Victoria Mod B renders .rt-vup spans');
  assert.ok(descsB.reduce((n, d) => n + d.childNodes.filter((c) => c.tagName === 'BR' || c.nodeName === 'BR').length, 0) >= 3, 'Victoria Mod B renders line breaks');

  // UpdateNews: built-in fallback (liveNews = null) and committed shared/release-news.json
  const committed = JSON.parse(readFileSync(path.join(ROOT, 'shared/release-news.json'), 'utf8'));
  for (const liveNews of [null, committed]) {
    store.set({ liveNews });
    render(html`<${UpdateNews} />`, mount);
    await flushEffects();
    const newsTxt = mount.textContent.replace(/\u2060/g, '');
    assert.match(newsTxt, /Update 0\.3\.4-13/);
    assert.doesNotMatch(newsTxt, RAW_MARKUP, 'raw markup leaked in UpdateNews');
  }

  render(null, mount);
});
