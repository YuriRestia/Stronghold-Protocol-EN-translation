// server/match/botPrtsPolicy.js — Open/Closed PRTS Role Policy Registry.
// Resolves role IDs and seats to concrete PrtsRoleBase instances without circular imports:
// `botPrtsRoles.js` stays a pure leaf with zero imports from `botPrtsPolicy.js` or `botPrtsRole*.js`.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { PrtsRoleBase } from './botPrtsRoleBase.js';
import { PrtsAnchorPolicy, PrtsSupportPolicy } from './botPrtsRoleAnchor.js';
import { PrtsHyperPolicy } from './botPrtsRoleHyper.js';
import { designatedPrtsRole, effectivePrtsRole } from './botPrtsRoles.js';

export const ANCHOR_POLICY = Object.freeze(new PrtsAnchorPolicy());
export const SUPPORT_POLICY = Object.freeze(new PrtsSupportPolicy());
export const HYPER_POLICY = Object.freeze(new PrtsHyperPolicy());

const REGISTRY = new Map([
  ['anchor', ANCHOR_POLICY],
  ['support', SUPPORT_POLICY],
  ['hyper', HYPER_POLICY],
]);

/**
 * Registers (or replaces in tests) a role policy instance in the registry.
 * @param {string} id
 * @param {PrtsRoleBase} policy
 * @returns {PrtsRoleBase}
 */
export function registerPrtsPolicy(id, policy) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError(`PRTS policy id must be a non-empty string, got ${String(id)}`);
  }
  const valid = policy instanceof PrtsRoleBase
    || (!!policy && typeof policy === 'object' && typeof policy.levelTargets === 'function' && typeof policy.judgeOrder === 'function');
  if (!valid) {
    throw new TypeError(`PRTS policy for "${id}" must extend PrtsRoleBase or implement its policy methods`);
  }
  REGISTRY.set(id, policy);
  return policy;
}

/**
 * Unregisters a role policy by id (used by tests to restore registry state).
 * @param {string} id
 * @returns {boolean}
 */
export function unregisterPrtsPolicy(id) {
  return REGISTRY.delete(id);
}

/**
 * Resolves a role id to its registered policy, falling back to `ANCHOR_POLICY`.
 * @param {string | null | undefined} role
 * @returns {PrtsRoleBase}
 */
export function prtsPolicyForRole(role) {
  return REGISTRY.get(role) ?? ANCHOR_POLICY;
}

/**
 * Resolves a seat's designated role (before LP demotion) to its policy.
 * @param {any} m
 * @param {any} ps
 * @returns {PrtsRoleBase}
 */
export function prtsDesignatedPolicy(m, ps) {
  return prtsPolicyForRole(designatedPrtsRole(m, ps));
}

/**
 * Resolves a seat's effective role (after LP/ban demotion) to its policy.
 * @param {any} m
 * @param {any} ps
 * @param {{ stance?: string, rawRole?: string | null }} [opts]
 * @returns {PrtsRoleBase}
 */
export function prtsEffectivePolicy(m, ps, opts) {
  return prtsPolicyForRole(effectivePrtsRole(m, ps, opts));
}

/**
 * Lists currently registered role policy ids.
 * @returns {string[]}
 */
export function prtsPolicyIds() {
  return [...REGISTRY.keys()];
}

/**
 * Exposes the backing registry map for `fallbackPolicy(m, ps, registry)` callers.
 * @returns {ReadonlyMap<string, PrtsRoleBase>}
 */
export function prtsPolicyRegistry() {
  return REGISTRY;
}
