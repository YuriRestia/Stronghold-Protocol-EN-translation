// GitHub #93: Lobby rules auto-restore notice and persistent category summary below the edit button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_RULES } from '../../shared/rules.js';

function makeDom() {
  class Node {
    constructor(t) { this.nodeType = t; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; }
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
  }
  class El extends Node { constructor(tag) { super(1); this.tagName = tag; } }
  class Txt extends Node { constructor(d) { super(3); this.data = String(d); } }
  const doc = {
    createElement: (tag) => new El(tag),
    createElementNS: (_ns, tag) => new El(tag),
    createTextNode: (d) => new Txt(d),
    createComment: () => new Node(8),
  };
  globalThis.document = doc;
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const textOf = (n) => (n.nodeType === 3 ? n.data : (n.childNodes || []).map(textOf).join(''));
  const hasTestId = (n, id) => n.nodeType === 1 && (n.attributes['data-testid'] === id || (n.childNodes || []).some((c) => hasTestId(c, id)));
  return { doc, textOf, hasTestId };
}

const { doc, textOf, hasTestId } = makeDom();
const { render } = await import('../../public/vendor/preact.module.js');
const { html } = await import('../../public/js/ui/components.js');
const { rulesCategoryCounts, RulesStatusNote } = await import('../../public/js/ui/lobbyRules.js');

test('rulesCategoryCounts categorizes cheats (including per-op modZ), risk total, and other customizations', () => {
  assert.deepEqual(rulesCategoryCounts(DEFAULT_RULES), { cheats: 0, risk: 0, other: 0 });
  const mixed = {
    ...DEFAULT_RULES,
    extraFunds: true,
    modZ: ['uniequip_fishv_typhon', 'uniequip_fishz_kalts2'],
    ccBoss: 2,
    victoriaMod: 'B',
    stage: 'act1autochess_m01',
  };
  assert.deepEqual(rulesCategoryCounts(mixed), { cheats: 3, risk: 2, other: 2 });
});

test('RulesStatusNote renders nothing for vanilla, both lines when restored, and counts-only once dialog opened', () => {
  const mount = doc.createElement('div');
  render(html`<${RulesStatusNote} rules=${DEFAULT_RULES} restored=${true} />`, mount);
  assert.equal(textOf(mount), '');

  const custom = { ...DEFAULT_RULES, extraDeploy: true, ccBoss: 1, lateranoMod: 'B' };
  render(html`<${RulesStatusNote} rules=${custom} restored=${true} />`, mount);
  assert.equal(hasTestId(mount, 'room-rules-restored'), true);
  assert.equal(hasTestId(mount, 'room-rules-counts'), true);

  render(html`<${RulesStatusNote} rules=${custom} restored=${false} />`, mount);
  assert.equal(hasTestId(mount, 'room-rules-restored'), false);
  assert.equal(hasTestId(mount, 'room-rules-counts'), true);
});

test('room.js clears restored notice on opening rules dialog and renders RulesStatusNote in footer', () => {
  const src = fs.readFileSync(new URL('../../public/js/screens/room.js', import.meta.url), 'utf8');
  assert.match(src, /setRulesOpen\(true\);\s*setRulesRestored\(false\);/);
  assert.match(src, /<\$\{RulesStatusNote\} rules=\$\{roomRules\(room\)\} restored=\$\{rulesRestored\} \/>/);
});
