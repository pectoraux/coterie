'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  Sparkles, Mail, Loader2, ArrowRight, ArrowLeft,
  AlertCircle, CheckCircle2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!email) {
      setError('Email is required.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.detail || 'Could not send reset link.')
        return
      }
      setSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="relative min-h-screen flex items-center justify-center px-4 py-10 overflow-hidden">
      {/* Emerald gradient background (matches the signin page) */}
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
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Reset password</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            We&apos;ll email you a one-time reset link.
          </p>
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

          {sent ? (
            <div className="text-center py-6 space-y-3" role="status" aria-live="polite">
              <div
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-500/30"
                aria-hidden="true"
              >
                <CheckCircle2 className="h-6 w-6 text-emerald-500" />
              </div>
              <div>
                <div className="text-sm font-medium text-foreground">Check your email</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  If an account exists for <span className="font-medium text-foreground">{email}</span>,
                  a reset link is on its way. The link expires in 15 minutes.
                </p>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link href="/auth/signin">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
                </Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-xs">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@coterie.app"
                    className="pl-9"
                  />
                </div>
              </div>
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                {busy ? 'Sending…' : 'Send reset link'}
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
