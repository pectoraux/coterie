# PaySwap Certification Suite

This document is the **canonical certification matrix** for the Coterie ↔ PaySwap
integration. Every scenario listed here MUST pass before a PaySwap environment
(sandbox or production) is allowed to handle real customer money. The
automated test suite lives at `tests/payswap-certification.test.ts` and runs
in CI against the `payswap-mock` provider; the same scenarios are then
executed manually against the PaySwap sandbox (staging) and re-verified
during the production go-live rehearsal.

## Scope

The certification covers the end-to-end contract between Coterie and PaySwap:

1. **Wallet lifecycle** — provisioning a PaySwap wallet at signup, syncing the
   balance to the local ledger, keeping the two in lock-step.
2. **Money movement** — deposits (card + mobile money), withdrawals, internal
   transfers. Each flow is intent-based, idempotent, and event-driven (the
   local ledger is the source of truth for *intent*; PaySwap is the source of
   truth for *execution*).
3. **Webhook reliability** — signature verification, replay protection,
   idempotent dispatch, failure rollback.
4. **Reconciliation** — drift detection between the app ledger and PaySwap's
   canonical balance, with admin alerting on mismatch.

## Boundary

Coterie **NEVER** mints or burns twin tokens, signs blockchain transactions,
or touches private keys. PaySwap owns all of that. The app:

- Creates payment intents (`POST /v1/payments`) and withdrawal requests
  (`POST /v1/withdrawals`) via the PaySwap REST API.
- Receives execution confirmations via signed webhooks at
  `POST /api/webhooks/payswap`.
- Reconciles its local ledger against PaySwap's balance read API
  (`GET /v1/wallets/{id}/balance`).

The `mintTokens` and `burnTokens` methods on the `PaymentProvider` interface
throw `UnsupportedOperationError` for every PaySwap-family provider
(`payswap`, `payswap-sandbox`, `payswap-mock`). This is enforced even in the
mock to keep the boundary tight in dev.

## Test environments

| Layer              | Provider         | Network | When                                   |
| ------------------ | ---------------- | ------- | -------------------------------------- |
| Unit / integration | `payswap-mock`   | none    | CI on every push (`tests/payswap-certification.test.ts`) |
| Staging            | `payswap-sandbox`| real    | Manual suite before every production deploy |
| Production         | `payswap`        | real    | Go-live rehearsal + post-deploy smoke  |

The mock provider simulates the webhook delay (500ms `setTimeout`), the
signing scheme (`HMAC-SHA256(timestamp + rawBody, secret)`), and the
freshness window (5 min). The same `parseWebhook` + `handleEvent` code path
runs against all three layers — only the provider instance differs.

---

## Scenario 1 — Wallet creation

**Goal**: verify that signing up a new user provisions a PaySwap wallet, stores
the `providerWalletId` on the local `Wallet` row, and syncs the balance to
`0.00`.

### Steps

1. Sign up a new user (or call `walletService.ensureWallet(userId, 'tUSD')`
   directly with `PAYMENT_PROVIDER=payswap-mock`).
2. Wait for the `WalletCreated` outbox event to be emitted.

### Expected results

- A `Wallet` row exists for `(userId, currency='tUSD')`.
- `Wallet.providerWalletId` starts with `psw_` (PaySwap wallet id prefix).
- `Wallet.providerAddress` is a non-empty string (Stellar-style `G...` address).
- `Wallet.balance === 0` and `Wallet.lockedBalance === 0`.
- An `OutboxEvent` of type `WalletCreated` was emitted with `aggregateId = wallet.id`.
- A second call to `ensureWallet` for the same user returns the SAME wallet row
  (idempotent provisioning — no duplicate PaySwap wallets).

### Automated test

`tests/payswap-certification.test.ts` →
`wallet creation: signup generates PaySwap wallet with zero balance`.

---

## Scenario 2 — Deposit (card)

**Goal**: verify that a card deposit creates a PaySwap payment intent, the
`payment.completed` webhook credits the wallet, a `LedgerEntry` is written,
and the balance updates atomically.

### Steps

1. Ensure the wallet is provisioned (scenario 1).
2. Create a deposit PaymentIntent in `transferring` state with a known
   `providerChargeId` (simulating the PaySwap intent id returned by
   `createPaymentIntent`).
3. Dispatch a `payment.completed` webhook with `data.intentId =
   <providerChargeId>` and `data.txHash = '0x...'`.
4. Verify the wallet + ledger + intent state.

### Expected results

- `PaymentIntent.status === 'finalized'`.
- `DepositIntent.status === 'confirmed'` and `tokensMinted === amount`.
- `Wallet.balance === amount` (was 0 before).
- A `LedgerEntry` row exists with `entryType='credit'`, `refType='deposit'`,
  `amount=amount`, `balanceAfter=amount`, `intentId=intent.id`.
- A `WalletTransaction` row exists with `type='deposit'`,
  `status='completed'`, `blockchainHash=txHash`.
- An `OutboxEvent` of type `DepositCompleted` was emitted with
  `payload.source='payswap_webhook'`.
- A `Notification` row was created for the user
  (`type='deposit_completed'`).

### Automated test

`tests/payswap-certification.test.ts` →
`deposit (mock): creates intent, processes webhook, credits wallet`.

---

## Scenario 3 — Deposit (mobile money, MTN)

**Goal**: verify that a mobile-money deposit routed through MTN follows the
same intent → webhook → credit flow, with the `mobileMoneyProvider` metadata
preserved on the intent.

### Steps

1. Ensure the wallet is provisioned.
2. Create a deposit PaymentIntent with `fiatMethod='momo'` and metadata
   `{ mobileMoneyProvider: 'MTN' }`, in `transferring` state with a known
   `providerChargeId`.
3. Dispatch a `payment.completed` webhook with `data.intentId =
   <providerChargeId>`.
4. Verify the wallet + ledger + intent metadata.

### Expected results

- All the same assertions as scenario 2.
- `PaymentIntent.metadata` parses to an object containing
  `mobileMoneyProvider: 'MTN'`.
- `DepositIntent.fiatMethod === 'momo'`.

### Automated test

`tests/payswap-certification.test.ts` →
`deposit (mobile money, MTN): webhook credits wallet + preserves provider metadata`.

---

## Scenario 4 — Withdrawal

**Goal**: verify that a withdrawal reserves funds (free → locked), the
`withdrawal.completed` webhook debits the locked balance, and the ledger
reflects the payout.

### Steps

1. Fund the wallet with a deposit (scenario 2).
2. Create a withdrawal PaymentIntent in `transferring` state with a known
   `providerPayoutId`, and reserve `amount` (free → locked).
3. Dispatch a `withdrawal.completed` webhook with `data.withdrawalId =
   <providerPayoutId>`.
4. Verify the wallet + ledger + intent state.

### Expected results

- `PaymentIntent.status === 'finalized'`.
- `WithdrawalIntent.status === 'confirmed'` and `tokensBurned === amount`.
- `Wallet.lockedBalance === 0` (the reserved amount was debited out).
- `Wallet.balance === <initial> - amount` (unchanged by the webhook — the
  reserve step already moved it to locked).
- A `LedgerEntry` row exists with `entryType='debit'`,
  `refType='withdrawal'`, `amount=amount`.
- A `WalletTransaction` row exists with `type='withdraw'`,
  `status='completed'`.
- An `OutboxEvent` of type `WithdrawalCompleted` was emitted.

### Automated test

`tests/payswap-certification.test.ts` →
`withdrawal (mock): debits wallet, processes webhook`.

---

## Scenario 5 — Transfer (internal)

**Goal**: verify that an internal transfer between two Coterie wallets moves
funds atomically through PaySwap, with both ledgers updated and a
`transfer.completed` webhook confirming the transfer.

### Steps

1. Fund wallet A with a deposit.
2. Call `walletService.transfer(userA, userB, amount, 'tUSD', 'subscription', key)`.
3. Dispatch a `transfer.completed` webhook with `data.transferId =
   <providerTransferId>`.
4. Verify both wallets + ledgers + intent state.

### Expected results

- `WalletA.balance === <initial> - amount`.
- `WalletB.balance === amount`.
- A `LedgerEntry` debit on wallet A (`refType='transfer'`).
- A `LedgerEntry` credit on wallet B (`refType='transfer'`).
- `TransferIntent.status === 'confirmed'` after the webhook.
- An `OutboxEvent` of type `TransferCompleted` was emitted.

### Automated test

`tests/payswap-certification.test.ts` →
`transfer (mock): moves funds between wallets`.

---

## Scenario 6 — Failure: duplicate webhook (idempotency)

**Goal**: verify that sending the same webhook event twice does NOT double-
credit the wallet or double-write the ledger.

### Steps

1. Set up a deposit intent in `transferring` state (scenario 2 setup).
2. Dispatch `payment.completed` webhook with `id='evt_dup_1'`.
3. Dispatch the SAME webhook again (identical `id`, `rawBody`, headers).
4. Verify the wallet + ledger + webhook event count.

### Expected results

- First dispatch: `processWebhook` returns `{ processed: true, eventId: <id> }`.
- Second dispatch: returns `{ processed: true, eventId: <same id> }` (no new
  row — deduped on `externalId`).
- `WebhookEvent` table has exactly ONE row with `externalId='evt_dup_1'`.
- `Wallet.balance === amount` (NOT `2 * amount`).
- `LedgerEntry` table has exactly ONE credit row for the deposit.
- The handler-level idempotency check (`deposit.status === 'confirmed'`
  early-return) also passes — even if the `WebhookEvent` row was somehow
  lost, the handler is a no-op.

### Automated test

`tests/payswap-certification.test.ts` →
`duplicate webhook: processed once (idempotent)`.

---

## Scenario 7 — Failure: timeout

**Goal**: verify that a PaySwap API timeout is retried with exponential
backoff and either eventually succeeds or fails gracefully without leaving
the intent in a stuck state.

### Steps (manual, against sandbox)

1. Configure the PaySwap sandbox client with a deliberately low
   `timeoutMs=100` (so even a healthy sandbox response triggers a timeout).
2. Initiate a deposit via `walletService.deposit`.
3. Observe the retry behaviour in the logs.
4. Restore `timeoutMs=30000` and re-initiate.

### Expected results

- The client retries up to `maxAttempts=3` (default) with exponential
  backoff (1s / 2s / 4s + up to 250ms jitter).
- Each attempt logs `[PaySwap] POST /v1/payments timeout — retrying (attempt N/3)`.
- If all 3 attempts time out, a `PaySwapTimeoutError` is thrown.
- The `PaymentIntent` is marked `failed` with `failureReason` containing the
  timeout message.
- The `IdempotencyKey` is marked `failed` so a retry by the same client
  re-claims it (does NOT conflict).
- No wallet balance change occurred (no credit was applied).
- On a successful retry (after restoring `timeoutMs`), the intent transitions
  to `transferring` and awaits the webhook normally.

### Automated test

The full timeout/retry path is exercised in `payswap-mock` indirectly via
the random 20–60ms delay on every mock call. A dedicated unit test for the
retry counter is out of scope for the certification suite (covered by the
PaySwap client unit tests).

---

## Scenario 8 — Failure: payment reversal

**Goal**: verify that a `payment.failed` webhook rolls back any reserved
state and notifies the user, WITHOUT crediting the wallet.

### Steps

1. Set up a deposit intent in `transferring` state (scenario 2 setup).
2. Dispatch a `payment.failed` webhook with `data.intentId =
   <providerChargeId>` and `data.failureReason='Card declined'`.
3. Verify the intent + wallet + notification state.

### Expected results

- `PaymentIntent.status === 'failed'` and `failureReason === 'Card declined'`.
- `DepositIntent.status === 'failed'`.
- `Wallet.balance === 0` (no credit was applied — deposits never credit
  until the `payment.completed` webhook).
- An `OutboxEvent` of type `DepositFailed` was emitted with
  `payload.reason='Card declined'`.
- A `Notification` row was created for the user
  (`type='deposit_failed'`, body mentions the failure reason).
- A second `payment.failed` webhook for the same intent is a no-op
  (idempotent on `deposit.status === 'failed'`).

### Automated test

`tests/payswap-certification.test.ts` →
`payment failure: ledger rolled back`.

For withdrawals, the analogous `withdrawal.failed` webhook rolls back the
reserved funds (locked → free) and is verified in
`withdrawal failure (mock): reserved funds released`.

---

## Scenario 9 — Failure: insufficient balance

**Goal**: verify that a withdrawal request for more than the free balance is
rejected with `InsufficientFundsError` BEFORE any PaySwap API call.

### Steps

1. Ensure the wallet has a known balance (e.g. 100 tUSD).
2. Call `walletService.withdraw(userId, 10_000, 'tUSD', 'momo', key)`.
3. Verify the error + wallet state.

### Expected results

- `InsufficientFundsError` is thrown with `code='INSUFFICIENT_FUNDS'`,
  `statusCode=422`.
- `error.details` contains `{ available: 100, locked: 0, requested: 10_000 }`.
- `Wallet.balance === 100` (unchanged — no reservation happened).
- No `PaymentIntent` row was created (the validation happens before the
  intent is written).
- No PaySwap API call was made (the withdrawal never reached the provider).

### Automated test

`tests/payswap-certification.test.ts` →
`insufficient balance: rejected`.

---

## Scenario 10 — Failure: network failure (PaySwap unreachable)

**Goal**: verify that when PaySwap is unreachable, the app falls back to the
mock provider, the payment intent stays in `reserved` state, and is
processed when PaySwap recovers.

### Steps (manual, against staging)

1. Point `PAYSWAP_API_URL` at a non-routable address
   (e.g. `https://10.255.255.1`).
2. Set `PAYMENT_PROVIDER=payswap` (the registry will fail to register and
   fall back to `mock` with a warning).
3. Initiate a deposit. Observe it succeeds via the mock.
4. Restore `PAYSWAP_API_URL` to the sandbox URL.
5. Call `resetProviderCache()` and re-initiate.

### Expected results

- On boot, the registry logs:
  `[payment] PaySwap env vars missing (PAYSWAP_API_KEY / PAYSWAP_API_URL) — skipping payswap + payswap-sandbox registration. payswap-mock + mock remain available.`
  (or a similar warning if env is set but unreachable).
- `getPaymentProvider('payswap')` returns the `mock` provider instead of
  throwing (graceful fallback).
- The deposit succeeds via the mock — `Wallet.balance` increases.
- The `PaymentIntent.metadata` does NOT contain `provider: 'payswap'`
  (it contains `provider: 'mock'` or is absent).
- After restoring the URL + `resetProviderCache()`, the next deposit goes
  through the real PaySwap flow (`metadata.provider === 'payswap'`).

### Automated test

The graceful-fallback logic is verified implicitly by the certification
suite — every test runs against `payswap-mock` (which is the fallback when
`payswap` is requested but env is missing). The explicit "PaySwap
unreachable" path is covered by the registry unit tests.

---

## Scenario 11 — Failure: invalid webhook signature

**Goal**: verify that a webhook with a wrong signature is rejected with
HTTP 401 and does NOT create a `WebhookEvent` row.

### Steps

1. Construct a valid `payment.completed` webhook envelope.
2. Sign it with the WRONG secret (or tamper with the body after signing).
3. Call `parseWebhook(rawBody, headers)`.
4. Verify the result.

### Expected results

- `parseWebhook` returns `{ verified: false, error: 'Signature verification
  failed (missing secret, missing header, or digest mismatch).' }`.
- No `WebhookEvent` row is created (the route handler returns 401 before
  reaching the dispatcher).
- The wallet + ledger are unchanged.

### Automated test

`tests/payswap-certification.test.ts` →
`invalid webhook signature: rejected`.

---

## Scenario 12 — Failure: expired webhook (replay protection)

**Goal**: verify that a webhook whose `X-PaySwap-Timestamp` header is more
than 5 minutes old is rejected as a probable replay.

### Steps

1. Construct a valid `payment.completed` webhook envelope.
2. Sign it correctly, but with a `timestamp = now - 10 minutes` (600s old).
3. Call `parseWebhook(rawBody, headers)`.
4. Verify the result.

### Expected results

- `parseWebhook` returns `{ verified: false, error: 'Webhook timestamp is
  600s old (exceeds the 300s freshness window).' }`.
- No `WebhookEvent` row is created.
- The wallet + ledger are unchanged.

### Automated test

`tests/payswap-certification.test.ts` →
`expired webhook: rejected (replay protection)`.

---

## Scenario 13 — Reconciliation (matched)

**Goal**: verify that when the app ledger and PaySwap balance agree, the
reconciliation job marks the snapshot `matched` and stores a `BalanceSnapshot`.

### Steps

1. Provision a wallet linked to PaySwap (provider wallet id set).
2. Set the wallet balance to a known value (e.g. 500 tUSD).
3. Mock `paySwapWalletProvider.getPaySwapBalance(walletId)` to return
   `{ balance: 500, lockedBalance: 0 }`.
4. Call `reconcileWallet(walletId, { trigger: 'manual' })`.
5. Verify the job + snapshot.

### Expected results

- `ReconcileResult.status === 'matched'`.
- `ReconcileResult.appBalance === 500`.
- `ReconcileResult.providerBalance === 500`.
- `ReconcileResult.difference === 0`.
- A `ReconciliationJob` row exists with `status='matched'`,
  `appBalance=500`, `providerBalance=500`, `difference=0`.
- A `BalanceSnapshot` row exists with `status='matched'`.
- `Wallet.lastSyncedAt` was updated to `now`.
- NO admin `Notification` was created (only mismatches alert).

### Automated test

`tests/payswap-certification.test.ts` →
`reconciliation: matched when balances agree`.

---

## Scenario 14 — Reconciliation mismatch

**Goal**: verify that when the app ledger and PaySwap balance disagree, the
reconciliation job marks the snapshot `mismatched`, creates an admin
notification, and writes an audit log.

### Steps

1. Provision a wallet linked to PaySwap.
2. Set the wallet balance to 500 tUSD.
3. Mock `paySwapWalletProvider.getPaySwapBalance(walletId)` to return
   `{ balance: 400, lockedBalance: 0 }` (a 100 tUSD shortfall).
4. Call `reconcileWallet(walletId, { trigger: 'manual' })`.
5. Verify the job + snapshot + notification + audit log.

### Expected results

- `ReconcileResult.status === 'mismatched'`.
- `ReconcileResult.difference === 100`.
- A `ReconciliationJob` row exists with `status='mismatched'`,
  `difference=100`.
- A `BalanceSnapshot` row exists with `status='mismatched'`,
  `difference=100`.
- A `Notification` row was created for every admin (role `ADMIN`,
  `SUPER_ADMIN`, `FINANCE`) with `type='reconciliation_mismatch'`,
  body mentioning the wallet id + difference.
- An `AuditLog` row was written with
  `action='wallet.reconciliation.mismatch'`, `outcome='failure'`.
- `Wallet.lastSyncedAt` was updated (the snapshot was still stored).

### Automated test

`tests/payswap-certification.test.ts` →
`reconciliation: mismatch detected + admin notified`.

---

## Running the certification suite

### Automated (CI, every push)

```bash
npx vitest run tests/payswap-certification.test.ts
```

The suite uses `payswap-mock` (no network), sets `PAYSWAP_WEBHOOK_SECRET`
in a `beforeAll`, and mocks `paySwapWalletProvider.getPaySwapBalance` for
the reconciliation scenarios. It runs in < 30s alongside the rest of the
test suite.

### Manual (staging, before every production deploy)

1. Deploy to staging (`https://staging.coterie.app`).
2. Configure the PaySwap sandbox webhook endpoint to point at staging.
3. For each scenario, execute the steps using the real PaySwap sandbox
   dashboard (create a payment intent, trigger a webhook, observe the
   app's response).
4. Cross-check the expected results against the staging database +
   PaySwap sandbox dashboard.
5. Record the results in the release ticket.

### Production go-live rehearsal

Run the full manual suite against production with a small set of test
accounts (≤ 10 tUSD per operation). The production suite is identical to
the staging suite except for the `PAYSWAP_ENVIRONMENT=production` env var.
The rehearsal MUST happen at least 24 hours before the public launch.

---

## Sign-off

A PaySwap environment is certified for production traffic when:

- [ ] All 14 scenarios pass on the automated suite (`payswap-mock`).
- [ ] All 14 scenarios pass on the manual suite (staging, PaySwap sandbox).
- [ ] The reconciliation job has run clean (no `mismatched` rows) for 24
      hours on staging.
- [ ] The webhook endpoint has received + processed ≥ 100 events without
      a single signature failure (excluding intentional invalid-signature
      tests).
- [ ] The on-call engineer has been briefed on the rollback runbook
      (`docs/DISASTER-RECOVERY.md`).
- [ ] The PaySwap integration lead has signed off in the release ticket.

The certification is valid for 90 days; it must be re-run if the PaySwap
API contract changes, the signing scheme is rotated, or a major version
bump of the PaySwap client is released.

---

## See also

- [`tests/payswap-certification.test.ts`](../tests/payswap-certification.test.ts)
  — automated test suite.
- [`src/infrastructure/payments/payswap/`](../src/infrastructure/payments/payswap/)
  — PaySwap SDK (client, webhooks, wallets, payments, transfers, auth).
- [`src/lib/payment/providers/payswap/`](../src/lib/payment/providers/payswap/)
  — provider adapter + wallet provider facade.
- [`src/lib/payment/webhooks.ts`](../src/lib/payment/webhooks.ts) — generic
  webhook processor (mock provider path).
- [`src/lib/payment/reconciliation.ts`](../src/lib/payment/reconciliation.ts)
  — reconciliation service.
- [`docs/PAYSWAP_BOUNDARY_AUDIT.md`](./PAYSWAP_BOUNDARY_AUDIT.md) — boundary
  audit (no-mint / no-burn enforcement).
- [`environments/`](../environments/) — environment matrix + per-env
  deployment guides.
