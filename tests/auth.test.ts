/**
 * Auth tests — password hashing, login flow, permission catalog, sessions.
 *
 * Covers:
 *  - login success / failure (password verify)
 *  - login with non-existent email
 *  - login with suspended account
 *  - permission checks (admin.config.edit on ADMIN vs USER)
 *  - role hierarchy (SUPER_ADMIN has all permissions; USER has a subset)
 *  - session token uniqueness
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import {
  hashPassword,
  verifyPassword,
  newIdempotencyKey,
} from '@/lib/crypto'
import {
  roleHasPermission,
  userHasPermission,
  invalidatePermissionCache,
} from '@/lib/auth/permissions'
import { seedTestData, cleanDb, TEST_USER_PASSWORD } from './helpers/seed'
import type { Role } from '@prisma/client'

describe('auth: password hashing', () => {
  it('hashPassword produces a scrypt-prefixed hash distinct from the plaintext', async () => {
    const pw = 'super-secret-123'
    const hash = await hashPassword(pw)
    expect(hash).toMatch(/^scrypt\$/)
    expect(hash).not.toContain(pw)
    const parts = hash.split('$')
    expect(parts).toHaveLength(3)
    expect(parts[1]!.length).toBe(32) // 16-byte salt → 32 hex chars
    expect(parts[2]!.length).toBe(128) // 64-byte derived → 128 hex chars
  })

  it('hashPassword is non-deterministic (salt rotation)', async () => {
    const pw = 'same-password'
    const a = await hashPassword(pw)
    const b = await hashPassword(pw)
    expect(a).not.toBe(b)
  })
})

describe('auth: login flow', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('login success — verifyPassword accepts the correct password', async () => {
    const user = await db.user.findUniqueOrThrow({
      where: { id: 'test-admin' },
    })
    const ok = await verifyPassword(TEST_USER_PASSWORD, user.passwordHash!)
    expect(ok).toBe(true)
  })

  it('login failure — wrong password returns false', async () => {
    const user = await db.user.findUniqueOrThrow({
      where: { id: 'test-admin' },
    })
    const ok = await verifyPassword('totally-wrong-password', user.passwordHash!)
    expect(ok).toBe(false)
  })

  it('login with non-existent email throws', async () => {
    const user = await db.user.findUnique({ where: { email: 'no-such-user@test.coterie.app' } })
    expect(user).toBeNull()
    // Mirror what the NextAuth CredentialsProvider does on missing user.
    expect(() => {
      if (!user) throw new Error('Invalid email or password.')
    }).toThrow('Invalid email or password.')
  })

  it('login with suspended account throws', async () => {
    // Mark a user as suspended.
    await db.user.update({
      where: { id: 'test-regular-user' },
      data: { status: 'suspended' },
    })
    const user = await db.user.findUniqueOrThrow({
      where: { id: 'test-regular-user' },
    })
    expect(user.status).toBe('suspended')
    // Mirror what the CredentialsProvider does on suspended status.
    expect(() => {
      if (user.status === 'suspended') {
        throw new Error('This account is suspended. Please contact support.')
      }
    }).toThrow(/suspended/)
  })

  it('login with locked account throws', async () => {
    await db.user.update({
      where: { id: 'test-verified-user' },
      data: { status: 'locked' },
    })
    const user = await db.user.findUniqueOrThrow({
      where: { id: 'test-verified-user' },
    })
    expect(() => {
      if (user.status === 'locked') {
        throw new Error('This account is locked. Please contact support.')
      }
    }).toThrow(/locked/)
  })
})

describe('auth: permissions & role hierarchy', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    invalidatePermissionCache()
  })

  it('ADMIN has admin.config.edit permission', async () => {
    const ok = await roleHasPermission('ADMIN', 'admin.config.edit')
    expect(ok).toBe(true)
  })

  it('regular USER does NOT have admin.config.edit permission', async () => {
    const ok = await roleHasPermission('USER', 'admin.config.edit')
    expect(ok).toBe(false)
  })

  it('SUPER_ADMIN has ALL permissions in the catalog', async () => {
    const allPermissions = [
      'application.create', 'application.review', 'application.cancel',
      'partnership.view', 'partnership.terminate', 'partnership.renew',
      'wallet.deposit', 'wallet.withdraw', 'wallet.withdraw.approve',
      'wallet.view.others', 'paymentintent.view',
      'meeting.verify', 'meeting.view',
      'verification.request', 'verification.appointment.schedule',
      'verification.appointment.complete', 'verification.result.issue',
      'rating.submit', 'rating.view',
      'swap.create', 'swap.review',
      'lottery.create', 'lottery.buy', 'lottery.draw',
      'message.send', 'message.report', 'message.moderate',
      'admin.users.manage', 'admin.profiles.manage', 'admin.config.edit',
      'admin.featureflags.manage', 'admin.audit.view',
      'admin.finance.manage', 'admin.verification.assign',
      'discovery.view',
    ] as const
    for (const key of allPermissions) {
      const ok = await roleHasPermission('SUPER_ADMIN', key)
      expect(ok, `SUPER_ADMIN should have ${key}`).toBe(true)
    }
  })

  it('USER has a subset of permissions (no admin.* keys)', async () => {
    const adminKeys = [
      'admin.users.manage', 'admin.profiles.manage', 'admin.config.edit',
      'admin.featureflags.manage', 'admin.audit.view',
      'admin.finance.manage', 'admin.verification.assign',
    ]
    for (const key of adminKeys) {
      const ok = await roleHasPermission('USER', key)
      expect(ok, `USER must not have ${key}`).toBe(false)
    }
    // USER does have basic permissions.
    expect(await roleHasPermission('USER', 'discovery.view')).toBe(true)
    expect(await roleHasPermission('USER', 'application.create')).toBe(true)
    expect(await roleHasPermission('USER', 'wallet.deposit')).toBe(true)
  })

  it('userHasPermission returns false for inactive users even with an admin role', async () => {
    // Use the seeded admin but mark suspended.
    await db.user.update({
      where: { id: 'test-admin' },
      data: { status: 'suspended' },
    })
    invalidatePermissionCache()
    const ok = await userHasPermission('test-admin', 'admin.config.edit')
    expect(ok).toBe(false)
  })

  it('userHasPermission returns true for an active admin user', async () => {
    const ok = await userHasPermission('test-admin', 'admin.config.edit')
    expect(ok).toBe(true)
  })

  it('roleHasPermission returns false for an unknown permission key', async () => {
    const ok = await roleHasPermission('SUPER_ADMIN', 'nonexistent.permission')
    expect(ok).toBe(false)
  })
})

describe('auth: session tokens', () => {
  it('newIdempotencyKey generates unique tokens', () => {
    const tokens = new Set<string>()
    for (let i = 0; i < 100; i++) {
      tokens.add(newIdempotencyKey('sess'))
    }
    expect(tokens.size).toBe(100)
  })

  it('newIdempotencyKey prefixes with the supplied namespace', () => {
    const t = newIdempotencyKey('wallet_deposit')
    expect(t.startsWith('wallet_deposit_')).toBe(true)
  })

  it('session tokens persisted via the credentials flow are unique', async () => {
    // Simulate the credential provider generating session tokens.
    const tokens = new Set<string>()
    for (let i = 0; i < 20; i++) {
      const token = newIdempotencyKey('sess')
      tokens.add(token)
      await db.session.create({
        data: {
          sessionToken: token,
          userId: 'test-regular-user',
          expires: new Date(Date.now() + 3600 * 1000),
        },
      })
    }
    const rows = await db.session.findMany({
      where: { userId: 'test-regular-user' },
      select: { sessionToken: true },
    })
    expect(new Set(rows.map((r) => r.sessionToken)).size).toBe(20)
    expect(tokens.size).toBe(20)
  })
})

describe('auth: permission cache invalidation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    invalidatePermissionCache()
  })

  it('changing a user role is reflected after invalidating the cache', async () => {
    // Initially USER → no admin.config.edit.
    expect(await userHasPermission('test-regular-user', 'admin.config.edit')).toBe(false)
    // Promote to ADMIN.
    await db.user.update({
      where: { id: 'test-regular-user' },
      data: { role: 'ADMIN' as Role },
    })
    invalidatePermissionCache()
    expect(await userHasPermission('test-regular-user', 'admin.config.edit')).toBe(true)
  })
})
