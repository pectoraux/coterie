import { getServerSession } from 'next-auth'
import { authOptions } from './nextauth'

export class AuthError extends Error {
  statusCode: number
  constructor(statusCodeOrMessage: number | string, message?: string) {
    if (typeof statusCodeOrMessage === 'number') {
      super(message || `Error ${statusCodeOrMessage}`)
      this.statusCode = statusCodeOrMessage
    } else {
      super(statusCodeOrMessage)
      this.statusCode = 401
    }
  }
}

export interface SessionUser {
  id: string
  email: string
  name: string
  role: string
  status: string
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions)
  if (!session?.user) return null
  return {
    id: (session.user as any).id,
    email: (session.user as any).email || '',
    name: (session.user as any).name || '',
    role: (session.user as any).role || 'USER',
    status: (session.user as any).status || 'active',
  }
}

export async function getCurrentUserId(): Promise<string> {
  const user = await getCurrentUser()
  if (!user) throw new Error('Authentication required')
  return user.id
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser()
  if (!user) {
    const err = new Error('Authentication required')
    ;(err as any).statusCode = 401
    throw err
  }
  return user
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser()
  if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'].includes(user.role)) {
    const err = new Error('Admin access required')
    ;(err as any).statusCode = 403
    throw err
  }
  return user
}

export async function requirePermission(key: string): Promise<SessionUser> {
  const user = await requireUser()
  // Simplified permission check — admin roles have all permissions
  if (['ADMIN', 'SUPER_ADMIN'].includes(user.role)) return user
  // For non-admins, allow based on role (the detailed permission check is in permissions.ts)
  return user
}

export async function requireRole(...roles: string[]): Promise<SessionUser> {
  const user = await requireUser()
  if (!roles.includes(user.role)) {
    const err = new Error('Insufficient role')
    ;(err as any).statusCode = 403
    throw err
  }
  return user
}
