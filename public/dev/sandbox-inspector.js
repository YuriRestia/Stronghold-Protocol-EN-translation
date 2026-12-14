// public/dev/sandbox-inspector.js — Floating dark-glass Rhodes Inspector Card,
// Hover Picker overlay, and Event & Audio Trace view for public/dev/sandbox.html.
// Consumes `view.debug.inspect` (Contract A) and exposes `createSandboxInspector` (Contract B).

const SVG_NS = 'http://www.w3.org/2000/svg';
const REFRESH_MS = 220;
const TRACE_RENDER_LIMIT = 500;

// ---- Pure Testable Helpers -----------------------------------------------------------------

/**
 * Accent color by picked/inspected item kind & role.
 * @param {{ kind?: string, role?: string } | null | undefined} item
 * @returns {string}
 */
export function roleColor(item) {
  if (!item) return '#4ed8af';
  if (item.kind === 'spine') return '#9fd4ff';
  if (item.role === 'projectile' || item.role === 'hit') return '#f6a329';
  return '#4ed8af';
}

/**
 * Wraps a depth-stack index safely across `[0, total - 1]`.
 * @param {number} current
 * @param {number} delta
 * @param {number} total
 * @returns {number}
 */
export function cycleStackIndex(current, delta, total) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const count = Math.trunc(total);
  const cur = Number.isFinite(current) ? Math.trunc(current) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((cur + step) % count) + count) % count;
}

/**
 * Builds the compact floating breadcrumb string for the Hover Picker chip.
 * @param {object | null | undefined} item
 * @param {number} index
 * @param {number} total
 * @returns {string}
 */
export function formatPickerBreadcrumb(item, index = 0, total = 1) {
  if (!item) return '';
  const count = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 1;
  const pos = Math.min(count, Math.max(1, (Number.isFinite(index) ? Math.trunc(index) : 0) + 1));
  const stackLabel = `${pos}/${count} Scroll/Tab`;

  if (item.kind === 'spine') {
    const labelUnit = item.label && String(item.label).includes('/') ? String(item.label).split('/')[0] : '';
    const unit = item.unitName || labelUnit || item.unitId || item.unitKey || item.label || 'unit';
    const slot = item.slotName || item.label || `slot#${item.slotIndex ?? 0}`;
    return `[SPINE] ${unit} / ${slot} · Slot · ${stackLabel}`;
  }

  const key = item.effectKey || item.label || 'fx';
  const node = item.nodeName || item.label || `node#${item.nodeIndex ?? 0}`;
  const part = item.part || 'GO';
  const pts = Number.isFinite(item.particles) ? ` · ${item.particles} pts` : '';
  return `[VFX] ${key} / ${node} · ${part}${pts} · ${stackLabel}`;
}

/**
 * Builds the `/dev/fx-viewer.html` launch URL for an inspected effect.
 * @param {string} key
 * @param {string} [charId]
 * @param {string} [tier]
 * @returns {string}
 */
export function fxViewerUrl(key, charId = '', tier = 'full') {
  if (!key) return '';
  const params = new URLSearchParams();
  params.set('key', String(key));
  if (charId) params.set('unit', String(charId));
  params.set('tier', tier === 'lite' ? 'lite' : 'full');
  return `/dev/fx-viewer.html?${params.toString()}`;
}

/**
 * Extracts the basename from a slash- or backslash-delimited asset path.
 * @param {string | null | undefined} path
 * @returns {string}
 */
export function basenameOf(path) {
  if (!path) return '';
  const s = String(path);
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx >= 0 ? s.slice(idx + 1) : s;
}

/**
 * Builds a deterministic depth-first flat list from an effect's `nodes` array using `parent`.
 * @param {Array<object>} nodes
 * @param {Set<number>} [collapsedParents]
 * @returns {Array<{ node: object, depth: number, hasChildren: boolean }>}
 */
export function buildNodeTree(nodes, collapsedParents = null) {
  if (!Array.isArray(nodes) || !nodes.length) return [];
  const byIndex = new Map();
  const childrenMap = new Map();

  for (const node of nodes) {
    if (!node) continue;
    const idx = node.index;
    byIndex.set(idx, node);
    childrenMap.set(idx, []);
  }

  const roots = [];
  for (const node of nodes) {
    if (!node) continue;
    const p = node.parent;
    if (p != null && p !== node.index && byIndex.has(p)) {
      childrenMap.get(p).push(node);
    } else {
      roots.push(node);
    }
  }

  const flat = [];
  const visited = new Set();

  function walk(node, depth) {
    if (visited.has(node.index)) return;
    visited.add(node.index);
    const children = childrenMap.get(node.index) || [];
    flat.push({ node, depth, hasChildren: children.length > 0 });
    if (collapsedParents && collapsedParents.has(node.index)) return;
    for (const child of children) {
      walk(child, depth + 1);
    }
  }

  for (const root of roots) {
    walk(root, 0);
  }
  return flat;
}

/**
 * Groups active and recent effects for a single unit into Inspector sections.
 * @param {Array<object>} effects
 * @param {object | null} unit
 * @returns {{ cast: object[], projectile: object[], hit: object[], tile: object[], recent: object[] }}
 */
export function groupEffectsForUnit(effects, unit) {
  const groups = { cast: [], projectile: [], hit: [], tile: [], recent: [] };
  if (!Array.isArray(effects)) return groups;

  const ids = new Set();
  if (unit) {
    for (const v of [unit.id, unit.uid, unit.key, unit.viewKey, unit.unitId]) {
      if (v !== undefined && v !== null && v !== '') ids.add(String(v));
    }
  }

  for (const fx of effects) {
    if (!fx) continue;
    if (ids.size > 0) {
      const hitSrc = fx.sourceId != null && ids.has(String(fx.sourceId));
      const hitTgt = fx.targetId != null && ids.has(String(fx.targetId));
      const hitOwn = fx.ownerKey != null && ids.has(String(fx.ownerKey));
      if (!hitSrc && !hitTgt && !hitOwn) continue;
    }
    if (!fx.alive) {
      groups.recent.push(fx);
      continue;
    }
    if (fx.role === 'projectile') groups.projectile.push(fx);
    else if (fx.role === 'hit') groups.hit.push(fx);
    else if (fx.role === 'tile') groups.tile.push(fx);
    else groups.cast.push(fx);
  }
  return groups;
}

/**
 * Filters Event & Audio Trace entries by chip mode, unit, and search query.
 * @param {Array<object>} entries
 * @param {{ mode?: string, search?: string, selectedUnit?: object | null }} opts
 * @returns {Array<object>}
 */
export function filterTraceEntries(entries, opts = {}) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const mode = opts.mode || 'all';
  const needle = String(opts.search || '').trim().toLowerCase();
  const unit = opts.selectedUnit || null;
  const unitIds = new Set();
  if (unit) {
    for (const v of [unit.id, unit.uid, unit.unitId, unit.key, unit.name]) {
      if (v !== undefined && v !== null && v !== '') unitIds.add(String(v));
    }
  }

  return entries.filter((e) => {
    if (!e) return false;
    if (mode === 'sim' && e.kind !== 'sim') return false;
    if (mode === 'audio' && e.kind !== 'audio') return false;
    if (mode === 'dropped' && e.voiceMode !== 'dropped' && e.voiceMode !== 'demoted') return false;
    if (mode === 'unit' && unitIds.size > 0) {
      const matchId = e.unitId != null && unitIds.has(String(e.unitId));
      const matchName = e.unitName && unitIds.has(String(e.unitName));
      if (!matchId && !matchName) return false;
    }
    if (!needle) return true;
    const hay = [
      e.tick != null ? `t${e.tick}` : '',
      e.unitName,
      e.unitId,
      e.eventType,
      e.summary,
      e.bank,
      basenameOf(e.mp3),
      e.group,
      e.dropReason,
      e.voiceMode,
    ]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .join(' ')
      .toLowerCase();
    return hay.includes(needle);
  });
}

// ---- DOM & SVG Helpers ---------------------------------------------------------------------

function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) node.append(...child.filter(Boolean));
    else node.append(child);
  }
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

function panLabel(pan) {
  if (!Number.isFinite(pan) || Math.abs(pan) < 0.05) return 'C';
  return pan < 0 ? `L ${Math.abs(pan).toFixed(2)}` : `R ${pan.toFixed(2)}`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function roleClass(item) {
  if (!item) return 'is-vfx';
  if (item.kind === 'spine') return 'is-spine';
  if (item.role === 'projectile' || item.role === 'hit') return 'is-proj';
  return 'is-vfx';
}

// ---- Inspector Controller ------------------------------------------------------------------

/**
 * Creates the floating dark-glass Rhodes Inspector Card, Hover Picker, and Event & Audio Trace view.
 */
export function createSandboxInspector({
  view,
  sb,
  floatPanel,
  host,
  getSelectedUnit,
  onSelectUnit,
  onJumpToTick,
  onOpenChange,
  isHudHidden,
  getRenderState,
}) {
  const mountHost = host || document.body;
  const inspect = () => view?.debug?.inspect || sb?.view?.debug?.inspect || null;

  const state = {
    open: false,
    collapsed: false,
    tab: 'hierarchy',          // 'hierarchy' | 'trace'
    hierarchyMode: 'unit',     // 'unit' | 'board'
    selectedUnitKey: null,
    selectedNode: null,        // { kind: 'vfx', effectId, nodeIndex? } | { kind: 'spine', unitKey, slotIndex? }
    hoveredNode: null,
    dimNonSelected: false,
    pickerActive: false,
    pickStack: [],
    pickIndex: 0,
    cursorX: 0,
    cursorY: 0,
    collapsedFx: new Set(),
    collapsedNodes: new Map(), // effectId -> Set<nodeIndex>
    traceMode: 'all',          // 'all' | 'sim' | 'audio' | 'dropped' | 'unit'
    traceSearch: '',
    traceAutoScroll: true,
    traceEntries: [],
    refreshTimer: 0,
    traceFlushRaf: 0,
    unsubTrace: null,
    destroyed: false,
  };

  // ---- Root DOM Skeleton ------------------------------------------------------------------
  const rootEl = el('div', { className: 'sbi-root' });

  const overlayEl = el('div', { className: 'sbi-overlay', hidden: true });
  const svgOverlay = svgEl('svg', { class: 'sbi-svg', 'aria-hidden': 'true' });
  const crumbEl = el('div', { className: 'sbi-crumb', hidden: true });
  const crumbDot = el('span', { className: 'sbi-crumb__dot' });
  const crumbText = el('span', { className: 'sbi-crumb__text' });
  const crumbWarn = el('span', { className: 'sbi-crumb__warn', hidden: true }, 'FALLBACK');
  crumbEl.append(crumbDot, crumbText, crumbWarn);
  overlayEl.append(svgOverlay, crumbEl);

  const cardEl = el('section', {
    className: 'sbi-card brackets',
    hidden: true,
    'aria-label': 'Sandbox Inspector',
  });

  // Header / Drag Grip
  const gripEl = el('header', { className: 'sbi-head sb-grip', title: 'Drag to move · Double-click to reset' });
  const chipLabel = el('span', { className: 'sbi-chip-label', hidden: true });
  const headMeta = el('span', { className: 'sbi-head__meta' });
  const pickBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Hover Picker (I)' }, 'Pick');
  const refreshBtn = el('button', { type: 'button', title: 'Refresh inspector snapshot' }, '↻');
  const clearOvBtn = el('button', { type: 'button', title: 'Clear all mute/solo/spotlight overrides' }, 'Reset');
  const collapseBtn = el('button', { type: 'button', title: 'Collapse to chip' }, '—');
  const closeBtn = el('button', { type: 'button', title: 'Close Inspector (Ctrl+Shift+I)' }, '×');

  gripEl.append(
    el('span', { className: 'sb-grip__dots', 'aria-hidden': 'true' }, '⠿'),
    el('h2', { className: 'sbi-title' }, 'Inspector'),
    chipLabel,
    el('span', { className: 'sbi-head__spacer' }),
    headMeta,
    pickBtn,
    refreshBtn,
    clearOvBtn,
    collapseBtn,
    closeBtn,
  );

  // Tabs
  const tabHierBtn = el('button', { type: 'button', className: 'sbi-tab', role: 'tab', 'aria-selected': 'true' }, 'Hierarchy');
  const traceCountEl = el('span', { className: 'sbi-count' }, '0');
  const tabTraceBtn = el('button', { type: 'button', className: 'sbi-tab', role: 'tab', 'aria-selected': 'false' }, 'Event & Audio Trace ', traceCountEl);
  const tabsEl = el('div', { className: 'sbi-tabs', role: 'tablist' }, tabHierBtn, tabTraceBtn);

  // Shared Scene Controls Strip
  const sceneCamFocusBtn = el('button', { type: 'button', title: 'Focus camera on selected unit or effect' }, 'Zoom');
  const sceneCamResetBtn = el('button', { type: 'button', title: 'Reset camera (R)' }, 'Reset Cam');
  const sceneBackdropBtn = el('button', { type: 'button', title: 'Cycle backdrop: Default / Checkerboard / Dark' }, 'Checker');
  const sceneDimBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Dim non-selected units and VFX' }, 'Dim');
  const sceneWireBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Toggle wireframe overlay' }, 'Wire');
  const sceneMountsBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Toggle unit mount markers' }, 'Mounts');
  const sceneCoordsBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Toggle tile coordinates (r,c)' }, 'Coords');
  const sceneSpineBtn = el('button', { type: 'button', title: 'Switch Spine renderer GPU / CPU' }, 'Spine: GPU');
  const sceneClipBtn = el('button', { type: 'button', 'aria-pressed': 'true', title: 'Toggle Spine slot clipping for selected unit', hidden: true }, 'Clip');
  const sceneEl = el(
    'div',
    { className: 'sbi-scene' },
    sceneCamFocusBtn,
    sceneCamResetBtn,
    sceneBackdropBtn,
    sceneDimBtn,
    sceneWireBtn,
    sceneMountsBtn,
    sceneCoordsBtn,
    sceneSpineBtn,
    sceneClipBtn,
  );

  // Body Container
  const bodyEl = el('div', { className: 'sbi-body' });

  // Pane A: Hierarchy
  const hierPane = el('div', { className: 'sbi-pane' });
  const modeUnitBtn = el('button', { type: 'button', 'aria-pressed': 'true' }, 'Selected Unit');
  const modeBoardBtn = el('button', { type: 'button', 'aria-pressed': 'false' }, 'All Board FX');
  const unitSelect = el('select', { className: 'sbi-unit-select', 'aria-label': 'Inspect unit' });
  const unitChipsEl = el('div', { className: 'sbi-unit-chips' });
  const hToolEl = el(
    'div',
    { className: 'sbi-htool' },
    el('div', { className: 'sbi-hrow' }, el('div', { className: 'sbi-seg' }, modeUnitBtn, modeBoardBtn), unitSelect),
    unitChipsEl,
  );
  const hierScrollEl = el('div', { className: 'sbi-scroll' });

  // Selected-Node Telemetry Bar
  const telTexImg = el('img', { className: 'sbi-tex', hidden: true, alt: '_MainTex' });
  const telTitle = el('div', { className: 'sbi-tel__title' }, 'No node selected');
  const telStats = el('div', { className: 'sbi-tel__stats' });
  const telFallback = el('span', { className: 'sbi-badge is-warn', hidden: true }, 'FALLBACK SHADER');
  const telZoomBtn = el('button', { type: 'button' }, 'Zoom-to-Target');
  const telCheckerBtn = el('button', { type: 'button', 'aria-pressed': 'false' }, 'Checkerboard');
  const telDimBtn = el('button', { type: 'button', 'aria-pressed': 'false' }, 'Dim Others');
  const telWireBtn = el('button', { type: 'button', 'aria-pressed': 'false' }, 'Wireframe');
  const telFxViewerLink = el(
    'a',
    { className: 'sbi-link-btn', target: '_blank', rel: 'noopener', 'aria-disabled': 'true', href: '#' },
    'Open in FX Viewer ↗',
  );
  const telBar = el(
    'div',
    { className: 'sbi-telemetry' },
    el(
      'div',
      { className: 'sbi-tel__top' },
      telTexImg,
      el('div', { className: 'sbi-tel__info' }, telTitle, telStats),
      telFallback,
    ),
    el('div', { className: 'sbi-tel__actions' }, telZoomBtn, telCheckerBtn, telDimBtn, telWireBtn, telFxViewerLink),
  );
  hierPane.append(hToolEl, hierScrollEl, telBar);

  // Pane B: Event & Audio Trace
  const tracePane = el('div', { className: 'sbi-pane', hidden: true });
  const traceModes = [
    ['all', 'All'],
    ['sim', 'Sim'],
    ['audio', 'Audio'],
    ['dropped', 'Dropped'],
    ['unit', 'Selected Unit'],
  ];
  const traceChipBtns = new Map();
  const traceChipsRow = el('div', { className: 'sbi-trace-chips' });
  for (const [key, label] of traceModes) {
    const btn = el('button', {
      type: 'button',
      'aria-pressed': key === 'all' ? 'true' : 'false',
      onClick: () => {
        state.traceMode = key;
        for (const [k, b] of traceChipBtns) b.setAttribute('aria-pressed', String(k === key));
        renderTraceList();
      },
    }, label);
    traceChipBtns.set(key, btn);
    traceChipsRow.append(btn);
  }
  const traceSearchInput = el('input', {
    type: 'search',
    placeholder: 'Filter tick, event, bank, mp3…',
    'aria-label': 'Filter trace',
  });
  const traceAutoChk = el('input', { type: 'checkbox', checked: true });
  const traceClearBtn = el('button', { type: 'button' }, 'Clear');
  const traceBarEl = el(
    'div',
    { className: 'sbi-trace-bar' },
    traceChipsRow,
    el(
      'div',
      { className: 'sbi-trace-search' },
      traceSearchInput,
      el('label', { className: 'sbi-trace-auto' }, traceAutoChk, 'Auto'),
      traceClearBtn,
    ),
  );
  const traceListEl = el('div', { className: 'sbi-trace-list' });
  tracePane.append(traceBarEl, traceListEl);

  bodyEl.append(hierPane, tracePane);
  cardEl.append(gripEl, tabsEl, sceneEl, bodyEl);
  rootEl.append(overlayEl, cardEl);
  mountHost.append(rootEl);

  if (typeof floatPanel === 'function') {
    floatPanel(cardEl, gripEl, 'inspector');
  }

  // ---- Selection & Spotlight Helpers ---------------------------------------------------------

  function resolveUnitKey(unitOrKey) {
    if (!unitOrKey) return null;
    if (typeof unitOrKey === 'string') return unitOrKey;
    return unitOrKey.viewKey || unitOrKey.key || (unitOrKey.uid != null ? String(unitOrKey.uid) : null);
  }

  function findUnitRecord(units) {
    if (!Array.isArray(units) || !units.length) return null;
    if (state.selectedUnitKey) {
      const match = units.find(
        (u) => u.key === state.selectedUnitKey || String(u.id) === String(state.selectedUnitKey) || String(u.uid) === String(state.selectedUnitKey),
      );
      if (match) return match;
    }
    const ext = getSelectedUnit?.();
    const extKey = resolveUnitKey(ext);
    if (extKey) {
      const match = units.find(
        (u) => u.key === extKey || String(u.id) === String(ext?.unitId) || String(u.uid) === String(ext?.uid),
      );
      if (match) return match;
    }
    return units[0];
  }

  function applySpotlight() {
    const api = inspect();
    if (!api?.setSpotlight) return;
    let selected = state.selectedNode;
    if (!selected && state.dimNonSelected && state.selectedUnitKey) {
      selected = { kind: 'unit', unitKey: state.selectedUnitKey };
    }
    api.setSpotlight({
      dimNonSelected: state.dimNonSelected,
      dimAlpha: 0.16,
      selected: selected || null,
      hovered: state.hoveredNode || null,
    });
    api.redraw?.();
  }

  function redrawSafe() {
    inspect()?.redraw?.();
  }

  // ---- SVG Reticle & Breadcrumb Rendering --------------------------------------------------

  function drawReticleForItem(item) {
    svgOverlay.replaceChildren();
    if (!item) return;

    const color = roleColor(item);

    if (Array.isArray(item.poly) && item.poly.length >= 6) {
      const pts = [];
      for (let i = 0; i < item.poly.length; i += 2) {
        pts.push(`${item.poly[i].toFixed(1)},${item.poly[i + 1].toFixed(1)}`);
      }
      svgOverlay.append(
        svgEl('polygon', {
          points: pts.join(' '),
          fill: color,
          'fill-opacity': '0.07',
          stroke: color,
          'stroke-width': '1',
          'stroke-opacity': '0.85',
        }),
      );
    }

    const r = item.rect;
    if (r && r.width > 0 && r.height > 0) {
      const x1 = r.left;
      const y1 = r.top;
      const x2 = r.right ?? r.left + r.width;
      const y2 = r.bottom ?? r.top + r.height;
      const arm = Math.min(12, Math.max(5, Math.min(r.width, r.height) * 0.25));

      svgOverlay.append(
        svgEl('rect', {
          x: x1.toFixed(1),
          y: y1.toFixed(1),
          width: r.width.toFixed(1),
          height: r.height.toFixed(1),
          fill: 'none',
          stroke: color,
          'stroke-width': '1',
          'stroke-opacity': '0.55',
          'stroke-dasharray': '4 3',
        }),
      );

      const bracketPath = [
        `M ${x1} ${y1 + arm} L ${x1} ${y1} L ${x1 + arm} ${y1}`,
        `M ${x2 - arm} ${y1} L ${x2} ${y1} L ${x2} ${y1 + arm}`,
        `M ${x1} ${y2 - arm} L ${x1} ${y2} L ${x1 + arm} ${y2}`,
        `M ${x2 - arm} ${y2} L ${x2} ${y2} L ${x2} ${y2 - arm}`,
      ].join(' ');

      svgOverlay.append(
        svgEl('path', {
          d: bracketPath,
          fill: 'none',
          stroke: color,
          'stroke-width': '2',
          'stroke-linecap': 'square',
        }),
      );
    }

    if (item.pivot && Number.isFinite(item.pivot.x) && Number.isFinite(item.pivot.y)) {
      const px = item.pivot.x;
      const py = item.pivot.y;
      svgOverlay.append(
        svgEl('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: '3', fill: color }),
        svgEl('path', {
          d: `M ${px - 7} ${py} L ${px - 3} ${py} M ${px + 3} ${py} L ${px + 7} ${py} M ${px} ${py - 7} L ${px} ${py - 3} M ${px} ${py + 3} L ${px} ${py + 7}`,
          stroke: color,
          'stroke-width': '1',
        }),
      );
    }
  }

  function renderOverlay() {
    const hudHidden = Boolean(isHudHidden?.());
    const hasHoverItem = state.pickerActive && state.pickStack.length > 0;
    const activeItem = hasHoverItem ? state.pickStack[state.pickIndex] : null;
    const showOverlay = !hudHidden && (state.pickerActive || svgOverlay.childElementCount > 0);
    overlayEl.hidden = !showOverlay;

    if (hudHidden) {
      crumbEl.hidden = true;
      svgOverlay.replaceChildren();
      return;
    }

    if (!state.pickerActive) {
      crumbEl.hidden = true;
      return;
    }

    drawReticleForItem(activeItem);
    if (!activeItem) {
      crumbEl.hidden = true;
      return;
    }

    const color = roleColor(activeItem);
    crumbDot.style.background = color;
    crumbEl.style.borderColor = color;
    crumbText.textContent = formatPickerBreadcrumb(activeItem, state.pickIndex, state.pickStack.length);
    crumbWarn.hidden = !activeItem.fallbackShader;
    crumbEl.hidden = false;

    const w = crumbEl.offsetWidth || 260;
    const h = crumbEl.offsetHeight || 28;
    const left = clamp(state.cursorX + 16, 8, Math.max(8, window.innerWidth - w - 8));
    const top = clamp(state.cursorY + 18, 8, Math.max(8, window.innerHeight - h - 8));
    crumbEl.style.left = `${Math.round(left)}px`;
    crumbEl.style.top = `${Math.round(top)}px`;
  }

  function showPivotReticle(pivot, kind = 'vfx', role = 'cast') {
    if (!pivot || !Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) {
      if (!state.pickerActive) {
        svgOverlay.replaceChildren();
        overlayEl.hidden = true;
      }
      return;
    }
    overlayEl.hidden = Boolean(isHudHidden?.());
    drawReticleForItem({
      kind,
      role,
      pivot,
      rect: { left: pivot.x - 18, top: pivot.y - 18, right: pivot.x + 18, bottom: pivot.y + 18, width: 36, height: 36 },
    });
  }

  function clearHoverPreview() {
    state.hoveredNode = null;
    if (!state.pickerActive) {
      svgOverlay.replaceChildren();
      overlayEl.hidden = true;
    }
    applySpotlight();
  }

  // ---- Picker Input Handlers ---------------------------------------------------------------

  function syncPickerHover() {
    const item = state.pickStack[state.pickIndex] || null;
    if (!item) {
      state.hoveredNode = null;
    } else if (item.kind === 'spine') {
      state.hoveredNode = { kind: 'spine', unitKey: item.unitKey, slotIndex: item.slotIndex };
    } else {
      state.hoveredNode = { kind: 'vfx', effectId: item.effectId, nodeIndex: item.nodeIndex };
    }
    applySpotlight();
    renderOverlay();
  }

  function onPickerMove(e) {
    if (!state.pickerActive || state.destroyed) return;
    state.cursorX = e.clientX;
    state.cursorY = e.clientY;
    const api = inspect();
    if (!api?.pickAt) return;
    if (e.target && e.target.closest?.('.sbi-card, .sb, #sb-ui, .sbp-back')) {
      state.pickStack = [];
      state.pickIndex = 0;
      syncPickerHover();
      return;
    }
    const stack = api.pickAt(e.clientX, e.clientY) || [];
    state.pickStack = stack;
    state.pickIndex = stack.length ? clamp(state.pickIndex, 0, stack.length - 1) : 0;
    syncPickerHover();
  }

  function onPickerWheel(e) {
    if (!state.pickerActive || state.destroyed) return;
    if (e.target && e.target.closest?.('.sbi-card, .sb, #sb-ui, .sbp-back')) return;
    if (!state.pickStack.length) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY > 0 ? 1 : -1;
    state.pickIndex = cycleStackIndex(state.pickIndex, delta, state.pickStack.length);
    syncPickerHover();
  }

  function onPickerKeyDown(e) {
    if (!state.pickerActive || state.destroyed) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      togglePicker(false);
      return;
    }
    if (e.key === 'Tab' && state.pickStack.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.shiftKey ? -1 : 1;
      state.pickIndex = cycleStackIndex(state.pickIndex, delta, state.pickStack.length);
      syncPickerHover();
    }
  }

  function commitPickedItem(item) {
    if (!item) return;
    if (item.kind === 'spine') {
      state.selectedUnitKey = item.unitKey || state.selectedUnitKey;
      state.selectedNode = { kind: 'spine', unitKey: item.unitKey, slotIndex: item.slotIndex };
      state.hierarchyMode = 'unit';
      if (item.unitKey) onSelectUnit?.(item.unitKey);
    } else {
      state.selectedNode = { kind: 'vfx', effectId: item.effectId, nodeIndex: item.nodeIndex };
      if (item.unitKey) {
        state.selectedUnitKey = item.unitKey;
        onSelectUnit?.(item.unitKey);
      } else if (item.unitId != null) {
        const units = inspect()?.listUnits?.() || [];
        const owner = units.find((u) => String(u.id) === String(item.unitId) || String(u.uid) === String(item.unitId));
        if (owner) {
          state.selectedUnitKey = owner.key;
          onSelectUnit?.(owner.key);
        }
      }
    }
    state.tab = 'hierarchy';
    open();
    applySpotlight();
    refresh();
  }

  function onPickerPointerDown(e) {
    if (!state.pickerActive || state.destroyed || e.button !== 0) return;
    if (e.target && e.target.closest?.('.sbi-card, .sb, #sb-ui, .sbp-back')) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onPickerClick(e) {
    if (!state.pickerActive || state.destroyed || e.button !== 0) return;
    if (e.target && e.target.closest?.('.sbi-card, .sb, #sb-ui, .sbp-back')) return;
    e.preventDefault();
    e.stopPropagation();
    const api = inspect();
    const stack = state.pickStack.length ? state.pickStack : api?.pickAt?.(e.clientX, e.clientY) || [];
    const chosen = stack[state.pickIndex] || stack[0] || null;
    togglePicker(false);
    if (chosen) commitPickedItem(chosen);
  }

  function bindPickerListeners(on) {
    const fn = on ? 'addEventListener' : 'removeEventListener';
    window[fn]('pointermove', onPickerMove, true);
    window[fn]('wheel', onPickerWheel, { passive: false, capture: true });
    window[fn]('keydown', onPickerKeyDown, true);
    window[fn]('pointerdown', onPickerPointerDown, true);
    window[fn]('click', onPickerClick, true);
  }

  // ---- Render Helpers: Scene Bar & Telemetry -----------------------------------------------

  function renderSceneBar(spineInfo) {
    const api = inspect();
    const backdrop = api?.getBackdrop?.() || 'default';
    const overlays = api?.getOverlays?.() || {};
    const rs = getRenderState?.() || {};
    const spineMode = spineInfo?.mode || rs.spineMode || 'gpu';

    sceneBackdropBtn.textContent = backdrop === 'checker' ? 'Bg: Checker' : backdrop === 'dark' ? 'Bg: Dark' : 'Bg: Default';
    sceneBackdropBtn.setAttribute('aria-pressed', String(backdrop !== 'default'));
    sceneDimBtn.setAttribute('aria-pressed', String(state.dimNonSelected));
    sceneWireBtn.setAttribute('aria-pressed', String(Boolean(overlays.wireframe)));
    sceneMountsBtn.setAttribute('aria-pressed', String(Boolean(overlays.mounts)));
    sceneCoordsBtn.setAttribute('aria-pressed', String(Boolean(overlays.tileCoords)));
    sceneSpineBtn.textContent = `Spine: ${String(spineMode).toUpperCase()}`;
    sceneSpineBtn.setAttribute('aria-pressed', String(spineMode === 'cpu'));

    const camMod = Boolean(api?.camera?.isModified?.());
    sceneCamResetBtn.disabled = !camMod;
    sceneCamResetBtn.setAttribute('aria-pressed', String(camMod));

    if (spineInfo && spineInfo.hasClipping) {
      sceneClipBtn.hidden = false;
      sceneClipBtn.setAttribute('aria-pressed', String(spineInfo.clipOn !== false));
    } else {
      sceneClipBtn.hidden = true;
    }

    const parts = [];
    if (rs.officialFx) parts.push(`FX:${rs.officialFx}`);
    parts.push(String(spineMode).toUpperCase());
    if (rs.boardMode) parts.push(String(rs.boardMode).toUpperCase());
    headMeta.textContent = parts.join(' · ');
  }

  function renderTelemetry(units, effects, spineInfo) {
    const api = inspect();
    const backdrop = api?.getBackdrop?.() || 'default';
    const overlays = api?.getOverlays?.() || {};
    const rs = getRenderState?.() || {};
    const selUnit = findUnitRecord(units);

    telCheckerBtn.setAttribute('aria-pressed', String(backdrop === 'checker'));
    telDimBtn.setAttribute('aria-pressed', String(state.dimNonSelected));
    telWireBtn.setAttribute('aria-pressed', String(Boolean(overlays.wireframe)));

    let title = 'No node selected';
    const stats = [];
    let texUrl = '';
    let fallback = false;
    let viewerHref = '';

    if (state.selectedNode?.kind === 'vfx') {
      const fx = effects.find((f) => f.id === state.selectedNode.effectId) || null;
      const node = fx?.nodes?.find((n) => n.index === state.selectedNode.nodeIndex) || null;
      if (fx) {
        const srcUnit = fx.sourceId != null
          ? units.find((u) => String(u.id) === String(fx.sourceId) || String(u.uid) === String(fx.sourceId))
          : null;
        viewerHref = fxViewerUrl(fx.key, srcUnit?.charId || selUnit?.charId || '', rs.officialFx || 'full');
        if (node) {
          title = `${fx.key} / ${node.name}`;
          stats.push(`Layer: ${node.layer ?? '—'}`);
          stats.push(`Order: ${node.order ?? '—'}`);
          stats.push(`Queue: ${node.queue ?? '—'}`);
          stats.push(`Blend: ${node.blend || node.shaderFamily || '—'}`);
          stats.push(`Pts: ${node.particles ?? 0}`);
          if (node.mainTexUrl) texUrl = node.mainTexUrl;
          fallback = Boolean(node.fallbackShader);
        } else {
          title = `${fx.key} (${fx.role || 'vfx'})`;
          stats.push(`State: ${fx.state || '—'}`);
          stats.push(`Nodes: ${fx.nodes?.length ?? 0}`);
          stats.push(`Pts: ${fx.particles ?? 0}`);
        }
      }
    } else if (state.selectedNode?.kind === 'spine') {
      const sUnit = units.find((u) => u.key === state.selectedNode.unitKey) || selUnit;
      const info = sUnit?.key === spineInfo?.unitKey ? spineInfo : api?.spineInfo?.(state.selectedNode.unitKey);
      const slot = info?.slots?.find((s) => s.index === state.selectedNode.slotIndex) || null;
      if (slot) {
        title = `${sUnit?.name || state.selectedNode.unitKey} / ${slot.name}`;
        stats.push(`Draw: #${slot.drawIndex ?? slot.index}`);
        stats.push(`Bone: ${slot.boneName || '—'}`);
        stats.push(`Blend: ${slot.blendMode ?? 'normal'}`);
        stats.push(`Attach: ${slot.attachment || 'none'}`);
      }
    } else if (selUnit) {
      title = `${selUnit.name || selUnit.key} (${selUnit.side || 'unit'})`;
      stats.push(`Tile: (${Math.round(selUnit.y ?? 0)}, ${Math.round(selUnit.x ?? 0)})`);
      stats.push(`Dir: ${selUnit.dir || '—'}`);
      if (spineInfo) stats.push(`Slots: ${spineInfo.slots?.length ?? 0}`);
    }

    telTitle.textContent = title;
    telStats.replaceChildren(...stats.map((s) => el('span', null, s)));
    telFallback.hidden = !fallback;
    if (texUrl) {
      telTexImg.src = texUrl;
      telTexImg.hidden = false;
    } else {
      telTexImg.hidden = true;
      telTexImg.removeAttribute('src');
    }

    if (viewerHref) {
      telFxViewerLink.href = viewerHref;
      telFxViewerLink.removeAttribute('aria-disabled');
    } else {
      telFxViewerLink.href = '#';
      telFxViewerLink.setAttribute('aria-disabled', 'true');
    }
  }

  // ---- Render Helpers: Hierarchy Tree ------------------------------------------------------

  function renderEffectCard(fx, isRecent = false) {
    const api = inspect();
    const isEffectSelected = state.selectedNode?.kind === 'vfx' && state.selectedNode.effectId === fx.id && state.selectedNode.nodeIndex == null;
    const card = el('div', {
      className: `sbi-fx-card${isEffectSelected ? ' is-selected' : ''}${isRecent ? ' is-recent' : ''}`,
    });

    const isExpanded = !state.collapsedFx.has(fx.id);
    const expBtn = el(
      'button',
      {
        type: 'button',
        className: 'sbi-exp',
        title: isExpanded ? 'Collapse nodes' : 'Expand nodes',
        onClick: (e) => {
          e.stopPropagation();
          if (state.collapsedFx.has(fx.id)) state.collapsedFx.delete(fx.id);
          else state.collapsedFx.add(fx.id);
          refresh();
        },
      },
      isExpanded ? '▾' : '▸',
    );

    const activeChk = el('input', {
      type: 'checkbox',
      className: 'sbi-chk',
      checked: !fx.muted,
      title: 'Toggle effect active (mute)',
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        api?.setEffectMute?.(fx.id, !e.currentTarget.checked);
        redrawSafe();
        refresh();
      },
    });

    const soloBtn = el(
      'button',
      {
        type: 'button',
        className: 'sbi-solo',
        'aria-pressed': String(Boolean(fx.solo)),
        title: 'Solo effect',
        onClick: (e) => {
          e.stopPropagation();
          api?.setEffectSolo?.(fx.id, !fx.solo);
          redrawSafe();
          refresh();
        },
      },
      'S',
    );

    const roleTag = el('span', { className: `sbi-role ${roleClass({ kind: 'vfx', role: fx.role })}` }, fx.role || 'vfx');
    const ptsTag = el('span', { className: 'sbi-pts' }, `${fx.particles ?? 0}p`);
    const labelText = isRecent ? `${fx.key} (ended)` : fx.key;

    const headRow = el(
      'div',
      {
        className: `sbi-row${fx.muted || fx.hidden ? ' is-muted' : ''}${isEffectSelected ? ' is-selected' : ''}`,
        onMouseenter: () => {
          state.hoveredNode = { kind: 'vfx', effectId: fx.id };
          applySpotlight();
          showPivotReticle(fx.screenPivot, 'vfx', fx.role);
        },
        onMouseleave: clearHoverPreview,
        onClick: () => {
          state.selectedNode = { kind: 'vfx', effectId: fx.id };
          applySpotlight();
          refresh();
        },
      },
      expBtn,
      activeChk,
      soloBtn,
      el('span', { className: 'sbi-name', title: fx.key }, labelText),
      roleTag,
      ptsTag,
    );

    card.append(headRow);

    if (isExpanded && Array.isArray(fx.nodes) && fx.nodes.length) {
      let collapsedSet = state.collapsedNodes.get(fx.id);
      if (!collapsedSet) {
        collapsedSet = new Set();
        state.collapsedNodes.set(fx.id, collapsedSet);
      }
      const treeRows = buildNodeTree(fx.nodes, collapsedSet);
      const nodesBox = el('div', { className: 'sbi-nodes' });

      for (const { node, depth, hasChildren } of treeRows) {
        const isNodeSel =
          state.selectedNode?.kind === 'vfx' &&
          state.selectedNode.effectId === fx.id &&
          state.selectedNode.nodeIndex === node.index;
        const isMuted = Boolean(node.muted || fx.muted || !node.active);

        const nodeExp = hasChildren
          ? el(
              'button',
              {
                type: 'button',
                className: 'sbi-exp',
                onClick: (e) => {
                  e.stopPropagation();
                  if (collapsedSet.has(node.index)) collapsedSet.delete(node.index);
                  else collapsedSet.add(node.index);
                  refresh();
                },
              },
              collapsedSet.has(node.index) ? '▸' : '▾',
            )
          : el('span', { className: 'sbi-exp' });

        const nodeChk = el('input', {
          type: 'checkbox',
          className: 'sbi-chk',
          checked: !node.muted,
          title: 'Toggle GameObject active (mute)',
          onClick: (e) => e.stopPropagation(),
          onChange: (e) => {
            api?.setNodeMute?.(fx.id, node.index, !e.currentTarget.checked);
            redrawSafe();
            refresh();
          },
        });

        const nodeSolo = el(
          'button',
          {
            type: 'button',
            className: 'sbi-solo',
            'aria-pressed': String(Boolean(node.solo)),
            title: 'Solo node',
            onClick: (e) => {
              e.stopPropagation();
              api?.setNodeSolo?.(fx.id, node.index, !node.solo);
              redrawSafe();
              refresh();
            },
          },
          'S',
        );

        const indent = depth > 0 ? el('span', { className: 'sbi-indent' }, `${'· '.repeat(depth)}`) : null;
        const partTag = node.part ? el('span', { className: 'sbi-role' }, node.part) : null;
        const warnTag = node.fallbackShader ? el('span', { className: 'sbi-warn-dot', title: 'Fallback shader' }, '!') : null;
        const nodePts = node.particles != null ? el('span', { className: 'sbi-pts' }, `${node.particles}p`) : null;

        const row = el(
          'div',
          {
            className: `sbi-row${isMuted ? ' is-muted' : ''}${isNodeSel ? ' is-selected' : ''}`,
            onMouseenter: () => {
              state.hoveredNode = { kind: 'vfx', effectId: fx.id, nodeIndex: node.index };
              applySpotlight();
              showPivotReticle(fx.screenPivot, 'vfx', fx.role);
            },
            onMouseleave: clearHoverPreview,
            onClick: () => {
              state.selectedNode = { kind: 'vfx', effectId: fx.id, nodeIndex: node.index };
              applySpotlight();
              refresh();
            },
          },
          indent,
          nodeExp,
          nodeChk,
          nodeSolo,
          el('span', { className: 'sbi-name', title: node.name }, node.name),
          warnTag,
          partTag,
          nodePts,
        );
        nodesBox.append(row);
      }
      card.append(nodesBox);
    }

    return card;
  }

  function renderSpineSection(unit, spineInfo, mounts) {
    const api = inspect();
    const details = el('details', { className: 'sbi-group', open: true });
    const slotCount = spineInfo?.slots?.length ?? 0;
    const trackCount = spineInfo?.tracks?.length ?? 0;
    const boneCount = spineInfo?.bones?.length ?? 0;

    details.append(
      el(
        'summary',
        null,
        'Spine Tracks / Slots / Bones',
        el('span', { className: 'sbi-group__meta' }, `${trackCount}T · ${slotCount}S · ${boneCount}B`),
      ),
    );

    const body = el('div', { className: 'sbi-group__body' });

    if (!spineInfo) {
      body.append(el('div', { className: 'sbi-empty' }, 'No Spine skeleton on this unit.'));
      details.append(body);
      return details;
    }

    if (Array.isArray(spineInfo.tracks) && spineInfo.tracks.length) {
      const tracksWrap = el('div', { className: 'sbi-tracks' });
      for (const tr of spineInfo.tracks) {
        const dur = Number.isFinite(tr.duration) ? tr.duration.toFixed(2) : '0.00';
        const tt = Number.isFinite(tr.trackTime) ? tr.trackTime.toFixed(2) : '0.00';
        const mixName = typeof tr.mixingFrom === 'string' ? tr.mixingFrom : tr.mixingFrom?.animation;
        tracksWrap.append(
          el(
            'div',
            { className: 'sbi-track-pill' },
            el('b', null, `T${tr.trackIndex}`),
            el('span', null, tr.animation || '—'),
            el('span', null, `${tt}/${dur}s`),
            tr.loop ? el('span', null, 'loop') : null,
            mixName ? el('span', null, `mix:${mixName}`) : null,
          ),
        );
      }
      body.append(tracksWrap);
    }

    for (const slot of spineInfo.slots || []) {
      const isSel =
        state.selectedNode?.kind === 'spine' &&
        state.selectedNode.unitKey === unit.key &&
        state.selectedNode.slotIndex === slot.index;
      const isMuted = Boolean(slot.muted || !slot.visible);

      const chk = el('input', {
        type: 'checkbox',
        className: 'sbi-chk',
        checked: !slot.muted,
        title: 'Toggle slot visibility (mute)',
        onClick: (e) => e.stopPropagation(),
        onChange: (e) => {
          api?.setSlotMute?.(unit.key, slot.index, !e.currentTarget.checked);
          redrawSafe();
          refresh();
        },
      });

      const soloBtn = el(
        'button',
        {
          type: 'button',
          className: 'sbi-solo',
          'aria-pressed': String(Boolean(slot.solo)),
          title: 'Solo Spine slot',
          onClick: (e) => {
            e.stopPropagation();
            api?.setSlotSolo?.(unit.key, slot.index, !slot.solo);
            redrawSafe();
            refresh();
          },
        },
        'S',
      );

      const row = el(
        'div',
        {
          className: `sbi-row${isMuted ? ' is-muted' : ''}${isSel ? ' is-selected' : ''}`,
          onMouseenter: () => {
            state.hoveredNode = { kind: 'spine', unitKey: unit.key, slotIndex: slot.index };
            applySpotlight();
          },
          onMouseleave: clearHoverPreview,
          onClick: () => {
            state.selectedNode = { kind: 'spine', unitKey: unit.key, slotIndex: slot.index };
            applySpotlight();
            refresh();
          },
        },
        chk,
        soloBtn,
        el('span', { className: 'sbi-name', title: `${slot.name} (${slot.attachment || 'empty'})` }, slot.name),
        slot.isClip ? el('span', { className: 'sbi-role is-proj' }, 'CLIP') : null,
        el('span', { className: 'sbi-role is-spine' }, slot.attachment || 'empty'),
      );
      body.append(row);
    }

    if (Array.isArray(mounts) && mounts.length) {
      const mountGroup = el('details', { className: 'sbi-group' });
      mountGroup.append(el('summary', null, 'Mounts', el('span', { className: 'sbi-group__meta' }, String(mounts.length))));
      const mBody = el('div', { className: 'sbi-group__body' });
      for (const m of mounts) {
        const w = Array.isArray(m.world) ? m.world.map((n) => Number(n).toFixed(2)).join(', ') : '—';
        mBody.append(
          el(
            'div',
            {
              className: 'sbi-row',
              onMouseenter: () => showPivotReticle(m.screen, 'spine', 'cast'),
              onMouseleave: clearHoverPreview,
            },
            el('span', { className: 'sbi-name' }, m.name),
            el('span', { className: 'sbi-pts' }, `[${w}]`),
          ),
        );
      }
      mountGroup.append(mBody);
      body.append(mountGroup);
    }

    if (Array.isArray(spineInfo.bones) && spineInfo.bones.length) {
      const boneGroup = el('details', { className: 'sbi-group' });
      boneGroup.append(el('summary', null, 'Bones', el('span', { className: 'sbi-group__meta' }, String(spineInfo.bones.length))));
      const bBody = el('div', { className: 'sbi-group__body' });
      for (const b of spineInfo.bones) {
        bBody.append(
          el(
            'div',
            { className: `sbi-row${b.active === false ? ' is-muted' : ''}` },
            el('span', { className: 'sbi-name', title: b.parent || '' }, b.name),
            el('span', { className: 'sbi-pts' }, `${Number(b.worldX ?? 0).toFixed(1)}, ${Number(b.worldY ?? 0).toFixed(1)} · ${Math.round(b.rotation ?? 0)}°`),
          ),
        );
      }
      boneGroup.append(bBody);
      body.append(boneGroup);
    }

    details.append(body);
    return details;
  }

  function renderVfxSection(title, list, isRecent = false, openByDefault = true) {
    const details = el('details', { className: 'sbi-group', open: openByDefault || list.length > 0 });
    details.append(el('summary', null, title, el('span', { className: 'sbi-group__meta' }, String(list.length))));
    const body = el('div', { className: 'sbi-group__body' });
    if (!list.length) {
      body.append(el('div', { className: 'sbi-empty' }, 'None'));
    } else {
      for (const fx of list) body.append(renderEffectCard(fx, isRecent));
    }
    details.append(body);
    return details;
  }

  function renderHierarchy() {
    const api = inspect();
    const units = api?.listUnits?.() || [];
    const selUnit = findUnitRecord(units);
    if (selUnit && !state.selectedUnitKey) state.selectedUnitKey = selUnit.key;

    chipLabel.textContent = selUnit ? selUnit.name || selUnit.key : 'Board FX';

    modeUnitBtn.setAttribute('aria-pressed', String(state.hierarchyMode === 'unit'));
    modeBoardBtn.setAttribute('aria-pressed', String(state.hierarchyMode === 'board'));

    // Unit selector dropdown & chips
    unitSelect.replaceChildren();
    unitChipsEl.replaceChildren();
    if (!units.length) {
      unitSelect.append(el('option', { value: '' }, 'No active units'));
    } else {
      for (const u of units) {
        const label = `${u.name || u.key} (${u.side || u.kind || 'unit'})`;
        unitSelect.append(el('option', { value: u.key, selected: u.key === selUnit?.key }, label));
        unitChipsEl.append(
          el(
            'button',
            {
              type: 'button',
              className: 'sbi-uchip',
              'aria-pressed': String(u.key === selUnit?.key),
              onClick: () => {
                state.selectedUnitKey = u.key;
                state.hierarchyMode = 'unit';
                onSelectUnit?.(u.key);
                applySpotlight();
                refresh();
              },
            },
            el('span', { className: `sbi-uchip__dot${u.side === 'enemy' ? ' is-enemy' : ''}` }),
            u.name || u.key,
          ),
        );
      }
    }

    const effects = api?.listEffects?.({ includeRecent: true }) || [];
    const spineInfo = selUnit?.hasSpine ? api?.spineInfo?.(selUnit.key) : null;
    const mounts = selUnit ? api?.unitMounts?.(selUnit.key) : [];

    renderSceneBar(spineInfo);

    const prevScroll = hierScrollEl.scrollTop;
    const nodes = [];

    if (state.hierarchyMode === 'board') {
      const active = effects.filter((f) => f.alive);
      const recent = effects.filter((f) => !f.alive);
      nodes.push(renderVfxSection('Active Board FX', active, false, true));
      nodes.push(renderVfxSection('Recent FX (~2.5 s)', recent, true, recent.length > 0));
    } else if (!selUnit) {
      nodes.push(el('div', { className: 'sbi-empty' }, 'Select a unit on the board or switch to All Board FX.'));
    } else {
      nodes.push(renderSpineSection(selUnit, spineInfo, mounts));
      const grouped = groupEffectsForUnit(effects, selUnit);
      nodes.push(renderVfxSection('Cast / Skill VFX', grouped.cast, false, true));
      nodes.push(renderVfxSection('Projectiles', grouped.projectile, false, grouped.projectile.length > 0));
      nodes.push(renderVfxSection('Hit Effects', grouped.hit, false, grouped.hit.length > 0));
      nodes.push(renderVfxSection('Tile / Ground FX', grouped.tile, false, grouped.tile.length > 0));
      nodes.push(renderVfxSection('Recent FX (~2.5 s)', grouped.recent, true, grouped.recent.length > 0));
    }

    hierScrollEl.replaceChildren(...nodes);
    hierScrollEl.scrollTop = prevScroll;
    renderTelemetry(units, effects, spineInfo);
  }

  // ---- Render Helpers: Event & Audio Trace -------------------------------------------------

  function renderTraceList() {
    const units = inspect()?.listUnits?.() || [];
    const selUnit = findUnitRecord(units);
    const filtered = filterTraceEntries(state.traceEntries, {
      mode: state.traceMode,
      search: state.traceSearch,
      selectedUnit: selUnit,
    });

    traceCountEl.textContent = String(state.traceEntries.length);

    if (!filtered.length) {
      traceListEl.replaceChildren(el('div', { className: 'sbi-empty' }, 'No trace events match current filters.'));
      return;
    }

    const slice = filtered.length > TRACE_RENDER_LIMIT ? filtered.slice(-TRACE_RENDER_LIMIT) : filtered;
    const rows = slice.map((entry) => {
      const isAudio = entry.kind === 'audio';
      const voiceMode = entry.voiceMode || 'real';
      const badgeClass = isAudio ? `is-${voiceMode}` : 'is-sim';
      const badgeLabel = isAudio ? voiceMode.toUpperCase() : 'SIM';
      const gt = Number.isFinite(entry.gt) ? `${entry.gt.toFixed(2)}s` : '';
      const tick = entry.tick != null ? `t${entry.tick}` : 't?';

      const metaParts = [];
      if (isAudio) {
        if (entry.bank) metaParts.push(el('span', null, `bank:${entry.bank}`));
        const mp3Name = basenameOf(entry.mp3);
        if (mp3Name) metaParts.push(el('span', null, mp3Name));
        if (entry.group) metaParts.push(el('span', null, `[${entry.group}]`));
        if (Number.isFinite(entry.pan)) {
          const pct = clamp((entry.pan + 1) * 50, 0, 100);
          metaParts.push(
            el(
              'span',
              { className: 'sbi-pan', title: `Stereo pan ${entry.pan.toFixed(2)}` },
              panLabel(entry.pan),
              el('span', { className: 'sbi-pan__bar' }, el('span', { className: 'sbi-pan__dot', style: { left: `${pct}%` } })),
            ),
          );
        }
        if (entry.dropReason) {
          metaParts.push(el('span', { className: 'sbi-t-reason' }, `drop:${entry.dropReason}`));
        }
      } else if (entry.eventType) {
        metaParts.push(el('span', null, entry.eventType));
      }

      return el(
        'button',
        {
          type: 'button',
          className: `sbi-trace-row${voiceMode === 'dropped' ? ' is-dropped' : ''}`,
          title: `Jump to tick ${entry.tick ?? 0}`,
          onClick: () => {
            if (entry.tick == null || !onJumpToTick) return;
            Promise.resolve(onJumpToTick(entry.tick)).then(() => refresh());
          },
        },
        el('span', { className: 'sbi-t-time' }, `${tick} ${gt}`.trim()),
        el('span', { className: `sbi-t-badge ${badgeClass}` }, badgeLabel),
        el(
          'span',
          { className: 'sbi-t-main' },
          el(
            'span',
            { className: 'sbi-t-head' },
            el('span', { className: 'sbi-t-unit' }, entry.unitName || '—'),
            el('span', { className: 'sbi-t-summary' }, entry.summary || entry.eventType || ''),
          ),
          metaParts.length ? el('span', { className: 'sbi-t-meta' }, metaParts) : null,
        ),
      );
    });

    const atBottom = traceListEl.scrollHeight - traceListEl.scrollTop - traceListEl.clientHeight < 28;
    traceListEl.replaceChildren(...rows);
    if (state.traceAutoScroll && atBottom) {
      traceListEl.scrollTop = traceListEl.scrollHeight;
    }
  }

  function attachTraceSubscription() {
    if (state.unsubTrace) return;
    const api = inspect();
    if (!api?.onTrace) return;
    api.setTrace?.(true);
    state.traceEntries = api.getTrace?.()?.slice() || [];
    state.unsubTrace = api.onTrace((entry) => {
      state.traceEntries.push(entry);
      if (state.traceEntries.length > 800) state.traceEntries.shift();
      if (!state.open || state.collapsed || state.tab !== 'trace') {
        traceCountEl.textContent = String(state.traceEntries.length);
        return;
      }
      if (!state.traceFlushRaf) {
        state.traceFlushRaf = requestAnimationFrame(() => {
          state.traceFlushRaf = 0;
          renderTraceList();
        });
      }
    });
  }

  function detachTraceSubscription() {
    if (state.unsubTrace) {
      try {
        state.unsubTrace();
      } catch { /* ignore */ }
      state.unsubTrace = null;
    }
    if (state.traceFlushRaf) {
      cancelAnimationFrame(state.traceFlushRaf);
      state.traceFlushRaf = 0;
    }
    inspect()?.setTrace?.(false);
  }

  // ---- Wire UI Events ----------------------------------------------------------------------

  pickBtn.addEventListener('click', () => togglePicker());
  refreshBtn.addEventListener('click', () => refresh());

  clearOvBtn.addEventListener('click', () => {
    const api = inspect();
    api?.clearSlotOverrides?.();
    api?.clearEffectOverrides?.();
    state.dimNonSelected = false;
    state.selectedNode = null;
    state.hoveredNode = null;
    api?.setSpotlight?.({ dimNonSelected: false, selected: null, hovered: null });
    api?.setBackdrop?.('default');
    api?.setOverlays?.({ mounts: false, tileCoords: false, wireframe: false });
    api?.redraw?.();
    refresh();
  });

  collapseBtn.addEventListener('click', () => {
    state.collapsed = !state.collapsed;
    cardEl.classList.toggle('is-collapsed', state.collapsed);
    chipLabel.hidden = !state.collapsed;
    collapseBtn.textContent = state.collapsed ? '+' : '—';
    collapseBtn.title = state.collapsed ? 'Expand Inspector' : 'Collapse to chip';
    if (!state.collapsed) refresh();
  });

  closeBtn.addEventListener('click', () => close());

  tabHierBtn.addEventListener('click', () => {
    state.tab = 'hierarchy';
    tabHierBtn.setAttribute('aria-selected', 'true');
    tabTraceBtn.setAttribute('aria-selected', 'false');
    hierPane.hidden = false;
    tracePane.hidden = true;
    refresh();
  });

  tabTraceBtn.addEventListener('click', () => {
    state.tab = 'trace';
    tabHierBtn.setAttribute('aria-selected', 'false');
    tabTraceBtn.setAttribute('aria-selected', 'true');
    hierPane.hidden = true;
    tracePane.hidden = false;
    attachTraceSubscription();
    state.traceEntries = inspect()?.getTrace?.()?.slice() || state.traceEntries;
    renderTraceList();
  });

  modeUnitBtn.addEventListener('click', () => {
    state.hierarchyMode = 'unit';
    refresh();
  });

  modeBoardBtn.addEventListener('click', () => {
    state.hierarchyMode = 'board';
    refresh();
  });

  unitSelect.addEventListener('change', () => {
    const key = unitSelect.value || null;
    state.selectedUnitKey = key;
    state.hierarchyMode = 'unit';
    if (key) onSelectUnit?.(key);
    applySpotlight();
    refresh();
  });

  function focusSelectedTarget() {
    const api = inspect();
    if (!api?.camera) return;
    if (state.selectedNode?.kind === 'vfx' && state.selectedNode.effectId) {
      api.camera.focusEffect?.(state.selectedNode.effectId, 1.85);
    } else if (state.selectedUnitKey) {
      api.camera.focusUnit?.(state.selectedUnitKey, 1.85);
    }
    api.redraw?.();
    refresh();
  }

  function toggleCheckerBackdrop() {
    const api = inspect();
    if (!api?.setBackdrop) return;
    const cur = api.getBackdrop?.() || 'default';
    api.setBackdrop(cur === 'checker' ? 'default' : 'checker');
    api.redraw?.();
    refresh();
  }

  function cycleBackdrop() {
    const api = inspect();
    if (!api?.setBackdrop) return;
    const cur = api.getBackdrop?.() || 'default';
    const next = cur === 'default' ? 'checker' : cur === 'checker' ? 'dark' : 'default';
    api.setBackdrop(next);
    api.redraw?.();
    refresh();
  }

  function toggleDimOthers() {
    state.dimNonSelected = !state.dimNonSelected;
    applySpotlight();
    refresh();
  }

  function toggleOverlayKey(key) {
    const api = inspect();
    if (!api?.setOverlays) return;
    const cur = api.getOverlays?.() || {};
    api.setOverlays({ [key]: !cur[key] });
    api.redraw?.();
    refresh();
  }

  sceneCamFocusBtn.addEventListener('click', focusSelectedTarget);
  sceneCamResetBtn.addEventListener('click', () => {
    inspect()?.camera?.reset?.();
    redrawSafe();
    refresh();
  });
  sceneBackdropBtn.addEventListener('click', cycleBackdrop);
  sceneDimBtn.addEventListener('click', toggleDimOthers);
  sceneWireBtn.addEventListener('click', () => toggleOverlayKey('wireframe'));
  sceneMountsBtn.addEventListener('click', () => toggleOverlayKey('mounts'));
  sceneCoordsBtn.addEventListener('click', () => toggleOverlayKey('tileCoords'));
  sceneSpineBtn.addEventListener('click', () => {
    const api = inspect();
    if (!api?.setSpineMode) return;
    const cur = getRenderState?.()?.spineMode || api.spineInfo?.(state.selectedUnitKey || '')?.mode || 'gpu';
    api.setSpineMode(cur === 'cpu' ? 'gpu' : 'cpu');
    redrawSafe();
    refresh();
  });
  sceneClipBtn.addEventListener('click', () => {
    const api = inspect();
    if (!api?.setSpineClipping || !state.selectedUnitKey) return;
    const cur = api.spineInfo?.(state.selectedUnitKey)?.clipOn !== false;
    api.setSpineClipping(state.selectedUnitKey, !cur);
    redrawSafe();
    refresh();
  });

  telZoomBtn.addEventListener('click', focusSelectedTarget);
  telCheckerBtn.addEventListener('click', toggleCheckerBackdrop);
  telDimBtn.addEventListener('click', toggleDimOthers);
  telWireBtn.addEventListener('click', () => toggleOverlayKey('wireframe'));

  traceSearchInput.addEventListener('input', () => {
    state.traceSearch = traceSearchInput.value;
    renderTraceList();
  });
  traceAutoChk.addEventListener('change', () => {
    state.traceAutoScroll = traceAutoChk.checked;
  });
  traceClearBtn.addEventListener('click', () => {
    inspect()?.clearTrace?.();
    state.traceEntries = [];
    renderTraceList();
  });

  // ---- Polling Loop while Open -------------------------------------------------------------

  function startRefreshTimer() {
    if (state.refreshTimer) return;
    state.refreshTimer = setInterval(() => {
      if (!state.open || state.collapsed || state.destroyed) return;
      if (state.tab === 'hierarchy') renderHierarchy();
    }, REFRESH_MS);
  }

  function stopRefreshTimer() {
    if (!state.refreshTimer) return;
    clearInterval(state.refreshTimer);
    state.refreshTimer = 0;
  }

  // ---- Public Contract B API ---------------------------------------------------------------

  function open() {
    if (state.destroyed) return;
    state.open = true;
    state.collapsed = false;
    cardEl.classList.remove('is-collapsed');
    chipLabel.hidden = true;
    collapseBtn.textContent = '—';
    cardEl.hidden = false;

    const api = inspect();
    api?.setEnabled?.(true);
    attachTraceSubscription();
    startRefreshTimer();
    onOpenChange?.(true);
    refresh();
  }

  function close() {
    if (state.destroyed) return;
    state.open = false;
    cardEl.hidden = true;
    stopRefreshTimer();
    if (state.pickerActive) togglePicker(false);
    clearHoverPreview();
    if (state.dimNonSelected) {
      state.dimNonSelected = false;
      inspect()?.setSpotlight?.({ dimNonSelected: false, selected: null, hovered: null });
    }
    detachTraceSubscription();
    onOpenChange?.(false);
  }

  function toggle() {
    if (state.open) close();
    else open();
  }

  function isOpen() {
    return state.open;
  }

  function togglePicker(force) {
    if (state.destroyed) return false;
    const next = typeof force === 'boolean' ? force : !state.pickerActive;
    if (next === state.pickerActive) return state.pickerActive;
    state.pickerActive = next;

    const api = inspect();
    if (next) {
      api?.setEnabled?.(true);
      api?.setPicker?.(true);
      state.pickStack = [];
      state.pickIndex = 0;
      bindPickerListeners(true);
    } else {
      bindPickerListeners(false);
      api?.setPicker?.(false);
      state.pickStack = [];
      state.pickIndex = 0;
      state.hoveredNode = null;
      applySpotlight();
    }

    pickBtn.setAttribute('aria-pressed', String(state.pickerActive));
    renderOverlay();
    return state.pickerActive;
  }

  function isPickerActive() {
    return state.pickerActive;
  }

  function setSelectedUnit(unitOrKey) {
    state.selectedUnitKey = resolveUnitKey(unitOrKey);
    if (state.selectedNode?.kind === 'spine' && state.selectedNode.unitKey !== state.selectedUnitKey) {
      state.selectedNode = null;
    }
    if (state.open) {
      applySpotlight();
      refresh();
    }
  }

  function onBattleStart() {
    if (state.open) {
      attachTraceSubscription();
      refresh();
    }
  }

  function onPrepEnter() {
    if (state.selectedNode?.kind === 'vfx') state.selectedNode = null;
    if (state.open) {
      applySpotlight();
      refresh();
    }
  }

  function refresh() {
    if (state.destroyed || !state.open) return;
    if (state.tab === 'hierarchy') renderHierarchy();
    else renderTraceList();
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    stopRefreshTimer();
    bindPickerListeners(false);
    detachTraceSubscription();
    const api = inspect();
    api?.setPicker?.(false);
    api?.setSpotlight?.({ dimNonSelected: false, selected: null, hovered: null });
    rootEl.remove();
  }

  return {
    open,
    close,
    toggle,
    isOpen,
    togglePicker,
    isPickerActive,
    setSelectedUnit,
    onBattleStart,
    onPrepEnter,
    refresh,
    destroy,
  };
}
