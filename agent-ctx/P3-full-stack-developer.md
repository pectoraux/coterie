# Agent Work Record — Task P3

**Agent:** full-stack-developer
**Task ID:** P3
**Task:** Build payment provider abstraction + wallet/intent/ledger repositories for Coterie.

## Context read before starting
- `/home/z/my-project/worklog.md` — prior tasks (root build + views 10-a/b/c).
- `/home/z/my-project/prisma/schema.prisma` — confirmed exact fields for Wallet, LedgerEntry, WalletTransaction, PaymentIntent, DepositIntent, WithdrawalIntent, TransferIntent, WebhookEvent, OutboxEvent, IdempotencyKey, AppConfig.paymentProvider.
- `/home/z/my-project/src/lib/crypto.ts` — sha256, newIdempotencyKey, signProof.
- `/home/z/my-project/src/lib/events/bus.ts` — EventBus already existed; exported `eventBus` singleton with `append(tx, OutboxEventInput)`. Did NOT recreate it; reused the stable import path.
- `/home/z/my-project/src/lib/events/idempotency.ts` — already declares a dynamic-import fallback to `@/lib/payment/errors`. My `errors.ts` is the canonical class it resolves.
- ESLint config: very permissive (no-unused-vars/no-empty/no-non-null-assertion/no-explicit-any all OFF).

## Artifacts produced
1. `src/lib/payment/errors.ts` — `PaymentError` base + `InsufficientFundsError` (422), `IdempotencyConflictError` (409), `WebhookVerificationError` (400). Each carries `{ code, statusCode, details }`.
2. `src/lib/payment/provider.ts` — `PaymentProvider` interface + 9 result interfaces + `FiatMethod`. The ONLY abstraction the business layer uses.
3. `src/lib/payment/mock-provider.ts` — `MockBlockchainPaymentProvider` singleton. In-memory wallets, `mw_` ids, `G`+46 base32 addresses, `0x`+64hex hashes, 50–150ms delays, `x-mock-signature` = sha256(body+'mock-secret').
4. `src/lib/payment/registry.ts` — `getPaymentProvider(name?)` (async, reads `AppConfig.paymentProvider`, cached, fallback 'mock'), `registerPaymentProvider`, `listPaymentProviders`, `resetProviderCache`.
5. `src/lib/payment/wallet-service.ts` — `walletService` singleton. Transaction-scoped idempotency helpers; `ensureWallet`, `getBalance`, `deposit`, `withdraw`, `transfer`, `lockFunds`, `releaseFunds`, `creditUpkeep`, `getLedgerEntries`, `getPaymentIntent`, `listPaymentIntents`. Every mutation: `db.$transaction` + IdempotencyKey + immutable LedgerEntry (balanceAfter) + WalletTransaction + `eventBus.append` outbox.
6. `src/lib/payment/webhooks.ts` — `processWebhook(providerName, headers, rawBody)` verifies, idempotently stores `WebhookEvent` (on externalId), emits `WebhookProcessed`.

## Key design decisions
- **3-phase atomic intent flow** for deposit/withdraw/transfer: (1) tx claims idempotency + creates PaymentIntent (reserved→validated) + sub-intent; (2) provider calls outside the tx; (3) tx finalizes balances/ledger/outbox (confirmed→finalized) + completes idempotency. On provider failure, `compensate()` marks intent+idempotency failed; reserved funds intentionally stay locked (provider may have partially executed) — a reconciliation job resolves them.
- **Transaction-scoped idempotency** (not the existing `withIdempotency` from events/, which is non-transactional). Handles completed→cached, in_progress→`IdempotencyConflictError`, failed→reclaim, operation-mismatch→conflict.
- **Vocabulary boundary**: wallet-service uses only fiat/twin tokens/deposit/withdraw/transfer/lock/release/upkeep. Provider refs are stored in the schema's `blockchainHash` column but never named as such in logic; result types use `providerRef`.
- **lockFunds/releaseFunds/creditUpkeep** derive idempotency keys from `purpose+refId` (no explicit key in their signatures) — single-tx, no provider calls.
- **EventBus integration**: `eventBus.append(tx, { eventType, aggregateType, aggregateId, actorId, payload, metadata })` inside the same tx as the financial mutation (transactional outbox). Emits DepositCompleted, WithdrawalCompleted, TransferCompleted, FundsLocked, FundsReleased, UpkeepCredited, WalletCreated, WebhookProcessed.

## Verification
- `npx eslint src/lib/payment/` → exit 0 (zero errors).
- `npx tsc --noEmit | grep payment/` → zero type errors in any payment file.
- `bun run lint` → only 1 pre-existing error (`require()` in src/lib/crypto.ts:65, NOT introduced by P3).
- Dev server log: no new errors from payment files (they are server-only library code, compiled on demand).

## Handoff notes for downstream agents
- Business code should `import { walletService } from '@/lib/payment/wallet-service'` and call only its methods. Never reach for the provider or DB directly.
- To add a real Stellar/ERC20 provider: implement `PaymentProvider`, call `registerPaymentProvider(instance)`, set `AppConfig.paymentProvider`. No other file changes.
- Webhook route handler should receive raw body + headers and call `processWebhook(providerName, headers, rawBody)`.
- The `TransferCompleted`, `UpkeepCredited`, `WalletCreated` event types are not yet in `events/types.ts` EventPayloadMap — handlers.ts can add them + register handlers when needed; the outbox stores any eventType string regardless.
