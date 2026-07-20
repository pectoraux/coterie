'use client'

import { useCallback } from 'react'
import { signOut } from 'next-auth/react'
import { toast } from 'sonner'

export function useSignout() {
  const signOutCurrent = useCallback(async () => {
    try {
      toast.success('Signed out')
      await signOut({ callbackUrl: '/auth/signin', redirect: true })
    } catch {
      window.location.href = '/auth/signin'
    }
  }, [])

  const signOutEverywhere = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/signout-everywhere', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      toast.success(
        `Signed out everywhere${data.revoked ? ` · ${data.revoked} sessions revoked` : ''}`,
      )
      await signOut({ callbackUrl: '/auth/signin', redirect: true })
    } catch {
      window.location.href = '/auth/signin'
    }
  }, [])

  return { signOutCurrent, signOutEverywhere }
}
