import { NextResponse } from 'next/server'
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

/** Mask a device fingerprint so the UI can show a hint without exposing the raw hash. */
function maskFingerprint(fp: string): string {
  if (!fp) return '••••'
  if (fp.length <= 8) return `${fp.slice(0, 2)}••••`
  return `${fp.slice(0, 4)}••••${fp.slice(-2)}`
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const rows = await db.device.findMany({
      where: { userId: me.id },
      orderBy: { lastSeenAt: 'desc' },
    })

    return NextResponse.json({
      devices: rows.map((d) => ({
        id: d.id,
        label: d.label ?? null,
        platform: d.platform ?? null,
        fingerprint: maskFingerprint(d.fingerprint),
        trusted: d.trusted,
        lastSeenAt: d.lastSeenAt.toISOString(),
        createdAt: d.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[GET /api/auth/devices]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
