import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { meetingService, MeetingError } from '@/lib/domain-engine/meeting-service'
import {
  contentHash,
  signProof,
  newRequestId,
} from '@/lib/crypto'

export const dynamic = 'force-dynamic'

/** HMAC secret used to sign meeting proofs — mirrors the meeting-service. */
const MEETING_PROOF_SECRET =
  process.env.MEETING_PROOF_SECRET || 'coterie-meeting-proof-default-secret'

/**
 * Stable proof payload string — MUST match `proofPayload` in
 * `@/lib/domain-engine/meeting-service` so the hash + signature computed
 * here match the ones `submitProof` recomputes internally.
 */
function proofPayload(p: {
  meetingId: string
  initiatorId: string
  receiverId: string
  distanceM: number
  durationSec: number
  gpsInitiator: unknown
  gpsReceiver: unknown
  bleRssi: number | null
  challenge: string
  response: string
}): string {
  return JSON.stringify({
    meetingId: p.meetingId,
    initiatorId: p.initiatorId,
    receiverId: p.receiverId,
    distanceM: p.distanceM,
    durationSec: p.durationSec,
    gpsInitiator: p.gpsInitiator,
    gpsReceiver: p.gpsReceiver,
    bleRssi: p.bleRssi,
    challenge: p.challenge,
    response: p.response,
  })
}

/**
 * Map the new Meeting.state enum to the legacy `status` field the UI expects:
 *   pending | handshaking | measuring → 'pending'
 *   verified                              → 'verified'
 *   syncing | synced                      → 'synced'
 *   failed | expired                      → 'failed'
 */
function stateToStatus(state: string): 'pending' | 'verified' | 'failed' | 'synced' {
  switch (state) {
    case 'verified':
      return 'verified'
    case 'syncing':
    case 'synced':
      return 'synced'
    case 'failed':
    case 'expired':
      return 'failed'
    default:
      return 'pending'
  }
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const meetings = await db.meeting.findMany({
      where: { OR: [{ initiatorId: me.id }, { receiverId: me.id }] },
      include: {
        initiator: { select: { id: true, name: true, avatarUrl: true } },
        receiver: { select: { id: true, name: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json({
      meetings: meetings.map((m) => ({
        id: m.id,
        partnershipId: m.partnershipId,
        initiatorId: m.initiatorId,
        initiator: {
          id: m.initiator.id,
          name: m.initiator.name,
          avatarUrl: m.initiator.avatarUrl,
        },
        receiverId: m.receiverId,
        receiver: {
          id: m.receiver.id,
          name: m.receiver.name,
          avatarUrl: m.receiver.avatarUrl,
        },
        status: stateToStatus(m.state),
        distanceM: m.distanceM,
        durationSec: m.durationSec,
        signature: m.signature,
        verifiedAt: m.verifiedAt ? m.verifiedAt.toISOString() : null,
        syncedAt: m.syncedAt ? m.syncedAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/meetings]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Simulate the offline-first proximity meeting verification end-to-end.
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('meeting.verify')
    const body = await req.json()
    const { receiverId, partnershipId } = body as {
      receiverId: string
      partnershipId: string | null
    }

    if (!receiverId || receiverId === me.id) {
      return NextResponse.json(
        { error: 'Invalid receiverId', requestId },
        { status: 400 },
      )
    }

    // 1) Initiate the meeting (pending state, generates challenge).
    const init = await meetingService.initiateMeeting(
      partnershipId ?? null,
      me.id,
      receiverId,
      me.id,
    )
    const meetingId = init.meeting.id
    const challenge = init.challenge

    // 2) Handshake (pending → handshaking). Uses the WebProximityAdapter.
    await meetingService.beginHandshake(meetingId, 'demo-peer-device')

    // 3) Begin measurement (handshaking → measuring).
    await meetingService.beginMeasurement(meetingId)

    // 4) Build a valid proof (distance 0.6m, duration 185s) + signature.
    const distanceM = 0.6
    const durationSec = 185
    const response = 'demo-response'
    const payload = proofPayload({
      meetingId,
      initiatorId: me.id,
      receiverId,
      distanceM,
      durationSec,
      gpsInitiator: null,
      gpsReceiver: null,
      bleRssi: null,
      challenge,
      response,
    })
    const proofHash = contentHash(payload)
    const signature = signProof(payload, MEETING_PROOF_SECRET)

    // 5) Submit the proof (measuring → verified → syncing → synced).
    const result = await meetingService.submitProof(
      meetingId,
      {
        distanceM,
        durationSec,
        gpsInitiator: null,
        gpsReceiver: null,
        bleRssi: null,
        challenge,
        response,
        signature,
        proofHash,
      },
      me.id,
    )

    // 6) Bump partnership meeting count for UI display.
    if (partnershipId) {
      try {
        await db.partnership.update({
          where: { id: partnershipId },
          data: { meetingsThisMonth: { increment: 1 } },
        })

        // Record weekly meeting for upkeep tracking
        const partnership = await db.partnership.findUnique({
          where: { id: partnershipId },
          select: { startDate: true, ownerId: true },
        })
        if (partnership) {
          const daysSinceStart = Math.floor((Date.now() - partnership.startDate.getTime()) / 86400000)
          const weekNumber = Math.min(5, Math.floor(daysSinceStart / 7) + 1)

          // Check if this partner has weekly upkeep enabled
          const upkeepPref = await db.upkeepPreference.findUnique({
            where: { userId: partnership.ownerId },
          })

          if (upkeepPref?.frequency === 'weekly') {
            await db.weeklyMeetingRecord.upsert({
              where: { partnershipId_weekNumber: { partnershipId, weekNumber } },
              create: { partnershipId, weekNumber, meetingId, verified: true },
              update: { verified: true, meetingId },
            })
          }
        }
      } catch {
        // best-effort
      }
    }

    // Re-fetch the fully-updated meeting so we can return its proof fields.
    const meeting = await db.meeting.findUnique({ where: { id: meetingId } })
    return NextResponse.json({
      meeting: {
        id: meetingId,
        status: stateToStatus(result.state),
        distanceM: meeting?.distanceM ?? distanceM,
        durationSec: meeting?.durationSec ?? durationSec,
        signature: meeting?.signature ?? signature,
        verifiedAt: meeting?.verifiedAt ? meeting.verifiedAt.toISOString() : null,
        syncedAt: meeting?.syncedAt ? meeting.syncedAt.toISOString() : null,
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    if (err instanceof MeetingError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    const msg = err instanceof Error ? err.message : 'Internal error'
    console.error('[POST /api/meetings]', err)
    return NextResponse.json(
      { error: msg, requestId },
      { status: 500 },
    )
  }
}
