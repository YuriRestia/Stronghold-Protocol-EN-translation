// 搜寻队友 UI (DESIGN §90): the room screen's search strip and status line, the 搜寻成功! toast, and the lobby's
// update announcement (shown until closed; one per release). (fork) The servers can replace the announcement without a
// release: the live news (sys.news, server/news.js, scripts/news.mjs) in the page's language, else its English, else
// the one built in below.

import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { MAX_SEATS } from '../../../shared/constants.js';
import { html, Button, Icon, Tooltip } from './components.js';
import { toast } from './toasts.js';
import { net } from '../net.js';
import { serverNow, loadPref, savePref, useStore } from '../store.js';
import { t, tc, N_, getLang, langChain } from '../../../shared/i18n.js';
import { newsEntry } from '../../../shared/news.js';
import { RichText } from './gameComponents.js';
import {
  CC_HINT_BOX_PREF,
  CcLeaderboardModal,
  CcLeaderboardPreview,
  NewsFullModal,
  fetchCcPreview,
} from './ccLeaderboard.js';

export const AUTO_SWIPE_MS = 10000;
const SWIPE_THRESHOLD_PX = 36;
const cx = (...p) => p.flat().filter(Boolean).join(' ');

/** The built-in fallback announcement's id (matches APP_VERSION and shared/release-news.json). Closing a banner
 * remembers its id (`news.<id>`), so a new id shows again to everyone; the server sends shared/release-news.json or a
 * newer logs/news.json via `sys.news`. */
export const UPDATE_NEWS_ID = '0.3.4-13';
export const UPDATE_NEWS_PREF = `news.${UPDATE_NEWS_ID}`;

/** The 0.3.4-13 fallback announcement's emphasized lines (mirrors shared/release-news.json when offline or without git). */
const UPDATE_HIGHLIGHTS = [
  N_('<@sp.leaf>原版 / 改动匹配分流</>：模拟方式上方新增「偏好：仅限原版 / 允许改动」，大同盟现也支持改动房间'),
  N_('<@sp.leaf>挑战系统</>：完成本地挑战以获取卫戍认证'),
  N_('<@sp.leaf>自定义房间改动与 SPA-CC</>：支持风险标签（可自动授予）、盟约模组、作弊及自选干员 <@sp.leaf>Z型模组</>'),
  N_('新增<@sp.leaf>薇薇安娜</> V 型模组：与玛恩纳、耀骑士临光、锏同场时拥有专属联动与高额爆发'),
  N_('<@ba.kw>AI 方案与更强机器人</>：可选 Evobot 等策略方案，并显示强度分'),
];

/** The 0.3.4-13 fallback announcement's points (mirrors shared/release-news.json). */
const UPDATE_POINTS = [
  N_('大同盟默认创建为私密房间，对陌生人公开时可选择仅限原版或改动房间'),
  N_('设置新增「进阶道具说明」（默认关闭）：为获取干员的道具补充调度等级与共享牌库规则'),
  N_('Z型模组菜单改版：按干员内联展示完整富文本说明，关键词条支持直接悬停查看'),
  N_('商店新增共享牌库查看按钮，机变阶段新增「查看阵地」切换'),
  N_('早露 W 型模组改用官方「起飞」状态；修复森蚺 Z、赫拉格 Z 与傀影 Z 的若干效果'),
  N_('修复敌人在被击倒瞬间挂上的状态效果残留在倒下单位上直到战斗结束的问题'),
  N_('荒漠地图花纹地块与积沙融合；修复官方特效阻尼粒子速度与「敌方护甲」炮弹朝向'),
];

/**
 * What the banner shows: the live / committed news' entry for this page's language (its id, its lines as written, with
 * the game's colour tags), else the built-in fallback announcement (msgids, translated here).
 * @param {ReturnType<typeof import('../../../shared/news.js').parseNews>} live
 * @param {string} [lang]
 */
export function updateNewsView(live, lang = getLang()) {
  const entry = newsEntry(live, [lang, ...langChain(lang)]);
  if (entry) return { id: live.id, title: entry.title, highlights: entry.highlights, points: entry.points, rich: true };
  // '0.3.4-13 更新' — en: "Update 0.3.4-13"; its lines carry colour tags, so they render as rich text like the live news
  return { id: UPDATE_NEWS_ID, title: t('0.3.4-13 更新'), highlights: UPDATE_HIGHLIGHTS.map((h) => t(h)), points: UPDATE_POINTS.map((p) => t(p)), rich: true };
}

/**
 * The title with its version number kept on one line: a line may break after a hyphen, so "Update 0.3.4-2" at 特大 in a
 * 1024 × 600 window broke inside the number; a word joiner (U+2060) after a hyphen between two digits stops that, and the
 * line breaks at the space. Display only: the aria-label is the plain title.
 */
export const noVersionBreak = (text) => String(text ?? '').replace(/(\d)-(?=\d)/g, '$1-⁠');

export function UpdateNews({ autoSwipeMs = AUTO_SWIPE_MS, initialPreview = undefined } = {}) {
  const live = useStore((st) => st.liveNews);
  const view = updateNewsView(live);
  const pref = `news.${view.id}`;
  // closing remembers this id: the update slide stays hidden until a new release id, while the CC leaderboard remains
  const [, setClosed] = useState(0);
  const newsDismissed = loadPref(pref, false) === true;
  const slides = newsDismissed ? ['cc'] : ['news', 'cc'];
  const [slideIdx, setSlideIdx] = useState(0);
  const safeIdx = Math.min(slideIdx, slides.length - 1);
  const curSlide = slides[safeIdx];

  const [interacted, setInteracted] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [seenExpand, setSeenExpand] = useState(() => loadPref(CC_HINT_BOX_PREF, false) === true);
  const [expandedModal, setExpandedModal] = useState(null); // null | 'news' | 'cc'
  const [preview, setPreview] = useState(() => (initialPreview !== undefined ? initialPreview : null));
  const [previewLoading, setPreviewLoading] = useState(() => initialPreview === undefined);
  const [previewFailed, setPreviewFailed] = useState(false);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (initialPreview !== undefined) {
      setPreview(initialPreview);
      setPreviewLoading(false);
      setPreviewFailed(false);
      return undefined;
    }
    let cancelled = false;
    setPreviewLoading(true);
    fetchCcPreview().then((p) => {
      if (cancelled) return;
      setPreview(p);
      setPreviewLoading(false);
      setPreviewFailed(false);
    }).catch(() => {
      if (cancelled) return;
      setPreviewLoading(false);
      setPreviewFailed(true);
    });
    return () => { cancelled = true; };
  }, [initialPreview]);

  useEffect(() => {
    if (slides.length < 2 || interacted || expandedModal || !(autoSwipeMs > 0)) return undefined;
    const timer = setInterval(() => {
      setSlideIdx((i) => (i + 1) % slides.length);
    }, autoSwipeMs);
    return () => clearInterval(timer);
  }, [slides.length, interacted, expandedModal, autoSwipeMs]);

  const stepSlide = (delta) => {
    if (slides.length < 2) return;
    setInteracted(true);
    setSlideIdx((i) => (i + delta + slides.length) % slides.length);
  };

  const pickSlide = (idx) => {
    setInteracted(true);
    setSlideIdx(idx);
  };

  useEffect(() => {
    if (!hovered || expandedModal || slides.length < 2) return undefined;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepSlide(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepSlide(1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hovered, expandedModal, slides.length]);

  const dismiss = (e) => {
    e?.stopPropagation?.();
    setInteracted(true);
    savePref(pref, true);
    setClosed((n) => n + 1);
  };

  const openExpanded = () => {
    setInteracted(true);
    if (!seenExpand) {
      savePref(CC_HINT_BOX_PREF, true);
      setSeenExpand(true);
    }
    setExpandedModal(curSlide);
  };

  const onStagePointerDown = (e) => {
    if (e.button != null && e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY };
    suppressClickRef.current = false;
  };

  const onStagePointerUp = (e) => {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start || slides.length < 2) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy)) {
      suppressClickRef.current = true;
      stepSlide(dx < 0 ? 1 : -1);
    }
  };

  const onStageClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    openExpanded();
  };

  const onAsideKeyDown = (e) => {
    if (slides.length < 2) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepSlide(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepSlide(1); }
  };

  const line = (text) => (view.rich ? html`<${RichText} text=${text} />` : text);
  const titleText = curSlide === 'news' ? view.title : t('SPA-CC 排行榜');

  return html`<aside class=${cx('search-news brackets', !seenExpand && 'is-hint')} role="note" aria-label=${titleText}
      onMouseEnter=${() => setHovered(true)} onMouseLeave=${() => setHovered(false)} onKeyDown=${onAsideKeyDown}>
    <div class="search-news__head">
      <${Icon} name=${curSlide === 'news' ? 'info' : 'crown'} />
      <span class=${cx('search-news__tag', curSlide === 'cc' && 'is-cc')}>${curSlide === 'news' ? 'NEW' : 'SPA-CC'}</span>
      <span class="search-news__title">${curSlide === 'news' ? line(noVersionBreak(view.title)) : titleText}</span>
      <${Button} variant="ghost" size="sm" square=${true} icon="expand" class="search-news__expand-btn"
        data-testid="news-expand" onClick=${(e) => { e.stopPropagation(); openExpanded(); }}
        aria-label=${t('展开查看')} title=${t('展开查看')} />
      ${curSlide === 'news' ? html`<${Button} variant="ghost" size="sm" square=${true} icon="close" class="search-news__close"
        onClick=${dismiss} aria-label=${t('关闭提示')} title=${t('关闭提示')} />` : null}
    </div>

    <div class="search-news__stage" data-testid="news-stage"
        onPointerDown=${onStagePointerDown} onPointerUp=${onStagePointerUp} onClick=${onStageClick}>
      <div class="search-news__body" tabindex="0" onScroll=${() => setInteracted(true)}>
        ${curSlide === 'news' ? html`
          ${view.highlights.length ? html`<div class="search-news__highlight">
            ${view.highlights.map((h, i) => html`<p key=${i}>${line(h)}</p>`)}
          </div>` : null}
          ${view.points.length ? html`<ul class="search-news__list">
            ${view.points.map((p, i) => html`<li key=${i}>${line(p)}</li>`)}
          </ul>` : null}
        ` : html`<${CcLeaderboardPreview} preview=${preview} loading=${previewLoading} failed=${previewFailed} />`}
      </div>
      ${!seenExpand ? html`<div class="search-news__expand-overlay" data-testid="news-expand-hint" aria-hidden="true">
        <span>${t('点击展开')}</span>
      </div>` : null}
    </div>

    ${slides.length > 1 ? html`<div class="search-news__nav" data-testid="news-nav">
      <button type="button" class="search-news__arrow" data-testid="news-prev"
          aria-label=${t('上一页')} onClick=${(e) => { e.stopPropagation(); stepSlide(-1); }}>
        <${Icon} name="chevronLeft" />
      </button>
      <div class="search-news__dots" role="tablist" aria-label=${t('公告切换')}>
        ${slides.map((s, idx) => html`<button key=${s} type="button" role="tab"
            aria-selected=${idx === safeIdx ? 'true' : 'false'}
            aria-label=${t('第 {n} 项，共 {m} 项', { n: idx + 1, m: slides.length })}
            data-testid=${`news-dot-${idx}`}
            class=${cx('search-news__dot', idx === safeIdx && 'is-active')}
            onClick=${(e) => { e.stopPropagation(); pickSlide(idx); }} />`)}
      </div>
      <button type="button" class="search-news__arrow" data-testid="news-next"
          aria-label=${t('下一页')} onClick=${(e) => { e.stopPropagation(); stepSlide(1); }}>
        <${Icon} name="chevronRight" />
      </button>
    </div>` : null}

    <${NewsFullModal} open=${expandedModal === 'news'} onClose=${() => setExpandedModal(null)} view=${view} />
    <${CcLeaderboardModal} open=${expandedModal === 'cc'} onClose=${() => setExpandedModal(null)} />
  </aside>`;
}

/** m:ss since `since` (server time). */
export function searchClock(since, now = serverNow()) {
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** The host's 搜寻队友 switch, on by default (people should play with people): on, the big button searches. */
export const FIND_MATES_PREF = 'room.findMates';

/** (fork) A Grand Alliance's switch, remembered apart: on by default whatever a normal room's says (DESIGN §90.4). */
export const FIND_MATES_LARGE_PREF = 'room.findMatesLarge';

/** @param {boolean} [large] a Grand Alliance @returns {[boolean, (on: boolean) => void]} */
export function useFindMates(large = false) {
  const key = large ? FIND_MATES_LARGE_PREF : FIND_MATES_PREF;
  const [state, setState] = useState(() => ({ key, on: loadPref(key, true) !== false }));
  // the room became (or stopped being) a Grand Alliance: that one's pref
  const cur = state.key === key ? state : { key, on: loadPref(key, true) !== false };
  if (cur !== state) setState(cur);
  return [cur.on, (v) => { savePref(key, !!v); setState({ key, on: !!v }); }];
}

/**
 * A room that can search at all: co-op, seen from a player seat — and (fork) no gameplay plugins and no test room: such a
 * room is joined by its code only (room.state.content.vanilla false / test; the server refuses room.search for them too).
 * (fork) A room of any version searches among rooms of its version, and a Grand Alliance (locked or not) among Grand
 * Alliances and queued Doctors who opted in (server/matchmaker.js).
 */
function searchableRoom(room, facts) {
  return room.mode !== 'solo' && !facts.spectating && room.content?.vanilla !== false && room.test !== true;
}

/** The switch applies: a room that can search, with a free seat (a Grand Alliance has 8). */
export function canFindMates(room, facts) {
  return searchableRoom(room, facts) && facts.occupied.length < (room.capacity > MAX_SEATS ? room.capacity : MAX_SEATS);
}

/**
 * The host's 搜寻队友 switch, right above the big button (it turns 开始模拟 into 搜寻队友, room.js). Its label and 开启 /
 * 关闭 are all it shows, so the room's centre stays clear; what the state means is its tooltip. No queue size: an
 * empty-looking queue keeps people out of it.
 * @param {{ room: any, facts: any, findMates: boolean, setFindMates: (on: boolean) => void }} props
 */
export function SearchBar({ room, facts, findMates, setFindMates }) {
  if (!facts.isHost || !searchableRoom(room, facts)) return null;
  // a full room has no use for the switch but keeps its place, so filling the last seat does not stretch the seat cards
  if (!canFindMates(room, facts)) {
    return html`<div class="searchbar__switch searchbar__switch--gap" aria-hidden="true">
      <span class="searchbar__track"></span><${Icon} name="search" /><span class="searchbar__label">${t('搜寻队友')}</span>
      <b class="searchbar__state">${tc('toggle', '开启')}</b>
    </div>`;
  }
  const on = !!room.searching;
  const armed = on || findMates;
  // en: "Stop searching to turn this off" / "Off: you can start the simulation right away"
  const why = on ? t('停止搜寻后才能关闭') : !findMates ? `${t('关闭后可直接开始模拟')}
${t('房间公开或搜寻队友后，不能再重刷本局。' /* en: "Once a room is public or uses Find Teammates, it has no stage setup reroll." */)}`
    : facts.othersReady ? t('房间公开或搜寻队友后，不能再重刷本局。') : t('所有博士准备就绪后才能搜寻队友');
  return html`<button type="button" class=${`searchbar__switch${armed ? ' is-on' : ''}`} role="switch" aria-checked=${armed ? 'true' : 'false'}
      aria-label=${t('搜寻队友')} disabled=${on} title=${why} onClick=${() => setFindMates(!findMates)}>
    <span class="searchbar__track" aria-hidden="true"><i></i></span>
    <${Icon} name="search" /><span class="searchbar__label">${t('搜寻队友')}</span>
    <b class="searchbar__state">${armed ? tc('toggle', '开启') : tc('toggle', '关闭')}</b>
  </button>`;
}

/**
 * The host's big button while the switch is on: 搜寻队友 / 停止搜寻 (room.search), in the look of 开始模拟 (`Go`: room.js
 * GoButton). `askKind(then)` shows the screen's OpenKindDialog (modsPref.js) and calls `then` with the answer.
 */
export function SearchButton({ room, facts, busy, online, run, askKind, Go }) {
  const on = !!room.searching;
  // starting asks what the room promises strangers (vanilla or modded, Room.searchKind); stopping needs no answer
  const send = (kind) => run('search', async () => {
    await net.request('room.search', kind ? { on: true, kind } : { on: false });
    if (!kind) toast(t('取消搜寻成功'), 'info');
  });
  const toggle = () => { if (on) send(null); else askKind(send); };
  // (fork) before the search starts: rerolls stay off for this room from then on (server/lobby.js rerollLock)
  return html`<${Tooltip} text=${on ? null : facts.othersReady ? t('房间公开或搜寻队友后，不能再重刷本局。' /* en: "Once a room is public or uses Find Teammates, it has no stage setup reroll." */) : t('仍有博士未准备就绪')}>
    <${Go} label=${on ? t('停止搜寻') : t('搜寻队友')} icon=${on ? 'close' : 'search'} tone=${on ? 'stop' : null} loading=${busy === 'search'}
      disabled=${!online || (!on && !facts.othersReady)} onClick=${toggle} />
  <//>`;
}

export function SearchStatus({ room, facts }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!room.searching) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [room.searching]);
  if (!room.searching) return null;
  // groupReady: a merged-in guest would otherwise wait on the host, who never readies
  if (!facts.groupReady) return html`<span class="t-orange"><${Icon} name="hourglass" />${t('搜寻已暂停 · 等待所有博士准备就绪')}</span>`;
  const since = Number.isFinite(room.searchSince) ? room.searchSince : serverNow();
  return html`<span class="t-mint" title=${t('同盟满 4 人后将自动开始模拟')}><${Icon} name="search" />${t('搜寻中 · {time}', { time: searchClock(since) })}</span>`;
}

/**
 * 搜寻成功! when a merge grew the room: a new code, or Doctors arriving ready while searching (a join by code arrives
 * not ready).
 */
export function useSearchNotice(room, myId) {
  const prev = useRef(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = room;
    if (!room || !before || room.inMatch) return;
    const ids = (r) => new Set((r.seats || []).filter((s) => s && !s.isBot).map((s) => s.playerId));
    const had = ids(before);
    const moved = before.code !== room.code;
    const arrived = (room.seats || []).some((s) => s && !s.isBot && s.playerId !== myId && !had.has(s.playerId) && s.ready);
    if (moved || (before.searching && arrived)) toast(t('搜寻成功!'), 'success');
  }, [room, myId]);
}
