// Custom Lobby Modifications in the room (shared/rules.js): the bottom pill's rules button counts the rules in force and its
// tooltip lists them and how a result will be labelled ("WITH CHEATS" for a cheat, "seeded" for a chosen map or chosen
// bans); it opens the dialog (the host edits, the others read), grouped by category:
//   作弊 (cheats)          +2 Deployment Limit, +2 Funds, untimed (co-op only)
//   盟约模组 (modules)      拉特兰 A / B, 维多利亚 A / C — A is the original effect
//   盟约调整 (rebalanced)   塑心 also in 迅捷 and 助力; 煌 in 凯瑟琳's shop slot
//   减少随机 (seeded)       the map (or random) and up to the difficulty's count of core / add-on bans (the rest random)
// Every change is one room.setRules partial update. Names of operators and alliances come from the game data (each
// language's official name). A room searching for teammates plays the original game (the server refuses rules then).

import { useEffect, useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Button, Modal, Icon, Tooltip, Tabs } from './components.js';
import { BondGlyph, RichText, UnitThumb } from './gameComponents.js';
import { data, useData } from '../data.js';
import { DEFAULT_RULES, RULE_EXTRA_DEPLOY, RULE_EXTRA_FUNDS, RULE_BIG_STACK_CAP, BOSS_HIT_LIMIT, modeIdFor } from '../../../shared/constants.js';
import { rulesInForce, ruleLabels, ruleOf, RULES, ruleRisk, tagParent, normalizeRules } from '../../../shared/rules.js';
import { loadPref, savePref } from '../store.js';
import { VIRTUOSA, BLAZE, CC, ISO_PLUS, LATERANO_B_TEXT, LATERANO_B_LIST, VICTORIA_B_TEXT, VICTORIA_C_TEXT, TOXIC_WASTE_NAME } from '../../../shared/ruleData.js';
import { t } from '../../../shared/i18n.js';
import { AWARDABLE, AWARD_CONDITIONS, AWARD_EVENTS, isAwardable } from '../../../shared/autoAward.js';
import { MODZ } from '../../../shared/modZ.js';
import { attrRows } from './loadoutModel.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');
const chessName = (id, fallback) => data.lookup('chess', id)?.name || fallback;
const bondName = (id) => data.lookup('bonds', id)?.name || id;
const bandName = (id) => data.lookup('bands', id)?.name || id;
const opName = (charId) => data.get('backups')?.units?.[charId]?.name || charId;
/** "Typhon Z": a Mod Z / W by its operator's name and kind. */
const modZShort = (id) => { const m = MODZ.find((x) => x.id === id); return m ? `${opName(m.charId)} ${m.kind}` : id; };
/** The Damazti Isomorph's own name (the room's records may say "+"). */
const isoName = () => data.lookupBase('items', ISO_PLUS.morphIds[0])?.name || ISO_PLUS.morphIds[0];
/** "item → Alliance" for each pair a level adds (GitHub #134). */
const isoPairs = (pairs) => Object.entries(pairs).map(([base, b]) => `${data.lookupBase('items', `${base}_a`)?.name || base} → ${bondName(b)}`).join(t('、'));

/** The Damazti Isomorph+ cheat (GitHub #134): off / + / ++, and what the chosen level adds. */
function IsoPlusChoice({ rules, editable, onSet }) {
  const v = rules.isoPlus;
  const labels = { off: t('关'), plus: `${isoName()}+`, plusplus: `${isoName()}++` };
  const desc = v === 'off' ? t('选择+或++查看列表：与{name}一同装备时，更多名字像某个盟约的装备（如天师的鼎→炎）也会让携带者成为该盟约的成员；++比+多一件', { name: isoName() })
    : t('与{name}一同装备时，以下装备也使携带者视为对应盟约成员：{list}', { name: isoName(), list: isoPairs({ ...ISO_PLUS.plus, ...(v === 'plusplus' ? ISO_PLUS.plusplus : {}) }) });
  return html`<div class="rules-row">
    <div class="rules-mod">
      <b>${isoName()}</b>
      <div class="rules-seg" role="radiogroup" aria-label=${isoName()}>
        ${['off', 'plus', 'plusplus'].map((o) => html`<button key=${o} type="button" role="radio" aria-checked=${v === o ? 'true' : 'false'}
          class=${cx('rules-seg__opt', v === o && 'is-active')} data-rule="isoPlus" data-value=${o} disabled=${!editable}
          onClick=${() => onSet({ isoPlus: o })}>${labels[o]}</button>`)}
      </div>
    </div>
    <p class="rules-row__desc">${desc}</p>
  </div>`;
}

/** The short label of a rule in force (the strip, the result screen). */
export function ruleLabel(key, rules) {
  const v = rules?.[key];
  switch (key) {
    case 'extraDeploy': return t('部署上限 +{n}', { n: RULE_EXTRA_DEPLOY });
    case 'extraFunds': return t('每回合资金 +{n}', { n: RULE_EXTRA_FUNDS });
    case 'bigStacks': return t('盟约层数上限 {n}', { n: RULE_BIG_STACK_CAP });
    case 'noHitLimit': return t('取消领袖单次伤害上限');
    case 'untimed': return t('行动阶段不限时');
    case 'doubleLp': return t('初始目标生命翻倍');
    case 'tierStart': return t('开局获得各阶干员');
    case 'boosterPack': return t('开局获得补充包');
    case 'itemBoosterPack': return t('开局获得装备补充包');
    case 'transmitterPlus': return t('信标+');
    case 'modZ': return t('Z型模组：{list}', { list: (v || []).map(modZShort).join(t('、')) });
    case 'isoPlus': return `${isoName()}${v === 'plusplus' ? '++' : '+'}`;
    case 'lateranoMod': return t('{bond}模组 {m}', { bond: bondName('lateranoShip'), m: v });
    case 'victoriaMod': return t('{bond}模组 {m}', { bond: bondName('victoriaShip'), m: v });
    case 'virtuosaBonds': return t('{name}加入{a}与{b}', { name: chessName(VIRTUOSA.ids[0], VIRTUOSA.ids[0]), a: bondName('swiftShip'), b: bondName('deputShip') });
    case 'autoAward': return t('自动授予无影响的风险标签');
    case 'blaze': return t('{name}代替{old}', { name: data.get('backups')?.units?.[BLAZE.charId]?.name || BLAZE.charId, old: (data.lookupBase('chess', BLAZE.slot.a)?.name || BLAZE.slot.a) });
    case 'stage': return t('指定战场：{name}', { name: data.lookup('stages', v)?.name || v });
    case 'bans': return t('指定禁用盟约：{list}', { list: (v || []).map(bondName).join(t('、')) });
    default: return ruleOf(key)?.type === 'level' ? riskText(key, v).short : key;
  }
}

/**
 * The rules in force as chips, in RULES order: the result screen's list and the in-game 本局信息 tab's (GitHub #86). A Risk
 * tag's chip carries its effects (every level in force) as its tooltip.
 * @param {{ rules: any }} props
 */
export function RulesChips({ rules, awarded = null }) {
  const auto = awarded && typeof awarded === 'object' ? Object.entries(awarded).filter(([k, v]) => ruleOf(k) && v > 0) : [];
  return html`<ul class="rules-chips">${rulesInForce(rules).map((k) => {
    const r = ruleOf(k);
    const tip = r.type === 'level' ? levelsInForce(r, rules[k]).map((l) => riskText(k, l).full).join('\n') : undefined;
    return html`<li key=${k} class=${`rules-chip rules-chip--${r.category}`} title=${tip}>${ruleLabel(k, rules)}</li>`;
  })}${auto.map(([k, v]) => html`<li key=${`auto:${k}`} class="rules-chip rules-chip--risk rules-chip--auto"
      title=${`${t('自动授予：本局中此标签不会产生任何影响')}\n${riskText(k, v).full}`}><span class="rules-chip__auto" aria-label=${t('自动授予')}>AUTO</span>${riskText(k, v).short}</li>`)}</ul>`;
}

/** The Alliance each event names. */
const EVENT_BOND = { investor: 'investShip', swift: 'swiftShip', foresight: 'visiShip' };
/** One broken condition's line in the "why not" panel: what happened (its round first), as AWARD_EVENTS says it. */
function awardNoteLine(b) {
  const name = b.id ? (b.id.startsWith('band_') ? bandName(b.id) : chessName(b.id, b.id)) : '';
  const when = Number.isInteger(b.r) && b.r > 0 ? t('第{r}回合：', { r: b.r }) : '';
  const text = AWARD_EVENTS[b.c]
    ? t(AWARD_EVENTS[b.c], { name, bond: EVENT_BOND[b.c] ? bondName(EVENT_BOND[b.c]) : '', item: t(TOXIC_WASTE_NAME) })
    : AWARD_CONDITIONS[b.c] ? t(AWARD_CONDITIONS[b.c]) : b.c;
  // no round in front: the sentence starts the line (English and Korean lines start in lowercase after "Round N: ")
  const line = when ? text : text.charAt(0).toUpperCase() + text.slice(1);
  return html`<li key=${b.c}>${when ? html`<span class="rules-why__at">${when}</span>` : null}${line}</li>`;
}

/**
 * (GitHub #125) Why the autoAward rule didn't award the other tags: a button that opens a panel, closed by default (the
 * end screen; Fish 2026-11-19). `notes`: shared/autoAward.js awardNotes. Nothing when there are none.
 * @param {{ notes: Array<{ key: string, level: number, ai: boolean, broken: Array<{ c: string, r: number|null, id?: string }> }> | null }} props
 */
/**
 * The panel's rows: levels of one tag with the same reasons share a row ("Barge 1 · Barge 2"), so two identical lines
 * don't read as two different reasons (the 2026-11-19 blind read asked what told them apart).
 * @param {Array<{ key: string, level: number, ai?: boolean, broken: Array<{ c: string }> }>} notes
 */
export function groupNotes(notes) {
  const out = [];
  for (const n of notes) {
    const prev = out.at(-1);
    if (prev && prev.key === n.key && !!prev.ai === !!n.ai && JSON.stringify(prev.broken) === JSON.stringify(n.broken)) prev.levels.push(n.level);
    else out.push({ ...n, levels: [n.level] });
  }
  return out;
}

export function AwardNotesButton({ notes }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(notes) || !notes.length) return null;
  return html`<button type="button" class="rules-why__open" data-testid="award-notes-open" aria-haspopup="dialog" onClick=${() => setOpen(true)}>
      <${Icon} name="info" />${t('为什么没有自动授予其他标签？')}</button>
    ${open ? html`<${Modal} open=${true} class="rules-why" micro="AUTO-AWARD" title=${t('未自动授予的标签')} width="min(34rem, 96vw)" onClose=${() => setOpen(false)}>
      <p class="rules-why__intro">${t('风险标签只有在不可能改变本局时才会自动授予。下面这些标签本可以改变本局，所以只有房间选了它们才计入风险。')}</p>
      <ul class="rules-why__list">${groupNotes(notes).map((n) => html`<li key=${`${n.key}:${n.level}`} class="rules-why__tag">
        <b>${n.levels.map((l) => `${riskText(n.key, l).short} (${t('风险 {n}', { n: ruleRisk(n.key, l) })})`).join(' · ')}</b>
        <ul>${n.broken.map(awardNoteLine)}${n.ai ? html`<li key="ai">${t('房间里有AI队友或托管：这个标签只在没有AI的房间里自动授予')}</li>` : null}</ul>
      </li>`)}</ul>
    <//>` : null}`;
}

/** The result-title suffix and watermark of `rules` (and the tags `awarded` by #125): `{ seeded, cheats, risk }`. */
export function ruleBadges(rules, awarded = null) {
  const l = ruleLabels(rules, awarded);
  return { seeded: l.seeded ? 'seeded' : null, cheats: l.cheats ? 'WITH CHEATS' : null, risk: l.risk };
}

const pct = (v) => Math.round(v * 100);
/** Last Line of Defense (GitHub #91: once per round, past the cap, so a round costs at most cap + n). */
function lastLineText() {
  const cap = data.get('config')?.lpCapPerRound ?? 10;
  return t('每回合自己的作战只要漏过敌人，结算时额外扣除{n}点目标生命（每回合一次，不论漏过几个；即使联防消灭了所有漏过的敌人也照扣；不计入每回合{cap}点的扣除上限，因此一回合最多扣除{max}点）', { n: CC.lastLineLp, cap, max: cap + CC.lastLineLp });
}
/**
 * The texts of SPA-CC Risk tag `key` at `level` (1 …): `short` (the grid tile, the strip) and `full` (the effects list).
 * Alliance and enemy names come from the data.
 */
export function riskText(key, level) {
  const out = riskTextOf(key, level);
  return balanceAlpha(key, level) ? { ...out, short: `${out.short} α` } : out;
}

/**
 * (Fish's balance update of 2026-11) the tag levels whose game it changed carry "α" after their name, so players see
 * which tags are new (Fish: "add α to the end of all tag names that were affected"). A level counts when what it puts
 * in force changed, its own effect or an included level's: every Famiglia level includes Cleaner 1 (fewer Silencers),
 * every Delegation level United 1 (a smaller sub-wave). Unchanged: Suffocation 1, Undying 1, Invincible Blade 1.
 */
const BALANCE_ALPHA = Object.freeze({
  ccSpRecovery: Object.freeze([2, 3]),
  ccVengeance: Object.freeze([2, 3]),
  ccFamiglia: Object.freeze(['cleaner', 'unending2', 'seasonal2', 'unending3', 'seasonal3']),
  ccPatriot: Object.freeze(['undying2', 'undying3']),
  ccDelegation: Object.freeze(['united1', 'united2', 'united3']),
});
export function balanceAlpha(key, level) {
  const list = BALANCE_ALPHA[key];
  if (!list) return false;
  return typeof list[0] === 'number' ? list.includes(level) : list.includes(nodeOf(key, level));
}

function riskTextOf(key, level) {
  const enemyName = (k) => data.lookup('enemies', k)?.name || k;
  switch (key) {
    case 'ccInvestorBench': return level >= 2
      ? { short: t('目标：投资人 {n}', { n: level }), full: t('{list}的获得时效果改为售出时触发（因此不再受【{bond}】加倍）', { list: CC.investorSold.ops.map((id) => chessName(id, id)).join(t('、')), bond: bondName('investShip') }) }
      : { short: t('目标：投资人 {n}', { n: level }), full: t('整备区的干员不再计入【{bond}】', { bond: bondName('investShip') }) };
    case 'ccSwift': return { short: t('目标：迅捷'), full: t('【{bond}】回复技力的概率中，每层增加的部分从0.35%降为0.25%（基础20%不变）', { bond: bondName('swiftShip') }) };
    case 'ccForesight': return { short: t('目标：远见'), full: t('【{bond}】干员攻击速度-{n}（无论盟约是否激活）', { bond: bondName('visiShip'), n: -CC.foresightAspd }) };
    case 'ccStrategyLate': return level >= 2
      ? { short: t('目标：策略 {n}', { n: level }), full: t('【{ioleta}】的攻击力与生命值加成最多+{cap}%；【{duyaoy}】每回合只有第{r}次主动刷新为特殊刷新；【{amiya}】每档需要多{n}种激活盟约', { ioleta: bandName('band_ioleta'), cap: pct(CC.strategy2.ioletaCap), duyaoy: bandName('band_duyaoy'), r: CC.strategy2.duyaoyRefreshes, amiya: bandName('band_amiya'), n: CC.strategy2.amiyaExtra }) }
      : { short: t('目标：策略 {n}', { n: level }), full: t('指定回合数的策略推迟1回合生效（按奇偶或每N回合生效的策略不受影响）') };
    case 'ccTier1Price': return { short: t('目标：实习'), full: t('从第{r}回合起，每回合购买的第一名I阶干员价格+{n}', { r: CC.tier1FromRound, n: CC.tier1Extra }) };
    case 'ccUpgrade': return level >= 2
      ? { short: t('目标：驳船 {n}', { n: level }), full: t('调度中心从4级升到5级、从5级升到6级的价格各+{n}', { n: CC.upgradeExtra[2][4] }) }
      : { short: t('目标：驳船 {n}', { n: level }), full: t('调度中心从4级升到5级的价格+{n}', { n: CC.upgradeExtra[1][4] }) };
    case 'ccSpRecovery': return { short: t('环境：窒息 {n}', { n: level }), full: t('干员的自动技力回复每秒-{n}', { n: CC.spRecovery[level] }) };
    case 'ccBoss': return { short: t('源石区域：激活 {n}', { n: level }), full: t('最终领袖（含隐秘核心）最大生命值+{hp}%，攻击力+{atk}%', { hp: pct(CC.bossHp[level]), atk: pct(CC.bossAtk[level]) }) };
    case 'ccLeaderDr': return { short: t('源石区域：元素 {n}', { n: level }), full: t('领袖（最终领袖与领袖级悬赏敌人）受到的物理与法术伤害-{n}%，处于元素爆发效果时除外', { n: pct(CC.leaderDr[level]) }) };
    case 'ccDeepInfiltration': return { short: t('目标：深入敌阵'), full: t('部署费用的回复速度-{n}%', { n: pct(1 - CC.dpPerSecMul) }) };
    case 'ccLowEfficiency': return { short: t('目标：低效'), full: t('我方单位的再部署时间+{n}%', { n: pct(CC.redeployMul - 1) }) };
    case 'ccLastLine': return { short: t('目标：最后防线'), full: lastLineText() };
    case 'ccOzArts': return { short: t('源石区域：法术'), full: t('最终领袖受到的法术伤害累计达到其最大生命值的{p}%后，法术抗性+{n}', { p: pct(CC.ozArts.share), n: CC.ozArts.res }) };
    case 'ccOzPhys': return { short: t('源石区域：物理'), full: t('最终领袖受到的物理伤害累计达到其最大生命值的{p}%后，防御力+{n}', { p: pct(CC.ozPhys.share), n: CC.ozPhys.def }) };
    case 'ccLockout': return { short: t('源石区域：封锁 {n}', { n: level }), full: t('最终领袖每损失{p}%最大生命值，获得{s}秒无敌（期间生命值不会继续减少）', { p: pct(CC.lockout.every[level]), s: CC.lockout.seconds }) };
    case 'ccJunk': return level >= 2
      ? { short: t('目标：垃圾 {n}', { n: level }), full: t('未装备【{item}】时每回合收入-{n}', { item: t(TOXIC_WASTE_NAME), n: CC.junk.incomeLoss }) }
      : { short: t('目标：垃圾 {n}', { n: level }), full: t('开局时每名博士获得【{item}】：携带者攻击力-{n}%，无法被销毁，与变形同构体没有互动', { item: t(TOXIC_WASTE_NAME), n: pct(-CC.junk.atkPct) }) };
    case 'ccVengeance': return vengeanceText(level, enemyName);
    case 'ccFamiglia': return famigliaText(nodeOf(key, level), enemyName);
    case 'ccPatriot': return patriotText(nodeOf(key, level), enemyName);
    case 'ccDelegation': return delegationText(nodeOf(key, level), enemyName);
    default: return { short: key, full: key };
  }
}

const nodeOf = (key, level) => ruleOf(key)?.nodes?.[level] ?? null;

function vengeanceText(level, enemyName) {
  const V = CC.vengeance;
  const name = t('里德，{name}', { name: enemyName(V.key) });
  switch (level) {
    case 1: return { short: t('复仇：无敌之刃 1'), full: t('每场作战开始时，若博士有一个已激活盟约达到{n}层，作战中额外出现1名【{name}】；最终领袖回合必定出现1名（每个战场1组）', { n: V.perStacks, name }) };
    case 2: return { short: t('复仇：无敌之刃 2'), full: t('【{name}】攻击力+{atk}%，获得抵抗；生命值低于{low}%时受到的物理与法术伤害-{dr}%；重生后{s}秒内无敌', { name, atk: pct(V.atkPct), low: pct(V.lowHp), dr: pct(V.lowDr2), s: V.reviveInvincible }) };
    case 3: return { short: t('复仇：无敌之刃 3'), full: t('层数最高的已激活盟约在{n}层以上每多{n}层，额外出现1名【{name}】（最终领袖回合按所有博士中最高的计算）；【{name}】生命值低于{low}%时受到的物理与法术伤害改为-{dr}%，攻击速度+{aspd}', { n: V.perStacks, name, aspd: V.aspd, low: pct(V.lowHp), dr: pct(V.lowDr3) }) };
    default: return { short: '?', full: '?' };
  }
}

function famigliaText(node, enemyName) {
  const F = CC.famiglia;
  const zaaro = enemyName(F.zaaro.key), silencer = enemyName(F.summonKey);
  switch (node) {
    case 'cleaner': return { short: t('家族：清道夫 1'), full: t('第10~13回合，盟约层数之和最少的博士（并列时座位靠前者）的作战中额外出现{n}名【{name}】（单人模式{m}名）', { n: CC.silencers.count, m: CC.silencers.soloCount, name: enemyName(CC.silencers.key) }) };
    case 'unending2': return { short: t('家族：无尽 2'), full: t('每场作战全程处于清算时刻：敌人攻击力+{atk}%，防御力+{def}%（不会因此出现【{silencer}】）', { atk: pct(F.atkPct), def: pct(F.defPct), silencer }) };
    case 'seasonal2': return { short: t('家族：季节 2'), full: t('每场作战都有血债账款：从0开始，每秒+{n}，达到{max}时触发清算时刻（敌人攻击力+{atk}%，防御力+{def}%，出现1名【{silencer}】，{s}秒内归零）；从第{r}回合起开始时为{late}%', { n: F.perSec, max: F.max, atk: pct(F.atkPct), def: pct(F.defPct), silencer, s: F.drainSeconds, r: F.lateFrom, late: pct(F.lateShare) }) };
    case 'unending3':
    case 'seasonal3': return { short: node === 'unending3' ? t('家族：无尽 3') : t('家族：季节 3'), full: t('【{zaaro}】加入上述额外敌人，漏过时扣除{lp}点目标生命', { zaaro, lp: F.zaaro.leakLp }) };
    default: return { short: '?', full: '?' };
  }
}

function patriotText(node, enemyName) {
  const pt = CC.patriot;
  const name = enemyName(pt.key), escort = enemyName(pt.escort.key);
  switch (node) {
    case 'undying1': return { short: t('爱国者：不死 1'), full: t('第{r}回合的机变必定提供【{name}】（1级属性，无赏金，漏过时扣除{lp}点目标生命）；若无人选择，最终领袖最大生命值+{hp}%', { r: pt.round, name, lp: pt.leakLp, hp: pct(pt.skipHp) }) };
    case 'undying2': return { short: t('爱国者：不死 2'), full: t('{n}名【{escort}】随【{name}】出现；【{name}】处于行军姿态时，受到未阻挡他的单位造成的物理与法术伤害-{dr}%；若无人选择【{name}】，最终领袖攻击力还+{atk}%', { n: pt.escort.count, escort, name, dr: pct(pt.marchDr), atk: pct(pt.skipAtk) }) };
    case 'undying3': return { short: t('爱国者：不死 3'), full: t('【{name}】最大生命值+{hp}%，处于行军姿态时免疫减速、晕眩、束缚、寒冷、冻结、战栗、沉睡、恐惧、浮空与诱导，移动速度不会低于基础值；无论是否有人选择，【{name}】与{n}名【{escort}】都会在最终领袖回合出现（每个战场1组）', { name, hp: pct(pt.hpPct), n: pt.escort.count, escort }) };
    default: return { short: '?', full: '?' };
  }
}

function delegationText(node, enemyName) {
  const dg = CC.delegation;
  const [degen, shield, champ] = dg.wave.map((w) => enemyName(w.key));
  switch (node) {
    case 'united1': return { short: t('访问团：联合 1'), full: t('最终领袖回合，每个战场额外出现1名【{degen}】（1级属性，回合开始时即出现，各战场的【{degen}】共享生命值）、{n}名【{shield}】与{m}名【{champ}】；【{degen}】最大生命值为每名存活玩家{hp}%', { degen, shield, champ, n: dg.wave[1].count, m: dg.wave[2].count, hp: pct(dg.hpMul.united1) }) };
    case 'united2': return { short: t('访问团：联合 2'), full: t('【{degen}】存活时最终领袖不会死亡；【{degen}】最大生命值为每名存活玩家{hp}%，攻击力+{atk}%；【{degen}】未被阻挡时移动速度逐渐提升，{s}秒后达到+{c}%，被阻挡或无法移动时重置', { degen, hp: pct(dg.hpMul.united2), atk: pct(dg.degenAtkMul - 1), s: dg.chargeSeconds, c: pct(dg.chargePct) }) };
    case 'united3': return { short: t('访问团：联合 3'), full: t('【{degen}】最大生命值为每名存活玩家{hp}%；每损失{p}%最大生命值释放【瞬息杀机】，释放完成前生命值不会继续减少（任一战场的【{degen}】释放完成即可）', { hp: pct(dg.hpMul.united3), degen, p: pct(dg.gateRatio) }) };
    default: return { short: '?', full: '?' };
  }
}

/**
 * The levels a tag's chosen level includes, top first: a tag group's ancestors; a `stacks` chain's levels up to it
 * (GitHub #84: Investor 2 lists Investor 1's effect too); another chain's level alone.
 */
export function levelsInForce(r, level) {
  if (!Array.isArray(r.parent)) return level > 0 ? (r.stacks ? Array.from({ length: Math.min(level, 16) }, (_, i) => i + 1) : [level]) : [];
  const out = [];
  for (let l = level; l > 0 && out.length < 16; l = tagParent(r.key, l)) out.unshift(l);
  return out;
}

/**
 * Where each level of a tag sits in the grid: `{ level, row, col, span }` (col 0-based within the tag's columns), and
 * `width` (its columns: a tag group's leaves side by side, its shared tiers spanning them).
 */
function tagLayout(r) {
  const n = r.risk.length;
  const kids = Array.from({ length: n }, () => []);
  for (let l = 1; l < n; l++) kids[tagParent(r.key, l)].push(l);
  const cells = [];
  let col = 0;
  const place = (l, depth) => {
    const start = col;
    if (!kids[l].length) col++;
    for (const k of kids[l]) place(k, depth + 1);
    if (l > 0) cells.push({ level: l, row: depth, col: start, span: Math.max(1, col - start) });
  };
  place(0, 0);
  return { cells, width: Math.max(1, col) };
}

/** The Risk tags (SPA-CC) as Contingency Contract lays them out: one column per tag, its levels top (1) to bottom. */
function RiskGrid({ rules, editable, onSet }) {
  useData('bonds', 'enemies', 'chess', 'bands'); // names in the texts: alliances, enemies, operators (Investor 2), Strategies (Strategy 2)
  const tags = RULES.filter((r) => r.type === 'level');
  const labels = ruleLabels(rules);
  const on = tags.filter((r) => rules[r.key] > 0);
  // a column per tag; a tag group (Famiglia, Patriot, Delegation) takes a column per branch, its shared tiers spanning
  // them; a level the chosen one builds on is lit too (it is in force)
  let col = 1;
  const cells = [];
  for (const r of tags) {
    const { cells: own, width } = tagLayout(r);
    const inForce = new Set(levelsInForce(r, rules[r.key]));
    for (const c of own) cells.push({ r, ...c, col: col + c.col, inForce: inForce.has(c.level) });
    col += width;
  }
  return html`<div class="risk">
    <div class="risk__total"><b class="num">${t('风险 {n}', { n: labels.risk })}</b>
      </div>
    <div class="risk__grid" style=${`--risk-cols:${col - 1}`}>
      ${cells.map(({ r, level, row, col: c, span, inForce }) => {
        const active = rules[r.key] === level;
        return html`<${Tooltip} key=${`${r.key}:${level}`} text=${riskText(r.key, level).full} style=${`grid-row:${row};grid-column:${c} / span ${span}`}>
          <button type="button" class=${cx('risk__tile', active && 'is-active', !active && inForce && 'is-included', rules.autoAward === true && !(rules[r.key] > 0) && isAwardable(r.key, level) && 'is-awardable')} aria-pressed=${active ? 'true' : 'false'}
            data-risk=${r.key} data-level=${level} disabled=${!editable} onClick=${() => onSet({ [r.key]: active ? 0 : level })}>
            <span class="risk__lv num">${ruleRisk(r.key, level)}</span><span>${riskText(r.key, level).short}</span>
          </button>
        <//>`;
      })}
    </div>
    ${on.length ? html`<ul class="risk__effects">${on.flatMap((r) => levelsInForce(r, rules[r.key]).map((l) => html`<li key=${`${r.key}:${l}`}>${riskText(r.key, l).full}</li>`))}</ul>` : null}
  </div>`;
}

// ---- the last used rules (GitHub #143, clientside) -----------------------------------------------------------------

/**
 * The lobby rules the owner of this browser's rooms last set, cheats and Risk tags included (`sp.pref.lobby.rules`): what
 * the next room they create starts with (the user, 2026-12-11).
 */
export const RULES_PREF = 'lobby.rules';
/** The last room this browser was a guest in (its code): somebody else's, after a reload too. */
export const GUEST_ROOM_PREF = 'lobby.guestRoom';
/** The remembered rules, complete and checked (an unknown key or a bad value from an older version is dropped). */
export function rememberedRules() {
  const raw = loadPref(RULES_PREF, null);
  return raw && typeof raw === 'object' ? normalizeRules(raw) : null;
}
/** Remembers the rules of the owner's room. Only for a change they made themselves (RoomRules): what the server or another
 *  host does to a room's rules — a vanilla search clears them — is never remembered. */
export function rememberRules(rules) {
  savePref(RULES_PREF, normalizeRules(rules));
}
/** Only the rules that differ from the original game: what a new room gets (an empty object: nothing to apply). */
export function rulesToRestore(remembered) {
  const out = {};
  if (!remembered) return out;
  for (const k of rulesInForce(remembered)) out[k] = remembered[k];
  return out;
}
/** Every rule back to the original game (the dialog's "clear all"). */
export const CLEARED_RULES = Object.freeze({ ...DEFAULT_RULES });
// the rooms this page already decided for (applied, or found nothing to apply): a room is set up once
const restoredRooms = new Set();
// the rooms this browser first saw as a guest: somebody else's, also once their host left and this player became host
const guestCodes = new Set();
const guestRooms = {
  has: (code) => guestCodes.has(code) || loadPref(GUEST_ROOM_PREF, null) === code,
  add: (code) => { if (!guestCodes.has(code)) { guestCodes.add(code); savePref(GUEST_ROOM_PREF, code); } },
};

/**
 * GitHub #143: a room this player created starts with the rules they last set — once per room, only while it is a plain
 * room with none in force (not searching, no match). `apply`: those rules, or null; `own`: this player's own room, whose
 * changes are remembered. A room first seen as a guest (noted in `guests`) is never their own, not even once they host it
 * because its owner left: it doesn't get their rules, and nothing of it is remembered.
 */
export function restoreAction(room, isHost, remembered, seen = restoredRooms, guests = guestRooms) {
  const none = { apply: null, own: false };
  if (!room || !room.code) return none;
  if (!isHost) {
    if (!seen.has(room.code)) guests.add(room.code);
    return none;
  }
  if (guests.has(room.code)) return none;
  if (seen.has(room.code)) return { apply: null, own: true };
  seen.add(room.code);
  const want = rulesToRestore(remembered);
  const plain = !room.match && !room.searching && !room.vanillaLock && rulesInForce({ ...DEFAULT_RULES, ...(room.rules || {}) }).length === 0;
  return { apply: plain && Object.keys(want).length ? want : null, own: true };
}

/** GitHub #139: the rules button glows until this browser has opened the dialog once (`sp.pref.lobby.rulesSeen`). */
export const RULES_SEEN_PREF = 'lobby.rulesSeen';

/** A room's complete rules: what its host changed over the original ones. */
export const roomRules = (room) => ({ ...DEFAULT_RULES, ...(room?.rules || {}) });

/**
 * Counts active customizations by category for the room footer summary (#93):
 * - `cheats`: count of enabled cheat rules (each Mod Z/W/V selection counts as 1)
 * - `risk`: total SPA-CC Risk level
 * - `other`: count of remaining active rules (mods, rebalances, seeded map/bans, etc.)
 */
export function rulesCategoryCounts(rules) {
  const on = rulesInForce(rules);
  let cheats = 0;
  let other = 0;
  for (const k of on) {
    const r = ruleOf(k);
    if (r?.category === 'cheat') cheats += k === 'modZ' ? (rules.modZ?.length || 0) : 1;
    else if (r?.category !== 'risk') other++;
  }
  return { cheats, risk: ruleBadges(rules).risk, other };
}

/**
 * Persistent status lines below the Lobby Rules edit button (#93):
 * - Shows an auto-restore notice until the host opens the Lobby Rules dialog in this room.
 * - Always shows the active summary ("X cheats, Y risk, and Z other customizations selected") when any rule is in force.
 */
export function RulesStatusNote({ rules, restored = false }) {
  const on = rulesInForce(rules);
  if (!on.length) return null;
  const counts = rulesCategoryCounts(rules);
  return html`<div class="rs-rules-note" data-testid="room-rules-note">
    ${restored ? html`<span class="rs-rules-note__restored" data-testid="room-rules-restored">${t('已自动恢复上一局的房间规则')}</span>` : null}
    <span class="rs-rules-note__counts" data-testid="room-rules-counts">${t('已选择 {cheats} 项作弊、{risk} 风险和 {other} 项其他自定义', counts)}</span>
  </div>`;
}

/**
 * A room's rules on its screen: the dialog (the host edits, everyone else reads) and the remembered rules. Rendered at
 * the screen's root, always, apart from the footer with its button (RulesButton): the footer is under the top bar.
 */
export function RoomRules({ room, isHost, busy, open, onClose, onSet, onRestored = null }) {
  const rules = roomRules(room);
  // GitHub #143: the last set rules into a room this player created
  useEffect(() => {
    const { apply } = restoreAction(room, isHost, rememberedRules());
    if (apply) {
      onSet(apply);
      if (rulesInForce(apply).length) onRestored?.(true);
    }
  }, [room.code, isHost]);
  // a change the owner makes in the dialog, once the server took it (`onSet` → true): remembered for their next room
  const setOwn = async (patch) => {
    const { own } = restoreAction(room, isHost, null);
    if (await onSet(patch) === true && own) rememberRules({ ...rules, ...patch });
  };
  return html`<${RulesDialog} open=${open} onClose=${onClose} room=${room} rules=${rules} editable=${isHost && !busy && !room.vanillaLock} onSet=${setOwn} />`;
}

/**
 * The room's rules button, one of the bottom pill's in every room kind (user, 2026-12-11: a strip of its own under the
 * seats made every seat card smaller; beside the season's button, with its text, so it is noticed). Lit, with the number
 * of rules in force, when the room does not play the original rules; its tooltip (and its name for screen readers) lists
 * them with the result's labels. `onOpen` opens the dialog (RoomRules).
 * msgid 房间规则 — en: "Lobby rules"
 */
export function RulesButton({ room, open, onOpen }) {
  const [seen, setSeen] = useState(() => loadPref(RULES_SEEN_PREF, false) === true);
  // no tooltip while the dialog is open, nor from the focus the button gets back as it closes
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (open) { setQuiet(true); return undefined; }
    const id = setTimeout(() => setQuiet(false), 400);
    return () => clearTimeout(id);
  }, [open]);
  // its text gives way (the icon and the count stay) where the pill's buttons do not fit the pill: 特大 text, a small window
  const btnRef = useRef(null);
  useLayoutEffect(() => {
    const btn = btnRef.current, pill = btn?.closest('.rs-pill'), foot = btn?.closest('.rs-foot');
    if (!pill || !foot) return undefined;
    const fit = () => {
      delete btn.dataset.compact;
      const last = [...pill.children].filter((e) => !e.classList.contains('rs-opts')).at(-1);
      if (last.getBoundingClientRect().right > pill.getBoundingClientRect().right) btn.dataset.compact = '';
    };
    fit();
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(foot);
    return () => ro.disconnect();
  });
  const openDialog = () => {
    onOpen();
    if (!seen) { setSeen(true); savePref(RULES_SEEN_PREF, true); }
  };
  useData('chess', 'bonds', 'stages', 'backups');
  const rules = roomRules(room);
  const on = rulesInForce(rules);
  const badges = ruleBadges(rules);
  const marks = [badges.cheats, badges.seeded, badges.risk > 0 ? `+${badges.risk}` : null].filter(Boolean);
  const name = [t('房间规则'), ...(on.length ? on.map((k) => ruleLabel(k, rules)) : [t('原版规则')]), ...marks].join(' · ');
  const tip = html`<div class="rules-tip">
    <b>${t('房间规则')}</b>
    <div class="rules-summary">
      ${on.length ? on.map((k) => html`<span key=${k} class=${cx('rules-chip', `rules-chip--${ruleOf(k).category}`)}>${ruleLabel(k, rules)}</span>`)
        : html`<span class="t-dim">${t('原版规则')}</span>`}
      ${badges.cheats ? html`<span class="rules-badge rules-badge--cheat">${badges.cheats}</span>` : null}
      ${badges.seeded ? html`<span class="rules-badge rules-badge--seeded">${badges.seeded}</span>` : null}
      ${badges.risk > 0 ? html`<span class="rules-badge rules-badge--risk num">+${badges.risk}</span>` : null}
    </div>
    ${on.length ? null : html`<span class="t-lo">${t('作弊、盟约调整与风险词条：开局前由创建者设置')}</span>`}
  </div>`;
  return html`<${Tooltip} text=${open || quiet ? null : tip} class="rs-pill__rulesat">
    <button ref=${btnRef} type="button" class=${cx('rs-pill__rules', 'rules-open', !seen && 'is-new', on.length > 0 && 'is-on')} data-testid="room-rules"
      onClick=${openDialog} aria-label=${name} aria-haspopup="dialog"><${Icon} name="sliders" /><span class="rs-pill__rulesname">${t('房间规则')}</span>${on.length ? html`<b class="rs-pill__rulesn num">${on.length}</b>` : null}</button>
  <//>`;
}

/** One rule row: an on/off switch with its explanation. */
function Toggle({ k, rules, editable, onSet, label, desc }) {
  const v = rules[k] === true;
  return html`<div class="rules-row">
    <button type="button" role="switch" aria-checked=${v ? 'true' : 'false'} class=${cx('rules-pick__opt', v && 'is-active')}
      data-rule=${k} disabled=${!editable} onClick=${() => onSet({ [k]: !v })}>
      <${Icon} name=${v ? 'check' : 'plus'} />${label}
    </button>
    ${desc ? html`<p class="rules-row__desc">${desc}</p>` : null}
  </div>`;
}

/** A module choice (A = the original effect) and the text of the chosen one. */
function ModuleChoice({ k, bondId, rules, editable, onSet, texts }) {
  const rule = ruleOf(k);
  const v = rules[k];
  return html`<div class="rules-row">
    <div class="rules-mod">
      <${BondGlyph} bondId=${bondId} /><b>${bondName(bondId)}</b>
      <div class="rules-seg" role="radiogroup" aria-label=${bondName(bondId)}>
        ${rule.options.map((o) => html`<button key=${o} type="button" role="radio" aria-checked=${v === o ? 'true' : 'false'}
          class=${cx('rules-seg__opt', v === o && 'is-active')} data-rule=${k} data-value=${o} disabled=${!editable}
          onClick=${() => onSet({ [k]: o })}>${o === rule.options[0] ? t('模组 {m}（原版）', { m: o }) : t('模组 {m}', { m: o })}</button>`)}
      </div>
    </div>
    <${RichText} as="div" class="rules-row__desc" text=${texts[v] || ''} />
  </div>`;
}

function Section({ title, note, children }) {
  return html`<section class="rules-sec"><h3>${title}${note ? html`<span class="t-dim"> · ${note}</span>` : null}</h3>${children}</section>`;
}

/** The map choice and the ban picks of the room's difficulty. */
function Seeded({ room, rules, editable, onSet }) {
  useData('config', 'stages', 'bonds');
  const config = data.get('config');
  const mode = config?.modes?.[modeIdFor(room.mode, room.difficulty)] || null;
  const stages = Array.isArray(mode?.stages) ? mode.stages : [];
  const counts = config?.bans?.[room.difficulty] || { core: 0, addon: 0 };
  const inactive = new Set(Array.isArray(mode?.inactiveBondIds) ? mode.inactiveBondIds : []);
  const bonds = (data.list('bonds') || []).filter((b) => b && Number(b.weight) > 0 && !inactive.has(b.bondId));
  const picks = new Set(rules.bans || []);
  const group = (isCore, max) => {
    const list = bonds.filter((b) => !!b.isCore === isCore);
    const n = list.filter((b) => picks.has(b.bondId)).length;
    const toggle = (id) => {
      const next = new Set(picks);
      if (next.has(id)) next.delete(id);
      else if (n < max) next.add(id);
      else return;
      onSet({ bans: [...next].sort() });
    };
    return html`<div class="rules-bans">
      <div class="rules-bans__head"><b>${isCore ? t('禁用核心盟约') : t('禁用附加盟约')}</b>
        <span class="t-dim">${t('已指定 {n}/{max} 个禁用，其余随机', { n, max })}</span></div>
      <div class="rules-bans__grid">
        ${list.map((b) => html`<${Tooltip} key=${b.bondId} text=${b.name}>
          <button type="button" class=${cx('rules-ban', picks.has(b.bondId) && 'is-active')} aria-pressed=${picks.has(b.bondId) ? 'true' : 'false'}
            data-ban=${b.bondId} disabled=${!editable || (!picks.has(b.bondId) && n >= max)} onClick=${() => toggle(b.bondId)}>
            <${BondGlyph} bondId=${b.bondId} /><span>${b.name}</span>
            ${picks.has(b.bondId) ? html`<${Icon} name="close" class="rules-ban__x" />` : null}
          </button>
        <//>`)}
      </div>
    </div>`;
  };
  return html`
    <div class="rules-row rules-map">
      <div class="rules-map__pick">
        <b>${t('战场')}</b>
        <div class="rules-seg rules-seg--wrap" role="radiogroup" aria-label=${t('战场')}>
          <button type="button" role="radio" aria-checked=${rules.stage == null ? 'true' : 'false'} class=${cx('rules-seg__opt', rules.stage == null && 'is-active')}
            data-stage="" disabled=${!editable} onClick=${() => onSet({ stage: null })}>${t('随机')}</button>
          ${stages.map((id, i) => html`<${Tooltip} key=${id} text=${data.lookup('stages', id)?.name || id}>
            <button type="button" role="radio" aria-checked=${rules.stage === id ? 'true' : 'false'}
              class=${cx('rules-seg__opt rules-seg__opt--num num', rules.stage === id && 'is-active')} data-stage=${id} disabled=${!editable}
              onClick=${() => onSet({ stage: id })}>${stageNumber(id, i)}</button>
          <//>`)}
        </div>
      </div>
      <${StagePreview} stageId=${rules.stage} />
    </div>
    <p class="rules-row__desc">${t('每局会随机禁用一些盟约。在这里指定要禁用哪些；没指定的名额仍随机禁用')}</p>
    ${counts.core > 0 ? group(true, counts.core) : null}
    ${counts.addon > 0 ? group(false, counts.addon) : null}`;
}

/** A battlefield's own number from its name ("战场#04 活性源石" → 4), else its place in the list (1-based). */
function stageNumber(id, i) {
  const m = /#\s*0*(\d+)/.exec(data.getRaw('stages')?.[id]?.name || data.lookup('stages', id)?.name || '');
  return m ? Number(m[1]) : i + 1;
}

/** Colour class of a stage tile (data/stages.json `tiles` legend) in the map preview; null = not drawn. */
function tileClass(tile) {
  if (!tile) return null;
  const k = tile.tileKey;
  if (k === 'tile_forbidden' || k === 'tile_achand') return null;
  if (k === 'tile_start') return 'gate';
  if (k === 'tile_end') return 'goal';
  if (k === 'tile_telin' || k === 'tile_telout') return 'tele';
  if (k === 'tile_wall') return 'high';
  if (k === 'tile_fence_bound') return 'fence';
  if (k === 'tile_deepsea') return 'deep';
  if (k === 'tile_smog') return 'smog';
  if (k === 'tile_infection') return 'infect';
  if (k === 'tile_mire') return 'mire';
  if (k === 'tile_floor') return 'floor';
  return 'road';
}

/** The player's field of a stage (rows 9–12, GEO.NORMAL_RECT; drawn far row on top) as a small tile map; "?" for random. */
export function StagePreview({ stageId }) {
  useData('stages');
  const st = stageId ? data.lookup('stages', stageId) : null;
  const name = st?.name || (stageId ? stageId : t('随机'));
  if (!st || !Array.isArray(st.rows)) {
    return html`<figure class="stage-prev stage-prev--random"><div class="stage-prev__q">?</div><figcaption>${name}</figcaption></figure>`;
  }
  const rows = [12, 11, 10, 9];
  const cells = [];
  let c0 = Infinity, c1 = -Infinity;
  rows.forEach((r, y) => [...(st.rows[r] || '')].forEach((g, c) => {
    const cls = tileClass(st.tiles?.[g]);
    if (!cls) return;
    c0 = Math.min(c0, c); c1 = Math.max(c1, c);
    cells.push({ x: c, y, cls });
  }));
  if (!cells.length) return html`<figure class="stage-prev"><figcaption>${name}</figcaption></figure>`;
  const w = c1 - c0 + 1;
  return html`<figure class="stage-prev" data-stage-preview=${stageId}>
    <svg viewBox=${`0 0 ${w} ${rows.length}`} role="img" aria-label=${name}>
      ${cells.map((q) => html`<rect key=${`${q.x}:${q.y}`} class=${`stage-prev__t stage-prev__t--${q.cls}`} x=${q.x - c0 + 0.04} y=${q.y + 0.04} width="0.92" height="0.92" rx="0.08" />`)}
    </svg>
    <figcaption>${name}</figcaption>
  </figure>`;
}

/** Group Mod Z / W / V entries by operator (`charId`), preserving `MODZ` order. */
function groupModZByOp() {
  const groups = [];
  const byChar = new Map();
  for (const m of MODZ) {
    let g = byChar.get(m.charId);
    if (!g) { g = { charId: m.charId, mods: [] }; byChar.set(m.charId, g); groups.push(g); }
    g.mods.push(m);
  }
  return groups;
}

/**
 * (Fish Edition) The Mod Z / W / V modules the room equips, grouped per operator with horizontal 1/2/3 pills,
 * selected-only rich-text description, operator icon, explicit "No override" option, and non-shrinking row stability (#76).
 * At most one per operator: turning on Typhon V turns his Z or W off; clicking the active pill or "No override" clears it.
 */
function ModZPicker({ rules, editable, onSet }) {
  useData('backups', 'chess', 'assets');
  const on = new Set(rules.modZ || []);
  const set = (ids) => onSet({ modZ: MODZ.map((m) => m.id).filter((id) => ids.has(id)) });
  const selectOp = (charId, id) => {
    const next = new Set(on);
    const wasOn = id && next.has(id);
    for (const m of MODZ) if (m.charId === charId) next.delete(m.id);
    if (id && !wasOn) next.add(id);
    set(next);
  };
  const chessByChar = new Map();
  for (const c of data.list('chess') || []) {
    const cid = c?.backup?.charId || c?.charId;
    if (cid && !chessByChar.has(cid)) chessByChar.set(cid, c.id);
  }
  const peakHeightsRef = useRef({});
  const opRefs = useRef({});
  useLayoutEffect(() => {
    for (const [charId, el] of Object.entries(opRefs.current)) {
      if (!el) continue;
      const h = el.offsetHeight || 0;
      if (h > (peakHeightsRef.current[charId] || 0)) {
        peakHeightsRef.current[charId] = h;
        el.style.minHeight = `${h}px`;
      }
    }
  });
  const groups = groupModZByOp();
  const ops = groups.length;
  return html`<p class="rules-row__desc">${t('覆盖所有在本局使用该干员的博士在「干员调配」中所选的模组。再次点击已选模组或选择「不覆盖」即可清除。')}</p>
    <div class="rules-bans">
      <div class="rules-bans__head"><b>${t('装备的模组')}</b><span class="t-dim">${t('{max}名干员中{n}名已开启模组', { n: on.size, max: ops })}</span>
        <${Button} size="sm" variant="ghost" disabled=${!editable || on.size === ops} onClick=${() => set(new Set(groups.map((g) => g.mods[0].id)))}>${t('全部Z型')}<//>
        <${Button} size="sm" variant="ghost" disabled=${!editable || on.size === 0} onClick=${() => set(new Set())}>${t('清空')}<//>
      </div>
      <div class="modz-list">
        ${groups.map((g) => {
          const activeMod = g.mods.find((m) => on.has(m.id)) || null;
          const chessId = chessByChar.get(g.charId);
          const peak = peakHeightsRef.current[g.charId];
          return html`<section key=${g.charId} ref=${(el) => { opRefs.current[g.charId] = el; }}
            style=${peak ? { minHeight: `${peak}px` } : undefined}
            class=${cx('modz-op', activeMod && 'is-active')} data-modz-op=${g.charId}>
            <div class="modz-op__head">
              ${chessId ? html`<${UnitThumb} kind="chess" id=${chessId} size="sm" showTier=${false} class="modz-op__icon" />` : null}
              <b class="modz-op__name">${opName(g.charId)}</b>
              ${activeMod ? html`<span class="modz-op__badge">${activeMod.type}</span>` : null}
            </div>
            <div class="modz-op__pills" role="group" aria-label=${opName(g.charId)}>
              <button type="button" class=${cx('modz-pick', !activeMod && 'is-active')} aria-pressed=${!activeMod ? 'true' : 'false'}
                data-modz-clear=${g.charId} disabled=${!editable} onClick=${() => selectOp(g.charId, null)}>
                <span>${t('不覆盖')}</span>
              </button>
              ${g.mods.map((m) => {
                const active = activeMod?.id === m.id;
                return html`<button key=${m.id} type="button" class=${cx('modz-pick', active && 'is-active')} aria-pressed=${active ? 'true' : 'false'}
                  data-modz=${m.id} disabled=${!editable} onClick=${() => selectOp(g.charId, m.id)}>
                  <${Icon} name=${active ? 'check' : 'plus'} /><span>${m.type}</span>
                </button>`;
              })}
            </div>
            ${activeMod ? html`<div class="modz-row is-active" data-modz-detail=${activeMod.id}>
              <div class="modz-row__body">
                <div class="modz-row__name">${t(activeMod.name)}</div>
                ${attrRows(activeMod.attr).length ? html`<div class="modz-row__attrs" data-modz-attrs=${activeMod.id}>${attrRows(activeMod.attr).map((a) => html`<span key=${a.key} class=${cx('modz-attr', a.positive ? 'is-up' : 'is-down')}>${a.label} <b class="num">${a.text}</b></span>`)}</div>` : null}
                <${RichText} as="div" class="modz-row__desc" text=${t(activeMod.desc)} />
              </div>
            </div>` : null}
          </section>`;
        })}
      </div>
    </div>`;
}

/**
 * (GitHub #125) The autoAward rule: the toggle, and while it's on, every tag version it can award with its conditions,
 * and the warning that a tag taken by hand is the safe way (Fish, 2026-11-18).
 */
function AutoAwardToggle({ rules, editable, onSet }) {
  const on = rules.autoAward === true;
  return html`<div class="rules-auto">
    <${Toggle} k="autoAward" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('autoAward', rules)}
      desc=${t('结算时，房间未选择、且本局证明不会产生任何影响的风险标签会自动加入风险（标记为AUTO），不算作弊')} />
    ${on ? html`<ul class="rules-auto__list">${AWARDABLE.map((a) => html`<li key=${`${a.key}:${a.level}`}>
        <b>${riskText(a.key, a.level).short}</b>：${a.needs.map((c) => t(AWARD_CONDITIONS[c])).join(t('；'))}${a.aiOk ? '' : t('；且没有AI队友或托管')}</li>`)}</ul>
      <p class="rules-auto__warn">${t('这些条件只覆盖部分情况：即使本局没有满足条件，选上这个标签也可能照样获胜。想确保拿到风险，仍建议手动选择这些标签。')}</p>` : null}
  </div>`;
}

/** The dialog's tabs and the rule keys each one holds (its badge counts the ones in force). */
const RULE_TABS = Object.freeze([
  { id: 'cheat', keys: ['extraDeploy', 'extraFunds', 'bigStacks', 'noHitLimit', 'doubleLp', 'tierStart', 'boosterPack', 'itemBoosterPack', 'untimed'] },
  { id: 'modZ', keys: ['modZ'] },
  { id: 'bonds', keys: ['lateranoMod', 'victoriaMod', 'virtuosaBonds', 'blaze'] },
  { id: 'seeded', keys: ['stage', 'bans'] },
  { id: 'risk', keys: null },   // every `risk` rule
]);

/** The dialog: every rule, grouped by category; read-only for everybody but the host. */
export function RulesDialog({ open, onClose, room, rules, editable, onSet }) {
  const [tab, setTab] = useState('cheat');
  const inForce = new Set(rulesInForce(rules));
  const badge = (tb) => {
    const keys = tb.keys ?? [...RULES.filter((r) => r.category === 'risk').map((r) => r.key), 'autoAward'];
    const n = tb.id === 'modZ' ? (rules.modZ || []).length : keys.filter((k) => inForce.has(k)).length;
    return n > 0 ? n : null;
  };
  const tabLabel = { cheat: t('作弊'), modZ: t('Z型模组'), bonds: t('盟约'), seeded: t('减少随机'), risk: t('风险') };
  useData('chess', 'bonds', 'backups');
  const lat = bondName('lateranoShip'), vic = bondName('victoriaShip');
  const blazeName = data.get('backups')?.units?.[BLAZE.charId]?.name || BLAZE.charId;
  const spark = chessName(BLAZE.product.a, BLAZE.product.a);
  const lateranoTexts = {
    A: t('原版效果'),
    B: t(LATERANO_B_TEXT, { bond: lat, list: LATERANO_B_LIST.map((id) => chessName(id, id)).join(t('、')) }),
  };
  const victoriaTexts = {
    A: t('原版效果'),
    B: t(VICTORIA_B_TEXT, { bond: vic }),
    C: t(VICTORIA_C_TEXT, { bond: vic }),
  };
  return html`<${Modal} open=${open} onClose=${onClose} title=${t('自定义房间改动')} micro="CUSTOM" width="13rem" class="rules-dialog"
    actions=${html`${editable && rulesInForce(rules).length ? html`<${Button} variant="ghost" class="rules-clear" onClick=${() => onSet(CLEARED_RULES)}>${t('全部清除')}<//>` : null}<${Button} variant="secondary" onClick=${onClose}>${t('关闭')}<//>`}>
    ${editable ? html`<p class="rules-note">${t('新建同盟时会自动沿用你上次的设置')}</p>` : null}
    ${room.vanillaLock ? html`<p class="rules-note">${t('这是原版房间：房间规则已清除并锁定')}</p>` : null}
    ${editable ? null : html`<p class="rules-note">${t('由创建者设置')}</p>`}
    <${Tabs} class="rules-tabs" size="sm" value=${tab} onChange=${setTab} items=${RULE_TABS.map((tb) => ({ id: tb.id, label: tabLabel[tb.id], badge: badge(tb) }))} />
    ${tab === 'cheat' ? html`<${Section} title=${t('作弊')} note=${t('结算画面将显示「{mark}」', { mark: 'WITH CHEATS' })}>
      <${Toggle} k="extraDeploy" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('extraDeploy', rules)} desc=${t('所有博士的部署上限 +{n}', { n: RULE_EXTRA_DEPLOY })} />
      <${Toggle} k="extraFunds" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('extraFunds', rules)} desc=${t('每回合开始时额外获得 {n} 资金', { n: RULE_EXTRA_FUNDS })} />
      <${Toggle} k="bigStacks" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('bigStacks', rules)} desc=${t('每个盟约的层数上限从 999 提高到 {n}', { n: RULE_BIG_STACK_CAP })} />
      <${Toggle} k="noHitLimit" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('noHitLimit', rules)} desc=${t('通常对领袖的单次伤害达到 {limit} 以上时，该次攻击会被取消、不造成伤害；开启后取消这个限制（适合与提高盟约层数上限的作弊搭配）', { limit: BOSS_HIT_LIMIT })} />
      <${Toggle} k="doubleLp" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('doubleLp', rules)} desc=${t('所有博士的初始目标生命翻倍')} />
      <${Toggle} k="tierStart" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('tierStart', rules)} desc=${t('开局时所有博士各获得每个阶级的随机干员1名（1~6阶）')} />
      <${Toggle} k="boosterPack" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('boosterPack', rules)} desc=${t('开局时所有博士各获得1个补充包：装备到干员上，从6名与它同阶的干员中免费选择1名（每次换下一批6名）。补充包不会消耗，可以反复使用（AI不会使用）')} />
      <${Toggle} k="itemBoosterPack" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('itemBoosterPack', rules)} desc=${t('开局时所有博士各获得1个装备补充包：装备到任意干员上，从6件装备中免费选择1件（每次换下一批6件）。装备补充包不会消耗，可以反复使用（AI不会使用）')} />
      <${Toggle} k="transmitterPlus" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('transmitterPlus', rules)} desc=${t('信标更好用。独自一人时：第一次给六星干员使用信标，候选中必定有缪尔赛思；其他时候，候选中必定有一名你层数最多的盟约的干员。有队友时：原版信标会把被换掉的干员送给收集它的盟约的队友；没有这样的队友时，改为给2名随机队友（5人及以上的房间为3名）各送1名同阶、属于其层数最多盟约的干员')} />
      <${IsoPlusChoice} rules=${rules} editable=${editable} onSet=${onSet} />
      ${room.mode === 'solo' ? null : html`<${Toggle} k="untimed" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('untimed', rules)} desc=${t('选择策略、机变阶段与休整期不限时（作战仍有时间限制）')} />`}
    <//>` : null}
    ${tab === 'modZ' ? html`<${Section} title=${t('Z型模组')} note=${t('结算画面将显示「{mark}」', { mark: 'WITH CHEATS' })}>
      <${ModZPicker} rules=${rules} editable=${editable} onSet=${onSet} />
    <//>` : null}
    ${tab === 'bonds' ? html`<${Section} title=${t('盟约模组')} note=${t('不影响结算标签')}>
      <${ModuleChoice} k="lateranoMod" bondId="lateranoShip" rules=${rules} editable=${editable} onSet=${onSet} texts=${lateranoTexts} />
      <${ModuleChoice} k="victoriaMod" bondId="victoriaShip" rules=${rules} editable=${editable} onSet=${onSet} texts=${victoriaTexts} />
    <//>
    <${Section} title=${t('盟约调整')} note=${t('不影响结算标签')}>
      <${Toggle} k="virtuosaBonds" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('virtuosaBonds', rules)}
        desc=${t('{name}同时属于【{a}】【{b}】【{c}】', { name: chessName(VIRTUOSA.ids[0], VIRTUOSA.ids[0]), a: lat, b: bondName('swiftShip'), c: bondName('deputShip') })} />
      <${Toggle} k="blaze" rules=${rules} editable=${editable} onSet=${onSet} label=${ruleLabel('blaze', rules)}
        desc=${t('{name}占据{old}在调度中心的位置（相同的阶级与价格，使用为{old}选择的技能），属于【{a}】【{b}】；<售出时>获得1名【{spark}】', { name: blazeName, old: (data.lookupBase('chess', BLAZE.slot.a)?.name || BLAZE.slot.a), a: bondName('yanShip'), b: vic, spark })} />
    <//>` : null}
    ${tab === 'seeded' ? html`<${Section} title=${t('减少随机')} note=${t('结算标题将带有「{mark}」', { mark: 'seeded' })}>
      <${Seeded} room=${room} rules=${rules} editable=${editable} onSet=${onSet} />
    <//>` : null}
    ${tab === 'risk' ? html`<${Section} title=${t('风险')} note=${t('结算标题将带有「+风险」')}>
      <${AutoAwardToggle} rules=${rules} editable=${editable} onSet=${onSet} />
      <${RiskGrid} rules=${rules} editable=${editable} onSet=${onSet} />
    <//>` : null}
  <//>`;
}
