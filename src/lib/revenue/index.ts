/**
 * Revenue Activation (L12) — barrel.
 *
 * Re-exports the fee + subscription services for convenient imports:
 *
 *   import { calculateFee, subscribe, getCurrentPlan } from '@/lib/revenue'
 *
 * Server-only.
 */

export type {
  FeeType,
  FeeConfig,
  FeeBreakdown,
  SetFeeConfigInput,
  RecordRevenueEventInput,
} from './fee-service'

export {
  calculateFeeAsync as calculateFee,
  calculateFeeWithConfig,
  applyFee,
  getFeeConfig,
  setFeeConfig,
  recordRevenueEvent,
  listFeeConfigs,
  invalidateFeeCache,
} from './fee-service'

export type {
  SubscriptionPeriod,
  SubscriptionStatus,
  PlanFeatures,
  PlanLimits,
  PlanDTO,
  UserSubscriptionDTO,
  SubscribeInput,
  RevenueDashboard,
} from './subscription-service'

export {
  getPlanByName,
  getPlanById,
  listPlans,
  getCurrentPlan,
  subscribe,
  cancel,
  upgrade,
  downgrade,
  checkFeatureAccess,
  checkLimit,
  expireOverdueSubscriptions,
  getRevenueDashboard,
} from './subscription-service'
