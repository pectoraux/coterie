/**
 * Policy Engine — barrel.
 *
 * Re-exports the full surface area:
 *   - `policyEngine` — the singleton `PolicyEngine` instance.
 *   - `PolicyEngine` class — for test instantiation.
 *   - `PolicyNotFoundError`, `PolicyTypeError` — typed errors.
 *   - Types: `PolicyCategory`, `PolicyType`, `PolicyScope`, `PolicyValue`,
 *     `PolicyContext`, `PolicyDefinition`, `PolicyRow`, `PolicyAuditAction`.
 *   - `DEFAULT_POLICIES`, `getDefaultPolicyMap` — the default catalog.
 *   - `policyCache` — low-level cache control (invalidate, etc.).
 *
 * Server-only.
 */

export {
  policyEngine,
  PolicyEngine,
  PolicyNotFoundError,
  PolicyTypeError,
  policyCache,
  DEFAULT_POLICIES,
  getDefaultPolicyMap,
} from './engine'

export type {
  PolicyCategory,
  PolicyType,
  PolicyScope,
  PolicyValue,
  PolicyContext,
  PolicyDefinition,
  PolicyRow,
  PolicyAuditAction,
} from './types'
