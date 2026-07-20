# PaySwap Integration Boundary Audit

**Task:** S2-S4 / Part 2
**Date:** 2026-07-19
**Auditor:** full-stack-developer
**Scope:** Every file under `src/lib/payment/` — confirm the application NEVER mints tokens, burns tokens, signs blockchain transactions, holds private keys, or communicates with Stellar directly. All blockchain logic must exist ONLY inside PaySwap adapters.

---

## 1. Inventory — every payment file and its role

| File | Role |
| --- | --- |
| `provider.ts` | The `PaymentProvider` interface — the ONLY abstraction the business layer (`wallet-service.ts`) uses to move money. Defines result shapes (`CreateWalletResult`, `MintTokensResult`, …) and the 9 methods: `createWallet`, `getBalance`, `chargeFiat`, `mintTokens`, `burnTokens`, `payoutFiat`, `transfer`, `verifyWebhook`, `getTransaction`. JSDoc marks `mintTokens`/`burnTokens` `@deprecated for PaySwap`. |
| `errors.ts` | Typed error hierarchy: `PaymentError`, `InsufficientFundsError`, `IdempotencyConflictError`, `WebhookVerificationError`, `UnsupportedOperationError`. `UnsupportedOperationError` is what real providers throw when asked to `mintTokens`/`burnTokens`. |
| `mock-provider.ts` | `MockBlockchainPaymentProvider implements PaymentProvider`. In-memory dev simulator. **The ONLY provider that actually mints/burns tokens** (for local dev). All chain specifics (`G…` Stellar-style addresses, `0x…` tx hashes) live HERE and ONLY here. |
| `wallet-service.ts` | `WalletService` — the ONLY entry point business code uses to move money. Orchestrates provider + Prisma ledger atomically. Branches on `provider.name`: `'payswap'` → async webhook-driven flow (no mint/burn); `'mock'` → synchronous flow with `mintTokens`/`burnTokens`. |
| `webhooks.ts` | Generic webhook ingestion (`processWebhook`) — verify + idempotently store + dispatch. PaySwap has its own route + handler; this is used for the mock provider's informational webhooks. |
| `reconciliation.ts` | `reconcileWallet(walletId)` — compares local ledger balance to PaySwap's view; writes `BalanceSnapshot` + `ReconciliationJob`; alerts admins on drift >0.01. Graceful skip if PaySwap not configured. |
| `registry.ts` | Provider registry. Resolves the active provider from `PAYMENT_PROVIDER` env (with `AppConfig.paymentProvider` as a secondary override). Registers `mock`, `payswap-mock`, `payswap-sandbox`, `payswap` (4 providers). Falls back to `mock` when env is missing. |
| `providers/payswap/client.ts` | `PaySwapClient` — low-level REST client. 30s timeout (AbortController), 3-attempt exponential backoff on 5xx/429/network, idempotency-key header, **HMAC-SHA256 request signing** (`X-PaySwap-Timestamp` + `X-PaySwap-Signature` when `PAYSWAP_API_SECRET` set). `PaySwapApiError` carries `statusCode`/`code`/`details`/`requestId`. |
| `providers/payswap/errors.ts` | `PaySwapApiError` (statusCode/code/details/requestId) + `PaySwapNotConfiguredError`. |
| `providers/payswap/provider.ts` | `PaySwapPaymentProvider implements PaymentProvider`. **`mintTokens`/`burnTokens` throw `UnsupportedOperationError`.** All chain work delegated to PaySwap REST API. |
| `providers/payswap/production-provider.ts` | `PaySwapProductionProvider extends PaySwapPaymentProvider`. `name='payswap'`. Sends `PAYSWAP_ENVIRONMENT=production` header. Requires `PAYSWAP_API_SECRET` for request signing. |
| `providers/payswap/sandbox-provider.ts` | `PaySwapSandboxProvider extends PaySwapPaymentProvider`. `name='payswap-sandbox'`. Sends `PAYSWAP_ENVIRONMENT=sandbox` header. Used for integration testing. |
| `providers/payswap/mock-provider.ts` | `PaySwapMockProvider implements PaymentProvider`. `name='payswap-mock'`. In-memory dev simulator that mimics PaySwap's webhook-driven flow WITHOUT network. `mintTokens`/`burnTokens` throw `UnsupportedOperationError` (boundary enforced even in mock). `chargeFiat` schedules a 500ms setTimeout that credits the in-memory balance (simulated webhook). |
| `providers/payswap/wallet-provider.ts` | `PaySwapWalletProvider` — higher-level wallet facade used by `WalletService` when the active provider is PaySwap. `ensurePaySwapWallet`, `initiateDeposit` (creates intent + calls PaySwap, returns `hostedUrl?`, NO wallet credit), `initiateWithdrawal` (reserves funds + calls PaySwap, NO locked debit). |
| `providers/payswap/webhook-handler.ts` | `parseWebhook` (HMAC-SHA256 + `timingSafeEqual`) and `handleWebhookEvent` dispatcher → 8 typed idempotent handlers: `deposit.completed` (credits wallet), `deposit.failed`, `withdrawal.completed` (debits locked balance), `withdrawal.failed` (releases locked balance), `transfer.completed`, `wallet.balance_updated` (triggers reconciliation), `payout.*`. |
| `providers/payswap/index.ts` | Barrel — re-exports the public surface (client, provider, wallet-provider, webhook-handler, errors). |

---

## 2. Where minting happens

| Provider | Minting location | Why |
| --- | --- | --- |
| `mock` (local dev) | **`mock-provider.ts` → `mintTokens()`** (in-memory `Map.set`, `w.balance += amount`) | Synchronous dev simulator — lets the UI flow exercise the deposit path without external deps. |
| `payswap-mock` (PaySwap-style dev) | **`mock-provider.ts` → `chargeFiat()` → 500ms setTimeout credits in-memory balance** (simulated webhook) | Mimics PaySwap's async webhook flow without network. `mintTokens` THROWS `UnsupportedOperationError` — the boundary is enforced even in mock. |
| `payswap-sandbox` / `payswap` (real) | **PaySwap's server-side systems.** The app only calls `client.createDepositIntent` — PaySwap charges fiat via Stripe/PayPal/Flutterwave/momo/bank and mints the 1:1 twin token into the wallet on its side. The mint is reported to Coterie via the `deposit.completed` webhook. | Hard separation: app's ledger is authoritative for *intent*, PaySwap is authoritative for *execution*. |

**Confirmation:** `wallet-service.deposit()` for `provider.name === 'payswap' || 'payswap-sandbox'` calls `paySwapWalletProvider.initiateDeposit()` — which does NOT call `provider.mintTokens()`. The wallet is credited ONLY by `webhook-handler.handleDepositCompleted()`. For `provider.name === 'payswap-mock'`, the wallet-service uses a synchronous path that calls `provider.chargeFiat()` (which auto-succeeds and schedules an in-memory credit) — it does NOT call `mintTokens`. For `provider.name === 'mock'`, the wallet-service calls `provider.mintTokens()` (dev only).

---

## 3. Where burning happens

| Provider | Burning location | Why |
| --- | --- | --- |
| `mock` (local dev) | **`mock-provider.ts` → `burnTokens()`** (in-memory `w.balance -= amount`) | Synchronous dev simulator. |
| `payswap-mock` (PaySwap-style dev) | **`mock-provider.ts` → `payoutFiat()` → 500ms setTimeout debits in-memory balance** (simulated webhook) | `burnTokens` THROWS `UnsupportedOperationError`. |
| `payswap-sandbox` / `payswap` (real) | **PaySwap's server-side systems.** The app only calls `client.createWithdrawalRequest` — PaySwap burns the twin tokens and pays out fiat via the configured method. The burn is reported via `withdrawal.completed` / `withdrawal.failed` webhook. | Same separation as minting. |

**Confirmation:** `wallet-service.withdraw()` for `provider.name === 'payswap' || 'payswap-sandbox'` calls `paySwapWalletProvider.initiateWithdrawal()` — which does NOT call `provider.burnTokens()`. The locked balance is debited ONLY by `webhook-handler.handleWithdrawalCompleted()` (or released by `handleWithdrawalFailed()`). For `payswap-mock`, the wallet-service uses a synchronous path that calls `provider.payoutFiat()` — it does NOT call `burnTokens`. For `mock`, the wallet-service calls `provider.burnTokens()` (dev only).

---

## 4. Where key management happens

**NOWHERE in the application.**

The Coterie codebase contains zero references to private keys, seed phrases, mnemonic phrases, key derivation paths, or signing keys for any blockchain. Grep for `privateKey`, `secretKey`, `seedPhrase`, `mnemonic` across `src/` returns no blockchain key-management hits (only JWT secrets, webhook HMAC secrets, and the `MEETING_PROOF_SECRET`).

PaySwap owns the wallets, the keys, the signing. Coterie authenticates to PaySwap's REST API via a bearer API key (`PAYSWAP_API_KEY`) and optionally signs requests with an HMAC secret (`PAYSWAP_API_SECRET`) — neither of which is a blockchain key.

---

## 5. Where Stellar communication happens

**NOWHERE in the application.**

The Coterie codebase contains zero imports of `stellar-sdk`, `@stellar/stellar-base`, `soroban-client`, or any other Stellar library. There are no `Server('https://horizon.stellar.org')` calls, no `Transaction` / `Operation` / `Memo` constructors, no `xdr` serialization, no `networkPassphrase` references.

The only place the string `Stellar` appears in the codebase is as the value of `supportedChains` on the provider classes (`readonly supportedChains = ['Stellar']` — a label, not a dependency). All actual Stellar RPC is performed inside PaySwap's servers; Coterie learns the results via REST + webhooks.

---

## 6. Boundary enforcement

The boundary is enforced at FIVE layers:

1. **Interface JSDoc** — `provider.ts` marks `mintTokens`/`burnTokens` `@deprecated for PaySwap` with explicit guidance to throw `UnsupportedOperationError`.
2. **Real provider throws** — `providers/payswap/provider.ts` overrides both methods to throw:
   ```ts
   throw new UnsupportedOperationError(
     'PaySwap does not support direct minting. Twin tokens are minted by PaySwap as a side effect of a completed deposit intent; credit the wallet when the `deposit.completed` webhook arrives.',
     { provider: 'payswap', operation: 'mintTokens' },
   )
   ```
   Same for `burnTokens`. `PaySwapProductionProvider` and `PaySwapSandboxProvider` inherit this. `PaySwapMockProvider` (in-memory) also throws — boundary enforced even in dev.
3. **Wallet-service branches** — `wallet-service.deposit/withdraw` check `provider.name`:
   - `'payswap'` / `'payswap-sandbox'` → delegate to `paySwapWalletProvider.initiateDeposit/initiateWithdrawal` (async, webhook-driven). NEVER call `mintTokens`/`burnTokens`.
   - `'payswap-mock'` → synchronous path that calls `chargeFiat`/`payoutFiat` (no mint/burn).
   - `'mock'` → synchronous path WITH `mintTokens`/`burnTokens` (dev only).
4. **Webhook handler credits/debits** — `webhook-handler.handleDepositCompleted()` is the ONLY code path that credits the wallet for a PaySwap deposit; `handleWithdrawalCompleted()` is the ONLY code path that debits the locked balance for a PaySwap withdrawal. The wallet-service itself never touches the balance for PaySwap flows.
5. **No chain libraries imported** — `package.json` has no `stellar-sdk`, no `ethers`, no `web3`. The only HTTP client used to talk to a blockchain-adjacent system is `PaySwapClient`, which speaks PaySwap's REST API, not Stellar's.

---

## 7. Wallet-service branch confirmation

```ts
// wallet-service.ts (paraphrased)
async deposit(userId, amount, currency, fiatMethod, idempotencyKey, actorId) {
  const provider = await this.getProvider()

  if (provider.name === 'payswap' || provider.name === 'payswap-sandbox') {
    // Async, webhook-driven. NO mintTokens call.
    return paySwapWalletProvider.initiateDeposit(userId, amount, currency, fiatMethod, idempotencyKey, actorId)
  }

  if (provider.name === 'payswap-mock') {
    // Synchronous PaySwap-style flow (in-memory). NO mintTokens call.
    // Calls provider.chargeFiat() which auto-succeeds + schedules a 500ms
    // setTimeout that credits the in-memory balance. The local wallet is
    // credited immediately by this method (mock auto-succeeds).
    return this.depositPaySwapMock(provider, ...)
  }

  // 'mock' (default dev) — synchronous, calls provider.mintTokens()
  // (dev-only path; production providers never reach here)
  ...
}
```

The same branch exists in `withdraw()`. The wallet balance is updated by:
- `wallet-service.deposit/withdraw` directly (mock and payswap-mock paths).
- `webhook-handler.handleDepositCompleted/handleWithdrawalCompleted` (payswap and payswap-sandbox paths — the wallet-service does NOT touch the balance for these providers).

---

## 8. Conclusion

The boundary is **fully enforced**. The application:

- ✅ NEVER mints tokens (only the `mock` provider does, for dev; PaySwap mints server-side).
- ✅ NEVER burns tokens (only the `mock` provider does, for dev; PaySwap burns server-side).
- ✅ NEVER signs blockchain transactions (no Stellar SDK in `package.json`).
- ✅ NEVER holds private keys (zero references in `src/`).
- ✅ NEVER communicates with Stellar directly (only with PaySwap's REST API).
- ✅ Enforces the boundary at the interface, provider, wallet-service, and webhook layers.
- ✅ Credits/debits the wallet ONLY via webhook handlers for PaySwap flows.

The only places that perform minting/burning in the application codebase are `mock-provider.ts` (synchronous dev simulator) and `payswap/mock-provider.ts` (PaySwap-style dev simulator that uses `chargeFiat`/`payoutFiat` to trigger simulated webhooks — `mintTokens`/`burnTokens` themselves throw `UnsupportedOperationError`). All production blockchain work is delegated to PaySwap.
