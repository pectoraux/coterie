'use client'

import { useEffect, useMemo, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Stars } from '@/components/stars'
import { timeAgo } from '@/lib/domain'
import { toast } from 'sonner'
import type { Rating, AppConfig } from '@/lib/types'
import {
  Star, User, Crown, TrendingDown, Lock, Quote, Inbox, ArrowUpDown,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface MeResponse {
  me: {
    id: string
    name: string
    handle: string
    avatarUrl: string | null
    profile: {
      ratingAvg: number
      ratingCount: number
      responseRate: number
    } | null
    verifications: unknown[]
  } | null
}

interface SubscriberMetrics {
  politeness?: number | null
  honesty?: number | null
  reliability?: number | null
  commitments?: number | null
}
interface OwnerMetrics {
  authenticity?: number | null
  communication?: number | null
  reliability?: number | null
  appointments?: number | null
  matching?: number | null
}

const SUBSCRIBER_FIELDS: { key: keyof SubscriberMetrics; label: string }[] = [
  { key: 'politeness', label: 'Politeness' },
  { key: 'honesty', label: 'Honesty' },
  { key: 'reliability', label: 'Reliability' },
  { key: 'commitments', label: 'Commitments' },
]

const OWNER_FIELDS: { key: keyof OwnerMetrics; label: string }[] = [
  { key: 'authenticity', label: 'Authenticity' },
  { key: 'communication', label: 'Communication' },
  { key: 'reliability', label: 'Reliability' },
  { key: 'appointments', label: 'Appointments' },
  { key: 'matching', label: 'Matching' },
]

function avg(values: (number | null | undefined)[]): number {
  const nums = values.filter((v): v is number => typeof v === 'number' && v > 0)
  if (nums.length === 0) return 0
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

function fmtMonth(month: string): string {
  // month is "YYYY-MM"
  const [y, m] = month.split('-')
  const d = new Date(Number(y), Number(m) - 1, 1)
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
}

function initials(name: string): string {
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
}

export function RatingsView() {
  const { refreshKey } = useApp()
  const [given, setGiven] = useState<Rating[]>([])
  const [received, setReceived] = useState<Rating[]>([])
  const [me, setMe] = useState<MeResponse['me']>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api<{ given: Rating[]; received: Rating[] }>('/api/ratings'),
      api<MeResponse>('/api/me'),
      api<{ config: AppConfig }>('/api/config').catch(() => ({ config: null as AppConfig | null })),
    ])
      .then(([r, m, c]) => {
        setGiven(r.given)
        setReceived(r.received)
        setMe(m.me)
        setConfig(c.config)
      })
      .catch((e: unknown) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [refreshKey])

  const subscriberReceived = useMemo(
    () => received.filter((r) => r.role === 'subscriber'),
    [received]
  )
  const ownerReceived = useMemo(
    () => received.filter((r) => r.role === 'owner'),
    [received]
  )

  const subscriberAvg = useMemo(
    () => avg(subscriberReceived.map((r) => r.average)),
    [subscriberReceived]
  )
  const ownerAvg = useMemo(
    () => avg(ownerReceived.map((r) => r.average)),
    [ownerReceived]
  )

  const subscriberMetrics = useMemo(
    () => SUBSCRIBER_FIELDS.map((f) => ({
      label: f.label,
      value: avg(subscriberReceived.map((r) => r[f.key])),
    })),
    [subscriberReceived]
  )

  const ownerMetrics = useMemo(
    () => OWNER_FIELDS.map((f) => ({
      label: f.label,
      value: avg(ownerReceived.map((r) => r[f.key])),
    })),
    [ownerReceived]
  )

  const payoutMap = useMemo(() => {
    if (!config?.ratingPayoutMap) return []
    return [...config.ratingPayoutMap].sort((a, b) => a.rating - b.rating)
  }, [config])

  return (
    <>
      <DesktopHeader
        title="Ratings"
        subtitle="Permanent ratings shape reputation & payout"
      />
      <div className="max-w-4xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Reputation summary */}
        <div className="grid sm:grid-cols-2 gap-4">
          <ReputationCard
            loading={loading}
            title="Subscriber Reputation"
            icon={User}
            accent="emerald"
            avg={subscriberAvg}
            count={subscriberReceived.length}
            metrics={subscriberMetrics}
            note="Poor ratings reduce recommendation priority & application acceptance probability."
          />
          <ReputationCard
            loading={loading}
            title="Profile Owner Reputation"
            icon={Crown}
            accent="gold"
            avg={ownerAvg}
            count={ownerReceived.length}
            metrics={ownerMetrics}
            note="Monthly owner ratings unlock escrow payouts per the mapping below."
          />
        </div>

        {/* My overall profile reputation (if owned) */}
        {me?.profile ? (
          <Card className="p-5">
            <div className="flex flex-wrap items-center gap-4 justify-between">
              <div>
                <div className="text-xs uppercase tracking-widest text-muted-foreground">
                  Your profile reputation
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-bold tracking-tight">
                    {me.profile.ratingAvg.toFixed(1)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    · {me.profile.ratingCount} rating{me.profile.ratingCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Stars value={me.profile.ratingAvg} size={20} />
                <Badge variant="outline" className="gap-1">
                  <ArrowUpDown className="h-3 w-3" />
                  {me.profile.responseRate}% response
                </Badge>
              </div>
            </div>
          </Card>
        ) : null}

        {/* Payout mapping */}
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Lock className="h-4 w-4 text-gold" />
            <h3 className="font-semibold text-sm">Rating → Payout Mapping</h3>
            <Badge variant="secondary" className="ml-auto text-[10px]">Admin-configured</Badge>
          </div>
          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left font-medium text-xs uppercase tracking-wider text-muted-foreground px-4 py-2.5">
                      Monthly Rating
                    </th>
                    <th className="text-right font-medium text-xs uppercase tracking-wider text-muted-foreground px-4 py-2.5">
                      Payout Released
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {payoutMap.map((row, i) => (
                    <tr
                      key={row.rating}
                      className={cn(
                        'border-t border-border',
                        row.rating >= 4 && 'bg-emerald-500/5',
                        row.rating <= 2 && 'bg-rose-500/5'
                      )}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <Stars value={row.rating} size={14} />
                          <span className="text-xs text-muted-foreground">{row.rating}.0</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={cn(
                            'font-semibold',
                            row.rating >= 4
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : row.rating <= 2
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-foreground'
                          )}
                        >
                          {row.payout}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">
            Remaining funds remain locked until future policy determines their destination.
            Administrators can configure this mapping.
          </p>
        </Card>

        {/* Tabs: Received / Given */}
        <Tabs defaultValue="received">
          <TabsList>
            <TabsTrigger value="received" className="gap-1.5">
              <Inbox className="h-3.5 w-3.5" />
              Received
              {received.length > 0 && (
                <Badge variant="secondary" className="ml-1 h-4 px-1 text-[10px]">
                  {received.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="given" className="gap-1.5">
              <Star className="h-3.5 w-3.5" />
              Given
              {given.length > 0 && (
                <Badge variant="secondary" className="ml-1 h-4 px-1 text-[10px]">
                  {given.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="received" className="mt-4 space-y-3">
            {loading ? (
              <RatingSkeletonList />
            ) : received.length === 0 ? (
              <EmptyState
                title="No ratings received yet"
                desc="Ratings from partners you've engaged with will appear here."
              />
            ) : (
              received.map((r) => <RatingCard key={r.id} rating={r} />)
            )}
          </TabsContent>

          <TabsContent value="given" className="mt-4 space-y-3">
            {loading ? (
              <RatingSkeletonList />
            ) : given.length === 0 ? (
              <EmptyState
                title="You haven't rated anyone yet"
                desc="After your partnerships complete a month, rate them from the Partnerships view."
              />
            ) : (
              given.map((r) => <RatingCard key={r.id} rating={r} />)
            )}
          </TabsContent>
        </Tabs>
      </div>
    </>
  )
}

function ReputationCard({
  loading,
  title,
  icon: Icon,
  accent,
  avg: avgValue,
  count,
  metrics,
  note,
}: {
  loading: boolean
  title: string
  icon: typeof User
  accent: 'emerald' | 'gold'
  avg: number
  count: number
  metrics: { label: string; value: number }[]
  note: string
}) {
  const accentText = accent === 'emerald' ? 'text-emerald-500' : 'text-gold'
  const accentBg = accent === 'emerald' ? 'bg-emerald-500/10' : 'bg-gold/15'
  const accentRing = accent === 'emerald' ? 'ring-emerald-500/20' : 'ring-gold/30'

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2.5 mb-4">
        <div
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-lg ring-1',
            accentBg,
            accentRing,
            accentText
          )}
        >
          <Icon className="h-4 w-4" />
        </div>
        <div>
          <h3 className="font-semibold text-sm leading-tight">{title}</h3>
          <p className="text-[11px] text-muted-foreground">
            {count} rating{count === 1 ? '' : 's'} received
          </p>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2.5">
          <Skeleton className="h-10 w-32" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : (
        <>
          <div className="flex items-baseline gap-2.5 mb-4">
            <span className="text-4xl font-bold tracking-tight">
              {count === 0 ? '—' : avgValue.toFixed(1)}
            </span>
            {count > 0 && <Stars value={avgValue} size={18} />}
          </div>

          <div className="space-y-2">
            {metrics.map((m) => (
              <div
                key={m.label}
                className="flex items-center justify-between text-xs gap-3"
              >
                <span className="text-muted-foreground shrink-0">{m.label}</span>
                <div className="flex items-center gap-2 min-w-0">
                  <Stars value={m.value} size={12} />
                  <span className="font-medium tabular-nums w-8 text-right">
                    {count === 0 || m.value === 0 ? '—' : m.value.toFixed(1)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
            <TrendingDown className="h-3 w-3 mt-0.5 shrink-0" />
            <span className="leading-relaxed">{note}</span>
          </div>
        </>
      )}
    </Card>
  )
}

function RatingCard({ rating }: { rating: Rating }) {
  const isOwner = rating.role === 'owner'
  const chips: { label: string; value: number | null | undefined }[] = isOwner
    ? [
        { label: 'Authenticity', value: rating.authenticity },
        { label: 'Communication', value: rating.communication },
        { label: 'Reliability', value: rating.reliability },
        { label: 'Appointments', value: rating.appointments },
        { label: 'Matching', value: rating.matching },
      ]
    : [
        { label: 'Politeness', value: rating.politeness },
        { label: 'Honesty', value: rating.honesty },
        { label: 'Reliability', value: rating.reliability },
        { label: 'Commitments', value: rating.commitments },
      ]

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <Avatar className="h-10 w-10 border border-border shrink-0">
          <AvatarImage src={rating.counterparty.avatarUrl || undefined} alt={rating.counterparty.name} />
          <AvatarFallback className="text-xs">
            {initials(rating.counterparty.name)}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium text-sm truncate">
                {rating.counterparty.name}
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-[11px] text-muted-foreground">
                <Badge
                  variant="outline"
                  className={cn(
                    'gap-1 text-[10px] px-1.5 py-0',
                    isOwner
                      ? 'border-gold/30 bg-gold/10 text-gold'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  )}
                >
                  {isOwner ? <Crown className="h-2.5 w-2.5" /> : <User className="h-2.5 w-2.5" />}
                  {isOwner ? 'Owner' : 'Subscriber'}
                </Badge>
                <span className="truncate">{fmtMonth(rating.month)}</span>
                <span aria-hidden>·</span>
                <span>{timeAgo(rating.createdAt)}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="font-semibold text-sm tabular-nums">
                {rating.average.toFixed(1)}
              </span>
              <Stars value={rating.average} size={14} />
            </div>
          </div>

          {/* Sub-metric chips */}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span
                key={c.label}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px]"
              >
                <span className="text-muted-foreground">{c.label}</span>
                <span className="font-medium tabular-nums">
                  {typeof c.value === 'number' && c.value > 0 ? `${c.value}/5` : '—'}
                </span>
              </span>
            ))}
          </div>

          {rating.comment ? (
            <div className="mt-2.5 flex items-start gap-1.5 text-xs italic text-muted-foreground">
              <Quote className="h-3 w-3 mt-0.5 shrink-0 not-italic" />
              <span className="leading-relaxed">{rating.comment}</span>
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  )
}

function RatingSkeletonList() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <Card key={i} className="p-4">
          <div className="flex items-start gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-48" />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[0, 1, 2, 3].map((j) => (
                  <Skeleton key={j} className="h-5 w-20 rounded-md" />
                ))}
              </div>
            </div>
            <Skeleton className="h-5 w-16" />
          </div>
        </Card>
      ))}
    </>
  )
}

function EmptyState({ title, desc }: { title: string; desc: string }) {
  return (
    <Card className="p-10 text-center border-dashed">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted/50 text-muted-foreground">
        <Star className="h-5 w-5" />
      </div>
      <h3 className="mt-3 text-sm font-medium">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
        {desc}
      </p>
    </Card>
  )
}
