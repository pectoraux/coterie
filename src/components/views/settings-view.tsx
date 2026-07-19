'use client'

import { useEffect, useMemo, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Stars } from '@/components/stars'
import { fmtMoney } from '@/lib/domain'
import { toast } from 'sonner'
import type { AppConfig, VerificationBadge } from '@/lib/types'
import {
  Wallet, BadgeCheck, MapPin, Sparkles, Save, SlidersHorizontal,
  Star, Info, Layers, ShieldCheck, Crown,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface MeProfile {
  id: string
  tagline: string
  monthlyPrice: number
  yearlyPrice: number
  maxPartners: number
  activePartners: number
  hagglingEnabled: boolean
  exclusivityOpen: boolean
  minDuration: 'monthly' | 'yearly'
  ratingAvg: number
  ratingCount: number
  responseRate: number
}

interface Me {
  id: string
  name: string
  handle: string
  bio: string | null
  avatarUrl: string | null
  location: string | null
  interests: string[]
  twinBalance: number
  tokenCurrency: string
  walletAddress: string
  verifications: VerificationBadge[]
  profile: MeProfile | null
}

interface ConfigForm {
  maxProfilesSubscribed: number
  maxPartnersPerProfile: number
  platformFeePct: number
  upkeepPct: number
  reservePct: number
  escrowPct: number
  blockchain: string
}

const BLOCKCHAINS = ['Stellar', 'Ethereum', 'Polygon', 'BNB', 'Base', 'Solana']

export function SettingsView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [me, setMe] = useState<Me | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [form, setForm] = useState<ConfigForm | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    Promise.all([
      api<{ me: Me }>('/api/me'),
      api<{ config: AppConfig }>('/api/config'),
    ])
      .then(([m, c]) => {
        setMe(m.me)
        setConfig(c.config)
        setForm({
          maxProfilesSubscribed: c.config.maxProfilesSubscribed,
          maxPartnersPerProfile: c.config.maxPartnersPerProfile,
          platformFeePct: c.config.platformFeePct,
          upkeepPct: c.config.upkeepPct,
          reservePct: c.config.reservePct,
          escrowPct: c.config.escrowPct,
          blockchain: c.config.blockchain,
        })
      })
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [refreshKey])

  const feeSum = useMemo(() => {
    if (!form) return 0
    return form.platformFeePct + form.upkeepPct + form.reservePct + form.escrowPct
  }, [form])

  const dirty = useMemo(() => {
    if (!form || !config) return false
    return (
      form.maxProfilesSubscribed !== config.maxProfilesSubscribed ||
      form.maxPartnersPerProfile !== config.maxPartnersPerProfile ||
      form.platformFeePct !== config.platformFeePct ||
      form.upkeepPct !== config.upkeepPct ||
      form.reservePct !== config.reservePct ||
      form.escrowPct !== config.escrowPct ||
      form.blockchain !== config.blockchain
    )
  }, [form, config])

  const setField = <K extends keyof ConfigForm>(key: K, value: ConfigForm[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f))
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const res = await api<{ config: AppConfig }>('/api/config', {
        method: 'PATCH',
        body: JSON.stringify(form),
      })
      setConfig(res.config)
      setForm({
        maxProfilesSubscribed: res.config.maxProfilesSubscribed,
        maxPartnersPerProfile: res.config.maxPartnersPerProfile,
        platformFeePct: res.config.platformFeePct,
        upkeepPct: res.config.upkeepPct,
        reservePct: res.config.reservePct,
        escrowPct: res.config.escrowPct,
        blockchain: res.config.blockchain,
      })
      toast.success('Configuration saved')
      bumpRefresh()
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <DesktopHeader
        title="Settings"
        subtitle="Configure your profile, limits, and platform economics"
      />
      <div className="max-w-3xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Profile card */}
        {loading || !me ? (
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <Skeleton className="h-16 w-16 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
            <div className="mt-4 space-y-2">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </Card>
        ) : (
          <ProfileCard me={me} />
        )}

        {/* Owner profile settings */}
        {loading ? (
          <Card className="p-5 space-y-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </Card>
        ) : me?.profile ? (
          <OwnerProfileCard profile={me.profile} />
        ) : null}

        {/* Platform configuration (admin) */}
        {loading || !form ? (
          <Card className="p-5 space-y-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </Card>
        ) : (
          <PlatformConfigCard
            form={form}
            setField={setField}
            feeSum={feeSum}
            saving={saving}
            dirty={dirty}
            onSave={save}
          />
        )}

        {/* Rating → Payout mapping */}
        {loading || !config ? (
          <Card className="p-5 space-y-3">
            <Skeleton className="h-4 w-40" />
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </Card>
        ) : (
          <RatingPayoutCard config={config} />
        )}

        {/* Footnote */}
        <div className="flex items-start gap-2 rounded-lg bg-muted/40 border border-border px-3 py-2.5 text-[11px] text-muted-foreground">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>
            Both subscriber limits and partner limits are configured independently by
            administrators.
          </span>
        </div>
      </div>
    </>
  )
}

function ProfileCard({ me }: { me: Me }) {
  const verifiedCount = me.verifications.filter((v) => v.status === 'verified').length
  const interests = me.interests || []
  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <Avatar className="h-16 w-16 border border-border">
          {me.avatarUrl ? <AvatarImage src={me.avatarUrl} alt={me.name} /> : null}
          <AvatarFallback className="bg-muted text-lg">
            {me.name.split(' ').map((n) => n[0]).join('')}
          </AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-semibold tracking-tight">{me.name}</h2>
            <Badge variant="outline" className="text-[10px]">@{me.handle}</Badge>
          </div>
          {me.bio && (
            <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{me.bio}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-[11px] text-muted-foreground">
            {me.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3" /> {me.location}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <BadgeCheck className="h-3 w-3" /> {verifiedCount}/{me.verifications.length} verified
            </span>
          </div>
        </div>
      </div>

      {interests.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Interests</div>
          <div className="flex flex-wrap gap-1.5">
            {interests.map((it) => (
              <Badge key={it} variant="secondary" className="text-[11px]">
                {it}
              </Badge>
            ))}
          </div>
        </div>
      )}

      <Separator className="my-4" />

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Wallet className="h-3.5 w-3.5" /> Twin Balance
          </div>
          <div className="mt-1 text-xl font-semibold">
            {fmtMoney(me.twinBalance, me.tokenCurrency)}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">{me.tokenCurrency}</div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" /> Wallet
          </div>
          <div className="mt-1 text-xs font-mono truncate">{me.walletAddress}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">Auto-generated at signup</div>
        </div>
      </div>
    </Card>
  )
}

function OwnerProfileCard({ profile }: { profile: MeProfile }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <Crown className="h-4 w-4 text-gold" />
        <h3 className="font-semibold text-sm">My Profile (owner settings)</h3>
        <Badge variant="secondary" className="ml-auto text-[10px]">Display only</Badge>
      </div>

      <div className="space-y-4">
        <div>
          <Label className="text-xs text-muted-foreground">Tagline</Label>
          <div className="mt-1 text-sm font-medium">{profile.tagline}</div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Monthly" value={fmtMoney(profile.monthlyPrice)} />
          <Stat label="Yearly" value={fmtMoney(profile.yearlyPrice)} />
          <Stat label="Max partners" value={String(profile.maxPartners)} />
          <Stat label="Active" value={`${profile.activePartners}/${profile.maxPartners}`} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-border p-3">
            <div className="text-[11px] text-muted-foreground mb-0.5">Min duration</div>
            <div className="text-sm font-medium capitalize">{profile.minDuration}</div>
          </div>
          <div className="rounded-lg border border-border p-3">
            <div className="text-[11px] text-muted-foreground mb-0.5">Response rate</div>
            <div className="text-sm font-medium">{profile.responseRate}%</div>
          </div>
        </div>

        <div className="grid grid-cols-3 items-center gap-3 py-1">
          <div className="col-span-2">
            <div className="text-sm font-medium">Haggling enabled</div>
            <div className="text-[11px] text-muted-foreground">
              Allow applicants to counter-offer on price.
            </div>
          </div>
          <div className="flex justify-end">
            <Switch checked={profile.hagglingEnabled} disabled aria-readonly />
          </div>
        </div>
        <Separator />
        <div className="grid grid-cols-3 items-center gap-3 py-1">
          <div className="col-span-2">
            <div className="text-sm font-medium">Exclusivity open</div>
            <div className="text-[11px] text-muted-foreground">
              Accepting exclusive all-slot applications.
            </div>
          </div>
          <div className="flex justify-end">
            <Switch checked={profile.exclusivityOpen} disabled aria-readonly />
          </div>
        </div>

        {profile.ratingCount > 0 && (
          <>
            <Separator />
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">Rating</div>
                <div className="text-[11px] text-muted-foreground">
                  {profile.ratingCount} review{profile.ratingCount !== 1 ? 's' : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Stars value={profile.ratingAvg} size={14} />
                <span className="text-sm font-semibold">{profile.ratingAvg.toFixed(2)}</span>
              </div>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  )
}

function PlatformConfigCard({
  form, setField, feeSum, saving, dirty, onSave,
}: {
  form: ConfigForm
  setField: <K extends keyof ConfigForm>(key: K, value: ConfigForm[K]) => void
  feeSum: number
  saving: boolean
  dirty: boolean
  onSave: () => void
}) {
  const sumOk = feeSum === 100
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <SlidersHorizontal className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-sm">Platform Configuration</h3>
        <Badge variant="secondary" className="ml-auto text-[10px]">Admin</Badge>
      </div>

      <div className="space-y-4">
        {/* Limits */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Maximum profiles a user may subscribe to</Label>
            <Input
              type="number"
              min={1}
              value={form.maxProfilesSubscribed}
              onChange={(e) => setField('maxProfilesSubscribed', parseInt(e.target.value) || 0)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Maximum partners a profile owner may have</Label>
            <Input
              type="number"
              min={1}
              value={form.maxPartnersPerProfile}
              onChange={(e) => setField('maxPartnersPerProfile', parseInt(e.target.value) || 0)}
            />
          </div>
        </div>

        <Separator />

        {/* Fee split */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <Label className="text-xs">Payment split percentages</Label>
            <Badge
              className={cn(
                'text-[10px]',
                sumOk
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
              )}
            >
              Sum: {feeSum}%
            </Badge>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <FeeInput
              label="Platform fee"
              value={form.platformFeePct}
              onChange={(v) => setField('platformFeePct', v)}
            />
            <FeeInput
              label="Upkeep"
              value={form.upkeepPct}
              onChange={(v) => setField('upkeepPct', v)}
            />
            <FeeInput
              label="Reserve"
              value={form.reservePct}
              onChange={(v) => setField('reservePct', v)}
            />
            <FeeInput
              label="Escrow"
              value={form.escrowPct}
              onChange={(v) => setField('escrowPct', v)}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            These four should sum to 100%. {sumOk ? 'Currently balanced.' : 'Currently unbalanced — adjust to 100%.'}
          </p>
        </div>

        <Separator />

        {/* Blockchain */}
        <div className="space-y-1.5">
          <Label className="text-xs">Settlement blockchain</Label>
          <Select
            value={form.blockchain}
            onValueChange={(v) => setField('blockchain', v)}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select blockchain" />
            </SelectTrigger>
            <SelectContent>
              {BLOCKCHAINS.map((b) => (
                <SelectItem key={b} value={b}>
                  <span className="flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                    {b}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <Button onClick={onSave} disabled={saving || !dirty}>
            <Save className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
          {!sumOk && (
            <span className="text-[11px] text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
              <Info className="h-3 w-3" /> Fee split does not sum to 100%.
            </span>
          )}
        </div>
      </div>
    </Card>
  )
}

function FeeInput({
  label, value, onChange,
}: {
  label: string
  value: number
  onChange: (v: number) => void
}) {
  return (
    <div className="space-y-1">
      <Label className="text-[11px] text-muted-foreground">{label}</Label>
      <div className="relative">
        <Input
          type="number"
          min={0}
          max={100}
          value={value}
          onChange={(e) => onChange(parseInt(e.target.value) || 0)}
          className="pr-7"
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
          %
        </span>
      </div>
    </div>
  )
}

function RatingPayoutCard({ config }: { config: AppConfig }) {
  const sorted = [...config.ratingPayoutMap].sort((a, b) => a.rating - b.rating)
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <Star className="h-4 w-4 text-gold" />
        <h3 className="font-semibold text-sm">Rating → Payout mapping</h3>
      </div>

      <div className="rounded-lg border border-border divide-y divide-border">
        {sorted.map((r) => (
          <div key={r.rating} className="flex items-center justify-between px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Stars value={r.rating} size={13} />
              <span className="text-xs text-muted-foreground">
                {r.rating} star{r.rating !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className={cn(
                  'text-[11px]',
                  r.payout >= 100
                    ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : r.payout >= 50
                      ? 'border-gold/30 text-gold-foreground dark:text-gold'
                      : 'border-border text-muted-foreground'
                )}
              >
                {r.payout}%
              </Badge>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-500/5 border border-emerald-500/15 p-3 text-[11px] text-emerald-700 dark:text-emerald-300">
        <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <span>
          Administrators can configure this mapping. Average monthly rating determines the
          percentage of that month&apos;s payout unlocked.
        </span>
      </div>
    </Card>
  )
}
