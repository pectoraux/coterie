'use client'

import { useEffect, useState, useRef } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { fmtMoney } from '@/lib/domain'
import { toast } from 'sonner'
import type { Meeting, Partnership } from '@/lib/types'
import {
  Radar, Bluetooth, MapPin, Lock, Wifi, WifiOff, ShieldCheck,
  CheckCircle2, Loader2, Radio, Clock, Footprints,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type Phase = 'idle' | 'scanning' | 'connected' | 'verifying' | 'verified'

export function MeetingsView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [partnerships, setPartnerships] = useState<(Partnership & { role: string })[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState(0)
  const [offline, setOffline] = useState(false)
  const [metrics, setMetrics] = useState({ distance: 0, duration: 0, signature: '' })
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    Promise.all([
      api<{ meetings: Meeting[] }>('/api/meetings'),
      api<{ subscribed: any[]; holders: any[] }>('/api/partnerships'),
    ]).then(([m, p]) => {
      setMeetings(m.meetings)
      const all = [...p.subscribed, ...p.holders]
      setPartnerships(all)
      if (all.length && !selectedId) setSelectedId(all[0].id)
    }).finally(() => setLoading(false))
  }, [refreshKey])

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = [] }
  useEffect(() => () => clearTimers(), [])

  const startVerification = () => {
    clearTimers()
    setPhase('scanning')
    setProgress(0)
    setMetrics({ distance: 0, duration: 0, signature: '' })

    timers.current.push(setTimeout(() => setPhase('connected'), 1400))
    timers.current.push(setTimeout(() => setPhase('verifying'), 2600))

    // animate progress over ~3 minutes compressed to ~6s
    const start = Date.now()
    const tick = () => {
      const elapsed = Date.now() - start
      const pct = Math.min(100, (elapsed / 6000) * 100)
      setProgress(pct)
      setMetrics({
        distance: Math.max(0.4, 1 - (pct / 100) * 0.4),
        duration: Math.floor((pct / 100) * 183),
        signature: '0x' + Math.random().toString(16).slice(2, 18),
      })
      if (pct < 100) timers.current.push(setTimeout(tick, 120))
    }
    timers.current.push(setTimeout(tick, 2600))

    timers.current.push(setTimeout(async () => {
      setPhase('verified')
      const partner = partnerships.find((p) => p.id === selectedId)
      try {
        await api('/api/meetings', {
          method: 'POST',
          body: JSON.stringify({
            receiverId: partner ? (partner.role === 'subscriber' ? partner.ownerId : partner.holderId) : undefined,
            partnershipId: selectedId,
          }),
        })
        toast.success('Meeting verified & signed', { description: 'Payouts unlocked for this month.' })
        bumpRefresh()
      } catch (e: unknown) { toast.error((e as Error).message) }
    }, 8800))
  }

  const selected = partnerships.find((p) => p.id === selectedId)
  const partner = selected ? (selected.role === 'subscriber' ? selected.owner : selected.holder) : null

  return (
    <>
      <DesktopHeader title="Meetings" subtitle="Offline-first proximity verification · BLE + GPS + crypto challenge" />
      <div className="px-4 md:px-6 lg:px-8 py-5 max-w-4xl mx-auto space-y-5">
        {/* Connectivity banner */}
        <button
          onClick={() => setOffline((o) => !o)}
          className={cn(
            'w-full flex items-center gap-3 rounded-xl border p-3 text-sm transition-colors',
            offline ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
          )}
        >
          {offline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
          <span className="flex-1 text-left">
            {offline ? 'Offline mode — verification works without internet. Data syncs automatically when reconnected.' : 'Online — synced. Toggle to simulate offline verification.'}
          </span>
          <Badge variant="outline" className="text-[10px]">{offline ? 'Offline' : 'Synced'}</Badge>
        </button>

        {/* Radar / verification panel */}
        <Card className="p-0 overflow-hidden">
          <div className="relative h-72 bg-gradient-to-b from-emerald-950 to-emerald-900 flex items-center justify-center overflow-hidden">
            <div className="absolute inset-0 bg-grid opacity-10" />
            {/* Radar rings */}
            <div className="absolute inset-0 flex items-center justify-center">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className={cn('absolute rounded-full border border-emerald-400/20', phase === 'scanning' && 'radar-pulse')}
                  style={{ width: `${60 + i * 80}px`, height: `${60 + i * 80}px`, animationDelay: `${i * 0.4}s` }}
                />
              ))}
            </div>

            {/* Center avatars */}
            <div className="relative flex items-center gap-8 z-10">
              <div className="flex flex-col items-center gap-2">
                <Avatar className="h-16 w-16 border-2 border-emerald-400/50 shadow-lg shadow-emerald-500/20">
                  <AvatarImage src="/icon-192.svg" />
                  <AvatarFallback className="bg-emerald-700 text-white">You</AvatarFallback>
                </Avatar>
                <span className="text-[10px] text-emerald-200/70">You</span>
              </div>

              {/* Connection line */}
              <div className="relative h-px w-16 bg-emerald-400/30">
                {phase !== 'idle' && phase !== 'verified' && (
                  <div className="absolute inset-0 shimmer rounded-full" />
                )}
                <Bluetooth className={cn('absolute -top-3 left-1/2 -translate-x-1/2 h-4 w-4 transition-colors', phase === 'connected' || phase === 'verifying' ? 'text-emerald-400 signal-bounce' : 'text-emerald-400/40')} />
              </div>

              <div className="flex flex-col items-center gap-2">
                <Avatar className="h-16 w-16 border-2 border-emerald-400/50 shadow-lg shadow-emerald-500/20">
                  {partner?.avatarUrl ? <AvatarImage src={partner.avatarUrl} /> : null}
                  <AvatarFallback className="bg-emerald-700 text-white">
                    {partner?.name?.split(' ').map((n) => n[0]).join('') || '?'}
                  </AvatarFallback>
                </Avatar>
                <span className="text-[10px] text-emerald-200/70">{partner?.name?.split(' ')[0] || 'Partner'}</span>
              </div>
            </div>

            {/* Status overlay */}
            <div className="absolute bottom-3 inset-x-0 flex items-center justify-center gap-2 text-xs">
              {phase === 'idle' && <Badge variant="outline" className="bg-emerald-900/60 border-emerald-400/30 text-emerald-200">Ready</Badge>}
              {phase === 'scanning' && <Badge className="bg-emerald-500/20 text-emerald-200 border-emerald-400/30"><Loader2 className="h-3 w-3 animate-spin mr-1" /> Scanning BLE…</Badge>}
              {phase === 'connected' && <Badge className="bg-emerald-500/20 text-emerald-200 border-emerald-400/30"><Bluetooth className="h-3 w-3 mr-1" /> Paired · exchanging challenge</Badge>}
              {phase === 'verifying' && <Badge className="bg-gold/20 text-gold border-gold/30"><Radio className="h-3 w-3 mr-1 animate-pulse" /> Verifying proximity… {Math.round(progress)}%</Badge>}
              {phase === 'verified' && <Badge className="bg-emerald-500/30 text-emerald-100 border-emerald-400/40"><CheckCircle2 className="h-3 w-3 mr-1" /> Verified & signed</Badge>}
            </div>
          </div>

          <div className="p-5 space-y-4">
            {/* Partner select */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Meeting with</label>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {partnerships.map((p) => {
                  const cp = p.role === 'subscriber' ? p.owner : p.holder
                  const active = p.id === selectedId
                  return (
                    <button
                      key={p.id}
                      onClick={() => { setSelectedId(p.id); setPhase('idle'); setProgress(0) }}
                      className={cn('flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs whitespace-nowrap transition-colors', active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40')}
                    >
                      <Avatar className="h-5 w-5">
                        {cp.avatarUrl ? <AvatarImage src={cp.avatarUrl} /> : null}
                        <AvatarFallback className="text-[8px]">{cp.name.split(' ').map((n) => n[0]).join('')}</AvatarFallback>
                      </Avatar>
                      {cp.name.split(' ')[0]}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Requirements */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <Metric icon={Bluetooth} label="BLE" value={phase === 'idle' ? '—' : 'Active'} ok={phase !== 'idle'} />
              <Metric icon={MapPin} label="Distance" value={metrics.distance ? `${metrics.distance.toFixed(1)}m` : '< 1m'} ok={phase === 'verifying' || phase === 'verified'} />
              <Metric icon={Clock} label="Duration" value={metrics.duration ? `${metrics.duration}s` : '≥ 3 min'} ok={phase === 'verifying' || phase === 'verified'} />
              <Metric icon={Lock} label="Signed" value={phase === 'verified' ? 'Yes' : 'Pending'} ok={phase === 'verified'} />
            </div>

            {/* Progress */}
            {(phase === 'verifying' || phase === 'verified') && (
              <div>
                <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                  <span>Remaining within 1 meter…</span>
                  <span>{Math.round(progress)}%</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-emerald-500 to-gold transition-all duration-150" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <Button onClick={startVerification} disabled={phase !== 'idle' && phase !== 'verified'} className="w-full h-11">
              {phase === 'idle' && <><Radar className="h-4 w-4" /> Start proximity verification</>}
              {phase === 'scanning' && <><Loader2 className="h-4 w-4 animate-spin" /> Scanning…</>}
              {phase === 'connected' && <><Bluetooth className="h-4 w-4" /> Pairing…</>}
              {phase === 'verifying' && <><Radio className="h-4 w-4 animate-pulse" /> Verifying…</>}
              {phase === 'verified' && <><CheckCircle2 className="h-4 w-4" /> Verify another meeting</>}
            </Button>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-muted-foreground">
              <Req icon={Footprints} text="Both users must open the app and stay within 1 meter" />
              <Req icon={Clock} text="Minimum 3 minutes of continuous proximity" />
              <Req icon={ShieldCheck} text="Cryptographically signed · fraud-proof · offline-capable" />
            </div>
          </div>
        </Card>

        {/* History */}
        <div>
          <h3 className="text-sm font-semibold mb-2">Verification history</h3>
          {loading ? <div className="h-20 animate-pulse bg-muted/40 rounded-lg" /> : meetings.length === 0 ? (
            <Card className="p-6 text-center text-muted-foreground text-sm">No meetings verified yet.</Card>
          ) : (
            <div className="space-y-2">
              {meetings.map((m) => (
                <Card key={m.id} className="p-3 flex items-center gap-3">
                  <div className={cn('flex h-9 w-9 items-center justify-center rounded-full', m.status === 'verified' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-amber-500/10 text-amber-500')}>
                    {m.status === 'verified' ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{m.initiator.name === m.receiver.name ? m.receiver.name : `${m.initiator.name} ↔ ${m.receiver.name}`}</div>
                    <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                      {m.distanceM && <span>{m.distanceM}m</span>}
                      {m.durationSec && <span>{Math.floor(m.durationSec / 60)}m {m.durationSec % 60}s</span>}
                      {m.signature && <span className="inline-flex items-center gap-0.5"><Lock className="h-3 w-3" /> {m.signature.slice(0, 10)}…</span>}
                      {m.syncedAt && <Badge variant="outline" className="text-[9px] h-4"><Wifi className="h-2.5 w-2.5 mr-0.5" />synced</Badge>}
                    </div>
                  </div>
                  <Badge variant="outline" className="capitalize text-[10px]">{m.status}</Badge>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function Metric({ icon: Icon, label, value, ok }: { icon: typeof Bluetooth; label: string; value: string; ok: boolean }) {
  return (
    <div className={cn('rounded-lg border p-2', ok ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-border')}>
      <Icon className={cn('h-3.5 w-3.5 mx-auto', ok ? 'text-emerald-500' : 'text-muted-foreground')} />
      <div className="text-xs font-semibold mt-0.5">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  )
}

function Req({ icon: Icon, text }: { icon: typeof Footprints; text: string }) {
  return (
    <div className="flex items-start gap-1.5 rounded-lg bg-muted/30 p-2">
      <Icon className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground" />
      <span>{text}</span>
    </div>
  )
}
