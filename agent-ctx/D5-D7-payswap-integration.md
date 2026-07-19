# Task D5-D7 — PaySwap provider, webhook infrastructure, wallet reconciliation

**Agent:** full-stack-developer
**Date:** 2026-07-19
**Status:** ✅ Complete

## What was built

### 1. PaySwap provider (`src/lib/payment/providers/payswap/`)

| File | Purpose |
| --- | --- |
| `errors.ts` | `PaySwapApiError` (statusCode/code/details/requestId), `PaySwapNotConfiguredError` |
| `client.ts` | `PaySwapClient` — low-level REST client (fetch, 30s timeout, 3-attempt exp backoff on 5xx/429/network, structured logging). 11 methods covering wallets / deposits / withdrawals / transfers / transactions / payment sessions. `createPaySwapClient()` + `isPaySwapConfigured()` |
| `webhook-handler.ts` | `verifySignature` (HMAC-SHA256 + timingSafeEqual), `parseWebhook`, `handleWebhookEvent` dispatcher → 8 typed idempotent handlers (deposit.completed/failed, withdrawal.completed/failed, transfer.completed, wallet.balance_updated, payout.*) |
| `provider.ts` | `PaySwapPaymentProvider implements PaymentProvider`. **mintTokens/burnTokens THROW `UnsupportedOperationError`** — PaySwap mints/burns via webhook side-effects, never from the app |
| `wallet-provider.ts` | `PaySwapWalletProvider` — `ensurePaySwapWallet`, `initiateDeposit` (creates intent + calls PaySwap, returns `hostedUrl?`, NO wallet credit), `initiateWithdrawal` (reserves funds + calls PaySwap, NO locked debit), `getDepositStatus`/`getWithdrawalStatus` polling |
| `index.ts` | Barrel |

### 2. Registry wiring (`src/lib/payment/registry.ts`)
- Static import of `paySwapPaymentProvider` + `isPaySwapConfigured`
- Registration wrapped in try/catch: env missing → warn + skip (mock stays registered)
- `resolveProviderName`: if configured='payswap' but not registered → fall back to 'mock'

### 3. Webhook route (`src/app/api/webhooks/payswap/route.ts`)
- POST: raw body → `parseWebhook` → 401 on bad sig → idempotent WebhookEvent store → `handleWebhookEvent` synchronous (500 on error → PaySwap retries) → mark processed
- GET: health probe
- `force-dynamic`

### 4. CSRF exclusion (`src/middleware.ts`)
- Added `/api/webhooks/` to the CSRF + auth exclusion (server-to-server, HMAC-signed)

### 5. Webhook infra enhancements (`src/lib/payment/webhooks.ts`)
- Replay protection: `stale` flag if event.createdAt > 5min before receivedAt
- `listWebhookEvents(filter)` — admin UI, paginated
- `reprocessWebhook(eventId)` — manual retry, idempotent

### 6. Schema (`prisma/schema.prisma`)
- `Wallet`: + `network`, `externalCustomerId`, `lastSyncedAt` + `@@index([providerWalletId])`
- New: `WalletAddress`, `SupportedNetwork`, `BalanceSnapshot`, `ReconciliationJob`
- `WebhookEvent`: + `stale Boolean @default(false)` + index

### 7. Reconciliation (`src/lib/payment/reconciliation.ts`)
- `reconcileWallet(walletId)` — app vs PaySwap balance, writes BalanceSnapshot + ReconciliationJob, alerts admins on mismatch (>0.01 drift) via Notification + AuditLog
- `reconcileAllWallets()` — for the worker
- `getReconciliationJobs(filter)` — admin view
- Graceful skip if PaySwap not configured

### 8. WalletService branch (`src/lib/payment/wallet-service.ts`)
- `deposit()` / `withdraw()`: resolve provider once; if `name==='payswap'` → delegate to `paySwapWalletProvider.initiateDeposit/Withdrawal` (async, returns `status:'pending'`), return early WITHOUT mint/burn. If `name==='mock'` → existing synchronous flow unchanged.
- `DepositResult`/`WithdrawalResult`: `status: 'confirmed' | 'pending'`, `hostedUrl?` added (backward-compatible widening)

### 9. Wallet route (`src/app/api/wallet/route.ts`)
- POST returns `{ ok, intentId, hostedUrl?, status, steps, amount }`

## Verification

| Check | Result |
| --- | --- |
| `bun run lint` | ✅ 0 errors |
| `bun run db:push` | ✅ schema synced |
| `GET /api/health` | ✅ 200 |
| `GET /api/config` | ✅ 200, `paymentProvider: "mock"` (PaySwap env missing → fallback) |
| `GET /api/webhooks/payswap` | ✅ 200 `{"ok":true,"provider":"payswap"}` |
| `POST /api/webhooks/payswap` (no sig) | ✅ 401 `{"error":"Signature verification failed"}` |

## Critical invariant preserved

The app **NEVER** mints tokens, burns tokens, signs blockchain transactions, manages private keys, or talks to Stellar directly. All blockchain work is PaySwap's job, delivered via REST + webhooks. The app only: creates deposit intents → calls PaySwap API → receives webhooks → updates the local ledger.

## Files touched

**Created:** `src/lib/payment/providers/payswap/{errors,client,webhook-handler,provider,wallet-provider,index}.ts`, `src/lib/payment/reconciliation.ts`, `src/app/api/webhooks/payswap/route.ts`, `services/payments/README.md`, `services/payments/providers/payswap/README.md`

**Edited:** `src/lib/payment/errors.ts` (+UnsupportedOperationError), `src/lib/payment/registry.ts` (PaySwap registration + fallback), `src/lib/payment/webhooks.ts` (stale flag + list + reprocess), `src/lib/payment/wallet-service.ts` (PaySwap branch in deposit/withdraw + result types), `src/middleware.ts` (CSRF exclusion), `prisma/schema.prisma` (Wallet fields + 4 new models + stale flag), `src/app/api/wallet/route.ts` (hostedUrl + status in response)
