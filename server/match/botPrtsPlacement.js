// server/match/botPrtsPlacement.js — Placement enhancements for PRTS:
// band_lisa (Suzuran) bottom-right onAcquire pinning, leak-responsive tight-choke candidate,
// core-bond-safe DIY carry fielding, and R15 Hidden Core item hunt hook. Pure ESM (browser Worker safe).

import {
  acquireLayers,
  LayoutPlan,
  LAYOUT_PARAMS,
  planLayoutSteps,
  rangeRec,
} from './bot.js';
import {
  basePositionClass,
  inField,
  legalTiles,
  parseKey,
  pieceDir,
  placeClass,
  tileKey,
} from './board.js';
import { computeBonds } from './bondsMeta.js';
import {
  gdOf,
  isHealerRec,
  prtsState,
  tryAction,
} from './botPrtsMacro.js';
import { prtsHiddenCoreItemHunt } from './botPrtsItems.js';

function isBlockerRec(rec) {
  return !!rec && basePositionClass(rec) === 'melee' && (rec.stats?.blockCnt ?? 1) > 0 && rec.attackKind !== 'none';
}

function planSignature(plan) {
  const dirs = plan?.dirs instanceof Map ? plan.dirs : null;
  return [...plan.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([uid, key]) => `${uid}@${key}:${dirs?.get(uid) ?? 'RIGHT'}`)
    .join(' ');
}

function buildLisaBottomRightPlan(m, ps, chosen) {
  const gd = gdOf(m, ps);
  const effect = gd.band(ps.bandId)?.effectRef ?? ps.bandId;
  if (effect !== 'band_lisa') return null;

  const focus = prtsState(ps).focus ?? null;
  let bestPiece = null;
  let bestGain = 0;

  for (const piece of chosen) {
    const rec = gd.chess(piece.id);
    if (!rec) continue;
    let total = 0;
    for (const [bondId, count] of acquireLayers(m, ps, rec)) {
      const weight = bondId === focus || ps.bonds?.[bondId]?.active ? 2 : 1;
      total += count * weight;
    }
    if (total > bestGain) {
      bestGain = total;
      bestPiece = piece;
    }
  }
  if (!bestPiece) return null;

  const rec = rangeRec(ps, gd.chess(bestPiece.id));
  const map = ps.deployMap();
  const cls = placeClass(ps, gd.chess(bestPiece.id) || rec);
  let bestTile = null;
  let bestOrder = -Infinity;

  for (const [r, c] of legalTiles(map, cls)) {
    const order = c * 100 + r;
    if (order > bestOrder) {
      bestOrder = order;
      bestTile = [tileKey(r, c), r, c];
    }
  }
  if (!bestTile) return null;

  return { piece: bestPiece, key: bestTile[0] };
}

/**
 * Normal-round candidate augmentation passed to legacy arrangeSteps: adds up to 2 high-value variants
 * (Suzuran bottom-right onAcquire pin, and tight-choke variant after any counted leak).
 */
export function* prtsCandidatePlansSteps(m, ps, chosen, plans) {
  const out = [...plans];
  const seen = new Set(out.map(planSignature));

  const appendIfUnique = (plan) => {
    if (!plan || !plan.size) return;
    const sig = planSignature(plan);
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push(plan);
  };

  const lisaTarget = buildLisaBottomRightPlan(m, ps, chosen);
  if (lisaTarget) {
    const rest = chosen.filter((p) => p.uid !== lisaTarget.piece.uid);
    const subPlan = yield* planLayoutSteps(m, ps, rest, LAYOUT_PARAMS, {
      occupied: new Set([lisaTarget.key]),
    });
    const combined = new LayoutPlan();
    combined.set(lisaTarget.piece.uid, lisaTarget.key);
    combined.dirs.set(lisaTarget.piece.uid, 'LEFT');
    for (const [uid, key] of subPlan) {
      combined.set(uid, key);
      if (subPlan.dirs?.has(uid)) combined.dirs.set(uid, subPlan.dirs.get(uid));
    }
    appendIfUnique(combined);
  }

  const prev = m.lastResults?.get(ps.playerId);
  const hadLeaks = m.round >= 4 && !!(prev?.leaked || []).some((l) => l && l.counted !== false);
  if (hadLeaks) {
    const tight = yield* planLayoutSteps(m, ps, chosen, {
      ...LAYOUT_PARAMS,
      hold: 6,
      kill: 2.2,
      secondHold: 1.0,
      healHold: 1.0,
      spread: 3,
    });
    appendIfUnique(tight);
  }

  return out;
}

function activeCoreTiers(gd, board, hand, layers, bondCountBonus) {
  const bonds = computeBonds(gd, { board, hand, layers, bondCountBonus });
  const tiers = new Map();
  for (const [id, info] of Object.entries(bonds)) {
    if (gd.bond(id)?.isCore && info?.tier > 0) tiers.set(id, info.tier);
  }
  return tiers;
}

/**
 * After rehearsed layout placement:
 * - From R9+, field any off-board elite or Tier-6 DIY carry in place of the lowest-value non-DIY normal
 *   deployed unit only when doing so preserves every active core bond tier and minimum blocker/healer coverage.
 * - On R15 Hidden Core, run prtsHiddenCoreItemHunt to spend leftover funds on combat equipment.
 */
export function prtsFinishLayout(m, ps) {
  if (!ps.isBot || ps.autoplay) return;
  const gd = gdOf(m, ps);

  if (m.round >= 9 && ps.diy) {
    const diySlots = new Set(Object.keys(ps.diy));
    const isDiyPiece = (q) => q?.kind === 'chess' && diySlots.has(gd.baseIdOf(q.id));
    const onBoardUids = new Set([...ps.board.values()].filter(isDiyPiece).map((q) => q.uid));
    const offBoardDiy = [...ps.hand, ...(ps.temp || [])]
      .filter((q) => isDiyPiece(q) && !onBoardUids.has(q.uid) && (gd.isGolden(q.id) || (gd.tierOf(q.id) || 0) >= 6))
      .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
        || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
        || a.uid - b.uid);

    for (const incoming of offBoardDiy) {
      const boardEntries = [...ps.board.entries()].filter(([, piece]) => piece?.kind === 'chess');
      const recMap = new Map(boardEntries.map(([k, piece]) => [k, gd.chess(piece.id)]));
      const blockerCount = boardEntries.filter(([k]) => isBlockerRec(recMap.get(k))).length;
      const healerCount = boardEntries.filter(([k]) => isHealerRec(recMap.get(k))).length;
      const hasTeamMedic = typeof m.teamMedicGranted === 'function' && m.teamMedicGranted();
      const incomingRec = gd.chess(incoming.id);
      const baseTiers = activeCoreTiers(gd, ps.board, ps.hand, ps.layers, ps.bondCountBonus);

      const candidates = boardEntries
        .filter(([k, piece]) => {
          if (isDiyPiece(piece) || gd.isGolden(piece.id)) return false;
          const rec = recMap.get(k);
          if (isBlockerRec(rec) && blockerCount <= 1 && !isBlockerRec(incomingRec)) return false;
          if (!hasTeamMedic && isHealerRec(rec) && healerCount <= 1 && !isHealerRec(incomingRec)) return false;
          const trialBoard = new Map(ps.board);
          trialBoard.set(k, incoming);
          const trialHand = ps.hand.map((h) => (h?.uid === incoming.uid ? piece : h));
          const afterTiers = activeCoreTiers(gd, trialBoard, trialHand, ps.layers, ps.bondCountBonus);
          for (const [bondId, tier] of baseTiers) {
            if ((afterTiers.get(bondId) || 0) < tier) return false;
          }
          return true;
        })
        .sort((a, b) => ((recMap.get(a[0])?.tier || 0) - (recMap.get(b[0])?.tier || 0))
          || ((a[1].items?.length || 0) - (b[1].items?.length || 0))
          || (a[0] < b[0] ? -1 : 1));

      for (const [key, occupant] of candidates) {
        const [r, c] = parseKey(key);
        if (!inField(r, c)) continue;
        if (tryAction(() => ps.move(incoming.uid, { area: 'board', row: r, col: c }, pieceDir(occupant)))) {
          break;
        }
      }
    }
  }

  if (m.round === gd.hiddenRound && m.round !== gd.bossRound) {
    prtsHiddenCoreItemHunt(m, ps);
  }
}
