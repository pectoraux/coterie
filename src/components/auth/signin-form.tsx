'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import Link from 'next/link'
import {
  Sparkles, Mail, Lock, Loader2, ArrowRight, KeyRound, AlertCircle,
  CheckCircle2, User as UserIcon, Phone, ShieldCheck, ArrowLeft,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  InputOTP, InputOTPGroup, InputOTPSlot,
} from '@/components/ui/input-otp'
import { cn } from '@/lib/utils'
import { DEMO_ACCOUNTS } from '@/lib/auth/demo-accounts'
import type { DemoAccount } from '@/lib/auth/demo-accounts'

type Provider = 'google' | 'apple' | 'github'

interface ProviderConfig {
  id: string
  label: string
  enabled: boolean
}

const PROVIDER_META: Record<Provider, { label: string; icon: React.ReactNode }> = {
  google: {
    label: 'Google',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
        <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
      </svg>
    ),
  },
  apple: {
    label: 'Apple',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
        <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.08zM12 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
      </svg>
    ),
  },
  github: {
    label: 'GitHub',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
        <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.53-1.34-1.3-1.7-1.3-1.7-1.06-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.04 1.78 2.73 1.27 3.4.97.11-.75.41-1.27.74-1.56-2.55-.29-5.24-1.28-5.24-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.05 11.05 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.4-5.25 5.69.42.36.79 1.08.79 2.18 0 1.58-.01 2.85-.01 3.24 0 .31.21.68.8.56C20.21 21.38 23.5 17.08 23.5 12 23.5 5.65 18.35.5 12 .5z" />
      </svg>
    ),
  },
}

const ROLE_GROUPS: { id: string; label: string; roles: string[] }[] = [
  { id: 'admins', label: 'Admins', roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'] },
  { id: 'staff', label: 'Staff & Agents', roles: ['VERIFICATION_AGENT'] },
  { id: 'users', label: 'Users', roles: ['VERIFIED_USER', 'USER'] },
]

function roleInGroup(role: string, group: string): boolean {
  const g = ROLE_GROUPS.find((x) => x.id === group)
  return g ? g.roles.includes(role) : false
}

function roleBadgeClass(role: string): string {
  if (['SUPER_ADMIN', 'ADMIN'].includes(role)) {
    return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  if (['FINANCE', 'MODERATOR', 'SUPPORT', 'VERIFICATION_AGENT'].includes(role)) {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
  }
  if (role === 'VERIFIED_USER') {
    return 'border-gold/40 bg-gold/10 text-gold-foreground dark:text-gold'
  }
  return 'border-border bg-muted/30 text-muted-foreground'
}

type Mode = 'password' | 'magic' | 'register'
type MfaState =
  | { kind: 'idle' }
  | { kind: 'prompt'; challengeId: string; userId: string }
  | { kind: 'verifying' }

interface Props {
  devMode: boolean
}

export function SignInForm({ devMode }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [mode, setMode] = useState<Mode>('password')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [oauthBusy, setOauthBusy] = useState<Provider | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [magicSent, setMagicSent] = useState(false)
  const [enabledProviders, setEnabledProviders] = useState<ProviderConfig[] | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [csrfToken, setCsrfToken] = useState('')

  // ── MFA state ─────────────────────────────────────────────────────────
  const [mfa, setMfa] = useState<MfaState>({ kind: 'idle' })
  const [mfaCode, setMfaCode] = useState('')
  const [mfaBackupCode, setMfaBackupCode] = useState('')
  const [useBackupCode, setUseBackupCode] = useState(false)
  // Hidden mfaToken field — set after the user solves the TOTP challenge;
  // the native form POST to /api/auth/callback/credentials includes it.
  const [mfaToken, setMfaToken] = useState('')

  // ── Registration state ────────────────────────────────────────────────
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null)
  const [registeredUserId, setRegisteredUserId] = useState<string | null>(null)
  const [devOtp, setDevOtp] = useState<string | null>(null)
  const [verifyCode, setVerifyCode] = useState('')
  const [verifyBusy, setVerifyBusy] = useState(false)

  // Fetch the NextAuth CSRF token (sets the csrf cookie + gives us the token
  // to include in the hidden form). We use a traditional HTML form POST
  // instead of next-auth/react's signIn() because signIn() uses fetch(), and
  // some browsers (especially headless / Chromium) don't reliably process
  // Set-Cookie headers from fetch responses. A native form POST causes a full
  // page navigation, and the browser always processes the 302 Set-Cookie.
  useEffect(() => {
    fetch('/api/auth/csrf', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { csrfToken?: string }) => setCsrfToken(d.csrfToken ?? ''))
      .catch(() => {})
  }, [])

  // Surface NextAuth redirect-back errors (e.g. CredentialsSignin).
  useEffect(() => {
    const errParam = searchParams.get('error')
    if (errParam) {
      const messages: Record<string, string> = {
        CredentialsSignin: 'Invalid email or password.',
        Configuration: 'Authentication configuration error. Contact support.',
        AccessDenied: 'Access denied. Your account may be suspended.',
        Verification: 'The sign-in link is invalid or has expired.',
      }
      setError(messages[errParam] || `Sign-in failed: ${errParam}`)
    }
  }, [searchParams])

  // Fetch the runtime-enabled auth provider list (one-time). The signin UI
  // renders OAuth + magic-link buttons only when their env vars are configured.
  useEffect(() => {
    let cancelled = false
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { providers?: ProviderConfig[] }) => {
        if (!cancelled && Array.isArray(d.providers)) {
          setEnabledProviders(d.providers)
        }
      })
      .catch(() => {
        if (!cancelled) setEnabledProviders([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const providerEnabled = useCallback(
    (id: string): boolean => {
      if (!enabledProviders) return false
      return enabledProviders.some((p) => p.id === id && p.enabled)
    },
    [enabledProviders],
  )

  const magicEnabled = providerEnabled('email')
  const anyOauthEnabled =
    providerEnabled('google') || providerEnabled('apple') || providerEnabled('github')
  const enabledOauthList = (['google', 'apple', 'github'] as Provider[]).filter((p) =>
    providerEnabled(p),
  )

  const submit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (!csrfToken) {
        setError('Security token not loaded yet. Please try again.')
        return
      }
      setError(null)
      setBusy(true)

      // ── MFA pre-flight: detect whether this account requires MFA. ──────
      // We do this BEFORE the native form POST so we can intercept and
      // show the TOTP input. If MFA is not required, we fall through to
      // the normal form POST (which is what the demo accounts rely on).
      if (mfaToken) {
        // Already solved the challenge — submit with the token.
        if (formRef.current) {
          formRef.current.action = '/api/auth/callback/credentials'
          formRef.current.method = 'POST'
          formRef.current.submit()
        }
        return
      }
      try {
        const pf = await fetch('/api/auth/mfa/challenge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        if (pf.status === 401) {
          setError('Invalid email or password.')
          setBusy(false)
          return
        }
        if (pf.status === 403) {
          setError('This account is locked or suspended.')
          setBusy(false)
          return
        }
        if (pf.status === 429) {
          setError('Too many attempts. Please slow down.')
          setBusy(false)
          return
        }
        if (pf.ok) {
          const data: { mfaRequired?: boolean; challengeId?: string; userId?: string } =
            await pf.json().catch(() => ({}))
          if (data.mfaRequired && data.challengeId && data.userId) {
            setMfa({ kind: 'prompt', challengeId: data.challengeId, userId: data.userId })
            setBusy(false)
            return
          }
        }
        // MFA not required — proceed with the normal native form POST.
        if (formRef.current) {
          formRef.current.action = '/api/auth/callback/credentials'
          formRef.current.method = 'POST'
          formRef.current.submit()
        }
      } catch (err) {
        // Network / parsing error — fall back to the native form POST so
        // login still works (no MFA gate).
        console.warn('[signin] MFA preflight failed:', err)
        if (formRef.current) {
          formRef.current.action = '/api/auth/callback/credentials'
          formRef.current.method = 'POST'
          formRef.current.submit()
        }
      }
    },
    [csrfToken, email, password, mfaToken],
  )

  const submitMfa = useCallback(async () => {
    if (mfa.kind !== 'prompt') return
    if (useBackupCode) {
      if (mfaBackupCode.trim().length < 6) {
        setError('Enter a backup code.')
        return
      }
    } else {
      if (mfaCode.length !== 6) {
        setError('Enter the 6-digit code from your authenticator app.')
        return
      }
    }
    setError(null)
    setMfa({ kind: 'verifying' })
    try {
      const res = await fetch('/api/auth/mfa/verify-challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: mfa.challengeId,
          token: useBackupCode ? undefined : mfaCode,
          backupCode: useBackupCode ? mfaBackupCode : undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.detail || 'Invalid or expired code.')
        setMfa({ kind: 'prompt', challengeId: mfa.challengeId, userId: mfa.userId })
        return
      }
      // MFA verified — populate the hidden mfaToken and submit the form
      // natively so the browser reliably processes the Set-Cookie.
      setMfaToken(data.mfaToken)
      setMfa({ kind: 'idle' })
      setMfaCode('')
      setMfaBackupCode('')
      // Wait one tick for state to flush into the hidden input.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (formRef.current) {
            formRef.current.action = '/api/auth/callback/credentials'
            formRef.current.method = 'POST'
            formRef.current.submit()
          }
        })
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA verification failed.')
      setMfa({ kind: 'prompt', challengeId: mfa.challengeId, userId: mfa.userId })
    }
  }, [mfa, useBackupCode, mfaCode, mfaBackupCode])

  const cancelMfa = useCallback(() => {
    setMfa({ kind: 'idle' })
    setMfaCode('')
    setMfaBackupCode('')
    setMfaToken('')
    setError(null)
    setBusy(false)
  }, [])

  const submitMagic = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setError(null)
      setBusy(true)
      try {
        const res = await signIn('email', { email, redirect: false })
        if (!res || res.error) {
          setError(res?.error || 'Could not send magic link.')
          return
        }
        setMagicSent(true)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Magic link failed.')
      } finally {
        setBusy(false)
      }
    },
    [email],
  )

  const oauth = useCallback(async (p: Provider) => {
    setError(null)
    setOauthBusy(p)
    try {
      // redirect:true is required for OAuth providers so the browser follows.
      await signIn(p, { callbackUrl: '/' })
    } catch (err) {
      setError(err instanceof Error ? err.message : `${p} sign-in failed.`)
      setOauthBusy(null)
    }
  }, [])

  const loginAs = useCallback(
    (acc: DemoAccount) => {
      setEmail(acc.email)
      setPassword(acc.password)
      setRemember(true)
      setError(null)
      setMode('password')
      setMagicSent(false)
      setMfa({ kind: 'idle' })
      setMfaToken('')
      // Wait two animation frames to ensure React has flushed the email/password
      // state into the DOM <input> values before the native form.submit() reads
      // them. requestSubmit() triggers our onSubmit handler which calls the
      // native form.submit().
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // Demo accounts never have MFA — bypass the pre-flight and POST
          // directly to keep the demo login flow one-click.
          if (formRef.current) {
            formRef.current.action = '/api/auth/callback/credentials'
            formRef.current.method = 'POST'
            formRef.current.submit()
          }
        })
      })
    },
    [],
  )

  // ── Registration flow ─────────────────────────────────────────────────
  const submitRegister = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setError(null)
      if (!email || !password || !name) {
        setError('Email, password, and name are required.')
        return
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.')
        return
      }
      setBusy(true)
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            name,
            phone: phone || undefined,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          setError(data.detail || 'Registration failed.')
          return
        }
        setRegisteredEmail(email)
        setRegisteredUserId(data.userId)
        if (data.devOtp) setDevOtp(data.devOtp)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Registration failed.')
      } finally {
        setBusy(false)
      }
    },
    [email, password, name, phone],
  )

  const submitVerify = useCallback(async () => {
    if (verifyCode.length !== 6) {
      setError('Enter the 6-digit code from your email.')
      return
    }
    if (!registeredEmail) return
    setVerifyBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: registeredEmail, code: verifyCode }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.detail || 'Invalid or expired code.')
        return
      }
      // Auto-login: native form POST to /api/auth/callback/credentials.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (formRef.current) {
            formRef.current.action = '/api/auth/callback/credentials'
            formRef.current.method = 'POST'
            formRef.current.submit()
          }
        })
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.')
    } finally {
      setVerifyBusy(false)
    }
  }, [verifyCode, registeredEmail])

  const resendVerify = useCallback(async () => {
    if (!registeredEmail) return
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: registeredEmail }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.detail || 'Could not resend.')
        return
      }
      if (data.devOtp) setDevOtp(data.devOtp)
      setError(null)
    } catch {
      /* ignore */
    }
  }, [registeredEmail])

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

      <Card className="p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
        {/* Mode toggle — Password / Magic link / Register */}
        <div className="flex rounded-lg bg-muted/50 p-1 mb-5">
          <button
            type="button"
            onClick={() => { setMode('password'); setMagicSent(false); setError(null); setMfa({ kind: 'idle' }); setMfaToken('') }}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              mode === 'password'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Lock className="h-3.5 w-3.5" /> Password
          </button>
          {magicEnabled && (
            <button
              type="button"
              onClick={() => { setMode('magic'); setMagicSent(false); setError(null) }}
              className={cn(
                'flex-1 flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                mode === 'magic'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <KeyRound className="h-3.5 w-3.5" /> Magic link
            </button>
          )}
          <button
            type="button"
            onClick={() => { setMode('register'); setMagicSent(false); setError(null); setRegisteredEmail(null); setRegisteredUserId(null); setDevOtp(null); setVerifyCode('') }}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              mode === 'register'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <UserIcon className="h-3.5 w-3.5" /> Register
          </button>
        </div>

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

        {/* ── REGISTER MODE ─────────────────────────────────────────────── */}
        {mode === 'register' && (
          <>
            {registeredEmail ? (
              <div className="space-y-4" role="status" aria-live="polite">
                <div className="text-center py-2 space-y-2">
                  <div
                    className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-500/30"
                    aria-hidden="true"
                  >
                    <Mail className="h-6 w-6 text-emerald-500" />
                  </div>
                  <div className="text-sm font-medium text-foreground">Check your email</div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    We sent a 6-digit code to{' '}
                    <span className="font-medium text-foreground">{registeredEmail}</span>.
                    Enter it below to verify your account.
                  </p>
                  {devOtp && (
                    <p className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                      <span aria-hidden>💡</span> Dev OTP: <code className="font-mono">{devOtp}</code>
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="reg-verify" className="text-xs">Verification code</Label>
                  <InputOTP
                    id="reg-verify"
                    maxLength={6}
                    value={verifyCode}
                    onChange={(v) => setVerifyCode(v)}
                    containerClassName="justify-center"
                  >
                    <InputOTPGroup>
                      <InputOTPSlot index={0} />
                      <InputOTPSlot index={1} />
                      <InputOTPSlot index={2} />
                      <InputOTPSlot index={3} />
                      <InputOTPSlot index={4} />
                      <InputOTPSlot index={5} />
                    </InputOTPGroup>
                  </InputOTP>
                </div>
                <Button
                  type="button"
                  className="w-full"
                  disabled={verifyBusy || verifyCode.length !== 6}
                  onClick={submitVerify}
                >
                  {verifyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {verifyBusy ? 'Verifying…' : 'Verify & continue'}
                </Button>
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={resendVerify}
                    className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    onClick={() => { setRegisteredEmail(null); setDevOtp(null); setVerifyCode('') }}
                    className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  >
                    ← Use a different email
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submitRegister} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="reg-name" className="text-xs">Full name</Label>
                  <div className="relative">
                    <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="reg-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Jordan Mensah"
                      className="pl-9"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-email" className="text-xs">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="reg-email"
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
                <div className="space-y-1.5">
                  <Label htmlFor="reg-password" className="text-xs">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="reg-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="pl-9"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-phone" className="text-xs">
                    Phone <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="reg-phone"
                      type="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+233244000000"
                      className="pl-9"
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    We&apos;ll send a code to verify your phone. E.164 format only.
                  </p>
                </div>
                <Button type="submit" disabled={busy} className="w-full">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                  {busy ? 'Creating account…' : 'Create account'}
                </Button>
              </form>
            )}
          </>
        )}

        {/* ── PASSWORD MODE ─────────────────────────────────────────────── */}
        {mode === 'password' && (
          <>
            {mfa.kind === 'prompt' || mfa.kind === 'verifying' ? (
              <div className="space-y-4" role="status" aria-live="polite">
                <div className="text-center py-2 space-y-2">
                  <div
                    className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-500/30"
                    aria-hidden="true"
                  >
                    <ShieldCheck className="h-6 w-6 text-emerald-500" />
                  </div>
                  <div className="text-sm font-medium text-foreground">Two-factor authentication</div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {useBackupCode
                      ? 'Enter one of your saved backup codes.'
                      : 'Enter the 6-digit code from your authenticator app.'}
                  </p>
                </div>
                {!useBackupCode ? (
                  <div className="space-y-2">
                    <Label htmlFor="mfa-code" className="text-xs">Authenticator code</Label>
                    <InputOTP
                      id="mfa-code"
                      maxLength={6}
                      value={mfaCode}
                      onChange={(v) => setMfaCode(v)}
                      disabled={mfa.kind === 'verifying'}
                      containerClassName="justify-center"
                    >
                      <InputOTPGroup>
                        <InputOTPSlot index={0} />
                        <InputOTPSlot index={1} />
                        <InputOTPSlot index={2} />
                        <InputOTPSlot index={3} />
                        <InputOTPSlot index={4} />
                        <InputOTPSlot index={5} />
                      </InputOTPGroup>
                    </InputOTP>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="mfa-backup" className="text-xs">Backup code</Label>
                    <Input
                      id="mfa-backup"
                      type="text"
                      autoComplete="one-time-code"
                      value={mfaBackupCode}
                      onChange={(e) => setMfaBackupCode(e.target.value)}
                      placeholder="ABCD-EFGH"
                      className="font-mono uppercase tracking-wider text-center"
                      disabled={mfa.kind === 'verifying'}
                    />
                  </div>
                )}
                <Button
                  type="button"
                  className="w-full"
                  disabled={mfa.kind === 'verifying'}
                  onClick={submitMfa}
                >
                  {mfa.kind === 'verifying' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  {mfa.kind === 'verifying' ? 'Verifying…' : 'Verify & sign in'}
                </Button>
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => { setUseBackupCode((v) => !v); setMfaCode(''); setMfaBackupCode(''); setError(null) }}
                    className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  >
                    {useBackupCode ? '← Use authenticator code' : 'Use backup code'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelMfa}
                    className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  >
                    ← Back
                  </button>
                </div>
              </div>
            ) : (
              <form ref={formRef} onSubmit={submit} className="space-y-4">
                {/* Hidden fields for native form POST to NextAuth credentials callback */}
                <input type="hidden" name="csrfToken" value={csrfToken} />
                <input type="hidden" name="callbackUrl" value="/onboarding" />
                <input type="hidden" name="remember" value={String(remember)} />
                <input type="hidden" name="mfaToken" value={mfaToken} />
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
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password" className="text-xs">Password</Label>
                    <Link
                      href="/auth/forgot-password"
                      className="text-[11px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                    >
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
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="remember"
                    checked={remember}
                    onCheckedChange={(v) => setRemember(v === true)}
                  />
                  <Label htmlFor="remember" className="text-xs text-muted-foreground cursor-pointer">
                    Remember me on this device
                  </Label>
                </div>
                <Button type="submit" disabled={busy} className="w-full">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                  {busy ? 'Signing in…' : 'Sign in'}
                </Button>
              </form>
            )}
          </>
        )}

        {/* ── MAGIC LINK MODE ───────────────────────────────────────────── */}
        {mode === 'magic' && (
          <>
            {magicSent ? (
              <div className="text-center py-6 space-y-3" role="status" aria-live="polite">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-500/30" aria-hidden="true">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                </div>
                <div>
                  <div className="text-sm font-medium text-foreground">Check your email</div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    We sent a magic link to <span className="font-medium text-foreground">{email}</span>.
                    Click the link to sign in.
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => { setMagicSent(false); setMode('password') }}>
                  ← Back to password
                </Button>
              </div>
            ) : (
              <form onSubmit={submitMagic} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="magic-email" className="text-xs">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="magic-email"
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
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                  {busy ? 'Sending…' : 'Send magic link'}
                </Button>
              </form>
            )}
          </>
        )}

        {/* Divider — only when at least one OAuth provider is enabled */}
        {anyOauthEnabled && (
          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">or continue with</span>
            <div className="h-px flex-1 bg-border" />
          </div>
        )}

        {/* OAuth — only render buttons for providers enabled via env vars */}
        {anyOauthEnabled && (
          <div className={cn('grid gap-2', enabledOauthList.length === 1 ? 'grid-cols-1' : enabledOauthList.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
            {enabledOauthList.map((p) => (
              <Button
                key={p}
                type="button"
                variant="outline"
                size="sm"
                disabled={oauthBusy !== null}
                onClick={() => oauth(p)}
                className="gap-1.5"
              >
                {oauthBusy === p ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : PROVIDER_META[p].icon}
                <span className="text-[11px]">{PROVIDER_META[p].label}</span>
              </Button>
            ))}
          </div>
        )}
      </Card>

      {/* Footer */}
      <p className="mt-5 text-center text-[11px] text-muted-foreground leading-relaxed">
        By signing in you agree to Coterie&apos;s{' '}
        <Link href="#" className="underline-offset-2 hover:underline">Terms</Link> &amp;{' '}
        <Link href="#" className="underline-offset-2 hover:underline">Privacy</Link>.
        All sessions are audited.
      </p>

      {/* Demo accounts */}
      {devMode && (
        <Card className="mt-6 p-5 bg-card/80 backdrop-blur border-emerald-500/20">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="h-3.5 w-3.5 text-gold" />
            <h3 className="text-sm font-semibold">Demo Login</h3>
            <Badge variant="secondary" className="ml-auto text-[10px]">dev only</Badge>
          </div>
          <p className="text-[11px] text-muted-foreground mb-3">
            One-click sign-in as any seeded account. Every password is{' '}
            <code className="font-mono text-foreground">demo1234</code>.
          </p>
          <div className="space-y-4 max-h-96 overflow-y-auto pr-1 -mr-1">
            {ROLE_GROUPS.map((g) => {
              const accts = DEMO_ACCOUNTS.filter((a) => roleInGroup(a.role, g.id))
              if (accts.length === 0) return null
              return (
                <div key={g.id}>
                  <div className="px-1 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70">
                    {g.label}
                  </div>
                  <div className="space-y-1.5">
                    {accts.map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => loginAs(acc)}
                        className={cn(
                          'w-full text-left rounded-lg border px-3 py-2 transition-colors hover:bg-muted/40',
                          acc.primary
                            ? 'border-gold/40 bg-gold/5 hover:bg-gold/10'
                            : 'border-border bg-card/40',
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-foreground">{acc.name}</span>
                          {acc.primary && (
                            <Badge className="text-[9px] bg-gold/20 text-gold-foreground dark:text-gold border-gold/30">
                              primary
                            </Badge>
                          )}
                          <Badge variant="outline" className={cn('text-[9px] ml-auto', roleBadgeClass(acc.role))}>
                            {acc.role}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-1">
                          {acc.description}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[10px] text-muted-foreground">
                          <span className="font-mono">{acc.email}</span>
                          <span className="font-mono text-foreground/80">· {acc.password}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}
    </div>
  )
}
