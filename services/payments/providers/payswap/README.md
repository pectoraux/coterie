# `services/payments/providers/payswap/`

The canonical home for PaySwap integration documentation is the parent
`services/payments/README.md`. The TypeScript implementation lives under
`src/lib/payment/providers/payswap/` so it can use the `@/lib/...` path
alias — see that directory's `index.ts` for the public surface and the
parent README for the architectural overview.

This directory exists so that ops / new engineers browsing the repository
root can discover the PaySwap integration by convention
(`services/payments/providers/<name>/`).
