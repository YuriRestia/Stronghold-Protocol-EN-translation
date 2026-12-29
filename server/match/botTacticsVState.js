// (fork) #197 Cycle 1: GBDT V(state)-guided macro shop & level tactic (`vstate-shop`).
// Pure ESM, browser-safe: zero Node built-ins, zero Math.random.

import { defineTactic } from './botTactics.js';
import { getModel } from './ml/modelRegistry.js';
import { gbdtPredict } from './ml/gbdt.js';
import { extractLiveStateFeatures } from './ml/stateFeatures.js';
import { freeSlot } from './board.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const modelKeyParam = { type: 'string', default: 'vstate', maxLen: 128 };
const num = (min, max, def) => ({ type: 'number', min, max, default: def });
const int = (min, max, def) => ({ type: 'int', min, max, default: def });

/**
 * Value-guided macro shop/level tactic: evaluates `gbdtPredict(vstate, stateFeatures)`
 * for leveling up and for each affordable shop operator before handing off to `ctx.next()`.
 */
export const VSTATE_SHOP = defineTactic({
  id: 'vstate-shop',
  describe: 'GBDT V(state)-guided macro shop buys and level-ups before fallback tactics',
  params: {
    modelKey: modelKeyParam,
    buyGainMin: num(0, 1, 0.005),
    levelGainMin: num(0, 0.2, 0.01),
    fromRound: int(1, 14, 2),
  },
  at: {
    levelUp(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const model = getModel(p.modelKey);
      if (model && m.round >= p.fromRound && !ps.offers?.length) {
        const gd = ps.gd || m.gd;
        const maxLvl = gd?.maxShopLevel || 6;
        for (let guard = 0; guard < 2 && ps.shop.level < maxLvl; guard++) {
          const cost = ps.upgradePrice?.() ?? Infinity;
          if (ps.funds < cost) break;
          const vBase = gbdtPredict(model, extractLiveStateFeatures(m, ps));
          const vLvl = gbdtPredict(model, extractLiveStateFeatures(m, ps, { deltaShopLevel: 1, deltaFunds: -cost }));
          if (vLvl - vBase < p.levelGainMin) break;
          if (!ok(() => ps.levelUp())) break;
        }
      }
      return ctx.next();
    },
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts = {}] } = ctx;
      const model = getModel(p.modelKey);
      if (model && !opts?.fillOnly && m.round >= p.fromRound && p.buyGainMin < 0.95) {
        for (let guard = 0; guard < 4; guard++) {
          if (freeSlot(ps.hand) < 0) break;
          const vBase = gbdtPredict(model, extractLiveStateFeatures(m, ps));
          let bestIdx = -1;
          let bestGain = p.buyGainMin;
          const slots = ps.shop?.slots || [];
          for (let i = 0; i < slots.length; i++) {
            const sl = slots[i];
            if (!sl || sl.sold || sl.kind !== 'chess') continue;
            const cost = ps.priceOf(sl);
            if (ps.funds < cost) continue;
            const vBuy = gbdtPredict(model, extractLiveStateFeatures(m, ps, { addUnitId: sl.id, deltaFunds: -cost }));
            const gain = vBuy - vBase;
            if (gain > bestGain) {
              bestGain = gain;
              bestIdx = i;
            }
          }
          if (bestIdx < 0 || !ok(() => ps.buy(bestIdx))) break;
          yield;
        }
      }
      return yield* ctx.next(opts);
    },
  },
});

export const VSTATE_TACTICS = Object.freeze([VSTATE_SHOP]);
