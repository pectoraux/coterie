'use client'
import { useSession } from 'next-auth/react'
import { useRouter, usePathname } from 'next/navigation'
import { useEffect } from 'react'
import { Sparkles } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'

const PUBLIC_PATHS = ['/auth/signin', '/auth/signup', '/auth/forgot-password', '/auth/reset-password', '/onboarding', '/api']
function isPublic(p: string | null) { return !!p && PUBLIC_PATHS.some(s => p === s || p.startsWith(s + '/') || p.startsWith(s)) }

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { status } = useSession()
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (status === 'unauthenticated' && !isPublic(pathname)) router.replace('/auth/signin')
  }, [status, pathname, router])

  if (isPublic(pathname)) return <>{children}</>
  if (status !== 'authenticated') return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="flex items-center gap-2.5 px-5 h-16 border-b border-border">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800"><Sparkles className="h-5 w-5 text-gold" /></div>
        <Skeleton className="h-4 w-24" />
      </header>
      <div className="flex-1 grid place-items-center"><Skeleton className="h-8 w-48" /></div>
    </div>
  )
  return <>{children}</>
}

export function DemoModeBanner() { return null }
