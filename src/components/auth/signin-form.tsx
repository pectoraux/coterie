'use client'

import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { Sparkles, Mail, Lock, Loader2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'
import { DEMO_ACCOUNTS } from '@/lib/auth/demo-accounts'
import type { DemoAccount } from '@/lib/auth/demo-accounts'

export function SignInForm({ devMode }: { devMode: boolean }) {
  const searchParams = useSearchParams()
  const formRef = useRef<HTMLFormElement>(null)
  const [csrfToken, setCsrfToken] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Fetch CSRF token on mount — required for the native form POST
  useEffect(() => {
    fetch('/api/auth/csrf', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { csrfToken?: string }) => setCsrfToken(d.csrfToken ?? ''))
      .catch(() => {})
  }, [])

  // Display errors from NextAuth redirect (?error=...)
  useEffect(() => {
    const err = searchParams.get('error')
    if (err) {
      const messages: Record<string, string> = {
        CredentialsSignin: 'Invalid email or password.',
        Configuration: 'Authentication configuration error.',
        AccessDenied: 'Access denied.',
        Verification: 'The sign-in link is invalid or expired.',
      }
      setError(messages[err] || `Sign-in failed: ${err}`)
    }
  }, [searchParams])

  // One-click demo login: set fields + submit the form natively
  const loginAs = (acc: DemoAccount) => {
    setEmail(acc.email)
    setPassword(acc.password)
    setError(null)
    // Wait for React to flush the email/password into the DOM inputs,
    // then submit the form natively (full page POST → cookies always set).
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        formRef.current?.submit()
      })
    })
  }

  return (
    <div className="w-full max-w-sm">
      {/* Logo / tagline */}
      <div className="flex flex-col items-center text-center mb-7">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/40 ring-1 ring-emerald-500/30">
          <Sparkles className="h-7 w-7 text-gold" />
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Coterie</h1>
        <p className="mt-1 text-sm text-muted-foreground">Exclusive paid partnerships</p>
      </div>

      {/* Card */}
      <Card className="p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
        {/* Error */}
        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-600 dark:text-rose-400"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Form — native POST to NextAuth credentials callback */}
        <form ref={formRef} action="/api/auth/callback/credentials" method="POST" className="space-y-4">
          {/* Hidden fields */}
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <input type="hidden" name="callbackUrl" value="/" />
          <input type="hidden" name="remember" value="true" />

          {/* Email */}
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs">Email</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="email"
                name="email"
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

          {/* Password */}
          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-xs">Password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="pl-9"
              />
            </div>
          </div>

          {/* Submit */}
          <Button
            type="submit"
            className="w-full h-11"
            disabled={!csrfToken}
          >
            {!csrfToken ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> Loading…</>
            ) : (
              'Sign in'
            )}
          </Button>
        </form>

        {/* Demo login */}
        {devMode && (
          <div className="mt-6 pt-5 border-t border-border/50">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3">
              Demo Login
            </h3>
            <p className="text-[11px] text-muted-foreground mb-3">
              Click any account to sign in instantly. Password for all: <code className="font-mono text-foreground">demo1234</code>
            </p>
            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  onClick={() => loginAs(acc)}
                  disabled={!csrfToken}
                  className="w-full text-left rounded-lg border border-border px-3 py-2 hover:border-primary/40 hover:bg-primary/5 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate flex items-center gap-1.5">
                        {acc.name}
                        {acc.primary && (
                          <span className="text-[9px] font-bold uppercase tracking-wide text-gold bg-gold/15 px-1.5 py-0.5 rounded">
                            Primary
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">{acc.email}</div>
                    </div>
                    <span className="text-[10px] font-medium text-muted-foreground shrink-0">
                      {acc.role.replace('_', ' ')}
                    </span>
                  </div>
                  {acc.description && (
                    <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{acc.description}</div>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Footer */}
      <div className="mt-5 flex items-center justify-center gap-4 text-[11px] text-muted-foreground">
        <span>By signing in you agree to our</span>
        <a href="/terms" className="underline hover:text-foreground">Terms</a>
        <span>·</span>
        <a href="/privacy" className="underline hover:text-foreground">Privacy</a>
      </div>
    </div>
  )
}
