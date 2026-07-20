/**
 * GhanaCardProvider — Identity verification for the Ghana Card (NIA).
 *
 * Production integration point: the National Identification Authority
 * (NIA) exposes a REST API to verify the personal identification number
 * (PIN) against the national registry. The flow is:
 *
 *   1. Front-end uploads the front/back of the Ghana Card + a selfie.
 *   2. We OCR the document (or the user types the PIN manually).
 *   3. The PIN is submitted to the NIA `POST /api/v1/verify-pin` endpoint
 *      along with the holder's name + DOB. The NIA returns a verified
 *      record (name match, DOB match, status=VALID).
 *   4. On success we mark the verification `verified` and boost the
 *      trust score by 30 points.
 *
 * The Ghana Card PIN format is `<10-digit-personal-id>` (the NIA
 * personal identification number assigned at registration, sometimes
 * printed as the GHA-XXXXXXXXXX identifier). We accept either the
 * 10-digit PIN or the full GHA-prefixed form.
 *
 * **THIS IS A STUB.** In development (NODE_ENV !== 'production') the
 * stub validates the PIN format and returns `verified=true` so the
 * identity flow can be exercised end-to-end without NIA credentials.
 * In production, the stub still returns `verified=true` BUT logs a
 * warning — callers MUST wire the real API in `verifyWithNIA()` before
 * relying on this in production.
 *
 * Server-only.
 */

import type {
  IdentityDocumentType,
  IdentityDocumentData,
  IdentityDocumentImages,
  IdentityProvider,
  IdentityVerifyResult,
} from '../provider'

const TRUST_SCORE_BOOST = 30

// 10-digit personal id, optionally prefixed with `GHA-`.
const GHANA_CARD_PIN_PATTERN = /^(?:GHA-)?\d{10}$/i

export class GhanaCardProvider implements IdentityProvider {
  readonly name = 'ghana_card_api'
  readonly displayName = 'Ghana Card (NIA)'

  async verify(
    documentType: IdentityDocumentType,
    documentData: IdentityDocumentData,
    images?: IdentityDocumentImages,
  ): Promise<IdentityVerifyResult> {
    if (documentType !== 'ghana_card') {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason: `GhanaCardProvider only handles 'ghana_card' documents (got '${documentType}').`,
      }
    }

    const pin = (documentData.documentNumber ?? '').trim()
    if (!GHANA_CARD_PIN_PATTERN.test(pin)) {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason:
          'Invalid Ghana Card PIN format. Expected a 10-digit personal id (optionally prefixed with GHA-).',
      }
    }

    if (!documentData.holderName || documentData.holderName.trim().length < 2) {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason: 'Holder name is required and must be at least 2 characters.',
      }
    }

    // In production we would call the NIA API here. The stub returns
    // verified=true so the rest of the identity pipeline can be tested.
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[identity/ghana-card] PRODUCTION environment detected but the NIA ' +
          'API integration is not yet wired. Returning verified=true as a stub. ' +
          'Implement `verifyWithNIA()` before relying on this in production.',
      )
    }

    const result = await this.verifyWithNIA(pin, documentData, images)
    return result
  }

  /**
   * Stub for the NIA REST API call. Returns a sanitized "verified"
   * result with OCR-extracted fields populated from the input. Replace
   * with a real `fetch()` call to the NIA endpoint before production use.
   */
  private async verifyWithNIA(
    pin: string,
    documentData: IdentityDocumentData,
    _images?: IdentityDocumentImages,
  ): Promise<IdentityVerifyResult> {
    return {
      verified: true,
      trustScoreBoost: TRUST_SCORE_BOOST,
      providerReference: `nia_stub_${pin.slice(-4)}`,
      extractedData: {
        pin: pin.replace(/^GHA-/i, ''),
        holderName: documentData.holderName,
        dateOfBirth: documentData.dateOfBirth?.toISOString() ?? null,
        nationality: documentData.nationality ?? 'Ghanaian',
        gender: documentData.gender ?? null,
        verifiedBy: 'ghana_card_api',
        verifiedAt: new Date().toISOString(),
      },
    }
  }
}

export const ghanaCardProvider = new GhanaCardProvider()
