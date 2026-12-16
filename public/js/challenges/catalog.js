// The challenge catalog: every OUTCOME and every CONDITION a challenge can be made of (fish-edition/untracked/
// challenge-system-draft.md §3), as plain data plus a pure `test(facts)` per instance (facts.js). No texts here: the panel
// words them (with i18n); this file only says what exists, what it checks and what may be combined.
//
// An instance is one condition at one parameter, e.g. `difficulty>=3` or `tag:ccSwift>=1`. `test` returns true / false, or
// null when the facts do not hold what it needs ("unknown": a challenge with an unknown condition is never completed by
// that match and is never counted as failed either).
// `kind`: 'setting' = something the player chooses before the match (difficulty, players, rules), 'performance' = something
// the match has to produce (stacks, funds, kills). The ratings prior treats them differently (tools/challenge-prior.mjs).
// `group` + `key`: what may not be combined (conflicts below). `needsPrior: false` = no source for a rating yet, so the
// generator must not offer it (the boss fight's duration is recorded since #192 P6 (result.bossSeconds) but there are no matches yet to rate it from; match length is not in the server records).

import { RULES } from '../../../shared/rules.js';

/** Alliance ids whose layers a match shows and counts (data/bonds.json: not `noStack`). */
export const STACK_BONDS = ['yanShip', 'sargonShip', 'victoriaShip', 'kjeragShip', 'lateranoShip', 'egirShip', 'siracusaShip', 'kazimierzShip',
  'preciShip', 'swiftShip', 'skillfulShip', 'arcaneShip', 'steadShip', 'deputShip', 'visiShip', 'miraShip', 'investShip', 'raidShip', 'indomShip'];
/** The stack ladder (layers stop at 999 in an official match). */
export const LAYER_LADDER = [100, 200, 300, 500, 800];

// ---- the list of Fish, 2026-11-27 (fish-edition/untracked/challenge-conditions-draft.md "Rewritten list"): three categories ------------
//   favoured  the generator leans toward it            less    offered, but rarely (restrictive, or it discourages what we want)
//   tutorial  teaches something non-obvious; promoted until the player has done it (state.js `tut`), then less
// `needs` / `excludes`: what a line needs from the rest of the card (compatible() below). 'multiplayer' = other humans in the room,
// 'cheats' = a cheat rule has to be on or allowed, 'noCheats' = no cheat rule at all. `rare`: never in the panel's reserved tutorial slot.
export const CAT = Object.freeze({ FAV: 'favoured', LESS: 'less', TUT: 'tutorial' });

/** The Risk tags of the human standard kit H15 (fish-edition/spacc/grinder-definition.md, "H15"; the key and the level the set uses). */
export const H15_TAGS = Object.freeze({ ccSwift: 1, ccForesight: 1, ccStrategyLate: 2, ccUpgrade: 1, ccSpRecovery: 1, ccBoss: 1, ccDeepInfiltration: 1,
  ccLowEfficiency: 1, ccLastLine: 1, ccJunk: 2, ccOzArts: 1, ccLockout: 1, ccVengeance: 1 });
/** Risk worth of each tag level: TAG_RISK[key][level]. */
export const TAG_RISK = Object.freeze(Object.fromEntries(RULES.filter((r) => r.category === 'risk').map((r) => [r.key, r.risk ?? [0, 1]])));
/** The cheat rules a "no cheats other than …" line allows (shared/rules.js keys). */
export const CHEATS_MODS = Object.freeze(['modZ']);
export const CHEATS_ITEMS = Object.freeze(['transmitterPlus', 'isoPlus']);

const ge = (v, n) => (v == null ? null : v >= n);
const inst = (id, group, kind, param, test, extra = {}) => ({ id, group, key: extra.key ?? group, kind, param, test, needsPrior: true, cat: CAT.FAV, ...extra });

/** Outcomes (exactly one per challenge). */
export const OUTCOMES = [
  inst('win', 'outcome', 'performance', null, (f) => f.win, { key: 'outcome', cat: CAT.LESS }),
  inst('winHidden', 'outcome', 'performance', null, (f) => f.hiddenCleared === true, { key: 'outcome', cat: CAT.LESS }),
  ...[10, 12, 14].map((n) => inst(`rounds>=${n}`, 'outcome', 'performance', n, (f) => f.rounds >= n, { key: 'outcome' })),
];

/** Every condition instance. */
export const CONDITIONS = [
  ...[1, 2, 3, 4].map((n) => inst(`difficulty>=${n}`, 'difficulty', 'setting', n, (f) => (f.difficulty ? f.difficulty >= n : null))),
  inst('solo', 'players', 'setting', null, (f) => f.solo, { key: 'players', cat: CAT.LESS, provides: ['solo'], excludes: ['multiplayer'] }),
  ...[2, 3, 4].map((n) => inst(`humans>=${n}`, 'players', 'setting', n, (f) => f.humans >= n, { provides: ['multiplayer'], excludes: ['solo'] })),
  inst('noCheats', 'cheats', 'setting', null, (f) => !f.cheats, { cat: CAT.LESS, provides: ['noCheats'], excludes: ['cheatsMods', 'cheatsItems'] }),
  inst('cheatsOnly:mods', 'cheats', 'setting', null, (f) => (f.cheatKeys ? f.cheatKeys.every((k) => CHEATS_MODS.includes(k)) : null), { provides: ['cheatsMods'], excludes: ['cheatsItems', 'noCheats'] }),
  inst('cheatsOnly:items', 'cheats', 'setting', null, (f) => (f.cheatKeys ? f.cheatKeys.every((k) => CHEATS_ITEMS.includes(k)) : null), { provides: ['cheatsItems'], excludes: ['cheatsMods', 'noCheats'] }),
  // a single tag, or a higher version of it (less favoured: restrictive)
  ...RULES.filter((r) => r.category === 'risk').flatMap((r) => Array.from({ length: (r.risk?.length ?? 1) - 1 }, (_, i) => i + 1)
    .map((lv) => inst(`tag:${r.key}>=${lv}`, 'tag', 'setting', lv, (f) => (f.tags?.[r.key] ?? 0) >= lv, { key: `tag:${r.key}`, cat: CAT.LESS, tagKey: r.key }))),
  // TRANSITIONAL (until the "stacks at any point" lines of the next PR): the Alliance lines of 0.3.4-4, which read the layers at the END
  // of the match. They keep the high end of the ratings reachable, and the cards players saved with them keep working.
  ...STACK_BONDS.flatMap((b) => LAYER_LADDER.map((n) => inst(`bond:${b}>=${n}`, 'bond', 'performance', n, (f) => (f.layers ? (f.layers[b] ?? 0) >= n : null), { key: `bond:${b}`, bond: b }))),
  ...STACK_BONDS.map((b) => inst(`bondActive:${b}`, 'bond', 'performance', null, (f) => (f.active ? f.active.includes(b) : null), { key: `bond:${b}`, bond: b })),
  ...[3, 5, 7, 9].map((n) => inst(`bondsActive>=${n}`, 'bondCount', 'performance', n, (f) => (f.active ? f.active.length >= n : null))),
  inst('noLpLost', 'safety', 'performance', null, (f) => (f.lpLost == null ? null : f.lpLost === 0), { key: 'noLpLost', cat: CAT.LESS }),
  // tutorials (each has a ladder of rungs; `tut` is the tutorial, `rung` the step)
  ...[2, 4, 6].map((n, i) => inst(`merges>=${n}`, 'stat', 'performance', n, (f) => ge(f.stats?.merges, n), { key: 'stat:merges', cat: CAT.TUT, tut: 'fuse', rung: i })),
];

/** Does a line need a lobby with rules (a modded room)? SPA-CC tags, cheat rules and Mod Z / W / V operators do; a vanilla-only player cannot meet it in matchmaking. */
export const needsMods = (c) => c.group === 'tag' || (c.group === 'cheats' && c.id !== 'noCheats') || c.key === 'lineup:anyCustom';

export const ALL = [...OUTCOMES, ...CONDITIONS];
export const BY_ID = new Map(ALL.map((c) => [c.id, c]));
/** The ladder of a tutorial: its rungs in order. */
export const tutorialRungs = (tut) => ALL.filter((c) => c.tut === tut).sort((a, b) => a.rung - b.rung);
export const TUTORIALS = [...new Set(ALL.filter((c) => c.tut).map((c) => c.tut))];

/**
 * The "meta" custom (自选) operators (Fish, 2026-11-26: roughly the ones left unbuffed and the popular picks). A "field one of A, B or C"
 * card always holds at least one of them, so the condition is easy to meet. Talulah is char_4247_oxi, Tragodia char_1042_phatm2.
 */
export const META_CUSTOM = Object.freeze(['char_1050_chen3', 'char_4182_oblvns', 'char_4231_clemnt', 'char_4247_oxi', 'char_1035_wisdel', 'char_377_gdglow',
  'char_4133_logos', 'char_1042_phatm2', 'char_4202_haruka', 'char_1015_aglna2', 'char_2027_wang', 'char_4132_ascln']);
const ANY_PREFIX = 'anyCustom:', TAGANY_PREFIX = 'tagAny:', BAND_PREFIX = 'bandAny:';
/** The id of the "one of these custom operators was fielded at some point of the match" condition (ids sorted: one id per set). True or unknown, never false: the facts may hold only the final board. */
export const anyCustomId = (charIds) => ANY_PREFIX + [...charIds].sort().join(',');
/** "X, Y or Z selected, or a higher version of one of them": `tagAny:ccA>=1,ccB>=2,ccC>=1` (sorted by key). */
export const tagAnyId = (pairs) => TAGANY_PREFIX + [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, lv]) => `${k}>=${lv}`).join(',');
/** "playing as X, Y or Z": `bandAny:band_a,band_b,band_c` (sorted). */
export const bandAnyId = (bandIds) => BAND_PREFIX + [...bandIds].sort().join(',');
const dynamic = new Map();
const TAG_RULES = new Set(RULES.filter((r) => r.category === 'risk').map((r) => r.key));
/** An instance by id: the fixed ones of the list, or one dynamic one ("field one of …", "one of these tags", "playing as one of …") built from its id (null for anything else). */
export function resolve(id) {
  const c = BY_ID.get(id);
  if (c || typeof id !== 'string') return c ?? null;
  if (dynamic.has(id)) return dynamic.get(id);
  let made = null;
  if (id.startsWith(ANY_PREFIX)) {
    const ids = id.slice(ANY_PREFIX.length).split(',').filter((x) => /^char_[0-9a-z_]+$/.test(x));
    if (ids.length >= 2 && ids.length <= 4 && anyCustomId(ids) === id) {
      made = { id, group: 'lineup', key: 'lineup:anyCustom', kind: 'performance', param: ids, needsPrior: false, dynamic: true, cat: CAT.FAV,
        test: (f) => (Array.isArray(f.customIds) && ids.some((x) => f.customIds.includes(x)) ? true : null) };
    }
  } else if (id.startsWith(TAGANY_PREFIX)) {
    const pairs = id.slice(TAGANY_PREFIX.length).split(',').map((x) => x.split('>=')).map(([k, lv]) => [k, Number(lv)]);
    if (pairs.length >= 2 && pairs.length <= 4 && pairs.every(([k, lv]) => TAG_RULES.has(k) && Number.isInteger(lv) && lv >= 1 && lv < (TAG_RISK[k]?.length ?? 2)) && tagAnyId(pairs) === id) {
      made = { id, group: 'tag', key: 'tag:any', kind: 'setting', param: pairs, needsPrior: false, dynamic: true, cat: CAT.FAV,
        test: (f) => pairs.some(([k, lv]) => (f.tags?.[k] ?? 0) >= lv) };
    }
  } else if (id.startsWith(BAND_PREFIX)) {
    const ids = id.slice(BAND_PREFIX.length).split(',').filter((x) => /^band_[0-9a-z_]+$/.test(x));
    if (ids.length >= 2 && ids.length <= 4 && bandAnyId(ids) === id) {
      made = { id, group: 'band', key: 'band', kind: 'setting', param: ids, needsPrior: false, dynamic: true, cat: CAT.FAV, test: (f) => (f.band ? ids.includes(f.band) : null) };
    }
  }
  dynamic.set(id, made);
  return made;
}

/** Per-group limits on how many conditions of that group one challenge may hold. */
const GROUP_MAX = { tag: 2, bond: 2, stat: 2, safety: 2, lineup: 2 };

/**
 * May `b` join a challenge that already holds `held` (a list of instances)? Never two of the same key (two stat targets
 * on the same stat, two stacks of one Alliance), never a contradiction (Solo + several humans), at most GROUP_MAX per group,
 * "Rounds >= N" outcomes never with a hidden-core outcome.
 */
export function compatible(held, b) {
  for (const a of held) {
    if (a.id === b.id || a.key === b.key) return false;
  }
  if (b.id === 'solo' && held.some((a) => a.key === 'players')) return false;
  if (b.key === 'players' && held.some((a) => a.id === 'solo')) return false;
  if (b.id === 'noCheats' && held.some((a) => a.group === 'cheats')) return false;
  if (b.group in GROUP_MAX && held.filter((a) => a.group === b.group).length >= GROUP_MAX[b.group]) return false;
  // declared needs and exclusions: a line that provides what another excludes (solo excludes multiplayer lines; "no cheats" excludes
  // "no cheats other than …"; the two "other than" lines exclude each other)
  if (held.some((a) => (a.excludes ?? []).some((x) => (b.provides ?? []).includes(x)) || (b.excludes ?? []).some((x) => (a.provides ?? []).includes(x)))) return false;
  // a tag-any line and a single tag line of the same tag say nearly the same thing: one of them
  if (b.group === 'tag' && held.some((a) => a.group === 'tag' && ((a.tagKey && b.param?.some?.(([k]) => k === a.tagKey)) || (b.tagKey && a.param?.some?.(([k]) => k === b.tagKey))))) return false;
  return true;
}

/** Does the match satisfy the whole challenge? true / false, or null when any part is unknown (and none failed). */
export function check(parts, facts) {
  let unknown = false;
  for (const p of parts) {
    const v = p.test(facts);
    if (v === false) return false;
    if (v == null) unknown = true;
  }
  return unknown ? null : true;
}
