// ui/itemAdvancedText.js — (fork) 设置「进阶道具说明」 (en: "Advanced item descriptions"; GitHub #242): precise extra lines for
// the items whose official text leaves out a rule advanced players plan around. Shown under the official description
// under an "Advanced" tag, never replacing it; off by default. The rules are the engine's (server/match/builtinMeta.js).
//   简易通讯机  rollSameBond(…, shopLevel)             tier <= the 调度中心 level, same Alliance as the bearer
//   拟态物质    rollChess({ maxTier: 6, ignoreCounts }) / third copy   no level limit; the random one ignores the copies left
//   传送器      rollChess({ tier }) per offer, tiers below when empty; no level limit (Transmitter's own rule)
//   突变细胞    rollChess({ tier: tier + 1 (max 6) })   no level limit, no Alliance filter (a tier 6 stays tier 6)
//   寻呼模块, 商业包装方案   already state the level limit; they only get the shared deck line
//   画卷        grantChess(…, { requirePool: false })  the copy takes nothing from the shared deck
// Every random roll (effectsMeta rollChess → pool.roll) is copy-weighted over the shared deck plus the player's own 自选
// stock, and the gain goes through acquireChess (not silent), so the new operator's <获得时> traits fire.
// (紧急调度券 takes from the player's own shop, which its official text says.) The strings are language-pack keys.

import { N_ } from '../../../shared/i18n.js';

/** The label above the lines (en "Advanced"). */
export const ADVANCED_TAG = N_('进阶说明');

const DECK = N_('随机干员从共享干员池中抽取，每次抽一张剩余的牌（剩余数量越多的干员越容易抽到）。你的自选干员也在抽取范围内。新干员的<获得时>效果会触发。');
const EQUAL = N_('随机的那一位干员：所有盟约相符的干员被抽到的概率相同，与池中各自剩余数量无关；剩余为 0 的干员也可能被抽到。你的自选干员也可能被抽到。新干员的<获得时>效果会触发。');

/** item base id (without the `_a` / `_b` normal / golden suffix) → the language-pack keys of its advanced lines, in order. */
export const ADVANCED_ITEM_NOTES = Object.freeze({
  chess_item_2_06_e: Object.freeze([N_('只会获得阶级不高于当前调度中心等级的干员。没有符合条件的干员时，道具照常消耗，什么也得不到。'), DECK]),
  chess_item_5_05_e: Object.freeze([N_('不受调度中心等级限制（任何时候都可能获得 6 阶干员）。'), EQUAL]),
  chess_item_5_04_e: Object.freeze([N_('不受调度中心等级限制。从共享干员池中抽取；两个候选干员各自抽取时，若该阶级已没有剩余干员（已出现的那一个除外），则改抽低一阶的干员。'), DECK]),
  chess_item_5_08_e: Object.freeze([N_('不受调度中心等级限制。新干员高 1 阶，可以属于任何盟约；6 阶干员会变成另一个 6 阶干员。'), DECK]),
  chess_item_4_01_e: Object.freeze([DECK]),
  chess_item_5_07_e: Object.freeze([DECK]),
  chess_item_6_02_m: Object.freeze([N_('复制出的干员不占用共享干员池中的数量，因此池中没有剩余时也能使用。')]),
});

/** @returns {readonly string[]} the language-pack keys of the advanced lines of an item id (`chess_item_2_06_e_a`); [] without */
export function advancedItemNotes(itemId) {
  return ADVANCED_ITEM_NOTES[String(itemId || '').replace(/_[ab]$/, '')] || [];
}
