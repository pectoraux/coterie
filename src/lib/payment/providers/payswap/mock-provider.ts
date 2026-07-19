/**
 * PaySwapMockProvider — a self-contained in-memory dev provider that simulates
 * PaySwap's webhook-driven API without any network calls.
 *
 * `name = 'payswap-mock'`. Used in local dev / CI when you want to exercise
 * the PaySwap-style flow (no `mintTokens`/`burnTokens`, async-style
 * "webhook" crediting) without standing up the real PaySwap sandbox. Set
 * `PAYMENT_PROVIDER=payswap-mock` to activate.
 *
 * Design:
 *   - In-memory wallet map (process-scoped, like `mock-provider.ts`).
 *   - `createWallet`, `getBalance`, `transfer` are synchronous (like the
 *     plain mock).
 *   - `chargeFiat` schedules a 500ms `setTimeout` that credits the in-memory
 *     balance — simulating the `deposit.completed` webhook delay. Returns
 *     `{ status: 'succeeded', chargeId }` immediately (the wallet-service
 *     credits the LOCAL ledger synchronously; the mock in-memory balance
 *     catches up after the delay).
 *   - `payoutFiat` schedules a 500ms `setTimeout` that debits the in-memory
 *     balance — simulating the `withdrawal.completed` webhook delay.
 *   - `mintTokens` and `burnTokens` THROW `UnsupportedOperationError` — the
 *     boundary is enforced even in mock. This is the entire point of the
 *     `payswap-mock` provider: it lets the dev flow run through the same
 *     `chargeFiat` / `payoutFiat` surface that production uses, never
 *     touching the forbidden `mint`/`burn` methods.
 *
 * Note: the `setTimeout` callbacks are fire-and-forget — they only update the
 * in-memory mock state for later `getBalance` cross-checks. They do NOT
 * affect the local Prisma ledger (which is authoritative) or emit outbox
 * events. Production webhooks do both via `webhook-handler.ts`.
 */

import { randomBytes } from 'crypto'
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
import { UnsupportedOperationError } from '../../errors'
import { sha256 } from '@/lib/crypto'

const MOCK_SECRET = 'payswap-mock-secret'
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const WEBHOOK_DELAY_MS = 500

function genWalletId(): string {
  return 'psw_' + randomBytes(12).toString('hex')
}
function genAddress(): string {
  const bytes = randomBytes(46)
  let addr = 'G'
  for (let i = 0; i < 46; i++) {
    addr += BASE32_ALPHABET[bytes[i] % 32]
  }
  return addr
}
function genTxHash(): string {
  return '0x' + randomBytes(32).toString('hex')
}
function genChargeId(): string {
  return 'psw_ch_' + randomBytes(12).toString('hex')
}
function genPayoutId(): string {
  return 'psw_po_' + randomBytes(12).toString('hex')
}
function genTransferId(): string {
  return 'psw_tf_' + randomBytes(12).toString('hex')
}

function randomDelay(): Promise<void> {
  const ms = 20 + Math.floor(Math.random() * 40)
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface MockWallet {
  providerWalletId: string
  userId: string
  currency: string
  balance: number
  lockedBalance: number
  address: string
}

export class PaySwapMockProvider implements PaymentProvider {
  readonly name = 'payswap-mock'
  readonly supportedChains = ['Stellar']

  private readonly wallets = new Map<string, MockWallet>()

  async createWallet(userId: string, currency: string): Promise<CreateWalletResult> {
    await randomDelay()
    const providerWalletId = genWalletId()
    const address = genAddress()
    this.wallets.set(providerWalletId, {
      providerWalletId,
      userId,
      currency,
      balance: 0,
      lockedBalance: 0,
      address,
    })
    return { providerWalletId, address }
  }

  async getBalance(providerWalletId: string): Promise<GetBalanceResult> {
    await randomDelay()
    const w = this.wallets.get(providerWalletId)
    if (!w) return { balance: 0, currency: 'tUSD' }
    return { balance: w.balance, currency: w.currency }
  }

  /**
   * Simulate a PaySwap deposit intent: succeeds immediately (the simulated
   * `deposit.completed` webhook fires after a 500ms delay). The in-memory
   * balance is credited by the setTimeout — the wallet-service credits the
   * LOCAL ledger synchronously.
   */
  async chargeFiat(
    providerWalletId: string,
    fiatAmount: number,
    _fiatCurrency: string,
    _method: FiatMethod,
  ): Promise<ChargeFiatResult> {
    await randomDelay()
    const chargeId = genChargeId()
    if (fiatAmount <= 0) {
      return { chargeId, status: 'failed' }
    }
    // Simulated webhook delay → credit in-memory balance.
    setTimeout(() => {
      const w = this.wallets.get(providerWalletId)
      if (w) {
        w.balance += fiatAmount
      }
    }, WEBHOOK_DELAY_MS)
    return { chargeId, status: 'succeeded' }
  }

  /**
   * NOT SUPPORTED — even in mock. The PaySwap boundary forbids the app from
   * minting tokens directly. Use `chargeFiat` (the simulated webhook credits
   * the in-memory balance).
   */
  async mintTokens(
    _providerWalletId: string,
    _amount: number,
    _currency: string,
    _chargeId: string,
  ): Promise<MintTokensResult> {
    throw new UnsupportedOperationError(
      'PaySwapMockProvider does not support direct minting. Twin tokens are minted as a side effect of chargeFiat (simulated webhook credits the in-memory balance after 500ms).',
      { provider: 'payswap-mock', operation: 'mintTokens' },
    )
  }

  /**
   * NOT SUPPORTED — even in mock. The PaySwap boundary forbids the app from
   * burning tokens directly. Use `payoutFiat` (the simulated webhook debits
   * the in-memory balance).
   */
  async burnTokens(
    _providerWalletId: string,
    _amount: number,
    _currency: string,
  ): Promise<BurnTokensResult> {
    throw new UnsupportedOperationError(
      'PaySwapMockProvider does not support direct burning. Twin tokens are burned as a side effect of payoutFiat (simulated webhook debits the in-memory balance after 500ms).',
      { provider: 'payswap-mock', operation: 'burnTokens' },
    )
  }

  /**
   * Simulate a PaySwap withdrawal request: the in-memory balance is debited
   * after a 500ms delay (simulated `withdrawal.completed` webhook). Returns
   * `{ status: 'pending' }` immediately — the wallet-service reserves funds
   * synchronously and debits the LOCAL locked balance.
   */
  async payoutFiat(
    providerWalletId: string,
    fiatAmount: number,
    _fiatCurrency: string,
    _method: FiatMethod,
  ): Promise<PayoutFiatResult> {
    await randomDelay()
    const payoutId = genPayoutId()
    if (fiatAmount <= 0) {
      return { payoutId, status: 'failed' }
    }
    setTimeout(() => {
      const w = this.wallets.get(providerWalletId)
      if (w) {
        w.balance = Math.max(0, w.balance - fiatAmount)
      }
    }, WEBHOOK_DELAY_MS)
    return { payoutId, status: 'pending' }
  }

  async transfer(
    fromProviderWalletId: string,
    toProviderWalletId: string,
    amount: number,
    _currency: string,
    _memo?: string,
  ): Promise<TransferResult> {
    await randomDelay()
    const from = this.wallets.get(fromProviderWalletId)
    const to = this.wallets.get(toProviderWalletId)
    if (!from || !to || amount <= 0 || from.balance < amount) {
      return {
        transferId: genTransferId(),
        txHash: genTxHash(),
        status: 'failed',
      }
    }
    from.balance -= amount
    to.balance += amount
    return {
      transferId: genTransferId(),
      txHash: genTxHash(),
      status: 'confirmed',
    }
  }

  /**
   * Verify a mock webhook signature. Same scheme as `MockBlockchainPaymentProvider`:
   * `sha256(rawBody + secret)` compared to the `x-mock-signature` header.
   */
  async verifyWebhook(
    headers: Record<string, string>,
    rawBody: string,
  ): Promise<VerifyWebhookResult> {
    await randomDelay()
    const provided = headers['x-mock-signature']
    if (!provided) return { verified: false }
    const expected = sha256(rawBody + MOCK_SECRET)
    if (provided !== expected) return { verified: false }
    let parsed: { id?: unknown; type?: unknown } = {}
    try {
      parsed = JSON.parse(rawBody) as { id?: unknown; type?: unknown }
    } catch {
      return { verified: false }
    }
    const externalId =
      typeof parsed.id === 'string' && parsed.id.length > 0
        ? parsed.id
        : sha256(rawBody).slice(0, 24)
    const type =
      typeof parsed.type === 'string' && parsed.type.length > 0
        ? parsed.type
        : 'unknown'
    return {
      verified: true,
      event: { externalId, type, payload: parsed },
    }
  }

  async getTransaction(txHash: string): Promise<GetTransactionResult> {
    await randomDelay()
    return {
      hash: txHash,
      status: 'confirmed',
      blockTime: Date.now(),
    }
  }
}

/** Singleton instance registered in the provider registry as `'payswap-mock'`. */
export const paySwapMockProvider = new PaySwapMockProvider()
