import { db } from '@/lib/db'
import type { PaymentProvider } from './provider'
import { mockPaymentProvider } from './mock-provider'
import { PaymentError } from './errors'

/**
 * Provider registry — the indirection layer that lets Coterie swap the
 * underlying money rails (mock → real Stellar → ERC20 bridge → …) without
 * touching any business code. Business code asks for "the configured
 * provider" via `getPaymentProvider()`; the registry resolves the name from
 * `AppConfig.paymentProvider` (default `'mock'`) and hands back the
 * registered implementation.
 *
 * To add a new provider:
 *   1. Implement `PaymentProvider` (e.g. `StellarPaymentProvider`).
 *   2. `registerPaymentProvider(new StellarPaymentProvider())` at module load.
 *   3. Set `AppConfig.paymentProvider = 'stellar'` (admin config UI / seed).
 *
 * No other file needs to change.
 */

const registry = new Map<string, PaymentProvider>()

// Built-in providers.
registry.set('mock', mockPaymentProvider)

/** Register an additional provider implementation at module load time. */
export function registerPaymentProvider(provider: PaymentProvider): void {
  registry.set(provider.name, provider)
}

/** List the names of all registered providers (admin UI / diagnostics). */
export function listPaymentProviders(): string[] {
  return Array.from(registry.keys())
}

// Cache the resolved provider name so we don't hit the DB on every call. The
// name is read once per process; `resetProviderCache()` clears it (e.g. after
// an admin changes `AppConfig.paymentProvider`).
let cachedProviderName: string | null = null

async function resolveProviderName(name?: string): Promise<string> {
  if (name) return name
  if (cachedProviderName !== null) return cachedProviderName
  try {
    const config = await db.appConfig.findUnique({
      where: { id: 'singleton' },
      select: { paymentProvider: true },
    })
    cachedProviderName = config?.paymentProvider ?? 'mock'
  } catch {
    // DB not ready / table missing — fall back to mock so the app still boots.
    cachedProviderName = 'mock'
  }
  return cachedProviderName
}

/**
 * Resolve the active payment provider.
 *
 * Async because the configured name lives in `AppConfig` (DB). Business code
 * should call this once per operation (the result is cheap to obtain thanks to
 * the name cache; provider instances are singletons).
 *
 * @param name optional override (bypasses `AppConfig.paymentProvider`)
 */
export async function getPaymentProvider(name?: string): Promise<PaymentProvider> {
  const resolved = await resolveProviderName(name)
  const provider = registry.get(resolved)
  if (!provider) {
    throw new PaymentError(
      `Unknown payment provider: '${resolved}'. Register it via registerPaymentProvider().`,
      {
        code: 'UNKNOWN_PROVIDER',
        statusCode: 500,
        details: { requested: resolved, available: listPaymentProviders() },
      },
    )
  }
  return provider
}

/** Clear the cached provider name (call after `AppConfig.paymentProvider` changes). */
export function resetProviderCache(): void {
  cachedProviderName = null
}
