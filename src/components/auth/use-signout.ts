'use client'

import { useCallback } from 'react'
import { signOut } from 'next-auth/react'
import { toast } from 'sonner'

/**
 * Sign-out helpers.
 *
 * Both use `redirect: true` — a full page navigation that reliably clears
 * the session cookie. No fetch, no router.push, no window.location hack.
 * The browser follows the 302 to /auth/signin and the cookie is gone.
 */
export function useSignout() {
  const signOutCurrent = useCallback(async () => {
    try {
      toast.success('Signed out')
      // redirect: true → browser follows the 302 → cookie cleared → at /auth/signin
      await signOut({ redirect: true, callbackUrl: '/auth/signin' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-out failed')
    }
  }, [])

  const signOutEverywhere = useCallback(async () => {
    try {
      // Revoke all sessions server-side first
      const res = await fetch('/api/auth/signout-everywhere', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!res.ok) {
        throw new Error('Could not sign out everywhere.')
      }
      const data = (await res.json()) as { revoked?: number }
      toast.success(
        `Signed out everywhere${data.revoked ? ` · ${data.revoked} session${data.revoked === 1 ? '' : 's'} revoked` : ''}`,
      )
      // Now clear the local cookie with a full redirect
      await signOut({ redirect: true, callbackUrl: '/auth/signin' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-out failed')
    }
  }, [])

  return { signOutCurrent, signOutEverywhere }
}
