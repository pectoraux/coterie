# Task A6-A7 — Transaction Integrity Audit + Data Consistency Checks

**Agent:** full-stack-developer (transaction-integrity + data-consistency)
**Date:** 2026-07-19
**Status:** ✅ Complete

## What was built

### Part 1 — Transaction Integrity Audit (A6)

| File | Purpose |
| --- | --- |
| `docs/TRANSACTION-INTEGRITY.md` | Comprehensive audit document covering 8 financial workflows (Deposit, Withdrawal, Subscription Payment, Payout, Lottery, Swap, Refund, Webhook Processing). Each has a step-by-step table (Idempotent? / Rollback? / Audited? / Reconciled?). Plus 7 architecture invariants, reconciliation section, 9-point failure-recovery matrix, 6 findings/recommendations. |
| `tests/transaction-integrity.test.ts` | 7 tests: deposit idempotent, withdraw idempotent, deposit failure rolls back (custom FailingPaymentProvider), transfer atomic, webhook idempotent, ledger entries immutable, ledger balances reconcile. |

### Part 2 — Data Consistency Checks (A7)

| File | Purpose |
| --- | --- |
| `src/lib/integrity/checks.ts` | 10 integrity checks (WalletBalanceCheck, OrphanPartnershipCheck, InvalidSubscriptionCheck, MissingLedgerEntryCheck, DuplicatePaymentCheck, InvalidRatingCheck, ExpiredVerificationCheck, IncompleteMeetingCheck, OutboxStuckCheck, SessionGhostCheck). Each implements `IntegrityCheck` interface. Exports `runAllChecks()`, `runCheck(name)`, `listChecks()`. All read-only (SELECT only). |
| `src/app/api/admin/integrity/route.ts` | Admin API: `GET /api/admin/integrity` runs all checks; `?check=wallet_balance` runs one. Admin-only (`admin.audit.view` permission). Returns summary + full results with severity. |
| `src/lib/workers/jobs/integrity-worker.ts` | Daily integrity sweep worker (job type `integrity.run`). Writes AuditLog heartbeat always; creates admin Notifications on failures. |
| `tests/integrity.test.ts` | 4 tests: wallet balance matches ledger (passes on clean data), orphan partnership detected, expired verification detected, runAllChecks returns all 10 checks. |

## Verification

| Check | Result |
| --- | --- |
| `bun run lint` | ✅ 0 errors, 2 pre-existing warnings (unrelated) |
| `npx vitest run` | ✅ **92 tests passed** (81 baseline + 7 transaction-integrity + 4 integrity), 8 test files, 54s |

## Files edited (not created)
- `src/lib/workers/registry.ts` — added `./jobs/integrity-worker` to JOB_MODULES
- `src/lib/workers/runner.ts` — added integrity-worker to loadHandlers + `integrity-sweep` cron (24h)

## Key design decisions

1. **Reserve ledger entries are memo entries** — excluded from the net sum in WalletBalanceCheck (`sum(credits) - sum(debits where refType != 'reserve') == wallet.balance + wallet.lockedBalance`). Documented inline.

2. **`balanceAfter` running-balance invariant** — WalletBalanceCheck also verifies the most recent LedgerEntry.balanceAfter equals Wallet.balance (catches direct DB manipulation).

3. **FailingPaymentProvider** — custom provider registered via `registerPaymentProvider()` + `process.env.PAYMENT_PROVIDER='failing-mock'` for the deposit-failure test. beforeEach/afterEach save+restore env+cache.

4. **All integrity checks are read-only** — safe to run on live production DB at any time.

5. **Worker notification filtering** — `highSeverityOnly` payload flag for separate high-severity alerting channels.
