import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth/nextauth'
import { db } from '@/lib/db'
import { OnboardingWizard } from '@/components/onboarding/onboarding-wizard'

export const dynamic = 'force-dynamic'

/**
 * Onboarding entry. Server-side auth + isOnboarded gate:
 *  - Not signed in              → render the wizard with `user=null`. Step 1
 *                                 (Create account) handles signup.
 *  - Already onboarded          → redirect to `/`.
 *  - Signed in + not onboarded  → render the wizard starting at step 2.
 */
export default async function OnboardingPage() {
  const session = await getSession()
  const userId = (session?.user as { id?: string } | undefined)?.id

  let user: {
    id: string
    email: string
    name: string
    handle: string
    bio: string | null
    location: string | null
    lat: number | null
    lng: number | null
    avatarUrl: string | null
    coverUrl: string | null
    emailVerified: string | null
  } | null = null

  if (userId) {
    const u = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        handle: true,
        bio: true,
        location: true,
        lat: true,
        lng: true,
        avatarUrl: true,
        coverUrl: true,
        emailVerified: true,
        isOnboarded: true,
      },
    })
    if (u) {
      if (u.isOnboarded) {
        redirect('/')
      }
      user = {
        id: u.id,
        email: u.email,
        name: u.name,
        handle: u.handle,
        bio: u.bio,
        location: u.location,
        lat: u.lat,
        lng: u.lng,
        avatarUrl: u.avatarUrl,
        coverUrl: u.coverUrl,
        emailVerified: u.emailVerified ? u.emailVerified.toISOString() : null,
      }
    }
  }

  return (
    <main className="relative min-h-screen overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-br from-emerald-950 via-emerald-900 to-background"
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 opacity-60"
        style={{
          background:
            'radial-gradient(ellipse at top, rgba(16,185,129,0.18), transparent 55%), radial-gradient(ellipse at bottom right, rgba(212,175,55,0.10), transparent 50%)',
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 opacity-[0.04]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      <div className="relative z-0 px-4 py-8 md:py-12">
        <OnboardingWizard user={user} />
      </div>
    </main>
  )
}
