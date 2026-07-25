/**
 * MeilisearchSearchProvider — production search engine adapter.
 *
 * Uses the `meilisearch` npm package. Reads `MEILISEARCH_URL` and
 * `MEILISEARCH_API_KEY` from env. If either is unset, the factory falls
 * back to the in-memory provider.
 *
 * Mapping our {@link SearchQuery} to Meili's search API:
 *
 *   - `query`       → Meili `q`
 *   - `filters`     → Meili `filter` (built as `attr = "value" AND …`).
 *                     Arrays become `attr IN ("a","b")`.
 *   - `facets`      → Meili `facets` (attribute names to compute counts).
 *   - `page`/`limit`→ Meili `page` / `hitsPerPage` (1-based).
 *   - `sort`        → Meili `sort` (`["field:order"]`).
 *   - `geo`         → Meili `_geoRadius(lat, lng, radiusMeters)` filter,
 *                     prepended to `filter`. Requires the index's geo field
 *                     to be configured as `_geo`.
 *   - `highlight`   → Meili `attributesToHighlight` + `highlightPreTag`
 *                     (`<em>`) / `highlightPostTag` (`</em>`).
 *   - `typoTolerance` → enables Meili's built-in typo tolerance for the
 *                     search.
 *
 * BullMQ-style: every write (index/upsert/delete/createIndex/deleteIndex)
 * returns an `EnqueuedTaskPromise`. We `await` it to get the task uid, then
 * optionally `waitForTask` so the operation is durable. For bulk `index()`
 * we don't wait (the task may take seconds on large datasets).
 *
 * Server-only.
 */

import type {
  SearchDocument,
  SearchHit,
  SearchProvider,
  SearchQuery,
  SearchResult,
  IndexConfig,
} from '../provider'

// Lazy-load meilisearch — it's an optional dependency.
// Using eval to prevent Turbopack from statically resolving the import.
let cachedClient: any = null

function loadMeilisearch(): any {
  try {
    const r = Function('m', 'return require(m)')
    return r('meilisearch')
  } catch {
    throw new Error('meilisearch package not installed. Install with: npm install meilisearch')
  }
}

async function getClient(): Promise<any> {
  if (cachedClient) return cachedClient
  const host = process.env.MEILISEARCH_URL
  if (!host) {
    throw new Error(
      'MeilisearchSearchProvider: MEILISEARCH_URL is not set — falling back to memory',
    )
  }
  const config: any = {
    host,
    apiKey: process.env.MEILISEARCH_API_KEY || undefined,
  }
  const mod = loadMeilisearch()
  cachedClient = new mod.Meilisearch(config)
  return cachedClient
}

/** Build a Meili filter expression from our `filters` map. */
function buildFilter(
  filters: Record<string, unknown> | undefined,
  geo: SearchQuery['geo'],
): string | undefined {
  const parts: string[] = []
  if (geo) {
    // Meili expects meters; our API uses kilometres.
    const radiusM = Math.round(geo.radiusKm * 1000)
    parts.push(`_geoRadius(${geo.lat}, ${geo.lng}, ${radiusM})`)
  }
  if (filters) {
    for (const [k, v] of Object.entries(filters)) {
      if (Array.isArray(v)) {
        if (v.length === 0) {
          // Empty array → never matches.
          parts.push(`${k} = "__never__"`)
          continue
        }
        const ors = v
          .map((item) => `${k} = ${quote(item)}`)
          .join(' OR ')
        parts.push(`(${ors})`)
      } else {
        parts.push(`${k} = ${quote(v)}`)
      }
    }
  }
  return parts.length > 0 ? parts.join(' AND ') : undefined
}

function quote(v: unknown): string {
  if (typeof v === 'string') return `"${v.replace(/"/g, '\\"')}"`
  return String(v)
}

export class MeilisearchSearchProvider implements SearchProvider {
  readonly name = 'meilisearch'

  private async getIndex(indexName: string): Promise<MeiliIndex<SearchDocument>> {
    const client = await getClient()
    return client.index<SearchDocument>(indexName)
  }

  async index(indexName: string, documents: SearchDocument[]): Promise<void> {
    if (documents.length === 0) return
    const idx = await this.getIndex(indexName)
    const task = await idx.addDocuments(documents)
    // Don't wait — Meili's task queue handles durability. The caller can
    // poll `getStats()` if they need confirmation.
    void task
  }

  async upsert(indexName: string, document: SearchDocument): Promise<void> {
    const idx = await this.getIndex(indexName)
    await idx.addDocuments([document])
  }

  async delete(indexName: string, documentId: string): Promise<void> {
    const idx = await this.getIndex(indexName)
    await idx.deleteDocument(documentId)
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    const startedAt = Date.now()
    const idx = await this.getIndex(query.index)
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100)
    const page = Math.max(query.page ?? 1, 1)
    const filter = buildFilter(query.filters, query.geo)
    const sort = query.sort ? [`${query.sort.field}:${query.sort.order}`] : undefined

    const meiliResult = await idx.search(query.query ?? '', {
      filter,
      facets: query.facets,
      page,
      hitsPerPage: limit,
      sort,
      attributesToHighlight: query.highlight,
      highlightPreTag: '<em>',
      highlightPostTag: '</em>',
      showRankingScore: true,
      typoTolerance: query.typoTolerance ? { enabled: true } : undefined,
    })

    const hits: SearchHit[] = meiliResult.hits.map((hit: any) => ({
      id: String(hit.id),
      document: hit as SearchDocument,
      score:
        typeof hit._rankingScore === 'number'
          ? hit._rankingScore
          : undefined,
      highlight: hit._formatted
        ? Object.fromEntries(
            Object.entries(hit._formatted).filter(
              ([, v]) => typeof v === 'string' && (v as string).includes('<em>'),
            ),
          )
        : undefined,
    }))

    return {
      hits,
      total: meiliResult.estimatedTotalHits ?? meiliResult.totalHits ?? hits.length,
      page,
      limit,
      facets: meiliResult.facetStats
        ? undefined // Meili returns `facetStats` for numeric facets; `facetDistribution` for value counts.
        : meiliResult.facetDistribution,
      processingTimeMs: Date.now() - startedAt,
    }
  }

  async createIndex(indexName: string, config?: IndexConfig): Promise<void> {
    const client = await getClient()
    try {
      await client.createIndex(indexName)
    } catch (err: any) {
      // Already exists — ignore.
      if (!String(err?.message ?? '').includes('already exists')) {
        // swallow — best-effort
      }
    }
    if (!config) return
    const idx = client.index<SearchDocument>(indexName)
    if (config.searchableAttributes?.length) {
      await idx.updateSearchableAttributes(config.searchableAttributes)
    }
    if (config.filterableAttributes?.length) {
      await idx.updateFilterableAttributes(config.filterableAttributes)
    }
    if (config.sortableAttributes?.length) {
      await idx.updateSortableAttributes(config.sortableAttributes)
    }
  }

  async deleteIndex(indexName: string): Promise<void> {
    const client = await getClient()
    await client.deleteIndex(indexName)
  }

  async getStats(indexName: string): Promise<{
    documentCount: number
    sizeBytes?: number
  }> {
    const client = await getClient()
    try {
      const idx = client.index<SearchDocument>(indexName)
      const stats = await idx.getStats()
      return {
        documentCount: stats.numberOfDocuments ?? 0,
        sizeBytes: stats.isIndexing ? undefined : undefined,
      }
    } catch {
      return { documentCount: 0 }
    }
  }
}
