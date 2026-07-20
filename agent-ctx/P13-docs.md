# P13 — Documentation (`docs/ARCHITECTURE.md`)

**Agent:** full-stack-developer (docs)
**Task ID:** P13
**Scope:** Produce the canonical, comprehensive architecture documentation for Coterie at `/home/z/my-project/docs/ARCHITECTURE.md`.

## Artifacts

| File | Purpose |
|---|---|
| `/home/z/my-project/docs/ARCHITECTURE.md` | Single comprehensive (~2613-line, ~150KB) Markdown document covering all 21 required sections + 2 appendices + revision history. |

No source files were modified — this was a documentation-only task.

## Process

1. **Read `worklog.md` in full** (all 555 prior lines across 12 task entries: root, 10-a/b/c view builders, P2-seed, P3 payment, P4 events-core, P5-P9 state-machine+audit+notifications, P6-P7 domain engines, P8 verification+meeting, P10-P12 API migration, P11 auth+admin) for the multi-agent architectural narrative.
2. **Inspected canonical source files** to verify field names, types, transitions, and API shapes so the documentation matches the code exactly:
   - `prisma/schema.prisma` (1015 lines) — every model block, all 9 state-machine `state` enums, all `@@unique` and `@@index` directives, `enum Role`, `AppConfig` defaults.
   - `src/lib/state-machine.ts` — generic FSM engine contract.
   - `src/lib/domain-engine/state-machines.ts` (1293 lines) — all 7 machines + every `advanceX` helper + every guard + every `onEnter` side-effect.
   - `src/lib/events/types.ts` — the 37-event discriminated union.
   - `src/lib/events/bus.ts` — `EventBus` singleton API + outbox dispatch semantics.
   - `src/lib/events/saga.ts` — `SagaManager` + `runSaga` + reverse-walk compensation.
   - `src/lib/events/handlers.ts` — 5 core handlers + dynamic-import sibling-module resolvers.
   - `src/lib/payment/provider.ts` — the `PaymentProvider` interface (10 methods).
   - `src/lib/payment/wallet-service.ts` — `WalletService` API + transaction-scoped idempotency helpers.
   - `src/lib/auth/nextauth.ts` — providers + JWT callbacks + inline Prisma adapter.
   - `src/lib/auth/session.ts` — `requireUser`/`requirePermission`/`requireRole`/`requireAdmin`.
   - `src/lib/auth/permissions.ts` — 35-permission catalog + per-role grants.
   - `src/lib/auth/demo-accounts.ts` — 16 demo accounts.
   - `src/lib/audit.ts` — `auditLog` + `withAudit` + `listAuditLogs`.
   - `src/lib/notifications/adapters.ts` + `index.ts` — channel adapter registry + `notify`.
   - `src/lib/domain-engine/meeting-service.ts` — `ProximityAdapter` + `MeetingVerificationService` pipeline.
   - `src/lib/domain-engine/recommendation-engine.ts` — 9 scorers + `WeightedRecommendationEngine`.
   - `src/lib/crypto.ts` — scrypt password hashing + `safeEqual` + `signProof`.
   - `package.json`, `public/manifest.json`, API route files.

## Coverage

The document covers all 21 required sections:

1. Overview (product scope, PWA + future native wrapping)
2. System Architecture (layer diagram, responsibilities, invariants)
3. Domain Model (per-subdomain aggregate tables referencing `prisma/schema.prisma`)
4. State Machines (generic FSM engine + 7 per-machine transition tables)
5. Event-Driven Architecture (outbox pattern, 37-event catalog, 5 handlers, saga pattern, `activatePartnership` example, idempotency, CQRS note, Mermaid sequence diagram for apply→accept→activate→cycle-paid)
6. Payment Flows (`PaymentProvider` interface, registry, `WalletService`, intent-based atomic flow, deposit Mermaid sequence, withdrawal, transfers, lock/release, ledger entries, webhooks, why-the-abstraction-matters)
7. Auth & Authorization (NextAuth v4 providers, JWT strategy, inline adapter, session helpers, Role enum, 35-permission catalog with per-role table, account lockout, 16 demo accounts)
8. Meeting Verification Architecture (`ProximityAdapter` interface, Web/Stub adapter table, `MeetingVerificationService` pipeline, signed `MeetingProof`, 6 fraud checks, proof expiration/offline/background sync, `MeetingAuditLog`)
9. Verification Services (lifecycle, 6 categories, providers & agents, appointments, evidence, results & badges, expiration & re-verification)
10. Rating Engine (two engines + dimension sets, configurable weights, weighted average, effects on AI/acceptance/payout, rating→payout mapping)
11. Recommendation Engine (`RecommendationScorer` interface, 9 scorers, weighted blending, 5-min snapshot cache, `replaceEngine()` ML seam)
12. Subscription Engine (API surface, monthly/yearly cycles, 4-bucket fee split, `activatePartnership` saga, `processCycle`, renew/terminate/applyMonthlyPayout/upgrade/downgrade, compat shims)
13. Audit Logging (`AuditLog` schema, `AuditLogRelation`, 3 entry points, what-gets-audited table)
14. Notifications (channels, `NotificationPreference`, `NotificationChannelAdapter` interface, `notify` flow, API surface, swapping real adapters)
15. Admin Portal (10 tabs table, 11 admin routes table, feature flags)
16. Database Schema (11 table groups, key constraints, 30+ indexes, denormalisation)
17. API Conventions (route list, auth/permission enforcement, idempotency keys per route, error format, status code table, cursor pagination, `force-dynamic`, legacy state→status mappings)
18. Security (scrypt password hashing, constant-time comparison, idempotency, transactional outbox, audit trails, RBAC, account lockout, webhook signature verification, device fingerprinting, CSRF/XSS, evidence privacy, meeting-proof integrity)
19. Performance (in-memory caches table, outbox dispatching, background saga processing, indexing, read-side discipline, known limits)
20. Dev & Deployment (scripts, first-time setup, demo login, env vars table, PWA manifest, future native wrapping via the three adapter seams + Capacitor/React Native paths)
21. Testing Strategy (5-layer table + specific scenarios for payment / meeting verification / lottery / subscription lifecycle / state-machine / audit-log / permission)

Plus Appendix A (file map) and Appendix B (glossary).

## Verification

- `bun run lint` → exit 0, clean (docs are not linted; baseline preserved).
- No source files modified — documentation-only.
- Mermaid diagrams in fenced code blocks; tables for transition tables / model groups / demo accounts / fee splits / scorers / admin tabs / env vars; code examples for the FSM interface, `PaymentProvider` interface, `WalletService` API, `notify` flow, password hashing.

## Notes for downstream agents

- The document is the canonical architectural reference. If you change a state machine, an event type, a permission, or a public API surface, update `docs/ARCHITECTURE.md` in the same PR.
- The Mermaid sequence diagrams in §5.7 and §6.4 are the easiest onboarding artifacts for new engineers — keep them in sync with the actual call flow.
- The "Legacy-compatibility mappings" table in §17.7 documents the single-point-of-change `stateToStatus` helpers in each route — extend this table if you add a new state to a machine.
- §20.6 (Future native wrapping) calls out the three adapter seams (`ProximityAdapter`, `PaymentProvider`, `NotificationChannelAdapter`) — these are the architectural commitments to preserve when adding native support.
