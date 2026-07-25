import { getServerSession } from 'next-auth'
import { authOptions } from './nextauth'
import { userHasPermission } from './permissions'
import type { Role } from '@prisma/client'

export interface SessionUser { id: string; email: string; name: string; role: string; status: string }

export class AuthError extends Error {
  statusCode: number
  constructor(messageOrStatus: string | number, statusCode?: number) {
    if (typeof messageOrStatus === 'number') {
      super(statusCode ? statusCode : `Error ${messageOrStatus}`)
      this.statusCode = messageOrStatus
    } else {
      super(messageOrStatus)
      this.statusCode = statusCode ?? 401
    }
    this.name = 'AuthError'
  }
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions)
  if (!session?.user) return null
  return { id: (session.user as any).id, email: (session.user as any).email || '', name: (session.user as any).name || '', role: (session.user as any).role || 'USER', status: (session.user as any).status || 'active' }
}

export async function getCurrentUserId(): Promise<string> {
  const u = await getCurrentUser()
  if (!u) throw new AuthError('Authentication required')
  return u.id
}

export async function requireUser(): Promise<SessionUser> {
  const u = await getCurrentUser()
  if (!u) throw new AuthError('Authentication required', 401)
  if (u.status !== 'active') throw new AuthError('Account is not active', 403)
  return u
}

/**
 * Strict admin-only check.
 *
 * Only `ADMIN` and `SUPER_ADMIN` roles pass. Use this for operations that
 * affect platform configuration, security posture, or other admins — i.e.
 * things FINANCE / SUPPORT / MODERATOR must NOT be able to touch.
 *
 * For looser "elevated staff" checks, use `requirePermission('<perm.key>')`
 * with the appropriate permission key from the catalog — that respects the
 * per-role grants (FINANCE gets `admin.finance.manage`, SUPPORT gets
 * `admin.audit.view`, etc.).
 */
export async function requireAdmin(): Promise<SessionUser> {
  const u = await requireUser()
  if (u.role !== 'ADMIN' && u.role !== 'SUPER_ADMIN') {
    throw new AuthError('Admin access required', 403)
  }
  return u
}

/**
 * Require the current user to hold a specific permission key.
 *
 * Permission grants are role-based (see `DEFAULT_ROLE_GRANTS` in
 * `permissions.ts`). Regular users (`USER`, `VERIFIED_USER`, `GUEST`)
 * only have user-scoped permissions; every `admin.*` and `*.approve` /
 * `*.moderate` permission is reserved for elevated staff roles.
 *
 * Throws `AuthError(403)` if the user lacks the permission.
 */
export async function requirePermission(key: string): Promise<SessionUser> {
  const u = await requireUser()
  const ok = await userHasPermission(u.id, key)
  if (!ok) throw new AuthError('Forbidden: missing permission ' + key, 403)
  return u
}

/**
 * Require the current user to have one of the listed roles.
 *
 * Throws `AuthError(403)` if the user's role is not in the allow-list.
 */
export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  const u = await requireUser()
  if (!roles.includes(u.role as Role)) {
    throw new AuthError('Forbidden: role ' + u.role + ' not permitted', 403)
  }
  return u
}
