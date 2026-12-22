// tools/profile-sampler.mjs — rlbot #197: a randomised profile per game, so a choice can be compared against its
// alternative (ai-players/13 "Randomised profiles"). `botbench --sampler SPACE` draws the knobs of every match from its
// seed (deterministic: the same seed and space always give the same profile), plays evobot with them, and logs them
// next to the record (`<config>-<seed>.knobs.json`, read by `game-vectors extract` as k_* columns).
//
// The knobs are the hypotheses of ai-players/13: when level 5 is reached (`tempo`: `level-first`, level 5 by round 9 minus `tempo`; `level-curve` was tried first and cannot level before the buy loop spends),
// whether the engine operators are bought (`engines`), and which Alliance the plan pushes and how hard (`bond`,
// `priority`, `fromRound`). Every draw is uniform, so the knobs are independent and any effect can be fitted apart.
// `tempo` is fixed at 0 for now: `level-first` did not move the level-5 round either (funds are 0 to 5 at the buy loop and an
// upgrade costs 8 to 13; a hold-funds economy tactic is needed first, ai-players/13). Widen the list when it exists.
// A profile with a `bond` is a FISHING variant (it trades wins for a goal); `shipped: true` spaces never use one.
//
//   node tools/profile-sampler.mjs SPACE SEED...    # print the profiles
import { pathToFileURL } from 'node:url';

const SPACES = {
  // v1: evobot + level tempo + engine buying; no Alliance push (shipped-bot candidates)
  'tempo-engines': { shipped: true, tempo: [0], engines: ['none', 'yan'], bond: ['none'], priority: [3], fromRound: [1] },
  // v1 fishing: also an Alliance push (a fishing variant: label every number from it)
  'fishing-v1': { shipped: false, tempo: [0], engines: ['none', 'yan'], bond: ['none', 'yanShip', 'victoriaShip', 'kjeragShip', 'sargonShip'], priority: [1, 3, 5], fromRound: [1, 4] },
  // Kjerag (a fishing variant): evobot + a Kjerag push + whether to buy every member offered (ai-players/13 "Run K1")
  'kjerag-v1': { shipped: false, tempo: [0], engines: ['none'], bond: ['kjeragShip'], priority: [1, 3, 5], fromRound: [1, 3], members: ['none', 'buy'], reserve: [0, 3, 6] },
  // K3 (shipped-bot candidates): how the fixed budget is split, evobot's own knobs. `refresh` caps the refreshes per prep
  // (legacy-buy maxRefreshes; evobot makes about 44 a game, 30% of its funds), `level5` is the round Level 5 is first wanted
  // (legacy-level level5From), `itemsReserve` the funds plan-items keeps (ai-players/13 "Run K3").
  'alloc-v1': { shipped: true, tempo: [0], engines: ['none'], bond: ['none'], priority: [3], fromRound: [1], refresh: [2, 4, 8, 16], level5: [8, 9, 11], itemsReserve: [3, 9, 15] },
  // Diverse exploration (rlbot #197): steers bots into varied bands, playstyles, alliances, custom ops, and random actions
  'diverse-v1': {
    shipped: false,
    tempo: [0],
    engines: ['none', 'yan'],
    bond: ['none', 'yanShip', 'sargonShip', 'victoriaShip', 'kjeragShip', 'lateranoShip', 'egirShip', 'siracusaShip', 'kazimierzShip', 'investShip', 'visiShip', 'miraShip'],
    priority: [2, 4],
    fromRound: [1, 3, 5],
    bandMode: ['random', 'econ', 'bond', 'low-lp'],
    style: ['none', 'hyper-roll', 'greedy-level', 'item-heavy', 'high-tier', 'sell-cycle'],
    diyPreset: ['nothing', 'classic', 'oldmeta', 'newmeta'],
    injectMax: [0, 3],
  },
};
export const SAMPLER_SPACES = Object.freeze(Object.keys(SPACES));

function rng(seed) { // mulberry32, salted so it does not share a stream with the match's own seed
  let a = (seed ^ 0x9e3779b9) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** @returns {{ def: object, knobs: object }} profile data for profileFromData, and the knobs that made it */
export function sampleProfile(space, seed) {
  const sp = SPACES[space];
  if (!sp) throw new Error(`unknown sampler space ${space}; spaces: ${SAMPLER_SPACES.join(', ')}`);
  const r = rng(seed >>> 0), pick = (a) => a[Math.floor(r() * a.length)];
  const knobs = { space, tempo: pick(sp.tempo), engines: pick(sp.engines), bond: pick(sp.bond), priority: pick(sp.priority), fromRound: pick(sp.fromRound) };
  if (sp.refresh) { knobs.refreshCap = pick(sp.refresh); knobs.level5From = pick(sp.level5); knobs.itemsReserve = pick(sp.itemsReserve); }
  if (sp.members) { knobs.members = pick(sp.members); knobs.reserve = pick(sp.reserve); if (knobs.members === 'none') knobs.reserve = 0; }
  if (sp.bandMode) { knobs.bandMode = pick(sp.bandMode); knobs.style = pick(sp.style); knobs.diyPreset = pick(sp.diyPreset); knobs.injectMax = pick(sp.injectMax); }
  if (knobs.bond === 'none') { knobs.priority = 0; knobs.fromRound = 0; } // not drawn: keep the column honest
  const tactics = [];
  if (knobs.diyPreset && knobs.diyPreset !== 'nothing') tactics.push({ tactic: 'diy-picks', params: { preset: knobs.diyPreset } }, { tactic: 'field-picks', params: { fromRound: 6, max: 2 } });
  if (knobs.bandMode) tactics.push({ tactic: 'force-band', params: { mode: knobs.bandMode } });
  if (knobs.injectMax > 0) tactics.push({ tactic: 'inject-random', params: { maxActions: knobs.injectMax, prob: 0.3, fromRound: 1 } });
  if (knobs.style && knobs.style !== 'none') tactics.push({ tactic: 'steer-playstyle', params: { style: knobs.style, fromRound: 2 } });
  if (knobs.tempo > 0) tactics.push({ tactic: 'level-first', params: { byRound: 9 - knobs.tempo, maxLevel: 5, reserve: 0 } });
  if (knobs.bond !== 'none') tactics.push({ tactic: 'plan-bond', params: { bond: knobs.bond, priority: knobs.priority, fromRound: knobs.fromRound } });
  if (knobs.members === 'buy') tactics.push({ tactic: 'take-members', params: { bond: knobs.bond, fromRound: knobs.fromRound, reserve: knobs.reserve, perPrep: 4 } });
  if (knobs.engines === 'yan') tactics.push({ tactic: 'take-engines', params: { set: 'yan', fromRound: 1, reserve: 0 } });
  if (knobs.refreshCap != null) tactics.push({ tactic: 'legacy-buy', params: { maxRefreshes: knobs.refreshCap } }, { tactic: 'legacy-level', params: { level5From: knobs.level5From } });
  tactics.push({ tactic: 'sell-singles', params: { fromRound: 9, maxTier: 2 } }, { tactic: 'plan-items', params: { set: 'both', fromRound: 5, reserve: knobs.itemsReserve ?? 9 } });
  return { def: { id: 'sampled', tactics }, knobs };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [space, ...seeds] = process.argv.slice(2);
  for (const s of seeds) console.log(s, JSON.stringify(sampleProfile(space, Number(s))));
}
