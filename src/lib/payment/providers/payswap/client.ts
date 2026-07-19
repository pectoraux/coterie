/**
 * @fileoverview THIN RE-EXPORT — the canonical PaySwap client implementation
 * now lives at `src/infrastructure/payments/payswap/`. This file is kept
 * solely so existing imports (`@/lib/payment/providers/payswap/client`,
 * `./client` within the payswap provider folder) continue to resolve
 * without a sweeping rename.
 *
 * New code MUST import from `@/infrastructure/payments/payswap` instead.
 */

export {
  PaySwapClient,
  createPaySwapClient,
  readPaySwapConfig,
  isPaySwapConfigured,
  type PaySwapConfig,
  type PaySwapWalletResult,
  type PaySwapWalletDetail,
  type PaySwapBalanceResult,
  type PaySwapDepositIntentResult,
  type PaySwapDepositIntentDetail,
  type PaySwapConfirmDepositResult,
  type PaySwapWithdrawalResponse,
  type PaySwapTransferResult,
  type PaySwapTransaction,
  type PaySwapTransactionHistoryResult,
  type PaySwapPaymentSessionResult,
  type CreateDepositIntentPayload,
  type CreateWithdrawalPayload,
  type CreateTransferPayload,
  type CreatePaymentSessionPayload,
} from '@/infrastructure/payments/payswap'
