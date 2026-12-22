// (fork) rlbot #197 I1: a bot seat fielding custom operators (自选). Ported from research/modz-bots (diy-picks
// c72a5eea1, field-picks b286f3de4), re-platformed onto the current tactics architecture: `diyPicks` on
// defineTactic/defineProfile (botTactics.js) and a new `finishLayout` decision point (botPrep.js prepEnd, after the
// rehearsed layout is committed) replace the old research branch's own `botTacticsResearch.js` and `finishLayout`
// stub, neither of which exist on this branch. Mod Z / W picks (9fe7ba9b9) are not ported yet.
import { defineTactic, defineProfile } from './botTactics.js';
import { parseKey, inField, pieceDir, basePositionClass } from './board.js';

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
        const buy = p.buy ? [...ps.diyStock.entries].filter(([id, e]) => e.left > 0 && !owned.some((q) => gd.isGolden(q.id) && gd.baseIdOf(q.id) === id)).map(([id]) => id) : [];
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

/**
 * diy-picks buys the custom pieces, but legacy's lineup seldom fields them: they have no Alliance, and the lineup is
 * scored on Alliances (research finding, 2026-11-17, #128: a custom piece on the board in about 1 round of 50).
 * After the rehearsed layout is committed (finishLayout, botPrep.js), this swaps each owned custom piece that is off
 * the board onto the tile of the weakest ordinary operator it can legally take (PlayerState.move swaps the two):
 * never another custom piece, an elite (merged) one, or the board's only blocker or healer.
 */
export const FIELD_PICKS = defineTactic({
  id: 'field-picks',
  describe: 'after the rehearsed layout, swaps owned custom pieces onto the board in place of the weakest operators',
  params: { fromRound: int(1, 14, 6), max: int(1, 4, 2) },
  at: {
    finishLayout(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      if (ps.isBot && !ps.autoplay && m.round >= p.fromRound && ps.diy) fieldPicks(m, ps, p.max);
      return ctx.next();
    },
  },
});

const isHealerRec = (c) => !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
const isBlockerRec = (c) => !!c && basePositionClass(c) === 'melee' && (c.stats?.blockCnt ?? 1) > 0 && c.attackKind !== 'none';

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
