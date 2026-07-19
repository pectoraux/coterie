/**
 * @fileoverview THIN RE-EXPORT — the canonical PaySwap error types now live
 * at `src/infrastructure/payments/payswap/errors.ts`. This file is kept so
 * existing imports (`./errors` within the payswap provider folder) continue
 * to resolve without a sweeping rename.
 *
 * New code MUST import from `@/infrastructure/payments/payswap` instead.
 */

export {
  PaySwapApiError,
  PaySwapNotConfiguredError,
  type PaySwapApiErrorOptions,
} from '@/infrastructure/payments/payswap'
