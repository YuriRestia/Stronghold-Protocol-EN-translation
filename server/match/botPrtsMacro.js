// server/match/botPrtsMacro.js — Macro strategy for PRTS: DIY roster, Band draft, card draft,
// public-state co-op deconfliction, Damazti/focus procurement plan, and dynamic Shop L6 leveling.
// Pure ESM (browser Worker safe): relative imports only, seeded m.rngBots() only, plain JSON state on ps.botStrategyState.

import {
  bondPlan,
  bountyKillChance,
  diyOpensAt,
  engineFor,
} from './bot.js';
import { planOf } from './aiPlan.js';

export const PRTS_DIY_CHOICES = Object.freeze({
  t5a: Object.freeze({ charId: 'char_4182_oblvns', skillIndex: 2, uniEquipId: 'uniequip_002_oblvns' }),
  t5b: Object.freeze({ charId: 'char_1050_chen3', skillIndex: 2, uniEquipId: 'uniequip_002_chen3' }),
  t6a: Object.freeze({ charId: 'char_4152_morphs', skillIndex: 2, uniEquipId: 'uniequip_002_morphs' }),
  t6b: Object.freeze({ charId: 'char_1035_wisdel', skillIndex: 2, uniEquipId: 'uniequip_002_wisdel' }),
});

export const PRTS_DIY_PICKS = Object.freeze({
  chess_char_5_diy1_a: PRTS_DIY_CHOICES.t5a,
  chess_char_5_diy2_a: PRTS_DIY_CHOICES.t5b,
  chess_char_6_diy1_a: PRTS_DIY_CHOICES.t6a,
  chess_char_6_diy2_a: PRTS_DIY_CHOICES.t6b,
});

const TEAM_MEDIC_BAND = 'band_amedic';
const TEAM_ANCHOR_BAND = 'band_sarkazb';
const KJERAG_BOND = 'kjeragShip';
const PAGER_BAND = 'band_jesica';

const COOP_BAND_SCORE = Object.freeze({
  band_damaztic: 100,
  band_mlyss: 96,
  band_justin: 94,
  band_jesica: 90,
  band_bldsk: 84,
  band_duyaoy: 82,
  band_emperor: 80,
  band_amiya: 78,
  band_lisa: 77,
  band_paganini: 76,
  band_clementia: 75,
  band_chiave: 73,
  band_narant: 72,
  band_sarkazb: 70,
  band_pepe: 68,
  band_mlynar: 66,
  band_cannot: 64,
  band_cathy: 62,
});

const SOLO_BAND_SCORE = Object.freeze({
  band_mlyss: 95,
  band_damaztic: 93,
  band_justin: 90,
  band_bldsk: 86,
  band_amiya: 84,
  band_sarkazb: 82,
  band_cannot: 78,
  band_jesica: 76,
  band_emperor: 74,
  band_duyaoy: 72,
  band_lisa: 71,
});

const ADDON_ENGINE_ORDER = Object.freeze([
  'skillfulShip',
  'arcaneShip',
  'swiftShip',
  'preciShip',
  'raidShip',
  'miraShip',
  'visiShip',
  'investShip',
  'indomShip',
]);

const BOND_ITEM_BY_BOND = Object.freeze({
  victoriaShip: 'chess_item_1_01_e_a',
  steadShip: 'chess_item_1_02_e_a',
  indomShip: 'chess_item_2_01_e_a',
  sargonShip: 'chess_item_2_04_e_a',
  siracusaShip: 'chess_item_3_01_e_a',
  preciShip: 'chess_item_3_02_e_a',
  yanShip: 'chess_item_3_04_e_a',
  swiftShip: 'chess_item_3_05_e_a',
  egirShip: 'chess_item_3_07_e_a',
  arcaneShip: 'chess_item_3_08_e_a',
  raidShip: 'chess_item_3_11_e_a',
  kazimierzShip: 'chess_item_4_07_e_a',
  lateranoShip: 'chess_item_4_08_e_a',
  kjeragShip: 'chess_item_5_02_e_a',
});

export const PRTS_STACK_ITEMS = Object.freeze([
  'chess_item_1_04_e_a',
  'chess_item_2_06_e_a',
  'chess_item_4_01_e_a',
]);

export const PRTS_COIN_ITEMS = Object.freeze([
  'chess_item_2_07_e_a',
  'chess_item_3_12_e_a',
]);

export const PRTS_EARLY_DOLL = 'chess_item_2_05_e_a';
export const PRTS_MORPH_ITEM = 'chess_item_6_09_e_a';

export const PRTS_LEVEL_TARGET = Object.freeze([
  1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6,
]);

export function tryAction(fn) {
  try {
    const r = fn();
    return !!(r && r.ok);
  } catch {
    return false;
  }
}

export function gdOf(m, ps) {
  return ps?.gd || m.gd;
}

export function prtsState(ps) {
  if (!ps.botStrategyState || typeof ps.botStrategyState !== 'object') {
    ps.botStrategyState = {};
  }
  if (!ps.botStrategyState.prts || typeof ps.botStrategyState.prts !== 'object') {
    ps.botStrategyState.prts = {};
  }
  return ps.botStrategyState.prts;
}

export function isBondBlocked(m, gd, bondId) {
  if (!bondId || gd.modeInactiveBonds?.has(bondId)) return true;
  const drawn = m?.disabledBonds;
  if (!drawn) return false;
  if (drawn instanceof Set) return drawn.has(bondId);
  return Array.isArray(drawn) && drawn.includes(bondId);
}

export function isHealerRec(c) {
  return !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
}

export function topBondThreshold(gd, bondId) {
  const th = gd.bond(bondId)?.thresholds;
  return Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;
}

export function poolReachCount(m, gd, bondId, ownedBases = null, maxTier = 6) {
  let count = 0;
  for (const [id, entry] of m.pool?.entries || []) {
    if (!(entry.left > 0) || entry.tier > maxTier) continue;
    const base = gd.baseIdOf(id);
    if (ownedBases?.has(base)) continue;
    const rec = gd.chess(id);
    if ((rec?.bonds || []).includes(bondId)) count++;
  }
  return count;
}

function ownedBandSummary(m, ps) {
  const gd = gdOf(m, ps);
  const counts = new Map();
  const bases = new Set();
  for (const piece of ps.allChess()) {
    const base = gd.baseIdOf(piece.id);
    if (bases.has(base)) continue;
    bases.add(base);
    const rec = gd.chess(piece.id);
    for (const bondId of rec?.bonds || []) {
      counts.set(bondId, (counts.get(bondId) || 0) + 1);
    }
  }
  return { counts, bases };
}

function bandEffectId(gd, id) {
  return gd.band(id)?.effectRef ?? id;
}

function bandTakenByOther(m, ps, bandId) {
  if (typeof m.bandTaken === 'function' && m.bandTaken(bandId, ps.playerId)) return true;
  return (m.order || []).some((mate) => mate && mate !== ps && mate.bandId === bandId);
}

function collectPublicTeammateClaims(m, ps, gd) {
  const claimed = new Set();
  if (!ps || m.isSolo) return claimed;
  const ownBandBonds = new Set(gd.bandBondIds(ps.bandId));
  const mates = typeof m.alivePlayers === 'function' ? m.alivePlayers() : (m.order || []);
  for (const mate of mates) {
    if (!mate || mate === ps || mate.alive === false) continue;
    for (const bondId of gd.bandBondIds(mate.bandId)) {
      if (gd.bond(bondId)?.isCore && !isBondBlocked(m, gd, bondId) && !ownBandBonds.has(bondId)) {
        claimed.add(bondId);
      }
    }
    for (const bondId of gd.bondIds) {
      const bond = gd.bond(bondId);
      if (!bond?.isCore || isBondBlocked(m, gd, bondId) || ownBandBonds.has(bondId)) continue;
      const stripCount = mate.bonds?.[bondId]?.count || 0;
      const stripActive = !!mate.bonds?.[bondId]?.active;
      if (stripCount >= 2 || stripActive) {
        claimed.add(bondId);
        continue;
      }
      if (mate.board instanceof Map && mate.board.size > 0) {
        const mateBases = new Set();
        for (const piece of mate.board.values()) {
          if (piece?.kind !== 'chess') continue;
          const base = gd.baseIdOf(piece.id);
          if (mateBases.has(base)) continue;
          const rec = gd.chess(piece.id);
          if ((rec?.bonds || []).includes(bondId)) mateBases.add(base);
        }
        if (mateBases.size >= 2) claimed.add(bondId);
      }
    }
  }
  return claimed;
}

/**
 * PRTS Band draft picker: deterministic 1 m.rngBots() draw, public-state teammate deconfliction,
 * guaranteed Touch (band_amedic) in co-op, departed-seat handling, and data-backed rankings.
 */
export function pickPrtsBand(m, ps) {
  const gd = gdOf(m, ps);
  const ids = gd.bandIds();
  const jitter = m.rngBots() * 1e-4;
  if (!ids.length) return gd.defaultBandId;

  const isValidBand = (id) => {
    if (bandTakenByOther(m, ps, id)) return false;
    return !gd.bandBondIds(id).some((b) => isBondBlocked(m, gd, b));
  };
  const validIds = ids.filter(isValidBand);
  const candidates = validIds.length ? validIds : ids.filter((id) => !bandTakenByOther(m, ps, id));
  if (!candidates.length) return gd.defaultBandId;

  const isDeparted = !m.isSolo && ps.alive === false;
  if (isDeparted) {
    const medic = candidates.find((id) => bandEffectId(gd, id) === TEAM_MEDIC_BAND);
    if (medic) return medic;
    return candidates.find((id) => bandEffectId(gd, id) !== TEAM_ANCHOR_BAND) ?? candidates[0];
  }

  if (!m.isSolo) {
    const order = m.order || [];
    const mates = order.filter((p) => p && p !== ps);
    const pickedMates = mates.filter((p) => !!p.bandId);
    const unpickedMates = mates.filter((p) => !p.bandId);
    const hasDepartedUnpicked = unpickedMates.some((p) => p.alive === false);
    const someoneHasMedic = pickedMates.some((p) => bandEffectId(gd, p.bandId) === TEAM_MEDIC_BAND);
    const medicBand = candidates.find((id) => bandEffectId(gd, id) === TEAM_MEDIC_BAND);
    if (medicBand && !someoneHasMedic && !hasDepartedUnpicked
      && (pickedMates.length >= 1 || unpickedMates.length <= 1)) {
      return medicBand;
    }

    const claimedBonds = new Set(pickedMates.flatMap((p) => gd.bandBondIds(p.bandId)));
    let bestId = candidates[0];
    let bestScore = -Infinity;
    for (let idx = 0; idx < candidates.length; idx++) {
      const id = candidates[idx];
      const effect = bandEffectId(gd, id);
      const desc = String(gd.band(id)?.desc || '');
      let score = COOP_BAND_SCORE[effect] ?? COOP_BAND_SCORE[id] ?? (50 + Math.max(0, gd.startLp(id) - 20) * 0.5);
      for (const b of gd.bandBondIds(id)) {
        if (claimedBonds.has(b)) score -= 50;
        const reach = poolReachCount(m, gd, b, null, 6);
        if (reach < topBondThreshold(gd, b)) score -= 50;
      }
      if (/队友遭遇/.test(desc)) score -= 60;
      if (/暂存/.test(desc) || effect === 'band_yu') score -= 80;
      score += jitter * (idx + 1);
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    return bestId;
  }

  // Solo ABYSS: Kjerag Jessica when reachable, else data-backed solo band ranking.
  if (m.difficulty === 'ABYSS' && !isBondBlocked(m, gd, KJERAG_BOND)) {
    const jessica = candidates.find((id) => bandEffectId(gd, id) === PAGER_BAND);
    if (jessica && poolReachCount(m, gd, KJERAG_BOND, null, 6) >= topBondThreshold(gd, KJERAG_BOND)) {
      return jessica;
    }
  }

  let bestId = candidates[0];
  let bestScore = -Infinity;
  for (let idx = 0; idx < candidates.length; idx++) {
    const id = candidates[idx];
    const effect = bandEffectId(gd, id);
    const desc = String(gd.band(id)?.desc || '');
    let score = SOLO_BAND_SCORE[effect] ?? SOLO_BAND_SCORE[id] ?? (50 + Math.max(0, gd.startLp(id) - 20) * 0.6);
    if (/暂存/.test(desc) || effect === 'band_yu') score -= 80;
    score += jitter * (idx + 1);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

function bondList(str) {
  return String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * PRTS SP_DRAFT & Pointing Stick card picker: prioritizes Damazti Isomorph, Projection/Mimicry/Pager,
 * focus bond layer boosts, safe co-op bounties (preserving Unite perfects), and expected-value solo bounties.
 */
export function pickPrtsCard(m, ps, cards, available) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const plan = bondPlan(m, ps);
  const focus = st.focus || plan.focus;
  const second = st.second || plan.second;
  const mateClaims = collectPublicTeammateClaims(m, ps, gd);
  const ownEffect = bandEffectId(gd, ps.bandId);
  const holdsMorph = ps.allChess().some((c) => (c.items || []).some((it) => gd.item(it.id)?.canGiveBond))
    || [...ps.hand, ...(ps.temp || [])].some((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);

  let best = available[0];
  let bestScore = -Infinity;

  for (const idx of available) {
    const card = cards[idx];
    if (!card) continue;
    let s = 0;

    if (card.kind === 'item') {
      const rec = gd.item(card.id);
      const effKey = rec?.buffs?.[0]?.key || '';
      if (!rec) {
        s = -10;
      } else if (rec.canGiveBond) {
        s = 60;
      } else if (effKey === 'use_equip_upgrade_char' || effKey === 'equip_round_start_upgrade_char') {
        s = 40;
      } else if (effKey === 'use_equip_reward_char_chess') {
        s = 30;
      } else if (effKey === 'use_equip_reward_special_goods_char_chess') {
        s = 26;
      } else if (rec.giveBondId && rec.giveBondId === focus && (holdsMorph || ownEffect === 'band_damaztic' || focus === 'yanShip')) {
        s = 26;
      } else {
        const usable = rec.itemType !== 'MAGIC' || m.registry?.has('item:' + card.id) || true;
        s = usable ? 10 + (card.tier || rec.tier || 1) * 5 : -10;
      }
    } else if (card.kind === 'tactic') {
      const eff = gd.effect(card.id);
      const buffs = Array.isArray(eff?.buffs) ? eff.buffs.filter(Boolean) : [];
      s = 10;
      for (const b of buffs) {
        const bb = b.bb || {};
        const bs = b.bbStr || {};
        const count = Number.isFinite(bb.count) ? bb.count : 1;
        switch (b.key) {
          case 'global_special_choice_bond_addlayer': {
            let weight = 0.2;
            for (const bid of bondList(bs.bond_list)) {
              if (bid === focus) weight = Math.max(weight, 3.0);
              else if (bid === second || ps.bonds?.[bid]?.active) weight = Math.max(weight, 2.0);
              else if (mateClaims.has(bid)) weight = Math.max(weight, 1.5);
            }
            s = Math.max(s, 8 + weight * count * 1.4);
            break;
          }
          case 'single_special_choice_gloden_char_chess':
            s = Math.max(s, 26);
            break;
          case 'global_special_choice_gain_equip':
            s = Math.max(s, 20);
            break;
          case 'single_special_choice_gain_bond_chess': {
            const rel = bs.bond === focus ? 1.4 : bs.bond === second ? 1.0 : 0.4;
            s = Math.max(s, 6 + rel * 10);
            break;
          }
          case 'global_special_choice_gain_coin':
            s = Math.max(s, 8 + count * 1.5);
            break;
          case 'global_special_choice_prep_finish_bench_at_most':
            s = Math.min(s, 2);
            break;
          default:
            break;
        }
      }
      if (card.team) s += 6;
    } else if (card.kind === 'bounty') {
      const p = bountyKillChance(m, ps, card);
      const enemy = gd.enemy(card.enemyKey);
      const hp = (Number(enemy?.stats?.maxHp) || 1000) * Math.max(1, Number(card.count) || 1);
      if (!m.isSolo) {
        if (p >= 0.72) {
          s = 100 + (card.coin || 0) * 3 - hp / 25000;
        } else {
          s = p * 40 - hp / 1500;
        }
      } else {
        const n = Math.max(1, card.count || 1);
        const battles = Math.max(1, Math.min(3, card.rounds || 1));
        const lpCost = 2 + 20 / Math.max(1, ps.lp);
        const coin = Math.max(0, card.coin || 0);
        const gain = card.payout === 'perfect' ? (p ** n) * coin : p * n * coin;
        s = battles * (gain - (1 - p) * n * lpCost);
      }
    }

    s += m.rngBots() * 0.05;
    if (s > bestScore) {
      bestScore = s;
      best = idx;
    }
  }

  return best;
}

/**
 * Compute and write PRTS's round focus/second/buy/keep/items plan into ps.botStrategyState.prts and ps._botSelf
 * so legacy's context() and aiPlan helpers honor PRTS's macro direction.
 */
export function buildPrtsRoundPlan(m, ps) {
  if (!ps?.isBot || ps.autoplay) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const owned = ownedBandSummary(m, ps);
  const mateClaims = collectPublicTeammateClaims(m, ps, gd);
  const ownEffect = bandEffectId(gd, ps.bandId);

  const ext = m.externalAI?.planFor(ps) ?? null;
  const bandCore = gd.bandBondIds(ps.bandId).find((id) => gd.bond(id)?.isCore && !isBondBlocked(m, gd, id)) ?? null;
  const soloKjerag = m.isSolo && m.difficulty === 'ABYSS' && ownEffect === PAGER_BAND && !isBondBlocked(m, gd, KJERAG_BOND)
    && ((owned.counts.get(KJERAG_BOND) || 0) + poolReachCount(m, gd, KJERAG_BOND, owned.bases, 6)) >= topBondThreshold(gd, KJERAG_BOND);

  let focus = bandCore ?? (soloKjerag ? KJERAG_BOND : null);
  if (!focus) {
    const prevFocus = st.focus ?? null;
    let bestFocusScore = -Infinity;
    for (const id of gd.bondIds) {
      const bond = gd.bond(id);
      if (!bond?.isCore || isBondBlocked(m, gd, id)) continue;
      const ownedCount = owned.counts.get(id) || 0;
      const reach = poolReachCount(m, gd, id, owned.bases, Math.min(6, ps.shop.level + 2));
      const layers = ps.layers?.[id] || 0;
      const lockBonus = id === prevFocus ? (ownedCount >= 3 ? 22 : 8) : 0;
      const diySynergy = id === 'yanShip' || id === 'victoriaShip' ? 4 : 0;
      const conflictPenalty = mateClaims.has(id) ? 38 : 0;
      const score = ownedCount * 12 + Math.min(6, reach) * 1.5 + Math.min(12, layers / 8)
        + lockBonus + diySynergy - conflictPenalty;
      if (score > bestFocusScore) {
        bestFocusScore = score;
        focus = id;
      }
    }
  }

  let second = null;
  let bestSecondScore = 0;
  for (const id of ADDON_ENGINE_ORDER) {
    if (id === focus || isBondBlocked(m, gd, id)) continue;
    const bond = gd.bond(id);
    if (!bond) continue;
    const ownedCount = owned.counts.get(id) || 0;
    const layers = ps.layers?.[id] || 0;
    const score = ownedCount * 10 + Math.min(8, layers / 15) + (ownedCount > 0 ? 4 : 0);
    if (score > bestSecondScore) {
      bestSecondScore = score;
      second = id;
    }
  }
  if (!second) {
    for (const id of gd.bondIds) {
      if (id === focus || isBondBlocked(m, gd, id)) continue;
      const bond = gd.bond(id);
      if (!bond || bond.isCore || bond.thresholdTemplate === 'count_threshold_downward') continue;
      const ownedCount = owned.counts.get(id) || 0;
      if (ownedCount > 0) {
        second = id;
        break;
      }
    }
  }

  st.focus = focus;
  st.second = second;
  st.round = m.round;
  ps._botFocusId = focus;

  // Build advisor-shaped plan for ps._botSelf respecting aiPlan schema bounds.
  const bonds = [];
  if (focus) bonds.push(Object.freeze({ id: focus, priority: 5 }));
  const focusOwned = focus ? (owned.counts.get(focus) || 0) : 0;
  if (second && m.round >= 5 && focusOwned >= 3) {
    bonds.push(Object.freeze({ id: second, priority: 2 }));
  }

  const buySet = new Set();
  const keepSet = new Set();
  const ownedPieces = ps.allChess();

  const ownsEliteOf = (base) => ownedPieces.some((q) => gd.baseIdOf(q.id) === base && gd.isGolden(q.id));

  if (ps.diyStock?.entries?.size) {
    for (const [id, entry] of ps.diyStock.entries) {
      if (entry.left > 0 && !ownsEliteOf(id)) buySet.add(id);
    }
  }

  const diySlots = new Set(Object.keys(ps.diy || {}));
  for (const piece of ownedPieces) {
    const base = gd.baseIdOf(piece.id);
    const rec = gd.chess(piece.id);
    if (diySlots.has(base)) keepSet.add(piece.id);
    else if (gd.isGolden(piece.id) && focus && (rec?.bonds || []).includes(focus)) keepSet.add(piece.id);
  }

  // Keep our strongest healer from R6 onward when no Touch team medic exists in co-op.
  const needHealerKeep = !m.isSolo && m.round >= 6 && !(typeof m.teamMedicGranted === 'function' && m.teamMedicGranted());
  if (needHealerKeep) {
    const healers = ownedPieces
      .filter((q) => isHealerRec(gd.chess(q.id)))
      .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
        || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
        || a.uid - b.uid);
    if (healers[0]) keepSet.add(healers[0].id);
  }

  if (focus && m.round < gd.bossRound) {
    let addedEngines = 0;
    for (const [id, entry] of m.pool?.entries || []) {
      if (addedEngines >= 6) break;
      if (!(entry.left > 0) || entry.tier > ps.shop.level) continue;
      const base = gd.baseIdOf(id);
      if (ownsEliteOf(base)) continue;
      const rec = gd.chess(id);
      if (rec && engineFor(m, rec, focus)) {
        buySet.add(base);
        addedEngines++;
      }
    }
  }

  const itemsBuy = [];
  if (m.round >= 5 && m.round < gd.bossRound) itemsBuy.push(PRTS_MORPH_ITEM);
  const factionItem = focus ? BOND_ITEM_BY_BOND[focus] : null;
  const hasMorphOrBridge = ownEffect === 'band_damaztic' || focus === 'yanShip'
    || [...ps.hand, ...(ps.temp || [])].some((p) => p?.kind === 'item' && gd.item(p.id)?.canGiveBond);
  if (factionItem && hasMorphOrBridge && m.round >= 5 && m.round < gd.bossRound) {
    itemsBuy.push(factionItem);
  }
  if (m.round >= 4 && m.round < gd.bossRound) {
    for (const id of [...PRTS_STACK_ITEMS, ...PRTS_COIN_ITEMS]) itemsBuy.push(id);
    if (gd.bossRound - m.round >= 5) itemsBuy.push(PRTS_EARLY_DOLL);
  }

  const buy = Object.freeze([...buySet].slice(0, 32));
  const keep = Object.freeze([...keepSet].slice(0, 32));
  const items = itemsBuy.length ? Object.freeze({ buy: Object.freeze([...new Set(itemsBuy)].slice(0, 8)) }) : undefined;

  if (!ext?.bonds?.length) {
    ps._botSelf = {
      round: m.round,
      plan: Object.freeze({
        ...(bonds.length ? { bonds: Object.freeze(bonds.slice(0, 8)) } : {}),
        ...(buy.length ? { buy } : {}),
        ...(keep.length ? { keep } : {}),
        ...(items ? { items } : {}),
      }),
    };
  }
  return ps._botSelf;
}

function fundsReserveOf(m, ps) {
  const gd = gdOf(m, ps);
  if (!gd.leftoverKeptBands?.includes(ps.bandId)) return 0;
  const band = gd.band(ps.bandId);
  const buff = Array.isArray(band?.buffs) ? band.buffs.find((b) => b?.key === 'coin_carry_over') : null;
  const cap = Number(buff?.bb?.capital);
  return Number.isFinite(cap) && cap > 0 ? cap : 5;
}

/**
 * PRTS dynamic leveling state machine: pushes Shop L5 at R10 (earlier on rich economy/DIY) and
 * unlocks Shop L6 from R11-R12 once board readiness and LP/economy checks are satisfied.
 */
export function prtsLevelUp(m, ps, { spare = false } = {}) {
  const gd = gdOf(m, ps);
  const ext = planOf(m, ps).economy;
  if (ext?.holdLevel && ps.shop.level >= ext.level) return;
  const reserve = fundsReserveOf(m, ps);

  for (let guard = 0; guard < 6; guard++) {
    if (ps.shop.level >= gd.maxShopLevel) return;
    if (ps.offers?.length) return;
    const price = Math.max(0, ps.shop.upgradePrice);
    if (ps.funds < price) return;

    if (price === 0) {
      if (!tryAction(() => ps.levelUp())) return;
      continue;
    }

    const r = m.round;
    const curLv = ps.shop.level;
    const nextLv = curLv + 1;
    const target = PRTS_LEVEL_TARGET[Math.min(PRTS_LEVEL_TARGET.length - 1, r)];
    const nextTarget = PRTS_LEVEL_TARGET[Math.min(PRTS_LEVEL_TARGET.length - 1, r + 1)];
    const ownedN = ps.allChess().length;
    const boardReady = ownedN >= (r <= 4 ? ps.deployCap : Math.min(ps.deployCap, 6));

    if (nextLv === 6) {
      let allowL6 = false;
      if (r < gd.bossRound && r >= 11 && ownedN >= 7 && (ps.lp >= 12 || !m.isSolo)) {
        if ((price <= 7 || ps.funds >= price + 4 + reserve)
          && (r >= 12 || ps.funds >= price + 5 + reserve)) {
          allowL6 = true;
        }
      } else if (r >= gd.bossRound && price <= 4 && ps.funds >= price + 4 + reserve) {
        allowL6 = true;
      }
      if (!allowL6) return;
    } else {
      let want = false;
      if (curLv < target && (boardReady || r >= 6)) want = true;
      if (!want && boardReady && curLv < nextTarget && diyOpensAt(ps, nextLv)) want = true;
      if (!want && boardReady && curLv < nextTarget && price <= 2 && ps.funds >= price + reserve) want = true;
      if (!want && spare && curLv < target + 1 && curLv < 5 && boardReady && ps.funds >= price + 2 + reserve) want = true;
      if (!want && curLv < 5 && ps.funds >= price + 14 + reserve) want = true;
      if (!want) return;
    }

    if (!tryAction(() => ps.levelUp())) return;
  }
}
