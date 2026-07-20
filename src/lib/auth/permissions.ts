import { db } from '../db'
import type { Role } from '@prisma/client'

/**
 * Database-driven permission catalog.
 * Each permission has a unique key and is granted to one or more roles.
 */

export const PERMISSIONS = [
  // applications
  'application.create',
  'application.review',
  'application.cancel',
  // partnerships
  'partnership.view',
  'partnership.terminate',
  'partnership.renew',
  // wallet & payments
  'wallet.deposit',
  'wallet.withdraw',
  'wallet.withdraw.approve',
  'wallet.view.others',
  'paymentintent.view',
  // meetings
  'meeting.verify',
  'meeting.view',
  // verification
  'verification.request',
  'verification.appointment.schedule',
  'verification.appointment.complete',
  'verification.result.issue',
  // ratings
  'rating.submit',
  'rating.view',
  // swaps
  'swap.create',
  'swap.review',
  // lotteries
  'lottery.create',
  'lottery.buy',
  'lottery.draw',
  // communication
  'message.send',
  'message.report',
  'message.moderate',
  // admin
  'admin.users.manage',
  'admin.profiles.manage',
  'admin.config.edit',
  'admin.featureflags.manage',
  'admin.audit.view',
  'admin.finance.manage',
  'admin.verification.assign',
  'admin.identity.manage',
  'admin.risk.view',
  'admin.merchant.manage',
  'merchant.manage',
  // discovery
  'discovery.view',
] as const

export type PermissionKey = (typeof PERMISSIONS)[number]

const DEFAULT_ROLE_GRANTS: Record<Role, PermissionKey[]> = {
  GUEST: ['discovery.view', 'application.create'],
  USER: [
    'discovery.view', 'application.create', 'application.cancel',
    'partnership.view', 'wallet.deposit', 'wallet.withdraw',
    'meeting.verify', 'meeting.view', 'verification.request',
    'rating.submit', 'rating.view', 'swap.create', 'swap.review',
    'lottery.create', 'lottery.buy', 'message.send', 'message.report',
    'merchant.manage',
  ],
  VERIFIED_USER: [
    'discovery.view', 'application.create', 'application.cancel',
    'partnership.view', 'partnership.renew', 'wallet.deposit', 'wallet.withdraw',
    'meeting.verify', 'meeting.view', 'verification.request',
    'rating.submit', 'rating.view', 'swap.create', 'swap.review',
    'lottery.create', 'lottery.buy', 'message.send', 'message.report',
    'merchant.manage',
  ],
  MODERATOR: [
    'discovery.view', 'message.moderate', 'admin.users.manage',
    'rating.view', 'message.report', 'partnership.view',
  ],
  VERIFICATION_AGENT: [
    'verification.appointment.schedule', 'verification.appointment.complete',
    'verification.result.issue', 'admin.verification.assign',
    'discovery.view',
  ],
  FINANCE: [
    'wallet.withdraw.approve', 'wallet.view.others', 'paymentintent.view',
    'admin.finance.manage', 'admin.audit.view',
  ],
  SUPPORT: [
    'admin.users.manage', 'partnership.view', 'rating.view',
    'admin.audit.view', 'discovery.view',
  ],
  ADMIN: [
    ...new Set([
      'discovery.view', 'application.create', 'application.cancel',
      'partnership.view', 'partnership.renew', 'partnership.terminate',
      'wallet.deposit', 'wallet.withdraw', 'wallet.withdraw.approve',
      'wallet.view.others', 'paymentintent.view',
      'meeting.verify', 'meeting.view', 'verification.request',
      'verification.appointment.schedule', 'verification.appointment.complete',
      'verification.result.issue', 'rating.submit', 'rating.view',
      'swap.create', 'swap.review', 'lottery.create', 'lottery.buy',
      'lottery.draw', 'message.send', 'message.report', 'message.moderate',
      'admin.users.manage', 'admin.profiles.manage', 'admin.config.edit',
      'admin.featureflags.manage', 'admin.audit.view', 'admin.finance.manage',
      'admin.verification.assign', 'application.review',
      'admin.identity.manage', 'admin.risk.view', 'admin.merchant.manage',
      'merchant.manage',
    ]),
  ] as PermissionKey[],
  SUPER_ADMIN: [...PERMISSIONS] as PermissionKey[],
}

/** Seed the permission catalog and default role grants (idempotent). */
export async function seedPermissions(): Promise<void> {
  for (const key of PERMISSIONS) {
    await db.permission.upsert({
      where: { key },
      create: { key, description: key },
      update: { description: key },
    })
  }
  const permIds = await db.permission.findMany()
  const byKey = new Map(permIds.map((p) => [p.key, p.id]))

  for (const [role, keys] of Object.entries(DEFAULT_ROLE_GRANTS) as [Role, PermissionKey[]][]) {
    for (const key of keys) {
      const pid = byKey.get(key)
      if (!pid) continue
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role, permissionId: pid } },
        create: { roleId: role, permissionId: pid },
        update: {},
      })
    }
  }
}

const cache = new Map<string, Set<string>>()

/** Check whether a role has a permission (cached). */
export async function roleHasPermission(role: Role, key: string): Promise<boolean> {
  const cacheKey = `role:${role}`
  if (cache.has(cacheKey)) return cache.get(cacheKey)!.has(key)
  const perms = await db.rolePermission.findMany({
    where: { roleId: role },
    include: { permission: true },
  })
  const set = new Set(perms.map((p) => p.permission.key))
  cache.set(cacheKey, set)
  return set.has(key)
}

export async function userHasPermission(userId: string, key: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, status: true } })
  if (!user || user.status !== 'active') return false
  return roleHasPermission(user.role, key)
}

/** Invalidate the permission cache (call when grants change). */
export function invalidatePermissionCache(): void {
  cache.clear()
}
