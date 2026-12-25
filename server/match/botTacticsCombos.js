// (fork) rlbot #197: combo & Isomorph teacher tactics (`combo-isomorph`).
// Covers: custom-op Isomorph pairing (`isomorphCustomOps`), Degenbrecher + Raid Isomorph,
// high-stack (>= 150) Isomorph carry pairing, and Muelsyse cloning item targeting.
// Pure ESM, browser-safe (zero Node built-ins, zero Math.random).

import { defineTactic } from './botTactics.js';
import { basePositionClass } from './board.js';
import { pieceBonds } from './bondsMeta.js';
import { morphSlotPolicy, ruleOption } from '../../shared/plugins/rules.js';
import { planLayoutSteps, LAYOUT_PARAMS } from './bot.js';
import { isomorphCustomOps } from './botTacticsDiy.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const gdOf = (m, ps) => ps.gd || m.gd;

const MUELSYSE_IDS = new Set(['chess_char_6_11_a', 'chess_char_6_11_b']);
const DEGEN_IDS = new Set(['chess_char_6_19_a', 'chess_char_6_19_b']);
const RAID_GRENADE_ID = 'chess_item_3_11_e_a';
const SURTR_ID = 'chess_char_5_07_a';
// Simple Communicator, Dispatch Module, Mimic Matter, Commercial Packaging Plan
const CLONE_ITEM_IDS = new Set([
  'chess_item_2_06_e_a',
  'chess_item_4_01_e_a',
  'chess_item_5_05_e_a',
  'chess_item_5_07_e_a',
]);

const isMorphItem = (gd, p) => !!p && p.kind === 'item' && !!gd.item(p.id)?.canGiveBond;
const isBondItem = (gd, p) => !!p && p.kind === 'item' && !!gd.item(p.id)?.giveBondId && !gd.item(p.id)?.canGiveBond;
const isHealerRec = (c) => !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
const isBlockerRec = (c) => !!c && basePositionClass(c) === 'melee' && (c.stats?.blockCnt ?? 1) > 0 && c.attackKind !== 'none';

function hasFreeEquipSlot(gd, policy, piece, itemRec) {
  const items = piece.items || [];
  if (!policy.accepts(items, itemRec)) return false;
  const used = policy.slotsUsed(items);
  const need = policy.occupies(itemRec) ? 1 : 0;
  return used + need <= policy.slotCap(gd.equipPerChess);
}

/**
 * Executes high-value item combos onto owned units (board or bench):
 * 1) Custom-op Isomorph pairing (`isomorphCustomOps`),
 * 2) Muelsyse cloning item targeting (Communicator / Dispatch / Mimic / Packaging Plan),
 * 3) Degenbrecher + Raid Isomorph pairing,
 * 4) High-stack (>= 150 layers) Isomorph fallback onto strongest non-member carry.
 */
export function equipComboItems(m, ps) {
  if (!ps?.isBot || ps.autoplay) return 0;
  const gd = gdOf(m, ps);
  const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
  let count = isomorphCustomOps(m, ps);

  // 2) Muelsyse cloning item targeting
  const muel = ps.allChess().find((q) => MUELSYSE_IDS.has(q.id));
  if (muel) {
    for (const item of [...ps.hand, ...(ps.temp || [])]) {
      if (!item || item.kind !== 'item' || !CLONE_ITEM_IDS.has(item.id)) continue;
      const irec = gd.item(item.id);
      if (!irec || !hasFreeEquipSlot(gd, policy, muel, irec)) continue;
      if (ok(() => ps.equip(item.uid, muel.uid))) count++;
    }
  }

  // 3) Degenbrecher + Raid Isomorph combo
  const degen = ps.allChess().find((q) => DEGEN_IDS.has(q.id) && !(q.items || []).some((it) => gd.item(it.id)?.canGiveBond));
  if (degen) {
    const morph = [...ps.hand, ...(ps.temp || [])].find((p) => isMorphItem(gd, p));
    const morphRec = morph ? gd.item(morph.id) : null;
    if (morph && morphRec && policy.accepts(degen.items || [], morphRec)) {
      const items = degen.items || [];
      const free = policy.slotCap(gd.equipPerChess) - policy.slotsUsed(items) - (policy.occupies(morphRec) ? 1 : 0);
      const hasWornRaid = items.some((it) => gd.item(it.id)?.giveBondId === 'raidShip');
      const looseRaid = [...ps.hand, ...(ps.temp || [])].find((p) => isBondItem(gd, p) && gd.item(p.id)?.giveBondId === 'raidShip');
      if (hasWornRaid && free >= 0) {
        if (ok(() => ps.equip(morph.uid, degen.uid))) count++;
      } else if (looseRaid && free >= 1) {
        if (ok(() => ps.equip(looseRaid.uid, degen.uid)) && ok(() => ps.equip(morph.uid, degen.uid))) count++;
      }
    }
  }

  // 4) High-stack (>= 150) Isomorph fallback onto strongest non-member carry
  for (const morph of [...ps.hand, ...(ps.temp || [])].filter((p) => isMorphItem(gd, p))) {
    const morphRec = gd.item(morph.id);
    if (!morphRec) continue;
    const loose = [...ps.hand, ...(ps.temp || [])].filter((p) => isBondItem(gd, p));
    let best = null;

    for (const q of ps.allChess()) {
      const items = q.items || [];
      if (items.some((it) => gd.item(it.id)?.canGiveBond) || !policy.accepts(items, morphRec)) continue;
      const free = policy.slotCap(gd.equipPerChess) - policy.slotsUsed(items) - (policy.occupies(morphRec) ? 1 : 0);
      const ownBonds = pieceBonds(gd, q, m.rules);
      const options = [];
      if (free >= 0 && items.some((it) => gd.item(it.id)?.giveBondId)) options.push(null);
      if (free >= 1) for (const X of loose) options.push(X);

      for (const X of options) {
        const bondId = X ? gd.item(X.id)?.giveBondId : items.map((it) => gd.item(it.id)?.giveBondId).find(Boolean);
        if (!bondId || bondId === 'emptyShip' || gd.modeInactiveBonds?.has(bondId) || ownBonds.includes(bondId)) continue;
        const layers = ps.bonds?.[bondId]?.layers || 0;
        if (layers < 150) continue;
        const sc = layers + (gd.chess(q.id)?.tier || 1) * 15 + (gd.isGolden(q.id) ? 30 : 0);
        if (!best || sc > best.sc) best = { q, X, sc };
      }
    }
    if (!best) continue;
    if (best.X && !ok(() => ps.equip(best.X.uid, best.q.uid))) continue;
    if (ok(() => ps.equip(morph.uid, best.q.uid))) count++;
  }

  return count;
}

export const COMBO_ISOMORPH = defineTactic({
  id: 'combo-isomorph',
  describe: 'pairs custom-op Isomorphs, Degenbrecher+Raid, high-stack Isomorphs, and Muelsyse cloning items',
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps } = ctx;
      const own = ps._botSelf;
      if (ps.isBot && !ps.autoplay && (!own || own.round === m.round)) {
        const gd = gdOf(m, ps);
        const hasDegen = ps.allChess().some((q) => DEGEN_IDS.has(q.id));
        const hasMorphOrRaid = [...ps.hand, ...(ps.temp || [])].some((p) => isMorphItem(gd, p)
          || (isBondItem(gd, p) && gd.item(p.id)?.giveBondId === 'raidShip'));
        if (hasDegen && hasMorphOrRaid) {
          const plan = own?.plan || {};
          const items = plan.items || {};
          const merge = (a, b) => Object.freeze([...new Set([...(a || []), ...b])].slice(0, 32));
          ps._botSelf = {
            round: m.round,
            plan: Object.freeze({
              ...plan,
              buy: merge(plan.buy, [SURTR_ID]),
              items: Object.freeze({ ...items, buy: merge(items.buy, [RAID_GRENADE_ID]) }),
            }),
          };
        }
      }
      return ctx.next();
    },

    equipItems(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay) equipComboItems(m, ps);
      return ctx.next();
    },

    *arrangeSteps(ctx) {
      const { match: m, player: ps, args: [opts = {}] } = ctx;
      if (!opts.final || !ps.isBot || ps.autoplay || !(m.botRehearsal > 1)) {
        return yield* ctx.next();
      }
      const gd = gdOf(m, ps);
      const degen = ps.allChess().find((q) => DEGEN_IDS.has(q.id) && pieceBonds(gd, q, m.rules).includes('raidShip'));
      if (!degen) return yield* ctx.next();

      const prevCand = opts.candidatePlans;
      const candidatePlans = function* (_m, _ps, chosen, plans) {
        const basePlans = prevCand ? (yield* prevCand(_m, _ps, chosen, plans)) : plans;
        if (chosen.some((q) => q.uid === degen.uid)) return basePlans;
        const blockers = chosen.filter((o) => isBlockerRec(gd.chess(o.id))).length;
        const healers = chosen.filter((o) => isHealerRec(gd.chess(o.id))).length;
        const dRec = gd.chess(degen.id);
        const victim = chosen
          .filter((o) => !gd.isGolden(o.id)
            && !(isBlockerRec(gd.chess(o.id)) && blockers <= 1 && !isBlockerRec(dRec))
            && !(isHealerRec(gd.chess(o.id)) && healers <= 1 && !isHealerRec(dRec)))
          .sort((a, b) => (gd.chess(a.id)?.tier || 0) - (gd.chess(b.id)?.tier || 0) || a.uid - b.uid)[0];
        if (!victim) return basePlans;
        const altChosen = chosen.map((o) => (o.uid === victim.uid ? degen : o));
        const altPlan = yield* planLayoutSteps(_m, _ps, altChosen, LAYOUT_PARAMS);
        if (altPlan && altPlan.size) {
          altPlan.lineup = new Set(altChosen.map((o) => o.uid));
          altPlan.swaps = [[victim.uid, degen.uid]];
          return [...basePlans, altPlan];
        }
        return basePlans;
      };
      return yield* ctx.next({ ...opts, candidatePlans });
    },
  },
});

export const COMBO_TACTICS = Object.freeze([COMBO_ISOMORPH]);
