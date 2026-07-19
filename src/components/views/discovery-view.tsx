'use client'

import { useEffect, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { ProfileCard } from '@/components/profile-card'
import { ProfileDetail } from '@/components/profile-detail'
import { Input } from '@/components/ui/input'
import { Search, Compass, Sparkles, BadgeCheck, Star } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import type { Profile } from '@/lib/types'
import { cn } from '@/lib/utils'

const FILTERS = [
  { id: 'nearby', label: 'Nearby', icon: Compass },
  { id: 'ai', label: 'AI Match', icon: Sparkles },
  { id: 'verified', label: 'Verified', icon: BadgeCheck },
  { id: 'all', label: 'Top Rated', icon: Star },
] as const

export function DiscoveryView() {
  const { selectedProfileId, openProfile, refreshKey } = useApp()
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('nearby')
  const [q, setQ] = useState('')

  useEffect(() => {
    let active = true
    api<{ profiles: Profile[] }>(`/api/discovery?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
      .then((d) => active && setProfiles(d.profiles))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [filter, q, refreshKey])

  const selected = profiles.find((p) => p.id === selectedProfileId)

  return (
    <>
      <DesktopHeader
        title="Discover"
        subtitle="Verified members near you, ranked by proximity & compatibility"
      />
      <div className="px-4 md:px-6 lg:px-8 py-5 space-y-5 max-w-7xl mx-auto">
        {/* Search + filters */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name, city, or interest…"
              aria-label="Search profiles"
              className="pl-9 h-11 bg-card"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="Filter profiles">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium whitespace-nowrap border transition-colors min-h-[36px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  filter === f.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-muted-foreground border-border hover:text-foreground'
                )}
              >
                <f.icon className="h-3.5 w-3.5" aria-hidden="true" />
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* AI insight banner */}
        {filter === 'ai' && !loading && profiles[0] && (
          <div className="rounded-xl border border-gold/30 bg-gradient-to-r from-gold/10 to-transparent p-4 flex items-start gap-3" role="status">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/20 text-gold" aria-hidden="true">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="text-sm">
              <p className="font-medium">Your top match scores {profiles[0].aiScore}</p>
              <p className="text-muted-foreground text-xs mt-0.5">
                Based on {profiles[0].matchReasons.join(' · ').toLowerCase()}. The AI learns from your views, applications & meeting history.
              </p>
            </div>
          </div>
        )}

        {/* Grid */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-72 rounded-xl" />
            ))}
          </div>
        ) : profiles.length === 0 ? (
          <div className="text-center py-20 text-muted-foreground" role="status">
            <Compass className="h-10 w-10 mx-auto mb-3 opacity-40" aria-hidden="true" />
            <p>No profiles match your search.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {profiles.map((p) => (
              <ProfileCard key={p.id} profile={p} onOpen={() => openProfile(p.id)} />
            ))}
          </div>
        )}
      </div>

      {selected && <ProfileDetail profile={selected} />}
    </>
  )
}
