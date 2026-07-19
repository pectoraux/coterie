/**
 * Admin Policy detail API — read one, update value, deactivate.
 *
 * Routes:
 *   GET    /api/admin/policies/[id]  — policy detail + audit history
 *   PATCH  /api/admin/policies/[id]  — update value (creates a new version)
 *   DELETE /api/admin/policies/[id]  — deactivate (soft delete)
 *
 * The `[id]` segment accepts either the policy `id` (cuid) OR its `key`
 * (dot-notation) for ergonomic access from the admin UI.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { policyEngine, PolicyNotFoundError } from '@/lib/policy'
import { logger } from '@/lib/observability/logger'

export const dynamic = 'force-dynamic'

async function resolveKey(idOrKey: string): Promise<string | null> {
  // Try by key first (cheaper + more common from the admin UI).
  // Fall back to id lookup.
  const { db } = await import('@/lib/db')
  const byKey = await db.policy.findUnique({ where: { key: idOrKey } })
  if (byKey) return byKey.key
  const byId = await db.policy.findUnique({ where: { id: idOrKey } })
  return byId?.key ?? null
}

export async function GET(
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

  try {
    const policy = await policyEngine.getDetail(key)
    return NextResponse.json({
      policy: {
        id: policy.id,
        key: policy.key,
        name: policy.name,
        description: policy.description,
        category: policy.category,
        type: policy.type,
        value: policy.value,
        defaultValue: policy.defaultValue,
        version: policy.version,
        active: policy.active,
        createdAt: policy.createdAt.toISOString(),
        updatedAt: policy.updatedAt.toISOString(),
        overrides: policy.overrides.map((o) => ({
          id: o.id,
          scope: o.scope,
          scopeValue: o.scopeValue,
          value: o.value,
          reason: o.reason,
          createdBy: o.createdBy,
          createdAt: o.createdAt.toISOString(),
        })),
        auditLogs: policy.auditLogs.map((a) => ({
          id: a.id,
          action: a.action,
          version: a.version,
          before: a.before,
          after: a.after,
          actorId: a.actorId,
          reason: a.reason,
          createdAt: a.createdAt.toISOString(),
        })),
      },
    })
  } catch (e) {
    if (e instanceof PolicyNotFoundError) {
      return NextResponse.json({ error: e.message }, { status: 404 })
    }
    logger.error('[admin/policies/[id]] GET failed', {
      id,
      error: e instanceof Error ? e.message : String(e),
      actorId: actor.id,
    })
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Lookup failed' },
      { status: 500 },
    )
  }
}

export async function PATCH(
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
  const { value, reason } = body as { value?: unknown; reason?: string }
  if (value === undefined) {
    return NextResponse.json(
      { error: 'value is required' },
      { status: 400 },
    )
  }

  try {
    await policyEngine.set(key, value, reason, actor.id)
    return NextResponse.json({ ok: true, key })
  } catch (e) {
    if (e instanceof PolicyNotFoundError) {
      return NextResponse.json({ error: e.message }, { status: 404 })
    }
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Update failed' },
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

  try {
    await policyEngine.deactivate(key, actor.id)
    return NextResponse.json({ ok: true, key, active: false })
  } catch (e) {
    if (e instanceof PolicyNotFoundError) {
      return NextResponse.json({ error: e.message }, { status: 404 })
    }
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Deactivation failed' },
      { status },
    )
  }
}
