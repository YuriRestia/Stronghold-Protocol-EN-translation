// (fork) rlbot #197: Battle Surrogate layout selector tactic (`surrogate-arrange`).
// Completely overrides legacy rehearsal behaviour (`ctx.next()` is never called): generates up to N candidate boards,
// filters for the top M based on the registered Battle Surrogate MLP, then rehearses the top M with the real simulator
// (`M = 1` turns off rehearsal completely). Pure ESM, browser-safe, deterministic via `m.rngBots()`.

import { defineTactic } from './botTactics.js';
import { getModel } from './ml/modelRegistry.js';
import { predictBattleOutcome } from './ml/SurrogateBattle.js';
import { freeSlot, parseKey, canPlace, tileKey } from './board.js';
import { normDir } from '../sim/dir.js';
import {
  chooseLineup, context, bossWaveOf, planLayoutSteps, REHEARSAL_VARIANTS,
  FA_BODY_PLANS, FA_BODY_WEIGHT, leaderChainPlan, faDamageLineups, distinctPlans,
  candidateOpts, bossCandidateOpts, createRehearsalSteps, applyPlanSteps, LAYOUT_PARAMS,
} from './bot.js';

const tryDo = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const int = (min, max, def) => ({ type: 'int', min, max, default: def });
const DIRS = ['RIGHT', 'DOWN', 'LEFT', 'UP'];

/** Generate deterministic local-search perturbations (facing rotation or legal tile move) of `basePlan`. */
function perturbPlan(m, ps, chosen, basePlan) {
  if (!basePlan || !chosen.length) return null;
  const gd = ps.gd || m.gd;
  const deploy = ps.deployMap();
  const occupied = new Set();
  for (const [, v] of basePlan) if (typeof v === 'string') occupied.add(v.split(':').slice(0, 2).join(','));
  const freeKeys = [];
  for (const k of deploy.keys()) if (!occupied.has(k)) freeKeys.push(k);

  const next = new Map(basePlan);
  if (basePlan.lineup) next.lineup = basePlan.lineup;
  if (basePlan.swaps) next.swaps = basePlan.swaps;

  const piece = chosen[Math.floor(m.rngBots() * chosen.length)];
  const entry = next.get(piece.uid);
  if (!entry || typeof entry !== 'string') return null;
  const [rk, ck, curDir] = entry.split(':');
  const r = Number(rk), c = Number(ck);

  if (freeKeys.length && m.rngBots() < 0.7) {
    const rec = gd.chess(piece.id);
    for (let t = 0; t < 4; t++) {
      const k = freeKeys[Math.floor(m.rngBots() * freeKeys.length)];
      const [nr, nc] = parseKey(k);
      if (canPlace(deploy, nr, nc, rec)) {
        next.set(piece.uid, `${tileKey(nr, nc)}:${curDir || 'RIGHT'}`);
        return next;
      }
    }
  }
  const nd = DIRS[Math.floor(m.rngBots() * DIRS.length)];
  if (normDir(nd) !== normDir(curDir)) {
    next.set(piece.uid, `${tileKey(r, c)}:${nd}`);
    return next;
  }
  return null;
}

export const SURROGATE_ARRANGE = defineTactic({
  id: 'surrogate-arrange',
  describe: 'overrides rehearsal: generates up to N boards, scores with battle surrogate to top M, rehearses top M (M=1 skips rehearsal)',
  params: {
    generateN: int(1, 64, 20),
    topM: int(1, 16, 3),
    modelKey: { type: 'string', default: 'surrogate', maxLen: 128 },
  },
  at: {
    *arrangeSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts = {}] } = ctx;
      const { final = false, defer = false, delegate = false, pooled = false, candidatePlans = null } = opts;
      const gd = ps.gd || m.gd;
      const c = context(m, ps);
      const chosen = chooseLineup(m, ps, c).set;
      const chosenSet = new Set(chosen.map((q) => q.uid));

      // Withdraw unchosen pieces to hand (or sell if full)
      for (const [, q] of [...ps.board]) {
        if (q.kind !== 'chess' || chosenSet.has(q.uid)) continue;
        const idx = freeSlot(ps.hand);
        if (idx >= 0) tryDo(() => ps.move(q.uid, { area: 'hand', idx }));
        else tryDo(() => ps.sell(q.uid));
      }
      yield;

      const boss = !m.wave && !!bossWaveOf(m, ps);
      const hasBattle = !!(m.wave || boss);
      let plans = [];
      let rehChosen = chosen;

      if (final && hasBattle) {
        for (const v of REHEARSAL_VARIANTS) {
          if (plans.length >= p.generateN) break;
          plans.push(yield* planLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...v }));
        }
        if (boss) {
          const chain = leaderChainPlan(m, ps, chosen, plans[0]);
          if (chain) plans.splice(1, 0, chain);
          for (let i = 0; i < FA_BODY_PLANS; i++) {
            plans.push(yield* planLayoutSteps(m, ps, chosen, { ...LAYOUT_PARAMS, ...REHEARSAL_VARIANTS[i % REHEARSAL_VARIANTS.length], body: FA_BODY_WEIGHT }));
          }
          const dl = faDamageLineups(m, ps, chosen, c);
          if (dl.length) {
            const own = new Set(chosen.map((q) => q.uid));
            for (const pl of plans) if (!pl.lineup) pl.lineup = own;
            const known = new Set(rehChosen.map((q) => q.uid));
            for (const d of dl) {
              if (plans.length >= p.generateN) break;
              const pl = yield* planLayoutSteps(m, ps, d.set);
              pl.lineup = new Set(d.set.map((q) => q.uid));
              pl.swaps = d.swaps;
              plans.push(pl);
              for (const q of d.ins) if (!known.has(q.uid)) { known.add(q.uid); rehChosen = [...rehChosen, q]; }
            }
          }
        }
        if (candidatePlans && m.botRehearsal > 1) {
          plans = yield* candidatePlans(m, ps, chosen, plans);
          if (plans.some((pl) => pl && pl.lineup)) {
            const own = new Set(chosen.map((q) => q.uid));
            const known = new Set(rehChosen.map((q) => q.uid));
            const byUid = new Map(ps.allChess().map((q) => [q.uid, q]));
            for (const pl of plans) {
              if (!pl) continue;
              if (!pl.lineup) pl.lineup = own;
              for (const uid of pl.lineup) {
                if (!known.has(uid) && byUid.has(uid)) {
                  known.add(uid);
                  rehChosen = [...rehChosen, byUid.get(uid)];
                }
              }
            }
          }
        }
        plans = distinctPlans(plans);
        // Fill remaining budget up to generateN with deterministic local perturbations
        let tries = 0;
        while (plans.length < p.generateN && tries < p.generateN * 3 && plans.length > 0) {
          tries++;
          const base = plans[tries % plans.length];
          const cand = perturbPlan(m, ps, chosen, base);
          if (cand) plans = distinctPlans([...plans, cand]);
        }
      } else {
        plans.push(yield* planLayoutSteps(m, ps, chosen));
      }

      if (!plans.length) return null;
      plans = plans.slice(0, p.generateN);

      const model = getModel(p.modelKey);
      let topPlans = plans;
      if (final && hasBattle && plans.length > 1 && model) {
        const byUid = new Map(rehChosen.map((q) => [q.uid, q]));
        const scored = [];
        for (let i = 0; i < plans.length; i++) {
          let bOpts = null;
          try {
            bOpts = boss ? bossCandidateOpts(m, ps, byUid, plans[i]) : candidateOpts(m, ps, byUid, plans[i]);
          } catch { bOpts = null; }
          if (!bOpts || !bOpts.players?.length) {
            scored.push({ plan: plans[i], score: -1e9, idx: i });
            continue;
          }
          const pred = predictBattleOutcome(model, bOpts, bOpts.players[0], gd);
          const score = boss ? (pred.bossDmgFrac - 0.5 * pred.leakFrac) : (pred.cleanScore - 2.0 * pred.leakFrac);
          scored.push({ plan: plans[i], score, idx: i });
        }
        scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
        topPlans = scored.slice(0, p.topM).map((x) => x.plan);
      } else {
        topPlans = plans.slice(0, p.topM);
      }

      // M=1 (or rehearsal disabled) -> no real simulator rehearsal at all
      if (p.topM <= 1 || !final || !hasBattle || topPlans.length < 2 || !(m.botRehearsal > 0)) {
        yield* applyPlanSteps(m, ps, rehChosen, topPlans[0]);
        return null;
      }

      const job = yield* createRehearsalSteps(m, ps, rehChosen, topPlans, {
        delegate, pooled, candidateLimit: p.topM, maxCandidates: p.topM,
      });
      if (!defer && job) job.run();
      yield* applyPlanSteps(m, ps, !defer && job ? rehChosen : chosen, !defer && job ? job.best : topPlans[0]);
      return job;
    },
  },
});

export const SURROGATE_TACTICS = Object.freeze([SURROGATE_ARRANGE]);
