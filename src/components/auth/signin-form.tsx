'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import Link from 'next/link'
import { Sparkles, Mail, Lock, Loader2, ArrowRight, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { DEMO_ACCOUNTS } from '@/lib/auth/demo-accounts'
import type { DemoAccount } from '@/lib/auth/demo-accounts'

interface Props {
  devMode: boolean
}

export function SignInForm({ devMode }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  // Show error from URL (e.g. ?error=CredentialsSignin)
  useEffect(() => {
    const err = searchParams.get('error')
    if (err) {
      setError('Invalid email or password.')
    }
  }, [searchParams])

  // Fetch CSRF token for the hidden form field
  const [csrfToken, setCsrfToken] = useState('')
  useEffect(() => {
    fetch('/api/auth/csrf', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setCsrfToken(d.csrfToken || ''))
      .catch(() => {})
  }, [])

  // Submit handler — native form POST (most reliable for setting cookies)
  const submit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault()
      if (!csrfToken) {
        setError('Loading… please try again.')
        return
      }
      setError(null)
      setBusy(true)
      // Native form POST to NextAuth credentials callback.
      // This does a full page navigation, which reliably sets the session cookie.
      // On success → redirects to callbackUrl (/).
      // On failure → redirects back to /auth/signin?error=CredentialsSignin
      if (formRef.current) {
        formRef.current.action = '/api/auth/callback/credentials'
        formRef.current.method = 'POST'
        formRef.current.submit()
      }
    },
    [csrfToken],
  )

  // Demo login — set email/password, wait for React to flush, then submit
  const loginAs = useCallback((acc: DemoAccount) => {
    setEmail(acc.email)
    setPassword(acc.password)
    setRemember(true)
    setError(null)
    // Wait for React to flush the input values into the DOM
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (formRef.current) {
          formRef.current.action = '/api/auth/callback/credentials'
          formRef.current.method = 'POST'
          formRef.current.submit()
        }
      })
    })
  }, [])

  return (
    <div className="w-full max-w-sm">
      {/* Logo */}
      <div className="flex flex-col items-center text-center mb-7">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/40 ring-1 ring-emerald-500/30">
          <Sparkles className="h-7 w-7 text-gold" />
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Coterie</h1>
        <p className="mt-1 text-sm text-muted-foreground">Exclusive paid partnerships</p>
      </div>

      {/* Form card */}
      <Card className="p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
        <form ref={formRef} onSubmit={submit} className="space-y-4">
          {/* Hidden fields for NextAuth */}
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <input type="hidden" name="callbackUrl" value="/" />
          <input type="hidden" name="remember" value={String(remember)} />

          {/* Error */}
          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </div>
          )}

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
            <div className="flex items-center justify-between">
              <Label htmlFor="password" className="text-xs">Password</Label>
              <Link href="/auth/forgot-password" className="text-xs text-muted-foreground hover:text-foreground">
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="password"
                name="password"
                ref={passwordRef}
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

          {/* Remember */}
          <div className="flex items-center gap-2">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(v) => setRemember(v === true)}
            />
            <Label htmlFor="remember" className="text-xs cursor-pointer">Remember me on this device</Label>
          </div>

          {/* Submit */}
          <Button type="submit" disabled={busy || !csrfToken} className="w-full h-11">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Sign in <ArrowRight className="h-4 w-4" /></>}
          </Button>
        </form>
      </Card>

      {/* Demo login (dev only) */}
      {devMode && (
        <div className="mt-6">
          <div className="flex items-center gap-2 mb-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground font-medium">Demo Login</span>
            <div className="h-px flex-1 bg-border" />
          </div>
          <div className="space-y-1.5 max-h-[40vh] overflow-y-auto pr-1">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                onClick={() => loginAs(acc)}
                disabled={busy}
                className={cn(
                  'w-full flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all hover:border-primary/40 hover:bg-accent/50 disabled:opacity-50',
                  acc.primary ? 'border-gold/30 bg-gold/5' : 'border-border',
                )}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium truncate">{acc.name}</span>
                    {acc.primary && <Badge className="bg-gold/15 text-gold-foreground dark:text-gold border-gold/30 text-[9px] h-4 px-1">primary</Badge>}
                  </div>
                  <div className="text-muted-foreground truncate">{acc.email} · demo1234</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="mt-6 flex items-center justify-center gap-4 text-xs text-muted-foreground">
        <Link href="/auth/forgot-password">Forgot password?</Link>
        <span>·</span>
        <Link href="#">Terms</Link>
        <span>·</span>
        <Link href="#">Privacy</Link>
      </div>
    </div>
  )
}
