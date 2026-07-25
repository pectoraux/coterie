'use client'

import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Sparkles, Mail, Lock, Loader2, ArrowRight, AlertCircle, User, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { DEMO_ACCOUNTS } from '@/lib/auth/demo-accounts'
import type { DemoAccount } from '@/lib/auth/demo-accounts'

export function SignInForm() {
  const router = useRouter()
  const [mode, setMode] = useState<'signin' | 'register'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (params.get('error')) setError('Invalid email or password.')
      if (params.get('registered') === 'true') setInfo('Account created! You can now sign in.')
    }
  }, [])

  // Login via fetch to NextAuth credentials callback
  const doLogin = useCallback(async (emailVal: string, passVal: string) => {
    const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' })
    const { csrfToken } = await csrfRes.json()
    const body = new URLSearchParams({ email: emailVal, password: passVal, csrfToken, callbackUrl: '/' })
    const loginRes = await fetch('/api/auth/callback/credentials', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, credentials: 'include', redirect: 'manual',
    })
    if (loginRes.status === 0 || loginRes.type === 'opaqueredirect') { window.location.href = '/'; return }
    if (loginRes.ok) { const text = await loginRes.text().catch(() => ''); if (text.includes('error')) throw new Error('Invalid email or password.'); window.location.href = '/'; return }
    throw new Error('Invalid email or password.')
  }, [])

  const handleSignIn = useCallback((e: React.FormEvent) => {
    e.preventDefault(); setError(null); setBusy(true)
    doLogin(email, password).catch((err) => { setError(err instanceof Error ? err.message : 'Sign in failed.'); setBusy(false) })
  }, [email, password, doLogin])

  const handleRegister = useCallback(async (e: React.FormEvent) => {
    e.preventDefault(); setError(null); setInfo(null); setBusy(true)
    try {
      const res = await fetch('/api/auth/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, name }) })
      const data = await res.json()
      if (!res.ok) { setError(data.detail || data.error || 'Registration failed.'); setBusy(false); return }
      setInfo(data.message || "You're on the waitlist! We'll notify you when your account is approved.")
      // Clear the form
      setEmail(''); setPassword(''); setName('')
      setTimeout(() => { setMode('signin') }, 4000)
    } catch { setError('Network error.'); setBusy(false) }
  }, [email, password, name])

  const loginAs = useCallback((acc: DemoAccount) => {
    setError(null); setInfo(null); setBusy(true)
    doLogin(acc.email, acc.password).catch((err) => { setError(err instanceof Error ? err.message : 'Login failed.'); setBusy(false) })
  }, [doLogin])

  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col items-center text-center mb-7">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/40 ring-1 ring-emerald-500/30"><Sparkles className="h-7 w-7 text-gold" /></div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Coterie</h1>
        <p className="mt-1 text-sm text-muted-foreground">Exclusive paid partnerships</p>
      </div>

      <div className="flex gap-1 mb-4 p-1 rounded-lg bg-muted/50 border border-border">
        <button type="button" onClick={() => { setMode('signin'); setError(null); setInfo(null) }} className={cn('flex-1 py-1.5 text-sm font-medium rounded-md transition-colors', mode === 'signin' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}>Sign in</button>
        <button type="button" onClick={() => { setMode('register'); setError(null); setInfo(null) }} className={cn('flex-1 py-1.5 text-sm font-medium rounded-md transition-colors', mode === 'register' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}>Create account</button>
      </div>

      <Card className="p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
        <form onSubmit={mode === 'signin' ? handleSignIn : handleRegister} className="space-y-4">
          {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-600 dark:text-rose-400"><AlertCircle className="h-4 w-4 shrink-0" /> {error}</div>}
          {info && <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-4 w-4 shrink-0" /> {info}</div>}
          {mode === 'register' && (
            <div className="space-y-1.5"><Label htmlFor="name" className="text-xs">Full name</Label><div className="relative"><User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input id="name" type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="pl-9" /></div></div>
          )}
          <div className="space-y-1.5"><Label htmlFor="email" className="text-xs">Email</Label><div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="pl-9" /></div></div>
          <div className="space-y-1.5"><Label htmlFor="password" className="text-xs">{mode === 'register' ? 'Password (min 8 characters)' : 'Password'}</Label><div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input id="password" type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className="pl-9" minLength={mode === 'register' ? 8 : undefined} /></div></div>
          <Button type="submit" disabled={busy} className="w-full h-11">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === 'signin' ? <>Sign in <ArrowRight className="h-4 w-4" /></> : <>Join Waitlist <ArrowRight className="h-4 w-4" /></>}</Button>
        </form>
      </Card>

      {mode === 'signin' && (
        <div className="mt-6">
          <div className="flex items-center gap-2 mb-3"><div className="h-px flex-1 bg-border" /><span className="text-xs text-muted-foreground font-medium">Demo Login</span><div className="h-px flex-1 bg-border" /></div>
          <div className="space-y-1.5 max-h-[40vh] overflow-y-auto pr-1">
            {DEMO_ACCOUNTS.map((acc) => (
              <button key={acc.email} type="button" onClick={() => loginAs(acc)} disabled={busy} className={cn('w-full flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all hover:border-primary/40 hover:bg-accent/50 disabled:opacity-50', acc.primary ? 'border-gold/30 bg-gold/5' : 'border-border')}>
                <div className="flex-1 min-w-0"><div className="flex items-center gap-1.5"><span className="font-medium truncate">{acc.name}</span>{acc.primary && <Badge className="bg-gold/15 text-gold-foreground dark:text-gold border-gold/30 text-[9px] h-4 px-1">primary</Badge>}</div><div className="text-muted-foreground truncate">{acc.email} · demo1234</div></div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
