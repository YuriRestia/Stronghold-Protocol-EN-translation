// server/match/botPrtsSecondAlliance.js — PRTS second ("add-on") alliances chosen by value (playbook UV19, with UV1,
// UV20 and UV21).
//
// The owner's rule (UV19, 2026-12-20): a second alliance is judged by one question, does its benefit matter for the core
// alliance's centerpiece and playstyle. Nobody refuses more benefit, so more than one second alliance is fine when each
// one's benefit lands; only a benefit the core cannot use is a mistake. For a stack alliance both halves count: a way to
// gain its stacks and a carrier who benefits (UV1). The players' pairings are a guideline, kept as a test fixture of
// preferred and pointless pairs (test/match/bot-prts-second-alliance.test.js), never as a list here.
//
// No alliance or operator is named in this file: every fact is read from the alliance table (botPrtsAllianceTable.js:
// who an effect reaches, its kind, value form and condition), data/bonds.json (bb numbers, thresholds, members),
// data/chess.json (position, skill SP cost) and the measured profile table (data/prts-unit-profiles.json through
// botPrtsUnitProfile.js prtsUnitRow: deals, damage split, casts, skill damage, statuses supplied).
//
// The reading, in three steps:
//   1. Centerpiece (prtsCenterpiece): the core alliance's members she can field (owned, or with copies left in the
//      pool), as many by measured deals as its highest threshold that fits her board; their damage kind (arts share, skill share, casts,
//      ranged / melee) and what the core alliance itself already gives them at its projected stacks (ATK +%, attack
//      speed points, damage multipliers, read at face value: a stacking buff at its data maximum), and the battle
//      events the core grows on.
//   2. Worth of each live candidate (secondAllianceWorth): per tier it can reach with the members she can field (the
//      core members it shares, "bridges", plus the fewest off-core members, owned first), its benefit to the
//      centerpiece (the carriers, bridges included) at its projected stacks: ATK and attack speed with diminishing returns over
//      what the core already gives of the same kind, multipliers as they are, the arts-taken debuff on the arts share,
//      SP on skill end on the skill share; an effect whose condition the board cannot meet (a milestone her stack
//      sources do not reach, a reposition, a timed effect) gives nothing. Plus the stacks it makes for the core (its
//      members' traits, an effect that adds stacks to active alliances), the funds an economy alliance pays on the
//      stacks she makes for it, and more of the core's own skill-start effect when it adds SP to core members. Less the
//      board slots its off-core members take: each costs what its deals fall short of the centerpiece's weakest unit.
//   3. Picks (prtsSecondAlliances): every candidate worth more than 0, best first, while its off-core members fit the
//      board slots the core leaves free (data deployCap).
//
// Not valued (the table writes them down; listed in the docs): the devour chain and other `valued: false` effects,
// timed effects on an event of the battle other than SP on skill end, DEF / RES ignore, HP, DEF and damage taken
// (survival is the needs reading's job), redeploys, revives, summons, control, true damage, price and refresh economy,
// obtain-trait repeats. A first-order reading: it ignores enemy DEF / RES and how skills scale.

import { allianceRow } from './botPrtsAllianceTable.js';
import { NEED_JOB_WORTH } from './botPrtsEconomy.js';
import { gdOf, isBondBlocked, ownedBandSummary, topBondThreshold } from './botPrtsMacro.js';
import {
  ownedSupplyMap,
  POINTS_PER_FUND,
  recurringSupply,
  stackFunds,
  SUPPLY_POINTS_CAP,
  SUPPLY_SHARED_W,
  SUPPLY_SOLE_W,
} from './botPrtsTraits.js';
import { prtsUnitRow } from './botPrtsUnitProfile.js';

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

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const round2 = (x) => Math.round(x * 100) / 100;

// ---- unit facts ----------------------------------------------------------------------------------------------------

/**
 * What the reading needs of one operator form for the coming round: its profile row's deals (jobs.deals), arts share
 * of its damage (split), skill share (skill damage per cast × casts over its damage in the row's window), casts, the
 * statuses it supplies, and from its record the skill's SP cost, position and alliances.
 */
function unitFacts(m, gd, id, owned) {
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
    arts: all > 0 ? num(split.arts) / all : 0,
    skill,
    casts: num(row?.casts),
    spCost: num(rec?.skill?.spCost),
    ranged: rec?.position === 'RANGED',
    melee: rec?.position === 'MELEE',
    elite: !!rec?.isGolden,
    supplies: row?.suppliesStatus || {},
    bonds: rec?.bonds || [],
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

/** Her owned operators by base: the piece id she holds (an elite form before a normal one). */
function ownedByBase(gd, ps) {
  const out = new Map();
  for (const p of ps.allChess?.() || []) {
    const base = gd.baseIdOf(p.id);
    if (!out.has(base) || gd.isGolden?.(p.id)) out.set(base, p.id);
  }
  return out;
}

/**
 * The members of `bondId` she can field: an owned base as the form she holds, else a normal form with copies in the
 * pool; no custom (自选) slot. Sorted owned first, then by deals, then by id (deterministic).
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
    const ownedId = env.owned.get(base);
    if (ownedId) out.push(unitFacts(m, gd, ownedId, true));
    else if (!rec.isGolden && (!env.pool || env.pool.has(base))) out.push(unitFacts(m, gd, id, false));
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

// ---- stacks she can make -------------------------------------------------------------------------------------------

/**
 * A context in which `bondId` reads as lit for every operator (the trait reader's activeOrLit: no base owned, the
 * member count one short of the alliance's top threshold), so recurringSupply reads what a source would supply once
 * she plays the alliance.
 */
function litContext(gd, ctx, bondId) {
  const counts = new Map(ctx.owned?.counts || []);
  counts.set(bondId, Math.max(num(counts.get(bondId)), topBondThreshold(gd, bondId)));
  return { gd, owned: { bases: new Set(), counts } };
}

/**
 * Stacks of `bondId` per prep from the sources she owns (ownedSupplyMap) and the operators in `extra` she does not
 * own (their recurringSupply with the alliance lit), and the stacks she fights at on average through the preps left:
 * her stacks now plus that rate over half of them, at most the cap.
 */
function projectedStacks(m, ps, env, bondId, extra = []) {
  const gd = env.gd;
  let perPrep = 0;
  for (const n of ownedSupplyMap(m, ps, env.ctx).get(bondId)?.values() || []) perPrep += num(n);
  const lit = extra.some((u) => !u.owned) ? litContext(gd, env.ctx, bondId) : null;
  for (const u of extra) {
    if (u.owned || !u.rec) continue;
    perPrep += num(recurringSupply(m, ps, lit, u.rec).get(bondId));
  }
  const now = num(ps.layers?.[bondId]);
  return { perPrep, layers: Math.min(LAYER_CAP, now + perPrep * env.preps / 2) };
}

// ---- the centerpiece -----------------------------------------------------------------------------------------------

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
    // core.js:705-716: each deploy adds bb.base up to cap + per · L; the battle's initial deploys fill the board
    if (c.type === 'perDeploy') {
      v = Math.min(num(bb[e.params.cap]) + num(bb[e.params.capPerStack]) * layers, deployCap * num(bb[e.base]));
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

/** The shared reading state of one seat and round. */
function readingEnv(m, ps, ctx) {
  const gd = ctx?.gd || gdOf(m, ps);
  const env = {
    gd,
    ctx: ctx?.gd ? ctx : { gd, owned: ctx?.owned || ownedBandSummary(m, ps) },
    owned: ownedByBase(gd, ps),
    pool: poolBases(m, gd),
    preps: Math.max(0, num(gd.bossRound) - num(m?.round, 1)),
    deployCap: num(gd.deployCap, 8) + num(ps.deployCapBonus),
  };
  if (!env.ctx.owned) env.ctx.owned = ownedBandSummary(m, ps);
  return env;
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
  let tier = 0;
  let layers = 0;
  if (focus && gd.bond(focus) && !isBondBlocked(m, gd, focus)) {
    const all = fieldableMembers(m, gd, e, focus);
    // the highest threshold of the core that fits her board (a top threshold above the board size is not played)
    const fits = (gd.bond(focus).thresholds || []).filter((t) => t <= e.deployCap);
    const top = fits.length ? fits[fits.length - 1] : e.deployCap;
    carriers = all.slice().sort((a, b) => (b.deals - a.deals) || (b.owned - a.owned) || (a.id < b.id ? -1 : 1))
      .slice(0, top);
    tier = tierAt(gd.bond(focus), carriers.length);
    layers = projectedStacks(m, ps, e, focus, carriers).layers;
  } else {
    carriers = [...e.owned.values()].map((id) => unitFacts(m, gd, id, true))
      .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1)).slice(0, e.deployCap);
  }
  const supply = focus ? coreSupply(gd, focus, tier, layers, e.deployCap, carriers)
    : { atkPct: 0, aspd: 0, dmgMul: 1, events: [] };
  const deals = carriers.reduce((s, u) => s + u.deals, 0);
  const share = (f) => (deals > 0 ? carriers.reduce((s, u) => s + u.deals * f(u), 0) / deals : 0);
  return {
    focus: focus || null,
    carriers,
    tier,
    layers,
    supply,
    deals,
    arts: share((u) => u.arts),
    skill: share((u) => u.skill),
    ranged: share((u) => (u.ranged ? 1 : 0)),
    // the deals of the weakest unit she would field: what a slot an off-core member takes would hold otherwise
    slotWorth: carriers.length ? Math.min(...carriers.map((u) => u.deals)) : 0,
  };
}

// ---- one candidate's worth -----------------------------------------------------------------------------------------

/** Conditions an effect may hold under on a board read at buy time; any other gives nothing here. */
function effectCover(c, x) {
  switch (c.type) {
    case 'none':
    case 'perDeploy':
      return 1;
    case 'milestone':
      return x.layers >= num(x.bb[c.param], Infinity) ? 1 : 0;
    case 'targetStatus':
      return x.units.some((u) => (c.statuses || []).some((s) => num(u.supplies[s]) > 0)) ? 1 : 0;
    case 'carriesItem':
      return x.itemShare;
    case 'memberArtsHit':
      return x.members.some((u) => u.arts > 0) ? 1 : 0;
    // SP on skill end: its rate is read from the receiver's skill share and SP cost below
    case 'onEvent':
      return x.spEvents.includes(c.event) ? 1 : 0;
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
 * skill end (chance × SP) as the extra casts it buys on its skill share (SP cost / (SP cost − chance × SP) − 1).
 */
function kindGain(e, v, u, x) {
  const core = u.bonds.includes(x.focus) ? x.supply : null;
  if (e.kind === 'atk' && e.form === 'pct') return v / (1 + (core ? core.atkPct : 0));
  if (e.kind === 'aspd' && e.form === 'points') return v / (ASPD_BASE + (core ? core.aspd : 0));
  if (e.kind === 'dmgMul' && e.form === 'mul') return Math.max(0, v - 1);
  if (e.kind === 'artsTaken' && e.form === 'mul') return u.arts * Math.max(0, v - 1);
  if (e.kind === 'sp' && e.form === 'prob') return u.skill * spExtra(Math.min(1, v), num(x.bb[e.params?.sp]), u.spCost);
  return 0;
}

/** Extra casts a chance `p` of `sp` SP on each skill end buys a skill of SP cost `cost` (at most double). */
function spExtra(p, sp, cost) {
  if (!(cost > 0) || !(p * sp > 0)) return 0;
  return Math.min(1, cost / Math.max(1, cost - p * sp) - 1);
}

/** The worth of candidate `bondId` at tier `tier` with `members` (bridges + off-core) on the board. */
function tierWorth(m, ps, env, cp, bondId, tier, bridges, off) {
  const gd = env.gd;
  const bond = gd.bond(bondId);
  const row = allianceRow(bondId);
  const bb = bond.bb || {};
  const members = [...bridges, ...off];
  const units = [...cp.carriers, ...off];
  const stacks = projectedStacks(m, ps, env, bondId, off);
  const items = (ps.allChess?.() || []).reduce((s, p) => s + (p.items || []).length, 0)
    + [...(ps.hand || []), ...(ps.temp || [])].filter((p) => p?.kind === 'item').length;
  const x = {
    bondId,
    focus: cp.focus,
    supply: cp.supply,
    bb,
    layers: stacks.layers,
    units,
    members,
    itemShare: Math.min(1, items / Math.max(1, members.length)),
    spEvents: ['memberSkillEnd', 'skillEnd'],
  };
  const parts = { damage: 0, link: 0, stacks: 0, econ: 0, cost: 0 };
  // what the alliance gives each off-core member: part of that member's own worth (the cost side), not of the benefit
  const ownGain = new Map(off.map((u) => [u.id, 0]));
  let coreSp = 0;
  for (const e of row.effects) {
    if (!e.valued || e.tier > tier) continue;
    const v = valueAt(bb, e, stacks.layers);
    if (e.kind === 'stacks' && e.reach === 'activeAlliances' && cp.focus) {
      // stacks added to every active alliance each prep (its tier 2 value from its upper field): the core's share
      const per = tier >= 2 && e.params?.upper ? num(bb[e.params.upper]) : num(v);
      parts.stacks += corePoints(m, ps, env, cp, per);
      continue;
    }
    if (e.kind === 'funds' && e.reach === 'economy' && e.params?.every) {
      // an economy payout of bb[base] funds per bb[every] stacks, on the stacks she makes for it
      const every = num(bb[e.params.every]);
      if (every > 0) parts.econ += stacks.perPrep * env.preps * (num(v) / every) * POINTS_PER_FUND;
      continue;
    }
    if (v == null) continue;
    const c = e.condition || { type: 'none' };
    for (const u of units) {
      const g = effectReach(e, u, x) * effectCover(c, x) * kindGain(e, v, u, x);
      if (!(g > 0)) continue;
      if (ownGain.has(u.id)) {
        ownGain.set(u.id, ownGain.get(u.id) + g);
        continue;
      }
      parts.damage += u.deals * g;
      if (e.kind === 'sp' && u.bonds.includes(cp.focus)) coreSp += u.casts * g / Math.max(u.skill, 1e-9);
    }
  }
  // more casts of core members raise the core's own skill-start effect in proportion (its share of their damage)
  if (coreSp > 0 && cp.supply.events.includes('memberSkillStart')) {
    const casts = cp.carriers.reduce((s, u) => s + u.casts, 0);
    const coreShare = 1 - 1 / ((1 + cp.supply.atkPct) * ((ASPD_BASE + cp.supply.aspd) / ASPD_BASE) * cp.supply.dmgMul);
    if (casts > 0) parts.link = cp.deals * coreShare * (coreSp / casts);
  }
  // the stacks its off-core members' own traits make for the core alliance (UV1: a way to gain stacks)
  if (cp.focus) {
    const lit = litContext(gd, env.ctx, cp.focus);
    for (const u of off) {
      const per = num(recurringSupply(m, ps, u.owned ? env.ctx : lit, u.rec).get(cp.focus));
      if (per > 0) parts.stacks += Math.min(SUPPLY_POINTS_CAP, corePoints(m, ps, env, cp, per));
    }
  }
  // a slot an off-core member takes costs what its own worth there (its deals with what this alliance gives it) falls
  // short of the weakest unit she would field in it; a stronger member costs nothing, but is no benefit of the alliance
  for (const u of off) parts.cost += Math.max(0, cp.slotWorth - u.deals * (1 + ownGain.get(u.id)));
  const benefit = (parts.damage + parts.link) * NEED_JOB_WORTH + parts.stacks + parts.econ;
  const worth = benefit - parts.cost * NEED_JOB_WORTH;
  return {
    id: bondId,
    tier,
    worth,
    benefit,
    layers: stacks.layers,
    perPrep: stacks.perPrep,
    bridges: bridges.map((u) => u.id),
    members: off.map((u) => u.id),
    slots: off.length,
    parts,
  };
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
 * needs reading's NEED_JOB_WORTH, funds × POINTS_PER_FUND), per tier it can reach within `slots` off-core board
 * slots: `options` best first ({ id, tier, worth, benefit, layers, perPrep, bridges, members, slots, parts }), `best`
 * the first, null for an alliance that is not live (blocked, no table row, no member she can field) or cannot reach
 * its first threshold. Off-core members: the ones she owns first, then two readings of the pool (the best by deals,
 * and the best stack sources of the alliance first), the better kept.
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
  const bridges = cp.carriers.filter((u) => u.bonds.includes(bondId));
  const pool = fieldableMembers(m, gd, e, bondId).filter((u) => !coreBases.has(u.base)
    && !cp.carriers.some((c) => c.base === u.base));
  const lit = litContext(gd, e.ctx, bondId);
  const supplyOf = (u) => num(recurringSupply(m, ps, u.owned ? e.ctx : lit, u.rec).get(bondId));
  const bySupply = pool.slice().sort((a, b) => (b.owned - a.owned) || (supplyOf(b) - supplyOf(a))
    || (b.deals - a.deals) || (a.id < b.id ? -1 : 1));
  (bond.thresholds || []).forEach((n, i) => {
    const need = Math.max(0, n - bridges.length);
    if (need > slots || need > pool.length) return;
    const a = tierWorth(m, ps, e, cp, bondId, i + 1, bridges, pool.slice(0, need));
    const b = need ? tierWorth(m, ps, e, cp, bondId, i + 1, bridges, bySupply.slice(0, need)) : a;
    out.options.push(b.worth > a.worth ? b : a);
  });
  out.options.sort((a, b) => (b.worth - a.worth) || (a.slots - b.slots) || (a.tier - b.tier));
  out.best = out.options[0] || null;
  return out;
}

/**
 * Step 3 of the header: her second alliances for core `focus`, by worth. `ranked`: every live candidate's best
 * option, best first (ties in the data's alliance order); `picked`: the ids taken, each worth more than 0 at an option
 * whose off-core members fit the board slots left (data deployCap less the centerpiece's units and the slots earlier
 * picks took); `centerpiece`: the step 1 reading.
 */
export function prtsSecondAlliances(m, ps, focus, { ctx = null } = {}) {
  const env = readingEnv(m, ps, ctx);
  const gd = env.gd;
  const cp = prtsCenterpiece(m, ps, focus, { env });
  let free = Math.max(0, env.deployCap - cp.carriers.length);
  const reads = [];
  for (const id of gd.bondIds || []) {
    const r = secondAllianceWorth(m, ps, cp, id, { env, slots: free });
    if (r.best) reads.push(r);
  }
  reads.sort((a, b) => (b.best.worth - a.best.worth) || (gd.bondIds.indexOf(a.id) - gd.bondIds.indexOf(b.id)));
  const picked = [];
  const chosen = [];
  for (const r of reads) {
    const opt = r.options.find((o) => o.worth > 0 && o.slots <= free);
    if (!opt) continue;
    picked.push(r.id);
    chosen.push(opt);
    free -= opt.slots;
  }
  return { centerpiece: cp, ranked: reads.map((r) => r.best), picked, chosen };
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
    return `${mark}${o.id} ${round2(o.worth)} (t${o.tier}, ${o.slots} slot${o.slots === 1 ? '' : 's'}, L${Math.round(o.layers)})`;
  });
  if (rows.length) line += `; seconds ${rows.join(', ')}`;
  return line.slice(0, TRACE_MAX);
}
