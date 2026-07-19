/**
 * ManualProvider — admin-driven identity verification (beta launch).
 *
 * Used during the beta phase before the Ghana Card / passport vendor
 * integrations are wired. The user uploads their document; an
 * `VERIFICATION_AGENT` or `ADMIN` reviews it manually and approves or
 * rejects. The provider itself returns `verified=false` and
 * `trustScoreBoost=0` — the actual verification is performed by the
 * admin PATCH `/api/admin/identity` endpoint, which sets the
 * `IdentityVerification.status` to `verified` and assigns the boost.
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

export const MANUAL_REVIEW_TRUST_BOOST = 20

export class ManualProvider implements IdentityProvider {
  readonly name = 'manual'
  readonly displayName = 'Manual Review (Beta)'

  async verify(
    documentType: IdentityDocumentType,
    documentData: IdentityDocumentData,
    images?: IdentityDocumentImages,
  ): Promise<IdentityVerifyResult> {
    // Always queue for manual review — do NOT mark verified here.
    return {
      verified: false,
      trustScoreBoost: 0,
      providerReference: `manual_review_${Date.now()}`,
      failureReason: 'Queued for manual review by an admin.',
      extractedData: {
        documentType,
        holderName: documentData.holderName,
        documentNumberMasked: maskDocumentNumber(documentData.documentNumber),
        dateOfBirth: documentData.dateOfBirth?.toISOString() ?? null,
        nationality: documentData.nationality ?? null,
        gender: documentData.gender ?? null,
        images: {
          frontImageRef: images?.frontImageRef ?? null,
          backImageRef: images?.backImageRef ?? null,
          selfieImageRef: images?.selfieImageRef ?? null,
        },
        queuedAt: new Date().toISOString(),
      },
    }
  }
}

function maskDocumentNumber(num: string): string {
  const s = (num ?? '').trim()
  if (s.length <= 4) return '****'
  return `${s.slice(0, 2)}***${s.slice(-2)}`
}

export const manualProvider = new ManualProvider()
