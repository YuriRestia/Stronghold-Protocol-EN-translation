// (fork) rlbot #197: diverse exploration tactics for generating varied training trajectories.
// Pure ESM, browser-safe, deterministic (randomness comes only from `m.rngBots()`).
import { defineTactic, PASS } from './botTactics.js';
import { freeSlot } from './board.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const int = (min, max, def) => ({ type: 'int', min, max, default: def });
const num = (min, max, def) => ({ type: 'number', min, max, default: def });

function collectLegalActions(m, ps) {
  const actions = [];
  const gd = ps.gd || m.gd;
  const freeHand = freeSlot(ps.hand) >= 0;
  for (let i = 0; i < ps.shop.slots.length; i++) {
    const s = ps.shop.slots[i];
    if (!s || s.sold) continue;
    if (ps.priceOf(s) > ps.funds) continue;
    if (s.kind === 'chess' && !freeHand && !ps.completesChessMerge(s.id)) continue;
    if (s.kind === 'item' && !freeHand) continue;
    actions.push(() => ok(() => ps.buy(i)));
  }
  const refPrice = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
  if (ps.funds >= refPrice) actions.push(() => ok(() => ps.refresh()));
  if (ps.shop.level < gd.maxShopLevel && ps.funds >= Math.max(0, ps.shop.upgradePrice) && !ps.offers.length) {
    actions.push(() => ok(() => ps.levelUp()));
  }
  if (!ps.shop.frozen) actions.push(() => ok(() => ps.freeze()));
  for (const p of ps.hand) {
    if (!p) continue;
    if (p.kind === 'chess') actions.push(() => ok(() => ps.sell(p.uid)));
    else if (p.kind === 'item') {
      const target = [...ps.board.values()].find((u) => u && u.kind === 'chess');
      if (target) actions.push(() => ok(() => ps.equip(p.uid, target.uid)));
    }
  }
  return actions;
}

function maybeInject(ctx) {
  const { match: m, player: ps, params: p } = ctx;
  if (!ps.isBot || ps.autoplay || m.round < p.fromRound) return;
  const st = ctx.state();
  st.injected = st.injected || 0;
  if (st.injected >= p.maxActions) return;
  if (m.rngBots() >= p.prob) return;
  const legal = collectLegalActions(m, ps);
  if (!legal.length) return;
  const idx = Math.floor(m.rngBots() * legal.length);
  if (legal[idx]()) st.injected += 1;
}

/**
 * Injects up to `maxActions` (default 3) deterministic pseudorandom legal actions per game across prep phases,
 * then hands control to the rest of the tactic stack.
 */
export const INJECT_RANDOM = defineTactic({
  id: 'inject-random',
  describe: 'injects up to N=3 pseudorandom legal actions per game to diversify training trajectories',
  params: {
    maxActions: int(0, 10, 3),
    prob: num(0, 1, 0.25),
    fromRound: int(1, 14, 1),
  },
  at: {
    sellJunk(ctx) { maybeInject(ctx); return ctx.next(); },
    *buyLoopSteps(ctx) { maybeInject(ctx); return yield* ctx.next(); },
    levelUp(ctx) { maybeInject(ctx); return ctx.next(); },
    maybeFreeze(ctx) { maybeInject(ctx); return ctx.next(); },
    equipItems(ctx) { maybeInject(ctx); return ctx.next(); },
  },
});

/**
 * Forces Strategy (band) selection to sample from all active Strategies rather than collapsing onto Goliath/Jessica.
 */
export const FORCE_BAND = defineTactic({
  id: 'force-band',
  describe: 'diversifies opening Strategy selection using deterministic m.rngBots() draws',
  params: {
    mode: { type: 'choice', choices: ['random', 'econ', 'bond', 'low-lp'], default: 'random' },
  },
  at: {
    pickBand(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const gd = ps?.gd || m.gd;
      const ids = gd.bandIds().filter((id) => !gd.bandBondIds(id).some((b) => gd.modeInactiveBonds.has(b)));
      if (!ids.length) return PASS;
      let pool = ids;
      if (p.mode === 'bond') pool = ids.filter((id) => gd.bandBondIds(id).some((b) => gd.bond(b)?.isCore));
      else if (p.mode === 'econ') pool = ids.filter((id) => /资金|刷新|费用|投资|利率/.test(String(gd.band(id)?.desc || '')));
      else if (p.mode === 'low-lp') pool = ids.filter((id) => gd.startLp(id) <= 28);
      if (!pool.length) pool = ids;
      return pool[Math.floor(m.rngBots() * pool.length)];
    },
  },
});

/**
 * Steers economy/shop playstyles toward under-explored regions (hyper-roll, greedy-level, item-heavy, high-tier, sell-cycle).
 */
export const STEER_PLAYSTYLE = defineTactic({
  id: 'steer-playstyle',
  describe: 'steers bot into varied economy/shop regimes for diverse training records',
  params: {
    style: { type: 'choice', choices: ['none', 'hyper-roll', 'greedy-level', 'item-heavy', 'high-tier', 'sell-cycle'], default: 'none' },
    fromRound: int(1, 14, 1),
  },
  at: {
    levelUp(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      if (p.style === 'greedy-level' && m.round >= p.fromRound && !ps.offers.length) {
        const gd = ps.gd || m.gd;
        if (ps.shop.level < gd.maxShopLevel && ps.funds >= Math.max(0, ps.shop.upgradePrice)) {
          ok(() => ps.levelUp());
        }
      }
      return ctx.next();
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      const gd = ps.gd || m.gd;
      if (!opts?.fillOnly && m.round >= p.fromRound && p.style !== 'none') {
        if (p.style === 'hyper-roll') {
          for (let g = 0; g < 3 && ps.funds >= gd.refreshPrice + 2; g++) {
            if (ok(() => ps.refresh())) yield;
            else break;
          }
        } else if (p.style === 'item-heavy') {
          for (let i = 0; i < ps.shop.slots.length; i++) {
            const s = ps.shop.slots[i];
            if (s && !s.sold && s.kind === 'item' && ps.priceOf(s) <= ps.funds && freeSlot(ps.hand) >= 0) {
              if (ok(() => ps.buy(i))) yield;
            }
          }
        } else if (p.style === 'high-tier') {
          for (let i = 0; i < ps.shop.slots.length; i++) {
            const s = ps.shop.slots[i];
            if (s && !s.sold && s.kind === 'chess' && (gd.tierOf(s.id) || 0) >= 4 && ps.priceOf(s) <= ps.funds && freeSlot(ps.hand) >= 0) {
              if (ok(() => ps.buy(i))) yield;
            }
          }
        } else if (p.style === 'sell-cycle') {
          for (let i = 0; i < ps.shop.slots.length; i++) {
            const s = ps.shop.slots[i];
            if (s && !s.sold && s.kind === 'chess' && (gd.tierOf(s.id) || 0) <= 2 && ps.priceOf(s) <= ps.funds && freeSlot(ps.hand) >= 0) {
              const before = new Set(ps.allChess().map((q) => q.uid));
              if (ok(() => ps.buy(i))) {
                yield;
                const bought = ps.hand.find((q) => q && !before.has(q.uid));
                if (bought && ps.deployCount >= ps.deployCap && ok(() => ps.sell(bought.uid))) yield;
              }
            }
          }
        }
      }
      return yield* ctx.next();
    },
  },
});

export const EXPLORE_TACTICS = Object.freeze([INJECT_RANDOM, FORCE_BAND, STEER_PLAYSTYLE]);
