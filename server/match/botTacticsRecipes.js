// (fork) rlbot #197: Case-Based Placement Recipe Library tactic (`recipe-arrange`, orca-neon 14-rlbot-architecture-decisions.md §1).
// Pure ESM, browser-safe, deterministic (zero Math.random, zero Node built-ins).

import { defineTactic, PASS } from './botTactics.js';
import { canPlace, parseKey, tileKey, basePositionClass } from './board.js';
import { normDir } from '../sim/dir.js';
import { planLayoutSteps, LAYOUT_PARAMS } from './bot.js';
import { registerModel, getModel } from './ml/modelRegistry.js';

export const RECIPES_MODEL_KEY = 'bot-placement-recipes';

/** Register loaded `data/bot-placement-recipes.json` object for runtime lookup. */
export function registerPlacementRecipes(recipesJson) {
  return registerModel(RECIPES_MODEL_KEY, recipesJson);
}

/**
 * Canonical semantic role for a chess piece (used identically by offline extractor and online greedy matcher).
 */
export function classifyPieceRole(gd, piece) {
  const id = piece.id || piece.chessId;
  const rec = gd?.chess?.(id);
  if (!rec) return 'other';
  if (rec.dmgType === 'heal' || rec.attackKind === 'heal') return 'medic';
  const pos = basePositionClass(rec);
  const bonds = rec.bonds || [];
  if (pos === 'melee' && (rec.stats?.blockCnt ?? 1) > 0 && rec.tier <= 4) return 'blocker_tank';
  if (bonds.includes('egirShip') && rec.tier >= 4) return 'aegir_devourer';
  if (pos === 'ranged' && rec.tier >= 4) return 'carry_ranged';
  if (pos === 'melee' && rec.tier >= 4) return 'carry_melee';
  if (bonds.includes('lateranoShip') || bonds.includes('kjeragShip')) return 'stacker_around';
  return pos === 'melee' ? 'blocker_tank' : 'other';
}

/**
 * Deterministic O(U * S) greedy assignment of `chosen` pieces to `recipe.slots` on legal tiles,
 * filling any remaining pieces via `planLayoutSteps`.
 */
export function* applyRecipeSteps(m, ps, chosen, recipe) {
  if (!recipe || !Array.isArray(recipe.slots) || !chosen?.length) return null;
  const gd = ps.gd || m.gd;
  const deploy = ps.deployMap();
  const plan = new Map();
  const usedUids = new Set();
  const usedTiles = new Set();

  const tryAssign = (piece, slot) => {
    const rec = gd.chess(piece.id);
    if (!rec || !canPlace(deploy, slot.r, slot.c, rec)) return false;
    const tk = tileKey(slot.r, slot.c);
    if (usedTiles.has(tk)) return false;
    usedTiles.add(tk);
    usedUids.add(piece.uid);
    plan.set(piece.uid, `${tk}:${normDir(slot.dir || 'RIGHT')}`);
    return true;
  };

  const slots = [...recipe.slots].sort((a, b) => (b.priority || 0) - (a.priority || 0));

  // Pass 1: exact pinChars matches
  for (const sl of slots) {
    if (!sl.pinChars?.length) continue;
    const match = chosen.find((p) => !usedUids.has(p.uid) && sl.pinChars.includes(gd.baseIdOf(p.id)));
    if (match) tryAssign(match, sl);
  }

  // Pass 2: semantic role matches
  for (const sl of slots) {
    const tk = tileKey(sl.r, sl.c);
    if (usedTiles.has(tk)) continue;
    const match = chosen.find((p) => !usedUids.has(p.uid) && classifyPieceRole(gd, p) === sl.role);
    if (match) tryAssign(match, sl);
  }

  // Pass 3: place remaining pieces using legacy exposure layout on unoccupied tiles
  const rem = chosen.filter((p) => !usedUids.has(p.uid));
  if (rem.length) {
    const restPlan = yield* planLayoutSteps(m, ps, rem, LAYOUT_PARAMS, { occupied: usedTiles });
    for (const [uid, val] of restPlan) plan.set(uid, val);
  }
  return plan;
}

export const RECIPE_ARRANGE = defineTactic({
  id: 'recipe-arrange',
  describe: 'injects simulator-pruned placement recipes into arrangeSteps rehearsal candidates',
  params: {
    maxRecipes: { type: 'int', min: 1, max: 4, default: 2 },
    modelKey: { type: 'string', default: RECIPES_MODEL_KEY, maxLen: 128 },
  },
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts = {}] } = ctx;
      const lib = getModel(p.modelKey);
      if (!lib?.buckets || !opts.final || !(m.botRehearsal > 1)) return yield* ctx.next();
      const kind = m.wave ? 'normal' : (m.round === m.gd.hiddenRound ? 'hidden' : 'boss');
      const bossId = kind === 'normal' ? '' : (kind === 'hidden' ? m.hiddenBossId : m.bossId) || '';
      const key = `${m.stageId}|${kind}|${bossId}`;
      const recipes = (lib.buckets[key] || []).slice(0, p.maxRecipes);
      if (!recipes.length) return yield* ctx.next();

      const prevCand = opts.candidatePlans;
      const candidatePlans = function* (_m, _ps, chosen, plans) {
        const basePlans = prevCand ? (yield* prevCand(_m, _ps, chosen, plans)) : plans;
        const added = [];
        for (const rec of recipes) {
          const pl = yield* applyRecipeSteps(_m, _ps, chosen, rec);
          if (pl && pl.size) added.push(pl);
        }
        return added.length ? [...added, ...basePlans] : basePlans;
      };
      return yield* ctx.next({ ...opts, candidatePlans });
    },
  },
});

export const RECIPE_TACTICS = Object.freeze([RECIPE_ARRANGE]);
