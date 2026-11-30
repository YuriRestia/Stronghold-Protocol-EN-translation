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

export const PLAN_TACTICS = Object.freeze([PLAN_BOND, TAKE_ENGINES]);
