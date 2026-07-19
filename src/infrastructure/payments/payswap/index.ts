/**
 * PaySwap SDK — production integration layer barrel.
 *
 * Public surface:
 *  - `PaySwapClient`, `createPaySwapClient(config?)`, `readPaySwapConfig`,
 *    `isPaySwapConfigured`, `PaySwapConfig` — low-level REST client.
 *  - `wallets`, `payments`, `transfers` — namespaced operation modules
 *    (callers that prefer `wallets.createWallet(client, …)` style).
 *  - `verifySignature`, `parseWebhook`, `handleEvent`, `PaySwapWebhookHandler`
 *    — webhook signature verification + dispatch.
 *  - Error hierarchy: `PaySwapError` + 7 typed subclasses +
 *    `PaySwapNotConfiguredError` + `PaySwapApiError` (back-compat).
 *  - All PaySwap API types (`PaySwapWallet`, `PaySwapPaymentIntent`, …).
 *
 * CRITICAL: this module NEVER mints/burns tokens, NEVER signs blockchain
 * transactions, NEVER touches private keys, NEVER talks to Stellar directly.
 * All blockchain work is delegated to PaySwap via REST + webhooks.
 *
 * Server-only. MUST NOT be imported from client components.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Client + config
// ─────────────────────────────────────────────────────────────────────────────

export {
  PaySwapClient,
  createPaySwapClient,
  readPaySwapConfig,
  isPaySwapConfigured,
  // Back-compat namespace aliases (older callers used `walletsApi` etc.).
  walletsApi,
  paymentsApi,
  transfersApi,
  // Types
  type PaySwapConfig,
  type PaySwapEnvironment,
  type PaySwapWallet,
  type PaySwapWalletBalance,
  type PaySwapPaymentIntent,
  type PaySwapPaymentStatus,
  type PaySwapPaymentSession,
  type PaySwapRefund,
  type PaySwapTransaction,
  type PaySwapWalletTransaction,
  type PaySwapTransactionList,
  type PaySwapTransfer,
  type PaySwapTransferList,
  type PaymentMethod,
  type MobileMoneyProvider,
  // Request payload types
  type CreateWalletPayload,
  type CreatePaymentIntentPayload,
  type CreateTransferPayload,
  type CreateWithdrawalPayload,
  type CreatePaymentSessionPayload,
  // Back-compat type aliases (for the old `providers/payswap/client.ts` re-export)
  type PaySwapWalletResult,
  type PaySwapWalletDetail,
  type PaySwapBalanceResult,
  type PaySwapDepositIntentResult,
  type PaySwapDepositIntentDetail,
  type PaySwapConfirmDepositResult,
  type PaySwapWithdrawalResponse,
  type PaySwapTransferResult,
  type PaySwapTransactionHistoryResult,
  type PaySwapPaymentSessionResult,
  // RequestOptions
  type RequestOptions,
} from './client'

// ─────────────────────────────────────────────────────────────────────────────
// Namespaced operation modules (canonical entry points for new code).
// Usage: `import { wallets, payments, transfers, webhooks } from '@/infrastructure/payments/payswap'`
//   then `wallets.createWallet(client, userId, currency)`.
// ─────────────────────────────────────────────────────────────────────────────

export * as wallets from './wallets'
export * as payments from './payments'
export * as transfers from './transfers'
export * as webhooks from './webhooks'

// ─────────────────────────────────────────────────────────────────────────────
// Authentication
// ─────────────────────────────────────────────────────────────────────────────

export {
  signRequest,
  buildHeaders,
  generateIdempotencyKey,
  type BuildHeadersOptions,
} from './authentication'

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export {
  PaySwapError,
  PaySwapAuthenticationError,
  PaySwapValidationError,
  PaySwapNotFoundError,
  PaySwapRateLimitError,
  PaySwapServerError,
  PaySwapTimeoutError,
  PaySwapWebhookVerificationError,
  PaySwapNotConfiguredError,
  PaySwapApiError,
  type PaySwapErrorOptions,
  type PaySwapApiErrorOptions,
} from './errors'

// ─────────────────────────────────────────────────────────────────────────────
// Wallet operations
// ─────────────────────────────────────────────────────────────────────────────

export {
  createWallet,
  getWallet,
  getBalance,
  freezeWallet,
  unfreezeWallet,
  getWalletTransactions,
} from './wallets'

// ─────────────────────────────────────────────────────────────────────────────
// Payment operations
// ─────────────────────────────────────────────────────────────────────────────

export {
  createPaymentIntent,
  getPaymentIntent,
  confirmPayment,
  cancelPayment,
  refundPayment,
  getPaymentStatus,
  type CreatePaymentIntentParams,
  type RefundPaymentParams,
} from './payments'

// ─────────────────────────────────────────────────────────────────────────────
// Transfer operations
// ─────────────────────────────────────────────────────────────────────────────

export {
  createTransfer,
  getTransferStatus,
  listTransfers,
  type CreateTransferParams,
} from './transfers'

// ─────────────────────────────────────────────────────────────────────────────
// Webhooks
// ─────────────────────────────────────────────────────────────────────────────

export {
  verifySignature,
  parseWebhook,
  handleEvent,
  handleWebhookEvent,
  PaySwapWebhookHandler,
  handlePaymentCreated,
  handlePaymentProcessing,
  handleDepositCompleted,
  handleDepositFailed,
  handleWithdrawalCompleted,
  handleWithdrawalFailed,
  handleTransferCompleted,
  handleWalletBalanceUpdated,
  handlePayoutEvent,
  type PaySwapWebhookData,
  type PaySwapWebhookEvent,
  type ParseWebhookResult,
} from './webhooks'
