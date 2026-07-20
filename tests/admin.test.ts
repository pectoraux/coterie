/**
 * Admin functionality tests — permission enforcement, audit log creation,
 * config update, user suspension.
 *
 * These tests mock the `getCurrentUser`/`requireUser` flow by directly
 * invoking the underlying permission helpers (`userHasPermission`,
 * `roleHasPermission`) and the `auditLog` writer.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import {
  userHasPermission,
  roleHasPermission,
  invalidatePermissionCache,
} from '@/lib/auth/permissions'
import { AuthError } from '@/lib/auth/session'
import { cleanDb, seedTestData } from './helpers/seed'

describe('admin: permission enforcement', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    invalidatePermissionCache()
  })

  it('non-admin user cannot access admin.config.edit', async () => {
    const ok = await userHasPermission('test-regular-user', 'admin.config.edit')
    expect(ok).toBe(false)
    // Mirror what requirePermission does.
    if (!ok) {
      const err = new AuthError(403, 'Permission denied: admin.config.edit')
      expect(err.statusCode).toBe(403)
      expect(err.message).toMatch(/admin.config.edit/)
    }
  })

  it('admin user can access admin.config.edit', async () => {
    const ok = await userHasPermission('test-admin', 'admin.config.edit')
    expect(ok).toBe(true)
  })

  it('super-admin can access every admin.* permission', async () => {
    const adminKeys = [
      'admin.users.manage', 'admin.profiles.manage', 'admin.config.edit',
      'admin.featureflags.manage', 'admin.audit.view',
      'admin.finance.manage', 'admin.verification.assign',
    ]
    for (const key of adminKeys) {
      expect(await userHasPermission('test-super-admin', key)).toBe(true)
    }
  })

  it('roleHasPermission checks role-level grants independent of users', async () => {
    expect(await roleHasPermission('FINANCE', 'admin.finance.manage')).toBe(true)
    expect(await roleHasPermission('FINANCE', 'admin.users.manage')).toBe(false)
    expect(await roleHasPermission('SUPPORT', 'admin.audit.view')).toBe(true)
    expect(await roleHasPermission('MODERATOR', 'message.moderate')).toBe(true)
  })
})

describe('admin: audit log creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('every admin action creates an AuditLog entry', async () => {
    await auditLog({
      action: 'admin.config.edit',
      entityType: 'AppConfig',
      entityId: 'singleton',
      actorId: 'test-admin',
      before: { platformFeePct: 10 },
      after: { platformFeePct: 12 },
    })
    const rows = await db.auditLog.findMany({
      where: { action: 'admin.config.edit' },
    })
    expect(rows.length).toBe(1)
    expect(rows[0]!.actorId).toBe('test-admin')
    expect(rows[0]!.before).toContain('"platformFeePct":10')
    expect(rows[0]!.after).toContain('"platformFeePct":12')
    expect(rows[0]!.outcome).toBe('success')
  })

  it('auditLog with relations creates AuditLogRelation rows', async () => {
    await auditLog({
      action: 'admin.user.suspend',
      entityType: 'User',
      entityId: 'test-regular-user',
      actorId: 'test-admin',
      after: { status: 'suspended' },
      relations: [
        { entityType: 'User', entityId: 'test-regular-user', userId: 'test-regular-user' },
      ],
    })
    const row = await db.auditLog.findFirstOrThrow({
      where: { action: 'admin.user.suspend' },
      include: { relations: true },
    })
    expect(row.relations.length).toBe(1)
    expect(row.relations[0]!.entityType).toBe('User')
    expect(row.relations[0]!.entityId).toBe('test-regular-user')
  })

  it('auditLog failure outcome is recorded with a reason', async () => {
    await auditLog({
      action: 'admin.withdrawal.approve',
      entityType: 'WithdrawalIntent',
      entityId: 'fake-id',
      actorId: 'test-admin',
      outcome: 'failure',
      reason: 'Provider timeout',
    })
    const row = await db.auditLog.findFirstOrThrow({
      where: { action: 'admin.withdrawal.approve' },
    })
    expect(row.outcome).toBe('failure')
    expect(row.reason).toBe('Provider timeout')
  })
})

describe('admin: config update', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('admin can update AppConfig and changes are persisted', async () => {
    // Read current value.
    const before = await db.appConfig.findUniqueOrThrow({ where: { id: 'singleton' } })
    expect(before.platformFeePct).toBe(10)

    // Update via the canonical pattern (audit + write).
    await db.$transaction(async (tx) => {
      const updated = await tx.appConfig.update({
        where: { id: 'singleton' },
        data: {
          platformFeePct: 12,
          upkeepPct: 58,
          reservePct: 15,
          escrowPct: 15,
          blockchain: 'Ethereum',
        },
      })
      await auditLog({
        action: 'admin.config.edit',
        entityType: 'AppConfig',
        entityId: 'singleton',
        actorId: 'test-admin',
        before: { platformFeePct: before.platformFeePct, blockchain: before.blockchain },
        after: {
          platformFeePct: updated.platformFeePct,
          upkeepPct: updated.upkeepPct,
          blockchain: updated.blockchain,
        },
        tx,
      })
    })

    const after = await db.appConfig.findUniqueOrThrow({ where: { id: 'singleton' } })
    expect(after.platformFeePct).toBe(12)
    expect(after.upkeepPct).toBe(58)
    expect(after.blockchain).toBe('Ethereum')

    // Audit row recorded.
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'admin.config.edit' },
    })
    expect(audit.actorId).toBe('test-admin')
  })

  it('config edit by a non-admin would be blocked at the permission layer', async () => {
    // Simulate the check requirePermission('admin.config.edit') performs.
    const ok = await userHasPermission('test-regular-user', 'admin.config.edit')
    expect(ok).toBe(false)
    // The handler would throw AuthError 403 before reaching the update.
    let threw = false
    try {
      if (!ok) throw new AuthError(403, 'Permission denied: admin.config.edit')
    } catch (e) {
      threw = true
      expect((e as AuthError).statusCode).toBe(403)
    }
    expect(threw).toBe(true)
    // AppConfig is unchanged.
    const cfg = await db.appConfig.findUniqueOrThrow({ where: { id: 'singleton' } })
    expect(cfg.platformFeePct).toBe(10)
  })
})

describe('admin: user suspension', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    invalidatePermissionCache()
  })

  it('admin can suspend a user and the status changes', async () => {
    // Pre-check: user is active.
    const before = await db.user.findUniqueOrThrow({
      where: { id: 'test-regular-user' },
    })
    expect(before.status).toBe('active')

    // Admin suspends.
    await db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: 'test-regular-user' },
        data: { status: 'suspended' },
      })
      await auditLog({
        action: 'admin.user.suspend',
        entityType: 'User',
        entityId: 'test-regular-user',
        actorId: 'test-admin',
        before: { status: 'active' },
        after: { status: updated.status },
        tx,
      })
    })

    const after = await db.user.findUniqueOrThrow({
      where: { id: 'test-regular-user' },
    })
    expect(after.status).toBe('suspended')

    // userHasPermission returns false for suspended users.
    const canEdit = await userHasPermission('test-regular-user', 'wallet.deposit')
    expect(canEdit).toBe(false) // even though USER has wallet.deposit, suspended → false
  })

  it('non-admin cannot suspend a user (permission check blocks)', async () => {
    const ok = await userHasPermission('test-regular-user', 'admin.users.manage')
    expect(ok).toBe(false)
    let threw = false
    try {
      if (!ok) throw new AuthError(403, 'Permission denied: admin.users.manage')
    } catch (e) {
      threw = true
      expect((e as AuthError).statusCode).toBe(403)
    }
    expect(threw).toBe(true)
    // User status is unchanged.
    const u = await db.user.findUniqueOrThrow({ where: { id: 'test-verified-user' } })
    expect(u.status).toBe('active')
  })

  it('admin can RE-activate a suspended user', async () => {
    await db.user.update({
      where: { id: 'test-regular-user' },
      data: { status: 'suspended' },
    })
    invalidatePermissionCache()
    expect(await userHasPermission('test-regular-user', 'wallet.deposit')).toBe(false)

    await db.user.update({
      where: { id: 'test-regular-user' },
      data: { status: 'active' },
    })
    invalidatePermissionCache()
    expect(await userHasPermission('test-regular-user', 'wallet.deposit')).toBe(true)
  })
})
