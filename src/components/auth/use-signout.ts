'use client'

import { useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { toast } from 'sonner'

/**
 * Sign-out helpers. `signOutCurrent` revokes the current NextAuth session
 * (which triggers the `events.signOut` callback that marks the Session row
 * `revokedAt`). `signOutEverywhere` revokes ALL the user's sessions + devices
 * server-side, then signs out locally.
 *
 * Both helpers redirect to `/auth/signin`.
 */
export function useSignout() {
  const router = useRouter()

  const signOutCurrent = useCallback(async () => {
    try {
      await signOut({ redirect: false, callbackUrl: '/auth/signin' })
      toast.success('Signed out')
      // Full page reload to clear the session cookie from the browser context.
      window.location.href = '/auth/signin'
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-out failed')
    }
  }, [])

  const signOutEverywhere = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/signout-everywhere', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: res.statusText }))
        throw new Error(err.detail || 'Could not sign out everywhere.')
      }
      const data = (await res.json()) as { revoked?: number }
      toast.success(
        `Signed out everywhere${data.revoked ? ` · ${data.revoked} session${data.revoked === 1 ? '' : 's'} revoked` : ''}`,
      )
      // The current session was also revoked server-side — call signOut to
      // clear the JWT cookie, then full reload to /auth/signin.
      await signOut({ redirect: false, callbackUrl: '/auth/signin' })
      window.location.href = '/auth/signin'
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-out failed')
    }
  }, [])

  return { signOutCurrent, signOutEverywhere }
}
