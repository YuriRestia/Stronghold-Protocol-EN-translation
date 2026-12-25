// (fork) #197 Cycle 1: Compact 48-dim tabular state features for GBDT V(state).
// Pure ESM, browser-safe: zero Node built-ins, zero Math.log/exp/pow, zero Math.random.

export const STATE_FEATURE_DIM = 48;

const CORE_BONDS = Object.freeze([
  'yanShip',
  'sargonShip',
  'victoriaShip',
  'kjeragShip',
  'lateranoShip',
  'egirShip',
  'siracusaShip',
  'kazimierzShip',
  'preciShip',
  'swiftShip',
]);

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const gdOf = (m, ps) => ps.gd || m.gd;
const getChess = (gd, id) => (typeof gd?.chess === 'function' ? gd.chess(id) : gd?.chessById?.[id] || null);
const baseIdOf = (gd, id) => (typeof gd?.baseIdOf === 'function' ? gd.baseIdOf(id) : id);
const tierOf = (gd, id) => (typeof gd?.tierOf === 'function' ? gd.tierOf(id) : (getChess(gd, id)?.tier || 1));
const isGolden = (gd, id) => (typeof gd?.isGolden === 'function' ? gd.isGolden(id) : false);
const priceOfChess = (gd, id) => (typeof gd?.priceOfChess === 'function' ? gd.priceOfChess(id) : (getChess(gd, id)?.price || 1));

function isEconBand(bandId) {
  return bandId === 'band_jesica' || bandId === 'band_duyaoy' || bandId === 'band_canot' || bandId === 'band_mizuki';
}

/**
 * Live state feature extraction with optional non-mutating hypothetical deltas:
 * `{ deltaFunds, deltaShopLevel, addUnitId, sellUnitUid }`.
 * Used by `vstate-shop` to score candidate macro actions in < 0.05 ms.
 */
export function extractLiveStateFeatures(m, ps, overrides = null) {
  const gd = gdOf(m, ps);
  const ov = overrides || {};
  const round = m.round || 1;
  const bossRound = gd?.bossRound || 14;
  const shopLevel = clamp((ps.shop?.level || 1) + (ov.deltaShopLevel || 0), 1, gd?.maxShopLevel || 6);
  const funds = Math.max(0, (ps.funds || 0) + (ov.deltaFunds || 0));
  const deployCap = gd?.deployCap || 8;
  const interestCap = gd?.interestCap || 5;
  const interestStep = gd?.interestStep || 10;

  const tiers = [0, 0, 0, 0, 0, 0];
  const baseCounts = new Map();
  const bondMembers = new Map();
  let totalUnits = 0;
  let eliteCount = 0;
  let totalCost = 0;
  let tierSum = 0;
  let maxTier = 0;
  let diyCount = 0;

  const addPiece = (id) => {
    const cr = getChess(gd, id);
    if (!cr) return;
    totalUnits++;
    const t = clamp(tierOf(gd, id) || 1, 1, 6);
    tiers[t - 1]++;
    tierSum += t;
    if (t > maxTier) maxTier = t;
    if (isGolden(gd, id)) eliteCount++;
    totalCost += priceOfChess(gd, id);
    const b = baseIdOf(gd, id);
    if (!isGolden(gd, id)) baseCounts.set(b, (baseCounts.get(b) || 0) + 1);
    if (cr.isDiy) diyCount++;
    const bonds = cr.bonds || [];
    for (let i = 0; i < bonds.length; i++) {
      const bd = bonds[i];
      if (!bondMembers.has(bd)) bondMembers.set(bd, new Set());
      bondMembers.get(bd).add(b);
    }
  };

  for (const p of ps.allChess()) {
    if (!p || p.uid === ov.sellUnitUid) continue;
    addPiece(p.id);
  }
  if (ov.addUnitId) addPiece(ov.addUnitId);

  let pairCount = 0;
  for (const cnt of baseCounts.values()) if (cnt >= 2) pairCount++;

  let equippedItems = 0;
  let unequippedItems = 0;
  for (const p of ps.board?.values?.() || []) {
    if (p && p.uid !== ov.sellUnitUid && Array.isArray(p.items)) equippedItems += p.items.length;
  }
  for (const it of ps.hand || []) if (it?.kind === 'item') unequippedItems++;

  let activeBondCount = 0;
  let maxBondMembers = 0;
  let secondBondMembers = 0;
  let maxBondStacks = 0;
  let totalStacks = 0;
  for (const b of Object.values(ps.bonds || {})) {
    if (!b) continue;
    if (b.active) activeBondCount++;
    const cnt = b.count || 0;
    if (cnt >= maxBondMembers) { secondBondMembers = maxBondMembers; maxBondMembers = cnt; }
    else if (cnt > secondBondMembers) secondBondMembers = cnt;
    const st = b.stacks || 0;
    if (st > maxBondStacks) maxBondStacks = st;
    totalStacks += st;
  }
  // When simulating addUnitId/sellUnitUid, also reflect hypothetical bond member counts
  if (ov.addUnitId || ov.sellUnitUid) {
    maxBondMembers = 0;
    secondBondMembers = 0;
    for (const set of bondMembers.values()) {
      const cnt = set.size;
      if (cnt >= maxBondMembers) { secondBondMembers = maxBondMembers; maxBondMembers = cnt; }
      else if (cnt > secondBondMembers) secondBondMembers = cnt;
    }
  }

  const x = new Float32Array(STATE_FEATURE_DIM);
  x[0] = round / 15;
  x[1] = Math.max(0, bossRound - round) / 15;
  x[2] = shopLevel / 6;
  x[3] = clamp((ps.lp || 0) / 30, 0, 2);
  x[4] = clamp(funds / 30, 0, 3);
  x[5] = clamp(Math.floor(funds / interestStep), 0, interestCap) / Math.max(1, interestCap);
  x[6] = (ps.deployCount || 0) / 8;
  x[7] = deployCap / 8;
  x[8] = (ps.handCount || 0) / 8;
  x[9] = ps.shop?.freeRefresh ? 1 : 0;

  x[10] = totalUnits / 12;
  x[11] = eliteCount / 8;
  for (let i = 0; i < 6; i++) x[12 + i] = tiers[i] / 8;
  x[18] = totalUnits ? (tierSum / totalUnits) / 6 : 0;
  x[19] = maxTier / 6;
  x[20] = clamp(totalCost / 60, 0, 3);
  x[21] = equippedItems / 12;
  x[22] = unequippedItems / 8;
  x[23] = pairCount / 4;
  x[24] = (ps.stats?.merges || 0) / 10;

  x[25] = activeBondCount / 6;
  x[26] = maxBondMembers / 9;
  x[27] = secondBondMembers / 9;
  x[28] = clamp(maxBondStacks / 300, 0, 3);
  x[29] = clamp(totalStacks / 600, 0, 3);
  x[30] = activeBondCount > 0 ? 1 : 0;
  x[31] = Math.max(0, activeBondCount - 1) / 5;
  for (let i = 0; i < CORE_BONDS.length; i++) {
    const bd = CORE_BONDS[i];
    x[32 + i] = (bondMembers.get(bd)?.size || ps.bonds?.[bd]?.count || 0) / 9;
  }

  x[42] = round + 1 >= bossRound ? 1 : 0;
  x[43] = round >= bossRound ? 1 : 0;
  x[44] = clamp((ps.lastRoundLeaks || 0) / 10, 0, 2);
  x[45] = diyCount / 4;
  x[46] = isEconBand(ps.bandId) ? 1 : 0;
  x[47] = (m.order?.length || 1) / 4;
  return x;
}

/**
 * Offline extractor: reads a finished `.json.gz` match record and emits `{ x, y, victory }[]`
 * end-of-round state snapshots for GBDT `V(state)` training.
 */
export function extractStateRowsFromRecord(rec, gd) {
  const rows = [];
  if (!rec || !Array.isArray(rec.rounds) || !Array.isArray(rec.actions)) return rows;
  const victory = !!rec.result?.victory;
  const roundsPassed = rec.result?.roundsPassed || 0;
  const bossRound = rec.bossRound || gd?.bossRound || 14;
  const deployCap = gd?.deployCap || 8;
  const interestCap = gd?.interestCap || 5;
  const seatMeta = new Map((rec.seats || []).map((s) => [s.seat, s]));
  const roundByR = new Map(rec.rounds.map((rr) => [rr.r, rr.seats || {}]));
  const playerCount = Math.max(1, rec.seats?.length || 1);

  // Track seat inventory/level/merges/items incrementally across actions
  const seatState = new Map();
  const ensureSeat = (seat) => {
    let st = seatState.get(seat);
    if (!st) {
      const meta = seatMeta.get(seat) || {};
      st = {
        seat,
        bandId: meta.band || null,
        level: 1,
        merges: 0,
        owned: new Map(), // baseId -> { count, tier, cost, elites, isDiy, bonds }
        equipped: 0,
        unequipped: 0,
      };
      seatState.set(seat, st);
    }
    return st;
  };

  // Group actions by round
  const actionsByRound = new Map();
  for (const a of rec.actions) {
    const r = a.r || 1;
    if (!actionsByRound.has(r)) actionsByRound.set(r, []);
    actionsByRound.get(r).push(a);
  }

  for (const rr of rec.rounds) {
    const r = rr.r;
    if (!r || r < 1) continue;
    for (const a of actionsByRound.get(r) || []) {
      const st = ensureSeat(a.s);
      if (a.a === 'levelUp') st.level = a.to || Math.min(6, st.level + 1);
      else if (a.a === 'buy' && a.id) {
        const cr = getChess(gd, a.id);
        if (cr) {
          const b = baseIdOf(gd, a.id);
          const cur = st.owned.get(b) || { count: 0, tier: cr.tier || 1, cost: priceOfChess(gd, a.id), elites: 0, isDiy: !!cr.isDiy, bonds: cr.bonds || [] };
          cur.count++;
          if (cur.count >= (cr.upgradeNum || 3)) { cur.count -= (cr.upgradeNum || 3) - 1; cur.elites++; st.merges++; }
          st.owned.set(b, cur);
        } else {
          st.unequipped++;
        }
      } else if (a.a === 'sell' && a.id) {
        const cr = getChess(gd, a.id);
        if (cr) {
          const b = baseIdOf(gd, a.id);
          const cur = st.owned.get(b);
          if (cur) {
            if (isGolden(gd, a.id) && cur.elites > 0) cur.elites--;
            else cur.count = Math.max(0, cur.count - 1);
            if (cur.count === 0 && cur.elites === 0) st.owned.delete(b);
          }
        }
      } else if (a.a === 'equip') {
        st.equipped++;
        if (st.unequipped > 0) st.unequipped--;
      } else if (a.a === 'destroy' && st.unequipped > 0) {
        st.unequipped--;
      }
    }

    const prevSeats = roundByR.get(r - 1) || {};
    for (const [seat, snap] of Object.entries(rr.seats || {})) {
      if (!snap || (!snap.alive && snap.lp <= 0)) continue;
      const st = ensureSeat(seat);
      const prevSnap = prevSeats[seat] || {};

      const tiers = [0, 0, 0, 0, 0, 0];
      let totalUnits = 0;
      let eliteCount = 0;
      let totalCost = 0;
      let tierSum = 0;
      let maxTier = 0;
      let pairCount = 0;
      let diyCount = 0;

      for (const cur of st.owned.values()) {
        const units = cur.count + cur.elites;
        totalUnits += units;
        eliteCount += cur.elites;
        if (cur.count >= 2) pairCount++;
        const t = clamp(cur.tier, 1, 6);
        tiers[t - 1] += units;
        tierSum += t * units;
        if (t > maxTier) maxTier = t;
        totalCost += cur.cost * units;
        if (cur.isDiy) diyCount += units;
      }
      if (!st.owned.size && Array.isArray(snap.units)) {
        for (const uid of snap.units) {
          const cr = getChess(gd, uid);
          if (!cr) continue;
          totalUnits++;
          if (isGolden(gd, uid)) eliteCount++;
          const t = clamp(tierOf(gd, uid) || 1, 1, 6);
          tiers[t - 1]++;
          tierSum += t;
          if (t > maxTier) maxTier = t;
          totalCost += priceOfChess(gd, uid);
          if (cr.isDiy) diyCount++;
        }
      }

      const bondCounts = new Map();
      let activeBondCount = 0;
      let maxBondMembers = 0;
      let secondBondMembers = 0;
      let maxBondStacks = 0;
      let totalStacks = 0;
      for (const b of snap.bonds || []) {
        if (!b) continue;
        bondCounts.set(b.id, b.count || 0);
        if (b.active || (b.tier || 0) > 0) activeBondCount++;
        if ((b.count || 0) >= maxBondMembers) { secondBondMembers = maxBondMembers; maxBondMembers = b.count || 0; }
        else if ((b.count || 0) > secondBondMembers) secondBondMembers = b.count || 0;
        const stks = b.layers ?? b.stacks ?? 0;
        if (stks > maxBondStacks) maxBondStacks = stks;
        totalStacks += stks;
      }

      const effLevel = snap.level ?? st.level;
      const effDeployed = snap.deployed ?? Math.min(deployCap, totalUnits);
      const effCost = snap.value ?? totalCost;
      const effElites = snap.elites ?? eliteCount;
      const effItems = snap.items ?? st.equipped;
      const effBand = snap.band ?? st.bandId;

      const x = new Float32Array(STATE_FEATURE_DIM);
      x[0] = r / 15;
      x[1] = Math.max(0, bossRound - r) / 15;
      x[2] = effLevel / 6;
      x[3] = clamp((snap.lp ?? 0) / 30, 0, 2);
      x[4] = clamp((snap.funds ?? 0) / 30, 0, 3);
      x[5] = clamp(Math.floor((snap.funds ?? 0) / 10), 0, interestCap) / Math.max(1, interestCap);
      x[6] = effDeployed / 8;
      x[7] = deployCap / 8;
      x[8] = Math.max(0, totalUnits - effDeployed) / 8;
      x[9] = 0;

      x[10] = totalUnits / 12;
      x[11] = effElites / 8;
      for (let i = 0; i < 6; i++) x[12 + i] = tiers[i] / 8;
      x[18] = totalUnits ? (tierSum / totalUnits) / 6 : 0;
      x[19] = maxTier / 6;
      x[20] = clamp(effCost / 60, 0, 3);
      x[21] = effItems / 12;
      x[22] = st.unequipped / 8;
      x[23] = pairCount / 4;
      x[24] = st.merges / 10;

      x[25] = activeBondCount / 6;
      x[26] = maxBondMembers / 9;
      x[27] = secondBondMembers / 9;
      x[28] = clamp(maxBondStacks / 300, 0, 3);
      x[29] = clamp((snap.layers ?? totalStacks) / 600, 0, 3);
      x[30] = activeBondCount > 0 ? 1 : 0;
      x[31] = Math.max(0, activeBondCount - 1) / 5;
      for (let i = 0; i < CORE_BONDS.length; i++) {
        x[32 + i] = (bondCounts.get(CORE_BONDS[i]) || 0) / 9;
      }

      x[42] = r + 1 >= bossRound ? 1 : 0;
      x[43] = r >= bossRound ? 1 : 0;
      x[44] = clamp((prevSnap.leaks ?? 0) / 10, 0, 2);
      x[45] = diyCount / 4;
      x[46] = isEconBand(effBand) ? 1 : 0;
      x[47] = playerCount / 4;

      const y = 0.65 * (victory ? 1 : 0) + 0.35 * clamp(roundsPassed / Math.max(1, bossRound), 0, 1);
      rows.push({ x: Array.from(x), y: Math.round(y * 1e4) / 1e4, victory });
    }
  }
  return rows;
}
