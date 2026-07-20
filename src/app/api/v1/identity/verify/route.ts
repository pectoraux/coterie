/**
 * POST /api/v1/identity/verify — submit a document for identity verification
 * via the Developer API.
 *
 * Same semantics as the in-app `/api/identity/verify` route, but authenticates
 * with a Bearer API key (scope: `identity`) instead of a session cookie.
 *
 * The verification is recorded against the developer's underlying Coterie user.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { requestVerification } from '@/lib/identity/service'
import type { IdentityDocumentType } from '@/lib/identity/provider'

export const dynamic = 'force-dynamic'

const ALLOWED_DOCUMENT_TYPES = new Set<IdentityDocumentType>([
  'ghana_card',
  'passport',
  'driver_license',
])

interface VerifyBody {
  documentType?: string
  documentData?: {
    documentNumber?: string
    holderName?: string
    dateOfBirth?: string
    nationality?: string
    gender?: string
  }
  images?: {
    frontImageRef?: string
    backImageRef?: string
    selfieImageRef?: string
  }
  providerName?: string
}

export const POST = withApiKey(['identity', 'identity:write'], async (auth, req) => {
  const body = (await req.json().catch(() => ({}))) as VerifyBody
  if (!body.documentType || !ALLOWED_DOCUMENT_TYPES.has(body.documentType as IdentityDocumentType)) {
    return Response.json(
      {
        error: 'documentType must be one of ghana_card, passport, driver_license.',
      },
      { status: 400 },
    )
  }
  if (!body.documentData?.documentNumber || !body.documentData?.holderName) {
    return Response.json(
      { error: 'documentData.documentNumber and documentData.holderName are required.' },
      { status: 400 },
    )
  }

  const xff = req.headers.get('x-forwarded-for')
  const ip = (xff ? xff.split(',')[0]!.trim() : '') || req.headers.get('x-real-ip') || null
  const userAgent = req.headers.get('user-agent') || null

  const result = await requestVerification({
    userId: auth.userId,
    documentType: body.documentType as IdentityDocumentType,
    documentData: {
      documentNumber: body.documentData.documentNumber,
      holderName: body.documentData.holderName,
      dateOfBirth: body.documentData.dateOfBirth
        ? new Date(body.documentData.dateOfBirth)
        : undefined,
      nationality: body.documentData.nationality,
      gender: body.documentData.gender,
    },
    images: body.images,
    providerName: body.providerName,
    ip,
    userAgent,
    actorId: auth.userId,
  })

  return Response.json({ ok: true, ...result }, { status: 201 })
})
