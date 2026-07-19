import { SignInForm } from '@/components/auth/signin-form'
import { isDemoEnvironment } from '@/lib/config/demo'

export const dynamic = 'force-dynamic'

export default function SignInPage() {
  // Demo logins are gated by the demo environment flag (defaults true).
  // Production deployments MUST set DEMO_ENVIRONMENT=false to hide the
  // demo-login card. The flag is also enforced server-side in the
  // credentials provider (`src/lib/auth/nextauth.ts`).
  const demoEnabled = isDemoEnvironment()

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

      <SignInForm devMode={demoEnabled} />
    </main>
  )
}
