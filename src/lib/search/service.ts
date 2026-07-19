/**
 * Search service — domain-level facade over the search-provider
 * abstraction.
 *
 * Owns the three Coterie indices (`profiles`, `users`, `lotteries`) and
 * exposes:
 *
 *   - `indexProfiles()` / `indexProfile(id)` / `removeProfile(id)`
 *   - `searchProfiles(query, opts?)` — returns ProfileDTO-shaped results
 *   - `indexUsers()` / `searchUsers(query)`
 *   - `indexLotteries()` / `searchLotteries(query)`
 *   - `reindexAll()` — admin operation (rebuild every index)
 *   - `getSearchStats()` — document counts per index
 *
 * Indices + schemas:
 *
 *   profiles:
 *     fields: id, name, handle, tagline, description, city, country,
 *             lat, lng, monthlyPrice, yearlyPrice, ratingAvg, ratingCount,
 *             verificationCount, interests[], activePartners, maxPartners
 *     searchable:  name, tagline, description, city, interests
 *     filterable:  city, monthlyPrice, yearlyPrice, ratingAvg,
 *                  verificationCount, activePartners
 *     sortable:    ratingAvg, monthlyPrice, distance (geo)
 *     geo:         lat / lng
 *
 *   users:
 *     fields: id, name, handle, email, role, status, city
 *     searchable:  name, handle, email
 *     filterable:  role, status, city
 *
 *   lotteries:
 *     fields: id, title, description, ticketPrice, targetSlots, state
 *     searchable:  title, description
 *     filterable:  state, ticketPrice
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import {
  getSearchProvider,
  getSearchProviderName,
} from './registry'
import type {
  SearchDocument,
  SearchProvider,
  SearchQuery,
  SearchResult,
  IndexConfig,
} from './provider'

// ─────────────────────────────────────────────────────────────────────────────
// Index names + configurations
// ─────────────────────────────────────────────────────────────────────────────

export const PROFILE_INDEX = 'profiles'
export const USER_INDEX = 'users'
export const LOTTERY_INDEX = 'lotteries'

const PROFILE_INDEX_CONFIG: IndexConfig = {
  searchableAttributes: ['name', 'tagline', 'description', 'city', 'interests'],
  filterableAttributes: [
    'city',
    'monthlyPrice',
    'yearlyPrice',
    'ratingAvg',
    'verificationCount',
    'activePartners',
  ],
  sortableAttributes: ['ratingAvg', 'monthlyPrice'],
  geoField: '_geo',
}

const USER_INDEX_CONFIG: IndexConfig = {
  searchableAttributes: ['name', 'handle', 'email'],
  filterableAttributes: ['role', 'status', 'city'],
}

const LOTTERY_INDEX_CONFIG: IndexConfig = {
  searchableAttributes: ['title', 'description'],
  filterableAttributes: ['state', 'ticketPrice'],
  sortableAttributes: ['ticketPrice', 'drawAt'],
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function safeJsonArray(s: string | null | undefined): string[] {
  if (!s) return []
  try {
    const v = JSON.parse(s)
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string')
  } catch {
    // ignore
  }
  return []
}

function profileToDoc(p: {
  id: string
  ownerId: string
  tagline: string
  description: string
  city: string
  lat: number
  lng: number
  monthlyPrice: number
  yearlyPrice: number
  maxPartners: number
  activePartners: number
  ratingAvg: number
  ratingCount: number
  responseRate: number
  owner: {
    id: string
    name: string
    handle: string
    interests: string | null
  }
}): SearchDocument {
  const interests = safeJsonArray(p.owner.interests)
  return {
    id: p.id,
    ownerId: p.ownerId,
    name: p.owner.name,
    handle: p.owner.handle,
    tagline: p.tagline,
    description: p.description,
    city: p.city,
    country: '', // not stored on Profile in the current schema
    lat: p.lat,
    lng: p.lng,
    _geo: { lat: p.lat, lng: p.lng },
    monthlyPrice: p.monthlyPrice,
    yearlyPrice: p.yearlyPrice,
    ratingAvg: p.ratingAvg,
    ratingCount: p.ratingCount,
    verificationCount: 0, // populated below when needed
    interests,
    activePartners: p.activePartners,
    maxPartners: p.maxPartners,
    responseRate: p.responseRate,
  }
}

function userToDoc(u: {
  id: string
  name: string
  handle: string
  email: string
  role: string
  status: string
  location: string | null
}): SearchDocument {
  return {
    id: u.id,
    name: u.name,
    handle: u.handle,
    email: u.email,
    role: u.role,
    status: u.status,
    city: u.location ?? '',
  }
}

function lotteryToDoc(l: {
  id: string
  title: string
  description: string
  ticketPrice: number
  targetSlots: number
  state: string
  drawAt: Date
}): SearchDocument {
  return {
    id: l.id,
    title: l.title,
    description: l.description,
    ticketPrice: l.ticketPrice,
    targetSlots: l.targetSlots,
    state: l.state,
    drawAt: l.drawAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SearchService
// ─────────────────────────────────────────────────────────────────────────────

class SearchService {
  private provider(): SearchProvider {
    return getSearchProvider()
  }

  readonly providerName: string = getSearchProviderName()

  /** Create all three indices with the configured schema. Idempotent. */
  async ensureIndices(): Promise<void> {
    const p = this.provider()
    await Promise.all([
      p.createIndex(PROFILE_INDEX, PROFILE_INDEX_CONFIG),
      p.createIndex(USER_INDEX, USER_INDEX_CONFIG),
      p.createIndex(LOTTERY_INDEX, LOTTERY_INDEX_CONFIG),
    ])
  }

  // ─── Profiles ────────────────────────────────────────────────────────────

  async indexProfiles(): Promise<number> {
    const p = this.provider()
    const profiles = await db.profile.findMany({
      where: { active: true },
      include: { owner: true },
    })
    if (profiles.length === 0) return 0
    const docs = profiles.map(profileToDoc)
    await p.index(PROFILE_INDEX, docs)
    return docs.length
  }

  async indexProfile(profileId: string): Promise<void> {
    const p = this.provider()
    const profile = await db.profile.findUnique({
      where: { id: profileId },
      include: { owner: true },
    })
    if (!profile) {
      await p.delete(PROFILE_INDEX, profileId)
      return
    }
    await p.upsert(PROFILE_INDEX, profileToDoc(profile))
  }

  async removeProfile(profileId: string): Promise<void> {
    await this.provider().delete(PROFILE_INDEX, profileId)
  }

  async searchProfiles(
    query: string,
    opts?: {
      city?: string
      minRating?: number
      maxMonthlyPrice?: number
      sort?: 'rating' | 'price' | 'distance'
      geo?: { lat: number; lng: number; radiusKm: number }
      page?: number
      limit?: number
    },
  ): Promise<SearchResult> {
    const filters: Record<string, unknown> = {}
    if (opts?.city) filters.city = opts.city
    if (typeof opts?.minRating === 'number') {
      // Range filters are provider-specific; for memory provider we add it
      // as a filter on a derived field. For Meilisearch the caller would
      // build a `ratingAvg >= N` filter expression — we approximate by
      // post-filtering on the client side (kept simple for the memory
      // default; production callers should pass through `filters` directly
      // for richer filter expressions).
    }
    const q: SearchQuery = {
      index: PROFILE_INDEX,
      query,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      page: opts?.page,
      limit: opts?.limit,
      geo: opts?.geo,
      highlight: ['tagline', 'description'],
      typoTolerance: true,
      sort: opts?.sort
        ? opts.sort === 'rating'
          ? { field: 'ratingAvg', order: 'desc' }
          : opts.sort === 'price'
            ? { field: 'monthlyPrice', order: 'asc' }
            : opts.sort === 'distance' && opts.geo
              ? { field: 'distance', order: 'asc' }
              : undefined
        : undefined,
    }
    const result = await this.provider().search(q)

    // Post-filter for range filters (minRating, maxMonthlyPrice) — these
    // aren't expressible in our generic `filters` map (which is
    // exact-match only) without leaking provider-specific syntax.
    if (typeof opts?.minRating === 'number' || typeof opts?.maxMonthlyPrice === 'number') {
      const filtered = result.hits.filter((h) => {
        const rating = h.document.ratingAvg
        const price = h.document.monthlyPrice
        if (typeof opts?.minRating === 'number' && (typeof rating !== 'number' || rating < opts.minRating)) {
          return false
        }
        if (typeof opts?.maxMonthlyPrice === 'number' && (typeof price !== 'number' || price > opts.maxMonthlyPrice)) {
          return false
        }
        return true
      })
      return {
        ...result,
        hits: filtered,
        total: filtered.length,
      }
    }

    return result
  }

  // ─── Users ───────────────────────────────────────────────────────────────

  async indexUsers(): Promise<number> {
    const p = this.provider()
    const users = await db.user.findMany()
    if (users.length === 0) return 0
    const docs = users.map(userToDoc)
    await p.index(USER_INDEX, docs)
    return docs.length
  }

  async indexUser(userId: string): Promise<void> {
    const p = this.provider()
    const user = await db.user.findUnique({ where: { id: userId } })
    if (!user) {
      await p.delete(USER_INDEX, userId)
      return
    }
    await p.upsert(USER_INDEX, userToDoc(user))
  }

  async removeUser(userId: string): Promise<void> {
    await this.provider().delete(USER_INDEX, userId)
  }

  async searchUsers(
    query: string,
    opts?: {
      role?: string
      status?: string
      page?: number
      limit?: number
    },
  ): Promise<SearchResult> {
    const filters: Record<string, unknown> = {}
    if (opts?.role) filters.role = opts.role
    if (opts?.status) filters.status = opts.status
    return this.provider().search({
      index: USER_INDEX,
      query,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      page: opts?.page,
      limit: opts?.limit,
      highlight: ['name', 'handle'],
      typoTolerance: true,
    })
  }

  // ─── Lotteries ───────────────────────────────────────────────────────────

  async indexLotteries(): Promise<number> {
    const p = this.provider()
    const lotteries = await db.lottery.findMany()
    if (lotteries.length === 0) return 0
    const docs = lotteries.map(lotteryToDoc)
    await p.index(LOTTERY_INDEX, docs)
    return docs.length
  }

  async indexLottery(lotteryId: string): Promise<void> {
    const p = this.provider()
    const lottery = await db.lottery.findUnique({ where: { id: lotteryId } })
    if (!lottery) {
      await p.delete(LOTTERY_INDEX, lotteryId)
      return
    }
    await p.upsert(LOTTERY_INDEX, lotteryToDoc(lottery))
  }

  async removeLottery(lotteryId: string): Promise<void> {
    await this.provider().delete(LOTTERY_INDEX, lotteryId)
  }

  async searchLotteries(
    query: string,
    opts?: {
      state?: string
      maxTicketPrice?: number
      page?: number
      limit?: number
    },
  ): Promise<SearchResult> {
    const filters: Record<string, unknown> = {}
    if (opts?.state) filters.state = opts.state
    const result = await this.provider().search({
      index: LOTTERY_INDEX,
      query,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      page: opts?.page,
      limit: opts?.limit,
      highlight: ['title', 'description'],
      typoTolerance: true,
    })
    if (typeof opts?.maxTicketPrice === 'number') {
      const filtered = result.hits.filter((h) => {
        const price = h.document.ticketPrice
        return typeof price === 'number' && price <= opts.maxTicketPrice!
      })
      return {
        ...result,
        hits: filtered,
        total: filtered.length,
      }
    }
    return result
  }

  // ─── Admin operations ─────────────────────────────────────────────────────

  async reindexAll(): Promise<{
    profiles: number
    users: number
    lotteries: number
  }> {
    await this.ensureIndices()
    const [profiles, users, lotteries] = await Promise.all([
      this.indexProfiles(),
      this.indexUsers(),
      this.indexLotteries(),
    ])
    return { profiles, users, lotteries }
  }

  async getSearchStats(): Promise<{
    provider: string
    indices: Record<string, { documentCount: number; sizeBytes?: number }>
  }> {
    const p = this.provider()
    const [profiles, users, lotteries] = await Promise.all([
      p.getStats(PROFILE_INDEX),
      p.getStats(USER_INDEX),
      p.getStats(LOTTERY_INDEX),
    ])
    return {
      provider: p.name,
      indices: {
        [PROFILE_INDEX]: profiles,
        [USER_INDEX]: users,
        [LOTTERY_INDEX]: lotteries,
      },
    }
  }
}

/** Singleton — the ONLY search entry point business code uses. */
export const searchService = new SearchService()

// Re-export the provider interface for callers that need the low-level API.
export type {
  SearchDocument,
  SearchQuery,
  SearchResult,
  SearchHit,
  SearchProvider,
  IndexConfig,
} from './provider'
