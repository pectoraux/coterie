# P5-P9 — Domain state machines, audit & notifications

**Agent:** full-stack-developer (state-machine + domain-engine + audit + notifications)
**Task ID:** P5-P9
**Scope:** Generic FSM engine, concrete domain state machines with transactional `advanceX` helpers, audit logging service, notification service with pluggable channel adapters.

---

## Artifacts (all server-only, no routes, no tests, no 'use client')

| File | Purpose |
|---|---|
| `src/lib/state-machine.ts` | Generic reusable FSM engine + `InvalidTransitionError` + `defineStateMachine` factory |
| `src/lib/domain-engine/state-machines.ts` | 7 concrete machines (Application, Partnership, VerificationRequest, Meeting, Swap, Lottery, MonthlyCycle) + `advanceX` helpers + `NotFoundError` |
| `src/lib/audit.ts` | `auditLog` / `withAudit` / `listAuditLogs` |
| `src/lib/notifications/adapters.ts` | `NotificationChannelAdapter` interface + noop adapters + `consoleLogAdapter` |
| `src/lib/notifications/index.ts` | `notify` / `notifyMany` / `markRead` / `listNotifications` / `setNotificationPreferences` + adapter registry |

---

## Design decisions

### 1. State machine engine (`src/lib/state-machine.ts`)
- **Stateless machine, stateful caller.** A single machine instance is safe to share across all aggregate rows; the current state is passed into `transition(current, event, ctx)`. This matches the domain pattern (one `applicationMachine` serves every Application row).
- **Transition selection** collects every candidate whose `event` matches and whose `from` is `'*'` or includes `current`, then runs guards in declaration order:
  - guard returns `true` → chosen
  - guard returns `false` → try next candidate
  - guard returns `string` → throw `InvalidTransitionError` (code `GUARD_REJECTED`, message = that string)
  - no candidate / all guards `false` → `GUARD_FAILED` / `INVALID_TRANSITION`
- **`onEnter(ctx)`** is awaited after selection so it can perform transactional side-effects (e.g. creating a `VerificationBadge` inside the caller's tx via `ctx.tx`).
- **`InvalidTransitionError`** carries `{ code, statusCode=409, machine, from, event }` so API routes can map it directly to HTTP 409.
- **`defineStateMachine(config)`** returns `Object.freeze(machine)` — the machine is stateless so freezing is safe and prevents accidental rule-set mutation.

### 2. Domain machines + `advanceX` (`src/lib/domain-engine/state-machines.ts`)
- Each `advanceX(tx, id, event, ctx?)`:
  1. Loads the entity inside `runInTx` (uses the supplied `tx`, or opens a fresh `db.$transaction` when `tx` is null/undefined — defensive).
  2. Throws `NotFoundError` (local class, `code='NOT_FOUND'`, `statusCode=404`) if the row is missing.
  3. Builds the full machine ctx as `{ tx, actorId, ...ctx, <entity fields> }`.
  4. `await machine.transition(current, event, fullCtx)` — guards + onEnter run here, inside the tx.
  5. If `result.changed`, persists the new `state` + lifecycle fields (`submittedAt`, `decidedAt`, `active`, `endDate`, `proofHash`, `signature`, `verifiedAt`, `winnerId`, `payoutReleased`, …) and appends the corresponding outbox event(s) via `eventBus.append(tx, ...)`.
  6. Returns the updated entity.
- **Guards** encode the required-field validations:
  - Application `accept` → `awardedSlots > 0` + `pricePerCycle > 0`
  - Partnership `resume` from `suspended` → `ctx.authorized === true`
  - Verification `verify` → `value` + `passed` (boolean) + `issuedBy`
  - Swap `effectuate` → `effectiveAt` present and in the past
  - Lottery `complete` → `winnerId` present
- **onEnter** is used for real side-effects that must commit atomically with the state change:
  - Verification `verify` → creates `VerificationResult` + upserts `VerificationBadge` (status=`verified`) on `[userId, category]`.
  - Meeting `verify` → writes a `MeetingAuditLog` row (`event='verified'`, detail=JSON of proof fields).
- **Events emitted** (all via `eventBus.append` inside the tx, so they commit atomically):
  - Application → `ApplicationSubmitted` / `ApplicationNegotiated` / `ApplicationAccepted` (with `partnershipId` if provided) / `ApplicationRejected` / `ApplicationCancelled` / `ApplicationExpired`
  - Partnership → `PartnershipActivated` / `PartnershipPaused` / `PartnershipSuspended` / `PartnershipTerminated` / `PartnershipRenewing` / `SubscriptionRenewed`
  - Verification → `VerificationAppointmentScheduled` / `VerificationCompleted` / `VerificationExpired`
  - Meeting → `MeetingVerified` / `MeetingFailed`
  - Swap → `SwapAccepted` / `SwapRejected` / `SwapEffective`
  - Lottery → `LotteryCompleted`
  - MonthlyCycle → `MonthlyPaymentCreated` / `MonthlyPaymentCompleted`
- **Machine ctx typing pattern:** the public `XxxTransitionCtx` is the caller-facing shape (entity-agnostic fields optional). For machines whose onEnter/guard need entity fields (VerificationRequest needs `requestId/userId/category`, Meeting needs `meetingId`), a `XxxMachineCtx = XxxTransitionCtx & { entity fields }` is exported and the transitions array + machine are typed with it. `advanceX` injects the entity fields from the loaded row.

### 3. Audit (`src/lib/audit.ts`)
- `auditLog(params)` writes an `AuditLog` row + N `AuditLogRelation` rows. `before`/`after` are JSON-stringified (strings stored verbatim). Accepts an optional `tx` to join the caller's transaction; otherwise opens its own.
- `withAudit(action, entityType, entityId, fn, opts?)` wraps a unit of work. `fn` receives `{ setBefore, setAfter }` helpers. On success → outcome=`success`; on throw → outcome=`failure` with the error message as `reason`, then re-throws. The audit write on failure is best-effort (never masks the original error).
- `listAuditLogs(filter, pagination)` is the admin read path — cursor-based, `take: limit+1` to detect `hasMore`, includes `relations`.

### 4. Notifications (`src/lib/notifications/`)
- **adapters.ts** defines the `NotificationChannelAdapter` interface (`send(payload) → { delivered, providerRef?, error? }`) and four noop adapters (`noopPushAdapter`, `noopEmailAdapter`, `noopSmsAdapter`, `noopWebhookAdapter`) + a `consoleLogAdapter` for dev.
- **index.ts** registers the noop adapters by default (and `consoleLogAdapter` in non-production). `registerChannelAdapter(name, adapter)` lets future agents swap in real FCM/SES/Twilio adapters without touching call sites.
- `notify(userId, { type, title, body, data?, channels? })`:
  1. Loads (or creates) `NotificationPreference` for the user.
  2. Computes enabled channels (`in_app` always on, then `push`/`email`/`sms`/`webhook` per prefs) unless `channels` is overridden.
  3. `in_app` rows are created directly in `delivered` state with `sentAt=now` (the bell-icon feed reads them).
  4. push/email/sms/webhook rows are created in `sent` state, handed to the registered adapter, then flipped to `delivered` (or `failed` on adapter error / missing adapter → delivered as pluggable default).
- `notifyMany(userIds, payload)` fans out concurrently, swallowing per-user failures.
- `markRead(notificationId, userId)` uses `updateMany` scoped to `userId` + `readAt=null` (idempotent).
- `listNotifications(userId, { unreadOnly?, channel?, pagination? })` defaults to the `in_app` feed, returns `{ items, nextCursor, hasMore, unreadCount }` (unreadCount always counts `in_app` unread for the bell badge).
- `setNotificationPreferences(userId, prefs)` upserts partial preferences.

---

## Integration contracts for downstream agents

- **State machines** — import `{ applicationMachine, advanceApplication, NotFoundError, InvalidTransitionError }` from `@/lib/domain-engine/state-machines`. API routes should call `advanceApplication(tx, id, event, ctx)` inside their own `db.$transaction` (or pass `null` to let the helper open one). On `InvalidTransitionError` → HTTP 409 with `{ code, message, machine, from, event }`. On `NotFoundError` → HTTP 404.
- **Audit** — call `auditLog({ actorId, action, entityType, entityId, before, after, tx, ... })` inside the same transaction as the mutation. Or wrap a unit of work in `withAudit(...)`.
- **Notifications** — call `notify(userId, { type, title, body, data })`. The P4 `events/handlers.ts` already dynamically imports `@/lib/notifications` and calls `notify(...)` for `DepositCompleted` etc. — that contract is now satisfied.
- **Adapter swap-in** — to use real push/email/sms/webhook, call `registerChannelAdapter('push', realFcmAdapter)` at app startup. No call-site changes needed.

## Lint / type status
- `bun run lint` → 0 errors, 0 warnings across all 5 new files.
- `npx tsc --noEmit` → 0 errors in any of the 5 new files (pre-existing TS errors in `events/handlers.ts` dynamic-imports of unbuilt sibling modules and `crypto.ts` require() are NOT introduced here).
- Dev server `✓ Compiled` cleanly after each file.
- Runtime sanity-checked via `bun -e`: all machines + advancers export correctly; `canTransition` / `transition` semantics verified (legal/guard-reject/illegal/frozen).
