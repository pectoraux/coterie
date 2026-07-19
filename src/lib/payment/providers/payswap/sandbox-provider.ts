/**
 * PaySwapSandboxProvider — the sandbox-mode PaySwap provider.
 *
 * `name = 'payswap-sandbox'`. Uses `PAYSWAP_API_URL` (sandbox URL) +
 * `PAYSWAP_API_KEY` (sandbox key). Forces the `PAYSWAP_ENVIRONMENT=sandbox`
 * header on every request (regardless of what the env var says). Request
 * signing is OPTIONAL in sandbox — if `PAYSWAP_API_SECRET` is set, requests
 * are signed; otherwise they're sent unsigned (sandbox endpoints typically
 * accept both).
 *
 * Used for integration testing against PaySwap's sandbox. Set
 * `PAYMENT_PROVIDER=payswap-sandbox` to activate.
 */

import { PaySwapClient, readPaySwapConfig } from './client'
import { PaySwapPaymentProvider } from './provider'

export class PaySwapSandboxProvider extends PaySwapPaymentProvider {
  readonly name = 'payswap-sandbox' as const

  constructor() {
    super()
    if (!process.env.PAYSWAP_API_SECRET) {
      console.warn(
        '[payment] PaySwapSandboxProvider: PAYSWAP_API_SECRET is not set. ' +
          'Request signing is DISABLED (acceptable in sandbox).',
      )
    }
  }

  /**
   * Force the sandbox environment header. This ensures that even if
   * `PAYSWAP_ENVIRONMENT=production` is set in env, the sandbox provider
   * still talks to the sandbox.
   */
  protected buildClient(): PaySwapClient {
    const config = readPaySwapConfig()
    return new PaySwapClient({
      ...config,
      environment: 'sandbox',
    })
  }
}

/**
 * Singleton instance — registered in the provider registry as
 * `'payswap-sandbox'`. Construction is cheap (no I/O); the client is built
 * lazily on first method call so merely importing this module never throws
 * when env is missing.
 */
export const paySwapSandboxProvider = new PaySwapSandboxProvider()
