/**
 * /api/developer/keys — manage the developer's API keys.
 *
 * GET  — list keys (masked; the full key is NEVER returned after creation).
 * POST — generate a new key. Returns the full key ONCE in the response.
 *
 * Auth: requires a signed-in user with an APPROVED developer account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { sha256, randomBytes } from '@/lib/crypto'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

const VALID_SCOPES = new Set([
  'read',
  'write',
  'wallets',
  'wallets:write',
  'payments',
  'payments:write',
  'transfers',
  'identity',
  'identity:write',
])

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    if (!developer) {
      return NextResponse.json(
        { error: 'You do not have a developer account. POST /api/developer/register to apply.', requestId },
        { status: 404 },
      )
    }
    if (developer.status !== 'approved') {
      return NextResponse.json(
        { error: `Developer account is ${developer.status}. Keys are only available to approved developers.`, requestId },
        { status: 403 },
      )
    }
    const keys = await db.apiKey.findMany({
      where: { developerId: developer.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        label: true,
        keyPrefix: true,
        scopes: true,
        rateLimitPerMin: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    })
    return NextResponse.json({
      requestId,
      keys: keys.map((k) => ({
        ...k,
        scopes: parseScopes(k.scopes),
        lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
        expiresAt: k.expiresAt ? k.expiresAt.toISOString() : null,
        revokedAt: k.revokedAt ? k.revokedAt.toISOString() : null,
        createdAt: k.createdAt.toISOString(),
      })),
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

interface CreateKeyBody {
  label?: string
  scopes?: string[]
  rateLimitPerMin?: number
  expiresAt?: string // ISO
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json().catch(() => ({}))) as CreateKeyBody

    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    if (!developer) {
      return NextResponse.json(
        { error: 'You do not have a developer account.', requestId },
        { status: 404 },
      )
    }
    if (developer.status !== 'approved') {
      return NextResponse.json(
        { error: `Developer account is ${developer.status}.`, requestId },
        { status: 403 },
      )
    }

    const label = body.label?.trim() || 'Default'
    if (label.length > 80) {
      return NextResponse.json(
        { error: 'label must be ≤ 80 chars.', requestId },
        { status: 400 },
      )
    }
    const scopes = (body.scopes ?? ['read']).filter((s) => VALID_SCOPES.has(s))
    if (scopes.length === 0) {
      return NextResponse.json(
        {
          error: `scopes must be a non-empty subset of: ${[...VALID_SCOPES].join(', ')}.`,
          requestId,
        },
        { status: 400 },
      )
    }
    const rateLimitPerMin = Math.min(Math.max(body.rateLimitPerMin ?? 60, 1), 600)
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null
    if (expiresAt && expiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { error: 'expiresAt must be in the future.', requestId },
        { status: 400 },
      )
    }

    // Generate a new key: cot_live_<32hex>_<8hex>
    const key = `cot_live_${randomBytes(16).toString('hex')}_${randomBytes(4).toString('hex')}`
    const keyHash = sha256(key)
    const keyPrefix = key.slice(0, 12)

    const created = await db.apiKey.create({
      data: {
        developerId: developer.id,
        label,
        keyHash,
        keyPrefix,
        scopes: JSON.stringify(scopes),
        rateLimitPerMin,
        expiresAt,
        createdBy: me.id,
      },
    })

    await auditLog({
      action: 'developer.apikey.generate',
      entityType: 'ApiKey',
      entityId: created.id,
      actorId: me.id,
      after: { label, scopes, rateLimitPerMin, expiresAt: expiresAt?.toISOString() ?? null },
    })

    // The full key is returned ONCE. Subsequent reads return only the prefix.
    return NextResponse.json(
      {
        requestId,
        key: {
          id: created.id,
          label: created.label,
          keyPrefix: created.keyPrefix,
          scopes,
          rateLimitPerMin,
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
          createdAt: created.createdAt.toISOString(),
        },
        // Returned ONCE — store securely.
        secret: key,
      },
      { status: 201 },
    )
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    console.error('[POST /api/developer/keys]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed', requestId },
      { status },
    )
  }
}

function parseScopes(raw: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((s): s is string => typeof s === 'string')
    }
  } catch {
    /* fall through */
  }
  return raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
}
