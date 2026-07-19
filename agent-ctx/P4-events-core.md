# Task P4 — Event-Driven Architecture Core

## Context
Coterie partnership platform (Next.js 16 App Router, TS, Prisma/SQLite). Built
the **event-driven architecture core**: domain event catalog, transactional
outbox EventBus, Saga orchestrator, idempotency wrapper, and the core
cross-aggregate event handlers.

Sibling agents (parallel) own `@/lib/payment/wallet-service`,
`@/lib/domain-engine/subscription-engine`, `@/lib/notifications` — none of
those modules exist yet at the time of this task, so all references are dynamic
imports wrapped in try/catch with local fallbacks.

## What was built

### `src/lib/events/types.ts` — Domain event catalog
- Discriminated union `DomainEvent` over 37 event types covering Applications,
  Partnerships, MonthlyCycles/Payments, Meetings, Ratings, Lotteries, Swaps,
  Wallet (FundsLocked/Released, Deposit/WithdrawalCompleted), Webhook,
  Verification, User, Config.
- Each event has `type`, `aggregateType` (AggregateType union), `aggregateId`,
  optional `actorId`, typed `payload`, optional `metadata`.
- `EventPayloadMap` interface maps each `DomainEventType` → its typed payload.
- `makeEvent<K>(type, aggregateType, aggregateId, payload, opts?)` helper with
  generic K so payload is type-checked at the call site.
- `isDomainEventType(t)` runtime guard backed by a prototype map.

### `src/lib/events/bus.ts` — Transactional outbox EventBus
- `EventBus` class with:
  - `register(eventType, handler)` / `registerAll(map)` — multi-handler per type, ordered.
  - `append(tx, ev)` — writes `OutboxEvent` row inside the caller's transaction.
    Accepts the wallet-service-compatible shape `{ eventType, aggregateType,
    aggregateId, actorId?, payload, metadata?, applicationId?, partnershipId? }`.
    Stringifies payload/metadata, sets `state='pending'`, `attempts=0`.
  - `appendMany(tx, events[])` — sequential appends inside the tx.
  - `appendDomainEvent(tx, ev)` — convenience for typed DomainEvent.
  - `dispatchPending(limit=50)` — claims pending+failed (attempts<5) rows in a
    snapshot tx, processes each OUTSIDE the tx (handlers may start their own
    transactions), marks `dispatched` / `failed` / `dead_letter` (after
    MAX_ATTEMPTS=5). Each row's `lastError` is truncated to 2000 chars.
  - `dispatchOne(eventId)` — manual replay of a single event.
- `DispatchedEvent` type exposes `eventId` (the OutboxEvent id) so handlers
  can use it as their idempotency key.
- `PrismaTransaction` type derived from `db.$transaction` callback signature.
- Singleton: `export const eventBus = new EventBus()`.

### `src/lib/events/saga.ts` — Saga orchestrator
- `SagaStep` interface `{ step, status, startedAt?, finishedAt?, error? }`
  with statuses pending|running|completed|failed|compensated|skipped.
- `SagaDefinition<C>` type: `{ sagaType, steps: [{name, run, compensate?}] }`.
- `SagaHelpers`: `{ sagaId, correlationId, recordCompensation }`.
- `SagaManager` class:
  - `createSaga(sagaType, correlationId, steps[])` — writes Saga row with steps
    JSON `[{step, status:'pending'}, ...]`, returns sagaId.
  - `startStep` / `completeStep` / `failStep` — update the steps JSON in place.
  - `recordCompensation(sagaId, step, action)` — pushes to compensationLog.
  - `compensate(sagaId)` — marks `compensating`, walks compensationLog in
    REVERSE marking steps `compensated`, ends in `failed`.
  - `markCompleted` / `markFailed`.
  - `runSaga(definition, context)` — executes steps in order; on any failure
    flips saga to `compensating`, invokes each completed step's `compensate`
    in REVERSE (best-effort, logs failures to compensationLog), then
    `markFailed` and re-throws the original error. On full success →
    `markCompleted`. Returns sagaId.
  - `getSaga(sagaId)` — for inspection/recovery UIs (parses steps + log JSON).
- Safety cap: 100 steps per saga.
- Singleton: `export const sagaManager = new SagaManager()`.

### `src/lib/events/idempotency.ts` — Idempotency wrapper
- `withIdempotency<T>(key, operation, fn, opts?)`:
  - If `completed` → returns cached JSON response.
  - If `in_progress` → throws `IdempotencyConflictError`.
  - If `failed` or absent → upserts row to `in_progress`, runs `fn`, caches
    response as JSON, marks `completed`. On `fn` throw → marks `failed`
    (best-effort, never masks original) and re-throws.
- `getIdempotencyResult<T>(key)` / `isIdempotent(key)` / `getIdempotencyRecord(key)`.
- `IdempotencyConflictError` local fallback class (name + `key` property).
- `resolveConflictClass()` dynamically imports `@/lib/payment/errors` once and
  caches the shared `IdempotencyConflictError` if present, else uses the local
  fallback. Caching avoids repeated dynamic-import probes.

### `src/lib/events/handlers.ts` — Core cross-aggregate handlers
- Five registered handlers embodying cross-aggregate business rules:
  1. **ApplicationAccepted** → activates the partnership, creates the first
     MonthlyCycle (via `subscriptionEngine.createFirstCycle` if available, else
     a local stub that computes the fee split from AppConfig), and appends
     `MonthlyCycleCreated` + `PartnershipActivated` events. All in one tx.
  2. **MeetingVerified** → finds the current MonthlyCycle, sets
     `meetingVerifiedAt`, computes the subscriber's monthly average rating
     (via `ratingEngine.getMonthlyAverage` if available, else locally from
     Rating rows, defaulting to 5), maps it through `AppConfig.ratingPayoutMap`
     to a payout %, and updates `payoutReleased`/`payoutLocked`/`ratingAverage`
     on the cycle.
  3. **DepositCompleted** → sends an in-app notification via `notify()` if
     available, else falls back to writing a `Notification` row directly.
     Non-critical: errors are swallowed (logged) so a notification outage
     doesn't block dispatch.
  4. **MonthlyPaymentCompleted** → emits a `FundsReleased` event for the
     upkeep portion to the owner's wallet (wallet-service subscribes to
     FundsReleased elsewhere and performs the actual ledger credit).
  5. **LotteryCompleted** → creates a partnership for the winner (as the
     holder of the lottery's target profile, owner = profile owner,
     pricePerCycle=0 since it's a prize), creates the first cycle, emits
     `MonthlyCycleCreated` + `PartnershipActivated`. Idempotency check: skips
     if a partnership already exists for profile+holder since lottery.createdAt.
- Every handler body is wrapped in `withIdempotency` keyed by
  `evt:<EventType>:<eventId>` so redelivery is a no-op.
- Every handler is wrapped in try/catch; critical handlers (ApplicationAccepted,
  MeetingVerified, MonthlyPaymentCompleted, LotteryCompleted) re-throw on
  failure so the dispatcher marks the event failed and retries; the
  notification-only handler (DepositCompleted) swallows.
- Sibling-module imports (`@/lib/domain-engine/subscription-engine`,
  `@/lib/domain-engine/rating-engine`, `@/lib/notifications`) are dynamic
  `import()` calls inside try/catch, with results cached after first probe.
  App never crashes if a sibling module is missing.
- `registerCoreHandlers()` is idempotent (guards on `coreRegistered` flag) and
  calls `eventBus.markRegistered()`.

## Lint
- `npx eslint src/lib/events/` — 0 errors, 0 warnings.
- `bun run lint` (project-wide) — only the PRE-EXISTING error in
  `src/lib/crypto.ts:65` (`@typescript-eslint/no-require-imports` on the
  `require('crypto')` call) remains. Not introduced by this task; left
  untouched per the convention of not modifying other agents' code.
- Removed an unused `eslint-disable-next-line no-console` directive that the
  linter flagged as a warning (the rule is off in the project config).
- Dev server: `✓ Compiled` after each touch of the new files; no new errors
  in `dev.log` attributable to the events module.

## Conventions followed
- Server-only (no `'use client'`, no `'use server'`); no routes; no test code.
- `import { db } from '@/lib/db'`; `import { newCorrelationId } from '@/lib/crypto'`.
- Prisma schema fields used exactly as defined (OutboxEvent: state/attempts/
  lastError/dispatchedAt/applicationId/partnershipId; Saga: sagaType/
  correlationId/state/currentStep/steps/compensationLog; IdempotencyKey: key/
  operation/requestHash/response/status/actorId/completedAt; MonthlyCycle;
  Partnership; Rating; AppConfig.ratingPayoutMap; Notification).
- `PrismaTransaction` derived type used for `append`/`appendMany` and the
  local subscription-engine stub signature so wallet-service can pass its own tx.

## Notes for downstream agents
- **wallet-service**: call `eventBus.append(tx, { eventType, aggregateType,
  aggregateId, actorId?, payload, metadata?, applicationId?, partnershipId? })`
  inside your payment transaction. Subscribe to `FundsReleased` and
  `FundsLocked` events to perform the actual ledger mutations. The
  `MonthlyPaymentCompleted` handler emits `FundsReleased` for the upkeep
  portion — your wallet-service should consume it.
- **subscription-engine**: export `subscriptionEngine.createFirstCycle(tx,
  partnership)` returning `{ cycleId, cycleNumber, periodEnd, grossAmount }`.
  Once you ship, the local stub in handlers.ts will be bypassed automatically.
  Consider also exporting `createNextCycle(tx, partnershipId)` for the renewal
  flow (handler doesn't call it yet — renewal is a separate saga).
- **notifications**: export `notify({ userId, channel?, type, title, body,
  data? })`. Until you ship, the DepositCompleted handler writes a Notification
  row directly.
- **rating-engine**: export `ratingEngine.getMonthlyAverage(rateeId, role,
  month)` returning a number or null. Until you ship, the MeetingVerified
  handler computes the average locally from the Rating table.
- **payment/errors**: export `IdempotencyConflictError`. Until you ship, the
  events/idempotency module uses a local fallback class of the same name.
- The `Saga` model fields `currentStep` and `state` are mutated by the saga
  manager; downstream sagas (e.g. ActivatePartnership, ProcessMonthlyPayment)
  should be defined as `SagaDefinition` objects and run via
  `sagaManager.runSaga(def, ctx)`.
- All 37 event types are exported from `src/lib/events/types.ts`. New event
  types should be added to `EventPayloadMap` and the `EventPayloadMapPrototype`
  runtime map.
