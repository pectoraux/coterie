/**
 * Merchant / Partner Platform (L6) — service layer.
 *
 * Encapsulates all merchant business logic: create / fetch merchant
 * accounts, dashboard aggregation, settlements, staff invites, API-key
 * generation. The API routes in `src/app/api/merchant/*` are thin
 * wrappers over this service.
 *
 * Server-only. Uses `import { db } from '@/lib/db'` and
 * `import { auditLog } from '@/lib/audit'`.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { sha256, randomBytes } from '@/lib/crypto'

const DAY_MS = 24 * 60 * 60 * 1000

export interface CreateMerchantInput {
  userId: string
  businessName: string
  businessType: 'individual' | 'llc' | 'corporation' | 'partnership'
  registrationNumber?: string
  taxId?: string
  country?: string
  settlementCurrency?: string
  feeRate?: number
}

export interface MerchantDTO {
  id: string
  userId: string
  businessName: string
  businessType: string
  registrationNumber: string | null
  taxId: string | null
  country: string
  status: string
  verified: boolean
  settlementCurrency: string
  feeRate: number
  createdAt: string
  updatedAt: string
}

function toDTO(m: {
  id: string
  userId: string
  businessName: string
  businessType: string
  registrationNumber: string | null
  taxId: string | null
  country: string
  status: string
  verified: boolean
  settlementCurrency: string
  feeRate: number
  createdAt: Date
  updatedAt: Date
}): MerchantDTO {
  return {
    id: m.id,
    userId: m.userId,
    businessName: m.businessName,
    businessType: m.businessType,
    registrationNumber: m.registrationNumber,
    taxId: m.taxId,
    country: m.country,
    status: m.status,
    verified: m.verified,
    settlementCurrency: m.settlementCurrency,
    feeRate: m.feeRate,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  }
}

/**
 * Get the current user's merchant account (or null). A user may own at
 * most one merchant account.
 */
export async function getMerchantForUser(userId: string): Promise<MerchantDTO | null> {
  const m = await db.merchant.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  })
  return m ? toDTO(m) : null
}

/**
 * Create a new merchant account for the current user. A user may own
 * at most one merchant account — throws if one already exists.
 */
export async function createMerchant(input: CreateMerchantInput): Promise<MerchantDTO> {
  const existing = await db.merchant.findFirst({
    where: { userId: input.userId },
    select: { id: true },
  })
  if (existing) {
    throw new Error('You already have a merchant account.')
  }

  const m = await db.$transaction(async (tx) => {
    const merchant = await tx.merchant.create({
      data: {
        userId: input.userId,
        businessName: input.businessName,
        businessType: input.businessType,
        registrationNumber: input.registrationNumber ?? null,
        taxId: input.taxId ?? null,
        country: input.country ?? 'GH',
        settlementCurrency: input.settlementCurrency ?? 'tGHS',
        feeRate: input.feeRate ?? 2.5,
        status: 'pending',
      },
    })
    // Owner is automatically staff with role='owner'.
    await tx.merchantStaff.create({
      data: {
        merchantId: merchant.id,
        userId: input.userId,
        role: 'owner',
        joinedAt: new Date(),
      },
    })
    await auditLog({
      action: 'merchant.create',
      entityType: 'Merchant',
      entityId: merchant.id,
      actorId: input.userId,
      after: {
        businessName: merchant.businessName,
        businessType: merchant.businessType,
        country: merchant.country,
      },
      tx,
    })
    return merchant
  })

  return toDTO(m)
}

export interface MerchantDashboard {
  merchant: MerchantDTO
  totals: {
    sales: number
    refunds: number
    fees: number
    pendingSettlements: number
    customerCount: number
    transactionCount: number
  }
  recentTransactions: Array<{
    id: string
    type: string
    amount: number
    currency: string
    status: string
    customerReference: string | null
    createdAt: string
  }>
  pendingSettlements: Array<{
    id: string
    periodStart: string
    periodEnd: string
    grossAmount: number
    feeAmount: number
    netAmount: number
    currency: string
    status: string
  }>
}

/**
 * Return dashboard data for a merchant: total sales / refunds / fees,
 * pending settlements, recent transactions, customer count.
 */
export async function getMerchantDashboard(merchantId: string): Promise<MerchantDashboard> {
  const merchant = await db.merchant.findUnique({ where: { id: merchantId } })
  if (!merchant) throw new Error('Merchant not found.')

  const [salesAgg, refundsAgg, feesAgg, pendingSettlementsAgg, recentTx, pendingSettlements, customerCount, txCount] =
    await Promise.all([
      db.merchantTransaction.aggregate({
        where: { merchantId, type: 'sale', status: 'completed' },
        _sum: { amount: true },
      }),
      db.merchantTransaction.aggregate({
        where: { merchantId, type: 'refund', status: 'completed' },
        _sum: { amount: true },
      }),
      db.merchantTransaction.aggregate({
        where: { merchantId, type: 'fee', status: 'completed' },
        _sum: { amount: true },
      }),
      db.merchantSettlement.aggregate({
        where: { merchantId, status: 'pending' },
        _sum: { netAmount: true },
        _count: { _all: true },
      }),
      db.merchantTransaction.findMany({
        where: { merchantId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      db.merchantSettlement.findMany({
        where: { merchantId, status: 'pending' },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      db.merchantTransaction.findMany({
        where: { merchantId, customerReference: { not: null } },
        distinct: ['customerReference'],
        select: { customerReference: true },
      }),
      db.merchantTransaction.count({ where: { merchantId } }),
    ])

  return {
    merchant: toDTO(merchant),
    totals: {
      sales: salesAgg._sum.amount ?? 0,
      refunds: refundsAgg._sum.amount ?? 0,
      fees: feesAgg._sum.amount ?? 0,
      pendingSettlements: pendingSettlementsAgg._sum.netAmount ?? 0,
      customerCount: customerCount.length,
      transactionCount: txCount,
    },
    recentTransactions: recentTx.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      currency: t.currency,
      status: t.status,
      customerReference: t.customerReference,
      createdAt: t.createdAt.toISOString(),
    })),
    pendingSettlements: pendingSettlements.map((s) => ({
      id: s.id,
      periodStart: s.periodStart.toISOString(),
      periodEnd: s.periodEnd.toISOString(),
      grossAmount: s.grossAmount,
      feeAmount: s.feeAmount,
      netAmount: s.netAmount,
      currency: s.currency,
      status: s.status,
    })),
  }
}

/**
 * List the merchant's settlements (most-recent first).
 */
export async function listMerchantSettlements(
  merchantId: string,
  opts: { limit?: number; status?: string } = {},
): Promise<Array<{
  id: string
  periodStart: string
  periodEnd: string
  grossAmount: number
  feeAmount: number
  netAmount: number
  currency: string
  status: string
  settledAt: string | null
  createdAt: string
}>> {
  const rows = await db.merchantSettlement.findMany({
    where: {
      merchantId,
      ...(opts.status ? { status: opts.status } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
  })
  return rows.map((s) => ({
    id: s.id,
    periodStart: s.periodStart.toISOString(),
    periodEnd: s.periodEnd.toISOString(),
    grossAmount: s.grossAmount,
    feeAmount: s.feeAmount,
    netAmount: s.netAmount,
    currency: s.currency,
    status: s.status,
    settledAt: s.settledAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
  }))
}

/**
 * Request a settlement for the current period. Sums all completed
 * sales + fees since the last settlement (or all-time if none) into a
 * new `MerchantSettlement` row marked `pending`. The actual payout is
 * processed by a separate finance worker.
 *
 * Throws if there are no sales to settle or if a pending settlement
 * already exists for this period.
 */
export async function requestSettlement(
  merchantId: string,
  actorId: string,
): Promise<{
  id: string
  grossAmount: number
  feeAmount: number
  netAmount: number
  currency: string
  status: string
}> {
  const merchant = await db.merchant.findUnique({ where: { id: merchantId } })
  if (!merchant) throw new Error('Merchant not found.')

  // Find the period end of the most recent settlement to use as the
  // start of this new period. If no prior settlement, use the merchant
  // creation date.
  const lastSettlement = await db.merchantSettlement.findFirst({
    where: { merchantId },
    orderBy: { periodEnd: 'desc' },
  })
  const periodStart = lastSettlement?.periodEnd ?? merchant.createdAt
  const periodEnd = new Date()

  // Aggregate sales + fees in the period.
  const [salesAgg, feesAgg, pendingExists] = await Promise.all([
    db.merchantTransaction.aggregate({
      where: {
        merchantId,
        type: 'sale',
        status: 'completed',
        createdAt: { gte: periodStart, lt: periodEnd },
      },
      _sum: { amount: true },
    }),
    db.merchantTransaction.aggregate({
      where: {
        merchantId,
        type: 'fee',
        status: 'completed',
        createdAt: { gte: periodStart, lt: periodEnd },
      },
      _sum: { amount: true },
    }),
    db.merchantSettlement.findFirst({
      where: { merchantId, status: 'pending' },
      select: { id: true },
    }),
  ])

  if (pendingExists) {
    throw new Error('A pending settlement already exists. Wait for it to be processed.')
  }

  const grossAmount = salesAgg._sum.amount ?? 0
  if (grossAmount <= 0) {
    throw new Error('No completed sales to settle in this period.')
  }
  const feeAmount = feesAgg._sum.amount ?? 0
  const netAmount = grossAmount - feeAmount

  const settlement = await db.$transaction(async (tx) => {
    const s = await tx.merchantSettlement.create({
      data: {
        merchantId,
        periodStart,
        periodEnd,
        grossAmount,
        feeAmount,
        netAmount,
        currency: merchant.settlementCurrency,
        status: 'pending',
      },
    })
    await auditLog({
      action: 'merchant.settlement.request',
      entityType: 'MerchantSettlement',
      entityId: s.id,
      actorId,
      after: {
        merchantId,
        grossAmount,
        feeAmount,
        netAmount,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
      },
      tx,
    })
    return s
  })

  return {
    id: settlement.id,
    grossAmount: settlement.grossAmount,
    feeAmount: settlement.feeAmount,
    netAmount: settlement.netAmount,
    currency: settlement.currency,
    status: settlement.status,
  }
}

/**
 * List the merchant's staff members.
 */
export async function listMerchantStaff(merchantId: string): Promise<Array<{
  id: string
  userId: string
  role: string
  invitedAt: string | null
  joinedAt: string
  active: boolean
}>> {
  const rows = await db.merchantStaff.findMany({
    where: { merchantId },
    orderBy: { joinedAt: 'asc' },
  })
  return rows.map((s) => ({
    id: s.id,
    userId: s.userId,
    role: s.role,
    invitedAt: s.invitedAt?.toISOString() ?? null,
    joinedAt: s.joinedAt.toISOString(),
    active: s.active,
  }))
}

/**
 * Invite a staff member to a merchant account. The user must already
 * have a Coterie account — we look them up by email or handle. Throws
 * if the user is already staff.
 */
export async function inviteStaff(params: {
  merchantId: string
  actorId: string
  userId: string
  role?: 'admin' | 'staff' | 'viewer'
}): Promise<{ id: string; role: string; userId: string }> {
  const role = params.role ?? 'staff'
  const row = await db.$transaction(async (tx) => {
    const existing = await tx.merchantStaff.findUnique({
      where: {
        merchantId_userId: { merchantId: params.merchantId, userId: params.userId },
      },
    })
    if (existing) {
      throw new Error('User is already a staff member of this merchant.')
    }
    const s = await tx.merchantStaff.create({
      data: {
        merchantId: params.merchantId,
        userId: params.userId,
        role,
        invitedAt: new Date(),
        joinedAt: new Date(),
        active: true,
      },
    })
    await auditLog({
      action: 'merchant.staff.invite',
      entityType: 'MerchantStaff',
      entityId: s.id,
      actorId: params.actorId,
      after: { merchantId: params.merchantId, userId: params.userId, role },
      tx,
    })
    return s
  })
  return { id: row.id, role: row.role, userId: row.userId }
}

export interface MerchantApiKeyDTO {
  id: string
  label: string
  keyPrefix: string
  scopes: string[]
  lastUsedAt: string | null
  expiresAt: string | null
  revokedAt: string | null
  createdAt: string
}

/**
 * List the merchant's API keys (masked — only the prefix is returned).
 */
export async function listMerchantApiKeys(merchantId: string): Promise<MerchantApiKeyDTO[]> {
  const rows = await db.merchantApiKey.findMany({
    where: { merchantId },
    orderBy: { createdAt: 'desc' },
  })
  return rows.map((k) => ({
    id: k.id,
    label: k.label,
    keyPrefix: k.keyPrefix,
    scopes: safeParseScopes(k.scopes),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    expiresAt: k.expiresAt?.toISOString() ?? null,
    revokedAt: k.revokedAt?.toISOString() ?? null,
    createdAt: k.createdAt.toISOString(),
  }))
}

/**
 * Generate a new API key for the merchant. The full key is returned
 * ONCE — only the hash is persisted. The key format is:
 *   `cot_live_<32-hex-chars>_<8-char-suffix>`
 */
export async function generateMerchantApiKey(params: {
  merchantId: string
  actorId: string
  label: string
  scopes?: string[]
  expiresAt?: Date
}): Promise<{ apiKey: string; keyId: string; keyPrefix: string; label: string; scopes: string[] }> {
  const scopes = params.scopes ?? ['payments:write', 'wallets:read']
  const rawKey = `cot_live_${randomBytes(16).toString('hex')}_${randomBytes(4).toString('hex')}`
  const keyHash = sha256(rawKey)
  const keyPrefix = rawKey.slice(0, 12) // first 12 chars for display

  const row = await db.$transaction(async (tx) => {
    const k = await tx.merchantApiKey.create({
      data: {
        merchantId: params.merchantId,
        label: params.label,
        keyHash,
        keyPrefix,
        scopes: JSON.stringify(scopes),
        expiresAt: params.expiresAt ?? null,
      },
    })
    await auditLog({
      action: 'merchant.apikey.generate',
      entityType: 'MerchantApiKey',
      entityId: k.id,
      actorId: params.actorId,
      after: { merchantId: params.merchantId, label: params.label, scopes, keyPrefix },
      tx,
    })
    return k
  })

  return {
    apiKey: rawKey,
    keyId: row.id,
    keyPrefix,
    label: row.label,
    scopes,
  }
}

/**
 * Revoke an API key by id. The hash is preserved for audit; the
 * `revokedAt` timestamp marks the key as no longer valid.
 */
export async function revokeMerchantApiKey(params: {
  merchantId: string
  keyId: string
  actorId: string
}): Promise<{ ok: true }> {
  await db.$transaction(async (tx) => {
    const before = await tx.merchantApiKey.findUnique({
      where: { id: params.keyId },
    })
    if (!before || before.merchantId !== params.merchantId) {
      throw new Error('API key not found.')
    }
    await tx.merchantApiKey.update({
      where: { id: params.keyId },
      data: { revokedAt: new Date() },
    })
    await auditLog({
      action: 'merchant.apikey.revoke',
      entityType: 'MerchantApiKey',
      entityId: params.keyId,
      actorId: params.actorId,
      before: { label: before.label, keyPrefix: before.keyPrefix },
      after: { revoked: true },
      tx,
    })
  })
  return { ok: true }
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin helpers
// ─────────────────────────────────────────────────────────────────────────────

export async function adminListMerchants(opts: {
  status?: string
  limit?: number
} = {}): Promise<Array<MerchantDTO & { staffCount: number }>> {
  const rows = await db.merchant.findMany({
    where: opts.status ? { status: opts.status } : {},
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
    include: { _count: { select: { staff: true } } },
  })
  return rows.map((m) => ({
    ...toDTO(m),
    staffCount: m._count.staff,
  }))
}

export async function adminUpdateMerchantStatus(params: {
  merchantId: string
  action: 'approve' | 'reject' | 'suspend' | 'reactivate'
  actorId: string
  reason?: string
}): Promise<MerchantDTO> {
  const m = await db.$transaction(async (tx) => {
    const before = await tx.merchant.findUnique({
      where: { id: params.merchantId },
    })
    if (!before) throw new Error('Merchant not found.')

    let newStatus: string
    let newVerified: boolean
    switch (params.action) {
      case 'approve':
        newStatus = 'active'
        newVerified = true
        break
      case 'reject':
        newStatus = 'rejected'
        newVerified = false
        break
      case 'suspend':
        newStatus = 'suspended'
        newVerified = before.verified
        break
      case 'reactivate':
        newStatus = 'active'
        newVerified = before.verified
        break
    }

    const updated = await tx.merchant.update({
      where: { id: params.merchantId },
      data: { status: newStatus, verified: newVerified },
    })
    await auditLog({
      action: `merchant.admin.${params.action}`,
      entityType: 'Merchant',
      entityId: params.merchantId,
      actorId: params.actorId,
      before: { status: before.status, verified: before.verified },
      after: { status: newStatus, verified: newVerified },
      reason: params.reason ?? null,
      tx,
    })
    return updated
  })
  return toDTO(m)
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function safeParseScopes(s: string): string[] {
  try {
    const v = JSON.parse(s)
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

/** Convenience — resolve the merchant id for the current user (or throw). */
export async function requireMerchantForUser(userId: string): Promise<{ id: string; userId: string; status: string }> {
  const m = await db.merchant.findFirst({
    where: { userId },
    select: { id: true, userId: true, status: true },
  })
  if (!m) throw new Error('No merchant account found for this user.')
  return m
}

/** Look up a user by email or handle — used by staff invite. */
export async function findUserByEmailOrHandle(identifier: string): Promise<{ id: string; name: string; email: string } | null> {
  const user = await db.user.findFirst({
    where: {
      OR: [{ email: identifier }, { handle: identifier }],
    },
    select: { id: true, name: true, email: true },
  })
  return user
}

/** Look up the merchant id owning a given API key (by hash). */
export async function findMerchantByApiKey(rawKey: string): Promise<{
  merchantId: string
  keyId: string
  scopes: string[]
  expiresAt: Date | null
  revokedAt: Date | null
} | null> {
  const hash = sha256(rawKey)
  const row = await db.merchantApiKey.findUnique({
    where: { keyHash: hash },
    select: {
      id: true,
      merchantId: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
    },
  })
  if (!row) return null
  return {
    merchantId: row.merchantId,
    keyId: row.id,
    scopes: safeParseScopes(row.scopes),
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  }
}

/** Settle the period duration helpers (exported for tests). */
export const MERCHANT_SETTLEMENT_PERIOD_MS = DAY_MS
