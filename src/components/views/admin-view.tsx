'use client'

import { useEffect, useState, useCallback, useMemo } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { fmtMoney, timeAgo } from '@/lib/domain'
import { cn } from '@/lib/utils'
import {
  ShieldCheck, Users, FileText, Handshake, Wallet, BadgeCheck, Radar,
  Ticket, SlidersHorizontal, ScrollText, ShieldX, Search, Ban, RotateCcw,
  Check, X, Trophy, Loader2, Flag, AlertCircle, ArrowUp, UserPlus,
} from 'lucide-react'
import type { AppConfig } from '@/lib/types'
import type { Role } from '@prisma/client'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface Overview {
  kpis: {
    totalUsers: number
    activePartnerships: number
    monthlyVolume: number
    pendingWithdrawals: number
    pendingVerifications: number
    openApplications: number
  }
  audit: AuditRow[]
}

interface AuditRow {
  id: string
  actorId: string | null
  action: string
  entityType: string
  entityId: string
  outcome: string
  reason: string | null
  ip: string | null
  createdAt: string
}

interface UserRow {
  id: string
  name: string
  email: string
  handle: string
  role: Role
  status: string
  avatarUrl: string | null
  isOnboarded: boolean
  twinBalance: number
  createdAt: string
  lastLoginAt: string | null
}

interface WithdrawalRow {
  id: string
  userId: string
  amount: number
  currency: string
  status: string
  fiatMethod: string | null
  createdAt: string
  user: { id: string; name: string; email: string; handle: string }
  withdrawal: {
    id: string
    tokenAmount: number
    fiatCurrency: string
    fiatMethod: string
    walletId: string
    providerPayoutId: string | null
  } | null
}

interface VerificationRow {
  id: string
  category: string
  state: string
  cost: number
  provider: string | null
  createdAt: string
  expiresAt: string | null
  user: { id: string; name: string; email: string; handle: string; avatarUrl: string | null }
  agent: { id: string; name: string; email: string } | null
}

interface FeatureFlagRow {
  id: string
  key: string
  description: string | null
  enabled: boolean
  rolloutPct: number
  updatedAt: string
}

interface AdminLottery {
  id: string
  creatorId: string
  creator: { id: string; name: string; avatarUrl: string | null }
  targetProfileId: string | null
  targetProfile: { id: string; tagline: string; owner: { name: string; avatarUrl: string | null } } | null
  title: string
  description: string
  ticketPrice: number
  maxTickets: number
  ticketsSold: number
  targetDuration: string
  targetSlots: number
  status: 'open' | 'drawing' | 'completed'
  drawAt: string
  winnerId: string | null
  myTickets: number
  createdAt: string
}

interface AdminApplication {
  id: string
  profileId: string
  applicantId: string
  state: string
  duration: string
  slotsRequested: number
  exclusiveAll: boolean
  offeredPrice: number | null
  awardedSlots: number | null
  createdAt: string
  decidedAt: string | null
  expiresAt: string | null
  profile: { id: string; tagline: string; ownerId: string; ownerName: string } | null
  applicant: { id: string; name: string; email: string; handle: string; avatarUrl: string | null }
}

interface AdminPartnership {
  id: string
  profileId: string
  profile: { id: string; tagline: string } | null
  ownerId: string
  owner: { id: string; name: string; handle: string }
  holderId: string
  holder: { id: string; name: string; handle: string }
  state: string
  duration: string
  slots: number
  pricePerCycle: number
  active: boolean
  startDate: string
  endDate: string
  meetingsThisMonth: number
  ratingGiven: number | null
  createdAt: string
}

interface AdminWallet {
  id: string
  userId: string
  user: { id: string; name: string; email: string; handle: string; avatarUrl: string | null }
  currency: string
  balance: number
  lockedBalance: number
  providerWalletId: string | null
  providerAddress: string | null
  createdAt: string
  updatedAt: string
}

interface AdminMeeting {
  id: string
  partnershipId: string | null
  initiatorId: string
  initiator: { id: string; name: string; handle: string; avatarUrl: string | null }
  receiverId: string
  receiver: { id: string; name: string; handle: string; avatarUrl: string | null }
  state: string
  distanceM: number | null
  durationSec: number | null
  signature: string | null
  proofHash: string | null
  fraudFlags: string
  verifiedAt: string | null
  failureReason: string | null
  createdAt: string
}

const ROLES: Role[] = [
  'GUEST', 'USER', 'VERIFIED_USER', 'MODERATOR',
  'VERIFICATION_AGENT', 'FINANCE', 'SUPPORT', 'ADMIN', 'SUPER_ADMIN',
]

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function statusBadge(status: string): React.ReactNode {
  const tone: Record<string, string> = {
    active: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    suspended: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    locked: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    deleted: 'border-muted-foreground/30 bg-muted/30 text-muted-foreground',
  }
  return (
    <Badge variant="outline" className={cn('text-[10px]', tone[status] || '')}>
      {status}
    </Badge>
  )
}

function stateBadge(state: string): React.ReactNode {
  const tone: Record<string, string> = {
    active: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    pending_activation: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    paused: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    suspended: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    expired: 'border-muted-foreground/30 bg-muted/30 text-muted-foreground',
    terminated: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    submitted: 'border-gold/40 bg-gold/10 text-gold-foreground dark:text-gold',
    accepted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    rejected: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    negotiating: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    verified: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    failed: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    open: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    completed: 'border-muted-foreground/30 bg-muted/30 text-muted-foreground',
    drawing: 'border-gold/40 bg-gold/10 text-gold-foreground dark:text-gold',
    requested: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    scheduled: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    in_progress: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  }
  return (
    <Badge variant="outline" className={cn('text-[10px]', tone[state] || '')}>
      {state}
    </Badge>
  )
}

function roleBadge(role: string): React.ReactNode {
  const tone =
    ['SUPER_ADMIN', 'ADMIN'].includes(role)
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : ['FINANCE', 'MODERATOR', 'SUPPORT', 'VERIFICATION_AGENT'].includes(role)
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        : role === 'VERIFIED_USER'
          ? 'border-gold/40 bg-gold/10 text-gold-foreground dark:text-gold'
          : 'border-border bg-muted/30 text-muted-foreground'
  return (
    <Badge variant="outline" className={cn('text-[9px]', tone)}>
      {role}
    </Badge>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Root AdminView
// ─────────────────────────────────────────────────────────────────────────────

export function AdminView() {
  const { refreshKey } = useApp()
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [tab, setTab] = useState('overview')

  useEffect(() => {
    fetch('/api/admin/overview')
      .then(async (r) => {
        if (r.status === 403) {
          setForbidden(true)
          return null
        }
        if (!r.ok) {
          const err = await r.json().catch(() => ({}))
          throw new Error(err.error || 'Failed to load')
        }
        return r.json() as Promise<Overview>
      })
      .then((d) => { if (d) setOverview(d) })
      .catch(() => setForbidden(true))
      .finally(() => setLoading(false))
  }, [refreshKey])

  if (loading) {
    return (
      <>
        <DesktopHeader title="Admin Portal" subtitle="Loading overview…" />
        <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
        </div>
      </>
    )
  }

  if (forbidden) {
    return (
      <>
        <DesktopHeader title="Admin Portal" subtitle="Access required" />
        <div className="max-w-md mx-auto px-4 py-16 text-center">
          <div className="mx-auto h-14 w-14 flex items-center justify-center rounded-full bg-rose-500/10 ring-1 ring-rose-500/30">
            <ShieldX className="h-7 w-7 text-rose-500" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">You don&apos;t have access to the admin portal.</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your role does not have the required permissions. Contact a super-admin if you believe this is an error.
          </p>
        </div>
      </>
    )
  }

  return (
    <>
      <DesktopHeader
        title="Admin Portal"
        subtitle="Manage users, payments, verifications, lotteries & platform config"
      />
      <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-5">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-4 flex h-auto flex-wrap gap-1 bg-muted/40 p-1">
            <TabsTrigger value="overview" className="text-xs"><ShieldCheck className="h-3.5 w-3.5 mr-1.5" />Overview</TabsTrigger>
            <TabsTrigger value="users" className="text-xs"><Users className="h-3.5 w-3.5 mr-1.5" />Users</TabsTrigger>
            <TabsTrigger value="waitlist" className="text-xs"><UserPlus className="h-3.5 w-3.5 mr-1.5" />Waitlist</TabsTrigger>
            <TabsTrigger value="applications" className="text-xs"><FileText className="h-3.5 w-3.5 mr-1.5" />Applications</TabsTrigger>
            <TabsTrigger value="partnerships" className="text-xs"><Handshake className="h-3.5 w-3.5 mr-1.5" />Partnerships</TabsTrigger>
            <TabsTrigger value="wallets" className="text-xs"><Wallet className="h-3.5 w-3.5 mr-1.5" />Wallets</TabsTrigger>
            <TabsTrigger value="verifications" className="text-xs"><BadgeCheck className="h-3.5 w-3.5 mr-1.5" />Verifications</TabsTrigger>
            <TabsTrigger value="meetings" className="text-xs"><Radar className="h-3.5 w-3.5 mr-1.5" />Meetings</TabsTrigger>
            <TabsTrigger value="lotteries" className="text-xs"><Ticket className="h-3.5 w-3.5 mr-1.5" />Lotteries</TabsTrigger>
            <TabsTrigger value="config" className="text-xs"><SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />Config</TabsTrigger>
            <TabsTrigger value="audit" className="text-xs"><ScrollText className="h-3.5 w-3.5 mr-1.5" />Audit Log</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <OverviewTab overview={overview} />
          </TabsContent>
          <TabsContent value="users">
            <UsersTab />
          </TabsContent>
          <TabsContent value="waitlist">
            <WaitlistTab />
          </TabsContent>
          <TabsContent value="applications">
            <ApplicationsTab />
          </TabsContent>
          <TabsContent value="partnerships">
            <PartnershipsTab />
          </TabsContent>
          <TabsContent value="wallets">
            <WalletsTab />
          </TabsContent>
          <TabsContent value="verifications">
            <VerificationsTab />
          </TabsContent>
          <TabsContent value="meetings">
            <MeetingsTab />
          </TabsContent>
          <TabsContent value="lotteries">
            <LotteriesTab />
          </TabsContent>
          <TabsContent value="config">
            <ConfigTab />
          </TabsContent>
          <TabsContent value="audit">
            <AuditTab />
          </TabsContent>
        </Tabs>
      </div>
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Overview
// ─────────────────────────────────────────────────────────────────────────────

function OverviewTab({ overview }: { overview: Overview | null }) {
  if (!overview) return <Skeleton className="h-64 rounded-xl" />
  const k = overview.kpis
  const cards = [
    { label: 'Total users', value: k.totalUsers.toLocaleString(), icon: Users, tone: 'text-emerald-500' },
    { label: 'Active partnerships', value: k.activePartnerships.toLocaleString(), icon: Handshake, tone: 'text-emerald-500' },
    { label: '30d volume', value: fmtMoney(k.monthlyVolume), icon: Wallet, tone: 'text-gold' },
    { label: 'Pending withdrawals', value: k.pendingWithdrawals.toLocaleString(), icon: ArrowUp, tone: k.pendingWithdrawals > 0 ? 'text-amber-500' : 'text-muted-foreground' },
    { label: 'Pending verifications', value: k.pendingVerifications.toLocaleString(), icon: BadgeCheck, tone: k.pendingVerifications > 0 ? 'text-amber-500' : 'text-muted-foreground' },
    { label: 'Open applications', value: k.openApplications.toLocaleString(), icon: FileText, tone: k.openApplications > 0 ? 'text-amber-500' : 'text-muted-foreground' },
  ]
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {cards.map((c) => (
          <Card key={c.label} className="p-4">
            <c.icon className={cn('h-4 w-4 mb-2', c.tone)} />
            <div className="text-2xl font-semibold tracking-tight">{c.value}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">{c.label}</div>
          </Card>
        ))}
      </div>

      <Card className="p-5">
        <div className="flex items-center gap-2 mb-3">
          <ScrollText className="h-4 w-4 text-emerald-500" />
          <h3 className="text-sm font-semibold">Recent activity</h3>
          <Badge variant="secondary" className="ml-auto text-[10px]">last 20</Badge>
        </div>
        {overview.audit.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-6">No recent activity.</div>
        ) : (
          <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1 -mr-1">
            {overview.audit.map((r) => (
              <div key={r.id} className="flex items-center gap-3 rounded-lg border border-border bg-card/40 px-3 py-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-muted/50 shrink-0">
                  <ActivityIcon action={r.action} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-foreground truncate">{r.action}</span>
                    {r.outcome !== 'success' && (
                      <Badge variant="outline" className="text-[9px] border-rose-500/40 text-rose-700 dark:text-rose-300">
                        {r.outcome}
                      </Badge>
                    )}
                  </div>
                  <div className="text-[10px] text-muted-foreground truncate">
                    {r.entityType} · {r.entityId.slice(0, 12)} · {r.actorId ? r.actorId.slice(0, 8) : 'system'}
                  </div>
                </div>
                <div className="text-[10px] text-muted-foreground shrink-0">{timeAgo(r.createdAt)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

function ActivityIcon({ action }: { action: string }) {
  if (action.startsWith('user.suspend')) return <Ban className="h-3.5 w-3.5 text-rose-500" />
  if (action.startsWith('user.reactivate')) return <RotateCcw className="h-3.5 w-3.5 text-emerald-500" />
  if (action.startsWith('user.role')) return <ShieldCheck className="h-3.5 w-3.5 text-gold" />
  if (action.startsWith('wallet.withdraw')) return <Wallet className="h-3.5 w-3.5 text-emerald-500" />
  if (action.startsWith('lottery.draw')) return <Trophy className="h-3.5 w-3.5 text-gold" />
  if (action.startsWith('featureflag')) return <Flag className="h-3.5 w-3.5 text-amber-500" />
  return <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
}

// ArrowUp icon imported above with other lucide-react icons.

// ─────────────────────────────────────────────────────────────────────────────
// Users
// ─────────────────────────────────────────────────────────────────────────────

function UsersTab() {
  const { bumpRefresh } = useApp()
  const [items, setItems] = useState<UserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [role, setRole] = useState<string>('all')
  const [status, setStatus] = useState<string>('all')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (role !== 'all') params.set('role', role)
    if (status !== 'all') params.set('status', status)
    params.set('limit', '100')
    try {
      const d = await api<{ items: UserRow[] }>(`/api/admin/users?${params.toString()}`)
      setItems(d.items)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [q, role, status])

  useEffect(() => { void load() }, [load])

  const act = async (id: string, action: 'suspend' | 'reactivate' | 'change-role', newRole?: Role) => {
    setBusyId(id)
    try {
      await api('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ id, action, role: newRole }),
      })
      toast.success(`User ${action === 'suspend' ? 'suspended' : action === 'reactivate' ? 'reactivated' : 'role updated'}`)
      bumpRefresh()
      void load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card className="p-4">
      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by name, email, handle…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue placeholder="Role" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-full sm:w-40"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="suspended">Suspended</SelectItem>
            <SelectItem value="locked">Locked</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">User</TableHead>
              <TableHead className="text-xs">Role</TableHead>
              <TableHead className="text-xs">Status</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Balance</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Joined</TableHead>
              <TableHead className="text-xs text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={6}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-8">
                  No users match your filters.
                </TableCell>
              </TableRow>
            ) : (
              items.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{u.name}</span>
                      <span className="text-[11px] text-muted-foreground">{u.email} · @{u.handle}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={u.role}
                      onValueChange={(v) => act(u.id, 'change-role', v as Role)}
                      disabled={busyId === u.id}
                    >
                      <SelectTrigger className="h-8 w-36 text-[11px]">{u.role}</SelectTrigger>
                      <SelectContent>
                        {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>{statusBadge(u.status)}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs font-mono">
                    {fmtMoney(u.twinBalance)}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                    {timeAgo(u.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex gap-1">
                      {u.status === 'suspended' || u.status === 'locked' ? (
                        <Button
                          size="sm" variant="outline"
                          disabled={busyId === u.id}
                          onClick={() => act(u.id, 'reactivate')}
                          className="h-7 text-[11px]"
                        >
                          <RotateCcw className="h-3 w-3" /> Reactivate
                        </Button>
                      ) : (
                        <Button
                          size="sm" variant="outline"
                          disabled={busyId === u.id}
                          onClick={() => act(u.id, 'suspend')}
                          className="h-7 text-[11px] border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                        >
                          {busyId === u.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />}
                          Suspend
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Applications
// ─────────────────────────────────────────────────────────────────────────────

function ApplicationsTab() {
  const [items, setItems] = useState<AdminApplication[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api<{ items: AdminApplication[] }>('/api/admin/applications')
      .then((d) => setItems(d.items))
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <Card className="p-4">
      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Applicant</TableHead>
              <TableHead className="text-xs">Profile</TableHead>
              <TableHead className="text-xs">State</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Duration</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Slots</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Price</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Submitted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={7}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">
                  No applications.
                </TableCell>
              </TableRow>
            ) : (
              items.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <div className="text-sm font-medium">{a.applicant.name}</div>
                    <div className="text-[11px] text-muted-foreground">@{a.applicant.handle}</div>
                  </TableCell>
                  <TableCell className="text-xs">
                    {a.profile ? (
                      <>
                        <div className="font-medium truncate max-w-[12rem]">{a.profile.tagline}</div>
                        <div className="text-muted-foreground">{a.profile.ownerName}</div>
                      </>
                    ) : '—'}
                  </TableCell>
                  <TableCell>{stateBadge(a.state)}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs capitalize">{a.duration}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs">
                    {a.awardedSlots ?? a.slotsRequested}
                    {a.exclusiveAll && <Badge variant="secondary" className="ml-1 text-[9px]">exclusive</Badge>}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-xs font-mono">
                    {a.offeredPrice != null ? fmtMoney(a.offeredPrice) : '—'}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                    {timeAgo(a.createdAt)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Partnerships
// ─────────────────────────────────────────────────────────────────────────────

function PartnershipsTab() {
  const [items, setItems] = useState<AdminPartnership[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api<{ items: AdminPartnership[] }>('/api/admin/partnerships')
      .then((d) => setItems(d.items))
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <Card className="p-4">
      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Profile</TableHead>
              <TableHead className="text-xs">Owner</TableHead>
              <TableHead className="text-xs">Holder</TableHead>
              <TableHead className="text-xs">State</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Cycle</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Slots</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Price</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Started</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={8}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">
                  No partnerships.
                </TableCell>
              </TableRow>
            ) : (
              items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="text-xs truncate max-w-[12rem]">
                    {p.profile?.tagline || '—'}
                  </TableCell>
                  <TableCell className="text-xs">{p.owner.name}<div className="text-muted-foreground">@{p.owner.handle}</div></TableCell>
                  <TableCell className="text-xs">{p.holder.name}<div className="text-muted-foreground">@{p.holder.handle}</div></TableCell>
                  <TableCell>{stateBadge(p.state)}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs capitalize">{p.duration}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs">{p.slots}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs font-mono">{fmtMoney(p.pricePerCycle)}</TableCell>
                  <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{timeAgo(p.startDate)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Wallets & Payments
// ─────────────────────────────────────────────────────────────────────────────

function WalletsTab() {
  const { bumpRefresh } = useApp()
  const [wallets, setWallets] = useState<AdminWallet[]>([])
  const [withdrawals, setWithdrawals] = useState<WithdrawalRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [w, wd] = await Promise.all([
        api<{ items: AdminWallet[] }>('/api/admin/wallets'),
        api<{ items: WithdrawalRow[] }>('/api/admin/withdrawals'),
      ])
      setWallets(w.items)
      setWithdrawals(wd.items)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const decide = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id)
    try {
      await api('/api/admin/withdrawals', {
        method: 'PATCH',
        body: JSON.stringify({ id, action }),
      })
      toast.success(action === 'approve' ? 'Withdrawal approved & finalized' : 'Withdrawal rejected & refunded')
      bumpRefresh()
      void load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Approval queue */}
      <Card className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <AlertCircle className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-semibold">Withdrawal approval queue</h3>
          <Badge variant="secondary" className="ml-auto text-[10px]">{withdrawals.length} pending</Badge>
        </div>
        {loading ? (
          <Skeleton className="h-24 w-full" />
        ) : withdrawals.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-6">No pending withdrawals. 🎉</div>
        ) : (
          <div className="space-y-2">
            {withdrawals.map((w) => (
              <div key={w.id} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-border bg-card/40 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{w.user.name}</span>
                    <span className="text-[11px] text-muted-foreground">@{w.user.handle}</span>
                    {stateBadge(w.status)}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {fmtMoney(w.amount, w.currency)} · {w.fiatMethod || '—'} · {timeAgo(w.createdAt)}
                  </div>
                </div>
                <div className="inline-flex gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    disabled={busyId === w.id}
                    onClick={() => decide(w.id, 'approve')}
                    className="h-7 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {busyId === w.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    Approve
                  </Button>
                  <Button
                    size="sm" variant="outline"
                    disabled={busyId === w.id}
                    onClick={() => decide(w.id, 'reject')}
                    className="h-7 text-[11px] border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                  >
                    <X className="h-3 w-3" /> Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* All wallets */}
      <Card className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Wallet className="h-4 w-4 text-emerald-500" />
          <h3 className="text-sm font-semibold">All wallets</h3>
        </div>
        <div className="rounded-lg border border-border overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">User</TableHead>
                <TableHead className="text-xs">Currency</TableHead>
                <TableHead className="text-xs">Free</TableHead>
                <TableHead className="text-xs">Locked</TableHead>
                <TableHead className="text-xs hidden md:table-cell">Address</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={5}><Skeleton className="h-8 w-full" /></TableCell>
                  </TableRow>
                ))
              ) : wallets.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-8">No wallets.</TableCell>
                </TableRow>
              ) : (
                wallets.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell>
                      <div className="text-sm font-medium">{w.user.name}</div>
                      <div className="text-[11px] text-muted-foreground">@{w.user.handle}</div>
                    </TableCell>
                    <TableCell className="text-xs">{w.currency}</TableCell>
                    <TableCell className="text-xs font-mono">{fmtMoney(w.balance, w.currency)}</TableCell>
                    <TableCell className="text-xs font-mono text-amber-600 dark:text-amber-400">
                      {fmtMoney(w.lockedBalance, w.currency)}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-[10px] font-mono text-muted-foreground truncate max-w-[12rem]">
                      {w.providerAddress || '—'}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Verifications
// ─────────────────────────────────────────────────────────────────────────────

function VerificationsTab() {
  const { bumpRefresh } = useApp()
  const [items, setItems] = useState<VerificationRow[]>([])
  const [agents, setAgents] = useState<{ id: string; name: string; email: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api<{ items: VerificationRow[]; agents: { id: string; name: string; email: string }[] }>(
        '/api/admin/verifications',
      )
      setItems(d.items)
      setAgents(d.agents)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const assign = async (id: string, agentId: string) => {
    setBusyId(id)
    try {
      await api('/api/admin/verifications', {
        method: 'PATCH',
        body: JSON.stringify({ id, agentId: agentId === 'none' ? null : agentId }),
      })
      toast.success('Agent assigned')
      bumpRefresh()
      void load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 mb-3">
        <BadgeCheck className="h-4 w-4 text-emerald-500" />
        <h3 className="text-sm font-semibold">Pending verifications</h3>
        <Badge variant="secondary" className="ml-auto text-[10px]">{items.length}</Badge>
      </div>
      {loading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        <div className="text-xs text-muted-foreground text-center py-6">No pending verifications.</div>
      ) : (
        <div className="space-y-2">
          {items.map((v) => (
            <div key={v.id} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-border bg-card/40 px-3 py-2.5">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{v.user.name}</span>
                  <Badge variant="outline" className="text-[9px] capitalize">{v.category}</Badge>
                  {stateBadge(v.state)}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  @{v.user.handle} · cost {fmtMoney(v.cost)} · {timeAgo(v.createdAt)}
                </div>
              </div>
              <div className="shrink-0">
                <Select
                  value={v.agent?.id || 'none'}
                  onValueChange={(aid) => assign(v.id, aid)}
                  disabled={busyId === v.id}
                >
                  <SelectTrigger className="h-8 w-48 text-[11px]">
                    {busyId === v.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    {v.agent ? v.agent.name : 'Assign agent…'}
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— Unassigned —</SelectItem>
                    {agents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Meetings
// ─────────────────────────────────────────────────────────────────────────────

function MeetingsTab() {
  const [items, setItems] = useState<AdminMeeting[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api<{ items: AdminMeeting[] }>('/api/admin/meetings')
      .then((d) => setItems(d.items))
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <Card className="p-4">
      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Initiator → Receiver</TableHead>
              <TableHead className="text-xs">State</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Proof</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Distance</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Duration</TableHead>
              <TableHead className="text-xs hidden md:table-cell">When</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={6}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-8">No meetings.</TableCell>
              </TableRow>
            ) : (
              items.map((m) => {
                const frauds: string[] = (() => {
                  try { return JSON.parse(m.fraudFlags || '[]') } catch { return [] }
                })()
                return (
                  <TableRow key={m.id}>
                    <TableCell className="text-xs">
                      <div className="font-medium">{m.initiator.name} → {m.receiver.name}</div>
                      {frauds.length > 0 && (
                        <Badge variant="outline" className="mt-0.5 text-[9px] border-rose-500/40 text-rose-700 dark:text-rose-300">
                          <AlertCircle className="h-2.5 w-2.5 mr-1" /> {frauds.length} fraud flag{frauds.length > 1 ? 's' : ''}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{stateBadge(m.state)}</TableCell>
                    <TableCell className="hidden md:table-cell text-[10px] font-mono text-muted-foreground">
                      {m.proofHash ? m.proofHash.slice(0, 14) + '…' : '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-xs">
                      {m.distanceM != null ? `${m.distanceM}m` : '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-xs">
                      {m.durationSec != null ? `${m.durationSec}s` : '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{timeAgo(m.createdAt)}</TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Lotteries
// ─────────────────────────────────────────────────────────────────────────────

function LotteriesTab() {
  const { bumpRefresh } = useApp()
  const [items, setItems] = useState<AdminLottery[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api<{ lotteries: AdminLottery[] }>('/api/lotteries')
      setItems(d.lotteries)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const draw = async (id: string) => {
    setBusyId(id)
    try {
      const res = await api<{ winnerId: string; partnershipId: string | null }>(
        '/api/admin/lotteries',
        { method: 'POST', body: JSON.stringify({ id }) },
      )
      toast.success(`Lottery drawn — winner: ${res.winnerId.slice(0, 8)}…`)
      bumpRefresh()
      void load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 mb-3">
        <Ticket className="h-4 w-4 text-gold" />
        <h3 className="text-sm font-semibold">All lotteries</h3>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-xl" />)
        ) : items.length === 0 ? (
          <div className="col-span-full text-center text-xs text-muted-foreground py-8">No lotteries.</div>
        ) : (
          items.map((l) => (
            <Card key={l.id} className="p-4 flex flex-col gap-2">
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{l.title}</div>
                  <div className="text-[11px] text-muted-foreground line-clamp-2">{l.description}</div>
                </div>
                {stateBadge(l.status)}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-border bg-muted/30 px-2 py-1">
                  <div className="text-muted-foreground">Sold</div>
                  <div className="font-medium">{l.ticketsSold}/{l.maxTickets}</div>
                </div>
                <div className="rounded border border-border bg-muted/30 px-2 py-1">
                  <div className="text-muted-foreground">Price</div>
                  <div className="font-medium">{fmtMoney(l.ticketPrice)}</div>
                </div>
              </div>
              {l.targetProfile && (
                <div className="text-[11px] text-muted-foreground truncate">
                  Target: {l.targetProfile.tagline}
                </div>
              )}
              {l.status === 'completed' && l.winnerId ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                  <Trophy className="h-3.5 w-3.5" /> Winner: {l.winnerId.slice(0, 10)}…
                </div>
              ) : l.status === 'open' ? (
                <Button
                  size="sm"
                  disabled={busyId === l.id}
                  onClick={() => draw(l.id)}
                  className="h-8 text-xs bg-gold text-gold-foreground hover:bg-gold/90"
                >
                  {busyId === l.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trophy className="h-3.5 w-3.5" />}
                  Draw winner now
                </Button>
              ) : null}
            </Card>
          ))
        )}
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Config (existing AppConfig editor + Feature Flags)
// ─────────────────────────────────────────────────────────────────────────────

function ConfigTab() {
  const { bumpRefresh } = useApp()
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [form, setForm] = useState<Record<string, unknown> | null>(null)
  const [flags, setFlags] = useState<FeatureFlagRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [busyFlag, setBusyFlag] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([
      api<{ config: AppConfig }>('/api/config'),
      api<{ items: FeatureFlagRow[] }>('/api/admin/feature-flags').catch(() => ({ items: [] })),
    ]).then(([c, f]) => {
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
      setFlags(f.items)
    }).finally(() => setLoading(false))
  }, [])

  const feeSum = useMemo(() => {
    if (!form) return 0
    return (
      (Number(form.platformFeePct) || 0) +
      (Number(form.upkeepPct) || 0) +
      (Number(form.reservePct) || 0) +
      (Number(form.escrowPct) || 0)
    )
  }, [form])

  const dirty = useMemo(() => {
    if (!form || !config) return false
    return (
      Number(form.maxProfilesSubscribed) !== config.maxProfilesSubscribed ||
      Number(form.maxPartnersPerProfile) !== config.maxPartnersPerProfile ||
      Number(form.platformFeePct) !== config.platformFeePct ||
      Number(form.upkeepPct) !== config.upkeepPct ||
      Number(form.reservePct) !== config.reservePct ||
      Number(form.escrowPct) !== config.escrowPct ||
      String(form.blockchain) !== config.blockchain
    )
  }, [form, config])

  const setField = (k: string, v: unknown) => setForm((f) => (f ? { ...f, [k]: v } : f))

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const res = await api<{ config: AppConfig }>('/api/config', {
        method: 'PATCH',
        body: JSON.stringify(form),
      })
      setConfig(res.config)
      toast.success('Configuration saved')
      bumpRefresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const toggleFlag = async (key: string, enabled: boolean) => {
    setBusyFlag(key)
    try {
      await api('/api/admin/feature-flags', {
        method: 'PATCH',
        body: JSON.stringify({ key, enabled }),
      })
      setFlags((arr) => arr.map((f) => (f.key === key ? { ...f, enabled } : f)))
      toast.success(`Flag "${key}" ${enabled ? 'enabled' : 'disabled'}`)
      bumpRefresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyFlag(null)
    }
  }

  if (loading || !form) {
    return <Skeleton className="h-96 rounded-xl" />
  }

  const sumOk = feeSum === 100

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex items-center gap-2 mb-4">
          <SlidersHorizontal className="h-4 w-4 text-emerald-500" />
          <h3 className="text-sm font-semibold">Platform configuration</h3>
          <Badge variant="secondary" className="ml-auto text-[10px]">Admin</Badge>
        </div>

        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Max profiles a user may subscribe to</Label>
              <Input
                type="number" min={1}
                value={String(form.maxProfilesSubscribed)}
                onChange={(e) => setField('maxProfilesSubscribed', parseInt(e.target.value) || 0)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Max partners per profile</Label>
              <Input
                type="number" min={1}
                value={String(form.maxPartnersPerProfile)}
                onChange={(e) => setField('maxPartnersPerProfile', parseInt(e.target.value) || 0)}
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Fee split</Label>
              <Badge className={cn('text-[10px]', sumOk
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30')}>
                Sum: {feeSum}%
              </Badge>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {([
                ['platformFeePct', 'Platform'],
                ['upkeepPct', 'Upkeep'],
                ['reservePct', 'Reserve'],
                ['escrowPct', 'Escrow'],
              ] as const).map(([k, label]) => (
                <div key={k} className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">{label}</Label>
                  <Input
                    type="number" min={0} max={100}
                    value={String(form[k])}
                    onChange={(e) => setField(k, parseInt(e.target.value) || 0)}
                    className="pr-7"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Settlement blockchain</Label>
            <Select value={String(form.blockchain)} onValueChange={(v) => setField('blockchain', v)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['Stellar', 'Ethereum', 'Polygon', 'BNB', 'Base', 'Solana'].map((b) => (
                  <SelectItem key={b} value={b}>{b}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex items-center gap-2 mb-3">
          <Flag className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-semibold">Feature flags</h3>
          <Badge variant="secondary" className="ml-auto text-[10px]">{flags.length}</Badge>
        </div>
        {flags.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-6">No feature flags configured.</div>
        ) : (
          <div className="rounded-lg border border-border divide-y divide-border">
            {flags.map((f) => (
              <div key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-mono text-foreground truncate">{f.key}</div>
                  {f.description && (
                    <div className="text-[11px] text-muted-foreground truncate">{f.description}</div>
                  )}
                </div>
                <Switch
                  checked={f.enabled}
                  disabled={busyFlag === f.key}
                  onCheckedChange={(v) => toggleFlag(f.key, v)}
                />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit Log
// ─────────────────────────────────────────────────────────────────────────────

function AuditTab() {
  const [items, setItems] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [actor, setActor] = useState('')
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (actor) params.set('actor', actor)
    if (action) params.set('action', action)
    if (entity) params.set('entity', entity)
    params.set('limit', '100')
    try {
      const d = await api<{ items: AuditRow[] }>(`/api/admin/audit?${params.toString()}`)
      setItems(d.items)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [actor, action, entity])

  useEffect(() => { void load() }, [load])

  return (
    <Card className="p-4">
      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <Input placeholder="Actor id (filter)" value={actor} onChange={(e) => setActor(e.target.value)} />
        <Input placeholder="Action (filter)" value={action} onChange={(e) => setAction(e.target.value)} />
        <Select value={entity || 'all'} onValueChange={(v) => setEntity(v === 'all' ? '' : v)}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue placeholder="Entity" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All entities</SelectItem>
            {['User', 'Partnership', 'Application', 'Wallet', 'PaymentIntent', 'Lottery', 'FeatureFlag', 'VerificationRequest', 'Meeting'].map((e) => (
              <SelectItem key={e} value={e}>{e}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Action</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Entity</TableHead>
              <TableHead className="text-xs hidden md:table-cell">Actor</TableHead>
              <TableHead className="text-xs hidden md:table-cell">IP</TableHead>
              <TableHead className="text-xs">Outcome</TableHead>
              <TableHead className="text-xs text-right">Time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 8 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={6}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-8">No audit log entries.</TableCell>
              </TableRow>
            ) : (
              items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="text-xs font-medium font-mono">{r.action}</div>
                    {r.reason && (
                      <div className="text-[10px] text-muted-foreground truncate max-w-[16rem]">{r.reason}</div>
                    )}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[11px]">
                    {r.entityType}<div className="text-muted-foreground font-mono">{r.entityId.slice(0, 12)}</div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[11px] font-mono text-muted-foreground">
                    {r.actorId ? r.actorId.slice(0, 10) : 'system'}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[11px] text-muted-foreground font-mono">
                    {r.ip || '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={cn('text-[9px]',
                      r.outcome === 'success'
                        ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : r.outcome === 'failure'
                          ? 'border-amber-500/40 text-amber-700 dark:text-amber-300'
                          : 'border-rose-500/40 text-rose-700 dark:text-rose-300',
                    )}>
                      {r.outcome}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right text-[11px] text-muted-foreground">{timeAgo(r.createdAt)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// WaitlistTab — admin can view, approve, and reject waitlist entries.
// ─────────────────────────────────────────────────────────────────────────────

interface WaitlistEntry {
  id: string
  email: string
  name: string
  handle: string
  status: string
  notes: string | null
  createdAt: string
  invitedAt: string | null
  reviewedBy: string | null
  createdUserId: string | null
}

function WaitlistTab() {
  const { bumpRefresh } = useApp()
  const [entries, setEntries] = useState<WaitlistEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>('all')
  const [acting, setActing] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = filter !== 'all' ? `?status=${filter}` : ''
      const res = await fetch(`/api/admin/waitlist${params}`)
      if (!res.ok) throw new Error('Failed to load')
      const data = await res.json()
      setEntries(data.entries || [])
    } catch {
      toast.error('Failed to load waitlist')
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => { load() }, [load])

  const approve = async (id: string) => {
    setActing(id)
    try {
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waitlistId: id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to approve')
      toast.success(data.message || 'Account created')
      bumpRefresh()
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setActing(null)
    }
  }

  const reject = async (id: string) => {
    setActing(id)
    try {
      const res = await fetch('/api/admin/waitlist', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waitlistId: id }),
      })
      if (!res.ok) throw new Error('Failed to reject')
      toast.success('Entry rejected')
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setActing(null)
    }
  }

  const pendingCount = entries.filter(e => e.status === 'pending').length
  const approvedCount = entries.filter(e => e.status === 'approved').length

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-primary" />
          <h3 className="font-semibold text-sm">Waitlist</h3>
          <Badge variant="secondary" className="text-[10px]">{pendingCount} pending</Badge>
          <Badge variant="outline" className="text-[10px]">{approvedCount} approved</Badge>
        </div>
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger className="h-8 w-32 text-[11px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="rejected">Rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {loading ? (
        <div className="text-center py-8 text-muted-foreground text-sm">Loading…</div>
      ) : entries.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground text-sm">
          <UserPlus className="h-8 w-8 opacity-40 mx-auto mb-2" />
          No waitlist entries yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-[11px]">Name</TableHead>
                <TableHead className="text-[11px]">Email</TableHead>
                <TableHead className="text-[11px]">Handle</TableHead>
                <TableHead className="text-[11px]">Status</TableHead>
                <TableHead className="text-[11px]">Joined</TableHead>
                <TableHead className="text-[11px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs font-medium">{e.name}</TableCell>
                  <TableCell className="text-xs">{e.email}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">@{e.handle}</TableCell>
                  <TableCell>
                    <Badge className={cn('text-[10px]', e.status === 'pending' && 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30', e.status === 'approved' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30', e.status === 'rejected' && 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30')}>{e.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{timeAgo(e.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    {e.status === 'pending' && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="default" className="h-7 text-[11px] bg-emerald-600 hover:bg-emerald-700" disabled={acting === e.id} onClick={() => approve(e.id)}>{acting === e.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}Approve</Button>
                        <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={acting === e.id} onClick={() => reject(e.id)}><X className="h-3 w-3" /></Button>
                      </div>
                    )}
                    {e.status === 'approved' && e.createdUserId && (<Badge variant="outline" className="text-[10px] text-emerald-600">Account active</Badge>)}
                    {e.status === 'rejected' && (<Badge variant="outline" className="text-[10px] text-rose-600">Rejected</Badge>)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  )
}
