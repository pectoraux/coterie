/**
 * PaySwapProductionProvider — the production-mode PaySwap provider.
 *
 * `name = 'payswap'`. Uses `PAYSWAP_API_URL` (production URL) +
 * `PAYSWAP_API_KEY` (production key). Forces the `PAYSWAP_ENVIRONMENT=production`
 * header on every request (regardless of what the env var says) and
 * **requires** `PAYSWAP_API_SECRET` for request signing — if it's missing,
 * the provider logs a `console.error` at construction time and signing is
 * silently disabled (requests will still be sent, but unsigned). This is a
 * deliberate soft-fail so a misconfigured secret doesn't crash the process;
 * PaySwap's production endpoint will reject unsigned requests with a 401,
 * which surfaces as a `PaySwapApiError` from the client.
 *
 * Used in production deployments where `PAYMENT_PROVIDER=payswap`.
 */

import { PaySwapClient, readPaySwapConfig } from './client'
import { PaySwapPaymentProvider } from './provider'

export class PaySwapProductionProvider extends PaySwapPaymentProvider {
  readonly name = 'payswap' as const

  constructor() {
    super()
    if (!process.env.PAYSWAP_API_SECRET) {
      console.error(
        '[payment] PaySwapProductionProvider: PAYSWAP_API_SECRET is not set. ' +
          'Request signing is DISABLED — production PaySwap endpoints will likely reject these requests. ' +
          'Set PAYSWAP_API_SECRET to enable HMAC-SHA256 request signing.',
      )
    } else {
      console.log(
        '[payment] PaySwapProductionProvider: request signing ENABLED (PAYSWAP_API_SECRET present).',
      )
    }
  }

  /**
   * Force the production environment header. The base class reads
   * `PAYSWAP_ENVIRONMENT` from env — here we always set `production` so a
   * misconfigured env var can't accidentally route production traffic to
   * the sandbox.
   */
  protected buildClient(): PaySwapClient {
    const config = readPaySwapConfig()
    return new PaySwapClient({
      ...config,
      environment: 'production',
    })
  }
}

/**
 * Singleton instance — registered in the provider registry as `'payswap'`.
 * Construction is cheap (no I/O); the client is built lazily on first
 * method call so merely importing this module never throws when env is
 * missing.
 */
export const paySwapProductionProvider = new PaySwapProductionProvider()
