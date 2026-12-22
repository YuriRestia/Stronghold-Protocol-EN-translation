// server/match/botPrtsPrepEnd.js — PRTS's own prep-end rules: the temp row emptied before Ready, one hand slot freed
// when the hand is still full, the Final Assault's damage-item hunt and the mutation cell's target.
//
// Salvaged from the legacy bot (bot.js resolveTemp, freeHandSlot, faItemHunt, cellTarget) for the PRTS split
// (package 1b): the rule handling is copied, the judgment is PRTS's own or a parameter. Not wired yet: nothing calls
// these functions until the sealed `prts` profile owns its decision points (package 1c).
//
// Every sale here goes through one gate (prtsSaleRefused): the pieces PRTS locks (botPrtsRoles.js isSaleLocked) and
// whatever the caller's `isProtected(m, ps, piece)` protects (package 2's prtsProtected plugs in there) are never sold.
// The functions work for every seat the profile plays, a human seat under AI control (`ps.autoplay`) included, and do
// not expect `ps.botStrategyState.prts` to exist yet. One legacy rule about a human's property is kept: on a human seat
// under AI control no item is destroyed to make room (bot.js:2452-2456, 4457, 4491, 2916).
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { faItemMods, faRehearsalTicks, fieldModel, rangeRec } from './bot.js';
import { freeSlot } from './board.js';
import { mitigate } from '../sim/attack.js';
import { ASPD_MIN, TICK } from '../sim/constants.js';
import { fundsReserveOf, gdOf, isHealerRec, prtsState, tryAction } from './botPrtsMacro.js';
import { buildContext } from './botPrtsEconomy.js';
import { prtsEquip } from './botPrtsHumanItems.js';
import {
  drainStackCarrier,
  hasDeployedHealerOnBoard,
  hasFreeEquipSlot,
  isImmediateFundsItem,
  itemEffectKey,
  scoreBossItemOnCarrier,
} from './botPrtsItems.js';
import { drainPerSecond } from './botPrtsKnockouts.js';
import { isSaleLocked } from './botPrtsRoles.js';

/** Item effect of the mutation cell (突变细胞) [src: server/match/bot.js:4060]. */
const MUTATION_CELL_KEY = 'char_chess_transformation_equip';

/** Buff key of a bounty Art (神秘顾客 / 教鞭) [src: server/match/bot.js:4353]. */
const BOUNTY_ART_KEY = 'trap_create_self_choice';

/** A hand item this cheap or cheaper may be destroyed to make room for a protected temp piece [src: server/match/bot.js:2919]. */
const CHEAP_ITEM_PRICE = 2;

/** Rounds of the Final Assault hunt's buy-or-refresh loop [src: server/match/bot.js:4689]. */
const FA_HUNT_GUARD = 40;

/** Paid refreshes the Final Assault hunt may spend [src: server/match/botPrtsItems.js:1313 maxRefreshes = 30]. */
const FA_HUNT_MAX_REFRESHES = 30;

/** Damage items the hunt tries to equip from the hand and temp row per pass [src: server/match/bot.js:4649]. */
const FA_EQUIP_GUARD = 12;

/** Crowd multiplier of the area dealers [src: server/match/bot.js:1540 CROWD]. */
const CROWD = Object.freeze({ phalanx: 2, blastcaster: 2, splashcaster: 1.3, aoesniper: 1.3, bombarder: 1.3, chain: 1.4 });

/** The mutation cell's target score weights [src: server/match/bot.js:4222]. */
const CELL_MEMBER_PENALTY = 1000;
const CELL_TIER_WEIGHT = 100;
const CELL_VALUE_WEIGHT = 0.01;

/** A protection check that protects nothing (the default of `isProtected`). */
const NOTHING_PROTECTED = () => false;

/** True when the item `id` is a mutation cell. */
function isMutationCell(gd, id) {
  return itemEffectKey(gd.item(id)) === MUTATION_CELL_KEY;
}

/** True when the item `id` is the boosterPack cheat's pack, which no bot uses or drops [src: server/match/bot.js:4450]. */
function isBoosterPack(gd, id) {
  return gd.item(id)?.booster === true;
}

/** True when the item `id` is a bounty Art. */
function isBountyArt(gd, id) {
  const rec = gd.item(id);
  return !!rec && Array.isArray(rec.buffs) && rec.buffs.some((b) => b && b.key === BOUNTY_ART_KEY);
}

/**
 * This prep's PRTS bookkeeping, `ps.botStrategyState.prts.prep`: `{ round, locked: [uids], faHuntDone, pagerRefreshes }`
 * (plain JSON, so the host Worker's memo carries it). Reset when the round changes; created on a seat that has no PRTS
 * state yet.
 * @returns {{ round: number, locked: number[], faHuntDone: boolean, pagerRefreshes: number }}
 */
export function prtsPrepState(m, ps) {
  const st = prtsState(ps);
  if (!st.prep || typeof st.prep !== 'object' || st.prep.round !== m.round) {
    st.prep = { round: m.round, locked: [], faHuntDone: false, pagerRefreshes: 0 };
  }
  return st.prep;
}

/**
 * True when PRTS must not sell `piece`: a piece she locks (isSaleLocked: the hyper seat's Investor members, the custom
 * tier 6 operators) or one the caller protects.
 * @param {(m: object, ps: object, piece: object) => boolean} [isProtected]
 */
export function prtsSaleRefused(m, ps, piece, isProtected = NOTHING_PROTECTED) {
  return !!piece && (isSaleLocked(m, ps, piece) || !!isProtected(m, ps, piece));
}

/** Sells `piece` unless the gate refuses it. True when it was sold. */
export function prtsSellGuarded(m, ps, piece, isProtected = NOTHING_PROTECTED) {
  if (!piece || prtsSaleRefused(m, ps, piece, isProtected)) return false;
  return tryAction(() => ps.sell(piece.uid));
}

/** The seat's seen list (`ps.botStrategyState.prts.seen`: the uids owned at its last prep end), or null before it has one. */
function seenUids(ps) {
  const seen = ps.botStrategyState?.prts?.seen;
  return Array.isArray(seen) ? seen : null;
}

/** Normal copies held per base (board, hand, temp). */
function copiesByBase(gd, ps) {
  const out = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id)) continue;
    const base = gd.baseIdOf(p.id);
    out.set(base, (out.get(base) || 0) + 1);
  }
  return out;
}

/**
 * The default weakness order of bench pieces when the caller gives no `pieceValue`: a normal piece before an elite, then
 * the lower tier, then the lower uid. Negative when `a` is the weaker one.
 */
function compareWeakness(gd, a, b) {
  const golden = (gd.isGolden(a.id) ? 1 : 0) - (gd.isGolden(b.id) ? 1 : 0);
  if (golden) return golden;
  const tier = (gd.tierOf(a.id) || 1) - (gd.tierOf(b.id) || 1);
  return tier || a.uid - b.uid;
}

/**
 * Sells the weakest bench chess (temp row and hand; the hand only with `handOnly`) that the gate allows, as legacy's
 * sellWeakestHand picks it [src: server/match/bot.js:2259-2280]: never a piece carrying a mutation cell, nor one the
 * Final Assault hunt keeps once it ran this prep, nor (with `keepPairs`) a normal copy of a base held twice or more,
 * nor (with `keepFresh`) a piece gained this round or one the seat has not seen yet, nor (with `keepCarriers`) a piece
 * carrying equipment.
 * `pieceValue(m, ps, piece)`: PRTS's own piece value (lower = weaker; ties by uid); without one compareWeakness decides.
 * Legacy's plan sells (planSells) are not copied: external plans do not steer a PRTS seat.
 * @returns {boolean} true when a piece was sold
 */
export function prtsSellWeakest(m, ps, {
  isProtected = NOTHING_PROTECTED,
  pieceValue = null,
  keepPairs = true,
  handOnly = false,
  keepFresh = false,
  keepCarriers = false,
} = {}) {
  const gd = gdOf(m, ps);
  const copies = copiesByBase(gd, ps);
  const seen = seenUids(ps);
  const faKept = prtsPrepState(m, ps).faHuntDone;
  let worst = null;
  let worstValue = Infinity;
  for (const p of handOnly ? ps.hand : [...ps.temp, ...ps.hand]) {
    if (!p || p.kind !== 'chess') continue;
    if ((p.items || []).some((it) => isMutationCell(gd, it.id))) continue;
    if (faKept && prtsFaKeeps(m, ps, p)) continue;
    if (keepCarriers && (p.items || []).length) continue;
    if (keepPairs && !gd.isGolden(p.id) && (copies.get(gd.baseIdOf(p.id)) || 0) >= 2) continue;
    if (keepFresh && (p.boughtRound === m.round || (seen && !seen.includes(p.uid)))) continue;
    if (prtsSaleRefused(m, ps, p, isProtected)) continue;
    if (pieceValue) {
      const v = pieceValue(m, ps, p);
      if (v < worstValue || (v === worstValue && worst && p.uid < worst.uid)) {
        worstValue = v;
        worst = p;
      }
    } else if (!worst || compareWeakness(gd, p, worst) < 0) {
      worst = p;
    }
  }
  return !!worst && tryAction(() => ps.sell(worst.uid));
}

/**
 * Frees a hand slot for a temp item worth keeping (a mutation cell, the booster pack, a human's item), as legacy's
 * makeHandRoom [src: server/match/bot.js:4452-4461]: the weakest single hand chess is sold, else the cheapest other hand
 * item is destroyed (never a mutation cell or the booster pack, and never on a human seat under AI control), else the
 * weakest hand chess even of a pair. `piece` (in temp): done once a freed slot has pulled it into the hand.
 * @returns {boolean} true when the hand has room (or `piece` left the temp row)
 */
function prtsMakeHandRoom(m, ps, piece, opts) {
  const room = () => freeSlot(ps.hand) >= 0 || (piece != null && !ps.temp.includes(piece));
  if (room()) return true;
  if (prtsSellWeakest(m, ps, { ...opts, handOnly: true }) && room()) return true;
  const gd = gdOf(m, ps);
  if (!ps.autoplay) {
    // row 6f follow-up: a savings pot or alliance coin is never the junk (kept for the next prep's funds)
    const junk = ps.hand
      .filter((p) => p && p.kind === 'item' && !isMutationCell(gd, p.id) && !isBoosterPack(gd, p.id)
        && !isImmediateFundsItem(gd, p.id))
      .sort((a, b) => ((gd.item(a.id) || {}).price || 0) - ((gd.item(b.id) || {}).price || 0) || a.uid - b.uid)[0];
    if (junk && tryAction(() => ps.destroy(junk.uid)) && room()) return true;
  }
  return prtsSellWeakest(m, ps, { ...opts, handOnly: true, keepPairs: false }) && room();
}

/**
 * Destroys the cheapest hand item of price CHEAP_ITEM_PRICE or less (never a mutation cell) to make room for a protected
 * temp chess, as legacy's planItemRoomFor [src: server/match/bot.js:2915-2924]; never on a human seat under AI control.
 * The freed slot may pull a temp piece in at once: callers recheck where their piece is.
 */
function prtsCheapItemRoom(m, ps) {
  if (ps.autoplay) return false;
  const gd = gdOf(m, ps);
  const junk = ps.hand
    .filter((q) => q && q.kind === 'item' && !isMutationCell(gd, q.id) && !isImmediateFundsItem(gd, q.id)
      && (gd.item(q.id)?.price ?? Infinity) <= CHEAP_ITEM_PRICE)
    .sort((a, b) => gd.item(a.id).price - gd.item(b.id).price || a.uid - b.uid)[0];
  return !!junk && tryAction(() => ps.destroy(junk.uid));
}

/**
 * Uses a pot or alliance coin from the temp row on an owned operator with a free equipment slot (never a full one: a
 * consumable on a full carrier destroys one of its items first, docs/design/match.md §6.2 Equipment). Its funds come
 * now, which beats destroying it. True when it left the temp row.
 */
function openFundsItem(m, ps, piece) {
  const gd = gdOf(m, ps);
  const rec = gd.item(piece.id);
  const owned = ps.allChess();
  const carrier = owned.find((c) => hasFreeEquipSlot(m, ps, c, rec)) || null;
  return !!carrier && tryAction(() => ps.equip(piece.uid, carrier.uid)) && !ps.temp.includes(piece);
}

/** Moves `piece` from the temp row into a free hand slot. True when it is no longer in the temp row. */
function moveToHand(ps, piece) {
  if (!ps.temp.includes(piece)) return true;
  const idx = freeSlot(ps.hand);
  return idx >= 0 && tryAction(() => ps.move(piece.uid, { area: 'hand', idx }));
}

/**
 * Empties the temp row before Ready, copied from legacy's resolveTemp [src: server/match/bot.js:4469-4507]. At the
 * Final Assault the damage-item hunt (prtsFinalAssaultHunt) runs first, once. A freed hand slot pulls the temp pieces in
 * by itself, rightmost first, so the pieces are decided right to left:
 * - a piece goes to a free hand slot when there is one;
 * - a chess the gate protects goes to the hand before any sale: the weakest unprotected hand single is sold, else a
 *   cheap hand item destroyed, to make room;
 * - any other chess: the weakest bench single is sold to make room (it may be the temp chess itself), else the temp
 *   chess is sold (never through the gate: a protected one is left to the rule below);
 * - an item: a mutation cell, the booster pack or a human's item (AI control) gets a hand slot made for it, any other
 *   is destroyed.
 * What is left (a refused sale, a token) is resolved by the game's own rule (PlayerState.resolveTemp: chess sold back,
 * items destroyed, summon stacks returned next round).
 * @param {{ isProtected?: Function, pieceValue?: Function, hunt?: object }} [opts] `hunt`: options for prtsFinalAssaultHunt
 */
export function prtsResolveTemp(m, ps, { isProtected = NOTHING_PROTECTED, pieceValue = null, hunt = {} } = {}) {
  const gd = gdOf(m, ps);
  const sale = { isProtected, pieceValue };
  if (m.round === gd.bossRound) prtsFinalAssaultHunt(m, ps, { isProtected, ...hunt });
  // track pieces, not indices: draining an extended queue refills and compacts its visible window
  for (const p of ps.tempPieces()) {
    if (!ps.temp.includes(p)) continue;
    if (freeSlot(ps.hand) >= 0 && moveToHand(ps, p)) continue;
    if (p.kind === 'chess') {
      if (prtsSaleRefused(m, ps, p, isProtected)
        && (prtsSellWeakest(m, ps, { ...sale, handOnly: true }) || prtsCheapItemRoom(m, ps))
        && moveToHand(ps, p)) {
        continue;
      }
      if (!ps.temp.includes(p)) continue;
      if (!prtsSellWeakest(m, ps, sale)) prtsSellGuarded(m, ps, p, isProtected);
    } else if (p.kind === 'item') {
      const funds = isImmediateFundsItem(gd, p.id);
      const keep = isMutationCell(gd, p.id) || isBoosterPack(gd, p.id) || ps.autoplay || funds;
      if (keep && prtsMakeHandRoom(m, ps, p, sale) && moveToHand(ps, p)) continue;
      // row 6f follow-up: a pot or coin with no hand slot to be had is opened, never destroyed
      if (funds && ps.temp.includes(p) && openFundsItem(m, ps, p)) continue;
      if (ps.temp.includes(p)) tryAction(() => ps.destroy(p.uid));
    }
  }
  // anything left (e.g. sales refused or failed): the same final sweep, then the game's own rule for the rest
  for (const p of [...ps.temp]) {
    if (!p || !ps.temp.includes(p)) continue;
    if (p.kind === 'chess') prtsSellGuarded(m, ps, p, isProtected);
    else if (p.kind === 'item' && !(isImmediateFundsItem(gd, p.id) && openFundsItem(m, ps, p))) tryAction(() => ps.destroy(p.uid));
  }
  if (!ps.tempEmpty) ps.resolveTemp();
}

/**
 * Frees one hand slot at the prep end when the hand is still full, copied from legacy's freeHandSlot [src:
 * server/match/bot.js:2454-2460]: a bounty Art in the hand is destroyed first (神秘顾客 pays its fund and passes to a
 * teammate when destroyed; 教鞭 gives nothing), never on a human seat under AI control; else the weakest bench single
 * the gate allows is sold.
 * @param {{ isProtected?: Function, pieceValue?: Function }} [opts]
 * @returns {boolean} true when a slot was freed
 */
export function prtsFreeHandSlot(m, ps, { isProtected = NOTHING_PROTECTED, pieceValue = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps.autoplay) {
    const art = ps.hand.find((p) => p && p.kind === 'item' && isBountyArt(gd, p.id));
    if (art && tryAction(() => ps.destroy(art.uid))) return true;
  }
  return prtsSellWeakest(m, ps, { isProtected, pieceValue });
}

/**
 * A bench piece the Final Assault hunt keeps, PRTS's keep rules of the boss round [src: server/match/botPrtsItems.js:1319-1331]:
 * a piece carrying items, a member of a bond that counts the hand (BOARD_AND_DECK), a custom (自选) operator, an elite,
 * a tier 5 or 6 operator.
 */
export function prtsFaKeeps(m, ps, piece) {
  if (!piece || piece.kind !== 'chess') return false;
  if ((piece.items || []).length) return true;
  const gd = gdOf(m, ps);
  const c = gd.chess(piece.id);
  if (!c) return true;
  if ((c.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK')) return true;
  return !!c.diyFor || gd.isGolden(piece.id) || (gd.tierOf(piece.id) || 0) >= 5;
}

/**
 * This prep's rehearsed leader damage per piece uid of the applied layout (the boss rehearsal's measurement,
 * `ps._botFaLead`, written by bot.js createRehearsalSteps), or null: no rehearsal, another round, nobody hit. A read of
 * a measurement, as legacy's faLead [src: server/match/bot.js:4602-4605]; package 3a moves it to botShared.js.
 * @returns {Map<number, number>|null}
 */
export function rehearsedLeaderDamage(m, ps) {
  const l = ps._botFaLead;
  return l && l.round === m.round && l.lead instanceof Map && l.lead.size ? l.lead : null;
}

/** Item mods added up, as legacy's faSumMods [src: server/match/bot.js:4547-4555]. */
function sumMods(list) {
  const out = { atk: 0, aspd: 0, stack: 0, cap: 0, resPen: 0, weak: false };
  for (const x of list) {
    if (!x) continue;
    out.atk += x.atk;
    out.aspd += x.aspd;
    out.resPen += x.resPen;
    out.weak = out.weak || x.weak;
    if (x.stack > 0) {
      out.stack += x.stack;
      out.cap = Math.max(out.cap, x.cap);
    }
  }
  return out;
}

/** Attacks per second over a fight of `T` s, as legacy's faAttackRate [src: server/match/bot.js:4558-4568]. */
function attackRate(st, aspd, stack, cap, T) {
  const iv = (a) => Math.max(0.2, (st.bat || 1) * 100 / Math.max(ASPD_MIN, (st.aspd || 100) + a));
  if (!(stack > 0 && cap > 0 && T > 0)) return 1 / iv(aspd);
  let t = 0;
  for (let k = 0; k < cap; k++) {
    const d = iv(aspd + stack * k);
    if (t + d > T) return (k + (T - t) / d) / T;
    t += d;
  }
  return (cap + (T - t) / iv(aspd + stack * cap)) / T;
}

/** DPS of a record with summed item mods against the field model's armour, as legacy's faModDps [src: server/match/bot.js:4571-4585]. */
function modDps(rec, model, mod, T) {
  const st = rec && rec.stats;
  if (!st || isHealerRec(rec)) return 0;
  const atk = (st.atk || 0) * (1 + mod.atk);
  const type = rec.dmgType === 'arts' ? 'arts' : 'phys';
  const ign = { resIgnorePct: Math.min(1, mod.resPen) };
  const armor = model && Array.isArray(model.armor) && model.armor.length ? model.armor : [{ w: 1, def: 0, res: 0 }];
  let hit = 0;
  for (const a of armor) {
    const target = { def: a.def, res: a.res };
    hit += a.w * (mod.weak
      ? Math.max(mitigate(atk, 'phys', target, ign), mitigate(atk, 'arts', target, ign))
      : mitigate(atk, type, target, ign));
  }
  const d = hit * attackRate(st, mod.aspd, mod.stack, mod.cap, T) * (CROWD[rec.subProfessionId] ?? 1);
  return rec.attackKind === 'none' ? d * 0.4 : d;
}

/** The relative DPS gain of `itemRec` on `piece` (0 when none), legacy's gain term [src: server/match/bot.js:4627-4630]. */
function relativeGain(m, ps, piece, itemRec, model, T) {
  const gd = gdOf(m, ps);
  const c = gd.chess(piece.id);
  const mod = faItemMods(itemRec);
  if (!c || !mod) return 0;
  const r = rangeRec(ps, c);
  const own = sumMods((piece.items || []).map((it) => faItemMods(gd.item(it.id))));
  const base = modDps(r, model, own, T);
  return base > 0 ? modDps(r, model, sumMods([own, mod]), T) / base - 1 : 0;
}

/**
 * The deployed carrier of a damage item at the Final Assault: with this prep's rehearsed leader damage, the operator
 * whose leader damage the item raises most (leader damage × its relative DPS gain, as legacy's faItemTarget [src:
 * server/match/bot.js:4614-4643]); without it, or when no carrier gains that way, PRTS's own boss score
 * (scoreBossItemOnCarrier). Only carriers PRTS's score accepts (free slot, no copy of the item, no healer, no item a
 * custom operator refuses). Ties: the lower uid. null: nobody gains.
 */
export function prtsFaCarrier(m, ps, itemRec, model, T, lead = rehearsedLeaderDamage(m, ps)) {
  if (itemRec && drainPerSecond(itemRec) > 0) {
    const stacker = drainStackCarrier(m, ps, itemRec);
    if (stacker) return stacker.piece;
    if (!hasDeployedHealerOnBoard(m, ps, gdOf(m, ps))) return null;
  }
  const pick = (pieceValue) => {
    let best = null;
    let bestValue = 0;
    for (const p of ps.board.values()) {
      if (!(scoreBossItemOnCarrier(m, ps, p, itemRec, model, T) > -Infinity)) continue;
      const v = pieceValue(p);
      if (v > bestValue + 1e-9 || (best && Math.abs(v - bestValue) <= 1e-9 && p.uid < best.uid)) {
        bestValue = v;
        best = p;
      }
    }
    return best;
  };
  const byLead = lead ? pick((p) => (lead.get(p.uid) || 0) * relativeGain(m, ps, p, itemRec, model, T)) : null;
  return byLead || pick((p) => scoreBossItemOnCarrier(m, ps, p, itemRec, model, T));
}

/** The damage items in the hand and temp row onto their carriers, each tried once [src: server/match/bot.js:4646-4657]. */
function equipHeldDamageItems(m, ps, model, T, lead) {
  const gd = gdOf(m, ps);
  const tried = new Set();
  for (let guard = 0; guard < FA_EQUIP_GUARD; guard++) {
    const item = [...ps.hand, ...ps.temp].find((p) => {
      if (!p || p.kind !== 'item' || tried.has(p.uid)) return false;
      const rec = gd.item(p.id);
      return !!rec && (faItemMods(rec) || (drainPerSecond(rec) > 0 && !!drainStackCarrier(m, ps, rec)));
    });
    if (!item) return;
    tried.add(item.uid);
    const rec = gd.item(item.id);
    if (drainPerSecond(rec) > 0) {
      const stacker = drainStackCarrier(m, ps, rec);
      if (stacker) {
        prtsEquip(m, ps, item, stacker.piece);
        continue;
      }
      if (!hasDeployedHealerOnBoard(m, ps, gd)) continue;
    }
    const target = prtsFaCarrier(m, ps, rec, model, T, lead);
    if (target) prtsEquip(m, ps, item, target);
  }
}

/**
 * The Final Assault's damage-item hunt, once per prep, after the rehearsed layout is on the board (legacy's faItemHunt
 * [src: server/match/bot.js:4677-4702], with PRTS's keep rules and carrier score): the funds left at this prep's end are
 * lost, so the bench is sold (prtsFaKeeps and the gate keep their pieces), the damage items held go on their carriers,
 * and the shop is bought from and refreshed for damage items, each bought when a carrier gains from it and equipped at
 * once (prtsFaCarrier, weighted by the rehearsed leader damage). The seat's funds reserve (坎诺特) stays; a full hand
 * neither buys nor refreshes; a refresh needs a fund left to buy with.
 * In the match's last round the custom tier 6 operators PRTS locks stay unsold too (the gate), unlike
 * prtsBossItemHunt's bench sale, which sells them then (botPrtsItems.js noLaterRound).
 * @param {{ isProtected?: Function, maxRefreshes?: number }} [opts]
 * @returns {boolean} true when the hunt ran (false: not the Final Assault, or it ran already this prep)
 */
export function prtsFinalAssaultHunt(m, ps, { isProtected = NOTHING_PROTECTED, maxRefreshes = FA_HUNT_MAX_REFRESHES } = {}) {
  const gd = gdOf(m, ps);
  if (m.round !== gd.bossRound) return false;
  const st = prtsPrepState(m, ps);
  if (st.faHuntDone) return false;
  st.faHuntDone = true;
  for (const p of [...ps.hand]) {
    if (!p || p.kind !== 'chess' || prtsFaKeeps(m, ps, p)) continue;
    prtsSellGuarded(m, ps, p, isProtected);
  }
  const reserve = fundsReserveOf(m, ps);
  const model = fieldModel(m, ps, true);
  const T = faRehearsalTicks(m) * TICK;
  const lead = rehearsedLeaderDamage(m, ps);
  equipHeldDamageItems(m, ps, model, T, lead);
  let refreshes = 0;
  for (let guard = 0; guard < FA_HUNT_GUARD; guard++) {
    // a full hand buys nothing (PlayerState.buy), so a refresh would be wasted
    if (freeSlot(ps.hand) < 0) break;
    const i = ps.shop.slots.findIndex((s) => {
      if (!s || s.sold || s.kind !== 'item') return false;
      if (ps.priceOf(s) > ps.funds - reserve) return false;
      const rec = gd.item(s.id);
      if (!rec) return false;
      if (drainPerSecond(rec) > 0) return !!drainStackCarrier(m, ps, rec);
      return !!prtsFaCarrier(m, ps, rec, model, T, lead);
    });
    if (i >= 0) {
      if (!tryAction(() => ps.buy(i))) break;
      equipHeldDamageItems(m, ps, model, T, lead);
      continue;
    }
    const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (cost > 0 && refreshes >= maxRefreshes) break;
    if (ps.funds < cost + 1 + reserve || !tryAction(() => ps.refresh())) break;
    if (cost > 0) refreshes++;
  }
  return true;
}

/**
 * Whom to inject with a mutation cell (after the battle its carrier is destroyed and a random operator one tier higher
 * joins the bench), copied from legacy's cellTarget [src: server/match/bot.js:4214-4226]: a normal operator below tier
 * 6 with a free equip slot, never an elite, never one of a merge pair, nobody already carrying a cell, never a piece the
 * gate protects (the carrier is lost like a sale); the highest tier first, a member of the focus bond last, then the
 * least valuable. `ctx`: PRTS's own context (focus from her state, copies); `pieceValue(m, ps, piece)`: PRTS's piece value
 * (legacy's pieceValue is legacy judgment and is not copied; without one the term is 0 and the lower uid breaks ties).
 * @returns {object|null} the carrier, or null (the cell waits in the hand)
 */
export function prtsCellTarget(m, ps, { ctx = buildContext(m, ps), isProtected = NOTHING_PROTECTED, pieceValue = null } = {}) {
  const gd = gdOf(m, ps);
  let best = null;
  let bestValue = Infinity;
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id) || gd.tierOf(p.id) >= 6 || !hasFreeEquipSlot(m, ps, p)) continue;
    if ((p.items || []).some((it) => isMutationCell(gd, it.id))) continue;
    if ((ctx.copies.get(gd.baseIdOf(p.id)) || 0) >= 2) continue;
    if (prtsSaleRefused(m, ps, p, isProtected)) continue;
    const member = !!ctx.focus && (gd.chess(p.id)?.bonds || []).includes(ctx.focus);
    const value = pieceValue ? pieceValue(m, ps, p) : 0;
    const v = (member ? CELL_MEMBER_PENALTY : 0) - CELL_TIER_WEIGHT * gd.tierOf(p.id) + value * CELL_VALUE_WEIGHT;
    if (v < bestValue || (v === bestValue && p.uid < best.uid)) {
      bestValue = v;
      best = p;
    }
  }
  return best;
}
