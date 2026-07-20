/**
 * PaySwapPaymentProvider — adapts the PaySwap REST SDK to Coterie's
 * {@link PaymentProvider} interface.
 *
 * CRITICAL DESIGN INVARIANT: PaySwap is a real blockchain payment processor.
 * The application NEVER mints tokens, NEVER burns tokens, NEVER signs
 * blockchain transactions, NEVER touches private keys, NEVER talks to Stellar
 * directly. All of that is PaySwap's job.
 *
 * Concretely:
 *   - `mintTokens` is **NOT SUPPORTED**. PaySwap mints twin tokens as a side
 *     effect of a successful `payment.completed` webhook. The app only
 *     creates the payment intent (`chargeFiat` → `payments.createPaymentIntent`);
 *     the webhook handler in `webhooks.ts` credits the wallet when PaySwap
 *     reports the payment completed.
 *   - `burnTokens` is **NOT SUPPORTED**. PaySwap burns as a side effect of a
 *     successful `withdrawal.completed` webhook. The app only creates the
 *     withdrawal request (`payoutFiat` → `createWithdrawalRequest`).
 *
 * This keeps a hard separation: the app's ledger is authoritative for
 * *intent* (who asked for what); PaySwap is authoritative for *execution*
 * (what actually happened on-chain). The two are reconciled by the webhook
 * handler + the reconciliation service.
 *
 * The SDK lives at `@/infrastructure/payments/payswap` — this class is the
 * thin adapter that maps the generic {@link PaymentProvider} interface onto
 * the SDK's typed operation modules (`wallets`, `payments`, `transfers`,
 * `webhooks`).
 *
 * For local dev without PaySwap credentials, the registry falls back to the
 * mock provider (which DOES implement mint/burn synchronously) so the UI
 * flow is unchanged.
 */

import type {
  PaymentProvider,
  CreateWalletResult,
  GetBalanceResult,
  ChargeFiatResult,
  MintTokensResult,
  BurnTokensResult,
  PayoutFiatResult,
  TransferResult,
  VerifyWebhookResult,
  GetTransactionResult,
  FiatMethod,
} from '../../provider'
import { UnsupportedOperationError, PaymentError } from '../../errors'
import {
  PaySwapClient,
  createPaySwapClient,
  isPaySwapConfigured,
  wallets as walletsApi,
  payments as paymentsApi,
  transfers as transfersApi,
  type PaySwapWebhookEvent,
  type PaymentMethod,
} from '@/infrastructure/payments/payswap'
import { parseWebhook } from './webhook-handler'

/**
 * PaySwap-backed implementation of the {@link PaymentProvider} interface.
 *
 * The client is constructed lazily on first use so that importing this module
 * (which the registry does at boot) does NOT throw when PaySwap env vars are
 * missing — the registry's `isPaySwapConfigured()` probe decides whether to
 * register, and a missing-config call surfaces as a clean
 * `PaySwapNotConfiguredError` from the lazy getter.
 */
export class PaySwapPaymentProvider implements PaymentProvider {
  readonly name = 'payswap'
  /** PaySwap abstracts the chain — the app doesn't care which one. */
  readonly supportedChains = ['Stellar']

  protected client: PaySwapClient | null = null

  /**
   * Lazy client construction. Throws if env is unset (via `readPaySwapConfig`).
   * Subclasses override {@link buildClient} to force a specific environment
   * (production / sandbox) rather than reading `PAYSWAP_ENVIRONMENT` from env.
   */
  protected getClient(): PaySwapClient {
    if (!this.client) {
      this.client = this.buildClient()
    }
    return this.client
  }

  /**
   * Build the underlying {@link PaySwapClient} from env. Override in
   * subclasses ({@link PaySwapProductionProvider}, {@link PaySwapSandboxProvider})
   * to force the environment header + signing policy.
   */
  protected buildClient(): PaySwapClient {
    return createPaySwapClient()
  }

  /**
   * Provision a PaySwap wallet for `userId` + `currency`. Delegates to
   * `wallets.createWallet`. Returns the provider wallet id + the public
   * deposit address (stored on the `Wallet` row by `WalletService.ensureWallet`).
   */
  async createWallet(
    userId: string,
    currency: string,
  ): Promise<CreateWalletResult> {
    const client = this.getClient()
    const res = await walletsApi.createWallet(client, userId, currency)
    return {
      providerWalletId: res.walletId,
      address: res.address,
    }
  }

  /**
   * Live balance read from PaySwap. Delegates to `wallets.getBalance`.
   * NOTE: this is the *provider's* view of the balance — the app's local
   * ledger (`Wallet.balance` + `LedgerEntry`s) remains authoritative for
   * business logic. Used by the reconciliation service to detect drift.
   */
  async getBalance(providerWalletId: string): Promise<GetBalanceResult> {
    const client = this.getClient()
    const res = await walletsApi.getBalance(client, providerWalletId)
    return { balance: res.balance, currency: res.currency }
  }

  /**
   * Create a payment intent at PaySwap. Delegates to
   * `payments.createPaymentIntent`. PaySwap handles the actual fiat charge
   * via its own Stripe / PayPal / Flutterwave / momo / bank integrations —
   * the app never sees the card or bank credentials. The returned `chargeId`
   * is the PaySwap intent id; the actual twin token mint happens server-side
   * at PaySwap and is reported via the `payment.completed` webhook.
   *
   * `status` mapping:
   *   - `succeeded` → funds captured, mint in flight (rare for hosted flows)
   *   - `pending`   → hosted checkout / async settlement in progress
   *   - `failed`    → PaySwap rejected the intent outright
   */
  async chargeFiat(
    providerWalletId: string,
    fiatAmount: number,
    fiatCurrency: string,
    method: FiatMethod,
  ): Promise<ChargeFiatResult> {
    const client = this.getClient()
    const res = await paymentsApi.createPaymentIntent(client, {
      walletId: providerWalletId,
      amount: fiatAmount,
      currency: fiatCurrency,
      method: mapFiatMethodToPaySwap(method),
    })
    const status: ChargeFiatResult['status'] =
      res.status === 'succeeded'
        ? 'succeeded'
        : res.status === 'failed'
          ? 'failed'
          : 'pending'
    return { chargeId: res.intentId, status }
  }

  /**
   * NOT SUPPORTED. PaySwap mints twin tokens as a side effect of
   * `payment.completed`; the app must never mint directly. Throws
   * {@link UnsupportedOperationError}. The mock provider implements this
   * for local dev (synchronous mint) — that's the only reason it exists on
   * the interface.
   */
  async mintTokens(
    _providerWalletId: string,
    _amount: number,
    _currency: string,
    _chargeId: string,
  ): Promise<MintTokensResult> {
    throw new UnsupportedOperationError(
      'PaySwap does not support direct minting. Twin tokens are minted by PaySwap as a side effect of a completed payment intent; credit the wallet when the `payment.completed` webhook arrives.',
      { provider: 'payswap', operation: 'mintTokens' },
    )
  }

  /**
   * NOT SUPPORTED. PaySwap burns twin tokens as a side effect of
   * `withdrawal.completed`; the app must never burn directly. Throws
   * {@link UnsupportedOperationError}.
   */
  async burnTokens(
    _providerWalletId: string,
    _amount: number,
    _currency: string,
  ): Promise<BurnTokensResult> {
    throw new UnsupportedOperationError(
      'PaySwap does not support direct burning. Twin tokens are burned by PaySwap as a side effect of a completed withdrawal; debit the locked balance when the `withdrawal.completed` webhook arrives.',
      { provider: 'payswap', operation: 'burnTokens' },
    )
  }

  /**
   * Initiate a fiat payout (money-out). Delegates to the legacy
   * `createWithdrawalRequest` method on the client (PaySwap's
   * `POST /v1/withdrawals` endpoint). PaySwap burns the twin tokens and
   * pays out fiat via the configured method; the `payoutId` is the PaySwap
   * withdrawal id. Final settlement arrives via `withdrawal.completed` /
   * `withdrawal.failed` webhook.
   *
   * Once PaySwap unifies deposits + withdrawals under `/payments/intents`,
   * this will switch to `payments.createPaymentIntent` with a withdrawal
   * flag. For now the dedicated `/withdrawals` endpoint is the canonical path.
   */
  async payoutFiat(
    providerWalletId: string,
    fiatAmount: number,
    fiatCurrency: string,
    method: FiatMethod,
  ): Promise<PayoutFiatResult> {
    const client = this.getClient()
    const res = await client.createWithdrawalRequest({
      walletId: providerWalletId,
      tokenAmount: fiatAmount,
      fiatCurrency,
      fiatMethod: method,
      payoutDetails: { method },
    })
    const status: PayoutFiatResult['status'] =
      res.status === 'succeeded'
        ? 'succeeded'
        : res.status === 'failed'
          ? 'failed'
          : 'pending'
    return { payoutId: res.withdrawalId, status }
  }

  /**
   * Transfer twin tokens between two PaySwap wallets. Delegates to
   * `transfers.createTransfer`. Used for subscription payments, upkeep
   * splits, escrow releases, fees. Returns the PaySwap transfer id +
   * on-chain tx hash.
   */
  async transfer(
    fromProviderWalletId: string,
    toProviderWalletId: string,
    amount: number,
    currency: string,
    memo?: string,
  ): Promise<TransferResult> {
    const client = this.getClient()
    const res = await transfersApi.createTransfer(client, {
      fromWalletId: fromProviderWalletId,
      toWalletId: toProviderWalletId,
      amount,
      currency,
      memo,
    })
    const status: TransferResult['status'] =
      res.status === 'confirmed' ? 'confirmed' : res.status === 'failed' ? 'failed' : 'confirmed'
    return {
      transferId: res.transferId,
      txHash: res.txHash,
      status,
    }
  }

  /**
   * Verify a PaySwap webhook signature + parse the canonical envelope.
   * Delegates to `webhooks.parseWebhook`. Returns `{ verified: false }` on
   * signature failure so the route handler can respond 401 without leaking
   * why.
   */
  async verifyWebhook(
    headers: Record<string, string>,
    rawBody: string,
  ): Promise<VerifyWebhookResult> {
    const parsed = parseWebhook(rawBody, headers)
    if (!parsed.verified || !parsed.event) {
      return { verified: false }
    }
    const ev: PaySwapWebhookEvent = parsed.event
    return {
      verified: true,
      event: {
        externalId: ev.id,
        type: ev.type,
        payload: ev,
      },
    }
  }

  /**
   * Fetch a PaySwap transaction by hash (explorer / reconciliation use).
   * Delegates to `client.getTransaction` (the canonical
   * `GET /v1/transactions/{txHash}` endpoint).
   */
  async getTransaction(txHash: string): Promise<GetTransactionResult> {
    const client = this.getClient()
    try {
      const res = await client.getTransaction(txHash)
      return {
        hash: res.hash,
        status:
          res.status === 'confirmed'
            ? 'confirmed'
            : res.status === 'failed'
              ? 'failed'
              : 'pending',
        blockTime: res.blockTime,
      }
    } catch (err) {
      // Translate provider error into a generic PaymentError so callers
      // don't need to know about PaySwapApiError.
      throw new PaymentError(
        `PaySwap getTransaction failed: ${err instanceof Error ? err.message : String(err)}`,
        {
          code: 'PROVIDER_LOOKUP_FAILED',
          statusCode: 502,
          details: { txHash },
        },
      )
    }
  }
}

/**
 * Map the app's loose `FiatMethod` string to a canonical PaySwap
 * {@link PaymentMethod}. Unrecognised values default to `CARD` (PaySwap's
 * most common rail).
 */
function mapFiatMethodToPaySwap(method: FiatMethod): PaymentMethod {
  const m = (method ?? '').trim().toLowerCase()
  if (m === 'card' || m === 'stripe') return 'CARD'
  if (m === 'bank' || m === 'bank_transfer') return 'BANK_TRANSFER'
  if (m === 'momo' || m === 'mobile_money' || m === 'mobile-money') {
    return 'MOBILE_MONEY'
  }
  if (m === 'payswap' || m === 'payswap_wallet') return 'PAYSWAP_WALLET'
  return 'CARD'
}

/**
 * Singleton instance registered in the provider registry. Construction is
 * cheap (no I/O) — the client is built lazily on first method call so that
 * merely importing this module never throws when env is missing.
 */
export const paySwapPaymentProvider = new PaySwapPaymentProvider()

/** Re-export for the registry's config probe. */
export { isPaySwapConfigured }
