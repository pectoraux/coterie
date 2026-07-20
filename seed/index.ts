/**
 * Coterie — master seed.
 *
 * Run with: `npm run db:seed` (or `bun run seed/index.ts`)
 *
 * This seed is idempotent: if any user already exists it prints a notice and exits.
 * It populates:
 *   - permission catalog (via seedPermissions)
 *   - AppConfig + RatingConfig singletons + default FeatureFlags
 *   - one demo account per role (super_admin → support) + verification agent row
 *   - Alex Hart (you@coterie.app) — primary demo user — full Profile + verifications
 *   - regular subscribers (high-rated & low-rated), suspended user, brand-new user
 *   - 10 diverse discovery profile owners
 *   - applications (incoming to Alex + outgoing from Alex)
 *   - active partnerships (2 Alex subscribes to + 1 someone subscribes to Alex)
 *     with MonthlyCycles + PaymentSchedule
 *   - wallet transactions + ledger entries for Alex
 *   - meetings (1 verified, 1 pending)
 *   - swaps (1 pending, 1 accepted)
 *   - lotteries (1 open, 1 completed-with-winner) + a ticket for Alex
 *   - conversation + messages between Alex and a partner
 *   - notifications + audit log entries for Alex
 *   - finally prints a summary table of seeded accounts (email / password / role)
 */

import { db } from '../src/lib/db'
import { hashPassword, sha256, signProof } from '../src/lib/crypto'
import { seedPermissions } from '../src/lib/auth/permissions'
import type { Role } from '@prisma/client'

// ─────────────────────────────────────────────────────────────────────────────
// Asset pool — unsplash photos + cover gradients
// ─────────────────────────────────────────────────────────────────────────────
const AVATARS = [
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1463453091185-61582044d556?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1502823403499-6ccfcf4fb453?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1558898479-33c0057a5d12?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=400&h=400&fit=crop',
]

const COVERS = [
  'https://images.unsplash.com/photo-1490806843957-31f4c9a91c65?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1519501025264-65ba15a82390?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1500964757637-c85e8a162699?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=800&h=400&fit=crop',
]

const INTERESTS = [
  ['Art', 'Wine', 'Travel', 'Jazz'],
  ['Fitness', 'Photography', 'Hiking', 'Cinema'],
  ['Literature', 'Coffee', 'Architecture', 'Cooking'],
  ['Music', 'Sailing', 'Fashion', 'Wellness'],
  ['Tech', 'Startups', 'Tennis', 'Whisky'],
  ['Yoga', 'Meditation', 'Pottery', 'Gardening'],
  ['Cycling', 'Coffee', 'Cinema', 'Design'],
  ['Surfing', 'Reggae', 'Sunsets', 'Seafood'],
]

const GH_CITIES = [
  { city: 'Accra', lat: 5.6037, lng: -0.187 },
  { city: 'Kumasi', lat: 6.6666, lng: -1.6163 },
  { city: 'Takoradi', lat: 4.894, lng: -1.7591 },
  { city: 'Tema', lat: 5.678, lng: -0.0156 },
  { city: 'Cape Coast', lat: 5.1316, lng: -1.2787 },
]

// ─────────────────────────────────────────────────────────────────────────────
// Demo account definitions
// ─────────────────────────────────────────────────────────────────────────────
interface DemoUserDef {
  email: string
  name: string
  handle: string
  role: Role
  status?: string
  isOnboarded?: boolean
  bio?: string
  city?: string
  lat?: number
  lng?: number
  interests?: string[]
  twinBalance?: number
  avatarIdx?: number
  description?: string // for demo-accounts.ts
  primary?: boolean
}

const DEMO_PASSWORD = 'demo1234'

const DEMO_DEFS: DemoUserDef[] = [
  {
    email: 'superadmin@coterie.app',
    name: 'Ada Owusu',
    handle: 'ada',
    role: 'SUPER_ADMIN',
    city: 'Accra',
    interests: ['Operations', 'Security', 'Governance'],
    twinBalance: 0,
    avatarIdx: 4,
    bio: 'Coterie platform owner. Final escalation point.',
    description: 'Full platform control — every permission granted.',
  },
  {
    email: 'admin@coterie.app',
    name: 'Kwame Admin',
    handle: 'kwame_admin',
    role: 'ADMIN',
    city: 'Accra',
    interests: ['Operations', 'Trust & Safety'],
    twinBalance: 0,
    avatarIdx: 3,
    bio: 'Day-to-day administration: users, profiles, feature flags, audit.',
    description: 'Manage users, profiles, feature flags & audit logs.',
  },
  {
    email: 'finance@coterie.app',
    name: 'Finance Botchway',
    handle: 'finance',
    role: 'FINANCE',
    city: 'Accra',
    interests: ['Accounting', 'Reconciliation', 'Compliance'],
    twinBalance: 0,
    avatarIdx: 11,
    bio: 'Treasury operations — approves withdrawals, reviews payouts.',
    description: 'Approve withdrawals, review payouts & payment intents.',
  },
  {
    email: 'mod@coterie.app',
    name: 'Mod Adjei',
    handle: 'mod',
    role: 'MODERATOR',
    city: 'Kumasi',
    interests: ['Community', 'Trust & Safety'],
    twinBalance: 0,
    avatarIdx: 6,
    bio: 'Reviews reported messages and ratings.',
    description: 'Moderate messages, ratings & user conduct.',
  },
  {
    email: 'support@coterie.app',
    name: 'Support Team',
    handle: 'support',
    role: 'SUPPORT',
    city: 'Accra',
    interests: ['Customer Success'],
    twinBalance: 0,
    avatarIdx: 9,
    bio: 'Front-line support for partners and subscribers.',
    description: 'Help users with partnerships, ratings & disputes.',
  },
  {
    email: 'agent@coterie.app',
    name: 'Agent Mensah',
    handle: 'agent',
    role: 'VERIFICATION_AGENT',
    city: 'Accra',
    interests: ['Verifications', 'In-person appointments'],
    twinBalance: 0,
    avatarIdx: 1,
    bio: 'Coterie verification agent — handles in-person appointments in Accra.',
    description: 'Conducts in-person verifications (height, weight, appearance).',
  },
  {
    email: 'you@coterie.app',
    name: 'Alex Hart',
    handle: 'alexhart',
    role: 'VERIFIED_USER',
    city: 'Accra',
    lat: 5.6037,
    lng: -0.187,
    interests: ['Art', 'Wine', 'Travel', 'Architecture'],
    twinBalance: 4820.5,
    avatarIdx: 0,
    bio: 'Curator & collector. Building quietly.',
    description: 'Primary demo user — verified profile owner with active partnerships.',
    primary: true,
  },
  {
    email: 'sub1@coterie.app',
    name: 'Liam Bennett',
    handle: 'liam_bennett',
    role: 'USER',
    city: 'Accra',
    lat: 5.601,
    lng: -0.182,
    interests: ['Cinema', 'Whisky', 'Tennis'],
    twinBalance: 1240,
    avatarIdx: 7,
    bio: 'Subscriber with a strong track record on the platform.',
    description: 'High-rated subscriber (4.8★) — active partnerships.',
  },
  {
    email: 'sub2@coterie.app',
    name: 'Nadia Haddad',
    handle: 'nadia_haddad',
    role: 'USER',
    city: 'Accra',
    lat: 5.605,
    lng: -0.19,
    interests: ['Coffee', 'Design'],
    twinBalance: 95,
    avatarIdx: 8,
    bio: 'Recently joined — still finding their footing.',
    description: 'Low-rated subscriber (2.5★) — underperforming.',
  },
  {
    email: 'suspended@coterie.app',
    name: 'Marcus Lindqvist',
    handle: 'marcus_lindqvist',
    role: 'USER',
    status: 'suspended',
    city: 'Accra',
    lat: 5.598,
    lng: -0.185,
    interests: ['Surfing', 'Reggae'],
    twinBalance: 0,
    avatarIdx: 5,
    bio: 'Suspended pending trust & safety review.',
    description: 'Suspended account — sign-in should be blocked.',
  },
  {
    email: 'newbie@coterie.app',
    name: 'Priya Nair',
    handle: 'priya_nair',
    role: 'USER',
    isOnboarded: false,
    city: 'Accra',
    lat: 5.607,
    lng: -0.184,
    interests: [],
    twinBalance: 0,
    avatarIdx: 10,
    bio: '',
    description: 'Brand-new user — not yet onboarded, no profile.',
  },
]

// Discovery profile owners — diverse backgrounds
const DISCOVERY_DEFS: DemoUserDef[] = [
  {
    email: 'amara@coterie.app', name: 'Amara Okafor', handle: 'amara',
    role: 'VERIFIED_USER', city: 'Accra', lat: 5.6, lng: -0.188,
    interests: INTERESTS[0], twinBalance: 3200, avatarIdx: 0,
    bio: 'Gallery owner, wine collector, slow evenings.',
  },
  {
    email: 'sofia@coterie.app', name: 'Sofia Marchetti', handle: 'sofia',
    role: 'VERIFIED_USER', city: 'Accra', lat: 5.604, lng: -0.186,
    interests: INTERESTS[1], twinBalance: 5400, avatarIdx: 2,
    bio: 'Photographer + trail runner. Sharp, warm, deliberate.',
  },
  {
    email: 'kenji@coterie.app', name: 'Kenji Tanaka', handle: 'kenji',
    role: 'VERIFIED_USER', city: 'Kumasi', lat: 6.6666, lng: -1.6163,
    interests: INTERESTS[2], twinBalance: 2100, avatarIdx: 1,
    bio: 'Architect & coffee obsessive. Quietly curious.',
  },
  {
    email: 'zara@coterie.app', name: 'Zara Mensah', handle: 'zara',
    role: 'VERIFIED_USER', city: 'Accra', lat: 5.601, lng: -0.183,
    interests: INTERESTS[3], twinBalance: 6800, avatarIdx: 3,
    bio: 'Fashion stylist. Sails on weekends.',
  },
  {
    email: 'mateo@coterie.app', name: 'Mateo Rivera', handle: 'mateo',
    role: 'VERIFIED_USER', city: 'Takoradi', lat: 4.894, lng: -1.7591,
    interests: INTERESTS[4], twinBalance: 4300, avatarIdx: 4,
    bio: 'Founder. Tennis at dawn, whisky at dusk.',
  },
  {
    email: 'elena@coterie.app', name: 'Elena Petrova', handle: 'elena',
    role: 'VERIFIED_USER', city: 'Accra', lat: 5.605, lng: -0.19,
    interests: INTERESTS[5], twinBalance: 1900, avatarIdx: 5,
    bio: 'Yoga teacher, ceramicist, gardener.',
  },
  {
    email: 'daniel@coterie.app', name: 'Daniel Osei', handle: 'daniel',
    role: 'VERIFIED_USER', city: 'Tema', lat: 5.678, lng: -0.0156,
    interests: INTERESTS[6], twinBalance: 2750, avatarIdx: 6,
    bio: 'Cyclist. Design nerd. Cold brew evangelist.',
  },
  {
    email: 'yuki@coterie.app', name: 'Yuki Sato', handle: 'yuki',
    role: 'VERIFIED_USER', city: 'Cape Coast', lat: 5.1316, lng: -1.2787,
    interests: INTERESTS[7], twinBalance: 3650, avatarIdx: 7,
    bio: 'Surfer + reggae DJ. Sunsets and seafood.',
  },
  {
    email: 'yara@coterie.app', name: 'Yara Diallo', handle: 'yara',
    role: 'USER', city: 'Accra', lat: 5.599, lng: -0.186,
    interests: INTERESTS[0], twinBalance: 800, avatarIdx: 8,
    bio: 'Newer owner. Curating slowly.',
  },
  {
    email: 'tobi@coterie.app', name: 'Tobi Adeyemi', handle: 'tobi',
    role: 'USER', city: 'Accra', lat: 5.602, lng: -0.181,
    interests: INTERESTS[2], twinBalance: 1500, avatarIdx: 9,
    bio: 'Literature + jazz. Long walks, longer conversations.',
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
function pick<T>(arr: T[], i: number): T {
  return arr[i % arr.length]
}

function randomAddress(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let s = 'G'
  for (let i = 0; i < 45; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

function addDays(d: number): Date {
  return new Date(Date.now() + d * 86400000)
}

async function createDemoUser(def: DemoUserDef, passwordHash: string, idx: number) {
  const cityDef = GH_CITIES.find((c) => c.city === def.city) || GH_CITIES[0]
  const lat = def.lat ?? cityDef.lat + (Math.random() - 0.5) * 0.02
  const lng = def.lng ?? cityDef.lng + (Math.random() - 0.5) * 0.02
  const user = await db.user.create({
    data: {
      email: def.email,
      name: def.name,
      handle: def.handle,
      bio: def.bio ?? null,
      avatarUrl: AVATARS[def.avatarIdx ?? idx % AVATARS.length],
      coverUrl: pick(COVERS, idx),
      location: def.city ?? 'Accra',
      lat,
      lng,
      interests: JSON.stringify(def.interests ?? []),
      passwordHash,
      role: def.role,
      status: def.status ?? 'active',
      twinBalance: def.twinBalance ?? 0,
      tokenCurrency: 'tUSD',
      isOnboarded: def.isOnboarded ?? true,
      walletAddress: randomAddress(),
      emailVerified: def.role === 'SUPER_ADMIN' || def.role === 'ADMIN' ? addDays(-120) : addDays(-60),
      lastLoginAt: addDays(-1),
    },
  })

  // Wallet (tUSD) — balance matches twinBalance
  await db.wallet.create({
    data: {
      userId: user.id,
      currency: 'tUSD',
      balance: def.twinBalance ?? 0,
      providerAddress: user.walletAddress,
    },
  })

  // Account — credentials provider row
  await db.account.create({
    data: {
      userId: user.id,
      provider: 'credentials',
      providerAccountId: user.id,
    },
  })

  // Notification preference defaults
  await db.notificationPreference.create({
    data: { userId: user.id },
  })

  return user
}

// Standard 6 verification badges — used for Alex and discovery owners
async function createVerifications(
  userId: string,
  opts: {
    stdVerified?: boolean
    height?: string | null
    weightStatus?: 'verified' | 'pending' | 'expired'
    photo?: boolean
    video?: 'verified' | 'expired' | null
    appearance?: string | null
  } = {},
) {
  const v = {
    std: opts.stdVerified !== false,
    height: opts.height ?? `${170 + Math.floor(Math.random() * 18)}cm`,
    weightStatus: opts.weightStatus ?? 'verified',
    photo: opts.photo !== false,
    video: opts.video ?? null,
    appearance: opts.appearance ?? `${(7 + Math.random() * 2.5).toFixed(1)} / 10`,
  }
  const rows: Array<{ category: string; status: string; value: string | null; provider: string | null; issuedAt?: Date; expiresAt?: Date }> = [
    { category: 'std', status: v.std ? 'verified' : 'pending', value: v.std ? 'Clear' : null, provider: 'LabCorp', issuedAt: addDays(-90), expiresAt: addDays(275) },
    { category: 'height', status: 'verified', value: v.height, provider: 'Coterie Agent', issuedAt: addDays(-60) },
    { category: 'weight', status: v.weightStatus, value: v.weightStatus === 'verified' ? `${60 + Math.floor(Math.random() * 25)}kg` : null, provider: 'Coterie Agent', issuedAt: v.weightStatus === 'verified' ? addDays(-60) : undefined },
    { category: 'photography', status: v.photo ? 'verified' : 'pending', value: v.photo ? 'Pro Set' : null, provider: 'Studio Lumière', issuedAt: v.photo ? addDays(-45) : undefined },
    { category: 'video', status: v.video ?? 'pending', value: v.video ? 'Profile Video' : null, provider: v.video ? 'Studio Lumière' : null, issuedAt: v.video === 'expired' ? addDays(-400) : v.video === 'verified' ? addDays(-120) : undefined, expiresAt: v.video === 'expired' ? addDays(-35) : v.video === 'verified' ? addDays(245) : undefined },
    { category: 'appearance', status: v.appearance ? 'verified' : 'pending', value: v.appearance, provider: 'Coterie Agent', issuedAt: addDays(-30) },
  ]
  for (const r of rows) {
    await db.verificationBadge.create({
      data: {
        userId,
        category: r.category,
        status: r.status,
        value: r.value,
        provider: r.provider,
        issuedAt: r.issuedAt ?? null,
        expiresAt: r.expiresAt ?? null,
      },
    })
  }
}

async function createProfile(
  ownerId: string,
  opts: {
    tagline: string
    description: string
    city: string
    lat: number
    lng: number
    monthly: number
    yearly: number
    maxPartners?: number
    activePartners?: number
    minDuration?: string
    haggling?: boolean
    exclusivity?: boolean
    ratingAvg?: number
    ratingCount?: number
    responseRate?: number
  },
) {
  return db.profile.create({
    data: {
      ownerId,
      tagline: opts.tagline,
      description: opts.description,
      city: opts.city,
      lat: opts.lat,
      lng: opts.lng,
      monthlyPrice: opts.monthly,
      yearlyPrice: opts.yearly,
      maxPartners: opts.maxPartners ?? 20,
      activePartners: opts.activePartners ?? 0,
      minDuration: opts.minDuration ?? 'monthly',
      hagglingEnabled: opts.haggling ?? true,
      exclusivityOpen: opts.exclusivity ?? true,
      ratingAvg: opts.ratingAvg ?? 0,
      ratingCount: opts.ratingCount ?? 0,
      responseRate: opts.responseRate ?? 0.9,
    },
  })
}

// Revenue split snapshot (defaults: 10/60/15/15)
function splitCycle(gross: number) {
  return {
    gross,
    platformFee: Math.round(gross * 0.1 * 100) / 100,
    upkeepAmount: Math.round(gross * 0.6 * 100) / 100,
    reserveAmount: Math.round(gross * 0.15 * 100) / 100,
    escrowAmount: Math.round(gross * 0.15 * 100) / 100,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  // ─── L12 — Revenue Activation: subscription plans + platform fees ─────────
  // Always run (idempotent upserts) — even when the user seed is skipped.
  console.log('▶ Subscription plans + platform fees…')
  const PLANS = [
    {
      name: 'free',
      displayName: 'Free',
      description: 'For individuals exploring Coterie.',
      priceMonthly: 0,
      priceYearly: 0,
      features: JSON.stringify({
        discovery: true,
        applications: true,
        partnerships: true,
        apiAccess: false,
        analytics: false,
        aiAgents: false,
        higherLimits: false,
        prioritySupport: false,
      }),
      limits: JSON.stringify({
        maxPartnerships: 3,
        maxApiCalls: 0,
        maxUsers: 1,
        maxWebhooks: 0,
      }),
    },
    {
      name: 'starter',
      displayName: 'Starter',
      description: 'For verified individuals ready to grow.',
      priceMonthly: 9,
      priceYearly: 90,
      features: JSON.stringify({
        discovery: true,
        applications: true,
        partnerships: true,
        apiAccess: true,
        analytics: true,
        aiAgents: false,
        higherLimits: false,
        prioritySupport: false,
      }),
      limits: JSON.stringify({
        maxPartnerships: 25,
        maxApiCalls: 10_000,
        maxUsers: 1,
        maxWebhooks: 3,
      }),
    },
    {
      name: 'business',
      displayName: 'Business',
      description: 'For merchants and growing teams.',
      priceMonthly: 49,
      priceYearly: 490,
      features: JSON.stringify({
        discovery: true,
        applications: true,
        partnerships: true,
        apiAccess: true,
        analytics: true,
        aiAgents: true,
        higherLimits: true,
        prioritySupport: true,
      }),
      limits: JSON.stringify({
        maxPartnerships: 250,
        maxApiCalls: 250_000,
        maxUsers: 10,
        maxWebhooks: 25,
      }),
    },
    {
      name: 'enterprise',
      displayName: 'Enterprise',
      description: 'For platforms and large merchants.',
      priceMonthly: 199,
      priceYearly: 1990,
      features: JSON.stringify({
        discovery: true,
        applications: true,
        partnerships: true,
        apiAccess: true,
        analytics: true,
        aiAgents: true,
        higherLimits: true,
        prioritySupport: true,
        whiteLabel: true,
      }),
      limits: JSON.stringify({
        maxPartnerships: 10_000,
        maxApiCalls: 5_000_000,
        maxUsers: 1_000,
        maxWebhooks: 500,
      }),
    },
  ]
  for (const p of PLANS) {
    await db.subscriptionPlan.upsert({
      where: { name: p.name },
      update: {
        displayName: p.displayName,
        description: p.description,
        priceMonthly: p.priceMonthly,
        priceYearly: p.priceYearly,
        features: p.features,
        limits: p.limits,
        active: true,
      },
      create: p,
    })
  }

  const FEES = [
    { feeType: 'payment', ratePct: 1.0, flatFee: 0, minFee: 0, maxFee: null },
    { feeType: 'withdrawal', ratePct: 0.5, flatFee: 0, minFee: 0, maxFee: null },
    { feeType: 'merchant_settlement', ratePct: 2.5, flatFee: 0, minFee: 0, maxFee: null },
    { feeType: 'subscription', ratePct: 0, flatFee: 0, minFee: 0, maxFee: null },
  ]
  for (const f of FEES) {
    await db.platformFee.upsert({
      where: { feeType: f.feeType },
      update: {
        ratePct: f.ratePct,
        flatFee: f.flatFee,
        minFee: f.minFee,
        maxFee: f.maxFee,
        active: true,
      },
      create: f,
    })
  }

  const existing = await db.user.count()
  if (existing > 0) {
    console.log(`\nSeed skipped — ${existing} users already exist. Reset the DB to re-seed.`)
    return
  }

  console.log('▶ Seeding permissions…')
  await seedPermissions()

  console.log('▶ AppConfig + RatingConfig + FeatureFlags…')
  await db.appConfig.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
  })
  await db.ratingConfig.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
  })
  const flags = [
    { key: 'meeting_verification', description: 'Cryptographic meeting proof verification', enabled: true, rolloutPct: 100 },
    { key: 'lotteries', description: 'Community-funded lottery for profile subscriptions', enabled: true, rolloutPct: 100 },
    { key: 'swaps', description: 'Subscriber & owner swap market', enabled: true, rolloutPct: 100 },
    { key: 'magic_links', description: 'Email magic-link sign-in', enabled: true, rolloutPct: 100 },
    { key: 'oauth_google', description: 'Google OAuth sign-in', enabled: !!process.env.GOOGLE_CLIENT_ID, rolloutPct: 0 },
    { key: 'oauth_apple', description: 'Apple OAuth sign-in', enabled: !!process.env.APPLE_CLIENT_ID, rolloutPct: 0 },
    { key: 'oauth_github', description: 'GitHub OAuth sign-in', enabled: !!process.env.GITHUB_CLIENT_ID, rolloutPct: 0 },
  ]
  for (const f of flags) {
    await db.featureFlag.create({ data: f })
  }

  console.log('▶ Hashing demo password…')
  const passwordHash = await hashPassword(DEMO_PASSWORD)

  // ─── Per-role demo accounts ────────────────────────────────────────────────
  console.log(`▶ Creating ${DEMO_DEFS.length} role-based demo accounts…`)
  const accounts: Record<string, { id: string; name: string; email: string; role: Role; handle: string }> = {}
  for (let i = 0; i < DEMO_DEFS.length; i++) {
    const def = DEMO_DEFS[i]
    const u = await createDemoUser(def, passwordHash, i)
    accounts[def.handle] = { id: u.id, name: u.name, email: u.email, role: u.role, handle: u.handle }
    if (def.role === 'VERIFICATION_AGENT') {
      await db.verificationAgent.create({
        data: {
          userId: u.id,
          regions: JSON.stringify(['Greater Accra', 'Ashanti']),
          categories: JSON.stringify(['height', 'weight', 'appearance']),
          active: true,
          ratingAvg: 4.9,
        },
      })
    }
  }

  const alexId = accounts.alexhart.id
  const liamId = accounts.liam_bennett.id
  const nadiaId = accounts.nadia_haddad.id

  // ─── Alex Hart — primary profile + verifications ───────────────────────────
  console.log('▶ Alex Hart profile + verifications…')
  await createVerifications(alexId, {
    stdVerified: true,
    height: '182cm',
    weightStatus: 'pending',
    photo: true,
    video: 'expired',
    appearance: '8.7 / 10',
  })
  const alexProfile = await createProfile(alexId, {
    tagline: 'Private art curation & evenings worth remembering',
    description:
      'A curated circle for those who appreciate nuance. I host intimate gatherings, share access to private collections, and offer genuine companionship rooted in shared taste. Discretion is non-negotiable.',
    city: 'Accra',
    lat: 5.6037,
    lng: -0.187,
    monthly: 240,
    yearly: 2400,
    maxPartners: 12,
    activePartners: 4,
    minDuration: 'monthly',
    haggling: true,
    exclusivity: true,
    ratingAvg: 4.7,
    ratingCount: 18,
    responseRate: 0.94,
  })

  // ─── Discovery profile owners ──────────────────────────────────────────────
  console.log(`▶ Creating ${DISCOVERY_DEFS.length} discovery profile owners…`)
  const discoveryProfiles: Array<{ ownerId: string; profileId: string; name: string; handle: string }> = []
  for (let i = 0; i < DISCOVERY_DEFS.length; i++) {
    const def = DISCOVERY_DEFS[i]
    const u = await createDemoUser(def, passwordHash, DEMO_DEFS.length + i)
    accounts[def.handle] = { id: u.id, name: u.name, email: u.email, role: u.role, handle: u.handle }

    // Verifications (varied)
    await createVerifications(u.id, {
      stdVerified: i % 5 !== 4, // most have std
      height: `${160 + Math.floor(Math.random() * 25)}cm`,
      weightStatus: i % 3 === 2 ? 'pending' : 'verified',
      photo: i % 4 !== 3,
      video: i % 4 === 1 ? 'verified' : i % 4 === 3 ? 'expired' : null,
      appearance: `${(7 + Math.random() * 2.5).toFixed(1)} / 10`,
    })

    const monthly = [120, 180, 240, 300, 360, 420, 500][i % 7]
    const yearly = monthly * 10
    const maxPartners = [10, 15, 20, 25][i % 4]
    const activePartners = Math.min(maxPartners, Math.floor(Math.random() * 12))
    const ratingAvg = Math.round((3.6 + Math.random() * 1.4) * 10) / 10
    const ratingCount = Math.floor(Math.random() * 40) + 3
    const responseRate = Math.round((0.7 + Math.random() * 0.29) * 100) / 100

    const p = await createProfile(u.id, {
      tagline: [
        'Quiet luxury, loud ideas',
        'Adventure with a side of ceremony',
        'Where curiosity meets commitment',
        'Sunday slow, weekday sharp',
        'Stories over small talk',
        'Collecting moments, not things',
        'The plan is no plan',
        'Earnest, exacting, on time',
        'Slow mornings, sharp evenings',
        'Curated by curiosity',
      ][i % 10],
      description: `${def.name.split(' ')[0]} offers a partnership grounded in ${(def.interests ?? ['Art']).slice(0, 2).join(' & ')}. Reliable, authentic, attentive to detail.`,
      city: def.city ?? 'Accra',
      lat: u.lat!,
      lng: u.lng!,
      monthly,
      yearly,
      maxPartners,
      activePartners,
      minDuration: i % 3 === 0 ? 'yearly' : 'monthly',
      haggling: i % 2 === 0,
      exclusivity: i % 3 !== 0,
      ratingAvg,
      ratingCount,
      responseRate,
    })
    discoveryProfiles.push({ ownerId: u.id, profileId: p.id, name: u.name, handle: u.handle })
  }

  // ─── Applications ──────────────────────────────────────────────────────────
  console.log('▶ Applications (incoming to Alex + outgoing from Alex)…')
  const amara = discoveryProfiles[0]
  const sofia = discoveryProfiles[1]
  const kenji = discoveryProfiles[2]
  const zara = discoveryProfiles[3]
  const mateo = discoveryProfiles[4]
  const elena = discoveryProfiles[5]
  const daniel = discoveryProfiles[6]
  const yuki = discoveryProfiles[7]
  const yara = discoveryProfiles[8]
  const tobi = discoveryProfiles[9]

  // Incoming to Alex's profile — pending / countered / accepted
  await db.application.create({
    data: {
      profileId: alexProfile.id,
      applicantId: amara.ownerId,
      state: 'submitted',
      duration: 'monthly',
      slotsRequested: 1,
      exclusiveAll: false,
      offeredPrice: null,
      message: 'I loved your approach to slow gatherings. Would love to join.',
      submittedAt: addDays(-2),
      expiresAt: addDays(12),
    },
  })
  const counteredApp = await db.application.create({
    data: {
      profileId: alexProfile.id,
      applicantId: kenji.ownerId,
      state: 'negotiating',
      duration: 'monthly',
      slotsRequested: 1,
      exclusiveAll: false,
      offeredPrice: 200,
      message: 'On a tighter budget — open to a reduced tier?',
      submittedAt: addDays(-4),
      expiresAt: addDays(10),
      counters: {
        create: { amount: 220, awardedSlots: 1, note: 'Best I can do for monthly.', by: 'owner' },
      },
    },
  })
  // Accepted application → becomes a partnership (created below)
  const acceptedApp = await db.application.create({
    data: {
      profileId: alexProfile.id,
      applicantId: liamId,
      state: 'accepted',
      duration: 'monthly',
      slotsRequested: 1,
      exclusiveAll: false,
      offeredPrice: null,
      message: 'First time here. Excited to connect.',
      awardedSlots: 1,
      submittedAt: addDays(-8),
      decidedAt: addDays(-8),
      expiresAt: addDays(22),
    },
  })

  // Outgoing from Alex
  await db.application.create({
    data: {
      profileId: sofia.profileId,
      applicantId: alexId,
      state: 'submitted',
      duration: 'monthly',
      slotsRequested: 1,
      exclusiveAll: false,
      offeredPrice: 160,
      message: 'Genuinely drawn to your travel stories. Hoping for a spot.',
      submittedAt: addDays(-3),
      expiresAt: addDays(11),
    },
  })
  await db.application.create({
    data: {
      profileId: mateo.profileId,
      applicantId: alexId,
      state: 'negotiating',
      duration: 'yearly',
      slotsRequested: 1,
      exclusiveAll: true,
      offeredPrice: 1700,
      message: 'Interested in exclusive yearly access.',
      submittedAt: addDays(-6),
      expiresAt: addDays(8),
      counters: {
        create: { amount: 1900, awardedSlots: 1, note: 'Yearly exclusive is 1900.', by: 'owner' },
      },
    },
  })

  // ─── Partnerships + MonthlyCycles + PaymentSchedule ────────────────────────
  console.log('▶ Partnerships + MonthlyCycles + PaymentSchedule…')
  // Partnership 1: Alex subscribes to Sofia (monthly)
  const p1 = await db.partnership.create({
    data: {
      profileId: sofia.profileId,
      ownerId: sofia.ownerId,
      holderId: alexId,
      applicationId: null,
      state: 'active',
      duration: 'monthly',
      slots: 1,
      pricePerCycle: 240,
      startDate: addDays(-12),
      endDate: addDays(18),
      active: true,
      meetingsThisMonth: 1,
    },
  })
  // Partnership 2: Alex subscribes to Mateo (yearly)
  const p2 = await db.partnership.create({
    data: {
      profileId: mateo.profileId,
      ownerId: mateo.ownerId,
      holderId: alexId,
      state: 'active',
      duration: 'yearly',
      slots: 1,
      pricePerCycle: 2400,
      startDate: addDays(-45),
      endDate: addDays(320),
      active: true,
      meetingsThisMonth: 0,
      ratingGiven: 5,
    },
  })
  // Partnership 3: Liam subscribes to Alex (monthly) — came from acceptedApp
  const p3 = await db.partnership.create({
    data: {
      profileId: alexProfile.id,
      ownerId: alexId,
      holderId: liamId,
      applicationId: acceptedApp.id,
      state: 'active',
      duration: 'monthly',
      slots: 1,
      pricePerCycle: 240,
      startDate: addDays(-8),
      endDate: addDays(22),
      active: true,
      meetingsThisMonth: 1,
    },
  })
  // Update acceptedApp with partnership link
  // (the Partnership row already carries applicationId; the 1:1 link is established)

  // MonthlyCycles for p1 (one paid, one scheduled)
  const p1Split = splitCycle(240)
  await db.monthlyCycle.create({
    data: {
      partnershipId: p1.id,
      cycleNumber: 1,
      periodStart: addDays(-12),
      periodEnd: addDays(18),
      state: 'paid',
      grossAmount: p1Split.gross,
      platformFee: p1Split.platformFee,
      upkeepAmount: p1Split.upkeepAmount,
      reserveAmount: p1Split.reserveAmount,
      escrowAmount: p1Split.escrowAmount,
      payoutReleased: p1Split.upkeepAmount,
      ratingAverage: 4.6,
      meetingVerifiedAt: addDays(-6),
      processedAt: addDays(-10),
    },
  })
  await db.monthlyCycle.create({
    data: {
      partnershipId: p1.id,
      cycleNumber: 2,
      periodStart: addDays(18),
      periodEnd: addDays(48),
      state: 'scheduled',
      grossAmount: p1Split.gross,
      platformFee: p1Split.platformFee,
      upkeepAmount: p1Split.upkeepAmount,
      reserveAmount: p1Split.reserveAmount,
      escrowAmount: p1Split.escrowAmount,
    },
  })
  // Schedule for p1 cycle 2
  await db.paymentSchedule.create({
    data: {
      partnershipId: p1.id,
      scheduledFor: addDays(18),
      amount: 240,
      currency: 'tUSD',
      status: 'scheduled',
    },
  })

  // Cycle for p2 (yearly — single cycle, paid)
  const p2Split = splitCycle(2400)
  await db.monthlyCycle.create({
    data: {
      partnershipId: p2.id,
      cycleNumber: 1,
      periodStart: addDays(-45),
      periodEnd: addDays(320),
      state: 'paid',
      grossAmount: p2Split.gross,
      platformFee: p2Split.platformFee,
      upkeepAmount: p2Split.upkeepAmount,
      reserveAmount: p2Split.reserveAmount,
      escrowAmount: p2Split.escrowAmount,
      payoutReleased: p2Split.upkeepAmount,
      processedAt: addDays(-44),
    },
  })

  // Cycle for p3 — scheduled
  const p3Split = splitCycle(240)
  await db.monthlyCycle.create({
    data: {
      partnershipId: p3.id,
      cycleNumber: 1,
      periodStart: addDays(-8),
      periodEnd: addDays(22),
      state: 'scheduled',
      grossAmount: p3Split.gross,
      platformFee: p3Split.platformFee,
      upkeepAmount: p3Split.upkeepAmount,
      reserveAmount: p3Split.reserveAmount,
      escrowAmount: p3Split.escrowAmount,
    },
  })

  // ─── Wallet transactions + ledger entries for Alex ─────────────────────────
  console.log('▶ Wallet transactions + ledger entries for Alex…')
  const alexWallet = await db.wallet.findFirst({ where: { userId: alexId, currency: 'tUSD' } })
  if (alexWallet) {
    type Tx = { type: string; amount: number; description: string; intentId: string; blockchainHash?: string; createdAt: Date; refType: string; memo: string }
    const txs: Tx[] = [
      { type: 'deposit', amount: 2000, description: 'Stripe deposit', intentId: 'int_seed_001', blockchainHash: 'h_' + sha256('dep1').slice(0, 32), createdAt: addDays(-50), refType: 'deposit', memo: 'Stripe deposit' },
      { type: 'subscription', amount: -240, description: `Subscription → Sofia Marchetti`, intentId: 'int_seed_002', createdAt: addDays(-12), refType: 'subscription', memo: 'p1 cycle 1' },
      { type: 'upkeep', amount: 144, description: 'Incoming upkeep (Liam Bennett)', intentId: 'int_seed_003', createdAt: addDays(-8), refType: 'upkeep', memo: 'p3 cycle 1 (60% of 240)' },
      { type: 'subscription', amount: -2400, description: 'Yearly subscription → Mateo Rivera', intentId: 'int_seed_004', createdAt: addDays(-45), refType: 'subscription', memo: 'p2 yearly' },
      { type: 'payout', amount: 144, description: 'Upkeep payout (Sofia cycle 1)', intentId: 'int_seed_005', createdAt: addDays(-10), refType: 'payout', memo: 'p1 cycle 1 payout' },
      { type: 'deposit', amount: 3000, description: 'Mobile Money (MTN)', intentId: 'int_seed_006', blockchainHash: 'h_' + sha256('dep2').slice(0, 32), createdAt: addDays(-30), refType: 'deposit', memo: 'MTN MoMo deposit' },
      { type: 'payout', amount: 1296, description: 'Upkeep payout (Liam yearly)', intentId: 'int_seed_007', createdAt: addDays(-44), refType: 'payout', memo: 'p2 cycle 1 payout' },
      { type: 'fee', amount: -24, description: 'Platform fee (Sofia cycle 1)', intentId: 'int_seed_008', createdAt: addDays(-10), refType: 'fee', memo: '10% platform fee' },
    ]
    let balance = 0
    for (const t of txs) {
      balance = Math.round((balance + t.amount) * 100) / 100
      const wt = await db.walletTransaction.create({
        data: {
          userId: alexId,
          walletId: alexWallet.id,
          type: t.type,
          amount: t.amount,
          currency: 'tUSD',
          status: 'completed',
          description: t.description,
          intentId: t.intentId,
          blockchainHash: t.blockchainHash ?? null,
          createdAt: t.createdAt,
        },
      })
      await db.ledgerEntry.create({
        data: {
          walletId: alexWallet.id,
          entryType: t.amount >= 0 ? 'credit' : 'debit',
          amount: Math.abs(t.amount),
          currency: 'tUSD',
          refType: t.refType,
          refId: wt.id,
          intentId: t.intentId,
          balanceAfter: balance,
          memo: t.memo,
          createdAt: t.createdAt,
        },
      })
    }
  }

  // ─── Meetings ──────────────────────────────────────────────────────────────
  console.log('▶ Meetings (1 verified, 1 pending)…')
  const verifiedProofPayload = `${p1.id}|${alexId}|${sofia.ownerId}|${addDays(-6).getTime()}`
  await db.meeting.create({
    data: {
      partnershipId: p1.id,
      cycleId: null,
      initiatorId: alexId,
      receiverId: sofia.ownerId,
      state: 'verified',
      distanceM: 0.7,
      durationSec: 215,
      signature: signProof(verifiedProofPayload, process.env.NEXTAUTH_SECRET || 'coterie-dev-secret-change-me'),
      proofHash: sha256(verifiedProofPayload),
      deviceIdInitiator: 'dev_alex_web',
      deviceIdReceiver: 'dev_sofia_ios',
      gpsInitiator: { lat: 5.6037, lng: -0.187, acc: 4 },
      gpsReceiver: { lat: 5.6038, lng: -0.1872, acc: 5 },
      bleRssi: -52,
      fraudFlags: '[]',
      verifiedAt: addDays(-6),
      expiresAt: addDays(18),
      syncedAt: addDays(-6),
    },
  })
  await db.meetingAuditLog.create({
    data: {
      meetingId: (await db.meeting.findFirst({ where: { partnershipId: p1.id } }))!.id,
      event: 'verified',
      detail: JSON.stringify({ distanceM: 0.7, durationSec: 215, proofHash: sha256(verifiedProofPayload).slice(0, 16) }),
      createdAt: addDays(-6),
    },
  })
  await db.meeting.create({
    data: {
      partnershipId: p2.id,
      cycleId: null,
      initiatorId: alexId,
      receiverId: mateo.ownerId,
      state: 'pending',
      expiresAt: addDays(1),
      createdAt: addDays(-1),
    },
  })

  // ─── Swaps ─────────────────────────────────────────────────────────────────
  console.log('▶ Swaps (1 pending, 1 accepted)…')
  await db.swap.create({
    data: {
      market: 'subscriber',
      mode: 'temporary',
      requesterId: liamId,
      offererId: alexId,
      offerProfileId: sofia.profileId,
      requestProfileId: alexProfile.id,
      partnershipId: p3.id,
      state: 'pending',
      effectiveAt: addDays(22),
    },
  })
  await db.swap.create({
    data: {
      market: 'owner',
      mode: 'permanent',
      requesterId: alexId,
      offererId: zara.ownerId,
      requestProfileId: alexProfile.id,
      offerProfileId: zara.profileId,
      state: 'accepted',
      effectiveAt: addDays(5),
    },
  })

  // ─── Lotteries ─────────────────────────────────────────────────────────────
  console.log('▶ Lotteries (1 open, 1 completed) + ticket for Alex…')
  const openLot = await db.lottery.create({
    data: {
      creatorId: amara.ownerId,
      targetProfileId: sofia.profileId,
      title: 'Send 5 friends to Sofia for a year',
      description: 'Fundraising lottery to gift five yearly subscriptions to Sofia Marchetti’s circle. Every ticket brings someone closer to a verified, long-term partnership.',
      ticketPrice: 25,
      maxTickets: 480,
      ticketsSold: 312,
      targetDuration: 'yearly',
      targetSlots: 5,
      state: 'open',
      drawAt: addDays(9),
    },
  })
  await db.lotteryTicket.create({
    data: { lotteryId: openLot.id, userId: alexId, quantity: 4 },
  })
  const closedLot = await db.lottery.create({
    data: {
      creatorId: kenji.ownerId,
      targetProfileId: kenji.profileId,
      title: 'Monthly membership giveaway x10',
      description: 'Ten monthly subscriptions up for grabs. Community-funded, community-won.',
      ticketPrice: 10,
      maxTickets: 600,
      ticketsSold: 600,
      targetDuration: 'monthly',
      targetSlots: 10,
      state: 'completed',
      drawAt: addDays(-3),
      winnerId: alexId,
    },
  })
  await db.lotteryTicket.create({
    data: { lotteryId: closedLot.id, userId: alexId, quantity: 2 },
  })

  // ─── Conversation + messages ───────────────────────────────────────────────
  console.log('▶ Conversation + messages (Alex ↔ Sofia)…')
  const conv = await db.conversation.create({
    data: {
      userAId: alexId,
      userBId: sofia.ownerId,
      partnershipId: p1.id,
      encrypted: true,
    },
  })
  await db.message.createMany({
    data: [
      { conversationId: conv.id, senderId: sofia.ownerId, body: 'Looking forward to this month’s gathering. The gallery opens at 7.', kind: 'text', deliveredAt: addDays(-6), readAt: addDays(-6), createdAt: addDays(-6) },
      { conversationId: conv.id, senderId: alexId, body: 'Wouldn’t miss it. I’ll bring the catalogue.', kind: 'text', deliveredAt: addDays(-6), readAt: addDays(-6), createdAt: addDays(-6) },
      { conversationId: conv.id, senderId: sofia.ownerId, body: 'Perfect. Discretion as always.', kind: 'text', deliveredAt: addDays(-5), readAt: addDays(-5), createdAt: addDays(-5) },
      { conversationId: conv.id, senderId: alexId, body: 'Already confirmed with the doorman. See you at 7 sharp.', kind: 'text', deliveredAt: addDays(-1), createdAt: addDays(-1) },
    ],
  })

  // ─── Notifications ─────────────────────────────────────────────────────────
  console.log('▶ Notifications for Alex…')
  await db.notification.createMany({
    data: [
      {
        userId: alexId,
        channel: 'in_app',
        type: 'application_submitted',
        title: 'New application',
        body: 'Amara Okafor applied to your profile.',
        data: JSON.stringify({ applicationId: counteredApp.id }),
        state: 'sent',
        sentAt: addDays(-2),
        createdAt: addDays(-2),
      },
      {
        userId: alexId,
        channel: 'in_app',
        type: 'meeting_verified',
        title: 'Meeting verified',
        body: 'Meeting proof with Sofia Marchetti was verified (distance 0.7m, 3m35s).',
        state: 'sent',
        sentAt: addDays(-6),
        createdAt: addDays(-6),
      },
      {
        userId: alexId,
        channel: 'in_app',
        type: 'payout_released',
        title: 'Payout released',
        body: '144 tUSD upkeep released from Sofia cycle 1.',
        state: 'sent',
        sentAt: addDays(-10),
        createdAt: addDays(-10),
      },
      {
        userId: alexId,
        channel: 'in_app',
        type: 'lottery_won',
        title: 'Lottery won',
        body: 'You won the Kenji monthly giveaway — 1 slot awarded.',
        state: 'pending',
        createdAt: addDays(-3),
      },
      {
        userId: alexId,
        channel: 'in_app',
        type: 'counter_received',
        title: 'Counter-offer received',
        body: 'Mateo Rivera countered your yearly application at 1900 tUSD.',
        readAt: addDays(-5),
        state: 'sent',
        sentAt: addDays(-6),
        createdAt: addDays(-6),
      },
    ],
  })

  // ─── Audit logs ────────────────────────────────────────────────────────────
  console.log('▶ Audit log entries…')
  await db.auditLog.createMany({
    data: [
      {
        actorId: alexId,
        action: 'user.signin',
        entityType: 'User',
        entityId: alexId,
        ip: '127.0.0.1',
        userAgent: 'coterie-seed/1.0',
        outcome: 'success',
        createdAt: addDays(-1),
      },
      {
        actorId: alexId,
        action: 'application.submit',
        entityType: 'Application',
        entityId: (await db.application.findFirst({ where: { applicantId: alexId, profileId: sofia.profileId } }))?.id ?? 'unknown',
        ip: '127.0.0.1',
        userAgent: 'coterie-seed/1.0',
        outcome: 'success',
        createdAt: addDays(-3),
      },
      {
        actorId: alexId,
        action: 'wallet.deposit',
        entityType: 'WalletTransaction',
        entityId: alexWallet?.id ?? 'unknown',
        after: JSON.stringify({ amount: 3000, method: 'momo' }),
        ip: '127.0.0.1',
        userAgent: 'coterie-seed/1.0',
        outcome: 'success',
        createdAt: addDays(-30),
      },
      {
        actorId: alexId,
        action: 'meeting.verify',
        entityType: 'Meeting',
        entityId: (await db.meeting.findFirst({ where: { partnershipId: p1.id } }))?.id ?? 'unknown',
        after: JSON.stringify({ distanceM: 0.7, durationSec: 215 }),
        ip: '127.0.0.1',
        userAgent: 'coterie-seed/1.0',
        outcome: 'success',
        createdAt: addDays(-6),
      },
      {
        actorId: accounts.kwame_admin.id,
        action: 'admin.featureflags.update',
        entityType: 'FeatureFlag',
        entityId: 'meeting_verification',
        before: JSON.stringify({ enabled: false }),
        after: JSON.stringify({ enabled: true }),
        ip: '127.0.0.1',
        userAgent: 'coterie-seed/1.0',
        outcome: 'success',
        createdAt: addDays(-15),
      },
    ],
  })

  // ─── Summary ───────────────────────────────────────────────────────────────
  const allDefs = [...DEMO_DEFS, ...DISCOVERY_DEFS]
  console.log('\n──────────────────────────────────────────────────────────────────')
  console.log('  COTERIE SEED — demo accounts')
  console.log('  (password for every account: ' + DEMO_PASSWORD + ')')
  console.log('──────────────────────────────────────────────────────────────────')
  const rows = allDefs.map((d) => ({
    email: d.email.padEnd(28),
    role: String(d.role).padEnd(18),
    handle: ('@' + d.handle).padEnd(18),
    name: d.name.padEnd(22),
    primary: d.primary ? '★ PRIMARY' : '',
  }))
  for (const r of rows) {
    console.log(`  ${r.email} ${r.role} ${r.handle} ${r.name} ${r.primary}`)
  }
  console.log('──────────────────────────────────────────────────────────────────')
  console.log(`  Users:          ${await db.user.count()}`)
  console.log(`  Profiles:       ${await db.profile.count()}`)
  console.log(`  Applications:   ${await db.application.count()}`)
  console.log(`  Partnerships:   ${await db.partnership.count()}`)
  console.log(`  MonthlyCycles:  ${await db.monthlyCycle.count()}`)
  console.log(`  Wallets:        ${await db.wallet.count()}`)
  console.log(`  WalletTxns:     ${await db.walletTransaction.count()}`)
  console.log(`  LedgerEntries:  ${await db.ledgerEntry.count()}`)
  console.log(`  VerifBadges:    ${await db.verificationBadge.count()}`)
  console.log(`  Meetings:       ${await db.meeting.count()}`)
  console.log(`  Swaps:          ${await db.swap.count()}`)
  console.log(`  Lotteries:      ${await db.lottery.count()}`)
  console.log(`  LotteryTickets: ${await db.lotteryTicket.count()}`)
  console.log(`  Conversations:  ${await db.conversation.count()}`)
  console.log(`  Messages:       ${await db.message.count()}`)
  console.log(`  Notifications:  ${await db.notification.count()}`)
  console.log(`  AuditLogs:      ${await db.auditLog.count()}`)
  console.log(`  FeatureFlags:   ${await db.featureFlag.count()}`)
  console.log('──────────────────────────────────────────────────────────────────\n')
}

main()
  .catch((e) => {
    console.error('Seed failed:', e)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
