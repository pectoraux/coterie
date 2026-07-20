/**
 * Search provider abstraction.
 *
 * Coterie's search infrastructure is provider-agnostic. Concrete providers
 * live under `./providers/*`:
 *
 *   - `MemorySearchProvider` — in-process full-text search (dev fallback,
 *     zero external dependencies). Default.
 *   - `MeilisearchSearchProvider` — Meilisearch (`meilisearch` npm pkg).
 *   - `TypesenseSearchProvider` — stub for future implementation.
 *   - (future) `ElasticsearchSearchProvider`.
 *
 * The interface models a generic document-search engine: index, upsert,
 * delete, search, plus index lifecycle (createIndex, deleteIndex, getStats).
 *
 * Server-only.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Documents & queries
// ─────────────────────────────────────────────────────────────────────────────

export type SearchDocument = {
  id: string
  [key: string]: unknown
}

export interface SearchQuery {
  /** Index name to search (e.g. `profiles`, `users`, `lotteries`). */
  index: string
  /** Free-text query string. Empty string → match-all (filter-only). */
  query: string
  /** Attribute → value filters (exact match for scalars; arrays are OR). */
  filters?: Record<string, unknown>
  /** Attribute names to compute facet counts for. */
  facets?: string[]
  /** 1-based page number (default 1). */
  page?: number
  /** Page size (default 20, max 100). */
  limit?: number
  /** Sort spec — first entry wins for engines that only support one. */
  sort?: { field: string; order: 'asc' | 'desc' }
  /** Geo filter: lat/lng + radius (km). The provider computes distance and
   * filters out documents outside the radius. */
  geo?: { lat: number; lng: number; radiusKm: number }
  /** Attribute names to highlight in the result (with `<em>` markers). */
  highlight?: string[]
  /** Enable typo tolerance (Levenshtein ≤ 2 for short queries). */
  typoTolerance?: boolean
}

export interface SearchHit {
  id: string
  document: SearchDocument
  /** Relevance score — provider-specific semantics. Higher = more relevant. */
  score?: number
  /** Highlighted fragments per attribute. */
  highlight?: Record<string, string[]>
}

export interface SearchResult {
  hits: SearchHit[]
  total: number
  page: number
  limit: number
  /** Facet value counts: `{ attributeName: { value: count } }`. */
  facets?: Record<string, Record<string, number>>
  processingTimeMs: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Index configuration
// ─────────────────────────────────────────────────────────────────────────────

export interface IndexConfig {
  /** Attributes to full-text-index. Empty = index all string attributes. */
  searchableAttributes?: string[]
  /** Attributes that can be filtered on (exact match). */
  filterableAttributes?: string[]
  /** Attributes that can be sorted on. */
  sortableAttributes?: string[]
  /** Name of the geo attribute (an object with `lat` + `lng`). */
  geoField?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider interface
// ─────────────────────────────────────────────────────────────────────────────

export interface SearchProvider {
  readonly name: string

  /** Bulk-index documents (replaces existing docs with the same id). */
  index(indexName: string, documents: SearchDocument[]): Promise<void>

  /** Index/update a single document. */
  upsert(indexName: string, document: SearchDocument): Promise<void>

  /** Remove a document from the index. */
  delete(indexName: string, documentId: string): Promise<void>

  /** The main search method. */
  search(query: SearchQuery): Promise<SearchResult>

  /** Create an index with the given configuration. Idempotent. */
  createIndex(indexName: string, config?: IndexConfig): Promise<void>

  /** Delete an index and all its documents. */
  deleteIndex(indexName: string): Promise<void>

  /** Stats for an index (document count + optional size in bytes). */
  getStats(indexName: string): Promise<{ documentCount: number; sizeBytes?: number }>
}
