'use client'

import { useEffect, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { useApp, api } from '@/lib/store'
import { DiscoveryView } from '@/components/views/discovery-view'
import { PartnershipsView } from '@/components/views/partnerships-view'
import { WalletView } from '@/components/views/wallet-view'
import { MeetingsView } from '@/components/views/meetings-view'
import { VerificationView } from '@/components/views/verification-view'
import { RatingsView } from '@/components/views/ratings-view'
import { SwapsView } from '@/components/views/swaps-view'
import { LotteriesView } from '@/components/views/lotteries-view'
import { ChatView } from '@/components/views/chat-view'
import { SettingsView } from '@/components/views/settings-view'
import { Sparkles, ShieldCheck, Radio } from 'lucide-react'

export default function Home() {
  const { view } = useApp()
  const [me, setMe] = useState<{ name: string; handle: string; avatarUrl: string | null } | null>(null)

  useEffect(() => {
    api<{ me: { name: string; handle: string; avatarUrl: string | null } }>('/api/me')
      .then((d) => setMe(d.me))
      .catch(() => {})
  }, [])

  return (
    <AppShell me={me}>
      <div className="min-h-screen flex flex-col">
        <div className="flex-1">
          {view === 'discover' && <DiscoveryView />}
          {view === 'partnerships' && <PartnershipsView />}
          {view === 'wallet' && <WalletView />}
          {view === 'meetings' && <MeetingsView />}
          {view === 'verify' && <VerificationView />}
          {view === 'ratings' && <RatingsView />}
          {view === 'swaps' && <SwapsView />}
          {view === 'lotteries' && <LotteriesView />}
          {view === 'chat' && <ChatView />}
          {view === 'settings' && <SettingsView />}
        </div>

        <Footer />
      </div>
    </AppShell>
  )
}

function Footer() {
  return (
    <footer className="mt-auto border-t border-border bg-muted/30 px-4 md:px-8 py-5 text-xs text-muted-foreground">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-emerald-600 to-emerald-800">
            <Sparkles className="h-3.5 w-3.5 text-gold" />
          </div>
          <span className="font-medium text-foreground">Coterie</span>
          <span className="hidden sm:inline">· Exclusive paid partnerships</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Verified &amp; trust-scored
          </span>
          <span className="inline-flex items-center gap-1">
            <Radio className="h-3.5 w-3.5 text-gold" /> Proximity-verified meetings
          </span>
          <span className="hidden md:inline">Twin Token · {new Date().getFullYear()}</span>
        </div>
      </div>
    </footer>
  )
}
