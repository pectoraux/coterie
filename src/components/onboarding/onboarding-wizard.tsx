'use client'

import { useState, useMemo, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { toast } from 'sonner'
import {
  Sparkles, Mail, Lock, User, AtSign, MapPin, Camera, Image as ImageIcon,
  DollarSign, Users, Calendar, ShieldCheck, Tag, ArrowRight, ArrowLeft,
  Loader2, CheckCircle2, AlertCircle, Upload,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import {
  InputOTP, InputOTPGroup, InputOTPSlot,
} from '@/components/ui/input-otp'
import { cn } from '@/lib/utils'

interface OnboardingUser {
  id: string
  email: string
  name: string
  handle: string
  bio: string | null
  location: string | null
  lat: number | null
  lng: number | null
  avatarUrl: string | null
  coverUrl: string | null
  emailVerified: string | null
}

interface Props {
  user: OnboardingUser | null
}

const STEPS = [
  { id: 1, label: 'Account', icon: User },
  { id: 2, label: 'Verify Email', icon: Mail },
  { id: 3, label: 'Profile', icon: AtSign },
  { id: 4, label: 'Media', icon: Camera },
  { id: 5, label: 'Preferences', icon: DollarSign },
  { id: 6, label: 'Verifications', icon: ShieldCheck },
  { id: 7, label: 'Discovery', icon: Tag },
] as const

const INTEREST_OPTIONS = [
  'Art', 'Coffee', 'Wine', 'Travel', 'Photography', 'Architecture',
  'Fashion', 'Music', 'Reading', 'Tennis', 'Sailing', 'Hiking',
  'Cycling', 'Running', 'Yoga', 'Cooking', 'Collecting', 'Design',
  'Technology', 'Wellness', 'Film', 'Theatre', 'Gardening', 'Cars',
]

const VERIFICATION_CATEGORIES: { id: string; label: string; description: string; price: number }[] = [
  { id: 'std', label: 'STD Status', description: 'Partner-lab verified. Medical reports stay private.', price: 75 },
  { id: 'height', label: 'Height', description: 'In-person measurement by a platform agent.', price: 25 },
  { id: 'weight', label: 'Weight', description: 'In-person measurement by a platform agent.', price: 25 },
  { id: 'photography', label: 'Pro Photography', description: 'Standardized photos by partner photographers.', price: 150 },
  { id: 'video', label: 'Profile Video', description: 'Short profile video by partner videographers.', price: 250 },
  { id: 'appearance', label: 'Appearance Rating', description: 'Standardized scoring by platform agents.', price: 50 },
]

export function OnboardingWizard({ user }: Props) {
  const router = useRouter()
  // If we have a user and they're email-verified, start at step 3 (profile).
  // If we have a user but not verified, start at step 2 (verify email).
  // If no user, start at step 1 (create account).
  const initialStep = user
    ? user.emailVerified
      ? 3
      : 2
    : 1
  const [step, setStep] = useState<number>(initialStep)
  const [busy, setBusy] = useState(false)

  // Step 1 state — signup (only used when user is null)
  const [signupEmail, setSignupEmail] = useState('')
  const [signupName, setSignupName] = useState('')
  const [signupPassword, setSignupPassword] = useState('')

  // Step 2 state — OTP
  const [otp, setOtp] = useState('')
  const [devOtp, setDevOtp] = useState<string | null>(null)
  const [verifyEmail, setVerifyEmail] = useState<string>(user?.email || '')
  const [resendCooldown, setResendCooldown] = useState(0)

  // Step 3 state — profile
  const [profileName, setProfileName] = useState(user?.name || '')
  const [profileHandle, setProfileHandle] = useState(user?.handle || '')
  const [profileTagline, setProfileTagline] = useState('')
  const [profileBio, setProfileBio] = useState(user?.bio || '')
  const [profileCity, setProfileCity] = useState(user?.location || '')
  const [profileType, setProfileType] = useState<'owner' | 'subscriber' | 'both'>('subscriber')

  // Step 4 state — media
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl || null)
  const [coverUrl, setCoverUrl] = useState<string | null>(user?.coverUrl || null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)

  // Step 5 state — preferences
  const [monthlyPrice, setMonthlyPrice] = useState(50)
  const [yearlyPrice, setYearlyPrice] = useState(500)
  const [maxPartners, setMaxPartners] = useState(20)
  const [minDuration, setMinDuration] = useState<'monthly' | 'yearly'>('monthly')
  const [hagglingEnabled, setHagglingEnabled] = useState(true)
  const [exclusivityOpen, setExclusivityOpen] = useState(true)

  // Step 6 state — verifications
  const [selectedVerifications, setSelectedVerifications] = useState<Record<string, boolean>>({})

  // Step 7 state — interests
  const [interests, setInterests] = useState<string[]>([])

  const progress = useMemo(() => Math.round((step / STEPS.length) * 100), [step])

  const goNext = useCallback(() => setStep((s) => Math.min(STEPS.length, s + 1)), [])
  const goBack = useCallback(() => setStep((s) => Math.max(1, s - 1)), [])

  // ─── Step 1: signup ──────────────────────────────────────────────────────
  const submitSignup = useCallback(async () => {
    if (!signupEmail || !signupPassword || !signupName) {
      toast.error('All fields are required.')
      return
    }
    if (signupPassword.length < 8) {
      toast.error('Password must be at least 8 characters.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: signupEmail, password: signupPassword, name: signupName }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || data.error || 'Sign-up failed.')
      }
      // Auto-fill the OTP in dev mode.
      if (data.devOtp) setDevOtp(data.devOtp)
      setVerifyEmail(signupEmail)

      // Sign in immediately so the rest of the wizard is authenticated.
      const signRes = await signIn('credentials', {
        email: signupEmail,
        password: signupPassword,
        remember: 'true',
        redirect: false,
      })
      if (!signRes || signRes.error) {
        throw new Error(signRes?.error || 'Could not sign you in after sign-up.')
      }
      toast.success('Account created — check your email for a verification code.')
      router.refresh()
      goNext()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-up failed.')
    } finally {
      setBusy(false)
    }
  }, [signupEmail, signupPassword, signupName, router, goNext])

  // ─── Step 2: verify email ────────────────────────────────────────────────
  const submitVerify = useCallback(async () => {
    if (otp.length !== 6) {
      toast.error('Enter the 6-digit code.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: otp, email: verifyEmail }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Invalid or expired code.')
      }
      toast.success('Email verified.')
      router.refresh()
      goNext()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Verification failed.')
    } finally {
      setBusy(false)
    }
  }, [otp, verifyEmail, router, goNext])

  const resendVerification = useCallback(async () => {
    if (!verifyEmail) {
      toast.error('No email on file.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: verifyEmail }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not resend.')
      }
      if (data.devOtp) setDevOtp(data.devOtp)
      toast.success('A new code has been sent.')
      setResendCooldown(30)
      const interval = setInterval(() => {
        setResendCooldown((c) => {
          if (c <= 1) {
            clearInterval(interval)
            return 0
          }
          return c - 1
        })
      }, 1000)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Resend failed.')
    } finally {
      setBusy(false)
    }
  }, [verifyEmail])

  // ─── Step 3: profile ─────────────────────────────────────────────────────
  const submitProfile = useCallback(async () => {
    if (!profileName || profileName.length < 2) {
      toast.error('Name must be at least 2 characters.')
      return
    }
    if (!/^[a-z0-9_]{3,24}$/.test(profileHandle)) {
      toast.error('Handle: 3–24 chars, lowercase letters/digits/underscore.')
      return
    }
    if (profileType !== 'subscriber' && !profileTagline) {
      toast.error('Owners need a tagline.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/onboarding/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: profileName,
          handle: profileHandle,
          tagline: profileTagline,
          bio: profileBio,
          city: profileCity,
          profileType,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not save profile.')
      }
      toast.success('Profile saved.')
      goNext()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed.')
    } finally {
      setBusy(false)
    }
  }, [profileName, profileHandle, profileTagline, profileBio, profileCity, profileType, goNext])

  // ─── Step 4: media ───────────────────────────────────────────────────────
  const uploadFile = useCallback(
    async (file: File, kind: 'avatar' | 'cover'): Promise<string | null> => {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kind', kind)
      const setter = kind === 'avatar' ? setAvatarBusy : setCoverBusy
      setter(true)
      try {
        const res = await fetch('/api/media/upload', { method: 'POST', body: fd })
        const data = await res.json()
        if (!res.ok) {
          throw new Error(data.detail || data.error || 'Upload failed.')
        }
        return data.url as string
      } finally {
        setter(false)
      }
    },
    [],
  )

  const onAvatarPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (!file) return
      try {
        const url = await uploadFile(file, 'avatar')
        if (url) {
          setAvatarUrl(url)
          toast.success('Avatar updated.')
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Upload failed.')
      }
    },
    [uploadFile],
  )

  const onCoverPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (!file) return
      try {
        const url = await uploadFile(file, 'cover')
        if (url) {
          setCoverUrl(url)
          toast.success('Cover updated.')
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Upload failed.')
      }
    },
    [uploadFile],
  )

  // ─── Step 5: preferences ─────────────────────────────────────────────────
  const submitPreferences = useCallback(async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/onboarding/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          monthlyPrice,
          yearlyPrice,
          maxPartners,
          minDuration,
          hagglingEnabled,
          exclusivityOpen,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not save preferences.')
      }
      toast.success('Preferences saved.')
      goNext()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed.')
    } finally {
      setBusy(false)
    }
  }, [monthlyPrice, yearlyPrice, maxPartners, minDuration, hagglingEnabled, exclusivityOpen, goNext])

  // ─── Step 6: verifications ───────────────────────────────────────────────
  const submitVerifications = useCallback(async () => {
    const selections = VERIFICATION_CATEGORIES
      .filter((c) => selectedVerifications[c.id])
      .map((c) => ({ category: c.id, price: c.price }))
    if (selections.length === 0) {
      toast.info('No verifications selected — you can add them later.')
      goNext()
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/onboarding/verifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selections }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not request verifications.')
      }
      toast.success(`${selections.length} verification request${selections.length === 1 ? '' : 's'} submitted.`)
      goNext()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Submit failed.')
    } finally {
      setBusy(false)
    }
  }, [selectedVerifications, goNext])

  // ─── Step 7: interests + complete ────────────────────────────────────────
  const toggleInterest = useCallback((interest: string) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest],
    )
  }, [])

  const complete = useCallback(async () => {
    setBusy(true)
    try {
      if (interests.length > 0) {
        await fetch('/api/onboarding/interests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interests }),
        })
      }
      const res = await fetch('/api/onboarding/complete', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not complete onboarding.')
      }
      toast.success('Welcome to Coterie!')
      router.replace('/')
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Complete failed.')
    } finally {
      setBusy(false)
    }
  }, [interests, router])

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="mx-auto w-full max-w-2xl">
      {/* Header */}
      <div className="flex flex-col items-center text-center mb-6">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/40 ring-1 ring-emerald-500/30">
          <Sparkles className="h-6 w-6 text-gold" />
        </div>
        <h1 className="mt-3 text-xl font-semibold tracking-tight">Welcome to Coterie</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          A quick 7-step setup. You can change everything later.
        </p>
      </div>

      {/* Stepper */}
      <div className="mb-6">
        <ol className="flex items-center justify-between gap-1">
          {STEPS.map((s) => {
            const done = step > s.id
            const current = step === s.id
            return (
              <li key={s.id} className="flex-1 flex flex-col items-center gap-1">
                <div
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold transition-colors',
                    current
                      ? 'bg-emerald-600 text-white ring-2 ring-emerald-500/30'
                      : done
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-muted text-muted-foreground',
                  )}
                  aria-current={current ? 'step' : undefined}
                >
                  {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : s.id}
                </div>
                <span
                  className={cn(
                    'text-[9px] uppercase tracking-wide hidden sm:block',
                    current ? 'text-foreground font-medium' : 'text-muted-foreground',
                  )}
                >
                  {s.label}
                </span>
              </li>
            )
          })}
        </ol>
        <Progress value={progress} className="mt-3 h-1" />
      </div>

      <Card className="p-5 md:p-6 bg-card/80 backdrop-blur border-border/70 shadow-xl">
        {/* ─── Step 1: Create account ─── */}
        {step === 1 && (
          <StepShell
            title="Create your account"
            subtitle="You'll sign in with these credentials."
            icon={User}
          >
            <div className="space-y-4">
              <Field label="Full name" icon={User}>
                <Input
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                />
              </Field>
              <Field label="Email" icon={Mail}>
                <Input
                  type="email"
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="you@coterie.app"
                  autoComplete="email"
                />
              </Field>
              <Field label="Password (min 8 chars)" icon={Lock}>
                <Input
                  type="password"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
              </Field>
              <NextButton onClick={submitSignup} busy={busy} label="Create account" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 2: Verify email ─── */}
        {step === 2 && (
          <StepShell
            title="Verify your email"
            subtitle={
              verifyEmail
                ? `We sent a 6-digit code to ${verifyEmail}.`
                : 'We sent a 6-digit code to your email.'
            }
            icon={Mail}
          >
            <div className="space-y-4">
              {devOtp && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Dev mode: your code is <code className="font-mono font-semibold">{devOtp}</code>
                  </span>
                </div>
              )}
              <div className="flex flex-col items-center gap-3 py-2">
                <InputOTP
                  maxLength={6}
                  value={otp}
                  onChange={(v) => setOtp(v)}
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
                <button
                  type="button"
                  onClick={resendVerification}
                  disabled={busy || resendCooldown > 0}
                  className="text-[11px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline disabled:opacity-50"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                </button>
              </div>
              <NextButton onClick={submitVerify} busy={busy} label="Verify email" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 3: Profile ─── */}
        {step === 3 && (
          <StepShell
            title="Create your profile"
            subtitle="Tell us who you are. This is how others will see you."
            icon={AtSign}
          >
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Full name" icon={User}>
                  <Input
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder="Your name"
                  />
                </Field>
                <Field label="Handle" icon={AtSign}>
                  <Input
                    value={profileHandle}
                    onChange={(e) => setProfileHandle(e.target.value.toLowerCase())}
                    placeholder="username"
                    className="font-mono"
                  />
                </Field>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Profile type</Label>
                <div className="grid grid-cols-3 gap-2">
                  {(['subscriber', 'owner', 'both'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setProfileType(t)}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-xs font-medium transition-colors capitalize',
                        profileType === t
                          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-border bg-card/40 text-muted-foreground hover:bg-muted/40',
                      )}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              {profileType !== 'subscriber' && (
                <Field label="Tagline (one-liner)" icon={Tag}>
                  <Input
                    value={profileTagline}
                    onChange={(e) => setProfileTagline(e.target.value)}
                    placeholder="Gallery owner, wine collector"
                  />
                </Field>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Bio</Label>
                <Textarea
                  value={profileBio}
                  onChange={(e) => setProfileBio(e.target.value)}
                  placeholder="A short paragraph about you…"
                  rows={3}
                />
              </div>
              <Field label="City" icon={MapPin}>
                <Input
                  value={profileCity}
                  onChange={(e) => setProfileCity(e.target.value)}
                  placeholder="Accra, London, Tokyo…"
                />
              </Field>
              <NavRow onBack={goBack} onNext={submitProfile} busy={busy} nextLabel="Save & continue" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 4: Media ─── */}
        {step === 4 && (
          <StepShell
            title="Upload profile media"
            subtitle="Add a profile photo and an optional cover image."
            icon={Camera}
          >
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                {/* Avatar */}
                <div className="space-y-2">
                  <Label className="text-xs">Avatar</Label>
                  <div className="rounded-lg border border-border bg-card/40 p-4 flex flex-col items-center gap-2">
                    <div className="h-20 w-20 rounded-full overflow-hidden bg-muted flex items-center justify-center">
                      {avatarUrl ? (
                        <img src={avatarUrl} alt="Avatar preview" className="h-full w-full object-cover" />
                      ) : (
                        <Camera className="h-6 w-6 text-muted-foreground" />
                      )}
                    </div>
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="sr-only" onChange={onAvatarPick} />
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted/40">
                        {avatarBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        {avatarUrl ? 'Change' : 'Upload'}
                      </span>
                    </label>
                  </div>
                </div>
                {/* Cover */}
                <div className="space-y-2">
                  <Label className="text-xs">Cover (optional)</Label>
                  <div className="rounded-lg border border-border bg-card/40 p-4 flex flex-col items-center gap-2">
                    <div className="h-20 w-full rounded-md overflow-hidden bg-muted flex items-center justify-center">
                      {coverUrl ? (
                        <img src={coverUrl} alt="Cover preview" className="h-full w-full object-cover" />
                      ) : (
                        <ImageIcon className="h-6 w-6 text-muted-foreground" />
                      )}
                    </div>
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="sr-only" onChange={onCoverPick} />
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted/40">
                        {coverBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        {coverUrl ? 'Change' : 'Upload'}
                      </span>
                    </label>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Images are processed (webp-encoded, thumbnail generated) by the
                storage service. You can skip this step and upload later.
              </p>
              <NavRow onBack={goBack} onNext={goNext} nextLabel="Continue" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 5: Preferences ─── */}
        {step === 5 && (
          <StepShell
            title="Partnership preferences"
            subtitle={
              profileType === 'subscriber'
                ? 'You can skip this if you only want to subscribe.'
                : 'Set the terms under which others may partner with you.'
            }
            icon={DollarSign}
          >
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs flex items-center gap-1.5">
                    <DollarSign className="h-3.5 w-3.5" /> Monthly price
                  </Label>
                  <Badge variant="secondary" className="text-[10px]">${monthlyPrice}</Badge>
                </div>
                <Slider
                  min={0}
                  max={500}
                  step={5}
                  value={[monthlyPrice]}
                  onValueChange={(v) => setMonthlyPrice(v[0] ?? 0)}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs flex items-center gap-1.5">
                    <DollarSign className="h-3.5 w-3.5" /> Yearly price
                  </Label>
                  <Badge variant="secondary" className="text-[10px]">${yearlyPrice}</Badge>
                </div>
                <Slider
                  min={0}
                  max={5000}
                  step={25}
                  value={[yearlyPrice]}
                  onValueChange={(v) => setYearlyPrice(v[0] ?? 0)}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" /> Max partners
                  </Label>
                  <Badge variant="secondary" className="text-[10px]">{maxPartners}</Badge>
                </div>
                <Slider
                  min={1}
                  max={100}
                  step={1}
                  value={[maxPartners]}
                  onValueChange={(v) => setMaxPartners(v[0] ?? 1)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" /> Minimum commitment
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {(['monthly', 'yearly'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setMinDuration(d)}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors',
                        minDuration === d
                          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-border bg-card/40 text-muted-foreground hover:bg-muted/40',
                      )}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <ToggleRow
                label="Haggling enabled"
                description="Allow applicants to counter-offer on price."
                checked={hagglingEnabled}
                onCheckedChange={setHagglingEnabled}
              />
              <ToggleRow
                label="Exclusivity open"
                description="Accepting exclusive all-slot applications."
                checked={exclusivityOpen}
                onCheckedChange={setExclusivityOpen}
              />
              <NavRow onBack={goBack} onNext={submitPreferences} busy={busy} nextLabel="Save & continue" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 6: Verifications ─── */}
        {step === 6 && (
          <StepShell
            title="Choose verification services"
            subtitle="Pick the trust signals you'd like to display on your profile."
            icon={ShieldCheck}
          >
            <div className="space-y-3">
              {VERIFICATION_CATEGORIES.map((c) => {
                const checked = !!selectedVerifications[c.id]
                return (
                  <label
                    key={c.id}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors',
                      checked
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-border bg-card/40 hover:bg-muted/40',
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(v) =>
                        setSelectedVerifications((prev) => ({ ...prev, [c.id]: v === true }))
                      }
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{c.label}</span>
                        <Badge variant="secondary" className="ml-auto text-[10px]">${c.price}</Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                        {c.description}
                      </p>
                    </div>
                  </label>
                )
              })}
              <NavRow onBack={goBack} onNext={submitVerifications} busy={busy} nextLabel="Continue" />
            </div>
          </StepShell>
        )}

        {/* ─── Step 7: Discovery + complete ─── */}
        {step === 7 && (
          <StepShell
            title="Discovery profile"
            subtitle="Pick a few interests so we can recommend profiles you'll love."
            icon={Tag}
          >
            <div className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs">Interests ({interests.length} selected)</Label>
                <div className="flex flex-wrap gap-1.5">
                  {INTEREST_OPTIONS.map((it) => {
                    const selected = interests.includes(it)
                    return (
                      <button
                        key={it}
                        type="button"
                        onClick={() => toggleInterest(it)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-[11px] font-medium transition-colors',
                          selected
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-border bg-card/40 text-muted-foreground hover:bg-muted/40',
                        )}
                      >
                        {it}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Sparkles className="h-3.5 w-3.5 text-gold" />
                  <h4 className="text-sm font-semibold">You&apos;re all set</h4>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Your account, profile, preferences and verifications are ready.
                  You can change any of this from Settings later. Welcome to Coterie.
                </p>
              </div>

              <NavRow onBack={goBack} onNext={complete} busy={busy} nextLabel="Enter Coterie" />
            </div>
          </StepShell>
        )}
      </Card>

      {/* Already-onboarded escape hatch */}
      <p className="mt-4 text-center text-[11px] text-muted-foreground">
        You can complete this later from{' '}
        <button
          type="button"
          className="underline-offset-2 hover:underline"
          onClick={complete}
          disabled={busy}
        >
          Settings → Security
        </button>
        .
      </p>
    </div>
  )
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function StepShell({
  title, subtitle, icon: Icon, children,
}: {
  title: string
  subtitle: string
  icon: typeof User
  children: React.ReactNode
}) {
  return (
    <div>
      <div className="flex items-start gap-3 mb-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-500/30">
          <Icon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
        </div>
      </div>
      {children}
    </div>
  )
}

function Field({
  label, icon: Icon, children,
}: {
  label: string
  icon: typeof Mail
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs flex items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
        {label}
      </Label>
      {children}
    </div>
  )
}

function ToggleRow({
  label, description, checked, onCheckedChange,
}: {
  label: string
  description: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  return (
    <div className="grid grid-cols-3 items-center gap-3 py-1">
      <div className="col-span-2">
        <div className="text-sm font-medium">{label}</div>
        <div className="text-[11px] text-muted-foreground">{description}</div>
      </div>
      <div className="flex justify-end">
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  )
}

function NavRow({
  onBack, onNext, busy, nextLabel,
}: {
  onBack: () => void
  onNext: () => void
  busy?: boolean
  nextLabel: string
}) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" /> Back
      </Button>
      <Button type="button" size="sm" onClick={onNext} disabled={busy} className="ml-auto">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
        {nextLabel}
      </Button>
    </div>
  )
}

function NextButton({
  onClick, busy, label,
}: {
  onClick: () => void
  busy: boolean
  label: string
}) {
  return (
    <Button type="button" onClick={onClick} disabled={busy} className="w-full">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
      {busy ? 'Working…' : label}
    </Button>
  )
}
