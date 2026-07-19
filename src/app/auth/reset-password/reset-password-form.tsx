'use client'

import { useState, use } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Sparkles, Lock, Loader2, ArrowRight, AlertCircle, CheckCircle2, Eye, EyeOff,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'

interface Props {
  searchParams: Promise<{ token?: string }>
}

export default function ResetPasswordForm({ searchParams }: Props) {
  const params = use(searchParams)
  const router = useRouter()
  const token = params.token
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!token) {
      setError('Missing reset token. Use the link from your email.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.detail || 'Could not reset password.')
        return
      }
      setSuccess(true)
      // Redirect to signin after a short delay so the user sees the success state.
      setTimeout(() => {
        router.push('/auth/signin?reset=success')
      }, 1800)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="relative min-h-screen flex items-center justify-center px-4 py-10 overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-br from-emerald-950 via-emerald-900 to-background"
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 opacity-60"
        style={{
          background:
            'radial-gradient(ellipse at top, rgba(16,185,129,0.18), transparent 55%), radial-gradient(ellipse at bottom right, rgba(212,175,55,0.10), transparent 50%)',
        }}
      />
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/40 ring-1 ring-emerald-500/30">
            <Sparkles className="h-7 w-7 text-gold" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Choose a new password</h1>
          <p className="mt-1 text-sm text-muted-foreground">Your new password must be at least 8 characters.</p>
        </div>

        <Card className="p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
          {error && (
            <div
              className="mb-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
              role="alert"
              aria-live="assertive"
            >
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {success ? (
            <div className="text-center py-6 space-y-3" role="status" aria-live="polite">
              <div
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-500/30"
                aria-hidden="true"
              >
                <CheckCircle2 className="h-6 w-6 text-emerald-500" />
              </div>
              <div>
                <div className="text-sm font-medium text-foreground">Password reset</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  All your sessions have been signed out. Redirecting to sign in…
                </p>
              </div>
            </div>
          ) : !token ? (
            <div className="text-center py-6 space-y-3" role="alert">
              <AlertCircle className="h-8 w-8 mx-auto text-rose-500" aria-hidden="true" />
              <div>
                <div className="text-sm font-medium text-foreground">Missing reset token</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use the link from your reset email. The link is in the URL after <code>?token=…</code>
                </p>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link href="/auth/forgot-password">Request a new link</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-xs">New password</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="password"
                    type={show ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="pl-9 pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShow((v) => !v)}
                    aria-label={show ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                  >
                    {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm" className="text-xs">Confirm password</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="confirm"
                    type={show ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    className="pl-9"
                  />
                </div>
              </div>
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                {busy ? 'Resetting…' : 'Reset password'}
              </Button>
            </form>
          )}
        </Card>

        <p className="mt-5 text-center text-[11px] text-muted-foreground">
          <Link href="/auth/signin" className="underline-offset-2 hover:underline">
            ← Back to sign in
          </Link>
        </p>
      </div>
    </main>
  )
}
