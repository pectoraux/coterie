'use client'

import { MapPin, Users, Zap, ArrowRight } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Card } from '@/components/ui/card'
import { VerificationChip, VerifiedShield } from '@/components/verification'
import { Stars } from '@/components/stars'
import { fmtMoney } from '@/lib/domain'
import type { Profile } from '@/lib/types'
import { cn } from '@/lib/utils'

export function ProfileCard({ profile, onOpen }: { profile: Profile; onOpen: () => void }) {
  const verifiedCount = profile.owner.verifications.filter((v) => v.status === 'verified').length
  const topVerifs = profile.owner.verifications.filter((v) => v.status === 'verified').slice(0, 4)

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Enter / Space trigger the same action as a click.
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen()
    }
  }

  return (
    <Card
      className="group relative overflow-hidden p-0 hover:shadow-lg transition-all duration-300 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={handleKeyDown}
      aria-label={`View profile of ${profile.owner.name}. ${verifiedCount} verifications. From ${fmtMoney(profile.monthlyPrice)} per month. Rating ${profile.ratingAvg.toFixed(1)} out of 5.`}
    >
      {/* Cover gradient */}
      <div className="relative h-24 bg-gradient-to-br from-emerald-700 via-emerald-600 to-emerald-900 overflow-hidden" aria-hidden="true">
        <div className="absolute inset-0 bg-grid opacity-30" />
        <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gold/20 blur-2xl" />
        {profile.aiScore >= 75 && (
          <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-gold/90 text-gold-foreground px-2 py-0.5 text-[10px] font-bold shadow">
            <Zap className="h-3 w-3" aria-hidden="true" /> AI {profile.aiScore}
          </span>
        )}
      </div>

      <div className="px-4 pb-4 -mt-10">
        <div className="flex items-end justify-between">
          <Avatar className="h-16 w-16 border-4 border-card shadow-md">
            <AvatarImage src={profile.owner.avatarUrl || undefined} alt={`${profile.owner.name} profile photo`} />
            <AvatarFallback className="bg-emerald-100 text-emerald-700">
              {profile.owner.name.split(' ').map((n) => n[0]).join('')}
            </AvatarFallback>
          </Avatar>
          <div className="text-right pb-1">
            <div className="text-[11px] text-muted-foreground">from</div>
            <div className="font-semibold text-sm">{fmtMoney(profile.monthlyPrice)}/mo</div>
          </div>
        </div>

        <div className="mt-2.5">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold truncate">{profile.owner.name}</h3>
            {verifiedCount > 0 && <VerifiedShield count={verifiedCount} />}
          </div>
          <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">{profile.tagline}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <MapPin className="h-3 w-3" aria-hidden="true" /> {profile.distanceKm} km
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Users className="h-3 w-3" aria-hidden="true" /> {profile.activePartners}/{profile.maxPartners}
          </span>
          <Stars value={profile.ratingAvg} size={11} />
          <span className="text-[11px] text-muted-foreground" aria-label={`Rated ${profile.ratingAvg.toFixed(1)} out of 5`}>
            {profile.ratingAvg.toFixed(1)}
          </span>
        </div>

        {topVerifs.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2.5">
            {topVerifs.map((v) => (
              <VerificationChip key={v.category} category={v.category} status={v.status} />
            ))}
          </div>
        )}

        {profile.matchReasons[0] && (
          <div className="mt-3 rounded-lg bg-emerald-500/5 border border-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
            {profile.matchReasons[0]}
          </div>
        )}

        {/* Visual affordance only — the entire card is one big button (above),
            so this is a styled span to avoid nesting interactive elements. */}
        <div
          className={cn(
            'w-full mt-3 inline-flex items-center justify-center gap-1.5 rounded-md h-9 px-3 text-sm font-medium',
            'bg-secondary text-secondary-foreground transition-colors',
            'group-hover:bg-primary group-hover:text-primary-foreground',
          )}
          aria-hidden="true"
        >
          View &amp; Apply <ArrowRight className="h-3.5 w-3.5" />
        </div>
      </div>
    </Card>
  )
}
