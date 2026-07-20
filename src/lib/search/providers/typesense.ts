/**
 * TypesenseSearchProvider — stub for future implementation.
 *
 * The interface is fully implemented but every method throws "not
 * configured" if `TYPESENSE_URL` / `TYPESENSE_API_KEY` are unset, so the
 * factory can safely wire this provider in. Once the `typesense` npm
 * package is installed + a real adapter is needed, replace the throw stubs
 * with calls to the Typesense Collection API:
 *
 *   - `index`     → POST /collections/:name/documents?action=upsert (bulk)
 *   - `upsert`    → POST /collections/:name/documents?action=upsert
 *   - `delete`    → DELETE /collections/:name/documents/:id
 *   - `search`    → GET /collections/:name/documents/search?q=…&query_by=…
 *                   - `filters`   → `filter_by=attr:=value AND …`
 *                   - `facets`    → `facet_by=attr1,attr2`
 *                   - `page`/`limit` → `page=N&per_page=M`
 *                   - `sort`      → `sort_by=field:order`
 *                   - `geo`       → `filter_by=location:(lat,lng,radiusKm)`
 *                   - `highlight` → `highlight_full_fields=field1,field2`
 *                   - `typoTolerance` → `num_typos=2` (per-field overrides supported)
 *   - `createIndex` → PUT /collections with `fields[]` schema
 *   - `deleteIndex` → DELETE /collections/:name
 *   - `getStats`    → GET /collections/:name
 *
 * See https://typesense.org/docs/latest/api/ for the full reference.
 *
 * Server-only.
 */

import type {
  SearchDocument,
  SearchProvider,
  SearchQuery,
  SearchResult,
  IndexConfig,
} from '../provider'

function notConfigured(method: string): never {
  throw new Error(
    `TypesenseSearchProvider.${method}: TYPESENSE_URL / TYPESENSE_API_KEY not set — ` +
      `install the \`typesense\` npm package and configure env to enable this provider. ` +
      `See the file header for the API mapping.`,
  )
}

function isConfigured(): boolean {
  return Boolean(process.env.TYPESENSE_URL && process.env.TYPESENSE_API_KEY)
}

export class TypesenseSearchProvider implements SearchProvider {
  readonly name = 'typesense'

  async index(_indexName: string, _documents: SearchDocument[]): Promise<void> {
    if (!isConfigured()) notConfigured('index')
    // When implementing: `POST /collections/${indexName}/documents?action=upsert`
    // with body = JSON.stringify(documents). Bulk upsert via the
    // `action=upsert` query param replaces existing docs by id.
    notConfigured('index')
  }

  async upsert(_indexName: string, _document: SearchDocument): Promise<void> {
    if (!isConfigured()) notConfigured('upsert')
    notConfigured('upsert')
  }

  async delete(_indexName: string, _documentId: string): Promise<void> {
    if (!isConfigured()) notConfigured('delete')
    notConfigured('delete')
  }

  async search(_query: SearchQuery): Promise<SearchResult> {
    if (!isConfigured()) notConfigured('search')
    notConfigured('search')
  }

  async createIndex(_indexName: string, _config?: IndexConfig): Promise<void> {
    if (!isConfigured()) notConfigured('createIndex')
    notConfigured('createIndex')
  }

  async deleteIndex(_indexName: string): Promise<void> {
    if (!isConfigured()) notConfigured('deleteIndex')
    notConfigured('deleteIndex')
  }

  async getStats(_indexName: string): Promise<{
    documentCount: number
    sizeBytes?: number
  }> {
    if (!isConfigured()) notConfigured('getStats')
    notConfigured('getStats')
  }
}
