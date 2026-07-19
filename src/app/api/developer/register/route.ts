/**
 * POST /api/developer/register — apply for developer API access.
 *
 * Body:
 *   { name, email, company? }
 *
 * Auth: requires a signed-in user. The user must NOT already have a
 * developer account. The application is queued for admin approval; the
 * developer cannot create API keys until status='approved'.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

interface RegisterBody {
  name?: string
  email?: string
  company?: string
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json().catch(() => ({}))) as RegisterBody

    const name = body.name?.trim() || me.name
    const email = body.email?.trim().toLowerCase() || me.email
    if (!name || name.length < 2) {
      return NextResponse.json(
        { error: 'name is required (min 2 chars).', requestId },
        { status: 400 },
      )
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: 'A valid email is required.', requestId },
        { status: 400 },
      )
    }

    // Reject duplicates — one developer account per user.
    const existing = await db.developer.findFirst({
      where: { userId: me.id },
      select: { id: true, status: true },
    })
    if (existing) {
      return NextResponse.json(
        {
          error: `You already have a developer account (status: ${existing.status}).`,
          requestId,
        },
        { status: 409 },
      )
    }

    const developer = await db.developer.create({
      data: {
        userId: me.id,
        name,
        email,
        company: body.company?.trim() || null,
        status: 'pending',
      },
    })

    await auditLog({
      action: 'developer.register',
      entityType: 'Developer',
      entityId: developer.id,
      actorId: me.id,
      after: { name, email, company: developer.company, status: 'pending' },
    })

    return NextResponse.json(
      {
        requestId,
        developer: {
          id: developer.id,
          name: developer.name,
          email: developer.email,
          company: developer.company,
          status: developer.status,
          createdAt: developer.createdAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    console.error('[POST /api/developer/register]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

/**
 * GET /api/developer/register — fetch the current user's developer
 * registration status (or null if not yet registered).
 */
export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json({
      requestId,
      developer: developer
        ? {
            id: developer.id,
            name: developer.name,
            email: developer.email,
            company: developer.company,
            status: developer.status,
            createdAt: developer.createdAt.toISOString(),
          }
        : null,
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}
