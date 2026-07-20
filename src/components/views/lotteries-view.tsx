'use client'

import { useEffect, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { fmtMoney, timeAgo, daysLeft } from '@/lib/domain'
import { toast } from 'sonner'
import type { Lottery } from '@/lib/types'
import {
  Ticket,
  Plus,
  Trophy,
  Clock,
  CalendarClock,
  Target,
  Sparkles,
  Users,
  CheckCircle2,
  Loader2,
  Crown,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export function LotteriesView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [lotteries, setLotteries] = useState<Lottery[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)

  useEffect(() => {
    api<{ lotteries: Lottery[] }>('/api/lotteries')
      .then((r) => setLotteries(r.lotteries))
      .catch((e: unknown) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [refreshKey])

  const onBought = () => {
    toast.success('Tickets purchased — good luck!')
    bumpRefresh()
  }

  const onCreated = () => {
    setDialogOpen(false)
    toast.success('Lottery created — community can now buy tickets')
    bumpRefresh()
  }

  return (
    <>
      <DesktopHeader
        title="Lotteries"
        subtitle="Community-funded subscriptions — winners chosen at draw time"
        action={
          <Button
            size="sm"
            className="bg-gold text-gold-foreground hover:bg-gold/90"
            onClick={() => setDialogOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" /> New Lottery
          </Button>
        }
      />

      <div className="max-w-4xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Intro card */}
        <Card className="relative overflow-hidden p-0 border-0">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-800 via-emerald-900 to-emerald-950" />
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-gold/15 blur-3xl" />
          <div className="relative p-5 text-primary-foreground">
            <div className="flex items-center gap-2 text-emerald-100/80 text-xs uppercase tracking-widest">
              <Ticket className="h-3.5 w-3.5" /> How it works
            </div>
            <h3 className="mt-1.5 font-semibold text-base">Pool funds, win subscriptions</h3>
            <p className="text-xs text-emerald-100/70 mt-1 leading-relaxed max-w-xl">
              Anyone can launch a lottery to raise funds for subscriptions to a target profile. Tickets are sold at a fixed
              price; at the draw time, winners are chosen randomly. The platform purchases subscriptions on their behalf —
              profile owners receive normal subscription income.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-md bg-white/10 border border-white/15 px-2 py-1">
                <Target className="h-3 w-3 text-gold" /> Set ticket price & cap
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-white/10 border border-white/15 px-2 py-1">
                <CalendarClock className="h-3 w-3 text-gold" /> Pick draw date
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-white/10 border border-white/15 px-2 py-1">
                <Trophy className="h-3 w-3 text-gold" /> Winners get subscriptions
              </span>
            </div>
          </div>
        </Card>

        {/* Lottery grid */}
        {loading ? (
          <div className="grid sm:grid-cols-2 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i} className="p-4">
                <div className="h-40 animate-pulse bg-muted/40 rounded" />
              </Card>
            ))}
          </div>
        ) : lotteries.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title="No active lotteries"
            desc="Create the first lottery to raise community funds for subscriptions."
            action={
              <Button
                size="sm"
                className="bg-gold text-gold-foreground hover:bg-gold/90"
                onClick={() => setDialogOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" /> New Lottery
              </Button>
            }
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {lotteries.map((l) => (
              <LotteryCard key={l.id} lottery={l} onBought={onBought} />
            ))}
          </div>
        )}
      </div>

      <NewLotteryDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreated={onCreated} />
    </>
  )
}

function LotteryCard({
  lottery,
  onBought,
}: {
  lottery: Lottery
  onBought: () => void
}) {
  const [qty, setQty] = useState(1)
  const [busy, setBusy] = useState(false)

  const isOpen = lottery.status === 'open'
  const isCompleted = lottery.status === 'completed' && !!lottery.winnerId
  const soldPct = lottery.maxTickets > 0 ? Math.min(100, (lottery.ticketsSold / lottery.maxTickets) * 100) : 0
  const remaining = Math.max(0, lottery.maxTickets - lottery.ticketsSold)

  const buy = async () => {
    if (!qty || qty < 1) return toast.error('Enter a valid quantity')
    if (qty > remaining) return toast.error(`Only ${remaining} ticket${remaining === 1 ? '' : 's'} left`)
    setBusy(true)
    try {
      await api('/api/lotteries', {
        method: 'PATCH',
        body: JSON.stringify({ id: lottery.id, quantity: qty }),
      })
      onBought()
      setQty(1)
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4 flex flex-col">
      {/* Header */}
      <div className="flex items-start gap-2.5">
        <Avatar className="h-9 w-9">
          <AvatarImage src={lottery.creator.avatarUrl || undefined} alt={lottery.creator.name} />
          <AvatarFallback className="text-xs">{initials(lottery.creator.name)}</AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-sm leading-tight truncate">{lottery.title}</div>
          <div className="text-[11px] text-muted-foreground truncate">
            by {lottery.creator.name} · {timeAgo(lottery.createdAt)}
          </div>
        </div>
        <StatusBadge status={lottery.status} winnerId={lottery.winnerId} />
      </div>

      {/* Description */}
      <p className="mt-2.5 text-xs text-muted-foreground line-clamp-2 leading-relaxed">
        {lottery.description || 'No description provided.'}
      </p>

      {/* Target profile */}
      {lottery.targetProfile && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px]">
          <Target className="h-3 w-3 text-gold shrink-0" />
          <span className="text-muted-foreground">Target:</span>
          <span className="font-medium truncate">{lottery.targetProfile.owner.name}</span>
          <span className="text-muted-foreground truncate">· {lottery.targetProfile.tagline}</span>
        </div>
      )}

      {/* Spec badges */}
      <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
        <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20">
          <Target className="h-2.5 w-2.5 mr-1" /> {lottery.targetSlots} × {lottery.targetDuration}
        </Badge>
        <Badge variant="outline" className="text-[10px]">
          <Ticket className="h-2.5 w-2.5 mr-1" /> {fmtMoney(lottery.ticketPrice)} / ticket
        </Badge>
        {lottery.myTickets > 0 && (
          <Badge variant="outline" className="text-[10px] bg-gold/10 text-gold border-gold/30">
            <Crown className="h-2.5 w-2.5 mr-1" /> You hold {lottery.myTickets}
          </Badge>
        )}
      </div>

      {/* Progress */}
      <div className="mt-3">
        <div className="flex items-center justify-between text-[11px] mb-1.5">
          <span className="text-muted-foreground inline-flex items-center gap-1">
            <Users className="h-3 w-3" /> {lottery.ticketsSold} / {lottery.maxTickets} sold
          </span>
          <span className="font-medium">{Math.round(soldPct)}%</span>
        </div>
        <Progress value={soldPct} className="h-1.5" />
      </div>

      {/* Footer */}
      <div className="mt-3 flex items-center justify-between gap-2 pt-3 border-t border-border">
        {isCompleted ? (
          <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
            <Trophy className="h-3.5 w-3.5 text-gold" /> Winner drawn
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <CalendarClock className="h-3 w-3" />
            {lottery.status === 'drawing' ? 'Drawing…' : `draws in ${daysLeft(lottery.drawAt)}d`}
          </div>
        )}

        {isOpen && (
          <div className="flex items-center gap-1.5">
            <Input
              type="number"
              min={1}
              max={remaining}
              value={qty}
              onChange={(e) => setQty(Math.max(1, parseInt(e.target.value) || 1))}
              className="h-8 w-16 text-sm"
              aria-label="Ticket quantity"
            />
            <Button
              size="sm"
              className="h-8 bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={buy}
              disabled={busy || remaining === 0}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ticket className="h-3.5 w-3.5" />}
              Buy
            </Button>
          </div>
        )}

        {lottery.status === 'drawing' && (
          <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20">
            <Loader2 className="h-2.5 w-2.5 mr-1 animate-spin" /> Drawing
          </Badge>
        )}
      </div>

      {isOpen && remaining === 0 && (
        <div className="mt-2 rounded-md bg-emerald-500/5 border border-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
          <CheckCircle2 className="h-3 w-3" /> Sold out — awaiting draw
        </div>
      )}
    </Card>
  )
}

function NewLotteryDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: () => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [ticketPrice, setTicketPrice] = useState('10')
  const [maxTickets, setMaxTickets] = useState('100')
  const [targetDuration, setTargetDuration] = useState<'monthly' | 'yearly'>('yearly')
  const [targetSlots, setTargetSlots] = useState('5')
  const [targetProfileId, setTargetProfileId] = useState('')
  const [drawInDays, setDrawInDays] = useState('14')
  const [submitting, setSubmitting] = useState(false)

  const reset = () => {
    setTitle('')
    setDescription('')
    setTicketPrice('10')
    setMaxTickets('100')
    setTargetDuration('yearly')
    setTargetSlots('5')
    setTargetProfileId('')
    setDrawInDays('14')
  }

  const submit = async () => {
    if (!title.trim()) return toast.error('Enter a title')
    const price = parseFloat(ticketPrice)
    const max = parseInt(maxTickets)
    const slots = parseInt(targetSlots)
    const days = parseInt(drawInDays)
    if (!price || price <= 0) return toast.error('Enter a valid ticket price')
    if (!max || max <= 0) return toast.error('Enter a valid ticket cap')
    if (!slots || slots <= 0) return toast.error('Enter valid target slots')
    if (!days || days <= 0) return toast.error('Enter a valid draw window')

    setSubmitting(true)
    try {
      await api('/api/lotteries', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          ticketPrice: price,
          maxTickets: max,
          targetDuration,
          targetSlots: slots,
          targetProfileId: targetProfileId.trim() || null,
          drawInDays: days,
        }),
      })
      reset()
      onCreated()
    } catch (e: unknown) {
      toast.error((e as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  // Quick projection
  const price = parseFloat(ticketPrice) || 0
  const max = parseInt(maxTickets) || 0
  const slots = parseInt(targetSlots) || 0
  const projectedPool = price * max
  const perSlot = slots > 0 ? projectedPool / slots : 0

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
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Ticket className="h-4 w-4 text-gold" /> New Lottery
          </DialogTitle>
          <DialogDescription>
            Launch a community-funded lottery. Winners receive subscriptions; profile owners are paid normally.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 max-h-[60vh] overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label htmlFor="l-title">Title</Label>
            <Input
              id="l-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. 5 Yearly Subscriptions Pool"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="l-desc">Description</Label>
            <Textarea
              id="l-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this lottery funds and why people should join…"
              rows={3}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="l-price">Ticket price (tUSD)</Label>
              <Input
                id="l-price"
                type="number"
                min={0}
                value={ticketPrice}
                onChange={(e) => setTicketPrice(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="l-max">Max tickets</Label>
              <Input
                id="l-max"
                type="number"
                min={1}
                value={maxTickets}
                onChange={(e) => setMaxTickets(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground">
              Target subscription type
            </Label>
            <RadioGroup
              value={targetDuration}
              onValueChange={(v) => setTargetDuration(v as 'monthly' | 'yearly')}
              className="grid grid-cols-2 gap-2"
            >
              <DurationCard value="monthly" current={targetDuration} />
              <DurationCard value="yearly" current={targetDuration} gold />
            </RadioGroup>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="l-slots">Target slots</Label>
              <Input
                id="l-slots"
                type="number"
                min={1}
                value={targetSlots}
                onChange={(e) => setTargetSlots(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="l-draw">Draw in (days)</Label>
              <Input
                id="l-draw"
                type="number"
                min={1}
                value={drawInDays}
                onChange={(e) => setDrawInDays(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="l-prof">Target profile ID (optional)</Label>
            <Input
              id="l-prof"
              value={targetProfileId}
              onChange={(e) => setTargetProfileId(e.target.value)}
              placeholder="leave blank for general pool"
            />
          </div>

          {/* Projection */}
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5 text-xs">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Sparkles className="h-3 w-3 text-gold" /> Projection
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total pool if sold out</span>
              <span className="font-semibold">{fmtMoney(projectedPool)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Per subscription (×{slots})</span>
              <span className="font-semibold">{fmtMoney(perSlot)}</span>
            </div>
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
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Create lottery
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DurationCard({
  value,
  current,
  gold,
}: {
  value: 'monthly' | 'yearly'
  current: string
  gold?: boolean
}) {
  const selected = value === current
  return (
    <Label
      htmlFor={`dc-${value}`}
      className={cn(
        'cursor-pointer rounded-lg border p-2.5 flex items-center gap-2 transition-all capitalize',
        selected
          ? gold
            ? 'border-gold/60 bg-gold/5 ring-1 ring-gold/40'
            : 'border-emerald-500/60 bg-emerald-500/5 ring-1 ring-emerald-500/40'
          : 'border-border hover:border-primary/40'
      )}
    >
      <RadioGroupItem value={value} id={`dc-${value}`} className="sr-only" />
      <Clock className={cn('h-3.5 w-3.5', selected ? (gold ? 'text-gold' : 'text-emerald-600 dark:text-emerald-400') : 'text-muted-foreground')} />
      <span className="text-sm font-medium">{value}</span>
    </Label>
  )
}

function StatusBadge({ status, winnerId }: { status: Lottery['status']; winnerId: string | null }) {
  if (status === 'completed' && winnerId) {
    return (
      <Badge variant="outline" className="text-[10px] bg-gold/15 text-gold border-gold/30">
        <Trophy className="h-2.5 w-2.5 mr-1" /> Drawn
      </Badge>
    )
  }
  const map: Record<string, string> = {
    open: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    drawing: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
    completed: 'bg-muted text-muted-foreground border-border',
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

function EmptyState({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: typeof Ticket
  title: string
  desc: string
  action?: React.ReactNode
}) {
  return (
    <div className="text-center py-16 text-muted-foreground">
      <Icon className="h-10 w-10 mx-auto mb-3 opacity-40" />
      <p className="font-medium">{title}</p>
      <p className="text-sm mt-1">{desc}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
