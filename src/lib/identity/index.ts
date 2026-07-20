/**
 * Identity & Trust Layer (L4) — barrel.
 *
 * Re-exports the public surface of the identity module so callers can
 * `import { ... } from '@/lib/identity'`.
 *
 * Server-only.
 */

export type {
  IdentityDocumentType,
  IdentityDocumentData,
  IdentityDocumentImages,
  IdentityProvider,
  IdentityVerifyResult,
} from './provider'

export {
  ghanaCardProvider,
  GhanaCardProvider,
} from './providers/ghana-card'
export { passportProvider, PassportProvider } from './providers/passport'
export {
  manualProvider,
  ManualProvider,
  MANUAL_REVIEW_TRUST_BOOST,
} from './providers/manual'
export {
  getIdentityProvider,
  providerForDocumentType,
  listIdentityProviderNames,
} from './registry'

export {
  requestVerification,
  getVerificationStatus,
  getTrustScore,
  expireVerifications,
  adminApproveManual,
  adminRejectManual,
} from './service'
export type {
  RequestVerificationInput,
  RequestVerificationResult,
  VerificationStatusResult,
  TrustScoreResult,
} from './service'
