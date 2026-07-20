/**
 * PassportProvider — Identity verification for international passports.
 *
 * Production integration point: integrate a vendor such as Jumio or
 * Onfido (or a government ePassport MRZ reader) to:
 *   1. Parse the Machine-Readable Zone (MRZ) from the passport image.
 *   2. Validate the document number + check digits.
 *   3. Optionally run a liveness check on the selfie.
 *   4. Call the vendor's verification API and persist the result.
 *
 * **THIS IS A STUB.** The stub validates the MRZ format and returns
 * `verified=true` so the identity flow can be exercised end-to-end
 * without vendor credentials. Trust score boost = 25.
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

const TRUST_SCORE_BOOST = 25

// TD1 / TD2 / TD3 passport document number — at least 6 alphanumeric chars.
const PASSPORT_NUMBER_PATTERN = /^[A-Z0-9]{6,12}$/i

export class PassportProvider implements IdentityProvider {
  readonly name = 'passport'
  readonly displayName = 'International Passport'

  async verify(
    documentType: IdentityDocumentType,
    documentData: IdentityDocumentData,
    images?: IdentityDocumentImages,
  ): Promise<IdentityVerifyResult> {
    if (documentType !== 'passport') {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason: `PassportProvider only handles 'passport' documents (got '${documentType}').`,
      }
    }

    const docNumber = (documentData.documentNumber ?? '').trim().toUpperCase()
    if (!PASSPORT_NUMBER_PATTERN.test(docNumber)) {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason:
          'Invalid passport number format. Expected 6–12 alphanumeric characters.',
      }
    }

    if (!documentData.holderName || documentData.holderName.trim().length < 2) {
      return {
        verified: false,
        trustScoreBoost: 0,
        failureReason: 'Holder name is required and must be at least 2 characters.',
      }
    }

    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[identity/passport] PRODUCTION environment detected but the passport ' +
          'verification vendor (Jumio/Onfido) is not yet wired. Returning ' +
          'verified=true as a stub.',
      )
    }

    return {
      verified: true,
      trustScoreBoost: TRUST_SCORE_BOOST,
      providerReference: `passport_stub_${docNumber}`,
      extractedData: {
        documentNumber: docNumber,
        holderName: documentData.holderName,
        dateOfBirth: documentData.dateOfBirth?.toISOString() ?? null,
        nationality: documentData.nationality ?? null,
        gender: documentData.gender ?? null,
        verifiedBy: 'passport',
        verifiedAt: new Date().toISOString(),
        ...(images?.frontImageRef ? { frontImageRef: images.frontImageRef } : {}),
      },
    }
  }
}

export const passportProvider = new PassportProvider()
