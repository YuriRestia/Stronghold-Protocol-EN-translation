// server/match/botPrtsTraits.js — PRTS trait reader (crew-docs/PRTS-playbook.md rows 6h2, 6h3, 6j, 6j2).
//
// Reads, for every operator and for the alliances, what the seat gains when an event happens, from the tables the game
// itself executes: data/garrisons.json (eventType, effectKey, bb, bbStr), dispatched by server/match/effectsMeta.js
// (GARRISON_HOOK: SERVER_GAIN → onGain, SERVER_CHESS_SOLD → onSold, SERVER_PREP_START → onPrepStart, SERVER_PREP_FIN →
// onPrepEnd, SERVER_REFRESH_SHOP → onRefresh, SERVER_PRICE → onPrice; investRepeat: onGain garrisons ×2 / ×3 under an
// active Investor) and run by server/sim/content/garrisons/meta.js (one handler per effectKey); data/bonds.json buffs
// (bond_layer_char_garrison_bonus, bond_layer_gain_coin) run by server/sim/content/bonds/addon/meta.js; held items'
// event buffs (data/items.json) run by server/match/builtinMeta.js and server/sim/content/items/meta.js.
//
// No operator is named here: every rule is read from those fields, so the reader covers custom and plugin operators.
// Values are in funds. Numbers come from the data; the few weights of the bot's own judgement are labelled bot tuning.

import { requireActiveOf } from '../sim/content/garrisons/meta.js';
import { gdOf, isBondBlocked } from './botPrtsMacro.js';

/** Garrison eventType → the event the reader names (effectsMeta.js GARRISON_HOOK). */
export const TRAIT_EVENTS = Object.freeze({
  SERVER_GAIN: 'obtain',
  SERVER_CHESS_SOLD: 'sell',
  SERVER_PREP_START: 'prepStart',
  SERVER_PREP_FIN: 'prepEnd',
  SERVER_REFRESH_SHOP: 'refresh',
  SERVER_PRICE: 'price',
  IN_BATTLE: 'battle',
});

/**
 * The counter a stack amount is multiplied by (garrisons/meta.js handlers): `obtained` = operators gained this round
 * (roundStats().gainedChess, player/acquire.js), `spent` = funds spent this round (round.spent, player/economy.js),
 * `refreshes` = refreshes this round, `shopLevel`, `handChess`, `sameRow`, `distinctTiers`.
 */
const METHOD_COUNTER = Object.freeze({
  shoplv: 'shopLevel',
  round_gain_char: 'obtained',
  hand_count: 'handChess',
  same_row: 'sameRow',
  same_bond_diff_lv: 'distinctTiers',
});

// IN_BATTLE effect keys whose stats grow with an alliance's stacks (garrison bb.divide_num: "每叠加N层"; e.g.
// garrison_16_a attrByBond lateranoShip, divide_num 5, attack_speed 1)
const SCALING_KEY = /attrByBond|damageScaleByBond|respawnTimeByBond/;

// Bot tuning (rows 6h2, 6j2): the fund worth of one stack of an alliance whose effect grows with stacks, as a share of
// the game's own fund price of a stack (stackFundAnchor: data/bonds.json bond_layer_gain_coin, Foresight 2 funds per
// 10 stacks, Marvel 20 per 100). Scaled by how many fielded units the stacks reach (stackFunds).
const BATTLE_STACK_SHARE = 1;
// Bot tuning: the extra share a stack is worth while the alliance's next stack milestone (layerMilestones, mode
// 'reach': Agile and Swift at 40) is reached within the preps left by the sources she holds.
const MILESTONE_SHARE = 1;
// Bot tuning (rows 6j, 6p): weight of a stack supply when no other owned operator supplies that alliance, and when one
// does (the values the buy score used before, botPrtsEconomy.js STACK_SOLE_W / STACK_SHARED_W).
export const SUPPLY_SOLE_W = 1;
export const SUPPLY_SHARED_W = 0.35;
// Bot tuning: buy-score points per fund (botPrtsEconomy.js prtsBuyScore counts a fund per round as 3.5 points:
// estGoldPerRound * 3.5).
export const POINTS_PER_FUND = 3.5;
// Bot tuning: cap of the stack-supply points of one unit (botPrtsEconomy.js STACK_SOURCE_CAP).
export const SUPPLY_POINTS_CAP = 40;

const ids = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const num = (v, d = 0) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) return +v;
  return d;
};

/**
 * One garrison as the reader sees it: { garrisonId, event, kind, ... }. Kinds: funds (next prep), refresh (free
 * refreshes), stacks (alliance stacks: target listed / own / ownAndNeighbour / topActive / handActive, `amount` fixed or
 * per `counter`), unit (a granted operator: `chess` or a `pool`), item (`item` id or `pool`), offer (a free special
 * recruit pick), trigger (re-runs another operator's traits), price (a discount off the shop price), battleStacks (stacks
 * gained in battle, `cap` per battle), scaling (stats per `per` stacks of `bonds`), combat (anything else in battle).
 */
export function readGarrison(gd, g, rec = null) {
  const bb = g.bb || {};
  const bs = g.bbStr || {};
  const out = {
    garrisonId: g.garrisonId,
    event: TRAIT_EVENTS[g.eventType] || 'other',
    effectKey: g.effectKey,
    kind: 'none',
    inBoard: bs.conditionkey === 'character_target_inboard',
    sameRow: bs.conditionkey === 'character_same_row' ? num(bb.check_count, 0) : 0,
    requireActive: requireActiveOf(g),
  };
  const key = g.effectKey;
  const stacks = (extra) => Object.assign(out, { kind: 'stacks', target: 'listed', bonds: ids(bs.bond) }, extra);
  switch (key) {
    case 'SERVER_ONCE_GOLD':
      return Object.assign(out, { kind: 'funds', amount: num(bb.count) });
    case 'SERVER_ONCE_GOLD_WITH_BOND_CONDITION':
      // in the hand it pays only while one of bbStr.bond is active (garrisons/meta.js)
      return Object.assign(out, { kind: 'funds', amount: num(bb.count), handIfActive: ids(bs.bond) });
    case 'SERVER_GAIN_FREE_REFRESH_COUNT':
      return Object.assign(out, { kind: 'refresh', amount: num(bb.count, 1) });
    case 'SERVER_ADD_BOND': {
      // a bond also granted by the operator's SERVER_ADD_MULTIPLE_BOND of the same text is skipped (garrisons/meta.js)
      const covered = new Set();
      for (const gid of rec?.garrisonIds || []) {
        const o = gd.garrison(gid);
        if (o && o !== g && o.effectType === 'SERVER_ADD_MULTIPLE_BOND' && o.eventType === g.eventType && o.desc === g.desc) {
          for (const b of ids(o.bbStr?.bond)) covered.add(b);
        }
      }
      return stacks({ bonds: ids(bs.bond).filter((b) => !covered.has(b)), amount: num(bb.count) });
    }
    case 'SERVER_ADD_MULTIPLE_BOND': {
      const counts = ids(bs.count).map((x) => num(x));
      const bonds = ids(bs.bond);
      return stacks({ bonds, amounts: bonds.map((_, i) => counts[i] ?? counts[counts.length - 1] ?? 0) });
    }
    case 'SERVER_ADD_BOND_CHESS_ALL':
      return stacks({ target: 'own', bonds: [], amount: num(bb.count) });
    case 'SERVER_ADD_BOND_POSITION':
      return stacks({ target: 'ownAndNeighbour', bonds: [], amount: num(bb.count), requireActive: true });
    case 'SERVER_ADD_BOND_ACTIVATED_MOST_LAYER':
      return stacks({ target: 'topActive', bonds: [], amount: num(bb.count), requireActive: true });
    case 'SERVER_ADD_ACT_BOND_DIFF_LV_MOST_LAYER':
      return stacks({ target: 'topActive', bonds: [], counter: 'distinctTiers', rate: num(bb.multi, 1), requireActive: true });
    case 'SERVER_ADD_BOND_IN_HAND':
      return stacks({ target: 'handActive', bonds: [], counter: 'handChess', rate: num(bb.count), requireActive: true });
    case 'SERVER_ADD_BOND_METHOD':
      return stacks({ counter: METHOD_COUNTER[bs.add_method] || 'unknown', rate: num(bb.multi, 1) });
    case 'SERVER_ADD_BOND_ROUND_COIN_COST':
      // floor(spent / count) × layer (garrisons/meta.js)
      return stacks({ counter: 'spent', rate: num(bb.layer), per: Math.max(1, num(bb.count, 1)) });
    case 'SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER':
      return stacks({ counter: 'refreshes', rate: num(bb.multiplier), cap: num(bb.max_layer, 0) || null });
    case 'SERVER_GAIN_BOND_LAYER_BY_REFRESH_CNT':
      // on the refresh_cnt-th manual refresh this copy witnesses in the round
      return stacks({ amount: num(bb.layer), nthRefresh: num(bb.refresh_cnt, 1) });
    case 'SERVER_GAIN_EQUIP':
      return Object.assign(out, { kind: 'item', item: bs.chess, amount: num(bb.count, 1) });
    case 'SERVER_POOL_EQUIP':
    case 'SERVER_GAIN_RANDOM_EQUIP_CHESS_IN_POOL':
      return Object.assign(out, { kind: 'item', pool: bs.pool, amount: num(bb.count, 1), rounds: ids(bs.round_list).map((x) => num(x, -1)) });
    case 'SERVER_POOL_CHAR':
      return Object.assign(out, { kind: 'unit', pool: bs.pool, amount: num(bb.count, 1) });
    case 'SERVER_MOST_BOND':
      return Object.assign(out, { kind: 'unit', mostBond: true, amount: 1 });
    case 'SERVER_GAIN_CHAR':
      return Object.assign(out, { kind: 'unit', chess: bs.chess, amount: num(bb.count, 1) });
    case 'SERVER_SELL_CHESS_GAIN_SPECIAL_GOODS':
      return Object.assign(out, { kind: 'offer', amount: 1 });
    case 'SERVER_TRIGGER_ANOTHER':
    case 'SERVER_TRIGGER_FRONT_COUNT':
    case 'SERVER_FRONT_SAME_EFFECT_PREP_FIN':
    case 'SERVER_FRONT_SAME_EFFECT_PREP_START':
      return Object.assign(out, { kind: 'trigger', triggers: bs.event || g.eventType });
    case 'SERVER_CHESS_PRICE':
      return Object.assign(out, { kind: 'price', amount: num(bb.price) });
    default:
      break;
  }
  if (key && typeof bs.chessId === 'string') return Object.assign(out, { kind: 'unit', chess: bs.chessId, amount: 1 });
  if (g.eventType === 'IN_BATTLE') {
    const bonds = ids(bs.bond_id || bs.check_bond_id);
    if (SCALING_KEY.test(key || '') && bonds.length) {
      return Object.assign(out, { kind: 'scaling', bonds, per: Math.max(1, num(bb.divide_num, 1)) });
    }
    const adds = key === 'ADD_BOND' || Boolean(bs.bond_add_type) || /gar_event_/.test(key || '');
    const targets = bonds.length ? bonds : (bs.bond_type === 'bond_self' ? (rec?.bonds || []) : []);
    if (adds && targets.length) {
      return Object.assign(out, { kind: 'battleStacks', bonds: targets, cap: num(bb.max_add_count_per_battle, 0) || null });
    }
    return Object.assign(out, { kind: 'combat' });
  }
  return out;
}

const traitCache = new WeakMap();

/** Every garrison of a chess record, read (cached per GameData). */
export function traitsOf(gd, rec) {
  if (!rec) return [];
  let byId = traitCache.get(gd);
  if (!byId) {
    byId = new Map();
    traitCache.set(gd, byId);
  }
  const id = rec.chessId ?? rec.id;
  if (byId.has(id)) return byId.get(id);
  const list = (rec.garrisonIds || []).map((gid) => gd.garrison(gid)).filter(Boolean).map((g) => readGarrison(gd, g, rec));
  byId.set(id, list);
  return list;
}

/**
 * The alliances' own event effects (data/bonds.json buffs): an Investor-type repeat of obtain traits
 * (bond_layer_char_garrison_bonus, bbStr.event SERVER_GAIN: count per layer step), stacks paid out as funds
 * (bond_layer_gain_coin: count funds every `layer` stacks) and price discounts at stack milestones.
 */
export function allianceEventEffects(gd) {
  const out = [];
  for (const id of gd.bondIds || []) {
    for (const b of gd.bond(id)?.buffs || []) {
      if (b?.key === 'bond_layer_char_garrison_bonus' && b.bbStr?.event === 'SERVER_GAIN') {
        out.push({ bond: id, event: 'obtain', kind: 'repeat', atLayers: num(b.bb?.layer), times: num(b.bb?.count, 1) });
      } else if (b?.key === 'bond_layer_gain_coin') {
        out.push({ bond: id, event: 'stacks', kind: 'funds', every: num(b.bb?.layer), amount: num(b.bb?.count) });
      } else if (/goods_price.*discount/.test(b?.key || '')) {
        out.push({ bond: id, event: 'stacks', kind: 'price', bb: { ...(b.bb || {}) } });
      }
    }
  }
  return out;
}

/** The repeat count of obtain traits for this seat (effectsMeta.js investRepeat, read from the bond buffs). */
export function obtainRepeat(gd, ps) {
  let times = 1;
  for (const e of allianceEventEffects(gd)) {
    if (e.kind !== 'repeat' || !ps.bonds?.[e.bond]?.active) continue;
    if ((ps.layers?.[e.bond] ?? ps.bonds[e.bond].layers ?? 0) >= e.atLayers) times = Math.max(times, e.times);
  }
  return times;
}

/** Funds per stack the game pays itself: the best bond_layer_gain_coin rate in the data (Foresight 2 / 10). */
export function stackFundAnchor(gd) {
  let best = 0;
  for (const e of allianceEventEffects(gd)) {
    if (e.kind === 'funds' && e.every > 0) best = Math.max(best, e.amount / e.every);
  }
  return best;
}

/**
 * Counts per event × reward kind over every visible normal operator of the data (a test and report aid): how many
 * operators gain funds / refreshes / stacks / units / items / … on obtain, sale, prep start, prep end, refresh.
 */
export function classifyTraitTable(gd) {
  const table = {};
  for (const id of gd.visibleChess || []) {
    const rec = gd.chess(id);
    const seen = new Set();
    for (const t of traitsOf(gd, rec)) {
      const k = `${t.event}:${t.kind}${t.counter ? `/${t.counter}` : ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      table[k] = (table[k] || 0) + 1;
    }
  }
  return table;
}

// ---- valuation on her board ---------------------------------------------------------------------------------------

function boardPieces(ps) {
  return [...(ps.board?.values?.() || [])].filter((p) => p?.kind === 'chess');
}

function activeOrLit(gd, ps, ctx, bondId, joining) {
  if (ps.bonds?.[bondId]?.active) return true;
  if (!joining || ctx?.owned?.bases?.has(gd.baseIdOf(joining.chessId ?? joining.id))) return false;
  const th = gd.bond(bondId)?.thresholds;
  const first = Array.isArray(th) && th.length ? th[0] : 2;
  return (ctx?.owned?.counts?.get(bondId) || 0) + 1 >= first;
}

/** Fielded units an alliance's stacks reach: its members on the board plus board units whose stats scale with it. */
function stackReach(gd, ps, bondId, joining = null) {
  let n = 0;
  const pieces = boardPieces(ps);
  if (joining) pieces.push({ kind: 'chess', id: joining.chessId ?? joining.id });
  for (const p of pieces) {
    const rec = gd.chess(p.id);
    if (!rec) continue;
    if ((rec.bonds || []).includes(bondId)) n++;
    else if (traitsOf(gd, rec).some((t) => t.kind === 'scaling' && t.bonds.includes(bondId))) n++;
  }
  return n;
}

/**
 * Funds one stack of `bondId` is worth to this seat now: the alliance's own payout (bond_layer_gain_coin, while active)
 * or, for an alliance whose effect grows with stacks (effectDescParams perStack, layerMilestones), the anchor price
 * times BATTLE_STACK_SHARE times the fielded units it reaches over its first threshold, plus MILESTONE_SHARE while the
 * next milestone is reached by `projected` stacks. An Investor-type alliance (obtain repeat at a stack milestone) is
 * worth the anchor while below that milestone; an alliance whose milestone discounts every price adds its share of
 * the discount over her remaining buys. 0 for a blocked or inactive alliance (a "无需激活" stack banked on an
 * inactive alliance is not counted), or one that does not grow with stacks.
 */
export function stackFunds(m, ps, ctx, bondId, { joining = null, projected = 0 } = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const bond = gd.bond(bondId);
  if (!bond || isBondBlocked(m, gd, bondId) || bond.noStack) return 0;
  if (!activeOrLit(gd, ps, ctx, bondId, joining)) return 0;
  const anchor = stackFundAnchor(gd);
  const layers = ps.layers?.[bondId] ?? 0;
  let v = 0;
  for (const e of allianceEventEffects(gd)) {
    if (e.bond !== bondId) continue;
    if (e.kind === 'funds' && e.every > 0) v += e.amount / e.every;
    if (e.kind === 'repeat' && e.atLayers > layers) v = Math.max(v, anchor);
    // the milestone that takes `discount` off every operator's price (Foresight layer2 150, bonds.json
    // bond_multi_layer_char_goods_price_bond_discount): each stack still needed carries its share of the funds the
    // discount saves on her buys of the preps left, at her own buy rate this match (PlayerState stats.buys)
    const all = num(e.bb?.layer2, 0);
    if (e.kind === 'price' && all > layers && num(e.bb?.discount) > 0 && m.round < gd.bossRound) {
      const rate = (ps.stats?.buys ?? 0) / Math.max(1, m.round - 1);
      const saved = num(e.bb.discount) * rate * Math.max(0, gd.bossRound - m.round);
      v += saved / (all - layers);
    }
  }
  const grows = (bond.effectDescParams || []).some((p) => p?.perStack) || (bond.layerMilestones || []).some((x) => x?.mode === 'reach');
  if (grows) {
    const th = Array.isArray(bond.thresholds) && bond.thresholds.length ? bond.thresholds[0] : 2;
    let share = BATTLE_STACK_SHARE * stackReach(gd, ps, bondId, joining) / th;
    const next = (bond.layerMilestones || []).filter((x) => x?.mode === 'reach' && Number(x.layer) > layers)
      .map((x) => Number(x.layer)).sort((a, b) => a - b)[0];
    if (next && projected > 0 && layers + projected >= next) share *= 1 + MILESTONE_SHARE;
    v += anchor * share;
  }
  return v;
}

function counterValue(m, ps, t, rec) {
  switch (t.counter) {
    case 'shopLevel': return ps.shop?.level ?? 1;
    case 'handChess': return (ps.hand || []).filter((p) => p?.kind === 'chess').length;
    case 'obtained': return ps.round?.gainedChess ?? 0;
    case 'spent': return Math.floor((ps.round?.spent ?? 0) / (t.per || 1));
    case 'refreshes': return ps.round?.refreshes ?? 0;
    default: return rec ? 1 : 0;
  }
}

/** The alliances a stack entry of `rec` reaches on this seat. */
function stackTargets(m, ps, t, rec) {
  if (t.target === 'own' || t.target === 'ownAndNeighbour') return rec?.bonds || [];
  if (t.target === 'topActive') {
    let best = null;
    let bl = -1;
    for (const id of gdOf(m, ps).bondIds || []) {
      if (!ps.bonds?.[id]?.active) continue;
      const l = ps.layers?.[id] ?? 0;
      if (l > bl) {
        bl = l;
        best = id;
      }
    }
    return best ? [best] : [];
  }
  if (t.target === 'handActive') {
    const out = new Set();
    for (const p of ps.hand || []) {
      for (const b of (p?.kind === 'chess' ? gdOf(m, ps).chess(p.id)?.bonds : null) || []) {
        if (ps.bonds?.[b]?.active) out.add(b);
      }
    }
    return [...out];
  }
  return t.bonds || [];
}

/** Stacks per alliance one firing of a stack entry gives (`count` overrides its counter). */
function stacksOf(m, ps, t, rec, count = null) {
  const out = new Map();
  const bonds = stackTargets(m, ps, t, rec);
  bonds.forEach((b, i) => {
    let n = t.amounts ? t.amounts[i] : t.amount;
    if (n === undefined) n = (t.rate || 0) * (count ?? counterValue(m, ps, t, rec));
    if (t.cap) n = Math.min(n, t.cap);
    if (t.target === 'ownAndNeighbour') n *= 1; // the operator in front/behind is not known before placement
    if (n > 0) out.set(b, (out.get(b) || 0) + n);
  });
  return out;
}

/** Expected free-unit worth of a granted operator: its sale plus what obtaining it pays (one level deep). */
function grantedUnitFunds(m, ps, ctx, t, depth) {
  const gd = ctx.gd;
  let options = [];
  if (t.chess) options = [[t.chess, 1]];
  else if (t.pool) {
    const pool = gd.choices?.pools?.[t.pool];
    if (Array.isArray(pool?.weighted)) options = pool.weighted.filter(([id]) => gd.chess(id));
    else if (Array.isArray(pool?.items)) options = pool.items.filter((id) => gd.chess(id)).map((id) => [id, 1]);
  }
  if (!options.length) {
    // a pool the data gives no list for (a shop-eligible roll, the most-member alliance's operator): its sale only
    return 1;
  }
  let total = 0;
  let wsum = 0;
  for (const [id, w] of options) {
    const rec = gd.chess(id);
    let v = Number(rec?.sellPrice ?? 1);
    if (depth < 1) v += eventFunds(m, ps, ctx, rec, 'obtain', { depth: depth + 1 }).total;
    total += v * w;
    wsum += w;
  }
  return wsum > 0 ? total / wsum : 0;
}

/**
 * What one event of `rec` pays this seat now, in funds: { total, rewards: [{ on, kind, bond?, amount, funds }] }.
 * obtain traits repeat under an Investor-type alliance (obtainRepeat); a trait that fires only on the board counts
 * only when `fielded`; stacks are worth stackFunds.
 */
export function eventFunds(m, ps, ctx, rec, event, { depth = 0, fielded = false, projected = 0 } = {}) {
  const gd = ctx.gd;
  const rewards = [];
  if (!rec) return { total: 0, rewards };
  const times = event === 'obtain' ? obtainRepeat(gd, ps) : 1;
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== event) continue;
    if (t.inBoard && !fielded) continue;
    if (t.sameRow > 0) continue; // a same-row condition is not known before placement
    if (t.handIfActive && !fielded && !t.handIfActive.some((b) => ps.bonds?.[b]?.active)) continue;
    const push = (kind, amount, funds, bond = null) => rewards.push({ on: event, kind, bond, amount, funds, trait: t.garrisonId });
    if (t.kind === 'funds') push('funds', t.amount * times, t.amount * times);
    else if (t.kind === 'refresh') push('refresh', t.amount * times, t.amount * times * gd.refreshPrice);
    else if (t.kind === 'stacks') {
      if (t.nthRefresh) continue; // fires on a refresh, not on this event
      for (const [b, n] of stacksOf(m, ps, t, rec)) {
        const w = t.requireActive && !ps.bonds?.[b]?.active && !activeOrLit(gd, ps, ctx, b, fielded ? rec : null)
          ? 0
          : stackFunds(m, ps, ctx, b, { joining: fielded ? rec : null, projected });
        push('stacks', n * times, n * times * w, b);
      }
    } else if (t.kind === 'unit') push('unit', t.amount * times, t.amount * times * grantedUnitFunds(m, ps, ctx, t, depth));
    else if (t.kind === 'item') {
      if (t.rounds?.length && !t.rounds.includes(m.round)) continue;
      const price = t.item ? gd.itemPrice(t.item) : 1;
      push('item', t.amount * times, t.amount * times * (Number.isFinite(price) ? price : 1));
    } else if (t.kind === 'offer') push('offer', times, times);
    else if (t.kind === 'trigger') push('trigger', times, 0);
  }
  let total = 0;
  for (const r of rewards) total += r.funds;
  return { total, rewards };
}

/**
 * What the seat's other pieces pay when this purchase happens: prep-end counters of operators obtained (one more) and
 * of funds spent (`price` more), and held items that pay per sale. In funds, [{ on, kind, bond, amount, funds }].
 */
function boardCounterRewards(m, ps, ctx, price, { sells = 0 } = {}) {
  const gd = ctx.gd;
  const rewards = [];
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  for (const p of ps.allChess()) {
    const rec = gd.chess(p.id);
    for (const t of traitsOf(gd, rec)) {
      if (t.kind !== 'stacks' || t.event !== 'prepEnd') continue;
      if (t.inBoard && !onBoard.has(p.uid)) continue;
      let extra = 0;
      if (t.counter === 'obtained') extra = 1;
      else if (t.counter === 'spent') {
        const spent = ps.round?.spent ?? 0;
        extra = Math.floor((spent + price) / t.per) - Math.floor(spent / t.per);
      }
      if (!(extra > 0)) continue;
      for (const [b, n] of stacksOf(m, ps, t, rec, extra)) {
        if (t.requireActive && !ps.bonds?.[b]?.active) continue;
        rewards.push({ on: t.counter === 'spent' ? 'spend' : 'obtain', kind: 'stacks', bond: b, amount: n,
          funds: n * stackFunds(m, ps, ctx, b), trait: t.garrisonId, via: gd.baseIdOf(p.id) });
      }
    }
    if (sells > 0) {
      for (const it of p.items || []) {
        for (const buff of gd.item(it.id)?.buffs || []) {
          if (buff.key !== 'sell_char_count_gain_equip_owner_bond') continue;
          // every bb.count sales the carrier gains a same-alliance operator (builtinMeta.js): a share of its sale
          const need = Math.max(1, num(buff.bb?.count, 8));
          rewards.push({ on: 'sell', kind: 'unit', amount: sells / need, funds: sells / need, item: it.id });
        }
      }
    }
  }
  return rewards;
}

/**
 * Rows 6h2 / 6h3: the trait value of buying chess `id` at `price`, held or bought and sold in the same prep, in funds.
 *   obtain    what obtaining it pays (its SERVER_GAIN traits × the obtain repeat, plus the board's counters of obtains
 *             and of funds spent),
 *   sell      what selling it pays (its sale price, data chess.json sellPrice, and its SERVER_CHESS_SOLD traits),
 *   recurring what one prep of holding it on the board pays (prep start / prep end / refresh traits),
 *   buySell   obtain + sell - price: a buy-and-sell is taken only when this is above 0 (break-even is not),
 *   hold      obtain + recurring × the preps before the boss round - price.
 */
export function traitBuyValues(m, ps, ctx, id, price) {
  const gd = ctx.gd;
  const rec = gd.chess(id);
  const out = { obtain: 0, sell: 0, recurring: 0, buySell: -price, hold: -price, rewards: [] };
  if (!rec) return out;
  const ob = eventFunds(m, ps, ctx, rec, 'obtain');
  const counters = boardCounterRewards(m, ps, ctx, price, { sells: 1 });
  const sold = eventFunds(m, ps, ctx, rec, 'sell');
  const salePrice = Number(rec.sellPrice ?? 1);
  out.rewards.push(...ob.rewards, ...counters, ...sold.rewards, { on: 'sell', kind: 'funds', amount: salePrice, funds: salePrice, sale: true });
  out.obtain = ob.total + counters.filter((r) => r.on !== 'sell').reduce((s, r) => s + r.funds, 0);
  out.sell = salePrice + sold.total + counters.filter((r) => r.on === 'sell').reduce((s, r) => s + r.funds, 0);
  const preps = Math.max(0, gd.bossRound - m.round);
  for (const ev of ['prepStart', 'prepEnd']) {
    const r = eventFunds(m, ps, ctx, rec, ev, { fielded: true });
    out.recurring += r.total;
    for (const x of r.rewards) out.rewards.push({ ...x, on: 'hold' });
  }
  out.buySell = out.obtain + out.sell - price;
  out.hold = out.obtain + out.recurring * preps - price;
  return out;
}

/** True when buying `id` at `price` and selling it this prep pays more than it costs (rows 6h2 / 6h3). */
export function buySellPays(m, ps, ctx, id, price) {
  return traitBuyValues(m, ps, ctx, id, price).buySell > 1e-9;
}

/**
 * Stacks per alliance one prep of holding `rec` on the board supplies (prep start / prep end stack traits and the
 * battle stacks its traits give, capped per battle); recurring sources only.
 */
export function recurringSupply(m, ps, ctx, rec, { fielded = true } = {}) {
  const gd = ctx.gd;
  const out = new Map();
  for (const t of traitsOf(gd, rec)) {
    if (t.inBoard && !fielded) continue;
    if (t.kind === 'stacks' && (t.event === 'prepStart' || t.event === 'prepEnd')) {
      for (const [b, n] of stacksOf(m, ps, t, rec)) {
        if (t.requireActive && !activeOrLit(gd, ps, ctx, b, rec)) continue;
        out.set(b, (out.get(b) || 0) + n);
      }
    } else if (t.kind === 'battleStacks' && t.cap) {
      for (const b of t.bonds) {
        if (activeOrLit(gd, ps, ctx, b, rec)) out.set(b, (out.get(b) || 0) + t.cap);
      }
    }
  }
  return out;
}

/** Alliance id → owned bases that supply it stacks every prep (recurringSupply of what she holds; cached on ctx). */
export function ownedSupplyMap(m, ps, ctx) {
  if (ctx._traitSupply) return ctx._traitSupply;
  const gd = ctx.gd;
  const out = new Map();
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  const seen = new Set();
  for (const p of ps.allChess()) {
    const base = gd.baseIdOf(p.id);
    const key = `${base}|${onBoard.has(p.uid) ? 1 : 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [b, n] of recurringSupply(m, ps, ctx, gd.chess(p.id), { fielded: onBoard.has(p.uid) })) {
      if (!(n > 0)) continue;
      if (!out.has(b)) out.set(b, new Map());
      out.get(b).set(base, Math.max(out.get(b).get(base) || 0, n));
    }
  }
  ctx._traitSupply = out;
  return out;
}

/**
 * Rows 6j / 6j2 / 6p: what the stacks a unit supplies are worth on her board, in buy-score points, with the breakdown:
 * each alliance it feeds every prep (recurringSupply) over the preps before the boss round, worth stackFunds per stack
 * (what the stacks reach: her fielded members and the units whose stats scale with that alliance, the milestone they
 * reach), SUPPLY_SOLE_W when no other owned operator supplies that alliance, SUPPLY_SHARED_W otherwise; plus the stacks
 * already banked on an alliance this unit turns on (paid out or usable only once it is active). Capped at
 * SUPPLY_POINTS_CAP. No operator is named: the same logic values any unit or the unit an item would bring.
 */
export function stackSupplyPoints(m, ps, ctx, id) {
  const gd = ctx.gd;
  const rec = gd.chess(id);
  const out = { points: 0, bonds: [] };
  if (!rec || m.round >= gd.bossRound) return out;
  const base = gd.baseIdOf(id);
  const preps = Math.max(0, gd.bossRound - m.round);
  const supply = ownedSupplyMap(m, ps, ctx);
  for (const [b, per] of recurringSupply(m, ps, ctx, rec)) {
    const others = [...(supply.get(b)?.keys() || [])].filter((x) => x !== base);
    const otherPer = others.reduce((s, x) => s + (supply.get(b).get(x) || 0), 0);
    const stacks = per * preps;
    const w = stackFunds(m, ps, ctx, b, { joining: rec, projected: (per + otherPer) * preps });
    const pts = stacks * w * POINTS_PER_FUND * (others.length ? SUPPLY_SHARED_W : SUPPLY_SOLE_W);
    if (pts > 0) out.bonds.push({ bond: b, perPrep: per, stacks, fundsPerStack: w, sole: !others.length, points: pts });
    out.points += pts;
  }
  if (!ctx.owned?.bases?.has(base)) {
    for (const b of rec.bonds || []) {
      const banked = ps.layers?.[b] ?? 0;
      if (!(banked > 0) || ps.bonds?.[b]?.active || !activeOrLit(gd, ps, ctx, b, rec)) continue;
      const pts = banked * stackFunds(m, ps, ctx, b, { joining: rec }) * POINTS_PER_FUND;
      if (pts > 0) out.bonds.push({ bond: b, banked, unlocks: true, points: pts });
      out.points += pts;
    }
  }
  out.points = Math.min(SUPPLY_POINTS_CAP, out.points);
  return out;
}

/**
 * Row 6j2: candidate lines for one need compared by the same logic: for each candidate `{ id, price, via }` (a unit
 * card, or the unit an item would bring, `via` naming the item), its stack-supply points and the alliances they feed,
 * net of its price in points. Sorted best first.
 */
export function compareSupplyLines(m, ps, ctx, candidates) {
  return candidates.map((c) => {
    const s = stackSupplyPoints(m, ps, ctx, c.id);
    return { ...c, points: s.points, bonds: s.bonds, net: s.points - c.price };
  }).sort((a, b) => b.net - a.net);
}
