// server/match/botPrtsDraft.js — what each strategy is worth under this match's bans (the strategy draft and the
// hyper ranking of botPrtsRoles.js prtsTeamRoles). Public state only: the drawn bans (m.disabledBonds, shown in the
// briefing before the draft, match/views.js disabledBonds / drawnDisabledBonds), the mode's static bans and the data.
// Pure ESM (browser Worker safe): no Math.random, no Node built-ins.
import { SharedPool } from './pool.js';
import { ENGINE_BONDS, ENGINE_BRIDGE_BONUS } from './botPrtsEngine.js';
import { prtsPolicyForRole } from './botPrtsPolicy.js';
import { isBondBlockedSimple } from './botPrtsRoles.js';
import {
  POINTS_PER_FUND,
  bandRetriggers,
  engineBuyValue,
  engineReachRounds,
  retriggerTable,
} from './botPrtsTraits.js';

// Bot tuning (the owner, 2026-12-19: "a lot of the strategies are kind of tailor made for a faction ... a lot of the
// times, but not always"): the human prior of each strategy's alliances, the focus alliance at round 13 of the top-10%
// teams' seats holding it, hyper and anchor seats added [src: I:/ClaudeCrew/work/lead-prts/roles/roles-out.md §2,
// top-10% teams, 43 teams; `seats` from §1]. Only the three most common focuses of each group are listed there; the
// seats not listed count as no alliance. A strategy not listed has no prior.
export const BAND_FOCUS_PRIOR = Object.freeze({
  band_lisa: Object.freeze({ seats: 22, focus: { kazimierzShip: 9, siracusaShip: 4, yanShip: 3, swiftShip: 1, kjeragShip: 1 } }),
  band_jesica: Object.freeze({ seats: 19, focus: { kjeragShip: 10, yanShip: 3, indomShip: 2, sargonShip: 1, preciShip: 1 } }),
  band_duyaoy: Object.freeze({ seats: 15, focus: { yanShip: 12, arcaneShip: 3 } }),
  band_mlyss: Object.freeze({ seats: 13, focus: { lateranoShip: 4, kjeragShip: 3, arcaneShip: 2, sargonShip: 1, yanShip: 1 } }),
  band_justin: Object.freeze({ seats: 12, focus: { arcaneShip: 2, victoriaShip: 2, kjeragShip: 1, sargonShip: 1, egirShip: 1 } }),
  band_cannot: Object.freeze({ seats: 12, focus: { arcaneShip: 3, yanShip: 2, kjeragShip: 2, swiftShip: 2, sargonShip: 1 } }),
  band_paganini: Object.freeze({ seats: 10, focus: { lateranoShip: 7, kjeragShip: 1, skillfulShip: 1, victoriaShip: 1 } }),
  band_damaztic: Object.freeze({ seats: 7, focus: { victoriaShip: 4, lateranoShip: 1, skillfulShip: 1 } }),
  band_chiave: Object.freeze({ seats: 6, focus: { siracusaShip: 6 } }),
  band_emperor: Object.freeze({ seats: 5, focus: { kazimierzShip: 3, indomShip: 1, raidShip: 1 } }),
});

// Bot tuning: the shrinkage of the prior, PRIOR_SHRINK_SEATS pseudo-seats with no alliance added to every strategy's
// seats (the source's §4 counts a strategy's role only from 4 seats up), so a small sample weighs little. Each alliance
// the strategy's own effect names (layer 1, the data) adds DATA_LINK_SEATS pseudo-seats on that alliance.
export const PRIOR_SHRINK_SEATS = 4;
export const DATA_LINK_SEATS = 4;

// Bot tuning: the share of a strategy's worth its effect carries (the rest is the alliance part above). No source; the
// two parts weigh the same until a sweep says otherwise.
export const EFFECT_SHARE = 0.5;

// A part of the worth that moves less than this is not listed in the reason (rounding noise of the copy weights).
const SHOWN_CHANGE = 0.005;

const WORTH_CACHE = new WeakMap();

function bandSource(gd, bandId) {
  const band = bandId ? gd.band(bandId) : null;
  if (!band) return null;
  return (band.effectRef && gd.band(band.effectRef)) || band;
}

/** The bans of this match as a sorted list: the drawn ones (m.disabledBonds) plus the mode's static ones. */
function banList(m, gd) {
  const drawn = m?.disabledBonds instanceof Set ? [...m.disabledBonds] : (Array.isArray(m?.disabledBonds) ? m.disabledBonds : []);
  return [...new Set([...drawn, ...(gd.modeInactiveBonds || [])])].sort();
}

/** The chess a ban set removes from the pool: every bond of it off (pool.js drawDisabledBonds). */
function bannedChessOf(gd, off) {
  const out = [];
  for (const id of gd.visibleChess || []) {
    const bonds = gd.chess(id)?.bonds || [];
    if (bonds.length > 0 && bonds.every((b) => off.has(b))) out.push(id);
  }
  return out;
}

/** A view of the match at the draft: round 0, this pool, these drawn bans (the rest read from the match). */
function draftView(m, pool, drawn) {
  return Object.create(m, {
    round: { value: 0 },
    pool: { value: pool },
    disabledBonds: { value: drawn },
  });
}

/** An empty early seat holding `bandId` (shop level 1, no funds, no pieces), the same for every seat. */
function emptySeat(gd, bandId) {
  return {
    gd,
    bandId,
    alive: true,
    lp: gd.startLp?.(bandId) ?? 0,
    funds: 0,
    shop: { level: 1, upgradePrice: gd.upgradeBase?.(1) ?? 0, slots: [], frozen: false, freeRefreshes: 0 },
    board: new Map(),
    hand: [],
    temp: [],
    bonds: {},
    layers: {},
    stats: { buys: 0 },
    counters: {},
    effects: [],
    allChess: () => [],
  };
}

/** The alliances the strategy's effect names (bbStr.bond / bond_id) and the bonds of its chess-grant pools. */
function effectLinks(gd, bandId) {
  const src = bandSource(gd, bandId);
  const named = new Set(typeof gd.bandBondIds === 'function' ? gd.bandBondIds(bandId) : []);
  const poolBonds = new Set();
  for (const b of src?.buffs || []) {
    const s = b?.bbStr || {};
    if (typeof s.bond === 'string') named.add(s.bond);
    if (typeof s.bond_id === 'string') named.add(s.bond_id);
    const pool = typeof s.pool === 'string' ? gd.choices?.pools?.[s.pool] : null;
    if (pool?.kind === 'chess' && typeof pool.bond === 'string') poolBonds.add(pool.bond);
  }
  // a pool's alliance filter is valued by what the pool still gives (grantOutcome), not as a need
  for (const b of poolBonds) named.delete(b);
  return { named: [...named].sort(), poolBonds: [...poolBonds].sort() };
}

/**
 * The chance the draft-time draw bans alliance `b` (pool.js drawDisabledBonds: a uniform sample of gd.bans(difficulty)
 * core and add-on alliances among the eligible ones, weight > 0 and not off in the mode); 1 for a mode-off alliance.
 */
function banChance(gd, b, staticOff) {
  if (staticOff.has(b)) return 1;
  const bond = gd.bond(b);
  if (!bond || !(Number(bond.weight) > 0)) return 0;
  const { core, addon } = gd.bans(gd.difficulty);
  const eligible = gd.bondIds.filter((x) => Number(gd.bond(x)?.weight) > 0 && !staticOff.has(x));
  const pool = eligible.filter((x) => !!gd.bond(x).isCore === !!bond.isCore);
  return pool.length ? Math.min(1, (bond.isCore ? core : addon) / pool.length) : 0;
}

/**
 * Layer 2: the share of the strategy's alliance weight (human prior + the alliances its effect names) the bans leave,
 * over the share an ordinary draw of this difficulty leaves on average (every match bans some alliances), at most 1: a
 * draw that hits the strategy's alliances harder than usual lowers it, one that spares them leaves it at 1.
 */
function allianceSurvival(gd, bandId, off, staticOff) {
  const src = bandSource(gd, bandId);
  const prior = BAND_FOCUS_PRIOR[src?.bandId] || BAND_FOCUS_PRIOR[bandId] || null;
  const { named, poolBonds } = effectLinks(gd, bandId);
  const counts = new Map(Object.entries(prior?.focus || {}));
  let total = (prior?.seats || 0) + PRIOR_SHRINK_SEATS;
  for (const b of [...named, ...poolBonds]) {
    counts.set(b, (counts.get(b) || 0) + DATA_LINK_SEATS);
    total += DATA_LINK_SEATS;
  }
  if (!counts.size) return { share: 1, raw: 1, lost: [] };
  let lostW = 0;
  let expectedW = 0;
  const lost = [];
  for (const [b, n] of counts) {
    expectedW += n * banChance(gd, b, staticOff);
    if (!off.has(b)) continue;
    lostW += n;
    lost.push(b);
  }
  const raw = Math.max(0, 1 - lostW / total);
  const expected = Math.max(0, 1 - expectedW / total);
  const share = expected > 0 ? Math.min(1, raw / expected) : 1;
  return { share, raw, lost: share < 1 ? lost.sort() : [] };
}

/** Chess a pool spec can give from `pool` with their copy weights (match/spDraft.js rollPool, the shared-pool rule). */
function poolOutcomes(gd, spec, pool) {
  const free = (id) => !!gd.chess(id) && (!pool.has(gd.baseIdOf(id)) || pool.left(gd.baseIdOf(id)) > 0);
  if (Array.isArray(spec.weighted) && spec.weighted.length) {
    return spec.weighted.filter((x) => Array.isArray(x) && free(x[0])).map(([id, w]) => [id, Number(w) || 0]);
  }
  if (Array.isArray(spec.items) && spec.items.length) return spec.items.filter(free).map((id) => [id, 1]);
  const minTier = Number.isInteger(spec.minTier) ? spec.minTier : 1;
  // a 'shopLevel' cap is read at the draft as the top tier (the shop level is not known yet)
  const maxTier = Number.isInteger(spec.maxTier) ? spec.maxTier : 6;
  const out = [];
  for (const [id, e] of pool.entries) {
    if (!(e.left > 0)) continue;
    if (Number.isInteger(spec.tier) ? e.tier !== spec.tier : (e.tier < minTier || e.tier > maxTier)) continue;
    if (typeof spec.bond === 'string' && !(gd.chess(id)?.bonds || []).includes(spec.bond)) continue;
    out.push([id, e.left]);
  }
  return out;
}

/**
 * Funds one granted chess is worth: its shop price per copy it stands for (an elite: mergeCount copies), plus for a
 * hyper seat its engine-bridge bonus (botPrtsEngine.js ENGINE_BRIDGE_BONUS, in buy-score points) while one of its
 * economy alliances (ENGINE_BONDS) is not banned.
 */
function grantWorth(gd, id, golden, role, off) {
  const base = gd.baseIdOf(id);
  const rec = gd.chess(base);
  if (!rec) return 0;
  const copies = golden ? (gd.mergeCount(base) || 3) : 1;
  let v = (gd.chessPrice(base) || 0) * copies;
  v += prtsPolicyForRole(role).grantWorthEngineBonus({
    hasUnblockedEngineBond: (rec.bonds || []).some((b) => ENGINE_BONDS.includes(b) && !off.has(b)),
    bonusPoints: ENGINE_BRIDGE_BONUS[base] || 0,
    pointsPerFund: POINTS_PER_FUND,
  });
  return v;
}

/** The outcome distribution and expected worth of one chess-pool grant under `pool`. */
function grantOutcome(gd, spec, pool, role, off) {
  const outs = poolOutcomes(gd, spec, pool);
  const total = outs.reduce((s, [, w]) => s + w, 0);
  if (!(total > 0)) return { expected: 0, outcomes: [] };
  let expected = 0;
  const outcomes = [];
  for (const [id, w] of outs) {
    const p = w / total;
    expected += p * grantWorth(gd, id, !!spec.golden, role, off);
    outcomes.push({ id, p });
  }
  outcomes.sort((a, b) => b.p - a.p || (a.id < b.id ? -1 : 1));
  return { expected, outcomes };
}

/**
 * The engine stream a re-trigger strategy can run from an empty early seat: each round until the boss round, the
 * per-round worth (engineBuyValue's engine over the rounds) of the best when-obtained operator `pool` holds that her
 * reachability rule (engineReachRounds) has reached by then; an earlier cheap engine and a later strong one both count.
 * { v: funds, used: the operators the stream takes, best: the one it takes most funds from }.
 */
function engineStream(m, gd, bandId, pool, drawn) {
  const mv = draftView(m, pool, drawn);
  const ps = emptySeat(gd, bandId);
  const ctx = { gd };
  const rounds = Math.max(1, gd.bossRound - mv.round);
  const ops = [];
  for (const id of retriggerTable(gd).obtain) {
    if (!(pool.left(gd.baseIdOf(id)) > 0)) continue;
    const full = engineBuyValue(mv, ps, ctx, id).engine;
    if (full > 0) ops.push({ id, per: full / rounds, reach: engineReachRounds(mv, ps, gd, id) });
  }
  let v = 0;
  const from = new Map();
  for (let k = 0; k < rounds; k++) {
    let top = null;
    for (const o of ops) {
      if (o.reach > k) continue;
      if (!top || o.per > top.per || (o.per === top.per && o.id < top.id)) top = o;
    }
    if (!top) continue;
    v += top.per;
    from.set(top.id, (from.get(top.id) || 0) + top.per);
  }
  const used = [...from.keys()].sort();
  const best = [...from].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
  return { v, used, best };
}

function fmt(x) {
  return Math.round(x * 100) / 100;
}

/**
 * The worth of strategy `bandId` in this match relative to the same strategy with no drawn bans, for a seat of `role`
 * ('hyper' or 'anchor'): { factor, effect, alliance, parts: [...], reason }.
 * - effect (layer 1, the data): 0 when an alliance the effect needs is banned (a buff that names it, bbStr.bond /
 *   bond_id or gd.bandBondIds; such a strategy is not drafted); per chess-pool grant the expected worth of what the pool
 *   still gives over what it gives unbanned (a ban that leaves one strong operator raises it; an empty pool is 0, the
 *   game then grants nothing: spDraft.js rollPool returns null); a fixed grant banned with its alliances (all bonds of an
 *   operator, an item's requiresBondId / giveBondId) is 0; a re-trigger strategy (bandRetriggers) the best available
 *   engine operator's worth over the best unbanned one's. The buffs average.
 * - alliance (layer 2): allianceSurvival.
 * factor = 0 when the effect is 0, else EFFECT_SHARE × effect + (1 − EFFECT_SHARE) × alliance. Memoised per data, bans,
 * room scale, strategy and role; every seat computes the same.
 */
export function prtsBandWorth(m, gd, bandId, role = 'hyper') {
  if (!gd || !bandId) return { factor: 1, effect: 1, alliance: 1, parts: [], reason: '' };
  const bans = banList(m, gd);
  const scale = m?.roomScale ?? 1;
  const key = `${bans.join(',')}|${scale}|${bandId}|${role}`;
  let memo = WORTH_CACHE.get(gd);
  if (!memo) WORTH_CACHE.set(gd, memo = new Map());
  if (memo.has(key)) return memo.get(key);

  const off = new Set(bans);
  const staticOff = new Set(gd.modeInactiveBonds || []);
  const drawn = bans.filter((b) => !staticOff.has(b));
  const pools = poolsFor(gd, off, staticOff, scale, bans);
  const src = bandSource(gd, bandId);
  const parts = [];
  const { named } = effectLinks(gd, bandId);
  const needs = named.filter((b) => isBondBlockedSimple({ disabledBonds: drawn }, gd, b));
  let effect;
  if (needs.length) {
    effect = 0;
    parts.push({ kind: 'needs', bonds: needs });
  } else {
    const factors = [];
    const retrigger = new Set(bandRetriggers(gd, bandId).filter((r) => r.fires === 'obtain').map((r) => r.key));
    for (const b of src?.buffs || []) {
      const s = b?.bbStr || {};
      const spec = typeof s.pool === 'string' ? gd.choices?.pools?.[s.pool] : null;
      if (retrigger.has(b?.key)) {
        const now = engineStream(m, gd, bandId, pools.match, drawn);
        const ref = engineStream(m, gd, bandId, pools.ref, []);
        const f = ref.v > 0 ? now.v / ref.v : 1;
        factors.push(f);
        const lostOps = ref.used.filter((id) => pools.banned.has(gd.baseIdOf(id)));
        if (Math.abs(f - 1) > SHOWN_CHANGE) parts.push({ kind: 'engine', factor: f, lost: lostOps, best: now.best });
      } else if (spec?.kind === 'chess') {
        const now = grantOutcome(gd, spec, pools.match, role, off);
        const ref = grantOutcome(gd, spec, pools.ref, role, staticOff);
        const f = ref.expected > 0 ? now.expected / ref.expected : 1;
        factors.push(f);
        if (Math.abs(f - 1) > SHOWN_CHANGE) parts.push({ kind: 'grant', pool: s.pool, factor: f, outcomes: now.outcomes });
      } else if (typeof s.chess === 'string' && gd.chess(s.chess) && s.type === 'char') {
        const gone = pools.banned.has(gd.baseIdOf(s.chess));
        factors.push(gone ? 0 : 1);
        if (gone) parts.push({ kind: 'grantBanned', id: s.chess });
      } else if (typeof s.chess === 'string') {
        const item = gd.item?.(s.chess);
        const gone = !!item && [item.requiresBondId, item.giveBondId].some((x) => x && off.has(x));
        factors.push(gone ? 0 : 1);
        if (gone) parts.push({ kind: 'grantBanned', id: s.chess });
      } else {
        factors.push(1);
      }
    }
    effect =factors.length ? factors.reduce((s, x) => s + x, 0) / factors.length : 1;
  }
  const al = allianceSurvival(gd, bandId, off, staticOff);
  if (al.lost.length) parts.push({ kind: 'alliance', share: al.share, bonds: al.lost });
  const factor = effect === 0 ? 0 : EFFECT_SHARE * effect + (1 - EFFECT_SHARE) * al.share;
  const out = { factor, effect, alliance: al.share, parts, reason: describe(gd, parts) };
  if (memo.size > 4096) memo.clear();
  memo.set(key, out);
  return out;
}

const POOL_CACHE = new WeakMap();

/** The match's pool at the draft (its bans) and the reference pool (the mode's static bans only), memoised. */
function poolsFor(gd, off, staticOff, scale, bans) {
  let memo = POOL_CACHE.get(gd);
  if (!memo) POOL_CACHE.set(gd, memo = new Map());
  const key = `${bans.join(',')}|${scale}`;
  if (memo.has(key)) return memo.get(key);
  const bannedNow = bannedChessOf(gd, off);
  const out = {
    match: new SharedPool(gd, { banned: bannedNow, scale }),
    ref: new SharedPool(gd, { banned: bannedChessOf(gd, staticOff), scale }),
    banned: new Set(bannedNow),
  };
  if (memo.size > 64) memo.clear();
  memo.set(key, out);
  return out;
}

function describe(gd, parts) {
  const bits = [];
  for (const p of parts) {
    if (p.kind === 'needs') bits.push(`effect needs ${p.bonds.join(', ')}`);
    else if (p.kind === 'engine') {
      bits.push(p.lost.length
        ? `engine operator ${p.lost.join(', ')} banned, engine x${fmt(p.factor)} (now ${p.best || 'none'})`
        : `engine x${fmt(p.factor)}`);
    } else if (p.kind === 'grant') {
      const top = p.outcomes.slice(0, 3).map((o) => `${o.id} ${Math.round(o.p * 100)}%`).join(', ');
      bits.push(`${p.pool} x${fmt(p.factor)}${top ? ` (${top})` : ' (empty)'}`);
    } else if (p.kind === 'grantBanned') bits.push(`grant ${p.id} banned`);
    else if (p.kind === 'alliance') {
      bits.push(`alliances ${p.bonds.join(', ')} banned, ${Math.round(p.share * 100)}% of the usual link left`);
    }
  }
  return bits.join('; ');
}

/** prtsBandWorth's factor (a shorthand for botPrtsRoles.js prtsTeamRoles' bandFactor option). */
export function prtsBandFactor(m, gd, bandId, role = 'hyper') {
  return prtsBandWorth(m, gd, bandId, role).factor;
}
