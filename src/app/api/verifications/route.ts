import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import {
  verificationService,
  VerificationError,
} from '@/lib/domain-engine/verification-service'
import { newIdempotencyKey, newRequestId } from '@/lib/crypto'
import type {
  VerificationBadge as VerificationBadgeType,
  VerificationCategory,
} from '@/lib/types'

export const dynamic = 'force-dynamic'

function mapVerification(v: {
  category: string
  status: string
  value: string | null
  provider: string | null
  issuedAt: Date | null
  expiresAt: Date | null
}): VerificationBadgeType {
  return {
    category: v.category as VerificationCategory,
    status: v.status as VerificationBadgeType['status'],
    value: v.value,
    provider: v.provider,
    issuedAt: v.issuedAt ? v.issuedAt.toISOString() : null,
    expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
  }
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const rows = await db.verificationBadge.findMany({
      where: { userId: me.id },
    })
    return NextResponse.json({
      verifications: rows.map(mapVerification),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/verifications]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Purchase / initiate a verification request.
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('verification.request')
    const body = await req.json()
    const { category } = body as { category: VerificationCategory }

    const idempotencyKey = newIdempotencyKey('verif')
    const result = await verificationService.requestVerification(
      me.id,
      category,
      idempotencyKey,
      me.id,
    )

    // Map the VerificationRequest → VerificationBadge shape for the UI.
    const verification: VerificationBadgeType = {
      category: result.request.category as VerificationCategory,
      status:
        result.request.state === 'verified'
          ? 'verified'
          : result.request.state === 'rejected'
            ? 'rejected'
            : result.request.state === 'expired'
              ? 'expired'
              : 'pending',
      value: null,
      provider: result.request.provider ?? null,
      issuedAt: null,
      expiresAt: result.request.expiresAt
        ? result.request.expiresAt.toISOString()
        : null,
    }
    return NextResponse.json({ verification, cost: result.cost })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    const msg = err instanceof Error ? err.message : 'Internal error'
    console.error('[POST /api/verifications]', err)
    const statusCode = err instanceof VerificationError ? err.statusCode : 500
    return NextResponse.json(
      { error: msg, requestId },
      { status: statusCode },
    )
  }
}
