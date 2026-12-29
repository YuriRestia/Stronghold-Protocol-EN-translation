// test/render/sandbox-inspector.test.js — unit tests for the Sandbox Inspector helpers,
// Effect/OfficialFx/SpineActor inspect hooks, and facing-aware cardPlace compatibility.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';
import { OfficialFx } from '../../public/js/render/vfx/system.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { shortOverlayLabel, layoutOverlayLabels, hitTestVfxItem, findOverlayLabelAt } from '../../public/js/render/app.js';
import {
  roleColor,
  cycleStackIndex,
  formatPickerBreadcrumb,
  fxViewerUrl,
  basenameOf,
  friendlyRoleLabel,
  friendlyPartLabel,
  numberDuplicateUnits,
  buildNodeTree,
  buildSpineHierarchy,
  groupEffectsForUnit,
  groupEffectsByKey,
  filterTraceEntries,
  createSandboxInspector,
} from '../../public/dev/sandbox-inspector.js';
import { cardPlace } from '../../public/dev/sandbox-units.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));

const TEST_MAT = {
  name: 'm',
  shader: 'Torappu/Particles/Additive',
  passes: [{ blend: ['SrcAlpha', 'One', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
  queue: 'Transparent',
  keywords: [],
  floats: { _MainTexChannel: 0 },
  colors: { _TintColor: [1, 1, 1, 1] },
  textures: { _MainTex: { tex: 't', st: [1, 1, 0, 0] } },
};

const rootNode = (behaviours = []) => ({
  id: 0,
  name: 'root',
  parent: null,
  children: [],
  active: true,
  pos: [0, 0, 0],
  rot: [0, 0, 0, 1],
  scale: [1, 1, 1],
  behaviours,
});

const peBehaviour = (fields = {}) => ({
  class: 'ParticleEffect',
  enabled: true,
  fields: { _delayToPlay: 0, _delayToFinish: 0, _maxLifetime: -1, _isLoop: 0, _rotateType: 0, _spawnLocation: 2, _inactiveOnFinish: [], ...fields },
});

const psNode = (id, parent, o = {}) => ({
  id,
  name: o.name || `ps${id}`,
  parent,
  children: [],
  active: o.active ?? true,
  pos: [0, 0, 0],
  rot: [0, 0, 0, 1],
  scale: [1, 1, 1],
  particleSystem: {
    lengthInSec: o.len ?? 0.5,
    looping: !!o.loop,
    prewarm: false,
    startDelay: 0,
    playOnAwake: true,
    simulationSpeed: 1,
    moveWithTransform: 0,
    scalingMode: 1,
    InitialModule: { startLifetime: o.life ?? 0.3, startSpeed: 0, startSize: 1, startColor: [1, 1, 1, 1], maxNumParticles: 100 },
    EmissionModule: { rateOverTime: o.rate ?? 0, m_Bursts: o.rate ? [] : [{ time: 0, countCurve: 2, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] },
  },
  particleSystemRenderer: { m_Enabled: true, renderMode: 'billboard', renderAlignment: 'view', materials: [0, null], m_SortingOrder: o.order ?? 0 },
  behaviours: o.behaviours || [],
});

function buildDesc(nodes, extra = {}) {
  for (const n of nodes) if (n.parent != null) nodes[n.parent].children.push(n.id);
  return { format: 'fx-prefab', version: 1, key: 'test_fx', nodes, materials: [TEST_MAT], clips: [], textures: ['t'], meshes: [], refs: [], stats: {}, ...extra };
}

function createMockDom() {
  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    add(...names) {
      for (const n of names) this.set.add(n);
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
    }
    toggle(name, force) {
      if (force === undefined) {
        if (this.set.has(name)) {
          this.set.delete(name);
          return false;
        }
        this.set.add(name);
        return true;
      }
      if (force) this.set.add(name);
      else this.set.delete(name);
      return Boolean(force);
    }
    contains(name) {
      return this.set.has(name);
    }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {};
      this.dataset = {};
      this.classList = new FakeClassList(this);
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.value = '';
      this._textContent = '';
      this.scrollTop = 0;
      this.scrollHeight = 100;
      this.clientHeight = 100;
      this.offsetWidth = 220;
      this.offsetHeight = 28;
      this.parentNode = null;
    }
    set className(v) {
      this.classList.set = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    get className() {
      return [...this.classList.set].join(' ');
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    get textContent() {
      if (this.children.length) {
        return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
      }
      return this._textContent;
    }
    get childElementCount() {
      return this.children.filter((c) => typeof c !== 'string').length;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'hidden') this.hidden = true;
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k === 'hidden') this.hidden = false;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n == null) continue;
        if (typeof n !== 'string') n.parentNode = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
      }
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatchEvent(ev) {
      const set = this.listeners.get(ev.type);
      if (set) for (const fn of set) fn(ev);
    }
    click() {
      this.dispatchEvent({ type: 'click', target: this, currentTarget: this, stopPropagation() {}, preventDefault() {} });
    }
    closest() {
      return null;
    }
  }

  const winListeners = new Map();
  const fakeWindow = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, ev) {
      const set = winListeners.get(type);
      if (set) for (const fn of [...set]) fn(ev);
    },
    listenerCount(type) {
      return winListeners.get(type)?.size || 0;
    },
  };

  const body = new FakeElement('body');
  const fakeDocument = {
    body,
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
  };

  return { fakeWindow, fakeDocument, FakeElement };
}

function findButtons(root, predicate) {
  const out = [];
  const walk = (node) => {
    if (!node || typeof node === 'string') return;
    if (node.tagName === 'BUTTON' && predicate(node)) out.push(node);
    for (const c of node.children || []) walk(c);
  };
  walk(root);
  return out;
}

describe('sandbox-inspector pure helpers', () => {
  test('roleColor returns mint for VFX, ice for Spine, and amber for projectiles/hits', () => {
    assert.equal(roleColor(null), '#4ed8af');
    assert.equal(roleColor({ kind: 'vfx', role: 'cast' }), '#4ed8af');
    assert.equal(roleColor({ kind: 'vfx', role: 'tile' }), '#4ed8af');
    assert.equal(roleColor({ kind: 'spine', role: 'cast' }), '#9fd4ff');
    assert.equal(roleColor({ kind: 'vfx', role: 'projectile' }), '#f6a329');
    assert.equal(roleColor({ kind: 'vfx', role: 'hit' }), '#f6a329');
  });

  test('cycleStackIndex wraps forward and backward across depth stack bounds', () => {
    assert.equal(cycleStackIndex(0, 1, 3), 1);
    assert.equal(cycleStackIndex(2, 1, 3), 0);
    assert.equal(cycleStackIndex(0, -1, 3), 2);
    assert.equal(cycleStackIndex(1, -2, 3), 2);
    assert.equal(cycleStackIndex(5, 1, 0), 0);
    assert.equal(cycleStackIndex(0, 1, -4), 0);
  });

  test('formatPickerBreadcrumb formats VFX and Spine stack chips cleanly', () => {
    assert.equal(formatPickerBreadcrumb(null, 0, 1), '');
    assert.equal(
      formatPickerBreadcrumb({
        kind: 'vfx',
        effectKey: 'fx_char_402_cast',
        nodeName: 'glow_ring',
        part: 'PS',
        particles: 28,
      }, 0, 3),
      '[VFX] fx_char_402_cast / glow_ring · PS · 28 pts · 1/3 Scroll/Tab',
    );
    assert.equal(
      formatPickerBreadcrumb({
        kind: 'spine',
        unitId: 'Ashlock',
        slotName: 'weapon_01',
      }, 1, 4),
      '[SPINE] Ashlock / weapon_01 · Slot · 2/4 Scroll/Tab',
    );
  });

  test('fxViewerUrl builds expected query parameters', () => {
    assert.equal(fxViewerUrl(''), '');
    assert.equal(
      fxViewerUrl('fx_test_01', 'char_431_ashlok', 'lite'),
      '/dev/fx-viewer.html?key=fx_test_01&unit=char_431_ashlok&tier=lite',
    );
    assert.equal(
      fxViewerUrl('fx_test_02'),
      '/dev/fx-viewer.html?key=fx_test_02&tier=full',
    );
  });

  test('basenameOf strips POSIX and Windows directory prefixes', () => {
    assert.equal(basenameOf(''), '');
    assert.equal(basenameOf('/assets/audio/sfx/b_char_attack.mp3'), 'b_char_attack.mp3');
    assert.equal(basenameOf('C:\\audio\\voice\\cn_001.mp3'), 'cn_001.mp3');
    assert.equal(basenameOf('hit_01.mp3'), 'hit_01.mp3');
  });

  test('buildNodeTree produces depth-first hierarchy and respects collapsed parents', () => {
    const nodes = [
      { index: 0, parent: null, name: 'root' },
      { index: 1, parent: 0, name: 'emitter_a' },
      { index: 2, parent: 1, name: 'child_trail' },
      { index: 3, parent: 0, name: 'mesh_ring' },
    ];
    const full = buildNodeTree(nodes);
    assert.deepEqual(
      full.map((r) => [r.node.name, r.depth, r.hasChildren]),
      [
        ['root', 0, true],
        ['emitter_a', 1, true],
        ['child_trail', 2, false],
        ['mesh_ring', 1, false],
      ],
    );
    const collapsed = buildNodeTree(nodes, new Set([1]));
    assert.deepEqual(
      collapsed.map((r) => r.node.name),
      ['root', 'emitter_a', 'mesh_ring'],
    );
  });

  test('groupEffectsForUnit separates live roles and ended recent FX for the selected unit', () => {
    const unit = { id: 7, uid: 7, key: 'u7' };
    const effects = [
      { id: 1, sourceId: 7, alive: true, role: 'cast' },
      { id: 2, sourceId: 7, alive: true, role: 'projectile' },
      { id: 3, targetId: 7, alive: true, role: 'hit' },
      { id: 4, ownerKey: 'u7', alive: true, role: 'tile' },
      { id: 5, sourceId: 7, alive: false, role: 'cast' },
      { id: 6, sourceId: 99, alive: true, role: 'cast' },
    ];
    const g = groupEffectsForUnit(effects, unit);
    assert.deepEqual(g.cast.map((f) => f.id), [1]);
    assert.deepEqual(g.projectile.map((f) => f.id), [2]);
    assert.deepEqual(g.hit.map((f) => f.id), [3]);
    assert.deepEqual(g.tile.map((f) => f.id), [4]);
    assert.deepEqual(g.recent.map((f) => f.id), [5]);
  });

  test('filterTraceEntries supports All, Sim, Audio, Dropped, Selected Unit, and search', () => {
    const entries = [
      { tick: 10, kind: 'sim', unitId: 1, unitName: 'Ashlock', eventType: 'attack', summary: 'basic' },
      { tick: 11, kind: 'audio', unitId: 1, unitName: 'Ashlock', voiceMode: 'real', bank: 'sfx', mp3: '/a/hit.mp3', group: 'SFX' },
      { tick: 12, kind: 'audio', unitId: 2, unitName: 'Slug', voiceMode: 'dropped', dropReason: 'cooldown', bank: 'sfx', mp3: '/a/slug.mp3', group: 'SFX' },
      { tick: 13, kind: 'audio', unitId: 2, unitName: 'Slug', voiceMode: 'demoted', dropReason: 'polyphony', bank: 'sfx', mp3: '/a/slug2.mp3', group: 'SFX' },
    ];
    assert.equal(filterTraceEntries(entries, { mode: 'all' }).length, 4);
    assert.equal(filterTraceEntries(entries, { mode: 'sim' }).length, 1);
    assert.equal(filterTraceEntries(entries, { mode: 'audio' }).length, 3);
    assert.equal(filterTraceEntries(entries, { mode: 'dropped' }).length, 2);
    assert.equal(filterTraceEntries(entries, { mode: 'unit', selectedUnit: { id: 1, name: 'Ashlock' } }).length, 2);
    assert.equal(filterTraceEntries(entries, { mode: 'all', search: 'slug2.mp3' }).length, 1);
    assert.equal(filterTraceEntries(entries, { mode: 'all', search: 'cooldown' }).length, 1);
  });
});

describe('createSandboxInspector lifecycle & picker', () => {
  test('open/close/toggle, picker stack cycling, and trace jump-to-tick work against Contract A/B', async () => {
    const { fakeWindow, fakeDocument } = createMockDom();
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    globalThis.window = fakeWindow;
    globalThis.document = fakeDocument;
    globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

    let api = null;
    try {
      const calls = {
        enabled: [],
        picker: [],
        spotlight: [],
        trace: [],
        jumped: [],
        openEvents: [],
        selectedUnits: [],
      };
      let traceCb = null;
      const pickStack = [
        {
          kind: 'vfx',
          effectId: 10,
          effectKey: 'fx_cast_01',
          nodeIndex: 1,
          nodeName: 'glow',
          part: 'PS',
          particles: 12,
          unitId: 7,
          rect: { left: 100, top: 100, right: 160, bottom: 160, width: 60, height: 60 },
          pivot: { x: 130, y: 130 },
        },
        {
          kind: 'spine',
          unitKey: 'u7',
          unitId: 'Ashlock',
          slotIndex: 2,
          slotName: 'shield',
          rect: { left: 100, top: 100, right: 180, bottom: 180, width: 80, height: 80 },
          pivot: { x: 140, y: 140 },
          poly: [100, 100, 180, 100, 180, 180, 100, 180],
        },
      ];

      const mockInspect = {
        setEnabled(on) { calls.enabled.push(on); return on; },
        redraw() {},
        listUnits() {
          return [{ key: 'u7', id: 7, uid: 7, name: 'Ashlock', charId: 'char_431_ashlok', side: 'ally', hasSpine: true, x: 10, y: 4 }];
        },
        spineInfo() {
          return {
            unitKey: 'u7',
            mode: 'gpu',
            hasClipping: false,
            tracks: [{ trackIndex: 0, animation: 'Idle', trackTime: 0.4, duration: 1.2, loop: true }],
            slots: [{ index: 2, drawIndex: 2, name: 'shield', boneName: 'root', attachment: 'shield_a', visible: true, muted: false, solo: false }],
            bones: [{ name: 'root', worldX: 0, worldY: 0, rotation: 0, active: true }],
          };
        },
        unitMounts() { return []; },
        listEffects() {
          return [{
            id: 10,
            key: 'fx_cast_01',
            alive: true,
            role: 'cast',
            sourceId: 7,
            particles: 12,
            screenPivot: { x: 130, y: 130 },
            nodes: [{ index: 1, parent: null, name: 'glow', active: true, muted: false, solo: false, part: 'PS', layer: 'over', order: 5, queue: 'Transparent', particles: 12, fallbackShader: true }],
          }];
        },
        setSpotlight(o) { calls.spotlight.push(o); },
        getBackdrop() { return 'default'; },
        getOverlays() { return { mounts: false, tileCoords: false, wireframe: true }; },
        camera: { isModified: () => false, focusUnit() {}, focusEffect() {}, reset() {} },
        setPicker(on) { calls.picker.push(on); return on; },
        pickAt() { return pickStack; },
        labelAt(x, y) {
          return x >= 200 && x <= 260 && y >= 200 && y <= 216 ? pickStack[1] : null;
        },
        setTrace(on) { calls.trace.push(on); return on; },
        getTrace() {
          return [
            { seq: 1, tick: 42, gt: 1.4, kind: 'audio', unitId: 7, unitName: 'Ashlock', voiceMode: 'dropped', dropReason: 'cooldown', bank: 'sfx', mp3: '/sfx/hit_01.mp3', group: 'SFX', pan: -0.25 },
          ];
        },
        clearTrace() {},
        onTrace(fn) { traceCb = fn; return () => { traceCb = null; }; },
      };

      const host = fakeDocument.createElement('div');
      api = createSandboxInspector({
        view: { debug: { inspect: mockInspect } },
        sb: {},
        floatPanel: null,
        host,
        getSelectedUnit: () => ({ unitId: 7, uid: 7, name: 'Ashlock', charId: 'char_431_ashlok', viewKey: 'u7' }),
        onSelectUnit: (k) => calls.selectedUnits.push(k),
        onJumpToTick: async (tick) => { calls.jumped.push(tick); },
        onOpenChange: (on) => calls.openEvents.push(on),
        isHudHidden: () => false,
        getRenderState: () => ({ officialFx: 'full', spineMode: 'gpu', boardMode: '3d' }),
      });

      assert.equal(api.isOpen(), false);
      api.open();
      assert.equal(api.isOpen(), true);
      assert.deepEqual(calls.openEvents, [true]);
      assert.equal(calls.enabled.at(-1), true);
      assert.equal(calls.trace.at(-1), true);

      // Toggle picker on, hover, cycle with Tab, click to commit second item (Spine slot)
      assert.equal(api.togglePicker(), true);
      assert.equal(api.isPickerActive(), true);
      fakeWindow.dispatch('pointermove', { clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault() {}, stopPropagation() {} });
      fakeWindow.dispatch('click', { button: 0, clientX: 130, clientY: 130, target: null, preventDefault() {}, stopPropagation() {} });

      assert.equal(api.isPickerActive(), false);
      assert.deepEqual(calls.selectedUnits, []);
      api.setSelectedUnit(null);

      // Clicking the explicit Card button opens the game's info panel for the inspected unit
      const cardBtns = findButtons(host, (b) => b.classList.contains('sbi-card-btn'));
      assert.equal(cardBtns.length, 1);
      cardBtns[0].click();
      assert.deepEqual(calls.selectedUnits, ['u7']);

      // Switch to Event & Audio Trace tab and click row to jump to tick 42
      const traceTabBtns = findButtons(host, (b) => b.getAttribute('role') === 'tab' && b.textContent.includes('Trace'));
      assert.equal(traceTabBtns.length, 1);
      traceTabBtns[0].click();
      const rowBtns = findButtons(host, (b) => b.classList.contains('sbi-trace-row'));
      assert.equal(rowBtns.length, 1);
      rowBtns[0].click();
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(calls.jumped, [42]);

      // Clicking Deselect clears selection and spotlight cleanly
      const deselectBtns = findButtons(host, (b) => b.classList.contains('sbi-deselect-btn'));
      assert.equal(deselectBtns.length, 1);
      deselectBtns[0].click();
      assert.equal(deselectBtns[0].disabled, true);

      // Plain left-click commits top hovered item directly (no layer popup)
      const collectPickRows = () => {
        const rows = [];
        (function collect(node) {
          if (!node || typeof node === 'string') return;
          if (node.classList?.contains?.('sbi-pick-row')) rows.push(node);
          for (const c of node.children || []) collect(c);
        })(host);
        return rows;
      };
      api.togglePicker(true);
      fakeWindow.dispatch('pointermove', { clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('click', { button: 0, clientX: 130, clientY: 130, target: null, preventDefault() {}, stopPropagation() {} });
      assert.equal(collectPickRows().length, 0);
      assert.equal(api.isPickerActive(), false);

      // Ctrl+Click in Pick mode opens cursor layer picker menu
      api.togglePicker(true);
      fakeWindow.dispatch('pointermove', { clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('click', { button: 0, ctrlKey: true, clientX: 130, clientY: 130, target: null, preventDefault() {}, stopPropagation() {} });
      let pickRows = collectPickRows();
      assert.equal(pickRows.length, 2);
      pickRows[0].click();
      assert.equal(api.isPickerActive(), false);

      // Right-click (tap without drag) in Pick mode opens layer menu, while right-drag ignores menu
      api.togglePicker(true);
      fakeWindow.dispatch('pointermove', { clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('pointerdown', { button: 2, clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('contextmenu', { button: 2, clientX: 160, clientY: 130, target: null, preventDefault() {}, stopPropagation() {} });
      assert.equal(collectPickRows().length, 0, 'right-drag pan should not open layer menu');
      fakeWindow.dispatch('pointerdown', { button: 2, clientX: 130, clientY: 130, target: null });
      fakeWindow.dispatch('contextmenu', { button: 2, clientX: 131, clientY: 131, target: null, preventDefault() {}, stopPropagation() {} });
      pickRows = collectPickRows();
      assert.equal(pickRows.length, 2);
      pickRows[1].click();
      assert.equal(api.isPickerActive(), false);

      // Interactive wireframe name tag outside Pick mode: hover highlights, click selects directly
      fakeWindow.dispatch('pointermove', { clientX: 220, clientY: 208, target: null });
      assert.equal(calls.spotlight.at(-1).hovered?.slotIndex, 2);
      let labelDefaultPrevented = false;
      fakeWindow.dispatch('click', { button: 0, clientX: 220, clientY: 208, target: null, preventDefault() { labelDefaultPrevented = true; }, stopPropagation() {} });
      assert.equal(labelDefaultPrevented, true);
      assert.deepEqual(calls.selectedUnits, ['u7'], 'clicking tag should not open unit card');
      assert.equal(calls.spotlight.at(-1).selected?.slotIndex, 2);

      // Hovering a hierarchy row and leaving the scroll container clears hovered spotlight
      const rowEls = [];
      (function collectRows(node) {
        if (!node || typeof node === 'string') return;
        if (node.classList?.contains?.('sbi-row') && node.dataset?.nodeKey) rowEls.push(node);
        for (const c of node.children || []) collectRows(c);
      })(host);
      assert.ok(rowEls.length > 1);
      rowEls[0].dispatchEvent({ type: 'mouseenter' });
      assert.ok(calls.spotlight.at(-1).hovered != null);

      // Moving directly to another row does NOT emit a null hovered spotlight flash
      const beforeHop = calls.spotlight.length;
      rowEls[0].dispatchEvent({ type: 'mouseleave', relatedTarget: rowEls[1] });
      rowEls[1].dispatchEvent({ type: 'mouseenter' });
      const hops = calls.spotlight.slice(beforeHop);
      assert.ok(hops.every((s) => s.hovered != null), 'row-to-row hover should never flash hovered: null');

      const scrollEl = host.children[0].children[1].children[3].children[0].children[1]; // root -> card -> body -> hierPane -> hierScrollEl
      scrollEl.dispatchEvent({ type: 'mouseleave' });
      assert.equal(calls.spotlight.at(-1).hovered, null);

      // Pick mode wheel: plain wheel allows zoom (no preventDefault), Ctrl+Wheel cycles stack
      api.togglePicker(true);
      fakeWindow.dispatch('pointermove', { clientX: 130, clientY: 130, target: null });
      let plainPrevented = false;
      fakeWindow.dispatch('wheel', { deltaY: 120, ctrlKey: false, preventDefault() { plainPrevented = true; }, stopPropagation() {} });
      assert.equal(plainPrevented, false);
      let ctrlPrevented = false;
      const beforeCtrl = calls.spotlight.at(-1).hovered;
      fakeWindow.dispatch('wheel', { deltaY: 120, ctrlKey: true, preventDefault() { ctrlPrevented = true; }, stopPropagation() {} });
      assert.equal(ctrlPrevented, true);
      assert.notDeepEqual(calls.spotlight.at(-1).hovered, beforeCtrl);
      api.togglePicker(false);

      assert.equal(typeof traceCb, 'function');
      api.close();
      assert.equal(api.isOpen(), false);
      assert.equal(traceCb, null);
      api.destroy();
      assert.equal(fakeWindow.listenerCount('pointermove'), 0);
      assert.equal(fakeWindow.listenerCount('keydown'), 0);
    } finally {
      try { api?.destroy?.(); } catch { /* ignore */ }
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }
  });
});

describe('cardPlace facing-aware placement and 5-arg compat', () => {
  test('preserves exact 5-arg right-first placement when dir is omitted or null', () => {
    const g = { x: 600, y: 400, s: 60 };
    const p5 = cardPlace(g, 320, 420, 1280, 720);
    const pNull = cardPlace(g, 320, 420, 1280, 720, 10, null);
    assert.deepEqual(p5, { left: 669, top: 280 });
    assert.deepEqual(pNull, p5);
  });

  test('places card away from RIGHT and LEFT facing, and picks wider side for UP/DOWN', () => {
    const gMid = { x: 640, y: 360, s: 60 };
    const rightFacing = cardPlace(gMid, 300, 300, 1280, 720, 10, 'RIGHT');
    assert.ok(rightFacing.left + 300 < gMid.x, 'RIGHT facing places card to the left of unit');

    const leftFacing = cardPlace(gMid, 300, 300, 1280, 720, 10, 'LEFT');
    assert.ok(leftFacing.left > gMid.x, 'LEFT facing places card to the right of unit');

    // Clamp fallback when LEFT edge has no room for RIGHT facing
    const gLeftEdge = { x: 100, y: 360, s: 60 };
    const clampedRight = cardPlace(gLeftEdge, 300, 300, 1280, 720, 10, 'RIGHT');
    assert.ok(clampedRight.left > gLeftEdge.x, 'falls back right when left side would clip');

    // UP/DOWN picks side with more horizontal room
    const gNearLeft = { x: 400, y: 360, s: 60 };
    const upLeft = cardPlace(gNearLeft, 280, 300, 1280, 720, 10, 'UP');
    assert.ok(upLeft.left > gNearLeft.x, 'UP picks right side when right has more room');

    const gNearRight = { x: 960, y: 360, s: 60 };
    const downRight = cardPlace(gNearRight, 280, 300, 1280, 720, 10, 'DOWN');
    assert.ok(downRight.left + 280 < gNearRight.x, 'DOWN picks left side when left has more room');
  });
});

describe('Effect inspect hooks (mute, solo, ancestor mute, inspectAlpha, reset)', () => {
  const camStub = { pos: [0, 0, 10], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1] };

  function gatheredNodes(fx) {
    const out = [];
    fx.gather(camStub, (e) => out.push(e.node));
    return out;
  }

  test('mutedNodes (including ancestor mute), soloNodes, inspectHidden, inspectAlpha, and reset()', () => {
    const d = buildDesc([
      rootNode([peBehaviour()]),
      { id: 1, name: 'groupA', parent: 0, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [] },
      psNode(2, 1, { name: 'childA' }),
      psNode(3, 0, { name: 'siblingB' }),
    ]);
    const fx = new Effect(compileEffect(d), { seed: 1 });
    fx.update(1 / 30);
    assert.deepEqual(gatheredNodes(fx), [2, 3]);

    // Ancestor mute on node 1 hides child node 2
    fx.mutedNodes.add(1);
    assert.deepEqual(gatheredNodes(fx), [3]);
    fx.mutedNodes.clear();

    // Solo node 2 hides sibling 3; ancestor mute still beats solo
    fx.soloNodes.add(2);
    assert.deepEqual(gatheredNodes(fx), [2]);
    fx.mutedNodes.add(1);
    assert.deepEqual(gatheredNodes(fx), []);

    // inspectHidden suppresses gather completely
    fx.mutedNodes.clear();
    fx.soloNodes.clear();
    fx.inspectHidden = true;
    assert.deepEqual(gatheredNodes(fx), []);
    fx.inspectHidden = false;

    // inspectAlpha scales tint alpha only when < 1
    assert.equal(fx._tint(), null);
    fx.inspectAlpha = 0.16;
    assert.ok(Math.abs(fx._tint()[3] - 0.16) < 1e-6);

    // reset() clears all inspect overrides and metadata
    fx.inspectMeta = { sourceId: 9, targetId: 12, role: 'hit' };
    fx.reset(2);
    assert.equal(fx.mutedNodes.size, 0);
    assert.equal(fx.soloNodes.size, 0);
    assert.equal(fx.inspectHidden, false);
    assert.equal(fx.inspectAlpha, 1);
    assert.equal(fx.inspectMeta, null);
  });
});

describe('OfficialFx meta tagging, PauseAnotherEffect, recentFx ring buffer, and pickItems', () => {
  test('opts.meta tags spawned & chained effects while preserving fx.owner and PauseAnotherEffect', () => {
    const childDef = compileEffect(buildDesc([rootNode([peBehaviour({ _isLoop: 1 })]), psNode(1, 0, { loop: true, rate: 10 })], { key: 'child_fx' }));
    const parentDef = compileEffect(buildDesc([
      rootNode([
        peBehaviour(),
        { class: 'OnPlayEmitter', enabled: true, fields: { _effects: ['child_fx'], _preDelay: 0 } },
      ]),
      psNode(1, 0),
    ], { key: 'parent_fx' }));
    const pauserDef = compileEffect(buildDesc([
      rootNode([
        peBehaviour({ _isLoop: 1 }),
        { class: 'PauseAnotherEffect', enabled: true, fields: { _effect: 'child_fx', _preDelay: 0 } },
      ]),
      psNode(1, 0, { loop: true, rate: 10 }),
    ], { key: 'pauser_fx' }));

    const defs = new Map([['child_fx', childDef], ['parent_fx', parentDef], ['pauser_fx', pauserDef]]);
    const lib = { available: true, defs, has: (k) => defs.has(k), def: (k) => defs.get(k) || null, load: async (k) => defs.get(k) || null };
    const ofx = new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => null, lib, tier: 'full' });

    const owner = { id: 7, info: { id: 7 } };
    const h = ofx.spawn('parent_fx', { pos: [0, 0, 0] }, { owner, meta: { sourceId: 7, targetId: 19, role: 'cast' } });
    assert.equal(h.effect.owner, owner);
    assert.deepEqual(h.effect.inspectMeta, { sourceId: 7, targetId: 19, role: 'cast' });
    const child = h.children[0];
    assert.equal(child.effect.owner, owner, 'chained child preserves fx.owner');
    assert.deepEqual(child.effect.inspectMeta, { sourceId: 7, targetId: 19, role: 'cast' });

    // PauseAnotherEffect still matches via fx.owner
    ofx.spawn('pauser_fx', { pos: [0, 0, 0] }, { owner, loop: true });
    ofx.update(1 / 30);
    assert.equal(child.effect.pausedBy, true, 'PauseAnotherEffect still pauses owner-matched target');
  });

  test('recentFx ring buffer records ended effects when trackRecent=true, holds on pause, and expires after ~2.5s', () => {
    const shortDef = compileEffect(buildDesc([rootNode([peBehaviour()]), psNode(1, 0, { len: 0.2, life: 0.1 })], { key: 'short_hit' }));
    const defs = new Map([['short_hit', shortDef]]);
    const lib = { available: true, defs, has: (k) => defs.has(k), def: (k) => defs.get(k) || null, load: async (k) => defs.get(k) || null };
    const ofx = new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => null, lib, tier: 'full' });
    ofx.tickOf = () => 88;

    // Off by default (inert)
    ofx.spawn('short_hit', { pos: [0, 0, 0] }, { meta: { sourceId: 3, targetId: 9, role: 'hit' } });
    for (let i = 0; i < 12; i++) ofx.update(0.1);
    assert.equal(ofx.recentEffects.length, 0);

    // Enabled: records ended effects and holds while paused (dt = 0)
    ofx.trackRecent = true;
    ofx.spawn('short_hit', { pos: [1, 0, 0] }, { meta: { sourceId: 3, targetId: 9, role: 'hit' } });
    for (let i = 0; i < 12; i++) ofx.update(0.1);
    assert.equal(ofx.recentEffects.length, 1);
    assert.equal(ofx.recentEffects[0].key, 'short_hit');
    assert.equal(ofx.recentEffects[0].role, 'hit');
    assert.equal(ofx.recentEffects[0].sourceId, 3);
    assert.equal(ofx.recentEffects[0].targetId, 9);
    assert.equal(ofx.recentEffects[0].tick, 88);

    // Paused updates keep recentEffects intact
    for (let i = 0; i < 20; i++) ofx.update(0);
    assert.equal(ofx.recentEffects.length, 1);

    // Advancing battle time past 2.5 s expires the ring entry
    for (let i = 0; i < 15; i++) ofx.update(0.2);
    assert.equal(ofx.recentEffects.length, 0);
  });

  test('pickItems is inert when pickActive=false and ordered front-to-back when pickActive=true', () => {
    const cam = presetCamera('normal', { width: 1280, height: 720 }, { side: 'L' });
    const d = buildDesc([
      rootNode([peBehaviour()]),
      psNode(1, 0, { name: 'back_node', order: 1 }),
      psNode(2, 0, { name: 'front_node', order: 10 }),
    ], { key: 'layered_fx' });
    const defs = new Map([['layered_fx', compileEffect(d)]]);
    const lib = { available: true, defs, has: (k) => defs.has(k), def: (k) => defs.get(k) || null, load: async (k) => defs.get(k) || null };
    const ofx = new OfficialFx({ P: { Container: class {} }, renderer: null, cam: () => cam, lib, tier: 'full' });
    ofx.glr = { upload() {}, stats: {} };
    ofx.spawn('layered_fx', { pos: [5, 9, 0] }, { meta: { sourceId: 1, role: 'cast' } });
    ofx.update(1 / 30);

    const renderer = { screen: { width: 1280, height: 720 } };
    ofx.pickActive = false;
    ofx._prepare(renderer);
    assert.equal(ofx.pickItems.length, 0, 'inert when pickActive is false');

    ofx.pickActive = true;
    ofx.invalidate();
    ofx._prepare(renderer);
    assert.equal(ofx.pickItems.length, 2);
    assert.equal(ofx.pickItems[0].nodeName, 'front_node', 'higher sorting order is frontmost (index 0)');
    assert.equal(ofx.pickItems[1].nodeName, 'back_node');
    assert.ok(ofx.pickItems[0].rect.width > 0 && ofx.pickItems[0].rect.height > 0);
    assert.ok(Array.isArray(ofx.pickItems[0].points) && ofx.pickItems[0].points.length > 0, 'multi-particle emitter emits fitted point samples');
  });
});

describe('SpineActor slot mute/solo and inspectTracks/inspectSlots/applyInspectSlots', () => {
  let SpineActor, rt, base, core;

  before(async () => {
    class HeadlessCanvas {
      constructor() {
        this.width = 16;
        this.height = 16;
      }
      getContext(kind) {
        return kind === '2d' ? { fillStyle: '', fillRect() {}, clearRect() {}, drawImage() {} } : null;
      }
    }
    globalThis.HTMLCanvasElement ??= HeadlessCanvas;
    globalThis.document ??= { createElement: () => new HeadlessCanvas() };
    rt = require('@pixi-spine/runtime-3.8');
    base = require('@pixi-spine/base');
    core = require('@pixi/core');
    globalThis.PIXI = { spine: { Spine: rt.Spine } };
    ({ SpineActor } = await import('../../public/js/render/spine.js'));
  });

  function makeActor() {
    const atlasText = 'page.png\nsize: 64,64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nslotA\n  rotate: false\n  xy: 0, 0\n  size: 16, 16\n  orig: 16, 16\n  offset: 0, 0\n  index: -1\nslotB\n  rotate: false\n  xy: 16, 0\n  size: 16, 16\n  orig: 16, 16\n  offset: 0, 0\n  index: -1\n';
    const atlas = new base.TextureAtlas(atlasText, (_line, cb) => cb(new core.BaseTexture(null, { width: 64, height: 64 })));
    const json = {
      skeleton: { spine: '3.8.99' },
      bones: [{ name: 'root' }],
      slots: [
        { name: 'slotA', bone: 'root', attachment: 'slotA' },
        { name: 'slotB', bone: 'root', attachment: 'slotB' },
      ],
      skins: [{
        name: 'default',
        attachments: {
          slotA: { slotA: { width: 16, height: 16 } },
          slotB: { slotB: { width: 16, height: 16 } },
        },
      }],
      animations: {
        Idle: { bones: { root: { translate: [{ time: 0 }, { time: 1 }] } } },
      },
    };
    const data = new rt.SkeletonJson(new rt.AtlasAttachmentLoader(atlas)).readSkeletonData(json);
    const actor = new SpineActor(data, { anims: { idle: 'Idle' }, animations: { Idle: 1 } });
    actor.update(0.25);
    return actor;
  }

  test('slot mute/solo hides and restores slotContainers and inspectTracks/inspectSlots report state', () => {
    const actor = makeActor();
    const tracks = actor.inspectTracks();
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].animation, 'Idle');

    let slots = actor.inspectSlots();
    assert.equal(slots.length, 2);
    assert.equal(slots[0].name, 'slotA');
    assert.equal(slots[1].name, 'slotB');

    // Mute slot 0
    actor.inspectMutedSlots.add(0);
    actor.applyInspectSlots();
    assert.equal(actor.spine.slotContainers[0].visible, false);
    assert.equal(actor.spine.slotContainers[1].visible, true);

    // Unmute slot 0, solo slot 1
    actor.inspectMutedSlots.clear();
    actor.inspectSoloSlots.add(1);
    actor.applyInspectSlots();
    assert.equal(actor.spine.slotContainers[0].visible, false);
    assert.equal(actor.spine.slotContainers[1].visible, true);

    slots = actor.inspectSlots();
    assert.equal(slots[0].solo, false);
    assert.equal(slots[1].solo, true);

    // Clear overrides restores both
    actor.inspectSoloSlots.clear();
    actor.applyInspectSlots();
    assert.equal(actor.spine.slotContainers[0].visible, true);
    assert.equal(actor.spine.slotContainers[1].visible, true);
  });
});

describe('view.debug.inspect.listEffects live summary', () => {
  test('reports def.key, alive state, and state on active Effect instances', async (t) => {
    const { installFakePixi } = await import('./fakepixi.js');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevPixi = globalThis.PIXI;
    const fake = installFakePixi();
    globalThis.document.body = { appendChild() {}, removeChild() {} };
    globalThis.document.head = { appendChild() {} };
    globalThis.document.addEventListener = () => {};
    globalThis.document.removeEventListener = () => {};
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      devicePixelRatio: 1,
    };
    const { P } = fake;
    P.ShaderSystem = class {};
    const BaseTiling = P.TilingSprite;
    P.TilingSprite = class extends BaseTiling {
      constructor(...a) {
        super(...a);
        this.tilePosition = { x: 0, y: 0, set(x = 0, y = x) { this.x = x; this.y = y; } };
        this.tileScale = { x: 1, y: 1, set(x = 1, y = x) { this.x = x; this.y = y; } };
      }
    };
    class Application {
      constructor() {
        const c = globalThis.document.createElement('canvas');
        c.width = 1280;
        c.height = 720;
        c.setAttribute = () => {};
        c.addEventListener = () => {};
        c.removeEventListener = () => {};
        c.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 720 });
        c.remove = () => {};
        this.view = c;
        this.stage = new P.Container();
        this.renderer = { resolution: 1, plugins: {}, resize() {}, reset() {}, render() {} };
        this.ticker = { started: true, callbacks: [], add(fn) { this.callbacks.push(fn); }, remove() {}, stop() {}, start() {} };
      }
      render() {}
      destroy() {}
    }
    P.Application = Application;

    t.after(() => {
      fake.restore();
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.PIXI = prevPixi;
    });

    const { createFieldView } = await import('../../public/js/render/app.js');
    const host = { clientWidth: 1280, clientHeight: 720, appendChild() {} };
    const view = await createFieldView(host, {
      board: '2d',
      settings: { spineGpu: false, officialFx: 'off', quality: 'high' },
      data: {
        stage: () => ({ id: 'stage_1', width: 14, height: 10, tiles: [] }),
        chess: () => null, enemy: () => null, token: () => null, item: () => null, diy: () => null, standIn: () => null, trap: () => null,
      },
      assets: {
        ready: async () => ({ chars: {}, enemies: {}, tokens: {}, items: {}, ui: {} }),
        local: async () => ({}),
        onChange: () => () => {},
        manifest: { chars: {}, enemies: {}, tokens: {}, items: {}, ui: {} },
        board: () => null, boardShadow: () => null, mountains: () => null,
      },
    });
    t.after(() => view.destroy());

    const def = compileEffect(buildDesc([rootNode([peBehaviour({ _isLoop: 1 })]), psNode(1, 0, { loop: true, rate: 5 })], { key: 'live_cast_fx' }));
    const fx = new Effect(def, { lite: false });
    fx.inspectMeta = { sourceId: 1, targetId: 2, role: 'cast' };
    view.debug.ofx.effects.push(fx);

    const list = view.debug.inspect.listEffects();
    assert.equal(list.length, 1);
    assert.equal(list[0].key, 'live_cast_fx');
    assert.equal(list[0].alive, true);
    assert.equal(list[0].state, 'play');
    assert.equal(list[0].role, 'cast');
  });
});

describe('Inspector hierarchy, EN labels, and per-node/per-slot spotlight hooks', () => {
  test('friendlyRoleLabel, friendlyPartLabel, and numberDuplicateUnits format readable labels', () => {
    assert.equal(friendlyRoleLabel('projectile'), 'Proj');
    assert.equal(friendlyRoleLabel('cast'), 'Cast');
    assert.equal(friendlyPartLabel('ps'), 'Particles');
    assert.equal(friendlyPartLabel('trailmod'), 'Trails');

    const map = numberDuplicateUnits([
      { key: 'u1', name: 'Mostima' },
      { key: 'u2', name: 'Dublinn Scout Leader' },
      { key: 'u3', name: 'Dublinn Scout Leader' },
    ]);
    assert.equal(map.get('u1'), 'Mostima');
    assert.equal(map.get('u2'), 'Dublinn Scout Leader #1');
    assert.equal(map.get('u3'), 'Dublinn Scout Leader #2');
  });

  test('groupEffectsByKey collapses repeated AOE VFX instances by prefab key', () => {
    const groups = groupEffectsByKey([
      { id: 1, key: 'mostma_s3_cast', role: 'cast', alive: true, particles: 10 },
      { id: 2, key: 'mostma_s3_hit', role: 'hit', alive: true, particles: 5 },
      { id: 3, key: 'mostma_s3_hit', role: 'hit', alive: true, particles: 7 },
      { id: 4, key: 'mostma_s3_hit', role: 'hit', alive: true, particles: 8 },
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].items.length, 1);
    assert.equal(groups[1].key, 'mostma_s3_hit');
    assert.equal(groups[1].items.length, 3);
    assert.equal(groups[1].totalParticles, 20);
  });

  test('buildSpineHierarchy nests bones -> slots, prunes empty branches, and respects collapsedBones', () => {
    const bones = [
      { name: 'root', parent: null },
      { name: 'arm', parent: 'root' },
      { name: 'empty_branch', parent: 'root' },
    ];
    const slots = [
      { index: 0, name: 'F_Wand', boneName: 'arm', attachment: 'WAND', hasAttachment: true },
      { index: 1, name: 'F_Empty', boneName: 'empty_branch', attachment: null, hasAttachment: false },
    ];

    const activeTree = buildSpineHierarchy(bones, slots, { hideEmpty: true });
    assert.deepEqual(
      activeTree.map((r) => `${r.kind}:${r.bone?.name || r.slot?.name}@${r.depth}`),
      ['bone:root@0', 'bone:arm@1', 'slot:F_Wand@2'],
    );

    const collapsed = buildSpineHierarchy(bones, slots, { hideEmpty: false, collapsedBones: new Set(['arm']) });
    assert.deepEqual(
      collapsed.map((r) => `${r.kind}:${r.bone?.name || r.slot?.name}@${r.depth}`),
      ['bone:root@0', 'bone:arm@1', 'bone:empty_branch@1', 'slot:F_Empty@2'],
    );
  });

  test('Effect per-node spotlight scales RGB + alpha on non-spotlighted siblings and resets cleanly', () => {
    const def = compileEffect(buildDesc([
      rootNode([peBehaviour()]),
      { id: 1, name: 'groupA', parent: 0, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [] },
      psNode(2, 1, { name: 'childA' }),
      psNode(3, 0, { name: 'siblingB' }),
    ]));
    const fx = new Effect(def, { seed: 1 });
    fx.update(1 / 30);
    fx.inspectSpotlightNode = 1;
    fx.inspectDimAlpha = 0.12;

    const spotChildTint = fx._tint(2);
    const dimSiblingTint = fx._tint(3);
    assert.equal(spotChildTint, null);
    assert.equal(dimSiblingTint[0], 1);
    assert.ok(Math.abs(dimSiblingTint[3] - 0.12) < 1e-6);

    fx.reset(2);
    assert.equal(fx.inspectSpotlightNode, null);
  });

  test('SpineActor mute -> unmute restores visibility and inspectSpotlightSlot dims CPU slot containers', () => {
    const slot0 = { data: { index: 0, name: 'wand', boneData: { name: 'root' }, blendMode: 0 }, bone: { data: { name: 'root' }, active: true }, attachment: { name: 'W' }, color: { a: 1 }, getAttachment() { return this.attachment; } };
    const slot1 = { data: { index: 1, name: 'cape', boneData: { name: 'root' }, blendMode: 0 }, bone: { data: { name: 'root' }, active: true }, attachment: { name: 'C' }, color: { a: 1 }, getAttachment() { return this.attachment; } };
    const actor = {
      spine: {
        skeleton: { slots: [slot0, slot1] },
        slotContainers: [{ visible: true, alpha: 1 }, { visible: true, alpha: 1 }],
      },
      inspectMutedSlots: new Set(),
      inspectSoloSlots: new Set(),
      _inspectHiddenSlots: new Set(),
      _clipHidden: new Set(),
      inspectSpotlightSlot: 0,
      inspectDimAlpha: 0.15,
    };
    const proto = {
      _isSlotInspectHidden(idx) { return this.inspectMutedSlots.has(idx) || (this.inspectSoloSlots.size > 0 && !this.inspectSoloSlots.has(idx)); },
    };
    Object.setPrototypeOf(actor, proto);

    // Import and bind real SpineActor methods without needing a full Pixi spine skeleton
    return import('../../public/js/render/spine.js').then(({ SpineActor }) => {
      SpineActor.prototype.applyInspectSlots.call(actor);
      assert.equal(actor.spine.slotContainers[0].alpha, 1);
      assert.ok(Math.abs(actor.spine.slotContainers[1].alpha - 0.15) < 1e-6);

      actor.inspectMutedSlots.add(0);
      SpineActor.prototype.applyInspectSlots.call(actor);
      assert.equal(actor.spine.slotContainers[0].visible, false);

      actor.inspectMutedSlots.clear();
      actor.inspectSpotlightSlot = null;
      SpineActor.prototype.applyInspectSlots.call(actor);
      assert.equal(actor.spine.slotContainers[0].visible, true);
      assert.equal(actor.spine.slotContainers[1].alpha, 1);
    });
  });

  test('shortOverlayLabel strips outfit-twin suffixes and truncates long keys cleanly', () => {
    assert.equal(shortOverlayLabel('mostma_skill_03_range_02_ambiencesynesthesia#6'), 'mostma_skill_03_range_02');
    assert.equal(shortOverlayLabel('fx_hit_spark_wild#12'), 'fx_hit_spark');
    assert.equal(shortOverlayLabel('fx#12'), 'fx#12');
    assert.equal(shortOverlayLabel('F_Wand', 20), 'F_Wand');
    assert.equal(shortOverlayLabel('very_long_prefab_name_that_exceeds_limit', 16), 'very_long_prefa…');
    assert.equal(shortOverlayLabel(''), '');
  });

  test('layoutOverlayLabels avoids colliding labels at the same pixel and drops overwhelmed low-priority tile labels', () => {
    const candidates = [
      { text: '10,4', ax: 300, ay: 200, priority: 10, maxNudge: 0, pillBg: false, drawLeader: false, kind: 'tile' },
      { text: 'Foot (Origin)', ax: 300, ay: 200, priority: 80, maxNudge: 64, pillBg: true, drawLeader: true, preferSide: 1, kind: 'mount' },
      { text: 'mostma_skill_03_range_02', ax: 300, ay: 200, priority: 60, maxNudge: 58, pillBg: true, drawLeader: true, kind: 'vfx' },
      { text: 'mostma_skill_03_buff', ax: 300, ay: 200, priority: 60, maxNudge: 58, pillBg: true, drawLeader: true, kind: 'vfx' },
    ];
    const placed = layoutOverlayLabels(candidates, { gap: 3, bounds: { width: 1200, height: 800 } });
    assert.ok(placed.length >= 3, `expected >= 3 placed labels, got ${placed.length}`);
    assert.ok(placed.some((p) => p.text === 'Foot (Origin)'));
    assert.ok(placed.some((p) => p.text === 'mostma_skill_03_range_02'));
    assert.ok(placed.some((p) => p.text === 'mostma_skill_03_buff'));

    // Assert zero pairwise AABB overlaps across every placed label.
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const overlaps = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        assert.equal(overlaps, false, `labels "${a.text}" and "${b.text}" overlapped`);
      }
    }
  });

  test('layoutOverlayLabels reveals more Spine wireframe slot names as zoom expands coordinates', () => {
    const rawSlots = [
      { name: 'F_Head', dx: 0, dy: -8, area: 400 },
      { name: 'F_Hair', dx: 2, dy: -7, area: 350 },
      { name: 'F_Body', dx: 0, dy: 0, area: 380 },
      { name: 'F_Wand', dx: 5, dy: -2, area: 300 },
      { name: 'F_R_Hand', dx: 4, dy: 2, area: 180 },
      { name: 'F_L_Wing', dx: -6, dy: -3, area: 260 },
      { name: 'F_R_Wing', dx: -4, dy: 4, area: 250 },
      { name: 'F_Bag', dx: -2, dy: 5, area: 210 },
    ];
    const runAtZoom = (zoom) => layoutOverlayLabels(
      rawSlots.map((s) => ({
        text: s.name,
        ax: 500 + s.dx * zoom * 6,
        ay: 400 + s.dy * zoom * 6,
        priority: 30 + Math.sqrt(s.area) * 0.25,
        maxNudge: 24,
        pillBg: true,
        drawLeader: true,
        preferCenter: true,
        kind: 'spine',
      })),
      { gap: 3, bounds: { width: 1280, height: 720 } },
    );
    const zoomedOut = runAtZoom(0.35);
    const zoomedIn = runAtZoom(3.0);
    assert.ok(zoomedIn.length > zoomedOut.length, `expected zoom-in (${zoomedIn.length}) > zoom-out (${zoomedOut.length})`);
    for (const set of [zoomedOut, zoomedIn]) {
      for (let i = 0; i < set.length; i++) {
        for (let j = i + 1; j < set.length; j++) {
          const a = set[i];
          const b = set[j];
          const overlaps = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
          assert.equal(overlaps, false);
        }
      }
    }
  });

  test('hitTestVfxItem tests fitted poly, particle points, and trail linePts rather than giant AABB corners', () => {
    const polyItem = {
      rect: { left: 100, top: 100, right: 300, bottom: 300, width: 200, height: 200 },
      poly: [200, 100, 300, 200, 200, 300, 100, 200],
      pivot: { x: 200, y: 200 },
    };
    assert.equal(hitTestVfxItem(polyItem, 200, 200), true);
    assert.equal(hitTestVfxItem(polyItem, 105, 105), false); // empty AABB corner misses diamond poly

    const ptsItem = {
      rect: { left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 },
      points: [{ x: 50, y: 50, r: 6 }, { x: 350, y: 350, r: 6 }],
      pivot: { x: 200, y: 200 },
    };
    assert.equal(hitTestVfxItem(ptsItem, 55, 52), true);
    assert.equal(hitTestVfxItem(ptsItem, 120, 300), false); // empty space between particles

    const lineItem = {
      rect: { left: 0, top: 0, right: 300, bottom: 300, width: 300, height: 300 },
      linePts: [20, 20, 280, 20],
      pivot: { x: 20, y: 20 },
    };
    assert.equal(hitTestVfxItem(lineItem, 150, 24), true);
    assert.equal(hitTestVfxItem(lineItem, 150, 150), false); // far from horizontal trail
  });

  test('findOverlayLabelAt matches interactive wireframe pills, ignores tile/mount, and filters cleanly', () => {
    const labels = [
      { kind: 'tile', text: '10,4', left: 10, top: 10, right: 40, bottom: 24, meta: null },
      { kind: 'mount', text: 'Foot', left: 50, top: 10, right: 80, bottom: 25, meta: null },
      { kind: 'spine', text: 'F_Wand', left: 100, top: 100, right: 160, bottom: 115, meta: { kind: 'spine', unitKey: 'u1', unitId: 1, slotIndex: 2 } },
      { kind: 'vfx', text: 'mostma_s3', left: 200, top: 100, right: 280, bottom: 115, meta: { kind: 'vfx', unitKey: 'u2', unitId: 2, effectId: 9 } },
    ];
    assert.equal(findOverlayLabelAt(labels, 25, 16), null);
    assert.equal(findOverlayLabelAt(labels, 65, 16), null);
    assert.equal(findOverlayLabelAt(labels, 99, 108)?.text, 'F_Wand'); // 2px forgiving pad
    assert.equal(findOverlayLabelAt(labels, 120, 108, { kindFilter: 'vfx' }), null);
    assert.equal(findOverlayLabelAt(labels, 240, 108, { kindFilter: 'vfx', unitKey: 'u2' })?.text, 'mostma_s3');
    assert.equal(findOverlayLabelAt(labels, 240, 108, { unitKey: 'u1' }), null);
  });

  test('OfficialFx.ensurePickItems resets Pixi GL caches so custom backdrops never sample stale VFX textures', () => {
    const def = compileEffect(buildDesc([
      rootNode([peBehaviour()]),
      psNode(1, 0, { name: 'glow' }),
    ]));
    const cam = presetCamera('normal', { width: 800, height: 600 });
    const ofx = new OfficialFx({
      P: { Container: class { addChild() {} destroy() {} } },
      renderer: null,
      cam: () => cam,
      lib: { available: true, has: () => false, def: () => null, mesh: () => null },
      tier: 'full',
    });
    ofx.wireframeActive = true;
    const fx = new Effect(def, { seed: 1 });
    fx.update(1 / 30);
    ofx.effects.push(fx);
    const resets = [];
    ofx.glr = { upload() {} };
    const fakeRenderer = {
      screen: { width: 800, height: 600 },
      shader: { reset() { resets.push('shader'); } },
      batch: { reset() { resets.push('batch'); } },
      geometry: { reset() { resets.push('geometry'); } },
      texture: { reset() { resets.push('texture'); } },
      state: { reset() { resets.push('state'); } },
    };
    ofx.ensurePickItems(fakeRenderer);
    assert.deepEqual(resets.sort(), ['batch', 'geometry', 'shader', 'state', 'texture']);
  });
});
