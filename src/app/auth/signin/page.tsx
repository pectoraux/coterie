import { SignInForm } from '@/components/auth/signin-form'

export const dynamic = 'force-dynamic'

export default function SignInPage() {
  // Server-rendered dev flag — the demo login block is hidden in production.
  const devMode = process.env.NODE_ENV === 'development'

  return (
    <main className="relative min-h-screen flex items-center justify-center px-4 py-10 overflow-hidden">
      {/* Emerald gradient background */}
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

      <SignInForm devMode={devMode} />
    </main>
  )
}
