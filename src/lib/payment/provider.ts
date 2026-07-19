/**
 * PaymentProvider — the ONLY abstraction the business layer uses to move money.
 *
 * Coterie's "twin tokens" are fiat-backed tokens on an abstracted blockchain.
 * The business layer (`wallet-service.ts`) NEVER references chains, public
 * addresses, or transaction semantics directly — it only talks in terms of
 * wallets, fiat, twin tokens, deposits, withdrawals and transfers. Every
 * concrete integration (a real Stellar provider, a Stripe+ERC20 bridge, …)
 * implements this interface and is registered in `registry.ts`; the active
 * implementation is selected from `AppConfig.paymentProvider`.
 *
 * Contract guarantees:
 *  - All methods are async and return strongly-typed result objects.
 *  - Implementations surface recoverable failures via the result `status`
 *    field (`'failed'`) rather than throwing, where practical. Unexpected
 *    infrastructure errors may still throw.
 *  - Implementations SHOULD be idempotent on their own identifiers and safe
 *    to call concurrently; the wallet-service adds a higher-level idempotency
 *    layer on top (via the `IdempotencyKey` table).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Result shapes
// ─────────────────────────────────────────────────────────────────────────────

/** Returned by `createWallet` — the provider's wallet id and a public address. */
export interface CreateWalletResult {
  /** Opaque provider wallet id (stored on `Wallet.providerWalletId`). */
  providerWalletId: string
  /** Public deposit address (chain-specific; opaque to the business layer). */
  address: string
}

/** Returned by `getBalance` — current twin-token balance at the provider. */
export interface GetBalanceResult {
  balance: number
  currency: string
}

/** Returned by `chargeFiat` — the outcome of a fiat money-in charge. */
export interface ChargeFiatResult {
  chargeId: string
  status: 'succeeded' | 'pending' | 'failed'
}

/** Returned by `mintTokens` — twin tokens minted 1:1 against a confirmed charge. */
export interface MintTokensResult {
  txHash: string
  status: 'confirmed' | 'failed'
}

/** Returned by `burnTokens` — twin tokens destroyed ahead of a fiat payout. */
export interface BurnTokensResult {
  txHash: string
  status: 'confirmed' | 'failed'
}

/** Returned by `payoutFiat` — fiat released to the user (money-out). */
export interface PayoutFiatResult {
  payoutId: string
  status: 'pending' | 'succeeded' | 'failed'
}

/** Returned by `transfer` — internal twin-token movement between two wallets. */
export interface TransferResult {
  transferId: string
  txHash: string
  status: 'confirmed' | 'failed'
}

/** Returned by `verifyWebhook` — signature check + parsed event envelope. */
export interface VerifyWebhookResult {
  verified: boolean
  event?: {
    externalId: string
    type: string
    payload: unknown
  }
}

/** Returned by `getTransaction` — provider transaction lookup (explorer use). */
export interface GetTransactionResult {
  hash: string
  status: 'confirmed' | 'failed' | 'pending'
  blockTime: number
}

/**
 * Fiat funding methods supported by the abstraction. Mirrors the
 * `PaymentIntent.fiatMethod` enumeration in the Prisma schema. The
 * `(string & {})` member keeps the type open so custom methods can be passed
 * without widening the whole union to `string`.
 */
export type FiatMethod =
  | 'stripe'
  | 'paypal'
  | 'flutterwave'
  | 'paystack'
  | 'momo'
  | 'bank'
  | (string & {})

// ─────────────────────────────────────────────────────────────────────────────
// The interface
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The payment provider contract.
 *
 * This is the single boundary between Coterie's business logic and the
 * underlying money rails. Swapping blockchains or fiat processors means
 * writing a new implementation of this interface — no business code changes.
 */
export interface PaymentProvider {
  /** Display name (also the registry key, e.g. `'mock'`). */
  readonly name: string
  /** Chain identifiers this provider can speak (e.g. `['Stellar']`). */
  readonly supportedChains: string[]

  /**
   * Provision a wallet for `userId` in `currency` at the provider.
   * Returns the provider's wallet id and a public deposit address. Idempotent
   * in spirit — calling twice for the same user+currency should return the
   * same wallet (the wallet-service caches the result on the `Wallet` row).
   */
  createWallet(userId: string, currency: string): Promise<CreateWalletResult>

  /**
   * Read the current twin-token balance held at the provider for the given
   * provider wallet id. Used for reconciliation / display only — the local
   * ledger (`LedgerEntry`) remains the authoritative source of truth.
   */
  getBalance(providerWalletId: string): Promise<GetBalanceResult>

  /**
   * Charge fiat (money-in) via the configured method. On `'succeeded'` the
   * charge is captured and ready to back twin-token minting. `'pending'`
   * means the charge is still settling; `'failed'` means it was rejected.
   */
  chargeFiat(
    providerWalletId: string,
    fiatAmount: number,
    fiatCurrency: string,
    method: FiatMethod,
  ): Promise<ChargeFiatResult>

  /**
   * Mint `amount` twin tokens (1:1 with the confirmed fiat charge) into the
   * provider wallet. Must only be called after `chargeFiat` returned
   * `'succeeded'`; `chargeId` links the mint to its backing charge.
   *
   * @deprecated for PaySwap and any real blockchain provider. The application
   *   must NEVER call this method on a production provider — token minting is
   *   a *side effect* of a completed deposit intent, performed by the provider
   *   itself (PaySwap mints server-side and reports `deposit.completed` via
   *   webhook). The wallet-service NEVER calls `mintTokens` for providers
   *   whose name starts with `payswap`. The {@link PaySwapPaymentProvider}
   *   overrides this method to throw {@link UnsupportedOperationError}. The
   *   ONLY implementation that actually mints is `MockBlockchainPaymentProvider`
   *   (local dev / tests). If you are writing a new provider, throw
   *   `UnsupportedOperationError` here and let the webhook handler credit the
   *   wallet instead.
   */
  mintTokens(
    providerWalletId: string,
    amount: number,
    currency: string,
    chargeId: string,
  ): Promise<MintTokensResult>

  /**
   * Burn `amount` twin tokens from the provider wallet. Twin tokens are
   * destroyed before fiat is paid out to the user (withdrawal flow).
   *
   * @deprecated for PaySwap and any real blockchain provider. The application
   *   must NEVER call this method on a production provider — token burning is
   *   a *side effect* of a completed withdrawal request, performed by the
   *   provider itself (PaySwap burns server-side and reports
   *   `withdrawal.completed` / `withdrawal.failed` via webhook). The
   *   wallet-service NEVER calls `burnTokens` for providers whose name starts
   *   with `payswap`. The {@link PaySwapPaymentProvider} overrides this method
   *   to throw {@link UnsupportedOperationError}. The ONLY implementation that
   *   actually burns is `MockBlockchainPaymentProvider` (local dev / tests).
   */
  burnTokens(
    providerWalletId: string,
    amount: number,
    currency: string,
  ): Promise<BurnTokensResult>

  /**
   * Release fiat to the user (money-out) via the configured method. Called
   * after twin tokens have been burned. Payouts typically settle out of band,
   * hence `'pending'` is a common terminal-ish state.
   */
  payoutFiat(
    providerWalletId: string,
    fiatAmount: number,
    fiatCurrency: string,
    method: FiatMethod,
  ): Promise<PayoutFiatResult>

  /**
   * Transfer twin tokens internally between two provider wallets. Used for
   * subscription payments, upkeep splits, escrow releases, fees, etc.
   * `memo` is an optional business reference recorded at the provider.
   */
  transfer(
    fromProviderWalletId: string,
    toProviderWalletId: string,
    amount: number,
    currency: string,
    memo?: string,
  ): Promise<TransferResult>

  /**
   * Verify a webhook signature and parse the canonical event envelope
   * (`externalId`, `type`, `payload`). Returns `{ verified: false }` (no
   * event) when the signature is invalid so the caller can drop the request.
   */
  verifyWebhook(
    headers: Record<string, string>,
    rawBody: string,
  ): Promise<VerifyWebhookResult>

  /**
   * Fetch a provider transaction by its hash. Surface for the explorer /
   * advanced-user views; not used by the core financial flows.
   */
  getTransaction(txHash: string): Promise<GetTransactionResult>
}
