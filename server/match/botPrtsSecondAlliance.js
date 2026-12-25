// server/match/botPrtsSecondAlliance.js — PRTS second ("add-on") alliances chosen by value (playbook UV19, with UV1,
// UV20 to UV27).
//
// The owner's rule (UV19, 2026-12-20): a second alliance is judged by one question, does its benefit matter for the core
// alliance's centerpiece and playstyle. Nobody refuses more benefit, so more than one second alliance is fine when each
// one's benefit lands; only a benefit the core cannot use is a mistake. For a stack alliance both halves count: a way to
// gain its stacks and a carrier who benefits (UV1). The match records' pairings are a check on this reading, kept as a
// test fixture (test/match/bot-prts-second-alliance.test.js), never as a list here.
//
// No alliance or operator is named in this file: every fact is read from the alliance table (botPrtsAllianceTable.js:
// who an effect reaches, its kind, value form, condition, what bounds an effect on deploy, how the alliance redeploys),
// data/bonds.json (bb numbers, thresholds, members, layerMilestones), data/chess.json (position, skill SP cost), the
// measured profile table (data/prts-unit-profiles.json through botPrtsUnitProfile.js prtsUnitRow: deals, damage split,
// casts, skill damage, statuses supplied, damage per second over DEF and RES), the trait reader (botPrtsTraits.js) and
// the redeploy probe (botPrtsRedeploy.js).
//
// Stacks are an investment (UV29): every stack effect is read at the stacks projected battle by battle to the boss
// round (botPrtsStackProjection.js prtsStackProjection), each battle left weighing the same; a milestone counts for the
// battles past it.
//
// The reading, in three steps:
//   1. Centerpiece (prtsCenterpiece): the core alliance's members she can field (owned, or with copies left in the
//      pool), as many by measured deals as its highest threshold that fits her board; their damage kind and what the
//      core alliance itself already gives them at its projected stacks (ATK +%, attack speed points, damage multipliers,
//      read at face value: a stacking buff at its data maximum, the ATK per deploy at the opening deploys), and the
//      battle events the core grows on.
//   2. Worth of each live candidate (secondAllianceWorth): per tier it can reach with the members she can field (the
//      core members it shares, "bridges", plus the fewest outsiders: members that are not core members; one more
//      outsider when that one is the stack source a stack milestone needs), its benefit to the centerpiece at its
//      projected stacks, by kind:
//        atk / aspd / dmgMul / artsTaken        first order, ATK and attack speed with diminishing returns over what the
//                                               core already gives of the same kind (UV19);
//        sp                                     SP refunded on skill end as skill uptime (UV28): the rolls that reach a
//                                               unit (members, everyone at a milestone) on its measured skill cycle,
//                                               extra time in skill × its damage in skill less out of it, a cast skill's
//                                               extra casts × its damage per cast (botPrtsSkillUptime.js); on a table
//                                               without the cycle cell, the extra casts on its skill share as before;
//        penetrate                              DEF / RES ignore as the damage ratio of each carrier's measured damage
//                                               curve at the lowered DEF / RES of the coming wave and the match's boss
//                                               leader (UV26);
//        deploy                                 the redeploys it causes (measured, UV23) × what fires on deploy, at the
//                                               projected stacks: the core's ATK per deploy up to its cap, a timed buff
//                                               of the core for the part of the battle it would not cover, operator
//                                               traits that gain stacks a deploy up to their cap, the alliance's own
//                                               buff from a jump's landing;
//        knockout (UV31)                        an exit redeploy read from the probe's knock-outs (botPrtsKnockouts.js):
//                                               its redeploys at each battle's projected chance, its SP on a knock-out as
//                                               skill uptime (kind 'sp', knockoutSpGain), the knock-out traits' stacks to
//                                               the candidate (into its projection) and to the core (exitKnockouts);
//        stacks                                 stacks it makes for the core (members' traits, an effect that adds stacks
//                                               to active alliances, an obtain-trait repeat on the core's obtain traits);
//        funds                                  economy payouts, a price discount at a stack milestone (a step gated by
//                                               stacks, reached with the members she has: UV27), funds from an
//                                               obtain-trait repeat; counted only on the stacks her sources make (the
//                                               stack reader), and weighted by the seat's role (UV24, econPoints).
//      Less the board slots its outsiders take: each costs what its deals fall short of the centerpiece's weakest
//      unit; a benefit bought only with outsiders (no bridge) pays every outsider's full slot (UV22).
//   3. Picks (prtsSecondAlliances): opportunity cost first (UV22): a candidate's benefit of one kind bought with outsider
//      slots that another live candidate's outsiders would buy more of, per slot, is worth nothing. Then every candidate
//      worth more than 0, best first, while its outsiders fit the board slots the core leaves free (data deployCap); an
//      anchor seat ranks an economy-only candidate after every combat candidate its carriers use (UV24); last round's
//      picks keep their place against a challenger within the pivot margin (UV25, pivotMargin).
//
// LAY1: the devour chain of a core that devours is read on the line her layout copy builds (centerpieceDevour: the
// carriers' deals × what the chain gives or costs each). Not valued (the table writes them down; listed in the
// docs): the other `valued: false` effects, timed
// effects on an event of the battle other than SP on skill end and a core buff a member deploy restarts, HP, DEF and
// damage taken (survival is the needs reading's job; UV30: the with/without battle no longer counts, the layout keeps
// redeployers off the lanes they would open instead), summons, control, true damage,
// the refresh economy, a trait granted to another operator that fires on its deploy, healing a refund adds
// (botPrtsSkillUptime.js reads it; survival is the needs reading's). A first-order reading: it ignores how skills scale.

import { allianceRow, isEconomyAlliance } from './botPrtsAllianceTable.js';
import { pieceBonds } from './bondsMeta.js';
import { devourAlliance, devourFactors, devourLineReading, devourSetup, devourUnits } from './botPrtsDevour.js';
import { NEED_JOB_WORTH } from './botPrtsEconomy.js';
import {
  defeatGains,
  exitChance,
  expectedKnockouts,
  noteKnockoutLives,
  respawnSeconds,
} from './botPrtsKnockouts.js';
import { gdOf, isBondBlocked, ownedBandSummary, prtsState } from './botPrtsMacro.js';
import { prtsRedeployProbe } from './botPrtsRedeploy.js';
import { prtsDesignatedPolicy, prtsPolicyForRole } from './botPrtsPolicy.js';
import { designatedPrtsRole } from './botPrtsRoles.js';
import { refundRolls, skillCycleFacts, skillUptimeGain } from './botPrtsSkillUptime.js';
import { litContext, projectionReach, prtsStackProjection } from './botPrtsStackProjection.js';
import {
  deployStackTraits,
  eventFunds,
  obtainRepeat,
  ownedSupplyMap,
  POINTS_PER_FUND,
  prtsLevelRounds,
  recurringSupply,
  retriggerTable,
  seatEngine,
  shopRollChance,
  stackFunds,
  SUPPLY_POINTS_CAP,
  SUPPLY_SHARED_W,
  SUPPLY_SOLE_W,
  traitsOf,
} from './botPrtsTraits.js';
import { DEF_GRID, RES_GRID, prtsUnitRow } from './botPrtsUnitProfile.js';
import { prtsWaveRoutes } from './botPrtsWave.js';

/** Attack speed base of the sim (server/sim/units.js:6-7: attack rate × (100 + Σ) / 100). */
const ASPD_BASE = 100;
/** Tiles next to a unit (server/sim/content/support N4 / N8): how many units one adjacency member can reach. */
const NEAR_TILES = 4;
const NEAR_TILES_WIDE = 8;
/** Stack cap of an alliance (docs/design/match.md §6.3 BOND_LAYER_CAP). */
const LAYER_CAP = 999;
/** Bot tuning: the most entries one trace line lists, and its length. */
const TRACE_ROWS = 8;
const TRACE_MAX = 400;
/** Bot tuning: modest non-DPS support/control skill uptime credit. */
const SUPPORT_UPTIME_WEIGHT = 0.35;
/**
 * Benefit kinds that are economy, not combat (UV24). UV32 (a): one kind, 'economy', holds everything an economy-reach
 * effect of the alliance table yields (funds, a stack-gated discount, the core stacks of an obtain repeat).
 */
const ECON_KINDS = Object.freeze(['economy']);

function isEconKind(k) {
  return k === 'economy' || k.startsWith('economy_') || ECON_KINDS.includes(k);
}

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const round2 = (x) => Math.round(x * 100) / 100;

// ---- unit facts ----------------------------------------------------------------------------------------------------

/**
 * What the reading needs of one operator form for the coming round: its profile row's deals (jobs.deals), arts share
 * of its damage (split), skill share (skill damage per cast × casts over its damage in the row's window), casts, the
 * statuses it supplies, its damage per second over DEF and RES (vsDef / vsRes / flatPerSec), and from its record the
 * skill's SP cost, position and alliances.
 */
function unitFacts(m, gd, id, owned, ownedEntry = null) {
  const rec = gd.chess(id);
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  const row = prtsUnitRow(gd, id, { round });
  const split = row?.split || {};
  const all = ['phys', 'arts', 'true', 'elemental'].reduce((s, k) => s + num(split[k]), 0);
  const dps = num(row?.dps);
  const window = num(row?.window);
  const skill = dps > 0 && window > 0
    ? Math.min(1, (num(row?.skillDmgPerCast) * num(row?.casts)) / (dps * window))
    : 0;
  return {
    id,
    base: gd.baseIdOf(id),
    rec,
    owned,
    deals: num(row?.jobs?.deals),
    heals: num(row?.jobs?.heals),
    support: num(row?.jobs?.support),
    control: num(row?.jobs?.control),
    arts: all > 0 ? num(split.arts) / all : 0,
    skill,
    casts: num(row?.casts),
    spCost: num(rec?.skill?.spCost),
    ranged: rec?.position === 'RANGED',
    melee: rec?.position === 'MELEE',
    elite: !!rec?.isGolden,
    supplies: row?.suppliesStatus || {},
    vsDef: Array.isArray(row?.vsDef) ? row.vsDef : null,
    vsRes: Array.isArray(row?.vsRes) ? row.vsRes : null,
    flat: num(row?.flatPerSec),
    bonds: ownedEntry ? ownedEntry.bonds : (rec?.bonds || []),
    items: ownedEntry ? ownedEntry.items : [],
    // the skill's measured cycle and its output in and out of skill (UV28, botPrtsSkillUptime.js); null on a table
    // without the version 11 cell
    cycle: skillCycleFacts(row, rec),
  };
}

/** Bases with copies left in this match's pool, or null when the match has no pool (every base counts as there). */
function poolBases(m, gd) {
  if (!m?.pool?.entries) return null;
  const out = new Set();
  for (const [id, e] of m.pool.entries) {
    if (e?.left > 0) out.add(gd.baseIdOf(id));
  }
  return out;
}

/**
 * Her owned operators by base: preferred piece id (elite before normal), piece reference, items,
 * and effective `pieceBonds` unioned across duplicate copies of the same baseId.
 */
function ownedByBase(m, gd, ps) {
  const out = new Map();
  for (const p of ps.allChess?.() || []) {
    const base = gd.baseIdOf(p.id);
    const pb = pieceBonds(gd, p, m?.rules);
    const cur = out.get(base);
    if (!cur) {
      out.set(base, {
        id: p.id,
        piece: p,
        bonds: pb.slice(),
        items: Array.isArray(p.items) ? p.items : [],
      });
    } else {
      for (const b of pb) {
        if (!cur.bonds.includes(b)) cur.bonds.push(b);
      }
      if (!gd.isGolden?.(cur.id) && gd.isGolden?.(p.id)) {
        cur.id = p.id;
        cur.piece = p;
        cur.items = Array.isArray(p.items) ? p.items : [];
      }
    }
  }
  return out;
}

/**
 * The members of `bondId` she can field: an owned base as the form she holds (native or morphed/granted immigrant),
 * else a normal form with copies in the pool; no custom (自选) slot for unowned pool lookups.
 * Sorted owned first, then by deals, then by id (deterministic).
 */
function fieldableMembers(m, gd, env, bondId) {
  const out = [];
  const seen = new Set();
  for (const id of gd.bond(bondId)?.members || []) {
    const rec = gd.chess(id);
    if (!rec || rec.diyFor) continue;
    const base = gd.baseIdOf(id);
    if (seen.has(base)) continue;
    seen.add(base);
    const ownedEntry = env.owned.get(base);
    if (ownedEntry) out.push(unitFacts(m, gd, ownedEntry.id, true, ownedEntry));
    else if (!rec.isGolden && (!env.pool || env.pool.has(base))) out.push(unitFacts(m, gd, id, false));
  }
  for (const [base, entry] of env.owned) {
    if (seen.has(base) || !entry.bonds.includes(bondId)) continue;
    const rec = gd.chess(entry.id);
    if (!rec) continue;
    seen.add(base);
    out.push({ ...unitFacts(m, gd, entry.id, true, entry), immigrant: true });
  }
  return out.sort((a, b) => (b.owned - a.owned) || (b.deals - a.deals) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The tier `count` members reach on `bond` (data/bonds.json thresholds). */
function tierAt(bond, count) {
  let tier = 0;
  (bond?.thresholds || []).forEach((t, i) => {
    if (count >= t) tier = i + 1;
  });
  return tier;
}

/** bb[base] + bb[perStack] · L of a table effect, or null when it has no base field. */
function valueAt(bb, e, layers) {
  if (!e.base) return null;
  return num(bb[e.base]) + (e.perStack ? num(bb[e.perStack]) * Math.max(0, layers) : 0);
}

/**
 * The stacks a table condition of type 'milestone' needs: bb[param], or the layer of the data's layerMilestones
 * entry for `milestoneEffect` (bonds.json; Investor's ×3 at 100). Infinity when neither is there.
 */
function milestoneLayers(bond, c) {
  if (c.param) return num(bond?.bb?.[c.param], Infinity);
  if (c.milestoneEffect) {
    const ms = (bond?.layerMilestones || []).find((x) => x?.effect === c.milestoneEffect);
    return ms ? num(Number(ms.layer), Infinity) : Infinity;
  }
  return Infinity;
}

// ---- damage over DEF / RES (UV26) ----------------------------------------------------------------------------------

/** Linear reading of a profile grid (DEF_GRID / RES_GRID steps) at `x` (botPrtsUnitProfile.js gridAt, the same rule). */
function gridAt(grid, vals, x) {
  if (!Array.isArray(vals) || vals.length < 2) return 0;
  const step = grid[1] - grid[0];
  const v = Math.max(0, Math.min(grid[grid.length - 1], num(x)));
  const i = Math.min(grid.length - 2, Math.floor(v / step));
  const f = (v - grid[i]) / step;
  return num(vals[i]) * (1 - f) + num(vals[i + 1]) * f;
}

/** A unit's damage per second against DEF `def` and RES `res` (physical grid + arts grid + true / elemental). */
function damageAt(u, def, res) {
  return gridAt(DEF_GRID, u.vsDef, def) + gridAt(RES_GRID, u.vsRes, res) + u.flat;
}

/**
 * The armour the reading weighs DEF / RES ignore against: the coming wave's enemies (data stats, the wave's overrides
 * applied, weighted by count × HP, as botPrtsUnitProfile.js prtsDamageVsWave weighs them) and the match's boss leader
 * (data/bosses.json enemyKey). [{ def, res, w }] per part, empty without one.
 */
function armourTargets(m, gd) {
  const ov = m?.wave?.overrides || {};
  const wave = [];
  for (const l of prtsWaveRoutes(m)) {
    for (const g of l.groups) {
      const st = { ...(gd.enemy?.(g.key)?.stats || {}), ...(ov[g.key]?.stats || {}) };
      wave.push({ def: num(st.def), res: num(st.res), w: g.count * Math.max(1, num(st.maxHp)) });
    }
  }
  const boss = [];
  const key = m?.bossId ? gd.boss?.(m.bossId)?.enemyKey : null;
  const bst = key ? gd.enemy?.(key)?.stats : null;
  if (bst) boss.push({ def: num(bst.def), res: num(bst.res), w: 1 });
  return { wave, boss };
}

/**
 * The relative damage gain of ignoring the share `pd` of DEF and `pr` of RES (server/sim/attack/calculation.js:15-20:
 * effective DEF = DEF × (1 − defIgnorePct)) for unit `u`: its measured damage at the lowered armour over its damage at
 * the full armour, weighted over each part of `targets`; the wave and the leader weigh half each when both are there.
 */
function penetrateGain(u, pd, pr, targets) {
  if (!u.vsDef && !u.vsRes) return 0;
  const part = (list) => {
    let w = 0;
    let gain = 0;
    for (const t of list) {
      const full = damageAt(u, t.def, t.res);
      if (!(full > 0)) continue;
      gain += t.w * (damageAt(u, t.def * (1 - pd), t.res * (1 - pr)) / full - 1);
      w += t.w;
    }
    return w > 0 ? gain / w : null;
  };
  const parts = [part(targets.wave), part(targets.boss)].filter((x) => x != null);
  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : 0;
}

// ---- stacks she can make -------------------------------------------------------------------------------------------

/**
 * UV29: the stacks of `bondId` battle by battle until the boss round with `lineup` fielded and `perBattle` measured
 * stacks a battle on top (botPrtsStackProjection.js prtsStackProjection; memoised on the reading), as { now, perPrep,
 * layers (the battles' mean: what a stack effect is read at when it is read once), battles, boss, proj }.
 */
function projectedStacks(m, ps, env, bondId, lineup = [], perBattle = 0) {
  const key = `${bondId}|${lineup.map((u) => u.id).sort().join(',')}|${round2(perBattle)}`;
  if (env.projections.has(key)) return env.projections.get(key);
  const proj = prtsStackProjection(m, ps, env.ctx, bondId, {
    lineup: lineup.map((u) => ({ id: u.id, owned: u.owned })),
    perBattle,
    memo: env.supplyMemo,
  });
  const out = {
    now: proj.now,
    perPrep: proj.perPrep,
    layers: proj.mean,
    battles: proj.battles,
    boss: proj.boss,
    proj,
  };
  env.projections.set(key, out);
  return out;
}

// ---- the centerpiece -----------------------------------------------------------------------------------------------

/**
 * The core alliance's effect that grows with each deploy up to a cap per battle (table `deployCap: 'battle'`), with
 * its numbers at `layers`: { e, bb, perDeploy, cap }, or null when the core has none at `tier`.
 */
function corePerDeploy(gd, focus, tier, layers) {
  const r = focus ? allianceRow(focus) : null;
  const e = r?.effects.find((x) => x.valued && x.tier <= tier && x.condition?.type === 'perDeploy'
    && x.deployCap === 'battle');
  if (!e) return null;
  const bb = gd.bond(focus)?.bb || {};
  return {
    e,
    perDeploy: num(bb[e.base]),
    cap: num(bb[e.params.cap]) + num(bb[e.params.capPerStack]) * Math.max(0, layers),
  };
}

/** What the core alliance gives its members itself, read at face value from its table row. */
function coreSupply(gd, focus, tier, layers, deployCap, units) {
  const out = { atkPct: 0, aspd: 0, dmgMul: 1, events: [] };
  const r = allianceRow(focus);
  const bb = gd.bond(focus)?.bb || {};
  if (!r) return out;
  // an effect another one takes the place of when that one's condition holds (Kjerag's cold multiplier) is skipped
  const replaced = new Set(r.effects.filter((e) => e.replaces != null && e.tier <= tier && e.valued
    && coreCondition(e.condition, units)).map((e) => e.replaces));
  r.effects.forEach((e, i) => {
    if (replaced.has(i)) return;
    if (!e.valued || e.tier > tier || !['members', 'allOps', 'rangedOps', 'groundOps'].includes(e.reach)) return;
    const c = e.condition || {};
    if (c.type === 'onEvent' && !out.events.includes(c.event)) out.events.push(c.event);
    if (c.type === 'perDeploy' && !out.events.includes('deploy')) out.events.push('deploy');
    if (!coreCondition(c, units)) return;
    let v = valueAt(bb, e, layers);
    if (v == null) return;
    // a buff that stacks per event up to a data maximum (bb max_buff_stack_cnt) is read at that maximum: what the core
    // gives at its best is what makes more of the same kind worth little
    if (e.params?.maxStacks) v *= num(bb[e.params.maxStacks], 1);
    // core.js:705-710: each deploy adds bb.base up to cap + per · L a battle; the opening deploys (one per board slot)
    // count, a redeploy adds one more (the second alliance's `deploy` benefit, redeployBenefit)
    if (c.type === 'perDeploy') {
      const pd = corePerDeploy(gd, focus, tier, layers);
      v = pd ? Math.min(pd.cap, deployCap * pd.perDeploy) : 0;
    }
    if (e.kind === 'atk' && e.form === 'pct') out.atkPct += v;
    else if (e.kind === 'aspd' && e.form === 'points') out.aspd += v;
    else if (e.kind === 'dmgMul' && e.form === 'mul') out.dmgMul *= Math.max(1, v);
  });
  return out;
}

/**
 * Does a core effect's condition hold for what the core gives (read at face value: its own events, a deploy count and
 * an item on the member it plays for count as met; a status when one of its units supplies it; anything positional,
 * a milestone or a one-member rule does not)?
 */
function coreCondition(c, units) {
  switch (c?.type ?? 'none') {
    case 'none':
    case 'onEvent':
    case 'perDeploy':
    case 'carriesItem':
      return true;
    case 'targetStatus':
      return units.some((u) => (c.statuses || []).some((s) => num(u.supplies[s]) > 0));
    default:
      return false;
  }
}

/**
 * The shared reading state of one seat and round. `role`: the seat's designated role (botPrtsRoles.js
 * designatedPrtsRole); `horizon`: the preps over which a fund an economy alliance pays counts as board strength
 * (econPoints).
 */
function readingEnv(m, ps, ctx) {
  const gd = ctx?.gd || gdOf(m, ps);
  const preps = Math.max(0, num(gd.bossRound) - num(m?.round, 1));
  const role = designatedPrtsRole(m, ps);
  const lastRes = m.lastResults instanceof Map ? m.lastResults.get(ps.playerId) : null;
  const leakedLast = Array.isArray(lastRes?.leaked) ? lastRes.leaked.length : 0;
  // UV32 (c): an anchor that leaked last round or sits at critical LP prioritizes combat power over economy assembly
  const leaking = leakedLast > 0 || (ps.lp ?? 99) <= 14;
  const owned = ownedByBase(m, gd, ps);
  const hasOwnedMani = [...owned.values()].some((entry) =>
    entry.bonds.some((b) => gd.bond(b)?.activeType === 'MANI' && !isBondBlocked(m, gd, b))
  );
  const env = {
    gd,
    ctx: ctx?.gd ? ctx : { gd, owned: ctx?.owned || ownedBandSummary(m, ps) },
    owned,
    bondCountBonus: ps.bondCountBonus || {},
    hasOwnedMani,
    pool: poolBases(m, gd),
    preps,
    role,
    leakedLast,
    leaking,
    // UV24: the buy score counts a fund a round as POINTS_PER_FUND points (botPrtsEconomy.js prtsBuyScore,
    // estGoldPerRound × 3.5): an anchor turns a fund it gets into board strength for the round it spends it, so an
    // economy payout is worth its funds a prep; a hyper reinvests what it earns until the boss round (the engine's
    // cap is all the income the seat still earns before the boss round, botPrtsTraits.js enginePointsCap), so its
    // payout counts over the preps left
    horizon: prtsPolicyForRole(role).secondAllianceHorizon(preps),
    deckZeroSlots: prtsPolicyForRole(role).deckCountingBondUsesZeroBoardSlots(m, ps),
    deployCap: num(gd.deployCap, 8) + num(ps.deployCapBonus),
    armour: null,
    // UV23: the redeploy probe's reading per candidate, once a reading (measureRedeploys), and the lineup it fields
    redeploys: new Map(),
    redeployLineups: new Map(),
    // UV29: stack projections of this reading (projectedStacks)
    projections: new Map(),
    supplyMemo: new Map(),
  };
  if (!env.ctx.owned) env.ctx.owned = ownedBandSummary(m, ps);
  return env;
}

/**
 * LAY1: the battle-start devour of core `focus` (when it is the table's devour alliance, botPrtsDevour.js) on the line
 * her layout copy builds from the carriers (devourLineReading): { line, factors: Map chess id → factor, down: ids },
 * or null when the core has no devour or is under its first tier. A carrier whose knock-out gives stacks to the core or
 * an alliance active on her board goes to the front of the line.
 */
function centerpieceDevour(m, ps, gd, focus, tier, carriers) {
  const d = devourAlliance();
  if (!d || d.id !== focus || tier < 1) return null;
  const setup = devourSetup(gd, ps, { [focus]: { active: true, tier, count: carriers.length } });
  if (!setup) return null;
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  const pieces = carriers.map((u, i) => ({ uid: i + 1, kind: 'chess', id: u.id, items: [] }));
  const units = devourUnits(gd, ps, pieces, setup, round);
  const pays = (uid) => defeatGains(gd, gd.chess(carriers[uid - 1]?.id), (b) => b === focus || !!ps.bonds?.[b]?.active).size > 0;
  const dv = devourLineReading(setup, units, { pays });
  const seconds = num(m?.wave?.timeLimit, 0);
  const f = devourFactors(units, dv, Number.isFinite(seconds) ? seconds : 0);
  return {
    line: dv.line.map((uid) => carriers[uid - 1].id),
    factors: new Map(carriers.map((u, i) => [u.id, f.get(i + 1) ?? 1])),
    down: [...dv.down].map((uid) => carriers[uid - 1].id),
  };
}

/**
 * The centerpiece of her core alliance `focus` (step 1 of the header): `carriers` (the members she can field, the
 * top-threshold count by deals), `layers` (the core's projected stacks), `supply` (ATK %, attack speed points and
 * multiplier the core gives them, and the battle events it grows on), and a summary (deals, arts and skill shares
 * weighted by deals, ranged share). With no focus, her owned operators by deals, up to the board size, and no supply.
 */
export function prtsCenterpiece(m, ps, focus, { ctx = null, env = null } = {}) {
  const e = env || readingEnv(m, ps, ctx);
  const gd = e.gd;
  let carriers;
  let all = [];
  let tier = 0;
  let layers = 0;
  let projection = null;
  let devour = null;
  let countBonus = 0;
  let harmonyBonus = 0;
  if (focus && gd.bond(focus) && !isBondBlocked(m, gd, focus)) {
    all = fieldableMembers(m, gd, e, focus);
    const focusBond = gd.bond(focus);
    countBonus = num(e.bondCountBonus?.[focus]);
    const maxExtra = countBonus + (focusBond.isCore && e.hasOwnedMani ? 1 : 0);
    // the highest threshold of the core that fits her board (accounting for count bonuses and harmony)
    const fits = (focusBond.thresholds || []).filter((t) => t <= e.deployCap + maxExtra);
    const top = fits.length ? fits[fits.length - 1] : e.deployCap;
    const carryCap = Math.min(e.deployCap, top);
    carriers = all.slice().sort((a, b) => (b.deals - a.deals) || (b.owned - a.owned) || (a.id < b.id ? -1 : 1))
      .slice(0, carryCap);
    const maniInCarriers = carriers.some((u) =>
      u.bonds.some((b) => gd.bond(b)?.activeType === 'MANI' && !isBondBlocked(m, gd, b))
    );
    harmonyBonus = (focusBond.isCore && e.hasOwnedMani && carriers.length >= 1
      && (maniInCarriers || carriers.length < e.deployCap)) ? 1 : 0;
    tier = tierAt(focusBond, carriers.length + countBonus + harmonyBonus);
    projection = projectedStacks(m, ps, e, focus, carriers);
    layers = projection.layers;
    devour = centerpieceDevour(m, ps, gd, focus, tier, carriers);
    if (devour) carriers = carriers.map((u) => ({ ...u, deals: u.deals * (devour.factors.get(u.id) ?? 1) }));
  } else {
    carriers = [...e.owned.values()].map((entry) => unitFacts(m, gd, entry.id, true, entry))
      .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1)).slice(0, e.deployCap);
  }
  const supply = focus ? coreSupply(gd, focus, tier, layers, e.deployCap, carriers)
    : { atkPct: 0, aspd: 0, dmgMul: 1, events: [] };
  const deals = carriers.reduce((s, u) => s + u.deals, 0);
  const share = (f) => (deals > 0 ? carriers.reduce((s, u) => s + u.deals * f(u), 0) / deals : 0);
  return {
    focus: focus || null,
    carriers,
    // every core member she can field, and their alliances: a core member that is not a carrier may take a carrier's
    // place for a second alliance it belongs to (secondAllianceWorth), and a candidate none of them belongs to is
    // bought only with outsiders (UV22)
    fieldable: all,
    coreBonds: new Set(all.flatMap((u) => u.bonds)),
    tier,
    countBonus,
    harmonyBonus,
    layers,
    // UV29: the core's stacks battle by battle until the boss round (null with no focus)
    projection,
    // LAY1: the battle-start devour on the line her layout copy builds (null unless the core is the devour alliance):
    // { line (chess ids, back first), factors (id → the factor its deals carry above), down (ids left down) }
    devour,
    supply,
    deals,
    arts: share((u) => u.arts),
    skill: share((u) => u.skill),
    ranged: share((u) => (u.ranged ? 1 : 0)),
    // the deals of the weakest unit she would field: what a slot an outsider takes would hold otherwise
    slotWorth: carriers.length ? Math.min(...carriers.map((u) => u.deals)) : 0,
  };
}

// ---- one candidate's worth -----------------------------------------------------------------------------------------

/**
 * How much of the battle effect `e` with condition `c` holds on a board read at buy time (0..1); any condition not
 * listed gives nothing here. `u` is the receiver (a jump's landing buff holds per member, `x.relocated`).
 */
function effectCover(c, x, u = null) {
  switch (c.type) {
    case 'none':
    case 'perDeploy':
      return 1;
    case 'milestone':
      return x.layers >= milestoneLayers(x.bond, c) ? 1 : 0;
    case 'targetStatus':
      return x.units.some((w) => (c.statuses || []).some((s) => num(w.supplies[s]) > 0)) ? 1 : 0;
    case 'carriesItem':
      return x.itemShare;
    case 'memberArtsHit':
      return x.members.some((w) => w.arts > 0) ? 1 : 0;
    // SP on skill end: its rate is read from the receiver's skill share and SP cost below
    case 'onEvent':
      return x.spEvents.includes(c.event) ? 1 : 0;
    // the share of the measured battle after the member's first jump (the buff holds until it leaves the field)
    case 'relocated':
      return u ? num(x.relocated.get(u.id)) : 0;
    default:
      return 0;
  }
}

/** Does effect `e` reach unit `u` (share 0..1)? Adjacency: the members' neighbour tiles over the non-members. */
function effectReach(e, u, x) {
  const member = u.bonds.includes(x.bondId);
  switch (e.reach) {
    case 'members': return member ? 1 : 0;
    case 'allOps': return 1;
    case 'rangedOps': return u.ranged ? 1 : 0;
    case 'groundOps': return u.melee ? 1 : 0;
    case 'eliteOps': return u.elite ? 1 : 0;
    case 'nonMembers': return member ? 0 : 1;
    case 'enemyTarget': return 1;
    case 'adjacent': {
      if (member) return 1;
      const wide = e.params?.wide ? x.layers >= num(x.bb[e.params.wide], Infinity) : false;
      const others = Math.max(1, x.units.length - x.members.length);
      return Math.min(1, ((wide ? NEAR_TILES_WIDE : NEAR_TILES) * x.members.length) / others);
    }
    default: return 0;
  }
}

/**
 * The relative damage gain effect `e` gives unit `u` (first order): ATK +% over the ATK the core already gives it,
 * attack speed points over 100 + the core's, a multiplier as it is, the arts-taken debuff on its arts share, SP on
 * skill end (chance × SP) as the extra casts it buys on its skill share (SP cost / (SP cost − chance × SP) − 1), DEF and
 * RES ignore as its measured damage ratio (penetrateGain).
 */
function kindGain(e, v, u, x) {
  const core = u.bonds.includes(x.focus) ? x.supply : null;
  if (e.kind === 'atk' && e.form === 'pct') return v / (1 + (core ? core.atkPct : 0));
  if (e.kind === 'aspd' && e.form === 'points') {
    const aspdGain = v / (ASPD_BASE + (core ? core.aspd : 0));
    if (u.cycle?.spType === 'attack' && u.cycle.spRate > 0) {
      const up = skillUptimeGain(u.cycle, [], { rate: u.cycle.spRate * aspdGain });
      return aspdGain + (up?.damage || 0);
    }
    return aspdGain;
  }
  if (e.kind === 'dmgMul' && e.form === 'mul') return Math.max(0, v - 1);
  if (e.kind === 'artsTaken' && e.form === 'mul') return u.arts * Math.max(0, v - 1);
  if (e.kind === 'sp' && e.form === 'prob') return u.skill * spExtra(Math.min(1, v), num(x.bb[e.params?.sp]), u.spCost);
  if (e.kind === 'penetrate' && e.form === 'pct') {
    return Math.max(0, penetrateGain(u, Math.min(1, v), Math.min(1, num(x.bb[e.params?.res])), x.armour));
  }
  return 0;
}

/** A table effect that refunds SP on skill end by chance (kind 'sp', form 'prob'): read per unit by refundGain. */
const isRefund = (e) => e.kind === 'sp' && e.form === 'prob';

/**
 * UV28: what every SP refund effect of alliance row `row` at `tier` gives unit `u` together: { damage (relative gain),
 * casts (extra casts over its casts without), read ('uptime' | 'casts' | null: no roll reaches it) }. With the unit's
 * measured skill cycle (unitFacts `cycle`; botPrtsSkillUptime.js skillUptimeGain): the rolls that reach it (reach ×
 * condition at the projected stacks, each effect one roll as the sim rolls it: addon/battle.js:548-561) as extra time in
 * skill × its output gap in and out of skill. Without one (a table older than version 11): the reading before UV28, each
 * effect as the extra casts it buys on the unit's skill share (kindGain, spExtra).
 */
function refundGain(row, tier, u, x, replacedFor) {
  const list = [];
  row.effects.forEach((e, i) => {
    if (e.valued && e.tier <= tier && isRefund(e) && !replacedFor(i, u)) list.push(e);
  });
  const shareOf = (e) => effectReach(e, u, x) * effectCover(e.condition || { type: 'none' }, x, u);
  const rolls = refundRolls(list, {
    shareOf,
    valueOf: (e) => valueAt(x.bb, e, x.layers),
    spOf: (e) => num(x.bb[e.params?.sp]),
  });
  if (!rolls.length) return { damage: 0, heal: 0, utility: 0, casts: 0, read: null };
  const model = skillUptimeGain(u.cycle, rolls);
  if (model) return { damage: model.damage, heal: model.heal, utility: model.utility || 0, casts: model.casts, read: 'uptime' };
  let damage = 0;
  for (const e of list) {
    const v = valueAt(x.bb, e, x.layers);
    if (v != null) damage += shareOf(e) * kindGain(e, v, u, x);
  }
  return { damage, heal: 0, utility: 0, casts: damage / Math.max(u.skill, 1e-9), read: 'casts' };
}

/** Extra casts a chance `p` of `sp` SP on each skill end buys a skill of SP cost `cost` (at most double). */
function spExtra(p, sp, cost) {
  if (!(cost > 0) || !(p * sp > 0)) return 0;
  return Math.min(1, cost / Math.max(1, cost - p * sp) - 1);
}

/** Buy-score points of an economy payout of `fundsPerPrep` funds a prep for this seat (UV24, readingEnv horizon). */
function econPoints(env, fundsPerPrep) {
  return Math.max(0, fundsPerPrep) * POINTS_PER_FUND * env.horizon;
}

/** Copies of `u` she still obtains before it is an elite (gd.mergeCount less the copies she holds; 0 for an elite). */
function obtainsLeft(gd, ps, u) {
  if (u.elite) return 0;
  const held = typeof ps.countCopies === 'function' ? num(ps.countCopies(u.base)) : (u.owned ? 1 : 0);
  return Math.max(0, num(gd.mergeCount?.(u.base), 3) - held);
}

/** Is `u` an operator the alliance's redeploys reach (its row's `redeploys.who`)? */
function redeployScope(who, u, bondId) {
  if (who === 'members') return u.bonds.includes(bondId);
  if (who === 'groundOps') return u.melee;
  return who === 'allOps';
}

/** Bot tuning: the measurements of earlier preps a seat keeps per alliance (her memo, prtsState `redeployMemo`). */
const MEMO_KEEP = 3;

/**
 * The seat's kept redeploy counts of `bondId` ({ w: with-probe entries }: read when this prep's probe budget is spent).
 * UV30: the with/without comparison is gone (the owner's ruling, 2026-12-20); an older memo's kept pairs are dropped.
 */
function redeployMemo(ps, bondId) {
  const st = prtsState(ps);
  if (!st.redeployMemo || typeof st.redeployMemo !== 'object') st.redeployMemo = {};
  const e = st.redeployMemo[bondId];
  if (!e || !Array.isArray(e.w)) st.redeployMemo[bondId] = { w: [] };
  else if (e.d) delete e.d;
  return st.redeployMemo[bondId];
}

/** Keeps `entry` (stamped with its round `r`) in `list`: one per round (a second reading of a prep replaces it). */
function remember(list, entry) {
  const i = list.findIndex((x) => x.r === entry.r);
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  while (list.length > MEMO_KEEP) list.shift();
}

/** The mean of field `k` over the kept entries, or null with none. */
function memoMean(list, k) {
  const vals = list.map((x) => x[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/**
 * UV23 / UV22: the redeploys candidate `bondId` causes (its row's `redeploys`), measured by the redeploy probe
 * (botPrtsRedeploy.js) once a reading (cached on `env`). The probe fields the first lineup of the candidate read at a
 * tier that has the redeploys, in this round's real battle laid out by her layout planner (UV30); only redeploys of the
 * operators its `who` reaches count (another alliance's revive is not this one's).
 *
 * The count is an expectation, not one battle's luck (UV23): a redeploy the code rolls a chance for (cause 'exit': the
 * row's base + perStack · L, addon/battle.js:593-611) is read as the operator's measured exits × that chance at the
 * candidate's projected stacks; a jump or a free revive has no roll and is read as measured. Each count is kept in her
 * memo per alliance (MEMO_KEEP preps): an operator the probe did not field, and a prep whose probe budget is spent
 * (PROBE_BATTLES_PER_PREP), read the mean of what was kept.
 *
 *
 * Returns { rate (Map<id, { redeploys, firstAt }>), mean, relocated (the mean share of the battle after a first
 * redeploy, for an operator with no rate), seconds } or null.
 */
function measureRedeploys(m, ps, env, cp, bondId, row, tier, units) {
  const rd = row.redeploys;
  if (!rd || tier < rd.tier) return null;
  if (env.redeploys.has(bondId)) return env.redeploys.get(bondId);
  // the lineup secondAllianceWorth chose for the probe (the carriers and the stack sources first), else this reading's
  const lineup = env.redeployLineups.get(bondId) || units;
  const args = { bondId, ids: lineup.map((u) => u.id) };
  const memo = redeployMemo(ps, bondId);
  // the count is measured only when something on the board fires on deploy (the core's ATK per deploy, a deploy stack
  // trait, a landing buff of the candidate); otherwise only the comparison reads the battle
  const gd = env.gd;
  const exit = rd.cause === 'exit';
  // UV31: an exit redeploy is also read for what knock-outs give: its own SP on a knock-out (from the tier it needs) and
  // the knock-out stack traits of the lineup that feed the candidate or the core
  const koSp = exit && row.effects.some((e) => e.valued && e.tier <= tier && isKnockoutSp(e));
  const koFeeds = exit && [...cp.fieldable, ...lineup].some((u) => {
    const g = defeatGains(gd, u.rec, (b) => b === bondId || b === cp.focus);
    return g.size > 0;
  });
  const usesDeploy = !!corePerDeploy(gd, cp.focus, cp.tier, cp.layers)
    || cp.fieldable.some((u) => deployStackTraits(gd, u.rec).length > 0)
    || lineup.some((u) => deployStackTraits(gd, u.rec).length > 0)
    || row.effects.some((e) => e.valued && e.tier <= tier && e.condition?.type === 'relocated')
    || koSp || koFeeds;
  if (!usesDeploy) {
    // a knock-out effect of a higher tier may still use the battle: a later tier reads again
    if (!(exit && row.effects.some((e) => e.valued && e.tier > tier && isKnockoutSp(e)))) env.redeploys.set(bondId, null);
    return null;
  }
  const probe = prtsRedeployProbe(m, ps, args);
  const round = num(m?.round);
  let out = null;
  if (probe && !probe.skipped) {
    const rate = new Map();
    let ko = null;
    if (exit) {
      ko = exitKnockouts(m, ps, env, cp, bondId, lineup, probe);
      for (const [id, x] of ko.units) rate.set(id, x);
      // the measured lives, for an item reading without a battle of its own (botPrtsKnockouts.js drainStackGain)
      noteKnockoutLives(gd, ps, new Map([...probe.units].map(([id, r]) => [id, r.life ?? r.koAt])));
    } else {
      for (const u of lineup) {
        if (!redeployScope(rd.who, u, bondId)) continue;
        const r = probe.units.get(u.id);
        if (!r) continue;
        rate.set(u.id, { redeploys: num(r.redeploys), firstAt: r.firstAt });
      }
    }
    const rows = [...rate.values()];
    const mean = rows.length ? rows.reduce((s, r) => s + r.redeploys, 0) / rows.length : 0;
    const shares = rows.filter((r) => r.firstAt != null).map((r) => Math.max(0, 1 - r.firstAt / probe.seconds));
    const relocated = rows.length ? shares.reduce((s, x) => s + x, 0) / rows.length : 0;
    remember(memo.w, {
      r: round, rd: round2(mean), fa: round2(relocated), s: round2(probe.seconds),
      ...(ko ? { ko: round2(ko.ground), ks: round2(ko.own), kc: round2(ko.core) } : {}),
    });
    out = {
      rate,
      mean: memoMean(memo.w, 'rd') ?? mean,
      relocated: memoMean(memo.w, 'fa') ?? relocated,
      seconds: probe.seconds,
      knockouts: ko ? { ground: ko.ground, own: ko.own, core: ko.core } : null,
    };
  } else if (probe?.skipped && memo.w.length) {
    // the budget is spent: what earlier preps measured
    const k = memoMean(memo.w, 'ko');
    out = {
      rate: new Map(),
      mean: memoMean(memo.w, 'rd'),
      relocated: memoMean(memo.w, 'fa'),
      seconds: memoMean(memo.w, 's'),
      knockouts: exit && k != null ? { ground: k, own: memoMean(memo.w, 'ks') ?? 0, core: memoMean(memo.w, 'kc') ?? 0 } : null,
    };
  }
  env.redeploys.set(bondId, out);
  return out;
}

/** UV31: a table effect giving SP to the operators on the field on a knock-out (kind 'sp', form 'flat'). */
const isKnockoutSp = (e) => e.kind === 'sp' && e.form === 'flat' && e.condition?.type === 'onEvent'
  && e.condition.event === 'knockout';

/**
 * UV31: the knock-outs and redeploys of an exit alliance `bondId` (botPrtsKnockouts.js) on `lineup` from the probe's
 * battle `probe`, read battle by battle at the candidate's projected stacks (the chance base + perStack · L of each
 * battle, botPrtsKnockouts.js exitChance), each battle weighing the same. Per operator: its measured life (`life`: the
 * mean seconds from a deploy to the knock-out that ended it; else its first knock-out `koAt`; none: no knock-out),
 * knock-outs E[KO] = expectedKnockouts(life, the battle's length, p) — p for a
 * ground operator (the alliance's reach, addon/battle.js:592 isGroundOp), 0 for another — and redeploys p · (E[KO] + its
 * measured retreats). The knock-out stack traits of the lineup (defeatGains) add E[KO] × their stacks a battle to the
 * candidate (`own`, which raises the chance: the projection is read again with them) and to the core (`core`). Returns
 * { units: Map<id, { redeploys, firstAt, kos, koAt }> (ground operators), ground (E[KO] of the ground operators, summed),
 * own, core }.
 */
function exitKnockouts(m, ps, env, cp, bondId, lineup, probe) {
  const gd = env.gd;
  const T = num(probe.seconds);
  const read = (battles) => {
    const n = Math.max(1, battles.length);
    const units = new Map();
    let ground = 0;
    let own = 0;
    let core = 0;
    for (const u of lineup) {
      const r = probe.units.get(u.id);
      if (!r) continue;
      const scoped = redeployScope('groundOps', u, bondId);
      const gains = defeatGains(gd, u.rec, (b) => b === bondId || b === cp.focus);
      const retreats = Math.max(0, num(r.exits) - num(r.kos));
      let kos = 0;
      let rds = 0;
      // its measured life (deploy to knock-out, the mean of the lives that ended in one), else its first knock-out, and
      // its own redeploy time (the game brings it back after it without the roll)
      const life = r.life ?? r.koAt;
      const respawn = respawnSeconds(u.rec);
      const base = life != null ? expectedKnockouts(life, T, 0, respawn) : 0;
      let added = 0;
      for (const L of battles) {
        const p = scoped ? exitChance(gd, bondId, L) : 0;
        const k = life != null ? expectedKnockouts(life, T, p, respawn) : 0;
        kos += k / n;
        added += Math.max(0, k - base) / n;
        rds += (p * (k + retreats)) / n;
      }
      if (scoped) {
        units.set(u.id, { redeploys: rds, firstAt: r.firstAt, kos, koAt: r.koAt });
        ground += kos;
      }
      // the candidate's own stacks come only while it is active: every knock-out; the core's would come without the
      // candidate too: only the knock-outs its redeploys add
      own += kos * num(gains.get(bondId));
      if (cp.focus && cp.focus !== bondId) core += added * num(gains.get(cp.focus));
    }
    return { units, ground, own, core };
  };
  const first = projectedStacks(m, ps, env, bondId, lineup);
  const pass = read(first.battles?.length ? first.battles : [first.layers]);
  if (!(pass.own > 0)) return pass;
  // the candidate's own knock-out stacks raise its chance in the battles after them
  const again = projectedStacks(m, ps, env, bondId, lineup, pass.own);
  return read(again.battles?.length ? again.battles : [again.layers]);
}

/** Measured redeploys of `u` a battle under `rd` (0 outside the alliance's reach). */
function redeploysOf(rd, who, u, bondId) {
  if (!rd || !redeployScope(who, u, bondId)) return 0;
  const r = rd.rate.get(u.id);
  return r ? num(r.redeploys) : num(rd.mean);
}

/**
 * UV23 at the projected stacks: what the measured redeploys `rd` add on the board `units`: { damage (deals units),
 * coreStacks (a battle), ownStacks (a battle, to the candidate), redeploys, timed (deals units of a timed buff) }.
 * A deploy stack trait of a unit: min(cap, (1 + its redeploys) × gain) over min(cap, gain), to each alliance it feeds.
 * The core's ATK per deploy, battle by battle at the core's projected stacks of that battle plus the stacks these
 * redeploys add it (the growth compounds: more stacks raise the cap per battle, core.js:705-717): min(cap, (opening
 * deploys + redeploys) × gain) over min(cap, opening deploys × gain), on the core members, diminished over the ATK the
 * core gives (as kindGain); the opening deploys fill the cap while it is at most deploys × gain (8 × 0.2 = 1.6 below
 * 110 stacks in the default data), so the redeploys count only past it. A timed buff of the core each member deploy
 * starts again (timedRefresh).
 */
function redeployBenefit(env, cp, bondId, who, rd, units) {
  const gd = env.gd;
  const out = { damage: 0, coreStacks: 0, ownStacks: 0, redeploys: 0, timed: 0, koStacks: 0, koCore: 0 };
  if (!rd) return out;
  // UV31: the stacks the lineup's knock-out traits make a battle (exitKnockouts), to the candidate and to the core
  if (rd.knockouts) {
    out.koStacks = num(rd.knockouts.own);
    out.koCore = num(rd.knockouts.core);
    out.ownStacks += out.koStacks;
  }
  for (const u of units) out.redeploys += redeploysOf(rd, who, u, bondId);
  for (const u of units) {
    const n = redeploysOf(rd, who, u, bondId);
    if (!(n > 0)) continue;
    for (const t of deployStackTraits(gd, u.rec)) {
      const cap = t.cap ?? Infinity;
      const extra = Math.min(cap, (1 + n) * t.perDeploy) - Math.min(cap, t.perDeploy);
      if (!(extra > 0)) continue;
      if (t.bonds.includes(cp.focus)) out.coreStacks += extra;
      if (t.bonds.includes(bondId)) out.ownStacks += extra;
    }
  }
  const battles = coreBattlesWith(cp, out.coreStacks + out.koCore);
  const w = 1 / battles.length;
  if (out.redeploys > 0) {
    for (const L of battles) {
      const pd = corePerDeploy(gd, cp.focus, cp.tier, L);
      if (!pd) break;
      const before = Math.min(pd.cap, env.deployCap * pd.perDeploy);
      const after = Math.min(pd.cap, (env.deployCap + out.redeploys) * pd.perDeploy);
      const gain = Math.max(0, after - before) / (1 + cp.supply.atkPct);
      for (const u of units) if (u.bonds.includes(cp.focus)) out.damage += w * u.deals * gain;
    }
  }
  out.timed = timedRefresh(env, cp, bondId, who, rd, units, battles);
  out.damage += out.timed;
  return out;
}

/**
 * UV31: what an alliance's SP on a knock-out (isKnockoutSp: bb[base] SP to every operator on the field each time a
 * ground operator of the owner is knocked out, addon/battle.js:600-605) gives the board `units` at `tier`: the measured
 * knock-outs of her ground operators a battle (exitKnockouts `ground`) × the SP over the battle's length is SP a second
 * more while each skill charges (botPrtsSkillUptime.js skillUptimeGain `rate`), read as the Swift refund is: extra time
 * in skill × its output gap, in deals units. A unit without a measured cycle gets nothing here. { damage }.
 */
function knockoutSpGain(row, tier, bb, rd, units) {
  const T = num(rd?.seconds);
  const kos = num(rd?.knockouts?.ground);
  if (!(T > 0) || !(kos > 0)) return { damage: 0 };
  let sp = 0;
  for (const e of row.effects) if (e.valued && e.tier <= tier && isKnockoutSp(e)) sp += num(bb[e.base]);
  if (!(sp > 0)) return { damage: 0 };
  const rate = (sp * kos) / T;
  let damage = 0;
  for (const u of units) {
    const g = skillUptimeGain(u.cycle, [], { rate });
    if (g && g.damage > 0) damage += u.deals * g.damage;
  }
  return { damage };
}

/**
 * The core's projected stacks battle by battle (prtsCenterpiece projection) with `perBattle` more stacks from each
 * battle before it (a candidate's redeploys feeding the core's deploy traits); [the core's stacks] without a projection.
 */
function coreBattlesWith(cp, perBattle) {
  const base = cp.projection?.battles?.length ? cp.projection.battles : [cp.layers];
  return base.map((L, t) => Math.min(LAYER_CAP, L + Math.max(0, perBattle) * t));
}

/**
 * UV23, a timed buff on deploy: a core effect each deploy of a member starts again (table deployCap 'deploy', a
 * duration bb[seconds] + bb[secondsPerStack] · L, its condition the member's deploy) holds from the opening deploy for
 * min(1, D / T) of a battle of T seconds (the probe's measured length). A redeploy restarts it, so it adds only the part
 * of the battle the buff would not already cover: per member min(1 − D / T, its redeploys × D / T), read battle by battle
 * at the core's projected stacks. At endgame stacks the buff outlasts the battle and a redeploy adds nothing; early it
 * can matter. ATK % and attack speed points, diminished over what the core gives (as kindGain). Deals units.
 */
function timedRefresh(env, cp, bondId, who, rd, units, battles) {
  const r = cp.focus ? allianceRow(cp.focus) : null;
  const T = num(rd.seconds);
  if (!r || !(T > 0)) return 0;
  const bb = env.gd.bond(cp.focus)?.bb || {};
  let out = 0;
  for (const e of r.effects) {
    if (!e.valued || e.tier > cp.tier || e.deployCap !== 'deploy' || !e.params?.seconds) continue;
    if (e.condition?.type !== 'onEvent' || !['memberDeploy', 'deploy'].includes(e.condition.event)) continue;
    const per = e.kind === 'aspd' && e.form === 'points' ? (v) => v / (ASPD_BASE + cp.supply.aspd)
      : e.kind === 'atk' && e.form === 'pct' ? (v) => v / (1 + cp.supply.atkPct) : null;
    if (!per) continue;
    for (const L of battles) {
      const D = num(bb[e.params.seconds]) + num(bb[e.params.secondsPerStack]) * L;
      const v = valueAt(bb, e, L);
      if (!(D > 0) || v == null) continue;
      const open = Math.max(0, 1 - D / T);
      for (const u of units) {
        if (e.condition.event === 'memberDeploy' && !u.bonds.includes(cp.focus)) continue;
        const n = redeploysOf(rd, who, u, bondId);
        if (!(n > 0) || !(open > 0)) continue;
        out += (u.deals * per(v) * Math.min(open, (n * D) / T)) / battles.length;
      }
    }
  }
  return out;
}


/**
 * The worth of candidate `bondId` at tier `tier` with `bridges` (core members) and outsiders `off` on the board.
 * `carriers`: the core members fielded (the centerpiece's, or with a weak carrier swapped for a core member of the
 * candidate), `swapCost`: the deals those swaps give up.
 */
function tierWorth(m, ps, env, cp, bondId, tier, bridges, off, { carriers = cp.carriers, swapCost = 0, swaps = [] } = {}) {
  const gd = env.gd;
  const bond = gd.bond(bondId);
  const row = allianceRow(bondId);
  const bb = bond.bb || {};
  const members = [...bridges, ...off];
  const units = [...carriers, ...off];
  if (!env.armour) env.armour = armourTargets(m, gd);
  // UV29: the candidate's stacks battle by battle until the boss round, with every unit of this board fielded
  const first = projectedStacks(m, ps, env, bondId, units);
  const who = row.redeploys?.who;
  const rd = measureRedeploys(m, ps, env, cp, bondId, row, tier, units);
  const redeploy = redeployBenefit(env, cp, bondId, who, rd, units);
  const stacks = redeploy.ownStacks > 0 ? projectedStacks(m, ps, env, bondId, units, redeploy.ownStacks) : first;
  const items = (ps.allChess?.() || []).reduce((s, p) => s + (p.items || []).length, 0)
    + [...(ps.hand || []), ...(ps.temp || [])].filter((p) => p?.kind === 'item').length;
  // a jump's landing buff holds from the member's first redeploy to the end of the measured battle (a member the
  // probe did not field: the kept mean share)
  const relocated = new Map();
  for (const u of units) {
    if (!rd || !redeployScope(who, u, bondId)) continue;
    const r = rd.rate.get(u.id);
    if (r?.firstAt != null) relocated.set(u.id, Math.max(0, 1 - r.firstAt / rd.seconds));
    else if (!r && rd.relocated > 0) relocated.set(u.id, rd.relocated);
  }
  const x = {
    bondId,
    bond,
    focus: cp.focus,
    supply: cp.supply,
    bb,
    layers: stacks.layers,
    units,
    members,
    itemShare: Math.min(1, items / Math.max(1, members.length)),
    spEvents: ['memberSkillEnd', 'skillEnd'],
    armour: env.armour,
    relocated,
  };
  const parts = { damage: 0, link: 0, stacks: 0, econ: 0, cost: 0, redeploys: round2(redeploy.redeploys) };
  // benefit points by kind (UV22's opportunity cost compares the same kind between candidates)
  const kinds = {};
  const addKind = (k, pts) => {
    if (pts > 0) kinds[k] = (kinds[k] || 0) + pts;
  };
  // what the alliance gives each outsider: part of that member's own worth (the cost side), not of the benefit
  const ownGain = new Map(off.map((u) => [u.id, 0]));
  let coreSp = 0;
  let econFunds = 0;
  // an effect another one takes the place of: per unit when the replacing one reaches it, else when its condition holds
  const replacing = row.effects.filter((e) => e.valued && e.tier <= tier && e.replaces != null);
  const replacedFor = (i, u) => replacing.some((e) => e.replaces === i
    && (u ? effectReach(e, u, x) * effectCover(e.condition || { type: 'none' }, x, u) > 0
      : effectCover(e.condition || { type: 'none' }, x) > 0));
  // battle effects: read battle by battle at the projected stacks of each battle left, the boss round's included, each
  // battle weighing the same (UV29: the stacks she fights at until the boss round, so an effect that only matters late
  // counts for the battles it holds in)
  const battleFx = [];
  let cachedRefreshStack = undefined;
  const getRefreshStack = () => {
    if (cachedRefreshStack === undefined) {
      cachedRefreshStack = cp.focus
        ? coreRefreshStacks(gd, cp.focus, [...units, ...bridges, ...env.owned.values()])
        : null;
    }
    return cachedRefreshStack;
  };
  row.effects.forEach((e, i) => {
    if (!e.valued || e.tier > tier) return;
    const c = e.condition || { type: 'none' };
    const v = valueAt(bb, e, stacks.layers);
    if (e.kind === 'memberCount') {
      const coreBond = cp.focus ? gd.bond(cp.focus) : null;
      if (!coreBond?.isCore || isBondBlocked(m, gd, cp.focus)) return;
      const baseCount = carriers.length + num(cp.countBonus);
      const extra = Math.max(0, Math.round(num(v, 1)));
      const harmonyAdd = baseCount >= 1 ? Math.min(1, extra) : 0;
      const tierWithout = tierAt(coreBond, baseCount);
      const tierWith = tierAt(coreBond, baseCount + harmonyAdd);
      if (e.reach === 'activeAlliances') {
        if (tierWith > tierWithout) {
          const supBefore = coreSupply(gd, cp.focus, tierWithout, cp.layers, env.deployCap, carriers);
          const supAfter = coreSupply(gd, cp.focus, tierWith, cp.layers, env.deployCap, carriers);
          const mulBefore = (1 + supBefore.atkPct) * ((ASPD_BASE + supBefore.aspd) / ASPD_BASE) * supBefore.dmgMul;
          const mulAfter = (1 + supAfter.atkPct) * ((ASPD_BASE + supAfter.aspd) / ASPD_BASE) * supAfter.dmgMul;
          const relGain = mulBefore > 0 ? Math.max(0, mulAfter / mulBefore - 1) : 0;
          if (relGain > 0) {
            const dmgGain = cp.deals * relGain;
            parts.damage += dmgGain;
            addKind('memberCount', dmgGain * NEED_JOB_WORTH);
          }
        }
        return;
      }
      if (e.reach === 'members' && tierWith >= 1) {
        const supAfter = coreSupply(gd, cp.focus, tierWith, cp.layers, env.deployCap, carriers);
        const coreMul = (1 + supAfter.atkPct) * ((ASPD_BASE + supAfter.aspd) / ASPD_BASE) * supAfter.dmgMul;
        const g = Math.max(0, coreMul - 1);
        if (g > 0) {
          for (const u of members) {
            if (u.bonds.includes(cp.focus)) continue;
            if (ownGain.has(u.id)) {
              ownGain.set(u.id, ownGain.get(u.id) + g);
            } else {
              const dmgGain = u.deals * g;
              parts.damage += dmgGain;
              addKind('memberCount', dmgGain * NEED_JOB_WORTH);
            }
          }
        }
        return;
      }
      return;
    }
    if (e.kind === 'stacks' && e.reach === 'activeAlliances' && cp.focus) {
      // stacks added to every active alliance each prep (its tier 2 value from its upper field): the core's share
      const per = tier >= 2 && e.params?.upper ? num(bb[e.params.upper]) : num(v);
      const pts = corePoints(m, ps, env, cp, per);
      parts.stacks += pts;
      addKind('stacks', pts);
      return;
    }
    if (e.kind === 'refresh' && e.reach === 'economy') {
      // Official rule (server/sim/content/bonds/addon/meta.js:138-147, server/match/player/economy.js:247-258):
      // ps.refresh() decrements freeRefreshes before dispatching onRefresh without ev.trigger, so every manual refresh
      // (paid or free) can queue at most 1 free refresh with probability p = clamp(baseprob + prob * L, 0, 1).
      // Each free refresh can re-trigger another free refresh: geometric chain E[free] = p / (1 - p) per refresh.
      const p = Math.min(0.95, Math.max(0, num(valueAt(bb, e, stacks.layers))));
      const refreshStack = getRefreshStack();
      const engFree = engineFreeRefreshesPerPrep(m, ps, env);
      const expRef = expectedRefreshesPerPrep(m, ps, !!refreshStack?.hasStacker, engFree);
      const chain = p / (1 - p);
      const freePerPrep = expRef > 0 ? Math.min(expRef * 6, expRef * chain) : 0;
      econFunds += freePerPrep * Math.max(0, num(gd.refreshPrice, 1));
      if (freePerPrep > 0 && refreshStack?.traits.length) {
        let extraStacks = 0;
        for (const t of refreshStack.traits) {
          if (t.counter === 'refreshes' && t.rate > 0) {
            if (t.cap) {
              extraStacks += Math.max(0, Math.min(t.cap, (expRef + freePerPrep) * t.rate) - Math.min(t.cap, expRef * t.rate));
            } else {
              extraStacks += freePerPrep * t.rate;
            }
          } else if (t.nthRefresh > 0 && t.amount > 0 && expRef < t.nthRefresh) {
            extraStacks += t.amount;
          }
        }
        if (extraStacks > 0) {
          const pts = corePoints(m, ps, env, cp, extraStacks);
          parts.stacks += pts;
          addKind('stacks', pts);
        }
      }
      return;
    }
    if (e.kind === 'funds' && e.reach === 'economy' && e.params?.every) {
      // an economy payout of bb[base] funds per bb[every] stacks, on the stacks her sources make for it
      const every = num(bb[e.params.every]);
      if (every > 0) econFunds += stacks.perPrep * (num(v) / every);
      return;
    }
    if (e.kind === 'price' && e.reach === 'economy') {
      if (replacedFor(i, null)) return;
      econFunds += discountFundsPerPrep(m, ps, env, bond, e, c, stacks, members);
      return;
    }
    if (e.kind === 'traitRepeat' && e.reach === 'economy') {
      if (replacedFor(i, null) || !(effectCover(c, x) > 0)) return;
      const repTimes = num(v) + num(e.plus);
      const allUnits = [...units, ...bridges];
      const helpers = buildTraitRepeatHelpers(m, ps, env, cp, bondId, repTimes, allUnits);
      const rep = prtsDesignatedPolicy(m, ps).valueTraitRepeat(
        m,
        ps,
        env,
        cp,
        repTimes,
        allUnits,
        helpers,
      );
      // UV32 (a): what an economy-reach effect yields, the core stacks of its repeat included, is economy: its own kind,
      // counted over the role's horizon (econPoints) like the funds, so the anchor rule below sees it
      const pts = num(rep?.points) * (env.preps > 0 ? env.horizon / env.preps : 0);
      parts.stacks += pts;
      parts.econStacks = (parts.econStacks || 0) + pts;
      econFunds += num(rep?.fundsPerPrep);
      return;
    }
    // SP refunded on skill end: every such effect of the alliance read together per unit, below (UV28)
    if (isRefund(e)) return;
    battleFx.push(i);
  });
  parts.spUptime = 0;
  parts.spCasts = 0;
  // the battles grouped by the stack marks of the row they pass (a milestone condition, a wider area): within a group
  // every effect is linear in the stacks or the same, so it is read once at the group's mean stacks, weighted by its
  // share of the battles (a first-order reading for the refund's uptime and the armour ignore, which are not linear)
  const marks = row.effects.flatMap((e) => [
    e.condition?.type === 'milestone' ? milestoneLayers(bond, e.condition) : null,
    e.params?.wide ? num(bb[e.params.wide], Infinity) : null,
  ]).filter((t) => Number.isFinite(t));
  const groups = new Map();
  for (const L of stacks.battles) {
    const key = marks.map((t) => (L >= t ? 1 : 0)).join('');
    const g = groups.get(key) || { sum: 0, n: 0 };
    g.sum += L;
    g.n++;
    groups.set(key, g);
  }
  [...groups.values()].forEach((g, step) => {
    const L = g.sum / g.n;
    const weight = g.n / stacks.battles.length;
    x.layers = L;
    for (const i of battleFx) {
      const e = row.effects[i];
      const c = e.condition || { type: 'none' };
      const v = valueAt(bb, e, L);
      if (v == null) continue;
      for (const u of units) {
        if (replacedFor(i, u)) continue;
        const g = weight * effectReach(e, u, x) * effectCover(c, x, u) * kindGain(e, v, u, x);
        if (!(g > 0)) continue;
        const k = c.type === 'relocated' ? 'deploy' : e.kind;
        if (ownGain.has(u.id)) {
          ownGain.set(u.id, ownGain.get(u.id) + g);
          continue;
        }
        parts.damage += u.deals * g;
        addKind(k, u.deals * g * NEED_JOB_WORTH);
      }
    }
    // UV28: the refund rolls that reach each unit (members, or everyone at a milestone: the table's reach and condition
    // at this battle's stacks), as skill uptime on its measured cycle, else as extra casts (refundGain); kind 'sp'
    for (const u of units) {
      const r = refundGain(row, tier, u, x, replacedFor);
      if (r.read && step === 0) parts[r.read === 'uptime' ? 'spUptime' : 'spCasts']++;
      if (!(r.damage > 0) && !(r.heal > 0) && !(r.utility > 0) && !(r.casts > 0)) continue;
      if (ownGain.has(u.id)) {
        ownGain.set(u.id, ownGain.get(u.id) + weight * r.damage);
        continue;
      }
      parts.damage += weight * u.deals * r.damage;
      addKind('sp', weight * u.deals * r.damage * NEED_JOB_WORTH);
      if (r.heal > 0 && u.heals > 0) {
        const healGain = weight * u.heals * r.heal;
        parts.heal = round2((parts.heal || 0) + healGain);
        addKind('sp', healGain * NEED_JOB_WORTH);
      }
      if (r.utility > 0 && (u.support > 0 || u.control > 0)) {
        const utilJob = Math.min(1, u.support + u.control);
        const utilGain = weight * utilJob * Math.min(1, r.utility) * SUPPORT_UPTIME_WEIGHT;
        if (utilGain > 0) {
          parts.utility = round2((parts.utility || 0) + utilGain);
          addKind('sp', utilGain * NEED_JOB_WORTH);
        }
      }
      if (u.bonds.includes(cp.focus)) coreSp += weight * u.casts * r.casts;
    }
  });
  x.layers = stacks.layers;
  // more casts of core members raise the core's own skill-start effect in proportion (its share of their damage)
  if (coreSp > 0 && cp.supply.events.includes('memberSkillStart')) {
    const casts = cp.carriers.reduce((s, u) => s + u.casts, 0);
    const coreShare = 1 - 1 / ((1 + cp.supply.atkPct) * ((ASPD_BASE + cp.supply.aspd) / ASPD_BASE) * cp.supply.dmgMul);
    if (casts > 0) {
      parts.link = cp.deals * coreShare * (coreSp / casts);
      addKind('sp', parts.link * NEED_JOB_WORTH);
    }
  }
  // UV23: the redeploys' ATK per deploy for the core members and the stacks deploy traits add for the core
  if (redeploy.damage > 0) {
    parts.damage += redeploy.damage;
    addKind('deploy', redeploy.damage * NEED_JOB_WORTH);
  }
  if (redeploy.coreStacks > 0 && cp.focus) {
    const pts = corePoints(m, ps, env, cp, redeploy.coreStacks);
    parts.stacks += pts;
    addKind('deploy', pts);
  }
  // UV31: the core's stacks from the lineup's knock-out traits (E[KO] × stacks a knock-out, exitKnockouts), kind
  // 'knockout'; the tier's SP on each ground operator's knock-out to every operator on the field, as skill uptime on
  // each unit's measured cycle (knockoutSpGain)
  parts.koStacks = round2(redeploy.koStacks);
  if (redeploy.koCore > 0 && cp.focus) {
    const pts = corePoints(m, ps, env, cp, redeploy.koCore);
    parts.stacks += pts;
    addKind('knockout', pts);
  }
  const koSp = knockoutSpGain(row, tier, bb, rd, units);
  parts.koSp = round2(koSp.damage);
  parts.knockouts = round2(rd?.knockouts?.ground ?? 0);
  if (koSp.damage > 0) {
    parts.damage += koSp.damage;
    addKind('sp', koSp.damage * NEED_JOB_WORTH);
  }
  // UV30 (the owner's ruling, 2026-12-20: "drop the pair, fix the layout"): the with/without battle no longer feeds
  // the worth; what a jump costs on her board is the layout's job (botPrtsPlacement.js refineRedeployers)
  parts.timed = round2(redeploy.timed);
  // the stacks its outsiders' own traits make for the core alliance (UV1: a way to gain stacks)
  if (cp.focus) {
    const lit = litContext(gd, env.ctx, cp.focus);
    for (const u of off) {
      const per = num(recurringSupply(m, ps, u.owned ? env.ctx : lit, u.rec).get(cp.focus));
      if (!(per > 0)) continue;
      const pts = Math.min(SUPPLY_POINTS_CAP, corePoints(m, ps, env, cp, per));
      parts.stacks += pts;
      addKind('stacks', pts);
    }
  }
  parts.econ = econPoints(env, econFunds);
  parts.econFunds = econFunds;
  const rawEcon = parts.econ + (parts.econStacks || 0);
  const isEconOnly = (rawEcon > 0)
    && Object.keys(kinds).every((k) => isEconKind(k));
  const isUnactivatedEcon = !ps.bonds?.[bondId]?.active && (isEconomyAlliance(bondId) || isEconOnly || rawEcon > 0);
  let econPayback = rawEcon;
  let late = false;
  if (isUnactivatedEcon) {
    // UV32 (b): an unactivated economy alliance must pay back its activation cost (missing members' prices + search
    // cost) within the preps left after assembly delay. Total payback compares all preps left against total cost;
    // the score amortizes that cost over the role's horizon (env.horizon / env.preps) so an anchor (horizon 1) is
    // weighed consistently with its single-prep benefit while a hyper (horizon = preps) bears the full upfront cost.
    const missing = [...off, ...bridges].filter((u) => !u.owned);
    const missingCount = missing.length;
    const buyCost = missing.reduce((s, u) => s + Math.max(0, num(gd.chessPrice?.(u.id), num(u.rec?.price, 1))), 0);
    const searchCost = missingCount * 2;
    const commitFunds = buyCost + searchCost;
    const totalCommitPoints = commitFunds * POINTS_PER_FUND;
    const delayPreps = Math.min(env.preps, Math.ceil(missingCount / 2));
    const paybackPreps = Math.max(0, env.preps - delayPreps);
    const scale = env.preps > 0 ? paybackPreps / env.preps : 0;
    const horizonFactor = env.preps > 0 ? env.horizon / env.preps : 0;
    const totalRawEcon = horizonFactor > 0 ? rawEcon / horizonFactor : 0;
    if (paybackPreps <= 0 || totalRawEcon * scale <= totalCommitPoints) {
      late = true;
    }
    const amortizedCommit = totalCommitPoints * horizonFactor;
    econPayback = rawEcon * scale - amortizedCommit;
    parts.commit = round2(amortizedCommit);
    parts.paybackPreps = paybackPreps;
  }
  const hasRefreshEffect = row.effects.some((e) => e.kind === 'refresh' && e.reach === 'economy');
  const hasRefreshStacker = hasRefreshEffect ? !!getRefreshStack()?.hasStacker : false;
  const hasOwnedRefreshTrigger = hasRefreshEffect
    && (ps.allChess?.() || []).some((p) => {
      const rec = gd.chess(p.id);
      return !!rec && traitsOf(gd, rec).some((t) => t.event === 'obtain' && t.kind === 'refresh');
    });
  const econKey = prtsDesignatedPolicy(m, ps).economyKindKey(m, ps, bondId, row, {
    hasOwnedRefreshTrigger,
    hasRefreshStacker,
  });
  addKind(econKey, Math.max(0, econPayback));
  // a slot an outsider takes costs what its own worth there (its deals with what this alliance gives it) falls short of
  // the weakest unit she would field in it; a stronger member costs nothing, but is no benefit of the alliance. UV22: a
  // benefit bought only with outsiders (none of the core members she can field belongs to the alliance) pays each
  // outsider's full slot, its own deals not set against it. A core member swapped in for a carrier costs the deals
  // it gives up
  const outsiderOnly = !cp.coreBonds.has(bondId);
  const isDeckZero = !!env.deckZeroSlots && bond?.countMode === 'BOARD_AND_DECK';
  if (!isDeckZero) {
    for (const u of off) {
      parts.cost += outsiderOnly ? cp.slotWorth : Math.max(0, cp.slotWorth - u.deals * (1 + ownGain.get(u.id)));
    }
  }
  parts.cost += swapCost;
  const benefit = Object.values(kinds).reduce((s, p) => s + p, 0);
  const economy = benefit > 0 && Object.keys(kinds).every((k) => isEconKind(k));
  const leakingAnchorBlock = prtsPolicyForRole(env.role)
    .blocksLeakingEconAlliance(env.leaking, !!ps.bonds?.[bondId]?.active, isEconOnly);
  const worth = leakingAnchorBlock ? Math.min(0, benefit - parts.cost * NEED_JOB_WORTH) : benefit - parts.cost * NEED_JOB_WORTH;
  return {
    id: bondId,
    tier,
    worth,
    benefit,
    layers: stacks.layers,
    // UV29: the projected stacks at the boss round
    boss: stacks.boss,
    perPrep: stacks.perPrep,
    bridges: bridges.map((u) => u.id),
    members: off.map((u) => u.id),
    swaps,
    slots: isDeckZero ? 0 : off.length,
    ...(isDeckZero ? { deckSlots: off.length } : {}),
    economy,
    late,
    kinds,
    parts,
  };
}

/**
 * UV27: funds a prep a price discount at a stack milestone saves (table kind 'price', condition milestone, latched for
 * the rest of the match: addon/meta.js latchVisiDiscount): bb.discount off each buy it covers, from the prep the
 * projected stacks reach the milestone on, spread over the preps left. Scope 'all': her buy rate this match
 * (ps.stats.buys a round, as botPrtsTraits.js stackFunds reads it); scope 'members': the copies of the alliance's
 * fielded members she still obtains.
 */
function discountFundsPerPrep(m, ps, env, bond, e, c, stacks, members) {
  if (!(env.preps > 0)) return 0;
  const gd = env.gd;
  const need = c.type === 'milestone' ? milestoneLayers(bond, c) : 0;
  const disc = num(bond?.bb?.[e.base]);
  if (!(disc > 0) || !Number.isFinite(need)) return 0;
  // UV29: the prep the projection reaches the milestone on (the battle index: that prep's buys are the first it covers)
  const at = stacks.now >= need ? 0 : projectionReach(stacks.proj, need);
  if (at < 0) return 0;
  const after = Math.max(0, env.preps - at);
  if (!(after > 0)) return 0;
  let buys;
  if (e.scope === 'all') buys = (num(ps.stats?.buys) / Math.max(1, num(m.round, 1) - 1)) * after;
  else buys = members.reduce((s, u) => s + obtainsLeft(gd, ps, u), 0) * (after / env.preps);
  return (disc * buys) / env.preps;
}

/** Buy-score points for repeat-multiplier stacks without the redundant-source `SUPPLY_SHARED_W` discount. */
function repeatCorePoints(m, ps, env, cp, stacks, { assumeFocusActive = false } = {}) {
  if (!(stacks > 0) || !cp.focus || !(env.preps > 0)) return 0;
  const w = stackFunds(m, ps, env.ctx, cp.focus, { projected: stacks, assumeActive: assumeFocusActive });
  return stacks * w * POINTS_PER_FUND;
}

/**
 * The obtain-trait repeat (table kind 'traitRepeat': every obtain trait of the seat runs `times` times,
 * server/match/effectsMeta.js investRepeat): (times − 1) more of what each obtain trait of `units` pays (botPrtsTraits.js
 * eventFunds, read once per obtain) on the copies she still obtains of each (obtainsLeft). The core's stacks count as
 * stack points (`corePoints` by default, `repeatCorePoints` when `fullStackValue` is true for Hyper), funds as an
 * economy payout a prep.
 */
function repeatBenefit(m, ps, env, cp, times, units, { fullStackValue = false, assumeFocusActive = false } = {}) {
  const gd = env.gd;
  const out = { points: 0, fundsPerPrep: 0 };
  if (!(times > 1) || !(env.preps > 0)) return out;
  const now = Math.max(1, obtainRepeat(gd, ps));
  let coreStacks = 0;
  let funds = 0;
  const seen = new Set();
  for (const u of units) {
    if (seen.has(u.base)) continue;
    seen.add(u.base);
    const n = obtainsLeft(gd, ps, u);
    if (!(n > 0)) continue;
    for (const r of eventFunds(m, ps, env.ctx, u.rec, 'obtain').rewards) {
      const once = num(r.amount) / now;
      if (r.kind === 'stacks' && r.bond === cp.focus) coreStacks += once * (times - 1) * n;
      else if (r.kind === 'funds') funds += once * (times - 1) * n;
    }
  }
  if (coreStacks > 0 && cp.focus) {
    out.points = fullStackValue
      ? repeatCorePoints(m, ps, env, cp, coreStacks, { assumeFocusActive })
      : corePoints(m, ps, env, cp, coreStacks / env.preps);
  }
  out.fundsPerPrep = funds / env.preps;
  return out;
}

/** Expected binomial copies (up to mergeCount) seen in the shop over `env.preps` preps. */
function expectedPoolCopies(m, ps, env, id) {
  const gd = env.gd;
  const base = gd.baseIdOf(id);
  const tier = num(gd.tierOf?.(base), 1);
  const level = num(ps.shop?.level, 1);
  const past = Math.max(1, num(m?.round, 1) - 1);
  const rolls = 1 + num(ps?.stats?.refreshes) / past + engineFreeRefreshesPerPrep(m, ps, env);
  const lvStep = tier > level ? prtsLevelRounds(m, ps, gd, tier) : 0;
  const k = Math.max(1, num(gd.mergeCount?.(base), 3));
  let missAll = 1;
  let totalSeenPreps = 0;
  for (let step = 0; step < env.preps; step++) {
    if (step < lvStep) continue;
    const roll = shopRollChance(m, gd, base, Math.max(level, tier));
    const q = 1 - (1 - roll) ** rolls;
    missAll *= (1 - q);
    totalSeenPreps += q;
  }
  const seen = Math.max(0, Math.min(1, 1 - missAll));
  if (!(seen > 0)) return 0;
  return Math.min(k, Math.max(seen, totalSeenPreps));
}

/** Single-reward contribution scaled per base firing for HY6 + HY7 repeat valuation. */
function rewardValueForRepeat(r, focus, now, { includeStacksAndFunds = true } = {}) {
  const scale = 1 / Math.max(1, now);
  if (r.kind === 'stacks') {
    if (!includeStacksAndFunds || !focus || r.bond !== focus) return { coreStacks: 0, funds: 0, ops: 0 };
    return { coreStacks: num(r.amount) * scale, funds: 0, ops: 0 };
  }
  if (r.kind === 'funds') {
    if (!includeStacksAndFunds) return { coreStacks: 0, funds: 0, ops: 0 };
    return { coreStacks: 0, funds: num(r.funds) * scale, ops: 0 };
  }
  if (r.kind === 'refresh' || r.kind === 'item') {
    return { coreStacks: 0, funds: num(r.funds) * scale, ops: 0 };
  }
  if (r.kind === 'unit') {
    return { coreStacks: 0, funds: num(r.funds) * scale, ops: num(r.amount) * scale };
  }
  return { coreStacks: 0, funds: 0, ops: 0 };
}

/** Builds policy callbacks for `PrtsRoleBase.valueTraitRepeat` / `PrtsHyperPolicy.valueTraitRepeat`. */
function buildTraitRepeatHelpers(m, ps, env, cp, bondId, times, allUnits) {
  const gd = env.gd;
  const now = Math.max(1, obtainRepeat(gd, ps));
  const rewardValue = (r, opts) => rewardValueForRepeat(r, cp.focus, now, opts);

  return {
    bondId,
    rewardValue,
    ownedRepeat: (opts) => repeatBenefit(m, ps, env, cp, times, allUnits, opts),
    poolObtainMakers: () => {
      if (!cp.focus || isBondBlocked(m, gd, cp.focus)) return [];
      const out = [];
      for (const id of retriggerTable(gd).obtain) {
        const rec = gd.chess(id);
        if (!rec || rec.isGolden) continue;
        const base = gd.baseIdOf(id);
        if (typeof m?.pool?.left === 'function' && !(m.pool.left(base) > 0)) continue;
        const bonds = rec.bonds || [];
        if (bonds.length > 0 && bonds.every((b) => isBondBlocked(m, gd, b))) continue;
        const feedsFocus = traitsOf(gd, rec).some((t) => {
          if (t.event !== 'obtain' || t.kind !== 'stacks' || t.nthRefresh) return false;
          const targets = t.target === 'own' ? bonds : (t.bonds || []);
          return targets.includes(cp.focus);
        });
        if (feedsFocus) out.push(id);
      }
      return out;
    },
    poolObtainEngineMakers: () => {
      const scored = [];
      const seenBases = new Set();
      for (const id of retriggerTable(gd).obtain) {
        const rec = gd.chess(id);
        if (!rec || rec.isGolden) continue;
        const base = gd.baseIdOf(id);
        if (seenBases.has(base)) continue;
        if (typeof m?.pool?.left === 'function' && !(m.pool.left(base) > 0)) continue;
        const bonds = rec.bonds || [];
        if (bonds.length > 0 && bonds.every((b) => isBondBlocked(m, gd, b))) continue;
        const isEngineMaker = traitsOf(gd, rec).some(
          (t) => t.event === 'obtain' && (t.kind === 'unit' || t.kind === 'funds' || t.kind === 'refresh'),
        );
        if (!isEngineMaker) continue;
        const expCopies = expectedPoolCopies(m, ps, env, id);
        if (!(expCopies > 0)) continue;
        const val = eventFunds(m, ps, env.ctx, rec, 'obtain').rewards
          .filter((r) => r.kind === 'unit' || r.kind === 'funds' || r.kind === 'refresh')
          .reduce((s, r) => s + num(r.funds), 0) / now;
        const score = expCopies * val;
        if (!(score > 0)) continue;
        seenBases.add(base);
        scored.push({ id, score });
      }
      scored.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : 1));
      return scored.slice(0, 2).map((x) => x.id);
    },
    extraObtainRewards: (poolMakers = []) => {
      let coreStacks = 0;
      let funds = 0;
      let ops = 0;
      const seen = new Set();
      for (const u of allUnits) {
        if (seen.has(u.base)) continue;
        seen.add(u.base);
        const n = obtainsLeft(gd, ps, u);
        if (!(n > 0)) continue;
        const mult = (times - 1) * n;
        for (const r of eventFunds(m, ps, env.ctx, u.rec, 'obtain').rewards) {
          const rv = rewardValue(r, { includeStacksAndFunds: false });
          coreStacks += rv.coreStacks * mult;
          funds += rv.funds * mult;
          ops += rv.ops * mult;
        }
      }
      for (const id of poolMakers) {
        const base = gd.baseIdOf(id);
        if (seen.has(base)) continue;
        seen.add(base);
        const rec = gd.chess(id);
        if (!rec) continue;
        const expCopies = expectedPoolCopies(m, ps, env, id);
        if (!(expCopies > 0)) continue;
        const mult = (times - 1) * expCopies;
        for (const r of eventFunds(m, ps, env.ctx, rec, 'obtain').rewards) {
          const rv = rewardValue(r, { includeStacksAndFunds: true });
          coreStacks += rv.coreStacks * mult;
          funds += rv.funds * mult;
          ops += rv.ops * mult;
        }
      }
      return { coreStacks, funds, ops };
    },
    engineRepeatRewards: () => {
      let coreStacks = 0;
      let funds = 0;
      let ops = 0;
      const plan = seatEngine(m, ps, env.ctx);
      if (!plan?.fired?.length) return { coreStacks, funds, ops };
      const hits = new Map();
      for (const f of plan.fired) {
        for (const t of f.targets || []) {
          hits.set(t.uid, (hits.get(t.uid) || 0) + 1);
        }
      }
      for (const x of plan.targets || []) {
        const k = hits.get(x.uid) || 0;
        if (!(k > 0)) continue;
        const mult = (times - 1) * k * env.preps;
        const rec = gd.chess(x.id);
        if (!rec) continue;
        const ob = eventFunds(m, ps, env.ctx, rec, 'obtain', {
          fielded: true,
          projected: env.preps * times * k,
        });
        for (const r of ob.rewards) {
          const rv = rewardValue(r, { includeStacksAndFunds: true });
          coreStacks += rv.coreStacks * mult;
          funds += rv.funds * mult;
          ops += rv.ops * mult;
        }
      }
      return { coreStacks, funds, ops };
    },
    counterRates: ({ assumeFocusActive = false } = {}) => {
      let roundGainCharRate = 0;
      let spentCounterRate = 0;
      if (!cp.focus) return { roundGainCharRate, spentCounterRate };
      const onBoard = new Set([...(ps.board?.values?.() || [])].filter((p) => p?.kind === 'chess').map((p) => p.uid));
      for (const p of ps.allChess?.() || []) {
        const rec = gd.chess(p.id);
        if (!rec) continue;
        const bonds = rec.bonds || [];
        for (const t of traitsOf(gd, rec)) {
          if (t.kind !== 'stacks' || t.event !== 'prepEnd') continue;
          if (t.inBoard && !onBoard.has(p.uid)) continue;
          const targetsFocus = t.target === 'own'
            ? bonds.includes(cp.focus)
            : Array.isArray(t.bonds) && t.bonds.includes(cp.focus);
          if (!targetsFocus) continue;
          if (!assumeFocusActive && t.requireActive && !ps.bonds?.[cp.focus]?.active) continue;
          if (t.counter === 'obtained') roundGainCharRate += num(t.rate);
          else if (t.counter === 'spent') spentCounterRate += num(t.rate) / Math.max(1, num(t.per, 1));
        }
      }
      return { roundGainCharRate, spentCounterRate };
    },
    stacksToPoints: (stacks, opts) => repeatCorePoints(m, ps, env, cp, stacks, opts),
  };
}

/** Free refreshes per prep produced by the seat's re-trigger engine, scaled by active obtainRepeat. */
function engineFreeRefreshesPerPrep(m, ps, env) {
  if (!prtsDesignatedPolicy(m, ps).valuesRefreshChainRewards(m, ps)) return 0;
  const gd = env.gd;
  const plan = seatEngine(m, ps, env.ctx);
  if (!plan?.fired?.length) return 0;
  let perPrep = 0;
  for (const f of plan.fired) {
    for (const target of f.targets || []) {
      const rec = gd.chess(target.id);
      if (!rec) continue;
      for (const t of traitsOf(gd, rec)) {
        if (t.event === 'obtain' && t.kind === 'refresh') {
          perPrep += Math.max(0, num(t.amount));
        }
      }
    }
  }
  return perPrep * Math.max(1, obtainRepeat(gd, ps));
}

/** Expected refreshes per prep from match history plus engine free refreshes, floored for refresh-stacking cores. */
function expectedRefreshesPerPrep(m, ps, hasRefreshStacker, extraFree = 0) {
  const past = Math.max(1, num(m?.round, 1) - 1);
  const hist = num(ps?.stats?.refreshes) / past;
  return Math.max(hist, hasRefreshStacker ? 2 : 0) + Math.max(0, num(extraFree));
}

/** Refresh-triggered stack traits owned/fielded for `focus` (parsed generically via botPrtsTraits.js traitsOf). */
function coreRefreshStacks(gd, focus, coreUnits) {
  const seen = new Set();
  const traits = [];
  for (const u of coreUnits) {
    const rec = u?.rec;
    if (!rec) continue;
    const base = u.base || gd.baseIdOf?.(u.id || rec.chessId);
    if (!base || seen.has(base)) continue;
    const bonds = u.bonds || rec.bonds || [];
    if (!bonds.includes(focus)) continue;
    seen.add(base);
    for (const t of traitsOf(gd, rec)) {
      const targetsFocus = t.target === 'own'
        ? bonds.includes(focus)
        : Array.isArray(t.bonds) && t.bonds.includes(focus);
      if (t.kind !== 'stacks' || !targetsFocus) continue;
      if ((t.counter === 'refreshes' && num(t.rate) > 0) || (num(t.nthRefresh) > 0 && num(t.amount) > 0)) {
        traits.push(t);
      }
    }
  }
  return { hasStacker: traits.length > 0, traits };
}

/** Buy-score points of `per` stacks a prep to her core over the preps left (stackFunds per stack, row 6j weights). */
function corePoints(m, ps, env, cp, per) {
  if (!(per > 0) || !env.preps) return 0;
  const w = stackFunds(m, ps, env.ctx, cp.focus, { projected: per * env.preps });
  const sole = !(ownedSupplyMap(m, ps, env.ctx).get(cp.focus)?.size > 0);
  return per * env.preps * w * POINTS_PER_FUND * (sole ? SUPPLY_SOLE_W : SUPPLY_SHARED_W);
}

/**
 * Step 2 of the header: the worth of second alliance `bondId` for centerpiece `cp`, in buy-score points (deals × the
 * needs reading's NEED_JOB_WORTH, funds × POINTS_PER_FUND), per tier it can reach within `slots` outsider board slots:
 * `options` best first ({ id, tier, worth, benefit, layers, perPrep, bridges, members, slots, economy, kinds, parts }),
 * `best` the first, null for an alliance that is not live (blocked, no table row, no member she can field) or cannot
 * reach its first threshold. Outsiders: the ones she owns first, then readings of the pool (the best by deals, the best
 * stack sources of the alliance first, and those sources with one more: UV22, a milestone that needs another source),
 * the best kept.
 */
export function secondAllianceWorth(m, ps, cp, bondId, { ctx = null, env = null, slots = Infinity } = {}) {
  const e = env || readingEnv(m, ps, ctx);
  const gd = e.gd;
  const bond = gd.bond(bondId);
  const out = { id: bondId, options: [], best: null };
  if (!bond || !allianceRow(bondId) || bondId === cp.focus || isBondBlocked(m, gd, bondId)) return out;
  // a threshold on elites or on exactly one member is not a member count a second alliance can be built to
  if (bond.thresholdTemplate && bond.thresholdTemplate !== 'count_threshold_upward') return out;
  const coreBases = new Set(cp.focus ? (gd.bond(cp.focus)?.members || []).map((id) => gd.baseIdOf(id)) : []);
  const carrierBases = new Set(cp.carriers.map((u) => u.base));
  const bridges = cp.carriers.filter((u) => u.bonds.includes(bondId));
  // core members that are not carriers but belong to the candidate: each may take the place of the weakest carrier
  // that is not a bridge (the core keeps its member count; the deals given up are the swap's cost)
  const swapIns = (cp.fieldable || []).filter((u) => !carrierBases.has(u.base) && u.bonds.includes(bondId))
    .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1));
  const swapOuts = cp.carriers.filter((u) => !u.bonds.includes(bondId))
    .sort((a, b) => (a.deals - b.deals) || (a.id < b.id ? -1 : 1));
  const pool = fieldableMembers(m, gd, e, bondId).filter((u) => !coreBases.has(u.base) && !carrierBases.has(u.base));
  const lit = litContext(gd, e.ctx, bondId);
  const supplyOf = (u) => num(recurringSupply(m, ps, u.owned ? e.ctx : lit, u.rec).get(bondId));
  // UV31: on equal supply, a member whose knock-out trait feeds the candidate or the core first (its stacks are read
  // from the probe's knock-outs, exitKnockouts, which needs it in the probe's lineup)
  const koFeeds = (u) => (defeatGains(gd, u.rec, (b) => b === bondId || b === cp.focus).size > 0 ? 1 : 0);
  const bySupply = pool.slice().sort((a, b) => (b.owned - a.owned) || (supplyOf(b) - supplyOf(a))
    || (koFeeds(b) - koFeeds(a)) || (b.deals - a.deals) || (a.id < b.id ? -1 : 1));
  const checkCheapest = isEconomyAlliance(bondId)
    && !ps.bonds?.[bondId]?.active
    && prtsDesignatedPolicy(m, ps).secondAllianceHorizon(e.preps) > 1;
  const byCheapest = checkCheapest
    ? pool.slice().sort((a, b) => (b.owned - a.owned)
      || (num(gd.chessPrice?.(a.id), num(a.rec?.price, 1)) - num(gd.chessPrice?.(b.id), num(b.rec?.price, 1)))
      || (supplyOf(b) - supplyOf(a))
      || (b.deals - a.deals)
      || (a.id < b.id ? -1 : 1))
    : null;
  // UV23: the redeploy probe fields the carriers and the candidate's stack sources first, at the first tier that has
  // its redeploys (one probe per candidate, measureRedeploys)
  const rdTier = allianceRow(bondId).redeploys?.tier;
  if (rdTier && !e.redeployLineups.has(bondId)) {
    // UV31: a core member of the candidate whose knock-out trait feeds it or the core takes the place of the weakest
    // carrier that is not a bridge, as the swapped reads below field it (its knock-outs are measured only when fielded)
    const feedIns = swapIns.filter((u) => koFeeds(u)).slice(0, swapOuts.length);
    const outIds = new Set(swapOuts.slice(0, feedIns.length).map((u) => u.id));
    const fielded = [...cp.carriers.filter((u) => !outIds.has(u.id)), ...feedIns];
    const th = (bond.thresholds || [])[rdTier - 1];
    const need = th == null ? 0 : Math.max(0, th - bridges.length - feedIns.length);
    e.redeployLineups.set(bondId, [...fielded, ...bySupply.slice(0, Math.min(need, slots, bySupply.length))]);
  }
  (bond.thresholds || []).forEach((n, i) => {
    const reads = [];
    for (let k = 0; k <= Math.min(swapIns.length, swapOuts.length); k++) {
      const ins = swapIns.slice(0, k);
      const outs = new Set(swapOuts.slice(0, k).map((u) => u.id));
      const carriers = [...cp.carriers.filter((u) => !outs.has(u.id)), ...ins];
      const swapCost = swapOuts.slice(0, k).reduce((s, u, j) => s + Math.max(0, u.deals - ins[j].deals), 0);
      const swap = { carriers, swapCost, swaps: ins.map((u) => u.id) };
      const br = [...bridges, ...ins];
      const rawBonus = num(e.bondCountBonus?.[bondId]);
      const useHarmony = bond.isCore && e.hasOwnedMani && bondId !== cp.focus;
      let need;
      if (useHarmony && br.length === 0) {
        need = n - rawBonus <= 0 ? 0 : Math.max(1, n - rawBonus - 1);
      } else {
        need = Math.max(0, n - br.length - rawBonus - (useHarmony ? 1 : 0));
      }
      const isDeckZero = !!e.deckZeroSlots && bond?.countMode === 'BOARD_AND_DECK';
      const slotLimit = isDeckZero ? Math.max(slots, 3) : slots;
      if (need > slotLimit || need > pool.length) continue;
      reads.push(tierWorth(m, ps, e, cp, bondId, i + 1, br, pool.slice(0, need), swap));
      if (need) reads.push(tierWorth(m, ps, e, cp, bondId, i + 1, br, bySupply.slice(0, need), swap));
      if (need && byCheapest) reads.push(tierWorth(m, ps, e, cp, bondId, i + 1, br, byCheapest.slice(0, need), swap));
      // one more outsider: the next stack source, for a milestone the members alone do not reach (its slot counts)
      if (need + 1 <= slotLimit && need + 1 <= bySupply.length && supplyOf(bySupply[need]) > 0) {
        reads.push(tierWorth(m, ps, e, cp, bondId, i + 1, br, bySupply.slice(0, need + 1), swap));
      }
      // no more swaps once the tier needs no outsider
      if (!need) break;
    }
    if (reads.length) {
      const preferCheaperCommit = prtsDesignatedPolicy(m, ps).prefersCheaperEconomyCommit(m, ps);
      const betterRead = preferCheaperCommit
        ? (a, b) => {
          if (!b.late !== !a.late) return !b.late ? b : a;
          if (Math.abs(b.worth - a.worth) > 1e-9) return b.worth > a.worth ? b : a;
          return (b.parts?.commit ?? Infinity) < (a.parts?.commit ?? Infinity) ? b : a;
        }
        : (a, b) => (b.worth > a.worth ? b : a);
      out.options.push(reads.reduce(betterRead));
    }
  });
  out.options.sort((a, b) => (b.worth - a.worth) || (a.slots - b.slots) || (a.tier - b.tier));
  out.best = out.options[0] || null;
  return out;
}

/**
 * UV22, opportunity cost: for each option that takes outsider slots, a kind of benefit it buys that another live
 * candidate buys more of with outsiders, per slot (that candidate's option of the most benefit of the kind, less what it
 * gives of it with no outsider, × the share of its outsiders these slots stand for), is worth nothing: the slots would
 * buy the better one instead. An option whose outsiders fit the board's `slots` together with this one's is no
 * alternative: she can field both (UV23: Kazimierz with Raid and Resilient). Rewrites each option's worth and
 * `parts.displaced` ({ kind: by whom }) in place.
 */
function applyOpportunityCost(reads, slots = Infinity) {
  const alt = (k, me, mine) => {
    let best = 0;
    let by = null;
    for (const r of reads) {
      if (r.id === me) continue;
      const free = Math.max(0, ...r.options.filter((o) => o.slots === 0).map((o) => num(o.kinds[k])));
      for (const o of r.options) {
        if (!(o.slots > 0) || o.slots + mine <= slots) continue;
        const v = (num(o.kinds[k]) - free) * Math.min(1, mine / o.slots);
        if (v > best) {
          best = v;
          by = r.id;
        }
      }
    }
    return { best, by };
  };
  const cuts = [];
  for (const r of reads) {
    for (const o of r.options) {
      if (!(o.slots > 0)) continue;
      for (const [k, pts] of Object.entries(o.kinds)) {
        const a = alt(k, r.id, o.slots);
        if (a.best > pts) cuts.push({ o, k, pts, by: a.by });
      }
    }
  }
  // decided on the unchanged benefits first, then applied, so the order of the candidates does not matter
  for (const { o, k, pts, by } of cuts) {
    o.kinds[k] = 0;
    o.worth -= pts;
    o.benefit -= pts;
    o.parts.displaced = { ...(o.parts.displaced || {}), [k]: by };
  }
  for (const r of reads) {
    r.options.sort((a, b) => (b.worth - a.worth) || (a.slots - b.slots) || (a.tier - b.tier));
    r.best = r.options[0] || null;
  }
}

/**
 * UV25, the pivot margin: what moving away from last round's pick `id` throws away, in buy-score points: the funds
 * lost selling back the outsiders of it she owns (each owned copy's shop price less its sale price, data chess.json
 * `price` / `sellPrice`; gd.mergeCount copies for an elite) at POINTS_PER_FUND. 0 when she owns none of them: an
 * alliance she has not bought into yet is no reason to stay.
 */
function pivotMargin(env, ps, opt) {
  const gd = env.gd;
  let funds = 0;
  for (const id of opt?.members || []) {
    const base = gd.baseIdOf(id);
    if (!env.owned.has(base)) continue;
    const rec = gd.chess(base);
    const copies = typeof ps.countCopies === 'function' ? num(ps.countCopies(base)) : 1;
    funds += Math.max(0, num(rec?.price) - num(rec?.sellPrice, 1)) * copies;
  }
  return funds * POINTS_PER_FUND;
}

/**
 * Step 3 of the header: her second alliances for core `focus`, by worth. `ranked`: every live candidate's best
 * option, best first (ties in the data's alliance order); `picked`: the ids taken, each worth more than 0 at an option
 * whose outsiders fit the board slots left (data deployCap less the centerpiece's units and the slots earlier picks
 * took); `centerpiece`: the step 1 reading. `prev`: last round's picks (UV25: each keeps its place against a
 * challenger that beats it by less than its pivot margin).
 */
export function prtsSecondAlliances(m, ps, focus, { ctx = null, prev = [] } = {}) {
  const env = readingEnv(m, ps, ctx);
  const gd = env.gd;
  const cp = prtsCenterpiece(m, ps, focus, { env });
  let free = Math.max(0, env.deployCap - cp.carriers.length);
  const reads = [];
  for (const id of gd.bondIds || []) {
    const r = secondAllianceWorth(m, ps, cp, id, { env, slots: free });
    if (r.best) reads.push(r);
  }
  applyOpportunityCost(reads, free);
  // UV24: an anchor ranks an economy-only candidate after every combat candidate whose benefit reaches its carriers
  const anchorEcon = prtsPolicyForRole(env.role).defersEconBehindCombat()
    && reads.some((r) => !r.best.economy && r.best.worth > 0 && r.best.parts.damage + r.best.parts.link > 0);
  const late = (r) => (anchorEcon && r.best.economy ? 1 : 0);
  const keep = (r) => (prev.includes(r.id) ? pivotMargin(env, ps, r.best) : 0);
  reads.sort((a, b) => (late(a) - late(b)) || ((b.best.worth + keep(b)) - (a.best.worth + keep(a)))
    || (gd.bondIds.indexOf(a.id) - gd.bondIds.indexOf(b.id)));
  const maxUnactivatedDeck = prtsPolicyForRole(env.role).maxUnactivatedDeckSecondAlliances(m, ps);
  let unactivatedDeckPicked = 0;
  const picked = [];
  const chosen = [];
  for (const r of reads) {
    const opt = r.options.find((o) => o.worth > 0 && o.slots <= free);
    if (!opt) continue;
    const isUnactivatedDeck = gd.bond(r.id)?.countMode === 'BOARD_AND_DECK'
      && !ps.bonds?.[r.id]?.active;
    if (isUnactivatedDeck && unactivatedDeckPicked >= maxUnactivatedDeck) continue;
    picked.push(r.id);
    chosen.push(opt);
    if (isUnactivatedDeck) unactivatedDeckPicked++;
    free -= opt.slots;
  }
  const lateIds = reads.filter((r) => r.best?.late).map((r) => r.id);
  const paybackPreps = {};
  for (const r of reads) {
    if (r.best?.parts?.paybackPreps != null) {
      paybackPreps[r.id] = r.best.parts.paybackPreps;
    }
  }
  const readIds = new Set(reads.map((r) => r.id));
  for (const id of gd.bondIds || []) {
    if (readIds.has(id) || !isEconomyAlliance(id) || id === cp.focus
      || isBondBlocked(m, gd, id) || ps.bonds?.[id]?.active) continue;
    const th0 = gd.bond(id)?.thresholds?.[0] ?? 0;
    const ownedCount = env.ctx?.owned?.counts?.get(id) || 0;
    const missingCount = Math.max(0, th0 - ownedCount);
    const delayPreps = Math.min(env.preps, Math.ceil(missingCount / 2));
    const fallbackPayback = Math.max(0, env.preps - delayPreps);
    paybackPreps[id] = fallbackPayback;
    if (th0 > 0 && fallbackPayback <= 0) lateIds.push(id);
  }
  return {
    centerpiece: cp,
    ranked: reads.map((r) => r.best),
    picked,
    chosen,
    role: env.role,
    late: lateIds,
    paybackPreps,
  };
}

/**
 * One trace line of the reading (the theater's thoughts): the centerpiece she read and each second alliance's worth.
 */
export function secondAllianceTraceLine(gd, read) {
  const cp = read.centerpiece;
  const head = cp.carriers.slice(0, 2).map((u) => `${u.id} ${round2(u.deals)}`).join(', ');
  const s = cp.supply;
  let line = `core ${cp.focus || 'none'} t${cp.tier} L${Math.round(cp.layers)}: carry ${head || 'none'}`
    + ` (arts ${round2(cp.arts)}, skill ${round2(cp.skill)}, ranged ${round2(cp.ranged)});`
    + ` core gives atk +${round2(s.atkPct)}, aspd +${Math.round(s.aspd)}, x${round2(s.dmgMul)}`;
  const rows = read.ranked.slice(0, TRACE_ROWS).map((o) => {
    const mark = read.picked.includes(o.id) ? '*' : '';
    const rd = o.parts?.redeploys ? `, ${o.parts.redeploys} redeploys` : '';
    return `${mark}${o.id} ${round2(o.worth)} (t${o.tier}, ${o.slots} slot${o.slots === 1 ? '' : 's'}, L${Math.round(o.layers)}${rd})`;
  });
  if (rows.length) line += `; seconds ${rows.join(', ')}`;
  return line.slice(0, TRACE_MAX);
}
