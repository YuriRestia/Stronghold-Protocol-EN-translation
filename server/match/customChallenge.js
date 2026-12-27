// (fork, YuriRestia#122) Server-side Custom Challenge runtime: DIY/loadout enforcement,
// startRound jump, start gifts, prep/battle end stops, and goal evaluation.

import { PHASE } from '../../shared/constants.js';
import { diySlotIds, diySlot } from '../../shared/diy.js';
import { evaluateCustomChallenge } from '../../shared/customChallenge.js';

/** Apply `challenge.start.forcedDiy` (tier bans + forced slots) onto `ps` before `initDiyStock`. */
export function enforceChallengeDiy(ps, challenge, data, kitted = null) {
  const fd = challenge?.start?.forcedDiy;
  if (!ps || ps.isBot || !fd) return;
  const cur = ps.diy ? { ...ps.diy } : {};
  const ids = diySlotIds(data);
  if (fd.banTier5 || fd.banTier6) {
    for (const slotId of ids) {
      const meta = diySlot(slotId, data);
      if (meta && ((fd.banTier5 && meta.tier === 5) || (fd.banTier6 && meta.tier === 6))) {
        delete cur[slotId];
      }
    }
  }
  for (const [slotId, pick] of Object.entries(fd.slots || {})) {
    const meta = diySlot(slotId, data);
    if (!meta || !pick) continue;
    if ((fd.banTier5 && meta.tier === 5) || (fd.banTier6 && meta.tier === 6)) continue;
    cur[slotId] = { ...pick };
  }
  ps.setDiy(Object.keys(cur).length ? cur : null, kitted ? { kitted } : undefined);
}

/** Overlay `challenge.start.forcedLoadouts` onto `ps` (at setup and after any `Match.setLoadout`). */
export function enforceChallengeLoadout(ps, challenge) {
  const fl = challenge?.start?.forcedLoadouts;
  if (!ps || ps.isBot || !fl || !Object.keys(fl).length) return;
  ps.setLoadout(fl, undefined, { merge: true });
}

/** Deliver all starting gifts (operators, items, alliance stacks, funds) onto `ps` once. */
export function deliverChallengeGifts(m, ps, challenge) {
  if (!ps || !challenge?.start) return;
  const s = challenge.start;
  for (const g of s.giftChess || []) {
    for (let k = 0; k < (g.count || 1); k++) ps.acquireChess(g.id, { source: 'challenge' });
  }
  for (const g of s.giftItems || []) {
    for (let k = 0; k < (g.count || 1); k++) ps.acquireItem(g.id, { source: 'challenge', requirePool: false, offStock: true });
  }
  for (const g of s.giftStacks || []) {
    if (!m.gd.bond(g.bondId)) continue;
    if (Array.isArray(m.staticInactiveBonds) && m.staticInactiveBonds.includes(g.bondId)) continue;
    ps.addLayers(g.bondId, g.count, { reason: 'challenge' });
  }
  if (Number.isInteger(s.overrideFunds) && s.overrideFunds >= 0) ps.funds = s.overrideFunds;
  else if (s.giftFunds > 0) ps.funds += s.giftFunds;
  ps.checkItemMerges();
  ps.recompute();
}

/** Install round-jump, gift delivery, and `endAt.kind === 'prep'` stop onto Match `m`. */
export function installCustomChallenge(m, challenge) {
  if (!m || !challenge) return;
  m._challengeHighestPrep = 0;
  m._challengeGiftsGiven = false;
  m._challengeBossCleared = false;

  const startRound = challenge.start?.startRound || 1;
  const startShopLevel = challenge.start?.startShopLevel || 1;
  if (startRound > 1 || startShopLevel > 1) {
    const origStartRound = m.startRound.bind(m);
    let started = false;
    m.startRound = (r, after) => {
      if (!started && r === 1) {
        started = true;
        if (startShopLevel > 1) {
          for (const ps of m.alivePlayers()) {
            if (ps.isBot) continue;
            const lv = Math.min(startShopLevel, m.gd.maxShopLevel);
            ps.shop.level = lv;
            ps._openLevelSlots();
            ps.shop.upgradePrice = ps.upgradeBaseOf(lv);
          }
        }
        const out = origStartRound(startRound, after);
        if (startShopLevel > 1) {
          for (const ps of m.alivePlayers()) {
            if (ps.isBot) continue;
            ps.shop.upgradePrice = ps.upgradeBaseOf(ps.shop.level);
          }
        }
        return out;
      }
      return origStartRound(r, after);
    };
  }

  const forcedBandId = challenge.start?.forcedBandId;
  if (forcedBandId && m.gd.band(forcedBandId)) {
    const origEnterBandDraft = m.enterBandDraft.bind(m);
    m.enterBandDraft = (...args) => {
      const out = origEnterBandDraft(...args);
      if (m.phase === PHASE.BAND_DRAFT && m.draft) {
        for (const ps of m.order) {
          if (!ps.isBot && !m.draft.picks?.[ps.playerId]) m._applyBand(ps, forcedBandId);
        }
      }
      return out;
    };
  }

  const origEnterPrep = m.enterPrep.bind(m);
  m.enterPrep = (...args) => {
    const res = origEnterPrep(...args);
    if (m.round > m._challengeHighestPrep) m._challengeHighestPrep = m.round;
    if (!m._challengeGiftsGiven && m.round === startRound) {
      m._challengeGiftsGiven = true;
      for (const ps of m.alivePlayers()) {
        if (!ps.isBot) deliverChallengeGifts(m, ps, challenge);
      }
      m.markPublic();
      for (const ps of m.order) m.markPrivate(ps);
    }
    if (challenge.endAt?.kind === 'prep' && m.round >= challenge.endAt.round && !m.ended && !m.disposed) {
      m.finish({ victory: true, reason: 'challenge_end' });
    }
    return res;
  };
}

/** Evaluate a finished match against `m.customChallenge`. */
export function evaluateMatchChallenge(m, outcome) {
  const ch = m?.customChallenge;
  if (!ch) return null;
  const ps = m.order.find((p) => !p.isBot) || m.order[0];
  const abandoned = outcome?.reason === 'abandoned';
  const alive = !abandoned && !!ps?.alive && outcome?.reason !== 'eliminated' && outcome?.reason !== 'defeat';
  const bossRound = m.gd?.bossRound ?? 14;
  const hiddenRound = m.gd?.hiddenRound ?? 15;
  const roundsPassed = !alive && ps?.eliminatedRound != null
    ? Math.max(0, ps.eliminatedRound - 1)
    : abandoned || outcome?.reason === 'defeat' || outcome?.reason === 'eliminated'
      ? Math.max(0, m.round - 1)
      : outcome?.reason === 'challenge_end' && ch.endAt?.kind === 'prep'
        ? Math.max(0, m.round - 1)
        : (m.phase === PHASE.PREP ? Math.max(0, m.round - 1) : m.round);

  const bossCleared = !!(m._challengeBossCleared || m.hiddenReached || (outcome?.victory && roundsPassed >= bossRound));
  const hiddenCleared = !!(outcome?.hiddenCleared || (outcome?.victory && m.hiddenReached && roundsPassed >= hiddenRound));

  const operatorCopies = {};
  for (const c of ch.goals?.minOperatorCopies || []) {
    const rec = ps?.gd?.chess(c.id) || m.gd.chess(c.id);
    if (rec?.isGolden) operatorCopies[c.id] = ps?.challengeStats?.operatorEliteCopies?.[c.id] || 0;
    else operatorCopies[c.id] = ps?.challengeStats?.operatorBaseCopies?.[m.gd.baseIdOf(c.id)] || 0;
  }
  const itemCopies = {};
  for (const c of ch.goals?.minItemCopies || []) {
    const rec = m.gd.item(c.id);
    if (rec?.isGolden) itemCopies[c.id] = ps?.challengeStats?.itemEliteCopies?.[c.id] || 0;
    else itemCopies[c.id] = ps?.challengeStats?.itemBaseCopies?.[rec?.baseId || c.id] || 0;
  }

  const res = evaluateCustomChallenge(ch, {
    alive,
    endedReason: outcome?.reason ?? null,
    highestPrepRound: m._challengeHighestPrep || 0,
    roundsPassed,
    bossCleared,
    hiddenCleared,
    bossSeconds: Number.isFinite(m.finalAssaultSec) ? m.finalAssaultSec : null,
    hiddenBossSeconds: Number.isFinite(m.hiddenCoreSec) ? m.hiddenCoreSec : null,
    bossHpPct: Number.isFinite(m.finalAssaultHpPct) ? m.finalAssaultHpPct : null,
    hiddenBossHpPct: Number.isFinite(m.hiddenCoreHpPct) ? m.hiddenCoreHpPct : null,
    layers: ps?.layers || {},
    leaks: ps?.stats?.leaks || 0,
    fundsGained: ps?.stats?.fundsGained || 0,
    manualRefreshes: ps?.challengeStats?.manualRefreshes || 0,
    operatorBuys: ps?.challengeStats?.operatorBuys || 0,
    shopLevel: ps?.shop?.level || 1,
    operatorCopies,
    itemCopies,
  });

  return {
    id: ch.id,
    rev: ch.rev,
    name: ch.name,
    ...res,
  };
}
