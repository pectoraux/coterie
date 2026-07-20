'use client'

import { useEffect, useState } from 'react'
import { AppShell, type AppShellUser } from '@/components/app-shell'
import { AuthGuard, DemoModeBanner } from '@/components/auth-guard'
import { Providers } from '@/components/providers'
import { useApp, api } from '@/lib/store'
import { useSession } from 'next-auth/react'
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
import { SecurityView } from '@/components/views/security-view'
import { AdminView } from '@/components/views/admin-view'
import { Sparkles, ShieldCheck, Radio } from 'lucide-react'
import type { Role } from '@prisma/client'

export default function Home() {
  return (
    <Providers>
      <AuthGuard>
        <App />
      </AuthGuard>
    </Providers>
  )
}

function App() {
  const { view } = useApp()
  const { status } = useSession()
  const [me, setMe] = useState<AppShellUser | null>(null)

  useEffect(() => {
    if (status !== 'authenticated') return
    api<{ me: { name: string; handle: string; avatarUrl: string | null; role: Role } }>('/api/me')
      .then((d) => setMe({
        name: d.me.name,
        handle: d.me.handle,
        avatarUrl: d.me.avatarUrl,
        role: d.me.role,
      }))
      .catch(() => {})
  }, [status])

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
          {view === 'security' && <SecurityView />}
          {view === 'admin' && <AdminView />}
        </div>

        <Footer />

        {/* Dev-mode demo banner: shown only in development when session is missing. */}
        {process.env.NODE_ENV === 'development' && status === 'unauthenticated' && <DemoModeBanner />}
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
