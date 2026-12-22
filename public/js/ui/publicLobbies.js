// ui/publicLobbies.js — (fork) live display of public joinable lobbies (#115): compact homescreen preview panel
// above the bottom-right matchmaking options, and full-screen browser dialog with one-click join.

import { useEffect, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTY_NAMES } from '../../../shared/constants.js';
import { AvatarFrame, Button, DifficultyIcon, Icon, Spinner, html } from './components.js';
import { net, regions } from '../net.js';
import { useStore } from '../store.js';
import { useAvatarArt } from './avatars.js';
import { OneForAllTag, RegionTag } from './largeRooms.js';
import { DEFAULT_VERSION, versionLabel } from '../versions.js';
import { t } from '../../../shared/i18n.js';

const REMEASURE_MS = 10_000;
const REGION_ID_RE = /^[a-z][a-z0-9-]{0,15}$/;
const PREVIEW_LIMIT = 3;

/**
 * Normalize a `publicLobbies.list` message into `{ total, rooms }`.
 * @param {any} msg
 * @returns {{ total: number, rooms: any[] }}
 */
export function publicLobbyRows(msg) {
  const raw = Array.isArray(msg?.rooms) ? msg.rooms : [];
  const rooms = raw
    .filter((r) => r && typeof r.code === 'string' && (r.capacity === 4 || r.capacity === 8) && Array.isArray(r.seats))
    .map((r) => ({
      code: r.code,
      difficulty: typeof r.difficulty === 'string' ? r.difficulty : 'FUNNY',
      capacity: r.capacity,
      seats: r.seats.slice(0, r.capacity).map((s) => {
        if (!s || typeof s !== 'object') return null;
        if (s.reserved === true) return { name: '', reserved: true };
        return {
          name: typeof s.name === 'string' ? s.name : '',
          isBot: s.isBot === true,
          ...(typeof s.bot === 'string' ? { bot: s.bot } : {}),
          ...(typeof s.avatar === 'string' ? { avatar: s.avatar } : {}),
          host: s.host === true,
        };
      }),
      vanilla: r.vanilla === true,
      risk: Number.isInteger(r.risk) && r.risk > 0 ? r.risk : 0,
      other: Number.isInteger(r.other) && r.other > 0 ? r.other : 0,
      oneForAll: r.oneForAll === true,
      version: typeof r.version === 'string' && r.version !== DEFAULT_VERSION ? r.version : null,
      region: typeof r.region === 'string' && REGION_ID_RE.test(r.region) ? r.region : null,
    }));
  const total = Number.isInteger(msg?.total) && msg.total >= rooms.length ? msg.total : rooms.length;
  return { total, rooms };
}

/**
 * Subscribe to `publicLobbies.list` while mounted and online.
 * @param {boolean} online
 * @returns {{ total: number, rooms: any[], loaded: boolean }}
 */
export function usePublicLobbies(online) {
  const [state, setState] = useState({ total: 0, rooms: [], loaded: false });
  useEffect(() => {
    const off = net.on('publicLobbies.list', (msg) => {
      setState({ ...publicLobbyRows(msg), loaded: true });
    });
    if (online) net.request('publicLobbies.watch', { on: true }).catch(() => {});
    return () => {
      off?.();
      if (online) net.request('publicLobbies.watch', { on: false }).catch(() => {});
    };
  }, [online]);
  return state;
}

/** Compact seat icon for a player, bot, reserved slot, or empty seat. */
function PublicSeatIcon({ seat, index, large = false }) {
  const src = useAvatarArt(seat && !seat.reserved ? seat : null, false);
  const cls = large ? 'pub-seat pub-seat--lg' : 'pub-seat';
  if (!seat) {
    return html`<span class="pub-seat-wrap" title=${t('空位')}>
      <${AvatarFrame} size="sm" empty=${true} seat=${index} class=${`${cls} is-empty`} />
    </span>`;
  }
  if (seat.reserved) {
    return html`<span class="pub-seat-wrap" title=${t('等待博士加入')}>
      <${AvatarFrame} size="sm" name="…" seat=${index} class=${`${cls} is-reserved`} />
    </span>`;
  }
  const label = seat.name || t('博士');
  return html`<span class="pub-seat-wrap" title=${label}>
    <${AvatarFrame} size="sm" name=${label} src=${src} seat=${index} bot=${seat.isBot} host=${seat.host} class=${cls} />
  </span>`;
}

/** Vanilla / non-vanilla badge and optional rule counts (`X risk/Y other settings`). */
function RulesMeta({ room }) {
  if (room.vanilla) {
    return html`<span class="pub-badge pub-badge--vanilla" data-testid="pub-badge-vanilla">${t('原版房间')}</span>`;
  }
  return html`<span class="pub-meta-mod">
    <span class="pub-badge pub-badge--modded" data-testid="pub-badge-modded">${t('非原版')}</span>
    <span class="pub-row__mods num" data-testid="pub-mods-summary">${t('{risk} 风险/{other} 其他设置', { risk: room.risk, other: room.other })}</span>
  </span>`;
}

/**
 * Compact live preview panel above the bottom-right matchmaking options.
 * @param {{ rooms: any[], total: number, loaded: boolean, onExpand: () => void }} p
 */
export function PublicLobbiesPanel({ rooms, total, loaded, onExpand }) {
  const preview = rooms.slice(0, PREVIEW_LIMIT);
  const title = t('浏览公开房间（共 {n} 个）', { n: total });
  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onExpand();
    }
  };
  return html`<div class="pub-panel" role="button" tabIndex="0" data-testid="pub-lobbies-panel"
      aria-label=${title} onClick=${onExpand} onKeyDown=${onKeyDown}>
    <div class="pub-panel__head">
      <span class="pub-panel__title">${title}</span>
    </div>
    ${!loaded
      ? html`<p class="pub-panel__empty" data-testid="pub-empty">${t('暂无公开房间')}</p>`
      : !preview.length
      ? html`<p class="pub-panel__empty" data-testid="pub-empty">${t('暂无公开房间')}</p>`
      : html`<ul class="pub-panel__list" data-testid="pub-panel-list">
        ${preview.map((r) => html`<li key=${r.code} class="pub-row" data-testid="pub-lobby-row">
          <span class="pub-row__code num">${r.code}</span>
          <${DifficultyIcon} difficulty=${r.difficulty} />
          <div class="pub-seats" data-capacity=${r.capacity}>
            ${r.seats.map((s, i) => html`<${PublicSeatIcon} key=${i} seat=${s} index=${i} />`)}
          </div>
          <${RulesMeta} room=${r} />
        </li>`)}
      </ul>`}
    <div class="pub-panel__hover" aria-hidden="true">
      <${Icon} name="expand" />
      <span>${t('点击展开')}</span>
    </div>
  </div>`;
}

const FILTERS = ['all', 'vanilla', 'modded'];

function filterPublicLobbies(rows, filter) {
  if (filter === 'vanilla') return rows.filter((r) => r.vanilla);
  if (filter === 'modded') return rows.filter((r) => !r.vanilla);
  return rows;
}

/**
 * Full-screen dialog listing all public joinable lobbies with direct Join buttons.
 * @param {{ rooms: any[], total: number, onClose: () => void, onJoin: (code: string) => void, busy: string | null, online: boolean }} p
 */
export function PublicLobbiesDialog({ rooms, total, onClose, onJoin, busy, online }) {
  const [filter, setFilter] = useState('all');
  const region = useStore((s) => s.region);
  const livePing = useStore((s) => s.connection?.ping);
  const multi = !!(region?.enabled && region.list?.length > 1);
  useEffect(() => {
    if (!multi) return undefined;
    void regions.measure();
    const timer = setInterval(() => { void regions.measure(); }, REMEASURE_MS);
    return () => clearInterval(timer);
  }, [multi]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const here = multi ? region.current : null;
  const rtts = region?.rtts || {};
  const msOf = (id) => (id in rtts && Number.isFinite(rtts[id]) ? rtts[id] : id === here && online && Number.isFinite(livePing) ? livePing : rtts[id]);
  const shown = filterPublicLobbies(rooms, filter);
  const count = (f) => filterPublicLobbies(rooms, f).length;
  const title = t('浏览公开房间（共 {n} 个）', { n: total });

  return html`<div class="rbr pub-dlg" role="dialog" aria-modal="true" aria-label=${title} data-testid="pub-lobbies-dialog">
    <div class="rbr__bg" aria-hidden="true"></div>
    <header class="rbr__top">
      <button type="button" class="rbr__back" data-testid="pub-dialog-close" onClick=${onClose} title=${t('返回')} aria-label=${t('返回')}><${Icon} name="chevronLeft" /></button>
      <div class="rbr__title">
        <h2>${title}</h2>
        <span class="rbr__micro">PUBLIC LOBBIES</span>
      </div>
    </header>
    <nav class="rbr__filters" aria-label=${t('筛选')}>
      ${FILTERS.map((id) => {
        const label = id === 'all' ? t('全部') : id === 'vanilla' ? t('原版房间') : t('非原版');
        return html`<button type="button" key=${id} class=${`rbr__chip${filter === id ? ' is-on' : ''}`}
          data-testid=${`pub-filter-${id}`} aria-pressed=${filter === id ? 'true' : 'false'}
          onClick=${() => setFilter(id)}>${label}<span class="num">${count(id)}</span></button>`;
      })}
    </nav>
    <main class="rbr__body">
      ${!rooms
        ? html`<div class="rbr__empty"><${Spinner} /></div>`
        : !rooms.length
        ? html`<div class="rbr__empty" data-testid="pub-dialog-empty"><p>${t('暂无公开房间')}</p></div>`
        : !shown.length
        ? html`<div class="rbr__empty"><p>${t('没有符合条件的房间')}</p></div>`
        : html`<ul class="pub-dlist" data-testid="pub-dialog-list">
          ${shown.map((r) => {
            const occupied = r.seats.filter(Boolean).length;
            const diffName = DIFFICULTY_NAMES[r.difficulty] ? t(DIFFICULTY_NAMES[r.difficulty]) : '';
            return html`<li key=${r.code} class="pub-drow" data-testid="pub-dialog-row">
              <div class="pub-drow__id">
                <span class="pub-drow__code num">${r.code}</span>
                <span class="pub-drow__diff"><${DifficultyIcon} difficulty=${r.difficulty} /><span>${diffName}</span></span>
                ${r.capacity > 4 ? html`<span class="pub-drow__tag">${t('大同盟')}</span>` : null}
                ${r.oneForAll ? html`<${OneForAllTag} class="pub-drow__ofa" />` : null}
                ${r.version ? html`<span class="pub-drow__tag">${versionLabel(r.version)}</span>` : null}
                ${multi && r.region ? html`<${RegionTag} id=${r.region} here=${r.region === here} ms=${msOf(r.region)} />` : null}
              </div>
              <div class="pub-drow__seats">
                <div class="pub-seats" data-capacity=${r.capacity}>
                  ${r.seats.map((s, i) => html`<${PublicSeatIcon} key=${i} seat=${s} index=${i} large=${true} />`)}
                </div>
                <span class="pub-drow__count num">${occupied}<small>/${r.capacity}</small></span>
              </div>
              <div class="pub-drow__meta">
                <${RulesMeta} room=${r} />
              </div>
              <div class="pub-drow__action">
                <${Button} variant="primary" size="sm" loading=${busy === 'join'} disabled=${!online}
                  data-testid="pub-join" onClick=${() => onJoin(r.code)}>${t('加入')}<//>
              </div>
            </li>`;
          })}
        </ul>`}
    </main>
  </div>`;
}
