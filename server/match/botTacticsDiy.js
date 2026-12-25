// (fork) rlbot #197 I1: a bot seat fielding custom operators (自选). Ported from research/modz-bots (diy-picks
// c72a5eea1, field-picks b286f3de4), re-platformed onto the current tactics architecture: `diyPicks` on
// defineTactic/defineProfile (botTactics.js) and a new `finishLayout` decision point (botPrep.js prepEnd, after the
// rehearsed layout is committed) replace the old research branch's own `botTacticsResearch.js` and `finishLayout`
// stub, neither of which exist on this branch. Mod Z / W picks (9fe7ba9b9) are not ported yet.
import { defineTactic, defineProfile } from './botTactics.js';
import { parseKey, inField, pieceDir, basePositionClass } from './board.js';
import { pieceBonds } from './bondsMeta.js';
import { morphSlotPolicy, ruleOption } from '../../shared/plugins/rules.js';
import { planLayoutSteps, LAYOUT_PARAMS } from './bot.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const gdOf = (m, ps) => ps.gd || m.gd;
const int = (min, max, def) => ({ type: 'int', min, max, default: def });

/**
 * Match setup (Fish 2026-11-12: "I thought I was already asking for bots to use custom operators"; ai-players/05
 * "Chen the Dawnstreak and Shu on tier 5, nothing on tier 6"; ai-players/08: the human records' favourite skill and
 * module per tier). Each choice fills one slot; a repeat is skipped.
 */
export const DIY_CHOICES = Object.freeze({
  chen: Object.freeze({ charId: 'char_1050_chen3', skillIndex: 2, uniEquipId: 'uniequip_002_chen3' }),
  shu: Object.freeze({ charId: 'char_2025_shu', skillIndex: 2, uniEquipId: 'uniequip_002_shu' }),
  wang: Object.freeze({ charId: 'char_2027_wang', skillIndex: 2, uniEquipId: 'uniequip_002_wang' }),
  kaltsit: Object.freeze({ charId: 'char_1052_kalts2', skillIndex: 1, uniEquipId: null }),
  logos: Object.freeze({ charId: 'char_4133_logos', skillIndex: 2, uniEquipId: 'uniequip_002_logos' }),
  sakiko: Object.freeze({ charId: 'char_4182_oblvns', skillIndex: 2, uniEquipId: 'uniequip_002_oblvns' }),
  haruka: Object.freeze({ charId: 'char_4202_haruka', skillIndex: 2, uniEquipId: 'uniequip_002_haruka' }),
  goldenglow: Object.freeze({ charId: 'char_377_gdglow', skillIndex: 2, uniEquipId: 'uniequip_002_gdglow' }),
  ascalon: Object.freeze({ charId: 'char_4132_ascln', skillIndex: 1, uniEquipId: 'uniequip_002_ascln' }),
  angelina2: Object.freeze({ charId: 'char_1015_aglna2', skillIndex: 2, uniEquipId: null }),
  clementia: Object.freeze({ charId: 'char_4231_clemnt', skillIndex: 1, uniEquipId: null }),
  morpheus: Object.freeze({ charId: 'char_4152_morphs', skillIndex: 2, uniEquipId: 'uniequip_002_morphs' }),
});
const DIY_OPTIONS = ['none', ...Object.keys(DIY_CHOICES)];

/** Named custom-operator presets on Tier 5 (Tier 6 empty) for rlbot #197 sweeps. */
export const DIY_PRESETS = Object.freeze({
  nothing: null,
  classic: Object.freeze({ chess_char_5_diy1_a: DIY_CHOICES.ascalon, chess_char_5_diy2_a: DIY_CHOICES.angelina2 }),
  oldmeta: Object.freeze({ chess_char_5_diy1_a: DIY_CHOICES.sakiko, chess_char_5_diy2_a: DIY_CHOICES.chen }),
  newmeta: Object.freeze({ chess_char_5_diy1_a: DIY_CHOICES.clementia, chess_char_5_diy2_a: DIY_CHOICES.morpheus }),
});

/**
 * Fills the custom operator (自选) slots at match setup (diyPicks, below) and, once bought, writes them into legacy's
 * own plan (aiPlan.js): `buy` lists the stock still available (legacy's DIY_PIECE_BONUS already favours a slotted
 * piece once it is in the plan's buy list; without a plan it is never bought), `keep` protects an owned one from
 * legacy's selling.
 */
export const DIY_PICKS = defineTactic({
  id: 'diy-picks',
  describe: 'fills the custom operator slots at match setup: two picks per tier 5 and 6',
  params: {
    preset: { type: 'choice', choices: ['custom', ...Object.keys(DIY_PRESETS)], default: 'custom' },
    t5a: { type: 'choice', choices: DIY_OPTIONS, default: 'chen' },
    t5b: { type: 'choice', choices: DIY_OPTIONS, default: 'shu' },
    t6a: { type: 'choice', choices: DIY_OPTIONS, default: 'none' },
    t6b: { type: 'choice', choices: DIY_OPTIONS, default: 'none' },
    buy: { type: 'bool', default: true },
    keep: { type: 'bool', default: true },
  },
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const own = ps._botSelf;
      if (ps.isBot && !ps.autoplay && ps.diyStock?.entries.size && (p.buy || p.keep) && (!own || own.round === m.round)) {
        const gd = gdOf(m, ps);
        const slots = new Set(ps.diyStock.entries.keys());
        const owned = ps.allChess().filter((q) => slots.has(gd.baseIdOf(q.id)));
        const hasMorph = [...ps.hand, ...(ps.temp || [])].some((it) => it && it.kind === 'item' && !!gd.item(it.id)?.canGiveBond);
        const seatBondCounts = new Map();
        for (const q of ps.allChess()) {
          for (const b of pieceBonds(gd, q, m.rules)) {
            if (b && b !== 'emptyShip') seatBondCounts.set(b, (seatBondCounts.get(b) || 0) + 1);
          }
        }
        const planBonds = new Set((own?.plan?.bonds || []).map((b) => b?.id).filter(Boolean));
        const buy = p.buy ? [...ps.diyStock.entries].filter(([id, e]) => {
          if (e.left <= 0 || owned.some((q) => gd.isGolden(q.id) && gd.baseIdOf(q.id) === id)) return false;
          if (hasMorph || owned.some((q) => gd.baseIdOf(q.id) === id)) return true;
          const coreBonds = (gd.chess(id)?.bonds || []).filter((b) => b && b !== 'emptyShip');
          return coreBonds.some((b) => (seatBondCounts.get(b) || 0) >= 2 || planBonds.has(b));
        }).map(([id]) => id) : [];
        const keep = p.keep ? owned.map((q) => q.id) : [];
        if (buy.length || keep.length) {
          const plan = own?.plan || {};
          const merge = (a, b) => Object.freeze([...new Set([...(a || []), ...b])].slice(0, 32));
          ps._botSelf = { round: m.round, plan: Object.freeze({ ...plan, ...(buy.length ? { buy: merge(plan.buy, buy) } : {}), ...(keep.length ? { keep: merge(plan.keep, keep) } : {}) }) };
        }
      }
      return ctx.next();
    },
  },
  diyPicks(p) {
    if (p.preset && p.preset !== 'custom') {
      const pre = DIY_PRESETS[p.preset];
      if (!pre) return null;
      return Object.fromEntries(Object.entries(pre).map(([slot, v]) => [slot, { ...v }]));
    }
    const out = {};
    const used = new Set();
    for (const [slot, key] of [['chess_char_5_diy1_a', p.t5a], ['chess_char_5_diy2_a', p.t5b], ['chess_char_6_diy1_a', p.t6a], ['chess_char_6_diy2_a', p.t6b]]) {
      if (key === 'none' || used.has(key)) continue;
      used.add(key);
      out[slot] = { ...DIY_CHOICES[key] };
    }
    return Object.keys(out).length ? out : null;
  },
});

const isHealerRec = (c) => !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
const isBlockerRec = (c) => !!c && basePositionClass(c) === 'melee' && (c.stats?.blockCnt ?? 1) > 0 && c.attackKind !== 'none';
const isMorphItem = (gd, p) => !!p && p.kind === 'item' && !!gd.item(p.id)?.canGiveBond;
const isBondItem = (gd, p) => !!p && p.kind === 'item' && !!gd.item(p.id)?.giveBondId && !gd.item(p.id)?.canGiveBond;

/**
 * Pairs held 变形同构体 + bond items onto owned custom operators (board or bench) when beneficial:
 * Ascalon strongly prefers 谢拉格 (kjeragShip), emptyShip picks (e.g. Sakiko) join the highest-value
 * active alliance, and core-alliance picks only take a 2nd alliance when the seat already invests in it.
 */
export function isomorphCustomOps(m, ps) {
  if (!ps?.isBot || ps.autoplay || !ps.diy) return 0;
  const gd = gdOf(m, ps);
  const slots = new Set(Object.keys(ps.diy || {}));
  if (!slots.size) return 0;
  const isPick = (q) => q?.kind === 'chess' && slots.has(gd.baseIdOf(q.id));
  const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);

  const bondScore = (bondId) => {
    if (!bondId || bondId === 'emptyShip' || gd.modeInactiveBonds?.has(bondId)) return 0;
    const b = ps.bonds?.[bondId];
    return b ? (b.layers || 0) + (b.count || 0) * 10 + (b.active ? 50 : 0) : 0;
  };

  let paired = 0;
  for (const morph of [...ps.hand, ...(ps.temp || [])].filter((p) => isMorphItem(gd, p))) {
    const morphRec = gd.item(morph.id);
    if (!morphRec) continue;
    const picks = ps.allChess().filter((q) => isPick(q) && !(q.items || []).some((it) => gd.item(it.id)?.canGiveBond));
    const loose = [...ps.hand, ...(ps.temp || [])].filter((p) => isBondItem(gd, p));
    let best = null;

    for (const q of picks) {
      const items = q.items || [];
      if (!policy.accepts(items, morphRec)) continue;
      const free = policy.slotCap(gd.equipPerChess) - policy.slotsUsed(items) - (policy.occupies(morphRec) ? 1 : 0);
      const options = [];
      if (free >= 0 && items.some((it) => gd.item(it.id)?.giveBondId)) options.push(null);
      if (free >= 1) for (const X of loose) options.push(X);
      if (!options.length) continue;

      const ownBonds = pieceBonds(gd, q, m.rules);
      const isEmpty = ownBonds.every((b) => !b || b === 'emptyShip');
      const charId = gd.chess(q.id)?.charId;

      for (const X of options) {
        const targetBond = X ? gd.item(X.id)?.giveBondId : items.map((it) => gd.item(it.id)?.giveBondId).find(Boolean);
        if (!targetBond || targetBond === 'emptyShip' || gd.modeInactiveBonds?.has(targetBond) || ownBonds.includes(targetBond)) continue;
        const bSc = bondScore(targetBond);
        if (!isEmpty && bSc <= 0) continue;
        let sc = bSc + (gd.isGolden(q.id) ? 30 : 0);
        if (charId === 'char_4132_ascln' && targetBond === 'kjeragShip') sc += 500;
        if (isEmpty) sc += 200;
        if (!best || sc > best.sc) best = { q, X, sc };
      }
    }

    if (!best) continue;
    if (best.X && !ok(() => ps.equip(best.X.uid, best.q.uid))) continue;
    if (ok(() => ps.equip(morph.uid, best.q.uid))) paired++;
  }
  return paired;
}

/**
 * Equips Isomorph pairings onto custom ops and injects rehearsal-tested custom-op lineup candidates
 * inside `arrangeSteps` (never blindly overwriting the rehearsed board post-hoc).
 */
export const FIELD_PICKS = defineTactic({
  id: 'field-picks',
  describe: 'isomorphs custom ops and injects rehearsal-tested custom-op lineup candidates into arrangeSteps',
  params: { fromRound: int(1, 14, 6), max: int(1, 4, 2) },
  at: {
    equipItems(ctx) {
      const { match: m, player: ps } = ctx;
      if (ps.isBot && !ps.autoplay && ps.diy) isomorphCustomOps(m, ps);
      return ctx.next();
    },
    *arrangeSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts = {}] } = ctx;
      if (!opts.final || !ps.isBot || ps.autoplay || m.round < p.fromRound || !ps.diy || !(m.botRehearsal > 1)) {
        return yield* ctx.next();
      }
      const gd = gdOf(m, ps);
      const slots = new Set(Object.keys(ps.diy || {}));
      const isPick = (q) => q?.kind === 'chess' && slots.has(gd.baseIdOf(q.id));
      const prevCand = opts.candidatePlans;
      const candidatePlans = function* (_m, _ps, chosen, plans) {
        const basePlans = prevCand ? (yield* prevCand(_m, _ps, chosen, plans)) : plans;
        const chosenUids = new Set(chosen.map((q) => q.uid));
        const chosenBonds = new Set();
        for (const q of chosen) {
          for (const b of pieceBonds(gd, q, _m.rules)) if (b && b !== 'emptyShip') chosenBonds.add(b);
        }
        const eligible = _ps.allChess().filter((q) => {
          if (!isPick(q) || chosenUids.has(q.uid)) return false;
          if (gd.isGolden(q.id)) return true;
          return pieceBonds(gd, q, _m.rules).some((b) => b && b !== 'emptyShip' && chosenBonds.has(b));
        });
        if (!eligible.length) return basePlans;

        const added = [];
        for (const q of eligible.slice(0, p.max)) {
          const blockers = chosen.filter((o) => isBlockerRec(gd.chess(o.id))).length;
          const healers = chosen.filter((o) => isHealerRec(gd.chess(o.id))).length;
          const qRec = gd.chess(q.id);
          const victim = chosen
            .filter((o) => !isPick(o) && !gd.isGolden(o.id)
              && !(isBlockerRec(gd.chess(o.id)) && blockers <= 1 && !isBlockerRec(qRec))
              && !(isHealerRec(gd.chess(o.id)) && healers <= 1 && !isHealerRec(qRec)))
            .sort((a, b) => (gd.chess(a.id)?.tier || 0) - (gd.chess(b.id)?.tier || 0) || a.uid - b.uid)[0];
          if (!victim) continue;
          const altChosen = chosen.map((o) => (o.uid === victim.uid ? q : o));
          const altPlan = yield* planLayoutSteps(_m, _ps, altChosen, LAYOUT_PARAMS);
          if (altPlan && altPlan.size) {
            altPlan.lineup = new Set(altChosen.map((o) => o.uid));
            altPlan.swaps = [[victim.uid, q.uid]];
            added.push(altPlan);
          }
        }
        return added.length ? [...basePlans, ...added] : basePlans;
      };
      return yield* ctx.next({ ...opts, candidatePlans });
    },
  },
});

/** The move, for a direct call (tests) or from the tactic above. Returns the number of pieces swapped onto the board. */
export function fieldPicks(m, ps, max = 2) {
  const gd = gdOf(m, ps);
  const slots = new Set(Object.keys(ps.diy || {}));
  const isPick = (q) => q?.kind === 'chess' && slots.has(gd.baseIdOf(q.id));
  const onBoard = new Set([...ps.board.values()].filter(isPick).map((q) => q.uid));
  const off = [...ps.hand, ...(ps.temp || [])].filter((q) => isPick(q) && !onBoard.has(q.uid));
  let moved = 0;
  for (const q of off) {
    if (moved >= max) break;
    const board = [...ps.board.entries()].filter(([, o]) => o?.kind === 'chess');
    const recs = new Map(board.map(([k, o]) => [k, gd.chess(o.id)]));
    const blockers = board.filter(([k]) => isBlockerRec(recs.get(k))).length, healers = board.filter(([k]) => isHealerRec(recs.get(k))).length;
    const qRec = gd.chess(q.id);
    const cands = board.filter(([k, o]) => !isPick(o) && !gd.isGolden(o.id)
      && !(isBlockerRec(recs.get(k)) && blockers <= 1 && !isBlockerRec(qRec)) && !(isHealerRec(recs.get(k)) && healers <= 1 && !isHealerRec(qRec)))
      .sort((x, y) => (recs.get(x[0])?.tier || 0) - (recs.get(y[0])?.tier || 0) || (x[0] < y[0] ? -1 : 1));
    for (const [k, o] of cands) {
      const [r, c] = parseKey(k);
      if (!inField(r, c)) continue;
      if (ok(() => ps.move(q.uid, { area: 'board', row: r, col: c }, pieceDir(o)))) { moved++; break; }
    }
  }
  return moved;
}

export const DIY_TACTICS = Object.freeze([DIY_PICKS, FIELD_PICKS]);

/** Opt-in profile (botbench --bot fish-diy): both tactics, legacy below. */
export const DIY_PROFILE_ID = 'fish-diy';
export const FISH_DIY_PROFILES = Object.freeze([
  defineProfile({ id: DIY_PROFILE_ID, tactics: [DIY_PICKS, FIELD_PICKS] }),
]);
