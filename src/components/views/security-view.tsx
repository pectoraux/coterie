'use client'

import { useEffect, useState, useCallback } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  InputOTP, InputOTPGroup, InputOTPSlot,
} from '@/components/ui/input-otp'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { QrCode } from '@/components/mfa/qr-code'
import { toast } from 'sonner'
import { timeAgo } from '@/lib/domain'
import { useSignout } from '@/components/auth/use-signout'
import {
  ShieldAlert, Monitor, Smartphone, Globe, Clock, KeyRound, Lock,
  LogOut, Trash2, Loader2, CheckCircle2, XCircle, History, ShieldCheck,
  Copy, AlertCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface SessionRow {
  id: string
  deviceLabel: string | null
  ip: string | null
  userAgent: string | null
  createdAt: string
  lastUsedAt: string
  expiresAt: string
  isCurrent: boolean
}

interface DeviceRow {
  id: string
  label: string | null
  platform: string | null
  fingerprint: string
  trusted: boolean
  lastSeenAt: string
  createdAt: string
}

interface LoginHistoryRow {
  id: string
  ip: string | null
  userAgent: string | null
  createdAt: string
  outcome: string
  requestId: string | null
}

interface SecurityEventRow {
  id: string
  action: string
  ip: string | null
  userAgent: string | null
  createdAt: string
  outcome: string
  reason: string | null
}

const EVENT_LABELS: Record<string, string> = {
  'user.signin': 'Sign in',
  'user.signout': 'Sign out',
  'user.suspended': 'Account suspended',
  'user.reactivated': 'Account reactivated',
  'role.changed': 'Role changed',
  'session.revoked': 'Session revoked',
  'device.revoked': 'Device revoked',
  'password.reset': 'Password reset',
}

export function SecurityView() {
  const { refreshKey, bumpRefresh } = useApp()
  const { signOutCurrent, signOutEverywhere } = useSignout()
  const [sessions, setSessions] = useState<SessionRow[] | null>(null)
  const [devices, setDevices] = useState<DeviceRow[] | null>(null)
  const [history, setHistory] = useState<LoginHistoryRow[] | null>(null)
  const [events, setEvents] = useState<SecurityEventRow[] | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    setSessions(null)
    setDevices(null)
    setHistory(null)
    setEvents(null)
    Promise.all([
      api<{ sessions: SessionRow[] }>('/api/auth/sessions'),
      api<{ devices: DeviceRow[] }>('/api/auth/devices'),
      api<{ history: LoginHistoryRow[] }>('/api/auth/login-history'),
      api<{ events: SecurityEventRow[] }>('/api/auth/security-events'),
    ])
      .then(([s, d, h, e]) => {
        setSessions(s.sessions)
        setDevices(d.devices)
        setHistory(h.history)
        setEvents(e.events)
      })
      .catch((err) => toast.error((err as Error).message))
  }, [refreshKey])

  const revokeSession = useCallback(
    async (id: string) => {
      setRevokingId(id)
      try {
        await api(`/api/auth/sessions/${id}`, { method: 'DELETE' })
        toast.success('Session revoked')
        bumpRefresh()
      } catch (err) {
        toast.error((err as Error).message)
      } finally {
        setRevokingId(null)
      }
    },
    [bumpRefresh],
  )

  const revokeDevice = useCallback(
    async (id: string) => {
      setRevokingDeviceId(id)
      try {
        await api(`/api/auth/devices/${id}`, { method: 'DELETE' })
        toast.success('Device removed')
        bumpRefresh()
      } catch (err) {
        toast.error((err as Error).message)
      } finally {
        setRevokingDeviceId(null)
      }
    },
    [bumpRefresh],
  )

  const handleSignOutEverywhere = useCallback(async () => {
    setSigningOut(true)
    try {
      await signOutEverywhere()
    } finally {
      setSigningOut(false)
    }
  }, [signOutEverywhere])

  return (
    <>
      <DesktopHeader
        title="Account Security"
        subtitle="Active sessions, trusted devices, login history & security events"
      />
      <div className="max-w-3xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5">
        {/* Sign out current device */}
        <Card className="p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
              <LogOut className="h-5 w-5 text-muted-foreground" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-sm">Sign out</h3>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                Signs you out of this device only. Your other sessions remain active.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => signOutCurrent()}>
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </Card>

        {/* Danger zone: sign out everywhere */}
        <Card className="p-5 border-rose-500/30 bg-rose-500/5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-500/15 ring-1 ring-rose-500/30">
              <ShieldAlert className="h-5 w-5 text-rose-500" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-sm">Sign out everywhere</h3>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                Revokes every active session on all your devices and untrusts every
                device. You will be signed out and redirected to the sign-in screen.
              </p>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" size="sm" disabled={signingOut}>
                  {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                  Sign out everywhere
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Sign out everywhere?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This immediately revokes all active sessions and untrusts every
                    device associated with your account. You will need to sign in
                    again on every device.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleSignOutEverywhere}
                    className="bg-rose-600 hover:bg-rose-700 text-white"
                  >
                    Sign out everywhere
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </Card>

        <ActiveSessionsCard
          sessions={sessions}
          revokingId={revokingId}
          onRevoke={revokeSession}
        />

        <LoginHistoryCard history={history} />

        <DevicesCard
          devices={devices}
          revokingDeviceId={revokingDeviceId}
          onRevoke={revokeDevice}
        />

        <SecurityEventsCard events={events} />

        <PasswordMfaCard />
      </div>
    </>
  )
}

// ─── Active Sessions ────────────────────────────────────────────────────────

function ActiveSessionsCard({
  sessions,
  revokingId,
  onRevoke,
}: {
  sessions: SessionRow[] | null
  revokingId: string | null
  onRevoke: (id: string) => void
}) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <Monitor className="h-4 w-4 text-emerald-500" />
        <h3 className="font-semibold text-sm">Active Sessions</h3>
        {sessions && (
          <Badge variant="secondary" className="ml-auto text-[10px]">
            {sessions.length} active
          </Badge>
        )}
      </div>

      {!sessions ? (
        <SessionSkeleton />
      ) : sessions.length === 0 ? (
        <EmptyState icon={Monitor} label="No active sessions" />
      ) : (
        <div className="space-y-2 max-h-96 overflow-y-auto pr-1 -mr-1">
          {sessions.map((s) => (
            <div
              key={s.id}
              className={cn(
                'flex items-start gap-3 rounded-lg border px-3 py-2.5',
                s.isCurrent
                  ? 'border-emerald-500/40 bg-emerald-500/5'
                  : 'border-border bg-card/40',
              )}
            >
              <div className="mt-0.5">
                {s.isCurrent ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Globe className="h-4 w-4 text-muted-foreground" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium truncate">
                    {s.deviceLabel || 'Unknown device'}
                  </span>
                  {s.isCurrent && (
                    <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                      Current
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  {s.ip && (
                    <span className="inline-flex items-center gap-1">
                      <Globe className="h-3 w-3" /> {s.ip}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {timeAgo(s.lastUsedAt)}
                  </span>
                  <span>started {timeAgo(s.createdAt)}</span>
                </div>
              </div>
              {!s.isCurrent && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                  disabled={revokingId === s.id}
                  onClick={() => onRevoke(s.id)}
                >
                  {revokingId === s.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ─── Login History ──────────────────────────────────────────────────────────

function LoginHistoryCard({ history }: { history: LoginHistoryRow[] | null }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <History className="h-4 w-4 text-gold" />
        <h3 className="font-semibold text-sm">Login History</h3>
        {history && (
          <Badge variant="secondary" className="ml-auto text-[10px]">
            last {history.length}
          </Badge>
        )}
      </div>

      {!history ? (
        <RowsSkeleton />
      ) : history.length === 0 ? (
        <EmptyState icon={History} label="No login events yet" />
      ) : (
        <div className="rounded-lg border border-border divide-y divide-border max-h-80 overflow-y-auto">
          {history.map((h) => {
            const ok = h.outcome === 'success'
            return (
              <div key={h.id} className="flex items-center gap-3 px-3 py-2.5">
                <div
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-full',
                    ok
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                  )}
                >
                  {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">
                    {ok ? 'Successful sign-in' : 'Failed sign-in'}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 text-[11px] text-muted-foreground">
                    {h.ip && <span>{h.ip}</span>}
                    {h.userAgent && (
                      <span className="truncate max-w-[16rem]">{h.userAgent}</span>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-muted-foreground whitespace-nowrap">
                  {timeAgo(h.createdAt)}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

// ─── Devices ────────────────────────────────────────────────────────────────

function DevicesCard({
  devices,
  revokingDeviceId,
  onRevoke,
}: {
  devices: DeviceRow[] | null
  revokingDeviceId: string | null
  onRevoke: (id: string) => void
}) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <Smartphone className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-sm">Trusted Devices</h3>
        {devices && (
          <Badge variant="secondary" className="ml-auto text-[10px]">
            {devices.filter((d) => d.trusted).length} trusted
          </Badge>
        )}
      </div>

      {!devices ? (
        <RowsSkeleton />
      ) : devices.length === 0 ? (
        <EmptyState icon={Smartphone} label="No devices on record" />
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1 -mr-1">
          {devices.map((d) => (
            <div
              key={d.id}
              className="flex items-start gap-3 rounded-lg border border-border bg-card/40 px-3 py-2.5"
            >
              <div className="mt-0.5">
                <Smartphone className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium truncate">
                    {d.label || d.platform || 'Unknown device'}
                  </span>
                  {d.trusted ? (
                    <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                      Trusted
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[9px] text-muted-foreground">
                      Untrusted
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-muted-foreground">
                  {d.platform && <span className="capitalize">{d.platform}</span>}
                  <span className="font-mono">{d.fingerprint}</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" /> seen {timeAgo(d.lastSeenAt)}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                disabled={revokingDeviceId === d.id}
                onClick={() => onRevoke(d.id)}
              >
                {revokingDeviceId === d.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ─── Security Events ────────────────────────────────────────────────────────

function SecurityEventsCard({ events }: { events: SecurityEventRow[] | null }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <ShieldAlert className="h-4 w-4 text-amber-500" />
        <h3 className="font-semibold text-sm">Security Events</h3>
        {events && (
          <Badge variant="secondary" className="ml-auto text-[10px]">
            last {events.length}
          </Badge>
        )}
      </div>

      {!events ? (
        <RowsSkeleton />
      ) : events.length === 0 ? (
        <EmptyState icon={ShieldAlert} label="No security events yet" />
      ) : (
        <ol className="relative border-l border-border ml-2 space-y-3 max-h-80 overflow-y-auto pr-1 -mr-1 pl-4">
          {events.map((e) => {
            const ok = e.outcome === 'success'
            return (
              <li key={e.id} className="relative">
                <span
                  className={cn(
                    'absolute -left-[1.4rem] top-1 flex h-3 w-3 items-center justify-center rounded-full ring-2 ring-background',
                    ok ? 'bg-emerald-500' : 'bg-rose-500',
                  )}
                />
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-sm font-medium">
                    {EVENT_LABELS[e.action] || e.action}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'text-[9px]',
                      ok
                        ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/30 text-rose-700 dark:text-rose-300',
                    )}
                  >
                    {e.outcome}
                  </Badge>
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    {timeAgo(e.createdAt)}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-muted-foreground">
                  {e.ip && <span>{e.ip}</span>}
                  {e.reason && <span className="italic">"{e.reason}"</span>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}

// ─── Password & MFA ─────────────────────────────────────────────────────────

interface MfaStatus {
  enabled: boolean
  deviceName: string | null
  backupCodesRemaining: number
  lastUsedAt: string | null
}

interface MfaSetupResponse {
  secret: string
  qrUrl: string
  email: string
  issuer: string
}

interface MfaVerifyResponse {
  ok: boolean
  backupCodes: string[]
  message: string
}

function PasswordMfaCard() {
  const [status, setStatus] = useState<MfaStatus | null>(null)
  const [loading, setLoading] = useState(true)
  // Setup flow state
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupData, setSetupData] = useState<MfaSetupResponse | null>(null)
  const [setupBusy, setSetupBusy] = useState(false)
  const [verifyCode, setVerifyCode] = useState('')
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null)
  const [showSecret, setShowSecret] = useState(false)
  // Disable flow state
  const [disableOpen, setDisableOpen] = useState(false)
  const [disablePassword, setDisablePassword] = useState('')
  const [disableToken, setDisableToken] = useState('')
  const [disableBusy, setDisableBusy] = useState(false)

  const loadStatus = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api<MfaStatus>('/api/auth/mfa/status')
      setStatus(res)
    } catch (err) {
      // 401 etc. — leave status null.
      console.warn('[security] mfa status failed:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  const startSetup = useCallback(async () => {
    setSetupBusy(true)
    setSetupData(null)
    setVerifyCode('')
    setBackupCodes(null)
    setShowSecret(false)
    try {
      const res = await fetch('/api/auth/mfa/setup', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as MfaSetupResponse & { detail?: string }
      if (!res.ok) {
        toast.error(data.detail || 'Could not start MFA setup.')
        return
      }
      setSetupData(data)
      setSetupOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'MFA setup failed.')
    } finally {
      setSetupBusy(false)
    }
  }, [])

  const confirmSetup = useCallback(async () => {
    if (!setupData) return
    if (verifyCode.length !== 6) {
      toast.error('Enter the 6-digit code from your authenticator app.')
      return
    }
    setVerifyBusy(true)
    try {
      const res = await fetch('/api/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: setupData.secret, token: verifyCode }),
      })
      const data = (await res.json().catch(() => ({}))) as MfaVerifyResponse & { detail?: string }
      if (!res.ok) {
        toast.error(data.detail || 'Invalid code. Try again.')
        return
      }
      setBackupCodes(data.backupCodes)
      await loadStatus()
      toast.success('MFA enabled. Save your backup codes!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'MFA verification failed.')
    } finally {
      setVerifyBusy(false)
    }
  }, [setupData, verifyCode, loadStatus])

  const closeSetup = useCallback(() => {
    setSetupOpen(false)
    setSetupData(null)
    setVerifyCode('')
    setBackupCodes(null)
    setShowSecret(false)
  }, [])

  const copyBackupCodes = useCallback(() => {
    if (!backupCodes) return
    navigator.clipboard
      .writeText(backupCodes.join('\n'))
      .then(() => toast.success('Backup codes copied.'))
      .catch(() => toast.error('Could not copy.'))
  }, [backupCodes])

  const disableMfa = useCallback(async () => {
    if (!disablePassword || !disableToken || disableToken.length !== 6) {
      toast.error('Enter your password and a current TOTP code.')
      return
    }
    setDisableBusy(true)
    try {
      const res = await fetch('/api/auth/mfa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: disablePassword, token: disableToken }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; detail?: string; message?: string }
      if (!res.ok) {
        toast.error(data.detail || 'Could not disable MFA.')
        return
      }
      toast.success(data.message || 'MFA disabled.')
      setDisableOpen(false)
      setDisablePassword('')
      setDisableToken('')
      await loadStatus()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Disable failed.')
    } finally {
      setDisableBusy(false)
    }
  }, [disablePassword, disableToken, loadStatus])

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <KeyRound className="h-4 w-4 text-primary" />
        <h3 className="font-semibold text-sm">Password &amp; Multi-Factor Authentication</h3>
        {status?.enabled && (
          <Badge className="ml-auto text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
            <ShieldCheck className="h-3 w-3 mr-1" /> MFA on
          </Badge>
        )}
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-3 items-center gap-3 py-1">
          <div className="col-span-2">
            <div className="text-sm font-medium flex items-center gap-2">
              <Lock className="h-3.5 w-3.5" /> Change password
            </div>
            <div className="text-[11px] text-muted-foreground">
              Update the password you use to sign in.
            </div>
          </div>
          <div className="flex justify-end">
            <Button size="sm" variant="outline" disabled>
              Coming soon
            </Button>
          </div>
        </div>
        <Separator />
        <div className="grid grid-cols-3 items-center gap-3 py-1">
          <div className="col-span-2">
            <div className="text-sm font-medium flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5" /> Two-factor authentication
            </div>
            <div className="text-[11px] text-muted-foreground">
              {loading
                ? 'Loading…'
                : status?.enabled
                  ? `Enabled — ${status.deviceName ?? 'Authenticator app'}. ${status.backupCodesRemaining} backup codes remaining. Last used ${status.lastUsedAt ? timeAgo(status.lastUsedAt) : 'never'}.`
                  : 'Require a one-time code from your authenticator app at sign-in.'}
            </div>
          </div>
          <div className="flex justify-end">
            {loading ? (
              <Button size="sm" variant="outline" disabled>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              </Button>
            ) : status?.enabled ? (
              <AlertDialog open={disableOpen} onOpenChange={setDisableOpen}>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="outline" className="text-rose-600 hover:text-rose-700 hover:bg-rose-500/10">
                    Disable
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Disable two-factor authentication?</AlertDialogTitle>
                    <AlertDialogDescription>
                      You&apos;ll need to enter your password and a current TOTP code to
                      confirm. All your active sessions will be signed out.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <div className="space-y-3 py-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="disable-pw" className="text-xs">Password</Label>
                      <Input
                        id="disable-pw"
                        type="password"
                        autoComplete="current-password"
                        value={disablePassword}
                        onChange={(e) => setDisablePassword(e.target.value)}
                        placeholder="Your password"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="disable-totp" className="text-xs">Authenticator code</Label>
                      <InputOTP
                        id="disable-totp"
                        maxLength={6}
                        value={disableToken}
                        onChange={setDisableToken}
                        containerClassName="justify-start"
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
                  </div>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={(e) => {
                        e.preventDefault()
                        disableMfa()
                      }}
                      disabled={disableBusy}
                      className="bg-rose-600 hover:bg-rose-700 text-white"
                    >
                      {disableBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Disable MFA
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <Button size="sm" onClick={startSetup} disabled={setupBusy}>
                {setupBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                Enable
              </Button>
            )}
          </div>
        </div>
        {!loading && !status?.enabled && (
          <div className="rounded-lg bg-muted/40 border border-border px-3 py-2.5 text-[11px] text-muted-foreground">
            Add an extra layer of security: after entering your password, you&apos;ll
            also enter a 6-digit code from your authenticator app (Google
            Authenticator, Authy, 1Password, etc.).
          </div>
        )}
      </div>

      {/* ── MFA setup dialog ─────────────────────────────────────────────── */}
      <Dialog open={setupOpen} onOpenChange={(o) => { if (!o) closeSetup() }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set up two-factor authentication</DialogTitle>
            <DialogDescription>
              {backupCodes
                ? 'Save these backup codes now — they will not be shown again.'
                : 'Scan the QR code with your authenticator app, then enter the 6-digit code it generates.'}
            </DialogDescription>
          </DialogHeader>

          {backupCodes ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-2" role="status">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span className="flex-1">
                  Each code can be used once to sign in if you lose your authenticator
                  device. Store them somewhere safe (password manager, printed copy).
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-card/40 p-3 font-mono text-xs">
                {backupCodes.map((c, i) => (
                  <div key={i} className="px-2 py-1 rounded bg-background/60 text-center tracking-wider">
                    {c}
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <Button variant="ghost" size="sm" onClick={copyBackupCodes}>
                  <Copy className="h-3.5 w-3.5" /> Copy all
                </Button>
                <Button size="sm" onClick={closeSetup}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> I&apos;ve saved them
                </Button>
              </div>
            </div>
          ) : setupData ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center gap-3">
                <QrCode value={setupData.qrUrl} size={192} />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  className="text-[11px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                >
                  {showSecret ? 'Hide secret key' : 'Can\'t scan? Show secret key'}
                </button>
                {showSecret && (
                  <div className="w-full rounded-lg border border-border bg-card/40 p-3">
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                      Manual entry key
                    </div>
                    <code className="font-mono text-xs break-all">{setupData.secret}</code>
                    <div className="text-[10px] text-muted-foreground mt-2">
                      Account: <span className="font-mono">{setupData.email}</span> · Issuer: <span className="font-mono">{setupData.issuer}</span>
                    </div>
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mfa-verify" className="text-xs">Enter the 6-digit code</Label>
                <InputOTP
                  id="mfa-verify"
                  maxLength={6}
                  value={verifyCode}
                  onChange={setVerifyCode}
                  containerClassName="justify-center"
                  disabled={verifyBusy}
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
                className="w-full"
                onClick={confirmSetup}
                disabled={verifyBusy || verifyCode.length !== 6}
              >
                {verifyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {verifyBusy ? 'Verifying…' : 'Enable MFA'}
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  )
}

// ─── Skeletons / Empty ──────────────────────────────────────────────────────

function SessionSkeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 2 }).map((_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-lg" />
      ))}
    </div>
  )
}

function RowsSkeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full rounded-lg" />
      ))}
    </div>
  )
}

function EmptyState({ icon: Icon, label }: { icon: typeof Monitor; label: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-6 text-center">
      <Icon className="h-6 w-6 text-muted-foreground/40" />
      <p className="mt-2 text-xs text-muted-foreground">{label}</p>
    </div>
  )
}
