/**
 * Search provider factory + singleton cache.
 *
 * Resolves a {@link SearchProvider} based on the `SEARCH_PROVIDER` env var
 * (`memory | meilisearch | typesense | elasticsearch`, default `memory`).
 *
 * For `meilisearch`, requires `MEILISEARCH_URL`. For `typesense`, requires
 * `TYPESENSE_URL` + `TYPESENSE_API_KEY`. If the required env is missing,
 * falls back to `memory` (logged) so dev always works.
 *
 * Cached per-process.
 *
 * Server-only.
 */

import type { SearchProvider } from './provider'
import { MemorySearchProvider } from './providers/memory-search'

export type SearchProviderName =
  | 'memory'
  | 'meilisearch'
  | 'typesense'
  | 'elasticsearch'

let cached: SearchProvider | null = null
let pending: Promise<SearchProvider> | null = null

function resolveName(): SearchProviderName {
  const raw = (process.env.SEARCH_PROVIDER || 'memory').toLowerCase()
  if (
    raw === 'memory' ||
    raw === 'meilisearch' ||
    raw === 'typesense' ||
    raw === 'elasticsearch'
  ) {
    return raw
  }
  return 'memory'
}

/**
 * Synchronous accessor — returns the cached instance, or constructs a
 * `MemorySearchProvider` synchronously if no async provider has been
 * resolved yet. Use this for hot paths where the search provider MUST be
 * available immediately. For the very first call, prefer
 * `getSearchProviderAsync()`.
 */
export function getSearchProvider(): SearchProvider {
  if (cached) return cached
  // No cached instance yet — return the memory provider immediately and
  // trigger an async resolution in the background so subsequent calls
  // return the real provider once it's ready.
  const name = resolveName()
  if (
    (name === 'meilisearch' && process.env.MEILISEARCH_URL) ||
    (name === 'typesense' && process.env.TYPESENSE_URL)
  ) {
    if (!pending) {
      pending = getSearchProviderAsync().catch(() => new MemorySearchProvider())
    }
    // Replace the cached instance once the async provider resolves.
    pending
      .then((q) => {
        cached = q
      })
      .catch(() => {
        /* keep memory fallback */
      })
  } else {
    if (name !== 'memory' && process.env.NODE_ENV !== 'production') {
      console.warn(
        `[search] SEARCH_PROVIDER=${name} but required env not set — falling back to memory`,
      )
    }
    if (name === 'elasticsearch' && process.env.NODE_ENV !== 'production') {
      console.warn(
        '[search] elasticsearch provider not yet implemented — falling back to memory',
      )
    }
  }
  cached = new MemorySearchProvider()
  return cached
}

/** Async accessor — instantiates the configured provider lazily. */
export async function getSearchProviderAsync(): Promise<SearchProvider> {
  if (cached) return cached
  const name = resolveName()
  try {
    if (name === 'meilisearch' && process.env.MEILISEARCH_URL) {
      const { MeilisearchSearchProvider } = await import(
        './providers/meilisearch'
      )
      cached = new MeilisearchSearchProvider()
    } else if (name === 'typesense' && process.env.TYPESENSE_URL) {
      const { TypesenseSearchProvider } = await import(
        './providers/typesense'
      )
      cached = new TypesenseSearchProvider()
    } else if (name === 'elasticsearch') {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          '[search] elasticsearch provider not yet implemented — falling back to memory',
        )
      }
      cached = new MemorySearchProvider()
    } else {
      if (name !== 'memory' && process.env.NODE_ENV !== 'production') {
        console.warn(
          `[search] SEARCH_PROVIDER=${name} but required env not set — falling back to memory`,
        )
      }
      cached = new MemorySearchProvider()
    }
  } catch (err) {
    console.error(
      `[search] failed to instantiate ${name} provider — falling back to memory:`,
      err,
    )
    cached = new MemorySearchProvider()
  }
  return cached
}

/** Returns the configured provider name (for admin / diagnostics). */
export function getSearchProviderName(): SearchProviderName {
  return resolveName()
}

/** Lists all known provider names (for admin UI). */
export function listSearchProviders(): SearchProviderName[] {
  return ['memory', 'meilisearch', 'typesense', 'elasticsearch']
}

/** Test-only escape hatch. */
export function resetSearchProviderCache(): void {
  cached = null
}
