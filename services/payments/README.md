# `services/payments/` — Payment Provider Integrations

This directory documents the canonical location and structure of Coterie's
external payment provider integrations. The actual TypeScript implementation
lives under **`src/lib/payment/providers/<provider>/`** so it can use the
`@/lib/...` path alias that the rest of the codebase uses. This README is
the discoverability entry point for ops / new engineers.

## Current providers

| Provider | Implementation                                | Registry key | Active by default? |
| -------- | --------------------------------------------- | ------------ | ------------------ |
| Mock     | `src/lib/payment/mock-provider.ts`            | `mock`       | yes (dev fallback) |
| PaySwap  | `src/lib/payment/providers/payswap/`          | `payswap`    | no — requires env  |

## PaySwap

PaySwap is an EXTERNAL blockchain-backed payment processor (Stripe-for-
blockchain). Coterie integrates with it purely via REST + webhooks — the
application NEVER:

- mints or burns twin tokens directly,
- signs blockchain transactions,
- manages private keys,
- talks to Stellar (or any chain) directly.

All of that is PaySwap's job. The app only:

1. Creates deposit intents → calls PaySwap REST API → receives webhooks →
   updates the local ledger.
2. Creates withdrawal requests → PaySwap burns + pays out → webhook updates
   the ledger.
3. Transfers between PaySwap wallets.
4. Reads balances / transactions for reconciliation and display.

### Files

```
src/lib/payment/providers/payswap/
├── client.ts             # PaySwapClient — low-level REST client (fetch, retry, timeout)
├── errors.ts             # PaySwapApiError, PaySwapNotConfiguredError
├── webhook-handler.ts    # verifySignature + parseWebhook + handleWebhookEvent dispatcher
├── provider.ts           # PaySwapPaymentProvider implements PaymentProvider (registry adapter)
├── wallet-provider.ts    # PaySwapWalletProvider — higher-level wallet facade (deposit/withdraw intents)
└── index.ts              # Barrel
```

### Webhook endpoint

`POST /api/webhooks/payswap` — receives PaySwap webhook deliveries. Excluded
from CSRF + auth in `src/middleware.ts`. Signed with HMAC-SHA256 using
`PAYSWAP_WEBHOOK_SECRET` (header `X-PaySwap-Signature`, hex digest of the
raw body).

### Environment variables

| Var                       | Required | Description                                  |
| ------------------------- | -------- | -------------------------------------------- |
| `PAYSWAP_API_URL`         | yes      | Base URL (e.g. `https://api.payswap.io`)     |
| `PAYSWAP_API_KEY`         | yes      | Bearer token                                  |
| `PAYSWAP_ENVIRONMENT`     | no       | `sandbox` (default) \| `production`           |
| `PAYSWAP_WEBHOOK_SECRET`  | yes\*    | HMAC secret for webhook verification         |

\* `PAYSWAP_WEBHOOK_SECRET` is required for the webhook route to accept
deliveries; without it, all webhooks return 401. The provider can still be
registered (proactive calls work) but webhook-driven flows won't function.

### Fallback behaviour

If `PAYSWAP_API_KEY` / `PAYSWAP_API_URL` are missing at boot, the registry
logs a warning and does NOT register the PaySwap provider. If
`AppConfig.paymentProvider === 'payswap'` is set but the provider isn't
registered, `resolveProviderName` falls back to `'mock'` so dev environments
without PaySwap credentials still work end-to-end.

## Adding a new provider

1. Implement the `PaymentProvider` interface from
   `src/lib/payment/provider.ts` under
   `src/lib/payment/providers/<name>/`.
2. Register it in `src/lib/payment/registry.ts` (wrap registration in a
   try/catch so a missing-config provider doesn't crash boot).
3. Add a webhook route at `src/app/api/webhooks/<name>/route.ts` (and add
   the path to the CSRF exclusion in `src/middleware.ts`).
4. Document it here.
