// server/match/botRehearsalPool.js — (fork) a PRTS seat's layout rehearsal spread over the host page's simulation pool
// (docs/host-browser-bots.md B14). The bot Worker builds the candidates as BattleSpecs and hands them to the page's pool
// (public/js/battle/candidatePool.js); each pool Worker simulates one candidate to its end (CandidateRun) and returns its
// outcome; the outcomes are ranked in candidate order (pickOutcomes), so the pick is the one a sequential RehearsalRun
// over the same candidates makes, whatever order they finished in.
//
// Why that holds: RehearsalRun scores its candidates in order and stops early only a candidate whose counted leaks already
// exceed the best finished one's (never on a boss field). Such a candidate can never become the best: the best's leaks
// only go down along the order. Scoring it in full changes nothing, so ranking every finished candidate in order picks the
// same index. That is true only without the adaptive limits (`stage`, `tickBudget`), which depend on the order: the pool
// takes only PRTS's ranking (poolableLimits), and never a boss field (the Final Assault item hunt counts each operator's
// leader damage during the rehearsal, which a spec run does not report).
//
// Runs in Node and in a browser Worker: no Node APIs. The wall clock is only read for the caller's slice budget.

import { buildBattleSpec, createBattleFromSpec } from '../sim/spec.js';
import { REHEARSAL_ORDERS, rehearsalCap, rehearsalOutcome, RehearsalScore } from '../sim/rehearsal.js';
import { morphBattleOpt } from '../../shared/plugins/rules.js';

/** The most candidates one pooled rehearsal takes (owner's cap, 2026-12-19). */
export const POOL_MAX_CANDIDATES = 64;

/**
 * The rehearsal limits the pool may take: one of PRTS's rankings ('losses' or a role order, REHEARSAL_ORDERS) with no
 * adaptive stop (the pick does not depend on the order). A role order that ranks the layers gained above the leaks stops
 * no candidate early (RehearsalScore.alive), so scoring every candidate in full picks the same index there too. Limits
 * that keep every outcome (`outcomes`, a hyper's two prepared layouts) are poolable: the pooled job keeps them itself
 * (`job.outcomes`).
 */
export function poolableLimits(limits) {
  return !!limits && limits.order !== null && REHEARSAL_ORDERS.includes(limits.order) && !limits.stage && !limits.tickBudget;
}

/**
 * One candidate stepped to its end, as RehearsalRun steps it: up to `cap` ticks, then a forced 'timeout' end. A factory
 * that returns nothing or throws, or a battle that throws while stepping, leaves no outcome (never scored, never picked).
 */
export class CandidateRun {
  /** @param {() => any} factory @param {number} cap ticks */
  constructor(factory, cap) {
    this.factory = factory;
    this.cap = cap;
    this.battle = null;
    this.ticks = 0;
    this.done = false;
    this.failed = false;
  }

  /**
   * Step until the candidate is done or `outOfBudget()` returns true (checked every 4 ticks).
   * @param {null | (() => boolean)} [outOfBudget]
   * @returns {boolean} true once done
   */
  run(outOfBudget = null) {
    if (this.done) return true;
    try {
      if (!this.battle) {
        this.battle = this.factory() || null;
        if (!this.battle) { this.failed = true; this.done = true; return true; }
      }
      const battle = this.battle;
      while (this.ticks < this.cap && !battle.finished) { // loop-cap: the tick cap
        battle.step();
        this.ticks++;
        if (outOfBudget && (this.ticks & 3) === 0 && outOfBudget()) return false;
      }
      if (!battle.finished) battle.forceEnd('timeout');
    } catch {
      this.failed = true;
    }
    this.done = true;
    return true;
  }

  /** The outcome RehearsalScore reads, or null (not built, threw, or not done). */
  outcome(playerId) {
    return this.done && !this.failed ? candidateOutcome(this.battle, playerId) : null;
  }
}

/**
 * What RehearsalScore.note reads of a finished battle, for one player, as plain data that crosses a postMessage: the
 * battle's kind and time limit, the result's reason, time and synthetic flag, and that player's counted leaks, leader
 * damage, kills, own losses and layers gained (server/sim/rehearsal.js rehearsalOutcome, the record a sequential run
 * keeps too).
 */
export function candidateOutcome(battle, playerId) {
  return rehearsalOutcome(battle, playerId);
}

/**
 * A candidate's BattleSpec from its preview battle options (bot.js candidateOpts, or a buy probe's, botPrtsProbe.js), with
 * the match's battle content, lobby rules and data version, as the pool runs it.
 */
export function candidateSpec(m, input) {
  return buildBattleSpec({ ...input, content: m.battleContent, ...morphBattleOpt(m.rules), version: m.data?.config?.version?.id });
}

/** A pooled candidate's battle in a pool Worker: built from its spec on that Worker's data, quietly. */
export function candidateBattle(spec, ds) {
  return createBattleFromSpec(spec, ds, { quiet: true, recordEvents: false });
}

/**
 * Rank the outcomes in candidate order, as RehearsalRun does: index i's outcome, or null / undefined for a candidate that
 * left none (not built, failed, not finished in time). `lossExempt` (UV31, server/sim/rehearsal.js isLossExempt): the
 * caller's loss exemption, applied to each outcome's own `down` / `active` record as RehearsalRun applies it to the
 * battle; the pool's workers never see it.
 * @returns {{ index: number, scored: number }} the winner (0 when nothing was scored) and how many were ranked
 */
export function pickOutcomes(outcomes, playerId, order = null, lossExempt = null) {
  const score = new RehearsalScore(playerId, { order, lossExempt });
  let scored = 0;
  for (let i = 0; i < outcomes.length; i++) {
    const o = outcomes[i];
    if (!o) continue;
    scored++;
    score.note({ kind: o.kind, timeLimit: o.timeLimit ?? undefined, result: () => o.result }, i);
  }
  return { index: score.index, scored };
}

/**
 * The rehearsal job of a pooled prep, with the protocol of bot.js createRehearsalJob (`run(budgetMs)`, `done`, `best`,
 * `stats`, `plans`, `chosen`, `inputs`, `cap`, `limits`): the candidates go to `pool` at once; `run` takes the outcomes
 * that came back and simulates here any candidate the pool gave back as failed (a pool Worker that died), within the
 * budget. `best` is the best of the finished candidates at every moment, so a deadline keeps the best so far. `idle()`
 * gives a promise for the next outcome while there is nothing to simulate here (the Worker waits instead of spinning);
 * `cancel()` drops what the pool still holds.
 * @param {any} m the restored match @param {any} ps the seat @param {any[]} chosen @param {any[]} plans
 * @param {object[]} inputs each candidate's preview battle options (bot.js candidateOpts)
 * @param {number|null} cap @param {any} limits
 * @param {{ submit: (task: { specs: object[], playerId: string, cap: number }, onResult: (index: number, outcome: any, failed: boolean) => void) => { cancel: () => void } }} pool
 * @returns {null | object} null when the candidates cannot be offered (the caller rehearses them itself)
 */
export function createPooledRehearsalJob(m, ps, chosen, plans, inputs, cap, limits, pool) {
  const first = Math.min(inputs.length, POOL_MAX_CANDIDATES);
  const ticks = Number.isFinite(cap) ? cap : rehearsalCap(m.wave && m.wave.timeLimit);
  const toSpec = (o) => candidateSpec(m, o);
  /** @type {object[]} */
  let specs;
  try {
    specs = inputs.slice(0, first).map(toSpec);
  } catch {
    return null;
  }
  /** candidates so far (the list grows by `extend`, never past POOL_MAX_CANDIDATES) */
  let n = first;
  /** per candidate: undefined while out, null when it left no outcome, else its outcome */
  const outcomes = new Array(n).fill(undefined);
  /** candidates the pool gave back: simulated here */
  const local = [];
  let localRun = null;
  let localIndex = -1;
  let waiter = null;
  const wake = () => { const w = waiter; waiter = null; if (w) w(); };
  const job = {
    chosen, plans: plans.slice(0, n), inputs: inputs.slice(0, n), cap: ticks, limits, stats: null, best: plans[0], done: false,
    pending: false, pooled: true, handle: null,
    /**
     * (fork, playbook RH2) Every candidate's outcome by index (undefined while out, null for none): the same record a
     * sequential run keeps in `limits.outcomes`, so the pick of another order over these battles is known without
     * another battle (botPrtsPlacement.js prtsPrepareTwoPicks).
     */
    outcomes,
    run(budgetMs = Infinity) {
      if (job.done) return true;
      if (!job.submitted) submit();
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      const over = Number.isFinite(budgetMs) ? () => performance.now() - t0 >= budgetMs : null;
      for (;;) { // loop-cap: the candidates given back (each taken once)
        if (!localRun) {
          if (!local.length) break;
          localIndex = local.shift();
          const input = job.inputs[localIndex];
          localRun = new CandidateRun(() => m.newBattle(input, { preview: true }), ticks);
        }
        if (!localRun.run(over)) { job.refresh(); return false; }
        outcomes[localIndex] = localRun.outcome(ps.playerId);
        localRun = null;
        if (over && over()) break;
      }
      job.refresh();
      if (outcomes.every((o) => o !== undefined) && !local.length && !localRun) {
        // (piece 6) every candidate is in and the window is still open: more candidates around the best so far
        if (grow()) return false;
        job.done = true;
        return true;
      }
      return false;
    },
    /**
     * `(ranked, plans) => ({ plans, inputs })`: more distinct candidates around the finished ones (`ranked`, best first),
     * or none (the caller's: PRTS's refined copies). Only a pooled job asks, so a count-based rehearsal never grows.
     */
    extend: null,
    /** The best of the finished candidates (in order) and the stats of what was simulated. */
    refresh() {
      const { index, scored } = pickOutcomes(outcomes, ps.playerId, limits?.order ?? null, limits?.lossExempt ?? null);
      job.best = job.plans[index] || job.best;
      job.stats = { pooled: true, candidates: n, completed: scored, choice: index,
        simulated: outcomes.map((o, i) => (o !== undefined ? i : -1)).filter((i) => i >= 0) };
    },
    idle() {
      if (job.done || !job.submitted || local.length || localRun) return null;
      return new Promise((resolve) => { waiter = resolve; });
    },
    /** Stop: the outcomes already in still count (the best so far), what the pool still holds is dropped. */
    cancel() {
      job.refresh();
      try { job.handle?.cancel(); } catch { /* the pool is gone */ }
      job.handle = null;
      wake();
    },
  };
  /**
   * Hand the candidates to the pool, on the first `run` (after the plan batch was acknowledged: no CPU is spent on a plan
   * that went stale). A pool that refuses gives every candidate back: they are all simulated here.
   */
  const onResult = (index, outcome, failed) => {
    if (!(index >= 0 && index < n) || outcomes[index] !== undefined || job.done) return;
    if (failed) { if (!local.includes(index) && index !== localIndex) local.push(index); } else outcomes[index] = outcome || null;
    wake();
  };
  /** Hand candidates `from`… to the pool; a pool that refuses gives them all back (simulated here). */
  const offer = (from) => {
    let handle;
    try {
      handle = pool.submit({ specs: specs.slice(from), offset: from, playerId: ps.playerId, cap: ticks }, onResult);
    } catch {
      handle = null;
    }
    if (handle) job.handle = handle;
    else for (let i = from; i < n; i++) if (outcomes[i] === undefined && !local.includes(i)) local.push(i);
  };
  /**
   * Hand the candidates to the pool, on the first `run` (after the plan batch was acknowledged: no CPU is spent on a plan
   * that went stale).
   */
  const submit = () => {
    job.submitted = true;
    offer(0);
  };
  /** The finished candidates' plans, best first (the ranking applied again without each winner; n ≤ 64). */
  const rankedPlans = () => {
    const left = outcomes.slice();
    const out = [];
    for (let k = 0; k < n; k++) { // loop-cap: the candidates (one taken a pass)
      if (!left.some(Boolean)) break;
      const { index } = pickOutcomes(left, ps.playerId, limits?.order ?? null, limits?.lossExempt ?? null);
      if (!left[index]) break;
      out.push(job.plans[index]);
      left[index] = null;
    }
    return out;
  };
  /** Add the caller's next candidates (distinct, within the cap) and offer them; false when there are none. */
  const grow = () => {
    if (typeof job.extend !== 'function' || n >= POOL_MAX_CANDIDATES || job.cancelled) return false;
    let more;
    try { more = job.extend(rankedPlans(), job.plans); } catch { more = null; }
    const add = Math.min(more?.plans?.length || 0, more?.inputs?.length || 0, POOL_MAX_CANDIDATES - n);
    if (!(add > 0)) return false;
    let added;
    try { added = more.inputs.slice(0, add).map(toSpec); } catch { return false; }
    const from = n;
    job.plans.push(...more.plans.slice(0, add));
    job.inputs.push(...more.inputs.slice(0, add));
    specs = specs.concat(added);
    for (let i = 0; i < add; i++) outcomes.push(undefined);
    n += add;
    offer(from);
    return true;
  };
  job.submitted = false;
  job.cancelled = false;
  const cancel = job.cancel;
  job.cancel = () => { job.cancelled = true; cancel(); };
  return job;
}
