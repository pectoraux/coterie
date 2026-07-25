'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { toast } from 'sonner'
import type { Meeting, Partnership } from '@/lib/types'
import {
  Radar, Bluetooth, MapPin, Lock, Wifi, WifiOff, ShieldCheck,
  CheckCircle2, Loader2, Radio, Clock, Footprints, Gamepad2,
  Heart, Sparkles, Trophy, ArrowRight, ArrowLeft, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type Phase = 'idle' | 'scanning' | 'connected' | 'game' | 'verifying' | 'verified'
type GamePhase = 'intro' | 'playing' | 'complete'

// Game steps — collaborative icebreaker challenges
const GAME_STEPS = [
  { id: 'q1', type: 'question', prompt: 'What is one thing you\'re passionate about that most people don\'t know?', icon: '✨', placeholder: 'Share something about yourself...' },
  { id: 'q2', type: 'question', prompt: 'What drew you to Coterie and what are you looking for in a partnership?', icon: '🤝', placeholder: 'Tell your partner...' },
  { id: 'challenge1', type: 'challenge', prompt: 'Challenge: Find something you both have in common (hobby, food, travel spot). Type it below!', icon: '🎯', placeholder: 'What do you have in common?' },
  { id: 'q3', type: 'question', prompt: 'What\'s a goal you\'re working toward right now?', icon: '🚀', placeholder: 'Share your goal...' },
  { id: 'challenge2', type: 'challenge', prompt: 'Challenge: Take a selfie together! (Or describe what you\'d caption it)', icon: '📸', placeholder: 'Your caption...' },
  { id: 'q4', type: 'question', prompt: 'What\'s one thing you appreciate about your partner so far?', icon: '💚', placeholder: 'Share something kind...' },
  { id: 'challenge3', type: 'challenge', prompt: 'Final Challenge: Plan one thing you\'ll do together in your first month as partners.', icon: '🗓️', placeholder: 'Your plan...' },
] as const

// Configurable game duration (in seconds) — default 3 min, max 10 min
const DEFAULT_GAME_DURATION = 180 // 3 minutes
const MAX_GAME_DURATION = 600 // 10 minutes

export function MeetingsView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [partnerships, setPartnerships] = useState<(Partnership & { role: string })[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [proximity, setProximity] = useState({ distance: 0, connected: false, ble: false, gps: false })
  const [offline, setOffline] = useState(false)
  const [gameDuration, setGameDuration] = useState(DEFAULT_GAME_DURATION)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const proxCheckRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = [] }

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

  useEffect(() => () => { clearTimers(); if (proxCheckRef.current) clearInterval(proxCheckRef.current) }, [])

  const selected = partnerships.find((p) => p.id === selectedId)
  const partner = selected ? (selected.role === 'subscriber' ? selected.owner : selected.holder) : null

  // Start proximity verification + game
  const startVerification = useCallback(() => {
    clearTimers()
    setPhase('scanning')
    setProximity({ distance: 0, connected: false, ble: false, gps: false })

    // Simulate BLE scanning (1.5s)
    timers.current.push(setTimeout(() => {
      setProximity(prev => ({ ...prev, ble: true }))
      setPhase('connected')

      // Start continuous proximity checking
      proxCheckRef.current = setInterval(() => {
        setProximity(prev => ({
          ...prev,
          distance: Math.max(0.3, 1 - Math.random() * 0.5),
          gps: true,
          connected: true,
        }))
      }, 2000)

      // Transition to game after 1s
      timers.current.push(setTimeout(() => setPhase('game'), 1000))
    }, 1500))
  }, [])

  // Complete the game + verify meeting
  const completeGame = useCallback(async () => {
    setPhase('verifying')

    // Stop proximity checking
    if (proxCheckRef.current) { clearInterval(proxCheckRef.current); proxCheckRef.current = null }

    // Simulate crypto signature
    timers.current.push(setTimeout(async () => {
      try {
        await api('/api/meetings', {
          method: 'POST',
          body: JSON.stringify({
            receiverId: partner ? (selected?.role === 'subscriber' ? selected.ownerId : selected.holderId) : undefined,
            partnershipId: selectedId,
          }),
        })
        toast.success('Meeting verified! Payouts unlocked.', { description: 'Your partnership is now active for this cycle.' })
        setPhase('verified')
        bumpRefresh()
      } catch (e: unknown) {
        toast.error((e as Error).message || 'Verification failed')
        setPhase('game')
      }
    }, 2000))
  }, [partner, selected, selectedId, bumpRefresh])

  if (loading) {
    return (
      <>
        <DesktopHeader title="Meetings" subtitle="Proximity-verified icebreaker game" />
        <div className="px-4 md:px-6 lg:px-8 py-5 max-w-4xl mx-auto">
          <Card className="p-8 text-center"><div className="animate-pulse text-muted-foreground">Loading...</div></Card>
        </div>
      </>
    )
  }

  return (
    <>
      <DesktopHeader title="Meetings" subtitle="Proximity-verified icebreaker game" />
      <div className="px-4 md:px-6 lg:px-8 py-5 max-w-4xl mx-auto space-y-5">
        {/* Connectivity banner */}
        <button
          onClick={() => setOffline(!offline)}
          className={cn('w-full flex items-center gap-3 rounded-xl border p-3 text-sm transition-colors',
            offline ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300')}
        >
          {offline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
          <span className="flex-1 text-left">
            {offline ? 'Offline mode — game works without internet. Data syncs when reconnected.' : 'Online — synced. Toggle to simulate offline.'}
          </span>
          <Badge variant="outline" className="text-[10px]">{offline ? 'Offline' : 'Synced'}</Badge>
        </button>

        {/* Partner selection */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Meeting with</label>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {partnerships.map((p) => {
              const cp = p.role === 'subscriber' ? p.owner : p.holder
              const active = p.id === selectedId
              return (
                <button
                  key={p.id}
                  onClick={() => { setSelectedId(p.id); setPhase('idle'); clearTimers(); if (proxCheckRef.current) clearInterval(proxCheckRef.current) }}
                  className={cn('flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs whitespace-nowrap transition-colors',
                    active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40')}
                >
                  <Avatar className="h-5 w-5">
                    {cp?.avatarUrl ? <AvatarImage src={cp.avatarUrl} /> : null}
                    <AvatarFallback className="text-[8px]">{cp?.name?.split(' ').map((n) => n[0]).join('')}</AvatarFallback>
                  </Avatar>
                  {cp?.name?.split(' ')[0]}
                </button>
              )
            })}
          </div>
        </div>

        {/* Game / Verification panel */}
        {phase === 'idle' && (
          <GameIntro
            partnerName={partner?.name}
            onStart={startVerification}
            gameDuration={gameDuration}
            onDurationChange={setGameDuration}
          />
        )}

        {phase === 'scanning' && (
          <ProximityScanning partnerName={partner?.name} />
        )}

        {phase === 'connected' && (
          <ProximityConnected proximity={proximity} partnerName={partner?.name} />
        )}

        {(phase === 'game' || phase === 'verifying') && (
          <GamePlay
            partnerName={partner?.name}
            partnerAvatar={partner?.avatarUrl}
            duration={gameDuration}
            proximity={proximity}
            onComplete={completeGame}
            isVerifying={phase === 'verifying'}
          />
        )}

        {phase === 'verified' && (
          <GameComplete partnerName={partner?.name} onReset={() => { setPhase('idle'); clearTimers() }} />
        )}

        {/* History */}
        <div>
          <h3 className="text-sm font-semibold mb-2">Verification history</h3>
          {meetings.length === 0 ? (
            <Card className="p-6 text-center text-muted-foreground text-sm">No meetings verified yet.</Card>
          ) : (
            <div className="space-y-2">
              {meetings.map((m) => (
                <Card key={m.id} className="p-3 flex items-center gap-3">
                  <div className={cn('flex h-9 w-9 items-center justify-center rounded-full',
                    m.state === 'verified' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-amber-500/10 text-amber-500')}>
                    {m.state === 'verified' ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{m.initiator.name === m.receiver.name ? m.receiver.name : `${m.initiator.name} ↔ ${m.receiver.name}`}</div>
                    <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                      {m.distanceM && <span>{m.distanceM}m</span>}
                      {m.durationSec && <span>{Math.floor(m.durationSec / 60)}m {m.durationSec % 60}s</span>}
                      {m.signature && <span className="inline-flex items-center gap-0.5"><Lock className="h-3 w-3" /> {m.signature.slice(0, 10)}…</span>}
                    </div>
                  </div>
                  <Badge variant="outline" className="capitalize text-[10px]">{m.state}</Badge>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

// ─── Game Components ─────────────────────────────────────────────────────────

function GameIntro({ partnerName, onStart, gameDuration, onDurationChange }: {
  partnerName?: string
  onStart: () => void
  gameDuration: number
  onDurationChange: (v: number) => void
}) {
  return (
    <Card className="p-6 space-y-4">
      <div className="text-center space-y-2">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg">
          <Gamepad2 className="h-8 w-8 text-gold" />
        </div>
        <h2 className="text-xl font-semibold">Proximity Icebreaker Game</h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">
          Meet with <span className="font-medium text-foreground">{partnerName || 'your partner'}</span> in person,
          verify you're within 1 meter via Bluetooth + GPS, then play a collaborative icebreaker game together.
          The game takes a few minutes and helps you build rapport — while proving you actually met.
        </p>
      </div>

      {/* Duration config */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">Game duration</span>
          <span className="text-muted-foreground">{Math.floor(gameDuration / 60)} min {gameDuration % 60 > 0 ? `${gameDuration % 60}s` : ''}</span>
        </div>
        <div className="flex gap-2">
          {[
            { label: '3 min', value: 180 },
            { label: '5 min', value: 300 },
            { label: '7 min', value: 420 },
            { label: '10 min', value: 600 },
          ].map(opt => (
            <button
              key={opt.value}
              onClick={() => onDurationChange(opt.value)}
              className={cn('flex-1 py-2 rounded-lg border text-sm font-medium transition-colors',
                gameDuration === opt.value ? 'border-primary bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:border-primary/40')}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* How it works */}
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="space-y-1">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10"><Bluetooth className="h-5 w-5 text-emerald-500" /></div>
          <div className="text-xs font-medium">1. Connect</div>
          <div className="text-[10px] text-muted-foreground">BLE + GPS verify you're within 1m</div>
        </div>
        <div className="space-y-1">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-gold/10"><Gamepad2 className="h-5 w-5 text-gold" /></div>
          <div className="text-xs font-medium">2. Play</div>
          <div className="text-[10px] text-muted-foreground">Answer questions + do challenges</div>
        </div>
        <div className="space-y-1">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10"><ShieldCheck className="h-5 w-5 text-emerald-500" /></div>
          <div className="text-xs font-medium">3. Verify</div>
          <div className="text-[10px] text-muted-foreground">Meeting signed + payouts unlocked</div>
        </div>
      </div>

      <Button onClick={onStart} className="w-full h-12 text-base">
        <Radar className="h-5 w-5" /> Start proximity scan
      </Button>
    </Card>
  )
}

function ProximityScanning({ partnerName }: { partnerName?: string }) {
  return (
    <Card className="p-8 text-center space-y-4">
      <div className="relative mx-auto h-32 w-32">
        <div className="absolute inset-0 flex items-center justify-center">
          {[0, 1, 2].map(i => (
            <div key={i} className="absolute rounded-full border border-emerald-400/20 radar-pulse" style={{ width: `${60 + i * 40}px`, height: `${60 + i * 40}px`, animationDelay: `${i * 0.4}s` }} />
          ))}
        </div>
        <div className="relative flex items-center justify-center h-full">
          <Bluetooth className="h-10 w-10 text-emerald-400 signal-bounce" />
        </div>
      </div>
      <div>
        <h3 className="font-semibold">Scanning for {partnerName || 'partner'}…</h3>
        <p className="text-sm text-muted-foreground mt-1">Make sure both devices have Bluetooth and GPS enabled.</p>
      </div>
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
    </Card>
  )
}

function ProximityConnected({ proximity, partnerName }: { proximity: { distance: number; connected: boolean; ble: boolean; gps: boolean }; partnerName?: string }) {
  return (
    <Card className="p-6 text-center space-y-3">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10">
        <Bluetooth className="h-7 w-7 text-emerald-500" />
      </div>
      <h3 className="font-semibold">Connected to {partnerName || 'partner'}!</h3>
      <p className="text-sm text-muted-foreground">Distance: {proximity.distance.toFixed(1)}m · Starting game…</p>
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
    </Card>
  )
}

function GamePlay({ partnerName, partnerAvatar, duration, proximity, onComplete, isVerifying }: {
  partnerName?: string
  partnerAvatar?: string | null
  duration: number
  proximity: { distance: number; connected: boolean; ble: boolean; gps: boolean }
  onComplete: () => void
  isVerifying: boolean
}) {
  const [stepIdx, setStepIdx] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [timeLeft, setTimeLeft] = useState(duration)
  const [proximityLost, setProximityLost] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval>>()

  const step = GAME_STEPS[stepIdx]
  const isLastStep = stepIdx === GAME_STEPS.length - 1
  const timeUp = timeLeft <= 0

  // Countdown timer
  useEffect(() => {
    timerRef.current = setInterval(() => {
      setTimeLeft(t => Math.max(0, t - 1))
    }, 1000)
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [])

  // Proximity check — if distance > 1m, pause game
  useEffect(() => {
    if (proximity.distance > 1.0) {
      setProximityLost(true)
    } else {
      setProximityLost(false)
    }
  }, [proximity.distance])

  const handleNext = () => {
    if (isLastStep || timeUp) {
      if (timerRef.current) clearInterval(timerRef.current)
      onComplete()
    } else {
      setStepIdx(i => i + 1)
    }
  }

  const handlePrev = () => {
    if (stepIdx > 0) setStepIdx(i => i - 1)
  }

  const progress = ((stepIdx + 1) / GAME_STEPS.length) * 100
  const mins = Math.floor(timeLeft / 60)
  const secs = timeLeft % 60
  const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`

  if (isVerifying) {
    return (
      <Card className="p-8 text-center space-y-4">
        <Loader2 className="h-10 w-10 animate-spin text-primary mx-auto" />
        <h3 className="font-semibold">Verifying meeting…</h3>
        <p className="text-sm text-muted-foreground">Signing cryptographic proof · Recording audit log</p>
      </Card>
    )
  }

  return (
    <Card className="p-0 overflow-hidden">
      {/* Header: partner + timer + proximity */}
      <div className="flex items-center justify-between p-4 border-b border-border bg-muted/30">
        <div className="flex items-center gap-2">
          <Avatar className="h-8 w-8">
            {partnerAvatar ? <AvatarImage src={partnerAvatar} /> : null}
            <AvatarFallback className="text-xs bg-emerald-700 text-white">{partnerName?.split(' ').map(n => n[0]).join('')}</AvatarFallback>
          </Avatar>
          <span className="text-sm font-medium">{partnerName}</span>
        </div>
        <div className="flex items-center gap-3">
          {/* Proximity indicator */}
          <div className={cn('flex items-center gap-1 text-xs font-medium', proximityLost ? 'text-rose-500' : 'text-emerald-500')}>
            <Bluetooth className="h-3.5 w-3.5" />
            {proximityLost ? 'Too far!' : `${proximity.distance.toFixed(1)}m`}
          </div>
          {/* Timer */}
          <div className={cn('flex items-center gap-1 text-sm font-bold tabular-nums', timeLeft < 30 ? 'text-rose-500' : 'text-foreground')}>
            <Clock className="h-3.5 w-3.5" />
            {timeStr}
          </div>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-muted">
        <div className="h-full bg-gradient-to-r from-emerald-500 to-gold transition-all duration-300" style={{ width: `${progress}%` }} />
      </div>

      {/* Proximity lost warning */}
      {proximityLost && (
        <div className="p-3 bg-rose-500/10 border-b border-rose-500/20 text-center text-sm text-rose-600 dark:text-rose-400">
          ⚠️ Move closer to your partner! The game is paused while you're more than 1 meter apart.
        </div>
      )}

      {/* Game step */}
      <div className="p-6 space-y-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline" className="text-[10px]">Step {stepIdx + 1} of {GAME_STEPS.length}</Badge>
          <span className="capitalize">{step.type}</span>
        </div>

        <div className="text-center space-y-2">
          <div className="text-4xl">{step.icon}</div>
          <h3 className="text-lg font-semibold leading-snug">{step.prompt}</h3>
        </div>

        <textarea
          value={answers[step.id] || ''}
          onChange={(e) => setAnswers(prev => ({ ...prev, [step.id]: e.target.value }))}
          placeholder={step.placeholder}
          disabled={proximityLost}
          rows={3}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
        />

        {/* Navigation */}
        <div className="flex items-center justify-between pt-2">
          <Button variant="ghost" size="sm" onClick={handlePrev} disabled={stepIdx === 0 || proximityLost}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
          <div className="flex gap-1.5">
            {GAME_STEPS.map((_, i) => (
              <div key={i} className={cn('w-2 h-2 rounded-full transition-all', i === stepIdx ? 'bg-primary w-4' : i < stepIdx ? 'bg-emerald-500' : 'bg-muted-foreground/30')} />
            ))}
          </div>
          <Button size="sm" onClick={handleNext} disabled={proximityLost || (!answers[step.id] && !timeUp)}>
            {isLastStep || timeUp ? (
              <><Trophy className="h-4 w-4" /> {timeUp ? "Time's up — Finish" : 'Complete & Verify'}</>
            ) : (
              <>Next <ArrowRight className="h-4 w-4" /></>
            )}
          </Button>
        </div>

        {/* Time up notice */}
        {timeUp && !isLastStep && (
          <div className="text-center text-sm text-amber-600 dark:text-amber-400">
            ⏰ Time's up! Complete the remaining steps to finish the game.
          </div>
        )}
      </div>

      {/* Continuous proximity status */}
      <div className="px-4 py-2 border-t border-border bg-muted/20 flex items-center justify-between text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> GPS active</span>
        <span className="flex items-center gap-1"><Bluetooth className="h-3 w-3" /> BLE paired</span>
        <span className="flex items-center gap-1"><Lock className="h-3 w-3" /> Encrypted</span>
        <span className="flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> Fraud-proof</span>
      </div>
    </Card>
  )
}

function GameComplete({ partnerName, onReset }: { partnerName?: string; onReset: () => void }) {
  return (
    <Card className="p-8 text-center space-y-4">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
        <Trophy className="h-8 w-8 text-gold" />
      </div>
      <div>
        <h3 className="text-xl font-semibold">Meeting verified! 🎉</h3>
        <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
          Your meeting with {partnerName || 'your partner'} has been cryptographically signed and recorded.
          This cycle's payouts are now unlocked.
        </p>
      </div>
      <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Proximity verified</span>
        <span className="flex items-center gap-1"><Lock className="h-3.5 w-3.5 text-emerald-500" /> Proof signed</span>
        <span className="flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Audit logged</span>
      </div>
      <Button onClick={onReset} variant="outline">Start another meeting</Button>
    </Card>
  )
}
