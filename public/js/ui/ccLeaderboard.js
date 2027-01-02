// SPA-CC Leaderboard UI (GitHub #250, follow-up to PR #153):
//   - CcLeaderboardPreview: slide 2 inside the homescreen UpdateNews carousel (most recent new-highest + random #1).
//   - NewsFullModal: full-screen modal for expanded Update Announcements.
//   - CcLeaderboardModal: full-screen modal with 3x4 category matrix, (?) guide, scrollable rows, and row expand.

import { useEffect, useState } from '../../vendor/hooks.module.js';
import { html, Button, Icon, Modal, Spinner } from './components.js';
import { BandIcon, BondGlyph, ItemIcon, RichText } from './gameComponents.js';
import { RulesChips } from './lobbyRules.js';
import { chessAvatarUrl } from './assetUrls.js';
import { data, useData } from '../data.js';
import { loadPref, savePref } from '../store.js';
import { t, N_ } from '../../../shared/i18n.js';
import { isRoomBot, roomBot } from '../../../shared/botProfiles.js';
import {
  CC_PARTY_BUCKETS,
  CC_RULE_BUCKETS,
  bucketKey,
  createEmptyStore,
  normalizeStore,
} from '../../../shared/ccLeaderboard.js';

export const CC_HINT_BOX_PREF = 'cc.seenExpandBox';
export const CC_HINT_ROW_PREF = 'cc.seenExpandRow';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

const PARTY_LABELS = Object.freeze({
  solo: N_('终极 · 单人'),
  party2to4: N_('终极 · 2–4 人'),
  party5plus: N_('终极 · 5 人及以上'),
});

const PARTY_SHORT = Object.freeze({
  solo: N_('单人'),
  party2to4: N_('2–4 人'),
  party5plus: N_('5 人+'),
});

const RULE_LABELS = Object.freeze({
  'vanilla-unseeded': N_('原版 · 无指定'),
  'no-cheat-unseeded': N_('无作弊 · 无指定'),
  'no-cheat-seeded': N_('无作弊 · 可选图/禁盟约'),
  'some-cheat-seeded': N_('部分作弊 · 可选图/禁盟约'),
});

export function partyLabel(party, short = false) {
  const map = short ? PARTY_SHORT : PARTY_LABELS;
  return map[party] ? t(map[party]) : String(party || '—');
}

export function ruleBucketLabel(rule) {
  return RULE_LABELS[rule] ? t(RULE_LABELS[rule]) : String(rule || '—');
}

export function bucketLabel(key) {
  const [party, rule] = String(key || '').split(':');
  if (!party || !rule) return String(key || '—');
  return `${partyLabel(party)} · ${ruleBucketLabel(rule)}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatPlayer(player) {
  if (!player || player.human === false) {
    const pid = player?.botPersonality;
    if (pid) {
      const botLabel = isRoomBot(pid) ? t(roomBot(pid).label) : String(pid);
      return { text: t('AI（{bot}）', { bot: botLabel }), isBot: true, redacted: false };
    }
    return { text: t('AI'), isBot: true, redacted: false };
  }
  if (typeof player.publicName === 'string' && player.publicName.trim()) {
    return { text: player.publicName.trim(), isBot: false, redacted: false };
  }
  return { text: '[REDACTED]', isBot: false, redacted: true };
}

export async function fetchCcPreview() {
  try {
    const res = await fetch('/api/cc-leaderboard/preview', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return { v: 1, updatedAt: null, recentBest: null, randomTop: null, nonEmptyCount: 0 };
  }
}

export async function fetchCcSnapshot() {
  try {
    const res = await fetch('/api/cc-leaderboard', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return normalizeStore(await res.json());
  } catch {
    return createEmptyStore();
  }
}

const bandName = (id) => (id ? (data.lookup('bands', id)?.name || id) : '—');
const bondName = (id) => (id ? (data.lookup('bonds', id)?.name || id) : '—');
const stageName = (id) => (id ? (data.lookup('stages', id)?.name || id) : '—');
const bossName = (id) => (id ? (data.lookup('bosses', id)?.name || data.lookup('enemies', id)?.name || id) : '—');
const itemName = (id) => (id ? (data.lookup('items', id)?.name || id) : '—');

function operatorMeta(u) {
  const m = data.get('assets');
  if (u?.diy?.charId) {
    const unit = data.get('backups')?.units?.[u.diy.charId];
    const name = unit?.name || u.diy.charId;
    const avatar = chessAvatarUrl(m, { charId: u.diy.charId, isGolden: !!u.golden, assets: { avatar: u.diy.charId } });
    return { name, avatar };
  }
  const c = u?.id ? data.lookup('chess', u.id) : null;
  const name = c?.name || u?.id || '—';
  const avatar = c ? chessAvatarUrl(m, { ...c, isGolden: !!u.golden }) : null;
  return { name, avatar };
}

function PlayerTag({ player, compact = false }) {
  const info = formatPlayer(player);
  const dead = player?.lp === 0 || player?.alive === false;
  return html`<span class=${cx('cc-player-tag', info.redacted && 'cc-redacted', info.isBot && 'is-bot', dead && 'is-dead')}>
    ${info.text}${compact && dead ? html`<span class="cc-player-tag__dead" title=${t('阵亡')}>0</span>` : null}
  </span>`;
}

function PreviewCard({ label, item }) {
  if (!item?.entry) return null;
  const e = item.entry;
  const players = Array.isArray(e.players) ? e.players : [];
  return html`<div class="cc-preview__card" data-testid="cc-preview-card">
    <div class="cc-preview__top">
      <span class="cc-preview__label">${label}</span>
      <span class="cc-preview__risk num">${t('风险 {n}', { n: e.risk ?? 0 })}${e.hiddenCleared ? html` · <span class="cc-preview__hidden">${t('隐核')}</span>` : null}</span>
    </div>
    <div class="cc-preview__bucket">${bucketLabel(item.bucket)}</div>
    <div class="cc-preview__players">
      ${players.map((p, i) => html`<${PlayerTag} key=${p.seat ?? i} player=${p} compact=${true} />`)}
    </div>
    <div class="cc-preview__meta num">
      <span>${e.date || '—'}</span>
      ${Number.isFinite(e.durationMs) && e.durationMs > 0 ? html`<span>· ${formatDuration(e.durationMs)}</span>` : null}
    </div>
  </div>`;
}

/**
 * Slide 2 of the homescreen UpdateNews carousel.
 * @param {{ preview?: any, loading?: boolean, failed?: boolean }} props
 */
export function CcLeaderboardPreview({ preview, loading = false, failed = false }) {
  if (loading && !preview) {
    return html`<div class="cc-preview cc-preview--state" data-testid="cc-preview">
      <${Spinner} size="sm" label=${t('正在载入排行榜…')} />
    </div>`;
  }
  if (failed && !preview?.recentBest && !preview?.randomTop) {
    return html`<div class="cc-preview cc-preview--state" data-testid="cc-preview">
      <p class="cc-preview__empty">${t('排行榜加载失败')}</p>
    </div>`;
  }
  const hasRecent = !!preview?.recentBest?.entry;
  const hasRandom = !!preview?.randomTop?.entry;
  if (!hasRecent && !hasRandom) {
    return html`<div class="cc-preview cc-preview--state" data-testid="cc-preview">
      <p class="cc-preview__empty">${t('暂无终极难度通关记录')}</p>
    </div>`;
  }
  return html`<div class="cc-preview" data-testid="cc-preview">
    ${hasRecent ? html`<${PreviewCard} label=${t('最新最高风险通关')} item=${preview.recentBest} />` : null}
    ${hasRandom ? html`<${PreviewCard} label=${t('随机类别榜首')} item=${preview.randomTop} />` : null}
  </div>`;
}

/**
 * Full-screen modal for expanded Update Announcements.
 * @param {{ open: boolean, onClose: () => void, view: { title: string, highlights: string[], points: string[], rich?: boolean } }} props
 */
export function NewsFullModal({ open, onClose, view }) {
  if (!open) return null;
  const line = (text) => (view?.rich ? html`<${RichText} text=${text} />` : text);
  return html`<${Modal} open=${open} onClose=${onClose} title=${view?.title || t('更新公告')} micro="UPDATE ANNOUNCEMENTS"
      width="min(14.4rem, 94vw)" class="news-full-modal"
      actions=${html`<${Button} variant="primary" icon="check" onClick=${onClose}>${t('关闭')}<//>`}>
    <div class="news-full-modal__body" data-testid="news-full-body">
      ${view?.highlights?.length ? html`<div class="search-news__highlight news-full-modal__highlights">
        ${view.highlights.map((h, i) => html`<p key=${i}>${line(h)}</p>`)}
      </div>` : null}
      ${view?.points?.length ? html`<ul class="search-news__list news-full-modal__list">
        ${view.points.map((p, i) => html`<li key=${i}>${line(p)}</li>`)}
      </ul>` : null}
    </div>
  <//>`;
}

function PlayerDetailCard({ player }) {
  const info = formatPlayer(player);
  const lp = player?.lp;
  const dead = lp === 0 || player?.alive === false;
  const bonds = Array.isArray(player?.bonds)
    ? player.bonds.slice().sort((a, b) => (b.layers || 0) - (a.layers || 0) || (b.tier || 0) - (a.tier || 0))
    : [];
  const lineup = Array.isArray(player?.lineup) ? player.lineup : null;

  return html`<div class="cc-lb-pcard">
    <div class="cc-lb-pcard__head">
      <div class="cc-lb-pcard__who">
        <${BandIcon} bandId=${player?.bandId} size="sm" />
        <div class="cc-lb-pcard__names">
          <span class=${cx('cc-lb-pcard__name', info.redacted && 'cc-redacted', info.isBot && 'is-bot')}>${info.text}</span>
          <span class="cc-lb-pcard__band">${bandName(player?.bandId)}</span>
        </div>
      </div>
      <div class=${cx('cc-lb-pcard__lp num', dead && 'cc-lb-lp--dead')}>
        ${lp != null ? `LP ${lp}` : 'LP —'}
      </div>
    </div>

    <div class="cc-lb-pcard__sec">
      <span class="cc-lb-pcard__k">${t('最终盟约层数')}</span>
      ${bonds.length ? html`<div class="cc-lb-bonds">
        ${bonds.map((b) => html`<span key=${b.id} class="cc-lb-bond">
          <${BondGlyph} bondId=${b.id} />
          <span>${bondName(b.id)}</span>
          <b class="num">${b.layers > 0 ? `×${b.layers}` : `T${b.tier || 1}`}</b>
        </span>`)}
      </div>` : html`<span class="cc-lb-none">—</span>`}
    </div>

    <div class="cc-lb-pcard__sec">
      <span class="cc-lb-pcard__k">${t('最终干员与装备')}</span>
      ${lineup && lineup.length ? html`<div class="cc-lb-ops">
        ${lineup.map((u, idx) => {
          const meta = operatorMeta(u);
          const items = Array.isArray(u.items) ? u.items : [];
          return html`<div key=${`${u.id}-${idx}`} class=${cx('cc-lb-op', u.golden && 'is-golden')}>
            <div class="cc-lb-op__main">
              ${meta.avatar ? html`<img class="cc-lb-op__ava" src=${meta.avatar} alt="" />` : null}
              <span class="cc-lb-op__name">${u.golden ? '★ ' : ''}${meta.name}</span>
            </div>
            ${items.length ? html`<div class="cc-lb-op__items">
              ${items.map((it, j) => html`<span key=${`${it}-${j}`} class="cc-lb-op__item" title=${itemName(it)}>
                <${ItemIcon} itemId=${it} size="sm" showTier=${false} />
                <span>${itemName(it)}</span>
              </span>`)}
            </div>` : null}
          </div>`;
        })}
      </div>` : html`<span class="cc-lb-none">—</span>`}
    </div>
  </div>`;
}

function LeaderboardRow({ rank, entry, expanded, seenHint, onToggle }) {
  const players = Array.isArray(entry.players) ? entry.players : [];
  const hasRedacted = players.some((p) => formatPlayer(p).redacted);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const showHint = !seenHint && !expanded;
  const bans = Array.isArray(entry.bans) ? entry.bans : [];
  const hasRules = (entry.lobbyRules && Object.keys(entry.lobbyRules).length > 0)
    || (entry.awarded && Object.keys(entry.awarded).length > 0);

  return html`<article class=${cx('cc-lb-row', expanded && 'is-expanded', showHint && 'is-hint')}
      data-testid="cc-lb-row" data-expanded=${expanded ? 'true' : 'false'}>
    <button type="button" class="cc-lb-row__summary" onClick=${onToggle} aria-expanded=${expanded ? 'true' : 'false'}>
      <span class=${cx('cc-lb-row__rank num', rank <= 3 && `is-top-${rank}`)}>#${rank}</span>
      <span class="cc-lb-row__risk num">
        <b>${t('风险 {n}', { n: entry.risk ?? 0 })}</b>
        ${entry.hiddenCleared ? html`<span class="cc-lb-badge cc-lb-badge--hidden">${t('隐核')}</span>` : null}
        ${entry.autoRisk > 0 ? html`<span class="cc-lb-badge cc-lb-badge--auto">AUTO</span>` : null}
      </span>
      <span class="cc-lb-row__players">
        ${players.map((p, i) => html`<${PlayerTag} key=${p.seat ?? i} player=${p} compact=${true} />`)}
      </span>
      <span class="cc-lb-row__bands">
        ${players.slice(0, 4).map((p, i) => html`<${BandIcon} key=${p.seat ?? i} bandId=${p.bandId} size="sm" />`)}
      </span>
      <span class="cc-lb-row__boss">${entry.bossId ? bossName(entry.bossId) : stageName(entry.stageId)}</span>
      <span class="cc-lb-row__dur num">${formatDuration(entry.durationMs)}</span>
      <span class="cc-lb-row__date num">${entry.date || '—'}</span>
      <span class="cc-lb-row__chev"><${Icon} name=${expanded ? 'chevronUp' : 'chevronDown'} /></span>
      ${showHint ? html`<span class="cc-lb-row__hint" data-testid="cc-lb-row-hint" aria-hidden="true">${t('点击展开')}</span>` : null}
    </button>

    ${expanded ? html`<div class="cc-lb-detail" data-testid="cc-lb-detail">
      <div class="cc-lb-detail__top">
        <span class="cc-lb-detail__risk num">
          ${t('总风险 {n}', { n: entry.risk ?? 0 })}
          ${entry.autoRisk > 0 ? html` <small>(${t('基础 {base} + 自动授予 {auto}', { base: entry.baseRisk ?? 0, auto: entry.autoRisk })})</small>` : null}
        </span>
        ${entry.hiddenCleared
          ? html`<span class="cc-lb-badge cc-lb-badge--hidden">${t('已通关隐藏核心')}</span>`
          : entry.hiddenReached
            ? html`<span class="cc-lb-badge">${t('已进入隐藏核心')}</span>`
            : null}
      </div>

      <div class="cc-lb-detail__section">
        <div class="cc-lb-detail__sh">
          <h4>${t('参战博士与阵容')}</h4>
          ${hasRedacted ? html`<button type="button" class="cc-lb-qbtn" data-testid="cc-lb-privacy-btn"
              aria-expanded=${privacyOpen ? 'true' : 'false'}
              title=${t('关于 [REDACTED] 匿名显示')} onClick=${() => setPrivacyOpen((v) => !v)}>?</button>` : null}
        </div>
        ${hasRedacted && privacyOpen ? html`<p class="cc-lb-privacy" data-testid="cc-lb-privacy-note">
          ${t('未在「设置 → 对局记录署名」中开启署名的博士会显示为 [REDACTED]。开启后将应用于之后的新对局。')}
        </p>` : null}
        <div class="cc-lb-players">
          ${players.map((p, i) => html`<${PlayerDetailCard} key=${p.seat ?? i} player=${p} />`)}
        </div>
      </div>

      <dl class="cc-lb-meta">
        <div><dt>${t('通关日期')}</dt><dd class="num">${entry.date || '—'}</dd></div>
        <div><dt>${t('对局时长')}</dt><dd class="num">${formatDuration(entry.durationMs)}</dd></div>
        <div><dt>${t('战场')}</dt><dd>${stageName(entry.stageId)}</dd></div>
        <div><dt>${t('击败领袖')}</dt><dd>${bossName(entry.bossId)}${entry.hiddenBossId ? ` · ${bossName(entry.hiddenBossId)}` : ''}</dd></div>
        <div><dt>${t('游戏版本')}</dt><dd class="num">${entry.appVersion || '—'}</dd></div>
      </dl>

      <div class="cc-lb-detail__section">
        <h4>${t('禁用盟约')}</h4>
        ${bans.length ? html`<div class="cc-lb-bans">
          ${bans.map((id) => html`<span key=${id} class="cc-lb-ban"><${BondGlyph} bondId=${id} /><span>${bondName(id)}</span></span>`)}
        </div>` : html`<span class="cc-lb-none">${t('无')}</span>`}
      </div>

      <div class="cc-lb-detail__section">
        <h4>${t('风险标签与房间规则')}</h4>
        ${hasRules ? html`<${RulesChips} rules=${entry.lobbyRules || {}} awarded=${entry.awarded || null} />`
          : html`<span class="cc-lb-none">${t('原版规则')}</span>`}
      </div>
    </div>` : null}
  </article>`;
}

/**
 * Full-screen SPA-CC Leaderboard modal.
 * @param {{ open: boolean, onClose: () => void, initialBucket?: string, initialData?: any }} props
 */
export function CcLeaderboardModal({ open, onClose, initialBucket = 'solo:vanilla-unseeded', initialData = null }) {
  useData('bands', 'bonds', 'stages', 'bosses', 'enemies', 'chess', 'items', 'backups', 'assets');
  const [store, setStore] = useState(() => (initialData ? normalizeStore(initialData) : createEmptyStore()));
  const [loading, setLoading] = useState(false);
  const [bucket, setBucket] = useState(initialBucket);
  const [helpOpen, setHelpOpen] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [seenRowHint, setSeenRowHint] = useState(() => loadPref(CC_HINT_ROW_PREF, false) === true);

  const load = async () => {
    if (initialData) { setStore(normalizeStore(initialData)); return; }
    setLoading(true);
    const next = await fetchCcSnapshot();
    setStore(next);
    setLoading(false);
  };

  useEffect(() => {
    if (!open) return;
    setExpandedId(null);
    load();
  }, [open, initialData]);

  if (!open) return null;

  const entries = store.buckets?.[bucket] || [];
  const toggleRow = (id) => {
    if (!seenRowHint) {
      savePref(CC_HINT_ROW_PREF, true);
      setSeenRowHint(true);
    }
    setExpandedId((cur) => (cur === id ? null : id));
  };

  return html`<${Modal} open=${open} onClose=${onClose} title=${t('SPA-CC 排行榜')}
      micro="STRONGHOLD PROTOCOL: ALLIANCE // CONTINGENCY CONTRACT" width="min(16.4rem, 96vw)" class="cc-lb-modal"
      actions=${html`<${Button} variant="secondary" icon="refresh" loading=${loading} onClick=${load}>${t('刷新')}<//>
        <${Button} variant="primary" icon="check" onClick=${onClose}>${t('关闭')}<//>`}>
    <div class="cc-lb-head">
      <div class="cc-lb-head__bar">
        <span class="cc-lb-head__cur">${bucketLabel(bucket)}</span>
        <span class="cc-lb-head__cap num">${t('每类最多显示前 {n} 条', { n: store.limit || 100 })}</span>
        <button type="button" class=${cx('cc-lb-help-btn', helpOpen && 'is-open')} data-testid="cc-lb-help-btn"
            aria-expanded=${helpOpen ? 'true' : 'false'} onClick=${() => setHelpOpen((v) => !v)}>
          <span>?</span><span>${t('分类说明')}</span>
        </button>
      </div>

      ${helpOpen ? html`<div class="cc-lb-help" data-testid="cc-lb-help">
        <p>${t('榜单按人数（单人 / 2–4 人 / 5 人及以上）与规则严格程度划分为 3×4 共 12 个分类，仅统计终极难度胜利对局。')}</p>
        <ul>
          <li>${t('原版 · 无指定：未启用任何房间改动（自动授予无影响的风险标签除外），无指定地图或禁用盟约。')}</li>
          <li>${t('无作弊 · 无指定：允许盟约模组与平衡调整，不使用任何作弊，且未指定地图或禁用盟约。')}</li>
          <li>${t('无作弊 · 可选图/禁盟约：允许指定地图或指定禁用盟约，不使用任何作弊。')}</li>
          <li>${t('部分作弊 · 可选图/禁盟约：额外允许自选干员 Z/W 型模组、信标+ 与达玛兹提同构体+（不包括 ++ 或其他作弊）。')}</li>
        </ul>
        <p>${t('同一场更严格的对局会自动计入其后所有更宽松的同人数榜单；同风险下通关隐藏核心优先，其次按更早通关时间排序。')}</p>
      </div>` : null}

      <div class="cc-lb-matrix" role="group" aria-label=${t('排行榜分类')}>
        <span class="cc-lb-matrix__corner" aria-hidden="true"></span>
        ${CC_RULE_BUCKETS.map((r) => html`<span key=${r} class="cc-lb-matrix__col">${ruleBucketLabel(r)}</span>`)}
        ${CC_PARTY_BUCKETS.map((p) => [
          html`<span key=${`${p}-lbl`} class="cc-lb-matrix__row">${partyLabel(p, true)}</span>`,
          ...CC_RULE_BUCKETS.map((r) => {
            const k = bucketKey(p, r);
            const active = bucket === k;
            const count = store.buckets?.[k]?.length || 0;
            return html`<button key=${k} type="button" class=${cx('cc-lb-cat', active && 'is-active')}
                data-testid=${`cc-cat-${k}`} aria-pressed=${active ? 'true' : 'false'}
                onClick=${() => { setBucket(k); setExpandedId(null); }}>
              <span class="cc-lb-cat__n num">${count}</span>
            </button>`;
          }),
        ])}
      </div>
    </div>

    <div class="cc-lb-scroll" data-testid="cc-lb-list">
      ${loading && entries.length === 0
        ? html`<div class="cc-lb-empty"><${Spinner} size="md" label=${t('正在载入排行榜…')} /></div>`
        : entries.length === 0
          ? html`<div class="cc-lb-empty">${t('该分类暂无通关记录')}</div>`
          : entries.map((entry, idx) => html`<${LeaderboardRow} key=${entry.id || idx} rank=${idx + 1} entry=${entry}
              expanded=${expandedId === (entry.id || idx)} seenHint=${seenRowHint}
              onToggle=${() => toggleRow(entry.id || idx)} />`)}
    </div>
  <//>`;
}
