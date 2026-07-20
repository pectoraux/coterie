/**
 * Search infrastructure — barrel.
 *
 * Coterie treats search as a pluggable infrastructure concern (like the
 * queue or storage providers). This barrel re-exports the full surface
 * area:
 *
 *   - Provider:  `SearchProvider`, `SearchDocument`, `SearchQuery`,
 *                `SearchResult`, `SearchHit`, `IndexConfig`
 *   - Factory:   `getSearchProvider`, `getSearchProviderAsync`,
 *                `getSearchProviderName`, `listSearchProviders`
 *   - Service:   `searchService` (the domain-level facade)
 *   - Indices:   `PROFILE_INDEX`, `USER_INDEX`, `LOTTERY_INDEX`
 *
 * Server-only.
 */

export type {
  SearchProvider,
  SearchDocument,
  SearchQuery,
  SearchResult,
  SearchHit,
  IndexConfig,
} from './provider'

export {
  getSearchProvider,
  getSearchProviderAsync,
  getSearchProviderName,
  listSearchProviders,
  resetSearchProviderCache,
  type SearchProviderName,
} from './registry'

export {
  searchService,
  PROFILE_INDEX,
  USER_INDEX,
  LOTTERY_INDEX,
} from './service'
