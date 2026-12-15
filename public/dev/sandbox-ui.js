// Sandbox overlay (dev, fork; public/dev/sandbox.js): the game's own match widgets over the sandbox field, and the icon
// pickers of the panel.
//
//   - the bond strip (ui/bondStrip.js BondStrip: discs, stacks, active state; dimmed on a boss field, whose battles gain
//     no stacks) and its popup (BondPopup: members on the board / bench, tiers, the effect at the current stacks);
//   - the detail card (ui/detailPanel.js DetailPanel) of whatever was clicked: an own piece in prep, any battle unit —
//     own operator, summon, enemy, boss — with the live HP and stats of the sandbox's battle;
//   - the battle meter (Meter): damage, healing, damage taken and stacks gained, per unit of the own side;
//   - OpPicker: every operator as an icon, grouped by bond (core bonds first, then the others, then the Custom Squad
//     picks); ItemPicker: every equipment as an icon, one group per item name (its normal and elite forms side by side);
//   - UnitCard: the clicked own unit in prep — the in-match operator card (ChessDetail) beside its piece, with the
//     sandbox's form, skill, starting SP, module, item and outfit choices slotted in (sandbox-loadout.js) — and the
//     match's 撤退 / 销毁 plates on its piece (PiecePlates). In battle a click opens the detail card as before.
// Everything here is presentational: sandbox.js owns the state and hands it in (renderOverlay).

import { render } from '../vendor/preact.module.js';
import { useEffect, useLayoutEffect, useRef, useState } from '../vendor/hooks.module.js';
import { html } from '../js/ui/components.js';
import { UnitThumb } from '../js/ui/gameComponents.js';
import { BondStrip, BondPopup } from '../js/ui/bondStrip.js';
import { DetailPanel } from '../js/ui/detailPanel.js';
import { bondIconUrl } from '../js/ui/assetUrls.js';
import { data } from '../js/data.js';
import { SettingsModal } from '../js/ui/settings.js';
import { ChessDetail, Icon, MicroLabel, SkillPick, ModulePick, OutfitPane, PiecePlates, useTileScreen } from './sandbox-loadout.js';
import { SP_FULL, cardPlace } from './sandbox-units.js';

const POT_VALUES = [1, 2, 3, 4, 5, 6];
const CULT_VALUES = [0, 1, 2, 3];
const TIER_FILTERS = ['all', 6, 5, 4, 3, 2, 1];
const FACING_BTNS = Object.freeze([
  ['LEFT', '←', 'Face left'],
  ['UP', '↑', 'Face up'],
  ['DOWN', '↓', 'Face down'],
  ['RIGHT', '→', 'Face right'],
]);


const matches = (q, ...texts) => !q || texts.some((s) => String(s || '').toLowerCase().includes(q));

/**
 * Filter operator picker groups by search text, tier (`1..6`), Custom Squad only, or flattened deduplicated view.
 * Preserves `{ key, title, bondId, isCore, icon, entries }` structure.
 * @param {any[]} groups
 * @param {{ q?: string, tier?: string|number, customOnly?: boolean, flat?: boolean }} [opts]
 */
export function filterOperatorGroups(groups, { q = '', tier = 'all', customOnly = false, flat = false } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  const tierNum = tier === 'all' || tier == null ? null : Number(tier);
  const keepEntry = (e, groupTitle = '') => {
    const p = e?.pick;
    if (customOnly && p?.chess) return false;
    if (tierNum != null && Number.isFinite(tierNum)) {
      if (p?.chess) { if (Number(p.chess.tier) !== tierNum) return false; }
      else if (!Array.isArray(p?.tiers) || !p.tiers.includes(tierNum)) return false;
    }
    if (!needle) return true;
    return matches(needle, e.label, e.sub, groupTitle);
  };

  if (flat) {
    const seen = new Set();
    const out = [];
    for (const g of groups || []) {
      for (const e of g.entries || []) {
        if (seen.has(e.key) || !keepEntry(e, g.title)) continue;
        seen.add(e.key);
        out.push(e);
      }
    }
    return out.length ? [{ key: 'flat', title: customOnly ? 'Custom Squad picks' : 'All Matching Operators', entries: out }] : [];
  }

  return (groups || [])
    .map((g) => ({ ...g, entries: (g.entries || []).filter((e) => keepEntry(e, g.title)) }))
    .filter((g) => g.entries.length);
}

/**
 * Flat, dense item list for ItemPicker grid, filtered by query, form (`all`|`normal`|`elite`), and tier (`all`|`1..6`).
 * @param {any[]} items
 * @param {{ q?: string, form?: string, tier?: string|number }} [opts]
 */
export function denseItemEntries(items, { q = '', form = 'all', tier = 'all' } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  const tierNum = tier === 'all' || tier == null ? null : Number(tier);
  return (items || [])
    .filter((r) => {
      if (!r || !r.id) return false;
      if (form === 'normal' && r.isGolden) return false;
      if (form === 'elite' && !r.isGolden) return false;
      if (tierNum != null && Number.isFinite(tierNum) && Number(r.tier) !== tierNum) return false;
      if (needle && !matches(needle, r.name || r.id, r.desc || '', r.id)) return false;
      return true;
    })
    .sort((a, b) => Number(b.tier || 0) - Number(a.tier || 0) || Number(!!a.isGolden) - Number(!!b.isGolden) || String(a.name || a.id).localeCompare(String(b.name || b.id)))
    .map((r) => ({
      key: r.id,
      label: r.name || r.id,
      sub: `${r.isGolden ? 'Elite' : 'Normal'} · T${r.tier ?? '?'}`,
      pick: r,
      thumb: html`<${UnitThumb} kind="item" id=${r.id} size="sm" />`,
    }));
}

/**
 * Make a floating detail panel draggable by `.sb-dpanel-grip`, `.dpanel__head`, or `.dhead`, with double-click to reset.
 * Returns `[dragPos, resetDragPos]`.
 */
function useDraggablePanel(containerRef, { resetKey = null, resetToken = 0 } = {}) {
  const [dragPos, setDragPos] = useState(null);
  useEffect(() => { setDragPos(null); }, [resetKey, resetToken]);
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return undefined;
    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      const handle = e.target.closest?.('.sb-dpanel-grip, .dpanel__head, .dhead');
      if (!handle || e.target.closest?.('button, input, select, a')) return;
      const panel = root.classList?.contains('dpanel') ? root : root.querySelector?.('.dpanel');
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      const maxW = Math.min(rect.width, window.innerWidth);
      const clampPos = (cx, cy) => ({
        left: Math.round(Math.max(0, Math.min(window.innerWidth - maxW, cx - dx))),
        top: Math.round(Math.max(0, Math.min(window.innerHeight - 40, cy - dy))),
      });
      try { handle.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
      const onMove = (ev) => setDragPos(clampPos(ev.clientX, ev.clientY));
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      e.preventDefault();
    };
    const onDblClick = (e) => {
      const handle = e.target.closest?.('.sb-dpanel-grip, .dpanel__head, .dhead');
      if (!handle || e.target.closest?.('button, input, select, a')) return;
      setDragPos(null);
    };
    root.addEventListener('pointerdown', onPointerDown);
    root.addEventListener('dblclick', onDblClick);
    return () => {
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('dblclick', onDblClick);
    };
  }, [containerRef, resetKey, resetToken]);
  return [dragPos, () => setDragPos(null)];
}

/** Draggable wrapper around the in-match DetailPanel (avoids touching Preact-managed `.dpanel` styles directly). */
function DraggableDetail({ resetKey, resetToken, children }) {
  const wrapRef = useRef(null);
  const [dragPos] = useDraggablePanel(wrapRef, { resetKey, resetToken });
  const cls = dragPos ? 'sb-detail-wrap is-dragged' : 'sb-detail-wrap';
  const style = dragPos ? `--sb-dp-left:${dragPos.left}px;--sb-dp-top:${dragPos.top}px` : undefined;
  return html`<div ref=${wrapRef} class=${cls} style=${style}>${children}</div>`;
}

/** Icon groups filtered by `q`: `groups` [{ key, title, icon?, bondId?, isCore?, entries: [{ key, label, sub?, thumb }] }]. */
function IconGroups({ groups, q, onPick, onDeployBond = null, placedMap = null }) {
  return groups.length ? groups.map((g) => html`<div class="sbp__group" key=${g.key}>
    <h3>
      ${g.icon ? html`<img src=${g.icon} alt="" />` : null}
      <span>${g.title}</span>
      <small>${g.entries.length}</small>
      ${g.bondId && g.isCore && onDeployBond ? html`<button type="button" class="sbp__deploy-bond"
        onClick=${(ev) => { ev.stopPropagation(); onDeployBond(g.bondId); }}>+ Deploy Bond</button>` : null}
    </h3>
    <div class="sbp__grid">${g.entries.map((e) => {
      const status = placedMap?.get?.(e.pick?.charId || e.pick?.chess?.baseId || e.pick?.id || '') || null;
      return html`<button type="button" class=${`sbp__cell${status ? ' is-placed' : ''}`} key=${e.key}
          title=${e.sub ? `${e.label} · ${e.sub}` : e.label}
          aria-label=${e.sub ? `${e.label} · ${e.sub}` : e.label} onClick=${() => onPick(e)}>
        ${status ? html`<span class="sbp__cell-badge">${status}</span>` : null}
        ${e.thumb}<span>${e.label}</span>${e.sub ? html`<small>${e.sub}</small>` : null}
      </button>`;
    })}</div>
  </div>`) : html`<p class="sbp__hint">Nothing matches "${q}".</p>`;
}

/** Upgraded modal picker supporting dense multi-column Operator Palette and Item Grid with filters & multi-pick. */
function IconGrid({ picker, onPick, onClose }) {
  const { title, hint, groups, placeholder, kind, opForm, opMode, keepOpen, onFormChange, onModeChange, onKeepChange, onDeployBond, placedMap, rawItems } = picker;
  const [q, setQ] = useState('');
  const [tier, setTier] = useState('all');
  const [customOnly, setCustomOnly] = useState(false);
  const [flat, setFlat] = useState(false);
  const [itemForm, setItemForm] = useState('all');

  const isOp = kind === 'op';
  const shownGroups = isOp
    ? filterOperatorGroups(groups, { q, tier, customOnly, flat })
    : (() => {
      if (Array.isArray(rawItems) && rawItems.length) {
        const list = denseItemEntries(rawItems, { q, form: itemForm, tier });
        return list.length ? [{ key: 'items-dense', title: `All Items (${list.length})`, entries: list }] : [];
      }
      const needle = q.trim().toLowerCase();
      return (groups || [])
        .map((g) => ({ ...g, entries: matches(needle, g.title) ? g.entries : g.entries.filter((e) => matches(needle, e.label, e.sub)) }))
        .filter((g) => g.entries.length);
    })();

  return html`<div class="sbp-back" onClick=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section class="sbp brackets" role="dialog" aria-label=${title}>
      <header class="sbp__head">
        <h2>${title}</h2>
        <input type="search" placeholder=${placeholder} value=${q} onInput=${(e) => setQ(e.currentTarget.value)} aria-label="Filter" autofocus />
        ${isOp ? html`
          <div class="sbp__seg" role="group" aria-label="Operator form">
            <button type="button" aria-pressed=${String(opForm !== '1')} onClick=${() => onFormChange?.('0')}>Normal</button>
            <button type="button" aria-pressed=${String(opForm === '1')} onClick=${() => onFormChange?.('1')}>Elite</button>
          </div>
          <div class="sbp__seg" role="group" aria-label="Click action">
            <button type="button" aria-pressed=${String(opMode !== 'bench')} onClick=${() => onModeChange?.('board')}>Auto-Place</button>
            <button type="button" aria-pressed=${String(opMode === 'bench')} onClick=${() => onModeChange?.('bench')}>To Bench</button>
          </div>
        ` : html`
          <div class="sbp__seg" role="group" aria-label="Item form">
            ${[['all', 'All'], ['normal', 'Normal'], ['elite', 'Elite']].map(([k, l]) =>
              html`<button type="button" key=${k} aria-pressed=${String(itemForm === k)} onClick=${() => setItemForm(k)}>${l}</button>`)}
          </div>
        `}
        <label class="sbp__keep">
          <input type="checkbox" checked=${!!keepOpen} onChange=${(e) => onKeepChange?.(e.currentTarget.checked)} />
          <span>${isOp ? 'Keep open (Multi-Pick)' : 'Keep open'}</span>
        </label>
        <button type="button" onClick=${onClose}>${keepOpen ? 'Done' : 'Close'}</button>
      </header>
      <div class="sbp__ctrl-bar">
        ${TIER_FILTERS.map((tf) => html`<button type="button" key=${String(tf)} class="sbp__chip"
          aria-pressed=${String(tier === tf && !customOnly)}
          onClick=${() => { setCustomOnly(false); setTier(tf); }}>${tf === 'all' ? 'All Tiers' : `T${tf}`}</button>`)}
        ${isOp ? html`
          <button type="button" class="sbp__chip" aria-pressed=${String(customOnly)}
            onClick=${() => setCustomOnly((v) => !v)}>Custom Squad</button>
          <div class="sbp__seg" style="margin-left:auto" role="group" aria-label="Grouping">
            <button type="button" aria-pressed=${String(!flat)} onClick=${() => setFlat(false)}>By Bond</button>
            <button type="button" aria-pressed=${String(flat)} onClick=${() => setFlat(true)}>Flat Grid</button>
          </div>
        ` : null}
      </div>
      ${hint ? html`<p class="sbp__hint">${hint}</p>` : null}
      <div class="sbp__body">
        <${IconGroups} groups=${shownGroups} q=${q} onPick=${onPick} onDeployBond=${onDeployBond} placedMap=${placedMap} />
      </div>
    </section>
  </div>`;
}

/**
 * Operator groups by bond for OpPicker. `pool` = the sandbox picker's entries ({ chess } | { charId, tiers, rec }), each
 * with its `label`; a chess sits in every bond it carries; Custom Squad picks get their own group.
 */
export function operatorGroups(pool, bondIds) {
  const m = data.get('assets');
  const name = (id) => data.lookup('bonds', id)?.appellation || data.lookup('bonds', id)?.name || id;
  const core = bondIds.filter((id) => data.lookup('bonds', id)?.isCore);
  const order = [...core, ...bondIds.filter((id) => !core.includes(id))];
  const entry = (p) => ({ key: p.label, label: p.name, sub: p.chess ? `T${p.chess.tier}` : `Custom T${p.tiers.join('/')}`, pick: p,
    thumb: html`<${UnitThumb} kind="chess" id=${p.chess?.chessId} rec=${p.chess ? null : p.rec} size="sm" />` });
  const normal = pool.filter((p) => p.chess && !p.chess.isGolden).sort((a, b) => a.chess.tier - b.chess.tier || a.name.localeCompare(b.name));
  const groups = order.map((id) => ({
    key: id, bondId: id, isCore: core.includes(id),
    title: `${name(id)}${core.includes(id) ? '' : ' (bond)'}`, icon: bondIconUrl(m, id),
    entries: normal.filter((p) => p.chess.bonds?.includes(id)).map(entry),
  })).filter((g) => g.entries.length);
  const diy = pool.filter((p) => !p.chess);
  if (diy.length) groups.push({ key: 'diy', title: 'Custom Squad picks', entries: diy.map(entry) });
  return groups;
}

/** Item groups for ItemPicker: one per item name, alphabetical; its forms in tier order (normal, then elite). */
export function itemGroups(items) {
  const byName = new Map();
  for (const r of items) {
    const k = r.name || r.id;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }
  return [...byName].sort(([a], [b]) => a.localeCompare(b)).map(([title, list]) => ({
    key: title, title,
    entries: list.sort((a, b) => Number(!!a.isGolden) - Number(!!b.isGolden) || a.tier - b.tier).map((r) => ({
      key: r.id, label: r.isGolden ? 'Elite' : 'Normal', sub: `T${r.tier ?? '?'}`, pick: r,
      thumb: html`<${UnitThumb} kind="item" id=${r.id} size="sm" />`,
    })),
  }));
}

/** The battle meter's tabs: [key, tab label, the total's label]. */
export const METER_TABS = Object.freeze([['dmg', 'Damage', 'damage dealt'], ['heal', 'Healing', 'healing done'], ['stacks', 'Stacks', 'stacks gained'], ['taken', 'Taken', 'damage taken']]);
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

/**
 * The battle meter: per unit of the own side, the sim's own counters (unit.stats dmg / heal / taken; a summon counts for
 * its operator) and the stacks it gained, bars most first, the match's .dmg__ bar styles.
 */
function Meter({ m, tab, onTab, onClose, bondName }) {
  const [, label, totalLabel] = METER_TABS.find(([k]) => k === tab) || METER_TABS[0];
  const bondsText = (b) => Object.entries(b || {}).map(([id, n]) => `${bondName(id)} +${n}`).join(', ');
  const rows = m.rows.filter((r) => r[tab] > 0).sort((a, b) => b[tab] - a[tab] || (a.key < b.key ? -1 : 1));
  const other = tab === 'stacks' ? m.other.filter((r) => r.stacks > 0).sort((a, b) => b.stacks - a.stacks) : [];
  const max = [...rows, ...other].reduce((x, r) => Math.max(x, r[tab]), 0);
  const bar = (v) => html`<span class="dmg__track" aria-hidden="true"><span class="dmg__bar" style=${`width:${max > 0 ? (v / max) * 100 : 0}%`}></span></span>`;
  return html`<section class="sb-meter brackets" aria-label="Battle meter">
    <header class="sb-meter__head">
      <b>Battle meter</b><small>${m.title}</small>
      <button type="button" class="sb-meter__x" aria-label="Hide the battle meter" onClick=${onClose}>✕</button>
    </header>
    <div class="sb-meter__tabs" role="tablist">${METER_TABS.map(([k, l]) => html`<button type="button" role="tab" key=${k} aria-selected=${String(tab === k)}
      onClick=${() => onTab(k)}>${l}</button>`)}</div>
    <div class="sb-meter__total"><span>Total ${totalLabel}</span><b class="num">${fmt(m.totals[tab])}</b></div>
    <ol class="dmg__list">
      ${rows.map((r) => {
        const name = tab === 'stacks' ? `${r.name} · ${bondsText(r.bonds)}` : r.name;
        return html`<li key=${r.key} class="dmg__row" title=${name}>
          <${UnitThumb} kind=${r.kind === 'token' ? 'token' : 'chess'} id=${r.defId} rec=${r.rec} size="xs" showTier=${false} />
          <span class="dmg__name">${name}</span>${bar(r[tab])}<b class="dmg__num num">${fmt(r[tab])}</b>
        </li>`;
      })}
      ${other.map((r) => html`<li key=${r.key} class="dmg__row" title=${`${r.label} · ${bondsText(r.bonds)}`}>
        <span class="sb-meter__glyph" aria-hidden="true">◆</span>
        <span class="dmg__name">${r.label} · ${bondsText(r.bonds)}</span>${bar(r.stacks)}<b class="dmg__num num">${fmt(r.stacks)}</b>
      </li>`)}
    </ol>
    ${!rows.length && !other.length ? html`<p class="sb-meter__empty">${m.rows.length ? `No ${label.toLowerCase()} yet.` : 'Start a battle: the meter fills as it runs.'}</p>` : null}
    ${tab === 'stacks' && m.byBond.length ? html`<p class="sb-meter__bonds">By bond: ${m.byBond.map((b) => `${bondName(b.bondId)} +${b.n}`).join(' · ')}</p>` : null}
    ${tab === 'stacks' && m.noGains ? html`<p class="sb-meter__bonds">${m.noGains}</p>` : null}
  </section>`;
}

/** A sandbox section of the card: the card's own section look (ui/detailPanel.js Section), marked SANDBOX. */
const SbSection = ({ title, testid = null, children }) => html`<section class="dsec sbc" data-testid=${testid}>
  <h4 class="dsec__title">${title}<${MicroLabel}>SANDBOX<//></h4>${children}</section>`;

/** Starting SP: the skill's own (Default), a number, or Full (sandbox-only: sandbox-units.js). */
function SpField({ sp, onSp }) {
  const full = sp.value === SP_FULL;
  if (sp.passive || !sp.cost) return html`<p class="sbc__note" data-testid="sb-sp">${sp.passive ? 'A passive skill: no SP to set.' : 'This skill costs no SP.'}</p>`;
  return html`<div class="sbc__row" data-testid="sb-sp">
    <span class="dstat__k">Starting SP</span>
    <div class="sbc__seg">
      <button type="button" class=${`sbc__btn${sp.value == null ? ' is-on' : ''}`} aria-pressed=${String(sp.value == null)} title=${`The skill's own: ${sp.init ?? 0}`} onClick=${() => onSp(null)}>Default</button>
      <button type="button" class=${`sbc__btn${full ? ' is-on' : ''}`} aria-pressed=${String(full)} onClick=${() => onSp(full ? null : SP_FULL)}>Full</button>
    </div>
    <input type="number" min="0" max=${sp.max ?? undefined} step="1" aria-label="Starting SP" class="sbc__num num"
      placeholder=${`${sp.init ?? 0}`} value=${Number.isInteger(sp.value) ? String(sp.value) : full ? String(sp.max ?? '') : ''}
      onChange=${(e) => { const v = e.currentTarget.value.trim(); onSp(v === '' ? null : Math.max(0, Math.floor(Number(v)) || 0)); }} />
    <span class="dstat__k num">/ ${sp.max ?? sp.cost}</span>
  </div>`;
}

/** In-battle skill hold & cheat toggles (shared between Prep cheat fold and Battle Unit View). */
export function HoldControls({ hold, onHold, name = '', btn = '' }) {
  const b = (on, label, title, patch) => html`<button type="button" class=${`${btn}${on && btn ? ' is-on' : ''}`} aria-pressed=${String(on)} title=${title}
    onClick=${() => onHold(patch)}>${label}</button>`;
  return html`<div class="sbh" data-testid="sb-hold">
    ${name ? html`<b class="sbh__name">${name}</b>` : null}
    <span class="sbh__k">Skill</span>
    <div class=${btn ? 'sbc__seg' : 'sbh__seg'} role="group" aria-label="Skill in battle">
      ${b(!hold.cast, 'Auto', 'The game decides when the skill starts', { cast: null })}
      ${b(hold.cast === 'on', 'On', 'Start the skill now and again whenever it ends', { cast: 'on' })}
      ${b(hold.cast === 'off', 'Off', 'End the skill and keep it from charging', { cast: 'off' })}
    </div>
    <div class=${btn ? 'sbc__seg' : 'sbh__seg'} role="group" aria-label="Infinite">
      ${b(hold.infSp, '∞ SP', 'The SP stays full', { infSp: !hold.infSp })}
      ${b(hold.infDur, '∞ Duration', 'A running skill never runs out', { infDur: !hold.infDur })}
      ${b(hold.infHp, '∞ HP', 'The HP stays full and the operator does not die', { infHp: !hold.infHp })}
    </div>
  </div>`;
}

/**
 * The own unit's card in the Right Dock: interactive loadout controls first (form, direct ← ↑ ↓ → facing arrows,
 * Pin Range, Skill/SP, Module, 2 clickable Equipment Slots, Outfit), followed by collapsed `Overrides & Match Cheats`
 * and `Stats, Range & Kit Details` drawers so read-only prose never buries setup actions.
 */
export function UnitCard({ d, card, on, docked = true, resetToken = 0 }) {
  const g = useTileScreen(d.anchor?.view, d.anchor?.row, d.anchor?.col);
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => { if (!docked) { const nw = ref.current?.offsetWidth || 0; if (nw && nw !== w) setW(nw); } });
  const [dragPos] = useDraggablePanel(ref, { resetKey: d.key, resetToken });
  const placed = docked ? null : cardPlace(g, w || 400, 0, window.innerWidth, window.innerHeight, 10, d.dir || null);
  const posStyle = docked ? undefined : dragPos
    ? `left:${dragPos.left}px;top:${dragPos.top}px;bottom:auto;right:auto`
    : `left:${placed.left}px`;
  const scrollRef = useRef(null);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [d.key]);
  const det = card.detail;
  let blocks = [];
  try {
    blocks = det?.type === 'chess' ? ChessDetail({ chess: det.chess, piece: det.piece, editable: false, bonds: card.bonds, offBonds: card.offBonds,
      loadout: card.loadout, diy: det.diy || null, ownerId: det.ownerId, onUnequip: on.unequip, onSell: () => {} }) || [] : [];
  } catch (e) { console.warn('[sandbox] card', e); }

  const headBlock = blocks.find((b) => b?.key === 'head') || null;
  const infoBlocks = blocks.filter((b) => b && b.key !== 'head');

  const quickBar = html`<div key="sb-qhead" class="sbc__qhead">
    <div class="sbc__seg" role="group" aria-label="Form">${d.forms.map((f) => html`<button type="button" key=${f.key} class=${`sbc__btn${f.on ? ' is-on' : ''}`}
      aria-pressed=${String(f.on)} disabled=${f.disabled} onClick=${() => on.form(f.key)}>${f.label}</button>`)}</div>
    ${d.onBoard ? html`<div class="sbc__dirs" role="group" aria-label="Facing direction">
      ${FACING_BTNS.map(([dirKey, glyph, tip]) => html`<button type="button" key=${dirKey}
        class=${`sbc__dir${d.dir === dirKey ? ' is-on' : ''}`}
        aria-pressed=${String(d.dir === dirKey)} title=${tip} onClick=${() => on.dir?.(dirKey)}>${glyph}</button>`)}
    </div>` : html`<span class="dstat__k">${d.where}</span>`}
    <div class="sbc__row">
      ${d.canPinRange ? html`<button type="button" class=${`sbc__btn${d.rangePinned ? ' is-on' : ''}`} aria-pressed=${String(!!d.rangePinned)}
        data-testid="sb-pin-range" title="Pin skill range overlay" onClick=${on.pinRange}>${d.rangePinned ? 'Pinned' : 'Range'}</button>` : null}
      ${d.onBoard && on.retreat ? html`<button type="button" class="sbc__btn" title="Return to bench" onClick=${on.retreat}>Retreat</button>` : null}
      ${on.remove ? html`<button type="button" class="sbc__btn" title="Remove unit" onClick=${on.remove}>Remove</button>` : null}
    </div>
  </div>`;

  const skillSec = html`<${SbSection} key="sb-skill" title="Skill & Starting SP" testid="sb-skill">
    <${SkillPick} m=${d.m} options=${d.skill.options} skill=${d.skill.on} form=${d.form} locked=${d.skill.locked} onPick=${on.skill} />
    ${d.skill.locked ? html`<p class="sbc__note">Prototype pick uses a fixed skill.</p>` : null}
    <${SpField} sp=${d.sp} onSp=${on.sp} />
  <//>`;

  const itemSlots = Array.from({ length: d.slots || 2 }, (_, idx) => d.itemInfos?.[idx] || null);
  const fullEquip = d.items.length >= (d.slots || 2);
  const modEquipSec = html`<${SbSection} key="sb-mod-equip" title="Module & Equipment" testid="sb-module">
    ${d.module.golden && d.module.options.length ? html`<${ModulePick} m=${d.m} options=${d.module.options} module=${d.module.on} locked=${d.module.locked} onPick=${on.module} />`
      : html`<p class="sbc__note">${d.module.empty}</p>`}
    ${d.module.note ? html`<p class="sbc__note">${d.module.note}</p>` : null}
    <div class="sbc__slots" data-testid="sb-equip-slots">
      ${itemSlots.map((it, idx) => it ? html`<div key=${`slot-${idx}`} class="sbc__slot is-filled" title=${`Slot ${idx + 1}: ${it.name} (click to swap)`}
          onClick=${() => on.addItem(idx)}>
        <${UnitThumb} kind="item" id=${it.id} size="xs" showTier=${false} />
        <span class="sbc__slot-name">${it.name}</span>
        <button type="button" class="sbc__slot-x" aria-label=${`Unequip ${it.name}`} onClick=${(ev) => { ev.stopPropagation(); on.unequip(idx); }}>×</button>
      </div>` : html`<button type="button" key=${`slot-${idx}`} class="sbc__slot"
          data-testid=${!fullEquip && idx === d.items.length ? 'sb-add-item' : undefined}
          onClick=${() => on.addItem(idx)}>
        <span>+ Slot ${idx + 1}</span>
      </button>`)}
    </div>
    ${fullEquip ? html`<div class="sbc__row"><button type="button" class="sbc__add" data-testid="sb-add-item" onClick=${() => on.addItem()}>+ Replace oldest item</button></div>` : null}
  <//>`;

  const outfitSec = d.outfits.length ? html`<${SbSection} key="sb-outfit" title="Outfit" testid="sb-outfit">
    <${OutfitPane} m=${d.m} charId=${d.charId} name=${d.name} list=${d.outfits} worn=${d.outfit} onPick=${on.outfit} />
  <//>` : null;

  const potVal = d.potential ?? 6;
  const cultVal = d.cultivate ?? 3;
  const cheatChip = `P${potVal} · C${cultVal}${d.hold.cast ? ` · ${d.hold.cast.toUpperCase()}` : ''}${d.hold.infSp || d.hold.infDur || d.hold.infHp ? ' · ∞' : ''}`;
  const overridesFold = html`<details key="sb-cheats" class="sbc__fold">
    <summary><span>Overrides & Match Cheats</span><small>${cheatChip}</small></summary>
    <div class="sbc__fold-body">
      <div class="sbc__row"><span class="dstat__k">Skill Hold</span><${HoldControls} hold=${d.hold} onHold=${on.hold} btn="sbc__btn" /></div>
      <div class="sbc__row">
        <span class="dstat__k">Potential</span>
        <div class="sbc__seg" role="group" aria-label="Potential">${POT_VALUES.map((p) => html`<button type="button" key=${p}
          class=${`sbc__btn${potVal === p ? ' is-on' : ''}`} aria-pressed=${String(potVal === p)}
          data-pot=${p} onClick=${() => on.potential?.(p)}>P${p}</button>`)}</div>
      </div>
      <div class="sbc__row">
        <span class="dstat__k">Cultivate</span>
        <div class="sbc__seg" role="group" aria-label="Cultivate">${CULT_VALUES.map((c) => html`<button type="button" key=${c}
          class=${`sbc__btn${cultVal === c ? ' is-on' : ''}`} aria-pressed=${String(cultVal === c)}
          data-cult=${c} onClick=${() => on.cultivate?.(c)}>${c}</button>`)}</div>
      </div>
      <div class="sbc__row">
        <span class="dstat__k">Flags</span>
        <div class="sbc__seg">
          <button type="button" class=${`sbc__btn${d.standIn ? ' is-on' : ''}`} aria-pressed=${String(!!d.standIn)}
            data-testid="sb-standin" onClick=${() => on.standIn?.()} title="Stand-in (补位) character">Stand-In</button>
          <button type="button" class=${`sbc__btn${d.down ? ' is-on' : ''}`} aria-pressed=${String(!!d.down)}
            data-testid="sb-down" onClick=${() => on.down?.()} title="Carry knocked-out state into battle">Down</button>
        </div>
        <span class="dstat__k">HP %</span>
        <input type="number" class="sbc__num" min="1" max="100" step="5" value=${Math.round((d.hpPct ?? 1) * 100)}
          aria-label="Carry HP percent" onChange=${(e) => on.hpPct?.(Math.max(1, Math.min(100, Number(e.target.value) || 100)) / 100)} />
      </div>
      ${Array.isArray(d.bondOptions) && d.bondOptions.length ? html`<div class="sbc__row">
        <span class="dstat__k">Grant Bond</span>
        <select class="sbc__sel" aria-label="Grant bond" value="" onChange=${(e) => { const v = e.target.value; if (v) { on.addGrantedBond?.(v); e.target.value = ''; } }}>
          <option value="">+ Grant bond…</option>
          ${d.bondOptions.map((b) => html`<option key=${b.id} value=${b.id}>${b.name}</option>`)}
        </select>
      </div>` : null}
      ${Array.isArray(d.grantedBonds) && d.grantedBonds.length ? html`<div class="sbc__chips">
        ${d.grantedBonds.map((bid) => html`<button type="button" key=${bid} class="sbc__btn is-on" title="Click to remove granted bond"
          onClick=${() => on.removeGrantedBond?.(bid)}>${d.bondOptions?.find((x) => x.id === bid)?.name || bid} ×</button>`)}
      </div>` : null}
      ${Array.isArray(d.stackItems) && d.stackItems.length ? d.stackItems.map((it) => html`<div key=${it.id} class="sbc__row">
        <span class="dstat__k">${it.name}</span>
        <input type="number" class="sbc__num" min="0" max=${it.total} step="1" value=${it.current}
          aria-label=${`${it.name} stack counter`}
          onChange=${(e) => on.itemProgress?.(it.id, Math.max(0, Math.min(it.total, Math.trunc(Number(e.target.value) || 0))), it.total)} />
        <span class="sbc__unit">/ ${it.total}</span>
      </div>`) : null}
    </div>
  </details>`;

  const detailsFold = infoBlocks.length ? html`<details key="sb-info" class="sbc__fold">
    <summary><span>Stats, Range & Kit Details</span><small>Reference</small></summary>
    <div class="sbc__fold-body">${infoBlocks}</div>
  </details>` : null;

  return html`<aside ref=${ref} class=${`dpanel brackets dpanel--chess sb-ucard${dragPos ? ' is-dragged' : ''}`} role="dialog" aria-label=${`${d.name} setup`} data-testid="sb-drawer"
      data-uid=${d.uid} style=${posStyle}>
    <button type="button" class="dpanel__close" aria-label="Close" onClick=${on.close}><${Icon} name="close" /></button>
    <div class="dpanel__scroll" ref=${scrollRef}>
      ${headBlock}
      ${quickBar}
      ${skillSec}
      ${modEquipSec}
      ${outfitSec}
      ${overridesFold}
      ${detailsFold}
    </div>
  </aside>`;
}

/**
 * Live Battle unit view mounted in the Right Dock: promotes Skill Hold controls cleanly above DetailPanel
 * (replacing the old #bar-unit row on the bottom transport bar).
 */
function BattleUnitView({ detail, snapHp, live, loadout, bonds, offBonds, holdEntry, onHold, onClose, onBond }) {
  return html`<div class="sb-battle-unit">
    ${holdEntry ? html`<section class="dsec sbc" style="margin:6px 10px 0">
      <h4 class="dsec__title">Skill Hold & Cheats<${MicroLabel}>LIVE<//></h4>
      <${HoldControls} hold=${{ cast: holdEntry.cast || null, infSp: !!holdEntry.infSp, infDur: !!holdEntry.infDur, infHp: !!holdEntry.infHp }}
        onHold=${onHold} btn="sbc__btn" />
    </section>` : null}
    <${DetailPanel} detail=${detail} snapHp=${snapHp} editable=${false} onClose=${onClose} onSell=${() => {}}
      onDestroy=${() => {}} bonds=${bonds} offBonds=${offBonds} side="right" live=${live} loadout=${loadout || null} voice=${true} onBond=${onBond} />
  </div>`;
}

/**
 * Render all Sandbox overlays across `#sb-ui` (strip, plates, modals), `#sb-right-unit` (Prep UnitCard or Battle
 * live view), and `#sb-right-meter` (docked Battle Meter).
 */
export function renderOverlay(host, s, extraHosts = {}) {
  const { rightUnitHost = null, rightMeterHost = null } = extraHosts;
  const entry = s.bondOpen ? s.bonds.find((b) => b.bondId === s.bondOpen) || null : null;
  const showStrip = !s.hideEmptyStrip || s.bonds.length > 0;

  render(html`
    ${showStrip ? html`<div class="sb-strip">
      <${BondStrip} bonds=${s.bonds} layersDisabled=${s.layersDisabled} openId=${s.bondOpen} onOpen=${s.on.openBond} />
    </div>` : null}
    ${s.equipBrush ? html`<div class="sb-brush brackets" role="status" data-testid="sb-brush-pill">
      <${UnitThumb} kind="item" id=${s.equipBrush.id} size="xs" showTier=${false} />
      <span class="sb-brush__txt"><b>Equip Brush:</b> ${s.equipBrush.name}<small>Click board units to stamp · Esc to exit</small></span>
      <button type="button" onClick=${s.on.fillEmptyEquip} disabled=${!s.equipBrush.canFill} title="Stamp onto every board unit that has an empty item slot">Fill empty slots</button>
      <button type="button" onClick=${s.on.clearBrush} aria-label="Exit equip brush">Done</button>
    </div>` : null}
    ${s.bondOpen ? html`<${BondPopup} bondId=${s.bondOpen} entry=${entry} priv=${s.priv} off=${!!entry?.off} place="right"
      onClose=${s.on.closeBond} onMember=${s.on.member} />` : null}
    ${!rightUnitHost && s.detail ? html`<${DraggableDetail} resetKey=${String(s.detail?.unitId ?? '')} resetToken=${s.panelResetToken || 0}>
      <${BattleUnitView} detail=${s.detail} snapHp=${s.snapHp} live=${s.live} loadout=${s.loadout} bonds=${s.bonds} offBonds=${s.offBonds}
        holdEntry=${s.battleHold} onHold=${s.on.battleHold} onClose=${s.on.closeDetail} onBond=${s.on.openBond} />
    <//>` : null}
    ${!rightMeterHost && s.meter ? html`<${Meter} m=${s.meter} tab=${s.meterTab} onTab=${s.on.meterTab} onClose=${s.on.closeMeter}
      bondName=${(id) => data.lookup('bonds', id)?.appellation || data.lookup('bonds', id)?.name || id} />` : null}
    ${s.picker ? html`<${IconGrid} picker=${s.picker} onPick=${s.on.pick} onClose=${s.on.closePicker} />` : null}
    ${!rightUnitHost && s.drawer ? html`<${UnitCard} d=${s.drawer} docked=${false} card=${{ detail: s.unitDetail, loadout: s.loadout || null, bonds: s.bonds, offBonds: s.offBonds }} on=${s.drawerOn} resetToken=${s.panelResetToken || 0} />` : null}
    ${s.plates ? html`<${PiecePlates} ...${s.plates} onRetreat=${s.on.retreat} onRemove=${s.on.remove} />` : null}
    ${s.settings ? html`<${SettingsModal} open=${true} onClose=${s.on.closeSettings} />` : null}
  `, host);

  if (rightUnitHost) {
    render(html`
      ${s.drawer ? html`<${UnitCard} d=${s.drawer} docked=${true} card=${{ detail: s.unitDetail, loadout: s.loadout || null, bonds: s.bonds, offBonds: s.offBonds }} on=${s.drawerOn} resetToken=${s.panelResetToken || 0} />`
        : s.detail ? html`<${BattleUnitView} detail=${s.detail} snapHp=${s.snapHp} live=${s.live} loadout=${s.loadout} bonds=${s.bonds} offBonds=${s.offBonds}
            holdEntry=${s.battleHold} onHold=${s.on.battleHold} onClose=${s.on.closeDetail} onBond=${s.on.openBond} />` : null}
    `, rightUnitHost);
  }

  if (rightMeterHost) {
    render(s.meter ? html`<${Meter} m=${s.meter} tab=${s.meterTab} onTab=${s.on.meterTab} onClose=${s.on.closeMeter}
      bondName=${(id) => data.lookup('bonds', id)?.appellation || data.lookup('bonds', id)?.name || id} />` : null, rightMeterHost);
  }
}
