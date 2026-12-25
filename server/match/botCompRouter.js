// (fork) rlbot #197: Goal-Conditioned Comp Router (`comp-router`, orca-neon 14-rlbot-architecture-decisions.md §3).
// Classical deterministic 3-state FSM (`UNCOMMITTED` -> `COMMITTED` -> single `PIVOTED`) in `adaptive` mode,
// plus non-shipped `pin` mode for #197 Playstyle / Rare-State fishing.
// Pure ESM, browser-safe, zero RNG, < 1 ms/prep.

import { defineTactic } from './botTactics.js';
import { freeSlot } from './board.js';
import { registerModel, getModel } from './ml/modelRegistry.js';

export const COMP_GOALS_MODEL_KEY = 'bot-comp-goals';

const DEFAULT_GOALS = Object.freeze([
  {
    id: 'kjerag_anchor', coreBond: 'kjeragShip', supportBonds: ['steadShip', 'preciShip'],
    engineOps: [], preferredBands: ['band_jesica', 'band_sciurus'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 6 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
  {
    id: 'sargon_mid', coreBond: 'sargonShip', supportBonds: ['raidShip', 'indomShip'],
    engineOps: [], preferredBands: ['band_pepe', 'band_narant'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 6 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
  {
    id: 'yan_9', coreBond: 'yanShip', supportBonds: ['arcaneShip', 'investShip'],
    engineOps: ['chess_char_5_12_a', 'chess_char_2_04_a'], preferredBands: ['band_duyaoy', 'band_yu', 'band_dusk'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 5 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
  {
    id: 'laterano_300', coreBond: 'lateranoShip', supportBonds: ['visiShip', 'preciShip'],
    engineOps: [], preferredBands: ['band_paganini'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 6 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
  {
    id: 'victoria_500', coreBond: 'victoriaShip', supportBonds: ['steadShip', 'indomShip'],
    engineOps: [], preferredBands: ['band_harold'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 6 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
  {
    id: 'kazimierz_500', coreBond: 'kazimierzShip', supportBonds: ['swiftShip', 'preciShip'],
    engineOps: ['chess_char_4_19_a', 'chess_char_2_18_a'], preferredBands: ['band_mlynar'],
    commitThreshold: { minRound: 2, maxRound: 6, minScore: 6 },
    pivotThreshold: { maxRound: 8, abandonIfMembersBelow: 2 },
  },
]);

export function registerCompGoals(goalsJson) {
  return registerModel(COMP_GOALS_MODEL_KEY, goalsJson);
}

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };

function scoreGoal(m, ps, goal) {
  const gd = ps.gd || m.gd;
  if (gd.modeInactiveBonds?.has(goal.coreBond)) return -1e9;
  const engines = new Set(goal.engineOps || []);
  let ownedMembers = 0;
  let ownedEngines = 0;
  const seen = new Set();
  for (const q of ps.allChess()) {
    const b = gd.baseIdOf(q.id);
    if (engines.has(b)) ownedEngines++;
    if (!seen.has(b)) {
      seen.add(b);
      if ((gd.chess(q.id)?.bonds || []).includes(goal.coreBond)) ownedMembers++;
    }
  }
  let shopMembers = 0;
  for (const sl of ps.shop?.slots || []) {
    if (!sl || sl.sold || sl.kind === 'item') continue;
    if ((gd.chess(sl.id)?.bonds || []).includes(goal.coreBond)) shopMembers++;
  }
  const bandMatch = (goal.preferredBands || []).includes(ps.bandId) ? 1 : 0;
  return 2 * ownedMembers + 3 * ownedEngines + shopMembers + 2 * bandMatch;
}

function ownedMembersOf(m, ps, bond) {
  const gd = ps.gd || m.gd;
  const seen = new Set();
  for (const q of ps.allChess()) {
    const b = gd.baseIdOf(q.id);
    if (!seen.has(b) && (gd.chess(q.id)?.bonds || []).includes(bond)) seen.add(b);
  }
  return seen.size;
}

function activeGoalsList() {
  const loaded = getModel(COMP_GOALS_MODEL_KEY);
  return loaded?.goals?.length ? loaded.goals : DEFAULT_GOALS;
}

export const COMP_ROUTER = defineTactic({
  id: 'comp-router',
  describe: 'classical deterministic goal-conditioned comp router (adaptive 3-state FSM or pinned fishing)',
  params: {
    mode: { type: 'choice', choices: ['adaptive', 'pin'], default: 'adaptive' },
    goalId: { type: 'string', default: 'kjerag_anchor', maxLen: 64 },
    reserve: { type: 'int', min: 0, max: 20, default: 0 },
  },
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      if (!ps.isBot || ps.autoplay) return ctx.next();
      const goals = activeGoalsList();
      const st = ctx.state();
      if (!st.phase) { st.phase = 'UNCOMMITTED'; st.goalId = null; }

      let targetGoal = null;
      if (p.mode === 'pin') {
        st.phase = 'COMMITTED';
        st.goalId = p.goalId;
        targetGoal = goals.find((g) => g.id === p.goalId) || goals[0];
      } else {
        const ranked = goals
          .map((g) => ({ g, sc: scoreGoal(m, ps, g) }))
          .filter((x) => x.sc > -1e8)
          .sort((a, b) => b.sc - a.sc);
        if (st.phase === 'UNCOMMITTED' && ranked.length) {
          const top = ranked[0];
          const minR = top.g.commitThreshold?.minRound ?? 2;
          const maxR = top.g.commitThreshold?.maxRound ?? 6;
          const minSc = top.g.commitThreshold?.minScore ?? 6;
          if (m.round >= minR && (top.sc >= minSc || m.round >= maxR)) {
            st.phase = 'COMMITTED';
            st.goalId = top.g.id;
          }
        } else if (st.phase === 'COMMITTED') {
          const cur = goals.find((g) => g.id === st.goalId);
          const pivotMax = cur?.pivotThreshold?.maxRound ?? 8;
          const minMem = cur?.pivotThreshold?.abandonIfMembersBelow ?? 2;
          if (cur && m.round <= pivotMax && ownedMembersOf(m, ps, cur.coreBond) < minMem) {
            const alt = ranked.find((x) => x.g.id !== cur.id && x.sc >= (x.g.commitThreshold?.minScore ?? 6));
            st.phase = 'PIVOTED';
            st.goalId = alt ? alt.g.id : null;
          }
        }
        if (st.goalId) targetGoal = goals.find((g) => g.id === st.goalId) || null;
      }

      if (targetGoal) {
        const own = ps._botSelf?.round === m.round ? ps._botSelf : { round: m.round, plan: {} };
        const add = [Object.freeze({ id: targetGoal.coreBond, priority: 4 })];
        for (const sb of targetGoal.supportBonds || []) add.push(Object.freeze({ id: sb, priority: 2 }));
        ps._botSelf = { round: m.round, plan: Object.freeze({ ...(own.plan || {}), bonds: Object.freeze(add) }) };
      }
      return ctx.next();
    },

    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      const st = ctx.state();
      if (!opts?.fillOnly && ps.isBot && !ps.autoplay && st.goalId) {
        const goal = activeGoalsList().find((g) => g.id === st.goalId);
        if (goal?.engineOps?.length) {
          const gd = ps.gd || m.gd;
          for (let guard = 0; guard < 3; guard++) {
            const i = ps.shop.slots.findIndex((sl) => sl && !sl.sold && sl.kind !== 'item'
              && goal.engineOps.includes(gd.baseIdOf(sl.id)) && ps.funds - ps.priceOf(sl) >= p.reserve);
            if (i < 0 || freeSlot(ps.hand) < 0 || !ok(() => ps.buy(i))) break;
            yield;
          }
        }
      }
      return yield* ctx.next();
    },
  },
});

export const COMP_ROUTER_TACTICS = Object.freeze([COMP_ROUTER]);
