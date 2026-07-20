'use client'

import { useEffect, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Stars } from '@/components/stars'
import { fmtMoney, timeAgo, daysLeft } from '@/lib/domain'
import { toast } from 'sonner'
import type { Application, Partnership } from '@/lib/types'
import {
  Inbox, Send, Check, X, ArrowLeftRight, Clock, MessageSquare,
  Radar, Calendar, Users, Sparkles, Handshake,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export function PartnershipsView() {
  const { refreshKey, bumpRefresh, openConversation } = useApp()
  const [incoming, setIncoming] = useState<Application[]>([])
  const [outgoing, setOutgoing] = useState<Application[]>([])
  const [subscribed, setSubscribed] = useState<(Partnership & { role: string })[]>([])
  const [holders, setHolders] = useState<(Partnership & { role: string })[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api<{ outgoing: Application[]; incoming: Application[] }>('/api/applications'),
      api<{ subscribed: any[]; holders: any[] }>('/api/partnerships'),
    ]).then(([a, p]) => {
      setIncoming(a.incoming)
      setOutgoing(a.outgoing)
      setSubscribed(p.subscribed)
      setHolders(p.holders)
    }).finally(() => setLoading(false))
  }, [refreshKey])

  const decide = async (id: string, action: 'accept' | 'reject' | 'counter', extra?: { awardedSlots?: number; counterPrice?: number }) => {
    try {
      await api('/api/applications', { method: 'PATCH', body: JSON.stringify({ id, action, ...extra }) })
      toast.success(action === 'accept' ? 'Application accepted' : action === 'reject' ? 'Application rejected' : 'Counter-offer sent')
      bumpRefresh()
    } catch (e: unknown) { toast.error((e as Error).message) }
  }

  const pendingIncoming = incoming.filter((a) => a.status === 'pending' || a.status === 'countered')

  return (
    <>
      <DesktopHeader title="Partnerships" subtitle="Applications in & out, and your active circle" />
      <div className="px-4 md:px-6 lg:px-8 py-5 max-w-5xl mx-auto">
        <Tabs defaultValue="incoming">
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="incoming" className="gap-1.5">
              <Inbox className="h-3.5 w-3.5" /> Incoming
              {pendingIncoming.length > 0 && <Badge className="ml-1 h-4 px-1 text-[10px]">{pendingIncoming.length}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="outgoing" className="gap-1.5"><Send className="h-3.5 w-3.5" /> Applied</TabsTrigger>
            <TabsTrigger value="subscribed" className="gap-1.5"><Handshake className="h-3.5 w-3.5" /> Subscribed</TabsTrigger>
            <TabsTrigger value="holders" className="gap-1.5"><Users className="h-3.5 w-3.5" /> Your Subscribers</TabsTrigger>
          </TabsList>

          {/* Incoming applications */}
          <TabsContent value="incoming" className="space-y-3 mt-4">
            {loading ? <SkeletonList /> : pendingIncoming.length === 0 ? (
              <EmptyState icon={Inbox} title="No pending applications" desc="When someone applies to partner with you, they’ll appear here." />
            ) : (
              pendingIncoming.map((a) => <IncomingCard key={a.id} app={a} onDecide={decide} />)
            )}
          </TabsContent>

          {/* Outgoing */}
          <TabsContent value="outgoing" className="space-y-3 mt-4">
            {loading ? <SkeletonList /> : outgoing.length === 0 ? (
              <EmptyState icon={Send} title="No applications sent" desc="Browse Discover and apply to partner with someone." />
            ) : outgoing.map((a) => <OutgoingCard key={a.id} app={a} />)}
          </TabsContent>

          {/* Subscribed (I subscribe to others) */}
          <TabsContent value="subscribed" className="space-y-3 mt-4">
            {loading ? <SkeletonList /> : subscribed.length === 0 ? (
              <EmptyState icon={Handshake} title="No active subscriptions" desc="Your partnerships will appear here once accepted." />
            ) : subscribed.map((p) => <PartnershipCard key={p.id} p={p} role="subscriber" onMessage={() => openConversation(p.id)} />)}
          </TabsContent>

          {/* Holders (others subscribe to me) */}
          <TabsContent value="holders" className="space-y-3 mt-4">
            {loading ? <SkeletonList /> : holders.length === 0 ? (
              <EmptyState icon={Users} title="No active subscribers" desc="Accept applications to grow your circle." />
            ) : holders.map((p) => <PartnershipCard key={p.id} p={p} role="owner" onMessage={() => openConversation(p.id)} />)}
          </TabsContent>
        </Tabs>
      </div>
    </>
  )
}

function IncomingCard({ app, onDecide }: { app: Application; onDecide: (id: string, action: 'accept' | 'reject' | 'counter', extra?: any) => void }) {
  const [counterPrice, setCounterPrice] = useState('')
  const [awardedSlots, setAwardedSlots] = useState(app.slotsRequested)
  const [showCounter, setShowCounter] = useState(false)
  const isCountered = app.status === 'countered'

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <Avatar className="h-11 w-11">
          <AvatarImage src={app.applicant.avatarUrl || undefined} />
          <AvatarFallback>{app.applicant.name.split(' ').map((n) => n[0]).join('')}</AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold">{app.applicant.name}</span>
            <Badge variant="outline" className="text-[10px]">@{app.applicant.handle}</Badge>
            <Stars value={app.applicant.ratingAvg} size={11} />
            {app.exclusiveAll && <Badge className="bg-gold/15 text-gold-foreground dark:text-gold border-gold/30 text-[10px]">Exclusive</Badge>}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">Applied {timeAgo(app.createdAt)} · {app.duration} · {app.slotsRequested} slot{app.slotsRequested > 1 ? 's' : ''}{app.offeredPrice ? ` · offered ${fmtMoney(app.offeredPrice)}` : ''}</p>
        </div>
      </div>

      {app.message && (
        <div className="mt-3 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground italic">“{app.message}”</div>
      )}

      {isCountered && app.counterPrice && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          You countered at <span className="font-semibold">{fmtMoney(app.counterPrice)}</span>. Awaiting their response.
        </div>
      )}

      {showCounter && (
        <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
          <Label className="text-xs">Counter price (per slot)</Label>
          <Input type="number" value={counterPrice} onChange={(e) => setCounterPrice(e.target.value)} placeholder="e.g. 200" />
          <Label className="text-xs">Slots to award</Label>
          <Input type="number" value={awardedSlots} onChange={(e) => setAwardedSlots(parseInt(e.target.value) || 1)} />
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onDecide(app.id, 'counter', { counterPrice: parseFloat(counterPrice), awardedSlots })}>Send counter</Button>
            <Button size="sm" variant="ghost" onClick={() => setShowCounter(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {!isCountered && !showCounter && (
        <div className="mt-3 flex items-center gap-2 flex-wrap">
          <Button size="sm" onClick={() => onDecide(app.id, 'accept', { awardedSlots })}>
            <Check className="h-3.5 w-3.5" /> Accept
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowCounter(true)}>
            <ArrowLeftRight className="h-3.5 w-3.5" /> Counter
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDecide(app.id, 'reject')}>
            <X className="h-3.5 w-3.5" /> Reject
          </Button>
          {app.exclusiveAll && <span className="text-[11px] text-muted-foreground ml-auto">They requested all remaining slots</span>}
        </div>
      )}
    </Card>
  )
}

function OutgoingCard({ app }: { app: Application }) {
  const statusStyle: Record<string, string> = {
    pending: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
    accepted: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
    rejected: 'bg-rose-500/10 text-rose-600 border-rose-500/20',
    countered: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
  }
  return (
    <Card className="p-4 flex items-center gap-3">
      {app.profile?.owner && (
        <Avatar className="h-11 w-11">
          <AvatarImage src={app.profile.owner.avatarUrl || undefined} />
          <AvatarFallback>{app.profile.owner.name.split(' ').map((n) => n[0]).join('')}</AvatarFallback>
        </Avatar>
      )}
      <div className="flex-1 min-w-0">
        <div className="font-semibold truncate">{app.profile?.owner?.name || 'Profile'}</div>
        <div className="text-xs text-muted-foreground truncate">{app.profile?.tagline}</div>
        <div className="text-[11px] text-muted-foreground mt-0.5">
          {app.duration} · {app.slotsRequested} slot{app.slotsRequested > 1 ? 's' : ''}{app.offeredPrice ? ` · ${fmtMoney(app.offeredPrice)}` : ''} · {timeAgo(app.createdAt)}
        </div>
      </div>
      <Badge variant="outline" className={cn('capitalize', statusStyle[app.status])}>{app.status}</Badge>
      {app.status === 'countered' && app.counterPrice && (
        <div className="text-xs text-right">
          <div className="text-muted-foreground">Counter</div>
          <div className="font-semibold">{fmtMoney(app.counterPrice)}</div>
        </div>
      )}
    </Card>
  )
}

function PartnershipCard({ p, role, onMessage }: { p: Partnership & { role: string }; role: 'subscriber' | 'owner'; onMessage: () => void }) {
  const counterparty = role === 'subscriber' ? p.owner : p.holder
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <Avatar className="h-11 w-11">
          <AvatarImage src={counterparty.avatarUrl || undefined} />
          <AvatarFallback>{counterparty.name.split(' ').map((n) => n[0]).join('')}</AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold truncate">{counterparty.name}</span>
            <Badge variant="secondary" className="text-[10px] capitalize">{p.duration}</Badge>
          </div>
          <p className="text-xs text-muted-foreground truncate">{p.profile.tagline}</p>
          <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Calendar className="h-3 w-3" /> {daysLeft(p.endDate)}d left</span>
            <span className="inline-flex items-center gap-1"><Radar className="h-3 w-3" /> {p.meetingsThisMonth} meeting{p.meetingsThisMonth !== 1 ? 's' : ''} this month</span>
            <span className="inline-flex items-center gap-1"><Sparkles className="h-3 w-3" /> {fmtMoney(p.pricePaid)} paid</span>
            {p.ratingGiven && <span className="inline-flex items-center gap-1"><Stars value={p.ratingGiven} size={10} /></span>}
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={onMessage}>
          <MessageSquare className="h-3.5 w-3.5" />
        </Button>
      </div>
      {p.meetingsThisMonth === 0 && (
        <div className="mt-2.5 rounded-lg bg-amber-500/5 border border-amber-500/20 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">
          No verified meeting this month — payouts require a verified proximity meeting.
        </div>
      )}
    </Card>
  )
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
        <Card key={i} className="p-4"><div className="h-16 animate-pulse bg-muted/40 rounded" /></Card>
      ))}
    </div>
  )
}


