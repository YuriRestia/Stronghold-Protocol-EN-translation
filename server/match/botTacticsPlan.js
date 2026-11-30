// (fork) rlbot #197, step 1 of fish-edition/ai-players/13: tactics that write legacy's own plan (ps._botSelf), for the
// goal-conditioned play of the Alliance goals. `plan-bond` is copied from server/match/botTacticsResearch.js
// (feature/bot-plan-tactics, fish-edition/ai-players/08 "A first tactic"): it adds one bond to the seat's plan bonds
// from a round on, and legacy's buying, lineup and sales follow it. Data only, never an action; no RNG: browser-safe
// and deterministic. Not in any shipped profile: it is for experiments (`botbench --profile F`), the fishing variants.
import { defineTactic } from './botTactics.js';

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

export const PLAN_TACTICS = Object.freeze([PLAN_BOND]);
