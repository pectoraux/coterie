/**
 * Identity Provider Abstraction (L4).
 *
 * Every KYC/identity-verification vendor (Ghana Card API, Jumio, Onfido,
 * manual admin review) implements the `IdentityProvider` interface so the
 * service layer (`src/lib/identity/service.ts`) can stay vendor-agnostic.
 *
 * Server-only.
 */

export type IdentityDocumentType =
  | 'ghana_card'
  | 'passport'
  | 'driver_license'

export interface IdentityDocumentData {
  /** Raw document number (will be hashed before persistence). */
  documentNumber: string
  holderName: string
  dateOfBirth?: Date
  nationality?: string
  gender?: string
}

export interface IdentityDocumentImages {
  /** Storage keys (already-uploaded, encrypted blobs). */
  frontImageRef?: string
  backImageRef?: string
  selfieImageRef?: string
}

export interface IdentityVerifyResult {
  verified: boolean
  /** OCR / lookup-extracted fields returned by the provider (sanitized). */
  extractedData?: Record<string, unknown>
  /** Provider-side reference id for the verification attempt. */
  providerReference?: string
  /** Points to add to the user's trust score on success. */
  trustScoreBoost: number
  /** Optional reason when verification failed. */
  failureReason?: string
}

export interface IdentityProvider {
  /** Stable provider id, e.g. `ghana_card_api`, `manual`. */
  readonly name: string
  /** Human-friendly display name. */
  readonly displayName: string
  /**
   * Run a verification against this provider. Should NEVER throw on
   * "verification failed" outcomes — return `{ verified: false }` with a
   * `failureReason`. Throw only on infrastructure errors (network, auth).
   */
  verify(
    documentType: IdentityDocumentType,
    documentData: IdentityDocumentData,
    images?: IdentityDocumentImages,
  ): Promise<IdentityVerifyResult>
}
