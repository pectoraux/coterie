'use client'

import { useEffect, useMemo, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { CATEGORY_ICON } from '@/components/verification'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtMoney, timeAgo, VERIFICATION_META } from '@/lib/domain'
import { toast } from 'sonner'
import type { VerificationBadge, VerificationCategory } from '@/lib/types'
import {
  BadgeCheck, ShieldCheck, Lock, Sparkles, RefreshCw, CheckCircle2,
  Clock, ShieldAlert, XCircle, Info,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const CATEGORIES: VerificationCategory[] = [
  'std', 'height', 'weight', 'photography', 'video', 'appearance',
]

const COST: Record<VerificationCategory, number> = {
  std: 45,
  height: 15,
  weight: 15,
  photography: 120,
  video: 200,
  appearance: 60,
}

type EffectiveStatus = VerificationBadge['status'] | 'none'

const STATUS_STYLE: Record<
  EffectiveStatus,
  { cls: string; icon: typeof CheckCircle2; label: string }
> = {
  verified: { cls: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20', icon: CheckCircle2, label: 'Verified' },
  pending: { cls: 'text-amber-500 bg-amber-500/10 border-amber-500/20', icon: Clock, label: 'Pending' },
  expired: { cls: 'text-rose-500 bg-rose-500/10 border-rose-500/20', icon: ShieldAlert, label: 'Expired' },
  rejected: { cls: 'text-rose-500 bg-rose-500/10 border-rose-500/20', icon: XCircle, label: 'Rejected' },
  none: { cls: 'text-muted-foreground bg-muted/40 border-border', icon: ShieldCheck, label: 'Not started' },
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
  })
}

export function VerificationView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [verifs, setVerifs] = useState<VerificationBadge[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<VerificationCategory | null>(null)

  useEffect(() => {
    api<{ verifications: VerificationBadge[] }>('/api/verifications')
      .then((r) => setVerifs(r.verifications))
      .catch(() => setVerifs([]))
      .finally(() => setLoading(false))
  }, [refreshKey])

  const byCategory = useMemo(() => {
    const map = new Map<VerificationCategory, VerificationBadge>()
    for (const v of verifs) map.set(v.category, v)
    return map
  }, [verifs])

  const verifiedCount = verifs.filter((v) => v.status === 'verified').length

  const handleVerify = async (category: VerificationCategory) => {
    setBusy(category)
    try {
      await api('/api/verifications', {
        method: 'POST',
        body: JSON.stringify({ category }),
      })
      toast.success('Verification initiated', {
        description: 'A partner will contact you.',
      })
      bumpRefresh()
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <DesktopHeader
        title="Verification"
        subtitle="Prove what you claim — boost ranking & unlock premium matches"
      />
      <div className="max-w-4xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Hero */}
        <Card className="relative overflow-hidden p-0 border-0">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950" />
          <div className="absolute inset-0 bg-grid opacity-20" />
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-gold/20 blur-3xl" />
          <div className="relative p-6 text-primary-foreground">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/20">
                <BadgeCheck className="h-6 w-6 text-gold" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-semibold tracking-tight">
                  What you see is what you get.
                </h2>
                <p className="mt-1 text-sm text-emerald-100/80">
                  Verification improves ranking and unlocks significant algorithmic boosts.
                  Verified profiles surface first in discovery and earn higher conversion rates.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge className="bg-gold/20 text-gold border-gold/30">
                    <ShieldCheck className="h-3 w-3 mr-1" />
                    {verifiedCount}/{CATEGORIES.length} verified
                  </Badge>
                  <Badge className="bg-white/10 text-emerald-50 border-white/15">
                    <Lock className="h-3 w-3 mr-1" />
                    Medical reports stay private
                  </Badge>
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Category grid */}
        {loading ? (
          <div className="grid sm:grid-cols-2 gap-4" aria-hidden>
            {CATEGORIES.map((c) => (
              <Card key={c} className="p-5 space-y-3">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-10 w-10 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
                <Skeleton className="h-9 w-full" />
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {CATEGORIES.map((cat) => {
              const v = byCategory.get(cat)
              const status: EffectiveStatus = v?.status ?? 'none'
              const meta = VERIFICATION_META[cat]
              const Icon = CATEGORY_ICON[cat]
              const s = STATUS_STYLE[status]
              const StatusIcon = s.icon

              return (
                <Card key={cat} className="p-5 flex flex-col gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                        status === 'verified'
                          ? 'bg-emerald-500/10 text-emerald-500'
                          : status === 'pending'
                            ? 'bg-amber-500/10 text-amber-500'
                            : status === 'expired' || status === 'rejected'
                              ? 'bg-rose-500/10 text-rose-500'
                              : 'bg-muted text-muted-foreground'
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-sm leading-tight">{meta.label}</h3>
                        <Badge
                          variant="outline"
                          className={cn('shrink-0 gap-1 text-[10px] font-medium', s.cls)}
                        >
                          <StatusIcon className="h-3 w-3" />
                          {s.label}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                        {meta.description}
                      </p>
                    </div>
                  </div>

                  {/* Verified value + provider block */}
                  {v && (v.value || v.provider || v.issuedAt || v.expiresAt) ? (
                    <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5 text-xs">
                      {v.value && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Verified value</span>
                          <span className="font-semibold text-foreground">{v.value}</span>
                        </div>
                      )}
                      {v.provider && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Provider</span>
                          <span className="text-foreground">{v.provider}</span>
                        </div>
                      )}
                      {v.issuedAt && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Issued</span>
                          <span className="text-foreground">{timeAgo(v.issuedAt)}</span>
                        </div>
                      )}
                      {v.expiresAt && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Expires</span>
                          <span className="text-foreground">
                            {fmtDate(v.expiresAt)}
                            {status === 'verified' && (
                              <span className="text-muted-foreground"> · {timeAgo(v.expiresAt)}</span>
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Action button */}
                  <div className="mt-auto pt-1">
                    <Button
                      onClick={() => handleVerify(cat)}
                      disabled={status === 'pending' || status === 'verified' || busy === cat}
                      className={cn(
                        'w-full',
                        status === 'verified'
                          ? 'bg-emerald-600 text-white hover:bg-emerald-600'
                          : status === 'expired'
                            ? 'bg-gold text-gold-foreground hover:bg-gold/90'
                            : ''
                      )}
                      variant={status === 'verified' || status === 'pending' ? 'secondary' : 'default'}
                    >
                      {busy === cat ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          Initiating…
                        </>
                      ) : status === 'pending' ? (
                        <>
                          <Clock className="h-4 w-4" />
                          Pending…
                        </>
                      ) : status === 'verified' ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          Verified
                        </>
                      ) : status === 'expired' ? (
                        <>
                          <RefreshCw className="h-4 w-4" />
                          Renew · {fmtMoney(COST[cat])}
                        </>
                      ) : (
                        <>
                          <BadgeCheck className="h-4 w-4" />
                          Verify · {fmtMoney(COST[cat])}
                        </>
                      )}
                    </Button>
                  </div>
                </Card>
              )
            })}
          </div>
        )}

        {/* Note card */}
        <Card className="p-5 border-gold/20 bg-gold/5">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/15 text-gold">
              <Info className="h-4 w-4" />
            </div>
            <div className="text-sm space-y-1.5">
              <div className="flex items-center gap-1.5 font-medium">
                <Sparkles className="h-3.5 w-3.5 text-gold" />
                How verification works
              </div>
              <p className="text-muted-foreground leading-relaxed">
                Appearance Rating uses separate scales for male &amp; female profiles.
                STD verification is performed through partner laboratories — only status is shown,
                never medical reports. Height, weight, photography and video verifications are
                conducted by platform agents or vetted partners in person.
              </p>
            </div>
          </div>
        </Card>
      </div>
    </>
  )
}
