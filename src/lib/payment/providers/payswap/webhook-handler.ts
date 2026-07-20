/**
 * @fileoverview THIN RE-EXPORT — the canonical PaySwap webhook handler
 * implementation now lives at `src/infrastructure/payments/payswap/webhooks.ts`.
 * This file is kept solely so existing imports (`./webhook-handler` within
 * the payswap provider folder, `@/lib/payment/providers/payswap/webhook-handler`)
 * continue to resolve without a sweeping rename.
 *
 * New code MUST import from `@/infrastructure/payments/payswap` instead.
 *
 * NOTE: the new `webhooks.ts` uses an ENHANCED signing scheme —
 * `HMAC-SHA256(timestamp + rawBody, secret)` with a 5-minute freshness check
 * on the timestamp. The old scheme was `HMAC-SHA256(rawBody, secret)` with no
 * freshness check. Existing PaySwap integrations must be re-configured at
 * PaySwap to send the `X-PaySwap-Timestamp` header alongside the signature.
 */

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
} from '@/infrastructure/payments/payswap'
