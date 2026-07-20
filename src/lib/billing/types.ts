/**
 * Billing & Subscription Platform (E1) — types.
 *
 * Shared types for the billing service: billing cycle, feature keys,
 * entitlement result, invoice + coupon DTOs.
 *
 * Server-only.
 */

/** Billing cycle for a subscription. */
export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'

/**
 * Feature keys that can be granted by a plan and checked via
 * `checkEntitlement`. Mirrors the keys used in
 * `SubscriptionPlan.features` JSON.
 */
export type Feature =
  | 'ai_agents'
  | 'api_access'
  | 'analytics'
  | 'higher_limits'
  | 'custom_branding'
  | 'sso'

/** Result of an entitlement check. */
export interface EntitlementResult {
  /** The feature being checked. */
  feature: Feature | string
  /** Whether the user is entitled to the feature. */
  entitled: boolean
  /** The user's current plan name (or `null` if free / not subscribed). */
  planName: string | null
  /** Free-text reason — useful for UI messaging. */
  reason?: string
  /** Current usage if the feature is metered, else `null`. */
  currentUsage?: number | null
  /** Usage limit (from the plan), or `null` if unlimited. */
  limit?: number | null
}

/** Metered usage feature keys — what `recordUsage` accepts. */
export type UsageFeature =
  | 'api_calls'
  | 'ai_agents'
  | 'storage'
  | 'partners'
  | 'verifications'

/** Invoice status values. */
export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'void' | 'uncollectible'

/** Coupon type values. */
export type CouponType = 'percentage' | 'fixed'

/** Public coupon representation (safe to return from API routes). */
export interface CouponDTO {
  id: string
  code: string
  type: CouponType
  value: number
  currency: string
  maxRedemptions: number | null
  redeemedCount: number
  validFrom: string
  validUntil: string | null
  active: boolean
  createdAt: string
}

/** Public invoice representation. */
export interface InvoiceDTO {
  id: string
  userId: string
  subscriptionId: string | null
  number: string
  status: InvoiceStatus
  periodStart: string
  periodEnd: string
  subtotal: number
  tax: number
  total: number
  currency: string
  dueDate: string
  paidAt: string | null
  lines: InvoiceLineDTO[]
  createdAt: string
}

export interface InvoiceLineDTO {
  id: string
  invoiceId: string
  description: string
  quantity: number
  unitPrice: number
  amount: number
  createdAt: string
}

/** Result of a coupon validation/apply attempt. */
export interface CouponApplyResult {
  valid: boolean
  coupon: CouponDTO | null
  /** Discount amount (in the coupon's currency) — `0` if invalid. */
  discount: number
  reason?: string
}

/** Trial period representation. */
export interface TrialPeriodDTO {
  id: string
  userId: string
  planId: string
  startedAt: string
  endsAt: string
  convertedAt: string | null
  createdAt: string
}

/** Usage record representation. */
export interface UsageRecordDTO {
  id: string
  userId: string
  feature: UsageFeature | string
  quantity: number
  period: string
  createdAt: string
}

/** Analytics shape returned by `getBillingAnalytics`. */
export interface BillingAnalytics {
  /** Time window covered. */
  from: string
  to: string
  /** Monthly recurring revenue (sum of active monthly + yearly/12). */
  mrr: number
  /** Annual recurring revenue (MRR * 12). */
  arr: number
  /** Total revenue over the window (subscriptions + fees). */
  totalRevenue: number
  /** Active subscription count. */
  activeSubscriptions: number
  /** New subscriptions over the window. */
  newSubscriptions: number
  /** Cancelled subscriptions over the window. */
  churnedSubscriptions: number
  /** Churn rate over the window (0–1). */
  churnRate: number
  /** Pending (unpaid) invoice total. */
  outstandingInvoices: number
  /** Outstanding invoice amount. */
  outstandingAmount: number
  /** Trial conversion rate (0–1) over the window. */
  trialConversionRate: number
  /** Active trials count. */
  activeTrials: number
  /** Revenue by plan name. */
  byPlan: Array<{ planName: string; subscribers: number; mrr: number }>
  /** Recent invoice rows (newest first). */
  recentInvoices: Array<{
    id: string
    number: string
    userId: string
    status: string
    total: number
    currency: string
    createdAt: string
  }>
}
