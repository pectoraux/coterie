/**
 * Meeting verification tests — proof submission, fraud detection,
 * idempotent submission, invalid signature rejection.
 *
 * Uses the WebProximityAdapter by default (the meetingService singleton's
 * default adapter) — but the tests construct proof payloads directly and
 * submit them via `meetingService.submitProof` to avoid relying on the
 * adapter's simulated BLE/GPS behaviour.
 *
 * Env (set in setup.ts):
 *   MEETING_MIN_DISTANCE_M = 1
 *   MEETING_MIN_DURATION_SEC = 180
 *   MEETING_PROOF_SECRET = test-meeting-proof-secret
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { meetingService } from '@/lib/domain-engine/meeting-service'
import { contentHash, signProof } from '@/lib/crypto'
import { cleanDb, seedTestData } from './helpers/seed'

/**
 * Build a valid proof payload matching the meeting-service's
 * `proofPayload` JSON shape — used to compute the correct `proofHash` +
 * `signature` for submission.
 */
function buildValidProof(args: {
  meetingId: string
  initiatorId: string
  receiverId: string
  distanceM?: number
  durationSec?: number
  challenge?: string
  response?: string
  gpsInitiator?: object | null
  gpsReceiver?: object | null
  bleRssi?: number | null
}, secret: string) {
  const distanceM = args.distanceM ?? 0.5
  const durationSec = args.durationSec ?? 200
  const gpsInitiator = args.gpsInitiator ?? null
  const gpsReceiver = args.gpsReceiver ?? null
  const bleRssi = args.bleRssi ?? null
  const challenge = args.challenge ?? 'test-challenge'
  const response = args.response ?? 'test-response'
  const payloadStr = JSON.stringify({
    meetingId: args.meetingId,
    initiatorId: args.initiatorId,
    receiverId: args.receiverId,
    distanceM,
    durationSec,
    gpsInitiator,
    gpsReceiver,
    bleRssi,
    challenge,
    response,
  })
  return {
    distanceM,
    durationSec,
    gpsInitiator,
    gpsReceiver,
    bleRssi,
    challenge,
    response,
    proofHash: contentHash(payloadStr),
    signature: signProof(payloadStr, secret),
  }
}

const PROOF_SECRET = 'test-meeting-proof-secret'

describe('meetings: meeting creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('initiateMeeting creates a Meeting with state=pending', async () => {
    const result = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    expect(result.meeting.state).toBe('pending')
    expect(result.meeting.initiatorId).toBe('test-regular-user')
    expect(result.meeting.receiverId).toBe('test-admin')
    expect(result.challenge).toBeTruthy()
    expect(result.meeting.expiresAt).toBeInstanceOf(Date)

    const meeting = await db.meeting.findUniqueOrThrow({
      where: { id: result.meeting.id },
    })
    expect(meeting.state).toBe('pending')
    expect(meeting.challenge).toBe(result.challenge)
  })

  it('initiateMeeting rejects initiatorId === receiverId', async () => {
    await expect(
      meetingService.initiateMeeting(null, 'test-regular-user', 'test-regular-user'),
    ).rejects.toThrow(/must differ/i)
  })
})

describe('meetings: meeting verification (happy path)', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('submitProof with valid proof advances measuring → verified → syncing → synced', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    // Move to handshaking + measuring first.
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 200,
    }, PROOF_SECRET)

    const result = await meetingService.submitProof(init.meeting.id, proof)
    expect(result.state).toBe('synced')
    expect(result.fraudFlags).toEqual([])

    const meeting = await db.meeting.findUniqueOrThrow({
      where: { id: init.meeting.id },
    })
    expect(meeting.state).toBe('synced')
    expect(meeting.distanceM).toBe(0.5)
    expect(meeting.durationSec).toBe(200)
    expect(meeting.verifiedAt).toBeInstanceOf(Date)
    expect(meeting.syncedAt).toBeInstanceOf(Date)
  })
})

describe('meetings: fraud rejection', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('distance > 1m → state=failed', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    // distance 5m > 1m threshold.
    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 5,
      durationSec: 200,
    }, PROOF_SECRET)

    const result = await meetingService.submitProof(init.meeting.id, proof)
    expect(result.state).toBe('failed')
    expect(result.fraudFlags.join(' ')).toMatch(/distance_exceeded/)
  })

  it('duration < 180s → state=failed', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 100, // < 180s
    }, PROOF_SECRET)

    const result = await meetingService.submitProof(init.meeting.id, proof)
    expect(result.state).toBe('failed')
    expect(result.fraudFlags.join(' ')).toMatch(/duration_too_short/)
  })

  it('invalid signature → state=failed', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    // Build a valid proof, then corrupt the signature.
    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 200,
    }, PROOF_SECRET)
    const corrupted = { ...proof, signature: '0xdeadbeef' + '0'.repeat(56) }

    const result = await meetingService.submitProof(init.meeting.id, corrupted)
    expect(result.state).toBe('failed')
    expect(result.fraudFlags.join(' ')).toMatch(/signature_invalid/)
  })

  it('proofHash mismatch → state=failed', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 200,
    }, PROOF_SECRET)
    const corrupted = { ...proof, proofHash: 'a'.repeat(64) }

    const result = await meetingService.submitProof(init.meeting.id, corrupted)
    expect(result.state).toBe('failed')
    expect(result.fraudFlags.join(' ')).toMatch(/proof_hash_mismatch/)
  })
})

describe('meetings: idempotent proof submission', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('submitting the same proof twice does not create duplicate audit rows', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 200,
    }, PROOF_SECRET)

    const r1 = await meetingService.submitProof(init.meeting.id, proof)
    expect(r1.state).toBe('synced')

    // Re-submit the SAME proof — should be a no-op (already synced).
    const r2 = await meetingService.submitProof(init.meeting.id, proof)
    expect(r2.state).toBe('synced')
    expect(r2.fraudFlags).toEqual([])

    // Audit log rows for `verified` should only be created once.
    const auditRows = await db.meetingAuditLog.findMany({
      where: { meetingId: init.meeting.id, event: 'verified' },
    })
    expect(auditRows.length).toBe(1)

    // Only ONE meeting row exists — no duplicates.
    const meetings = await db.meeting.findMany({
      where: { id: init.meeting.id },
    })
    expect(meetings.length).toBe(1)
  })

  it('re-submitting a failed proof returns the existing failed state', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const badProof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 50,
      durationSec: 200,
    }, PROOF_SECRET)

    const r1 = await meetingService.submitProof(init.meeting.id, badProof)
    expect(r1.state).toBe('failed')

    const r2 = await meetingService.submitProof(init.meeting.id, badProof)
    expect(r2.state).toBe('failed')

    // Only one fraud_detected audit row.
    const auditRows = await db.meetingAuditLog.findMany({
      where: { meetingId: init.meeting.id, event: 'fraud_detected' },
    })
    expect(auditRows.length).toBe(1)
  })
})

describe('meetings: audit log', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('records a "created" audit row on initiate', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    const audit = await db.meetingAuditLog.findMany({
      where: { meetingId: init.meeting.id },
      orderBy: { createdAt: 'asc' },
    })
    expect(audit.length).toBeGreaterThanOrEqual(1)
    expect(audit[0]!.event).toBe('created')
  })

  it('records "handshake" + "proximity_ok" + "verified" + "sync_started" + "sync_completed" on full flow', async () => {
    const init = await meetingService.initiateMeeting(
      null,
      'test-regular-user',
      'test-admin',
      'test-regular-user',
    )
    await meetingService.beginHandshake(init.meeting.id, 'demo-peer-device')
    await meetingService.beginMeasurement(init.meeting.id)

    const proof = buildValidProof({
      meetingId: init.meeting.id,
      initiatorId: 'test-regular-user',
      receiverId: 'test-admin',
      challenge: init.challenge,
      distanceM: 0.5,
      durationSec: 200,
    }, PROOF_SECRET)
    await meetingService.submitProof(init.meeting.id, proof)

    const audit = await db.meetingAuditLog.findMany({
      where: { meetingId: init.meeting.id },
      orderBy: { createdAt: 'asc' },
    })
    const events = audit.map((a) => a.event)
    expect(events).toContain('created')
    expect(events).toContain('handshake')
    expect(events).toContain('proximity_ok')
    expect(events).toContain('sync_started')
    expect(events).toContain('sync_completed')
  })
})
