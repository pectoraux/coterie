import type { Role } from '@prisma/client'

export interface DemoAccount {
  email: string
  password: string
  name: string
  role: Role
  handle: string
  description: string
  primary?: boolean
}

/**
 * Demo accounts for the sign-in screen.
 *
 * Every account uses the same password: `demo1234`.
 * The `primary` flag marks the account the UI should pre-select
 * (Alex Hart — the verified profile owner with full demo data).
 */
export const DEMO_PASSWORD = 'demo1234'

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    email: 'you@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Alex Hart',
    role: 'VERIFIED_USER',
    handle: 'alexhart',
    description: 'Verified profile owner — full demo data (partnerships, wallet, meetings).',
    primary: true,
  },
  {
    email: 'superadmin@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Ada Owusu',
    role: 'SUPER_ADMIN',
    handle: 'ada',
    description: 'Full platform control — every permission granted.',
  },
  {
    email: 'admin@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Kwame Admin',
    role: 'ADMIN',
    handle: 'kwame_admin',
    description: 'Manage users, profiles, feature flags & audit logs.',
  },
  {
    email: 'finance@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Finance Botchway',
    role: 'FINANCE',
    handle: 'finance',
    description: 'Approve withdrawals, review payouts & payment intents.',
  },
  {
    email: 'mod@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Mod Adjei',
    role: 'MODERATOR',
    handle: 'mod',
    description: 'Moderate messages, ratings & user conduct.',
  },
  {
    email: 'support@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Support Team',
    role: 'SUPPORT',
    handle: 'support',
    description: 'Help users with partnerships, ratings & disputes.',
  },
  {
    email: 'agent@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Agent Mensah',
    role: 'VERIFICATION_AGENT',
    handle: 'agent',
    description: 'Conducts in-person verifications (height, weight, appearance).',
  },
  {
    email: 'sub1@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Liam Bennett',
    role: 'USER',
    handle: 'liam_bennett',
    description: 'High-rated subscriber (4.8★) — active partnerships.',
  },
  {
    email: 'sub2@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Nadia Haddad',
    role: 'USER',
    handle: 'nadia_haddad',
    description: 'Low-rated subscriber (2.5★) — underperforming.',
  },
  {
    email: 'suspended@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Marcus Lindqvist',
    role: 'USER',
    handle: 'marcus_lindqvist',
    description: 'Suspended account — sign-in should be blocked.',
  },
  {
    email: 'newbie@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Priya Nair',
    role: 'USER',
    handle: 'priya_nair',
    description: 'Brand-new user — not yet onboarded, no profile.',
  },
  // Discovery profile owners
  {
    email: 'amara@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Amara Okafor',
    role: 'VERIFIED_USER',
    handle: 'amara',
    description: 'Gallery owner, wine collector — high-rated (4.9★).',
  },
  {
    email: 'sofia@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Sofia Marchetti',
    role: 'VERIFIED_USER',
    handle: 'sofia',
    description: 'Photographer + trail runner — Alex subscribes to her.',
  },
  {
    email: 'kenji@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Kenji Tanaka',
    role: 'VERIFIED_USER',
    handle: 'kenji',
    description: 'Architect & coffee obsessive — Kumasi based.',
  },
  {
    email: 'zara@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Zara Mensah',
    role: 'VERIFIED_USER',
    handle: 'zara',
    description: 'Fashion stylist, weekend sailor — top-rated (4.8★).',
  },
  {
    email: 'mateo@coterie.app',
    password: DEMO_PASSWORD,
    name: 'Mateo Rivera',
    role: 'VERIFIED_USER',
    handle: 'mateo',
    description: 'Founder, tennis at dawn — yearly subscription.',
  },
]

/** The primary demo account (Alex Hart). */
export const PRIMARY_DEMO_ACCOUNT = DEMO_ACCOUNTS.find((a) => a.primary) ?? DEMO_ACCOUNTS[0]
