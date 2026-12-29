// (fork) #197 Cycle 1: Parameterized Tactics v2 (`level-curve-v2`, `econ-guard-v2`) & MAP-Elites genome builder.
// Pure ESM, browser-safe, deterministic: zero RNG, zero Node built-ins.

import { defineTactic } from './botTactics.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const gdOf = (m, ps) => ps.gd || m.gd;
const int = (min, max, def) => ({ type: 'int', min, max, default: def });
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Parameterized macro shop-leveling tactic: upgrades Dispatch Center before legacy's buy loop
 * when round, current level, funds reserve, and LP thresholds are met.
 */
export const LEVEL_CURVE_V2 = defineTactic({
  id: 'level-curve-v2',
  describe: 'parameterized macro shop leveling curve (fromRound..maxRound, targetLevel, reserve, minLp)',
  params: {
    fromRound: int(1, 14, 2),
    maxRound: int(2, 15, 13),
    targetLevel: int(2, 6, 5),
    reserve: int(0, 24, 2),
    minLp: int(0, 35, 6),
  },
  at: {
    levelUp(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const gd = gdOf(m, ps);
      const maxLvl = gd?.maxShopLevel || 6;
      const target = Math.min(maxLvl, p.targetLevel);
      if (m.round >= p.fromRound && m.round <= p.maxRound && ps.shop.level < target && ps.lp >= p.minLp && !ps.offers?.length) {
        for (let guard = 0; guard < 3 && ps.shop.level < target; guard++) {
          const cost = ps.upgradePrice?.() ?? Infinity;
          if (ps.funds - cost < p.reserve) break;
          if (!ok(() => ps.levelUp())) break;
        }
      }
      return ctx.next();
    },
  },
});

/**
 * Parameterized economy guard: preserves funds above `keepInterest` or limits early refreshes
 * before `earlyCut` by temporarily raising effective reserve via `ctx.next(opts)` / pre-check.
 */
export const ECON_GUARD_V2 = defineTactic({
  id: 'econ-guard-v2',
  describe: 'parameterized economy pacing guard (earlyCut, maxRefreshEarly, keepInterest)',
  params: {
    earlyCut: int(2, 11, 5),
    maxRefreshEarly: int(0, 6, 1),
    keepInterest: int(0, 20, 0),
  },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts = {}] } = ctx;
      if (m.round < p.earlyCut && (ps.stats?.paidRefreshesThisRound || 0) >= p.maxRefreshEarly && ps.funds < p.keepInterest) {
        return undefined;
      }
      return yield* ctx.next(opts);
    },
    spendDown(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      if (m.round < p.earlyCut && ps.funds <= p.keepInterest) return undefined;
      return ctx.next();
    },
  },
});

export const TACTICS_V2 = Object.freeze([LEVEL_CURVE_V2, ECON_GUARD_V2]);

const DIY_PRESET_NAMES = Object.freeze(['nothing', 'classic', 'oldmeta', 'newmeta']);
const ITEM_SETS = Object.freeze(['stack', 'coin', 'both']);

/**
 * Convert a bounded genome object into a valid `profileFromData` profile JSON.
 * Pure & deterministic.
 * @param {string} id
 * @param {Record<string, number>} genome
 * @param {{ surrogateModel?: object|null, vstateModel?: object|null }} [opts]
 */
export function buildEvoProfileDef(id, genome = {}, { surrogateModel = null, vstateModel = null } = {}) {
  const g = genome || {};
  const sellFromRound = clamp(Math.round(g.sellFromRound ?? 9), 0, 14);
  const sellMaxTier = clamp(Math.round(g.sellMaxTier ?? 2), 1, 5);
  const itemSetIdx = clamp(Math.round(g.itemSetIdx ?? 2), 0, 2);
  const itemFromRound = clamp(Math.round(g.itemFromRound ?? 5), 1, 14);
  const itemReserve = clamp(Math.round(g.itemReserve ?? 9), 0, 30);

  const lvlFromRound = clamp(Math.round(g.lvlFromRound ?? 2), 1, 14);
  const lvlMaxRound = clamp(Math.round(g.lvlMaxRound ?? 12), lvlFromRound, 15);
  const lvlTarget = clamp(Math.round(g.lvlTarget ?? 5), 2, 6);
  const lvlReserve = clamp(Math.round(g.lvlReserve ?? 2), 0, 24);
  const lvlMinLp = clamp(Math.round(g.lvlMinLp ?? 6), 0, 35);

  const econEarlyCut = clamp(Math.round(g.econEarlyCut ?? 4), 2, 11);
  const econMaxRefreshEarly = clamp(Math.round(g.econMaxRefreshEarly ?? 2), 0, 6);
  const econKeepInterest = clamp(Math.round(g.econKeepInterest ?? 0), 0, 20);

  const useCompRouter = (g.useCompRouter ?? 0) >= 0.5;
  const useComboIso = (g.useComboIso ?? 0) >= 0.5;
  const diyIdx = clamp(Math.round(g.diyIdx ?? 0), 0, 3);
  const fieldDiyFromRound = clamp(Math.round(g.fieldDiyFromRound ?? 6), 1, 14);
  const surrogateTopM = clamp(Math.round(g.surrogateTopM ?? 0), 0, 5);

  const usePrtsDraft = (g.usePrtsDraft ?? 0) >= 0.5;
  const prtsDiyT6 = (g.prtsDiyT6 ?? 0) >= 0.5;
  const usePrtsItems = (g.usePrtsItems ?? 0) >= 0.5;
  const usePrtsPlace = (g.usePrtsPlace ?? 0) >= 0.5;
  const useVStateLevel = (g.useVStateLevel ?? 0) >= 0.5;
  const vstateLevelMin = Math.round(clamp(Number(g.vstateLevelMin ?? 0.015), 0.005, 0.05) * 10000) / 10000;

  const tactics = [];
  if (usePrtsItems || usePrtsPlace) {
    tactics.push({ tactic: 'prts-preamble', params: { stance: 'auto' } });
  }
  if (usePrtsDraft) {
    tactics.push('prts-draft');
  }
  if (prtsDiyT6) {
    tactics.push('prts-diy-t6');
  } else {
    const preset = DIY_PRESET_NAMES[diyIdx];
    if (preset !== 'nothing') {
      tactics.push({ tactic: 'diy-picks', params: { preset } });
      tactics.push({ tactic: 'field-picks', params: { fromRound: fieldDiyFromRound, max: 2 } });
    }
  }
  if (useCompRouter) {
    tactics.push({ tactic: 'comp-router', params: { mode: 'adaptive' } });
  }
  if (useComboIso) {
    tactics.push({ tactic: 'combo-isomorph' });
  }
  const models = {};
  if (vstateModel && useVStateLevel) {
    models.vstate = vstateModel;
    tactics.push({
      tactic: 'vstate-shop',
      params: { buyGainMin: 0.99, levelGainMin: vstateLevelMin, fromRound: 2 },
    });
  }
  tactics.push({
    tactic: 'level-curve-v2',
    params: {
      fromRound: lvlFromRound,
      maxRound: lvlMaxRound,
      targetLevel: lvlTarget,
      reserve: lvlReserve,
      minLp: lvlMinLp,
    },
  });
  tactics.push({
    tactic: 'econ-guard-v2',
    params: {
      earlyCut: econEarlyCut,
      maxRefreshEarly: econMaxRefreshEarly,
      keepInterest: econKeepInterest,
    },
  });
  tactics.push({ tactic: 'sell-singles', params: { fromRound: sellFromRound, maxTier: sellMaxTier } });
  tactics.push({
    tactic: 'plan-items',
    params: { set: ITEM_SETS[itemSetIdx], fromRound: itemFromRound, reserve: itemReserve },
  });
  if (usePrtsItems) {
    tactics.push({ tactic: 'prts-items', params: { useLastPrepSearch: false } });
  }
  if (usePrtsPlace) {
    tactics.push({ tactic: 'prts-placement', params: { useLastPrepSearch: false } });
  }

  if (surrogateModel && surrogateTopM >= 1) {
    models.surrogate = surrogateModel;
    tactics.push({ tactic: 'surrogate-arrange', params: { generateN: 16, topM: surrogateTopM } });
  }

  return {
    id,
    ...(Object.keys(models).length ? { models } : {}),
    tactics,
  };
}
