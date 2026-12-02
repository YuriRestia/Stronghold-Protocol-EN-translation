// ui/itemAdvancedText.js — (fork) 设置「进阶道具说明」 (en: "Advanced item descriptions"; GitHub #242): precise extra lines for
// the few items whose official text leaves out a rule advanced players plan around. Appended under the official
// description, never replacing it; off by default. The rules are the engine's (server/match/builtinMeta.js).
//   简易通讯机  rollSameBond(…, shopLevel)             tier <= the 调度中心 level, same Alliance as the bearer
//   拟态物质    rollChess({ maxTier: 6 }) / third copy  no level limit in either case
//   传送器      rollChess({ tier }) per offer, tiers below when empty; no level limit (Transmitter's own rule)
//   突变细胞    rollChess({ tier: tier + 1 (max 6) })   no level limit, no Alliance filter (a tier 6 stays tier 6)
// (寻呼模块 and 商业包装方案 already state the limit in their official text.) The strings are language-pack keys.

import { N_ } from '../../../shared/i18n.js';

/** item base id (without the `_a` / `_b` normal / golden suffix) → the language-pack key of its advanced line. */
export const ADVANCED_ITEM_NOTES = Object.freeze({
  chess_item_2_06_e: N_('进阶：只会获得阶级不高于当前调度中心等级的干员。没有符合条件的干员时，道具照常消耗，什么也得不到。'),
  chess_item_5_05_e: N_('进阶：不受调度中心等级限制（任何时候都可能获得 6 阶干员）。'),
  chess_item_5_04_e: N_('进阶：不受调度中心等级限制。从共享干员池中抽取；两个候选干员各自抽取时，若该阶级已没有剩余干员（已出现的那一个除外），则改抽低一阶的干员。'),
  chess_item_5_08_e: N_('进阶：不受调度中心等级限制。新干员高 1 阶，可以属于任何盟约；6 阶干员会变成另一个 6 阶干员。'),
});

/** @returns {string|null} the language-pack key of the advanced line of an item id (`chess_item_2_06_e_a`), or null */
export function advancedItemNote(itemId) {
  return ADVANCED_ITEM_NOTES[String(itemId || '').replace(/_[ab]$/, '')] || null;
}
