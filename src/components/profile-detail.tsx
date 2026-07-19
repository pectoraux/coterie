'use client'

import { useState } from 'react'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Stars } from '@/components/stars'
import { VerificationChip, VerifiedShield, CATEGORY_LABEL } from '@/components/verification'
import { fmtMoney } from '@/lib/domain'
import { useApp, api } from '@/lib/store'
import { toast } from 'sonner'
import type { Profile } from '@/lib/types'
import {
  MapPin, Users, MessageSquare, Zap, ShieldCheck, Lock,
  CheckCircle2, Send, Sparkles, Handshake, Star,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export function ProfileDetail({ profile }: { profile: Profile }) {
  const { selectedProfileId, openProfile, bumpRefresh } = useApp()
  const open = !!selectedProfileId
  const [applying, setApplying] = useState(false)
  const [done, setDone] = useState(false)

  // form state
  const [duration, setDuration] = useState<'monthly' | 'yearly'>('monthly')
  const [slots, setSlots] = useState(1)
  const [exclusiveAll, setExclusiveAll] = useState(false)
  const [offeredPrice, setOfferedPrice] = useState<string>('')
  const [message, setMessage] = useState('')

  const verifiedCount = profile.owner.verifications.filter((v) => v.status === 'verified').length
  const basePrice = duration === 'monthly' ? profile.monthlyPrice : profile.yearlyPrice
  const price = offeredPrice ? parseFloat(offeredPrice) : basePrice
  const total = price * slots

  const reset = () => {
    setApplying(false)
    setDone(false)
    setDuration('monthly')
    setSlots(1)
    setExclusiveAll(false)
    setOfferedPrice('')
    setMessage('')
  }

  const submit = async () => {
    setApplying(true)
    try {
      await api('/api/applications', {
        method: 'POST',
        body: JSON.stringify({
          profileId: profile.id,
          duration,
          slotsRequested: slots,
          exclusiveAll,
          offeredPrice: offeredPrice ? parseFloat(offeredPrice) : null,
          message: message || null,
        }),
      })
      setDone(true)
      bumpRefresh()
      toast.success('Application submitted', { description: `${profile.owner.name} will review your request.` })
    } catch (e: unknown) {
      toast.error((e as Error).message || 'Failed to submit')
    } finally {
      setApplying(false)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          reset()
          openProfile('')
        }
      }}
    >
      <SheetContent side="right" className="w-full sm:max-w-lg lg:max-w-xl p-0 overflow-y-auto">
        {/* Cover */}
        <div className="relative h-36 bg-gradient-to-br from-emerald-700 via-emerald-600 to-emerald-900">
          <div className="absolute inset-0 bg-grid opacity-30" />
          <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-gold/20 blur-3xl" />
          {profile.aiScore >= 75 && (
            <span className="absolute top-4 right-4 inline-flex items-center gap-1 rounded-full bg-gold/90 text-gold-foreground px-2.5 py-1 text-xs font-bold shadow">
              <Zap className="h-3.5 w-3.5" /> AI Match {profile.aiScore}
            </span>
          )}
        </div>

        <div className="px-5 pb-6 -mt-12">
          <div className="flex items-end gap-3">
            <Avatar className="h-20 w-20 border-4 border-background shadow-lg">
              <AvatarImage src={profile.owner.avatarUrl || undefined} alt={profile.owner.name} />
              <AvatarFallback className="bg-emerald-100 text-emerald-700 text-lg">
                {profile.owner.name.split(' ').map((n) => n[0]).join('')}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0 pb-1">
              {verifiedCount > 0 && <VerifiedShield count={verifiedCount} />}
            </div>
          </div>

          <SheetHeader className="mt-3 space-y-1 text-left">
            <SheetTitle className="text-xl">{profile.owner.name}</SheetTitle>
            <SheetDescription className="text-sm">@{profile.owner.handle} · {profile.tagline}</SheetDescription>
          </SheetHeader>

          {/* Stats */}
          <div className="grid grid-cols-4 gap-2 mt-4" role="list" aria-label="Profile statistics">
            <Stat icon={MapPin} label="Distance" value={`${profile.distanceKm}km`} />
            <Stat icon={Users} label="Partners" value={`${profile.activePartners}/${profile.maxPartners}`} />
            <Stat icon={Star} label="Rating" value={profile.ratingAvg.toFixed(1)} />
            <Stat icon={MessageSquare} label="Response" value={`${Math.round(profile.responseRate * 100)}%`} />
          </div>

          {/* Pricing */}
          <div className="grid grid-cols-2 gap-2 mt-4">
            <PriceCard active={duration === 'monthly'} onClick={() => setDuration('monthly')} label="Monthly" price={profile.monthlyPrice} />
            <PriceCard active={duration === 'yearly'} onClick={() => setDuration('yearly')} label="Yearly" price={profile.yearlyPrice} sub="paid monthly to owner" />
          </div>

          {/* About */}
          <div className="mt-4">
            <h4 className="text-sm font-semibold mb-1.5">About</h4>
            <p className="text-sm text-muted-foreground leading-relaxed">{profile.description}</p>
          </div>

          {/* Verifications */}
          <div className="mt-4">
            <h4 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-500" /> Verifications
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {profile.owner.verifications.map((v) => (
                <VerificationChip key={v.category} category={v.category} status={v.status} value={v.value} size="md" />
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mt-2">
              {profile.owner.verifications.filter(v=>v.status==='verified').length} of 6 categories verified. Only status is shown — medical reports stay private.
            </p>
          </div>

          <Separator className="my-5" />

          {/* Apply flow */}
          {done ? (
            <div className="text-center py-8 space-y-3">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <div>
                <h3 className="font-semibold">Application sent</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {profile.owner.name} will decide to accept, reject, or counter your offer. You’ll be notified.
                </p>
              </div>
              <Button variant="outline" onClick={() => { reset(); openProfile('') }}>Close</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Handshake className="h-5 w-5 text-primary" />
                <h3 className="font-semibold">Apply to Partner</h3>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                You won’t be charged yet. The profile owner reviews every application.
              </p>

              {/* Duration */}
              <div className="space-y-1.5">
                <Label className="text-xs">Duration</Label>
                <RadioGroup value={duration} onValueChange={(v) => setDuration(v as 'monthly' | 'yearly')} className="grid grid-cols-2 gap-2">
                  <RadioCard value="monthly" label="Monthly" desc="Renews every 30 days" />
                  <RadioCard value="yearly" label="Yearly" desc="Owner paid monthly" />
                </RadioGroup>
              </div>

              {/* Slots */}
              <div className="space-y-1.5">
                <Label className="text-xs">Slots requested</Label>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Decrease slots" onClick={() => setSlots((s) => Math.max(1, s - 1))}>
                    <span aria-hidden="true">−</span>
                  </Button>
                  <Input value={slots} onChange={(e) => setSlots(Math.max(1, parseInt(e.target.value) || 1))} className="w-16 text-center" aria-label="Number of slots" />
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Increase slots" onClick={() => setSlots((s) => s + 1)}>
                    <span aria-hidden="true">+</span>
                  </Button>
                  <span className="text-xs text-muted-foreground ml-1">
                    {profile.exclusivityOpen ? `${profile.slotsRemaining} remaining (hidden to you)` : 'Exclusivity closed'}
                  </span>
                </div>
              </div>

              {/* Exclusivity */}
              <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                <div className="flex items-start gap-2.5">
                  <Lock className="h-4 w-4 mt-0.5 text-gold" />
                  <div>
                    <div className="text-sm font-medium">Request all remaining slots</div>
                    <div className="text-xs text-muted-foreground">Guarantee exclusivity. The owner decides whether to grant all or some.</div>
                  </div>
                </div>
                <Switch checked={exclusiveAll} onCheckedChange={setExclusiveAll} />
              </div>

              {/* Haggling */}
              {profile.hagglingEnabled && (
                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1.5">
                    <Sparkles className="h-3 w-3 text-gold" /> Negotiated price (optional)
                    <Badge variant="secondary" className="text-[10px]">Haggling enabled</Badge>
                  </Label>
                  <Input
                    type="number"
                    value={offeredPrice}
                    onChange={(e) => setOfferedPrice(e.target.value)}
                    placeholder={`Default ${fmtMoney(basePrice)}`}
                  />
                  <p className="text-[11px] text-muted-foreground">Propose a lower price. The owner may accept, reject, or counter.</p>
                </div>
              )}

              {/* Message */}
              <div className="space-y-1.5">
                <Label className="text-xs">Message (optional)</Label>
                <Textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Introduce yourself and why you'd be a great partner…"
                  rows={3}
                />
              </div>

              {/* Summary */}
              <div className="rounded-lg bg-muted/50 p-3 space-y-1">
                <Row label={`${duration === 'monthly' ? 'Monthly' : 'Yearly'} rate`} value={fmtMoney(price)} />
                <Row label="Slots" value={`× ${slots}`} />
                <Separator className="my-1" />
                <Row label="Total" value={fmtMoney(total)} bold />
                <p className="text-[11px] text-muted-foreground pt-1">
                  Split automatically: platform fee · partner upkeep (withdrawable) · reserve · escrow.
                </p>
              </div>

              <Button onClick={submit} disabled={applying} className="w-full h-11">
                {applying ? 'Submitting…' : <>Submit Application <Send className="h-4 w-4" /></>}
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function Stat({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-2 text-center">
      <Icon className="h-3.5 w-3.5 mx-auto text-muted-foreground" />
      <div className="text-sm font-semibold mt-0.5">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  )
}

function PriceCard({ active, onClick, label, price, sub }: { active: boolean; onClick: () => void; label: string; price: number; sub?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40'
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{fmtMoney(price)}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </button>
  )
}

function RadioCard({ value, label, desc }: { value: string; label: string; desc: string }) {
  return (
    <Label htmlFor={`r-${value}`} className={cn('flex items-start gap-2 rounded-lg border border-border p-3 cursor-pointer hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-1 has-[:checked]:ring-primary')}>
      <RadioGroupItem value={value} id={`r-${value}`} className="mt-0.5" />
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-[11px] text-muted-foreground">{desc}</div>
      </div>
    </Label>
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between text-sm', bold && 'font-semibold')}>
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  )
}


