/**
 * POST /api/identity/verify — submit a document for identity verification.
 *
 * Body:
 *   {
 *     documentType: 'ghana_card' | 'passport' | 'driver_license',
 *     documentData: { documentNumber, holderName, dateOfBirth?, nationality?, gender? },
 *     images?: { frontImageRef?, backImageRef?, selfieImageRef? },
 *     providerName?: 'ghana_card_api' | 'passport' | 'manual'  // optional override
 *   }
 *
 * Auth: requires a signed-in user (`requireUser`).
 * Audit: `identity.submitted` / `identity.verified`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { requestVerification } from '@/lib/identity/service'
import type { IdentityDocumentType } from '@/lib/identity/provider'
import { newRequestId } from '@/lib/crypto'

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

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()

    const body = (await req.json().catch(() => ({}))) as VerifyBody
    if (!body.documentType || !ALLOWED_DOCUMENT_TYPES.has(body.documentType as IdentityDocumentType)) {
      return NextResponse.json(
        {
          error: 'documentType must be one of ghana_card, passport, driver_license.',
          requestId,
        },
        { status: 400 },
      )
    }
    if (!body.documentData?.documentNumber || !body.documentData?.holderName) {
      return NextResponse.json(
        { error: 'documentData.documentNumber and documentData.holderName are required.', requestId },
        { status: 400 },
      )
    }

    const xff = req.headers.get('x-forwarded-for')
    const ip = (xff ? xff.split(',')[0]!.trim() : '') || req.headers.get('x-real-ip') || null
    const userAgent = req.headers.get('user-agent') || null

    const result = await requestVerification({
      userId: me.id,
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
      actorId: me.id,
    })

    return NextResponse.json({ ok: true, requestId, ...result })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/identity/verify]', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal error', requestId },
      { status: 500 },
    )
  }
}
