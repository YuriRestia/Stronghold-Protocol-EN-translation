// public/dev/sandbox-match.js — pure helpers for Real-Match Fidelity & Replay in Sandbox:
// Potential (1-6) & Cultivation (0-3), Strategies (all 40 bands + bandProgress), CC Risks/Rules (shared/rules.js),
// Quick-Equip presets (e.g. Victoria bond equipment + itemProgress), playerEffects[] (Sp-Draft/Tactic/Bounty),
// deviceOverrides, Unite (L/R helper boards), 8-player Grand Alliance, One For All, and sibling BossPool playback.

import { GEO } from '../../shared/constants.js';
import {
  DEFAULT_RULES, RULES, normalizeRules, ruleRisk,
  rulesInForce, tagLevel,
} from '../../shared/rules.js';
import { CC, ruleDataPatch, rulesChangeData } from '../../shared/ruleData.js';
import { MODZ } from '../../shared/modZ.js';
import {
  POTENTIAL_MIN, POTENTIAL_MAX, POTENTIAL_DEFAULT,
  CULTIVATE_DEFAULT, CULTIVATE_MAX, cultivateMul, cultivatedStats,
} from '../../shared/potential.js';
import { LARGE_ROOM_SEATS, roomScaleFor, scaleCount } from '../../shared/largeRoom.js';
import { battleUnit, SANDBOX_CULTIVATE_DEFAULT, SANDBOX_POTENTIAL_DEFAULT } from './sandbox-units.js';
import { BOSS_KINDS, difficultyOfMode } from './sandbox-waves.js';

export {
  DEFAULT_RULES, RULES, normalizeRules, ruleRisk, rulesChangeData,
  rulesInForce, tagLevel, CC, MODZ, ruleDataPatch,
  POTENTIAL_MIN, POTENTIAL_MAX, POTENTIAL_DEFAULT,
  CULTIVATE_DEFAULT, CULTIVATE_MAX, cultivateMul, cultivatedStats,
  LARGE_ROOM_SEATS, roomScaleFor, scaleCount,
  SANDBOX_CULTIVATE_DEFAULT, SANDBOX_POTENTIAL_DEFAULT,
};

export const POTENTIALS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const CULTIVATES = Object.freeze([0, 1, 2, 3]);

export const QUICK_EQUIP_PRESETS = Object.freeze([
  { id: 'victoria_vickers', label: 'Victoria Bond Setup', desc: 'Steam Heart + Burning/Sturdy/Quick/Tremor Vickers Hammers across squad' },
  { id: 'victoria_vickers_golden', label: 'Victoria Bond (Golden)', desc: 'Golden Steam Heart + Golden Vickers Hammers across squad' },
  { id: 'stackable_pack', label: 'Stackable Pack (4/8)', desc: 'Commercial Pack item + starting itemProgress 4/8 counter' },
  { id: 'clear_equips', label: 'Clear All Equips', desc: 'Remove items & itemProgress from all operators on board' },
]);

const VICTORIA_HAMMERS_NORMAL = [
  'chess_item_4_09_e_a', // Burning Vickers Hammer
  'chess_item_3_09_e_a', // Sturdy Vickers Hammer
  'chess_item_3_10_e_a', // Quick Vickers Hammer
  'chess_item_2_03_e_a', // Tremor Vickers Hammer
];
const VICTORIA_HAMMERS_GOLDEN = [
  'chess_item_4_09_e_b',
  'chess_item_3_09_e_b',
  'chess_item_3_10_e_b',
  'chess_item_2_03_e_b',
];

/**
 * Apply a 1-click equipment preset across placed operators cleanly (returns cloned list).
 */
export function applyQuickEquipPreset(units, presetId, { selectedIndex = 0 } = {}) {
  const list = (units || []).map((u) => ({
    ...u,
    items: Array.isArray(u.items) ? [...u.items] : [],
    ...(Array.isArray(u.itemProgress) ? { itemProgress: u.itemProgress.map((p) => ({ ...p })) } : null),
  }));
  if (!list.length) return list;
  if (presetId === 'clear_equips') {
    for (const u of list) {
      u.items = [];
      delete u.itemProgress;
    }
    return list;
  }
  const idx = selectedIndex >= 0 && selectedIndex < list.length ? selectedIndex : 0;
  if (presetId === 'stackable_pack') {
    const u = list[idx];
    const rest = u.items.filter((id) => id !== 'chess_item_5_07_e_a' && id !== 'chess_item_5_07_e_b');
    u.items = ['chess_item_5_07_e_a', ...rest].slice(0, 2);
    u.itemProgress = [{ id: 'chess_item_5_07_e_a', current: 4, total: 8 }];
    return list;
  }
  if (presetId === 'victoria_vickers' || presetId === 'victoria_vickers_golden') {
    const golden = presetId === 'victoria_vickers_golden';
    const steam = golden ? 'chess_item_6_05_e_b' : 'chess_item_6_05_e_a';
    const hammers = golden ? VICTORIA_HAMMERS_GOLDEN : VICTORIA_HAMMERS_NORMAL;
    list[idx].items = [steam, hammers[0]];
    let h = 1;
    for (let i = 0; i < list.length && h < hammers.length; i++) {
      if (i === idx) continue;
      list[i].items = [hammers[h++]];
    }
    while (h < hammers.length && list[idx].items.length < 2) list[idx].items.push(hammers[h++]);
    return list;
  }
  return list;
}

/**
 * Extract all Strategies (`data/bands.json`, 40 strategies) sorted consistently for selectors.
 */
export function bandsCatalog(bandsData) {
  if (!bandsData || typeof bandsData !== 'object') return [];
  const entries = bandsData instanceof Map
    ? [...bandsData.entries()]
    : Array.isArray(bandsData)
      ? bandsData.map((b, i) => [b?.id || b?.bandId || String(i), b])
      : Object.entries(bandsData);
  return entries
    .filter(([, b]) => b && typeof b === 'object')
    .map(([id, b]) => ({
      id: b.bandId || b.id || id,
      name: b.name || id,
      effectName: b.effectName || '',
      desc: b.desc || b.description || '',
      iconId: b.iconId || null,
      effectId: b.effectId || null,
      buffKeys: (b.buffs || []).map((x) => x?.key).filter(Boolean),
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

/**
 * Build a `bandProgress` view object compatible with PlayerState.battleInput() and Chiave (`band_chiave`).
 */
export function buildBandProgress(bandId, { current = 0, total = 0, roundCurrent = 0, roundTotal = 0 } = {}, bandRec = null) {
  if (!bandId) return null;
  const buff = bandRec?.buffs?.find((b) => b?.key === 'refresh_shop_count_gain_coin_bond_char_chess');
  if (buff) {
    const p = { ...buff.bb, ...buff.bbStr };
    const defTot = Math.max(1, Math.trunc(Number(p.refresh_count) || 3));
    const defLim = Math.max(0, Math.trunc(Number(p.max_count) || 2));
    const cur = Math.max(0, Math.trunc(Number(current) || 0));
    const tot = Math.max(1, Math.trunc(Number(total) || defTot));
    const rTot = Math.trunc(Number(roundTotal) || defLim);
    const rCur = Math.max(0, Math.trunc(Number(roundCurrent) || 0));
    return {
      progress: { current: cur % tot, total: tot },
      ...(rTot > 0 ? { roundProgress: { current: Math.min(rCur, rTot), total: rTot } } : null),
    };
  }
  const c = Math.trunc(Number(current) || 0);
  const t = Math.trunc(Number(total) || 0);
  if (c <= 0 && t <= 0 && roundCurrent <= 0) return null;
  return {
    progress: { current: Math.max(0, c), total: Math.max(1, t || Math.max(1, c)) },
    ...(roundTotal > 0 ? { roundProgress: { current: Math.max(0, Math.trunc(roundCurrent)), total: Math.trunc(roundTotal) } } : null),
  };
}

export function totalRuleRisk(rules) {
  let sum = 0;
  for (const r of RULES) {
    if (r.type === 'level') sum += ruleRisk(r.key, rules?.[r.key]);
  }
  return sum;
}

/**
 * Toggle or update one rule key in `rules` safely via shared/rules.js normalization.
 */
export function updateRuleValue(rules, key, value) {
  const next = { ...normalizeRules(rules) };
  if (value === undefined) return next;
  next[key] = value;
  return normalizeRules(next);
}

/**
 * Build catalog of selectable Sp-Draft / Tactic / Bounty effects preserving id/key/source/params/counter/data.
 */
export function playerEffectsCatalog(choicesData, effectsData = null) {
  const out = [];
  const seen = new Set();
  const add = (row) => {
    if (!row || !row.effectId || seen.has(row.effectId)) return;
    seen.add(row.effectId);
    out.push(row);
  };
  for (const c of choicesData?.cards?.tactic || []) {
    if (!c?.effectId) continue;
    add({
      effectId: c.effectId,
      refKey: `choice:${c.effectId}`,
      name: c.name || c.effectId,
      desc: c.desc || '',
      kind: c.kind || 'tactic',
      source: 'spDraft',
      stageId: c.stageId || null,
      prepGated: /allybuff_select_(13|14|19)/.test(c.effectId),
    });
  }
  for (const c of choicesData?.cards?.bounty || []) {
    if (!c?.effectId) continue;
    add({
      effectId: c.effectId,
      refKey: `choice:${c.effectId}`,
      name: c.name || c.effectId,
      desc: c.desc || '',
      kind: 'bounty',
      source: 'bounty',
      bounty: {
        effectId: c.effectId,
        enemyKey: c.enemyKey,
        count: Number(c.count) || 1,
        coin: Number(c.coin) || 0,
        payout: c.payout || 'kill',
        rounds: Number(c.rounds) || 1,
        multiRound: !!c.multiRound,
      },
    });
  }
  if (effectsData && typeof effectsData === 'object') {
    const entries = effectsData instanceof Map ? [...effectsData.entries()] : Object.entries(effectsData);
    for (const [id, eff] of entries) {
      if (!eff || eff.type !== 'BUFF_GAIN') continue;
      add({
        effectId: eff.id || id,
        refKey: `choice:${eff.id || id}`,
        name: eff.name || id,
        desc: eff.desc || '',
        kind: 'effect',
        source: 'event',
      });
    }
  }
  return out;
}

/**
 * Construct a playerEffects[] entry keeping { id, key, source, params, counter, data } intact for BattleSpec.
 */
export function makePlayerEffectEntry(itemOrId, { index = 1, source = null, prepOk = true, params = null, counter = 0, data = null } = {}) {
  const effectId = typeof itemOrId === 'string' ? itemOrId : (itemOrId?.effectId || itemOrId?.id || '');
  const cleanId = effectId.replace(/^choice:/, '').replace(/#\d+$/, '');
  const src = source || (typeof itemOrId === 'object' ? itemOrId.source : null) || 'spDraft';
  const entryParams = { ...(prepOk != null ? { prepOk: !!prepOk } : null), ...(params && typeof params === 'object' ? params : null) };
  return {
    id: `choice:${cleanId}#${index}`,
    key: `choice:${cleanId}`,
    source: src,
    params: entryParams,
    counter: Number(counter) || 0,
    data: data && typeof data === 'object' ? { ...data } : { effectId: cleanId },
  };
}

/**
 * Convert selected playerEffects[] bounty cards into normalized bounty descriptors for waves.bountySpawns().
 */
export function extractBountiesFromEffects(playerEffects, choicesData) {
  const bountyCards = new Map((choicesData?.cards?.bounty || []).map((c) => [c.effectId, c]));
  const out = [];
  for (const e of playerEffects || []) {
    if (!e) continue;
    const eid = e.data?.effectId || (typeof e.key === 'string' && e.key.startsWith('choice:') ? e.key.slice(7) : null);
    const card = eid ? bountyCards.get(eid) : null;
    if (card && card.enemyKey) {
      out.push({
        effectId: eid,
        enemyKey: card.enemyKey,
        count: Number(card.count) || 1,
        coin: Number(card.coin) || 0,
        payout: card.payout || 'kill',
      });
    } else if (e.data && typeof e.data.enemyKey === 'string') {
      out.push({
        effectId: eid || e.id,
        enemyKey: e.data.enemyKey,
        count: Number(e.data.count) || 1,
        coin: Number(e.data.coin) || 0,
        payout: e.data.payout || 'kill',
      });
    }
  }
  return out;
}

/**
 * List toggleable stage devices (crates, shooting platforms, turrets, blocks, blowers, etc.) that carry aliases.
 */
export function stageDeviceCatalog(stage) {
  if (!stage || !Array.isArray(stage.devices)) return [];
  const seen = new Set();
  const out = [];
  for (const d of stage.devices) {
    const alias = d?.alias ?? d?.raw?.alias ?? null;
    if (!alias || seen.has(alias)) continue;
    seen.add(alias);
    const trapId = d.trapId ?? d.key ?? '';
    const defaultActive = typeof d.active === 'boolean' ? d.active : !d.hidden;
    const numMatch = /#(\d+)$/.exec(alias);
    const n = numMatch ? Number(numMatch[1]) : 0;
    const half = n >= 200 ? 'bossR' : n >= 100 ? 'partner' : n >= 10 ? 'own' : numMatch?.[1]?.length >= 3 ? 'own' : 'global';
    const shortType = trapId.includes('accrate') ? 'Crate'
      : trapId.includes('achplat') ? 'Platform'
        : trapId.includes('aclasert') ? 'Turret'
          : trapId.includes('acblock') ? 'Block'
            : trapId.includes('blower') ? 'Blower'
              : trapId.includes('tidectrl') ? 'Tide'
                : trapId.includes('fttree') ? 'Bush'
                  : (trapId || 'Device');
    out.push({ alias, trapId, shortType, half, row: d.row ?? d.pos?.row ?? null, col: d.col ?? d.pos?.col ?? null, defaultActive });
  }
  return out.sort((a, b) => a.alias.localeCompare(b.alias));
}

/**
 * Combine `auto_chess_change_map` params from active `playerEffects` with manual prep `deviceOverrides`.
 */
export function mergedDeviceOverrides(explicitOverrides = {}, playerEffects = [], effectsData = null) {
  const merged = {};
  const lookupEff = (eid) => {
    if (!effectsData || !eid) return null;
    return effectsData instanceof Map ? effectsData.get(eid) : (effectsData[eid] ?? (typeof effectsData.get === 'function' ? effectsData.get(eid) : null));
  };
  for (const e of playerEffects || []) {
    if (!e) continue;
    const eid = e.data?.effectId || (typeof e.key === 'string' && e.key.startsWith('choice:') ? e.key.slice(7) : null);
    const eff = lookupEff(eid);
    for (const b of eff?.buffs || []) {
      if (b?.key !== 'auto_chess_change_map' || !b.bb || typeof b.bb !== 'object') continue;
      for (const [alias, v] of Object.entries(b.bb)) {
        if (alias.includes('#')) merged[alias] = Number(v) !== 0;
      }
    }
    if (e.params && typeof e.params === 'object') {
      for (const [alias, v] of Object.entries(e.params)) {
        if (alias.includes('#')) merged[alias] = !!v;
      }
    }
  }
  for (const [alias, v] of Object.entries(explicitOverrides || {})) {
    if (typeof v === 'boolean') merged[alias] = v;
  }
  return merged;
}

/**
 * Compute Boss Pool maxHp & initial CC Risk view using exact match rules & room scaling (1-8 alive, 4p vs 8p Grand Alliance).
 */
export function computeSandboxBossPool({
  bossId = 'boss_1',
  modeId = 'mode_multi_abyss',
  aliveCount = 4,
  seats = 4,
  rules = null,
  ccPatriotSkipped = false,
  gd = null,
  bossPoolHpFn = null,
  bossRiskConfigFn = null,
  initialRiskViewFn = null,
  customPoolMax = null,
  customPoolHp = null,
} = {}) {
  const normRules = normalizeRules(rules);
  const optionalNum = (v) => (v == null || v === '' ? NaN : Number(v));
  let poolMax = optionalNum(customPoolMax);
  if (!(Number.isFinite(poolMax) && poolMax > 0)) {
    if (gd && typeof bossPoolHpFn === 'function') {
      const seatNum = Math.trunc(Number(seats) || 4);
      poolMax = bossPoolHpFn(gd, bossId, Math.max(1, Math.min(8, Math.trunc(Number(aliveCount) || 1))), normRules, {
        patriotSkipped: !!ccPatriotSkipped,
        seats: seatNum >= LARGE_ROOM_SEATS ? LARGE_ROOM_SEATS : 4,
      });
    } else {
      const diff = difficultyOfMode(modeId);
      const scaleFallback = { FUNNY: 0.35, NORMAL: 0.75, HARD: 1, ABYSS: 2 }[diff] ?? 1;
      poolMax = Math.round(1000000 * scaleFallback);
    }
  }
  const rawPoolHp = optionalNum(customPoolHp);
  const poolHp = Number.isFinite(rawPoolHp) && rawPoolHp >= 0
    ? Math.min(poolMax, Math.round(rawPoolHp))
    : poolMax;
  let risk = null;
  if (typeof bossRiskConfigFn === 'function' && typeof initialRiskViewFn === 'function') {
    const cfg = bossRiskConfigFn(normRules);
    if (cfg) risk = initialRiskViewFn(cfg, poolMax);
  }
  return { poolHp, poolMax, ...(risk ? { risk } : null) };
}

function buildPlayerEntry({
  playerId,
  name,
  side = 'L',
  colOffset = 0,
  rowOffset = 0,
  units = [],
  goldenSet = null,
  bandId = null,
  bandProgress = null,
  playerEffects = [],
  deviceOverrides = {},
  feverCarry = 0,
  lpForBoss = null,
  bonds = null,
  computeBondsFn = null,
  gd = null,
  rules = null,
  defaultPotential = SANDBOX_POTENTIAL_DEFAULT,
  defaultCultivate = SANDBOX_CULTIVATE_DEFAULT,
  uidStart = 1,
}) {
  let nextUid = uidStart;
  const specUnits = (units || []).map((u) => {
    const uid = nextUid++;
    if (u?.kind === 'token') return { ...u, uid };
    const isGolden = goldenSet ? goldenSet.has(u.chessId) : false;
    return battleUnit(u, uid, { golden: isGolden, defaultPotential, defaultCultivate });
  });
  let computedBonds = bonds && typeof bonds === 'object' ? { ...bonds } : {};
  if ((!bonds || !Object.keys(bonds).length) && typeof computeBondsFn === 'function' && gd) {
    const board = new Map(specUnits.map((u) => [`${u.row},${u.col}`, {
      kind: 'chess',
      id: u.chessId,
      items: u.items || [],
      ...(Array.isArray(u.grantedBonds) && u.grantedBonds.length ? { grantedBonds: u.grantedBonds } : null),
    }]));
    computedBonds = computeBondsFn(gd, { board, hand: [], layers: {}, m: { rules: rules || {} } });
  }
  const cleanDev = {};
  for (const [k, v] of Object.entries(deviceOverrides || {})) if (typeof v === 'boolean') cleanDev[k] = v;
  const entry = {
    playerId,
    name: name || playerId,
    side,
    colOffset,
    rowOffset,
    units: specUnits,
    bonds: computedBonds,
    bandId: bandId || null,
    playerEffects: Array.isArray(playerEffects) ? playerEffects.map((e) => ({ ...e })) : [],
    ...(Object.keys(cleanDev).length ? { deviceOverrides: cleanDev } : null),
    ...(bandProgress ? { bandProgress } : null),
    ...(Number(feverCarry) > 0 ? { feverCarry: Number(feverCarry) } : null),
    ...(Number.isFinite(Number(lpForBoss)) && Number(lpForBoss) > 0 ? { lpForBoss: Math.trunc(Number(lpForBoss)) } : null),
  };
  return { entry, nextUid };
}

/**
 * Assemble a complete, real-match BattleSpec supporting Normal, Unite (editable Left/Right helper boards),
 * Boss / Hidden Core (Boss Pool scaling + CC Risk thresholds + morphPairing + lpForBoss),
 * 8-player Grand Alliance (roomScale=2, 5+ helper relay config), and One For All (unified bandId across seats).
 */
export function assembleRealMatchSpec({
  buildBattleSpecFn,
  gd = null,
  computeBondsFn = null,
  bossPoolHpFn = null,
  bossRiskConfigFn = null,
  initialRiskViewFn = null,
  battleId = 'sb_battle',
  fieldId = 'sandbox',
  kind = 'normal',
  modeId = 'mode_multi_abyss',
  round = 1,
  seed = 1,
  stageId = 'act1autochess_m01',
  bossId = null,
  waveId = null,
  spawns = [],
  routes = [],
  enemyOverrides = {},
  timeLimit = null,
  rules = null,
  me = {},
  unite = null,
  bossOpts = null,
  grandAlliance = null,
  oneForAll = null,
  morphPairing = null,
  defaultPotential = SANDBOX_POTENTIAL_DEFAULT,
  defaultCultivate = SANDBOX_CULTIVATE_DEFAULT,
  goldenSet = null,
} = {}) {
  const normRules = normalizeRules(rules);
  const sharedBandId = oneForAll?.enabled && (oneForAll.bandId || me.bandId)
    ? (oneForAll.bandId || me.bandId)
    : null;
  const effKind = kind === 'unite' || kind === 'boss' || kind === 'hidden' ? kind : 'normal';
  const isBoss = BOSS_KINDS.has(effKind);
  const seatsCount = grandAlliance?.enabled ? Math.max(8, Number(grandAlliance.seats) || 8) : (bossOpts?.seats || 4);
  const aliveCount = bossOpts?.aliveCount ?? (grandAlliance?.enabled ? seatsCount : 4);

  const players = [];
  let uidCursor = 1;

  if (effKind === 'unite') {
    const helperCount = Math.max(1, Math.min(2, Math.trunc(Number(unite?.helperCount) || ((unite?.rightUnits?.length || unite?.leftUnits?.length) ? 2 : 1))));
    const mainAsRight = helperCount > 1;
    const leftUnits = unite?.leftUnits?.length ? unite.leftUnits : (mainAsRight ? [] : (me.units || []));
    const rightUnits = mainAsRight ? (me.units || []) : (unite?.rightUnits || []);

    if (helperCount === 1) {
      const built = buildPlayerEntry({
        playerId: me.playerId || 'sandbox',
        name: me.name || 'Sandbox',
        side: 'L',
        colOffset: 0,
        units: me.units || [],
        goldenSet,
        bandId: sharedBandId || me.bandId,
        bandProgress: me.bandProgress,
        playerEffects: me.playerEffects,
        deviceOverrides: me.deviceOverrides,
        feverCarry: unite?.feverCarry ?? me.feverCarry ?? 0,
        bonds: me.bonds,
        computeBondsFn,
        gd,
        rules: normRules,
        defaultPotential,
        defaultCultivate,
        uidStart: uidCursor,
      });
      players.push(built.entry);
      uidCursor = built.nextUid;
    } else {
      // Unite 2-helper convention (server/match/unite.js): first helper (Right) has colOffset 8, second (Left) colOffset 0
      const rightBuilt = buildPlayerEntry({
        playerId: mainAsRight ? (me.playerId || 'sandbox') : 'helper_r',
        name: mainAsRight ? (me.name || 'Right Helper') : 'Right Helper',
        side: 'L',
        colOffset: 8,
        units: rightUnits,
        goldenSet,
        bandId: sharedBandId || unite?.rightBandId || me.bandId,
        bandProgress: mainAsRight ? me.bandProgress : null,
        playerEffects: mainAsRight ? me.playerEffects : (unite?.rightEffects || []),
        deviceOverrides: mainAsRight ? me.deviceOverrides : (unite?.rightDeviceOverrides || {}),
        feverCarry: unite?.rightFeverCarry ?? unite?.feverCarry ?? me.feverCarry ?? 0,
        bonds: mainAsRight ? me.bonds : unite?.rightBonds,
        computeBondsFn,
        gd,
        rules: normRules,
        defaultPotential,
        defaultCultivate,
        uidStart: uidCursor,
      });
      uidCursor = rightBuilt.nextUid;
      const leftBuilt = buildPlayerEntry({
        playerId: mainAsRight ? 'helper_l' : (me.playerId || 'sandbox'),
        name: mainAsRight ? 'Left Helper' : (me.name || 'Left Helper'),
        side: 'L',
        colOffset: 0,
        units: leftUnits,
        goldenSet,
        bandId: sharedBandId || unite?.leftBandId || me.bandId,
        bandProgress: !mainAsRight ? me.bandProgress : null,
        playerEffects: !mainAsRight ? me.playerEffects : (unite?.leftEffects || []),
        deviceOverrides: !mainAsRight ? me.deviceOverrides : (unite?.leftDeviceOverrides || {}),
        feverCarry: unite?.leftFeverCarry ?? unite?.feverCarry ?? 0,
        bonds: !mainAsRight ? me.bonds : unite?.leftBonds,
        computeBondsFn,
        gd,
        rules: normRules,
        defaultPotential,
        defaultCultivate,
        uidStart: uidCursor,
      });
      uidCursor = leftBuilt.nextUid;
      players.push(rightBuilt.entry, leftBuilt.entry);
    }
  } else {
    const mainBuilt = buildPlayerEntry({
      playerId: me.playerId || 'sandbox',
      name: me.name || 'Sandbox',
      side: 'L',
      colOffset: 0,
      units: me.units || [],
      goldenSet,
      bandId: sharedBandId || me.bandId,
      bandProgress: me.bandProgress,
      playerEffects: me.playerEffects,
      deviceOverrides: me.deviceOverrides,
      feverCarry: me.feverCarry ?? 0,
      lpForBoss: isBoss ? (bossOpts?.lpForBoss ?? me.lpForBoss ?? 40) : null,
      bonds: me.bonds,
      computeBondsFn,
      gd,
      rules: normRules,
      defaultPotential,
      defaultCultivate,
      uidStart: uidCursor,
    });
    uidCursor = mainBuilt.nextUid;
    players.push(mainBuilt.entry);

    if (isBoss && Array.isArray(bossOpts?.partnerUnits) && bossOpts.partnerUnits.length) {
      const partnerBuilt = buildPlayerEntry({
        playerId: 'partner_r',
        name: 'Partner',
        side: 'R',
        colOffset: 8,
        units: bossOpts.partnerUnits,
        goldenSet,
        bandId: sharedBandId || bossOpts.partnerBandId || me.bandId,
        playerEffects: bossOpts.partnerEffects || [],
        lpForBoss: bossOpts?.lpForBoss ?? me.lpForBoss ?? 40,
        bonds: bossOpts.partnerBonds || null,
        computeBondsFn,
        gd,
        rules: normRules,
        defaultPotential,
        defaultCultivate,
        uidStart: uidCursor,
      });
      uidCursor = partnerBuilt.nextUid;
      players.push(partnerBuilt.entry);
    }
  }

  let boss = null;
  if (isBoss) {
    boss = computeSandboxBossPool({
      bossId: bossId || (effKind === 'hidden' ? 'boss_8' : 'boss_1'),
      modeId,
      aliveCount,
      seats: seatsCount,
      rules: normRules,
      ccPatriotSkipped: !!bossOpts?.ccPatriotSkipped,
      gd,
      bossPoolHpFn,
      bossRiskConfigFn,
      initialRiskViewFn,
      customPoolMax: bossOpts?.poolMax,
      customPoolHp: bossOpts?.poolHp,
    });
  }

  const rect = effKind === 'unite'
    ? { ...GEO.UNITE_RECT }
    : isBoss
      ? { ...GEO.BOSS_RECT }
      : { ...GEO.NORMAL_RECT };

  const enemyScale = gd && typeof gd.enemyScale === 'function' ? gd.enemyScale(round) : null;
  const dp = gd?.dp || { dpInit: 10, dpPerSec: 1, dpMax: 99 };
  const flags = {
    verify: false,
    layerGainsEnabled: effKind === 'normal',
    ...dp,
    ...(enemyScale ? { enemyScale } : null),
    rules: normRules,
    modeId,
    round,
    ...(bossOpts?.ccPatriotSkipped ? { ccPatriotSkipped: true } : null),
    ...(boss?.risk ? { bossRisk: boss.risk } : null),
    ...(grandAlliance?.enabled ? { grandAlliance: true, seats: seatsCount, relayRound: grandAlliance.relayRound ?? 1, helperCount: grandAlliance.helpers ?? 5 } : null),
    ...(oneForAll?.enabled ? { oneForAll: true, bandId: sharedBandId } : null),
  };

  const specInput = {
    battleId,
    fieldId,
    kind: effKind,
    seed: (Number(seed) >>> 0) || 1,
    modeId,
    round,
    stageId,
    rect,
    timeLimit: isBoss ? null : timeLimit,
    players,
    spawns,
    routes,
    flags,
    enemyOverrides: enemyOverrides || {},
    waveId: waveId ?? null,
    bossId: isBoss ? bossId : null,
    content: 'full',
    boss: boss ? { poolHp: boss.poolHp, poolMax: boss.poolMax } : null,
    ...(morphPairing === 'plus' || normRules.isoPlus === 'plusplus' ? { morphPairing: 'plus' } : null),
  };

  const built = typeof buildBattleSpecFn === 'function' ? buildBattleSpecFn(specInput) : specInput;
  if (boss?.risk && built.boss) built.boss.risk = boss.risk;
  return built;
}

/**
 * Create a tick/time driver feeding pre-simulated sibling Boss Pool keyframes (`{ t, tick, hp, targetAcked, siblingCum, risk }`)
 * into Sandbox's runner.onPool({ hp, acked, risk }) so LocalBossPool mirrors cross-field damage & Risk transitions.
 */
export function createSiblingPoolDriver(poolFrames = [], targetFieldId = 'sandbox', onPool = null) {
  const frames = Array.isArray(poolFrames) ? poolFrames : [];
  if (!frames.length || typeof onPool !== 'function') {
    return { syncAt() {}, reset() {} };
  }
  let idx = 0;
  let lastEmit = '';
  const syncAt = (timeSec, localCum = null) => {
    const t = Number(timeSec) || 0;
    while (idx + 1 < frames.length && frames[idx + 1].t <= t + 1e-6) idx++;
    const f = frames[idx];
    if (!f) return;
    const siblingCum = Number(f.siblingCum) || 0;
    const max = Number(f.max) || 1;
    const usedTarget = Number.isFinite(localCum) ? localCum : (Number(f.targetAcked) || 0);
    const hp = Number.isFinite(localCum)
      ? Math.max(0, Math.round(max - siblingCum - usedTarget))
      : Math.max(0, Math.round(Number(f.hp) || 0));
    const key = `${idx}|${hp}|${usedTarget}`;
    if (key === lastEmit) return;
    lastEmit = key;
    onPool({
      hp,
      max,
      acked: { [targetFieldId]: Math.round(usedTarget) },
      ...(f.risk ? { risk: f.risk } : null),
    });
  };
  return {
    syncAt,
    reset() {
      idx = 0;
      lastEmit = '';
    },
  };
}
