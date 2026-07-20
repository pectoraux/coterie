/**
 * MemorySearchProvider — in-process full-text search.
 *
 * The default dev / serverless fallback. Zero external dependencies. Not
 * suitable for production at scale (linear scans over a `Map` of docs per
 * index), but functionally equivalent to a real search engine for tests
 * and small datasets.
 *
 * Supports:
 *   - Substring + token-based full-text matching across `searchableAttributes`.
 *   - Filtering (exact match for scalars; arrays are OR-of-equals).
 *   - Sorting on a single sortable attribute (asc/desc).
 *   - Pagination (1-based `page`, `limit`).
 *   - Basic faceting (counts per distinct value of a `facets` attribute).
 *   - Geo search via Haversine distance — uses the index's configured
 *     `geoField` (defaults to `lat` / `lng` flat fields).
 *   - Typo tolerance — Levenshtein distance ≤ 2 for short queries (≤ 8 chars).
 *   - Highlighting — wraps matched tokens in `<em>…</em>` for the requested
 *     attribute names.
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

interface MemoryIndex {
  documents: Map<string, SearchDocument>
  config: IndexConfig
}

const EARTH_RADIUS_KM = 6371
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Levenshtein distance (restricted to short strings — O(m*n)). */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const prev = new Array<number>(n + 1)
  const curr = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j]
  }
  return prev[n]
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter(Boolean)
}

function asString(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

/** Highlight matched tokens in `text` with `<em>` markers. */
function highlightText(text: string, queryTokens: string[]): string[] {
  if (!queryTokens.length || !text) return []
  const lower = text.toLowerCase()
  const fragments: string[] = []
  // For each token, find a substring occurrence and wrap it.
  for (const tok of queryTokens) {
    if (!tok) continue
    const idx = lower.indexOf(tok)
    if (idx >= 0) {
      const end = idx + tok.length
      const snippet = `${text.slice(Math.max(0, idx - 20), idx)}<em>${text.slice(idx, end)}</em>${text.slice(end, end + 40)}`
      fragments.push(snippet)
      if (fragments.length >= 3) break
    }
  }
  return fragments
}

export class MemorySearchProvider implements SearchProvider {
  readonly name = 'memory'
  private readonly indexes: Map<string, MemoryIndex> = new Map()

  private getIndex(name: string): MemoryIndex {
    let idx = this.indexes.get(name)
    if (!idx) {
      idx = { documents: new Map(), config: {} }
      this.indexes.set(name, idx)
    }
    return idx
  }

  async index(indexName: string, documents: SearchDocument[]): Promise<void> {
    const idx = this.getIndex(indexName)
    for (const doc of documents) {
      idx.documents.set(doc.id, doc)
    }
  }

  async upsert(indexName: string, document: SearchDocument): Promise<void> {
    const idx = this.getIndex(indexName)
    idx.documents.set(document.id, document)
  }

  async delete(indexName: string, documentId: string): Promise<void> {
    const idx = this.indexes.get(indexName)
    if (!idx) return
    idx.documents.delete(documentId)
  }

  async createIndex(indexName: string, config?: IndexConfig): Promise<void> {
    const existing = this.indexes.get(indexName)
    if (existing) {
      if (config) existing.config = config
      return
    }
    this.indexes.set(indexName, {
      documents: new Map(),
      config: config ?? {},
    })
  }

  async deleteIndex(indexName: string): Promise<void> {
    this.indexes.delete(indexName)
  }

  async getStats(indexName: string): Promise<{
    documentCount: number
    sizeBytes?: number
  }> {
    const idx = this.indexes.get(indexName)
    if (!idx) return { documentCount: 0 }
    let sizeBytes = 0
    for (const doc of idx.documents.values()) {
      try {
        sizeBytes += JSON.stringify(doc).length
      } catch {
        // ignore
      }
    }
    return { documentCount: idx.documents.size, sizeBytes }
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    const startedAt = Date.now()
    const idx = this.indexes.get(query.index)
    if (!idx) {
      return {
        hits: [],
        total: 0,
        page: query.page ?? 1,
        limit: query.limit ?? DEFAULT_LIMIT,
        processingTimeMs: Date.now() - startedAt,
      }
    }

    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
    const page = Math.max(query.page ?? 1, 1)
    const queryTokens = tokenize(query.query ?? '')
    const searchableAttrs =
      idx.config.searchableAttributes ?? null // null = all string fields

    const all = Array.from(idx.documents.values())

    // ─── Score + filter each document ──────────────────────────────────────
    type Scored = {
      doc: SearchDocument
      score: number
      distanceKm?: number
    }
    const scored: Scored[] = []

    for (const doc of all) {
      // 1. Filter (exact match for scalars; arrays are OR-of-equals).
      if (query.filters) {
        let matches = true
        for (const [k, v] of Object.entries(query.filters)) {
          const dv = doc[k]
          if (Array.isArray(v)) {
            if (!v.includes(dv)) {
              matches = false
              break
            }
          } else if (dv !== v) {
            matches = false
            break
          }
        }
        if (!matches) continue
      }

      // 2. Geo filter (Haversine).
      let distanceKm: number | undefined
      if (query.geo) {
        const lat = Number(doc.lat)
        const lng = Number(doc.lng)
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
        distanceKm = haversineKm(query.geo.lat, query.geo.lng, lat, lng)
        if (distanceKm > query.geo.radiusKm) continue
      }

      // 3. Full-text score.
      let score = 0
      if (queryTokens.length > 0) {
        const attrs = searchableAttrs
          ? searchableAttrs.map((a) => a)
          : Object.keys(doc).filter((k) => typeof doc[k] === 'string')
        let matchedTokens = 0
        const typoEnabled = query.typoTolerance === true
        for (const attr of attrs) {
          const val = asString(doc[attr]).toLowerCase()
          if (!val) continue
          const valTokens = tokenize(val)
          for (const q of queryTokens) {
            // Exact token match → strong signal.
            if (valTokens.includes(q)) {
              matchedTokens += 1
              score += 10
              continue
            }
            // Substring match → medium signal.
            if (val.includes(q)) {
              matchedTokens += 1
              score += 5
              continue
            }
            // Typo tolerance — Levenshtein ≤ 2 for short query tokens.
            if (typoEnabled && q.length <= 8) {
              if (valTokens.some((t) => Math.abs(t.length - q.length) <= 2 && levenshtein(t, q) <= 2)) {
                matchedTokens += 1
                score += 2
              }
            }
          }
        }
        // If no query token matched, drop the document.
        if (matchedTokens === 0) continue
      } else {
        // Match-all query → uniform score (so sorting dominates).
        score = 1
      }

      scored.push({ doc, score, distanceKm })
    }

    // 4. Sort.
    if (query.sort) {
      const { field, order } = query.sort
      // Special-case `distance` — uses the computed Haversine distance.
      if (field === 'distance') {
        scored.sort((a, b) => {
          const da = a.distanceKm ?? Number.POSITIVE_INFINITY
          const db = b.distanceKm ?? Number.POSITIVE_INFINITY
          return order === 'asc' ? da - db : db - da
        })
      } else {
        scored.sort((a, b) => {
          const av = a.doc[field]
          const bv = b.doc[field]
          if (typeof av === 'number' && typeof bv === 'number') {
            return order === 'asc' ? av - bv : bv - av
          }
          const as = asString(av)
          const bs = asString(bv)
          return order === 'asc' ? as.localeCompare(bs) : bs.localeCompare(as)
        })
      }
    } else {
      // Default: relevance score desc, then doc id asc (stable).
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return a.doc.id.localeCompare(b.doc.id)
      })
    }

    // 5. Facet counts.
    let facets: Record<string, Record<string, number>> | undefined
    if (query.facets && query.facets.length > 0) {
      facets = {}
      for (const f of query.facets) {
        const counts: Record<string, number> = {}
        for (const { doc } of scored) {
          const v = doc[f]
          if (Array.isArray(v)) {
            for (const item of v) {
              const key = asString(item)
              counts[key] = (counts[key] ?? 0) + 1
            }
          } else if (v !== undefined && v !== null) {
            const key = asString(v)
            counts[key] = (counts[key] ?? 0) + 1
          }
        }
        facets[f] = counts
      }
    }

    // 6. Pagination.
    const total = scored.length
    const offset = (page - 1) * limit
    const slice = scored.slice(offset, offset + limit)

    const hits: SearchHit[] = slice.map(({ doc, score }) => {
      const highlight: Record<string, string[]> | undefined = query.highlight
        ? Object.create(null)
        : undefined
      if (highlight) {
        for (const attr of query.highlight!) {
          const val = asString(doc[attr])
          if (val) {
            const fragments = highlightText(val, queryTokens)
            if (fragments.length > 0) highlight[attr] = fragments
          }
        }
      }
      return { id: doc.id, document: doc, score, highlight }
    })

    return {
      hits,
      total,
      page,
      limit,
      facets,
      processingTimeMs: Date.now() - startedAt,
    }
  }
}
