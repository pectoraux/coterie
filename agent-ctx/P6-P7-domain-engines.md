# P6-P7 — Domain engines (subscription, rating, recommendation)

**Agent:** full-stack-developer (domain-engines)
**Task ID:** P6-P7
**Scope:** Subscription engine (partnership lifecycle + monthly billing saga), rating engine (subscriber + owner reputation), recommendation engine (modular weighted scorers + snapshot cache). Audit stub restoration.

---

## Artifacts (all server-only, no routes, no tests, no 'use client')

| File | Purpose |
|---|---|
| `src/lib/audit.ts` | **Restored** to full P5-P9 API (`auditLog` with optional `tx` + `withAudit` + `listAuditLogs`) after accidentally overwriting with a minimal stub. |
| `src/lib/domain-engine/subscription-engine.ts` | `subscriptionEngine` singleton — `createSchedule` / `activatePartnership` / `processCycle` / `renew` / `terminate` / `applyMonthlyPayout` / `upgrade` / `downgrade` / `getSchedule` + compat shims `createFirstCycle` / `createNextCycle` / `getMonthlyAverage` for the P4 events-handlers resolver. Typed errors `SubscriptionError`, `InsufficientFundsForRenewalError`. |
| `src/lib/domain-engine/rating-engine.ts` | `subscriberRatingEngine` + `ownerRatingEngine` singletons + `ratingEngine` facade (`getReputation` / `computeMonthlyPayoutPercent` / `affectAcceptanceProbability` / `setWeights` / `getMonthlyAverage` compat shim). Typed error `RatingEngineError`. |
| `src/lib/domain-engine/recommendation-engine.ts` | `RecommendationScorer` interface + `ScoreContext` + 9 concrete scorers (Proximity / Verification / Rating / SharedInterest / ResponseRate / Activity / PartnershipSuccess / MeetingFrequency / LotteryParticipation) + `WeightedRecommendationEngine` + `recommendationEngine` facade singleton with `registerScorer` / `replaceEngine`. Per-user `RecommendationSnapshot` cache (5-min TTL). |

---

## Design decisions

### 1. Subscription engine — atomicity model
- The `walletService` methods (`transfer`, `lockFunds`, `releaseFunds`) each open their **own** `db.$transaction` internally and cannot be nested. Therefore `processCycle` is structured as a **multi-step saga**:
  1. **Atomic invoice transition** — `db.$transaction`: mark cycle `invoiced` + emit `MonthlyPaymentCreated`.
  2. **Wallet operations** — each idempotent via derived keys (`sub:{cycleId}:transfer`, `sub:{cycleId}:fee`):
     - `transfer(holder → owner, gross)` — full gross moves to owner's free balance.
     - `transfer(owner → treasury, platformFee)` — platform fee extracted to a lazily-created treasury user (`treasury_system` / `treasury@coterie.app`).
     - `lockFunds(owner, upkeep, 'upkeep', cycleId)` — upkeep locked pending rating (released by `applyMonthlyPayout`).
     - `lockFunds(owner, reserve, 'reserve', cycleId)` + `lockFunds(owner, escrow, 'escrow', cycleId)`.
  3. **Atomic completion transition** — `db.$transaction`: mark cycle `paid` + `processedAt` + `paymentIntentId` + emit `MonthlyPaymentCompleted`.
- **Failure path** — on `InsufficientFundsError`: atomic `db.$transaction` marks cycle `failed`, partnership `suspended`/`active=false`, emits `MonthlyPaymentFailed` + `PartnershipSuspended`, writes audit (outcome=failure). Re-throws as `SubscriptionError(code=CYCLE_INSUFFICIENT_FUNDS)`.
- **Retry safety** — wallet ops use derived idempotency keys; a re-invocation of `processCycle` on an already-`invoiced` cycle replays the idempotent wallet ops (cached results returned) and then marks `paid`. Already-`paid`/`completed` cycles are a no-op.

### 2. activatePartnership — saga entry point
- **Step 1 (atomic)**: idempotency check (partnership already exists for application → return it), advance Application → `accepted`, create Partnership `pending_activation` → `active`, increment `profile.activePartners`, call `createSchedule` (generates all MonthlyCycle + PaymentSchedule rows + emits `MonthlyCycleCreated` per cycle), emit `PartnershipActivated`, write audit (with `tx`).
- **Step 2 (post-commit)**: `processCycle(firstCycleId)`. If it fails (e.g. insufficient funds), the error is **captured** (not re-thrown) — the partnership still exists. The method re-fetches the current partnership + cycle state and returns `{ partnership, firstCycle, cycleError }` so the caller can inspect whether cycle #1 succeeded.
- **`tx?` parameter**: if supplied, Step 1 joins the caller's transaction; Step 2 is **skipped** (wallet-service needs the cycle row committed & visible). Callers passing `tx` must invoke `processCycle` themselves after commit.

### 3. Revenue distribution
- Per-cycle gross:
  - **monthly** → `pricePerCycle * slots` (pricePerCycle on Partnership is the per-slot monthly price).
  - **yearly** → `(profile.yearlyPrice * slots) / 12` (reads `yearlyPrice` from the Profile).
- Split via `AppConfig` percentages: `platformFeePct` (default 10), `upkeepPct` (60), `reservePct` (15), `escrowPct` (15). Stored on each `MonthlyCycle` row.
- Cycles generated: yearly → 12; monthly → `monthsBetween(startDate, endDate)` (≥1).

### 4. applyMonthlyPayout — rating-based upkeep release
- Uses `cycle.ratingAverage` (set by the `MeetingVerified` handler) + `AppConfig.ratingPayoutMap` (1⭐→40% … 5⭐→80%) with **linear interpolation** for fractional ratings (4.5 → 75%).
- `releaseAmount = upkeepAmount * payoutPct / 100`.
- `walletService.releaseFunds(owner, releaseAmount, 'upkeep', cycleId)` moves locked → free (emits `FundsReleased`).
- Updates `cycle.payoutReleased` / `payoutLocked`.
- **Note on `creditUpkeep`**: the task spec mentions `walletService.creditUpkeep` for crediting upkeep. `creditUpkeep` mints new tokens (no debit) — unbalanced for this flow. We use `lockFunds` (processCycle) + `releaseFunds` (applyMonthlyPayout) instead, which is balanced. `creditUpkeep` is reserved for platform-held payouts in other flows. Documented inline.

### 5. Rating engine — weighted scoring
- `subscriberRatingEngine.submit({ partnershipId, raterId, scores: {politeness, honesty, reliability, commitments}, comment? })`:
  - Resolves ratee: rater must be the partnership owner; ratee = holder (subscriber). Throws `RatingEngineError(FORBIDDEN_RATER)` otherwise.
  - Loads `RatingConfig` subscriber weights, computes weighted average, clamps 0..5, rounds to 2dp.
  - Writes `Rating` row (role='subscriber', month=YYYY-MM), idempotent on `idempotencyKey` (unique constraint).
  - Emits `RatingSubmitted`, writes audit (with `tx`).
- `ownerRatingEngine.submit(...)` — mirror for owner dimensions (authenticity/communication/appointments/matching), rater = holder, ratee = owner.
- `getReputation(userId, role)` — recomputes average + count + per-dimension averages from the Rating table (no denormalized reputation field on User); trend = last-3 vs previous-3 averages.
- `computeMonthlyPayoutPercent(ratingAverage)` — reads `AppConfig.ratingPayoutMap`, linear interpolation.
- `affectAcceptanceProbability(applicantId)` — maps subscriber reputation 1⭐→0.4 … 5⭐→1.0 (no ratings → 1.0 neutral).
- `setWeights(config)` — admin upserts `RatingConfig`, emits `ConfigUpdated`.
- **Compat shim**: `ratingEngine.getMonthlyAverage(rateeId, role, month)` — the P4 `MeetingVerified` handler dynamically imports `@/lib/domain-engine/rating-engine` and probes for `ratingEngine.getMonthlyAverage`. Exposed on the `ratingEngine` facade.

### 6. Recommendation engine — modular & replaceable
- **`RecommendationScorer` interface** — `{ name, weight, score(ctx): number, reasons(ctx): string[] }`. Each scorer returns 0..100 + human-readable reason strings.
- **9 concrete scorers** (each its own exported class):
  - `ProximityScorer` (haversine; 0km→100, 12.5km→0)
  - `VerificationScorer` (verified badges / 6 * 100)
  - `RatingScorer` (owner reputation avg / 5 * 100; neutral 50 when no ratings)
  - `SharedInterestScorer` (shared interests * 22, capped 100)
  - `ResponseRateScorer` (profile.responseRate * 100)
  - `ActivityScorer` (lastLoginAt recency + profile age bonus)
  - `PartnershipSuccessScorer` (completed/total ratio + volume signal)
  - `MeetingFrequencyScorer` (verified meetings per active partnership * 15)
  - `LotteryParticipationScorer` (lottery tickets * 12)
- **`WeightedRecommendationEngine`** — blends scorers via `AppConfig.recWeights` JSON (refreshed every 60s). Weights configurable per-scorer-name. `score(ctx)` returns weighted-sum normalized to 0..100 + top-4 reasons (only from scorers scoring ≥50).
- **`recommend(userId, { filter?, limit?, offset? })`** — checks `RecommendationSnapshot` (5-min TTL); on miss/stale, loads candidates (active profiles ≠ mine), enriches `ScoreContext` (verifications, ratings, partnership history, meeting frequency, lottery participation), scores, sorts desc, paginates. Saves snapshot.
- **`recomputeSnapshot(userId)`** — forces recompute.
- **`registerScorer(scorer)` / `replaceEngine(engine)`** — on the facade singleton, so an ML model can replace the engine without touching callers.

### 7. Audit restoration
- The task said "IF `@/lib/audit` doesn't exist yet, create a minimal stub". It DID exist (created by P5-P9 with `auditLog` + `withAudit` + `listAuditLogs` + optional `tx`). I accidentally overwrote it with the minimal stub, then **restored** the full P5-P9 API (reconstructed from the P5-P9 agent-ctx worklog) and updated all engine `auditLog` calls inside transactions to pass `tx: t` for transactional auditing.

---

## Integration contracts for downstream agents

- **Subscription engine** — `import { subscriptionEngine, SubscriptionError, InsufficientFundsForRenewalError } from '@/lib/domain-engine/subscription-engine'`. API routes accept applications by calling `subscriptionEngine.activatePartnership(applicationId, actorId)`. Monthly cron calls `subscriptionEngine.processCycle(cycleId)` for scheduled cycles due. Meeting-verified handler calls `subscriptionEngine.applyMonthlyPayout(cycleId)`.
- **Compat shims** — `subscriptionEngine.createFirstCycle(tx, partnership)` + `createNextCycle(tx, partnershipId)` + `getMonthlyAverage(rateeId, role, month)` are exposed for the P4 `events/handlers.ts` dynamic-import resolver. The handler now resolves to the real engine instead of its local stub.
- **Rating engine** — `import { subscriberRatingEngine, ownerRatingEngine, ratingEngine } from '@/lib/domain-engine/rating-engine'`. The `ratingEngine` facade is what the P4 `MeetingVerified` handler resolves.
- **Recommendation engine** — `import { recommendationEngine, WeightedRecommendationEngine, type RecommendationScorer, type ScoreContext } from '@/lib/domain-engine/recommendation-engine'`. The `/api/discovery` route can be refactored to call `recommendationEngine.recommend(userId, { limit, offset })` instead of its inline scoring.
- **Treasury user** — `subscriptionEngine` lazily creates a treasury user (`id='treasury_system'`, `email='treasury@coterie.app'`, `handle='treasury'`, `role=ADMIN`) the first time a cycle is processed. Platform fees are transferred there.

---

## Lint / type status
- `bun run lint` → **0 errors, 0 warnings** across all touched files.
- `npx tsc --noEmit` → 0 errors in any `src/lib/domain-engine/*` or `src/lib/audit.ts` file. (Pre-existing TS errors in `prisma/seed.ts` and `examples/websocket/` are NOT introduced here.)
- Dev server `✓ Compiled` cleanly after each edit; no new runtime errors in `dev.log`.
