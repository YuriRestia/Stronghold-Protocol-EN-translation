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

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { requireActiveOf } from '../sim/content/garrisons/meta.js';
import { pieceBonds } from './bondsMeta.js';
import { allianceRow } from './botPrtsAllianceTable.js';
import { devourAlliance, devourFactors, devourLineReading, devourSetup, devourUnits } from './botPrtsDevour.js';
import { gdOf, isBondBlocked, isPrtsSecond, prtsState } from './botPrtsMacro.js';
import { prtsDesignatedPolicy, prtsEffectivePolicy } from './botPrtsPolicy.js';
import { engineBondIds, hasUnlockedEngine, isLastMatchRound, prtsLpDanger } from './botPrtsRoles.js';
import { refundRolls, skillCycleFacts, skillUptimeGain } from './botPrtsSkillUptime.js';
import { prtsUnitRow } from './botPrtsUnitProfile.js';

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

// check_ab_flag → the status whose entry an _enemy_abflag_inrange trait watches (server/sim/content/garrisons/battle.js
// AB_FLAG_STATUS: 16 = 'freeze', the only value the data uses)
const AB_FLAG_STATUS = Object.freeze({ 16: 'freeze' });
// IN_BATTLE event keys (bbStr.key, else effectKey) with a default number of events per battle the reader can derive
// before her first battle with the source (server/sim/content/garrisons/battle.js header): an enemy in range ENTERING
// a status, and every deploy (all fielded operators deploy once at the battle's start)
const EVENT_STATUS_ENTRY = 'act1autochess_gar_event_enemy_abflag_inrange';
const EVENT_DEPLOY = 'act2autochess_gar_event_onstart';
// the holder's own knock-out (server/sim/content/garrisons/battle.js:305-326, reason 'killed')
const EVENT_SELF_DEAD = 'act1autochess_gar_event_selfdead';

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
      // addPendingFunds pays at the START of the next round (garrisons/meta.js:358-360)
      return Object.assign(out, { kind: 'funds', amount: num(bb.count), pending: true });
    case 'SERVER_ONCE_GOLD_WITH_BOND_CONDITION':
      // in the hand it pays only while one of bbStr.bond is active; also addPendingFunds (garrisons/meta.js:362-368)
      return Object.assign(out, { kind: 'funds', amount: num(bb.count), pending: true, handIfActive: ids(bs.bond) });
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
      // the holder and the operator one tile in front of it (bbStr.dir 'front') or behind it ('behind') along its
      // facing: each one's active alliances +bb.count (garrisons/meta.js:203-216, support/meta.js:86-91 frontPiece)
      return stacks({
        target: 'ownAndNeighbour', bonds: [], amount: num(bb.count), requireActive: true,
        side: bs.dir === 'behind' ? -1 : 1,
      });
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
    case 'SERVER_FRONT_SAME_EFFECT_PREP_START': {
      // the targeting rule each handler runs (garrisons/meta.js): SERVER_TRIGGER_ANOTHER scope front (Suzuran 60_a) the
      // operator one tile in front; scope farright (82_a) the board operator with that event, highest row then highest
      // column; SERVER_TRIGGER_FRONT_COUNT (60_b) the bb.count tiles in front, nearest first; the FRONT_SAME copies run
      // the front operator's trait as the copier's own (copyFront)
      const triggers = bs.event || g.eventType;
      let rule = 'front';
      let count = 1;
      if (key === 'SERVER_TRIGGER_FRONT_COUNT') count = Math.max(1, Math.min(8, num(bb.count, 1)));
      else if (key === 'SERVER_TRIGGER_ANOTHER' && bs.scope !== 'front') rule = 'topRight';
      else if (key !== 'SERVER_TRIGGER_ANOTHER') rule = 'copyFront';
      return Object.assign(out, { kind: 'trigger', triggers, fires: TRAIT_EVENTS[triggers] || 'other', rule, count });
    }
    case 'SERVER_CHESS_PRICE':
      return Object.assign(out, { kind: 'price', amount: num(bb.price) });
    default:
      break;
  }
  if (key && typeof bs.chessId === 'string') return Object.assign(out, { kind: 'unit', chess: bs.chessId, amount: 1 });
  if (g.eventType === 'IN_BATTLE') {
    const give = bs.give_garrison_id ?? bs.give_garrion_id;
    if (give && (key === 'ADD_BOND' || /^give_garri/.test(g.battleRuneKey || ''))) {
      return readGrant(gd, g, out, give);
    }
    const bonds = ids(bs.bond_id || bs.check_bond_id);
    if (SCALING_KEY.test(key || '') && bonds.length) {
      return Object.assign(out, { kind: 'scaling', bonds, per: Math.max(1, num(bb.divide_num, 1)) });
    }
    const adds = key === 'ADD_BOND' || Boolean(bs.bond_add_type) || /gar_event_/.test(key || '');
    const targets = bonds.length ? bonds : (bs.bond_type === 'bond_self' ? (rec?.bonds || []) : []);
    if (adds && targets.length) {
      return Object.assign(out, {
        kind: 'battleStacks',
        bonds: targets,
        cap: num(bb.max_add_count_per_battle, 0) || null,
        // the event the stacks come on (garrisons/battle.js INSTALLERS key), the chance per event (bb.prob) and the
        // stacks per event (bb.bond_add_count); `status` for a status-entry event (check_ab_flag)
        trigger: bs.key || key,
        prob: num(bb.prob, 1),
        perEvent: num(bb.bond_add_count, 1),
        status: bb.check_ab_flag != null ? (AB_FLAG_STATUS[num(bb.check_ab_flag)] ?? null) : null,
      });
    }
    return Object.assign(out, { kind: 'combat' });
  }
  return out;
}

/**
 * An IN_BATTLE trait that hands another trait (bbStr.give_garrison_id) to an operator of her board at the battle's
 * start (server/sim/content/garrisons/battle.js install: ADD_BOND or a give_garri* battleRuneKey). `grants`: the given
 * trait as read with no carrier (a 'bond_self' given trait has no known alliances then and reads as 'combat');
 * `checkBond`: the receiver must be a member of one of these (bbStr.check_bond_id). The rune key names one receiver
 * (give_garrison_to_front: the tile in front; give_garrison_to_most_right: the rightmost of the row), so one is counted.
 */
function readGrant(gd, g, out, give) {
  const g2 = typeof gd?.garrison === 'function' ? gd.garrison(give) : null;
  const grants = g2 && g2 !== g && g2.eventType === 'IN_BATTLE' ? readGarrison(gd, g2, null) : null;
  return Object.assign(out, { kind: 'grant', grants, checkBond: ids(g.bbStr?.check_bond_id) });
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
 * UV30: the neighbour stack traits of a chess record (SERVER_ADD_BOND_POSITION, data/garrisons.json): at the prep start or
 * prep end, with the holder on the board (conditionkey character_target_inboard), the holder and the operator on the
 * tile `side` steps along its facing (1: in front, −1: behind; support/meta.js frontPiece) each add `amount` stacks to
 * each of their own active alliances (garrisons/meta.js:203-216), so an alliance both carry gets it twice.
 * @returns {{ event: string, amount: number, side: number }[]}
 */
export function neighbourStackTraits(gd, rec) {
  return traitsOf(gd, rec)
    .filter((t) => t.kind === 'stacks' && t.target === 'ownAndNeighbour' && (t.event === 'prepStart' || t.event === 'prepEnd'))
    .map((t) => ({ event: t.event, amount: num(t.amount), side: t.side ?? 1 }));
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
function activeStackFundsValue(m, ps, ctx, bond, bondId, { joining = null, projected = 0 } = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const anchor = stackFundAnchor(gd);
  const layers = ps.layers?.[bondId] ?? 0;
  if (layers >= BOND_LAYER_CAP) return 0;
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

export function stackFunds(m, ps, ctx, bondId, { joining = null, projected = 0, assumeActive = false } = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const bond = gd.bond(bondId);
  if (!bond || isBondBlocked(m, gd, bondId) || bond.noStack) return 0;
  if (!assumeActive && !activeOrLit(gd, ps, ctx, bondId, joining)) return 0;
  return activeStackFundsValue(m, ps, ctx, bond, bondId, { joining, projected });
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

// ---- what an alliance gives a member at her stack level (alliance step 2) -----------------------------------------

/**
 * The numbers of an alliance's stack-dependent effects at `layers` stacks, as the game shows them: for each
 * data/bonds.json effectDescParams entry (the "{i:format}（受层数影响）" values of effectDesc), bb[base] + bb[perStack] ×
 * layers (server/sim/content/bonds/core.js reads the same bb fields: Kjerag base_ex_damage_scale +
 * ex_damage_scale_per_stack · L). [] for an unknown alliance or one with no such entry.
 * @returns {{ index: number, base: string, perStack: string|null, format: string|null, value: number }[]}
 */
export function allianceEffectValues(gd, bondId, layers = 0) {
  const bond = gd?.bond?.(bondId);
  const bb = bond?.bb || {};
  const out = [];
  for (const p of bond?.effectDescParams || []) {
    if (!p?.base || !(p.base in bb)) continue;
    const per = p.perStack && p.perStack in bb ? num(bb[p.perStack]) : 0;
    out.push({
      index: num(p.index),
      base: p.base,
      perStack: p.perStack || null,
      format: p.format ?? null,
      value: num(bb[p.base]) + per * Math.max(0, layers),
    });
  }
  return out;
}

/**
 * Alliance step 2: what alliance `bondId` gives operator `id` on her board at her stack level. `member`: the operator
 * carries the alliance (data/chess.json bonds); `active`: it is on, or this operator would light it (activeOrLit);
 * `layers`: her stacks (PlayerState layers); `values`: allianceEffectValues at those stacks, only for an active member;
 * `reach: 'read'`: who each effect reaches and what it needs come from the alliance table (botPrtsAllianceTable.js),
 * read by allianceReceived; `received` is that reading and `damageMul` the damage multiplier it gives this unit
 * (allianceDamageParts). Options as allianceReceived.
 * @returns {{ member: boolean, active: boolean, layers: number, values: object[], reach: 'read', received: object,
 *   damageMul: number }}
 */
export function allianceGainFor(m, ps, ctx, id, bondId, opts = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const rec = gd.chess(id);
  const member = !!rec && (rec.bonds || []).includes(bondId);
  const blocked = isBondBlocked(m, gd, bondId);
  const active = member && !blocked && activeOrLit(gd, ps, ctx, bondId, rec);
  const layers = ps.layers?.[bondId] ?? 0;
  const received = allianceReceived(m, ps, ctx, id, bondId, opts);
  return {
    member,
    active,
    layers,
    values: active ? allianceEffectValues(gd, bondId, layers) : [],
    reach: 'read',
    received,
    damageMul: damageMulOf(received.parts, received.artsShare),
  };
}

// ---- the multiplier a unit receives (alliance step 2; botPrtsAllianceTable.js) ------------------------------------
//
// For a unit of her board (or a candidate joining it) and an alliance at her tier and stacks, each effect of the
// alliance's table row is read: does it reach the unit (reach), does its condition hold on her board (condition, as a
// share 0..1 or null when it cannot be read at buy time), and its value at her stacks (bb base + perStack · L). Only
// the damage kinds are turned into a multiplier: ATK +% (summed over alliances, the sim's direct-multiply percentages
// add: support directMods, server/sim/constants.js:318 DIRECT_BONUS_STACKING 'add'), attack speed points (attack rate ×
// (100 + Σ) / 100 from a base of 100, capped at 600: server/sim/units.js:6-7, 160, 172), damage multipliers (multiply),
// an arts-taken debuff (on the unit's arts share of its damage, profile `split`), and SP refunded by chance on the unit's
// own skill end as the extra damage of its added skill uptime (`spMul`, UV28: botPrtsSkillUptime.js on the unit's
// measured skill cycle; on a table without that cell it stays not valued). This is first order: it ignores
// the target's DEF / RES (ATK is not damage one for one), the unit's other bonuses (a +12 ASPD on a unit already at
// +100 is worth less), and how much of its damage is skill damage that does not follow attack speed.
// Not valued (cover null): effects on an event of the battle with a duration (skill start, deploy, ammo used, a
// knock-out, a hit), while hidden, relocated, blocking or not, against a target below some HP, ammo skills, and the
// rows marked `valued: false`. LAY1: the devour chain, which depends on tiles and facings, is read apart
// (devourMulOf below, botPrtsDevour.js) on the line her layout copy builds, and multiplies the unit's factor.

/** Damage share keys of a profile row's `split` (botPrtsUnitProfile.js columns). */
const SPLIT_KEYS = Object.freeze(['phys', 'arts', 'true', 'elemental']);
/** Attack speed bounds of the sim (server/sim/units.js:6 clamp(…, 20, 600)) and its base. */
const ASPD_BASE = 100;
const ASPD_MAX = 600;

const roundRowMemo = new WeakMap();

/** The profile row of `id` for the coming round (round 1 before the match counts rounds), memoised per GameData. */
function roundRow(m, gd, id) {
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  let memo = roundRowMemo.get(gd);
  if (!memo) {
    memo = new Map();
    roundRowMemo.set(gd, memo);
  }
  const key = `${id}|${round}`;
  if (!memo.has(key)) memo.set(key, prtsUnitRow(gd, id, { round }));
  return memo.get(key);
}

/** Arts share of a row's measured damage (0 without a row or with no damage). */
function artsShareOf(row) {
  const s = row?.split || {};
  const all = SPLIT_KEYS.reduce((a, k) => a + num(s[k]), 0);
  return all > 0 ? num(s.arts) / all : 0;
}

/**
 * Her field as the alliance reader sees it: the board's chess pieces ({ id, rec, items: item ids, tile: [row, col] or
 * null, joining: false }) plus the joining candidate (no tile, no items) when it is not one of them.
 */
function fieldOf(gd, ps, joiningId = null) {
  const out = [];
  for (const [key, p] of ps.board?.entries?.() || []) {
    if (p?.kind !== 'chess') continue;
    const t = /^(\d+),(\d+)$/.exec(String(key));
    out.push({
      id: p.id,
      rec: gd.chess(p.id),
      items: (p.items || []).map((it) => it?.id ?? it).filter(Boolean),
      tile: t ? [+t[1], +t[2]] : null,
      joining: false,
    });
  }
  if (joiningId && !out.some((u) => u.id === joiningId)) {
    out.push({ id: joiningId, rec: gd.chess(joiningId), items: [], tile: null, joining: true });
  }
  return out;
}

/**
 * The tier of `bondId` she would have with `joining` (a chess id) added: her bond count (PlayerState bonds), + 1 for a
 * member whose base she does not own, against data/bonds.json thresholds; at least her current tier.
 */
function allianceTierWith(gd, ps, ctx, bondId, joining) {
  const bond = gd.bond(bondId);
  const st = ps.bonds?.[bondId];
  let count = num(st?.count);
  const rec = joining ? gd.chess(joining) : null;
  if (rec && (rec.bonds || []).includes(bondId) && !ctx?.owned?.bases?.has(gd.baseIdOf(joining))) {
    const onBoard = boardPieces(ps).some((p) => gd.baseIdOf(p.id) === gd.baseIdOf(joining));
    if (!onBoard) count++;
  }
  let tier = 0;
  (bond?.thresholds || []).forEach((t, i) => {
    if (count >= t) tier = i + 1;
  });
  return { tier: Math.max(tier, st?.active ? num(st.tier, 1) : 0), count };
}

/**
 * Alliances that make their members receive every active core alliance (a table row with a `memberCount` effect
 * that reaches `members`: Harmony, server/sim/content/support/index.js:300-308), active on her board.
 */
function coreMemberGrants(gd, ps) {
  return Object.keys(ps.bonds || {}).filter((b) => ps.bonds[b]?.active
    && (allianceRow(b)?.effects || []).some((e) => e.kind === 'memberCount' && e.reach === 'members'));
}

/** True when `rec` receives `bondId` as a member: its own bonds, or a core alliance through an active grant. */
function receivesAsMember(gd, ps, rec, bondId) {
  if (!rec) return false;
  const own = rec.bonds || [];
  if (own.includes(bondId)) return true;
  return !!gd.bond(bondId)?.isCore && coreMemberGrants(gd, ps).some((g) => own.includes(g));
}

/** bb[base] + bb[perStack] · L of an effect, or null when it has no base field. */
function effectValueAt(bb, e, layers) {
  if (!e.base) return null;
  return num(bb[e.base]) + (e.perStack ? num(bb[e.perStack]) * Math.max(0, layers) : 0);
}

/** Tile offsets of the 4 / 8 tiles next to a unit (server/sim/content/support N4 / N8). */
const NEAR4 = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);
const NEAR8 = Object.freeze([...NEAR4, [1, 1], [1, -1], [-1, 1], [-1, -1]]);

/** Does effect `e` reach unit `u` of her field (`members`: the field units that are members)? */
function effectReaches(gd, e, u, member, members, wide) {
  const pos = u.rec?.position;
  switch (e.reach) {
    case 'members': return member;
    case 'allOps': return true;
    case 'rangedOps': return pos === 'RANGED';
    case 'groundOps': return pos === 'MELEE';
    case 'eliteOps': return !!u.rec?.isGolden;
    case 'nonMembers': return !member;
    case 'enemyTarget': return true;
    case 'adjacent': {
      if (member) return true;
      if (!u.tile) return false;
      const near = wide ? NEAR8 : NEAR4;
      return members.some((x) => x.tile && near.some(([dr, dc]) => x.tile[0] === u.tile[0] + dr && x.tile[1] === u.tile[1] + dc));
    }
    default: return false;
  }
}

/** The field units that supply one of `statuses` on enemies (profile row suppliesStatus, status-seconds > 0). */
function statusSuppliers(m, gd, field, statuses) {
  return field.filter((u) => {
    const s = roundRow(m, gd, u.id)?.suppliesStatus || {};
    return statuses.some((k) => num(s[k]) > 0);
  });
}

/**
 * The share (0..1) of the time effect `e`'s condition holds for unit `u`, or null when it cannot be read at buy time.
 * `assume`: { status: { [status]: boolean } forces a status condition met / unmet; items: n forces the unit's carried
 * item count } (the enabler readings compare the two).
 */
function conditionCover(m, gd, bb, e, u, field, members, layers, count, assume) {
  const c = e.condition || {};
  switch (c.type) {
    case 'none': return 1;
    case 'targetStatus': {
      const forced = (c.statuses || []).map((s) => assume?.status?.[s]).filter((v) => v !== undefined);
      if (forced.length) return forced.some(Boolean) ? 1 : 0;
      return statusSuppliers(m, gd, field, c.statuses || []).length ? 1 : 0;
    }
    case 'carriesItem': {
      const n = assume?.items ?? u.items.length;
      return n >= num(c.min, 1) ? 1 : 0;
    }
    case 'memberArtsHit':
      return members.some((x) => artsShareOf(roundRow(m, gd, x.id)) > 0) ? 1 : 0;
    case 'elite': return u.rec?.isGolden ? 1 : 0;
    case 'milestone': return layers >= num(bb[c.param], Infinity) ? 1 : 0;
    case 'singleMember': {
      const th = gd.bond?.(e.bondId)?.thresholds;
      return count === (Array.isArray(th) && th.length ? th[0] : 1) ? 1 : 0;
    }
    case 'perDeploy': return 1;
    default: return null;
  }
}

/**
 * Alliance step 2: how alliance `bondId` reaches unit `id` of her board (or a candidate: `joining: true` adds it to
 * the field when it is not on the board). `parts`: { atkPct, aspd, dmgMul, artsMul } this alliance alone gives the
 * unit (expected over the condition's share); `effects`: per table effect { index, kind, reach, value, cover, reaches }
 * (cover null = not valued); `tier`, `layers`; `artsShare` of the unit's damage. A blocked alliance, one under its
 * first tier or one the table lacks gives nothing.
 */
export function allianceReceived(m, ps, ctx, id, bondId, { joining = false, assume = null } = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const parts = { atkPct: 0, aspd: 0, dmgMul: 1, artsMul: 1, spMul: 1 };
  const out = { bondId, tier: 0, layers: ps.layers?.[bondId] ?? 0, parts, effects: [], artsShare: 0 };
  const r = allianceRow(bondId);
  const bond = gd.bond(bondId);
  if (!r || !bond || isBondBlocked(m, gd, bondId)) return out;
  const { tier, count } = allianceTierWith(gd, ps, ctx, bondId, joining ? id : null);
  out.tier = tier;
  if (tier < 1) return out;
  const field = fieldOf(gd, ps, joining ? id : null);
  const u = field.find((x) => x.id === id) || { id, rec: gd.chess(id), items: [], tile: null, joining: true };
  const members = field.filter((x) => receivesAsMember(gd, ps, x.rec, bondId));
  const member = receivesAsMember(gd, ps, u.rec, bondId);
  const bb = bond.bb || {};
  const L = out.layers;
  const row = roundRow(m, gd, id);
  out.artsShare = artsShareOf(row);
  // UV28: the unit's measured skill cycle (null on a table without it: a refund on skill end stays not valued)
  const cycle = skillCycleFacts(row);
  const read = r.effects.map((e, index) => {
    const on = e.tier <= tier && e.valued;
    const wide = e.params?.wide ? L >= num(bb[e.params.wide], Infinity) : false;
    const reaches = on && effectReaches(gd, e, u, member, members, wide);
    let value = effectValueAt(bb, e, L);
    if (e.condition?.type === 'perDeploy') {
      // core.js:705-716: every deploy of her operators (the battle's initial ones) adds bb.base, up to cap + per · L
      const cap = num(bb[e.params.cap]) + num(bb[e.params.capPerStack]) * L;
      value = Math.min(cap, field.length * num(bb[e.base]));
    }
    if (e.condition?.perItem) {
      // core.js:324-330: per carried item, + the normal share, + the golden share more for a golden item
      const items = assume?.items != null ? Array(assume.items).fill('') : u.items;
      value = items.reduce((s, it) => s + num(bb[e.base]) + (/_b$/.test(it) ? num(bb[e.params.golden]) : 0), 0);
    }
    let cover = reaches ? conditionCover(m, gd, bb, { ...e, bondId }, u, field, members, L, count, assume) : 0;
    // a refund on the unit's own skill end holds at every cast; how often it casts is the uptime model's (below)
    if (reaches && cover == null && cycle && isSkillEndRefund(e)) cover = 1;
    return { index, kind: e.kind, reach: e.reach, form: e.form, value, cover, reaches, replaces: e.replaces };
  });
  // an effect that takes another's place holds for its own cover; the replaced one keeps the rest
  for (const x of read) {
    if (x.replaces != null && x.cover > 0 && read[x.replaces].cover != null) {
      read[x.replaces] = { ...read[x.replaces], cover: read[x.replaces].cover * (1 - x.cover) };
    }
  }
  for (const x of read) {
    if (!x.reaches || !(x.cover > 0) || x.value == null) continue;
    if (x.kind === 'atk' && x.form === 'pct') parts.atkPct += x.cover * x.value;
    else if (x.kind === 'aspd' && x.form === 'points') parts.aspd += x.cover * x.value;
    else if (x.kind === 'dmgMul' && x.form === 'mul') parts.dmgMul *= 1 + x.cover * (x.value - 1);
    else if (x.kind === 'artsTaken' && x.form === 'mul') parts.artsMul *= 1 + x.cover * (x.value - 1);
  }
  // UV28: every refund roll that reaches the unit together (the sim rolls each effect on its own:
  // server/sim/content/bonds/addon/battle.js:548-561), as the extra damage its added skill uptime gives
  if (cycle) {
    const rolls = refundRolls(read.filter((x) => x.reaches && x.cover > 0), {
      shareOf: (x) => x.cover,
      valueOf: (x) => x.value,
      spOf: (x) => num(bb[r.effects[x.index].params?.sp]),
    });
    if (rolls.length) {
      out.spUptime = skillUptimeGain(cycle, rolls);
      parts.spMul = 1 + num(out.spUptime?.damage);
    }
  }
  out.effects = read;
  return out;
}

/** Battle events that are the receiver's own skill end (botPrtsAllianceTable.js STACK_TRIGGERS). */
const SKILL_END_EVENTS = Object.freeze(['memberSkillEnd', 'skillEnd']);

/** A table effect that refunds SP by chance on the receiver's skill end (UV28, botPrtsSkillUptime.js). */
function isSkillEndRefund(e) {
  return e.kind === 'sp' && e.form === 'prob' && e.condition?.type === 'onEvent'
    && SKILL_END_EVENTS.includes(e.condition.event);
}

/** The damage multiplier of summed alliance parts on a unit with arts share `arts` (see the header above). */
function damageMulOf(parts, arts) {
  const aspd = Math.min(ASPD_MAX, ASPD_BASE + parts.aspd) / ASPD_BASE;
  const sp = num(parts.spMul, 1);
  return (1 + parts.atkPct) * aspd * parts.dmgMul * (1 + arts * (parts.artsMul - 1)) * sp;
}

/**
 * Alliance step 2: the damage multiplier unit `id` receives from every alliance of the table at her tiers and stacks
 * (alliances she has at tier 1 or more, with `joining` the candidate added). `byBond`: each alliance's parts. 1 for a
 * unit no alliance reaches.
 * @returns {{ mul: number, byBond: Record<string, object> }}
 */
export function allianceDamageMul(m, ps, ctx, id, { joining = false, assume = null } = {}) {
  const gd = ctx?.gd || gdOf(m, ps);
  const sum = { atkPct: 0, aspd: 0, dmgMul: 1, artsMul: 1, spMul: 1 };
  const byBond = {};
  const bonds = new Set(Object.keys(ps.bonds || {}));
  if (joining) for (const b of gd.chess(id)?.bonds || []) bonds.add(b);
  let arts = 0;
  for (const b of bonds) {
    const r = allianceReceived(m, ps, ctx, id, b, { joining, assume });
    if (r.tier < 1) continue;
    arts = r.artsShare;
    const p = r.parts;
    if (p.atkPct || p.aspd || p.dmgMul !== 1 || p.artsMul !== 1 || p.spMul !== 1) byBond[b] = p;
    sum.atkPct += p.atkPct;
    sum.aspd += p.aspd;
    sum.dmgMul *= p.dmgMul;
    sum.artsMul *= p.artsMul;
    sum.spMul *= p.spMul;
  }
  const devour = devourMulOf(m, ps, ctx, gd, id, joining);
  return { mul: damageMulOf(sum, arts) * devour, byBond, devour };
}

/**
 * LAY1: the factor the battle-start devour gives unit `id` of her field (with the candidate joining), read on the line
 * her layout copy builds (botPrtsDevour.js devourLineReading: the most measured deals at the back, where it gains the
 * line's base ATK; a knock-out stacker at the front): the marker's damage × (ATK + gained base ATK) / ATK, a member the
 * marks leave down × the share of the battle it is back (the wave's time limit against its redeploy time). 1 when the
 * devour alliance is not active (with the candidate) or the unit is not a member.
 */
function devourMulOf(m, ps, ctx, gd, id, joining) {
  const d = devourAlliance();
  if (!d || isBondBlocked(m, gd, d.id)) return 1;
  const { tier, count } = allianceTierWith(gd, ps, ctx, d.id, joining ? id : null);
  if (tier < 1) return 1;
  const setup = devourSetup(gd, ps, { [d.id]: { active: true, tier, count } });
  if (!setup) return 1;
  const field = fieldOf(gd, ps, joining ? id : null);
  const at = field.findIndex((u) => u.id === id);
  if (at < 0 || !(field[at].rec?.bonds || []).includes(d.id)) return 1;
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  const pieces = field.map((u, i) => ({ uid: i + 1, kind: 'chess', id: u.id, items: u.items }));
  const units = devourUnits(gd, ps, pieces, setup, round);
  const pays = (uid) => defeatStackTraits(gd, field[uid - 1]?.rec)
    .some((t) => t.bonds.some((b) => b === d.id || ps.bonds?.[b]?.active));
  const dv = devourLineReading(setup, units, { pays });
  const seconds = num(m?.wave?.timeLimit, 0);
  return devourFactors(units, dv, Number.isFinite(seconds) ? seconds : 0).get(at + 1) ?? 1;
}

// ---- enabler worth (alliance step 3b) -------------------------------------------------------------------------------
//
// A unit that switches on an alliance's condition for other units is worth the damage it switches on. Accounting (no
// double count, test/match/bot-prts-traits.test.js 'alliance step 3'):
//   - member worth (3a): a candidate's own deals × the multiplier it receives (allianceDamageMul with it joining, its
//     own supply counted, since its own status meets its own condition) — botPrtsEconomy.js needUnitOf;
//   - enabler deals (here): the OTHER fielded units' deals gained with the condition met over not met, never the
//     candidate's own (that is in its member worth); a status condition's gain is shared among its suppliers (the
//     fielded ones plus the candidate: a second supplier is worth half of it, a third a third), an item condition's gain
//     is that of the members its next granted items cover;
//   - both are deals job units added into ONE need line (prtsNeedGain: NEED_JOB_WORTH × min(sum, the deals deficit)),
//     so together they never fill more than the board's damage deficit;
//   - the stacks other units' traits make only with the candidate's status fielded are stack points
//     (stackSupplyPoints 'enables' entries: only while no other supplier is fielded, only for a source that supplies 0
//     now), under the same SUPPLY_POINTS_CAP as the candidate's own stacks; the multiplier above reads the CURRENT
//     stacks, the stacks' future worth stays with stackFunds, so the two do not overlap.

/** The deals job score of a field unit for the coming round (profile row jobs.deals), 0 without a row. */
function dealsOf(m, gd, id) {
  return num(roundRow(m, gd, id)?.jobs?.deals);
}

/** Item-grant traits of `rec` whose next firing comes while she holds it: { amount } per firing (obtain, prep start / end). */
function itemGrantsOf(m, gd, rec) {
  return traitsOf(gd, rec).filter((t) => t.kind === 'item'
    && ['obtain', 'prepStart', 'prepEnd'].includes(t.event)
    && (!t.rounds?.length || t.rounds.some((r) => r >= (m?.round ?? 1))));
}

/**
 * Alliance step 3b: the deals job units candidate `id` switches on for the OTHER units of her field, through the
 * conditions of her alliances at tier 1 or more (botPrtsAllianceTable.js): a `targetStatus` condition when its profile
 * row supplies one of the statuses, a `carriesItem` condition when one of its traits grants items. `parts`: per
 * alliance and condition { bond, condition, gain, suppliers | covers, deals }.
 * @returns {{ deals: number, parts: object[] }}
 */
export function enablerDeals(m, ps, ctx, id) {
  const gd = ctx?.gd || gdOf(m, ps);
  const out = { deals: 0, parts: [] };
  const rec = gd.chess(id);
  if (!rec) return out;
  const own = gd.baseIdOf(id);
  const field = fieldOf(gd, ps).filter((u) => gd.baseIdOf(u.id) !== own);
  const supplied = roundRow(m, gd, id)?.suppliesStatus || {};
  const grants = itemGrantsOf(m, gd, rec);
  for (const b of Object.keys(ps.bonds || {})) {
    const r = allianceRow(b);
    if (!r || !ps.bonds[b]?.active || isBondBlocked(m, gd, b)) continue;
    const conds = new Map();
    for (const e of r.effects) {
      if (e.valued && e.tier <= num(ps.bonds[b].tier, 1)) conds.set(JSON.stringify(e.condition), e.condition);
    }
    for (const c of conds.values()) {
      if (c.type === 'targetStatus' && (c.statuses || []).some((s) => num(supplied[s]) > 0)) {
        const met = { status: Object.fromEntries(c.statuses.map((s) => [s, true])) };
        const unmet = { status: Object.fromEntries(c.statuses.map((s) => [s, false])) };
        let gain = 0;
        for (const u of field) {
          const d = dealsOf(m, gd, u.id);
          if (!(d > 0)) continue;
          gain += d * (allianceDamageMul(m, ps, ctx, u.id, { assume: met }).mul
            - allianceDamageMul(m, ps, ctx, u.id, { assume: unmet }).mul);
        }
        const suppliers = statusSuppliers(m, gd, field, c.statuses).length;
        const deals = gain / (suppliers + 1);
        if (deals > 0) out.parts.push({ bond: b, condition: c.type, gain, suppliers, deals });
        out.deals += Math.max(0, deals);
      } else if (c.type === 'carriesItem' && c.items === 'any' && grants.length) {
        // the members carrying nothing, best gain first; the loose items she already holds cover the first ones
        const gains = [];
        for (const u of field) {
          if (u.items.length || !receivesAsMember(gd, ps, u.rec, b)) continue;
          const d = dealsOf(m, gd, u.id);
          const g = d * (allianceDamageMul(m, ps, ctx, u.id, { assume: { items: 1 } }).mul
            - allianceDamageMul(m, ps, ctx, u.id, { assume: { items: 0 } }).mul);
          if (g > 0) gains.push(g);
        }
        gains.sort((x, y) => y - x);
        const held = heldLooseItems(gd, ps, (it) => !!it);
        const next = grants.reduce((s, t) => s + num(t.amount, 1), 0);
        const covered = gains.slice(held, held + next);
        const deals = covered.reduce((s, g) => s + g, 0);
        if (deals > 0) out.parts.push({ bond: b, condition: c.type, gain: deals, covers: covered.length, deals });
        out.deals += deals;
      }
    }
  }
  return out;
}

/**
 * Stacks per battle other fielded units' traits make only with candidate `rec`'s statuses on enemies: their battle
 * stack traits (and traits they hand on) that fire on a status entry the candidate's row supplies, on an alliance she
 * has active, read at the default one entry per battle × the chance × the stacks per entry (defaultBattleEvents with
 * the candidate as the only supplier). Only while no other fielded unit supplies that status and the source supplies
 * that alliance nothing now (the first supplier's worth). Map alliance → stacks.
 */
function enabledStacks(m, ps, ctx, rec) {
  const gd = ctx.gd;
  const out = new Map();
  const own = gd.baseIdOf(rec.chessId ?? rec.id);
  const supplied = roundRow(m, gd, rec.chessId ?? rec.id)?.suppliesStatus || {};
  const field = fieldOf(gd, ps).filter((u) => gd.baseIdOf(u.id) !== own);
  for (const u of field) {
    const now = recurringSupply(m, ps, ctx, u.rec);
    for (const t of traitsOf(gd, u.rec)) {
      const g = t.kind === 'battleStacks' ? t : (grantBonds(t).length && hasGrantReceiver(ctx, ps, u.rec, t) ? t.grants : null);
      if (!g || g.trigger !== EVENT_STATUS_ENTRY || !g.status || !(num(supplied[g.status]) > 0)) continue;
      if (statusSuppliers(m, gd, field, [g.status]).length) continue;
      const n = g.cap ? Math.min(g.cap, g.prob * g.perEvent) : g.prob * g.perEvent;
      for (const b of g.bonds) {
        if (!ps.bonds?.[b]?.active || (now.get(b) || 0) > 0) continue;
        out.set(b, (out.get(b) || 0) + n);
      }
    }
  }
  return out;
}

// ---- item worth on her board (row 8d) -----------------------------------------------------------------------------

/** Copies of item `itemId` she holds: in the hand / temp row and equipped on her operators. */
export function heldItemCopies(ps, itemId) {
  let n = 0;
  for (const p of [...(ps.hand || []), ...(ps.temp || [])]) {
    if (p?.kind === 'item' && p.id === itemId) n++;
  }
  for (const p of ps.allChess()) {
    for (const it of p.items || []) if (it?.id === itemId) n++;
  }
  return n;
}

/** Items she holds unequipped in the hand / temp row whose record matches `pred`. */
function heldLooseItems(gd, ps, pred) {
  return [...(ps.hand || []), ...(ps.temp || [])].filter((p) => p?.kind === 'item' && pred(gd.item(p.id))).length;
}

/** Equipment slots free on her fielded operators (gamedata equipPerChess each). */
function freeCarrierSlots(gd, ps) {
  let n = 0;
  for (const p of boardPieces(ps)) n += Math.max(0, gd.equipPerChess - (p.items || []).length);
  return n;
}

/** Members an alliance she plays still needs to its top threshold (ps.bonds count, which counts item members), or 0. */
function membersNeeded(m, gd, ps, bondId) {
  if (!bondId || isBondBlocked(m, gd, bondId)) return 0;
  const st = ps.botStrategyState?.prts || {};
  const plays = bondId === st.focus || isPrtsSecond(st, bondId) || !!ps.bonds?.[bondId]?.active;
  if (!plays) return 0;
  const th = gd.bond(bondId)?.thresholds;
  const top = Array.isArray(th) && th.length ? th[th.length - 1] : 0;
  return Math.max(0, top - (ps.bonds?.[bondId]?.count ?? 0));
}

/** Item categories whose copy is valued at the item's price without reading its effect on her board (report aid). */
export const ITEM_PRICE_CATEGORIES = Object.freeze(['RECRUIT', 'BOND', 'MAGIC']);

/** Combat equipment categories scored on deployed carriers (data/items.json category). */
export const COMBAT_ITEM_CATEGORIES = Object.freeze(['STAT', 'ON_HIT', 'SP', 'SURVIVAL', 'SET', 'BOND_SIGNATURE']);

function hasLegalCombatCarrier(m, gd, ps, it) {
  const forbidsDiy = itemForbidsDiy(it);
  const reqBond = it.requiresBondId || null;
  for (const p of boardPieces(ps)) {
    if (p?.kind !== 'chess') continue;
    if ((p.items || []).length >= gd.equipPerChess) continue;
    const c = gd.chess(p.id);
    if (!c) continue;
    if (forbidsDiy && chessIsDiy(c)) continue;
    if (reqBond && !pieceBonds(gd, p, m?.rules).includes(reqBond)) continue;
    return true;
  }
  return false;
}

/**
 * Row 8d: what the next copy of item `itemId` is worth on her board now, in funds, from the item's own data
 * (data/items.json category, giveBondId, canGiveBond, buffs), with `held` copies she would already hold (diminishing:
 * a copy past what the board can use is worth nothing). Items cannot be sold (DESIGN §6.2 "items not sellable"), so a
 * copy of no use is worth 0, its sale.
 *  - an item that gives an alliance (giveBondId): its price while that alliance she plays still needs a member for each
 *    copy (membersNeeded; the game's own count includes item members, bondsMeta.js computeBonds);
 *  - an item that adds the alliance of the carrier's other item (canGiveBond, no giveBondId): its price while she holds
 *    a paired alliance item of an alliance still needing members, a carrier slot is free, and copies stay below both;
 *    the strength of fielding a stronger outsider as the member is not counted [unverified: no model of it here];
 *  - combat equipment (STAT, ON_HIT, SP, SURVIVAL, SET): its price while a fielded operator has a free slot for it;
 *  - economy items: their funds (equip_destory_gain_random_coin the mean of bb.min..max; gain_coin_when_round_start
 *    bb.count a round over the rounds left; use_equip_gain_coin_when_next_round_start bb.count), else the price;
 *  - ITEM_PRICE_CATEGORIES (each copy brings its own operator, layers or effect): the price; any other: 0.
 */
export function itemWorthOnBoard(m, ps, ctx, itemId, { held = null } = {}) {
  const gd = ctx.gd;
  const it = gd.item(itemId);
  if (!it) return 0;
  const price = gd.itemPrice(itemId);
  const have = held ?? heldItemCopies(ps, itemId);
  if (it.giveBondId) return have < membersNeeded(m, gd, ps, it.giveBondId) ? price : 0;
  if (it.canGiveBond) {
    const paired = new Map();
    for (const p of [...(ps.hand || []), ...(ps.temp || []), ...ps.allChess().flatMap((c) => c.items || [])]) {
      const b = p?.kind === 'item' ? gd.item(p.id)?.giveBondId : null;
      if (b && membersNeeded(m, gd, ps, b) > 0) paired.set(b, (paired.get(b) || 0) + 1);
    }
    const pairs = [...paired].reduce((s, [b, n]) => s + Math.min(n, membersNeeded(m, gd, ps, b)), 0);
    return have < pairs && freeCarrierSlots(gd, ps) > 0 ? price : 0;
  }
  const cat = it.category;
  if (COMBAT_ITEM_CATEGORIES.includes(cat)) {
    if ((it.requiresBondId || itemForbidsDiy(it)) && !hasLegalCombatCarrier(m, gd, ps, it)) return 0;
    // the copies past what she holds now wait unequipped too, beside the loose equipment already in the hand
    const loose = heldLooseItems(gd, ps, (r) => COMBAT_ITEM_CATEGORIES.includes(r?.category));
    const extra = Math.max(0, have - heldItemCopies(ps, itemId));
    return loose + extra < freeCarrierSlots(gd, ps) ? price : 0;
  }
  if (cat === 'ECONOMY') {
    for (const b of it.buffs || []) {
      if (b.key === 'equip_destory_gain_random_coin') return (num(b.bb?.min) + num(b.bb?.max)) / 2;
      if (b.key === 'gain_coin_when_round_start') return num(b.bb?.count) * Math.max(0, gd.bossRound - m.round);
      if (b.key === 'use_equip_gain_coin_when_next_round_start') return num(b.bb?.count);
    }
    return price;
  }
  return ITEM_PRICE_CATEGORIES.includes(cat) ? price : 0;
}

function itemOptions(gd, t) {
  if (t.item) return gd.item(t.item) ? [[t.item, 1]] : [];
  const pool = t.pool ? gd.choices?.pools?.[t.pool] : null;
  if (Array.isArray(pool?.weighted)) return pool.weighted.filter(([id]) => gd.item(id));
  if (Array.isArray(pool?.items)) return pool.items.filter((id) => gd.item(id)).map((id) => [id, 1]);
  return [];
}

/** Funds of `n` granted copies of an item trait `t` on her board (itemWorthOnBoard per copy, pools by their weights). */
function grantedItemFunds(m, ps, ctx, t, n) {
  const gd = ctx.gd;
  const options = itemOptions(gd, t);
  const wsum = options.reduce((s, [, w]) => s + w, 0);
  if (!(wsum > 0) || !(n > 0)) return 0;
  let total = 0;
  for (const [id, w] of options) {
    const copies = n * (w / wsum);
    const base = heldItemCopies(ps, id);
    const whole = Math.floor(copies);
    let f = 0;
    for (let k = 0; k < Math.min(whole, 64); k++) f += itemWorthOnBoard(m, ps, ctx, id, { held: base + k });
    if (copies > whole) f += (copies - whole) * itemWorthOnBoard(m, ps, ctx, id, { held: base + whole });
    total += f;
  }
  return total;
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
const REFRESH_CHAIN_CAP = 6;
const INACTIVE_TRIGGER_STACK_DISCOUNT = 0.5;

/**
 * Funds worth of `amount` free refreshes under active `bond_refresh_shop_next_free` chaining (geometric E[free] =
 * p / (1 - p) capped at 6× per refresh, matching addon/meta.js:138-147 and botPrtsSecondAlliance.js) plus marginal
 * stacks from owned refresh-counter / nth-refresh garrisons.
 */
function refreshRewardFunds(m, ps, ctx, amount) {
  const gd = ctx?.gd || gdOf(m, ps);
  if (!(amount > 0)) return 0;
  const price = Math.max(0, num(gd.refreshPrice, 1));
  let missProb = 1;
  for (const id of gd.bondIds || []) {
    if (!ps.bonds?.[id]?.active) continue;
    const layers = ps.layers?.[id] ?? ps.bonds[id].layers ?? 0;
    for (const buff of gd.bond(id)?.buffs || []) {
      if (buff?.key !== 'bond_refresh_shop_next_free') continue;
      const bb = buff.bb || {};
      const pRaw = num(bb.baseprob, 0) + num(bb.prob, 0) * Math.max(0, layers);
      const p = Math.min(0.95, Math.max(0, pRaw));
      if (p > 0) missProb *= (1 - p);
    }
  }
  const chainP = Math.min(0.95, Math.max(0, 1 - missProb));
  const extraFree = chainP > 0 ? Math.min(amount * REFRESH_CHAIN_CAP, amount * (chainP / (1 - chainP))) : 0;
  const effectiveRefreshes = amount + extraFree;
  let total = effectiveRefreshes * price;

  const nowRef = num(ps.round?.refreshes, 0);
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  for (const p of ps.allChess?.() || []) {
    const rec = gd.chess(p.id);
    if (!rec) continue;
    for (const t of traitsOf(gd, rec)) {
      if (t.kind !== 'stacks') continue;
      if (t.inBoard && !onBoard.has(p.uid)) continue;
      let marginal = 0;
      if (t.counter === 'refreshes' && num(t.rate) > 0) {
        const rate = num(t.rate);
        if (t.cap) {
          marginal = Math.max(0, Math.min(t.cap, (nowRef + effectiveRefreshes) * rate) - Math.min(t.cap, nowRef * rate));
        } else {
          marginal = effectiveRefreshes * rate;
        }
      } else if (num(t.nthRefresh) > 0 && num(t.amount) > 0
        && nowRef < t.nthRefresh && nowRef + effectiveRefreshes >= t.nthRefresh) {
        marginal = num(t.amount);
      }
      if (!(marginal > 0)) continue;
      const bonds = t.target === 'own' ? (rec.bonds || []) : (t.bonds || []);
      for (const b of bonds) {
        if (t.requireActive && !ps.bonds?.[b]?.active) continue;
        total += marginal * stackFunds(m, ps, ctx, b);
      }
    }
  }
  return total;
}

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
    const push = (kind, amount, funds, bond = null, extra = null) => rewards.push({
      on: event,
      kind,
      bond,
      amount,
      funds,
      trait: t.garrisonId,
      ...(extra || {}),
    });
    if (t.kind === 'funds') {
      const hasNextRound = !isLastMatchRound(m, gd);
      if (t.pending && !hasNextRound) {
        push('funds', 0, 0, null, { pending: true });
      } else {
        push('funds', t.amount * times, t.amount * times, null, t.pending ? { pending: true } : null);
      }
    }
    else if (t.kind === 'refresh') {
      const n = t.amount * times;
      const funds = prtsEffectivePolicy(m, ps).valuesRefreshChainRewards(m, ps)
        ? refreshRewardFunds(m, ps, ctx, n)
        : n * Math.max(0, num(gd.refreshPrice, 1));
      push('refresh', n, funds);
    }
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
      // row 8d: each copy by what it changes on her board now (itemWorthOnBoard), not its shop price every time
      push('item', t.amount * times, grantedItemFunds(m, ps, ctx, t, t.amount * times));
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

// ---- battle stack sources (playbook UV1: a way to gain stacks) -----------------------------------------------------

/**
 * A battle stack trait read by its per-battle cap, as before the event reading: a native trait with a cap and no
 * chance per event, on an event other than a deploy. A trait on deploy (EVENT_DEPLOY: bond_add_count a deploy, at
 * most max_add_count_per_battle, server/sim/content/garrisons/battle.js:356-361) reaches its cap only when the unit is
 * deployed often enough (Degenbrecher +8 a deploy, at most 24: three deploys), and a battle deploys each fielded unit
 * once unless something redeploys it (playbook UV23): it is read by deploys × gain a deploy, up to its cap
 * (battleStacksPerBattle, deployStackTraits). Any other battle stack trait (no cap, a chance per event, or a trait
 * handed to another operator) is read by its expected stacks per battle.
 */
function capReadTrait(t) {
  return t.kind === 'battleStacks' && !!t.cap && !(t.prob < 1) && t.trigger !== EVENT_DEPLOY;
}

/**
 * Playbook UV23: the stack traits of `rec` that fire on each deploy (EVENT_DEPLOY), as { bonds, perDeploy, cap }:
 * `perDeploy` = chance × bond_add_count, `cap` = max_add_count_per_battle (null: none). A redeploy is a deploy, so
 * `deploys` deploys in a battle give min(cap, deploys × perDeploy) stacks to each alliance of `bonds`.
 */
export function deployStackTraits(gd, rec) {
  return traitsOf(gd, rec)
    .filter((t) => t.kind === 'battleStacks' && t.trigger === EVENT_DEPLOY)
    .map((t) => ({ bonds: t.bonds, perDeploy: t.prob * t.perEvent, cap: t.cap }));
}

/**
 * Playbook UV31: the stack traits of `rec` that fire when the holder itself is knocked out (EVENT_SELF_DEAD:
 * server/sim/content/garrisons/battle.js:305-326 fires on `death` with reason 'killed' only, and on a 替身 swap for a text
 * that names one), as { bonds, perKo, cap }: `perKo` = chance × bond_add_count, `cap` = max_add_count_per_battle (null:
 * none; the data's knock-out traits carry none, data/garrisons.json garrison_40 / 46 / 75). The stacks go to the listed
 * alliances that are active (fireGain `requireActive: true`, :217-219).
 */
export function defeatStackTraits(gd, rec) {
  return traitsOf(gd, rec)
    .filter((t) => t.kind === 'battleStacks' && t.trigger === EVENT_SELF_DEAD)
    .map((t) => ({ bonds: t.bonds, perKo: t.prob * t.perEvent, cap: t.cap }));
}

/** The alliances a trait hands to a receiver feeds in battle (a grant's given battleStacks trait), or []. */
function grantBonds(t) {
  return t.kind === 'grant' && t.grants?.kind === 'battleStacks' ? t.grants.bonds : [];
}

/**
 * Row UV4 sibling: keep what the planner's first rehearsal of this round gained per alliance (`sim.layerGains`, the
 * BattleResult perPlayer `layerGains`) and the operators that fought it (`sim.pp.unitStats`, kind 'op'), so the
 * stack reader can split an event trait's measured stacks over its sources (battleRecord). Cleared without a result.
 * @param {any} m @param {any} ps @param {null | { layerGains?: object, pp?: any }} sim
 */
export function prtsNoteBattleGains(m, ps, sim) {
  const st = prtsState(ps);
  const pp = sim?.pp;
  if (!pp || !Number.isInteger(m?.round)) {
    st.battleGains = null;
    return;
  }
  st.battleGains = {
    round: m.round,
    gains: { ...(sim.layerGains || pp.layerGains || {}) },
    units: (pp.unitStats || []).filter((u) => u && u.kind === 'op' && typeof u.defId === 'string').map((u) => u.defId),
  };
}

/**
 * The seat's latest battle with recorded stack gains: this round's first rehearsal (prtsNoteBattleGains), else her own
 * last real battle (Match lastResults, kept through the prep until the next combat starts: match/combat.js). Null
 * without either. { gains: { bondId: n }, units: chess ids of the operators that fought }.
 */
function battleRecord(m, ps) {
  const st = ps?.botStrategyState?.prts?.battleGains;
  if (st && st.round === m?.round) return st;
  const r = m?.lastResults instanceof Map ? m.lastResults.get(ps.playerId) : null;
  if (!r || !Array.isArray(r.unitStats)) return null;
  const units = r.unitStats.filter((u) => u && u.kind === 'op' && typeof u.defId === 'string').map((u) => u.defId);
  return { gains: r.layerGains || {}, units };
}

/**
 * Stacks of `bondId` one event source gained in her latest battle (battleRecord), or null when that battle had no
 * event source of it (no battle with such a source yet). The alliance's battle gain, less the caps of the cap-read
 * traits that fought (capReadTrait: counted at their cap, so their share is taken out at most), split evenly over the
 * event sources that fought (battle stack traits read by events, and operators that hand one to a receiver). The
 * result has no per-unit attribution (BattleResult layerGains is per alliance), hence the even split. Cached on ctx.
 */
function observedSourceShare(m, ps, ctx, bondId) {
  const memo = ctx._battleShare || (ctx._battleShare = new Map());
  if (memo.has(bondId)) return memo.get(bondId);
  const gd = ctx.gd;
  const record = battleRecord(m, ps);
  let share = null;
  if (record) {
    let fixed = 0;
    let sources = 0;
    for (const id of record.units) {
      for (const t of traitsOf(gd, gd.chess(id))) {
        if (t.kind === 'battleStacks' && t.bonds.includes(bondId)) {
          if (capReadTrait(t)) fixed += t.cap;
          else sources++;
        } else if (grantBonds(t).includes(bondId)) {
          sources++;
        }
      }
    }
    if (sources > 0) share = Math.max(0, (Number(record.gains?.[bondId]) || 0) - fixed) / sources;
  }
  memo.set(bondId, share);
  return share;
}

/**
 * Default events per battle of an event trait before her first battle with such a source (bot tuning, conservative,
 * for the owner's review): a status entry (EVENT_STATUS_ENTRY) counts one entry per unit of her board (and `rec`, the
 * unit valued) whose profile row of this round measured that status on enemies (data/prts-unit-profiles.json
 * `suppliesStatus`, status-seconds > 0): a supplier puts it on at least once; a deploy event (EVENT_DEPLOY) counts the
 * one deploy at the battle's start; any other event (skill use, kills, knock-outs, ammo) counts 0 until a battle
 * measures it (observedSourceShare).
 */
function defaultBattleEvents(m, ps, ctx, rec, t) {
  if (t.trigger === EVENT_DEPLOY) return 1;
  if (t.trigger !== EVENT_STATUS_ENTRY || !t.status) return 0;
  const gd = ctx.gd;
  const round = Number.isInteger(m?.round) && m.round > 0 ? m.round : 1;
  const pieceIds = boardPieces(ps).map((p) => p.id);
  const own = rec ? (rec.chessId ?? rec.id) : null;
  if (own && !pieceIds.some((x) => gd.baseIdOf(x) === gd.baseIdOf(own))) pieceIds.push(own);
  let n = 0;
  for (const id of pieceIds) {
    const row = prtsUnitRow(gd, id, { round });
    if (num(row?.suppliesStatus?.[t.status]) > 0) n++;
  }
  return n;
}

/**
 * Expected stacks of `bondId` per battle from battle trait `t` of `rec`: its cap for a cap-read trait (as before);
 * otherwise what one source gained in her latest battle (observedSourceShare), else the default events
 * (defaultBattleEvents) × the chance per event × the stacks per event; never above the trait's cap.
 */
function battleStacksPerBattle(m, ps, ctx, rec, t, bondId) {
  if (capReadTrait(t)) return t.cap;
  const seen = observedSourceShare(m, ps, ctx, bondId);
  const n = seen ?? defaultBattleEvents(m, ps, ctx, rec, t) * t.prob * t.perEvent;
  return t.cap ? Math.min(n, t.cap) : n;
}

/**
 * True when her board (other than `rec`'s own operator) holds a receiver for grant `t`: a member of one of its
 * check bonds, or any other operator when it names none.
 */
function hasGrantReceiver(ctx, ps, rec, t) {
  const gd = ctx.gd;
  const own = gd.baseIdOf(rec.chessId ?? rec.id);
  return boardPieces(ps).some((p) => {
    if (gd.baseIdOf(p.id) === own) return false;
    if (!t.checkBond.length) return true;
    return (gd.chess(p.id)?.bonds || []).some((b) => t.checkBond.includes(b));
  });
}

/**
 * Average shop unit price at shop level `level`, copy-weighted over the pool's remaining entries of tiers up to `level`
 * (matching `shopRollChance`). Falls back to `min(max(1, level), 4)` when the match has no pool or no copies left.
 */
function avgUnitPrice(m, gd, level) {
  const lv = Math.max(1, num(level, 1));
  if (m?.pool?.entries && typeof gd?.chessPrice === 'function') {
    let total = 0;
    let cost = 0;
    for (const [id, e] of m.pool.entries) {
      if (e.tier <= lv && e.left > 0) {
        total += e.left;
        cost += e.left * gd.chessPrice(id);
      }
    }
    if (total > 0) return cost / total;
  }
  return Math.min(lv, 4);
}

/**
 * Expected round counters for a typical prep `roundOffset` rounds from now (playbook UV29).
 * `spent` reads the round's income; `refreshes` and `histBuys` come from match stats (never fabricating refreshes when
 * none occurred). Before the seat has any recorded buy history (`ps.stats.buys === 0`, e.g. R1 or a fresh seat),
 * `obtained` falls back to `spent / (avgUnitPrice + 1)`.
 */
export function expectedRoundCounters(m, ps, gd, { roundOffset = 0 } = {}) {
  const round = Math.max(1, num(m?.round, 1));
  const past = Math.max(1, round - 1);
  const targetRound = round + Math.max(0, num(roundOffset, 0));
  const spent = Math.max(0, num(gd?.income?.(targetRound), num(ps?.round?.spent, 0)));
  const refreshes = num(ps?.stats?.refreshes) / past;
  const histBuys = num(ps?.stats?.buys) / past;
  const obtained = (ps?.stats?.buys ?? 0) > 0
    ? histBuys
    : (spent / (avgUnitPrice(m, gd, ps?.shop?.level) + 1));
  return { spent, refreshes, obtained };
}

/** Current-round counters floored at expectedRoundCounters so prep-start buy scoring values counter-driven makers. */
function prepSupplyCounters(m, ps, gd) {
  const expected = expectedRoundCounters(m, ps, gd);
  return {
    spent: Math.max(num(ps?.round?.spent, 0), expected.spent),
    obtained: Math.max(num(ps?.round?.gainedChess, 0), expected.obtained),
    refreshes: Math.max(num(ps?.round?.refreshes, 0), expected.refreshes),
  };
}

/**
 * The count a counter-driven stack trait fires with in a typical prep to come (playbook UV29, the stack projection):
 * `counters` holds the seat's expected round counters ({ spent, refreshes, obtained }: funds spent, refreshes and
 * operators gained a prep); a counter it does not hold, or one that is not a round counter (shop level, hand, rows),
 * is read as it stands now (counterValue).
 */
function projectedCount(m, ps, t, rec, counters) {
  if (!counters) return null;
  if (t.counter === 'spent' && Number.isFinite(counters.spent)) return Math.floor(counters.spent / (t.per || 1));
  if (t.counter === 'refreshes' && Number.isFinite(counters.refreshes)) return counters.refreshes;
  if (t.counter === 'obtained' && Number.isFinite(counters.obtained)) return counters.obtained;
  return null;
}

/**
 * Stacks per alliance one prep of holding `rec` on the board supplies (prep start / prep end stack traits and the
 * battle stacks its traits give: battleStacksPerBattle; a trait it hands to one receiver of her board counts as its
 * own, read the same way); recurring sources only. `counters`: expected round counters for a prep to come
 * (projectedCount; null reads the counters of this round); `only`: 'prep' (prep start / prep end traits) or 'battle'
 * (battle stacks and grants), null for both.
 */
export function recurringSupply(m, ps, ctx, rec, { fielded = true, counters = null, only = null } = {}) {
  const gd = ctx.gd;
  const out = new Map();
  const add = (b, n) => {
    if (n > 0) out.set(b, (out.get(b) || 0) + n);
  };
  for (const t of traitsOf(gd, rec)) {
    if (t.inBoard && !fielded) continue;
    const prepTrait = t.kind === 'stacks' && (t.event === 'prepStart' || t.event === 'prepEnd');
    if ((only === 'prep' && !prepTrait) || (only === 'battle' && prepTrait)) continue;
    if (prepTrait) {
      for (const [b, n] of stacksOf(m, ps, t, rec, projectedCount(m, ps, t, rec, counters))) {
        if (t.requireActive && !activeOrLit(gd, ps, ctx, b, rec)) continue;
        add(b, n);
      }
    } else if (t.kind === 'battleStacks') {
      for (const b of t.bonds) {
        if (activeOrLit(gd, ps, ctx, b, rec)) add(b, battleStacksPerBattle(m, ps, ctx, rec, t, b));
      }
    } else if (grantBonds(t).length && hasGrantReceiver(ctx, ps, rec, t)) {
      for (const b of grantBonds(t)) {
        if (activeOrLit(gd, ps, ctx, b, rec)) add(b, battleStacksPerBattle(m, ps, ctx, rec, t.grants, b));
      }
    }
  }
  return out;
}

/**
 * Stacks per alliance one obtain of `rec` gives (its obtain stack traits, garrisons/meta.js on SERVER_GAIN), before
 * the Investor-type repeat (obtainRepeat); `requireActive` traits only for an alliance active or lit (activeOrLit).
 */
export function obtainStackGains(m, ps, ctx, rec) {
  const gd = ctx.gd;
  const out = new Map();
  for (const t of traitsOf(gd, rec)) {
    if (t.kind !== 'stacks' || t.event !== 'obtain') continue;
    for (const [b, n] of stacksOf(m, ps, t, rec)) {
      if (t.requireActive && !activeOrLit(gd, ps, ctx, b, rec)) continue;
      if (n > 0) out.set(b, (out.get(b) || 0) + n);
    }
  }
  return out;
}

/** Alliance id → owned bases that supply it stacks every prep (recurringSupply of what she holds; cached on ctx). */
export function ownedSupplyMap(m, ps, ctx) {
  if (ctx._traitSupply) return ctx._traitSupply;
  const gd = ctx.gd;
  const out = new Map();
  const counters = prepSupplyCounters(m, ps, gd);
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  const seen = new Set();
  for (const p of ps.allChess()) {
    const base = gd.baseIdOf(p.id);
    const key = `${base}|${onBoard.has(p.uid) ? 1 : 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [b, n] of recurringSupply(m, ps, ctx, gd.chess(p.id), { fielded: onBoard.has(p.uid), counters })) {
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
  const counters = prepSupplyCounters(m, ps, gd);
  for (const [b, per] of recurringSupply(m, ps, ctx, rec, { counters })) {
    const others = [...(supply.get(b)?.keys() || [])].filter((x) => x !== base);
    const otherPer = others.reduce((s, x) => s + (supply.get(b).get(x) || 0), 0);
    const stacks = per * preps;
    const w = stackFunds(m, ps, ctx, b, { joining: rec, projected: (per + otherPer) * preps });
    const pts = stacks * w * POINTS_PER_FUND * (others.length ? SUPPLY_SHARED_W : SUPPLY_SOLE_W);
    if (pts > 0) out.bonds.push({ bond: b, perPrep: per, stacks, fundsPerStack: w, sole: !others.length, points: pts });
    out.points += pts;
  }
  // alliance step 3b: the stacks other fielded units make only with this unit's status on enemies (enabledStacks),
  // weighed like its own stacks (sole while no owned unit supplies that alliance now)
  for (const [b, per] of enabledStacks(m, ps, ctx, rec)) {
    const others = [...(supply.get(b)?.keys() || [])].filter((x) => x !== base);
    const stacks = per * preps;
    const w = stackFunds(m, ps, ctx, b, { projected: stacks });
    const pts = stacks * w * POINTS_PER_FUND * (others.length ? SUPPLY_SHARED_W : SUPPLY_SOLE_W);
    if (pts > 0) out.bonds.push({ bond: b, perPrep: per, stacks, fundsPerStack: w, enables: true, points: pts });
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

// ---- re-trigger engine (rows 8c, 8d) -------------------------------------------------------------------------------
//
// A re-trigger source runs other operators' event traits again: a strategy buff (data/bands.json, run by
// server/sim/content/bands/meta.js) or an operator trait (kind 'trigger' above, run by garrisons/meta.js). The engine
// is a when-obtained operator each source fires every round: its obtain reward again, plus what the free units bring.

/**
 * Strategy buff keys that fire other operators' traits, with when and on whom (server/sim/content/bands/meta.js):
 * round_start_activate_char_chess_effect_in_board runs at onRoundStart the bbStr.event_type traits of bb.count board
 * operators that have one, sorted (b.col - a.col) || (a.row - b.row): the rightmost, then the lowest (row 0 is the bottom).
 */
const BAND_RETRIGGER_KEYS = Object.freeze({
  round_start_activate_char_chess_effect_in_board: Object.freeze({ when: 'roundStart', rule: 'rightmostLowest' }),
});

/**
 * The cap of the engine points one buy adds (prtsBuyScore): all the income the seat still earns before the boss round
 * (gamedata income(r), data config economy: min(3 + r, 12)), in points. An engine is never worth more than every
 * fund the rest of the match pays her; a fixed cap (90 before) flattened the engine operators against each other.
 */
export function enginePointsCap(m, ps, gd) {
  let funds = 0;
  for (let r = m.round + 1; r <= gd.bossRound; r++) funds += Number(gd.income?.(r)) || 0;
  return funds * POINTS_PER_FUND;
}
// Bot tuning (row 8d): the rounds of engine value a fielded engine piece counts in the lineup score (fielding it now
// keeps the trigger position for the next rounds as well), at most the rounds left.
export const ENGINE_LINEUP_ROUNDS = 3;
// Bot tuning (row 8d): the lineup worth per round of a trigger target whose reward reads 0 now (stacks on an alliance
// that is off still bank): one refresh's worth at the data's refresh price of 1, so it beats an empty trigger tile.
export const EMPTY_TRIGGER_FUNDS = 1;

/** The re-trigger buffs of a strategy (its effectRef's record when it borrows another strategy's effect). */
export function bandRetriggers(gd, bandId) {
  const band = bandId ? gd.band(bandId) : null;
  if (!band) return [];
  const src = (band.effectRef && gd.band(band.effectRef)) || band;
  const out = [];
  for (const b of src.buffs || []) {
    const k = BAND_RETRIGGER_KEYS[b?.key];
    if (!k) continue;
    const ev = b.bbStr?.event_type || 'SERVER_GAIN';
    out.push({
      source: 'band',
      id: src.bandId ?? bandId,
      key: b.key,
      when: k.when,
      rule: k.rule,
      fires: TRAIT_EVENTS[ev] || 'other',
      count: Math.max(1, num(b.bb?.count, 1)),
    });
  }
  return out;
}

/** The re-trigger traits of an operator record: which event of whom it fires (the copy traits are not re-triggers). */
export function operatorRetriggers(gd, rec) {
  return traitsOf(gd, rec).filter((t) => t.kind === 'trigger' && t.rule !== 'copyFront').map((t) => ({
    source: 'operator',
    id: t.garrisonId,
    when: t.event,
    rule: t.rule,
    fires: t.fires,
    count: t.count,
    inBoard: t.inBoard,
  }));
}

/**
 * Every re-trigger source of the data (a test and report aid): the strategies' buffs and the operators' traits, normal
 * and elite records, and the operators whose obtain traits a source can fire (those with an obtain reward).
 */
const retriggerTableCache = new WeakMap();

const copyFrontOperatorsCache = new WeakMap();

/**
 * Pure P1 helper: base IDs of visible operators whose traits include a `copyFront` trigger,
 * partitioned into `prepStart`, `prepEnd`, and deduplicated `all`.
 * @param {any} gd
 * @returns {{ prepStart: string[], prepEnd: string[], all: string[] }}
 */
export function copyFrontOperators(gd) {
  if (!gd || typeof gd !== 'object') {
    return { prepStart: [], prepEnd: [], all: [] };
  }
  const cached = copyFrontOperatorsCache.get(gd);
  if (cached) return cached;
  const prepStart = [];
  const prepEnd = [];
  const all = new Set();
  for (const base of gd.visibleChess || []) {
    const rec = typeof gd.chess === 'function' ? gd.chess(base) : null;
    if (!rec) continue;
    let hasStart = false;
    let hasEnd = false;
    for (const t of traitsOf(gd, rec)) {
      if (t.kind !== 'trigger' || t.rule !== 'copyFront') continue;
      if (t.event === 'prepStart') hasStart = true;
      else if (t.event === 'prepEnd') hasEnd = true;
    }
    if (hasStart) {
      prepStart.push(base);
      all.add(base);
    }
    if (hasEnd) {
      prepEnd.push(base);
      all.add(base);
    }
  }
  const out = { prepStart, prepEnd, all: [...all] };
  copyFrontOperatorsCache.set(gd, out);
  return out;
}

const engineRoleCache = new WeakMap();

/**
 * Pure P1 classifier for an operator's engine role, derived solely from `data/garrisons.json`
 * and `data/bonds.json` engine buff keys (cached per `gd` object and `rec.id`).
 * @param {any} gd
 * @param {any} rec
 */
export function classifyEngineRole(gd, rec) {
  const empty = Object.freeze({
    isEnginePrinter: false,
    targetEngineBonds: Object.freeze([]),
    isConverter: false,
    isRetrigger: false,
    isCopyPrepStart: false,
    isCopyPrepFin: false,
    isBattleStackDoubler: false,
    isPositionStacker: false,
    isBattleStackGrant: false,
    isPrepStart: false,
    isPrepFin: false,
    isInBattle: false,
  });
  if (!gd || !rec || typeof gd.garrison !== 'function') return empty;
  let byId = engineRoleCache.get(gd);
  if (!byId) {
    byId = new Map();
    engineRoleCache.set(gd, byId);
  }
  const cacheKey = rec.id || '';
  if (cacheKey && byId.has(cacheKey)) return byId.get(cacheKey);

  const engSet = new Set(engineBondIds(gd));
  const targetSet = new Set();
  let isConverter = false;
  let isRetrigger = false;
  let isCopyPrepStart = false;
  let isCopyPrepFin = false;
  let isBattleStackDoubler = false;
  let isPositionStacker = false;
  let isBattleStackGrant = false;
  let isPrepStart = false;
  let isPrepFin = false;
  let isInBattle = false;

  for (const gid of rec.garrisonIds || []) {
    const g = gd.garrison(gid);
    if (!g) continue;
    const key = g.effectKey;
    const bs = g.bbStr || {};

    if (key === 'SERVER_TRIGGER_ANOTHER' || key === 'SERVER_TRIGGER_FRONT_COUNT') isRetrigger = true;
    if (key === 'SERVER_FRONT_SAME_EFFECT_PREP_START') isCopyPrepStart = true;
    if (key === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN') isCopyPrepFin = true;
    if (key === 'SERVER_ADD_BOND_POSITION') isPositionStacker = true;
    if (g.eventType === 'IN_BATTLE' && bs.key === 'act1autochess_gar_event_addition_cnt') {
      isBattleStackDoubler = true;
    }
    const giveId = bs.give_garrison_id ?? bs.give_garrion_id;
    if (g.eventType === 'IN_BATTLE' && giveId) {
      const g2 = gd.garrison(giveId);
      const bs2 = g2?.bbStr || {};
      if (g2 && g2 !== g && g2.eventType === 'IN_BATTLE'
        && (g2.effectKey === 'ADD_BOND' || Boolean(bs2.bond_add_type) || /gar_event_/.test(g2.effectKey || ''))) {
        isBattleStackGrant = true;
      }
    }

    const isBondLayerEffect = key === 'SERVER_ADD_BOND_CHESS_ALL'
      || key === 'SERVER_ADD_BOND_METHOD'
      || key === 'SERVER_ADD_BOND_ROUND_COIN_COST'
      || (typeof g.effectType === 'string' && (g.effectType.startsWith('SERVER_ADD_BOND') || g.effectType === 'ADD_BOND'))
      || (typeof key === 'string' && key.startsWith('SERVER_ADD_BOND'));
    if (!isBondLayerEffect) continue;

    const namedBonds = (key === 'SERVER_ADD_BOND_CHESS_ALL' || key === 'SERVER_ADD_BOND_POSITION')
      ? (Array.isArray(rec.bonds) ? rec.bonds : [])
      : [...ids(bs.bond), ...ids(bs.bond_id)];

    const engHits = namedBonds.filter((b) => engSet.has(b));
    let convertsHere = false;
    if (key === 'SERVER_ADD_BOND_METHOD') {
      const method = bs.add_method;
      if ((method === 'round_gain_char' || method === 'spent') && engHits.length === 0) {
        convertsHere = true;
      }
    } else if (key === 'SERVER_ADD_BOND_ROUND_COIN_COST' && engHits.length === 0) {
      convertsHere = true;
    }

    // Throughput gate: exclude trivial flat stackers (<= 2 stacks/prep or <= 6 cap/battle) from
    // engine-printer / prep-start trigger flags so cheap low-yield units do not hijack engine hunts.
    const bb = g.bb || {};
    const isScalingMethod = key === 'SERVER_ADD_BOND_METHOD'
      && (bs.add_method === 'round_gain_char' || bs.add_method === 'spent' || bs.add_method === 'same_bond_diff_lv');
    const isScalingPrinter = isScalingMethod || key === 'SERVER_ADD_BOND_ROUND_COIN_COST';
    let meetsThroughput = isScalingPrinter;
    if (!meetsThroughput && g.eventType === 'IN_BATTLE') {
      const maxCap = Number(bb.max_add_count_per_battle ?? 0) || 0;
      meetsThroughput = maxCap <= 0 || maxCap >= 10;
    } else if (!meetsThroughput && (g.eventType === 'SERVER_PREP_START' || g.eventType === 'SERVER_PREP_FIN' || key === 'SERVER_ADD_BOND_POSITION')) {
      const flatCount = Number(bb.count ?? bb.add_count ?? bb.layer ?? bb.layers ?? 0) || 0;
      meetsThroughput = flatCount >= 4;
    } else if (!meetsThroughput) {
      meetsThroughput = true;
    }

    if (convertsHere) isConverter = true;
    if (meetsThroughput) {
      for (const b of engHits) targetSet.add(b);
      if (engHits.length > 0 || convertsHere) {
        if (g.eventType === 'SERVER_PREP_START') isPrepStart = true;
        else if (g.eventType === 'SERVER_PREP_FIN') isPrepFin = true;
        else if (g.eventType === 'IN_BATTLE') isInBattle = true;
      }
    }
  }

  const out = Object.freeze({
    isEnginePrinter: targetSet.size > 0 || isConverter,
    targetEngineBonds: Object.freeze([...targetSet]),
    isConverter,
    isRetrigger,
    isCopyPrepStart,
    isCopyPrepFin,
    isBattleStackDoubler,
    isPositionStacker,
    isBattleStackGrant,
    isPrepStart,
    isPrepFin,
    isInBattle,
  });
  if (cacheKey) byId.set(cacheKey, out);
  return out;
}

/**
 * Pure P1 data-driven check: true when merging `chessId` into its golden form strictly downgrades active
 * support utility (either a `copyFront` copier whose golden garrison has identical `effectKey` + `bb` so
 * 2x -> 1x halves output, or a `SERVER_TRIGGER_ANOTHER` -> `SERVER_TRIGGER_FRONT_COUNT` re-trigger that
 * drops 2x triggers on tile 1 down to 1x tile 1 + 1x tile 2 while an obtain engine is active).
 */
export function isHarmfulSupportMerge(m, ps, gd, chessId) {
  if (!ps || !gd || !chessId) return false;
  if (typeof gd.chess !== 'function' || typeof gd.garrison !== 'function' || typeof gd.goldenIdOf !== 'function') {
    return false;
  }
  const rec = gd.chess(chessId);
  if (!rec || rec.isGolden) return false;
  const tag = classifyEngineRole(gd, rec);
  if (!tag.isRetrigger && !tag.isCopyPrepFin && !tag.isCopyPrepStart) return false;

  const base = gd.baseIdOf(chessId);
  const goldId = gd.goldenIdOf(base);
  const goldRec = goldId && goldId !== chessId ? gd.chess(goldId) : null;
  if (!goldRec) return false;

  const garrisonsOf = (r) => (r.garrisonIds || []).map((gid) => gd.garrison(gid)).filter(Boolean);
  const baseGs = garrisonsOf(rec);
  const goldGs = garrisonsOf(goldRec);
  const owned = typeof ps.allChess === 'function' ? ps.allChess() : [];

  if (tag.isCopyPrepFin || tag.isCopyPrepStart) {
    const sigOf = (gs) => gs.map((g) => `${g.effectKey || ''}:${JSON.stringify(g.bb || {})}`).sort();
    const baseSigs = sigOf(baseGs);
    const goldSigs = sigOf(goldGs);
    if (baseSigs.length > 0 && baseSigs.join('|') === goldSigs.join('|')) {
      if (tag.isCopyPrepFin) {
        const hasUncappedConv = owned.some((p) => {
          if (!p || p.kind !== 'chess') return false;
          const pRec = gd.chess(p.id);
          if (!pRec || !classifyEngineRole(gd, pRec).isConverter) return false;
          return converterTargetBonds(gd, pRec).some(
            (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] ?? ps.bonds?.[b]?.layers ?? 0) < BOND_LAYER_CAP,
          );
        });
        if (hasUncappedConv) return true;
        if ((m?.round ?? 0) < (gd.bossRound ?? 14)) {
          const hasPrinter = owned.some((p) => {
            if (!p || p.kind !== 'chess') return false;
            const pRec = gd.chess(p.id);
            return !!pRec && classifyEngineRole(gd, pRec).isEnginePrinter;
          });
          if (hasPrinter) return true;
        }
      }
      if (tag.isCopyPrepStart && !isLastMatchRound(m, gd)) {
        const hasPrepStartEngine = owned.some((p) => {
          if (!p || p.kind !== 'chess') return false;
          const pRec = gd.chess(p.id);
          if (!pRec) return false;
          const pTag = classifyEngineRole(gd, pRec);
          if (pTag.isEnginePrinter && pTag.isPrepStart) return true;
          return !pTag.isRetrigger && traitsOf(gd, pRec).some(
            (t) => t.event === 'prepStart' && t.rule !== 'copyFront' && t.kind !== 'none' && t.kind !== 'stacks',
          );
        });
        if (hasPrepStartEngine) return true;
      }
    }
  }

  if (tag.isRetrigger && !isLastMatchRound(m, gd)) {
    const baseSingleFront = baseGs.some((g) => g.effectKey === 'SERVER_TRIGGER_ANOTHER');
    const goldMultiTile = goldGs.some((g) => g.effectKey === 'SERVER_TRIGGER_FRONT_COUNT');
    if (baseSingleFront && goldMultiTile) {
      const hasBandObtain = bandRetriggers(gd, ps.bandId).some((b) => b.fires === 'obtain');
      const hasObtainUnit = owned.some((p) => p?.kind === 'chess' && hasEconObtainTrait(gd, p.id));
      if (hasBandObtain || hasObtainUnit) return true;
    }
  }

  return false;
}

/**
 * Target alliance IDs that a converter unit's `round_gain_char` or `SERVER_ADD_BOND_ROUND_COIN_COST`
 * garrison actually writes layers to (pure data-driven lookup from `data/garrisons.json`).
 * Falls back to `rec.bonds` when no explicit garrison target bonds are listed.
 * @param {any} gd
 * @param {any} rec
 * @returns {string[]}
 */
export function converterTargetBonds(gd, rec) {
  if (!rec) return [];
  const targets = new Set();
  if (gd && typeof gd.garrison === 'function') {
    for (const gid of rec.garrisonIds || []) {
      const g = gd.garrison(gid);
      if (!g) continue;
      const key = g.effectKey;
      const bs = g.bbStr || {};
      const isRoundGain = key === 'SERVER_ADD_BOND_METHOD' && bs.add_method === 'round_gain_char';
      const isCoinCost = key === 'SERVER_ADD_BOND_ROUND_COIN_COST';
      if (!isRoundGain && !isCoinCost) continue;
      const raw = String(bs.bond ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const b of raw) targets.add(b);
    }
  }
  if (targets.size > 0) return [...targets];
  return Array.isArray(rec.bonds) ? rec.bonds.slice() : [];
}

export function retriggerTable(gd) {
  if (retriggerTableCache.has(gd)) return retriggerTableCache.get(gd);
  const bands = [];
  for (const id of gd.bandIds?.() || []) bands.push(...bandRetriggers(gd, id));
  const operators = [];
  const obtain = [];
  for (const base of gd.visibleChess || []) {
    for (const id of [base, gd.goldenIdOf(base)].filter(Boolean)) {
      const rec = gd.chess(id);
      for (const s of operatorRetriggers(gd, rec)) operators.push({ chessId: id, ...s });
      if (id === base && traitsOf(gd, rec).some((t) => t.event === 'obtain' && t.kind !== 'none' && t.kind !== 'trigger')) {
        obtain.push(id);
      }
    }
  }
  const out = { bands, operators, obtain };
  retriggerTableCache.set(gd, out);
  return out;
}

function unitOptions(gd, t) {
  if (t.chess) return gd.chess(t.chess) ? [[t.chess, 1]] : [];
  const pool = t.pool ? gd.choices?.pools?.[t.pool] : null;
  if (Array.isArray(pool?.weighted)) return pool.weighted.filter(([id]) => gd.chess(id));
  if (Array.isArray(pool?.items)) return pool.items.filter((id) => gd.chess(id)).map((id) => [id, 1]);
  return [];
}

/** Bases of the operators one firing of `rec`'s obtain traits can grant (its SERVER_POOL_CHAR / SERVER_GAIN_CHAR). */
export function grantedBases(gd, rec) {
  const out = new Set();
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== 'obtain' || t.kind !== 'unit') continue;
    for (const [id] of unitOptions(gd, t)) out.add(gd.baseIdOf(id));
  }
  return out;
}

function normalCopies(gd, ps, base) {
  return ps.allChess().filter((p) => p?.kind === 'chess' && !gd.isGolden(p.id) && gd.baseIdOf(p.id) === base).length;
}

/** Stacks the seat's per-obtain prep-end counters give for `n` more operators obtained this round, in funds. */
function obtainedCounterFunds(m, ps, ctx, n) {
  const gd = ctx.gd;
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  let funds = 0;
  for (const p of ps.allChess()) {
    const rec = gd.chess(p.id);
    for (const t of traitsOf(gd, rec)) {
      if (t.kind !== 'stacks' || t.event !== 'prepEnd' || t.counter !== 'obtained') continue;
      if (t.inBoard && !onBoard.has(p.uid)) continue;
      for (const [b, k] of stacksOf(m, ps, t, rec, n)) {
        if (t.requireActive && !ps.bonds?.[b]?.active) continue;
        funds += k * stackFunds(m, ps, ctx, b);
      }
    }
  }
  return funds;
}

/**
 * Stacks the seat's prep-end counters of funds spent give per fund spent (garrisons/meta.js
 * SERVER_ADD_BOND_ROUND_COIN_COST: floor(spent / count) × layer), in funds: what a fund of sale money is worth above its
 * face once she spends it this prep.
 */
function spentCounterRate(m, ps, ctx) {
  const gd = ctx.gd;
  const onBoard = new Set(boardPieces(ps).map((p) => p.uid));
  let funds = 0;
  for (const p of ps.allChess()) {
    const rec = gd.chess(p.id);
    for (const t of traitsOf(gd, rec)) {
      if (t.kind !== 'stacks' || t.event !== 'prepEnd' || t.counter !== 'spent') continue;
      if (t.inBoard && !onBoard.has(p.uid)) continue;
      for (const [b, k] of stacksOf(m, ps, t, rec, 1 / (t.per || 1))) {
        if (t.requireActive && !ps.bonds?.[b]?.active) continue;
        funds += k * stackFunds(m, ps, ctx, b);
      }
    }
  }
  return funds;
}

// Bot tuning (row 8d; the owner 2026-12-19: free units are "funds that would've been spent on just buying them, not
// even looking for them"): the shop refreshes one useful granted unit saves, as a share of the refresh price
// (gamedata refreshPrice). Finding one given card takes refreshes; half of one refresh per unit is a floor that counts
// the saved search without modelling the shop odds.
export const SEARCH_SAVED_SHARE = 0.5;

const tierPriceCache = new WeakMap();
/** The mean shop price of the visible operators of `tier` (data chess.json price via gamedata chessPrice). */
function tierPrice(gd, tier) {
  let byTier = tierPriceCache.get(gd);
  if (!byTier) {
    byTier = new Map();
    tierPriceCache.set(gd, byTier);
  }
  if (byTier.has(tier)) return byTier.get(tier);
  const ids = (gd.visibleChess || []).filter((id) => (gd.tierOf(id) || 1) === tier);
  const v = ids.length ? ids.reduce((s, id) => s + gd.chessPrice(id), 0) / ids.length : 0;
  byTier.set(tier, v);
  return v;
}

/**
 * What a merge's reward offer is worth now: one free pick of tier min(shop level + tierOffset, maxTier) (gamedata
 * rewardOffer, data config economy.rewardOffer; DESIGN §6.2), at that tier's mean shop price. Her current shop level
 * sets the tier, the reason prtsHoldMerge holds a bought third copy below level 3; a granted copy merges on arrival.
 */
function mergeRewardFunds(gd, ps) {
  const ro = typeof gd.rewardOffer === 'function' ? gd.rewardOffer() : { tierOffset: 1, maxTier: 6 };
  const tier = Math.min((ps.shop?.level ?? 1) + (ro.tierOffset ?? 1), ro.maxTier ?? 6);
  return tierPrice(gd, tier);
}

/**
 * The granted-unit stream of one obtain trait `t` fired `perRound` times a round for `rounds` rounds (rows 8c, 8d), in
 * funds over the whole stream. Each option of a random grant counts by its share of the data's weights (choices.json
 * pools[].weighted; a fixed grant, SERVER_GAIN_CHAR bbStr.chess, is one option). A granted copy is useful, and worth its
 * shop price (gamedata chessPrice: the buy it saves) plus SEARCH_SAVED_SHARE of a refresh, when it is (a) merge progress:
 * one of the copies that, with the normal copies she owns, make whole merges within the stream (each merge also pays a
 * reward offer, mergeRewardFunds); (b) one more operator obtained for a per-obtain stack trait on her board (`counter`
 * funds a unit, obtainedCounterFunds, added for every copy); or (d) the first copy of an operator of her focus
 * alliance she does not own while that alliance is below its top threshold. Any other copy is worth its sale (data
 * sellPrice), (c) raised by what a fund spent pays her prep-end counters of funds spent (spentCounterRate).
 * { funds, units, useful, merges }.
 */
function grantStreamFunds(m, ps, ctx, t, { perRound, rounds, counter, spentRate }) {
  const gd = ctx.gd;
  const out = { funds: 0, units: 0, useful: 0, merges: 0 };
  const options = unitOptions(gd, t);
  const wsum = options.reduce((s, [, w]) => s + w, 0);
  if (!(wsum > 0) || !(perRound > 0) || !(rounds > 0)) return out;
  const search = SEARCH_SAVED_SHARE * gd.refreshPrice;
  const reward = mergeRewardFunds(gd, ps);
  const focus = ps.botStrategyState?.prts?.focus ?? null;
  const focusShort = !!focus && (() => {
    const th = gd.bond(focus)?.thresholds;
    const top = Array.isArray(th) && th.length ? th[th.length - 1] : 0;
    return (ps.bonds?.[focus]?.count ?? 0) < top;
  })();
  // the stream's draws: n grants, each option independently by its weight; the copies of one option are binomial, so
  // merges are their expectation (a 6-grant stream with a 10 / 23 option finishes a 3-copy merge about half the time)
  const n = Math.max(0, Math.min(64, Math.round(perRound * rounds)));
  for (const [id, w] of options) {
    const base = gd.baseIdOf(id);
    const p = w / wsum;
    const owned = normalCopies(gd, ps, base);
    const need = gd.mergeCount(base) || 3;
    const mergeable = !!gd.goldenIdOf(base);
    const isMember = focusShort && owned === 0 && (gd.chess(id)?.bonds || []).includes(focus);
    const price = gd.chessPrice(base);
    const sale = Number(gd.chess(id)?.sellPrice ?? 1);
    // binomial pmf, built term by term: pmf(x + 1) = pmf(x) × (n − x) / (x + 1) × p / (1 − p)
    let pmf = (1 - p) ** n;
    for (let x = 0; x <= n; x++) {
      if (x > 0) pmf = p >= 1 ? (x === n ? 1 : 0) : pmf * ((n - x + 1) / x) * (p / (1 - p));
      if (!(pmf > 0)) continue;
      const merges = mergeable ? Math.floor((owned + x) / need) : 0;
      const mergeCopies = Math.max(0, Math.min(x, merges * need - owned));
      const member = isMember ? Math.min(1, x) : 0;
      const useful = counter > 0 ? x : Math.min(x, mergeCopies + member);
      out.funds += pmf * (useful * (price + search) + (x - useful) * sale * (1 + spentRate) + merges * reward + x * counter);
      out.units += pmf * x;
      out.useful += pmf * useful;
      out.merges += pmf * merges;
    }
  }
  return out;
}

/**
 * What one re-trigger of a fielded `rec` pays this seat, in funds, as the average firing of the stream its sources
 * give: `fires` firings a round over the rounds left (at least one; `oneShot` values a single firing with nothing
 * after it). Its obtain rewards other than units come from eventFunds (fielded, the obtain repeat included); its
 * granted units from grantStreamFunds (an elite granting 2 counts 2, × the obtain repeat), so the stream compounds:
 * copies pile up into merges as the rounds go. Every granted unit also counts once for her per-obtain prep-end stack
 * traits (garrisons/meta.js round_gain_char: roundStats().gainedChess; the round's counters reset at startRound,
 * before the round-start re-trigger runs). { funds, units, useful, merges, counters, rewards }.
 */
export function obtainTriggerFunds(m, ps, ctx, rec, { fires = 1, oneShot = false } = {}) {
  const out = { funds: 0, units: 0, useful: 0, merges: 0, counters: 0, rewards: [] };
  if (!rec) return out;
  const gd = ctx.gd;
  const policy = prtsEffectivePolicy(m, ps);
  const st = ps?.botStrategyState?.prts || {};
  const cache = ctx._obtainTrigger || (ctx._obtainTrigger = new Map());
  const key = `${rec.chessId ?? rec.id}|${oneShot ? 'once' : fires}|${policy.id}|${st.focus ?? ''}`;
  if (cache.has(key)) return cache.get(key);
  const times = obtainRepeat(gd, ps);
  const rounds = oneShot ? 1 : Math.max(1, gd.bossRound - m.round);
  const k = oneShot ? 1 : Math.max(1, fires);
  const projected = rounds * times * k;
  const ob = eventFunds(m, ps, ctx, rec, 'obtain', { fielded: true, projected });
  const rewards = ob.rewards.map((r) => ({ ...r }));

  // Conservative discounted credit for inactive stacks that bank without requiring activation (e.g. Hyper seats).
  // Global `stackFunds` stays strictly 0 for inactive alliances.
  let inactiveStackFunds = 0;
  const creditCtx = {
    focus: st.focus ?? null,
    seconds: st.second ?? st.seconds ?? null,
    round: m.round,
  };
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== 'obtain' || t.kind !== 'stacks' || t.nthRefresh || t.requireActive) continue;
    for (const [b, n] of stacksOf(m, ps, t, rec)) {
      if (ps.bonds?.[b]?.active || activeOrLit(gd, ps, ctx, b, rec)) continue;
      const bond = gd.bond(b);
      if (!bond || isBondBlocked(m, gd, b) || bond.noStack) continue;
      if (!policy.allowInactiveTriggerStackCredit(creditCtx, b)) continue;
      const unitVal = INACTIVE_TRIGGER_STACK_DISCOUNT * activeStackFundsValue(m, ps, ctx, bond, b, {
        joining: rec,
        projected,
      });
      if (!(unitVal > 0)) continue;
      const amt = n * times;
      const funds = amt * unitVal;
      inactiveStackFunds += funds;
      const existing = rewards.find((r) => r.kind === 'stacks' && r.bond === b && r.trait === t.garrisonId && r.funds === 0);
      if (existing) existing.funds = funds;
    }
  }

  out.rewards = rewards;
  const unitFunds = rewards.filter((r) => r.kind === 'unit' || r.kind === 'item').reduce((s, r) => s + r.funds, 0);
  const counter = obtainedCounterFunds(m, ps, ctx, 1);
  const spentRate = spentCounterRate(m, ps, ctx);
  let stream = 0;
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== 'obtain' || t.kind !== 'item') continue;
    // granted items pile up over the stream: each copy by what it changes on her board (diminishing past what the
    // board can use); a trait limited to listed rounds (bbStr.round_list) fires only in those left
    const live = t.rounds?.length
      ? (oneShot ? (t.rounds.includes(m.round) ? 1 : 0) : t.rounds.filter((r) => r >= m.round && r < gd.bossRound).length)
      : rounds;
    stream += grantedItemFunds(m, ps, ctx, t, t.amount * times * k * live);
  }
  for (const t of traitsOf(gd, rec)) {
    if (t.event !== 'obtain' || t.kind !== 'unit') continue;
    const s = unitOptions(gd, t).length
      ? grantStreamFunds(m, ps, ctx, t, { perRound: t.amount * times * k, rounds, counter, spentRate })
      : { funds: t.amount * times * k * rounds * (1 + counter), units: t.amount * times * k * rounds, useful: 0, merges: 0 };
    stream += s.funds;
    out.units += s.units / (k * rounds);
    out.useful += s.useful / (k * rounds);
    out.merges += s.merges;
  }
  out.counters = out.units * counter;
  out.funds = ob.total + inactiveStackFunds - unitFunds + stream / (k * rounds);
  cache.set(key, out);
  return out;
}

/** The seat's re-trigger sources that fire obtain traits: its strategy's and those of the operators it owns. */
export function retriggerSources(m, ps, ctx, { add = null } = {}) {
  const gd = ctx.gd;
  const out = bandRetriggers(gd, ps.bandId).filter((s) => s.fires === 'obtain').map((s) => ({ ...s, uid: null, chessId: null }));
  const pieces = ps.allChess().map((p) => ({ uid: p.uid, id: p.id }));
  if (add) pieces.push({ uid: -1, id: add });
  for (const p of pieces) {
    for (const s of operatorRetriggers(gd, gd.chess(p.id))) {
      if (s.fires === 'obtain') out.push({ ...s, uid: p.uid, chessId: p.id });
    }
  }
  return out;
}

/**
 * The seat's engine: every source fires its `count` best targets each round (an operator never fires itself; one
 * target can take several sources, as the strategy's rightmost tile with Suzuran behind it), each worth
 * obtainTriggerFunds. `add` (a chess id) is a buy to value: uid -1, and a copy that completes a merge stands for the
 * elite in place of the copies it merges. { sources, targets, fired, perRound, rounds, total } in funds.
 */
export function hasUnitObtainTrait(gd, chessId) {
  if (!gd || !chessId) return false;
  return traitsOf(gd, gd.chess(chessId)).some((t) => t.event === 'obtain' && t.kind === 'unit');
}

export function hasEconObtainTrait(gd, chessId) {
  if (!gd || !chessId) return false;
  return traitsOf(gd, gd.chess(chessId)).some((t) => {
    if (t.event !== 'obtain') return false;
    if (t.kind === 'funds' || t.kind === 'refresh' || t.kind === 'unit') return true;
    if (t.kind === 'item' && t.item) {
      return (gd.item(t.item)?.buffs || []).some((b) => b?.key === 'equip_destory_gain_random_coin');
    }
    return false;
  });
}

export function seatEngine(m, ps, ctx, { add = null } = {}) {
  const gd = ctx.gd;
  if (!add && ctx._seatEngine) return ctx._seatEngine;
  let pieces = ps.allChess().filter((p) => p?.kind === 'chess').map((p) => ({ uid: p.uid, id: p.id }));
  let addId = add;
  if (add && !gd.isGolden(add)) {
    const base = gd.baseIdOf(add);
    const gold = gd.goldenIdOf(base);
    const need = gd.mergeCount(base) || 3;
    if (gold && normalCopies(gd, ps, base) + 1 >= need) {
      addId = gold;
      pieces = pieces.filter((p) => gd.isGolden(p.id) || gd.baseIdOf(p.id) !== base);
    }
  }
  if (addId) pieces.push({ uid: -1, id: addId });
  const sources = retriggerSources(m, ps, ctx, { add: addId });
  // every owned operator with an obtain reward is a target, one worth 0 now included (stacks on an alliance that is
  // off): any of them on the trigger tile beats an empty trigger (the top human Suzuran-strategy seats had one there
  // by round 3 in 19 of 22 seats, the coordinator's record dig 2026-12-19)
  const hasObtain = (id) => traitsOf(gd, gd.chess(id)).some((t) => t.event === 'obtain' && t.kind !== 'none' && t.kind !== 'trigger');
  const preferEconTarget = sources.length >= 2 && prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
  const preferUnitTarget = preferEconTarget && hasUnlockedEngine(m, ps, gd);
  const hasGoldenEconTarget = pieces.some(
    (p) => gd.isGolden(p.id) && hasEconObtainTrait(gd, p.id) && !hasUnitObtainTrait(gd, p.id),
  );
  const targets = pieces.filter((p) => hasObtain(p.id))
    .map((p) => ({
      ...p,
      v: Math.max(0, obtainTriggerFunds(m, ps, ctx, gd.chess(p.id)).funds),
      econ: hasEconObtainTrait(gd, p.id),
      unit: hasUnitObtainTrait(gd, p.id),
    }))
    .sort((a, b) => {
      if (preferUnitTarget) {
        const au = a.unit && a.v > 0 && (!hasGoldenEconTarget || gd.isGolden(a.id)) ? 1 : 0;
        const bu = b.unit && b.v > 0 && (!hasGoldenEconTarget || gd.isGolden(b.id)) ? 1 : 0;
        if (bu !== au) return bu - au;
      }
      if (preferEconTarget) {
        const ae = a.econ && a.v > 0 && !(hasGoldenEconTarget && a.unit && !gd.isGolden(a.id)) ? 1 : 0;
        const be = b.econ && b.v > 0 && !(hasGoldenEconTarget && b.unit && !gd.isGolden(b.id)) ? 1 : 0;
        if (be !== ae) return be - ae;
      }
      return (b.v - a.v) || (a.uid - b.uid);
    });
  const fired = [];
  const hits = new Map();
  for (const s of sources) {
    const hit = targets.filter((x) => s.uid == null || x.uid !== s.uid).slice(0, s.count);
    for (const x of hit) hits.set(x.uid, (hits.get(x.uid) || 0) + 1);
    fired.push({ source: s, targets: hit });
  }
  // a target fired k times a round is valued at that stream's rate (its copies pile up k times as fast)
  let perRound = 0;
  for (const x of targets) {
    const k = hits.get(x.uid) || 0;
    if (k > 0) perRound += k * obtainTriggerFunds(m, ps, ctx, gd.chess(x.id), { fires: k }).funds;
  }
  const rounds = (m.round === gd.bossRound && (gd.hiddenRound ?? 0) > gd.bossRound)
    ? 1
    : Math.max(0, gd.bossRound - m.round);
  const out = { sources, targets, fired, perRound, rounds, total: perRound * rounds };
  if (!add) ctx._seatEngine = out;
  return out;
}

/**
 * Row 8d: what buying chess `id` adds to the seat's engine. perTrigger = one re-trigger of it (obtainTriggerFunds);
 * oneTime = what obtaining it pays once (one firing with nothing after it, the only value on a seat without a
 * source; there perTrigger = oneTime); engine = the
 * seat engine's total with it less without (a when-obtained operator better than her current target, a re-trigger
 * operator valued by what it would fire on her board, a copy that completes the engine's elite); triggers = the
 * firings per round it would take; points = engine × POINTS_PER_FUND, at most enginePointsCap.
 */
export function engineBuyValue(m, ps, ctx, id) {
  const gd = ctx.gd;
  const rec = gd.chess(id);
  const out = { perTrigger: 0, oneTime: 0, triggers: 0, rounds: 0, engine: 0, points: 0 };
  if (!rec) return out;
  out.oneTime = obtainTriggerFunds(m, ps, ctx, rec, { oneShot: true }).funds;
  out.perTrigger = out.oneTime;
  const ownSources = operatorRetriggers(gd, rec).some((s) => s.fires === 'obtain');
  const before = seatEngine(m, ps, ctx);
  if (!before.sources.length && !ownSources) return out;
  out.perTrigger = obtainTriggerFunds(m, ps, ctx, rec).funds;
  if (!(out.perTrigger > 0) && !ownSources) return out;
  const after = seatEngine(m, ps, ctx, { add: id });
  out.rounds = after.rounds;
  out.triggers = after.fired.reduce((s, f) => s + f.targets.filter((x) => x.uid === -1).length, 0);
  out.engine = Math.max(0, after.total - before.total);
  out.points = Math.min(enginePointsCap(m, ps, gd), out.engine * POINTS_PER_FUND);
  return out;
}

// Bot tuning (row 8d): the snipe-list score of the engine operator she is after (botPrtsForesight.js
// scoreForesightSlot, 85 and up): above a tier 4 merge snipe (96), below an Investor member that completes the
// alliance (118).
export const ENGINE_SNIPE_SCORE = 104;

const engineTargetMemo = new WeakMap();

// Bot tuning (row 8d; the owner 2026-12-19: "No one is insane enough to chase muelsyse from round 2"): the most rounds
// ahead an engine target may be before she plays for it; one further away is only a later goal that steers nothing.
export const ENGINE_HORIZON_ROUNDS = 3;
// Bot tuning: the paid refreshes a round she counts on while hunting a target: the top human Suzuran-strategy seats'
// 3.0 a round once they hunt it (about 1 a round before shop level 4; the coordinator's record dig 2026-12-19).
export const HUNT_REFRESHES_PER_ROUND = 3;

/**
 * Rounds until she can buy level `tier` at her affordable pace: one level a prep at most, a level taken when its price
 * (ps.shop.upgradePrice now, then gamedata upgradeBase(level); the price falls by 1 a round, DESIGN §6.1 ROUND_START)
 * fits the funds of that prep (her funds now, then gamedata income(r)). Capped at the rounds left.
 */
export function prtsLevelRounds(m, ps, gd, tier) {
  let lvl = ps.shop?.level ?? 1;
  let price = Math.max(0, ps.shop?.upgradePrice ?? 0);
  let rounds = 0;
  const left = Math.max(0, gd.bossRound - m.round);
  while (lvl < tier && rounds <= left) {
    const funds = rounds === 0 ? (ps.funds ?? 0) : (Number(gd.income?.(m.round + rounds)) || 0);
    if (price <= funds) {
      lvl++;
      price = gd.upgradeBase?.(lvl) ?? 99;
    } else {
      price = Math.max(0, price - 1);
    }
    rounds++;
  }
  return lvl >= tier ? rounds : Infinity;
}

/**
 * Expected rounds until a shop at level `level` shows a card of `base`: the shop draws each chess slot copy-weighted
 * over the pool's remaining copies of tiers up to its level (pool.js roll, PlayerState._rollChessSlot), with
 * gamedata shopSlots(level).chess slots a roll, and she sees 1 + HUNT_REFRESHES_PER_ROUND rolls a round.
 */
function seeRounds(m, gd, base, level) {
  if (!m.pool?.entries || typeof m.pool.left !== 'function') return 0;
  const perRoll = shopRollChance(m, gd, base, level);
  return perRoll > 0 ? 1 / (perRoll * (1 + HUNT_REFRESHES_PER_ROUND)) : Infinity;
}

/**
 * The chance one shop roll at level `level` shows a card of `base`: the chess slots draw copy-weighted over the pool's
 * remaining copies of tiers up to the level (pool.js roll, PlayerState._rollChessSlot), gamedata shopSlots(level).chess
 * slots a roll. 1 for a match without a pool (every base reads as there), 0 for a base with no copy left.
 */
export function shopRollChance(m, gd, base, level) {
  if (!m?.pool?.entries || typeof m.pool.left !== 'function') return 1;
  let total = 0;
  for (const [, e] of m.pool.entries) {
    if (e.tier <= level && e.left > 0) total += e.left;
  }
  const p = total > 0 ? m.pool.left(base) / total : 0;
  const slots = gd.shopSlots?.(level)?.chess ?? 5;
  return 1 - (1 - p) ** slots;
}

/**
 * The reachability rule of engineTarget for chess `id` (a draft-time aid, botPrtsDraft.js): the rounds until her shop
 * can level to its tier at her affordable pace plus the rounds until a shop at that level shows it at the pool's odds.
 */
export function engineReachRounds(m, ps, gd, id) {
  const base = gd.baseIdOf(id);
  const level = gd.tierOf(id) || 1;
  return prtsLevelRounds(m, ps, gd, level) + seeRounds(m, gd, base, Math.max(level, ps.shop?.level ?? 1));
}

/** True when a merge she can finish soon (a pair one copy short) brings a reward offer of `tier` (gamedata rewardOffer). */
function rewardOfferBrings(gd, ps, tier) {
  const ro = typeof gd.rewardOffer === 'function' ? gd.rewardOffer() : { tierOffset: 1, maxTier: 6 };
  const offerTier = Math.min((ps.shop?.level ?? 1) + (ro.tierOffset ?? 1), ro.maxTier ?? 6);
  if (tier !== offerTier) return false;
  const counts = new Map();
  for (const p of ps.allChess()) {
    if (p?.kind !== 'chess' || gd.isGolden(p.id) || !gd.goldenIdOf(gd.baseIdOf(p.id))) continue;
    const b = gd.baseIdOf(p.id);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  return [...counts].some(([b, n]) => n + 1 >= (gd.mergeCount(b) || 3));
}

/**
 * Row 8d: the engine operator she is after on a seat with a re-trigger source (her strategy's, or one she owns), or
 * null: among the data's when-obtained and re-trigger operators (retriggerTable) she does not own and the pool still
 * holds, the one with the highest engine value on her board (engineBuyValue) less the rounds lost until her shop
 * reaches its level (one level a prep), when that value is above its price.
 * `level` is the shop level it first shows at (a shop draws tiers up to its level, DESIGN §6.2), `levelUp` whether her
 * shop is below it. A when-obtained operator that would become the engine (it pays more per firing than her best owned
 * target) comes before any re-trigger operator, whose value is only what it would fire on her board today. Null while
 * her LP is in danger (prtsLpDanger) or from the boss round on. Reachable only: `reach` = levelRounds + seeRounds,
 * at most ENGINE_HORIZON_ROUNDS (a further one is engineGoal's `later`); the value loses the rounds `reach` costs;
 * `levelUp` is false for a tier a merge reward offer she is about to earn brings. Memoised per seat, round, funds and
 * owned set. { id, engine, price, level, levelUp, kind: 'obtain' | 'retrigger', reach }.
 */
function ownedSummaryOf(gd, ps) {
  const bases = new Set();
  const counts = new Map();
  for (const p of ps.allChess?.() || []) {
    if (p?.kind !== 'chess') continue;
    const base = gd.baseIdOf(p.id);
    if (bases.has(base)) continue;
    bases.add(base);
    for (const b of gd.chess(p.id)?.bonds || []) {
      counts.set(b, (counts.get(b) || 0) + 1);
    }
  }
  return { bases, counts };
}

export function engineTarget(m, ps, ctx = null) {
  const gd = ctx?.gd || gdOf(m, ps);
  const desigPolicy = prtsDesignatedPolicy(m, ps);
  const keepEngine = desigPolicy.keepsEngineThroughTeamLpDip(m, ps);
  if (!ps?.allChess || m.round >= gd.bossRound || (prtsLpDanger(m, ps) && !keepEngine)) return null;
  const policy = keepEngine ? desigPolicy : prtsEffectivePolicy(m, ps);
  const st = ps.botStrategyState?.prts || {};
  const disabledKey = Array.isArray(m.disabledBonds) ? [...m.disabledBonds].sort().join(',') : '';
  const sig = `${m.round}|${ps.bandId}|${ps.shop?.level}|${ps.funds}|${policy.id}|${st.focus ?? ''}|${disabledKey}|${ps.allChess().map((p) => p.id).sort().join(',')}`;
  const memo = engineTargetMemo.get(ps);
  if (memo && memo.sig === sig) return memo.out;
  const rc = ctx?.gd ? { ...ctx } : { gd };
  if (!rc.owned) rc.owned = ownedSummaryOf(gd, ps);
  const table = retriggerTable(gd);
  const owned = new Set(ps.allChess().map((p) => gd.baseIdOf(p.id)));
  const ids = [...new Set([...table.obtain, ...table.operators.map((s) => gd.baseIdOf(s.chessId))])];
  const allowSub = policy.wantsSubstituteEngine(m, ps);
  const hasUnitGrantInPool = table.obtain.some((id) => {
    const base = gd.baseIdOf(id);
    if (typeof m.pool?.left === 'function' && !(m.pool.left(base) > 0)) return false;
    const bonds = gd.chess(id)?.bonds || [];
    if (bonds.length > 0 && bonds.every((b) => isBondBlocked(m, gd, b))) return false;
    return traitsOf(gd, gd.chess(id)).some((t) => t.event === 'obtain' && t.kind === 'unit');
  });
  let out = null;
  let later = null;
  const plan = seatEngine(m, ps, rc);
  if (plan.sources.length || table.operators.some((s) => owned.has(gd.baseIdOf(s.chessId)))) {
    // the best owned target's worth per firing: a when-obtained candidate above it would become the engine
    const ownedBest = plan.targets[0]?.v ?? 0;
    const retrigger = new Set(table.operators.map((s) => gd.baseIdOf(s.chessId)));
    let bestEngine = null;
    let bestRetrigger = null;
    let bestAny = null;
    let bestSub = null;
    for (const id of ids) {
      const base = gd.baseIdOf(id);
      // only operators this match's pool still holds (a drawn-off alliance's members are not in it)
      if (owned.has(base) || gd.isGolden(id)) continue;
      if (typeof m.pool?.left === 'function' && !(m.pool.left(base) > 0)) continue;
      // a re-trigger operator's value is what it would fire on her board today (engineBuyValue adds it to what she
      // owns), never an engine operator she lacks
      const full = engineBuyValue(m, ps, rc, id).engine;
      const price = gd.chessPrice(base);
      const level = gd.tierOf(id) || 1;
      // reachability: the rounds until she can level to it at her pace plus the rounds until a shop shows it at the
      // pool's odds; those engine rounds come off its value, and one beyond the horizon is a later goal only
      const rounds = Math.max(1, gd.bossRound - m.round);
      const shopLv = ps.shop?.level ?? 1;
      const reach = prtsLevelRounds(m, ps, gd, level) + seeRounds(m, gd, base, Math.max(level, shopLv));
      const v = full * Math.max(0, rounds - reach) / rounds;
      const kind = retrigger.has(base) ? 'retrigger' : 'obtain';
      // she does not level for a tier the reward offer of a merge she is about to finish brings
      const levelUp = shopLv < level && !rewardOfferBrings(gd, ps, level);
      const entry = { id, engine: v, price, level, levelUp, kind, reach };
      if (reach > ENGINE_HORIZON_ROUNDS) {
        if (v > price && (!later || v > later.engine)) later = entry;
        continue;
      }
      if (!(v > price)) continue;
      if (allowSub && !hasUnitGrantInPool && kind === 'obtain') {
        const isSub = traitsOf(gd, gd.chess(id)).some(
          (t) => t.event === 'obtain' && (t.kind === 'refresh' || t.kind === 'stacks' || t.kind === 'item'),
        );
        if (isSub && (!bestSub || v > bestSub.engine)) bestSub = entry;
      }
      if (!bestAny || v > bestAny.engine) bestAny = entry;
      if (kind === 'retrigger' && (!bestRetrigger || v > bestRetrigger.engine)) bestRetrigger = entry;
      const formsEngine = kind === 'obtain' && obtainTriggerFunds(m, ps, rc, gd.chess(id)).funds > ownedBest + 1e-9;
      if (formsEngine && (!bestEngine || v > bestEngine.engine)) bestEngine = entry;
    }
    // Prefer a strong re-trigger operator ahead of a marginal obtain sidegrade when policy allows it.
    if (
      policy.prefersRetriggerOverSidegrade(m, ps)
      && plan.targets.length > 0
      && bestRetrigger
      && (!bestEngine || bestRetrigger.engine >= bestEngine.engine * 0.85)
    ) {
      out = bestRetrigger;
    } else {
      // a missing engine operator comes before any re-trigger operator: the re-trigger pays most once it stands behind one
      out = bestEngine || bestAny || bestSub;
    }
  }
  engineTargetMemo.set(ps, { sig, out, later });
  return out;
}

/**
 * Her engine goals: `target` (engineTarget, inside ENGINE_HORIZON_ROUNDS) and `later`, the best operator beyond the
 * horizon, which steers no buy, refresh or level-up yet (a trace and report aid).
 */
export function engineGoal(m, ps, ctx = null) {
  const target = engineTarget(m, ps, ctx);
  return { target, later: engineTargetMemo.get(ps)?.later ?? null };
}

/** The snipe-list score of chess card `id` as her engine target (ENGINE_SNIPE_SCORE), or 0. */
export function engineSnipeScore(m, ps, id) {
  const t = engineTarget(m, ps);
  if (!t || !id) return 0;
  const gd = gdOf(m, ps);
  return gd.baseIdOf(id) === gd.baseIdOf(t.id) ? ENGINE_SNIPE_SCORE : 0;
}

/**
 * The shop level her engine target needs (engineTarget.level) when her shop is below it and the engine it brings pays
 * more than the target's price plus the level-up's (ps.shop.upgradePrice); else 0. Her level curve takes it as its
 * target for this prep (botPrtsMacro.js prtsCurveLevelPrice / prtsLevelUp), within their reserve and hold checks.
 */
function computeEngineLevelTarget(m, ps) {
  const t = engineTarget(m, ps);
  if (!t || !t.levelUp) return 0;
  const cost = t.price + Math.max(0, ps.shop?.upgradePrice ?? 0);
  return t.engine > cost ? Math.min(t.level, (ps.shop?.level ?? 1) + 1) : 0;
}

export function engineLevelTarget(m, ps) {
  return prtsEffectivePolicy(m, ps).engineLevelTarget(m, ps, () => computeEngineLevelTarget(m, ps));
}

/**
 * Row 8d: the lineup points of an owned piece in the seat's engine (seatEngine): the funds per round of the firings it
 * takes as a target, and as a re-trigger operator the funds of the targets it fires, times POINTS_PER_FUND, over
 * ENGINE_LINEUP_ROUNDS (at most the rounds left). A target worth 0 now counts EMPTY_TRIGGER_FUNDS, so the trigger is
 * never left empty while she owns an operator with an obtain reward. 0 for any other piece or a seat without a source.
 */
export function engineLineupPoints(m, ps, ctx, piece) {
  if (!piece) return 0;
  const plan = seatEngine(m, ps, ctx);
  if (!plan.sources.length || !plan.targets.length) return 0;
  let funds = 0;
  for (const f of plan.fired) {
    if (f.source.uid === piece.uid) funds += f.targets.reduce((s, t) => s + Math.max(EMPTY_TRIGGER_FUNDS, t.v), 0);
    for (const t of f.targets) {
      if (t.uid === piece.uid) funds += Math.max(EMPTY_TRIGGER_FUNDS, t.v);
    }
  }
  return funds * POINTS_PER_FUND * Math.min(ENGINE_LINEUP_ROUNDS, plan.rounds);
}

// ---- once-per-round price token (alliance step 4) ------------------------------------------------------------------
//
// A strategy buff with key FIRST_BUY_PRICE_KEY (data/bands.json buffs; run by server/sim/content/bands/meta.js
// first_buy_in_round_char_price_change) prices every operator of alliance bbStr.bond at min(price, bb.price) until her
// first shop buy of one in the round; free picks do not use it (onBuy only). ps.priceOf shows every such card at the
// discounted price while it is unused, so a plan of several of them reads each at that price. The spending plan
// instead prices them at their price without it and spends the token once, and buy-and-sell cycling prices them at
// basePrice so a consumed discount is never treated as free profit.
const FIRST_BUY_PRICE_KEY = 'first_buy_in_round_char_price_change';

/** The dearest operator price in the data (chess.json price via gd.chessPrice), memoised per data. */
const dearestMemo = new WeakMap();
function dearestChessPrice(gd) {
  if (dearestMemo.has(gd)) return dearestMemo.get(gd);
  let best = 0;
  for (const id of gd.visibleChess || []) {
    best = Math.max(best, Number(gd.chessPrice(id)) || 0);
  }
  dearestMemo.set(gd, best);
  return best;
}

/**
 * The seat's once-per-round price token, or null when her strategy (or the one it inherits, effectRef) has none.
 * { bond, price, unused, qualifies(id), basePrice(slot) }:
 *   price      bb.price (the handler's int(p.price, 1));
 *   unused     the token still applies this round: a probe card of that alliance priced at `probe` (the dearest
 *              operator's price twice over plus the token price, so no other price effect of the data brings it down to
 *              the token price) reads at most the token price through ps.priceOf (the handler's min);
 *   basePrice  a qualifying slot's price without the token: its base price moved by the price effects every operator
 *              gets (measured on a probe of a non-qualifying operator with no price trait), plus its SPA-CC extra.
 */
export function prtsPriceToken(m, ps, gd = gdOf(m, ps)) {
  const band = gd.band?.(ps.bandId);
  const ref = band?.effectRef ? gd.band(band.effectRef) : null;
  const buff = [...(band?.buffs || []), ...(ref?.buffs || [])].find((b) => b?.key === FIRST_BUY_PRICE_KEY);
  const bond = buff?.bbStr?.bond;
  if (!bond || typeof ps.priceOf !== 'function') return null;
  const price = Math.trunc(Number(buff.bb?.price ?? 1)) || 0;
  const qualifies = (id) => (gd.chess(id)?.bonds || []).includes(bond);
  const probePrice = price + 2 * dearestChessPrice(gd);
  const extra = (slot) => (typeof ps.riskPriceExtra === 'function' ? ps.riskPriceExtra(slot) : 0);
  const member = (gd.bond(bond)?.members || []).find((id) => gd.chess(id));
  const probe = member ? { kind: 'chess', id: member, basePrice: probePrice, frozen: false, sold: false } : null;
  const unused = !!probe && ps.priceOf(probe) - extra(probe) <= price;
  let shift = 0;
  if (unused) {
    const plain = (gd.visibleChess || []).find((id) => !qualifies(id)
      && !traitsOf(gd, gd.chess(id)).some((t) => t.kind === 'price'));
    if (plain) {
      const p = { kind: 'chess', id: plain, basePrice: probePrice, frozen: false, sold: false };
      shift = Math.min(0, ps.priceOf(p) - extra(p) - probePrice);
    }
  }
  const basePrice = (slot) => Math.max(0, (Number(slot.basePrice) || 0) + shift) + extra(slot);
  return { bond, price, unused, qualifies, basePrice };
}
