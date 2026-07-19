import { getSession } from '@/lib/auth/nextauth'
import { userHasPermission } from '@/lib/auth/permissions'
import type { Role } from '@prisma/client'

/**
 * HTTP-friendly auth error. API routes should catch this and return
 * a NextResponse with the appropriate status code + message.
 */
export class AuthError extends Error {
  statusCode: number
  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'AuthError'
    this.statusCode = statusCode
  }
}

export interface CurrentUser {
  id: string
  email: string
  name: string
  role: Role
  status: string
}

/**
 * Return the logged-in user's basic info from the server session,
 * or `null` if not authenticated.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await getSession()
  const u = session?.user as
    | { id?: string; email?: string; name?: string; role?: Role; status?: string }
    | undefined
  if (!session || !u?.id || !u.email || !u.name) return null
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: (u.role as Role) ?? 'USER',
    status: u.status ?? 'active',
  }
}

/**
 * Return the current user's id, or throw a 401 AuthError.
 */
export async function getCurrentUserId(): Promise<string> {
  const u = await getCurrentUser()
  if (!u) throw new AuthError(401, 'Authentication required.')
  return u.id
}

/**
 * Require an authenticated user. Throws 401 if not signed in.
 */
export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser()
  if (!u) throw new AuthError(401, 'Authentication required.')
  if (u.status === 'suspended') throw new AuthError(403, 'Your account is suspended.')
  if (u.status === 'locked') throw new AuthError(403, 'Your account is locked.')
  return u
}

/**
 * Require that the current user has a specific permission key.
 * Throws 401 if not signed in, 403 if lacks the permission.
 */
export async function requirePermission(key: string): Promise<CurrentUser> {
  const u = await requireUser()
  const ok = await userHasPermission(u.id, key)
  if (!ok) throw new AuthError(403, `Permission denied: ${key}`)
  return u
}

/**
 * Require that the current user's role is one of the supplied roles.
 * Throws 401 if not signed in, 403 if role not in list.
 */
export async function requireRole(...roles: Role[]): Promise<CurrentUser> {
  const u = await requireUser()
  if (!roles.includes(u.role)) {
    throw new AuthError(403, `Role denied: requires one of ${roles.join(', ')}`)
  }
  return u
}

/**
 * Convenience — require ADMIN or SUPER_ADMIN.
 */
export async function requireAdmin(): Promise<CurrentUser> {
  return requireRole('ADMIN', 'SUPER_ADMIN')
}
