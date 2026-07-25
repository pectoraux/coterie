'use client'
import { useCallback } from 'react'
import { toast } from 'sonner'

export function useSignout() {
  const signOutCurrent = useCallback(async () => {
    toast.success('Signed out')
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' })
      const { csrfToken } = await csrfRes.json()
      await fetch('/api/auth/signout', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, callbackUrl: '/auth/signin' }), credentials: 'include' })
    } catch {}
    window.location.href = '/auth/signin'
  }, [])

  const signOutEverywhere = useCallback(async () => {
    try { await fetch('/api/auth/signout-everywhere', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include' }) } catch {}
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' })
      const { csrfToken } = await csrfRes.json()
      await fetch('/api/auth/signout', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, callbackUrl: '/auth/signin' }), credentials: 'include' })
    } catch {}
    toast.success('Signed out everywhere')
    window.location.href = '/auth/signin'
  }, [])

  return { signOutCurrent, signOutEverywhere }
}
