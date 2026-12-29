// public/dev/sandbox-inspector.js — Floating dark-glass Rhodes Inspector Card,
// Hover Picker overlay, and Event & Audio Trace view for public/dev/sandbox.html.
// Consumes `view.debug.inspect` (Contract A) and exposes `createSandboxInspector` (Contract B).

const SVG_NS = 'http://www.w3.org/2000/svg';
const LIVE_REFRESH_MS = 350;
const TRACE_RENDER_LIMIT = 500;
const TRACE_COUNT_MIN_MS = 200;
const TRACE_RENDER_MIN_MS = 140;

const ROLE_LABELS = Object.freeze({
  cast: 'Cast',
  projectile: 'Proj',
  hit: 'Hit',
  buff: 'Buff',
  aura: 'Aura',
  tile: 'Tile',
  spine: 'Spine',
});

const PART_LABELS = Object.freeze({
  ps: 'Particles',
  trailmod: 'Trails',
  mesh: 'Mesh',
  skinned: 'Skinned',
  trail: 'Trail',
  line: 'Line',
  go: 'Group',
});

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
 * Maps an internal VFX/Spine role id to a compact user-friendly badge label.
 * @param {string | null | undefined} role
 * @returns {string}
 */
export function friendlyRoleLabel(role) {
  if (!role) return 'VFX';
  return ROLE_LABELS[String(role).toLowerCase()] || String(role);
}

/**
 * Maps an internal VFX node part id to a user-friendly component label.
 * @param {string | null | undefined} part
 * @returns {string}
 */
export function friendlyPartLabel(part) {
  if (!part) return '';
  return PART_LABELS[String(part).toLowerCase()] || String(part).toUpperCase();
}

/**
 * Builds distinct display labels for board units by numbering duplicates (`Name #1`, `Name #2`).
 * @param {Array<{ key?: any, name?: string, defId?: string }>} units
 * @returns {Map<any, string>}
 */
export function numberDuplicateUnits(units) {
  const labels = new Map();
  if (!Array.isArray(units) || !units.length) return labels;
  const counts = new Map();
  const baseOf = (u) => u?.name || u?.defId || String(u?.key ?? 'Unit');
  for (const u of units) {
    if (!u) continue;
    const base = baseOf(u);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  const seen = new Map();
  for (const u of units) {
    if (!u) continue;
    const base = baseOf(u);
    if ((counts.get(base) || 0) > 1) {
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      labels.set(u.key, `${base} #${n}`);
    } else {
      labels.set(u.key, base);
    }
  }
  return labels;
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
 * Builds a collapsible Spine Bone -> Slot hierarchy tree from `bones` (`parent`) and `slots` (`boneName`).
 * When `opts.hideEmpty` is true, empty slots and bone subtrees containing zero active slots are pruned.
 * @param {Array<object>} bones
 * @param {Array<object>} slots
 * @param {{ hideEmpty?: boolean, collapsedBones?: Set<string> | null }} [opts]
 * @returns {Array<{ kind: 'bone' | 'slot', key: string, depth: number, hasChildren: boolean, activeSlots?: number, totalSlots?: number, bone?: object, slot?: object }>}
 */
export function buildSpineHierarchy(bones, slots, opts = {}) {
  const hideEmpty = opts?.hideEmpty !== false;
  const collapsedBones = opts?.collapsedBones || null;
  const boneList = Array.isArray(bones) ? bones : [];
  const slotList = Array.isArray(slots) ? slots : [];
  const isSlotActive = (s) => Boolean(s && (s.hasAttachment ?? (s.attachment != null && s.attachment !== '')));

  if (!boneList.length) {
    const out = [];
    for (const slot of slotList) {
      if (hideEmpty && !isSlotActive(slot)) continue;
      out.push({ kind: 'slot', key: `slot:${slot.index}`, depth: 0, hasChildren: false, slot });
    }
    return out;
  }

  const byName = new Map();
  const childBones = new Map();
  const boneSlots = new Map();
  for (const b of boneList) {
    if (!b || !b.name || byName.has(b.name)) continue;
    byName.set(b.name, b);
    childBones.set(b.name, []);
    boneSlots.set(b.name, []);
  }

  const roots = [];
  for (const b of boneList) {
    if (!b || !b.name || byName.get(b.name) !== b) continue;
    if (b.parent && b.parent !== b.name && byName.has(b.parent)) {
      childBones.get(b.parent).push(b);
    } else {
      roots.push(b);
    }
  }

  const orphanSlots = [];
  for (const s of slotList) {
    if (!s) continue;
    if (s.boneName && boneSlots.has(s.boneName)) {
      boneSlots.get(s.boneName).push(s);
    } else {
      orphanSlots.push(s);
    }
  }

  const countsCache = new Map();
  const visiting = new Set();
  function countSubtree(boneName) {
    if (countsCache.has(boneName)) return countsCache.get(boneName);
    if (visiting.has(boneName)) return { total: 0, active: 0 };
    visiting.add(boneName);
    const ownSlots = boneSlots.get(boneName) || [];
    let total = ownSlots.length;
    let active = 0;
    for (const s of ownSlots) {
      if (isSlotActive(s)) active++;
    }
    for (const cb of childBones.get(boneName) || []) {
      const sub = countSubtree(cb.name);
      total += sub.total;
      active += sub.active;
    }
    visiting.delete(boneName);
    const res = { total, active };
    countsCache.set(boneName, res);
    return res;
  }
  for (const b of boneList) {
    if (b?.name) countSubtree(b.name);
  }

  const flat = [];
  const walked = new Set();

  function walkBone(b, depth) {
    if (walked.has(b.name)) return;
    walked.add(b.name);
    const counts = countsCache.get(b.name) || { total: 0, active: 0 };
    if (hideEmpty && counts.active === 0) return;

    const kids = (childBones.get(b.name) || []).filter((cb) => !hideEmpty || (countsCache.get(cb.name)?.active || 0) > 0);
    const ownSlots = (boneSlots.get(b.name) || []).filter((s) => !hideEmpty || isSlotActive(s));
    const hasChildren = kids.length > 0 || ownSlots.length > 0;
    const boneKey = `bone:${b.name}`;

    flat.push({
      kind: 'bone',
      key: boneKey,
      depth,
      hasChildren,
      activeSlots: counts.active,
      totalSlots: counts.total,
      bone: b,
    });

    if (collapsedBones && (collapsedBones.has(b.name) || collapsedBones.has(boneKey))) return;

    for (const s of ownSlots) {
      flat.push({
        kind: 'slot',
        key: `slot:${s.index}`,
        depth: depth + 1,
        hasChildren: false,
        slot: s,
      });
    }
    for (const cb of kids) {
      walkBone(cb, depth + 1);
    }
  }

  for (const r of roots) {
    walkBone(r, 0);
  }
  for (const s of orphanSlots) {
    if (hideEmpty && !isSlotActive(s)) continue;
    flat.push({ kind: 'slot', key: `slot:${s.index}`, depth: 0, hasChildren: false, slot: s });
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
 * Groups an already-filtered list of VFX objects by prefab `key` (preserving first-seen order)
 * so repeated AOE hit effects collapse cleanly into a single stack.
 * @param {Array<object>} list
 * @returns {Array<{ key: string, role: string, alive: boolean, items: object[], totalParticles: number }>}
 */
export function groupEffectsByKey(list) {
  if (!Array.isArray(list) || !list.length) return [];
  const groups = [];
  const byKey = new Map();
  for (const fx of list) {
    if (!fx) continue;
    const k = fx.key || String(fx.id);
    let g = byKey.get(k);
    if (!g) {
      g = {
        key: k,
        role: fx.role || 'vfx',
        alive: Boolean(fx.alive),
        items: [],
        totalParticles: 0,
      };
      byKey.set(k, g);
      groups.push(g);
    }
    g.items.push(fx);
    g.totalParticles += Number(fx.particles) || 0;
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
    if (v === undefined || v === null) continue;
    node.setAttribute(k === 'className' ? 'class' : k, String(v));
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

function findRowByNodeKey(root, nodeKey) {
  if (!root || !nodeKey) return null;
  if (typeof root.querySelector === 'function') {
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(nodeKey)
      : String(nodeKey).replace(/"/g, '\\"');
    const hit = root.querySelector(`[data-node-key="${escaped}"]`);
    if (hit) return hit;
  }
  const queue = [root];
  while (queue.length) {
    const cur = queue.shift();
    if (!cur || typeof cur === 'string') continue;
    if (cur.dataset?.nodeKey === nodeKey || cur.attrs?.get?.('data-node-key') === nodeKey) return cur;
    const kids = cur.children;
    if (kids?.length) {
      for (let i = 0; i < kids.length; i++) queue.push(kids[i]);
    }
  }
  return null;
}

function sectionKeyForRole(role, alive = true) {
  if (!alive) return 'vfx-recent';
  if (role === 'projectile') return 'vfx-proj';
  if (role === 'hit') return 'vfx-hit';
  if (role === 'tile') return 'vfx-tile';
  return 'vfx-cast';
}

function nodeKeyForTarget(target) {
  if (!target) return null;
  if (target.kind === 'spine' && target.unitKey != null && Number.isInteger(target.slotIndex)) {
    return `spine:${target.unitKey}:${target.slotIndex}`;
  }
  if (target.kind === 'vfx' && target.effectId != null) {
    return Number.isInteger(target.nodeIndex) ? `vfx:${target.effectId}:${target.nodeIndex}` : `vfx:${target.effectId}`;
  }
  return null;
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
  onRenderStateChange,
  isHudHidden,
  isLiveCombat,
  isPaused,
  onTogglePause,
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
    hoverSpotlight: true,
    isolatedSaved: null,
    spineViewMode: 'tree',     // 'tree' | 'draw'
    hideEmptySlots: true,
    openSections: new Set(['spine', 'vfx-cast', 'vfx-proj', 'vfx-hit', 'vfx-tile', 'vfx-board-active']),
    collapsedBones: new Set(),
    collapsedFx: new Set(),
    expandedFxGroups: new Set(),
    selectedGroupInstance: new Map(), // groupId -> effectId | 'all'
    collapsedNodes: new Map(), // effectId -> Set<nodeIndex>
    pickerActive: false,
    pickerFilterKind: 'all',   // 'all' | 'vfx' | 'spine'
    pickerSelectedUnitOnly: false,
    pickStack: [],
    pickIndex: 0,
    pickCycled: false,
    pickMenuOpen: false,
    pickMenuItems: [],
    pickMenuPos: { x: 0, y: 0 },
    rightDownPos: null,
    labelHoverItem: null,
    cursorX: 0,
    cursorY: 0,
    traceMode: 'all',          // 'all' | 'sim' | 'audio' | 'dropped' | 'unit'
    traceSearch: '',
    traceAutoScroll: true,
    traceEntries: [],
    refreshTimer: 0,
    traceFlushRaf: 0,
    lastTraceCountAt: 0,
    lastTraceRenderAt: 0,
    hoverClearTimer: 0,
    suppressHoverUntil: 0,
    pointerDownInCard: false,
    selectFocused: false,
    lastUnitsSig: '',
    lastChipsSig: '',
    lastHierarchySig: '',
    unitSideFilter: 'all',     // 'all' | 'ally' | 'enemy'
    flashTimer: 0,
    destroyed: false,
  };

  // ---- Root DOM Skeleton ------------------------------------------------------------------
  const rootEl = el('div', { className: 'sbi-root' });

  const overlayEl = el('div', { className: 'sbi-overlay', hidden: true });
  const svgOverlay = svgEl('svg', { className: 'sbi-svg', 'aria-hidden': 'true' });
  const crumbEl = el('div', { className: 'sbi-crumb', hidden: true });
  const crumbDot = el('span', { className: 'sbi-crumb__dot' });
  const crumbText = el('span', { className: 'sbi-crumb__text' });
  const crumbWarn = el('span', { className: 'sbi-crumb__warn', hidden: true }, 'FALLBACK');
  crumbEl.append(crumbDot, crumbText, crumbWarn);

  // Floating Pick Filter Bar + Layer Menu
  const pickFilterBtns = new Map();
  const pickBarEl = el('div', { className: 'sbi-pick-bar', hidden: true });
  for (const [fk, flabel] of [['all', 'All'], ['vfx', 'VFX'], ['spine', 'Spine']]) {
    const b = el('button', {
      type: 'button',
      'aria-pressed': String(fk === state.pickerFilterKind),
      onClick: (e) => {
        e.stopPropagation();
        state.pickerFilterKind = fk;
        for (const [k, btn] of pickFilterBtns) btn.setAttribute('aria-pressed', String(k === fk));
        rePickAtCursor();
      },
    }, flabel);
    pickFilterBtns.set(fk, b);
    pickBarEl.append(b);
  }
  const pickScopeChk = el('input', {
    type: 'checkbox',
    checked: state.pickerSelectedUnitOnly,
    onChange: (e) => {
      e.stopPropagation();
      state.pickerSelectedUnitOnly = Boolean(e.currentTarget.checked);
      rePickAtCursor();
    },
  });
  const pickPauseBtn = typeof onTogglePause === 'function'
    ? el('button', {
        type: 'button',
        className: 'sbi-pick-pause',
        title: 'Pause / Resume battle simulation',
        onClick: (e) => {
          e.stopPropagation();
          onTogglePause();
          renderOverlay();
        },
      }, 'Pause')
    : null;
  pickBarEl.append(
    el('label', null, pickScopeChk, 'Selected Unit'),
    pickPauseBtn,
    el('span', { className: 'sbi-pick-hint' }, 'Click: Select · Right/Ctrl+Click: Layers · Ctrl+Wheel/Tab: Cycle · Wheel: Zoom · M: Mute · Esc: Done'),
  );

  const pickMenuEl = el('div', { className: 'sbi-pick-menu', hidden: true });

  overlayEl.append(svgOverlay, crumbEl, pickBarEl, pickMenuEl);

  const cardEl = el('section', {
    className: 'sbi-card brackets',
    hidden: true,
    'aria-label': 'Sandbox Inspector',
  });

  // Header / Drag Grip
  const gripEl = el('header', { className: 'sbi-head sb-grip', title: 'Drag to move · Double-click to reset' });
  const chipLabel = el('span', { className: 'sbi-chip-label', hidden: true });
  const headMeta = el('span', { className: 'sbi-head__meta' });
  const pickBtn = el('button', { type: 'button', className: 'sbi-pick-cta', 'aria-pressed': 'false', title: 'Pick Element on Canvas (I)' }, 'Pick Element · I');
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

  // Primary Action Row + Shared Scene Controls Strip inside `sceneEl`
  const sceneCamResetBtn = el('button', { type: 'button', title: 'Reset camera to default (R)' }, 'Reset Cam');
  const sceneBackdropBtn = el('button', { type: 'button', title: 'Cycle backdrop: Default / Checkerboard / Dark' }, 'Bg: Default');
  const sceneHoverSoloBtn = el('button', { type: 'button', 'aria-pressed': 'true', title: 'Spotlight hovered item on canvas while scrubbing rows' }, 'Hover Solo');
  const sceneWireBtn = el('button', { type: 'button', className: 'sbi-wire-cta', 'aria-pressed': 'false', title: 'Show fitted Spine polygons & VFX wireframes/pivots' }, 'Wireframe');
  const isolateBtn = el('button', { type: 'button', className: 'sbi-isolate-cta', 'aria-pressed': 'false', title: 'Isolate selected unit/node over checkerboard (Dim Others + Checker)' }, 'Isolate');
  const sceneMountsBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Show VFX spawn & hit anchors (Foot, Hit, Muzzle, Head)' }, 'FX Anchors');
  const sceneCoordsBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Toggle tile coordinates (r,c)' }, 'Coords');
  const sceneSpineBtn = el('button', { type: 'button', title: 'Switch Spine renderer GPU / CPU' }, 'Spine: GPU');
  const sceneClipBtn = el('button', { type: 'button', 'aria-pressed': 'true', title: 'Toggle Spine slot clipping for selected unit', hidden: true }, 'Clip');
  const primaryBarEl = el('div', { className: 'sbi-primary-bar' }, pickBtn, sceneWireBtn, isolateBtn);
  const sceneToolsEl = el(
    'div',
    { className: 'sbi-scene-tools' },
    sceneBackdropBtn,
    sceneHoverSoloBtn,
    sceneClipBtn,
  );
  const sceneEl = el('div', { className: 'sbi-scene' }, primaryBarEl, sceneToolsEl);

  // Body Container
  const bodyEl = el('div', { className: 'sbi-body' });

  // Pane A: Hierarchy
  const hierPane = el('div', { className: 'sbi-pane' });
  const modeUnitBtn = el('button', { type: 'button', 'aria-pressed': 'true' }, 'Selected Unit');
  const modeBoardBtn = el('button', { type: 'button', 'aria-pressed': 'false' }, 'Board FX');
  const unitSelect = el('select', { className: 'sbi-unit-select', 'aria-label': 'Inspect unit' });
  const unitCardBtn = el('button', {
    type: 'button',
    className: 'sbi-card-btn',
    title: 'Open unit info / setup card on the board',
    onClick: () => {
      if (state.selectedUnitKey) onSelectUnit?.(state.selectedUnitKey);
    },
  }, 'Card');
  const sideFilterBtns = new Map();
  const sideFilterEl = el('div', { className: 'sbi-seg sbi-side-seg', role: 'group', 'aria-label': 'Filter units by side' });
  for (const [fk, fl] of [['all', 'All'], ['ally', 'Ally'], ['enemy', 'Enemy']]) {
    const b = el('button', {
      type: 'button',
      'aria-pressed': String(fk === state.unitSideFilter),
      onClick: () => {
        state.unitSideFilter = fk;
        for (const [k, btn] of sideFilterBtns) btn.setAttribute('aria-pressed', String(k === fk));
        refresh({ force: true });
      },
    }, fl);
    sideFilterBtns.set(fk, b);
    sideFilterEl.append(b);
  }
  const hToolEl = el(
    'div',
    { className: 'sbi-htool' },
    el('div', { className: 'sbi-hrow sbi-hrow--modes' }, el('div', { className: 'sbi-seg' }, modeUnitBtn, modeBoardBtn), sideFilterEl, unitCardBtn),
    el('div', { className: 'sbi-hrow sbi-hrow--pick' }, unitSelect),
  );
  const hierScrollEl = el('div', { className: 'sbi-scroll' });

  // Selected-Node Telemetry Bar (node-scoped actions only)
  const telTexImg = el('img', { className: 'sbi-tex', hidden: true, alt: '_MainTex' });
  const telTitle = el('div', { className: 'sbi-tel__title' }, 'No node selected');
  const telStats = el('div', { className: 'sbi-tel__stats' });
  const telFallback = el('span', { className: 'sbi-badge is-warn', hidden: true }, 'FALLBACK SHADER');
  const telZoomBtn = el('button', { type: 'button', title: 'Focus camera on selected node or unit' }, 'Focus');
  const telDimBtn = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Lock spotlight on selected node/unit' }, 'Dim');
  const telDeselectBtn = el('button', { type: 'button', className: 'sbi-deselect-btn', title: 'Clear node selection and spotlight (Esc)' }, 'Deselect');
  const telFxViewerLink = el(
    'a',
    { className: 'sbi-link-btn', target: '_blank', rel: 'noopener', 'aria-disabled': 'true', href: '#', title: 'Open in FX Viewer' },
    'FX ↗',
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
    el('div', { className: 'sbi-tel__actions' }, telZoomBtn, telDimBtn, telDeselectBtn, telFxViewerLink),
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

  // Track pointer-down and select focus inside card so background polls never interrupt active clicks
  const onCardPointerDown = () => { state.pointerDownInCard = true; };
  const onWindowPointerUp = () => { state.pointerDownInCard = false; };
  const onHierPointerMove = () => { state.suppressHoverUntil = 0; };
  const onCardLeave = () => {
    cancelHoverClear();
    if (!state.pickerActive && !state.labelHoverItem && state.hoveredNode) clearHoverPreview();
  };
  const onHierScroll = () => {
    cancelHoverClear();
    if (!state.pickerActive && !state.labelHoverItem && state.hoveredNode) clearHoverPreview();
  };
  const onPickMenuLeave = () => {
    cancelHoverClear();
    if (state.pickMenuOpen && state.hoveredNode) {
      state.hoveredNode = null;
      applySpotlight();
    }
  };
  cardEl.addEventListener('pointerdown', onCardPointerDown, true);
  cardEl.addEventListener('mouseleave', onCardLeave);
  hierScrollEl.addEventListener('pointermove', onHierPointerMove);
  hierScrollEl.addEventListener('mouseleave', onCardLeave);
  hierScrollEl.addEventListener('scroll', onHierScroll, { passive: true });
  pickMenuEl.addEventListener('mouseleave', onPickMenuLeave);
  window.addEventListener('pointerup', onWindowPointerUp, true);
  window.addEventListener('pointercancel', onWindowPointerUp, true);
  unitSelect.addEventListener('focus', () => { state.selectFocused = true; });
  unitSelect.addEventListener('blur', () => { state.selectFocused = false; });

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
    // During active canvas sweep (before opening the layer menu), let the crisp SVG reticle highlight
    // hovered VFX/Spine items cleanly without flashing/dimming the rest of the effect unless Dim is on.
    const hoverSpot = state.pickerActive && !state.pickMenuOpen && !state.dimNonSelected
      ? false
      : state.hoverSpotlight;
    api.setSpotlight({
      dimNonSelected: state.dimNonSelected,
      hoverSpotlight: hoverSpot,
      dimAlpha: 0.22,
      selected: selected || null,
      hovered: state.hoveredNode || null,
      scopeUnitKey: state.hierarchyMode === 'unit' ? state.selectedUnitKey : null,
    });
  }

  function redrawSafe() {
    inspect()?.redraw?.();
  }

  function deselectNode() {
    const hadAnything = Boolean(state.selectedNode || state.dimNonSelected || state.hoveredNode || state.isolatedSaved);
    state.selectedNode = null;
    state.hoveredNode = null;
    state.dimNonSelected = false;
    if (state.isolatedSaved) {
      const saved = state.isolatedSaved;
      state.isolatedSaved = null;
      inspect()?.setBackdrop?.(saved.prevBackdrop || 'default');
    }
    telDeselectBtn.disabled = true;
    telDimBtn.setAttribute('aria-pressed', 'false');
    isolateBtn.setAttribute('aria-pressed', 'false');
    if (hadAnything) applySpotlight();
    clearHoverPreview();
    refresh({ force: true });
  }

  function onGlobalKeyDown(e) {
    if (state.destroyed || !state.open || state.pickerActive) return;
    if (e.key === 'Escape') {
      if (state.pickMenuOpen) {
        closePickMenu();
        return;
      }
      if (state.selectedNode || state.dimNonSelected) {
        if (document.body.classList?.contains?.('sb-hud-hidden')) return;
        deselectNode();
      }
    }
  }
  window.addEventListener('keydown', onGlobalKeyDown);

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
          'fill-opacity': '0.14',
          stroke: color,
          'stroke-width': '2',
          'stroke-opacity': '0.96',
        }),
      );
    } else if (Array.isArray(item.linePts) && item.linePts.length >= 4) {
      const pts = [];
      for (let i = 0; i < item.linePts.length; i += 2) {
        pts.push(`${item.linePts[i].toFixed(1)},${item.linePts[i + 1].toFixed(1)}`);
      }
      svgOverlay.append(
        svgEl('polyline', {
          points: pts.join(' '),
          fill: 'none',
          stroke: color,
          'stroke-width': '2.2',
          'stroke-opacity': '0.96',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );
    } else if (Array.isArray(item.points) && item.points.length > 0) {
      for (const pt of item.points) {
        if (!Number.isFinite(pt?.x) || !Number.isFinite(pt?.y)) continue;
        const rad = Math.max(3, Math.min(12, pt.r || 4));
        svgOverlay.append(
          svgEl('circle', {
            cx: pt.x.toFixed(1),
            cy: pt.y.toFixed(1),
            r: rad.toFixed(1),
            fill: color,
            'fill-opacity': '0.2',
            stroke: color,
            'stroke-width': '1.6',
            'stroke-opacity': '0.96',
          }),
        );
      }
    } else {
      // Fall back to a compact local reticle around pivot/small rect (never a giant full-screen AABB)
      const r = item.rect;
      const smallRect = r && r.width > 0 && r.height > 0 && r.width <= 120 && r.height <= 120;
      const box = smallRect
        ? r
        : (item.pivot && Number.isFinite(item.pivot.x) && Number.isFinite(item.pivot.y))
          ? { left: item.pivot.x - 18, top: item.pivot.y - 18, right: item.pivot.x + 18, bottom: item.pivot.y + 18, width: 36, height: 36 }
          : null;
      if (box) {
        const x1 = box.left;
        const y1 = box.top;
        const x2 = box.right ?? box.left + box.width;
        const y2 = box.bottom ?? box.top + box.height;
        const arm = Math.min(12, Math.max(5, Math.min(box.width, box.height) * 0.25));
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
    const showOverlay = !hudHidden && (state.pickerActive || state.pickMenuOpen || svgOverlay.childElementCount > 0);
    overlayEl.hidden = !showOverlay;
    pickBarEl.hidden = hudHidden || !state.pickerActive;
    pickMenuEl.hidden = hudHidden || !state.pickMenuOpen;
    if (pickPauseBtn) {
      const pNow = Boolean(isPaused?.());
      pickPauseBtn.textContent = pNow ? 'Resume' : 'Pause';
      pickPauseBtn.setAttribute('aria-pressed', String(pNow));
    }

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
    if (!activeItem || state.pickMenuOpen) {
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

  function showHierarchyReticle(target, fallbackPivot = null, fallbackKind = 'vfx', fallbackRole = 'cast') {
    const api = inspect();
    const hit = api?.nodeScreenTarget?.(target);
    if (hit?.rect) {
      overlayEl.hidden = Boolean(isHudHidden?.());
      drawReticleForItem(hit);
      return;
    }
    showPivotReticle(fallbackPivot, fallbackKind, fallbackRole);
  }

  function cancelHoverClear() {
    if (state.hoverClearTimer) {
      clearTimeout(state.hoverClearTimer);
      state.hoverClearTimer = 0;
    }
  }

  function canAcceptRowHover(e) {
    if (e && (e.isTrusted === false || e.clientX == null)) return true;
    return Date.now() >= state.suppressHoverUntil;
  }

  function scheduleClearHoverPreview(e) {
    if (e?.relatedTarget?.closest?.('[data-node-key], [data-fx-group], .sbi-pick-row')) return;
    cancelHoverClear();
    state.hoverClearTimer = setTimeout(() => {
      state.hoverClearTimer = 0;
      if (!state.labelHoverItem) clearHoverPreview();
    }, 28);
  }

  function clearHoverPreview() {
    cancelHoverClear();
    state.hoveredNode = null;
    if (!state.pickerActive && !state.labelHoverItem) {
      svgOverlay.replaceChildren();
      overlayEl.hidden = !state.pickMenuOpen;
    }
    applySpotlight();
  }

  // ---- Picker Input & Layer Menu Handlers --------------------------------------------------

  function targetFromPickItem(item) {
    if (!item) return null;
    if (item.kind === 'spine') {
      return { kind: 'spine', unitKey: item.unitKey, slotIndex: item.slotIndex };
    }
    return { kind: 'vfx', effectId: item.effectId, nodeIndex: item.nodeIndex };
  }

  function syncPickerHover() {
    const item = state.pickStack[state.pickIndex] || null;
    state.hoveredNode = targetFromPickItem(item);
    applySpotlight();
    renderOverlay();
  }

  function closePickMenu() {
    state.pickMenuOpen = false;
    state.pickMenuItems = [];
    pickMenuEl.hidden = true;
    pickMenuEl.replaceChildren();
    if (!state.pickerActive && !state.labelHoverItem) {
      state.hoveredNode = null;
      svgOverlay.replaceChildren();
      applySpotlight();
    }
    renderOverlay();
  }

  function mutePickItem(item) {
    const api = inspect();
    if (!api || !item) return;
    if (item.kind === 'spine') {
      api.setSlotMute?.(item.unitKey, item.slotIndex, true);
    } else if (item.nodeIndex != null) {
      api.setNodeMute?.(item.effectId, item.nodeIndex, true);
    } else {
      api.setEffectMute?.(item.effectId, true);
    }
    redrawSafe();
    refresh({ force: true });
  }

  function openPickMenu(items, clientX, clientY) {
    const shown = items.slice(0, 12);
    state.pickMenuOpen = true;
    state.pickMenuItems = shown;
    state.pickMenuPos = { x: clientX, y: clientY };
    pickMenuEl.replaceChildren();

    const closeMenuBtn = el('button', {
      type: 'button',
      className: 'sbi-inline-btn',
      onClick: (e) => {
        e.stopPropagation();
        closePickMenu();
      },
    }, '×');
    pickMenuEl.append(
      el('div', { className: 'sbi-pick-menu__head' }, el('span', null, `Pick Layer (${items.length} under cursor)`), closeMenuBtn),
    );

    const buildRow = (item, numIdx) => {
      const target = targetFromPickItem(item);
      const isSpine = item.kind === 'spine';
      const titleText = isSpine
        ? `${item.slotName} (${item.unitName || item.unitKey})`
        : `${item.nodeName || item.effectKey} — ${item.effectKey || 'fx'}`;
      const badgeText = isSpine ? 'Spine' : friendlyPartLabel(item.part || 'go');
      const numLabel = numIdx < 9 ? String(numIdx + 1) : '·';

      const muteBtn = el('button', {
        type: 'button',
        className: 'sbi-pick-mute',
        title: 'Mute this layer (M)',
        onClick: (e) => {
          e.stopPropagation();
          mutePickItem(item);
          const next = state.pickMenuItems.filter((x) => x.id !== item.id);
          if (!next.length) closePickMenu();
          else openPickMenu(next, state.pickMenuPos.x, state.pickMenuPos.y);
        },
      }, 'M');

      return el('div', {
        className: 'sbi-pick-row',
        role: 'button',
        tabIndex: 0,
        onMouseenter: () => {
          state.hoveredNode = target;
          applySpotlight();
          drawReticleForItem(item);
        },
        onClick: (e) => {
          e.stopPropagation();
          closePickMenu();
          togglePicker(false);
          commitPickedItem(item);
        },
      },
      el('span', { className: 'sbi-pick-num' }, numLabel),
      el('span', { className: `sbi-role ${roleClass(item)}` }, badgeText),
      el('span', { className: 'sbi-pick-row__name', title: titleText }, titleText),
      muteBtn);
    };

    const spineHits = shown.filter((x) => x.kind === 'spine');
    const vfxHits = shown.filter((x) => x.kind !== 'spine');
    let idxCounter = 0;
    if (spineHits.length) {
      pickMenuEl.append(el('div', { className: 'sbi-pick-menu__sec' }, 'Spine Slots'));
      for (const s of spineHits) pickMenuEl.append(buildRow(s, idxCounter++));
    }
    if (vfxHits.length) {
      pickMenuEl.append(el('div', { className: 'sbi-pick-menu__sec' }, 'VFX Nodes'));
      for (const v of vfxHits) pickMenuEl.append(buildRow(v, idxCounter++));
    }

    pickMenuEl.hidden = false;
    const w = pickMenuEl.offsetWidth || 300;
    const h = pickMenuEl.offsetHeight || 220;
    pickMenuEl.style.left = `${Math.round(clamp(clientX + 10, 8, Math.max(8, window.innerWidth - w - 8)))}px`;
    pickMenuEl.style.top = `${Math.round(clamp(clientY + 10, 8, Math.max(8, window.innerHeight - h - 8)))}px`;
    renderOverlay();
  }

  function currentPickOpts() {
    return {
      unitKey: state.pickerSelectedUnitOnly ? state.selectedUnitKey : null,
      kindFilter: state.pickerFilterKind,
    };
  }

  function rePickAtCursor() {
    const api = inspect();
    if (!api?.pickAt || !state.pickerActive) return;
    const stack = api.pickAt(state.cursorX, state.cursorY, currentPickOpts()) || [];
    state.pickStack = stack;
    state.pickIndex = stack.length ? clamp(state.pickIndex, 0, stack.length - 1) : 0;
    state.pickCycled = false;
    syncPickerHover();
  }

  function onPickerMove(e) {
    if (!state.pickerActive || state.destroyed || state.pickMenuOpen) return;
    cancelHoverClear();
    state.cursorX = e.clientX;
    state.cursorY = e.clientY;
    const api = inspect();
    if (!api?.pickAt) return;
    if (e.target && e.target.closest?.('.sbi-pick-bar, .sbi-pick-menu, .sbi-card, .sb, #sb-ui, .sbp-back')) {
      state.pickStack = [];
      state.pickIndex = 0;
      syncPickerHover();
      return;
    }
    const stack = api.pickAt(e.clientX, e.clientY, currentPickOpts()) || [];
    state.pickStack = stack;
    state.pickIndex = stack.length ? clamp(state.pickIndex, 0, stack.length - 1) : 0;
    state.pickCycled = false;
    syncPickerHover();
  }

  function onPickerWheel(e) {
    if (!state.pickerActive || state.destroyed || state.pickMenuOpen) return;
    if (e.target && e.target.closest?.('.sbi-pick-bar, .sbi-pick-menu, .sbi-card, .sb, #sb-ui, .sbp-back')) return;
    if (e.ctrlKey || e.metaKey) {
      if (!state.pickStack.length) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY > 0 ? 1 : -1;
      state.pickIndex = cycleStackIndex(state.pickIndex, delta, state.pickStack.length);
      state.pickCycled = true;
      syncPickerHover();
      return;
    }
    // Let plain wheel pass through to sandbox camera zoom, then refresh hover stack at cursor
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (state.pickerActive && !state.destroyed && !state.pickMenuOpen) rePickAtCursor();
      });
    }
  }

  function onPickerKeyDown(e) {
    if (!state.pickerActive || state.destroyed) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (state.pickMenuOpen) closePickMenu();
      else togglePicker(false);
      return;
    }
    if (state.pickMenuOpen && /^[1-9]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      const chosen = state.pickMenuItems[idx] || null;
      if (chosen) {
        e.preventDefault();
        e.stopPropagation();
        closePickMenu();
        togglePicker(false);
        commitPickedItem(chosen);
      }
      return;
    }
    if (e.key === 'Tab' && state.pickStack.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.shiftKey ? -1 : 1;
      state.pickIndex = cycleStackIndex(state.pickIndex, delta, state.pickStack.length);
      state.pickCycled = true;
      syncPickerHover();
      return;
    }
    if ((e.key === 'm' || e.key === 'M') && state.pickStack.length > 0 && !state.pickMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      const targetItem = state.pickStack[state.pickIndex] || state.pickStack[0];
      mutePickItem(targetItem);
      rePickAtCursor();
    }
  }

  function expandHierarchyForPick(item) {
    if (!item) return;
    if (item.kind === 'spine') {
      state.openSections.add('spine');
      const spineInfo = inspect()?.spineInfo?.(state.selectedUnitKey);
      const slot = spineInfo?.slots?.find((s) => s.index === item.slotIndex);
      if (slot && !slot.hasAttachment && !slot.attachment) {
        state.hideEmptySlots = false;
      }
      if (slot?.boneName && spineInfo?.bones) {
        const byName = new Map(spineInfo.bones.map((b) => [b.name, b]));
        for (let cur = slot.boneName, guard = 0; cur && guard < 64; guard++) {
          state.collapsedBones.delete(cur);
          state.collapsedBones.delete(`bone:${cur}`);
          cur = byName.get(cur)?.parent || null;
        }
      }
      return;
    }
    const sectionKey = state.hierarchyMode === 'board' ? 'vfx-board-active' : sectionKeyForRole(item.role, true);
    state.openSections.add(sectionKey);
    const effects = inspect()?.listEffects?.({ includeRecent: true }) || [];
    const fx = effects.find((f) => f.id === item.effectId);
    if (fx?.key) {
      const sameKey = effects.filter((f) => Boolean(f.alive) && f.key === fx.key);
      if (sameKey.length >= 2) {
        const groupId = `${sectionKey}:${fx.key}`;
        state.expandedFxGroups.add(groupId);
        state.selectedGroupInstance.set(groupId, fx.id);
      }
    }
    state.collapsedFx.delete(item.effectId);
    if (item.nodeIndex != null && fx?.nodes) {
      const collapsedSet = state.collapsedNodes.get(item.effectId);
      if (collapsedSet) {
        const byIdx = new Map(fx.nodes.map((n) => [n.index, n]));
        for (let cur = byIdx.get(item.nodeIndex)?.parent, guard = 0; cur != null && guard < 64; guard++) {
          collapsedSet.delete(cur);
          cur = byIdx.get(cur)?.parent ?? null;
        }
      }
    }
  }

  function focusSelectedRow() {
    const key = nodeKeyForTarget(state.selectedNode);
    if (!key) return;
    const row = findRowByNodeKey(hierScrollEl, key);
    if (!row) return;
    row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    row.classList?.add?.('is-flash');
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => {
      state.flashTimer = 0;
      row.classList?.remove?.('is-flash');
    }, 900);
  }

  function commitPickedItem(item) {
    if (!item) return;
    if (item.kind === 'spine') {
      state.selectedUnitKey = item.unitKey || state.selectedUnitKey;
      state.selectedNode = { kind: 'spine', unitKey: item.unitKey, slotIndex: item.slotIndex };
      state.hierarchyMode = 'unit';
    } else {
      state.selectedNode = { kind: 'vfx', effectId: item.effectId, nodeIndex: item.nodeIndex };
      if (item.unitKey) {
        state.selectedUnitKey = item.unitKey;
        state.hierarchyMode = 'unit';
      } else if (item.unitId != null) {
        const units = inspect()?.listUnits?.() || [];
        const owner = units.find((u) => String(u.id) === String(item.unitId) || String(u.uid) === String(item.unitId));
        if (owner) {
          state.selectedUnitKey = owner.key;
          state.hierarchyMode = 'unit';
        } else {
          state.hierarchyMode = 'board';
        }
      } else {
        state.hierarchyMode = 'board';
      }
    }
    state.tab = 'hierarchy';
    expandHierarchyForPick(item);
    open();
    applySpotlight();
    refresh({ force: true });
    focusSelectedRow();
  }

  function onPickerPointerDown(e) {
    if (!state.pickerActive || state.destroyed) return;
    if (e.target && e.target.closest?.('.sbi-pick-bar, .sbi-pick-menu, .sbi-card, .sb, #sb-ui, .sbp-back')) return;
    if (e.button === 2) {
      state.rightDownPos = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onPickerClick(e) {
    if (!state.pickerActive || state.destroyed || e.button !== 0) return;
    if (e.target && e.target.closest?.('.sbi-pick-bar, .sbi-pick-menu, .sbi-card, .sb, #sb-ui, .sbp-back')) return;
    e.preventDefault();
    e.stopPropagation();
    if (state.pickMenuOpen) {
      closePickMenu();
      return;
    }
    const api = inspect();
    const stack = state.pickStack.length ? state.pickStack : api?.pickAt?.(e.clientX, e.clientY, currentPickOpts()) || [];
    if (!stack.length) {
      togglePicker(false);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      openPickMenu(stack, e.clientX, e.clientY);
      return;
    }
    const chosen = stack[state.pickIndex] || stack[0] || null;
    togglePicker(false);
    if (chosen) commitPickedItem(chosen);
  }

  function onPickerContextMenu(e) {
    if (!state.pickerActive || state.destroyed) return;
    if (e.target && e.target.closest?.('.sbi-pick-bar, .sbi-pick-menu, .sbi-card, .sb, #sb-ui, .sbp-back')) return;
    const dragged = state.rightDownPos && Math.hypot(e.clientX - state.rightDownPos.x, e.clientY - state.rightDownPos.y) >= 5;
    state.rightDownPos = null;
    if (dragged) return;
    e.preventDefault();
    e.stopPropagation();
    const api = inspect();
    const stack = api?.pickAt?.(e.clientX, e.clientY, currentPickOpts()) || state.pickStack;
    if (!stack.length) return;
    state.pickStack = stack;
    state.pickIndex = clamp(state.pickIndex, 0, stack.length - 1);
    openPickMenu(stack, e.clientX, e.clientY);
  }

  function bindPickerListeners(on) {
    const fn = on ? 'addEventListener' : 'removeEventListener';
    window[fn]('pointermove', onPickerMove, true);
    window[fn]('wheel', onPickerWheel, { passive: false, capture: true });
    window[fn]('keydown', onPickerKeyDown, true);
    window[fn]('pointerdown', onPickerPointerDown, true);
    window[fn]('click', onPickerClick, true);
    window[fn]('contextmenu', onPickerContextMenu, true);
  }

  // ---- Interactive Wireframe Name Tag Hover & Click (outside Pick mode) -------------------

  function clearLabelHover() {
    if (!state.labelHoverItem) return;
    state.labelHoverItem = null;
    document.body.classList?.remove?.('sbi-label-hover');
    if (!state.pickerActive) {
      state.hoveredNode = null;
      svgOverlay.replaceChildren();
      overlayEl.hidden = !state.pickMenuOpen;
      applySpotlight();
    }
  }

  function onLabelPointerMove(e) {
    if (!state.open || state.pickerActive || state.pickMenuOpen || state.destroyed) return;
    if (e.target && e.target.closest?.('.sbi-card, .sbi-pick-bar, .sbi-pick-menu, .sb, #sb-ui, .sbp-back')) {
      clearLabelHover();
      return;
    }
    const api = inspect();
    if (!api?.getOverlays?.()?.wireframe || !api?.labelAt) {
      clearLabelHover();
      return;
    }
    const hit = api.labelAt(e.clientX, e.clientY);
    if (!hit) {
      clearLabelHover();
      return;
    }
    cancelHoverClear();
    state.cursorX = e.clientX;
    state.cursorY = e.clientY;
    const targetKeyOf = (it) => (it ? (it.id || nodeKeyForTarget(targetFromPickItem(it)) || '') : '');
    const prevKey = targetKeyOf(state.labelHoverItem);
    const nextKey = targetKeyOf(hit);
    state.labelHoverItem = hit;
    state.hoveredNode = targetFromPickItem(hit);
    document.body.classList?.add?.('sbi-label-hover');
    overlayEl.hidden = Boolean(isHudHidden?.());
    drawReticleForItem(hit);
    if (prevKey !== nextKey) applySpotlight();
  }

  function onLabelPointerDown(e) {
    if (!state.open || state.pickerActive || state.destroyed || e.button !== 0) return;
    if (e.target && e.target.closest?.('.sbi-card, .sbi-pick-bar, .sbi-pick-menu, .sb, #sb-ui, .sbp-back')) return;
    if (state.pickMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const api = inspect();
    if (!api?.getOverlays?.()?.wireframe || !api?.labelAt) return;
    const hit = api.labelAt(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onLabelClick(e) {
    if (!state.open || state.pickerActive || state.destroyed || e.button !== 0) return;
    if (e.target && e.target.closest?.('.sbi-card, .sbi-pick-bar, .sbi-pick-menu, .sb, #sb-ui, .sbp-back')) return;
    if (state.pickMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closePickMenu();
      return;
    }
    const api = inspect();
    if (!api?.getOverlays?.()?.wireframe || !api?.labelAt) return;
    const hit = api.labelAt(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    clearLabelHover();
    if (e.ctrlKey || e.metaKey) {
      const stack = api.pickAt?.(e.clientX, e.clientY) || [hit];
      openPickMenu(stack.length ? stack : [hit], e.clientX, e.clientY);
      return;
    }
    commitPickedItem(hit);
  }

  function bindLabelListeners(on) {
    const fn = on ? 'addEventListener' : 'removeEventListener';
    window[fn]('pointermove', onLabelPointerMove, true);
    window[fn]('pointerdown', onLabelPointerDown, true);
    window[fn]('click', onLabelClick, true);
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
    sceneHoverSoloBtn.setAttribute('aria-pressed', String(state.hoverSpotlight));
    sceneWireBtn.setAttribute('aria-pressed', String(Boolean(overlays.wireframe)));
    isolateBtn.setAttribute('aria-pressed', String(Boolean(state.isolatedSaved)));
    sceneMountsBtn.setAttribute('aria-pressed', String(Boolean(overlays.mounts)));
    sceneCoordsBtn.setAttribute('aria-pressed', String(Boolean(overlays.tileCoords)));
    sceneSpineBtn.textContent = `Spine: ${String(spineMode).toUpperCase()}`;
    sceneSpineBtn.setAttribute('aria-pressed', String(spineMode === 'cpu'));

    const camMod = Boolean(api?.camera?.isModified?.());
    sceneCamResetBtn.disabled = false;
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

  function renderTelemetry(units, effects, spineInfo, displayNames) {
    const api = inspect();
    const rs = getRenderState?.() || {};
    const selUnit = findUnitRecord(units);

    telDimBtn.setAttribute('aria-pressed', String(state.dimNonSelected));
    telDeselectBtn.disabled = !state.selectedNode && !state.dimNonSelected;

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
          stats.push(`Type: ${friendlyPartLabel(node.part) || 'Node'}`);
          stats.push(`Order: ${node.order ?? '—'}`);
          stats.push(`Queue: ${node.queue ?? '—'}`);
          stats.push(`Blend: ${node.blend || node.shaderFamily || '—'}`);
          stats.push(`Pts: ${node.particles ?? 0}`);
          if (node.mainTexUrl) texUrl = node.mainTexUrl;
          fallback = Boolean(node.fallbackShader);
        } else {
          title = `${fx.key} (${friendlyRoleLabel(fx.role)})`;
          stats.push(`State: ${fx.state || '—'}`);
          stats.push(`Nodes: ${fx.nodes?.length ?? 0}`);
          stats.push(`Pts: ${fx.particles ?? 0}`);
        }
      }
    } else if (state.selectedNode?.kind === 'spine') {
      const sUnit = units.find((u) => u.key === state.selectedNode.unitKey) || selUnit;
      const uLabel = displayNames.get(sUnit?.key) || sUnit?.name || state.selectedNode.unitKey;
      const info = sUnit?.key === spineInfo?.unitKey ? spineInfo : api?.spineInfo?.(state.selectedNode.unitKey);
      const slot = info?.slots?.find((s) => s.index === state.selectedNode.slotIndex) || null;
      if (slot) {
        title = `${uLabel} / ${slot.name}`;
        stats.push(`Draw: #${slot.drawIndex ?? slot.index}`);
        stats.push(`Bone: ${slot.boneName || '—'}`);
        stats.push(`Blend: ${slot.blendMode ?? 'normal'}`);
        stats.push(`Attach: ${slot.attachment || 'none'}`);
      }
    } else if (selUnit) {
      const uLabel = displayNames.get(selUnit.key) || selUnit.name || selUnit.key;
      title = `${uLabel} (${selUnit.side || 'unit'})`;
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

  // ---- Persistent Collapsible Group Builder ------------------------------------------------

  function makeGroupDetails(sectionKey, title, metaText, contentBuilder, options = {}) {
    const { defaultOpen = false, lazy = false, controls = null, metaKey = null } = options;
    const isOpen = state.openSections.has(sectionKey) || (defaultOpen && !state.openSections.has(`!${sectionKey}`));
    const details = el('details', { className: 'sbi-group', open: isOpen, dataset: { section: sectionKey } });
    details.open = isOpen;

    const metaEl = el('span', { className: 'sbi-group__meta', dataset: metaKey ? { liveStat: metaKey } : undefined }, metaText);
    const summaryEl = el('summary', null, title, controls, metaEl);
    const body = el('div', { className: 'sbi-group__body' });
    let built = false;

    if (!lazy || isOpen) {
      contentBuilder(body);
      built = true;
    }

    details.addEventListener('toggle', () => {
      const nowOpen = details.open !== undefined ? Boolean(details.open) : details.getAttribute('open') != null;
      if (nowOpen) {
        state.openSections.add(sectionKey);
        state.openSections.delete(`!${sectionKey}`);
        if (!built) {
          contentBuilder(body);
          built = true;
        }
      } else {
        state.openSections.delete(sectionKey);
        state.openSections.add(`!${sectionKey}`);
      }
    });

    details.append(summaryEl, body);
    return details;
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
          refresh({ force: true });
        },
      },
      isExpanded ? '▾' : '▸',
    );

    const isEnded = isRecent || !fx.alive;
    const activeChk = el('input', {
      type: 'checkbox',
      className: 'sbi-chk',
      checked: !fx.muted,
      disabled: isEnded,
      title: isEnded ? 'Effect already ended' : 'Toggle effect active (mute)',
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        if (isEnded) return;
        const on = e.currentTarget.checked;
        state.suppressHoverUntil = Date.now() + 120;
        headRow.classList.toggle('is-muted', !on);
        api?.setEffectMute?.(fx.id, !on);
        redrawSafe();
        refresh({ force: true });
      },
    });

    const soloBtn = el(
      'button',
      {
        type: 'button',
        className: 'sbi-solo',
        disabled: isEnded,
        'aria-pressed': String(Boolean(fx.solo)),
        title: isEnded ? 'Effect already ended' : 'Solo effect',
        onClick: (e) => {
          e.stopPropagation();
          if (isEnded) return;
          state.suppressHoverUntil = Date.now() + 120;
          api?.setEffectSolo?.(fx.id, !fx.solo);
          redrawSafe();
          refresh({ force: true });
        },
      },
      'S',
    );

    const friendlyRole = friendlyRoleLabel(fx.role);
    const roleTag = el('span', { className: `sbi-role ${roleClass({ kind: 'vfx', role: fx.role })}`, title: fx.role || 'vfx' }, friendlyRole);
    const ptsTag = el('span', { className: 'sbi-pts', dataset: { liveStat: `fx-pts:${fx.id}` } }, `${fx.particles ?? 0}p`);
    const labelText = isRecent ? `${fx.key} (ended)` : fx.key;

    const headRow = el(
      'div',
      {
        className: `sbi-row${fx.muted || fx.hidden ? ' is-muted' : ''}${isEffectSelected ? ' is-selected' : ''}`,
        dataset: { nodeKey: `vfx:${fx.id}` },
        onMouseenter: (e) => {
          if (!canAcceptRowHover(e)) return;
          cancelHoverClear();
          state.hoveredNode = { kind: 'vfx', effectId: fx.id };
          applySpotlight();
          showHierarchyReticle({ kind: 'vfx', effectId: fx.id }, fx.screenPivot, 'vfx', fx.role);
        },
        onMouseleave: (e) => scheduleClearHoverPreview(e),
        onClick: () => {
          cancelHoverClear();
          state.suppressHoverUntil = Date.now() + 120;
          state.hoveredNode = null;
          state.selectedNode = isEffectSelected ? null : { kind: 'vfx', effectId: fx.id };
          if (!state.selectedNode && state.dimNonSelected) state.dimNonSelected = false;
          applySpotlight();
          refresh({ force: true });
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
                  refresh({ force: true });
                },
              },
              collapsedSet.has(node.index) ? '▸' : '▾',
            )
          : el('span', { className: 'sbi-exp' });

        const nodeChk = el('input', {
          type: 'checkbox',
          className: 'sbi-chk',
          checked: !node.muted,
          disabled: isEnded,
          title: isEnded ? 'Effect already ended' : 'Toggle GameObject active (mute)',
          onClick: (e) => e.stopPropagation(),
          onChange: (e) => {
            if (isEnded) return;
            const on = e.currentTarget.checked;
            state.suppressHoverUntil = Date.now() + 120;
            row.classList.toggle('is-muted', !on);
            api?.setNodeMute?.(fx.id, node.index, !on);
            redrawSafe();
            refresh({ force: true });
          },
        });

        const nodeSolo = el(
          'button',
          {
            type: 'button',
            className: 'sbi-solo',
            disabled: isEnded,
            'aria-pressed': String(Boolean(node.solo)),
            title: isEnded ? 'Effect already ended' : 'Solo node',
            onClick: (e) => {
              e.stopPropagation();
              if (isEnded) return;
              state.suppressHoverUntil = Date.now() + 120;
              api?.setNodeSolo?.(fx.id, node.index, !node.solo);
              redrawSafe();
              refresh({ force: true });
            },
          },
          'S',
        );

        const indent = depth > 0 ? el('span', { className: 'sbi-indent' }, `${'· '.repeat(depth)}`) : null;
        const friendlyPart = friendlyPartLabel(node.part);
        const partTag = friendlyPart ? el('span', { className: 'sbi-role', title: `Component: ${node.part}` }, friendlyPart) : null;
        const warnTag = node.fallbackShader ? el('span', { className: 'sbi-warn-dot', title: 'Fallback shader' }, '!') : null;
        const nodePts = node.particles != null ? el('span', { className: 'sbi-pts', dataset: { liveStat: `node-pts:${fx.id}:${node.index}` } }, `${node.particles}p`) : null;

        const row = el(
          'div',
          {
            className: `sbi-row${isMuted ? ' is-muted' : ''}${isNodeSel ? ' is-selected' : ''}`,
            dataset: { nodeKey: `vfx:${fx.id}:${node.index}` },
            onMouseenter: (e) => {
              if (!canAcceptRowHover(e)) return;
              cancelHoverClear();
              state.hoveredNode = { kind: 'vfx', effectId: fx.id, nodeIndex: node.index };
              applySpotlight();
              showHierarchyReticle({ kind: 'vfx', effectId: fx.id, nodeIndex: node.index }, fx.screenPivot, 'vfx', fx.role);
            },
            onMouseleave: (e) => scheduleClearHoverPreview(e),
            onClick: () => {
              cancelHoverClear();
              state.suppressHoverUntil = Date.now() + 120;
              state.hoveredNode = null;
              state.selectedNode = isNodeSel ? null : { kind: 'vfx', effectId: fx.id, nodeIndex: node.index };
              if (!state.selectedNode && state.dimNonSelected) state.dimNonSelected = false;
              applySpotlight();
              refresh({ force: true });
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

  function renderSpineSlotRow(unit, slot, depth = 0) {
    const api = inspect();
    const isSel =
      state.selectedNode?.kind === 'spine' &&
      state.selectedNode.unitKey === unit.key &&
      state.selectedNode.slotIndex === slot.index;
    const hasAttach = Boolean(slot.hasAttachment ?? (slot.attachment != null && slot.attachment !== ''));
    const isMuted = Boolean(slot.muted || (!slot.visible && !hasAttach));

    const chk = el('input', {
      type: 'checkbox',
      className: 'sbi-chk',
      checked: !slot.muted,
      title: 'Toggle slot visibility (mute)',
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        const on = e.currentTarget.checked;
        state.suppressHoverUntil = Date.now() + 120;
        row.classList.toggle('is-muted', !on);
        api?.setSlotMute?.(unit.key, slot.index, !on);
        redrawSafe();
        refresh({ force: true });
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
          state.suppressHoverUntil = Date.now() + 120;
          api?.setSlotSolo?.(unit.key, slot.index, !slot.solo);
          redrawSafe();
          refresh({ force: true });
        },
      },
      'S',
    );

    const indent = depth > 0 ? el('span', { className: 'sbi-indent' }, `${'· '.repeat(depth)}`) : null;
    const row = el(
      'div',
      {
        className: `sbi-row${isMuted ? ' is-muted' : ''}${isSel ? ' is-selected' : ''}`,
        dataset: { nodeKey: `spine:${unit.key}:${slot.index}` },
        onMouseenter: (e) => {
          if (!canAcceptRowHover(e)) return;
          cancelHoverClear();
          state.hoveredNode = { kind: 'spine', unitKey: unit.key, slotIndex: slot.index };
          applySpotlight();
          showHierarchyReticle({ kind: 'spine', unitKey: unit.key, slotIndex: slot.index }, null, 'spine', 'spine');
        },
        onMouseleave: (e) => scheduleClearHoverPreview(e),
        onClick: () => {
          cancelHoverClear();
          state.suppressHoverUntil = Date.now() + 120;
          state.hoveredNode = null;
          state.selectedNode = isSel ? null : { kind: 'spine', unitKey: unit.key, slotIndex: slot.index };
          if (!state.selectedNode && state.dimNonSelected) state.dimNonSelected = false;
          applySpotlight();
          refresh({ force: true });
        },
      },
      indent,
      chk,
      soloBtn,
      el('span', { className: 'sbi-name', title: `${slot.name} · Bone: ${slot.boneName || '—'} · Attachment: ${slot.attachment || 'empty'}` }, slot.name),
      slot.isClip ? el('span', { className: 'sbi-role is-proj' }, 'CLIP') : null,
      el('span', { className: 'sbi-role is-spine' }, slot.attachment || 'EMPTY'),
    );
    return row;
  }

  function renderSpineSection(unit, spineInfo, mounts) {
    const slots = spineInfo?.slots || [];
    const activeSlotCount = slots.filter((s) => s && (s.hasAttachment ?? (s.attachment != null && s.attachment !== ''))).length;
    const trackCount = spineInfo?.tracks?.length ?? 0;
    const boneCount = spineInfo?.bones?.length ?? 0;

    const treeBtn = el('button', {
      type: 'button',
      className: 'sbi-inline-btn',
      'aria-pressed': String(state.spineViewMode === 'tree'),
      title: 'Bone Tree vs Draw Order',
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.spineViewMode = state.spineViewMode === 'tree' ? 'draw' : 'tree';
        refresh({ force: true });
      },
    }, state.spineViewMode === 'tree' ? 'Bone Tree' : 'Draw Order');

    const emptyBtn = el('button', {
      type: 'button',
      className: 'sbi-inline-btn',
      'aria-pressed': String(state.hideEmptySlots),
      title: 'Hide slots with no active attachment',
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.hideEmptySlots = !state.hideEmptySlots;
        refresh({ force: true });
      },
    }, 'Hide Empty');

    const ctrl = el('span', { className: 'sbi-group__ctrl' }, treeBtn, emptyBtn);

    return makeGroupDetails(
      'spine',
      'Spine',
      `${trackCount}T · ${activeSlotCount}/${slots.length}S · ${boneCount}B`,
      (body) => {
        if (!spineInfo) {
          body.append(el('div', { className: 'sbi-empty' }, 'No Spine skeleton on this unit.'));
          return;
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
                el('span', { dataset: { liveStat: `track:${tr.trackIndex}` } }, `${tt}/${dur}s`),
                tr.loop ? el('span', null, 'loop') : null,
                mixName ? el('span', null, `mix:${mixName}`) : null,
              ),
            );
          }
          body.append(tracksWrap);
        }

        if (state.spineViewMode === 'tree') {
          const rows = buildSpineHierarchy(spineInfo.bones, slots, {
            hideEmpty: state.hideEmptySlots,
            collapsedBones: state.collapsedBones,
          });
          if (!rows.length) {
            body.append(el('div', { className: 'sbi-empty' }, 'No visible Spine slots match current filter.'));
          } else {
            for (const entry of rows) {
              if (entry.kind === 'slot') {
                body.append(renderSpineSlotRow(unit, entry.slot, entry.depth));
                continue;
              }
              const b = entry.bone;
              const isCollapsed = state.collapsedBones.has(b.name) || state.collapsedBones.has(entry.key);
              const expBtn = entry.hasChildren
                ? el('button', {
                    type: 'button',
                    className: 'sbi-exp',
                    onClick: (e) => {
                      e.stopPropagation();
                      if (isCollapsed) {
                        state.collapsedBones.delete(b.name);
                        state.collapsedBones.delete(entry.key);
                      } else {
                        state.collapsedBones.add(b.name);
                      }
                      refresh({ force: true });
                    },
                  }, isCollapsed ? '▸' : '▾')
                : el('span', { className: 'sbi-exp' });
              const indent = entry.depth > 0 ? el('span', { className: 'sbi-indent' }, `${'· '.repeat(entry.depth)}`) : null;
              body.append(
                el(
                  'div',
                  {
                    className: `sbi-row sbi-bone-row${b.active === false ? ' is-muted' : ''}`,
                    onClick: () => {
                      if (!entry.hasChildren) return;
                      if (isCollapsed) {
                        state.collapsedBones.delete(b.name);
                        state.collapsedBones.delete(entry.key);
                      } else {
                        state.collapsedBones.add(b.name);
                      }
                      refresh({ force: true });
                    },
                  },
                  indent,
                  expBtn,
                  el('span', { className: 'sbi-role is-bone' }, 'Bone'),
                  el('span', { className: 'sbi-name', title: b.parent ? `Parent: ${b.parent}` : 'Root bone' }, b.name),
                  el('span', { className: 'sbi-pts' }, `${entry.activeSlots}/${entry.totalSlots}`),
                ),
              );
            }
          }
        } else {
          const ordered = [...slots].sort((a, b) => (a.drawIndex ?? a.index) - (b.drawIndex ?? b.index));
          for (const slot of ordered) {
            if (state.hideEmptySlots && !(slot.hasAttachment ?? (slot.attachment != null && slot.attachment !== ''))) continue;
            body.append(renderSpineSlotRow(unit, slot, 0));
          }
        }

        if (Array.isArray(mounts) && mounts.length) {
          body.append(
            makeGroupDetails('mounts', 'FX Anchors', String(mounts.length), (mBody) => {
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
                    el('span', { className: 'sbi-name', title: `Anchor key: ${m.name}` }, m.label || m.name),
                    el('span', { className: 'sbi-pts' }, `[${w}]`),
                  ),
                );
              }
            }, { defaultOpen: false, lazy: true }),
          );
        }

        if (boneCount > 0) {
          body.append(
            makeGroupDetails('bones', 'All Bones', String(boneCount), (bBody) => {
              for (const b of spineInfo.bones) {
                bBody.append(
                  el(
                    'div',
                    { className: `sbi-row${b.active === false ? ' is-muted' : ''}` },
                    el('span', { className: 'sbi-name', title: b.parent ? `Parent: ${b.parent}` : '' }, b.name),
                    el('span', { className: 'sbi-pts' }, `${Number(b.worldX ?? 0).toFixed(1)}, ${Number(b.worldY ?? 0).toFixed(1)} · ${Math.round(b.rotation ?? 0)}°`),
                  ),
                );
              }
            }, { defaultOpen: false, lazy: true }),
          );
        }
      },
      { defaultOpen: true, controls: ctrl },
    );
  }

  function renderEffectGroupCard(group, isRecent, sectionKey) {
    const api = inspect();
    const groupId = `${sectionKey}:${group.key}`;
    const isExpanded = state.expandedFxGroups.has(groupId);
    const items = group.items;
    const allIds = items.map((x) => x.id);
    const rep = items[0];
    const isEnded = isRecent || items.every((x) => !x.alive);
    const allMuted = items.every((x) => x.muted);
    const allSolo = items.every((x) => x.solo);
    const isGroupSel =
      state.selectedNode?.kind === 'vfx' &&
      Array.isArray(state.selectedNode.effectIds) &&
      state.selectedNode.effectId === rep.id &&
      state.selectedNode.nodeIndex == null;

    const card = el('div', {
      className: `sbi-fx-card${isGroupSel ? ' is-selected' : ''}${isRecent ? ' is-recent' : ''}`,
    });

    const expBtn = el(
      'button',
      {
        type: 'button',
        className: 'sbi-exp',
        title: isExpanded ? 'Collapse grouped effects' : 'Expand grouped effects',
        onClick: (e) => {
          e.stopPropagation();
          state.suppressHoverUntil = Date.now() + 120;
          if (state.expandedFxGroups.has(groupId)) state.expandedFxGroups.delete(groupId);
          else state.expandedFxGroups.add(groupId);
          refresh({ force: true });
        },
      },
      isExpanded ? '▾' : '▸',
    );

    const activeChk = el('input', {
      type: 'checkbox',
      className: 'sbi-chk',
      checked: !allMuted,
      disabled: isEnded,
      title: isEnded ? 'Effects already ended' : `Toggle all ${items.length} instances`,
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        if (isEnded) return;
        const on = e.currentTarget.checked;
        state.suppressHoverUntil = Date.now() + 120;
        for (const fx of items) api?.setEffectMute?.(fx.id, !on);
        redrawSafe();
        refresh({ force: true });
      },
    });

    const soloBtn = el(
      'button',
      {
        type: 'button',
        className: 'sbi-solo',
        disabled: isEnded,
        'aria-pressed': String(allSolo),
        title: isEnded ? 'Effects already ended' : `Solo all ${items.length} instances`,
        onClick: (e) => {
          e.stopPropagation();
          if (isEnded) return;
          state.suppressHoverUntil = Date.now() + 120;
          const next = !allSolo;
          for (const fx of items) api?.setEffectSolo?.(fx.id, next);
          redrawSafe();
          refresh({ force: true });
        },
      },
      'S',
    );

    const headRow = el(
      'div',
      {
        className: `sbi-row${allMuted ? ' is-muted' : ''}${isGroupSel ? ' is-selected' : ''}`,
        dataset: { fxGroup: groupId },
        onMouseenter: (e) => {
          if (!canAcceptRowHover(e)) return;
          cancelHoverClear();
          state.hoveredNode = { kind: 'vfx', effectId: rep.id, effectIds: allIds };
          applySpotlight();
          showHierarchyReticle({ kind: 'vfx', effectId: rep.id }, rep.screenPivot, 'vfx', rep.role);
        },
        onMouseleave: (e) => scheduleClearHoverPreview(e),
        onClick: () => {
          cancelHoverClear();
          state.suppressHoverUntil = Date.now() + 120;
          state.hoveredNode = null;
          state.selectedNode = isGroupSel ? null : { kind: 'vfx', effectId: rep.id, effectIds: allIds };
          if (!state.selectedNode && state.dimNonSelected) state.dimNonSelected = false;
          applySpotlight();
          refresh({ force: true });
        },
      },
      expBtn,
      activeChk,
      soloBtn,
      el('span', { className: 'sbi-name', title: group.key }, isRecent ? `${group.key} (ended)` : group.key),
      el('span', { className: 'sbi-stack-badge', title: `${items.length} simultaneous instances` }, `×${items.length}`),
      el('span', { className: `sbi-role ${roleClass({ kind: 'vfx', role: group.role })}` }, friendlyRoleLabel(group.role)),
      el('span', { className: 'sbi-pts' }, `${group.totalParticles}p`),
    );

    card.append(headRow);

    if (isExpanded) {
      const pickedInst = state.selectedGroupInstance.get(groupId) ?? 'all';
      const chosenFx = pickedInst === 'all' ? null : (items.find((x) => x.id === pickedInst) || items[0]);
      const instBar = el('div', { className: 'sbi-inst-chips' });
      instBar.append(
        el(
          'button',
          {
            type: 'button',
            className: 'sbi-inst-chip',
            'aria-pressed': String(pickedInst === 'all'),
            onClick: (e) => {
              e.stopPropagation();
              state.suppressHoverUntil = Date.now() + 120;
              state.selectedGroupInstance.set(groupId, 'all');
              refresh({ force: true });
            },
          },
          `All (${items.length})`,
        ),
      );
      items.slice(0, 12).forEach((fx, i) => {
        instBar.append(
          el(
            'button',
            {
              type: 'button',
              className: 'sbi-inst-chip',
              'aria-pressed': String(chosenFx?.id === fx.id),
              title: `Instance #${i + 1} (id=${fx.id})`,
              onClick: (e) => {
                e.stopPropagation();
                state.suppressHoverUntil = Date.now() + 120;
                state.selectedGroupInstance.set(groupId, fx.id);
                refresh({ force: true });
              },
            },
            `#${i + 1}`,
          ),
        );
      });
      card.append(instBar);

      if (chosenFx) {
        card.append(renderEffectCard(chosenFx, isRecent));
      } else if (Array.isArray(rep.nodes) && rep.nodes.length) {
        let collapsedSet = state.collapsedNodes.get(rep.id);
        if (!collapsedSet) {
          collapsedSet = new Set();
          state.collapsedNodes.set(rep.id, collapsedSet);
        }
        const nodesBox = el('div', { className: 'sbi-nodes' });
        for (const { node, depth, hasChildren } of buildNodeTree(rep.nodes, collapsedSet)) {
          const batchMuted = items.every((fx) => fx.muted || fx.nodes?.find((n) => n.index === node.index)?.muted);
          const batchSolo = items.every((fx) => fx.nodes?.find((n) => n.index === node.index)?.solo);
          const isBatchNodeSel =
            state.selectedNode?.kind === 'vfx' &&
            Array.isArray(state.selectedNode.effectIds) &&
            state.selectedNode.nodeIndex === node.index;
          const nodeExp = hasChildren
            ? el('button', {
                type: 'button',
                className: 'sbi-exp',
                onClick: (e) => {
                  e.stopPropagation();
                  state.suppressHoverUntil = Date.now() + 120;
                  if (collapsedSet.has(node.index)) collapsedSet.delete(node.index);
                  else collapsedSet.add(node.index);
                  refresh({ force: true });
                },
              }, collapsedSet.has(node.index) ? '▸' : '▾')
            : el('span', { className: 'sbi-exp' });

          const batchChk = el('input', {
            type: 'checkbox',
            className: 'sbi-chk',
            checked: !batchMuted,
            disabled: isEnded,
            onClick: (e) => e.stopPropagation(),
            onChange: (e) => {
              if (isEnded) return;
              const on = e.currentTarget.checked;
              state.suppressHoverUntil = Date.now() + 120;
              for (const fx of items) api?.setNodeMute?.(fx.id, node.index, !on);
              redrawSafe();
              refresh({ force: true });
            },
          });

          const batchSoloBtn = el('button', {
            type: 'button',
            className: 'sbi-solo',
            disabled: isEnded,
            'aria-pressed': String(batchSolo),
            onClick: (e) => {
              e.stopPropagation();
              if (isEnded) return;
              state.suppressHoverUntil = Date.now() + 120;
              const next = !batchSolo;
              for (const fx of items) api?.setNodeSolo?.(fx.id, node.index, next);
              redrawSafe();
              refresh({ force: true });
            },
          }, 'S');

          const row = el(
            'div',
            {
              className: `sbi-row${batchMuted ? ' is-muted' : ''}${isBatchNodeSel ? ' is-selected' : ''}`,
              dataset: { fxGroup: `${groupId}:${node.index}` },
              onMouseenter: (e) => {
                if (!canAcceptRowHover(e)) return;
                cancelHoverClear();
                state.hoveredNode = { kind: 'vfx', effectId: rep.id, effectIds: allIds, nodeIndex: node.index };
                applySpotlight();
                showHierarchyReticle({ kind: 'vfx', effectId: rep.id, nodeIndex: node.index }, rep.screenPivot, 'vfx', rep.role);
              },
              onMouseleave: (e) => scheduleClearHoverPreview(e),
              onClick: () => {
                cancelHoverClear();
                state.suppressHoverUntil = Date.now() + 120;
                state.hoveredNode = null;
                state.selectedNode = isBatchNodeSel ? null : { kind: 'vfx', effectId: rep.id, effectIds: allIds, nodeIndex: node.index };
                if (!state.selectedNode && state.dimNonSelected) state.dimNonSelected = false;
                applySpotlight();
                refresh({ force: true });
              },
            },
            depth > 0 ? el('span', { className: 'sbi-indent' }, `${'· '.repeat(depth)}`) : null,
            nodeExp,
            batchChk,
            batchSoloBtn,
            el('span', { className: 'sbi-name', title: node.name }, node.name),
            node.part ? el('span', { className: 'sbi-role' }, friendlyPartLabel(node.part)) : null,
          );
          nodesBox.append(row);
        }
        card.append(nodesBox);
      }
    }
    return card;
  }

  function renderVfxSection(sectionKey, title, list, isRecent = false, openByDefault = true) {
    const groups = groupEffectsByKey(list);
    const metaLabel = groups.length !== list.length ? `${groups.length} (${list.length})` : String(list.length);
    return makeGroupDetails(
      sectionKey,
      title,
      metaLabel,
      (body) => {
        if (!groups.length) {
          body.append(el('div', { className: 'sbi-empty' }, 'None'));
        } else {
          for (const grp of groups) {
            if (grp.items.length >= 2) body.append(renderEffectGroupCard(grp, isRecent, sectionKey));
            else body.append(renderEffectCard(grp.items[0], isRecent));
          }
        }
      },
      { defaultOpen: openByDefault || list.length > 0 },
    );
  }

  function patchLiveHierarchyStats(effects, spineInfo) {
    for (const tr of spineInfo?.tracks || []) {
      const statEl = typeof hierScrollEl.querySelector === 'function'
        ? hierScrollEl.querySelector(`[data-live-stat="track:${tr.trackIndex}"]`)
        : null;
      if (statEl) {
        const dur = Number.isFinite(tr.duration) ? tr.duration.toFixed(2) : '0.00';
        const tt = Number.isFinite(tr.trackTime) ? tr.trackTime.toFixed(2) : '0.00';
        statEl.textContent = `${tt}/${dur}s`;
      }
    }
    for (const fx of effects) {
      const fxEl = typeof hierScrollEl.querySelector === 'function'
        ? hierScrollEl.querySelector(`[data-live-stat="fx-pts:${fx.id}"]`)
        : null;
      if (fxEl) fxEl.textContent = `${fx.particles ?? 0}p`;
      for (const n of fx.nodes || []) {
        const nEl = typeof hierScrollEl.querySelector === 'function'
          ? hierScrollEl.querySelector(`[data-live-stat="node-pts:${fx.id}:${n.index}"]`)
          : null;
        if (nEl) nEl.textContent = `${n.particles ?? 0}p`;
      }
    }
  }

  function buildHierarchySignature(selUnit, effects, spineInfo) {
    const fxSig = effects.map((f) => {
      const nSig = (f.nodes || []).map((n) => `${n.index}:${n.muted ? 1 : 0}${n.solo ? 1 : 0}${n.active ? 1 : 0}`).join(',');
      return `${f.id}:${f.alive ? 1 : 0}${f.muted ? 1 : 0}${f.solo ? 1 : 0}[${nSig}]`;
    }).join('|');
    const spSig = spineInfo
      ? `${spineInfo.clipOn ? 1 : 0}:${(spineInfo.tracks || []).map((t) => `${t.trackIndex}=${t.animation || ''}`).join(',')}:${(spineInfo.slots || []).map((s) => `${s.index}:${s.muted ? 1 : 0}${s.solo ? 1 : 0}${(s.hasAttachment ?? !!s.attachment) ? 1 : 0}`).join(',')}`
      : 'no-spine';
    const selKey = nodeKeyForTarget(state.selectedNode) || '';
    const openSig = [...state.openSections].sort().join(',');
    const colBoneSig = [...state.collapsedBones].sort().join(',');
    const colFxSig = [...state.collapsedFx].sort((a, b) => a - b).join(',');
    const expGrpSig = [...state.expandedFxGroups].sort().join(',');
    const selInstSig = [...state.selectedGroupInstance.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}=${v}`).join(',');
    let colNodeSig = '';
    for (const [fid, set] of state.collapsedNodes) {
      if (set.size) colNodeSig += `${fid}:${[...set].sort((a, b) => a - b).join(',')};`;
    }
    return [
      state.hierarchyMode,
      selUnit?.key ?? '',
      state.spineViewMode,
      state.hideEmptySlots ? 1 : 0,
      selKey,
      openSig,
      colBoneSig,
      colFxSig,
      expGrpSig,
      selInstSig,
      colNodeSig,
      fxSig,
      spSig,
    ].join('#');
  }

  function renderHierarchy(opts = {}) {
    const force = Boolean(opts?.force);
    const api = inspect();
    const units = api?.listUnits?.() || [];
    const displayNames = numberDuplicateUnits(units);
    const selUnit = findUnitRecord(units);
    if (selUnit && !state.selectedUnitKey) state.selectedUnitKey = selUnit.key;

    const selLabel = selUnit ? (displayNames.get(selUnit.key) || selUnit.name || selUnit.key) : 'Board FX';
    chipLabel.textContent = selLabel;

    modeUnitBtn.setAttribute('aria-pressed', String(state.hierarchyMode === 'unit'));
    modeBoardBtn.setAttribute('aria-pressed', String(state.hierarchyMode === 'board'));

    const filteredUnits = state.unitSideFilter === 'all'
      ? units
      : units.filter((u) => {
        const isEnemy = u.side === 'enemy';
        return state.unitSideFilter === 'enemy' ? isEnemy : !isEnemy;
      });
    const shownUnits = (selUnit && !filteredUnits.includes(selUnit)) ? [selUnit, ...filteredUnits] : filteredUnits;
    const unitsSig = `${state.unitSideFilter}::${shownUnits.map((u) => `${u.key}:${displayNames.get(u.key) || u.name}:${u.side}`).join('|')}`;
    if (force || unitsSig !== state.lastUnitsSig) {
      state.lastUnitsSig = unitsSig;
      unitSelect.replaceChildren();
      if (!shownUnits.length) {
        unitSelect.append(el('option', { value: '' }, 'No matching units'));
        unitCardBtn.disabled = true;
      } else {
        unitCardBtn.disabled = !selUnit;
        for (const u of shownUnits) {
          const uLabel = displayNames.get(u.key) || u.name || u.key;
          const label = `${uLabel} · ${u.side === 'enemy' ? 'Enemy' : 'Ally'}`;
          unitSelect.append(el('option', { value: u.key, selected: u.key === selUnit?.key }, label));
        }
      }
    } else if (selUnit && unitSelect.value !== String(selUnit.key)) {
      unitSelect.value = String(selUnit.key);
    }
    unitCardBtn.disabled = !units.length || !selUnit;

    const effects = api?.listEffects?.({ includeRecent: true }) || [];
    const spineInfo = selUnit?.hasSpine ? api?.spineInfo?.(selUnit.key) : null;

    renderSceneBar(spineInfo);
    renderTelemetry(units, effects, spineInfo, displayNames);

    const hierSig = buildHierarchySignature(selUnit, effects, spineInfo);
    if (!force && hierSig === state.lastHierarchySig) {
      patchLiveHierarchyStats(effects, spineInfo);
      return;
    }
    state.lastHierarchySig = hierSig;

    const mounts = selUnit ? api?.unitMounts?.(selUnit.key) : [];
    const prevScroll = hierScrollEl.scrollTop;
    const nodes = [];

    if (state.hierarchyMode === 'board') {
      const active = effects.filter((f) => f.alive);
      const recent = effects.filter((f) => !f.alive);
      nodes.push(renderVfxSection('vfx-board-active', 'Active Board FX', active, false, true));
      nodes.push(renderVfxSection('vfx-recent', 'Recent FX (~2.5 s)', recent, true, recent.length > 0));
    } else if (!selUnit) {
      nodes.push(el('div', { className: 'sbi-empty' }, 'Select a unit on the board or switch to All Board FX.'));
    } else {
      nodes.push(renderSpineSection(selUnit, spineInfo, mounts));
      const grouped = groupEffectsForUnit(effects, selUnit);
      nodes.push(renderVfxSection('vfx-cast', 'Cast / Skill VFX', grouped.cast, false, true));
      nodes.push(renderVfxSection('vfx-proj', 'Projectiles', grouped.projectile, false, grouped.projectile.length > 0));
      nodes.push(renderVfxSection('vfx-hit', 'Hit Effects', grouped.hit, false, grouped.hit.length > 0));
      nodes.push(renderVfxSection('vfx-tile', 'Tile / Ground FX', grouped.tile, false, grouped.tile.length > 0));
      nodes.push(renderVfxSection('vfx-recent', 'Recent FX (~2.5 s)', grouped.recent, true, grouped.recent.length > 0));
    }

    if (!state.pickerActive && state.hoveredNode) {
      clearHoverPreview();
    }
    hierScrollEl.replaceChildren(...nodes);
    hierScrollEl.scrollTop = prevScroll;
  }

  // ---- Render Helpers: Event & Audio Trace -------------------------------------------------

  function renderTraceList() {
    state.lastTraceRenderAt = Date.now();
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
            Promise.resolve(onJumpToTick(entry.tick)).then(() => refresh({ force: true }));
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
      const now = Date.now();
      if (!state.open || state.collapsed || state.tab !== 'trace') {
        if (now - state.lastTraceCountAt >= TRACE_COUNT_MIN_MS) {
          state.lastTraceCountAt = now;
          traceCountEl.textContent = String(state.traceEntries.length);
        }
        return;
      }
      if (!state.traceFlushRaf && now - state.lastTraceRenderAt >= TRACE_RENDER_MIN_MS) {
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
  refreshBtn.addEventListener('click', () => refresh({ force: true }));

  clearOvBtn.addEventListener('click', () => {
    const api = inspect();
    api?.clearSlotOverrides?.();
    api?.clearEffectOverrides?.();
    state.dimNonSelected = false;
    state.isolatedSaved = null;
    state.selectedNode = null;
    state.hoveredNode = null;
    api?.setSpotlight?.({ dimNonSelected: false, hoverSpotlight: state.hoverSpotlight, selected: null, hovered: null });
    api?.setBackdrop?.('default');
    api?.setOverlays?.({ mounts: false, tileCoords: false, wireframe: false });
    api?.redraw?.();
    onRenderStateChange?.();
    refresh({ force: true });
  });

  collapseBtn.addEventListener('click', () => {
    state.collapsed = !state.collapsed;
    cardEl.classList.toggle('is-collapsed', state.collapsed);
    chipLabel.hidden = !state.collapsed;
    collapseBtn.textContent = state.collapsed ? '+' : '—';
    collapseBtn.title = state.collapsed ? 'Expand Inspector' : 'Collapse to chip';
    if (!state.collapsed) refresh({ force: true });
  });

  closeBtn.addEventListener('click', () => close());

  tabHierBtn.addEventListener('click', () => {
    state.tab = 'hierarchy';
    tabHierBtn.setAttribute('aria-selected', 'true');
    tabTraceBtn.setAttribute('aria-selected', 'false');
    hierPane.hidden = false;
    tracePane.hidden = true;
    refresh({ force: true });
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
    applySpotlight();
    refresh({ force: true });
  });

  modeBoardBtn.addEventListener('click', () => {
    state.hierarchyMode = 'board';
    applySpotlight();
    refresh({ force: true });
  });

  unitSelect.addEventListener('change', () => {
    const key = unitSelect.value || null;
    state.selectedUnitKey = key;
    state.hierarchyMode = 'unit';
    applySpotlight();
    refresh({ force: true });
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
    refresh({ force: true });
  }

  function cycleBackdrop() {
    const api = inspect();
    if (!api?.setBackdrop) return;
    const cur = api.getBackdrop?.() || 'default';
    const next = cur === 'default' ? 'checker' : cur === 'checker' ? 'dark' : 'default';
    api.setBackdrop(next);
    api.redraw?.();
    refresh({ force: true });
  }

  function toggleDimOthers() {
    state.dimNonSelected = !state.dimNonSelected;
    if (!state.dimNonSelected) state.isolatedSaved = null;
    applySpotlight();
    refresh({ force: true });
  }

  function toggleIsolate() {
    const api = inspect();
    if (!api) return;
    if (state.isolatedSaved) {
      const saved = state.isolatedSaved;
      state.isolatedSaved = null;
      state.dimNonSelected = Boolean(saved.prevDim);
      api.setBackdrop?.(saved.prevBackdrop || 'default');
    } else {
      const curBackdrop = api.getBackdrop?.() || 'default';
      state.isolatedSaved = { prevBackdrop: curBackdrop, prevDim: state.dimNonSelected };
      state.dimNonSelected = true;
      if (curBackdrop === 'default') api.setBackdrop?.('checker');
    }
    applySpotlight();
    api.redraw?.();
    onRenderStateChange?.();
    refresh({ force: true });
  }

  function toggleOverlayKey(key) {
    const api = inspect();
    if (!api?.setOverlays) return;
    const cur = api.getOverlays?.() || {};
    api.setOverlays({ [key]: !cur[key] });
    api.redraw?.();
    onRenderStateChange?.();
    refresh({ force: true });
  }

  sceneCamResetBtn.addEventListener('click', () => {
    inspect()?.camera?.reset?.();
    redrawSafe();
    refresh({ force: true });
  });
  sceneBackdropBtn.addEventListener('click', cycleBackdrop);
  sceneHoverSoloBtn.addEventListener('click', () => {
    state.hoverSpotlight = !state.hoverSpotlight;
    applySpotlight();
    refresh({ force: true });
  });
  sceneWireBtn.addEventListener('click', () => toggleOverlayKey('wireframe'));
  isolateBtn.addEventListener('click', toggleIsolate);
  sceneMountsBtn.addEventListener('click', () => toggleOverlayKey('mounts'));
  sceneCoordsBtn.addEventListener('click', () => toggleOverlayKey('tileCoords'));
  sceneSpineBtn.addEventListener('click', () => {
    const api = inspect();
    if (!api?.setSpineMode) return;
    const liveGpu = view?.stats?.()?.spineGpu;
    const cur = liveGpu !== undefined ? (liveGpu ? 'gpu' : 'cpu') : (api.spineInfo?.(state.selectedUnitKey || '')?.mode || getRenderState?.()?.spineMode || 'gpu');
    api.setSpineMode(cur === 'cpu' ? 'gpu' : 'cpu');
    redrawSafe();
    onRenderStateChange?.();
    refresh({ force: true });
  });
  sceneClipBtn.addEventListener('click', () => {
    const api = inspect();
    if (!api?.setSpineClipping || !state.selectedUnitKey) return;
    const cur = api.spineInfo?.(state.selectedUnitKey)?.clipOn !== false;
    api.setSpineClipping(state.selectedUnitKey, !cur);
    redrawSafe();
    refresh({ force: true });
  });

  telZoomBtn.addEventListener('click', focusSelectedTarget);
  telDimBtn.addEventListener('click', toggleDimOthers);
  telDeselectBtn.addEventListener('click', deselectNode);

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

  // ---- Polling Loop while Live Combat is Open ---------------------------------------------

  function startRefreshTimer() {
    if (state.refreshTimer) return;
    state.refreshTimer = setInterval(() => {
      if (!state.open || state.collapsed || state.destroyed) return;
      if (state.pointerDownInCard || state.selectFocused || state.pickMenuOpen) return;
      if (typeof isLiveCombat === 'function' && !isLiveCombat()) return;
      if (state.tab === 'hierarchy') renderHierarchy();
    }, LIVE_REFRESH_MS);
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
    bindLabelListeners(true);
    startRefreshTimer();
    onOpenChange?.(true);
    refresh({ force: true });
  }

  function close() {
    if (state.destroyed) return;
    state.open = false;
    cardEl.hidden = true;
    stopRefreshTimer();
    if (state.pickerActive) togglePicker(false);
    bindLabelListeners(false);
    clearLabelHover();
    closePickMenu();
    clearHoverPreview();
    if (state.dimNonSelected || state.isolatedSaved) {
      state.dimNonSelected = false;
      state.isolatedSaved = null;
      inspect()?.setBackdrop?.('default');
      inspect()?.setSpotlight?.({ dimNonSelected: false, hoverSpotlight: state.hoverSpotlight, selected: null, hovered: null });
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
      clearLabelHover();
      api?.setEnabled?.(true);
      api?.setPicker?.(true);
      state.pickStack = [];
      state.pickIndex = 0;
      state.pickCycled = false;
      state.rightDownPos = null;
      closePickMenu();
      bindPickerListeners(true);
    } else {
      bindPickerListeners(false);
      state.rightDownPos = null;
      closePickMenu();
      api?.setPicker?.(false);
      state.pickStack = [];
      state.pickIndex = 0;
      state.pickCycled = false;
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
    const nextKey = resolveUnitKey(unitOrKey);
    if (!nextKey) return;
    state.selectedUnitKey = nextKey;
    if (state.selectedNode?.kind === 'spine' && state.selectedNode.unitKey !== state.selectedUnitKey) {
      state.selectedNode = null;
    }
    if (state.open) {
      applySpotlight();
      refresh({ force: true });
    }
  }

  function onBattleStart() {
    if (state.open) {
      attachTraceSubscription();
      refresh({ force: true });
    }
  }

  function onPrepEnter() {
    if (state.selectedNode?.kind === 'vfx') state.selectedNode = null;
    if (state.open) {
      applySpotlight();
      refresh({ force: true });
    }
  }

  function refresh(opts = {}) {
    if (state.destroyed || !state.open) return;
    if (state.pickerActive && pickPauseBtn) {
      const pNow = Boolean(isPaused?.());
      pickPauseBtn.textContent = pNow ? 'Resume' : 'Pause';
      pickPauseBtn.setAttribute('aria-pressed', String(pNow));
    }
    if (state.tab === 'hierarchy') renderHierarchy(opts);
    else renderTraceList();
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    stopRefreshTimer();
    cancelHoverClear();
    if (state.flashTimer) clearTimeout(state.flashTimer);
    cardEl.removeEventListener('pointerdown', onCardPointerDown, true);
    cardEl.removeEventListener('mouseleave', onCardLeave);
    hierScrollEl.removeEventListener('pointermove', onHierPointerMove);
    hierScrollEl.removeEventListener('mouseleave', onCardLeave);
    hierScrollEl.removeEventListener('scroll', onHierScroll);
    pickMenuEl.removeEventListener('mouseleave', onPickMenuLeave);
    window.removeEventListener('pointerup', onWindowPointerUp, true);
    window.removeEventListener('pointercancel', onWindowPointerUp, true);
    window.removeEventListener('keydown', onGlobalKeyDown);
    bindLabelListeners(false);
    clearLabelHover();
    bindPickerListeners(false);
    detachTraceSubscription();
    const api = inspect();
    api?.setPicker?.(false);
    api?.setSpotlight?.({ dimNonSelected: false, hoverSpotlight: false, selected: null, hovered: null });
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
