/**
 * Test data seed helpers — Coterie test suite.
 *
 * Creates the MINIMAL data set every test file needs:
 *   - AppConfig singleton
 *   - Permission catalog (via seedPermissions)
 *   - 3 users: superAdmin, admin (verified), regular user (verified_user)
 *   - 1 profile owned by the admin user (for application/partnership tests)
 *
 * Tests that need more should create their own rows in `beforeEach` /
 * `beforeAll` blocks. Tests MUST NOT depend on the dev seed.
 *
 * Server-only. Vitest globals assumed available.
 */

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/crypto'
import { seedPermissions, invalidatePermissionCache } from '@/lib/auth/permissions'
import type { Role } from '@prisma/client'

export interface SeedResult {
  superAdminId: string
  adminId: string
  verifiedUserId: string
  regularUserId: string
  profileId: string
  appConfigId: string
}

const TEST_PASSWORD = 'test-pass-1234'

/**
 * Idempotently insert the minimal data set required by every test file.
 * Safe to call repeatedly — uses upserts / findFirst-then-create.
 */
export async function seedTestData(): Promise<SeedResult> {
  // 1. Permissions catalog (idempotent — upserts).
  await seedPermissions()
  invalidatePermissionCache()

  // 2. AppConfig singleton.
  const appConfig = await db.appConfig.upsert({
    where: { id: 'singleton' },
    update: {
      platformFeePct: 10,
      upkeepPct: 60,
      reservePct: 15,
      escrowPct: 15,
      paymentProvider: 'mock',
      meetingMinDistanceM: 1.0,
      meetingMinDurationSec: 180,
      meetingProofTtlHours: 24,
      ratingPayoutMap:
        '[{"rating":1,"payout":40},{"rating":2,"payout":50},{"rating":3,"payout":60},{"rating":4,"payout":70},{"rating":5,"payout":80}]',
    },
    create: {
      id: 'singleton',
      platformFeePct: 10,
      upkeepPct: 60,
      reservePct: 15,
      escrowPct: 15,
      paymentProvider: 'mock',
      meetingMinDistanceM: 1.0,
      meetingMinDurationSec: 180,
      meetingProofTtlHours: 24,
    },
  })

  // 3. Users — super_admin, admin, verified_user, regular user.
  const passwordHash = await hashPassword(TEST_PASSWORD)

  const superAdmin = await upsertUser({
    id: 'test-super-admin',
    email: 'superadmin@test.coterie.app',
    name: 'Test Super Admin',
    handle: 'test_super_admin',
    role: 'SUPER_ADMIN',
    passwordHash,
  })

  const admin = await upsertUser({
    id: 'test-admin',
    email: 'admin@test.coterie.app',
    name: 'Test Admin',
    handle: 'test_admin',
    role: 'ADMIN',
    passwordHash,
  })

  const verifiedUser = await upsertUser({
    id: 'test-verified-user',
    email: 'verified@test.coterie.app',
    name: 'Test Verified User',
    handle: 'test_verified_user',
    role: 'VERIFIED_USER',
    passwordHash,
  })

  const regularUser = await upsertUser({
    id: 'test-regular-user',
    email: 'regular@test.coterie.app',
    name: 'Test Regular User',
    handle: 'test_regular_user',
    role: 'USER',
    passwordHash,
  })

  // 4. Profile owned by the admin user — used by partnership / cycle tests.
  const profile = await db.profile.upsert({
    where: { ownerId: admin.id },
    update: {},
    create: {
      ownerId: admin.id,
      tagline: 'Test profile for partnership tests',
      description: 'A test profile owned by the admin user.',
      city: 'Accra',
      lat: 5.6037,
      lng: -0.187,
      monthlyPrice: 100,
      yearlyPrice: 1000,
      maxPartners: 5,
      activePartners: 0,
      active: true,
    },
  })

  return {
    superAdminId: superAdmin.id,
    adminId: admin.id,
    verifiedUserId: verifiedUser.id,
    regularUserId: regularUser.id,
    profileId: profile.id,
    appConfigId: appConfig.id,
  }
}

async function upsertUser(args: {
  id: string
  email: string
  name: string
  handle: string
  role: Role
  passwordHash: string
}) {
  // Try by id first; fall back to email uniqueness.
  const existing = await db.user.findUnique({ where: { id: args.id } })
  if (existing) {
    return db.user.update({
      where: { id: args.id },
      data: {
        email: args.email,
        name: args.name,
        handle: args.handle,
        role: args.role,
        passwordHash: args.passwordHash,
        status: 'active',
      },
    })
  }
  return db.user.create({
    data: {
      id: args.id,
      email: args.email,
      name: args.name,
      handle: args.handle,
      role: args.role,
      passwordHash: args.passwordHash,
      status: 'active',
      isOnboarded: true,
    },
  })
}

/**
 * Delete all rows from every table EXCEPT AppConfig (singleton) — tests
 * rely on the config being present and don't want to recreate it each run.
 *
 * Tables are deleted in dependency order to respect FK constraints even
 * with `PRAGMA foreign_keys=OFF` (extra safety).
 */
export async function cleanDb(): Promise<void> {
  // Disable FK enforcement during bulk delete for speed + safety.
  await db.$executeRawUnsafe('PRAGMA foreign_keys=OFF')

  const tableOrder = [
    // events / audit / saga / idempotency
    'AuditLogRelation',
    'AuditLog',
    'OutboxEvent',
    'Saga',
    'IdempotencyKey',
    'WebhookEvent',
    'BalanceSnapshot',
    'ReconciliationJob',
    // verification
    'VerificationEvidence',
    'VerificationResult',
    'VerificationBadge',
    'VerificationAppointment',
    'VerificationRequest',
    'VerificationProvider',
    'VerificationAgent',
    // meetings
    'MeetingAuditLog',
    'Meeting',
    // ratings
    'Rating',
    'RatingConfig',
    // comms
    'MessageReport',
    'TypingIndicator',
    'Message',
    'Conversation',
    // swaps & lotteries
    'Swap',
    'LotteryTicket',
    'Lottery',
    // wallet / payments
    'WalletAddress',
    'WalletTransaction',
    'LedgerEntry',
    'DepositIntent',
    'WithdrawalIntent',
    'TransferIntent',
    'PaymentIntent',
    'Wallet',
    // ghana saved payment methods (parallel feature)
    'SavedCard',
    'BankAccount',
    'MobileMoneyAccount',
    'PaymentMethodPreference',
    'UserPaymentProfile',
    // partnership domain
    'PaymentSchedule',
    'MonthlyCycle',
    'CounterOffer',
    'Offer',
    'Partnership',
    'Application',
    'Profile',
    // notifications
    'NotificationPreference',
    'Notification',
    // admin / config (preserved AppConfig)
    'FeatureFlag',
    'RecommendationSnapshot',
    'ApiKey',
    'SupportedNetwork',
    // auth
    'RolePermission',
    'Permission',
    'Session',
    'Device',
    'Account',
    'VerificationToken',
    'User',
    // onboarding / MFA (M2–M4)
    'EmailVerificationAttempt',
    'EmailVerificationToken',
    'PasswordResetAttempt',
    'PasswordResetToken',
    'PhoneVerification',
    'MFABackupCode',
    'MFADevice',
    'MFAChallenge',
    // identity & trust (L4)
    'VerificationAttempt',
    'IdentityDocument',
    'IdentityVerification',
    'IdentityVerificationProvider',
    // risk engine (L5)
    'RiskAssessment',
    // merchant / partner platform (L6)
    'MerchantApiKey',
    'MerchantTransaction',
    'MerchantSettlement',
    'MerchantStaff',
    'MerchantProfile',
    'Merchant',
    // Ghana payment methods (L3) — deleted AFTER User because the
    // userId is a soft-FK (plain String, no Prisma relation); order
    // doesn't strictly matter for SQLite with FK enforcement OFF.
    'MobileMoneyAccount',
    'BankAccount',
    'SavedCard',
    'PaymentMethodPreference',
    'UserPaymentProfile',
    // API Marketplace (L7) — children before parents.
    'UsageMetric',
    'WebhookEndpoint',
    'ApiKey',
    'Developer',
    // Revenue Activation (L12).
    'RevenueEvent',
    'UserSubscription',
    'SubscriptionPlan',
    'PlatformFee',
  ]

  for (const table of tableOrder) {
    try {
      await db.$executeRawUnsafe(`DELETE FROM "${table}";`)
    } catch {
      // Table may not exist on a fresh DB — ignore.
    }
  }

  await db.$executeRawUnsafe('PRAGMA foreign_keys=ON')
}

/**
 * Build a mock session object for a user — used to test auth-gated logic
 * without going through NextAuth.
 *
 * Returns the shape `getCurrentUser()` returns.
 */
export function loginAs(userId: string, role: Role = 'USER', status = 'active') {
  return {
    id: userId,
    email: `${userId}@test.coterie.app`,
    name: `Test ${userId}`,
    role,
    status,
  }
}

export const TEST_USER_PASSWORD = TEST_PASSWORD
