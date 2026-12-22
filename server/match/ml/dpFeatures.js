// (fork) rlbot #197: Decision-Point state/action features and record extractor.
// Pure ESM, browser-safe (no Node built-ins, no Math.exp/log/tanh, no Math.random).

import { freeSlot } from '../board.js';

export const DP_STATE_DIM = 32;
export const DP_SHOP_SLOTS = 5;
export const DP_HAND_SLOTS = 10;
export const DP_BOARD_SLOTS = 8;

export const DP_HEAD_SPECS = Object.freeze({
  buy: Object.freeze({ inputDim: DP_STATE_DIM + DP_SHOP_SLOTS * 10, outputDim: 7 }),      // 0=pass, 1..5=buy slot 0..4, 6=refresh
  spend: Object.freeze({ inputDim: DP_STATE_DIM + DP_SHOP_SLOTS * 10, outputDim: 7 }),    // 0=pass, 1..5=buy slot 0..4, 6=refresh
  sell: Object.freeze({ inputDim: DP_STATE_DIM + DP_HAND_SLOTS * 7, outputDim: 11 }),     // 0=pass, 1..10=sell hand 0..9
  level: Object.freeze({ inputDim: DP_STATE_DIM, outputDim: 2 }),                         // 0=pass, 1=levelUp
  freeze: Object.freeze({ inputDim: DP_STATE_DIM + 4, outputDim: 2 }),                    // 0=pass, 1=freeze
  equip: Object.freeze({ inputDim: DP_STATE_DIM + 6 + DP_BOARD_SLOTS * 6, outputDim: 10 }), // 0=pass, 1..8=equip unit 0..7, 9=destroy
  offer: Object.freeze({ inputDim: DP_STATE_DIM + 10, outputDim: 1 }),                    // pairwise candidate score
  card: Object.freeze({ inputDim: DP_STATE_DIM + 10, outputDim: 1 }),                     // pairwise candidate score
  band: Object.freeze({ inputDim: DP_STATE_DIM + 8, outputDim: 1 }),                      // pairwise candidate score
});

const getChess = (gd, id) => (typeof gd?.chess === 'function' ? gd.chess(id) : gd?.chess?.[id] ?? null);
const getItem = (gd, id) => (typeof gd?.item === 'function' ? gd.item(id) : gd?.items?.[id] ?? null);
const getBand = (gd, id) => (typeof gd?.band === 'function' ? gd.band(id) : gd?.bands?.[id] ?? null);
const isGoldenId = (gd, id) => (typeof gd?.isGolden === 'function' ? gd.isGolden(id) : !!getChess(gd, id)?.isGolden);
const baseIdOf = (gd, id) => (typeof gd?.baseIdOf === 'function' ? gd.baseIdOf(id) : (getChess(gd, id)?.baseId || id));
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Extract 32 shared state features from live Match + PlayerState.
 */
export function extractDpState(m, ps) {
  const gd = ps.gd || m.gd;
  const s = new Array(DP_STATE_DIM).fill(0);
  const all = ps.allChess ? ps.allChess() : [];
  const copies = new Map();
  let boardVal = 0;
  let elites = 0;
  let itemsHeld = 0;
  for (const p of all) {
    const b = baseIdOf(gd, p.id);
    if (!isGoldenId(gd, p.id)) copies.set(b, (copies.get(b) || 0) + 1);
    else elites++;
    boardVal += (gd.chessPrice?.(b) || 3) * (isGoldenId(gd, p.id) ? 3 : 1);
    itemsHeld += (p.items || []).length;
  }
  for (const h of ps.hand || []) if (h && h.kind === 'item') itemsHeld++;
  let pairs = 0;
  for (const cnt of copies.values()) if (cnt >= 2) pairs++;

  let topBondCount = 0;
  let topBondLayers = 0;
  let activeBonds = 0;
  for (const b of Object.values(ps.bonds || {})) {
    if (!b) continue;
    if (b.active) activeBonds++;
    if ((b.count || 0) > topBondCount) topBondCount = b.count || 0;
    if ((b.layers || 0) > topBondLayers) topBondLayers = b.layers || 0;
  }

  const prev = m.lastResults?.get?.(ps.playerId);
  const prevLeaks = prev ? (prev.leaked || []).filter((l) => l.counted !== false).length : 0;
  const bossRound = gd.bossRound || 14;
  const upPrice = Math.max(0, ps.shop?.upgradePrice ?? 0);
  const refPrice = ps.shop?.freeRefreshes > 0 ? 0 : (gd.refreshPrice ?? 1);

  s[0] = (m.round || 0) / 15;
  s[1] = (ps.lp || 0) / 45;
  s[2] = clamp((ps.funds || 0) / 20, 0, 3);
  s[3] = (ps.shop?.level || 1) / 6;
  s[4] = upPrice / 15;
  s[5] = refPrice / 2;
  s[6] = Math.min(5, ps.shop?.freeRefreshes || 0) / 5;
  s[7] = ps.shop?.frozen ? 1 : 0;
  s[8] = (ps.deployCount || 0) / 8;
  s[9] = (ps.deployCap || 8) / 8;
  s[10] = (ps.hand || []).filter(Boolean).length / 10;
  s[11] = freeSlot(ps.hand || []) >= 0 ? 1 : 0;
  s[12] = (ps.temp || []).length / 5;
  s[13] = clamp(boardVal / 60, 0, 3);
  s[14] = elites / 8;
  s[15] = itemsHeld / 12;
  s[16] = pairs / 4;
  s[17] = topBondCount / 9;
  s[18] = clamp(topBondLayers / 300, 0, 3);
  s[19] = activeBonds / 6;
  s[20] = m.isSolo ? 1 : 0;
  s[21] = m.round + 1 >= bossRound ? 1 : 0;
  s[22] = Math.min(10, prevLeaks) / 10;
  s[23] = prev && prevLeaks === 0 ? 1 : 0;
  s[24] = Math.min(10, ps.stats?.buys || 0) / 10;
  s[25] = Math.min(10, ps.round?.refreshes || 0) / 10;
  s[26] = Math.min(10, ps.stats?.sells || 0) / 10;
  s[27] = ps.funds >= upPrice && (ps.shop?.level || 1) < (gd.maxShopLevel || 6) ? 1 : 0;
  s[28] = ps.funds >= refPrice ? 1 : 0;
  s[29] = (ps.offers || []).length > 0 ? 1 : 0;
  s[30] = (gd.leftoverKeptBands || []).includes(ps.bandId) ? 1 : 0;
  s[31] = (ps.hand || []).some((p) => p && p.kind === 'chess') && (ps.deployCount || 0) < (ps.deployCap || 8) ? 1 : 0;
  return s;
}

export function extractBuyInput(m, ps, stateVec = extractDpState(m, ps)) {
  const gd = ps.gd || m.gd;
  const x = [...stateVec];
  const ownedCounts = new Map();
  const ownedBonds = new Set();
  for (const p of ps.allChess ? ps.allChess() : []) {
    const b = baseIdOf(gd, p.id);
    if (!isGoldenId(gd, p.id)) ownedCounts.set(b, (ownedCounts.get(b) || 0) + 1);
    for (const bd of getChess(gd, p.id)?.bonds || []) ownedBonds.add(bd);
  }
  const slots = ps.shop?.slots || [];
  for (let i = 0; i < DP_SHOP_SLOTS; i++) {
    const sl = slots[i];
    if (!sl || sl.sold) {
      x.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      continue;
    }
    const price = ps.priceOf ? ps.priceOf(sl) : 3;
    const isChess = sl.kind !== 'item' ? 1 : 0;
    const rec = isChess ? getChess(gd, sl.id) : getItem(gd, sl.id);
    const b = isChess ? baseIdOf(gd, sl.id) : sl.id;
    const copies = isChess ? (ownedCounts.get(b) || 0) : 0;
    const bondHit = isChess && (rec?.bonds || []).some((bd) => ownedBonds.has(bd)) ? 1 : 0;
    const merges = isChess && ps.completesChessMerge?.(sl.id) ? 1 : 0;
    const isDiy = isChess && rec?.isDiy ? 1 : 0;
    x.push(
      1, isChess, 1 - isChess, price / 6, price <= (ps.funds || 0) ? 1 : 0,
      (rec?.tier || 1) / 6, bondHit, Math.min(2, copies) / 2, merges, isDiy,
    );
  }
  return x;
}

export function extractSellInput(m, ps, stateVec = extractDpState(m, ps)) {
  const gd = ps.gd || m.gd;
  const x = [...stateVec];
  const copies = new Map();
  for (const p of ps.allChess ? ps.allChess() : []) {
    if (!isGoldenId(gd, p.id)) {
      const b = baseIdOf(gd, p.id);
      copies.set(b, (copies.get(b) || 0) + 1);
    }
  }
  const focus = ps._botFocus?.focus ?? null;
  const hand = ps.hand || [];
  for (let i = 0; i < DP_HAND_SLOTS; i++) {
    const p = hand[i];
    if (!p) {
      x.push(0, 0, 0, 0, 0, 0, 0);
      continue;
    }
    const isChess = p.kind === 'chess' ? 1 : 0;
    const rec = isChess ? getChess(gd, p.id) : null;
    const golden = isChess && isGoldenId(gd, p.id) ? 1 : 0;
    const b = isChess ? baseIdOf(gd, p.id) : p.id;
    const inFocus = isChess && focus && (rec?.bonds || []).includes(focus) ? 1 : 0;
    x.push(1, isChess, (rec?.tier || 1) / 6, golden, isChess ? Math.min(2, copies.get(b) || 0) / 2 : 0, inFocus, (p.items || []).length > 0 ? 1 : 0);
  }
  return x;
}

export function extractFreezeInput(m, ps, stateVec = extractDpState(m, ps)) {
  const gd = ps.gd || m.gd;
  let merges = 0;
  let unaffMerge = 0;
  let highTier = 0;
  let focusHits = 0;
  const focus = ps._botFocus?.focus ?? null;
  for (const sl of ps.shop?.slots || []) {
    if (!sl || sl.sold || sl.kind !== 'chess') continue;
    const mrg = ps.completesChessMerge?.(sl.id);
    if (mrg) {
      merges++;
      if ((ps.priceOf?.(sl) || 3) > (ps.funds || 0)) unaffMerge++;
    }
    if ((getChess(gd, sl.id)?.tier || 1) >= 5) highTier++;
    if (focus && (getChess(gd, sl.id)?.bonds || []).includes(focus)) focusHits++;
  }
  return [...stateVec, merges / 3, unaffMerge / 3, highTier / 3, focusHits / 3];
}

export function extractEquipInput(m, ps, item, stateVec = extractDpState(m, ps)) {
  const gd = ps.gd || m.gd;
  const x = [...stateVec];
  const ir = item ? getItem(gd, item.id) : null;
  x.push(
    item ? 1 : 0,
    (ir?.tier || 1) / 6,
    ir?.itemType === 'EQUIP' ? 1 : 0,
    ir?.itemType === 'MAGIC' ? 1 : 0,
    typeof ir?.kind === 'string' && ir.kind.startsWith('consume') ? 1 : 0,
    ir?.booster ? 1 : 0,
  );
  const units = [...(ps.board?.values() || [])].filter((u) => u && u.kind === 'chess').slice(0, DP_BOARD_SLOTS);
  for (let i = 0; i < DP_BOARD_SLOTS; i++) {
    const u = units[i];
    if (!u) {
      x.push(0, 0, 0, 0, 0, 0);
      continue;
    }
    const cr = getChess(gd, u.id);
    x.push(
      1, (cr?.tier || 1) / 6, isGoldenId(gd, u.id) ? 1 : 0,
      (u.items || []).length / 3, cr?.position === 'MELEE' ? 1 : 0, cr?.dmgType === 'heal' ? 1 : 0,
    );
  }
  return x;
}

export function extractOfferCandidate(stateVec, gd, slot) {
  if (!slot) return [...stateVec, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const isChess = slot.kind !== 'item' ? 1 : 0;
  const rec = isChess ? getChess(gd, slot.id) : getItem(gd, slot.id);
  return [
    ...stateVec,
    1, isChess, 1 - isChess, (rec?.tier || 1) / 6, isGoldenId(gd, slot.id) ? 1 : 0,
    rec?.dmgType === 'heal' ? 1 : 0, rec?.position === 'MELEE' ? 1 : 0,
    rec?.isDiy ? 1 : 0, slot.sold ? 0 : 1, (rec?.bonds || []).length / 4,
  ];
}

export function extractCardCandidate(stateVec, gd, card) {
  if (!card) return [...stateVec, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const enemy = card.enemyKey ? (typeof gd?.enemy === 'function' ? gd.enemy(card.enemyKey) : gd?.enemies?.[card.enemyKey]) : null;
  return [
    ...stateVec,
    card.kind === 'item' ? 1 : 0,
    card.kind === 'bounty' ? 1 : 0,
    card.kind === 'tactic' ? 1 : 0,
    (card.tier || 1) / 6,
    (card.coin || 0) / 10,
    Math.min(5, (enemy?.stats?.maxHp || 0) / 10000),
    card.team ? 1 : 0,
    (card.count || 1) / 5,
    (card.rounds || 1) / 3,
    card.payout === 'perfect' ? 1 : 0,
  ];
}

export function extractBandCandidate(stateVec, gd, bandId) {
  const b = getBand(gd, bandId);
  const bonds = gd?.bandBondIds?.(bandId) || b?.bondIds || [];
  const startLp = gd?.startLp?.(bandId) ?? b?.startLp ?? 30;
  return [
    ...stateVec,
    startLp / 45,
    bonds.length > 0 ? 1 : 0,
    bandId === 'band_cannot' ? 1 : 0,
    bandId === 'band_amedic' ? 1 : 0,
    bandId === 'band_sarkazb' ? 1 : 0,
    bandId === 'band_jesica' ? 1 : 0,
    /暂存/.test(String(b?.desc || '')) ? 1 : 0,
    /队友遭遇/.test(String(b?.desc || '')) ? 1 : 0,
  ];
}

/**
 * Offline extractor: reads a finished `.json.gz` match record and emits `{ buy: [], level: [], ... }`
 * advantage-weighted training examples `{ x, y, w }` per phase without re-simulating battles.
 */
export function extractDpRowsFromRecord(rec, gd) {
  const rows = { buy: [], sell: [], level: [], freeze: [], equip: [], offer: [], card: [], band: [], spend: [] };
  if (!rec || !Array.isArray(rec.actions)) return rows;
  const roundByR = new Map((rec.rounds || []).map((rr) => [rr.r, rr.seats || {}]));
  const seatMeta = new Map((rec.seats || []).map((s) => [s.seat, s]));
  const winBonus = rec.result?.victory ? 1.0 : -0.4 + 0.05 * (rec.result?.roundsPassed || 0);

  const openShop = new Map();
  const buysRound = new Map();
  const refRound = new Map();
  const sellsRound = new Map();
  const didInRound = new Map(); // `${seat}:${r}` -> Set('level'|'freeze'|'sell'|'equip')
  const seenSeatRounds = new Set();

  // Pre-compute net prep spend per (seat, r) so offline curFunds mirrors live prep funds
  const netSpend = new Map();
  for (const a of rec.actions) {
    const seat = a.s;
    const r = a.r || 1;
    if (!seat || r < 1) continue;
    const key = `${seat}:${r}`;
    if (a.a === 'buy') netSpend.set(key, (netSpend.get(key) || 0) + (a.price || 2));
    else if (a.a === 'refresh') netSpend.set(key, (netSpend.get(key) || 0) + 1);
    else if (a.a === 'sell') netSpend.set(key, (netSpend.get(key) || 0) - (a.price || 1));
    else if (a.a === 'levelUp') netSpend.set(key, (netSpend.get(key) || 0) + (a.price || 4));
  }

  const seatRoundState = new Map(); // seat -> { r, funds }
  const getFunds = (seat, r) => {
    const cur = seatRoundState.get(seat);
    if (!cur || cur.r !== r) {
      const endFunds = roundByR.get(r)?.[seat]?.funds ?? 0;
      const init = Math.max(0, endFunds + (netSpend.get(`${seat}:${r}`) || 0));
      seatRoundState.set(seat, { r, funds: init });
      return init;
    }
    return cur.funds;
  };
  const addFunds = (seat, r, delta) => {
    const cur = getFunds(seat, r);
    seatRoundState.set(seat, { r, funds: Math.max(0, cur + delta) });
  };

  const makeStateVec = (seat, r) => {
    const snap = roundByR.get(r - 1)?.[seat] || roundByR.get(r)?.[seat] || {};
    const curFunds = getFunds(seat, r);
    const s = new Array(DP_STATE_DIM).fill(0);
    s[0] = (r || 1) / 15;
    s[1] = (snap.lp ?? 35) / 45;
    s[2] = clamp(curFunds / 20, 0, 3);
    s[3] = (snap.level ?? 1) / 6;
    s[5] = 0.5; // matches live refPrice / 2 (1 / 2)
    s[8] = (snap.deployed ?? 0) / 8;
    s[9] = 1;
    s[13] = clamp((snap.value ?? 0) / 60, 0, 3);
    s[14] = (snap.elites ?? 0) / 8;
    s[15] = (snap.items ?? 0) / 12;
    s[18] = clamp((snap.layers ?? 0) / 300, 0, 3);
    s[19] = (snap.bonds?.length ?? 0) / 6;
    s[20] = rec.mode === 'solo' ? 1 : 0;
    s[21] = r + 1 >= (rec.bossRound || 14) ? 1 : 0;
    s[24] = Math.min(10, buysRound.get(`${seat}:${r}`) || 0) / 10;
    s[25] = Math.min(10, refRound.get(`${seat}:${r}`) || 0) / 10;
    s[26] = Math.min(10, sellsRound.get(`${seat}:${r}`) || 0) / 10;
    return s;
  };

  const buildShopVec = (seat, r, ids) => {
    const curFunds = getFunds(seat, r);
    const x = [...makeStateVec(seat, r)];
    for (let i = 0; i < DP_SHOP_SLOTS; i++) {
      const id = ids[i];
      if (!id) { x.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0); continue; }
      const cr = getChess(gd, id);
      const ir = cr ? null : getItem(gd, id);
      const isChess = cr ? 1 : 0;
      const tier = (cr?.tier || ir?.tier || 1);
      const price = cr ? (gd.chessPrice?.(id) ?? tier) : (ir?.price ?? 2);
      x.push(1, isChess, 1 - isChess, price / 6, price <= curFunds ? 1 : 0, tier / 6, 0, 0, 0, cr?.isDiy ? 1 : 0);
    }
    return x;
  };

  const advFor = (seat, r) => {
    const prev = roundByR.get(r - 1)?.[seat];
    const cur = roundByR.get(r)?.[seat];
    const lpDelta = prev && cur ? ((cur.lp ?? 0) - (prev.lp ?? 0)) : 0;
    return winBonus + (lpDelta >= 0 ? 0.35 : Math.max(-1.0, lpDelta * 0.1));
  };
  const weightFor = (seat, r) => clamp(1.0 + 0.5 * advFor(seat, r), 0.25, 3.0);
  const markDid = (seat, r, kind) => {
    const k = `${seat}:${r}`;
    let set = didInRound.get(k);
    if (!set) didInRound.set(k, (set = new Set()));
    set.add(kind);
  };

  for (const a of rec.actions) {
    const seat = a.s;
    if (!seat) continue;
    const r = a.r || 1;
    const st = seatMeta.get(seat);
    if (!st) continue;
    if (r >= 1) seenSeatRounds.add(`${seat}:${r}`);
    const sv = makeStateVec(seat, r);
    const adv = advFor(seat, r);
    const w = clamp(1.0 + 0.5 * adv, 0.25, 3.0);

    if (a.a === 'band' && a.id) {
      rows.band.push({ x: extractBandCandidate(sv, gd, a.id), y: [clamp(0.5 + 0.35 * adv, 0, 1)], w });
    } else if (a.a === 'card' && a.id) {
      rows.card.push({ x: extractCardCandidate(sv, gd, { id: a.id, kind: a.kind, enemyKey: a.enemyKey }), y: [clamp(0.5 + 0.35 * adv, 0, 1)], w });
    } else if (a.a === 'reward' && Array.isArray(a.offer) && Number.isInteger(a.idx)) {
      const slotId = a.offer[a.idx];
      if (slotId) {
        const isChess = !!getChess(gd, slotId);
        rows.offer.push({ x: extractOfferCandidate(sv, gd, { id: slotId, kind: isChess ? 'chess' : 'item' }), y: [clamp(0.5 + 0.35 * adv, 0, 1)], w });
      }
    } else if (a.a === 'shop') {
      const prev = openShop.get(seat);
      if (prev && prev.ids.some(Boolean)) {
        const px = buildShopVec(seat, prev.r, prev.ids);
        rows.buy.push({ x: px, y: 0, w: prev.w });
        rows.spend.push({ x: px, y: 0, w: prev.w });
      }
      openShop.set(seat, { ids: [...(a.ids || [])], r, w });
    } else if (a.a === 'buy') {
      buysRound.set(`${seat}:${r}`, (buysRound.get(`${seat}:${r}`) || 0) + 1);
      const cur = openShop.get(seat);
      if (cur) {
        const slotIdx = Number.isInteger(a.slot) ? a.slot : cur.ids.indexOf(a.id);
        if (slotIdx >= 0 && slotIdx < DP_SHOP_SLOTS) {
          const x = buildShopVec(seat, r, cur.ids);
          rows.buy.push({ x, y: 1 + slotIdx, w });
          rows.spend.push({ x, y: 1 + slotIdx, w });
          cur.ids[slotIdx] = null;
        }
      }
      addFunds(seat, r, -(a.price || 2));
    } else if (a.a === 'refresh') {
      refRound.set(`${seat}:${r}`, (refRound.get(`${seat}:${r}`) || 0) + 1);
      const cur = openShop.get(seat);
      if (cur) {
        const x = buildShopVec(seat, r, cur.ids);
        rows.buy.push({ x, y: 6, w });
        rows.spend.push({ x, y: 6, w });
        openShop.delete(seat);
      }
      addFunds(seat, r, -1);
    } else if (a.a === 'levelUp') {
      markDid(seat, r, 'level');
      rows.level.push({ x: sv, y: 1, w });
      addFunds(seat, r, -(a.price || 4));
    } else if (a.a === 'freeze') {
      markDid(seat, r, 'freeze');
      rows.freeze.push({ x: [...sv, 0, 0, 0, 0], y: 1, w });
    } else if (a.a === 'sell') {
      markDid(seat, r, 'sell');
      sellsRound.set(`${seat}:${r}`, (sellsRound.get(`${seat}:${r}`) || 0) + 1);
      const sx = [...sv];
      for (let i = 0; i < DP_HAND_SLOTS; i++) sx.push(i === 0 ? 1 : 0, i === 0 ? 1 : 0, 0.3, 0, 0, 0, 0);
      rows.sell.push({ x: sx, y: 1, w });
      addFunds(seat, r, a.price || 1);
    } else if (a.a === 'equip') {
      markDid(seat, r, 'equip');
      const ex = [...sv, 1, 0.5, 1, 0, 0, 0];
      for (let i = 0; i < DP_BOARD_SLOTS; i++) ex.push(i === 0 ? 1 : 0, 0.5, 0, 0, 0.5, 0);
      rows.equip.push({ x: ex, y: 1, w });
    }
  }
  for (const [seat, prev] of openShop) {
    if (!prev.ids.some(Boolean)) continue;
    const px = buildShopVec(seat, prev.r, prev.ids);
    rows.buy.push({ x: px, y: 0, w: prev.w });
    rows.spend.push({ x: px, y: 0, w: prev.w });
  }
  // Balance with explicit `y = 0` (pass) negatives for rounds where those actions did not occur
  for (const sr of seenSeatRounds) {
    const [seat, rStr] = sr.split(':');
    const r = Number(rStr);
    const sv = makeStateVec(seat, r);
    const w = weightFor(seat, r);
    const did = didInRound.get(sr);
    if (!did?.has('level')) rows.level.push({ x: sv, y: 0, w });
    if (!did?.has('freeze')) rows.freeze.push({ x: [...sv, 0, 0, 0, 0], y: 0, w });
    if (!did?.has('sell')) {
      const sx = [...sv];
      for (let i = 0; i < DP_HAND_SLOTS; i++) sx.push(0, 0, 0, 0, 0, 0, 0);
      rows.sell.push({ x: sx, y: 0, w });
    }
    if (!did?.has('equip')) {
      const ex = [...sv, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < DP_BOARD_SLOTS; i++) ex.push(0, 0, 0, 0, 0, 0);
      rows.equip.push({ x: ex, y: 0, w });
    }
  }
  return rows;
}
