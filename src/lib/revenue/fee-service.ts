/**
 * Fee service (L12 — Revenue Activation).
 *
 * Reads / writes the `PlatformFee` config table and computes fees for any
 * monetary amount. The single source of truth for every platform-fee rate
 * (payment, withdrawal, merchant_settlement, subscription).
 *
 * Server-only. Uses `import { db } from '@/lib/db'` + `import { auditLog } from '@/lib/audit'`.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type FeeType =
  | 'payment'
  | 'withdrawal'
  | 'merchant_settlement'
  | 'subscription'

export interface FeeConfig {
  id: string
  feeType: FeeType
  ratePct: number // percentage, e.g. 1.0 = 1 %
  flatFee: number
  currency: string
  minFee: number
  maxFee: number | null
  active: boolean
  updatedAt: Date
}

export interface FeeBreakdown {
  gross: number
  fee: number
  net: number
  currency: string
  ratePct: number
  flatFee: number
  minFee: number
  maxFee: number | null
  /** True if the min/max cap was applied. */
  capped: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Cache — fee configs change rarely; cache for 60 seconds.
// ─────────────────────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 60_000
const cache = new Map<FeeType, { value: FeeConfig | null; expiresAt: number }>()

export function invalidateFeeCache(): void {
  cache.clear()
}

// ─────────────────────────────────────────────────────────────────────────────
// getFeeConfig — read a single fee config (cached, falls back to defaults).
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULTS: Record<FeeType, Omit<FeeConfig, 'id' | 'updatedAt'>> = {
  payment: {
    feeType: 'payment',
    ratePct: 1.0,
    flatFee: 0,
    currency: 'tUSD',
    minFee: 0,
    maxFee: null,
    active: true,
  },
  withdrawal: {
    feeType: 'withdrawal',
    ratePct: 0.5,
    flatFee: 0,
    currency: 'tUSD',
    minFee: 0,
    maxFee: null,
    active: true,
  },
  merchant_settlement: {
    feeType: 'merchant_settlement',
    ratePct: 2.5,
    flatFee: 0,
    currency: 'tUSD',
    minFee: 0,
    maxFee: null,
    active: true,
  },
  subscription: {
    feeType: 'subscription',
    ratePct: 0,
    flatFee: 0,
    currency: 'tUSD',
    minFee: 0,
    maxFee: null,
    active: true,
  },
}

export async function getFeeConfig(feeType: FeeType): Promise<FeeConfig> {
  const cached = cache.get(feeType)
  if (cached && cached.expiresAt > Date.now() && cached.value) {
    return cached.value
  }
  const row = await db.platformFee.findUnique({ where: { feeType } })
  const value: FeeConfig | null = row
    ? {
        id: row.id,
        feeType: row.feeType as FeeType,
        ratePct: row.ratePct,
        flatFee: row.flatFee,
        currency: row.currency,
        minFee: row.minFee,
        maxFee: row.maxFee,
        active: row.active,
        updatedAt: row.updatedAt,
      }
    : null
  cache.set(feeType, { value, expiresAt: Date.now() + CACHE_TTL_MS })
  if (!value) {
    return { ...DEFAULTS[feeType], id: `default-${feeType}`, updatedAt: new Date(0) }
  }
  return value
}

// ─────────────────────────────────────────────────────────────────────────────
// calculateFee — pure function: amount + config → fee.
// ─────────────────────────────────────────────────────────────────────────────

export function calculateFeeWithConfig(amount: number, config: FeeConfig): number {
  if (amount < 0) throw new Error('amount must be >= 0')
  const percentage = (amount * config.ratePct) / 100
  let fee = percentage + config.flatFee
  if (fee < config.minFee) fee = config.minFee
  if (config.maxFee !== null && fee > config.maxFee) fee = config.maxFee
  return round(fee)
}

export async function calculateFeeAsync(amount: number, feeType: FeeType): Promise<number> {
  const config = await getFeeConfig(feeType)
  return calculateFeeWithConfig(amount, config)
}

// ─────────────────────────────────────────────────────────────────────────────
// applyFee — compute { gross, fee, net } for a given amount + fee type.
// ─────────────────────────────────────────────────────────────────────────────

export async function applyFee(
  amount: number,
  feeType: FeeType,
): Promise<FeeBreakdown> {
  const config = await getFeeConfig(feeType)
  const uncapped = (amount * config.ratePct) / 100 + config.flatFee
  let fee = uncapped
  let capped = false
  if (fee < config.minFee) {
    fee = config.minFee
    capped = true
  }
  if (config.maxFee !== null && fee > config.maxFee) {
    fee = config.maxFee
    capped = true
  }
  fee = round(fee)
  return {
    gross: round(amount),
    fee,
    net: round(amount - fee),
    currency: config.currency,
    ratePct: config.ratePct,
    flatFee: config.flatFee,
    minFee: config.minFee,
    maxFee: config.maxFee,
    capped,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// setFeeConfig — admin-only update of a fee config.
// ─────────────────────────────────────────────────────────────────────────────

export interface SetFeeConfigInput {
  feeType: FeeType
  ratePct: number
  flatFee?: number
  minFee?: number
  maxFee?: number | null
  currency?: string
  active?: boolean
  actorId: string
}

export async function setFeeConfig(input: SetFeeConfigInput): Promise<FeeConfig> {
  if (input.ratePct < 0 || input.ratePct > 100) {
    throw new Error('ratePct must be between 0 and 100')
  }
  if ((input.flatFee ?? 0) < 0) throw new Error('flatFee must be >= 0')
  if ((input.minFee ?? 0) < 0) throw new Error('minFee must be >= 0')
  if (input.maxFee !== undefined && input.maxFee !== null && input.maxFee < 0) {
    throw new Error('maxFee must be >= 0 or null')
  }
  const before = await db.platformFee.findUnique({ where: { feeType: input.feeType } })
  const row = await db.platformFee.upsert({
    where: { feeType: input.feeType },
    update: {
      ratePct: input.ratePct,
      flatFee: input.flatFee ?? before?.flatFee ?? 0,
      minFee: input.minFee ?? before?.minFee ?? 0,
      maxFee: input.maxFee === undefined ? before?.maxFee ?? null : input.maxFee,
      currency: input.currency ?? before?.currency ?? 'tUSD',
      active: input.active ?? before?.active ?? true,
    },
    create: {
      feeType: input.feeType,
      ratePct: input.ratePct,
      flatFee: input.flatFee ?? 0,
      minFee: input.minFee ?? 0,
      maxFee: input.maxFee === undefined ? null : input.maxFee,
      currency: input.currency ?? 'tUSD',
      active: input.active ?? true,
    },
  })
  invalidateFeeCache()
  await auditLog({
    action: 'fee.config.update',
    entityType: 'PlatformFee',
    entityId: row.id,
    actorId: input.actorId,
    before: before
      ? {
          ratePct: before.ratePct,
          flatFee: before.flatFee,
          minFee: before.minFee,
          maxFee: before.maxFee,
          active: before.active,
        }
      : null,
    after: {
      ratePct: row.ratePct,
      flatFee: row.flatFee,
      minFee: row.minFee,
      maxFee: row.maxFee,
      active: row.active,
    },
  })
  return {
    id: row.id,
    feeType: row.feeType as FeeType,
    ratePct: row.ratePct,
    flatFee: row.flatFee,
    currency: row.currency,
    minFee: row.minFee,
    maxFee: row.maxFee,
    active: row.active,
    updatedAt: row.updatedAt,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// recordRevenueEvent — write a row to `RevenueEvent`. Best-effort; never throws.
// ─────────────────────────────────────────────────────────────────────────────

export interface RecordRevenueEventInput {
  userId?: string | null
  merchantId?: string | null
  type: 'payment_fee' | 'withdrawal_fee' | 'subscription' | 'merchant_fee'
  grossAmount: number
  feeAmount: number
  netAmount: number
  currency?: string
  paymentIntentId?: string | null
}

export async function recordRevenueEvent(
  input: RecordRevenueEventInput,
): Promise<void> {
  try {
    await db.revenueEvent.create({
      data: {
        userId: input.userId ?? null,
        merchantId: input.merchantId ?? null,
        type: input.type,
        grossAmount: round(input.grossAmount),
        feeAmount: round(input.feeAmount),
        netAmount: round(input.netAmount),
        currency: input.currency ?? 'tUSD',
        paymentIntentId: input.paymentIntentId ?? null,
      },
    })
  } catch (err) {
    console.error('[recordRevenueEvent] failed:', err)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// listFeeConfigs — admin read of every fee config row.
// ─────────────────────────────────────────────────────────────────────────────

export async function listFeeConfigs(): Promise<FeeConfig[]> {
  const rows = await db.platformFee.findMany({ orderBy: { feeType: 'asc' } })
  return rows.map((r) => ({
    id: r.id,
    feeType: r.feeType as FeeType,
    ratePct: r.ratePct,
    flatFee: r.flatFee,
    currency: r.currency,
    minFee: r.minFee,
    maxFee: r.maxFee,
    active: r.active,
    updatedAt: r.updatedAt,
  }))
}

// ─────────────────────────────────────────────────────────────────────────────
// helpers
// ─────────────────────────────────────────────────────────────────────────────

function round(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
