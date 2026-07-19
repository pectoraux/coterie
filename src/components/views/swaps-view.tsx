'use client'

import { useEffect, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { timeAgo, daysLeft } from '@/lib/domain'
import { toast } from 'sonner'
import type { Swap } from '@/lib/types'
import {
  RefreshCw,
  Users,
  Repeat2,
  ArrowLeftRight,
  Check,
  X,
  Plus,
  Inbox,
  Send,
  Clock,
  CalendarClock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type SwapWithMine = Swap & { isMine: boolean }

export function SwapsView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [swaps, setSwaps] = useState<SwapWithMine[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    api<{ swaps: SwapWithMine[] }>('/api/swaps')
      .then((r) => setSwaps(r.swaps))
      .catch((e: unknown) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [refreshKey])

  const incoming = swaps.filter((s) => !s.isMine)
  const mine = swaps.filter((s) => s.isMine)
  const pendingIncoming = incoming.filter((s) => s.status === 'pending')

  const decide = async (id: string, action: 'accept' | 'reject') => {
    setBusyId(id)
    try {
      await api('/api/swaps', { method: 'PATCH', body: JSON.stringify({ id, action }) })
      toast.success(action === 'accept' ? 'Swap accepted — effective at month end' : 'Swap rejected')
      bumpRefresh()
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <DesktopHeader
        title="Swaps"
        subtitle="Exchange subscriptions or subscribers — temporary or permanent"
        action={
          <Button
            size="sm"
            className="bg-gold text-gold-foreground hover:bg-gold/90"
            onClick={() => setDialogOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" /> New Swap
          </Button>
        }
      />

      <div className="max-w-4xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Info / hero card */}
        <Card className="relative overflow-hidden p-0 border-0">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-800 via-emerald-900 to-emerald-950" />
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-gold/15 blur-3xl" />
          <div className="relative p-5 text-primary-foreground">
            <div className="flex items-center gap-2 text-emerald-100/80 text-xs uppercase tracking-widest">
              <RefreshCw className="h-3.5 w-3.5" /> Two Markets
            </div>
            <div className="mt-3 grid sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-white/5 border border-white/10 p-4 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-200">
                    <Users className="h-4 w-4" />
                  </div>
                  <span className="font-semibold text-sm">Subscriber Swaps</span>
                </div>
                <p className="text-xs text-emerald-100/70 mt-2 leading-relaxed">
                  Subscribers exchange the profiles they subscribe to — trade access with another member.
                </p>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 p-4 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gold/20 text-gold">
                    <ArrowLeftRight className="h-4 w-4" />
                  </div>
                  <span className="font-semibold text-sm">Profile Owner Swaps</span>
                </div>
                <p className="text-xs text-emerald-100/70 mt-2 leading-relaxed">
                  Profile owners exchange subscribers — rebalance your roster without churn.
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-black/20 border border-white/10 p-3 text-[11px] text-emerald-100/80">
              <CalendarClock className="h-3.5 w-3.5 mt-0.5 shrink-0 text-gold" />
              <span>
                Swaps become effective only after the current billing month ends. Both parties must approve before activation.
              </span>
            </div>
          </div>
        </Card>

        <Tabs defaultValue="incoming">
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="incoming" className="gap-1.5">
              <Inbox className="h-3.5 w-3.5" /> Incoming
              {pendingIncoming.length > 0 && (
                <Badge className="ml-1 h-4 px-1 text-[10px] bg-gold text-gold-foreground">{pendingIncoming.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="mine" className="gap-1.5">
              <Send className="h-3.5 w-3.5" /> My Requests
              {mine.length > 0 && <span className="text-[10px] text-muted-foreground">· {mine.length}</span>}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="incoming" className="space-y-3 mt-4">
            {loading ? (
              <SkeletonList />
            ) : incoming.length === 0 ? (
              <EmptyState
                icon={Inbox}
                title="No incoming swaps"
                desc="When someone offers you a swap, it will appear here for approval."
              />
            ) : (
              incoming.map((s) => (
                <SwapCard
                  key={s.id}
                  swap={s}
                  incoming
                  busy={busyId === s.id}
                  onDecide={decide}
                />
              ))
            )}
          </TabsContent>

          <TabsContent value="mine" className="space-y-3 mt-4">
            {loading ? (
              <SkeletonList />
            ) : mine.length === 0 ? (
              <EmptyState
                icon={Send}
                title="No swap requests sent"
                desc="Open a New Swap to propose an exchange with another member."
              />
            ) : (
              mine.map((s) => (
                <SwapCard key={s.id} swap={s} incoming={false} busy={false} onDecide={decide} />
              ))
            )}
          </TabsContent>
        </Tabs>
      </div>

      <NewSwapDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={() => {
          setDialogOpen(false)
          bumpRefresh()
        }}
      />
    </>
  )
}

function SwapCard({
  swap,
  incoming,
  busy,
  onDecide,
}: {
  swap: SwapWithMine
  incoming: boolean
  busy: boolean
  onDecide: (id: string, action: 'accept' | 'reject') => void
}) {
  const isPending = swap.status === 'pending'
  const showActions = incoming && isPending

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        {/* Avatar pair */}
        <div className="flex items-center shrink-0">
          <Avatar className="h-10 w-10 border-2 border-background">
            <AvatarImage src={swap.requester.avatarUrl || undefined} alt={swap.requester.name} />
            <AvatarFallback className="text-xs">
              {initials(swap.requester.name)}
            </AvatarFallback>
          </Avatar>
          <div className="-ml-3 flex h-6 w-6 items-center justify-center rounded-full bg-muted border-2 border-background">
            <ArrowLeftRight className="h-3 w-3 text-muted-foreground" />
          </div>
          <Avatar className="h-10 w-10 -ml-2 border-2 border-background">
            <AvatarImage src={swap.offerer.avatarUrl || undefined} alt={swap.offerer.name} />
            <AvatarFallback className="text-xs">
              {initials(swap.offerer.name)}
            </AvatarFallback>
          </Avatar>
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-semibold text-sm truncate">{swap.requester.name}</span>
            <span className="text-muted-foreground text-xs">→</span>
            <span className="font-semibold text-sm truncate">{swap.offerer.name}</span>
          </div>

          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
            <MarketBadge market={swap.market} />
            <ModeBadge mode={swap.mode} />
            <StatusBadge status={swap.status} />
          </div>

          {/* Profile refs */}
          {(swap.requestProfileId || swap.offerProfileId) && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-md bg-muted/40 px-2 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Requests</div>
                <div className="font-mono truncate text-foreground/80">
                  {swap.requestProfileId ? profileShort(swap.requestProfileId) : '—'}
                </div>
              </div>
              <div className="rounded-md bg-muted/40 px-2 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Offers</div>
                <div className="font-mono truncate text-foreground/80">
                  {swap.offerProfileId ? profileShort(swap.offerProfileId) : '—'}
                </div>
              </div>
            </div>
          )}

          <div className="mt-2 flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" /> {timeAgo(swap.createdAt)}
            </span>
            {swap.effectiveAt && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="h-3 w-3" />
                {isPending
                  ? `effective in ${daysLeft(swap.effectiveAt)}d`
                  : `effective ${new Date(swap.effectiveAt).toLocaleDateString()}`}
              </span>
            )}
          </div>
        </div>
      </div>

      {showActions && (
        <div className="mt-3 flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => onDecide(swap.id, 'accept')}
            disabled={busy}
            className="bg-emerald-600 text-white hover:bg-emerald-700"
          >
            <Check className="h-3.5 w-3.5" /> Accept
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onDecide(swap.id, 'reject')}
            disabled={busy}
          >
            <X className="h-3.5 w-3.5" /> Reject
          </Button>
          {incoming && (
            <span className="ml-auto text-[11px] text-muted-foreground inline-flex items-center gap-1">
              <ShieldCheck className="h-3 w-3" /> Awaiting your approval
            </span>
          )}
        </div>
      )}

      {!incoming && isPending && (
        <div className="mt-3 rounded-lg bg-amber-500/5 border border-amber-500/20 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
          <Clock className="h-3 w-3" /> Awaiting offerer approval
        </div>
      )}
    </Card>
  )
}

function NewSwapDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: () => void
}) {
  const [market, setMarket] = useState<'subscriber' | 'owner'>('subscriber')
  const [mode, setMode] = useState<'temporary' | 'permanent'>('temporary')
  const [offererId, setOffererId] = useState('')
  const [requestProfileId, setRequestProfileId] = useState('')
  const [offerProfileId, setOfferProfileId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const reset = () => {
    setMarket('subscriber')
    setMode('temporary')
    setOffererId('')
    setRequestProfileId('')
    setOfferProfileId('')
  }

  const submit = async () => {
    if (!offererId.trim()) return toast.error('Enter an offerer handle or user ID')
    setSubmitting(true)
    try {
      await api('/api/swaps', {
        method: 'POST',
        body: JSON.stringify({
          market,
          mode,
          offererId: offererId.trim(),
          requestProfileId: requestProfileId.trim() || null,
          offerProfileId: offerProfileId.trim() || null,
        }),
      })
      toast.success('Swap request sent — awaiting approval')
      reset()
      onCreated()
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!submitting) {
          onOpenChange(o)
          if (!o) reset()
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Repeat2 className="h-4 w-4 text-gold" /> New Swap Request
          </DialogTitle>
          <DialogDescription>
            Propose an exchange. The other party must approve before the swap is activated.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Market */}
          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground">Market</Label>
            <RadioGroup
              value={market}
              onValueChange={(v) => setMarket(v as 'subscriber' | 'owner')}
              className="grid grid-cols-2 gap-2"
            >
              <RadioCard value="subscriber" current={market} title="Subscriber" desc="Swap profiles you subscribe to" icon={Users} />
              <RadioCard value="owner" current={market} title="Owner" desc="Swap your subscribers" icon={ArrowLeftRight} />
            </RadioGroup>
          </div>

          {/* Mode */}
          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground">Mode</Label>
            <RadioGroup
              value={mode}
              onValueChange={(v) => setMode(v as 'temporary' | 'permanent')}
              className="grid grid-cols-2 gap-2"
            >
              <RadioCard value="temporary" current={mode} title="Temporary" desc="Return to original after a period" icon={Clock} />
              <RadioCard value="permanent" current={mode} title="Permanent" desc="Definitive exchange" icon={Sparkles} gold />
            </RadioGroup>
          </div>

          {/* Offerer */}
          <div className="space-y-1.5">
            <Label htmlFor="offerer">Offerer handle / user ID</Label>
            <Input
              id="offerer"
              value={offererId}
              onChange={(e) => setOffererId(e.target.value)}
              placeholder="@handle or user id"
            />
          </div>

          {/* Profiles */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="reqProfile">Request profile ID</Label>
              <Input
                id="reqProfile"
                value={requestProfileId}
                onChange={(e) => setRequestProfileId(e.target.value)}
                placeholder="optional"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="offProfile">Offer profile ID</Label>
              <Input
                id="offProfile"
                value={offerProfileId}
                onChange={(e) => setOfferProfileId(e.target.value)}
                placeholder="optional"
              />
            </div>
          </div>

          <div className="rounded-lg bg-muted/40 border border-border px-3 py-2 text-[11px] text-muted-foreground flex items-start gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 mt-0.5 shrink-0 text-gold" />
            <span>Effective at the end of the current billing month. Both parties must approve.</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={submitting}
            className="bg-emerald-600 text-white hover:bg-emerald-700"
          >
            <Send className="h-3.5 w-3.5" /> Send request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RadioCard({
  value,
  current,
  title,
  desc,
  icon: Icon,
  gold,
}: {
  value: string
  current: string
  title: string
  desc: string
  icon: typeof Users
  gold?: boolean
}) {
  const selected = value === current
  return (
    <Label
      htmlFor={`rc-${value}`}
      className={cn(
        'cursor-pointer rounded-lg border p-3 flex items-start gap-2.5 transition-all',
        selected
          ? gold
            ? 'border-gold/60 bg-gold/5 ring-1 ring-gold/40'
            : 'border-emerald-500/60 bg-emerald-500/5 ring-1 ring-emerald-500/40'
          : 'border-border hover:border-primary/40'
      )}
    >
      <RadioGroupItem value={value} id={`rc-${value}`} className="sr-only" />
      <div
        className={cn(
          'flex h-7 w-7 items-center justify-center rounded-md shrink-0',
          selected
            ? gold
              ? 'bg-gold/15 text-gold'
              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-muted text-muted-foreground'
        )}
      >
        <Icon className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0">
        <div className="text-sm font-medium leading-tight">{title}</div>
        <div className="text-[11px] text-muted-foreground leading-tight mt-0.5">{desc}</div>
      </div>
    </Label>
  )
}

function MarketBadge({ market }: { market: 'subscriber' | 'owner' }) {
  return market === 'subscriber' ? (
    <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20">
      <Users className="h-2.5 w-2.5 mr-1" /> Subscriber
    </Badge>
  ) : (
    <Badge variant="outline" className="text-[10px] bg-gold/10 text-gold border-gold/30">
      <ArrowLeftRight className="h-2.5 w-2.5 mr-1" /> Owner
    </Badge>
  )
}

function ModeBadge({ mode }: { mode: 'temporary' | 'permanent' }) {
  return mode === 'temporary' ? (
    <Badge variant="outline" className="text-[10px] capitalize">{mode}</Badge>
  ) : (
    <Badge variant="outline" className="text-[10px] bg-gold/10 text-gold border-gold/30 capitalize">
      <Sparkles className="h-2.5 w-2.5 mr-1" /> {mode}
    </Badge>
  )
}

function StatusBadge({ status }: { status: 'pending' | 'accepted' | 'rejected' }) {
  const map: Record<string, string> = {
    pending: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
    accepted: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    rejected: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
  }
  return (
    <Badge variant="outline" className={cn('text-[10px] capitalize', map[status])}>
      {status}
    </Badge>
  )
}

function initials(name: string) {
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
}

function profileShort(id: string) {
  return id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id
}

function EmptyState({ icon: Icon, title, desc }: { icon: typeof Inbox; title: string; desc: string }) {
  return (
    <div className="text-center py-16 text-muted-foreground">
      <Icon className="h-10 w-10 mx-auto mb-3 opacity-40" />
      <p className="font-medium">{title}</p>
      <p className="text-sm mt-1">{desc}</p>
    </div>
  )
}

function SkeletonList() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i} className="p-4">
          <div className="h-20 animate-pulse bg-muted/40 rounded" />
        </Card>
      ))}
    </div>
  )
}
