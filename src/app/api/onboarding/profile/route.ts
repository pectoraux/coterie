import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

const HANDLE_RE = /^[a-z0-9_]{3,24}$/

// A small static city lookup so onboarding can derive lat/lng without a
// geocoding service. Falls back to (0,0) — the Profile model requires non-null
// lat/lng, but the value is informational only.
const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  accra: { lat: 5.6037, lng: -0.187 },
  'kumasi': { lat: 6.6666, lng: -1.6163 },
  lagos: { lat: 6.5244, lng: 3.3792 },
  nairobi: { lat: -1.2864, lng: 36.8172 },
  london: { lat: 51.5074, lng: -0.1278 },
  'new york': { lat: 40.7128, lng: -74.006 },
  'san francisco': { lat: 37.7749, lng: -122.4194 },
  tokyo: { lat: 35.6762, lng: 139.6503 },
  paris: { lat: 48.8566, lng: 2.3522 },
  rome: { lat: 41.9028, lng: 12.4964 },
  berlin: { lat: 52.52, lng: 13.405 },
  dubai: { lat: 25.2048, lng: 55.2708 },
}

function cityCoords(city: string): { lat: number; lng: number } {
  const key = city.trim().toLowerCase()
  return CITY_COORDS[key] ?? { lat: 0, lng: 0 }
}

/**
 * Step 3 of onboarding: update the user's name/handle/bio/location and create
 * their Profile row if they elected to be an owner (or both). Subscriber-only
 * users skip profile creation.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = await req.json().catch(() => ({}))
    const {
      name,
      handle,
      tagline,
      bio,
      city,
      lat,
      lng,
      profileType,
    } = body as {
      name?: string
      handle?: string
      tagline?: string
      bio?: string
      city?: string
      lat?: number
      lng?: number
      profileType?: 'owner' | 'subscriber' | 'both'
    }

    const trimmedHandle = (handle || '').trim().toLowerCase()
    const trimmedName = (name || '').trim()
    const trimmedTagline = (tagline || '').trim()
    const trimmedBio = (bio || '').trim()
    const trimmedCity = (city || '').trim()
    const type: 'owner' | 'subscriber' | 'both' = profileType || 'subscriber'

    if (!trimmedName || trimmedName.length < 2) {
      return problem(400, 'Name required', 'Please provide your name.', requestId)
    }
    if (!HANDLE_RE.test(trimmedHandle)) {
      return problem(
        400,
        'Invalid handle',
        'Handle must be 3–24 chars: lowercase letters, digits, underscore.',
        requestId,
      )
    }
    if (type !== 'subscriber' && !trimmedTagline) {
      return problem(400, 'Tagline required', 'Owners need a tagline.', requestId)
    }

    // Handle uniqueness — exclude the current user's own row.
    const clash = await db.user.findUnique({ where: { handle: trimmedHandle } })
    if (clash && clash.id !== me.id) {
      return problem(409, 'Handle taken', 'That handle is already in use.', requestId)
    }

    const coords =
      typeof lat === 'number' && typeof lng === 'number'
        ? { lat, lng }
        : cityCoords(trimmedCity)

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: me.id },
        data: {
          name: trimmedName,
          handle: trimmedHandle,
          bio: trimmedBio || null,
          location: trimmedCity || null,
          lat: coords.lat,
          lng: coords.lng,
        },
      })

      if (type === 'owner' || type === 'both') {
        // upsert so re-running onboarding step 3 doesn't conflict.
        const existing = await tx.profile.findUnique({ where: { ownerId: me.id } })
        if (existing) {
          await tx.profile.update({
            where: { id: existing.id },
            data: {
              tagline: trimmedTagline,
              description: trimmedBio || trimmedTagline,
              city: trimmedCity || 'Unknown',
              lat: coords.lat,
              lng: coords.lng,
            },
          })
        } else {
          await tx.profile.create({
            data: {
              ownerId: me.id,
              tagline: trimmedTagline,
              description: trimmedBio || trimmedTagline,
              city: trimmedCity || 'Unknown',
              lat: coords.lat,
              lng: coords.lng,
              monthlyPrice: 50,
              yearlyPrice: 500,
              maxPartners: 20,
              minDuration: 'monthly',
              hagglingEnabled: true,
              exclusivityOpen: true,
            },
          })
        }
      }
    })

    await auditLog({
      action: 'onboarding.profile',
      entityType: 'User',
      entityId: me.id,
      actorId: me.id,
      after: { name: trimmedName, handle: trimmedHandle, profileType: type, city: trimmedCity },
      outcome: 'success',
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/onboarding/profile]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
