/**
 * Admin Policy overrides API — add / remove.
 *
 * Routes:
 *   POST   /api/admin/policies/[id]/overrides   — add or replace an override
 *   DELETE /api/admin/policies/[id]/overrides   — remove an override
 *
 * Body (POST):
 *   { scope: 'global' | 'country' | 'role' | 'user',
 *     scopeValue?: string | null,
 *     value: <any>,
 *     reason?: string }
 *
 * Query (DELETE):
 *   ?scope=user&scopeValue=<userId>
 *
 * The `[id]` segment accepts either the policy `id` (cuid) OR its `key`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { policyEngine, PolicyNotFoundError } from '@/lib/policy'
import type { PolicyScope } from '@/lib/policy'
import { logger } from '@/lib/observability/logger'

export const dynamic = 'force-dynamic'

const VALID_SCOPES: PolicyScope[] = ['global', 'country', 'role', 'user']

async function resolveKey(idOrKey: string): Promise<string | null> {
  const { db } = await import('@/lib/db')
  const byKey = await db.policy.findUnique({ where: { key: idOrKey } })
  if (byKey) return byKey.key
  const byId = await db.policy.findUnique({ where: { id: idOrKey } })
  return byId?.key ?? null
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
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

  const { id } = await ctx.params
  const key = await resolveKey(id)
  if (!key) {
    return NextResponse.json({ error: `Policy "${id}" not found` }, { status: 404 })
  }

  const body = await req.json().catch(() => ({}))
  const { scope, scopeValue, value, reason } = body as {
    scope?: string
    scopeValue?: string | null
    value?: unknown
    reason?: string
  }

  if (!scope || !VALID_SCOPES.includes(scope as PolicyScope)) {
    return NextResponse.json(
      { error: `scope must be one of: ${VALID_SCOPES.join(', ')}` },
      { status: 400 },
    )
  }
  if (value === undefined) {
    return NextResponse.json(
      { error: 'value is required' },
      { status: 400 },
    )
  }
  const scopeNorm = scope as PolicyScope
  if (scopeNorm === 'global' && scopeValue) {
    return NextResponse.json(
      { error: 'scope="global" must have null scopeValue' },
      { status: 400 },
    )
  }
  if (scopeNorm !== 'global' && !scopeValue) {
    return NextResponse.json(
      { error: `scope="${scopeNorm}" requires a scopeValue` },
      { status: 400 },
    )
  }

  try {
    await policyEngine.setOverride(
      key,
      scopeNorm,
      scopeValue ?? null,
      value,
      reason,
      actor.id,
    )
    return NextResponse.json({ ok: true, key, scope, scopeValue })
  } catch (e) {
    if (e instanceof PolicyNotFoundError) {
      return NextResponse.json({ error: e.message }, { status: 404 })
    }
    logger.error('[admin/policies/[id]/overrides] POST failed', {
      key,
      error: e instanceof Error ? e.message : String(e),
      actorId: actor.id,
    })
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Override failed' },
      { status },
    )
  }
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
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

  const { id } = await ctx.params
  const key = await resolveKey(id)
  if (!key) {
    return NextResponse.json({ error: `Policy "${id}" not found` }, { status: 404 })
  }

  const url = new URL(req.url)
  const scope = url.searchParams.get('scope')
  const scopeValue = url.searchParams.get('scopeValue')

  if (!scope || !VALID_SCOPES.includes(scope as PolicyScope)) {
    return NextResponse.json(
      { error: `scope must be one of: ${VALID_SCOPES.join(', ')}` },
      { status: 400 },
    )
  }

  try {
    await policyEngine.removeOverride(
      key,
      scope as PolicyScope,
      scopeValue,
    )
    return NextResponse.json({ ok: true, key, scope, scopeValue })
  } catch (e) {
    if (e instanceof PolicyNotFoundError) {
      return NextResponse.json({ error: e.message }, { status: 404 })
    }
    logger.error('[admin/policies/[id]/overrides] DELETE failed', {
      key,
      error: e instanceof Error ? e.message : String(e),
      actorId: actor.id,
    })
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Remove failed' },
      { status },
    )
  }
}
