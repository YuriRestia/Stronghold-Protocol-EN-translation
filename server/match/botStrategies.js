// Registry only: implementations import the contract, not this module, to avoid registration/import cycles.
// The external host is loaded by llmGate.js, and only on a dev checkout (§35.66). A release has no `external` id.
import { createBotRegistry, defineBotStrategy } from './botStrategyContract.js';
import { EXTERNAL_BOT, llmIntegrationEnabledNow } from './llmGate.js';

import { BUILTIN_BOTS } from './botStrategyList.js';
import { BASIC_TACTICS } from './botTacticsBasic.js'; // (fork) tactics (botTactics.js)
import { LEGACY_TACTICS } from './botTacticsLegacy.js';
import { PLAN_TACTICS } from './botTacticsPlan.js'; // (fork) rlbot #197: plan-bond, for the fishing variants
import { EVO_TACTICS } from './botTacticsEvo.js'; // (fork) evobot's tactics // (fork) the layered legacy bot's tactics
import { DIY_TACTICS } from './botTacticsDiy.js'; // (fork) rlbot #197 I1: a bot seat fielding custom operators
import { INFINITE_TACTICS } from './botTacticsInfinite.js'; // (fork) T9: the go-infinite engine runner
import { EXPLORE_TACTICS } from './botTacticsExplore.js';
import { SURROGATE_TACTICS } from './botTacticsSurrogate.js';
import { DP_TACTICS } from './botTacticsDp.js';
import { RECIPE_TACTICS } from './botTacticsRecipes.js';
import { COMP_ROUTER_TACTICS } from './botCompRouter.js';
import { COMBO_TACTICS } from './botTacticsCombos.js';
import { TACTICS_V2 } from './botTacticsV2.js';
import { VSTATE_TACTICS } from './botTacticsVState.js';
import { PRTS_TACTICS } from './botPrts.js';
import { bindProfileModels } from './ml/modelRegistry.js';
import { defineProfile } from './botTactics.js';

// Registration does not enable external IO or select an opt-in strategy.
export const BOT_STRATEGIES = createBotRegistry([...(llmIntegrationEnabledNow && EXTERNAL_BOT ? [EXTERNAL_BOT] : []),
  ...BUILTIN_BOTS]);

/** (fork) Every defined tactic by id: profiles given as data name their tactics by these. */
export const TACTICS = Object.freeze(Object.fromEntries([
  ...BASIC_TACTICS, ...LEGACY_TACTICS, ...EVO_TACTICS, ...PLAN_TACTICS, ...DIY_TACTICS,
  ...INFINITE_TACTICS, ...EXPLORE_TACTICS, ...SURROGATE_TACTICS, ...DP_TACTICS, ...RECIPE_TACTICS,
  ...COMP_ROUTER_TACTICS, ...COMBO_TACTICS, ...TACTICS_V2, ...VSTATE_TACTICS, ...PRTS_TACTICS,
].map((t) => [t.id, t])));

/**
 * (fork) A profile from data, e.g. a tuning run's JSON (tools/botbench.mjs --profile): `{ id?, tactics: [{ tactic:
 * 'legacy-buy', params?: { mergeHit: 40 } }, …] }`, top first, legacy implied below. Unknown tactics or parameters,
 * and values outside a parameter's bounds, are refused.
 * @param {{ id?: string, tactics: Array<string | { tactic: string, params?: object }> }} def
 */
export function profileFromData(def) {
  if (!def || typeof def !== 'object' || !Array.isArray(def.tactics)) throw new TypeError('Profile data: { tactics: [...] } required');
  const id = def.id ?? 'data-profile';
  const keys = def.models ? bindProfileModels(id, def.models) : { surrogate: null, dp: null, recipes: null, compGoals: null, vstate: null };
  const tactics = def.tactics.map((e, i) => {
    const tid = typeof e === 'string' ? e : e?.tactic;
    if (!Object.hasOwn(TACTICS, tid)) throw new TypeError(`Profile data: entry ${i}: unknown tactic ${JSON.stringify(tid)}; known: ${Object.keys(TACTICS).join(', ')}`);
    let params = typeof e === 'string' ? undefined : (e.params ? { ...e.params } : undefined);
    if (tid === 'surrogate-arrange' && keys.surrogate && (!params || !params.modelKey || params.modelKey === 'surrogate')) {
      params = { ...(params || {}), modelKey: keys.surrogate };
    } else if (tid.startsWith('dp-') && tid !== 'dp-plan-spend' && keys.dp && (!params || !params.modelKey || params.modelKey === 'dp')) {
      params = { ...(params || {}), modelKey: keys.dp };
    } else if (tid === 'recipe-arrange' && keys.recipes && (!params || !params.modelKey || params.modelKey === 'bot-placement-recipes')) {
      params = { ...(params || {}), modelKey: keys.recipes };
    } else if (tid === 'vstate-shop' && keys.vstate && (!params || !params.modelKey || params.modelKey === 'vstate')) {
      params = { ...(params || {}), modelKey: keys.vstate };
    }
    return { tactic: TACTICS[tid], params };
  });
  return defineProfile({
    id,
    tactics,
    ...(def.base !== undefined ? { base: def.base } : {}),
    ...(def.maxRefreshes !== undefined ? { maxRefreshes: def.maxRefreshes } : {}),
    ...(def.legacyPreamble !== undefined ? { legacyPreamble: def.legacyPreamble } : {}),
  });
}

/** @param {string | import('./botStrategyContract.js').BotStrategyDefinition} [selection] */
export function getBotStrategy(selection = 'legacy', registry = BOT_STRATEGIES) {
  // An unset or empty selection means the original bot, at startup and in every match/tool.
  if (selection === '') selection = 'legacy';
  if (selection && typeof selection === 'object') return defineBotStrategy(selection);
  // A release package has no external host. Map the id back to the built-in bot instead of refusing to boot.
  // startServer logs that once; this remap stays quiet so a match child does not print it again.
  if (selection === 'external' && !llmIntegrationEnabledNow) selection = 'legacy';
  if (typeof selection !== 'string' || !Object.hasOwn(registry, selection)) {
    throw new Error(`Unknown bot strategy: ${String(selection)}; available: ${Object.keys(registry).join(', ')}`);
  }
  return registry[selection];
}

/**
 * Per-seat overrides of the match's strategy (#816 P1). `SP_BOT_STRATEGY_SEATS` text is `seat:id[,seat:id…]`
 * (room seats 0–3 like SP_EXTERNAL_AI_SEATS, registered IDs); a programmatic selection is `{ [seat]: id | definition }`.
 * Unset or empty: no overrides. Each entry resolves through getBotStrategy (unknown IDs fail, a release maps external).
 * @param {string | Record<string, string | import('./botStrategyContract.js').BotStrategyDefinition>} [selection]
 * @returns {Readonly<Record<string, import('./botStrategyContract.js').BotStrategy>>}
 */
export function getBotStrategySeats(selection, registry = BOT_STRATEGIES) {
  const out = {};
  if (selection == null || selection === '') return Object.freeze(out);
  let entries;
  if (typeof selection === 'string') {
    entries = selection.split(',').map((part) => {
      const at = part.indexOf(':');
      if (at < 0) throw new Error(`Bot strategy seats: expected seat:id, got "${part.trim()}"`);
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    });
  } else if (typeof selection === 'object' && !Array.isArray(selection)) entries = Object.entries(selection);
  else throw new Error('Bot strategy seats: a seat:id list or a { seat: id } object is required');
  if (entries.length > 4) throw new Error('Bot strategy seats: at most 4 seats');
  for (const [seat, choice] of entries) {
    if (!/^[0-3]$/.test(seat)) throw new Error(`Bot strategy seats: seat must be 0..3, got "${seat}"`);
    if (Object.hasOwn(out, seat)) throw new Error(`Bot strategy seats: seat ${seat} is listed twice`);
    // getBotStrategy reads '' / undefined as legacy; an entry must name its strategy.
    if (choice == null || choice === '') throw new Error(`Bot strategy seats: seat ${seat} needs a strategy id`);
    try { out[seat] = getBotStrategy(choice, registry); }
    catch (cause) { throw new Error(`Bot strategy seats: seat ${seat}: ${cause.message}`, { cause }); }
  }
  return Object.freeze(out);
}
