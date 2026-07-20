# Coterie — Architecture & Production Documentation

> **Coterie** — an exclusive, paid-partnership PWA built on Next.js 16. Hardened
> from a prototype into an event-driven, audited, role-based application. This
> document is the canonical reference for the system's layers, domain model,
> state machines, event core, payment abstraction, meeting-verification
> architecture, admin portal and operational concerns.
>
> **Document owner:** P13 (docs) — generated after the P2–P12 hardening sprint.
> Source code lives under `/home/z/my-project/src`. The Prisma schema is the
> single source of truth for the data model and lives at
> `prisma/schema.prisma`.

---

## Table of Contents

1. [Overview](#1-overview)
2. [System Architecture](#2-system-architecture)
3. [Domain Model](#3-domain-model)
4. [State Machines](#4-state-machines)
5. [Event-Driven Architecture](#5-event-driven-architecture)
6. [Payment Flows](#6-payment-flows)
7. [Authentication & Authorization](#7-authentication--authorization)
8. [Meeting Verification Architecture](#8-meeting-verification-architecture)
9. [Verification Services](#9-verification-services)
10. [Rating Engine](#10-rating-engine)
11. [Recommendation Engine](#11-recommendation-engine)
12. [Subscription Engine](#12-subscription-engine)
13. [Audit Logging](#13-audit-logging)
14. [Notifications](#14-notifications)
15. [Admin Portal](#15-admin-portal)
16. [Database Schema](#16-database-schema)
17. [API Conventions](#17-api-conventions)
18. [Security](#18-security)
19. [Performance](#19-performance)
20. [Development & Deployment](#20-development--deployment)
21. [Testing Strategy](#21-testing-strategy)

---

## 1. Overview

**Coterie** is a production-grade Progressive Web App (PWA) for **exclusive paid
partnerships**. A *subscriber* pays a *profile owner* a monthly or yearly fee
to enter a 1-to-N partnership with verified terms; the platform splits revenue
into **platform fee / upkeep / reserve / escrow**, releases the upkeep portion
back to the owner each cycle as a function of the subscriber's reputation, and
audits every monetary and state transition end-to-end.

### Product scope

Coterie is **partnerships only**. It is *not* a dating app, a marketplace, or a
payments processor. The product surface is deliberately narrow:

- **Discovery** of verified profile owners via a pluggable recommendation engine.
- **Applications** with optional counter-offers / haggling.
- **Partnerships** with monthly or yearly cycles, escrow, and rating-gated payouts.
- **Verification services** across six categories (STD, height, weight,
  photography, video, appearance).
- **Meetings** verified via proximity (BLE + GPS + cryptographic proof).
- **Ratings** — separate subscriber & owner reputation engines feeding AI ranking,
  acceptance probability and monthly payout percentage.
- **Swap marketplace** (subscriber & owner markets, temporary or permanent).
- **Lotteries** for scarce partnership slots.
- **Wallet** with Twin Tokens (fiat-backed tokens on an abstracted blockchain).
- **Communication** (partner-only messaging).
- **Admin portal** with finance, verification-agent, lottery, audit and config
  tabs.

### PWA + future native wrapping

Coterie ships today as an installable PWA (`/public/manifest.json`, standalone
display, theme colour `#0f1a17`, maskable icons at 192px and 512px). The web
build is fully functional on its own. The architecture has been deliberately
prepared for future native wrapping (Capacitor or React Native):

- The **`ProximityAdapter` interface** (see §8) is the seam where native
  Bluetooth-Low-Energy / CoreBluetooth / Geolocation bridges will plug in. The
  web build ships a `WebProximityAdapter` (browser fallback) and a
  `NativeProximityAdapterStub` (throws `501 NATIVE_ADAPTER_NOT_IMPLEMENTED`) so a
  native shell can call `setProximityAdapter(new NativeBleAdapter())` at boot
  without touching business code.
- All money movement goes through the **`PaymentProvider` interface** (see §6),
  so a native app can ship a wallet-SDK-backed provider without business-layer
  changes.
- Authentication uses **NextAuth v4** with JWT strategy — sessions survive the
  move to a WebView-based shell.
- Notifications expose a **`NotificationChannelAdapter`** registry (see §14) so
  native push (FCM / APNs) is a swap-in.

---

## 2. System Architecture

Coterie is a layered, event-driven monolith. The same Next.js process owns the
UI, the API routes, the domain services, the event core and the wallet. Every
mutation flows top-down through the layers; cross-aggregate side effects flow
through the transactional outbox and the saga orchestrator.

### Layer diagram

```
┌──────────────────────────────────────────────────────────────────────────┐
│  UI LAYER                                                                 │
│  Next.js 16 App Router · React 19 · Tailwind 4 · shadcn/ui · Zustand     │
│  ─ /auth/signin (NextAuth form)                                          │
│  ─ /  (AppShell + 12 client views: discovery, partnerships, wallet,      │
│        meetings, verification, ratings, swaps, lotteries, chat,          │
│        settings, admin, profile detail)                                   │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ fetch('/api/...')  (relative, force-dynamic)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  API ROUTE LAYER   src/app/api/**                                        │
│  ─ auth-gated via requireUser / requirePermission / requireRole          │
│  ─ permission-checked against the database-driven Permission catalog     │
│  ─ every handler: try/catch · requestId · correlationId · auditLog       │
│  ─ 14 user routes + 11 admin routes                                      │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  DOMAIN SERVICES LAYER   src/lib/domain-engine/**                       │
│  ─ subscriptionEngine   (partnership lifecycle + monthly billing saga)  │
│  ─ ratingEngine         (subscriber + owner reputation)                  │
│  ─ recommendationEngine (9 weighted scorers + 5-min snapshot cache)      │
│  ─ verificationService  (6 categories, appointments, badges)             │
│  ─ meetingService       (proximity verification pipeline)                │
│  ─ state-machines.ts    (7 FSMs + transactional advanceX helpers)        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ eventBus.append(tx, ...)  +  auditLog({tx})
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  EVENT CORE   src/lib/events/**                                          │
│  ─ types.ts      (37-event discriminated union DomainEvent)              │
│  ─ bus.ts        (EventBus singleton — transactional outbox)             │
│  ─ saga.ts       (SagaManager + runSaga + compensation)                  │
│  ─ idempotency.ts (withIdempotency on IdempotencyKey table)              │
│  ─ handlers.ts   (5 cross-aggregate handlers, registered at boot)        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ walletService.deposit/withdraw/transfer/lock/release
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PAYMENT ABSTRACTION   src/lib/payment/**                                │
│  ─ provider.ts       (PaymentProvider interface — the ONLY abstraction)  │
│  ─ mock-provider.ts  (MockBlockchainPaymentProvider · in-process)        │
│  ─ registry.ts       (registry + AppConfig.paymentProvider selector)     │
│  ─ wallet-service.ts (WalletService singleton — sole business entry)     │
│  ─ webhooks.ts       (signature verification + idempotent WebhookEvent)  │
│  ─ errors.ts         (PaymentError hierarchy + IdempotencyConflictError) │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ Prisma Client
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  DATA LAYER   prisma/schema.prisma  (SQLite)                             │
│  ─ 50+ models · 9 @@unique constraints · 30+ @@index directives          │
│  ─ AuditLog + AuditLogRelation + OutboxEvent + Saga + IdempotencyKey     │
└──────────────────────────────────────────────────────────────────────────┘
```

### Layer responsibilities

| Layer | Owns | Never |
|---|---|---|
| UI | view routing, optimistic updates, theme, accessibility | calls Prisma directly, references business engines |
| API routes | request validation, auth, permission gate, `requestId`/`correlationId`, error mapping | mutates more than one aggregate directly (uses engines) |
| Domain services | aggregate state machines, business invariants, cross-aggregate orchestration | touches provider primitives (`chargeFiat`, `mintTokens`, …) |
| Event core | outbox dispatch, saga compensation, idempotency envelope | knows about specific aggregates' internals |
| Payment abstraction | provider selection, ledger, intents, idempotency, webhooks | references blockchain terms (`Stellar`, `ERC20`, …) in business code |
| Data layer | schema, indexes, relations | business logic |

### Foundational invariants

1. **Every mutation is wrapped in a `db.$transaction`** that atomically writes
   the aggregate row, the audit-log row, and the outbox-event row.
2. **No aggregate mutates another aggregate directly** — only by emitting a
   domain event that a handler in `events/handlers.ts` later reacts to.
3. **All money movement goes through `WalletService`** — engines never write to
   `Wallet` or `LedgerEntry` directly.
4. **Blockchain specifics never leak** above the `PaymentProvider` interface.

---

## 3. Domain Model

The Prisma schema (`prisma/schema.prisma`, ~1015 lines, 50+ models) defines the
authoritative domain model. The aggregates below are grouped by sub-domain.
Field names below reflect the schema exactly; relation fields use the Prisma
relation name.

### 3.1 Identity & auth

| Aggregate | Purpose | Key fields | Relationships |
|---|---|---|---|
| **User** | The platform participant — subscriber, profile owner, agent, or admin. | `email`, `handle`, `name`, `passwordHash?`, `role: Role`, `status` (active/suspended/locked/deleted), `twinBalance` (denormalised from `Wallet.balance`), `tokenCurrency`, `isOnboarded`, `mfaEnabled`, `lastLoginAt` | `profilesOwned`, `applicationsMade`, `partnershipsOwned`, `partnershipsHeld`, `wallets`, `ratingsGiven`, `ratingsReceived`, `meetingsInitiated/Received`, `swapsRequested/Offered`, `lotteriesCreated`, `tickets`, `notifications` |
| **Account** | OAuth / credentials account linking (NextAuth adapter). | `provider` (credentials/google/apple/github), `providerAccountId`, `access_token`, `refresh_token` | `user` |
| **Session** | JWT-session audit/revocation row (one per sign-in). | `sessionToken`, `expires`, `ip`, `userAgent`, `revokedAt?` | `user` |
| **Device** | Device fingerprint registry for trust & revocation. | `fingerprint`, `label`, `platform` (ios/android/web/macos/windows), `trusted`, `lastSeenAt` | `user` |
| **VerificationToken** | Magic-link / reset / MFA tokens. | `identifier`, `token`, `expires`, `purpose` (signup/reset/magic/email_verify/mfa) | — |
| **Permission** | Database-driven permission catalog (e.g. `application.create`, `admin.config.edit`). | `key` (unique), `description` | `roles: RolePermission[]` |
| **RolePermission** | Many-to-many grant between `Role` and `Permission`. | `roleId`, `permissionId` (composite PK) | — |

> `enum Role { GUEST, USER, VERIFIED_USER, MODERATOR, VERIFICATION_AGENT, FINANCE, SUPPORT, ADMIN, SUPER_ADMIN }`

### 3.2 Partnership domain

| Aggregate | Purpose | Key fields | Relationships |
|---|---|---|---|
| **Profile** | The owner's listed, subscribable profile. | `ownerId` (unique — one profile per user), `tagline`, `description`, `city`, `lat`/`lng`, `monthlyPrice`, `yearlyPrice`, `maxPartners`, `activePartners`, `minDuration`, `hagglingEnabled`, `exclusivityOpen`, `ratingAvg`, `ratingCount`, `responseRate`, `active` | `applications`, `partnerships`, `ratings`, `lotteries` |
| **Application** | First-class aggregate with a state machine. | `profileId`, `applicantId`, `state` (draft/submitted/negotiating/accepted/rejected/expired/cancelled), `duration`, `slotsRequested`, `exclusiveAll`, `offeredPrice?`, `awardedSlots?`, `expiresAt`, `idempotencyKey` | `offers`, `counters`, `partnership?`, `outboxEvents`, `auditRelations` |
| **Offer** | An applicant or owner offer during negotiation. | `applicationId`, `amount`, `by`, `note?` | `application` |
| **CounterOffer** | An owner counter with optional re-awarded slots. | `applicationId`, `amount`, `awardedSlots?`, `by` | `application` |
| **Partnership** | The active agreement between holder (subscriber) and owner. | `profileId`, `ownerId`, `holderId`, `applicationId?` (unique), `state` (pending_activation/active/paused/suspended/expiring/expired/terminated/renewing), `duration`, `slots`, `pricePerCycle`, `startDate`, `endDate`, `active`, `meetingsThisMonth`, `ratingGiven?` | `cycles`, `schedules`, `meetings`, `swaps`, `outboxEvents`, `auditRelations` |
| **MonthlyCycle** | One billing period within a partnership. | `partnershipId`, `cycleNumber`, `periodStart/End`, `state` (scheduled/invoiced/paid/verifying/completed/failed/skipped), `grossAmount`, `platformFee`, `upkeepAmount`, `reserveAmount`, `escrowAmount`, `payoutReleased`, `payoutLocked`, `ratingAverage?`, `meetingVerifiedAt?` | `partnership` |
| **PaymentSchedule** | Forward-looking payment schedule rows (one per cycle). | `partnershipId`, `scheduledFor`, `amount`, `currency`, `status`, `paymentIntentId?` | `partnership` |

### 3.3 Wallet & payments

| Aggregate | Purpose | Key fields | Relationships |
|---|---|---|---|
| **Wallet** | A user's twin-token wallet, one per currency. | `userId`, `currency` (default `tUSD`), `balance`, `lockedBalance`, `providerWalletId?`, `providerAddress?` | `transactions`, `ledgerEntries`, `deposits`, `withdrawals`, `transfersFrom/To` |
| **LedgerEntry** | Immutable, double-entry-style ledger row. | `walletId`, `entryType` (debit/credit), `amount`, `currency`, `refType` (deposit/withdrawal/subscription/upkeep/payout/fee/reserve/escrow/refund/adjustment), `refId?`, `intentId?`, `balanceAfter`, `memo?` | `wallet` |
| **WalletTransaction** | User-facing transaction row. | `userId`, `walletId?`, `type` (deposit/withdraw/subscription/upkeep/payout/fee/reserve/escrow/refund), `amount`, `status` (pending/reserved/completed/failed/rolled_back), `intentId?`, `blockchainHash?` | `user`, `wallet?` |
| **PaymentIntent** | The atomic intent that drives every financial flow. | `userId`, `intentType` (deposit/withdrawal/subscription/payout/refund), `status` (draft/reserved/validated/transferring/confirmed/finalized/failed/rolled_back), `amount`, `currency`, `fiatMethod?`, `idempotencyKey` (unique), `sagaId?`, `providerTransactionId?`, `providerTransferId?`, `blockchainHash?`, `failureReason?` | `user`, `deposit?`, `withdrawal?`, `transfer?` |
| **DepositIntent** | Sub-intent for fiat→token mint. | `paymentIntentId` (unique), `walletId`, `fiatAmount`, `fiatCurrency`, `fiatMethod`, `providerChargeId?`, `tokensMinted?`, `status` | `paymentIntent`, `wallet` |
| **WithdrawalIntent** | Sub-intent for token→fiat payout. | `paymentIntentId` (unique), `walletId`, `tokenAmount`, `fiatCurrency`, `fiatMethod`, `tokensBurned?`, `providerPayoutId?`, `status` | `paymentIntent`, `wallet` |
| **TransferIntent** | Sub-intent for internal token transfer (subscriptions, fees, upkeep). | `paymentIntentId` (unique), `fromWalletId`, `toWalletId`, `amount`, `currency`, `purpose` (subscription/upkeep/payout/escrow/fee), `providerTransferId?`, `status` | `paymentIntent`, `fromWallet`, `toWallet` |
| **WebhookEvent** | Idempotent inbound webhook from a payment provider. | `provider`, `eventType`, `externalId` (unique), `payload`, `signature?`, `verified`, `processed`, `processedAt?`, `processingError?` | — |

### 3.4 Event infrastructure

| Aggregate | Purpose | Key fields |
|---|---|---|
| **OutboxEvent** | Transactional outbox row. | `eventType`, `aggregateType`, `aggregateId`, `actorId?`, `payload` (JSON string), `metadata?` (JSON), `state` (pending/dispatched/failed/dead_letter), `attempts`, `lastError?`, `dispatchedAt?`, `applicationId?`, `partnershipId?` |
| **Saga** | Long-running saga state. | `sagaType`, `correlationId`, `state` (running/completed/compensating/failed), `currentStep?`, `steps` (JSON array), `compensationLog` (JSON) |
| **IdempotencyKey** | Idempotency cache (operation-scoped). | `key` (unique), `operation`, `requestHash?`, `response?` (JSON), `status` (in_progress/completed/failed), `actorId?`, `completedAt?` |

### 3.5 Verification

| Aggregate | Purpose | Key fields | Relationships |
|---|---|---|---|
| **VerificationRequest** | One user-initiated verification request. | `userId`, `category` (std/height/weight/photography/video/appearance), `state` (requested/scheduled/in_progress/submitted/verified/expired/rejected/cancelled), `provider?`, `agentId?`, `cost`, `expiresAt?`, `idempotencyKey?` (unique) | `appointments`, `evidence`, `result?`, `badge?` |
| **VerificationAppointment** | A scheduled appointment with an agent. | `requestId`, `agentId?`, `scheduledAt`, `location?`, `status` (scheduled/completed/no_show/cancelled/rescheduled), `notes?` | `request`, `agent` |
| **VerificationEvidence** | Encrypted-at-rest evidence blob reference. | `requestId`, `kind` (lab_report/photo/video/measurement/signature), `storageRef` (never inline), `hash` (content hash for tamper detection), `uploadedBy`, `privateAccess` (always `true` for medical reports) | `request` |
| **VerificationResult** | The issued verdict. | `requestId` (unique), `value`, `rawScore?`, `passed`, `notes?`, `issuedBy`, `issuedAt` | `request` |
| **VerificationBadge** | The user-facing badge (one per `(userId, category)`). | `userId`, `requestId?` (unique), `category`, `status` (pending/verified/expired/rejected), `value?`, `provider?`, `issuedAt?`, `expiresAt?` | `user`, `request?` |
| **VerificationProvider** | External lab/studio provider registry. | `name`, `category`, `apiKeyRef?`, `webhookUrl?`, `active` | — |
| **VerificationAgent** | Coterie-employed field agent. | `userId` (unique), `regions` (JSON), `categories` (JSON), `active`, `ratingAvg` | — |

### 3.6 Ratings

| Aggregate | Purpose | Key fields |
|---|---|---|
| **Rating** | A single rating (subscriber-side or owner-side). | `raterId`, `rateeId`, `role` (subscriber/owner), `month` (`YYYY-MM`), `politeness/honesty/reliability/commitments` (subscriber dims), `authenticity/communication/appointments/matching` (owner dims), `average`, `weights` (JSON snapshot), `comment?`, `idempotencyKey?` |
| **RatingConfig** | Singleton row of weights + recommendation blend. | `wPoliteness/wHonesty/wReliability/wCommitments`, `wAuthenticity/wCommunication/wAppointments/wMatching`, `recWeightRating` |

### 3.7 Meetings

| Aggregate | Purpose | Key fields |
|---|---|---|
| **Meeting** | One proximity-verification session. | `partnershipId?`, `cycleId?`, `initiatorId`, `receiverId`, `state` (pending/handshaking/measuring/verified/failed/expired/syncing/synced), `distanceM?`, `durationSec?`, `challenge?`, `response?`, `signature?`, `proofHash?`, `deviceIdInitiator/Receiver?`, `gpsInitiator/Receiver?` (Json), `bleRssi?`, `fraudFlags` (JSON array), `verifiedAt?`, `expiresAt?`, `syncedAt?`, `failureReason?` |
| **MeetingAuditLog** | Per-meeting tamper-evident event log. | `meetingId`, `event` (created/handshake/proximity_ok/proximity_lost/duration_ok/signed/verified/sync_started/sync_completed/fraud_detected/expired), `detail?` (JSON) |

### 3.8 Swaps & lotteries

| Aggregate | Purpose | Key fields |
|---|---|---|
| **Swap** | A swap request between two partnerships/profiles. | `market` (subscriber/owner), `mode` (temporary/permanent), `requesterId`, `offererId`, `offerProfileId?`, `requestProfileId?`, `partnershipId?`, `state` (pending/accepted/rejected/expired/cancelled/effective), `effectiveAt?`, `idempotencyKey?` |
| **Lottery** | A creator-run lottery for partnership slots. | `creatorId`, `targetProfileId?`, `title`, `description`, `ticketPrice`, `maxTickets`, `ticketsSold`, `targetDuration`, `targetSlots`, `state` (open/drawing/completed/cancelled), `drawAt`, `winnerId?`, `sagaId?` |
| **LotteryTicket** | One ticket purchase (with `quantity`). | `lotteryId`, `userId`, `quantity`, `paymentIntentId?` |

### 3.9 Communication & notifications

| Aggregate | Purpose | Key fields |
|---|---|---|
| **Conversation** | A 1-to-1 conversation (always between two partners). | `userAId`, `userBId`, `partnershipId?`, `encrypted` (always `true`) |
| **Message** | One message in a conversation. | `conversationId`, `senderId`, `body`, `kind` (text/photo/video/voice/video_call/system), `storageRef?`, `deliveredAt?`, `readAt?`, `reactions` (JSON), `reported`, `ciphertextRef?`, `keyId?` |
| **TypingIndicator** | Per-conversation per-user typing state. | `conversationId`, `userId`, `active` |
| **MessageReport** | Moderation report on a message. | `messageId`, `reporterId`, `reason`, `state` (open/reviewing/actioned/dismissed) |
| **Notification** | One delivered notification on a channel. | `userId`, `channel` (in_app/push/email/sms/webhook), `type`, `title`, `body`, `data?` (JSON), `readAt?`, `sentAt?`, `state` (pending/sent/delivered/failed) |
| **NotificationPreference** | Per-user channel + category preferences. | `inApp`, `push`, `email`, `sms`, `webhook`, `webhookUrl?`, `categories` (JSON) |

### 3.10 Admin & config

| Aggregate | Purpose | Key fields |
|---|---|---|
| **AuditLog** | Immutable audit row (every mutation). | `actorId?`, `action`, `entityType`, `entityId`, `before?` (JSON), `after?` (JSON), `ip?`, `userAgent?`, `requestId?`, `correlationId?`, `outcome` (success/failure/denied), `reason?` |
| **AuditLogRelation** | Polymorphic links to multiple aggregates. | `auditLogId`, `entityType`, `entityId`, `userId?`, `applicationId?`, `partnershipId?` |
| **FeatureFlag** | Admin-toggled feature flag. | `key` (unique), `description?`, `enabled`, `rolloutPct`, `config?` (JSON) |
| **AppConfig** | Singleton row of platform-wide economics. | `maxProfilesSubscribed`, `maxPartnersPerProfile`, `platformFeePct/upkeepPct/reservePct/escrowPct`, `ratingPayoutMap` (JSON), `blockchain`, `paymentProvider`, `meetingMinDistanceM/DurationSec/TtlHours`, `recWeights` (JSON) |
| **RecommendationSnapshot** | Per-user recommendation cache. | `userId` (unique), `snapshot` (JSON), `engine`, `computedAt` |
| **ApiKey** | API-key registry (future external integrations). | `label`, `keyHash` (unique), `scopes` (JSON), `expiresAt?`, `revokedAt?` |

---

## 4. State Machines

Coterie's domain is driven by **seven finite-state machines**, all built on the
generic engine in `src/lib/state-machine.ts` and specialised in
`src/lib/domain-engine/state-machines.ts`. Each machine is **stateless** — one
frozen `applicationMachine` instance serves every `Application` row — and each
exposes an `advanceX(tx, id, event, ctx?)` helper that loads the entity inside
the caller's transaction, runs the transition (including guards and `onEnter`
hooks), persists the new state, and appends the corresponding domain event to
the outbox **in the same transaction**.

### 4.1 The generic engine (`src/lib/state-machine.ts`)

```ts
export interface Transition<S, E, C = unknown> {
  from: S[] | '*'
  event: E
  to: S
  guard?: (ctx: C) => boolean | string   // true → allow, false → next, string → reject
  onEnter?: (ctx: C) => void | Promise<void>
}

export class StateMachine<S, E, C> {
  canTransition(current: S, event: E): boolean
  transition(current: S, event: E, ctx: C): Promise<{ next: S; changed: boolean }>
}

export class InvalidTransitionError extends Error {
  code: 'INVALID_TRANSITION' | 'GUARD_REJECTED' | 'GUARD_FAILED'
  statusCode: 409
  machine: string; from: string; event: string
}

export function defineStateMachine<S, E, C>(config): Readonly<StateMachine<S, E, C>>
```

Transition selection: collect candidates by `(event, from ⊇ current)`; run
guards in declaration order (`true`→chosen, `false`→next, `string`→throw
`GUARD_REJECTED`); if none pass → throw `GUARD_FAILED`; otherwise run `onEnter`
and return `{ next, changed }`.

### 4.2 Application machine

States: `draft · submitted · negotiating · accepted · rejected · expired · cancelled`

| From | Event | To | Guard | Side effect / event emitted |
|---|---|---|---|---|
| `draft` | `submit` | `submitted` | — | `ApplicationSubmitted` |
| `submitted` | `negotiate` | `negotiating` | — | `ApplicationNegotiated` |
| `submitted`, `negotiating` | `accept` | `accepted` | `awardedSlots > 0`, `pricePerCycle > 0` | `ApplicationAccepted` (carries `partnershipId`) |
| `submitted`, `negotiating` | `reject` | `rejected` | — | `ApplicationRejected` |
| `submitted`, `negotiating` | `cancel` | `cancelled` | — | `ApplicationCancelled` |
| `submitted`, `negotiating` | `expire` | `expired` | — | `ApplicationExpired` |

Helper: `advanceApplication(tx, id, event, ctx)`.

### 4.3 Partnership machine

States: `pending_activation · active · paused · suspended · expiring · expired · terminated · renewing`

| From | Event | To | Guard | Emitted |
|---|---|---|---|---|
| `pending_activation` | `activate` | `active` | — | `PartnershipActivated` |
| `active` | `pause` | `paused` | — | `PartnershipPaused` |
| `paused` | `resume` | `active` | — | — |
| `active` | `suspend` | `suspended` | — | `PartnershipSuspended` |
| `suspended` | `resume` | `active` | `ctx.authorized === true` | — |
| `active` | `mark_expiring` | `expiring` | — | — |
| `expiring` | `renew` | `renewing` | — | `PartnershipRenewing` |
| `renewing` | `renew_complete` | `active` | — | `SubscriptionRenewed` |
| `active`, `expiring`, `renewing` | `expire` | `expired` | — | — |
| `pending_activation/active/paused/suspended/expiring/renewing` | `terminate` | `terminated` | — | `PartnershipTerminated` |

Helper: `advancePartnership(tx, id, event, ctx)`. The `resume-from-suspended`
guard requires admin/support authorisation — this is the only partnership
transition that needs an explicit `ctx.authorized` flag.

### 4.4 VerificationRequest machine

States: `requested · scheduled · in_progress · submitted · verified · expired · rejected · cancelled`

| From | Event | To | Guard / onEnter | Emitted |
|---|---|---|---|---|
| `requested` | `schedule` | `scheduled` | — | `VerificationAppointmentScheduled` |
| `scheduled` | `start` | `in_progress` | — | — |
| `in_progress` | `submit` | `submitted` | — | — |
| `submitted` | `verify` | `verified` | guard: `value`, `passed: boolean`, `issuedBy` all present; onEnter: create `VerificationResult` + upsert `VerificationBadge` (status=`verified`) | `VerificationCompleted` |
| `submitted` | `reject` | `rejected` | — | — |
| `requested/scheduled/in_progress/submitted` | `cancel` | `cancelled` | — | — |
| `requested/scheduled/in_progress/submitted` | `expire` | `expired` | — | `VerificationExpired` |

Helper: `advanceVerification(tx, id, event, ctx)`. The `verify` transition's
`onEnter` hook writes the result + badge inside the caller's transaction, so
the badge is never written without a corresponding state change committing.

### 4.5 Meeting machine

States: `pending · handshaking · measuring · verified · failed · expired · syncing · synced`

| From | Event | To | Guard / onEnter | Emitted |
|---|---|---|---|---|
| `pending` | `handshake` | `handshaking` | — | — |
| `handshaking` | `measure` | `measuring` | — | — |
| `measuring` | `verify` | `verified` | guard: `proofHash`, `signature` present; onEnter: write `MeetingAuditLog` (event=`verified`) | `MeetingVerified` |
| `handshaking`, `measuring` | `fail` | `failed` | — | `MeetingFailed` |
| `pending/handshaking/measuring` | `expire` | `expired` | — | — |
| `verified` | `sync_start` | `syncing` | — | — (audit row only) |
| `syncing` | `sync_complete` | `synced` | — | — (audit row only) |

Helper: `advanceMeeting(tx, id, event, ctx)`. `MeetingSynced` is intentionally
**not** a domain event — only a `MeetingAuditLog` row, per spec.

### 4.6 Swap machine

States: `pending · accepted · rejected · expired · cancelled · effective`

| From | Event | To | Guard | Emitted |
|---|---|---|---|---|
| `pending` | `accept` | `accepted` | — | `SwapAccepted` |
| `pending` | `reject` | `rejected` | — | `SwapRejected` |
| `pending` | `cancel` | `cancelled` | — | — |
| `pending` | `expire` | `expired` | — | — |
| `accepted` | `effectuate` | `effective` | `effectiveAt` present and in the past | `SwapEffective` |
| `accepted` | `cancel` | `cancelled` | — | — |

Helper: `advanceSwap(tx, id, event, ctx)`. The `effectuate` guard enforces the
billing-month boundary: a swap becomes effective only after `effectiveAt`,
which is normally `createdAt + 30d` (set on `accept`).

### 4.7 Lottery machine

States: `open · drawing · completed · cancelled`

| From | Event | To | Guard | Emitted |
|---|---|---|---|---|
| `open` | `draw` | `drawing` | — | — |
| `drawing` | `complete` | `completed` | `winnerId` present | `LotteryCompleted` |
| `open`, `drawing` | `cancel` | `cancelled` | — | — |

Helper: `advanceLottery(tx, id, event, ctx)`.

### 4.8 MonthlyCycle machine

States: `scheduled · invoiced · paid · verifying · completed · failed · skipped`

| From | Event | To | Side effect / emitted |
|---|---|---|---|
| `scheduled` | `invoice` | `invoiced` | — |
| `invoiced` | `pay` | `paid` | `MonthlyPaymentCreated` |
| `paid` | `begin_verify` | `verifying` | — |
| `verifying` | `complete` | `completed` | `MonthlyPaymentCompleted` (carries `payoutReleased`/`payoutLocked`) |
| `verifying`, `invoiced`, `paid` | `fail` | `failed` | — |
| `scheduled` | `skip` | `skipped` | — |

Helper: `advanceMonthlyCycle(tx, id, event, ctx)`.

### 4.9 Cross-machine invariants

- All transitions throw `InvalidTransitionError` (HTTP 409) on illegal source
  states — API routes catch this and surface the message to the client.
- Every `advanceX` appends its outbox event **inside** the same `db.$transaction`
  that updates the entity row — so an outbox row only exists if its aggregate
  mutation committed.
- The `NotFoundError` (HTTP 404) is thrown by the helper itself before
  transitioning if the entity doesn't exist.

---

## 5. Event-Driven Architecture

Coterie uses a **transactional outbox + saga + idempotency** triad as the spine
of its cross-aggregate consistency. No aggregate mutates another directly — it
only emits a domain event, and a registered handler reacts later.

### 5.1 The transactional outbox pattern

Aggregates call `eventBus.append(tx, ev)` **inside** their own Prisma
transaction. The `OutboxEvent` row therefore commits atomically with the
aggregate mutation — no event is ever emitted without its state change
surviving, and no state change commits without its event being recorded.

```ts
// src/lib/events/bus.ts
export interface OutboxEventInput {
  eventType: string
  aggregateType: string
  aggregateId: string
  actorId?: string | null
  payload: unknown
  metadata?: EventMetadata | null
  applicationId?: string | null
  partnershipId?: string | null
}

export class EventBus {
  append(tx: PrismaTransaction, ev: OutboxEventInput): Promise<void>
  appendMany(tx, events: OutboxEventInput[]): Promise<void>
  register(eventType: string, handler: EventHandler): void
  registerAll(map: Record<string, EventHandler | EventHandler[]>): void
  dispatchPending(limit?: number): Promise<{ dispatched: number; failed: number; deadLettered: number }>
  markRegistered(): void
}

export const eventBus = new EventBus()  // singleton
```

Dispatch semantics:

1. `dispatchPending(limit=50)` claims pending + retryable (`failed && attempts
   < 5`) rows in a snapshot transaction.
2. Each event is processed **outside** that transaction (handlers may start
   their own transactions).
3. The row is marked `dispatched` (with `dispatchedAt`), `failed`
   (`attempts++`, `lastError` truncated to 2000 chars), or `dead_letter` after
   `MAX_ATTEMPTS = 5`.

Handlers **must be idempotent** — they receive `eventId` and should check the
`IdempotencyKey` table before performing side effects.

### 5.2 Domain event catalog

`src/lib/events/types.ts` declares a **37-event** discriminated union. Every
event has a typed payload (the `EventPayloadMap`), an `AggregateType`, an
optional `actorId`, and an optional `EventMetadata` carrying `correlationId`,
`causationId`, `requestId`, `ip`, `userAgent`.

```ts
export type DomainEvent =
  | { type: 'ApplicationSubmitted';        aggregateType: 'Application'; … }
  | { type: 'ApplicationNegotiated';       … }
  | { type: 'ApplicationAccepted';         … }
  | { type: 'ApplicationRejected';         … }
  | { type: 'ApplicationCancelled';        … }
  | { type: 'ApplicationExpired';          … }
  | { type: 'PartnershipActivated';        … }
  | { type: 'PartnershipPaused';           … }
  | { type: 'PartnershipSuspended';        … }
  | { type: 'PartnershipTerminated';       … }
  | { type: 'PartnershipRenewing';         … }
  | { type: 'SubscriptionRenewed';         … }
  | { type: 'MonthlyCycleCreated';         … }
  | { type: 'MonthlyPaymentCreated';       … }
  | { type: 'MonthlyPaymentCompleted';     … }
  | { type: 'MeetingVerified';             … }
  | { type: 'MeetingFailed';               … }
  | { type: 'RatingSubmitted';             … }
  | { type: 'LotteryCreated';              … }
  | { type: 'LotteryTicketPurchased';      … }
  | { type: 'LotteryCompleted';            … }
  | { type: 'SwapRequested';               … }
  | { type: 'SwapAccepted';                … }
  | { type: 'SwapRejected';                … }
  | { type: 'SwapEffective';               … }
  | { type: 'FundsLocked';                 … }
  | { type: 'FundsReleased';               … }
  | { type: 'DepositCompleted';            … }
  | { type: 'WithdrawalCompleted';         … }
  | { type: 'WebhookProcessed';            … }
  | { type: 'VerificationRequested';       … }
  | { type: 'VerificationAppointmentScheduled'; … }
  | { type: 'VerificationCompleted';       … }
  | { type: 'VerificationExpired';         … }
  | { type: 'UserSuspended';               … }
  | { type: 'UserReactivated';             … }
  | { type: 'RoleChanged';                 … }
  | { type: 'ConfigUpdated';               … }

export function makeEvent<K extends DomainEventType>(
  type, aggregateType, aggregateId, payload, opts?): DomainEvent
```

`AggregateType` is the union `Application | Partnership | MonthlyCycle | MonthlyPayment | Meeting | Rating | Lottery | LotteryTicket | Swap | Wallet | PaymentIntent | Webhook | Verification | User | Config`.

### 5.3 Core handlers (`src/lib/events/handlers.ts`)

Five handlers are registered at boot via `registerCoreHandlers()` (idempotent,
flag-guarded). Each handler is wrapped in `withIdempotency('evt:<type>:<eventId>',
…)` so a redelivered event is a no-op. Sibling-engine imports are dynamic +
cached so the app never crashes if a module is temporarily missing.

| Event | Handler action | Failure mode |
|---|---|---|
| `ApplicationAccepted` | tx: activate Partnership, create first `MonthlyCycle` (via `subscriptionEngine.createFirstCycle` or local fallback), emit `PartnershipActivated` + `MonthlyCycleCreated` | **critical** — re-throw so dispatcher retries |
| `MeetingVerified` | tx: find current cycle, set `meetingVerifiedAt`, compute subscriber monthly average (rating engine or Rating fallback), map via `AppConfig.ratingPayoutMap` → payout %, update `payoutReleased`/`payoutLocked`/`ratingAverage` | critical |
| `DepositCompleted` | tx: notify user via `notify()` (best-effort) | non-critical — swallow |
| `MonthlyPaymentCompleted` | tx: emit `FundsReleased` for `cycle.upkeepAmount` to owner wallet | critical |
| `LotteryCompleted` | tx: create winner's Partnership (pricePerCycle=0) + first MonthlyCycle, emit `MonthlyCycleCreated` + `PartnershipActivated`. Idempotent: skip if partnership already exists | critical |

### 5.4 Saga pattern

`src/lib/events/saga.ts` provides a `SagaManager` + `SagaDefinition` + `runSaga`
that executes ordered steps with automatic reverse-walk compensation. Saga state
is persisted in the `Saga` table (`running → completed` on success,
`running → compensating → failed` on failure).

```ts
export interface SagaStepDefinition<C> {
  name: string
  run: (helpers: SagaHelpers<C>, ctx: C) => Promise<void>
  compensate?: (helpers: SagaHelpers<C>, ctx: C) => Promise<void>
}

export interface SagaDefinition<C> {
  sagaType: string
  steps: SagaStepDefinition<C>[]
}

export async function runSaga<C extends SagaContext>(
  def: SagaDefinition<C>,
  ctx: C,
): Promise<string>  // returns sagaId
```

`runSaga`:

1. Creates a `Saga` row in `running` state with a fresh `correlationId`.
2. Executes steps in order, marking each `running → completed` (and recording
   any compensation the step registers via `helpers.recordCompensation`).
3. On step failure: flips to `compensating`, walks completed steps in **reverse
   order** invoking their `compensate` callbacks (best-effort; logs failures),
   then `markFailed` and re-throws the original error.
4. On success: `markCompleted` and returns the saga id.
5. 100-step safety cap.

#### Example: `activatePartnership` saga

The subscription engine's `activatePartnership(applicationId, actorId, tx?)` is
the canonical saga entry point:

```text
Step 1 (atomic, in-tx):
  ─ idempotency check on Application
  ─ advance Application 'accepted' (emits ApplicationAccepted)
  ─ create Partnership 'pending_activation' → 'active' (emits PartnershipActivated)
  ─ increment Profile.activePartners
  ─ subscriptionEngine.createSchedule (emits MonthlyCycleCreated × N)
  ─ auditLog({ action: 'partnership.activate', tx })

Step 2 (post-commit, best-effort):
  ─ subscriptionEngine.processCycle(firstCycleId)
       │
       ├─ advance cycle 'scheduled' → 'invoiced' (emits MonthlyPaymentCreated)
       ├─ walletService.transfer(holder → owner, gross)
       ├─ walletService.transfer(owner → treasury, platformFee)
       ├─ walletService.lockFunds(owner, upkeep)
       ├─ walletService.lockFunds(owner, reserve)
       ├─ walletService.lockFunds(owner, escrow)
       └─ advance cycle 'invoiced' → 'paid' (emits MonthlyPaymentCompleted)
              └─ handler emits FundsReleased for upkeep to owner

On Step-2 InsufficientFundsError:
  ─ cycle → 'failed'
  ─ partnership → 'suspended' (emits PartnershipSuspended)
  ─ emit MonthlyPaymentFailed
  ─ throw SubscriptionError(CYCLE_INSUFFICIENT_FUNDS)
```

### 5.5 Idempotency

`src/lib/events/idempotency.ts` exposes `withIdempotency(key, operation, fn,
opts?)`:

- `completed` + cached response → return cached JSON.
- `in_progress` → throw `IdempotencyConflictError` (HTTP 409).
- `failed` or absent → claim as `in_progress`, run `fn`, cache response, mark
  `completed`; on throw → mark `failed` (best-effort) and re-throw.

The canonical `IdempotencyConflictError` lives in `src/lib/payment/errors.ts`
and is resolved dynamically by `events/idempotency.ts` so the events core never
statically depends on the payment layer.

### 5.6 CQRS note (read-side)

Coterie is **not** full CQRS but applies the read-projection pattern where it
matters: the **Recommendation Engine** caches ranked candidate lists in the
`RecommendationSnapshot` table (5-minute TTL, per user). The write side
mutates aggregates and emits events; the read side rebuilds the snapshot lazily
when the cache is stale. See §11 for the engine architecture.

### 5.7 Sequence diagram: apply → accept → activate → cycle paid

```mermaid
sequenceDiagram
    autonumber
    actor U as Applicant (User)
    actor O as Profile Owner
    participant API as API Route
    participant SE as subscriptionEngine
    participant FSM as applicationMachine
    participant OB as OutboxEvent
    participant H as handlers.ts
    participant WS as walletService
    participant P as PaymentProvider

    U->>API: POST /api/applications { profileId, duration, slots, offeredPrice }
    API->>FSM: advanceApplication('submit')
    FSM->>OB: ApplicationSubmitted (in-tx)
    API-->>U: 200 { application }

    O->>API: PATCH /api/applications { id, action:'accept', awardedSlots, pricePerCycle }
    API->>FSM: advanceApplication('accept')
    FSM->>OB: ApplicationAccepted (in-tx)
    API->>SE: activatePartnership(applicationId, ownerId)
    SE->>FSM: advancePartnership('activate')
    SE->>OB: PartnershipActivated (in-tx)
    SE->>SE: createSchedule → MonthlyCycle × N
    SE->>OB: MonthlyCycleCreated × N (in-tx)
    SE->>SE: processCycle(firstCycleId)
    SE->>FSM: advanceMonthlyCycle('invoice')
    SE->>OB: MonthlyPaymentCreated (in-tx)
    SE->>WS: transfer(holder → owner, gross)
    WS->>P: provider.transfer()
    WS->>WS: ledger × 2 (debit/credit, balanceAfter)
    SE->>WS: transfer(owner → treasury, fee) ; lockFunds(upkeep) ; lockFunds(reserve) ; lockFunds(escrow)
    SE->>FSM: advanceMonthlyCycle('pay')
    SE->>OB: MonthlyPaymentCompleted (in-tx)
    API-->>O: 200 { partnership, firstCycle }

    Note over OB,H: Background dispatch
    OB->>H: dispatchPending → ApplicationAccepted
    H->>H: idempotency check (evt:ApplicationAccepted:<id>)
    H->>SE: createFirstCycle (no-op if already created)

    OB->>H: MonthlyPaymentCompleted
    H->>WS: emit FundsReleased(upkeep) (handler reaction)
```

---

## 6. Payment Flows

Coterie's money layer is split into three concentric abstractions:

1. **`PaymentProvider` interface** — the only boundary that knows about chains,
   public keys, hashes and fiat processors. Lives in
   `src/lib/payment/provider.ts`.
2. **Concrete providers** — `MockBlockchainPaymentProvider` (in-process, dev
   only) in `mock-provider.ts`. Future real providers (Stellar, Stripe+ERC20
   bridge, …) implement the same interface and are registered in `registry.ts`.
3. **`WalletService`** — the sole entry point business code uses. Orchestrates
   the provider with the Prisma ledger so every operation is atomic, idempotent,
   auditable and event-driven. Lives in `wallet-service.ts`.

> **Vocabulary discipline:** the business layer speaks only in *fiat*, *twin
> tokens*, *deposit*, *withdraw*, *transfer*, *lock*, *release*, *upkeep*.
> Chain/address/hash specifics live entirely in the provider implementation.

### 6.1 The `PaymentProvider` interface

```ts
export interface PaymentProvider {
  readonly name: string                       // registry key, e.g. 'mock'
  readonly supportedChains: string[]          // e.g. ['Stellar']

  createWallet(userId, currency): Promise<CreateWalletResult>
  getBalance(providerWalletId): Promise<GetBalanceResult>
  chargeFiat(providerWalletId, fiatAmount, fiatCurrency, method): Promise<ChargeFiatResult>
  mintTokens(providerWalletId, amount, currency, chargeId): Promise<MintTokensResult>
  burnTokens(providerWalletId, amount, currency): Promise<BurnTokensResult>
  payoutFiat(providerWalletId, fiatAmount, fiatCurrency, method): Promise<PayoutFiatResult>
  transfer(from, to, amount, currency, memo?): Promise<TransferResult>
  verifyWebhook(headers, rawBody): Promise<VerifyWebhookResult>
  getTransaction(txHash): Promise<GetTransactionResult>
}

export type FiatMethod =
  | 'stripe' | 'paypal' | 'flutterwave' | 'paystack' | 'momo' | 'bank'
  | (string & {})   // open for custom methods
```

Each method returns a strongly-typed result with a `status` field
(`succeeded | pending | failed` / `confirmed | failed`). Recoverable failures
are surfaced via the result, not exceptions — implementations are encouraged to
be idempotent on their own identifiers.

### 6.2 The provider registry

```ts
// src/lib/payment/registry.ts
export function registerPaymentProvider(name: string, provider: PaymentProvider): void
export function listPaymentProviders(): string[]
export async function getPaymentProvider(name?: string): Promise<PaymentProvider>
export function resetProviderCache(): void
```

`getPaymentProvider()` resolves the active provider from
`AppConfig.paymentProvider` (cached; falls back to `'mock'` on DB error). The
registry throws `PaymentError('UNKNOWN_PROVIDER')` on a miss.

### 6.3 `WalletService` — the sole business entry point

```ts
class WalletService {
  // Wallet lifecycle
  ensureWallet(userId, currency, tx?): Promise<Wallet>
  getBalance(userId, currency): Promise<WalletBalanceResult>

  // Atomic intent-based flows
  deposit(userId, currency, amount, fiatMethod, idempotencyKey, actorId?): Promise<DepositResult>
  withdraw(userId, currency, amount, fiatMethod, idempotencyKey, actorId?): Promise<WithdrawalResult>
  transfer(fromUserId, toUserId, amount, currency, purpose, idempotencyKey, actorId?): Promise<TransferResult>

  // Fund locking (subscriptions, escrow, upkeep, reserve)
  lockFunds(userId, amount, currency, purpose, refId, idempotencyKey?, actorId?): Promise<LockFundsResult>
  releaseFunds(userId, amount, currency, purpose, refId, idempotencyKey?, actorId?): Promise<ReleaseFundsResult>
  creditUpkeep(userId, amount, currency, refId, idempotencyKey?, actorId?): Promise<CreditUpkeepResult>

  // Reads
  getLedgerEntries(walletId, opts?): Promise<PaginatedResult<LedgerEntry>>
  getPaymentIntent(intentId): Promise<PaymentIntentWithRelations>
  listPaymentIntents(opts?): Promise<PaginatedResult<PaymentIntentWithRelations>>

  resetProviderCache(): void
}
export const walletService = new WalletService()
```

Every mutating method is:

- **Atomic** — wrapped in `db.$transaction`.
- **Idempotent** — keyed on the `IdempotencyKey` table; a retried request returns
  the cached response.
- **Auditable** — every balance change writes an immutable `LedgerEntry` (with
  `balanceAfter`) and a `WalletTransaction` row carrying the provider ref.
- **Event-driven** — emits outbox events (`DepositCompleted`, `WithdrawalCompleted`,
  `FundsLocked`, `FundsReleased`, `TransferCompleted`, `UpkeepCredited`) inside
  the same transaction so subscribers react only to committed state.

### 6.4 Intent-based atomic flow

Every deposit / withdrawal / transfer goes through a `PaymentIntent` whose
status walks:

```text
draft → reserved → validated → transferring → confirmed → finalized
                    ↓ (provider error)
                  failed / rolled_back
```

(`draft` is skipped — intents are created already `reserved`.) Reserved funds
are intentionally **left locked** on failure — the provider may have partially
executed (e.g. burned tokens but payout failed); a reconciliation job compares
provider balances to the ledger and releases/debits as needed.

#### Deposit flow (fiat → provider → mint → wallet)

```mermaid
sequenceDiagram
    autonumber
    participant API as /api/wallet
    participant WS as WalletService
    participant TX as db.$transaction
    participant P as PaymentProvider
    participant L as LedgerEntry

    API->>WS: deposit(userId, tUSD, 100, 'stripe', key)
    WS->>TX: BEGIN
    TX->>TX: checkIdempotency(key, 'deposit') — claim in_progress
    TX->>TX: ensureWallet(userId, 'tUSD')
    TX->>TX: PaymentIntent reserved + DepositIntent
    TX->>TX: credit Wallet.balance += 100 (optimistic)
    TX->>TX: LedgerEntry (credit, balanceAfter, refType=deposit)
    TX->>TX: WalletTransaction (type=deposit, status=reserved)
    TX-->>WS: commit phase 1

    WS->>P: chargeFiat(100, USD, 'stripe')
    P-->>WS: { chargeId, status:'succeeded' }
    WS->>P: mintTokens(walletId, 100, tUSD, chargeId)
    P-->>WS: { txHash, status:'confirmed' }

    WS->>TX: BEGIN
    TX->>TX: PaymentIntent validated → transferring → confirmed → finalized
    TX->>TX: DepositIntent.tokensMinted = 100, providerChargeId
    TX->>TX: WalletTransaction.status = completed, blockchainHash = txHash
    TX->>TX: OutboxEvent DepositCompleted
    TX->>TX: completeIdempotency(key, response)
    TX-->>WS: commit phase 2
    WS-->>API: DepositResult { intentId, status:'confirmed', balanceAfter }
```

#### Withdrawal flow (burn → payout)

```text
1. validate free balance  ≥ amount  (else InsufficientFundsError 422)
2. reserve: free → locked  (FundsLocked event)
3. provider.burnTokens(amount, currency) → txHash
4. provider.payoutFiat(amount, fiatCurrency, method) → payoutId (typically 'pending')
5. debit locked, write LedgerEntry (debit, balanceAfter)
6. PaymentIntent → finalized; WithdrawalIntent.tokensBurned/providerPayoutId
7. OutboxEvent WithdrawalCompleted
```

Withdrawals reach `finalized` even when the fiat payout is still `pending` at
the provider (payouts settle out of band). The admin `Withdrawal approval
queue` (see §15) lists intents in `reserved`/`validated` state for finance
approval before payout is triggered.

#### Internal transfers

`walletService.transfer(from, to, amount, currency, purpose, key)` is used for
subscription payments, fee splits, upkeep credits and escrow releases. It:

1. `ensureWallet` on both sides.
2. Reserves the sender (`free → locked`).
3. Calls `provider.transfer(fromProviderWalletId, toProviderWalletId, amount, …)`.
4. Debits sender locked + credits recipient free.
5. Writes **two** `LedgerEntry` rows (debit on sender, credit on recipient,
   both with their own `balanceAfter`) and two `WalletTransaction` rows.
6. Emits `TransferCompleted` (and `FundsReleased` on the sender side when
   `purpose` is `upkeep`/`payout`).

#### Fund locking / releasing

`lockFunds(userId, amount, currency, purpose, refId, key?)` moves `amount` from
`Wallet.balance` to `Wallet.lockedBalance` and emits `FundsLocked`.
`releaseFunds(...)` moves it back (or to another wallet when paired with a
transfer). Both use derived idempotency keys (`lock:<refId>`, `release:<refId>`)
so they can be retried safely. The subscription engine uses these for upkeep /
reserve / escrow locks and rating-gated releases.

### 6.5 Ledger entries (double-entry, immutable, `balanceAfter`)

Every `LedgerEntry`:

- Has `entryType: 'debit' | 'credit'`, `amount`, `currency`, `refType`
  (`deposit | withdrawal | subscription | upkeep | payout | fee | reserve |
  escrow | refund | adjustment`), `refId?`, `intentId?`, `memo?`.
- Carries `balanceAfter` — the running wallet balance after the entry, so the
  ledger is replayable.
- Is indexed on `(@@index([walletId, createdAt])` and `(@@index([refType, refId]))`
  for fast per-wallet and per-reference reads.
- Is **never updated or deleted** — append-only. Corrections go in as a new
  `adjustment` entry.

### 6.6 Webhook handling

`src/lib/payment/webhooks.ts` exposes `processWebhook(providerName, headers,
rawBody)`:

1. Resolve the provider from the registry.
2. `provider.verifyWebhook(headers, rawBody)` → throw
   `WebhookVerificationError` (HTTP 400) on bad signature.
3. Insert a `WebhookEvent` row idempotently on `externalId` (skip if already
   processed).
4. Inside the same transaction, emit `WebhookProcessed` to the outbox.
5. Return `{ processed: true, eventId }`.

Handlers can then react to `WebhookProcessed` events to advance payment intents
(e.g. flip a `pending` payout to `succeeded` when the provider confirms).

### 6.7 Why the abstraction matters

- **Blockchain never leaks** — `WalletService` calls `provider.transfer`,
  `provider.mintTokens`, etc. There is no `Stellar`, `ERC20`, or `0x...` in any
  business engine file.
- **Providers are swappable** — add a real provider, register it, flip
  `AppConfig.paymentProvider` from `'mock'` to the new name, call
  `walletService.resetProviderCache()`. Zero business-layer changes.
- **The mock provider is fully functional** — `MockBlockchainPaymentProvider`
  generates realistic wallet ids (`mw_…`), Stellar-style addresses
  (`G` + 46 base32 chars), tx hashes (`0x` + 64 hex), and charge/payout ids
  (`ch_…`/`po_…`/`tf_…`). It imposes 50–150 ms artificial delays so race
  conditions surface in dev.

---

## 7. Authentication & Authorization

### 7.1 NextAuth v4 configuration (`src/lib/auth/nextauth.ts`)

```ts
export const authOptions: NextAuthOptions = {
  adapter: coterieAdapter,            // minimal inline Prisma adapter
  session: { strategy: 'jwt', maxAge: 30 * 24 * 3600 },  // 30d default
  jwt: { secret: process.env.NEXTAUTH_SECRET },
  providers: [
    CredentialsProvider({ id: 'credentials', … }),     // always registered
    EmailProvider({ … }),                              // always registered (magic link)
    // GoogleProvider / AppleProvider / GitHubProvider — conditional on env vars
  ],
  pages: { signIn: '/auth/signin' },
  callbacks: { jwt, session },         // attaches userId/role/status to session.user
  events: { signIn, signOut },         // lastLoginAt update + Session.revokedAt
}
```

**Providers:**

- **Credentials** — accepts `{ email, password, deviceId?, remember? }`.
  Validates via `verifyPassword` (scrypt). Rejects `status='locked'` and
  `status='suspended'`. On success: generates a 32-byte `sessionToken`,
  computes a device fingerprint (`shortHash(deviceId, 32)` or
  `shortHash(userAgent + '|' + email, 32)`), creates a `Session` row (with
  `userAgent` + best-effort `ip`), and upserts a `Device` row on
  `[userId, fingerprint]`.
- **Email (magic link)** — `sendVerificationRequest` logs the magic-link URL in
  dev (no SMTP required). `VerificationToken` rows are persisted by the inline
  adapter with `purpose='magic'`.
- **Google / Apple / GitHub** — conditionally spread into the providers array
  only when the required env vars are present (Apple requires 5 vars; its
  `privateKey` has `\n` → newline normalisation). Missing env → provider simply
  not registered.

### 7.2 JWT session strategy

- `jwt({ token, user, account })`: on first sign-in for `credentials`, copies
  `userId/role/status/sessionToken/remember` and stamps
  `sessionExpires = now + (remember ? 90d : 30d)`. For OAuth/magic, fetches
  authoritative `role`/`status` from the DB. On every subsequent request, if
  `Date.now() > sessionExpires`, returns `{}` (invalidates the session
  client-side).
- `session({ session, token })`: attaches `user.id`, `user.role`, `user.status`
  to `session.user`.

### 7.3 Inline Prisma adapter

JWT strategy means NextAuth doesn't use the adapter for session management
(we manage `Session` rows manually for audit/revocation). The adapter handles
only: `createUser / getUser / getUserByEmail / getUserByAccount / updateUser /
deleteUser / linkAccount / unlinkAccount / createVerificationToken /
useVerificationToken`. New magic-link users get `role: 'USER'`,
`isOnboarded: false`, and a unique `handle` derived from the email local-part
with collision suffix.

### 7.4 Events

- `signIn({ user })` — `User.lastLoginAt = now()`; idempotently calls
  `seedPermissions()` on first sign-in (defensive boot).
- `signOut({ token })` — `Session.updateMany({ where: { sessionToken }, data:
  { revokedAt: now } })`. Other sessions untouched.

### 7.5 Session helpers (`src/lib/auth/session.ts`)

```ts
export class AuthError extends Error { statusCode: number }

export async function getCurrentUser(): Promise<CurrentUser | null>
export async function getCurrentUserId(): Promise<string>           // 401 if not signed in
export async function requireUser(): Promise<CurrentUser>           // 401 / 403 if suspended/locked
export async function requirePermission(key: string): Promise<CurrentUser>  // 401 / 403
export async function requireRole(...roles: Role[]): Promise<CurrentUser>   // 401 / 403
export async function requireAdmin(): Promise<CurrentUser>                   // ADMIN | SUPER_ADMIN
```

API routes catch `AuthError` and map it to
`NextResponse.json({ error: e.message }, { status: e.statusCode })`.

### 7.6 Role enum & escalation ladder

```prisma
enum Role {
  GUEST                // anonymous + discovery.view only
  USER                 // standard signed-in user
  VERIFIED_USER        // can renew partnerships
  MODERATOR            // message moderation + user management
  VERIFICATION_AGENT   // schedule/complete verifications
  FINANCE              // approve withdrawals + view finance audit
  SUPPORT              // user management + read-only audit
  ADMIN                // ~all permissions
  SUPER_ADMIN          // every permission (PERMISSIONS catalog)
}
```

### 7.7 Database-driven Permission catalog

`src/lib/auth/permissions.ts` declares **35 permissions** grouped by domain
(applications, partnerships, wallet & payments, meetings, verification,
ratings, swaps, lotteries, communication, admin, discovery). Each permission
is seeded into the `Permission` table and granted to one or more roles via
`RolePermission` (composite PK `[roleId, permissionId]`).

Default role grants (excerpt):

| Role | Sample grants |
|---|---|
| `GUEST` | `discovery.view`, `application.create` |
| `USER` | `discovery.view`, `application.create`, `wallet.deposit/withdraw`, `meeting.verify`, `verification.request`, `rating.submit`, `swap.create/review`, `lottery.create/buy`, `message.send/report` |
| `VERIFIED_USER` | USER + `partnership.renew`, `application.cancel` |
| `MODERATOR` | `message.moderate`, `admin.users.manage`, `rating.view` |
| `VERIFICATION_AGENT` | `verification.appointment.schedule/complete`, `verification.result.issue`, `admin.verification.assign` |
| `FINANCE` | `wallet.withdraw.approve`, `wallet.view.others`, `paymentintent.view`, `admin.finance.manage`, `admin.audit.view` |
| `SUPPORT` | `admin.users.manage`, `partnership.view`, `rating.view`, `admin.audit.view` |
| `ADMIN` | all of the above + `admin.config.edit`, `admin.featureflags.manage`, `lottery.draw`, `application.review` |
| `SUPER_ADMIN` | the full `PERMISSIONS` catalog |

Permission checks are **cached per role** in an in-memory `Map<role, Set<key>>`
(invalidated via `invalidatePermissionCache()` when grants change). The check
also enforces `user.status === 'active'` — suspended/locked users fail every
permission check.

### 7.8 Account lockout / suspension

- `status='locked'` and `status='suspended'` are checked inside the
  CredentialsProvider (rejected with a clear message) **and** inside
  `requireUser()` (throws `AuthError(403)`).
- Admins suspend/reactivate via `PATCH /api/admin/users` (see §15), which emits
  `UserSuspended` / `UserReactivated` outbox events and writes an audit row
  inside the same transaction.

### 7.9 Demo accounts

`src/lib/auth/demo-accounts.ts` exports `DEMO_ACCOUNTS` (16 entries) +
`DEMO_PASSWORD = 'demo1234'`. The sign-in page renders a "Demo Login" card in
dev with one-click sign-in as any role. The primary account is **Alex Hart**
(`you@coterie.app`, `VERIFIED_USER`) — a verified profile owner with full demo
data (3 partnerships, wallet, meetings, etc.).

| Demo account | Role | Purpose |
|---|---|---|
| `you@coterie.app` | VERIFIED_USER | Alex Hart — full demo data (primary) |
| `superadmin@coterie.app` | SUPER_ADMIN | Ada Owusu — full platform control |
| `admin@coterie.app` | ADMIN | Kwame Admin — admin portal access |
| `finance@coterie.app` | FINANCE | Finance Botchway — withdrawal approval |
| `mod@coterie.app` | MODERATOR | Mod Adjei — message moderation |
| `support@coterie.app` | SUPPORT | Support Team — user management |
| `agent@coterie.app` | VERIFICATION_AGENT | Agent Mensah — appointment scheduling |
| `sub1@coterie.app` / `sub2@coterie.app` | USER | Liam Bennett / Nadia Haddad — subscribers |
| `suspended@coterie.app` | USER | Marcus Lindqvist — tests the 403 path |
| `newbie@coterie.app` | USER | Priya Nair — fresh account |
| `amara/sofia/kenji/zara/mateo@coterie.app` | VERIFIED_USER | Discovery-pool profile owners |

---

## 8. Meeting Verification Architecture

Coterie's meeting-verification pipeline is the **most platform-sensitive** part
of the system: BLE and GPS APIs differ radically between web, iOS and Android.
The architecture therefore puts a hard abstraction seam — the
**`ProximityAdapter` interface** — between the business layer and the platform,
so a native app shell can plug in CoreBluetooth / Android BLE without touching
business code.

> `src/lib/domain-engine/meeting-service.ts` (~1190 lines) is the canonical
> reference. This is **the seam where native BLE will plug in.**

### 8.1 The `ProximityAdapter` interface

```ts
export interface ProximityDevice { id: string; rssi: number }
export interface GpsPosition    { lat: number; lng: number; accuracy: number; timestamp: number }
export interface ChallengeResponse { response: string; signature: string }

export interface ProximityAdapter {
  startScan(): Promise<void>
  stopScan(): Promise<void>
  onDeviceFound(cb: (device: ProximityDevice) => void): void
  getGpsPosition(): Promise<GpsPosition>
  /** Send `challenge` to peer, receive `{ response, signature }` signed by the
      peer's secure enclave / KeyStore over `(challenge | response)`. */
  exchangeChallenge(peerDeviceId: string, challenge: string): Promise<ChallengeResponse>
  stop(): Promise<void>   // release all platform resources
}
```

### 8.2 Adapter implementations

| Adapter | File | Status | Behaviour |
|---|---|---|---|
| **`WebProximityAdapter`** | meeting-service.ts | Dev fallback | Simulates BLE discovery via `setInterval` emitting fake devices every 2 s with `rssi` in `[-95, -35]` dBm. Uses `navigator.geolocation.getCurrentPosition` for `getGpsPosition()` (only in secure browser contexts — server-side calls throw `GEOLOCATION_UNAVAILABLE`). `exchangeChallenge` derives a deterministic `web-` + `shortHash` response and signs it with `MEETING_PROOF_SECRET` via `signProof` so the proof pipeline validates end-to-end without native code. |
| **`NativeProximityAdapterStub`** | meeting-service.ts | Placeholder | Throws `MeetingError({ code: 'NATIVE_ADAPTER_NOT_IMPLEMENTED', statusCode: 501 })` on every call. Ship this in any non-native build; replace with a real bridge adapter (iOS CoreBluetooth / Android BLE) inside the native app shells. |

The default singleton is `meetingService = new MeetingVerificationService(new
WebProximityAdapter())`. Native shells call
`setProximityAdapter(new NativeBleAdapter())` at boot.

### 8.3 `MeetingVerificationService` pipeline

The service orchestrates the meeting lifecycle:
`pending → handshaking → measuring → verified → syncing → synced`
(with `failed` / `expired` branches).

| Method | Action |
|---|---|
| `initiateMeeting(partnershipId, initiatorId, receiverId, actorId?)` | Creates `Meeting` (`state='pending'`), generates a 256-bit hex `challenge`, sets `expiresAt = now + meetingProofTtlHours` (default 24h). Writes `created` audit-log row. Returns `{ meeting, challenge }`. |
| `beginHandshake(meetingId, peerDeviceId, adapter=this.adapter)` | Advances `pending → handshaking`; calls `adapter.exchangeChallenge(peerDeviceId, challenge)` to obtain `{ response, signature }`; persists via `advanceMeeting('handshake', { challenge, response, signature })`; writes `handshake` audit row. Adapter errors are surfaced as `HANDSHAKE_FAILED` (502) with the failure recorded in the audit log. |
| `beginMeasurement(meetingId)` | Advances `handshaking → measuring`; writes `proximity_ok` audit row. |
| `submitProof(meetingId, proof, actorId?)` | Idempotent — re-submitting returns existing state. Recomputes `proofHash = contentHash(proofPayload)` and `signature = signProof(proofPayload, MEETING_PROOF_SECRET)`, then validates: `distanceM ≤ AppConfig.meetingMinDistanceM`, `durationSec ≥ AppConfig.meetingMinDurationSec`, `proofHash` matches (constant-time via `safeEqual`), `signature` matches (constant-time). On valid: `measuring → verified` (state machine writes `verified` audit row + sets all proof fields + emits `MeetingVerified`), then immediately `verified → syncing → synced` (simulated background sync) with `sync_started` / `sync_completed` audit rows. Post-commit notifies both initiator + receiver. On invalid: `→ failed` with `failureReason`, emits `MeetingFailed`, stores fraud flags as JSON on `meeting.fraudFlags`, writes `fraud_detected` audit row. |
| `detectFraud(meetingId)` | Battery of plausibility checks: GPS pair within 5 m (haversine); both within 1 km of profile location (looked up via `Partnership → Profile`); BLE `rssi > -100 dBm`; `duration ≥ minDurationSec`; signature recomputed and compared (constant-time); no prior verified meeting for same partnership + day. Returns `{ fraud: boolean, flags: string[] }`. |
| `syncMeeting(meetingId)` | If `verified`, first advances `→ syncing`, then `syncing → synced`. Writes `sync_started` / `sync_completed` audit rows. `MeetingSynced` is intentionally NOT a domain event — only an audit row. |
| `expireMeetings()` | For each meeting in `{pending, handshaking, measuring}` with `expiresAt < now`, advances `→ expired` + writes `expired` audit row. Returns count. |
| `getAuditLog(meetingId)` | Returns `MeetingAuditLog` rows ordered ascending by `createdAt`. |
| `getProof(meetingId)` | Returns the signed `MeetingProof` (for the partnership's audit trail). Throws `PROOF_NOT_AVAILABLE` (409) if state isn't `verified`/`syncing`/`synced`. |

### 8.4 The signed `MeetingProof`

```ts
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
  createdAt: string
  expiresAt: string
}
```

`proofHash` is `sha256(JSON.stringify(proofPayloadWithoutSignature))`.
`signature` is `signProof(proofPayload, MEETING_PROOF_SECRET)` (HMAC-SHA256).
Both are verified with constant-time comparison (`safeEqual`) at submission
time. The proof is stored on the `Meeting` row alongside `fraudFlags` (JSON
array of failed checks) so reviewers can inspect failures.

### 8.5 Fraud detection

`detectFraud(meetingId)` returns a flags array describing every failed check:

| Check | Threshold | Flag |
|---|---|---|
| GPS pair distance | ≤ 5 m (haversine) | `gps_pair_too_far` |
| Both within profile location | ≤ 1 km | `gps_outside_profile_location` |
| BLE signal strength | `rssi > -100 dBm` | `ble_signal_too_weak` |
| Duration | ≥ `meetingMinDurationSec` | `duration_too_short` |
| Signature | recomputed = stored (constant-time) | `signature_mismatch` |
| Duplicate same-day verified meeting | none prior for `(partnershipId, day)` | `duplicate_meeting` |

Any non-empty flags array flips the meeting to `failed`.

### 8.6 Proof expiration, offline operation, background sync

- **Proof expiration** — every meeting has `expiresAt = now +
  meetingProofTtlHours` (default 24h). `expireMeetings()` is the cron-style
  sweeper that flips stale `pending/handshaking/measuring` meetings to
  `expired`.
- **Offline operation** — the proximity pipeline (initiate → handshake →
  measure → proof) is designed to run on-device without network. The native
  shell buffers the proof locally and POSTs it when connectivity returns; the
  server-side `submitProof` is idempotent on `meetingId`, so retries are safe.
- **Background sync** — `verified → syncing → synced` is intentionally two
  steps so a worker can perform long-running chain confirmation between them.
  `MeetingSynced` is **not** a domain event (per spec) — it is recorded only
  as a `MeetingAuditLog` row, keeping the event catalog focused on
  business-meaningful transitions.

### 8.7 `MeetingAuditLog` — the per-meeting tamper-evident log

Each `MeetingAuditLog` row records `{ meetingId, event, detail?, createdAt }`
where `event` ∈ `created | handshake | proximity_ok | proximity_lost |
duration_ok | signed | verified | sync_started | sync_completed |
fraud_detected | expired`. The log is append-only and indexed on
`@@index([meetingId, createdAt])`. It exists **in addition to** the
platform-wide `AuditLog` table — the platform log captures who/when/IP; the
meeting log captures the proximity-protocol-level events that have no natural
actor.

---

## 9. Verification Services

`src/lib/domain-engine/verification-service.ts` (~1070 lines) implements the
six-category verification lifecycle. Verification is **mandatory for
appearance & STD** and **additive** (AI-boosting) for the other categories.

### 9.1 Lifecycle

```text
requested → scheduled → in_progress → submitted → verified
                                            ↘ rejected
        ↘ cancelled  (from any non-terminal state)
        ↘ expired    (from any non-terminal state)
```

(See §4.4 for the full transition table.) The `verify` transition's `onEnter`
hook creates the `VerificationResult` row **and** upserts the
`VerificationBadge` (status=`verified`) inside the caller's transaction — so
the badge never exists without a corresponding result committing.

### 9.2 The six categories

| Category | Cost (tUSD) | Badge TTL | Notes |
|---|---|---|---|
| `std` | 45 | 90 days | Medical report — evidence is always `privateAccess=true` regardless of caller input. |
| `height` | 15 | — (lifetime) | Measurement evidence. |
| `weight` | 15 | — (lifetime) | Measurement evidence. |
| `photography` | 120 | — (lifetime) | Studio-issued. |
| `video` | 200 | 365 days | Re-verification annually. |
| `appearance` | 60 | — (lifetime) | Mandatory for active partnership. |

Costs are exported as `VERIFICATION_CATEGORY_COSTS` and badge TTLs as
`VERIFICATION_BADGE_TTL_DAYS` (a map by category).

### 9.3 Providers & agents

- **`VerificationProvider`** — external lab/studio registry (`name`, `category`,
  `apiKeyRef?`, `webhookUrl?`, `active`). Listed via `listProviders(category?)`.
- **`VerificationAgent`** — Coterie-employed field agent. The model has only
  `userId` (no `user` relation), so `listAgents(region?)` fetches
  `VerificationAgent` rows + `User` rows separately and stitches them
  in-memory. Agents are assigned via the admin portal (see §15) or
  `assignAgent(requestId, agentId, actorId?)`.

### 9.4 Appointments

`VerificationAppointment` carries `{ requestId, agentId?, scheduledAt,
location?, status, notes? }`. Status flows
`scheduled → completed | no_show | cancelled | rescheduled`.
`scheduleAppointment(...)` advances `requested → scheduled` and stamps
`agentId` + `provider='coterie-agent'` on the request.

### 9.5 Evidence

`VerificationEvidence` rows are **incremental** (submitting evidence does not
advance the state machine). Each row carries:

- `kind` ∈ `lab_report | photo | video | measurement | signature`
- `storageRef` — encrypted blob reference (never inline)
- `hash = contentHash(storageRef)` — tamper detection
- `uploadedBy`
- `privateAccess` — **always `true` for medical reports** (category=`std`),
  regardless of caller input.

`getVerificationHistory(userId)` returns evidence **metadata only** —
`storageRef` is omitted from the select. Evidence content is never exposed
through the API.

### 9.6 Results & badges

- **`VerificationResult`** — `{ requestId (unique), value, rawScore?, passed,
  notes?, issuedBy, issuedAt }`. Created by the `verify` transition's
  `onEnter` hook.
- **`VerificationBadge`** — one per `(userId, category)` (unique constraint).
  Carries `{ status (pending/verified/expired/rejected), value?, provider?,
  issuedAt?, expiresAt? }`. Upserted by the `verify` hook so re-verification
  replaces the previous badge.

### 9.7 Expiration & re-verification

`expireVerifications()` sweeps badges where `status='verified' AND expiresAt <
now`:

1. Set badge `status='expired'`.
2. If the linked request is in a legal `expire` source state
   (`requested/scheduled/in_progress/submitted`), call
   `advanceVerification('expire')` (state machine emits `VerificationExpired`).
3. Otherwise (terminal `verified`/`rejected`/etc.), directly update the
   request state to `expired` AND emit `VerificationExpired` via
   `eventBus.append`.

`reverify(userId, category, actorId?)` throws `NOT_EXPIRED` (409) if no
expired badge exists; otherwise calls `requestVerification` with a fresh
`newIdempotencyKey('reverify')`.

### 9.8 Service surface

```ts
export const verificationService = {
  requestVerification(userId, category, idempotencyKey, actorId?): Promise<VerificationRequest>
  scheduleAppointment({ requestId, agentId?, scheduledAt, location?, actorId? }): Promise<VerificationAppointment>
  assignAgent(requestId, agentId, actorId?): Promise<void>
  startVerification(requestId, agentId): Promise<VerificationRequest>
  submitEvidence({ requestId, kind, storageRef, uploadedBy, privateAccess? }): Promise<VerificationEvidence>
  completeVerification({ requestId, value, rawScore?, passed, notes, issuedBy, provider? }): Promise<VerificationRequest>
  expireVerifications(): Promise<number>
  reverify(userId, category, actorId?): Promise<VerificationRequest>
  listProviders(category?): Promise<VerificationProvider[]>
  listAgents(region?): Promise<Array<VerificationAgent & { user: User }>>
  getVerificationHistory(userId): Promise<{ requests, badges, results }>
}
```

All mutations are inside `db.$transaction`; outbox events are appended via the
state machine (for state-changing transitions) or `eventBus.append` (for
expiry of terminal requests); audit logs are written via `auditLog({ tx })`;
notifications are post-commit / best-effort via `notifyBestEffort` (never
throws, never rolls back the tx).

---

## 10. Rating Engine

`src/lib/domain-engine/rating-engine.ts` implements **two parallel reputation
systems**: one for subscribers (rated by owners) and one for owners (rated by
subscribers). Each rating feeds the AI ranking, the application acceptance
probability and the monthly payout percentage.

### 10.1 Two engines, two dimension sets

| Engine | Rater → Ratee | Dimensions |
|---|---|---|
| `subscriberRatingEngine` | owner → holder (subscriber) | `politeness`, `honesty`, `reliability`, `commitments` |
| `ownerRatingEngine` | holder (subscriber) → owner | `authenticity`, `communication`, `appointments`, `matching` |

The engines are symmetric — same flow, different dimensions and rater/ratee
direction. `submit({ partnershipId, raterId, scores, comment?, idempotencyKey? })`
resolves the ratee via the partnership (throws `RatingEngineError(FORBIDDEN_RATER)`
if the rater is not the partnership's owner for subscriber-side ratings, or not
the holder for owner-side ratings).

### 10.2 Configurable weights (`RatingConfig`)

The `RatingConfig` singleton row holds the per-dimension weights, refreshed on
every `submit`:

| Field | Default | Used by |
|---|---|---|
| `wPoliteness` | 0.30 | subscriber |
| `wHonesty` | 0.30 | subscriber |
| `wReliability` | 0.20 | subscriber |
| `wCommitments` | 0.20 | subscriber |
| `wAuthenticity` | 0.30 | owner |
| `wCommunication` | 0.25 | owner |
| `wAppointments` | 0.25 | owner |
| `wMatching` | 0.20 | owner |
| `recWeightRating` | 0.18 | recommendation blend |

Admins upsert weights via `setWeights(config)` (emits `ConfigUpdated` + audit).

### 10.3 Weighted average

```text
average = clamp(Σ(dimension_i × weight_i), 0, 5)
```

Each `Rating` row stores the weights JSON snapshot used at computation time so
historical ratings are reproducible even after weights change. The row is
keyed on `idempotencyKey` (unique constraint) so retries don't double-submit.

### 10.4 Effects on the platform

| Effect | Mechanism | Mapping |
|---|---|---|
| **AI ranking** | `RatingScorer` in the recommendation engine | `ratingAvg * 20` → 0..100, weighted by `recWeightRating` (default 0.18) |
| **Acceptance probability** | `affectAcceptanceProbability(applicantId)` | subscriber reputation 1⭐ → 0.4 … 5⭐ → 1.0 (no ratings → 1.0) |
| **Monthly payout %** | `computeMonthlyPayoutPercent(ratingAverage)` + `applyMonthlyPayout(cycleId)` | `AppConfig.ratingPayoutMap` (1⭐→40% … 5⭐→80%) with linear interpolation |

### 10.5 Rating → payout mapping

The default `AppConfig.ratingPayoutMap` (JSON, editable in the admin portal):

| Subscriber rating | Payout % of upkeep released to owner |
|---|---|
| 1⭐ | 40 % |
| 2⭐ | 50 % |
| 3⭐ | 60 % |
| 4⭐ | 70 % |
| 5⭐ | 80 % |

Fractional ratings are **linearly interpolated** between tiers (e.g. 4.5⭐ →
75 %). Below the lowest tier, the floor (40 %) applies. The released amount is
`upkeep * pct / 100`, moved from the owner's locked balance back to free
balance via `walletService.releaseFunds(owner, releaseAmount, 'upkeep',
cycleId)` — which emits `FundsReleased` and writes a `LedgerEntry` (debit on
locked, credit on free).

### 10.6 Reputation reads

`getReputation(userId, role)` recomputes `{ average, count, per-dimension
averages, trend (last-3 vs previous-3) }` from the `Rating` table. The
`RatingsView` UI renders these as two reputation cards (Subscriber
emerald-accented, Owner gold-accented) plus the admin-configured rating→payout
table.

---

## 11. Recommendation Engine

`src/lib/domain-engine/recommendation-engine.ts` (~770 lines) is a modular,
replaceable scoring engine that ranks candidate profiles for a given user.

### 11.1 The `RecommendationScorer` interface

```ts
export interface RecommendationScorer {
  /** Stable name used to look up the weight in AppConfig.recWeights. */
  name: string
  /** Default weight (0..1) used if absent from the config. */
  weight: number
  /** Return a 0..100 score for the candidate. */
  score(ctx: ScoreContext): number
  /** Human-readable reasons (only displayed when score ≥ 50). */
  reasons(ctx: ScoreContext): string[]
}
```

`ScoreContext` is a rich per-candidate context: `{ me, profile, owner,
verifications, ratings, partnershipHistory, meetingFrequency, responseRate,
activity, lotteryParticipation }`.

### 11.2 The nine concrete scorers

| Scorer | What it measures | Default weight |
|---|---|---|
| `ProximityScorer` | Haversine distance between `me.lat/lng` and `profile.lat/lng`. | 0.32 |
| `VerificationScorer` | Count of verified badges on the profile owner. | 0.20 |
| `RatingScorer` | `profile.ratingAvg` mapped to 0..100. | 0.18 |
| `SharedInterestScorer` | Overlap between `me.interests` and `owner.interests` (Jaccard). | 0.12 |
| `ResponseRateScorer` | `profile.responseRate` (0..1) × 100. | 0.10 |
| `ActivityScorer` | Owner `lastLoginAt` freshness + profile age. | 0.08 |
| `PartnershipSuccessScorer` | Ratio of completed to total partnerships for the owner. | configurable |
| `MeetingFrequencyScorer` | Meetings per active partnership in the last 30 days. | configurable |
| `LotteryParticipationScorer` | Lottery tickets bought by the candidate (engagement signal). | configurable |

### 11.3 Weighted blending

`WeightedRecommendationEngine` blends the scorers via `AppConfig.recWeights`
JSON (refreshed every 60 s):

```text
finalScore = Σ(scorer.score(ctx) × weight_scorer) / Σ(weight_scorer)
```

Normalized to 0..100. The engine returns the top-4 reasons (only from scorers
that scored ≥ 50) so the UI can show "Why you'll match" chips on each card.

### 11.4 Per-user snapshot caching (5-min TTL)

`recommend(userId, { filter?, limit?, offset? })`:

1. Check `RecommendationSnapshot` for the user — if `computedAt` is within the
   last 5 minutes, return the cached snapshot.
2. On miss/stale: load candidates (active profiles ≠ mine), enrich
   `ScoreContext` per candidate (verifications, ratings, partnership history,
   meeting frequency last 30 d, lottery tickets), score, sort descending
   (stable by `profileId` for deterministic ties), paginate, upsert the
   snapshot.
3. `recomputeSnapshot(userId)` forces a refresh.

`RecommendationSnapshot` rows are unique on `userId`; the snapshot JSON is an
array of `{ profileId, score, reasons[] }`.

### 11.5 Replaceability — the ML seam

The facade singleton `recommendationEngine` exposes:

```ts
export interface RecommendationEngine {
  recommend(userId, opts?): Promise<RecommendationResult>
  recomputeSnapshot(userId): Promise<RecommendationResult>
  registerScorer?(scorer: RecommendationScorer): void
}

export class RecommendationEngineFacade implements RecommendationEngine {
  registerScorer(scorer: RecommendationScorer): void   // adds/replaces by name
  replaceEngine(engine: RecommendationEngine): void    // swap in an ML model
}

export const recommendationEngine = new RecommendationEngineFacade(
  new WeightedRecommendationEngine(),
)
```

Future ML models (collaborative-filtering, GNN, LLM-rewritten reasons) replace
the engine via `replaceEngine(new MlRecommendationEngine())` without touching
callers. Individual scorers can also be replaced/added via `registerScorer`.

### 11.6 CQRS note

This is the read-side of Coterie's (light) CQRS discipline: writes mutate
aggregates and emit events; the recommendation engine rebuilds the snapshot
lazily. There is **no event-sourced projection** — the snapshot is a cache, not
the source of truth, and can be dropped and rebuilt at any time.

---

## 12. Subscription Engine

`src/lib/domain-engine/subscription-engine.ts` owns the partnership lifecycle
and the monthly billing saga. It is the single orchestration point that turns
an accepted `Application` into an active `Partnership` with paid cycles.

### 12.1 API surface

```ts
export const subscriptionEngine = {
  createSchedule(partnershipId, tx?): Promise<MonthlyCycle[]>
  activatePartnership(applicationId, actorId, tx?): Promise<{ partnership, firstCycle, cycleError? }>
  processCycle(cycleId, actorId?): Promise<MonthlyCycle>
  renew(partnershipId, actorId?): Promise<Partnership>
  terminate(partnershipId, actorId, reason?): Promise<Partnership>
  applyMonthlyPayout(cycleId): Promise<MonthlyCycle>
  upgrade(partnershipId, newSlots, actorId): Promise<Partnership>
  downgrade(partnershipId, newSlots, actorId): Promise<Partnership>
  getSchedule(partnershipId): Promise<CycleWithDistribution[]>

  // Compat shims for the P4 events-handler resolver
  createFirstCycle(tx, partnership): Promise<{ cycleId, cycleNumber, periodEnd, grossAmount }>
  createNextCycle(tx, partnershipId): Promise<{ cycleId, cycleNumber, periodEnd, grossAmount } | null>
  getMonthlyAverage(rateeId, role, month): Promise<number | null>
}
```

### 12.2 Monthly / yearly cycles & `PaymentSchedule`

`createSchedule(partnershipId, tx?)` generates `MonthlyCycle` +
`PaymentSchedule` rows for the partnership's full duration:

- **Monthly** → 1 cycle per month; gross = `pricePerCycle * slots`.
- **Yearly** → 12 cycles; gross per cycle = `(profile.yearlyPrice * slots) / 12`.

Each cycle's `grossAmount` is split into the four buckets via
`AppConfig` percentages:

| Bucket | Default % | Where it lives |
|---|---|---|
| `platformFee` | 10 % | transferred to the treasury wallet |
| `upkeepAmount` | 60 % | locked on the owner's wallet; released per rating at cycle completion |
| `reserveAmount` | 15 % | locked on the owner's wallet; held for the partnership duration |
| `escrowAmount` | 15 % | locked on the owner's wallet; released on termination |

> The four percentages must sum to 100. The admin Settings view enforces this
> with a live "Sum: N %" badge (emerald when =100, amber otherwise).

Idempotent: returns existing cycles if already created.

### 12.3 The `activatePartnership` saga

See §5.4 for the full sequence. In summary:

1. **Step 1 (atomic, in-tx)** — idempotency check on Application →
   `advanceApplication('accept')` → create Partnership
   `pending_activation → active` → increment `Profile.activePartners` →
   `createSchedule` → emit `PartnershipActivated` + `MonthlyCycleCreated × N`
   → audit.
2. **Step 2 (post-commit, best-effort)** — `processCycle(firstCycleId)`. On
   failure: capture the error, re-fetch current state, return
   `{ partnership, firstCycle, cycleError }` so the caller can inspect.

If `tx` is supplied (e.g. when called from within an existing transaction),
Step 2 is skipped — the wallet-service needs the committed cycle row.

### 12.4 `processCycle` — the monthly payment saga

Multi-step saga per cycle:

1. **Invoice** — atomic `advanceMonthlyCycle('invoice')` (`scheduled → invoiced`,
   emits `MonthlyPaymentCreated`).
2. **Wallet ops** via `walletService` (each idempotent via derived keys
   `sub:{cycleId}:{transfer|fee}`):
   - `transfer(holder → owner, gross)`
   - `transfer(owner → treasury, platformFee)`
   - `lockFunds(owner, upkeep)` + `lockFunds(owner, reserve)` +
     `lockFunds(owner, escrow)`
3. **Complete** — atomic `advanceMonthlyCycle('pay')` (`invoiced → paid`,
   emits `MonthlyPaymentCompleted` + audit).

On `InsufficientFundsError`: atomic failure path → cycle `failed`, partnership
`suspended`, emits `MonthlyPaymentFailed` + `PartnershipSuspended`, re-throws
as `SubscriptionError(CYCLE_INSUFFICIENT_FUNDS)`. The treasury user
(`treasury_system`) is lazily created on first use.

### 12.5 `renew`, `terminate`, `applyMonthlyPayout`, `upgrade`/`downgrade`

- **`renew(partnershipId, actorId?)`** — pre-checks holder free balance
  (throws `InsufficientFundsForRenewalError` if insufficient) → atomic:
  `renewing → active`, extend `endDate` by 1 (monthly) or 12 (yearly) months,
  append new `MonthlyCycle`s continuing `cycleNumber`, emit
  `MonthlyCycleCreated × N` + `SubscriptionRenewed`, audit → process first new
  cycle (best-effort).
- **`terminate(partnershipId, actorId, reason?)`** — releases remaining escrow
  for all paid cycles to owner via `releaseFunds` (emits `FundsReleased` per
  cycle) → atomic: `terminated` + `active=false` + decrement
  `Profile.activePartners` + `PartnershipTerminated` + audit.
- **`applyMonthlyPayout(cycleId)`** — reads `cycle.ratingAverage` +
  `AppConfig.ratingPayoutMap` (1⭐→40 % … 5⭐→80 %) with **linear
  interpolation** for fractional ratings →
  `releaseAmount = upkeep * pct / 100` →
  `walletService.releaseFunds(owner, releaseAmount, 'upkeep', cycleId)` (emits
  `FundsReleased`) → updates `cycle.payoutReleased/payoutLocked` + audit.
- **`upgrade` / `downgrade`** — validate delta direction, update
  `partnership.slots` (effective next cycle), audit.

### 12.6 Compatibility shims

The P4 `events/handlers.ts` resolver probes for `subscriptionEngine.createFirstCycle`,
`createNextCycle`, `getMonthlyAverage` via dynamic import. The subscription
engine exports all three so the resolver picks up the real engine instead of
its local fallbacks:

- `createFirstCycle(tx, partnership)` — creates just the first cycle
  (used by `handleApplicationAccepted`).
- `createNextCycle(tx, partnershipId)` — creates the next cycle in sequence.
- `getMonthlyAverage(rateeId, role, month)` — delegates to the rating engine.

---

## 13. Audit Logging

`src/lib/audit.ts` provides three entry points. **Every mutation in Coterie is
audited** — the API routes, the engines and the state-machine `advanceX`
helpers all call `auditLog({ tx, ... })` inside their transaction.

### 13.1 The `AuditLog` row

```prisma
model AuditLog {
  id            String   @id @default(cuid())
  actorId       String?
  action        String   // dot-notation: 'user.suspend', 'application.accept', 'config.edit'
  entityType    String   // 'Partnership', 'Application', 'Wallet', ...
  entityId      String
  before        String?  // JSON snapshot
  after         String?  // JSON snapshot
  ip            String?
  userAgent     String?
  requestId     String?
  correlationId String?
  outcome       String   @default("success")  // success | failure | denied
  reason        String?
  createdAt     DateTime @default(now())

  relations     AuditLogRelation[]
  @@index([entityType, entityId])
  @@index([actorId, createdAt])
  @@index([action, createdAt])
}
```

### 13.2 Polymorphic relations (`AuditLogRelation`)

A single audit log can link to multiple aggregates via `AuditLogRelation` —
e.g. an `application.accept` audit links to the Application, the Partnership
created from it, and the User who acted. Each relation row has
`{ auditLogId, entityType, entityId, userId?, applicationId?, partnershipId? }`
and is indexed on `@@index([entityType, entityId])` and `@@index([auditLogId])`
for fast multi-aggregate trace lookups.

### 13.3 Entry points

```ts
export async function auditLog(p: AuditLogParams): Promise<void>
// p: { action, entityType, entityId, before?, after?, actorId?, ip?,
//      userAgent?, requestId?, correlationId?, outcome?, reason?,
//      relations?: [{ entityType, entityId, userId?, applicationId?, partnershipId? }][]?,
//      tx? }

export async function withAudit<T>(
  action, entityType, entityId,
  fn: (helpers: { setBefore, setAfter }) => Promise<T>,
  opts?,
): Promise<T>   // wraps a unit of work; on throw → outcome=failure + best-effort write + re-throw

export async function listAuditLogs(filter, pagination): Promise<AuditListResult>
// filter: { entityType?, entityId?, actorId?, action?, outcome? }
// pagination: { limit?, cursor? } — cursor-based, newest first, includes relations
```

- `auditLog` accepts an optional `tx` to join the caller's transaction;
  otherwise opens its own `db.$transaction`. Failures are swallowed so audit
  logging never blocks business logic.
- `withAudit` wraps a unit of work. The wrapped function receives
  `{ setBefore, setAfter }` helpers to capture state snapshots. On success →
  outcome=`success`; on throw → outcome=`failure` (best-effort write with the
  error message as `reason`) then re-throws the original error.
- `listAuditLogs` is the admin read path (cursor-based, newest first, includes
  relations).

### 13.4 What gets audited

| Source | Action examples |
|---|---|
| API routes | `application.submit`, `application.accept`, `wallet.deposit`, `wallet.withdraw`, `meeting.verify`, `lottery.create`, `lottery.buy`, `swap.create`, `swap.accept`, `config.edit` |
| Subscription engine | `partnership.activate`, `cycle.process`, `cycle.payout`, `partnership.renew`, `partnership.terminate`, `partnership.upgrade` |
| Verification service | `verification.request`, `verification.appointment.schedule`, `verification.completed.verified`, `verification.completed.rejected`, `verification.expired` |
| Meeting service | `meeting.initiate`, `meeting.handshake`, `meeting.verified`, `meeting.fraud_detected`, `meeting.expired`, `meeting.synced` |
| Rating engine | `rating.submit.subscriber`, `rating.submit.owner`, `rating.weights.update` |
| Admin routes | `user.suspend`, `user.reactivate`, `user.role.change`, `wallet.withdraw.approve`, `wallet.withdraw.reject`, `lottery.draw`, `admin.featureflags.update` |

### 13.5 Admin audit-log viewer

The admin portal's **Audit Log** tab (see §15) renders `listAuditLogs` results
with filters by `actorId / action / entityType / outcome` and cursor-based
pagination. The **Overview** tab also surfaces the 20 most recent audit entries
as a live feed.

---

## 14. Notifications

`src/lib/notifications/` exposes a single `notify(userId, payload, opts?)`
entry point and a pluggable channel-adapter registry.

### 14.1 Channels

| Channel | Use | Default adapter |
|---|---|---|
| `in_app` | The bell-icon feed in the app shell. Always on. | (direct `Notification` row create in `delivered` state) |
| `push` | Mobile push notifications. | `noopPushAdapter` → swap for FCM/APNs |
| `email` | Transactional emails. | `noopEmailAdapter` → swap for SES/SendGrid |
| `sms` | SMS for high-priority alerts. | `noopSmsAdapter` → swap for Twilio |
| `webhook` | Outbound webhook to a user-configured URL. | `noopWebhookAdapter` → swap for HMAC-signed POST |
| `console` | Dev-only console logger. | `consoleLogAdapter` (registered only when `NODE_ENV !== 'production'`) |

### 14.2 `NotificationPreference` per user

```prisma
model NotificationPreference {
  userId     String   @unique
  inApp      Boolean  @default(true)
  push       Boolean  @default(true)
  email      Boolean  @default(true)
  sms        Boolean  @default(false)
  webhook    Boolean  @default(false)
  webhookUrl String?
  categories String   @default("{}")  // JSON of category overrides
}
```

`ensurePreferences(tx, userId)` find-or-creates a preference row on first
notify. `computeChannels(prefs)` returns the enabled channels (`in_app` is
always on). The caller can override via `payload.channels`.

### 14.3 The `NotificationChannelAdapter` interface

```ts
export interface NotificationChannelAdapter {
  name: string
  send(payload: NotificationDeliveryPayload): Promise<NotificationDeliveryResult>
}

export interface NotificationDeliveryPayload {
  userId, channel, type, title, body, data?, webhookUrl?, notificationId?
}
export interface NotificationDeliveryResult {
  delivered: boolean; providerRef?: string; error?: string
}
```

> **Adapter contract:** implementations MUST be idempotent on
> `notificationId` — a redelivered notification should not produce two pushes /
> emails.

### 14.4 `notify` flow

```text
notify(userId, { type, title, body, data?, channels? }, opts?):
  1. ensurePreferences(opts.tx ?? null, userId)
  2. channels = payload.channels ?? computeChannels(prefs)
  3. for each channel:
       if in_app:
         db.notification.create({ state: 'delivered', sentAt: now })
       else:
         row = db.notification.create({ state: 'sent', sentAt: now })
         adapter = adapters.get(channel)
         if !adapter:
           row.update({ state: 'delivered' })   // pluggable default
         else:
           try:
             result = adapter.send({ ...payload, notificationId: row.id })
             row.update({ state: result.delivered ? 'delivered' : 'failed' })
           catch:
             row.update({ state: 'failed' })    // best-effort
```

### 14.5 API surface

```ts
export async function notify(userId, payload, opts?): Promise<void>
export async function notifyMany(userIds, payload, opts?): Promise<void>   // concurrent fan-out, swallows per-user failures
export async function markRead(notificationId, userId): Promise<{ updated: number }>  // idempotent, scoped to userId
export async function listNotifications(userId, opts?): Promise<PaginatedNotifications>  // cursor-based; unreadCount always counts in_app unread
export async function setNotificationPreferences(userId, prefs): Promise<NotificationPreference>
export async function getNotificationPreferences(userId): Promise<NotificationPreference | null>
export function registerChannelAdapter(name, adapter): void
export function getChannelAdapter(name): NotificationChannelAdapter | undefined
```

### 14.6 Swapping in real adapters

```ts
import { registerChannelAdapter } from '@/lib/notifications'

registerChannelAdapter('push', myFcmAdapter)
registerChannelAdapter('email', mySesAdapter)
registerChannelAdapter('sms', myTwilioAdapter)
registerChannelAdapter('webhook', myHmacWebhookAdapter)
```

Real adapters are typically registered at boot (in `instrumentation.ts` or at
the top of `nextauth.ts`'s `signIn` event). The call sites — engines, API
routes, handlers — never change.

---

## 15. Admin Portal

`src/components/views/admin-view.tsx` (~1100 LOC, `'use client'`) is a 10-tab
admin portal. Access is role-gated: on mount it fetches `/api/admin/overview`;
if the response is 403, it renders a "You don't have access to the admin
portal." message with a rose icon. The Administration nav group + Admin nav
item only render in the sidebar when `me.role ∈ {ADMIN, SUPER_ADMIN, FINANCE,
MODERATOR, SUPPORT}`.

### 15.1 The 10 tabs

| Tab | Permission | Content |
|---|---|---|
| **Overview** | `admin.audit.view` | 6 KPI cards (users, partnerships, applications, monthly cycles, wallets, verifications) + 20 most recent audit-log entries. |
| **Users** | `admin.users.manage` | Search/filter table (q, role, status) + inline role `Select` + suspend/reactivate buttons. Emits `UserSuspended` / `UserReactivated` / `RoleChanged` outbox events + audit. Self-modify guard (admins can't change their own role). |
| **Applications** | `admin.audit.view` (read-only) | All applications with state badges. |
| **Partnerships** | `admin.audit.view` (read-only) | All partnerships with state badges. |
| **Wallets** | `admin.audit.view` (read) + `wallet.withdraw.approve` (action) | Pending-withdrawals approval queue + all-wallets table. Approve → debit locked, ledger entry, mark finalized, emit `WithdrawalCompleted`. Reject → move locked→free, ledger refund, mark `rolled_back`. |
| **Verifications** | `admin.verification.assign` | Pending verification requests + agent-assign `Select`. |
| **Meetings** | `admin.audit.view` (read-only) | Meeting table with proof hash / distance / duration / fraud flags. |
| **Lotteries** | `lottery.draw` | Lottery grid with "Draw winner now" button on open ones. Weighted-random winner pick → marks lottery completed → creates winner's Partnership + first MonthlyCycle via `subscriptionEngine.createFirstCycle` → emits `LotteryCompleted`. |
| **Config** | `admin.config.edit` + `admin.featureflags.manage` | AppConfig editor (limits, fee split with live "Sum: N %" badge, blockchain Select, paymentProvider, meeting thresholds, recWeights) + Feature Flags with `Switch` toggles. Emits `ConfigUpdated` with `before`/`after` snapshots. |
| **Audit Log** | `admin.audit.view` | Filterable paginated table (actor / action / entity / outcome / from / to). |

### 15.2 Admin API routes (`src/app/api/admin/**`)

11 route files, all `export const dynamic = 'force-dynamic'`:

| Route | Method(s) | Permission |
|---|---|---|
| `/api/admin/overview` | GET | `admin.audit.view` |
| `/api/admin/users` | GET, PATCH | `admin.users.manage` |
| `/api/admin/applications` | GET | `admin.audit.view` |
| `/api/admin/partnerships` | GET | `admin.audit.view` |
| `/api/admin/wallets` | GET | `admin.audit.view` |
| `/api/admin/withdrawals` | GET, PATCH | `wallet.withdraw.approve` |
| `/api/admin/verifications` | GET, PATCH | `admin.verification.assign` |
| `/api/admin/meetings` | GET | `admin.audit.view` |
| `/api/admin/lotteries` | POST (draw) | `lottery.draw` |
| `/api/admin/audit` | GET | `admin.audit.view` |
| `/api/admin/feature-flags` | GET, PATCH | `admin.featureflags.manage` |

All admin mutations are atomic (`db.$transaction`), audited (`auditLog` inside
the tx) and event-driven (`eventBus.append` inside the tx) — matching the
P3/P4/P5-P9 conventions.

### 15.3 Feature flags

`FeatureFlag { key, description?, enabled, rolloutPct, config? }`. The Config
tab lists them with `Switch` toggles. Toggling emits `ConfigUpdated` (key:
`flag:<key>`, before/after snapshots). The seed ships 7 feature flags
(`swaps_enabled`, `lotteries_enabled`, `verification_required_for_apply`,
`meeting_required_for_payout`, `haggling_enabled`, `exclusivity_open_default`,
`recommendation_snapshot_cache`).

---

## 16. Database Schema

`prisma/schema.prisma` (SQLite, ~1015 lines, 50+ models) is the single source
of truth. Models are grouped by sub-domain with banner comments:

| Group | Models |
|---|---|
| **Auth, roles & permissions** | `User`, `Account`, `Session`, `Device`, `VerificationToken`, `Permission`, `RolePermission` + `enum Role` |
| **Profile & partnership domain** | `Profile`, `Application`, `Offer`, `CounterOffer`, `Partnership`, `MonthlyCycle`, `PaymentSchedule` |
| **Wallet & payments** | `Wallet`, `LedgerEntry`, `WalletTransaction`, `PaymentIntent`, `DepositIntent`, `WithdrawalIntent`, `TransferIntent`, `WebhookEvent` |
| **Event-driven architecture** | `OutboxEvent`, `Saga`, `IdempotencyKey` |
| **Verification services** | `VerificationRequest`, `VerificationAppointment`, `VerificationEvidence`, `VerificationResult`, `VerificationBadge`, `VerificationProvider`, `VerificationAgent` |
| **Rating engine** | `Rating`, `RatingConfig` |
| **Meeting verification** | `Meeting`, `MeetingAuditLog` |
| **Swaps & lotteries** | `Swap`, `Lottery`, `LotteryTicket` |
| **Communication** | `Conversation`, `Message`, `TypingIndicator`, `MessageReport` |
| **Notifications** | `Notification`, `NotificationPreference` |
| **Admin: audit, flags, config** | `AuditLog`, `AuditLogRelation`, `FeatureFlag`, `AppConfig`, `RecommendationSnapshot`, `ApiKey` |

### 16.1 Key constraints

- `User.email @unique`, `User.handle @unique`
- `Profile.ownerId @unique` (one profile per user)
- `Application.idempotencyKey @unique`
- `Partnership.applicationId @unique` (one partnership per accepted application)
- `MonthlyCycle @@unique([partnershipId, cycleNumber])`
- `Wallet @@unique([userId, currency])`
- `VerificationResult.requestId @unique`
- `VerificationBadge @@unique([userId, category])`
- `WebhookEvent.externalId @unique`
- `IdempotencyKey.key @unique`
- `Device @@unique([userId, fingerprint])`
- `Account @@unique([provider, providerAccountId])`
- `Lottery.idempotencyKey @unique`, `Swap.idempotencyKey @unique`
- `ApiKey.keyHash @unique`, `FeatureFlag.key @unique`

### 16.2 Indexing strategy

30+ `@@index` directives cover the hot read paths:

- `Application @@index([profileId, state])`, `@@index([applicantId])`
- `Partnership @@index([holderId, active])`, `@@index([ownerId, active])`
- `MonthlyCycle @@index([state, periodEnd])`
- `PaymentSchedule @@index([status, scheduledFor])`
- `Wallet @@index([userId])`, `LedgerEntry @@index([walletId, createdAt])`, `@@index([refType, refId])`
- `WalletTransaction @@index([userId, createdAt])`, `@@index([intentId])`
- `PaymentIntent @@index([userId, status])`, `@@index([intentType, status])`, `@@index([sagaId])`
- `OutboxEvent @@index([state, createdAt])`, `@@index([aggregateType, aggregateId])`, `@@index([eventType])`
- `Saga @@index([sagaType, state])`
- `IdempotencyKey @@index([operation, key])`
- `VerificationRequest @@index([userId, state])`, `@@index([category, state])`
- `VerificationAppointment @@index([agentId, scheduledAt])`
- `VerificationBadge @@index([userId])`
- `Rating @@index([rateeId, role])`, `@@index([profileId, month])`
- `Meeting @@index([partnershipId])`, `@@index([state, createdAt])`
- `MeetingAuditLog @@index([meetingId, createdAt])`
- `Swap @@index([state, market])`
- `Lottery @@index([state, drawAt])`
- `LotteryTicket @@index([lotteryId])`, `@@index([userId])`
- `Message @@index([conversationId, createdAt])`
- `Notification @@index([userId, readAt])`, `@@index([state])`
- `AuditLog @@index([entityType, entityId])`, `@@index([actorId, createdAt])`, `@@index([action, createdAt])`
- `AuditLogRelation @@index([entityType, entityId])`, `@@index([auditLogId])`
- `WebhookEvent @@index([provider, processed])`, `@@index([eventType])`
- `Session @@index([userId])`, `Account @@index([userId])`, `Device @@index([userId])`, `VerificationToken @@index([identifier])`

### 16.3 Denormalisation

`User.twinBalance` is denormalised from `Wallet.balance` for fast `/api/me`
reads. The wallet POST endpoints sync `User.twinBalance` to
`result.balanceAfter` after every deposit/withdraw; `GET /api/wallet` also
syncs on read. This is the **only** denormalised field in the schema.

---

## 17. API Conventions

### 17.1 Route list

**User routes** (`src/app/api/**`, all `force-dynamic`):

| Route | Methods | Auth |
|---|---|---|
| `/api/me` | GET | `requireUser` |
| `/api/discovery` | GET | `requirePermission('discovery.view')` |
| `/api/profiles/[id]` | GET | `requireUser` |
| `/api/applications` | GET, POST, PATCH | GET `requireUser`; POST `application.create`; PATCH `application.review` |
| `/api/partnerships` | GET | `requireUser` |
| `/api/wallet` | GET, POST | GET `requireUser`; POST `wallet.deposit` or `wallet.withdraw` |
| `/api/transactions` | GET | `requireUser` |
| `/api/verifications` | GET, POST | GET `requireUser`; POST `verification.request` |
| `/api/ratings` | GET, POST | GET `requireUser`; POST `rating.submit` |
| `/api/meetings` | GET, POST | GET `requireUser`; POST `meeting.verify` |
| `/api/swaps` | GET, POST, PATCH | GET `requireUser`; POST `swap.create`; PATCH `swap.review` |
| `/api/lotteries` | GET, POST, PATCH | GET public (uses `getCurrentUser()` if available); POST `lottery.create`; PATCH `lottery.buy` |
| `/api/conversations` | GET | `requireUser` |
| `/api/messages` | GET, POST | GET `requireUser`; POST `message.send` |
| `/api/config` | GET, PATCH | GET public; PATCH `requireAdmin` |
| `/api/auth/[...nextauth]` | GET, POST | NextAuth handler |

**Admin routes** — see §15.2.

### 17.2 Auth & permission enforcement

Every handler begins with one of `requireUser() / requirePermission(key) /
requireRole(...roles) / requireAdmin()`. `AuthError(statusCode, message)` is
caught and mapped to `NextResponse.json({ error: e.message }, { status:
e.statusCode })`.

### 17.3 Idempotency keys

Every mutating endpoint accepts (or generates) an idempotency key:

- POST `/api/applications` → `newIdempotencyKey('app')`
- POST `/api/wallet` → `newIdempotencyKey('wallet_deposit' | 'wallet_withdraw')`
- POST `/api/verifications` → `newIdempotencyKey('verif')`
- POST `/api/ratings` → caller may supply `idempotencyKey` in body
- POST `/api/swaps` → `newIdempotencyKey('swap')`
- POST `/api/lotteries` → `newIdempotencyKey('lottery')`
- PATCH `/api/lotteries` (buy) → `newIdempotencyKey('lottery_ticket')`

All keys land in the `IdempotencyKey` table; a retried request returns the
cached response (`completed`), throws `IdempotencyConflictError` (409) on
`in_progress`, or reclaims on `failed`.

### 17.4 Error format

```json
{
  "error": "Human-readable message",
  "requestId": "req_<16hex>"
}
```

Status codes:

| Status | When |
|---|---|
| 400 | Bad request body / validation failure / domain validation (e.g. `MeetingError(GEOLOCATION_UNAVAILABLE)`) |
| 401 | Not authenticated |
| 403 | Authenticated but lacks permission; or `status='suspended'/'locked'` |
| 404 | `NotFoundError` from an `advanceX` helper |
| 409 | `InvalidTransitionError`; `IdempotencyConflictError`; `VerificationError(ACTIVE_REQUEST_EXISTS)`; `MeetingError(PROOF_NOT_AVAILABLE)`; `RatingEngineError(NOT_EXPIRED)` |
| 422 | `InsufficientFundsError` |
| 500 | Unexpected error (`{ error: 'Internal error', requestId }` + `console.error`) |

Domain errors (`PaymentError`, `RatingEngineError`, `MeetingError`,
`VerificationError`, `NotFoundError`, `SubscriptionError`) carry their own
`statusCode` and are surfaced with `{ error: msg, requestId }`.

### 17.5 Pagination (cursor)

List endpoints (`/api/admin/audit`, `/api/admin/users`, `listAuditLogs`,
`listNotifications`, `walletService.getLedgerEntries`,
`walletService.listPaymentIntents`) use cursor-based pagination:

```ts
// Request
{ cursor?: string; limit?: number }

// Response
{ items: T[]; nextCursor: string | null; hasMore: boolean }
```

Implementation: `take: limit + 1`; if `rows.length > limit` → `hasMore = true`,
`nextCursor = items[items.length - 1].id`; skip 1 when a cursor is present.

### 17.6 `force-dynamic`

Every API route declares `export const dynamic = 'force-dynamic'` — none are
cached. This is critical because most routes read from the database (which
mutates constantly) and rely on the authenticated session.

### 17.7 Legacy-compatibility mappings

Several routes map the new internal `state` field to the legacy `status` union
the UI was built against. Each mapping is a single `stateToStatus` helper —
the single point of change if a future agent wants to surface new states
distinctly:

| Route | New state | Legacy status |
|---|---|---|
| `applications` | `draft\|submitted` → `pending`; `negotiating` → `countered`; `accepted` → `accepted`; `rejected\|expired\|cancelled` → `rejected` |
| `meetings` | `pending\|handshaking\|measuring` → `pending`; `verified` → `verified`; `syncing\|synced` → `synced`; `failed\|expired` → `failed` |
| `swaps` | `pending` → `pending`; `accepted\|effective` → `accepted`; `rejected\|expired\|cancelled` → `rejected` |
| `lotteries` | `drawing` → `drawing`; `completed\|cancelled` → `completed`; else `open` |
| `partnerships` | `pricePerCycle` → `pricePaid` (UI keeps using `p.pricePaid`) |

---

## 18. Security

### 18.1 Password hashing

`src/lib/crypto.ts` uses Node's built-in **scrypt** (no external dependency).
Storage format: `scrypt$<saltHex>$<hashHex>` (64-byte derived key, 16-byte
salt). Verification uses `safeEqual` (constant-time comparison via
`crypto.timingSafeEqual`):

```ts
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored?.startsWith('scrypt$')) return false
  const [, salt, hashHex] = stored.split('$')
  const derived = scryptSync(password, salt, 64)
  return safeEqual(derived.toString('hex'), hashHex)   // constant-time
}
```

### 18.2 Constant-time comparison

`safeEqual(a, b)` is used for: password verification, meeting-proof `proofHash`
comparison, meeting-proof `signature` comparison, and any future token
comparison. Length-mismatch short-circuits (returning `false`) but does not
leak which side was longer.

### 18.3 Idempotency

Every financial and state-changing operation is keyed on `IdempotencyKey`
(see §5.5, §6, §17.3). A retried request returns the cached response; a
concurrent request throws `IdempotencyConflictError` (409); a failed request
is reclaimable.

### 18.4 Transactional outbox

No event is emitted without its aggregate mutation committing (see §5.1). This
prevents the classic "event published but state rolled back" (or vice versa)
race that plagues naive event-driven systems.

### 18.5 Audit trails

Every mutation writes an `AuditLog` row (with `actorId`, `ip`, `userAgent`,
`requestId`, `correlationId`, `before`/`after` JSON, `outcome`) inside the
same transaction (see §13). Audit logs are append-only; the schema has no
update or delete path.

### 18.6 Role-based access

- Every API route calls one of `requireUser / requirePermission(key) /
  requireRole(...roles) / requireAdmin`.
- Permission checks are database-driven (see §7.7) and cached per role.
- `user.status === 'active'` is enforced inside `userHasPermission` —
  suspended/locked users fail every permission check.
- The admin portal's nav group only renders for
  `role ∈ {ADMIN, SUPER_ADMIN, FINANCE, MODERATOR, SUPPORT}`.

### 18.7 Account lockout & suspension

- `status='locked'` and `status='suspended'` are checked in the Credentials
  Provider (rejected with a clear message) **and** in `requireUser()` (throws
  `AuthError(403)`).
- Admins suspend/reactivate via `PATCH /api/admin/users` (emits
  `UserSuspended`/`UserReactivated` + audit inside the tx).
- `Session.revokedAt` is set on sign-out; the JWT callback's
  `sessionExpires` check enforces the 30-day default / 90-day "remember me"
  absolute cap.

### 18.8 Webhook signature verification

`processWebhook(providerName, headers, rawBody)` calls
`provider.verifyWebhook(headers, rawBody)` which throws
`WebhookVerificationError` (400) on a bad signature. The `MockBlockchainPaymentProvider`
verifies `x-mock-signature = sha256(rawBody + 'mock-secret')`. Real providers
verify HMAC-SHA256 with their configured secret. Webhooks are also idempotent
on `WebhookEvent.externalId` — a replayed webhook is a no-op.

### 18.9 Device fingerprinting

The Credentials Provider computes a device fingerprint:

- If `credentials.deviceId` is supplied: `shortHash(deviceId, 32)`.
- Otherwise: `shortHash(userAgent + '|' + email, 32)`.

A `Device` row is upserted on `[userId, fingerprint]` (carrying `platform`,
`trusted`, `lastSeenAt`). This supports future device-trust prompts and
anomalous-login detection.

### 18.10 CSRF / XSS protections

- **CSRF** — NextAuth v4 sets the session cookie with `sameSite=lax` by
  default. The credentials sign-in form uses NextAuth's `signIn('credentials',
  { redirect: false })` which posts to `/api/auth/callback/credentials` — a
  same-origin request. OAuth flows use NextAuth's built-in state parameter.
- **XSS** — React 19 escapes by default. The MDX editor (`@mdxeditor/editor`)
  is the only place user-supplied rich text is rendered; it sanitises input.
  The `react-markdown` renderer used in chat messages also sanitises.
- **SQL injection** — Prisma parameterises every query; no raw SQL is used in
  the codebase.
- **Headers** — Next.js 16 sets `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`
  by default. The `Caddyfile` gateway adds HSTS in production.

### 18.11 Evidence & medical-report privacy

`VerificationEvidence.privateAccess` is forced to `true` for category=`std`
(medical reports) regardless of caller input. `getVerificationHistory(userId)`
returns evidence **metadata only** — `storageRef` is omitted from the select.
Evidence content is never exposed through the API.

### 18.12 Meeting-proof integrity

- `proofHash = contentHash(proofPayloadWithoutSignature)` (SHA-256).
- `signature = signProof(proofPayload, MEETING_PROOF_SECRET)` (HMAC-SHA256).
- Both verified with `safeEqual` (constant-time) at submission.
- `detectFraud()` re-runs every plausibility check and stores failed flags as
  JSON on `meeting.fraudFlags` — failures are inspectable, not silently
  dropped.

---

## 19. Performance

### 19.1 In-memory caches

| Cache | What | TTL | Invalidation |
|---|---|---|---|
| Permission cache (`permissions.ts`) | `Map<role, Set<permissionKey>>` | indefinite | `invalidatePermissionCache()` on grant change |
| Recommendation snapshot (`RecommendationSnapshot` table) | Per-user ranked candidate list | 5 minutes | `recomputeSnapshot(userId)` |
| Payment provider (`WalletService.provider`) | The resolved `PaymentProvider` instance | indefinite | `walletService.resetProviderCache()` on `AppConfig.paymentProvider` change |
| Recommendation weights (`WeightedRecommendationEngine`) | Parsed `AppConfig.recWeights` | 60 seconds | auto-refresh |
| Sibling-engine probes (`events/handlers.ts`) | Dynamic-import cached singletons | indefinite | process restart |

### 19.2 Transactional outbox dispatching

The outbox is drained by `eventBus.dispatchPending(limit=50)`. Pending and
retryable (`failed && attempts < 5`) rows are claimed in a snapshot tx;
handlers run **outside** that tx so they can start their own. Failed rows
retry up to `MAX_ATTEMPTS = 5` with exponential backoff (handled by the
dispatcher's `lastError` truncation + `attempts` counter). Dead-lettered rows
(`state='dead_letter'`) surface in the admin audit feed.

In production, `dispatchPending` should be called by:

- A cron-style worker (every 5–15 s), **and/or**
- An after-response hook (so user-perceived latency stays low for the
  cross-aggregate side effects their action triggered).

### 19.3 Background saga processing

`processCycle` is the heaviest saga — it makes up to 5 wallet-service calls
(transfer, fee, lockFunds × 3) plus 2 state-machine transitions. The
`activatePartnership` saga runs Step 1 (atomic, in-tx) synchronously so the
caller gets an immediate "partnership active" response, then runs Step 2
(`processCycle`) post-commit, best-effort. If Step 2 fails, the caller
inspects `cycleError` and can retry or surface to the user.

### 19.4 Database indexing

30+ `@@index` directives (see §16.2) cover the hot read paths:

- Discovery: `Profile.active`, `VerificationBadge.userId`, `Rating.rateeId`
- Applications: `Application.[profileId, state]`, `Application.applicantId`
- Partnerships: `Partnership.[holderId, active]`, `Partnership.[ownerId, active]`
- Wallet: `Wallet.userId`, `LedgerEntry.[walletId, createdAt]`,
  `WalletTransaction.[userId, createdAt]`
- Events: `OutboxEvent.[state, createdAt]` (the dispatcher's primary query),
  `OutboxEvent.eventType`
- Audit: `AuditLog.[entityType, entityId]`, `AuditLog.[actorId, createdAt]`,
  `AuditLog.[action, createdAt]`

### 19.5 Read-side discipline

- `/api/me` reads from the denormalised `User.twinBalance` (synced on every
  deposit/withdraw) instead of joining to `Wallet` every time.
- `/api/discovery` reads from the `RecommendationSnapshot` cache (5-min TTL)
  instead of recomputing the 9-scorer blend on every request.
- `listNotifications` runs the unread-count query in parallel with the page
  query (`Promise.all`).
- Cursor pagination (`take: limit + 1`) avoids `OFFSET`-style scans on large
  tables.

### 19.6 Known limits / future work

- SQLite is single-writer — under heavy write load, consider migrating to
  Postgres. The schema is Postgres-compatible (no SQLite-specific types).
- The outbox dispatcher is currently called from a single worker; under load,
  partition by `aggregateType` for parallel dispatch.
- The recommendation snapshot is per-user; a future "global trending" cache
  could precompute top-N profiles.

---

## 20. Development & Deployment

### 20.1 Scripts

```bash
bun run dev          # next dev -p 3000  (auto-started by the sandbox)
bun run lint         # eslint .
bun run db:push      # prisma db push  (apply schema to SQLite)
bun run db:generate  # prisma generate (regenerate client)
bun run db:migrate   # prisma migrate dev
bun run db:reset     # prisma migrate reset
bun run prisma/seed.ts   # idempotent master seed (see below)
```

### 20.2 First-time setup

```bash
bun run db:push                    # apply schema → creates db/custom.db
bun run prisma/seed.ts             # idempotent: skips if users already exist
```

The seed prints a summary table of all 21 demo accounts + entity counts.

To re-seed from scratch:

```bash
rm db/custom.db*
bun run db:push
bun run prisma/seed.ts
```

### 20.3 Demo login

Navigate to `/auth/signin` (the only non-`/` route). In dev, the sign-in form
shows a **Demo Login** card grouping `DEMO_ACCOUNTS` by role category with
role badge, description, revealed `demo1234` password, and one-click "Sign in
as" that auto-fills and submits.

The primary demo account is **Alex Hart** (`you@coterie.app` / `demo1234` /
`VERIFIED_USER`) — a verified profile owner with 3 partnerships, a funded
wallet, verified meetings, and 6 verification badges.

### 20.4 Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | SQLite path, e.g. `file:./db/custom.db` |
| `NEXTAUTH_SECRET` | yes (prod) | JWT signing secret. Dev default: `coterie-dev-secret-change-me` |
| `NEXTAUTH_URL` | yes (prod) | App base URL, e.g. `https://coterie.app` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | optional | Enable Google OAuth |
| `APPLE_CLIENT_ID` / `APPLE_CLIENT_SECRET` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` | optional (all 5) | Enable Apple Sign In (`\n` in private key is normalised) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | optional | Enable GitHub OAuth |
| `EMAIL_SERVER` | optional | JSON SMTP config for magic-link emails (dev: logs to console) |
| `EMAIL_FROM` | optional | From address for magic-link emails (default `no-reply@coterie.app`) |
| `MEETING_PROOF_TTL_HOURS` | optional | Meeting proof expiration (default 24) |
| `MEETING_MIN_DISTANCE_M` | optional | Max allowed proximity distance (default 5) |
| `MEETING_MIN_DURATION_SEC` | optional | Min meeting duration (default 60) |
| `MEETING_PROOF_SECRET` | optional | HMAC secret for meeting proofs (dev: built-in default) |

### 20.5 PWA manifest

`public/manifest.json`:

```json
{
  "name": "Coterie — Exclusive Partnerships",
  "short_name": "Coterie",
  "start_url": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#0f1a17",
  "theme_color": "#0f1a17",
  "categories": ["lifestyle", "social", "finance"],
  "icons": [
    { "src": "/icon-192.svg", "sizes": "192x192", "type": "image/svg+xml", "purpose": "any maskable" },
    { "src": "/icon-512.svg", "sizes": "512x512", "type": "image/svg+xml", "purpose": "any maskable" }
  ]
}
```

### 20.6 Future native wrapping

The architecture is ready for Capacitor or React Native:

- **`ProximityAdapter` seam** — the native shell calls
  `setProximityAdapter(new NativeBleAdapter())` at boot. The
  `NativeProximityAdapterStub` is the placeholder to replace. See §8.
- **`PaymentProvider` seam** — a native wallet-SDK provider can be registered
  via `registerPaymentProvider('native-wallet', …)` and selected via
  `AppConfig.paymentProvider`. See §6.
- **`NotificationChannelAdapter` seam** — native push (FCM/APNs) is a swap-in
  via `registerChannelAdapter('push', …)`. See §14.
- **NextAuth JWT sessions** — survive the move to a WebView-based shell; the
  native app just needs to persist the cookie / token.
- **No `window` / `document` access in business engines** — all platform
  primitives are behind interfaces, so the engines compile and run unchanged
  in a native JS runtime.

Recommended native paths:

1. **Capacitor** — wrap the existing PWA; the `WebProximityAdapter` keeps
   working for the web fallback while a Capacitor plugin exposes BLE to JS.
2. **React Native** — share the `src/lib/**` engines (they're framework-free
   TypeScript); rebuild the UI with React Native components; ship a
   `NativeBleAdapter` that bridges to `react-native-ble-plx`.

---

## 21. Testing Strategy

> No tests are written today (per project policy). This section documents the
> **recommended** testing layers and the specific scenarios each layer should
> cover, so a future test-investment sprint can execute against a clear plan.

### 21.1 Layers

| Layer | Tool | Scope | What to assert |
|---|---|---|---|
| **Unit** | `bun test` / Vitest | engines, state machines, payment provider, scorers | Pure-function correctness: transition tables, guard rejections, weighted-average math, payout interpolation, fraud-flag computation, ledger `balanceAfter` invariants. |
| **Integration** | `bun test` + Prisma test DB | API routes with auth | End-to-end through the HTTP layer: 401/403/404/409/422 status mapping, idempotency replay returns cached response, permission enforcement per role, audit-log row written inside the tx, outbox row committed atomically. |
| **Component** | React Testing Library + `@testing-library/user-event` | view rendering | View components render the right state from the API shape; optimistic updates roll back on error; skeletons during load; empty states. |
| **e2e** | Agent Browser (Playwright-style) | golden paths | The 8 golden paths: discover → apply → accept → partnership; wallet deposit; wallet withdraw; meeting verify; chat send + reply; lottery buy; settings save; admin suspend user. |
| **Contract** | type-level + runtime assertions | payment provider interface | Any `PaymentProvider` implementation satisfies the interface contract: idempotency on `providerWalletId`, result `status` field semantics, `verifyWebhook` returns `{ verified: false }` (no event) on bad signature. |

### 21.2 Specific test scenarios

#### Payment tests (deposit / withdraw / transfer idempotency)

- **Deposit** — `walletService.deposit` with the same idempotency key twice →
  second call returns the cached `DepositResult`; ledger has exactly one
  `credit` entry; `Wallet.balance` increased by `amount` exactly once.
- **Withdraw** — insufficient free balance → `InsufficientFundsError` (422);
  `Wallet.lockedBalance` unchanged; no ledger entry written.
- **Withdraw** — successful → `Wallet.balance` decreased, `providerPayoutId`
  set, payout `status='pending'` (provider out-of-band).
- **Transfer** — both wallets' `balanceAfter` correct; two `LedgerEntry` rows
  (debit on sender, credit on recipient); `WalletTransaction` rows carry the
  `intentId`.
- **Concurrent** — two `deposit` calls with the same key racing → one
  succeeds, the other throws `IdempotencyConflictError` (409).
- **Compensate** — provider error mid-flow → intent marked `failed`,
  reserved funds **left locked** for reconciliation (per `walletService.compensate`
  contract).
- **Webhook** — replayed webhook with same `externalId` → no-op; bad signature
  → `WebhookVerificationError` (400).

#### Meeting verification tests (proof validation / fraud)

- **Valid proof** — `submitProof` with a proof signed by `MEETING_PROOF_SECRET`
  → `measuring → verified → syncing → synced`; `MeetingVerified` event
  emitted; `MeetingAuditLog` rows for `verified`, `sync_started`,
  `sync_completed`.
- **Invalid signature** — proof with a tampered `signature` → `failed` state,
  `fraudFlags` includes `signature_mismatch`, `MeetingFailed` emitted.
- **Distance too far** — `distanceM > meetingMinDistanceM` → `failed`,
  flag `gps_pair_too_far`.
- **Duration too short** — `durationSec < meetingMinDurationSec` → `failed`,
  flag `duration_too_short`.
- **Duplicate same-day meeting** — second verified meeting for same
  `partnershipId` on the same day → `failed`, flag `duplicate_meeting`.
- **Idempotent submit** — re-submitting a verified meeting returns the
  existing state without re-validating.
- **Expiration** — `expireMeetings()` flips `pending/handshaking/measuring`
  meetings past `expiresAt` to `expired`.

#### Lottery tests (weighted draw)

- **Weighted draw** — with N tickets distributed across users, the winner
  distribution over 1000 draws is within ±5 % of the expected weight
  (`tickets_i / total_tickets`).
- **Complete guard** — `advanceLottery('complete')` without `winnerId` →
  `InvalidTransitionError(GUARD_REJECTED)`.
- **LotteryCompleted handler** — winner's Partnership created with
  `pricePerCycle=0`; idempotent — re-running the handler is a no-op if the
  partnership already exists.

#### Subscription lifecycle tests (activate → cycle → renew → terminate)

- **activatePartnership** — application `accepted`, partnership `active`,
  `Profile.activePartners` incremented, N `MonthlyCycle` rows created (1 for
  monthly, 12 for yearly), first cycle processed (`scheduled → invoiced → paid`).
- **processCycle insufficient funds** — holder wallet empty → cycle `failed`,
  partnership `suspended`, `MonthlyPaymentFailed` + `PartnershipSuspended`
  emitted, `SubscriptionError(CYCLE_INSUFFICIENT_FUNDS)` thrown.
- **renew** — `endDate` extended by 1 (monthly) or 12 (yearly) months, new
  cycles appended continuing `cycleNumber`, `SubscriptionRenewed` emitted.
- **renew insufficient funds** — `InsufficientFundsForRenewalError` thrown,
  partnership state unchanged.
- **terminate** — escrow released for all paid cycles (`FundsReleased` per
  cycle), `active=false`, `Profile.activePartners` decremented,
  `PartnershipTerminated` emitted.
- **applyMonthlyPayout** — 1⭐ → 40 % of upkeep released; 5⭐ → 80 %; 4.5⭐ →
  75 % (interpolated); `cycle.payoutReleased`/`payoutLocked` updated;
  `FundsReleased` emitted.

#### State-machine tests

- Every machine: `canTransition` true for legal source states, false for
  illegal; `transition` returns `{ changed: true }` for legal moves and
  throws `InvalidTransitionError` for illegal ones.
- Guard-string rejection: `InvalidTransitionError({ code: 'GUARD_REJECTED',
  message: <guard string> })`.
- `onEnter` runs after the transition is chosen and can write inside the
  caller's tx (verification `verify` creates `VerificationResult` +
  `VerificationBadge`).
- Frozen machine: reassigning `.name` throws in strict mode.

#### Audit-log tests

- `withAudit` on success → `outcome='success'`, `before`/`after` populated.
- `withAudit` on throw → `outcome='failure'`, `reason` = error message,
  original error re-thrown.
- `auditLog({ tx })` joins the caller's transaction (audit row commits or
  rolls back with the mutation).
- `auditLog` failure is swallowed (never blocks business logic).
- `listAuditLogs` cursor pagination: `take limit + 1`, `hasMore` correct,
  `nextCursor` is the last item's id.

#### Permission tests

- Each role × each permission → expected grant/deny.
- Suspended user → every permission check fails (even `discovery.view`).
- `invalidatePermissionCache()` → next check re-reads from DB.
- `requirePermission('admin.users.manage')` by a `USER` → `AuthError(403)`.

---

## Appendix A — File map

```
src/
├── app/
│   ├── api/                      # 14 user routes + 11 admin routes + NextAuth
│   ├── auth/signin/page.tsx      # sign-in server shell
│   ├── layout.tsx                # root layout (theme + fonts)
│   ├── page.tsx                  # / route — Providers + AuthGuard + AppShell
│   └── globals.css
├── components/
│   ├── ui/                       # shadcn/ui (60+ components)
│   ├── views/                    # 12 client views (discovery, partnerships, wallet, …, admin)
│   ├── auth/signin-form.tsx
│   ├── auth-guard.tsx            # AuthGuard + DemoModeBanner
│   ├── providers.tsx             # SessionProvider wrapper
│   ├── app-shell.tsx             # desktop sidebar + mobile bottom nav
│   ├── profile-card.tsx, profile-detail.tsx, stars.tsx, verification.tsx
│   └── theme-provider.tsx
├── lib/
│   ├── auth/                     # nextauth.ts, session.ts, permissions.ts, demo-accounts.ts
│   ├── domain-engine/            # state-machines, subscription, rating, recommendation,
│   │                              #   verification, meeting services
│   ├── events/                   # types, bus (outbox), saga, idempotency, handlers
│   ├── payment/                  # provider, mock-provider, registry, wallet-service,
│   │                              #   webhooks, errors
│   ├── notifications/            # adapters + index
│   ├── audit.ts, crypto.ts, db.ts, domain.ts, store.ts, types.ts, utils.ts
└── hooks/                        # use-toast, use-mobile
prisma/
├── schema.prisma                 # 50+ models, 9 @@unique, 30+ @@index
└── seed.ts                       # idempotent master seed (21 demo accounts)
public/
├── manifest.json                 # PWA manifest
├── icon-192.svg, icon-512.svg, logo.svg, robots.txt
docs/ARCHITECTURE.md              # this document
agent-ctx/                        # per-task work records (P2–P13)
worklog.md                        # append-only multi-agent work log
```

## Appendix B — Glossary

| Term | Meaning |
|---|---|
| **Twin Token** | Fiat-backed token on an abstracted blockchain (e.g. `tUSD`, `tGHS`). |
| **Holder** | The subscriber in a partnership (the user who pays). |
| **Owner** | The profile owner in a partnership (the user who is paid). |
| **Upkeep** | The portion of each cycle's gross that funds the owner's monthly payout (default 60 %). |
| **Reserve** | Held for the partnership duration (default 15 %). |
| **Escrow** | Held until termination, then released (default 15 %). |
| **Platform fee** | Transferred to the treasury wallet (default 10 %). |
| **ProximityAdapter** | The platform abstraction for BLE + GPS used by meeting verification. |
| **PaymentProvider** | The platform abstraction for blockchain / fiat rails. |
| **OutboxEvent** | A transactionally-published domain event row. |
| **Saga** | A long-running multi-step workflow with compensation. |
| **IdempotencyKey** | A cached operation result keyed by client-supplied key. |
| **RecommendationSnapshot** | Per-user ranked-candidate cache (5-min TTL). |

---

*End of document. Maintained by P13 (docs). For changes, append a section and
bump the revision history below.*

| Revision | Date | Author | Notes |
|---|---|---|---|
| 1.0 | P13 | docs agent | Initial comprehensive architecture document covering all 21 sections. |
