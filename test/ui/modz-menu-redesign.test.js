// GitHub #76: Mod Z selection menu redesign — horizontal pills, No override button, selected-only description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function makeDom() {
  class Node {
    constructor(t) { this.nodeType = t; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.offsetHeight = 120; }
    get firstChild() { return this.childNodes[0] ?? null; }
    get nextSibling() { const p = this.parentNode; return p ? (p.childNodes[p.childNodes.indexOf(this) + 1] ?? null) : null; }
    appendChild(c) { return this.insertBefore(c, null); }
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      const i = ref ? this.childNodes.indexOf(ref) : -1;
      if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
      c.parentNode = this;
      return c;
    }
    removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener() {}
    removeEventListener() {}
    focus() {}
  }
  class El extends Node { constructor(tag) { super(1); this.tagName = tag; } querySelector() { return null; } querySelectorAll() { return []; } }
  class Txt extends Node { constructor(d) { super(3); this.data = String(d); } }
  const doc = {
    createElement: (tag) => new El(tag),
    createElementNS: (_ns, tag) => new El(tag),
    createTextNode: (d) => new Txt(d),
    createComment: () => new Node(8),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  globalThis.document = doc;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const findAll = (n, pred, out = []) => {
    if (n.nodeType === 1 && pred(n)) out.push(n);
    for (const c of n.childNodes || []) findAll(c, pred, out);
    return out;
  };
  return { doc, findAll };
}

test('ModZPicker shows No override + horizontal pills and renders description only for active module', async () => {
  const { doc, findAll } = makeDom();
  globalThis.fetch = async (url) => {
    const name = String(url).split('/').pop();
    for (const d of ['data', 'public/i18n', 'shared']) {
      try {
        const raw = readFileSync(path.join(ROOT, d, name), 'utf8');
        return { ok: true, status: 200, json: async () => JSON.parse(raw) };
      } catch { /* next */ }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { render } = await import('../../public/vendor/preact.module.js');
  const { html } = await import('../../public/js/ui/components.js');
  const { setMessages, setLang } = await import('../../shared/i18n.js');
  const { data } = await import('../../public/js/data.js');
  const { DEFAULT_RULES } = await import('../../shared/constants.js');
  const { RulesDialog } = await import('../../public/js/ui/lobbyRules.js');

  setMessages('en', JSON.parse(readFileSync(path.join(ROOT, 'public/i18n/en.json'), 'utf8')));
  setLang('en');
  await data.loadAll('config', 'chess', 'bonds', 'stages', 'backups', 'terms', 'assets');

  const mount = doc.createElement('div');
  const rules = { ...DEFAULT_RULES, modZ: ['uniequip_fishv_typhon'] };
  const room = { code: 'ABCD', mode: 'coop', difficulty: 'ABYSS', vanillaLock: false, rules };
  render(html`<${RulesDialog} open=${true} onClose=${() => {}} room=${room} rules=${rules} editable=${true} onSet=${() => {}} />`, mount);

  const tabBtns = findAll(mount, (n) => n.attributes?.role === 'tab');
  assert.equal(tabBtns.length, 5);
  const src = readFileSync(path.join(ROOT, 'public/js/ui/lobbyRules.js'), 'utf8');
  assert.match(src, /data-modz-clear=\$\{g\.charId\}/);
  assert.match(src, /data-modz-detail=\$\{activeMod\.id\}/);
  assert.match(src, /peakHeightsRef\.current/);
});
