// (fork, YuriRestia#122) Custom Challenge Editor & Runner UI.
// Enabled via Settings -> "Challenge Editor" (`settings.challengeEditor`).
// Auto-saves locally (`sp_custom_challenges_v1`), supports JSON import/export, attempt streak tracking,
// and launching a solo vanilla room directly with `room.create { customChallenge }`.

import { useEffect, useMemo, useState } from '../../vendor/hooks.module.js';
import { html, Modal, Button, Icon, confirmDialog } from './components.js';
import { t } from '../../../shared/i18n.js';
import { DIFFICULTIES } from '../../../shared/constants.js';
import { loadoutOptions, MODULE_NONE } from '../../../shared/protocol.js';
import { diyPool } from '../../../shared/diy.js';
import { validateCustomChallenge } from '../../../shared/customChallenge.js';
import { data, loadData } from '../data.js';
import { net } from '../net.js';
import { toast } from './toasts.js';
import { useSettings } from './settings.js';
import { diySlotList, pickChoices, pickOptions, defaultPick } from './diyModel.js';
import { loadoutStore } from './loadoutSync.js';
import {
  loadCustomChallengeStore, createNewCustomChallenge, upsertCustomChallenge,
  deleteCustomChallenge, exportChallengeJson, exportAllChallengesJson,
  importChallengesJson, streakStats, newCustomChallengeId, saveCustomChallengeStore,
} from '../challenges/customPersist.js';

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const byName = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base' });

const GOAL_LABEL = {
  stacks: (c, bonds) => t('{bond} ≥ {n} 叠层', { bond: bonds?.[c.bondId]?.name || c.bondId, n: c.target }),
  surviveToPrepRound: (c) => t('存活至第 {r} 回合整备', { r: c.target }),
  beatBoss: () => t('击败最终领袖'),
  beatHiddenBoss: () => t('击败隐秘核心'),
  bossMaxSeconds: (c) => t('{s} 秒内击败最终领袖', { s: c.target }),
  hiddenBossMaxSeconds: (c) => t('{s} 秒内击败隐秘核心', { s: c.target }),
  maxLeaks: (c) => t('累计漏怪 ≤ {n}', { n: c.target }),
  minFundsGenerated: (c) => t('累计获得资金 ≥ {n}', { n: c.target }),
  minManualRefreshes: (c) => t('累计手动刷新 ≥ {n}', { n: c.target }),
  minOperatorPurchases: (c) => t('累计购买干员 ≥ {n}', { n: c.target }),
  minShopLevel: (c) => t('调度中心等级 ≥ {n}', { n: c.target }),
  maxShopLevel: (c) => t('调度中心等级 ≤ {n}', { n: c.target }),
  minOperatorCopies: (c, _b, gd) => {
    const ch = gd?.chess || data.get('chess');
    const nm = ch?.[c.id]?.name || c.id;
    return t('累计获得 {name} ≥ {n} 份', { name: `${nm}${ch?.[c.id]?.isGolden ? ' ★' : ''}`, n: c.target });
  },
  minItemCopies: (c, _b, gd) => {
    const it = gd?.items || data.get('items');
    const nm = it?.[c.id]?.name || c.id;
    return t('累计获得 {name} ≥ {n} 份', { name: `${nm}${it?.[c.id]?.isGolden ? ' ★' : ''}`, n: c.target });
  },
  abandoned: () => t('中途退出挑战'),
  surviveToEnd: () => t('存活至挑战结束'),
};

export function formatGoalCheck(check, bonds, gameData = null, { withActual = false } = {}) {
  const fn = GOAL_LABEL[check?.kind];
  const base = fn ? fn(check, bonds, gameData) : String(check?.kind || '');
  if (!withActual || check?.ok) return base;
  if (check.kind === 'bossMaxSeconds' || check.kind === 'hiddenBossMaxSeconds') {
    if (check.cleared && check.actual != null) return `${base} (${t('耗时 {s} 秒击败', { s: check.actual })})`;
    if (check.actual != null && check.hpPct != null) return `${base} (${t('战斗 {s} 秒后剩余 {pc}% 生命', { pc: check.hpPct, s: check.actual })})`;
    return `${base} (${t('未击败')})`;
  }
  if (check.kind === 'surviveToEnd') {
    return `${base} (${t('止步第 {r} 回合', { r: (check.actual?.roundsPassed ?? 0) + 1 })})`;
  }
  if (['stacks', 'minFundsGenerated', 'minManualRefreshes', 'minOperatorPurchases', 'minShopLevel', 'maxShopLevel', 'maxLeaks', 'minOperatorCopies', 'minItemCopies', 'surviveToPrepRound'].includes(check.kind)) {
    return `${base} (${check.actual ?? 0})`;
  }
  return base;
}

function chessDisplayName(id, gameData, forcedSlots) {
  const c = gameData?.chess?.[id];
  if (!c) return id;
  if (c.isDiy) {
    const m = /diy(\d+)/.exec(id);
    const slotNum = m ? m[1] : '1';
    const baseId = c.baseId || id;
    const pick = forcedSlots?.[baseId];
    if (pick?.charId) {
      const unitName = gameData.backups?.units?.[pick.charId]?.name || pick.charId;
      return `${unitName}${c.isGolden ? ' ★' : ''} [${t('自选')} T${c.tier} #${slotNum}]`;
    }
    return `${t('自选槽位')} T${c.tier} #${slotNum}${c.isGolden ? ' ★' : ''}`;
  }
  return `${c.name || id}${c.isGolden ? ' ★' : ''}`;
}

export function ChallengeEditorModal({ open, onClose }) {
  const [store, setStore] = useState(() => loadCustomChallengeStore());
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState('start');
  const [busy, setBusy] = useState(false);
  const [chessSearch, setChessSearch] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [pickChessId, setPickChessId] = useState('');
  const [pickChessCount, setPickChessCount] = useState(1);
  const [pickItemId, setPickItemId] = useState('');
  const [pickItemCount, setPickItemCount] = useState(1);
  const [pickStackBond, setPickStackBond] = useState('');
  const [pickStackCount, setPickStackCount] = useState(50);
  const [goalStackBond, setGoalStackBond] = useState('');
  const [goalStackCount, setGoalStackCount] = useState(300);
  const [goalOpSearch, setGoalOpSearch] = useState('');
  const [goalOpId, setGoalOpId] = useState('');
  const [goalOpCount, setGoalOpCount] = useState(3);
  const [goalItemSearch, setGoalItemSearch] = useState('');
  const [goalItemId, setGoalItemId] = useState('');
  const [goalItemCount, setGoalItemCount] = useState(2);
  const [loadoutOpId, setLoadoutOpId] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  useEffect(() => {
    if (!open) return;
    setStore(loadCustomChallengeStore());
    Promise.all(['chess', 'items', 'bonds', 'bosses', 'backups', 'bands', 'stages'].map((k) => loadData(k)))
      .then(() => setReady(true))
      .catch(() => setReady(true));
  }, [open]);

  const gameData = useMemo(() => (ready ? {
    chess: data.get('chess') || {},
    items: data.get('items') || {},
    bonds: data.get('bonds') || {},
    bosses: data.get('bosses') || {},
    backups: data.get('backups') || {},
    bands: data.get('bands') || {},
    stages: data.get('stages') || {},
  } : null), [ready]);

  const selected = useMemo(
    () => store.items.find((c) => c.id === store.selectedId) || store.items[0] || null,
    [store],
  );

  const bondList = useMemo(() => Object.entries(gameData?.bonds || {})
    .filter(([, b]) => b && b.name)
    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0])), [gameData]);

  const stackBondList = useMemo(() => bondList.filter(([, b]) => !b.noStack), [bondList]);

  const bandList = useMemo(() => Object.entries(gameData?.bands || {})
    .filter(([, b]) => b && b.name)
    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0])), [gameData]);

  const normalBosses = useMemo(() => Object.entries(gameData?.bosses || {})
    .filter(([, b]) => b && !b.hidden)
    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0])), [gameData]);
  const hiddenBosses = useMemo(() => Object.entries(gameData?.bosses || {})
    .filter(([, b]) => b && b.hidden)
    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0])), [gameData]);
  const stageList = useMemo(() => Object.entries(gameData?.stages || {})
    .filter(([id, st]) => st && !id.includes('escaped'))
    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0])), [gameData]);

  const [kitted, setKitted] = useState(() => loadoutStore.get().diyKitted);
  useEffect(() => loadoutStore.subscribe((s) => setKitted(s.diyKitted)), []);

  const forcedSlots = selected?.start?.forcedDiy?.slots;
  const filterChess = (qRaw) => {
    const q = qRaw.trim().toLowerCase();
    return Object.entries(gameData?.chess || {})
      .filter(([id, c]) => {
        if (!c) return false;
        // Skip retired/hidden duplicates (e.g. T5 hidden Ptilopsis alongside T4 Ptilopsis)
        if ((c.isHidden || c.visible === false) && !c.isDiy && (c.baseId || id) !== 'chess_char_1_15_a') return false;
        if (!q) return true;
        if (id.toLowerCase().includes(q) || (c.name || '').toLowerCase().includes(q)
          || (c.appellation || '').toLowerCase().includes(q)) return true;
        if (c.isDiy) {
          const baseId = c.baseId || id;
          const pick = forcedSlots?.[baseId];
          const unit = pick?.charId ? gameData?.backups?.units?.[pick.charId] : null;
          if ('diy'.includes(q) || 'custom'.includes(q) || t('自选').toLowerCase().includes(q) || `t${c.tier}`.includes(q)) return true;
          if (unit && ((unit.name || '').toLowerCase().includes(q) || (unit.appellation || '').toLowerCase().includes(q)
            || pick.charId.toLowerCase().includes(q))) return true;
        }
        return false;
      })
      .sort((a, b) => byName(chessDisplayName(a[0], gameData, forcedSlots), chessDisplayName(b[0], gameData, forcedSlots))
        || (a[1].isGolden ? 1 : 0) - (b[1].isGolden ? 1 : 0));
  };
  const chessChoices = useMemo(() => filterChess(chessSearch), [gameData, chessSearch, forcedSlots]);
  const goalOpChoices = useMemo(() => filterChess(goalOpSearch), [gameData, goalOpSearch, forcedSlots]);

  const filterCustom = (qRaw) => {
    if (!gameData?.backups) return [];
    const q = qRaw.trim().toLowerCase();
    const ids = [...new Set([
      ...diyPool(5, { data: gameData, kitted }),
      ...diyPool(6, { data: gameData, kitted }),
    ])];
    return ids
      .map((charId) => ({ charId, unit: gameData.backups.units?.[charId] || null }))
      .filter(({ charId, unit }) => {
        if (!q) return true;
        return charId.toLowerCase().includes(q)
          || (unit?.name || '').toLowerCase().includes(q)
          || (unit?.appellation || '').toLowerCase().includes(q)
          || 'custom'.includes(q) || 'diy'.includes(q) || t('自选').toLowerCase().includes(q);
      })
      .sort((a, b) => byName(a.unit?.name || a.charId, b.unit?.name || b.charId));
  };
  const customGiftChoices = useMemo(() => filterCustom(chessSearch), [gameData, kitted, chessSearch]);
  const goalCustomChoices = useMemo(() => filterCustom(goalOpSearch), [gameData, kitted, goalOpSearch]);

  const filterItems = (qRaw) => {
    const q = qRaw.trim().toLowerCase();
    return Object.entries(gameData?.items || {})
      .filter(([id, it]) => it && (!q || id.toLowerCase().includes(q) || (it.name || '').toLowerCase().includes(q)))
      .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0]) || (a[1].isGolden ? 1 : 0) - (b[1].isGolden ? 1 : 0));
  };
  const itemChoices = useMemo(() => filterItems(itemSearch), [gameData, itemSearch]);
  const goalItemChoices = useMemo(() => filterItems(goalItemSearch), [gameData, goalItemSearch]);

  useEffect(() => {
    if (!chessSearch.trim()) return;
    const valid = new Set(chessChoices.map(([id]) => id));
    for (const { charId } of customGiftChoices) {
      valid.add(`diy:${charId}:a`);
      valid.add(`diy:${charId}:b`);
    }
    if (!valid.has(pickChessId)) {
      const first = customGiftChoices[0] ? `diy:${customGiftChoices[0].charId}:a` : (chessChoices[0]?.[0] || '');
      if (first !== pickChessId) setPickChessId(first);
    }
  }, [chessSearch, chessChoices, customGiftChoices, pickChessId]);

  useEffect(() => {
    if (!itemSearch.trim()) return;
    const valid = new Set(itemChoices.map(([id]) => id));
    if (!valid.has(pickItemId)) {
      const first = itemChoices[0]?.[0] || '';
      if (first !== pickItemId) setPickItemId(first);
    }
  }, [itemSearch, itemChoices, pickItemId]);

  const diySlots = useMemo(() => (gameData ? diySlotList(gameData) : []), [gameData]);

  const updateSelected = (fn) => {
    if (!selected) return;
    const next = fn(structuredClone(selected));
    setStore((cur) => upsertCustomChallenge(cur, next, { bumpRev: true }));
  };

  const selectId = (id) => setStore((cur) => saveCustomChallengeStore({ ...cur, selectedId: id }));

  const onNew = () => setStore((cur) => createNewCustomChallenge(cur));

  const onDuplicate = () => {
    if (!selected) return;
    const copy = structuredClone(selected);
    copy.id = newCustomChallengeId(store.items);
    copy.rev = 1;
    copy.name = `${selected.name || selected.id} (Copy)`;
    setStore((cur) => upsertCustomChallenge(cur, copy, { bumpRev: false }));
  };

  const onDelete = async () => {
    if (!selected) return;
    const ok = await confirmDialog({
      title: t('删除自定义挑战'),
      text: t('确定删除「{name}」及其尝试记录吗？', { name: selected.name || selected.id }),
      okText: t('删除'),
    });
    if (ok) setStore((cur) => deleteCustomChallenge(cur, selected.id));
  };

  const onImport = () => {
    const res = importChallengesJson(importText, gameData, store);
    if (!res.ok) { toast(res.error, 'error'); return; }
    setStore(res.store);
    setImportOpen(false);
    setImportText('');
    toast(t('已导入 {n} 个挑战', { n: res.count }), 'success');
  };

  const onPlay = async () => {
    if (!selected || busy) return;
    const checked = validateCustomChallenge(selected, gameData);
    if (!checked.ok) { toast(checked.error, 'error'); return; }
    setBusy(true);
    try {
      await net.request('room.create', {
        mode: 'solo',
        difficulty: checked.challenge.start.difficulty || 'NORMAL',
        customChallenge: checked.challenge,
      });
      onClose?.();
    } catch (e) {
      toast(e?.message || t('无法创建挑战房间'), 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!goalOpSearch.trim()) return;
    const valid = new Set(goalOpChoices.map(([id]) => id));
    for (const { charId } of goalCustomChoices) {
      valid.add(`diy:${charId}:a`);
      valid.add(`diy:${charId}:b`);
    }
    if (!valid.has(goalOpId)) {
      const first = goalCustomChoices[0] ? `diy:${goalCustomChoices[0].charId}:a` : (goalOpChoices[0]?.[0] || '');
      if (first !== goalOpId) setGoalOpId(first);
    }
  }, [goalOpSearch, goalOpChoices, goalCustomChoices, goalOpId]);

  useEffect(() => {
    if (!goalItemSearch.trim()) return;
    const valid = new Set(goalItemChoices.map(([id]) => id));
    if (!valid.has(goalItemId)) {
      const first = goalItemChoices[0]?.[0] || '';
      if (first !== goalItemId) setGoalItemId(first);
    }
  }, [goalItemSearch, goalItemChoices, goalItemId]);

  const resolveDiyPickToChessId = (val, mutateChallenge) => {
    if (!val.startsWith('diy:')) return val;
    const [, charId, form] = val.split(':');
    const fd = mutateChallenge.start.forcedDiy;
    const isBanned = (sl) => (fd.banTier5 && sl.tier === 5) || (fd.banTier6 && sl.tier === 6);
    const existing = diySlots.find((sl) => !isBanned(sl) && fd.slots[sl.slotId]?.charId === charId);
    if (existing) return form === 'b' ? existing.goldenId : existing.slotId;
    const freeSlot = diySlots.find((sl) => !isBanned(sl) && !fd.slots[sl.slotId]
      && diyPool(sl.tier, { data: gameData, kitted }).includes(charId));
    if (!freeSlot) return null;
    fd.slots[freeSlot.slotId] = defaultPick(charId, freeSlot.slotId, gameData);
    return form === 'b' ? freeSlot.goldenId : freeSlot.slotId;
  };

  const onAddGiftChess = () => {
    if (!pickChessId || !selected) return;
    let failed = false;
    updateSelected((c) => {
      const targetId = resolveDiyPickToChessId(pickChessId, c);
      if (!targetId) { failed = true; return c; }
      c.start.giftChess.push({ id: targetId, count: pickChessCount });
      return c;
    });
    if (failed) toast(t('没有可用的空自选槽位（请先清空或解除禁用）'), 'error');
  };

  const onAddGoalOpCopy = () => {
    if (!goalOpId || !selected) return;
    let failed = false;
    updateSelected((c) => {
      const targetId = resolveDiyPickToChessId(goalOpId, c);
      if (!targetId) { failed = true; return c; }
      c.goals.minOperatorCopies ||= [];
      c.goals.minOperatorCopies.push({ id: targetId, count: goalOpCount });
      return c;
    });
    if (failed) toast(t('没有可用的空自选槽位（请先清空或解除禁用）'), 'error');
  };

  const attempts = selected ? (store.attempts[selected.id] || []) : [];
  const streak = streakStats(attempts);
  const validation = selected && gameData ? validateCustomChallenge(selected, gameData) : { ok: true };

  return html`<${Modal} open=${open} onClose=${onClose} title=${t('自定义挑战编辑器')} micro="CHALLENGE EDITOR" width="12.5rem">
    <div class="ced" data-testid="challenge-editor">
      <aside class="ced-side">
        <div class="ced-side__actions">
          <${Button} size="sm" onClick=${onNew}>+ ${t('新建')}<//>
          <${Button} size="sm" variant="ghost" onClick=${() => setImportOpen((v) => !v)}>${t('导入')}<//>
          <${Button} size="sm" variant="ghost" disabled=${!store.items.length} onClick=${() => downloadText('custom-challenges.json', exportAllChallengesJson(store.items))}>${t('全部导出')}<//>
        </div>
        ${importOpen ? html`<div class="ced-import">
          <textarea rows="4" placeholder=${t('粘贴挑战 JSON…')} value=${importText} onInput=${(e) => setImportText(e.target.value)}></textarea>
          <div class="ced-row"><${Button} size="sm" onClick=${onImport}>${t('确认导入')}<//><${Button} size="sm" variant="ghost" onClick=${() => setImportOpen(false)}>${t('取消')}<//></div>
        </div>` : null}
        <ul class="ced-list">
          ${store.items.map((ch) => {
            const st = streakStats(store.attempts[ch.id] || []);
            const active = selected?.id === ch.id;
            return html`<li key=${ch.id}>
              <button type="button" class=${`ced-item${active ? ' is-active' : ''}`} onClick=${() => selectId(ch.id)}>
                <b class="ced-item__name">${ch.name || ch.id}</b>
                <small class="ced-item__meta num">${st.wins}/${st.total} · ${t('连胜')} ${st.longestStreak}${st.longestStreak >= 3 ? ' ✓' : ''}</small>
              </button>
            </li>`;
          })}
          ${!store.items.length ? html`<li class="ced-empty">${t('还没有自定义挑战，点击「新建」开始。')}</li>` : null}
        </ul>
      </aside>

      <div class="ced-main">
        ${!selected ? html`<p class="ced-empty">${t('请选择或新建一个挑战。')}</p>` : html`
          <div class="ced-head">
            <div class="ced-head__meta">
              <input class="ced-input" type="text" maxlength="80" placeholder=${t('挑战名称')} value=${selected.name}
                onInput=${(e) => updateSelected((c) => { c.name = e.target.value; return c; })} />
              <textarea class="ced-input" rows="2" maxlength="1000" placeholder=${t('挑战说明（可选）')} value=${selected.description}
                onInput=${(e) => updateSelected((c) => { c.description = e.target.value; return c; })}></textarea>
            </div>
            <div class="ced-head__btns">
              <${Button} size="sm" disabled=${busy || !validation.ok} onClick=${onPlay}>${t('开始挑战')}<//>
              <${Button} size="sm" variant="ghost" onClick=${() => downloadText(`${selected.id}.json`, exportChallengeJson(selected))}>${t('导出 JSON')}<//>
              <${Button} size="sm" variant="ghost" onClick=${onDuplicate}>${t('复制')}<//>
              <${Button} size="sm" variant="ghost" onClick=${onDelete}>${t('删除')}<//>
            </div>
          </div>
          ${!validation.ok ? html`<p class="ced-err">${validation.error}</p>` : null}

          <div class="ced-tabs">
            <button type="button" class=${tab === 'start' ? 'is-on' : ''} onClick=${() => setTab('start')}>${t('开局与赠礼')}</button>
            <button type="button" class=${tab === 'goals' ? 'is-on' : ''} onClick=${() => setTab('goals')}>${t('结束与目标')}</button>
            <button type="button" class=${tab === 'history' ? 'is-on' : ''} onClick=${() => setTab('history')}>${t('尝试记录')} (${attempts.length})</button>
          </div>

          ${tab === 'start' ? html`<div class="ced-body">
            <div class="ced-grid2">
              <label>${t('难度')}
                <select value=${selected.start.difficulty || ''} onChange=${(e) => updateSelected((c) => { c.start.difficulty = e.target.value || null; return c; })}>
                  <option value="">${t('玩家自选')}</option>
                  ${DIFFICULTIES.map((d) => html`<option key=${d} value=${d}>${d}</option>`)}
                </select>
              </label>
              <label>${t('起始回合 (1–15)')}
                <input type="number" min="1" max="15" value=${selected.start.startRound}
                  onInput=${(e) => updateSelected((c) => { c.start.startRound = Math.max(1, Math.min(15, Number(e.target.value) || 1)); return c; })} />
              </label>
              <label>${t('起始调度中心等级 (1–6)')}
                <input type="number" min="1" max="6" value=${selected.start.startShopLevel ?? 1}
                  onInput=${(e) => updateSelected((c) => { c.start.startShopLevel = Math.max(1, Math.min(6, Number(e.target.value) || 1)); return c; })} />
              </label>
              <label>${t('强制指挥官')}
                <select value=${selected.start.forcedBandId || ''} onChange=${(e) => updateSelected((c) => { c.start.forcedBandId = e.target.value || null; return c; })}>
                  <option value="">${t('玩家自选')}</option>
                  ${bandList.map(([id, b]) => html`<option key=${id} value=${id}>${b.name || id} (${id})</option>`)}
                </select>
              </label>
              <label>${t('强制战场')}
                <select value=${selected.start.stageId || ''} onChange=${(e) => updateSelected((c) => { c.start.stageId = e.target.value || null; return c; })}>
                  <option value="">${t('随机')}</option>
                  ${stageList.map(([id, st]) => html`<option key=${id} value=${id}>${st.name || id} (${id})</option>`)}
                </select>
              </label>
              <label>${t('最终领袖')}
                <select value=${selected.start.bossId || ''} onChange=${(e) => updateSelected((c) => { c.start.bossId = e.target.value || null; return c; })}>
                  <option value="">${t('随机')}</option>
                  ${normalBosses.map(([id, b]) => html`<option key=${id} value=${id}>${b.name || id} (${id})</option>`)}
                </select>
              </label>
              <label>${t('隐秘核心领袖')}
                <select value=${selected.start.hiddenBossId || ''} onChange=${(e) => updateSelected((c) => { c.start.hiddenBossId = e.target.value || null; return c; })}>
                  <option value="">${t('随机')}</option>
                  ${hiddenBosses.map(([id, b]) => html`<option key=${id} value=${id}>${b.name || id} (${id})</option>`)}
                </select>
              </label>
              <label>${t('赠送初始资金')}
                <input type="number" min="0" max="10000" value=${selected.start.giftFunds}
                  onInput=${(e) => updateSelected((c) => { c.start.giftFunds = Math.max(0, Math.min(10000, Number(e.target.value) || 0)); return c; })} />
              </label>
              <label>${t('覆盖首回合资金 (:= X)')}
                <input type="number" min="0" max="10000" placeholder="—" value=${selected.start.overrideFunds ?? ''}
                  onInput=${(e) => updateSelected((c) => { c.start.overrideFunds = e.target.value === '' ? null : Math.max(0, Math.min(10000, Number(e.target.value) || 0)); return c; })} />
              </label>
            </div>

            <div class="ced-row">
              <label><input type="checkbox" checked=${selected.start.banBuy === true}
                onChange=${(e) => updateSelected((c) => { c.start.banBuy = e.target.checked; return c; })} /> ${t('禁止购买')}</label>
              <label><input type="checkbox" checked=${selected.start.banSell === true}
                onChange=${(e) => updateSelected((c) => { c.start.banSell = e.target.checked; return c; })} /> ${t('禁止出售')}</label>
            </div>

            <div class="ced-sec">
              <h4>${t('盟约限制（必禁 / 必不禁）')}</h4>
              <div class="ced-chips">
                ${bondList.map(([id, b]) => {
                  const banned = selected.start.bannedAlliances.includes(id);
                  const unbanned = selected.start.unbannedAlliances.includes(id);
                  const stateTxt = banned ? t('禁') : unbanned ? t('不禁') : '';
                  const cycle = () => updateSelected((c) => {
                    c.start.bannedAlliances = c.start.bannedAlliances.filter((x) => x !== id);
                    c.start.unbannedAlliances = c.start.unbannedAlliances.filter((x) => x !== id);
                    if (!banned && !unbanned) c.start.bannedAlliances.push(id);
                    else if (banned) c.start.unbannedAlliances.push(id);
                    return c;
                  });
                  return html`<button key=${id} type="button" class=${`ced-chip${banned ? ' is-ban' : unbanned ? ' is-keep' : ''}`} onClick=${cycle}>
                    ${b.name}${stateTxt ? ` [${stateTxt}]` : ''}
                  </button>`;
                })}
              </div>
            </div>

            <div class="ced-sec">
              <h4>${t('赠送干员（含精英 / 指挥官 / 自选槽位）')}</h4>
              <div class="ced-row">
                <input type="text" placeholder=${t('搜索干员…')} value=${chessSearch} onInput=${(e) => setChessSearch(e.target.value)} />
                <select value=${pickChessId} onChange=${(e) => setPickChessId(e.target.value)}>
                  <option value="">${t('选择干员…')}</option>
                  ${customGiftChoices.length ? html`<optgroup label=${t('自选干员（自动填入槽位）')}>
                    ${customGiftChoices.map(({ charId, unit }) => {
                      const nm = unit?.name || charId;
                      return html`<option key=${`diy:${charId}:a`} value=${`diy:${charId}:a`}>${nm} [${t('自选')}]</option>
                        <option key=${`diy:${charId}:b`} value=${`diy:${charId}:b`}>${nm} ★ [${t('自选')}]</option>`;
                    })}
                  </optgroup>` : null}
                  ${chessChoices.map(([id, c]) => html`<option key=${id} value=${id}>${chessDisplayName(id, gameData, forcedSlots)} (T${c.tier || '?'})</option>`)}
                </select>
                <input type="number" min="1" max="20" style="width:4em" value=${pickChessCount} onInput=${(e) => setPickChessCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!pickChessId} onClick=${onAddGiftChess}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${selected.start.giftChess.map((g, i) => html`<li key=${i}>${chessDisplayName(g.id, gameData, forcedSlots)} ×${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.start.giftChess.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>
            </div>

            <div class="ced-sec">
              <h4>${t('赠送装备（含精英 / 指挥官专属）')}</h4>
              <div class="ced-row">
                <input type="text" placeholder=${t('搜索装备…')} value=${itemSearch} onInput=${(e) => setItemSearch(e.target.value)} />
                <select value=${pickItemId} onChange=${(e) => setPickItemId(e.target.value)}>
                  <option value="">${t('选择装备…')}</option>
                  ${itemChoices.map(([id, it]) => html`<option key=${id} value=${id}>${it.name || id}${it.isGolden ? ' ★' : ''} (${id})</option>`)}
                </select>
                <input type="number" min="1" max="20" style="width:4em" value=${pickItemCount} onInput=${(e) => setPickItemCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!pickItemId} onClick=${() => updateSelected((c) => { c.start.giftItems.push({ id: pickItemId, count: pickItemCount }); return c; })}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${selected.start.giftItems.map((g, i) => html`<li key=${i}>${gameData?.items?.[g.id]?.name || g.id} ×${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.start.giftItems.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>
            </div>

            <div class="ced-sec">
              <h4>${t('赠送盟约叠层')}</h4>
              <div class="ced-row">
                <select value=${pickStackBond} onChange=${(e) => setPickStackBond(e.target.value)}>
                  <option value="">${t('选择盟约…')}</option>
                  ${stackBondList.map(([id, b]) => html`<option key=${id} value=${id}>${b.name} (${id})</option>`)}
                </select>
                <input type="number" min="1" max="999" style="width:5em" value=${pickStackCount} onInput=${(e) => setPickStackCount(Math.max(1, Math.min(999, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!pickStackBond} onClick=${() => updateSelected((c) => { c.start.giftStacks.push({ bondId: pickStackBond, count: pickStackCount }); return c; })}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${selected.start.giftStacks.map((g, i) => html`<li key=${i}>${gameData?.bonds?.[g.bondId]?.name || g.bondId} +${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.start.giftStacks.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>
            </div>

            <div class="ced-sec">
              <h4>${t('强制自选编队（含禁用 5/6 阶槽位）')}</h4>
              <div class="ced-row">
                <label><input type="checkbox" checked=${selected.start.forcedDiy.banTier5}
                  onChange=${(e) => updateSelected((c) => { c.start.forcedDiy.banTier5 = e.target.checked; return c; })} /> ${t('禁用 5 阶自选')}</label>
                <label><input type="checkbox" checked=${selected.start.forcedDiy.banTier6}
                  onChange=${(e) => updateSelected((c) => { c.start.forcedDiy.banTier6 = e.target.checked; return c; })} /> ${t('禁用 6 阶自选')}</label>
              </div>
              <div class="ced-grid2">
                ${diySlots.map((sl) => {
                  const cur = selected.start.forcedDiy.slots[sl.slotId] || null;
                  const slotOps = gameData
                    ? pickOptions(sl.slotId, selected.start.forcedDiy.slots, gameData, kitted)
                      .sort((a, b) => byName(a.unit?.name || a.charId, b.unit?.name || b.charId))
                    : [];
                  const ch = cur && gameData ? pickChoices(cur.charId, sl.slotId, gameData) : null;
                  return html`<div key=${sl.slotId} class="ced-slot">
                    <span>T${sl.tier} (${sl.slotId})</span>
                    <select value=${cur?.charId || ''} onChange=${(e) => updateSelected((c) => {
                      const cid = e.target.value;
                      if (!cid) delete c.start.forcedDiy.slots[sl.slotId];
                      else c.start.forcedDiy.slots[sl.slotId] = defaultPick(cid, sl.slotId, gameData);
                      return c;
                    })}>
                      <option value="">${t('不强制')}</option>
                      ${slotOps.map((op) => html`<option key=${op.charId} value=${op.charId}>${op.unit?.name || op.charId}</option>`)}
                    </select>
                    ${cur ? html`<div class="ced-row">
                      <select disabled=${!!ch?.proto} value=${cur.skillIndex ?? 0} onChange=${(e) => updateSelected((c) => { c.start.forcedDiy.slots[sl.slotId].skillIndex = Number(e.target.value) || 0; return c; })}>
                        ${(ch?.skills || []).map((sk) => html`<option key=${sk.index} value=${sk.index}>${sk.normal?.name || `S${sk.index + 1}`}</option>`)}
                      </select>
                      <select disabled=${!!ch?.proto} value=${cur.uniEquipId || ''} onChange=${(e) => updateSelected((c) => { c.start.forcedDiy.slots[sl.slotId].uniEquipId = e.target.value || null; return c; })}>
                        <option value="">${t('无模组')}</option>
                        ${(ch?.modules || []).map((md) => html`<option key=${md.uniEquipId} value=${md.uniEquipId}>${md.rec?.name || md.uniEquipId}</option>`)}
                      </select>
                    </div>` : null}
                  </div>`;
                })}
              </div>
            </div>

            <div class="ced-sec">
              <h4>${t('强制干员技能 / 模组')}</h4>
              <div class="ced-row">
                <select value=${loadoutOpId} onChange=${(e) => setLoadoutOpId(e.target.value)}>
                  <option value="">${t('选择干员…')}</option>
                  ${Object.entries(gameData?.chess || {}).filter(([id, c]) => {
                    if (!c || c.isGolden || c.isDiy || c.visible === false || c.isHidden || (c.baseId && c.baseId !== id)) return false;
                    const opt = loadoutOptions(c, c.goldenId ? gameData.chess[c.goldenId] : null);
                    return opt.skills.length > 1 || opt.modules.length > 1;
                  })
                    .sort((a, b) => byName(a[1].name || a[0], b[1].name || b[0]))
                    .map(([id, c]) => html`<option key=${id} value=${id}>${c.name || id}</option>`)}
                </select>
                <${Button} size="sm" disabled=${!loadoutOpId} onClick=${() => updateSelected((c) => {
                  const rec = gameData?.chess?.[loadoutOpId];
                  const golden = rec?.goldenId ? gameData?.chess?.[rec.goldenId] : null;
                  const opt = rec ? loadoutOptions(rec, golden) : { skills: [0], defaultSkill: 0, modules: [], defaultModule: null };
                  c.start.forcedLoadouts[loadoutOpId] ||= {
                    skill: opt.defaultSkill ?? opt.skills[0] ?? 0,
                    ...(golden ? { module: opt.defaultModule ?? MODULE_NONE } : {}),
                  };
                  return c;
                })}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${Object.entries(selected.start.forcedLoadouts).map(([cid, lo]) => {
                  const rec = gameData?.chess?.[cid];
                  const golden = rec?.goldenId ? gameData?.chess?.[rec.goldenId] : null;
                  const opt = rec ? loadoutOptions(rec, golden) : { skills: [], modules: [] };
                  return html`<li key=${cid} class="ced-lo">
                    <b>${rec?.name || cid}</b>
                    <select value=${lo.skill ?? 0} onChange=${(e) => updateSelected((c) => { c.start.forcedLoadouts[cid].skill = Number(e.target.value) || 0; return c; })}>
                      ${opt.skills.map((si) => html`<option key=${si} value=${si}>${rec?.skills?.find((s) => s.index === si)?.name || `S${si + 1}`}</option>`)}
                    </select>
                    ${golden ? html`<select value=${lo.module ?? MODULE_NONE} onChange=${(e) => updateSelected((c) => { c.start.forcedLoadouts[cid].module = e.target.value || MODULE_NONE; return c; })}>
                      <option value=${MODULE_NONE}>${t('无模组')}</option>
                      ${(golden.modules || []).map((md) => html`<option key=${md.uniEquipId} value=${md.uniEquipId}>${md.name || md.uniEquipId}</option>`)}
                    </select>` : null}
                    <button type="button" onClick=${() => updateSelected((c) => { delete c.start.forcedLoadouts[cid]; return c; })}>×</button>
                  </li>`;
                })}
              </ul>
            </div>
          </div>` : tab === 'goals' ? html`<div class="ced-body">
            <div class="ced-sec">
              <h4>${t('挑战终止节点（必选）')}</h4>
              <div class="ced-row">
                <select value=${selected.endAt.kind} onChange=${(e) => updateSelected((c) => { c.endAt.kind = e.target.value; return c; })}>
                  <option value="battle">${t('第 X 回合战斗结束后')}</option>
                  <option value="prep">${t('进入第 X 回合整备时')}</option>
                </select>
                <input type="number" min="1" max="15" style="width:5em" value=${selected.endAt.round}
                  onInput=${(e) => updateSelected((c) => { c.endAt.round = Math.max(1, Math.min(15, Number(e.target.value) || 15)); return c; })} />
              </div>
            </div>

            <div class="ced-sec">
              <h4>${t('胜利条件（可选，全部满足即胜利）')}</h4>
              <div class="ced-grid2">
                <label><input type="checkbox" checked=${selected.goals.beatBoss}
                  onChange=${(e) => updateSelected((c) => { c.goals.beatBoss = e.target.checked; return c; })} /> ${t('击败最终领袖')}</label>
                <label><input type="checkbox" checked=${selected.goals.beatHiddenBoss}
                  onChange=${(e) => updateSelected((c) => { c.goals.beatHiddenBoss = e.target.checked; return c; })} /> ${t('击败隐秘核心')}</label>
                <label>${t('存活至第 X 回合整备')}
                  <input type="number" min="2" max="15" placeholder="—" value=${selected.goals.surviveToPrepRound ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.surviveToPrepRound = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('X 秒内击败最终领袖')}
                  <input type="number" min="1" max="3600" placeholder="—" value=${selected.goals.bossMaxSeconds ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.bossMaxSeconds = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('X 秒内击败隐秘核心')}
                  <input type="number" min="1" max="3600" placeholder="—" value=${selected.goals.hiddenBossMaxSeconds ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.hiddenBossMaxSeconds = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('累计漏怪 ≤ X')}
                  <input type="number" min="0" max="10000" placeholder="—" value=${selected.goals.maxLeaks ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.maxLeaks = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('累计获得资金 ≥ X')}
                  <input type="number" min="1" max="100000" placeholder="—" value=${selected.goals.minFundsGenerated ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.minFundsGenerated = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('累计手动刷新 ≥ X')}
                  <input type="number" min="1" max="10000" placeholder="—" value=${selected.goals.minManualRefreshes ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.minManualRefreshes = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('累计购买干员 ≥ X')}
                  <input type="number" min="1" max="10000" placeholder="—" value=${selected.goals.minOperatorPurchases ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.minOperatorPurchases = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('调度中心等级 ≥ X')}
                  <input type="number" min="1" max="6" placeholder="—" value=${selected.goals.minShopLevel ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.minShopLevel = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
                <label>${t('调度中心等级 ≤ X')}
                  <input type="number" min="1" max="6" placeholder="—" value=${selected.goals.maxShopLevel ?? ''}
                    onInput=${(e) => updateSelected((c) => { c.goals.maxShopLevel = e.target.value === '' ? null : Number(e.target.value); return c; })} />
                </label>
              </div>
              <div class="ced-row" style="margin-top:.1rem">
                <select value=${goalStackBond} onChange=${(e) => setGoalStackBond(e.target.value)}>
                  <option value="">${t('盟约叠层目标…')}</option>
                  ${stackBondList.map(([id, b]) => html`<option key=${id} value=${id}>${b.name} (${id})</option>`)}
                </select>
                <input type="number" min="1" max="999" style="width:5em" value=${goalStackCount} onInput=${(e) => setGoalStackCount(Math.max(1, Math.min(999, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!goalStackBond} onClick=${() => updateSelected((c) => { c.goals.stacks.push({ bondId: goalStackBond, count: goalStackCount }); return c; })}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${selected.goals.stacks.map((g, i) => html`<li key=${i}>${gameData?.bonds?.[g.bondId]?.name || g.bondId} ≥ ${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.goals.stacks.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>

              <div class="ced-row" style="margin-top:.1rem">
                <input type="text" placeholder=${t('搜索干员…')} value=${goalOpSearch} onInput=${(e) => setGoalOpSearch(e.target.value)} />
                <select value=${goalOpId} onChange=${(e) => setGoalOpId(e.target.value)}>
                  <option value="">${t('累计获得干员份数目标…')}</option>
                  ${goalCustomChoices.length ? html`<optgroup label=${t('自选干员（自动填入槽位）')}>
                    ${goalCustomChoices.map(({ charId, unit }) => {
                      const nm = unit?.name || charId;
                      return html`<option key=${`diy:${charId}:a`} value=${`diy:${charId}:a`}>${nm} [${t('自选')}]</option>
                        <option key=${`diy:${charId}:b`} value=${`diy:${charId}:b`}>${nm} ★ [${t('自选')}]</option>`;
                    })}
                  </optgroup>` : null}
                  ${goalOpChoices.map(([id, c]) => html`<option key=${id} value=${id}>${chessDisplayName(id, gameData, forcedSlots)} (T${c.tier || '?'})</option>`)}
                </select>
                <input type="number" min="1" max="99" style="width:4em" value=${goalOpCount} onInput=${(e) => setGoalOpCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!goalOpId} onClick=${onAddGoalOpCopy}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${(selected.goals.minOperatorCopies || []).map((g, i) => html`<li key=${i}>${chessDisplayName(g.id, gameData, forcedSlots)} ≥ ${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.goals.minOperatorCopies.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>

              <div class="ced-row" style="margin-top:.1rem">
                <input type="text" placeholder=${t('搜索装备…')} value=${goalItemSearch} onInput=${(e) => setGoalItemSearch(e.target.value)} />
                <select value=${goalItemId} onChange=${(e) => setGoalItemId(e.target.value)}>
                  <option value="">${t('累计获得装备份数目标…')}</option>
                  ${goalItemChoices.map(([id, it]) => html`<option key=${id} value=${id}>${it.name || id}${it.isGolden ? ' ★' : ''} (T${it.tier || '?'})</option>`)}
                </select>
                <input type="number" min="1" max="99" style="width:4em" value=${goalItemCount} onInput=${(e) => setGoalItemCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
                <${Button} size="sm" disabled=${!goalItemId} onClick=${() => updateSelected((c) => {
                  c.goals.minItemCopies ||= [];
                  c.goals.minItemCopies.push({ id: goalItemId, count: goalItemCount });
                  return c;
                })}>${t('添加')}<//>
              </div>
              <ul class="ced-tags">
                ${(selected.goals.minItemCopies || []).map((g, i) => html`<li key=${i}>${gameData?.items?.[g.id]?.name || g.id}${gameData?.items?.[g.id]?.isGolden ? ' ★' : ''} ≥ ${g.count}
                  <button type="button" onClick=${() => updateSelected((c) => { c.goals.minItemCopies.splice(i, 1); return c; })}>×</button></li>`)}
              </ul>
            </div>
          </div>` : html`<div class="ced-body">
            <div class="ced-stats">
              <span>${t('尝试次数')}: <b class="num">${streak.total}</b></span>
              <span>${t('通关次数')}: <b class="num">${streak.wins}</b></span>
              <span>${t('当前连胜')}: <b class="num">${streak.currentStreak}</b></span>
              <span>${t('最长连胜')}: <b class="num">${streak.longestStreak}${streak.longestStreak >= 3 ? ' ✓' : ''}</b></span>
            </div>
            <ul class="ced-history">
              ${[...attempts].reverse().map((a, i) => html`<li key=${i} class=${a.victory ? 'is-win' : 'is-lose'}>
                <b>${a.victory ? t('胜利') : t('未完成')}</b>
                <span class="num">${new Date(a.at).toLocaleString()} · R${a.roundsPassed} · v${a.rev}</span>
                <small>${(a.checks || []).map((ck) => `${ck.ok ? '✓' : '✗'} ${formatGoalCheck(ck, gameData?.bonds, gameData)}`).join(' · ')}</small>
              </li>`)}
              ${!attempts.length ? html`<li class="ced-empty">${t('还没有尝试记录，点击「开始挑战」试玩一次。')}</li>` : null}
            </ul>
          </div>`}
        `}
      </div>
    </div>
  <//>`;
}

/** Lobby plate for the Custom Challenge Editor; hidden unless `settings.challengeEditor` is enabled. */
export function ChallengeEditorPlate({ onOpen }) {
  const s = useSettings();
  if (!s.challengeEditor) return null;
  return html`<button type="button" class="hub-plate hub-plate--challenge-editor" data-testid="challenge-editor-plate" onClick=${() => onOpen?.()} title=${t('自定义挑战编辑器')}>
    <span class="hub-plate__glyph"><${Icon} name="sliders" /></span>
    <span class="hub-plate__label">${t('挑战编辑')}</span>
  </button>`;
}
