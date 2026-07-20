/**
 * Domain event catalog — OpenAPI documentation for the 39 domain events
 * emitted by Coterie aggregates.
 *
 * Events are appended to the `OutboxEvent` table inside the same Prisma
 * transaction as the aggregate mutation; the `EventBus` later dispatches
 * them to cross-aggregate handlers (see `src/lib/events/handlers.ts`).
 *
 * This module does NOT add anything to the OpenAPI document's `paths` —
 * events are not HTTP endpoints. Instead, it exposes:
 *
 *   - `domainEventCatalog()` → a JSON-friendly catalog used by the
 *     `x-domain-events` info extension on the OpenAPI document.
 *   - `DomainEventSchema` → a single schema component describing the
 *     envelope (`type`, `aggregateType`, `aggregateId`, `actorId`,
 *     `payload`, `metadata`).
 *
 * Reference: `src/lib/events/types.ts` is the authoritative source —
 * every event name + payload shape here mirrors an entry in
 * `EventPayloadMap`.
 *
 * Server-only. No routes. No tests.
 */

import type { SchemaObject } from './spec'

// ─────────────────────────────────────────────────────────────────────────────
// Event catalog (name + aggregate + payload schema + description)
// ─────────────────────────────────────────────────────────────────────────────

export interface DomainEventCatalogEntry {
  type: string
  aggregateType: string
  description: string
  payload: SchemaObject
}

const applicationSubmitted: SchemaObject = {
  type: 'object',
  properties: {
    applicationId: { type: 'string' },
    profileId: { type: 'string' },
    applicantId: { type: 'string' },
    duration: { type: 'string', enum: ['monthly', 'yearly'] },
    slots: { type: 'integer' },
    offeredPrice: { type: 'number', nullable: true },
  },
  required: ['applicationId', 'profileId', 'applicantId', 'duration', 'slots'],
}

const applicationNegotiated: SchemaObject = {
  type: 'object',
  properties: {
    applicationId: { type: 'string' },
    by: { type: 'string', enum: ['applicant', 'owner'] },
    counterPrice: { type: 'number', nullable: true },
    awardedSlots: { type: 'integer', nullable: true },
  },
  required: ['applicationId', 'by'],
}

const applicationAccepted: SchemaObject = {
  type: 'object',
  properties: {
    applicationId: { type: 'string' },
    partnershipId: { type: 'string' },
    awardedSlots: { type: 'integer' },
    pricePerCycle: { type: 'number' },
  },
  required: ['applicationId', 'partnershipId', 'awardedSlots', 'pricePerCycle'],
}

const applicationRejected: SchemaObject = {
  type: 'object',
  properties: { applicationId: { type: 'string' }, reason: { type: 'string', nullable: true } },
  required: ['applicationId'],
}

const applicationCancelled: SchemaObject = {
  type: 'object',
  properties: { applicationId: { type: 'string' }, reason: { type: 'string' } },
  required: ['applicationId', 'reason'],
}

const applicationExpired: SchemaObject = {
  type: 'object',
  properties: { applicationId: { type: 'string' } },
  required: ['applicationId'],
}

const partnershipActivated: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    ownerId: { type: 'string' },
    holderId: { type: 'string' },
    profileId: { type: 'string' },
    duration: { type: 'string', enum: ['monthly', 'yearly'] },
    slots: { type: 'integer' },
    pricePerCycle: { type: 'number' },
    startDate: { type: 'string', format: 'date-time' },
    endDate: { type: 'string', format: 'date-time' },
  },
  required: ['partnershipId', 'ownerId', 'holderId', 'profileId', 'duration', 'slots', 'pricePerCycle', 'startDate', 'endDate'],
}

const partnershipTransition: SchemaObject = {
  type: 'object',
  properties: { partnershipId: { type: 'string' }, reason: { type: 'string', nullable: true } },
  required: ['partnershipId'],
}

const partnershipRenewing: SchemaObject = {
  type: 'object',
  properties: { partnershipId: { type: 'string' }, newEndDate: { type: 'string', format: 'date-time' } },
  required: ['partnershipId', 'newEndDate'],
}

const subscriptionRenewed: SchemaObject = {
  type: 'object',
  properties: { partnershipId: { type: 'string' }, newEndDate: { type: 'string', format: 'date-time' } },
  required: ['partnershipId', 'newEndDate'],
}

const monthlyCycleCreated: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    cycleId: { type: 'string' },
    cycleNumber: { type: 'integer' },
    periodEnd: { type: 'string', format: 'date-time' },
    grossAmount: { type: 'number' },
  },
  required: ['partnershipId', 'cycleId', 'cycleNumber', 'periodEnd', 'grossAmount'],
}

const monthlyPaymentCreated: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    cycleId: { type: 'string' },
    paymentIntentId: { type: 'string' },
    amount: { type: 'number' },
  },
  required: ['partnershipId', 'cycleId', 'paymentIntentId', 'amount'],
}

const monthlyPaymentCompleted: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    cycleId: { type: 'string' },
    paymentIntentId: { type: 'string' },
    payoutReleased: { type: 'number' },
    payoutLocked: { type: 'number' },
  },
  required: ['partnershipId', 'cycleId', 'paymentIntentId', 'payoutReleased', 'payoutLocked'],
}

const meetingVerified: SchemaObject = {
  type: 'object',
  properties: {
    meetingId: { type: 'string' },
    partnershipId: { type: 'string' },
    initiatorId: { type: 'string' },
    receiverId: { type: 'string' },
    distanceM: { type: 'number' },
    durationSec: { type: 'integer' },
    proofHash: { type: 'string' },
  },
  required: ['meetingId', 'partnershipId', 'initiatorId', 'receiverId', 'distanceM', 'durationSec', 'proofHash'],
}

const meetingFailed: SchemaObject = {
  type: 'object',
  properties: { meetingId: { type: 'string' }, reason: { type: 'string' } },
  required: ['meetingId', 'reason'],
}

const ratingSubmitted: SchemaObject = {
  type: 'object',
  properties: {
    ratingId: { type: 'string' },
    rateeId: { type: 'string' },
    role: { type: 'string', enum: ['subscriber', 'owner'] },
    average: { type: 'number' },
    month: { type: 'string', description: 'YYYY-MM' },
  },
  required: ['ratingId', 'rateeId', 'role', 'average', 'month'],
}

const lotteryCreated: SchemaObject = {
  type: 'object',
  properties: {
    lotteryId: { type: 'string' },
    creatorId: { type: 'string' },
    title: { type: 'string' },
    ticketPrice: { type: 'number' },
    maxTickets: { type: 'integer' },
    targetDuration: { type: 'string', enum: ['monthly', 'yearly'] },
    targetSlots: { type: 'integer' },
  },
  required: ['lotteryId', 'creatorId', 'title', 'ticketPrice', 'maxTickets', 'targetDuration', 'targetSlots'],
}

const lotteryTicketPurchased: SchemaObject = {
  type: 'object',
  properties: {
    lotteryId: { type: 'string' },
    ticketId: { type: 'string' },
    userId: { type: 'string' },
    quantity: { type: 'integer' },
    amountPaid: { type: 'number' },
  },
  required: ['lotteryId', 'ticketId', 'userId', 'quantity', 'amountPaid'],
}

const lotteryCompleted: SchemaObject = {
  type: 'object',
  properties: {
    lotteryId: { type: 'string' },
    winnerId: { type: 'string' },
    totalPool: { type: 'number' },
    ticketsSold: { type: 'integer' },
  },
  required: ['lotteryId', 'winnerId', 'totalPool', 'ticketsSold'],
}

const swapRequested: SchemaObject = {
  type: 'object',
  properties: {
    swapId: { type: 'string' },
    market: { type: 'string', enum: ['subscriber', 'owner'] },
    mode: { type: 'string', enum: ['temporary', 'permanent'] },
    requesterId: { type: 'string' },
    offererId: { type: 'string' },
    offerProfileId: { type: 'string', nullable: true },
    requestProfileId: { type: 'string', nullable: true },
    partnershipId: { type: 'string', nullable: true },
  },
  required: ['swapId', 'market', 'mode', 'requesterId', 'offererId'],
}

const swapAccepted: SchemaObject = {
  type: 'object',
  properties: { swapId: { type: 'string' }, by: { type: 'string' }, effectiveAt: { type: 'string', format: 'date-time' } },
  required: ['swapId', 'by', 'effectiveAt'],
}

const swapRejected: SchemaObject = {
  type: 'object',
  properties: { swapId: { type: 'string' }, by: { type: 'string' }, reason: { type: 'string', nullable: true } },
  required: ['swapId', 'by'],
}

const swapEffective: SchemaObject = {
  type: 'object',
  properties: { swapId: { type: 'string' }, partnershipId: { type: 'string', nullable: true } },
  required: ['swapId'],
}

const fundsLocked: SchemaObject = {
  type: 'object',
  properties: {
    walletId: { type: 'string' },
    amount: { type: 'number' },
    currency: { type: 'string' },
    purpose: { type: 'string', enum: ['subscription', 'upkeep', 'payout', 'escrow', 'fee'] },
    refId: { type: 'string' },
  },
  required: ['walletId', 'amount', 'currency', 'purpose', 'refId'],
}

const fundsReleased: SchemaObject = fundsLocked

const depositCompleted: SchemaObject = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    walletId: { type: 'string' },
    amount: { type: 'number' },
    currency: { type: 'string' },
    paymentIntentId: { type: 'string' },
  },
  required: ['userId', 'walletId', 'amount', 'currency', 'paymentIntentId'],
}

const withdrawalCompleted: SchemaObject = depositCompleted

const webhookProcessed: SchemaObject = {
  type: 'object',
  properties: { provider: { type: 'string' }, eventType: { type: 'string' }, externalId: { type: 'string' } },
  required: ['provider', 'eventType', 'externalId'],
}

const verificationRequested: SchemaObject = {
  type: 'object',
  properties: { requestId: { type: 'string' }, userId: { type: 'string' }, category: { type: 'string' } },
  required: ['requestId', 'userId', 'category'],
}

const verificationAppointmentScheduled: SchemaObject = {
  type: 'object',
  properties: { requestId: { type: 'string' }, userId: { type: 'string' }, category: { type: 'string' }, appointmentId: { type: 'string' }, scheduledAt: { type: 'string', format: 'date-time' } },
  required: ['requestId', 'userId', 'category', 'appointmentId', 'scheduledAt'],
}

const verificationCompleted: SchemaObject = {
  type: 'object',
  properties: { requestId: { type: 'string' }, userId: { type: 'string' }, category: { type: 'string' }, value: { type: 'string' }, passed: { type: 'boolean' } },
  required: ['requestId', 'userId', 'category', 'value', 'passed'],
}

const verificationExpired: SchemaObject = {
  type: 'object',
  properties: { requestId: { type: 'string' }, userId: { type: 'string' }, category: { type: 'string' } },
  required: ['requestId', 'userId', 'category'],
}

const userSuspended: SchemaObject = {
  type: 'object',
  properties: { userId: { type: 'string' }, reason: { type: 'string', nullable: true } },
  required: ['userId'],
}

const userReactivated: SchemaObject = {
  type: 'object',
  properties: { userId: { type: 'string' } },
  required: ['userId'],
}

const roleChanged: SchemaObject = {
  type: 'object',
  properties: { userId: { type: 'string' }, role: { type: 'string' }, before: { type: 'string', nullable: true }, reason: { type: 'string', nullable: true } },
  required: ['userId', 'role'],
}

const configUpdated: SchemaObject = {
  type: 'object',
  properties: { key: { type: 'string' }, before: {}, after: {}, actorId: { type: 'string' } },
  required: ['key', 'actorId'],
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalog (single source of truth for the 39 events)
// ─────────────────────────────────────────────────────────────────────────────

export const DOMAIN_EVENT_CATALOG: DomainEventCatalogEntry[] = [
  { type: 'ApplicationSubmitted', aggregateType: 'Application', description: 'A user submitted a partnership application.', payload: applicationSubmitted },
  { type: 'ApplicationNegotiated', aggregateType: 'Application', description: 'A counter-offer was made by either side.', payload: applicationNegotiated },
  { type: 'ApplicationAccepted', aggregateType: 'Application', description: 'The owner accepted the application; a partnership was activated.', payload: applicationAccepted },
  { type: 'ApplicationRejected', aggregateType: 'Application', description: 'The owner rejected the application.', payload: applicationRejected },
  { type: 'ApplicationCancelled', aggregateType: 'Application', description: 'The applicant cancelled their pending application.', payload: applicationCancelled },
  { type: 'ApplicationExpired', aggregateType: 'Application', description: 'The application expired before being acted on.', payload: applicationExpired },
  { type: 'PartnershipActivated', aggregateType: 'Partnership', description: 'A partnership entered the active state.', payload: partnershipActivated },
  { type: 'PartnershipPaused', aggregateType: 'Partnership', description: 'A partnership was paused by either party.', payload: partnershipTransition },
  { type: 'PartnershipSuspended', aggregateType: 'Partnership', description: 'A partnership was suspended by an admin.', payload: partnershipTransition },
  { type: 'PartnershipTerminated', aggregateType: 'Partnership', description: 'A partnership was terminated.', payload: partnershipTransition },
  { type: 'PartnershipRenewing', aggregateType: 'Partnership', description: 'A partnership is renewing for the next cycle.', payload: partnershipRenewing },
  { type: 'SubscriptionRenewed', aggregateType: 'Partnership', description: 'The subscription was renewed for another period.', payload: subscriptionRenewed },
  { type: 'MonthlyCycleCreated', aggregateType: 'MonthlyCycle', description: 'A new monthly billing cycle was created for a partnership.', payload: monthlyCycleCreated },
  { type: 'MonthlyPaymentCreated', aggregateType: 'MonthlyPayment', description: 'A monthly payment intent was created.', payload: monthlyPaymentCreated },
  { type: 'MonthlyPaymentCompleted', aggregateType: 'MonthlyPayment', description: 'A monthly payment was finalized; payout was released or locked per the rating→payout map.', payload: monthlyPaymentCompleted },
  { type: 'MeetingVerified', aggregateType: 'Meeting', description: 'An offline meeting was verified (BLE+GPS+signature).', payload: meetingVerified },
  { type: 'MeetingFailed', aggregateType: 'Meeting', description: 'A meeting verification failed (proof invalid or fraud detected).', payload: meetingFailed },
  { type: 'RatingSubmitted', aggregateType: 'Rating', description: 'A subscriber or owner rating was submitted for a month.', payload: ratingSubmitted },
  { type: 'LotteryCreated', aggregateType: 'Lottery', description: 'A new lottery was created.', payload: lotteryCreated },
  { type: 'LotteryTicketPurchased', aggregateType: 'LotteryTicket', description: 'A user purchased one or more lottery tickets.', payload: lotteryTicketPurchased },
  { type: 'LotteryCompleted', aggregateType: 'Lottery', description: 'A lottery was drawn and a winner was selected.', payload: lotteryCompleted },
  { type: 'SwapRequested', aggregateType: 'Swap', description: 'A swap request was created.', payload: swapRequested },
  { type: 'SwapAccepted', aggregateType: 'Swap', description: 'A swap request was accepted.', payload: swapAccepted },
  { type: 'SwapRejected', aggregateType: 'Swap', description: 'A swap request was rejected.', payload: swapRejected },
  { type: 'SwapEffective', aggregateType: 'Swap', description: 'A swap became effective (after the billing month ended).', payload: swapEffective },
  { type: 'FundsLocked', aggregateType: 'Wallet', description: 'Funds were reserved (free → locked) on a wallet.', payload: fundsLocked },
  { type: 'FundsReleased', aggregateType: 'Wallet', description: 'Locked funds were released (locked → free or paid out).', payload: fundsReleased },
  { type: 'DepositCompleted', aggregateType: 'Wallet', description: 'A deposit was credited to a wallet.', payload: depositCompleted },
  { type: 'WithdrawalCompleted', aggregateType: 'Wallet', description: 'A withdrawal was paid out and the locked balance debited.', payload: withdrawalCompleted },
  { type: 'WebhookProcessed', aggregateType: 'Webhook', description: 'An inbound provider webhook was verified and stored.', payload: webhookProcessed },
  { type: 'VerificationRequested', aggregateType: 'Verification', description: 'A verification service was purchased.', payload: verificationRequested },
  { type: 'VerificationAppointmentScheduled', aggregateType: 'Verification', description: 'An appointment was scheduled for a verification service.', payload: verificationAppointmentScheduled },
  { type: 'VerificationCompleted', aggregateType: 'Verification', description: 'A verification service completed (passed or failed).', payload: verificationCompleted },
  { type: 'VerificationExpired', aggregateType: 'Verification', description: 'A verification request expired.', payload: verificationExpired },
  { type: 'UserSuspended', aggregateType: 'User', description: 'A user was suspended by an admin.', payload: userSuspended },
  { type: 'UserReactivated', aggregateType: 'User', description: 'A suspended user was reactivated.', payload: userReactivated },
  { type: 'RoleChanged', aggregateType: 'User', description: "A user's role was changed.", payload: roleChanged },
  { type: 'ConfigUpdated', aggregateType: 'Config', description: 'A platform configuration value was updated.', payload: configUpdated },
]

// ─────────────────────────────────────────────────────────────────────────────
// DomainEvent schema (envelope) — added to the OpenAPI components.
// ─────────────────────────────────────────────────────────────────────────────

export const DomainEventSchema: SchemaObject = {
  type: 'object',
  description:
    'A domain event appended to the OutboxEvent table. Dispatched asynchronously ' +
    'by the EventBus to cross-aggregate handlers. Each event has a typed payload ' +
    '(see x-domain-events for the full catalog).',
  properties: {
    type: {
      type: 'string',
      description: 'Event type discriminator (one of the values in x-domain-events).',
    },
    aggregateType: {
      type: 'string',
      enum: ['Application', 'Partnership', 'MonthlyCycle', 'MonthlyPayment', 'Meeting', 'Rating', 'Lottery', 'LotteryTicket', 'Swap', 'Wallet', 'PaymentIntent', 'Webhook', 'Verification', 'User', 'Config'],
    },
    aggregateId: { type: 'string' },
    actorId: { type: 'string', nullable: true, description: 'User id of the actor that triggered the event, if applicable.' },
    payload: {
      type: 'object',
      description: 'Event-specific payload. See the `x-domain-events` extension for the per-type schema.',
      additionalProperties: true,
    },
    metadata: {
      type: 'object',
      nullable: true,
      properties: {
        correlationId: { type: 'string' },
        causationId: { type: 'string' },
        requestId: { type: 'string' },
        ip: { type: 'string' },
        userAgent: { type: 'string' },
      },
      additionalProperties: true,
    },
  },
  required: ['type', 'aggregateType', 'aggregateId', 'payload'],
}

/** Returns the catalog as a plain JSON object suitable for the `x-domain-events` OpenAPI extension. */
export function domainEventCatalog(): Array<{
  type: string
  aggregateType: string
  description: string
  payload: SchemaObject
}> {
  return DOMAIN_EVENT_CATALOG.map((e) => ({
    type: e.type,
    aggregateType: e.aggregateType,
    description: e.description,
    payload: e.payload,
  }))
}
