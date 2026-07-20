'use client'

import { useEffect, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { Sparkles, ShieldAlert, ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

const PUBLIC_PATHS = ['/auth/signin', '/onboarding']

function isPublic(pathname: string | null): boolean {
  if (!pathname) return false
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

interface MeCheck {
  isOnboarded?: boolean
}

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { status } = useSession()
  const router = useRouter()
  const pathname = usePathname()
  const [onboardedChecked, setOnboardedChecked] = useState(false)

  // Hard redirect: unauthenticated → /auth/signin.
  useEffect(() => {
    if (status === 'unauthenticated' && !isPublic(pathname)) {
      router.replace('/auth/signin')
    }
  }, [status, pathname, router])

  // Soft redirect: authenticated but not onboarded → /onboarding (skip if
  // they're already on /onboarding or another public path).
  useEffect(() => {
    if (status !== 'authenticated') return
    if (isPublic(pathname)) return
    let cancelled = false
    fetch('/api/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { me?: MeCheck } | null) => {
        if (cancelled) return
        if (d?.me && d.me.isOnboarded === false) {
          router.replace('/onboarding')
        } else {
          setOnboardedChecked(true)
        }
      })
      .catch(() => setOnboardedChecked(true))
    return () => {
      cancelled = true
    }
  }, [status, pathname, router])

  // Standalone public pages (signin / onboarding) bypass the guard entirely.
  if (isPublic(pathname)) {
    return <>{children}</>
  }

  if (status !== 'authenticated' || !onboardedChecked) {
    // Either still loading, unauthenticated & about to be redirected, or
    // checking onboarding status — render the skeleton so the user never
    // sees flash of unauthenticated/incomplete content.
    return <FullScreenSkeleton />
  }

  return <>{children}</>
}

function FullScreenSkeleton() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="flex items-center gap-2.5 px-5 h-16 border-b border-border">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800">
          <Sparkles className="h-5 w-5 text-gold" />
        </div>
        <Skeleton className="h-4 w-24" />
      </header>
      <div className="flex-1 grid grid-cols-1 md:grid-cols-[18rem_1fr]">
        <aside className="hidden md:flex flex-col gap-3 p-4 border-r border-border">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </aside>
        <main className="p-6 space-y-4">
          <Skeleton className="h-8 w-48" />
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-32 w-full rounded-xl" />
            ))}
          </div>
        </main>
      </div>
    </div>
  )
}

/**
 * Dev-mode banner shown when no session is present. Rendered as a sibling
 * of {@link AuthGuard} on the root page so a developer can jump straight to
 * the demo login screen.
 */
export function DemoModeBanner() {
  return (
    <div className="fixed bottom-4 inset-x-4 z-50 mx-auto max-w-md rounded-xl border border-amber-500/40 bg-amber-500/10 backdrop-blur px-4 py-3 shadow-lg flex items-center gap-3">
      <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-foreground">Demo mode</div>
        <div className="text-[11px] text-muted-foreground">
          You are not signed in. Pick a demo account to continue.
        </div>
      </div>
      <Button asChild size="sm" className="shrink-0">
        <Link href="/auth/signin">
          Open Demo Login <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </Button>
    </div>
  )
}
