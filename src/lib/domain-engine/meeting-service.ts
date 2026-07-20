/**
 * Meeting Verification Service — the real meeting-verification architecture.
 *
 * ## Design
 *
 * Proximity / BLE / GPS measurements are inherently platform-specific (native
 * Android & iOS bridges). This module therefore does NOT contain any native
 * BLE logic in the business layer. Instead it defines:
 *
 *   - `ProximityAdapter` — the platform abstraction (start/stop scan, GPS,
 *     challenge exchange).
 *   - `WebProximityAdapter` — a browser/dev fallback that uses the Geolocation
 *     API and SIMULATES BLE discovery (no real BLE in a browser). Clearly
 *     documented as a dev fallback only.
 *   - `NativeProximityAdapterStub` — throws on every call. Placeholder that
 *     Android/iOS bridge implementations will replace.
 *
 * The `MeetingVerificationService` orchestrates the meeting lifecycle:
 *
 *   pending → handshaking → measuring → verified → syncing → synced
 *                                   ↘ failed
 *   (pending|handshaking|measuring) → expired
 *
 * State transitions are driven by `advanceMeeting` from `state-machines.ts`,
 * which atomically writes the new state, sets the proof fields, appends a
 * `MeetingAuditLog` row (on `verify`), and emits `MeetingVerified` /
 * `MeetingFailed` outbox events. `MeetingSynced` is intentionally NOT a
 * domain event — it is recorded only as a `MeetingAuditLog` row (per spec).
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'
import { auditLog } from '@/lib/audit'
import {
  contentHash,
  safeEqual,
  signProof,
  shortHash,
  newIdempotencyKey,
} from '@/lib/crypto'
import {
  advanceMeeting,
  NotFoundError,
} from '@/lib/domain-engine/state-machines'
import { notify } from '@/lib/notifications'

// ─────────────────────────────────────────────────────────────────────────────
// Runtime configuration
//
// The schema's `AppConfig` table doesn't yet carry meeting-specific fields,
// so these constants live here (env-overridable). Move them to the
// `appConfig` singleton row when the schema is extended.
// ─────────────────────────────────────────────────────────────────────────────

export const AppConfig = {
  /** How long a pending meeting's challenge remains valid (hours). */
  meetingProofTtlHours: Number(process.env.MEETING_PROOF_TTL_HOURS ?? 24),
  /** Maximum allowed distance between initiator and receiver (meters). */
  meetingMinDistanceM: Number(process.env.MEETING_MIN_DISTANCE_M ?? 5),
  /** Minimum meeting duration (seconds) for a proof to be valid. */
  meetingMinDurationSec: Number(process.env.MEETING_MIN_DURATION_SEC ?? 60),
}

/** HMAC secret used to sign / verify meeting proofs. */
const MEETING_PROOF_SECRET =
  process.env.MEETING_PROOF_SECRET || 'coterie-meeting-proof-default-secret'

const HOUR_MS = 60 * 60 * 1000
const EARTH_RADIUS_M = 6371000

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export interface MeetingErrorOptions {
  code?: string
  statusCode?: number
  details?: Record<string, unknown>
}

export class MeetingError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: Record<string, unknown>

  constructor(message: string, opts?: MeetingErrorOptions) {
    super(message)
    this.name = 'MeetingError'
    this.code = opts?.code ?? 'MEETING_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ProximityAdapter — platform abstraction
// ─────────────────────────────────────────────────────────────────────────────

export interface ProximityDevice {
  id: string
  rssi: number
}

export interface GpsPosition {
  lat: number
  lng: number
  accuracy: number
  timestamp: number
}

export interface ChallengeResponse {
  response: string
  signature: string
}

/**
 * Platform abstraction for proximity verification. Native Android & iOS
 * clients provide their own implementation that bridges to CoreBluetooth /
 * BLE / Geolocation APIs. The service never reaches into native code
 * directly — it always calls through this interface.
 */
export interface ProximityAdapter {
  /** Begin scanning for nearby peer devices. */
  startScan(): Promise<void>
  /** Stop an in-progress scan. */
  stopScan(): Promise<void>
  /** Register a callback invoked for each discovered device. */
  onDeviceFound(cb: (device: ProximityDevice) => void): void
  /** Read the current GPS position from the platform. */
  getGpsPosition(): Promise<GpsPosition>
  /**
   * Send `challenge` to `peerDeviceId` over the established BLE link and
   * receive the peer's `response` + `signature`. The signature is produced
   * by the peer's secure enclave / KeyStore over `(challenge|response)`.
   */
  exchangeChallenge(peerDeviceId: string, challenge: string): Promise<ChallengeResponse>
  /** Release all platform resources (scan handles, GPS subscription, etc.). */
  stop(): Promise<void>
}

// ─────────────────────────────────────────────────────────────────────────────
// WebProximityAdapter — browser / dev fallback
//
// **DEV FALLBACK ONLY.** Browsers cannot do BLE. This adapter:
//   - uses `navigator.geolocation` for `getGpsPosition()` (only available
//     in a secure browser context — server-side calls will throw),
//   - simulates BLE discovery by emitting fake devices on an interval,
//   - simulates `exchangeChallenge` by echoing a deterministic response
//     signed with the shared `MEETING_PROOF_SECRET` (so the proof pipeline
//     can be exercised end-to-end without native code).
// ─────────────────────────────────────────────────────────────────────────────

export class WebProximityAdapter implements ProximityAdapter {
  private readonly callbacks = new Set<(device: ProximityDevice) => void>()
  private scanTimer: ReturnType<typeof setInterval> | null = null
  private scanned = 0

  async startScan(): Promise<void> {
    if (this.scanTimer) return
    // Simulate BLE discovery: emit one fake device every ~2s.
    this.scanTimer = setInterval(() => {
      this.scanned++
      const device: ProximityDevice = {
        id: `web-sim-${this.scanned.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        // RSSI in [-95, -35] dBm — typical close-range BLE readings.
        rssi: -95 + Math.floor(Math.random() * 60),
      }
      for (const cb of this.callbacks) cb(device)
    }, 2000)
  }

  async stopScan(): Promise<void> {
    if (this.scanTimer) {
      clearInterval(this.scanTimer)
      this.scanTimer = null
    }
  }

  onDeviceFound(cb: (device: ProximityDevice) => void): void {
    this.callbacks.add(cb)
  }

  async getGpsPosition(): Promise<GpsPosition> {
    const nav = (
      globalThis as { navigator?: { geolocation?: Geolocation } }
    ).navigator
    if (!nav?.geolocation) {
      throw new MeetingError(
        'Geolocation API not available in this environment (use a native adapter).',
        {
          code: 'GEOLOCATION_UNAVAILABLE',
          statusCode: 400,
        },
      )
    }
    return new Promise<GpsPosition>((resolve, reject) => {
      nav.geolocation!.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            timestamp: pos.timestamp,
          }),
        (err) =>
          reject(
            new MeetingError(`Geolocation error: ${err.message}`, {
              code: 'GEOLOCATION_ERROR',
              statusCode: 400,
            }),
          ),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      )
    })
  }

  async exchangeChallenge(
    peerDeviceId: string,
    challenge: string,
  ): Promise<ChallengeResponse> {
    // Web fallback: derive a deterministic response and sign it with the
    // shared secret so the proof pipeline can validate end-to-end.
    const response = 'web-' + shortHash(challenge + '|' + peerDeviceId, 12)
    const signature = signProof(
      challenge + '|' + response,
      MEETING_PROOF_SECRET,
    )
    return { response, signature }
  }

  async stop(): Promise<void> {
    await this.stopScan()
    this.callbacks.clear()
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// NativeProximityAdapterStub — placeholder for iOS/Android bridges
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Throws "Native adapter not implemented for this platform" on every call.
 * Ship this in any non-native build; replace with a real bridge adapter
 * (iOS CoreBluetooth / Android BLE) inside the native app shells.
 */
export class NativeProximityAdapterStub implements ProximityAdapter {
  private notImplemented(): never {
    throw new MeetingError(
      'Native adapter not implemented for this platform',
      {
        code: 'NATIVE_ADAPTER_NOT_IMPLEMENTED',
        statusCode: 501,
      },
    )
  }

  async startScan(): Promise<void> {
    this.notImplemented()
  }
  async stopScan(): Promise<void> {
    this.notImplemented()
  }
  onDeviceFound(): void {
    this.notImplemented()
  }
  async getGpsPosition(): Promise<GpsPosition> {
    this.notImplemented()
  }
  async exchangeChallenge(): Promise<ChallengeResponse> {
    this.notImplemented()
  }
  async stop(): Promise<void> {
    this.notImplemented()
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MeetingProof — the signed, tamper-evident proof record
// ─────────────────────────────────────────────────────────────────────────────

export interface MeetingProof {
  meetingId: string
  initiatorId: string
  receiverId: string
  distanceM: number
  durationSec: number
  gpsInitiator: GpsPosition | null
  gpsReceiver: GpsPosition | null
  bleRssi: number | null
  challenge: string
  response: string
  signature: string
  proofHash: string
  createdAt: Date
  expiresAt: Date
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Random challenge string (256 bits of entropy, hex). */
function generateChallenge(): string {
  // 32 bytes → 64 hex chars. Uses Web Crypto via Node's crypto through
  // `newIdempotencyKey`'s randomUUID (128 bits) doubled for a 256-bit token.
  return newIdempotencyKey('mvg').replace(/^mvg_/, '') + newIdempotencyKey('mvg').replace(/^mvg_/, '')
}

/** Great-circle distance in meters between two GPS coords (haversine). */
function haversineM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(s))
}

/** Stable payload string used to (re)compute `proofHash` + `signature`. */
function proofPayload(p: {
  meetingId: string
  initiatorId: string
  receiverId: string
  distanceM: number
  durationSec: number
  gpsInitiator: GpsPosition | null
  gpsReceiver: GpsPosition | null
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

async function notifyBestEffort(
  userId: string,
  payload: Parameters<typeof notify>[1],
): Promise<void> {
  if (!userId) return
  try {
    await notify(userId, payload)
  } catch {
    /* best-effort */
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MeetingVerificationService
// ─────────────────────────────────────────────────────────────────────────────

export interface InitiateMeetingResult {
  meeting: {
    id: string
    partnershipId: string | null
    initiatorId: string
    receiverId: string
    state: string
    expiresAt: Date
    createdAt: Date
  }
  challenge: string
}

export interface FraudDetectionResult {
  fraud: boolean
  flags: string[]
}

class MeetingVerificationService {
  private adapter: ProximityAdapter

  constructor(adapter: ProximityAdapter) {
    this.adapter = adapter
  }

  /** Swap the active ProximityAdapter (e.g. native bridge is initialised). */
  setProximityAdapter(adapter: ProximityAdapter): void {
    this.adapter = adapter
  }

  /** Read-only access to the current adapter (mainly for tests/inspection). */
  getProximityAdapter(): ProximityAdapter {
    return this.adapter
  }

  // ── initiateMeeting ──────────────────────────────────────────────────────

  /**
   * Create a Meeting (state='pending'), generate a fresh `challenge`, and
   * set `expiresAt = now + AppConfig.meetingProofTtlHours`. Returns the
   * meeting + the challenge for the client to feed into
   * `adapter.exchangeChallenge`.
   */
  async initiateMeeting(
    partnershipId: string | null,
    initiatorId: string,
    receiverId: string,
    actorId?: string,
  ): Promise<InitiateMeetingResult> {
    if (!initiatorId || !receiverId) {
      throw new MeetingError('initiatorId and receiverId are required', {
        code: 'INVALID_INPUT',
        statusCode: 400,
      })
    }
    if (initiatorId === receiverId) {
      throw new MeetingError(
        'initiatorId and receiverId must differ',
        { code: 'INVALID_INPUT', statusCode: 400 },
      )
    }
    const challenge = generateChallenge()
    const expiresAt = new Date(
      Date.now() + AppConfig.meetingProofTtlHours * HOUR_MS,
    )

    const meeting = await db.$transaction(async (t) => {
      const m = await t.meeting.create({
        data: {
          partnershipId,
          initiatorId,
          receiverId,
          state: 'pending',
          challenge,
          expiresAt,
        },
      })
      await t.meetingAuditLog.create({
        data: {
          meetingId: m.id,
          event: 'created',
          detail: JSON.stringify({
            partnershipId,
            initiatorId,
            receiverId,
            expiresAt: expiresAt.toISOString(),
          }),
        },
      })
      await eventBus.append(t, {
        eventType: 'MeetingInitiated',
        aggregateType: 'Meeting',
        aggregateId: m.id,
        actorId: actorId ?? initiatorId,
        partnershipId: partnershipId ?? null,
        payload: {
          meetingId: m.id,
          partnershipId: partnershipId ?? '',
          initiatorId,
          receiverId,
          expiresAt: expiresAt.toISOString(),
        },
      })
      await auditLog({
        action: 'meeting.initiate',
        entityType: 'Meeting',
        entityId: m.id,
        actorId: actorId ?? initiatorId,
        after: {
          partnershipId,
          initiatorId,
          receiverId,
          expiresAt: expiresAt.toISOString(),
        },
        relations: partnershipId
          ? [{ entityType: 'Partnership', entityId: partnershipId }]
          : undefined,
        tx: t,
      })
      return m
    })

    return {
      meeting: {
        id: meeting.id,
        partnershipId: meeting.partnershipId,
        initiatorId: meeting.initiatorId,
        receiverId: meeting.receiverId,
        state: meeting.state,
        expiresAt: meeting.expiresAt ?? expiresAt,
        createdAt: meeting.createdAt,
      },
      challenge,
    }
  }

  // ── beginHandshake ───────────────────────────────────────────────────────

  /**
   * Advance `pending → handshaking` and use the supplied adapter to exchange
   * the challenge with the peer device. Persists the response + signature on
   * the meeting and appends a `handshake` audit-log row.
   */
  async beginHandshake(
    meetingId: string,
    peerDeviceId: string,
    adapter: ProximityAdapter = this.adapter,
  ): Promise<{
    meetingId: string
    state: string
    response: string
    signature: string
  }> {
    return db.$transaction(async (t) => {
      const meeting = await t.meeting.findUnique({ where: { id: meetingId } })
      if (!meeting) {
        throw new MeetingError('Meeting not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { meetingId },
        })
      }
      if (!meeting.challenge) {
        throw new MeetingError(
          'Meeting has no challenge — was it initiated correctly?',
          { code: 'NO_CHALLENGE', statusCode: 409, details: { meetingId } },
        )
      }

      // Perform the platform-side challenge exchange OUTSIDE the DB tx
      // would be cleaner, but we want the audit row to reflect what actually
      // happened. The adapter is invoked synchronously here; if it fails, the
      // tx rolls back and the meeting stays in `pending`.
      let exchanged: ChallengeResponse
      try {
        exchanged = await adapter.exchangeChallenge(
          peerDeviceId,
          meeting.challenge,
        )
      } catch (err) {
        await t.meetingAuditLog.create({
          data: {
            meetingId,
            event: 'handshake',
            detail: JSON.stringify({
              peerDeviceId,
              error: err instanceof Error ? err.message : String(err),
              outcome: 'failed',
            }),
          },
        })
        throw new MeetingError(
          `Handshake failed: ${err instanceof Error ? err.message : String(err)}`,
          {
            code: 'HANDSHAKE_FAILED',
            statusCode: 502,
            details: { meetingId, peerDeviceId },
          },
        )
      }

      const updated = await advanceMeeting(t, meetingId, 'handshake', {
        actorId: meeting.initiatorId,
        challenge: meeting.challenge,
        response: exchanged.response,
        signature: exchanged.signature,
      })

      await t.meetingAuditLog.create({
        data: {
          meetingId,
          event: 'handshake',
          detail: JSON.stringify({
            peerDeviceId,
            response: exchanged.response,
            outcome: 'ok',
          }),
        },
      })

      await auditLog({
        action: 'meeting.handshake',
        entityType: 'Meeting',
        entityId: meetingId,
        actorId: meeting.initiatorId,
        after: { state: updated.state, peerDeviceId },
        tx: t,
      })

      return {
        meetingId: updated.id,
        state: updated.state,
        response: exchanged.response,
        signature: exchanged.signature,
      }
    })
  }

  // ── beginMeasurement ─────────────────────────────────────────────────────

  /** Advance `handshaking → measuring`. */
  async beginMeasurement(meetingId: string): Promise<{
    meetingId: string
    state: string
  }> {
    return db.$transaction(async (t) => {
      const updated = await advanceMeeting(t, meetingId, 'measure', {})
      await t.meetingAuditLog.create({
        data: {
          meetingId,
          event: 'proximity_ok',
          detail: JSON.stringify({ state: updated.state }),
        },
      })
      return { meetingId: updated.id, state: updated.state }
    })
  }

  // ── submitProof ──────────────────────────────────────────────────────────

  /**
   * Validate + persist a meeting proof. Validation rules:
   *   - `distanceM <= AppConfig.meetingMinDistanceM`
   *   - `durationSec >= AppConfig.meetingMinDurationSec`
   *   - signature valid (`signProof(payload, secret)` recompute + compare)
   *   - `proofHash` matches `contentHash(payload)`
   *
   * On success: advances `measuring → verified` (the state machine writes a
   * `MeetingAuditLog` row + sets all proof fields + emits `MeetingVerified`),
   * then `verified → syncing → synced` (background sync simulated).
   *
   * On failure: advances `measuring → failed` with `failureReason`, emits
   * `MeetingFailed`, and stores the fraud flags on the meeting.
   *
   * Idempotent — re-submitting an identical proof for an already-verified
   * meeting returns the existing state without re-running validation.
   */
  async submitProof(
    meetingId: string,
    proof: Partial<MeetingProof>,
    actorId?: string,
  ): Promise<{
    meetingId: string
    state: string
    fraudFlags: string[]
  }> {
    const meeting = await db.meeting.findUnique({ where: { id: meetingId } })
    if (!meeting) {
      throw new MeetingError('Meeting not found', {
        code: 'NOT_FOUND',
        statusCode: 404,
        details: { meetingId },
      })
    }

    // Idempotent: already verified/synced.
    if (
      meeting.state === 'verified' ||
      meeting.state === 'syncing' ||
      meeting.state === 'synced'
    ) {
      return {
        meetingId: meeting.id,
        state: meeting.state,
        fraudFlags: parseFraudFlags(meeting.fraudFlags),
      }
    }
    // Idempotent: already failed.
    if (meeting.state === 'failed') {
      return {
        meetingId: meeting.id,
        state: meeting.state,
        fraudFlags: parseFraudFlags(meeting.fraudFlags),
      }
    }

    const distanceM = proof.distanceM ?? 0
    const durationSec = proof.durationSec ?? 0
    const gpsInitiator = proof.gpsInitiator ?? null
    const gpsReceiver = proof.gpsReceiver ?? null
    const bleRssi = proof.bleRssi ?? null
    const challenge = proof.challenge ?? meeting.challenge ?? ''
    const response = proof.response ?? meeting.response ?? ''
    const signature = proof.signature ?? meeting.signature ?? ''

    const payloadStr = proofPayload({
      meetingId,
      initiatorId: meeting.initiatorId,
      receiverId: meeting.receiverId,
      distanceM,
      durationSec,
      gpsInitiator,
      gpsReceiver,
      bleRssi,
      challenge,
      response,
    })
    const expectedHash = contentHash(payloadStr)
    const expectedSig = signProof(payloadStr, MEETING_PROOF_SECRET)

    const flags: string[] = []
    if (distanceM > AppConfig.meetingMinDistanceM) {
      flags.push(`distance_exceeded:${distanceM}m>${AppConfig.meetingMinDistanceM}m`)
    }
    if (durationSec < AppConfig.meetingMinDurationSec) {
      flags.push(`duration_too_short:${durationSec}s<${AppConfig.meetingMinDurationSec}s`)
    }
    if (!proof.proofHash || !safeEqual(proof.proofHash, expectedHash)) {
      flags.push('proof_hash_mismatch')
    }
    if (!signature || !safeEqual(signature, expectedSig)) {
      flags.push('signature_invalid')
    }
    if (!challenge) {
      flags.push('missing_challenge')
    }

    // ── Invalid proof path ─────────────────────────────────────────────────
    if (flags.length > 0) {
      return db.$transaction(async (t) => {
        // Move handshaking/measuring → failed.
        const updated = await advanceMeeting(t, meetingId, 'fail', {
          actorId,
          failureReason: flags.join(';'),
        })
        await t.meeting.update({
          where: { id: meetingId },
          data: {
            distanceM,
            durationSec,
            bleRssi,
            // Prisma's `Json?` field type rejects raw `null` — only set the
            // GPS fields when we actually have a position; otherwise leave
            // whatever was already stored untouched.
            ...(gpsInitiator ? { gpsInitiator: gpsInitiator as object } : {}),
            ...(gpsReceiver ? { gpsReceiver: gpsReceiver as object } : {}),
            fraudFlags: JSON.stringify(flags),
          },
        })
        await t.meetingAuditLog.create({
          data: {
            meetingId,
            event: 'fraud_detected',
            detail: JSON.stringify({ flags, distanceM, durationSec }),
          },
        })
        await auditLog({
          action: 'meeting.proof.rejected',
          entityType: 'Meeting',
          entityId: meetingId,
          actorId: actorId ?? null,
          after: { state: updated.state, flags },
          tx: t,
        })
        return {
          meetingId: updated.id,
          state: updated.state,
          fraudFlags: flags,
        }
      })
    }

    // ── Valid proof path ───────────────────────────────────────────────────
    const result = await db.$transaction(async (t) => {
      // measuring → verified (state machine writes audit row + emits
      // MeetingVerified + sets proof fields).
      const verified = await advanceMeeting(t, meetingId, 'verify', {
        actorId,
        distanceM,
        durationSec,
        proofHash: expectedHash,
        signature,
        challenge,
        response,
        deviceIdInitiator: proof.meetingId ? meeting.initiatorId : undefined,
        deviceIdReceiver: meeting.receiverId,
        gpsInitiator: gpsInitiator as object | null,
        gpsReceiver: gpsReceiver as object | null,
        bleRssi: bleRssi ?? undefined,
      })

      // Persist remaining proof fields not handled by advanceMeeting.
      await t.meeting.update({
        where: { id: meetingId },
        data: {
          fraudFlags: JSON.stringify([]),
          deviceIdInitiator: meeting.initiatorId,
          deviceIdReceiver: meeting.receiverId,
        },
      })

      // Background sync: verified → syncing → synced (simulated).
      const syncing = await advanceMeeting(t, meetingId, 'sync_start', { actorId })
      await t.meetingAuditLog.create({
        data: {
          meetingId,
          event: 'sync_started',
          detail: JSON.stringify({ at: new Date().toISOString() }),
        },
      })
      const synced = await advanceMeeting(t, meetingId, 'sync_complete', { actorId })
      await t.meetingAuditLog.create({
        data: {
          meetingId,
          event: 'sync_completed',
          detail: JSON.stringify({ at: new Date().toISOString() }),
        },
      })

      await auditLog({
        action: 'meeting.proof.verified',
        entityType: 'Meeting',
        entityId: meetingId,
        actorId: actorId ?? null,
        after: {
          state: synced.state,
          distanceM,
          durationSec,
          proofHash: expectedHash,
        },
        relations: meeting.partnershipId
          ? [{ entityType: 'Partnership', entityId: meeting.partnershipId }]
          : undefined,
        tx: t,
      })

      return {
        meetingId: verified.id,
        state: synced.state,
        fraudFlags: [] as string[],
        initiatorId: meeting.initiatorId,
        receiverId: meeting.receiverId,
        partnershipId: meeting.partnershipId,
      }
    })

    // Post-commit notifications (best-effort).
    await notifyBestEffort(result.initiatorId, {
      type: 'meeting.verified',
      title: 'Meeting verified',
      body: 'Your meeting proof has been verified and synced.',
      data: { meetingId: result.meetingId },
    })
    await notifyBestEffort(result.receiverId, {
      type: 'meeting.verified',
      title: 'Meeting verified',
      body: 'A meeting with your subscriber has been verified.',
      data: { meetingId: result.meetingId },
    })

    return {
      meetingId: result.meetingId,
      state: result.state,
      fraudFlags: result.fraudFlags,
    }
  }

  // ── detectFraud ──────────────────────────────────────────────────────────

  /**
   * Run a battery of plausibility checks against the meeting's stored proof.
   * Returns `{ fraud, flags }`:
   *   - GPS coords plausible: initiator & receiver within ~5m of each other
   *     AND within 1km of the partnership's profile location (if any).
   *   - BLE rssi reasonable (>-100 dBm).
   *   - Duration continuous (durationSec >= minDurationSec).
   *   - No prior verified meeting for the same partnership+day.
   *   - Signature matches.
   */
  async detectFraud(meetingId: string): Promise<FraudDetectionResult> {
    const meeting = await db.meeting.findUnique({
      where: { id: meetingId },
    })
    if (!meeting) {
      throw new MeetingError('Meeting not found', {
        code: 'NOT_FOUND',
        statusCode: 404,
        details: { meetingId },
      })
    }

    const flags: string[] = []

    // GPS plausibility.
    let gpsInit: GpsPosition | null = null
    let gpsRecv: GpsPosition | null = null
    try {
      if (meeting.gpsInitiator && typeof meeting.gpsInitiator === 'object') {
        gpsInit = meeting.gpsInitiator as unknown as GpsPosition
      }
    } catch {
      /* ignore */
    }
    try {
      if (meeting.gpsReceiver && typeof meeting.gpsReceiver === 'object') {
        gpsRecv = meeting.gpsReceiver as unknown as GpsPosition
      }
    } catch {
      /* ignore */
    }

    if (!gpsInit || !gpsRecv) {
      flags.push('gps_missing')
    } else {
      const pairDist = haversineM(gpsInit, gpsRecv)
      if (pairDist > 5) {
        flags.push(`gps_pair_too_far:${pairDist.toFixed(1)}m`)
      }
      if (meeting.partnershipId) {
        const profile = await db.partnership.findUnique({
          where: { id: meeting.partnershipId },
          select: { profile: { select: { lat: true, lng: true, city: true } } },
        })
        if (profile?.profile) {
          const p = profile.profile
          const distInit = haversineM(gpsInit, { lat: p.lat, lng: p.lng })
          const distRecv = haversineM(gpsRecv, { lat: p.lat, lng: p.lng })
          if (distInit > 1000) {
            flags.push(`gps_initiator_far_from_profile:${distInit.toFixed(0)}m`)
          }
          if (distRecv > 1000) {
            flags.push(`gps_receiver_far_from_profile:${distRecv.toFixed(0)}m`)
          }
        }
      }
    }

    // BLE RSSI.
    if (meeting.bleRssi == null || meeting.bleRssi <= -100) {
      flags.push(`ble_rssi_unreasonable:${meeting.bleRssi ?? 'null'}`)
    }

    // Duration.
    if (
      meeting.durationSec == null ||
      meeting.durationSec < AppConfig.meetingMinDurationSec
    ) {
      flags.push(
        `duration_too_short:${meeting.durationSec ?? 0}s<${AppConfig.meetingMinDurationSec}s`,
      )
    }

    // Signature.
    if (meeting.challenge && meeting.response && meeting.signature) {
      const payloadStr = proofPayload({
        meetingId: meeting.id,
        initiatorId: meeting.initiatorId,
        receiverId: meeting.receiverId,
        distanceM: meeting.distanceM ?? 0,
        durationSec: meeting.durationSec ?? 0,
        gpsInitiator: gpsInit,
        gpsReceiver: gpsRecv,
        bleRssi: meeting.bleRssi,
        challenge: meeting.challenge,
        response: meeting.response,
      })
      const expectedSig = signProof(payloadStr, MEETING_PROOF_SECRET)
      if (!safeEqual(expectedSig, meeting.signature)) {
        flags.push('signature_mismatch')
      }
    } else {
      flags.push('signature_missing')
    }

    // Duplicate verified meeting same partnership+day.
    if (meeting.partnershipId && meeting.verifiedAt) {
      const dayStart = new Date(meeting.verifiedAt)
      dayStart.setHours(0, 0, 0, 0)
      const dayEnd = new Date(dayStart)
      dayEnd.setDate(dayEnd.getDate() + 1)
      const dup = await db.meeting.findFirst({
        where: {
          partnershipId: meeting.partnershipId,
          state: 'verified',
          verifiedAt: { gte: dayStart, lt: dayEnd },
          NOT: { id: meeting.id },
        },
        select: { id: true },
      })
      if (dup) {
        flags.push(`duplicate_verified_meeting_same_day:${dup.id}`)
      }
    }

    return { fraud: flags.length > 0, flags }
  }

  // ── syncMeeting ──────────────────────────────────────────────────────────

  /**
   * Advance `syncing → synced` for an offline-collected proof that has since
   * regained connectivity. Writes a `sync_completed` MeetingAuditLog row
   * (NOT a domain event — per spec, sync is an internal audit concern).
   */
  async syncMeeting(meetingId: string): Promise<{
    meetingId: string
    state: string
  }> {
    return db.$transaction(async (t) => {
      const meeting = await t.meeting.findUnique({ where: { id: meetingId } })
      if (!meeting) {
        throw new MeetingError('Meeting not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { meetingId },
        })
      }
      // If we're not yet in 'syncing', advance there first.
      let state = meeting.state
      if (state === 'verified') {
        const syncing = await advanceMeeting(t, meetingId, 'sync_start', {})
        state = syncing.state
        await t.meetingAuditLog.create({
          data: {
            meetingId,
            event: 'sync_started',
            detail: JSON.stringify({ at: new Date().toISOString() }),
          },
        })
      }
      if (state !== 'syncing') {
        throw new MeetingError(
          `Cannot sync meeting in state '${state}' (expected 'syncing' or 'verified')`,
          {
            code: 'INVALID_STATE',
            statusCode: 409,
            details: { meetingId, state },
          },
        )
      }
      const synced = await advanceMeeting(t, meetingId, 'sync_complete', {})
      await t.meetingAuditLog.create({
        data: {
          meetingId,
          event: 'sync_completed',
          detail: JSON.stringify({ at: new Date().toISOString() }),
        },
      })
      await auditLog({
        action: 'meeting.synced',
        entityType: 'Meeting',
        entityId: meetingId,
        after: { state: synced.state },
        tx: t,
      })
      return { meetingId: synced.id, state: synced.state }
    })
  }

  // ── expireMeetings ───────────────────────────────────────────────────────

  /**
   * Cron entry point — for any meeting in {pending, handshaking, measuring}
   * whose `expiresAt` has passed, advance → 'expired'. Returns the count.
   */
  async expireMeetings(): Promise<number> {
    const now = new Date()
    const stale = await db.meeting.findMany({
      where: {
        state: { in: ['pending', 'handshaking', 'measuring'] },
        expiresAt: { lt: now },
      },
      select: { id: true },
    })

    let count = 0
    for (const { id } of stale) {
      await db.$transaction(async (t) => {
        await advanceMeeting(t, id, 'expire', {})
        await t.meetingAuditLog.create({
          data: {
            meetingId: id,
            event: 'expired',
            detail: JSON.stringify({ at: now.toISOString() }),
          },
        })
        await auditLog({
          action: 'meeting.expired',
          entityType: 'Meeting',
          entityId: id,
          after: { state: 'expired' },
          tx: t,
        })
      })
      count++
    }
    return count
  }

  // ── getAuditLog ──────────────────────────────────────────────────────────

  async getAuditLog(meetingId: string) {
    return db.meetingAuditLog.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'asc' },
    })
  }

  // ── getProof ─────────────────────────────────────────────────────────────

  /**
   * Returns the signed proof for the partnership's audit trail. Throws if the
   * meeting is not verified (no proof exists yet).
   */
  async getProof(meetingId: string): Promise<MeetingProof> {
    const meeting = await db.meeting.findUnique({
      where: { id: meetingId },
    })
    if (!meeting) {
      throw new MeetingError('Meeting not found', {
        code: 'NOT_FOUND',
        statusCode: 404,
        details: { meetingId },
      })
    }
    if (meeting.state !== 'verified' && meeting.state !== 'syncing' && meeting.state !== 'synced') {
      throw new MeetingError(
        `Meeting proof not available (state='${meeting.state}')`,
        {
          code: 'PROOF_NOT_AVAILABLE',
          statusCode: 409,
          details: { meetingId, state: meeting.state },
        },
      )
    }
    return {
      meetingId: meeting.id,
      initiatorId: meeting.initiatorId,
      receiverId: meeting.receiverId,
      distanceM: meeting.distanceM ?? 0,
      durationSec: meeting.durationSec ?? 0,
      gpsInitiator: (meeting.gpsInitiator as unknown as GpsPosition) ?? null,
      gpsReceiver: (meeting.gpsReceiver as unknown as GpsPosition) ?? null,
      bleRssi: meeting.bleRssi,
      challenge: meeting.challenge ?? '',
      response: meeting.response ?? '',
      signature: meeting.signature ?? '',
      proofHash: meeting.proofHash ?? '',
      createdAt: meeting.createdAt,
      expiresAt: meeting.expiresAt ?? meeting.createdAt,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function parseFraudFlags(s: string | null | undefined): string[] {
  if (!s) return []
  try {
    const parsed = JSON.parse(s)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Exported singleton
//
// Default adapter is the WebProximityAdapter — fine for server-side
// orchestration and end-to-end testing. Native app shells swap it via
// `meetingService.setProximityAdapter(new IosBleAdapter())` at boot.
// ─────────────────────────────────────────────────────────────────────────────

export const meetingService = new MeetingVerificationService(
  new WebProximityAdapter(),
)

/** Allow callers to swap the adapter (e.g. native bridge init). */
export function setProximityAdapter(adapter: ProximityAdapter): void {
  meetingService.setProximityAdapter(adapter)
}

// Re-export the NotFoundError so callers can catch state-machine 404s.
export { NotFoundError }
export type { PrismaTransaction }
