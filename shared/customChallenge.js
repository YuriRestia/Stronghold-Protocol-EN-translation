// (fork, YuriRestia#122) Custom Challenge schema, validator, and goal evaluator.
// Pure ESM, browser-safe: shared by the Challenge Editor UI, lobby validation, match runtime, and records.

import { DIFFICULTIES } from './constants.js';
import { diySlotIds, diySlot, validateDiyPicks } from './diy.js';

export const CUSTOM_CHALLENGE_VERSION = 1;
const MODULE_NONE = 'none';

function chessLoadoutOptions(base, golden) {
  const skillIds = (c) => (Array.isArray(c?.skills) && c.skills.length
    ? [...new Set(c.skills.map((s) => s && s.index).filter((i) => Number.isInteger(i) && i >= 0 && i <= 9))].sort((a, b) => a - b)
    : Number.isInteger(c?.skill?.index) ? [c.skill.index] : []);
  const n = skillIds(base);
  const g = golden ? skillIds(golden) : null;
  const skills = g && g.length ? n.filter((i) => g.includes(i)) : n;
  const flagged = Array.isArray(base?.skills) ? base.skills.find((s) => s && s.isDefault && Number.isInteger(s.index)) : null;
  let defaultSkill = flagged ? flagged.index : Number.isInteger(base?.skill?.index) ? base.skill.index : null;
  if (defaultSkill == null || !skills.includes(defaultSkill)) defaultSkill = skills.length ? skills[0] : defaultSkill;
  let modules = [];
  let defaultModule = null;
  if (golden) {
    let def = null;
    if (Array.isArray(golden.modules)) {
      modules = [...new Set(golden.modules.map((m) => m && m.uniEquipId).filter((id) => typeof id === 'string' && id && id !== MODULE_NONE))];
      const d = golden.modules.find((m) => m && m.isDefault && typeof m.uniEquipId === 'string' && m.uniEquipId);
      def = d ? d.uniEquipId : null;
    } else if (golden.module && golden.module.active && typeof golden.module.id === 'string' && golden.module.id) {
      modules = [golden.module.id];
    }
    if (def == null && golden.module && golden.module.active && modules.includes(golden.module.id)) def = golden.module.id;
    modules.push(MODULE_NONE);
    defaultModule = def || MODULE_NONE;
  }
  return { skills, defaultSkill, modules, defaultModule };
}
export const DEFAULT_END_AT = Object.freeze({ kind: 'battle', round: 15 });

const MAX_NAME = 80;
const MAX_DESC = 1000;
const MAX_GIFT_LIST = 40;
const MAX_STACK_GOALS = 20;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const optStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Fresh default custom challenge object. */
export function createEmptyChallenge(id = 'ch_1') {
  return {
    v: CUSTOM_CHALLENGE_VERSION,
    id: String(id || 'ch_1'),
    rev: 1,
    name: '',
    description: '',
    start: {
      difficulty: null,
      startRound: 1,
      startShopLevel: 1,
      forcedBandId: null,
      bannedAlliances: [],
      unbannedAlliances: [],
      bossId: null,
      hiddenBossId: null,
      giftChess: [],
      giftItems: [],
      giftStacks: [],
      giftFunds: 0,
      overrideFunds: null,
      banBuy: false,
      banSell: false,
      stageId: null,
      forcedDiy: { banTier5: false, banTier6: false, slots: {} },
      forcedLoadouts: {},
    },
    endAt: { ...DEFAULT_END_AT },
    goals: {
      stacks: [],
      surviveToPrepRound: null,
      beatBoss: false,
      beatHiddenBoss: false,
      bossMaxSeconds: null,
      hiddenBossMaxSeconds: null,
      maxLeaks: null,
      minFundsGenerated: null,
      minManualRefreshes: null,
      minOperatorPurchases: null,
      minShopLevel: null,
      maxShopLevel: null,
      minOperatorCopies: [],
      minItemCopies: [],
    },
  };
}

/**
 * Validate and normalize a custom challenge definition.
 * When `data` (`{ chess, items, bonds, bosses, backups }`) is supplied, verifies all IDs against it.
 * @returns {{ ok: true, challenge: object } | { ok: false, error: string }}
 */
export function validateCustomChallenge(raw, data = null) {
  if (!isObj(raw)) return { ok: false, error: 'challenge must be an object' };
  const id = optStr(raw.id, 64) || 'ch_custom';
  const rev = intIn(raw.rev, 1, 1e9) ? raw.rev : 1;
  const name = optStr(raw.name, MAX_NAME);
  const description = optStr(raw.description, MAX_DESC);

  const sRaw = raw.start == null ? {} : raw.start;
  if (!isObj(sRaw)) return { ok: false, error: 'start must be an object' };

  const difficulty = sRaw.difficulty == null || sRaw.difficulty === '' ? null : sRaw.difficulty;
  if (difficulty !== null && !DIFFICULTIES.includes(difficulty)) {
    return { ok: false, error: `unknown difficulty ${String(difficulty)}` };
  }

  const startRound = sRaw.startRound == null ? 1 : Number(sRaw.startRound);
  if (!intIn(startRound, 1, 15)) return { ok: false, error: `bad startRound ${sRaw.startRound}` };

  const startShopLevel = sRaw.startShopLevel == null ? 1 : Number(sRaw.startShopLevel);
  if (!intIn(startShopLevel, 1, 6)) return { ok: false, error: `bad startShopLevel ${sRaw.startShopLevel}` };

  const forcedBandId = sRaw.forcedBandId == null || sRaw.forcedBandId === '' ? null : String(sRaw.forcedBandId);
  if (forcedBandId && data?.bands && !data.bands[forcedBandId]) {
    return { ok: false, error: `unknown forcedBandId ${forcedBandId}` };
  }

  /** @returns {{ ok: true, list: string[] } | { ok: false, error: string }} */
  const normBondList = (arr, label) => {
    if (arr == null) return { ok: true, list: [] };
    if (!Array.isArray(arr)) return { ok: false, error: `${label} must be an array` };
    const seen = new Set();
    const out = [];
    for (const b of arr) {
      if (typeof b !== 'string' || !b) return { ok: false, error: `${label}: bad alliance id` };
      if (data && !data.bonds?.[b]) return { ok: false, error: `${label}: unknown alliance ${b}` };
      if (!seen.has(b)) { seen.add(b); out.push(b); }
    }
    return { ok: true, list: out };
  };

  const bannedRes = normBondList(sRaw.bannedAlliances, 'bannedAlliances');
  if ('error' in bannedRes) return { ok: false, error: bannedRes.error };
  const unbannedRes = normBondList(sRaw.unbannedAlliances, 'unbannedAlliances');
  if ('error' in unbannedRes) return { ok: false, error: unbannedRes.error };
  const banSet = new Set(bannedRes.list);
  for (const b of unbannedRes.list) {
    if (banSet.has(b)) return { ok: false, error: `alliance ${b} cannot be both banned and unbanned` };
  }

  const bossId = sRaw.bossId == null || sRaw.bossId === '' ? null : String(sRaw.bossId);
  if (bossId && data) {
    const b = data.bosses?.[bossId];
    if (!b || b.hidden) return { ok: false, error: `unknown normal boss ${bossId}` };
  }
  const hiddenBossId = sRaw.hiddenBossId == null || sRaw.hiddenBossId === '' ? null : String(sRaw.hiddenBossId);
  if (hiddenBossId && data) {
    const b = data.bosses?.[hiddenBossId];
    if (!b || !b.hidden) return { ok: false, error: `unknown hidden boss ${hiddenBossId}` };
  }

  /** @returns {{ ok: true, list: Array<{ id: string, count: number }> } | { ok: false, error: string }} */
  const normGiftList = (arr, label, checkFn) => {
    if (arr == null) return { ok: true, list: [] };
    if (!Array.isArray(arr) || arr.length > MAX_GIFT_LIST) return { ok: false, error: `${label} must be an array (<= ${MAX_GIFT_LIST})` };
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (!isObj(e) || typeof e.id !== 'string' || !e.id) return { ok: false, error: `${label}[${i}]: id required` };
      const count = e.count == null ? 1 : Number(e.count);
      if (!intIn(count, 1, 20)) return { ok: false, error: `${label}[${i}]: count must be 1..20` };
      if (data && !checkFn(e.id)) return { ok: false, error: `${label}[${i}]: unknown id ${e.id}` };
      out.push({ id: e.id, count });
    }
    return { ok: true, list: out };
  };

  const giftChessRes = normGiftList(sRaw.giftChess, 'giftChess', (cid) => !!data?.chess?.[cid]);
  if ('error' in giftChessRes) return { ok: false, error: giftChessRes.error };
  const giftItemsRes = normGiftList(sRaw.giftItems, 'giftItems', (iid) => !!data?.items?.[iid]);
  if ('error' in giftItemsRes) return { ok: false, error: giftItemsRes.error };

  /** @returns {{ ok: true, list: Array<{ bondId: string, count: number }> } | { ok: false, error: string }} */
  const normStacks = (arr, label, maxEntries) => {
    if (arr == null) return { ok: true, list: [] };
    if (!Array.isArray(arr) || arr.length > maxEntries) return { ok: false, error: `${label} must be an array` };
    const byBond = new Map();
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (!isObj(e) || typeof e.bondId !== 'string' || !e.bondId) return { ok: false, error: `${label}[${i}]: bondId required` };
      const count = Number(e.count);
      if (!intIn(count, 1, 999)) return { ok: false, error: `${label}[${i}]: count must be 1..999` };
      if (data && !data.bonds?.[e.bondId]) return { ok: false, error: `${label}[${i}]: unknown alliance ${e.bondId}` };
      byBond.set(e.bondId, Math.min(999, (byBond.get(e.bondId) || 0) + count));
    }
    return { ok: true, list: [...byBond.entries()].map(([bondId, count]) => ({ bondId, count })) };
  };

  const giftStacksRes = normStacks(sRaw.giftStacks, 'giftStacks', MAX_GIFT_LIST);
  if ('error' in giftStacksRes) return { ok: false, error: giftStacksRes.error };

  const giftFunds = sRaw.giftFunds == null ? 0 : Number(sRaw.giftFunds);
  if (!intIn(giftFunds, 0, 10000)) return { ok: false, error: `bad giftFunds ${sRaw.giftFunds}` };

  const overrideFunds = sRaw.overrideFunds == null || sRaw.overrideFunds === '' ? null : Number(sRaw.overrideFunds);
  if (overrideFunds !== null && !intIn(overrideFunds, 0, 10000)) {
    return { ok: false, error: `bad overrideFunds ${sRaw.overrideFunds}` };
  }
  const banBuy = sRaw.banBuy === true;
  const banSell = sRaw.banSell === true;
  const stageId = sRaw.stageId == null || sRaw.stageId === '' ? null : String(sRaw.stageId);
  if (stageId && data?.stages && (!data.stages[stageId] || stageId.includes('escaped'))) {
    return { ok: false, error: `unknown stageId ${stageId}` };
  }

  const fDiyRaw = sRaw.forcedDiy == null ? {} : sRaw.forcedDiy;
  if (!isObj(fDiyRaw)) return { ok: false, error: 'forcedDiy must be an object' };
  const banTier5 = fDiyRaw.banTier5 === true;
  const banTier6 = fDiyRaw.banTier6 === true;
  const rawSlots = fDiyRaw.slots == null ? {} : fDiyRaw.slots;
  if (!isObj(rawSlots)) return { ok: false, error: 'forcedDiy.slots must be an object' };
  const slots = {};
  const nonNullPicks = {};
  const validSlotIds = data ? new Set(diySlotIds(data)) : null;
  for (const [slotId, pick] of Object.entries(rawSlots)) {
    if (validSlotIds && !validSlotIds.has(slotId)) return { ok: false, error: `forcedDiy: unknown slot ${slotId}` };
    if (pick == null) continue;
    if (!isObj(pick) || typeof pick.charId !== 'string' || !pick.charId) return { ok: false, error: `forcedDiy.${slotId}: charId required` };
    if (data) {
      const meta = diySlot(slotId, data);
      if (meta && ((banTier5 && meta.tier === 5) || (banTier6 && meta.tier === 6))) continue;
    }
    const clean = {
      charId: pick.charId,
      ...(Number.isInteger(pick.skillIndex) ? { skillIndex: pick.skillIndex } : {}),
      ...(typeof pick.uniEquipId === 'string' && pick.uniEquipId ? { uniEquipId: pick.uniEquipId } : pick.uniEquipId === null ? { uniEquipId: null } : {}),
    };
    slots[slotId] = clean;
    nonNullPicks[slotId] = clean;
  }
  if (data && Object.keys(nonNullPicks).length) {
    const res = validateDiyPicks(nonNullPicks, { data });
    if ('error' in res) return { ok: false, error: `forcedDiy: ${res.detail || res.error}` };
    for (const [slotId, validated] of Object.entries(res.picks)) slots[slotId] = validated;
  }

  const rawLoadouts = sRaw.forcedLoadouts == null ? {} : sRaw.forcedLoadouts;
  if (!isObj(rawLoadouts)) return { ok: false, error: 'forcedLoadouts must be an object' };
  const forcedLoadouts = {};
  for (const [cid, entry] of Object.entries(rawLoadouts)) {
    if (!isObj(entry)) return { ok: false, error: `forcedLoadouts.${cid}: object required` };
    if (data) {
      const base = data.chess?.[cid] ?? null;
      if (!base || base.isGolden || base.visible === false || base.isHidden || base.isDiy || (base.baseId && base.baseId !== cid)) {
        return { ok: false, error: `forcedLoadouts: unknown chess ${cid}` };
      }
      const golden = base.goldenId ? data.chess?.[base.goldenId] ?? null : null;
      const opt = chessLoadoutOptions(base, golden);
      const skill = entry.skill === undefined ? opt.defaultSkill : Number(entry.skill);
      if (!opt.skills.includes(skill)) return { ok: false, error: `forcedLoadouts: skill ${entry.skill} not available for ${cid}` };
      if (golden) {
        const rawMod = entry.module === null || entry.module === '' ? MODULE_NONE : entry.module;
        const mod = rawMod === undefined ? opt.defaultModule : rawMod;
        if (!opt.modules.includes(mod)) return { ok: false, error: `forcedLoadouts: module ${entry.module} not available for ${cid}` };
        forcedLoadouts[cid] = { skill, module: mod };
      } else {
        if (entry.module !== undefined && entry.module !== null && entry.module !== '' && entry.module !== MODULE_NONE) {
          return { ok: false, error: `forcedLoadouts: ${cid} has no elite module` };
        }
        forcedLoadouts[cid] = { skill };
      }
    } else {
      forcedLoadouts[cid] = {
        ...(Number.isInteger(entry.skill) ? { skill: entry.skill } : {}),
        ...(typeof entry.module === 'string' && entry.module ? { module: entry.module } : entry.module === null ? { module: MODULE_NONE } : {}),
      };
    }
  }

  const endRaw = raw.endAt == null ? DEFAULT_END_AT : raw.endAt;
  if (!isObj(endRaw)) return { ok: false, error: 'endAt must be an object' };
  const endKind = endRaw.kind === 'prep' || endRaw.kind === 'battle' ? endRaw.kind : null;
  const endRound = Number(endRaw.round);
  if (!endKind || !intIn(endRound, 1, 15)) return { ok: false, error: 'endAt must be { kind: "prep"|"battle", round: 1..15 }' };
  if (endKind === 'prep' && endRound <= startRound) {
    return { ok: false, error: `endAt prep round (${endRound}) must be after startRound (${startRound})` };
  }
  if (endKind === 'battle' && endRound < startRound) {
    return { ok: false, error: `endAt battle round (${endRound}) cannot be before startRound (${startRound})` };
  }

  const gRaw = raw.goals == null ? {} : raw.goals;
  if (!isObj(gRaw)) return { ok: false, error: 'goals must be an object' };
  const goalStacksRes = normStacks(gRaw.stacks, 'goals.stacks', MAX_STACK_GOALS);
  if ('error' in goalStacksRes) return { ok: false, error: goalStacksRes.error };

  /** @returns {{ ok: true, val: number|null } | { ok: false, error: string }} */
  const optInt = (v, min, max, label) => {
    if (v == null || v === '') return { ok: true, val: null };
    const n = Number(v);
    if (!intIn(n, min, max)) return { ok: false, error: `${label} must be ${min}..${max}` };
    return { ok: true, val: n };
  };
  /** @returns {{ ok: true, val: number|null } | { ok: false, error: string }} */
  const optPosNum = (v, max, label) => {
    if (v == null || v === '') return { ok: true, val: null };
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > max) return { ok: false, error: `${label} must be > 0 and <= ${max}` };
    return { ok: true, val: Math.round(n * 10) / 10 };
  };

  const surviveRes = optInt(gRaw.surviveToPrepRound, 2, 15, 'goals.surviveToPrepRound');
  if ('error' in surviveRes) return { ok: false, error: surviveRes.error };
  const bossSecRes = optPosNum(gRaw.bossMaxSeconds, 3600, 'goals.bossMaxSeconds');
  if ('error' in bossSecRes) return { ok: false, error: bossSecRes.error };
  const hiddenSecRes = optPosNum(gRaw.hiddenBossMaxSeconds, 3600, 'goals.hiddenBossMaxSeconds');
  if ('error' in hiddenSecRes) return { ok: false, error: hiddenSecRes.error };
  const maxLeaksRes = optInt(gRaw.maxLeaks, 0, 10000, 'goals.maxLeaks');
  if ('error' in maxLeaksRes) return { ok: false, error: maxLeaksRes.error };
  const minFundsRes = optInt(gRaw.minFundsGenerated, 1, 100000, 'goals.minFundsGenerated');
  if ('error' in minFundsRes) return { ok: false, error: minFundsRes.error };
  const minRefreshesRes = optInt(gRaw.minManualRefreshes, 1, 10000, 'goals.minManualRefreshes');
  if ('error' in minRefreshesRes) return { ok: false, error: minRefreshesRes.error };
  const minBuysRes = optInt(gRaw.minOperatorPurchases, 1, 10000, 'goals.minOperatorPurchases');
  if ('error' in minBuysRes) return { ok: false, error: minBuysRes.error };
  const minShopRes = optInt(gRaw.minShopLevel, 1, 6, 'goals.minShopLevel');
  if ('error' in minShopRes) return { ok: false, error: minShopRes.error };
  const maxShopRes = optInt(gRaw.maxShopLevel, 1, 6, 'goals.maxShopLevel');
  if ('error' in maxShopRes) return { ok: false, error: maxShopRes.error };
  if (minShopRes.val != null && maxShopRes.val != null && minShopRes.val > maxShopRes.val) {
    return { ok: false, error: 'goals.minShopLevel cannot exceed goals.maxShopLevel' };
  }

  /** @returns {{ ok: true, list: Array<{ id: string, count: number }> } | { ok: false, error: string }} */
  const normCopyGoals = (arr, label, checkFn) => {
    if (arr == null) return { ok: true, list: [] };
    if (!Array.isArray(arr) || arr.length > MAX_STACK_GOALS) return { ok: false, error: `${label} must be an array (<= ${MAX_STACK_GOALS})` };
    const byId = new Map();
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (!isObj(e) || typeof e.id !== 'string' || !e.id) return { ok: false, error: `${label}[${i}]: id required` };
      const count = Number(e.count);
      if (!intIn(count, 1, 99)) return { ok: false, error: `${label}[${i}]: count must be 1..99` };
      if (data && !checkFn(e.id)) return { ok: false, error: `${label}[${i}]: unknown id ${e.id}` };
      byId.set(e.id, Math.max(byId.get(e.id) || 0, count));
    }
    return { ok: true, list: [...byId.entries()].map(([id, count]) => ({ id, count })) };
  };

  const minOpCopiesRes = normCopyGoals(gRaw.minOperatorCopies, 'goals.minOperatorCopies', (cid) => !!data?.chess?.[cid]);
  if ('error' in minOpCopiesRes) return { ok: false, error: minOpCopiesRes.error };
  const minItemCopiesRes = normCopyGoals(gRaw.minItemCopies, 'goals.minItemCopies', (iid) => !!data?.items?.[iid]);
  if ('error' in minItemCopiesRes) return { ok: false, error: minItemCopiesRes.error };

  return {
    ok: true,
    challenge: {
      v: CUSTOM_CHALLENGE_VERSION,
      id,
      rev,
      name,
      description,
      start: {
        difficulty,
        startRound,
        startShopLevel,
        forcedBandId,
        bannedAlliances: bannedRes.list,
        unbannedAlliances: unbannedRes.list,
        bossId,
        hiddenBossId,
        giftChess: giftChessRes.list,
        giftItems: giftItemsRes.list,
        giftStacks: giftStacksRes.list,
        giftFunds,
        overrideFunds,
        banBuy,
        banSell,
        stageId,
        forcedDiy: { banTier5, banTier6, slots },
        forcedLoadouts,
      },
      endAt: { kind: endKind, round: endRound },
      goals: {
        stacks: goalStacksRes.list,
        surviveToPrepRound: surviveRes.val,
        beatBoss: gRaw.beatBoss === true,
        beatHiddenBoss: gRaw.beatHiddenBoss === true,
        bossMaxSeconds: bossSecRes.val,
        hiddenBossMaxSeconds: hiddenSecRes.val,
        maxLeaks: maxLeaksRes.val,
        minFundsGenerated: minFundsRes.val,
        minManualRefreshes: minRefreshesRes.val,
        minOperatorPurchases: minBuysRes.val,
        minShopLevel: minShopRes.val,
        maxShopLevel: maxShopRes.val,
        minOperatorCopies: minOpCopiesRes.list,
        minItemCopies: minItemCopiesRes.list,
      },
    },
  };
}

/**
 * Evaluate a finished (or aborted) solo match snapshot against a custom challenge's end condition and optional goals.
 * @param {object} challenge validated challenge
 * @param {object} snap match snapshot
 * @returns {{ victory: boolean, checks: Array<{ kind: string, ok: boolean, target: any, actual: any, bondId?: string, id?: string }>, stats: object }}
 */
export function evaluateCustomChallenge(challenge, snap) {
  const g = challenge?.goals || {};
  const endAt = challenge?.endAt || DEFAULT_END_AT;
  const checks = [];
  const alive = snap?.alive !== false;
  const highestPrep = Number(snap?.highestPrepRound) || 0;
  const roundsPassed = Number(snap?.roundsPassed) || 0;
  const layers = snap?.layers || {};
  const leaks = Number(snap?.leaks) || 0;
  const fundsGained = Number(snap?.fundsGained) || 0;
  const manualRefreshes = Number(snap?.manualRefreshes) || 0;
  const operatorBuys = Number(snap?.operatorBuys) || 0;
  const shopLevel = Number(snap?.shopLevel) || 1;
  const operatorCopies = snap?.operatorCopies || {};
  const itemCopies = snap?.itemCopies || {};
  const bossCleared = !!snap?.bossCleared;
  const hiddenCleared = !!snap?.hiddenCleared;
  const bossSeconds = Number.isFinite(snap?.bossSeconds) ? snap.bossSeconds : null;
  const hiddenBossSeconds = Number.isFinite(snap?.hiddenBossSeconds) ? snap.hiddenBossSeconds : null;
  const bossHpPct = Number.isFinite(snap?.bossHpPct) ? snap.bossHpPct : null;
  const hiddenBossHpPct = Number.isFinite(snap?.hiddenBossHpPct) ? snap.hiddenBossHpPct : null;

  const endReached = snap?.endedReason !== 'abandoned' && alive
    && (endAt.kind === 'prep' ? highestPrep >= endAt.round : roundsPassed >= endAt.round);
  const abandoned = snap?.endedReason === 'abandoned';

  for (const s of g.stacks || []) {
    const actual = Number(layers[s.bondId]) || 0;
    checks.push({ kind: 'stacks', bondId: s.bondId, target: s.count, actual, ok: actual >= s.count });
  }
  if (g.surviveToPrepRound != null) {
    const ok = alive && highestPrep >= g.surviveToPrepRound;
    checks.push({ kind: 'surviveToPrepRound', target: g.surviveToPrepRound, actual: highestPrep, ok });
  }
  if (g.beatBoss) {
    checks.push({ kind: 'beatBoss', target: true, actual: bossCleared, ok: bossCleared });
  }
  if (g.beatHiddenBoss) {
    checks.push({ kind: 'beatHiddenBoss', target: true, actual: hiddenCleared, ok: hiddenCleared });
  }
  if (g.bossMaxSeconds != null) {
    const ok = bossCleared && bossSeconds != null && bossSeconds <= g.bossMaxSeconds;
    checks.push({ kind: 'bossMaxSeconds', target: g.bossMaxSeconds, actual: bossSeconds, cleared: bossCleared, hpPct: bossHpPct, ok });
  }
  if (g.hiddenBossMaxSeconds != null) {
    const ok = hiddenCleared && hiddenBossSeconds != null && hiddenBossSeconds <= g.hiddenBossMaxSeconds;
    checks.push({ kind: 'hiddenBossMaxSeconds', target: g.hiddenBossMaxSeconds, actual: hiddenBossSeconds, cleared: hiddenCleared, hpPct: hiddenBossHpPct, ok });
  }
  if (g.maxLeaks != null) {
    checks.push({ kind: 'maxLeaks', target: g.maxLeaks, actual: leaks, ok: leaks <= g.maxLeaks });
  }
  if (g.minFundsGenerated != null) {
    checks.push({ kind: 'minFundsGenerated', target: g.minFundsGenerated, actual: fundsGained, ok: fundsGained >= g.minFundsGenerated });
  }
  if (g.minManualRefreshes != null) {
    checks.push({ kind: 'minManualRefreshes', target: g.minManualRefreshes, actual: manualRefreshes, ok: manualRefreshes >= g.minManualRefreshes });
  }
  if (g.minOperatorPurchases != null) {
    checks.push({ kind: 'minOperatorPurchases', target: g.minOperatorPurchases, actual: operatorBuys, ok: operatorBuys >= g.minOperatorPurchases });
  }
  if (g.minShopLevel != null) {
    checks.push({ kind: 'minShopLevel', target: g.minShopLevel, actual: shopLevel, ok: shopLevel >= g.minShopLevel });
  }
  if (g.maxShopLevel != null) {
    checks.push({ kind: 'maxShopLevel', target: g.maxShopLevel, actual: shopLevel, ok: shopLevel <= g.maxShopLevel });
  }
  for (const c of g.minOperatorCopies || []) {
    const actual = Number(operatorCopies[c.id]) || 0;
    checks.push({ kind: 'minOperatorCopies', id: c.id, target: c.count, actual, ok: actual >= c.count });
  }
  for (const c of g.minItemCopies || []) {
    const actual = Number(itemCopies[c.id]) || 0;
    checks.push({ kind: 'minItemCopies', id: c.id, target: c.count, actual, ok: actual >= c.count });
  }

  if (abandoned) {
    checks.push({ kind: 'abandoned', target: false, actual: true, ok: false });
  } else if (!endReached && !checks.some((c) => !c.ok)) {
    checks.push({ kind: 'surviveToEnd', target: endAt, actual: { alive, highestPrep, roundsPassed }, ok: false });
  } else if (!checks.length) {
    checks.push({ kind: 'surviveToEnd', target: endAt, actual: { alive, highestPrep, roundsPassed }, ok: endReached });
  }

  const victory = !abandoned && alive && endReached && checks.every((c) => c.ok);
  return {
    victory,
    checks,
    stats: {
      alive,
      highestPrepRound: highestPrep,
      roundsPassed,
      leaks,
      fundsGained,
      manualRefreshes,
      operatorBuys,
      shopLevel,
      bossCleared,
      hiddenCleared,
      bossSeconds,
      hiddenBossSeconds,
    },
  };
}
