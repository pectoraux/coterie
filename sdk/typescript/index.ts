/**
 * Coterie Platform SDK — TypeScript
 *
 * Official SDK for integrating with the Coterie platform.
 * Supports: authentication, payments, wallets, identity, webhooks.
 *
 * Usage:
 *   import { CoterieClient } from '@coterie/sdk'
 *   const client = new CoterieClient({ apiKey: 'your-api-key', baseUrl: 'https://app.coterie.app' })
 *   const wallet = await client.wallets.create('user_123', 'tGHS')
 *   const payment = await client.payments.createDeposit({ walletId, amount: 100, currency: 'tGHS', method: 'MOBILE_MONEY' })
 */

export interface CoterieConfig {
  apiKey: string
  baseUrl: string
  timeout?: number
  maxRetries?: number
}

export class CoterieError extends Error {
  constructor(message: string, public statusCode: number, public details?: unknown) {
    super(message)
    this.name = 'CoterieError'
  }
}

export class CoterieClient {
  private config: Required<CoterieConfig>

  constructor(config: CoterieConfig) {
    this.config = { timeout: 30000, maxRetries: 3, ...config }
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let lastError: Error | null = null
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      try {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), this.config.timeout)
        const res = await fetch(`${this.config.baseUrl}${path}`, {
          method,
          headers: {
            'Authorization': `Bearer ${this.config.apiKey}`,
            'Content-Type': 'application/json',
            ...(body ? { 'Idempotency-Key': `sdk_${Date.now()}_${attempt}` } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        })
        clearTimeout(timeout)
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: res.statusText }))
          throw new CoterieError(err.error || `HTTP ${res.status}`, res.status, err)
        }
        return res.json()
      } catch (e) {
        lastError = e as Error
        if (attempt < this.config.maxRetries) {
          await new Promise((r) => setTimeout(r, Math.pow(2, attempt) * 1000))
        }
      }
    }
    throw lastError || new Error('Request failed')
  }

  wallets = {
    create: (userId: string, currency: string) =>
      this.request('POST', '/api/v1/wallets', { userId, currency }),
    get: (walletId: string) =>
      this.request('GET', `/api/v1/wallets/${walletId}`),
  }

  payments = {
    createDeposit: (params: { walletId: string; amount: number; currency: string; method: string; mobileMoneyProvider?: string }) =>
      this.request('POST', '/api/v1/payments', { ...params, type: 'deposit' }),
    createWithdrawal: (params: { walletId: string; amount: number; currency: string; method: string }) =>
      this.request('POST', '/api/v1/payments', { ...params, type: 'withdrawal' }),
    getStatus: (paymentId: string) =>
      this.request('GET', `/api/v1/payments/${paymentId}`),
  }

  transfers = {
    create: (params: { fromWalletId: string; toWalletId: string; amount: number; currency: string; memo?: string }) =>
      this.request('POST', '/api/v1/transfers', params),
  }

  identity = {
    verify: (params: { userId: string; documentType: string; documentData: Record<string, unknown> }) =>
      this.request('POST', '/api/v1/identity/verify', params),
  }

  webhooks = {
    verifySignature: async (rawBody: string, signature: string, timestamp: string, secret: string): Promise<boolean> => {
      const { createHmac, timingSafeEqual } = await import('crypto')
      const expected = createHmac('sha256', secret).update(timestamp + rawBody).digest('hex')
      return timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
    },
  }
}

export default CoterieClient
