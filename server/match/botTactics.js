// (fork) Tactics and profiles: one bot seat's play as an ordered list of tactics on top of legacy
// (fish-edition/ai-players.md "Standard terms for the new bot"). A profile registers as an ordinary bot strategy
// (docs/BOT_STRATEGIES.md), so `SP_BOT_STRATEGY`, `SP_BOT_STRATEGY_SEATS`, `botbench --bot` and replays take it as is.
//
// - A **tactic** declares typed, bounded parameters and handlers for some **decision points**.
// - A **profile** is an ordered list of tactics, each with its parameter values. legacy is the last one, unless the
//   profile is sealed (below).
// - At a decision point the profile asks its tactics in order. A handler returns PASS to pass; anything else is the
//   point's result, and the tactics below it (legacy included) are not asked. A handler may also call
//   `ctx.next(...)` — the rest of the chain, legacy last — and act before or after it.
// - A point no tactic of the profile handles runs legacy's own function: a profile of tactics that handle nothing
//   plays exactly like legacy, with legacy's RNG draws.
//
// The decision points are the registry's hooks, the named prep actions of server/match/botPrep.js and the prep
// preamble (what the prep does before its first action), so each prep pass asks them in legacy's order and as often as
// legacy does (that order bounds the actions per prep). Each point belongs to one slot of RFC sganggs #816
// (draft / economy / placement), so a profile can be read as that RFC's per-slot choice if upstream builds it.
//
// (fork) A **sealed** profile (`defineProfile({ ..., base: 'none' })`) has no legacy underneath: every decision point must be handled by one of its tactics, tactics with legacy tunables are
// refused, and the bottom of each chain is a null object (sealedMiss) that does nothing, draws no random number and
// only counts that it was reached (`m._botSealedMisses[point]`, when a tool set that field). Its prep runs from
// botPrep.js createPrepSteps with its own refresh cap; the actions that are mechanics, not judgment (applying the
// rehearsed layout, the hand-room check, Ready) come from a neutral table.
import { defineBotStrategy, LEGACY_BOT } from './botStrategyContract.js';
import { createBotPrepSteps, LEGACY_PREP_ACTIONS, LEGACY_TUNABLES, legacyPrepPreamble, withLegacyTunables } from './bot.js';
import { createPrepSteps } from './botPrep.js';

/** A handler's "not me": the next tactic down is asked. */
export const PASS = Symbol('tactic.pass');

/**
 * slot: RFC #816's; hook: a registry hook; preamble: the prep preamble (run before the prep's first action); neither:
 * a prep action. gen: the handler is a generator function (the action is a step generator: hand it on with
 * `yield* ctx.next()` and return its result — arrangeSteps returns the job).
 */
export const DECISION_POINTS = Object.freeze({
  pickBand: Object.freeze({ slot: 'draft', hook: true }),
  pickCard: Object.freeze({ slot: 'draft', hook: true }),
  bountyKillChance: Object.freeze({ slot: 'draft', hook: true }),
  // (fork) what legacy does before its prep actions (bot.js legacyPrepPreamble: its self plan and pager use)
  prepPreamble: Object.freeze({ slot: 'economy', preamble: true }),
  takeOffers: Object.freeze({ slot: 'draft' }),
  sellJunk: Object.freeze({ slot: 'economy' }),
  buyLoopSteps: Object.freeze({ slot: 'economy', gen: true }),
  levelUp: Object.freeze({ slot: 'economy' }),
  // (fork) the plan buys after the spare level-up (bot.js planSpendSteps)
  planSpendSteps: Object.freeze({ slot: 'economy', gen: true }),
  spendDown: Object.freeze({ slot: 'economy' }),
  maybeFreeze: Object.freeze({ slot: 'economy' }),
  equipItems: Object.freeze({ slot: 'economy' }),
  arrangeSteps: Object.freeze({ slot: 'placement', gen: true }),
  // (fork) prepEnd: the temp row emptied before Ready (bot.js resolveTemp), then one hand slot freed when the hand is
  // full (bot.js freeHandSlot)
  resolveTemp: Object.freeze({ slot: 'placement' }),
  freeHandSlot: Object.freeze({ slot: 'placement' }),
  // rlbot #197 I1: after the rehearsed layout is committed (botPrep.js prepEnd); legacy's own action is a no-op
  finishLayout: Object.freeze({ slot: 'placement' }),
});

/** The registry hooks among the decision points. */
const HOOK_POINTS = Object.freeze(Object.keys(DECISION_POINTS).filter((point) => DECISION_POINTS[point].hook));

/** The prep actions among the decision points (botPrep.js createPrepSteps actions). */
const ACTION_POINTS = Object.freeze(Object.keys(DECISION_POINTS)
  .filter((point) => !DECISION_POINTS[point].hook && !DECISION_POINTS[point].preamble));

/**
 * The prep actions of a sealed profile that are mechanics, not judgment: applying the rehearsal's winning layout
 * (legacy's own applyPlanSteps, shared), the hand-room check and Ready (legacy's, plain rule reads and intents), and no
 * memory of owned pieces (a sealed profile keeps its own).
 */
const SEALED_NEUTRAL_ACTIONS = Object.freeze({
  applyPlanSteps: LEGACY_PREP_ACTIONS.applyPlanSteps,
  hasHandRoom: LEGACY_PREP_ACTIONS.hasHandRoom,
  ready: LEGACY_PREP_ACTIONS.ready,
  rememberOwned: () => {},
});

/**
 * The bottom of a sealed profile's chain at `point`: a null object. It does nothing, draws no random number, returns
 * undefined, and counts the miss in `m._botSealedMisses[point]` only when a tool or test set that field (opt-in, like
 * `m._prtsTrace`). A generator for a generator point.
 */
export function sealedMiss(point) {
  const count = (m) => {
    const misses = m && m._botSealedMisses;
    if (misses && typeof misses === 'object') misses[point] = (misses[point] || 0) + 1;
  };
  if (DECISION_POINTS[point]?.gen) {
    // eslint-disable-next-line require-yield
    return function* sealedMissSteps(m) {
      count(m);
      return undefined;
    };
  }
  return function sealedMissCall(m) {
    count(m);
    return undefined;
  };
}

const ID = /^[a-z][a-z0-9-]*$/;
const isGenFn = (f) => typeof f === 'function' && f.constructor?.name === 'GeneratorFunction';

/** One declared parameter: its value checked against the declaration, else the default. */
function checkParam(tid, name, spec, value) {
  const v = value === undefined ? spec.default : value;
  const bad = (why) => new TypeError(`Tactic ${tid}: param ${name} ${why}, got ${JSON.stringify(v)}`);
  if (spec.type === 'int' || spec.type === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v) || (spec.type === 'int' && !Number.isInteger(v))) throw bad(`must be ${spec.type === 'int' ? 'an integer' : 'a number'}`);
    if (v < spec.min || v > spec.max) throw bad(`must be within ${spec.min}..${spec.max}`);
  } else if (spec.type === 'bool') {
    if (typeof v !== 'boolean') throw bad('must be true or false');
  } else if (spec.type === 'string') {
    if (typeof v !== 'string' || v.length > (spec.maxLen ?? 128)) throw bad(`must be a string of length <= ${spec.maxLen ?? 128}`);
  } else if (!spec.choices.includes(v)) throw bad(`must be one of ${spec.choices.join(', ')}`);
  return v;
}

function checkSpec(tid, name, spec) {
  const bad = (why) => new TypeError(`Tactic ${tid}: param ${name}: ${why}`);
  if (!spec || typeof spec !== 'object') throw bad('a declaration object is required');
  if (spec.type === 'int' || spec.type === 'number') {
    if (!Number.isFinite(spec.min) || !Number.isFinite(spec.max) || spec.min > spec.max) throw bad('min ≤ max required');
  } else if (spec.type === 'choice') {
    if (!Array.isArray(spec.choices) || !spec.choices.length) throw bad('choices required');
  } else if (spec.type === 'string') {
    if (typeof spec.default !== 'string') throw bad('default string required');
  } else if (spec.type !== 'bool') throw bad('type must be int, number, bool, string or choice');
  checkParam(tid, name, spec, spec.default);
  return Object.freeze({ ...spec, ...(spec.choices ? { choices: Object.freeze([...spec.choices]) } : {}) });
}

/**
 * `tunables(params)`: optional, the values of legacy's tunables (bot.js LEGACY_TUNABLES) this tactic's parameters
 * set. A profile with any such tactic plays every hook with them (see defineProfile).
 * `diyPicks(params)`: optional, the seat's 自选 (custom operator) picks for the match, `{ [slotBaseId]: { charId,
 * skillIndex, uniEquipId } }` or null; the topmost tactic that returns picks sets them, at match setup (Match.js,
 * PlayerState setDiy). A tactic with diyPicks needs no decision point (rlbot #197 I1).
 * `diyPicksForSeat(params, seat, match)`: optional, the same per seat; `match` is the match being set up (its seed and
 * seats: a loadout drawn per match, botPrtsMacro.js prtsDiyPicksFor), absent outside a match.
 * @param {{ id: string, describe?: string, params?: Record<string, object>,
 *   at?: Partial<Record<keyof typeof DECISION_POINTS, Function>>, tunables?: (params: object) => object,
 *   diyPicks?: (params: object) => object|null,
 *   diyPicksForSeat?: (params: object, seat: number, match?: object) => object|null }} def
 */
export function defineTactic(def) {
  if (!def || typeof def !== 'object') throw new TypeError('Tactic: object required');
  const { id, describe = '', params = {}, at = {}, tunables = null, diyPicks = null, diyPicksForSeat = null, suppressPreamble = false } = def;
  if (typeof id !== 'string' || !ID.test(id) || id === 'legacy') throw new TypeError(`Tactic: bad id ${JSON.stringify(id)}`);
  for (const key of Object.keys(def)) if (!['id', 'describe', 'params', 'at', 'tunables', 'diyPicks', 'diyPicksForSeat', 'suppressPreamble'].includes(key)) throw new TypeError(`Tactic ${id}: unknown field ${key}`);
  if (diyPicks !== null && typeof diyPicks !== 'function') throw new TypeError(`Tactic ${id}: diyPicks must be a function`);
  if (diyPicksForSeat !== null && typeof diyPicksForSeat !== 'function') throw new TypeError(`Tactic ${id}: diyPicksForSeat must be a function`);
  if (!at || typeof at !== 'object' || (!Object.keys(at).length && !diyPicks && !diyPicksForSeat)) throw new TypeError(`Tactic ${id}: at least one decision point`);
  for (const [point, fn] of Object.entries(at)) {
    const dp = DECISION_POINTS[point];
    if (!dp) throw new TypeError(`Tactic ${id}: unknown decision point ${point}`);
    if (dp.gen ? !isGenFn(fn) : typeof fn !== 'function' || isGenFn(fn)) {
      throw new TypeError(`Tactic ${id}: ${point} needs a ${dp.gen ? 'generator ' : ''}function`);
    }
  }
  if (tunables !== null && typeof tunables !== 'function') throw new TypeError(`Tactic ${id}: tunables must be a function`);
  const specs = {};
  for (const [name, spec] of Object.entries(params)) specs[name] = checkSpec(id, name, spec);
  const tactic = Object.freeze({ id, describe, params: Object.freeze(specs), at: Object.freeze({ ...at }), tunables, diyPicks, diyPicksForSeat, suppressPreamble: !!suppressPreamble });
  if (tunables) tunablesOf(tactic, resolveParams(tactic)); // the defaults must map to known tunables
  return tactic;
}

/** A tactic's parameter values: the given ones checked, the rest defaulted. */
export function resolveParams(tactic, given = {}) {
  for (const name of Object.keys(given)) if (!Object.hasOwn(tactic.params, name)) throw new TypeError(`Tactic ${tactic.id}: unknown param ${name}`);
  const out = {};
  for (const [name, spec] of Object.entries(tactic.params)) out[name] = checkParam(tactic.id, name, spec, given[name]);
  return Object.freeze(out);
}

/** A tactic's tunables for these parameter values, checked against bot.js LEGACY_TUNABLES. */
function tunablesOf(tactic, params) {
  const t = tactic.tunables(params);
  if (!t || typeof t !== 'object') throw new TypeError(`Tactic ${tactic.id}: tunables() must return an object`);
  for (const k of Object.keys(t)) if (!Object.hasOwn(LEGACY_TUNABLES, k)) throw new TypeError(`Tactic ${tactic.id}: unknown legacy tunable ${k}`);
  return t;
}

/** `fn` (a hook) run with the tunables `t`: around each call, and for a generator around each of its steps. */
function scoped(t, fn) {
  if (!isGenFn(fn)) return (...a) => withLegacyTunables(t, () => fn(...a));
  return function* (...a) {
    const it = withLegacyTunables(t, () => fn(...a));
    let r = withLegacyTunables(t, () => it.next());
    // loop-cap: one pass per step of the wrapped generator, which bounds its own steps
    while (!r.done) {
      const v = yield r.value;
      r = withLegacyTunables(t, () => it.next(v));
    }
    return r.value;
  };
}

// Per-seat state of each profile entry: a tactic definition is shared and frozen, the player is per match.
const STATE = new WeakMap();
function stateOf(ps, entry) {
  let byEntry = STATE.get(ps);
  if (!byEntry) STATE.set(ps, (byEntry = new Map()));
  let s = byEntry.get(entry);
  if (!s) byEntry.set(entry, (s = {}));
  return s;
}

// Opt-in per-tactic decision attribution (disabled and zero-overhead unless enableDecisionMetrics(m) is called).
export function enableDecisionMetrics(m) {
  if (!m._tacticMetrics) m._tacticMetrics = { byPoint: {}, actionsByPoint: {}, totals: {}, actionTotals: {} };
  return m._tacticMetrics;
}
export function getDecisionMetrics(m) {
  return m?._tacticMetrics ?? null;
}
function snapActions(ps) {
  if (!ps?.stats) return null;
  let boardSig = '';
  if (ps.board) for (const [k, p] of ps.board) boardSig += `${k}:${p.uid}|`;
  return {
    buys: ps.stats.buys || 0, sells: ps.stats.sells || 0, refreshes: ps.stats.refreshes || 0,
    equips: ps.stats.itemsEquipped || 0, level: ps.shop?.level || 0, frozen: ps.shop?.frozen ? 1 : 0, boardSig,
  };
}
function diffActions(before, ps) {
  if (!before || !ps?.stats) return 0;
  return Math.max(0, (ps.stats.buys || 0) - before.buys)
    + Math.max(0, (ps.stats.sells || 0) - before.sells)
    + Math.max(0, (ps.stats.refreshes || 0) - before.refreshes)
    + Math.max(0, (ps.stats.itemsEquipped || 0) - before.equips)
    + (ps.shop?.level !== before.level ? 1 : 0)
    + ((ps.shop?.frozen ? 1 : 0) !== before.frozen ? 1 : 0)
    + (snapActions(ps).boardSig !== before.boardSig ? 1 : 0);
}
function recordMetric(m, point, source, actions) {
  const met = m?._tacticMetrics;
  if (!met) return;
  (met.byPoint[point] ||= {})[source] = (met.byPoint[point]?.[source] || 0) + 1;
  (met.actionsByPoint[point] ||= {})[source] = (met.actionsByPoint[point]?.[source] || 0) + actions;
  met.totals[source] = (met.totals[source] || 0) + 1;
  met.actionTotals[source] = (met.actionTotals[source] || 0) + actions;
}

/** The chain of one decision point, legacy's function `bottom` last; `bottom` itself when no tactic handles it. */
function chainOf(entries, point, bottom) {
  const hs = entries.filter((e) => e.tactic.at[point]);
  if (!hs.length) return bottom;
  const ctx = (i, m, ps, args, next) => ({ match: m, player: ps, args, params: hs[i].params, state: () => stateOf(ps, hs[i]), next });
  if (DECISION_POINTS[point].gen) {
    const run = function* (i, m, ps, args) {
      if (i === hs.length) {
        const before = m?._tacticMetrics ? snapActions(ps) : null;
        const r = yield* bottom(m, ps, ...args);
        if (before) recordMetric(m, point, 'legacy', diffActions(before, ps));
        return r;
      }
      const before = m?._tacticMetrics ? snapActions(ps) : null;
      const prevLeg = m?._tacticMetrics?.actionsByPoint?.[point]?.legacy || 0;
      const r = yield* hs[i].tactic.at[point](ctx(i, m, ps, args, (...a) => run(i + 1, m, ps, a.length ? a : args)));
      if (r === PASS) return yield* run(i + 1, m, ps, args);
      if (before) {
        const legAdded = (m._tacticMetrics.actionsByPoint[point]?.legacy || 0) - prevLeg;
        recordMetric(m, point, hs[i].tactic.id, Math.max(0, diffActions(before, ps) - legAdded));
      }
      return r;
    };
    return function* (m, ps, ...args) { return yield* run(0, m, ps, args); };
  }
  const run = (i, m, ps, args) => {
    if (i === hs.length) {
      const before = m?._tacticMetrics ? snapActions(ps) : null;
      const r = bottom(m, ps, ...args);
      if (before) recordMetric(m, point, 'legacy', diffActions(before, ps));
      return r;
    }
    const before = m?._tacticMetrics ? snapActions(ps) : null;
    const prevLeg = m?._tacticMetrics?.actionsByPoint?.[point]?.legacy || 0;
    const r = hs[i].tactic.at[point](ctx(i, m, ps, args, (...a) => run(i + 1, m, ps, a.length ? a : args)));
    if (r === PASS) return run(i + 1, m, ps, args);
    if (before) {
      const legAdded = (m._tacticMetrics.actionsByPoint[point]?.legacy || 0) - prevLeg;
      recordMetric(m, point, hs[i].tactic.id, Math.max(0, diffActions(before, ps) - legAdded));
    }
    return r;
  };
  return (m, ps, ...args) => run(0, m, ps, args);
}

// by id: the registry re-defines each strategy (createBotRegistry), so the object it serves is not this one
const PROFILES = new Map();

/** The registry hooks of a legacy-based profile: legacy's own functions wherever no tactic acts. */
function legacyBasedHooks(entries, legacyPreamble = true) {
  const hooks = {};
  for (const hook of HOOK_POINTS) {
    const fn = chainOf(entries, hook, LEGACY_BOT[hook]);
    if (fn !== LEGACY_BOT[hook]) hooks[hook] = fn;
  }
  const actions = {};
  for (const point of ACTION_POINTS) {
    const fn = chainOf(entries, point, LEGACY_PREP_ACTIONS[point]);
    if (fn !== LEGACY_PREP_ACTIONS[point]) actions[point] = fn;
  }
  const preamble = chainOf(entries, 'prepPreamble', legacyPrepPreamble);
  // legacy's tunables set by the profile's tactics (the topmost tactic wins a key two of them set)
  const tunables = {};
  for (const e of [...entries].reverse()) {
    if (e.tactic.tunables) Object.assign(tunables, tunablesOf(e.tactic, e.params));
  }
  const tuned = Object.keys(tunables).length ? Object.freeze(tunables) : null;
  // no prep point taken: legacy's own prep hooks, not a rebuilt copy (a tuned profile rebuilds them: the refresh cap
  // is read when the steps are made)
  const runPreamble = legacyPreamble !== false && !entries.some((e) => e.tactic.suppressPreamble);
  if (Object.keys(actions).length || tuned || preamble !== legacyPrepPreamble || !runPreamble) {
    const steps = withLegacyTunables(tuned, () => createBotPrepSteps(actions));
    // the preamble first, as legacy's botPrepBeginSteps runs it (legacy's own unless a tactic takes prepPreamble), so
    // a profile differs from legacy only where its tactics act
    hooks.prepBegin = function* prepBegin(m, ps, options = {}) {
      if (runPreamble) {
        const before = m?._tacticMetrics ? snapActions(ps) : null;
        preamble(m, ps);
        if (before) {
          const da = diffActions(before, ps);
          if (da > 0) recordMetric(m, 'preamble', 'legacy', da);
        }
      } else {
        ps._noLegacyItemHunt = true;
      }
      return yield* steps.prepBegin(m, ps, options);
    };
    hooks.prepEnd = steps.prepEnd;
  }
  if (tuned) {
    for (const hook of HOOK_POINTS) hooks[hook] = scoped(tuned, hooks[hook] ?? LEGACY_BOT[hook]);
    hooks.prepBegin = scoped(tuned, hooks.prepBegin);
    hooks.prepEnd = scoped(tuned, hooks.prepEnd);
  }
  return { hooks, tuned };
}

/**
 * The registry hooks of a sealed profile (`base: 'none'`): every point's chain ends in sealedMiss, never in legacy;
 * the prep is botPrep.js createPrepSteps over the tactics' actions plus SEALED_NEUTRAL_ACTIONS, with the profile's
 * own refresh cap, the preamble asked first.
 */
function sealedHooks(id, entries, maxRefreshes) {
  for (const e of entries) {
    if (e.tactic.tunables) {
      throw new TypeError(`Profile ${id}: a sealed profile (base 'none') refuses tactic ${e.tactic.id}: it sets legacy tunables`);
    }
  }
  const missing = Object.keys(DECISION_POINTS).filter((point) => !entries.some((e) => e.tactic.at[point]));
  if (missing.length) {
    throw new TypeError(`Profile ${id}: a sealed profile (base 'none') needs a tactic at every decision point; none handles ${missing.join(', ')}`);
  }
  if (!Number.isInteger(maxRefreshes) || maxRefreshes < 0) {
    throw new TypeError(`Profile ${id}: a sealed profile (base 'none') needs maxRefreshes, an integer ≥ 0`);
  }
  const hooks = {};
  for (const hook of HOOK_POINTS) hooks[hook] = chainOf(entries, hook, sealedMiss(hook));
  const actions = { ...SEALED_NEUTRAL_ACTIONS };
  for (const point of ACTION_POINTS) actions[point] = chainOf(entries, point, sealedMiss(point));
  const preamble = chainOf(entries, 'prepPreamble', sealedMiss('prepPreamble'));
  const steps = createPrepSteps(actions, { maxRefreshes, arrangeBeforeLevel: false });
  hooks.prepBegin = function* prepBegin(m, ps, options = {}) {
    preamble(m, ps);
    return yield* steps.prepBegin(m, ps, options);
  };
  hooks.prepEnd = steps.prepEnd;
  return hooks;
}

/**
 * A profile as a registry strategy. `tactics`: tactic definitions or `{ tactic, params }`, top first. The same tactic
 * may appear twice with different parameters.
 * `base`: 'legacy' (the default) appends legacy, never listed: a point no tactic takes runs legacy's own function.
 * 'none' makes a sealed profile (see the file header): every point handled by a tactic, no tactic with tunables, and
 * `maxRefreshes` (an integer ≥ 0: the main buy pass's refresh cap, botPrep.js createPrepSteps) required. A
 * legacy-based profile takes no `maxRefreshes`: it plays legacy's MAX_REFRESHES tunable.
 * @param {{ id: string, tactics: Array<ReturnType<typeof defineTactic> | { tactic: ReturnType<typeof defineTactic>, params?: object }>,
 *   base?: 'legacy' | 'none', maxRefreshes?: number, legacyPreamble?: boolean }} def
 */
export function defineProfile({ id, tactics = [], base = 'legacy', maxRefreshes, legacyPreamble = true } = {}) {
  if (typeof id !== 'string' || !ID.test(id)) throw new TypeError(`Profile: bad id ${JSON.stringify(id)}`);
  if (!Array.isArray(tactics)) throw new TypeError(`Profile ${id}: tactics must be an array`);
  if (base !== 'legacy' && base !== 'none') throw new TypeError(`Profile ${id}: base must be 'legacy' or 'none', got ${JSON.stringify(base)}`);
  if (base === 'legacy' && maxRefreshes !== undefined) {
    throw new TypeError(`Profile ${id}: maxRefreshes is for a sealed profile (base 'none'); a legacy-based one plays legacy's MAX_REFRESHES`);
  }
  const entries = tactics.map((t, i) => {
    const tactic = t && t.tactic ? t.tactic : t;
    if (!tactic || typeof tactic.id !== 'string' || !tactic.at || !Object.isFrozen(tactic)) throw new TypeError(`Profile ${id}: entry ${i} is not a defined tactic`);
    return Object.freeze({ tactic, params: resolveParams(tactic, t.tactic ? t.params : undefined) });
  });
  const sealed = base === 'none';
  let hooks;
  let tuned = null;
  if (sealed) {
    hooks = sealedHooks(id, entries, maxRefreshes);
  } else {
    ({ hooks, tuned } = legacyBasedHooks(entries, legacyPreamble));
  }
  const strategy = defineBotStrategy({ id, ...hooks });
  const slots = { draft: [], economy: [], placement: [] };
  for (const e of entries) {
    for (const point of Object.keys(e.tactic.at)) {
      const list = slots[DECISION_POINTS[point].slot];
      if (!list.includes(e.tactic.id)) list.push(e.tactic.id);
    }
  }
  // rlbot #197 I1: the 自选 picks of the topmost tactic that has any (plus optional per-seat picker)
  let diyPicks = null;
  for (const e of entries) {
    const picks = e.tactic.diyPicks ? e.tactic.diyPicks(e.params) : null;
    if (picks && Object.keys(picks).length) { diyPicks = Object.freeze(picks); break; }
  }
  let diyPicksFor = null;
  for (const e of entries) {
    if (e.tactic.diyPicksForSeat) {
      diyPicksFor = (seat, match) => e.tactic.diyPicksForSeat(e.params, seat, match);
      break;
    }
  }
  PROFILES.set(id, Object.freeze({
    // only a sealed profile carries the flag, so a legacy-based profile's view is unchanged
    ...(sealed ? { sealed: true } : {}),
    tunables: tuned,
    ...(diyPicks ? { diyPicks } : {}),
    ...(diyPicksFor ? { diyPicksFor } : {}),
    tactics: Object.freeze(entries.map((e) => Object.freeze({ tactic: e.tactic.id, params: e.params }))),
    slots: Object.freeze({ draft: Object.freeze(slots.draft), economy: Object.freeze(slots.economy), placement: Object.freeze(slots.placement) }),
  }));
  return strategy;
}

/**
 * A strategy's profile: `tactics` ([{ tactic, params }…], top first, without legacy) and `slots` (each RFC #816 slot's
 * tactic ids, draft / economy / placement), plus `sealed: true` for a sealed profile only; null for a strategy that is
 * not a profile. By id: the last profile defined with that id.
 */
export function profileOf(strategy) {
  return PROFILES.get(typeof strategy === 'string' ? strategy : strategy?.id) ?? null;
}
