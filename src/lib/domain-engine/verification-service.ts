/**
 * Verification Service — owns the full verification lifecycle.
 *
 * Categories & costs (USD):
 *   std         45   (medical: STI panel — always private)
 *   height      15
 *   weight      15
 *   photography 120
 *   video       200  (badge expires after 1y)
 *   appearance  60
 *
 * State flow (driven by `advanceVerification` from state-machines.ts):
 *   requested → scheduled → in_progress → submitted → verified | rejected
 *   (any pre-terminal state) → cancelled | expired
 *
 * The `verify` transition's onEnter hook creates the `VerificationResult`
 * row AND upserts the `VerificationBadge` (status=verified) atomically inside
 * the caller's transaction. `requestVerification` and `completeVerification`
 * are idempotent.
 *
 * All mutations are wrapped in `db.$transaction`, emit outbox events via the
 * state-machine helpers, and write audit logs. Notifications are sent after
 * the transaction commits (best-effort, never block business logic).
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'
import { auditLog } from '@/lib/audit'
import { contentHash, newIdempotencyKey } from '@/lib/crypto'
import {
  advanceVerification as advanceVerificationRequest,
  NotFoundError,
} from '@/lib/domain-engine/state-machines'
import { notify } from '@/lib/notifications'

// ─────────────────────────────────────────────────────────────────────────────
// Types & constants
// ─────────────────────────────────────────────────────────────────────────────

export type VerificationCategory =
  | 'std'
  | 'height'
  | 'weight'
  | 'photography'
  | 'video'
  | 'appearance'

export const VERIFICATION_CATEGORY_COSTS: Record<VerificationCategory, number> = {
  std: 45,
  height: 15,
  weight: 15,
  photography: 120,
  video: 200,
  appearance: 60,
}

/** Request lifetime — unworked requests expire after 90 days. */
export const VERIFICATION_REQUEST_TTL_DAYS = 90
/** Badge lifetimes by category (categories not listed never expire). */
export const VERIFICATION_BADGE_TTL_DAYS: Partial<Record<VerificationCategory, number>> = {
  std: 90,
  video: 365,
}

/** States that block creating a new request for the same (user, category). */
export const ACTIVE_REQUEST_STATES = [
  'requested',
  'scheduled',
  'in_progress',
  'submitted',
] as const

const DAY_MS = 24 * 60 * 60 * 1000

function normalizeCategory(c: string): VerificationCategory | null {
  const lower = c.toLowerCase()
  if (lower in VERIFICATION_CATEGORY_COSTS) {
    return lower as VerificationCategory
  }
  return null
}

function badgeExpiresAt(category: VerificationCategory): Date | null {
  const ttl = VERIFICATION_BADGE_TTL_DAYS[category]
  return ttl ? new Date(Date.now() + ttl * DAY_MS) : null
}

// ─────────────────────────────────────────────────────────────────────────────
// VerificationError
// ─────────────────────────────────────────────────────────────────────────────

export interface VerificationErrorOptions {
  code?: string
  statusCode?: number
  details?: Record<string, unknown>
}

export class VerificationError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: Record<string, unknown>

  constructor(message: string, opts?: VerificationErrorOptions) {
    super(message)
    this.name = 'VerificationError'
    this.code = opts?.code ?? 'VERIFICATION_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Service input / output shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface RequestVerificationResult {
  request: {
    id: string
    userId: string
    category: string
    state: string
    cost: number
    provider: string | null
    agentId: string | null
    appointmentId: string | null
    expiresAt: Date | null
    createdAt: Date
  }
  cost: number
}

export interface ScheduleAppointmentInput {
  requestId: string
  agentId?: string | null
  scheduledAt: Date
  location?: string | null
  actorId?: string
}

export interface SubmitEvidenceInput {
  requestId: string
  /** lab_report | photo | video | measurement | signature */
  kind: string
  /** Encrypted blob reference (never inline content). */
  storageRef: string
  uploadedBy: string
  /** Defaults to true for std category. */
  privateAccess?: boolean
}

export interface CompleteVerificationInput {
  requestId: string
  value: string
  rawScore?: number
  passed: boolean
  notes?: string
  issuedBy: string
  /** Optional override for the badge provider string. */
  provider?: string
}

export interface VerificationHistoryItem {
  requests: Array<{
    id: string
    category: string
    state: string
    cost: number
    provider: string | null
    agentId: string | null
    expiresAt: Date | null
    createdAt: Date
    updatedAt: Date
    evidence: Array<{
      id: string
      kind: string
      hash: string
      uploadedBy: string
      privateAccess: boolean
      createdAt: Date
    }>
    result: {
      value: string
      rawScore: number | null
      passed: boolean
      notes: string | null
      issuedBy: string
      issuedAt: Date
    } | null
  }>
  badges: Array<{
    id: string
    category: string
    status: string
    value: string | null
    provider: string | null
    issuedAt: Date | null
    expiresAt: Date | null
  }>
}

// ─────────────────────────────────────────────────────────────────────────────
// VerificationService
// ─────────────────────────────────────────────────────────────────────────────

class VerificationServiceImpl {
  // ── requestVerification ──────────────────────────────────────────────────

  /**
   * Create a VerificationRequest (state='requested'). Cost is looked up from
   * the category→cost map; `expiresAt = now + 90d`. If an active (non-expired/
   * non-rejected) request already exists for this (user, category), throws
   * `VerificationError` with code `ACTIVE_REQUEST_EXISTS`. Idempotent on the
   * supplied `idempotencyKey` — re-submitting the same key returns the
   * existing request without creating a duplicate.
   *
   * Emits `VerificationRequested`.
   */
  async requestVerification(
    userId: string,
    category: string,
    idempotencyKey: string,
    actorId?: string,
  ): Promise<RequestVerificationResult> {
    if (!userId) {
      throw new VerificationError('userId is required', {
        code: 'INVALID_USER',
        statusCode: 400,
      })
    }
    if (!idempotencyKey) {
      throw new VerificationError('idempotencyKey is required', {
        code: 'INVALID_IDEMPOTENCY_KEY',
        statusCode: 400,
      })
    }
    const cat = normalizeCategory(category)
    if (!cat) {
      throw new VerificationError(
        `Unknown verification category: ${category}`,
        { code: 'INVALID_CATEGORY', statusCode: 400, details: { category } },
      )
    }
    const cost = VERIFICATION_CATEGORY_COSTS[cat]
    const expiresAt = new Date(Date.now() + VERIFICATION_REQUEST_TTL_DAYS * DAY_MS)

    const result = await db.$transaction(async (t) => {
      // Idempotency: same key → return existing request.
      const existing = await t.verificationRequest.findUnique({
        where: { idempotencyKey },
      })
      if (existing) {
        return existing
      }

      // Block duplicate active requests for the same (user, category).
      const active = await t.verificationRequest.findFirst({
        where: {
          userId,
          category: cat,
          state: { in: [...ACTIVE_REQUEST_STATES] },
        },
      })
      if (active) {
        throw new VerificationError(
          `An active ${cat} verification request already exists for this user`,
          {
            code: 'ACTIVE_REQUEST_EXISTS',
            statusCode: 409,
            details: { userId, category: cat, activeRequestId: active.id },
          },
        )
      }

      const request = await t.verificationRequest.create({
        data: {
          userId,
          category: cat,
          state: 'requested',
          cost,
          expiresAt,
          idempotencyKey,
        },
      })

      await eventBus.append(t, {
        eventType: 'VerificationRequested',
        aggregateType: 'Verification',
        aggregateId: request.id,
        actorId: actorId ?? null,
        payload: {
          requestId: request.id,
          userId,
          category: cat,
        },
      })

      await auditLog({
        action: 'verification.request',
        entityType: 'VerificationRequest',
        entityId: request.id,
        actorId: actorId ?? userId,
        after: {
          userId,
          category: cat,
          cost,
          expiresAt: expiresAt.toISOString(),
        },
        tx: t,
      })

      return request
    })

    return {
      request: {
        id: result.id,
        userId: result.userId,
        category: result.category,
        state: result.state,
        cost: result.cost,
        provider: result.provider,
        agentId: result.agentId,
        appointmentId: result.appointmentId,
        expiresAt: result.expiresAt,
        createdAt: result.createdAt,
      },
      cost: result.cost,
    }
  }

  // ── scheduleAppointment ──────────────────────────────────────────────────

  /**
   * Create a `VerificationAppointment` (status='scheduled') and advance the
   * request `requested → scheduled`. If an `agentId` is provided, links it
   * to the appointment and the request. Emits
   * `VerificationAppointmentScheduled` (via the state machine) and notifies
   * the user + agent (post-commit, best-effort).
   */
  async scheduleAppointment(
    input: ScheduleAppointmentInput,
  ): Promise<{
    appointmentId: string
    requestId: string
    state: string
    userId: string
    agentId: string | null
    category: string
  }> {
    const { requestId, agentId, scheduledAt, location, actorId } = input

    const result = await db.$transaction(async (t) => {
      const request = await t.verificationRequest.findUnique({
        where: { id: requestId },
      })
      if (!request) {
        throw new VerificationError('VerificationRequest not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { requestId },
        })
      }

      const appointment = await t.verificationAppointment.create({
        data: {
          requestId,
          agentId: agentId ?? null,
          scheduledAt,
          location: location ?? null,
          status: 'scheduled',
        },
      })

      // Advance requested → scheduled (state machine emits
      // VerificationAppointmentScheduled).
      const updated = await advanceVerificationRequest(t, requestId, 'schedule', {
        actorId,
        appointmentId: appointment.id,
        scheduledAt,
        provider:
          agentId != null
            ? 'coterie-agent'
            : (request.provider ?? 'coterie-agent'),
      })

      if (agentId) {
        await t.verificationRequest.update({
          where: { id: requestId },
          data: { agentId },
        })
      }

      await auditLog({
        action: 'verification.appointment.scheduled',
        entityType: 'VerificationAppointment',
        entityId: appointment.id,
        actorId: actorId ?? null,
        after: {
          requestId,
          agentId: agentId ?? null,
          scheduledAt: scheduledAt.toISOString(),
          location: location ?? null,
        },
        tx: t,
      })

      return {
        appointmentId: appointment.id,
        requestId: updated.id,
        state: updated.state,
        userId: request.userId,
        agentId: agentId ?? null,
        category: request.category,
      }
    })

    // Post-commit notifications (best-effort, never throw).
    await notifyBestEffort(result.userId, {
      type: 'verification.appointment_scheduled',
      title: 'Verification appointment scheduled',
      body: `Your ${result.category} verification appointment has been scheduled.`,
      data: {
        requestId: result.requestId,
        appointmentId: result.appointmentId,
      },
    })
    if (result.agentId) {
      await notifyBestEffort(result.agentId, {
        type: 'verification.appointment.assigned',
        title: 'New verification appointment assigned',
        body: 'A verification appointment has been assigned to you.',
        data: {
          requestId: result.requestId,
          appointmentId: result.appointmentId,
        },
      })
    }

    return result
  }

  // ── assignAgent ──────────────────────────────────────────────────────────

  /**
   * Admin / agent self-assign: sets `agentId` on the request and any
   * scheduled appointments that don't yet have one.
   */
  async assignAgent(
    requestId: string,
    agentId: string,
    actorId?: string,
  ): Promise<{ requestId: string; agentId: string }> {
    if (!agentId) {
      throw new VerificationError('agentId is required', {
        code: 'INVALID_AGENT',
        statusCode: 400,
      })
    }
    return db.$transaction(async (t) => {
      const request = await t.verificationRequest.findUnique({
        where: { id: requestId },
      })
      if (!request) {
        throw new VerificationError('VerificationRequest not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { requestId },
        })
      }
      await t.verificationRequest.update({
        where: { id: requestId },
        data: { agentId },
      })
      // Attach to any scheduled appointments lacking an agent.
      await t.verificationAppointment.updateMany({
        where: { requestId, agentId: null },
        data: { agentId },
      })
      await auditLog({
        action: 'verification.agent.assigned',
        entityType: 'VerificationRequest',
        entityId: requestId,
        actorId: actorId ?? null,
        before: { agentId: request.agentId },
        after: { agentId },
        tx: t,
      })
      return { requestId, agentId }
    })
  }

  // ── startVerification ────────────────────────────────────────────────────

  /**
   * Advance the request `scheduled → in_progress`. The `agentId` must match
   * the agent stored on the request (or the request must not yet have an
   * agent assigned, in which case `agentId` is recorded).
   */
  async startVerification(
    requestId: string,
    agentId: string,
  ): Promise<{ requestId: string; state: string }> {
    return db.$transaction(async (t) => {
      const request = await t.verificationRequest.findUnique({
        where: { id: requestId },
      })
      if (!request) {
        throw new VerificationError('VerificationRequest not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { requestId },
        })
      }
      if (request.agentId && request.agentId !== agentId) {
        throw new VerificationError(
          'Only the assigned agent may start this verification',
          {
            code: 'FORBIDDEN_AGENT',
            statusCode: 403,
            details: { requestId, agentId, assignedAgentId: request.agentId },
          },
        )
      }
      if (!request.agentId) {
        await t.verificationRequest.update({
          where: { id: requestId },
          data: { agentId },
        })
      }
      const updated = await advanceVerificationRequest(t, requestId, 'start', {
        actorId: agentId,
      })
      await auditLog({
        action: 'verification.started',
        entityType: 'VerificationRequest',
        entityId: requestId,
        actorId: agentId,
        after: { state: updated.state },
        tx: t,
      })
      return { requestId: updated.id, state: updated.state }
    })
  }

  // ── submitEvidence ───────────────────────────────────────────────────────

  /**
   * Create a `VerificationEvidence` row with `hash = contentHash(storageRef)`.
   * Medical reports (category='std') are always private (`privateAccess=true`)
   * regardless of the caller's request. Does not advance the request state —
   * evidence can be uploaded incrementally.
   */
  async submitEvidence(
    input: SubmitEvidenceInput,
  ): Promise<{ evidenceId: string; hash: string }> {
    const { requestId, kind, storageRef, uploadedBy, privateAccess } = input
    if (!storageRef) {
      throw new VerificationError('storageRef is required', {
        code: 'INVALID_EVIDENCE',
        statusCode: 400,
      })
    }
    const hash = contentHash(storageRef)
    return db.$transaction(async (t) => {
      const request = await t.verificationRequest.findUnique({
        where: { id: requestId },
      })
      if (!request) {
        throw new VerificationError('VerificationRequest not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { requestId },
        })
      }
      const forcedPrivate =
        request.category === 'std' ? true : privateAccess ?? true
      const evidence = await t.verificationEvidence.create({
        data: {
          requestId,
          kind,
          storageRef,
          hash,
          uploadedBy,
          privateAccess: forcedPrivate,
        },
      })
      await auditLog({
        action: 'verification.evidence.uploaded',
        entityType: 'VerificationEvidence',
        entityId: evidence.id,
        actorId: uploadedBy,
        after: {
          requestId,
          kind,
          hash,
          privateAccess: forcedPrivate,
        },
        tx: t,
      })
      return { evidenceId: evidence.id, hash: evidence.hash }
    })
  }

  // ── completeVerification ─────────────────────────────────────────────────

  /**
   * Advance `in_progress → submitted → verified` (if `passed`) or
   * `→ rejected` (if `!passed`). The `verify` transition's onEnter hook
   * creates the `VerificationResult` row and upserts the `VerificationBadge`
   * (status='verified', with `expiresAt` set for std/video). Emits
   * `VerificationCompleted` (via the state machine). Notifies the user
   * (post-commit, best-effort). Writes an audit log row.
   */
  async completeVerification(
    input: CompleteVerificationInput,
  ): Promise<{
    requestId: string
    state: string
    resultId: string | null
    badgeId: string | null
  }> {
    const {
      requestId,
      value,
      rawScore,
      passed,
      notes,
      issuedBy,
      provider,
    } = input

    if (!value) {
      throw new VerificationError('value is required', {
        code: 'INVALID_RESULT',
        statusCode: 400,
      })
    }
    if (typeof passed !== 'boolean') {
      throw new VerificationError('passed (boolean) is required', {
        code: 'INVALID_RESULT',
        statusCode: 400,
      })
    }
    if (!issuedBy) {
      throw new VerificationError('issuedBy is required', {
        code: 'INVALID_RESULT',
        statusCode: 400,
      })
    }

    const result = await db.$transaction(async (t) => {
      const request = await t.verificationRequest.findUnique({
        where: { id: requestId },
      })
      if (!request) {
        throw new VerificationError('VerificationRequest not found', {
          code: 'NOT_FOUND',
          statusCode: 404,
          details: { requestId },
        })
      }

      // If we're still in_progress, advance to 'submitted' first so the
      // state machine accepts the verify/reject event.
      let currentState = request.state
      if (currentState === 'in_progress') {
        const submitted = await advanceVerificationRequest(
          t,
          requestId,
          'submit',
          { actorId: issuedBy },
        )
        currentState = submitted.state
      }

      if (currentState !== 'submitted') {
        throw new VerificationError(
          `Cannot complete verification from state '${currentState}' (expected 'submitted' or 'in_progress')`,
          {
            code: 'INVALID_STATE',
            statusCode: 409,
            details: { requestId, state: currentState },
          },
        )
      }

      const cat = normalizeCategory(request.category) ?? 'appearance'
      const badgeExpiry = badgeExpiresAt(cat)
      const providerName = provider ?? request.provider ?? 'coterie-agent'

      let updated
      let resultId: string | null = null
      let badgeId: string | null = null

      if (passed) {
        updated = await advanceVerificationRequest(
          t,
          requestId,
          'verify',
          {
            actorId: issuedBy,
            value,
            rawScore,
            passed,
            notes,
            issuedBy,
            provider: providerName,
            expiresAt: badgeExpiry ?? undefined,
          },
        )
        // The onEnter hook created the result + badge; fetch their ids.
        const resultRow = await t.verificationResult.findUnique({
          where: { requestId },
          select: { id: true },
        })
        resultId = resultRow?.id ?? null
        const badgeRow = await t.verificationBadge.findUnique({
          where: { requestId },
          select: { id: true },
        })
        badgeId = badgeRow?.id ?? null
      } else {
        updated = await advanceVerificationRequest(
          t,
          requestId,
          'reject',
          { actorId: issuedBy },
        )
      }

      await auditLog({
        action: passed
          ? 'verification.completed.verified'
          : 'verification.completed.rejected',
        entityType: 'VerificationRequest',
        entityId: requestId,
        actorId: issuedBy,
        before: { state: request.state },
        after: {
          state: updated.state,
          value,
          rawScore: rawScore ?? null,
          passed,
          notes: notes ?? null,
          provider: providerName,
          expiresAt: badgeExpiry?.toISOString() ?? null,
        },
        tx: t,
      })

      return {
        requestId: updated.id,
        state: updated.state,
        resultId,
        badgeId,
        userId: request.userId,
        category: request.category,
      }
    })

    // Post-commit notification (best-effort).
    await notifyBestEffort(result.userId, {
      type: passed
        ? 'verification.completed_verified'
        : 'verification.completed_rejected',
      title: passed
        ? 'Verification approved'
        : 'Verification not approved',
      body: passed
        ? `Your ${result.category} verification has been approved.`
        : `Your ${result.category} verification was not approved. Please contact support.`,
      data: {
        requestId: result.requestId,
        category: result.category,
        passed,
      },
    })

    return {
      requestId: result.requestId,
      state: result.state,
      resultId: result.resultId,
      badgeId: result.badgeId,
    }
  }

  // ── expireVerifications ──────────────────────────────────────────────────

  /**
   * Cron entry point — expire verified badges whose `expiresAt` has passed.
   * For each expired badge:
   *   - sets badge.status = 'expired',
   *   - advances the linked request to 'expired' IF its state is one of the
   *     legal 'expire' source states (requested/scheduled/in_progress/
   *     submitted); otherwise the request is left in its terminal state and
   *     we just emit `VerificationExpired` manually,
   *   - writes an audit log row.
   *
   * Returns the count of badges expired.
   */
  async expireVerifications(): Promise<number> {
    const now = new Date()
    const expirable = await db.verificationBadge.findMany({
      where: {
        status: 'verified',
        expiresAt: { lt: now },
      },
      include: { request: true },
    })

    let count = 0
    for (const badge of expirable) {
      await db.$transaction(async (t) => {
        await t.verificationBadge.update({
          where: { id: badge.id },
          data: { status: 'expired' },
        })

        const req = badge.request
        const userId = badge.userId
        const category = badge.category

        if (
          req &&
          ACTIVE_REQUEST_STATES.includes(req.state as (typeof ACTIVE_REQUEST_STATES)[number])
        ) {
          // State machine handles the VerificationExpired emit + state write.
          await advanceVerificationRequest(t, req.id, 'expire', {})
        } else if (req) {
          // Terminal state (verified/rejected/etc.) — emit manually.
          // Also flip the request state to 'expired' directly so the audit
          // trail reflects that the credential has expired.
          await t.verificationRequest.update({
            where: { id: req.id },
            data: { state: 'expired' },
          })
          await eventBus.append(t, {
            eventType: 'VerificationExpired',
            aggregateType: 'Verification',
            aggregateId: req.id,
            actorId: null,
            payload: { requestId: req.id, userId, category },
          })
        } else {
          // Badge with no linked request (legacy data) — just emit.
          await eventBus.append(t, {
            eventType: 'VerificationExpired',
            aggregateType: 'Verification',
            aggregateId: badge.id,
            actorId: null,
            payload: { requestId: '', userId, category },
          })
        }

        await auditLog({
          action: 'verification.expired',
          entityType: 'VerificationBadge',
          entityId: badge.id,
          actorId: null,
          before: { status: 'verified', expiresAt: badge.expiresAt?.toISOString() ?? null },
          after: { status: 'expired', requestId: req?.id ?? null },
          tx: t,
        })
      })
      count++
    }

    return count
  }

  // ── reverify ─────────────────────────────────────────────────────────────

  /**
   * If the user's badge for `category` is expired, kick off a fresh
   * `requestVerification`. If the badge is still verified (or no badge
   * exists), throws `VerificationError` (use `requestVerification` directly).
   */
  async reverify(
    userId: string,
    category: string,
    actorId?: string,
  ): Promise<RequestVerificationResult> {
    const cat = normalizeCategory(category)
    if (!cat) {
      throw new VerificationError(
        `Unknown verification category: ${category}`,
        { code: 'INVALID_CATEGORY', statusCode: 400, details: { category } },
      )
    }
    const badge = await db.verificationBadge.findUnique({
      where: { userId_category: { userId, category: cat } },
    })
    if (!badge || badge.status !== 'expired') {
      throw new VerificationError(
        `No expired ${cat} badge to reverify (current status: ${badge?.status ?? 'none'})`,
        {
          code: 'NOT_EXPIRED',
          statusCode: 409,
          details: { userId, category: cat, currentStatus: badge?.status ?? 'none' },
        },
      )
    }
    return this.requestVerification(
      userId,
      cat,
      newIdempotencyKey('reverify'),
      actorId ?? userId,
    )
  }

  // ── listProviders ────────────────────────────────────────────────────────

  /**
   * Admin helper — list active VerificationProviders, optionally filtered by
   * category.
   */
  async listProviders(category?: string) {
    return db.verificationProvider.findMany({
      where: {
        active: true,
        ...(category ? { category } : {}),
      },
      orderBy: { name: 'asc' },
    })
  }

  // ── listAgents ───────────────────────────────────────────────────────────

  /**
   * Admin helper — list active VerificationAgents (joined with their User
   * profile), optionally filtered by region. `regions` is a JSON array on the
   * agent row; we filter client-side because SQLite can't query into JSON.
   *
   * The `VerificationAgent` model doesn't have a `user` relation (only a
   * `userId` foreign key), so we fetch the matching User rows separately and
   * stitch them in.
   */
  async listAgents(region?: string) {
    const agents = await db.verificationAgent.findMany({
      where: { active: true },
      orderBy: { ratingAvg: 'desc' },
    })
    const userIds = agents.map((a) => a.userId)
    const users =
      userIds.length === 0
        ? []
        : await db.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              name: true,
              handle: true,
              avatarUrl: true,
              location: true,
            },
          })
    const userById = new Map(users.map((u) => [u.id, u]))
    const joined = agents.map((a) => ({
      ...a,
      user: userById.get(a.userId) ?? null,
    }))
    if (!region) return joined
    const lower = region.toLowerCase()
    return joined.filter((a) => {
      try {
        const regions = JSON.parse(a.regions || '[]') as string[]
        return regions.some((r) => r.toLowerCase().includes(lower))
      } catch {
        return false
      }
    })
  }

  // ── getVerificationHistory ───────────────────────────────────────────────

  /**
   * Read-only — all of a user's VerificationRequests (with their evidence
   * metadata + result) and VerificationBadges. NEVER returns evidence
   * content (`storageRef` is omitted from the response).
   */
  async getVerificationHistory(
    userId: string,
  ): Promise<VerificationHistoryItem> {
    const [requests, badges] = await Promise.all([
      db.verificationRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: {
          evidence: {
            select: {
              id: true,
              kind: true,
              hash: true,
              uploadedBy: true,
              privateAccess: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'asc' },
          },
          result: true,
        },
      }),
      db.verificationBadge.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    return {
      requests: requests.map((r) => ({
        id: r.id,
        category: r.category,
        state: r.state,
        cost: r.cost,
        provider: r.provider,
        agentId: r.agentId,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        evidence: r.evidence.map((e) => ({
          id: e.id,
          kind: e.kind,
          hash: e.hash,
          uploadedBy: e.uploadedBy,
          privateAccess: e.privateAccess,
          createdAt: e.createdAt,
        })),
        result: r.result
          ? {
              value: r.result.value,
              rawScore: r.result.rawScore,
              passed: r.result.passed,
              notes: r.result.notes,
              issuedBy: r.result.issuedBy,
              issuedAt: r.result.issuedAt,
            }
          : null,
      })),
      badges: badges.map((b) => ({
        id: b.id,
        category: b.category,
        status: b.status,
        value: b.value,
        provider: b.provider,
        issuedAt: b.issuedAt,
        expiresAt: b.expiresAt,
      })),
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function notifyBestEffort(
  userId: string,
  payload: Parameters<typeof notify>[1],
): Promise<void> {
  if (!userId) return
  try {
    await notify(userId, payload)
  } catch {
    /* best-effort — never block business logic */
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Exported singleton
// ─────────────────────────────────────────────────────────────────────────────

export const verificationService = new VerificationServiceImpl()

// Re-export the NotFoundError so callers can catch state-machine 404s.
export { NotFoundError }
export type { PrismaTransaction }
