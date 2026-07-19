/**
 * Search API — provider-agnostic search across the `profiles`, `users`,
 * and `lotteries` indices.
 *
 *   GET /api/search?q=sofia&index=profiles&limit=20&page=1
 *       &city=Accra&minRating=4&sort=rating
 *       &lat=5.6&lng=-0.19&radiusKm=20
 *
 * Authentication: requires an authenticated user (`requireUser`). The
 * `users` index is restricted to admins (it exposes emails).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, requireRole, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { searchService } from '@/lib/search/service'
import type { SearchHit } from '@/lib/search/provider'

export const dynamic = 'force-dynamic'

const VALID_INDICES = new Set(['profiles', 'users', 'lotteries'])

function mapHit(hit: SearchHit) {
  return {
    id: hit.id,
    score: hit.score,
    document: hit.document,
    highlight: hit.highlight,
  }
}

export async function GET(req: Request) {
  const requestId = newRequestId()
  let me
  try {
    me = await requireUser()
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const url = new URL(req.url)
    const q = url.searchParams.get('q') ?? ''
    const index = url.searchParams.get('index') ?? 'profiles'

    if (!VALID_INDICES.has(index)) {
      return NextResponse.json(
        {
          error: `Invalid index '${index}'. Valid: ${[...VALID_INDICES].join(', ')}`,
          requestId,
        },
        { status: 400 },
      )
    }

    // The `users` index exposes emails — restrict to admins.
    if (index === 'users') {
      try {
        await requireRole('ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'FINANCE')
      } catch (e) {
        const status = e instanceof AuthError ? e.statusCode : 500
        return NextResponse.json(
          { error: e instanceof Error ? e.message : 'Forbidden', requestId },
          { status },
        )
      }
    }

    const limit = Number(url.searchParams.get('limit') ?? 20)
    const page = Number(url.searchParams.get('page') ?? 1)
    const city = url.searchParams.get('city') ?? undefined
    const minRatingRaw = url.searchParams.get('minRating')
    const minRating = minRatingRaw ? Number(minRatingRaw) : undefined
    const maxPriceRaw = url.searchParams.get('maxPrice')
    const maxPrice = maxPriceRaw ? Number(maxPriceRaw) : undefined
    const state = url.searchParams.get('state') ?? undefined
    const role = url.searchParams.get('role') ?? undefined
    const userStatus = url.searchParams.get('userStatus') ?? undefined
    const sort = (url.searchParams.get('sort') ?? undefined) as
      | 'rating'
      | 'price'
      | 'distance'
      | undefined
    const lat = url.searchParams.get('lat')
    const lng = url.searchParams.get('lng')
    const radiusKm = url.searchParams.get('radiusKm')
    const geo =
      lat && lng && radiusKm
        ? {
            lat: Number(lat),
            lng: Number(lng),
            radiusKm: Number(radiusKm),
          }
        : undefined

    let result
    if (index === 'profiles') {
      result = await searchService.searchProfiles(q, {
        city,
        minRating,
        maxMonthlyPrice: maxPrice,
        sort,
        geo,
        page,
        limit,
      })
    } else if (index === 'users') {
      result = await searchService.searchUsers(q, {
        role,
        status: userStatus,
        page,
        limit,
      })
    } else {
      result = await searchService.searchLotteries(q, {
        state,
        maxTicketPrice: maxPrice,
        page,
        limit,
      })
    }

    return NextResponse.json({
      index,
      query: q,
      hits: result.hits.map(mapHit),
      total: result.total,
      page: result.page,
      limit: result.limit,
      facets: result.facets,
      processingTimeMs: result.processingTimeMs,
      requestId,
      requestedBy: me.id,
    })
  } catch (err) {
    console.error('[GET /api/search]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

/**
 * POST /api/search { action: 'reindex' | 'ensure' }
 *
 * Admin-only maintenance endpoint. `reindex` rebuilds all three indices;
 * `ensure` just creates them with the configured schema (no-op if they
 * already exist).
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  let me
  try {
    me = await requireRole('ADMIN', 'SUPER_ADMIN')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'reindex' | 'ensure'
    }
    const action = body.action ?? 'ensure'
    if (action === 'reindex') {
      const counts = await searchService.reindexAll()
      return NextResponse.json({
        ok: true,
        action: 'reindex',
        counts,
        requestedBy: me.id,
      })
    }
    await searchService.ensureIndices()
    return NextResponse.json({
      ok: true,
      action: 'ensure',
      requestedBy: me.id,
    })
  } catch (err) {
    console.error('[POST /api/search]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
