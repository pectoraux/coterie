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
} from './provider'
import { sha256 } from '@/lib/crypto'

/**
 * MockBlockchainPaymentProvider — a fully working in-process implementation of
 * {@link PaymentProvider} that simulates the "Stripe for blockchain" abstraction
 * with no network and no real chain. This is the default provider for local
 * development, demos and the seed/e2e harness.
 *
 * All blockchain specifics (Stellar-style `G…` addresses, `0x…` transaction
 * hashes, signature scheme) live HERE and ONLY here — the business layer never
 * sees these terms. Balances are kept in an in-memory `Map`; the local Prisma
 * ledger remains authoritative for the application.
 */

const MOCK_SECRET = 'mock-secret'
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** `mw_` + 24 hex chars. */
function genWalletId(): string {
  return 'mw_' + randomBytes(12).toString('hex')
}

/** Stellar-style public address: `G` + 46 base32-ish chars. */
function genAddress(): string {
  const bytes = randomBytes(46)
  let addr = 'G'
  for (let i = 0; i < 46; i++) {
    addr += BASE32_ALPHABET[bytes[i] % 32]
  }
  return addr
}

/** `0x` + 64 hex chars. */
function genTxHash(): string {
  return '0x' + randomBytes(32).toString('hex')
}

function genChargeId(): string {
  return 'ch_' + randomBytes(12).toString('hex')
}

function genPayoutId(): string {
  return 'po_' + randomBytes(12).toString('hex')
}

function genTransferId(): string {
  return 'tf_' + randomBytes(12).toString('hex')
}

/** Simulate provider latency (50–150ms) so flows feel realistic. */
function randomDelay(): Promise<void> {
  const ms = 50 + Math.floor(Math.random() * 100)
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface MockWallet {
  providerWalletId: string
  userId: string
  currency: string
  balance: number
  address: string
}

export class MockBlockchainPaymentProvider implements PaymentProvider {
  readonly name = 'mock'
  readonly supportedChains = ['Stellar']

  /** providerWalletId → wallet state. Lives only for the lifetime of the process. */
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
      address,
    })
    return { providerWalletId, address }
  }

  async getBalance(providerWalletId: string): Promise<GetBalanceResult> {
    await randomDelay()
    const w = this.wallets.get(providerWalletId)
    if (!w) {
      return { balance: 0, currency: 'tUSD' }
    }
    return { balance: w.balance, currency: w.currency }
  }

  async chargeFiat(
    _providerWalletId: string,
    fiatAmount: number,
    _fiatCurrency: string,
    _method: FiatMethod,
  ): Promise<ChargeFiatResult> {
    await randomDelay()
    if (fiatAmount <= 0) {
      return { chargeId: genChargeId(), status: 'failed' }
    }
    // Demo: every charge succeeds immediately.
    return { chargeId: genChargeId(), status: 'succeeded' }
  }

  async mintTokens(
    providerWalletId: string,
    amount: number,
    _currency: string,
    _chargeId: string,
  ): Promise<MintTokensResult> {
    await randomDelay()
    // Mock-only: simulates minting for local dev. Production providers
    // (PaySwap) throw UnsupportedOperationError — token minting is a
    // side effect of `deposit.completed` and must NEVER be called by
    // the app on a real provider.
    const w = this.wallets.get(providerWalletId)
    if (!w || amount <= 0) {
      return { txHash: genTxHash(), status: 'failed' }
    }
    w.balance += amount
    return { txHash: genTxHash(), status: 'confirmed' }
  }

  async burnTokens(
    providerWalletId: string,
    amount: number,
    _currency: string,
  ): Promise<BurnTokensResult> {
    await randomDelay()
    // Mock-only: simulates burning for local dev. Production providers
    // (PaySwap) throw UnsupportedOperationError — token burning is a
    // side effect of `withdrawal.completed` and must NEVER be called by
    // the app on a real provider.
    const w = this.wallets.get(providerWalletId)
    if (!w || amount <= 0 || w.balance < amount) {
      return { txHash: genTxHash(), status: 'failed' }
    }
    w.balance -= amount
    return { txHash: genTxHash(), status: 'confirmed' }
  }

  async payoutFiat(
    _providerWalletId: string,
    fiatAmount: number,
    _fiatCurrency: string,
    _method: FiatMethod,
  ): Promise<PayoutFiatResult> {
    await randomDelay()
    if (fiatAmount <= 0) {
      return { payoutId: genPayoutId(), status: 'failed' }
    }
    // Demo: payouts are initiated (pending) — they settle out of band.
    return { payoutId: genPayoutId(), status: 'pending' }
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

  async verifyWebhook(
    headers: Record<string, string>,
    rawBody: string,
  ): Promise<VerifyWebhookResult> {
    await randomDelay()
    const provided = headers['x-mock-signature']
    if (!provided) {
      return { verified: false }
    }
    const expected = sha256(rawBody + MOCK_SECRET)
    if (provided !== expected) {
      return { verified: false }
    }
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

/** Singleton instance registered in the provider registry. */
export const mockPaymentProvider = new MockBlockchainPaymentProvider()
