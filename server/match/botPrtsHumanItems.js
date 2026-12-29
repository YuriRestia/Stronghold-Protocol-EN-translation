// server/match/botPrtsHumanItems.js — (fork) the owner's standing rule on a human seat handed to the AI (AI 托管,
// `ps.autoplay`): PRTS never destroys the human's items. Destroying an item is a choice of hers in two ways: `destroy`
// (botPrtsPrepEnd.js keeps it off such a seat) and an equip on a carrier whose slots are full, which replaces one of its
// items and destroys it (server/match/player/items.js `equip`: `_attach` and, for a consume-on-equip item,
// `_takeReplaced`). This module is the gate for the second: every PRTS equip goes through `prtsEquip`.
//
// On such a seat every item counts as the human's, those she bought for it included: the seat's items are not hers to
// throw away, and the same reading as the existing `ps.autoplay` guards of the prep end. Only the game's own rule may
// still remove one (the temp row resolved before Ready, as the prep deadline would).
// Pure ESM (browser Worker safe): relative imports only.

import { morphSlotPolicy, ruleOption } from '../../shared/plugins/rules.js';
import { gdOf, tryAction } from './botPrtsMacro.js';

/**
 * True when equipping `itemRec` on `carrier` would destroy one of the carrier's items: the item takes a slot under the
 * room's slot policy and the carrier's slots are full (the game's replace condition, player/items.js).
 */
export function equipReplacesItem(m, ps, carrier, itemRec) {
  if (!carrier || !itemRec) return false;
  const gd = gdOf(m, ps);
  const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
  return policy.occupies(itemRec) && policy.slotsUsed(carrier.items || []) >= policy.slotCap(gd.equipPerChess);
}

/** True when `ps` is a human's seat the AI plays (AI 托管): its items are never destroyed by PRTS. */
export function keepsHumanItems(ps) {
  return !!ps && !ps.isBot && !!ps.autoplay;
}

/**
 * PRTS's equip (`ps.equip(item.uid, carrier.uid, replaceUid)`), refused without a call when it would destroy an item on
 * a human seat under AI control. True when the equip went through.
 */
export function prtsEquip(m, ps, item, carrier, replaceUid = null) {
  if (!item || !carrier) return false;
  if (keepsHumanItems(ps) && equipReplacesItem(m, ps, carrier, gdOf(m, ps).item(item.id))) return false;
  return tryAction(() => ps.equip(item.uid, carrier.uid, replaceUid));
}
