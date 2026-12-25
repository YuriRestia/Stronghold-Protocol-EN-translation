// server/match/botPrtsStackProjection.js — PRTS projects an alliance's stacks to the boss round (playbook UV29).
//
// The owner's reading (2026-12-20): "most alliances are valued by the potential stacks they have by the boss round,
// it's like an investment." So an alliance is read at the stacks it will hold battle by battle until the boss round,
// not at the stacks she holds now plus a flat average of her sources.
//
// The projection walks the preps left (round now … the boss round, gamedata bossRound): each prep adds what her
// sources make before its battle (prep start / prep end traits, obtain traits on the copies she obtains, an
// alliance-wide gain of an active alliance), each battle before the boss round adds what her fielded sources make in
// battle (the trait reader's measured or default gains, plus any stacks the caller measured per battle, e.g. a
// redeploy's). The stacks entering each battle are recorded, the boss round's last.
//
// Sources, all read from the data and the seat (no operator or alliance is named here):
//   - the operators she holds (botPrtsTraits.js recurringSupply: board traits only for a fielded one);
//   - the lineup the caller reads (the members she must buy anyway to field the alliance, read as fielded from this
//     prep, the premise of the option being read);
//   - their elite forms: a normal form's extra supply as an elite (gd.goldenIdOf) from the prep she has seen the copies
//     its merge still needs (gd.mergeCount less the copies held), at the shop odds she already models (one shop roll a
//     prep plus her own refresh rate this match, botPrtsTraits.js shopRollChance at her shop level, prtsLevelRounds for
//     levels to come);
//   - obtain traits (garrisons/meta.js SERVER_GAIN) on the copies she still obtains of the units above, at the same
//     odds, times the seat's obtain repeat (botPrtsTraits.js obtainRepeat; the alliance's own repeat once its projected
//     stacks pass the step, allianceEventEffects 'repeat': the one place the growth compounds in the code);
//   - stack makers still in the pool that work off the board (an obtain trait, a prep trait that needs no board), one
//     copy each, weighted by the chance she has seen it by then at those odds; board-only makers that are not in the
//     lineup take a slot the option does not have, so they are left out;
//   - an alliance-wide stack effect of an alliance active on her board (the alliance table's kind 'stacks', reach
//     'activeAlliances': bb[base] a prep, bb[upper] from its second tier);
//   - UV30, the neighbour bonus of a neighbour stack trait (botPrtsTraits.js neighbourStackTraits, SERVER_ADD_BOND_POSITION:
//     the holder and the operator one tile in front of it or behind it each add the amount to their own active
//     alliances, garrisons/meta.js:203-216): for a fielded holder, the amount to this alliance a prep when another
//     fielded unit is a member of it and can stand next to the holder on her deploy map (a legal tile of its class
//     orthogonally next to a legal tile of the holder's: the holder may face any way, so its fed tile is any of the
//     four). Her layout puts a member there (botPrtsPlacement.js refineNeighbour); the holder's own share is the trait
//     reader's already.
// Counter traits (funds spent, refreshes, operators gained) fire with her expected round counters: her income of that
// round as funds spent (gamedata income) and her own refresh and buy rates this match.
//
// Not projected (no source in her data): strategy and card grants of stacks, items that add stacks, battle traits with
// no measured gain and no default event count (botPrtsTraits.js defaultBattleEvents).
//
// A first-order reading: she reads during the prep, after this prep's prep start traits have fired, and the first step
// counts them again (one prep's prep start gain at most).
//
// Arithmetic only: no battle, no RNG. Pure ESM (browser Worker safe).

import { legalTiles, placeClass, tileKey } from './board.js';
import { allianceRow } from './botPrtsAllianceTable.js';
import { topBondThreshold } from './botPrtsMacro.js';
import {
  allianceEventEffects,
  expectedRoundCounters,
  neighbourStackTraits,
  obtainRepeat,
  obtainStackGains,
  prtsLevelRounds,
  recurringSupply,
  shopRollChance,
  traitsOf,
} from './botPrtsTraits.js';

/** Stack cap of an alliance (docs/design/match.md §6.3 BOND_LAYER_CAP). */
const LAYER_CAP = 999;
/** Cap on extra trigger firings per target and copied prep-effect instances per projection (prevents blowup). */
const MAX_TRIGGER_HITS = 4;
const MAX_COPIERS = 4;

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The four orthogonal steps: a holder's fed tile for each facing (sim/dir.js frontOf, one tile). */
const STEPS = Object.freeze([[0, 1], [0, -1], [1, 0], [-1, 0]]);

/**
 * True when a unit of record `b` can stand orthogonally next to one of record `a` on her deploy map (a legal tile of
 * each class, board.js placeClass / legalTiles). Without a deploy map: true (nothing to check against).
 */
function canNeighbour(ps, a, b, memo) {
  const map = typeof ps?.deployMap === 'function' ? ps.deployMap() : null;
  if (!map) return true;
  const ca = placeClass(ps, a);
  const cb = placeClass(ps, b);
  const key = `nb|${ca}|${cb}`;
  if (memo.has(key)) return memo.get(key);
  const tb = new Set(legalTiles(map, cb).map(([r, c]) => tileKey(r, c)));
  const ok = legalTiles(map, ca).some(([r, c]) => STEPS.some(([dr, dc]) => tb.has(tileKey(r + dr, c + dc))));
  memo.set(key, ok);
  return ok;
}

/**
 * A context in which `bondId` reads as lit for every operator (the trait reader's activeOrLit: no base owned, the
 * member count at the alliance's top threshold), so recurringSupply reads what a source would supply once she plays
 * the alliance.
 */
export function litContext(gd, ctx, bondId) {
  const counts = new Map(ctx.owned?.counts || []);
  counts.set(bondId, Math.max(num(counts.get(bondId)), topBondThreshold(gd, bondId)));
  return { gd, owned: { bases: new Set(), counts } };
}

/** P(X ≥ j) for X ~ Binomial(n, q). */
function atLeast(n, q, j) {
  if (j <= 0) return 1;
  if (n < j || !(q > 0)) return 0;
  if (q >= 1) return 1;
  let below = 0;
  let term = (1 - q) ** n;
  for (let i = 0; i < j; i++) {
    below += term;
    term *= ((n - i) / (i + 1)) * (q / (1 - q));
  }
  return Math.max(0, Math.min(1, 1 - below));
}

/** E[min(X, k)] for X ~ Binomial(n, q): the copies of k still wanted she has obtained after n preps. */
function expectedCopies(n, q, k) {
  let e = 0;
  for (let j = 1; j <= k; j++) e += atLeast(n, q, j);
  return e;
}

/**
 * The seat's shop odds for the projection: `seeAt(base, tier, step)`, the chance a prep `step` preps from now shows a
 * card of `base` (0 before her shop can level to its tier): 1 − (1 − roll chance)^(1 + refreshes a prep).
 */
function shopOdds(m, ps, gd) {
  const round = Math.max(1, num(m?.round, 1));
  const rolls = 1 + num(ps.stats?.refreshes) / Math.max(1, round - 1);
  const level = num(ps.shop?.level, 1);
  const memo = new Map();
  return (base, tier, step) => {
    const lv = tier > level ? prtsLevelRounds(m, ps, gd, tier) : 0;
    if (!(step >= lv)) return 0;
    const key = `${base}|${Math.max(level, tier)}`;
    if (!memo.has(key)) {
      const roll = shopRollChance(m, gd, base, Math.max(level, tier));
      memo.set(key, 1 - (1 - roll) ** rolls);
    }
    return memo.get(key);
  };
}

/** Per data source: alliance id → normal operators whose traits make its stacks off the board. */
const offBoardMakers = new WeakMap();

function offBoardSources(gd, bondId) {
  let byBond = offBoardMakers.get(gd);
  if (!byBond) {
    byBond = new Map();
    offBoardMakers.set(gd, byBond);
  }
  if (byBond.has(bondId)) return byBond.get(bondId);
  const out = [];
  for (const id of gd.visibleChess || []) {
    const rec = gd.chess(id);
    if (!rec || rec.isGolden || rec.diyFor) continue;
    const feeds = traitsOf(gd, rec).some((t) => {
      if (t.kind !== 'stacks' || t.inBoard) return false;
      if (t.event !== 'obtain' && t.event !== 'prepStart' && t.event !== 'prepEnd') return false;
      const bonds = t.target === 'own' || t.target === 'ownAndNeighbour' ? rec.bonds || [] : t.bonds || [];
      return bonds.includes(bondId);
    });
    if (feeds) out.push(id);
  }
  byBond.set(bondId, out);
  return out;
}

/** Her expected round counters a prep `step` preps from now (expectedRoundCounters in botPrtsTraits.js). */
function countersAt(m, ps, gd, step) {
  return expectedRoundCounters(m, ps, gd, { roundOffset: step });
}

/** Stacks a prep any alliance she plays gains from the alliance-wide stack effects of the alliances active on her board. */
function allianceWideGain(gd, ps) {
  let n = 0;
  for (const [id, b] of Object.entries(ps.bonds || {})) {
    if (!b?.active) continue;
    const row = allianceRow(id);
    const bb = gd.bond(id)?.bb || {};
    for (const e of row?.effects || []) {
      if (!e.valued || e.kind !== 'stacks' || e.reach !== 'activeAlliances' || e.tier > num(b.tier)) continue;
      // every active alliance (the projected one included, once it is active) gains bb[base], bb[upper] from tier 2
      n += num(b.tier) >= 2 && e.params?.upper ? num(bb[e.params.upper]) : num(bb[e.base]);
    }
  }
  return n;
}

/**
 * The stack projection of `bondId` for this seat (header): `lineup` the units the caller reads as fielded ({ id,
 * owned }, owned ones as the form she holds), `perBattle` stacks the caller measured a battle on top of the sources.
 * Returns { now, preps, battles (the stacks entering each battle left, the boss round's last), boss, mean (the
 * battles' mean: the stacks she fights at on average), perPrep ((boss − now) / preps), sources ({ id, from, stacks }:
 * the stacks each brings by the boss round) }.
 */
export function prtsStackProjection(m, ps, ctx, bondId, { lineup = [], perBattle = 0, memo = null } = {}) {
  const gd = ctx.gd;
  const round = Math.max(1, num(m?.round, 1));
  const preps = Math.max(0, num(gd.bossRound) - round);
  const now = Math.min(LAYER_CAP, num(ps.layers?.[bondId]));
  // `memo`: a Map the caller shares between the projections of one reading of one seat (the supplies read below)
  const supplied = memo || new Map();
  const litKey = `lit|${bondId}`;
  if (!supplied.has(litKey)) supplied.set(litKey, litContext(gd, ctx, bondId));
  const lit = supplied.get(litKey);
  const odds = shopOdds(m, ps, gd);
  const steps = preps + 1;
  const prep = new Array(steps).fill(0);
  const battle = new Array(steps).fill(0);
  // obtain gains a step before the repeat: stacks per obtain × the copies obtained in that prep
  const obtain = new Array(steps).fill(0);
  const sources = new Map();
  const credit = (id, from, n) => {
    if (!(n > 0)) return;
    const k = `${id}|${from}`;
    sources.set(k, { id, from, stacks: (sources.get(k)?.stacks || 0) + n });
  };
  // a source's supply depends on the step only through the expected counters: read once per value
  const supplyOf = (rec, fielded, only, step) => {
    const cntKey = `cnt|${step}`;
    let counters = supplied.get(cntKey);
    if (!counters) {
      counters = countersAt(m, ps, gd, step);
      supplied.set(cntKey, counters);
    }
    const key = `${bondId}|${rec.chessId ?? rec.id}|${fielded ? 1 : 0}|${only}|${counters.spent}|${counters.obtained}|${counters.refreshes}`;
    if (!supplied.has(key)) {
      supplied.set(key, num(recurringSupply(m, ps, lit, rec, { fielded, only, counters }).get(bondId)));
    }
    return supplied.get(key);
  };
  const obtainOnce = (rec) => {
    const key = `${bondId}|${rec.chessId ?? rec.id}|obtain`;
    if (!supplied.has(key)) supplied.set(key, num(obtainStackGains(m, ps, lit, rec).get(bondId)));
    return supplied.get(key);
  };

  // the units she holds or fields, one per base: the form she holds (an elite before a normal one), fielded when on
  // the board or in the lineup
  const units = new Map();
  const onBoard = new Set([...(ps.board?.values?.() || [])].filter((p) => p?.kind === 'chess').map((p) => gd.baseIdOf(p.id)));
  for (const p of ps.allChess?.() || []) {
    const base = gd.baseIdOf(p.id);
    const prev = units.get(base);
    if (!prev || gd.isGolden?.(p.id)) units.set(base, { id: p.id, base, owned: true, fielded: onBoard.has(base) });
  }
  for (const u of lineup) {
    const base = gd.baseIdOf(u.id);
    const prev = units.get(base);
    if (prev) prev.fielded = true;
    else units.set(base, { id: u.id, base, owned: false, fielded: true });
  }

  // UV30: the neighbour bonus a fielded holder's trait gives this alliance a prep (header): its amount once per trait
  // when another fielded unit is a member and can stand next to it
  const fieldedRecs = [...units.values()].filter((u) => u.fielded).map((u) => ({ base: u.base, rec: gd.chess(u.id) }))
    .filter((x) => x.rec);
  const neighbourOf = (rec, base) => {
    const traits = neighbourStackTraits(gd, rec);
    if (!traits.length) return 0;
    const fed = fieldedRecs.some((x) => x.base !== base && (x.rec.bonds || []).includes(bondId)
      && canNeighbour(ps, rec, x.rec, supplied));
    return fed ? traits.reduce((s, t) => s + t.amount, 0) : 0;
  };

  for (const u of units.values()) {
    const rec = gd.chess(u.id);
    if (!rec) continue;
    const elite = !!rec.isGolden;
    const merge = num(gd.mergeCount?.(u.base), 3);
    const held = u.owned ? (typeof ps.countCopies === 'function' ? num(ps.countCopies(u.base), 1) : 1) : 1;
    const want = elite ? 0 : Math.max(0, merge - held);
    const q = want > 0 ? odds(u.base, num(gd.tierOf?.(u.base), 1), 0) : 0;
    const eliteRec = !elite && want > 0 && gd.goldenIdOf ? gd.chess(gd.goldenIdOf(u.base)) : null;
    const once = obtainOnce(rec);
    const nb = u.fielded ? neighbourOf(rec, u.base) : 0;
    const nbEl = u.fielded && eliteRec ? neighbourOf(eliteRec, u.base) : nb;
    for (let t = 0; t < steps; t++) {
      // the chance the merge is done by prep t: every copy it still needs seen in preps 0..t
      const pe = eliteRec ? atLeast(t + 1, q, want) : 0;
      const p = supplyOf(rec, u.fielded, 'prep', t);
      const pEl = eliteRec ? supplyOf(eliteRec, u.fielded, 'prep', t) : p;
      prep[t] += p + pe * Math.max(0, pEl - p);
      credit(u.id, u.owned ? 'owned' : 'lineup', p + pe * Math.max(0, pEl - p));
      if (nb > 0 || nbEl > 0) {
        const n = nb + pe * Math.max(0, nbEl - nb);
        prep[t] += n;
        credit(u.id, 'neighbour', n);
      }
      if (u.fielded && t < preps) {
        const b = supplyOf(rec, true, 'battle', t);
        const bEl = eliteRec ? supplyOf(eliteRec, true, 'battle', t) : b;
        battle[t] += b + pe * Math.max(0, bEl - b);
        credit(u.id, u.owned ? 'owned' : 'lineup', b + pe * Math.max(0, bEl - b));
      }
      // obtain traits: a unit of the lineup she does not hold is obtained this prep (the option's premise), the copies
      // its merge still needs at the shop odds
      if (once > 0) {
        const first = !u.owned && t === 0 ? 1 : 0;
        const more = expectedCopies(t + 1, q, want) - expectedCopies(t, q, want);
        obtain[t] += once * (first + more);
      }
    }
  }

  // stack makers still in the pool that work off the board, one copy each, by the chance she has seen one by then
  for (const id of offBoardSources(gd, bondId)) {
    const base = gd.baseIdOf(id);
    if (units.has(base)) continue;
    if (m?.pool?.entries && typeof m.pool.left === 'function' && !(m.pool.left(base) > 0)) continue;
    const rec = gd.chess(id);
    const tier = num(gd.tierOf?.(base), 1);
    const once = obtainOnce(rec);
    let seenBefore = 0;
    for (let t = 0; t < steps; t++) {
      const q = odds(base, tier, t);
      const seen = 1 - (1 - seenBefore) * (1 - q);
      const p = seen * supplyOf(rec, false, 'prep', t);
      prep[t] += p;
      obtain[t] += once * (seen - seenBefore);
      credit(id, 'pool', p);
      seenBefore = seen;
    }
  }

  // Single-pass modeling of operator re-trigger rigs (SERVER_TRIGGER_ANOTHER / SERVER_TRIGGER_FRONT_COUNT) and
  // prep-start/prep-end front copiers (SERVER_FRONT_SAME_EFFECT_PREP_FIN / PREP_START), read generically from traitsOf.
  const unitList = [...units.values()];
  const obtainTargets = unitList
    .map((u) => {
      const rec = gd.chess(u.id);
      return rec ? { u, rec, once: obtainOnce(rec) } : null;
    })
    .filter((x) => x && x.once > 0)
    .sort((a, b) => (b.once - a.once) || (a.u.base < b.u.base ? -1 : 1));

  if (obtainTargets.length > 0) {
    const triggerHits = new Map();
    for (const u of unitList) {
      const rec = gd.chess(u.id);
      if (!rec) continue;
      const elite = !!rec.isGolden;
      const merge = num(gd.mergeCount?.(u.base), 3);
      const held = u.owned ? (typeof ps.countCopies === 'function' ? num(ps.countCopies(u.base), 1) : 1) : 1;
      const want = elite ? 0 : Math.max(0, merge - held);
      const q = want > 0 ? odds(u.base, num(gd.tierOf?.(u.base), 1), 0) : 0;
      const eliteRec = !elite && want > 0 && gd.goldenIdOf ? gd.chess(gd.goldenIdOf(u.base)) : null;

      const trigCountOf = (r) => traitsOf(gd, r)
        .filter((tr) => tr.kind === 'trigger' && tr.fires === 'obtain' && tr.rule !== 'copyFront' && (!tr.inBoard || u.fielded))
        .reduce((s, tr) => s + Math.max(1, num(tr.count, 1)), 0);
      const baseCount = trigCountOf(rec);
      const eliteCount = eliteRec ? trigCountOf(eliteRec) : baseCount;
      if (!(baseCount > 0) && !(eliteCount > 0)) continue;

      for (let t = 0; t < steps; t++) {
        const pe = eliteRec ? atLeast(t + 1, q, want) : 0;
        const count = Math.min(MAX_TRIGGER_HITS, baseCount + pe * Math.max(0, eliteCount - baseCount));
        if (!(count > 0)) continue;
        const targets = obtainTargets.filter((x) => x.u.base !== u.base).slice(0, Math.ceil(count));
        for (let i = 0; i < targets.length; i++) {
          const share = Math.min(1, count - i);
          if (!(share > 0)) continue;
          const prev = triggerHits.get(`${t}|${targets[i].u.base}`) || 0;
          const next = Math.min(MAX_TRIGGER_HITS, prev + share);
          const added = next - prev;
          if (added > 0) {
            triggerHits.set(`${t}|${targets[i].u.base}`, next);
            const bonus = num(targets[i].once * added);
            obtain[t] += bonus;
            credit(targets[i].u.id, 'retrigger', bonus);
          }
        }
      }
    }
  }

  let copiersCounted = 0;
  for (const u of unitList) {
    if (copiersCounted >= MAX_COPIERS) break;
    if (!u.fielded) continue;
    const rec = gd.chess(u.id);
    if (!rec) continue;
    const copyEvents = new Set(
      traitsOf(gd, rec)
        .filter((tr) => tr.kind === 'trigger' && tr.rule === 'copyFront' && (tr.event === 'prepEnd' || tr.event === 'prepStart'))
        .map((tr) => tr.event),
    );
    if (!copyEvents.size) continue;
    copiersCounted++;

    for (const ev of copyEvents) {
      // Find the single best fielded non-copier source with a matching prepStart/prepEnd stack trait.
      const sourceEntries = unitList
        .filter((other) => other.fielded && other.base !== u.base)
        .map((other) => ({ other, rec: gd.chess(other.id) }))
        .filter(({ rec: oRec }) => oRec && traitsOf(gd, oRec).some(
          (tr) => tr.kind === 'stacks' && tr.event === ev && tr.rule !== 'copyFront',
        ));
      if (!sourceEntries.length) continue;

      for (let t = 0; t < steps; t++) {
        let bestGain = 0;
        let bestId = null;
        for (const { other, rec: oRec } of sourceEntries) {
          const isCopier = traitsOf(gd, oRec).some((tr) => tr.kind === 'trigger' && tr.rule === 'copyFront');
          if (isCopier) continue;
          const cntKey = `cnt|${t}`;
          let counters = supplied.get(cntKey);
          if (!counters) {
            counters = countersAt(m, ps, gd, t);
            supplied.set(cntKey, counters);
          }
          const elite = !!oRec.isGolden;
          const merge = num(gd.mergeCount?.(other.base), 3);
          const held = other.owned ? (typeof ps.countCopies === 'function' ? num(ps.countCopies(other.base), 1) : 1) : 1;
          const want = elite ? 0 : Math.max(0, merge - held);
          const q = want > 0 ? odds(other.base, num(gd.tierOf?.(other.base), 1), 0) : 0;
          const eliteRec = !elite && want > 0 && gd.goldenIdOf ? gd.chess(gd.goldenIdOf(other.base)) : null;
          const pe = eliteRec ? atLeast(t + 1, q, want) : 0;

          const baseGain = num(recurringSupply(m, ps, lit, oRec, { fielded: true, only: 'prep', counters }).get(bondId));
          const eliteGain = eliteRec
            ? num(recurringSupply(m, ps, lit, eliteRec, { fielded: true, only: 'prep', counters }).get(bondId))
            : baseGain;
          const gain = baseGain + pe * Math.max(0, eliteGain - baseGain);
          if (gain > bestGain) {
            bestGain = gain;
            bestId = u.id;
          }
        }
        if (bestGain > 0 && bestId) {
          prep[t] += bestGain;
          credit(bestId, 'copyFront', bestGain);
        }
      }
    }
  }

  const wide = allianceWideGain(gd, ps);
  // the alliance's own obtain repeat (allianceEventEffects 'repeat'): once its stacks pass the step, every obtain
  // trait of the seat runs its times; the seat's repeat now otherwise
  const repeatNow = Math.max(1, obtainRepeat(gd, ps));
  const ownRepeat = allianceEventEffects(gd).filter((e) => e.kind === 'repeat' && e.bond === bondId);
  const battles = [];
  let L = now;
  for (let t = 0; t < steps; t++) {
    let times = repeatNow;
    for (const e of ownRepeat) if (L >= e.atLayers) times = Math.max(times, e.times);
    L = Math.min(LAYER_CAP, L + prep[t] + wide + obtain[t] * times);
    battles.push(L);
    if (t < preps) L = Math.min(LAYER_CAP, L + battle[t] + Math.max(0, num(perBattle)));
  }
  if (wide > 0) credit(bondId, 'alliance', wide * steps);
  if (perBattle > 0) credit(bondId, 'measured', perBattle * preps);
  const boss = battles[battles.length - 1];
  return {
    now,
    preps,
    battles,
    boss,
    mean: battles.reduce((s, x) => s + x, 0) / battles.length,
    perPrep: preps > 0 ? (boss - now) / preps : 0,
    sources: [...sources.values()].sort((a, b) => (b.stacks - a.stacks) || (a.id < b.id ? -1 : 1)),
  };
}

/** The first battle index of `proj.battles` at or past `layers` stacks, or −1 when the projection never gets there. */
export function projectionReach(proj, layers) {
  return proj.battles.findIndex((x) => x >= layers);
}

/** The share of the battles left (the boss round's included) fought at or past `layers` stacks (0..1). */
export function projectionShare(proj, layers) {
  if (!proj.battles.length) return 0;
  return proj.battles.filter((x) => x >= layers).length / proj.battles.length;
}
