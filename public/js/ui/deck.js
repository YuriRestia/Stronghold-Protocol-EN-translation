// (fork, GitHub #132) The shared deck popup: how many copies of each operator are still in the deck all players buy
// from (server/match/match/intents.js deck: g.deck → m.deck). A class × tier grid (the user's pick "3" of 2026-12-12,
// crew-docs deck-screen-options.md): a row per class, a column per tier with the tier's copies left / in all, each
// operator a portrait with its copies left, ringed by how much of its stock is left; the name and left / total on
// hover. Asked again on opening and whenever the round changes while it is open, so it is at most a round old (a
// teammate's buys and sales during the same prep show on the next request).
import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Modal, TierChip } from './components.js';
import { Img, OperatorImage } from './gameComponents.js';
import { profGlyphUrl } from './assetUrls.js';
import { PROF_ORDER, PROF_NAME } from './loadoutModel.js';
import { data } from '../data.js';
import { net } from '../net.js';
import { t } from '../../../shared/i18n.js';

export const DECK_TIERS = Object.freeze([1, 2, 3, 4, 5, 6]);

/**
 * How much of an operator's stock is left, for its ring and number: 'out' none, 'low' under a quarter, 'mid' under
 * half, 'ok' half or more. A design choice for reading the grid (user's pick 2026-12-12), not a game rule.
 * @param {number} left @param {number} cap
 */
export function deckLevel(left, cap) {
  if (!(left > 0)) return 'out';
  if (!(cap > 0)) return 'ok';
  return left * 4 < cap ? 'low' : left * 2 < cap ? 'mid' : 'ok';
}

/**
 * The m.deck answer as the grid: `tiers` [{ tier, left, cap }] for DECK_TIERS (the column totals) and `rows`
 * [{ prof, cells: [[{ id, chess, left, cap }] per tier] }], classes in PROF_ORDER (others after, by key), each cell by
 * name. A tier outside 1–6 is clamped into it; operators without a record are left out; a negative count shows 0.
 * @param {Array<[string, number, number]>} ops
 * @param {(id: string) => any} getChess
 */
export function deckGrid(ops, getChess) {
  const by = new Map();
  const tiers = DECK_TIERS.map((tier) => ({ tier, left: 0, cap: 0 }));
  for (const row of Array.isArray(ops) ? ops : []) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const chess = getChess(row[0]);
    if (!chess) continue;
    const i = Math.min(DECK_TIERS.length, Math.max(1, Number(chess.tier) | 0 || 1)) - 1;
    const op = { id: row[0], chess, left: Math.max(0, Number(row[1]) || 0), cap: Math.max(0, Number(row[2]) || 0) };
    const prof = chess.profession || '';
    if (!by.has(prof)) by.set(prof, DECK_TIERS.map(() => []));
    by.get(prof)[i].push(op);
    tiers[i].left += op.left;
    tiers[i].cap += op.cap;
  }
  const rank = (p) => { const i = PROF_ORDER.indexOf(p); return i < 0 ? PROF_ORDER.length : i; };
  const byName = (a, b) => String(a.chess.name).localeCompare(String(b.chess.name));
  const rows = [...by.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([prof, cells]) => ({ prof, cells: cells.map((c) => c.sort(byName)) }));
  return { tiers, rows };
}

/** The colour key under the grid (deckLevel's bands). */
const KEY = [
  ['ok', () => t('剩一半以上')], // en: "Half or more left"
  ['mid', () => t('不到一半')], // en: "Under half"
  ['low', () => t('不到四分之一')], // en: "Under a quarter"
  ['out', () => t('已无剩余')], // en: "None left"
];

/** @param {{ open: boolean, round: number | null, onClose: () => void }} props */
export function DeckModal({ open, round, onClose }) {
  const [deck, setDeck] = useState(null);
  const seq = useRef(0);
  useEffect(() => net.on('m.deck', (msg) => {
    if (msg && msg.seq === seq.current && Array.isArray(msg.ops)) setDeck({ round: msg.round, ops: msg.ops });
  }), []);
  useEffect(() => {
    if (!open) return;
    seq.current = (seq.current % 1e9) + 1;
    try { Promise.resolve(net.request('g.deck', { seq: seq.current })).catch(() => {}); } catch { /* offline */ }
  }, [open, round]);
  if (!open) return null;
  const grid = deck ? deckGrid(deck.ops, (id) => data.lookup('chess', id)) : null;
  const m = data.get('assets');
  const profName = (p) => (PROF_NAME[p] ? t(PROF_NAME[p]) : p);
  return html`<${Modal} open=${true} class="deck" micro="SHARED DECK" title=${t('共享牌库')} width="min(44rem, 96vw)" onClose=${onClose}>
    <p class="deck__intro">${t('所有博士共用一副牌库：每位干员还剩几张（剩余 / 总数）。每回合更新；队友本回合的购买与出售在下次打开时显示。')}</p>
    ${grid == null ? html`<p class="deck__wait">${t('正在读取…')}</p>` : html`<table class="deck__grid">
      <thead><tr><td></td>${grid.tiers.map((c) => html`<th key=${c.tier} scope="col" class="deck__tier">
        <${TierChip} tier=${c.tier} size="sm" /><span class="deck__sum num">${c.left}<small>/${c.cap}</small></span>
      </th>`)}</tr></thead>
      <tbody>${grid.rows.map((r) => html`<tr key=${r.prof} data-prof=${r.prof}>
        <th scope="row" class="deck__prof"><${Img} src=${profGlyphUrl(m, r.prof)} class="deck__glyph" fallback=${null} /><span>${profName(r.prof)}</span></th>
        ${r.cells.map((ops, i) => html`<td key=${i}><ul class="deck__ops">${ops.map((o) => html`<li key=${o.id}
            class=${`deck__op is-${deckLevel(o.left, o.cap)}`} data-op=${o.id} tabindex="0"
            title=${`${o.chess.name} · ${t('{left} / {cap} 张', { left: o.left, cap: o.cap })}`}
            aria-label=${`${o.chess.name} · ${t('{left} / {cap} 张', { left: o.left, cap: o.cap })}`}>
          <${OperatorImage} chess=${o.chess} class="deck__art" />
          <b class="deck__n num">${o.left}</b>
        </li>`)}</ul></td>`)}
      </tr>`)}</tbody>
    </table>
    <p class="deck__key">${KEY.map(([k, label]) => html`<span key=${k} class=${`deck__keyitem is-${k}`}><i aria-hidden="true"></i>${label()}</span>`)}</p>`}
  <//>`;
}
