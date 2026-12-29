// server/match/botPrtsDevour.js — PRTS reads the battle-start devour of the alliance whose table row has an effect
// that reaches 'devourChain' (botPrtsAllianceTable.js): who marks whom on a layout, what each marker gains, which
// marked operators are knocked out at battle start and which come back at once (playbook LAY1).
//
// The sim's algorithm (server/sim/content/bonds/core.js, the devour and its install):
//   - who acts, in which order: the members on the field by board position: on the default data the column from the
//     left (on the owner's own board), then the higher row first, then the unit id (egirOrder :406-407); on another
//     official version's data (data.config.version) the bottom row first, then from the left (:480-481);
//   - what each marks: the operator on the tile in front of it (its own `dir`, sim/dir.js frontOf; with the four-way
//     item, the table's `itemBuff`, its four neighbours: :493-495) and, through every marked member, the tile(s) in front
//     of that one (a chain, :497-509); never itself, one it marked already, or one that marked it; a token or an empty
//     tile never (:484-489);
//   - what the marker gains: the marked operators' base ATK as a final addition (`atkFinal`, added after every
//     percentage: units.js _recalc, :444-447) and their block counts (:511-521), for the whole battle;
//   - what a mark costs: bb.damage_value as a physical HP loss less the target's DEF (the sim's mitigate, :447-451,
//     :543), the marks resolved in marking order; a target knocked out has its later marks cancelled (:525-536);
//   - the members' HP before it: × (1 + base_max_hp + max_hp_per_stack · L) (:557-559), so a member survives more;
//   - stacks: each devoured operator adds its tier to the alliance once (:544-547);
//   - knock-outs: a devour knock-out is a 'killed' knock-out, so knock-out triggers fire (:572-574); with the alliance's
//     second tier reached (bb.power_bond_char_cnt members, :593) the first bb.max_free_respawn_cnt members knocked out
//     are redeployed at once, free, where they lie, after every devour pass, by board position: the column from the
//     left, the bottom row first (egirReviveScan :417, :615-629); a non-member, or a member past the revives, stays
//     down until its redeploy time (data stats.respawnTime).
// Not modelled: a non-member's own revive (an exit alliance's chance, a band, an item), HP from items or other
// alliances, the four-way item's HP gain (:515-518), the members an operator joins through another alliance's grant
// (support isMember: 变形同构体, 调和), the SP a revive resets.
// Pure ESM (browser Worker safe): no Node APIs, no randomness.

import { mitigate } from '../sim/attack.js';
import { frontOf } from '../sim/dir.js';
import { cultivateMul } from '../../shared/potential.js';
import { parseKey, tileKey } from './board.js';
import { ALLIANCE_TABLE } from './botPrtsAllianceTable.js';
import { prtsUnitRow } from './botPrtsUnitProfile.js';

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The four neighbours of a tile (sim content/support N4: the four-way item's marks, core.js:495). */
const N4 = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);
/** Bot tuning: the most marks one marker's chain walks (core.js:499 walks at most 64 steps). */
const CHAIN_GUARD = 64;

/**
 * The devour alliance of the table: { id, atk (the devourChain effect: its hpLoss param, itemBuff), hp (the members'
 * HP effect), revive (the revive effect) }, or null when the table has none.
 */
export function devourAlliance() {
  for (const [id, row] of Object.entries(ALLIANCE_TABLE)) {
    const atk = row.effects.find((e) => e.reach === 'devourChain' && e.kind === 'atk');
    if (!atk) continue;
    return {
      id,
      atk,
      hp: row.effects.find((e) => e.reach === 'members' && e.kind === 'hp') || null,
      revive: row.effects.find((e) => e.kind === 'revive') || null,
    };
  }
  return null;
}

/**
 * The devour as it runs on a board whose alliances are `bonds` (computeBonds / PlayerState bonds), or null when the
 * devour alliance is not active there: { id, hit (bb damage_value), hpMul (the members' HP factor at her stacks),
 * revives (bb max_free_respawn_cnt at the second tier, else 0), rowFirst (another version's order), itemBuff }.
 */
export function devourSetup(gd, ps, bonds) {
  const d = devourAlliance();
  if (!d) return null;
  const st = bonds?.[d.id];
  if (!st?.active) return null;
  const bond = gd.bond(d.id);
  const bb = bond?.bb || {};
  const layers = num(ps?.layers?.[d.id]);
  const hpMul = d.hp ? 1 + num(bb[d.hp.base]) + (d.hp.perStack ? num(bb[d.hp.perStack]) * layers : 0) : 1;
  // the second tier as the sim reads it (core.js reached): the member count, or the tier index of that threshold
  const need = num(bb[d.revive?.params?.members]);
  const at = (bond?.thresholds || []).indexOf(need);
  const second = need > 0 && (num(st.count) >= need || (at >= 0 && num(st.tier) >= at + 1));
  return {
    id: d.id,
    hit: num(bb[d.atk.params?.hpLoss]),
    hpMul,
    revives: second && d.revive ? Math.max(0, Math.floor(num(bb[d.revive.base]))) : 0,
    rowFirst: !!gd.config?.version,
    itemBuff: d.atk.itemBuff || null,
  };
}

/**
 * The devour facts of the chess pieces `pieces` ({ uid, id, items }): Map uid → { uid, id, member, tier, hp, loss (one
 * mark's HP loss), baseAtk (what a marker gains of it), atk (its own ATK), block, fourWay, respawn (data
 * stats.respawnTime, null without), deals (the profile table's jobs.deals for the round, 0 without a row) }. HP, DEF and
 * own ATK are the record's × the seat's 练度 (shared/potential.js cultivateMul, as the sim builds the unit). Not read:
 * HP a kit gives (a talent raising other members' HP, a second alliance's HP) and a kit's own answer to a lethal loss (a
 * 替身 form taking over): on the fixture's Ægir board the model knocked out one dollkeeper member the sim kept.
 */
export function devourUnits(gd, ps, pieces, setup, round = 1) {
  const out = new Map();
  if (!setup) return out;
  for (const p of pieces) {
    if (!p || p.kind === 'token' || p.kind === 'item') continue;
    const rec = gd.chess(p.id);
    if (!rec) continue;
    const member = (rec.bonds || []).includes(setup.id);
    const cv = typeof ps?.cultivationFor === 'function' ? ps.cultivationFor(rec) : null;
    const mul = cv ? cultivateMul((id) => gd.effect(id), cv.cultivate) : null;
    const s = rec.stats || {};
    const fourWay = !!setup.itemBuff && (p.items || []).some((it) => (gd.item(it?.id ?? it)?.buffs || [])
      .some((b) => b?.bbStr?.key === setup.itemBuff));
    out.set(p.uid, {
      uid: p.uid,
      id: p.id,
      member,
      tier: num(rec.tier, 1),
      hp: num(s.maxHp) * num(mul?.hp, 1) * (member ? setup.hpMul : 1),
      loss: mitigate(setup.hit, 'phys', { def: num(s.def) * num(mul?.def, 1) }),
      // what a marker gains of it: the unit's base ATK (core.js:513 t.base.atk, the record's, before 练度: measured on
      // the fixture's Ægir board, a marker of 637 + 1362 + 875 base ATK got atkFinal 2874)
      baseAtk: num(s.atk),
      // its own ATK, the gain's denominator (the record's × 练度)
      atk: num(s.atk) * num(mul?.atk, 1),
      block: num(s.blockCnt),
      fourWay,
      respawn: typeof s.respawnTime === 'number' && s.respawnTime >= 0 ? s.respawnTime : null,
      deals: num(prtsUnitRow(gd, p.id, { round })?.jobs?.deals),
    });
  }
  return out;
}

/**
 * The devour of one layout. `units` (devourUnits), `tileOf(uid)` → 'r,c' or null, `dirOf(uid)` → a facing. Returns
 * { order (the members in acting order), markedBy: Map uid → uids it marked, hits: Map uid → marks placed on it,
 * gains: Map uid → { atk, block },
 * knocked: Set (knocked out by the marks), revived: Set (members the free revive brings back at once), down: Set
 * (knocked out and not back), stacks (the tiers it adds) }.
 */
export function devourOfLayout(setup, units, tileOf, dirOf) {
  const at = new Map();
  const tile = new Map();
  for (const uid of units.keys()) {
    const key = tileOf(uid);
    if (!key) continue;
    const rc = parseKey(key);
    tile.set(uid, rc);
    at.set(key, uid);
  }
  const members = [...tile.keys()].filter((uid) => units.get(uid).member);
  // the acting order (core.js:406-407, :480-481): the normal field is never mirrored for its owner
  members.sort((a, b) => {
    const [ra, ca] = tile.get(a);
    const [rb, cb] = tile.get(b);
    return setup.rowFirst ? ra - rb || ca - cb || a - b : ca - cb || rb - ra || a - b;
  });
  const targets = (uid) => {
    const [r, c] = tile.get(uid);
    const keys = units.get(uid).fourWay
      ? N4.map(([dr, dc]) => tileKey(r + dr, c + dc))
      : [tileKey(...frontOf(r, c, dirOf(uid)))];
    return keys.map((k) => at.get(k)).filter((x) => x != null);
  };
  const markedBy = new Map();
  const marks = [];
  for (const m of members) {
    const mine = [];
    const seen = new Set([m]);
    const queue = [m];
    for (let guard = 0; queue.length && guard < CHAIN_GUARD; guard++) {
      for (const t of targets(queue.shift())) {
        if (seen.has(t) || (markedBy.get(t) || []).includes(m)) continue;
        seen.add(t);
        mine.push(t);
        marks.push([m, t]);
        if (units.get(t).member) queue.push(t);
      }
    }
    markedBy.set(m, mine);
  }
  const gains = new Map();
  for (const [m, list] of markedBy) {
    let atk = 0;
    let block = 0;
    for (const t of list) {
      atk += units.get(t).baseAtk;
      block += units.get(t).block;
    }
    gains.set(m, { atk, block });
  }
  // the marks in order; a knocked-out target's later marks resolve nothing (core.js:531-536)
  const hp = new Map([...tile.keys()].map((uid) => [uid, units.get(uid).hp]));
  const knocked = new Set();
  let stacks = 0;
  const devoured = new Set();
  // the marks placed on each operator (before any is cancelled)
  const hits = new Map();
  for (const [, t] of marks) hits.set(t, (hits.get(t) || 0) + 1);
  for (const [, t] of marks) {
    if (knocked.has(t)) continue;
    if (!devoured.has(t)) {
      devoured.add(t);
      stacks += units.get(t).tier;
    }
    hp.set(t, hp.get(t) - units.get(t).loss);
    if (hp.get(t) <= 0) knocked.add(t);
  }
  // the free revives after every pass, by the scan (core.js:417): the column from the left, the bottom row first
  const fallen = [...knocked].filter((uid) => units.get(uid).member).sort((a, b) => {
    const [ra, ca] = tile.get(a);
    const [rb, cb] = tile.get(b);
    return ca - cb || ra - rb || a - b;
  });
  const revived = new Set(fallen.slice(0, setup.revives));
  const down = new Set([...knocked].filter((uid) => !revived.has(uid)));
  return { order: members, markedBy, hits, gains, knocked, revived, down, stacks };
}

/**
 * The damage factor the devour gives each operator of a layout's devour `dv` (devourOfLayout), first order: a marker's
 * damage × (its ATK + the base ATK it gained) / its ATK (the gain is a final addition the percentages do not scale; the
 * target's DEF is not read), an operator left down × the share of the battle it is back (1 − its redeploy time /
 * `seconds`; without a battle length or a redeploy time it is left at 1). Map uid → factor.
 */
export function devourFactors(units, dv, seconds) {
  const out = new Map();
  for (const [uid, u] of units) {
    let f = 1;
    const g = dv.gains.get(uid);
    if (g && g.atk > 0 && u.atk > 0) f *= 1 + g.atk / u.atk;
    if (dv.down.has(uid) && seconds > 0 && u.respawn != null) f *= Math.max(0, 1 - u.respawn / seconds);
    out.set(uid, f);
  }
  return out;
}

/** The devour's worth of a layout in deals units: Σ deals × factor over its operators (devourFactors). */
export function devourWorth(units, dv, seconds) {
  const f = devourFactors(units, dv, seconds);
  let v = 0;
  for (const [uid, u] of units) v += u.deals * f.get(uid);
  return v;
}

/**
 * The buy-time reading (no tiles yet): the members of `units` in one line that the layout copy builds
 * (botPrtsPlacement.js refineDevour), each facing the next: the member with the most measured deals at the back, where
 * it marks the whole line, the rest by deals behind it, an operator `pays(uid)` says gains on its knock-out at the front
 * (it wants to be devoured); every member marks the line ahead of it, so the i-th from the back takes i marks. The
 * revives go to the members nearest the back, as the scan meets them on a line laid from the left. Returns the
 * layout's devour (devourOfLayout) with `line` (the uids, back first).
 */
export function devourLineReading(setup, units, { pays = null } = {}) {
  const line = [...units.values()].filter((u) => u.member)
    .sort((a, b) => ((pays?.(a.uid) ? 1 : 0) - (pays?.(b.uid) ? 1 : 0)) || (b.deals - a.deals) || (a.uid - b.uid))
    .map((u) => u.uid);
  // a line on one row from the left, facing right: column order is line order, the scan meets the back first
  const pos = new Map(line.map((uid, i) => [uid, tileKey(0, i)]));
  const dv = devourOfLayout(setup, new Map(line.map((uid) => [uid, units.get(uid)])), (uid) => pos.get(uid), () => 'RIGHT');
  return { ...dv, line };
}
