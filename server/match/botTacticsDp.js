// (fork) rlbot #197: Decision-Point tactics for every compatible prep & draft phase.
// Each tactic COMPLETELY overrides legacy (`ctx.next()` is never called and `PASS` is never returned):
//   - Raw model may ask for invalid actions: checked before/during execution.
//   - Guard against infinite spinning: 3 invalid actions in a row -> pass the phase.
//   - Strict pass semantics: when the model outputs `pass` (action 0), return `undefined` (not `PASS`),
//     so legacy never overrides the pass decision.
// Pure ESM, browser-safe, deterministic.

import { defineTactic } from './botTactics.js';
import { getModel } from './ml/modelRegistry.js';
import { mlpForward } from './ml/mlp.js';
import {
  extractDpState, extractBuyInput, extractSellInput, extractFreezeInput,
  extractEquipInput, extractOfferCandidate, extractCardCandidate, extractBandCandidate,
  DP_SHOP_SLOTS, DP_HAND_SLOTS, DP_BOARD_SLOTS,
} from './ml/dpFeatures.js';
import { freeSlot } from './board.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };
const modelKeyParam = { type: 'string', default: 'dp', maxLen: 128 };

function pickAction(head, input, forbidden) {
  if (!head) return 0; // deterministic pass if head absent (never falls back to legacy)
  const logits = mlpForward(head, input);
  let best = -1;
  let bestV = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (forbidden.has(i)) continue;
    if (logits[i] > bestV) { bestV = logits[i]; best = i; }
  }
  return best < 0 ? 0 : best;
}

function detExpNeg(z) {
  const c = z < -16 ? -16 : z > 0 ? 0 : z;
  let v = 1 + c / 256;
  for (let k = 0; k < 8; k++) v *= v;
  return v;
}

/**
 * Grouped shop action selection: sums probability mass across the 5 buy slots (1..5) before
 * comparing against `pass` (0) and `refresh` (6), preventing 5-way argmax dilution against `pass`.
 */
function pickShopAction(head, input, forbidden) {
  if (!head) return 0;
  const logits = mlpForward(head, input);
  let maxL = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (!forbidden.has(i) && logits[i] > maxL) maxL = logits[i];
  }
  if (!Number.isFinite(maxL)) return 0;

  const pPass = forbidden.has(0) ? 0 : detExpNeg(logits[0] - maxL);
  let pBuy = 0;
  let bestBuy = 0;
  let bestBuyL = -Infinity;
  for (let i = 1; i <= DP_SHOP_SLOTS && i < logits.length; i++) {
    if (forbidden.has(i)) continue;
    pBuy += detExpNeg(logits[i] - maxL);
    if (logits[i] > bestBuyL) { bestBuyL = logits[i]; bestBuy = i; }
  }
  const pRefresh = logits.length > 6 && !forbidden.has(6) ? detExpNeg(logits[6] - maxL) : 0;

  if (pPass >= pBuy && pPass >= pRefresh) return 0;
  if (pRefresh >= pBuy && !forbidden.has(6)) return 6;
  return bestBuy;
}

function scoreCandidates(head, candidates) {
  if (!head || !candidates.length) return 0;
  let bestIdx = 0;
  let bestV = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const v = mlpForward(head, candidates[i])[0] ?? 0;
    if (v > bestV) { bestV = v; bestIdx = i; }
  }
  return bestIdx;
}

/**
 * Shared synchronous/generator phase runner with strict invalid-action guard (3 in a row -> pass)
 * and strict pass semantics (action 0 -> immediately stop without invoking legacy).
 */
function runGuardLoop(maxSteps, maxInvalid, stepFn) {
  let invalidStreak = 0;
  const forbidden = new Set();
  for (let step = 0; step < maxSteps; step++) {
    const res = stepFn(forbidden);
    if (res === 'pass') return;
    if (res === 'ok') {
      invalidStreak = 0;
      forbidden.clear();
    } else {
      invalidStreak++;
      if (invalidStreak >= maxInvalid) return;
    }
  }
}

function* runGuardLoopGen(maxSteps, maxInvalid, stepFn) {
  let invalidStreak = 0;
  const forbidden = new Set();
  for (let step = 0; step < maxSteps; step++) {
    const res = stepFn(forbidden);
    if (res === 'pass') return;
    if (res === 'ok') {
      invalidStreak = 0;
      forbidden.clear();
      yield;
    } else {
      invalidStreak++;
      if (invalidStreak >= maxInvalid) return;
    }
  }
}

export const DP_BAND = defineTactic({
  id: 'dp-band',
  describe: 'decision-point Strategy pick overriding legacy completely',
  params: { modelKey: modelKeyParam },
  at: {
    pickBand(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const gd = ps?.gd || m.gd;
      const ids = gd.bandIds().filter((id) => !gd.bandBondIds(id).some((b) => gd.modeInactiveBonds.has(b)));
      if (!ids.length) return gd.defaultBandId;
      const head = getModel(p.modelKey)?.heads?.band ?? null;
      if (!head) return ids[0];
      const st = extractDpState(m, ps);
      const idx = scoreCandidates(head, ids.map((id) => extractBandCandidate(st, gd, id)));
      return ids[idx] ?? ids[0];
    },
  },
});

export const DP_CARD = defineTactic({
  id: 'dp-card',
  describe: 'decision-point Improv card pick overriding legacy completely',
  params: { modelKey: modelKeyParam },
  at: {
    pickCard(ctx) {
      const { match: m, player: ps, params: p, args: [cards, available] } = ctx;
      const avail = available || [];
      if (!avail.length) return 0;
      const head = getModel(p.modelKey)?.heads?.card ?? null;
      if (!head) return avail[0];
      const gd = ps?.gd || m.gd;
      const st = extractDpState(m, ps);
      const idx = scoreCandidates(head, avail.map((j) => extractCardCandidate(st, gd, cards?.[j])));
      return avail[idx] ?? avail[0];
    },
  },
});

export const DP_OFFERS = defineTactic({
  id: 'dp-offers',
  describe: 'decision-point reward offer pick overriding legacy completely',
  params: { modelKey: modelKeyParam },
  suppressPreamble: true,
  at: {
    takeOffers(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const head = getModel(p.modelKey)?.heads?.offer ?? null;
      const gd = ps?.gd || m.gd;
      for (let guard = 0; guard < 8 && ps.offers.length; guard++) {
        const offer = ps.offers[0];
        const legal = [];
        for (let i = 0; i < (offer.slots || []).length; i++) {
          if (offer.slots[i] && !offer.slots[i].sold) legal.push(i);
        }
        if (!legal.length) { ps.offers.shift(); ps.dirty?.(); continue; }
        let pick = legal[0];
        if (head) {
          const st = extractDpState(m, ps);
          const idx = scoreCandidates(head, legal.map((i) => extractOfferCandidate(st, gd, offer.slots[i])));
          pick = legal[idx] ?? legal[0];
        }
        if (!ok(() => ps.pickReward(pick))) { ps.offers.shift(); ps.dirty?.(); }
      }
      return undefined;
    },
  },
});

export const DP_SELL = defineTactic({
  id: 'dp-sell',
  describe: 'decision-point bench sell overriding legacy completely with 3-invalid guard and strict pass',
  params: { modelKey: modelKeyParam },
  at: {
    sellJunk(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const head = getModel(p.modelKey)?.heads?.sell ?? null;
      runGuardLoop(10, 3, (forbidden) => {
        const act = pickAction(head, extractSellInput(m, ps), forbidden);
        if (act === 0) return 'pass';
        const slotIdx = act - 1;
        const piece = slotIdx >= 0 && slotIdx < DP_HAND_SLOTS ? ps.hand[slotIdx] : null;
        if (!piece || piece.kind !== 'chess' || !ok(() => ps.sell(piece.uid))) {
          forbidden.add(act);
          return 'invalid';
        }
        return 'ok';
      });
      return undefined;
    },
  },
});

function executeBuyAction(ps, act) {
  if (act === 0) return 'pass';
  if (act === 6) return ok(() => ps.refresh()) ? 'ok' : 'invalid';
  const slotIdx = act - 1;
  if (slotIdx < 0 || slotIdx >= DP_SHOP_SLOTS) return 'invalid';
  const sl = ps.shop.slots[slotIdx];
  if (!sl || sl.sold) return 'invalid';
  if (ps.priceOf(sl) > ps.funds) return 'invalid';
  if (sl.kind === 'chess' && freeSlot(ps.hand) < 0 && !ps.completesChessMerge(sl.id)) return 'invalid';
  if (sl.kind === 'item' && freeSlot(ps.hand) < 0) return 'invalid';
  return ok(() => ps.buy(slotIdx)) ? 'ok' : 'invalid';
}

export const DP_BUY = defineTactic({
  id: 'dp-buy',
  describe: 'decision-point buy/refresh loop overriding legacy completely with 3-invalid guard and strict pass',
  params: { modelKey: modelKeyParam },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p, args: [opts] } = ctx;
      if (opts?.fillOnly) return undefined;
      const head = getModel(p.modelKey)?.heads?.buy ?? null;
      yield* runGuardLoopGen(40, 3, (forbidden) => {
        const act = pickShopAction(head, extractBuyInput(m, ps), forbidden);
        const res = executeBuyAction(ps, act);
        if (res === 'invalid') forbidden.add(act);
        return res;
      });
      return undefined;
    },
  },
});

export const DP_PLAN_SPEND = defineTactic({
  id: 'dp-plan-spend',
  describe: 'disables legacy planSpendSteps so legacy never injects post-buy-loop purchases',
  at: {
    *planSpendSteps() {
      yield* [];
      return undefined;
    },
  },
});

export const DP_LEVEL = defineTactic({
  id: 'dp-level',
  describe: 'decision-point level-up overriding legacy completely with 3-invalid guard and strict pass',
  params: { modelKey: modelKeyParam },
  at: {
    levelUp(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const head = getModel(p.modelKey)?.heads?.level ?? null;
      runGuardLoop(6, 3, (forbidden) => {
        const act = pickAction(head, extractDpState(m, ps), forbidden);
        if (act === 0) return 'pass';
        if (act !== 1 || ps.offers.length || !ok(() => ps.levelUp())) {
          forbidden.add(act);
          return 'invalid';
        }
        return 'ok';
      });
      return undefined;
    },
  },
});

export const DP_SPEND = defineTactic({
  id: 'dp-spend',
  describe: 'decision-point end-of-prep spend overriding legacy completely with 3-invalid guard and strict pass',
  params: { modelKey: modelKeyParam },
  at: {
    spendDown(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const bundle = getModel(p.modelKey);
      const head = bundle?.heads?.spend ?? bundle?.heads?.buy ?? null;
      runGuardLoop(8, 3, (forbidden) => {
        const act = pickShopAction(head, extractBuyInput(m, ps), forbidden);
        const res = executeBuyAction(ps, act);
        if (res === 'invalid') forbidden.add(act);
        return res;
      });
      return undefined;
    },
  },
});

export const DP_FREEZE = defineTactic({
  id: 'dp-freeze',
  describe: 'decision-point freeze toggle overriding legacy completely',
  params: { modelKey: modelKeyParam },
  at: {
    maybeFreeze(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const head = getModel(p.modelKey)?.heads?.freeze ?? null;
      runGuardLoop(1, 3, (forbidden) => {
        const act = pickAction(head, extractFreezeInput(m, ps), forbidden);
        if (act === 0) return 'pass';
        if (act !== 1 || ps.shop.frozen || !ok(() => ps.freeze())) {
          forbidden.add(act);
          return 'invalid';
        }
        return 'ok';
      });
      return undefined;
    },
  },
});

export const DP_EQUIP = defineTactic({
  id: 'dp-equip',
  describe: 'decision-point item equip overriding legacy completely with 3-invalid guard and strict pass',
  params: { modelKey: modelKeyParam },
  suppressPreamble: true,
  at: {
    equipItems(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const head = getModel(p.modelKey)?.heads?.equip ?? null;
      runGuardLoop(12, 3, (forbidden) => {
        const item = [...ps.hand, ...(ps.temp || [])].find((it) => it && it.kind === 'item');
        if (!item) return 'pass';
        const act = pickAction(head, extractEquipInput(m, ps, item), forbidden);
        if (act === 0) return 'pass';
        if (act === 9) {
          if (!ok(() => ps.destroy(item.uid))) { forbidden.add(act); return 'invalid'; }
          return 'ok';
        }
        const unitIdx = act - 1;
        const units = [...ps.board.values()].filter((u) => u && u.kind === 'chess');
        const target = unitIdx >= 0 && unitIdx < DP_BOARD_SLOTS ? units[unitIdx] : null;
        if (!target || !ok(() => ps.equip(item.uid, target.uid))) {
          forbidden.add(act);
          return 'invalid';
        }
        return 'ok';
      });
      return undefined;
    },
  },
});

export const DP_TACTICS = Object.freeze([
  DP_BAND, DP_CARD, DP_OFFERS, DP_SELL, DP_BUY, DP_PLAN_SPEND, DP_LEVEL, DP_SPEND, DP_FREEZE, DP_EQUIP,
]);

/** Convenience builder for profile tactic entries using registered model key `modelKey`. */
export const dpProfileTactics = (modelKey = 'dp') =>
  DP_TACTICS.map((t) => (t === DP_PLAN_SPEND ? { tactic: t.id } : { tactic: t.id, params: { modelKey } }));
