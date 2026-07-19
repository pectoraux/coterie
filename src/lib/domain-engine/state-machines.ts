/**
 * Domain state machines + transactional `advanceX` helpers.
 *
 * Each machine is a frozen `StateMachine` built from the schema's state enum.
 * Each `advanceX(tx, id, event, ctx?)` helper:
 *   1. Loads the entity (throws `NotFoundError` if missing).
 *   2. Runs the transition through the machine (guards + onEnter).
 *   3. Persists the new state + lifecycle fields inside the supplied tx
 *      (or a fresh `db.$transaction` when `tx` is null/undefined).
 *   4. Appends the corresponding outbox event(s) via `eventBus.append`.
 *   5. Returns the updated entity.
 *
 * The `ctx` passed to `transition` always includes `{ tx, actorId, ... }` so
 * guards and onEnter hooks can perform transactional side-effects (e.g.
 * creating a VerificationBadge inside the same tx).
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'
import {
  defineStateMachine,
  type Transition,
} from '@/lib/state-machine'

// ─────────────────────────────────────────────────────────────────────────────
// Shared errors
// ─────────────────────────────────────────────────────────────────────────────

export class NotFoundError extends Error {
  readonly code = 'NOT_FOUND'
  readonly statusCode = 404
  readonly entityType: string
  readonly entityId: string
  constructor(entityType: string, id: string) {
    super(`${entityType} not found: ${id}`)
    this.name = 'NotFoundError'
    this.entityType = entityType
    this.entityId = id
    Object.setPrototypeOf(this, NotFoundError.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Transaction helper — use the supplied tx, or open a fresh one.
// ─────────────────────────────────────────────────────────────────────────────

async function runInTx<T>(
  tx: PrismaTransaction | null | undefined,
  fn: (tx: PrismaTransaction) => Promise<T>,
): Promise<T> {
  if (tx) return fn(tx)
  return db.$transaction(fn)
}

type MaybeTx = PrismaTransaction | null | undefined

// ═════════════════════════════════════════════════════════════════════════════
// APPLICATION
// ═════════════════════════════════════════════════════════════════════════════

export type ApplicationState =
  | 'draft'
  | 'submitted'
  | 'negotiating'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'cancelled'

export type ApplicationEvent =
  | 'submit'
  | 'negotiate'
  | 'accept'
  | 'reject'
  | 'cancel'
  | 'expire'

export interface ApplicationTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Required on `accept`. */
  awardedSlots?: number
  /** Required on `accept`. */
  pricePerCycle?: number
  /** Optional — set when a partnership was created alongside the accept. */
  partnershipId?: string
  reason?: string
}

const applicationTransitions: Transition<
  ApplicationState,
  ApplicationEvent,
  ApplicationTransitionCtx
>[] = [
  { from: ['draft'], event: 'submit', to: 'submitted' },
  { from: ['submitted'], event: 'negotiate', to: 'negotiating' },
  {
    from: ['submitted', 'negotiating'],
    event: 'accept',
    to: 'accepted',
    guard: (ctx) => {
      if (ctx.awardedSlots == null || ctx.awardedSlots <= 0) {
        return 'awardedSlots must be a positive integer'
      }
      if (ctx.pricePerCycle == null || ctx.pricePerCycle <= 0) {
        return 'pricePerCycle must be a positive number'
      }
      return true
    },
  },
  { from: ['submitted', 'negotiating'], event: 'reject', to: 'rejected' },
  { from: ['submitted', 'negotiating'], event: 'cancel', to: 'cancelled' },
  { from: ['submitted', 'negotiating'], event: 'expire', to: 'expired' },
]

export const applicationMachine = defineStateMachine<
  ApplicationState,
  ApplicationEvent,
  ApplicationTransitionCtx
>({
  name: 'Application',
  initial: 'draft',
  transitions: applicationTransitions,
})

async function emitApplicationEvent(
  tx: PrismaTransaction,
  event: ApplicationEvent,
  app: {
    id: string
    profileId: string
    applicantId: string
    state: string
    duration: string
    slotsRequested: number
    offeredPrice: number | null
    awardedSlots: number | null
  },
  ctx: ApplicationTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'Application' as const,
    aggregateId: app.id,
    actorId: ctx.actorId ?? null,
    applicationId: app.id,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'submit') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationSubmitted',
      payload: {
        applicationId: app.id,
        profileId: app.profileId,
        applicantId: app.applicantId,
        duration: app.duration,
        slots: app.slotsRequested,
        offeredPrice: app.offeredPrice ?? undefined,
      },
    })
  } else if (event === 'negotiate') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationNegotiated',
      payload: {
        applicationId: app.id,
        by: 'owner',
        awardedSlots: ctx.awardedSlots,
        counterPrice: ctx.pricePerCycle,
      },
    })
  } else if (event === 'accept') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationAccepted',
      partnershipId: ctx.partnershipId ?? null,
      payload: {
        applicationId: app.id,
        partnershipId: ctx.partnershipId ?? '',
        awardedSlots: ctx.awardedSlots ?? app.awardedSlots ?? 0,
        pricePerCycle: ctx.pricePerCycle ?? app.offeredPrice ?? 0,
      },
    })
  } else if (event === 'reject') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationRejected',
      payload: {
        applicationId: app.id,
        reason: ctx.reason,
      },
    })
  } else if (event === 'cancel') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationCancelled',
      payload: {
        applicationId: app.id,
        reason: ctx.reason ?? 'cancelled',
      },
    })
  } else if (event === 'expire') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'ApplicationExpired',
      payload: { applicationId: app.id },
    })
  }
}

export async function advanceApplication(
  tx: MaybeTx,
  id: string,
  event: ApplicationEvent,
  ctx: Omit<ApplicationTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const fullCtx: ApplicationTransitionCtx = { tx: tx2, ...ctx }
    const app = await tx2.application.findUnique({ where: { id } })
    if (!app) throw new NotFoundError('Application', id)
    const result = await applicationMachine.transition(
      app.state as ApplicationState,
      event,
      fullCtx,
    )
    if (!result.changed) return app
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'submit') data.submittedAt = new Date()
    if (event === 'accept' || event === 'reject') data.decidedAt = new Date()
    if (event === 'cancel') data.cancellationReason = ctx.reason ?? null
    if (ctx.awardedSlots != null) data.awardedSlots = ctx.awardedSlots
    if (ctx.pricePerCycle != null) data.offeredPrice = ctx.pricePerCycle
    const updated = await tx2.application.update({ where: { id }, data })
    await emitApplicationEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// PARTNERSHIP
// ═════════════════════════════════════════════════════════════════════════════

export type PartnershipState =
  | 'pending_activation'
  | 'active'
  | 'paused'
  | 'suspended'
  | 'expiring'
  | 'expired'
  | 'terminated'
  | 'renewing'

export type PartnershipEvent =
  | 'activate'
  | 'pause'
  | 'resume'
  | 'suspend'
  | 'mark_expiring'
  | 'renew'
  | 'renew_complete'
  | 'expire'
  | 'terminate'

export interface PartnershipTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Required to `resume` from `suspended` (admin / support authorization). */
  authorized?: boolean
  reason?: string
  /** New endDate for renew flows. */
  newEndDate?: Date | string
}

const partnershipTransitions: Transition<
  PartnershipState,
  PartnershipEvent,
  PartnershipTransitionCtx
>[] = [
  { from: ['pending_activation'], event: 'activate', to: 'active' },
  { from: ['active'], event: 'pause', to: 'paused' },
  { from: ['paused'], event: 'resume', to: 'active' },
  { from: ['active'], event: 'suspend', to: 'suspended' },
  {
    from: ['suspended'],
    event: 'resume',
    to: 'active',
    guard: (ctx) =>
      ctx.authorized === true ||
      'Resuming a suspended partnership requires authorization',
  },
  { from: ['active'], event: 'mark_expiring', to: 'expiring' },
  { from: ['expiring'], event: 'renew', to: 'renewing' },
  { from: ['renewing'], event: 'renew_complete', to: 'active' },
  { from: ['active'], event: 'expire', to: 'expired' },
  { from: ['expiring'], event: 'expire', to: 'expired' },
  { from: ['renewing'], event: 'expire', to: 'expired' },
  // any non-terminated state → terminated
  {
    from: [
      'pending_activation',
      'active',
      'paused',
      'suspended',
      'expiring',
      'renewing',
    ],
    event: 'terminate',
    to: 'terminated',
  },
]

export const partnershipMachine = defineStateMachine<
  PartnershipState,
  PartnershipEvent,
  PartnershipTransitionCtx
>({
  name: 'Partnership',
  initial: 'pending_activation',
  transitions: partnershipTransitions,
})

async function emitPartnershipEvent(
  tx: PrismaTransaction,
  event: PartnershipEvent,
  p: {
    id: string
    profileId: string
    ownerId: string
    holderId: string
    state: string
    duration: string
    slots: number
    pricePerCycle: number
    startDate: Date
    endDate: Date
  },
  ctx: PartnershipTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'Partnership' as const,
    aggregateId: p.id,
    actorId: ctx.actorId ?? null,
    partnershipId: p.id,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'activate') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'PartnershipActivated',
      payload: {
        partnershipId: p.id,
        ownerId: p.ownerId,
        holderId: p.holderId,
        profileId: p.profileId,
        duration: p.duration,
        slots: p.slots,
        pricePerCycle: p.pricePerCycle,
        startDate: p.startDate.toISOString(),
        endDate: p.endDate.toISOString(),
      },
    })
  } else if (event === 'pause') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'PartnershipPaused',
      payload: { partnershipId: p.id, reason: ctx.reason },
    })
  } else if (event === 'suspend') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'PartnershipSuspended',
      payload: { partnershipId: p.id, reason: ctx.reason },
    })
  } else if (event === 'terminate') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'PartnershipTerminated',
      payload: { partnershipId: p.id, reason: ctx.reason },
    })
  } else if (event === 'renew') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'PartnershipRenewing',
      payload: {
        partnershipId: p.id,
        newEndDate:
          ctx.newEndDate instanceof Date
            ? ctx.newEndDate.toISOString()
            : (ctx.newEndDate ?? p.endDate.toISOString()),
      },
    })
  } else if (event === 'renew_complete') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'SubscriptionRenewed',
      payload: {
        partnershipId: p.id,
        newEndDate: p.endDate.toISOString(),
      },
    })
  }
}

export async function advancePartnership(
  tx: MaybeTx,
  id: string,
  event: PartnershipEvent,
  ctx: Omit<PartnershipTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const fullCtx: PartnershipTransitionCtx = { tx: tx2, ...ctx }
    const p = await tx2.partnership.findUnique({ where: { id } })
    if (!p) throw new NotFoundError('Partnership', id)
    const result = await partnershipMachine.transition(
      p.state as PartnershipState,
      event,
      fullCtx,
    )
    if (!result.changed) return p
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'suspend' || event === 'terminate') {
      data.active = false
    }
    if (event === 'resume' || event === 'activate' || event === 'renew_complete') {
      data.active = true
    }
    if ((event === 'renew' || event === 'renew_complete') && ctx.newEndDate) {
      data.endDate =
        ctx.newEndDate instanceof Date ? ctx.newEndDate : new Date(ctx.newEndDate)
    }
    const updated = await tx2.partnership.update({ where: { id }, data })
    await emitPartnershipEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// VERIFICATION REQUEST
// ═════════════════════════════════════════════════════════════════════════════

export type VerificationState =
  | 'requested'
  | 'scheduled'
  | 'in_progress'
  | 'submitted'
  | 'verified'
  | 'expired'
  | 'rejected'
  | 'cancelled'

export type VerificationEvent =
  | 'schedule'
  | 'start'
  | 'submit'
  | 'verify'
  | 'reject'
  | 'expire'
  | 'cancel'

export interface VerificationTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Scheduling */
  appointmentId?: string
  scheduledAt?: Date | string
  /** Verification result (required on `verify`). */
  value?: string
  passed?: boolean
  rawScore?: number
  notes?: string
  issuedBy?: string
  provider?: string
  expiresAt?: Date | string
  reason?: string
}

/**
 * Full ctx handed to the verification machine — the entity fields
 * (requestId / userId / category) are injected by `advanceVerification` from
 * the loaded VerificationRequest row so guards and onEnter can use them.
 */
export type VerificationMachineCtx = VerificationTransitionCtx & {
  requestId: string
  userId: string
  category: string
}

const verificationTransitions: Transition<
  VerificationState,
  VerificationEvent,
  VerificationMachineCtx
>[] = [
  { from: ['requested'], event: 'schedule', to: 'scheduled' },
  { from: ['scheduled'], event: 'start', to: 'in_progress' },
  { from: ['in_progress'], event: 'submit', to: 'submitted' },
  {
    from: ['submitted'],
    event: 'verify',
    to: 'verified',
    guard: (ctx) => {
      if (!ctx.value) return 'value is required to verify'
      if (typeof ctx.passed !== 'boolean') return 'passed (boolean) is required to verify'
      if (!ctx.issuedBy) return 'issuedBy is required to verify'
      return true
    },
    onEnter: async (ctx) => {
      // Create VerificationResult + VerificationBadge (status=verified).
      await ctx.tx.verificationResult.create({
        data: {
          requestId: ctx.requestId,
          value: ctx.value!,
          rawScore: ctx.rawScore ?? null,
          passed: ctx.passed!,
          notes: ctx.notes ?? null,
          issuedBy: ctx.issuedBy!,
        },
      })
      const expiresAt =
        ctx.expiresAt instanceof Date
          ? ctx.expiresAt
          : ctx.expiresAt
            ? new Date(ctx.expiresAt)
            : null
      await ctx.tx.verificationBadge.upsert({
        where: {
          userId_category: {
            userId: ctx.userId,
            category: ctx.category,
          },
        },
        create: {
          userId: ctx.userId,
          requestId: ctx.requestId,
          category: ctx.category,
          status: 'verified',
          value: ctx.value!,
          provider: ctx.provider ?? null,
          issuedAt: new Date(),
          expiresAt,
        },
        update: {
          requestId: ctx.requestId,
          status: 'verified',
          value: ctx.value!,
          provider: ctx.provider ?? null,
          issuedAt: new Date(),
          expiresAt,
        },
      })
    },
  },
  { from: ['submitted'], event: 'reject', to: 'rejected' },
  {
    from: ['requested', 'scheduled', 'in_progress', 'submitted'],
    event: 'cancel',
    to: 'cancelled',
  },
  {
    from: ['requested', 'scheduled', 'in_progress', 'submitted'],
    event: 'expire',
    to: 'expired',
  },
]

export const verificationMachine = defineStateMachine<
  VerificationState,
  VerificationEvent,
  VerificationMachineCtx
>({
  name: 'VerificationRequest',
  initial: 'requested',
  transitions: verificationTransitions,
})

async function emitVerificationEvent(
  tx: PrismaTransaction,
  event: VerificationEvent,
  v: {
    id: string
    userId: string
    category: string
    state: string
  },
  ctx: VerificationTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'Verification' as const,
    aggregateId: v.id,
    actorId: ctx.actorId ?? null,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'schedule') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'VerificationAppointmentScheduled',
      payload: {
        requestId: v.id,
        userId: v.userId,
        category: v.category,
        appointmentId: ctx.appointmentId ?? '',
        scheduledAt:
          ctx.scheduledAt instanceof Date
            ? ctx.scheduledAt.toISOString()
            : (ctx.scheduledAt ?? new Date().toISOString()),
      },
    })
  } else if (event === 'verify') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'VerificationCompleted',
      payload: {
        requestId: v.id,
        userId: v.userId,
        category: v.category,
        value: ctx.value ?? '',
        passed: ctx.passed ?? false,
      },
    })
  } else if (event === 'expire') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'VerificationExpired',
      payload: {
        requestId: v.id,
        userId: v.userId,
        category: v.category,
      },
    })
  }
}

export async function advanceVerification(
  tx: MaybeTx,
  id: string,
  event: VerificationEvent,
  ctx: Omit<VerificationTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const v = await tx2.verificationRequest.findUnique({ where: { id } })
    if (!v) throw new NotFoundError('VerificationRequest', id)
    const fullCtx: VerificationMachineCtx = {
      tx: tx2,
      requestId: v.id,
      userId: v.userId,
      category: v.category,
      ...ctx,
    }
    const result = await verificationMachine.transition(
      v.state as VerificationState,
      event,
      fullCtx,
    )
    if (!result.changed) return v
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'schedule') {
      if (ctx.appointmentId) data.appointmentId = ctx.appointmentId
      if (ctx.provider) data.provider = ctx.provider
    }
    if (event === 'verify' && ctx.expiresAt) {
      data.expiresAt =
        ctx.expiresAt instanceof Date ? ctx.expiresAt : new Date(ctx.expiresAt)
    }
    const updated = await tx2.verificationRequest.update({
      where: { id },
      data,
    })
    await emitVerificationEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// MEETING
// ═════════════════════════════════════════════════════════════════════════════

export type MeetingState =
  | 'pending'
  | 'handshaking'
  | 'measuring'
  | 'verified'
  | 'failed'
  | 'expired'
  | 'syncing'
  | 'synced'

export type MeetingEvent =
  | 'handshake'
  | 'measure'
  | 'verify'
  | 'fail'
  | 'expire'
  | 'sync_start'
  | 'sync_complete'

export interface MeetingTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Proof fields — set on `verify`. */
  distanceM?: number
  durationSec?: number
  proofHash?: string
  signature?: string
  challenge?: string
  response?: string
  deviceIdInitiator?: string
  deviceIdReceiver?: string
  gpsInitiator?: unknown
  gpsReceiver?: unknown
  bleRssi?: number
  failureReason?: string
}

const meetingTransitions: Transition<
  MeetingState,
  MeetingEvent,
  MeetingTransitionCtx & { meetingId: string }
>[] = [
  { from: ['pending'], event: 'handshake', to: 'handshaking' },
  { from: ['handshaking'], event: 'measure', to: 'measuring' },
  {
    from: ['measuring'],
    event: 'verify',
    to: 'verified',
    guard: (ctx) => {
      if (!ctx.proofHash) return 'proofHash is required to verify a meeting'
      if (!ctx.signature) return 'signature is required to verify a meeting'
      return true
    },
    onEnter: async (ctx) => {
      await ctx.tx.meetingAuditLog.create({
        data: {
          meetingId: ctx.meetingId,
          event: 'verified',
          detail: JSON.stringify({
            distanceM: ctx.distanceM ?? null,
            durationSec: ctx.durationSec ?? null,
            proofHash: ctx.proofHash ?? null,
            bleRssi: ctx.bleRssi ?? null,
          }),
        },
      })
    },
  },
  {
    from: ['handshaking', 'measuring'],
    event: 'fail',
    to: 'failed',
  },
  {
    from: ['pending', 'handshaking', 'measuring'],
    event: 'expire',
    to: 'expired',
  },
  { from: ['verified'], event: 'sync_start', to: 'syncing' },
  { from: ['syncing'], event: 'sync_complete', to: 'synced' },
]

export const meetingMachine = defineStateMachine<
  MeetingState,
  MeetingEvent,
  MeetingTransitionCtx & { meetingId: string }
>({
  name: 'Meeting',
  initial: 'pending',
  transitions: meetingTransitions,
})

async function emitMeetingEvent(
  tx: PrismaTransaction,
  event: MeetingEvent,
  m: {
    id: string
    partnershipId: string | null
    initiatorId: string
    receiverId: string
    state: string
    distanceM: number | null
    durationSec: number | null
    proofHash: string | null
  },
  ctx: MeetingTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'Meeting' as const,
    aggregateId: m.id,
    actorId: ctx.actorId ?? null,
    partnershipId: m.partnershipId ?? null,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'verify') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'MeetingVerified',
      payload: {
        meetingId: m.id,
        partnershipId: m.partnershipId ?? '',
        initiatorId: m.initiatorId,
        receiverId: m.receiverId,
        distanceM: m.distanceM ?? 0,
        durationSec: m.durationSec ?? 0,
        proofHash: m.proofHash ?? '',
      },
    })
  } else if (event === 'fail') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'MeetingFailed',
      payload: {
        meetingId: m.id,
        reason: ctx.failureReason ?? 'verification_failed',
      },
    })
  }
}

export async function advanceMeeting(
  tx: MaybeTx,
  id: string,
  event: MeetingEvent,
  ctx: Omit<MeetingTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const m = await tx2.meeting.findUnique({ where: { id } })
    if (!m) throw new NotFoundError('Meeting', id)
    const fullCtx: MeetingTransitionCtx & { meetingId: string } = {
      tx: tx2,
      meetingId: m.id,
      ...ctx,
    }
    const result = await meetingMachine.transition(
      m.state as MeetingState,
      event,
      fullCtx,
    )
    if (!result.changed) return m
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'verify') {
      if (ctx.proofHash) data.proofHash = ctx.proofHash
      if (ctx.signature) data.signature = ctx.signature
      if (ctx.challenge) data.challenge = ctx.challenge
      if (ctx.response) data.response = ctx.response
      if (ctx.distanceM != null) data.distanceM = ctx.distanceM
      if (ctx.durationSec != null) data.durationSec = ctx.durationSec
      if (ctx.deviceIdInitiator) data.deviceIdInitiator = ctx.deviceIdInitiator
      if (ctx.deviceIdReceiver) data.deviceIdReceiver = ctx.deviceIdReceiver
      if (ctx.gpsInitiator != null) data.gpsInitiator = ctx.gpsInitiator as object
      if (ctx.gpsReceiver != null) data.gpsReceiver = ctx.gpsReceiver as object
      if (ctx.bleRssi != null) data.bleRssi = ctx.bleRssi
      data.verifiedAt = new Date()
    }
    if (event === 'fail' && ctx.failureReason) {
      data.failureReason = ctx.failureReason
    }
    if (event === 'sync_complete') {
      data.syncedAt = new Date()
    }
    const updated = await tx2.meeting.update({ where: { id }, data })
    await emitMeetingEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// SWAP
// ═════════════════════════════════════════════════════════════════════════════

export type SwapState =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'effective'

export type SwapEvent =
  | 'accept'
  | 'reject'
  | 'expire'
  | 'cancel'
  | 'effectuate'

export interface SwapTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Set on `accept` — when the swap becomes effective. */
  effectiveAt?: Date | string
  reason?: string
}

const swapTransitions: Transition<SwapState, SwapEvent, SwapTransitionCtx>[] = [
  { from: ['pending'], event: 'accept', to: 'accepted' },
  { from: ['pending'], event: 'reject', to: 'rejected' },
  { from: ['pending'], event: 'cancel', to: 'cancelled' },
  { from: ['pending'], event: 'expire', to: 'expired' },
  {
    from: ['accepted'],
    event: 'effectuate',
    to: 'effective',
    guard: (ctx) => {
      // Allow effectuation only when effectiveAt has passed (or now).
      if (!ctx.effectiveAt) {
        return 'effectiveAt is required to effectuate a swap'
      }
      const eff =
        ctx.effectiveAt instanceof Date
          ? ctx.effectiveAt
          : new Date(ctx.effectiveAt)
      if (eff.getTime() > Date.now()) {
        return 'swap cannot be effectuated before effectiveAt'
      }
      return true
    },
  },
  { from: ['accepted'], event: 'cancel', to: 'cancelled' },
]

export const swapMachine = defineStateMachine<
  SwapState,
  SwapEvent,
  SwapTransitionCtx
>({
  name: 'Swap',
  initial: 'pending',
  transitions: swapTransitions,
})

async function emitSwapEvent(
  tx: PrismaTransaction,
  event: SwapEvent,
  s: {
    id: string
    market: string
    mode: string
    requesterId: string
    offererId: string
    offerProfileId: string | null
    requestProfileId: string | null
    partnershipId: string | null
    state: string
    effectiveAt: Date | null
  },
  ctx: SwapTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'Swap' as const,
    aggregateId: s.id,
    actorId: ctx.actorId ?? null,
    partnershipId: s.partnershipId ?? null,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'accept') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'SwapAccepted',
      payload: {
        swapId: s.id,
        by: ctx.actorId ?? s.offererId,
        effectiveAt: s.effectiveAt
          ? s.effectiveAt.toISOString()
          : new Date().toISOString(),
      },
    })
  } else if (event === 'reject') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'SwapRejected',
      payload: {
        swapId: s.id,
        by: ctx.actorId ?? s.offererId,
        reason: ctx.reason,
      },
    })
  } else if (event === 'effectuate') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'SwapEffective',
      payload: {
        swapId: s.id,
        partnershipId: s.partnershipId ?? undefined,
      },
    })
  }
}

export async function advanceSwap(
  tx: MaybeTx,
  id: string,
  event: SwapEvent,
  ctx: Omit<SwapTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const s = await tx2.swap.findUnique({ where: { id } })
    if (!s) throw new NotFoundError('Swap', id)
    const fullCtx: SwapTransitionCtx = { tx: tx2, ...ctx }
    const result = await swapMachine.transition(
      s.state as SwapState,
      event,
      fullCtx,
    )
    if (!result.changed) return s
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'accept' && ctx.effectiveAt) {
      data.effectiveAt =
        ctx.effectiveAt instanceof Date
          ? ctx.effectiveAt
          : new Date(ctx.effectiveAt)
    }
    const updated = await tx2.swap.update({ where: { id }, data })
    await emitSwapEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// LOTTERY
// ═════════════════════════════════════════════════════════════════════════════

export type LotteryState = 'open' | 'drawing' | 'completed' | 'cancelled'

export type LotteryEvent = 'draw' | 'complete' | 'cancel'

export interface LotteryTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  /** Winner user id — required on `complete`. */
  winnerId?: string
  sagaId?: string
}

const lotteryTransitions: Transition<
  LotteryState,
  LotteryEvent,
  LotteryTransitionCtx
>[] = [
  { from: ['open'], event: 'draw', to: 'drawing' },
  {
    from: ['drawing'],
    event: 'complete',
    to: 'completed',
    guard: (ctx) =>
      !!ctx.winnerId || 'winnerId is required to complete a lottery',
  },
  { from: ['open', 'drawing'], event: 'cancel', to: 'cancelled' },
]

export const lotteryMachine = defineStateMachine<
  LotteryState,
  LotteryEvent,
  LotteryTransitionCtx
>({
  name: 'Lottery',
  initial: 'open',
  transitions: lotteryTransitions,
})

async function emitLotteryEvent(
  tx: PrismaTransaction,
  event: LotteryEvent,
  l: {
    id: string
    creatorId: string
    title: string
    ticketPrice: number
    maxTickets: number
    ticketsSold: number
    targetDuration: string
    targetSlots: number
    winnerId: string | null
  },
  ctx: LotteryTransitionCtx,
): Promise<void> {
  if (event === 'complete') {
    await eventBus.append(tx, {
      eventType: 'LotteryCompleted',
      aggregateType: 'Lottery',
      aggregateId: l.id,
      actorId: ctx.actorId ?? null,
      metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
      payload: {
        lotteryId: l.id,
        winnerId: l.winnerId ?? ctx.winnerId ?? '',
        totalPool: l.ticketPrice * l.ticketsSold,
        ticketsSold: l.ticketsSold,
      },
    })
  }
}

export async function advanceLottery(
  tx: MaybeTx,
  id: string,
  event: LotteryEvent,
  ctx: Omit<LotteryTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const l = await tx2.lottery.findUnique({ where: { id } })
    if (!l) throw new NotFoundError('Lottery', id)
    const fullCtx: LotteryTransitionCtx = { tx: tx2, ...ctx }
    const result = await lotteryMachine.transition(
      l.state as LotteryState,
      event,
      fullCtx,
    )
    if (!result.changed) return l
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'complete' && ctx.winnerId) {
      data.winnerId = ctx.winnerId
    }
    if (ctx.sagaId) {
      data.sagaId = ctx.sagaId
    }
    const updated = await tx2.lottery.update({ where: { id }, data })
    await emitLotteryEvent(tx2, event, updated, fullCtx)
    return updated
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// MONTHLY CYCLE
// ═════════════════════════════════════════════════════════════════════════════

export type MonthlyCycleState =
  | 'scheduled'
  | 'invoiced'
  | 'paid'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'skipped'

export type MonthlyCycleEvent =
  | 'invoice'
  | 'pay'
  | 'begin_verify'
  | 'complete'
  | 'fail'
  | 'skip'

export interface MonthlyCycleTransitionCtx {
  tx: PrismaTransaction
  actorId?: string
  correlationId?: string
  paymentIntentId?: string
  payoutReleased?: number
  payoutLocked?: number
  ratingAverage?: number
  reason?: string
}

const monthlyCycleTransitions: Transition<
  MonthlyCycleState,
  MonthlyCycleEvent,
  MonthlyCycleTransitionCtx
>[] = [
  { from: ['scheduled'], event: 'invoice', to: 'invoiced' },
  { from: ['invoiced'], event: 'pay', to: 'paid' },
  { from: ['paid'], event: 'begin_verify', to: 'verifying' },
  { from: ['verifying'], event: 'complete', to: 'completed' },
  { from: ['verifying', 'invoiced', 'paid'], event: 'fail', to: 'failed' },
  { from: ['scheduled'], event: 'skip', to: 'skipped' },
]

export const monthlyCycleMachine = defineStateMachine<
  MonthlyCycleState,
  MonthlyCycleEvent,
  MonthlyCycleTransitionCtx
>({
  name: 'MonthlyCycle',
  initial: 'scheduled',
  transitions: monthlyCycleTransitions,
})

async function emitMonthlyCycleEvent(
  tx: PrismaTransaction,
  event: MonthlyCycleEvent,
  c: {
    id: string
    partnershipId: string
    cycleNumber: number
    periodEnd: Date
    grossAmount: number
    payoutReleased: number
    payoutLocked: number
    paymentIntentId: string | null
    state: string
  },
  ctx: MonthlyCycleTransitionCtx,
): Promise<void> {
  const base = {
    aggregateType: 'MonthlyCycle' as const,
    aggregateId: c.id,
    actorId: ctx.actorId ?? null,
    partnershipId: c.partnershipId,
    metadata: ctx.correlationId ? { correlationId: ctx.correlationId } : null,
  }
  if (event === 'pay') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'MonthlyPaymentCreated',
      payload: {
        partnershipId: c.partnershipId,
        cycleId: c.id,
        paymentIntentId: ctx.paymentIntentId ?? c.paymentIntentId ?? '',
        amount: c.grossAmount,
      },
    })
  } else if (event === 'complete') {
    await eventBus.append(tx, {
      ...base,
      eventType: 'MonthlyPaymentCompleted',
      payload: {
        partnershipId: c.partnershipId,
        cycleId: c.id,
        paymentIntentId: ctx.paymentIntentId ?? c.paymentIntentId ?? '',
        payoutReleased: ctx.payoutReleased ?? c.payoutReleased,
        payoutLocked: ctx.payoutLocked ?? c.payoutLocked,
      },
    })
  }
}

export async function advanceMonthlyCycle(
  tx: MaybeTx,
  id: string,
  event: MonthlyCycleEvent,
  ctx: Omit<MonthlyCycleTransitionCtx, 'tx'> & { tx?: PrismaTransaction } = {},
): Promise<{
  id: string
  state: string
  [k: string]: unknown
}> {
  return runInTx(tx, async (tx2) => {
    const c = await tx2.monthlyCycle.findUnique({ where: { id } })
    if (!c) throw new NotFoundError('MonthlyCycle', id)
    const fullCtx: MonthlyCycleTransitionCtx = { tx: tx2, ...ctx }
    const result = await monthlyCycleMachine.transition(
      c.state as MonthlyCycleState,
      event,
      fullCtx,
    )
    if (!result.changed) return c
    const data: Record<string, unknown> = { state: result.next }
    if (event === 'pay' && ctx.paymentIntentId) {
      data.paymentIntentId = ctx.paymentIntentId
    }
    if (event === 'complete') {
      data.processedAt = new Date()
      if (ctx.payoutReleased != null) data.payoutReleased = ctx.payoutReleased
      if (ctx.payoutLocked != null) data.payoutLocked = ctx.payoutLocked
      if (ctx.ratingAverage != null) data.ratingAverage = ctx.ratingAverage
    }
    if (event === 'fail' && ctx.reason) {
      // No dedicated reason column — store in paymentIntentId? No. Skip.
    }
    const updated = await tx2.monthlyCycle.update({ where: { id }, data })
    await emitMonthlyCycleEvent(tx2, event, updated, fullCtx)
    return updated
  })
}
