/**
 * Barrel for the PaySwap payment provider integration.
 *
 * Public surface:
 *  - `PaySwapClient`, `createPaySwapClient`, `isPaySwapConfigured`,
 *    `readPaySwapConfig`, `PaySwapConfig` — low-level REST client.
 *  - `PaySwapPaymentProvider`, `paySwapPaymentProvider` — the
 *    {@link PaymentProvider} adapter (registered in `registry.ts`).
 *  - `PaySwapWalletProvider`, `paySwapWalletProvider` — higher-level
 *    wallet facade used by `WalletService` when the active provider is
 *    PaySwap.
 *  - `PaySwapWebhookHandler` (+ `parseWebhook`, `verifySignature`,
 *    `handleWebhookEvent`) — webhook signature verification + dispatch.
 *  - Error types: `PaySwapApiError`, `PaySwapNotConfiguredError`.
 *
 * CRITICAL: this module NEVER mints/burns tokens, NEVER signs blockchain
 * transactions, NEVER touches private keys, NEVER talks to Stellar directly.
 * All blockchain work is delegated to PaySwap via REST + webhooks.
 */

export {
  PaySwapClient,
  createPaySwapClient,
  readPaySwapConfig,
  isPaySwapConfigured,
  type PaySwapConfig,
  // Typed response shapes (useful for callers / tests)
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
  // Request payload shapes
  type CreateDepositIntentPayload,
  type CreateWithdrawalPayload,
  type CreateTransferPayload,
  type CreatePaymentSessionPayload,
} from './client'

export {
  PaySwapApiError,
  PaySwapNotConfiguredError,
  type PaySwapApiErrorOptions,
} from './errors'

export {
  PaySwapWebhookHandler,
  verifySignature,
  parseWebhook,
  handleWebhookEvent,
  type PaySwapWebhookEvent,
  type PaySwapWebhookData,
  type ParseWebhookResult,
} from './webhook-handler'

export {
  PaySwapPaymentProvider,
  paySwapPaymentProvider,
} from './provider'

export {
  PaySwapProductionProvider,
  paySwapProductionProvider,
} from './production-provider'

export {
  PaySwapSandboxProvider,
  paySwapSandboxProvider,
} from './sandbox-provider'

export {
  PaySwapMockProvider,
  paySwapMockProvider,
} from './mock-provider'

export {
  paySwapWalletProvider,
  type PaySwapDepositResult,
  // PaySwapWithdrawalResult is intentionally NOT re-exported here —
  // ./client already exports a same-named type (the raw REST response).
  // Consumers wanting the wallet-provider variant should import it directly
  // from './wallet-provider'.
} from './wallet-provider'

// Re-export the class too (named `PaySwapWalletProvider` for symmetry).
export { PaySwapWalletProviderClass as PaySwapWalletProvider } from './wallet-provider'
