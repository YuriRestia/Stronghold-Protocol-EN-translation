// server/match/botPrtsItems.js — Item economy for Native PRTS v2:
// immediate consumable cracking, co-op/solo Paging Module targeting,
// Damazti Isomorph bridges, Doctor's Projection, priority shop item picking, and R14+R15 boss hunts.
// Pure ESM (browser Worker safe).

import { BOND_LAYER_CAP } from '../../shared/constants.js';
import {
  effDps,
  engineFor,
  faItemMods,
  faRehearsalTicks,
  fieldModel,
  rangeRec,
} from './bot.js';
import { prtsCellTarget } from './botPrtsPrepEnd.js';
import { mitigate } from '../sim/attack.js';
import { ASPD_MIN, TICK } from '../sim/constants.js';
import { planProtected } from './aiEconomy.js';
import { planOf } from './aiPlan.js';
import { countFree, freeSlot, parseKey } from './board.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { itemKey } from './gamedata.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { morphSlotPolicy, ruleOption } from '../../shared/plugins/rules.js';
import {
  bandGrantsMorph,
  countOwnedEmblemsFor,
  countOwnedMorphs,
  fundsReserveOf,
  gdOf,
  hasDuckLordLobby,
  hasFreeBondItem,
  hasInfectionTiles,
  isBondBlocked,
  isHealerRec,
  isPrtsSecond,
  isTeamSustainRec,
  ownedBandSummary,
  PRTS_LEVEL_TARGET,
  prtsSecondList,
  prtsState,
  teamMedicReserveActive,
  teamMedicSufficient,
  topBondThreshold,
  tryAction,
} from './botPrtsMacro.js';
import { PROJECTION_ENGINE_BASES } from './botPrtsEngine.js';
import { prtsEquip } from './botPrtsHumanItems.js';
import { drainPerSecond, drainStackGain } from './botPrtsKnockouts.js';
import {
  classifyEngineRole,
  COMBAT_ITEM_CATEGORIES,
  compareSupplyLines,
  converterTargetBonds,
  hasUnitObtainTrait,
  isHarmfulSupportMerge,
  stackSupplyPoints,
  SUPPLY_POINTS_CAP,
  traitsOf,
} from './botPrtsTraits.js';
import { allianceRow } from './botPrtsAllianceTable.js';
import { prtsLeakedLastRound } from './botPrtsLeakSignal.js';
import { prtsUnitRow } from './botPrtsUnitProfile.js';
import { nnueUnitPrior } from './botPrtsNnue.js';
import { prtsDesignatedPolicy, prtsEffectivePolicy } from './botPrtsPolicy.js';
import {
  customKeepUids,
  EXECUTOR_ALTER_BASE,
  hasUnlockedEngine,
  HYPER_FARM_ITEM_PREFIXES,
  isBondActivatable,
  isHyperFarmItemId,
  isLastMatchRound,
  MIRA_BOND,
  r15BankedBondPlan,
  VISI_BOND,
} from './botPrtsRoles.js';

/**
 * Bot tuning (UV31): the shop priority base of a drain item with a knock-out stacker to carry it, + its tier: the band of
 * combat gear that completes a merge (findBestPrtsShopItem 60 + tier), below the economy and bond items above it.
 */
const DRAIN_STACK_PRIORITY = 60;

const SP_BUFF_KEYS = new Set(['sp_recovery_per_sec', 'sp_each_person', 'addition_sp', 'init_sp']);
const PURE_DEF_KEYS = new Set([
  'def',
  'max_hp',
  'init_max_hp',
  'ex_max_hp',
  'magic_resistance',
  'undeadable_duration',
  'taunt_level',
  'hp_ratio',
  'max_respawn_cnt',
  'damage_scale_minus',
]);
const NON_DEF_KEYS = new Set([
  'atk',
  'atk_scale',
  'atk_scale_1',
  'atk_scale_2',
  'atk_scale_ex',
  'attack_speed',
  'damage',
  'magic_resist_penetrate',
  'sp_recovery_per_sec',
  'sp_each_person',
  'addition_sp',
  'init_sp',
  'cold',
  'stun',
  'disarmed_duration',
  'ammo_percent',
]);
const COMBAT_PLAN_BASE_BY_TIER = Object.freeze([0, 3, 5, 8, 12, 16, 20]);
const COMBAT_PLAN_MIN = 0;
const COMBAT_PLAN_MAX = 28;

function collectItemBuffParams(rec) {
  const buffKeys = new Set();
  const paramKeys = new Set();
  for (const b of Array.isArray(rec?.buffs) ? rec.buffs : []) {
    if (b?.key) buffKeys.add(b.key);
    if (b?.bb && typeof b.bb === 'object') {
      for (const k of Object.keys(b.bb)) paramKeys.add(k);
    }
  }
  return { buffKeys, paramKeys };
}

function addsLayerOnSkillCast(gd, chessRec) {
  return (chessRec?.garrisonIds || []).some((gid) => {
    const g = gd.garrison(gid);
    return g?.eventType === 'IN_BATTLE' && g.bbStr?.key === 'act1autochess_gar_event_useskill';
  });
}

export function hasDeployedHealerOnBoard(m, ps, gd) {
  const round = m?.round ?? 1;
  for (const p of ps.board.values()) {
    if (p?.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (c && isHealerRec(c)) return true;
    const prof = prtsUnitRow(gd, p.id, { round });
    if ((prof?.jobs?.heals ?? 0) >= 0.3) return true;
  }
  return false;
}

function ownSeatLeakedLastRound(m, ps) {
  const results = m?.lastResults;
  const r = results && typeof results.get === 'function' ? results.get(ps?.playerId) : null;
  if (!r) return false;
  return prtsLeakedLastRound(m, ps);
}

function classifyCombatItem(rec, params) {
  if (rec.category === 'SP') return 'SP';
  for (const k of params.paramKeys) {
    if (SP_BUFF_KEYS.has(k)) return 'SP';
  }
  for (const k of params.buffKeys) {
    if (SP_BUFF_KEYS.has(k)) return 'SP';
  }
  if (rec.category === 'SURVIVAL') return 'SURVIVAL';
  let hasDef = false;
  let hasNonDef = false;
  for (const k of params.paramKeys) {
    if (PURE_DEF_KEYS.has(k)) hasDef = true;
    if (NON_DEF_KEYS.has(k)) hasNonDef = true;
  }
  if (hasDef && !hasNonDef) return 'SURVIVAL';
  return 'DPS';
}

function isPureAspdItem(rec, params) {
  const mod = faItemMods(rec);
  if (!mod || !(mod.aspd > 0) || mod.atk > 0 || mod.resPen > 0 || mod.weak) return false;
  for (const k of params.paramKeys) {
    if (k === 'max_hp' || k === 'def' || k === 'magic_resistance'
      || k === 'damage_scale' || k === 'damage' || k.startsWith('atk_scale')) {
      return false;
    }
  }
  return true;
}

function hasHeavyAspdAlliance(gd, ps) {
  for (const [bondId, state] of Object.entries(ps?.bonds || {})) {
    if (!state?.active) continue;
    const bRec = gd.bond?.(bondId);
    if (!bRec?.isCore) continue;
    const row = allianceRow(bondId);
    if (!row?.effects) continue;
    const activeTier = state.tier || 1;
    const layers = ps.layers?.[bondId] || 0;
    const bb = bRec.bb || {};
    for (const e of row.effects) {
      if (e.kind !== 'aspd' || e.form !== 'points' || (e.tier || 1) > activeTier) continue;
      if (e.reach !== 'allOps' && e.reach !== 'members') continue;
      const baseVal = e.base ? Number(bb[e.base] ?? 0) : 0;
      const perStack = e.perStack ? Number(bb[e.perStack] ?? 0) : 0;
      if (baseVal + perStack * layers >= 25 || (e.perStack && layers >= 20)) return true;
    }
  }
  return false;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function legalCombatCarriersForItem(m, ps, gd, rec) {
  const forbidsDiy = itemForbidsDiy(rec);
  const out = [];
  for (const p of ps.board.values()) {
    if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, rec)) continue;
    const c = gd.chess(p.id);
    if (!c || (forbidsDiy && chessIsDiy(c))) continue;
    if ((p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId)) continue;
    const pb = pieceBonds(gd, p, m.rules);
    if (rec.requiresBondId && !pb.includes(rec.requiresBondId)) continue;
    out.push({ piece: p, rec: c, bonds: pb });
  }
  return out;
}

/**
 * P1-pure combat shop item scorer across all COMBAT_ITEM_CATEGORIES.
 * Reads item category/buffs/constraints, v11 operator profiles (table lookup only), and role/board state.
 * Returns { carrier, planScore, priority, category, completesMerge, fit } or null when unwearable/unsafe.
 */
export function scoreCombatShopItem(m, ps, rec, opts = {}) {
  if (!ps || !rec || !COMBAT_ITEM_CATEGORIES.includes(rec.category)) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = opts.focus ?? st.focus ?? null;
  const seconds = opts.seconds ?? prtsSecondList(st);
  const completesMerge = opts.completesMerge ?? !!ps.completesItemMerge?.(rec.id);
  const round = m?.round ?? 1;
  const tier = clamp(rec.tier || 1, 1, 6);

  let carriers = legalCombatCarriersForItem(m, ps, gd, rec);
  if (!carriers.length) return null;

  const isDrain = drainPerSecond(rec) > 0;
  const stacker = isDrain ? drainStackCarrier(m, ps, rec) : null;
  if (isDrain && !stacker) return null;

  const params = collectItemBuffParams(rec);
  const kind = classifyCombatItem(rec, params);
  const bleeding = (ps.lp ?? 50) <= 25 || ownSeatLeakedLastRound(m, ps);
  const mod = faItemMods(rec);
  const model = mod ? fieldModel(m, ps, !m.wave) : null;
  const T = mod ? faRehearsalTicks(m) * TICK : 0;

  let best = null;
  let bestRank = -Infinity;
  let bestFit = 0;

  if (isDrain && stacker) {
    const stackCarrier = stacker.piece;
    const priority = DRAIN_STACK_PRIORITY + tier;
    const planScore = clamp(COMBAT_PLAN_BASE_BY_TIER[tier] + 4 + (completesMerge ? 4 : 0), COMBAT_PLAN_MIN, COMBAT_PLAN_MAX);
    return {
      carrier: stackCarrier,
      planScore,
      priority,
      category: rec.category,
      completesMerge,
      fit: 1,
    };
  }

  if (kind === 'SP') {
    for (const entry of carriers) {
      const { piece, rec: c, bonds } = entry;
      const prof = prtsUnitRow(gd, piece.id, { round });
      const jobs = prof?.jobs || null;
      const onCast = addsLayerOnSkillCast(gd, c);
      const hasSkill = !!prof?.skillCycle || (c.stats?.sp ?? 0) > 0;
      const qualifies = onCast || (jobs?.deals ?? 0) >= 0.3 || (jobs?.heals ?? 0) >= 0.3 || hasSkill;
      if (!qualifies) continue;

      let rank = (gd.isGolden(piece.id) ? 35 : 0) + (gd.tierOf(piece.id) || 1) * 6;
      if (onCast) rank += 55;
      rank += Math.max(jobs?.deals ?? 0, jobs?.heals ?? 0) * 30;
      if (focus && bonds.includes(focus)) rank += 14;
      else if (bonds.some((b) => seconds.includes(b))) rank += 7;
      if (rank > bestRank || (best && rank === bestRank && piece.uid < best.uid)) {
        bestRank = rank;
        best = piece;
        bestFit = clamp((onCast ? 0.45 : 0.2) + Math.max(jobs?.deals ?? 0, jobs?.heals ?? 0) * 0.5
          + (focus && bonds.includes(focus) ? 0.15 : 0), 0.25, 1);
      }
    }
    if (!best) return null;
  } else if (kind === 'SURVIVAL') {
    for (const entry of carriers) {
      const { piece, rec: c, bonds } = entry;
      const prof = prtsUnitRow(gd, piece.id, { round });
      const isMeleeBlocker = (c.position === 'MELEE' || c.position === 'ALL')
        && (c.stats?.blockCnt ?? 1) > 0
        && !prof?.shelter;
      if (!isMeleeBlocker) continue;
      if (prof && (prof.jobs?.holds ?? 0) < 0.35) continue;
      if (!prof && c.attackKind === 'none') continue;

      let rank = (gd.isGolden(piece.id) ? 35 : 0) + (gd.tierOf(piece.id) || 1) * 6;
      rank += (prof?.jobs?.holds ?? 0.45) * 40;
      if (focus && bonds.includes(focus)) rank += 12;
      else if (bonds.some((b) => seconds.includes(b))) rank += 6;
      if (rank > bestRank || (best && rank === bestRank && piece.uid < best.uid)) {
        bestRank = rank;
        best = piece;
        bestFit = clamp((prof?.jobs?.holds ?? 0.45) * 0.8 + (focus && bonds.includes(focus) ? 0.15 : 0), 0.25, 1);
      }
    }
    if (!best) return null;
  } else {
    const dpsCarriers = carriers.filter(({ rec: c }) => !isHealerRec(c) && c.attackKind !== 'none');
    const pool = dpsCarriers.length
      ? dpsCarriers
      : ((rec.category === 'BOND_SIGNATURE' || rec.category === 'SET') ? carriers : []);
    if (!pool.length) return null;

    for (const entry of pool) {
      const { piece, bonds } = entry;
      const prof = prtsUnitRow(gd, piece.id, { round });
      const jobs = prof?.jobs || null;
      let rank = (gd.isGolden(piece.id) ? 40 : 0) + (gd.tierOf(piece.id) || 1) * 7;
      rank += (jobs?.dealsRank ?? jobs?.deals ?? 0.35) * 35;
      if (mod) {
        const bossSc = scoreBossItemOnCarrier(m, ps, piece, rec, model, T);
        if (Number.isFinite(bossSc) && bossSc > 0) rank += Math.min(40, bossSc * 0.05);
      }
      if (rec.requiresBondId && bonds.includes(rec.requiresBondId)) rank += 24;
      if (focus && bonds.includes(focus)) rank += 16;
      else if (bonds.some((b) => seconds.includes(b))) rank += 8;

      if (rank > bestRank || (best && rank === bestRank && piece.uid < best.uid)) {
        bestRank = rank;
        best = piece;
        const matchFocus = !!(focus && bonds.includes(focus));
        const matchReq = !!(rec.requiresBondId && bonds.includes(rec.requiresBondId));
        bestFit = clamp(0.35 + (jobs?.deals ?? 0.3) * 0.4 + (gd.isGolden(piece.id) ? 0.15 : 0)
          + (matchFocus || matchReq ? 0.15 : 0), 0.3, 1);
      }
    }
    if (!best) return null;
  }

  const bestBonds = pieceBonds(gd, best, m.rules);
  const sigMatch = rec.category === 'BOND_SIGNATURE'
    && ((rec.requiresBondId && bestBonds.includes(rec.requiresBondId)) || (focus && bestBonds.includes(focus)));
  const focusMatch = !!focus && bestBonds.includes(focus);
  const roundScale = round >= gd.bossRound ? 2 : round >= 10 ? 1 : 0;

  let planScore = COMBAT_PLAN_BASE_BY_TIER[tier] * (kind === 'SURVIVAL' && !bleeding ? 0.8 : 1);
  planScore += bestFit * 3.5;
  if (completesMerge) planScore += 4;
  if (sigMatch) planScore += 3;
  else if (focusMatch) planScore += 1.25;
  if (kind === 'SURVIVAL' && bleeding) planScore += 5;
  if (kind === 'SP' && addsLayerOnSkillCast(gd, gd.chess(best.id))) planScore += 2.5;
  planScore += roundScale;

  if (kind === 'DPS' && isPureAspdItem(rec, params) && hasHeavyAspdAlliance(gd, ps)) {
    planScore *= 0.85;
    bestFit = clamp(bestFit * 0.85, 0.2, 1);
  }
  planScore = clamp(planScore, COMBAT_PLAN_MIN, COMBAT_PLAN_MAX);

  let priority = 54 + tier;
  if (round >= gd.bossRound) {
    priority = Math.min(68, 62 + tier);
  } else if (completesMerge) {
    priority = Math.min(68, 60 + tier);
  } else if (sigMatch) {
    priority = Math.min(67, 58 + tier);
  } else if (tier >= 5) {
    priority = Math.min(66, 57 + tier);
  } else if (kind === 'SURVIVAL' && bleeding) {
    priority = Math.min(65, 56 + tier);
  } else if (kind === 'SP' && addsLayerOnSkillCast(gd, gd.chess(best.id))) {
    priority = Math.min(65, 56 + tier);
  } else if (hasDuckLordLobby(m, gd) && tier >= 3) {
    priority = Math.min(64, 55 + tier);
  }

  return {
    carrier: best,
    planScore,
    priority,
    category: rec.category,
    completesMerge,
    fit: bestFit,
  };
}

const COIN_CONSUMABLE_KEYS = new Set([
  'gain_coin_when_round_start',
  'use_equip_gain_coin_when_next_round_start',
  'equip_destory_gain_random_coin',
]);

const BOSS_CROWD = Object.freeze({
  phalanx: 2,
  blastcaster: 2,
  splashcaster: 1.3,
  aoesniper: 1.3,
  bombarder: 1.3,
  chain: 1.4,
});

function sumFaMods(list) {
  const out = { atk: 0, aspd: 0, stack: 0, cap: 0, resPen: 0, weak: false };
  for (const x of list) {
    if (!x) continue;
    out.atk += x.atk;
    out.aspd += x.aspd;
    out.resPen += x.resPen;
    out.weak = out.weak || x.weak;
    if (x.stack > 0) {
      out.stack += x.stack;
      out.cap = Math.max(out.cap, x.cap);
    }
  }
  return out;
}

function attackRateForMod(st, aspd, stack, cap, T) {
  const iv = (a) => Math.max(0.2, (st.bat || 1) * 100 / Math.max(ASPD_MIN, (st.aspd || 100) + a));
  if (!(stack > 0 && cap > 0 && T > 0)) return 1 / iv(aspd);
  let t = 0;
  for (let k = 0; k < cap; k++) {
    const d = iv(aspd + stack * k);
    if (t + d > T) return (k + (T - t) / d) / T;
    t += d;
  }
  return (cap + (T - t) / iv(aspd + stack * cap)) / T;
}

function bossModDps(rec, model, mod, T) {
  const st = rec?.stats;
  if (!st || isHealerRec(rec)) return 0;
  const atk = (st.atk || 0) * (1 + mod.atk);
  const type = rec.dmgType === 'arts' ? 'arts' : 'phys';
  const ign = { resIgnorePct: Math.min(1, mod.resPen) };
  const armor = Array.isArray(model?.armor) && model.armor.length ? model.armor : [{ w: 1, def: 0, res: 0 }];
  let hit = 0;
  for (const a of armor) {
    const target = { def: a.def, res: a.res };
    hit += a.w * (mod.weak
      ? Math.max(mitigate(atk, 'phys', target, ign), mitigate(atk, 'arts', target, ign))
      : mitigate(atk, type, target, ign));
  }
  const d = hit * attackRateForMod(st, mod.aspd, mod.stack, mod.cap, T) * (BOSS_CROWD[rec.subProfessionId] ?? 1);
  return rec.attackKind === 'none' ? d * 0.4 : d;
}

export function scoreBossItemOnCarrier(m, ps, piece, itemRec, model, T, { allowSameBase = false } = {}) {
  const gd = gdOf(m, ps);
  if (!piece || piece.kind !== 'chess' || !itemRec) return -Infinity;
  const mod = faItemMods(itemRec);
  if (!mod) return -Infinity;
  if (!allowSameBase && !hasFreeEquipSlot(m, ps, piece, itemRec)) return -Infinity;
  if (!allowSameBase && (piece.items || []).some((it) => gd.item(it.id)?.baseId === itemRec.baseId)) {
    return -Infinity;
  }
  const c = gd.chess(piece.id);
  if (!c || isHealerRec(c) || c.attackKind === 'none') return -Infinity;
  if (itemForbidsDiy(itemRec) && chessIsDiy(c)) return -Infinity;

  const r = rangeRec(ps, c);
  const ownMod = sumFaMods((piece.items || []).map((it) => faItemMods(gd.item(it.id))));
  const baseDps = bossModDps(r, model, ownMod, T);
  const nextDps = bossModDps(r, model, sumFaMods([ownMod, mod]), T);
  const delta = nextDps - baseDps;
  if (!(delta > 0)) return -Infinity;

  let mult = (gd.isGolden(piece.id) ? 1.45 : 1)
    * (c.diyFor ? 1.35 : 1)
    * (1 + 0.5 * (nnueUnitPrior(gd.baseIdOf(piece.id)).dpsShare || 0));
  if (prtsState(ps).focus === 'victoriaShip'
    && ps.bonds?.victoriaShip?.active
    && pieceBonds(gd, piece, m.rules).includes('victoriaShip')) {
    mult *= 1.25;
  }
  return delta * mult;
}

export function itemEffectKey(rec) {
  return rec && Array.isArray(rec.buffs) && rec.buffs[0] && typeof rec.buffs[0].key === 'string'
    ? rec.buffs[0].key
    : '';
}

function itemBuff(rec, key) {
  if (!rec || !Array.isArray(rec.buffs)) return null;
  return rec.buffs.find((b) => b && b.key === key) || null;
}

function pickSellRecruitCarrier(m, ps, rec) {
  const gd = gdOf(m, ps);
  const cands = [];
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (!c || (itemForbidsDiy(rec) && chessIsDiy(c))) continue;
    if (!hasFreeEquipSlot(m, ps, p, rec)) continue;
    if ((p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId)) continue;
    const loc = ps.find(p.uid);
    const onBoard = loc?.area === 'board' ? 1 : 0;
    const tag = classifyEngineRole(gd, c);
    const uncappedConv = tag.isConverter
      && converterTargetBonds(gd, c).some((b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < 850)
      ? 1
      : 0;
    const hasOpenBond = (c.bonds || []).some((b) => {
      if (!isBondActivatable(m, gd, ps, b)) return false;
      const curL = ps.layers?.[b] || 0;
      return curL < BOND_LAYER_CAP && (!!ps.bonds?.[b]?.active || curL >= 60);
    }) ? 1 : 0;
    const isObtainUnit = hasUnitObtainTrait(gd, p.id) ? 1 : 0;
    const roomScore = (c.bonds || []).reduce((acc, b) => {
      if (!isBondActivatable(m, gd, ps, b)) return acc;
      const curL = ps.layers?.[b] || 0;
      if (!ps.bonds?.[b]?.active && curL < 60) return acc;
      return acc + Math.max(0, BOND_LAYER_CAP - curL);
    }, 0);
    const gold = gd.isGolden(p.id) ? 1 : 0;
    const tier = gd.tierOf(p.id) || 1;
    cands.push({ p, score: uncappedConv * 100 + hasOpenBond * 45 + Math.min(90, roomScore / 15) + isObtainUnit * 25 + onBoard * 30 + gold * 15 + tier * 2 });
  }
  cands.sort((a, b) => b.score - a.score || a.p.uid - b.p.uid);
  return cands[0]?.p || null;
}

function findCoinOnGainPairCarrier(m, ps, gd, rec) {
  const buff = itemBuff(rec, 'equip_with_another_gain_coin_when_gain_char');
  if (!buff) return null;
  const bond = buff.bbStr?.bond || rec.requiresBondId || null;
  const otherIds = String(buff.bbStr?.other_equip || '').split(',').map((s) => s.trim()).filter(Boolean);
  const otherSet = new Set(otherIds);
  const cands = [];
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (!c || (itemForbidsDiy(rec) && chessIsDiy(c))) continue;
    if (bond && !(c.bonds || []).includes(bond)) continue;
    if (!hasFreeEquipSlot(m, ps, p, rec)) continue;
    const holdsOther = (p.items || []).some((it) => otherSet.has(it.id) || otherSet.has(gd.item(it.id)?.baseId));
    const freeSlots = Math.max(0, (gd.equipPerChess || 2) - (p.items?.length || 0));
    const loc = ps.find(p.uid);
    const onBoard = loc?.area === 'board' ? 1 : 0;
    const tier = gd.tierOf(p.id) || 1;
    cands.push({ p, score: (holdsOther ? 100 : 0) + (freeSlots >= 2 ? 40 : 0) + onBoard * 20 + tier * 2 });
  }
  cands.sort((a, b) => b.score - a.score || a.p.uid - b.p.uid);
  return cands[0]?.p || null;
}

function findPartnerForOwnedCoinOnGain(m, ps, gd, itemId) {
  const incomingRec = gd.item(itemId);
  if (!incomingRec) return null;
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (!c || (itemForbidsDiy(incomingRec) && chessIsDiy(c))) continue;
    if (!hasFreeEquipSlot(m, ps, p, incomingRec)) continue;
    for (const it of p.items || []) {
      const heldRec = gd.item(it.id);
      const buff = itemBuff(heldRec, 'equip_with_another_gain_coin_when_gain_char');
      if (!buff) continue;
      const bond = buff.bbStr?.bond || heldRec.requiresBondId || null;
      if (bond && !(c.bonds || []).includes(bond)) continue;
      const otherSet = new Set(String(buff.bbStr?.other_equip || '').split(',').map((s) => s.trim()).filter(Boolean));
      if (otherSet.has(itemId) || otherSet.has(incomingRec.baseId)) {
        const already = (p.items || []).some((x) => otherSet.has(x.id) || otherSet.has(gd.item(x.id)?.baseId));
        if (!already) return p;
      }
    }
  }
  return null;
}

function hasUncappedConverter(m, ps, gd, rec) {
  if (!rec || !classifyEngineRole(gd, rec).isConverter) return false;
  return converterTargetBonds(gd, rec).some(
    (b) => !isBondBlocked(m, gd, b) && (ps.layers?.[b] || 0) < BOND_LAYER_CAP,
  );
}

function pairHeldMorphOnto(m, ps, gd, carrier) {
  if (!carrier) return false;
  if ((carrier.items || []).some((it) => gd.item(it.id)?.canGiveBond)) return true;
  const cRec = gd.chess(carrier.id);
  if (!cRec) return false;
  const heldMorph = [...ps.hand, ...(ps.temp || [])].find((it) => {
    if (!it || it.kind !== 'item') return false;
    const mRec = gd.item(it.id);
    if (!mRec?.canGiveBond) return false;
    if (itemForbidsDiy(mRec) && chessIsDiy(cRec)) return false;
    return hasFreeEquipSlot(m, ps, carrier, mRec);
  });
  return heldMorph ? prtsEquip(m, ps, heldMorph, carrier) : false;
}

function boardFreeEquipSlots(m, ps, gd) {
  const cap = gd.equipPerChess || 2;
  let free = 0;
  for (const p of ps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    free += Math.max(0, cap - (p.items?.length || 0));
  }
  return free;
}

function hasPendingBankedBridge(m, ps, gd) {
  if (m.round < gd.bossRound) return false;
  return (gd.bondIds || []).some((bId) => {
    if (!isBondActivatable(m, gd, ps, bId)) return false;
    const bond = gd.bond(bId);
    if (!bond || bond.countMode === 'BOARD_AND_DECK') return false;
    return !ps.bonds?.[bId]?.active && (ps.layers?.[bId] || 0) >= 100;
  });
}

function isTeamSpBuffItem(rec) {
  return (rec?.buffs || []).some((b) => b?.bb && b.bb.sp_each_person != null);
}

function countOwnedItemCopies(gd, ps, baseId) {
  let count = 0;
  const addItem = (it) => {
    if (!it || it.kind !== 'item') return;
    if (gd.item(it.id)?.baseId === baseId) {
      count += gd.isGolden(it.id) ? 2 : 1;
    }
  };
  for (const it of ps.hand) addItem(it);
  for (const it of ps.temp || []) addItem(it);
  for (const p of ps.allChess()) {
    for (const it of p.items || []) addItem(it);
  }
  return count;
}

function wantsMorphOnBossRound(m, ps, gd, rec) {
  if (!rec?.canGiveBond || m.round < gd.bossRound) return { want: false, immediateCarrier: null };
  const hasRelevantBond = (gd.bondIds || []).some((bId) => {
    if (!isBondActivatable(m, gd, ps, bId)) return false;
    const bond = gd.bond(bId);
    if (!bond || bond.countMode === 'BOARD_AND_DECK') return false;
    const layers = ps.layers?.[bId] || 0;
    if (layers < 100) return false;
    if (!ps.bonds?.[bId]?.active) return true;
    const th = Array.isArray(bond.thresholds) ? bond.thresholds : [];
    const maxTier = th.length;
    return (ps.bonds?.[bId]?.tier || 0) < maxTier;
  });
  if (!hasRelevantBond) return { want: false, immediateCarrier: null };

  const forbidsDiy = itemForbidsDiy(rec);
  const equipCap = gd.equipPerChess || 2;
  let immediateCarrier = null;
  let immediateScore = -Infinity;
  let twoSlotCarriers = 0;

  for (const p of ps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    const cRec = gd.chess(p.id);
    if (!cRec || (forbidsDiy && chessIsDiy(cRec))) continue;
    if (!hasFreeEquipSlot(m, ps, p, rec)) continue;
    const items = p.items || [];
    if (items.some((it) => gd.item(it.id)?.canGiveBond)) continue;
    const nativeBonds = new Set(cRec.bonds || []);
    const unpairedEmblem = items
      .map((it) => gd.item(it.id)?.giveBondId)
      .find((b) => b && !nativeBonds.has(b) && isBondActivatable(m, gd, ps, b));
    if (unpairedEmblem) {
      const layers = ps.layers?.[unpairedEmblem] || 0;
      const active = !!ps.bonds?.[unpairedEmblem]?.active;
      if (layers >= 100 || active) {
        const sc = (active ? 0 : 500) + Math.min(499, layers);
        if (sc > immediateScore) {
          immediateScore = sc;
          immediateCarrier = p;
        }
      }
      continue;
    }
    if ((equipCap - items.length) >= 2) {
      twoSlotCarriers++;
    }
  }

  if (immediateCarrier) {
    return { want: true, immediateCarrier };
  }
  const heldMorphCount = [...ps.hand, ...(ps.temp || [])]
    .filter((it) => it?.kind === 'item' && gd.item(it.id)?.canGiveBond)
    .length;
  if (heldMorphCount < Math.min(3, twoSlotCarriers)) {
    return { want: true, immediateCarrier: null };
  }
  return { want: false, immediateCarrier: null };
}

function countEquippedItemCopies(gd, ps, baseId) {
  let count = 0;
  for (const p of ps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    for (const it of p.items || []) {
      if (gd.item(it.id)?.baseId === baseId) {
        count += gd.isGolden(it.id) ? 2 : 1;
      }
    }
  }
  return count;
}

function findBankedOrConvEmblemCarrier(m, ps, gd, rec, { allowPartialBanked = true } = {}) {
  const bondId = rec?.giveBondId;
  if (!bondId || rec.canGiveBond) return null;
  if (!isBondActivatable(m, gd, ps, bondId)) return null;
  const isFinal = isLastMatchRound(m, gd);
  const heldMorphs = [...ps.hand, ...(ps.temp || [])].filter((it) => it?.kind === 'item' && gd.item(it.id)?.canGiveBond);
  const isActive = !!ps.bonds?.[bondId]?.active;
  const layers = ps.layers?.[bondId] || 0;
  if (isActive && !(isFinal && heldMorphs.length > 0 && layers >= 100)) return null;
  const banked = (layers >= 100 || (isFinal && layers >= 60)) && layers <= BOND_LAYER_CAP;
  const owned = ps.allChess();
  const isConvTarget = layers < BOND_LAYER_CAP && owned.some((p) => {
    const r = p?.kind === 'chess' ? gd.chess(p.id) : null;
    return !!r && classifyEngineRole(gd, r).isConverter && converterTargetBonds(gd, r).includes(bondId);
  });
  if (!banked && !isConvTarget && !isActive) return null;
  const th0 = gd.bond(bondId)?.thresholds?.[0] ?? 99;
  const curCount = ps.bonds?.[bondId]?.count ?? 0;
  const ownedBases = new Set();
  for (const p of owned) {
    if (p?.kind !== 'chess') continue;
    if (pieceBonds(gd, p, m.rules).includes(bondId)) ownedBases.add(gd.baseIdOf(p.id));
  }
  const forbidsDiy = itemForbidsDiy(rec);
  const equipCap = gd.equipPerChess || 2;
  if (isFinal && !isActive) {
    let morphOnBoardCount = 0;
    let twoFreeSlotCarriers = 0;
    for (const p of owned) {
      if (!p || p.kind !== 'chess') continue;
      if (pieceBonds(gd, p, m.rules).includes(bondId)) continue;
      const items = p.items || [];
      const hasMorph = items.some((it) => gd.item(it.id)?.canGiveBond);
      const hasEmblem = items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
      if (hasMorph && !hasEmblem && hasFreeEquipSlot(m, ps, p, rec)) {
        morphOnBoardCount++;
      } else if (!hasMorph && (equipCap - items.length) >= 2 && hasFreeEquipSlot(m, ps, p, rec)) {
        twoFreeSlotCarriers++;
      }
    }
    const morphBridgeCap = Math.min(morphOnBoardCount + heldMorphs.length, morphOnBoardCount + twoFreeSlotCarriers);
    const inMissingTargets = allowPartialBanked && r15BankedBondPlan(m, ps, gd).missingTargets.has(bondId);
    if (!inMissingTargets && Math.max(curCount, ownedBases.size) + Math.max(1, morphBridgeCap) < th0) return null;
  } else if (!isActive && Math.max(curCount, ownedBases.size) + 1 < th0) {
    return null;
  }
  const candidates = owned.filter((p) => {
    if (!p || p.kind !== 'chess') return false;
    const r = gd.chess(p.id);
    if (!r || (forbidsDiy && chessIsDiy(r))) return false;
    if (pieceBonds(gd, p, m.rules).includes(bondId)) return false;
    const items = p.items || [];
    const hasMorph = items.some((it) => gd.item(it.id)?.canGiveBond);
    const hasEmblem = items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
    if (hasMorph && !hasEmblem) return hasFreeEquipSlot(m, ps, p, rec);
    return heldMorphs.length > 0 && hasFreeEquipSlot(m, ps, p, rec) && (equipCap - items.length) >= 2;
  });
  candidates.sort((a, b) => {
    const aMorph = (a.items || []).some((it) => gd.item(it.id)?.canGiveBond) ? 1 : 0;
    const bMorph = (b.items || []).some((it) => gd.item(it.id)?.canGiveBond) ? 1 : 0;
    const aBoard = ps.find(a.uid)?.area === 'board' ? 1 : 0;
    const bBoard = ps.find(b.uid)?.area === 'board' ? 1 : 0;
    const aGold = gd.isGolden(a.id) ? 1 : 0;
    const bGold = gd.isGolden(b.id) ? 1 : 0;
    return bMorph - aMorph || bBoard - aBoard || bGold - aGold || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0) || a.uid - b.uid;
  });
  return candidates[0] || null;
}

function hasProjectionCarrier(m, ps, gd, rec, minTier = 4) {
  const forbidsDiy = itemForbidsDiy(rec);
  return ps.allChess().some((p) => {
    if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) return false;
    const r = gd.chess(p.id);
    if (!r || (forbidsDiy && chessIsDiy(r))) return false;
    const alreadyProjected = (p.items || []).some((it) => itemEffectKey(gd.item(it.id)) === 'equip_round_start_upgrade_char');
    if (alreadyProjected) return false;
    if (hasUncappedConverter(m, ps, gd, r) && (gd.tierOf(p.id) || 1) >= 4) return true;
    return (gd.tierOf(p.id) || 1) >= minTier;
  });
}

/**
 * High-ROI economy, stack, merge, and sell-recruit shop item buyer invoked inside naturalInfiniteSteps.
 * Works across all rounds (including R14-R15) so infinite rolling converts gold/sales into free operators and stacks.
 */
export function buyInfiniteCycleItem(m, ps, { takeOffers = null, floor = 0, reserve = 0 } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return false;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);
  const lastRound = gd.hiddenRound ?? gd.bossRound ?? 15;
  const minLeft = Math.max(floor, reserve);
  const counts = copyCountsMap(gd, ps);

  let bestIdx = -1;
  let bestPrio = 0;
  let bestCarrier = null;
  let bestKind = '';

  ps.shop.slots.forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'item') return;
    if (!canUseItemPiece(m, ps, slot.id)) return;
    const rec = gd.item(slot.id);
    if (!rec) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds || ps.funds - price < minLeft) return;

    let prio = 0;
    let carrier = null;
    let kind = '';

    if (itemBuff(rec, 'sell_char_count_gain_equip_owner_bond')) {
      carrier = pickSellRecruitCarrier(m, ps, rec);
      if (carrier) {
        prio = 100;
        kind = 'sell_recruit';
      }
    } else {
      const partnerCarrier = findPartnerForOwnedCoinOnGain(m, ps, gd, slot.id);
      if (partnerCarrier && m.round <= lastRound) {
        prio = 96;
        carrier = partnerCarrier;
        kind = 'coin_pair';
      } else if (itemBuff(rec, 'equip_with_another_gain_coin_when_gain_char') && m.round <= lastRound) {
        carrier = findCoinOnGainPairCarrier(m, ps, gd, rec);
        if (carrier) {
          prio = 92;
          kind = 'coin_pair';
        }
      } else {
        const effKey = itemEffectKey(rec);
        if (effKey === 'equip_round_start_upgrade_char'
          && !isLastMatchRound(m, gd)
          && ps.funds - price >= Math.max(floor, reserve + (m.round >= gd.bossRound ? 6 : 4))
          && hasProjectionCarrier(m, ps, gd, rec, m.round >= 11 ? 5 : 6)) {
          prio = 94;
          kind = 'projection';
        } else if (effKey === 'use_equip_reward_char_chess' && ps.funds - price >= Math.max(floor, reserve + 2)) {
          const hasPair = ps.allChess().some((p) => {
            if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) return false;
            if (isHarmfulSupportMerge(m, ps, gd, p.id)) return false;
            const c = gd.chess(p.id);
            if (!c || (itemForbidsDiy(rec) && chessIsDiy(c))) return false;
            const base = gd.baseIdOf(p.id);
            const need = gd.mergeCount(base) || 3;
            const tier = gd.tierOf(p.id) || 1;
            const isConv = classifyEngineRole(gd, c).isConverter;
            const isUnitObtain = hasUnitObtainTrait(gd, p.id);
            return (tier >= 5 || isConv || isUnitObtain) && (counts.get(base) || 0) + 1 >= need;
          });
          if (hasPair) {
            prio = 90;
            kind = 'consume';
          }
        } else if (m.round >= gd.bossRound && rec.canGiveBond
          && ps.funds - price >= Math.max(floor, reserve + (isLastMatchRound(m, gd) ? 4 : 8))) {
          const morphCheck = wantsMorphOnBossRound(m, ps, gd, rec);
          if (morphCheck.want) {
            prio = morphCheck.immediateCarrier ? 91 : 88;
            carrier = morphCheck.immediateCarrier;
            kind = 'morph';
          }
        } else if (m.round >= gd.bossRound && rec.giveBondId && !rec.canGiveBond
          && ps.funds - price >= Math.max(floor, reserve + (isLastMatchRound(m, gd) ? 4 : 6))) {
          const emblemCarrier = findBankedOrConvEmblemCarrier(m, ps, gd, rec);
          if (emblemCarrier) {
            prio = 89;
            carrier = emblemCarrier;
            kind = 'bond_emblem';
          }
        } else if (effKey === 'use_equip_reward_char_chess_bond_layer') {
          if (pickIdTagCarrier(m, ps, rec, focus, seconds)) {
            prio = 88;
            kind = 'consume';
          }
        } else if (effKey === 'equip_destory_gain_random_coin') {
          const peek = peekRandomCoin(m, rec);
          if (price <= 1 || (Number.isFinite(peek) && peek >= price)) {
            prio = 86;
            kind = 'consume';
          }
        } else if (effKey === 'use_equip_gain_coin_when_next_round_start'
          && m.round < lastRound && ps.funds - price >= Math.max(floor, reserve + 2)) {
          prio = 84;
          kind = 'consume';
        } else if (effKey === 'use_equip_reward_char_chess_with_same_bond'
          && ps.funds - price >= Math.max(floor, reserve + 2)
          && pickSameBondCarrier(m, ps, rec, focus, seconds)) {
          prio = 82;
          kind = 'consume';
        } else if (effKey === 'use_equip_reward_special_goods_char_chess'
          && m.round >= 10 && ps.funds - price >= Math.max(floor, reserve + 8)
          && pickPagingCarrier(m, ps, rec, focus)) {
          prio = 76;
          kind = 'consume';
        }
      }
    }

    if (prio > bestPrio) {
      bestPrio = prio;
      bestIdx = idx;
      bestCarrier = carrier;
      bestKind = kind;
    }
  });

  if (bestIdx < 0) return false;
  const beforeUids = new Set([...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item').map((p) => p.uid));
  if (!tryAction(() => ps.buy(bestIdx))) return false;
  if ((bestKind === 'sell_recruit' || bestKind === 'coin_pair' || bestKind === 'bond_emblem' || bestKind === 'morph') && bestCarrier) {
    const newItem = [...ps.hand, ...(ps.temp || [])].find((p) => p?.kind === 'item' && !beforeUids.has(p.uid));
    if (newItem && prtsEquip(m, ps, newItem, bestCarrier) && bestKind === 'bond_emblem') {
      pairHeldMorphOnto(m, ps, gd, bestCarrier);
    }
  } else if (bestKind === 'projection') {
    equipDoctorsProjection(m, ps);
  }
  useImmediateConsumables(m, ps, { takeOffers });
  return true;
}

export function canUseItemPiece(m, ps, id) {
  const gd = gdOf(m, ps);
  const rec = gd.item(id);
  if (!rec || rec.booster === true) return false;
  const consume = typeof rec.kind === 'string' && rec.kind.startsWith('consume_on_equip');
  if (rec.itemType === 'MAGIC' || consume) {
    return !m.registry || m.registry.has('item:' + itemKey(id));
  }
  return true;
}

export function hasFreeEquipSlot(m, ps, piece, incomingRec = null) {
  const gd = gdOf(m, ps);
  const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
  const items = piece?.items || [];
  return policy.accepts(items, incomingRec)
    && (!policy.occupies(incomingRec) || policy.slotsUsed(items) < policy.slotCap(gd.equipPerChess));
}

function isPriorityStackOrCoinItem(rec) {
  if (!rec) return false;
  const key = itemEffectKey(rec);
  return COIN_CONSUMABLE_KEYS.has(key)
    || key === 'use_equip_reward_char_chess_bond_layer'
    || key === 'use_equip_reward_char_chess_with_same_bond'
    || key === 'use_equip_reward_special_goods_char_chess'
    || key === 'equip_round_start_upgrade_char';
}

// ---- Row 6f: the Knightly Savings pot (骑士储蓄罐) ----------------------------------------------------------------
// data/items.json chess_item_3_12_e_a: destroyed on equip for 1-6 funds (params min/max); its golden form
// chess_item_3_12_e_b gives 2-12. Two normal pots merge into the golden one on arrival (upgradeNum 2,
// player/acquire.js acquireItem → _mergeItem). band_justin grants a normal pot at the prep start of rounds 1, 4, 7 and
// 10 (data/bands.json preparation_start_gain_chess_from_round).
const SAVINGS_POT_BASE = 'chess_item_3_12_e_a';
// Bot tuning: a normal pot waits for the strategy's next pot when it comes within this many rounds (round 1 → 4).
const POT_MERGE_WAIT_ROUNDS = 3;
// Bot tuning: a held pot (a golden one, or a normal one with no merge coming) is opened at the latest this many
// rounds after she first held it.
const POT_MAX_HOLD_ROUNDS = 2;
// Bot tuning: at or under this LP the seat cannot afford to wait and opens at once (prtsLevelUp's bleedingWeak line).
const POT_DANGER_LP = 14;

/** The random-coin range of a pot record: params { min, max } (data/items.json), as the handler reads them. */
function coinRange(rec) {
  const p = rec?.params || {};
  const lo = Number.isInteger(p.min) ? p.min : 1;
  const hi = Math.max(lo, Number.isInteger(p.max) ? p.max : lo);
  return { lo, hi };
}

/**
 * The funds equipping a random-coin item would give now: the handler draws `lo + rng.int(hi - lo + 1)` from the meta
 * stream (builtinMeta.js equip_destory_gain_random_coin; effectsMeta.js makeCtx rng = m.rngMeta), and dispatchItem runs
 * only that item's handler, so its draw is the stream's next one. Read on a clone (rng.js clone), so nothing is
 * consumed; the same foresight as peekFutureShops. null without a cloneable stream.
 */
export function peekRandomCoin(m, rec) {
  const rng = typeof m?.rngMeta?.clone === 'function' ? m.rngMeta.clone() : null;
  if (!rng || !rec) return null;
  const { lo, hi } = coinRange(rec);
  return lo + rng.int(hi - lo + 1);
}

/** Rounds after `round` at whose prep start the seat's strategy grants a normal savings pot (data/bands.json). */
function bandPotRoundsAfter(gd, ps, round) {
  const band = gd.band?.(ps.bandId);
  const out = [];
  for (const b of Array.isArray(band?.buffs) ? band.buffs : []) {
    if (b?.key !== 'preparation_start_gain_chess_from_round' || b.bbStr?.chess !== SAVINGS_POT_BASE) continue;
    const r = Number(b.bb?.round);
    if (Number.isInteger(r) && r > round) out.push(r);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Row 6f (Yuri): keep the first pot until the strategy's next one merges it into the golden pot, then open the golden
 * pot when its known payout is worth it. Only on a seat whose strategy grants pots (band_justin's own buffs in
 * data/bands.json); any other seat opens a pot at once. True to open `piece` now:
 * - a normal pot is held while the next band pot comes within POT_MERGE_WAIT_ROUNDS before the boss round, the seat's
 *   LP is above POT_DANGER_LP and the hand keeps a free slot (any role: rounds 1-3 rarely cost LP, and the LP gate
 *   covers an anchor in danger);
 * - otherwise she reads the payout (peekRandomCoin) and opens when it is at least the range's mean, when it pays for a
 *   shop level-up she cannot afford now and her level curve still wants (PRTS_LEVEL_TARGET), after POT_MAX_HOLD_ROUNDS,
 *   from the round before the boss round on, with the hand full or the pot in the temp row (due at the prep end), or
 *   when the payout cannot be read.
 */
function shouldOpenPot(m, ps, piece, rec) {
  const gd = gdOf(m, ps);
  // only the seat whose strategy deals pots plans them (Justin Jr.); a pot another seat buys is opened at once
  if (!bandPotRoundsAfter(gd, ps, 0).length) return true;
  // a normal pot whose merge is coming waits for it whatever the hand holds: only danger opens it (a full hand keeps
  // it in the hand; the prep end never destroys it, botPrtsPrepEnd.js prtsResolveTemp)
  if (!rec.isGolden && (ps.lp ?? 0) > POT_DANGER_LP) {
    const next = bandPotRoundsAfter(gd, ps, m.round)[0];
    if (next != null && next - m.round <= POT_MERGE_WAIT_ROUNDS && next < gd.bossRound) return false;
  }
  if (!canKeepItem(m, ps, piece, Infinity)) return true;
  const payout = peekRandomCoin(m, rec);
  if (payout == null || !canKeepItem(m, ps, piece, POT_MAX_HOLD_ROUNDS)) return true;
  const { lo, hi } = coinRange(rec);
  if (payout * 2 >= lo + hi) return true;
  const price = Math.max(0, ps.shop?.upgradePrice ?? Infinity);
  const target = PRTS_LEVEL_TARGET[Math.min(PRTS_LEVEL_TARGET.length - 1, m.round + 1)];
  return ps.shop.level < gd.maxShopLevel && ps.shop.level < target && ps.funds < price && ps.funds + payout >= price;
}

/**
 * Records the round she first held a consumable she keeps (a savings pot, a Communicator): JSON state
 * `prtsState(ps).heldSince` (uid → round), pruned to items still in the hand or temp row, so it stays small.
 */
function noteItemHeld(m, ps, piece) {
  const st = prtsState(ps);
  const owned = new Set([...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item').map((p) => String(p.uid)));
  const next = {};
  for (const [uid, r] of Object.entries(st.heldSince || {})) if (owned.has(uid)) next[uid] = r;
  if (next[piece.uid] == null) next[piece.uid] = m.round;
  st.heldSince = next;
}

/** True while a kept consumable may still wait: not in the temp row, a free hand slot, LP above the danger line. */
function canKeepItem(m, ps, piece, maxRounds) {
  const gd = gdOf(m, ps);
  if ((ps.temp || []).includes(piece) || freeSlot(ps.hand) < 0) return false;
  if (m.round >= gd.bossRound - 1 || (ps.lp ?? 0) <= POT_DANGER_LP) return false;
  const since = prtsState(ps).heldSince?.[piece.uid] ?? m.round;
  return m.round - since < maxRounds;
}

function isSavingsPot(gd, id) {
  return gd.item(id)?.baseId === SAVINGS_POT_BASE;
}

/**
 * True for an item whose funds come the moment it is used: equip_destory_gain_random_coin (data/items.json: the
 * savings pot, the alliance coin chess_item_1_03_e_a). Funds left at the prep end are lost (docs/META.md §1 prep end),
 * so such an item is used only while the prep can still spend them.
 */
export function isImmediateFundsItem(gd, id) {
  return itemEffectKey(gd.item(id)) === 'equip_destory_gain_random_coin';
}

/**
 * Row 6f follow-up: true once this prep's spending is over (prtsMaybeFreeze, the step after the spend-down, marks
 * `prtsState(ps).spendDoneRound`): an immediate-funds item used now would pay funds nothing spends, so it waits for the
 * next prep.
 */
function spendingOver(m, ps) {
  return prtsState(ps).spendDoneRound === m.round;
}

// ---- Row 6i: the Simple Communicator (简易通讯机) -------------------------------------------------------------------
// data/items.json chess_item_2_06_e_a (price 2), use_equip_reward_char_chess_with_same_bond { count: 1 }: destroyed on
// equip, it gives one random operator that shares an alliance with the carrier, of tier <= the shop level
// (builtinMeta.js rollSameBond: ctx.rollChess, a copy-weighted pool draw on the meta stream). Bot tuning: the value
// of a result below which she keeps the item for a later shop or level, and how long at most.
const COMM_USE_VALUE = 2;
const COMM_MAX_HOLD_ROUNDS = 2;
// Bot tuning (row 6j2): a result's stack supply (botPrtsTraits.js stackSupplyPoints) at its cap counts as much as a
// result she must have (3 on this scale), less in proportion.
const COMM_SUPPLY_SCALE = 3;

/**
 * The operator equipping the Communicator on `carrier` would give now: the handler's draw (pool.roll on the meta
 * stream, a pool copy of tier <= the shop level sharing an alliance with the carrier, the seat's custom stock
 * included) read on a clone (rng.js clone), so nothing is consumed. null without a cloneable stream or a result.
 */
export function peekSameBondResult(m, ps, carrier) {
  const rng = typeof m?.rngMeta?.clone === 'function' ? m.rngMeta.clone() : null;
  if (!rng || !m.pool || !carrier) return null;
  const gd = gdOf(m, ps);
  const bonds = new Set(pieceBonds(gd, carrier, m.rules));
  if (!bonds.size) return null;
  const extra = typeof ps.diyStockEntries === 'function' ? ps.diyStockEntries() : null;
  return m.pool.roll(rng, {
    maxTier: ps.shop.level,
    tier: null,
    filter: (id) => (gd.chess(id)?.bonds || []).some((b) => bonds.has(b)),
    extra,
  }) || null;
}

/**
 * What a free operator `id` is worth to the seat, on the Communicator's own scale: 3 for a copy that completes a merge
 * or a focus member she lacks (while the focus is short of its top threshold), 2 for a focus copy toward a pair,
 * 1.5 for a new member of one of her second alliances (`seconds`, playbook UV19), else its tier / 6 (a free unit sells for 1 fund). Row 6j2: at least
 * what the stacks it would supply are worth on her board (the trait reader, the same logic as a unit card's buy score).
 */
function freeUnitValue(m, ps, id, focus, seconds) {
  const gd = gdOf(m, ps);
  const rec = id ? gd.chess(id) : null;
  if (!rec) return 0;
  const base = gd.baseIdOf(id);
  const copies = copyCountsMap(gd, ps).get(base) || 0;
  const bonds = rec.bonds || [];
  if (!rec.isGolden && copies + 1 >= (gd.mergeCount(base) || 3)) return 3;
  const supply = COMM_SUPPLY_SCALE * stackSupplyPoints(m, ps, { gd, owned: ownedBandSummary(m, ps) }, id).points
    / SUPPLY_POINTS_CAP;
  if (focus && bonds.includes(focus)) {
    const short = (ps.bonds?.[focus]?.count ?? 0) < topBondThreshold(gd, focus);
    if (copies === 0 && short) return 3;
    return Math.max(2, supply);
  }
  if (bonds.some((b) => seconds.includes(b)) && copies === 0) return Math.max(1.5, supply);
  return Math.max((gd.tierOf(id) || 1) / 6, supply);
}

/**
 * Row 6j2: true when the Communicator's best read line supplies more stack value on her board, net of its price, than
 * every operator card she can pay for in this shop (botPrtsTraits.js compareSupplyLines: one logic for both lines).
 */
function communicatorSupplyWins(m, ps, rec, price) {
  const gd = gdOf(m, ps);
  const lines = [];
  for (const piece of legalCarriersFor(m, ps, rec, false)) {
    if (!hasFreeEquipSlot(m, ps, piece, rec)) continue;
    const id = peekSameBondResult(m, ps, piece);
    if (id) lines.push({ id, price, via: rec.id ?? rec.baseId, carrier: piece.uid });
  }
  if (!lines.length) return false;
  for (const s of ps.shop?.slots || []) {
    if (!s || s.sold || s.kind !== 'chess' || ps.priceOf(s) > ps.funds) continue;
    lines.push({ id: s.id, price: ps.priceOf(s) });
  }
  const best = compareSupplyLines(m, ps, { gd, owned: ownedBandSummary(m, ps) }, lines)[0];
  return !!best?.via && best.points > 0 && best.net > 0;
}

/**
 * The best Communicator carrier by its read result: { carrier, value, id }, or null when none reads. Only carriers
 * with a free equipment slot (a full one would lose an item to the replace rule, docs/design/match.md §6.2 Equipment).
 */
function bestCommunicatorUse(m, ps, rec, focus, seconds) {
  let best = null;
  for (const piece of legalCarriersFor(m, ps, rec, false)) {
    if (!hasFreeEquipSlot(m, ps, piece, rec)) continue;
    const id = peekSameBondResult(m, ps, piece);
    if (!id) continue;
    const value = freeUnitValue(m, ps, id, focus, seconds);
    if (!best || value > best.value) best = { carrier: piece, value, id };
  }
  return best;
}

// Rows 6i, 6j2, 6o: the items whose result she can read before buying them, keyed by their buff key (data/items.json
// buffs[].key, the key builtinMeta.js runs). Each reader returns the operator id equipping the item on `carrier` gives
// now, or null when the handler's result is not read exactly.
const ITEM_RESULT_READERS = Object.freeze({
  // builtinMeta.js use_equip_reward_char_chess_with_same_bond: `count` draws of rollSameBond; a single draw (bb.count 1,
  // the normal record) is read exactly on a clone of the meta stream (peekSameBondResult); two draws are not
  use_equip_reward_char_chess_with_same_bond: (m, ps, carrier, bb) => (
    Number(bb?.count ?? 1) === 1 ? peekSameBondResult(m, ps, carrier) : null
  ),
  // builtinMeta.js use_equip_reward_char_chess: with at least 2 normal copies of the carrier's operator owned it gives
  // another copy (no pool copy needed); with fewer it draws a random operator, which is not read
  use_equip_reward_char_chess: (m, ps, carrier) => {
    const gd = gdOf(m, ps);
    const base = gd.baseIdOf(carrier.id);
    const owned = ps.allChess().filter((p) => !gd.isGolden(p.id) && gd.baseIdOf(p.id) === base).length;
    return owned >= 2 ? base : null;
  },
});

/**
 * Rows 6i, 6j2, 6o: what buying item `itemId` and equipping it would give, per carrier with a free equipment slot (a
 * full one would lose an item to the replace rule): [{ carrier, id }], the result read as its handler would roll it now.
 * null when the item gives no operator she can read (no reader for its buff key, or not usable by the seat).
 */
export function readItemResults(m, ps, itemId) {
  const gd = gdOf(m, ps);
  const rec = gd.item(itemId);
  const buff = Array.isArray(rec?.buffs) ? rec.buffs[0] : null;
  const reader = buff ? ITEM_RESULT_READERS[buff.key] : null;
  if (!reader || !canUseItemPiece(m, ps, itemId)) return null;
  const out = [];
  for (const piece of legalCarriersFor(m, ps, rec, false)) {
    if (!hasFreeEquipSlot(m, ps, piece, rec)) continue;
    const id = reader(m, ps, piece, buff.bb);
    if (id && gd.chess(id)) out.push({ carrier: piece, id });
  }
  return out;
}

function copyCountsMap(gd, ps) {
  const out = new Map();
  for (const p of ps.allChess()) {
    if (gd.isGolden(p.id)) continue;
    const base = gd.baseIdOf(p.id);
    out.set(base, (out.get(base) || 0) + 1);
  }
  return out;
}

function ownedBaseSet(gd, ps) {
  const bases = new Set();
  for (const p of ps.allChess()) bases.add(gd.baseIdOf(p.id));
  return bases;
}

function legalCarriersFor(m, ps, itemRec, preferDeployed = true) {
  const gd = gdOf(m, ps);
  const forbidsDiy = itemForbidsDiy(itemRec);
  const pool = preferDeployed
    ? [...ps.board.values()].filter((p) => p?.kind === 'chess')
    : ps.allChess();
  const list = pool.filter((p) => {
    const rec = gd.chess(p.id);
    if (!rec) return false;
    if (forbidsDiy && chessIsDiy(rec)) return false;
    return true;
  });
  list.sort((a, b) => {
    const ar = hasFreeEquipSlot(m, ps, a, itemRec) ? 1 : 0;
    const br = hasFreeEquipSlot(m, ps, b, itemRec) ? 1 : 0;
    if (br !== ar) return br - ar;
    return a.uid - b.uid;
  });
  return list;
}

function pickIdTagCarrier(m, ps, itemRec, focus, seconds) {
  const gd = gdOf(m, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  let best = null;
  let bestScore = -Infinity;
  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules);
    let score = free ? 20 : -5;
    if (ps.find(piece.uid)?.area === 'board') score += 4;
    for (const b of bonds) {
      if (b === 'emptyShip') continue;
      if (b === focus) score += 10;
      else if (seconds.includes(b)) score += 6;
      else if (ps.bonds?.[b]?.active) score += 5;
      else score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

function pickSameBondCarrier(m, ps, itemRec, focus, seconds) {
  const gd = gdOf(m, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  let best = null;
  let bestScore = -Infinity;
  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules).filter((b) => b !== 'emptyShip');
    if (!bonds.length) continue;
    let score = free ? 12 : -5;
    if (bonds.includes(focus)) score += 20;
    if (bonds.some((b) => seconds.includes(b))) score += 8;
    for (const b of bonds) {
      if (b !== focus && ps.bonds?.[b]?.active) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

function pickPagingCarrier(m, ps, itemRec, focus) {
  const gd = gdOf(m, ps);
  const ownedBases = ownedBaseSet(gd, ps);
  const counts = copyCountsMap(gd, ps);
  const candidates = legalCarriersFor(m, ps, itemRec, false);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  let best = null;
  let bestProb = -1;

  const focusCapped = !!focus && (ps.layers?.[focus] || 0) >= BOND_LAYER_CAP;
  for (const piece of candidates) {
    const free = hasFreeEquipSlot(m, ps, piece, itemRec);
    if (!free && !consume) continue;
    const bonds = pieceBonds(gd, piece, m.rules).filter((b) => b !== 'emptyShip');
    if (!bonds.length) continue;
    const pieceRec = gd.chess(piece.id);
    const pieceRole = pieceRec ? classifyEngineRole(gd, pieceRec) : null;
    const isValuablePiece = hasUncappedConverter(m, ps, gd, pieceRec) || !!pieceRole?.isCopyPrepFin;
    let totalWeight = 0;
    let usefulWeight = 0;
    for (const [id, entry] of m.pool?.entries || []) {
      if (!(entry.left > 0) || entry.tier > ps.shop.level) continue;
      const base = gd.baseIdOf(id);
      const cb = gd.chess(id)?.bonds || [];
      if (!cb.some((b) => bonds.includes(b))) continue;
      totalWeight += entry.left;
      const inTarget = focusCapped
        ? cb.some((b) => {
          const l = ps.layers?.[b] || 0;
          return l < BOND_LAYER_CAP && (ps.bonds?.[b]?.active || l >= 100);
        })
        : (focus && cb.includes(focus));
      const ownedCount = counts.get(base) || 0;
      const completesMerge = ownedCount + 1 >= (gd.mergeCount(base) || 3);
      if (inTarget && (!ownedBases.has(base) || completesMerge)) {
        usefulWeight += entry.left * (completesMerge ? 1.4 : 1.0);
      } else if (!focus && !ownedBases.has(base)) {
        usefulWeight += entry.left * 0.5;
      }
    }
    const pOne = totalWeight > 0 ? Math.min(1, usefulWeight / totalWeight) : 0;
    const activeTargetBonus = !focusCapped && bonds.includes(focus) ? 0.05 : 0;
    const convBonus = focusCapped && isValuablePiece ? 0.08 : 0;
    const pOffer = 1 - (1 - pOne) ** 3 + activeTargetBonus + convBonus + (free ? 0.02 : 0);
    if (pOffer > bestProb) {
      bestProb = pOffer;
      best = piece;
    }
  }
  return best;
}

let activeMimicryProbe = null;

/**
 * Synchronous probe scope for ShadowMatch Mimicry branching (never mutates ShadowMatch fields).
 * When `forcedBase` is null, records up to 4 distinct eligible Mimicry pair bases in default priority order.
 * When `forcedBase` is set, forces `pickMimicryCarrier` to choose that base if still eligible.
 */
export function withMimicryProbe(forcedBase, fn) {
  const prev = activeMimicryProbe;
  const state = { forcedBase: forcedBase || null, candidates: [] };
  activeMimicryProbe = state;
  try {
    fn();
    return state.candidates;
  } finally {
    activeMimicryProbe = prev;
  }
}

function pickMimicryCarrier(m, ps, itemRec, focus) {
  const gd = gdOf(m, ps);
  const counts = copyCountsMap(gd, ps);
  const forbidsDiy = itemForbidsDiy(itemRec);
  const consume = typeof itemRec.kind === 'string' && itemRec.kind.startsWith('consume_on_equip');
  const focusCapped = !!focus && (ps.layers?.[focus] || 0) >= BOND_LAYER_CAP;
  const hasCopyPrepFin = ps.allChess().some((q) => {
    const r = q?.kind === 'chess' ? gd.chess(q.id) : null;
    return !!r && classifyEngineRole(gd, r).isCopyPrepFin;
  });
  const useConvPrio = hasCopyPrepFin || m.round >= gd.bossRound || focusCapped;

  const pairs = ps.allChess()
    .filter((p) => {
      if (gd.isGolden(p.id)) return false;
      if (isHarmfulSupportMerge(m, ps, gd, p.id)) return false;
      const rec = gd.chess(p.id);
      if (!rec || (forbidsDiy && chessIsDiy(rec))) return false;
      if (!hasFreeEquipSlot(m, ps, p, itemRec) && !consume) return false;
      const base = gd.baseIdOf(p.id);
      const need = gd.mergeCount(base) || 3;
      const tier = gd.tierOf(p.id) || 1;
      return (tier >= 4 || classifyEngineRole(gd, rec).isConverter) && (counts.get(base) || 0) + 1 >= need;
    })
    .sort((a, b) => {
      const aConv = useConvPrio && hasUncappedConverter(m, ps, gd, gd.chess(a.id)) ? 1 : 0;
      const bConv = useConvPrio && hasUncappedConverter(m, ps, gd, gd.chess(b.id)) ? 1 : 0;
      const aFocus = !focusCapped && (gd.chess(a.id)?.bonds || []).includes(focus) ? 1 : 0;
      const bFocus = !focusCapped && (gd.chess(b.id)?.bonds || []).includes(focus) ? 1 : 0;
      return bConv - aConv
        || bFocus - aFocus
        || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
        || a.uid - b.uid;
    });
  if (activeMimicryProbe) {
    if (activeMimicryProbe.candidates.length === 0) {
      const seen = new Set();
      for (const p of pairs) {
        const base = gd.baseIdOf(p.id);
        if (seen.has(base)) continue;
        seen.add(base);
        activeMimicryProbe.candidates.push(base);
        if (activeMimicryProbe.candidates.length >= 4) break;
      }
    }
    if (activeMimicryProbe.forcedBase) {
      return pairs.find((p) => gd.baseIdOf(p.id) === activeMimicryProbe.forcedBase) || pairs[0] || null;
    }
  }
  return pairs[0] || null;
}

/**
 * Equip and consume coin dolls/piggy bank, ID tags, communicators, paging modules, and T4+ Mimicry
 * immediately so generated funds and free operator offers are available in the same prep step.
 */
export function useImmediateConsumables(m, ps, { takeOffers = null } = {}) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);
  const keepList = planOf(m, ps).items?.keep;
  const tried = new Set();

  for (let guard = 0; guard < 12; guard++) {
    const pieces = [...ps.hand, ...(ps.temp || [])];
    const item = pieces.find((p) => {
      if (!p || p.kind !== 'item' || tried.has(p.uid) || !canUseItemPiece(m, ps, p.id)) return false;
      if (keepList?.includes(p.id)) return false;
      const rec = gd.item(p.id);
      // row 6d: alliance coins bought with the spend-down's last funds are kept for the next prep (botPrtsEconomy.js
      // bankLeftoverWithCoin); cracking them now would give back a fund the prep end takes away
      if (st.bankedCoinRound === m.round && String(p.id).startsWith('chess_item_1_03_e_')) return false;
      // row 6f follow-up: once the prep's spending is over, funds from a pot or coin would be lost at the prep end
      if (spendingOver(m, ps) && isImmediateFundsItem(gd, p.id)) return false;
      return isPriorityStackOrCoinItem(rec) || itemEffectKey(rec) === 'use_equip_reward_char_chess';
    });
    if (!item) break;
    tried.add(item.uid);

    const rec = gd.item(item.id);
    const key = itemEffectKey(rec);
    let target;

    if (COIN_CONSUMABLE_KEYS.has(key) || key.includes('gain_coin')) {
      // row 6f: a savings pot waits for the merge into the golden pot and for a payout worth taking
      if (isSavingsPot(gd, item.id) && !shouldOpenPot(m, ps, item, rec)) {
        noteItemHeld(m, ps, item);
        continue;
      }
      // Prefer carriers whose active or >= 60L activatable alliances have room under BOND_LAYER_CAP (avoids overflowing 999L bonds).
      const bondRoomOf = (piece) => {
        const pBonds = pieceBonds(gd, piece, m.rules);
        let room = 0;
        for (const bId of pBonds) {
          if (!isBondActivatable(m, gd, ps, bId)) continue;
          const curL = ps.layers?.[bId] || 0;
          if (!ps.bonds?.[bId]?.active && curL < 60) continue;
          room += Math.max(0, BOND_LAYER_CAP - curL);
        }
        return room;
      };
      const cands = legalCarriersFor(m, ps, rec, false)
        .filter((p) => hasFreeEquipSlot(m, ps, p, rec))
        .sort((a, b) => bondRoomOf(b) - bondRoomOf(a) || a.uid - b.uid);
      target = cands[0] || null;
    } else if (key === 'use_equip_reward_char_chess_bond_layer') {
      target = pickIdTagCarrier(m, ps, rec, focus, seconds);
    } else if (key === 'use_equip_reward_char_chess_with_same_bond') {
      // row 6i: with the result read, the carrier whose result is worth most; a result worth less than
      // COMM_USE_VALUE is left for a later shop level (a wider draw) or roll, at most COMM_MAX_HOLD_ROUNDS
      const use = bestCommunicatorUse(m, ps, rec, focus, seconds);
      if (use && use.value < COMM_USE_VALUE && canKeepItem(m, ps, item, COMM_MAX_HOLD_ROUNDS)) {
        noteItemHeld(m, ps, item);
        continue;
      }
      target = use ? use.carrier : pickSameBondCarrier(m, ps, rec, focus, seconds);
    } else if (key === 'use_equip_reward_special_goods_char_chess') {
      target = pickPagingCarrier(m, ps, rec, focus);
    } else if (key === 'use_equip_reward_char_chess') {
      target = pickMimicryCarrier(m, ps, rec, focus);
    } else {
      continue;
    }

    if (!target) continue;
    if (prtsEquip(m, ps, item, target) && takeOffers && ps.offers?.length) {
      takeOffers(m, ps);
    }
  }
}

/**
 * Find the single best priority shop item to buy right now (Damazti Isomorph, bridge bond item,
 * Doctor's Projection, T4+ Mimicry, stack/coin consumables, or boss combat gear).
 * `hold(idx)`, when given: the funds that must stay after buying slot `idx` (row 6o, the spending plan's funds,
 * botPrtsEconomy.js prtsPlanHold); an item that would go below it is not a candidate.
 * Returns { slotIdx, priority } or null.
 */
export function findBestPrtsShopItem(m, ps, { allowLooseCombatGear = false, hold = null } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const gearPol = prtsEffectivePolicy(m, ps, { rawRole: st.role }).combatGearPolicy(m, ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);
  const bankReserve = fundsReserveOf(m, ps);
  const counts = copyCountsMap(gd, ps);

  const morphCount = countOwnedMorphs(gd, ps);
  const hasMorph = morphCount > 0;
  const hasHighThreshold = !!focus && topBondThreshold(gd, focus) > (ps.deployCap || gd.deployCap || 8);
  const hasBridgeAccess = hasMorph || hasFreeBondItem(gd, ps) || bandGrantsMorph(gd, ps.bandId) || hasHighThreshold;

  const needsAnotherEmblem = (bondId) => {
    const ownedEmblems = countOwnedEmblemsFor(gd, ps, bondId);
    return ownedEmblems === 0 || morphCount > ownedEmblems;
  };

  let bestSlot = -1;
  let bestPriority = 0;

  ps.shop.slots.forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'item') return;
    if (!canUseItemPiece(m, ps, slot.id)) return;
    const rec = gd.item(slot.id);
    if (!rec) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds || (hold && ps.funds - price < hold(idx))) return;

    const effKey = itemEffectKey(rec);
    let priority = 0;

    if (m.round < gd.bossRound && ps.funds - price >= bankReserve && drainStackCarrier(m, ps, rec)) {
      // UV31: a drain item with a knock-out stacker to carry it (drainStackCarrier), in the band of the combat gear that
      // completes a merge (60 + tier below)
      priority = DRAIN_STACK_PRIORITY + (rec.tier || 1);
    } else if (rec.canGiveBond && m.round >= 4 && m.round < gd.bossRound) {
      if (ps.funds - price >= bankReserve || !bankReserve) priority = 100;
    } else if (rec.giveBondId && !rec.canGiveBond && m.round >= 4 && m.round < gd.bossRound
      && rec.giveBondId === focus && !needsAnotherEmblem(rec.giveBondId)) {
      // HY8: do not buy a redundant focus emblem copy (morphs <= emblems) through the combat fallback.
      priority = 0;
    } else if (rec.giveBondId && !rec.canGiveBond && m.round >= 4 && m.round < gd.bossRound
      && (rec.giveBondId === focus || (seconds.includes(rec.giveBondId) && hasMorph))
      && hasBridgeAccess
      && needsAnotherEmblem(rec.giveBondId)
      && ps.funds - price >= Math.max(bankReserve, 4)) {
      priority = 86;
    } else if ((effKey === 'equip_round_start_upgrade_char' && !noLaterRound(m, gd)) || effKey === 'use_equip_upgrade_char') {
      const hasCarrier = hasProjectionCarrier(m, ps, gd, rec, m.round >= 11 ? 4 : 5);
      if (hasCarrier && ps.funds - price >= bankReserve) priority = 88;
    } else if (effKey === 'use_equip_reward_char_chess') {
      const hasLivePair = ps.allChess().some((p) => {
        if (gd.isGolden(p.id)) return false;
      if (isHarmfulSupportMerge(m, ps, gd, p.id)) return false;
        const c = gd.chess(p.id);
        if (!c || (itemForbidsDiy(rec) && chessIsDiy(c))) return false;
        const base = gd.baseIdOf(p.id);
        return ((gd.tierOf(p.id) || 1) >= 4 || classifyEngineRole(gd, c).isConverter)
          && (counts.get(base) || 0) + 1 >= (gd.mergeCount(base) || 3);
      });
      if (hasLivePair && ps.funds - price >= Math.max(bankReserve, 4)) priority = 84;
    } else if (itemBuff(rec, 'sell_char_count_gain_equip_owner_bond')
      && (m.round >= 8 || hasUnlockedEngine(m, ps, gd))
      && ps.funds - price >= bankReserve
      && pickSellRecruitCarrier(m, ps, rec)) {
      priority = 89;
    } else if ((findPartnerForOwnedCoinOnGain(m, ps, gd, slot.id)
      || (itemBuff(rec, 'equip_with_another_gain_coin_when_gain_char') && findCoinOnGainPairCarrier(m, ps, gd, rec)))
      && m.round <= (gd.hiddenRound ?? gd.bossRound ?? 15)
      && ps.funds - price >= bankReserve) {
      priority = 87;
    } else if (effKey === 'use_equip_reward_char_chess_with_same_bond' && m.round <= (gd.hiddenRound ?? gd.bossRound ?? 15)
      && ps.funds - price >= (m.round >= gd.bossRound ? Math.max(bankReserve, 2) : bankReserve)
      && ((bestCommunicatorUse(m, ps, rec, focus, seconds)?.value ?? 0) >= 3
        || communicatorSupplyWins(m, ps, rec, price)
        || (m.round >= gd.bossRound && !!pickSameBondCarrier(m, ps, rec, focus, seconds)))) {
      // row 6i: the Communicator whose read result is a focus member she lacks or a merge copy (a single-alliance
      // focus carrier makes that certain) is bought before an off-plan unit; row 6j2: also when its read result is the
      // best stack supply line of this shop net of price (the same trait-reader logic that values the unit cards)
      priority = 80;
    } else if (m.round >= 4 && m.round <= (gd.hiddenRound ?? gd.bossRound ?? 15) && isPriorityStackOrCoinItem(rec)) {
      const isImmediateCoin = effKey === 'equip_destory_gain_random_coin' || effKey === 'use_equip_gain_coin_when_next_round_start';
      const keepBuffer = Math.max(bankReserve, m.round >= gd.bossRound ? 2 : (isImmediateCoin ? 6 : 8));
      if (ps.funds - price >= keepBuffer) {
        if (isImmediateCoin && (m.round < gd.bossRound || effKey === 'equip_destory_gain_random_coin')) priority = 78;
        else if (effKey === 'gain_coin_when_round_start') priority = gd.bossRound - m.round >= 5 ? 74 : 0;
        else if (effKey === 'use_equip_reward_char_chess_bond_layer' || m.round < gd.bossRound) priority = 73;
      }
    } else if (m.round >= gd.bossRound && COMBAT_ITEM_CATEGORIES.includes(rec.category)) {
      const isUnpairedEmblem = !!rec.giveBondId && !rec.canGiveBond && !findBankedOrConvEmblemCarrier(m, ps, gd, rec);
      const blockEmblemSpam = isUnpairedEmblem && (hasPendingBankedBridge(m, ps, gd) || boardFreeEquipSlots(m, ps, gd) <= 2);
      const blockSpDup = isTeamSpBuffItem(rec) && countOwnedItemCopies(gd, ps, rec.baseId) >= 2;
      if (!blockEmblemSpam && !blockSpDup) {
        const scored = scoreCombatShopItem(m, ps, rec, { focus, seconds });
        if (scored && ps.funds - price >= bankReserve) {
          priority = Math.max(62 + (rec.tier || 1), scored.priority);
        }
      }
    } else if (m.round >= 6 && m.round < gd.bossRound && prtsEffectivePolicy(m, ps, { rawRole: st.role }).isHyperFarmingActive(m, ps)
      && !isBondBlocked(m, gd, 'visiShip') && (ps.layers?.visiShip || 0) < 150
      && isHyperFarmItemId(slot.id)
      && ps.funds - price >= Math.max(bankReserve, 2)
      && ps.allChess().some((p) => p?.kind === 'chess'
        && gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE
        && hasFreeEquipSlot(m, ps, p, rec)
        && !(p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId))) {
      const rankIdx = HYPER_FARM_ITEM_PREFIXES.findIndex((pfx) => String(slot.id).startsWith(pfx));
      priority = 92 - (rankIdx >= 0 ? rankIdx * 2 : 8);
    } else if (m.round >= gearPol.minRound && m.round < gd.bossRound && COMBAT_ITEM_CATEGORIES.includes(rec.category)) {
      const blockPreBossSpDup = isTeamSpBuffItem(rec) && countOwnedItemCopies(gd, ps, rec.baseId) >= 2;
      if (!blockPreBossSpDup) {
        const completesMerge = !!ps.completesItemMerge?.(slot.id);
        const tier = rec.tier || 1;
        const scored = scoreCombatShopItem(m, ps, rec, { focus, seconds, completesMerge });
        if (scored) {
          if (completesMerge && ps.funds - price >= Math.max(bankReserve, 2)) {
            priority = Math.max(60 + tier, scored.priority);
          } else if (tier >= 5 && ps.funds - price >= Math.max(bankReserve, 8)) {
            priority = Math.max(57 + tier, scored.priority);
          } else if (hasDuckLordLobby(m, gd) && tier >= 3 && ps.funds - price >= Math.max(bankReserve, 5)) {
            priority = Math.max(55 + tier, scored.priority);
          } else if (allowLooseCombatGear && tier >= gearPol.minTier
            && ps.funds - price >= Math.max(bankReserve, gearPol.looseReserve)) {
            priority = scored.priority;
          }
        }
      }
    } else if (ps.completesItemMerge?.(slot.id) && ((rec.tier || 1) >= 4 || (m.round >= gd.bossRound && COMBAT_ITEM_CATEGORIES.includes(rec.category)))
      && ps.funds - price >= bankReserve
      && !(drainPerSecond(rec) > 0 && !drainStackCarrier(m, ps, rec))) {
      const isBossUnpairedEmblem = m.round >= gd.bossRound && !!rec.giveBondId && !rec.canGiveBond && !findBankedOrConvEmblemCarrier(m, ps, gd, rec);
      const blockEmblemSpam = isBossUnpairedEmblem && (hasPendingBankedBridge(m, ps, gd) || boardFreeEquipSlots(m, ps, gd) <= 2);
      const blockSpDup = m.round >= gd.bossRound && isTeamSpBuffItem(rec) && countOwnedItemCopies(gd, ps, rec.baseId) >= 2;
      if (!blockEmblemSpam && !blockSpDup) {
        const hasCarrier = [...ps.board.values()].some((p) => p?.kind === 'chess' && hasFreeEquipSlot(m, ps, p, rec));
        if (hasCarrier) priority = 58 + (rec.tier || 1);
      }
    }

    if (priority > bestPriority) {
      bestPriority = priority;
      bestSlot = idx;
    }
  });

  return bestSlot >= 0 ? { slotIdx: bestSlot, priority: bestPriority } : null;
}

export function buyBestPrtsShopItem(m, ps, { takeOffers = null, allowLooseCombatGear = false, hold = null } = {}) {
  const best = findBestPrtsShopItem(m, ps, { allowLooseCombatGear, hold });
  if (!best) return false;
  if (!tryAction(() => ps.buy(best.slotIdx))) return false;
  useImmediateConsumables(m, ps, { takeOffers });
  return true;
}

/**
 * Targeted shop pre-buy for Stage 3C: purchases Damazti Isomorph or T5+ Doctor's Projection
 * above the seat's bank reserve without diverting funds from shop refreshes or item plans.
 */
/**
 * Priority item pre-buy:
 * - Before the main pass's buy loop (`spareOnly: false`): Damazti Isomorph, Doctor's Projection, and
 *   active-morph/Damazti/Yan emblems only.
 * - After it (`spareOnly: true`): also allows speculative Focus emblems, Golden merges, and T3+ combat gear
 *   using leftover funds so stack-cycle rolling and L6 timing never get starved.
 * `hold(idx)`, when given: the funds that must stay after buying slot `idx` (row 6o, botPrtsEconomy.js prtsPlanHold).
 */
export function buyPriorityMorphOrProjection(m, ps, { takeOffers = null, spareOnly = false, hold = null } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return false;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);
  const reserve = fundsReserveOf(m, ps);
  const freeHandCount = countFree(ps.hand);

  const isOffFactionT6Diy = (p) => {
    if (p?.kind !== 'chess') return false;
    const r = gd.chess(p.id);
    if (!r?.diyFor || (gd.tierOf(p.id) || 1) < 6) return false;
    const pb = pieceBonds(gd, p, m.rules);
    return !focus || !pb.includes(focus);
  };
  const hasOffFactionT6Diy = ps.allChess().some(isOffFactionT6Diy);

  const morphCount = countOwnedMorphs(gd, ps);
  const hasMorph = morphCount > 0;
  const hasHighThreshold = !!focus && topBondThreshold(gd, focus) > (ps.deployCap || gd.deployCap || 8);

  const needsAnotherEmblem = (bondId) => {
    const ownedEmblems = countOwnedEmblemsFor(gd, ps, bondId);
    return ownedEmblems === 0 || morphCount > ownedEmblems;
  };

  const hasEquippedBondItemFor = (bondId) => ps.allChess().some(
    (c) => (c.items || []).some((it) => {
      const r = gd.item(it.id);
      return r && !r.canGiveBond && r.giveBondId === bondId;
    })
  );

  const equippedCount = [...ps.board.values()].reduce(
    (n, p) => n + (p?.kind === 'chess' ? (p.items || []).length : 0),
    0
  );
  const equipCap = Math.max(6, Math.round(ps.board.size * 1.5));

  const hasValidCombatCarrier = (rec) => [...ps.board.values()].some((p) => {
    if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, rec)) return false;
    const c = gd.chess(p.id);
    if (!c || isHealerRec(c) || c.attackKind === 'none') return false;
    if (itemForbidsDiy(rec) && chessIsDiy(c)) return false;
    return !(p.items || []).some((it) => gd.item(it.id)?.baseId === rec.baseId);
  });

  let bestSlot = -1;
  let bestPriority = 0;

  ps.shop.slots.forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'item') return;
    if (!canUseItemPiece(m, ps, slot.id)) return;
    const rec = gd.item(slot.id);
    if (!rec) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds || ps.funds - price < reserve || (hold && ps.funds - price < hold(idx))) return;

    const effKey = itemEffectKey(rec);
    const tier = rec.tier || 1;
    let priority = 0;

    if (rec.canGiveBond && m.round >= 4 && (m.round < gd.bossRound || (m.round === gd.bossRound && hasOffFactionT6Diy))) {
      priority = 100;
    } else if ((effKey === 'equip_round_start_upgrade_char' && !noLaterRound(m, gd)) || effKey === 'use_equip_upgrade_char') {
      const minTier = m.round >= 11 ? 4 : 5;
      const hasCarrier = hasProjectionCarrier(m, ps, gd, rec, minTier);
      if (hasCarrier) priority = 88;
    } else if (rec.giveBondId && !rec.canGiveBond && m.round >= 5 && m.round <= (gd.hiddenRound ?? gd.bossRound)) {
      const hasBridgeReady = hasMorph || hasOffFactionT6Diy || hasFreeBondItem(gd, ps) || bandGrantsMorph(gd, ps.bandId) || hasHighThreshold;
      const matchesBridge = rec.giveBondId === focus
        || (hasMorph && (seconds.includes(rec.giveBondId)
          || (!!gd.bond(rec.giveBondId)?.isCore && !!ps.bonds?.[rec.giveBondId]?.active)));
      const matchesSpeculative = spareOnly && m.round < gd.bossRound && rec.giveBondId === focus && !hasEquippedBondItemFor(rec.giveBondId);
      const matchesBankedBoss = m.round >= gd.bossRound && !!findBankedOrConvEmblemCarrier(m, ps, gd, rec);
      const pairsWithLooseMorph = hasMorph && [...ps.board.values()].some((p) => (
        p?.kind === 'chess'
        && hasFreeEquipSlot(m, ps, p, rec)
        && ((gd.equipPerChess || 2) - (p.items?.length || 0)) >= 2
      ));
      const minHandFree = matchesBankedBoss || pairsWithLooseMorph || (m.round === gd.bossRound && hasOffFactionT6Diy) ? 1 : 2;
      if (freeHandCount >= minHandFree && (matchesBankedBoss || needsAnotherEmblem(rec.giveBondId)) && ps.funds - price >= reserve + 4
        && (matchesBankedBoss || (hasBridgeReady && matchesBridge) || matchesSpeculative)) {
        priority = 84;
      }
    } else if (spareOnly && m.round >= 8 && ps.completesItemMerge?.(slot.id) && faItemMods(rec)
      && !(drainPerSecond(rec) > 0 && !drainStackCarrier(m, ps, rec))
      && ps.funds - price >= reserve + 2) {
      const hasCarrier = [...ps.board.values()].some((p) => p?.kind === 'chess'
        && hasFreeEquipSlot(m, ps, p, rec)
        && !(itemForbidsDiy(rec) && chessIsDiy(gd.chess(p.id))));
      if (hasCarrier) priority = 82;
    } else if (spareOnly && m.round >= 9 && m.round < gd.bossRound && tier >= 3 && !rec.canGiveBond && !rec.giveBondId
      && freeHandCount >= 2 && ps.funds - price >= reserve + 4
      && !(drainPerSecond(rec) > 0 && !drainStackCarrier(m, ps, rec))) {
      const mods = faItemMods(rec);
      if (mods && (mods.atk > 0 || mods.aspd > 0 || mods.resPen > 0 || mods.weak)
        && equippedCount < equipCap && hasValidCombatCarrier(rec)) {
        priority = 72 + tier;
      }
    }

    if (priority > bestPriority) {
      bestPriority = priority;
      bestSlot = idx;
    }
  });

  if (bestSlot < 0 || !tryAction(() => ps.buy(bestSlot))) return false;
  useImmediateConsumables(m, ps, { takeOffers });
  return true;
}

function scoreMorphBridgeTarget(m, ps, piece, targetBond, focus, model) {
  const gd = gdOf(m, ps);
  const rec = gd.chess(piece.id);
  if (!rec) return -Infinity;
  const tier = gd.tierOf(piece.id) || 1;
  const pb = pieceBonds(gd, piece, m.rules);
  let score = tier * 5 + (gd.isGolden(piece.id) ? 18 : 0);
  if (rec.diyFor) {
    const coreTarget = !!targetBond && !!gd.bond(targetBond)?.isCore
      && (targetBond === focus || !!ps.bonds?.[targetBond]?.active);
    if (tier >= 6 && coreTarget && !pb.includes(targetBond)) {
      score += gd.isGolden(piece.id) ? 95 : 70;
    } else {
      score += 28;
    }
  }
  if (m.round < gd.bossRound && focus && engineFor(m, rec, focus)) score += 15;
  score += Math.min(20, effDps(model, rangeRec(ps, rec)) / 80);

  const currentBonds = computeBonds(gd, {
    board: ps.board,
    hand: ps.hand,
    layers: ps.layers,
    bondCountBonus: ps.bondCountBonus,
  });
  const count = currentBonds[targetBond]?.count || 0;
  const th = gd.bond(targetBond)?.thresholds || [];
  const maniBondId = pb.find((b) => gd.bond(b)?.activeType === 'MANI' && !isBondBlocked(m, gd, b));
  const maniWasActive = maniBondId ? !!currentBonds[maniBondId]?.active : false;
  const addsHarmony = !!maniBondId && !maniWasActive;
  const bump = addsHarmony && !!gd.bond(targetBond)?.isCore ? 2 : 1;
  if (th.some((t) => t > count && t <= count + bump)) score += 30;
  const harmonyHitsCore = addsHarmony && (
    !!gd.bond(targetBond)?.isCore
    || Object.entries(currentBonds).some(([b, st]) => gd.bond(b)?.isCore && (st?.count || 0) >= 1)
  );
  if (harmonyHitsCore) score += 15;
  return score;
}

function equipNineYanMuelsyse(m, ps, focus) {
  const gd = gdOf(m, ps);
  if (!focus || m.round >= gd.bossRound) return;
  const top = topBondThreshold(gd, focus);
  if (!(top > ps.deployCap)) return;

  const mani = ps.allChess().find((p) => (gd.chess(p.id)?.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI')
    && !(p.items || []).some((it) => gd.item(it.id)?.canGiveBond));
  if (!mani) return;

  const heldMorph = [...ps.hand, ...(ps.temp || [])].find((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);
  const heldBondItem = [...ps.hand, ...(ps.temp || [])].find(
    (p) => p?.kind === 'item' && !gd.item(p.id)?.canGiveBond && gd.item(p.id)?.giveBondId === focus
  );
  if (heldMorph && heldBondItem && hasFreeEquipSlot(m, ps, mani, gd.item(heldBondItem.id))) {
    if (tryAction(() => ps.equip(heldBondItem.uid, mani.uid))) {
      prtsEquip(m, ps, heldMorph, mani);
    }
  }
}

function weakNonBondItem(gd, piece) {
  return (piece?.items || []).find((it) => {
    const r = gd.item(it.id);
    return r && !r.canGiveBond && !r.giveBondId;
  }) || null;
}

function bestOffFactionDiyCarry(m, ps, gd, focus) {
  if (!focus || !gd.bond(focus)?.isCore) return null;
  const cands = ps.allChess()
    .filter((p) => {
      if (p?.kind !== 'chess') return false;
      const r = gd.chess(p.id);
      if (!r?.diyFor || (gd.tierOf(p.id) || 1) < 6) return false;
      return !pieceBonds(gd, p, m.rules).includes(focus);
    })
    .sort((a, b) => {
      const ag = gd.isGolden(a.id) ? 1 : 0;
      const bg = gd.isGolden(b.id) ? 1 : 0;
      const ab = ps.find(a.uid)?.area === 'board' ? 1 : 0;
      const bb = ps.find(b.uid)?.area === 'board' ? 1 : 0;
      return bg - ag || bb - ab || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0) || a.uid - b.uid;
    });
  return cands[0] || null;
}

export function equipDamaztiBridges(m, ps) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  equipNineYanMuelsyse(m, ps, focus);

  const model = fieldModel(m, ps);
  const looseMorphs = [...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);
  const looseBondItems = [...ps.hand, ...(ps.temp || [])].filter(
    (p) => p?.kind === 'item' && gd.item(p.id)?.giveBondId && !gd.item(p.id)?.canGiveBond
  );

  // First pair loose banked/active/focus emblems directly onto board carriers already wearing an unpaired Damazti Isomorph.
  for (const bondItem of looseBondItems) {
    if (!ps.find(bondItem.uid)) continue;
    const bRec = gd.item(bondItem.id);
    const targetBond = bRec?.giveBondId;
    if (!targetBond || !isBondActivatable(m, gd, ps, targetBond)) continue;
    const targetLayers = ps.layers?.[targetBond] || 0;
    const targetActive = !!ps.bonds?.[targetBond]?.active;
    if (targetBond !== focus && !targetActive && targetLayers < 100) continue;
    let bestMorphCarrier = null;
    let bestMorphScore = -Infinity;
    for (const p of ps.board.values()) {
      if (!p || p.kind !== 'chess') continue;
      const cRec = gd.chess(p.id);
      if (!cRec || (itemForbidsDiy(bRec) && chessIsDiy(cRec))) continue;
      const items = p.items || [];
      const hasMorph = items.some((it) => gd.item(it.id)?.canGiveBond);
      const hasEmblem = items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
      if (!hasMorph || hasEmblem) continue;
      if (pieceBonds(gd, p, m.rules).includes(targetBond)) continue;
      if (items.some((it) => gd.item(it.id)?.baseId === bRec.baseId)) continue;
      if (!hasFreeEquipSlot(m, ps, p, bRec)) continue;
      const sc = (gd.isGolden(p.id) ? 20 : 0) + (gd.tierOf(p.id) || 1) * 4
        + (targetBond === focus ? 100 : 0)
        + (!targetActive ? 50 : 0)
        + Math.min(200, Math.round(targetLayers * 0.25));
      if (sc > bestMorphScore) {
        bestMorphScore = sc;
        bestMorphCarrier = p;
      }
    }
    if (bestMorphCarrier) {
      prtsEquip(m, ps, bondItem, bestMorphCarrier);
    }
  }

  for (const morph of looseMorphs) {
    if (!ps.find(morph.uid)) continue;
    const morphRec = gd.item(morph.id);
    if (focus && topBondThreshold(gd, focus) > ps.deployCap) {
      const her = ps.allChess().find((p) => {
        if (!p || p.kind !== 'chess') return false;
        const r = gd.chess(p.id);
        return (r?.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI')
          && !(p.items || []).some((it) => gd.item(it.id)?.canGiveBond)
          && !(itemForbidsDiy(morphRec) && chessIsDiy(r));
      });
      const focusBondItem = her ? looseBondItems.find((it) => {
        if (!ps.find(it.uid)) return false;
        const r = gd.item(it.id);
        return !!r && !r.canGiveBond && r.giveBondId === focus && !(itemForbidsDiy(r) && chessIsDiy(gd.chess(her.id)));
      }) : null;
      if (her && focusBondItem
        && hasFreeEquipSlot(m, ps, her, gd.item(focusBondItem.id))
        && tryAction(() => ps.equip(focusBondItem.uid, her.uid))) {
        prtsEquip(m, ps, morph, her);
        continue;
      }
    }
    const allOwned = ps.allChess();

    let bestExisting = null;
    let bestExistingReplace = null;
    let bestExistingScore = -Infinity;
    for (const p of allOwned) {
      const items = p.items || [];
      const nativeBonds = gd.chess(p.id)?.bonds || [];
      const existingBondItem = items
        .map((it) => gd.item(it.id))
        .find((r) => r?.giveBondId && !r?.canGiveBond && !nativeBonds.includes(r.giveBondId));
      if (!existingBondItem) continue;
      if (pieceBonds(gd, p, m.rules).includes(existingBondItem.giveBondId)) continue;
      if (items.some((it) => gd.item(it.id)?.canGiveBond)) continue;
      if (itemForbidsDiy(morphRec) && chessIsDiy(gd.chess(p.id))) continue;
      const isT6Diy = !!gd.chess(p.id)?.diyFor && (gd.tierOf(p.id) || 1) >= 6;
      const ebId = existingBondItem.giveBondId;
      const isBossBankedSwap = m.round >= gd.bossRound
        && ps.find(p.uid)?.area === 'board'
        && isBondActivatable(m, gd, ps, ebId)
        && !ps.bonds?.[ebId]?.active
        && (ps.layers?.[ebId] || 0) >= 100;
      let replaceItem = null;
      if (!hasFreeEquipSlot(m, ps, p, morphRec)) {
        if (!isT6Diy && !isBossBankedSwap) continue;
        replaceItem = weakNonBondItem(gd, p);
        if (!replaceItem) continue;
      }
      if (existingBondItem.giveBondId !== focus && m.round >= gd.bossRound) {
        const ebId = existingBondItem.giveBondId;
        const ebLayers = ps.layers?.[ebId] || 0;
        const ebActive = !!ps.bonds?.[ebId]?.active;
        const ebTh0 = gd.bond(ebId)?.thresholds?.[0] ?? 99;
        const ebCur = ps.bonds?.[ebId]?.count ?? 0;
        if (!ebActive && ebLayers < 100 && ebCur + 1 < ebTh0) continue;
      }
      let sc = scoreMorphBridgeTarget(m, ps, p, existingBondItem.giveBondId, focus, model);
      if (existingBondItem.giveBondId === focus) sc += 25;
      if (ps.find(p.uid)?.area !== 'board' && !isT6Diy) sc -= 8;
      if (sc > bestExistingScore) {
        bestExistingScore = sc;
        bestExisting = p;
        bestExistingReplace = replaceItem;
      }
    }

    let bestPair = null;
    let bestPairScore = -Infinity;
    for (const bondItem of looseBondItems) {
      if (!ps.find(bondItem.uid)) continue;
      const bRec = gd.item(bondItem.id);
      const targetBond = bRec?.giveBondId;
      if (!targetBond) continue;

      for (const p of allOwned) {
        const rec = gd.chess(p.id);
        if (!rec) continue;
        if (itemForbidsDiy(bRec) && chessIsDiy(rec)) continue;
        if (itemForbidsDiy(morphRec) && chessIsDiy(rec)) continue;
        if (pieceBonds(gd, p, m.rules).includes(targetBond)) continue;
        if ((p.items || []).some((it) => gd.item(it.id)?.canGiveBond)) continue;
        const policy = morphSlotPolicy(ruleOption(m?.rules, 'morphPairing'), (it) => !!gd.item(it?.id)?.canGiveBond);
        const used = policy.slotsUsed(p.items || []) + (policy.occupies(bRec) ? 1 : 0) + (policy.occupies(morphRec) ? 1 : 0);
        if (used > policy.slotCap(gd.equipPerChess)) continue;
        const isT6Diy = !!rec.diyFor && (gd.tierOf(p.id) || 1) >= 6;
        let sc = scoreMorphBridgeTarget(m, ps, p, targetBond, focus, model);
        if (targetBond === focus) sc += 25;
        if (ps.find(p.uid)?.area !== 'board' && !isT6Diy) sc -= 20;
        if (sc > bestPairScore) {
          bestPairScore = sc;
          bestPair = { p, bondItem };
        }
      }
    }

    if (bestExisting && (!bestPair || bestExistingScore >= bestPairScore)) {
      const ok = bestExistingReplace
        ? prtsEquip(m, ps, morph, bestExisting, bestExistingReplace.uid)
        : prtsEquip(m, ps, morph, bestExisting);
      if (ok) continue;
    }
    if (bestPair && tryAction(() => ps.equip(bestPair.bondItem.uid, bestPair.p.uid))) {
      tryAction(() => ps.equip(morph.uid, bestPair.p.uid));
      continue;
    }
    // Pre-stage loose Damazti Isomorph onto an owned off-faction T6 DIY carry before legacy assigns it elsewhere.
    const diyStage = bestOffFactionDiyCarry(m, ps, gd, focus);
    if (diyStage && m.round >= 8 && !(diyStage.items || []).some((it) => gd.item(it.id)?.canGiveBond)
      && !(itemForbidsDiy(morphRec) && chessIsDiy(gd.chess(diyStage.id)))
      && hasFreeEquipSlot(m, ps, diyStage, morphRec)) {
      tryAction(() => ps.equip(morph.uid, diyStage.uid));
    }
  }

  // Pre-stage a loose Focus Bond Emblem directly onto an owned off-faction T6 DIY carry (replacing a weak non-bond
  // item on R9+ if Damazti already sits in the first slot) so legacy cannot steal it onto a random unit.
  const diyCarry = bestOffFactionDiyCarry(m, ps, gd, focus);
  if (diyCarry) {
    const focusEmblem = [...ps.hand, ...(ps.temp || [])].find((it) => {
      if (!it || it.kind !== 'item') return false;
      const r = gd.item(it.id);
      return !!r && !r.canGiveBond && r.giveBondId === focus && !(itemForbidsDiy(r) && chessIsDiy(gd.chess(diyCarry.id)));
    });
    const alreadyHasFocusEmblem = (diyCarry.items || []).some((it) => gd.item(it.id)?.giveBondId === focus);
    if (focusEmblem && !alreadyHasFocusEmblem) {
      const embRec = gd.item(focusEmblem.id);
      if (hasFreeEquipSlot(m, ps, diyCarry, embRec)) {
        tryAction(() => ps.equip(focusEmblem.uid, diyCarry.uid));
      } else if (m.round >= 9 && (diyCarry.items || []).some((it) => gd.item(it.id)?.canGiveBond)) {
        const weak = weakNonBondItem(gd, diyCarry);
        if (weak) prtsEquip(m, ps, focusEmblem, diyCarry, weak.uid);
      }
    }
  }
}

function equipDoctorsProjection(m, ps) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const keepConvBonus = !noLaterRound(m, gd);
  const engineBonus = (baseId, rec) => {
    if (!keepConvBonus) return 0;
    if (hasUncappedConverter(m, ps, gd, rec)) return 65;
    if (PROJECTION_ENGINE_BASES.has(baseId)) return 20;
    return 0;
  };
  for (const item of [...ps.hand, ...(ps.temp || [])]) {
    if (!item || item.kind !== 'item') continue;
    const rec = gd.item(item.id);
    const key = itemEffectKey(rec);
    if (key !== 'use_equip_upgrade_char' && key !== 'equip_round_start_upgrade_char') continue;
    const immediate = key === 'use_equip_upgrade_char';
    const minTier = m.round >= gd.bossRound ? 1 : (m.round >= 11 ? 4 : 5);
    const forbidsDiy = itemForbidsDiy(rec);
    const candidates = [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]
      .filter((p) => {
        if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) return false;
        const r = gd.chess(p.id);
        if (!r || (forbidsDiy && chessIsDiy(r))) return false;
        return (gd.tierOf(p.id) || 1) >= minTier || (immediate && m.round >= gd.bossRound - 1);
      })
      .sort((a, b) => {
        const aDiy = gd.chess(a.id)?.diyFor ? 1 : 0;
        const bDiy = gd.chess(b.id)?.diyFor ? 1 : 0;
        const aFocus = focus && (gd.chess(a.id)?.bonds || []).includes(focus) ? 1 : 0;
        const bFocus = focus && (gd.chess(b.id)?.bonds || []).includes(focus) ? 1 : 0;
        const aBoard = ps.find(a.uid)?.area === 'board' ? 1 : 0;
        const bBoard = ps.find(b.uid)?.area === 'board' ? 1 : 0;
        const aBase = gd.baseIdOf(a.id);
        const bBase = gd.baseIdOf(b.id);
        const aPrior = nnueUnitPrior(aBase);
        const bPrior = nnueUnitPrior(bBase);
        const aFree = (a.items || []).length < gd.equipPerChess ? 1 : 0;
        const bFree = (b.items || []).length < gd.equipPerChess ? 1 : 0;
        const aBridge = (a.items || []).some((it) => gd.item(it.id)?.canGiveBond || gd.item(it.id)?.giveBondId) ? 1 : 0;
        const bBridge = (b.items || []).some((it) => gd.item(it.id)?.canGiveBond || gd.item(it.id)?.giveBondId) ? 1 : 0;
        const aScore = (gd.tierOf(a.id) || 0) * 10 + aDiy * 20 + aFocus * 6 + aBoard * 4
          + aFree * 40 - (!aFree && aBridge ? 80 : 0)
          + engineBonus(aBase, gd.chess(a.id)) + aPrior.dpsShare * 25 + aPrior.hcLift * 20;
        const bScore = (gd.tierOf(b.id) || 0) * 10 + bDiy * 20 + bFocus * 6 + bBoard * 4
          + bFree * 40 - (!bFree && bBridge ? 80 : 0)
          + engineBonus(bBase, gd.chess(b.id)) + bPrior.dpsShare * 25 + bPrior.hcLift * 20;
        return bScore - aScore || a.uid - b.uid;
      });
    if (candidates[0]) {
      prtsEquip(m, ps, item, candidates[0]);
    }
  }
}

function usePrtsArt(m, ps, item) {
  const gd = gdOf(m, ps);
  const rec = gd.item(item.id);
  const keys = (Array.isArray(rec?.buffs) ? rec.buffs : []).map((b) => b?.key);
  if (keys.includes('trap_copy_front_char')) {
    if (freeSlot(ps.hand) < 0) return false;
    const best = [...ps.board.entries()]
      .filter(([, p]) => p?.kind === 'chess')
      .sort((a, b) => {
        const ra = gd.chess(a[1].id);
        const rb = gd.chess(b[1].id);
        const sa = (gd.isGolden(a[1].id) ? 100 : 0) + (gd.tierOf(a[1].id) || 1) * 15
          + (a[1].items?.length || 0) * 10 + (ra?.diyFor ? 20 : 0);
        const sb = (gd.isGolden(b[1].id) ? 100 : 0) + (gd.tierOf(b[1].id) || 1) * 15
          + (b[1].items?.length || 0) * 10 + (rb?.diyFor ? 20 : 0);
        return sb - sa || a[1].uid - b[1].uid;
      })[0];
    if (!best) return false;
    const [r, c] = parseKey(best[0]);
    return tryAction(() => ps.useArt(item.uid, r, c));
  }
  if (keys.includes('trap_create_self_choice')) {
    if ((ps.lp ?? 0) < 10) return false;
    const lastRes = m.lastResults?.get?.(ps.playerId);
    const perfect = !!lastRes && lastRes.perfect !== false && !(lastRes.leaked || []).some((l) => l && l.counted !== false);
    if (!perfect) return false;
    const [key] = [...ps.board.keys()];
    if (!key) return false;
    const [r, c] = parseKey(key);
    if (!tryAction(() => ps.useArt(item.uid, r, c))) return false;
    m.autoPickPersonalChoice?.(ps, 'bot');
    return true;
  }
  const [key] = [...ps.board.keys()];
  if (!key) return false;
  const [r, c] = parseKey(key);
  return tryAction(() => ps.useArt(item.uid, r, c));
}

function isDamaztiStagedOffFactionDiy(m, gd, piece, focus) {
  if (!piece || piece.kind !== 'chess' || !focus) return false;
  const c = gd.chess(piece.id);
  if (!c?.diyFor || (gd.tierOf(piece.id) || 1) < 6) return false;
  if (!(piece.items || []).some((it) => gd.item(it.id)?.canGiveBond)) return false;
  return !pieceBonds(gd, piece, m.rules).includes(focus);
}

function pickBondEmblemCarrier(m, ps, itemRec, focus, seconds) {
  const gd = gdOf(m, ps);
  if (!itemRec?.giveBondId || itemRec.canGiveBond) return null;
  const targetBond = itemRec.giveBondId;
  const before = computeBonds(gd, ps);
  let best = null;
  let bestScore = -Infinity;

  for (const p of ps.board.values()) {
    if (!p || p.kind !== 'chess') continue;
    const c = gd.chess(p.id);
    if (!c || (itemForbidsDiy(itemRec) && chessIsDiy(c))) continue;
    if (!hasFreeEquipSlot(m, ps, p, itemRec)) continue;
    if (targetBond !== focus && isDamaztiStagedOffFactionDiy(m, gd, p, focus)) continue;
    const pb = pieceBonds(gd, p, m.rules);
    if (itemRec.requiresBondId && !pb.includes(itemRec.requiresBondId)) continue;
    if (pb.includes(targetBond)) continue;
    const pItems = p.items || [];
    if (pItems.some((it) => gd.item(it.id)?.baseId === itemRec.baseId)) continue;

    const saved = p.items;
    p.items = [...(saved || []), { id: itemRec.id, uid: -1 }];
    let after;
    try {
      after = computeBonds(gd, ps);
    } finally {
      p.items = saved;
    }

    let s = (gd.isGolden(p.id) ? 20 : 0) + (gd.tierOf(p.id) || 1) * 4;
    const hasUnpairedMorph = pItems.some((it) => gd.item(it.id)?.canGiveBond)
      && !pItems.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond);
    const targetLayers = ps.layers?.[targetBond] || 0;
    if (hasUnpairedMorph && (targetLayers >= 100 || !!ps.bonds?.[targetBond]?.active)) {
      s += 160 + Math.min(200, Math.round(targetLayers * 0.25));
    }
    for (const [bId, nextState] of Object.entries(after)) {
      const prevState = before[bId] || { tier: 0, count: 0 };
      const dTier = (nextState.tier || 0) - (prevState.tier || 0);
      const dCount = (nextState.count || 0) - (prevState.count || 0);
      if (dTier > 0) {
        if (bId === targetBond && targetBond === focus) s += 200;
        else if (gd.bond(bId)?.isCore || seconds.includes(bId)) s += 120;
        else s += 60;
      }
      if (dCount > 0) {
        if (bId === targetBond && targetBond === focus) s += 35;
        else if (seconds.includes(bId) || nextState.active) s += 15;
      }
    }

    if (s > bestScore || (best && s === bestScore && p.uid < best.uid)) {
      bestScore = s;
      best = p;
    }
  }
  return best;
}

function scoreSupportCarrier(m, ps, piece, rec, focus, seconds) {
  const gd = gdOf(m, ps);
  if (!piece || piece.kind !== 'chess') return -Infinity;
  const c = gd.chess(piece.id);
  if (!c || (itemForbidsDiy(rec) && chessIsDiy(c))) return -Infinity;
  if (!hasFreeEquipSlot(m, ps, piece, rec)) return -Infinity;
  if (rec.canGiveBond && (piece.items || []).some((it) => gd.item(it.id)?.canGiveBond)) return -Infinity;
  if (rec.giveBondId && !rec.canGiveBond && rec.giveBondId !== focus && isDamaztiStagedOffFactionDiy(m, gd, piece, focus)) {
    return -Infinity;
  }

  const pb = pieceBonds(gd, piece, m.rules);
  if (rec.requiresBondId && !pb.includes(rec.requiresBondId)) return -Infinity;

  let s = (gd.isGolden(piece.id) ? 40 : 0) + (gd.tierOf(piece.id) || 1) * 8;
  const isBlocker = (c.position === 'MELEE' || c.position === 'ALL') && (c.stats?.blockCnt ?? 1) > 0 && c.attackKind !== 'none';
  const dealer = !isHealerRec(c) && c.attackKind !== 'none';
  if (rec.category === 'SURVIVAL') {
    s += isBlocker ? 45 : dealer ? 18 : 6;
  } else if (rec.category === 'SP') {
    const addsLayerOnCast = (c.garrisonIds || []).some((gid) => {
      const g = gd.garrison(gid);
      return g?.eventType === 'IN_BATTLE' && g.bbStr?.key === 'act1autochess_gar_event_useskill';
    });
    if (addsLayerOnCast) s += 55;
    s += isTeamSustainRec(c) ? 24 : dealer ? 20 : 8;
  } else {
    s += dealer ? 32 : 4;
  }
  if (focus && pb.includes(focus)) s += 16;
  else if (pb.some((b) => seconds.includes(b))) s += 8;
  if (focus === 'victoriaShip' && ps.bonds?.victoriaShip?.active && rec.category !== 'SURVIVAL' && pb.includes('victoriaShip')) {
    s += 28;
  }
  return s;
}

function sellOffYanMorphBringers(m, ps) {
  if (!ps) return;
  const gd = gdOf(m, ps);
  const focus = prtsState(ps).focus ?? null;
  const keepMorphBringer = (!!focus && topBondThreshold(gd, focus) > ps.deployCap)
    || !!ps.bonds?.yanShip?.active;
  if (keepMorphBringer) return;
  const investorKeep = prtsDesignatedPolicy(m, ps).assemblyKeepUids(m, ps);
  for (const p of ps.allChess()) {
    if (!p || p.kind !== 'chess' || gd.isGolden(p.id) || (p.items || []).length > 0) continue;
    if (planProtected(m, ps, p) || investorKeep.has(p.uid)) continue;
    const rec = gd.chess(p.id);
    if ((rec?.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI')) {
      tryAction(() => ps.sell(p.uid));
    }
  }
}

/**
 * UV31, step 5 (the owner's rule: on an operator that gains stacks when knocked out, an item that drains its wearer is a
 * benefit, not a cost): the deployed carrier a drain item (botPrtsKnockouts.js drainPerSecond) adds the most alliance
 * stacks a battle to (drainStackGain: the knock-outs the drain adds × the stacks each gives, no HP cost counted), among
 * those with a free slot it may take; ties by uid. { piece, stacks } or null when none gains (not a drain item, no exit
 * alliance active or planned, no knock-out stacker on the board).
 */
export function drainStackCarrier(m, ps, itemRec) {
  if (!(drainPerSecond(itemRec) > 0)) return null;
  const gd = gdOf(m, ps);
  let best = null;
  for (const p of ps.board.values()) {
    if (p?.kind !== 'chess' || !hasFreeEquipSlot(m, ps, p, itemRec)) continue;
    const c = gd.chess(p.id);
    if (!c || (itemForbidsDiy(itemRec) && chessIsDiy(c))) continue;
    if ((p.items || []).some((it) => gd.item(it.id)?.baseId === itemRec.baseId)) continue;
    const g = drainStackGain(m, ps, gd, p, itemRec);
    if (!(g.stacks > 0)) continue;
    if (!best || g.stacks > best.stacks + 1e-9 || (Math.abs(g.stacks - best.stacks) <= 1e-9 && p.uid < best.piece.uid)) {
      best = { piece: p, stacks: g.stacks };
    }
  }
  return best;
}

/**
 * The items left in the hand and temp row after the priority passes go on their carriers (PRTS's own carrier scores:
 * scoreBossItemOnCarrier for damage items, scoreSupportCarrier for the rest, bond emblems by pickBondEmblemCarrier,
 * the mutation cell by prtsCellTarget). An item no deployed carrier takes stays in the hand. At the Final Assault the
 * damage items wait for the prep-end hunt (botPrtsPrepEnd.js prtsFinalAssaultHunt, which places them by the rehearsed
 * leader damage) until it ran this prep (`prep.faHuntDone`).
 */
function emblemRaisesBondTier(gd, ps, carrier, itemRec) {
  if (!carrier || !itemRec) return false;
  const before = computeBonds(gd, ps);
  const saved = carrier.items;
  carrier.items = [...(saved || []), { id: itemRec.id, uid: -1 }];
  let after;
  try {
    after = computeBonds(gd, ps);
  } finally {
    carrier.items = saved;
  }
  return Object.entries(after).some(([bId, nextState]) => (nextState?.tier || 0) > (before[bId]?.tier || 0));
}

function equipRemainingPrtsItems(m, ps) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus ?? null;
  const seconds = prtsSecondList(st);
  const preBoss = m.round < gd.bossRound;
  const needTopCapHold = !!focus && topBondThreshold(gd, focus) > ps.deployCap;
  const hasStagedDiy = !!bestOffFactionDiyCarry(m, ps, gd, focus);
  const hasMorphOrShopMorph = countOwnedMorphs(gd, ps) > 0
    || (ps.shop?.slots || []).some((s) => s && !s.sold && s.kind === 'item' && gd.item(s.id)?.canGiveBond);
  const hasDeployedPromoteTarget = [...ps.board.values()].some(
    (p) => p?.kind === 'chess' && !gd.isGolden(p.id) && (gd.tierOf(p.id) || 1) >= 4,
  );
  const faHuntDone = st.prep?.round === m.round && !!st.prep.faHuntDone;
  const deferBossGear = !m.wave && m.round === gd.bossRound && m.round !== gd.hiddenRound && !faHuntDone;
  const model = fieldModel(m, ps, !m.wave);
  const T = faRehearsalTicks(m) * TICK;
  const tried = new Set();
  let heldFocusEmblem = false;

  for (let guard = 0; guard < 16; guard++) {
    const item = [...ps.hand, ...(ps.temp || [])].find(
      (p) => p && p.kind === 'item' && !tried.has(p.uid) && canUseItemPiece(m, ps, p.id),
    );
    if (!item) break;
    tried.add(item.uid);
    if ((planOf(m, ps)?.items?.keep || []).includes(item.id)) continue;
    // row 6f follow-up: pots and coins are useImmediateConsumables' alone (its holds and its timing); this pass runs
    // after the spend-down, where their funds would be lost (the round 1 pot used to be opened here)
    if (isImmediateFundsItem(gd, item.id)) continue;

    const rec = gd.item(item.id);
    if (!rec) continue;
    if (rec.itemType === 'MAGIC') {
      usePrtsArt(m, ps, item);
      continue;
    }

    const effKey = itemEffectKey(rec);
    // Hold Damazti / 1 Focus Bond Emblem pre-R14 only for high-threshold foci (>deployCap) or staged off-faction T6 DIY.
    if (rec.canGiveBond) {
      if (preBoss && (needTopCapHold || hasStagedDiy)) continue;
      let morphPartner = null;
      let morphPartnerScore = -Infinity;
      const forbidsDiy = itemForbidsDiy(rec);
      const inTemp = (ps.temp || []).some((t) => t?.uid === item.uid);
      const hasHighBankedBond = (gd.bondIds || []).some((bId) => {
        if (!isBondActivatable(m, gd, ps, bId)) return false;
        const bond = gd.bond(bId);
        if (!bond || bond.countMode === 'BOARD_AND_DECK') return false;
        return !ps.bonds?.[bId]?.active && (ps.layers?.[bId] || 0) >= 100;
      });
      for (const p of ps.board.values()) {
        if (!p || p.kind !== 'chess') continue;
        const cRec = gd.chess(p.id);
        if (!cRec || (forbidsDiy && chessIsDiy(cRec))) continue;
        if (!hasFreeEquipSlot(m, ps, p, rec)) continue;
        const items = p.items || [];
        if (items.some((it) => gd.item(it.id)?.canGiveBond)) continue;
        const nativeBonds = new Set(cRec.bonds || []);
        const unpairedEmblem = items.map((it) => gd.item(it.id)?.giveBondId)
          .find((b) => b && !nativeBonds.has(b) && isBondActivatable(m, gd, ps, b));
        if (!unpairedEmblem) continue;
        const layers = ps.layers?.[unpairedEmblem] || 0;
        const active = !!ps.bonds?.[unpairedEmblem]?.active;
        const th0 = gd.bond(unpairedEmblem)?.thresholds?.[0] ?? 99;
        const curCount = ps.bonds?.[unpairedEmblem]?.count ?? 0;
        if (!active && layers < 100 && curCount + 1 < th0) continue;
        if (!active && layers < 100 && hasHighBankedBond && !inTemp && countFree(ps.hand) >= 1) continue;
        const sc = (layers < BOND_LAYER_CAP ? 1000 : 0) + (active ? 0 : 500) + Math.min(499, layers);
        if (sc > morphPartnerScore) {
          morphPartnerScore = sc;
          morphPartner = p;
        }
      }
      if (morphPartner && prtsEquip(m, ps, item, morphPartner)) continue;
      if (!inTemp && countFree(ps.hand) >= 1) continue;
    }
    if (!heldFocusEmblem && rec.giveBondId && !rec.canGiveBond && rec.giveBondId === focus
      && preBoss && m.round <= 12 && needTopCapHold && (hasMorphOrShopMorph || hasStagedDiy)) {
      const emblemCarrier = pickBondEmblemCarrier(m, ps, rec, focus, seconds);
      if (!emblemRaisesBondTier(gd, ps, emblemCarrier, rec)) {
        heldFocusEmblem = true;
        continue;
      }
    }
    if (effKey === 'use_equip_upgrade_char' && preBoss && !hasDeployedPromoteTarget) continue;
    if (deferBossGear && faItemMods(rec)) continue;

    if (effKey === 'char_chess_transformation_equip') {
      const target = prtsCellTarget(m, ps, { isProtected: planProtected });
      if (target) prtsEquip(m, ps, item, target);
      continue;
    }

    const plannedEquip = (planOf(m, ps)?.items?.equip || []).find((e) => e?.id === item.id);
    if (plannedEquip) {
      const prefTarget = ps.allChess().find((p) => {
        if (!p || p.kind !== 'chess') return false;
        if (gd.baseIdOf(plannedEquip.target) !== gd.baseIdOf(p.id)) return false;
        const recC = gd.chess(p.id);
        if (!recC || (itemForbidsDiy(rec) && chessIsDiy(recC))) return false;
        return hasFreeEquipSlot(m, ps, p, rec);
      });
      if (prefTarget && tryAction(() => ps.equip(item.uid, prefTarget.uid))) continue;
    }

    if (itemBuff(rec, 'sell_char_count_gain_equip_owner_bond')) {
      const sellCarrier = pickSellRecruitCarrier(m, ps, rec);
      if (sellCarrier && prtsEquip(m, ps, item, sellCarrier)) continue;
    }
    const coinPairPartner = findPartnerForOwnedCoinOnGain(m, ps, gd, item.id);
    if (coinPairPartner && prtsEquip(m, ps, item, coinPairPartner)) continue;
    if (itemBuff(rec, 'equip_with_another_gain_coin_when_gain_char')) {
      const pairCarrier = findCoinOnGainPairCarrier(m, ps, gd, rec);
      if (pairCarrier && prtsEquip(m, ps, item, pairCarrier)) continue;
    }

    if (isTeamSpBuffItem(rec) && countEquippedItemCopies(gd, ps, rec.baseId) >= 2) {
      const ebId = rec.giveBondId;
      const ebNeeded = !!ebId
        && isBondActivatable(m, gd, ps, ebId)
        && !ps.bonds?.[ebId]?.active
        && (ps.layers?.[ebId] || 0) >= 100;
      const canPairWithMorph = ebNeeded && [...ps.board.values()].some((p) => {
        if (!p || p.kind !== 'chess') return false;
        const cRec = gd.chess(p.id);
        if (!cRec || (itemForbidsDiy(rec) && chessIsDiy(cRec))) return false;
        const items = p.items || [];
        return items.some((it) => gd.item(it.id)?.canGiveBond)
          && !items.some((it) => gd.item(it.id)?.giveBondId && !gd.item(it.id)?.canGiveBond)
          && hasFreeEquipSlot(m, ps, p, rec);
      });
      if (!canPairWithMorph) {
        const inTemp = (ps.temp || []).some((t) => t?.uid === item.uid);
        if (ps.isBot && (m.round >= gd.bossRound || countFree(ps.hand) <= 2 || inTemp)) {
          tryAction(() => ps.destroy(item.uid));
        }
        continue;
      }
    }

    if (rec.giveBondId && !rec.canGiveBond) {
      const bondCarrier = pickBondEmblemCarrier(m, ps, rec, focus, seconds);
      if (bondCarrier && prtsEquip(m, ps, item, bondCarrier)) continue;
    }

    // UV31: a drain item goes on the knock-out stacker it adds the most stacks a battle to (drainStackCarrier); with
    // none, require a deployed healer and restrict to non-healer combat carriers.
    const stacker = drainStackCarrier(m, ps, rec);
    if (stacker && prtsEquip(m, ps, item, stacker.piece)) continue;

    const isDrain = drainPerSecond(rec) > 0;
    if (isDrain && !hasDeployedHealerOnBoard(m, ps, gd)) continue;

    let best = null;
    let bestScore = -Infinity;
    const mod = faItemMods(rec);
    // a Doctor's Projection (both qualities) refuses an elite (builtinMeta.js: BAD_TARGET 'already elite'), and the
    // carrier scores favour elites: offered one, the equip fails and the item waits in the hand through the battle
    const promotes = effKey === 'use_equip_upgrade_char' || effKey === 'equip_round_start_upgrade_char';
    for (const p of ps.board.values()) {
      if (p?.kind !== 'chess') continue;
      if (promotes && gd.isGolden(p.id)) continue;
      if (isDrain) {
        const c = gd.chess(p.id);
        if (!c || isHealerRec(c) || c.attackKind === 'none') continue;
      }
      const sc = mod
        ? scoreBossItemOnCarrier(m, ps, p, rec, model, T)
        : scoreSupportCarrier(m, ps, p, rec, focus, seconds);
      if (sc > bestScore) {
        bestScore = sc;
        best = p;
      }
    }
    if (best && tryAction(() => ps.equip(item.uid, best.uid))) continue;
  }
}

/**
 * Routes ASPD, reload, Cold-stall, and sustain gear directly onto deployed Executor Alter copies
 * while a Hyper seat is actively farming visiShip < 150.
 */
export function equipHyperFarmingItems(m, ps) {
  if (!ps) return 0;
  const gd = gdOf(m, ps);
  if (!prtsEffectivePolicy(m, ps, { rawRole: prtsState(ps).role }).isHyperFarmingActive(m, ps)) return 0;
  if (isBondBlocked(m, gd, 'visiShip') || (ps.layers?.visiShip || 0) >= 150) return 0;

  const deployedEx = [...ps.board.values()]
    .filter((p) => p?.kind === 'chess' && gd.baseIdOf(p.id) === EXECUTOR_ALTER_BASE)
    .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
      || (a.items?.length || 0) - (b.items?.length || 0)
      || a.uid - b.uid);
  if (!deployedEx.length) return 0;

  const held = [...ps.hand, ...(ps.temp || [])]
    .filter((it) => it?.kind === 'item' && isHyperFarmItemId(it.id))
    .sort((a, b) => {
      const ia = HYPER_FARM_ITEM_PREFIXES.findIndex((p) => String(a.id).startsWith(p));
      const ib = HYPER_FARM_ITEM_PREFIXES.findIndex((p) => String(b.id).startsWith(p));
      return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99) || a.uid - b.uid;
    });

  let equipped = 0;
  for (const item of held) {
    if (!ps.find(item.uid)) continue;
    const itemRec = gd.item(item.id);
    if (!itemRec) continue;
    const carrier = deployedEx.find((p) => hasFreeEquipSlot(m, ps, p, itemRec)
      && !(p.items || []).some((it) => gd.item(it.id)?.baseId === itemRec.baseId))
      || deployedEx.find((p) => hasFreeEquipSlot(m, ps, p, itemRec));
    if (!carrier) continue;
    if (tryAction(() => ps.equip(item.uid, carrier.uid))) equipped++;
  }
  return equipped;
}

/**
 * The priority item passes: cracks consumables, equips Doctor's Projection, routes Hyper farming gear onto Executor
 * Alter, and handles Damazti bridges. equipPrtsItemsFull runs them and then places every remaining item.
 */
export function equipPrtsItems(m, ps) {
  useImmediateConsumables(m, ps);
  equipDoctorsProjection(m, ps);
  equipHyperFarmingItems(m, ps);
  equipDamaztiBridges(m, ps);
}

/**
 * PRTS's item assignment, the owner of the equipItems decision point and of the planner's leaf evaluation: sells the
 * Yan morph bringers the seat no longer needs, then consumes, Doctor's Projection, Hyper farming gear, Damazti bridges,
 * Arts, and combat/support gear (equipRemainingPrtsItems).
 */
export function equipPrtsItemsFull(m, ps) {
  sellOffYanMorphBringers(m, ps);
  useImmediateConsumables(m, ps);
  equipDoctorsProjection(m, ps);
  equipHyperFarmingItems(m, ps);
  equipDamaztiBridges(m, ps);
  equipRemainingPrtsItems(m, ps);
}

/**
 * Equip one loose `canGiveBond` morph item (e.g. Damazti Isomorph) onto a deployed board carry
 * to relieve a full 10/10 hand without selling any operator (breaks 85cc8284 R12 hand deadlocks).
 */
export function equipLooseMorphForHandRoom(m, ps) {
  const gd = gdOf(m, ps);
  if (!ps || freeSlot(ps.hand) >= 0) return false;
  const looseMorph = (ps.hand || []).find((it) => it?.kind === 'item' && gd.item(it.id)?.canGiveBond);
  if (!looseMorph) return false;
  const rec = gd.item(looseMorph.id);
  const forbidsDiy = itemForbidsDiy(rec);

  const cands = [...ps.board.values()]
    .filter((p) => (
      p?.kind === 'chess'
      && !(forbidsDiy && chessIsDiy(gd.chess(p.id)))
      && !(p.items || []).some((it) => gd.item(it.id)?.canGiveBond)
      && hasFreeEquipSlot(m, ps, p, rec)
    ))
    .sort((a, b) => {
      const embRank = (p) => {
        const native = new Set(gd.chess(p.id)?.bonds || []);
        const emb = (p.items || []).map((it) => gd.item(it.id)?.giveBondId)
          .find((bId) => bId && !native.has(bId) && isBondActivatable(m, gd, ps, bId));
        if (!emb) return 0;
        const l = ps.layers?.[emb] || 0;
        if (ps.bonds?.[emb]?.active) return 1000 + l;
        return l >= 60 ? 500 + l : 100 + l;
      };
      const ea = embRank(a);
      const eb = embRank(b);
      if (eb !== ea) return eb - ea;
      const ga = gd.isGolden(a.id) ? 1 : 0;
      const gb = gd.isGolden(b.id) ? 1 : 0;
      return gb - ga || (gd.tierOf(b.id) || 1) - (gd.tierOf(a.id) || 1) || a.uid - b.uid;
    });
  if (!cands[0]) return false;
  return tryAction(() => ps.equip(looseMorph.uid, cands[0].uid)) && freeSlot(ps.hand) >= 0;
}

export function equipHeldBossItems(m, ps, model = fieldModel(m, ps, true), T = faRehearsalTicks(m) * TICK) {
  const gd = gdOf(m, ps);
  equipDoctorsProjection(m, ps);
  for (const item of [...ps.hand, ...(ps.temp || [])]) {
    if (!item || item.kind !== 'item') continue;
    const rec = gd.item(item.id);
    if (!rec) continue;
    const stacker = drainStackCarrier(m, ps, rec);
    if (stacker) {
      tryAction(() => ps.equip(item.uid, stacker.piece.uid));
      continue;
    }
    if (!faItemMods(rec)) continue;
    const isDrain = drainPerSecond(rec) > 0;
    if (isDrain && !hasDeployedHealerOnBoard(m, ps, gd)) continue;
    let best = null;
    let bestVal = -Infinity;
    for (const p of ps.board.values()) {
      if (isDrain) {
        const c = gd.chess(p.id);
        if (!c || isHealerRec(c) || c.attackKind === 'none') continue;
      }
      const v = scoreBossItemOnCarrier(m, ps, p, rec, model, T);
      if (v > bestVal) {
        bestVal = v;
        best = p;
      }
    }
    if (best) tryAction(() => ps.equip(item.uid, best.uid));
  }
}

/**
 * Buy the single best affordable Doctor's Projection or faItemMods combat item from the shop
 * for deployed boss carries, equipping it immediately. Returns true if a purchase succeeded.
 */
export function buyOneBossGearOrProjection(m, ps, model = fieldModel(m, ps, true), { takeOffers = null, allowPartialBanked = true } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return false;
  const gd = gdOf(m, ps);
  const isHidden = m.round === gd.hiddenRound && m.round !== gd.bossRound;
  const reserve = isHidden ? 0 : fundsReserveOf(m, ps);
  const T = faRehearsalTicks(m) * TICK;
  const counts = copyCountsMap(gd, ps);
  let bestSlot = -1;
  let bestPrio = 0;
  let bestEmblemCarrier = null;
  let bestMorphCarrier = null;
  let bestSellRecruitCarrier = null;

  ps.shop.slots.forEach((slot, idx) => {
    if (!slot || slot.sold || slot.kind !== 'item') return;
    if (!canUseItemPiece(m, ps, slot.id)) return;
    const price = ps.priceOf(slot);
    if (price > ps.funds - reserve) return;
    const rec = gd.item(slot.id);
    if (!rec) return;
    const effKey = itemEffectKey(rec);
    const forbidsDiy = itemForbidsDiy(rec);
    const minPromoTier = isHidden ? 3 : 4;

    let prio = 0;
    let emblemCarrier = null;
    let morphCarrier = null;
    let sellRecruitCarrier = null;
    if (effKey === 'use_equip_upgrade_char') {
      const hasPromoTarget = [...ps.board.values()].some((p) => p?.kind === 'chess' && !gd.isGolden(p.id)
        && (gd.tierOf(p.id) || 1) >= minPromoTier
        && !(forbidsDiy && chessIsDiy(gd.chess(p.id))));
      if (hasPromoTarget) prio = 120 + (rec.tier || 1);
    } else if (effKey === 'equip_round_start_upgrade_char' && !noLaterRound(m, gd)) {
      if (hasProjectionCarrier(m, ps, gd, rec, minPromoTier)) prio = 115 + (rec.tier || 1);
    } else if (effKey === 'use_equip_reward_char_chess' && isHidden) {
      const hasHotPair = ps.allChess().some((p) => {
        if (!p || p.kind !== 'chess' || gd.isGolden(p.id)) return false;
        if (isHarmfulSupportMerge(m, ps, gd, p.id)) return false;
        const c = gd.chess(p.id);
        if (!c || (forbidsDiy && chessIsDiy(c))) return false;
        const base = gd.baseIdOf(p.id);
        const need = gd.mergeCount(base) || 3;
        return ((gd.tierOf(p.id) || 1) >= 5 || classifyEngineRole(gd, c).isConverter || hasUnitObtainTrait(gd, p.id))
          && (counts.get(base) || 0) + 1 >= need;
      });
      if (hasHotPair) {
        prio = 95;
      } else if (ps.allChess().some((p) => p?.kind === 'chess' && hasFreeEquipSlot(m, ps, p, rec) && !(forbidsDiy && chessIsDiy(gd.chess(p.id))))) {
        prio = 52;
      }
    } else if (isHidden && itemBuff(rec, 'sell_char_count_gain_equip_owner_bond')) {
      sellRecruitCarrier = pickSellRecruitCarrier(m, ps, rec);
      if (sellRecruitCarrier) prio = 94;
    } else if (m.round >= gd.bossRound && rec.canGiveBond) {
      const morphCheck = wantsMorphOnBossRound(m, ps, gd, rec);
      if (morphCheck.want) {
        prio = morphCheck.immediateCarrier ? 93 : 89;
        morphCarrier = morphCheck.immediateCarrier;
      }
    } else if (m.round >= gd.bossRound && rec.giveBondId && !rec.canGiveBond) {
      emblemCarrier = findBankedOrConvEmblemCarrier(m, ps, gd, rec, { allowPartialBanked });
      if (emblemCarrier) prio = 92;
    }
    const blockEmblemFa = !!rec.giveBondId && !rec.canGiveBond && !emblemCarrier
      && (hasPendingBankedBridge(m, ps, gd) || boardFreeEquipSlots(m, ps, gd) <= 2);
    if (prio === 0 && !blockEmblemFa && faItemMods(rec) && !(drainPerSecond(rec) > 0 && !drainStackCarrier(m, ps, rec))) {
      const mergesItem = !!ps.completesItemMerge?.(slot.id);
      let bestDelta = 0;
      for (const p of ps.board.values()) {
        const d = scoreBossItemOnCarrier(m, ps, p, rec, model, T, { allowSameBase: mergesItem });
        if (d > bestDelta) bestDelta = d;
      }
      if (mergesItem && bestDelta > 0) {
        prio = 90 + (rec.tier || 1);
      } else if (bestDelta > 0) {
        prio = 60 + Math.min(28, Math.log1p(bestDelta) * 2.5) + (rec.tier || 1) * 0.2;
      }
    } else if (prio === 0 && isHidden && isPriorityStackOrCoinItem(rec) && effKey !== 'gain_coin_when_round_start') {
      const hasCarrierSlot = ps.allChess().some(
        (p) => p?.kind === 'chess' && hasFreeEquipSlot(m, ps, p, rec) && !(forbidsDiy && chessIsDiy(gd.chess(p.id))),
      );
      if (hasCarrierSlot) {
        if (effKey === 'use_equip_reward_special_goods_char_chess') prio = 50;
        else if (effKey === 'use_equip_reward_char_chess_with_same_bond') prio = 48;
        else if (effKey === 'use_equip_reward_char_chess_bond_layer') prio = 46;
      }
    }
    if (prio > bestPrio) {
      bestPrio = prio;
      bestSlot = idx;
      bestEmblemCarrier = emblemCarrier;
      bestMorphCarrier = morphCarrier;
      bestSellRecruitCarrier = sellRecruitCarrier;
    }
  });

  if (bestSlot < 0) return false;
  const beforeItemUids = new Set([...ps.hand, ...(ps.temp || [])].filter((p) => p?.kind === 'item').map((p) => p.uid));
  if (!tryAction(() => ps.buy(bestSlot))) return false;
  if (bestEmblemCarrier) {
    const newItem = [...ps.hand, ...(ps.temp || [])].find((p) => p?.kind === 'item' && !beforeItemUids.has(p.uid));
    if (newItem && prtsEquip(m, ps, newItem, bestEmblemCarrier)) {
      pairHeldMorphOnto(m, ps, gd, bestEmblemCarrier);
    }
  } else if (bestMorphCarrier) {
    const newItem = [...ps.hand, ...(ps.temp || [])].find((p) => p?.kind === 'item' && !beforeItemUids.has(p.uid));
    if (newItem) prtsEquip(m, ps, newItem, bestMorphCarrier);
  } else if (bestSellRecruitCarrier) {
    const newItem = [...ps.hand, ...(ps.temp || [])].find((p) => p?.kind === 'item' && !beforeItemUids.has(p.uid));
    if (newItem) prtsEquip(m, ps, newItem, bestSellRecruitCarrier);
  }
  if (isHidden) useImmediateConsumables(m, ps, { takeOffers });
  equipHeldBossItems(m, ps, model, T);
  return true;
}

/**
 * True when no later round of the match can field a piece the seat owns now, so an unfielded one is worth only its
 * sale: the Hidden Core round (the match finishes after it [src: server/match/match/bossRounds.js:628]), or the Final
 * Assault of a match that can never open the Hidden Core: the Hidden Core follows a won Final Assault only with a hidden
 * round in the mode, a hidden boss drawn for the match and a difficulty in hiddenCore.difficulties [src:
 * server/match/match/bossRounds.js:611, server/match/finalAssault.js:188-190, server/match/waves.js:223]. Its other
 * conditions (the layers, the team LP, the win) are known only after this prep, so they count as "can follow".
 */
function wouldDropActiveBondTier(m, ps, gd, piece) {
  const rec = gd.chess(piece.id);
  if (!rec) return false;
  const pBonds = pieceBonds(gd, piece, m.rules);
  const activeToCheck = pBonds.filter((b) => {
    const bRec = gd.bond(b);
    if (!bRec || bRec.countMode === 'BOARD_AND_DECK' || !ps.bonds?.[b]?.active) return false;
    if (bRec.noStack) return false;
    if ((ps.layers?.[b] || 0) === 0 && !bRec.isCore) return false;
    return true;
  });
  if (!activeToCheck.length) return false;
  const remainingBoard = new Map(
    [...ps.board.entries()].filter(([, q]) => q && q.uid !== piece.uid),
  );
  const nextBonds = computeBonds(gd, {
    board: remainingBoard,
    hand: ps.hand || [],
    m: ps.m || m,
    layers: ps.layers || {},
    bondCountBonus: ps.bondCountBonus || {},
  });
  for (const b of activeToCheck) {
    const curTier = ps.bonds?.[b]?.tier || 1;
    if ((nextBonds[b]?.tier ?? 0) < curTier) return true;
  }
  return false;
}

/**
 * Liquidate pieces that have zero remaining value in the final round (Hidden Core) BEFORE the
 * infinite spin runs, freeing gold, hand slots, and equipped items while keeping active Investor/deck
 * bonds, uncapped converters, Saria-type copiers, DIY carriers, and active combat-bond members intact.
 */
export function liquidateHiddenRoundDeadPieces(m, ps) {
  if (!ps) return 0;
  const gd = gdOf(m, ps);
  if (!isLastMatchRound(m, gd)) return 0;
  const bankedKeep = r15BankedBondPlan(m, ps, gd).keepUids;
  let sold = 0;
  // Sell un-itemized dead pieces first so hand slots open up before evaluating itemized dead pieces.
  const snapshot = ps.allChess().slice().sort(
    (a, b) => (a?.items?.length || 0) - (b?.items?.length || 0) || (a?.uid || 0) - (b?.uid || 0),
  );
  for (const p of snapshot) {
    if (!p || p.kind !== 'chess' || !ps.find(p.uid)) continue;
    if (bankedKeep.has(p.uid)) continue;
    const rec = gd.chess(p.id);
    if (!rec || rec.diyFor) continue;
    const tag = classifyEngineRole(gd, rec);
    if (hasUncappedConverter(m, ps, gd, rec) || tag.isCopyPrepFin) continue;
    const rawBonds = rec.bonds || [];
    const keepsActiveDeckBond = rawBonds.some(
      (b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && ps.bonds?.[b]?.active,
    );
    if (keepsActiveDeckBond) continue;
    const inHand = ps.hand.some((x) => x?.uid === p.uid);
    if (countFree(ps.hand) + (inHand ? 1 : 0) < (p.items?.length || 0)) continue;
    if (!inHand && wouldDropActiveBondTier(m, ps, gd, p)) continue;

    const inactiveDeckOnly = rawBonds.some(
      (b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && !ps.bonds?.[b]?.active,
    );
    const traits = traitsOf(gd, rec);
    const hasMetaDeadTrigger = traits.some(
      (t) => (t.event === 'prepStart' || t.event === 'obtain') && t.kind !== 'none',
    );
    const hasPrepEnd = traits.some((t) => t.event === 'prepEnd' && t.kind !== 'none');
    const hasBattleTrait = traits.some(
      (t) => t.event === 'battle' && (t.kind === 'combat' || t.kind === 'scaling' || t.kind === 'battleStacks'),
    );
    const hasActiveCombatBond = rawBonds.some(
      (b) => ps.bonds?.[b]?.active && gd.bond(b)?.countMode !== 'BOARD_AND_DECK',
    );
    const isDeadMetaOnly = hasMetaDeadTrigger && !hasPrepEnd && !hasBattleTrait && !hasActiveCombatBond;
    const isCappedConverter = tag.isConverter && !hasUncappedConverter(m, ps, gd, rec);
    const isDeadHandLeftover = inHand && (gd.tierOf(p.id) || 1) <= 4 && !hasActiveCombatBond;
    const isDeadRole = tag.isRetrigger
      || tag.isCopyPrepStart
      || (tag.isEnginePrinter && !tag.isConverter)
      || isCappedConverter
      || inactiveDeckOnly
      || isDeadMetaOnly
      || isDeadHandLeftover;
    if (!isDeadRole) continue;
    if (tryAction(() => ps.sell(p.uid))) sold++;
  }
  return sold;
}

export function noLaterRound(m, gd) {
  return isLastMatchRound(m, gd);
}

/**
 * R14 & R15 Boss / Hidden Core item hunt:
 * - On R14 (bossRound): preserve DIY pieces, elites, active BOARD_AND_DECK members, and item carriers for R15,
 *   while spending expiring R14 funds on faItemMods combat gear onto top carries.
 * - On R15 (hiddenRound): when sellBench is true (after rehearsal picks the final R15 lineup), sell all
 *   unfielded bench units except active BOARD_AND_DECK members and item carriers, drop reserve to 0, and buy/equip
 *   boss gear onto deployed carries.
 * The seat's custom tier 6 operators (customKeepUids) stay on the bench while a later round can still field them, and
 * are sold like any bench unit in the match's last round (noLaterRound).
 */
export function prtsBossItemHunt(m, ps, { sellBench = true, maxRefreshes = 30, checkRefresh = null, takeOffers = null } = {}) {
  const gd = gdOf(m, ps);
  const isBoss = m.round === gd.bossRound;
  const isHidden = m.round === gd.hiddenRound && m.round !== gd.bossRound;
  if ((!isBoss && !isHidden) || !ps) return;

  if (sellBench) {
    // the seat's custom tier 6 operators stay while a later round can field them; in the last round they are worthless
    const customKeep = noLaterRound(m, gd) ? new Set() : customKeepUids(m, ps);
    for (const p of [...ps.hand].sort((a, b) => (a?.items?.length || 0) - (b?.items?.length || 0))) {
      if (!p || p.kind !== 'chess') continue;
      if (!isHidden && (p.items || []).length) continue;
      if (isHidden && (p.items || []).length && countFree(ps.hand) + 1 < (p.items || []).length) continue;
      if (customKeep.has(p.uid)) continue;
      const c = gd.chess(p.id);
      if (!c) continue;
      if ((c.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && ps.bonds?.[b]?.active)) continue;
      if (!isHidden) {
        if (c.diyFor || gd.isGolden(p.id)) continue;
        if (isBoss && (gd.tierOf(p.id) || 0) >= 5) continue;
      }
      tryAction(() => ps.sell(p.uid));
    }
  } else if (isHidden && freeSlot(ps.hand) < 0 && ps.funds >= 4) {
    // Stage 7C: unlock 1 hand slot before R15 rehearsal so pre-rehearsal gold can buy boss gear,
    // selling only the weakest expendable non-golden/non-DIY/non-BOARD_AND_DECK low-tier bench piece.
    const bankedKeep = r15BankedBondPlan(m, ps, gd).keepUids;
    const expendable = [...ps.hand]
      .filter((p) => {
        if (!p || p.kind !== 'chess' || (p.items || []).length) return false;
        if (bankedKeep.has(p.uid)) return false;
        const c = gd.chess(p.id);
        if (!c || c.diyFor || gd.isGolden(p.id)) return false;
        if ((gd.tierOf(p.id) || 1) > 3 && c.attackKind !== 'none') return false;
        return !(c.bonds || []).some((b) => gd.bond(b)?.countMode === 'BOARD_AND_DECK' && ps.bonds?.[b]?.active);
      })
      .sort((a, b) => (gd.tierOf(a.id) || 1) - (gd.tierOf(b.id) || 1) || a.uid - b.uid);
    if (expendable[0]) tryAction(() => ps.sell(expendable[0].uid));
  }

  const reserve = isHidden ? 0 : fundsReserveOf(m, ps);
  const model = fieldModel(m, ps, true);
  const T = faRehearsalTicks(m) * TICK;
  if (isHidden) useImmediateConsumables(m, ps, { takeOffers });
  equipHeldBossItems(m, ps, model, T);
  let refreshes = 0;
  for (let guard = 0; guard < maxRefreshes + 24; guard++) {
    if (isHidden && freeSlot(ps.hand) >= 0) {
      const mergeIdx = ps.shop.slots.findIndex((sl) => sl && !sl.sold
        && sl.kind === 'chess' && ps.completesChessMerge(sl.id) && !isHarmfulSupportMerge(m, ps, gd, sl.id) && ps.priceOf(sl) <= ps.funds - reserve);
      if (mergeIdx >= 0 && tryAction(() => ps.buy(mergeIdx))) continue;
    }
    if (buyOneBossGearOrProjection(m, ps, model, { takeOffers, allowPartialBanked: !sellBench })) continue;
    if (refreshes >= maxRefreshes || freeSlot(ps.hand) < 0) break;
    const cost = ps.shop.freeRefreshes > 0 ? 0 : gd.refreshPrice;
    if (isHidden && cost > 0 && typeof checkRefresh === 'function'
      && !checkRefresh(m, ps, Math.min(5, maxRefreshes - refreshes))) {
      break;
    }
    if (ps.funds < cost + 1 + reserve || !tryAction(() => ps.refresh())) break;
    refreshes++;
  }
}

const SUSTAIN_SUB_BONUS = Object.freeze({
  incantationmedic: 20, // Vendela / Titi: DPS + team sustain + Victoria/Precision tiers
  guardian: 20,         // Blemishine / Gummy / Saria: block + heal + comp synergy
  watchman: 18,         // Kaltsit Alter: hybrid Watchman sustain + boss damage
  ringhealer: 14,       // Ptilopsis / Perfumer: Agile AoE / bench stacking + heal
  chainhealer: 14,      // Papyrus: Sargon sustain
  wandermedic: 14,      // Harold: Victoria/Kjerag elemental sustain
  physician: 10,
  healer: 10,
  bard: 8,
});

/**
 * Unified co-op team-sustain demand: returns 0 whenever Team Medic sufficiently covers
 * the seat (full upgrade or healthy reserve healer), scales up to 1 backup unit when the
 * reserve healer is outpaced, and scales between 1 and 2 distinct sustain units without
 * any team medic based on stage hazards (`tile_infection`), round, and remaining LP.
 */
export function sustainNeedOf(m, ps) {
  if (!ps || !m || m.isSolo) return { wantCount: 0, minRound: 99, isInfection: false };
  const gd = gdOf(m, ps);
  if (!m.wave && m.round !== gd.bossRound) return { wantCount: 0, minRound: 99, isInfection: false };
  if (teamMedicSufficient(m, ps, gd)) return { wantCount: 0, minRound: 99, isInfection: false };
  const isInfection = hasInfectionTiles(m);
  const minRound = isInfection ? 3 : 4;
  if (m.round < minRound || m.round > gd.bossRound) {
    return { wantCount: 0, minRound, isInfection };
  }
  if (m.round === gd.bossRound) {
    return { wantCount: m.bossId === 'boss_2' ? 2 : 1, minRound, isInfection };
  }
  const lp = ps.lp ?? 0;
  const shopLevel = ps.shop?.level ?? 1;
  const lastRes = m.lastResults instanceof Map ? m.lastResults.get(ps.playerId) : null;
  const lastLeaks = Array.isArray(lastRes?.leaked) ? lastRes.leaked.length : 0;
  const reserveMedic = teamMedicReserveActive(m, ps, gd);
  const wantTwo = !reserveMedic && (
    (shopLevel >= 5 && m.round >= 8 && (isInfection || lp <= 16))
    || (m.round >= 6 && lastLeaks >= 3)
    || (hasDuckLordLobby(m) && m.round >= 6 && lp <= 18)
    || (isInfection && (shopLevel >= 5 || m.round < 8) && m.round >= 5 && lp <= 18)
  );
  return { wantCount: wantTwo ? 2 : 1, minRound, isInfection };
}

function sustainQuality(gd, rec, isGolden, isInfection) {
  return (isGolden ? 40 : 0)
    + (rec.tier || 1) * 10
    + (SUSTAIN_SUB_BONUS[rec.subProfessionId] || 6)
    + (isInfection && rec.attackKind === 'heal' ? 10 : 0);
}

/**
 * Unified co-op sustain buyer: drafts needed sustain slots when no teammate supplies Touch,
 * swaps off-faction placeholders for in-faction/engine healers, upgrades weak Tier-1 sustain,
 * and buys 2nd/3rd copies to promote held sustain operators into Elites.
 * `hold(idx)`, when given: the funds that must stay after buying slot `idx` (row 6o, the spending plan's funds,
 * botPrtsEconomy.js prtsPlanHold); the urgent floor below the band reserve never goes below it.
 */
export function buyNeededCoopHealer(m, ps, { reserve = 0, hold = null } = {}) {
  const gd = gdOf(m, ps);
  const { wantCount, isInfection } = sustainNeedOf(m, ps);
  if (!wantCount) return false;

  const st = prtsState(ps);
  const ownedSustain = ps.allChess().filter((p) => p?.kind === 'chess' && isTeamSustainRec(gd.chess(p.id)));
  const ownedBases = new Set();
  const baseCopies = new Map();
  const goldenBases = new Set();
  let bestOwnedQ = -Infinity;
  let worstOwnedQ = Infinity;
  let ownedHasFocusSustain = false;
  for (const p of ownedSustain) {
    const base = gd.baseIdOf(p.id);
    const rec = gd.chess(p.id);
    const isGolden = gd.isGolden(p.id);
    const pb = rec?.bonds || [];
    if ((st.focus && pb.includes(st.focus))
      || pb.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active)) {
      ownedHasFocusSustain = true;
    }
    ownedBases.add(base);
    if (isGolden) goldenBases.add(base);
    else baseCopies.set(base, (baseCopies.get(base) || 0) + 1);
    const q = sustainQuality(gd, rec, isGolden, isInfection);
    if (q > bestOwnedQ) bestOwnedQ = q;
    if (q < worstOwnedQ) worstOwnedQ = q;
  }

  const urgentSustain = ownedBases.size === 0 || (isInfection && (ps.lp ?? 0) <= 18);
  const spendFloor = urgentSustain ? Math.max(0, reserve - 4) : reserve;
  const handFree = freeSlot(ps.hand) >= 0;
  let bestIdx = -1;
  let bestScore = -Infinity;
  const slots = ps.shop?.slots || [];

  for (let i = 0; i < slots.length; i++) {
    const sl = slots[i];
    if (!sl || sl.sold || sl.kind !== 'chess') continue;
    const rec = gd.chess(sl.id);
    if (!isTeamSustainRec(rec)) continue;
    const base = gd.baseIdOf(sl.id);
    const merges = !!ps.completesChessMerge?.(sl.id);
    if (!handFree && !merges) continue;
    const price = ps.priceOf ? ps.priceOf(sl) : (sl.basePrice || gd.chessPrice(sl.id) || 0);
    if (ps.funds - price < spendFloor || (hold && ps.funds - price < hold(i))) continue;

    const copies = baseCopies.get(base) || 0;
    const ownsGolden = goldenBases.has(base);
    const slotQ = sustainQuality(gd, rec, false, isInfection);
    const bonds = rec.bonds || [];
    const inFocus = !!(st.focus && bonds.includes(st.focus));
    const inSecond = bonds.some((b) => isPrtsSecond(st, b));
    const inActiveBond = bonds.some((b) => ps.bonds?.[b]?.active);
    const isEngineHealer = bonds.some((b) => (b === VISI_BOND || b === MIRA_BOND)
      && !isBondBlocked(m, gd, b));
    const needNewSlot = ownedBases.size < wantCount && !ownedBases.has(base);
    const completesElite = !ownsGolden && merges && copies >= 1;
    const buildsOwnedPair = !ownsGolden && copies === 1 && handFree
      && (inFocus || inActiveBond || (gd.tierOf(sl.id) || 1) >= 3);
    const upgradesTier = m.round >= 5 && ownedBases.size >= wantCount && !ownedBases.has(base) && handFree
      && (slotQ >= bestOwnedQ + 22
        || (worstOwnedQ <= 35 && slotQ >= bestOwnedQ + 14)
        || ((inFocus || inActiveBond) && slotQ >= bestOwnedQ + 10));
    const switchesToFaction = m.round >= 4 && ownedBases.size >= wantCount && !ownedBases.has(base) && handFree
      && !ownedHasFocusSustain && (inFocus || inActiveBond) && slotQ >= bestOwnedQ - 6;
    if (!needNewSlot && !completesElite && !buildsOwnedPair && !upgradesTier && !switchesToFaction) continue;

    let score = (gd.tierOf(sl.id) || 1) * 10 - price + (SUSTAIN_SUB_BONUS[rec.subProfessionId] || 6);
    if (isInfection && rec.attackKind === 'heal') score += 12;
    if (inFocus) score += 65;
    if (inSecond) score += 30;
    if (inActiveBond) score += 20;
    if (isEngineHealer) score += 16;
    if (completesElite) score += 65;
    else if (buildsOwnedPair) score += 24;
    else if (switchesToFaction) score += 25;
    else if (upgradesTier) score += 20;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return false;
  return tryAction(() => ps.buy(bestIdx));
}
