import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/** Derive a short human label ("Chrome on macOS") from a UA string. */
function deriveDeviceLabel(ua: string): string {
  if (!ua) return 'Unknown device'
  let os = 'Unknown OS'
  if (/Windows/i.test(ua)) os = 'Windows'
  else if (/Mac OS X/i.test(ua)) os = 'macOS'
  else if (/Android/i.test(ua)) os = 'Android'
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS'
  else if (/Linux/i.test(ua)) os = 'Linux'

  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome'
  else if (/Firefox\//i.test(ua)) browser = 'Firefox'
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari'

  return `${browser} on ${os}`
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const cookieStore = await cookies()
    const nextAuthSession = cookieStore.get('next-auth.session-token')?.value
    const secureSession = cookieStore.get('__Secure-next-auth.session-token')?.value
    const currentSessionToken = secureSession || nextAuthSession

    const rows = await db.session.findMany({
      where: { userId: me.id, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    })

    return NextResponse.json({
      sessions: rows.map((s) => ({
        id: s.id,
        deviceLabel: s.userAgent ? deriveDeviceLabel(s.userAgent) : null,
        ip: s.ip ?? null,
        userAgent: s.userAgent ?? null,
        createdAt: s.createdAt.toISOString(),
        lastUsedAt: s.createdAt.toISOString(),
        expiresAt: s.expires.toISOString(),
        isCurrent: currentSessionToken
          ? s.sessionToken === currentSessionToken
          : false,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[GET /api/auth/sessions]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
