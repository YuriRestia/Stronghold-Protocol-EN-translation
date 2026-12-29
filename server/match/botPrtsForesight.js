// server/match/botPrtsForesight.js — Deterministic shop lookahead & role-budgeted sniping for PRTS Stage 6A.
// Uses m.rngShop.clone() to preview upcoming refreshes without mutating RNG state, pool counts, or live shop slots.
// Pure ESM (browser Worker safe): relative imports only, deterministic per seed.

import {
  faItemMods,
  faRehearsalTicks,
  fieldModel,
} from './bot.js';
import { freeSlot } from './board.js';
import { computeBonds } from './bondsMeta.js';
import { TICK } from '../sim/constants.js';
import { chessIsDiy, itemForbidsDiy } from '../../shared/itemRules.js';
import { MODZ_PREFIX } from '../../shared/modZ.js';
import { ruleOption } from '../../shared/plugins/rules.js';
import {
  gdOf,
  isBondBlocked,
  prtsMergesNow,
  prtsState,
  tryAction,
} from './botPrtsMacro.js';
import {
  canUseItemPiece,
  itemEffectKey,
  scoreBossItemOnCarrier,
  useImmediateConsumables,
} from './botPrtsItems.js';
import {
  ENGINE_BONDS,
  scoreCycleShopSlot,
} from './botPrtsEngine.js';
import { obtainRepeatAlliance } from './botPrtsAllianceTable.js';
import { prtsPolicyForRole } from './botPrtsPolicy.js';
import {
  EXECUTOR_ALTER_BASE,
  hasActiveEngineBond,
  INVESTOR_BOND,
  SWIRE_ALTER_BASE,
  VISI_BOND,
} from './botPrtsRoles.js';
import {
  classifyEngineRole,
  engineSnipeScore,
  retriggerTable,
  traitsOf,
} from './botPrtsTraits.js';

function diyRollEntriesAtLevel(ps, lvl) {
  if (!ps?.diyStock?.entries?.size) return null;
  const out = [];
  for (const [id, entry] of ps.diyStock.entries) {
    if (entry.left > 0 && lvl >= entry.shopLevel) out.push([id, entry]);
  }
  return out.length ? out : null;
}

function ownedNonGoldenCounts(gd, ps) {
  const counts = new Map();
  for (const piece of ps.allChess()) {
    if (gd.isGolden(piece.id)) continue;
    const base = gd.baseIdOf(piece.id);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  return counts;
}

function hasProjectionCarrier(gd, ps, rec, minTier) {
  const forbidsDiy = itemForbidsDiy(rec);
  for (const piece of ps.board.values()) {
    if (!piece || piece.kind !== 'chess' || gd.isGolden(piece.id)) continue;
    if ((gd.tierOf(piece.id) || 1) < minTier) continue;
    if (forbidsDiy && chessIsDiy(gd.chess(piece.id))) continue;
    return true;
  }
  return false;
}

/**
 * The shared pool as it would be after the seat takes `taken` copies (base id -> count) from it: a read-only overlay
 * whose roll / tierShares (server/match/pool.js) see the lowered counts. A purchase takes its copy from the pool
 * (player/acquire.js acquireChess -> pool.take), so the shops after it are drawn from those counts. The live pool is
 * never written.
 */
function poolAfterTaking(pool, taken) {
  if (!taken || !taken.size) return pool;
  const view = Object.create(pool);
  const entries = new Map(pool.entries);
  for (const [base, n] of taken) {
    const e = entries.get(base);
    if (e && n > 0) entries.set(base, { ...e, left: e.left - n });
  }
  view.entries = entries;
  return view;
}

/**
 * Deterministically peek the next `maxDepth` full shop refreshes using `m.rngShop.clone()`
 * (at current shop level or an override `level` such as Shop-L6 upgrade evaluation).
 * `taken` (base id -> copies) peeks the shops as they come after the seat bought those copies first (poolAfterTaking).
 * A test match's queued next shop (g.test shop, `ps._testShopNext`, player/economy.js _consumeTestShop) is the next
 * refresh's shop and draws no rng, so it is step 1 here too.
 * `rng` starts the peek from that stream (cloned, never advanced) instead of the shop stream as it stands: the stream
 * after merges bought first (a merge's reward offer draws from it, predictMergeOffer). `streams`, an array, receives a
 * clone of the stream after each step (the position a merge bought from that shop rolls its offer at).
 * Never mutates `m.rngShop`, `m.pool`, `m.itemPool`, or `ps.shop`.
 */
export function peekFutureShops(m, ps, maxDepth = 4, { level = null, taken = null, rng: from = null, streams = null } = {}) {
  if (!m?.rngShop || typeof m.rngShop.clone !== 'function' || !m?.pool || !ps) return [];
  const depth = Math.max(0, Math.trunc(maxDepth));
  if (depth === 0) return [];

  const gd = gdOf(m, ps);
  const lvl = level ?? ps.shop?.level ?? 1;
  const { chess: nChess, item: nItem } = gd.shopSlots(lvl);
  const extra = diyRollEntriesAtLevel(ps, lvl);
  const rng = (from && typeof from.clone === 'function' ? from : m.rngShop).clone();
  const pool = poolAfterTaking(m.pool, taken);
  const queued = m.test === true && level == null && Array.isArray(ps._testShopNext) ? ps._testShopNext : null;

  let bias = null;
  if (ruleOption(m?.rules, 'shopBias') === 'bondBias') {
    const bonds = computeBonds(gd, ps);
    bias = new Set();
    for (const [id, st] of Object.entries(bonds)) {
      if (st && st.active) bias.add(id);
    }
  }

  const vicActive = m.lobbyRules?.victoriaMod === 'C' && !!ps.bonds?.victoriaShip?.active;
  const results = [];

  for (let step = 1; step <= depth; step++) {
    if (step === 1 && queued) {
      const price = (s) => (s.kind === 'chess' ? gd.chessPrice(s.id) : gd.itemPrice(s.id));
      const slots = queued.map((s) => ({ kind: s.kind, id: s.id, basePrice: price(s), frozen: false, sold: false }));
      results.push({ step, slots });
      continue;
    }
    const slots = [];
    for (let i = 0; i < nChess; i++) {
      const id = pool.roll(rng, { maxTier: lvl, extra });
      slots.push(id ? { kind: 'chess', id, basePrice: gd.chessPrice(id), frozen: false, sold: false } : null);
    }
    for (let i = 0; i < nItem; i++) {
      let id = pool.rollItem(rng, lvl, m.itemPool, bias);
      const rec = id ? gd.item(id) : null;
      if (rec && vicActive && rec.giveBondId === 'victoriaShip'
        && !rec.isGolden && rec.goldenId && m.itemPool?.canGain?.(rec.goldenId)) {
        id = rec.goldenId;
      }
      slots.push(id ? { kind: 'item', id, basePrice: gd.itemPrice(id), frozen: false, sold: false } : null);
    }
    results.push({ step, slots });
    if (Array.isArray(streams)) streams[step - 1] = rng.clone();
  }
  // a queued test shop draws nothing: its stream is the start
  if (Array.isArray(streams) && queued && depth >= 1 && !streams[0]) streams[0] = (from || m.rngShop).clone();

  return results;
}

/**
 * True when a merge of `goldenId` runs Fish Edition module code before its reward offer rolls (player/acquire.js
 * _mergeChess -> grantModZBonds: Typhon's V refresh draws the shop stream and queues its own offer first, Viviana's V
 * grants a free Nearl): the elite's active module is one of those (shared/modZ.js MODZ_PREFIX). No merge offer is
 * predicted for it.
 */
function eliteRunsModuleCode(gd, goldenId) {
  const mod = gd.chess(goldenId)?.module;
  return !!mod?.active && typeof mod.id === 'string' && mod.id.startsWith(MODZ_PREFIX);
}

/**
 * Row SP16: the reward offer the next acquisition of `chessId` would roll, read ahead like the future shops. It follows
 * the real path step by step (player/acquire.js): acquireChess takes the incoming copy from the base's pool (the shared
 * pool, or her own 自选 stock, player/diy.js poolOf); _mergeChess consumes the incoming copy and the first
 * mergeCount - 1 normal copies in _chessLocations order (temp, hand, board), tops the elite up to goldenCopies from that
 * pool, then pushRewardOffer rolls rewardOffer().count different operators of tier min(shop level + tierOffset,
 * maxTier) (a tier with none left tops up from the tier below) from the shop stream, the pool lowered by those takes
 * and her 自选 stock (diyStockEntries) in the draw. Clones only: no stream, pool, stock or seat is written.
 * `rng` reads it from that stream instead of the shop stream as it stands (an offer after earlier merges or
 * refreshes); `taken` (base id -> copies) lowers the shared pool first (copies bought or picked before this one).
 * `ahead` (n > 0): the read for a further copy a plan buys in the same shop after n copies of the same operator, which
 * are counted as owned (bought from the shop now, each taking one copy from that pool, into the hand). Buying draws
 * nothing from the shop stream (player/economy.js buy), so the stream between those buys does not move; the copy
 * completes the merge only when the copies owned plus the n before it are exactly one short (an earlier copy would
 * have merged otherwise).
 * Returns { id, base, tier, ids, rng, taken } (`rng`: the stream after the offer's draws, `taken`: `taken` plus this
 * merge's takes from the shared pool, the n copies' included) or null when no prediction is possible: the copy completes
 * no merge, the match has no clonable shop stream or pool, or the elite runs module code first (eliteRunsModuleCode).
 * The read is exact at the moment it is made; mergeReadHolds says how long it stays exact.
 */
export function predictMergeOffer(m, ps, chessId, { rng = null, taken = null, ahead = 0, level = null } = {}) {
  const before = Math.max(0, Math.trunc(Number(ahead) || 0));
  if (!ps || typeof ps.completesChessMerge !== 'function') return null;
  if (!before && !ps.completesChessMerge(chessId)) return null;
  const stream = rng ?? m?.rngShop;
  if (!stream || typeof stream.clone !== 'function' || !m?.pool) return null;
  const gd = gdOf(m, ps);
  if (typeof gd.rewardOffer !== 'function') return null;
  const base = gd.baseIdOf(chessId);
  const goldenId = gd.goldenIdOf(base);
  const need = gd.mergeCount(base);
  if (!goldenId || !(need > 1) || eliteRunsModuleCode(gd, goldenId)) return null;
  if (before) {
    const rec = gd.chess(chessId);
    const owned = typeof ps.countCopies === 'function' ? ps.countCopies(base) : NaN;
    if (!rec || rec.isGolden || owned + before + 1 !== need) return null;
  }

  // the takes of acquireChess (1, the incoming copy; 1 each for the copies bought before it) and _mergeChess (the
  // top-up to goldenCopies)
  const own = typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool;
  const shared = own === m.pool;
  let lowered = 0;
  if (own?.entries?.get?.(base)) {
    let copies = 1 + before;
    let consumed = 1 + before;
    const locs = typeof ps._chessLocations === 'function' ? ps._chessLocations() : [];
    for (const l of locs) {
      if (consumed >= need) break;
      if (gd.isGolden(l.piece.id) || gd.baseIdOf(l.piece.id) !== base) continue;
      copies += l.piece.poolCopies || 0;
      consumed++;
    }
    lowered = 1 + before + Math.max(0, (gd.goldenCopies || 0) - copies);
  }
  const after = new Map(taken || []);
  if (shared && lowered > 0) after.set(base, (after.get(base) || 0) + lowered);
  const pool = poolAfterTaking(m.pool, after);
  // her 自选 stock as diyStockEntries() reads it at the roll, lowered by the takes when the base is one of hers
  let extra = null;
  if (ps.diyStock?.entries?.size) {
    extra = [...ps.diyStock.entries]
      .map(([id, e]) => (!shared && id === base ? [id, { ...e, left: e.left - lowered }] : [id, e]))
      .filter(([, e]) => e.left > 0);
    if (!extra.length) extra = null;
  }

  const ro = gd.rewardOffer();
  const shopLevel = level ?? (ps.shop?.level ?? 1);
  const tier = Math.min(shopLevel + ro.tierOffset, ro.maxTier);
  const r = stream.clone();
  const ids = [];
  const fresh = (id) => !ids.includes(id);
  for (let i = 0; i < ro.count; i++) { // loop-cap: rewardOffer().count <= MAX_OFFER_SLOTS
    let id = null;
    for (let tt = tier; tt >= 1 && !id; tt--) id = pool.roll(r, { tier: tt, filter: fresh, extra });
    if (id) ids.push(id);
  }
  return { id: chessId, base, tier, ids, rng: r, taken: after };
}

const MAX_OBTAIN_CASCADE = 16;

function fallbackInvestRepeat(gd, ps) {
  const b = ps?.bonds?.investShip;
  if (!b || !b.active) return 1;
  const bond = typeof gd?.bond === 'function' ? gd.bond('investShip') : null;
  const bb = bond?.bb && typeof bond.bb === 'object' ? bond.bb : {};
  const base = Number.isInteger(bb.count) && bb.count > 1 ? bb.count : 2;
  const ms = Array.isArray(bond?.layerMilestones) ? bond.layerMilestones.find((x) => x && Number(x.layer) > 0) : null;
  const hi = ms ? Number(ms.layer) : Number.isFinite(bb.layer) && bb.layer > 0 ? bb.layer : 100;
  return b.layers >= hi ? base + 1 : base;
}

/**
 * Pure P1 check: true when acquiring `chessId` (either its base form or its merged elite form)
 * fires a `SERVER_GAIN` `SERVER_POOL_CHAR` garrison that rolls units from a `choices.json` pool.
 */
export function hasObtainPoolCharGrant(gd, chessId) {
  if (!gd || !chessId) return false;
  const base = gd.baseIdOf(chessId);
  const goldenId = gd.goldenIdOf(base);
  const ids = goldenId && goldenId !== chessId ? [chessId, goldenId] : [chessId];
  for (const cid of ids) {
    const rec = gd.chess(cid);
    if (!rec || !Array.isArray(rec.garrisonIds)) continue;
    for (const gid of rec.garrisonIds) {
      const g = gd.garrison(gid);
      if (g && g.eventType === 'SERVER_GAIN' && g.effectKey === 'SERVER_POOL_CHAR'
        && typeof g.bbStr?.pool === 'string' && g.bbStr.pool.length > 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deterministically simulate acquiring `chessId` (shop buy or chained plan buy) across:
 *   1. `acquireChess` -> `_mergeChess` (`pushRewardOffer('merge')` drawing from cloned `rngShop`)
 *   2. `onGain` `SERVER_POOL_CHAR` unit grants (`m.rollPool` drawing from cloned `rngMeta`, repeated
 *      by `investRepeat`), recursing depth-first into any cascade merges those granted units trigger.
 *
 * Clones only: never mutates `m.rngShop`, `m.rngMeta`, `m.pool`, `ps.diyStock`, or live seat pieces.
 * Returns `{ id, granted, mergeOffers, rng, rngMeta, taken, virtualCounts }` or `null` when
 * streams/rollPool are missing/unclonable or an elite along the chain runs Mod Z module code.
 */
export function predictObtainCascade(m, ps, chessId, {
  rng = null,
  rngMeta = null,
  taken = null,
  ahead = 0,
  level = null,
  virtualCounts = null,
} = {}) {
  if (!m || !ps || !chessId || !m.pool || typeof m.rollPool !== 'function') return null;
  const shopStream = rng ?? m.rngShop;
  const metaStream = rngMeta ?? m.rngMeta;
  if (!shopStream || typeof shopStream.clone !== 'function') return null;
  if (!metaStream || typeof metaStream.clone !== 'function') return null;
  const gd = gdOf(m, ps);
  if (!gd || typeof gd.rewardOffer !== 'function') return null;
  const rootRec = gd.chess(chessId);
  if (!rootRec || (rootRec.isDiy && !rootRec.diyFor)) return null;

  const rShop = shopStream.clone();
  const rMeta = metaStream.clone();
  const after = new Map(taken || []);
  const vCounts = virtualCounts ? new Map(virtualCounts) : ownedNonGoldenCounts(gd, ps);
  const vDiyLeft = new Map();
  if (ps.diyStock?.entries?.size) {
    for (const [id, entry] of ps.diyStock.entries) {
      vDiyLeft.set(id, entry.left);
    }
  }
  const vPoolCopies = new Map();
  const locsOf = (base) => {
    let arr = vPoolCopies.get(base);
    if (!arr) {
      arr = [];
      const locs = typeof ps._chessLocations === 'function' ? ps._chessLocations() : [];
      for (const l of locs) {
        if (gd.isGolden(l.piece.id) || gd.baseIdOf(l.piece.id) !== base) continue;
        arr.push(l.piece.poolCopies || 0);
      }
      vPoolCopies.set(base, arr);
    }
    return arr;
  };
  const takePool = (base, n, shared) => {
    if (!(n > 0)) return;
    if (shared) after.set(base, (after.get(base) || 0) + n);
    else if (vDiyLeft.has(base)) vDiyLeft.set(base, vDiyLeft.get(base) - n);
  };
  const poolHasLeft = (base, shared) => {
    if (shared) {
      const e = m.pool.entries?.get?.(base);
      if (!e) return true;
      return (e.left - (after.get(base) || 0)) >= 1;
    }
    if (!vDiyLeft.has(base)) return true;
    return vDiyLeft.get(base) >= 1;
  };
  const curExtra = () => {
    if (!ps.diyStock?.entries?.size) return null;
    const out = [];
    for (const [id, entry] of ps.diyStock.entries) {
      const left = vDiyLeft.get(id) ?? entry.left;
      if (left > 0) out.push([id, { ...entry, left }]);
    }
    return out.length ? out : null;
  };

  const before = Math.max(0, Math.trunc(Number(ahead) || 0));
  if (before > 0) {
    const rBase = gd.baseIdOf(chessId);
    const rOwn = typeof ps.poolOf === 'function' ? ps.poolOf(rBase) : m.pool;
    const rShared = rOwn === m.pool;
    const rInPool = !!rOwn?.entries?.get?.(rBase);
    for (let i = 0; i < before; i++) {
      if (rInPool) takePool(rBase, 1, rShared);
      vCounts.set(rBase, (vCounts.get(rBase) || 0) + 1);
      locsOf(rBase).push(rInPool ? 1 : 0);
    }
  }

  const repeat = typeof m.dispatcher?.investRepeat === 'function'
    ? m.dispatcher.investRepeat(ps)
    : fallbackInvestRepeat(gd, ps);
  const ro = gd.rewardOffer();
  const shopLevel = level ?? (ps.shop?.level ?? 1);
  const offerTier = Math.min(shopLevel + ro.tierOffset, ro.maxTier);
  const pools = gd.choices?.pools && typeof gd.choices.pools === 'object' ? gd.choices.pools : {};
  const granted = [];
  const mergeOffers = [];
  let steps = 0;
  let aborted = false;

  const simulateAcquire = (id, { isRoot = false, isGoldenGrant = false } = {}) => {
    if (aborted) return;
    const rec = gd.chess(id);
    if (!rec || (rec.isDiy && !rec.diyFor)) return;
    const base = gd.baseIdOf(id);
    const isGolden = !!rec.isGolden || isGoldenGrant;
    const mergeNeed = gd.mergeCount(base);
    const own = typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool;
    const shared = own === m.pool;
    const inPool = !!own?.entries?.get?.(base);
    const takenIncoming = inPool ? (isGolden ? (gd.goldenCopies || 3) : 1) : 0;
    if (takenIncoming > 0) takePool(base, takenIncoming, shared);

    let ownedId = id;
    const curOwned = vCounts.get(base) || 0;
    if (!isGolden && mergeNeed > 1 && curOwned + 1 >= mergeNeed) {
      const goldenId = gd.goldenIdOf(base);
      if (!goldenId || eliteRunsModuleCode(gd, goldenId)) {
        aborted = true;
        return;
      }
      const list = locsOf(base);
      let copies = takenIncoming;
      const toConsume = Math.min(mergeNeed - 1, list.length);
      for (let i = 0; i < toConsume; i++) copies += list[i];
      list.splice(0, toConsume);
      const topUp = inPool ? Math.max(0, (gd.goldenCopies || 0) - copies) : 0;
      if (topUp > 0) takePool(base, topUp, shared);
      vCounts.set(base, Math.max(0, curOwned + 1 - mergeNeed));

      const pool = poolAfterTaking(m.pool, after);
      const extra = curExtra();
      const ids = [];
      const fresh = (oid) => !ids.includes(oid);
      for (let i = 0; i < ro.count; i++) {
        let oid = null;
        for (let tt = offerTier; tt >= 1 && !oid; tt--) {
          oid = pool.roll(rShop, { tier: tt, filter: fresh, extra });
        }
        if (oid) ids.push(oid);
      }
      mergeOffers.push({ id, base, tier: offerTier, ids, isRoot });
      ownedId = goldenId;
    } else if (!isGolden) {
      vCounts.set(base, curOwned + 1);
      locsOf(base).push(takenIncoming);
    }

    const ownedRec = gd.chess(ownedId);
    if (!ownedRec || !Array.isArray(ownedRec.garrisonIds)) return;
    for (const gid of ownedRec.garrisonIds) {
      if (aborted) return;
      const g = gd.garrison(gid);
      if (!g || g.eventType !== 'SERVER_GAIN' || g.effectKey !== 'SERVER_POOL_CHAR') continue;
      if (g.bbStr?.conditionkey === 'character_same_row') continue;
      const poolId = g.bbStr?.pool;
      if (typeof poolId !== 'string' || !Object.hasOwn(pools, poolId)) continue;
      if (pools[poolId]?.kind !== 'chess') continue;
      const perTrigger = Math.min(10, Number.isFinite(Number(g.bb?.count)) ? Number(g.bb.count) : 1);
      for (let rep = 0; rep < repeat; rep++) {
        for (let i = 0; i < perTrigger; i++) {
          if (aborted || steps >= MAX_OBTAIN_CASCADE) return;
          steps++;
          const fakeM = { gd, rngMeta: rMeta, pool: poolAfterTaking(m.pool, after) };
          const rolled = m.rollPool.call(fakeM, poolId, {
            shopLevel,
            extra: curExtra(),
            chessOf: (cid) => gd.chess(cid),
          });
          if (!rolled || rolled.kind !== 'chess') continue;
          const grantId = rolled.golden ? (gd.goldenIdOf(rolled.id) || rolled.id) : rolled.id;
          const gBase = gd.baseIdOf(grantId);
          const gOwn = typeof ps.poolOf === 'function' ? ps.poolOf(gBase) : m.pool;
          if (!poolHasLeft(gBase, gOwn === m.pool)) continue;
          granted.push({ id: grantId, base: gBase, golden: !!rolled.golden });
          simulateAcquire(grantId, { isRoot: false, isGoldenGrant: !!rolled.golden });
        }
      }
    }
  };

  simulateAcquire(chessId, { isRoot: true, isGoldenGrant: !!rootRec.isGolden });
  if (aborted) return null;
  return { id: chessId, granted, mergeOffers, rng: rShop, rngMeta: rMeta, taken: after, virtualCounts: vCounts };
}

/**
 * How long a merge offer read stays exact. With seat streams (match/botTasks.js withSeatStreams: a bot seat draws from
 * a stream of its own while its steps run, every step of its prep) only her own draws move it: refreshes, merges (their
 * offers) and module refreshes; 'prep'. On the shared stream every seat's refresh and merge draws from it, human intents
 * and other bots' slices included, between her generator's slices (match/prep.js drive: one slice per scheduler
 * callback); a read is exact only in the step that acts on it: 'step'.
 */
export function mergeReadHolds(m) {
  return m?.seatStreams ? 'prep' : 'step';
}

/**
 * Total refresh gold required to reach shop step `steps` (consuming free refreshes first).
 */
export function refreshCostForSteps(gd, ps, steps) {
  const freeLeft = Math.max(0, ps.shop?.freeRefreshes || 0);
  const paid = Math.max(0, Math.trunc(steps) - freeLeft);
  return paid * (gd.refreshPrice ?? 2);
}

/**
 * Pure P1 summary of a seat's currently owned engine pieces, built once per foresight scan
 * so `scoreForesightSlot` never rescans `ps.allChess()` on every slot.
 */
export function buildForesightEngineCtx(m, ps, gd = gdOf(m, ps)) {
  const hasActiveEngine = hasActiveEngineBond(m, ps, gd);
  let hasObtainEngine = false;
  let hasOwnedPrinter = false;
  let hasPrepStartTrigger = false;
  let hasInBattleEngineStacker = false;
  if (!gd || !ps) {
    return { hasActiveEngine, hasObtainEngine, hasOwnedPrinter, hasPrepStartTrigger, hasInBattleEngineStacker };
  }
  const obtainBases = new Set(retriggerTable(gd).obtain.map((oid) => gd.baseIdOf(oid)));
  for (const q of ps.allChess()) {
    if (!q || q.kind !== 'chess') continue;
    const qb = gd.baseIdOf(q.id);
    if (obtainBases.has(qb)) hasObtainEngine = true;
    const qRec = gd.chess(q.id);
    if (!qRec) continue;
    const qTag = classifyEngineRole(gd, qRec);
    if (qTag.isEnginePrinter) hasOwnedPrinter = true;
    if (qTag.isInBattle && qTag.targetEngineBonds.length > 0) hasInBattleEngineStacker = true;
    if ((qTag.isEnginePrinter && qTag.isPrepStart)
      || (!qTag.isRetrigger && traitsOf(gd, qRec).some(
        (t) => t.event === 'prepStart' && t.rule !== 'copyFront' && t.kind !== 'none' && t.kind !== 'stacks',
      ))) {
      hasPrepStartTrigger = true;
    }
  }
  return {
    hasActiveEngine,
    hasObtainEngine,
    hasOwnedPrinter,
    hasPrepStartTrigger,
    hasInBattleEngineStacker,
  };
}

/**
 * The snipe list's score of one shop card (85 and up), or null: a finished merge, a tier 6 (or hyper tier 5) focus /
 * active core / custom unit, a hyper seat's engine units, a bond-giving item, Doctor's Projection, a golden item merge.
 * foresightSnipeSteps acts on it alone; the prep's spending plan (botPrtsEconomy.js prtsSpendPlan) takes it as one input.
 */
export function scoreForesightSlot(m, ps, gd, slot, {
  role = 'anchor',
  focus = null,
  ownedCounts = null,
  ownedInvestBases = null,
  ownedSwire304 = 0,
  engineCtx = null,
} = {}) {
  if (!slot || !slot.id) return null;
  const price = ps.priceOf(slot);

  if (slot.kind === 'chess') {
    const rec = gd.chess(slot.id);
    if (!rec) return null;
    const tier = gd.tierOf(slot.id) || 1;
    const base = gd.baseIdOf(slot.id);
    const bonds = rec.bonds || [];
    const isFocus = !!focus && bonds.includes(focus);
    const isActiveCore = bonds.some((b) => gd.bond(b)?.isCore && ps.bonds?.[b]?.active);
    const isDiy = !!rec.diyFor;
    // row 6e: a pair held for a higher shop level (prtsHoldMerge) is no merge snipe
    const merges = prtsMergesNow(m, ps, slot.id);
    const owned = ownedCounts?.get(base) || 0;

    const policy = prtsPolicyForRole(role);
    const extras = policy.scoreForesightExtras(m, ps, gd, slot, {
      base,
      bonds,
      owned,
      merges,
      ownedInvestBases,
      ownedSwire304,
      engineBond: obtainRepeatAlliance(gd),
      swireAlterBase: SWIRE_ALTER_BASE,
      executorAlterBase: EXECUTOR_ALTER_BASE,
      visiBond: VISI_BOND,
      yanBond: 'yanShip',
    });

    let score = 0;
    if (merges) {
      if (tier >= 6 || isDiy) score = 120;
      else if (tier >= 5) score = 108;
      else if (tier >= 4 || isFocus || isActiveCore) score = 96;
      else if (tier >= 3 && m.round <= 8) score = 88;
      else if (bonds.some((b) => ENGINE_BONDS.includes(b) && ps.bonds?.[b]?.active)) score = 88;
    } else if ((isFocus || isActiveCore || isDiy) && tier >= 6) {
      score = extras.t6FocusScore;
    } else if (extras.allowTier5Focus && (isFocus || isActiveCore || isDiy) && tier >= 5 && owned >= 1) {
      score = 86;
    }

    if (extras.allowProjectionEngine && (owned === 0 || merges)
      && m.round >= 6 && m.round < gd.bossRound && (ps.lp ?? 0) >= 10) {
      const ectx = engineCtx ?? buildForesightEngineCtx(m, ps, gd);
      const tag = classifyEngineRole(gd, rec);
      if (tag.isRetrigger && (ectx.hasActiveEngine || ectx.hasObtainEngine)) {
        score = Math.max(score, 100);
      }
      if (tag.isEnginePrinter && !tag.isConverter) {
        for (const bondId of tag.targetEngineBonds) {
          if (isBondBlocked(m, gd, bondId) || !ps.bonds?.[bondId]?.active) continue;
          const bondRec = typeof gd.bond === 'function' ? gd.bond(bondId) : gd.bonds?.[bondId];
          const milestones = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
          const topMs = milestones.reduce(
            (mx, ms) => ((ms?.layer ?? 0) >= 100 ? Math.max(mx, ms.layer) : mx),
            0,
          ) || 150;
          const curLayers = ps.layers?.[bondId] ?? ps.bonds?.[bondId]?.layers ?? 0;
          if (curLayers < topMs) {
            score = Math.max(score, 100);
            break;
          }
        }
      }
      if ((tag.isCopyPrepFin && ectx.hasOwnedPrinter) || (tag.isCopyPrepStart && ectx.hasPrepStartTrigger)) {
        score = Math.max(score, 98);
      }
      if (tag.isBattleStackDoubler && m.round >= 7 && (ectx.hasInBattleEngineStacker || ectx.hasActiveEngine)) {
        score = Math.max(score, 94);
      }
      if (tag.isConverter && m.round >= 8 && ectx.hasActiveEngine) {
        score = Math.max(score, 94);
      }
    }

    if (extras.minOverrideScore > 0) {
      score = Math.max(score, extras.minOverrideScore);
    }

    // row 8d: on a seat with a re-trigger source, the engine operator she is after (botPrtsTraits.js engineTarget: the
    // highest engine value on her board, none while her LP is in danger) is a snipe in every shop she sees or foresees
    score = Math.max(score, engineSnipeScore(m, ps, slot.id));

    return score >= 85 ? { score, price, kind: 'chess', id: slot.id } : null;
  }

  if (slot.kind === 'item') {
    if (!canUseItemPiece(m, ps, slot.id)) return null;
    const rec = gd.item(slot.id);
    if (!rec) return null;
    const effKey = itemEffectKey(rec);
    let score = 0;

    if (rec.canGiveBond && m.round >= 4 && m.round < gd.bossRound) {
      score = 105;
    } else if (effKey === 'equip_round_start_upgrade_char' || effKey === 'use_equip_upgrade_char') {
      const minTier = m.round >= gd.bossRound ? 3 : 5;
      if (hasProjectionCarrier(gd, ps, rec, minTier)) score = 104;
    } else if (ps.completesItemMerge?.(slot.id) && faItemMods(rec)) {
      score = 92;
    }

    return score >= 85 ? { score, price, kind: 'item', id: slot.id } : null;
  }

  return null;
}

/**
 * Role-budgeted deterministic shop sniping: refreshes straight to confirmed merges, T6/DIY focus hits,
 * Damazti Isomorph, Doctor's Projection, or golden item merges when affordable above `reserve`.
 */
export function* foresightSnipeSteps(m, ps, { reserve = 0, role = 'anchor', maxDepth = 8, maxSnipes = 2 } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return;
  const gd = gdOf(m, ps);
  const focus = prtsState(ps).focus ?? null;
  const { depth, highBudget } = prtsPolicyForRole(role).foresightSnipeBudget(maxDepth);
  const baseBudget = 4;

  for (let snipe = 0; snipe < maxSnipes; snipe++) {
    if (freeSlot(ps.hand) < 0) break;
    // Never refresh past an affordable unbought merge already sitting in the live step-0 shop.
    const hasStep0Merge = ps.shop.slots.some((s) => s && !s.sold && s.kind === 'chess'
      && prtsMergesNow(m, ps, s.id) && ps.priceOf(s) + reserve <= ps.funds);
    if (hasStep0Merge) break;
    const freeLeft = Math.max(0, ps.shop?.freeRefreshes || 0);
    const peekDepth = Math.min(16, depth + freeLeft);
    const shops = peekFutureShops(m, ps, peekDepth);
    if (!shops.length) break;

    const ownedCounts = ownedNonGoldenCounts(gd, ps);
    const ownedInvestBases = new Set();
    let ownedSwire304 = 0;
    for (const piece of ps.allChess()) {
      const pb = gd.baseIdOf(piece.id);
      if (pb === SWIRE_ALTER_BASE) ownedSwire304++;
      if ((gd.chess(piece.id)?.bonds || []).includes(INVESTOR_BOND)) ownedInvestBases.add(pb);
    }
    const engineCtx = buildForesightEngineCtx(m, ps, gd);
    let best = null;

    for (const shop of shops) {
      const refreshCost = refreshCostForSteps(gd, ps, shop.step);
      if (refreshCost > highBudget || refreshCost + reserve > ps.funds) continue;

      for (let slotIdx = 0; slotIdx < shop.slots.length; slotIdx++) {
        const hit = scoreForesightSlot(m, ps, gd, shop.slots[slotIdx], {
          role,
          focus,
          ownedCounts,
          ownedInvestBases,
          ownedSwire304,
          engineCtx,
        });
        if (!hit) continue;
        const maxPaid = hit.score >= 98 ? highBudget : Math.min(baseBudget, highBudget);
        if (refreshCost > maxPaid) continue;
        if (refreshCost + hit.price + reserve > ps.funds) continue;
        const net = hit.score - refreshCost * 2;
        if (net < 82) continue;
        if (!best || net > best.net || (net === best.net && shop.step < best.step)) {
          best = {
            step: shop.step,
            slotIdx,
            kind: hit.kind,
            id: hit.id,
            net,
          };
        }
      }
    }

    if (!best) break;

    let reached = true;
    for (let r = 0; r < best.step; r++) {
      if (freeSlot(ps.hand) < 0) {
        reached = false;
        break;
      }
      const rCost = ps.shop.freeRefreshes > 0 ? 0 : (gd.refreshPrice ?? 2);
      if (ps.funds < rCost + reserve || !tryAction(() => ps.refresh())) {
        reached = false;
        break;
      }
      yield;
    }
    if (!reached || freeSlot(ps.hand) < 0) break;

    const liveSlot = ps.shop.slots[best.slotIdx];
    if (liveSlot && !liveSlot.sold && liveSlot.kind === best.kind && liveSlot.id === best.id
      && ps.priceOf(liveSlot) + reserve <= ps.funds) {
      if (tryAction(() => ps.buy(best.slotIdx))) {
        yield;
        if (liveSlot.kind === 'item') useImmediateConsumables(m, ps);
      }
    }
  }
}

/**
 * Foresight-gated Shop L5 -> L6 timing: levels up when an affordable T6 DIY/focus/merge jackpot
 * or Doctor's Projection/Damazti Isomorph sits immediately behind the next 1-2 L6 refreshes.
 */
export function foresightSmartLevelSix(m, ps, { reserve = 0, role = 'anchor' } = {}) {
  if (!ps) return false;
  const gd = gdOf(m, ps);
  if (ps.shop?.level !== 5 || ps.shop.level >= gd.maxShopLevel) return false;
  if (m.round < 8 || m.round >= gd.hiddenRound) return false;
  const upgradePrice = Math.max(0, ps.shop.upgradePrice || 0);
  const rolePolicy = prtsPolicyForRole(role);
  if (!rolePolicy.isLevelUpAllowed(m, ps)) return false;
  const l6Policy = rolePolicy.foresightSmartLevelSixPolicy(m, ps, gd, upgradePrice, reserve);
  if (l6Policy.denyBeforeCheck) return false;
  if ((ps.lp ?? 0) < 14 && m.round < 11) return false;

  if (upgradePrice + refreshCostForSteps(gd, ps, 1) + 4 + reserve > ps.funds) return false;

  const focus = prtsState(ps).focus ?? null;
  const ownedCounts = ownedNonGoldenCounts(gd, ps);
  if (!l6Policy.allowed) return false;
  const { peekDepth, allowTier5Spike, maxPaid } = l6Policy;

  const peekSteps = Math.min(10, peekDepth + Math.max(0, ps.shop?.freeRefreshes || 0));
  const shops = peekFutureShops(m, ps, peekSteps, { level: 6 });
  const ownedInvestBases = new Set();
  let ownedSwire304 = 0;
  for (const piece of ps.allChess()) {
    const pb = gd.baseIdOf(piece.id);
    if (pb === SWIRE_ALTER_BASE) ownedSwire304++;
    if ((gd.chess(piece.id)?.bonds || []).includes(INVESTOR_BOND)) ownedInvestBases.add(pb);
  }
  const engineCtx = buildForesightEngineCtx(m, ps, gd);
  let hasJackpot = false;

  for (const shop of shops) {
    const refreshCost = refreshCostForSteps(gd, ps, shop.step);
    if (refreshCost > maxPaid) continue;

    for (const slot of shop.slots) {
      if (!slot) continue;
      if (slot.kind === 'chess') {
        const rec = gd.chess(slot.id);
        const tier = gd.tierOf(slot.id) || 1;
        const isFocusOrCore = (rec?.bonds || []).some((b) => b === focus || (gd.bond(b)?.isCore && ps.bonds?.[b]?.active));
        const isFocusOrCoreT6 = tier >= 6 && isFocusOrCore;
        const isHyperTier5Spike = allowTier5Spike && tier >= 5 && (isFocusOrCore || !!rec?.diyFor);
        const merges = !!ps.completesChessMerge?.(slot.id);
        const price = ps.priceOf(slot);
        const isT6PairHit = merges && tier >= 6 && m.round >= 10 && upgradePrice <= 11;
        const isDiyT6LateSurplus = !!rec?.diyFor && tier >= 6 && m.round >= 13
          && ps.funds >= upgradePrice + refreshCost + price + 4 + reserve;
        if (isDiyT6LateSurplus || isT6PairHit || isFocusOrCoreT6 || isHyperTier5Spike || (merges && tier >= 5)) {
          if (upgradePrice + refreshCost + price + reserve <= ps.funds) {
            hasJackpot = true;
            break;
          }
        }
        const hit = scoreForesightSlot(m, ps, gd, slot, {
          role,
          focus,
          ownedCounts,
          ownedInvestBases,
          ownedSwire304,
          engineCtx,
        });
        if (hit && hit.score >= 98 && upgradePrice + refreshCost + hit.price + reserve <= ps.funds) {
          hasJackpot = true;
          break;
        }
      } else if (slot.kind === 'item') {
        const hit = scoreForesightSlot(m, ps, gd, slot, {
          role,
          focus,
          ownedCounts,
          ownedInvestBases,
          ownedSwire304,
          engineCtx,
        });
        if (hit && hit.score >= 104 && upgradePrice + refreshCost + hit.price + reserve <= ps.funds) {
          hasJackpot = true;
          break;
        }
      }
    }
    if (hasJackpot) break;
  }

  return hasJackpot ? tryAction(() => ps.levelUp()) : false;
}

/**
 * Check whether at least one upcoming shop within `maxDepth` rolls contains an affordable
 * stack-cycle hit under `scoreCycleShopSlot`, preventing wasted paid refreshes on dry tails.
 */
export function foresightHasCycleHit(m, ps, { maxDepth = 4, reserve = 0, profitOnly = false } = {}) {
  if (!ps) return false;
  const gd = gdOf(m, ps);
  const inv = ps.bonds?.[INVESTOR_BOND];
  const invMul = inv?.active ? (inv.tier >= 2 || (ps.layers?.[INVESTOR_BOND] || 0) >= 100 ? 3 : 2) : 1;
  const shops = peekFutureShops(m, ps, maxDepth);
  if (!shops.length) return true;

  for (const shop of shops) {
    const refreshCost = refreshCostForSteps(gd, ps, shop.step);
    const neededReserve = reserve + refreshCost;
    if (neededReserve >= ps.funds) break;
    for (const slot of shop.slots) {
      if (scoreCycleShopSlot(m, ps, gd, slot, invMul, neededReserve, profitOnly) > 0) {
        return true;
      }
      if (!profitOnly && slot?.kind === 'chess' && ps.priceOf(slot) <= ps.funds - neededReserve) {
        if (ps.completesChessMerge?.(slot.id)) return true;
        const rec = gd.chess(slot.id);
        const tag = rec ? classifyEngineRole(gd, rec) : null;
        if (tag && (tag.isConverter || tag.isCopyPrepFin)) return true;
      }
    }
  }
  return false;
}

/**
 * Check R15 Hidden Core upcoming shops for an affordable high-tier merge, Doctor's Projection,
 * or positive boss-armor DPS upgrade item, stopping wasteful 2g refreshes once dry.
 */
export function foresightBestHiddenCoreTarget(m, ps, { maxDepth = 5, reserve = 0 } = {}) {
  if (!ps || freeSlot(ps.hand) < 0) return null;
  const gd = gdOf(m, ps);
  const shops = peekFutureShops(m, ps, maxDepth);
  if (!shops.length) return null;

  const deployed = [...ps.board.values()].filter((p) => p?.kind === 'chess');
  const model = fieldModel(m, ps, true);
  const T = faRehearsalTicks(m) * TICK;

  for (const shop of shops) {
    const rCost = refreshCostForSteps(gd, ps, shop.step);
    if (rCost + reserve >= ps.funds) break;

    for (let slotIdx = 0; slotIdx < shop.slots.length; slotIdx++) {
      const slot = shop.slots[slotIdx];
      if (!slot) continue;
      const price = ps.priceOf(slot);
      if (rCost + price + reserve > ps.funds) continue;

      if (slot.kind === 'chess' && prtsMergesNow(m, ps, slot.id)) {
        return { step: shop.step, slotIdx, id: slot.id, kind: 'chess', reason: 'merge' };
      }
      if (slot.kind === 'item' && canUseItemPiece(m, ps, slot.id)) {
        const rec = gd.item(slot.id);
        if (!rec) continue;
        const effKey = itemEffectKey(rec);
        if (effKey === 'use_equip_upgrade_char' && hasProjectionCarrier(gd, ps, rec, 3)) {
          return { step: shop.step, slotIdx, id: slot.id, kind: 'item', reason: 'projection' };
        }
        if (faItemMods(rec)) {
          const mergesItem = !!ps.completesItemMerge?.(slot.id);
          for (const p of deployed) {
            if (scoreBossItemOnCarrier(m, ps, p, rec, model, T, { allowSameBase: mergesItem }) > 0) {
              return { step: shop.step, slotIdx, id: slot.id, kind: 'item', reason: 'gear' };
            }
          }
        }
      }
    }
  }

  return null;
}
