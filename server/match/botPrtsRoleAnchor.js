// server/match/botPrtsRoleAnchor.js — Anchor (Unite shield + tempo carry) and Touch Support policies.
// Pure ESM (browser Worker safe): imports only botPrtsRoleBase.js and pure leaf constants from botPrtsRoles.js.

import { PrtsRoleBase } from './botPrtsRoleBase.js';
import { ROLE_POLICY } from './botPrtsRoles.js';

/**
 * Policy for PRTS Anchor seats: stabilizes early tempo, shields co-op Unite lanes,
 * prioritizes combat over unactivated economy alliances when leaking, and runs AN1/AN2/AN3/AN5.
 */
export class PrtsAnchorPolicy extends PrtsRoleBase {
  /** @returns {string} */
  get id() {
    return 'anchor';
  }

  /** @returns {readonly number[]} */
  levelTargets(_m, _ps, _ctx) {
    return ROLE_POLICY.anchor.levelTargets;
  }

  /** @returns {boolean} */
  isLevelUpAllowed(_m, ps, _ctx) {
    return !!ps?.shop;
  }

  /** @returns {boolean} */
  needsFullBoardBeforeLevel(m, _ps, r, teammateMayLeak) {
    return !m?.isSolo && r >= 5 && r <= 10 && !!teammateMayLeak;
  }

  /** @returns {boolean} */
  shouldStabilizeHold(m, ps, info) {
    if (super.shouldStabilizeHold(m, ps, info)) return true;
    if (info.nextLv === 4 && info.eliteCount === 0 && ps.funds - info.price < 4) return true;
    if (
      !m?.isSolo
      && info.eliteCount < 2
      && (ps.lp ?? 0) <= 20
      && !!info.teammateMayLeak
      && !!info.leakedLastRound
    ) {
      return true;
    }
    return false;
  }

  /** @returns {boolean} */
  focusIsEarlyAnchor(m) {
    return (m?.round ?? 0) <= 6;
  }

  /** @returns {boolean} */
  blocksLeakingEconAlliance(leaking, isActive, isEconOnly) {
    return !!leaking && !isActive && !!isEconOnly;
  }

  /** @returns {boolean} */
  defersEconBehindCombat() {
    return true;
  }

  scoreForesightExtras(m, _ps, _gd, _slot, _state) {
    const r = m?.round ?? 0;
    return {
      kind: 'anchor',
      t6FocusScore: r >= 8 ? 92 : 86,
      allowTier5Focus: r >= 8,
      allowProjectionEngine: false,
      minOverrideScore: 0,
    };
  }

  /** @returns {boolean} */
  shouldAddAnchorEngineCycle(_m, _ps) {
    return true;
  }
}

/**
 * Policy for PRTS Touch (support) seats: extends Anchor with the exact 5 support overrides
 * (L5 cap from R12+, no L6 in `prtsLevelWant`, narrower snipe budget, T6 focus thresholds,
 * and no foresight L6 before R10) while keeping anchor-only rules off.
 */
export class PrtsSupportPolicy extends PrtsAnchorPolicy {
  /** @returns {string} */
  get id() {
    return 'support';
  }

  // Support override 1: caps shop level target at 5 from R12+.
  levelTargets(_m, _ps, _ctx) {
    return ROLE_POLICY.support.levelTargets;
  }

  // Support override 2: early denial on L5 -> L6 in `prtsLevelWant`.
  allowLevelSix(_m, _ps, _ctx) {
    return { allowed: false, allowFastL6: false, earlyReturn: -1 };
  }

  // Support override 3: tighter foresight snipe budget (depth 2, highBudget 4, maxSnipes 1).
  foresightSnipeBudget(maxDepth) {
    return {
      depth: Math.min(2, maxDepth),
      highBudget: 4,
      maxSnipes: 1,
    };
  }

  // Support override 4: T6 focus score is 90 from R10+ else 84; no T5 focus snipe.
  scoreForesightExtras(m, _ps, _gd, _slot, _state) {
    const r = m?.round ?? 0;
    return {
      kind: 'support',
      t6FocusScore: r >= 10 ? 90 : 84,
      allowTier5Focus: false,
      allowProjectionEngine: false,
      minOverrideScore: 0,
    };
  }

  // Support override 5: foresight L5 -> L6 denied before R10.
  foresightSmartLevelSixPolicy(m, _ps, _gd, upgradePrice, _reserve) {
    return {
      allowed: (m?.round ?? 0) >= 10,
      denyBeforeCheck: false,
      peekDepth: upgradePrice <= 10 ? 2 : 1,
      allowTier5Spike: false,
      maxPaid: 2,
    };
  }

  // Touch does not trigger anchor-only tempo holds or board-first leveling.
  needsFullBoardBeforeLevel(_m, _ps, _r, _teammateMayLeak) {
    return false;
  }

  shouldStabilizeHold(m, ps, info) {
    return PrtsRoleBase.prototype.shouldStabilizeHold.call(this, m, ps, info);
  }

  focusIsEarlyAnchor(_m) {
    return false;
  }

  shouldAddAnchorEngineCycle(_m, _ps) {
    return false;
  }
}
