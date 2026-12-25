// server/sim/rehearsal.js — the bot layout rehearsal's comparison, shared by the server and by the host's browser
// (DESIGN §14 rehearsal delegation). The candidates of one rehearsal are simulated once each and the winner is the one
// with the fewest counted leaks, then the most leader damage, then the most kills, then the earliest candidate — on a
// boss field (Final Assault, Hidden Core) leader damage less a leak's cost first (§37.61, FA_LEAK_SECONDS)
// (server/match/bot.js); a caller's `limits.order` 'losses' (the PRTS bot) adds kills, own losses and clear time to the
// tie-breaks, and the role orders 'anchor', 'hyper', 'boss' and 'unite' (the PRTS bot by role) rank by their own keys
// (REHEARSAL_ORDERS). Those PRTS orders count her own operators lost as the operators still down at the battle's end
// (knocked out and not back, operatorsLost), less the caller's exempt set (`limits.lossExempt`, playbook UV31); the
// default order and the knock-out count `perPlayer.deaths` are untouched. Both sides
// step the same BattleSpecs in the same order and use THIS module, so a rehearsal delegated to a browser picks exactly
// the candidate the server would pick — including the early stop (a candidate whose counted leaks already exceed the
// best finished one's can no longer win) and the tick cap (the field's time limit + 5 s of slack).
//
// Pure ESM (served at /sim/rehearsal.js): no Node API, no clock, no randomness — the caller owns the stepping, the
// candidates' construction and its wall-clock slices (`RehearsalRun.run(outOfBudget)`).

/**
 * Ticks one candidate may take: its time limit + 5 s of slack. A round without a limit is rehearsed for 60 s of game
 * time (the `Battle` default), like the server's own rehearsal cap before this module existed.
 * @param {number|undefined|null} timeLimit game seconds of the field
 */
export const rehearsalCap = (timeLimit) => Math.ceil(((Number(timeLimit) || 60) + 5) * 30);

/**
 * §37.61 [ASSUMED]: a boss field (Final Assault, Hidden Core) goes on until the team's LP runs out or the pool is empty,
 * so a leak there — about 1 LP — costs about one real second of a fight of ~120 + LP real seconds: its rehearsal ranks
 * leader damage × (1 − counted leaks / FA_LEAK_SECONDS) first (a tie falls back to the usual order) and stops no
 * candidate early (one that leaks more can still deal more). Solo 终极 1–320 with the body candidates: 52.0 → 55.9 %.
 */
export const FA_LEAK_SECONDS = 150;

/** A boss field's battle (Final Assault or Hidden Core): its rehearsal ranks leader damage first. */
const bossField = (battle) => !!battle && (battle.kind === 'boss' || battle.kind === 'hidden');

/** Counted leaks of `playerId` in a battle (running or finished): the settle rule's count. */
export function rehearsalLeaks(battle, playerId) {
  const r = battle && typeof battle.result === 'function' ? battle.result() : null;
  const pp = r && r.perPlayer && r.perPlayer[playerId];
  return pp ? (pp.leaked || []).filter((l) => l && l.counted !== false).length : 0;
}

/** The most a quick clear adds to a candidate's score: less than one kill, more than the candidate order's 0.01 steps. */
export const QUICK_CLEAR = 0.5;
/** Game seconds a round without a time limit is measured against for QUICK_CLEAR. */
const QUICK_CLEAR_REF = 120;

/**
 * GitHub #117: how quickly a battle was cleared, QUICK_CLEAR × the share of the round's time limit it left unused (0 when
 * it was not cleared, e.g. it ran out of time). Part of the last tie-break (RehearsalScore).
 */
export function quickClear(battle, result) {
  if (!result || result.reason !== 'cleared' || !Number.isFinite(result.time)) return 0;
  const limit = Number.isFinite(battle?.timeLimit) && battle.timeLimit > 0 ? battle.timeLimit : QUICK_CLEAR_REF;
  return QUICK_CLEAR * Math.max(0, Math.min(1, 1 - result.time / limit));
}

/**
 * Optional rankings a caller may ask for (`limits.order`); `null` is the default ranking every strategy had before.
 * 'losses': after counted leaks, leader damage and the layers gained, more kills, then fewer own operators lost
 * (`perPlayer.deaths`), then the quicker clear, then the default number (the PRTS bot, crew-docs/PRTS-playbook.md
 * rows 6c2 and 6l).
 * The judge orders by role (the PRTS bot, playbook row RH2), each a strict order of the keys in ORDER_KEYS, then the
 * default number:
 * 'anchor': fewer counted leaks, more layers gained, fewer own operators lost, the quicker clear;
 * 'hyper': more layers gained, fewer counted leaks, fewer own operators lost, the quicker clear;
 * 'boss': the quicker clear (on a boss field: the boss pool emptied sooner), then more leader damage; nothing else.
 * 'unite': the anchor's order when a teammate is expected to leak (playbook RH5, a unite phase coming): fewer counted
 * leaks, fewer own operators lost, more layers gained, the quicker clear.
 * Leader damage and kills, which the role orders do not speak about, rank below their keys. On a boss field the role
 * orders ('anchor', 'hyper', 'unite') rank as 'boss' (a boss field has one job).
 */
export const REHEARSAL_ORDERS = Object.freeze([null, 'losses', 'anchor', 'hyper', 'boss', 'unite']);

/**
 * The keys of each ranked order, first decides (REHEARSAL_ORDERS); 'losses' as its own code ranks a normal field. Every
 * one is a PRTS order (the default, null, has no keys). `lost` (playbook UV31): her operators still down at the end less
 * the exempt set (operatorsLost); `deaths` (every knock-out, BattleResult perPlayer.deaths) is still recorded and
 * compared by a caller that asks for it, but no order ranks by it.
 */
const ORDER_KEYS = Object.freeze({
  losses: Object.freeze(['leaks', 'boss', 'gain', 'kills', 'lost', 'time']),
  anchor: Object.freeze(['leaks', 'gain', 'lost', 'time', 'boss', 'kills']),
  hyper: Object.freeze(['gain', 'leaks', 'lost', 'time', 'boss', 'kills']),
  boss: Object.freeze(['time', 'boss']),
  unite: Object.freeze(['leaks', 'lost', 'gain', 'time', 'boss', 'kills']),
});

/** Keys where the smaller value is the better one (the others: the larger). */
const LOWER_BETTER = new Set(['leaks', 'deaths', 'lost', 'time']);

/** The most entries a loss exemption takes (`limits.lossExempt`): its gate alliances and its operators. */
export const LOSS_EXEMPT_GATES_MAX = 8;
export const LOSS_EXEMPT_UNITS_MAX = 32;
/** The most alliances one exempt operator's entry names. */
const LOSS_EXEMPT_FEEDS_MAX = 8;

/**
 * Whether `x` is a loss exemption (null / undefined: none): { gate: [[bondId, tier]], units: [[uid, [bondId…]]] }
 * within the caps above, plain JSON (it crosses the b.rehearsal frame and the pool's postMessage).
 */
export function isLossExempt(x) {
  if (x == null) return true;
  if (typeof x !== 'object' || !Array.isArray(x.gate) || !Array.isArray(x.units)) return false;
  if (x.gate.length > LOSS_EXEMPT_GATES_MAX || x.units.length > LOSS_EXEMPT_UNITS_MAX) return false;
  const gateOk = x.gate.every((g) => Array.isArray(g) && g.length === 2 && typeof g[0] === 'string'
    && Number.isInteger(g[1]) && g[1] >= 1);
  const unitOk = x.units.every((u) => Array.isArray(u) && u.length === 2 && Number.isSafeInteger(u[0])
    && Array.isArray(u[1]) && u[1].length <= LOSS_EXEMPT_FEEDS_MAX && u[1].every((b) => typeof b === 'string'));
  return gateOk && unitOk;
}

/**
 * The uids of `playerId`'s operators still down at the end of `battle`: knocked out (their last removal's reason is
 * 'killed', server/sim/battle/deploy.js _remove `removeReason`) and not back on the field (`alive` false). A redeploy of
 * any kind (the immediate one, a revive, the timed one) sets `alive` again, so an operator that came back is not here;
 * one that left by a retreat is not a knock-out. Sorted, plain numbers.
 */
export function downAtEnd(battle, playerId) {
  const side = Array.isArray(battle?.players) ? battle.players.find((p) => p && p.playerId === playerId) : null;
  const out = [];
  for (const u of side?.units || []) {
    if (u && u.kind === 'op' && !u.alive && u.removeReason === 'killed' && u.uid != null) out.push(u.uid);
  }
  return out.sort((a, b) => a - b);
}

/** `playerId`'s active alliances in `battle` with their tier ([[bondId, tier]], sorted by id): its bond snapshot. */
export function activeTiers(battle, playerId) {
  const ps = typeof battle?.getPlayer === 'function' ? battle.getPlayer(playerId) : null;
  const out = [];
  for (const [id, b] of Object.entries(ps?.bonds || {})) {
    if (b && b.active) out.push([id, Number(b.tier) || 0]);
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Own operators lost (playbook UV31): of `down` (downAtEnd), those the exemption `exempt` (isLossExempt) does not cover.
 * An operator of `exempt.units` is covered when one gate alliance is active at its tier or above in `active`
 * (activeTiers) and one of the operator's own listed alliances is active. The one rule the rehearsal, the pool's
 * outcomes, the buy probes and the PRTS planner all count by.
 */
export function operatorsLost(down, active, exempt = null) {
  const list = Array.isArray(down) ? down : [];
  if (!exempt || !Array.isArray(exempt.units) || !exempt.units.length) return list.length;
  const tiers = new Map(Array.isArray(active) ? active : []);
  const open = (exempt.gate || []).some(([id, tier]) => (tiers.get(id) || 0) >= tier);
  if (!open) return list.length;
  const covered = new Set();
  for (const [uid, feeds] of exempt.units) {
    if ((feeds || []).some((b) => tiers.has(b))) covered.add(uid);
  }
  return list.filter((uid) => !covered.has(uid)).length;
}

/** Whether an order's first key is the counted leaks (only then may a candidate leaking more be stopped early). */
const leaksFirst = (order) => order === null || order === 'losses' || order === 'anchor' || order === 'unite';

/** The role orders, which rank as 'boss' on a boss field. */
const ROLE_ORDERS = new Set(['anchor', 'hyper', 'unite']);

/**
 * The order a battle is ranked by: a role order ('anchor', 'hyper', 'unite') on a boss field ranks as 'boss'.
 * @param {null | string} order
 * @param {any} [battle]
 */
export function rankedOrder(order, battle = null) {
  if (ROLE_ORDERS.has(order) && bossField(battle)) return 'boss';
  return order;
}

/**
 * What RehearsalScore.note reads of a finished battle, for one player, as plain data (it crosses a postMessage, and a
 * rehearsal that keeps every candidate's outcome stores it, RehearsalRun `outcomes`): the battle's kind and time limit,
 * the result's reason, time and synthetic flag, and that player's counted leaks, leader damage, kills, own losses, layers
 * gained, and (UV31) the uids of its operators down at the end (downAtEnd) with its active alliances (activeTiers). Scoring it (`{ kind, timeLimit, result: () => outcome.result }`) gives what scoring the battle gives.
 * @returns {null | { kind: any, timeLimit: number | null, result: object }}
 */
export function rehearsalOutcome(battle, playerId) {
  const r = battle && typeof battle.result === 'function' ? battle.result() : null;
  if (!r) return null;
  const pp = r.perPlayer && r.perPlayer[playerId];
  const mine = pp ? {
    leaked: (pp.leaked || []).map((l) => ({ counted: !!l && l.counted !== false })),
    bossDamage: Number(pp.bossDamage) || 0,
    killed: pp.killed || 0,
    deaths: Number(pp.deaths) || 0,
    layerGains: { ...(pp.layerGains || {}) },
    // UV31: what operatorsLost needs, so the scorer applies its exemption to a pooled outcome as to the battle
    down: downAtEnd(battle, playerId),
    active: activeTiers(battle, playerId),
  } : null;
  return {
    kind: battle.kind ?? null,
    timeLimit: Number.isFinite(battle.timeLimit) ? battle.timeLimit : null,
    result: { reason: r.reason ?? null, time: Number.isFinite(r.time) ? r.time : null, synthetic: !!r.synthetic,
      perPlayer: mine ? { [playerId]: mine } : {} },
  };
}

/**
 * The keys the ranked orders compare, read from a rehearsalOutcome record (or a pooled candidate's, the same shape) for
 * `playerId`: { leaks, boss, gain, kills, deaths, lost, time } as RehearsalScore.note computes them from the battle
 * (`lost`: operatorsLost with the caller's exemption; `time`: the clear time, Infinity when not cleared). null when the
 * record holds no result for that player. Read-only: the theater's layout record (the PRTS bot) reads it.
 * @param {any} outcome @param {string} playerId @param {any} [lossExempt]
 */
export function outcomeKeys(outcome, playerId, lossExempt = null) {
  const r = outcome && outcome.result;
  const pp = r && !r.synthetic && r.perPlayer && r.perPlayer[playerId];
  if (!pp) return null;
  return {
    leaks: (pp.leaked || []).filter((l) => l && l.counted !== false).length,
    boss: Math.max(0, Number(pp.bossDamage) || 0),
    gain: Object.values(pp.layerGains || {}).reduce((s, n) => s + (Number(n) || 0), 0),
    kills: pp.killed || 0,
    deaths: Math.max(0, Number(pp.deaths) || 0),
    lost: operatorsLost(Array.isArray(pp.down) ? pp.down : [], Array.isArray(pp.active) ? pp.active : [], lossExempt),
    time: r.reason === 'cleared' && Number.isFinite(r.time) ? r.time : Infinity,
  };
}

/**
 * The first key of a ranked order on which outcomes `a` and `b` (outcomeKeys) differ, or null when they are equal on
 * every key (the theater's layout record: what decided between two candidates).
 * @param {string} order @param {any} a @param {any} b
 */
export function decidingKey(order, a, b) {
  for (const k of ORDER_KEYS[order] || []) if (a[k] !== b[k]) return k;
  return null;
}

/** The most candidates a rehearsal's `record` (RehearsalRun) keeps an entry for: the pool's cap, POOL_MAX_CANDIDATES. */
export const REHEARSAL_RECORD_MAX = 64;

/**
 * Two rehearsal outcomes on a ranked order (REHEARSAL_ORDERS except null): negative when `a` is better, positive when
 * `b` is, 0 when they are equal on every key. An outcome: `{ leaks, boss, gain, kills, deaths, lost, time }` (time: the
 * clear time, Infinity when not cleared; lost: operatorsLost, the key the orders rank own losses by).
 * @param {string} order
 * @param {{ leaks: number, boss: number, gain: number, kills: number, deaths: number, time: number }} a
 * @param {{ leaks: number, boss: number, gain: number, kills: number, deaths: number, time: number }} b
 */
export function compareRehearsalOutcomes(order, a, b) {
  const keys = ORDER_KEYS[order];
  if (!keys) throw new RangeError(`Unknown rehearsal order ${order}`);
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (x === y) continue;
    const aBetter = LOWER_BETTER.has(k) ? x < y : x > y;
    return aBetter ? -1 : 1;
  }
  return 0;
}

/**
 * The best candidate of a rehearsal so far: `index` into the candidate order, `leaks` / `boss` / `score`.
 * Counted leaks rank first; leader damage breaks a leak tie; `score` (the old −1000/kills/position number) breaks the rest.
 * A boss field ranks leader damage less a leak's cost first (§37.61, FA_LEAK_SECONDS). `order` 'losses' adds kills,
 * own losses and clear time before `score` (REHEARSAL_ORDERS).
 */
export class RehearsalScore {
  /**
   * @param {string} playerId whose leaks and kills the candidates are compared by
   * @param {{ order?: null | 'losses' | 'anchor' | 'hyper' | 'boss' }} [opts]
   */
  constructor(playerId, { order = null, lossExempt = null } = {}) {
    this.playerId = playerId;
    this.order = order;
    // UV31: the operators whose knock-outs are no loss to the caller (isLossExempt); read by the PRTS orders only
    this.lossExempt = lossExempt;
    this.lost = Infinity;
    this.index = 0;
    this.leaks = Infinity;
    this.boss = -Infinity;
    this.gain = -Infinity;
    this.kills = -Infinity;
    this.deaths = Infinity;
    this.time = Infinity;
    this.score = -Infinity;
  }

  /** 'losses' order: more kills, then fewer own operators lost (`lost`), then the quicker clear; null when all equal. */
  _lossesBetter(kills, lost, time) {
    if (kills !== this.kills) return kills > this.kills;
    if (lost !== this.lost) return lost < this.lost;
    if (time !== this.time) return time < this.time;
    return null;
  }

  /**
   * Whether a running candidate can still win: its counted leaks do not exceed the best finished one's. The early stop
   * the server's rehearsal always had (a candidate beaten here is not scored).
   */
  alive(battle) {
    if (bossField(battle)) return true;
    // an order that ranks something above the leaks (the hyper's layers gained) can still pick a candidate leaking more
    if (!leaksFirst(this.order)) return true;
    return !(this.leaks < Infinity && rehearsalLeaks(battle, this.playerId) > this.leaks);
  }

  /**
   * Score the finished candidate `candidateIndex`. Fewer counted leaks win. On a leak tie, more leader damage wins
   * (a Final Assault rehearsal; a normal field records 0). On a tie of both, −1000 per leak + kills − 0.01 × position
   * keeps the earlier candidate, and that number is what `score` stores. A battle without a result of its own (a
   * stand-in for a constructor failure) is no candidate at all.
   * One counted leak still outranks any leader-damage difference on a normal field: a leak spends LP, and the pools are
   * far smaller than the weight of one leak in the old score. [ASSUMED] #315. A boss field ranks leader damage ×
   * (1 − leaks / FA_LEAK_SECONDS) first (§37.61); an equal value falls back to that order.
   * @returns {boolean} true when this candidate is the new best
   */
  note(battle, candidateIndex) {
    const r = battle && typeof battle.result === 'function' ? battle.result() : null;
    const pp = r && !r.synthetic && r.perPlayer && r.perPlayer[this.playerId];
    if (!pp) return false;
    const leaks = (pp.leaked || []).filter((l) => l && l.counted !== false).length;
    const boss = Math.max(0, Number(pp.bossDamage) || 0);
    // GitHub #117: a quicker clear adds up to QUICK_CLEAR (less than one kill) to the last tie-break, so of boards that
    // are otherwise equal the bot stops picking one that stalls the round. Leaks, leader damage and the stacks gained
    // still rank first, so a board that stalls for stacks (Kjerag's Frozen, Foresight) is still picked.
    const score = -leaks * 1000 + (pp.killed || 0) + quickClear(battle, r) - candidateIndex * 0.01;
    // §37.37: the layers the battle gained (its 特质 and bonds, `layerGains`) break a leak and leader-damage tie
    const gain = Object.values(pp.layerGains || {}).reduce((s, n) => s + (Number(n) || 0), 0);
    // the 'losses' order's keys: kills, own operators knocked out (BattleResult perPlayer.deaths), clear time
    const kills = pp.killed || 0;
    const deaths = Math.max(0, Number(pp.deaths) || 0);
    const time = r.reason === 'cleared' && Number.isFinite(r.time) ? r.time : Infinity;
    // UV31, the PRTS orders' `lost`: her operators down at the end less the exempt set (operatorsLost), from a pooled
    // outcome's own record (`down`, `active`) or the battle itself; the default order never reads it
    const lost = this.order === null ? 0 : operatorsLost(
      Array.isArray(pp.down) ? pp.down : downAtEnd(battle, this.playerId),
      Array.isArray(pp.active) ? pp.active : activeTiers(battle, this.playerId),
      this.lossExempt,
    );
    const take = () => {
      this.score = score;
      this.leaks = leaks;
      this.boss = boss;
      this.gain = gain;
      this.kills = kills;
      this.deaths = deaths;
      this.lost = lost;
      this.time = time;
      this.index = candidateIndex;
      return true;
    };
    // a judge order by role (playbook RH2): a strict order of its keys, then the default number; the first candidate
    // scored is the best so far
    const ranked = rankedOrder(this.order, battle);
    if (ranked && ranked !== 'losses') {
      if (this.score === -Infinity) return take();
      const c = compareRehearsalOutcomes(ranked, { leaks, boss, gain, kills, deaths, lost, time }, this);
      if (c !== 0) return c < 0 ? take() : false;
      return score > this.score ? take() : false;
    }
    if (bossField(battle) && this.leaks < Infinity && (boss > 0 || this.boss > 0)) {
      const value = boss * Math.max(0, 1 - leaks / FA_LEAK_SECONDS), best = this.boss * Math.max(0, 1 - this.leaks / FA_LEAK_SECONDS);
      if (Math.abs(value - best) > 1e-6) {
        if (value < best) return false;
        return take();
      }
    }
    if (leaks !== this.leaks) return leaks < this.leaks ? take() : false;
    if (boss !== this.boss) return boss > this.boss ? take() : false;
    if (gain !== this.gain) return gain > this.gain ? take() : false;
    if (this.order === 'losses') {
      const better = this._lossesBetter(kills, lost, time);
      if (better !== null) return better ? take() : false;
    }
    return score > this.score ? take() : false;
  }
}

/**
 * One rehearsal run: the candidate battles in their order, stepped and scored by {@link RehearsalScore}. A candidate is
 * a factory (`() => battle`) the run calls when its turn comes — the caller keeps building them inside its slices, so a
 * `Battle`'s construction (a whole battle's setup) belongs to the same slice budget as its stepping instead of happening
 * for every candidate before the budget is looked at. One build cannot be interrupted (no hard real-time slicing): the
 * budget is checked between candidates, so a slice overruns by at most one build.
 * The candidates are consumed and dropped as they finish (a long rehearsal holds one battle at a time).
 *
 *   const run = new RehearsalRun(inputs.map((o) => () => m.newBattle(o)), playerId, cap, { onError });
 *   run.run(() => outOfTime());   // false: the budget ran out, call again to continue
 *   run.score.index               // the winning candidate
 */
export class RehearsalRun {
  /**
   * @param {Array<() => (any | null)>} candidates the candidates in order, each a factory returning its battle; one that
   *   returns nothing (or throws) could not be built and is skipped like the stand-in the server's own rehearsal gets:
   *   never scored, never picked
   * @param {string} playerId whose leaks and kills the candidates are compared by
   * @param {number} cap ticks per candidate ({@link rehearsalCap})
   * @param {{ onError?: (e: Error, index: number) => void, stage?: number, tickBudget?: number,
   *   order?: null | 'losses' | 'anchor' | 'hyper' | 'boss' | 'unite', outcomes?: null | any[], lossExempt?: any }} [opts]
   *   `lossExempt` (UV31, isLossExempt): the operators whose knock-outs the PRTS orders do not count as lost;
   *   a factory that throws is reported and skipped; `order` picks a ranking of REHEARSAL_ORDERS (absent: the default);
   *   `outcomes` (an array, absent: none kept) receives each scored candidate's outcome at its index
   *   ({@link rehearsalOutcome}), so the pick of another order over the same battles is known without another battle
   *   (the PRTS hyper's two prepared layouts, playbook RH2); a candidate stopped early or never built leaves no entry;
   *   `record` (an array, absent: none kept; the theater's layout record, the PRTS bot while a trace runs) receives the
   *   same outcome for a scored candidate and `{ stopped: true, leaks, at }` (its counted leaks and game time when it
   *   was stopped) for one stopped early, for the first REHEARSAL_RECORD_MAX candidates. It is only written, never read
   *   here: the scoring, the early stop and the pick are the same with and without it
   */
  constructor(candidates, playerId, cap, {
    onError = null, stage = 0, tickBudget = 0, order = null, outcomes = null, lossExempt = null, record = null,
  } = {}) {
    this.candidates = candidates;
    this.cap = cap;
    if (!Number.isInteger(stage) || stage < 0 || stage > 8
      || !Number.isSafeInteger(tickBudget) || tickBudget < 0
      || !REHEARSAL_ORDERS.includes(order)
      || (outcomes !== null && !Array.isArray(outcomes))
      || (record !== null && !Array.isArray(record))
      || !isLossExempt(lossExempt)) throw new RangeError('Invalid rehearsal limits');
    this.outcomes = outcomes;
    this.record = record;
    this.stage = stage;
    this.tickBudget = tickBudget;
    this.totalTicks = 0;
    this.completed = 0;
    this.zeroComplete = false;
    this.stopReason = null;
    this.score = new RehearsalScore(playerId, { order, lossExempt });
    this.onError = onError;
    this.index = 0;
    this.ticks = 0;
    /** The battle of the candidate being stepped (a factory is called once; a slice that stops mid-candidate resumes it). */
    this.current = null;
  }

  /**
   * Build and step the candidates until every one is done or `outOfBudget()` (the caller's wall-clock slice) returns
   * true.
   * @param {null | (() => boolean)} [outOfBudget] checked every 4 ticks and between candidates (a candidate built in
   *   this call is always stepped or scored before the check), so a slice never exceeds 4 ticks of stepping (plus the
   *   one build of the candidate it stops on) past its budget; the first candidate of a call always runs, so every call
   *   makes progress. A test replay passes the same check points and ignores the wall clock (`control`).
   * @param {null | { note?: (n: number) => void }} [control] when set, each stepped tick is counted for the journal
   * @returns {boolean} true when every candidate is done
   */
  run(outOfBudget = null, control = null) {
    // ticks stepped in THIS call: the budget is checked every 4 of them, across the candidate boundary too
    let n = 0;
    // a candidate was consumed in THIS call: the check between candidates asks once the call did anything, so a
    // candidate that never ticks (it was already finished, it could not be built, its construction threw) cannot run
    // the whole candidate list past the caller's budget either
    let worked = false;
    const note = () => { n++; this.totalTicks++; if (control) control.note(1); this.spent = n; };
    while (this.index < this.candidates.length) { // loop-cap: the candidate list
      // a candidate that ended mid-slice (finished, cap, or beaten at a 64-tick check that skipped the budget test):
      // check the budget before building and stepping the next one
      if (outOfBudget && worked && outOfBudget()) { this.spent = n; return false; }
      if (!this.current && ((this.stage && this.index >= this.stage && this.zeroComplete)
        || (this.tickBudget && this.totalTicks >= this.tickBudget))) {
        this.stopReason = this.zeroComplete && this.index >= this.stage ? 'zero' : 'budget';
        this.candidates.fill(null, this.index);
        this.spent = n;
        return true;
      }
      try {
        // the candidate of this turn, built when the first slice reaches it: its construction is part of the sliced
        // work, and the battle stays in `this.current` for the slices that continue it
        if (!this.current) {
          const candidate = this.candidates[this.index];
          this.candidates[this.index] = null;
          this.current = candidate() || null;
        }
        const battle = this.current;
        if (battle) {
          let beaten = false;
          while (this.ticks < this.cap && !battle.finished && (!this.tickBudget || this.totalTicks < this.tickBudget)) { // loop-cap: the tick cap
            battle.step();
            this.ticks++;
            note();
            if ((this.ticks & 63) === 0 && !this.score.alive(battle)) { beaten = true; break; }
            if (outOfBudget && (n & 3) === 0 && outOfBudget()) { this.spent = n; return false; }
          }
          if (beaten && this.record && this.index < REHEARSAL_RECORD_MAX) {
            this.record[this.index] = { stopped: true, leaks: rehearsalLeaks(battle, this.score.playerId),
              at: Number.isFinite(battle.time) ? battle.time : null };
          }
          if (!beaten) {
            const complete = battle.finished;
            if (!complete) battle.forceEnd('timeout');
            // Adaptive candidates interrupted by a cap cannot displace a completed result.
            const result = complete ? battle.result() : null;
            if (!this.stage || (complete && !result?.errors)) {
              this.score.note(battle, this.index);
              if (this.outcomes) this.outcomes[this.index] = rehearsalOutcome(battle, this.score.playerId);
              if (this.record && this.index < REHEARSAL_RECORD_MAX) this.record[this.index] = rehearsalOutcome(battle, this.score.playerId);
            }
            if (complete) {
              this.completed++;
              if (result?.reason === 'cleared' && !result.synthetic && !result.errors
                && result.perPlayer?.[this.score.playerId] && rehearsalLeaks(battle, this.score.playerId) === 0) {
                this.zeroComplete = true;
              }
            }
          }
        }
      } catch (e) {
        this.onError?.(e, this.index);
      }
      worked = true;
      this.current = null;
      this.index++;
      this.ticks = 0;
    }
    this.stopReason ||= 'exhausted';
    this.spent = n;
    return true;
  }
}
