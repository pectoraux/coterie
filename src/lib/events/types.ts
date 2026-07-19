/**
 * Domain Event Catalog — Coterie partnership platform.
 *
 * Every state change in the system is expressed as a domain event that is
 * appended to the OutboxEvent table inside the same transaction as the
 * aggregate mutation. The EventBus later dispatches these events to
 * cross-aggregate handlers (see handlers.ts).
 *
 * Conventions:
 *  - `type` is the discriminator (string literal union).
 *  - `aggregateType` identifies the aggregate root that emitted the event.
 *  - `aggregateId` is the id of that aggregate root.
 *  - `actorId` (optional) is the user who triggered the change.
 *  - `payload` is the typed, event-specific data.
 *  - `metadata` (optional) carries correlationId, causationId, ip, userAgent, requestId, etc.
 *
 * No handler here mutates another aggregate directly — that is the job of the
 * handlers.ts file. Aggregates only append events describing their own state.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Aggregate types
// ─────────────────────────────────────────────────────────────────────────────

export type AggregateType =
  | 'Application'
  | 'Partnership'
  | 'MonthlyCycle'
  | 'MonthlyPayment'
  | 'Meeting'
  | 'Rating'
  | 'Lottery'
  | 'LotteryTicket'
  | 'Swap'
  | 'Wallet'
  | 'PaymentIntent'
  | 'Webhook'
  | 'Verification'
  | 'User'
  | 'Config'

// ─────────────────────────────────────────────────────────────────────────────
// Event payloads — typed per event type
// ─────────────────────────────────────────────────────────────────────────────

export interface ApplicationSubmittedPayload {
  applicationId: string
  profileId: string
  applicantId: string
  duration: string // 'monthly' | 'yearly'
  slots: number
  offeredPrice?: number
}

export interface ApplicationNegotiatedPayload {
  applicationId: string
  by: string // 'applicant' | 'owner'
  counterPrice?: number
  awardedSlots?: number
}

export interface ApplicationAcceptedPayload {
  applicationId: string
  partnershipId: string
  awardedSlots: number
  pricePerCycle: number
}

export interface ApplicationRejectedPayload {
  applicationId: string
  reason?: string
}

export interface ApplicationCancelledPayload {
  applicationId: string
  reason: string
}

export interface ApplicationExpiredPayload {
  applicationId: string
}

export interface PartnershipActivatedPayload {
  partnershipId: string
  ownerId: string
  holderId: string
  profileId: string
  duration: string
  slots: number
  pricePerCycle: number
  startDate: string // ISO
  endDate: string // ISO
}

export interface PartnershipTransitionPayload {
  partnershipId: string
  reason?: string
}

export interface PartnershipRenewingPayload {
  partnershipId: string
  newEndDate: string // ISO
}

export interface SubscriptionRenewedPayload {
  partnershipId: string
  newEndDate: string // ISO
}

export interface MonthlyCycleCreatedPayload {
  partnershipId: string
  cycleId: string
  cycleNumber: number
  periodEnd: string // ISO
  grossAmount: number
}

export interface MonthlyPaymentCreatedPayload {
  partnershipId: string
  cycleId: string
  paymentIntentId: string
  amount: number
}

export interface MonthlyPaymentCompletedPayload {
  partnershipId: string
  cycleId: string
  paymentIntentId: string
  payoutReleased: number
  payoutLocked: number
}

export interface MeetingVerifiedPayload {
  meetingId: string
  partnershipId: string
  initiatorId: string
  receiverId: string
  distanceM: number
  durationSec: number
  proofHash: string
}

export interface MeetingFailedPayload {
  meetingId: string
  reason: string
}

export interface RatingSubmittedPayload {
  ratingId: string
  rateeId: string
  role: string // 'subscriber' | 'owner'
  average: number
  month: string // YYYY-MM
}

export interface LotteryCreatedPayload {
  lotteryId: string
  creatorId: string
  title: string
  ticketPrice: number
  maxTickets: number
  targetDuration: string
  targetSlots: number
}

export interface LotteryTicketPurchasedPayload {
  lotteryId: string
  ticketId: string
  userId: string
  quantity: number
  amountPaid: number
}

export interface LotteryCompletedPayload {
  lotteryId: string
  winnerId: string
  totalPool: number
  ticketsSold: number
}

export interface SwapRequestedPayload {
  swapId: string
  market: string // 'subscriber' | 'owner'
  mode: string // 'temporary' | 'permanent'
  requesterId: string
  offererId: string
  offerProfileId?: string
  requestProfileId?: string
  partnershipId?: string
}

export interface SwapAcceptedPayload {
  swapId: string
  by: string
  effectiveAt: string // ISO
}

export interface SwapRejectedPayload {
  swapId: string
  by: string
  reason?: string
}

export interface SwapEffectivePayload {
  swapId: string
  partnershipId?: string
}

export interface FundsLockedPayload {
  walletId: string
  amount: number
  currency: string
  purpose: string // subscription | upkeep | payout | escrow | fee
  refId: string
}

export interface FundsReleasedPayload {
  walletId: string
  amount: number
  currency: string
  purpose: string
  refId: string
}

export interface DepositCompletedPayload {
  userId: string
  walletId: string
  amount: number
  currency: string
  paymentIntentId: string
}

export interface WithdrawalCompletedPayload {
  userId: string
  walletId: string
  amount: number
  currency: string
  paymentIntentId: string
}

export interface WebhookProcessedPayload {
  provider: string
  eventType: string
  externalId: string
}

export interface VerificationRequestedPayload {
  requestId: string
  userId: string
  category: string
}

export interface VerificationAppointmentScheduledPayload {
  requestId: string
  userId: string
  category: string
  appointmentId: string
  scheduledAt: string // ISO
}

export interface VerificationCompletedPayload {
  requestId: string
  userId: string
  category: string
  value: string
  passed: boolean
}

export interface VerificationExpiredPayload {
  requestId: string
  userId: string
  category: string
}

export interface UserSuspendedPayload {
  userId: string
  reason?: string
}

export interface UserReactivatedPayload {
  userId: string
}

export interface RoleChangedPayload {
  userId: string
  role: string
  before?: string
  reason?: string
}

export interface ConfigUpdatedPayload {
  key: string
  before: unknown
  after: unknown
  actorId: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Event payload map — keyed by event type
// ─────────────────────────────────────────────────────────────────────────────

export interface EventPayloadMap {
  ApplicationSubmitted: ApplicationSubmittedPayload
  ApplicationNegotiated: ApplicationNegotiatedPayload
  ApplicationAccepted: ApplicationAcceptedPayload
  ApplicationRejected: ApplicationRejectedPayload
  ApplicationCancelled: ApplicationCancelledPayload
  ApplicationExpired: ApplicationExpiredPayload
  PartnershipActivated: PartnershipActivatedPayload
  PartnershipPaused: PartnershipTransitionPayload
  PartnershipSuspended: PartnershipTransitionPayload
  PartnershipTerminated: PartnershipTransitionPayload
  PartnershipRenewing: PartnershipRenewingPayload
  SubscriptionRenewed: SubscriptionRenewedPayload
  MonthlyCycleCreated: MonthlyCycleCreatedPayload
  MonthlyPaymentCreated: MonthlyPaymentCreatedPayload
  MonthlyPaymentCompleted: MonthlyPaymentCompletedPayload
  MeetingVerified: MeetingVerifiedPayload
  MeetingFailed: MeetingFailedPayload
  RatingSubmitted: RatingSubmittedPayload
  LotteryCreated: LotteryCreatedPayload
  LotteryTicketPurchased: LotteryTicketPurchasedPayload
  LotteryCompleted: LotteryCompletedPayload
  SwapRequested: SwapRequestedPayload
  SwapAccepted: SwapAcceptedPayload
  SwapRejected: SwapRejectedPayload
  SwapEffective: SwapEffectivePayload
  FundsLocked: FundsLockedPayload
  FundsReleased: FundsReleasedPayload
  DepositCompleted: DepositCompletedPayload
  WithdrawalCompleted: WithdrawalCompletedPayload
  WebhookProcessed: WebhookProcessedPayload
  VerificationRequested: VerificationRequestedPayload
  VerificationAppointmentScheduled: VerificationAppointmentScheduledPayload
  VerificationCompleted: VerificationCompletedPayload
  VerificationExpired: VerificationExpiredPayload
  UserSuspended: UserSuspendedPayload
  UserReactivated: UserReactivatedPayload
  RoleChanged: RoleChangedPayload
  ConfigUpdated: ConfigUpdatedPayload
}

export type DomainEventType = keyof EventPayloadMap

// ─────────────────────────────────────────────────────────────────────────────
// DomainEvent — discriminated union on `type`
// ─────────────────────────────────────────────────────────────────────────────

export interface EventMetadata {
  correlationId?: string
  causationId?: string
  requestId?: string
  ip?: string
  userAgent?: string
  [k: string]: unknown
}

export type DomainEvent = {
  [K in DomainEventType]: {
    type: K
    aggregateType: AggregateType
    aggregateId: string
    actorId?: string
    payload: EventPayloadMap[K]
    metadata?: EventMetadata
  }
}[DomainEventType]

// ─────────────────────────────────────────────────────────────────────────────
// makeEvent — type-safe constructor
// ─────────────────────────────────────────────────────────────────────────────

export interface MakeEventOptions {
  actorId?: string
  metadata?: EventMetadata
}

export function makeEvent<K extends DomainEventType>(
  type: K,
  aggregateType: AggregateType,
  aggregateId: string,
  payload: EventPayloadMap[K],
  opts?: MakeEventOptions,
): DomainEvent {
  return {
    type,
    aggregateType,
    aggregateId,
    payload,
    actorId: opts?.actorId,
    metadata: opts?.metadata,
  } as DomainEvent
}

/** Narrow a generic event-shape (from Outbox row) into a DomainEvent by `type`. */
export function isDomainEventType(t: string): t is DomainEventType {
  return t in EventPayloadMapPrototype
}

// Object.keys map used for runtime type check (avoid `in` on `interface`).
const EventPayloadMapPrototype: Record<string, unknown> = {
  ApplicationSubmitted: 1,
  ApplicationNegotiated: 1,
  ApplicationAccepted: 1,
  ApplicationRejected: 1,
  ApplicationCancelled: 1,
  ApplicationExpired: 1,
  PartnershipActivated: 1,
  PartnershipPaused: 1,
  PartnershipSuspended: 1,
  PartnershipTerminated: 1,
  PartnershipRenewing: 1,
  SubscriptionRenewed: 1,
  MonthlyCycleCreated: 1,
  MonthlyPaymentCreated: 1,
  MonthlyPaymentCompleted: 1,
  MeetingVerified: 1,
  MeetingFailed: 1,
  RatingSubmitted: 1,
  LotteryCreated: 1,
  LotteryTicketPurchased: 1,
  LotteryCompleted: 1,
  SwapRequested: 1,
  SwapAccepted: 1,
  SwapRejected: 1,
  SwapEffective: 1,
  FundsLocked: 1,
  FundsReleased: 1,
  DepositCompleted: 1,
  WithdrawalCompleted: 1,
  WebhookProcessed: 1,
  VerificationRequested: 1,
  VerificationAppointmentScheduled: 1,
  VerificationCompleted: 1,
  VerificationExpired: 1,
  UserSuspended: 1,
  UserReactivated: 1,
  RoleChanged: 1,
  ConfigUpdated: 1,
}
