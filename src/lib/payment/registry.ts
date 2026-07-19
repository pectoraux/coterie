import { db } from '@/lib/db'
import type { PaymentProvider } from './provider'
import { mockPaymentProvider } from './mock-provider'
import { PaymentError } from './errors'
import {
  paySwapProductionProvider,
  paySwapSandboxProvider,
  paySwapMockProvider,
  isPaySwapConfigured,
} from './providers/payswap'

/**
 * Provider registry — the indirection layer that lets Coterie swap the
 * underlying money rails (mock → PaySwap sandbox → PaySwap production → …)
 * without touching any business code. Business code asks for "the configured
 * provider" via `getPaymentProvider()`; the registry resolves the name from
 * the `PAYMENT_PROVIDER` env var (primary) or `AppConfig.paymentProvider`
 * (secondary admin-UI override) and hands back the registered implementation.
 *
 * Available providers (all 4 are registered at boot — the active one is
 * chosen by env / DB config, NOT by registration):
 *
 *  | name              | class                         | use case                              |
 *  | ----------------- | ----------------------------- | ------------------------------------- |
 *  | `mock`            | `MockBlockchainPaymentProvider` | Local dev (synchronous mint/burn).    |
 *  | `payswap-mock`    | `PaySwapMockProvider`          | Local dev, PaySwap-style flow (no network). |
 *  | `payswap-sandbox` | `PaySwapSandboxProvider`       | Integration testing vs PaySwap sandbox. |
 *  | `payswap`         | `PaySwapProductionProvider`    | Production.                            |
 *
 * Resolution order:
 *   1. Explicit `name` arg → use it (fallback to `mock` if not registered).
 *   2. `PAYMENT_PROVIDER` env var → use it (fallback to `mock` if missing
 *      or unregistered, e.g. `payswap` requested without `PAYSWAP_API_KEY`).
 *   3. `AppConfig.paymentProvider` (DB) → use it (fallback to `mock` if not
 *      registered). This is a SECONDARY override used by the admin UI.
 *   4. Default: `mock`.
 *
 * If `PAYMENT_PROVIDER=payswap` is requested but `PAYSWAP_API_KEY` is
 * missing, we fall back to `mock` with a `console.warn` so the app keeps
 * working in dev.
 */

const registry = new Map<string, PaymentProvider>()

// Built-in providers — all 4 are always registered.
registry.set('mock', mockPaymentProvider)
registry.set('payswap-mock', paySwapMockProvider)

// ─────────────────────────────────────────────────────────────────────────────
// PaySwap sandbox + production — only registered when env vars are present.
//
// PaySwap is an EXTERNAL payment processor. The app NEVER mints/burns tokens
// or signs blockchain transactions — all of that is PaySwap's job, delivered
// via REST + webhooks. If `PAYSWAP_API_KEY` / `PAYSWAP_API_URL` are missing
// (typical for local dev), we log a warning and DON'T register `payswap` /
// `payswap-sandbox`; callers that ask for them will get a clear error from
// `getPaymentProvider` (or fall back to `mock` via `resolveProviderName`).
// `payswap-mock` is ALWAYS registered (no network needed).
// ─────────────────────────────────────────────────────────────────────────────
try {
  if (isPaySwapConfigured()) {
    registry.set('payswap-sandbox', paySwapSandboxProvider)
    registry.set('payswap', paySwapProductionProvider)
    console.log(
      '[payment] PaySwap providers registered (payswap-sandbox, payswap).',
    )
  } else {
    console.warn(
      '[payment] PaySwap env vars missing (PAYSWAP_API_KEY / PAYSWAP_API_URL) — skipping payswap + payswap-sandbox registration. payswap-mock + mock remain available.',
    )
  }
} catch (err) {
  console.warn(
    '[payment] Failed to load PaySwap providers — skipping payswap + payswap-sandbox registration:',
    err instanceof Error ? err.message : err,
  )
}

/** Register an additional provider implementation at module load time. */
export function registerPaymentProvider(provider: PaymentProvider): void {
  registry.set(provider.name, provider)
}

/** List the names of all registered providers (admin UI / diagnostics). */
export function listPaymentProviders(): string[] {
  return Array.from(registry.keys())
}

/** True if a provider with `name` is currently registered. */
export function isProviderRegistered(name: string): boolean {
  return registry.has(name)
}

// Cache the resolved provider name so we don't hit the DB on every call. The
// name is read once per process; `resetProviderCache()` clears it (e.g. after
// an admin changes `AppConfig.paymentProvider`).
let cachedProviderName: string | null = null

/**
 * The set of provider names that delegate to the PaySwap-style async flow
 * (wallet-service branch). `payswap-mock` is NOT in this set — it uses a
 * synchronous flow without mint/burn.
 */
const PAYSWAP_ASYNC_PROVIDERS = new Set(['payswap', 'payswap-sandbox'])

/** True if the provider name uses the async PaySwap webhook-driven flow. */
export function isPaySwapAsyncProvider(name: string): boolean {
  return PAYSWAP_ASYNC_PROVIDERS.has(name)
}

/** True if the provider name is any of the PaySwap-family providers. */
export function isPaySwapFamilyProvider(name: string): boolean {
  return name === 'payswap' || name === 'payswap-sandbox' || name === 'payswap-mock'
}

async function resolveProviderName(name?: string): Promise<string> {
  if (name) {
    // Explicit override — but if the requested provider isn't registered
    // (e.g. 'payswap' requested but env missing), fall back to 'mock' with
    // a warning so dev environments keep working.
    if (registry.has(name)) return name
    if (isPaySwapFamilyProvider(name)) {
      console.warn(
        `[payment] Provider '${name}' requested but not registered (env missing?) — falling back to 'mock'.`,
      )
      return 'mock'
    }
    return name
  }

  if (cachedProviderName !== null) return cachedProviderName

  // Step 1: PAYMENT_PROVIDER env var (primary).
  const envProvider = (process.env.PAYMENT_PROVIDER ?? '').trim().toLowerCase()
  if (envProvider) {
    if (registry.has(envProvider)) {
      cachedProviderName = envProvider
      return cachedProviderName
    }
    if (envProvider === 'payswap' && !isPaySwapConfigured()) {
      console.warn(
        '[payment] PAYMENT_PROVIDER=payswap but PAYSWAP_API_KEY is missing — falling back to mock.',
      )
      cachedProviderName = 'mock'
      return cachedProviderName
    }
    console.warn(
      `[payment] PAYMENT_PROVIDER='${envProvider}' is not a registered provider — falling back to 'mock'.`,
    )
    cachedProviderName = 'mock'
    return cachedProviderName
  }

  // Step 2: AppConfig.paymentProvider (DB) — secondary admin-UI override.
  try {
    const config = await db.appConfig.findUnique({
      where: { id: 'singleton' },
      select: { paymentProvider: true },
    })
    const configured = config?.paymentProvider ?? 'mock'
    if (configured === 'mock' || registry.has(configured)) {
      cachedProviderName = configured
    } else {
      console.warn(
        `[payment] AppConfig.paymentProvider='${configured}' but provider not registered — falling back to 'mock'.`,
      )
      cachedProviderName = 'mock'
    }
  } catch {
    // DB not ready / table missing — fall back to mock so the app still boots.
    cachedProviderName = 'mock'
  }
  return cachedProviderName
}

/**
 * Resolve the active payment provider.
 *
 * Async because the configured name may live in `AppConfig` (DB). Business code
 * should call this once per operation (the result is cheap to obtain thanks to
 * the name cache; provider instances are singletons).
 *
 * @param name optional override (bypasses `PAYMENT_PROVIDER` env / `AppConfig.paymentProvider`)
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
