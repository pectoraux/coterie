import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import {
  advanceApplication,
  NotFoundError,
} from '@/lib/domain-engine/state-machines'
import { subscriptionEngine } from '@/lib/domain-engine/subscription-engine'
import { eventBus } from '@/lib/events/bus'
import { notify } from '@/lib/notifications'
import { auditLog } from '@/lib/audit'
import {
  newIdempotencyKey,
  newCorrelationId,
  newRequestId,
} from '@/lib/crypto'
import type { ApplicationStatus } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * Map the new `Application.state` enum to the legacy `status` field the UI
 * expects:
 *   draft | submitted        → 'pending'
 *   negotiating              → 'countered'
 *   accepted                 → 'accepted'
 *   rejected                 → 'rejected'
 *   expired                  → 'rejected'
 *   cancelled                → 'rejected'
 */
function stateToStatus(state: string): ApplicationStatus {
  switch (state) {
    case 'accepted':
      return 'accepted'
    case 'rejected':
    case 'expired':
    case 'cancelled':
      return 'rejected'
    case 'negotiating':
      return 'countered'
    default:
      return 'pending'
  }
}

/** Pull the most recent owner counter-offer (if any) as the `counterPrice`. */
function latestOwnerCounter(
  counters: Array<{ amount: number; by: string; createdAt: Date }>,
): number | null {
  const ownerCounters = counters.filter((c) => c.by === 'owner')
  if (ownerCounters.length === 0) return null
  return ownerCounters.sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0].amount
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [outgoing, incoming] = await Promise.all([
      db.application.findMany({
        where: { applicantId: me.id },
        include: {
          profile: {
            include: { owner: { select: { id: true, name: true, avatarUrl: true } } },
          },
          counters: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      db.application.findMany({
        where: { profile: { ownerId: me.id } },
        include: {
          applicant: {
            select: { id: true, name: true, handle: true, avatarUrl: true },
          },
          profile: {
            include: { owner: { select: { id: true, name: true, avatarUrl: true } } },
          },
          counters: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    return NextResponse.json({
      outgoing: outgoing.map((a) => ({
        id: a.id,
        profileId: a.profileId,
        applicantId: a.applicantId,
        duration: a.duration,
        slotsRequested: a.slotsRequested,
        exclusiveAll: a.exclusiveAll,
        offeredPrice: a.offeredPrice,
        message: a.message,
        status: stateToStatus(a.state),
        awardedSlots: a.awardedSlots,
        counterPrice: latestOwnerCounter(a.counters),
        createdAt: a.createdAt.toISOString(),
        profile: a.profile
          ? {
              id: a.profile.id,
              tagline: a.profile.tagline,
              ownerId: a.profile.ownerId,
              owner: {
                name: a.profile.owner.name,
                avatarUrl: a.profile.owner.avatarUrl,
              },
            }
          : null,
      })),
      incoming: incoming.map((a) => ({
        id: a.id,
        profileId: a.profileId,
        applicantId: a.applicantId,
        applicant: {
          id: a.applicant.id,
          name: a.applicant.name,
          handle: a.applicant.handle,
          avatarUrl: a.applicant.avatarUrl,
          ratingAvg: 4.5,
        },
        duration: a.duration,
        slotsRequested: a.slotsRequested,
        exclusiveAll: a.exclusiveAll,
        offeredPrice: a.offeredPrice,
        message: a.message,
        status: stateToStatus(a.state),
        awardedSlots: a.awardedSlots,
        counterPrice: latestOwnerCounter(a.counters),
        createdAt: a.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/applications]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('application.create')
    const body = await req.json()
    const {
      profileId,
      duration = 'monthly',
      slotsRequested = 1,
      exclusiveAll = false,
      offeredPrice = null,
      message = null,
    } = body as {
      profileId: string
      duration?: string
      slotsRequested?: number
      exclusiveAll?: boolean
      offeredPrice?: number | null
      message?: string | null
    }

    const profile = await db.profile.findUnique({ where: { id: profileId } })
    if (!profile) {
      return NextResponse.json(
        { error: 'Profile not found', requestId },
        { status: 404 },
      )
    }

    const idempotencyKey = newIdempotencyKey('app')
    const correlationId = newCorrelationId()

    // Create the application in `draft`, then advance to `submitted` through
    // the state machine (emits `ApplicationSubmitted`).
    const created = await db.application.create({
      data: {
        profileId,
        applicantId: me.id,
        state: 'draft',
        duration,
        slotsRequested,
        exclusiveAll,
        offeredPrice,
        message,
        idempotencyKey,
        expiresAt: new Date(Date.now() + 14 * 86400000),
      },
    })

    const submitted = await advanceApplication(null, created.id, 'submit', {
      actorId: me.id,
      correlationId,
    })

    await auditLog({
      action: 'application.create',
      entityType: 'Application',
      entityId: created.id,
      actorId: me.id,
      requestId,
      correlationId,
      after: {
        profileId,
        duration,
        slotsRequested,
        exclusiveAll,
        offeredPrice,
        state: submitted.state,
      },
    })

    return NextResponse.json({
      application: {
        id: created.id,
        profileId: created.profileId,
        applicantId: created.applicantId,
        duration: created.duration,
        slotsRequested: created.slotsRequested,
        exclusiveAll: created.exclusiveAll,
        offeredPrice: created.offeredPrice,
        message: created.message,
        status: stateToStatus(created.state),
        awardedSlots: created.awardedSlots,
        counterPrice: null,
        createdAt: created.createdAt.toISOString(),
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/applications]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Decide on an incoming application (accept / reject / counter)
export async function PATCH(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('application.review')
    const body = await req.json()
    const {
      id,
      action,
      awardedSlots,
      counterPrice,
    } = body as {
      id: string
      action: 'accept' | 'reject' | 'counter'
      awardedSlots?: number
      counterPrice?: number
    }

    const app = await db.application.findUnique({
      where: { id },
      include: {
        profile: true,
        applicant: { select: { id: true, name: true } },
      },
    })
    if (!app) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }
    if (app.profile.ownerId !== me.id) {
      return NextResponse.json(
        { error: 'Not authorized', requestId },
        { status: 403 },
      )
    }

    const correlationId = newCorrelationId()
    let updated
    if (action === 'accept') {
      const slots = awardedSlots ?? app.slotsRequested
      const price =
        app.offeredPrice ??
        (app.duration === 'yearly'
          ? app.profile.yearlyPrice
          : app.profile.monthlyPrice)

      // Advance the application → accepted (emits ApplicationAccepted).
      updated = await advanceApplication(null, id, 'accept', {
        actorId: me.id,
        correlationId,
        awardedSlots: slots,
        pricePerCycle: price,
      })

      // Activate the partnership via the subscription engine (creates
      // Partnership + MonthlyCycles, processes cycle #1).
      try {
        await subscriptionEngine.activatePartnership(id, me.id)
      } catch (err) {
        // The application was accepted but cycle #1 may have failed — log and
        // continue. The partnership row still exists for the UI to display.
        console.error('[applications PATCH] activatePartnership failed:', err)
      }

      try {
        await notify(app.applicantId, {
          type: 'application_accepted',
          title: 'Application accepted',
          body: `Your application to ${app.profile.tagline} was accepted.`,
          data: { applicationId: id },
        })
      } catch {
        // best-effort
      }
    } else if (action === 'reject') {
      updated = await advanceApplication(null, id, 'reject', {
        actorId: me.id,
        correlationId,
      })
      try {
        await notify(app.applicantId, {
          type: 'application_rejected',
          title: 'Application update',
          body: `Your application to ${app.profile.tagline} was not accepted.`,
          data: { applicationId: id },
        })
      } catch {
        // best-effort
      }
    } else if (action === 'counter') {
      // Move to negotiating + record the owner's counter-offer.
      updated = await advanceApplication(null, id, 'negotiate', {
        actorId: me.id,
        correlationId,
        awardedSlots: awardedSlots ?? app.slotsRequested,
        pricePerCycle: counterPrice ?? app.offeredPrice ?? app.profile.monthlyPrice,
      })
      if (counterPrice != null) {
        await db.counterOffer.create({
          data: {
            applicationId: id,
            amount: counterPrice,
            awardedSlots: awardedSlots ?? null,
            by: 'owner',
          },
        })
      }
      // Emit a follow-on event so handlers can react.
      await db.$transaction(async (tx) => {
        await eventBus.append(tx, {
          eventType: 'ApplicationCountered',
          aggregateType: 'Application',
          aggregateId: id,
          actorId: me.id,
          applicationId: id,
          payload: {
            applicationId: id,
            by: 'owner',
            counterPrice,
            awardedSlots: awardedSlots ?? null,
          },
          metadata: { correlationId },
        })
      })
      try {
        await notify(app.applicantId, {
          type: 'application_countered',
          title: 'Counter-offer received',
          body: `The owner countered your application at ${counterPrice ?? 'a new price'}.`,
          data: { applicationId: id },
        })
      } catch {
        // best-effort
      }
    } else {
      return NextResponse.json(
        { error: 'Unknown action', requestId },
        { status: 400 },
      )
    }

    await auditLog({
      action: `application.${action}`,
      entityType: 'Application',
      entityId: id,
      actorId: me.id,
      requestId,
      correlationId,
      after: { state: updated.state, awardedSlots, counterPrice },
    })

    return NextResponse.json({
      application: {
        id: updated.id,
        state: updated.state,
        status: stateToStatus(updated.state),
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }
    console.error('[PATCH /api/applications]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
