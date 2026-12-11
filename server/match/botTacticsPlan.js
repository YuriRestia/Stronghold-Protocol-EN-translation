// (fork) rlbot #197, step 1 of fish-edition/ai-players/13: tactics that write legacy's own plan (ps._botSelf), for the
// goal-conditioned play of the Alliance goals. `plan-bond` is copied from server/match/botTacticsResearch.js
// (feature/bot-plan-tactics, fish-edition/ai-players/08 "A first tactic"): it adds one bond to the seat's plan bonds
// from a round on, and legacy's buying, lineup and sales follow it. Data only, never an action; no RNG: browser-safe
// and deterministic. Not in any shipped profile: it is for experiments (`botbench --profile F`), the fishing variants.
import { defineTactic } from './botTactics.js';
import { freeSlot } from './board.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };

const int = (min, max, def) => ({ type: 'int', min, max, default: def });
export const PLAN_BONDS = Object.freeze(['investShip', 'yanShip', 'sargonShip', 'victoriaShip', 'kjeragShip', 'lateranoShip', 'egirShip',
  'siracusaShip', 'kazimierzShip', 'preciShip', 'swiftShip', 'skillfulShip', 'arcaneShip', 'steadShip', 'deputShip', 'visiShip',
  'miraShip', 'raidShip', 'indomShip', 'soloShip', 'suntShip']);

export const PLAN_BOND = defineTactic({
  id: 'plan-bond',
  describe: "writes legacy's plan: adds a bond (default Investor) to the seat's plan bonds from a round on; legacy's buying, lineup and sales follow it",
  params: {
    bond: { type: 'choice', choices: PLAN_BONDS, default: 'investShip' },
    priority: int(1, 5, 3),
    fromRound: int(1, 14, 6),
  },
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const own = ps._botSelf;
      if (m.round >= p.fromRound && ps.isBot && !ps.autoplay && (!own || own.round === m.round)) {
        const bonds = (own?.plan?.bonds || []).filter((b) => b.id !== p.bond);
        const add = Object.freeze({ id: p.bond, priority: p.priority });
        ps._botSelf = { round: m.round, plan: Object.freeze({ ...(own?.plan || {}), bonds: Object.freeze([...bonds, add]) }) };
      }
      return ctx.next();
    },
  },
});

/**
 * Buys the shop's engine operators before legacy's buy loop (research 2026-12-01, ai-players/13: evobot is offered
 * Dusk in 61% of games and buys her in 4% of offers; humans buy her in 39%). `set` names the engines by Alliance:
 * yan = 夕 (+2 Yan/Arcane Stacks per operator obtained in a prep, tier 5) and 小满 (+1 Yan, tier 2). Needs a free hand
 * slot and `reserve` funds left over. Acts through the validated buy intent only; no RNG: browser-safe and deterministic.
 */
const ENGINE_SETS = Object.freeze({
  yan: Object.freeze(['chess_char_5_12_a', 'chess_char_2_04_a']),
  dusk: Object.freeze(['chess_char_5_12_a']),
});
export const TAKE_ENGINES = defineTactic({
  id: 'take-engines',
  describe: "buys the shop's engine operators (Yan: Dusk, Xiaoman) before legacy's buy loop, above a reserve",
  params: {
    set: { type: 'choice', choices: Object.keys(ENGINE_SETS), default: 'yan' },
    fromRound: int(1, 14, 1),
    reserve: int(0, 30, 0),
  },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      if (!opts?.fillOnly && ps.isBot && !ps.autoplay && m.round >= p.fromRound) {
        const gd = ps.gd || m.gd, want = ENGINE_SETS[p.set];
        for (let guard = 0; guard < 4; guard++) {
          const i = ps.shop.slots.findIndex((sl) => sl && !sl.sold && sl.kind !== 'item' && want.includes(gd.baseIdOf(sl.id))
            && ps.funds - ps.priceOf(sl) >= p.reserve);
          if (i < 0 || freeSlot(ps.hand) < 0 || !ok(() => ps.buy(i))) break;
          yield;
        }
      }
      return yield* ctx.next();
    },
  },
});

/**
 * Buys every shop operator that belongs to Alliance `bond` (any tier), above `reserve` funds and with a free hand slot,
 * before legacy's buy loop, from `fromRound` (ai-players/13: in the Kjerag games the top quartile bought 14 members
 * against 3 and saw 27 shop views with a member against 13; 14 of 21 low games never reached 3 members).
 * Validated buy intent only; no RNG.
 */
export const TAKE_MEMBERS = defineTactic({
  id: 'take-members',
  describe: "buys every shop operator of one Alliance before legacy's buy loop, above a reserve",
  params: { bond: { type: 'choice', choices: PLAN_BONDS, default: 'kjeragShip' }, fromRound: int(1, 14, 1), reserve: int(0, 30, 0), perPrep: int(1, 8, 4) },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      if (!opts?.fillOnly && ps.isBot && !ps.autoplay && m.round >= p.fromRound) {
        const gd = ps.gd || m.gd;
        for (let n = 0; n < p.perPrep; n++) {
          const i = ps.shop.slots.findIndex((sl) => sl && !sl.sold && sl.kind !== 'item' && !gd.isGolden(sl.id)
            && (gd.chess(sl.id)?.bonds || []).includes(p.bond) && ps.funds - ps.priceOf(sl) >= p.reserve);
          if (i < 0 || freeSlot(ps.hand) < 0 || !ok(() => ps.buy(i))) break;
          yield;
        }
      }
      return yield* ctx.next();
    },
  },
});

/**
 * Levels the 调度中心 BEFORE legacy's buy loop, to reach `maxLevel` by round `byRound` (a straight line, rounded down):
 * the humans of the saved games have level 5 by round 6 in half of their games, evobot at round 9 in 569 of 600.
 * `level-curve` cannot do this: it acts after the buy loop has spent the funds (ai-players/13, measured: every `shift`
 * left the level of every round unchanged). Validated levelUp intent only; no RNG.
 */
export const LEVEL_FIRST = defineTactic({
  id: 'level-first',
  describe: "levels up before the buy loop so Level 5 comes by round `byRound` (a straight line), keeping `reserve` funds; with `save` it skips the buy loop while below the line",
  params: { byRound: int(4, 12, 9), maxLevel: int(2, 6, 5), reserve: int(0, 20, 0), save: int(0, 1, 0) },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      if (!opts?.fillOnly && ps.isBot && !ps.autoplay) {
        const gd = ps.gd || m.gd;
        const cap = Math.min(p.maxLevel, gd.maxShopLevel);
        const target = Math.min(cap, 1 + Math.floor(Math.max(0, m.round - 1) * (cap - 1) / Math.max(1, p.byRound - 1)));
        for (let guard = 0; guard < 6 && !ps.offers.length && ps.shop.level < target; guard++) {
          if (ps.funds - Math.max(0, ps.shop.upgradePrice) < p.reserve || !ok(() => ps.levelUp())) break;
          yield;
        }
        // Funds are 0 to 5 when the loop starts and an upgrade costs 8 to 13 (cheaper each round it waits), so a seat
        // below its target saves: legacy's buying is skipped this prep (ai-players/13: levelling early is an economy trade).
        if (p.save && !opts?.fillOnly && m.round >= 2 && ps.shop.level < target) return undefined;
      }
      return yield* ctx.next();
    },
  },
});

export const PLAN_TACTICS = Object.freeze([PLAN_BOND, TAKE_ENGINES, TAKE_MEMBERS, LEVEL_FIRST]);
