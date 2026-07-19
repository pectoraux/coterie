/**
 * Admin Policy API — list/create/resolve.
 *
 * Routes:
 *   GET  /api/admin/policies                — list all policies
 *   GET  /api/admin/policies?key=X&userId=Y&role=Z&country=GH
 *                                            — resolve a single policy for a context
 *   POST /api/admin/policies                — create a new policy (admin only)
 *
 * Permission: `admin.config.edit` (reuses the existing AppConfig permission
 * key — policies are the successor to AppConfig).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { policyEngine, PolicyNotFoundError } from '@/lib/policy'
import type { PolicyCategory, PolicyType } from '@/lib/policy'
import { logger } from '@/lib/observability/logger'

export const dynamic = 'force-dynamic'

const VALID_CATEGORIES: PolicyCategory[] = [
  'partner',
  'subscription',
  'payment',
  'meeting',
  'lottery',
  'verification',
  'rating',
  'recommendation',
  'swap',
  'wallet',
  'notification',
  'moderation',
]

const VALID_TYPES: PolicyType[] = [
  'number',
  'boolean',
  'string',
  'json',
  'percentage',
]

export async function GET(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.config.edit')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const url = new URL(req.url)
  const key = url.searchParams.get('key')

  // Single-policy resolution mode.
  if (key) {
    try {
      const ctx = {
        userId: url.searchParams.get('userId') ?? undefined,
        role: url.searchParams.get('role') ?? undefined,
        country: url.searchParams.get('country') ?? undefined,
      }
      const value = await policyEngine.get(key, ctx)
      return NextResponse.json({ key, value, ctx })
    } catch (e) {
      if (e instanceof PolicyNotFoundError) {
        return NextResponse.json({ error: e.message }, { status: 404 })
      }
      logger.error('[admin/policies] resolve failed', {
        key,
        error: e instanceof Error ? e.message : String(e),
        actorId: actor.id,
      })
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Resolution failed' },
        { status: 500 },
      )
    }
  }

  // List-all mode.
  try {
    const policies = await policyEngine.listAll()
    return NextResponse.json({
      items: policies.map((p) => ({
        id: p.id,
        key: p.key,
        name: p.name,
        description: p.description,
        category: p.category,
        type: p.type,
        value: p.value,
        defaultValue: p.defaultValue,
        version: p.version,
        active: p.active,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        overrides: p.overrides.map((o) => ({
          id: o.id,
          scope: o.scope,
          scopeValue: o.scopeValue,
          value: o.value,
          reason: o.reason,
          createdBy: o.createdBy,
          createdAt: o.createdAt.toISOString(),
        })),
      })),
    })
  } catch (e) {
    logger.error('[admin/policies] list failed', {
      error: e instanceof Error ? e.message : String(e),
      actorId: actor.id,
    })
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'List failed' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.config.edit')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const {
    key,
    name,
    description,
    category,
    type,
    value,
    defaultValue,
  } = body as {
    key?: string
    name?: string
    description?: string
    category?: string
    type?: string
    value?: string
    defaultValue?: string
  }

  if (!key || !name || !category || !type || defaultValue === undefined) {
    return NextResponse.json(
      { error: 'key, name, category, type, defaultValue are required' },
      { status: 400 },
    )
  }

  if (!VALID_CATEGORIES.includes(category as PolicyCategory)) {
    return NextResponse.json(
      {
        error: `Invalid category. Valid: ${VALID_CATEGORIES.join(', ')}`,
      },
      { status: 400 },
    )
  }
  if (!VALID_TYPES.includes(type as PolicyType)) {
    return NextResponse.json(
      { error: `Invalid type. Valid: ${VALID_TYPES.join(', ')}` },
      { status: 400 },
    )
  }

  // Validate defaultValue is parseable JSON of the right type.
  try {
    JSON.parse(defaultValue)
  } catch {
    return NextResponse.json(
      { error: 'defaultValue must be valid JSON' },
      { status: 400 },
    )
  }

  try {
    await policyEngine.create(
      {
        key,
        name,
        description,
        category: category as PolicyCategory,
        type: type as PolicyType,
        defaultValue,
      },
      actor.id,
    )
    return NextResponse.json({ ok: true, key }, { status: 201 })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Create failed' },
      { status },
    )
  }
}
